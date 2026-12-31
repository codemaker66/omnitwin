import {
  HOURS_WITH_THE_VENUE, NO_BOOKING, NO_LONGER_GOING_AHEAD, NO_TIME_TO_SET, PLANNER_TIME_NO_BOOKING, paperDay, readyByWords, sheetClock, sheetTimes, venueZoneLabel,
  type HallkeeperSheetV2, type PhaseDeadline,
} from "@omnitwin/types";

// ---------------------------------------------------------------------------
// What a hallkeeper keeps in view (roadmap N4): the hour the room must be
// ready, and the needs that must not be missed, read from the planner's own
// instructions. Pure, so the sheet renders them and tests hand in cases.
//
// Nothing here says "none" for what nobody recorded: an allergy nobody wrote
// down is not an allergy nobody has.
// ---------------------------------------------------------------------------

// The zone's name in words lives in @omnitwin/types, shared with the printed sheet.
export { venueZoneLabel };

/** The zone to name beside the sheet's times, or null when the reader's
 *  device already keeps the venue's clock. */
export function zoneNote(venueZone: string, deviceZone: string | undefined): string | null {
  return deviceZone === venueZone ? null : venueZoneLabel(venueZone);
}

/** The reader's own zone; undefined where the runtime cannot say. */
export function deviceZone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return undefined;
  }
}

/** The venue's calendar day of an instant, as YYYY-MM-DD. */
export function venueDay(ms: number, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(ms);
}

/** The printed sheet's times, as the screen's card gives them (sheetTimes,
 *  shared with the PDF): when setup starts, when the room must be ready, when
 *  guests come in and the day, on the venue's clock, the day with its year
 *  when that is not the year of `printedAt` (paperDay). A time on another day
 *  than guests come in leads with its weekday ("Fri 16:00"). A ready-by time
 *  after guests come in is the planner's and is said, never hidden; so is a
 *  window that leaves no time to set the room. With no booking, a planner's
 *  time is given as theirs, as on the PDF, the phone card and the Day Board;
 *  without one either, the line says no booking holds the room yet, or, for
 *  a sheet opened for an event cancelled or lost (`eventNotGoingAhead`), that
 *  it is no longer going ahead, as the screen's card does. A client whose own
 *  plan serves an event they are not let in to is told to ask the venue. */
export function formatSheetTimes(sheet: Pick<HallkeeperSheetV2, "timing" | "instructions" | "hoursWithVenue">, timeZone: string, printedAt: string, eventNotGoingAhead = false): string {
  const times = sheetTimes(sheet);
  const time = (iso: string): string => sheetClock(iso, times.guestsIn, timeZone);
  if (sheet.timing === null) {
    const askTheVenue = sheet.hoursWithVenue === true;
    if (times.readyBy !== null) return `Ready by ${time(times.readyBy)} · ${askTheVenue ? HOURS_WITH_THE_VENUE : PLANNER_TIME_NO_BOOKING}`;
    return askTheVenue ? HOURS_WITH_THE_VENUE : eventNotGoingAhead ? NO_LONGER_GOING_AHEAD : NO_BOOKING;
  }
  const day = paperDay(sheet.timing.eventStart, timeZone, printedAt);
  const setup = times.setupFrom === null ? "Setup from: not set, as no changeover time is recorded for this room" : `Setup from ${time(times.setupFrom)}`;
  const after = (times.readyBeforeGuestsMinutes ?? 0) < 0 ? `, ${readyByWords(times) ?? ""}` : "";
  const ready = times.readyBy === null ? "Ready by: not set" : `Ready by ${time(times.readyBy)}${after}`;
  const noTime = times.noTimeToSet ? ` · ${NO_TIME_TO_SET}` : "";
  return `${setup} · ${ready}${noTime} · Guests in ${time(sheet.timing.eventStart)} · ${day}`;
}

/** The planner's next phase deadline still ahead of `nowMs`, or null once
 *  every deadline has passed or none was set. */
export function nextPhaseDeadline(deadlines: readonly PhaseDeadline[], nowMs: number): PhaseDeadline | null {
  let next: PhaseDeadline | null = null;
  let nextMs = Number.POSITIVE_INFINITY;
  for (const deadline of deadlines) {
    const at = Date.parse(deadline.deadline);
    if (!Number.isFinite(at) || at <= nowMs || at >= nextMs) continue;
    next = deadline;
    nextMs = at;
  }
  return next;
}

/** The date of a time on the venue's clock ("Fri 2 Oct"), or null when it is
 *  `day`, where its hour alone is read right. With no `day` known (null) it is
 *  always given: an hour alone would be read as the event's day. */
export function dateUnlessOn(day: string | null, iso: string, timeZone: string): string | null {
  const ms = Date.parse(iso);
  if (venueDay(ms, timeZone) === day) return null;
  return new Date(ms).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone });
}

/** A deadline's time on the venue's clock, with its day when that is not
 *  `day` (the event's day; in "Keep in view", today's when the sheet has no
 *  event date), or when `day` is null; used too for when the sheet last read
 *  the shared checks, against today. */
export function deadlineWhen(iso: string, timeZone: string, day: string | null): string {
  const time = new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone });
  const date = dateUnlessOn(day, iso, timeZone);
  return date === null ? time : `${date}, ${time}`;
}

// Access needs and allergies are worded once, in @omnitwin/types, so the
// printed sheet and this screen say the same thing.
export { accessNeeds, allergyFacts, type AllergyFacts } from "@omnitwin/types";

/** The number in what a person typed: from its first digit, or the plus before
 *  it, with the bracket just before that, up to the first letter, slash, comma,
 *  semicolon or hash. A slash or a comma that comes too early to follow a whole
 *  number stands inside it ("0141/552 2418"): before the ninth digit of one that
 *  begins with 0 or a plus, before the fifth of any other. A name in front, an
 *  extension and a second number are not part of it. */
const TYPED_NUMBER = /\(?(?:(?:\+[^\p{L}\d/,;#]*\d|0)(?:[^\p{L}\d/,;#]*(?:[/,][^\p{L}\d/,;#]*)?\d){0,8}|\d(?:[^\p{L}\d/,;#]*(?:[/,][^\p{L}\d/,;#]*)?\d){0,4})[^\p{L}/,;#]*/u;

/** A phone number as a `tel:` target: digits and a leading plus only. The
 *  British "(0)" is the trunk digit a caller from abroad leaves out: it never
 *  reaches a number dialled with its country code (+ or 00), and a number
 *  typed without one is dialled with it. */
export function telHref(phone: string): string {
  const typed = TYPED_NUMBER.exec(phone)?.[0] ?? "";
  const number = /^\(?(?:\+|00)/u.test(typed) ? typed.replace(/\(0\)/gu, "") : typed;
  return `tel:${/^\(?\+/u.test(number) ? "+" : ""}${number.replace(/\D/gu, "")}`;
}
