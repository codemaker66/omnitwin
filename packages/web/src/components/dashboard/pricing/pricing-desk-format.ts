import {
  dayNumber, PRICING_RULE_SEEN_FIELDS, pricingRuleFieldsToSay, rateReplacements, sameReplaces, standingRates, whyRateCannotReplace,
  type PricingAdvice, type PricingAdviceItem, type PricingRuleSeen, type PricingRuleSeenField, type RateReplaces, type RateSpecificityFields,
} from "@omnitwin/types";
import type { CreatePricingRuleInput, PricingRule, UpdatePricingRuleInput } from "../../../api/pricing.js";
import type { DeskRule, PriceHistoryEntry } from "../../../api/pricing-desk.js";
import { formatMinorAsCurrency, parsePoundsToMinor, poundsRefusal } from "../../../lib/money-input.js";
import { clockFace, DATES_COPY, describeWindow, readWindowDraft } from "../pricing-rule-window.js";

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
export interface DatesPiece {
  /** Null where the rate's period is open on that side. */
  readonly from: string | null;
  readonly to: string | null;
  readonly valid: readonly ListedRate[];
}

/** The date so many days after another, or before it, counted on the calendar
 *  and never on a clock; null past the last date a rate can name. */
function dateAway(date: string, days: number): string | null {
  const day = dayNumber(date);
  const away = day === null ? "" : new Date((day + days) * 86_400_000).toISOString().slice(0, 10);
  return DATE_ONLY.test(away) ? away : null;
}

