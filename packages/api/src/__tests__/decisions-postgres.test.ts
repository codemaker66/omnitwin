import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import Fastify, { type FastifyInstance } from "fastify";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { DecisionSchema, DecisionWithHistorySchema, type Decision } from "@omnitwin/types";
import { ConnectionWaitRefusal } from "../db/connection-wait.js";
import * as schema from "../db/schema.js";
import { calendarRoutes } from "../routes/calendar.js";
import { decisionRoutes } from "../routes/decisions.js";
import { updateBookingCore, transitionBookingCore, type MutationActor } from "../services/booking-mutations.js";
import { decideDecision, listDecisions, prepareBookingTimeMove, readDecision, withdrawDecision } from "../services/decisions.js";
import { defaultEventPhaseRows, insertBoundBookings } from "../services/event-binding.js";

// ---------------------------------------------------------------------------
// Goal 09 M1 (with M2's booking time move) on migrated PostgreSQL: the hard
// cases the goal names. Scope (one approval never implies another class's, and
// never another venue's), a stale approval returns the revised decision and
// executes nothing, duplicate execution moves the booking once, a partial
// failure changes nothing and is kept in the history, a withdrawn decision
// cannot be decided, a booking gone from the Diary fails cleanly, and the
// database keeps decided decisions final and the history append-only.
//
// And the release review's cases (27 October 2026): a decision with more in
// its way than it can list stays readable; the phases the Diary moves with a
// booking are the ones the decision moves, and a change to them makes it
// stale; a gap that shrinks and the same event's other day are consequences;
// a closure and an unready hold block the move; "keep" always declines; an
// answer names the decision it is for; nothing kept names a person.
//
// Never loads .env or DATABASE_URL: the explicit disposable platform database only.
// ---------------------------------------------------------------------------

// What a decision reports beside its answer, recorded instead of sent.
const reported = vi.hoisted(() => vi.fn<(error: unknown, tags: Readonly<Record<string, string>>) => void>());
vi.mock("../observability/sentry.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../observability/sentry.js")>(),
  captureBackgroundError: reported,
}));

process.env["NODE_ENV"] = "test";
const target = process.env["VENVIEWER_PLATFORM_TEST_DATABASE_URL"];
if (target !== undefined) {
  const parsed = new URL(target);
  if (parsed.protocol !== "postgresql:" || parsed.hostname !== "127.0.0.1" || parsed.port !== "55477"
    || parsed.pathname !== "/venviewer_platform_test" || parsed.search || parsed.hash) {
    throw new Error("Decision tests require the explicit disposable platform database");
  }
}

const NOW = new Date("2030-03-01T09:00:00.000Z");
const at = (hours: number, day = 10, minutes = 0): Date => new Date(Date.UTC(2030, 2, day, hours, minutes));

