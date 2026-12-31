// ---------------------------------------------------------------------------
// Whose clock the staff's pages read and write by.
//
// Every hour on the Diary, in Find, on the desks and in a reply is the
// venue's: "18:00" is six in the evening in the hall, wherever the person who
// types it is sitting. The sign-in says which clock that is (GET /auth/me),
// before any staff page is drawn, and the auth store keeps it here. So what
// reads the time without naming a clock reads it by that one, and nothing has
// to hand a zone down through thirty components, where one that forgot would
// quote a free room on the wrong day.
//
// Whoever is not staff of a venue (a client, the platform's own people, a
// visitor) reads by the first venue's clock, as every page did before. A page
// about one venue in particular still names that venue's zone itself.
// ---------------------------------------------------------------------------

/** The clock of the Trades Hall, and of every page that knows of no other. */
export const VENUE_TIME_ZONE = "Europe/London";

let ofTheSignIn: string | null = null;

/** The clock to read by now. Asked for each time, never kept in a constant. */
export function venueTimeZone(): string {
  return ofTheSignIn ?? VENUE_TIME_ZONE;
}

/** Told by the auth store alone, with each person it confirms or lets go. A
 *  zone that this browser does not know (an old one, a new name) would break
 *  every page that prints an hour, so it is not taken. */
export function readByTheClockOf(timeZone: string | null | undefined): void {
  if (timeZone === ofTheSignIn) return;
  ofTheSignIn = timeZone === null || timeZone === undefined || !isKnown(timeZone) ? null : timeZone;
}

function isKnown(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone });
    return true;
  } catch {
    return false;
  }
}
