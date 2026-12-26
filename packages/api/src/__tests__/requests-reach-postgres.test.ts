import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import Fastify, { type FastifyInstance } from "fastify";
import { Pool, type PoolClient } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { and, eq, inArray, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { OPERATING_SETTINGS_DEFAULTS, STAFF_AUDIENCE_ROLES, type UserRole } from "@omnitwin/types";
import * as schema from "../db/schema.js";
import { spaceRoutes } from "../routes/spaces.js";
import { venueRoutes } from "../routes/venues.js";
import { executeConversationCommand } from "../services/conversation-commands.js";
import { EMAIL_RETRY_MS, planNextWake } from "../services/escalation-scheduler.js";
import { pushForRequestReopened } from "../services/push-triggers.js";
import {
  SEEN_ESCALATES_FOR_MS,
  createRequestCore,
  handoverShiftCore,
  listRequestsForVenue,
  runEscalationEmailPass,
  runRequestEscalationPass,
  transitionRequestCore,
  type RequestActor,
  type RequestDeny,
} from "../services/requests.js";

// ---------------------------------------------------------------------------
// A request on the floor reaches the right person, stays with whoever took
// it, and never goes quiet (T-1034), on migrated PostgreSQL: what two people,
// or a person and the escalation sweep, do to one request in the same moment;
// who an escalation reaches; which page of the list a request is on; and by
// whose times a venue runs that has set nothing of its own (T-1111).
//
// Never loads .env and never falls back to DATABASE_URL. The target is the
// explicitly named disposable cluster the request tests use. The sweep is
// house-wide, so every case that runs it does so at instants of its own, in
// 2001, before any other suite's request can be due, and leaves nothing due.
// ---------------------------------------------------------------------------

// The venue and space routes below authenticate with the test-mode bearer.
process.env["NODE_ENV"] = "test";
const target = process.env["VENVIEWER_REQUESTS_TEST_DATABASE_URL"];
if (target !== undefined) {
  const parsed = new URL(target);
  if (parsed.protocol !== "postgresql:" || parsed.hostname !== "127.0.0.1"
    || parsed.pathname !== "/venviewer_lane9_test" || parsed.search !== "" || parsed.hash !== "") {
    throw new Error("Request tests require the explicit disposable database venviewer_lane9_test on 127.0.0.1");
  }
}

function granted<T>(result: T | RequestDeny): Exclude<T, RequestDeny> {
  if (typeof result === "object" && result !== null && "ok" in result && (result as { ok: unknown }).ok === false) {
    throw new Error(`expected success, got ${result.code}: ${result.error}`);
  }
  return result as Exclude<T, RequestDeny>;
}

/** Midday on a weekday, outside every venue's quiet hours. */
const NOON = new Date("2001-01-10T12:00:00.000Z");
const after = (from: Date, ms: number): Date => new Date(from.getTime() + ms);

const OUTLINE = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }];

