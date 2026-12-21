import { ApiError } from "../../api/client.js";

// ---------------------------------------------------------------------------
// What the review panel says when a Submit or a Withdraw does not go through.
//
// The routes (packages/api/src/routes/configuration-reviews.ts) answer in their
// own words, written for whoever reads the server's log ("Cannot submit from
// state 'submitted'", "Too many requests — please slow down."). The panel says
// what happened to the layout and what the person can do, in its own words,
// chosen by the answer's code and status, never by its text.
//
// A refusal (an answer of 4xx) is said as not done. No answer, or an answer the
// client could not read, or a server's own failure (5xx), is said as perhaps
// done: the move may have reached the server, so the panel reads the layout
// again (SubmitForReviewPanel) and asks the person to look before pressing
// again. An error of the panel's own (thrown with its own words, as a save that
// did not finish is) is said as it is.
// ---------------------------------------------------------------------------

export type ReviewMove = "submit" | "withdraw";

interface MoveWords {
  /** The layout as it stands after a refusal. */
  readonly notDone: string;
  /** What the person presses to do it again. */
  readonly again: string;
  /** What may have happened when no answer came. */
  readonly mayHave: string;
  readonly cannot: string;
}

const WORDS: Readonly<Record<ReviewMove, MoveWords>> = {
  submit: {
    notDone: "The layout has not gone to the venue",
    again: "send it again",
    mayHave: "the layout may have gone to the venue",
    cannot: "this account cannot send it",
  },
  withdraw: {
    notDone: "The layout has not been taken back from the venue",
    again: "withdraw it again",
    mayHave: "the layout may have been taken back from the venue",
    cannot: "this account cannot withdraw it",
  },
};

function capitalised(words: string): string {
  return `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
}

/** What the panel says when `move` did not go through with `error`. */
export function moveRefusal(error: unknown, move: ReviewMove): string {
  const words = WORDS[move];
  if (!(error instanceof ApiError)) {
    return error instanceof Error && error.message.trim() !== "" ? error.message : `${words.notDone}.`;
  }
  const { status, code } = error;
  // No answer, an answer the client could not read, or the server's own failure: none says whether it was done.
  if (status === 0 || status >= 500) return `No clear answer came back, so ${words.mayHave}. Check where it stands above before you ${words.again}.`;
  switch (code) {
    case "INVALID_TRANSITION":
    case "SNAPSHOT_CONFLICT":
      return `${words.notDone}: its review had already moved on, in another tab or at the venue.`;
    case "RETRY":
      return `${words.notDone}: another change was being saved at the same moment. ${capitalised(words.again)}.`;
    case "FORBIDDEN":
      return `${words.notDone}: ${words.cannot}.`;
    case "INTERNAL_DEMO_REVIEW_REQUIRED":
      return `${words.notDone}: this plan cannot have a practice review. Tick Email the venue's reviewers, then send it.`;
    case "NOT_FOUND":
      return `${words.notDone}: it could not be found. It may have been deleted.`;
    // The panel's request is made by this page: one the route cannot read is mended by the page made afresh.
    case "VALIDATION_ERROR":
      return `${words.notDone}. Reload the page, then ${words.again}.`;
    case "UNAUTHORIZED":
      return `${words.notDone}: you have been signed out. Sign in again, then ${words.again}.`;
    // The API's limit is counted by the minute (index.ts); its answer names no wait (the error normaliser passes on
    // only its words and code), and the limiter's window is never longer than a minute.
    case "RATE_LIMITED":
      return `${words.notDone}: too many requests reached Venviewer from here in the last minute. ${capitalised(words.again)} in a minute.`;
    default:
      return `${words.notDone}. ${capitalised(words.again)}, or reload the page if this goes on.`;
  }
}
