import type { VenueContractTerms } from "@omnitwin/types";
import { changedWhen } from "../changed-elsewhere.js";
import { venueMoment } from "../enquiries/enquiry-desk-format.js";

// ---------------------------------------------------------------------------
// The venue's own terms in their form (T-1115). Pure: the section holds one
// TermsWords, kept for the person in desk-words.ts, and every answer from the
// API goes through one of these, so nothing typed is taken away by an answer
// that comes late.
// ---------------------------------------------------------------------------

export interface TermsWords {
  /** The words in the box. */
  readonly words: string;
  /** The terms they were begun from: what a save is checked against. */
  readonly from: VenueContractTerms;
  /** A colleague's terms, saved since, for the person to choose between; null while there are none. */
  readonly theirs: VenueContractTerms | null;
  /** On their way: they cannot be sent again until that has ended. */
  readonly sending: boolean;
  /** What became of the last save, said beside it. */
  readonly said: string | null;
}

/** What a save of the box would store: none when it is empty. */
export function typedTerms(words: string): string | null {
  const trimmed = words.trim();
  return trimmed === "" ? null : trimmed;
}

/** The form over the terms as they stand, with nothing typed. */
export function openTerms(stored: VenueContractTerms): TermsWords {
  return { words: stored.terms ?? "", from: stored, theirs: null, sending: false, said: null };
}

export function isTermsUnsaved({ words, from }: TermsWords): boolean {
  return typedTerms(words) !== from.terms;
}

/** The terms read again under a form that may hold unsaved words. */
export function meetTerms(kept: TermsWords, now: VenueContractTerms): TermsWords {
  // A save on its way is settled by its own answer; a read older than what stands here says nothing.
  if (kept.sending || now.revision < kept.from.revision) return kept;
  if (!isTermsUnsaved(kept) || typedTerms(kept.words) === now.terms) return openTerms(now);
  return now.revision === kept.from.revision ? kept : { ...kept, theirs: now, said: null };
}

/** The person's choice between what a colleague saved and their own words. */
export function settleTerms(kept: TermsWords, choice: "saved" | "yours"): TermsWords {
  if (kept.theirs === null) return kept;
  return choice === "saved" ? openTerms(kept.theirs) : { ...kept, from: kept.theirs, theirs: null, said: null };
}

/** What saving the box as it stands does, said before the press, or what the saved terms do while nothing has been changed. */
export function savingDoes(words: string, from: VenueContractTerms): string {
  if (typedTerms(words) === null) {
    return from.terms === null
      ? "While the venue keeps none, no agreement prepares itself: its terms are written on each proposal in turn."
      : "Saved empty, no agreement prepares itself from now on: its terms are written on each proposal in turn. Agreements already prepared stay as they are.";
  }
  return `${typedTerms(words) === from.terms ? "An" : "Once saved, an"} agreement is prepared from these terms the moment a client accepts a proposal with a price, and the client can sign it on their link. `
    + "Agreements already prepared stay as they are. Accepted proposals with a price and no agreement yet are counted on the Proposals desk under Agreement not signed, and their agreements can be prepared there.";
}

/** "Last saved by Catherine Tait, Tue 27 Oct, 14:05." */
export function lastSavedWords(stored: VenueContractTerms): string {
  if (stored.updatedAt === null) return "The venue has not kept any terms here yet.";
  const who = stored.updatedBy === null ? "" : ` by ${stored.updatedBy}`;
  return `Last saved${who}, ${venueMoment(stored.updatedAt) ?? stored.updatedAt}.`;
}

/** A save refused because a colleague saved first. */
export function changedTermsWords(theirs: VenueContractTerms, nowMs: number): string {
  const when = theirs.updatedAt === null ? "" : changedWhen(theirs.updatedAt, nowMs);
  return `These terms were changed elsewhere${when === "" ? "" : ` ${when}`}, so yours are not saved. Choose which are to stand.`;
}