describe.skipIf(target === undefined)("prepared decisions on migrated PostgreSQL (goal 09 M1)", () => {
  let pool: Pool;
  let db: ReturnType<typeof drizzle<typeof schema>>;
  let app: FastifyInstance;

  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    pool = new Pool({ connectionString: target, application_name: `decisions_${randomUUID()}`, max: 8,
      options: "-c statement_timeout=20000 -c lock_timeout=15000" });
    expect((await pool.query<{ name: string }>("SELECT current_database() AS name")).rows[0]?.name).toBe("venviewer_platform_test");
    await migrate(drizzle(pool), { migrationsFolder: resolve(import.meta.dirname, "../../drizzle") });
    db = drizzle(pool, { schema });
    app = Fastify();
    await app.register(decisionRoutes, { db, prefix: "/decisions" });
    // The Diary's own read, to compare a decision with what the Diary shows.
    await app.register(calendarRoutes, { db, prefix: "/calendar" });
    await app.ready();
  }, 300_000);

  afterAll(async () => {
    await app?.close();
    await pool?.end();
  });

  interface Venue {
    readonly venueId: string;
    readonly spaceId: string;
    readonly staff: MutationActor;
    readonly admin: MutationActor;
    readonly sales: MutationActor;
    readonly hallkeeper: MutationActor;
  }

  async function venue(timezone?: string): Promise<Venue> {
    const venueId = randomUUID();
    const spaceId = randomUUID();
    await db.insert(schema.venues).values({ id: venueId, name: "TEST ONLY decisions", slug: `decisions-${venueId}`, address: "Disposable fixture",
      ...(timezone === undefined ? {} : { timezone }) });
    await db.insert(schema.spaces).values({ id: spaceId, venueId, name: "Grand Hall", slug: "grand-hall", widthM: "21", lengthM: "10.5", heightM: "7",
      floorPlanOutline: [{ x: 0, y: 0 }, { x: 21, y: 0 }, { x: 21, y: 10.5 }, { x: 0, y: 10.5 }] });
    const person = async (role: string): Promise<MutationActor> => {
      const id = randomUUID();
      await db.insert(schema.users).values({ id, venueId, name: `Fixture ${role}`, email: `${id}@decisions.invalid`, role });
      return { id, venueId, role, platformRole: "none" };
    };
    return { venueId, spaceId, staff: await person("staff"), admin: await person("admin"), sales: await person("sales"), hallkeeper: await person("hallkeeper") };
  }

  async function entry(v: Venue, kind: "ink" | "hold" | "internal_block", title: string, startsAt: Date, endsAt: Date, eventId?: string): Promise<{ id: string; eventId: string | null }> {
    const [row] = await insertBoundBookings(db, [{
      id: randomUUID(), venueId: v.venueId, spaceId: v.spaceId, kind, title, createdBy: v.admin.id, startsAt, endsAt,
      ...(eventId === undefined ? {} : { eventId }),
    }]);
    if (row === undefined) throw new Error("fixture booking not written");
    return { id: row.id, eventId: row.eventId };
  }

  async function ink(v: Venue, title: string, startsAt: Date, endsAt: Date): Promise<string> {
    return (await entry(v, "ink", title, startsAt, endsAt)).id;
  }

  async function phase(eventId: string, spaceId: string, startsAt: Date, durationMinutes: number): Promise<string> {
    const [template] = defaultEventPhaseRows(eventId, "wedding");
    if (template === undefined) throw new Error("No phase template");
    const [row] = await db.insert(schema.eventPhases).values({
      ...template, templateKey: null, name: "Set-up", spaceId, startsAt, durationMinutes, sortOrder: 100,
    }).returning({ id: schema.eventPhases.id });
    if (row === undefined) throw new Error("Phase not written");
    return row.id;
  }

  async function turnaround(v: Venue, minutes: number, eventType: string | null = null): Promise<void> {
    await db.insert(schema.turnaroundRules).values({ venueId: v.venueId, spaceId: v.spaceId, name: eventType === null ? "Room turnaround" : `${eventType} turnaround`, minutes, eventType });
  }

  async function typed(v: Venue, title: string, startsAt: Date, endsAt: Date, eventType: string): Promise<string> {
    const [row] = await insertBoundBookings(db, [{
      id: randomUUID(), venueId: v.venueId, spaceId: v.spaceId, kind: "ink", title, eventType, createdBy: v.admin.id, startsAt, endsAt,
    }]);
    if (row === undefined) throw new Error("fixture booking not written");
    return row.id;
  }

  async function booking(id: string) {
    const [row] = await db.select().from(schema.bookings).where(eq(schema.bookings.id, id));
    if (row === undefined) throw new Error("missing booking");
    return row;
  }

  async function prepared(v: Venue, bookingId: string, startsAt: Date, endsAt: Date, by: MutationActor = v.staff): Promise<Decision> {
    const result = await prepareBookingTimeMove(db, by, { bookingId, startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString(), reason: "The client asked for a later start" }, NOW);
    if (!result.ok) throw new Error(`not prepared: ${result.code}`);
    return result.value;
  }

  const choose = (decision: Decision, optionId: string): { optionId: string; decisionDigest: string } => ({ optionId, decisionDigest: decision.digest });

  async function history(v: Venue, decisionId: string): Promise<readonly string[]> {
    const read = await readDecision(db, v.staff, decisionId);
    if (!read.ok) throw new Error(read.code);
    return read.value.history.map((event) => event.kind);
  }

  async function commands(bookingId: string): Promise<number> {
    return Number((await pool.query<{ n: string }>("SELECT count(*)::text AS n FROM diary_commands WHERE booking_id = $1", [bookingId])).rows[0]?.n);
  }

  async function kept(decisionId: string): Promise<string> {
    const [row] = (await pool.query<{ kept: string }>("SELECT body::text || coalesce(receipt::text, '') AS kept FROM decisions WHERE id = $1", [decisionId])).rows;
    return row?.kept ?? "";
  }

  const move = (decision: Decision) => decision.options.find((option) => option.id === "move");

  it("prepares a move from what the Diary holds: options, a recommendation with reasons, and what is not worked out", async () => {
    const v = await venue();
    const id = await ink(v, "Crawford wedding", at(14), at(18));
    const decision = await prepared(v, id, at(15), at(19));
    expect(DecisionSchema.parse(decision)).toMatchObject({
      actionClass: "booking_time_move", status: "prepared", subject: { kind: "booking", id }, subjectTitle: "Crawford wedding",
      recommendedOptionId: "move", approverRoles: ["staff", "admin"], receipt: null, supersedes: null,
      requested: { startsAt: at(15).toISOString(), endsAt: at(19).toISOString() }, reason: "The client asked for a later start",
    });
    expect(decision.intendedOutcome).toMatch(/^Move the booking to /u);
    expect(move(decision)).toMatchObject({ executable: true, recommended: true, consequences: [] });
    expect(move(decision)?.mutations).toEqual([expect.objectContaining({ kind: "booking.update", bookingId: id, startsAt: at(15).toISOString(), endsAt: at(19).toISOString() })]);
    expect(decision.options.find((option) => option.id === "keep")).toMatchObject({ executable: true, recommended: false, mutations: [] });
    expect(decision.missingFacts[0]).toContain("staff rota, catering and equipment is not worked out yet");
    expect(await history(v, decision.id)).toEqual(["prepared"]);
    // Preparing changes nothing, and what is kept names no one.
    expect((await booking(id)).startsAt.toISOString()).toBe(at(14).toISOString());
    expect(await kept(decision.id)).not.toMatch(/Crawford|client asked/u);
  });

  it("explains the no-fit: a confirmed booking in the way makes the move not executable, and keeping it is recommended", async () => {
    const v = await venue();
    const id = await ink(v, "Merchants' dinner", at(10), at(12));
    await ink(v, "Spring gala", at(14), at(18));
    const decision = await prepared(v, id, at(15), at(17));
    expect(move(decision)).toMatchObject({ executable: false, recommended: false, mutations: [] });
    expect(move(decision)?.consequences).toEqual([expect.objectContaining({ kind: "ink_double_book", severity: "blocking" })]);
    expect(move(decision)?.reasons[0]).toMatch(/^It cannot move there: Another confirmed booking has the room then \(/u);
    expect(decision.recommendedOptionId).toBe("keep");
    expect(await kept(decision.id)).not.toMatch(/Spring gala|Merchants/u);
    const refused = await decideDecision(db, v.staff, decision.id, choose(decision, "move"), NOW);
    expect(refused).toMatchObject({ ok: false, status: 409, code: "OPTION_NOT_EXECUTABLE" });
    expect((await booking(id)).startsAt.toISOString()).toBe(at(10).toISOString());
  });

  it("executes on approval through the Diary's own command, with its receipt and history, and moves the booking once", async () => {
    const v = await venue();
    const id = await ink(v, "Crawford wedding", at(14), at(18));
    const decision = await prepared(v, id, at(15), at(19));
    // Two approvals at once: one executes, the other is answered with its receipt.
    const [first, second] = await Promise.all([
      decideDecision(db, v.staff, decision.id, choose(decision, "move"), NOW),
      decideDecision(db, v.admin, decision.id, choose(decision, "move"), NOW),
    ]);
    const results = [first, second];
    expect(results.filter((result) => result.ok && result.replay !== true)).toHaveLength(1);
    expect(results.filter((result) => result.ok && result.replay === true)).toHaveLength(1);
    const executed = results.find((result) => result.ok && result.replay !== true);
    if (executed === undefined || !executed.ok) throw new Error("no execution");
    expect(executed.value).toMatchObject({ status: "executed", receipt: { optionId: "move", outcome: "executed", refusal: null } });
    expect(executed.value.receipt?.commandIds).toEqual([decision.options[0]?.mutations[0]?.commandId]);
    const moved = await booking(id);
    expect([moved.startsAt.toISOString(), moved.endsAt.toISOString()]).toEqual([at(15).toISOString(), at(19).toISOString()]);
    // One Diary command, in the Diary's own ledger.
    expect(await commands(id)).toBe(1);
    expect(await history(v, decision.id)).toEqual(["prepared", "executed"]);
    // Another choice after it was decided is refused, and changes nothing.
    expect(await decideDecision(db, v.staff, decision.id, choose(decision, "keep"), NOW))
      .toMatchObject({ ok: false, status: 409, code: "DECISION_CLOSED" });
  });

  it("closes the ladder of a hold an approval moves, and tells the hold that is now 1st", async () => {
    const v = await venue();
    const hygiene = { ownerUserId: v.sales.id, decisionAt: new Date("2030-02-20T09:00:00.000Z"), nextAction: "Call the client", nextActionDueAt: new Date("2030-02-20T09:00:00.000Z") };
    const [first, second] = await insertBoundBookings(db, ["Fraser wedding", "MacLeod wedding"].map((title, index) => ({
      id: randomUUID(), venueId: v.venueId, spaceId: v.spaceId, kind: "hold" as const, title, rank: index + 1, createdBy: v.admin.id, startsAt: at(12), endsAt: at(15), ...hygiene,
    })));
    if (first === undefined || second === undefined) throw new Error("fixture holds not written");
    const decision = await prepared(v, first.id, at(12, 11), at(15, 11));
    const decided = await decideDecision(db, v.admin, decision.id, { optionId: "move", decisionDigest: decision.digest }, NOW);
    expect(decided).toMatchObject({ ok: true, value: { status: "executed" }, promotionNotices: [{ bookingId: second.id, recipientUserIds: [v.sales.id] }] });
    expect(await booking(second.id)).toMatchObject({ rank: 1 });
  });

  it("lets an approval and a release of two holds in one room cross", async () => {
    const v = await venue();
    const hygiene = { ownerUserId: v.sales.id, decisionAt: new Date("2030-02-20T09:00:00.000Z"), nextAction: "Call the client", nextActionDueAt: new Date("2030-02-20T09:00:00.000Z") };
    const [first, second] = await insertBoundBookings(db, ["Fraser wedding", "MacLeod wedding"].map((title, index) => ({
      id: randomUUID(), venueId: v.venueId, spaceId: v.spaceId, kind: "hold" as const, title, rank: index + 1, createdBy: v.admin.id, startsAt: at(12), endsAt: at(15), ...hygiene,
    })));
    if (first === undefined || second === undefined) throw new Error("fixture holds not written");
    const decision = await prepared(v, second.id, at(12, 11), at(15, 11));
    const waiting = async (): Promise<number> => Number((await pool.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM pg_stat_activity WHERE application_name = current_setting('application_name') AND wait_event_type = 'Lock'",
    )).rows[0]?.count);
    // The approval asks while the room's options are held; it must not have
    // locked its booking by then, or the release that waits for that booking
    // with the options in hand would wait for ever.
    const blocker = await pool.connect();
    let both: readonly Promise<unknown>[] = [];
    try {
      await blocker.query("BEGIN");
      await blocker.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`hold-options:${v.spaceId}`]);
      const releasing = transitionBookingCore(db, v.staff, first.id, { toState: "released" });
      await expect.poll(waiting, { timeout: 5000 }).toBe(1);
      const deciding = decideDecision(db, v.admin, decision.id, { optionId: "move", decisionDigest: decision.digest }, NOW);
      both = [releasing, deciding];
      await expect.poll(waiting, { timeout: 5000 }).toBe(2);
    } finally {
      await blocker.query("ROLLBACK");
      blocker.release();
    }
    // The release renumbered the hold the decision was read on, so the
    // approval is handed the decision as it stands now; nobody deadlocks.
    expect(await Promise.all(both)).toMatchObject([{ ok: true }, { ok: false, code: "DECISION_STALE" }]);
  });

  it("never executes a stale approval: it returns the revised decision, which can then be decided", async () => {
    const v = await venue();
    const id = await ink(v, "Crawford wedding", at(14), at(18));
    const decision = await prepared(v, id, at(15), at(19));
    // A colleague edits the booking after the decision was prepared.
    const edited = await updateBookingCore(db, v.staff, id, { notes: "Florist arrives at noon" });
    expect(edited.ok).toBe(true);
    const stale = await decideDecision(db, v.admin, decision.id, choose(decision, "move"), NOW);
    expect(stale).toMatchObject({ ok: false, status: 409, code: "DECISION_STALE" });
    if (stale.ok) throw new Error("expected stale");
    const revised = DecisionSchema.parse((stale.details as { revised: unknown }).revised);
    expect(revised).toMatchObject({ status: "prepared", supersedes: decision.id, requested: decision.requested, reason: decision.reason });
    expect((await booking(id)).startsAt.toISOString()).toBe(at(14).toISOString());
    expect(await commands(id)).toBe(0);
    const old = await readDecision(db, v.staff, decision.id);
    if (!old.ok) throw new Error(old.code);
    expect(old.value.decision).toMatchObject({ status: "superseded", supersededBy: revised.id, receipt: null });
    expect(old.value.history.map((event) => event.kind)).toEqual(["prepared", "stale"]);
    // The revised decision executes.
    const done = await decideDecision(db, v.admin, revised.id, choose(revised, "move"), NOW);
    expect(done).toMatchObject({ ok: true, value: { status: "executed" } });
    expect((await booking(id)).startsAt.toISOString()).toBe(at(15).toISOString());
  });

  it("finds a decision stale when a neighbour changed its consequences, and when it has expired", async () => {
    const v = await venue();
    const id = await ink(v, "Crawford wedding", at(10), at(12));
    const decision = await prepared(v, id, at(15), at(17));
    // A confirmed booking now holds the new time: the move's consequences changed.
    await ink(v, "Spring gala", at(16), at(20));
    const stale = await decideDecision(db, v.admin, decision.id, choose(decision, "move"), NOW);
    expect(stale).toMatchObject({ ok: false, code: "DECISION_STALE" });
    if (stale.ok) throw new Error("expected stale");
    const revised = DecisionSchema.parse((stale.details as { revised: unknown }).revised);
    expect(move(revised)).toMatchObject({ executable: false });
    expect(revised.recommendedOptionId).toBe("keep");

    const later = await prepared(v, id, at(8), at(9));
    const expired = await decideDecision(db, v.admin, later.id, choose(later, "move"), new Date(Date.parse(later.expiresAt) + 1));
    expect(expired).toMatchObject({ ok: false, code: "DECISION_STALE" });
    expect((await booking(id)).startsAt.toISOString()).toBe(at(10).toISOString());
  });

  it("holds approval to its class and its venue: one approval never implies another", async () => {
    const v = await venue();
    const other = await venue();
    const id = await ink(v, "Crawford wedding", at(14), at(18));
    const decision = await prepared(v, id, at(15), at(19), v.sales);
    // Sales may ask and read, not approve a time; nor may the hallkeeper.
    expect(await decideDecision(db, v.sales, decision.id, choose(decision, "move"), NOW)).toMatchObject({ ok: false, status: 403, code: "NOT_AN_APPROVER" });
    expect(await decideDecision(db, v.hallkeeper, decision.id, choose(decision, "move"), NOW)).toMatchObject({ ok: false, status: 403, code: "NOT_AN_APPROVER" });
    // Another venue's staff and admin do not find it.
    expect(await decideDecision(db, other.admin, decision.id, choose(decision, "move"), NOW)).toMatchObject({ ok: false, status: 404 });
    expect(await readDecision(db, other.staff, decision.id)).toMatchObject({ ok: false, status: 404 });
    // A guest-count change: a staff member does not approve it, and its admin
    // cannot have it carried out as a booking move.
    const { intendedOutcome, requested, basis, options, recommendedOptionId, missingFacts, assumptions, question, urgency } = decision;
    const [guestCount] = await db.insert(schema.decisions).values({
      venueId: v.venueId, actionClass: "guest_count_change", subjectKind: "booking", subjectId: id,
      body: { intendedOutcome, requested, basis, options, recommendedOptionId, missingFacts, assumptions, question, urgency, approverRoles: ["admin"] },
      preparedBy: v.staff.id, preparedAt: NOW, expiresAt: new Date(NOW.getTime() + 3_600_000),
    }).returning();
    if (guestCount === undefined) throw new Error("fixture decision not written");
    const read = await readDecision(db, v.admin, guestCount.id);
    if (!read.ok) throw new Error(read.code);
    expect(await decideDecision(db, v.staff, guestCount.id, choose(read.value.decision, "move"), NOW)).toMatchObject({ ok: false, status: 403, code: "NOT_AN_APPROVER" });
    expect(await decideDecision(db, v.admin, guestCount.id, choose(read.value.decision, "move"), NOW)).toMatchObject({ ok: false, status: 409, code: "NOT_CARRIED_OUT_YET" });
    expect((await booking(id)).startsAt.toISOString()).toBe(at(14).toISOString());
  });

  it("changes nothing when the step fails part-way, keeps the failure in the history, and executes when tried again", async () => {
    const v = await venue();
    const id = await ink(v, "Crawford wedding", at(14), at(18));
    const decision = await prepared(v, id, at(15), at(19));
    await expect(decideDecision(db, v.admin, decision.id, choose(decision, "move"), NOW, {
      afterMutation: () => Promise.reject(new Error("the receipt write is lost")),
    })).rejects.toThrow("the receipt write is lost");
    expect((await booking(id)).startsAt.toISOString()).toBe(at(14).toISOString());
    expect(await commands(id)).toBe(0);
    expect(await history(v, decision.id)).toEqual(["prepared", "execution_error"]);
    const read = await readDecision(db, v.staff, decision.id);
    expect(read).toMatchObject({ ok: true, value: { decision: { status: "prepared" } } });
    // Recovery: the same decision, decided again, executes once.
    expect(await decideDecision(db, v.admin, decision.id, choose(decision, "move"), NOW)).toMatchObject({ ok: true, value: { status: "executed" } });
    expect(await commands(id)).toBe(1);
  });

  /**
   * A failed step whose history then cannot be written either: from the step's failure on, the database refuses
   * every read and write with `failure`. What arrives is the step's own error, and nothing changed.
   */
  async function failedStepWhoseHistoryFails(failure: Error): Promise<void> {
    const v = await venue();
    const id = await ink(v, "Crawford wedding", at(14), at(18));
    const decision = await prepared(v, id, at(15), at(19));
    const failing = { now: false };
    const flaky = new Proxy(db, {
      get(target, prop, receiver) {
        if (failing.now && (prop === "select" || prop === "insert")) {
          return () => { throw failure; };
        }
        const value: unknown = Reflect.get(target, prop, receiver);
        return typeof value === "function" ? (...args: unknown[]): unknown => Reflect.apply(value, target, args) : value;
      },
    });
    reported.mockClear();
    await expect(decideDecision(flaky, v.admin, decision.id, choose(decision, "move"), NOW, {
      afterMutation: () => {
        failing.now = true;
        return Promise.reject(new Error("the receipt write is lost"));
      },
    })).rejects.toThrow("the receipt write is lost");
    expect((await booking(id)).startsAt.toISOString()).toBe(at(14).toISOString());
    expect(await commands(id)).toBe(0);
    expect(await history(v, decision.id)).toEqual(["prepared"]);
  }

  it("keeps the step's own error when its history cannot be written either, and reports that history's failure once", async () => {
    const failure = new Error("the history table is out of reach");
    await failedStepWhoseHistoryFails(failure);
    expect(reported.mock.calls.map(([error, tags]) => [error, tags["decision.event"]])).toEqual([[failure, "decision.history_write_failed"]]);
  });

  it("keeps the step's own error when its history finds no connection either, and reports nothing for the refusal", async () => {
    await failedStepWhoseHistoryFails(new ConnectionWaitRefusal("DB_POOL_FULL", 10_000));
    expect(reported).not.toHaveBeenCalled();
  });

  it("records a decline, a withdrawal, and a booking that left the Diary, each changing nothing, and answers a retry as the first time", async () => {
    const v = await venue();
    const id = await ink(v, "Crawford wedding", at(14), at(18));
    const keep = await prepared(v, id, at(15), at(19));
    expect(await decideDecision(db, v.staff, keep.id, choose(keep, "keep"), NOW))
      .toMatchObject({ ok: true, value: { status: "declined", receipt: { optionId: "keep", outcome: "declined", commandIds: [] } } });

    const withdrawn = await prepared(v, id, at(16), at(20), v.sales);
    expect(await withdrawDecision(db, v.hallkeeper, withdrawn.id, NOW)).toMatchObject({ ok: false, status: 403 });
    expect(await withdrawDecision(db, v.sales, withdrawn.id, NOW)).toMatchObject({ ok: true, value: { status: "withdrawn" } });
    expect(await decideDecision(db, v.admin, withdrawn.id, choose(withdrawn, "move"), NOW))
      .toMatchObject({ ok: false, status: 409, code: "DECISION_CLOSED" });

    const gone = await prepared(v, id, at(9), at(13));
    const cancelled = await transitionBookingCore(db, v.admin, id, { toState: "cancelled" });
    expect(cancelled.ok).toBe(true);
    const failed = await decideDecision(db, v.admin, gone.id, choose(gone, "move"), NOW);
    expect(failed).toMatchObject({ ok: false, status: 409, code: "BOOKING_NOT_ACTIVE" });
    expect(failed.replay).toBeUndefined();
    // The same choice made again is answered as the first time was, marked as a replay.
    expect(await decideDecision(db, v.admin, gone.id, choose(gone, "move"), NOW))
      .toMatchObject({ ok: false, status: 409, code: "BOOKING_NOT_ACTIVE", replay: true });
    const read = await readDecision(db, v.staff, gone.id);
    // A cancelled booking is still in the Diary's records: its title is still read.
    expect(read).toMatchObject({ ok: true, value: { decision: { status: "failed", subjectTitle: "Crawford wedding", receipt: { outcome: "failed", refusal: { code: "BOOKING_NOT_ACTIVE" } } } } });
    expect((await booking(id)).startsAt.toISOString()).toBe(at(14).toISOString());
  });

  it("keeps a decided decision final and its history append-only, and lets its reason be erased and nothing else", async () => {
    const v = await venue();
    const id = await ink(v, "Crawford wedding", at(14), at(18));
    const decision = await prepared(v, id, at(15), at(19));
    await expect(pool.query("UPDATE decisions SET body = '{}'::jsonb WHERE id = $1", [decision.id])).rejects.toThrow(/never changes/u);
    expect(await decideDecision(db, v.staff, decision.id, choose(decision, "keep"), NOW)).toMatchObject({ ok: true });
    await expect(pool.query("UPDATE decisions SET status = 'prepared', receipt = NULL, decided_at = NULL WHERE id = $1", [decision.id]))
      .rejects.toThrow(/final/u);
    await expect(pool.query("DELETE FROM decisions WHERE id = $1", [decision.id])).rejects.toThrow(/kept/u);
    await expect(pool.query("UPDATE decision_events SET kind = 'executed' WHERE decision_id = $1", [decision.id])).rejects.toThrow(/append-only/u);
    await expect(pool.query("DELETE FROM decision_events WHERE decision_id = $1", [decision.id])).rejects.toThrow(/append-only/u);
    // The reason, free text that can name a person, is erased on request, even once decided.
    await expect(pool.query("UPDATE decisions SET reason = 'Another reason' WHERE id = $1", [decision.id])).rejects.toThrow(/only ever erased/u);
    await expect(pool.query("UPDATE decisions SET reason = NULL, expires_at = expires_at + interval '1 day' WHERE id = $1", [decision.id]))
      .rejects.toThrow(/only ever erased/u);
    await pool.query("UPDATE decisions SET reason = NULL WHERE id = $1", [decision.id]);
    expect(await readDecision(db, v.staff, decision.id)).toMatchObject({ ok: true, value: { decision: { reason: null, status: "declined" } } });
    // Second review: a bulk erasure meets rows already erased, which change nothing and pass.
    await prepared(v, id, at(16), at(20));
    await pool.query("UPDATE decisions SET reason = NULL WHERE venue_id = $1", [v.venueId]);
    await pool.query("UPDATE decisions SET reason = NULL WHERE venue_id = $1", [v.venueId]);
  });

  it("keeps a decision with more in its way than it can list readable, with the rest counted", async () => {
    const v = await venue();
    // Thirty-one confirmed bookings, one a day, each with a long title.
    const longTitle = "Annual dinner of the Incorporation ".repeat(5).trim();
    const days = Array.from({ length: 31 }, (_, index) => index + 1);
    await insertBoundBookings(db, days.map((day) => ({
      id: randomUUID(), venueId: v.venueId, spaceId: v.spaceId, kind: "ink" as const, title: longTitle, createdBy: v.admin.id,
      startsAt: at(12, day), endsAt: at(13, day),
    })));
    const id = await ink(v, "Crawford wedding", new Date(Date.UTC(2030, 3, 5, 10)), new Date(Date.UTC(2030, 3, 5, 11)));
    // A late supper the evening before, with no rule for the gap after it.
    await ink(v, "Late supper", at(20, 0), at(22, 0));
    // A move a month long, an honest slip of the date: everything is in its way.
    const decision = await prepared(v, id, at(0, 1), at(23, 31), v.hallkeeper);
    const consequences = move(decision)?.consequences ?? [];
    expect(consequences).toHaveLength(30);
    // The rest are counted, and what was not checked is still said.
    expect(consequences.at(-2)).toMatchObject({ kind: "more", severity: "blocking" });
    expect(consequences.at(-1)).toMatchObject({ kind: "not_checked" });
    expect(decision.missingFacts).toContain("No turnaround rule covers every booking next to it, so some gaps are not checked.");
    expect(move(decision)?.executable).toBe(false);
    expect(await kept(decision.id)).not.toContain("Incorporation");
    // The venue's list and the decision still read, and it can be taken back.
    const list = await listDecisions(db, v.staff, { limit: 50 });
    expect(list.ok && list.value.map((entry) => entry.id)).toContain(decision.id);
    expect(await withdrawDecision(db, v.hallkeeper, decision.id, NOW)).toMatchObject({ ok: true, value: { status: "withdrawn" } });
  });

  it("moves the event phases the Diary moves with the booking, finds what they meet, and the Diary agrees", async () => {
    const v = await venue();
    await turnaround(v, 60);
    await ink(v, "Breakfast meeting", at(8), at(10));
    const wedding = await entry(v, "ink", "Crawford wedding", at(14), at(18));
    if (wedding.eventId === null) throw new Error("the wedding has no event");
    // Its set-up runs before the booking itself, as set-up does.
    const setUp = await phase(wedding.eventId, v.spaceId, at(12), 120);
    const decision = await prepared(v, wedding.id, at(12), at(16));
    // Two hours earlier, the set-up starts at 10:00, as breakfast clears.
    expect(move(decision)?.consequences).toEqual([expect.objectContaining({ kind: "insufficient_turnaround", severity: "warning" })]);
    expect(move(decision)?.consequences[0]?.summary).toMatch(/^Only 0 minutes next to the room's use .*the turnaround guideline is 60 minutes\.$/u);
    expect(decision).toMatchObject({ recommendedOptionId: "keep", question: "Is the shorter turnaround workable for the team?" });
    expect(decision.assumptions).toContain("1 of its event's timed phases move with it, as the Diary moves them.");
    // The approver accepts the shortfall; the Diary moves the set-up where the decision said.
    expect(await decideDecision(db, v.staff, decision.id, choose(decision, "move"), NOW)).toMatchObject({ ok: true, value: { status: "executed" } });
    const [moved] = await db.select({ startsAt: schema.eventPhases.startsAt }).from(schema.eventPhases).where(eq(schema.eventPhases.id, setUp));
    expect(moved?.startsAt?.toISOString()).toBe(at(10).toISOString());
  });

  it("is stale when a phase that moves with the booking was added after it was prepared", async () => {
    const v = await venue();
    const wedding = await entry(v, "ink", "Crawford wedding", at(14), at(18));
    if (wedding.eventId === null) throw new Error("the wedding has no event");
    const decision = await prepared(v, wedding.id, at(15), at(19));
    await phase(wedding.eventId, v.spaceId, at(12), 120);
    expect(await decideDecision(db, v.admin, decision.id, choose(decision, "move"), NOW)).toMatchObject({ ok: false, code: "DECISION_STALE" });
    expect((await booking(wedding.id)).startsAt.toISOString()).toBe(at(14).toISOString());
  });

  it("prepares and carries out an earlier start as the Diary does: the Setup opens with it, keeping its end, and nothing else moves", async () => {
    const v = await venue();
    const wedding = await entry(v, "ink", "Crawford wedding", at(14), at(18));
    if (wedding.eventId === null) throw new Error("the wedding has no event");
    const [template] = defaultEventPhaseRows(wedding.eventId, "wedding");
    if (template === undefined) throw new Error("No phase template");
    const [setup, speeches] = await db.insert(schema.eventPhases).values([
      { ...template, templateKey: null, name: "Setup", spaceId: v.spaceId, startsAt: at(14), durationMinutes: 120, sortOrder: 100 },
      { ...template, templateKey: null, name: "Speeches", spaceId: v.spaceId, startsAt: at(16), durationMinutes: 30, sortOrder: 101 },
    ]).returning({ id: schema.eventPhases.id });
    if (setup === undefined || speeches === undefined) throw new Error("Phases not written");
    // Two hours more set-up: the hire starts at 12:00 and still ends at 18:00.
    const decision = await prepared(v, wedding.id, at(12), at(18));
    expect(decision.assumptions).toContain("1 of its event's timed phases move with it, as the Diary moves them.");
    expect(await decideDecision(db, v.staff, decision.id, choose(decision, "move"), NOW)).toMatchObject({ ok: true, value: { status: "executed" } });
    const rows = await db.select({ id: schema.eventPhases.id, startsAt: schema.eventPhases.startsAt, durationMinutes: schema.eventPhases.durationMinutes })
      .from(schema.eventPhases).where(eq(schema.eventPhases.eventId, wedding.eventId));
    const placed = (id: string) => rows.filter((row) => row.id === id).map((row) => [row.startsAt?.toISOString(), row.durationMinutes]);
    expect([placed(setup.id), placed(speeches.id)]).toEqual([[[at(12).toISOString(), 240]], [[at(16).toISOString(), 30]]]);
  });

  it("lists a turnaround that gets worse, and one against the same event's other day", async () => {
    const v = await venue();
    await turnaround(v, 60);
    // Fifty minutes before the next booking today: short already.
    const lunch = await ink(v, "Lunch", at(10), at(12, 10, 10));
    await ink(v, "Afternoon tea", at(13), at(15));
    const worse = await prepared(v, lunch, at(10, 10, 30), at(12, 10, 55));
    expect(move(worse)?.consequences).toEqual([expect.objectContaining({ kind: "insufficient_turnaround", summary: expect.stringMatching(/^Only 5 minutes .*, down from 50; /u) })]);
    expect(worse.recommendedOptionId).toBe("keep");
    // Second review: a move that makes a short turnaround longer is what the move is for, not a shortfall.
    const better = await venue();
    await turnaround(better, 60);
    const late = await ink(better, "Lunch", at(10), at(12, 10, 55));
    await ink(better, "Afternoon tea", at(13), at(15));
    const longer = await prepared(better, late, at(10), at(12, 10, 10));
    expect(move(longer)?.consequences).toEqual([]);
    expect(longer).toMatchObject({ recommendedOptionId: "move", question: null });

    // A two-day conference, one event; day one moved half an hour after breakfast.
    const other = await venue();
    await turnaround(other, 60);
    await ink(other, "Breakfast meeting", at(7, 20), at(8, 20));
    const dayOne = await entry(other, "ink", "Conference day 1", at(9, 20), at(17, 20));
    if (dayOne.eventId === null) throw new Error("the conference has no event");
    await entry(other, "ink", "Conference day 2", at(9, 21), at(17, 21), dayOne.eventId);
    const sibling = await prepared(other, dayOne.id, at(8, 20, 30), at(16, 20, 30));
    expect(move(sibling)?.consequences).toEqual([expect.objectContaining({ kind: "insufficient_turnaround", summary: expect.stringMatching(/^Only 30 minutes /u) })]);
  });

  it("warns of a room closure, which the Diary allows and the approver decides, and blocks a hold the Diary would not move", async () => {
    const v = await venue();
    await entry(v, "internal_block", "Closed: ceiling repairs", at(15), at(17));
    const id = await ink(v, "Crawford wedding", at(10), at(12));
    const closed = await prepared(v, id, at(15), at(16));
    expect(move(closed)).toMatchObject({ executable: true, recommended: false, consequences: [expect.objectContaining({ kind: "room_closed", severity: "warning" })] });
    expect(await kept(closed.id)).not.toContain("ceiling");

    // A hold without its decision date, owner and next action.
    const hold = await entry(v, "hold", "Provisional wedding", at(9, 12), at(12, 12));
    const unready = await prepared(v, hold.id, at(10, 12), at(13, 12));
    expect(move(unready)).toMatchObject({ executable: false });
    expect(move(unready)?.consequences).toContainEqual(expect.objectContaining({ kind: "hold_not_ready", severity: "blocking" }));
  });

  it("declines on 'keep' whatever changed, refuses an answer naming another decision, and answers the same move asked twice with the one prepared", async () => {
    const v = await venue();
    const id = await ink(v, "Crawford wedding", at(14), at(18));
    const decision = await prepared(v, id, at(15), at(19));
    // The same person, the same reason, the Diary as it was: the one standing.
    const again = await prepareBookingTimeMove(db, v.staff, { bookingId: id, startsAt: at(15).toISOString(), endsAt: at(19).toISOString(), reason: "The client asked for a later start" }, NOW);
    expect(again).toMatchObject({ ok: true, status: 200, replay: true, value: { id: decision.id } });
    // Someone else asking is their own request, with their own reason.
    const theirs = await prepareBookingTimeMove(db, v.sales, { bookingId: id, startsAt: at(15).toISOString(), endsAt: at(19).toISOString(), reason: "The band asked" }, NOW);
    expect(theirs).toMatchObject({ ok: true, status: 201, value: { reason: "The band asked", preparedBy: v.sales.id } });
    expect(theirs.ok && theirs.value.id).not.toBe(decision.id);
    const other = await prepared(v, id, at(16), at(20));
    // The answer names the decision shown: the other decision's digest is refused.
    expect(await decideDecision(db, v.admin, other.id, choose(decision, "move"), NOW)).toMatchObject({ ok: false, status: 409, code: "DECISION_MISMATCH" });
    // The booking changes; keeping it still declines, with nothing to revise.
    expect((await updateBookingCore(db, v.staff, id, { notes: "Florist arrives at noon" })).ok).toBe(true);
    expect(await decideDecision(db, v.admin, decision.id, choose(decision, "keep"), NOW)).toMatchObject({ ok: true, value: { status: "declined" } });
    expect(await history(v, decision.id)).toEqual(["prepared", "declined"]);
  });

  it("prepares the same move afresh once the Diary has changed, rather than answering with the old one", async () => {
    const v = await venue();
    const id = await ink(v, "Crawford wedding", at(10), at(12));
    const first = await prepared(v, id, at(15), at(17));
    expect(move(first)?.consequences).toEqual([]);
    await ink(v, "Spring gala", at(16), at(20));
    const again = await prepared(v, id, at(15), at(17));
    expect(again.id).not.toBe(first.id);
    expect(move(again)).toMatchObject({ executable: false, consequences: [expect.objectContaining({ kind: "ink_double_book" })] });
  });

  it("keeps a revision the asker's, says nothing is left when the Diary already moved it, and answers a stale decision's retry as the first time", async () => {
    const v = await venue();
    const id = await ink(v, "Crawford wedding", at(14), at(18));
    const asked = await prepared(v, id, at(15), at(19), v.sales);
    expect((await updateBookingCore(db, v.staff, id, { notes: "Florist arrives at noon" })).ok).toBe(true);
    const stale = await decideDecision(db, v.admin, asked.id, choose(asked, "move"), NOW);
    if (stale.ok) throw new Error("expected stale");
    const revised = DecisionSchema.parse((stale.details as { revised: unknown }).revised);
    // The revision is still the asker's: theirs to withdraw, in their words, and the approver is in its history.
    expect(revised).toMatchObject({ preparedBy: v.sales.id, reason: asked.reason });
    const read = await readDecision(db, v.sales, revised.id);
    // Third review: the step is the approver's, taken for the asker.
    expect(read.ok && read.value.history[0]).toMatchObject({ kind: "prepared", actorUserId: v.admin.id, detail: { askedBy: v.sales.id, supersedes: asked.id } });
    // Deciding the stale one again is answered as the first time, with the revision as it stands.
    const retry = await decideDecision(db, v.admin, asked.id, choose(asked, "move"), NOW);
    expect(retry).toMatchObject({ ok: false, status: 409, code: "DECISION_STALE", replay: true, details: { revised: { id: revised.id } } });
    // Someone moves it in the Diary to exactly the asked times: nothing is left to decide.
    expect((await updateBookingCore(db, v.staff, id, { startsAt: at(15).toISOString(), endsAt: at(19).toISOString() })).ok).toBe(true);
    const done = await decideDecision(db, v.admin, revised.id, choose(revised, "move"), NOW);
    expect(done).toMatchObject({ ok: false, status: 409, code: "NO_CHANGE" });
    expect(await commands(id)).toBe(0);
    expect(await withdrawDecision(db, v.sales, revised.id, NOW)).toMatchObject({ ok: false, code: "DECISION_CLOSED" });
  });

  it("carries a phase of no length a day before, and is not made stale by bookings the move does not meet", async () => {
    const v = await venue();
    const wedding = await entry(v, "ink", "Crawford wedding", at(14), at(18));
    if (wedding.eventId === null) throw new Error("the wedding has no event");
    // A delivery noted at a moment, exactly a day before.
    await phase(wedding.eventId, v.spaceId, at(14, 9), 0);
    // The evening's reception follows it, and no rule covers the gap.
    await ink(v, "Evening reception", at(20), at(22));
    const decision = await prepared(v, wedding.id, at(15), at(19));
    expect(decision.assumptions).toContain("1 of its event's timed phases move with it, as the Diary moves them.");
    expect(move(decision)?.consequences).toEqual([expect.objectContaining({ kind: "not_checked" })]);
    // Third review: a pair of bookings after the reception is not next to the move, and changes nothing about it.
    await ink(v, "Breakfast", at(7, 11), at(8, 11));
    await ink(v, "Brunch", at(10, 11), at(11, 11));
    expect(await decideDecision(db, v.staff, decision.id, choose(decision, "move"), NOW)).toMatchObject({ ok: true, value: { status: "executed" } });
  });

  it("reads the turnaround before a set-up the move carries a full day earlier", async () => {
    // Third review follow-up: the Diary was read only a day before the move,
    // so a lunch ending as the carried set-up began was not seen.
    const v = await venue();
    await turnaround(v, 60);
    await ink(v, "Lunch", at(11, 9), at(13, 9));
    const wedding = await entry(v, "ink", "Crawford wedding", at(14), at(18));
    if (wedding.eventId === null) throw new Error("the wedding has no event");
    await phase(wedding.eventId, v.spaceId, at(14, 9), 60);
    const earlier = await prepared(v, wedding.id, at(13), at(17));
    expect(move(earlier)?.consequences).toEqual([expect.objectContaining({ kind: "insufficient_turnaround", summary: expect.stringMatching(/^Only 0 minutes /u) })]);
  });

  it("weighs the move's own block only, so the rest of its event never hides a gap", async () => {
    // Final review: the engine merges an event's entries in a room into one
    // block, so a rehearsal the move leaves behind stretched the wedding over
    // breakfast, and the 10 minutes between them went unseen.
    const v = await venue();
    await turnaround(v, 60);
    await ink(v, "Breakfast", at(11), at(12, 10, 50));
    const wedding = await entry(v, "ink", "Crawford wedding", at(14), at(18));
    if (wedding.eventId === null) throw new Error("the wedding has no event");
    await phase(wedding.eventId, v.spaceId, at(20, 8), 60);
    const earlier = await prepared(v, wedding.id, at(13), at(17));
    expect(move(earlier)?.consequences).toEqual([expect.objectContaining({ kind: "insufficient_turnaround", summary: expect.stringMatching(/^Only 10 minutes /u) })]);
    expect(earlier.recommendedOptionId).toBe("keep");

    // A clear-down the Diary leaves at the old date, three days before the new one.
    const w = await venue();
    await turnaround(w, 60);
    await ink(w, "Breakfast", at(11, 13), at(13, 13, 50));
    const later = await entry(w, "ink", "Crawford wedding", at(14), at(18));
    if (later.eventId === null) throw new Error("the wedding has no event");
    await phase(later.eventId, w.spaceId, at(18), 60);
    const moved = await prepared(w, later.id, at(14, 13), at(18, 13));
    expect(move(moved)?.consequences).toEqual([expect.objectContaining({ kind: "insufficient_turnaround", summary: expect.stringMatching(/^Only 10 minutes /u) })]);

    // A conference's first day; its second moved to just after breakfast. Its own first day needs no turnaround.
    const c = await venue();
    await turnaround(c, 60);
    const dayOne = await entry(c, "ink", "Conference day 1", at(9, 20), at(17, 20));
    if (dayOne.eventId === null) throw new Error("the conference has no event");
    const dayTwo = await entry(c, "ink", "Conference day 2", at(10, 21), at(17, 21), dayOne.eventId);
    await ink(c, "Breakfast meeting", at(7, 21), at(8, 21, 50));
    const early = await prepared(c, dayTwo.id, at(9, 21), at(17, 21));
    expect(move(early)?.consequences).toEqual([expect.objectContaining({ kind: "insufficient_turnaround", summary: expect.stringMatching(/^Only 10 minutes /u) })]);
    const evening = await prepared(c, dayTwo.id, at(17, 20, 30), at(23, 20));
    expect(move(evening)?.consequences).toEqual([]);
  });

  it("compares the moved booking's turnaround with its own, not with the day's other booking it touched", async () => {
    // Final review, second check: a reception touching its ceremony was one
    // block before the move and apart after it, so the ceremony's 30 minutes
    // were reported again and the reception's new 40 went unseen.
    const v = await venue();
    await turnaround(v, 60);
    await ink(v, "Early meeting", at(7), at(8, 10, 30));
    const ceremony = await entry(v, "ink", "Crawford ceremony", at(9), at(12));
    if (ceremony.eventId === null) throw new Error("the ceremony has no event");
    const reception = await entry(v, "ink", "Crawford reception", at(12), at(17), ceremony.eventId);
    await ink(v, "Breakfast", at(8, 11), at(9, 11, 20));
    const nextDay = await prepared(v, reception.id, at(10, 11), at(15, 11));
    expect(move(nextDay)?.consequences).toEqual([expect.objectContaining({ kind: "insufficient_turnaround", summary: expect.stringMatching(/^Only 40 minutes /u) })]);

    // A phase the move lands on, wholly inside it, never ends the moved booking early.
    const w = await venue();
    await turnaround(w, 60);
    const wedding = await entry(w, "ink", "Crawford wedding", at(14), at(18));
    if (wedding.eventId === null) throw new Error("the wedding has no event");
    await phase(wedding.eventId, w.spaceId, at(15, 13), 30);
    await ink(w, "Late supper", at(18, 13, 10), at(20, 13));
    const onto = await prepared(w, wedding.id, at(14, 13), at(18, 13));
    expect(move(onto)?.consequences).toEqual([expect.objectContaining({ kind: "insufficient_turnaround", summary: expect.stringMatching(/^Only 10 minutes /u) })]);
  });

  it("is made stale by a gap next to the move that no rule covers, and never by one elsewhere", async () => {
    // A booking pencilled next to where the wedding is going, with no rule for the gap: the approver did not see it.
    const v = await venue();
    const id = await ink(v, "Crawford wedding", at(14), at(18));
    const decision = await prepared(v, id, at(15), at(19));
    expect(move(decision)?.consequences).toEqual([]);
    await ink(v, "Breakfast", at(7, 11), at(8, 11));
    const stale = await decideDecision(db, v.staff, decision.id, choose(decision, "move"), NOW);
    if (stale.ok) throw new Error("expected stale");
    expect(stale.code).toBe("DECISION_STALE");
    expect(move(DecisionSchema.parse((stale.details as { revised: unknown }).revised))?.consequences).toEqual([expect.objectContaining({ kind: "not_checked" })]);

    // Rules for weddings only: a meeting the next morning pairs with the evening's wedding, not with this one.
    const w = await venue();
    await turnaround(w, 60, "wedding");
    const afternoon = await typed(w, "Crawford wedding", at(12), at(16), "wedding");
    await typed(w, "Lee wedding", at(20), at(23), "wedding");
    const later = await prepared(w, afternoon, at(13), at(17));
    expect(move(later)?.consequences).toEqual([]);
    await ink(w, "Board meeting", at(8, 11), at(9, 11));
    expect(await decideDecision(db, w.staff, later.id, choose(later, "move"), NOW)).toMatchObject({ ok: true, value: { status: "executed" } });
  });

  it("finds a turnaround made worse when the booking moves to the other side of its neighbour, and none when it leaves from between two", async () => {
    // A meeting after a wedding moves to before it: the wedding's own guideline now applies.
    const v = await venue();
    await turnaround(v, 60);
    await turnaround(v, 120, "wedding");
    await typed(v, "Crawford wedding", at(10), at(12), "wedding");
    const meeting = await ink(v, "Board meeting", at(12, 10, 30), at(14));
    const before = await prepared(v, meeting, at(7), at(9, 10, 20));
    expect(move(before)?.consequences).toEqual([expect.objectContaining({ kind: "insufficient_turnaround", severity: "warning" })]);
    expect(move(before)?.consequences[0]?.summary).toMatch(/^Only 40 minutes next to the room's use .*; the turnaround guideline is 120 minutes\.$/u);
    expect(before.recommendedOptionId).toBe("keep");

    // Out from between two bookings: the gap it leaves is longer than either it had.
    const w = await venue();
    await turnaround(w, 60);
    await ink(w, "Lunch", at(10), at(12));
    const squeezed = await ink(w, "Press call", at(12, 10, 10), at(12, 10, 50));
    await ink(w, "Afternoon tea", at(12, 10, 59), at(15));
    const out = await prepared(w, squeezed, at(12, 11), at(13, 11));
    expect(move(out)?.consequences).toEqual([]);
    expect(out).toMatchObject({ recommendedOptionId: "move", question: null });
  });

  it("warns of a closure only where the move puts the booking in more of it", async () => {
    const v = await venue();
    await entry(v, "internal_block", "Closed: ceiling repairs", at(15), at(17));
    const id = await ink(v, "Crawford wedding", at(14), at(16));
    // An hour in the closure now; half an hour after the move.
    const less = await prepared(v, id, at(13), at(15, 10, 30));
    expect(move(less)?.consequences).toEqual([]);
    // Two hours in it after the move.
    const more = await prepared(v, id, at(15), at(17));
    expect(move(more)?.consequences).toEqual([expect.objectContaining({ kind: "room_closed", severity: "warning" })]);
  });

  it("carries an ended event's phases with its room block, and weighs them no more than the Diary does", async () => {
    const v = await venue();
    await turnaround(v, 60);
    const wedding = await entry(v, "ink", "Crawford wedding", at(14, 8), at(18, 8));
    if (wedding.eventId === null) throw new Error("the wedding has no event");
    const block = await entry(v, "internal_block", "Held for the Crawford party", at(10), at(12), wedding.eventId);
    await phase(wedding.eventId, v.spaceId, at(9), 60);
    // The event is called off; the block it held stays in the Diary.
    await pool.query("UPDATE events SET status = 'cancelled' WHERE id = $1", [wedding.eventId]);
    await ink(v, "Breakfast meeting", at(7), at(8, 10, 30));
    // Half an hour earlier, its phase would leave no gap after breakfast; the Diary does not weigh a cancelled event's phases.
    const decision = await prepared(v, block.id, at(9, 10, 30), at(11, 10, 30));
    expect(decision.assumptions).toContain("1 of its event's timed phases move with it, as the Diary moves them.");
    expect(move(decision)?.consequences).toEqual([]);
  });

  it("answers a superseded decision's retry with the decision the revisions came to, and as a replay only for the same choice", async () => {
    const v = await venue();
    const id = await ink(v, "Crawford wedding", at(14), at(18));
    const first = await prepared(v, id, at(15), at(19));
    expect((await updateBookingCore(db, v.staff, id, { notes: "Florist arrives at noon" })).ok).toBe(true);
    const once = await decideDecision(db, v.admin, first.id, choose(first, "move"), NOW);
    if (once.ok) throw new Error("expected stale");
    const second = DecisionSchema.parse((once.details as { revised: unknown }).revised);
    expect((await updateBookingCore(db, v.staff, id, { notes: "Florist arrives at one" })).ok).toBe(true);
    const twice = await decideDecision(db, v.admin, second.id, choose(second, "move"), NOW);
    if (twice.ok) throw new Error("expected stale");
    const third = DecisionSchema.parse((twice.details as { revised: unknown }).revised);
    expect(await decideDecision(db, v.admin, first.id, choose(first, "move"), NOW))
      .toMatchObject({ ok: false, code: "DECISION_STALE", replay: true, details: { revised: { id: third.id, status: "prepared" } } });
    const other = await decideDecision(db, v.admin, first.id, choose(first, "keep"), NOW);
    expect(other).toMatchObject({ ok: false, code: "DECISION_STALE", details: { revised: { id: third.id } } });
    expect(other.replay).toBeUndefined();
  });

  it("prepares the same move again when its urgency has changed", async () => {
    const v = await venue();
    const id = await ink(v, "Crawford wedding", at(10, 3), at(12, 3));
    const ask = (now: Date) => prepareBookingTimeMove(db, v.staff, { bookingId: id, startsAt: at(11, 3).toISOString(), endsAt: at(13, 3).toISOString(), reason: "Later" }, now);
    const first = await ask(NOW);
    const later = await ask(new Date(NOW.getTime() + 2 * 3_600_000));
    if (!first.ok || !later.ok) throw new Error("not prepared");
    expect(first.value.urgency).toBe("soon");
    expect(later).toMatchObject({ status: 201, value: { urgency: "now" } });
    expect(later.value.id).not.toBe(first.value.id);
  });

  it("prepares a move for a booking the Diary holds in the year 9999, and finds what is at the new time", async () => {
    const v = await venue();
    const far = await ink(v, "Far future", new Date("9999-12-31T10:00:00.000Z"), new Date("9999-12-31T12:00:00.000Z"));
    const decision = await prepared(v, far, at(15), at(19));
    expect(move(decision)?.executable).toBe(true);
    // Third review: the booking was left out of its own window, so nothing at the new time was weighed against it.
    await ink(v, "Spring gala", at(16), at(20));
    const onto = await prepared(v, far, at(15), at(19));
    expect(move(onto)).toMatchObject({ executable: false, consequences: [expect.objectContaining({ kind: "ink_double_book" })] });
    const hold = await entry(v, "hold", "Far hold", new Date("9999-12-31T10:00:00.000Z"), new Date("9999-12-31T12:00:00.000Z"));
    const over = await prepared(v, hold.id, at(15), at(19));
    expect(move(over)?.consequences).toContainEqual(expect.objectContaining({ kind: "hold_overlap", severity: "warning" }));
    const first = await ink(v, "First of all", new Date("0001-01-01T10:00:00.000Z"), new Date("0001-01-01T12:00:00.000Z"));
    expect(move(await prepared(v, first, at(15), at(19)))).toMatchObject({ executable: false });
  });

  it("reads the booking's title from the Diary when a decision is read", async () => {
    const v = await venue();
    const id = await ink(v, "Crawford wedding", at(14), at(18));
    const decision = await prepared(v, id, at(15), at(19));
    expect((await updateBookingCore(db, v.staff, id, { title: "Crawford and Lee wedding" })).ok).toBe(true);
    expect(await readDecision(db, v.staff, decision.id)).toMatchObject({ ok: true, value: { decision: { subjectTitle: "Crawford and Lee wedding" } } });
  });

  describe("the routes", () => {
    const as = (person: MutationActor): { authorization: string } => ({
      authorization: `Bearer ${JSON.stringify({ id: person.id, email: `${person.id}@decisions.invalid`, role: person.role, platformRole: "none", venueId: person.venueId })}`,
    });

    it("prepare, read with history, decide, and answer the same choice again with its receipt", async () => {
      const v = await venue();
      const id = await ink(v, "Crawford wedding", at(14), at(18));
      const made = await app.inject({ method: "POST", url: "/decisions/booking-time-moves", headers: as(v.staff),
        payload: { bookingId: id, startsAt: at(15).toISOString(), endsAt: at(19).toISOString() } });
      expect(made.statusCode).toBe(201);
      const decision = DecisionSchema.parse(made.json<{ data: unknown }>().data);
      const read = await app.inject({ method: "GET", url: `/decisions/${decision.id}`, headers: as(v.sales) });
      expect(DecisionWithHistorySchema.parse(read.json<{ data: unknown }>().data).history.map((event) => event.kind)).toEqual(["prepared"]);
      const listed = await app.inject({ method: "GET", url: "/decisions?status=prepared", headers: as(v.hallkeeper) });
      expect(listed.json<{ data: { id: string }[] }>().data.map((row) => row.id)).toContain(decision.id);

      const done = await app.inject({ method: "POST", url: `/decisions/${decision.id}/decide`, headers: as(v.admin), payload: choose(decision, "move") });
      expect(done.statusCode).toBe(200);
      expect(done.headers["idempotency-replay"]).toBeUndefined();
      const again = await app.inject({ method: "POST", url: `/decisions/${decision.id}/decide`, headers: as(v.staff), payload: choose(decision, "move") });
      expect(again.statusCode).toBe(200);
      expect(again.headers["idempotency-replay"]).toBe("true");
      expect(await commands(id)).toBe(1);
    });

    it("does not find another venue's decision, refuses a malformed request, and refuses a decision read before it changed", async () => {
      const v = await venue();
      const other = await venue();
      const id = await ink(v, "Crawford wedding", at(14), at(18));
      const decision = await prepared(v, id, at(15), at(19));
      expect((await app.inject({ method: "GET", url: `/decisions/${decision.id}`, headers: as(other.admin) })).statusCode).toBe(404);
      expect((await app.inject({ method: "POST", url: "/decisions/booking-time-moves", headers: as(other.staff),
        payload: { bookingId: id, startsAt: at(15).toISOString(), endsAt: at(19).toISOString() } })).statusCode).toBe(404);
      expect((await app.inject({ method: "POST", url: "/decisions/booking-time-moves", headers: as(v.staff),
        payload: { bookingId: id, startsAt: at(19).toISOString(), endsAt: at(15).toISOString() } })).statusCode).toBe(400);
      const wrong = await app.inject({ method: "POST", url: `/decisions/${decision.id}/decide`, headers: as(v.admin),
        payload: { optionId: "move", decisionDigest: "0".repeat(64) } });
      expect(wrong.statusCode).toBe(409);
      expect(wrong.json()).toMatchObject({ code: "DECISION_MISMATCH" });
      expect((await app.inject({ method: "GET", url: "/decisions", headers: { authorization: `Bearer ${JSON.stringify({ id: randomUUID(), email: "c@x.invalid", role: "client", platformRole: "none", venueId: v.venueId })}` } })).statusCode).toBe(403);
      expect((await booking(id)).startsAt.toISOString()).toBe(at(14).toISOString());
    });

    it("refuses times outside the years the Diary plans in and a reason too long, and keeps a reason whole", async () => {
      const v = await venue();
      const id = await ink(v, "Crawford wedding", at(14), at(18));
      const ask = (payload: Record<string, unknown>) => app.inject({ method: "POST", url: "/decisions/booking-time-moves", headers: as(v.staff),
        payload: { bookingId: id, startsAt: at(15).toISOString(), endsAt: at(19).toISOString(), ...payload } });
      expect((await ask({ startsAt: "9999-12-30T10:00:00.000Z", endsAt: "9999-12-30T12:00:00.000Z" })).statusCode).toBe(400);
      expect((await ask({ startsAt: "0001-01-02T10:00:00.000Z", endsAt: "0001-01-02T12:00:00.000Z" })).statusCode).toBe(400);
      expect((await ask({ reason: "a".repeat(501) })).statusCode).toBe(400);
      expect((await ask({ reason: "A reason with a \u0000 in it" })).statusCode).toBe(400);
      // A character outside the basic plane is two code units, and one character: the reason keeps it whole.
      const whole = await ask({ reason: `${"a".repeat(499)}\u{1F37E}` });
      expect(whole.statusCode).toBe(201);
      expect(DecisionSchema.parse(whole.json<{ data: unknown }>().data).reason).toBe(`${"a".repeat(499)}\u{1F37E}`);
    });

    it("leaves a decision it cannot read out of the list, and says so when it is asked for", async () => {
      const v = await venue();
      const id = await ink(v, "Crawford wedding", at(14), at(18));
      const readableOne = await prepared(v, id, at(15), at(19));
      const [broken] = (await pool.query<{ id: string }>(
        `INSERT INTO decisions (venue_id, action_class, subject_kind, subject_id, body, prepared_by, expires_at)
         VALUES ($1, 'booking_time_move', 'booking', $2, '{"intendedOutcome": "From an older version"}'::jsonb, $3, now() + interval '1 day') RETURNING id`,
        [v.venueId, id, v.staff.id])).rows;
      if (broken === undefined) throw new Error("fixture row not written");
      const listed = await app.inject({ method: "GET", url: "/decisions", headers: as(v.staff) });
      expect(listed.statusCode).toBe(200);
      const ids = listed.json<{ data: { id: string }[] }>().data.map((row) => row.id);
      expect(ids).toContain(readableOne.id);
      expect(ids).not.toContain(broken.id);
      const asked = await app.inject({ method: "GET", url: `/decisions/${broken.id}`, headers: as(v.staff) });
      expect(asked.statusCode).toBe(409);
      expect(asked.json()).toMatchObject({ code: "DECISION_UNREADABLE" });
    });

    it("prepares no turnaround for a ceremony moved onto its own event's set-up, which the room already holds after lunch", async () => {
      // T-695 review of #400, Y1: the decision weighed the ceremony from the
      // lunch, 60 minutes, while the Diary has the wedding 30 minutes after
      // lunch before the move and after it.
      const v = await venue();
      await turnaround(v, 120);
      await ink(v, "Lunch", at(12, 12, 30), at(13, 12, 30));
      const ceremony = await entry(v, "ink", "Crawford ceremony", at(10, 12), at(12, 12));
      if (ceremony.eventId === null) throw new Error("the ceremony has no event");
      // The reception's set-up starts after the ceremony ends, so it stays where it is.
      await phase(ceremony.eventId, v.spaceId, at(14, 12), 120);
      const made = await app.inject({ method: "POST", url: "/decisions/booking-time-moves", headers: as(v.staff),
        payload: { bookingId: ceremony.id, startsAt: at(14, 12, 30).toISOString(), endsAt: at(16, 12, 30).toISOString() } });
      expect(made.statusCode).toBe(201);
      const decision = DecisionSchema.parse(made.json<{ data: unknown }>().data);
      expect(move(decision)?.consequences).toEqual([]);
      expect(decision).toMatchObject({ recommendedOptionId: "move", question: null });
    });

    /** What the test reads of the Diary's own conflict view. */
    interface DiaryRead {
      readonly data: {
        readonly conflicts: {
          readonly conflicts: readonly { readonly type: string; readonly explanation: string }[];
          readonly checks: { readonly turnaround: { readonly status: string; readonly uncoveredPairCount: number } };
        };
      };
    }

    it("splits a New York venue's days as the Diary does: a set-up that evening and the wedding next morning", async () => {
      // T-695 review of #400, Y3: the decision reads the venue's zone. New
      // York is four hours behind London in late March, so a set-up from 20:30
      // and the wedding from 10:00 the next morning fall on one London day
      // but two New York days. On two days, the wedding is measured from the
      // dinner the set-up began during, and no rule covers that gap; held as
      // one stay, which London's days would do, nothing would be measured.
      const ny = (date: number, hours: number, minutes = 0): Date => new Date(Date.UTC(2030, 2, date, hours + 4, minutes));
      const v = await venue("America/New_York");
      await ink(v, "Dinner", ny(20, 18), ny(20, 21));
      const wedding = await entry(v, "ink", "Crawford wedding", ny(27, 10), ny(27, 16));
      if (wedding.eventId === null) throw new Error("the wedding has no event");
      await phase(wedding.eventId, v.spaceId, ny(26, 20, 30), 120);
      const made = await app.inject({ method: "POST", url: "/decisions/booking-time-moves", headers: as(v.staff),
        payload: { bookingId: wedding.id, startsAt: ny(21, 10).toISOString(), endsAt: ny(21, 16).toISOString() } });
      expect(made.statusCode).toBe(201);
      const decision = DecisionSchema.parse(made.json<{ data: unknown }>().data);
      expect(move(decision)?.consequences).toEqual([expect.objectContaining({ kind: "not_checked" })]);
      expect(decision.missingFacts).toContain("No turnaround rule covers every booking next to it, so some gaps are not checked.");
      // Carried out, the Diary's own view of the room says the same.
      const done = await app.inject({ method: "POST", url: `/decisions/${decision.id}/decide`, headers: as(v.admin), payload: choose(decision, "move") });
      expect(done.statusCode).toBe(200);
      const read = await app.inject({ method: "GET", headers: as(v.staff),
        url: `/calendar?venueId=${v.venueId}&from=${ny(20, 0).toISOString()}&to=${ny(22, 0).toISOString()}` });
      expect(read.statusCode).toBe(200);
      expect(read.json<DiaryRead>().data.conflicts.checks.turnaround).toMatchObject({ status: "not_checked", uncoveredPairCount: 1 });
    });

    it("finds the 30 minutes after breakfast when a wedding with a set-up the evening before moves earlier, as the Diary does", async () => {
      // T-695 review of #400, Y3, case C3: the set-up the evening before is on
      // another venue day and breakfast is between them, so the wedding is
      // measured from breakfast; one stay for the whole event would swallow it.
      const v = await venue();
      await turnaround(v, 60);
      await ink(v, "Breakfast meeting", at(7, 11), at(8, 11, 30));
      const wedding = await entry(v, "ink", "Crawford wedding", at(10, 11), at(16, 11));
      if (wedding.eventId === null) throw new Error("the wedding has no event");
      await phase(wedding.eventId, v.spaceId, at(19, 10), 120);
      const made = await app.inject({ method: "POST", url: "/decisions/booking-time-moves", headers: as(v.staff),
        payload: { bookingId: wedding.id, startsAt: at(9, 11).toISOString(), endsAt: at(15, 11).toISOString() } });
      expect(made.statusCode).toBe(201);
      const decision = DecisionSchema.parse(made.json<{ data: unknown }>().data);
      expect(move(decision)?.consequences).toEqual([expect.objectContaining({ kind: "insufficient_turnaround", summary: expect.stringMatching(/^Only 30 minutes /u) })]);
      expect(decision).toMatchObject({ recommendedOptionId: "keep", question: "Is the shorter turnaround workable for the team?" });
      const done = await app.inject({ method: "POST", url: `/decisions/${decision.id}/decide`, headers: as(v.admin), payload: choose(decision, "move") });
      expect(done.statusCode).toBe(200);
      const read = await app.inject({ method: "GET", headers: as(v.staff),
        url: `/calendar?venueId=${v.venueId}&from=${at(0, 10).toISOString()}&to=${at(0, 12).toISOString()}` });
      expect(read.statusCode).toBe(200);
      expect(read.json<DiaryRead>().data.conflicts.conflicts.filter((conflict) => conflict.type === "insufficient_turnaround")
        .map((conflict) => /^Only (\d+) minutes/u.exec(conflict.explanation)?.[1])).toEqual(["30"]);
    });

    it("answers a failed decision's retry as the first time, refusal and all", async () => {
      const v = await venue();
      const id = await ink(v, "Crawford wedding", at(14), at(18));
      const decision = await prepared(v, id, at(15), at(19));
      expect((await transitionBookingCore(db, v.admin, id, { toState: "cancelled" })).ok).toBe(true);
      const first = await app.inject({ method: "POST", url: `/decisions/${decision.id}/decide`, headers: as(v.admin), payload: choose(decision, "move") });
      const retry = await app.inject({ method: "POST", url: `/decisions/${decision.id}/decide`, headers: as(v.admin), payload: choose(decision, "move") });
      expect([first.statusCode, retry.statusCode]).toEqual([409, 409]);
      expect([first.json<{ code: string }>().code, retry.json<{ code: string }>().code]).toEqual(["BOOKING_NOT_ACTIVE", "BOOKING_NOT_ACTIVE"]);
      expect([first.headers["idempotency-replay"], retry.headers["idempotency-replay"]]).toEqual([undefined, "true"]);
    });
  });
});
