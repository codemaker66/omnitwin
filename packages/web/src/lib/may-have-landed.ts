import { ApiError } from "../api/client.js";

/**
 * Whether the API turned the request away because it could not ask the sign-in
 * service who sent it. A server's failure by its number (503), but given before
 * the request was looked at: nothing was done.
 */
export function senderNotChecked(failure: unknown): boolean {
  return failure instanceof ApiError && failure.code === "SIGN_IN_UNAVAILABLE";
}

/**
 * Whether a save that failed this way may have been stored all the same. A
 * refusal (any 4xx but 408) is answered before anything is written. No answer
 * at all, a timeout, a server or gateway failure (a gateway can give up after
 * the commit) and an answer this page cannot read can each follow a save that
 * was stored. It stands apart from what a planner does about it
 * (unheard-save.ts), so a client's page can ask without carrying the planner.
 */
export function saveMayHaveLanded(failure: unknown): boolean {
  if (!(failure instanceof ApiError)) return true;
  if (senderNotChecked(failure)) return false;
  if (failure.status === 408) return true;
  return failure.status < 400 || failure.status >= 500;
}

/** Answers that come before a change is looked at at all: signed out, not
 *  allowed, too many requests. So does senderNotChecked's. */
const SETTLES_NOTHING: readonly number[] = [401, 403, 429];

/** Whether a failure is such an answer. To a change asked for again it says
 *  nothing of what became of it the first time. */
export function settlesNothing(failure: unknown): failure is ApiError {
  return failure instanceof ApiError && (SETTLES_NOTHING.includes(failure.status) || senderNotChecked(failure));
}

/** Whether nobody can say what became of a change that failed this way.
 *  `askedAgain`: it had been sent once before, under the same id, and that
 *  answer was lost. */
export function leavesUnknown(failure: unknown, askedAgain: boolean): boolean {
  return saveMayHaveLanded(failure) || (askedAgain && settlesNothing(failure));
}
