import {
  chargePlaces, dayNumber, holdersFrom, PRICING_RULE_SEEN_FIELDS, pricingRuleFieldsToSay, rateReplacements, sameReplaces, standingRates, whyRateCannotReplace,
  type ChargePlace, type PricingAdvice, type PricingAdviceItem, type PricingRuleSeen, type PricingRuleSeenField, type RateReplaces, type RateSpecificityFields,
} from "@omnitwin/types";
import type { CreatePricingRuleInput, PricingRule, UpdatePricingRuleInput } from "../../../api/pricing.js";
import type { DeskRule, PriceHistoryEntry } from "../../../api/pricing-desk.js";
import { formatMinorAsCurrency, parsePoundsToMinor, poundsRefusal } from "../../../lib/money-input.js";
import { clockFace, DATES_COPY, describeWindow, readWindowDraft, windowMinutes } from "../pricing-rule-window.js";

// ---------------------------------------------------------------------------
// The Pricing desk's words and arithmetic, kept pure so they are tested
// apart from the screen. The desk speaks the venue's language: a rate, the
// time it is for, the dates, who changed it and when; a suggestion, the
// figure, the reasons and the records behind them.
// ---------------------------------------------------------------------------

/** The copper plane's counts; "competitors" is the competitor watch, for
 *  those who set prices. */
export type DeskFilter = "in_use" | "paused" | "suggestions" | "retired" | "competitors";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;
const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"] as const;
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/u;

function dateParts(date: string): { readonly year: number; readonly month: number; readonly day: number; readonly weekday: number } | null {
  const match = DATE_ONLY.exec(date);
  if (match === null) return null;
  const at = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return { year: at.getUTCFullYear(), month: at.getUTCMonth(), day: at.getUTCDate(), weekday: at.getUTCDay() };
}

function isCalendarDate(date: string): boolean {
  return dateParts(date) !== null && new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) === date;
}

/** "12 Jun 2027". */
export function dateWords(date: string): string {
  const parts = dateParts(date);
  return parts === null ? date : `${String(parts.day)} ${MONTHS[parts.month] ?? ""} ${String(parts.year)}`;
}

/** "Sat 12 Jun 2027". */
export function dayWords(date: string): string {
  const parts = dateParts(date);
  return parts === null ? date : `${WEEKDAYS[parts.weekday] ?? ""} ${dateWords(date)}`;
}

/** The date tile: "Sat", "12", "Jun". */
export function dateTile(date: string): { readonly weekday: string; readonly day: string; readonly month: string } | null {
  const parts = dateParts(date);
  return parts === null ? null : { weekday: WEEKDAYS[parts.weekday] ?? "", day: String(parts.day), month: MONTHS[parts.month] ?? "" };
}

/** "June 2027": the month a suggestion falls in. */
export function monthHeading(date: string): string {
  const parts = dateParts(date);
  return parts === null ? date : `${MONTHS_LONG[parts.month] ?? ""} ${String(parts.year)}`;
}

/** "17 Oct 2026, 14:32" on the venue's clock. */
export function momentWords(iso: string, timeZone: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return iso;
  const date = new Intl.DateTimeFormat("en-GB", { timeZone, day: "numeric", month: "short", year: "numeric" }).format(at);
  const time = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at);
  return `${date}, ${time}`;
}

// ---------------------------------------------------------------------------
// Money
// ---------------------------------------------------------------------------

/** Pence from a rule's "2800.00", exactly. */
export function amountMinor(amount: string): number | null {
  return parsePoundsToMinor(amount);
}

/** "£2,800", "£45.50". */
export function moneyWords(minor: number, currency = "GBP"): string {
  return formatMinorAsCurrency(minor, currency).replace(/\.00$/u, "");
}

/** What one of the price is: "a booking", "a head", "an hour". */
export function perWords(type: PricingRule["type"] | PricingAdviceItem["per"]): string {
  if (type === "per_head" || type === "head") return "a head";
  if (type === "per_hour" || type === "hour") return "an hour";
  if (type === "tiered") return "by guest numbers";
  return "a booking";
}

/** "£2,800", "£45 a head, at least 100 guests", "Tiered by guest numbers". */
export function priceWords(rule: Pick<PricingRule, "amount" | "currency" | "type" | "minGuests" | "minHours">): string {
  if (rule.type === "tiered") return "Tiered by guest numbers";
  const minor = amountMinor(rule.amount);
  const figure = minor === null ? rule.amount : moneyWords(minor, rule.currency);
  if (rule.type === "per_head") return `${figure} a head${rule.minGuests === null ? "" : `, at least ${String(rule.minGuests)} guests`}`;
  if (rule.type === "per_hour") return `${figure} an hour${rule.minHours === null ? "" : `, at least ${String(rule.minHours)} hours`}`;
  return figure;
}

const NO_GUEST_BANDS = "It has no guest bands, so quotes and estimates do not use it.";

/** What a rate by guest numbers charges, which is its bands and never its own
 *  amount: "Up to 50 guests: £500; up to 100 guests: £800. More guests pay the
 *  last band." With one band alone, more guests pay the same. Read as the
 *  estimate and the proposals price list read them: the first band the guests
 *  fit, else the last. */
export function guestBandsWords(rule: Pick<PricingRule, "tiers" | "currency">): string {
  if (rule.tiers === undefined) return "Its guest bands could not be read.";
  if (rule.tiers === null || rule.tiers.length === 0) return NO_GUEST_BANDS;
  const bands = [...rule.tiers].sort((a, b) => a.upTo - b.upTo).map((tier, index) => {
    const minor = parsePoundsToMinor(tier.amount.toFixed(2));
    const guests = `${String(tier.upTo)} ${tier.upTo === 1 ? "guest" : "guests"}`;
    return `${index === 0 ? "Up" : "up"} to ${guests}: ${minor === null ? "no price" : moneyWords(minor, rule.currency)}`;
  });
  return `${bands.join("; ")}. More guests pay the ${bands.length === 1 ? "same" : "last band"}.`;
}

// ---------------------------------------------------------------------------
// When a rate applies
// ---------------------------------------------------------------------------

/** "Every date", "12 Jun 2027 only", "1 Jun 2027 to 30 Jun 2027", "From 1 Jan 2027". */
export function datesWords(rule: Pick<PricingRule, "validFrom" | "validTo">): string {
  const { validFrom, validTo } = rule;
  if (validFrom === null && validTo === null) return "Every date";
  if (validFrom !== null && validTo !== null) {
    return validFrom === validTo ? `${dateWords(validFrom)} only` : `${dateWords(validFrom)} to ${dateWords(validTo)}`;
  }
  return validFrom !== null ? `From ${dateWords(validFrom)}` : `Until ${dateWords(validTo ?? "")}`;
}

/** "19:00–00:30 (past midnight)", "Any time". */
export function timeWords(rule: Pick<PricingRule, "appliesFrom" | "appliesUntil">): string {
  const words = describeWindow(rule);
  return `${words.slice(0, 1).toUpperCase()}${words.slice(1)}`;
}

/** The tile on a rate's row: the time it starts and ends, or "Any time". */
export function timeTile(rule: Pick<PricingRule, "appliesFrom" | "appliesUntil">): { readonly from: string; readonly until: string | null } {
  const from = rule.appliesFrom ?? null;
  const until = rule.appliesUntil ?? null;
  if (from === null || until === null) return { from: "Any", until: null };
  return { from: clockFace(from), until: clockFace(until) };
}

