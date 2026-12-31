import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Pool as PgPool } from "pg";
import { drizzle as nodeDrizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { and, eq } from "drizzle-orm";
import Fastify, { type FastifyInstance, type LightMyRequestResponse } from "fastify";
import type { HallkeeperSheetV2 } from "@omnitwin/types";
import { createDbConnection, type Database, type DatabaseConnection } from "../db/client.js";
import * as schema from "../db/schema.js";
import { eventMissionRoutes } from "../routes/event-mission-control.js";
import { startEventMission } from "../services/event-mission-control.js";
import { OpsHandoffEventBindingRequiredError, compileOpsHandoffPackFromConfiguration } from "../services/ops-compiler.js";
import { getEventDayOpsBoard } from "../services/event-day-ops.js";
import { createSnapshot, approveSnapshot } from "../services/sheet-snapshot.js";
import { assembleSheetDataV2 } from "../services/hallkeeper-sheet-v2-data.js";

// Never reads DATABASE_URL/.env. Opt in with a separately provisioned, disposable
// loopback database; the suite migrates it and queries it through the API's own
// client (db/client.ts), which reaches a loopback URL over plain TCP.
const explicitUrl = process.env["VENVIEWER_OPS_TEST_DATABASE_URL"];
function assertTestTarget(raw: string): void {
  const url = new URL(raw);
  if (url.protocol !== "postgresql:" || url.hostname !== "127.0.0.1"
    || url.pathname !== "/venviewer_ops_phase_test" || url.search !== "" || url.hash !== "") {
    throw new Error("Ops regressions require the explicit loopback venviewer_ops_phase_test database");
  }
}

describe("Ops PostgreSQL target guard", () => {
  it.each([
    "postgresql://user@production.example/venviewer_ops_phase_test",
    "postgresql://postgres@127.0.0.1/production",
    "postgresql://postgres@127.0.0.1/venviewer_ops_phase_test?host=production.example",
  ])("rejects an unsafe target: %s", (url) => { expect(() => { assertTestTarget(url); }).toThrow(); });
});

describe.skipIf(explicitUrl === undefined)("persisted event phases in Ops", () => {
  let connection: DatabaseConnection | undefined;
  let migrationPool: PgPool;
  let db: Database;
  let missions: FastifyInstance | undefined;
  beforeAll(async () => {
    if (explicitUrl === undefined) throw new Error("Explicit test URL required");
    assertTestTarget(explicitUrl);
    migrationPool = new PgPool({ connectionString: explicitUrl });
    const target = await migrationPool.query<{ database: string; host: string | null }>(
      "SELECT current_database() AS database, host(inet_server_addr()) AS host",
    );
    expect(target.rows[0]?.database).toBe("venviewer_ops_phase_test");
    // The guard above admitted only the loopback URL. A Docker port forward
    // (CI's service container) keeps that endpoint, but PostgreSQL reports its
    // container address rather than 127.0.0.1, as db-client-local.test.ts notes.
    expect(target.rows[0]?.host).toBeTypeOf("string");
    await migrate(nodeDrizzle(migrationPool), { migrationsFolder: resolve(import.meta.dirname, "../../drizzle") });
    // The production client, on its loopback branch: the same drizzle queries
    // the API sends. The Neon WebSocket bridge this suite once needed (54331)
    // stopped being the API's local path when db/client.ts gained that branch.
    connection = createDbConnection(explicitUrl);
    db = connection.db;
    missions = Fastify();
    await missions.register(eventMissionRoutes, { db, prefix: "/event-missions" });
    await missions.ready();
  }, 120000);
  afterAll(async () => { await missions?.close(); await connection?.close(); await migrationPool?.end(); });

  /** A live mission on an approved plan, neither of its two phases begun, and the sign-in of the person running it. */
  async function liveMission() {
    const venueId = randomUUID(); const roomId = randomUUID(); const userId = randomUUID();
    const configId = randomUUID(); const eventId = randomUUID(); const variantId = randomUUID();
    const now = new Date("2026-09-07T15:00:00.000Z");
    const email = `${userId}@demo.invalid`;
    await db.insert(schema.venues).values({ id: venueId, name: "DEMO ONLY mission venue", slug: venueId, address: "Local test" });
    await db.insert(schema.spaces).values({ id: roomId, venueId, name: "Mission room", slug: "mission-room", widthM: "10", lengthM: "10", heightM: "3", floorPlanOutline: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }] });
    await db.insert(schema.users).values({ id: userId, venueId, email, name: "Mission lead", role: "admin" });
    await db.insert(schema.configurations).values({ id: configId, venueId, spaceId: roomId, userId, name: "DEMO ONLY mission plan", layoutStyle: "custom", slug: "mission-plan", reviewStatus: "approved", approvedAt: now, approvedBy: userId });
    await db.insert(schema.events).values({ id: eventId, venueId, createdBy: userId, name: "DEMO ONLY mission event", startsAt: now });
    await db.insert(schema.eventPhases).values([
      { eventId, spaceId: roomId, name: "Arrival", templateKey: "arrival", sortOrder: 0, startsAt: now, durationMinutes: 60 },
      { eventId, spaceId: roomId, name: "Dinner", templateKey: "dinner", sortOrder: 1, startsAt: new Date("2026-09-07T16:00:00.000Z"), durationMinutes: 60 },
    ]);
    await db.insert(schema.layoutVariants).values({ id: variantId, eventId, configurationId: configId, name: "Local binding" });
    await db.insert(schema.eventConfigurationLinks).values({ eventId, configurationId: configId, layoutVariantId: variantId, linkType: "variant_configuration" });
    const payload: HallkeeperSheetV2 = {
      config: { id: configId, name: "DEMO ONLY mission plan", guestCount: 0, layoutStyle: "custom" },
      venue: { name: "DEMO ONLY mission venue", address: "Local test", logoUrl: null, timezone: "Europe/London" },
      space: { name: "Mission room", widthM: 10, lengthM: 10, heightM: 3 },
      timing: null, instructions: null, phases: [], totals: { entries: [], totalRows: 0, totalItems: 0 },
      diagramUrl: null, webViewUrl: "https://example.invalid/mission-test", generatedAt: now.toISOString(),
      approval: { version: 1, approvedAt: now.toISOString(), approverName: "Mission lead" },
    };
    await db.insert(schema.configurationSheetSnapshots).values({ configurationId: configId, version: 1, payload, sourceHash: "c".repeat(64), createdBy: userId, approvedBy: userId, approvedAt: now });
    const { bundle } = await compileOpsHandoffPackFromConfiguration(db, { configId, eventId, actorUserId: userId, clientNotes: null });
    const board = await startEventMission(db, eventId, { handoffPackId: bundle.pack.id, idempotencyKey: `start-${randomUUID()}` }, { userId, role: "staff", label: email });
    const authorization = `Bearer ${JSON.stringify({ id: userId, email, name: "Mission lead", role: "admin", platformRole: "none", venueId })}`;
    return { missionId: board.mission.id, phaseIds: board.phases.map((phase) => phase.id), userId, authorization };
  }

  type LiveMission = Awaited<ReturnType<typeof liveMission>>;

  /** One command to the mission, sent now: Fastify's inject begins only once something waits for its answer. */
  function send(mission: LiveMission, method: "POST" | "PATCH", path: string, payload: object): Promise<LightMyRequestResponse> {
    if (missions === undefined) throw new Error("The mission routes are not ready");
    return missions.inject({ method, url: `/event-missions/${mission.missionId}/${path}`, headers: { authorization: mission.authorization }, payload })
      .then((response) => response);
  }

  /**
   * Sends two commands that are certain to meet: the rows they need are held in
   * a transaction of the test's own, which ends only once both are seen waiting.
   */
  async function sendTogether(rowsToHold: string, missionId: string, sendBoth: () => Promise<LightMyRequestResponse>[]): Promise<LightMyRequestResponse[]> {
    const holder = await migrationPool.connect();
    let answers: Promise<LightMyRequestResponse>[] = [];
    try {
      await holder.query("BEGIN");
      await holder.query(`${rowsToHold} FOR UPDATE`, [missionId]);
      answers = sendBoth();
      await expect.poll(async () => {
        const result = await migrationPool.query<{ waiting: number }>(
          "SELECT count(*)::int AS waiting FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'",
        );
        return result.rows[0]?.waiting;
      }, { timeout: 5000 }).toBe(2);
    } finally {
      await holder.query("ROLLBACK");
      holder.release();
    }
    return Promise.all(answers);
  }

  function statusesOf(answers: readonly LightMyRequestResponse[]): number[] {
    return answers.map((answer) => answer.statusCode).sort((a, b) => a - b);
  }

  const MISSION_CONFLICT = { error: "Mission command conflicts with current state", code: "MISSION_CONFLICT" };

  it("one person acknowledging one event on two devices at once: one is recorded and the other is told it conflicts", async () => {
    const mission = await liveMission();
    const reported = await send(mission, "POST", "incidents", {
      severity: "urgent", title: "Fire door wedged open", detail: "The east door is held open by a trolley.", idempotencyKey: `incident-${randomUUID()}`,
    });
    expect(reported.statusCode, reported.body).toBe(201);
    const eventId = reported.json<{ data: { id: string } }>().data.id;

    const answers = await sendTogether("SELECT id FROM event_missions WHERE id = $1", mission.missionId, () => ["phone", "tablet"].map(
      (device) => send(mission, "POST", "acknowledgements", { eventId, idempotencyKey: `${device}-${randomUUID()}` }),
    ));

    expect(statusesOf(answers)).toEqual([201, 409]);
    expect(answers.find((answer) => answer.statusCode === 409)?.json()).toEqual(MISSION_CONFLICT);
    const recorded = await db.select().from(schema.eventMissionAcknowledgements)
      .where(eq(schema.eventMissionAcknowledgements.acknowledgedEventId, eventId));
    expect(recorded).toHaveLength(1);
  });

  it("an incident goes to someone of the venue, and to nobody who works elsewhere or is not there", async () => {
    const mission = await liveMission(), elsewhere = await liveMission();
    const reported = await send(mission, "POST", "incidents", {
      severity: "attention", title: "A chair is broken", detail: "By the east door.", idempotencyKey: `incident-${randomUUID()}`,
    });
    expect(reported.statusCode, reported.body).toBe(201);
    const incidents = () => db.select().from(schema.eventMissionIncidents).where(eq(schema.eventMissionIncidents.missionId, mission.missionId));
    const [incident] = await incidents();
    if (incident === undefined) throw new Error("The incident was not stored");
    const giveTo = (assignedTo: string) => send(mission, "PATCH", `incidents/${incident.id}`,
      { assignedTo, expectedRevision: 1, idempotencyKey: `give-${randomUUID()}` });

    for (const whom of [randomUUID(), elsewhere.userId]) {
      const answer = await giveTo(whom);
      expect({ status: answer.statusCode, body: answer.json<object>() })
        .toEqual({ status: 400, body: { error: "Choose someone who works at this venue.", code: "ASSIGNEE_VENUE_MISMATCH" } });
    }
    expect(await incidents()).toEqual([incident]);
    expect((await giveTo(mission.userId)).statusCode).toBe(200);
    expect(await incidents()).toMatchObject([{ assignedTo: mission.userId, revision: 2 }]);
  });

  it("two phases set live at once: one goes live and the other is told it conflicts", async () => {
    const mission = await liveMission();
    expect(mission.phaseIds).toHaveLength(2);

    const answers = await sendTogether("SELECT id FROM event_mission_phases WHERE mission_id = $1", mission.missionId, () => mission.phaseIds.map(
      (phaseId) => send(mission, "PATCH", `phases/${phaseId}`, { status: "active", expectedRevision: 1, idempotencyKey: `phase-${randomUUID()}` }),
    ));

    expect(statusesOf(answers)).toEqual([200, 409]);
    expect(answers.find((answer) => answer.statusCode === 409)?.json()).toEqual(MISSION_CONFLICT);
    const live = await db.select().from(schema.eventMissionPhases)
      .where(and(eq(schema.eventMissionPhases.missionId, mission.missionId), eq(schema.eventMissionPhases.status, "active")));
    expect(live).toHaveLength(1);
  });

  it.each([true, false])("compiles and reopens a real phase with room assigned=%s", async (assigned) => {
    const venueId = randomUUID(); const roomId = randomUUID(); const userId = randomUUID();
    const configId = randomUUID(); const eventId = randomUUID(); const phaseId = randomUUID();
    const snapshotId = randomUUID(); const variantId = randomUUID();
    const now = new Date("2026-09-07T15:00:00.000Z");
    await db.insert(schema.venues).values({ id: venueId, name: "DEMO ONLY venue", slug: venueId, address: "Local test" });
    await db.insert(schema.spaces).values({ id: roomId, venueId, name: "Test room", slug: "test-room", widthM: "10", lengthM: "10", heightM: "3", floorPlanOutline: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }] });
    await db.insert(schema.users).values({ id: userId, venueId, email: `${userId}@demo.invalid`, name: "Test reviewer", role: "admin" });
    // Approval stamps the plan and its sheet together (sheet-snapshot.ts), and
    // an approved sheet is served only while the two agree.
    await db.insert(schema.configurations).values({ id: configId, venueId, spaceId: roomId, userId, name: "DEMO ONLY plan", layoutStyle: "custom", slug: "test-plan", reviewStatus: "approved", approvedAt: now, approvedBy: userId });
    const [event] = await db.insert(schema.events).values({ id: eventId, venueId, createdBy: userId, name: "DEMO ONLY event", startsAt: now }).returning();
    if (event === undefined) throw new Error("Event fixture was not persisted");
    await db.insert(schema.eventPhases).values({ id: phaseId, eventId, spaceId: assigned ? roomId : null, name: "Dinner", templateKey: "dinner", sortOrder: 0, startsAt: now, durationMinutes: 60 });
    await db.insert(schema.layoutVariants).values({ id: variantId, eventId, configurationId: configId, name: "Local binding" });
    await db.insert(schema.eventConfigurationLinks).values({ eventId, configurationId: configId, layoutVariantId: variantId, linkType: "variant_configuration" });
    const payload: HallkeeperSheetV2 = {
      config: { id: configId, name: "DEMO ONLY plan", guestCount: 0, layoutStyle: "custom" },
      venue: { name: "DEMO ONLY venue", address: "Local test", logoUrl: null, timezone: "Europe/London" },
      space: { name: "Test room", widthM: 10, lengthM: 10, heightM: 3 },
      timing: null, instructions: null, phases: [], totals: { entries: [], totalRows: 0, totalItems: 0 },
      diagramUrl: null, webViewUrl: "https://example.invalid/local-test", generatedAt: now.toISOString(),
      approval: { version: 1, approvedAt: now.toISOString(), approverName: "Test reviewer" },
    };
    await db.insert(schema.configurationSheetSnapshots).values({ id: snapshotId, configurationId: configId, version: 1, payload, sourceHash: "a".repeat(64), createdBy: userId, approvedBy: userId, approvedAt: now });
    const legacySheet = await assembleSheetDataV2(db, configId, "http://localhost:3009");
    expect(legacySheet?.payload.floorPlan).toBeUndefined();
    // Exercise both independent DB serializers, not an already-parsed graph fixture.
    const before = await getEventDayOpsBoard(db, event);
    expect(before.phases).toMatchObject([{ id: phaseId, spaceId: assigned ? roomId : null }]);
    const { bundle: pack } = await compileOpsHandoffPackFromConfiguration(db, { configId, eventId, actorUserId: userId, clientNotes: "DEMO ONLY" });
    const stored = await db.select().from(schema.handoffPacks).where(eq(schema.handoffPacks.id, pack.pack.id));
    expect(stored).toMatchObject([{ eventId, configId, snapshotId }]);
    const reopened = await getEventDayOpsBoard(db, event);
    expect(reopened.sourceStatus).toBe("ready");
    expect(reopened.handoffPack?.pack.id).toBe(pack.pack.id);
    expect(reopened.phases).toMatchObject([{ id: phaseId, spaceId: assigned ? roomId : null }]);
  });

  // The planner corridor end to end at the boundary that owns the guarantee.
  // The Event Day board's only question is whether a handoff_packs row carries
  // the event id; the compiler will not write one without an
  // event_configuration_links row, which is what the corridor now records. Both
  // halves are asserted here against real PostgreSQL, because a mocked database
  // cannot show either refusal or the board flipping.
  it("refuses an unlinked event, then reaches a ready board once the corridor records the link", async () => {
    const venueId = randomUUID(); const roomId = randomUUID(); const userId = randomUUID();
    const configId = randomUUID(); const eventId = randomUUID(); const snapshotId = randomUUID();
    const now = new Date("2026-09-16T09:00:00.000Z");
    await db.insert(schema.venues).values({ id: venueId, name: "DEMO ONLY corridor venue", slug: venueId, address: "Local test" });
    await db.insert(schema.spaces).values({ id: roomId, venueId, name: "Corridor room", slug: "corridor-room", widthM: "10", lengthM: "10", heightM: "3", floorPlanOutline: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }] });
    await db.insert(schema.users).values({ id: userId, venueId, email: `${userId}@demo.invalid`, name: "Corridor reviewer", role: "staff" });
    await db.insert(schema.configurations).values({ id: configId, venueId, spaceId: roomId, userId, name: "DEMO ONLY corridor plan", layoutStyle: "custom", slug: "corridor-plan", reviewStatus: "approved" });
    const [event] = await db.insert(schema.events).values({ id: eventId, venueId, createdBy: userId, name: "DEMO ONLY corridor event", startsAt: now }).returning();
    if (event === undefined) throw new Error("Event fixture was not persisted");
    await db.insert(schema.eventPhases).values({ eventId, spaceId: roomId, name: "Dinner", templateKey: "dinner", sortOrder: 0, startsAt: now, durationMinutes: 60 });
    const payload: HallkeeperSheetV2 = {
      config: { id: configId, name: "DEMO ONLY corridor plan", guestCount: 0, layoutStyle: "custom" },
      venue: { name: "DEMO ONLY corridor venue", address: "Local test", logoUrl: null, timezone: "Europe/London" },
      space: { name: "Corridor room", widthM: 10, lengthM: 10, heightM: 3 },
      timing: null, instructions: null, phases: [], totals: { entries: [], totalRows: 0, totalItems: 0 },
      diagramUrl: null, webViewUrl: "https://example.invalid/corridor-test", generatedAt: now.toISOString(),
      approval: { version: 1, approvedAt: now.toISOString(), approverName: "Corridor reviewer" },
    };
    await db.insert(schema.configurationSheetSnapshots).values({ id: snapshotId, configurationId: configId, version: 1, payload, sourceHash: "b".repeat(64), createdBy: userId, approvedBy: userId, approvedAt: now });

    // Before the corridor: the board is empty and the compiler refuses the event.
    const withoutOne = await getEventDayOpsBoard(db, event);
    expect(withoutOne.sourceStatus).toBe("missing_handoff");
    // Said on the event's page, under "What changed".
    expect(withoutOne.changesSinceLastHandoff.summary).toBe("No handoff is linked to this event yet.");
    await expect(compileOpsHandoffPackFromConfiguration(db, { configId, eventId, actorUserId: userId, clientNotes: null }))
      .rejects.toBeInstanceOf(OpsHandoffEventBindingRequiredError);

    // The corridor's own write, twice, exactly as an event link opened twice
    // would issue it. The unique constraint is the idempotency, so the second
    // is a no-op rather than a duplicate row.
    for (let attempt = 0; attempt < 2; attempt += 1) {
      await db.insert(schema.eventConfigurationLinks)
        .values({ eventId, configurationId: configId, linkType: "source_configuration" })
        .onConflictDoNothing({
          target: [
            schema.eventConfigurationLinks.eventId,
            schema.eventConfigurationLinks.configurationId,
            schema.eventConfigurationLinks.linkType,
          ],
        });
    }
    const links = await db.select().from(schema.eventConfigurationLinks).where(eq(schema.eventConfigurationLinks.eventId, eventId));
    expect(links).toHaveLength(1);

    const { bundle: pack } = await compileOpsHandoffPackFromConfiguration(db, { configId, eventId, actorUserId: userId, clientNotes: null });
    const stored = await db.select().from(schema.handoffPacks).where(eq(schema.handoffPacks.id, pack.pack.id));
    expect(stored).toMatchObject([{ eventId, configId }]);
    const board = await getEventDayOpsBoard(db, event);
    expect(board.sourceStatus).toBe("ready");
    expect(board.handoffPack?.pack.id).toBe(pack.pack.id);
  });

  it("persists every footprint, versions geometry changes, and serves frozen geometry after approval", async () => {
    const venueId = randomUUID(); const roomId = randomUUID(); const userId = randomUUID(); const configId = randomUUID();
    const tableAssetId = randomUUID(); const chairAssetId = randomUUID(); const tableId = randomUUID(); const chairId = randomUUID(); const looseChairId = randomUUID();
    const outline = [{ x: -5, y: -3 }, { x: 5, y: -3 }, { x: 4, y: 3 }, { x: -5, y: 3 }];
    await db.insert(schema.venues).values({ id: venueId, name: "DEMO ONLY snapshot venue", slug: venueId, address: "Local test" });
    await db.insert(schema.spaces).values({ id: roomId, venueId, name: "Measured room", slug: "room", widthM: "10", lengthM: "6", heightM: "3", floorPlanOutline: outline });
    await db.insert(schema.users).values({ id: userId, venueId, email: `${userId}@demo.invalid`, name: "Local reviewer", role: "admin" });
    await db.insert(schema.configurations).values({ id: configId, venueId, spaceId: roomId, userId, name: "DEMO ONLY frozen plan", layoutStyle: "custom", slug: "plan" });
    await db.insert(schema.assetDefinitions).values([
      { id: tableAssetId, name: "Measured table", category: "table", widthM: "1.8", depthM: "1.8", heightM: "0.76", collisionType: "cylinder" },
      { id: chairAssetId, name: "Measured chair", category: "chair", widthM: "0.45", depthM: "0.45", heightM: "0.9", collisionType: "box" },
    ]);
    await db.insert(schema.placedObjects).values([
      { id: tableId, configurationId: configId, assetDefinitionId: tableAssetId, positionX: "1", positionY: "0", positionZ: "2", metadata: { groupId: tableId } },
      { id: chairId, configurationId: configId, assetDefinitionId: chairAssetId, positionX: "1", positionY: "0", positionZ: "0.8", rotationY: "1.57080", metadata: { groupId: tableId } },
      { id: looseChairId, configurationId: configId, assetDefinitionId: chairAssetId, positionX: "-2", positionY: "0", positionZ: "-1", scale: "1.2" },
    ].map((object) => ({ ...object, coordinateSpace: "real_m_v1" as const, coordinateWriteToken: randomUUID() })));
    const input = { configId, createdBy: userId, baseUrl: "http://localhost:3009" };
    const first = await createSnapshot(db, input);
    expect(first.snapshot.payload.floorPlan?.outline).toEqual(outline.map((point) => ({ x: point.x, z: point.y })));
    expect(first.snapshot.payload.floorPlan?.objects).toHaveLength(3);
    expect(first.snapshot.payload.floorPlan?.objects.find((object) => object.objectId === chairId)).toMatchObject({ x: 1, z: 0.8, rotationY: 1.5708, widthM: 0.45, scale: 1 });
    expect((await createSnapshot(db, input)).created).toBe(false);
    await db.update(schema.assetDefinitions).set({ widthM: "0.5" }).where(eq(schema.assetDefinitions.id, chairAssetId));
    const second = await createSnapshot(db, input);
    expect(second.snapshot.version).toBe(2);
    expect(second.snapshot.sourceHash).not.toBe(first.snapshot.sourceHash);
    await db.update(schema.placedObjects).set({ scale: "1.5", coordinateWriteToken: randomUUID() }).where(eq(schema.placedObjects.id, looseChairId));
    const third = await createSnapshot(db, input);
    expect(third.snapshot.version).toBe(3);
    await approveSnapshot(db, third.snapshot.id, userId);
    // Simulate post-approval live drift at the owning DB boundary; it must not leak.
    await db.update(schema.spaces).set({ floorPlanOutline: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }] }).where(eq(schema.spaces.id, roomId));
    await db.update(schema.assetDefinitions).set({ widthM: "9" }).where(eq(schema.assetDefinitions.id, chairAssetId));
    await db.update(schema.placedObjects).set({ positionX: "50", coordinateWriteToken: randomUUID() }).where(eq(schema.placedObjects.id, chairId));
    const reopened = await assembleSheetDataV2(db, configId, "http://localhost:3009");
    expect(reopened?.payload.floorPlan).toEqual(third.snapshot.payload.floorPlan);
    const [persisted] = await db.select().from(schema.configurationSheetSnapshots).where(eq(schema.configurationSheetSnapshots.id, third.snapshot.id));
    expect((persisted?.payload as HallkeeperSheetV2).floorPlan).toEqual(third.snapshot.payload.floorPlan);
  });
});
