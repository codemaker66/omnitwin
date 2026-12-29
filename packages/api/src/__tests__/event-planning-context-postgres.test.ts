import Fastify, { type FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { EVENT_PLANNING_CONTEXT_NOT_FOUND, EventPlanningContextResponseSchema, type EventPlanningContext } from "@omnitwin/types";
import * as schema from "../db/schema.js";
import type { JwtUser } from "../middleware/auth.js";
import { eventPlanningContextRoutes } from "../routes/event-planning-context.js";
import { requireEventAccessTestDatabaseUrl } from "../scripts/run-event-access-postgres-tests.js";
import { updateBookingCore } from "../services/booking-mutations.js";
import { letInTo, takenOff } from "./helpers/let-in.js";

// Real, fully migrated disposable PostgreSQL through the route. Only this
// invocation's UUID fixtures are written. Never DATABASE_URL or an env file.
const target = process.env["VENVIEWER_EVENT_ACCESS_TEST_DATABASE_URL"];
if (target !== undefined) requireEventAccessTestDatabaseUrl(target);

const HOUR = 3_600_000;
const MINUTE = 60_000;
const NOT_FOUND = { error: "Event not found", code: EVENT_PLANNING_CONTEXT_NOT_FOUND };

describe.skipIf(target === undefined)("one event's planning context on disposable PostgreSQL", () => {
  let pool: Pool;
  let db: ReturnType<typeof drizzle<typeof schema>>;
  let server: FastifyInstance;
  /** What the route logs at warning or above, one JSON line each. */
  const logged: string[] = [];

  const roles = ["admin", "manager", "staff", "hallkeeper", "sales", "caterer", "client", "unlinkedClient", "planner",
    "venuelessPlanner", "platform", "otherAdmin", "otherStaff"] as const;
  type ActorKey = typeof roles[number];
  interface Fixture {
    venueIds: [string, string];
    roomIds: [string, string, string];
    /** 0 the event read; 1 a venue event with no timed occupation; 2 another
     *  venue's event; 3 a neighbour event in the same venue; 4 an event under way. */
    eventIds: [string, string, string, string, string];
    /** 0 the client's, 1 the planner's and 4 the venue-less planner's, each
     *  linked to event 0; 2 the unlinked client's, linked to nothing; 3 the
     *  client's in the other venue, linked to that venue's event. */
    configIds: [string, string, string, string, string];
    bookingIds: { hold: string; ink: string; released: string; prospect: string; neighbourInk: string; underWayInk: string };
    phaseIds: { setup: string; dinner: string; clearDown: string; untimed: string; neighbour: string; underWay: string };
    releaseIds: [string, string];
    assetId: string;
    actor: Record<ActorKey, JwtUser>;
    /** Event 0's day, hour 0, two days ahead. */
    day: number;
    /** The minute the fixture was made, for the event under way. */
    minute: number;
  }

  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit disposable target required");
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("VENVIEWER_APPROVED_AUTH_DOMAINS", "");
    pool = new Pool({ connectionString: target, application_name: `event-planning-context-${randomUUID()}`, max: 4 });
    expect((await pool.query<{ database: string }>("SELECT current_database() AS database")).rows[0]?.database)
      .toBe(new URL(target).pathname.slice(1));
    db = drizzle(pool, { schema });
    server = Fastify({ logger: { level: "warn", stream: { write: (line: string) => { logged.push(line); } } } });
    await server.register(eventPlanningContextRoutes, { db, prefix: "/events" });
    await server.ready();
  });

  afterAll(async () => {
    // Approved reservations are frozen decision history: the schema refuses to
    // update or delete them (migration 0066), and they pin the venue, events,
    // rooms and user they name. The fixtures therefore stay in this disposable
    // database, as in the stock decision suites; no trigger is bypassed.
    await server?.close();
    await pool?.end();
    vi.unstubAllEnvs();
  }, 30000);

  async function fixture(): Promise<Fixture> {
    const now = Date.now();
    const day = Math.ceil(now / HOUR) * HOUR + 48 * HOUR;
    const minute = Math.floor(now / MINUTE) * MINUTE;
    const venueIds: Fixture["venueIds"] = [randomUUID(), randomUUID()];
    const roomIds: Fixture["roomIds"] = [randomUUID(), randomUUID(), randomUUID()];
    const eventIds: Fixture["eventIds"] = [randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    const configIds: Fixture["configIds"] = [randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    const actor = Object.fromEntries(roles.map((key) => {
      const id = randomUUID();
      const role = key === "unlinkedClient" ? "client" : key === "venuelessPlanner" ? "planner"
        : key === "platform" || key === "otherAdmin" ? "admin" : key === "otherStaff" ? "staff" : key;
      const venueId = key === "client" || key === "unlinkedClient" || key === "venuelessPlanner" || key === "platform" ? null
        : key === "otherAdmin" || key === "otherStaff" ? venueIds[1] : venueIds[0];
      const value: JwtUser = { id, email: `${id}@event-context.invalid`, name: `Fixture ${key}`, role, venueId,
        platformRole: key === "platform" ? "admin" : "none" };
      return [key, value];
    })) as Record<ActorKey, JwtUser>;
    const f: Fixture = {
      venueIds, roomIds, eventIds, configIds, actor, day, minute, assetId: randomUUID(),
      bookingIds: { hold: randomUUID(), ink: randomUUID(), released: randomUUID(), prospect: randomUUID(),
        neighbourInk: randomUUID(), underWayInk: randomUUID() },
      phaseIds: { setup: randomUUID(), dinner: randomUUID(), clearDown: randomUUID(), untimed: randomUUID(),
        neighbour: randomUUID(), underWay: randomUUID() },
      releaseIds: [randomUUID(), randomUUID()],
    };
    const at = (hour: number) => new Date(day + hour * HOUR);
    await db.insert(schema.venues).values(venueIds.map((id, index) => ({ id, name: `Context venue ${String(index)}`,
      slug: id, address: "INTERNAL_ADDRESS", timezone: "Europe/London" })));
    await db.insert(schema.spaces).values(roomIds.map((id, index) => ({ id, venueId: index === 2 ? venueIds[1] : venueIds[0],
      name: `Room ${String(index)}`, slug: `room-${String(index)}-${id.slice(0, 8)}`, widthM: "10", lengthM: "20", heightM: "5",
      floorPlanOutline: [] })));
    await db.insert(schema.users).values(Object.values(actor).map((value) => ({ ...value, clerkId: `user_${value.id.replaceAll("-", "")}` })));
    await db.insert(schema.events).values([
      { id: eventIds[0], venueId: venueIds[0], createdBy: actor.staff.id, name: "Spring dinner", eventType: "dinner",
        status: "in_planning", startsAt: at(14), endsAt: at(23), guestCount: 120, headcountGuaranteed: 130,
        headcountExpected: 117, headcountSetFor: 126, notes: "INTERNAL_EVENT_NOTES", clientName: "INTERNAL_CLIENT_NAME" },
      { id: eventIds[1], venueId: venueIds[0], name: "Nothing booked yet", status: "draft" },
      { id: eventIds[2], venueId: venueIds[1], name: "OTHER_VENUE_EVENT", status: "in_planning" },
      { id: eventIds[3], venueId: venueIds[0], name: "NEIGHBOUR_EVENT", status: "confirmed" },
      { id: eventIds[4], venueId: venueIds[0], name: "Under way", status: "confirmed" },
    ]);
    await db.insert(schema.configurations).values(configIds.map((id, index) => ({ id,
      venueId: index === 3 ? venueIds[1] : venueIds[0], spaceId: index === 3 ? roomIds[2] : roomIds[0],
      userId: index === 1 ? actor.planner.id : index === 2 ? actor.unlinkedClient.id
        : index === 4 ? actor.venuelessPlanner.id : actor.client.id,
      name: `Layout ${String(index)}`, layoutStyle: "dinner-rounds", visibility: "private", slug: id })));
    await db.insert(schema.eventConfigurationLinks).values([
      { eventId: eventIds[0], configurationId: configIds[0], linkType: "source_configuration" },
      { eventId: eventIds[0], configurationId: configIds[1], linkType: "source_configuration" },
      { eventId: eventIds[2], configurationId: configIds[3], linkType: "source_configuration" },
      { eventId: eventIds[0], configurationId: configIds[4], linkType: "source_configuration" },
    ]);
    for (const who of [actor.client, actor.planner, actor.venuelessPlanner]) await letInTo(db, eventIds[0], who.id);
    await letInTo(db, eventIds[2], actor.client.id);
    const internal = { title: "INTERNAL_BOOKING_TITLE", notes: "INTERNAL_BOOKING_NOTES", nextAction: "INTERNAL_NEXT_ACTION",
      ownerUserId: actor.staff.id, createdBy: actor.staff.id };
    await db.insert(schema.bookings).values([
      { id: f.bookingIds.hold, venueId: venueIds[0], spaceId: roomIds[1], eventId: eventIds[0], kind: "hold", status: "active",
        startsAt: at(9), endsAt: at(12), rank: 2, jointFlag: true, ...internal },
      { id: f.bookingIds.ink, venueId: venueIds[0], spaceId: roomIds[0], eventId: eventIds[0], kind: "ink", status: "active",
        startsAt: at(14), endsAt: at(23), ...internal },
      { id: f.bookingIds.released, venueId: venueIds[0], spaceId: roomIds[1], eventId: eventIds[0], kind: "hold",
        status: "released", startsAt: at(1), endsAt: at(2), rank: 1, ...internal },
      { id: f.bookingIds.prospect, venueId: venueIds[0], spaceId: roomIds[1], eventId: eventIds[0], kind: "prospect",
        status: "active", startsAt: at(3), endsAt: at(4), ...internal },
      { id: f.bookingIds.neighbourInk, venueId: venueIds[0], spaceId: roomIds[1], eventId: eventIds[3], kind: "ink",
        status: "active", startsAt: at(15), endsAt: at(20), ...internal },
      { id: f.bookingIds.underWayInk, venueId: venueIds[0], spaceId: roomIds[0], eventId: eventIds[4], kind: "ink",
        status: "active", startsAt: new Date(minute - 120 * MINUTE), endsAt: new Date(minute + 360 * MINUTE), ...internal },
    ]);
    await db.insert(schema.eventPhases).values([
      { id: f.phaseIds.setup, eventId: eventIds[0], spaceId: roomIds[0], templateKey: null, name: "Setup", sortOrder: 0,
        startsAt: at(14), durationMinutes: 180, notes: "INTERNAL_PHASE_NOTES" },
      { id: f.phaseIds.dinner, eventId: eventIds[0], spaceId: roomIds[0], templateKey: "dinner", name: "Dinner", sortOrder: 1,
        startsAt: at(18), durationMinutes: 240, staffConflictsLabel: "INTERNAL_STAFF_CONFLICT" },
      { id: f.phaseIds.clearDown, eventId: eventIds[0], spaceId: roomIds[0], templateKey: "breakdown", name: "Clear-down",
        sortOrder: 2, startsAt: at(22), durationMinutes: 60 },
      { id: f.phaseIds.untimed, eventId: eventIds[0], spaceId: null, templateKey: "speeches", name: "Speeches", sortOrder: 3,
        durationMinutes: 15 },
      { id: f.phaseIds.neighbour, eventId: eventIds[3], spaceId: roomIds[1], name: "NEIGHBOUR_PHASE", sortOrder: 0,
        startsAt: at(15), durationMinutes: 300 },
      { id: f.phaseIds.underWay, eventId: eventIds[4], spaceId: roomIds[0], templateKey: "dinner", name: "Dinner", sortOrder: 0,
        startsAt: new Date(minute - 120 * MINUTE), durationMinutes: 150 },
    ]);
    await db.insert(schema.assetDefinitions).values({ id: f.assetId, name: `Fixture chair ${f.assetId}`, category: "chair",
      widthM: "0.450", depthM: "0.450", heightM: "0.900" });
    await db.insert(schema.venueInventoryStock).values(venueIds.map((venueId, index) => ({ venueId, assetDefinitionId: f.assetId,
      revision: 1, ownedQuantity: index === 0 ? 10 : 50, damagedQuantity: 0, unavailableQuantity: 0, hires: [],
      storageLocation: "INTERNAL_STORE", status: "active", effectiveAt: new Date(now - 24 * HOUR),
      updatedBy: index === 0 ? actor.admin.id : actor.otherAdmin.id })));
    // Two approved reservations of six chairs each: the event's own in room 0
    // over its booked day, and its neighbour's in room 1 from 15:00 to 20:00.
    for (const [index, owner] of [[0, { eventId: eventIds[0], spaceId: roomIds[0], bookingId: f.bookingIds.ink, from: 14, to: 23 }],
      [1, { eventId: eventIds[3], spaceId: roomIds[1], bookingId: f.bookingIds.neighbourInk, from: 15, to: 20 }]] as const) {
      const releaseId = f.releaseIds[index];
      const window = { startsAt: at(owner.from).toISOString(), endsAt: at(owner.to).toISOString() };
      await db.insert(schema.inventoryReservationReleases).values({ id: releaseId, venueId: venueIds[0], eventId: owner.eventId,
        spaceId: owner.spaceId, revision: 1, actorUserId: actor.admin.id, recordedAt: new Date(now), payload: {
          id: releaseId, venueId: venueIds[0], eventId: owner.eventId, spaceId: owner.spaceId, revision: 1, action: "approved",
          supersedesReleaseId: null, sourceDigest: "a".repeat(64), occupiedWindow: window, occupiedWindowConfirmed: true,
          demands: [{ assetDefinitionId: f.assetId, name: "Fixture chair", category: "chair", quantity: 6 }],
          bookings: [{ id: owner.bookingId, window, updatedAt: new Date(now).toISOString() }],
          phases: [{ phaseId: randomUUID(), name: "Fixture layout", window, mode: "frozen_layout", snapshotId: randomUUID(),
            canonicalSnapshotId: randomUUID(), proofDigest: "b".repeat(64), snapshotDigest: "c".repeat(64),
            objects: Array.from({ length: 6 }, () => ({ objectId: randomUUID(), assetDefinitionId: f.assetId })) }],
          actorUserId: actor.admin.id, actorRole: "admin", recordedAt: new Date(now).toISOString(), reason: "Fixture approval",
        } });
    }
    return f;
  }

  function read(f: Fixture, who: ActorKey | JwtUser, eventId = f.eventIds[0], query = "") {
    const actor = typeof who === "string" ? f.actor[who] : who;
    return server.inject({ method: "GET", url: `/events/${eventId}/planning-context${query}`,
      headers: { authorization: `Bearer ${JSON.stringify(actor)}` } });
  }

  async function context(f: Fixture, who: ActorKey, eventId = f.eventIds[0]): Promise<EventPlanningContext> {
    const response = await read(f, who, eventId);
    expect(response.statusCode, response.body).toBe(200);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    // The answer sits under `data`, and nothing sits beside it.
    return EventPlanningContextResponseSchema.parse(response.json()).data;
  }

  /** Nothing of another event or venue, and nothing internal. Only the working
   *  guest count: the guaranteed, expected and set-for headcounts are stored
   *  (130, 117, 126) but no read serves them today. */
  function expectNothingInternal(f: Fixture, body: string, who: ActorKey): void {
    expect(body, who).not.toMatch(/INTERNAL_|NEIGHBOUR_|OTHER_VENUE|headcount|sourceDigest|issues|remedies|commitmentIds|eventIds/u);
    for (const hidden of [f.eventIds[3], f.eventIds[2], ...f.releaseIds, f.bookingIds.neighbourInk, f.bookingIds.released,
      f.bookingIds.prospect, f.actor.admin.id, f.actor.staff.id, f.venueIds[1]]) expect(body, who).not.toContain(hidden);
  }

  it("gives the venue's administrator the event's booked rooms, phases, holdings and its own share of stock", async () => {
    const f = await fixture();
    const response = await read(f, "admin");
    expect(response.statusCode, response.body).toBe(200);
    const answer = EventPlanningContextResponseSchema.parse(response.json()).data;
    const at = (hour: number) => new Date(f.day + hour * HOUR).toISOString();
    expect(answer.withheld).toEqual([]);
    expect(answer.unavailable).toEqual([]);
    expect(answer.data.venue).toMatchObject({ id: f.venueIds[0], slug: f.venueIds[0], name: "Context venue 0", timezone: "Europe/London" });
    expect(answer.data.event).toMatchObject({ id: f.eventIds[0], name: "Spring dinner", guestCount: 120,
      startsAt: at(14), endsAt: at(23) });
    // Holds and ink only, earliest first: no released hold, no prospect.
    expect(answer.data.slots).toEqual([
      { kind: "hold", bookingId: f.bookingIds.hold, room: { id: f.roomIds[1], slug: expect.any(String), name: "Room 1" },
        startsAt: at(9), endsAt: at(12), updatedAt: expect.any(String), rank: 2, jointFlag: true },
      { kind: "ink", bookingId: f.bookingIds.ink, room: { id: f.roomIds[0], slug: expect.any(String), name: "Room 0" },
        startsAt: at(14), endsAt: at(23), updatedAt: expect.any(String), rank: null, jointFlag: null },
    ]);
    expect(answer.data.phases.map((phase) => [phase.id, phase.templateKey, phase.startsAt, phase.endsAt, phase.room?.id ?? null])).toEqual([
      [f.phaseIds.setup, null, at(14), at(17), f.roomIds[0]],
      [f.phaseIds.dinner, "dinner", at(18), at(22), f.roomIds[0]],
      [f.phaseIds.clearDown, "breakdown", at(22), at(23), f.roomIds[0]],
      [f.phaseIds.untimed, "speeches", null, null, null],
    ]);
    expect(answer.data.stock?.holdings).toEqual([{ assetDefinitionId: f.assetId, revision: 1, ownedQuantity: 10 }]);
    // The booked rooms and timed phases make two windows: 09:00-12:00 and 14:00-23:00.
    const assessments = answer.data.stock?.assessments ?? [];
    expect(assessments.map((row) => [row.window.startsAt, row.window.endsAt, row.coverage])).toEqual([
      [at(9), at(12), "complete"], [at(14), at(23), "partial"],
    ]);
    expect(assessments[0]?.items).toEqual([{ assetDefinitionId: f.assetId, stockRevision: 1, unavailableReason: null,
      segments: [{ startsAt: at(9), endsAt: at(12), totalQuantity: 10, usableQuantity: 10, ownQuantity: 0, remainingQuantity: 10, shortageQuantity: 0 }] }]);
    // Ten chairs; this event takes six all day, its neighbour six from 15:00 to
    // 20:00: two short then, and the event's own six counted once, not per room.
    expect(assessments[1]?.items).toEqual([{ assetDefinitionId: f.assetId, stockRevision: 1, unavailableReason: null, segments: [
      { startsAt: at(14), endsAt: at(15), totalQuantity: 10, usableQuantity: 10, ownQuantity: 6, remainingQuantity: 4, shortageQuantity: 0 },
      { startsAt: at(15), endsAt: at(20), totalQuantity: 10, usableQuantity: 10, ownQuantity: 6, remainingQuantity: -2, shortageQuantity: 2 },
      { startsAt: at(20), endsAt: at(23), totalQuantity: 10, usableQuantity: 10, ownQuantity: 6, remainingQuantity: 4, shortageQuantity: 0 },
    ] }]);
    expectNothingInternal(f, response.body, "admin");
    expect(Object.keys(answer.data.event).sort()).toEqual(["endsAt", "eventType", "guestCount", "id", "name", "startsAt",
      "status", "updatedAt", "venueId"]);
  });

  it("sends the client's side nothing internal either: no note, title, other headcount, other event or member of the venue's team", async () => {
    const f = await fixture();
    for (const who of ["client", "planner", "venuelessPlanner"] as const) {
      const response = await read(f, who);
      expect(response.statusCode, who).toBe(200);
      expectNothingInternal(f, response.body, who);
    }
  });

  it("gives each role today's permission and nothing wider", async () => {
    const f = await fixture();
    const expected: [ActorKey, EventPlanningContext["withheld"]][] = [
      ["platform", ["assessments"]], ["admin", []], ["manager", []], ["staff", ["assessments"]], ["hallkeeper", ["assessments"]],
      ["client", ["rank", "stock", "assessments"]],
      // A legacy planner is the client's side, whether or not the account
      // carries a venue: no stock here, though the venue's own stock read
      // admits a planner whose account carries it.
      ["planner", ["rank", "stock", "assessments"]],
      ["venuelessPlanner", ["rank", "stock", "assessments"]],
    ];
    for (const [who, withheld] of expected) {
      const answer = await context(f, who);
      expect(answer.withheld, who).toEqual(withheld);
      expect(answer.unavailable, who).toEqual([]);
      expect(answer.data.stock === null, who).toBe(withheld.includes("stock"));
      expect(answer.data.stock?.assessments === null, who).toBe(withheld.includes("assessments") && !withheld.includes("stock"));
      const hold = answer.data.slots.find((slot) => slot.kind === "hold");
      expect(hold === undefined ? undefined : [hold.rank, hold.jointFlag], who)
        .toEqual(withheld.includes("rank") ? [null, null] : [2, true]);
    }
    // The client's side is sent no rank and no stock figure of any kind.
    for (const who of ["client", "planner", "venuelessPlanner"] as const) {
      expect((await read(f, who)).body, who).not.toMatch(/"rank":2|"jointFlag":true|ownedQuantity|assessmentDigest/u);
    }
    for (const who of ["sales", "caterer", "unlinkedClient", "otherAdmin", "otherStaff"] as const) {
      const refused = await read(f, who);
      expect(refused.statusCode, who).toBe(404);
      expect(refused.json(), who).toEqual(NOT_FOUND);
    }
  });

  it("answers another venue's event, an unknown event and an unlinked layout exactly as it answers no event", async () => {
    const f = await fixture();
    for (const [who, eventId, query] of [["admin", f.eventIds[2], ""], ["admin", randomUUID(), ""], ["otherAdmin", f.eventIds[0], ""],
      ["platform", randomUUID(), ""], ["admin", f.eventIds[0], `?configurationId=${f.configIds[3]}`],
      ["client", f.eventIds[0], `?configurationId=${f.configIds[2]}`], ["client", f.eventIds[1], ""]] as const) {
      const response = await read(f, who, eventId, query);
      expect(response.statusCode, `${who} ${eventId}`).toBe(404);
      expect(response.json()).toEqual(NOT_FOUND);
      expect(response.headers["cache-control"]).toBe("private, no-store");
    }
    expect((await read(f, "admin", f.eventIds[0], `?configurationId=${f.configIds[0]}`)).statusCode).toBe(200);
    expect((await read(f, "client", f.eventIds[0], `?configurationId=${f.configIds[0]}`)).statusCode).toBe(200);
    for (const [eventId, query] of [["not-a-uuid", ""], [f.eventIds[0], `?venueId=${f.venueIds[0]}`], [f.eventIds[0], "?configurationId=x"]] as const) {
      const response = await read(f, "admin", eventId, query);
      expect(response.statusCode).toBe(400);
      expect(response.json<{ code: string }>().code).toBe("VALIDATION_ERROR");
    }
    const unauthenticated = await server.inject({ method: "GET", url: `/events/${f.eventIds[0]}/planning-context` });
    expect(unauthenticated.statusCode).toBe(401);
  });

  it.each(["public_preview", "layout_deleted", "variant_archived"] as const)(
    "refuses a client a layout whose link is no longer live, exactly as it answers no event, and keeps the event open to them: %s", async (change) => {
      const f = await fixture();
      const queries = ["", `?configurationId=${f.configIds[0]}`];
      const layout = eq(schema.configurations.id, f.configIds[0]);
      const variantId = randomUUID();
      if (change === "variant_archived") {
        // The link runs through a layout variant: while the variant is live the layout is the event's.
        await db.insert(schema.layoutVariants).values({ id: variantId, eventId: f.eventIds[0], configurationId: f.configIds[0],
          name: "INTERNAL_VARIANT_NAME", status: "candidate" });
        await db.update(schema.eventConfigurationLinks).set({ linkType: "variant_configuration", layoutVariantId: variantId })
          .where(and(eq(schema.eventConfigurationLinks.eventId, f.eventIds[0]), eq(schema.eventConfigurationLinks.configurationId, f.configIds[0])));
      }
      for (const query of queries) expect((await read(f, "client", f.eventIds[0], query)).statusCode, `before ${query}`).toBe(200);
      if (change === "public_preview") await db.update(schema.configurations).set({ isPublicPreview: true }).where(layout);
      if (change === "layout_deleted") await db.update(schema.configurations).set({ deletedAt: new Date() }).where(layout);
      if (change === "variant_archived") await db.update(schema.layoutVariants).set({ status: "archived" }).where(eq(schema.layoutVariants.id, variantId));
      const named = await read(f, "client", f.eventIds[0], queries[1]);
      expect(named.statusCode).toBe(404);
      expect(named.json()).toEqual(NOT_FOUND);
      expect((await read(f, "client", f.eventIds[0])).statusCode).toBe(200);
      // Taken off the event, both are refused.
      await takenOff(db, f.eventIds[0], f.actor.client.id);
      for (const query of queries) {
        const response = await read(f, "client", f.eventIds[0], query);
        expect(response.statusCode, `after ${query}`).toBe(404);
        expect(response.json(), `after ${query}`).toEqual(NOT_FOUND);
      }
    },
  );

  it("admits a client who is let in to another event of the same venue to that event, never to this one, and by no layout of theirs", async () => {
    const f = await fixture();
    await db.insert(schema.eventConfigurationLinks).values({ eventId: f.eventIds[3], configurationId: f.configIds[2],
      linkType: "source_configuration" });
    for (const query of ["", `?configurationId=${f.configIds[2]}`]) {
      const response = await read(f, "unlinkedClient", f.eventIds[3], query);
      expect(response.statusCode, query).toBe(404);
      expect(response.json(), query).toEqual(NOT_FOUND);
    }
    await letInTo(db, f.eventIds[3], f.actor.unlinkedClient.id);
    for (const query of ["", `?configurationId=${f.configIds[2]}`]) {
      const response = await read(f, "unlinkedClient", f.eventIds[0], query);
      expect(response.statusCode, query).toBe(404);
      expect(response.json(), query).toEqual(NOT_FOUND);
      expect((await read(f, "unlinkedClient", f.eventIds[3], query)).statusCode, query).toBe(200);
    }
    // And the client linked to this event cannot borrow that layout to read it.
    expect((await read(f, "client", f.eventIds[0], `?configurationId=${f.configIds[2]}`)).statusCode).toBe(404);
  });

  it("leaves out a phase tied to another venue's room or a room taken out of use, and names neither room", async () => {
    const f = await fixture();
    await db.update(schema.eventPhases).set({ spaceId: f.roomIds[2] }).where(eq(schema.eventPhases.id, f.phaseIds.dinner));
    await db.update(schema.spaces).set({ deletedAt: new Date() }).where(eq(schema.spaces.id, f.roomIds[1]));
    // Staff are not shown assessments, so nothing of the venue's stock
    // assessment is asked for.
    const response = await read(f, "staff");
    expect(response.statusCode, response.body).toBe(200);
    const answer = EventPlanningContextResponseSchema.parse(response.json()).data;
    expect(answer.data.phases.map((phase) => phase.id)).toEqual([f.phaseIds.setup, f.phaseIds.clearDown, f.phaseIds.untimed]);
    // The hold in the room taken out of use is no longer a booked room.
    expect(answer.data.slots.map((slot) => slot.bookingId)).toEqual([f.bookingIds.ink]);
    expect(response.body).not.toContain(f.roomIds[2]);
    expect(response.body).not.toContain(f.roomIds[1]);
    expect(answer.withheld).toEqual(["assessments"]);
    expect(answer.unavailable).toEqual([]);
  });

  it("still answers the venue's administrator when the stock assessment refuses the venue: assessments unavailable, not withheld", async () => {
    const f = await fixture();
    // One phase recorded in another venue's room: the venue's stock
    // assessment refuses every window that reaches that event.
    await db.update(schema.eventPhases).set({ spaceId: f.roomIds[2] }).where(eq(schema.eventPhases.id, f.phaseIds.dinner));
    const before = logged.length;
    const response = await read(f, "admin");
    expect(response.statusCode, response.body).toBe(200);
    const answer = EventPlanningContextResponseSchema.parse(response.json()).data;
    // The administrator may see assessments, so they are not withheld: they
    // are named as unavailable, with the assessment's own reason.
    expect(answer.withheld).toEqual([]);
    expect(answer.unavailable).toEqual([{ part: "assessments", code: "INVENTORY_SCOPE_INTEGRITY" }]);
    // Everything else is answered: the booked rooms, the phases in this
    // venue's rooms, and the holdings.
    expect(answer.data.slots.map((slot) => slot.bookingId)).toEqual([f.bookingIds.hold, f.bookingIds.ink]);
    expect(answer.data.phases.map((phase) => phase.id)).toEqual([f.phaseIds.setup, f.phaseIds.clearDown, f.phaseIds.untimed]);
    expect(answer.data.stock).toEqual({ holdings: [{ assetDefinitionId: f.assetId, revision: 1, ownedQuantity: 10 }], assessments: null });
    expect(response.body).not.toContain(f.roomIds[2]);
    // The refusal is logged once, as the failure it is, though the answer is a 200.
    const refusals = logged.slice(before).map((line) => JSON.parse(line) as { level?: number; code?: string; eventId?: string })
      .filter((line) => line.code === "INVENTORY_SCOPE_INTEGRITY");
    expect(refusals).toEqual([expect.objectContaining({ level: 50, eventId: f.eventIds[0] })]);
    // Staff, who are not shown assessments, get the same data. The digest
    // covers what is withheld, so the two answers still differ by it.
    const staff = await context(f, "staff");
    expect(staff.withheld).toEqual(["assessments"]);
    expect(staff.data).toEqual(answer.data);
    expect(staff.digest).not.toBe(answer.digest);
    // An event of the same venue with no booked room and no timed phase has
    // nothing to assess, so it names nothing as unavailable. (No case here
    // reads an event with something to assess that the refusal does not reach.)
    expect((await context(f, "admin", f.eventIds[1])).unavailable).toEqual([]);
  });

  it("reads an event with no timed occupation honestly: no rooms, no phases, no windows, no stated headcount", async () => {
    const f = await fixture();
    const answer = await context(f, "admin", f.eventIds[1]);
    expect(answer.data.event).toMatchObject({ guestCount: null, startsAt: null, endsAt: null });
    expect(answer.data.slots).toEqual([]);
    expect(answer.data.phases).toEqual([]);
    expect(answer.data.stock).toEqual({ holdings: [{ assetDefinitionId: f.assetId, revision: 1, ownedQuantity: 10 }], assessments: [] });
  });

  it("cuts an event under way at its next own phase boundary: the part begun is labelled, the rest still assessed", async () => {
    const f = await fixture();
    const first = await context(f, "admin", f.eventIds[4]);
    const minute = (offset: number) => new Date(f.minute + offset * MINUTE).toISOString();
    const assessments = first.data.stock?.assessments ?? [];
    expect(assessments.map((row) => [row.window.startsAt, row.window.endsAt, row.coverage])).toEqual([
      [minute(-120), minute(30), "historical_unsupported"],
      [minute(30), minute(360), "partial"],
    ]);
    expect(assessments[0]?.items).toEqual([{ assetDefinitionId: f.assetId, stockRevision: 1,
      unavailableReason: "historical_unsupported", segments: null }]);
    expect(assessments[1]?.items[0]?.segments).toEqual([{ startsAt: minute(30), endsAt: minute(360), totalQuantity: 10,
      usableQuantity: 10, ownQuantity: 0, remainingQuantity: 10, shortageQuantity: 0 }]);
    // The cut is the dinner's end, not the clock: a later read agrees.
    const second = await context(f, "admin", f.eventIds[4]);
    expect(second.digest).toBe(first.digest);
  });

  it("moves the digest for every reader when a note and a next action are saved on the event's booking as the Diary saves them: the booked room carries its last-change time", async () => {
    const f = await fixture();
    const inkChangedAt = (answer: EventPlanningContext) => answer.data.slots.find((slot) => slot.bookingId === f.bookingIds.ink)?.updatedAt;
    /** The data with each booked room's last-change time set aside. */
    const apartFromSlotTimes = (data: EventPlanningContext["data"]) => ({ ...data, slots: data.slots.map((slot) => ({ ...slot, updatedAt: "" })) });
    const before = { admin: await context(f, "admin"), staff: await context(f, "staff"), client: await context(f, "client") };
    // Saved through the booking's own update, the one the bookings route and
    // the Diary's commands both run. It stamps the booking's last-change time
    // whatever field it saves.
    const saved = await updateBookingCore(db, f.actor.staff, f.bookingIds.ink, { notes: "INTERNAL_NEW_NOTE", nextAction: "INTERNAL_NEW_ACTION" });
    if (!saved.ok) throw new Error(`The booking's update was refused: ${saved.code}`);
    const stamped = saved.booking.updatedAt.toISOString();
    for (const who of ["admin", "staff", "client"] as const) {
      const response = await read(f, who);
      expect(response.statusCode, who).toBe(200);
      const after = EventPlanningContextResponseSchema.parse(response.json()).data;
      // Neither the note nor the next action is sent to anyone.
      expect(response.body, who).not.toMatch(/INTERNAL_NEW_NOTE|INTERNAL_NEW_ACTION/u);
      // The booked room's last-change time is the save's, for a client too,
      // and it alone moves the digest.
      expect(inkChangedAt(before[who]), who).not.toBe(stamped);
      expect(inkChangedAt(after), who).toBe(stamped);
      expect(after.digest, who).not.toBe(before[who].digest);
      // Staff and a client are shown no assessments, so nothing else in their
      // answer has moved: the same rooms, times, phases and holdings.
      if (who !== "admin") expect(apartFromSlotTimes(after.data), who).toEqual(apartFromSlotTimes(before[who].data));
    }
  });

  it("changes the digest when a booked room, a phase or a holding changes, and not for another venue's stock or another venue's event", async () => {
    const f = await fixture();
    const digest = async (who: ActorKey = "admin") => (await context(f, who)).digest;
    const start = await digest();
    const staffStart = await digest("staff");
    expect(await digest()).toBe(start);
    // Not for another venue's stock, nor for another venue's event.
    await db.update(schema.venueInventoryStock).set({ ownedQuantity: 40, revision: 2 }).where(eq(schema.venueInventoryStock.venueId, f.venueIds[1]));
    await db.update(schema.events).set({ name: "OTHER_VENUE_RENAMED" }).where(eq(schema.events.id, f.eventIds[2]));
    expect(await digest()).toBe(start);
    expect(await digest("staff")).toBe(staffStart);
    // A neighbour's phase in the same hours is part of the stock assessment's
    // own digest, so it moves the answer only for a reader shown assessments.
    await db.update(schema.eventPhases).set({ name: "NEIGHBOUR_MOVED" }).where(eq(schema.eventPhases.id, f.phaseIds.neighbour));
    expect(await digest("staff")).toBe(staffStart);
    const neighbourMoved = await digest();
    expect(neighbourMoved).not.toBe(start);
    // A booked room moves.
    await db.update(schema.bookings).set({ endsAt: new Date(f.day + 22 * HOUR) }).where(eq(schema.bookings.id, f.bookingIds.ink));
    const slotMoved = await digest();
    expect(slotMoved).not.toBe(neighbourMoved);
    expect(await digest("staff")).not.toBe(staffStart);
    // A phase changes, then one goes.
    await db.update(schema.eventPhases).set({ durationMinutes: 200 }).where(eq(schema.eventPhases.id, f.phaseIds.dinner));
    const phaseChanged = await digest();
    expect(phaseChanged).not.toBe(slotMoved);
    await db.delete(schema.eventPhases).where(eq(schema.eventPhases.id, f.phaseIds.untimed));
    const phaseGone = await digest();
    expect(phaseGone).not.toBe(phaseChanged);
    // A holding changes, for a stock reader without assessments too.
    const staffBefore = await digest("staff");
    await db.update(schema.venueInventoryStock).set({ ownedQuantity: 12, revision: 2 }).where(eq(schema.venueInventoryStock.venueId, f.venueIds[0]));
    expect(await digest()).not.toBe(phaseGone);
    expect(await digest("staff")).not.toBe(staffBefore);
  });
});