// ---------------------------------------------------------------------------
// The list, room by room
// ---------------------------------------------------------------------------

export interface RateGroup {
  readonly key: string;
  readonly heading: string;
  readonly rules: readonly DeskRule[];
}

function startMinute(rule: DeskRule): number {
  const from = rule.appliesFrom ?? null;
  if (from === null) return -1;
  const face = clockFace(from);
  return Number.parseInt(face.slice(0, 2), 10) * 60 + Number.parseInt(face.slice(3, 5), 10);
}

/** The venue's rooms in its own order, then rates for every room; within a
 *  room, by the time of day, then by name. A rate whose room has gone is
 *  listed under "Rooms no longer listed", not hidden. */
export function groupRates(rules: readonly DeskRule[], rooms: readonly { readonly id: string; readonly name: string }[]): RateGroup[] {
  const byTime = (a: DeskRule, b: DeskRule): number => startMinute(a) - startMinute(b) || a.name.localeCompare(b.name, "en-GB");
  const known = new Set(rooms.map((room) => room.id));
  const groups: RateGroup[] = rooms.map((room) => ({
    key: room.id, heading: room.name, rules: rules.filter((rule) => rule.spaceId === room.id).sort(byTime),
  }));
  groups.push({ key: "every-room", heading: "Every room", rules: rules.filter((rule) => rule.spaceId === null).sort(byTime) });
  groups.push({
    key: "gone", heading: "Rooms no longer listed",
    rules: rules.filter((rule) => rule.spaceId !== null && !known.has(rule.spaceId)).sort(byTime),
  });
  return groups.filter((group) => group.rules.length > 0);
}

export function roomName(spaceId: string | null, rooms: readonly { readonly id: string; readonly name: string }[]): string {
  if (spaceId === null) return "Every room";
  return rooms.find((room) => room.id === spaceId)?.name ?? "A room no longer listed";
}

// ---------------------------------------------------------------------------
// Who changed it, and when
// ---------------------------------------------------------------------------

const VERB: Readonly<Record<PriceHistoryEntry["action"], string>> = {
  created: "Added", updated: "Changed", deleted: "Retired", restored: "Brought back",
};

/** One history entry as a line: "Changed by Callum Reid, 17 Oct 2026, 14:32". */
export function changeLine(entry: PriceHistoryEntry, timeZone: string): string {
  const who = entry.by === null ? "by someone no longer on the team" : `by ${entry.by}`;
  return `${VERB[entry.action]} ${who}, ${momentWords(entry.at, timeZone)}`;
}

/** The line under every rate: its latest change, or, for a rate entered
 *  before changes were recorded, that plainly. */
export function lastChangeLine(rule: Pick<DeskRule, "history" | "createdAt">, timeZone: string): string {
  const latest = rule.history[0];
  if (latest !== undefined) return changeLine(latest, timeZone);
  return `Entered ${momentWords(rule.createdAt, timeZone)}; who entered it was not recorded`;
}

/** "Callum Reid or Moira Stewart", or the roles when no one is named. */
export function settersWords(setters: readonly string[]): string {
  if (setters.length === 0) return "an administrator or a manager at the venue";
  if (setters.length === 1) return setters[0] ?? "";
  return `${setters.slice(0, -1).join(", ")} or ${setters[setters.length - 1] ?? ""}`;
}

// ---------------------------------------------------------------------------
// Day and month adjustments
//
// A rate may carry multipliers for days of the week and months ("saturday":
// 1.2), which the estimate and the proposals price list apply on top of its
// price. The desk does not edit them, but it says they are there, because
// the price shown is the price before them.
// ---------------------------------------------------------------------------

export type Adjustments = Readonly<Record<string, number>>;

const DAY_KEYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"] as const;
const DAY_PLURALS = ["Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays", "Sundays"] as const;
const MONTH_KEYS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"] as const;

function adjustedBy(label: string, factor: number): string {
  const percent = Math.round(Math.abs(factor - 1) * 1000) / 10;
  return `${label} ${String(percent)}% ${factor > 1 ? "more" : "less"}`;
}

/** "Saturdays 20% more, December 10% more"; null when the rate carries none. */
export function adjustmentWords(rule: {
  readonly dayOfWeekModifiers?: Adjustments | null;
  readonly seasonalModifiers?: Adjustments | null;
}): string | null {
  const days = rule.dayOfWeekModifiers ?? {};
  const months = rule.seasonalModifiers ?? {};
  const parts: string[] = [];
  DAY_KEYS.forEach((key, index) => {
    const factor = days[key];
    if (factor !== undefined && factor !== 1) parts.push(adjustedBy(DAY_PLURALS[index] ?? key, factor));
  });
  MONTH_KEYS.forEach((key, index) => {
    const factor = months[key];
    if (factor !== undefined && factor !== 1) parts.push(adjustedBy(MONTHS_LONG[index] ?? key, factor));
  });
  return parts.length === 0 ? null : parts.join(", ");
}

// ---------------------------------------------------------------------------
// The form
// ---------------------------------------------------------------------------

export type EditableType = PricingRule["type"];

export interface RateDraft {
  /** The day and month adjustments the rate carries, as the rule holds
   *  them. The form does not edit them: a change leaves them as they are,
   *  and a rate added from a suggestion keeps those of the rate it is
   *  based on, so the suggested price moves the same way on every day. */
  readonly dayAdjustments: Adjustments | null;
  readonly monthAdjustments: Adjustments | null;
  readonly name: string;
  readonly type: EditableType;
  /** Pounds as typed: "2800", "45.50". */
  readonly amount: string;
  /** "" for every room. */
  readonly spaceId: string;
  readonly from: string;
  readonly until: string;
  /** "YYYY-MM-DD" or "". */
  readonly validFrom: string;
  readonly validTo: string;
  /** What it takes the place of on its dates: the id of that rate, "none" for
   *  no charge, "" while nobody has said (rate-replaces-format.ts). */
  readonly replaces: string;
  /** At least this many guests, for a price a head, or hours, for a price an
   *  hour; "" for none. Each on its own, so that one is never read as the other. */
  readonly minGuests: string;
  readonly minHours: string;
  readonly isActive: boolean;
}

export const EMPTY_DRAFT: RateDraft = {
  dayAdjustments: null, monthAdjustments: null,
  name: "", type: "flat_rate", amount: "", spaceId: "", from: "", until: "", validFrom: "", validTo: "", minGuests: "", minHours: "", isActive: true,
  replaces: "",
};

/** What a rate takes the place of, as the form holds it and as it is sent. */
export function replacesDraft(replaces: RateReplaces | null | undefined): string {
  return replaces === null || replaces === undefined ? "" : replaces.kind === "none" ? "none" : replaces.ruleId;
}
export function replacesBody(draft: string): RateReplaces | null {
  return draft === "" ? null : draft === "none" ? { kind: "none" } : { kind: "rate", ruleId: draft };
}

/** "2800.00" as the form shows it: "2800"; "45.50" stays. */
function poundsText(amount: string): string {
  return amount.replace(/\.00$/u, "");
}

