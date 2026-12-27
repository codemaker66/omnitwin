import { takeUpEventInvitations } from "../api/event-invitations.js";

// ---------------------------------------------------------------------------
// A client's own pages take up before they read.
//
// The venue lets a person in to an event by their address. The event is theirs
// from the moment they take that up, and nothing they read does it for them:
// so "Your events" and an event's page ask for it first, and read then.
//
// Taking up is never what a page waits for. Without an answer in
// TAKE_UP_LIMIT_MS, without a connection or refused, the page reads what it
// can, and says of an event that it does not find only what it knows: that
// the invitations could not be checked.
// ---------------------------------------------------------------------------

/** What came of it. `not known`: no answer, so somebody may be let in to more than the page can read. */
export type TakingUp = "taken up" | "works for a venue" | "not known";

/** Longer than a sleepy server or a slow line needs, and short enough to stand before an empty page. */
export const TAKE_UP_LIMIT_MS = 5_000;

/** Said on both pages, to a venue's own people, its caterers and Venviewer's: their account takes up none. */
export const WORKS_FOR_A_VENUE = "The account you are signed in with is a work account, so it takes up no invitation to an event. If you were invited to one, ask the venue to invite another address of yours.";

/** Ends when `signal` does, or when the time is over, whichever is first; it never fails. */
export async function takeUpFirst(signal: AbortSignal): Promise<TakingUp> {
  const stop = new AbortController();
  const end = (): void => { stop.abort(); };
  const over = new Promise<"not known">((resolve) => {
    stop.signal.addEventListener("abort", () => { resolve("not known"); }, { once: true });
  });
  const timer = setTimeout(end, TAKE_UP_LIMIT_MS);
  if (signal.aborted) end();
  else signal.addEventListener("abort", end, { once: true });
  try {
    // Raced, as the sign-in's own token is asked for before the request goes and hears no signal.
    return await Promise.race([
      over,
      takeUpEventInvitations(stop.signal).then((answer) => answer.worksForAVenue ? "works for a venue" as const : "taken up" as const),
    ]);
  } catch {
    return "not known";
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", end);
  }
}
