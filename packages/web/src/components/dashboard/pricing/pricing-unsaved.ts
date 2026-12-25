import type { CompetitorCapture, CompetitorWatch } from "@omnitwin/types";
import type { DeskRule, PricingDesk } from "../../../api/pricing-desk.js";
import type { PricingRule, RateAsItStands, RateChangedSinceSeen, UpdatePricingRuleInput } from "../../../api/pricing.js";
import { LEFT_BLANK, notSavedNowWords, notSavedWords } from "../changed-elsewhere.js";
import { changeRecord, unsavedChanges, withChanges, type Changes } from "../record-changes.js";
import type { CaptureDraft, CompetitorDraft } from "./CompetitorPanels.js";
import { amountMinor, dateWords, draftOf, moneyWords, priceWords, roomName, type RateDraft } from "./pricing-desk-format.js";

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

const CHARGED: Readonly<Record<RateDraft["type"], string>> = {
  flat_rate: "for the booking", per_hour: "by the hour", per_head: "by the head", tiered: "tiered by guest numbers",
};

/** One field of a rate as the form's reader would say it. */
export function rateFieldWords(field: keyof RateDraft, draft: RateDraft, rooms: readonly { readonly id: string; readonly name: string }[]): string {
  if (field === "amount") {
    const minor = amountMinor(draft.amount);
    return minor !== null ? moneyWords(minor) : draft.amount.trim() === "" ? LEFT_BLANK : `£${draft.amount.trim()}`;
  }
  if (field === "type") return CHARGED[draft.type];
  if (field === "spaceId") return roomName(draft.spaceId === "" ? null : draft.spaceId, rooms);
  if (field === "isActive") return draft.isActive ? "offered" : "not offered";
  const value = draft[field];
  return typeof value === "string" && value.trim() !== "" ? value : LEFT_BLANK;
}

/** How a rate now stands in a field a colleague changed and this person did
 *  not type in, where what they typed is read with it: a price means another
 *  thing by the head than for the booking, and a first date is held to the last. */
function standsNow(field: RateChangedSinceSeen["fields"][number], rule: RateAsItStands): string | null {
  switch (field) {
    case "type":
      return rule.type === "tiered" ? "It now goes by guest numbers, so no price can be set for it here."
        : `It is now charged ${CHARGED[rule.type]}: look again at what you typed before you save it.`;
    case "amount":
      return `Its price is now ${priceWords(rule)}.`;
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

/** A change to a rate refused for a colleague's. A field both changed shows
 *  what was saved beside the person's words; one that only the colleague
 *  changed is said here, since nothing in the form marks it. A rate by guest
 *  numbers has no price in the form for the saved one to stand beside. */
export function rateNotSavedWords(refused: Pick<RateChangedSinceSeen, "fields">, rule: RateAsItStands, sent: UpdatePricingRuleInput, nowMs: number, zone: string): string {
  const theirs = refused.fields.filter((field) => sent[field] === undefined).map((field) => standsNow(field, rule)).filter((words) => words !== null);
  if (theirs.length === 0) return notSavedWords("rate", rule.updatedAt, nowMs, zone);
  const beside = rule.type !== "tiered" && refused.fields.some((field) => sent[field] !== undefined) ? ["The saved version of the rest is shown beside yours."] : [];
  return notSavedNowWords("rate", rule.updatedAt, nowMs, [...new Set(theirs), ...beside].join(" "), zone);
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