export function draftOf(rule: PricingRule): RateDraft {
  return {
    // The rule's own objects, so two drafts of one rule compare as unchanged.
    dayAdjustments: rule.dayOfWeekModifiers ?? null,
    monthAdjustments: rule.seasonalModifiers ?? null,
    name: rule.name,
    type: rule.type,
    amount: poundsText(rule.amount),
    spaceId: rule.spaceId ?? "",
    from: rule.appliesFrom === null || rule.appliesFrom === undefined ? "" : clockFace(rule.appliesFrom),
    until: rule.appliesUntil === null || rule.appliesUntil === undefined ? "" : clockFace(rule.appliesUntil),
    validFrom: rule.validFrom ?? "",
    validTo: rule.validTo ?? "",
    replaces: replacesDraft(rule.replaces),
    minGuests: rule.type !== "per_head" || rule.minGuests === null ? "" : String(rule.minGuests),
    minHours: rule.type !== "per_hour" || rule.minHours === null ? "" : String(rule.minHours),
    isActive: rule.isActive,
  };
}

export type DraftField = "name" | "amount" | "time" | "dates" | "minimum";

export type DraftReading =
  | { readonly ok: true; readonly body: CreatePricingRuleInput }
  | { readonly ok: false; readonly problem: string; readonly field: DraftField };

const WHOLE = /^\d{1,5}$/u;

/** Said of a rate's price that cannot be read, in its field and at the form's foot. */
export function rateAmountRefusal(amount: string): string {
  return poundsRefusal(amount, "Enter the price in pounds, as 2,800 or 45.50.");
}

/** The draft read the way the API will read it, with the first problem in
 *  plain words where there is one. */
export function readDraft(draft: RateDraft): DraftReading {
  const name = draft.name.trim();
  if (name === "") return { ok: false, field: "name", problem: "Give the rate a name, as the price list shows it." };
  if (name.length > 200) return { ok: false, field: "name", problem: "Keep the name to 200 characters." };
  const minor = parsePoundsToMinor(draft.amount);
  if (minor === null) return { ok: false, field: "amount", problem: rateAmountRefusal(draft.amount) };
  const window = readWindowDraft({ from: draft.from, until: draft.until });
  if (window.kind === "half" || window.kind === "invalid") return { ok: false, field: "time", problem: window.message };
  const validFrom = draft.validFrom.trim() === "" ? null : draft.validFrom.trim();
  const validTo = draft.validTo.trim() === "" ? null : draft.validTo.trim();
  for (const date of [validFrom, validTo]) {
    if (date !== null && !isCalendarDate(date)) {
      return { ok: false, field: "dates", problem: "Dates are days on the calendar, as 2027-06-12." };
    }
  }
  if (validFrom !== null && validTo !== null && validFrom > validTo) {
    return { ok: false, field: "dates", problem: DATES_COPY.outOfOrder };
  }
  const minimumText = (draft.type === "per_head" ? draft.minGuests : draft.type === "per_hour" ? draft.minHours : "").trim();
  if (minimumText !== "" && (!WHOLE.test(minimumText) || Number(minimumText) < 1)) {
    return { ok: false, field: "minimum", problem: draft.type === "per_hour" ? "Enter the fewest hours as a whole number." : "Enter the fewest guests as a whole number." };
  }
  const minimum = minimumText === "" ? null : Number(minimumText);
  return {
    ok: true,
    body: {
      name,
      type: draft.type,
      amount: minor / 100,
      spaceId: draft.spaceId === "" ? null : draft.spaceId,
      appliesFrom: window.appliesFrom,
      appliesUntil: window.appliesUntil,
      validFrom,
      validTo,
      minHours: draft.type === "per_hour" ? minimum : null,
      minGuests: draft.type === "per_head" ? minimum : null,
      isActive: draft.isActive,
      // Left out while nobody has said, which a server from before takes too.
      ...(draft.replaces === "" ? {} : { replaces: replacesBody(draft.replaces) }),
      // Carried, never edited here; a change (changeOf) does not send them.
      ...(draft.dayAdjustments === null ? {} : { dayOfWeekModifiers: draft.dayAdjustments }),
      ...(draft.monthAdjustments === null ? {} : { seasonalModifiers: draft.monthAdjustments }),
    },
  };
}

/** Only what changed goes in a change, so a field left alone is not re-sent.
 *  Each validity date, and each end of the time window, goes alone: the API
 *  keeps the stored other side under the rule's lock and judges the pair as it
 *  will be stored, so a side a colleague has saved since the form opened is
 *  not sent back as it was. */
export function changeOf(original: RateDraft, body: CreatePricingRuleInput, draft: RateDraft): UpdatePricingRuleInput {
  const minimumChanged = draft.minGuests !== original.minGuests || draft.minHours !== original.minHours || draft.type !== original.type;
  return {
    ...(draft.name !== original.name ? { name: body.name } : {}),
    ...(draft.type !== original.type ? { type: body.type } : {}),
    ...(draft.amount !== original.amount ? { amount: body.amount } : {}),
    ...(draft.spaceId !== original.spaceId ? { spaceId: body.spaceId ?? null } : {}),
    // Compared as read (spaces around a clock are not part of it), so an end
    // only retouched is not sent back over a colleague's change.
    ...(draft.from.trim() !== original.from.trim() ? { appliesFrom: body.appliesFrom ?? null } : {}),
    ...(draft.until.trim() !== original.until.trim() ? { appliesUntil: body.appliesUntil ?? null } : {}),
    ...(draft.validFrom !== original.validFrom ? { validFrom: body.validFrom ?? null } : {}),
    ...(draft.validTo !== original.validTo ? { validTo: body.validTo ?? null } : {}),
    ...(minimumChanged ? { minHours: body.minHours ?? null, minGuests: body.minGuests ?? null } : {}),
    ...(draft.isActive !== original.isActive ? { isActive: body.isActive ?? true } : {}),
    ...(draft.replaces !== original.replaces ? { replaces: body.replaces ?? null } : {}),
  };
}

/** What the person had in front of them of the fields a change is to, and of
 *  what each is read with: the rate as the list holds it, never as the form
 *  words it, so the minimum of the other way of charging is said too. */
export function seenOf(rule: PricingRule, change: UpdatePricingRuleInput): PricingRuleSeen {
  const held: Required<PricingRuleSeen> = {
    name: rule.name, type: rule.type, amount: Number(rule.amount), spaceId: rule.spaceId, isActive: rule.isActive,
    appliesFrom: rule.appliesFrom ?? null, appliesUntil: rule.appliesUntil ?? null, validFrom: rule.validFrom, validTo: rule.validTo,
    minHours: rule.minHours, minGuests: rule.minGuests,
    replaces: rule.replaces ?? null,
  };
  const said = pricingRuleFieldsToSay(PRICING_RULE_SEEN_FIELDS.filter((field) => change[field] !== undefined));
  return Object.fromEntries(said.map((field) => [field, held[field]]));
}

/** A clock time as PostgreSQL gives it ("09:00:00") beside one as it was sent ("09:00"). */
function asKept(value: string | number | boolean | null | undefined): string | number | boolean | null {
  return typeof value === "string" && /^\d{2}:\d{2}:\d{2}$/u.test(value) ? value.slice(0, 5) : value ?? null;
}

/** Whether a rate says, in these of its fields, what one of these changes of
 *  this person's own sent. A press whose answer was lost may have been stored:
 *  what then stands in the way of the next one is theirs, not a colleague's. */
export function putThereByOwn(rule: PricingRule, fields: readonly PricingRuleSeenField[], sent: readonly UpdatePricingRuleInput[]): boolean {
  const stands = { ...rule, amount: Number(rule.amount) };
  return fields.length > 0 && fields.every((field) => field === "replaces"
    ? sent.some((change) => change.replaces !== undefined && sameReplaces(change.replaces, rule.replaces ?? null))
    : sent.some((change) => change[field] !== undefined && asKept(change[field]) === asKept(stands[field])));
}