/** A period cut wherever the rates valid beside it change. */
export function piecesOf(first: string | null, last: string | null, rates: readonly ListedRate[]): readonly DatesPiece[] {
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

/** Whether the one charge a rate was made for is not there, among the rates
 *  valid on a date: retired, paused, ended, or no longer one it could be for. */
export function chargeIsGone(own: RateSpecificityFields, valid: readonly ListedRate[]): boolean {
  const said = own.replaces ?? null;
  return said?.kind === "rate" && !valid.some((rate) => rate.rule.id === said.ruleId && whyRateCannotReplace(own, rate) === null);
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
export function rateStretches(body: CreatePricingRuleInput, others: readonly DeskRule[], ruleId?: string): readonly RateStretch[] {
  return body.isActive === false ? [] : stretchesOf(specificityOf(body, ruleId), others);
}

/** The same of a rate that is offered, by the parts of it that decide. */
export function stretchesOf(own: RateSpecificityFields, others: readonly DeskRule[]): readonly RateStretch[] {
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

/** “Grand Hall — Evening” (£2,800) and “Evening stewards” (£100): each with its own price, never a sum. */
function ratesWords(rates: readonly PricingRule[]): string {
  const named = rates.map((rate) => `“${rate.name}” (${priceWords(rate)})`);
  return named.length < 2 ? named.join("") : `${named.slice(0, -1).join(", ")} and ${named[named.length - 1] ?? ""}`;
}

/** On each part of a rate's dates still to come on which it is charged, the
 *  others of its room, time and way of charging that are charged with it. */
function chargedBeside(own: RateSpecificityFields, others: readonly PricingRule[], today: string): readonly (readonly ListedRate[])[] {
  const near = listedRates(others.filter((rule) => rule.isActive)).filter((rate) => sameGroup(own, rate));
  return piecesOf(firstToCome(own, today), own.validTo, near).flatMap(({ valid }) => {
    const standing = standingRates<RateSpecificityFields>([own, ...valid]);
    return standing.includes(own) ? [valid.filter((rate) => standing.includes(rate))] : [];
  });
}

/** The most rates, and the most dates on which another rate is charged, that are said one by one. */
const MOST_EXCEPTIONS = 6;

/** Whether a rate that is charged with another is for fewer dates and could take
 *  its place: then it has been told that it is for some other charge, or for
 *  none. One that nobody has told takes the place of both, and is never charged with either. */
function madeForAnother(rate: ListedRate, own: RateSpecificityFields): boolean {
  return whyRateCannotReplace(rate, own) === null;
}

/** Where whoever reads of a rate can open it and say what it is for: where they
 *  are, on the Pricing desk, or nowhere, for somebody who does not set prices. */
export type SayItAt = "here" | "the Pricing desk" | null;

/** A line for each of the rates, or for the first of many and how many more there are. */
function eachOrMore(rates: readonly ListedRate[], line: (rate: ListedRate) => string, more: string): readonly string[] {
  const told = rates.length > MOST_EXCEPTIONS ? rates.slice(0, MOST_EXCEPTIONS - 1) : rates;
  return [...told.map(line), ...(told.length === rates.length ? [] : [`${String(rates.length - told.length)} more rates for particular dates ${more}`])];
}

/**
 * The rates for fewer dates that take the place of this one though nobody has
 * said which charge they are for. One typed for a year's hire takes the place
 * of a cleaning that comes onto the list after it, and the cleaning is then on
 * no bill of that year: whoever types the cleaning is told so here.
 */
export function leftOffByWords(own: RateSpecificityFields, others: readonly PricingRule[], today: string, at: SayItAt = "here"): readonly string[] {
  // A server from before the question can be told nothing.
  if ((own.validTo !== null && own.validTo < today) || others.some((rate) => rate.replaces === undefined)) return [];
  const taking = piecesOf(firstToCome(own, today), own.validTo, listedRates(others.filter((rule) => rule.isActive))).flatMap(({ valid }) => {
    const by = rateReplacements<RateSpecificityFields>([own, ...valid]).get(own);
    return valid.filter((rate) => (rate.replaces ?? null) === null && by?.includes(rate) === true);
  }).map(({ rule }) => rule);
  const rates = listedRates(others.filter((rule) => taking.includes(rule)));
  if (rates.length === 0) return [];
  return [
    ...eachOrMore(rates, ({ rule }) => `“${rule.name}” (${priceWords(rule)}, ${datesWords(rule)}) takes the place of this rate on its dates: nobody has said which charge it is for.`, "take the place of this one."),
    ...(at === null ? [] : [`If this rate should be charged then too, open ${rates.length === 1 ? "that one" : "each of them"}${at === "here" ? "" : ` on ${at}`} and say which charge it is for.`]),
  ];
}

/**
 * The rates for fewer dates that are charged with this one, since each was told
 * that it is for another charge, or for none. What somebody said of a rate for
 * New Year's Eve was said of the charges then on the list: a charge that comes
 * onto it later is added to that evening, and this is where it is said.
 */
export function madeForOthersWords(own: RateSpecificityFields, others: readonly PricingRule[], today: string, at: SayItAt = "here"): readonly string[] {
  if (own.validTo !== null && own.validTo < today) return [];
  const rates = listedRates([...new Set(chargedBeside(own, others, today).flat().filter((rate) => madeForAnother(rate, own)).map(({ rule }) => rule))]);
  if (rates.length === 0) return [];
  return [
    ...eachOrMore(rates, ({ rule: rate }) => {
      const said = rate.replaces ?? null;
      const named = said?.kind === "rate" ? others.find(({ id }) => id === said.ruleId) : undefined;
      return `“${rate.name}” (${priceWords(rate)}, ${datesWords(rate)}) is charged as well as this rate: it ${named === undefined ? "takes no charge's place" : `takes the place of “${named.name}”, not of this one`}.`;
    }, "are charged as well as this one."),
    ...(at === null ? [] : [`If ${rates.length === 1 ? "it" : "one of them"} should take the place of this rate, open ${rates.length === 1 ? "it" : "that one"}${at === "here" ? "" : ` on ${at}`} and say so.`]),
  ];
}

/** Both of these, for a form elsewhere that sets a rate and cannot say what one is for. */
export function datedRatesWords(own: RateSpecificityFields, others: readonly PricingRule[], today: string): readonly string[] {
  return [...leftOffByWords(own, others, today, "the Pricing desk"), ...madeForOthersWords(own, others, today, "the Pricing desk")];
}

/** Of a rate that says what it takes the place of, the others that are charged
 *  with it: a line of their own each. Those that madeForOthersWords names are left to it. */
export function chargedBesideWords(own: RateSpecificityFields, others: readonly DeskRule[], today: string): readonly string[] {
  const beside = chargedBeside(own, others, today).map((rates) => rates.filter((rate) => !madeForAnother(rate, own)).map(({ rule }) => rule));
  const charged = others.filter((rule) => beside.some((rates) => rates.includes(rule)));
  const always = charged.filter((rule) => beside.every((rates) => rates.includes(rule)));
  const sometimes = charged.filter((rule) => !always.includes(rule));
  return [
    ...(always.length === 0 ? [] : [`${ratesWords(always)} ${always.length === 1 ? "is" : "are"} charged as well.`]),
    ...(sometimes.length === 0 ? [] : [`On some of its dates ${ratesWords(sometimes)} ${sometimes.length === 1 ? "is" : "are"} charged as well.`]),
  ];
}

/** What a rate for particular dates replaces and on which dates, whose
 *  adjustments go with it, and where another rate is charged instead. */
function replacementWords(body: CreatePricingRuleInput, others: readonly DeskRule[], today: string, ruleId?: string): readonly string[] {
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
  if (said !== null && stretches.length > 0) lines.push(...chargedBesideWords(specificityOf(body, ruleId), others, today));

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
  // Two rates of one name and one adjustment say the same: the form keys each line by its words.
  return [...new Set(lines)];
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
  lines.push(...replacementWords(body, others, today, ruleId));
  if (body.isActive !== false) {
    const own = specificityOf(body, ruleId);
    // Of a rate with dates, what takes its place is said above, date by date.
    if (own.validFrom === null && own.validTo === null) lines.push(...leftOffByWords(own, others, today));
    lines.push(...madeForOthersWords(own, others, today));
  }
  return lines;
}

/** What retiring a rate does, said before it is done. Those made for it, and
 *  still to be charged, are then for no one charge until somebody says which. */
export function retireWords(rule: Pick<PricingRule, "name">, madeForIt: readonly Pick<PricingRule, "name">[] = []): string {
  const names = madeForIt.map(({ name }) => `“${name}”`);
  const asked = names.length === 0 ? ""
    : ` ${names.length === 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1] ?? ""}`} ${names.length === 1 ? "was" : "were"} made for it: the list will ask which charge ${names.length === 1 ? "that one is" : "they are"} for now.`;
  return `“${rule.name}” leaves the price list. Quotes made from now cannot use it; quotes already made keep it. You can bring it back from Retired.${asked}`;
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
