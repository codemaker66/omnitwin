import Fastify, { type FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import { Pool, type PoolClient } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "../db/schema.js";
import { eventPhaseRoutes, eventRoutes } from "../routes/events.js";
import { transitionBookingCore, updateBookingCore, type MutationActor } from "../services/booking-mutations.js";
import { insertBoundBookings } from "../services/event-binding.js";

// ---------------------------------------------------------------------------
// A When ribbon marker move, saved whole or not at all
// (POST /events/:id/phase-moves), on the migrated disposable database.
//
// A move used to be several requests with nothing tying them together, so a
// failure part way left half of it saved and the page guessing what to put
// back. These prove, on real locks and transactions, that the route writes
// every phase it names or none: a move planned from a booking the Diary has
// since moved, re-roomed or released, a phase that no longer reads as the
// planner's copy held it, or a phase another booking of the event holds,
// refuses the whole move and answers with the phases as they stand; a
// failure in the middle of the writes leaves nothing written; two saves of
// one event at once never mix, nor do a save and a Diary move of its booking;
// and the change feed gets the rows a PATCH of the same change writes, even
// when it cannot be written after the commit.
//
// Opt-in, disposable PostgreSQL only. Never consults DATABASE_URL or .env.
// ---------------------------------------------------------------------------

const feed = vi.hoisted(() => ({ fail: false }));
vi.mock("../services/event-plan-lifecycle.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../services/event-plan-lifecycle.js")>();
  return {
    ...real,
    recordEventPlanChange: (...args: Parameters<typeof real.recordEventPlanChange>) => (feed.fail
      ? Promise.reject(new Error("TEST ONLY: the change feed cannot be written"))
      : real.recordEventPlanChange(...args)),
  };
});
const monitoring = vi.hoisted(() => ({ reported: [] as unknown[][] }));
vi.mock("../observability/sentry.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../observability/sentry.js")>();
  return {
    ...real,
    captureBackgroundError: (...args: Parameters<typeof real.captureBackgroundError>) => { monitoring.reported.push(args); },
  };
});

const target = process.env["VENVIEWER_PLATFORM_TEST_DATABASE_URL"];
if (target !== undefined) {
  const parsed = new URL(target);
  if (parsed.protocol !== "postgresql:" || parsed.hostname !== "127.0.0.1" || parsed.port !== "55477"
    || parsed.pathname !== "/venviewer_platform_test" || parsed.search || parsed.hash) {
    throw new Error("Phase move tests require the explicit disposable platform database");
  }
}

const at = (clock: string): string => `2027-03-12T${clock}:00.000Z`;
/** The next evening, for a booking the Diary moves a day on. */
const nextDay = (clock: string): string => `2027-03-13T${clock}:00.000Z`;
/** Eight days on: past the week either side of the event that the ribbon reads. */
const eightDaysOn = (clock: string): string => `2027-03-20T${clock}:00.000Z`;

interface Placement {
  readonly startsAt: string | null;
  readonly durationMinutes: number;
  readonly spaceId: string | null;
}

interface AnsweredPhase extends Placement {
  readonly id: string;
  readonly eventId: string;
  readonly templateKey: string | null;
  readonly name: string;
}