export function draftChanged(original: RateDraft, draft: RateDraft): boolean {
  return (Object.keys(original) as (keyof RateDraft)[]).some((key) => original[key] !== draft[key]);
}

/** A stretch of a rate's own dates on which the same rates give way to it, or take its place. */
export interface RateStretch {
  /** Null where the rate's period is open on that side. */
  readonly from: string | null;
  readonly to: string | null;
  readonly takesPlaceOf: readonly PricingRule[];
  readonly givesWayTo: readonly PricingRule[];
  /** The one charge it was made for is not on the list then, so it takes the
   *  place of what a rate of which nobody has said would. */
  readonly itsChargeIsGone: boolean;
}

/** The parts of a rate that decide which one is charged on a date. */
export function specificityOf(rate: CreatePricingRuleInput | PricingRule, id?: string): RateSpecificityFields {
  return {
    ...(id === undefined ? {} : { id }),
    spaceId: rate.spaceId ?? null, type: rate.type, appliesFrom: rate.appliesFrom ?? null, appliesUntil: rate.appliesUntil ?? null,
    validFrom: rate.validFrom ?? null, validTo: rate.validTo ?? null, replaces: rate.replaces ?? null,
  };
}

/** A rate on the list, with the parts of it that decide which one is charged. */
export interface ListedRate extends RateSpecificityFields { readonly rule: PricingRule }

export function listedRates(rules: readonly PricingRule[]): readonly ListedRate[] {
  return rules.map((rule) => ({ rule, ...specificityOf(rule, rule.id) }));
}

/** A piece of a rate's own dates all through which the same others are valid. */
export interface DatesPiece<T> {
  /** Null where the rate's period is open on that side. */
  readonly from: string | null;
  readonly to: string | null;
  readonly valid: readonly T[];
}

/** The date so many days after another, or before it, counted on the calendar
 *  and never on a clock; null past the last date a rate can name. */
function dateAway(date: string, days: number): string | null {
  const day = dayNumber(date);
  const away = day === null ? "" : new Date((day + days) * 86_400_000).toISOString().slice(0, 10);
  return DATE_ONLY.test(away) ? away : null;
}

/** A period cut wherever the rates valid beside it change. */
export function piecesOf<T extends RateSpecificityFields>(first: string | null, last: string | null, rates: readonly T[]): readonly DatesPiece<T>[] {
  const cuts = [...new Set(rates.flatMap(({ validFrom, validTo }) => [validFrom, validTo === null ? null : dateAway(validTo, 1)]))]
    .filter((day): day is string => day !== null && (first === null || day > first) && (last === null || day <= last))
    .sort();
  return [first, ...cuts].map((from, index) => {
    const next = cuts[index];
    const to = next === undefined ? last : dateAway(next, -1);
    // The same rates are valid all through the piece, so one date in it is asked about.
    const day = from ?? to ?? "";
    return { from, to, valid: rates.filter(({ validFrom, validTo }) => (validFrom === null || validFrom <= day) && (validTo === null || validTo >= day)) };
  });
}

/** The first of a rate's dates still to come; its own first once all have passed. */
export function firstToCome(own: RateSpecificityFields, today: string): string | null {
  const over = own.validTo !== null && own.validTo < today;
  return over || (own.validFrom !== null && own.validFrom >= today) ? own.validFrom : today;
}

/** The pieces of a rate's dates still to come. */
export function piecesToCome<T extends RateSpecificityFields>(own: RateSpecificityFields, rates: readonly T[], today: string): readonly DatesPiece<T>[] {
  return piecesOf(firstToCome(own, today), own.validTo, rates);
}

/** The one charge a rate was made for, where it is among the rates valid on a date. */
function madeForOne<T extends RateSpecificityFields>(own: RateSpecificityFields, valid: readonly T[]): T | undefined {
  const said = own.replaces ?? null;
  return said?.kind === "rate" ? valid.find((rate) => rate.id === said.ruleId && whyRateCannotReplace(own, rate) === null) : undefined;
}

/** Whether the one charge a rate was made for is not there, among the rates
 *  valid on a date: retired, paused, ended, or no longer one it could be for. */
export function chargeIsGone(own: RateSpecificityFields, valid: readonly RateSpecificityFields[]): boolean {
  return own.replaces?.kind === "rate" && madeForOne(own, valid) === undefined;
}

/** Whether two rates are for one room and time and charged one way, so that a date can set one aside for the other. */
export function sameGroup(own: RateSpecificityFields, other: RateSpecificityFields): boolean {
  const why = whyRateCannotReplace(own, other);
  return why !== "room" && why !== "time" && why !== "charging";
}

function sameRates(left: readonly PricingRule[], right: readonly PricingRule[]): boolean {
  return left.length === right.length && left.every((rate, index) => rate === right[index]);
}

/** The whole period of a rate for particular dates, cut wherever the rates
 *  valid beside it change, with the rates it replaces and those that replace it
 *  on each part. Which rate is charged is the shared rule's to say
 *  (@omnitwin/types rateReplacements, standingRates), as in the estimate and
 *  the proposals price list. Empty for an everyday rate, and for one that is
 *  not offered. */
export function rateStretches(body: CreatePricingRuleInput, others: readonly PricingRule[], ruleId?: string): readonly RateStretch[] {
  return body.isActive === false ? [] : stretchesOf(specificityOf(body, ruleId), others);
}

/** The same of a rate that is offered, by the parts of it that decide. */
export function stretchesOf(own: RateSpecificityFields, others: readonly PricingRule[]): readonly RateStretch[] {
  const { validFrom: first, validTo: last } = own;
  if (first === null && last === null) return [];
  const stretches: RateStretch[] = [];
  for (const { from, to, valid } of piecesOf(first, last, listedRates(others.filter((rule) => rule.isActive)))) {
    const setAside = rateReplacements<RateSpecificityFields>([own, ...valid]);
    // A rate for exactly as many dates is charged beside this one. What they
    // take the place of is what would be charged without either: of the rates
    // set aside, the ones that would stand among themselves.
    const takesPlaceOf = standingRates(valid.filter((rate) => setAside.has(rate)))
      .filter((rate) => setAside.get(rate)?.includes(own) === true).map(({ rule }) => rule);
    const givesWayTo = valid.filter((rate) => setAside.get(own)?.includes(rate) === true).map(({ rule }) => rule);
    const itsChargeIsGone = takesPlaceOf.length > 0 && chargeIsGone(own, valid);
    const before = stretches[stretches.length - 1];
    if (before !== undefined && sameRates(before.takesPlaceOf, takesPlaceOf) && sameRates(before.givesWayTo, givesWayTo) && before.itsChargeIsGone === itsChargeIsGone) {
      stretches[stretches.length - 1] = { ...before, to };
    } else {
      stretches.push({ from, to, takesPlaceOf, givesWayTo, itsChargeIsGone });
    }
  }
  return stretches;
}

/** "On Sat 12 Jun 2027", "From 1 Jun 2027 to 30 Jun 2027", "From 1 Jan 2027". */
export function whenWords(validFrom: string | null, validTo: string | null): string {
  if (validFrom !== null && validFrom === validTo) return `On ${dayWords(validFrom)}`;
  if (validFrom !== null && validTo !== null) return `From ${dateWords(validFrom)} to ${dateWords(validTo)}`;
  return validFrom !== null ? `From ${dateWords(validFrom)}` : `Until ${dateWords(validTo ?? "")}`;
}

