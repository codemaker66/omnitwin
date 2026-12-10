import Fastify, { type FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as schema from "../db/schema.js";
import { eventRoutes } from "../routes/events.js";
import { eventStateDigest, updateEventCore } from "../services/event-mutations.js";

const target = process.env["VENVIEWER_PLATFORM_TEST_DATABASE_URL"];
if (target !== undefined) {
  const url = new URL(target);
  if (url.protocol !== "postgresql:" || url.hostname !== "127.0.0.1" || url.port !== "55477"
    || url.pathname !== "/venviewer_platform_test" || url.search || url.hash) {
    throw new Error("Event mutation tests require the explicitly owned disposable platform database");
  }
}

describe.skipIf(target === undefined)("event mutation atomicity on disposable PostgreSQL", () => {
  let pool: Pool;
  let observer: Pool;
  let db: ReturnType<typeof drizzle<typeof schema>>;
  let server: FastifyInstance;
  const applicationName = `event-mutations-${randomUUID()}`;

  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit target required");
    pool = new Pool({ connectionString: target, application_name: applicationName, max: 5 });
    observer = new Pool({ connectionString: target, application_name: `${applicationName}-observer`, max: 1 });
    expect((await observer.query<{ database: string }>("SELECT current_database() AS database")).rows[0]?.database)
      .toBe("venviewer_platform_test");
    db = drizzle(pool, { schema });
    server = Fastify();
    await server.register(eventRoutes, { db, prefix: "/events" });
    await server.ready();
  });
  afterAll(async () => { await server?.close(); await pool?.end(); await observer?.end(); });

  async function fixture() {
    const venueId = randomUUID(), eventId = randomUUID(), actorId = randomUUID();
    await db.insert(schema.venues).values({ id: venueId, name: "Synthetic platform test venue", slug: venueId, address: "Test only" });
    await db.insert(schema.users).values({ id: actorId, venueId, name: "Test admin", email: `${actorId}@test.invalid`, role: "admin" });
    await db.insert(schema.events).values({ id: eventId, venueId, createdBy: actorId, name: "Test dinner", guestCount: 150,
      startsAt: new Date("2026-11-01T18:00:00Z"), endsAt: new Date("2026-11-01T23:00:00Z") });
    return { eventId, actor: { id: actorId, email: `${actorId}@test.invalid`, role: "admin" as const, platformRole: "none" as const, venueId } };
  }
  type Fixture = Awaited<ReturnType<typeof fixture>>;
  function patch(f: Fixture, payload: Record<string, unknown>) {
    return server.inject({ method: "PATCH", url: `/events/${f.eventId}`,
      headers: { authorization: `Bearer ${JSON.stringify(f.actor)}` }, payload });
  }
  async function state(f: Fixture) {
    const [event] = await db.select().from(schema.events).where(eq(schema.events.id, f.eventId));
    const changes = await db.select().from(schema.eventPlanChanges).where(eq(schema.eventPlanChanges.eventId, f.eventId));
    const notifications = await db.select().from(schema.eventPlanNotifications).where(eq(schema.eventPlanNotifications.eventId, f.eventId));
    return { event, changes, notifications };
  }

  it("keeps both concurrent partial edits and records the actual committed before state", async () => {
    const f = await fixture();
    const blocker = await observer.connect();
    let requests: Promise<unknown>[] = [];
    try {
      await blocker.query("BEGIN");
      await blocker.query("SELECT id FROM events WHERE id=$1 FOR UPDATE", [f.eventId]);
      requests = [patch(f, { guestCount: 180 }).then(response => response), patch(f, { notes: "Staff briefing changed" }).then(response => response)];
      // Both commands have actually reached the held row. This reproduces the
      // old read/merge/ID-only-write race without depending on scheduling sleeps.
      await expect.poll(async () => {
        await blocker.query("SELECT pg_stat_clear_snapshot()");
        const result = await blocker.query<{ waiting: number }>(
          "SELECT count(*)::int AS waiting FROM pg_stat_activity WHERE application_name=$1 AND wait_event_type='Lock'",
          [applicationName],
        );
        return result.rows[0]?.waiting;
      }, { timeout: 5000 }).toBe(2);
    } finally {
      await blocker.query("ROLLBACK");
      blocker.release();
    }
    const responses = await Promise.all(requests);
    expect(responses).toEqual([expect.objectContaining({ statusCode: 200 }), expect.objectContaining({ statusCode: 200 })]);
    const saved = await state(f);
    expect(saved.event).toMatchObject({ guestCount: 180, notes: "Staff briefing changed" });
    expect(saved.changes).toHaveLength(2);
    expect(saved.notifications).toHaveLength(4);
    const headcount = saved.changes.find(change => change.affectedSurfaces.includes("guest_count"));
    expect(headcount).toMatchObject({ beforeSummary: "150 guests", afterSummary: "180 guests" });
  });

  it("rolls back the event if its mandatory change record cannot be persisted", async () => {
    const f = await fixture();
    // A stale actor identity passes this isolated test authentication boundary
    // but the real change-feed FK rejects it. The event must not commit alone.
    const response = await patch({ ...f, actor: { ...f.actor, id: randomUUID() } }, { guestCount: 180 });
    expect(response.statusCode).toBe(500);
    expect(await state(f)).toMatchObject({ event: { guestCount: 150 }, changes: [], notifications: [] });
  });

  it("rejects a stale prepared basis even when another writer preserved updatedAt", async () => {
    const f = await fixture();
    const initial = (await state(f)).event;
    if (initial === undefined) throw new Error("Missing fixture");
    const expectedStateDigest = eventStateDigest(initial);
    await db.update(schema.events).set({ headcountGuaranteed: 160 }).where(eq(schema.events.id, f.eventId));
    const result = await updateEventCore(db, f.actor, f.eventId, { guestCount: 180 }, { expectedStateDigest });
    expect(result).toMatchObject({ ok: false, status: 409, code: "EVENT_STATE_CHANGED" });
    expect(await state(f)).toMatchObject({ event: { guestCount: 150, headcountGuaranteed: 160, updatedAt: initial.updatedAt }, changes: [], notifications: [] });
  });

  it("executes a current prepared edit without treating working guest count as contractual or physical proof", async () => {
    const f = await fixture();
    await db.update(schema.events).set({ headcountGuaranteed: 140, headcountExpected: 150, headcountSetFor: 150 })
      .where(eq(schema.events.id, f.eventId));
    const initial = (await state(f)).event;
    if (initial === undefined) throw new Error("Missing fixture");
    const result = await updateEventCore(db, f.actor, f.eventId, { guestCount: 180 }, { expectedStateDigest: eventStateDigest(initial) });
    expect(result).toMatchObject({ ok: true, changed: true, event: { guestCount: 180, headcountGuaranteed: 140, headcountExpected: 150, headcountSetFor: 150 } });
    if (result.ok) expect(result.stateDigest).not.toBe(eventStateDigest(initial));
    expect((await state(f)).notifications).toHaveLength(2);
  });

  it("honours an enclosing command rollback including its change feed and notifications", async () => {
    const f = await fixture();
    await expect(db.transaction(async tx => {
      expect(await updateEventCore(tx, f.actor, f.eventId, { guestCount: 180 })).toMatchObject({ ok: true });
      throw new Error("Later command step failed");
    })).rejects.toThrow("Later command step failed");
    expect(await state(f)).toMatchObject({ event: { guestCount: 150 }, changes: [], notifications: [] });
  });

  it("denies foreign-venue and read-only actors without notifications", async () => {
    const f = await fixture();
    expect(await updateEventCore(db, { ...f.actor, venueId: randomUUID() }, f.eventId, { guestCount: 180 }))
      .toMatchObject({ ok: false, status: 403 });
    expect(await updateEventCore(db, { ...f.actor, role: "hallkeeper" }, f.eventId, { guestCount: 180 }))
      .toMatchObject({ ok: false, status: 403 });
    expect(await state(f)).toMatchObject({ event: { guestCount: 150 }, changes: [], notifications: [] });
  });

  it("validates a partial time edit against the persisted other endpoint", async () => {
    const f = await fixture();
    expect((await patch(f, { startsAt: "2026-11-02T01:00:00Z" })).statusCode).toBe(400);
    expect((await state(f)).changes).toHaveLength(0);
    const response = await patch(f, { startsAt: "2026-11-01T18:30:00Z", endsAt: "2026-11-01T23:30:00Z" });
    expect(response.statusCode).toBe(200);
    expect((await state(f)).event).toMatchObject({ startsAt: new Date("2026-11-01T18:30:00Z"), endsAt: new Date("2026-11-01T23:30:00Z") });
  });

  it("does not invent a change or acknowledgement request for a repeated identical edit", async () => {
    const f = await fixture();
    const initial = (await state(f)).event;
    expect((await patch(f, { guestCount: 150, notes: null })).statusCode).toBe(200);
    expect(await state(f)).toMatchObject({ event: initial, changes: [], notifications: [] });
  });

  it("cannot revive a deleted event through a prepared command", async () => {
    const f = await fixture();
    const initial = (await state(f)).event;
    if (initial === undefined) throw new Error("Missing fixture");
    await db.update(schema.events).set({ deletedAt: new Date() }).where(eq(schema.events.id, f.eventId));
    expect(await updateEventCore(db, f.actor, f.eventId, { guestCount: 180 }, { expectedStateDigest: eventStateDigest(initial) }))
      .toMatchObject({ ok: false, status: 404 });
    expect((await state(f)).changes).toHaveLength(0);
  });

  // Whole-repository audit, December 2026: a phase whose template the event
  // already had broke event_phases_event_template_unique and answered 500.
  it("refuses a phase whose template the event already has with a 409 that says so, and writes nothing", async () => {
    const f = await fixture();
    const addPhase = (payload: Record<string, unknown>) => server.inject({ method: "POST", url: `/events/${f.eventId}/phases`,
      headers: { authorization: `Bearer ${JSON.stringify(f.actor)}` }, payload });
    const phases = async () => (await db.select({ templateKey: schema.eventPhases.templateKey, name: schema.eventPhases.name })
      .from(schema.eventPhases).where(eq(schema.eventPhases.eventId, f.eventId)).orderBy(schema.eventPhases.sortOrder));
    const dinner = { name: "Dinner", templateKey: "dinner", startsAt: "2026-11-01T18:30:00Z", durationMinutes: 300, guestCount: 90 };
    const first = await addPhase(dinner);
    expect(first.statusCode, first.body).toBe(201);

    const again = await addPhase({ ...dinner, name: "Second dinner" });
    expect(again.statusCode, again.body).toBe(409);
    expect(again.json()).toEqual({ error: "This event already has a phase of that kind. Change that one instead.", code: "EVENT_PHASE_EXISTS" });
    expect(await phases()).toEqual([{ templateKey: "dinner", name: "Dinner" }]);

    // A phase of no kind may be added beside it as often as the office likes.
    expect((await addPhase({ name: "Drinks", durationMinutes: 30 })).statusCode).toBe(201);
    expect((await addPhase({ name: "Drinks", durationMinutes: 30 })).statusCode).toBe(201);
    expect(await phases()).toEqual([
      { templateKey: "dinner", name: "Dinner" }, { templateKey: null, name: "Drinks" }, { templateKey: null, name: "Drinks" },
    ]);
  });

  /** Sends a phase; `.then` starts the injected request now rather than when it is awaited. */
  function addPhaseTo(f: Fixture, payload: Record<string, unknown>) {
    return server.inject({ method: "POST", url: `/events/${f.eventId}/phases`,
      headers: { authorization: `Bearer ${JSON.stringify(f.actor)}` }, payload }).then((response) => response);
  }

  async function phasesOf(f: Fixture) {
    return db.select({ templateKey: schema.eventPhases.templateKey, name: schema.eventPhases.name })
      .from(schema.eventPhases).where(eq(schema.eventPhases.eventId, f.eventId));
  }

  /** Runs `work` while the observer holds a transaction, committed once `work` has the routes waiting on it.
   *  `work` is given a wait for that many of the routes' sessions to be waiting on a lock (read on the
   *  holder's own connection, the observer's only one), and hands its requests back unawaited, inside a
   *  value that is not a promise. */
  async function whileHeld<T>(hold: string, params: readonly unknown[],
    work: (lockWaiters: (count: number) => Promise<void>) => Promise<T>): Promise<T> {
    const holder = await observer.connect();
    const lockWaiters = async (count: number): Promise<void> => {
      await expect.poll(async () => {
        await holder.query("SELECT pg_stat_clear_snapshot()");
        const result = await holder.query<{ waiting: number }>(
          "SELECT count(*)::int AS waiting FROM pg_stat_activity WHERE application_name=$1 AND wait_event_type='Lock'",
          [applicationName],
        );
        return result.rows[0]?.waiting;
      }, { timeout: 5000 }).toBe(count);
    };
    let committed = false;
    try {
      await holder.query("BEGIN");
      await holder.query(hold, [...params]);
      const result = await work(lockWaiters);
      await holder.query("COMMIT");
      committed = true;
      return result;
    } finally {
      if (!committed) await holder.query("ROLLBACK");
      holder.release();
    }
  }

  it("of two identical phases sent at once, one is added and the other refused with the same 409", async () => {
    const f = await fixture();
    const dinner = { name: "Dinner", templateKey: "dinner", durationMinutes: 300 };
    // A real race for the key, while the holder keeps the event's row: the
    // first insert writes its phase and waits on that row (its foreign key
    // check); the second waits on the first's uncommitted phase, at the
    // unique index. Released, the first commits and the second is refused by
    // the template's unique constraint: the index decides, not the row lock.
    const pending = await whileHeld("SELECT id FROM events WHERE id=$1 FOR UPDATE", [f.eventId], async (lockWaiters) => {
      const both = [addPhaseTo(f, dinner), addPhaseTo(f, dinner)];
      await lockWaiters(2);
      return both;
    });
    const responses = await Promise.all(pending);

    expect(responses.map((response) => response.statusCode).sort(), responses.map((response) => response.body).join(" ")).toEqual([201, 409]);
    expect(responses.find((response) => response.statusCode === 409)?.json())
      .toEqual({ error: "This event already has a phase of that kind. Change that one instead.", code: "EVENT_PHASE_EXISTS" });
    expect(await phasesOf(f)).toEqual([{ templateKey: "dinner", name: "Dinner" }]);
  });

  it("another refusal of a phase's insert is still an error, never answered as a phase the event already has", async () => {
    const f = await fixture();
    // The event is deleted under the request: once that commits, the phase's
    // foreign key refuses the insert (a 23503, not the template's 23505).
    const [pending] = await whileHeld("DELETE FROM events WHERE id=$1", [f.eventId], async (lockWaiters) => {
      const added = [addPhaseTo(f, { name: "Dinner", templateKey: "dinner", durationMinutes: 300 })];
      await lockWaiters(1);
      return added;
    });
    if (pending === undefined) throw new Error("The request was not sent");
    const response = await pending;

    expect(response.statusCode, response.body).toBe(500);
    expect(response.body).not.toContain("EVENT_PHASE_EXISTS");
    expect(await phasesOf(f)).toEqual([]);
  });
});
