import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import {
  BOOKING_CHANGED_SINCE_SEEN,
  BookingSchema,
  CONFIRM_TELLS_OTHERWISE,
  VIEWING_BOOKING_KIND,
  VIEWING_HAS_NO_EVENT_MESSAGE,
  bookingFieldsChangedSinceSeen,
  bookingKindNeedsEvent,
  bookingStateToColumns,
  deriveBookingState,
  isValidBookingTransition,
  sha256Hex,
  stableCanonicalJson,
  type Booking,
  type BookingChangedSinceSeen,
  type BookingSeen,
  type BookingState,
  type CreateBookingInput,
  type TransitionBookingInput,
  type UpdateBookingInput,
} from "@omnitwin/types";
import { bookings, bookingStatusHistory, events, spaces, users } from "../db/schema.js";
import type { Database } from "../db/client.js";
import type { JwtUser } from "../middleware/auth.js";
import { canReadDiary } from "../utils/query.js";
import { RETRY_ANSWER, lockConflictOf } from "../utils/sql-state.js";
import { canTransitionBooking } from "../state-machines/booking.js";
import { TellsOtherwise, settleWithBooking } from "./booked-client.js";
import { refuseLateDecision } from "./decision-date.js";
import type { ResequenceResult } from "./hold-hygiene.js";
import { judgeConfirmation, judgeNewConfirmed, keepConfirmation, type RuleJudgement } from "./confirm-by-rule.js";
import { closeLadder, endMarksSharedWith, ladderAfterLeaving, lockLadders, planHoldMove, tellFreedHolds, tellHoldsBeside, type LockedLadders } from "./hold-ladder.js";
import { lockRoomOptions, optionTaken, placePutBack } from "./hold-option.js";
import type { HoldExit, PromotionNotice, PromotionNoticeRoles } from "./hold-promotion.js";
import { giveBack, rememberMove, takenBack } from "./hold-undo.js";
import {
  bindBookingToEvent,
  followBookingToEvent,
  lockEnquiryOfMovedBooking,
  movePhasesWithBooking,
  syncEventStatus,
  syncEventStatuses,
  type BindTarget,
} from "./event-binding.js";
import { lockLiveRoom } from "./room-liveness.js";
import { recordBookingMove } from "./booking-move-feed.js";
import { moveArrivalsWithBooking } from "./supplier-arrivals.js";
import { keepWhoseItWas } from "./records-given-on.js";

// ---------------------------------------------------------------------------
// Booking mutation cores (T-537; Canon §9) — extracted VERBATIM from the
// route handlers so the REST surface and the /ws/diary command channel run
// the SAME validation, the same transactions, and the same error vocabulary.
// One dialect, two transports.
//
// Every core returns a transport-neutral result: routes map it onto a
// Fastify reply; the command dispatcher maps it onto a diary.ack envelope.
// Status/code/error strings are the exact ones the routes have always sent —
// the route test suite is the behaviour pin for this extraction.
//
// Cores accept `BookingDbConn` = the Database OR a drizzle transaction, so
// the command path can wrap a core together with its diary_commands ledger
// row in ONE transaction (drizzle nests as a savepoint) — a command and its
// idempotency record commit or vanish together.
// ---------------------------------------------------------------------------

export type BookingRow = typeof bookings.$inferSelect;

/** The Database or a transaction handle — both expose the same query
 *  surface, and `.transaction()` on a transaction nests as a savepoint. */
export type BookingDbConn = Database | Parameters<Parameters<Database["transaction"]>[0]>[0];

/** The fields mutation logic actually consults — a structural subset of
 *  JwtUser so the ws path (which has no email in hand) can act too. */
export type MutationActor = Pick<JwtUser, "id" | "role" | "venueId" | "platformRole">;

export interface BookingMutationDeny {
  readonly ok: false;
  readonly status: 400 | 403 | 404 | 409 | 500;
  readonly code: string;
  readonly error: string;
  readonly details?: unknown;
}

export interface BookingMutationOk {
  readonly ok: true;
  readonly status: 200 | 201;
  readonly booking: BookingRow;
  readonly changeKind: "booking.created" | "booking.updated" | "booking.transitioned" | "enquiry.converted";
  readonly resequence?: ResequenceResult | null;
  /** Notices written in the change's own transaction, for holds that became
   *  1st option or whose date is free again; the transport announces them
   *  after commit. */
  readonly promotionNotices?: readonly PromotionNotice[];
  /** The enquiry whose client is to be emailed that they are booked (services/booked-client.ts); the transport sends it after commit. */
  readonly tellBooked?: string | null;
}

export type BookingMutationResult = BookingMutationOk | BookingMutationDeny;

/** Optional server-prepared decision precondition; existing clients need no
 * additional field. The digest covers the full booking and its update marker,
 * not only the properties a requested patch happens to replace. */
export interface BookingUpdatePrecondition {
  readonly expectedStateDigest: string;
}

export function bookingMutationStateDigest(row: BookingRow): string {
  return sha256Hex(`venviewer.booking-mutation-state.v1\n${stableCanonicalJson({
    ...serializeBooking(row),
    deletedAt: toIsoOrNull(row.deletedAt),
  })}`);
}

// --- shared helpers (moved from routes/bookings.ts, byte-equal semantics) ---

function toIso(value: Date): string {
  return value.toISOString();
}

function toIsoOrNull(value: Date | null): string | null {
  return value === null ? null : value.toISOString();
}

function dateOrNull(value: string | null | undefined): Date | null {
  return value === undefined || value === null ? null : new Date(value);
}

/** Postgres error code from a driver/drizzle error chain, if any. */
export function pgErrorCode(error: unknown): string | null {
  if (typeof error !== "object" || error === null) return null;
  const direct = (error as { code?: unknown }).code;
  if (typeof direct === "string") return direct;
  const cause = (error as { cause?: unknown }).cause;
  if (typeof cause === "object" && cause !== null) {
    const causeCode = (cause as { code?: unknown }).code;
    if (typeof causeCode === "string") return causeCode;
  }
  return null;
}

/** The constraint such an error names, if any. */
export function pgConstraintName(error: unknown): string | null {
  if (typeof error !== "object" || error === null) return null;
  const direct = (error as { constraint?: unknown }).constraint;
  if (typeof direct === "string") return direct;
  const cause = (error as { cause?: unknown }).cause;
  if (typeof cause !== "object" || cause === null) return null;
  const named = (cause as { constraint?: unknown }).constraint;
  return typeof named === "string" ? named : null;
}

export const PG_EXCLUSION_VIOLATION = "23P01";
export const PG_CHECK_VIOLATION = "23514";
export const PG_UNIQUE_VIOLATION = "23505";

