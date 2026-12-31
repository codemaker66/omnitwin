import Fastify, { type FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BOOKING_EXIT_STATES, SUPPLIER_ARRIVAL_STAY_MS, type SupplierArrival } from "@omnitwin/types";
import * as schema from "../db/schema.js";
import { supplierArrivalRoutes } from "../routes/supplier-arrivals.js";
import { transitionBookingCore, updateBookingCore, type MutationActor } from "../services/booking-mutations.js";
import { insertBoundBookings } from "../services/event-binding.js";
import { getEventDayOpsBoard, loadEventForOpsBoard } from "../services/event-day-ops.js";
import { clearLapsedSupplierContacts } from "../services/supplier-arrival-retention.js";
import { listEventArrivals, moveArrivalsWithBooking } from "../services/supplier-arrivals.js";
import { proposeWindowCore } from "../services/window-proposals.js";

// ---------------------------------------------------------------------------
// Supplier arrivals (T-692) on the migrated disposable platform database:
//   - the office adds a supplier to one of its bookings; the floor reads the
//     day's arrivals and marks each one arrived and gone, first tap winning;
//   - the floor cannot plan them, a change from an old copy is refused, and
//     of two changes from one copy exactly one lands; a Save sent again with
//     its key adds once;
//   - another venue reads, changes and marks nothing, and its booking cannot
//     be named, not even by a direct insert; an arrival far from its booking
//     is refused, a collection the morning after is not;
//   - a Diary move or a proposal carries the arrivals not yet marked, across
//     a change of the clocks too (one running through the change night, moved
//     by its times, by its start's move), while a supplier marked in stays on
//     the day they came; an add waits for a move or an exit of its booking
//     and is judged against where it left the booking;
//   - a booking off the Diary takes its suppliers off the board, except
//     anyone marked in and not out, who can still be marked gone;
//   - a supplier marked in is not removed until the tap is taken back; a tap
//     belongs to the day; every mark, undo and removal is in the history;
//   - the event-day board of a booking's event lists its suppliers in the
//     order they are due, follows the door, shows no contact and no note, and
//     shows no other event's, no other venue's, and none the Day Board lets go;
//   - the table holds its own rules, and a year after the booking ends the
//     clean-up clears the contact and note, and only those.
// Never reads DATABASE_URL or an env file.
// ---------------------------------------------------------------------------

const target = process.env["VENVIEWER_PLATFORM_TEST_DATABASE_URL"];
if (target !== undefined) {
  const parsed = new URL(target);
  if (parsed.protocol !== "postgresql:" || parsed.hostname !== "127.0.0.1" || parsed.port !== "55477"
    || parsed.pathname !== "/venviewer_platform_test" || parsed.search || parsed.hash) {
    throw new Error("Supplier arrival tests require the explicit disposable platform database");
  }
}

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

/** 18:00 UTC on a day `days` from now. */
function evening(days: number): Date {
  const day = new Date(Date.now() + days * DAY);
  return new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), 18, 0, 0));
}

interface Called {
  readonly status: number;
  readonly data: unknown;
  readonly code: string | undefined;
  /** The idempotency-replay header, when the answer carried one. */
  readonly replay: string | undefined;
}

/** Whether a promise settles within `ms`: a request waiting on a lock does not. */
function settlesWithin(promise: Promise<unknown>, ms: number): Promise<boolean> {
  return Promise.race([
    promise.then(() => true, () => true),
    new Promise<boolean>((done) => { setTimeout(() => { done(false); }, ms); }),
  ]);
}

/** A gate a transaction waits at, so a test decides when it commits. */
function gate(): { readonly entered: Promise<void>; readonly enter: () => void; readonly open: Promise<void>; readonly release: () => void } {
  let enter: () => void = () => undefined;
  let release: () => void = () => undefined;
  const entered = new Promise<void>((resolve) => { enter = resolve; });
  const open = new Promise<void>((resolve) => { release = resolve; });
  return { entered, enter, open, release };
}

/** The SQLSTATE a statement fails with, or null when it succeeds. */
async function sqlState(work: Promise<unknown>): Promise<string | null> {
  try {
    await work;
    return null;
  } catch (error) {
    const code = (error as { readonly code?: unknown }).code;
    return typeof code === "string" ? code : "no code";
  }
}

