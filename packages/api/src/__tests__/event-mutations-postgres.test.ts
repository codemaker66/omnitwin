import Fastify, { type FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { asc, eq, inArray } from "drizzle-orm";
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

  it("takes the working guest count for the expected number, and never for the guaranteed or the set-for one", async () => {
    const f = await fixture();
    await db.update(schema.events).set({ headcountGuaranteed: 140, headcountExpected: 150, headcountSetFor: 150 })
      .where(eq(schema.events.id, f.eventId));
    const initial = (await state(f)).event;
    if (initial === undefined) throw new Error("Missing fixture");
    const result = await updateEventCore(db, f.actor, f.eventId, { guestCount: 180 }, { expectedStateDigest: eventStateDigest(initial) });
    expect(result).toMatchObject({ ok: true, changed: true, event: { guestCount: 180, headcountGuaranteed: 140, headcountExpected: 180, headcountSetFor: 150 } });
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

  it("starts an event with its own occasion's parts, and leaves them as they are when the occasion is changed later", async () => {
    const f = await fixture();
    const parts = async (eventId: string) => (await db.select().from(schema.eventPhases).where(eq(schema.eventPhases.eventId, eventId))
      .orderBy(asc(schema.eventPhases.sortOrder))).map((part) => `${String(part.sortOrder)} ${part.name}, ${String(part.guestCount)}`);
    const make = async (eventType: string | null | undefined): Promise<typeof f.eventId> => {
      const made = await server.inject({ method: "POST", url: "/events", headers: { authorization: `Bearer ${JSON.stringify(f.actor)}` },
        payload: { venueId: f.actor.venueId, name: "Annual dinner", guestCount: 90, ...(eventType === undefined ? {} : { eventType }) } });
      expect(made.statusCode, made.body).toBe(201);
      return made.json<{ data: { event: { id: typeof f.eventId } } }>().data.event.id;
    };
    const dinner = await make("Dinner");
    expect(await parts(dinner)).toEqual(["0 Arrival, 90", "1 Dinner, 90", "2 Speeches, 90", "3 Breakdown, 90"]);
    expect(await parts(await make("wedding"))).toEqual(["0 Arrival, 90", "1 Ceremony, 90", "2 Room Flip, 90", "3 Dinner, 90",
      "4 Speeches, 90", "5 Bar Queue, 90", "6 Dancing, 90", "7 Breakdown, 90"]);
    for (const unknown of ["Burns supper", null, undefined]) expect(await parts(await make(unknown))).toEqual(["0 Arrival, 90", "1 Breakdown, 90"]);

    const changed = await patch({ ...f, eventId: dinner }, { eventType: "wedding" });
    expect(changed.statusCode, changed.body).toBe(200);
    expect(await parts(dinner)).toEqual(["0 Arrival, 90", "1 Dinner, 90", "2 Speeches, 90", "3 Breakdown, 90"]);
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
   *  holder's own connection, the observer's only one) and a way to ask for more in the holder's
   *  transaction, and hands its requests back unawaited, inside a value that is not a promise. */
  async function whileHeld<T>(hold: string, params: readonly unknown[],
    work: (lockWaiters: (count: number) => Promise<void>, ask: (text: string, params?: readonly unknown[]) => Promise<void>) => Promise<T>): Promise<T> {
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
      const result = await work(lockWaiters, async (text, more = []) => { await holder.query(text, [...more]); });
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

  // T-1079: an event's guaranteed, expected and set-for numbers are given once, on the event, and the expected one
  // goes with it to the records that hold a copy.
  describe("an event's numbers in one write", () => {
    /** An event for 120 with the records that hold a number beside it: a deal and an enquiry, a dinner that took the
     *  event's number, a ceremony with its own and drinks with none. */
    async function booked() {
      const f = await fixture();
      const venueId = f.actor.venueId;
      const spaceId = randomUUID(), dealId = randomUUID(), enquiryId = randomUUID();
      const dinner = randomUUID(), ceremony = randomUUID(), drinks = randomUUID();
      await db.update(schema.events).set({ guestCount: 120 }).where(eq(schema.events.id, f.eventId));
      await db.insert(schema.spaces).values({ id: spaceId, venueId, name: "Test hall", slug: `room-${spaceId}`, widthM: "20", lengthM: "10", heightM: "6",
        floorPlanOutline: [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 10 }, { x: 0, y: 10 }] });
      await db.insert(schema.opportunities).values({ id: dealId, venueId, eventId: f.eventId, title: "Test dinner deal", stage: "won", guestCount: 120 });
      await db.insert(schema.enquiries).values({ id: enquiryId, venueId, spaceId, eventId: f.eventId, name: "Test enquiry", email: "asks@example.test",
        eventType: "Dinner", state: "approved", estimatedGuests: 100 });
      await db.insert(schema.eventPhases).values([
        { id: ceremony, eventId: f.eventId, name: "Ceremony", sortOrder: 0, guestCount: 80 },
        { id: drinks, eventId: f.eventId, name: "Drinks", sortOrder: 1, guestCount: null },
        { id: dinner, eventId: f.eventId, name: "Dinner", sortOrder: 2, guestCount: 120 },
      ]);
      return { ...f, venueId, spaceId, dealId, enquiryId, dinner, ceremony, drinks };
    }
    type Booked = Awaited<ReturnType<typeof booked>>;

    /** Every number beside the event, as stored. */
    async function copies(b: Booked) {
      const [deal] = await db.select({ guests: schema.opportunities.guestCount }).from(schema.opportunities).where(eq(schema.opportunities.id, b.dealId));
      const [enquiry] = await db.select({ guests: schema.enquiries.estimatedGuests }).from(schema.enquiries).where(eq(schema.enquiries.id, b.enquiryId));
      const parts = await db.select({ id: schema.eventPhases.id, guests: schema.eventPhases.guestCount }).from(schema.eventPhases)
        .where(eq(schema.eventPhases.eventId, b.eventId));
      const part = (id: string) => parts.find((phase) => phase.id === id)?.guests;
      return { deal: deal?.guests, enquiry: enquiry?.guests, dinner: part(b.dinner), ceremony: part(b.ceremony), drinks: part(b.drinks) };
    }
    const UNTOUCHED = { deal: 120, enquiry: 100, dinner: 120, ceremony: 80, drinks: null };

    it("gives the three numbers once and takes the expected one to the deal, the enquiry and the parts of the day that held it", async () => {
      const b = await booked();
      const response = await patch(b, { headcountGuaranteed: 130, headcountExpected: 150, headcountSetFor: 160 });
      expect(response.statusCode, response.body).toBe(200);
      expect(response.json()).toMatchObject({
        data: { guestCount: 150, headcountGuaranteed: 130, headcountExpected: 150, headcountSetFor: 160 },
        numbers: {
          headcountGuaranteed: 130, headcountExpected: 150, headcountSetFor: 160,
          carried: {
            deal: { id: b.dealId, was: 120, now: 150 },
            enquiries: [{ id: b.enquiryId, was: 100, now: 150 }],
            phases: [{ id: b.dinner, name: "Dinner", was: 120, now: 150 }],
          },
        },
      });
      const saved = await state(b);
      expect(saved.event).toMatchObject({ guestCount: 150, headcountGuaranteed: 130, headcountExpected: 150, headcountSetFor: 160 });
      expect(await copies(b)).toEqual({ deal: 150, enquiry: 150, dinner: 150, ceremony: 80, drinks: null });
      expect(saved.changes).toEqual([expect.objectContaining({
        summary: "Test dinner: guests 120 to 150; guaranteed now 130; room set for 160. The guest count of 150 is also on the deal, the enquiry (it said 100) and Dinner.",
        beforeSummary: "120 guests · no guaranteed number · no number to set the room for",
        afterSummary: "150 guests · 130 guaranteed · room set for 160",
        affectedSurfaces: ["guest_count"],
        requiresHallkeeperAcknowledgement: true,
      })]);
      expect(saved.notifications).toHaveLength(2);
    });

    it("leaves the expected number and its copies alone when only the guaranteed or the set-for number is given", async () => {
      const b = await booked();
      expect((await patch(b, { headcountGuaranteed: 110 })).statusCode).toBe(200);
      expect((await patch(b, { headcountSetFor: 126 })).statusCode).toBe(200);
      const saved = await state(b);
      expect(saved.event).toMatchObject({ guestCount: 120, headcountGuaranteed: 110, headcountExpected: null, headcountSetFor: 126 });
      expect(await copies(b)).toEqual(UNTOUCHED);
      expect(saved.changes.map((change) => change.summary).sort()).toEqual(["Test dinner: guaranteed now 110.", "Test dinner: room set for 126."]);
    });

    it("takes a guest count sent alone for the expected number, and carries it like one", async () => {
      const b = await booked();
      expect((await patch(b, { guestCount: 140 })).statusCode).toBe(200);
      expect((await state(b)).event).toMatchObject({ guestCount: 140, headcountExpected: 140 });
      expect(await copies(b)).toMatchObject({ deal: 140, enquiry: 140, dinner: 140 });
      // A guest count of 0 says that nobody knows.
      expect((await patch(b, { guestCount: 0 })).json()).toMatchObject({ numbers: { headcountExpected: null, carried: { deal: null, enquiries: [] } } });
      expect((await state(b)).event).toMatchObject({ guestCount: 0, headcountExpected: null });
    });

    it("writes the won deal, no lost or archived one, no closed or unsent enquiry, and nothing of another event", async () => {
      const b = await booked(); // Its deal is won.
      const other = await booked();
      const over = (["lost", "archived"] as const).map((stage) => ({
        // Ids that come before the won deal's: with no regard to the stage one of these would be the deal taken.
        id: `00000000-${randomUUID().slice(9)}`, venueId: b.venueId, eventId: b.eventId, title: "An earlier deal", stage, guestCount: 90,
      }));
      const notAsking = (["rejected", "withdrawn", "archived", "draft"] as const).map((state) => ({
        id: randomUUID(), venueId: b.venueId, spaceId: b.spaceId, eventId: b.eventId, name: "Test enquiry", email: "asks@example.test", eventType: "Dinner",
        state, estimatedGuests: 70,
      }));
      await db.insert(schema.opportunities).values(over);
      await db.insert(schema.enquiries).values(notAsking);
      expect((await patch(b, { headcountExpected: 150 })).statusCode).toBe(200);
      const earlier = await db.select({ stage: schema.opportunities.stage, guests: schema.opportunities.guestCount }).from(schema.opportunities)
        .where(inArray(schema.opportunities.id, over.map((deal) => deal.id))).orderBy(schema.opportunities.stage);
      const asked = await db.select({ state: schema.enquiries.state, guests: schema.enquiries.estimatedGuests }).from(schema.enquiries)
        .where(inArray(schema.enquiries.id, notAsking.map((enquiry) => enquiry.id))).orderBy(schema.enquiries.state);
      expect(earlier).toEqual([{ stage: "archived", guests: 90 }, { stage: "lost", guests: 90 }]);
      expect(asked).toEqual(["archived", "draft", "rejected", "withdrawn"].map((state) => ({ state, guests: 70 })));
      expect(await copies(b)).toMatchObject({ deal: 150, enquiry: 150 });
      expect(await copies(other)).toEqual(UNTOUCHED);
      expect((await state(other)).event).toMatchObject({ guestCount: 120 });
    });

    it("takes a number away from the event alone, and a part of the day that held it then reads the next one", async () => {
      const b = await booked();
      expect((await patch(b, { headcountExpected: 150 })).statusCode).toBe(200);
      const cleared = await patch(b, { headcountExpected: null });
      expect(cleared.json()).toMatchObject({ data: { guestCount: 0, headcountExpected: null }, numbers: { carried: { deal: null, enquiries: [] } } });
      expect(await copies(b)).toEqual({ deal: 150, enquiry: 150, dinner: null, ceremony: 80, drinks: null });
      expect((await patch(b, { headcountExpected: 90 })).statusCode).toBe(200);
      expect(await copies(b)).toEqual({ deal: 90, enquiry: 90, dinner: null, ceremony: 80, drinks: null });
    });

    it("refuses a number changed since it was read, says how all three stand, and writes nothing", async () => {
      const b = await booked();
      expect((await patch(b, { headcountGuaranteed: 110, headcountExpected: 130 })).statusCode).toBe(200);
      const before = await state(b);
      const stale = await patch(b, { headcountGuaranteed: 100, headcountExpected: 150, seen: { headcountGuaranteed: 110, headcountExpected: 120 } });
      expect(stale.statusCode, stale.body).toBe(409);
      expect(stale.json()).toEqual({
        code: "EVENT_NUMBERS_CHANGED_SINCE_SEEN",
        error: "This event's numbers have changed since you read them, so nothing was saved.",
        details: { fields: ["headcountExpected"], numbers: { headcountGuaranteed: 110, headcountExpected: 130, headcountSetFor: null } },
      });
      expect(await state(b)).toEqual(before);
      expect(await copies(b)).toMatchObject({ deal: 130, enquiry: 130, dinner: 130 });
      // What a colleague has already set it to is no quarrel, and what was seen as it stands goes through.
      expect((await patch(b, { headcountExpected: 130, seen: { headcountExpected: 120 } })).statusCode).toBe(200);
      expect((await patch(b, { headcountExpected: 150, seen: { headcountExpected: 130 } })).statusCode).toBe(200);
      expect(await copies(b)).toMatchObject({ deal: 150, enquiry: 150, dinner: 150 });
    });

    it("of two people giving different numbers at the same moment, one is saved everywhere and the other hears it", async () => {
      const b = await booked();
      const responses = await Promise.all(await whileHeld("SELECT id FROM events WHERE id=$1 FOR NO KEY UPDATE", [b.eventId], async (lockWaiters) => {
        const both = [140, 160].map((guests) => patch(b, { headcountExpected: guests, seen: { headcountExpected: 120 } }).then((response) => response));
        await lockWaiters(2);
        return both;
      }));
      expect(responses.map((response) => response.statusCode).sort(), responses.map((response) => response.body).join(" ")).toEqual([200, 409]);
      const saved = await state(b);
      const winner = saved.event?.guestCount;
      expect([140, 160]).toContain(winner);
      expect(responses.find((response) => response.statusCode === 409)?.json()).toMatchObject({ details: { numbers: { headcountExpected: winner } } });
      expect(await copies(b)).toEqual({ deal: winner, enquiry: winner, dinner: winner, ceremony: 80, drinks: null });
      expect(saved.changes).toHaveLength(1);
    });

    it("leaves a deal closed, and an enquiry moved to another event or deleted, while the change waited for them", async () => {
      const b = await booked();
      const other = await fixture();
      await db.update(schema.events).set({ venueId: b.venueId }).where(eq(schema.events.id, other.eventId));
      const [closed] = await whileHeld("UPDATE opportunities SET stage='lost' WHERE id=$1", [b.dealId], async (lockWaiters) => {
        const sent = [patch(b, { headcountExpected: 150 }).then((response) => response)];
        await lockWaiters(1);
        return sent;
      });
      expect((await closed)?.json()).toMatchObject({ numbers: { headcountExpected: 150, carried: { deal: null } } });
      expect(await copies(b)).toMatchObject({ deal: 120, enquiry: 150, dinner: 150 });
      const [taken] = await whileHeld("UPDATE enquiries SET event_id=$2 WHERE id=$1", [b.enquiryId, other.eventId], async (lockWaiters) => {
        const sent = [patch(b, { headcountExpected: 170 }).then((response) => response)];
        await lockWaiters(1);
        return sent;
      });
      expect((await taken)?.json()).toMatchObject({ numbers: { headcountExpected: 170, carried: { enquiries: [] } } });
      expect(await copies(b)).toMatchObject({ deal: 120, enquiry: 150, dinner: 170 });
      const gone = randomUUID();
      await db.insert(schema.enquiries).values({ id: gone, venueId: b.venueId, spaceId: b.spaceId, eventId: b.eventId, name: "Test enquiry",
        email: "asks@example.test", eventType: "Dinner", state: "approved", estimatedGuests: 100 });
      const [deleted] = await whileHeld("DELETE FROM enquiries WHERE id=$1", [gone], async (lockWaiters) => {
        const sent = [patch(b, { headcountExpected: 180 }).then((response) => response)];
        await lockWaiters(1);
        return sent;
      });
      expect((await deleted)?.json()).toMatchObject({ numbers: { headcountExpected: 180, carried: { deal: null, enquiries: [] } } });
      expect((await state(b)).event).toMatchObject({ guestCount: 180 });
    });

    it("asks the floor to acknowledge the numbers once, however often the same press arrives", async () => {
      const b = await booked();
      const press = { headcountGuaranteed: 130, headcountExpected: 150, headcountSetFor: 160 };
      expect((await patch(b, press)).statusCode).toBe(200);
      const after = await state(b);
      const again = await patch(b, press);
      expect(again.json()).toMatchObject({ numbers: { ...press, carried: { deal: null, enquiries: [], phases: [] } } });
      expect(await state(b)).toEqual(after);
    });

    it("brings a deal that says another number back into line, on the record and without asking the floor again", async () => {
      const b = await booked();
      expect((await patch(b, { headcountExpected: 150 })).statusCode).toBe(200);
      const after = await state(b);
      await db.update(schema.opportunities).set({ guestCount: 99 }).where(eq(schema.opportunities.id, b.dealId));
      const again = await patch(b, { headcountExpected: 150 });
      expect(again.json()).toMatchObject({ numbers: { carried: { deal: { was: 99, now: 150 }, enquiries: [], phases: [] } } });
      expect(await copies(b)).toMatchObject({ deal: 150, enquiry: 150, dinner: 150 });
      const now = await state(b);
      expect(now.event).toEqual(after.event);
      expect(now.notifications).toHaveLength(after.notifications.length);
      expect(now.changes.filter((change) => !change.requiresHallkeeperAcknowledgement)).toEqual([expect.objectContaining({
        summary: "Test dinner: 150 guests. The guest count of 150 is also on the deal (it said 99).", riskLevel: "info", affectedSurfaces: ["guest_count"],
      })]);
    });

    it("names the number a deal took, when the same change gives another number or only new notes", async () => {
      const b = await booked();
      expect((await patch(b, { headcountExpected: 150 })).statusCode).toBe(200);
      const toldBefore = (await state(b)).changes.map((change) => change.id);
      for (const beside of [{ headcountGuaranteed: 130 }, { notes: "The band loads in at four" }]) {
        await db.update(schema.opportunities).set({ guestCount: 99 }).where(eq(schema.opportunities.id, b.dealId));
        expect((await patch(b, { ...beside, headcountExpected: 150 })).statusCode).toBe(200);
        expect(await copies(b)).toMatchObject({ deal: 150 });
      }
      const told = (await state(b)).changes.filter((change) => !toldBefore.includes(change.id));
      expect(told.map((change) => change.summary).sort()).toEqual([
        "Test dinner: guaranteed now 130. The guest count of 150 is also on the deal (it said 99).",
        "Test dinner: notes changed. The guest count of 150 is also on the deal (it said 99).",
      ]);
      expect(told.map((change) => change.requiresHallkeeperAcknowledgement)).toEqual([true, true]);
    });

    it("writes none of it when the change's own record cannot be written", async () => {
      const b = await booked();
      expect((await patch({ ...b, actor: { ...b.actor, id: randomUUID() } }, { headcountExpected: 150 })).statusCode).toBe(500);
      expect(await copies(b)).toEqual(UNTOUCHED);
      expect(await state(b)).toMatchObject({ event: { guestCount: 120, headcountExpected: null }, changes: [], notifications: [] });
    });

    /** What came first: the answer, or three seconds without one. Never leaves the holder's transaction waiting on a test that has ended. */
    async function answeredWhileHeld(hold: string, params: readonly unknown[], send: () => PromiseLike<{ statusCode: number }>) {
      return whileHeld(hold, params, async () => Promise.race([
        send().then((response) => response.statusCode),
        new Promise<string>((done) => { setTimeout(() => { done("still waiting"); }, 3000); }),
      ]));
    }

    it("does not wait for a booking that is being written onto the event", async () => {
      const b = await booked();
      // The hold a new booking's key takes on its event. Its writer may next want the enquiry this change is holding.
      expect(await answeredWhileHeld("SELECT id FROM events WHERE id=$1 FOR KEY SHARE", [b.eventId], () => patch(b, { headcountExpected: 150 }))).toBe(200);
      expect(await copies(b)).toMatchObject({ deal: 150, enquiry: 150 });
    });

    it("answers try again when the change meets a deadlock, writes none of it, and takes it the next time", async () => {
      const b = await booked();
      const answer = await whileHeld("SELECT id FROM events WHERE id=$1 FOR UPDATE", [b.eventId], async (lockWaiters, ask) => {
        // The holder's own check for a circle is set late, so the route's runs first and ends it.
        await ask("SET LOCAL deadlock_timeout = '10s'");
        const sent = patch(b, { headcountExpected: 150 }).then((response) => response);
        await lockWaiters(1);
        const asking = ask("SELECT id FROM enquiries WHERE id=$1 FOR UPDATE", [b.enquiryId]);
        const response = await sent;
        await asking;
        return response;
      });
      expect(answer.statusCode, answer.body).toBe(409);
      expect(answer.json()).toEqual({ error: "Someone else changed this at the same moment. Please try again.", code: "RETRY" });
      expect(await copies(b)).toEqual(UNTOUCHED);
      expect((await patch(b, { headcountExpected: 150 })).statusCode).toBe(200);
      expect(await copies(b)).toMatchObject({ deal: 150, enquiry: 150 });
    }, 30_000);

    it("refuses another venue's office, and the venue's own floor and sales, before any record beside the event is touched", async () => {
      const b = await booked();
      const elsewhere = await fixture();
      expect(await answeredWhileHeld("SELECT id FROM enquiries WHERE id=$1 FOR UPDATE", [b.enquiryId],
        () => patch({ ...b, actor: elsewhere.actor }, { headcountExpected: 150 }))).toBe(403);
      for (const role of ["hallkeeper", "sales"]) {
        const actor = Object.assign({ ...b.actor }, { role });
        expect((await patch({ ...b, actor }, { headcountExpected: 150 })).statusCode, role).toBe(403);
      }
      expect(await copies(b)).toEqual(UNTOUCHED);
    });

    it("refuses numbers that cannot be meant, before anything is read", async () => {
      const b = await booked();
      for (const body of [
        { headcountExpected: 0 }, { headcountGuaranteed: -5 }, { headcountSetFor: 12.5 }, { headcountExpected: 10_001 }, { guestCount: 10_001 },
        { guestCount: 100, headcountExpected: 120 },
        { headcountExpected: 150, seen: {} }, { headcountExpected: 150, seen: { headcountExpected: 120, headcountSetFor: null } },
      ]) {
        expect((await patch(b, body)).statusCode, JSON.stringify(body)).toBe(400);
      }
      expect(await copies(b)).toEqual(UNTOUCHED);
    });

    it("says how many a proposal was sent with as guaranteed, nothing of one that was sent without, and which one was accepted", async () => {
      const b = await booked();
      const facts = (more: Record<string, unknown>) => JSON.stringify({ facts: { eventDate: null, guestCount: 126, occasion: null, roomName: null, roomSlug: null, ...more } });
      const wanted = new Map<string, unknown>();
      for (const [more, guaranteed, status] of [
        [{ guestsGuaranteed: 110 }, 110, "sent"], [{}, undefined, "changes_requested"], [{ guestsGuaranteed: 0 }, undefined, "sent"], [{ guestsGuaranteed: 100 }, 100, "accepted"],
      ] as const) {
        const id = randomUUID();
        await pool.query("INSERT INTO proposals (id, venue_id, event_id, title, status, current_version, sent_version, sent_at) VALUES ($1, $2, $3, 'Sent proposal', $4, 1, 1, now())", [id, b.venueId, b.eventId, status]);
        await pool.query("INSERT INTO proposal_versions (proposal_id, version, payload, source_hash) VALUES ($1, 1, $2, repeat('a', 64))", [id, facts(more)]);
        wanted.set(id, {
          id, name: "Sent proposal", version: 1, guests: 126, ...(guaranteed === undefined ? {} : { guestsGuaranteed: guaranteed }), ...(status === "accepted" ? { accepted: true } : {}),
        });
      }
      expect((await patch(b, { headcountGuaranteed: 118 })).statusCode).toBe(200);
      const response = await server.inject({ method: "GET", url: `/events/${b.eventId}/numbers`, headers: { authorization: `Bearer ${JSON.stringify(b.actor)}` } });
      const { proposals } = response.json<{ data: { keeps: { proposals: { id: string }[] } } }>().data.keeps;
      expect(new Map(proposals.map((sent) => [sent.id, sent]))).toEqual(wanted);
    });

    it("says what will follow a new number and what keeps the number it was sent or approved with, to the office alone", async () => {
      const b = await booked();
      const sent = randomUUID(), draft = randomUUID(), withdrawn = randomUUID(), approved = randomUUID(), reopened = randomUUID();
      const facts = (guestCount: number) => JSON.stringify({ schemaVersion: "venviewer.proposal-version.v1", facts: { eventDate: null, guestCount, occasion: null, roomName: null, roomSlug: null } });
      await pool.query(`INSERT INTO proposals (id, venue_id, event_id, title, status, current_version, sent_version, sent_at)
        VALUES ($1, $4, $5, 'Sent proposal', 'sent', 2, 1, now()), ($2, $4, $5, 'Draft proposal', 'draft', 1, NULL, NULL),
          ($3, $4, $5, 'Withdrawn proposal', 'withdrawn', 1, 1, now())`, [sent, draft, withdrawn, b.venueId, b.eventId]);
      await pool.query(`INSERT INTO proposal_versions (proposal_id, version, payload, source_hash)
        VALUES ($1, 1, $4, repeat('a', 64)), ($1, 2, $5, repeat('b', 64)), ($2, 1, $5, repeat('c', 64)), ($3, 1, $5, repeat('d', 64))`,
      [sent, draft, withdrawn, facts(118), facts(125)]);
      await db.insert(schema.configurations).values([approved, reopened].map((id) => ({
        id, venueId: b.venueId, spaceId: b.spaceId, userId: b.actor.id, name: id === approved ? "Dinner layout" : "Reopened layout", layoutStyle: "dinner-rounds",
        slug: `plan-${id}`, reviewStatus: id === approved ? "approved" : "draft", guestCount: 111,
      })));
      await db.insert(schema.eventConfigurationLinks).values([
        { eventId: b.eventId, configurationId: approved, linkType: "source_configuration" },
        { eventId: b.eventId, configurationId: approved, linkType: "approved_snapshot_source" },
        { eventId: b.eventId, configurationId: reopened, linkType: "variant_configuration" },
      ]);
      await db.insert(schema.configurationSheetSnapshots).values([
        { configurationId: approved, version: 1, payload: { config: { guestCount: 90 } }, sourceHash: "1".repeat(64), approvedAt: new Date(), approvedBy: b.actor.id },
        { configurationId: approved, version: 2, payload: { config: { guestCount: 116 } }, sourceHash: "2".repeat(64), approvedAt: new Date(), approvedBy: b.actor.id },
        { configurationId: approved, version: 3, payload: { config: { guestCount: 119 } }, sourceHash: "3".repeat(64) },
        { configurationId: reopened, version: 1, payload: { config: { guestCount: 95 } }, sourceHash: "4".repeat(64), approvedAt: new Date(), approvedBy: b.actor.id },
      ]);
      const read = (actor: Record<string, unknown>) => server.inject({ method: "GET", url: `/events/${b.eventId}/numbers`,
        headers: { authorization: `Bearer ${JSON.stringify(actor)}` } });

      const response = await read(b.actor);
      expect(response.statusCode, response.body).toBe(200);
      expect(response.json()).toEqual({ data: {
        numbers: { headcountGuaranteed: null, headcountExpected: 120, headcountSetFor: null },
        follows: {
          deal: { id: b.dealId, name: "Test dinner deal", guests: 120 },
          enquiries: [{ id: b.enquiryId, name: "Test enquiry", guests: 100 }],
          phases: [{ id: b.drinks, name: "Drinks", guests: null }, { id: b.dinner, name: "Dinner", guests: 120 }],
        },
        keeps: {
          phases: [{ id: b.ceremony, name: "Ceremony", guests: 80 }],
          proposals: [{ id: sent, name: "Sent proposal", version: 1, guests: 118 }],
          layouts: [{ id: approved, name: "Dinner layout", version: 2, guests: 116 }],
        },
        // The venue has named no department that is told its numbers (numbers-seen-postgres).
        departments: [],
      } });

      // And a new number leaves every one of them as it was.
      expect((await patch(b, { headcountExpected: 150 })).statusCode).toBe(200);
      const later = (await read(b.actor)).json<{ data: { keeps: unknown } }>();
      expect(later.data.keeps).toEqual(response.json<{ data: { keeps: unknown } }>().data.keeps);
      const layouts = await db.select({ guests: schema.configurations.guestCount }).from(schema.configurations)
        .where(inArray(schema.configurations.id, [approved, reopened]));
      expect(layouts).toEqual([{ guests: 111 }, { guests: 111 }]);

      const elsewhere = await fixture();
      expect((await read(elsewhere.actor)).statusCode).toBe(403);
      expect((await read({ ...b.actor, role: "hallkeeper" })).statusCode).toBe(403);
      await db.update(schema.events).set({ deletedAt: new Date() }).where(eq(schema.events.id, b.eventId));
      expect((await read(b.actor)).statusCode).toBe(404);
    });
  });
});