// Who may ink the diary: the office, staff and admin (goal 19 D2; Blake's
// decision of 10 October 2026, landed with S6). Sales and manager read the
// Diary and work the pipeline but no longer write a time (goal 18 §6 decision
// 6a is superseded); hallkeepers read the day but do not move it, and
// caterers are event-scoped (6b). The client's side proposes a hold through
// canProposeWindow, never through this set.
export const DIARY_WRITE_ROLES: ReadonlySet<string> = new Set(["staff", "admin"]);

export function canWriteBookings(actor: MutationActor, venueId: string): boolean {
  return DIARY_WRITE_ROLES.has(actor.role) && actor.venueId === venueId;
}

/** A hold's owner is told about it (hold reminders email them), so the owner
 *  must be someone who works the Diary at the booking's venue. A crafted
 *  request must not name another venue's user, a hallkeeper or a client. */
/** Who may be named as a hold's owner: the office and the pipeline roles at
 *  the booking's venue. Owning a hold is being the person the house asks
 *  about it, not writing the Diary: sales and manager kept it when goal 19
 *  D2 took the write from them. The hallkeeper was never in it. */
export const HOLD_OWNER_ROLES: ReadonlySet<string> = new Set([...DIARY_WRITE_ROLES, "manager", "sales"]);

/** Who a notice about a hold may go to, and who answers it. */
export const HOLD_NOTICE_ROLES: PromotionNoticeRoles = { diaryWriteRoles: DIARY_WRITE_ROLES, holdOwnerRoles: HOLD_OWNER_ROLES };

export async function ownerWorksAtVenue(conn: BookingDbConn, ownerUserId: string, venueId: string): Promise<boolean> {
  const [owner] = await conn
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.id, ownerUserId), eq(users.venueId, venueId), inArray(users.role, [...HOLD_OWNER_ROLES])))
    .limit(1);
  return owner !== undefined;
}

export const OWNER_VENUE_MISMATCH: BookingMutationDeny = {
  ok: false,
  status: 400,
  code: "OWNER_VENUE_MISMATCH",
  error: "Choose an owner who works at this venue.",
};

/** The room named is not a live room of this venue (a deleted one included). */
const SPACE_VENUE_MISMATCH: BookingMutationDeny = {
  ok: false,
  status: 400,
  code: "SPACE_VENUE_MISMATCH",
  error: "The space does not belong to this venue",
};

/** The booking's own room was deleted: it takes nothing more still to come. */
const ROOM_DELETED: BookingMutationDeny = {
  ok: false,
  status: 409,
  code: "ROOM_DELETED",
  error: "This booking's room has been deleted. Bring the room back from Admin first, or move the booking to another room.",
};

const INK_SLOT_TAKEN: BookingMutationDeny = {
  ok: false,
  status: 409,
  code: "INK_SLOT_TAKEN",
  error:
    "That slot has just been confirmed for this room — the first to confirm wins. Offer the client the next best available option.",
};

const INTEGRITY_VIOLATION: BookingMutationDeny = {
  ok: false,
  status: 400,
  code: "BOOKING_INTEGRITY_VIOLATION",
  error: "Booking violates a database integrity rule",
};

const EVENT_VENUE_MISMATCH: BookingMutationDeny = {
  ok: false,
  status: 400,
  code: "EVENT_VENUE_MISMATCH",
  error: "The event does not belong to this venue",
};

/** A provisional or confirmed booking cannot be parted from its event (the
 *  bind); it may move to another event of the same venue. */
const EVENT_REQUIRED: BookingMutationDeny = {
  ok: false,
  status: 400,
  code: "EVENT_REQUIRED",
  error: "A provisional or confirmed booking always belongs to an event. Move it to another of this venue's events instead.",
};

/** An insert or update that returned no row. Thrown inside a transaction so
 *  the rollback takes any event made for it too. */
class BookingWriteMissing extends Error {
  constructor() {
    super("Booking write returned no row");
    this.name = "BookingWriteMissing";
  }
}

/** The transition's compare-and-set matched nothing; thrown so its
 *  transaction rolls back whatever it wrote before. */
class StaleTransition extends Error {
  constructor() {
    super("Booking changed during its transition");
    this.name = "StaleTransition";
  }
}

/** The booking stood in another room, or had become something else, once its
 *  rooms' options were locked; thrown so those locks are given up and the
 *  right ones taken in their order. */
class LadderMoved extends Error {
  constructor() {
    super("Booking changed its place while its ladders were locked");
    this.name = "LadderMoved";
  }
}

/** A booking moved again and again by others while one change waits for it, or
 *  a change that PostgreSQL ends each time to break a deadlock. */
const LADDER_TRIES = 3;

const BOOKING_STATE_CHANGED: BookingMutationDeny = {
  ok: false,
  status: 409,
  code: "BOOKING_STATE_CHANGED",
  error: "This booking changed while you were working — reload the diary and try again.",
};

/** PostgreSQL ended this write to break a deadlock: nothing of it was kept. */
const LOCK_CONFLICT: BookingMutationDeny = { ok: false, status: 409, ...RETRY_ANSWER };
const TELLS_OTHERWISE: BookingMutationDeny = {
  ok: false,
  status: 409,
  code: CONFIRM_TELLS_OTHERWISE,
  error: "Whom confirming this booking tells has changed since this page read it, so it was not confirmed, and nobody was emailed. Open it in the Diary to see whom it tells now, then confirm it there.",
};

/**
 * What the person saw, judged against the booking as it stands (the owner's
 * decision of 5 December 2026): a field stored as neither what they saw nor
 * what they are setting was changed by someone else since (the two hours
 * judged as one thing), and the whole write is refused, naming the fields,
 * with the booking as it stands so the person is shown what was saved. Null when the write may go ahead. A write
 * goes ahead only on a judgement made with the booking read under its row
 * lock, so nothing can change between that judgement and the write: an
 * update is judged only there. A step is also judged once before its locks,
 * which can only refuse it sooner, and one found changed while it waited is
 * told with the booking read after its transaction (staleAsSeen); neither of
 * those lets a write through.
 */
function changedSinceSeen(
  row: BookingRow,
  seen: BookingSeen,
  setting: Parameters<typeof bookingFieldsChangedSinceSeen>[2],
): BookingMutationDeny | null {
  const booking = serializeBooking(row);
  const fields = bookingFieldsChangedSinceSeen(booking, seen, setting);
  if (fields.length === 0) return null;
  const details: BookingChangedSinceSeen = { fields, booking };
  return {
    ok: false,
    status: 409,
    code: BOOKING_CHANGED_SINCE_SEEN,
    error: "This booking was changed elsewhere after it was opened here, so nothing was saved.",
    details,
  };
}

/** A step found changed while it waited for its locks: told as what the
 *  person saw when they said, with the booking as it stands now; otherwise
 *  as before. */
