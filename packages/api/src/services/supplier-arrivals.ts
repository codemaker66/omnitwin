import { and, asc, eq, gte, inArray, isNotNull, isNull, lt, ne, or, sql } from "drizzle-orm";
import {
  SUPPLIER_ARRIVAL_LEAD_MS,
  SUPPLIER_ARRIVAL_STAY_MS,
  isLiveBooking,
  type BookingKind,
  type BookingLiveness,
  type CreateSupplierArrivalData,
  type SupplierArrival,
  type SupplierArrivalListQuery,
  type SupplierArrivalStep,
  type SupplierArrivalsOfBooking,
  type UpdateSupplierArrivalData,
} from "@omnitwin/types";
import { bookingSupplierArrivalEvents, bookingSupplierArrivals, bookings, spaces, venues, type SupplierArrivalEventAction } from "../db/schema.js";
import type { Database } from "../db/client.js";
import { canAdministerVenue, canManageVenue, canRecordObservation } from "../utils/query.js";
import { VENUE_TIME_ZONE, wallClockAt } from "./escalation-clock.js";
import type { RequestActor } from "./requests.js";

// ---------------------------------------------------------------------------
// Supplier arrivals (T-692).
//
// The office (a venue administration role) enters, changes and removes an
// arrival against one of its venue's bookings; each change names the
// revision it was made from, so a colleague's newer change is refused rather
// than overwritten. An add may carry the client's Idempotency-Key, so a Save
// sent again after a lost answer finds the first arrival instead of making a
// second. The booking is held FOR SHARE while an add or a change is judged
// and written, so a Diary move or exit of it (FOR UPDATE) goes wholly before
// or wholly after: never an arrival filed against where the booking was.
// Every write here takes the booking before the arrival, the order a Diary
// move takes them; the floor's taps and the office's removal hold it FOR KEY
// SHARE (holdBookingOf), so they wait for a move and never deadlock with it.
//
// The floor (anyone who records what a room is doing) marks a supplier
// arrived and gone: the first tap wins and a second reads it back, so two
// phones at one door write one fact; a mistaken tap is taken back the same
// way. A tap belongs to the day: not more than twelve hours early, and an
// arrival is not marked in more than a day after the supplier was due to
// leave. Leaving is always the floor's to mark once someone is in.
//
// A booking off the Diary (deleted, or released, expired, cancelled or lost:
// isLiveBooking), or one of interest only, which the board does not show
// (isBoardWorthy), takes its suppliers off the board: the floor reads none of
// them and marks none, and the office adds and changes none. Except a
// supplier already marked in and not out, whatever became of the booking:
// they are in the building, so the floor still reads them, still marks them
// gone, and can take that Gone back.
//
// Every mark, mark taken back and removal writes a row of the door's history
// (booking_supplier_arrival_events) in the same transaction: who and when.
// A Gone for someone nobody marked in marks them in as well, and writes both.
// A supplier marked in is not removed: the tap is taken back first.
//
// A person's erasure (people-erasure.ts) takes their name out of the contact
// and the note of the arrivals on their bookings (an arrival it changes moves
// its revision) and changes nothing else here: the supplier's name, category
// and door, and the history's copy of the supplier's name (as it read when
// the row was written), stay. The name and the door are the venue's record of
// who was in the building (Blake, 12 November 2026), a client the office
// entered as the supplier included; the erasure runbook says what is done by
// hand. A text column added here is either reworded by the erasure or listed
// in its header and that runbook as kept.
//
// Everyone on the floor reads the day's arrivals; nobody outside the venue
// reads anything, and another venue's arrival reads as absent. When the
// Diary or a proposer changes a booking's times, the planned times of its
// arrivals nobody has marked in follow by plannedAfterMove's rule, in the
// change's own transaction. A supplier marked in stays on the day they came,
// with the door's marks, and holds the move; an Arrived taken back applies it.
// ---------------------------------------------------------------------------

export interface ArrivalDeny {
  readonly ok: false;
  readonly status: number;
  readonly code: string;
  readonly error: string;
}

/** An add, and whether it was the first time its key was sent. */
export interface ArrivalAdded {
  readonly ok: true;
  readonly replay: boolean;
  readonly arrival: SupplierArrival;
}

function deny(status: number, code: string, error: string): ArrivalDeny {
  return { ok: false, status, code, error };
}

export function isArrivalDeny(value: unknown): value is ArrivalDeny {
  return typeof value === "object" && value !== null && "ok" in value && (value as { readonly ok: unknown }).ok === false;
}

type ArrivalRow = typeof bookingSupplierArrivals.$inferSelect;

export function serializeArrival(row: ArrivalRow): SupplierArrival {
  return {
    id: row.id,
    venueId: row.venueId,
    bookingId: row.bookingId,
    supplierName: row.supplierName,
    category: row.category,
    arrivesAt: row.arrivesAt.toISOString(),
    leavesBy: row.leavesBy?.toISOString() ?? null,
    entrance: row.entrance,
    contact: row.contact,
    note: row.note,
    arrivedAt: row.arrivedAt?.toISOString() ?? null,
    arrivedByName: row.arrivedByName,
    leftAt: row.leftAt?.toISOString() ?? null,
    leftByName: row.leftByName,
    revision: row.revision,
    updatedAt: row.updatedAt.toISOString(),
    heldMoveMs: row.heldMoveMs,
  };
}

