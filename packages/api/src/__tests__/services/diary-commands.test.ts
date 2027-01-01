import { describe, it, expect, vi } from "vitest";
import type { FastifyBaseLogger } from "fastify";
import type { DayLeftBehind, DiaryCommand } from "@omnitwin/types";
import {
  ackToHttpReply,
  executeDiaryCommand,
  realDiaryCommandDeps,
  type DiaryCommandDeps,
} from "../../services/diary-commands.js";
import type {
  BookingDbConn,
  BookingRow,
  MutationActor,
} from "../../services/booking-mutations.js";
import type { Database } from "../../db/client.js";

// ---------------------------------------------------------------------------
// Diary command dispatch (T-537; Canon §9) — tests written FIRST.
//
// executeDiaryCommand is the transport-neutral heart of the /ws/diary
// command channel: venue/role gating, atomic ledger + mutation execution,
// and replay acks for resends. The mutation cores and the ledger I/O are
// injected so every branch is unit-testable without sockets or Postgres.
// ---------------------------------------------------------------------------

const VENUE = "00000000-0000-4000-8000-00000000aaaa";
const ACTOR: MutationActor = {
  id: "00000000-0000-4000-8000-00000000bbbb",
  role: "staff",
  venueId: VENUE,
  platformRole: "none",
};

const CREATE_COMMAND: DiaryCommand = {
  kind: "booking.create",
  commandId: "00000000-0000-4000-8000-00000000cccc",
  payload: {
    venueId: VENUE,
    spaceId: "00000000-0000-4000-8000-00000000dddd",
    kind: "internal_block",
    title: "Deep clean",
    startsAt: "2026-08-01T08:00:00.000Z",
    endsAt: "2026-08-01T10:00:00.000Z",
  },
};

// A minimal row double — the dispatcher only ever forwards it (to
// serialize/the ledger), so the two consulted columns suffice.
const BOOKING_ROW = {
  id: "00000000-0000-4000-8000-00000000eeee",
  venueId: VENUE,
} as BookingRow;

/** A fake connection whose .transaction nests like drizzle's savepoints
 *  (rethrows the callback's error after "rolling back" — i.e. doing
 *  nothing, exactly like the unit fake's absent state). */
function fakeConn(): { transaction: <T>(cb: (inner: never) => Promise<T>) => Promise<T> } {
  return { transaction: (cb) => cb(fakeConn() as never) };
}

function deps(overrides: Partial<DiaryCommandDeps> = {}): DiaryCommandDeps {
  return {
    // Typed impl for lint; `as never` because vitest's Mock wrapper cannot
    // re-expose a generic call signature (same idiom as the other fakes).
    runInTransaction: vi.fn(async <T>(work: (tx: BookingDbConn) => Promise<T>): Promise<T> => {
      return await work(fakeConn() as never);
    }) as never,
    recordCommand: vi.fn().mockResolvedValue("recorded"),
    readRecordedCommand: vi.fn().mockResolvedValue(null),
    createBooking: vi.fn().mockResolvedValue({
      ok: true,
      status: 201,
      booking: BOOKING_ROW,
      changeKind: "booking.created",
    }),
    updateBooking: vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      booking: BOOKING_ROW,
      changeKind: "booking.updated",
    }),
    transitionBooking: vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      booking: BOOKING_ROW,
      changeKind: "booking.transitioned",
      resequence: null,
    }),
    serialize: vi.fn().mockReturnValue({ id: BOOKING_ROW.id } as never),
    loadBookingById: vi.fn().mockResolvedValue(BOOKING_ROW),
    leftBehind: vi.fn().mockResolvedValue(undefined),
    reportFailure: vi.fn(),
    ...overrides,
  };
}

const DB = {} as Database;