describe.skipIf(target === undefined)("supplier arrivals, on migrated PostgreSQL", () => {
  let pool: Pool;
  let db: ReturnType<typeof drizzle<typeof schema>>;
  let server: FastifyInstance;

  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    pool = new Pool({ connectionString: target, application_name: `supplier_arrivals_${randomUUID()}`, max: 6,
      options: "-c statement_timeout=10000 -c lock_timeout=8000" });
    expect((await pool.query<{ name: string }>("SELECT current_database() AS name")).rows[0]?.name).toBe("venviewer_platform_test");
    db = drizzle(pool, { schema });
    server = Fastify();
    await server.register(supplierArrivalRoutes, { db, prefix: "/venues" });
    await server.ready();
  }, 60_000);

  afterAll(async () => {
    await server?.close();
    await pool?.end();
  });

  async function fixture() {
    const venueId = randomUUID(), otherVenueId = randomUUID(), hallId = randomUUID(), otherHallId = randomUUID();
    const people = { admin: randomUUID(), hallkeeper: randomUUID(), porter: randomUUID(), other: randomUUID(), otherAdmin: randomUUID() };
    await db.insert(schema.venues).values([
      { id: venueId, name: "TEST ONLY arrivals", slug: venueId, address: "Disposable fixture", timezone: "Europe/London" },
      { id: otherVenueId, name: "TEST ONLY another venue", slug: otherVenueId, address: "Disposable fixture", timezone: "Europe/London" },
    ]);
    const outline = [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 20 }, { x: 0, y: 20 }];
    await db.insert(schema.spaces).values([
      { id: hallId, venueId, name: "Grand Hall", slug: "grand-hall", widthM: "20", lengthM: "20", heightM: "6", floorPlanOutline: outline },
      { id: otherHallId, venueId: otherVenueId, name: "Their hall", slug: "their-hall", widthM: "20", lengthM: "20", heightM: "6", floorPlanOutline: outline },
    ]);
    await db.insert(schema.users).values([
      { id: people.admin, venueId, name: "Elaine", email: `${people.admin}@arrivals.invalid`, role: "admin" },
      { id: people.hallkeeper, venueId, name: "Jamie", email: `${people.hallkeeper}@arrivals.invalid`, role: "hallkeeper" },
      { id: people.porter, venueId, name: "Ngozi", email: `${people.porter}@arrivals.invalid`, role: "hallkeeper" },
      { id: people.other, venueId: otherVenueId, name: "Elsewhere", email: `${people.other}@arrivals.invalid`, role: "hallkeeper" },
      { id: people.otherAdmin, venueId: otherVenueId, name: "Their admin", email: `${people.otherAdmin}@arrivals.invalid`, role: "admin" },
    ]);
    const start = evening(4);
    const [dinner, theirs] = await insertBoundBookings(db, [
      { venueId, spaceId: hallId, kind: "ink", title: "TEST ONLY wedding dinner", eventType: "wedding", createdBy: people.admin,
        startsAt: start, endsAt: new Date(start.getTime() + 6 * HOUR) },
      { venueId: otherVenueId, spaceId: otherHallId, kind: "ink", title: "TEST ONLY their dinner", eventType: "dinner", createdBy: people.otherAdmin,
        startsAt: start, endsAt: new Date(start.getTime() + 6 * HOUR) },
    ]);
    if (dinner === undefined || theirs === undefined) throw new Error("bookings not made");
    return { venueId, otherVenueId, people, start, dinner, theirs };
  }

  type Fixture = Awaited<ReturnType<typeof fixture>>;
  type Who = keyof Fixture["people"];

  function as(f: Fixture, who: Who): { authorization: string } {
    const id = f.people[who];
    const role = who === "admin" || who === "otherAdmin" ? "admin" : "hallkeeper";
    const venueId = who === "other" || who === "otherAdmin" ? f.otherVenueId : f.venueId;
    const name = { admin: "Elaine", hallkeeper: "Jamie", porter: "Ngozi", other: "Elsewhere", otherAdmin: "Their admin" }[who];
    return { authorization: `Bearer ${JSON.stringify({ id, email: `${id}@arrivals.invalid`, name, role, platformRole: "none", venueId })}` };
  }

  /** The office's own account, as the Diary's cores take it. */
  function office(f: Fixture): MutationActor {
    return { id: f.people.admin, venueId: f.venueId, role: "admin", platformRole: "none" };
  }

  /** Waits until `count` statements of this suite's pool are waiting on a lock. */
  async function waitingOnLocks(count: number): Promise<void> {
    await expect.poll(async () => Number((await pool.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM pg_stat_activity WHERE application_name = current_setting('application_name') AND wait_event_type = 'Lock'",
    )).rows[0]?.count), { timeout: 5000 }).toBe(count);
  }

  /**
   * A Diary move of a booking in the order updateBookingCore makes it: the
   * booking FOR UPDATE, then its arrivals moved with the whole booking by
   * `deltaMs` (the service's own moveArrivalsWithBooking), then the commit. It
   * holds the booking until `moveOn` is called, so a test decides what meets
   * it there.
   */
  async function diaryMoveHolding(bookingId: string, deltaMs: number): Promise<{ readonly moveOn: () => void; readonly done: Promise<void> }> {
    const held = gate();
    const done = db.transaction(async (tx) => {
      const [from] = await tx.select({ startsAt: schema.bookings.startsAt, endsAt: schema.bookings.endsAt })
        .from(schema.bookings).where(eq(schema.bookings.id, bookingId)).for("update");
      if (from === undefined) throw new Error("booking not found");
      held.enter();
      await held.open;
      await moveArrivalsWithBooking(tx, bookingId, from, {
        startsAt: new Date(from.startsAt.getTime() + deltaMs), endsAt: new Date(from.endsAt.getTime() + deltaMs),
      });
    });
    // Its outcome is read with allSettled; this only keeps a failure from going unhandled meanwhile.
    done.catch(() => undefined);
    await held.entered;
    return { moveOn: held.release, done };
  }

  async function call(
    f: Fixture,
    who: Who,
    method: "GET" | "POST" | "PATCH" | "DELETE",
    url: string,
    payload?: Record<string, unknown>,
    headers: Record<string, string> = {},
  ): Promise<Called> {
    const response = await server.inject({ method, url, headers: { ...as(f, who), ...headers }, ...(payload === undefined ? {} : { payload }) });
    const body = response.body === "" ? {} : response.json<{ data?: unknown; code?: string }>();
    const replay = response.headers["idempotency-replay"];
    return { status: response.statusCode, data: body.data, code: body.code, replay: typeof replay === "string" ? replay : undefined };
  }

  function arrival(f: Fixture, overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      bookingId: f.dinner.id, supplierName: "  Thistle & Fern Flowers ", category: "florist",
      arrivesAt: new Date(f.start.getTime() - 6 * HOUR).toISOString(), leavesBy: new Date(f.start.getTime() - 5 * HOUR).toISOString(),
      entrance: "the Saloon's side door", contact: "Morven", note: "", ...overrides,
    };
  }

  function window(f: Fixture, fromOffset = -DAY, toOffset = DAY): string {
    return `from=${encodeURIComponent(new Date(f.start.getTime() + fromOffset).toISOString())}&to=${encodeURIComponent(new Date(f.start.getTime() + toOffset).toISOString())}`;
  }

  /** A day either side of an instant, as the board reads. */
  function around(at: Date): string {
    return `from=${encodeURIComponent(new Date(at.getTime() - DAY).toISOString())}&to=${encodeURIComponent(new Date(at.getTime() + DAY).toISOString())}`;
  }

  function ids(called: Called): readonly string[] {
    return (called.data as SupplierArrival[]).map((item) => item.id);
  }

  async function stored(id: string) {
    const [row] = await db.select().from(schema.bookingSupplierArrivals).where(eq(schema.bookingSupplierArrivals.id, id));
    if (row === undefined) throw new Error("arrival not stored");
    return row;
  }

  /** An arrival row straight into the table, as a seed or a manual fix would write it. */
  function insertRow(columns: Record<string, unknown>) {
    const names = Object.keys(columns);
    return pool.query<{ id: string }>(
      `INSERT INTO booking_supplier_arrivals (${names.join(", ")}) VALUES (${names.map((_, index) => `$${String(index + 1)}`).join(", ")}) RETURNING id`,
      Object.values(columns),
    );
  }

  /** Tonight's supplier for the booking starting in two hours: their door is today's. */
  async function dueTonight(f: Fixture, supplierName = "Thistle & Fern Flowers") {
    const tonight = await fixtureTonight(f);
    const made = await call(f, "admin", "POST", `/venues/${f.venueId}/supplier-arrivals`, arrival(f, {
      bookingId: tonight.id, supplierName, arrivesAt: new Date(tonight.startsAt.getTime() - HOUR).toISOString(), leavesBy: null,
    }));
    expect(made.status).toBe(201);
    return { tonight, made: made.data as SupplierArrival };
  }

  it("lets the office add a supplier, and the floor read the day's arrivals and mark the door", async () => {
    const f = await fixture();
    const made = await call(f, "admin", "POST", `/venues/${f.venueId}/supplier-arrivals`, arrival(f));
    expect(made.status).toBe(201);
    const saved = made.data as SupplierArrival;
    expect(saved).toMatchObject({ supplierName: "Thistle & Fern Flowers", category: "florist", note: null, revision: 1, arrivedAt: null });

    const read = await call(f, "hallkeeper", "GET", `/venues/${f.venueId}/supplier-arrivals?${window(f)}`);
    expect(read.status).toBe(200);
    expect(ids(read)).toEqual([saved.id]);
    // Outside the window, nothing.
    const later = await call(f, "hallkeeper", "GET", `/venues/${f.venueId}/supplier-arrivals?${window(f, DAY, 2 * DAY)}`);
    expect(later.data).toEqual([]);

    // At the door tonight, two phones at once: one fact, the same for both.
    const tonight = await fixtureTonight(f);
    const due = (await call(f, "admin", "POST", `/venues/${f.venueId}/supplier-arrivals`, arrival(f, {
      bookingId: tonight.id, arrivesAt: new Date(tonight.startsAt.getTime() - HOUR).toISOString(), leavesBy: null,
    }))).data as SupplierArrival;
    const [first, second] = await Promise.all([
      call(f, "hallkeeper", "POST", `/venues/${f.venueId}/supplier-arrivals/${due.id}/arrived`),
      call(f, "porter", "POST", `/venues/${f.venueId}/supplier-arrivals/${due.id}/arrived`),
    ]);
    expect([first.status, second.status]).toEqual([200, 200]);
    expect(second.data).toEqual(first.data);
    expect(["Jamie", "Ngozi"]).toContain((first.data as SupplierArrival).arrivedByName);
    const gone = await call(f, "porter", "POST", `/venues/${f.venueId}/supplier-arrivals/${due.id}/left`);
    expect(gone.data).toMatchObject({ arrivedByName: (first.data as SupplierArrival).arrivedByName, leftByName: "Ngozi", revision: 1 });

    // Leaving without having been marked in marks the arrival too.
    const band = await call(f, "admin", "POST", `/venues/${f.venueId}/supplier-arrivals`, arrival(f, {
      bookingId: tonight.id, supplierName: "The Kelvin Reelers", arrivesAt: new Date(tonight.startsAt.getTime() - HOUR).toISOString(), leavesBy: null,
    }));
    const left = await call(f, "hallkeeper", "POST", `/venues/${f.venueId}/supplier-arrivals/${(band.data as SupplierArrival).id}/left`);
    expect(left.data).toMatchObject({ arrivedByName: "Jamie", leftByName: "Jamie" });
    expect((left.data as SupplierArrival).arrivedAt).toBe((left.data as SupplierArrival).leftAt);
  });

  it("keeps planning to the office, refuses an old copy, and lets one of two changes from one copy land", async () => {
    const f = await fixture();
    expect((await call(f, "hallkeeper", "POST", `/venues/${f.venueId}/supplier-arrivals`, arrival(f))).status).toBe(403);
    // Text PostgreSQL would refuse is refused first, as a 400, not a 500.
    const nul = await call(f, "admin", "POST", `/venues/${f.venueId}/supplier-arrivals`, arrival(f, { supplierName: "A\u0000B" }));
    expect([nul.status, nul.code]).toEqual([400, "VALIDATION_ERROR"]);
    const made = (await call(f, "admin", "POST", `/venues/${f.venueId}/supplier-arrivals`, arrival(f))).data as SupplierArrival;
    expect((await call(f, "hallkeeper", "PATCH", `/venues/${f.venueId}/supplier-arrivals/${made.id}`, { expectedRevision: 1, entrance: "front" })).status).toBe(403);

    const [a, b] = await Promise.all([
      call(f, "admin", "PATCH", `/venues/${f.venueId}/supplier-arrivals/${made.id}`, { expectedRevision: 1, entrance: "the kitchen lift" }),
      call(f, "admin", "PATCH", `/venues/${f.venueId}/supplier-arrivals/${made.id}`, { expectedRevision: 1, entrance: "Glassford Street" }),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const stale = await call(f, "admin", "PATCH", `/venues/${f.venueId}/supplier-arrivals/${made.id}`, { expectedRevision: 1, contact: "Duncan" });
    expect([stale.status, stale.code]).toEqual([409, "STALE_ARRIVAL"]);

    expect((await call(f, "admin", "DELETE", `/venues/${f.venueId}/supplier-arrivals/${made.id}?expectedRevision=1`)).status).toBe(409);
    expect((await call(f, "admin", "DELETE", `/venues/${f.venueId}/supplier-arrivals/${made.id}?expectedRevision=2`)).status).toBe(204);
    expect((await call(f, "admin", "DELETE", `/venues/${f.venueId}/supplier-arrivals/${made.id}?expectedRevision=2`)).status).toBe(404);
  });

  it("adds once however often a Save is sent with its key, and once when it is sent twice at once", async () => {
    const f = await fixture();
    const url = `/venues/${f.venueId}/supplier-arrivals`;
    const key = randomUUID();
    const first = await call(f, "admin", "POST", url, arrival(f), { "idempotency-key": key });
    expect([first.status, first.replay]).toEqual([201, "false"]);
    // The answer was lost; the office presses Save again, having tidied the name.
    const again = await call(f, "admin", "POST", url, arrival(f, { supplierName: "Thistle and Fern" }), { "idempotency-key": key });
    expect([again.status, again.replay]).toEqual([200, "true"]);
    expect(again.data).toEqual(first.data);

    const twice = randomUUID();
    const [one, other] = await Promise.all([
      call(f, "admin", "POST", url, arrival(f, { supplierName: "Clydeside Kitchen Co." }), { "idempotency-key": twice }),
      call(f, "admin", "POST", url, arrival(f, { supplierName: "Clydeside Kitchen Co." }), { "idempotency-key": twice }),
    ]);
    expect([one.status, other.status].sort()).toEqual([200, 201]);
    expect((one.data as SupplierArrival).id).toBe((other.data as SupplierArrival).id);
    const ours = await db.select().from(schema.bookingSupplierArrivals).where(eq(schema.bookingSupplierArrivals.venueId, f.venueId));
    expect(ours).toHaveLength(2);

    // A key names one add: with another booking it is a mistake, not a replay.
    const { tonight } = await dueTonight(f, "The Kelvin Reelers");
    const misused = await call(f, "admin", "POST", url, arrival(f, {
      bookingId: tonight.id, arrivesAt: new Date(tonight.startsAt.getTime() - HOUR).toISOString(), leavesBy: null,
    }), { "idempotency-key": key });
    expect([misused.status, misused.code]).toEqual([409, "IDEMPOTENCY_KEY_REUSED"]);
    // Another venue's keys are its own.
    const theirs = await call(f, "otherAdmin", "POST", `/venues/${f.otherVenueId}/supplier-arrivals`, arrival(f, { bookingId: f.theirs.id }), { "idempotency-key": key });
    expect([theirs.status, theirs.replay]).toEqual([201, "false"]);
    // A key that is not a uuid is refused before anything is written.
    const bad = await call(f, "admin", "POST", url, arrival(f), { "idempotency-key": "save-1" });
    expect([bad.status, bad.code]).toEqual([400, "VALIDATION_ERROR"]);
  });

  it("keeps each venue to its own arrivals and bookings, and an arrival near its booking", async () => {
    const f = await fixture();
    const made = (await call(f, "admin", "POST", `/venues/${f.venueId}/supplier-arrivals`, arrival(f))).data as SupplierArrival;
    expect((await call(f, "other", "GET", `/venues/${f.venueId}/supplier-arrivals?${window(f)}`)).status).toBe(403);
    // Reached through their own venue's path, ours reads as absent.
    expect((await call(f, "other", "POST", `/venues/${f.otherVenueId}/supplier-arrivals/${made.id}/arrived`)).status).toBe(404);
    expect((await call(f, "otherAdmin", "PATCH", `/venues/${f.otherVenueId}/supplier-arrivals/${made.id}`, { expectedRevision: 1, contact: "x" })).status).toBe(404);
    expect((await call(f, "otherAdmin", "PATCH", `/venues/${f.venueId}/supplier-arrivals/${made.id}`, { expectedRevision: 1, contact: "x" })).status).toBe(403);
    // Their booking cannot be named on ours.
    const theirs = await call(f, "admin", "POST", `/venues/${f.venueId}/supplier-arrivals`, arrival(f, { bookingId: f.theirs.id }));
    expect([theirs.status, theirs.code]).toEqual([404, "BOOKING_NOT_FOUND"]);
    // Their supplier, due in the same hours as ours, is on their board and not on ours.
    const elsewhere = (await call(f, "otherAdmin", "POST", `/venues/${f.otherVenueId}/supplier-arrivals`, arrival(f, { bookingId: f.theirs.id }))).data as SupplierArrival;
    expect(ids(await call(f, "hallkeeper", "GET", `/venues/${f.venueId}/supplier-arrivals?${window(f)}`))).toEqual([made.id]);
    expect(ids(await call(f, "other", "GET", `/venues/${f.otherVenueId}/supplier-arrivals?${window(f)}`))).toEqual([elsewhere.id]);

    const early = await call(f, "admin", "POST", `/venues/${f.venueId}/supplier-arrivals`, arrival(f, {
      arrivesAt: new Date(f.start.getTime() - 3 * DAY).toISOString(), leavesBy: null,
    }));
    expect([early.status, early.code]).toEqual([400, "ARRIVAL_OUTSIDE_BOOKING"]);
    const backwards = await call(f, "admin", "POST", `/venues/${f.venueId}/supplier-arrivals`, arrival(f, {
      leavesBy: new Date(f.start.getTime() - 7 * HOUR).toISOString(),
    }));
    expect([backwards.status, backwards.code]).toEqual([400, "VALIDATION_ERROR"]);
    // A changed time is held to the booking too: a day after it ends at the latest.
    const moved = await call(f, "admin", "PATCH", `/venues/${f.venueId}/supplier-arrivals/${made.id}`, {
      expectedRevision: 1, arrivesAt: new Date(f.start.getTime() + 31 * HOUR).toISOString(), leavesBy: null,
    });
    expect([moved.status, moved.code]).toEqual([400, "ARRIVAL_OUTSIDE_BOOKING"]);
    // Three days at a time, no more.
    expect((await call(f, "hallkeeper", "GET", `/venues/${f.venueId}/supplier-arrivals?${window(f, -DAY, 2 * DAY)}`)).status).toBe(200);
    expect((await call(f, "hallkeeper", "GET", `/venues/${f.venueId}/supplier-arrivals?${window(f, -DAY, 2 * DAY + HOUR)}`)).status).toBe(400);

    // A booking taken off the Diary takes its arrivals off the board.
    await db.update(schema.bookings).set({ deletedAt: new Date() }).where(eq(schema.bookings.id, f.dinner.id));
    expect((await call(f, "hallkeeper", "GET", `/venues/${f.venueId}/supplier-arrivals?${window(f)}`)).data).toEqual([]);
  });

  it("holds an arrival to its own booking's venue in the database itself", async () => {
    const f = await fixture();
    // Not reachable through the API; a seed, a backfill or a future writer could try it.
    expect(await sqlState(insertRow({
      venue_id: f.venueId, booking_id: f.theirs.id, supplier_name: "Misfiled", arrives_at: f.start,
    }))).toBe("23503");
  });

  it.each(BOOKING_EXIT_STATES)("takes a supplier nobody marked in off the board once the booking is %s", async (exit) => {
    const f = await fixture();
    const { tonight, made } = await dueTonight(f);
    const read = (): Promise<Called> => call(f, "hallkeeper", "GET", `/venues/${f.venueId}/supplier-arrivals?${around(tonight.startsAt)}`);
    expect(ids(await read())).toEqual([made.id]);
    await db.update(schema.bookings).set({ status: exit }).where(eq(schema.bookings.id, tonight.id));
    // Nobody comes for it: the floor reads none and marks none.
    expect((await read()).data).toEqual([]);
    for (const step of ["arrived", "left"]) {
      expect((await call(f, "hallkeeper", "POST", `/venues/${f.venueId}/supplier-arrivals/${made.id}/${step}`)).status).toBe(404);
      expect((await call(f, "hallkeeper", "DELETE", `/venues/${f.venueId}/supplier-arrivals/${made.id}/${step}`)).status).toBe(404);
    }
    // The office adds none and changes none.
    const added = await call(f, "admin", "POST", `/venues/${f.venueId}/supplier-arrivals`, arrival(f, {
      bookingId: tonight.id, arrivesAt: new Date(tonight.startsAt.getTime() - HOUR).toISOString(), leavesBy: null,
    }));
    expect([added.status, added.code]).toEqual([409, "BOOKING_NOT_ACTIVE"]);
    const changed = await call(f, "admin", "PATCH", `/venues/${f.venueId}/supplier-arrivals/${made.id}`, { expectedRevision: 1, entrance: "the front door" });
    expect([changed.status, changed.code]).toEqual([409, "BOOKING_NOT_ACTIVE"]);
    expect((await stored(made.id)).entrance).toBe("the Saloon's side door");
  });

  it("takes no supplier for a booking of interest only, which no board shows, except one already in the building", async () => {
    const f = await fixture();
    const { tonight, made } = await dueTonight(f);
    const read = (): Promise<Called> => call(f, "hallkeeper", "GET", `/venues/${f.venueId}/supplier-arrivals?${around(tonight.startsAt)}`);
    // Clyde Staging is marked in before the booking is turned back to interest only.
    const inside = (await call(f, "admin", "POST", `/venues/${f.venueId}/supplier-arrivals`, arrival(f, {
      bookingId: tonight.id, supplierName: "Clyde Staging", arrivesAt: new Date(tonight.startsAt.getTime() - HOUR).toISOString(), leavesBy: null,
    }))).data as SupplierArrival;
    expect((await call(f, "hallkeeper", "POST", `/venues/${f.venueId}/supplier-arrivals/${inside.id}/arrived`)).status).toBe(200);
    await db.update(schema.bookings).set({ kind: "prospect" }).where(eq(schema.bookings.id, tonight.id));
    // The floor reads none and marks none, as it reads no such booking on the
    // board; but someone in the building stays read, to be marked gone.
    expect(ids(await read())).toEqual([inside.id]);
    expect((await call(f, "hallkeeper", "POST", `/venues/${f.venueId}/supplier-arrivals/${made.id}/arrived`)).status).toBe(404);
    // The office adds none and changes none, and is told why.
    const added = await call(f, "admin", "POST", `/venues/${f.venueId}/supplier-arrivals`, arrival(f, {
      bookingId: tonight.id, arrivesAt: new Date(tonight.startsAt.getTime() - HOUR).toISOString(), leavesBy: null,
    }));
    expect([added.status, added.code]).toEqual([409, "BOOKING_INTEREST_ONLY"]);
    const changed = await call(f, "admin", "PATCH", `/venues/${f.venueId}/supplier-arrivals/${made.id}`, { expectedRevision: 1, entrance: "the front door" });
    expect([changed.status, changed.code]).toEqual([409, "BOOKING_INTEREST_ONLY"]);
    expect((await stored(made.id)).entrance).toBe("the Saloon's side door");
    const gone = await call(f, "porter", "POST", `/venues/${f.venueId}/supplier-arrivals/${inside.id}/left`);
    expect([gone.status, (gone.data as SupplierArrival).leftByName]).toEqual([200, "Ngozi"]);
    expect((await read()).data).toEqual([]);
  });

  it("waits for a Diary move of its booking before changing an arrival, and refuses the change as stale once the move has moved the supplier", async () => {
    const f = await fixture();
    const made = (await call(f, "admin", "POST", `/venues/${f.venueId}/supplier-arrivals`, arrival(f))).data as SupplierArrival;
    const pending: { change?: Promise<Called> } = {};
    await db.transaction(async (tx) => {
      // The wedding moves a day later; the move holds the booking until it commits.
      const moved = await updateBookingCore(tx, office(f), f.dinner.id, {
        startsAt: new Date(f.start.getTime() + DAY).toISOString(), endsAt: new Date(f.start.getTime() + DAY + 6 * HOUR).toISOString(),
      });
      expect(moved.ok).toBe(true);
      // Meanwhile a colleague changes the florist's door from the copy they opened.
      pending.change = call(f, "admin", "PATCH", `/venues/${f.venueId}/supplier-arrivals/${made.id}`, { expectedRevision: 1, entrance: "the kitchen lift" });
      expect(await settlesWithin(pending.change, 300)).toBe(false);
    });
    if (pending.change === undefined) throw new Error("the change was not sent");
    const changed = await pending.change;
    // The move went first and moved the florist: the change was made from an older copy.
    expect([changed.status, changed.code]).toEqual([409, "STALE_ARRIVAL"]);
    expect(await stored(made.id)).toMatchObject({ entrance: "the Saloon's side door", revision: 2, arrivesAt: new Date(Date.parse(made.arrivesAt) + DAY) });
  });

  // The API's read only: in this release the board shows them only while
  // their booking has a slot on the shown day (docs/engineering/supplier-arrivals.md).
  it("keeps a supplier marked in in the floor's read whatever becomes of the booking, to be marked gone, and that taken back", async () => {
    const f = await fixture();
    const { tonight, made } = await dueTonight(f, "Clyde Staging");
    const url = `/venues/${f.venueId}/supplier-arrivals/${made.id}`;
    const read = async (): Promise<readonly string[]> => ids(await call(f, "hallkeeper", "GET", `/venues/${f.venueId}/supplier-arrivals?${around(tonight.startsAt)}`));
    expect((await call(f, "hallkeeper", "POST", `${url}/arrived`)).status).toBe(200);
    // The event is called off while Clyde Staging is still in the building striking.
    const cancelled = await transitionBookingCore(db, office(f), tonight.id, { toState: "cancelled" });
    expect(cancelled.ok).toBe(true);
    expect(await read()).toEqual([made.id]);
    // A second phone's Arrived reads the first back; the arrival is a fact Gone ends, not one to erase.
    expect((await call(f, "porter", "POST", `${url}/arrived`)).data).toMatchObject({ arrivedByName: "Jamie", leftAt: null });
    expect((await call(f, "porter", "DELETE", `${url}/arrived`)).status).toBe(404);
    // The office changes nothing on a booking off the Diary.
    expect((await call(f, "admin", "PATCH", url, { expectedRevision: 1, entrance: "the front door" })).code).toBe("BOOKING_NOT_ACTIVE");

    const gone = await call(f, "porter", "POST", `${url}/left`);
    expect(gone.status).toBe(200);
    expect(gone.data).toMatchObject({ leftByName: "Ngozi" });
    expect(await read()).toEqual([]);
    // A mistaken Gone: taken back, they are on the board again.
    const undone = await call(f, "porter", "DELETE", `${url}/left`);
    expect(undone.status).toBe(200);
    expect(undone.data).toMatchObject({ leftAt: null, arrivedByName: "Jamie" });
    expect(await read()).toEqual([made.id]);
    // Deleted from the Diary altogether, someone in the building is still named.
    await db.update(schema.bookings).set({ deletedAt: new Date() }).where(eq(schema.bookings.id, tonight.id));
    expect(await read()).toEqual([made.id]);
    expect((await call(f, "hallkeeper", "POST", `${url}/left`)).status).toBe(200);
  });

  it("waits for a Diary move of its booking before adding, and judges the add against where the move left it", async () => {
    const f = await fixture();
    const pending: { add?: Promise<Called> } = {};
    await db.transaction(async (tx) => {
      // The wedding moves to the next Saturday; the move holds the booking until it commits.
      const moved = await updateBookingCore(tx, office(f), f.dinner.id, {
        startsAt: new Date(f.start.getTime() + 7 * DAY).toISOString(), endsAt: new Date(f.start.getTime() + 7 * DAY + 6 * HOUR).toISOString(),
      });
      expect(moved.ok).toBe(true);
      // Meanwhile a colleague saves the florist for the old Saturday.
      pending.add = call(f, "admin", "POST", `/venues/${f.venueId}/supplier-arrivals`, arrival(f));
      expect(await settlesWithin(pending.add, 300)).toBe(false);
    });
    if (pending.add === undefined) throw new Error("the add was not sent");
    const added = await pending.add;
    // Judged against the booking where the move left it: a week before it, so refused.
    expect([added.status, added.code]).toEqual([400, "ARRIVAL_OUTSIDE_BOOKING"]);
    expect(await db.select().from(schema.bookingSupplierArrivals).where(eq(schema.bookingSupplierArrivals.bookingId, f.dinner.id))).toEqual([]);
  });

  it("waits for a booking's exit from the Diary before adding, and then adds nothing to it", async () => {
    const f = await fixture();
    const pending: { add?: Promise<Called> } = {};
    await db.transaction(async (tx) => {
      const cancelled = await transitionBookingCore(tx, office(f), f.dinner.id, { toState: "cancelled" });
      expect(cancelled.ok).toBe(true);
      pending.add = call(f, "admin", "POST", `/venues/${f.venueId}/supplier-arrivals`, arrival(f));
      expect(await settlesWithin(pending.add, 300)).toBe(false);
    });
    if (pending.add === undefined) throw new Error("the add was not sent");
    const added = await pending.add;
    expect([added.status, added.code]).toEqual([409, "BOOKING_NOT_ACTIVE"]);
  });

  it("lets a tap at the door wait for a Diary move of its booking, never deadlock with it, and mark the supplier where the move left them", async () => {
    const f = await fixture();
    const { tonight, made } = await dueTonight(f);
    const move = await diaryMoveHolding(tonight.id, HOUR);
    // The floor marks the supplier in while the move holds the booking: the
    // tap waits for the booking before it touches the arrival the move shifts.
    const tap = call(f, "hallkeeper", "POST", `/venues/${f.venueId}/supplier-arrivals/${made.id}/arrived`);
    await waitingOnLocks(1);
    move.moveOn();
    const [moved] = await Promise.allSettled([move.done]);
    const tapped = await tap;
    expect([moved.status, tapped.status]).toEqual(["fulfilled", 200]);
    expect(tapped.data).toMatchObject({ arrivedByName: "Jamie", arrivesAt: new Date(Date.parse(made.arrivesAt) + HOUR).toISOString() });
  });

  it("lets the office's removal wait for a Diary move of its booking, never deadlock with it, and refuse it as stale once the move has moved the supplier", async () => {
    const f = await fixture();
    const { tonight, made } = await dueTonight(f);
    const move = await diaryMoveHolding(tonight.id, HOUR);
    const removing = call(f, "admin", "DELETE", `/venues/${f.venueId}/supplier-arrivals/${made.id}?expectedRevision=${String(made.revision)}`);
    await waitingOnLocks(1);
    move.moveOn();
    const [moved] = await Promise.allSettled([move.done]);
    const removed = await removing;
    // The move went first and moved the supplier, so the removal was made
    // from an older copy: refused, as any change from an old copy is, and the
    // supplier stays where the move left them.
    expect([moved.status, removed.status, removed.code]).toEqual(["fulfilled", 409, "STALE_ARRIVAL"]);
    expect((await stored(made.id)).arrivesAt.toISOString()).toBe(new Date(Date.parse(made.arrivesAt) + HOUR).toISOString());
  });

  it("lets a collection come the morning after, and keeps a door change to the door", async () => {
    const f = await fixture();
    const vases = await call(f, "admin", "POST", `/venues/${f.venueId}/supplier-arrivals`, arrival(f, {
      supplierName: "Thistle & Fern Flowers (collection)", arrivesAt: new Date(f.start.getTime() + 16 * HOUR).toISOString(), leavesBy: null,
    }));
    expect(vases.status).toBe(201);
    const late = await call(f, "admin", "POST", `/venues/${f.venueId}/supplier-arrivals`, arrival(f, {
      arrivesAt: new Date(f.start.getTime() + 31 * HOUR).toISOString(), leavesBy: null,
    }));
    expect([late.status, late.code]).toEqual([400, "ARRIVAL_OUTSIDE_BOOKING"]);
  });

  it("moves the planned times of every arrival nobody has marked in with their booking when the Diary moves it, and keeps one marked in on the day they came", async () => {
    const f = await fixture();
    const due = (await call(f, "admin", "POST", `/venues/${f.venueId}/supplier-arrivals`, arrival(f))).data as SupplierArrival;
    const inAlready = (await call(f, "admin", "POST", `/venues/${f.venueId}/supplier-arrivals`, arrival(f, { supplierName: "Already in" }))).data as SupplierArrival;
    const markedAt = new Date(Math.floor(Date.now() / 1000) * 1000);
    await db.update(schema.bookingSupplierArrivals).set({ arrivedAt: markedAt, arrivedByName: "Jamie" })
      .where(eq(schema.bookingSupplierArrivals.id, inAlready.id));
    const moved = await updateBookingCore(db, office(f), f.dinner.id, {
      startsAt: new Date(f.start.getTime() - DAY).toISOString(), endsAt: new Date(f.start.getTime() - DAY + 6 * HOUR).toISOString(),
    });
    expect(moved.ok).toBe(true);
    const after = await stored(due.id);
    expect(after.arrivesAt.toISOString()).toBe(new Date(Date.parse(due.arrivesAt) - DAY).toISOString());
    expect(after.leavesBy?.toISOString()).toBe(new Date(Date.parse(due.leavesBy ?? "") - DAY).toISOString());
    expect(after.revision).toBe(2);
    // Marked in, they came on their own day: the door's facts stay there,
    // the plan with them, and the arrival holds the move it sat out.
    const marked = await stored(inAlready.id);
    expect(marked.arrivesAt.toISOString()).toBe(inAlready.arrivesAt);
    expect(marked).toMatchObject({ arrivedAt: markedAt, arrivedByName: "Jamie", revision: 1, heldMoveMs: -DAY });
    // The day before now reads the moved arrival, and a door change is not re-judged on its times.
    const dayBefore = await call(f, "hallkeeper", "GET", `/venues/${f.venueId}/supplier-arrivals?${window(f, -2 * DAY, 0)}`);
    expect(ids(dayBefore)).toContain(due.id);
    expect((await call(f, "admin", "PATCH", `/venues/${f.venueId}/supplier-arrivals/${due.id}`, { expectedRevision: 2, entrance: "the kitchen lift" })).status).toBe(200);
  });

  it("keeps every supplier at the time agreed with them when the Diary changes only the booking's start or only its end, and when it changes them back", async () => {
    const f = await fixture();
    // A wedding from 14:00 to 01:00.
    const start = new Date(evening(5).getTime() - 4 * HOUR);
    const [wedding] = await insertBoundBookings(db, [{
      venueId: f.venueId, spaceId: f.dinner.spaceId, kind: "ink", title: "TEST ONLY wedding", eventType: "wedding", createdBy: f.people.admin,
      startsAt: start, endsAt: new Date(start.getTime() + 11 * HOUR),
    }]);
    if (wedding === undefined) throw new Error("booking not made");
    const add = async (supplierName: string, arrivesIn: number, leavesIn: number | null): Promise<SupplierArrival> => {
      const made = await call(f, "admin", "POST", `/venues/${f.venueId}/supplier-arrivals`, arrival(f, {
        bookingId: wedding.id, supplierName,
        arrivesAt: new Date(start.getTime() + arrivesIn).toISOString(),
        leavesBy: leavesIn === null ? null : new Date(start.getTime() + leavesIn).toISOString(),
      }));
      expect(made.status, supplierName).toBe(201);
      return made.data as SupplierArrival;
    };
    const chairs = await add("Govan Hire (delivery)", -6 * HOUR, -5 * HOUR); // 08:00 to 09:00
    const florist = await add("Thistle & Fern Flowers", -3 * HOUR, -HOUR); // 11:00 to 13:00
    const band = await add("The Kelvin Reelers", 5 * HOUR, 10.5 * HOUR); // 19:00 to 00:30
    const collection = await add("Govan Hire (collection)", 11.5 * HOUR, null); // 01:30
    const where = async (made: SupplierArrival) => {
      const row = await stored(made.id);
      return [row.arrivesAt.toISOString(), row.leavesBy?.toISOString() ?? null, row.revision];
    };
    const everyone = [chairs, florist, band, collection];
    // As agreed with them: their own times, and no change to them (an office
    // form open on one is not made stale).
    const asAgreed = everyone.map((made) => [made.arrivesAt, made.leavesBy, 1]);
    const agreed = async (): Promise<unknown[]> => Promise.all(everyone.map(where));
    const change = async (times: { startsAt?: string; endsAt?: string }): Promise<void> => {
      expect((await updateBookingCore(db, office(f), wedding.id, times)).ok).toBe(true);
    };

    // The couple ask for the room from 10:00; the office changes the start alone.
    await change({ startsAt: new Date(start.getTime() - 4 * HOUR).toISOString() });
    expect(await agreed()).toEqual(asAgreed);
    // Then the evening is to finish at midnight; the office changes the end alone.
    await change({ endsAt: new Date(start.getTime() + 10 * HOUR).toISOString() });
    expect(await agreed()).toEqual(asAgreed);
    // And thinks better of each, one at a time: everyone is where they were.
    await change({ endsAt: new Date(start.getTime() + 11 * HOUR).toISOString() });
    await change({ startsAt: start.toISOString() });
    expect(await agreed()).toEqual(asAgreed);
  });

  it("reads one booking's suppliers by its id, so its panel can name one a change of its length left on a day it no longer covers, and keeps each venue to its own", async () => {
    const f = await fixture();
    // A fair from Thursday 09:00 to Saturday 23:30 (UTC); its build crew due on Thursday.
    const start = new Date(evening(5).getTime() - 9 * HOUR);
    const [fair] = await insertBoundBookings(db, [{
      venueId: f.venueId, spaceId: f.dinner.spaceId, kind: "ink", title: "TEST ONLY three-day fair", eventType: "dinner", createdBy: f.people.admin,
      startsAt: start, endsAt: new Date(start.getTime() + 2 * DAY + 14.5 * HOUR),
    }]);
    if (fair === undefined) throw new Error("booking not made");
    const add = async (supplierName: string, arrivesIn: number, leavesIn: number | null): Promise<SupplierArrival> => {
      const made = await call(f, "admin", "POST", `/venues/${f.venueId}/supplier-arrivals`, arrival(f, {
        bookingId: fair.id, supplierName, arrivesAt: new Date(start.getTime() + arrivesIn).toISOString(),
        leavesBy: leavesIn === null ? null : new Date(start.getTime() + leavesIn).toISOString(),
      }));
      expect(made.status, supplierName).toBe(201);
      return made.data as SupplierArrival;
    };
    const crew = await add("Clyde Staging", HOUR, 4 * HOUR); // Thursday 10:00 to 13:00
    const florist = await add("Thistle & Fern Flowers", DAY + 2 * HOUR, null); // Friday 11:00
    // The office drops the build day, the start alone: Clyde Staging keeps Thursday (Blake, 7 December 2026).
    expect((await updateBookingCore(db, office(f), fair.id, { startsAt: new Date(start.getTime() + DAY).toISOString() })).ok).toBe(true);
    const url = `/venues/${f.venueId}/supplier-arrivals`;
    const byBooking = (who: Who, venueId = f.venueId, bookingId: string = fair.id): Promise<Called> =>
      call(f, who, "GET", `/venues/${venueId}/supplier-arrivals?bookingId=${bookingId}`);
    /** The booking read: its suppliers, and the booking's hours as the same read found them. */
    const ofIt = (called: Called) => called.data as { readonly booking: { readonly startsAt: string; readonly endsAt: string } | null; readonly arrivals: SupplierArrival[] };
    const named = (called: Called): readonly string[] => ofIt(called).arrivals.map((item) => item.id);
    // Friday's board, read from its midnight, holds the florist and not the crew;
    // the booking's own read holds both, as they stand.
    const friday = `from=${encodeURIComponent(new Date(start.getTime() + DAY - 9 * HOUR).toISOString())}&to=${encodeURIComponent(new Date(start.getTime() + 2 * DAY - 5 * HOUR).toISOString())}`;
    expect(ids(await call(f, "hallkeeper", "GET", `${url}?${friday}`))).toEqual([florist.id]);
    const read = await byBooking("hallkeeper");
    expect([read.status, named(read)]).toEqual([200, [crew.id, florist.id]]);
    expect(ofIt(read).arrivals[0]).toMatchObject({ arrivesAt: crew.arrivesAt, revision: 1 });
    // With the booking's hours as they now stand, for the board to judge its days by.
    expect(ofIt(read).booking).toEqual({ startsAt: new Date(start.getTime() + DAY).toISOString(), endsAt: new Date(start.getTime() + 2 * DAY + 14.5 * HOUR).toISOString() });
    // Found, the office puts the crew on Friday.
    const moved = await call(f, "admin", "PATCH", `${url}/${crew.id}`, {
      expectedRevision: 1, arrivesAt: new Date(start.getTime() + DAY + HOUR).toISOString(), leavesBy: new Date(start.getTime() + DAY + 4 * HOUR).toISOString(),
    });
    expect(moved.status).toBe(200);
    expect(ids(await call(f, "hallkeeper", "GET", `${url}?${friday}`))).toEqual([crew.id, florist.id]);
    // Another venue reads none of ours: refused on our path, and absent on its own.
    expect((await byBooking("other")).status).toBe(403);
    const theirs = await byBooking("otherAdmin", f.otherVenueId);
    expect([theirs.status, theirs.data]).toEqual([200, { booking: null, arrivals: [] }]);
    // Off the Diary, the booking reads none of its suppliers but one still in the building.
    await db.update(schema.bookingSupplierArrivals).set({ arrivedAt: new Date(), arrivedByName: "Jamie" }).where(eq(schema.bookingSupplierArrivals.id, florist.id));
    expect((await transitionBookingCore(db, office(f), fair.id, { toState: "cancelled" })).ok).toBe(true);
    expect(named(await byBooking("hallkeeper"))).toEqual([florist.id]);
    // A booking is named by its id, and the read is a booking's or a day's, never both.
    expect((await call(f, "hallkeeper", "GET", `${url}?bookingId=fair`)).status).toBe(400);
    expect((await call(f, "hallkeeper", "GET", `${url}?bookingId=${fair.id}&${window(f)}`)).status).toBe(400);
  });

  it("keeps every supplier at the time agreed with them when a proposer changes only their proposal's start or only its end, and when they change them back", async () => {
    const f = await fixture();
    const eventId = randomUUID();
    await db.insert(schema.events).values({ id: eventId, venueId: f.venueId, name: "TEST ONLY proposed reception", eventType: "dinner", createdBy: f.people.admin, guestCount: 90 });
    const proposer = { id: f.people.admin, name: "Elaine", role: "admin", venueId: f.venueId, platformRole: "none" as const };
    const start = evening(6);
    const propose = (startOffset: number, endOffset: number) => proposeWindowCore(db, proposer, eventId, {
      spaceId: f.dinner.spaceId, idempotencyKey: randomUUID(),
      startsAt: new Date(start.getTime() + startOffset).toISOString(), endsAt: new Date(start.getTime() + endOffset).toISOString(),
    });
    const proposed = await propose(0, 4 * HOUR); // 18:00 to 22:00
    if (!proposed.ok) throw new Error(`proposal refused: ${proposed.code}`);
    const bookingId = proposed.slot.bookingId;
    const add = async (supplierName: string, arrivesIn: number, leavesIn: number | null): Promise<SupplierArrival> => {
      const made = await call(f, "admin", "POST", `/venues/${f.venueId}/supplier-arrivals`, arrival(f, {
        bookingId, supplierName,
        arrivesAt: new Date(start.getTime() + arrivesIn).toISOString(),
        leavesBy: leavesIn === null ? null : new Date(start.getTime() + leavesIn).toISOString(),
      }));
      expect(made.status, supplierName).toBe(201);
      return made.data as SupplierArrival;
    };
    const setUp = await add("Clydeside Kitchen Co.", -3 * HOUR, -2 * HOUR); // 15:00 to 16:00
    const band = await add("The Kelvin Reelers", HOUR, null); // 19:00
    const collection = await add("Govan Hire (collection)", 5 * HOUR, null); // 23:00
    const where = async (made: SupplierArrival) => {
      const row = await stored(made.id);
      return [row.arrivesAt.toISOString(), row.leavesBy?.toISOString() ?? null, row.revision];
    };
    const everyone = [setUp, band, collection];
    const asAgreed = everyone.map((made) => [made.arrivesAt, made.leavesBy, 1]);
    const agreed = async (): Promise<unknown[]> => Promise.all(everyone.map(where));

    // The proposer asks for the room from 17:00, the end unchanged.
    expect((await propose(-HOUR, 4 * HOUR)).ok).toBe(true);
    expect(await agreed()).toEqual(asAgreed);
    // Then to finish at 21:00, the start unchanged.
    expect((await propose(-HOUR, 3 * HOUR)).ok).toBe(true);
    expect(await agreed()).toEqual(asAgreed);
    // Then back, one edge at a time.
    expect((await propose(-HOUR, 4 * HOUR)).ok).toBe(true);
    expect((await propose(0, 4 * HOUR)).ok).toBe(true);
    expect(await agreed()).toEqual(asAgreed);
  });

  it("keeps a supplier marked in where they were when their booking moves, and puts a mistaken Arrived taken back afterwards where the moves took everyone else", async () => {
    const f = await fixture();
    const { tonight, made } = await dueTonight(f);
    const url = `/venues/${f.venueId}/supplier-arrivals/${made.id}`;
    // Marked in by mistake, before anyone came.
    const tapped = (await call(f, "hallkeeper", "POST", `${url}/arrived`)).data as SupplierArrival;
    expect(tapped.arrivedByName).toBe("Jamie");
    // The office moves the whole booking an hour later, then a day later again.
    for (const by of [HOUR, DAY]) {
      const [now] = await db.select().from(schema.bookings).where(eq(schema.bookings.id, tonight.id));
      if (now === undefined) throw new Error("booking not found");
      const moved = await updateBookingCore(db, office(f), tonight.id, {
        startsAt: new Date(now.startsAt.getTime() + by).toISOString(), endsAt: new Date(now.endsAt.getTime() + by).toISOString(),
      });
      expect(moved.ok).toBe(true);
    }
    // The mark stands, and the plan with it, holding both moves, which the
    // floor's read says, so the board can ask before an Undo applies them.
    expect((await call(f, "porter", "POST", `${url}/arrived`)).data).toMatchObject({ arrivedByName: "Jamie", heldMoveMs: HOUR + DAY });
    expect(await stored(made.id)).toMatchObject({
      arrivedAt: new Date(tapped.arrivedAt ?? ""), arrivedByName: "Jamie", arrivesAt: new Date(made.arrivesAt), revision: 1, heldMoveMs: HOUR + DAY,
    });
    // Taken back: not marked in, and due where the moves took the booking's
    // other suppliers; the plan changed, so the revision moves.
    const later = new Date(Date.parse(made.arrivesAt) + HOUR + DAY).toISOString();
    const undone = await call(f, "hallkeeper", "DELETE", `${url}/arrived`);
    expect(undone.data).toMatchObject({ arrivedAt: null, arrivedByName: null, arrivesAt: later, revision: 2 });
    expect((await stored(made.id)).heldMoveMs).toBe(0);
    // A copy the office opened before is refused, as after any move.
    const stale = await call(f, "admin", "PATCH", url, { expectedRevision: 1, entrance: "the front door" });
    expect([stale.status, stale.code]).toEqual([409, "STALE_ARRIVAL"]);
  });

  it("keeps a supplier marked in, and one already gone, in the reads of the day they came when their booking moves to the next day, and the new day's read holds neither", async () => {
    const f = await fixture();
    const { tonight, made } = await dueTonight(f, "Thistle & Fern Flowers");
    const add = async (supplierName: string): Promise<SupplierArrival> => (await call(f, "admin", "POST", `/venues/${f.venueId}/supplier-arrivals`, arrival(f, {
      bookingId: tonight.id, supplierName, arrivesAt: made.arrivesAt, leavesBy: null,
    }))).data as SupplierArrival;
    const came = await add("Govan Hire (delivery)");
    const waiting = await add("The Kelvin Reelers");
    // The florist is in, dressing the hall; the delivery came and went.
    expect((await call(f, "hallkeeper", "POST", `/venues/${f.venueId}/supplier-arrivals/${made.id}/arrived`)).status).toBe(200);
    expect((await call(f, "porter", "POST", `/venues/${f.venueId}/supplier-arrivals/${came.id}/left`)).status).toBe(200);
    // The couple postpone a day, and the office moves the booking whole.
    const moved = await updateBookingCore(db, office(f), tonight.id, {
      startsAt: new Date(tonight.startsAt.getTime() + DAY).toISOString(), endsAt: new Date(tonight.endsAt.getTime() + DAY).toISOString(),
    });
    expect(moved.ok).toBe(true);
    const due = Date.parse(made.arrivesAt);
    const read = async (fromMs: number, toMs: number): Promise<readonly string[]> => ids(await call(f, "hallkeeper", "GET",
      `/venues/${f.venueId}/supplier-arrivals?from=${encodeURIComponent(new Date(fromMs).toISOString())}&to=${encodeURIComponent(new Date(toMs).toISOString())}`));
    // The day they came still reads both, so its board and the building's
    // "Marked in, not out" list (#365, reading a day and a half back) know
    // the florist is in; the band, still to come, went with the booking.
    expect([...await read(due - 6 * HOUR, due + 6 * HOUR)].sort()).toEqual([made.id, came.id].sort());
    expect(await read(due + HOUR - SUPPLIER_ARRIVAL_STAY_MS, due + HOUR)).toEqual(expect.arrayContaining([made.id, came.id]));
    // The new day reads the band, and no mark made the day before as its own.
    expect(await read(due + DAY - 6 * HOUR, due + DAY + 6 * HOUR)).toEqual([waiting.id]);
    // A day and a half back from the new day still finds whoever is in from the day before.
    expect(await read(due + DAY - 6 * HOUR - SUPPLIER_ARRIVAL_STAY_MS, due + DAY + 6 * HOUR)).toEqual(expect.arrayContaining([made.id, waiting.id]));
    for (const id of [made.id, came.id]) expect(await stored(id)).toMatchObject({ arrivesAt: new Date(made.arrivesAt), revision: 1, heldMoveMs: DAY });

    // A mistaken Gone taken back leaves the delivery on its day, in; its
    // Arrived taken back as well puts it with the booking, on the new day.
    expect((await call(f, "porter", "DELETE", `/venues/${f.venueId}/supplier-arrivals/${came.id}/left`)).data).toMatchObject({ leftAt: null, arrivesAt: made.arrivesAt });
    expect((await call(f, "porter", "DELETE", `/venues/${f.venueId}/supplier-arrivals/${came.id}/arrived`)).data)
      .toMatchObject({ arrivedAt: null, arrivesAt: new Date(due + DAY).toISOString() });
    expect([...await read(due + DAY - 6 * HOUR, due + DAY + 6 * HOUR)].sort()).toEqual([came.id, waiting.id].sort());
  });

  it("lets the office change the door of a supplier marked in whose booking has moved a week away, and holds the move through the office's changes", async () => {
    const f = await fixture();
    const { tonight, made } = await dueTonight(f);
    const url = `/venues/${f.venueId}/supplier-arrivals/${made.id}`;
    expect((await call(f, "hallkeeper", "POST", `${url}/arrived`)).status).toBe(200);
    expect((await updateBookingCore(db, office(f), tonight.id, {
      startsAt: new Date(tonight.startsAt.getTime() + 7 * DAY).toISOString(), endsAt: new Date(tonight.endsAt.getTime() + 7 * DAY).toISOString(),
    })).ok).toBe(true);
    // The board's form sends every field: with the times as they stand, a
    // new door is not judged against where the booking is now.
    expect((await call(f, "admin", "PATCH", url, { expectedRevision: 1, entrance: "the kitchen lift", arrivesAt: made.arrivesAt, leavesBy: null })).status).toBe(200);
    expect(await stored(made.id)).toMatchObject({ entrance: "the kitchen lift", revision: 2, heldMoveMs: 7 * DAY });
    // A new time is, and a week before the booking is too far.
    const later = new Date(Date.parse(made.arrivesAt) + 30 * 60_000).toISOString();
    const refused = await call(f, "admin", "PATCH", url, { expectedRevision: 2, arrivesAt: later, leavesBy: null });
    expect([refused.status, refused.code]).toEqual([400, "ARRIVAL_OUTSIDE_BOOKING"]);
    // Taken back, the Arrived puts them a week on, with the booking.
    expect((await call(f, "hallkeeper", "DELETE", `${url}/arrived`)).data)
      .toMatchObject({ arrivedAt: null, arrivesAt: new Date(Date.parse(made.arrivesAt) + 7 * DAY).toISOString(), entrance: "the kitchen lift", revision: 3 });
  });

  it("keeps a supplier's time as stored when the board sends it back as it shows it, the first of the night's two 01:30s included, and the move they hold with it", async () => {
    const f = await fixture();
    // Saturday 26 October 2030, 18:00 BST, to Sunday 27, 03:00 GMT: the clocks go back at 01:00 UTC.
    const [booking] = await insertBoundBookings(db, [{
      venueId: f.venueId, spaceId: f.dinner.spaceId, kind: "ink", title: "TEST ONLY autumn ball", eventType: "dinner", createdBy: f.people.admin,
      startsAt: new Date("2030-10-26T17:00:00.000Z"), endsAt: new Date("2030-10-27T03:00:00.000Z"),
    }]);
    if (booking === undefined) throw new Error("booking not made");
    // The DJ at the first 01:30 (BST), marked in; then the ball moves an hour later, which they hold.
    const dj = (await call(f, "admin", "POST", `/venues/${f.venueId}/supplier-arrivals`, arrival(f, {
      bookingId: booking.id, supplierName: "Night DJ", arrivesAt: "2030-10-27T00:30:00.000Z", leavesBy: null,
    }))).data as SupplierArrival;
    await db.update(schema.bookingSupplierArrivals).set({ arrivedAt: new Date("2030-10-27T00:31:00.000Z"), arrivedByName: "Jamie" }).where(eq(schema.bookingSupplierArrivals.id, dj.id));
    expect((await updateBookingCore(db, office(f), booking.id, { startsAt: "2030-10-26T18:00:00.000Z", endsAt: "2030-10-27T04:00:00.000Z" })).ok).toBe(true);
    // The board shows 01:30 and sends it back as the second 01:30 (GMT), with a new door.
    const url = `/venues/${f.venueId}/supplier-arrivals/${dj.id}`;
    expect((await call(f, "admin", "PATCH", url, { expectedRevision: 1, entrance: "the Saloon's side door", arrivesAt: "2030-10-27T01:30:00.000Z", leavesBy: null })).status).toBe(200);
    // The same time on the venue's clock: the stored one stands, and so does the move they hold.
    expect(await stored(dj.id)).toMatchObject({ entrance: "the Saloon's side door", arrivesAt: new Date("2030-10-27T00:30:00.000Z"), heldMoveMs: HOUR, revision: 2 });
    // A time sent to the second, as the API may, reads to the minute as the board shows it.
    expect((await call(f, "admin", "PATCH", url, { expectedRevision: 2, note: "Decks by 01:15", arrivesAt: "2030-10-27T00:30:40.000Z", leavesBy: null })).status).toBe(200);
    expect(await stored(dj.id)).toMatchObject({ arrivesAt: new Date("2030-10-27T00:30:00.000Z"), heldMoveMs: HOUR, revision: 3 });
  });

  it("takes new times the office gives a supplier marked in as their plan, letting the move they held go, so an Arrived taken back leaves them there", async () => {
    const f = await fixture();
    const { tonight, made } = await dueTonight(f);
    const url = `/venues/${f.venueId}/supplier-arrivals/${made.id}`;
    expect((await call(f, "hallkeeper", "POST", `${url}/arrived`)).status).toBe(200);
    // The booking moves two hours later; the office, seeing the florist at their old time, puts them at the new one.
    expect((await updateBookingCore(db, office(f), tonight.id, {
      startsAt: new Date(tonight.startsAt.getTime() + 2 * HOUR).toISOString(), endsAt: new Date(tonight.endsAt.getTime() + 2 * HOUR).toISOString(),
    })).ok).toBe(true);
    const given = new Date(Date.parse(made.arrivesAt) + 2 * HOUR).toISOString();
    expect((await call(f, "admin", "PATCH", url, { expectedRevision: 1, arrivesAt: given, leavesBy: null })).status).toBe(200);
    expect(await stored(made.id)).toMatchObject({ arrivesAt: new Date(given), revision: 2, heldMoveMs: 0 });
    // Taken back, the Arrived leaves them at the time the office gave, not two hours past it.
    expect((await call(f, "hallkeeper", "DELETE", `${url}/arrived`)).data).toMatchObject({ arrivedAt: null, arrivesAt: given, revision: 2 });
  });

  it("moves an arrival as far as its booking across the night the clocks go back, keeping its place beside it", async () => {
    const f = await fixture();
    // Saturday 19 October 2030 at 18:00 BST, moved a fortnight to Saturday
    // 2 November 2030 at 18:00 GMT: the clocks go back on the 27th between.
    const before = new Date("2030-10-19T17:00:00.000Z");
    const after = new Date("2030-11-02T18:00:00.000Z");
    const [booking] = await insertBoundBookings(db, [{
      venueId: f.venueId, spaceId: f.dinner.spaceId, kind: "ink", title: "TEST ONLY autumn ball", eventType: "dinner", createdBy: f.people.admin,
      startsAt: before, endsAt: new Date(before.getTime() + 5 * HOUR),
    }]);
    if (booking === undefined) throw new Error("booking not made");
    // The band at 12:00 BST, six hours before the doors.
    const due = (await call(f, "admin", "POST", `/venues/${f.venueId}/supplier-arrivals`, arrival(f, {
      bookingId: booking.id, arrivesAt: "2030-10-19T11:00:00.000Z", leavesBy: "2030-10-19T12:00:00.000Z",
    }))).data as SupplierArrival;
    const moved = await updateBookingCore(db, office(f), booking.id, {
      startsAt: after.toISOString(), endsAt: new Date(after.getTime() + 5 * HOUR).toISOString(),
    });
    expect(moved.ok).toBe(true);
    const row = await stored(due.id);
    // Still six hours before the doors, and so 12:00 on the venue's clock, now GMT.
    expect(row.arrivesAt.toISOString()).toBe("2030-11-02T12:00:00.000Z");
    expect(row.leavesBy?.toISOString()).toBe("2030-11-02T13:00:00.000Z");
  });

  it("moves the suppliers of a booking running through the night the clocks go back, moved by its times, by its start's move on the venue's clock", async () => {
    const f = await fixture();
    // Saturday 26 October 2030, 14:00 BST, to Sunday 27 October, 01:30 GMT:
    // the clocks go back at 01:00 UTC that night. Moved in the drawer to the
    // same times a week on, both GMT: the start moves 169 hours, the end 168.
    const [booking] = await insertBoundBookings(db, [{
      venueId: f.venueId, spaceId: f.dinner.spaceId, kind: "ink", title: "TEST ONLY autumn wedding", eventType: "wedding", createdBy: f.people.admin,
      startsAt: new Date("2030-10-26T13:00:00.000Z"), endsAt: new Date("2030-10-27T01:30:00.000Z"),
    }]);
    if (booking === undefined) throw new Error("booking not made");
    const add = async (supplierName: string, arrivesAt: string, leavesBy: string | null): Promise<SupplierArrival> => {
      const made = await call(f, "admin", "POST", `/venues/${f.venueId}/supplier-arrivals`, arrival(f, { bookingId: booking.id, supplierName, arrivesAt, leavesBy }));
      expect(made.status, supplierName).toBe(201);
      return made.data as SupplierArrival;
    };
    const florist = await add("Thistle & Fern Flowers", "2030-10-26T10:00:00.000Z", "2030-10-26T12:00:00.000Z"); // 11:00 to 13:00 BST
    const band = await add("The Kelvin Reelers", "2030-10-26T18:00:00.000Z", "2030-10-26T23:30:00.000Z"); // 19:00 BST to 00:30 BST
    const collection = await add("Govan Hire (collection)", "2030-10-27T02:30:00.000Z", null); // 02:30 GMT
    expect((await updateBookingCore(db, office(f), booking.id, {
      startsAt: "2030-11-02T14:00:00.000Z", endsAt: "2030-11-03T01:30:00.000Z",
    })).ok).toBe(true);
    const where = async (made: SupplierArrival) => {
      const row = await stored(made.id);
      return [row.arrivesAt.toISOString(), row.leavesBy?.toISOString() ?? null];
    };
    // The same times on the venue's clock, now GMT, for everyone due before the clocks changed.
    expect(await where(florist)).toEqual(["2030-11-02T11:00:00.000Z", "2030-11-02T13:00:00.000Z"]);
    expect(await where(band)).toEqual(["2030-11-02T19:00:00.000Z", "2030-11-03T00:30:00.000Z"]);
    // One move for all: the collection, after the change, keeps its place beside the start, an hour later on the clock.
    expect(await where(collection)).toEqual(["2030-11-03T03:30:00.000Z", null]);
    // Moved back by its times, everyone is where they were.
    expect((await updateBookingCore(db, office(f), booking.id, {
      startsAt: "2030-10-26T13:00:00.000Z", endsAt: "2030-10-27T01:30:00.000Z",
    })).ok).toBe(true);
    for (const made of [florist, band, collection]) expect(await where(made)).toEqual([made.arrivesAt, made.leavesBy]);
  });

  it("moves every arrival's planned times with a proposal its proposer moves", async () => {
    const f = await fixture();
    const eventId = randomUUID();
    await db.insert(schema.events).values({ id: eventId, venueId: f.venueId, name: "TEST ONLY proposed dinner", eventType: "dinner", createdBy: f.people.admin, guestCount: 80 });
    const proposer = { id: f.people.admin, name: "Elaine", role: "admin", venueId: f.venueId, platformRole: "none" as const };
    const start = evening(6);
    const window = (from: Date) => ({ spaceId: f.dinner.spaceId, startsAt: from.toISOString(), endsAt: new Date(from.getTime() + 4 * HOUR).toISOString(), idempotencyKey: randomUUID() });
    const proposed = await proposeWindowCore(db, proposer, eventId, window(start));
    if (!proposed.ok) throw new Error(`proposal refused: ${proposed.code}`);
    const bookingId = proposed.slot.bookingId;
    const due = (await call(f, "admin", "POST", `/venues/${f.venueId}/supplier-arrivals`, arrival(f, {
      bookingId, arrivesAt: new Date(start.getTime() - 3 * HOUR).toISOString(), leavesBy: new Date(start.getTime() - 2 * HOUR).toISOString(),
    }))).data as SupplierArrival;
    const inAlready = (await call(f, "admin", "POST", `/venues/${f.venueId}/supplier-arrivals`, arrival(f, {
      bookingId, supplierName: "Already in", arrivesAt: new Date(start.getTime() - 3 * HOUR).toISOString(), leavesBy: null,
    }))).data as SupplierArrival;
    await db.update(schema.bookingSupplierArrivals).set({ arrivedAt: new Date(), arrivedByName: "Jamie" })
      .where(eq(schema.bookingSupplierArrivals.id, inAlready.id));

    const moved = await proposeWindowCore(db, proposer, eventId, window(new Date(start.getTime() + DAY)));
    expect(moved.ok).toBe(true);
    const after = await stored(due.id);
    expect(after.arrivesAt.toISOString()).toBe(new Date(Date.parse(due.arrivesAt) + DAY).toISOString());
    expect(after.leavesBy?.toISOString()).toBe(new Date(Date.parse(due.leavesBy ?? "") + DAY).toISOString());
    expect(after.revision).toBe(2);
    // Marked in, they stay where they came, holding the move.
    const marked = await stored(inAlready.id);
    expect(marked).toMatchObject({ arrivesAt: new Date(inAlready.arrivesAt), arrivedByName: "Jamie", revision: 1, heldMoveMs: DAY });
  });

  it("moves a proposal's suppliers from where the hold stands under its lock, when a Diary move lands between the proposal's read and that lock", async () => {
    const f = await fixture();
    const eventId = randomUUID();
    await db.insert(schema.events).values({ id: eventId, venueId: f.venueId, name: "TEST ONLY proposed supper", eventType: "dinner", createdBy: f.people.admin, guestCount: 60 });
    const proposer = { id: f.people.admin, name: "Elaine", role: "admin", venueId: f.venueId, platformRole: "none" as const };
    const start = evening(8);
    const window = (from: Date) => ({ spaceId: f.dinner.spaceId, startsAt: from.toISOString(), endsAt: new Date(from.getTime() + 3 * HOUR).toISOString(), idempotencyKey: randomUUID() });
    const proposed = await proposeWindowCore(db, proposer, eventId, window(start));
    if (!proposed.ok) throw new Error(`proposal refused: ${proposed.code}`);
    const bookingId = proposed.slot.bookingId;
    // The caterer, not yet marked in, three hours before the doors.
    const due = (await call(f, "admin", "POST", `/venues/${f.venueId}/supplier-arrivals`, arrival(f, {
      bookingId, arrivesAt: new Date(start.getTime() - 3 * HOUR).toISOString(), leavesBy: new Date(start.getTime() - 2 * HOUR).toISOString(),
    }))).data as SupplierArrival;

    // The office drags the hold two hours later in the Diary. Before that
    // commits, the same window is proposed again: the proposal reads the hold
    // where it stood, then waits at the hold's lock until the move commits.
    const held = gate();
    const officeMove = db.transaction(async (tx) => {
      const moved = await updateBookingCore(tx, office(f), bookingId, {
        startsAt: new Date(start.getTime() + 2 * HOUR).toISOString(), endsAt: new Date(start.getTime() + 5 * HOUR).toISOString(),
      });
      held.enter();
      await held.open;
      return moved;
    });
    await held.entered;
    const again = proposeWindowCore(db, proposer, eventId, window(start));
    await waitingOnLocks(1);
    held.release();
    const [byOffice, byProposer] = await Promise.all([officeMove, again]);
    expect(byOffice.ok && byProposer.ok).toBe(true);

    // The hold is back at the window proposed, and the caterer with it: three
    // hours before the doors, not five, and moved twice.
    const [hold] = await db.select().from(schema.bookings).where(eq(schema.bookings.id, bookingId));
    expect(hold?.startsAt.toISOString()).toBe(start.toISOString());
    const after = await stored(due.id);
    expect(after.arrivesAt.toISOString()).toBe(due.arrivesAt);
    expect(after.leavesBy?.toISOString()).toBe(due.leavesBy);
    expect(after.revision).toBe(3);
  });

  it("keeps a supplier marked in until the tap is taken back, and holds a tap to the day", async () => {
    const f = await fixture();
    const { tonight, made } = await dueTonight(f);
    await call(f, "hallkeeper", "POST", `/venues/${f.venueId}/supplier-arrivals/${made.id}/arrived`);
    const refused = await call(f, "admin", "DELETE", `/venues/${f.venueId}/supplier-arrivals/${made.id}?expectedRevision=1`);
    expect([refused.status, refused.code]).toEqual([409, "ARRIVAL_MARKED"]);
    // Taken back on the board, it can be removed.
    const undone = await call(f, "hallkeeper", "DELETE", `/venues/${f.venueId}/supplier-arrivals/${made.id}/arrived`);
    expect(undone.data).toMatchObject({ arrivedAt: null, arrivedByName: null });
    expect((await call(f, "admin", "DELETE", `/venues/${f.venueId}/supplier-arrivals/${made.id}?expectedRevision=1`)).status).toBe(204);

    // Four days ahead is not today's door.
    const ahead = (await call(f, "admin", "POST", `/venues/${f.venueId}/supplier-arrivals`, arrival(f))).data as SupplierArrival;
    const early = await call(f, "hallkeeper", "POST", `/venues/${f.venueId}/supplier-arrivals/${ahead.id}/arrived`);
    expect([early.status, early.code]).toEqual([400, "ARRIVAL_NOT_DUE"]);

    // A booking taken off the Diary takes its door with it.
    await db.update(schema.bookings).set({ deletedAt: new Date() }).where(eq(schema.bookings.id, tonight.id));
    const offDiary = (await db.insert(schema.bookingSupplierArrivals).values({
      venueId: f.venueId, bookingId: tonight.id, supplierName: "Orphan", arrivesAt: new Date(),
    }).returning())[0];
    expect((await call(f, "hallkeeper", "POST", `/venues/${f.venueId}/supplier-arrivals/${offDiary?.id ?? ""}/arrived`)).status).toBe(404);
  });

  it("refuses to mark someone in long after they were due, and still lets someone in be marked gone", async () => {
    const f = await fixture();
    const past = new Date(Math.floor((Date.now() - 3 * DAY) / 60_000) * 60_000);
    const [lastWeek] = await insertBoundBookings(db, [{
      venueId: f.venueId, spaceId: f.dinner.spaceId, kind: "ink", title: "TEST ONLY past dinner", eventType: "dinner", createdBy: f.people.admin,
      startsAt: past, endsAt: new Date(past.getTime() + 4 * HOUR),
    }]);
    if (lastWeek === undefined) throw new Error("booking not made");
    const due = (await call(f, "admin", "POST", `/venues/${f.venueId}/supplier-arrivals`, arrival(f, {
      bookingId: lastWeek.id, arrivesAt: new Date(past.getTime() - HOUR).toISOString(), leavesBy: new Date(past.getTime() + HOUR).toISOString(),
    }))).data as SupplierArrival;
    // Due three days ago: not marked in as having come today, by Arrived or by Gone.
    for (const step of ["arrived", "left"]) {
      const late = await call(f, "hallkeeper", "POST", `/venues/${f.venueId}/supplier-arrivals/${due.id}/${step}`);
      expect([late.status, late.code]).toEqual([400, "ARRIVAL_PAST"]);
    }
    expect((await stored(due.id)).arrivedAt).toBeNull();
    // Someone marked in then is in the building until the floor says otherwise.
    await db.update(schema.bookingSupplierArrivals).set({ arrivedAt: past, arrivedByName: "Jamie" }).where(eq(schema.bookingSupplierArrivals.id, due.id));
    const gone = await call(f, "porter", "POST", `/venues/${f.venueId}/supplier-arrivals/${due.id}/left`);
    expect(gone.status).toBe(200);
    expect(gone.data).toMatchObject({ arrivedByName: "Jamie", leftByName: "Ngozi" });
  });

  it("takes back a Gone and keeps the arrival, and takes back no arrival already marked gone", async () => {
    const f = await fixture();
    const { made } = await dueTonight(f);
    const url = `/venues/${f.venueId}/supplier-arrivals/${made.id}`;
    await call(f, "hallkeeper", "POST", `${url}/arrived`);
    await call(f, "porter", "POST", `${url}/left`);
    const stale = await call(f, "hallkeeper", "DELETE", `${url}/arrived`);
    expect([stale.status, stale.code]).toEqual([409, "ARRIVAL_GONE"]);
    const back = await call(f, "hallkeeper", "DELETE", `${url}/left`);
    expect(back.data).toMatchObject({ leftAt: null, leftByName: null, arrivedByName: "Jamie" });
    // A tap nobody made is taken back as nothing.
    expect((await call(f, "hallkeeper", "DELETE", `${url}/left`)).data).toEqual(back.data);
    const out = await call(f, "hallkeeper", "DELETE", `${url}/arrived`);
    expect(out.data).toMatchObject({ arrivedAt: null, arrivedByName: null });
    expect((await call(f, "hallkeeper", "DELETE", `${url}/arrived`)).data).toEqual(out.data);
  });

  it("writes the door's history: each mark, mark taken back and removal, and nothing for a tap that read the first back", async () => {
    const f = await fixture();
    const { tonight, made } = await dueTonight(f);
    const url = `/venues/${f.venueId}/supplier-arrivals/${made.id}`;
    await call(f, "hallkeeper", "POST", `${url}/arrived`);
    await call(f, "porter", "POST", `${url}/arrived`);
    await call(f, "hallkeeper", "POST", `${url}/left`);
    await call(f, "porter", "DELETE", `${url}/left`);
    await call(f, "porter", "DELETE", `${url}/left`);
    await call(f, "hallkeeper", "DELETE", `${url}/arrived`);
    const removable = (await call(f, "admin", "POST", `/venues/${f.venueId}/supplier-arrivals`, arrival(f, {
      bookingId: tonight.id, supplierName: "Govan Hire", arrivesAt: new Date(tonight.startsAt.getTime() - HOUR).toISOString(), leavesBy: null,
    }))).data as SupplierArrival;
    expect((await call(f, "admin", "DELETE", `/venues/${f.venueId}/supplier-arrivals/${removable.id}?expectedRevision=1`)).status).toBe(204);

    const history = await db.select().from(schema.bookingSupplierArrivalEvents)
      .where(eq(schema.bookingSupplierArrivalEvents.bookingId, tonight.id))
      .orderBy(asc(schema.bookingSupplierArrivalEvents.at));
    expect(history.map((row) => [row.action, row.actorName, row.supplierName])).toEqual([
      ["arrived", "Jamie", "Thistle & Fern Flowers"],
      ["left", "Jamie", "Thistle & Fern Flowers"],
      ["left-undone", "Ngozi", "Thistle & Fern Flowers"],
      ["arrived-undone", "Jamie", "Thistle & Fern Flowers"],
      ["removed", null, "Govan Hire"],
    ]);
    // The removal's record outlives the arrival, and keeps the account that removed it.
    const removal = history[4];
    expect([removal?.arrivalId, removal?.actorUserId, removal?.venueId]).toEqual([removable.id, f.people.admin, f.venueId]);
    expect(await db.select().from(schema.bookingSupplierArrivals).where(eq(schema.bookingSupplierArrivals.id, removable.id))).toEqual([]);
    // The database keeps names to the door.
    expect(await sqlState(pool.query(
      "INSERT INTO booking_supplier_arrival_events (venue_id, booking_id, arrival_id, supplier_name, action, actor_name) VALUES ($1, $2, $3, 'x', 'removed', 'Elaine')",
      [f.venueId, tonight.id, removable.id],
    ))).toBe("23514");
    // And holds only the door's own actions.
    expect(await sqlState(pool.query(
      "INSERT INTO booking_supplier_arrival_events (venue_id, booking_id, arrival_id, supplier_name, action, actor_name) VALUES ($1, $2, $3, 'x', 'opened', 'Elaine')",
      [f.venueId, tonight.id, removable.id],
    ))).toBe("23514");

    // Gone for someone nobody marked in marks them in too, by the same hand at
    // the same moment, and the history holds that arrival as well as the Gone.
    const band = (await call(f, "admin", "POST", `/venues/${f.venueId}/supplier-arrivals`, arrival(f, {
      bookingId: tonight.id, supplierName: "The Kelvin Reelers", arrivesAt: new Date(tonight.startsAt.getTime() - HOUR).toISOString(), leavesBy: null,
    }))).data as SupplierArrival;
    const gone = (await call(f, "porter", "POST", `/venues/${f.venueId}/supplier-arrivals/${band.id}/left`)).data as SupplierArrival;
    expect(gone).toMatchObject({ arrivedByName: "Ngozi", leftByName: "Ngozi" });
    const bandHistory = await db.select().from(schema.bookingSupplierArrivalEvents)
      .where(eq(schema.bookingSupplierArrivalEvents.arrivalId, band.id))
      .orderBy(asc(schema.bookingSupplierArrivalEvents.at), asc(schema.bookingSupplierArrivalEvents.action));
    expect(bandHistory.map((row) => [row.action, row.actorName, row.actorUserId, row.at.toISOString()])).toEqual([
      ["arrived", "Ngozi", f.people.porter, gone.arrivedAt],
      ["left", "Ngozi", f.people.porter, gone.leftAt],
    ]);
    expect(gone.arrivedAt).toBe(gone.leftAt);
  });

  it("holds its own rules: times in order, gone only after in, no blank words, its booking's suppliers going with it, names kept when an account goes", async () => {
    const f = await fixture();
    const base = { venue_id: f.venueId, booking_id: f.dinner.id, supplier_name: "Seeded", arrives_at: f.start };
    expect(await sqlState(insertRow({ ...base, leaves_by: f.start }))).toBe("23514");
    expect(await sqlState(insertRow({ ...base, left_at: f.start }))).toBe("23514");
    // A move held back belongs to someone marked in: taken back, it is applied.
    expect(await sqlState(insertRow({ ...base, held_move_ms: HOUR }))).toBe("23514");
    expect(await sqlState(insertRow({ ...base, supplier_name: "   " }))).toBe("23514");
    for (const column of ["category", "entrance", "contact", "note"]) {
      expect(await sqlState(insertRow({ ...base, [column]: " " })), column).toBe("23514");
    }
    const marked = await insertRow({
      ...base, arrived_at: f.start, arrived_by_user_id: f.people.hallkeeper, arrived_by_name: "Jamie",
      left_at: new Date(f.start.getTime() + HOUR), left_by_user_id: f.people.porter, left_by_name: "Ngozi",
    });
    const id = marked.rows[0]?.id ?? "";
    // Clearing the arrival of someone marked gone is refused, whoever writes it.
    expect(await sqlState(pool.query("UPDATE booking_supplier_arrivals SET arrived_at = NULL WHERE id = $1", [id]))).toBe("23514");
    expect(await sqlState(pool.query("UPDATE booking_supplier_arrivals SET contact = '' WHERE id = $1", [id]))).toBe("23514");

    // A booking deleted outright takes its suppliers and their history with it.
    const { tonight, made } = await dueTonight(f);
    await call(f, "hallkeeper", "POST", `/venues/${f.venueId}/supplier-arrivals/${made.id}/arrived`);
    await pool.query("DELETE FROM bookings WHERE id = $1", [tonight.id]);
    expect(await db.select().from(schema.bookingSupplierArrivals).where(eq(schema.bookingSupplierArrivals.bookingId, tonight.id))).toEqual([]);
    expect(await db.select().from(schema.bookingSupplierArrivalEvents).where(eq(schema.bookingSupplierArrivalEvents.bookingId, tonight.id))).toEqual([]);

    const indexes = await pool.query<{ indexname: string }>(
      "SELECT indexname FROM pg_indexes WHERE tablename IN ('booking_supplier_arrivals', 'booking_supplier_arrival_events')",
    );
    expect(indexes.rows.map((row) => row.indexname)).toEqual(expect.arrayContaining([
      "booking_supplier_arrivals_venue_arrives_idx",
      "booking_supplier_arrivals_booking_idx",
      "booking_supplier_arrivals_idempotency_idx",
      "booking_supplier_arrival_events_arrival_idx",
      "booking_supplier_arrival_events_booking_idx",
    ]));

    // An account removed outright: its id goes from the door marks, its name
    // stays as the record of who was in the building (Blake, 12 November 2026).
    await pool.query("DELETE FROM users WHERE id = $1", [f.people.hallkeeper]);
    expect(await stored(id)).toMatchObject({ arrivedByUserId: null, arrivedByName: "Jamie", leftByUserId: f.people.porter, leftByName: "Ngozi" });

    // And from the door's history of a booking the venue keeps: the account
    // goes, the name stays.
    const kept = await dueTonight(f, "The Kelvin Reelers");
    expect((await call(f, "porter", "POST", `/venues/${f.venueId}/supplier-arrivals/${kept.made.id}/arrived`)).status).toBe(200);
    await pool.query("DELETE FROM users WHERE id = $1", [f.people.porter]);
    const history = await db.select().from(schema.bookingSupplierArrivalEvents).where(eq(schema.bookingSupplierArrivalEvents.arrivalId, kept.made.id));
    expect(history.map((row) => [row.action, row.actorUserId, row.actorName])).toEqual([["arrived", null, "Ngozi"]]);
    expect(await stored(kept.made.id)).toMatchObject({ arrivedByUserId: null, arrivedByName: "Ngozi" });
    expect(await stored(id)).toMatchObject({ leftByUserId: null, leftByName: "Ngozi" });
  });

  it("clears a supplier's contact and note a year after the booking ends, keeps the rest and the door marks, and runs twice without harm", async () => {
    const f = await fixture();
    // Two dinners long past: one ended a year and an hour before the pass, one a few days inside the year.
    const ended = new Date(Math.floor((Date.now() - 800 * DAY) / 60_000) * 60_000);
    const passAt = new Date(ended.getTime() + 365 * DAY + HOUR);
    const [lapsed, kept] = await insertBoundBookings(db, [
      { venueId: f.venueId, spaceId: f.dinner.spaceId, kind: "ink", title: "TEST ONLY long past", eventType: "dinner", createdBy: f.people.admin,
        startsAt: new Date(ended.getTime() - 5 * HOUR), endsAt: ended },
      { venueId: f.venueId, spaceId: f.dinner.spaceId, kind: "ink", title: "TEST ONLY less long past", eventType: "dinner", createdBy: f.people.admin,
        startsAt: new Date(ended.getTime() + 3 * DAY), endsAt: new Date(ended.getTime() + 3 * DAY + 5 * HOUR) },
    ]);
    if (lapsed === undefined || kept === undefined) throw new Error("bookings not made");
    const marks = { arrivedAt: new Date(ended.getTime() - 6 * HOUR), arrivedByName: "Jamie", leftAt: new Date(ended.getTime() - 4 * HOUR), leftByName: "Ngozi" };
    const [old] = await db.insert(schema.bookingSupplierArrivals).values({
      venueId: f.venueId, bookingId: lapsed.id, supplierName: "The Kelvin Reelers", arrivesAt: new Date(ended.getTime() - 6 * HOUR),
      entrance: "the Glassford Street door", contact: "Siobhan 07700 900123", note: "Five players", ...marks,
    }).returning();
    const [recent] = await db.insert(schema.bookingSupplierArrivals).values({
      venueId: f.venueId, bookingId: kept.id, supplierName: "Thistle & Fern Flowers", arrivesAt: new Date(ended.getTime() + 3 * DAY - 6 * HOUR),
      contact: "Morven", note: "Vases back on Monday",
    }).returning();
    if (old === undefined || recent === undefined) throw new Error("arrivals not made");

    // The rehearsal says what would go and changes nothing. The pass reads
    // the whole database, so a run on a database reused from days before
    // also counts that run's arrivals: the counts are at least this case's
    // own, and the rows themselves say what happened to them.
    const rehearsed = await clearLapsedSupplierContacts(db, { now: passAt, dryRun: true });
    expect(rehearsed.dryRun).toBe(true);
    expect(rehearsed.arrivals).toBeGreaterThanOrEqual(1);
    expect(await stored(old.id)).toMatchObject({ contact: "Siobhan 07700 900123", note: "Five players", revision: 1 });

    const cleared = await clearLapsedSupplierContacts(db, { now: passAt });
    expect(cleared.dryRun).toBe(false);
    expect(cleared.arrivals).toBeGreaterThanOrEqual(1);
    expect(await stored(old.id)).toMatchObject({
      contact: null, note: null, revision: 2,
      // The venue's record stays: who, when, which door, and who marked them in and out.
      supplierName: "The Kelvin Reelers", entrance: "the Glassford Street door", arrivesAt: old.arrivesAt, ...marks,
    });
    expect(await stored(recent.id)).toMatchObject({ contact: "Morven", note: "Vases back on Monday", revision: 1 });
    // Again, the same night or the next: nothing more to clear, and nothing changes.
    expect(await clearLapsedSupplierContacts(db, { now: passAt })).toMatchObject({ dryRun: false, arrivals: 0 });
    expect((await stored(old.id)).revision).toBe(2);
  });

  it("lets a platform administrator read and plan a venue's suppliers", async () => {
    const f = await fixture();
    const id = randomUUID();
    await db.insert(schema.users).values({ id, venueId: null, name: "Platform", email: `${id}@arrivals.invalid`, role: "admin", platformRole: "admin" });
    const headers = { authorization: `Bearer ${JSON.stringify({ id, email: `${id}@arrivals.invalid`, name: "Platform", role: "admin", platformRole: "admin", venueId: null })}` };
    const made = await server.inject({ method: "POST", url: `/venues/${f.venueId}/supplier-arrivals`, headers, payload: arrival(f) });
    expect(made.statusCode).toBe(201);
    const read = await server.inject({ method: "GET", url: `/venues/${f.venueId}/supplier-arrivals?${window(f)}`, headers });
    expect(read.json<{ data: SupplierArrival[] }>().data.map((item) => item.supplierName)).toEqual(["Thistle & Fern Flowers"]);
  });

  // The event-day board (/ops/events/<id>) is read as its route reads it. None
  // of these events has a handoff pack: a supplier is due whether or not a
  // plan was ever compiled.
  it("shows the event's suppliers on its event-day board, in the order they are due, with no contact and no note", async () => {
    const f = await fixture();
    const url = `/venues/${f.venueId}/supplier-arrivals`;
    const note = "Rings five minutes before the van is at the door";
    const band = (await call(f, "admin", "POST", url, arrival(f, {
      supplierName: "The Kelvin Reelers", category: "band", arrivesAt: new Date(f.start.getTime() - HOUR).toISOString(), leavesBy: null, entrance: null, contact: null,
    }))).data as SupplierArrival;
    const florist = (await call(f, "admin", "POST", url, arrival(f, { note }))).data as SupplierArrival;
    expect(florist).toMatchObject({ contact: "Morven", note });

    const board = await eventDayBoardOf(f.dinner);
    expect(board.sourceStatus).toBe("missing_handoff");
    expect(board.supplierArrivals.map((line) => [line.title, line.instructionId, line.category, line.detail])).toEqual([
      ["Thistle & Fern Flowers", florist.id, "florist", "Grand Hall · Door: the Saloon's side door"],
      ["The Kelvin Reelers", band.id, "band", "Grand Hall · Door not recorded"],
    ]);
    const answered = JSON.stringify(board);
    expect(answered).not.toContain("Morven");
    expect(answered).not.toContain(note);
  });

  it("follows the door on the event-day board", async () => {
    const f = await fixture();
    const { tonight, made } = await dueTonight(f);
    const labels = async (): Promise<readonly string[]> => (await eventDayBoardOf(tonight)).supplierArrivals.map((line) => line.statusLabel);
    expect(await labels()).toEqual([expect.stringMatching(/^Due /u)]);
    expect((await call(f, "hallkeeper", "POST", `/venues/${f.venueId}/supplier-arrivals/${made.id}/arrived`)).status).toBe(200);
    expect(await labels()).toEqual([expect.stringMatching(/^Arrived /u)]);
    expect((await call(f, "porter", "POST", `/venues/${f.venueId}/supplier-arrivals/${made.id}/left`)).status).toBe(200);
    expect(await labels()).toEqual([expect.stringMatching(/^Gone /u)]);
  });

  it("gives the event-day board's times on the venue's own clock, and says who is past their time and not marked in", async () => {
    const f = await fixture();
    const { tonight, made } = await dueTonight(f);
    await db.update(schema.venues).set({ timezone: "Europe/Paris" }).where(eq(schema.venues.id, f.venueId));
    const labelsDue = async (arrivesAt: string): Promise<readonly string[]> => {
      await db.update(schema.bookingSupplierArrivals).set({ arrivesAt: new Date(arrivesAt) }).where(eq(schema.bookingSupplierArrivals.id, made.id));
      return (await eventDayBoardOf(tonight)).supplierArrivals.map((line) => line.statusLabel);
    };
    // Half past ten on a summer night in UTC is half past midnight in Paris, the day after.
    expect(await labelsDue("2099-06-11T22:30:00.000Z")).toEqual(["Due Fri 12 Jun, 00:30"]);
    expect(await labelsDue("2020-06-11T22:30:00.000Z")).toEqual(["Due Fri 12 Jun, 00:30 · not marked in"]);
  });

  it("shows nobody else's suppliers on the event-day board", async () => {
    const f = await fixture();
    const own = (await call(f, "admin", "POST", `/venues/${f.venueId}/supplier-arrivals`, arrival(f))).data as SupplierArrival;
    // Another event of the same venue has a supplier in the building, who is read
    // whatever becomes of their booking, and the other venue's has one due.
    const { tonight, made } = await dueTonight(f, "Clyde Staging");
    expect((await call(f, "hallkeeper", "POST", `/venues/${f.venueId}/supplier-arrivals/${made.id}/arrived`)).status).toBe(200);
    const theirs = await call(f, "otherAdmin", "POST", `/venues/${f.otherVenueId}/supplier-arrivals`, arrival(f, { bookingId: f.theirs.id, supplierName: "Govan Hire" }));
    expect(theirs.status).toBe(201);
    const shown = async (booking: { readonly eventId: string | null }): Promise<readonly string[]> =>
      (await eventDayBoardOf(booking)).supplierArrivals.map((line) => line.instructionId);
    expect(await shown(f.dinner)).toEqual([own.id]);
    expect(await shown(tonight)).toEqual([made.id]);
    expect(await shown(f.theirs)).toEqual([(theirs.data as SupplierArrival).id]);
    // The event of one venue, asked for as another's, finds nothing.
    expect(await listEventArrivals(db, { id: eventOf(f.dinner), venueId: f.otherVenueId })).toEqual([]);
    // Turned back to interest only, the booking takes its supplier off the board.
    await db.update(schema.bookings).set({ kind: "prospect" }).where(eq(schema.bookings.id, f.dinner.id));
    expect(await shown(f.dinner)).toEqual([]);
  });

  it("lets the suppliers of a cancelled booking go from the event-day board, except who is still in the building", async () => {
    const f = await fixture();
    const { tonight, made } = await dueTonight(f);
    const inside = (await call(f, "admin", "POST", `/venues/${f.venueId}/supplier-arrivals`, arrival(f, {
      bookingId: tonight.id, supplierName: "Clyde Staging", arrivesAt: new Date(tonight.startsAt.getTime() - HOUR).toISOString(), leavesBy: null,
    }))).data as SupplierArrival;
    expect((await call(f, "hallkeeper", "POST", `/venues/${f.venueId}/supplier-arrivals/${inside.id}/arrived`)).status).toBe(200);
    // Both due at the same time, so by name.
    expect((await eventDayBoardOf(tonight)).supplierArrivals.map((line) => line.instructionId)).toEqual([inside.id, made.id]);

    expect((await transitionBookingCore(db, office(f), tonight.id, { toState: "cancelled" })).ok).toBe(true);
    expect((await eventDayBoardOf(tonight)).supplierArrivals.map((line) => line.instructionId)).toEqual([inside.id]);
  });

  it("records a long name at the door rather than refusing the tap, clipped between characters", async () => {
    const f = await fixture();
    const { made } = await dueTonight(f);
    const id = f.people.hallkeeper;
    // The 160th character takes two UTF-16 units: a clip by units would split it.
    const name = `${"J".repeat(159)}\u{1F3BB}${"x".repeat(40)}`;
    // A header carries ASCII: the name's characters go as JSON escapes.
    const token = JSON.stringify({ id, email: `${id}@arrivals.invalid`, name, role: "hallkeeper", platformRole: "none", venueId: f.venueId })
      .replace(/[\u007f-￿]/gu, (unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, "0")}`);
    const response = await server.inject({
      method: "POST", url: `/venues/${f.venueId}/supplier-arrivals/${made.id}/arrived`, headers: { authorization: `Bearer ${token}` },
    });
    expect(response.statusCode).toBe(200);
    const recorded = response.json<{ data: SupplierArrival }>().data.arrivedByName ?? "";
    expect(Array.from(recorded)).toHaveLength(160);
    expect(recorded.endsWith("\u{1F3BB}")).toBe(true);
  });

  /** The event a booking is bound to. */
  function eventOf(booking: { readonly eventId: string | null }): string {
    if (booking.eventId === null) throw new Error("the booking has no event");
    return booking.eventId;
  }

  /** The event-day board of a booking's event, as its route reads it. */
  async function eventDayBoardOf(booking: { readonly eventId: string | null }) {
    const event = await loadEventForOpsBoard(db, eventOf(booking));
    if (event === null) throw new Error("the booking's event is not found");
    return getEventDayOpsBoard(db, event);
  }

  /** A booking of the fixture's venue starting in two hours, so its door is today's. */
  async function fixtureTonight(f: Fixture) {
    const startsAt = new Date(Math.ceil((Date.now() + 2 * HOUR) / 60_000) * 60_000);
    const [booking] = await insertBoundBookings(db, [{
      venueId: f.venueId, spaceId: f.dinner.spaceId, kind: "ink", title: "TEST ONLY tonight", eventType: "dinner", createdBy: f.people.admin,
      startsAt, endsAt: new Date(startsAt.getTime() + 4 * HOUR),
    }]);
    if (booking === undefined) throw new Error("booking not made");
    return booking;
  }
});