describe.skipIf(target === undefined)("a request reaches the right person and stays with them", () => {
  let pool: Pool;
  let db: ReturnType<typeof drizzle<typeof schema>>;
  let server: FastifyInstance;
  const venues: string[] = [];

  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    pool = new Pool({
      connectionString: target, application_name: `reach_${randomUUID()}`, max: 8,
      options: "-c statement_timeout=10000 -c lock_timeout=8000",
    });
    const name = (await pool.query<{ name: string }>("SELECT current_database() AS name")).rows[0]?.name;
    expect(name).toBe("venviewer_lane9_test");
    await migrate(drizzle(pool), { migrationsFolder: resolve(import.meta.dirname, "../../drizzle") });
    db = drizzle(pool, { schema });
    server = Fastify();
    await server.register(venueRoutes, { db, prefix: "/venues" });
    await server.register(spaceRoutes, { db, prefix: "/venues/:venueId/spaces" });
    await server.ready();
  }, 120_000);

  // The sweep and its plan read every venue: nothing of a case is left due, or
  // waiting for its email, for the case or the suite after it.
  afterEach(async () => {
    if (venues.length === 0) return;
    await db.update(schema.requests).set({ escalatedAt: NOON, escalationEmailedAt: NOON }).where(inArray(schema.requests.venueId, venues));
    venues.length = 0;
  });

  afterAll(async () => {
    await server.close();
    await pool.end();
  });

  type Label = "admin" | "manager" | "hallkeeper" | "staff";
  const NAMES: Readonly<Record<Label, string>> = { admin: "The administrator", manager: "Isla", hallkeeper: "Elaine", staff: "Fiona" };

  const addressOf = (id: string): string => `${id}@reach.invalid`;

  async function person(venueId: string, role: UserRole, name: string): Promise<RequestActor> {
    const id = randomUUID();
    await db.insert(schema.users).values({ id, venueId, name, email: addressOf(id), role });
    return { id, name, role, venueId, platformRole: "none" };
  }

  async function fixture(roles: readonly Label[] = ["admin", "manager", "hallkeeper", "staff"]) {
    const venueId = randomUUID(), roomId = randomUUID(), otherRoomId = randomUUID(), eventId = randomUUID(), bookingId = randomUUID();
    venues.push(venueId);
    await db.insert(schema.venues).values({ id: venueId, name: "TEST ONLY reach", slug: venueId, address: "Disposable fixture" });
    await db.insert(schema.spaces).values([
      { id: roomId, venueId, name: "Grand Hall", slug: "grand-hall", widthM: "21", lengthM: "10", heightM: "7", floorPlanOutline: OUTLINE },
      { id: otherRoomId, venueId, name: "Saloon", slug: "saloon", widthM: "12", lengthM: "8", heightM: "5", floorPlanOutline: OUTLINE },
    ]);
    const people = {} as Record<Label, RequestActor>;
    for (const role of roles) people[role] = await person(venueId, role, NAMES[role]);
    await db.insert(schema.events).values({ id: eventId, venueId, name: "Fixture event" });
    await db.insert(schema.bookings).values({
      id: bookingId, venueId, spaceId: roomId, eventId, kind: "ink", title: "Fixture booking",
      startsAt: new Date("2030-01-10T10:00:00.000Z"), endsAt: new Date("2030-01-10T12:00:00.000Z"),
    });
    await db.insert(schema.venueSettings).values({ venueId, requestEscalationSeconds: 180, escalationNowSeconds: 180 });
    return { venueId, roomId, otherRoomId, eventId, bookingId, people };
  }
  type Fixture = Awaited<ReturnType<typeof fixture>>;
  /** What asking needs of a venue: a room, whoever asks, and a booking and its event where there are any. */
  interface Floor {
    readonly venueId: string;
    readonly roomId: string;
    readonly bookingId: string | null;
    readonly eventId: string | null;
    readonly people: { readonly hallkeeper: RequestActor };
  }

  function press(f: Floor, over: Partial<Parameters<typeof createRequestCore>[3]> = {}): Parameters<typeof createRequestCore>[3] {
    return { roomId: f.roomId, bookingId: f.bookingId, eventId: f.eventId, kind: "chairs", quantity: 6, urgency: "now", detail: null, idempotencyKey: randomUUID(), ...over };
  }
  const ask = async (f: Floor, over: Partial<Parameters<typeof createRequestCore>[3]> = {}): Promise<string> =>
    granted(await createRequestCore(db, f.people.hallkeeper, f.venueId, press(f, over))).request.id;
  const step = async (actor: RequestActor, id: string, to: Parameters<typeof transitionRequestCore>[3]) =>
    granted(await transitionRequestCore(db, actor, id, to));
  const rowOf = async (id: string): Promise<typeof schema.requests.$inferSelect> => {
    const [row] = await db.select().from(schema.requests).where(eq(schema.requests.id, id));
    if (row === undefined) throw new Error("expected the request");
    return row;
  };
  const dueAt = (id: string, at: Date) => db.update(schema.requests).set({ escalationDueAt: at }).where(eq(schema.requests.id, id));
  const inboxOf = (f: Floor) => db.select().from(schema.eventPlanNotifications).where(eq(schema.eventPlanNotifications.venueId, f.venueId));

  /** One pass at `now`: what it did for one request, and the letters it sent. */
  async function sweep(id: string, now: Date) {
    const letters: { readonly to: string; readonly html: string }[] = [];
    const pass = await runRequestEscalationPass(db, { now, send: (letter) => { letters.push({ to: letter.to, html: letter.html }); return Promise.resolve(true); } });
    expect(pass.failed).toEqual([]);
    return { escalated: pass.escalated.filter((item) => item.request.id === id), letters };
  }

  /** The house-wide plan wakes for a request of this suite's: nothing of
   *  another suite's is due before 2010. */
  const wakesForOurs = (wake: number | null): boolean => wake !== null && wake < Date.parse("2010-01-01T00:00:00.000Z");

  /** Until this suite's own connections stand waiting for a lock. */
  async function waitingOnLocks(): Promise<void> {
    await expect.poll(async () => Number((await pool.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM pg_stat_activity WHERE application_name = current_setting('application_name') AND wait_event_type = 'Lock'",
    )).rows[0]?.count), { timeout: 5_000 }).toBeGreaterThanOrEqual(1);
  }

  /** Somebody who holds rows in a transaction of their own while the rest of
   *  the case runs, and lets go at the end whatever happened. */
  async function holding(work: (holder: PoolClient) => Promise<void>): Promise<void> {
    const holder = await pool.connect();
    try {
      await holder.query("BEGIN");
      await work(holder);
      await holder.query("COMMIT");
    } finally {
      await holder.query("ROLLBACK").catch(() => undefined);
      holder.release();
    }
  }

  // --- The event before the request ------------------------------------------

  // A writer that takes the event first and wants the request, beside one that
  // tells the inbox about the request: whoever tells the inbox must be waiting
  // for the event with the request still free, or the two stop each other.
  const throughTheLedger = (f: Fixture, id: string) => executeConversationCommand(db, f.people.staff, f.venueId, {
    kind: "request.reopen", commandId: randomUUID(), requestId: id, payload: { note: "Still short." },
  });
  it.each([
    ["an escalation", async (_f: Fixture, id: string) => { expect((await sweep(id, NOON)).escalated).toHaveLength(1); }],
    ["a reopening", async (f: Fixture, id: string) => { expect((await step(f.people.staff, id, { to: "reopened", note: "Still short." })).request.state).toBe("reopened"); }],
    ["a reopening kept on a phone and sent later", async (f: Fixture, id: string) => { expect((await throughTheLedger(f, id)).ack).toMatchObject({ outcome: "applied" }); }],
  ])("%s waits for the event with the request still free, and both writers finish", async (what, write) => {
    const f = await fixture();
    const id = await ask(f);
    if (what === "an escalation") await dueAt(id, after(NOON, -1_000));
    else await step(f.people.hallkeeper, id, { to: "resolved", outcome: "done" });

    let writing: Promise<void> = Promise.resolve();
    await holding(async (holder) => {
      await holder.query("SELECT id FROM events WHERE id = $1 FOR UPDATE", [f.eventId]);
      writing = write(f, id);
      writing.catch(() => undefined);
      await waitingOnLocks();
      expect((await holder.query("SELECT id FROM requests WHERE id = $1 FOR UPDATE NOWAIT", [id])).rowCount).toBe(1);
      await holder.query("UPDATE requests SET detail = 'Reworded meanwhile.' WHERE id = $1", [id]);
    });
    await writing;
    expect((await rowOf(id)).detail).toBe("Reworded meanwhile.");
  });

  // --- Who has it ------------------------------------------------------------

  it("finishes nothing for somebody who took the request over in the same moment", async () => {
    const f = await fixture();
    const id = await ask(f);
    await step(f.people.hallkeeper, id, { to: "accepted" });
    let finishing: Promise<unknown> = Promise.resolve();
    await holding(async (holder) => {
      await holder.query("SELECT id FROM requests WHERE id = $1 FOR UPDATE", [id]);
      finishing = transitionRequestCore(db, f.people.hallkeeper, id, { to: "resolved", outcome: "done" });
      await waitingOnLocks();
      // Handed to Fiona and taken by her: accepted, as Elaine's screen shows it.
      await holder.query("UPDATE requests SET owner_user_id = $2, owner_name = 'Fiona' WHERE id = $1", [id, f.people.staff.id]);
    });
    expect(await finishing).toMatchObject({ ok: false, status: 409, code: "REQUEST_STATE_CONFLICT", error: "Fiona has this now.", ownerName: "Fiona" });
    expect(await rowOf(id)).toMatchObject({ state: "accepted", ownerUserId: f.people.staff.id, outcome: null });
  });

  it("hands nothing over to somebody the request was not handed to by then", async () => {
    const f = await fixture();
    const id = await ask(f);
    await step(f.people.hallkeeper, id, { to: "accepted" });
    await step(f.people.hallkeeper, id, { to: "handed-over", toUserId: f.people.staff.id });
    let taking: Promise<unknown> = Promise.resolve();
    await holding(async (holder) => {
      await holder.query("SELECT id FROM requests WHERE id = $1 FOR UPDATE", [id]);
      taking = transitionRequestCore(db, f.people.staff, id, { to: "accepted" });
      await waitingOnLocks();
      await holder.query("UPDATE requests SET handover_to_user_id = $2, handover_to_name = 'Isla' WHERE id = $1", [id, f.people.manager.id]);
    });
    expect(await taking).toMatchObject({ ok: false, status: 409 });
    expect(await rowOf(id)).toMatchObject({ state: "handed-over", ownerUserId: f.people.hallkeeper.id, handoverToUserId: f.people.manager.id });
  });

  it("does not let a step pressed before the request was finished finish it a second time", async () => {
    const f = await fixture();
    const id = await ask(f);
    const first = (await step(f.people.hallkeeper, id, { to: "accepted" })).request;
    expect(first.roundStartedAt).toBe(first.createdAt);
    const pressed = {
      to: "resolved" as const, outcome: "done" as const,
      expectedState: "accepted" as const, expectedOwnerUserId: f.people.hallkeeper.id, expectedRoundStartedAt: first.roundStartedAt,
    };
    // Finished on another screen, opened again by the office, taken again by the same person.
    await step(f.people.hallkeeper, id, { to: "resolved", outcome: "done" });
    const reopened = (await step(f.people.manager, id, { to: "reopened", note: "Two are broken." })).request;
    expect(reopened.roundStartedAt).toBe(reopened.reopenedAt);
    await step(f.people.hallkeeper, id, { to: "accepted" });

    expect(await transitionRequestCore(db, f.people.hallkeeper, id, pressed)).toMatchObject({
      ok: false, status: 409, code: "REQUEST_STATE_CONFLICT", error: "This request was finished and opened again before this step arrived.",
    });
    // The same press kept on a phone, through the ledger, is refused the same way.
    const kept = await executeConversationCommand(db, f.people.hallkeeper, f.venueId, {
      kind: "request.resolve", commandId: randomUUID(), requestId: id, expectedState: "accepted",
      expectedOwnerUserId: f.people.hallkeeper.id, expectedRoundStartedAt: first.roundStartedAt, payload: { outcome: "done" },
    });
    expect(kept.ack).toMatchObject({ outcome: "rejected", status: 409, code: "REQUEST_STATE_CONFLICT" });
    expect(await rowOf(id)).toMatchObject({ state: "accepted", outcome: null });
    // Pressed on what the screen shows now, it is finished.
    expect((await step(f.people.hallkeeper, id, { ...pressed, expectedRoundStartedAt: reopened.roundStartedAt })).request.state).toBe("resolved");
  });

  it("finishes nothing that was finished and opened again in the same moment", async () => {
    const f = await fixture();
    const id = await ask(f);
    await step(f.people.hallkeeper, id, { to: "accepted" });
    let finishing: Promise<unknown> = Promise.resolve();
    await holding(async (holder) => {
      await holder.query("SELECT id FROM requests WHERE id = $1 FOR UPDATE", [id]);
      finishing = transitionRequestCore(db, f.people.hallkeeper, id, { to: "resolved", outcome: "done" });
      await waitingOnLocks();
      // Its second round reads as the first did: accepted, and hers.
      await holder.query("UPDATE requests SET reopened_at = now() WHERE id = $1", [id]);
    });
    expect(await finishing).toMatchObject({ ok: false, status: 409 });
    expect(await rowOf(id)).toMatchObject({ state: "accepted", outcome: null });
  });

  // --- The end of a shift ------------------------------------------------------

  it("hands over everything the person holds, however much that is", async () => {
    const f = await fixture();
    const many = 104;
    await db.insert(schema.requests).values(Array.from({ length: many }, (_, index) => ({
      venueId: f.venueId, bookingId: f.bookingId, eventId: f.eventId, roomId: f.roomId, kind: "chairs" as const, urgency: "routine" as const,
      requestedByName: "Fiona", requestedByRole: "staff", audienceRoles: [...STAFF_AUDIENCE_ROLES], idempotencyKey: randomUUID(),
      state: "accepted" as const, ownerUserId: f.people.hallkeeper.id, ownerName: "Elaine", acceptedAt: NOON, createdAt: after(NOON, index),
    })));
    const handed = granted(await handoverShiftCore(db, f.people.hallkeeper, f.venueId, f.people.staff.id));
    expect([handed.handedOver.length, handed.refused]).toEqual([many, 0]);
    const left = await db.select({ id: schema.requests.id }).from(schema.requests)
      .where(and(eq(schema.requests.venueId, f.venueId), eq(schema.requests.state, "accepted")));
    expect(left).toEqual([]);
  }, 30_000);

  it("leaves a request that moved on while the shift was being handed over, and counts it", async () => {
    const f = await fixture();
    const [first, second] = [await ask(f), await ask(f, { kind: "cleaning" })];
    for (const id of [first, second]) await step(f.people.hallkeeper, id, { to: "accepted" });
    let handing: Promise<unknown> = Promise.resolve();
    await holding(async (holder) => {
      await holder.query("SELECT id FROM requests WHERE id = $1 FOR UPDATE", [first]);
      handing = handoverShiftCore(db, f.people.hallkeeper, f.venueId, f.people.staff.id);
      await waitingOnLocks();
      // Meanwhile, on her phone, Elaine hands the second one to Isla.
      await pool.query(
        "UPDATE requests SET state = 'handed-over', handover_to_user_id = $2, handover_to_name = 'Isla', handed_over_at = now() WHERE id = $1",
        [second, f.people.manager.id],
      );
    });
    expect(await handing).toMatchObject({ ok: true, refused: 1, handedOver: [{ id: first, handoverToUserId: f.people.staff.id }] });
    expect(await rowOf(second)).toMatchObject({ state: "handed-over", handoverToUserId: f.people.manager.id });
  });

  it("does not hand over what a colleague has taken while a manager's shift was being handed over", async () => {
    const f = await fixture();
    const [first, second] = [await ask(f), await ask(f, { kind: "cleaning" })];
    // A manager may hand on anybody's request, so "only its owner may" does not stop this one.
    for (const id of [first, second]) await step(f.people.manager, id, { to: "accepted" });
    let handing: Promise<unknown> = Promise.resolve();
    await holding(async (holder) => {
      await holder.query("SELECT id FROM requests WHERE id = $1 FOR UPDATE", [first]);
      handing = handoverShiftCore(db, f.people.manager, f.venueId, f.people.staff.id);
      await waitingOnLocks();
      // Handed to Elaine on another phone and taken by her: accepted, as it was read, and no longer the manager's.
      await pool.query("UPDATE requests SET owner_user_id = $2, owner_name = 'Elaine', accepted_at = now() WHERE id = $1", [second, f.people.hallkeeper.id]);
    });
    expect(await handing).toMatchObject({ ok: true, refused: 1, handedOver: [{ id: first, handoverToUserId: f.people.staff.id }] });
    expect(await rowOf(second)).toMatchObject({ state: "accepted", ownerUserId: f.people.hallkeeper.id, handoverToUserId: null });
  });

  // --- Where it is sent ----------------------------------------------------------

  it("sends nothing to a room the booking has left, and says where it is now", async () => {
    const f = await fixture();
    const sent = press(f);
    const made = granted(await createRequestCore(db, f.people.hallkeeper, f.venueId, sent));
    await db.update(schema.bookings).set({ spaceId: f.otherRoomId }).where(eq(schema.bookings.id, f.bookingId));

    expect(await createRequestCore(db, f.people.hallkeeper, f.venueId, press(f))).toMatchObject({
      ok: false, status: 409, code: "BOOKING_ROOM_CHANGED", error: "This booking is in Saloon now, so nothing was sent. Ask again from there.",
    });
    // The press the server had already taken, sent again after its answer was lost.
    expect(await createRequestCore(db, f.people.hallkeeper, f.venueId, sent)).toMatchObject({ ok: true, replay: true, request: { id: made.request.id }, notificationIds: [] });
    expect(granted(await createRequestCore(db, f.people.hallkeeper, f.venueId, press(f, { roomId: f.otherRoomId }))).request.roomName).toBe("Saloon");

    await db.update(schema.bookings).set({ deletedAt: new Date() }).where(eq(schema.bookings.id, f.bookingId));
    expect(await createRequestCore(db, f.people.hallkeeper, f.venueId, press(f, { roomId: f.otherRoomId }))).toMatchObject({
      ok: false, status: 409, code: "BOOKING_GONE", error: "This booking is no longer in the diary, so nothing was sent.",
    });
    expect(await createRequestCore(db, f.people.hallkeeper, f.venueId, sent)).toMatchObject({ ok: true, replay: true, request: { id: made.request.id } });
    const rows = await db.select({ roomId: schema.requests.roomId }).from(schema.requests).where(eq(schema.requests.venueId, f.venueId));
    expect(rows.map((row) => row.roomId).sort()).toEqual([f.roomId, f.otherRoomId].sort());
  });

  // --- The list ------------------------------------------------------------------

  it("reads the list page by page to its last request, none twice and none left out", async () => {
    const f = await fixture();
    const row = (at: Date, audienceRoles: readonly string[] = STAFF_AUDIENCE_ROLES) => ({
      id: randomUUID(), venueId: f.venueId, roomId: f.roomId, kind: "chairs" as const, urgency: "routine" as const, requestedByName: "Fiona",
      requestedByRole: "staff", audienceRoles: [...audienceRoles], idempotencyKey: randomUUID(), createdAt: at,
    });
    // Seven made in one instant, and between them and the rest, five the hallkeeper may not read.
    const seven = Array.from({ length: 7 }, () => row(NOON));
    const office = Array.from({ length: 5 }, (_, index) => row(after(NOON, 1_000 + index), ["admin", "manager"]));
    const newest = [row(after(NOON, 5_000)), row(after(NOON, 6_000))];
    await db.insert(schema.requests).values([...seven, ...office, ...newest]);

    const read = async (actor: RequestActor, limit: number): Promise<string[]> => {
      const ids: string[] = [];
      for (let page = 0; page < 20; page += 1) {
        const olderThan = ids.at(-1);
        const listed = granted(await listRequestsForVenue(db, actor, f.venueId, { status: "open", limit, ...(olderThan === undefined ? {} : { olderThan }) }));
        ids.push(...listed.map((item) => item.id));
        if (listed.length < limit) return ids;
      }
      throw new Error("the list never ended");
    };
    const newestFirst = [...newest.map((item) => item.id).reverse(), ...seven.map((item) => item.id).sort().reverse()];
    // A page is full while there is more: the five the hallkeeper may not read take no place in it.
    expect(granted(await listRequestsForVenue(db, f.people.hallkeeper, f.venueId, { status: "open", limit: 4 })).map((item) => item.id)).toEqual(newestFirst.slice(0, 4));
    expect(await read(f.people.hallkeeper, 4)).toEqual(newestFirst);
    expect(await read(f.people.hallkeeper, 3)).toEqual(newestFirst);
    expect(new Set(await read(f.people.admin, 4)).size).toBe(14);

    const elsewhere = await fixture();
    expect(await listRequestsForVenue(db, f.people.hallkeeper, f.venueId, { status: "open", limit: 4, olderThan: await ask(elsewhere) }))
      .toMatchObject({ ok: false, status: 400, code: "REQUEST_NOT_IN_VENUE" });
  });

  it("tells each reader whether an escalated request was escalated to them", async () => {
    const f = await fixture();
    const [escalated, waiting] = [await ask(f), await ask(f, { kind: "cleaning" })];
    await db.update(schema.requests).set({ escalatedAt: NOON }).where(eq(schema.requests.id, escalated));
    const toMe = async (actor: RequestActor) => new Map(granted(await listRequestsForVenue(db, actor, f.venueId, { status: "open", limit: 50 }))
      .map((item) => [item.id, item.escalatedToYou]));
    expect(await toMe(f.people.admin)).toEqual(new Map([[escalated, true], [waiting, false]]));
    expect(await toMe(f.people.hallkeeper)).toEqual(new Map([[escalated, false], [waiting, false]]));
    // The venue names Isla: its escalations are hers, and the administrator's no longer.
    await db.update(schema.venueSettings).set({ dutyAdminUserId: f.people.manager.id }).where(eq(schema.venueSettings.venueId, f.venueId));
    expect((await toMe(f.people.manager)).get(escalated)).toBe(true);
    expect((await toMe(f.people.admin)).get(escalated)).toBe(false);
  });

  // --- Who hears that nobody came --------------------------------------------------

  it("escalates a request that was only seen, on the window it already had", async () => {
    const f = await fixture();
    const id = await ask(f);
    const seen = (await step(f.people.staff, id, { to: "acknowledged" })).request;
    expect(seen.escalationDueAt).not.toBeNull();
    await dueAt(id, after(NOON, 60_000));
    expect(await planNextWake(db, NOON.getTime())).toBe(NOON.getTime() + 60_000);
    expect((await sweep(id, NOON)).escalated).toEqual([]);

    const { escalated, letters } = await sweep(id, after(NOON, 60_000));
    expect(escalated.map((item) => [item.reason, item.recipientUserIds, item.emailedAdmins])).toEqual([["unowned", [f.people.admin.id], 1]]);
    expect(letters.map((letter) => letter.to)).toEqual([`${f.people.admin.id}@reach.invalid`]);
    const inbox = (await inboxOf(f)).filter((row) => row.recipientUserId === f.people.admin.id);
    expect(inbox.map((row) => row.body)).toEqual(["Elaine asked for this now. It has been seen, and nobody has taken it yet."]);
    expect((await rowOf(id)).state).toBe("acknowledged");
  });

  it.each([
    ["handed on again", "handover_due_at"],
    ["finished and opened again", "escalation_due_at"],
  ] as const)("gives a request %s while the check was on its way to it the whole of its new wait", async (what, due) => {
    const f = await fixture();
    const id = await ask(f);
    if (what === "handed on again") {
      await step(f.people.hallkeeper, id, { to: "accepted" });
      await step(f.people.hallkeeper, id, { to: "handed-over", toUserId: f.people.staff.id });
      await db.update(schema.requests).set({ handoverDueAt: after(NOON, -1_000) }).where(eq(schema.requests.id, id));
    } else {
      await dueAt(id, after(NOON, -1_000));
    }
    let checking: ReturnType<typeof sweep> = Promise.resolve({ escalated: [], letters: [] });
    await holding(async (holder) => {
      await holder.query("SELECT id FROM events WHERE id = $1 FOR UPDATE", [f.eventId]);
      checking = sweep(id, NOON);
      checking.catch(() => undefined);
      await waitingOnLocks();
      await holder.query(`UPDATE requests SET ${due} = $2 WHERE id = $1`, [id, after(NOON, 60_000)]);
    });
    expect((await checking).escalated).toEqual([]);
    expect((await rowOf(id)).escalatedAt).toBeNull();
    // Its own time comes, and nobody has it yet.
    expect((await sweep(id, after(NOON, 60_000))).escalated).toHaveLength(1);
  });

  it("leaves a request that was seen and left long ago where it is, and wakes for none", async () => {
    const f = await fixture();
    const [longAgo, today] = [await ask(f), await ask(f, { kind: "cleaning" })];
    for (const id of [longAgo, today]) await step(f.people.staff, id, { to: "acknowledged" });
    await dueAt(longAgo, after(NOON, -SEEN_ESCALATES_FOR_MS));
    await dueAt(today, after(NOON, -SEEN_ESCALATES_FOR_MS + 1));
    expect(await planNextWake(db, NOON.getTime())).toBe(NOON.getTime() - SEEN_ESCALATES_FOR_MS + 1);
    const pass = await runRequestEscalationPass(db, { now: NOON, send: () => Promise.resolve(true) });
    expect(pass.escalated.map((item) => item.request.id)).toEqual([today]);
    expect(wakesForOurs(await planNextWake(db, NOON.getTime()))).toBe(false);
    // One nobody has even looked at stays due, however old.
    const untouched = await ask(f, { kind: "av" });
    await dueAt(untouched, after(NOON, -30 * SEEN_ESCALATES_FOR_MS));
    expect((await sweep(untouched, NOON)).escalated).toHaveLength(1);
  });

  it("tells the managers of a venue that has no administrator, and says nobody was told where it has neither", async () => {
    const managed = await fixture(["manager", "hallkeeper"]);
    const first = await ask(managed);
    await dueAt(first, after(NOON, -1_000));
    const told = await sweep(first, NOON);
    expect(told.escalated.map((item) => item.recipientUserIds)).toEqual([[managed.people.manager.id]]);
    expect(told.letters).toHaveLength(1);
    expect((await rowOf(first)).escalationEmailedAt).toEqual(NOON);

    const alone = await fixture(["hallkeeper"]);
    const second = await ask(alone);
    await dueAt(second, after(NOON, -1_000));
    const { escalated, letters } = await sweep(second, NOON);
    expect(escalated.map((item) => [item.recipientUserIds, item.emailedAdmins, item.emailDeferred])).toEqual([[[], 0, false]]);
    expect(letters).toEqual([]);
    // Escalated, and never called emailed. No pass wakes the database for it…
    expect(await rowOf(second)).toMatchObject({ escalatedAt: NOON, escalationEmailedAt: null });
    expect(wakesForOurs(await planNextWake(db, NOON.getTime(), new Map(), NOON.getTime()))).toBe(false);
    // …until the venue has somebody, and then its email goes.
    const admin = await person(alone.venueId, "admin", "The new administrator");
    expect(await planNextWake(db, NOON.getTime(), new Map(), NOON.getTime())).toBe(NOON.getTime() + EMAIL_RETRY_MS);
    const sentTo: string[] = [];
    const later = await runEscalationEmailPass(db, { now: after(NOON, 60_000), send: (letter) => { sentTo.push(letter.to); return Promise.resolve(true); } });
    expect(later.map((item) => item.requestId)).toEqual([second]);
    expect(sentTo).toEqual([`${admin.id}@reach.invalid`]);
  });

  it.each([
    ["since it was asked for", 7, "7 minutes"],
    ["since it was handed over", 4, "4 minutes"],
    ["since it was reopened", 6, "6 minutes"],
  ])("counts the wait in the letter %s", async (since, minutes, words) => {
    const f = await fixture();
    const id = await ask(f);
    const began = after(NOON, -minutes * 60_000);
    const asked = since === "since it was asked for" ? began : after(NOON, -3 * 3_600_000);
    if (since === "since it was handed over") {
      await step(f.people.hallkeeper, id, { to: "accepted" });
      await step(f.people.hallkeeper, id, { to: "handed-over", toUserId: f.people.staff.id });
    } else if (since === "since it was reopened") {
      await step(f.people.hallkeeper, id, { to: "resolved", outcome: "done" });
      await step(f.people.staff, id, { to: "reopened", note: "Still short." });
    }
    await db.update(schema.requests).set({
      createdAt: asked, escalationDueAt: after(NOON, -1_000),
      ...(since === "since it was handed over" ? { handedOverAt: began, handoverDueAt: after(NOON, -1_000) } : {}),
      ...(since === "since it was reopened" ? { reopenedAt: began } : {}),
    }).where(eq(schema.requests.id, id));
    const { letters } = await sweep(id, NOON);
    expect(letters).toHaveLength(1);
    expect(letters[0]?.html.replace(/<!--.*?-->/gu, "")).toContain(words);
  });

  it("sends the administrator to the site this server is for", async () => {
    const now = new Date("2001-02-14T12:00:00.000Z");
    const f = await fixture();
    const id = await ask(f);
    await dueAt(id, after(now, -1_000));
    const site = process.env["FRONTEND_URL"], retired = process.env["APP_URL"];
    process.env["FRONTEND_URL"] = "https://venue.example.test/";
    process.env["APP_URL"] = "https://elsewhere.example.test";
    try {
      const { letters } = await sweep(id, now);
      expect(letters).toHaveLength(1);
      expect(letters[0]?.html).toContain("https://venue.example.test/hallkeeper/today");
      expect(letters[0]?.html).not.toContain("elsewhere.example.test");
      expect(letters[0]?.html).not.toContain("venviewer.com/hallkeeper");
    } finally {
      if (site === undefined) delete process.env["FRONTEND_URL"];
      else process.env["FRONTEND_URL"] = site;
      if (retired === undefined) delete process.env["APP_URL"];
      else process.env["APP_URL"] = retired;
    }
  });

  // --- Asked for again ---------------------------------------------------------------

  it("tells the floor again when a finished request is reopened, once, by whichever door", async () => {
    const f = await fixture();
    const id = await ask(f);
    const before = (await inboxOf(f)).length;
    await step(f.people.hallkeeper, id, { to: "resolved", outcome: "done" });
    expect((await step(f.people.staff, id, { to: "reopened", note: "Two are broken." })).notificationIds).toHaveLength(STAFF_AUDIENCE_ROLES.length);
    const again = (await inboxOf(f)).slice(before);
    expect(again).toHaveLength(STAFF_AUDIENCE_ROLES.length);
    const news = (await inboxOf(f)).filter((row) => row.title.startsWith("Asked for again"));
    expect(news.map((row) => row.audienceRole).sort()).toEqual([...STAFF_AUDIENCE_ROLES].sort());
    expect(new Set(news.map((row) => [row.title, row.body, row.severity, row.recipientUserId, row.eventId].join(" | ")))).toEqual(new Set([
      ["Asked for again: Chairs × 6 · Grand Hall", "Reopened by Fiona: Two are broken.", "urgent", null, f.eventId].join(" | "),
    ]));

    // Finished and reopened again, by a press kept on a phone: news once more, and its replay is not.
    await step(f.people.hallkeeper, id, { to: "resolved", outcome: "done" });
    const command = { kind: "request.reopen" as const, commandId: randomUUID(), requestId: id, payload: { note: "Still two." } };
    const kept = await executeConversationCommand(db, f.people.staff, f.venueId, command);
    expect(kept.changed).toMatchObject({ kind: "request.updated", request: { state: "reopened" } });
    expect(kept.changed !== null && "notificationIds" in kept.changed ? kept.changed.notificationIds : []).toHaveLength(STAFF_AUDIENCE_ROLES.length);
    expect((await executeConversationCommand(db, f.people.staff, f.venueId, command)).changed).toBeNull();
    expect((await inboxOf(f)).filter((row) => row.title.startsWith("Asked for again"))).toHaveLength(2 * STAFF_AUDIENCE_ROLES.length);
    // Every other step tells no inbox anything.
    expect((await step(f.people.hallkeeper, id, { to: "accepted" })).notificationIds).toEqual([]);
  });

  it("sends a reopened request to every phone on the floor but the one that reopened it, each time it is reopened", async () => {
    const f = await fixture();
    const phone = async (who: RequestActor): Promise<string> => {
      const endpoint = `https://push.example.test/${who.id}`;
      await pool.query("INSERT INTO push_subscriptions (user_id, venue_id, endpoint, p256dh, auth, device_kind) VALUES ($1, $2, $3, 'k', 'a', 'phone')", [who.id, f.venueId, endpoint]);
      return endpoint;
    };
    const [elaine, fiona] = [await phone(f.people.hallkeeper), await phone(f.people.staff)];
    const id = await ask(f);
    const pushed: { readonly endpoint: string; readonly title: unknown; readonly body: unknown }[] = [];
    const deps = {
      send: (subscription: { readonly endpoint: string }, payload: string) => {
        const said = JSON.parse(payload) as { readonly title: unknown; readonly body: unknown };
        pushed.push({ endpoint: subscription.endpoint, title: said.title, body: said.body });
        return Promise.resolve({ statusCode: 201 });
      },
    };
    const reopen = async (by: RequestActor) => {
      await step(f.people.hallkeeper, id, { to: "resolved", outcome: "done" });
      const { request } = await step(by, id, { to: "reopened", note: "Two are broken." });
      await pushForRequestReopened(db, request, by, deps);
      // The same reopening told twice is told once.
      await pushForRequestReopened(db, request, by, deps);
    };
    await reopen(f.people.staff);
    expect(pushed).toEqual([{ endpoint: elaine, title: "Asked for again: Chairs × 6 · Grand Hall", body: "Fiona reopened this, Grand Hall." }]);
    await reopen(f.people.hallkeeper);
    expect(pushed.slice(1)).toEqual([{ endpoint: fiona, title: "Asked for again: Chairs × 6 · Grand Hall", body: "Elaine reopened this, Grand Hall." }]);
    // A phone that has rung for one reopening rings for the next.
    await reopen(f.people.staff);
    expect(pushed.slice(2).map((ring) => ring.endpoint)).toEqual([elaine]);
  });

  // --- A venue that has set nothing of its own ------------------------------------------

  const as = (who: Omit<RequestActor, "name">): { authorization: string } => ({
    authorization: `Bearer ${JSON.stringify({ ...who, email: addressOf(who.id), name: "Fixture person" })}`,
  });

  async function postedId(url: string, by: Omit<RequestActor, "name">, payload: Record<string, unknown>): Promise<string> {
    const res = await server.inject({ method: "POST", url, headers: as(by), payload });
    expect(res.statusCode, res.body).toBe(201);
    return (JSON.parse(res.body) as { data: { id: string } }).data.id;
  }

  /** A venue the way the product makes one: Venviewer makes it, its
   *  administrator adds the room, and nobody has set anything. */
  async function newVenue() {
    const venueId = await postedId("/venues", { id: randomUUID(), role: "admin", venueId: null, platformRole: "admin" }, {
      name: "TEST ONLY reach, nothing set", slug: randomUUID(), address: "Disposable fixture",
    });
    venues.push(venueId);
    const people = {
      admin: await person(venueId, "admin", NAMES.admin),
      secondAdmin: await person(venueId, "admin", "The second administrator"),
      hallkeeper: await person(venueId, "hallkeeper", NAMES.hallkeeper),
      staff: await person(venueId, "staff", NAMES.staff),
    };
    const roomId = await postedId(`/venues/${venueId}/spaces`, people.admin, {
      name: "Grand Hall", slug: "grand-hall", heightM: 7, floorPlanOutline: OUTLINE, sortOrder: 0,
    });
    return { venueId, roomId, bookingId: null, eventId: null, people };
  }

  const settingsRowsOf = (f: Floor) => db.select().from(schema.venueSettings).where(eq(schema.venueSettings.venueId, f.venueId));

  /** As if it had been asked for at `at`: the wait it was given moves with it,
   *  and a request that was given none still has none. */
  const askedForAt = (id: string, at: Date) => db.update(schema.requests).set({
    createdAt: at,
    updatedAt: at,
    escalationDueAt: sql`${schema.requests.escalationDueAt} - (${schema.requests.createdAt} - ${at.toISOString()}::timestamptz)`,
  }).where(eq(schema.requests.id, id));

  const addressesOf = (...people: readonly RequestActor[]): readonly string[] => people.map((who) => addressOf(who.id)).sort();
  /** Which of these people a pass wrote to, once for each letter. */
  const lettersTo = (letters: readonly { readonly to: string }[], ...people: readonly RequestActor[]): readonly string[] =>
    letters.map((letter) => letter.to).filter((to) => addressesOf(...people).includes(to)).sort();
  const stillWaitingIn = async (f: Floor): Promise<readonly (string | null)[]> =>
    (await inboxOf(f)).filter((row) => row.title.startsWith("Still waiting")).map((row) => row.recipientUserId).sort();

  it("gives a request at a venue that has set nothing the house's time", async () => {
    const f = await newVenue();
    expect(await settingsRowsOf(f)).toEqual([]);
    for (const [urgency, seconds] of [["now", 120], ["soon", 300], ["routine", 900]] as const) {
      const row = await rowOf(await ask(f, { urgency }));
      expect(row.escalationDueAt, urgency).toEqual(after(row.createdAt, seconds * 1_000));
    }
    expect(await settingsRowsOf(f)).toEqual([]);
  });

  it("gives a relief there the house's five minutes, and a request opened again a new wait", async () => {
    const f = await newVenue();
    const handed = await ask(f);
    await step(f.people.hallkeeper, handed, { to: "accepted" });
    await step(f.people.hallkeeper, handed, { to: "handed-over", toUserId: f.people.staff.id });
    const relief = await rowOf(handed);
    expect(relief.handoverDueAt).toEqual(after(relief.handedOverAt ?? NOON, 300_000));
    await db.update(schema.requests).set({ handoverDueAt: after(NOON, -1_000) }).where(eq(schema.requests.id, handed));
    expect((await sweep(handed, NOON)).escalated.map((item) => item.reason)).toEqual(["handover"]);

    // Finished long after its first wait had run out, and opened again.
    const again = await ask(f, { urgency: "routine" });
    await dueAt(again, after(NOON, -1_000));
    await step(f.people.hallkeeper, again, { to: "resolved", outcome: "done" });
    await step(f.people.staff, again, { to: "reopened", note: "Still short." });
    const opened = await rowOf(again);
    expect(opened.escalationDueAt).toEqual(after(opened.reopenedAt ?? NOON, 900_000));
  });

  it("tells every administrator there once nobody has taken it, in the inbox and by email, once", async () => {
    const f = await newVenue();
    const { admin, secondAdmin } = f.people;
    const id = await ask(f);
    await askedForAt(id, after(NOON, -120_000));
    expect(await planNextWake(db, after(NOON, -120_000).getTime())).toBe(NOON.getTime());

    const early = await sweep(id, after(NOON, -1_000));
    expect(early.escalated).toEqual([]);
    expect(lettersTo(early.letters, admin, secondAdmin)).toEqual([]);
    expect(await stillWaitingIn(f)).toEqual([]);

    const { escalated, letters } = await sweep(id, NOON);
    expect(escalated.map((item) => [item.reason, [...item.recipientUserIds].sort(), item.emailedAdmins, item.emailDeferred]))
      .toEqual([["unowned", [admin.id, secondAdmin.id].sort(), 2, false]]);
    expect(lettersTo(letters, admin, secondAdmin)).toEqual(addressesOf(admin, secondAdmin));
    expect(await stillWaitingIn(f)).toEqual([admin.id, secondAdmin.id].sort());
    expect((await rowOf(id)).escalationEmailedAt).toEqual(NOON);

    const second = await sweep(id, after(NOON, 60_000));
    expect(second.escalated).toEqual([]);
    expect(lettersTo(second.letters, admin, secondAdmin)).toEqual([]);
    expect(await stillWaitingIn(f)).toHaveLength(2);
  });

  it("keeps the emails there until seven in the morning, and tells the inbox at once", async () => {
    const night = new Date("2001-01-10T22:30:00.000Z"), seven = new Date("2001-01-11T07:00:00.000Z");
    const f = await newVenue();
    const { admin, secondAdmin } = f.people;
    const id = await ask(f);
    await askedForAt(id, after(night, -120_000));

    const { escalated, letters } = await sweep(id, night);
    expect(escalated.map((item) => [item.emailDeferred, item.emailedAdmins])).toEqual([[true, 0]]);
    expect(await stillWaitingIn(f)).toEqual([admin.id, secondAdmin.id].sort());
    expect(lettersTo(letters, admin, secondAdmin)).toEqual([]);
    expect(await planNextWake(db, night.getTime())).toBe(seven.getTime());

    const emailPassAt = async (now: Date): Promise<readonly string[]> => {
      const sent: { readonly to: string }[] = [];
      await runEscalationEmailPass(db, { now, send: (letter) => { sent.push({ to: letter.to }); return Promise.resolve(true); } });
      return lettersTo(sent, admin, secondAdmin);
    };
    expect(await emailPassAt(after(seven, -60_000))).toEqual([]);
    expect(await emailPassAt(seven)).toEqual(addressesOf(admin, secondAdmin));
    expect(await emailPassAt(after(seven, 60_000))).toEqual([]);
    expect((await rowOf(id)).escalationEmailedAt).toEqual(seven);
  });

  it("leaves a venue that has times and quiet hours of its own with them", async () => {
    const night = new Date("2001-01-10T22:30:00.000Z");
    const own = await fixture(), plain = await newVenue();
    await db.update(schema.venueSettings).set({ quietHoursStart: "23:00", quietHoursEnd: "06:00" }).where(eq(schema.venueSettings.venueId, own.venueId));
    const [ours, theirs] = [await ask(own), await ask(plain)];
    const made = await rowOf(ours);
    expect(made.escalationDueAt).toEqual(after(made.createdAt, 180_000));

    await askedForAt(ours, after(night, -180_000));
    await askedForAt(theirs, after(night, -120_000));
    const { escalated, letters } = await sweep(ours, night);
    expect(escalated.map((item) => [item.emailDeferred, item.emailedAdmins])).toEqual([[false, 1]]);
    expect(lettersTo(letters, own.people.admin, plain.people.admin, plain.people.secondAdmin)).toEqual(addressesOf(own.people.admin));
    expect(await rowOf(ours)).toMatchObject({ escalatedAt: night, escalationEmailedAt: night });
    // The other venue's went to its inbox in the same pass; its letters wait for the morning.
    expect(await rowOf(theirs)).toMatchObject({ escalatedAt: night, escalationEmailedAt: null });
  });

  it("leaves a request from before a venue had any time where it is, until somebody opens it again or hands it on", async () => {
    const f = await newVenue();
    const { hallkeeper, staff, secondAdmin } = f.people;
    const [untaken, handedOn] = [await ask(f), await ask(f, { kind: "cleaning" })];
    await step(hallkeeper, handedOn, { to: "accepted" });
    await step(hallkeeper, handedOn, { to: "handed-over", toUserId: staff.id });
    // Both as such a request stands in the table: raised long ago, with no due time.
    const longAgo = after(NOON, -30 * 86_400_000);
    await db.update(schema.requests).set({ escalationDueAt: null, createdAt: longAgo, updatedAt: longAgo }).where(inArray(schema.requests.id, [untaken, handedOn]));
    await db.update(schema.requests).set({ handedOverAt: longAgo, handoverDueAt: null }).where(eq(schema.requests.id, handedOn));

    expect(wakesForOurs(await planNextWake(db, NOON.getTime()))).toBe(false);
    const pass = await runRequestEscalationPass(db, { now: NOON, send: () => Promise.resolve(true) });
    expect(pass.escalated.filter((item) => item.request.venueId === f.venueId)).toEqual([]);
    expect(await stillWaitingIn(f)).toEqual([]);
    for (const id of [untaken, handedOn]) {
      expect(await rowOf(id)).toMatchObject({ escalationDueAt: null, handoverDueAt: null, escalatedAt: null });
    }
    const open = granted(await listRequestsForVenue(db, hallkeeper, f.venueId, { status: "open", limit: 50 }));
    expect(open.map((item) => item.id).sort()).toEqual([untaken, handedOn].sort());

    // From here on somebody asks again, or hands on, and that step begins a wait.
    await step(hallkeeper, untaken, { to: "resolved", outcome: "done" });
    await step(staff, untaken, { to: "reopened", note: "Still short." });
    const opened = await rowOf(untaken);
    expect(opened.escalationDueAt).toEqual(after(opened.reopenedAt ?? NOON, 120_000));
    await step(hallkeeper, handedOn, { to: "handed-over", toUserId: secondAdmin.id });
    const relief = await rowOf(handedOn);
    expect(relief.handoverDueAt).toEqual(after(relief.handedOverAt ?? NOON, 300_000));
  });

  it("sends nobody a letter for a pile of old requests, and wakes for none of them, while a new one beside them goes out", async () => {
    const f = await newVenue();
    const { admin, secondAdmin, hallkeeper, staff } = f.people;
    // Twelve that nobody has taken, as they stand from before the venue had any time: raised between
    // more than a year ago and this morning, unseen, seen or handed on, and none with a due time.
    const pile: string[] = [];
    for (const days of [400, 30, 1, 0]) {
      for (const how of ["unseen", "seen", "handed on"] as const) {
        const id = await ask(f, { urgency: how === "unseen" ? "now" : "soon" });
        if (how === "seen") await step(staff, id, { to: "acknowledged" });
        if (how === "handed on") {
          await step(hallkeeper, id, { to: "accepted" });
          await step(hallkeeper, id, { to: "handed-over", toUserId: staff.id });
        }
        const at = after(NOON, -days * 86_400_000 - 3_600_000);
        await db.update(schema.requests).set({
          createdAt: at, updatedAt: at, escalationDueAt: null, handoverDueAt: null, ...(how === "handed on" ? { handedOverAt: at } : {}),
        }).where(eq(schema.requests.id, id));
        pile.push(id);
      }
    }
    expect(wakesForOurs(await planNextWake(db, NOON.getTime()))).toBe(false);

    const asked = await ask(f);
    await askedForAt(asked, after(NOON, -120_000));
    const letters: { readonly to: string }[] = [];
    const send = (letter: { readonly to: string }): Promise<boolean> => { letters.push({ to: letter.to }); return Promise.resolve(true); };
    const pass = await runRequestEscalationPass(db, { now: NOON, send });
    expect(pass.failed).toEqual([]);
    expect(pass.escalated.filter((item) => item.request.venueId === f.venueId).map((item) => item.request.id)).toEqual([asked]);
    await runEscalationEmailPass(db, { now: after(NOON, 60_000), send });

    // One letter to each administrator, for the new one, and one line in each inbox.
    expect(lettersTo(letters, admin, secondAdmin, hallkeeper, staff)).toEqual(addressesOf(admin, secondAdmin));
    expect(await stillWaitingIn(f)).toEqual([admin.id, secondAdmin.id].sort());
    for (const id of pile) {
      expect(await rowOf(id)).toMatchObject({ escalationDueAt: null, handoverDueAt: null, escalatedAt: null, escalationEmailedAt: null });
    }
    expect(wakesForOurs(await planNextWake(db, after(NOON, 60_000).getTime()))).toBe(false);
  });

  it("answers what a venue runs by", async () => {
    const f = await newVenue();
    const url = `/venues/${f.venueId}/operating-settings`;
    const read = await server.inject({ method: "GET", url, headers: as(f.people.hallkeeper) });
    expect(read.statusCode, read.body).toBe(200);
    expect(JSON.parse(read.body)).toEqual({ data: { ...OPERATING_SETTINGS_DEFAULTS, dayBoundaryHour: 0 } });
    expect(await settingsRowsOf(f)).toEqual([]);

    // The first thing the venue sets makes its row, with the defaults round it.
    const saved = await server.inject({ method: "PATCH", url, headers: as(f.people.admin), payload: { escalationNowSeconds: 90 } });
    expect(saved.statusCode, saved.body).toBe(200);
    const reread = await server.inject({ method: "GET", url, headers: as(f.people.hallkeeper) });
    expect(JSON.parse(reread.body)).toEqual({ data: { ...OPERATING_SETTINGS_DEFAULTS, escalationNowSeconds: 90, dayBoundaryHour: 4 } });
    const next = await rowOf(await ask(f));
    expect(next.escalationDueAt).toEqual(after(next.createdAt, 90_000));
  });
});
