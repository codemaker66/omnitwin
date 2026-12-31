import { and, asc, eq, gt, isNull, lt, notInArray } from "drizzle-orm";
import { EVENT_ENDED_STATUSES, NEXT_SHEETS_DAYS, NEXT_SHEETS_SHOWN, addRotaDays, buildingBoardDay, type NextSetupSheet, type NextSetupSheets } from "@omnitwin/types";
import type { Database } from "../db/client.js";
import { bookings, events, spaces } from "../db/schema.js";
import { clipWords } from "../utils/clip-name.js";
import { daySpan, layoutsFor, layoutsOf, titleOf, type DayVenue } from "./hallkeeper-day-data.js";
import { dayMembership } from "./hallkeeper-day-facts.js";

// ---------------------------------------------------------------------------
// The venue's next approved setup sheets, for its team's first screen (T-1159).
//
// Which layout is a booking's is the day's print's own rule and its own reads
// (hallkeeper-day-data.ts layoutsOf and layoutsFor), narrowed to those whose
// sheet is approved: every one of a booking's is listed, by name, as the day
// prints every one. Which booking a sheet is for is the sheet's own rule
// (hallkeeper-sheet-v2-data.ts bookingForSheet): of an event that holds one
// room twice, the booking that starts first among those not over, because
// that is the one its page opens with. So a sheet is listed once.
//
// The caller has checked who is asking: nothing here reads the reader.
// ---------------------------------------------------------------------------

/** The most bookings that are read: far above seven days of the busiest venue. Past it, how many more there are is not said. */
export const NEXT_SHEETS_BOOKING_CEILING = 300;
/** The longest name that is sent. A title may run to 200 characters; a row shows two lines of it. */
const NAME_MAX = 120;

/**
 * The first sheets of the bookings that hold a room at the venue, are not
 * over at `now`, and begin on its working day or one of the six after it. One
 * that began before and still runs is among them: past midnight, last night's
 * wedding is what somebody is rung about.
 */
export async function nextSetupSheets(db: Database, venue: DayVenue, now: Date): Promise<NextSetupSheets> {
  const today = buildingBoardDay(now.getTime(), venue.dayBoundaryHour, venue.timeZone);
  const lastDay = daySpan(venue, addRotaDays(today, NEXT_SHEETS_DAYS - 1));
  const rows = await db.select({
    id: bookings.id,
    title: bookings.title,
    startsAt: bookings.startsAt,
    endsAt: bookings.endsAt,
    roomId: spaces.id,
    roomName: spaces.name,
    eventId: events.id,
    eventName: events.name,
    eventType: events.eventType,
    eventStartsAt: events.startsAt,
  })
    .from(bookings)
    .innerJoin(spaces, and(eq(spaces.id, bookings.spaceId), isNull(spaces.deletedAt)))
    .innerJoin(events, and(
      eq(events.id, bookings.eventId),
      eq(events.venueId, bookings.venueId),
      isNull(events.deletedAt),
      notInArray(events.status, [...EVENT_ENDED_STATUSES]),
    ))
    .where(and(
      eq(bookings.venueId, venue.id),
      // A hold may never happen, and a prospect holds no room.
      eq(bookings.kind, "ink"),
      eq(bookings.status, "active"),
      isNull(bookings.deletedAt),
      gt(bookings.endsAt, now),
      lt(bookings.startsAt, new Date(lastDay.endMs)),
    ))
    .orderBy(asc(bookings.startsAt), asc(spaces.sortOrder), asc(spaces.name), asc(bookings.id))
    .limit(NEXT_SHEETS_BOOKING_CEILING + 1);

  const held = rows.slice(0, NEXT_SHEETS_BOOKING_CEILING)
    // A hire of the whole eighth day, from midnight, begins before the venue's own hour that day.
    .filter((row) => row.startsAt.getTime() < lastDay.nextMidnightMs
      || dayMembership({ startsAt: row.startsAt.toISOString(), endsAt: row.endsAt.toISOString() }, lastDay) === "today");
  const layouts = await layoutsOf(db, venue.id, [...new Set(held.map((row) => row.eventId))], { approvedOnly: true });

  const bySheet = new Map<string, NextSetupSheet>();
  for (const row of held) {
    const own = layoutsFor(layouts, { eventId: row.eventId, room: { id: row.roomId } });
    for (const layout of own) {
      const key = `${layout.id}|${row.eventId}`;
      if (bySheet.has(key)) continue;
      bySheet.set(key, {
        configurationId: layout.id,
        eventId: row.eventId,
        title: clipWords(titleOf(row, venue.timeZone), NAME_MAX),
        room: clipWords(row.roomName, NAME_MAX),
        layout: own.length > 1 ? clipWords(layout.name, NAME_MAX) : null,
        startsAt: row.startsAt.toISOString(),
        endsAt: row.endsAt.toISOString(),
      });
    }
  }
  const all = [...bySheet.values()];
  const sheets = all.slice(0, NEXT_SHEETS_SHOWN);
  return {
    timeZone: venue.timeZone,
    sheets,
    more: rows.length > NEXT_SHEETS_BOOKING_CEILING ? null : all.length - sheets.length,
  };
}