async function staleAsSeen(
  conn: BookingDbConn,
  actor: MutationActor,
  bookingId: string,
  seen: BookingSeen | undefined,
  setting: Parameters<typeof bookingFieldsChangedSinceSeen>[2],
): Promise<BookingMutationDeny> {
  if (seen === undefined) return BOOKING_STATE_CHANGED;
  const now = await loadAccessibleBooking(conn, actor, bookingId);
  if ("ok" in now) return now;
  return changedSinceSeen(now, seen, setting) ?? BOOKING_STATE_CHANGED;
}

function validationDeny(details: unknown): BookingMutationDeny {
  return {
    ok: false,
    status: 400,
    code: "VALIDATION_ERROR",
    error: "Validation failed",
    details,
  };
}

export function serializeBooking(row: BookingRow): Booking {
  return BookingSchema.parse({
    id: row.id,
    venueId: row.venueId,
    spaceId: row.spaceId,
    eventId: row.eventId,
    kind: row.kind,
    status: row.status,
    state: deriveBookingState(row.kind, row.status),
    title: row.title,
    eventType: row.eventType,
    startsAt: toIso(row.startsAt),
    endsAt: toIso(row.endsAt),
    rank: row.rank,
    jointFlag: row.jointFlag,
    decisionAt: toIsoOrNull(row.decisionAt),
    ownerUserId: row.ownerUserId,
    nextAction: row.nextAction,
    nextActionDueAt: toIsoOrNull(row.nextActionDueAt),
    seriesId: row.seriesId,
    notes: row.notes,
    createdBy: row.createdBy,
    enquiryId: row.enquiryId,
    lostReason: row.lostReason,
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
  });
}

/** Load a live booking the actor may see, or the deny that explains why. */
export async function loadAccessibleBooking(
  conn: BookingDbConn,
  actor: MutationActor,
  bookingId: string,
  lockForUpdate = false,
): Promise<BookingRow | BookingMutationDeny> {
  const query = conn
    .select()
    .from(bookings)
    .where(and(eq(bookings.id, bookingId), isNull(bookings.deletedAt)))
    .limit(1);
  const [row] = await (lockForUpdate ? query.for("update") : query);
  if (row === undefined) {
    return { ok: false, status: 404, code: "BOOKING_NOT_FOUND", error: "Booking not found" };
  }
  // Everyone who reads the Diary may load its bookings, sales included (it
  // pencils the holds). Writing is gated again by each mutation: update checks
  // DIARY_WRITE_ROLES, a transition the state machine's roles, so the
  // hallkeeper still only reads.
  if (!canReadDiary(actor, row.venueId)) {
    return { ok: false, status: 403, code: "FORBIDDEN", error: "Forbidden" };
  }
  return row;
}

/** Merged-row hold hygiene: a live hold must carry all four hygiene fields. */
export function holdHygieneIssues(next: {
  kind: string;
  status: string;
  decisionAt: Date | null;
  ownerUserId: string | null;
  nextAction: string | null;
  nextActionDueAt: Date | null;
}): string[] {
  if (next.kind !== "hold" || next.status !== "active") return [];
  const missing: string[] = [];
  if (next.decisionAt === null) missing.push("decisionAt");
  if (next.ownerUserId === null) missing.push("ownerUserId");
  if (next.nextAction === null || next.nextAction.trim().length === 0) missing.push("nextAction");
  if (next.nextActionDueAt === null) missing.push("nextActionDueAt");
  return missing;
}

// --- the three cores -------------------------------------------------------

export async function createBookingCore(
  conn: BookingDbConn,
  actor: MutationActor,
  input: CreateBookingInput,
): Promise<BookingMutationResult> {
  if (!canWriteBookings(actor, input.venueId)) {
    return { ok: false, status: 403, code: "FORBIDDEN", error: "Forbidden" };
  }

  const [space] = await conn
    .select({ id: spaces.id, venueId: spaces.venueId })
    .from(spaces)
    .where(and(eq(spaces.id, input.spaceId), isNull(spaces.deletedAt)))
    .limit(1);
  if (space === undefined || space.venueId !== input.venueId) return SPACE_VENUE_MISMATCH;

  if (input.ownerUserId !== undefined && !(await ownerWorksAtVenue(conn, input.ownerUserId, input.venueId))) {
    return OWNER_VENUE_MISMATCH;
  }

  // The bind: a named event is joined once it is checked to be this venue's
  // (tenant safety before the write, never after); a hold or ink without one
  // gets a new event. Both happen in the booking's own transaction, so no
  // failure can leave an event without its booking or a booking without its
  // event. Interest only and venue blocks join an event only when named.
  const target: BindTarget | null = input.eventId !== undefined
    ? { join: "event", eventId: input.eventId }
    : bookingKindNeedsEvent(input.kind) ? { join: "new" } : null;

  try {
    // Nested under a command's transaction this is a savepoint, so a refused
    // insert never poisons the caller's transaction.
    return await conn.transaction(async (tx): Promise<BookingMutationResult> => {
      const optionAsked = input.kind === "hold" ? input.rank : undefined;
      if (optionAsked !== undefined) await lockRoomOptions(tx, input.spaceId);
      // The room as it stands now, held until this commits (admin-venues-3):
      // a delete that took it first has won, and one after counts this.
      if (!(await lockLiveRoom(tx, input.venueId, input.spaceId))) return SPACE_VENUE_MISMATCH;
      if (optionAsked !== undefined) {
        const taken = await optionTaken(tx, {
          spaceId: input.spaceId,
          startsAt: new Date(input.startsAt),
          endsAt: new Date(input.endsAt),
          rank: optionAsked,
          jointFlag: input.jointFlag ?? false,
        });
        if (taken !== null) return taken;
      }
      // Written as confirmed at once, it is held to the venue's rule as a
      // provisional one is (T-1116): judged before it has an event of its own.
      const judgement: RuleJudgement | null = input.kind === "ink"
        ? await judgeNewConfirmed(tx, input.venueId, { eventId: input.eventId ?? null, startsAt: new Date(input.startsAt), endsAt: new Date(input.endsAt) }) : null;
      if (judgement?.kind === "refused") return judgement.deny;
      let eventId: string | null = null;
      if (target !== null) {
        const bound = await bindBookingToEvent(tx, {
          venueId: input.venueId,
          title: input.title,
          eventType: input.eventType ?? null,
          startsAt: new Date(input.startsAt),
          endsAt: new Date(input.endsAt),
          createdBy: actor.id,
        }, target);
        if (!bound.ok) return EVENT_VENUE_MISMATCH;
        eventId = bound.eventId;
      }

      const [created] = await tx
        .insert(bookings)
        .values({
          venueId: input.venueId,
          spaceId: input.spaceId,
          eventId,
          kind: input.kind,
          status: "active",
          title: input.title,
          eventType: input.eventType ?? null,
          startsAt: new Date(input.startsAt),
          endsAt: new Date(input.endsAt),
          rank: input.rank ?? null,
          jointFlag: input.jointFlag ?? false,
          decisionAt: dateOrNull(input.decisionAt),
          ownerUserId: input.ownerUserId ?? null,
          nextAction: input.nextAction ?? null,
          nextActionDueAt: dateOrNull(input.nextActionDueAt),
          seriesId: input.seriesId ?? null,
          notes: input.notes ?? null,
          createdBy: actor.id,
        })
        .returning();
      // Thrown, not returned: returning would commit a new event with no
      // booking. The rollback takes the event with it.
      if (created === undefined) throw new BookingWriteMissing();
      let promotionNotices: readonly PromotionNotice[] = [];
      if (judgement?.kind === "may") {
        promotionNotices = await tellHoldsBeside(tx, { confirmed: created, actorUserId: actor.id, roles: HOLD_NOTICE_ROLES });
        await keepConfirmation(tx, created, actor.id, judgement.under, promotionNotices.length);
      }
      if (eventId !== null) await syncEventStatus(tx, eventId);
      return {
        ok: true, status: 201, booking: created, changeKind: "booking.created",
        ...(promotionNotices.length === 0 ? {} : { promotionNotices }),
      };
    });
  } catch (error) {
    if (error instanceof BookingWriteMissing) {
      return { ok: false, status: 500, code: "BOOKING_CREATE_FAILED", error: "Failed to create booking" };
    }
    const code = pgErrorCode(error);
    if (code === PG_EXCLUSION_VIOLATION) return INK_SLOT_TAKEN;
    if (code === PG_CHECK_VIOLATION) return INTEGRITY_VIOLATION;
    if (lockConflictOf(error) !== null) return LOCK_CONFLICT;
    throw error;
  }
}

