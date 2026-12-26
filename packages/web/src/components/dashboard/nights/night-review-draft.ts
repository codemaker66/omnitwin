import { MAX_MINOR_UNIT_AMOUNT, nightItemIsChargeable, type Night, type NightItem, type ReviewNight } from "@omnitwin/types";
import { formatMinorAsCurrency, parsePoundsToMinor, poundsRefusal } from "../../../lib/money-input.js";
import { fieldStanding } from "../../../lib/saved-or-yours.js";

// ---------------------------------------------------------------------------
// What the office decides on a night, as it is typed: for each thing used or
// damaged an amount, or that nothing is charged, and a note.
//
// The night is read again under the person's hands, and a colleague may have
// decided, changed or added something meanwhile. So what is typed is kept
// apart from the night and laid over it each time it is read:
//
//   - A thing nobody has decided on is asked about, never taken as nothing.
//   - What a colleague decided while the person was typing stands beside
//     what they typed, and they choose.
//   - An amount typed before the thing itself was changed is asked about
//     once more: it was written for other words.
//   - What was typed for a thing that has been taken away is said, not lost.
//
// Pure: no React and no clock.
// ---------------------------------------------------------------------------

export const NOTHING_TO_CHARGE = "Nothing to charge";

/** What is decided on one thing, as the page says it. An empty charge is one that nobody has decided. */
export interface Decision {
  readonly charge: string;
  readonly note: string;
}
export type DecisionField = keyof Decision;

/** What a person has typed or chosen for one thing. */
export interface ThingDraft {
  /** The amount as it stands in its field; it is kept while "Nothing to charge" is ticked. */
  readonly amount: string;
  readonly nothing: boolean;
  readonly note: string;
  /** What the venue had when they began. */
  readonly was: Decision;
  /** The thing as it was when they chose what to charge for it. */
  readonly revision: number;
  /** Its own words, for when it has been taken away meanwhile. */
  readonly words: string;
}

/** What is typed on one night and not saved. */
export interface NightReviewWords {
  readonly venueId: string;
  readonly day: string;
  readonly things: Readonly<Record<string, ThingDraft>>;
}

export function nightReviewRecord(venueId: string, day: string): string {
  return `${venueId}:${day}`;
}

export function isNightReviewUnsaved(words: NightReviewWords): boolean {
  return Object.keys(words.things).length > 0;
}

/** Why a thing cannot be saved as it stands: nothing chosen, an amount that is none, two versions to choose from, or an amount to look at again. */
export type Lack = "choose" | "correct" | "settle" | "check";

export interface ThingRead {
  readonly item: NightItem;
  /** Its own words, as they are named beside the button. */
  readonly words: string;
  readonly saved: Decision;
  /** What stands in its fields: what is saved, with what is typed here over it. */
  readonly draft: ThingDraft;
  /** Something here differs from what is saved. */
  readonly mine: boolean;
  /** Where a colleague's decision and the person's own differ. */
  readonly ask: readonly DecisionField[];
  readonly lacks: Lack | null;
}

export interface ReviewRead {
  /** The things a price goes under, by id, in the night's order. */
  readonly things: ReadonlyMap<string, ThingRead>;
  readonly lacking: readonly ThingRead[];
  /** Typed for things that have been taken away since. */
  readonly gone: readonly { readonly id: string; readonly draft: ThingDraft }[];
  readonly mine: boolean;
}

// ---------------------------------------------------------------------------
// The amount
// ---------------------------------------------------------------------------

/** "£1,000,000" */
const MOST = formatMinorAsCurrency(MAX_MINOR_UNIT_AMOUNT).replace(/\.00$/u, "");

/** An amount in pence, or null for text that is none, for nothing at all and for more than a charge can be. */
export function readAmount(text: string): number | null {
  const minor = parsePoundsToMinor(text);
  return minor === null || minor === 0 || minor > MAX_MINOR_UNIT_AMOUNT ? null : minor;
}

/** What is said beside an amount that cannot be used. */
export function amountRefusal(text: string): string {
  const minor = parsePoundsToMinor(text);
  if (text.trim() === "" || minor === 0) return "Write an amount, or tick Nothing to charge.";
  if (minor !== null && minor > MAX_MINOR_UNIT_AMOUNT) return `The most that can be entered is ${MOST}.`;
  return poundsRefusal(text, "Write the amount in pounds, like 45 or 2,800.", MOST);
}

/** An amount that is saved, as it stands in the field to be changed: "45", or "45.50". */
function amountText(minor: number | null): string {
  if (minor === null) return "";
  const pence = minor % 100;
  return `${String((minor - pence) / 100)}${pence === 0 ? "" : `.${String(pence).padStart(2, "0")}`}`;
}

/** The charge a draft comes to, in the page's words; text that is no amount as it was typed. */
export function chargeOf(draft: Pick<ThingDraft, "amount" | "nothing">): string {
  if (draft.nothing) return NOTHING_TO_CHARGE;
  const minor = readAmount(draft.amount);
  return minor === null ? draft.amount.trim() : formatMinorAsCurrency(minor);
}

// ---------------------------------------------------------------------------
// One thing
// ---------------------------------------------------------------------------

export function decisionOf(item: NightItem): Decision {
  if (!item.decided) return { charge: "", note: "" };
  return { charge: item.chargeMinor === null ? NOTHING_TO_CHARGE : formatMinorAsCurrency(item.chargeMinor), note: item.chargeNote ?? "" };
}

/** What is saved, as a draft that changes nothing. */
function draftOf(item: NightItem, words: string): ThingDraft {
  return {
    amount: amountText(item.chargeMinor), nothing: item.decided && item.chargeMinor === null, note: item.decided ? item.chargeNote ?? "" : "",
    was: decisionOf(item), revision: item.revision, words,
  };
}

