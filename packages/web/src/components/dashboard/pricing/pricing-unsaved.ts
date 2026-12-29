import { PRICING_RULE_SEEN_FIELDS, type CompetitorCapture, type CompetitorWatch } from "@omnitwin/types";
import type { DeskRule, PricingDesk } from "../../../api/pricing-desk.js";
import type { PricingRule, RateAsItStands, RateChangedSinceSeen, UpdatePricingRuleInput } from "../../../api/pricing.js";
import { LEFT_BLANK, notSavedNowWords, notSavedWords, savedElsewhereWords } from "../changed-elsewhere.js";
import { changedByBoth, changeRecord, unsavedChanges, withChanges, type Changes } from "../record-changes.js";
import type { CaptureDraft, CompetitorDraft } from "./CompetitorPanels.js";
import { amountMinor, dateWords, draftOf, moneyWords, priceWords, putThereByOwn, roomName, type RateDraft } from "./pricing-desk-format.js";
import { choiceWords, type ListVat } from "./rate-vat.js";

// ---------------------------------------------------------------------------
// What a person has typed on the Pricing desk and not saved: a rate, a venue
// in the competitor set, a figure seen for one. Kept in desk-words.ts, so that
// another row opened beside the form takes none of it. Pure: the shapes, the
// record each is kept under, and what the desk says about them.
// ---------------------------------------------------------------------------

/** A rate's form as it was opened. */
export interface RateOpened {
  readonly mode: "create" | "edit";
  /** The rate being changed; null for a new one. */
  readonly ruleId: string | null;
  /** The rate as it stood, for a change; null for a new one. */
  readonly original: RateDraft | null;
  /** What the form opened with: the rate, or a suggestion's figure on it. */
  readonly initial: RateDraft;
  readonly adviceKey: string | null;
  readonly fromAdvice: string | null;
}

/** A date only half typed, which reads as empty to the page. */
export type UnfinishedDate = "validFrom" | "validTo";

export interface RateWords {
  readonly venueId: string;
  readonly form: RateOpened;
  /** The rate's name, for a change. */
  readonly ruleName: string | null;
  readonly changes: Changes<RateDraft>;
  /** Kept, so that a date only begun is never taken for "every date". */
  readonly unfinished: readonly UnfinishedDate[];
  /** On its way to the server: it cannot be sent again until that has ended. */
  readonly sending: boolean;
}

/** A change to a rate that was sent and never answered. */
export interface LostPress {
  /** The form it was sent from: the record of its words, and its place on the desk. */
  readonly record: string;
  readonly from: string;
  readonly ruleId: string;
  /** With what was seen, by which the API still takes it or no longer does. */
  readonly sent: UpdatePricingRuleInput;
  /** The last that was said of it; "" once the form was sent again, and what is said there is of that press. */
  readonly told?: string;
}

export interface CompetitorWords {
  readonly venueId: string;
  /** Null for a venue being added. */
  readonly id: string | null;
  /** Its name in the set, for a change. */
  readonly name: string | null;
  readonly changes: Changes<CompetitorDraft>;
  /** As for a rate. */
  readonly sending: boolean;
}

export interface CaptureWords {
  readonly venueId: string;
  readonly competitorId: string;
  readonly competitorName: string;
  readonly replaces: CompetitorCapture | null;
  readonly draft: CaptureDraft;
  readonly file: File | null;
  /** As for a rate. */
  readonly sending: boolean;
}

/** What became of a save whose desk was left before it ended (left-save.ts):
 *  the list it is on, the form it was sent from, and what is on record now. */
export type PricingEnd =
  | { readonly list: "rates"; readonly from: string; readonly saved: PricingRule | null }
  | { readonly list: "competitors"; readonly from: string; readonly saved: { readonly watch: CompetitorWatch; readonly id: string } | null };

export function rateRecord(venueId: string, form: Pick<RateOpened, "mode" | "ruleId" | "adviceKey">): string {
  return [venueId, form.mode, form.ruleId ?? "new", form.adviceKey ?? ""].join("/");
}
export function competitorRecord(venueId: string, id: string | null): string {
  return `${venueId}/${id ?? "new"}`;
}
export function captureRecord(venueId: string, competitorId: string, replaces: CompetitorCapture | null): string {
  return `${venueId}/${competitorId}/${replaces?.id ?? "new"}`;
}

/** What the words are about, as the desk lists them. */
export function rateWordsTitle({ form, ruleName, changes }: RateWords): string {
  const name = withChanges(form.initial, changes).name.trim();
  if (form.mode === "edit") return ruleName ?? name;
  return name === "" ? "A new rate" : `A new rate, ${name}`;
}
export function competitorWordsTitle({ name, changes }: CompetitorWords): string {
  if (name !== null) return name;
  const typed = changes.find(({ field }) => field === "name")?.now.trim() ?? "";
  return typed === "" ? "A venue to add" : `A venue to add, ${typed}`;
}
export function captureWordsTitle({ competitorName, draft }: CaptureWords): string {
  return draft.packageName.trim() === "" ? `A figure for ${competitorName}` : `${draft.packageName.trim()} at ${competitorName}`;
}

