import { and, eq, gt, isNotNull, isNull, notInArray, sql } from "drizzle-orm";
import { EVENT_ENDED_STATUSES } from "@omnitwin/types";
import type { Database } from "../db/client.js";
import { bookings, eventPhases, events } from "../db/schema.js";

type Conn = Pick<Database, "select">;

/** What the Diary still shows ahead. */
export interface BookedAhead {
  readonly bookings: number;
  readonly phases: number;
}

/**
 * What is still to come in one room, or in a whole venue: what the Diary
 * shows there, so a booking that left the Diary, or a phase of an event that
 * ended, holds nothing. A room and a venue are deleted by this one rule.
 *
 * Read it in the transaction that deletes, after the room's or the venue's
 * row is locked FOR UPDATE: every write that puts a booking or a phase into a
 * room takes both rows first (lockLiveRoom), so one written at this moment is
 * either counted here or refused there.
 */
export async function bookedAhead(
  conn: Conn,
  place: { readonly spaceId: string } | { readonly venueId: string },
  now: Date,
): Promise<BookedAhead> {
  const [booked] = await conn.select({ count: sql<number>`count(*)::int` }).from(bookings)
    .where(and(
      "spaceId" in place ? eq(bookings.spaceId, place.spaceId) : eq(bookings.venueId, place.venueId),
      eq(bookings.status, "active"), isNull(bookings.deletedAt), gt(bookings.endsAt, now),
    ));
  const [phased] = await conn.select({ count: sql<number>`count(*)::int` }).from(eventPhases)
    .innerJoin(events, eq(events.id, eventPhases.eventId))
    .where(and(
      "spaceId" in place ? eq(eventPhases.spaceId, place.spaceId) : eq(events.venueId, place.venueId),
      isNull(events.deletedAt), notInArray(events.status, [...EVENT_ENDED_STATUSES]),
      isNotNull(eventPhases.startsAt),
      sql`${eventPhases.startsAt} + make_interval(mins => ${eventPhases.durationMinutes}) > ${now}`,
    ));
  return { bookings: booked?.count ?? 0, phases: phased?.count ?? 0 };
}

/** "2 bookings and 1 event phase", for the refusal; "" when nothing is to come. */
export function bookedAheadWords(ahead: BookedAhead): string {
  return [
    ahead.bookings > 0 ? (ahead.bookings === 1 ? "1 booking" : `${String(ahead.bookings)} bookings`) : null,
    ahead.phases > 0 ? (ahead.phases === 1 ? "1 event phase" : `${String(ahead.phases)} event phases`) : null,
  ].filter((part): part is string => part !== null).join(" and ");
}