/**
 * The rooms whose options a change waits for before it locks any booking. A
 * live hold that changes its room, time, option or joint mark leaves one
 * ladder and joins another, so both; a confirmed booking that leaves its room
 * or time frees the holds under it, so the room it leaves. Any other change
 * waits for the booking alone.
 */
function roomsOfChange(row: Pick<BookingRow, "kind" | "status" | "spaceId" | "startsAt" | "endsAt" | "rank" | "jointFlag">, patch: UpdateBookingInput): readonly string[] {
  if (row.status !== "active") return [];
  const elsewhere = (patch.spaceId !== undefined && patch.spaceId !== row.spaceId)
    || (patch.startsAt !== undefined && new Date(patch.startsAt).getTime() !== row.startsAt.getTime())
    || (patch.endsAt !== undefined && new Date(patch.endsAt).getTime() !== row.endsAt.getTime());
  if (row.kind === "ink") return elsewhere ? [row.spaceId] : [];
  if (row.kind !== "hold") return [];
  const reordered = (patch.rank !== undefined && patch.rank !== row.rank)
    || (patch.jointFlag !== undefined && patch.jointFlag !== row.jointFlag);
  return elsewhere || reordered ? [row.spaceId, patch.spaceId ?? row.spaceId] : [];
}

/**
 * The ladders a change of this booking touches, locked in their order before
 * anything else of the transaction is. A caller that locks the booking itself
 * before the change is made (a decision being carried out) takes them first,
 * and the change then finds them held.
 */
export async function lockLaddersOfChange(
  conn: BookingDbConn,
  bookingId: string,
  patch: UpdateBookingInput,
): Promise<LockedLadders | null> {
  // A change that cannot touch a ladder reads nothing twice.
  if (patch.spaceId === undefined && patch.startsAt === undefined && patch.endsAt === undefined
    && patch.rank === undefined && patch.jointFlag === undefined) return null;
  const [row] = await conn.select().from(bookings).where(and(eq(bookings.id, bookingId), isNull(bookings.deletedAt))).limit(1);
  const rooms = row === undefined ? [] : roomsOfChange(row, patch);
  return rooms.length === 0 ? null : lockLadders(conn, rooms);
}

export async function updateBookingCore(
  conn: BookingDbConn,
  actor: MutationActor,
  bookingId: string,
  patch: UpdateBookingInput,
  precondition?: BookingUpdatePrecondition,
): Promise<BookingMutationResult> {
  // Role gate before any data access — hallkeeper reads the diary but
  // never edits it (venue scope is verified against the row below).
  if (!DIARY_WRITE_ROLES.has(actor.role)) {
    return { ok: false, status: 403, code: "FORBIDDEN", error: "Forbidden" };
  }

  for (let tries = 1; ; tries += 1) {
    try {
      // The locks live through merge, validation and write. Nesting creates a
      // savepoint so a constraint denial cannot poison an owning decision/Diary
      // transaction, and gives up its locks if the booking turns out to have
      // moved. A change of place locks the ladders it touches first; any other
      // locks this booking alone.
      return await conn.transaction(async (tx) =>
        updateBookingLocked(tx, actor, bookingId, patch, precondition, await lockLaddersOfChange(tx, bookingId, patch)));
    } catch (error) {
      // Rolled back whole either way, with its locks let go, so it can go again:
      // what it was given to compare with is compared anew.
      if (error instanceof LadderMoved || lockConflictOf(error) !== null) {
        if (tries < LADDER_TRIES) continue;
        return BOOKING_STATE_CHANGED;
      }
      const code = pgErrorCode(error);
      if (code === PG_EXCLUSION_VIOLATION) return INK_SLOT_TAKEN;
      if (code === PG_CHECK_VIOLATION) return INTEGRITY_VIOLATION;
      throw error;
    }
  }
}