function takeSaved(draft: ThingDraft, stored: ThingDraft, field: DecisionField): ThingDraft {
  return field === "charge"
    ? { ...draft, amount: stored.amount, nothing: stored.nothing, was: { ...draft.was, charge: stored.was.charge } }
    : { ...draft, note: stored.note, was: { ...draft.was, note: stored.was.note } };
}

function typedDecision(draft: ThingDraft): Decision {
  return { charge: chargeOf(draft), note: draft.note.trim() };
}

function readThing(item: NightItem, words: string, kept: ThingDraft | undefined): ThingRead {
  const saved = decisionOf(item);
  const stored = draftOf(item, words);
  let draft = kept ?? stored;
  let ask: readonly DecisionField[] = [];
  // A thing with no decision on it holds nothing for what is typed to stand beside.
  if (kept !== undefined && item.decided) {
    const standing = fieldStanding<Decision, DecisionField>(["charge", "note"], (field, one, other) => one[field] === other[field], {
      shown: kept.was, now: saved, typed: typedDecision(kept),
    });
    draft = standing.take.reduce((now, field) => takeSaved(now, stored, field), kept);
    ask = standing.ask;
  }
  const typed = typedDecision(draft);
  const mine = typed.charge !== saved.charge || typed.note !== saved.note;
  const lacks = ask.length > 0 ? "settle"
    : typed.charge === "" ? "choose"
      : !draft.nothing && readAmount(draft.amount) === null ? "correct"
        : typed.charge !== saved.charge && draft.revision !== item.revision ? "check" : null;
  return { item, words, saved, draft, mine, ask, lacks };
}

/** Nothing typed: not the same thing as typed and come to the same, or a space could never be typed after what is saved. */
export function isUntouched({ item, words }: Pick<ThingRead, "item" | "words">, draft: ThingDraft): boolean {
  const stored = draftOf(item, words);
  return draft.amount === stored.amount && draft.nothing === stored.nothing && draft.note === stored.note;
}

export function withAmount({ item, draft }: ThingRead, amount: string): ThingDraft {
  return { ...draft, amount, nothing: false, revision: item.revision };
}

export function withNothing({ item, draft }: ThingRead, nothing: boolean): ThingDraft {
  return { ...draft, nothing, revision: item.revision };
}

export function withNote({ draft }: ThingRead, note: string): ThingDraft {
  return { ...draft, note };
}

/** The amount stands for the thing as it reads now. */
export function stillStands({ item, draft }: ThingRead): ThingDraft {
  return { ...draft, revision: item.revision };
}

/** One of two versions chosen. */
export function chosen({ item, words, draft, saved, ask }: ThingRead, field: DecisionField, choice: "saved" | "yours"): ThingDraft {
  const next = choice === "saved" ? takeSaved(draft, draftOf(item, words), field) : { ...draft, was: { ...draft.was, [field]: saved[field] } };
  // Both versions were read against the thing as it stands.
  return ask.every((one) => one === field) ? { ...next, revision: item.revision } : next;
}

// ---------------------------------------------------------------------------
// The night
// ---------------------------------------------------------------------------

/** The night with what is typed laid over it. `wordsOf` names a thing. */
export function readReview(night: Night, wordsOf: (item: NightItem) => string, kept: NightReviewWords | null): ReviewRead {
  const drafts = kept?.things ?? {};
  const things = new Map(night.items.filter((item) => nightItemIsChargeable(item.kind)).map((item) => [item.id, readThing(item, wordsOf(item), drafts[item.id])]));
  const reads = [...things.values()];
  return {
    things,
    lacking: reads.filter((read) => read.lacks !== null),
    gone: Object.entries(drafts).filter(([id]) => !things.has(id)).map(([id, draft]) => ({ id, draft })),
    mine: reads.some((read) => read.mine),
  };
}

/** What is kept once one thing's draft has changed, or null when nothing is left to keep. */
export function keepThing(kept: NightReviewWords | null, at: { readonly venueId: string; readonly day: string }, id: string, draft: ThingDraft | null): NightReviewWords | null {
  const things = Object.fromEntries(Object.entries(kept?.things ?? {}).filter(([one]) => one !== id));
  if (draft !== null) things[id] = draft;
  return Object.keys(things).length === 0 ? null : { venueId: at.venueId, day: at.day, things };
}

/** Whether the night, read after a lost answer, shows that look: everything on it decided as it was sent. */
export function showsLook(night: Night, sent: ReviewNight): boolean {
  if (night.standing !== "reviewed" || night.items.length !== sent.items.length) return false;
  const items = new Map(night.items.map((item) => [item.id, item]));
  return sent.items.every(({ id, chargeMinor, note }) => {
    const item = items.get(id);
    return item !== undefined && item.decided && item.chargeMinor === chargeMinor && item.chargeNote === note;
  });
}

/**
 * The look through the night as it is sent: every item as it was read, so that
 * nothing which came in meanwhile is passed over. Null while something lacks.
 * A note about the building is never charged for, and what was noted on it and
 * on the whole night before stays as it was.
 */
export function reviewBody(night: Night, review: ReviewRead): ReviewNight | null {
  if (night.close === null || review.lacking.length > 0) return null;
  return {
    closeId: night.close.id,
    was: night.review?.at ?? null,
    note: night.review?.note ?? null,
    items: night.items.map(({ id, revision, chargeNote }) => {
      const read = review.things.get(id);
      if (read === undefined) return { id, revision, chargeMinor: null, note: chargeNote };
      const note = read.draft.note.trim();
      return { id, revision, chargeMinor: read.draft.nothing ? null : readAmount(read.draft.amount), note: note === "" ? null : note };
    }),
  };
}
