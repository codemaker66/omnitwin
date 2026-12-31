import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import Fastify from "fastify";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { STAFF_AUDIENCE_ROLES } from "@omnitwin/types";
import * as schema from "../db/schema.js";
import { EMAIL_RETRY_MS, planNextWake } from "../services/escalation-scheduler.js";
import { notificationRoutes } from "../routes/event-plan-lifecycle.js";
import { pushForRequestEscalated } from "../services/push-triggers.js";
import { insertBoundBookings } from "../services/event-binding.js";
import {
  EscalationEmailPassIncomplete,
  countRequestsWaiting,
  createRequestCore,
  listRequestsForVenue,
  handoverShiftCore,
  readRequest,
  runEscalationEmailPass,
  runRequestEscalationPass,
  serializeRequest,
  transitionRequestCore,
  type RequestActor,
  type RequestDeny,
} from "../services/requests.js";

// The gates that only real rows can prove: venue tenancy, the audience fixed
// at creation, the idempotency replay, two phones racing on the same request,
// and the escalation window read from venue_settings rather than from code.
//
// Never loads .env and never falls back to DATABASE_URL. The target must be an
// explicitly named disposable cluster on this machine.
// The notification routes below authenticate with the test-mode bearer.
process.env["NODE_ENV"] = "test";
const target = process.env["VENVIEWER_REQUESTS_TEST_DATABASE_URL"];
if (target !== undefined) {
  const parsed = new URL(target);
  if (parsed.protocol !== "postgresql:"
    || parsed.hostname !== "127.0.0.1"
    || parsed.pathname !== "/venviewer_lane9_test"
    || parsed.search !== ""
    || parsed.hash !== "") {
    throw new Error("Request tests require the explicit disposable database venviewer_lane9_test on 127.0.0.1");
  }
}

