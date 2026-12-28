import { ApiError } from "../api/client.js";

// ---------------------------------------------------------------------------
// The web app and the API are released apart, so for some minutes a page can
// ask for a route that the API answering it does not have yet.
// ---------------------------------------------------------------------------

/**
 * Whether the API has no such route: it answers so by its not-found handler,
 * a 404 with the plain NOT_FOUND. Only to be asked about a route whose own
 * 404s have codes of their own (PROPOSAL_NOT_FOUND, VENUE_NOT_FOUND), or
 * something that is gone would be called an update.
 */
export function routeNotThere(failure: unknown): boolean {
  return failure instanceof ApiError && failure.status === 404 && failure.code === "NOT_FOUND";
}

/** What is said of it: what is going on, and that waiting helps. */
export const UPDATING_WORDS = "Venviewer is being updated and cannot do this just yet. Try again in a few minutes.";
