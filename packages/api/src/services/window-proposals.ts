import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { eventTitleFor, type ClientEventScheduleSlot, type PlatformRole, type ProposeWindow } from "@omnitwin/types";
import type { Database } from "../db/client.js";
import { bookings, diaryCommands, events, spaces, users, venues } from "../db/schema.js";
import { canProposeWindow, isClientSideRole } from "../utils/query.js";
import { canWriteBookings, HOLD_NOTICE_ROLES, ownerWorksAtVenue, pgErrorCode, PG_UNIQUE_VIOLATION } from "./booking-mutations.js";
import { maySeeEvent } from "./event-participation.js";
import { movePhasesWithBooking, syncEventStatus } from "./event-binding.js";
import { closeLadder, jointAfterMove, ladderAfterMove, lockLadders, nextOption } from "./hold-ladder.js";
import type { PromotionNotice } from "./hold-promotion.js";
import { recordBookingMove } from "./booking-move-feed.js";
import { moveArrivalsWithBooking } from "./supplier-arrivals.js";
import { lockLiveRoom } from "./room-liveness.js";

// ---------------------------------------------------------------------------
// Proposing a window (goal 19 S6; D1, D2, D5).
//
// The client says WHEN on the ribbon and the house holds it: a HOLD on the
// Diary ladder, linked to the event, owned by the office, carrying the hygiene
// every hold carries (a decision date, an owner, a next action and its due
// date). Nothing here inks: the office decides on the Diary, and inking the
// hold is the approval. One proposal per person per event, so the same door
// creates the hold or moves it; a window the office has inked is no longer
// the proposer's to move.
//
// Who: the client's side (client, planner) while they are let in to the event
// (event-participation.ts), read from the rows on every call so that taking
// them off closes the door the same instant (goal 15); the office (staff, admin) at its venue; nobody else.
//
// Idempotency: the diary_commands ledger, keyed by the gesture's
// idempotencyKey, with the venue taken from the event because the client has
// none. A replayed key answers the recorded outcome and never writes twice.
// ---------------------------------------------------------------------------

export interface ProposalActor {
  readonly id: string;
  readonly name: string;
  readonly role: string;
  readonly venueId: string | null;
  readonly platformRole: PlatformRole;
}

export interface ProposalDeny {
  readonly ok: false;
  readonly status: number;
  readonly code: string;
  readonly error: string;
}

export interface ProposalOk {
  readonly ok: true;
  readonly status: 200 | 201;
  readonly replay: boolean;
  readonly venueId: string;
  readonly changeKind: "booking.created" | "booking.updated";
  readonly slot: ClientEventScheduleSlot;
  /** Notices to the owners of holds that moved up when this proposal left
   *  its place; the route announces them after commit. */
  readonly promotionNotices?: readonly PromotionNotice[];
}

/** The database or the transaction the booking helpers already accept. */
type Conn = Parameters<typeof ownerWorksAtVenue>[0];
type BookingRow = typeof bookings.$inferSelect;

const COMMAND_KIND = "window.propose";
const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;

function deny(status: number, code: string, error: string): ProposalDeny {
  return { ok: false, status, code, error };
}

const WINDOW_DECIDED = deny(409, "WINDOW_DECIDED", "The office has confirmed this time; ask them to move it.");
const KEY_REUSED = deny(409, "IDEMPOTENCY_KEY_REUSED", "That key was already used for something else.");

/** A refusal found once something was written: thrown, so it is undone. */
class ProposalRefused extends Error {
  constructor(readonly refusal: ProposalDeny) {
    super("Proposal refused");
    this.name = "ProposalRefused";
  }
}

/** The proposer's hold stands in a room whose options are not locked. */
class ProposalElsewhere extends Error {
  constructor(readonly spaceId: string) {
    super("Proposal stands in another room");
    this.name = "ProposalElsewhere";
  }
}

const PROPOSAL_TRIES = 3;

function slotOf(row: BookingRow, space: { readonly id: string; readonly name: string }): ClientEventScheduleSlot {
  return {
    bookingId: row.id,
    kind: row.kind,
    title: row.title,
    space: { id: space.id, name: space.name },
    startsAt: row.startsAt.toISOString(),
    endsAt: row.endsAt.toISOString(),
  };
}

/** The office account that owns a proposed hold: the event's creator when
 *  they still work the Diary at the venue, else the venue's longest-standing
 *  admin, else its longest-standing staff member. */
