import { useAuthStore } from "../stores/auth-store.js";

// ---------------------------------------------------------------------------
// kept-work — whose the work is that waits on this device, and who sends it
//
// A tablet belongs to the house, not to a person: Elaine marks the doors open
// with no connection, puts it down, and Graham signs in. What waits there was
// done by Elaine, and the record must say so. The queues (the event-day queue
// and the hallkeeper sheet's) keep who did each thing, and one rule holds for
// everything in them, whoever's page sends it and whether anybody pressed:
//
//   - It is sent only while the person who did it is the one signed in.
//   - Whoever else is signed in is told that it waits, whose it is, when it
//     was done and, where they may read that venue's work, what it says. They
//     can do the same thing themselves; it is never sent for them.
//   - Work that nobody's name is with (from a page of before names were kept)
//     is sent only on a person's press, under their name. It leaves the device
//     on a press, or once the board already says the same.
//   - Work of another venue shows neither its words nor a name.
//
// The rule and its words live here, so that the event-day board, the Day
// Board and the sheet say one thing.
// ---------------------------------------------------------------------------

/** What a row of either queue keeps of who did it, and where. A row of
 *  another version of the page may have none of the three. */
export interface KeptWork {
  readonly authorUserId?: string;
  /** Absent when the account has no name; never the sign-in email. */
  readonly authorName?: string;
  /** The venue whose work it is. */
  readonly venueId?: string;
}

/** Whose a kept row is, for the person signed in now. */
export type Whose =
  /** Theirs: only these are sent, and only these are counted as pending. */
  | "mine"
  /** Somebody else's: said, never sent. */
  | "colleague"
  /** Nobody's name is with it: said, and sent or removed on a press. */
  | "nobody"
  /** Of a venue whose work they may not read: neither its words nor a name. */
  | "elsewhere";

/** Work of another person that is older than this can be removed by anybody
 *  of that venue's floor: its author may never sign in here again. */
export const REMOVABLE_AFTER_MS = 24 * 60 * 60 * 1000;

/** The id of the person signed in now, or null: nobody is, or who it is is
 *  still being asked (the store holds no person until the API has answered). */
export function personHere(): string | null {
  return useAuthStore.getState().user?.id ?? null;
}

/** Whether a kept row may be sent now: the person signed in is the one who
 *  did it. Asked again before every send, and again when an answer is in: the
 *  person signed in can change while a sync runs. A row without an author is
 *  nobody's own. */
export function isTheirs(row: KeptWork, personId: string | null = personHere()): boolean {
  return personId !== null && row.authorUserId === personId;
}

/** Whose a kept row is. `mayRead` says whether the person signed in may read
 *  the work it belongs to: the event, sheet or venue it is of is one they
 *  have open. */
export function whoseWork(row: KeptWork, personId: string | null, mayRead: boolean): Whose {
  if (isTheirs(row, personId)) return "mine";
  if (!mayRead) return "elsewhere";
  return row.authorUserId === undefined ? "nobody" : "colleague";
}

/** The person signed in now, as a kept row names them: their id, and their
 *  name when the account has one. Never their sign-in email, which would sit
 *  on the device until the row is sent. With the venue the work is of. */
export function signedAs(venueId: string | null | undefined): (KeptWork & { readonly authorUserId: string }) | null {
  const user = useAuthStore.getState().user;
  if (user === null) return null;
  return {
    authorUserId: user.id,
    ...(user.name.trim() === "" ? {} : { authorName: user.name }),
    ...(venueId === null || venueId === undefined ? {} : { venueId }),
  };
}

/** Who did it, in words: their name, or "A colleague". */
export function keptBy(row: KeptWork): string {
  const name = row.authorName?.trim() ?? "";
  return name === "" ? "A colleague" : name;
}

/** When it goes, or they go: only its author can send it. Not said of a check
 *  on a setup sheet, which may have to be asked about first (SheetKeptTicks). */
export function sentWhen(row: KeptWork, count = 1): string {
  const name = row.authorName?.trim() ?? "";
  return `${count === 1 ? "It is" : "They are"} sent when ${name === "" ? "they sign" : `${name} signs`} in here.`;
}

function dayOf(ms: number, timeZone: string): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone, day: "numeric", month: "long", year: "numeric" }).format(ms);
}

/** When it was done, by the venue's clock: "at 14:02", "yesterday at 14:02",
 *  "on 21 December at 14:02". */
export function doneWhen(iso: string, nowMs: number, timeZone: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "at a time this device did not keep";
  const time = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(ms);
  const day = dayOf(ms, timeZone);
  if (day === dayOf(nowMs, timeZone)) return `at ${time}`;
  if (day === dayOf(nowMs - 24 * 60 * 60 * 1000, timeZone)) return `yesterday at ${time}`;
  return `on ${new Intl.DateTimeFormat("en-GB", { timeZone, day: "numeric", month: "long" }).format(ms)} at ${time}`;
}

/** When a row was checked, as doneWhen says it, and how many it said then where that tells two checks apart. The
 *  number never stands beside "at": the two would read as two times of the day. */
export function checkedWhen(number: number | undefined, when: string): string {
  return number === undefined ? `checked ${when}` : `checked when it said ${String(number)}, ${when}`;
}

/** Whether another person's row may be taken off the device by a colleague. */
export function isOldEnoughToRemove(iso: string, nowMs: number): boolean {
  const ms = Date.parse(iso);
  return Number.isFinite(ms) && nowMs - ms > REMOVABLE_AFTER_MS;
}

/** Said of a row that nobody's name is with. */
export const NOBODYS_NAME = "Saved on this device, and nobody’s name is with it";
export const SEND_UNDER_MY_NAME = "Send it under my name";
export const REMOVE_IT = "Remove it";
export const REMOVED = "Removed from this device.";
export const NOT_REMOVED = "It could not be removed from this device. Try again.";
export const NAME_IS_WITH_IT = "Your name is with it. It is sent when the connection allows; if it is not accepted, this page says so.";
export const NOT_TAKEN = "This device could not put your name with it, so it was not sent. Try again.";

/** All that somebody of another venue is told. */
export const ANOTHER_VENUES_WORK =
  "Work of another venue waits on this device. It is sent when the person who saved it signs in here; there is nothing for you to do.";

/** Somebody's own words in quotation marks, closed as a sentence. */
export function theirWords(text: string): string {
  return `“${text}”${/[.!?…]$/u.test(text.trimEnd()) ? "" : "."}`;
}

/** Asked in place before a row leaves the device unsent. */
export function askToRemove(row: KeptWork | "yours", what: string, count = 1): string {
  const whose = row === "yours" ? "your " : row.authorUserId === undefined ? "the " : row.authorName === undefined ? "a colleague’s " : `${row.authorName}’s `;
  return `Remove ${whose}${what} from this device? ${count === 1 ? "It was never sent, and it" : "They were never sent, and they"} cannot be brought back.`;
}

/** Work kept for other places of the same venue, said where a person looks
 *  for what waits: nothing waits in silence. */
export function elsewhereInVenue(count: number, places: "events" | "sheets"): string {
  const place = places === "events" ? "event’s board" : "sheet";
  return count === 1
    ? `One change for another ${place} waits on this device, and not under your name. Open that ${place} to read it.`
    : `${String(count)} changes for other ${places === "events" ? "events’ boards" : "sheets"} wait on this device, and not under your name. Open that ${place} to read them.`;
}