async function updateBookingLocked(
  conn: BookingDbConn,
  actor: MutationActor,
  bookingId: string,
  patch: UpdateBookingInput,
  precondition: BookingUpdatePrecondition | undefined,
  ladders: LockedLadders | null,
): Promise<BookingMutationResult> {
  const row = await loadAccessibleBooking(conn, actor, bookingId, true);
  if ("ok" in row) return row;

  // Exited bookings are history, and history does not get rewritten —
  // booking_status_history has no field snapshots to audit such an edit.
  if (row.status !== "active") {
    return {
      ok: false,
      status: 409,
      code: "BOOKING_NOT_ACTIVE",
      error: `This booking has exited the diary (${row.status}) — exited bookings are records, not editable plans.`,
    };
  }

  if (precondition !== undefined && precondition.expectedStateDigest !== bookingMutationStateDigest(row)) {
    return {
      ok: false,
      status: 409,
      code: "BOOKING_STATE_CHANGED",
      error: "This booking changed after the decision was prepared — review its current state before applying it.",
    };
  }

  // The fields this changes, as the person saw them: judged here, under the
  // lock, before anything else is read or written. A write that says nothing
  // of what it saw (a page from before this) is judged as before.
  const { seen, ...changes } = patch;
  if (seen !== undefined) {
    const refused = changedSinceSeen(row, seen, changes);
    if (refused !== null) return refused;
  }

  // The ladders this change touches, as the booking stands under its lock.
  const rooms = roomsOfChange(row, patch);
  if (rooms.some((room) => ladders?.spaceIds.has(room) !== true)) throw new LadderMoved();

  if (patch.rank !== undefined && row.kind !== "hold") {
    return validationDeny([{ path: ["rank"], message: "Only a provisional hold has an option number." }]);
  }
  // A decision is a hold's to make: a date set on a booking confirmed, or not
  // yet provisional, is one nobody is asked to keep (an extension pressed on a
  // hold someone else has confirmed since, from a page that says nothing of
  // what it saw).
  if (patch.decisionAt !== undefined && row.kind !== "hold") {
    return validationDeny([{ path: ["decisionAt"], message: "Only a provisional hold has a decision date." }]);
  }
  // A viewing is a show-round for its enquiry, never part of an event
  // (bookings_viewing_has_no_event backs this at the database).
  if (row.kind === VIEWING_BOOKING_KIND && patch.eventId !== undefined && patch.eventId !== null) {
    return validationDeny([{ path: ["eventId"], message: VIEWING_HAS_NO_EVENT_MESSAGE }]);
  }

  // The bind: a hold or ink may move to another event of its venue, never to
  // none. Interest only and venue blocks may still be detached.
  if (patch.eventId === null && bookingKindNeedsEvent(row.kind)) return EVENT_REQUIRED;
  if (patch.eventId !== undefined && patch.eventId !== null && patch.eventId !== row.eventId) {
    const bound = await bindBookingToEvent(conn, {
      venueId: row.venueId,
      title: row.title,
      eventType: row.eventType,
      startsAt: row.startsAt,
      endsAt: row.endsAt,
      createdBy: actor.id,
    }, { join: "event", eventId: patch.eventId });
    if (!bound.ok) return EVENT_VENUE_MISMATCH;
  }

  // A new owner must work at this venue; keeping the owner it has is not
  // re-checked, so a hold whose owner moved on can still be edited.
  if (patch.ownerUserId !== undefined && patch.ownerUserId !== row.ownerUserId
    && !(await ownerWorksAtVenue(conn, patch.ownerUserId, row.venueId))) {
    return OWNER_VENUE_MISMATCH;
  }

  // Cross-lane move (the Board): the target room must be a live room of the
  // same venue — the composite bookings_space_venue_fk backs the venue at the
  // DB. A move or a change of times holds the room it lands in until this
  // commits, so a room being deleted never takes a booking still to come
  // (admin-venues-3).
  const moved = patch.spaceId !== undefined && patch.spaceId !== row.spaceId;
  const retimed = (patch.startsAt !== undefined && new Date(patch.startsAt).getTime() !== row.startsAt.getTime())
    || (patch.endsAt !== undefined && new Date(patch.endsAt).getTime() !== row.endsAt.getTime());
  if ((moved || retimed) && !(await lockLiveRoom(conn, row.venueId, patch.spaceId ?? row.spaceId))) {
    return moved ? SPACE_VENUE_MISMATCH : ROOM_DELETED;
  }

  const next = {
    spaceId: patch.spaceId ?? row.spaceId,
    eventId: patch.eventId === undefined ? row.eventId : patch.eventId,
    title: patch.title ?? row.title,
    eventType: patch.eventType === undefined ? row.eventType : patch.eventType,
    startsAt: patch.startsAt === undefined ? row.startsAt : new Date(patch.startsAt),
    endsAt: patch.endsAt === undefined ? row.endsAt : new Date(patch.endsAt),
    rank: patch.rank ?? row.rank,
    jointFlag: patch.jointFlag ?? row.jointFlag,
    decisionAt: patch.decisionAt === undefined ? row.decisionAt : new Date(patch.decisionAt),
    ownerUserId: patch.ownerUserId ?? row.ownerUserId,
    nextAction: patch.nextAction ?? row.nextAction,
    nextActionDueAt:
      patch.nextActionDueAt === undefined ? row.nextActionDueAt : new Date(patch.nextActionDueAt),
    seriesId: patch.seriesId === undefined ? row.seriesId : patch.seriesId,
    notes: patch.notes === undefined ? row.notes : patch.notes,
  };

  if (next.endsAt.getTime() <= next.startsAt.getTime()) {
    return validationDeny([{ path: ["endsAt"], message: "endsAt must be after startsAt." }]);
  }

  // A hold's decision date comes before its booking. Judged when either date
  // is changed: one stored late before this rule may still be edited.
  if (row.kind === "hold" && (next.startsAt.getTime() !== row.startsAt.getTime() || next.decisionAt?.getTime() !== row.decisionAt?.getTime())) {
    const late = await refuseLateDecision(conn, {
      venueId: row.venueId, decisionAt: next.decisionAt, startsAt: next.startsAt, given: patch.decisionAt !== undefined, path: ["decisionAt"],
    });
    if (late !== null) return late;
  }

  // The ladder it leaves closes up behind it, and the option it brings is free
  // where it goes, or nothing is written. Moved straight back it finds the
  // ladder as it left it.
  const reordering = ladders !== null && rooms.length > 0 && row.kind === "hold";
  const back = reordering && patch.rank === undefined && patch.jointFlag === undefined ? takenBack(row, next, ladders.holds) : null;
  if (back !== null) next.rank = back.rank;
  const planned = reordering ? planHoldMove(ladders, row, next, patch.jointFlag, back) : null;
  if (planned !== null && "ok" in planned) return planned;
  if (planned !== null) {
    next.rank = planned.rank;
    next.jointFlag = planned.jointFlag;
  }

  const hygieneMissing = holdHygieneIssues({ kind: row.kind, status: row.status, ...next });
  if (hygieneMissing.length > 0) {
    return {
      ok: false,
      status: 400,
      code: "HOLD_HYGIENE_REQUIRED",
      error:
        "A live hold keeps its hygiene: decision date, owner, and a dated next action are required.",
      details: hygieneMissing,
    };
  }

  // A booking moved to another event touches both: the fold takes the one it
  // lands on and the status sync takes both. Both are taken here, the lower id
  // first, as syncEventStatuses orders them, before either's changes are read:
  // otherwise a move into the higher event, holding it, waits for the lower one
  // that a plain re-bind between the same two holds while it waits for the
  // higher (a deadlock, answered 500).
  if (next.eventId !== row.eventId) {
    // Its enquiry before either event (lock order: bookings, the enquiry, the
    // event), as every writer that takes an enquiry and then an event takes
    // them: once the booking is written the move reads the enquiry's link
    // (followBookingToEvent, below). Taken only then, the enquiry would be
    // waited for with both events held, by a move such a writer waits for.
    await lockEnquiryOfMovedBooking(conn, { enquiryId: row.enquiryId, fromEventId: row.eventId, toEventId: next.eventId });
    const touched = [row.eventId, next.eventId].filter((id): id is string => id !== null);
    await conn.select({ id: events.id }).from(events).where(inArray(events.id, touched)).orderBy(asc(events.id)).for("no key update");
  }

  const [updated] = await conn
    .update(bookings)
    .set({ ...next, updatedAt: new Date() })
    .where(and(eq(bookings.id, row.id), eq(bookings.status, "active"), isNull(bookings.deletedAt)))
    .returning();
  if (updated === undefined) {
    return {
      ok: false,
      status: 500,
      code: "BOOKING_UPDATE_FAILED",
      error: "Failed to update booking",
    };
  }
  // A booking moved to the event its writer named takes its enquiry's link
  // with it when it was the enquiry's last booking in the old event. The
  // enquiry was locked above, after the booking and before the two events
  // (lock order: bookings, the enquiry, the event); the link is read here
  // under that lock, which this asks for again and already holds.
  if (updated.eventId !== null && updated.eventId !== row.eventId) {
    await followBookingToEvent(conn, { enquiryId: updated.enquiryId, fromEventId: row.eventId, toEventId: updated.eventId });
  }
  // Whose date the event it left held is kept, for an erasure to find it by.
  if (row.eventId !== null && updated.eventId !== row.eventId) {
    await keepWhoseItWas(conn, { venueId: row.venueId, kind: "event", id: row.eventId, from: { enquiryId: row.enquiryId }, actorUserId: actor.id });
  }
  // A move reaches its event (release audit events-diary-1/-3): the event's
  // phases on the booking's day follow it, and the event's dates follow its
  // bookings. A booking that moved between events changes what both hold.
  const timesChanged = updated.startsAt.getTime() !== row.startsAt.getTime()
    || updated.endsAt.getTime() !== row.endsAt.getTime();
  const roomChanged = updated.spaceId !== row.spaceId;
  let promotionNotices: readonly PromotionNotice[] = [];
  if (rooms.length > 0 && ladders !== null) {
    const exit: HoldExit = roomChanged ? "moved_room" : timesChanged ? "moved_time" : "later_option";
    const left = { venueId: row.venueId, spaceId: row.spaceId, exit, actorUserId: actor.id, roles: HOLD_NOTICE_ROLES };
    const returned = back === null ? [] : await giveBack(conn, {
      hold: updated, back, before: ladders.holds, actorUserId: actor.id, roles: HOLD_NOTICE_ROLES,
    });
    promotionNotices = planned === null
      ? await tellFreedHolds(conn, { ...left, gone: row })
      : [...returned, ...(await closeLadder(conn, { ...left, holds: ladders.holds, closing: planned.closing }))];
  }
  // Its suppliers' planned times follow it: moved whole, they move with it;
  // a change of length moves none of them; one marked in stays on the day
  // they came (plannedAfterMove, services/supplier-arrivals.ts).
  await moveArrivalsWithBooking(conn, row.id, { startsAt: row.startsAt, endsAt: row.endsAt }, { startsAt: updated.startsAt, endsAt: updated.endsAt });
  if (row.eventId !== null && updated.eventId === row.eventId && (timesChanged || roomChanged)) {
    await movePhasesWithBooking(conn, {
      bookingId: row.id,
      eventId: row.eventId,
      from: { spaceId: row.spaceId, startsAt: row.startsAt, endsAt: row.endsAt },
      to: { spaceId: updated.spaceId, startsAt: updated.startsAt, endsAt: updated.endsAt },
    });
  }
  // The floor reads the move on the Day Board until someone acknowledges it
  // (services/booking-move-feed.ts). Recorded with the move, so a moved
  // booking always carries its change, on the event it is bound to now: one
  // moved to another event in the same edit is told there, from where it stood.
  if (updated.eventId !== null && (timesChanged || roomChanged)) {
    await recordBookingMove(conn, {
      bookingId: row.id,
      eventId: updated.eventId,
      venueId: updated.venueId,
      actor,
      before: { spaceId: row.spaceId, startsAt: row.startsAt, endsAt: row.endsAt },
      after: { spaceId: updated.spaceId, startsAt: updated.startsAt, endsAt: updated.endsAt },
      now: new Date(),
    });
  }
  const gaveAway = updated.eventId !== null && updated.eventId !== row.eventId ? row.eventId : null;
  if (updated.eventId !== row.eventId || timesChanged) await syncEventStatuses(conn, [row.eventId, updated.eventId], gaveAway);
  if (planned !== null && back === null && (timesChanged || roomChanged)) {
    rememberMove({ from: row, to: updated, before: ladders?.holds.filter((hold) => hold.id !== row.id) ?? [], after: planned.others });
  }
  return {
    ok: true,
    status: 200,
    booking: updated,
    changeKind: "booking.updated",
    ...(planned === null ? {} : {
      resequence: { ...planned.closing.resequence, changes: [...(back?.changes ?? []), ...planned.closing.resequence.changes] },
    }),
    promotionNotices,
  };
}

