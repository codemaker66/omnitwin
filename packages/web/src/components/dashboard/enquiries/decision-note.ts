import type { ConfirmTarget } from "./EnquiryPanel.js";

// ---------------------------------------------------------------------------
// The note written for a decision on an enquiry (desk-words.ts keeps it). Each
// decision keeps its own: a note for the team's timeline must never turn up in
// the box for the note a declined client is sent.
// ---------------------------------------------------------------------------

export interface DecisionNote {
  readonly enquiryId: string;
  /** Whose enquiry, as the list of notes not saved names it. */
  readonly title: string;
  readonly to: ConfirmTarget;
  readonly note: string;
  /** The decision is on its way with it. */
  readonly sending: boolean;
  /** The question was cancelled. The note is there when the question is asked
   *  again, but nobody is told that it is waiting. */
  readonly setAside: boolean;
}

/** What the kept note is filed under. */
export function noteRecord(enquiryId: string, to: ConfirmTarget): string {
  return `${enquiryId}/${to}`;
}

/** Whether an enquiry in this state still offers the decision. */
export function offersDecision(state: string, request: boolean, to: ConfirmTarget): boolean {
  if (to === "archived") return request && (state === "submitted" || state === "under_review");
  if (request) return false;
  return to === "under_review" ? state === "submitted" : state === "under_review";
}

interface NoteWords {
  /** "What you had written for declining …". */
  readonly doing: string;
  /** The button that asks for it again. */
  readonly button: string;
  /** What has not happened to the note. */
  readonly not: string;
}

export const NOTE_WORDS: Readonly<Record<ConfirmTarget, NoteWords>> = {
  under_review: { doing: "starting the review", button: "Start review with a note", not: "saved" },
  approved: { doing: "approving", button: "Approve…", not: "saved" },
  rejected: { doing: "declining", button: "Decline…", not: "sent" },
  archived: { doing: "marking it done", button: "Mark done with a note", not: "saved" },
};