// --- What is said of a rate's place beside the venue's others ---------------

/** A line about the venue's other rates. One that asks says which rate has to
 *  be told what it is for: of use only to somebody who sets prices. */
export interface RateLine {
  readonly words: string;
  readonly asks: boolean;
}
const fact = (words: string): RateLine => ({ words, asks: false });
const ask = (words: string): RateLine => ({ words, asks: true });

/** The lines in words, each once; without those that ask, for whoever does not set prices. */
export function spoken(lines: readonly RateLine[], setsPrices = true): readonly string[] {
  return [...new Set(lines.filter(({ asks }) => setsPrices || !asks).map(({ words }) => words))];
}

/** The most rates that one sentence names. */
const MOST_NAMES = 4;

/** "A", "A and B", "A, B and C"; of many the first of them, and how many more there are. */
export function namesWords(names: readonly string[], most = MOST_NAMES): string {
  const told = names.length > most ? [...names.slice(0, most), `${String(names.length - most)} more`] : names;
  return told.length < 2 ? told.join("") : `${told.slice(0, -1).join(", ")} and ${told[told.length - 1] ?? ""}`;
}

const quoted = (rate: PricingRule): string => `“${rate.name}”`;
/** “Grand Hall — Evening” (£2,800). */
export const priced = (rate: PricingRule): string => `“${rate.name}” (${priceWords(rate)})`;

/** “Grand Hall — Evening” (£2,800) and “Evening stewards” (£100): each with its own price, never a sum. */
function ratesWords(rates: readonly PricingRule[]): string {
  return namesWords(rates.map(priced), Infinity);
}

/** The rate that is asked about, which may not be saved yet, or one of the list. */
type OwnOrListed = RateSpecificityFields & { readonly rule?: PricingRule };

const inUse = (rules: readonly PricingRule[]): readonly ListedRate[] => listedRates(rules.filter((rule) => rule.isActive));
const isOver = (own: RateSpecificityFields, today: string): boolean => own.validTo !== null && own.validTo < today;
/** From a server from before the question: no rate there can be told what it is for. */
const cannotBeTold = (rules: readonly PricingRule[]): boolean => rules.some((rule) => rule.replaces === undefined);
const rulesOf = (rates: readonly OwnOrListed[]): readonly PricingRule[] => [...new Set(rates.flatMap(({ rule }) => rule === undefined ? [] : [rule]))];

/** Whether something is so on every one of a rate's dates still to come. */
function onAllItsDates(rate: RateSpecificityFields, all: readonly OwnOrListed[], today: string, so: (valid: readonly OwnOrListed[]) => boolean): boolean {
  return piecesToCome(rate, all, today).every(({ valid }) => so(valid));
}

/** A charge that is off on a date though no rate was made for it. */
interface KeptOff {
  readonly rate: OwnOrListed;
  /** A rate that took its place, and why it did. */
  readonly by: OwnOrListed;
  readonly why: "nobody said" | "gone" | "made for another";
  /** The rate that somebody has to say something of, to change it. */
  readonly tell: OwnOrListed;
  /** Those who have the place in the end, by way of that rate. */
  readonly now: readonly OwnOrListed[];
}

/** Among the rates valid on a date, the charges that are off though no rate was made for them. */
export function keptOff(valid: readonly OwnOrListed[]): readonly KeptOff[] {
  const places = chargePlaces(valid);
  const wanted = new Set(valid.map((rate) => madeForOne(rate, valid)));
  const off = valid.filter((rate) => !wanted.has(rate) && !places.some(({ holders }) => holders.has(rate)));
  /** Whoever took the place after a rate had it, one after the other. */
  const after = (place: ChargePlace<OwnOrListed>, rate: OwnOrListed): readonly OwnOrListed[] =>
    (place.lostTo.get(rate) ?? []).flatMap((taker) => [taker, ...after(place, taker)]);
  return off.flatMap((rate) => places.flatMap((place) => [...new Set(after(place, rate))].flatMap((by): readonly KeptOff[] => {
    const now = holdersFrom(place, by);
    const named = madeForOne(by, valid);
    if (named === undefined) return [{ rate, by, why: chargeIsGone(by, valid) ? "gone" : "nobody said", tell: by, now }];
    if (place.lostTo.get(rate)?.includes(by) !== true) return [];
    // Made for another, which had lost the place by then: to a rate of which nobody has said, or this one would be off on purpose.
    const tell = after(place, named).find((one) => madeForOne(one, valid) === undefined && (one === rate || after(place, one).includes(rate)));
    return tell === undefined ? [] : [{ rate, by, why: "made for another", tell, now }];
  })));
}

/**
 * The charges that a rate which was told what it is for puts aside, or keeps
 * off, besides the one it names, because nobody has said what another rate is
 * for. What somebody said of this one does not hold until that one is told.
 */
export function keepsOffLines(own: RateSpecificityFields, others: readonly PricingRule[], today: string): readonly RateLine[] {
  if (own.replaces?.kind !== "rate" || isOver(own, today) || cannotBeTold(others)) return [];
  const found = piecesToCome(own, inUse(others), today).map(({ valid }) => chargeIsGone(own, valid) ? [] : keptOff([own, ...valid]).filter(({ now }) => now.includes(own)));
  return [...new Set(found.flat().map(({ by }) => by))].flatMap((by) => {
    const its = found.map((piece) => piece.filter((one) => one.by === by));
    const rates = rulesOf(its.flat().map(({ rate }) => rate));
    const tell = rulesOf(its.flat().map((one) => one.tell));
    const whole = rates.every((rate) => its.every((piece) => piece.some((one) => one.rate.rule === rate)));
    const off = `${namesWords(rates.map(priced))} off ${whole ? "" : "some of "}these dates`;
    return [
      fact(by.rule === undefined ? `This rate keeps ${off} too.` : `${quoted(by.rule)} keeps ${off}, and this rate with it.`),
      ask(`Say in ${namesWords(tell.map(quoted))} which charge ${tell.length === 1 ? "it is" : "each of them is"} for.`),
    ];
  });
}

/** On each part of a rate's dates still to come on which it is charged, the
 *  others that are charged with it. */
function chargedBeside(own: RateSpecificityFields, others: readonly PricingRule[], today: string): readonly (readonly ListedRate[])[] {
  return piecesToCome(own, inUse(others), today).flatMap(({ valid }) => {
    const standing = standingRates<RateSpecificityFields>([own, ...valid]);
    return standing.includes(own) ? [valid.filter((rate) => standing.includes(rate))] : [];
  });
}

/** Whether a rate that is charged with another is for fewer dates and could take
 *  its place: then it has been told that it is for some other charge, or for
 *  none. One that nobody has told takes the place of both, and is never charged with either. */
function madeForAnother(rate: ListedRate, own: RateSpecificityFields): boolean {
  return whyRateCannotReplace(rate, own) === null;
}

/** Rates of which one thing can be said, each with the key of what it is, in the order of the list. */
function sameOfEach<T>(rules: readonly PricingRule[], said: ReadonlyMap<PricingRule, T>, key: (what: T) => string): readonly { readonly what: T; readonly rules: readonly PricingRule[] }[] {
  const groups = new Map<string, { readonly what: T; readonly rules: PricingRule[] }>();
  for (const rule of rules) {
    const what = said.get(rule);
    if (what === undefined) continue;
    const group = groups.get(key(what));
    if (group === undefined) groups.set(key(what), { what, rules: [rule] });
    else group.rules.push(rule);
  }
  return [...groups.values()];
}

