import type { CalendarBookingEntry } from "@omnitwin/types";
import { eventTitleFor, holdsEmailAddress } from "@omnitwin/types";

// ---------------------------------------------------------------------------
// What a booking is called on the board. The desk titles a hold by whoever
// asked, and somebody who gave no name is filed under the number they rang
// from or their email address ("0141 552 2418 — Wedding"). The board hangs in
// the building, where anybody may read it, so it says what the booking is and
// leaves the number or the address to the desk.
// ---------------------------------------------------------------------------

/** A number at the head of a title, up to the dash the desk writes after it. */
const OPENS_WITH_A_NUMBER = /^\+?[\d\s().-]+(?:(?:ext|x)\.?\s*\d+\s*)?(?=[—–]|$)/iu;

/** A day written in figures, which is no phone number: "14-06-2027 — Fraser". */
const A_DAY_IN_FIGURES = /^\s*\d{1,4}[-./]\d{1,2}[-./]\d{2,4}/u;

function withoutNumber(title: string): string {
  const number = OPENS_WITH_A_NUMBER.exec(title)?.[0] ?? "";
  const digits = number.replace(/\D/gu, "").length;
  return digits < 6 || A_DAY_IN_FIGURES.test(title) ? title : title.slice(number.length);
}

/** The booking's title, or what the booking is when the title says who asked. */
export function boardTitle(entry: Pick<CalendarBookingEntry, "title" | "kind" | "eventType" | "startsAt">, timeZone: string): string {
  const said = withoutNumber(entry.title);
  if (said === entry.title && !holdsEmailAddress(said)) return entry.title;
  return entry.kind === "viewing" ? "Viewing" : eventTitleFor({ name: said, eventType: entry.eventType, startsAt: entry.startsAt }, timeZone);
}