export type ArrivalConn = Database | Parameters<Parameters<Database["transaction"]>[0]>[0];

/** A collection after the event: the hire firm at 00:30, the vases the next morning. */
export const SUPPLIER_ARRIVAL_AFTER_MS = 24 * 3_600_000;
/** How long before they are due the floor may mark a supplier in: the same day's early arrival. */
export const SUPPLIER_STEP_EARLY_MS = 12 * 3_600_000;
/** How long after they were due to leave (or due, with no leaving time) a supplier may still be marked in. */
export const SUPPLIER_STEP_LATE_MS = 24 * 3_600_000;
/** The column holding who tapped: a longer name is clipped, never refused. */
const NAME_MAX = 160;

const NOT_FOUND = (): ArrivalDeny => deny(404, "ARRIVAL_NOT_FOUND", "That arrival is not on this venue's board.");
const STALE = (): ArrivalDeny => deny(409, "STALE_ARRIVAL", "Someone changed this arrival since you opened it. Read it again.");
const BOOKING_NOT_FOUND = (): ArrivalDeny => deny(404, "BOOKING_NOT_FOUND", "That booking is not on this venue's Diary.");
const BOOKING_NOT_ACTIVE = (): ArrivalDeny => deny(409, "BOOKING_NOT_ACTIVE", "That booking is off the Diary now, so no supplier is due for it.");
const BOOKING_INTEREST_ONLY = (): ArrivalDeny => deny(409, "BOOKING_INTEREST_ONLY", "That booking is interest only, so it is not on the floor's board and no supplier is due for it yet.");

/** On the board: on the Diary (isLiveBooking) and more than interest only (the board's isBoardWorthy), in SQL. */
export const BOOKING_LIVE = and(isNull(bookings.deletedAt), eq(bookings.status, "active"), ne(bookings.kind, "prospect"));

/** BOOKING_LIVE, for a row already read. */
function onTheBoard(booking: { readonly status: BookingLiveness; readonly deletedAt: Date | null; readonly kind: BookingKind }): boolean {
  return isLiveBooking(booking) && booking.kind !== "prospect";
}
/** Marked in and not out: in the building, whatever became of the booking. */
const STILL_IN = and(isNotNull(bookingSupplierArrivals.arrivedAt), isNull(bookingSupplierArrivals.leftAt));
/** The moves an arrival held while marked in, as an interval to add to its plan. */
const heldShift = sql`make_interval(secs => ${bookingSupplierArrivals.heldMoveMs}::double precision / 1000)`;

/** Clipped by characters, as the column counts them, never through one. */
function clipped(name: string): string {
  return Array.from(name).slice(0, NAME_MAX).join("");
}

interface BookingWindow {
  readonly id: string;
  readonly startsAt: Date;
  readonly endsAt: Date;
}

/**
 * The booking an office add or change is for, held FOR SHARE until it
 * commits: a Diary move or exit, which locks the booking FOR UPDATE, waits
 * for the change, or the change waits for it and reads where it left the
 * booking. Another venue's booking, or a deleted one, reads as absent; one
 * that has left the Diary is a record and takes no supplier.
 */
async function plannableBooking(conn: ArrivalConn, venueId: string, bookingId: string): Promise<BookingWindow | ArrivalDeny> {
  const [booking] = await conn
    .select({ id: bookings.id, startsAt: bookings.startsAt, endsAt: bookings.endsAt, status: bookings.status, deletedAt: bookings.deletedAt, kind: bookings.kind })
    .from(bookings)
    // Scoped by venue in the lookup itself, so another venue's row is never locked.
    .where(and(eq(bookings.id, bookingId), eq(bookings.venueId, venueId)))
    .limit(1)
    .for("share");
  if (booking === undefined || booking.deletedAt !== null) return BOOKING_NOT_FOUND();
  if (!isLiveBooking(booking)) return BOOKING_NOT_ACTIVE();
  if (booking.kind === "prospect") return BOOKING_INTEREST_ONLY();
  return booking;
}

/** An arrival belongs near its booking: from two days before it to a day after it ends. */
function outsideBooking(booking: BookingWindow, arrivesAt: Date, leavesBy: Date | null): ArrivalDeny | null {
  if (arrivesAt.getTime() < booking.startsAt.getTime() - SUPPLIER_ARRIVAL_LEAD_MS
    || arrivesAt.getTime() > booking.endsAt.getTime() + SUPPLIER_ARRIVAL_AFTER_MS) {
    return deny(400, "ARRIVAL_OUTSIDE_BOOKING", "A supplier arrives between two days before the booking and a day after it ends.");
  }
  if (leavesBy !== null && (leavesBy.getTime() <= arrivesAt.getTime() || leavesBy.getTime() - arrivesAt.getTime() > SUPPLIER_ARRIVAL_STAY_MS)) {
    return deny(400, "ARRIVAL_LEAVES_BEFORE", "They leave after they arrive, within a day and a half.");
  }
  return null;
}

/**
 * The arrivals due between two instants, for the floor: earliest first. Due
 * means arriving in [from, to), so a supplier marked in who was due before
 * the shown date's midnight is in no later day's read. And the board shows an
 * arrival only in the panel of a booking it shows, so one still in for a
 * booking off the Diary, or for one moved away from the day they came, is
 * read here but in no panel of it (their event's own board lists them:
 * listEventArrivals). Both are limits of this release: the building's
 * "Marked in, not out" list (T-693) reads back across days and bookings
 * (docs/engineering/supplier-arrivals.md, "Limits in this release").
 */