/** One rate with its price and its dates; several with their dates alone. */
function datedWords(rules: readonly PricingRule[]): string {
  return namesWords(rules.map((rule) => `“${rule.name}” (${rules.length === 1 ? `${priceWords(rule)}, ` : ""}${datesWords(rule)})`));
}

/**
 * The rates for fewer dates that take the place of this one though nobody has
 * said that they are for it. One typed for a year's hire takes the place of a
 * cleaning that comes onto the list after it, and the cleaning is then on no
 * bill of that year: whoever types the cleaning is told so here.
 */
export function leftOffLines(own: RateSpecificityFields, others: readonly PricingRule[], today: string): readonly RateLine[] {
  if (isOver(own, today) || cannotBeTold(others)) return [];
  const all: readonly OwnOrListed[] = [own, ...inUse(others)];
  const keeps = (valid: readonly OwnOrListed[]): readonly KeptOff[] => keptOff(valid).filter(({ rate }) => rate === own);
  interface Reason extends KeptOff { readonly named: PricingRule | undefined; readonly whole: boolean }
  const reasons = new Map<PricingRule, Reason>();
  for (const { valid } of piecesToCome(own, all, today)) {
    for (const one of keeps(valid)) {
      if (one.by.rule === undefined || reasons.has(one.by.rule)) continue;
      const whole = onAllItsDates(one.by, all, today, (then) => keeps(then).some(({ by, why }) => by === one.by && why === one.why));
      reasons.set(one.by.rule, { ...one, named: madeForOne(one.by, valid)?.rule, whole });
    }
  }
  const groups = sameOfEach(others, reasons, ({ why, whole, named, tell }) => [why, whole, named?.id, tell === own ? "" : why === "made for another" ? tell.rule?.id : ""].join("|"));
  const facts = groups.map(({ what: { why, whole, named, tell }, rules }) => {
    const one = rules.length === 1;
    const because = why === "nobody said" ? `nobody has said which charge ${one ? "it is" : "they are"} for`
      : why === "gone" ? `${one ? "the charge it was" : "the charges they were"} made for ${one ? "is" : "are"} not on the list then`
        : `${one ? "it was" : "they were"} made for ${named === undefined ? "another" : quoted(named)}, and nobody has said which charge ${tell.rule === undefined ? "this rate" : quoted(tell.rule)} is for`;
    return fact(`${datedWords(rules)} ${one ? "takes" : "take"} the place of this rate on ${whole ? "" : "some of "}${one ? "its" : "their"} dates: ${because}.`);
  });
  if (facts.length === 0) return [];
  const told = [...new Set([...reasons.values()].map(({ tell }) => tell))];
  const open = rulesOf(told);
  const those = open.length !== reasons.size || open.some((rule) => !reasons.has(rule)) ? namesWords(open.map(quoted)) : open.length === 1 ? "that one" : "each of them";
  return [
    ...facts,
    ...(open.length === 0 ? [] : [ask(`If this rate should be charged then too, open ${those} and say which charge it is for.`)]),
    ...(told.includes(own) ? [ask("If this rate should be charged then too, change it and say which charge it is for.")] : []),
  ];
}

/**
 * The rates for fewer dates that are charged with this one, since each was told
 * that it is for another charge, or for none. What somebody said of a rate for
 * New Year's Eve was said of the charges then on the list: a charge that comes
 * onto it later is added to that evening, and this is where it is said.
 */
export function madeForOthersLines(own: RateSpecificityFields, others: readonly PricingRule[], today: string): readonly RateLine[] {
  if (isOver(own, today)) return [];
  const all: readonly OwnOrListed[] = [own, ...inUse(others)];
  const said = new Map<PricingRule, { readonly named: PricingRule | undefined; readonly whole: boolean }>();
  for (const rate of new Set(chargedBeside(own, others, today).flat().filter((one) => madeForAnother(one, own)).map(({ rule }) => rule))) {
    const replaces = rate.replaces ?? null;
    const it = all.find(({ rule }) => rule === rate);
    said.set(rate, {
      named: replaces?.kind === "rate" ? others.find(({ id }) => id === replaces.ruleId) : undefined,
      whole: it !== undefined && onAllItsDates(it, all, today, (valid) => {
        const standing = standingRates(valid);
        return standing.includes(own) && standing.includes(it);
      }),
    });
  }
  if (said.size === 0) return [];
  return [
    ...sameOfEach(others, said, ({ named, whole }) => [named?.id, whole].join("|")).map(({ what: { named, whole }, rules }) => {
      const one = rules.length === 1;
      const because = named === undefined ? `${one ? "it takes" : "they take"} no charge's place` : `${one ? "it takes" : "they take"} the place of ${quoted(named)}, not of this one`;
      return fact(`${datedWords(rules)} ${one ? "is" : "are"} charged as well as this rate${whole ? "" : ` on some of ${one ? "its" : "their"} dates`}: ${because}.`);
    }),
    ask(`If ${said.size === 1 ? "it" : "one of them"} should take the place of this rate, open ${said.size === 1 ? "it" : "that one"} and say so.`),
  ];
}

/** Rates that are charged with another on all of its dates, then those that are on some of them. */
function alwaysThenSometimes(beside: readonly (readonly PricingRule[])[], others: readonly PricingRule[], line: (rates: readonly PricingRule[], sometimes: boolean) => readonly string[]): readonly RateLine[] {
  const charged = others.filter((rule) => beside.some((rates) => rates.includes(rule)));
  const always = charged.filter((rule) => beside.every((rates) => rates.includes(rule)));
  const sometimes = charged.filter((rule) => !always.includes(rule));
  return [...(always.length === 0 ? [] : line(always, false)), ...(sometimes.length === 0 ? [] : line(sometimes, true))].map(fact);
}

/** Of a rate that says what it takes the place of, the others of its room, time
 *  and way of charging that are charged with it. Those that madeForOthersLines names are left to it. */
export function chargedBesideLines(own: RateSpecificityFields, others: readonly PricingRule[], today: string): readonly RateLine[] {
  const beside = chargedBeside(own, others, today).map((rates) => rates.filter((rate) => sameGroup(own, rate) && !madeForAnother(rate, own)).map(({ rule }) => rule));
  return alwaysThenSometimes(beside, others, (rates, sometimes) =>
    [`${sometimes ? "On some of its dates " : ""}${ratesWords(rates)} ${rates.length === 1 ? "is" : "are"} charged as well.`]);
}

/** What sets a rate apart from another, so that neither can take the other's place; null where nothing does. */
function whyApart(own: RateSpecificityFields, rate: RateSpecificityFields): "way" | "time" | "one room" | "every room" | null {
  if (own.type !== rate.type) return "way";
  if (whyRateCannotReplace({ ...own, spaceId: null }, { ...rate, spaceId: null }) === "time") return "time";
  return own.spaceId === rate.spaceId ? null : rate.spaceId === null ? "every room" : "one room";
}

/**
 * Of a rate for particular dates, the charges of its room that it can take the
 * place of none of, since they are charged another way, for another time of
 * day or for every room: an event of its dates is charged for both. Without
 * this line, nothing being asked reads as nothing to decide.
 */
