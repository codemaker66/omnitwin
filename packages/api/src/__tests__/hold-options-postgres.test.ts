import { randomUUID } from "node:crypto";
import Fastify, { type FastifyInstance } from "fastify";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { and, asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ConvertEnquiryInput, CreateBookingInput } from "@omnitwin/types";
import * as schema from "../db/schema.js";
import { subscribe } from "../observability/event-bus.js";
import { bookingRoutes } from "../routes/bookings.js";
import { createBookingCore, transitionBookingCore, updateBookingCore, type MutationActor } from "../services/booking-mutations.js";
import { holdFromEnquiryCore } from "../services/enquiry-hold.js";
import { insertBoundBookings } from "../services/event-binding.js";

// ---------------------------------------------------------------------------
// What a new hold is told of its date (T-1031), on Goal 12's migrated
// disposable cluster:
//   - no second hold takes an option another already has for that time, two
//     made at once included;
//   - an enquiry withdrawn or declined while the drawer was open holds none;
//   - a hold made from an enquiry, asked for again after a lost answer, is the
//     first one again and never a second;
//   - and what any write to the Diary does beside that: who is told of it,
//     what it leaves alone, and what it refuses.
//
// Never loads .env or falls back to DATABASE_URL.
// ---------------------------------------------------------------------------

const target = process.env["VENVIEWER_PLATFORM_TEST_DATABASE_URL"];
if (target !== undefined) {
  const parsed = new URL(target);
  if (parsed.protocol !== "postgresql:" || parsed.hostname !== "127.0.0.1" || parsed.port !== "55477"
    || parsed.pathname !== "/venviewer_platform_test" || parsed.search || parsed.hash) {
    throw new Error("Hold option tests require the explicit disposable platform database");
  }
}

const EVENING = { startsAt: "2030-06-15T16:00:00.000Z", endsAt: "2030-06-15T22:00:00.000Z" };
const HYGIENE = { decisionAt: "2030-05-30T16:00:00.000Z", nextAction: "Call the client", nextActionDueAt: "2030-05-20T09:00:00.000Z" };