describe.skipIf(target === undefined)("a marker move is saved whole or not at all, on the migrated disposable database", () => {
  const applicationName = `phase_moves_${randomUUID()}`;
  let pool: Pool;
  let strictPool: Pool;
  let db: ReturnType<typeof drizzle<typeof schema>>;
  let server: FastifyInstance;
  /** The same routes on a connection that waits a moment for a row lock, no longer. */
  let impatient: FastifyInstance;
  /** Every venue this run made; each is removed with what hangs off it at the end. */
  const madeVenues: string[] = [];

  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    pool = new Pool({ connectionString: target, application_name: applicationName, max: 8,
      options: "-c statement_timeout=10000 -c lock_timeout=8000" });
    expect((await pool.query<{ name: string }>("SELECT current_database() AS name")).rows[0]?.name).toBe("venviewer_platform_test");
    db = drizzle(pool, { schema });
    server = Fastify();
    await server.register(eventRoutes, { db, prefix: "/events" });
    await server.register(eventPhaseRoutes, { db, prefix: "/event-phases" });
    await server.ready();
    strictPool = new Pool({ connectionString: target, application_name: `${applicationName}_strict`, max: 2,
      options: "-c statement_timeout=10000 -c lock_timeout=300" });
    impatient = Fastify();
    await impatient.register(eventRoutes, { db: drizzle(strictPool, { schema }), prefix: "/events" });
    await impatient.ready();
  }, 60000);

  afterAll(async () => {
    await server?.close();
    await impatient?.close();
    if (pool !== undefined && madeVenues.length > 0) await removeVenues(madeVenues);
    await pool?.end();
    await strictPool?.end();
  }, 60000);

  /** Removes the venues this run made, and every row that hangs off them, in
   *  one transaction: a booking holds its event, and an event holds its phases,
   *  its changes and their notifications (removed with it). */
  async function removeVenues(venueIds: readonly string[]): Promise<void> {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("DELETE FROM bookings WHERE venue_id = ANY($1::uuid[])", [venueIds]);
      await client.query("DELETE FROM events WHERE venue_id = ANY($1::uuid[])", [venueIds]);
      await client.query("DELETE FROM event_plan_changes WHERE venue_id = ANY($1::uuid[])", [venueIds]);
      await client.query("DELETE FROM users WHERE venue_id = ANY($1::uuid[])", [venueIds]);
      await client.query("DELETE FROM spaces WHERE venue_id = ANY($1::uuid[])", [venueIds]);
      await client.query("DELETE FROM venues WHERE id = ANY($1::uuid[])", [venueIds]);
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  beforeEach(() => {
    feed.fail = false;
    monitoring.reported = [];
  });

  /** A venue with two rooms and an admin, and a confirmed booking 18:30 to
   *  23:30 bound to its own event, which has the eight default phases. */
  async function venueWithEvent() {
    const venueId = randomUUID(), hall = randomUUID(), saloon = randomUUID(), adminId = randomUUID();
    madeVenues.push(venueId);
    await db.insert(schema.venues).values({ id: venueId, name: "TEST ONLY phase moves", slug: venueId, address: "Disposable fixture", timezone: "Europe/London" });
    const outline = [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 20 }, { x: 0, y: 20 }];
    await db.insert(schema.spaces).values([
      { id: hall, venueId, name: "Grand Hall", slug: "grand-hall", widthM: "20", lengthM: "20", heightM: "6", floorPlanOutline: outline },
      { id: saloon, venueId, name: "Saloon", slug: "saloon", widthM: "20", lengthM: "20", heightM: "4", floorPlanOutline: outline },
    ]);
    await db.insert(schema.users).values({ id: adminId, venueId, name: "Phase admin", email: `${adminId}@phase-moves.invalid`, role: "admin" });
    const actor: MutationActor = { id: adminId, venueId, role: "admin", platformRole: "none" };
    const [ink] = await insertBoundBookings(db, [{
      venueId, spaceId: hall, kind: "ink", title: "TEST ONLY wedding dinner", eventType: "wedding",
      createdBy: adminId, startsAt: new Date(at("18:30")), endsAt: new Date(at("23:30")),
    }]);
    if (ink?.eventId === null || ink === undefined) throw new Error("The ink was not bound to an event");
    const eventId = ink.eventId;
    const phases = await rows(eventId);
    const arrival = phases.find((phase) => phase.templateKey === "arrival");
    const breakdown = phases.find((phase) => phase.templateKey === "breakdown");
    if (arrival === undefined || breakdown === undefined) throw new Error("The event was made without its default phases");
    return {
      venueId, hall, saloon, adminId, actor, ink, eventId, arrival, breakdown,
      booking: plannedFrom(ink), headers: bearer({ id: adminId, role: "admin", venueId }),
    };
  }
  type Fixture = Awaited<ReturnType<typeof venueWithEvent>>;

  /** A booking as the planner's copy holds it, as a move names it. */
  function plannedFrom(row: { readonly id: string; readonly startsAt: Date; readonly endsAt: Date; readonly spaceId: string }) {
    return { id: row.id, startsAt: row.startsAt.toISOString(), endsAt: row.endsAt.toISOString(), spaceId: row.spaceId };
  }

  /** Another live booking of the fixture's event. */
  async function alsoBooked(f: Fixture, spaceId: string, startsAt: string, endsAt: string, title: string) {
    const [row] = await insertBoundBookings(db, [{
      venueId: f.venueId, spaceId, kind: "ink", title, eventType: "wedding", createdBy: f.adminId,
      startsAt: new Date(startsAt), endsAt: new Date(endsAt), eventId: f.eventId,
    }]);
    if (row === undefined || row.eventId !== f.eventId) throw new Error("The booking was not bound to the event");
    return row;
  }

  function bearer(user: { readonly id: string; readonly role: string; readonly venueId: string }): Record<string, string> {
    return { authorization: `Bearer ${JSON.stringify({ ...user, email: `${user.id}@phase-moves.invalid`, platformRole: "none" })}` };
  }

  async function rows(eventId: string) {
    return db.select().from(schema.eventPhases).where(eq(schema.eventPhases.eventId, eventId)).orderBy(asc(schema.eventPhases.sortOrder));
  }

  /** Every phase of the event as the API answers it: its time, length and room. */
  async function placements(eventId: string): Promise<AnsweredPhase[]> {
    return (await rows(eventId)).map((row) => ({
      id: row.id, eventId: row.eventId, templateKey: row.templateKey, name: row.name,
      startsAt: row.startsAt?.toISOString() ?? null, durationMinutes: row.durationMinutes, spaceId: row.spaceId,
    }));
  }

  function held(row: { readonly startsAt: Date | null; readonly durationMinutes: number; readonly spaceId: string | null }): Placement {
    return { startsAt: row.startsAt?.toISOString() ?? null, durationMinutes: row.durationMinutes, spaceId: row.spaceId };
  }

  function answeredPlacements(phases: readonly AnsweredPhase[]): AnsweredPhase[] {
    return phases.map((phase) => ({
      id: phase.id, eventId: phase.eventId, templateKey: phase.templateKey, name: phase.name,
      startsAt: phase.startsAt === null ? null : new Date(phase.startsAt).toISOString(), durationMinutes: phase.durationMinutes, spaceId: phase.spaceId,
    }));
  }

  const setupInput = (spaceId: string, startsAt = at("18:30"), durationMinutes = 45) => ({
    templateKey: null, spaceId, name: "Setup", startsAt, durationMinutes, opsTasksCount: 0, reviewGatesCount: 0,
  });

  /** The Doors move the ribbon plans on an event whose phases have no time
   *  yet: the arrival timed in the booking's room, and the booking's Setup made. */
  const doorsMove = (f: Fixture, booking = f.booking) => ({
    booking,
    changes: [{ phaseId: f.arrival.id, before: held(f.arrival), write: { startsAt: at("19:00"), durationMinutes: 30, spaceId: f.hall } }],
    create: setupInput(f.hall),
  });

  function move(app: FastifyInstance, eventId: string, headers: Record<string, string>, payload: unknown) {
    return app.inject({ method: "POST", url: `/events/${eventId}/phase-moves`, headers, payload: payload as Record<string, unknown> });
  }

  function body(response: { readonly body: string }): { code?: string; data?: { phases: AnsweredPhase[] }; details?: { phases: AnsweredPhase[] } } {
    return JSON.parse(response.body) as { code?: string; data?: { phases: AnsweredPhase[] }; details?: { phases: AnsweredPhase[] } };
  }

  async function waitForLockWaits(count: number): Promise<void> {
    await expect.poll(async () => Number((await pool.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM pg_stat_activity WHERE application_name = $1 AND wait_event_type = 'Lock'",
      [applicationName],
    )).rows[0]?.count), { timeout: 8000 }).toBe(count);
  }

  async function holding(sql: string, params: readonly unknown[], work: (client: PoolClient) => Promise<void>): Promise<void> {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(sql, [...params]);
      await work(client);
    } finally {
      await client.query("ROLLBACK").catch(() => undefined);
      client.release();
    }
  }

  it("saves every phase a move names, and makes its Setup, in one answer with the event's phases", async () => {
    const f = await venueWithEvent();
    const response = await move(server, f.eventId, f.headers, {
      booking: f.booking,
      changes: [
        { phaseId: f.arrival.id, before: held(f.arrival), write: { startsAt: at("19:15"), durationMinutes: 45, spaceId: f.hall } },
        { phaseId: f.breakdown.id, before: held(f.breakdown), write: { startsAt: at("22:30"), durationMinutes: 60, spaceId: f.hall } },
      ],
      create: setupInput(f.hall),
    });
    expect(response.statusCode, response.body).toBe(200);
    const stored = await placements(f.eventId);
    expect(answeredPlacements(body(response).data?.phases ?? [])).toEqual(stored);
    expect(stored.find((phase) => phase.id === f.arrival.id)).toMatchObject({ startsAt: at("19:15"), durationMinutes: 45, spaceId: f.hall });
    expect(stored.find((phase) => phase.id === f.breakdown.id)).toMatchObject({ startsAt: at("22:30"), durationMinutes: 60, spaceId: f.hall });
    const made = stored.filter((phase) => phase.templateKey === null);
    expect(made).toEqual([expect.objectContaining({ name: "Setup", startsAt: at("18:30"), durationMinutes: 45, spaceId: f.hall })]);
    expect(stored).toHaveLength(9);
    expect(stored.at(-1)?.name).toBe("Setup");
  });

  it("refuses the whole move when a colleague saved a phase in between, writes nothing, and answers with the phases as they stand", async () => {
    const f = await venueWithEvent();
    const planner = { arrival: held(f.arrival), breakdown: held(f.breakdown) };
    const colleague = await server.inject({ method: "PATCH", url: `/event-phases/${f.arrival.id}`, headers: f.headers,
      payload: { startsAt: at("19:00"), durationMinutes: 45, spaceId: f.hall } });
    expect(colleague.statusCode, colleague.body).toBe(200);
    const before = await placements(f.eventId);

    const response = await move(server, f.eventId, f.headers, {
      booking: f.booking,
      changes: [
        { phaseId: f.arrival.id, before: planner.arrival, write: { startsAt: at("19:30"), durationMinutes: 30, spaceId: f.hall } },
        { phaseId: f.breakdown.id, before: planner.breakdown, write: { startsAt: at("22:30"), durationMinutes: 60, spaceId: f.hall } },
      ],
      create: setupInput(f.hall),
    });
    expect(response.statusCode, response.body).toBe(409);
    expect(body(response).code).toBe("EVENT_PHASES_CHANGED");
    expect(answeredPlacements(body(response).details?.phases ?? [])).toEqual(before);
    expect(await placements(f.eventId)).toEqual(before);
    expect(before.find((phase) => phase.id === f.arrival.id)).toMatchObject({ startsAt: at("19:00"), durationMinutes: 45 });
  });

  it("tells a move planned before a Diary move that took its timed phase along as the booking's move, and writes nothing", async () => {
    const f = await venueWithEvent();
    await db.update(schema.eventPhases).set({ startsAt: new Date(at("19:15")), durationMinutes: 45, spaceId: f.hall })
      .where(eq(schema.eventPhases.id, f.arrival.id));
    const [read] = await db.select().from(schema.eventPhases).where(eq(schema.eventPhases.id, f.arrival.id));
    if (read === undefined) throw new Error("Phase missing");
    const moved = await updateBookingCore(db, f.actor, f.ink.id, { startsAt: at("19:30"), endsAt: nextDay("00:30") });
    expect(moved.ok).toBe(true);
    const shifted = await placements(f.eventId);
    expect(shifted.find((phase) => phase.id === f.arrival.id)).toMatchObject({ startsAt: at("20:15") });

    // The arrival no longer reads as planned either; the booking's move is told,
    // so the ribbon reads the calendar again.
    const response = await move(server, f.eventId, f.headers, {
      booking: f.booking,
      changes: [{ phaseId: f.arrival.id, before: held(read), write: { startsAt: at("19:00"), durationMinutes: 60, spaceId: f.hall } }],
    });
    expect([response.statusCode, body(response).code]).toEqual([409, "EVENT_BOOKING_MOVED"]);
    expect(answeredPlacements(body(response).details?.phases ?? [])).toEqual(shifted);
    expect(await placements(f.eventId)).toEqual(shifted);
  });

  it("refuses a move planned before the booking moved to another day, though its phases had no time to move, and writes nothing", async () => {
    const f = await venueWithEvent();
    expect((await updateBookingCore(db, f.actor, f.ink.id, { startsAt: nextDay("18:30"), endsAt: nextDay("23:30") })).ok).toBe(true);
    const before = await placements(f.eventId);
    expect(before.filter((phase) => phase.startsAt !== null)).toEqual([]);
    const response = await move(server, f.eventId, f.headers, doorsMove(f));
    expect([response.statusCode, body(response).code]).toEqual([409, "EVENT_BOOKING_MOVED"]);
    expect(answeredPlacements(body(response).details?.phases ?? [])).toEqual(before);
    expect(await placements(f.eventId)).toEqual(before);
  });

  it("refuses a move planned before the booking moved to another room, and writes nothing", async () => {
    const f = await venueWithEvent();
    expect((await updateBookingCore(db, f.actor, f.ink.id, { spaceId: f.saloon })).ok).toBe(true);
    const before = await placements(f.eventId);
    const response = await move(server, f.eventId, f.headers, doorsMove(f));
    expect([response.statusCode, body(response).code]).toEqual([409, "EVENT_BOOKING_MOVED"]);
    expect(await placements(f.eventId)).toEqual(before);
  });

  it("refuses a move that only makes a Setup when it was planned before the booking moved, and makes nothing", async () => {
    const f = await venueWithEvent();
    expect((await updateBookingCore(db, f.actor, f.ink.id, { startsAt: at("20:30"), endsAt: nextDay("01:30") })).ok).toBe(true);
    const response = await move(server, f.eventId, f.headers, { booking: f.booking, changes: [], create: setupInput(f.hall) });
    expect([response.statusCode, body(response).code]).toEqual([409, "EVENT_BOOKING_MOVED"]);
    expect(await rows(f.eventId)).toHaveLength(8);
  });

  it("refuses a move planned from a booking since released, though the event has another live booking, and writes nothing", async () => {
    const f = await venueWithEvent();
    const [option] = await insertBoundBookings(db, [{
      venueId: f.venueId, spaceId: f.saloon, kind: "hold", title: "TEST ONLY wedding lunch", eventType: "wedding", createdBy: f.adminId,
      startsAt: new Date(at("12:00")), endsAt: new Date(at("15:00")), eventId: f.eventId,
      decisionAt: new Date(at("09:00")), ownerUserId: f.adminId, nextAction: "Call back", nextActionDueAt: new Date(at("08:00")),
    }]);
    if (option === undefined || option.eventId !== f.eventId) throw new Error("The hold was not bound to the event");
    expect((await transitionBookingCore(db, f.actor, option.id, { toState: "released" })).ok).toBe(true);
    const before = await placements(f.eventId);
    const response = await move(server, f.eventId, f.headers, {
      booking: plannedFrom(option),
      changes: [{ phaseId: f.arrival.id, before: held(f.arrival), write: { startsAt: at("12:30"), durationMinutes: 30, spaceId: f.saloon } }],
    });
    expect([response.statusCode, body(response).code]).toEqual([409, "EVENT_BOOKING_MOVED"]);
    expect(await placements(f.eventId)).toEqual(before);
  });

  /** An option of the event in the Saloon, 12:00 to 15:00, with the arrival set on it (Doors moved on its bar). */
  async function arrivalOnASaloonOption(f: Fixture) {
    const [option] = await insertBoundBookings(db, [{
      venueId: f.venueId, spaceId: f.saloon, kind: "hold", title: "TEST ONLY wedding lunch", eventType: "wedding", createdBy: f.adminId,
      startsAt: new Date(at("12:00")), endsAt: new Date(at("15:00")), eventId: f.eventId,
      decisionAt: new Date(at("09:00")), ownerUserId: f.adminId, nextAction: "Call back", nextActionDueAt: new Date(at("08:00")),
    }]);
    if (option === undefined || option.eventId !== f.eventId) throw new Error("The hold was not bound to the event");
    await db.update(schema.eventPhases).set({ startsAt: new Date(at("12:30")), durationMinutes: 30, spaceId: f.saloon })
      .where(eq(schema.eventPhases.id, f.arrival.id));
    return option;
  }

  /** Doors on the Hall booking's bar, over the arrival the Saloon option left. */
  function doorsOverTheSaloonArrival(f: Fixture) {
    return {
      booking: f.booking,
      changes: [{ phaseId: f.arrival.id, before: { startsAt: at("12:30"), durationMinutes: 30, spaceId: f.saloon }, write: { startsAt: at("19:00"), durationMinutes: 30, spaceId: f.hall } }],
    };
  }

  it("sets the arrival again from the booking that stays once the option it was set on is given up: saved in that booking's room, and the feed names the layout", async () => {
    const f = await venueWithEvent();
    const option = await arrivalOnASaloonOption(f);
    expect((await transitionBookingCore(db, f.actor, option.id, { toState: "released" })).ok).toBe(true);
    const feed = async () => db.select().from(schema.eventPlanChanges).where(eq(schema.eventPlanChanges.eventId, f.eventId));
    const seen = new Set((await feed()).map((row) => row.id));
    const response = await move(server, f.eventId, f.headers, doorsOverTheSaloonArrival(f));
    expect(response.statusCode, response.body).toBe(200);
    expect((await placements(f.eventId)).find((phase) => phase.id === f.arrival.id)).toMatchObject({ startsAt: at("19:00"), durationMinutes: 30, spaceId: f.hall });
    const added = (await feed()).filter((row) => !seen.has(row.id));
    expect(added).toHaveLength(1);
    expect(added[0]?.affectedSurfaces).toContain("layout");
  });

  it("refuses the same move while the Saloon option still holds the arrival, and writes nothing", async () => {
    const f = await venueWithEvent();
    await arrivalOnASaloonOption(f);
    const before = await placements(f.eventId);
    const response = await move(server, f.eventId, f.headers, doorsOverTheSaloonArrival(f));
    expect([response.statusCode, body(response).code]).toEqual([409, "EVENT_PHASE_OTHER_BOOKING"]);
    expect(await placements(f.eventId)).toEqual(before);
  });

  it("reads the booking's times as instants: the same start and end written another way name the booking as it stands", async () => {
    const f = await venueWithEvent();
    const response = await move(server, f.eventId, f.headers, doorsMove(f, {
      ...f.booking, startsAt: "2027-03-12T18:30:00Z", endsAt: "2027-03-12T23:30:00.000000Z",
    }));
    expect(response.statusCode, response.body).toBe(200);
    expect((await placements(f.eventId)).find((phase) => phase.id === f.arrival.id)).toMatchObject({ startsAt: at("19:00"), spaceId: f.hall });
  });

  it("waits for a Diary move that holds the event, then refuses the move planned before it as the booking's move", async () => {
    const f = await venueWithEvent();
    const before = await placements(f.eventId);
    const pending: { move?: ReturnType<typeof move> } = {};
    await db.transaction(async (tx) => {
      // The Diary moves the booking to the next evening, and holds the event until it commits.
      const moved = await updateBookingCore(tx, f.actor, f.ink.id, { startsAt: nextDay("18:30"), endsAt: nextDay("23:30") });
      expect(moved.ok).toBe(true);
      pending.move = move(server, f.eventId, f.headers, doorsMove(f));
      await waitForLockWaits(1);
    });
    if (pending.move === undefined) throw new Error("The move was not sent");
    const response = await pending.move;
    expect([response.statusCode, body(response).code]).toEqual([409, "EVENT_BOOKING_MOVED"]);
    expect(await placements(f.eventId)).toEqual(before);
  });

  it("saves a move that has the event before a Diary move of its booking, which then takes the new times to its new day and room", async () => {
    const f = await venueWithEvent();
    const answered: { move?: Awaited<ReturnType<typeof move>>; diary?: Awaited<ReturnType<typeof updateBookingCore>> } = {};
    await holding("SELECT id FROM events WHERE id = $1 FOR NO KEY UPDATE", [f.eventId], async (client) => {
      const moving = move(server, f.eventId, f.headers, doorsMove(f));
      await waitForLockWaits(1);
      // The Diary writes the booking at the next evening in the Saloon, then
      // waits for the event behind the marker move.
      const diary = updateBookingCore(db, f.actor, f.ink.id, { startsAt: nextDay("18:30"), endsAt: nextDay("23:30"), spaceId: f.saloon });
      await waitForLockWaits(2);
      await client.query("COMMIT");
      [answered.move, answered.diary] = await Promise.all([moving, diary]);
    });
    expect(answered.move?.statusCode, answered.move?.body).toBe(200);
    expect(answered.diary?.ok).toBe(true);
    const stored = await placements(f.eventId);
    expect(stored.find((phase) => phase.id === f.arrival.id)).toMatchObject({ startsAt: nextDay("19:00"), durationMinutes: 30, spaceId: f.saloon });
    expect(stored.filter((phase) => phase.templateKey === null)).toEqual([
      expect.objectContaining({ name: "Setup", startsAt: nextDay("18:30"), durationMinutes: 45, spaceId: f.saloon }),
    ]);
  });

  it("sets a Clear-down again after the Diary brought the booking's end in past it: one write, saved", async () => {
    const f = await venueWithEvent();
    const cleared = await move(server, f.eventId, f.headers, {
      booking: f.booking,
      changes: [{ phaseId: f.breakdown.id, before: held(f.breakdown), write: { startsAt: at("22:45"), durationMinutes: 45, spaceId: f.hall } }],
    });
    expect(cleared.statusCode, cleared.body).toBe(200);
    // The client gives up the last hour: the end comes in to 22:30, and the
    // Clear-down stays where it was, wholly after the booking.
    expect((await updateBookingCore(db, f.actor, f.ink.id, { endsAt: at("22:30") })).ok).toBe(true);
    const leftBehind = { startsAt: at("22:45"), durationMinutes: 45, spaceId: f.hall };
    expect((await placements(f.eventId)).find((phase) => phase.id === f.breakdown.id)).toMatchObject(leftBehind);
    const reset = { booking: { ...f.booking, endsAt: at("22:30") }, changes: [{ phaseId: f.breakdown.id, before: leftBehind, write: { startsAt: at("21:30"), durationMinutes: 60, spaceId: f.hall } }] };

    // Planned on the booking's old end, it is the booking's move.
    const stale = await move(server, f.eventId, f.headers, { ...reset, booking: f.booking });
    expect([stale.statusCode, body(stale).code]).toEqual([409, "EVENT_BOOKING_MOVED"]);
    const response = await move(server, f.eventId, f.headers, reset);
    expect(response.statusCode, response.body).toBe(200);
    expect((await placements(f.eventId)).find((phase) => phase.id === f.breakdown.id))
      .toMatchObject({ startsAt: at("21:30"), durationMinutes: 60, spaceId: f.hall });
  });

  it("refuses a change of an arrival inside a second live booking of the event in the same room, more than a week from the event's start, and writes nothing", async () => {
    const f = await venueWithEvent();
    // The same event has the hall again eight days on, out of sight of the
    // first evening's ribbon, and that evening's Doors is saved.
    const secondDay = await alsoBooked(f, f.hall, eightDaysOn("18:30"), eightDaysOn("23:30"), "TEST ONLY wedding second day");
    const doors = await move(server, f.eventId, f.headers, {
      booking: plannedFrom(secondDay),
      changes: [{ phaseId: f.arrival.id, before: held(f.arrival), write: { startsAt: eightDaysOn("19:00"), durationMinutes: 30, spaceId: f.hall } }],
    });
    expect(doors.statusCode, doors.body).toBe(200);
    const before = await placements(f.eventId);
    // Doors moved on the first evening's bar.
    const response = await move(server, f.eventId, f.headers, {
      booking: f.booking,
      changes: [{ phaseId: f.arrival.id, before: { startsAt: eightDaysOn("19:00"), durationMinutes: 30, spaceId: f.hall }, write: { startsAt: at("19:00"), durationMinutes: 30, spaceId: f.hall } }],
    });
    expect([response.statusCode, body(response).code]).toEqual([409, "EVENT_PHASE_OTHER_BOOKING"]);
    expect(answeredPlacements(body(response).details?.phases ?? [])).toEqual(before);
    expect(await placements(f.eventId)).toEqual(before);
  });

  it("re-times a Clear-down left outside its own booking at the hours of the event's booking in another room: that one does not hold it", async () => {
    const f = await venueWithEvent();
    const cleared = await move(server, f.eventId, f.headers, {
      booking: f.booking,
      changes: [{ phaseId: f.breakdown.id, before: held(f.breakdown), write: { startsAt: at("22:45"), durationMinutes: 45, spaceId: f.hall } }],
    });
    expect(cleared.statusCode, cleared.body).toBe(200);
    // The same event's late bar in the Saloon, and the hall's end brought in past the Clear-down.
    await alsoBooked(f, f.saloon, at("22:00"), nextDay("01:00"), "TEST ONLY wedding late bar");
    expect((await updateBookingCore(db, f.actor, f.ink.id, { endsAt: at("22:30") })).ok).toBe(true);
    const response = await move(server, f.eventId, f.headers, {
      booking: { ...f.booking, endsAt: at("22:30") },
      changes: [{ phaseId: f.breakdown.id, before: { startsAt: at("22:45"), durationMinutes: 45, spaceId: f.hall }, write: { startsAt: at("21:30"), durationMinutes: 60, spaceId: f.hall } }],
    });
    expect(response.statusCode, response.body).toBe(200);
    expect((await placements(f.eventId)).find((phase) => phase.id === f.breakdown.id))
      .toMatchObject({ startsAt: at("21:30"), durationMinutes: 60, spaceId: f.hall });
  });

  it("leaves nothing written when a failure comes in the middle of the writes", async () => {
    const f = await venueWithEvent();
    const before = await placements(f.eventId);
    // The breakdown is held by another writer: the move changes the arrival,
    // then cannot have the breakdown, and fails with the arrival already written in its transaction.
    await holding("SELECT id FROM event_phases WHERE id = $1 FOR UPDATE", [f.breakdown.id], async () => {
      const response = await move(impatient, f.eventId, f.headers, {
        booking: f.booking,
        changes: [
          { phaseId: f.arrival.id, before: held(f.arrival), write: { startsAt: at("19:15"), durationMinutes: 45, spaceId: f.hall } },
          { phaseId: f.breakdown.id, before: held(f.breakdown), write: { startsAt: at("22:30"), durationMinutes: 60, spaceId: f.hall } },
        ],
        create: setupInput(f.hall),
      });
      expect(response.statusCode, response.body).toBe(500);
    });
    expect(await placements(f.eventId)).toEqual(before);
  });

  it("takes two saves of one event at once one after the other: one is saved, the other refused, never a mix", async () => {
    const f = await venueWithEvent();
    const first = {
      booking: f.booking,
      changes: [{ phaseId: f.arrival.id, before: held(f.arrival), write: { startsAt: at("19:00"), durationMinutes: 60, spaceId: f.hall } }],
    };
    const second = {
      booking: f.booking,
      changes: [
        { phaseId: f.arrival.id, before: held(f.arrival), write: { startsAt: at("19:30"), durationMinutes: 30, spaceId: f.hall } },
        { phaseId: f.breakdown.id, before: held(f.breakdown), write: { startsAt: at("22:00"), durationMinutes: 90, spaceId: f.hall } },
      ],
    };
    let answers: { statusCode: number; body: string }[] = [];
    await holding("SELECT id FROM events WHERE id = $1 FOR NO KEY UPDATE", [f.eventId], async (client) => {
      const both = Promise.all([move(server, f.eventId, f.headers, first), move(server, f.eventId, f.headers, second)]);
      await waitForLockWaits(2);
      await client.query("COMMIT");
      answers = await both;
    });
    expect(answers.map((answer) => answer.statusCode).sort()).toEqual([200, 409]);
    const stored = await placements(f.eventId);
    const arrival = stored.find((phase) => phase.id === f.arrival.id);
    const breakdown = stored.find((phase) => phase.id === f.breakdown.id);
    if (answers[0]?.statusCode === 200) {
      expect(arrival).toMatchObject({ startsAt: at("19:00"), durationMinutes: 60 });
      expect(breakdown).toMatchObject({ startsAt: null, spaceId: null });
    } else {
      expect(arrival).toMatchObject({ startsAt: at("19:30"), durationMinutes: 30 });
      expect(breakdown).toMatchObject({ startsAt: at("22:00"), durationMinutes: 90 });
    }
  });

  it("refuses a move into a room that has been deleted, with the existing answer, and writes nothing", async () => {
    const f = await venueWithEvent();
    const before = await placements(f.eventId);
    await db.update(schema.spaces).set({ deletedAt: new Date() }).where(eq(schema.spaces.id, f.saloon));
    const response = await move(server, f.eventId, f.headers, {
      booking: f.booking,
      changes: [
        { phaseId: f.arrival.id, before: held(f.arrival), write: { startsAt: at("19:15"), durationMinutes: 45, spaceId: f.hall } },
        { phaseId: f.breakdown.id, before: held(f.breakdown), write: { startsAt: at("22:30"), durationMinutes: 60, spaceId: f.saloon } },
      ],
    });
    expect(response.statusCode, response.body).toBe(422);
    expect(body(response).code).toBe("EVENT_PHASE_SPACE_MISMATCH");
    expect(await placements(f.eventId)).toEqual(before);
  });

  it("refuses a person who may not write events, and an admin of another venue, and writes nothing", async () => {
    const f = await venueWithEvent();
    const g = await venueWithEvent();
    const before = await placements(f.eventId);
    const payload = { booking: f.booking, changes: [{ phaseId: f.arrival.id, before: held(f.arrival), write: { startsAt: at("19:15"), durationMinutes: 45, spaceId: f.hall } }] };
    const client = await move(server, f.eventId, bearer({ id: randomUUID(), role: "client", venueId: f.venueId }), payload);
    expect(client.statusCode, client.body).toBe(403);
    const elsewhere = await move(server, f.eventId, g.headers, payload);
    expect(elsewhere.statusCode, elsewhere.body).toBe(403);
    expect(await placements(f.eventId)).toEqual(before);
  });

  it("refuses a phase of another event, and writes nothing to either", async () => {
    const f = await venueWithEvent();
    const g = await venueWithEvent();
    const ours = await placements(f.eventId);
    const theirs = await placements(g.eventId);
    const response = await move(server, f.eventId, f.headers, {
      booking: f.booking,
      changes: [
        { phaseId: f.arrival.id, before: held(f.arrival), write: { startsAt: at("19:15"), durationMinutes: 45, spaceId: f.hall } },
        { phaseId: g.breakdown.id, before: held(g.breakdown), write: { startsAt: at("22:30"), durationMinutes: 60, spaceId: f.hall } },
      ],
    });
    expect(response.statusCode, response.body).toBe(404);
    expect(body(response).code).toBe("NOT_FOUND");
    expect(await placements(f.eventId)).toEqual(ours);
    expect(await placements(g.eventId)).toEqual(theirs);
  });

  it("refuses to make a Setup the booking's room already has, and writes nothing; one in another room is that room's own", async () => {
    const f = await venueWithEvent();
    await db.insert(schema.eventPhases).values({
      eventId: f.eventId, templateKey: null, name: "Setup", spaceId: f.hall, sortOrder: 8,
      startsAt: new Date(at("18:30")), durationMinutes: 60,
    });
    const before = await placements(f.eventId);
    const refused = await move(server, f.eventId, f.headers, {
      booking: f.booking,
      changes: [{ phaseId: f.arrival.id, before: held(f.arrival), write: { startsAt: at("19:30"), durationMinutes: 30, spaceId: f.hall } }],
      create: setupInput(f.hall),
    });
    expect(refused.statusCode, refused.body).toBe(409);
    expect(body(refused).code).toBe("EVENT_PHASE_EXISTS");
    expect(answeredPlacements(body(refused).details?.phases ?? [])).toEqual(before);
    expect(await placements(f.eventId)).toEqual(before);

    const g = await venueWithEvent();
    await db.insert(schema.eventPhases).values({
      eventId: g.eventId, templateKey: null, name: "Setup", spaceId: g.saloon, sortOrder: 8,
      startsAt: new Date(at("17:00")), durationMinutes: 60,
    });
    const made = await move(server, g.eventId, g.headers, { booking: g.booking, changes: [], create: setupInput(g.hall) });
    expect(made.statusCode, made.body).toBe(200);
    expect((await placements(g.eventId)).filter((phase) => phase.name === "Setup").map((phase) => phase.spaceId).sort())
      .toEqual([g.hall, g.saloon].sort());
  });

  it("refuses to make an arrival the event already has, and writes nothing", async () => {
    const f = await venueWithEvent();
    const before = await placements(f.eventId);
    const response = await move(server, f.eventId, f.headers, {
      booking: f.booking,
      changes: [{ phaseId: f.breakdown.id, before: held(f.breakdown), write: { startsAt: at("22:30"), durationMinutes: 60, spaceId: f.hall } }],
      create: { templateKey: "arrival", spaceId: f.hall, name: "Arrival", startsAt: at("19:00"), durationMinutes: 30 },
    });
    expect([response.statusCode, body(response).code]).toEqual([409, "EVENT_PHASE_EXISTS"]);
    expect(answeredPlacements(body(response).details?.phases ?? [])).toEqual(before);
    expect(await placements(f.eventId)).toEqual(before);
  });

  it("refuses an arrival the old phase POST made while the move waited, with the phases read again, and writes nothing", async () => {
    const f = await venueWithEvent();
    await db.delete(schema.eventPhases).where(eq(schema.eventPhases.id, f.arrival.id));
    // The move has read the phases and waits for the hall; an older page's POST makes the arrival meanwhile.
    await holding("SELECT id FROM spaces WHERE id = $1 FOR UPDATE", [f.hall], async (client) => {
      const moving = move(server, f.eventId, f.headers, {
        booking: f.booking,
        changes: [{ phaseId: f.breakdown.id, before: held(f.breakdown), write: { startsAt: at("22:30"), durationMinutes: 60, spaceId: f.hall } }],
        create: { templateKey: "arrival", spaceId: f.hall, name: "Arrival", startsAt: at("19:00"), durationMinutes: 30 },
      });
      await waitForLockWaits(1);
      const posted = await server.inject({ method: "POST", url: `/events/${f.eventId}/phases`, headers: f.headers,
        payload: { templateKey: "arrival", name: "Arrival", durationMinutes: 30 } });
      expect(posted.statusCode, posted.body).toBe(201);
      const before = await placements(f.eventId);
      await client.query("COMMIT");
      const response = await moving;
      expect([response.statusCode, body(response).code]).toEqual([409, "EVENT_PHASE_EXISTS"]);
      expect(answeredPlacements(body(response).details?.phases ?? [])).toEqual(before);
      expect(await placements(f.eventId)).toEqual(before);
    });
  });

  it("refuses an open list: more phases than a move holds, or one named twice", async () => {
    const f = await venueWithEvent();
    const change = { phaseId: f.arrival.id, before: held(f.arrival), write: { startsAt: at("19:15"), durationMinutes: 45, spaceId: f.hall } };
    const twice = await move(server, f.eventId, f.headers, { booking: f.booking, changes: [change, change] });
    expect(twice.statusCode, twice.body).toBe(400);
    const many = await move(server, f.eventId, f.headers, { booking: f.booking, changes: [change, change, change, change] });
    expect(many.statusCode, many.body).toBe(400);
  });

  it("writes the change feed's rows a PATCH of the same start and length writes, when phases take the booking's room for the first time", async () => {
    const byMove = await venueWithEvent();
    const byPatch = await venueWithEvent();
    const writes = (f: Fixture) => [
      { phase: f.arrival, write: { startsAt: at("19:15"), durationMinutes: 45, spaceId: f.hall } },
      { phase: f.breakdown, write: { startsAt: at("22:30"), durationMinutes: 60, spaceId: f.hall } },
    ];
    const saved = await move(server, byMove.eventId, byMove.headers, {
      booking: byMove.booking,
      changes: writes(byMove).map(({ phase, write }) => ({ phaseId: phase.id, before: held(phase), write })),
    });
    expect(saved.statusCode, saved.body).toBe(200);
    for (const { phase, write } of writes(byPatch)) {
      // Before this route the ribbon PATCHed each phase's name, start and
      // length, never a room. A phase given the booking's room when it had
      // none has its times set, not its layout changed: its rows are a PATCH's
      // of the same start and length.
      const patched = await server.inject({ method: "PATCH", url: `/event-phases/${phase.id}`, headers: byPatch.headers,
        payload: { startsAt: write.startsAt, durationMinutes: write.durationMinutes } });
      expect(patched.statusCode, patched.body).toBe(200);
    }
    // Every column of every row, with each fixture's own ids named for what they
    // are and any other id or time made the same: rows that differ in a link,
    // a source or a word differ here.
    const uuid = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gu;
    const time = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z/gu;
    const feedOf = async (f: Fixture): Promise<string[]> => {
      const names: Record<string, string> = {
        [f.eventId]: "<event>", [f.venueId]: "<venue>", [f.adminId]: "<admin>", [f.hall]: "<hall>",
        [f.arrival.id]: "<arrival>", [f.breakdown.id]: "<breakdown>",
      };
      const normal = (row: Record<string, unknown>): string => {
        const { id: _id, changeId: _changeId, ...rest } = row;
        let text = JSON.stringify(rest);
        for (const [id, name] of Object.entries(names)) text = text.split(id).join(name);
        return text.replace(uuid, "<id>").replace(time, "<time>");
      };
      const changes = await db.select().from(schema.eventPlanChanges).where(eq(schema.eventPlanChanges.eventId, f.eventId));
      const told = await db.select().from(schema.eventPlanNotifications).where(eq(schema.eventPlanNotifications.eventId, f.eventId));
      return [...changes, ...told].map((row) => normal(row as Record<string, unknown>)).sort();
    };
    const ours = await feedOf(byMove);
    expect(ours).toHaveLength(6);
    expect(ours).toEqual(await feedOf(byPatch));
  });

  it("names in each feed row only what changed: the times of one phase, the room of another", async () => {
    const f = await venueWithEvent();
    const first = await move(server, f.eventId, f.headers, {
      booking: f.booking,
      changes: [
        { phaseId: f.arrival.id, before: held(f.arrival), write: { startsAt: at("19:15"), durationMinutes: 45, spaceId: f.hall } },
        { phaseId: f.breakdown.id, before: held(f.breakdown), write: { startsAt: at("22:30"), durationMinutes: 60, spaceId: f.hall } },
      ],
    });
    expect(first.statusCode, first.body).toBe(200);
    const earlier = await db.select().from(schema.eventPlanChanges).where(eq(schema.eventPlanChanges.eventId, f.eventId));
    const second = await move(server, f.eventId, f.headers, {
      booking: f.booking,
      changes: [
        { phaseId: f.arrival.id, before: { startsAt: at("19:15"), durationMinutes: 45, spaceId: f.hall }, write: { startsAt: at("19:30"), durationMinutes: 30, spaceId: f.hall } },
        { phaseId: f.breakdown.id, before: { startsAt: at("22:30"), durationMinutes: 60, spaceId: f.hall }, write: { startsAt: at("22:30"), durationMinutes: 60, spaceId: f.saloon } },
      ],
    });
    expect(second.statusCode, second.body).toBe(200);
    const added = (await db.select().from(schema.eventPlanChanges).where(eq(schema.eventPlanChanges.eventId, f.eventId)))
      .filter((row) => !earlier.some((old) => old.id === row.id))
      .map((row) => [row.summary, row.affectedSurfaces]).sort();
    expect(added).toEqual([["Arrival phase changed: timings.", ["timings"]], ["Breakdown phase changed: layout.", ["layout"]]]);
  });

  it("names a phase's first room a change of its times, not of the layout, even when its time stays", async () => {
    const f = await venueWithEvent();
    // An arrival timed with no room: its marker gives it the booking's room at the same time.
    await db.update(schema.eventPhases).set({ startsAt: new Date(at("19:00")), durationMinutes: 30, spaceId: null })
      .where(eq(schema.eventPhases.id, f.arrival.id));
    const response = await move(server, f.eventId, f.headers, {
      booking: f.booking,
      changes: [
        { phaseId: f.arrival.id, before: { startsAt: at("19:00"), durationMinutes: 30, spaceId: null }, write: { startsAt: at("19:00"), durationMinutes: 30, spaceId: f.hall } },
        { phaseId: f.breakdown.id, before: held(f.breakdown), write: { startsAt: at("22:30"), durationMinutes: 60, spaceId: f.hall } },
      ],
    });
    expect(response.statusCode, response.body).toBe(200);
    const told = (await db.select().from(schema.eventPlanChanges).where(eq(schema.eventPlanChanges.eventId, f.eventId)))
      .map((row) => [row.summary, row.affectedSurfaces]).sort();
    expect(told).toEqual([["Arrival phase changed: timings.", ["timings"]], ["Breakdown phase changed: timings.", ["timings"]]]);
  });

  it("compares the room and the length of what the planner's copy held, each on its own", async () => {
    const f = await venueWithEvent();
    const set = await server.inject({ method: "PATCH", url: `/event-phases/${f.arrival.id}`, headers: f.headers, payload: { startsAt: at("19:00"), durationMinutes: 45, spaceId: f.hall } });
    expect(set.statusCode, set.body).toBe(200);
    const stood = await placements(f.eventId);
    const write = { startsAt: at("19:15"), durationMinutes: 45, spaceId: f.hall };
    const otherRoom = await move(server, f.eventId, f.headers, { booking: f.booking, changes: [{ phaseId: f.arrival.id, before: { startsAt: at("19:00"), durationMinutes: 45, spaceId: f.saloon }, write }] });
    const otherLength = await move(server, f.eventId, f.headers, { booking: f.booking, changes: [{ phaseId: f.arrival.id, before: { startsAt: at("19:00"), durationMinutes: 44, spaceId: f.hall }, write }] });
    expect([otherRoom.statusCode, otherLength.statusCode]).toEqual([409, 409]);
    expect([body(otherRoom).code, body(otherLength).code]).toEqual(["EVENT_PHASES_CHANGED", "EVENT_PHASES_CHANGED"]);
    expect(await placements(f.eventId)).toEqual(stood);
  });

  it("counts as the Setup already there one saved in no room, and one named with other spacing or case", async () => {
    const a = await venueWithEvent();
    await db.insert(schema.eventPhases).values({ eventId: a.eventId, templateKey: null, name: "Setup", spaceId: null, sortOrder: 8, startsAt: null, durationMinutes: 60 });
    const noRoom = await move(server, a.eventId, a.headers, { booking: a.booking, changes: [], create: setupInput(a.hall) });
    const b = await venueWithEvent();
    await db.insert(schema.eventPhases).values({ eventId: b.eventId, templateKey: null, name: "  SETUP ", spaceId: b.hall, sortOrder: 8, startsAt: new Date(at("17:00")), durationMinutes: 60 });
    const spelt = await move(server, b.eventId, b.headers, { booking: b.booking, changes: [], create: setupInput(b.hall) });
    expect([noRoom.statusCode, spelt.statusCode]).toEqual([409, 409]);
    expect([body(noRoom).code, body(spelt).code]).toEqual(["EVENT_PHASE_EXISTS", "EVENT_PHASE_EXISTS"]);
    expect([(await rows(a.eventId)).length, (await rows(b.eventId)).length]).toEqual([9, 9]);
  });

  it("holds and checks the room of the phase a move makes as any other: a deleted room, or another venue's, is refused and nothing is made", async () => {
    const f = await venueWithEvent();
    const g = await venueWithEvent();
    await db.update(schema.spaces).set({ deletedAt: new Date() }).where(eq(schema.spaces.id, f.saloon));
    const deleted = await move(server, f.eventId, f.headers, { booking: f.booking, changes: [], create: setupInput(f.saloon) });
    const foreign = await move(server, f.eventId, f.headers, { booking: f.booking, changes: [], create: setupInput(g.hall) });
    expect([deleted.statusCode, foreign.statusCode]).toEqual([422, 422]);
    expect([body(deleted).code, body(foreign).code]).toEqual(["EVENT_PHASE_SPACE_MISMATCH", "EVENT_PHASE_SPACE_MISMATCH"]);
    expect(await rows(f.eventId)).toHaveLength(8);
  });

  it("refuses by name, with 400 and nothing written, a number the database cannot hold and a text with a NUL in it", async () => {
    const f = await venueWithEvent();
    const before = await placements(f.eventId);
    const tooMany = 3_000_000_000;
    const write = { startsAt: at("19:15"), durationMinutes: 45, spaceId: f.hall };
    const bodies: Record<string, unknown> = {
      "changes.0.write.durationMinutes": { booking: f.booking, changes: [{ phaseId: f.arrival.id, before: held(f.arrival), write: { ...write, durationMinutes: tooMany } }] },
      "create.durationMinutes": { booking: f.booking, changes: [], create: { ...setupInput(f.hall), durationMinutes: tooMany } },
      "create.guestCount": { booking: f.booking, changes: [], create: { ...setupInput(f.hall), guestCount: tooMany } },
      "create.name": { booking: f.booking, changes: [], create: { ...setupInput(f.hall), name: "Set\u0000up" } },
      "create.notes": { booking: f.booking, changes: [], create: { ...setupInput(f.hall), notes: "Chairs\u0000out" } },
    };
    for (const [field, payload] of Object.entries(bodies)) {
      const response = await move(server, f.eventId, f.headers, payload);
      expect(response.statusCode, response.body).toBe(400);
      const answer = JSON.parse(response.body) as { code?: string; details?: { path?: (string | number)[] }[] };
      expect([answer.code, answer.details?.map((issue) => issue.path?.join("."))]).toEqual(["VALIDATION_ERROR", [field]]);
    }
    expect(await placements(f.eventId)).toEqual(before);
  });

  it("answers a saved move as saved when the change feed cannot be written after the commit, and reports it", async () => {
    const f = await venueWithEvent();
    feed.fail = true;
    const response = await move(server, f.eventId, f.headers, {
      booking: f.booking,
      changes: [{ phaseId: f.arrival.id, before: held(f.arrival), write: { startsAt: at("19:15"), durationMinutes: 45, spaceId: f.hall } }],
    });
    expect(response.statusCode, response.body).toBe(200);
    expect((await placements(f.eventId)).find((phase) => phase.id === f.arrival.id)).toMatchObject({ startsAt: at("19:15"), durationMinutes: 45 });
    expect(await db.select().from(schema.eventPlanChanges).where(eq(schema.eventPlanChanges.eventId, f.eventId))).toEqual([]);
    expect(monitoring.reported).toHaveLength(1);
    expect(monitoring.reported[0]?.[0]).toBeInstanceOf(Error);
  });
});
