import { ApiError } from "../api/client.js";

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
  if (failure.status === 408) return true;
  return failure.status < 400 || failure.status >= 500;
}
