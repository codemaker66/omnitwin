import { eq } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import type { Booking, DayLeftBehind, DiaryCommand, DiaryCommandAck } from "@omnitwin/types";
import { bookings, diaryCommands } from "../db/schema.js";
import type { Database } from "../db/client.js";
import { connectionWaitRefusalIn } from "../db/connection-wait.js";
import { captureBackgroundError } from "../observability/sentry.js";
import { canManageVenue } from "../utils/query.js";
import {
  createBookingCore,
  pgErrorCode,
  PG_UNIQUE_VIOLATION,
  serializeBooking,
  transitionBookingCore,
  updateBookingCore,
  type BookingDbConn,
  type BookingMutationOk,
  type BookingMutationResult,
  DIARY_WRITE_ROLES,
  type BookingRow,
  type MutationActor,
} from "./booking-mutations.js";
import type { PromotionNotice } from "./hold-promotion.js";
import { tellLeftBehind, timesLeft, type Times } from "./moved-date.js";

// ---------------------------------------------------------------------------
// Diary command dispatch (T-537; Canon §9): "Mutations = commands validated
// in a Neon transaction (exclusion constraint = final arbiter) → commit →
// broadcast."
//
// executeDiaryCommand runs a command's mutation core and its diary_commands
// ledger row in ONE transaction — they commit or vanish together, so the
// client-minted commandId is an exactly-once identity. A resend whose id is
// already recorded aborts the fresh attempt on the ledger's primary key
// (the abort rolls back everything, including any re-executed mutation)
// and replays the recorded outcome (`replay: true`).
//
// The dispatcher itself is transport-neutral and dependency-injected; the
// /ws/diary wiring supplies the real cores + ledger I/O and broadcasts the
// returned `changed` descriptor AFTER this function resolves (commit →
// broadcast, never the other way round).
// ---------------------------------------------------------------------------

export interface RecordedCommand {
  readonly commandId: string;
  /** The venue the recorded command ran against — a commandId is a bare
   *  global PK, so replay authorization MUST re-check the actor against
   *  THIS venue, never trust the id itself (reviewer P0, T-537). */
  readonly venueId: string;
  readonly userId: string;
  readonly outcome: string;
  readonly statusCode: number;
  readonly errorCode: string | null;
  readonly bookingId: string | null;
}

/** What a recorded write was: a live-channel command, or a hold made from an
 *  enquiry, which goes by request only and is recorded the same way. */
export type RecordedKind = DiaryCommand["kind"] | "enquiry.convert";

export interface CommandRecord {
  readonly commandId: string;
  readonly venueId: string;
  readonly userId: string;
  readonly kind: RecordedKind;
  readonly bookingId: string | null;
  readonly outcome: "applied" | "rejected";
  readonly statusCode: number;
  readonly errorCode: string | null;
}

export interface DiaryChangedDescriptor {
  readonly kind: BookingMutationOk["changeKind"];
  readonly bookingId: string;
  /** The booking's venue, whose boards hear of the change: a connection is its
   *  user's own venue's, and a platform admin may change another venue's. */
  readonly venueId: string;
  /** Present when a transition made a hold 1st option: the in-app notices
   *  it wrote, for the transport to announce after commit. */
  readonly notices?: readonly PromotionNotice[];
}

export interface DiaryCommandExecution {
  readonly ack: DiaryCommandAck;
  /** Non-null when a FRESH mutation committed — the transport broadcasts
   *  this AFTER receiving the result. Replays broadcast nothing. */
  readonly changed: DiaryChangedDescriptor | null;
}

/** Every collaborator injected — the unit tests own each branch. */
export interface DiaryCommandDeps {
  runInTransaction: <T>(work: (tx: BookingDbConn) => Promise<T>) => Promise<T>;
  recordCommand: (tx: BookingDbConn, record: CommandRecord) => Promise<"recorded" | "duplicate">;
  readRecordedCommand: (db: Database, commandId: string) => Promise<RecordedCommand | null>;
  createBooking: typeof createBookingCore;
  updateBooking: typeof updateBookingCore;
  transitionBooking: typeof transitionBookingCore;
  serialize: (row: BookingRow) => Booking;
  loadBookingById: (db: Database, bookingId: string) => Promise<BookingRow | null>;
  /** What still carries the day a booking left (services/moved-date.ts); undefined where nobody is to be told. Read on
   *  the move's own transaction. Must not throw. */
  leftBehind: (conn: BookingDbConn, actor: MutationActor, bookingId: string, left: Times) => Promise<DayLeftBehind | null | undefined>;
  /** Told of a command that broke on the server. Its answer is calm, so the
   *  error handler never sees it. Must not throw. */
  reportFailure: (error: unknown, command: FailedCommand) => void;
}

