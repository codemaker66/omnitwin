import { useCallback, useSyncExternalStore } from "react";
import type { EventInstructions, UnreadInstruction } from "@omnitwin/types";
import type { LayoutReading } from "./event-details-put-back.js";
import type { UnansweredSave, Unsettled } from "./event-details-unanswered-save.js";
import { onUnsentWordsChange, unsentWords } from "./unsent-words.js";

// ---------------------------------------------------------------------------
// What a person has typed in Event details and not saved, for when the sheet
// goes without having asked them.
//
// A sign-in can end by itself, or in another tab, with the sheet open. The
// planner then puts its page up afresh, or the sheet reads its layout again,
// and it does the same once the person has signed in again: each of them took
// what was typed. So it is kept with the house's other unsent words
// (unsent-words.ts), under its person and its layout and by the same rules: in
// this page's memory and nowhere else, given back to that person only, and
// gone once it is saved, discarded, or left behind at Sign Out. An allergy
// note may be among it, which is one more reason for no more than that.
//
// It is kept whole, with the copy the draft is merged from, so the sheet goes
// on from it as if it had stayed open: a colleague's save made meanwhile is
// kept, or asked about, as it always is (T-935).
// ---------------------------------------------------------------------------

/** Whose the draft on a sheet is, and of which layout. */
export interface DetailsOf {
  readonly person: string;
  /** The sign-in they typed it under, as the sign-in service names it; null where there is no such service. */
  readonly identity: string | null;
  readonly configId: string;
}

/** The sheet as it stood. */
export interface KeptDetails {
  readonly draft: EventInstructions;
  /** The copy that a save of it is merged from, and what is still open about that copy (T-935, T-1016). */
  readonly opened: EventInstructions;
  readonly unsettled: readonly Unsettled[];
  readonly reading: LayoutReading | null;
  readonly unread: readonly UnreadInstruction[];
  /** A save of it that had no answer, or had none yet. */
  readonly unanswered: UnansweredSave | null;
  /** The "remember" box, where the person changed it, and whether the allergy note came from memory. */
  readonly ticked: boolean | null;
  readonly prefilled: boolean;
}

const kept = unsentWords<KeptDetails>(
  () => 1,
  (count) => count === 1 ? "the event details of a layout" : `the event details of ${String(count)} layouts`,
  { signedOutToo: true },
);

/** Who last typed on each layout's sheet here, so that a page nobody is signed in to can say that something waits. */
const lastToType = new Map<string, DetailsOf>();

export function keepDetails(whose: DetailsOf, details: KeptDetails): void {
  lastToType.set(whose.configId, whose);
  kept.change(whose.person, whose.configId, () => details);
}

export function keptDetails(whose: DetailsOf): KeptDetails | null {
  return kept.recall(whose.person, whose.configId);
}

export function forgetDetails(whose: DetailsOf): void {
  if (keptDetails(whose) !== null) kept.change(whose.person, whose.configId, () => null);
}

/**
 * A save has its answer, perhaps after its sheet has gone. Stored, a draft that
 * is as it was sent waits for nobody, and one typed on since stands on what was
 * sent, as the open sheet does then. Refused (`stored` is null), it is known
 * not to be saved.
 */
export function settleKeptDetails(
  whose: DetailsOf, sent: { readonly draft: EventInstructions; readonly as: EventInstructions }, stored: Pick<KeptDetails, "reading" | "unread"> | null,
): void {
  if (keptDetails(whose) === null) return;
  kept.change(whose.person, whose.configId, (now) => {
    if (now === null || (stored !== null && now.draft === sent.draft)) return null;
    if (now.unanswered?.sent !== sent.as) return now;
    return { ...now, ...(stored === null ? {} : { opened: sent.as, unsettled: [], ...stored }), unanswered: null };
  });
}

/** Not saved, or perhaps saved: a save of it had no answer. */
export type DetailsWaiting = "not saved" | "not known";

function whoseAt(configId: string | null, person: string | null): DetailsOf | null {
  if (configId === null) return null;
  return person === null ? lastToType.get(configId) ?? null : { person, identity: null, configId };
}

/**
 * Whether something typed on a layout's sheet waits here for this person. With
 * nobody signed in, whether something waits at all: never what it is, nor whose.
 */
export function useDetailsWaiting(configId: string | null, person: string | null): DetailsWaiting | null {
  return useSyncExternalStore(onUnsentWordsChange, useCallback(() => {
    const whose = whoseAt(configId, person);
    const details = whose === null ? null : keptDetails(whose);
    if (details === null) return null;
    return details.unanswered === null ? "not saved" : "not known";
  }, [configId, person]));
}

/** The sign-in that what waits on a layout was typed under. */
export function signInWaitedFor(configId: string | null): string | null {
  const whose = whoseAt(configId, null);
  return whose === null || keptDetails(whose) === null ? null : whose.identity;
}