export async function transitionBookingCore(
  conn: BookingDbConn,
  actor: MutationActor,
  bookingId: string,
  body: TransitionBookingInput,
): Promise<BookingMutationResult> {
  const row = await loadAccessibleBooking(conn, actor, bookingId);
  if ("ok" in row) return row;

  // The standing, room and hours the person pressed this on, and the hold
  // details they saw: a booking moved, retimed, confirmed or ended by someone
  // else since is answered as it stands now, before any rule of the step is
  // read against it. Judged again under the lock below. A role that never
  // takes a step is refused for its role, as before.
  const seen = body.seen;
  const holdGiven = body.hold ?? {};
  if (seen !== undefined && DIARY_WRITE_ROLES.has(actor.role)) {
    const refused = changedSinceSeen(row, seen, holdGiven);
    if (refused !== null) return refused;
  }

  const currentState = deriveBookingState(row.kind, row.status);
  const toState: BookingState = body.toState;

  // A viewing is a different thing from a commitment, not a stage of one: no
  // booking becomes one (a hold or ink would carry its event into a viewing,
  // which takes none). This is the booking's kind, not its lifecycle, so the
  // admin's structural override does not reach it. Book a viewing instead.
  if (toState === VIEWING_BOOKING_KIND && row.kind !== VIEWING_BOOKING_KIND) {
    return {
      ok: false,
      status: 400,
      code: "INVALID_TRANSITION",
      error: "A booking cannot become a viewing. Book the viewing as its own booking.",
    };
  }
  // Nor does a viewing become a commitment: its only move is to be called
  // off (and, by the admin's override, a called-off one put back). A hold or
  // confirmed booking for the same guest is booked as its own booking.
  if (row.kind === VIEWING_BOOKING_KIND && toState !== "cancelled" && toState !== VIEWING_BOOKING_KIND) {
    return {
      ok: false,
      status: 400,
      code: "INVALID_TRANSITION",
      error: "A viewing can only be called off. Book the hold or the confirmed booking as its own booking.",
    };
  }

  // Structure first (admin may override structure per the house rule),
  // then role policy.
  if (actor.role !== "admin" && !isValidBookingTransition(currentState, toState)) {
    return {
      ok: false,
      status: 400,
      code: "INVALID_TRANSITION",
      error: `A booking cannot move from ${currentState} to ${toState}.`,
    };
  }
  if (!canTransitionBooking(currentState, toState, actor.role)) {
    return {
      ok: false,
      status: 403,
      code: "TRANSITION_ROLE_FORBIDDEN",
      error: "Your role cannot perform this booking transition",
    };
  }

  const columns = bookingStateToColumns(toState, row.kind);

  // A booking made provisional becomes a live hold, which carries its
  // hygiene like any other (roadmap N3): what the request gives over what
  // the booking has, the owner defaulting to whoever makes it provisional.
  // Without this a promoted hold had no decision date, owner or dated next
  // action, and no list or reminder would ever find it.
  const becomesLiveHold = columns.kind === "hold" && columns.status === "active";
  const given = body.hold ?? {};
  if (becomesLiveHold && given.ownerUserId !== undefined && given.ownerUserId !== row.ownerUserId
    && !(await ownerWorksAtVenue(conn, given.ownerUserId, row.venueId))) {
    return OWNER_VENUE_MISMATCH;
  }
  const actorMayOwn = becomesLiveHold && given.ownerUserId === undefined && row.ownerUserId === null
    && await ownerWorksAtVenue(conn, actor.id, row.venueId);
  const mergedHygiene = (base: BookingRow) => ({
    decisionAt: given.decisionAt === undefined ? base.decisionAt : new Date(given.decisionAt),
    ownerUserId: given.ownerUserId ?? base.ownerUserId ?? (actorMayOwn ? actor.id : null),
    nextAction: given.nextAction ?? base.nextAction,
    nextActionDueAt: given.nextActionDueAt === undefined ? base.nextActionDueAt : new Date(given.nextActionDueAt),
    rank: given.rank ?? base.rank,
    // The mark it had was for the option it had, as a hold: with another option
    // given, or on interest that was a hold once, it says nothing.
    jointFlag: given.jointFlag ?? (given.rank === undefined && base.kind === "hold" && base.jointFlag),
  });
  if (becomesLiveHold) {
    const missing = holdHygieneIssues({ kind: "hold", status: "active", ...mergedHygiene(row) });
    if (missing.length > 0) {
      return {
        ok: false,
        status: 400,
        code: "HOLD_HYGIENE_REQUIRED",
        error: "A provisional hold needs a decision date, an owner and a dated next action.",
        details: missing,
      };
    }
    // Judged when the date is given with the step; the one it already had is
    // the office's from before.
    if (given.decisionAt !== undefined) {
      const late = await refuseLateDecision(conn, {
        venueId: row.venueId, decisionAt: new Date(given.decisionAt), startsAt: row.startsAt, given: true, path: ["hold", "decisionAt"],
      });
      if (late !== null) return late;
    }
  }

  // Every way a live hold stops being one closes its ladder: its endings, an
  // administrator's cancel, and being put back to interest only or a house
  // block. Confirmed, it stands over the holds behind it, and they keep their
  // places until it goes.
  const holdExit: HoldExit | null =
    row.kind === "hold" && row.status === "active" && !becomesLiveHold && toState !== "ink" && toState !== "viewing"
      ? toState
      : null;
  // The mark of a hold it shared its option with ends, so it takes the ladder too.
  const holdConfirmed = row.kind === "hold" && row.status === "active" && toState === "ink";
  // However it comes to be confirmed, the venue's rule is asked (T-1116).
  const becomesConfirmed = toState === "ink" && currentState !== "ink";
  // A confirmed booking that goes frees the holds under it.
  const inkExit: HoldExit | null =
    row.kind === "ink" && row.status === "active" && toState !== "ink" && toState !== "viewing" ? toState : null;

  try {
    const outcome = await conn.transaction(async (tx) => {
      // Interest made provisional with an option given takes a place as a new
      // hold does. A called-off hold put back takes the one it had, if that is
      // still free.
      const optionAsked = becomesLiveHold ? given.rank : undefined;
      let ladderRows: readonly BookingRow[] = [];
      if (holdExit !== null || holdConfirmed) {
        // The room's options, then ALL of its live holds in id order:
        // concurrent exits, moves and new holds serialize instead of
        // deadlocking, and the waiter re-reads committed state (READ
        // COMMITTED + FOR UPDATE re-evaluation).
        ladderRows = (await lockLadders(tx, [row.spaceId])).holds;
        // A move/exit/delete can remove the target while the ordered query
        // waits. Do not follow it into another ladder and acquire an unordered
        // extra lock after already locking this space's survivors.
        if (!ladderRows.some((candidate) => candidate.id === row.id)) return "stale" as const;
      } else if (becomesLiveHold || inkExit !== null) {
        await lockRoomOptions(tx, row.spaceId);
      }

      // A partial edit can commit while this transition waits for its ladder.
      // Lock the target only AFTER the ordered ladder locks, then check the
      // promise the transition was based on. A rank changed by a preceding
      // exit is legitimate: preserve that current rank rather than restoring
      // our earlier observation. No ladder/history writes precede this check.
      const current = await loadAccessibleBooking(tx, actor, row.id, true);
      // What the person saw, judged again now that nothing can change it.
      if (!("ok" in current) && seen !== undefined) {
        const refused = changedSinceSeen(current, seen, holdGiven);
        if (refused !== null) return refused;
      }
      if ("ok" in current || current.kind !== row.kind || current.status !== row.status
        || current.venueId !== row.venueId || current.spaceId !== row.spaceId || current.eventId !== row.eventId
        || current.startsAt.getTime() !== row.startsAt.getTime() || current.endsAt.getTime() !== row.endsAt.getTime()) {
        return "stale" as const;
      }

      // A called-off booking put back (the admin's override) takes its room
      // as it stands now, as a new booking does (admin-venues-3).
      if (row.status !== "active" && columns.status === "active"
        && !(await lockLiveRoom(tx, current.venueId, current.spaceId))) {
        return "room_deleted" as const;
      }

      // Merged again from the row as it stands now: an edit that landed
      // meanwhile is kept, and a hold it would leave without its hygiene
      // is reported as a change rather than written.
      const hygiene = becomesLiveHold ? mergedHygiene(current) : null;
      if (hygiene !== null && holdHygieneIssues({ kind: "hold", status: "active", ...hygiene }).length > 0) {
        return "stale" as const;
      }

      if (optionAsked !== undefined && hygiene !== null) {
        const taken = await optionTaken(tx, {
          spaceId: current.spaceId,
          startsAt: current.startsAt,
          endsAt: current.endsAt,
          rank: optionAsked,
          jointFlag: hygiene.jointFlag,
          exceptId: current.id,
        });
        if (taken !== null) return taken;
      }
      const place = becomesLiveHold && optionAsked === undefined && hygiene !== null && hygiene.rank !== null
        ? await placePutBack(tx, {
          spaceId: current.spaceId,
          startsAt: current.startsAt,
          endsAt: current.endsAt,
          rank: hygiene.rank,
          jointFlag: hygiene.jointFlag,
          exceptId: current.id,
        })
        : hygiene;

      // The venue's rule for confirming, where it has one: judged now that the
      // booking is held, and before any enquiry or event is (the lock order).
      const judgement = becomesConfirmed ? await judgeConfirmation(tx, current, body.exceptionReason, HOLD_OWNER_ROLES) : null;
      if (judgement?.kind === "refused") return judgement.deny;

      // The bind: interest only made provisional or confirmed takes its event
      // now, in this transaction (its enquiry's event when it has one).
      let eventId = current.eventId;
      if (eventId === null && bookingKindNeedsEvent(columns.kind)) {
        const seed = {
          venueId: current.venueId,
          title: current.title,
          eventType: current.eventType,
          startsAt: current.startsAt,
          endsAt: current.endsAt,
          createdBy: actor.id,
        };
        const joined = current.enquiryId === null
          ? null
          : await bindBookingToEvent(tx, seed, { join: "enquiry", enquiryId: current.enquiryId });
        const bound = joined?.ok === true ? joined : await bindBookingToEvent(tx, seed, { join: "new" });
        if (!bound.ok) throw new Error("A new event could not be bound");
        eventId = bound.eventId;
      }

      // Compare-and-set on the columns the transition was derived from:
      // if another transaction moved this booking between our read and
      // this write, zero rows match and the conflict is reported honestly
      // instead of double-exiting or resurrecting the row.
      const [updated] = await tx
        .update(bookings)
        .set({
          kind: columns.kind,
          status: columns.status,
          eventId,
          // Only a hold has an option (bookings_rank_hold_only backs this at
          // the DB): confirmed, or put back to interest only, it has none. A
          // hold that ended keeps the one it had, as its record.
          rank: columns.kind !== "hold" ? null : place?.rank ?? current.rank,
          // And only a hold shares one.
          ...(columns.kind === "hold" ? {} : { jointFlag: false }),
          // The lost reason (migration 0100) is written with the loss and
          // cleared by any other move, so it only ever sits on a lost booking
          // (bookings_lost_reason_check).
          lostReason: toState === "lost" ? body.lostReason ?? null : null,
          ...(hygiene === null ? {} : {
            decisionAt: hygiene.decisionAt,
            ownerUserId: hygiene.ownerUserId,
            nextAction: hygiene.nextAction,
            nextActionDueAt: hygiene.nextActionDueAt,
            jointFlag: place?.jointFlag ?? hygiene.jointFlag,
          }),
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(bookings.id, row.id),
            eq(bookings.kind, row.kind),
            eq(bookings.status, row.status),
            isNull(bookings.deletedAt),
          ),
        )
        .returning();
      // Thrown, not returned, so an event made for it above rolls back too.
      if (updated === undefined) throw new StaleTransition();

      // Confirmed, it settles its enquiry, and its client is to be told, where
      // whoever pressed was told so first. Read before this confirmation joins
      // the booking's history: one confirmed before tells nobody twice.
      const tellBooked = becomesConfirmed && body.tellClient !== undefined ? await settleWithBooking(tx, updated, actor.id, body.tellClient) : null;

      await tx.insert(bookingStatusHistory).values({
        bookingId: row.id,
        fromState: currentState,
        toState,
        changedBy: actor.id,
        note: body.note ?? null,
      });

      // The ladder closes up behind a hold that went, and the new 1st option's
      // owner is told in the app, in THIS transaction (hold-ladder.ts); the
      // owner of a hold a confirmed booking stood over is told when it goes.
      let resequence: ResequenceResult | null = null;
      let promotionNotices: readonly PromotionNotice[] = [];
      const left = { venueId: row.venueId, spaceId: row.spaceId, actorUserId: actor.id, roles: HOLD_NOTICE_ROLES };
      if (holdExit !== null) {
        const closing = ladderAfterLeaving(ladderRows.filter((survivor) => survivor.id !== row.id), current);
        resequence = closing.resequence;
        promotionNotices = await closeLadder(tx, { ...left, exit: holdExit, holds: ladderRows, closing });
      } else if (holdConfirmed) {
        await endMarksSharedWith(tx, row.id, ladderRows);
      } else if (inkExit !== null) {
        promotionNotices = await tellFreedHolds(tx, { ...left, exit: inkExit, gone: current });
      }
      // Confirmed under a rule: whoever holds that time as well is told, and
      // what it rested on is kept, in this transaction.
      if (judgement?.kind === "may") {
        promotionNotices = await tellHoldsBeside(tx, { confirmed: updated, actorUserId: actor.id, roles: HOLD_NOTICE_ROLES });
        await keepConfirmation(tx, updated, actor.id, judgement.under, promotionNotices.length);
      }

      // The event follows its bookings: confirmed once inked, lost when its
      // last option goes, cancelled when its confirmed booking does. Last,
      // after every booking lock this transaction takes (the lock order).
      if (updated.eventId !== null) await syncEventStatus(tx, updated.eventId);

      return { updated, resequence, promotionNotices, tellBooked };
    });

    if (outcome === "stale") return await staleAsSeen(conn, actor, row.id, seen, holdGiven);
    if (outcome === "room_deleted") return ROOM_DELETED;
    if ("ok" in outcome) return outcome;
    return {
      ok: true,
      status: 200,
      booking: outcome.updated,
      changeKind: "booking.transitioned",
      resequence: outcome.resequence,
      promotionNotices: outcome.promotionNotices,
      ...(outcome.tellBooked === null ? {} : { tellBooked: outcome.tellBooked }),
    };
  } catch (error) {
    if (error instanceof StaleTransition) return staleAsSeen(conn, actor, row.id, seen, holdGiven);
    if (error instanceof TellsOtherwise) return TELLS_OTHERWISE;
    if (lockConflictOf(error) !== null) return BOOKING_STATE_CHANGED;
    const code = pgErrorCode(error);
    // The joint-first race, lost: another coordinator inked this slot
    // between our read and our write. The exclusion constraint arbitrated.
    if (code === PG_EXCLUSION_VIOLATION) return INK_SLOT_TAKEN;
    if (code === PG_CHECK_VIOLATION) return INTEGRITY_VIOLATION;
    throw error;
  }
}
