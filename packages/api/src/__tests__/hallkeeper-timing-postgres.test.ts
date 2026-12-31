import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import Fastify from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { TurnaroundRuleSettingSchema, sheetRunningOrder, sheetTimes } from "@omnitwin/types";
import { Pool as PgPool } from "pg";
import { drizzle as nodeDrizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { createDbConnection, type Database, type DatabaseConnection } from "../db/client.js";
import * as schema from "../db/schema.js";
import { assembleSheetDataV2, resolveTiming } from "../services/hallkeeper-sheet-v2-data.js";
import { updateBookingCore, type MutationActor } from "../services/booking-mutations.js";
import { defaultEventPhaseRows } from "../services/event-binding.js";
import { generateSheetPdfV2 } from "../services/hallkeeper-pdf-v2.js";
import { summarizeSheet } from "../lib/hallkeeper-summary.js";
import { eventPhaseRoutes, eventRoutes } from "../routes/events.js";
import { turnaroundRuleRoutes } from "../routes/turnaround-rules.js";
import { pdfPages, plainSpaces } from "./helpers/pdf-text.js";

// ---------------------------------------------------------------------------
// resolveTiming against real PostgreSQL.
//
// The arithmetic has unit tests; the SQL predicate that decides WHICH booking
// the sheet reads had none at any level, and it is the part that can put the
// wrong evening on a hallkeeper's sheet. Mocks cannot prove a WHERE clause:
// the event scoping, the prospect exclusion and the room/venue scoping are
// all predicates, so they are exercised here against a disposable database.
//
// Never reads DATABASE_URL/.env. Opt in with a separately provisioned,
// disposable local database. The API's own client connects to a loopback URL
// over plain PostgreSQL, so no WebSocket bridge is needed:
//   VENVIEWER_TIMING_TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:55477/venviewer_timing_test
// ---------------------------------------------------------------------------

// The Changeovers routes below authenticate with the test-mode bearer.
process.env["NODE_ENV"] = "test";
const explicitUrl = process.env["VENVIEWER_TIMING_TEST_DATABASE_URL"];

function assertTestTarget(raw: string): void {
  const url = new URL(raw);
  if (url.protocol !== "postgresql:" || url.hostname !== "127.0.0.1"
    || url.pathname !== "/venviewer_timing_test" || url.search !== "" || url.hash !== "") {
    throw new Error("Timing regressions require the explicit loopback venviewer_timing_test database");
  }
}

describe("Timing PostgreSQL target guard", () => {
  it.each([
    "postgresql://user@production.example/venviewer_timing_test",
    "postgresql://postgres@127.0.0.1/production",
    "postgresql://postgres@127.0.0.1/venviewer_timing_test?host=production.example",
  ])("rejects an unsafe target: %s", (url) => {
    expect(() => { assertTestTarget(url); }).toThrow();
  });
});

describe.skipIf(explicitUrl === undefined)("resolveTiming reads the right booking", () => {
  let connection: DatabaseConnection | undefined;
  let migrationPool: PgPool | undefined;
  let db: Database;

  beforeAll(async () => {
    if (explicitUrl === undefined) throw new Error("Explicit test URL required");
    assertTestTarget(explicitUrl);
    migrationPool = new PgPool({ connectionString: explicitUrl });
    const target = await migrationPool.query<{ database: string; host: string | null }>(
      "SELECT current_database() AS database, host(inet_server_addr()) AS host",
    );
    expect(target.rows[0]?.database).toBe("venviewer_timing_test");
    // The guard above admitted only the loopback URL. A Docker port forward
    // (CI's service container) keeps that endpoint, but PostgreSQL reports its
    // container address rather than 127.0.0.1, as db-client-local.test.ts notes.
    expect(target.rows[0]?.host).toBeTypeOf("string");
    await migrate(nodeDrizzle(migrationPool), { migrationsFolder: resolve(import.meta.dirname, "../../drizzle") });
    // The production client, on its loopback branch: the same drizzle
    // queries the API sends, over the local port the guard has admitted.
    connection = createDbConnection(explicitUrl);
    db = connection.db;
  }, 120000);

  afterAll(async () => { await connection?.close(); await migrationPool?.end(); });

  /** One venue, one room, one configuration, linked to `eventCount` events. */
  async function seed(eventCount = 1): Promise<{
    venueId: string; roomId: string; configId: string; userId: string; eventIds: string[];
  }> {
    const venueId = randomUUID(); const roomId = randomUUID();
    const userId = randomUUID(); const configId = randomUUID();
    await db.insert(schema.venues).values({ id: venueId, name: "DEMO ONLY venue", slug: venueId, address: "Local test" });
    await db.insert(schema.spaces).values({
      id: roomId, venueId, name: "Test room", slug: `room-${roomId}`,
      widthM: "10", lengthM: "10", heightM: "3",
      floorPlanOutline: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }],
    });
    await db.insert(schema.users).values({ id: userId, venueId, email: `${userId}@demo.invalid`, name: "Test keeper", role: "admin" });
    await db.insert(schema.configurations).values({
      id: configId, venueId, spaceId: roomId, userId,
      name: "DEMO ONLY plan", layoutStyle: "custom", slug: `plan-${configId}`,
    });
    const eventIds: string[] = [];
    for (let index = 0; index < eventCount; index += 1) {
      const eventId = randomUUID();
      const variantId = randomUUID();
      await db.insert(schema.events).values({
        id: eventId, venueId, createdBy: userId, name: `DEMO ONLY event ${String(index)}`,
        startsAt: new Date("2026-09-19T12:00:00.000Z"),
      });
      await db.insert(schema.layoutVariants).values({ id: variantId, eventId, configurationId: configId, name: "Local binding" });
      await db.insert(schema.eventConfigurationLinks).values({ eventId, configurationId: configId, layoutVariantId: variantId, linkType: "variant_configuration" });
      eventIds.push(eventId);
    }
    return { venueId, roomId, configId, userId, eventIds };
  }

  /** Four hours, so two live bookings in one room do not overlap and trip
   *  `bookings_ink_no_overlap` — the half-open exclusion constraint on active
   *  ink, which a fixed end time quietly violated. Caught by running this file
   *  against a real cluster; no mock carries that constraint. */
  const BOOKING_HOURS = 4;

  async function addBooking(input: {
    venueId: string; roomId: string; eventId: string; startsAt: string;
    kind?: "ink" | "hold" | "prospect" | "internal_block";
    status?: "active" | "released"; eventType?: string | null;
    /** Four hours after the start unless given. */
    endsAt?: string;
  }): Promise<string> {
    const id = randomUUID();
    const startsAt = new Date(input.startsAt);
    await db.insert(schema.bookings).values({
      id, venueId: input.venueId, spaceId: input.roomId, eventId: input.eventId,
      kind: input.kind ?? "ink", status: input.status ?? "active",
      title: "DEMO ONLY booking", eventType: input.eventType ?? null,
      startsAt, endsAt: input.endsAt === undefined ? new Date(startsAt.getTime() + BOOKING_HOURS * 60 * 60_000) : new Date(input.endsAt),
    });
    return id;
  }

  it("scopes to the event the corridor carried, not the earliest linked event", async () => {
    // The defect this pins: a layout reused across two events printed the
    // EARLIER event's hour whatever slot the hallkeeper tapped.
    const { venueId, roomId, configId, eventIds } = await seed(2);
    const [first, second] = eventIds;
    if (first === undefined || second === undefined) throw new Error("fixture");
    await addBooking({ venueId, roomId, eventId: first, startsAt: "2026-09-19T08:00:00.000Z" });
    await addBooking({ venueId, roomId, eventId: second, startsAt: "2026-09-19T16:00:00.000Z" });

    const scoped = await resolveTiming(db, { id: configId, spaceId: roomId, venueId }, second);
    expect(scoped?.eventStart).toBe("2026-09-19T16:00:00.000Z");

    // Without an event the union still applies — and takes the first of its bookings not yet over.
    const unscoped = await resolveTiming(db, { id: configId, spaceId: roomId, venueId }, null, new Date("2026-09-01T09:00:00.000Z"));
    expect(unscoped?.eventStart).toBe("2026-09-19T08:00:00.000Z");
  });

  it("ignores an eventId this configuration is not linked to", async () => {
    // A stale bookmark or a hand-edited query string. Trusted verbatim, the
    // id printed the OTHER event's hour whenever that event held the same room
    // in the same venue — 16:00 here instead of this sheet's own 09:00 — and
    // blanked the times of a perfectly scheduled sheet when it did not.
    const { venueId, roomId, configId, userId, eventIds } = await seed();
    const [linkedEventId] = eventIds;
    if (linkedEventId === undefined) throw new Error("fixture");
    await addBooking({ venueId, roomId, eventId: linkedEventId, startsAt: "2026-09-19T09:00:00.000Z" });

    const strangerEventId = randomUUID();
    await db.insert(schema.events).values({
      id: strangerEventId, venueId, createdBy: userId, name: "DEMO ONLY unlinked event",
      startsAt: new Date("2026-09-19T16:00:00.000Z"),
    });
    await addBooking({ venueId, roomId, eventId: strangerEventId, startsAt: "2026-09-19T16:00:00.000Z" });

    const timing = await resolveTiming(db, { id: configId, spaceId: roomId, venueId }, strangerEventId);
    expect(timing?.eventStart).toBe("2026-09-19T09:00:00.000Z");

    // And a configuration with no links of its own never borrows the
    // stranger's hour, even though that booking holds this very room.
    const unlinkedConfigId = randomUUID();
    await db.insert(schema.configurations).values({
      id: unlinkedConfigId, venueId, spaceId: roomId, userId,
      name: "DEMO ONLY unlinked plan", layoutStyle: "custom", slug: `plan-${unlinkedConfigId}`,
    });
    expect(await resolveTiming(db, { id: unlinkedConfigId, spaceId: roomId, venueId }, strangerEventId)).toBeNull();
  });

  it("ignores a prospect booking even when it is earlier", async () => {
    const { venueId, roomId, configId, eventIds } = await seed();
    const [eventId] = eventIds;
    if (eventId === undefined) throw new Error("fixture");
    await addBooking({ venueId, roomId, eventId, startsAt: "2026-09-19T06:00:00.000Z", kind: "prospect" });
    await addBooking({ venueId, roomId, eventId, startsAt: "2026-09-19T09:00:00.000Z" });

    const timing = await resolveTiming(db, { id: configId, spaceId: roomId, venueId }, eventId);
    expect(timing?.eventStart).toBe("2026-09-19T09:00:00.000Z");
  });

  it("ignores a released booking", async () => {
    const { venueId, roomId, configId, eventIds } = await seed();
    const [eventId] = eventIds;
    if (eventId === undefined) throw new Error("fixture");
    await addBooking({ venueId, roomId, eventId, startsAt: "2026-09-19T06:00:00.000Z", status: "released" });
    await addBooking({ venueId, roomId, eventId, startsAt: "2026-09-19T09:00:00.000Z" });

    const timing = await resolveTiming(db, { id: configId, spaceId: roomId, venueId }, eventId);
    expect(timing?.eventStart).toBe("2026-09-19T09:00:00.000Z");
  });

  it("ignores a booking of the same event in a different room", async () => {
    const { venueId, roomId, configId, eventIds } = await seed();
    const [eventId] = eventIds;
    if (eventId === undefined) throw new Error("fixture");
    const otherRoomId = randomUUID();
    await db.insert(schema.spaces).values({
      id: otherRoomId, venueId, name: "Other room", slug: `room-${otherRoomId}`,
      widthM: "8", lengthM: "8", heightM: "3",
      floorPlanOutline: [{ x: 0, y: 0 }, { x: 8, y: 0 }, { x: 8, y: 8 }, { x: 0, y: 8 }],
    });
    await addBooking({ venueId, roomId: otherRoomId, eventId, startsAt: "2026-09-19T06:00:00.000Z" });
    await addBooking({ venueId, roomId, eventId, startsAt: "2026-09-19T09:00:00.000Z" });

    const timing = await resolveTiming(db, { id: configId, spaceId: roomId, venueId }, eventId);
    expect(timing?.eventStart).toBe("2026-09-19T09:00:00.000Z");
  });

  it("returns null when no live booking holds the room", async () => {
    const { venueId, roomId, configId, eventIds } = await seed();
    const [eventId] = eventIds;
    if (eventId === undefined) throw new Error("fixture");
    await addBooking({ venueId, roomId, eventId, startsAt: "2026-09-19T09:00:00.000Z", kind: "prospect" });

    expect(await resolveTiming(db, { id: configId, spaceId: roomId, venueId }, eventId)).toBeNull();
  });

  it("derives setupBy from the venue's turnaround rule, and says so honestly when there is none", async () => {
    const { venueId, roomId, configId, eventIds } = await seed();
    const [eventId] = eventIds;
    if (eventId === undefined) throw new Error("fixture");
    await addBooking({ venueId, roomId, eventId, startsAt: "2026-09-19T09:00:00.000Z", eventType: "wedding" });

    // No rule recorded: the honest absence, never a constant.
    const without = await resolveTiming(db, { id: configId, spaceId: roomId, venueId }, eventId);
    expect(without?.eventStart).toBe("2026-09-19T09:00:00.000Z");
    expect(without?.setupBy).toBeNull();
    expect(without?.bufferMinutes).toBeNull();

    // A room-and-type rule is more specific than a house rule, and wins.
    await db.insert(schema.turnaroundRules).values([
      { venueId, spaceId: null, eventType: null, name: "House default", minutes: 60 },
      { venueId, spaceId: roomId, eventType: "wedding", name: "Grand Hall wedding", minutes: 150 },
    ]);
    const derived = await resolveTiming(db, { id: configId, spaceId: roomId, venueId }, eventId);
    expect(derived?.setupBy).toBe("2026-09-19T06:30:00.000Z");
    expect(derived?.bufferMinutes).toBe(150);
  });

  it("follows the changeover time staff set in Venue settings, through an edit and a retirement", async () => {
    // T-637 slice A: staff set a room's changeover time in Venue settings ->
    // Changeovers. The sheet reads the same live rules as the Diary's conflict
    // engine, so each save must move the printed set-up time on the next read.
    // Driven through the editor's own routes, so the 0076 columns, the
    // one-live-rule index and a retirement's is_active=false are all real.
    const { venueId, roomId, configId, userId, eventIds } = await seed();
    const [eventId] = eventIds;
    if (eventId === undefined) throw new Error("fixture");
    const config = { id: configId, spaceId: roomId, venueId };
    await addBooking({ venueId, roomId, eventId, startsAt: "2026-09-19T09:00:00.000Z", eventType: "wedding" });
    await db.insert(schema.turnaroundRules).values({ venueId, spaceId: null, eventType: null, name: "All rooms", minutes: 60 });

    const server = Fastify();
    await server.register(turnaroundRuleRoutes, { db, prefix: "/venues/:venueId/turnaround-rules" });
    await server.ready();
    const headers = {
      authorization: `Bearer ${JSON.stringify({ id: userId, email: `${userId}@demo.invalid`, name: "Test keeper", role: "admin", venueId })}`,
    };
    try {
      expect(await resolveTiming(db, config, eventId))
        .toMatchObject({ setupBy: "2026-09-19T08:00:00.000Z", bufferMinutes: 60 });

      const created = await server.inject({
        method: "POST", url: `/venues/${venueId}/turnaround-rules`, headers,
        payload: { spaceId: roomId, eventType: "wedding", minutes: 150 },
      });
      expect(created.statusCode).toBe(201);
      const rule = TurnaroundRuleSettingSchema.parse((JSON.parse(created.body) as { data: unknown }).data);
      expect(await resolveTiming(db, config, eventId))
        .toMatchObject({ setupBy: "2026-09-19T06:30:00.000Z", bufferMinutes: 150 });

      const edited = await server.inject({
        method: "PATCH", url: `/venues/${venueId}/turnaround-rules/${rule.id}`, headers,
        payload: { minutes: 120, expectedUpdatedAt: rule.updatedAt },
      });
      expect(edited.statusCode).toBe(200);
      expect(await resolveTiming(db, config, eventId))
        .toMatchObject({ setupBy: "2026-09-19T07:00:00.000Z", bufferMinutes: 120 });

      // Retired, the room falls back to the wider rule, exactly as the Diary does.
      const retired = await server.inject({
        method: "DELETE", url: `/venues/${venueId}/turnaround-rules/${rule.id}`, headers,
      });
      expect(retired.statusCode).toBe(204);
      expect(await resolveTiming(db, config, eventId))
        .toMatchObject({ setupBy: "2026-09-19T08:00:00.000Z", bufferMinutes: 60 });
    } finally {
      await server.close();
    }
  });

  it("does not let another day's phase become this sheet's set-up deadline", async () => {
    const { venueId, roomId, configId, eventIds } = await seed();
    const [eventId] = eventIds;
    if (eventId === undefined) throw new Error("fixture");
    await addBooking({ venueId, roomId, eventId, startsAt: "2026-09-19T09:00:00.000Z" });
    await db.insert(schema.turnaroundRules).values({ venueId, spaceId: null, eventType: null, name: "House default", minutes: 90 });
    // A phase four days earlier — a multi-day event's first day. Unbounded,
    // this became "set up by" and reported thousands of minutes of buffer.
    await db.insert(schema.eventPhases).values({
      id: randomUUID(), eventId, spaceId: roomId, name: "Load in", templateKey: null,
      sortOrder: 0, startsAt: new Date("2026-09-15T08:00:00.000Z"), durationMinutes: 60,
    });

    const timing = await resolveTiming(db, { id: configId, spaceId: roomId, venueId }, eventId);
    expect(timing?.setupBy).toBe("2026-09-19T07:30:00.000Z");
    expect(timing?.bufferMinutes).toBe(90);
  });

  // -------------------------------------------------------------------------
  // A booking's start is the hire window, set-up included, and the sheet takes
  // guests in from the event's doors in the room (the owner, 5 December 2026).
  // -------------------------------------------------------------------------

  async function addPhase(input: {
    eventId: string; roomId: string | null; name: string; startsAt: string | null; minutes: number; templateKey?: string | null;
  }): Promise<string> {
    const id = randomUUID();
    await db.insert(schema.eventPhases).values({
      id, eventId: input.eventId, spaceId: input.roomId, name: input.name, templateKey: input.templateKey ?? null,
      sortOrder: 50, startsAt: input.startsAt === null ? null : new Date(input.startsAt), durationMinutes: input.minutes,
    });
    return id;
  }

  /** Another room in the venue, with a layout of its own linked to the event. */
  async function anotherRoomFor(venueId: string, userId: string, eventId: string): Promise<{ roomId: string; config: { id: string; spaceId: string; venueId: string } }> {
    const roomId = randomUUID(); const configId = randomUUID(); const variantId = randomUUID();
    await db.insert(schema.spaces).values({
      id: roomId, venueId, name: "Other room", slug: `room-${roomId}`,
      widthM: "8", lengthM: "8", heightM: "3",
      floorPlanOutline: [{ x: 0, y: 0 }, { x: 8, y: 0 }, { x: 8, y: 8 }, { x: 0, y: 8 }],
    });
    await db.insert(schema.configurations).values({
      id: configId, venueId, spaceId: roomId, userId, name: "DEMO ONLY other plan", layoutStyle: "custom", slug: `plan-${configId}`,
    });
    await db.insert(schema.layoutVariants).values({ id: variantId, eventId, configurationId: configId, name: "Other room" });
    await db.insert(schema.eventConfigurationLinks).values({ eventId, configurationId: configId, layoutVariantId: variantId, linkType: "variant_configuration" });
    return { roomId, config: { id: configId, spaceId: roomId, venueId } };
  }

  /** The seed's wedding (Saturday 19 September 2026, BST): booked 09:00 to
   *  02:00, its Setup phase in the room from 09:00 for four hours, the
   *  ceremony and reception from 13:00, and the room's wedding changeover
   *  time three hours. The sheet printed Setup from 06:00 and guests in 09:00.
   *  The seed gives the wedding no doors phase; `doors` times one in the room
   *  at 13:00, as a Doors move on the ribbon saves it. */
  async function seedsWedding(doors: boolean) {
    const f = await seed();
    const [eventId] = f.eventIds;
    if (eventId === undefined) throw new Error("fixture");
    await db.insert(schema.turnaroundRules).values({ venueId: f.venueId, spaceId: f.roomId, eventType: "wedding", name: "Room wedding reset", minutes: 180 });
    const bookingId = await addBooking({ venueId: f.venueId, roomId: f.roomId, eventId, startsAt: "2026-09-19T08:00:00.000Z", endsAt: "2026-09-20T01:00:00.000Z", eventType: "wedding" });
    await addPhase({ eventId, roomId: f.roomId, name: "Setup", startsAt: "2026-09-19T08:00:00.000Z", minutes: 240 });
    await addPhase({ eventId, roomId: f.roomId, name: "Ceremony & reception", startsAt: "2026-09-19T12:00:00.000Z", minutes: 690 });
    await addPhase({ eventId, roomId: f.roomId, name: "Teardown", startsAt: "2026-09-19T23:30:00.000Z", minutes: 90 });
    if (doors) await addPhase({ eventId, roomId: f.roomId, name: "Arrival", templateKey: "arrival", startsAt: "2026-09-19T12:00:00.000Z", minutes: 30 });
    return { ...f, eventId, bookingId, config: { id: f.configId, spaceId: f.roomId, venueId: f.venueId } };
  }

  it("reads the seed's wedding as before however long its Setup, and as setup from 09:00 and guests in at 13:00 once its doors phase is timed", async () => {
    const seeded = await seedsWedding(false);
    const asBefore = { eventStart: "2026-09-19T08:00:00.000Z", setupBy: "2026-09-19T05:00:00.000Z", bufferMinutes: 180 };
    expect(await resolveTiming(db, seeded.config, seeded.eventId)).toEqual(asBefore);
    expect(await resolveTiming(db, seeded.config)).toEqual(asBefore);

    const w = await seedsWedding(true);
    const doors = { eventStart: "2026-09-19T12:00:00.000Z", setupBy: "2026-09-19T08:00:00.000Z", bufferMinutes: 240 };
    expect(await resolveTiming(db, w.config, w.eventId)).toEqual(doors);
    expect(await resolveTiming(db, w.config)).toEqual(doors);
  });

  it("keeps the seed's wedding's doors at 13:00 when the office moves only the hire's start, later or earlier", async () => {
    const w = await seedsWedding(true);
    const actor: MutationActor = { id: w.userId, venueId: w.venueId, role: "admin", platformRole: "none" };
    // An hour less set-up: the hire starts at 10:00; guests still come in at 13:00.
    expect((await updateBookingCore(db, actor, w.bookingId, { startsAt: "2026-09-19T09:00:00.000Z" })).ok).toBe(true);
    expect(await resolveTiming(db, w.config, w.eventId))
      .toEqual({ eventStart: "2026-09-19T12:00:00.000Z", setupBy: "2026-09-19T09:00:00.000Z", bufferMinutes: 180 });
    // An hour more than at first: the hire starts at 08:00, the doors stay.
    expect((await updateBookingCore(db, actor, w.bookingId, { startsAt: "2026-09-19T07:00:00.000Z" })).ok).toBe(true);
    expect(await resolveTiming(db, w.config, w.eventId))
      .toEqual({ eventStart: "2026-09-19T12:00:00.000Z", setupBy: "2026-09-19T07:00:00.000Z", bufferMinutes: 300 });
  });

  it("takes guests in from the event's arrival phase once it is timed in the room, and reads the booking as before while it is not", async () => {
    const { venueId, roomId, configId, eventIds } = await seed();
    const [eventId] = eventIds;
    if (eventId === undefined) throw new Error("fixture");
    const config = { id: configId, spaceId: roomId, venueId };
    // Every wedding the product makes has its eight default phases, untimed and in no room.
    await db.insert(schema.eventPhases).values(defaultEventPhaseRows(eventId, "wedding"));
    await db.insert(schema.turnaroundRules).values({ venueId, spaceId: null, eventType: null, name: "House default", minutes: 90 });
    await addBooking({ venueId, roomId, eventId, startsAt: "2026-09-19T08:00:00.000Z", endsAt: "2026-09-20T01:00:00.000Z", eventType: "wedding" });
    expect(await resolveTiming(db, config, eventId))
      .toEqual({ eventStart: "2026-09-19T08:00:00.000Z", setupBy: "2026-09-19T06:30:00.000Z", bufferMinutes: 90 });

    // The doors timed in the room, as the When ribbon saves a Doors move.
    await db.update(schema.eventPhases).set({ startsAt: new Date("2026-09-19T12:30:00.000Z"), durationMinutes: 30, spaceId: roomId })
      .where(and(eq(schema.eventPhases.eventId, eventId), eq(schema.eventPhases.templateKey, "arrival")));
    expect(await resolveTiming(db, config, eventId))
      .toEqual({ eventStart: "2026-09-19T12:30:00.000Z", setupBy: "2026-09-19T08:00:00.000Z", bufferMinutes: 270 });
  });

  it("does not take an arrival with no room, in another room, before the hire or at its end as this sheet's doors", async () => {
    const { venueId, roomId, configId, userId, eventIds } = await seed();
    const [eventId] = eventIds;
    if (eventId === undefined) throw new Error("fixture");
    const config = { id: configId, spaceId: roomId, venueId };
    const other = await anotherRoomFor(venueId, userId, eventId);
    await db.insert(schema.turnaroundRules).values({ venueId, spaceId: null, eventType: null, name: "House default", minutes: 90 });
    await addBooking({ venueId, roomId, eventId, startsAt: "2026-09-19T08:00:00.000Z", endsAt: "2026-09-19T17:00:00.000Z" });
    // Timed inside the booking but in no room: the doors of no room, so not this one's.
    const arrival = await addPhase({ eventId, roomId: null, name: "Arrival", templateKey: "arrival", startsAt: "2026-09-19T12:00:00.000Z", minutes: 30 });
    const asBefore = { eventStart: "2026-09-19T08:00:00.000Z", setupBy: "2026-09-19T06:30:00.000Z", bufferMinutes: 90 };
    expect(await resolveTiming(db, config, eventId)).toEqual(asBefore);
    await db.update(schema.eventPhases).set({ spaceId: other.roomId }).where(eq(schema.eventPhases.id, arrival));
    expect(await resolveTiming(db, config, eventId)).toEqual(asBefore);

    const place = (startsAt: string) => db.update(schema.eventPhases).set({ startsAt: new Date(startsAt), spaceId: roomId })
      .where(eq(schema.eventPhases.id, arrival));
    // Before the hire it is not the doors; read as before, it is the room's earliest phase that day.
    await place("2026-09-19T07:30:00.000Z");
    expect(await resolveTiming(db, config, eventId))
      .toEqual({ eventStart: "2026-09-19T08:00:00.000Z", setupBy: "2026-09-19T07:30:00.000Z", bufferMinutes: 30 });
    await place("2026-09-19T17:00:00.000Z");
    expect(await resolveTiming(db, config, eventId)).toEqual(asBefore);
  });

  it("reads the Setup a plain click on the ribbon saved as no doors, after the booking moves whole, its end changes and its start is pulled earlier, opening the Setup", async () => {
    const { venueId, roomId, configId, userId, eventIds } = await seed();
    const [eventId] = eventIds;
    if (eventId === undefined) throw new Error("fixture");
    const config = { id: configId, spaceId: roomId, venueId };
    const actor: MutationActor = { id: userId, venueId, role: "admin", platformRole: "none" };
    await db.insert(schema.turnaroundRules).values({ venueId, spaceId: null, eventType: null, name: "House default", minutes: 90 });
    // A dinner typed as 19:00 to 23:00 (BST), and the Setup the ribbon saved from its start for its default hour.
    const dinner = await addBooking({ venueId, roomId, eventId, startsAt: "2026-09-19T18:00:00.000Z", endsAt: "2026-09-19T22:00:00.000Z" });
    const setup = await addPhase({ eventId, roomId, name: "Setup", startsAt: "2026-09-19T18:00:00.000Z", minutes: 60 });
    // As before: Setup from 17:30, guests in 19:00; never setup from 19:00 and guests in 20:00.
    expect(await resolveTiming(db, config, eventId))
      .toEqual({ eventStart: "2026-09-19T18:00:00.000Z", setupBy: "2026-09-19T16:30:00.000Z", bufferMinutes: 90 });

    // Moved whole to the next evening, the Setup goes with it and is still no one's doors.
    expect((await updateBookingCore(db, actor, dinner, { startsAt: "2026-09-20T18:00:00.000Z", endsAt: "2026-09-20T22:00:00.000Z" })).ok).toBe(true);
    expect(await resolveTiming(db, config, eventId))
      .toEqual({ eventStart: "2026-09-20T18:00:00.000Z", setupBy: "2026-09-20T16:30:00.000Z", bufferMinutes: 90 });
    // A later end moves nothing, and the booking still reads as before.
    expect((await updateBookingCore(db, actor, dinner, { endsAt: "2026-09-20T23:30:00.000Z" })).ok).toBe(true);
    expect(await resolveTiming(db, config, eventId))
      .toEqual({ eventStart: "2026-09-20T18:00:00.000Z", setupBy: "2026-09-20T16:30:00.000Z", bufferMinutes: 90 });
    // The start pulled to 17:30 for set-up: the Setup opens with the hire and keeps its end, 17:30 to 20:00, and is
    // still no one's doors; the booking reads from its new start, as before, never guests in at 20:00.
    expect((await updateBookingCore(db, actor, dinner, { startsAt: "2026-09-20T16:30:00.000Z" })).ok).toBe(true);
    const [kept] = await db.select({ startsAt: schema.eventPhases.startsAt, durationMinutes: schema.eventPhases.durationMinutes })
      .from(schema.eventPhases).where(eq(schema.eventPhases.id, setup));
    expect([kept?.startsAt?.toISOString(), kept?.durationMinutes]).toEqual(["2026-09-20T16:30:00.000Z", 150]);
    expect(await resolveTiming(db, config, eventId))
      .toEqual({ eventStart: "2026-09-20T16:30:00.000Z", setupBy: "2026-09-20T15:00:00.000Z", bufferMinutes: 90 });
  });

  it("never prints the doors an hour late: a booking typed as the doors at 18:00, its start pulled to 15:00, then a marker let go on the ribbon", async () => {
    const { venueId, roomId, configId, userId, eventIds } = await seed();
    const [eventId] = eventIds;
    if (eventId === undefined) throw new Error("fixture");
    const config = { id: configId, spaceId: roomId, venueId };
    const actor: MutationActor = { id: userId, venueId, role: "admin", platformRole: "none" };
    // Every wedding the product makes has its eight default phases, untimed and in no room, its arrival among them.
    await db.insert(schema.eventPhases).values(defaultEventPhaseRows(eventId, "wedding"));
    await db.insert(schema.turnaroundRules).values({ venueId, spaceId: null, eventType: null, name: "House default", minutes: 90 });
    // Typed as the doors: 18:00 to 23:00 (BST).
    const dinner = await addBooking({ venueId, roomId, eventId, startsAt: "2026-09-19T17:00:00.000Z", endsAt: "2026-09-19T22:00:00.000Z" });

    // The phase routes the When ribbon saves through, signed in as an admin of the venue in the API's test mode.
    const server = Fastify();
    await server.register(eventRoutes, { db, prefix: "/events" });
    await server.register(eventPhaseRoutes, { db, prefix: "/event-phases" });
    await server.ready();
    const headers = { authorization: `Bearer ${JSON.stringify({ id: userId, email: "keeper", name: "Test keeper", role: "admin", venueId, platformRole: "none" })}` };
    const makePhase = (payload: Record<string, unknown>) => server.inject({ method: "POST", url: `/events/${eventId}/phases`, headers, payload });
    const arrivalAt = (startsAt: string) => makePhase({ templateKey: "arrival", spaceId: roomId, name: "Arrival", startsAt, durationMinutes: 30 });
    const setupNow = async (id: string): Promise<[string | undefined, number | undefined]> => {
      const [row] = await db.select({ startsAt: schema.eventPhases.startsAt, durationMinutes: schema.eventPhases.durationMinutes })
        .from(schema.eventPhases).where(eq(schema.eventPhases.id, id));
      return [row?.startsAt?.toISOString(), row?.durationMinutes];
    };
    const guestsInAtTheStart = { eventStart: "2026-09-19T14:00:00.000Z", setupBy: "2026-09-19T12:30:00.000Z", bufferMinutes: 90 };
    try {
      // A plain click: the ribbon saves its own Setup, 18:00 to 19:00, then asks for an arrival at its default doors,
      // 19:00, which is refused, as the event already has one. The sheet keeps the booking's start.
      const made = await makePhase({ templateKey: null, spaceId: roomId, name: "Setup", startsAt: "2026-09-19T17:00:00.000Z", durationMinutes: 60 });
      expect(made.statusCode).toBe(201);
      const setup = (JSON.parse(made.body) as { data: { id: string } }).data.id;
      expect((await arrivalAt("2026-09-19T18:00:00.000Z")).statusCode).toBe(409);
      expect(await resolveTiming(db, config, eventId))
        .toEqual({ eventStart: "2026-09-19T17:00:00.000Z", setupBy: "2026-09-19T15:30:00.000Z", bufferMinutes: 90 });

      // The office pulls the start to 15:00 to take in the set-up: the Setup opens with the hire and still ends at 19:00,
      // an hour after the guests come, and is not their doors. The sheet says the booking's start, 15:00.
      expect((await updateBookingCore(db, actor, dinner, { startsAt: "2026-09-19T14:00:00.000Z" })).ok).toBe(true);
      expect(await setupNow(setup)).toEqual(["2026-09-19T14:00:00.000Z", 240]);
      expect(await resolveTiming(db, config, eventId)).toEqual(guestsInAtTheStart);

      // A marker let go where it stands: the Setup already runs to the Doors the ribbon draws, so only the arrival is
      // asked for, and refused again.
      expect((await arrivalAt("2026-09-19T18:00:00.000Z")).statusCode).toBe(409);
      expect(await resolveTiming(db, config, eventId)).toEqual(guestsInAtTheStart);
      // Doors moved to 19:15 and let go: the Setup is written to 19:15, and the arrival refused again. Still 15:00.
      const written = await server.inject({ method: "PATCH", url: `/event-phases/${setup}`, headers, payload: { name: "Setup", startsAt: "2026-09-19T14:00:00.000Z", durationMinutes: 255 } });
      expect(written.statusCode).toBe(200);
      expect((await arrivalAt("2026-09-19T18:15:00.000Z")).statusCode).toBe(409);
      expect(await setupNow(setup)).toEqual(["2026-09-19T14:00:00.000Z", 255]);
      expect(await resolveTiming(db, config, eventId)).toEqual(guestsInAtTheStart);
    } finally {
      await server.close();
    }
  });

  it("gives each room of an event the doors of its own room", async () => {
    const { venueId, roomId, configId, userId, eventIds } = await seed();
    const [eventId] = eventIds;
    if (eventId === undefined) throw new Error("fixture");
    const hall = { id: configId, spaceId: roomId, venueId };
    const gallery = await anotherRoomFor(venueId, userId, eventId);
    await addBooking({ venueId, roomId, eventId, startsAt: "2026-09-19T08:00:00.000Z", endsAt: "2026-09-20T01:00:00.000Z" });
    await addBooking({ venueId, roomId: gallery.roomId, eventId, startsAt: "2026-09-19T10:00:00.000Z", endsAt: "2026-09-19T22:00:00.000Z" });
    await addPhase({ eventId, roomId, name: "Arrival", templateKey: "arrival", startsAt: "2026-09-19T12:00:00.000Z", minutes: 30 });

    expect(await resolveTiming(db, hall, eventId))
      .toEqual({ eventStart: "2026-09-19T12:00:00.000Z", setupBy: "2026-09-19T08:00:00.000Z", bufferMinutes: 240 });
    // The gallery has no doors of its own yet: its booking reads as before, its Setup's end included.
    expect(await resolveTiming(db, gallery.config, eventId))
      .toEqual({ eventStart: "2026-09-19T10:00:00.000Z", setupBy: null, bufferMinutes: null });
    await addPhase({ eventId, roomId: gallery.roomId, name: "Setup", startsAt: "2026-09-19T10:00:00.000Z", minutes: 150 });
    expect(await resolveTiming(db, gallery.config, eventId))
      .toEqual({ eventStart: "2026-09-19T10:00:00.000Z", setupBy: null, bufferMinutes: null });
    // Its own doors phase, a key-less one named Arrival as the ribbon also reads, gives the gallery its doors.
    await addPhase({ eventId, roomId: gallery.roomId, name: "Arrival", startsAt: "2026-09-19T12:30:00.000Z", minutes: 30 });
    expect(await resolveTiming(db, gallery.config, eventId))
      .toEqual({ eventStart: "2026-09-19T12:30:00.000Z", setupBy: "2026-09-19T10:00:00.000Z", bufferMinutes: 150 });
  });

  it("reads the doors of the booking the sheet is for: an arrival in the event's later booking waits for that booking", async () => {
    const { venueId, roomId, configId, eventIds } = await seed();
    const [eventId] = eventIds;
    if (eventId === undefined) throw new Error("fixture");
    const config = { id: configId, spaceId: roomId, venueId };
    await db.insert(schema.turnaroundRules).values({ venueId, spaceId: null, eventType: null, name: "House default", minutes: 60 });
    // Friday afternoon and Saturday, one event in one room; the doors are Saturday's.
    const friday = await addBooking({ venueId, roomId, eventId, startsAt: "2026-09-18T13:00:00.000Z", endsAt: "2026-09-18T21:00:00.000Z" });
    await addBooking({ venueId, roomId, eventId, startsAt: "2026-09-19T08:00:00.000Z", endsAt: "2026-09-20T01:00:00.000Z" });
    await addPhase({ eventId, roomId, name: "Arrival", templateKey: "arrival", startsAt: "2026-09-19T12:00:00.000Z", minutes: 30 });
    expect(await resolveTiming(db, config, eventId, new Date("2026-09-01T09:00:00.000Z")))
      .toEqual({ eventStart: "2026-09-18T13:00:00.000Z", setupBy: "2026-09-18T12:00:00.000Z", bufferMinutes: 60 });

    await db.update(schema.bookings).set({ status: "released" }).where(eq(schema.bookings.id, friday));
    expect(await resolveTiming(db, config, eventId))
      .toEqual({ eventStart: "2026-09-19T12:00:00.000Z", setupBy: "2026-09-19T08:00:00.000Z", bufferMinutes: 240 });
  });

  it("never gives a booking the doors of another event linked to the same layout", async () => {
    const { venueId, roomId, configId, eventIds } = await seed(2);
    const [first, second] = eventIds;
    if (first === undefined || second === undefined) throw new Error("fixture");
    const config = { id: configId, spaceId: roomId, venueId };
    await db.insert(schema.turnaroundRules).values({ venueId, spaceId: null, eventType: null, name: "House default", minutes: 60 });
    await addBooking({ venueId, roomId, eventId: first, startsAt: "2026-09-19T08:00:00.000Z", endsAt: "2026-09-19T17:00:00.000Z" });
    await addBooking({ venueId, roomId, eventId: second, startsAt: "2026-09-19T18:00:00.000Z", endsAt: "2026-09-19T23:00:00.000Z" });
    // The second event's arrival, at an hour inside the first event's booking.
    await addPhase({ eventId: second, roomId, name: "Arrival", templateKey: "arrival", startsAt: "2026-09-19T12:00:00.000Z", minutes: 30 });

    expect(await resolveTiming(db, config, null, new Date("2026-09-01T09:00:00.000Z")))
      .toEqual({ eventStart: "2026-09-19T08:00:00.000Z", setupBy: "2026-09-19T07:00:00.000Z", bufferMinutes: 60 });
    expect(await resolveTiming(db, config, first))
      .toEqual({ eventStart: "2026-09-19T08:00:00.000Z", setupBy: "2026-09-19T07:00:00.000Z", bufferMinutes: 60 });
  });

  it("opens the setup window at an earlier phase of the event in the room, within the day before the hire", async () => {
    const w = await seedsWedding(true);
    await addPhase({ eventId: w.eventId, roomId: w.roomId, name: "Load in", startsAt: "2026-09-18T19:00:00.000Z", minutes: 60 });
    await addPhase({ eventId: w.eventId, roomId: w.roomId, name: "Deliveries", startsAt: "2026-09-18T07:00:00.000Z", minutes: 60 });
    expect(await resolveTiming(db, w.config, w.eventId))
      .toEqual({ eventStart: "2026-09-19T12:00:00.000Z", setupBy: "2026-09-18T19:00:00.000Z", bufferMinutes: 1020 });
  });

  it("prints the seed's wedding with the same three hours on the sheet, its day, the Day Board's line and the PDF", async () => {
    const w = await seedsWedding(true);
    const assembled = await assembleSheetDataV2(db, w.configId, "https://venviewer.test", w.eventId);
    if (assembled === null) throw new Error("the wedding's sheet must assemble");
    const sheet = assembled.payload;
    const setupFrom = "2026-09-19T08:00:00.000Z";
    const guestsIn = "2026-09-19T12:00:00.000Z";

    expect(sheetTimes(sheet)).toMatchObject({ setupFrom, readyBy: guestsIn, guestsIn });
    expect(sheetRunningOrder(sheet).map((line) => [line.title, line.at])).toEqual([["Setup starts", setupFrom], ["Room ready, guests in", guestsIn]]);
    // The Day Board's line, as the summary route sends it.
    expect(summarizeSheet(w.configId, sheet, [], { setupFrom: true })).toMatchObject({ setupFrom, readyBy: guestsIn, eventStart: guestsIn });
    // The PDF's first page, on the venue's clock.
    const page = (pdfPages(await generateSheetPdfV2(sheet))[0] ?? []).map((line) => plainSpaces(line.text)).join(" ").replace(/\s+/gu, " ");
    expect(page).toMatch(/SETUP FROM 09:00 4 h to set the room/u);
    expect(page).toMatch(/READY BY 13:00 when guests come in/u);
    expect(page).toMatch(/GUESTS IN 13:00/u);
  });

  // -------------------------------------------------------------------------
  // Which of several live bookings: the sheet's address names an event and
  // never a day, so the clock chooses (bookingForSheet, T-1045).
  // -------------------------------------------------------------------------

  it("gives each day of an event its own hours: Friday's until Friday ends, then Saturday's, then Sunday's", async () => {
    const { venueId, roomId, configId, eventIds } = await seed();
    const [eventId] = eventIds;
    if (eventId === undefined) throw new Error("fixture");
    const config = { id: configId, spaceId: roomId, venueId };
    await db.insert(schema.turnaroundRules).values({ venueId, spaceId: null, eventType: null, name: "House default", minutes: 60 });
    // Written out of their order, so the order is the query's own.
    await addBooking({ venueId, roomId, eventId, startsAt: "2026-09-19T08:00:00.000Z", endsAt: "2026-09-20T01:00:00.000Z" });
    await addBooking({ venueId, roomId, eventId, startsAt: "2026-09-20T10:00:00.000Z", endsAt: "2026-09-20T14:00:00.000Z" });
    await addBooking({ venueId, roomId, eventId, startsAt: "2026-09-18T13:00:00.000Z", endsAt: "2026-09-18T21:00:00.000Z" });
    const friday = { eventStart: "2026-09-18T13:00:00.000Z", setupBy: "2026-09-18T12:00:00.000Z", bufferMinutes: 60 };
    const saturday = { eventStart: "2026-09-19T08:00:00.000Z", setupBy: "2026-09-19T07:00:00.000Z", bufferMinutes: 60 };
    const sunday = { eventStart: "2026-09-20T10:00:00.000Z", setupBy: "2026-09-20T09:00:00.000Z", bufferMinutes: 60 };

    for (const [now, expected] of [
      ["2026-09-01T09:00:00.000Z", friday],
      ["2026-09-18T20:59:00.000Z", friday],
      ["2026-09-18T21:00:00.000Z", saturday],
      ["2026-09-20T00:30:00.000Z", saturday],
      ["2026-09-20T01:00:00.000Z", sunday],
      ["2026-10-01T09:00:00.000Z", sunday],
    ] as const) {
      expect(await resolveTiming(db, config, eventId, new Date(now)), now).toEqual(expected);
    }
  });

  it("opens a later day's set-up by that day alone: not by a phase of the visit before, nor by its clear-down", async () => {
    const { venueId, roomId, configId, eventIds } = await seed();
    const [eventId] = eventIds;
    if (eventId === undefined) throw new Error("fixture");
    const config = { id: configId, spaceId: roomId, venueId };
    await db.insert(schema.turnaroundRules).values([
      { venueId, spaceId: null, eventType: null, name: "House default", minutes: 60 },
      { venueId, spaceId: null, eventType: "wedding", name: "Wedding", minutes: 180 },
    ]);
    await addBooking({ venueId, roomId, eventId, startsAt: "2026-09-18T13:00:00.000Z", endsAt: "2026-09-18T21:00:00.000Z", eventType: "wedding" });
    await addBooking({ venueId, roomId, eventId, startsAt: "2026-09-19T08:00:00.000Z", endsAt: "2026-09-20T01:00:00.000Z", eventType: "ceilidh" });
    await addPhase({ eventId, roomId, name: "Dinner", templateKey: "dinner", startsAt: "2026-09-18T13:30:00.000Z", minutes: 90 });
    await addPhase({ eventId, roomId, name: "Clear-down", templateKey: "breakdown", startsAt: "2026-09-18T21:00:00.000Z", minutes: 45 });
    const friday = new Date("2026-09-18T20:00:00.000Z");
    const saturday = new Date("2026-09-18T21:00:00.000Z");

    expect(await resolveTiming(db, config, eventId, friday))
      .toEqual({ eventStart: "2026-09-18T13:00:00.000Z", setupBy: "2026-09-18T10:00:00.000Z", bufferMinutes: 180 });
    // By the house's hour before a ceilidh: Friday's guests had the room at 13:30, and at 21:00 it was being cleared.
    expect(await resolveTiming(db, config, eventId, saturday))
      .toEqual({ eventStart: "2026-09-19T08:00:00.000Z", setupBy: "2026-09-19T07:00:00.000Z", bufferMinutes: 60 });

    // With doors of its own, Saturday's set-up opens with Saturday's hire.
    await addPhase({ eventId, roomId, name: "Arrival", templateKey: "arrival", startsAt: "2026-09-19T12:00:00.000Z", minutes: 30 });
    expect(await resolveTiming(db, config, eventId, saturday))
      .toEqual({ eventStart: "2026-09-19T12:00:00.000Z", setupBy: "2026-09-19T08:00:00.000Z", bufferMinutes: 240 });

    // A set-up planned for the night between the two is Saturday's.
    await addPhase({ eventId, roomId, name: "Setup", startsAt: "2026-09-18T21:45:00.000Z", minutes: 120 });
    expect(await resolveTiming(db, config, eventId, saturday))
      .toEqual({ eventStart: "2026-09-19T12:00:00.000Z", setupBy: "2026-09-18T21:45:00.000Z", bufferMinutes: 855 });
  });

  it("reads a layout two events share for the one still to come, and for the one that is named", async () => {
    const { venueId, roomId, configId, eventIds } = await seed(2);
    const [first, second] = eventIds;
    if (first === undefined || second === undefined) throw new Error("fixture");
    const config = { id: configId, spaceId: roomId, venueId };
    await addBooking({ venueId, roomId, eventId: first, startsAt: "2026-09-19T08:00:00.000Z", endsAt: "2026-09-19T12:00:00.000Z" });
    await addBooking({ venueId, roomId, eventId: second, startsAt: "2026-10-03T16:00:00.000Z", endsAt: "2026-10-03T20:00:00.000Z" });
    const now = new Date("2026-09-25T09:00:00.000Z");

    expect((await resolveTiming(db, config, null, now))?.eventStart).toBe("2026-10-03T16:00:00.000Z");
    // The event that is named gives its own hours, though it is over.
    expect((await resolveTiming(db, config, first, now))?.eventStart).toBe("2026-09-19T08:00:00.000Z");
  });

  it("goes by the clock when the sheet itself is opened", async () => {
    const { venueId, roomId, configId, eventIds } = await seed();
    const [eventId] = eventIds;
    if (eventId === undefined) throw new Error("fixture");
    const hoursFromNow = (hours: number): string => new Date(Date.now() + hours * 60 * 60_000).toISOString();
    const later = hoursFromNow(3);
    await addBooking({ venueId, roomId, eventId, startsAt: hoursFromNow(-5), endsAt: hoursFromNow(-1) });
    await addBooking({ venueId, roomId, eventId, startsAt: later, endsAt: hoursFromNow(7) });

    const sheet = await assembleSheetDataV2(db, configId, "https://venviewer.test", eventId);
    expect(sheet?.payload.timing?.eventStart).toBe(later);
  });

  it("dresses each piece by its own catalogue entry when two share a name", async () => {
    const { configId } = await seed();
    const name = `DEMO ONLY round table ${randomUUID()}`;
    const oldRound = randomUUID(); const newRound = randomUUID();
    const table = { name, category: "table", widthM: "1.8", depthM: "1.8", heightM: ".75" };
    await db.insert(schema.assetDefinitions).values([{ id: oldRound, ...table }, { id: newRound, ...table }]);
    const cloth = { category: "decor", quantityPerParent: 1, phase: "dress" };
    await db.insert(schema.assetAccessories).values([
      { parentAssetId: oldRound, name: "DEMO ONLY ivory cloth", ...cloth },
      { parentAssetId: newRound, name: "DEMO ONLY black cloth", ...cloth },
    ]);
    await db.insert(schema.placedObjects).values([oldRound, oldRound, newRound].map((assetDefinitionId, index) => ({
      configurationId: configId, assetDefinitionId, positionX: String(index * 2 - 2), positionY: "0", positionZ: "1", coordinateWriteToken: randomUUID(),
    })));

    const sheet = await assembleSheetDataV2(db, configId, "https://venviewer.test");
    if (sheet === null) throw new Error("the sheet must assemble");
    const dressing = new Map<string, number>();
    for (const row of sheet.payload.phases.flatMap((phase) => phase.zones.flatMap((zone) => zone.rows))) {
      if (row.isAccessory) dressing.set(row.name, (dressing.get(row.name) ?? 0) + row.qty);
    }
    expect(Object.fromEntries(dressing)).toEqual({ "DEMO ONLY ivory cloth": 2, "DEMO ONLY black cloth": 1 });
  });
});