describe.skipIf(target === undefined)("the option a new hold takes, on migrated PostgreSQL", () => {
  const applicationName = `hold_options_${randomUUID()}`;
  let pool: Pool;
  let db: ReturnType<typeof drizzle<typeof schema>>;
  let server: FastifyInstance;

  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    pool = new Pool({ connectionString: target, application_name: applicationName, max: 8,
      options: "-c statement_timeout=10000 -c lock_timeout=8000" });
    expect((await pool.query<{ name: string }>("SELECT current_database() AS name")).rows[0]?.name)
      .toBe("venviewer_platform_test");
    db = drizzle(pool, { schema });
    server = Fastify();
    await server.register(bookingRoutes, { db, prefix: "/bookings" });
    await server.ready();
  });
  afterAll(async () => {
    await server?.close();
    await pool?.end();
  });

  async function venue() {
    const venueId = randomUUID(), spaceId = randomUUID(), saloonId = randomUUID(), userId = randomUUID();
    await db.insert(schema.venues).values({ id: venueId, name: "Trades Hall", slug: venueId, address: "Disposable fixture" });
    const outline = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 21 }, { x: 0, y: 21 }];
    await db.insert(schema.spaces).values([
      { id: spaceId, venueId, name: "Grand Hall", slug: "grand-hall", widthM: "10", lengthM: "21", heightM: "8", floorPlanOutline: outline },
      { id: saloonId, venueId, name: "Saloon", slug: "saloon", widthM: "10", lengthM: "21", heightM: "8", floorPlanOutline: outline },
    ]);
    await db.insert(schema.users).values({ id: userId, venueId, name: "Moira Stewart", email: `${userId}@example.test`, role: "staff" });
    const actor: MutationActor = { id: userId, venueId, role: "staff", platformRole: "none" };
    const hold = (title: string, over: Partial<CreateBookingInput> = {}): CreateBookingInput =>
      ({ venueId, spaceId, kind: "hold", title, ownerUserId: userId, rank: 1, ...EVENING, ...HYGIENE, ...over });
    const enquiry = async (name: string, state = "submitted", eventType = "wedding"): Promise<string> => {
      const id = randomUUID();
      await db.insert(schema.enquiries).values({ id, venueId, spaceId, name, email: `${id}@example.test`, state, eventType });
      return id;
    };
    const asked = (enquiryId: string, over: Partial<ConvertEnquiryInput> = {}): ConvertEnquiryInput =>
      ({ enquiryId, spaceId, ownerUserId: userId, rank: 1, ...EVENING, ...HYGIENE, ...over });
    return { venueId, spaceId, saloonId, actor, hold, enquiry, asked, bearer: `Bearer ${JSON.stringify({ ...actor, email: "fixture" })}` };
  }

  type Venue = Awaited<ReturnType<typeof venue>>;

  /** The venue's live holds, by option: "1 Fraser wedding". */
  async function ladder(venueId: string): Promise<string[]> {
    const rows = await db.select({ title: schema.bookings.title, rank: schema.bookings.rank }).from(schema.bookings)
      .where(and(eq(schema.bookings.venueId, venueId), eq(schema.bookings.kind, "hold"), eq(schema.bookings.status, "active")))
      .orderBy(asc(schema.bookings.rank), asc(schema.bookings.title));
    return rows.map((row) => `${String(row.rank)} ${row.title}`);
  }

  async function eventsOf(venueId: string): Promise<number> {
    return (await db.select({ id: schema.events.id }).from(schema.events).where(eq(schema.events.venueId, venueId))).length;
  }

  it("refuses an option another hold has for some of that time, names it and the next free one, and writes nothing", async () => {
    const v = await venue();
    expect((await createBookingCore(db, v.actor, v.hold("Fraser wedding"))).ok).toBe(true);
    expect((await createBookingCore(db, v.actor, v.hold("Guild dinner", { rank: 2 }))).ok).toBe(true);
    const events = await eventsOf(v.venueId);

    const late = { startsAt: "2030-06-15T21:00:00.000Z", endsAt: "2030-06-15T23:00:00.000Z" };
    expect(await createBookingCore(db, v.actor, v.hold("Late ceilidh", late))).toEqual({
      ok: false, status: 409, code: "OPTION_TAKEN", details: { next: 3 },
      error: "Fraser wedding already has 1st option for some or all of that time. The next free one is 3rd. Nothing was saved.",
    });
    expect(await ladder(v.venueId)).toEqual(["1 Fraser wedding", "2 Guild dinner"]);
    // Nor is an event left behind for a hold that was not made.
    expect(await eventsOf(v.venueId)).toBe(events);
  });

  it("takes the same option in another room, once the other ends, beside one released, and as a joint option", async () => {
    const v = await venue();
    const fraser = await createBookingCore(db, v.actor, v.hold("Fraser wedding"));
    if (!fraser.ok) throw new Error("the first hold was refused");
    const made = [
      await createBookingCore(db, v.actor, v.hold("Saloon dinner", { spaceId: v.saloonId })),
      await createBookingCore(db, v.actor, v.hold("Night ceilidh", { startsAt: EVENING.endsAt, endsAt: "2030-06-15T23:30:00.000Z" })),
    ];
    expect(made.map((result) => result.ok)).toEqual([true, true]);
    // Released, Fraser keeps the option in its record and no longer has it.
    expect((await transitionBookingCore(db, v.actor, fraser.booking.id, { toState: "released" })).ok).toBe(true);
    expect(await createBookingCore(db, v.actor, v.hold("Guild dinner"))).toMatchObject({ ok: true });
    expect(await createBookingCore(db, v.actor, v.hold("Joint dinner", { jointFlag: true }))).toMatchObject({ ok: true });
    // A confirmed booking has no option, and an interest none either.
    expect(await createBookingCore(db, v.actor, { ...v.hold("Only interest"), kind: "prospect", rank: undefined })).toMatchObject({ ok: true });
  });

  it("gives one place to one of two holds made at the same moment", async () => {
    const v = await venue();
    const results = await Promise.all(["Fraser wedding", "Guild dinner", "MacLeod wedding", "Robertson ceilidh"]
      .map((title) => createBookingCore(db, v.actor, v.hold(title))));
    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(results.filter((result) => !result.ok && result.code === "OPTION_TAKEN")).toHaveLength(3);
    expect(await ladder(v.venueId)).toHaveLength(1);
  });

  it.each([
    ["a new hold", (v: Venue) => Promise.resolve(() => createBookingCore(db, v.actor, v.hold("Guild dinner")))],
    ["interest made provisional", async (v: Venue) => {
      const interest = await createBookingCore(db, v.actor, { ...v.hold("Guild dinner"), kind: "prospect", rank: undefined });
      if (!interest.ok) throw new Error("The interest was refused");
      return () => transitionBookingCore(db, v.actor, interest.booking.id, { toState: "hold", hold: { ...HYGIENE, rank: 1 } });
    }],
    ["a hold made from an enquiry", async (v: Venue) => {
      const enquiryId = await v.enquiry("Jane MacLeod");
      return () => holdFromEnquiryCore(db, v.actor, v.asked(enquiryId));
    }],
  ] as const)("makes %s wait for a hold being written in that room, and then refuses its option", async (_what, prepare) => {
    const v = await venue();
    const ask = await prepare(v);
    const second = await db.transaction(async (tx) => {
      expect(await createBookingCore(tx, v.actor, v.hold("Fraser wedding"))).toMatchObject({ ok: true });
      // Not committed yet, so nobody else can read it: the second has to wait.
      const asked = ask();
      await expect.poll(async () => Number((await pool.query<{ count: string }>(
        "SELECT count(*)::text AS count FROM pg_stat_activity WHERE application_name = $1 AND wait_event_type = 'Lock'",
        [applicationName],
      )).rows[0]?.count), { timeout: 5000 }).toBe(1);
      return { asked };
    });
    expect(await second.asked).toMatchObject({ ok: false, status: 409, code: "OPTION_TAKEN", details: { next: 2 } });
    expect(await ladder(v.venueId)).toEqual(["1 Fraser wedding"]);
  });

  it("judges interest made provisional the same way, and leaves two holds free to swap places", async () => {
    const v = await venue();
    const fraser = await createBookingCore(db, v.actor, v.hold("Fraser wedding"));
    const interest = await createBookingCore(db, v.actor, { ...v.hold("MacLeod wedding"), kind: "prospect", rank: undefined });
    if (!fraser.ok || !interest.ok) throw new Error("the fixture was refused");
    const hold = { ...HYGIENE, rank: 1 };
    expect(await transitionBookingCore(db, v.actor, interest.booking.id, { toState: "hold", hold }))
      .toMatchObject({ ok: false, status: 409, code: "OPTION_TAKEN", details: { next: 2 } });
    const [still] = await db.select().from(schema.bookings).where(eq(schema.bookings.id, interest.booking.id));
    expect(still).toMatchObject({ kind: "prospect", eventId: null });

    expect(await transitionBookingCore(db, v.actor, interest.booking.id, { toState: "hold", hold: { ...hold, rank: 2 } })).toMatchObject({ ok: true });
    expect(await updateBookingCore(db, v.actor, fraser.booking.id, { rank: 2 })).toMatchObject({ ok: true });
    expect(await updateBookingCore(db, v.actor, interest.booking.id, { rank: 1 })).toMatchObject({ ok: true });
    expect(await ladder(v.venueId)).toEqual(["1 MacLeod wedding", "2 Fraser wedding"]);
  });

  it("judges a hold made from an enquiry the same way", async () => {
    const v = await venue();
    expect((await createBookingCore(db, v.actor, v.hold("Fraser wedding"))).ok).toBe(true);
    const enquiryId = await v.enquiry("Jane MacLeod");
    expect(await holdFromEnquiryCore(db, v.actor, v.asked(enquiryId))).toMatchObject({ ok: false, status: 409, code: "OPTION_TAKEN", details: { next: 2 } });
    expect(await holdFromEnquiryCore(db, v.actor, v.asked(enquiryId, { rank: 2 }))).toMatchObject({ ok: true, status: 201 });
    expect(await ladder(v.venueId)).toEqual(["1 Fraser wedding", "2 Jane MacLeod — Wedding"]);
  });

  // An enquiry's occasion may be 100 characters long, a booking's 80: the
  // hold was refused by the database, and the desk was told only that it failed.
  it("holds a date for a guest whose own words for the occasion are longer than a booking keeps", async () => {
    const v = await venue();
    const occasion = "Golden wedding of my grandparents, with a ceilidh and a surprise visit from their bridesmaid";
    expect(occasion.length).toBeGreaterThan(80);
    const enquiryId = await v.enquiry("Jane MacLeod", "submitted", ` ${occasion}`);
    const held = await holdFromEnquiryCore(db, v.actor, v.asked(enquiryId, { title: "MacLeod golden wedding" }));
    expect(held).toMatchObject({ ok: true, status: 201 });
    const [row] = await db.select({ bookingKeeps: schema.bookings.eventType, eventKeeps: schema.events.eventType })
      .from(schema.bookings).innerJoin(schema.events, eq(schema.events.id, schema.bookings.eventId))
      .where(eq(schema.bookings.venueId, v.venueId));
    expect(row).toEqual({ bookingKeeps: occasion.slice(0, 80), eventKeeps: occasion.slice(0, 80) });
    // The guest's own words stand on the enquiry as they were sent.
    const [asSent] = await db.select({ eventType: schema.enquiries.eventType }).from(schema.enquiries).where(eq(schema.enquiries.id, enquiryId));
    expect(asSent?.eventType).toBe(` ${occasion}`);
  });

  // Somebody who rang and gave neither a name nor an email is known by the
  // number they rang from (T-1024). The hold and the viewing say whom to ring
  // back; the event the hold makes, which others read, says neither.
  it.each([
    ["the number stands for the name", "07700 900123"],
    ["the name is blank", ""],
  ])("holds a date for somebody who left only a number, and keeps the number off the event: %s", async (_shape, name) => {
    const v = await venue();
    const number = "07700 900123";
    const enquiryId = await v.enquiry(name);
    await db.update(schema.enquiries).set({ email: null, guestPhone: number }).where(eq(schema.enquiries.id, enquiryId));

    const held = await holdFromEnquiryCore(db, v.actor, v.asked(enquiryId));
    expect(held).toMatchObject({ ok: true, status: 201, booking: { title: `${number} — Wedding` } });
    const made = await db.select({ name: schema.events.name, clientName: schema.events.clientName })
      .from(schema.events).where(eq(schema.events.venueId, v.venueId));
    expect(made).toEqual([{ name: "Wedding, 15 June 2030", clientName: null }]);

    const viewing = await server.inject({ method: "POST", url: "/bookings/viewings", headers: { authorization: v.bearer },
      payload: { enquiryId, spaceId: v.saloonId, startsAt: "2030-05-02T10:00:00.000Z", endsAt: "2030-05-02T10:30:00.000Z" } });
    expect(viewing.statusCode, viewing.body).toBe(201);
    expect(viewing.json<{ data: { title: string } }>().data.title).toBe(number);
  });

  it.each([
    ["withdrawn", "has been withdrawn"],
    ["rejected", "has been declined"],
    ["archived", "has been closed"],
    ["draft", "has not been sent yet"],
  ])("holds no date for an enquiry that is %s by the time Save is pressed", async (state, words) => {
    const v = await venue();
    const enquiryId = await v.enquiry("Jane MacLeod", state);
    const events = await eventsOf(v.venueId);
    const reply = await server.inject({ method: "POST", url: "/bookings/from-enquiry", headers: { authorization: v.bearer }, payload: v.asked(enquiryId) });
    expect(reply.statusCode).toBe(409);
    expect(reply.json<unknown>()).toEqual({
      error: `This enquiry ${words}, so no date was held for it.`, code: "ENQUIRY_CLOSED", details: { state },
    });
    expect(await ladder(v.venueId)).toEqual([]);
    expect(await eventsOf(v.venueId)).toBe(events);
  });

  it("waits for a withdrawal under way, and then holds no date", async () => {
    const v = await venue();
    const enquiryId = await v.enquiry("Jane MacLeod");
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("UPDATE enquiries SET state = 'withdrawn' WHERE id = $1", [enquiryId]);
      const held = holdFromEnquiryCore(db, v.actor, v.asked(enquiryId));
      await expect.poll(async () => Number((await pool.query<{ count: string }>(
        "SELECT count(*)::text AS count FROM pg_stat_activity WHERE application_name = $1 AND wait_event_type = 'Lock'",
        [applicationName],
      )).rows[0]?.count), { timeout: 5000 }).toBe(1);
      await client.query("COMMIT");
      expect(await held).toMatchObject({ ok: false, status: 409, code: "ENQUIRY_CLOSED" });
    } finally {
      client.release();
    }
    expect(await ladder(v.venueId)).toEqual([]);
  });

  it("answers a hold asked for again with the first one, refusals too, and never makes a second", async () => {
    const v = await venue();
    const enquiryId = await v.enquiry("Jane MacLeod");
    const ask = (key: string, payload: ConvertEnquiryInput) => server.inject({ method: "POST", url: "/bookings/from-enquiry",
      headers: { authorization: v.bearer, "idempotency-key": key }, payload });
    const key = randomUUID();
    // Joint, so the option alone would let a second one stand.
    const payload = v.asked(enquiryId, { jointFlag: true });
    const made = await ask(key, payload);
    expect(made.statusCode).toBe(201);
    expect(made.headers["idempotency-replay"]).toBe("false");
    const again = await ask(key, payload);
    expect(again.statusCode).toBe(201);
    expect(again.headers["idempotency-replay"]).toBe("true");
    expect(again.json<{ data: { id: string } }>().data.id).toBe(made.json<{ data: { id: string } }>().data.id);
    expect(await ladder(v.venueId)).toHaveLength(1);

    // At the same moment, from two presses.
    const twice = randomUUID(), other = await v.enquiry("Iain Fraser");
    const replies = await Promise.all([ask(twice, v.asked(other, { rank: 2 })), ask(twice, v.asked(other, { rank: 2 }))]);
    expect(new Set(replies.map((reply) => reply.json<{ data: { id: string } }>().data.id)).size).toBe(1);
    expect(await ladder(v.venueId)).toHaveLength(2);

    const refusedKey = randomUUID(), closed = await v.enquiry("Ailsa Grant", "withdrawn");
    expect((await ask(refusedKey, v.asked(closed, { rank: 3 }))).json<unknown>()).toMatchObject({ code: "ENQUIRY_CLOSED", details: { state: "withdrawn" } });
    const replayed = await ask(refusedKey, v.asked(closed, { rank: 3 }));
    expect(replayed.statusCode).toBe(409);
    expect(replayed.json<unknown>()).toMatchObject({ code: "ENQUIRY_CLOSED" });
  });

  it("keeps another venue's enquiry, its hold and its record from a stranger", async () => {
    const v = await venue(), stranger = await venue();
    const enquiryId = await v.enquiry("Jane MacLeod");
    const key = randomUUID();
    const ask = (authorization: string, headers: Record<string, string> = {}) => server.inject({ method: "POST", url: "/bookings/from-enquiry",
      headers: { authorization, ...headers }, payload: v.asked(enquiryId) });
    expect((await ask(stranger.bearer)).statusCode).toBe(403);
    expect((await ask(stranger.bearer, { "idempotency-key": key })).statusCode).toBe(403);
    expect((await ask(v.bearer, { "idempotency-key": key })).statusCode).toBe(201);
    const nosy = await ask(stranger.bearer, { "idempotency-key": key });
    expect(nosy.statusCode).toBe(403);
    expect(nosy.body).not.toContain("MacLeod");
    // Another enquiry of the stranger's own, under a key already used here.
    const own = await stranger.enquiry("Ailsa Grant");
    const collided = await server.inject({ method: "POST", url: "/bookings/from-enquiry",
      headers: { authorization: stranger.bearer, "idempotency-key": key }, payload: stranger.asked(own) });
    expect(collided.statusCode).toBe(403);
    expect(collided.body).not.toContain("MacLeod");
    expect((await ask(v.bearer, { "idempotency-key": "not-a-key" })).statusCode).toBe(400);
  });

  describe("any write to the Diary", () => {
    const send = (v: Venue, method: "POST" | "PATCH", path: string, payload: object, headers: Record<string, string> = {}) =>
      server.inject({ method, url: `/bookings${path}`, headers: { authorization: v.bearer, ...headers }, payload });
    const made = async (v: Venue, input: CreateBookingInput): Promise<string> => {
      const result = await createBookingCore(db, v.actor, input);
      if (!result.ok) throw new Error(`${input.title} was refused: ${result.code}`);
      return result.booking.id;
    };
    async function stored(id: string) {
      const [row] = await db.select().from(schema.bookings).where(eq(schema.bookings.id, id));
      if (row === undefined) throw new Error("No such booking is stored");
      return row;
    }

    it("is told to every open Diary once it is stored (T-497), and one refused is told to none", async () => {
      const v = await venue();
      // Each word of a change, with the booking as it is stored. A writer gives its connection back once it has
      // stored what it wrote, so none may be at work when the word goes out.
      const told: Promise<string>[] = [];
      const stop = subscribe("diary.changed", { name: "hold-options-postgres", handle: ({ venueId, kind, bookingId }) => {
        const early = pool.totalCount > pool.idleCount ? ", told before it was stored" : "";
        if (venueId === v.venueId) told.push(stored(bookingId).then((row) => `${kind}: ${row.kind} ${row.title}${early}`));
      } });
      const write: typeof send = async (...sent) => { const reply = await send(...sent); await Promise.all(told); return reply; };
      try {
        const fraser = await write(v, "POST", "", v.hold("Fraser wedding"));
        const { id } = fraser.json<{ data: { id: string } }>().data;
        const enquiryId = await v.enquiry("Jane MacLeod");
        const replies = [
          fraser,
          await write(v, "PATCH", `/${id}`, { title: "Fraser and Grant wedding" }),
          await write(v, "PATCH", `/${id}`, { notes: "Doors at 17:00" }, { "idempotency-key": randomUUID() }),
          await write(v, "POST", `/${id}/transition`, { toState: "ink" }),
          await write(v, "POST", "/from-enquiry", v.asked(enquiryId, { spaceId: v.saloonId })),
          await write(v, "POST", "/viewings", { enquiryId, startsAt: "2030-05-02T10:00:00.000Z", endsAt: "2030-05-02T10:30:00.000Z" }),
        ];
        expect(replies.map((reply) => reply.statusCode)).toEqual([201, 200, 200, 200, 201, 201]);
        const changes = [
          "booking.created: hold Fraser wedding",
          "booking.updated: hold Fraser and Grant wedding",
          "booking.updated: hold Fraser and Grant wedding",
          "booking.transitioned: ink Fraser and Grant wedding",
          "enquiry.converted: hold Jane MacLeod — Wedding",
          "booking.created: viewing Jane MacLeod",
        ];
        expect(await Promise.all(told)).toEqual(changes);

        const refused = [
          await send(v, "POST", "", v.hold("Guild dinner", { spaceId: v.saloonId })),
          await send(v, "PATCH", `/${id}`, { eventId: null }),
          await send(v, "POST", `/${id}/transition`, { toState: "released" }),
          await send(v, "POST", "/from-enquiry", v.asked(enquiryId, { spaceId: v.saloonId })),
          await send(v, "POST", "/viewings", { enquiryId, startsAt: "2030-05-02T10:00:00.000Z", endsAt: "2030-05-02T11:00:00.000Z" }),
        ];
        expect(refused.map((reply) => reply.statusCode)).toEqual([409, 400, 400, 409, 409]);
        // Nor does the writer itself say anything: whoever calls it does, once it is stored.
        expect((await updateBookingCore(db, v.actor, id, { notes: "Doors at 18:00" })).ok).toBe(true);
        expect(told).toHaveLength(changes.length);
      } finally {
        stop();
      }
    });

    it("holds no date for an enquiry when a manager, sales, the hallkeeper or a client asks, and one when an admin does", async () => {
      const v = await venue();
      const enquiryId = await v.enquiry("Jane MacLeod");
      const ask = async (role: string) => (await send(v, "POST", "/from-enquiry", v.asked(enquiryId),
        { authorization: `Bearer ${JSON.stringify({ ...v.actor, role, email: "fixture" })}` })).statusCode;
      for (const role of ["manager", "sales", "hallkeeper", "client"]) expect(await ask(role), role).toBe(403);
      expect(await ladder(v.venueId)).toEqual([]);
      expect(await ask("admin")).toBe(201);
    });

    it.each(["submitted", "approved"])("leaves an enquiry that is %s as it stands when a date is held and a viewing booked for it, and says whose the hold is", async (state) => {
      const v = await venue();
      const enquiryId = await v.enquiry("Jane MacLeod", state);
      const reply = await send(v, "POST", "/from-enquiry", v.asked(enquiryId));
      expect(reply.statusCode, reply.body).toBe(201);
      const { data } = reply.json<{ data: { id: string; eventId: string | null } }>();
      expect(data).toMatchObject({ kind: "hold", state: "hold", venueId: v.venueId, enquiryId });
      expect(data.eventId).not.toBeNull();
      expect((await stored(data.id)).eventId).toBe(data.eventId);
      const viewing = await send(v, "POST", "/viewings", { enquiryId, startsAt: "2030-05-02T10:00:00.000Z", endsAt: "2030-05-02T10:30:00.000Z" });
      expect(viewing.statusCode, viewing.body).toBe(201);
      const [asked] = await db.select({ state: schema.enquiries.state }).from(schema.enquiries).where(eq(schema.enquiries.id, enquiryId));
      expect(asked?.state).toBe(state);
      expect(await db.select().from(schema.enquiryStatusHistory).where(eq(schema.enquiryStatusHistory.enquiryId, enquiryId))).toEqual([]);
    });

    it("leaves no event behind when an enquiry's hold cannot be stored", async () => {
      const v = await venue();
      // An option number the database refuses, after the event for the hold was made.
      expect(await holdFromEnquiryCore(db, v.actor, v.asked(await v.enquiry("Jane MacLeod"), { rank: 0 })))
        .toMatchObject({ ok: false, status: 400, code: "BOOKING_INTEGRITY_VIOLATION" });
      expect(await eventsOf(v.venueId)).toBe(0);
    });

    it("names a viewing by the guest's email when their name is blank, cut at 200 characters", async () => {
      const v = await venue();
      const enquiryId = await v.enquiry("   ");
      const email = `${"x".repeat(190)}@example.test`;
      expect(email).toHaveLength(203);
      await db.update(schema.enquiries).set({ email }).where(eq(schema.enquiries.id, enquiryId));
      const reply = await send(v, "POST", "/viewings", { enquiryId, startsAt: "2030-05-02T10:00:00.000Z", endsAt: "2030-05-02T10:30:00.000Z" });
      expect(reply.statusCode, reply.body).toBe(201);
      expect(reply.json<{ data: { title: string } }>().data.title).toBe(`${"x".repeat(190)}@example.t`);
    });

    it("takes interest off its event only when it is told to", async () => {
      const v = await venue();
      const { eventId } = await stored(await made(v, v.hold("Fraser wedding")));
      if (eventId === null) throw new Error("the hold has no event");
      const id = await made(v, { venueId: v.venueId, spaceId: v.saloonId, kind: "prospect", title: "Drinks beforehand", eventId, ...EVENING });
      const eventAfter = async (patch: object) => (await send(v, "PATCH", `/${id}`, patch)).json<{ data: { eventId: string | null } }>().data.eventId;
      expect(await eventAfter({ title: "Drinks before the wedding" })).toBe(eventId);
      expect(await eventAfter({ eventId: null })).toBeNull();
      expect((await stored(id)).eventId).toBeNull();
    });

    it.each(["decisionAt", "ownerUserId", "nextAction", "nextActionDueAt"] as const)("refuses an edit that leaves a live hold without its %s", async (field) => {
      const v = await venue();
      const id = await made(v, v.hold("Fraser wedding"));
      // As a hold stored before the rule may stand.
      await db.update(schema.bookings).set({ [field]: null }).where(eq(schema.bookings.id, id));
      const refused = await send(v, "PATCH", `/${id}`, { notes: "The client called back" });
      expect(refused.statusCode).toBe(400);
      expect(refused.json<unknown>()).toMatchObject({ code: "HOLD_HYGIENE_REQUIRED", details: [field] });
      expect((await stored(id)).notes).toBeNull();
      const given = { ...HYGIENE, ownerUserId: v.actor.id }[field];
      expect((await send(v, "PATCH", `/${id}`, { notes: "The client called back", [field]: given })).statusCode).toBe(200);
    });

    it("refuses an edit of a booking that has left the Diary, and says that it has", async () => {
      const v = await venue();
      const id = await made(v, v.hold("Fraser wedding"));
      expect((await send(v, "POST", `/${id}/transition`, { toState: "released" })).statusCode).toBe(200);
      const late = await send(v, "PATCH", `/${id}`, { title: "Grant wedding" });
      expect(late.statusCode).toBe(409);
      expect(late.json<unknown>()).toMatchObject({ code: "BOOKING_NOT_ACTIVE" });
      expect((await stored(id)).title).toBe("Fraser wedding");
    });

    it("answers a confirmation that came second in words, and leaves the hold provisional", async () => {
      const v = await venue();
      const id = await made(v, v.hold("Fraser wedding"));
      await made(v, { venueId: v.venueId, spaceId: v.spaceId, kind: "ink", title: "Guild dinner", ...EVENING });
      const late = await send(v, "POST", `/${id}/transition`, { toState: "ink" });
      expect(late.statusCode).toBe(409);
      expect(late.json<unknown>()).toEqual({
        code: "INK_SLOT_TAKEN",
        error: "That slot has just been confirmed for this room — the first to confirm wins. Offer the client the next best available option.",
      });
      expect(await stored(id)).toMatchObject({ kind: "hold", status: "active", rank: 1 });
    });

    it("may be owned by a manager, who reads the booking like the rest of the venue's team; a stranger reads none", async () => {
      const v = await venue(), stranger = await venue();
      const managerId = randomUUID();
      await db.insert(schema.users).values({ id: managerId, venueId: v.venueId, name: "Callum Reid", email: `${managerId}@example.test`, role: "manager" });
      const id = await made(v, v.hold("Fraser wedding", { ownerUserId: managerId }));
      const read = (authorization: string) => server.inject({ method: "GET", url: `/bookings/${id}`, headers: { authorization } });
      for (const role of ["staff", "admin", "manager", "sales", "hallkeeper"]) {
        const answer = await read(`Bearer ${JSON.stringify({ ...v.actor, role, email: "fixture" })}`);
        expect(answer.statusCode, role).toBe(200);
        expect(answer.json<unknown>(), role).toMatchObject({ data: { id, ownerUserId: managerId } });
      }
      for (const authorization of [stranger.bearer, `Bearer ${JSON.stringify({ ...v.actor, role: "client", email: "fixture" })}`]) {
        const refused = await read(authorization);
        expect(refused.statusCode).toBe(403);
        expect(refused.body).not.toContain("Fraser");
      }
    });

    it("waits for a room's holds one after another by id, takes none behind the one it waits for, and of two who release one hold at once lets one do it", async () => {
      const v = await venue();
      const [low = "", high = ""] = [randomUUID(), randomUUID()].sort();
      // Stored the other way round, so the order they lie in is not the order asked for.
      await insertBoundBookings(db, [high, low].map((id, index) => ({
        id, venueId: v.venueId, spaceId: v.spaceId, kind: "hold", title: `Hold ${String(index + 1)}`, rank: index + 1, ownerUserId: v.actor.id,
        startsAt: new Date(EVENING.startsAt), endsAt: new Date(EVENING.endsAt), nextAction: HYGIENE.nextAction,
        decisionAt: new Date(HYGIENE.decisionAt), nextActionDueAt: new Date(HYGIENE.nextActionDueAt),
      })));
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT id FROM bookings WHERE id = $1 FOR UPDATE", [low]);
        const released = Promise.all([1, 2].map(() => transitionBookingCore(db, v.actor, high, { toState: "released" })));
        await expect.poll(async () => Number((await pool.query<{ count: string }>(
          "SELECT count(*)::text AS count FROM pg_stat_activity WHERE application_name = $1 AND wait_event_type = 'Lock'",
          [applicationName],
        )).rows[0]?.count), { timeout: 5000 }).toBe(2);
        // Both presses wait for the first hold or for each other, and the second hold is still anybody's.
        expect((await pool.query("SELECT id FROM bookings WHERE id = $1 FOR UPDATE NOWAIT", [high])).rows).toEqual([{ id: high }]);
        await client.query("COMMIT");
        expect((await released).map((result) => (result.ok ? "done" : result.code)).sort()).toEqual(["BOOKING_STATE_CHANGED", "done"]);
      } finally {
        // Closed, not handed back: a failure above leaves it inside its transaction.
        client.release(true);
      }
      expect(await stored(low)).toMatchObject({ status: "active", rank: 1 });
      expect(await db.select({ toState: schema.bookingStatusHistory.toState }).from(schema.bookingStatusHistory)
        .where(eq(schema.bookingStatusHistory.bookingId, high))).toEqual([{ toState: "released" }]);
    });
  });
});
