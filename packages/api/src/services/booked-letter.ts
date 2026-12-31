import { and, asc, eq, gt, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import { NON_BOOKING_ENQUIRY_TYPES } from "@omnitwin/types";
import { bookings, bookingStatusHistory, emailSends, enquiries, enquiryStatusHistory, spaces } from "../db/schema.js";
import type { Database } from "../db/client.js";
import { outerColumn } from "../utils/outer-column.js";
import type { EmailTransaction } from "./email.js";
import { TEST_VENUE_SUBJECT } from "./test-venue.js";

// ---------------------------------------------------------------------------
// The confirmed bookings that a letter to a client speaks of, and the key of
// one that goes because another booking of theirs was confirmed.
//
// A client whose enquiry nobody had decided is told that they are booked by
// the decision's own email (enquiry-decision-email.ts), under its key. One who
// had been told of the decision before gets the news of each booking under a
// key of its own: the enquiry's id first, as every email about an enquiry has
// it, then the booking's. While that booking stands, that letter is the one
// the desk reads of; once it is called off or over, the decision's is again.
// ---------------------------------------------------------------------------

type Reader = Pick<Database, "select">;

/** What a letter for a booking confirmed later is, as its key names it (email-venue.ts reads the venue from it). */
export const BOOKED_KEY = "enquiry-booked:";

/** How the subject of every letter that says so begins: read back to tell it from an approval's. */
export const BOOKED_SUBJECT = "You are booked";

/** As it is stored: a test venue's says what it is before its own subject. */
const BOOKED_BEGINS = [BOOKED_SUBJECT, `${TEST_VENUE_SUBJECT} ${BOOKED_SUBJECT}`] as const;

export const saysBooked = (subject: string | undefined): boolean => BOOKED_BEGINS.some((begins) => subject?.startsWith(begins) === true);

/** The same, of a row of `email_sends`. */
export const subjectSaysBooked = (): SQL | undefined => or(...BOOKED_BEGINS.map((begins) => sql`starts_with(${emailSends.subject}, ${begins})`));

export function bookedKeyOf(enquiryId: string, bookingId: string): string {
  return `${BOOKED_KEY}${enquiryId}:${bookingId}`;
}

const CLOSED_STATES = ["rejected", "withdrawn", "archived"] as const;
const CLOSED_LIST = sql.raw(CLOSED_STATES.map((state) => `'${state}'`).join(", "));
const REQUEST_LIST = sql.raw(NON_BOOKING_ENQUIRY_TYPES.map((type) => `'${type.replaceAll("'", "''")}'`).join(", "));

/** An enquiry that is closed to a booking: of several of one event, the one that is not is whom a booking of it is for. */
export const isClosed = (state: string): boolean => (CLOSED_STATES as readonly string[]).includes(state);

/** An enquiry that a booking of its event could be for: sent, and no request for something else. */
const couldBeFor = (whose: SQL): SQL => sql`${whose}.state <> 'draft' AND (${whose}.event_type IS NULL OR btrim(${whose}.event_type) NOT IN (${REQUEST_LIST}))`;

/** Another such enquiry of the event of `whose`. */
const besides = (other: SQL, whose: SQL): SQL => sql`${other}.event_id = ${whose}.event_id AND ${other}.venue_id = ${whose}.venue_id AND ${other}.id <> ${whose}.id
    AND ${couldBeFor(other)}`;

/**
 * That a booking made from no enquiry was this one's when its client was told,
 * or was to be: it has a letter of theirs under its own key; or confirming it
 * approved them, in the one transaction, which dates both steps the same; or
 * they were approved while it stood confirmed, before any other enquiry came
 * to its event. It stays theirs whoever writes in afterwards, unless they are
 * declined or withdraw.
 */
export const toldOf = (whose: SQL, bookingId: SQL): SQL => sql`(${whose}.state NOT IN ('rejected', 'withdrawn') AND (
    EXISTS (SELECT 1 FROM ${emailSends} its WHERE its.idempotency_key = ${BOOKED_KEY}::text || ${whose}.id::text || ':' || ${bookingId}::text)
    OR EXISTS (SELECT 1 FROM ${bookingStatusHistory} made JOIN ${enquiryStatusHistory} decided ON decided.enquiry_id = ${whose}.id AND decided.created_at >= made.created_at
      WHERE made.booking_id = ${bookingId} AND made.to_state = 'ink' AND decided.to_status = 'approved'
        AND (decided.created_at = made.created_at OR NOT EXISTS (SELECT 1 FROM ${enquiries} earlier
          WHERE ${besides(sql.raw("earlier"), whose)} AND earlier.created_at <= decided.created_at)))))`;

/**
 * That a booking made from no enquiry is `whose`: no other of its event was
 * told of it, and this one was, or else its event has no other, or every other
 * is closed and `whose` is not. The same choice as enquiryFor in
 * booked-client.ts makes: a booking is one client's, and never read as
 * everybody's whose enquiry came to the same event.
 */
const isTheirs = (whose: SQL, bookingId: SQL): SQL => sql`(NOT EXISTS (SELECT 1 FROM ${enquiries} heard WHERE ${besides(sql.raw("heard"), whose)} AND ${toldOf(sql.raw("heard"), bookingId)})
    AND (NOT EXISTS (SELECT 1 FROM ${enquiries} beside WHERE ${besides(sql.raw("beside"), whose)}
        AND (${whose}.state IN (${CLOSED_LIST}) OR beside.state NOT IN (${CLOSED_LIST})))
      OR ${toldOf(whose, bookingId)}))`;

const WHOSE = sql.raw("whose");

const STANDS_CONFIRMED = sql.raw("stands.venue_id = whose.venue_id AND stands.kind = 'ink' AND stands.status = 'active' AND stands.deleted_at IS NULL AND stands.ends_at > now()");

/** A booking of the enquiry `whose` that stands confirmed and is not over: made from it, or, where it was made from none, its event's and `whose` (isTheirs). */
const STANDS = sql`(stands.enquiry_id = whose.id OR (stands.enquiry_id IS NULL AND stands.event_id = whose.event_id AND ${isTheirs(WHOSE, sql.raw("stands.id"))}))
    AND ${STANDS_CONFIRMED}`;

const ITS_KEY = sql`${BOOKED_KEY}::text || whose.id::text || ':' || stands.id::text`;

/** The newest such letter begun since the enquiry was last decided, for a booking that still stands: its key, or when it was begun. */
export function bookedLetter(column: "idempotency_key" | "created_at", enquiryId: SQL, decidedAt: SQL): SQL {
  return sql`(SELECT told.${sql.raw(column)} FROM ${enquiries} whose JOIN ${bookings} stands ON ${STANDS} JOIN ${emailSends} told ON told.idempotency_key = ${ITS_KEY}
    WHERE whose.id = ${enquiryId} AND told.created_at >= coalesce(${decidedAt}, told.created_at)
    ORDER BY told.created_at DESC, told.id DESC LIMIT 1)`;
}

/** Every letter that told this enquiry's client of a booking and went, as rows of `sent_at`, whatever has become of the booking since. */
export function bookedLettersGone(enquiryId: SQL): SQL {
  return sql`SELECT letter.sent_at FROM ${enquiries} whose JOIN ${bookings} told_of ON (told_of.enquiry_id = whose.id OR told_of.event_id = whose.event_id)
    JOIN ${emailSends} letter ON letter.idempotency_key = ${BOOKED_KEY}::text || whose.id::text || ':' || told_of.id::text
    WHERE whose.id = ${enquiryId} AND letter.status IN ('sent', 'complained')`;
}

/** The enquiries of a venue with such a letter that is not recorded as gone. */
export async function bookedNotGone(conn: Reader, venueId: string): Promise<string[]> {
  const rows = await conn.select({ id: enquiries.id }).from(enquiries).where(and(
    eq(enquiries.venueId, venueId),
    sql`${enquiries.id} IN (SELECT whose.id FROM ${enquiries} whose JOIN ${bookings} stands ON ${STANDS} JOIN ${emailSends} told ON told.idempotency_key = ${ITS_KEY}
      WHERE whose.venue_id = ${venueId} AND told.status NOT IN ('sent', 'complained'))`,
  ));
  return rows.map(({ id }) => id);
}

/** A confirmed booking as a letter names it. */
export interface BookedRoom {
  readonly id: string;
  readonly spaceId: string;
  readonly eventId: string | null;
  readonly roomName: string;
  readonly startsAt: Date;
  readonly endsAt: Date;
}

/** A booking of this enquiry's: made from it, or, where it was made from none, its event's and nobody else's (isTheirs). */
export function bookingOfEnquiry(enquiry: Pick<typeof enquiries.$inferSelect, "id" | "eventId">): SQL | undefined {
  return or(
    eq(bookings.enquiryId, enquiry.id),
    enquiry.eventId === null ? undefined : and(
      isNull(bookings.enquiryId),
      eq(bookings.eventId, enquiry.eventId),
      sql`EXISTS (SELECT 1 FROM ${enquiries} whose WHERE whose.id = ${enquiry.id} AND ${isTheirs(WHOSE, outerColumn(bookings.id))})`,
    ),
  );
}

/** Every booking of this enquiry that stands confirmed and is not over, in its order: what its client is booked for. */
export async function confirmedRooms(conn: Reader, enquiry: Pick<typeof enquiries.$inferSelect, "id" | "venueId" | "eventId">, now: Date): Promise<readonly BookedRoom[]> {
  return conn.select({ id: bookings.id, spaceId: bookings.spaceId, eventId: bookings.eventId, roomName: spaces.name, startsAt: bookings.startsAt, endsAt: bookings.endsAt })
    .from(bookings)
    .innerJoin(spaces, eq(spaces.id, bookings.spaceId))
    .where(and(
      eq(bookings.venueId, enquiry.venueId),
      eq(bookings.kind, "ink"),
      eq(bookings.status, "active"),
      isNull(bookings.deletedAt),
      gt(bookings.endsAt, now),
      bookingOfEnquiry(enquiry),
    ))
    .orderBy(asc(bookings.startsAt), asc(bookings.id));
}

/** Whether a booking made from no enquiry stands confirmed at this enquiry's event, and is nobody's (isTheirs): nobody can say then that its client has none to come. */
export async function nobodysRooms(conn: Reader, enquiryId: string): Promise<boolean> {
  const [row] = await conn.select({ id: enquiries.id }).from(enquiries).where(and(eq(enquiries.id, enquiryId),
    sql`EXISTS (SELECT 1 FROM ${enquiries} whose JOIN ${bookings} stands ON stands.enquiry_id IS NULL AND stands.event_id = whose.event_id AND ${STANDS_CONFIRMED}
      WHERE whose.id = ${enquiryId} AND NOT EXISTS (SELECT 1 FROM ${enquiries} anyone WHERE anyone.event_id = stands.event_id AND anyone.venue_id = stands.venue_id
        AND ${couldBeFor(sql.raw("anyone"))} AND ${isTheirs(sql.raw("anyone"), sql.raw("stands.id"))}))`)).limit(1);
  return row !== undefined;
}

/** Whether each booking a letter names still stands as it was written: one moved or called off meanwhile is not told as it was. */
export async function roomsStand(tx: EmailTransaction, rooms: readonly BookedRoom[]): Promise<boolean> {
  if (rooms.length === 0) return true;
  const now = await tx.select({ id: bookings.id, spaceId: bookings.spaceId, startsAt: bookings.startsAt, endsAt: bookings.endsAt }).from(bookings)
    .where(and(inArray(bookings.id, rooms.map(({ id }) => id)), eq(bookings.kind, "ink"), eq(bookings.status, "active"), isNull(bookings.deletedAt)));
  return rooms.every((room) => now.some((row) => row.id === room.id && row.spaceId === room.spaceId
    && row.startsAt.getTime() === room.startsAt.getTime() && row.endsAt.getTime() === room.endsAt.getTime()));
}