/** The command that broke, by its ids: never a name, a title or a note. */
export interface FailedCommand {
  readonly commandId: string;
  readonly kind: RecordedKind;
  readonly venueId: string;
}

/** A refusal asked about again: why it was refused was said the first time,
 *  and what stands on the board may have moved on since. */
const REFUSED_BEFORE = "This was refused when it was first sent, and nothing was saved.";

/** Thrown inside the command transaction to abort a duplicate's fresh
 *  attempt — the rollback un-does any re-executed mutation. */
class DuplicateCommandSignal extends Error {
  constructor() {
    super("duplicate command");
  }
}

/** Control-flow signal: a core DENY must roll its savepoint back (a 23P01
 *  puts the sub-transaction in aborted state even though the core catches
 *  the exception in JS) so the OUTER transaction stays healthy for the
 *  ledger write. Carries the deny out of the rollback. */
class CoreDenySignal extends Error {
  constructor(readonly deny: Extract<BookingMutationResult, { ok: false }>) {
    super("core deny");
  }
}

// The third diary write set. It must equal DIARY_WRITE_ROLES in
// booking-mutations.ts: the REST surface and this command channel ink the same
// diary, so a role admitted by one and refused by the other can see a slot
// change on the live read channel and be unable to make one.
// booking.test.ts drift-guards the two against each other.
export const DIARY_COMMAND_WRITE_ROLES: ReadonlySet<string> = DIARY_WRITE_ROLES;

function rejectedAck(
  command: { readonly commandId: string },
  status: number,
  code: string,
  error: string,
): DiaryCommandAck {
  return {
    type: "diary.ack",
    commandId: command.commandId,
    outcome: "rejected",
    replay: false,
    status,
    code,
    error,
  };
}

export async function executeDiaryCommand(
  db: Database,
  actor: MutationActor,
  connectionVenueId: string,
  command: DiaryCommand,
  deps: DiaryCommandDeps,
): Promise<DiaryCommandExecution> {
  // Role gate first — the live channel admits read-facing roles that must
  // never write (mirrors the REST surface's DIARY_WRITE_ROLES).
  if (!DIARY_COMMAND_WRITE_ROLES.has(actor.role)) {
    return {
      ack: rejectedAck(command, 403, "FORBIDDEN", "Your role cannot write to the diary"),
      changed: null,
    };
  }

  // A create names its venue; the connection is venue-scoped — they must
  // agree. Update/transition resolve venue scope through the row inside
  // their cores (canManageVenue against the booking's venue).
  if (command.kind === "booking.create" && command.payload.venueId !== connectionVenueId) {
    return {
      ack: rejectedAck(
        command,
        403,
        "VENUE_SCOPE_MISMATCH",
        "This connection is scoped to another venue",
      ),
      changed: null,
    };
  }

  if (command.kind !== "booking.update") {
    return executeRecorded(db, actor, connectionVenueId, command, (inner) =>
      command.kind === "booking.create"
        ? deps.createBooking(inner, actor, command.payload)
        : deps.transitionBooking(inner, actor, command.bookingId, command.payload), deps);
  }

  const { bookingId, payload } = command;
  let leftBehind: DayLeftBehind | null | undefined;
  const execution = await executeRecorded(db, actor, connectionVenueId, command, async (inner) => {
    const result = await deps.updateBooking(inner, actor, bookingId, payload);
    const left = result.ok ? timesLeft(payload, result.stoodAt ?? null) : null;
    if (left !== null) leftBehind = await deps.leftBehind(inner, actor, bookingId, left);
    return result;
  }, deps);
  if (execution.ack.replay) {
    // Said again when the move is asked for again, as things stand now. Its record keeps no day, so this goes by what
    // the person saw, and says nothing where they did not say it.
    const now = execution.ack.outcome === "applied" ? execution.ack.booking : undefined;
    const left = now === undefined ? null : timesLeft(payload, null, { startsAt: new Date(now.startsAt), endsAt: new Date(now.endsAt) });
    leftBehind = left === null ? undefined : await deps.leftBehind(db, actor, bookingId, left);
  }
  return leftBehind === undefined || execution.ack.outcome !== "applied" ? execution : { ...execution, ack: { ...execution.ack, leftBehind } };
}