export async function listArrivals(
  db: Database,
  actor: RequestActor,
  venueId: string,
  query: SupplierArrivalListQuery,
): Promise<readonly SupplierArrival[] | ArrivalDeny> {
  if (!canManageVenue(actor, venueId)) return deny(403, "FORBIDDEN", "Forbidden");
  const rows = await db
    .select({ arrival: bookingSupplierArrivals })
    .from(bookingSupplierArrivals)
    .innerJoin(bookings, eq(bookings.id, bookingSupplierArrivals.bookingId))
    .where(and(
      eq(bookingSupplierArrivals.venueId, venueId),
      eq(bookings.venueId, venueId),
      gte(bookingSupplierArrivals.arrivesAt, new Date(query.from)),
      lt(bookingSupplierArrivals.arrivesAt, new Date(query.to)),
      // A booking off the Diary takes its suppliers off the board, except
      // anyone still in the building: lock-up must know they are there.
      or(BOOKING_LIVE, STILL_IN),
    ))
    .orderBy(asc(bookingSupplierArrivals.arrivesAt), asc(bookingSupplierArrivals.supplierName), asc(bookingSupplierArrivals.id));
  return rows.map((row) => serializeArrival(row.arrival));
}

/**
 * One booking's arrivals, for the floor, whatever day each is due: earliest
 * first. A change of the booking's length leaves a supplier at the time
 * agreed with them (plannedAfterMove), which may be a day the booking no
 * longer covers, so no day's read finds them beside it; the booking's panel
 * reads them here to name them, for the office to change or remove. The same
 * arrivals as the day's read, by the same rules: everyone on the floor reads,
 * nobody outside the venue does, a booking off the Diary or of interest only
 * reads none but anyone still in the building, and another venue's booking
 * reads as having none. With the booking's own hours, read in the same
 * snapshot, so the board judges the days it covers as of its suppliers.
 */
