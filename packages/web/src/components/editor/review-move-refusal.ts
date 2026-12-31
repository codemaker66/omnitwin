import { ConfigurationReviewStatusSchema, isPlannerEditable, type ConfigurationReviewStatus } from "@omnitwin/types";
import { ApiError } from "../../api/client.js";
import { saveMayHaveLanded } from "../../lib/unheard-save.js";

// ---------------------------------------------------------------------------
// What the review panel says when a Submit or a Withdraw does not go through.
//
// The routes (packages/api/src/routes/configuration-reviews.ts) answer in their
// own words, written for whoever reads the server's log ("Cannot submit from
// state 'submitted'", "Too many requests — please slow down."). The panel says
// what happened to the layout and what the person can do, in its own words,
// chosen by the answer's code and status, never by its text.
//
// A refusal (an answer of 4xx) is said as not done, but one made because the
// review had moved on says only what this press did: the layout may well be with
// the venue, sent from another tab or by a press whose answer was lost, and
// words that it was not would have the person take it back. No answer, one the
// client could not read or that stopped part way, a request given up on (408) or
// a server's own failure (5xx) is said as perhaps done, by the rule the saves
// have (unheard-save): the move may have reached the server, so the panel reads
// the layout again (SubmitForReviewPanel) and asks the person to look before
// pressing again. What the panel itself stops, before anything is sent, it says
// in words of its own (ReviewMoveStopped).
// ---------------------------------------------------------------------------

export type ReviewMove = "submit" | "withdraw";

/** A move the panel stopped by itself before it was sent: its words are the panel's own, said as they are. */
export class ReviewMoveStopped extends Error {
  constructor(words: string, options?: ErrorOptions) {
    super(words, options);
    this.name = "ReviewMoveStopped";
  }
}

/** A layout in a state it reaches only by being sent (with the venue, approved, archived) was not sent by this press. */
export const ALREADY_GONE = "This layout has already gone to the venue, so it was not sent again.";
export const ALREADY_GONE_LOOK = `${ALREADY_GONE} Check where it stands above.`;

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

/** Where the layout stands, as a refused move's answer says it (currentStatus); null when it does not. */
function standsAt(error: ApiError): ConfigurationReviewStatus | null {
  const body: unknown = error.body;
  if (typeof body !== "object" || body === null || !("currentStatus" in body)) return null;
  const status = ConfigurationReviewStatusSchema.safeParse(body.currentStatus);
  return status.success ? status.data : null;
}

/**
 * A move refused because the review stands elsewhere than the panel showed. Each sentence is true in every state
 * that leads to it. A layout the review holds, or that is approved or archived, came there only by being sent. In
 * every other state a send is open, so there the route refused it for who asks.
 */
function movedOn(error: ApiError, move: ReviewMove): string {
  const words = WORDS[move];
  const status = standsAt(error);
  if (move === "submit") {
    if (status === null) return `Nothing was sent this time: another change to this layout was being made at the same moment. Check where it stands above before you ${words.again}.`;
    if (isPlannerEditable(status)) return `${words.notDone}: ${words.cannot}.`;
    return ALREADY_GONE_LOOK;
  }
  // The venue began its review at the same moment: it still has the layout, and it can still be taken back.
  if (status === "submitted" || status === "under_review") return `${words.notDone}. Check where it stands above before you ${words.again}.`;
  return "Nothing was taken back this time: this layout's review had already moved on. Check where it stands above.";
}

/** Whether the route refused the move, so that this press is known not to have made it. */
export function isMoveRefused(error: unknown): error is ApiError {
  return error instanceof ApiError && !saveMayHaveLanded(error);
}

/** What the panel says when `move` did not go through with `error`. */
export function moveRefusal(error: unknown, move: ReviewMove): string {
  const words = WORDS[move];
  if (error instanceof ReviewMoveStopped) return error.message;
  if (!isMoveRefused(error)) {
    return `No clear answer came back, so ${words.mayHave}. Check where it stands above before you ${words.again}.`;
  }
  switch (error.code) {
    case "INVALID_TRANSITION":
    case "SNAPSHOT_CONFLICT":
      return movedOn(error, move);
    case "RETRY":
      return `${words.notDone}: another change was being saved at the same moment. ${capitalised(words.again)}.`;
    case "FORBIDDEN":
      return `${words.notDone}: ${words.cannot}.`;
    case "INTERNAL_DEMO_REVIEW_REQUIRED":
      return `${words.notDone}: this plan cannot have a practice review. Tick Email the venue's reviewers, then send it.`;
    case "NOT_FOUND":
      return `${words.notDone}: it could not be found. It may have been deleted.`;
    // A plan the new planner has saved is changed only there; this panel's page can hold it from before that save.
    // Sending can be closed there while this is said, so it promises nothing of what the new planner will do.
    case "PLAN_FORMAT_NEWER":
      return `${words.notDone}: it was last saved in the new planner, so this page cannot ${move === "submit" ? "send it" : "take it back"}. Open it there.`;
    // The panel's request is made by this page: one the route cannot read is mended by the page made afresh.
    case "VALIDATION_ERROR":
      return `${words.notDone}. Reload the page, then ${words.again}.`;
    case "UNAUTHORIZED":
      return `${words.notDone}: you have been signed out. Sign in again, then ${words.again}.`;
    // The API's limit is counted by the minute (its middleware/rate-limits.ts); its answer names no wait (the error
    // normaliser passes on only its words and code), and the limiter's window is never longer than a minute.
    case "RATE_LIMITED":
      return `${words.notDone}: too many requests reached Venviewer from here in the last minute. ${capitalised(words.again)} in a minute.`;
    default:
      return `${words.notDone}. ${capitalised(words.again)}, or reload the page if this goes on.`;
  }
}
