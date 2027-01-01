import { ApiError } from "../../../api/client.js";
import { answerUnknown } from "../answer-unknown.js";

// ---------------------------------------------------------------------------
// Why a read of the nights, or a press on one, did not come through, and what
// the office reads of it. A refusal says that nothing was saved; a lost answer
// says that nobody can tell.
// ---------------------------------------------------------------------------

export type Trouble =
  /** No answer came, or one that does not say what became of it. */
  | "no-answer"
  | "signed-out"
  | "not-allowed"
  | "too-many"
  /** The night has changed since it was read: the newer night is read, and the person asked again. */
  | "changed"
  /** Somebody has opened the night again, so there is nothing to look through yet. */
  | "not-closed"
  | "refused";

export function troubleOf(error: unknown): Trouble {
  if (!(error instanceof ApiError) || error.status === 408 || answerUnknown(error)) return "no-answer";
  if (error.status === 401) return "signed-out";
  if (error.code === "NIGHT_CHANGED") return "changed";
  if (error.code === "NIGHT_NOT_CLOSED") return "not-closed";
  if (error.status === 403) return "not-allowed";
  return error.status === 429 ? "too-many" : "refused";
}

/** What is said of a list or a night that could not be read: `what` is "The nights" or "This night". */
export function notReadWords(trouble: Trouble, what: string): string {
  switch (trouble) {
    case "signed-out": return `Your sign-in has run out, so ${lowered(what)} could not be read. Sign in again.`;
    case "not-allowed": return `This sign-in may not read ${lowered(what)}. Ask whoever looks after the venue’s accounts.`;
    case "too-many": return `${what} could not be read: the venue is asking for a pause. Try again in a moment.`;
    default: return `${what} could not be read.`;
  }
}

function lowered(what: string): string {
  return `${what.charAt(0).toLocaleLowerCase("en-GB")}${what.slice(1)}`;
}

/**
 * What is said of a look through a night that was not saved, or that nobody
 * can tell of. `away` is for somebody who has left the Nights page since.
 */
export function notSavedWords(trouble: Trouble, away = false): string {
  const kept = away ? "What you typed is kept on the Nights page" : "What you typed is still here";
  switch (trouble) {
    case "no-answer": return `No answer came, so nobody can tell whether this was saved. ${kept}.`;
    case "signed-out": return `Your sign-in has run out, so nothing was saved. ${kept}: sign in again, then press once more.`;
    case "not-allowed": return `This sign-in may not look through the venue’s nights now, so nothing was saved. ${kept}.`;
    case "changed": return `Something came in or was changed after this night was read, so nothing was saved. ${kept}. Read what is new, then press again.`;
    case "not-closed": return `Somebody has opened this night again, so it can be looked through once it is closed. Nothing was saved. ${kept}.`;
    case "too-many": return `The venue is asking for a pause, so nothing was saved. ${kept}. Press again in a moment.`;
    case "refused": return `The venue did not take this, so nothing was saved. ${kept}.`;
  }
}

/** No answer came, but the night has been read since and does not show the look: a press again is the same press. */
export function notSeenWords(away = false): string {
  return `No answer came, and the night does not show what you chose. ${away ? "It is kept on the Nights page" : "It is still here"}: press again.`;
}

/** The same of closing a night that nobody closed. `refusal` is the venue's own sentence, where it is about the night. */
export function notClosedWords(trouble: Trouble, refusal: string | null): string {
  switch (trouble) {
    case "no-answer": return "No answer came, so nobody can tell whether the night was closed.";
    case "signed-out": return "Your sign-in has run out, so the night was not closed. Sign in again, then press once more.";
    case "not-allowed": return "This sign-in may not close the venue’s nights now, so it was not closed.";
    case "too-many": return "The venue is asking for a pause, so the night was not closed. Press again in a moment.";
    default: return refusal ?? "The venue did not take this, so the night was not closed.";
  }
}

export const NOT_SEEN_CLOSED = "No answer came, and the night is still not closed. Press again.";
export const OPENED_AGAIN = "Somebody has opened this night again since it was closed. Press again to close it.";