/** What a rate's form stands on, and what was changed as it opened: the rate
 *  as it is now, with a suggestion's figure over it, or a new rate's start. */
export function rateStanding(form: RateOpened, rule: DeskRule | null): { readonly standing: RateDraft; readonly opened: Changes<RateDraft> } {
  if (form.mode === "create" || form.original === null) return { standing: form.initial, opened: [] };
  const opened = changeRecord(form.original, [], form.initial);
  const standing = rule === null ? form.original : draftOf(rule);
  return { standing, opened: unsavedChanges(standing, opened) };
}

/** The changes the form shows, says above Save and sends, of all that was
 *  typed. A rate that goes by guest numbers now charges by its bands, so an
 *  amount, a way of charging or a least number changed before it did is left
 *  out. So is a least number of guests unless the rate is charged by the head,
 *  one of hours unless it is charged by the hour, and a VAT where none is asked. */
export function shownChanges(standing: RateDraft, typed: Changes<RateDraft>, asksVat = true): Changes<RateDraft> {
  const tiered = standing.type === "tiered";
  const type = tiered ? standing.type : withChanges(standing, typed).type;
  return typed.filter(({ field }) => {
    if (field === "minGuests") return type === "per_head";
    if (field === "minHours") return type === "per_hour";
    if (field === "vatTreatment") return asksVat;
    return !tiered || (field !== "amount" && field !== "type");
  });
}

const CHARGED: Readonly<Record<RateDraft["type"], string>> = {
  flat_rate: "for the booking", per_hour: "by the hour", per_head: "by the head", tiered: "tiered by guest numbers",
};

/** "100 guests", "1 hour". */
function leastWords(field: "minGuests" | "minHours", least: string): string {
  return `${least} ${field === "minGuests" ? "guest" : "hour"}${least === "1" ? "" : "s"}`;
}

/** One field of a rate as the form's reader would say it. */
export function rateFieldWords(field: keyof RateDraft, draft: RateDraft, rooms: readonly { readonly id: string; readonly name: string }[], vat: ListVat | null = null): string {
  if (field === "vatTreatment") return vat === null ? LEFT_BLANK : choiceWords(draft.vatTreatment, vat);
  if (field === "amount") {
    const minor = amountMinor(draft.amount);
    return minor !== null ? moneyWords(minor) : draft.amount.trim() === "" ? LEFT_BLANK : `£${draft.amount.trim()}`;
  }
  if (field === "type") return CHARGED[draft.type];
  if (field === "spaceId") return roomName(draft.spaceId === "" ? null : draft.spaceId, rooms);
  if (field === "isActive") return draft.isActive ? "offered" : "not offered";
  const value = draft[field];
  if (typeof value !== "string" || value.trim() === "") return LEFT_BLANK;
  return field === "minGuests" || field === "minHours" ? leastWords(field, value) : value;
}

function chargedNowWords(type: RateDraft["type"]): string {
  return `It is now charged ${CHARGED[type]}: look again at what you typed before you save it.`;
}

/** A least number that was typed for a way of charging the rate no longer has:
 *  the form has no box for it, so its number is said. One that the person's own
 *  choice of charging put away is not said: it is there again with that choice. */
function leftOutWords(standing: RateDraft, typed: Changes<RateDraft>): readonly string[] {
  if (typed.some(({ field }) => field === "type")) return [];
  const shown = shownChanges(standing, typed);
  return typed.flatMap((change) => {
    const { field, now } = change;
    if ((field !== "minGuests" && field !== "minHours") || typeof now !== "string" || now.trim() === "" || shown.includes(change)) return [];
    return [`It now has no least number of ${field === "minGuests" ? "guests" : "hours"}, so yours, ${now.trim()}, is left out.`];
  });
}

/** What the form says for itself, by how the rate is charged, where the price
 *  list was read again before anything was refused: that a price typed when it
 *  was charged another way is now read as this one, and what is left out. */
export function chargedSinceWords(original: RateDraft | null, standing: RateDraft, typed: Changes<RateDraft>): readonly string[] {
  const priced = typed.some(({ field }) => field === "amount") && !typed.some(({ field }) => field === "type");
  const read = original !== null && original.type !== standing.type && standing.type !== "tiered" && priced ? [chargedNowWords(standing.type)] : [];
  return [...read, ...leftOutWords(standing, typed)];
}

