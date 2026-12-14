import Fastify, { type FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import { Pool, type PoolClient } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "../db/schema.js";
import { eventPhaseRoutes, eventRoutes } from "../routes/events.js";
import { updateBookingCore, type MutationActor } from "../services/booking-mutations.js";
import { insertBoundBookings } from "../services/event-binding.js";

// ---------------------------------------------------------------------------
// A When ribbon marker move, saved whole or not at all
// (POST /events/:id/phase-moves), on the migrated disposable database.
//
// A move used to be several requests with nothing tying them together, so a
// failure part way left half of it saved and the page guessing what to put
// back. These prove, on real locks and transactions, that the route writes
// every phase it names or none: a phase that no longer reads as the planner's
// copy held it (a colleague's save, a Diary move of the booking) refuses the
// whole move and answers with the phases as they stand; a failure in the
// middle of the writes leaves nothing written; two saves of one event at once
// never mix; and the change feed gets the rows the old one-by-one requests
// would have written, even when it cannot be written after the commit.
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
    return { venueId, hall, saloon, adminId, actor, ink, eventId, arrival, breakdown, headers: bearer({ id: adminId, role: "admin", venueId }) };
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

  it("refuses the whole move when the booking moved on the Diary in between, and writes nothing", async () => {
    const f = await venueWithEvent();
    await db.update(schema.eventPhases).set({ startsAt: new Date(at("19:15")), durationMinutes: 45, spaceId: f.hall })
      .where(eq(schema.eventPhases.id, f.arrival.id));
    const [read] = await db.select().from(schema.eventPhases).where(eq(schema.eventPhases.id, f.arrival.id));
    if (read === undefined) throw new Error("Phase missing");
    const moved = await updateBookingCore(db, f.actor, f.ink.id, { startsAt: at("19:30"), endsAt: "2027-03-13T00:30:00.000Z" });
    expect(moved.ok).toBe(true);
    const shifted = await placements(f.eventId);
    expect(shifted.find((phase) => phase.id === f.arrival.id)).toMatchObject({ startsAt: at("20:15") });

    const response = await move(server, f.eventId, f.headers, {
      changes: [{ phaseId: f.arrival.id, before: held(read), write: { startsAt: at("19:00"), durationMinutes: 60, spaceId: f.hall } }],
    });
    expect(response.statusCode, response.body).toBe(409);
    expect(body(response).code).toBe("EVENT_PHASES_CHANGED");
    expect(await placements(f.eventId)).toEqual(shifted);
  });

  it("leaves nothing written when a failure comes in the middle of the writes", async () => {
    const f = await venueWithEvent();
    const before = await placements(f.eventId);
    // The breakdown is held by another writer: the move changes the arrival,
    // then cannot have the breakdown, and fails with the arrival already written in its transaction.
    await holding("SELECT id FROM event_phases WHERE id = $1 FOR UPDATE", [f.breakdown.id], async () => {
      const response = await move(impatient, f.eventId, f.headers, {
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
      changes: [{ phaseId: f.arrival.id, before: held(f.arrival), write: { startsAt: at("19:00"), durationMinutes: 60, spaceId: f.hall } }],
    };
    const second = {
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
    const payload = { changes: [{ phaseId: f.arrival.id, before: held(f.arrival), write: { startsAt: at("19:15"), durationMinutes: 45, spaceId: f.hall } }] };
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
    const made = await move(server, g.eventId, g.headers, { changes: [], create: setupInput(g.hall) });
    expect(made.statusCode, made.body).toBe(200);
    expect((await placements(g.eventId)).filter((phase) => phase.name === "Setup").map((phase) => phase.spaceId).sort())
      .toEqual([g.hall, g.saloon].sort());
  });

  it("refuses an open list: more phases than a move holds, or one named twice", async () => {
    const f = await venueWithEvent();
    const change = { phaseId: f.arrival.id, before: held(f.arrival), write: { startsAt: at("19:15"), durationMinutes: 45, spaceId: f.hall } };
    const twice = await move(server, f.eventId, f.headers, { changes: [change, change] });
    expect(twice.statusCode, twice.body).toBe(400);
    const many = await move(server, f.eventId, f.headers, { changes: [change, change, change, change] });
    expect(many.statusCode, many.body).toBe(400);
  });

  it("writes the change feed's rows as the one-by-one changes would have, one per phase whose time or room changed", async () => {
    const byMove = await venueWithEvent();
    const byPatch = await venueWithEvent();
    const writes = (f: Awaited<ReturnType<typeof venueWithEvent>>) => [
      { phase: f.arrival, write: { startsAt: at("19:15"), durationMinutes: 45, spaceId: f.hall } },
      { phase: f.breakdown, write: { startsAt: at("22:30"), durationMinutes: 60, spaceId: f.hall } },
    ];
    const saved = await move(server, byMove.eventId, byMove.headers, {
      changes: writes(byMove).map(({ phase, write }) => ({ phaseId: phase.id, before: held(phase), write })),
    });
    expect(saved.statusCode, saved.body).toBe(200);
    for (const { phase, write } of writes(byPatch)) {
      // What the ribbon sent before: times, and the booking's room for a phase that had none.
      const patched = await server.inject({ method: "PATCH", url: `/event-phases/${phase.id}`, headers: byPatch.headers, payload: write });
      expect(patched.statusCode, patched.body).toBe(200);
    }
    // Every column of every row, with each fixture's own ids named for what they
    // are and any other id or time made the same: rows that differ in a link,
    // a source or a word differ here.
    const uuid = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gu;
    const time = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z/gu;
    const feedOf = async (f: Awaited<ReturnType<typeof venueWithEvent>>): Promise<string[]> => {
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
      changes: [
        { phaseId: f.arrival.id, before: held(f.arrival), write: { startsAt: at("19:15"), durationMinutes: 45, spaceId: f.hall } },
        { phaseId: f.breakdown.id, before: held(f.breakdown), write: { startsAt: at("22:30"), durationMinutes: 60, spaceId: f.hall } },
      ],
    });
    expect(first.statusCode, first.body).toBe(200);
    const earlier = await db.select().from(schema.eventPlanChanges).where(eq(schema.eventPlanChanges.eventId, f.eventId));
    const second = await move(server, f.eventId, f.headers, {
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

  it("compares the room and the length of what the planner's copy held, each on its own", async () => {
    const f = await venueWithEvent();
    const set = await server.inject({ method: "PATCH", url: `/event-phases/${f.arrival.id}`, headers: f.headers, payload: { startsAt: at("19:00"), durationMinutes: 45, spaceId: f.hall } });
    expect(set.statusCode, set.body).toBe(200);
    const stood = await placements(f.eventId);
    const write = { startsAt: at("19:15"), durationMinutes: 45, spaceId: f.hall };
    const otherRoom = await move(server, f.eventId, f.headers, { changes: [{ phaseId: f.arrival.id, before: { startsAt: at("19:00"), durationMinutes: 45, spaceId: f.saloon }, write }] });
    const otherLength = await move(server, f.eventId, f.headers, { changes: [{ phaseId: f.arrival.id, before: { startsAt: at("19:00"), durationMinutes: 44, spaceId: f.hall }, write }] });
    expect([otherRoom.statusCode, otherLength.statusCode]).toEqual([409, 409]);
    expect([body(otherRoom).code, body(otherLength).code]).toEqual(["EVENT_PHASES_CHANGED", "EVENT_PHASES_CHANGED"]);
    expect(await placements(f.eventId)).toEqual(stood);
  });

  it("counts as the Setup already there one saved in no room, and one named with other spacing or case", async () => {
    const a = await venueWithEvent();
    await db.insert(schema.eventPhases).values({ eventId: a.eventId, templateKey: null, name: "Setup", spaceId: null, sortOrder: 8, startsAt: null, durationMinutes: 60 });
    const noRoom = await move(server, a.eventId, a.headers, { changes: [], create: setupInput(a.hall) });
    const b = await venueWithEvent();
    await db.insert(schema.eventPhases).values({ eventId: b.eventId, templateKey: null, name: "  SETUP ", spaceId: b.hall, sortOrder: 8, startsAt: new Date(at("17:00")), durationMinutes: 60 });
    const spelt = await move(server, b.eventId, b.headers, { changes: [], create: setupInput(b.hall) });
    expect([noRoom.statusCode, spelt.statusCode]).toEqual([409, 409]);
    expect([body(noRoom).code, body(spelt).code]).toEqual(["EVENT_PHASE_EXISTS", "EVENT_PHASE_EXISTS"]);
    expect([(await rows(a.eventId)).length, (await rows(b.eventId)).length]).toEqual([9, 9]);
  });

  it("holds and checks the room of the phase a move makes as any other: a deleted room, or another venue's, is refused and nothing is made", async () => {
    const f = await venueWithEvent();
    const g = await venueWithEvent();
    await db.update(schema.spaces).set({ deletedAt: new Date() }).where(eq(schema.spaces.id, f.saloon));
    const deleted = await move(server, f.eventId, f.headers, { changes: [], create: setupInput(f.saloon) });
    const foreign = await move(server, f.eventId, f.headers, { changes: [], create: setupInput(g.hall) });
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
      "changes.0.write.durationMinutes": { changes: [{ phaseId: f.arrival.id, before: held(f.arrival), write: { ...write, durationMinutes: tooMany } }] },
      "create.durationMinutes": { changes: [], create: { ...setupInput(f.hall), durationMinutes: tooMany } },
      "create.guestCount": { changes: [], create: { ...setupInput(f.hall), guestCount: tooMany } },
      "create.name": { changes: [], create: { ...setupInput(f.hall), name: "Set\u0000up" } },
      "create.notes": { changes: [], create: { ...setupInput(f.hall), notes: "Chairs\u0000out" } },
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
      changes: [{ phaseId: f.arrival.id, before: held(f.arrival), write: { startsAt: at("19:15"), durationMinutes: 45, spaceId: f.hall } }],
    });
    expect(response.statusCode, response.body).toBe(200);
    expect((await placements(f.eventId)).find((phase) => phase.id === f.arrival.id)).toMatchObject({ startsAt: at("19:15"), durationMinutes: 45 });
    expect(await db.select().from(schema.eventPlanChanges).where(eq(schema.eventPlanChanges.eventId, f.eventId))).toEqual([]);
    expect(monitoring.reported).toHaveLength(1);
    expect(monitoring.reported[0]?.[0]).toBeInstanceOf(Error);
  });
});