export async function listBookingArrivals(
  db: Database,
  actor: RequestActor,
  venueId: string,
  bookingId: string,
): Promise<SupplierArrivalsOfBooking | ArrivalDeny> {
  if (!canManageVenue(actor, venueId)) return deny(403, "FORBIDDEN", "Forbidden");
  return db.transaction(async (tx): Promise<SupplierArrivalsOfBooking> => {
    const [booking] = await tx.select({ startsAt: bookings.startsAt, endsAt: bookings.endsAt }).from(bookings)
      .where(and(eq(bookings.id, bookingId), eq(bookings.venueId, venueId)))
      .limit(1);
    if (booking === undefined) return { booking: null, arrivals: [] };
    const rows = await tx
      .select({ arrival: bookingSupplierArrivals })
      .from(bookingSupplierArrivals)
      .innerJoin(bookings, eq(bookings.id, bookingSupplierArrivals.bookingId))
      .where(and(
        eq(bookingSupplierArrivals.venueId, venueId),
        eq(bookings.venueId, venueId),
        eq(bookingSupplierArrivals.bookingId, bookingId),
        or(BOOKING_LIVE, STILL_IN),
      ))
      .orderBy(asc(bookingSupplierArrivals.arrivesAt), asc(bookingSupplierArrivals.supplierName), asc(bookingSupplierArrivals.id));
    return {
      booking: { startsAt: booking.startsAt.toISOString(), endsAt: booking.endsAt.toISOString() },
      arrivals: rows.map((row) => serializeArrival(row.arrival)),
    };
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
}

/** An arrival as the event-day board says it: no contact and no note. */
export interface EventArrival {
  readonly id: string;
  readonly supplierName: string;
  readonly category: string | null;
  readonly arrivesAt: Date;
  readonly leavesBy: Date | null;
  readonly entrance: string | null;
  readonly arrivedAt: Date | null;
  readonly leftAt: Date | null;
  /** The booking's room: an event may have a booking in each of several. */
  readonly room: string;
  /** The venue's time zone, as stored. */
  readonly timeZone: string;
}

/**
 * An event's arrivals, for its event-day board (event-day-ops.ts), whatever
 * day each is due and across all its bookings: earliest first. The same
 * arrivals as the two reads above, by the same rules: a booking off the Diary
 * or of interest only brings none but anyone still in the building.
 *
 * It asks for no role itself. Its one caller is that board, whose route has
 * already refused everyone who fails canManageVenue for the event's venue,
 * the very rule listArrivals uses. Venue and event are both in the query, so
 * another venue's event finds nothing.
 *
 * The contact and the note are not selected, so they never reach that board:
 * they hold a person's name or number, are shown on the Day Board alone, and
 * how long they are kept is ruled there.
 */
export async function listEventArrivals(
  conn: ArrivalConn,
  event: { readonly id: string; readonly venueId: string },
): Promise<readonly EventArrival[]> {
  return conn
    .select({
      id: bookingSupplierArrivals.id,
      supplierName: bookingSupplierArrivals.supplierName,
      category: bookingSupplierArrivals.category,
      arrivesAt: bookingSupplierArrivals.arrivesAt,
      leavesBy: bookingSupplierArrivals.leavesBy,
      entrance: bookingSupplierArrivals.entrance,
      arrivedAt: bookingSupplierArrivals.arrivedAt,
      leftAt: bookingSupplierArrivals.leftAt,
      room: spaces.name,
      timeZone: venues.timezone,
    })
    .from(bookingSupplierArrivals)
    .innerJoin(bookings, eq(bookings.id, bookingSupplierArrivals.bookingId))
    .innerJoin(spaces, eq(spaces.id, bookings.spaceId))
    .innerJoin(venues, eq(venues.id, bookings.venueId))
    .where(and(
      eq(bookingSupplierArrivals.venueId, event.venueId),
      eq(bookings.venueId, event.venueId),
      eq(bookings.eventId, event.id),
      or(BOOKING_LIVE, STILL_IN),
    ))
    .orderBy(asc(bookingSupplierArrivals.arrivesAt), asc(bookingSupplierArrivals.supplierName), asc(bookingSupplierArrivals.id));
}

/** The arrival an earlier add with this key made, or null when none did. */
async function addedBefore(conn: ArrivalConn, venueId: string, key: string, bookingId: string): Promise<ArrivalAdded | ArrivalDeny | null> {
  const [row] = await conn.select().from(bookingSupplierArrivals)
    .where(and(eq(bookingSupplierArrivals.venueId, venueId), eq(bookingSupplierArrivals.idempotencyKey, key)))
    .limit(1);
  if (row === undefined) return null;
  // A key names one add: sent with another booking, it is a mistake, not a replay.
  if (row.bookingId !== bookingId) return deny(409, "IDEMPOTENCY_KEY_REUSED", "That key was already used for another supplier.");
  return { ok: true, replay: true, arrival: serializeArrival(row) };
}

/**
 * The office adds a supplier to one of its bookings. With a key, a Save sent
 * again answers with the arrival the first one made, however the booking has
 * moved since, and two sent at once make one.
 */
export async function createArrival(
  db: Database,
  actor: RequestActor,
  venueId: string,
  input: CreateSupplierArrivalData,
  idempotencyKey: string | null = null,
): Promise<ArrivalAdded | ArrivalDeny> {
  if (!canAdministerVenue(actor, venueId)) return deny(403, "FORBIDDEN", "Forbidden");
  return db.transaction(async (tx): Promise<ArrivalAdded | ArrivalDeny> => {
    if (idempotencyKey !== null) {
      const replay = await addedBefore(tx, venueId, idempotencyKey, input.bookingId);
      if (replay !== null) return replay;
    }
    const booking = await plannableBooking(tx, venueId, input.bookingId);
    if (isArrivalDeny(booking)) return booking;
    const arrivesAt = new Date(input.arrivesAt);
    const leavesBy = input.leavesBy === null ? null : new Date(input.leavesBy);
    const outside = outsideBooking(booking, arrivesAt, leavesBy);
    if (outside !== null) return outside;
    const [row] = await tx.insert(bookingSupplierArrivals).values({
      venueId,
      bookingId: booking.id,
      supplierName: input.supplierName,
      category: input.category,
      arrivesAt,
      leavesBy,
      entrance: input.entrance,
      contact: input.contact,
      note: input.note,
      createdByUserId: actor.id,
      idempotencyKey,
    })
      // The index decides, not the read above: of two sends at once, one inserts.
      .onConflictDoNothing({ target: [bookingSupplierArrivals.venueId, bookingSupplierArrivals.idempotencyKey] })
      .returning();
    if (row !== undefined) return { ok: true, replay: false, arrival: serializeArrival(row) };
    const raced = idempotencyKey === null ? null : await addedBefore(tx, venueId, idempotencyKey, input.bookingId);
    return raced ?? deny(500, "ARRIVAL_NOT_SAVED", "The arrival could not be saved.");
  });
}

async function arrivalOfVenue(conn: ArrivalConn, venueId: string, id: string): Promise<ArrivalRow | null> {
  const [row] = await conn.select().from(bookingSupplierArrivals)
    .where(and(eq(bookingSupplierArrivals.id, id), eq(bookingSupplierArrivals.venueId, venueId)))
    .limit(1);
  return row ?? null;
}

/** The office changes an arrival it can see, from the revision it saw. */
export async function updateArrival(
  db: Database,
  actor: RequestActor,
  venueId: string,
  id: string,
  input: UpdateSupplierArrivalData,
): Promise<SupplierArrival | ArrivalDeny> {
  if (!canAdministerVenue(actor, venueId)) return deny(403, "FORBIDDEN", "Forbidden");
  return db.transaction(async (tx): Promise<SupplierArrival | ArrivalDeny> => {
    const current = await arrivalOfVenue(tx, venueId, id);
    if (current === null) return NOT_FOUND();
    if (current.revision !== input.expectedRevision) return STALE();
    const booking = await plannableBooking(tx, venueId, current.bookingId);
    if (isArrivalDeny(booking)) return booking.code === "BOOKING_NOT_FOUND" ? NOT_FOUND() : booking;
    let arrivesAt = input.arrivesAt === undefined ? current.arrivesAt : new Date(input.arrivesAt);
    let leavesBy = input.leavesBy === undefined ? current.leavesBy : input.leavesBy === null ? null : new Date(input.leavesBy);
    // A time sent back as the board shows it, to the minute on the venue's
    // clock, is the time it was: the stored instant stands, though the form
    // cannot say which of the night's two 01:30s it is, nor its seconds, so a
    // door or note change never moves a supplier an hour or lets go of the
    // move they hold.
    if (arrivesAt.getTime() !== current.arrivesAt.getTime()
      || (leavesBy !== null && current.leavesBy !== null && leavesBy.getTime() !== current.leavesBy.getTime())) {
      const timeZone = await venueTimeZone(tx, current.bookingId);
      if (sameOnTheClock(arrivesAt, current.arrivesAt, timeZone)) arrivesAt = current.arrivesAt;
      if (leavesBy !== null && current.leavesBy !== null && sameOnTheClock(leavesBy, current.leavesBy, timeZone)) leavesBy = current.leavesBy;
    }
    // The times are held to the booking when they change; a new door or note
    // is not, sent with the times as they stand (the board's form sends every
    // field), so a supplier the booking has moved away from (one marked in,
    // kept on the day they came) can still have their door or note changed.
    const timesChange = arrivesAt.getTime() !== current.arrivesAt.getTime()
      || (leavesBy?.getTime() ?? null) !== (current.leavesBy?.getTime() ?? null);
    if (timesChange) {
      const outside = outsideBooking(booking, arrivesAt, leavesBy);
      if (outside !== null) return outside;
    }
    const [row] = await tx.update(bookingSupplierArrivals)
      .set({
        ...(input.supplierName === undefined ? {} : { supplierName: input.supplierName }),
        ...(input.category === undefined ? {} : { category: input.category }),
        ...(input.entrance === undefined ? {} : { entrance: input.entrance }),
        ...(input.contact === undefined ? {} : { contact: input.contact }),
        ...(input.note === undefined ? {} : { note: input.note }),
        arrivesAt,
        leavesBy,
        // New times are the plan, as for anyone not marked in: a move held
        // while they were marked in is let go, so an Arrived taken back
        // leaves them at the time given, which was held to the booking.
        ...(timesChange ? { heldMoveMs: 0 } : {}),
        revision: sql`${bookingSupplierArrivals.revision} + 1`,
        updatedAt: new Date(),
      })
      // The revision decides, not the read above: of two edits from one copy,
      // exactly one lands, and a move that shifted the arrival meanwhile
      // (it bumps the revision) refuses this one.
      .where(and(
        eq(bookingSupplierArrivals.id, id),
        eq(bookingSupplierArrivals.venueId, venueId),
        eq(bookingSupplierArrivals.revision, input.expectedRevision),
      ))
      .returning();
    return row === undefined ? STALE() : serializeArrival(row);
  });
}

/** One row of the door's history, in the transaction of the change it records. */
async function recordDoor(conn: ArrivalConn, row: ArrivalRow, action: SupplierArrivalEventAction, actor: RequestActor, at: Date): Promise<void> {
  await conn.insert(bookingSupplierArrivalEvents).values({
    venueId: row.venueId,
    bookingId: row.bookingId,
    arrivalId: row.id,
    supplierName: row.supplierName,
    action,
    actorUserId: actor.id,
    // A mark names who made it: the venue's record of who was in the
    // building. A removal is the office's, and keeps only the account.
    actorName: action === "removed" ? null : clipped(actor.name),
    at,
  });
}

/**
 * The booking an arrival belongs to, held FOR KEY SHARE before the arrival is
 * touched, found through the arrival within the venue. A Diary move takes the
 * booking FOR UPDATE and then all its arrivals (moving the plans of those
 * nobody has marked in, and the held move of the rest); a write that took
 * the arrival first would then wait on the booking (the history's key onto it
 * takes KEY SHARE) while the move waited on the arrival, a deadlock that
 * PostgreSQL ends by failing one of them. In the move's order, one waits for
 * the other instead. KEY SHARE is the lock that key takes anyway, and it
 * conflicts only with FOR UPDATE: a tap and a move wait for each other, while
 * the office's adds and changes (FOR SHARE) and other taps are not held up.
 */
async function holdBookingOf(conn: ArrivalConn, venueId: string, id: string): Promise<void> {
  await conn.select({ id: bookings.id }).from(bookings)
    .where(and(
      eq(bookings.venueId, venueId),
      inArray(bookings.id, conn.select({ id: bookingSupplierArrivals.bookingId }).from(bookingSupplierArrivals)
        .where(and(eq(bookingSupplierArrivals.id, id), eq(bookingSupplierArrivals.venueId, venueId)))),
    ))
    .for("key share");
}

/** The office removes an arrival, from the revision it saw, while nobody has marked it in. */
export async function removeArrival(
  db: Database,
  actor: RequestActor,
  venueId: string,
  id: string,
  expectedRevision: number,
): Promise<{ readonly ok: true } | ArrivalDeny> {
  if (!canAdministerVenue(actor, venueId)) return deny(403, "FORBIDDEN", "Forbidden");
  return db.transaction(async (tx): Promise<{ readonly ok: true } | ArrivalDeny> => {
    await holdBookingOf(tx, venueId, id);
    const [removed] = await tx.delete(bookingSupplierArrivals)
      .where(and(
        eq(bookingSupplierArrivals.id, id),
        eq(bookingSupplierArrivals.venueId, venueId),
        eq(bookingSupplierArrivals.revision, expectedRevision),
        // The floor's record of the door is not the office's to delete.
        isNull(bookingSupplierArrivals.arrivedAt),
      ))
      .returning();
    if (removed !== undefined) {
      await recordDoor(tx, removed, "removed", actor, new Date());
      return { ok: true };
    }
    const current = await arrivalOfVenue(tx, venueId, id);
    if (current === null) return NOT_FOUND();
    if (current.arrivedAt !== null) {
      return deny(409, "ARRIVAL_MARKED", `${current.arrivedByName ?? "The floor"} has marked ${current.supplierName} in. Undo that on the board first.`);
    }
    return STALE();
  });
}

/**
 * An arrival of this venue, with whether its booking is still on the Diary;
 * `hold` keeps the arrival locked from this read until the transaction
 * commits, so what a tap decides from is what it writes over.
 */
async function doorArrival(conn: ArrivalConn, venueId: string, id: string, hold = false): Promise<{ readonly arrival: ArrivalRow; readonly live: boolean } | null> {
  const read = conn.select({ arrival: bookingSupplierArrivals, status: bookings.status, deletedAt: bookings.deletedAt, kind: bookings.kind })
    .from(bookingSupplierArrivals)
    .innerJoin(bookings, eq(bookings.id, bookingSupplierArrivals.bookingId))
    .where(and(eq(bookingSupplierArrivals.id, id), eq(bookingSupplierArrivals.venueId, venueId)))
    .limit(1);
  const [found] = await (hold ? read.for("update", { of: bookingSupplierArrivals }) : read);
  return found === undefined ? null : { arrival: found.arrival, live: onTheBoard(found) };
}

/** A mark that writes an arrival time belongs to the day it was due. */
function outsideTheDay(arrival: ArrivalRow, at: Date): ArrivalDeny | null {
  // Not next week's arrival marked in today.
  if (at.getTime() < arrival.arrivesAt.getTime() - SUPPLIER_STEP_EARLY_MS) {
    return deny(400, "ARRIVAL_NOT_DUE", `${arrival.supplierName} is not due yet.`);
  }
  // Nor last week's marked in as having come in today.
  if (at.getTime() > (arrival.leavesBy ?? arrival.arrivesAt).getTime() + SUPPLIER_STEP_LATE_MS) {
    return deny(400, "ARRIVAL_PAST", `${arrival.supplierName} was due more than a day ago, too long ago to mark them in now.`);
  }
  return null;
}

/**
 * The floor records a supplier at the door. The first tap wins: the arrival
 * is held from the tap's read until it commits, so a second phone's tap waits
 * and then reads the first back, and two phones at one door write one fact.
 * Leaving marks the arrival too when nobody did, so the board never holds
 * someone who left without having come, and the history records both.
 */
export async function recordArrivalStep(
  db: Database,
  actor: RequestActor,
  venueId: string,
  id: string,
  step: SupplierArrivalStep,
  now: () => Date = () => new Date(),
): Promise<SupplierArrival | ArrivalDeny> {
  if (!canRecordObservation(actor, venueId)) return deny(403, "FORBIDDEN", "Forbidden");
  return db.transaction(async (tx): Promise<SupplierArrival | ArrivalDeny> => {
    await holdBookingOf(tx, venueId, id);
    const found = await doorArrival(tx, venueId, id, true);
    // Off the Diary, only someone already in is still the floor's to mark.
    if (found === null || (!found.live && found.arrival.arrivedAt === null)) return NOT_FOUND();
    const current = found.arrival;
    // Marked already: the first tap stands, read back.
    if (step === "arrived" ? current.arrivedAt !== null : current.leftAt !== null) return serializeArrival(current);
    const at = now();
    // A tap that marks them in, Arrived or Gone for someone not yet marked
    // in, is held to the day; Gone for someone in the building never is.
    const comingIn = current.arrivedAt === null;
    if (comingIn) {
      const refused = outsideTheDay(current, at);
      if (refused !== null) return refused;
    }
    const name = clipped(actor.name);
    const marksIn = comingIn ? { arrivedAt: at, arrivedByUserId: actor.id, arrivedByName: name } : {};
    const scope = and(eq(bookingSupplierArrivals.id, id), eq(bookingSupplierArrivals.venueId, venueId));
    const [row] = await tx.update(bookingSupplierArrivals)
      .set(step === "arrived" ? marksIn : { ...marksIn, leftAt: at, leftByUserId: actor.id, leftByName: name })
      .where(and(scope, step === "arrived" ? isNull(bookingSupplierArrivals.arrivedAt) : isNull(bookingSupplierArrivals.leftAt)))
      .returning();
    if (row === undefined) {
      // Held since the read, so nothing has marked it since; read back all the same.
      const existing = await arrivalOfVenue(tx, venueId, id);
      return existing === null ? NOT_FOUND() : serializeArrival(existing);
    }
    // The history holds what the tap did: Gone for someone nobody marked in
    // records their arrival too, by the same hand at the same moment.
    if (comingIn) await recordDoor(tx, row, "arrived", actor, at);
    if (step === "left") await recordDoor(tx, row, "left", actor, at);
    return serializeArrival(row);
  });
}

/**
 * The floor takes back a mistaken tap: "gone" clears the leaving; "arrived"
 * clears the arrival while they have not been marked gone. Taking back a tap
 * nobody made changes nothing. Once the booking has left the Diary, a Gone
 * can still be taken back, as the supplier may still be in; their arrival
 * cannot, as they were in the building, and Gone records when they left.
 *
 * An Arrived taken back after the booking moved puts the supplier where the
 * moves took everyone not marked in (the move held while they were marked in,
 * moveArrivalsWithBooking): the tap was a mistake, so they follow the booking
 * as if it had never been made. Their plan changed, so the revision moves,
 * and an office form opened on the old plan is refused, as after any move.
 */
export async function undoArrivalStep(
  db: Database,
  actor: RequestActor,
  venueId: string,
  id: string,
  step: SupplierArrivalStep,
  now: () => Date = () => new Date(),
): Promise<SupplierArrival | ArrivalDeny> {
  if (!canRecordObservation(actor, venueId)) return deny(403, "FORBIDDEN", "Forbidden");
  return db.transaction(async (tx): Promise<SupplierArrival | ArrivalDeny> => {
    await holdBookingOf(tx, venueId, id);
    const found = await doorArrival(tx, venueId, id);
    if (found === null || !(found.live || (step === "left" && found.arrival.arrivedAt !== null))) return NOT_FOUND();
    const scope = and(eq(bookingSupplierArrivals.id, id), eq(bookingSupplierArrivals.venueId, venueId));
    const [row] = step === "left"
      ? await tx.update(bookingSupplierArrivals)
        .set({ leftAt: null, leftByUserId: null, leftByName: null })
        .where(and(scope, isNotNull(bookingSupplierArrivals.leftAt)))
        .returning()
      : await tx.update(bookingSupplierArrivals)
        .set({
          arrivedAt: null,
          arrivedByUserId: null,
          arrivedByName: null,
          // Every SET reads the row as it was, so each of these sees the move held.
          arrivesAt: sql`${bookingSupplierArrivals.arrivesAt} + ${heldShift}`,
          leavesBy: sql`${bookingSupplierArrivals.leavesBy} + ${heldShift}`,
          revision: sql`${bookingSupplierArrivals.revision} + (CASE WHEN ${bookingSupplierArrivals.heldMoveMs} = 0 THEN 0 ELSE 1 END)`,
          updatedAt: sql`CASE WHEN ${bookingSupplierArrivals.heldMoveMs} = 0 THEN ${bookingSupplierArrivals.updatedAt} ELSE now() END`,
          heldMoveMs: 0,
        })
        .where(and(scope, isNotNull(bookingSupplierArrivals.arrivedAt), isNull(bookingSupplierArrivals.leftAt)))
        .returning();
    if (row !== undefined) {
      await recordDoor(tx, row, step === "left" ? "left-undone" : "arrived-undone", actor, now());
      return serializeArrival(row);
    }
    const existing = await arrivalOfVenue(tx, venueId, id);
    if (existing === null) return NOT_FOUND();
    if (step === "arrived" && existing.leftAt !== null) {
      return deny(409, "ARRIVAL_GONE", `${existing.supplierName} is marked gone. Undo that first.`);
    }
    return serializeArrival(existing);
  });
}

/** A booking's times, before or after the Diary or a proposer changes them. */
export interface BookingTimes {
  readonly startsAt: Date;
  readonly endsAt: Date;
}

/** What the office agreed with a supplier: when they come, and when they leave if it said. */
export interface PlannedVisit {
  readonly arrivesAt: Date;
  readonly leavesBy: Date | null;
}

/**
 * Where a supplier's planned times go when their booking's times change from
 * `from` to `to`. A supplier's time is an appointment the office agreed with
 * them, not a phase of the booking (ruled 7 December 2026): a booking moved
 * carries its suppliers with it, and a change of its length moves none of them.
 *
 * The move is however far the start and the end both move the same way: the
 * lesser of the two, and nothing when they move in opposite directions or one
 * of them stays. A booking moved whole, start and end by the same time and
 * whatever its room, so carries each arrival with it, keeping its place beside
 * the booking. A move and a change of length made together carry each arrival
 * by the move alone (a week later and an hour longer: the week).
 *
 * What an edge does beyond the move moves no one, so a change of length undone
 * puts every arrival back exactly where it was. An arrival the new times now
 * cover (a collection inside a later end), or leave on a day the booking no
 * longer reaches, keeps the time agreed with them: one that should change is
 * the office's to change, through the arrival's own Change.
 *
 * Whether a booking moved whole is read on the venue's clock (`timeZone`). A
 * booking running through the night the clocks change, moved to the same
 * times on another night, moves its start and end by instants an hour apart;
 * on the clock both moved alike, so it moved whole, and every arrival moves
 * by the start's move: whoever is due before the clocks changed that night
 * keeps their time on the clock. One due after the change keeps its place
 * beside the start instead, an hour off on the clock; the office changes it.
 * Every arrival moves by the same amount whatever the case, as no rule that
 * moved some an hour more than others could also move every one of them back
 * exactly when the change is undone.
 *
 * A leaving time moves by as much as the arrival, so a stay keeps its length.
 */
export function plannedAfterMove(from: BookingTimes, to: BookingTimes, planned: PlannedVisit, timeZone: string): PlannedVisit {
  const move = bookingMove(from, to, timeZone);
  return {
    arrivesAt: new Date(planned.arrivesAt.getTime() + move),
    leavesBy: planned.leavesBy === null ? null : new Date(planned.leavesBy.getTime() + move),
  };
}

/** The venue's offset from UTC at an instant, in milliseconds, as its wall clock reads it. */
function offsetMs(at: Date, timeZone: string): number {
  const wall = wallClockAt(at.getTime(), timeZone);
  const wallMinutes = Date.UTC(wall.year, wall.month - 1, wall.day) / 60_000 + wall.minuteOfDay;
  return (wallMinutes - Math.floor(at.getTime() / 60_000)) * 60_000;
}

/**
 * How far a change of a booking's times moves its suppliers, in milliseconds
 * (plannedAfterMove's rule): the same for every arrival of the booking, so
 * the move is one translation, and a change undone by its reverse, which
 * reads every change below in reverse, comes back to exactly where it was.
 */
export function bookingMove(from: BookingTimes, to: BookingTimes, timeZone: string): number {
  const startChange = to.startsAt.getTime() - from.startsAt.getTime();
  const endChange = to.endsAt.getTime() - from.endsAt.getTime();
  if (startChange === endChange) return startChange;
  // Moved whole on the venue's clock, though not in instants: the clocks
  // changed between one edge's two times and not the other's.
  const onTheClock = (change: number, before: Date, after: Date): number => change + offsetMs(after, timeZone) - offsetMs(before, timeZone);
  const startOnTheClock = onTheClock(startChange, from.startsAt, to.startsAt);
  if (startOnTheClock !== 0 && startOnTheClock === onTheClock(endChange, from.endsAt, to.endsAt)) return startChange;
  return startChange > 0 && endChange > 0 ? Math.min(startChange, endChange)
    : startChange < 0 && endChange < 0 ? Math.max(startChange, endChange)
      : 0;
}

/** Whether two instants read the same on the venue's clock, to the minute. */
function sameOnTheClock(left: Date, right: Date, timeZone: string): boolean {
  const a = wallClockAt(left.getTime(), timeZone);
  const b = wallClockAt(right.getTime(), timeZone);
  return a.year === b.year && a.month === b.month && a.day === b.day && a.minuteOfDay === b.minuteOfDay;
}

/** The venue's clock, for reading a move on it, or a time sent back. The
 *  event's phases are read on the same clock (carriedPhaseAfter, event-binding.ts). */
export async function venueTimeZone(conn: ArrivalConn, bookingId: string): Promise<string> {
  const [found] = await conn.select({ timeZone: venues.timezone }).from(bookings)
    .innerJoin(venues, eq(venues.id, bookings.venueId))
    .where(eq(bookings.id, bookingId))
    .limit(1);
  return found?.timeZone ?? VENUE_TIME_ZONE;
}

/**
 * When the Diary, or a proposer, changes a booking's times, every arrival of
 * the booking nobody has marked in takes the planned times plannedAfterMove
 * gives it, in the change's own transaction (the caller holds the booking FOR
 * UPDATE, so the arrivals are taken after it, in the order every writer takes
 * them). Only an arrival whose times change moves its revision, so an office
 * form open on one the change leaves alone is not made stale.
 *
 * A supplier marked in, in the building or come and gone, is a fact of the
 * day they came: their plan stays there with the door's marks, so that day's
 * read, and lock-up, still hold someone in the building, and the booking's
 * new day never shows an earlier visit as its own. Such an arrival holds the
 * move instead (held_move_ms), and an Arrived taken back applies it
 * (undoArrivalStep), so a mistaken tap leaves them where the moves took
 * everyone else; new times the office gives them are their plan and let it
 * go (updateArrival). Holding it changes nothing the office sees, so it does
 * not move the revision.
 */
export async function moveArrivalsWithBooking(conn: ArrivalConn, bookingId: string, from: BookingTimes, to: BookingTimes): Promise<void> {
  if (from.startsAt.getTime() === to.startsAt.getTime() && from.endsAt.getTime() === to.endsAt.getTime()) return;
  // Every arrival of the booking, taken in one order before any is written.
  const arrivals = await conn.select({ id: bookingSupplierArrivals.id })
    .from(bookingSupplierArrivals)
    .where(eq(bookingSupplierArrivals.bookingId, bookingId))
    .orderBy(asc(bookingSupplierArrivals.id))
    .for("update");
  if (arrivals.length === 0) return;
  const move = bookingMove(from, to, await venueTimeZone(conn, bookingId));
  if (move === 0) return;
  // Shifted in the database, so the stored instants keep their precision.
  const shift = sql`make_interval(secs => ${move / 1000}::double precision)`;
  await conn.update(bookingSupplierArrivals)
    .set({
      arrivesAt: sql`${bookingSupplierArrivals.arrivesAt} + ${shift}`,
      leavesBy: sql`${bookingSupplierArrivals.leavesBy} + ${shift}`,
      revision: sql`${bookingSupplierArrivals.revision} + 1`,
      updatedAt: new Date(),
    })
    .where(and(eq(bookingSupplierArrivals.bookingId, bookingId), isNull(bookingSupplierArrivals.arrivedAt)));
  await conn.update(bookingSupplierArrivals)
    .set({ heldMoveMs: sql`${bookingSupplierArrivals.heldMoveMs} + ${move}` })
    .where(and(eq(bookingSupplierArrivals.bookingId, bookingId), isNotNull(bookingSupplierArrivals.arrivedAt)));
}