/** How a rate now stands in a field a colleague changed and the form does not
 *  mark, where what was typed is read with it: a price means another thing by
 *  the head than for the booking, and a first date is held to the last. */
function standsNow(field: RateChangedSinceSeen["fields"][number], rule: RateAsItStands): string | null {
  switch (field) {
    case "type":
      return rule.type === "tiered" ? "It now goes by guest numbers, so no price can be set for it here." : chargedNowWords(rule.type);
    case "amount":
      // By guest numbers it has no price of its own, which "type" has said; a least number is said for itself.
      return rule.type === "tiered" ? null : `Its price is now ${priceWords({ ...rule, minGuests: null, minHours: null })}.`;
    case "minGuests":
    case "minHours": {
      // As it is charged: a number left from another way of charging is asked of nobody.
      const least = draftOf(rule)[field];
      return least === "" ? null : `It now asks for at least ${leastWords(field, least)}.`;
    }
    case "validFrom":
    case "validTo": {
      const date = rule[field];
      const which = field === "validFrom" ? "first" : "last";
      return date === null ? `It now has no ${which} date.` : `Its ${which} date is now ${dateWords(date)}.`;
    }
    default:
      return null;
  }
}

/** Where the form holds a field of a rate. */
function heldIn(field: RateChangedSinceSeen["fields"][number]): keyof RateDraft {
  return field === "appliesFrom" ? "from" : field === "appliesUntil" ? "until" : field;
}

/** Under a field that the person has typed in, what stands on the list there now: put there by a press of their own that
 *  nobody answered, or by somebody else. */
export function besideWords(field: keyof RateDraft, value: string, rule: PricingRule | null, own: readonly UpdatePricingRuleInput[]): string {
  if (rule === null || !putThereByOwn(rule, PRICING_RULE_SEEN_FIELDS.filter((one) => heldIn(one) === field), own)) return savedElsewhereWords(value);
  return field === "amount" ? `Your ${value} was saved.` : `Your earlier change was saved: ${value}`;
}

/** A change to a rate refused for a colleague's. The form goes on over the
 *  rate as it stands: a field it shows that both changed has what was saved
 *  beside the person's words. Any other that stood in the way is said here,
 *  since nothing in the form marks it, and so is a least number that was typed
 *  for a way of charging the rate no longer has. */
export function rateNotSavedWords(refused: Pick<RateChangedSinceSeen, "fields">, rule: RateAsItStands, typed: Changes<RateDraft>, nowMs: number, zone: string): string {
  const standing = draftOf(rule);
  const shown = shownChanges(standing, typed);
  const marked = changedByBoth(standing, shown).map(({ field }) => field);
  const theirs = refused.fields.filter((field) => !marked.includes(heldIn(field))).map((field) => standsNow(field, rule)).filter((words) => words !== null);
  const said = [...new Set(theirs), ...leftOutWords(standing, typed)];
  const beside = refused.fields.some((field) => marked.includes(heldIn(field)));
  if (said.length === 0 && beside) return notSavedWords("rate", rule.updatedAt, nowMs, zone);
  const rest = beside ? ["The saved version of the rest is shown beside yours."] : said.length === 0 ? ["Look at it again before you save it."] : [];
  return notSavedNowWords("rate", rule.updatedAt, nowMs, [...said, ...rest].join(" "), zone);
}

/** The words kept of a change that was refused: each field that stood in the
 *  way goes on from what the list showed at the press, so what is saved now
 *  stands beside it, also where a colleague put back what was there first. */
export function rateWordsRefused(words: RateWords, refused: Pick<RateChangedSinceSeen, "fields">, shown: RateDraft): RateWords {
  const fields = refused.fields.map(heldIn);
  return { ...words, changes: words.changes.map((change) => fields.includes(change.field) ? { ...change, was: shown[change.field] } : change) };
}

/** The price list with a rate as a colleague left it, until it is read again. */
export function withRateAsItStands(desk: PricingDesk, rule: RateAsItStands): PricingDesk {
  return { ...desk, rules: desk.rules.map((one) => one.id === rule.id ? { ...one, ...rule } : one) };
}

/** The price list with a rate just saved on it, until it is read again: the
 *  rate is there to be opened at once, with who changed it. */
export function withSavedRate(desk: PricingDesk, saved: PricingRule, by: string, at: string): PricingDesk {
  const held = desk.rules.find((rule) => rule.id === saved.id);
  const rule: DeskRule = {
    createdAt: at, ...held, ...saved, updatedAt: at, deletedAt: null,
    history: [{ action: held === undefined ? "created" : "updated", at, by, summary: `${held === undefined ? "Added" : "Changed"} "${saved.name}".` }, ...(held?.history ?? [])],
  };
  return { ...desk, rules: held === undefined ? [...desk.rules, rule] : desk.rules.map((one) => one.id === saved.id ? rule : one) };
}
