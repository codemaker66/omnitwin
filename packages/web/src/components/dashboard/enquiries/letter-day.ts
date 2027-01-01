import { getCalendar, listEnquiryBookings } from "../../../api/diary.js";
import type { Enquiry } from "../../../api/enquiries.js";
import { boardRange } from "../../../pages/diary/lib/board-time.js";
import { dayAnswer } from "../../../pages/diary/lib/day-answer.js";
import { enquiryStanding, type EnquiryStanding } from "./enquiry-standing.js";
import { letterDay, type DayReading } from "./reply-letter.js";
import type { EnquiryDay } from "./use-enquiry-day.js";
import type { VenueDirectory } from "./use-venue-rooms.js";

// ---------------------------------------------------------------------------
// The Diary's answer as a letter speaks of it (T-1025): the one the panel
// already holds, and one read by itself for a letter that is about to go. That
// one belongs to the letter, not to the panel: whoever goes on to the next
// enquiry in the meantime loses neither.
// ---------------------------------------------------------------------------

/** What the panel holds. off: no day is asked for, or this reader reads no Diary. */
export type LetterDayState =
  | { readonly status: "off" | "reading" | "failed"; readonly reading: null }
  | { readonly status: "ready"; readonly reading: DayReading };

export function letterDayState(day: Pick<EnquiryDay, "status" | "plan" | "answer">, standing: Pick<EnquiryStanding, "rooms"> | null): LetterDayState {
  const asked = day.plan?.day ?? null;
  if (day.status === "off" || asked === null) return { status: "off", reading: null };
  if (day.answer !== null && day.answer.day !== null && standing !== null) {
    return { status: "ready", reading: { day: letterDay(standing, asked.iso, day.answer.own, day.answer.readAtMs), readAtMs: day.answer.readAtMs } };
  }
  return { status: day.status === "failed" ? "failed" : "reading", reading: null };
}

/** How long a letter waits for the Diary before it says that it could not be read. */
const DAY_GIVE_UP_MS = 10_000;

export async function readLetterDay(enquiry: Enquiry, iso: string, venue: VenueDirectory | null): Promise<DayReading> {
  const { fromMs: startMs, toMs: endMs } = boardRange(Date.parse(`${iso}T12:00:00.000Z`), "day");
  const signal = AbortSignal.timeout(DAY_GIVE_UP_MS);
  const [calendar, own] = await Promise.all([
    getCalendar(enquiry.venueId, new Date(startMs).toISOString(), new Date(endMs).toISOString(), signal),
    listEnquiryBookings(enquiry.id, signal),
  ]);
  const readAtMs = Date.now();
  const rooms = new Map(venue?.rooms ?? []);
  for (const room of calendar.rooms) rooms.set(room.id, { name: room.name, slug: room.slug });
  const standing = enquiryStanding({
    enquiry, own, rooms, published: venue?.published ?? false, nowMs: readAtMs,
    day: { rooms: dayAnswer(calendar.entries, calendar.rooms, { startMs, endMs }, readAtMs), startMs, endMs },
  });
  return { day: letterDay(standing, iso, own, readAtMs), readAtMs };
}