export function chargedAnywayLines(own: RateSpecificityFields, others: readonly PricingRule[], today: string): readonly RateLine[] {
  if ((own.validFrom === null && own.validTo === null) || isOver(own, today)) return [];
  const near = chargedBeside(own, others, today).map((rates) => rates.filter((rate) =>
    (own.spaceId === null || rate.spaceId === null || own.spaceId === rate.spaceId) && whyApart(own, rate) !== null && canMeet(own, rate)));
  const REASONS = [
    ["way", "it is charged another way", "they are charged another way"],
    ["time", "it is for another time of day", "they are for another time of day"],
    ["one room", "it is for one room", "each is for one room"],
    ["every room", "it is for every room", "they are for every room"],
  ] as const;
  const together = REASONS.flatMap(([why, one, many]) => alwaysThenSometimes(
    near.map((rates) => rates.filter((rate) => whyApart(own, rate) === why && !eitherOr(own, rate)).map(({ rule }) => rule)), others,
    (rates, sometimes) => [`${sometimes ? "On some of its dates " : ""}${namesWords(rates.map(priced))} ${rates.length === 1 ? "is" : "are"} charged as well: ${rates.length === 1 ? one : many}.`]));
  return [...together, ...alwaysThenSometimes(near.map((rates) => rates.filter((rate) => eitherOr(own, rate)).map(({ rule }) => rule)), others,
    (rates) => [`${namesWords(rates.map(priced))} ${rates.length === 1 ? "is" : "are"} for other hours. An event that fits both is charged the one for the shorter time.`])];
}

/** Whether one event can fall inside the hours of both. */
function canMeet(one: RateSpecificityFields, other: RateSpecificityFields): boolean {
  const [mine, theirs] = [windowMinutes(one), windowMinutes(other)];
  return mine === null || theirs === null || [-1440, 0, 1440].some((day) => mine.from < theirs.until + day && theirs.from + day < mine.until);
}

/** Two of one room, charged one way, for times of day of different lengths: the
 *  estimate charges an event that fits both the shorter alone. */
function eitherOr(one: RateSpecificityFields, other: RateSpecificityFields): boolean {
  const [mine, theirs] = [windowMinutes(one), windowMinutes(other)];
  return one.spaceId === other.spaceId && one.type === other.type && mine !== null && theirs !== null && mine.until - mine.from !== theirs.until - theirs.from;
}

/** The most dates on which another rate is charged that are said one by one. */
const MOST_EXCEPTIONS = 6;

/** What a rate for particular dates replaces and on which dates, whose
 *  adjustments go with it, and where another rate is charged instead. */
function replacementWords(body: CreatePricingRuleInput, others: readonly PricingRule[], today: string, ruleId?: string): readonly string[] {
  const stretches = rateStretches(body, others, ruleId);

  // One period for the same rates replaced, across the dates on which another
  // rate takes this one's place: those are said on their own, below it.
  const periods: { from: string | null; to: string | null; rates: readonly PricingRule[]; gone: boolean; except: boolean }[] = [];
  let running = false;
  let interrupted = false;
  for (const { from, to, takesPlaceOf, givesWayTo, itsChargeIsGone } of stretches) {
    if (givesWayTo.length > 0) {
      interrupted = true;
      continue;
    }
    const period = periods[periods.length - 1];
    if (running && period !== undefined && sameRates(period.rates, takesPlaceOf) && period.gone === itsChargeIsGone) {
      period.to = to;
      period.except ||= interrupted;
    } else if (takesPlaceOf.length > 0) {
      periods.push({ from, to, rates: takesPlaceOf, gone: itsChargeIsGone, except: false });
    }
    running = takesPlaceOf.length > 0;
    interrupted = false;
  }
  const lines = periods.map(({ from, to, rates, gone, except }) =>
    `${whenWords(from, to)} it takes the place of ${ratesWords(rates)}${gone ? ", because the charge it was made for is not on the list then" : ""}${except ? ", except on the dates below" : ""}.`);
  const said = body.replaces ?? null;
  if (said?.kind === "none" && stretches.length > 0) {
    lines.push(`It takes no charge's place: it is added on its dates${stretches.some(({ givesWayTo }) => givesWayTo.length > 0) ? ", except on the dates below" : ""}.`);
  }
  if (said !== null && stretches.length > 0) lines.push(...spoken(chargedBesideLines(specificityOf(body, ruleId), others, today)));

  // A replaced rate's adjustments go with it unless this rate carries them.
  const replaced = [...new Set(periods.flatMap(({ rates }) => rates))];
  const ours = adjustmentWords(body);
  for (const rate of replaced) {
    const theirs = adjustmentWords(rate);
    if (theirs === null) continue;
    if (ours !== theirs) lines.push(`This rate does not carry “${rate.name}”'s adjustments (${theirs}).`);
    else lines.push(`It keeps the same adjustments${replaced.length === 1 ? "" : ` as “${rate.name}”`}: ${theirs}.`);
  }

  const exceptions = stretches.filter(({ givesWayTo }) => givesWayTo.length > 0);
  const told = exceptions.length > MOST_EXCEPTIONS ? exceptions.slice(0, MOST_EXCEPTIONS - 1) : exceptions;
  for (const { from, to, givesWayTo } of told) {
    const one = givesWayTo.length === 1;
    // A rate with an open end is for more dates than anyone can count, so "fewer" is not said of it.
    const fewer = givesWayTo.every((rate) => rate.validFrom !== null && rate.validTo !== null);
    lines.push(`${whenWords(from, to)} ${ratesWords(givesWayTo)} ${one ? "takes" : "take"} the place of this rate${fewer ? `, because ${one ? "it is" : "they are"} for fewer dates` : ""}.`);
  }
  if (told.length < exceptions.length) {
    lines.push(`On ${String(exceptions.length - told.length)} more dates or spans of dates another rate takes the place of this one.`);
  }
  return lines;
}

/**
 * What saving a rate does beside the venue's others: which it takes the place
 * of, which are charged as well, and which go with it, or take its place,
 * without anybody having said so. The Pricing desk's form and the one under
 * Admin both say it.
 */
export function otherRatesLines(body: CreatePricingRuleInput, others: readonly PricingRule[], today: string, ruleId?: string): readonly RateLine[] {
  if (body.isActive === false) return [];
  const own = specificityOf(body, ruleId);
  return [
    ...replacementWords(body, others, today, ruleId).map(fact),
    ...keepsOffLines(own, others, today),
    ...chargedAnywayLines(own, others, today),
    // Of a rate with dates, what takes its place is said above, date by date.
    ...(own.validFrom === null && own.validTo === null ? leftOffLines(own, others, today) : []),
    ...madeForOthersLines(own, others, today),
  ];
}

/** What saving does, said before Save. Every sentence is true of the code
 *  that reads rates: a quote copies a rate's figure into its own lines when
 *  it is made (the proposals price list), and enquiry estimates read the
 *  rates as they stand. */
