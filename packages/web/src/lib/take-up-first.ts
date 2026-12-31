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

/** Said on an event's page that this account does not open, and by the card that stands in front of both pages
 *  while the account opens nothing here (WorkspaceAccessGate.tsx). It never says whether there is such an event. */
export const NOT_THIS_ACCOUNT = "This event is not linked to the account you are signed in with. If the venue invited you, sign in with the address it wrote to.";

/** The same, by that card in front of "Your events", which is about no one event. */
export const NO_EVENT_FOR_THIS_ACCOUNT = "No event is linked to the account you are signed in with. If a venue invited you, sign in with the address it wrote to.";

/** Said to a venue's own people, its caterers and Venviewer's: their account takes up none. */
const worksForAVenue = (invitedTo: string): string =>
  `You are signed in with a work account, and an invitation cannot be used with one. If you were invited to ${invitedTo}, ask the venue to invite another address of yours.`;
/** On an event's page. */
export const WORK_ACCOUNT_AT_THIS_EVENT = worksForAVenue("this event");
/** On "Your events". */
export const WORK_ACCOUNT_AT_YOUR_EVENTS = worksForAVenue("an event");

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