/**
 * Runs one booking write together with its record: both commit or neither
 * does, and a write whose id is already recorded is answered with what the
 * first one did, never done again. The caller has checked who may ask.
 */
export async function executeRecorded(
  db: Database,
  actor: MutationActor,
  venueId: string,
  command: { readonly commandId: string; readonly kind: RecordedKind },
  write: (conn: BookingDbConn) => Promise<BookingMutationResult>,
  deps: DiaryCommandDeps,
): Promise<DiaryCommandExecution> {
  try {
    const fresh = await deps.runInTransaction(async (tx) => {
      // The core runs in a SAVEPOINT: when the exclusion constraint fires
      // (23P01 — the ink race, arbitrated by Postgres), the sub-transaction
      // is aborted even though the core returns a calm deny. Rolling the
      // savepoint back keeps THIS transaction healthy, so the ledger can
      // still record the rejected outcome and the ack carries the true
      // code — never a generic failure.
      let result: BookingMutationResult;
      try {
        result = await tx.transaction(async (inner) => {
          const coreResult = await write(inner);
          if (!coreResult.ok) throw new CoreDenySignal(coreResult);
          return coreResult;
        });
      } catch (error) {
        if (!(error instanceof CoreDenySignal)) throw error;
        result = error.deny;
      }

      const recorded = await deps.recordCommand(tx, {
        commandId: command.commandId,
        venueId,
        userId: actor.id,
        kind: command.kind,
        bookingId: result.ok ? result.booking.id : null,
        outcome: result.ok ? "applied" : "rejected",
        statusCode: result.status,
        errorCode: result.ok ? null : result.code,
      });
      // Duplicate id: abort so the whole attempt — including any mutation
      // the core just performed — rolls back; the recorded outcome wins.
      if (recorded === "duplicate") throw new DuplicateCommandSignal();
      return result;
    });

    if (fresh.ok) {
      return {
        ack: {
          type: "diary.ack",
          commandId: command.commandId,
          outcome: "applied",
          replay: false,
          status: fresh.status,
          booking: deps.serialize(fresh.booking),
          // Fresh mutable arrays for the wire shape (the core's result is
          // deliberately readonly).
          resequence:
            fresh.resequence === null || fresh.resequence === undefined
              ? null
              : {
                  changes: [...fresh.resequence.changes],
                  promotedToFirst: [...fresh.resequence.promotedToFirst],
                },
        },
        changed: {
          kind: fresh.changeKind,
          bookingId: fresh.booking.id,
          venueId: fresh.booking.venueId,
          ...(fresh.promotionNotices !== undefined && fresh.promotionNotices.length > 0
            ? { notices: fresh.promotionNotices }
            : {}),
        },
      };
    }
    return {
      ack: {
        type: "diary.ack",
        commandId: command.commandId,
        outcome: "rejected",
        replay: false,
        status: fresh.status,
        code: fresh.code,
        error: fresh.error,
        ...(fresh.details === undefined ? {} : { details: fresh.details }),
      },
      changed: null,
    };
  } catch (error) {
    if (error instanceof DuplicateCommandSignal || pgErrorCode(error) === PG_UNIQUE_VIOLATION) {
      // Resend of a completed command: replay the recorded outcome.
      const recorded = await deps.readRecordedCommand(db, command.commandId);
      if (recorded !== null) {
        // The ledger PK is global, not venue-scoped: before replaying,
        // prove THIS actor may see the recorded command's venue, or a
        // colliding id would hand another venue's booking to a stranger
        // (reviewer P0, T-537). Same deny loadAccessibleBooking issues on
        // the fresh path; checked before any row is read at all.
        if (!canManageVenue(actor, recorded.venueId)) {
          return {
            ack: rejectedAck(command, 403, "FORBIDDEN", "Forbidden"),
            changed: null,
          };
        }
        const row =
          recorded.bookingId === null
            ? null
            : await deps.loadBookingById(db, recorded.bookingId);
        return {
          ack: {
            type: "diary.ack",
            commandId: command.commandId,
            outcome: recorded.outcome === "applied" ? "applied" : "rejected",
            replay: true,
            status: recorded.statusCode,
            ...(row === null ? {} : { booking: deps.serialize(row) }),
            ...(recorded.errorCode === null ? {} : { code: recorded.errorCode }),
            // The record keeps a refusal's code, not its sentence.
            ...(recorded.outcome === "applied" ? {} : { error: REFUSED_BEFORE }),
          },
          changed: null,
        };
      }
    }
    deps.reportFailure(error, { commandId: command.commandId, kind: command.kind, venueId });
    return {
      ack: rejectedAck(
        command,
        500,
        "COMMAND_FAILED",
        "The command could not be completed — reload the diary and try again",
      ),
      changed: null,
    };
  }
}