async function officeOwnerFor(conn: Conn, venueId: string, createdBy: string | null): Promise<string | null> {
  if (createdBy !== null && (await ownerWorksAtVenue(conn, createdBy, venueId))) return createdBy;
  for (const role of ["admin", "staff"]) {
    const [owner] = await conn.select({ id: users.id }).from(users)
      .where(and(eq(users.venueId, venueId), eq(users.role, role))).orderBy(users.createdAt).limit(1);
    if (owner !== undefined) return owner.id;
  }
  return null;
}

/** A decision date before the window and never in the past: a day before
 *  doors, at most a week from now, at least an hour from now. */
function decisionDateFor(startsAt: Date, now: Date): Date {
  const latest = startsAt.getTime() - 60_000;
  const preferred = Math.min(startsAt.getTime() - DAY_MS, now.getTime() + 7 * DAY_MS);
  return new Date(Math.min(latest, Math.max(now.getTime() + HOUR_MS, preferred)));
}

/** A recorded proposal's booking as its slot, with the event it is on. */
async function readSlot(conn: Conn, bookingId: string): Promise<{ readonly eventId: string | null; readonly slot: ClientEventScheduleSlot } | null> {
  const [found] = await conn.select({ booking: bookings, spaceId: spaces.id, spaceName: spaces.name }).from(bookings)
    .innerJoin(spaces, eq(spaces.id, bookings.spaceId))
    .where(and(eq(bookings.id, bookingId), isNull(bookings.deletedAt))).limit(1);
  if (found === undefined) return null;
  return { eventId: found.booking.eventId, slot: slotOf(found.booking, { id: found.spaceId, name: found.spaceName }) };
}