describe("executeDiaryCommand", () => {
  it("rejects non-writing roles before touching the database", async () => {
    const d = deps();
    const result = await executeDiaryCommand(
      DB,
      { ...ACTOR, role: "hallkeeper" },
      VENUE,
      CREATE_COMMAND,
      d,
    );
    expect(result.ack.outcome).toBe("rejected");
    expect(result.ack.status).toBe(403);
    expect(result.ack.code).toBe("FORBIDDEN");
    expect(result.ack.replay).toBe(false);
    expect(d.runInTransaction).not.toHaveBeenCalled();
    expect(result.changed).toBeNull();
  });

  it("rejects a create aimed at another venue than the connection's", async () => {
    const d = deps();
    const foreign: DiaryCommand = {
      ...CREATE_COMMAND,
      payload: { ...CREATE_COMMAND.payload, venueId: "00000000-0000-4000-8000-00000000ffff" },
    };
    const result = await executeDiaryCommand(DB, ACTOR, VENUE, foreign, d);
    expect(result.ack.outcome).toBe("rejected");
    expect(result.ack.status).toBe(403);
    expect(result.ack.code).toBe("VENUE_SCOPE_MISMATCH");
    expect(d.runInTransaction).not.toHaveBeenCalled();
  });

  it("applies a create atomically: core + ledger row in ONE transaction, ack carries the booking", async () => {
    const d = deps();
    const result = await executeDiaryCommand(DB, ACTOR, VENUE, CREATE_COMMAND, d);

    expect(d.runInTransaction).toHaveBeenCalledTimes(1);
    expect(d.createBooking).toHaveBeenCalledTimes(1);
    expect(d.recordCommand).toHaveBeenCalledTimes(1);
    const recorded = (d.recordCommand as ReturnType<typeof vi.fn>).mock.calls[0]?.[1] as {
      commandId: string;
      outcome: string;
      statusCode: number;
      bookingId: string | null;
    };
    expect(recorded.commandId).toBe(CREATE_COMMAND.commandId);
    expect(recorded.outcome).toBe("applied");
    expect(recorded.statusCode).toBe(201);
    expect(recorded.bookingId).toBe(BOOKING_ROW.id);

    expect(result.ack).toMatchObject({
      type: "diary.ack",
      commandId: CREATE_COMMAND.commandId,
      outcome: "applied",
      replay: false,
      status: 201,
    });
    expect(result.ack.booking).toEqual({ id: BOOKING_ROW.id });
    expect(result.changed).toEqual({ kind: "booking.created", bookingId: BOOKING_ROW.id, venueId: VENUE });
  });

  it("records rejected outcomes too — a deny is a completed command", async () => {
    const d = deps({
      createBooking: vi.fn().mockResolvedValue({
        ok: false,
        status: 409,
        code: "INK_SLOT_TAKEN",
        error: "taken",
      }),
    });
    const result = await executeDiaryCommand(DB, ACTOR, VENUE, CREATE_COMMAND, d);
    expect(result.ack).toMatchObject({ outcome: "rejected", status: 409, code: "INK_SLOT_TAKEN" });
    const recorded = (d.recordCommand as ReturnType<typeof vi.fn>).mock.calls[0]?.[1] as {
      outcome: string;
      statusCode: number;
      errorCode: string | null;
    };
    expect(recorded.outcome).toBe("rejected");
    expect(recorded.statusCode).toBe(409);
    expect(recorded.errorCode).toBe("INK_SLOT_TAKEN");
    expect(result.changed).toBeNull();
  });

  it("a resend replays the recorded outcome instead of re-executing", async () => {
    const d = deps({
      recordCommand: vi.fn().mockResolvedValue("duplicate"),
      readRecordedCommand: vi.fn().mockResolvedValue({
        commandId: CREATE_COMMAND.commandId,
        venueId: VENUE,
        userId: ACTOR.id,
        outcome: "applied",
        statusCode: 201,
        errorCode: null,
        bookingId: BOOKING_ROW.id,
      }),
    });
    const result = await executeDiaryCommand(DB, ACTOR, VENUE, CREATE_COMMAND, d);
    expect(result.ack).toMatchObject({
      outcome: "applied",
      status: 201,
      replay: true,
      commandId: CREATE_COMMAND.commandId,
    });
    // Fresh state on replays (snapshot doctrine) — loaded, not re-created.
    expect(d.loadBookingById).toHaveBeenCalledWith(DB, BOOKING_ROW.id);
    expect(result.ack.booking).toEqual({ id: BOOKING_ROW.id });
    // The mutation must NOT have run again, and nothing new to broadcast.
    expect(d.createBooking).toHaveBeenCalledTimes(1); // first (aborted) tx attempt only
    expect(result.changed).toBeNull();
  });

  it("a refusal asked about again keeps its code, and says it was refused then and nothing was saved", async () => {
    const d = deps({
      recordCommand: vi.fn().mockResolvedValue("duplicate"),
      readRecordedCommand: vi.fn().mockResolvedValue({
        commandId: CREATE_COMMAND.commandId, venueId: VENUE, userId: ACTOR.id,
        outcome: "rejected", statusCode: 409, errorCode: "INK_SLOT_TAKEN", bookingId: null,
      }),
    });
    const result = await executeDiaryCommand(DB, ACTOR, VENUE, CREATE_COMMAND, d);
    expect(ackToHttpReply("booking.create", result.ack)).toEqual({
      status: 409,
      replay: true,
      body: { error: "This was refused when it was first sent, and nothing was saved.", code: "INK_SLOT_TAKEN" },
    });
    expect(result.changed).toBeNull();
  });

  it("refuses to replay a colliding commandId recorded for ANOTHER venue (reviewer P0)", async () => {
    // The ledger PK is global — if Venue A's staff resend an id that Venue B
    // already used, the replay must deny, never serialize B's booking.
    const d = deps({
      recordCommand: vi.fn().mockResolvedValue("duplicate"),
      readRecordedCommand: vi.fn().mockResolvedValue({
        commandId: CREATE_COMMAND.commandId,
        venueId: "00000000-0000-4000-8000-00000000f0f0",
        userId: "00000000-0000-4000-8000-00000000f1f1",
        outcome: "applied",
        statusCode: 201,
        errorCode: null,
        bookingId: BOOKING_ROW.id,
      }),
    });
    const result = await executeDiaryCommand(DB, ACTOR, VENUE, CREATE_COMMAND, d);
    expect(result.ack).toMatchObject({
      outcome: "rejected",
      status: 403,
      code: "FORBIDDEN",
      replay: false,
    });
    expect(result.ack.booking).toBeUndefined();
    // The foreign booking must never even be read, let alone serialized.
    expect(d.loadBookingById).not.toHaveBeenCalled();
    expect(d.serialize).not.toHaveBeenCalled();
    expect(result.changed).toBeNull();
  });

  it("routes update and transition commands to their cores with the bookingId", async () => {
    const d = deps();
    const update: DiaryCommand = {
      kind: "booking.update",
      commandId: "00000000-0000-4000-8000-000000000010",
      bookingId: BOOKING_ROW.id,
      payload: { title: "New title" },
    };
    const transition: DiaryCommand = {
      kind: "booking.transition",
      commandId: "00000000-0000-4000-8000-000000000011",
      bookingId: BOOKING_ROW.id,
      payload: { toState: "released" },
    };
    const u = await executeDiaryCommand(DB, ACTOR, VENUE, update, d);
    const t = await executeDiaryCommand(DB, ACTOR, VENUE, transition, d);
    expect(d.updateBooking).toHaveBeenCalledWith(expect.anything(), ACTOR, BOOKING_ROW.id, update.payload);
    expect(d.transitionBooking).toHaveBeenCalledWith(expect.anything(), ACTOR, BOOKING_ROW.id, transition.payload);
    expect(u.changed).toEqual({ kind: "booking.updated", bookingId: BOOKING_ROW.id, venueId: VENUE });
    expect(t.changed).toEqual({ kind: "booking.transitioned", bookingId: BOOKING_ROW.id, venueId: VENUE });
    expect(t.ack.resequence).toBeNull();
  });

  it("names the booking's venue for the announcement, not the connection's", async () => {
    // A platform admin's connection is their own venue's, and they may change
    // another venue's booking: that venue's boards hear of it, not theirs.
    const OTHER_VENUE = "00000000-0000-4000-8000-00000000ffff";
    const elsewhere = { ...BOOKING_ROW, venueId: OTHER_VENUE } as BookingRow;
    const d = deps({
      updateBooking: vi.fn().mockResolvedValue({ ok: true, status: 200, booking: elsewhere, changeKind: "booking.updated" }),
    });
    const update: DiaryCommand = {
      kind: "booking.update",
      commandId: "00000000-0000-4000-8000-000000000012",
      bookingId: elsewhere.id,
      payload: { title: "Fixed by support" },
    };
    const result = await executeDiaryCommand(DB, { ...ACTOR, role: "admin", platformRole: "admin" }, VENUE, update, d);
    expect(result.changed).toEqual({ kind: "booking.updated", bookingId: elsewhere.id, venueId: OTHER_VENUE });
  });

  it("an unexpected throw becomes a calm rejected ack, never an unhandled rejection, and is reported once", async () => {
    const lost = new Error("connection lost");
    const d = deps({
      runInTransaction: vi.fn().mockRejectedValue(lost),
    });
    const result = await executeDiaryCommand(DB, ACTOR, VENUE, CREATE_COMMAND, d);
    expect(result.ack).toMatchObject({
      outcome: "rejected",
      status: 500,
      code: "COMMAND_FAILED",
      replay: false,
    });
    expect(result.changed).toBeNull();
    // The answer is calm, so nothing else would ever tell of it.
    expect(d.reportFailure).toHaveBeenCalledExactlyOnceWith(lost,
      { commandId: CREATE_COMMAND.commandId, kind: "booking.create", venueId: VENUE });
  });

  // Whoever is waiting is answered after the failure is told of, so telling of
  // it may break nothing.
  it("answers all the same when the failure cannot be written to the log", () => {
    const quiet = vi.fn();
    const log = {
      level: "silent", info: quiet, warn: quiet, debug: quiet, trace: quiet, fatal: quiet, silent: quiet, child: () => log,
      error: vi.fn(() => { throw new Error("TEST ONLY: the log is full"); }),
    } as FastifyBaseLogger;
    const { reportFailure } = realDiaryCommandDeps(DB, log);
    expect(() => {
      reportFailure(new Error("connection lost"), { commandId: CREATE_COMMAND.commandId, kind: "booking.create", venueId: VENUE });
    }).not.toThrow();
    expect(log.error).toHaveBeenCalledTimes(1);
  });

  it("reports neither a refusal nor a command asked for again: both were answered", async () => {
    const refused = deps({
      createBooking: vi.fn().mockResolvedValue({ ok: false, status: 409, code: "INK_SLOT_TAKEN", error: "Taken" }),
    });
    await executeDiaryCommand(DB, ACTOR, VENUE, CREATE_COMMAND, refused);
    const again = deps({
      recordCommand: vi.fn().mockResolvedValue("duplicate"),
      readRecordedCommand: vi.fn().mockResolvedValue({
        commandId: CREATE_COMMAND.commandId, venueId: VENUE, userId: ACTOR.id, outcome: "applied", statusCode: 201, errorCode: null, bookingId: BOOKING_ROW.id,
      }),
    });
    expect((await executeDiaryCommand(DB, ACTOR, VENUE, CREATE_COMMAND, again)).ack.replay).toBe(true);
    expect(refused.reportFailure).not.toHaveBeenCalled();
    expect(again.reportFailure).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// What a move left behind (T-948): the answer to a saved move carries what
// still names the day the booking left. It is read on the move's own
// transaction, for the person who made it, and again when it is asked again.
// ---------------------------------------------------------------------------

describe("the answer to a move says what still carries the old day", () => {
  const WAS = { startsAt: new Date("2027-03-13T14:00:00.000Z"), endsAt: new Date("2027-03-13T23:00:00.000Z") };
  const NOW = "2027-03-12T14:00:00.000Z", NOW_TO = "2027-03-12T23:00:00.000Z";
  const LEFT: DayLeftBehind = {
    held: { from: "2027-03-12", to: "2027-03-12" }, eventDays: [{ from: "2027-03-12", to: "2027-03-12" }], enquiries: [], proposals: [], showing: [],
    deals: [{ id: "00000000-0000-4000-8000-00000000d0d0", title: "A spring wedding", day: "2027-03-13", mayBring: true }],
  };
  const move = (payload: Extract<DiaryCommand, { kind: "booking.update" }>["payload"]): DiaryCommand => ({
    kind: "booking.update", commandId: "00000000-0000-4000-8000-00000000cc01", bookingId: BOOKING_ROW.id, payload,
  });
  const moved = (over: Partial<DiaryCommandDeps> = {}): DiaryCommandDeps => deps({
    updateBooking: vi.fn().mockResolvedValue({ ok: true, status: 200, booking: BOOKING_ROW, changeKind: "booking.updated", stoodAt: WAS }),
    // The booking as it stands after the move, with its times: a second asking goes by them.
    serialize: vi.fn().mockReturnValue({ id: BOOKING_ROW.id, startsAt: NOW, endsAt: NOW_TO }),
    leftBehind: vi.fn().mockResolvedValue(LEFT), ...over,
  });
  const replayed = (payload: Parameters<typeof move>[0]) => {
    const d = moved({
      recordCommand: vi.fn().mockResolvedValue("duplicate"),
      readRecordedCommand: vi.fn().mockResolvedValue({
        commandId: move(payload).commandId, venueId: VENUE, userId: ACTOR.id, outcome: "applied", statusCode: 200, errorCode: null, bookingId: BOOKING_ROW.id,
      }),
    });
    return { d, answer: executeDiaryCommand(DB, ACTOR, VENUE, move(payload), d) };
  };

  /** The connection the move was written on. */
  const itsOwn = (d: DiaryCommandDeps): unknown => (d.updateBooking as ReturnType<typeof vi.fn>).mock.calls[0]?.[0];

  it("reads it on the move's own connection, from where the booking stood, for whoever moved it", async () => {
    const d = moved();
    const { ack, changed } = await executeDiaryCommand(DB, ACTOR, VENUE, move({ startsAt: NOW, endsAt: NOW_TO }), d);
    expect(d.leftBehind).toHaveBeenCalledExactlyOnceWith(itsOwn(d), ACTOR, BOOKING_ROW.id, WAS);
    expect((d.leftBehind as ReturnType<typeof vi.fn>).mock.calls[0]?.[0]).not.toBe(DB);
    expect(ack).toMatchObject({ outcome: "applied", leftBehind: LEFT });
    expect(ackToHttpReply("booking.update", ack)).toEqual({ status: 200, replay: false, body: { data: ack.booking, leftBehind: LEFT } });
    // What every other screen hears of it names nothing.
    expect(JSON.stringify(changed)).not.toContain("spring");
  });

  it("goes by what the person saw, where they said it, on the first asking and on the next", async () => {
    const seen = { startsAt: "2027-03-20T14:00:00.000Z", endsAt: "2027-03-21T23:00:00.000Z" };
    const stood = { startsAt: new Date(seen.startsAt), endsAt: new Date(seen.endsAt) };
    const d = moved();
    await executeDiaryCommand(DB, ACTOR, VENUE, move({ startsAt: NOW, endsAt: NOW_TO, seen }), d);
    expect(d.leftBehind).toHaveBeenCalledExactlyOnceWith(itsOwn(d), ACTOR, BOOKING_ROW.id, stood);
    // The second asking did nothing, so what it would have said goes with it: what stands now is read afresh.
    const again = replayed({ startsAt: NOW, endsAt: NOW_TO, seen });
    expect((await again.answer).ack).toMatchObject({ replay: true, leftBehind: LEFT });
    expect(again.d.leftBehind).toHaveBeenLastCalledWith(DB, ACTOR, BOOKING_ROW.id, stood);
  });

  it("takes the end that a longer or a shorter booking left, and the start it kept from the row", async () => {
    const d = moved();
    await executeDiaryCommand(DB, ACTOR, VENUE, move({ endsAt: NOW_TO }), d);
    expect(d.leftBehind).toHaveBeenCalledExactlyOnceWith(itsOwn(d), ACTOR, BOOKING_ROW.id, WAS);
    const seen = { endsAt: "2027-03-14T23:00:00.000Z" };
    const e = moved();
    await executeDiaryCommand(DB, ACTOR, VENUE, move({ endsAt: NOW_TO, seen }), e);
    expect(e.leftBehind).toHaveBeenCalledExactlyOnceWith(itsOwn(e), ACTOR, BOOKING_ROW.id, { startsAt: WAS.startsAt, endsAt: new Date(seen.endsAt) });
    // Asked again, the row from before is not there to be read. The booking as it stands says the start, which was not to be changed.
    const again = replayed({ endsAt: NOW_TO, seen });
    await again.answer;
    expect(again.d.leftBehind).toHaveBeenLastCalledWith(DB, ACTOR, BOOKING_ROW.id, { startsAt: new Date(NOW), endsAt: new Date(seen.endsAt) });
  });

  it("says nothing on a second asking that does not say what it saw, and of a change that names no time", async () => {
    for (const payload of [{ startsAt: NOW }, { startsAt: NOW, endsAt: NOW_TO, seen: { startsAt: WAS.startsAt.toISOString() } }]) {
      const again = replayed(payload);
      expect((await again.answer).ack).not.toHaveProperty("leftBehind");
      expect(again.d.leftBehind).not.toHaveBeenCalledWith(DB, expect.anything(), expect.anything(), expect.anything());
    }
    const d = moved();
    const { ack } = await executeDiaryCommand(DB, ACTOR, VENUE, move({ title: "Grant and Reid" }), d);
    expect(ack).not.toHaveProperty("leftBehind");
    expect(d.leftBehind).not.toHaveBeenCalled();
  });

  it("tells nothing left apart from nothing told", async () => {
    const none = await executeDiaryCommand(DB, ACTOR, VENUE, move({ startsAt: NOW }), moved({ leftBehind: vi.fn().mockResolvedValue(null) }));
    expect(ackToHttpReply("booking.update", none.ack).body).toEqual({ data: none.ack.booking, leftBehind: null });
    const untold = await executeDiaryCommand(DB, ACTOR, VENUE, move({ startsAt: NOW }), moved({ leftBehind: vi.fn().mockResolvedValue(undefined) }));
    expect(ackToHttpReply("booking.update", untold.ack).body).toEqual({ data: untold.ack.booking });
  });

  it("reads nothing for a move that was refused", async () => {
    const d = moved({ updateBooking: vi.fn().mockResolvedValue({ ok: false, status: 409, code: "BOOKING_CHANGED", error: "It has been changed" }) });
    const { ack } = await executeDiaryCommand(DB, ACTOR, VENUE, move({ startsAt: NOW, seen: { startsAt: WAS.startsAt.toISOString() } }), d);
    expect(ack.outcome).toBe("rejected");
    expect(ack).not.toHaveProperty("leftBehind");
    expect(d.leftBehind).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// ackToHttpReply (T-538) — the REST half of "one dialect, two transports".
// A keyed REST request runs THROUGH executeDiaryCommand; this pure mapper
// turns the ack back into today's exact HTTP reply shapes, so the keyed
// and keyless paths are wire-identical for the same outcome.
// ---------------------------------------------------------------------------

const SERIALIZED = { id: BOOKING_ROW.id, venueId: VENUE } as never;

function appliedAck(overrides: Record<string, unknown> = {}): never {
  return {
    type: "diary.ack",
    commandId: CREATE_COMMAND.commandId,
    outcome: "applied",
    replay: false,
    status: 201,
    booking: SERIALIZED,
    ...overrides,
  } as never;
}

describe("ackToHttpReply", () => {
  it("maps an applied create to 201 { data } with no resequence key", () => {
    const reply = ackToHttpReply("booking.create", appliedAck());
    expect(reply.status).toBe(201);
    expect(reply.replay).toBe(false);
    expect(reply.body).toEqual({ data: SERIALIZED });
    expect("resequence" in reply.body).toBe(false);
  });

  it("maps an applied update to 200 { data }", () => {
    const reply = ackToHttpReply("booking.update", appliedAck({ status: 200 }));
    expect(reply.status).toBe(200);
    expect(reply.body).toEqual({ data: SERIALIZED });
  });

  it("a transition reply always carries resequence — the arrays when present, null otherwise", () => {
    const resequence = {
      changes: [{ id: BOOKING_ROW.id, fromRank: 2, toRank: 1 }],
      promotedToFirst: [BOOKING_ROW.id],
    };
    const withPing = ackToHttpReply(
      "booking.transition",
      appliedAck({ status: 200, resequence }),
    );
    expect(withPing.body["resequence"]).toEqual(resequence);
    const withoutPing = ackToHttpReply(
      "booking.transition",
      appliedAck({ status: 200, resequence: null }),
    );
    expect(withoutPing.body["resequence"]).toBeNull();
    const absentPing = ackToHttpReply("booking.transition", appliedAck({ status: 200 }));
    expect(absentPing.body["resequence"]).toBeNull();
  });

  it("carries the replay flag through for the Idempotency-Replay header", () => {
    const reply = ackToHttpReply("booking.create", appliedAck({ replay: true }));
    expect(reply.replay).toBe(true);
  });

  it("an applied replay whose booking has since vanished maps to an honest 404", () => {
    // The recorded outcome says applied, but the row was deleted after —
    // replaying { data: undefined } would breach the response contract;
    // the truthful CURRENT state is not-found.
    const reply = ackToHttpReply("booking.create", appliedAck({ replay: true, booking: undefined }));
    expect(reply.status).toBe(404);
    expect(reply.replay).toBe(true);
    expect(reply.body).toEqual({ error: "Booking not found", code: "BOOKING_NOT_FOUND" });
  });

  it("maps a rejected ack to the sendDeny wire shape, details included only when present", () => {
    const denied = ackToHttpReply("booking.create", {
      type: "diary.ack",
      commandId: CREATE_COMMAND.commandId,
      outcome: "rejected",
      replay: false,
      status: 409,
      code: "INK_SLOT_TAKEN",
      error: "taken",
    } as never);
    expect(denied.status).toBe(409);
    expect(denied.body).toEqual({ error: "taken", code: "INK_SLOT_TAKEN" });

    const withDetails = ackToHttpReply("booking.update", {
      type: "diary.ack",
      commandId: CREATE_COMMAND.commandId,
      outcome: "rejected",
      replay: false,
      status: 400,
      code: "VALIDATION_ERROR",
      error: "Validation failed",
      details: [{ path: ["endsAt"] }],
    } as never);
    expect(withDetails.body["details"]).toEqual([{ path: ["endsAt"] }]);
  });

  it("falls back to the client's own rebuild vocabulary when a rejected ack omits code/error", () => {
    const reply = ackToHttpReply("booking.create", {
      type: "diary.ack",
      commandId: CREATE_COMMAND.commandId,
      outcome: "rejected",
      replay: true,
      status: 403,
    } as never);
    expect(reply.body).toEqual({
      error: "The command was rejected",
      code: "COMMAND_REJECTED",
    });
    expect(reply.replay).toBe(true);
  });
});