export function consequenceWords(input: {
  readonly mode: "create" | "edit";
  readonly original: RateDraft | null;
  readonly body: CreatePricingRuleInput;
  readonly currency: string;
  /** The venue's other rates on the list, to say which of them a dated rate
   *  replaces, and which take its place. */
  readonly others: readonly DeskRule[];
  /** The day it is at the venue. */
  readonly today: string;
  /** The rate being changed: others may say that they were made for it. */
  readonly ruleId?: string;
  /** The guest bands of the rate being changed, which a rate by guest numbers
   *  charges by; undefined when they could not be read. */
  readonly tiers?: PricingRule["tiers"];
}): readonly string[] {
  const { mode, original, body, currency, others, today, ruleId, tiers } = input;
  const lines: string[] = [];
  const newMinor = Math.round(body.amount * 100);
  if (mode === "edit" && original !== null) {
    const was = parsePoundsToMinor(original.amount);
    if (was !== null && was !== newMinor) lines.push(`${moneyWords(was, currency)} becomes ${moneyWords(newMinor, currency)}.`);
    // Charged another way, the form has no box for the least number it had.
    if (body.type !== original.type) {
      if (original.minGuests !== "") lines.push(`It no longer asks for at least ${original.minGuests} ${original.minGuests === "1" ? "guest" : "guests"}.`);
      if (original.minHours !== "") lines.push(`It no longer asks for at least ${original.minHours} ${original.minHours === "1" ? "hour" : "hours"}.`);
    }
  }
  if (body.isActive === false) {
    lines.push("It stays on the list but is not offered: quotes and estimates do not use it until it is in use again.");
  } else if (body.type !== "tiered" || (tiers ?? []).length > 0) {
    lines.push(mode === "create"
      ? "Quotes made from now, and enquiry estimates, can use this rate. Quotes already made are unchanged."
      : "Quotes made from now, and enquiry estimates, use this rate. Quotes already made keep theirs.");
  } else if (tiers !== undefined) {
    // Bands that could not be read are neither claimed nor denied here.
    lines.push(NO_GUEST_BANDS);
  }
  // Two rates of one name and one adjustment say the same: the form keys each line by its words.
  return [...new Set([...lines, ...spoken(otherRatesLines(body, others, today, ruleId))])];
}

/** What rates whose own charge has gone keep off the quote as well, until
 *  somebody says what they are for now; " Until …", or nothing where that is none. */
export function offMeanwhileWords(rates: number, off: readonly PricingRule[]): string {
  return off.length === 0 ? "" : ` Until somebody says, ${rates === 1 ? "it keeps" : "they keep"} ${ratesWords(off)} off ${rates === 1 ? "its" : "their"} dates.`;
}

/** Of the rates made for one that leaves the list, and still to be charged: they
 *  are then for no one charge until somebody says which. Empty with none. */
export function madeForItWords(madeForIt: readonly Pick<PricingRule, "name">[], off: readonly PricingRule[] = []): string {
  if (madeForIt.length === 0) return "";
  const one = madeForIt.length === 1;
  return `${namesWords(madeForIt.map(({ name }) => `“${name}”`))} ${one ? "was" : "were"} made for it: the list will ask which charge ${one ? "that one is" : "they are"} for now.${offMeanwhileWords(madeForIt.length, off)}`;
}

/** What retiring a rate does, said before it is done. */
export function retireWords(rule: Pick<PricingRule, "name">, madeForIt: readonly Pick<PricingRule, "name">[] = [], off: readonly PricingRule[] = []): string {
  return `“${rule.name}” leaves the price list. Quotes made from now cannot use it; quotes already made keep it. You can bring it back from Retired. ${madeForItWords(madeForIt, off)}`.trimEnd();
}

// ---------------------------------------------------------------------------
// Suggestions
// ---------------------------------------------------------------------------

/** "£3,000–£3,350". */
export function rangeWords(item: PricingAdviceItem): string | null {
  if (item.lowMinor === null || item.highMinor === null) return null;
  return `${moneyWords(item.lowMinor, item.currency)}–${moneyWords(item.highMinor, item.currency)}`;
}

/** The suggestion in the phrase a revenue manager would use. */
export function adviceHeadline(item: PricingAdviceItem): string {
  if (item.kind === "too_little_history" || item.suggestedMinor === null) return "Too little history to suggest a change";
  const figure = moneyWords(item.suggestedMinor, item.currency);
  return item.kind === "raise" ? `Raise to about ${figure}` : `Lower to about ${figure}`;
}

export function adviceKindWords(item: PricingAdviceItem): string {
  return item.kind === "raise" ? "Raise" : item.kind === "lower" ? "Lower" : "Too little history";
}

/** "in 8 months", "in 3 weeks", "tomorrow". */
export function leadWords(days: number): string {
  if (days <= 1) return "tomorrow";
  if (days < 14) return `in ${String(days)} days`;
  if (days < 61) return `in ${String(Math.round(days / 7))} weeks`;
  const months = Math.round(days / 30.4);
  return months < 24 ? `in ${String(months)} months` : `in ${String(Math.round(months / 12))} years`;
}

/** "Rests on 10 records from the venue's own book." */
export function recordsWords(records: number): string {
  return records === 1 ? "Rests on 1 record from the venue's own book." : `Rests on ${records.toLocaleString("en-GB")} records from the venue's own book.`;
}

function counted(count: number, one: string, many: string): string {
  return `${count.toLocaleString("en-GB")} ${count === 1 ? one : many}`;
}

/** What the venue's record holds, said above the suggestions. */
export function basisWords(advice: PricingAdvice): string {
  const { bookings, enquiries, acceptedQuoteLines, linesOtherVat = 0 } = advice.basis;
  if (advice.recordsBegin === null) {
    return "The venue's book holds no bookings yet, so there is no history to suggest from. Suggestions begin as the book fills.";
  }
  return `Worked out from ${counted(bookings, "booking", "bookings")}, ${counted(enquiries, "enquiry", "enquiries")} and ${counted(acceptedQuoteLines, "accepted quote line", "accepted quote lines")} in the venue's own record, which begins on ${dateWords(advice.recordsBegin)}. Competitors' prices are not used.${linesOtherVat === 0 ? "" : ` ${counted(linesOtherVat, "accepted quote line is", "accepted quote lines are")} left out: ${linesOtherVat === 1 ? "its price stands" : "their prices stand"} otherwise with VAT than the list's, or ${linesOtherVat === 1 ? "does" : "do"} not say how.`}`;
}

/** The form a suggestion opens, for a person to check and save. */
export function draftFromAdvice(item: PricingAdviceItem, rule: DeskRule): { readonly mode: "create" | "edit"; readonly draft: RateDraft } {
  const base = draftOf(rule);
  const amount = item.suggestedMinor === null ? base.amount : (item.suggestedMinor / 100).toFixed(2).replace(/\.00$/u, "");
  if (item.accept === "edit") return { mode: "edit", draft: { ...base, amount } };
  return {
    mode: "create",
    // It is made from that rate, so it takes that one's place; a server from before cannot be told.
    draft: {
      ...base, name: `${rule.name}, ${dateWords(item.date)}`, amount, validFrom: item.date, validTo: item.date, isActive: true,
      replaces: rule.replaces === undefined ? "" : rule.id,
    },
  };
}

/** Suggestions grouped by month, soonest first, as the list shows them. */
export function groupAdvice(items: readonly PricingAdviceItem[]): readonly { readonly key: string; readonly heading: string; readonly items: readonly PricingAdviceItem[] }[] {
  const groups = new Map<string, PricingAdviceItem[]>();
  for (const item of items) {
    const key = item.date.slice(0, 7);
    const list = groups.get(key);
    if (list === undefined) groups.set(key, [item]);
    else list.push(item);
  }
  return [...groups.entries()].map(([key, list]) => ({ key, heading: monthHeading(`${key}-01`), items: list }));
}