export async function proposeWindowCore(
  db: Database,
  actor: ProposalActor,
  eventId: string,
  input: ProposeWindow,
  now: Date = new Date(),
): Promise<ProposalOk | ProposalDeny> {
  const [eventRow] = await db
    .select({ id: events.id, venueId: events.venueId, name: events.name, eventType: events.eventType, createdBy: events.createdBy, startsAt: events.startsAt, timeZone: venues.timezone })
    .from(events).innerJoin(venues, eq(venues.id, events.venueId)).where(and(eq(events.id, eventId), isNull(events.deletedAt))).limit(1);
  // As for a room's day: the client's side is told the same of an event that
  // is not theirs as of one that is not there.
  const notTheirs = deny(403, "FORBIDDEN", "This event is not linked to your account.");
  if (eventRow === undefined) return isClientSideRole(actor.role) ? notTheirs : deny(404, "EVENT_NOT_FOUND", "That event does not exist.");

  const holdsEventLink = isClientSideRole(actor.role) ? await maySeeEvent(db, actor.id, eventId) : false;
  if (!canProposeWindow(actor, eventRow.venueId, holdsEventLink)) return notTheirs;

  // The ledger first: a replayed gesture answers what it answered before, on
  // the event it was made on. Access was checked for this event only, so a key
  // used on another event is refused, not answered with that event's booking.
  const recordedAnswer = async (conn: Conn): Promise<ProposalOk | ProposalDeny | null> => {
    const [recorded] = await conn.select().from(diaryCommands).where(eq(diaryCommands.commandId, input.idempotencyKey)).limit(1);
    if (recorded === undefined) return null;
    if (recorded.userId !== actor.id || recorded.kind !== COMMAND_KIND || recorded.venueId !== eventRow.venueId) return KEY_REUSED;
    if (recorded.outcome !== "applied" || recorded.bookingId === null) {
      return deny(recorded.statusCode, recorded.errorCode ?? "REJECTED", "That proposal was refused before.");
    }
    const replayed = await readSlot(conn, recorded.bookingId);
    if (replayed === null) return deny(404, "BOOKING_NOT_FOUND", "That proposal no longer exists.");
    if (replayed.eventId !== eventId) return KEY_REUSED;
    return { ok: true, status: 200, replay: true, venueId: eventRow.venueId, changeKind: "booking.updated", slot: replayed.slot };
  };
  const answered = await recordedAnswer(db);
  if (answered !== null) return answered;

  const startsAt = new Date(input.startsAt);
  const endsAt = new Date(input.endsAt);
  if (endsAt.getTime() <= now.getTime()) return deny(400, "WINDOW_PAST", "That time has already passed.");
  const [space] = await db.select({ id: spaces.id, name: spaces.name, venueId: spaces.venueId }).from(spaces)
    .where(and(eq(spaces.id, input.spaceId), isNull(spaces.deletedAt))).limit(1);
  if (space === undefined || space.venueId !== eventRow.venueId) {
    return deny(400, "SPACE_VENUE_MISMATCH", "That room is not at this venue.");
  }

  // One proposal per person per event: move the live one, or make the first.
  // Read here for the room it stands in, and judged again under the locks.
  const liveProposal = async (conn: Conn): Promise<BookingRow | null> => (await conn.select().from(bookings)
    .where(and(eq(bookings.eventId, eventId), eq(bookings.createdBy, actor.id), eq(bookings.status, "active"), isNull(bookings.deletedAt)))
    .orderBy(desc(bookings.createdAt)).limit(1))[0] ?? null;
  const before = await liveProposal(db);
  if (before !== null && before.kind !== "hold") return WINDOW_DECIDED;

  const write = (rooms: readonly string[]): Promise<ProposalOk | ProposalDeny> => db.transaction(async (tx): Promise<ProposalOk | ProposalDeny> => {
    // The options of the room it is proposed for and of the one it leaves,
    // then those rooms' live holds, as every writer of a hold's place takes
    // them (services/hold-ladder.ts): the option it is given is still free
    // when it is written, and a hold being made there at this moment is seen.
    const ladders = await lockLadders(tx, rooms);
    // Then this person's proposals for this event, so that two made at once,
    // for two rooms even, are one hold and its move, never two holds.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`window-proposal:${eventId}:${actor.id}`}, 0))`);
    // The same press twice, the first of them kept while this one waited.
    const kept = await recordedAnswer(tx);
    if (kept !== null) return kept;
    // The proposal's own hold as it stands now, held until this commits. A
    // Diary move may have overtaken the read above, so whether the window
    // moves, from where, its rank and decision date, and everything moved with
    // it (its phases, the floor's change) come from this row, never from that
    // read. Still this proposer's live hold on this event: one the office has
    // moved to another event meanwhile is no longer theirs to move from here.
    const current = await liveProposal(tx);
    if (current === null ? before !== null : current.kind !== "hold") return WINDOW_DECIDED;
    const lockedHold = current === null ? null : ladders.holds.find((hold) => hold.id === current.id) ?? null;
    if (current !== null && lockedHold === null) throw new ProposalElsewhere(current.spaceId);
    // The room as it stands now, held until this commits, so a room being
    // deleted never takes the proposal (admin-venues-3).
    if (!(await lockLiveRoom(tx, eventRow.venueId, space.id))) return deny(400, "SPACE_VENUE_MISMATCH", "That room is not at this venue.");
    let row: BookingRow | undefined;
    let changeKind: ProposalOk["changeKind"];
    let promotionNotices: readonly PromotionNotice[] = [];
    if (lockedHold !== null) {
      const unchanged = lockedHold.spaceId === space.id && lockedHold.startsAt.getTime() === startsAt.getTime() && lockedHold.endsAt.getTime() === endsAt.getTime();
      // It goes behind the holds already there: those it leaves move up first,
      // and it takes the next option after them.
      const others = ladders.holds.filter((hold) => hold.id !== lockedHold.id);
      const here = others.filter((hold) => hold.spaceId === lockedHold.spaceId);
      const closing = unchanged ? null : ladderAfterMove(here, lockedHold, null);
      const rank = closing === null ? lockedHold.rank : nextOption(others, { spaceId: space.id, startsAt, endsAt }, closing);
      const jointFlag = closing === null ? lockedHold.jointFlag
        : jointAfterMove(here, lockedHold, { spaceId: space.id, startsAt, endsAt, rank }, false, undefined);
      // The decision date stays while it still comes before the window; a
      // move to a sooner window that it would fall after gets a new one, and
      // the next action's date with it.
      const decisionKept = lockedHold.decisionAt !== null && lockedHold.decisionAt.getTime() < startsAt.getTime();
      const decisionAt = decisionKept && lockedHold.decisionAt !== null ? lockedHold.decisionAt : decisionDateFor(startsAt, now);
      const nextActionDueAt = decisionKept && lockedHold.nextActionDueAt !== null && lockedHold.nextActionDueAt.getTime() < startsAt.getTime()
        ? lockedHold.nextActionDueAt
        : decisionAt;
      [row] = await tx.update(bookings)
        .set({ spaceId: space.id, startsAt, endsAt, rank, jointFlag, decisionAt, nextActionDueAt, updatedAt: now })
        .where(and(
          eq(bookings.id, lockedHold.id), eq(bookings.eventId, eventId), eq(bookings.createdBy, actor.id),
          eq(bookings.kind, "hold"), eq(bookings.status, "active"),
        ))
        .returning();
      if (row === undefined) return WINDOW_DECIDED;
      changeKind = "booking.updated";
      if (closing !== null) {
        promotionNotices = await closeLadder(tx, {
          venueId: eventRow.venueId, spaceId: lockedHold.spaceId, holds: ladders.holds, closing,
          exit: lockedHold.spaceId === space.id ? "moved_time" : "moved_room", actorUserId: actor.id, roles: HOLD_NOTICE_ROLES,
        });
      }
      // A moved proposal reaches its event as a Diary move does: its phases
      // on the day follow it, and the event's dates follow its bookings.
      if (!unchanged) {
        await movePhasesWithBooking(tx, {
          bookingId: lockedHold.id,
          eventId,
          from: { spaceId: lockedHold.spaceId, startsAt: lockedHold.startsAt, endsAt: lockedHold.endsAt },
          to: { spaceId: space.id, startsAt, endsAt },
        });
        await syncEventStatus(tx, eventId);
        // Its suppliers' planned times follow the hold from where it stood
        // under the lock, not from the read before the transaction, by the
        // Diary's rule (plannedAfterMove): moved whole, they move with it, a
        // change of length moves none of them, and one marked in stays put.
        await moveArrivalsWithBooking(tx, lockedHold.id, { startsAt: lockedHold.startsAt, endsAt: lockedHold.endsAt }, { startsAt, endsAt });
        // And the floor is told, as it is of a Diary move (booking-move-feed.ts).
        await recordBookingMove(tx, {
          bookingId: lockedHold.id,
          eventId,
          venueId: eventRow.venueId,
          actor,
          before: { spaceId: lockedHold.spaceId, startsAt: lockedHold.startsAt, endsAt: lockedHold.endsAt },
          after: { spaceId: space.id, startsAt, endsAt },
          now,
        });
      }
    } else {
      // The office owns its own proposal, as it owns a hold it pencils on the
      // Diary; a client's proposal is owned by the office on their behalf.
      const ownerUserId = canWriteBookings(actor, eventRow.venueId) ? actor.id : await officeOwnerFor(tx, eventRow.venueId, eventRow.createdBy);
      if (ownerUserId === null) return deny(409, "NO_OFFICE_OWNER", "The venue has no office account to own a proposal.");
      const decisionAt = decisionDateFor(startsAt, now);
      [row] = await tx.insert(bookings).values({
        venueId: eventRow.venueId, spaceId: space.id, eventId, kind: "hold", status: "active",
        title: eventTitleFor(eventRow, eventRow.timeZone), eventType: eventRow.eventType, startsAt, endsAt,
        rank: nextOption(ladders.holds, { spaceId: space.id, startsAt, endsAt }),
        jointFlag: false, decisionAt, ownerUserId,
        nextAction: `Decide ${actor.name}'s proposed time for ${eventTitleFor(eventRow, eventRow.timeZone)}`.slice(0, 500),
        nextActionDueAt: decisionAt, createdBy: actor.id,
      }).returning();
      if (row === undefined) return deny(500, "BOOKING_CREATE_FAILED", "The proposal could not be kept.");
      changeKind = "booking.created";
      // The bind: the hold names its event, and the event's status follows
      // its bookings (a lost event held again is a draft once more).
      await syncEventStatus(tx, eventId);
    }
    try {
      await tx.insert(diaryCommands).values({
        commandId: input.idempotencyKey, venueId: eventRow.venueId, userId: actor.id, kind: COMMAND_KIND,
        bookingId: row.id, outcome: "applied", statusCode: changeKind === "booking.created" ? 201 : 200, errorCode: null,
      });
    } catch (error) {
      // Thrown, so what was written above goes with it: a refused proposal
      // leaves no hold behind.
      if (pgErrorCode(error) === PG_UNIQUE_VIOLATION) throw new ProposalRefused(KEY_REUSED);
      throw error;
    }
    return {
      ok: true, status: changeKind === "booking.created" ? 201 : 200, replay: false, venueId: eventRow.venueId, changeKind, slot: slotOf(row, space), promotionNotices,
    };
  });

  const rooms = new Set([space.id, ...(before === null ? [] : [before.spaceId])]);
  for (let tries = 1; ; tries += 1) {
    try {
      return await write([...rooms]);
    } catch (error) {
      if (error instanceof ProposalRefused) return error.refusal;
      if (!(error instanceof ProposalElsewhere)) throw error;
      // Its hold is in a room this did not lock (made or moved there while
      // this waited): begin again with that room's options too.
      if (tries >= PROPOSAL_TRIES) return deny(409, "BOOKING_STATE_CHANGED", "This time was being changed by someone else. Try again.");
      rooms.add(error.spaceId);
    }
  }
}
