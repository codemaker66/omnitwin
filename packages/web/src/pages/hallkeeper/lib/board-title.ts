import type { CalendarBookingEntry } from "@omnitwin/types";
import { eventTitleFor, holdsEmailAddress } from "@omnitwin/types";

// ---------------------------------------------------------------------------
// What a booking is called on the board. The desk titles a hold by whoever
// asked, and somebody who gave no name is filed under the number they rang
// from or their email address ("0141 552 2418 — Wedding"). The board hangs in
// the building, where anybody may read it, so it says what the booking is and
// leaves the number or the address to the desk, with whatever was written
// beside the number ("0141 552 2418 (work)", "tel 0141 552 2418").
// ---------------------------------------------------------------------------

/** A number at the head of a title, up to the dash the desk writes after it. */
const OPENS_WITH_A_NUMBER = /^\+?[\d\s().-]+(?:,?\s*\(?(?:extension|extn|ext|x)\.?\s*\d+\s*\)?\s*)?(?=[—–]|$)/iu;

/** A day written in figures, which is no phone number: "14-06-2027 — Fraser". */
const A_DAY_IN_FIGURES = /^\s*\d{1,4}[-./]\d{1,2}[-./]\d{2,4}/u;

/** A whole phone number wherever it stands: from the + or the 0 of its code, or as a neighbour says it ("552 2418"). */
const A_WHOLE_NUMBER = /(?<![\p{L}\d])(?:(?:\+\s?\(?\d|\(?0)(?:[\s().-]{0,3}\d){8,13}|[2-9]\d{2}[\s-](?!(?:19|20)\d{2}(?!\d))\d{4})(?!\d)/gu;
/** The dash the desk writes between who asked and the occasion. */
const DASH = /\s[—–-]\s|[—–]/u;

function holdsANumber(text: string): boolean {
  return [...text.matchAll(A_WHOLE_NUMBER)].some(([number]) => !A_DAY_IN_FIGURES.test(number));
}

function numbersCutOut(text: string): string {
  return text.replace(A_WHOLE_NUMBER, (number) => A_DAY_IN_FIGURES.test(number) ? number : "").replace(/\s+/gu, " ").trimEnd();
}

function withoutNumber(title: string): string {
  const number = OPENS_WITH_A_NUMBER.exec(title)?.[0] ?? "";
  if (number.replace(/\D/gu, "").length >= 6 && !A_DAY_IN_FIGURES.test(title)) return numbersCutOut(title.slice(number.length));
  if (!holdsANumber(title)) return title;
  // Whoever is named beside the number goes with it: they are the one who asked.
  const dash = DASH.exec(title);
  if (dash === null) return "";
  return numbersCutOut(holdsANumber(title.slice(0, dash.index)) ? `— ${title.slice(dash.index + dash[0].length)}` : title);
}

/** The booking's title, or what the booking is when the title says who asked. */
export function boardTitle(entry: Pick<CalendarBookingEntry, "title" | "kind" | "eventType" | "startsAt">, timeZone: string): string {
  const said = withoutNumber(entry.title);
  if (said === entry.title && !holdsEmailAddress(said)) return entry.title;
  return entry.kind === "viewing" ? "Viewing" : eventTitleFor({ name: said, eventType: entry.eventType, startsAt: entry.startsAt }, timeZone);
}