describe.skipIf(target === undefined)("requests on migrated PostgreSQL", () => {
  let pool: Pool;
  let db: ReturnType<typeof drizzle<typeof schema>>;

  /** Narrow a list result by its deny shape: `Array.isArray` widens a
   *  readonly array to `any[]`, which is exactly the unsafety the house lint
   *  refuses. */
  function isDeny(result: readonly unknown[] | RequestDeny): result is RequestDeny {
    return "ok" in result;
  }

  function listed<T>(result: readonly T[] | RequestDeny): readonly T[] {
    if (isDeny(result)) throw new Error(`expected a list, not ${result.code}`);
    return result;
  }

  /** One escalation pass that must fail on nothing: what it escalated. The
   *  pass reports a request it failed on rather than throwing (T-768). */
  async function escalate(...args: Parameters<typeof runRequestEscalationPass>): Promise<Awaited<ReturnType<typeof runRequestEscalationPass>>["escalated"]> {
    const pass = await runRequestEscalationPass(...args);
    expect(pass.failed).toEqual([]);
    return pass.escalated;
  }

  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    pool = new Pool({
      connectionString: target,
      application_name: `lane9_requests_${randomUUID()}`,
      max: 8,
      options: "-c statement_timeout=10000 -c lock_timeout=8000",
    });
    const name = (await pool.query<{ name: string }>("SELECT current_database() AS name")).rows[0]?.name;
    expect(name).toBe("venviewer_lane9_test");
    // The journal, applied to the confirmed disposable target: a fresh
    // database (CI's) gets every migration, a migrated one gets nothing.
    await migrate(drizzle(pool), { migrationsFolder: resolve(import.meta.dirname, "../../drizzle") });
    db = drizzle(pool, { schema });
  }, 120_000);

  afterAll(async () => { await pool.end(); });

  interface Fixture {
    readonly venueId: string;
    readonly otherVenueId: string;
    readonly roomId: string;
    readonly foreignRoomId: string;
    readonly bookingId: string;
    readonly hallkeeper: RequestActor;
    readonly staff: RequestActor;
    readonly admin: RequestActor;
    readonly outsider: RequestActor;
    readonly adminEmail: string;
  }

  async function fixture(escalationSeconds: number | null = 180): Promise<Fixture> {
    const venueId = randomUUID();
    const otherVenueId = randomUUID();
    const roomId = randomUUID();
    const foreignRoomId = randomUUID();
    const bookingId = randomUUID();
    const outline = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }];

    for (const id of [venueId, otherVenueId]) {
      await db.insert(schema.venues).values({
        id, name: "TEST ONLY lane 9 requests", slug: id, address: "Disposable fixture",
      });
    }
    await db.insert(schema.spaces).values([
      { id: roomId, venueId, name: "Grand Hall", slug: "grand-hall", widthM: "21", lengthM: "10", heightM: "7", floorPlanOutline: outline },
      { id: foreignRoomId, venueId: otherVenueId, name: "Someone else's room", slug: "other", widthM: "5", lengthM: "5", heightM: "3", floorPlanOutline: outline },
    ]);

    const people = {
      hallkeeper: { id: randomUUID(), role: "hallkeeper", venueId },
      staff: { id: randomUUID(), role: "staff", venueId },
      admin: { id: randomUUID(), role: "admin", venueId },
      outsider: { id: randomUUID(), role: "hallkeeper", venueId: otherVenueId },
    } as const;
    for (const [label, person] of Object.entries(people)) {
      await db.insert(schema.users).values({
        id: person.id,
        venueId: person.venueId,
        name: `Fixture ${label}`,
        email: `${person.id}@lane9.invalid`,
        role: person.role,
      });
    }

    // A confirmed booking is written with its event (the bind).
    await insertBoundBookings(db, [{
      id: bookingId, venueId, spaceId: roomId, kind: "ink", title: "Fixture booking",
      createdBy: people.admin.id,
      startsAt: new Date("2030-01-10T10:00:00.000Z"),
      endsAt: new Date("2030-01-10T12:00:00.000Z"),
    }]);

    if (escalationSeconds !== null) {
      // The "now" window; the other windows and quiet hours keep the
      // decided defaults (soon 300 s, routine 900 s, quiet 22:00 to 07:00).
      await db.insert(schema.venueSettings).values({
        venueId, requestEscalationSeconds: escalationSeconds, escalationNowSeconds: escalationSeconds,
      });
    }

    const actor = (
      person: { readonly id: string; readonly role: string; readonly venueId: string },
      name: string,
    ): RequestActor => ({
      id: person.id, name, role: person.role, venueId: person.venueId, platformRole: "none",
    });

    return {
      venueId, otherVenueId, roomId, foreignRoomId, bookingId,
      hallkeeper: actor(people.hallkeeper, "Elaine"),
      staff: actor(people.staff, "Fiona"),
      admin: actor(people.admin, "The administrator"),
      outsider: actor(people.outsider, "Someone from elsewhere"),
      adminEmail: `${people.admin.id}@lane9.invalid`,
    };
  }

  function press(
    f: Fixture,
    over: Partial<Parameters<typeof createRequestCore>[3]> = {},
  ): Parameters<typeof createRequestCore>[3] {
    return {
      roomId: f.roomId,
      bookingId: f.bookingId,
      eventId: null,
      kind: "refreshments",
      quantity: 6,
      urgency: "now",
      detail: "Six more jugs of water on the top table, please.",
      idempotencyKey: randomUUID(),
      ...over,
    };
  }

  it("makes a request, stamps it sent, and writes its first step of history", async () => {
    const f = await fixture();
    const made = await createRequestCore(db, f.hallkeeper, f.venueId, press(f));
    if (!("request" in made)) throw new Error("expected a request");

    expect(made.request.state).toBe("sent");
    expect(made.request.roomName).toBe("Grand Hall");
    expect(made.request.requestedByName).toBe("Elaine");
    expect(made.replay).toBe(false);

    const history = await db.select().from(schema.requestStatusHistory)
      .where(eq(schema.requestStatusHistory.requestId, made.request.id));
    expect(history).toHaveLength(1);
    expect(history[0]?.fromState).toBeNull();
    expect(history[0]?.toState).toBe("sent");

    // The inbox copy: one row per floor role, and none for a role that works
    // the pipeline or reaches the venue only through an event share.
    const inbox = await db.select({ role: schema.eventPlanNotifications.audienceRole, opens: schema.eventPlanNotifications.actionPath })
      .from(schema.eventPlanNotifications)
      .where(eq(schema.eventPlanNotifications.venueId, f.venueId));
    expect(inbox.map((row) => row.role).sort()).toEqual(["admin", "hallkeeper", "manager", "staff"]);
    // Each copy opens the board on this request, not a board to look for it on.
    expect(new Set(inbox.map((row) => row.opens))).toEqual(new Set([`/hallkeeper/today?request=${made.request.id}`]));
  });

  it("counts exactly the unread the inbox lists, and nothing from another venue", async () => {
    // The dashboard's one unread number comes from /notifications/unread-count
    // and the panel lists /notifications. The two queries repeat one
    // visibility rule, so they are held to the same answer on real rows.
    const f = await fixture();
    await createRequestCore(db, f.hallkeeper, f.venueId, press(f));
    await createRequestCore(db, f.staff, f.venueId, press(f, { urgency: "routine" }));

    const server = Fastify();
    await server.register(notificationRoutes, { db, prefix: "/notifications" });
    await server.ready();
    const as = (actor: RequestActor): { authorization: string } => ({
      authorization: `Bearer ${JSON.stringify({
        id: actor.id, email: `${actor.id}@lane9.invalid`, name: actor.name, role: actor.role, venueId: actor.venueId,
      })}`,
    });
    const count = async (actor: RequestActor): Promise<number> => {
      const res = await server.inject({ method: "GET", url: "/notifications/unread-count", headers: as(actor) });
      expect(res.statusCode).toBe(200);
      return (JSON.parse(res.body) as { data: { unread: number } }).data.unread;
    };
    const unreadList = async (actor: RequestActor): Promise<readonly string[]> => {
      const res = await server.inject({ method: "GET", url: "/notifications?status=unread&limit=100", headers: as(actor) });
      expect(res.statusCode).toBe(200);
      return (JSON.parse(res.body) as { data: { id: string }[] }).data.map((row) => row.id);
    };

    try {
      const listed = await unreadList(f.hallkeeper);
      expect(listed.length).toBe(2);
      expect(await count(f.hallkeeper)).toBe(listed.length);

      const first = listed[0];
      if (first === undefined) throw new Error("expected an unread notification");
      const read = await server.inject({ method: "PATCH", url: `/notifications/${first}/read`, headers: as(f.hallkeeper) });
      expect(read.statusCode).toBe(200);
      expect(await count(f.hallkeeper)).toBe(1);
      expect(await unreadList(f.hallkeeper)).toHaveLength(1);

      const elsewhere = await unreadList(f.outsider);
      expect(await count(f.outsider)).toBe(elsewhere.length);
      expect(elsewhere).not.toContain(first);
    } finally {
      await server.close();
    }
  });

  it("returns the SAME request when the same press arrives twice", async () => {
    const f = await fixture();
    const body = press(f);
    const first = await createRequestCore(db, f.hallkeeper, f.venueId, body);
    const second = await createRequestCore(db, f.staff, f.venueId, body);
    if (!("request" in first) || !("request" in second)) throw new Error("expected requests");

    expect(second.request.id).toBe(first.request.id);
    expect(second.replay).toBe(true);
    // The replay wrote nothing: still one row, and the requester is still the
    // person who actually pressed the button.
    expect(second.request.requestedByName).toBe("Elaine");
    const rows = await db.select().from(schema.requests)
      .where(eq(schema.requests.idempotencyKey, body.idempotencyKey));
    expect(rows).toHaveLength(1);
  });

  it("returns one request when two phones press the same key at the same instant", async () => {
    const f = await fixture();
    const body = press(f);
    const [a, b] = await Promise.all([
      createRequestCore(db, f.hallkeeper, f.venueId, body),
      createRequestCore(db, f.staff, f.venueId, body),
    ]);
    if (!("request" in a) || !("request" in b)) throw new Error("expected requests");
    expect(a.request.id).toBe(b.request.id);
    const rows = await db.select().from(schema.requests)
      .where(eq(schema.requests.idempotencyKey, body.idempotencyKey));
    expect(rows).toHaveLength(1);
  });

  it("fixes the audience at creation and never widens it afterwards", async () => {
    const f = await fixture();
    const made = await createRequestCore(db, f.hallkeeper, f.venueId, press(f));
    if (!("request" in made)) throw new Error("expected a request");
    const audienceAtCreation = [...made.request.audienceRoles].sort();
    expect(audienceAtCreation).toEqual([...STAFF_AUDIENCE_ROLES].sort());
    for (const offFloor of ["client", "planner", "sales", "caterer"]) {
      expect(audienceAtCreation).not.toContain(offFloor);
    }

    await transitionRequestCore(db, f.staff, made.request.id, { to: "acknowledged" });
    const after = await transitionRequestCore(db, f.admin, made.request.id, { to: "accepted" });
    if (!("request" in after)) throw new Error("expected a request");
    expect([...after.request.audienceRoles].sort()).toEqual(audienceAtCreation);

    const [row] = await db.select().from(schema.requests).where(eq(schema.requests.id, made.request.id));
    expect([...(row?.audienceRoles ?? [])].sort()).toEqual(audienceAtCreation);
  });

  it("hides a request from a colleague who is not in its audience", async () => {
    const f = await fixture();
    const narrowId = randomUUID();
    await db.insert(schema.requests).values({
      id: narrowId, venueId: f.venueId, roomId: f.roomId, kind: "access", urgency: "routine",
      requestedByUserId: f.admin.id, requestedByName: "The administrator", requestedByRole: "admin",
      audienceRoles: ["admin"], idempotencyKey: randomUUID(),
    });

    const seenByHallkeeper = listed(await listRequestsForVenue(db, f.hallkeeper, f.venueId, { status: "open", limit: 50 }));
    expect(seenByHallkeeper.map((item) => item.id)).not.toContain(narrowId);

    const seenByAdmin = listed(await listRequestsForVenue(db, f.admin, f.venueId, { status: "open", limit: 50 }));
    expect(seenByAdmin.map((item) => item.id)).toContain(narrowId);

    const readDenied = await readRequest(db, f.hallkeeper, narrowId);
    expect("status" in readDenied && readDenied.status).toBe(403);
    const moveDenied = await transitionRequestCore(db, f.hallkeeper, narrowId, { to: "acknowledged" });
    expect("status" in moveDenied && moveDenied.status).toBe(403);
  });

  it("keeps another venue's floor out", async () => {
    const f = await fixture();
    const made = await createRequestCore(db, f.hallkeeper, f.venueId, press(f));
    if (!("request" in made)) throw new Error("expected a request");

    const create = await createRequestCore(db, f.outsider, f.venueId, press(f));
    expect("status" in create && create.status).toBe(403);
    const list = await listRequestsForVenue(db, f.outsider, f.venueId, { status: "open", limit: 50 });
    expect(isDeny(list) && list.status).toBe(403);
    const read = await readRequest(db, f.outsider, made.request.id);
    expect("status" in read && read.status).toBe(403);
    const move = await transitionRequestCore(db, f.outsider, made.request.id, { to: "acknowledged" });
    expect("status" in move && move.status).toBe(403);
  });

  it("refuses a room that belongs to a different venue", async () => {
    const f = await fixture();
    const made = await createRequestCore(db, f.hallkeeper, f.venueId, press(f, { roomId: f.foreignRoomId }));
    expect("status" in made && made.status).toBe(400);
    expect("code" in made && made.code).toBe("ROOM_NOT_IN_VENUE");
  });

  it("refuses an event that belongs to a different venue, and names one of its own", async () => {
    const f = await fixture();
    const theirs = randomUUID(), ours = randomUUID();
    await db.insert(schema.events).values([
      { id: theirs, venueId: f.otherVenueId, createdBy: f.outsider.id, name: "Someone else's dinner" },
      { id: ours, venueId: f.venueId, createdBy: f.admin.id, name: "The Smith wedding" },
    ]);
    const refused = await createRequestCore(db, f.hallkeeper, f.venueId, press(f, { bookingId: null, eventId: theirs }));
    expect("status" in refused && refused.status).toBe(400);
    expect("code" in refused && refused.code).toBe("EVENT_NOT_IN_VENUE");
    expect(await db.select({ id: schema.requests.id }).from(schema.requests).where(eq(schema.requests.eventId, theirs))).toEqual([]);
    const made = await createRequestCore(db, f.hallkeeper, f.venueId, press(f, { bookingId: null, eventId: ours }));
    if (!("request" in made)) throw new Error("expected a request");
    expect(made.request.eventId).toBe(ours);
  });

  it("refuses a booking that is not part of the event the request names", async () => {
    const f = await fixture();
    const [bound] = await db.select({ eventId: schema.bookings.eventId }).from(schema.bookings).where(eq(schema.bookings.id, f.bookingId));
    if (bound?.eventId === null || bound?.eventId === undefined) throw new Error("the fixture booking is bound to its event");
    const another = randomUUID();
    await db.insert(schema.events).values({ id: another, venueId: f.venueId, createdBy: f.admin.id, name: "Another dinner" });
    const refused = await createRequestCore(db, f.hallkeeper, f.venueId, press(f, { eventId: another }));
    expect("code" in refused && refused.code).toBe("BOOKING_NOT_ON_EVENT");
    const made = await createRequestCore(db, f.hallkeeper, f.venueId, press(f, { eventId: bound.eventId }));
    if (!("request" in made)) throw new Error("expected a request");
    expect(made.request.eventId).toBe(bound.eventId);
  });

  it("walks the ladder and stamps each step", async () => {
    const f = await fixture();
    const made = await createRequestCore(db, f.hallkeeper, f.venueId, press(f));
    if (!("request" in made)) throw new Error("expected a request");

    const seen = await transitionRequestCore(db, f.staff, made.request.id, { to: "acknowledged" });
    if (!("request" in seen)) throw new Error("expected a request");
    expect(seen.request.state).toBe("acknowledged");
    expect(seen.request.acknowledgedAt).not.toBeNull();

    const taken = await transitionRequestCore(db, f.staff, made.request.id, { to: "accepted" });
    if (!("request" in taken)) throw new Error("expected a request");
    expect(taken.request.ownerName).toBe("Fiona");

    const done = await transitionRequestCore(db, f.staff, made.request.id, {
      to: "resolved", outcome: "done", note: "Water is on the table.",
    });
    if (!("request" in done)) throw new Error("expected a request");
    expect(done.request.state).toBe("resolved");
    expect(done.request.outcome).toBe("done");
    expect(done.request.outcomeNote).toBe("Water is on the table.");

    const history = await db.select().from(schema.requestStatusHistory)
      .where(eq(schema.requestStatusHistory.requestId, made.request.id));
    expect(history).toHaveLength(4);
  });

  it("lets only one of two colleagues win the same step", async () => {
    const f = await fixture();
    const made = await createRequestCore(db, f.hallkeeper, f.venueId, press(f));
    if (!("request" in made)) throw new Error("expected a request");

    const [a, b] = await Promise.all([
      transitionRequestCore(db, f.staff, made.request.id, { to: "accepted" }),
      transitionRequestCore(db, f.admin, made.request.id, { to: "accepted" }),
    ]);
    const wins = [a, b].filter((result) => "request" in result);
    const losses = [a, b].filter((result) => "status" in result && result.status === 409);
    expect(wins).toHaveLength(1);
    expect(losses).toHaveLength(1);
  });

  it("refuses to move a request that is already finished", async () => {
    const f = await fixture();
    const made = await createRequestCore(db, f.hallkeeper, f.venueId, press(f));
    if (!("request" in made)) throw new Error("expected a request");
    await transitionRequestCore(db, f.staff, made.request.id, { to: "resolved", outcome: "done" });
    const again = await transitionRequestCore(db, f.staff, made.request.id, { to: "accepted" });
    expect("status" in again && again.status).toBe(409);
  });

  it("reads the escalation window from the venue's row, not from code", async () => {
    const withWindow = await fixture(180);
    const urgent = await createRequestCore(db, withWindow.hallkeeper, withWindow.venueId, press(withWindow));
    if (!("request" in urgent)) throw new Error("expected a request");
    expect(urgent.request.escalationDueAt).not.toBeNull();
    const due = Date.parse(urgent.request.escalationDueAt ?? "");
    const made = Date.parse(urgent.request.createdAt);
    expect(Math.round((due - made) / 1000)).toBe(180);

    const noWindow = await fixture(null);
    const unwatched = await createRequestCore(db, noWindow.hallkeeper, noWindow.venueId, press(noWindow));
    if (!("request" in unwatched)) throw new Error("expected a request");
    expect(unwatched.request.escalationDueAt).toBeNull();
  });

  it("gives soon and routine requests their own windows from the venue's row (goal 19 S7)", async () => {
    const f = await fixture(180);
    const soon = await createRequestCore(db, f.hallkeeper, f.venueId, press(f, { urgency: "soon" }));
    const calm = await createRequestCore(db, f.hallkeeper, f.venueId, press(f, { urgency: "routine" }));
    if (!("request" in soon) || !("request" in calm)) throw new Error("expected requests");
    const window = (made: { readonly escalationDueAt: string | null; readonly createdAt: string }): number =>
      Math.round((Date.parse(made.escalationDueAt ?? "") - Date.parse(made.createdAt)) / 1000);
    expect(window(soon.request)).toBe(300);
    expect(window(calm.request)).toBe(900);
  });

  it("escalates to the duty admin alone when one is named, and to every administrator when the named one has left", async () => {
    const f = await fixture(180);
    const secondAdminId = randomUUID();
    await db.insert(schema.users).values({ id: secondAdminId, venueId: f.venueId, name: "Second admin", email: `${secondAdminId}@lane9.invalid`, role: "admin" });
    await db.update(schema.venueSettings).set({ dutyAdminUserId: f.admin.id }).where(eq(schema.venueSettings.venueId, f.venueId));

    const sentTo: string[] = [];
    const send = (payload: { readonly to: string }): Promise<boolean> => { sentTo.push(payload.to); return Promise.resolve(true); };
    // 13:00 UTC on a weekday in June: outside quiet hours on the venue's clock.
    const daytime = new Date("2026-06-10T13:00:00.000Z");
    const made = await createRequestCore(db, f.hallkeeper, f.venueId, press(f));
    if (!("request" in made)) throw new Error("expected a request");
    await db.update(schema.requests).set({ escalationDueAt: new Date(daytime.getTime() - 1000) }).where(eq(schema.requests.id, made.request.id));
    const first = await escalate(db, { now: daytime, send });
    const mine = first.find((item) => item.request.id === made.request.id);
    expect(mine?.recipientUserIds).toEqual([f.admin.id]);
    expect(mine?.reason).toBe("unowned");
    expect(mine?.emailDeferred).toBe(false);
    expect(sentTo).toEqual([f.adminEmail]);

    // The named duty admin moves on: the next escalation reaches every administrator.
    await db.update(schema.users).set({ venueId: f.otherVenueId }).where(eq(schema.users.id, f.admin.id));
    const again = await createRequestCore(db, f.hallkeeper, f.venueId, press(f));
    if (!("request" in again)) throw new Error("expected a request");
    await db.update(schema.requests).set({ escalationDueAt: new Date(daytime.getTime() - 1000) }).where(eq(schema.requests.id, again.request.id));
    const second = await escalate(db, { now: daytime, send });
    expect(second.find((item) => item.request.id === again.request.id)?.recipientUserIds).toEqual([secondAdminId]);
  });

  it("inside quiet hours the inbox copy lands and the email waits; the email pass sends at 07:00 if still unowned, never if owned by then", async () => {
    const f = await fixture(180);
    const sentTo: string[] = [];
    const send = (payload: { readonly to: string }): Promise<boolean> => { sentTo.push(payload.to); return Promise.resolve(true); };
    // 22:30 UTC in January is 22:30 on the venue's clock: quiet.
    const night = new Date("2026-01-20T22:30:00.000Z");
    const morning = new Date("2026-01-21T07:00:00.000Z");

    const waiting = await createRequestCore(db, f.hallkeeper, f.venueId, press(f));
    const taken = await createRequestCore(db, f.hallkeeper, f.venueId, press(f, { kind: "cleaning" }));
    if (!("request" in waiting) || !("request" in taken)) throw new Error("expected requests");
    for (const id of [waiting.request.id, taken.request.id]) {
      await db.update(schema.requests).set({ escalationDueAt: new Date(night.getTime() - 1000) }).where(eq(schema.requests.id, id));
    }

    const escalated = await escalate(db, { now: night, send });
    const ids = new Set([waiting.request.id, taken.request.id]);
    const mine = escalated.filter((item) => ids.has(item.request.id));
    expect(mine).toHaveLength(2);
    expect(mine.every((item) => item.emailDeferred && item.notificationIds.length > 0)).toBe(true);
    expect(sentTo).toEqual([]);

    // Still quiet at 06:59: nothing leaves.
    expect(await runEscalationEmailPass(db, { now: new Date(morning.getTime() - 60_000), send })).toEqual([]);
    expect(sentTo).toEqual([]);

    // By 07:00 one has been taken: only the other's email goes, once.
    await transitionRequestCore(db, f.staff, taken.request.id, { to: "accepted" });
    // The pass is house-wide; another test's venue may have an email waiting too.
    const sent = (await runEscalationEmailPass(db, { now: morning, send })).filter((item) => item.venueId === f.venueId);
    expect(sent.map((item) => item.requestId)).toEqual([waiting.request.id]);
    expect(sentTo).toEqual([f.adminEmail]);
    expect((await runEscalationEmailPass(db, { now: morning, send })).filter((item) => item.venueId === f.venueId)).toEqual([]);
    expect(sentTo.filter((to) => to === f.adminEmail)).toHaveLength(1);
    const [row] = await db.select({ emailedAt: schema.requests.escalationEmailedAt }).from(schema.requests).where(eq(schema.requests.id, waiting.request.id));
    expect(row?.emailedAt).not.toBeNull();
  });

  it("escalates an unanswered urgent request to the venue administrator, once", async () => {
    const f = await fixture(180);
    const made = await createRequestCore(db, f.hallkeeper, f.venueId, press(f));
    if (!("request" in made)) throw new Error("expected a request");

    const sentTo: string[] = [];
    const send = (payload: { readonly to: string }): Promise<boolean> => {
      sentTo.push(payload.to);
      return Promise.resolve(true);
    };
    // 13:00 UTC on a weekday in June: outside quiet hours on the venue's clock,
    // so the email goes at once whatever time of day the suite runs. A real
    // clock made this fail every night from 22:00 to 07:00.
    const later = new Date("2026-06-10T13:00:00.000Z");
    await db.update(schema.requests).set({ escalationDueAt: new Date(later.getTime() - 1000) }).where(eq(schema.requests.id, made.request.id));

    const first = await escalate(db, { now: later, send });
    expect(first.filter((item) => item.request.id === made.request.id)).toHaveLength(1);
    expect(sentTo).toContain(f.adminEmail);
    const sentCount = sentTo.length;

    const notifications = await db.select().from(schema.eventPlanNotifications)
      .where(eq(schema.eventPlanNotifications.recipientUserId, f.admin.id));
    expect(notifications.length).toBeGreaterThan(0);
    expect(notifications[0]?.severity).toBe("urgent");

    // The escalation is addressed to people, not to a role, so the pass must
    // hand back WHO it reached — otherwise the live frame cannot be addressed
    // the same way and the number on their nav sits still until they navigate.
    const mine = first.find((item) => item.request.id === made.request.id);
    expect(mine?.recipientUserIds).toContain(f.admin.id);
    expect(mine?.notificationIds).toHaveLength(mine?.recipientUserIds.length ?? -1);

    // A second sweep finds nothing: the claim is the row, not the schedule.
    const second = await escalate(db, { now: later, send });
    expect(second.filter((item) => item.request.id === made.request.id)).toHaveLength(0);
    expect(sentTo).toHaveLength(sentCount);
  });

  it("never escalates a request somebody has taken", async () => {
    const f = await fixture(180);
    const made = await createRequestCore(db, f.hallkeeper, f.venueId, press(f));
    if (!("request" in made)) throw new Error("expected a request");
    await transitionRequestCore(db, f.staff, made.request.id, { to: "accepted" });

    const escalated = await escalate(db, {
      now: new Date(Date.now() + 200_000),
      send: () => Promise.resolve(true),
    });
    expect(escalated.filter((item) => item.request.id === made.request.id)).toHaveLength(0);
  });

  it("hands every open request the person holds to one relief, who must take each; an absent relief escalates, and the owner of record stays and may hand on again (goal 19 S7)", async () => {
    const f = await fixture(180);
    const reliefId = randomUUID();
    await db.insert(schema.users).values({ id: reliefId, venueId: f.venueId, name: "Callum", email: `${reliefId}@lane9.invalid`, role: "hallkeeper" });
    const relief: RequestActor = { id: reliefId, name: "Callum", role: "hallkeeper", venueId: f.venueId, platformRole: "none" };

    const made = await Promise.all([
      createRequestCore(db, f.staff, f.venueId, press(f)),
      createRequestCore(db, f.staff, f.venueId, press(f, { kind: "cleaning" })),
      createRequestCore(db, f.staff, f.venueId, press(f, { kind: "av", quantity: null })),
    ]);
    const [staffs, b, c] = made;
    if (!("request" in staffs) || !("request" in b) || !("request" in c)) throw new Error("expected requests");
    await transitionRequestCore(db, f.staff, staffs.request.id, { to: "accepted" });
    await transitionRequestCore(db, f.hallkeeper, b.request.id, { to: "accepted" });
    await transitionRequestCore(db, f.hallkeeper, c.request.id, { to: "accepted" });
    await transitionRequestCore(db, f.hallkeeper, c.request.id, { to: "underway" });

    const handed = await handoverShiftCore(db, f.hallkeeper, f.venueId, reliefId);
    if (!handed.ok) throw new Error(`expected a handover, not ${handed.code}`);
    expect(handed.toName).toBe("Callum");
    expect(handed.handedOver.map((row) => row.id).sort()).toEqual([b.request.id, c.request.id].sort());
    for (const row of handed.handedOver) {
      expect(row.state).toBe("handed-over");
      expect(row.ownerUserId).toBe(f.hallkeeper.id);
      expect(row.handoverToUserId).toBe(reliefId);
      expect(Math.round((Date.parse(row.handoverDueAt ?? "") - Date.parse(row.handedOverAt ?? "")) / 1000)).toBe(300);
    }
    const untouched = await readRequest(db, f.staff, staffs.request.id);
    expect("state" in untouched && untouched.state).toBe("accepted");

    // The relief takes one: the deadline clears and it is theirs.
    const taken = await transitionRequestCore(db, relief, b.request.id, { to: "accepted" });
    expect(taken.ok && taken.request.handoverDueAt).toBeNull();
    expect(taken.ok && taken.request.ownerUserId).toBe(reliefId);

    // The other waits past the relief window: escalated once, with the
    // reason, and still the outgoing person's.
    const late = new Date(Date.parse(handed.handedOver[0]?.handedOverAt ?? "") + 301_000);
    const sentTo: string[] = [];
    const escalated = await escalate(db, { now: late, send: (payload) => { sentTo.push(payload.to); return Promise.resolve(true); } });
    const mine = escalated.filter((item) => item.request.id === c.request.id);
    expect(mine).toHaveLength(1);
    expect(mine[0]?.reason).toBe("handover");
    expect(mine[0]?.request.ownerUserId).toBe(f.hallkeeper.id);
    expect(escalated.some((item) => item.request.id === b.request.id)).toBe(false);
    expect(await escalate(db, { now: late, send: () => Promise.resolve(true) })).toEqual(
      expect.not.arrayContaining([expect.objectContaining({ request: expect.objectContaining({ id: c.request.id }) })]),
    );

    // The relief never came: the owner of record hands it on to somebody else
    // (the earlier escalation is spent), or takes it back.
    const rehanded = await transitionRequestCore(db, f.hallkeeper, c.request.id, { to: "handed-over", toUserId: f.staff.id });
    if (!rehanded.ok) throw new Error(`expected a second handover, not ${rehanded.code}`);
    expect(rehanded.request.handoverToUserId).toBe(f.staff.id);
    expect(rehanded.request.escalatedAt).toBeNull();
    const notTheirs = await transitionRequestCore(db, relief, c.request.id, { to: "accepted" });
    expect(!notTheirs.ok && notTheirs.code).toBe("HANDOVER_NAMED_SOMEONE_ELSE");
    const retaken = await transitionRequestCore(db, f.hallkeeper, c.request.id, { to: "accepted" });
    if (!retaken.ok) throw new Error(`expected the owner to take it back, not ${retaken.code}`);
    expect(retaken.request.ownerUserId).toBe(f.hallkeeper.id);
    expect(retaken.request.handoverDueAt).toBeNull();

    // Handed over again and left again: it escalates again, as a handover.
    const second = await handoverShiftCore(db, f.hallkeeper, f.venueId, reliefId);
    if (!second.ok) throw new Error(`expected a handover, not ${second.code}`);
    expect(second.handedOver.map((row) => row.id)).toEqual([c.request.id]);
    expect(second.refused).toBe(0);
    const later = new Date(Date.parse(second.handedOver[0]?.handedOverAt ?? "") + 301_000);
    const twice = await escalate(db, { now: later, send: () => Promise.resolve(true) });
    expect(twice.filter((item) => item.request.id === c.request.id).map((item) => item.reason)).toEqual(["handover"]);
    // This test escalates on the real clock, so from 22:00 to 07:00 on the
    // venue's clock both emails wait for the morning. The planner is
    // house-wide and the planner test expects nothing of ours to be due within
    // the day, so mark the venue's emails sent before leaving.
    await db.update(schema.requests)
      .set({ escalationEmailedAt: later })
      .where(and(eq(schema.requests.venueId, f.venueId), isNull(schema.requests.escalationEmailedAt)));

    // Nothing left to hand over: said plainly. A relief from elsewhere: refused, nothing moved.
    const empty = await handoverShiftCore(db, f.hallkeeper, f.venueId, reliefId);
    expect(!empty.ok && empty.code).toBe("NOTHING_TO_HAND_OVER");
    await transitionRequestCore(db, f.staff, staffs.request.id, { to: "underway" });
    const refused = await handoverShiftCore(db, f.staff, f.venueId, f.outsider.id);
    expect(!refused.ok && refused.code).toBe("HANDOVER_TARGET");
    const still = await readRequest(db, f.staff, staffs.request.id);
    expect("state" in still && still.state).toBe("underway");
  });

  it("emails and pushes each escalation of a request to every duty admin once: unowned, then to a relief who never takes it, then again (supplier-requests-1)", async () => {
    // The house email service itself, with no provider key: each send is
    // recorded in email_sends as dev_mode under its key, and a repeated key
    // is skipped, exactly as in production.
    const resendKey = process.env["RESEND_API_KEY"];
    delete process.env["RESEND_API_KEY"];
    try {
      const f = await fixture(180);
      const secondAdminId = randomUUID();
      const reliefId = randomUUID();
      await db.insert(schema.users).values([
        { id: secondAdminId, venueId: f.venueId, name: "Second administrator", email: `${secondAdminId}@lane9.invalid`, role: "admin" },
        { id: reliefId, venueId: f.venueId, name: "Callum", email: `${reliefId}@lane9.invalid`, role: "hallkeeper" },
      ]);
      await pool.query(
        `INSERT INTO push_subscriptions (user_id, venue_id, endpoint, p256dh, auth, device_kind)
         VALUES ($1, $3, $4, 'k', 'a', 'phone'), ($2, $3, $5, 'k', 'a', 'desk')`,
        [f.admin.id, secondAdminId, f.venueId, `https://push.example.test/${f.admin.id}`, `https://push.example.test/${secondAdminId}`],
      );
      const pushed: { endpoint: string; body: unknown }[] = [];
      const pushDeps = {
        send: (subscription: { readonly endpoint: string }, payload: string) => {
          pushed.push({ endpoint: subscription.endpoint, body: (JSON.parse(payload) as { body: unknown }).body });
          return Promise.resolve({ statusCode: 201 });
        },
      };
      const made = await createRequestCore(db, f.hallkeeper, f.venueId, press(f));
      if (!("request" in made)) throw new Error("expected a request");
      const id = made.request.id;
      const keys = async (): Promise<readonly string[]> => (await pool.query<{ idempotency_key: string; status: string }>(
        "SELECT idempotency_key, status FROM email_sends WHERE idempotency_key LIKE $1 ORDER BY idempotency_key", [`request-escalation:${id}:%`],
      )).rows.map((row) => `${row.idempotency_key} ${row.status}`);

      /** One escalation, at a January midday outside quiet hours, and its push. */
      async function escalateAt(instant: string, due: "escalationDueAt" | "handoverDueAt"): Promise<string> {
        const now = new Date(instant);
        await db.update(schema.requests).set({ [due]: new Date(now.getTime() - 1000) }).where(eq(schema.requests.id, id));
        const escalated = (await escalate(db, { now })).filter((item) => item.request.id === id);
        expect(escalated.map((item) => item.emailedAdmins)).toEqual([2]);
        for (const item of escalated) await pushForRequestEscalated(db, item.request, item.recipientUserIds, pushDeps);
        return escalated[0]?.reason ?? "none";
      }

      // 1. Nobody answers it.
      expect(await escalateAt("2026-01-21T12:00:00.000Z", "escalationDueAt")).toBe("unowned");
      // 2. Elaine takes it and hands it to Callum, who never takes it.
      await transitionRequestCore(db, f.hallkeeper, id, { to: "accepted" });
      await transitionRequestCore(db, f.hallkeeper, id, { to: "handed-over", toUserId: reliefId });
      expect(await escalateAt("2026-01-21T12:10:00.000Z", "handoverDueAt")).toBe("handover");
      // 3. She hands it on again, and again nobody takes it.
      await transitionRequestCore(db, f.hallkeeper, id, { to: "handed-over", toUserId: f.staff.id });
      expect(await escalateAt("2026-01-21T12:20:00.000Z", "handoverDueAt")).toBe("handover");

      const episodes = ["2026-01-21T12:00:00.000Z", "2026-01-21T12:10:00.000Z", "2026-01-21T12:20:00.000Z"].map(Date.parse);
      const expected = episodes.flatMap((ms) => [f.admin.id, secondAdminId].map((admin) => `request-escalation:${id}:${String(ms)}:${admin} dev_mode`)).sort();
      expect(await keys()).toEqual(expected);
      expect(pushed.map((push) => push.body)).toEqual([
        "Nobody has this, Grand Hall.", "Nobody has this, Grand Hall.",
        "Elaine handed this to Callum, who has not taken it yet, Grand Hall.", "Elaine handed this to Callum, who has not taken it yet, Grand Hall.",
        "Elaine handed this to Fixture staff, who has not taken it yet, Grand Hall.", "Elaine handed this to Fixture staff, who has not taken it yet, Grand Hall.",
      ]);

      // Within one escalation nothing goes twice: the pass claims nothing
      // more, and the email pass, made to retry the latest, sends no second copy.
      const again = new Date("2026-01-21T12:21:00.000Z");
      expect((await escalate(db, { now: again })).filter((item) => item.request.id === id)).toEqual([]);
      await db.update(schema.requests).set({ escalationEmailedAt: null }).where(eq(schema.requests.id, id));
      const retried = (await runEscalationEmailPass(db, { now: again })).filter((item) => item.requestId === id);
      expect(retried.map((item) => item.emailedAdmins)).toEqual([2]);
      expect(await keys()).toEqual(expected);
      const [latest] = await db.select().from(schema.requests).where(eq(schema.requests.id, id));
      if (latest === undefined) throw new Error("expected the request");
      const before = pushed.length;
      await pushForRequestEscalated(db, serializeRequest(latest, "Grand Hall"), [f.admin.id, secondAdminId], pushDeps);
      expect(pushed).toHaveLength(before);
      // The relief takes it, leaving nothing waiting for the planner test.
      expect((await transitionRequestCore(db, f.staff, id, { to: "accepted" })).ok).toBe(true);
    } finally {
      if (resendKey !== undefined) process.env["RESEND_API_KEY"] = resendKey;
    }
  });

  it("an escalation email that failed to send is not marked sent; the email pass tries again later and marks it once it went (goal 19 S7)", async () => {
    const f = await fixture(180);
    const made = await createRequestCore(db, f.hallkeeper, f.venueId, press(f));
    if (!("request" in made)) throw new Error("expected a request");
    // Midday in January: outside quiet hours, and earlier than any other test's window.
    const noon = new Date("2026-01-21T12:00:00.000Z");
    await db.update(schema.requests).set({ escalationDueAt: new Date(noon.getTime() - 1000) }).where(eq(schema.requests.id, made.request.id));

    const escalated = await escalate(db, { now: noon, send: () => Promise.resolve(false) });
    expect(escalated.map((item) => item.request.id)).toContain(made.request.id);
    const [afterFailure] = await db.select().from(schema.requests).where(eq(schema.requests.id, made.request.id));
    expect(afterFailure?.escalatedAt).not.toBeNull();
    expect(afterFailure?.escalationEmailedAt).toBeNull();

    // The sweep does not spin on it: the retry is a while off, not now.
    const retry = await planNextWake(db, noon.getTime());
    expect(retry).toBe(noon.getTime() + EMAIL_RETRY_MS);
    // Counted from the email pass's last run, not from each plan: a plan ten
    // minutes on (a raise, a handover) keeps the retry where it was, and a
    // plan after it is due wakes now (F-B).
    expect(await planNextWake(db, noon.getTime() + 10 * 60_000, new Map(), noon.getTime())).toBe(noon.getTime() + EMAIL_RETRY_MS);
    expect(await planNextWake(db, noon.getTime() + 20 * 60_000, new Map(), noon.getTime())).toBe(noon.getTime() + 20 * 60_000);

    const stillDown = await runEscalationEmailPass(db, { now: new Date(noon.getTime() + EMAIL_RETRY_MS), send: () => Promise.resolve(false) });
    // Tried, sent to nobody, and not marked: it is not an email that went (F-A).
    expect(stillDown.filter((item) => item.requestId === made.request.id).map((item) => [item.emailedAdmins, item.marked])).toEqual([[0, false]]);
    const [stillWaiting] = await db.select().from(schema.requests).where(eq(schema.requests.id, made.request.id));
    expect(stillWaiting?.escalationEmailedAt).toBeNull();

    const sentTo: string[] = [];
    const sent = await runEscalationEmailPass(db, { now: new Date(noon.getTime() + 2 * EMAIL_RETRY_MS), send: (payload) => { sentTo.push(payload.to); return Promise.resolve(true); } });
    expect(sent.filter((item) => item.requestId === made.request.id).map((item) => [item.emailedAdmins, item.marked])).toEqual([[1, true]]);
    expect(sentTo).toContain(f.adminEmail);
    const [emailed] = await db.select().from(schema.requests).where(eq(schema.requests.id, made.request.id));
    expect(emailed?.escalationEmailedAt).not.toBeNull();
  });

  /** The escalation inbox copies of one venue (a request's own creation writes others). */
  async function escalationInbox(venueId: string): Promise<readonly string[]> {
    const rows = await db.select({ title: schema.eventPlanNotifications.title }).from(schema.eventPlanNotifications).where(eq(schema.eventPlanNotifications.venueId, venueId));
    return rows.map((row) => row.title).filter((title) => title.startsWith("Still waiting"));
  }

  it("a request whose inbox copy cannot be written is not left claimed: the others escalate and are announced, the failure is reported, and the next pass takes it (T-768)", async () => {
    const good = await fixture(180);
    const broken = await fixture(180);
    const a = await createRequestCore(db, good.hallkeeper, good.venueId, press(good));
    const b = await createRequestCore(db, broken.hallkeeper, broken.venueId, press(broken));
    if (!("request" in a) || !("request" in b)) throw new Error("expected requests");
    const noon = new Date("2026-01-22T12:00:00.000Z");
    for (const id of [a.request.id, b.request.id]) {
      await db.update(schema.requests).set({ escalationDueAt: new Date(noon.getTime() - 1000) }).where(eq(schema.requests.id, id));
    }
    // The database refuses the broken venue's inbox copy, as a constraint or an outage would.
    await pool.query("CREATE OR REPLACE FUNCTION t768_refuse_inbox() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'the inbox refused this row'; END $$");
    await pool.query(`CREATE TRIGGER t768_refuse_inbox BEFORE INSERT ON event_plan_notifications FOR EACH ROW WHEN (NEW.venue_id = '${broken.venueId}') EXECUTE FUNCTION t768_refuse_inbox()`);
    try {
      const pass = await runRequestEscalationPass(db, { now: noon, send: () => Promise.resolve(true) });
      expect(pass.escalated.map((item) => item.request.id)).toContain(a.request.id);
      expect(pass.escalated.map((item) => item.request.id)).not.toContain(b.request.id);
      expect(pass.failed.filter((failure) => failure.requestId === b.request.id)).toHaveLength(1);
      const [left] = await db.select().from(schema.requests).where(eq(schema.requests.id, b.request.id));
      expect(left?.escalatedAt).toBeNull();
      expect(await escalationInbox(broken.venueId)).toEqual([]);
      expect(await escalationInbox(good.venueId)).toHaveLength(1);
    } finally {
      await pool.query("DROP TRIGGER IF EXISTS t768_refuse_inbox ON event_plan_notifications");
    }
    const retried = await runRequestEscalationPass(db, { now: noon, send: () => Promise.resolve(true) });
    expect(retried.escalated.map((item) => item.request.id)).toContain(b.request.id);
    expect(await escalationInbox(broken.venueId)).toHaveLength(1);
  });

  it("an escalation whose email step throws is still announced and reported, and the email pass sends it later: nothing is lost (T-768)", async () => {
    const f = await fixture(180);
    const made = await createRequestCore(db, f.hallkeeper, f.venueId, press(f));
    if (!("request" in made)) throw new Error("expected a request");
    const noon = new Date("2026-01-23T12:00:00.000Z");
    await db.update(schema.requests).set({ escalationDueAt: new Date(noon.getTime() - 1000) }).where(eq(schema.requests.id, made.request.id));

    const pass = await runRequestEscalationPass(db, { now: noon, send: () => Promise.reject(new Error("the provider threw")) });
    const mine = pass.escalated.find((item) => item.request.id === made.request.id);
    expect(mine?.notificationIds.length).toBeGreaterThan(0);
    expect(pass.failed.filter((failure) => failure.requestId === made.request.id)).toHaveLength(1);
    const [row] = await db.select().from(schema.requests).where(eq(schema.requests.id, made.request.id));
    expect(row?.escalatedAt).not.toBeNull();
    expect(row?.escalationEmailedAt).toBeNull();

    const sentTo: string[] = [];
    await runEscalationEmailPass(db, { now: new Date(noon.getTime() + EMAIL_RETRY_MS), send: (payload) => { sentTo.push(payload.to); return Promise.resolve(true); } });
    expect(sentTo).toContain(f.adminEmail);
    const [emailed] = await db.select().from(schema.requests).where(eq(schema.requests.id, made.request.id));
    expect(emailed?.escalationEmailedAt).not.toBeNull();
  });

  it("two replicas sweeping at once escalate a request once: the second's claim waits on the first's transaction, then finds it taken (T-768)", async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    const f = await fixture(180);
    const made = await createRequestCore(db, f.hallkeeper, f.venueId, press(f));
    if (!("request" in made)) throw new Error("expected a request");
    const noon = new Date("2026-01-24T12:00:00.000Z");
    await db.update(schema.requests).set({ escalationDueAt: new Date(noon.getTime() - 1000) }).where(eq(schema.requests.id, made.request.id));
    // The first replica's transaction is held open at its inbox write, as a slow database would hold it.
    await pool.query("CREATE OR REPLACE FUNCTION t768_slow_inbox() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_sleep(1); RETURN NEW; END $$");
    await pool.query(`CREATE TRIGGER t768_slow_inbox BEFORE INSERT ON event_plan_notifications FOR EACH ROW WHEN (NEW.venue_id = '${f.venueId}') EXECUTE FUNCTION t768_slow_inbox()`);
    // The second replica: its own pool, as another process would have.
    const otherPool = new Pool({ connectionString: target, max: 4, options: "-c statement_timeout=10000 -c lock_timeout=8000" });
    const other = drizzle(otherPool, { schema });
    try {
      const sentTo: string[] = [];
      const send = (payload: { readonly to: string }): Promise<boolean> => { sentTo.push(payload.to); return Promise.resolve(true); };
      const first = runRequestEscalationPass(db, { now: noon, send });
      // The first has claimed it and waits at the inbox write; the second reads it as still due.
      await new Promise((resolve) => { setTimeout(resolve, 300); });
      const second = runRequestEscalationPass(other, { now: noon, send });
      const [a, b] = await Promise.all([first, second]);
      const escalatedIn = (pass: Awaited<typeof first>): number => pass.escalated.filter((item) => item.request.id === made.request.id).length;
      expect([escalatedIn(a), escalatedIn(b)]).toEqual([1, 0]);
      expect([...a.failed, ...b.failed].filter((failure) => failure.requestId === made.request.id)).toEqual([]);
      expect(await escalationInbox(f.venueId)).toHaveLength(1);
      expect(sentTo.filter((to) => to === f.adminEmail)).toHaveLength(1);
    } finally {
      await pool.query("DROP TRIGGER IF EXISTS t768_slow_inbox ON event_plan_notifications");
      await otherPool.end();
    }
  });

  it("a room whose name fills the title raises and escalates all the same, its inbox titles clipped to 180 characters (LN2)", async () => {
    // 160 characters: the raise's title fits and the escalation's, with
    // "Still waiting: ", did not; 190: neither did.
    for (const [length, noon] of [[160, new Date("2026-01-25T12:00:00.000Z")], [190, new Date("2026-01-26T12:00:00.000Z")]] as const) {
      const f = await fixture(180);
      await db.update(schema.spaces).set({ name: "R".repeat(length) }).where(eq(schema.spaces.id, f.roomId));
      const made = await createRequestCore(db, f.hallkeeper, f.venueId, press(f));
      if (!("request" in made)) throw new Error(`expected a request in a room of ${String(length)} characters`);
      // Its thread's title, varchar(160), is clipped too: unclipped it refused the raise itself.
      const [thread] = await db.select({ title: schema.threads.title }).from(schema.threads).where(eq(schema.threads.requestId, made.request.id));
      expect(Array.from(thread?.title ?? "")).toHaveLength(160);
      await db.update(schema.requests).set({ escalationDueAt: new Date(noon.getTime() - 1000) }).where(eq(schema.requests.id, made.request.id));
      const pass = await runRequestEscalationPass(db, { now: noon, send: () => Promise.resolve(true) });
      expect(pass.failed.filter((failure) => failure.requestId === made.request.id)).toEqual([]);
      expect(pass.escalated.map((item) => item.request.id)).toContain(made.request.id);
      const titles = await escalationInbox(f.venueId);
      expect(titles).toHaveLength(1);
      expect(titles[0]?.startsWith("Still waiting: ")).toBe(true);
      expect(Array.from(titles[0] ?? "")).toHaveLength(180);
    }
  });

  it("the email pass tries every row: one whose send throws costs the other nothing, and the pass rejects naming that one (LN3)", async () => {
    const f = await fixture(180);
    const good = await createRequestCore(db, f.hallkeeper, f.venueId, press(f));
    const bad = await createRequestCore(db, f.hallkeeper, f.venueId, press(f, { kind: "cleaning" }));
    if (!("request" in good) || !("request" in bad)) throw new Error("expected requests");
    // Escalated inside quiet hours, so both emails wait for the email pass.
    const night = new Date("2026-01-27T22:30:00.000Z");
    const morning = new Date("2026-01-28T07:00:00.000Z");
    for (const id of [good.request.id, bad.request.id]) {
      await db.update(schema.requests).set({ escalationDueAt: new Date(night.getTime() - 1000) }).where(eq(schema.requests.id, id));
    }
    const escalated = await escalate(db, { now: night, send: () => Promise.resolve(true) });
    expect(escalated.filter((item) => item.request.id === good.request.id || item.request.id === bad.request.id)).toHaveLength(2);

    let caught: unknown;
    try {
      await runEscalationEmailPass(db, {
        now: morning,
        send: (_payload, options) => (options.idempotencyKey.includes(bad.request.id) ? Promise.reject(new Error("the provider threw")) : Promise.resolve(true)),
      });
    } catch (error: unknown) {
      caught = error;
    }
    if (!(caught instanceof EscalationEmailPassIncomplete)) throw new Error("expected the email pass to reject as incomplete");
    expect(caught).toBeInstanceOf(AggregateError);
    expect(caught.errors).toHaveLength(1);
    expect(caught.failures.map((failure) => failure.requestId)).toEqual([bad.request.id]);
    expect(caught.sent.map((sent) => sent.requestId)).toContain(good.request.id);
    const [goodRow] = await db.select().from(schema.requests).where(eq(schema.requests.id, good.request.id));
    const [badRow] = await db.select().from(schema.requests).where(eq(schema.requests.id, bad.request.id));
    expect(goodRow?.escalationEmailedAt).not.toBeNull();
    expect(badRow?.escalationEmailedAt).toBeNull();

    // A later pass sends the one it threw on and marks it; so no email waits
    // on for the tests that sweep the house after this one.
    await runEscalationEmailPass(db, { now: morning, send: () => Promise.resolve(true) });
    const [retried] = await db.select().from(schema.requests).where(eq(schema.requests.id, bad.request.id));
    expect(retried?.escalationEmailedAt).not.toBeNull();
  });

  it("takes the longest-waiting first, and leaves a held request out of the pass and the plan only while it is still due at the instant its claim failed (LN1, LQ2, LQ3)", async () => {
    const f = await fixture(180);
    const made = await Promise.all([0, 1, 2].map(() => createRequestCore(db, f.hallkeeper, f.venueId, press(f))));
    const ids = made.map((one) => { if (!("request" in one)) throw new Error("expected a request"); return one.request.id; });
    const [first, second, third] = ids;
    if (first === undefined || second === undefined || third === undefined) throw new Error("expected three requests");
    // Instants no other row in the house can precede, so the house-wide plan
    // can only be these requests' (as the reopen suite does).
    const noon = new Date("1999-01-29T12:00:00.000Z");
    const send = (): Promise<boolean> => Promise.resolve(true);
    const mine = new Set(ids);
    const escalatedOf = (result: Awaited<ReturnType<typeof runRequestEscalationPass>>): (readonly [string, string])[] =>
      result.escalated.filter((item) => mine.has(item.request.id)).map((item) => [item.request.id, item.reason] as const);
    try {
      // Raised first, second, third; fallen due first, then third, then second.
      const dues = new Map([[first, 9_000], [second, 3_000], [third, 6_000]]);
      for (const [id, before] of dues) {
        await db.update(schema.requests).set({ escalationDueAt: new Date(noon.getTime() - before) }).where(eq(schema.requests.id, id));
      }
      // first's window carries microseconds, as an instant written in SQL
      // would; the driver reads it to the millisecond, and the hold is kept
      // to what was read (LQ2).
      await pool.query("UPDATE requests SET escalation_due_at = escalation_due_at + interval '123 microseconds' WHERE id = $1", [first]);
      const firstDue = noon.getTime() - 9_000;
      // first's claim failed at its window: it is held, kept to that instant.
      const passed = await runRequestEscalationPass(db, { now: noon, send, skip: new Map([[first, firstDue]]) });
      expect(escalatedOf(passed).map(([id]) => id)).toEqual([third, second]);

      // With nothing else due, the plan is the hold's deadline, not first's own
      // window. A plan that kept the held request in would wake at its window,
      // overdue, so a beat from now, four times a second (LQ3).
      const deadline = noon.getTime() + 60_000;
      const hold = new Map([[first, { dueAt: firstDue, until: deadline }]]);
      expect(await planNextWake(db, noon.getTime())).toBe(firstDue);
      expect(await planNextWake(db, noon.getTime(), hold)).toBe(deadline);

      // first is taken, then handed over, and its relief falls due 30 s after
      // noon, inside the hold (LQ2).
      expect((await transitionRequestCore(db, f.hallkeeper, first, { to: "accepted" })).ok).toBe(true);
      expect((await transitionRequestCore(db, f.hallkeeper, first, { to: "handed-over", toUserId: f.staff.id })).ok).toBe(true);
      const reliefDue = noon.getTime() + 30_000;
      await db.update(schema.requests).set({ handoverDueAt: new Date(reliefDue) }).where(eq(schema.requests.id, first));
      // The hold kept to its window no longer matches: the plan is the relief deadline.
      expect(await planNextWake(db, noon.getTime(), hold)).toBe(reliefDue);
      // A hold kept to the relief deadline leaves it out of the relief query as well (LR1).
      expect(await planNextWake(db, noon.getTime(), new Map([[first, { dueAt: reliefDue, until: deadline }]]))).toBe(deadline);

      // So too the pass: held at its relief deadline it is left out; held at its old window it is taken.
      const atRelief = new Date(reliefDue);
      expect(escalatedOf(await runRequestEscalationPass(db, { now: atRelief, send, skip: new Map([[first, reliefDue]]) }))).toEqual([]);
      expect(escalatedOf(await runRequestEscalationPass(db, { now: atRelief, send, skip: new Map([[first, firstDue]]) }))).toEqual([[first, "handover"]]);
    } finally {
      // Nothing of these is left due or waiting for the cases that plan the
      // whole house after this one: escalated and emailed, whatever their state.
      await db.update(schema.requests).set({ escalatedAt: noon, escalationEmailedAt: noon }).where(inArray(schema.requests.id, ids));
    }
  });

  it("plans the next wake from the database: the soonest window, then the end of quiet hours for an email waiting, then nothing (goal 19 S7)", async () => {
    const f = await fixture(180);
    await db.update(schema.requests).set({ state: "resolved", escalationDueAt: null, escalatedAt: new Date(), escalationEmailedAt: new Date() }).where(eq(schema.requests.venueId, f.venueId));
    const idle = await planNextWake(db, Date.now());
    const mineOnly = (wake: number | null): boolean => wake === null || wake > Date.now() + 86_400_000 || wake <= Date.now() + 1_000_000;
    expect(mineOnly(idle)).toBe(true);

    const made = await createRequestCore(db, f.hallkeeper, f.venueId, press(f));
    if (!("request" in made)) throw new Error("expected a request");
    const planned = await planNextWake(db, Date.now());
    expect(planned).not.toBeNull();
    expect(Math.abs((planned ?? 0) - Date.parse(made.request.escalationDueAt ?? ""))).toBeLessThanOrEqual(1_000);

    // Escalated inside quiet hours: the email waits, and the wake is 07:00 on the venue's clock.
    const night = new Date("2026-01-20T22:30:00.000Z");
    await db.update(schema.requests).set({ escalationDueAt: new Date(night.getTime() - 1000) }).where(eq(schema.requests.id, made.request.id));
    await escalate(db, { now: night, send: () => Promise.resolve(true) });
    const morning = await planNextWake(db, night.getTime());
    expect(morning).toBe(Date.parse("2026-01-21T07:00:00.000Z"));
    // Leave nothing waiting for the next run's quiet-hours test to find.
    await db.update(schema.requests).set({ escalationEmailedAt: night }).where(eq(schema.requests.id, made.request.id));
  });

  it("shows the booking's own requests to the slab and drops finished ones", async () => {
    const f = await fixture();
    const open = await createRequestCore(db, f.hallkeeper, f.venueId, press(f));
    const closed = await createRequestCore(db, f.hallkeeper, f.venueId, press(f, { kind: "cleaning" }));
    if (!("request" in open) || !("request" in closed)) throw new Error("expected requests");
    await transitionRequestCore(db, f.staff, closed.request.id, { to: "resolved", outcome: "done" });

    const slab = listed(await listRequestsForVenue(db, f.hallkeeper, f.venueId, {
      status: "open", limit: 50, bookingId: f.bookingId,
    }));
    expect(slab.map((item) => item.id)).toContain(open.request.id);
    expect(slab.map((item) => item.id)).not.toContain(closed.request.id);

    const everything = listed(await listRequestsForVenue(db, f.hallkeeper, f.venueId, {
      status: "all", limit: 50, bookingId: f.bookingId,
    }));
    expect(everything.map((item) => item.id)).toContain(closed.request.id);
  });

  it("counts what waits for the reader to answer, on any day: not what somebody has, nor what is on its way to a colleague, nor another venue's", async () => {
    const f = await fixture();
    const ask = async (over: Partial<Parameters<typeof createRequestCore>[3]> = {}): Promise<string> => {
      const made = await createRequestCore(db, f.hallkeeper, f.venueId, press(f, over));
      if (!("request" in made)) throw new Error("expected a request");
      return made.request.id;
    };
    const step = async (actor: RequestActor, id: string, to: Parameters<typeof transitionRequestCore>[3]): Promise<void> => {
      const moved = await transitionRequestCore(db, actor, id, to);
      if (!("request" in moved)) throw new Error(`the step ${to.to} was refused: ${moved.code}`);
    };
    expect(await countRequestsWaiting(db, f.admin)).toBe(0);

    const left = await ask();
    // The booking is in 2030; one with no booking is on no day at all.
    const seen = await ask({ bookingId: null });
    await step(f.staff, seen, { to: "acknowledged" });
    const taken = await ask();
    await step(f.staff, taken, { to: "accepted" });
    const done = await ask();
    await step(f.staff, done, { to: "resolved", outcome: "done" });
    // Finished, it waits for nobody, also once the account that finished it has gone.
    await db.update(schema.requests).set({ ownerUserId: null }).where(eq(schema.requests.id, done));
    const again = await ask();
    await step(f.staff, again, { to: "resolved", outcome: "done" });
    await step(f.hallkeeper, again, { to: "reopened" });
    expect(await countRequestsWaiting(db, f.admin)).toBe(3);

    // Handed to a colleague, it waits for that colleague and for nobody else.
    await step(f.staff, taken, { to: "handed-over", toUserId: f.hallkeeper.id });
    expect(await countRequestsWaiting(db, f.hallkeeper)).toBe(4);
    expect(await countRequestsWaiting(db, f.admin)).toBe(3);
    expect(await countRequestsWaiting(db, f.staff)).toBe(3);

    expect(await countRequestsWaiting(db, f.outsider)).toBe(0);
    for (const actor of [{ ...f.staff, role: "sales" }, { ...f.staff, role: "client", venueId: null }, { ...f.staff, venueId: null }]) {
      expect(await countRequestsWaiting(db, actor)).toMatchObject({ ok: false, status: 403 });
    }
    // One made before a role joined the floor is not that role's to count, as it is not theirs to read.
    await db.update(schema.requests).set({ audienceRoles: ["admin", "staff"] }).where(eq(schema.requests.id, left));
    expect(await countRequestsWaiting(db, f.hallkeeper)).toBe(3);
  });

  it("says of one request when its booking begins, and nothing of a booking that has left the diary", async () => {
    const f = await fixture();
    const made = await createRequestCore(db, f.hallkeeper, f.venueId, press(f));
    const loose = await createRequestCore(db, f.hallkeeper, f.venueId, press(f, { bookingId: null }));
    if (!("request" in made) || !("request" in loose)) throw new Error("expected requests");
    expect(await readRequest(db, f.staff, made.request.id)).toMatchObject({ id: made.request.id, bookingStartsAt: "2030-01-10T10:00:00.000Z" });
    expect(await readRequest(db, f.staff, loose.request.id)).toMatchObject({ bookingId: null, bookingStartsAt: null });
    await db.update(schema.bookings).set({ deletedAt: new Date() }).where(eq(schema.bookings.id, f.bookingId));
    expect(await readRequest(db, f.staff, made.request.id)).toMatchObject({ bookingId: f.bookingId, bookingStartsAt: null });
  });
});