// --- the REST half of "one dialect, two transports" (T-538) ---------------

export interface DiaryCommandHttpReply {
  readonly status: number;
  /** Mirrors ack.replay — the route surfaces it as `Idempotency-Replay`. */
  readonly replay: boolean;
  readonly body: Record<string, unknown>;
}

/**
 * Map a command ack onto the EXACT reply shapes the keyless routes send —
 * `{ data }` (+ `resequence` for transitions, and `leftBehind` for a move
 * that was told of any) on success, the sendDeny
 * `{ error, code, details? }` shape on rejection — so a keyed request is
 * wire-identical to a keyless one for the same outcome.
 */
export function ackToHttpReply(
  kind: RecordedKind,
  ack: DiaryCommandAck,
): DiaryCommandHttpReply {
  if (ack.outcome === "applied") {
    if (ack.booking === undefined) {
      // A replayed applied outcome whose booking has since been deleted:
      // `{ data: undefined }` would breach the response contract, so the
      // truthful CURRENT state is reported instead.
      return {
        status: 404,
        replay: ack.replay,
        body: { error: "Booking not found", code: "BOOKING_NOT_FOUND" },
      };
    }
    return {
      status: ack.status,
      replay: ack.replay,
      body:
        kind === "booking.transition"
          ? { data: ack.booking, resequence: ack.resequence ?? null }
          : { data: ack.booking, ...(ack.leftBehind === undefined ? {} : { leftBehind: ack.leftBehind }) },
    };
  }
  return {
    status: ack.status,
    replay: ack.replay,
    body: {
      // Same fallbacks the web client uses when rebuilding an ApiError.
      error: ack.error ?? "The command was rejected",
      code: ack.code ?? "COMMAND_REJECTED",
      ...(ack.details === undefined ? {} : { details: ack.details }),
    },
  };
}

// --- the real (non-test) dependency wiring --------------------------------

export function realDiaryCommandDeps(db: Database, logger?: FastifyBaseLogger): DiaryCommandDeps {
  return {
    runInTransaction: (work) => db.transaction((tx) => work(tx)),
    recordCommand: async (tx, record) => {
      try {
        await tx.insert(diaryCommands).values({
          commandId: record.commandId,
          venueId: record.venueId,
          userId: record.userId,
          kind: record.kind,
          bookingId: record.bookingId,
          outcome: record.outcome,
          statusCode: record.statusCode,
          errorCode: record.errorCode,
        });
        return "recorded";
      } catch (error) {
        if (pgErrorCode(error) === PG_UNIQUE_VIOLATION) return "duplicate";
        throw error;
      }
    },
    readRecordedCommand: async (database, commandId) => {
      const [row] = await database
        .select()
        .from(diaryCommands)
        .where(eq(diaryCommands.commandId, commandId))
        .limit(1);
      if (row === undefined) return null;
      return {
        commandId: row.commandId,
        venueId: row.venueId,
        userId: row.userId,
        outcome: row.outcome,
        statusCode: row.statusCode,
        errorCode: row.errorCode,
        bookingId: row.bookingId,
      };
    },
    createBooking: createBookingCore,
    updateBooking: updateBookingCore,
    transitionBooking: transitionBookingCore,
    serialize: serializeBooking,
    // Replay re-serialization loads the row directly by id. This load is
    // NOT an access grant: executeDiaryCommand has already checked the
    // actor against the RECORDED command's venue before calling it — the
    // direct read only refreshes state for the ack (snapshot doctrine).
    loadBookingById: async (database, bookingId) => {
      const [row] = await database
        .select()
        .from(bookings)
        .where(eq(bookings.id, bookingId))
        .limit(1);
      return row ?? null;
    },
    leftBehind: (conn, actor, bookingId, left) => tellLeftBehind(conn, actor, bookingId, left, logger),
    reportFailure: (error, command) => {
      // A connection the pool refused has its own line, one for each stretch.
      if (connectionWaitRefusalIn(error) !== null) return;
      captureBackgroundError(error, { "diary.event": "diary.command_failed", "diary.command": command.kind });
      try {
        logger?.error({ event: "diary.command_failed", ...command, err: error }, "a Diary command broke and was answered as failed");
      } catch {
        // The line cannot be written; the report above has it. The answer
        // to the person waiting still goes.
      }
    },
  };
}
