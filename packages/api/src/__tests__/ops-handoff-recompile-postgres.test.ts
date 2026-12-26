import Fastify, { type FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { and, eq, ne } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { BOARD_EVERY_ROOM, BOARD_ROOMS_HEADER, EventDayOpsBoardSchema, STAFF_WORDS_HEADER, safePlanningLanguage, type EventDayOpsBoard } from "@omnitwin/types";
import type { Database } from "../db/client.js";
import * as schema from "../db/schema.js";
import { opsHandoffRoutes } from "../routes/ops-handoff.js";
import { eventRoutes } from "../routes/events.js";
import { eventDayEventRoutes, eventDayOpsTaskRoutes } from "../routes/event-day-ops.js";
import { getOpsHandoffPackBundle } from "../services/ops-compiler.js";
import { proposalEventContext } from "../services/proposal-event.js";
import { getEventDayOpsBoard, loadEventForOpsBoard, updateOpsTaskStatus } from "../services/event-day-ops.js";
import { approveSnapshot, createSnapshot } from "../services/sheet-snapshot.js";
import { latestEventHandoff, planChangedAfter } from "../services/supplier-passes.js";

// ---------------------------------------------------------------------------
// Compiling an event's handoff pack again (T-695 audit api-eventday-sheet-2).
//
// The Event Day board reads the event's newest pack and its tasks; a supplier
// pass says "plan changed" when a pack newer than the one it was made from
// exists. A second compile of the same approved plan for the same event made
// a new pack every time: every task the floor had marked done read "To do"
// again, and every supplier was told the plan had changed when it had not.
// Two compiles at once could also collide on the pack's version number.
//
// Proved through the real route and services on the migrated disposable
// platform database, because the guarantee is a row lock and what PostgreSQL
// keeps. Opt-in only; never reads DATABASE_URL or .env.
// ---------------------------------------------------------------------------

const target = process.env["VENVIEWER_PLATFORM_TEST_DATABASE_URL"];
if (target !== undefined) {
  const url = new URL(target);
  if (url.protocol !== "postgresql:" || url.hostname !== "127.0.0.1" || url.port !== "55477"
    || url.pathname !== "/venviewer_platform_test" || url.search || url.hash) {
    throw new Error("Handoff recompile tests require the explicitly owned disposable platform database");
  }
}

const OUTLINE = [{ x: -6, y: -4 }, { x: 6, y: -4 }, { x: 6, y: 4 }, { x: -6, y: 4 }];

interface PackBody { readonly data: { readonly pack: { readonly id: string; readonly compiledAt: string }; readonly roomFlipPlans: readonly unknown[] } }

describe.skipIf(target === undefined)("compiling an event's handoff pack again, on disposable PostgreSQL", () => {
  let pool: Pool;
  let observer: Pool;
  let db: Database;
  let server: FastifyInstance;
  const applicationName = `ops-recompile-${randomUUID()}`;
  /** What the route logs at warn and above, one JSON line each. */
  const logLines: string[] = [];

  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit target required");
    pool = new Pool({ connectionString: target, application_name: applicationName, max: 6 });
    observer = new Pool({ connectionString: target, application_name: `${applicationName}-observer`, max: 1 });
    expect((await observer.query<{ database: string }>("SELECT current_database() AS database")).rows[0]?.database)
      .toBe("venviewer_platform_test");
    db = drizzle(pool, { schema });
    server = Fastify({ logger: { level: "warn", stream: { write: (line: string) => { logLines.push(line); } } } });
    await server.register(opsHandoffRoutes, { db, prefix: "/ops" });
    await server.register(eventRoutes, { db, prefix: "/events" });
    await server.register(eventDayEventRoutes, { db, prefix: "/events" });
    await server.register(eventDayOpsTaskRoutes, { db, prefix: "/ops-tasks" });
    await server.ready();
  }, 120000);
  afterAll(async () => { await server?.close(); await pool?.end(); await observer?.end(); });

  /** Catering, access and special notes, as the planner stores them on a layout. */
  const INSTRUCTIONS = {
    specialInstructions: "TEST ONLY keep the top table clear.", dayOfContact: null, phaseDeadlines: [],
    accessNotes: "TEST ONLY deliveries by the service entrance.", accessibility: null,
    dietary: { vegetarian: 4, vegan: 2, glutenFree: 1, nutFree: 1, halal: 0, kosher: 0, otherAllergies: "TEST ONLY nut allergy at table 1." },
    doorSchedule: null,
  };

  /** One approved layout in the room, a round table with two chairs, linked to the event. */
  async function layout(input: { venueId: string; roomId: string; userId: string; eventId: string; headers: { authorization: string }; notes?: boolean }) {
    const configId = randomUUID(); const tableAssetId = randomUUID(); const chairAssetId = randomUUID(); const tableId = randomUUID();
    await db.insert(schema.configurations).values({ id: configId, venueId: input.venueId, spaceId: input.roomId, userId: input.userId,
      name: "TEST ONLY dinner", layoutStyle: "custom", slug: `dinner-${configId}`, ...(input.notes === true ? { metadata: { instructions: INSTRUCTIONS } } : {}) });
    await db.insert(schema.assetDefinitions).values([
      { id: tableAssetId, name: "TEST ONLY round table", category: "table", widthM: "1.8", depthM: "1.8", heightM: "0.76", collisionType: "cylinder" },
      { id: chairAssetId, name: "TEST ONLY chair", category: "chair", widthM: "0.45", depthM: "0.45", heightM: "0.9", collisionType: "box" },
    ]);
    await db.insert(schema.placedObjects).values([
      { id: tableId, configurationId: configId, assetDefinitionId: tableAssetId, positionX: "1", positionY: "0", positionZ: "1", metadata: { groupId: tableId } },
      { configurationId: configId, assetDefinitionId: chairAssetId, positionX: "1", positionY: "0", positionZ: "0", metadata: { groupId: tableId } },
      { configurationId: configId, assetDefinitionId: chairAssetId, positionX: "1", positionY: "0", positionZ: "2", metadata: { groupId: tableId } },
    ].map((object) => ({ ...object, coordinateSpace: "real_m_v1" as const, coordinateWriteToken: randomUUID() })));
    await db.insert(schema.eventConfigurationLinks).values({ eventId: input.eventId, configurationId: configId, linkType: "source_configuration" });
    const created = await createSnapshot(db, { configId, createdBy: input.userId, baseUrl: "http://localhost:3009" });
    await approveSnapshot(db, created.snapshot.id, input.userId);
    const compile = () => server.inject({ method: "POST", url: `/ops/handoff-packs/from-configuration/${configId}`, headers: input.headers, payload: { eventId: input.eventId } });
    return { configId, tableId, compile };
  }

  /** A venue's event with one approved layout; with `roomFlip`, a running order that turns the room round. */
  async function fixture(options: { notes?: boolean; roomFlip?: boolean; roomName?: string } = {}) {
    const venueId = randomUUID(); const roomId = randomUUID(); const userId = randomUUID(); const eventId = randomUUID();
    await db.insert(schema.venues).values({ id: venueId, name: "TEST ONLY recompile venue", slug: `recompile-${venueId}`, address: "Disposable fixture" });
    await db.insert(schema.spaces).values({ id: roomId, venueId, name: options.roomName ?? "TEST ONLY hall", slug: `hall-${roomId}`, widthM: "12", lengthM: "8", heightM: "6", floorPlanOutline: OUTLINE });
    await db.insert(schema.users).values({ id: userId, venueId, email: `${userId}@recompile.invalid`, name: "TEST ONLY manager", role: "admin" });
    await db.insert(schema.events).values({ id: eventId, venueId, createdBy: userId, name: "TEST ONLY dinner", startsAt: new Date("2026-12-04T18:00:00.000Z") });
    if (options.roomFlip === true) {
      await db.insert(schema.eventPhases).values([
        { eventId, spaceId: roomId, name: "Ceremony", sortOrder: 0, durationMinutes: 60 },
        { eventId, spaceId: roomId, name: "Room flip", templateKey: "room-flip", sortOrder: 1, durationMinutes: 45 },
        { eventId, spaceId: roomId, name: "Dinner", sortOrder: 2, durationMinutes: 180 },
      ]);
    }
    const headers = { authorization: `Bearer ${JSON.stringify({ id: userId, email: `${userId}@recompile.invalid`, role: "admin", platformRole: "none", venueId })}` };
    const first = await layout({ venueId, roomId, userId, eventId, headers, notes: options.notes === true });
    return { venueId, eventId, userId, roomId, headers, ...first };
  }
  type Fixture = Awaited<ReturnType<typeof fixture>>;

  /** Another room of the venue, with an approved layout of its own for the same event. */
  async function anotherRoom(f: Fixture, name: string, sortOrder: number, options: { notes?: boolean } = {}) {
    const roomId = randomUUID();
    await db.insert(schema.spaces).values({ id: roomId, venueId: f.venueId, name, slug: `room-${roomId}`, sortOrder,
      widthM: "12", lengthM: "8", heightM: "6", floorPlanOutline: OUTLINE });
    return { roomId, ...await layout({ venueId: f.venueId, roomId, userId: f.userId, eventId: f.eventId, headers: f.headers, ...options }) };
  }

  /** A wedding that dines in the Grand Hall and dances in the Saloon, which comes after it in the venue's order. */
  async function twoRooms(options: { roomFlip?: boolean; notes?: boolean; names?: readonly [string, string] } = {}) {
    const [hallName, saloonName] = options.names ?? ["Grand Hall", "Saloon"];
    const hall = await fixture({ ...options, roomName: hallName });
    return { hall, saloon: await anotherRoom(hall, saloonName, 1, { notes: options.notes === true }) };
  }

  /** The new pack a compile made, and never one that stood already. */
  async function compiled(room: Pick<Fixture, "compile">): Promise<PackBody["data"]["pack"]> {
    const answer = await room.compile();
    expect(answer.statusCode, answer.body).toBe(201);
    return answer.json<PackBody>().data.pack;
  }

  async function board(f: Fixture) {
    const event = await loadEventForOpsBoard(db, f.eventId);
    if (event === null) throw new Error("Event fixture missing");
    return getEventDayOpsBoard(db, event);
  }

  async function packsOf(configId: string): Promise<readonly { id: string }[]> {
    return db.select({ id: schema.handoffPacks.id }).from(schema.handoffPacks).where(eq(schema.handoffPacks.configId, configId));
  }

  interface TaskLine { readonly id: string; readonly kind: string; readonly title: string; readonly detail: string; readonly status: string; readonly updatedAt: string }
  interface TaskMove { readonly actor: string | null; readonly from: string; readonly to: string; readonly note: string | null; readonly at: string }

  /** A pack's tasks in the board's order, each with the moment it was last changed as PostgreSQL holds it. */
  async function tasksOf(packId: string): Promise<readonly TaskLine[]> {
    return (await pool.query<TaskLine>(
      `SELECT id, kind, title, detail, status, updated_at::text AS "updatedAt"
         FROM ops_tasks WHERE handoff_pack_id = $1 ORDER BY sort_order, id`, [packId])).rows;
  }

  /** Who moved a task, from what to what, with what note and when; oldest first. */
  async function movesOf(taskId: string): Promise<readonly TaskMove[]> {
    return (await pool.query<TaskMove>(
      `SELECT actor_user_id AS actor, from_status AS "from", to_status AS "to", note, created_at::text AS at
         FROM task_completion_events WHERE ops_task_id = $1 ORDER BY created_at, id`, [taskId])).rows;
  }

  /** What a line asks for, in its own words. */
  function words(task: TaskLine): string {
    return `${task.kind}: ${task.title} / ${task.detail}`;
  }

  /** The lines the board counts: those it has a button to tick for, the set-up and room-flip ones. */
  function tickable(tasks: readonly TaskLine[]): readonly TaskLine[] {
    return tasks.filter((task) => task.kind === "setup" || task.kind === "room_flip");
  }

  /** Each task the floor has touched: its words, its state, when it was last changed and every move made on it. */
  async function marksOf(packId: string) {
    const tasks = await tasksOf(packId);
    const moves = await Promise.all(tasks.map((task) => movesOf(task.id)));
    return tasks.flatMap((task, index) => {
      const made = moves[index] ?? [];
      return made.length === 0 ? [] : [{ words: words(task), status: task.status, updatedAt: task.updatedAt, moves: made }];
    });
  }

  function taskOf(tasks: readonly TaskLine[], matches: (task: TaskLine) => boolean, what: string): TaskLine {
    const found = tasks.find(matches);
    if (found === undefined) throw new Error(`The pack has no ${what}`);
    return found;
  }

  async function hallkeeperOf(venueId: string): Promise<string> {
    const id = randomUUID();
    await db.insert(schema.users).values({ id, venueId, email: `${id}@recompile.invalid`, name: "TEST ONLY hallkeeper", role: "hallkeeper" });
    return id;
  }

  /** What the new pack's audit row says became of the floor's marks: its own room's, or the room flips' that came from another pack. */
  async function progressRecorded(packId: string, of: "taskProgress" | "roomFlipProgress" = "taskProgress"): Promise<unknown> {
    const [audit] = await db.select({ metadata: schema.generalAuditLog.metadata }).from(schema.generalAuditLog)
      .where(and(eq(schema.generalAuditLog.action, "ops_handoff.compiled"), eq(schema.generalAuditLog.targetId, packId)));
    return audit?.metadata?.[of];
  }

  it("returns the event's pack again for the same approved plan, and the floor keeps what it has done", async () => {
    const f = await fixture();
    const first = await f.compile();
    expect(first.statusCode, first.body).toBe(201);
    const firstPack = first.json<PackBody>().data.pack;

    // The floor marks one set-up task done on the Event Day board.
    const [setupTask] = await db.select({ id: schema.opsTasks.id }).from(schema.opsTasks)
      .where(and(eq(schema.opsTasks.handoffPackId, firstPack.id), eq(schema.opsTasks.kind, "setup")))
      .limit(1);
    if (setupTask === undefined) throw new Error("The pack has no set-up task");
    await updateOpsTaskStatus(db, { opsTaskId: setupTask.id, status: "done", actorUserId: f.userId });

    // A manager opens the layout to read the BEO and compiles again.
    const second = await f.compile();
    expect(second.statusCode, second.body).toBe(200);
    expect(second.json<PackBody>().data.pack.id).toBe(firstPack.id);
    expect(await packsOf(f.configId)).toHaveLength(1);
    // The planner's panel reads `created` to say the pack is unchanged (review H6).
    expect(first.json<{ created?: unknown }>().created).toBe(true);
    expect(second.json<{ created?: unknown }>().created).toBe(false);

    const event = await loadEventForOpsBoard(db, f.eventId);
    if (event === null) throw new Error("Event fixture missing");
    const board = await getEventDayOpsBoard(db, event);
    expect(board.handoffPack?.pack.id).toBe(firstPack.id);
    expect(board.setupProgress).toMatchObject({ totalTasks: tickable(await tasksOf(firstPack.id)).length, doneTasks: 1 });

    // A supplier pass made from the first pack is not told the plan changed.
    const latest = await latestEventHandoff(db, f.eventId, f.venueId);
    expect(planChangedAfter(new Date(firstPack.compiledAt), latest)).toBeNull();
  });

  it("makes one pack from two compiles at the same moment", async () => {
    const f = await fixture();
    const [snapshot] = await db.select({ id: schema.configurationSheetSnapshots.id }).from(schema.configurationSheetSnapshots)
      .where(eq(schema.configurationSheetSnapshots.configurationId, f.configId));
    if (snapshot === undefined) throw new Error("Snapshot fixture missing");
    // Hold the approved snapshot's row so both compiles are in flight at once
    // and must queue behind each other, rather than happening to run in turn.
    const blocker = await observer.connect();
    let compiles: Promise<Awaited<ReturnType<typeof f.compile>>>[] = [];
    try {
      await blocker.query("BEGIN");
      await blocker.query("SELECT id FROM configuration_sheet_snapshots WHERE id = $1 FOR UPDATE", [snapshot.id]);
      compiles = [f.compile(), f.compile()];
      await expect.poll(async () => {
        await blocker.query("SELECT pg_stat_clear_snapshot()");
        const waiting = await blocker.query<{ waiting: number }>(
          "SELECT count(*)::int AS waiting FROM pg_stat_activity WHERE application_name = $1 AND wait_event_type = 'Lock'",
          [applicationName],
        );
        return waiting.rows[0]?.waiting;
        // Well inside the case's own 10 s, so a lock that is never taken
        // reports here rather than as a bare test timeout (review T5).
      }, { timeout: 5000 }).toBe(2);
    } finally {
      await blocker.query("ROLLBACK");
      blocker.release();
    }
    const responses = await Promise.all(compiles);
    expect(responses.map((response) => response.statusCode).sort()).toEqual([200, 201]);
    const ids = new Set(responses.map((response) => response.json<PackBody>().data.pack.id));
    expect(ids.size).toBe(1);
    expect(await packsOf(f.configId)).toHaveLength(1);
  });

  // Two compiles that would both replace a marked pack, queued behind each
  // other: the first makes the new pack and carries each mark once; the
  // second finds the new pack says what it would, and returns it. No mark is
  // lost or copied twice, and one compile is recorded.
  it("replaces a marked pack once when two compiles that change it arrive at the same moment, carrying each mark once", async () => {
    const f = await fixture();
    const hallkeeperId = await hallkeeperOf(f.venueId);
    const first = await f.compile();
    expect(first.statusCode, first.body).toBe(201);
    const firstPack = first.json<PackBody>().data.pack;
    const lines = await tasksOf(firstPack.id);
    await updateOpsTaskStatus(db, { opsTaskId: taskOf(lines, (task) => task.kind === "setup", "set-up task").id, status: "done", actorUserId: hallkeeperId });
    await updateOpsTaskStatus(db, { opsTaskId: taskOf(lines, (task) => task.kind === "breakdown", "breakdown task").id, status: "blocked", actorUserId: hallkeeperId, note: "TEST ONLY van late" });
    const marks = await marksOf(firstPack.id);
    expect(marks).toHaveLength(2);
    // The office confirms the event: the pack's BEO names the status, so each compile below would make a new pack.
    await db.update(schema.events).set({ status: "confirmed" }).where(eq(schema.events.id, f.eventId));

    const [snapshot] = await db.select({ id: schema.configurationSheetSnapshots.id }).from(schema.configurationSheetSnapshots)
      .where(eq(schema.configurationSheetSnapshots.configurationId, f.configId));
    if (snapshot === undefined) throw new Error("Snapshot fixture missing");
    const blocker = await observer.connect();
    let compiles: Promise<Awaited<ReturnType<typeof f.compile>>>[] = [];
    try {
      await blocker.query("BEGIN");
      await blocker.query("SELECT id FROM configuration_sheet_snapshots WHERE id = $1 FOR UPDATE", [snapshot.id]);
      compiles = [f.compile(), f.compile()];
      await expect.poll(async () => {
        await blocker.query("SELECT pg_stat_clear_snapshot()");
        const waiting = await blocker.query<{ waiting: number }>(
          "SELECT count(*)::int AS waiting FROM pg_stat_activity WHERE application_name = $1 AND wait_event_type = 'Lock'",
          [applicationName],
        );
        return waiting.rows[0]?.waiting;
      }, { timeout: 5000 }).toBe(2);
    } finally {
      await blocker.query("ROLLBACK");
      blocker.release();
    }
    const responses = await Promise.all(compiles);
    expect(responses.map((response) => response.statusCode).sort()).toEqual([200, 201]);
    const ids = [...new Set(responses.map((response) => response.json<PackBody>().data.pack.id))];
    expect(ids).toHaveLength(1);
    const replacement = ids[0] ?? "";
    expect(replacement).not.toBe(firstPack.id);
    expect(await packsOf(f.configId)).toHaveLength(2);

    // Each mark once, as it was made: its state, the moment it last changed and every move on it.
    expect(await marksOf(replacement)).toEqual(marks);
    expect(await marksOf(firstPack.id)).toEqual(marks);
    const compiled = await pool.query<{ packId: string }>(
      `SELECT target_id AS "packId" FROM general_audit_log WHERE action = 'ops_handoff.compiled' AND metadata->>'configId' = $1 ORDER BY created_at`,
      [f.configId]);
    expect(compiled.rows.map((row) => row.packId)).toEqual([firstPack.id, replacement]);
    expect(await progressRecorded(replacement)).toEqual({ fromPackId: firstPack.id, kept: 2, leftOnEarlierPack: 0 });
    const shown = await board(f);
    expect(shown.handoffPack?.pack.id).toBe(replacement);
    // The blocked line is a pack-down line, which the board has no button for and does not count.
    expect(shown.setupProgress).toMatchObject({ totalTasks: tickable(lines).length, doneTasks: 1, blockedTasks: 0 });
  });

  it("makes a new pack from a newly approved plan, and its suppliers are told the plan changed", async () => {
    const f = await fixture();
    const first = await f.compile();
    expect(first.statusCode, first.body).toBe(201);
    const firstPack = first.json<PackBody>().data.pack;

    await db.update(schema.placedObjects).set({ positionX: "2", coordinateWriteToken: randomUUID() })
      .where(eq(schema.placedObjects.id, f.tableId));
    const changed = await createSnapshot(db, { configId: f.configId, createdBy: f.userId, baseUrl: "http://localhost:3009" });
    expect(changed.created).toBe(true);
    await approveSnapshot(db, changed.snapshot.id, f.userId);

    const second = await f.compile();
    expect(second.statusCode, second.body).toBe(201);
    expect(second.json<PackBody>().data.pack.id).not.toBe(firstPack.id);
    expect(await packsOf(f.configId)).toHaveLength(2);
    const latest = await latestEventHandoff(db, f.eventId, f.venueId);
    expect(planChangedAfter(new Date(firstPack.compiledAt), latest)).not.toBeNull();
  });

  it("makes a new pack when the event's own plan changed, though the layout did not", async () => {
    const f = await fixture();
    const first = await f.compile();
    expect(first.statusCode, first.body).toBe(201);
    expect(first.json<PackBody>().data.roomFlipPlans).toHaveLength(0);

    // A room flip added to the event's running order belongs in the pack.
    await db.insert(schema.eventPhases).values([
      { eventId: f.eventId, spaceId: f.roomId, name: "Ceremony", sortOrder: 0, durationMinutes: 60 },
      { eventId: f.eventId, spaceId: f.roomId, name: "Room flip", templateKey: "room-flip", sortOrder: 1, durationMinutes: 45 },
      { eventId: f.eventId, spaceId: f.roomId, name: "Dinner", sortOrder: 2, durationMinutes: 180 },
    ]);
    const second = await f.compile();
    expect(second.statusCode, second.body).toBe(201);
    expect(second.json<PackBody>().data.pack.id).not.toBe(first.json<PackBody>().data.pack.id);
    expect(second.json<PackBody>().data.roomFlipPlans).toHaveLength(1);
    // And once that pack stands, compiling again returns it (review T6).
    const third = await f.compile();
    expect(third.statusCode, third.body).toBe(200);
    expect(third.json<PackBody>().data.pack.id).toBe(second.json<PackBody>().data.pack.id);
  });

  // Review H1: the board and the supplier passes read the EVENT's newest pack
  // across its layouts. Recompiling a layout whose pack another layout's has
  // since displaced must make it the event's pack again, as it did before #400.
  it("makes a layout's pack the event's again after another layout was compiled for the event", async () => {
    const f = await fixture();
    const other = await layout({ venueId: f.venueId, roomId: f.roomId, userId: f.userId, eventId: f.eventId, headers: f.headers });
    const firstA = await f.compile();
    expect(firstA.statusCode, firstA.body).toBe(201);
    const firstB = await other.compile();
    expect(firstB.statusCode, firstB.body).toBe(201);
    const packB = firstB.json<PackBody>().data.pack;
    expect((await board(f)).handoffPack?.pack.id).toBe(packB.id);

    const againA = await f.compile();
    expect(againA.statusCode, againA.body).toBe(201);
    const packA = againA.json<PackBody>().data.pack;
    expect(packA.id).not.toBe(firstA.json<PackBody>().data.pack.id);
    expect((await board(f)).handoffPack?.pack.id).toBe(packA.id);
    // The passes built from B's pack are told the plan changed.
    expect(planChangedAfter(new Date(packB.compiledAt), await latestEventHandoff(db, f.eventId, f.venueId))).not.toBeNull();

    // Now that A's pack stands for the event, compiling A again returns it.
    const onceMore = await f.compile();
    expect(onceMore.statusCode, onceMore.body).toBe(200);
    expect(onceMore.json<PackBody>().data.pack.id).toBe(packA.id);
  });

  // Review H7: the equal-content path with room flips and supplier notes in the pack.
  it("returns the pack again for an event with a room flip and catering and access notes, keeping a finished room flip", async () => {
    const f = await fixture({ notes: true, roomFlip: true });
    const first = await f.compile();
    expect(first.statusCode, first.body).toBe(201);
    const firstPack = first.json<PackBody>().data.pack;
    expect(first.json<PackBody>().data.roomFlipPlans).toHaveLength(1);
    const kinds = await db.select({ id: schema.opsTasks.id, kind: schema.opsTasks.kind, title: schema.opsTasks.title }).from(schema.opsTasks)
      .where(eq(schema.opsTasks.handoffPackId, firstPack.id));
    expect(kinds.map((task) => task.title)).toEqual(expect.arrayContaining(["Catering notes", "Load-in access notes"]));
    const flip = kinds.find((task) => task.kind === "room_flip");
    if (flip === undefined) throw new Error("The pack has no room-flip task");
    await updateOpsTaskStatus(db, { opsTaskId: flip.id, status: "done", actorUserId: f.userId });

    const second = await f.compile();
    expect(second.statusCode, second.body).toBe(200);
    expect(second.json<PackBody>().data.pack.id).toBe(firstPack.id);
    expect((await board(f)).setupProgress).toMatchObject({ totalTasks: tickable(await tasksOf(firstPack.id)).length, doneTasks: 1 });
  });

  // Review H7: the event's status is a line of the stored BEO, so a recompile
  // after it changes never returns a pack that names the old one.
  it("does not return a pack whose BEO names the event's earlier status", async () => {
    const f = await fixture();
    const first = await f.compile();
    expect(first.statusCode, first.body).toBe(201);
    await db.update(schema.events).set({ status: "confirmed" }).where(eq(schema.events.id, f.eventId));
    const second = await f.compile();
    expect(second.statusCode, second.body).toBe(201);
    expect(second.json<{ data: { beoDocument: { body: string } } }>().data.beoDocument.body).toContain("(confirmed)");
  });

  // Review H8: a stored pack the current schema no longer reads (here a BEO
  // carrying a phrase SafeOpsTextSchema now refuses) cannot be what this
  // compile would write; the recompile makes a fresh pack instead of failing.
  it("makes a fresh pack when the event's stored pack no longer reads, rather than failing every recompile", async () => {
    const f = await fixture();
    const first = await f.compile();
    expect(first.statusCode, first.body).toBe(201);
    const firstPack = first.json<PackBody>().data.pack;
    await pool.query("UPDATE beo_documents SET body = body || ' Certified safe.' WHERE handoff_pack_id = $1", [firstPack.id]);

    const second = await f.compile();
    expect(second.statusCode, second.body).toBe(201);
    expect(second.json<PackBody>().data.pack.id).not.toBe(firstPack.id);
    expect((await board(f)).handoffPack?.pack.id).toBe(second.json<PackBody>().data.pack.id);

    // Review K3: the replacement is not silent. The warning names the pack
    // and where the schema refused it, never what the pack says; the audit
    // row of the new pack names the one it replaced.
    const warnings = logLines.filter((line) => line.includes(firstPack.id));
    expect(warnings).toHaveLength(1);
    expect(JSON.parse(warnings[0] ?? "{}")).toEqual(expect.objectContaining({
      msg: "ops_handoff.stored_pack_unreadable", handoffPackId: firstPack.id, issuePaths: [expect.stringContaining("body")],
    }));
    expect(warnings[0]).not.toMatch(/certified safe|TEST ONLY/iu);
    const audits = await db.select({ metadata: schema.generalAuditLog.metadata }).from(schema.generalAuditLog)
      .where(and(eq(schema.generalAuditLog.action, "ops_handoff.compiled"), eq(schema.generalAuditLog.targetId, second.json<PackBody>().data.pack.id)));
    expect(audits).toEqual([{ metadata: expect.objectContaining({
      replacedUnreadablePackId: firstPack.id, unreadableIssuePaths: [expect.stringContaining("body")],
    }) }]);
  });

  // Review C6, as ruled: a plan frozen before 6 September 2026 has no floor
  // plan, so the model of the chairs set at its tables was never recorded.
  // Against it the changes never claim "No furniture count changes".
  it("says chairs at tables can't be compared with a plan frozen before floor plans, after a chair swap at the tables", async () => {
    const f = await fixture();
    const [earlier] = await db.select({ id: schema.configurationSheetSnapshots.id }).from(schema.configurationSheetSnapshots)
      .where(eq(schema.configurationSheetSnapshots.configurationId, f.configId));
    if (earlier === undefined) throw new Error("Snapshot fixture missing");
    // As a plan approved before 466bee60 was stored: no floorPlan key at all.
    await pool.query("UPDATE configuration_sheet_snapshots SET payload = payload - 'floorPlan' WHERE id = $1", [earlier.id]);

    const banquetId = randomUUID();
    await db.insert(schema.assetDefinitions).values({ id: banquetId, name: "TEST ONLY banquet chair", category: "chair", widthM: "0.45", depthM: "0.45", heightM: "0.9", collisionType: "box" });
    await db.update(schema.placedObjects).set({ assetDefinitionId: banquetId, coordinateWriteToken: randomUUID() })
      .where(and(eq(schema.placedObjects.configurationId, f.configId), ne(schema.placedObjects.id, f.tableId)));
    const swapped = await createSnapshot(db, { configId: f.configId, createdBy: f.userId, baseUrl: "http://localhost:3009" });
    expect(swapped.created).toBe(true);
    await approveSnapshot(db, swapped.snapshot.id, f.userId);

    const compiled = await f.compile();
    expect(compiled.statusCode, compiled.body).toBe(201);
    const diff = compiled.json<{ data: { snapshotDiff: { summary: string } } }>().data.snapshotDiff;
    expect(diff.summary).toBe("Chairs at tables can't be compared with a plan frozen before 6 September 2026.");
  });

  // Review K1, I5: a proposal's change to the event is recorded against the
  // pack that stands for the event, the one the board shows, so the
  // hallkeeper is never asked to acknowledge a change to a deleted layout's.
  it("records a proposal's change against the pack the board shows, not a deleted layout's newer one", async () => {
    const f = await fixture();
    const first = await f.compile();
    expect(first.statusCode, first.body).toBe(201);
    const other = await layout({ venueId: f.venueId, roomId: f.roomId, userId: f.userId, eventId: f.eventId, headers: f.headers });
    const newer = await other.compile();
    expect(newer.statusCode, newer.body).toBe(201);
    await db.update(schema.configurations).set({ deletedAt: new Date() }).where(eq(schema.configurations.id, other.configId));
    const [proposal] = await db.insert(schema.proposals)
      .values({ venueId: f.venueId, configurationId: f.configId, eventId: f.eventId, title: "TEST ONLY proposal" }).returning();
    if (proposal === undefined) throw new Error("Proposal fixture missing");

    const shown = (await board(f)).handoffPack?.pack.id;
    expect(shown).toBe(first.json<PackBody>().data.pack.id);
    expect((await proposalEventContext(db, proposal.id))?.handoffPackId).toBe(shown);
  });

  // A compile that does make a new pack (the event's own plan changed, a new
  // plan was approved) puts new tasks on the Event Day board. A line the new
  // pack still asks for keeps what the floor did on it; one that changed
  // starts again, and its mark stays on the pack it was made on.
  it("keeps what the floor has marked, who marked it and when, on a new pack made after the event's own plan changed", async () => {
    const f = await fixture();
    const hallkeeperId = await hallkeeperOf(f.venueId);
    const first = await f.compile();
    expect(first.statusCode, first.body).toBe(201);
    const firstPack = first.json<PackBody>().data.pack;
    const lines = await tasksOf(firstPack.id);
    const setTable = taskOf(lines, (task) => task.kind === "setup", "set-up task");
    const supplier = taskOf(lines, (task) => task.kind === "supplier", "supplier task");
    const breakdown = taskOf(lines, (task) => task.kind === "breakdown", "breakdown task");

    // The floor: one task done, one blocked with a note, one ticked by mistake and unticked by the manager.
    await updateOpsTaskStatus(db, { opsTaskId: setTable.id, status: "done", actorUserId: hallkeeperId });
    await updateOpsTaskStatus(db, { opsTaskId: supplier.id, status: "blocked", actorUserId: hallkeeperId, note: "TEST ONLY waiting on the caterer" });
    await updateOpsTaskStatus(db, { opsTaskId: breakdown.id, status: "done", actorUserId: hallkeeperId });
    await updateOpsTaskStatus(db, { opsTaskId: breakdown.id, status: "todo", actorUserId: f.userId });
    const marked = await tasksOf(firstPack.id);
    const marks = await marksOf(firstPack.id);
    expect(marks.map((mark) => [mark.status, mark.moves.length])).toEqual([["done", 1], ["blocked", 1], ["todo", 2]]);

    // The office confirms the event. The pack's BEO names the event's status, so this compile makes a new pack.
    await db.update(schema.events).set({ status: "confirmed" }).where(eq(schema.events.id, f.eventId));
    const second = await f.compile();
    expect(second.statusCode, second.body).toBe(201);
    const secondPack = second.json<PackBody>().data.pack;
    expect(secondPack.id).not.toBe(firstPack.id);

    // The board shows the new pack, with the floor's work on it.
    const shown = await board(f);
    expect(shown.handoffPack?.pack.id).toBe(secondPack.id);
    // The blocked line is a supplier line, which the board has no button for and does not count.
    expect(shown.setupProgress).toMatchObject({ totalTasks: tickable(lines).length, doneTasks: 1, blockedTasks: 0 });
    const carried = await tasksOf(secondPack.id);
    expect(carried.map((task) => [words(task), task.status])).toEqual(marked.map((task) => [words(task), task.status]));
    // The moment each was last changed and every move made on it: the same
    // people at the same instants, not the person who compiled, now.
    expect(await marksOf(secondPack.id)).toEqual(marks);
    expect(marks.flatMap((mark) => mark.moves.map((move) => move.actor))).toEqual([hallkeeperId, hallkeeperId, hallkeeperId, f.userId]);

    // The pack the marks were made on keeps its own record of them.
    expect(await tasksOf(firstPack.id)).toEqual(marked);
    expect(await marksOf(firstPack.id)).toEqual(marks);
    expect(await progressRecorded(secondPack.id)).toEqual({ fromPackId: firstPack.id, kept: 2, leftOnEarlierPack: 0 });
  });

  it("starts a line again when where its pieces stand has changed, and leaves its mark on the pack it was made on", async () => {
    const f = await fixture();
    const first = await f.compile();
    expect(first.statusCode, first.body).toBe(201);
    const firstPack = first.json<PackBody>().data.pack;
    const lines = await tasksOf(firstPack.id);
    const setTable = taskOf(lines, (task) => task.kind === "setup", "set-up task");
    const chairsAway = taskOf(lines, (task) => task.title === "Break down TEST ONLY chair", "breakdown task for the chairs");
    await updateOpsTaskStatus(db, { opsTaskId: setTable.id, status: "done", actorUserId: f.userId });
    await updateOpsTaskStatus(db, { opsTaskId: chairsAway.id, status: "done", actorUserId: f.userId });
    const marked = await tasksOf(firstPack.id);
    const marks = await marksOf(firstPack.id);

    // The venue sends the plan back, the planner moves the table half a metre,
    // and the venue approves the new plan. (An approved layout's sheet is
    // frozen; only one sent back is read from the floor again.)
    await db.update(schema.configurations).set({ reviewStatus: "changes_requested" }).where(eq(schema.configurations.id, f.configId));
    await db.update(schema.placedObjects).set({ positionX: "1.5", coordinateWriteToken: randomUUID() })
      .where(eq(schema.placedObjects.id, f.tableId));
    const changed = await createSnapshot(db, { configId: f.configId, createdBy: f.userId, baseUrl: "http://localhost:3009" });
    expect(changed.created).toBe(true);
    await approveSnapshot(db, changed.snapshot.id, f.userId);
    const second = await f.compile();
    expect(second.statusCode, second.body).toBe(201);
    const secondPack = second.json<PackBody>().data.pack;

    // The new pack asks for the same lines in the same words. The chairs are
    // where they were, so taking them away is still done; the table now stands
    // somewhere else, so setting it is to do again.
    const after = await tasksOf(secondPack.id);
    expect(after.map(words)).toEqual(lines.map(words));
    expect(after.map((task) => [task.title, task.status])).toEqual(
      lines.map((task) => [task.title, task.id === chairsAway.id ? "done" : "todo"]),
    );
    // The ticked line is a pack-down line, which the board does not count.
    expect((await board(f)).setupProgress).toMatchObject({ totalTasks: tickable(lines).length, doneTasks: 0 });

    // The table's mark is not lost: it stays, with who made it and when, on
    // the pack it was made on, and the new pack's audit row counts it.
    expect(await tasksOf(firstPack.id)).toEqual(marked);
    expect(await marksOf(firstPack.id)).toEqual(marks);
    expect(await progressRecorded(secondPack.id)).toEqual({ fromPackId: firstPack.id, kept: 1, leftOnEarlierPack: 1 });
  });

  /** The venue sends the plan back, `change` edits the layout, and the venue approves the new plan. */
  async function approveChanged(f: Fixture, change: () => Promise<void>): Promise<void> {
    await db.update(schema.configurations).set({ reviewStatus: "changes_requested" }).where(eq(schema.configurations.id, f.configId));
    await change();
    const changed = await createSnapshot(db, { configId: f.configId, createdBy: f.userId, baseUrl: "http://localhost:3009" });
    expect(changed.created).toBe(true);
    await approveSnapshot(db, changed.snapshot.id, f.userId);
  }

  /** The chairs set at the fixture's table. */
  function chairsOf(f: Fixture) {
    return and(eq(schema.placedObjects.configurationId, f.configId), ne(schema.placedObjects.id, f.tableId));
  }

  // A newly approved plan can leave a line's words and its pieces' places as
  // they were and still change its work: the table turned round, or the
  // chairs set at it turned, moved round it or swapped for another model (the
  // manifest folds them into the table's line). That line starts again; the
  // table's breakdown line, whose work did not change, keeps its mark.
  it.each<[string, (f: Fixture) => Promise<void>]>([
    ["the table is turned round", async (f) => {
      await db.update(schema.placedObjects).set({ rotationY: "1.5708", coordinateWriteToken: randomUUID() })
        .where(eq(schema.placedObjects.id, f.tableId));
    }],
    ["the chairs at it are turned round", async (f) => {
      await db.update(schema.placedObjects).set({ rotationY: "3.14159", coordinateWriteToken: randomUUID() }).where(chairsOf(f));
    }],
    ["a chair at it is moved round the table", async (f) => {
      const [chair] = await db.select({ id: schema.placedObjects.id }).from(schema.placedObjects).where(chairsOf(f)).limit(1);
      if (chair === undefined) throw new Error("Chair fixture missing");
      await db.update(schema.placedObjects).set({ positionX: "1.9", positionZ: "1", coordinateWriteToken: randomUUID() })
        .where(eq(schema.placedObjects.id, chair.id));
    }],
    ["the chairs at it are swapped for another model", async (f) => {
      const banquetId = randomUUID();
      await db.insert(schema.assetDefinitions).values({ id: banquetId, name: "TEST ONLY banquet chair", category: "chair", widthM: "0.45", depthM: "0.45", heightM: "0.9", collisionType: "box" });
      await db.update(schema.placedObjects).set({ assetDefinitionId: banquetId, coordinateWriteToken: randomUUID() }).where(chairsOf(f));
    }],
  ])("starts a seated table's line again when %s, though its words and places read the same", async (_, change) => {
    const f = await fixture();
    const first = await f.compile();
    expect(first.statusCode, first.body).toBe(201);
    const firstPack = first.json<PackBody>().data.pack;
    const lines = await tasksOf(firstPack.id);
    const setTable = taskOf(lines, (task) => task.kind === "setup", "set-up task");
    const tableAway = taskOf(lines, (task) => task.title === "Break down TEST ONLY round table", "breakdown task for the table");
    await updateOpsTaskStatus(db, { opsTaskId: setTable.id, status: "done", actorUserId: f.userId });
    await updateOpsTaskStatus(db, { opsTaskId: tableAway.id, status: "done", actorUserId: f.userId });
    const marks = await marksOf(firstPack.id);

    await approveChanged(f, () => change(f));
    const second = await f.compile();
    expect(second.statusCode, second.body).toBe(201);
    const secondPack = second.json<PackBody>().data.pack;

    const after = await tasksOf(secondPack.id);
    const setAgain = taskOf(after, (task) => task.kind === "setup", "set-up task");
    // The same words: only what the line stands on changed.
    expect(words(setAgain)).toBe(words(setTable));
    expect(setAgain.status).toBe("todo");
    expect(taskOf(after, (task) => task.title === tableAway.title, "breakdown task for the table").status).toBe("done");
    expect(await marksOf(firstPack.id)).toEqual(marks);
    expect(await progressRecorded(secondPack.id)).toEqual({ fromPackId: firstPack.id, kept: 1, leftOnEarlierPack: 1 });
  });

  // The row's notes are every distinct note of its pieces, so one piece's own
  // note can change while the row's notes read the same.
  it("starts a line again when one of its pieces' own notes changes, though the row's notes read the same", async () => {
    const f = await fixture();
    const [table] = await db.select({ assetId: schema.placedObjects.assetDefinitionId }).from(schema.placedObjects)
      .where(eq(schema.placedObjects.id, f.tableId));
    if (table === undefined) throw new Error("Table fixture missing");
    const candlesAt = [randomUUID(), randomUUID()];
    await approveChanged(f, async () => {
      await db.insert(schema.placedObjects).values(candlesAt.map((id, index) => ({
        id, configurationId: f.configId, assetDefinitionId: table.assetId, positionX: "-1", positionY: "0", positionZ: index === 0 ? "-1" : "1",
        metadata: { notes: "TEST ONLY candles" }, coordinateSpace: "real_m_v1" as const, coordinateWriteToken: randomUUID(),
      })));
    });
    const first = await f.compile();
    expect(first.statusCode, first.body).toBe(201);
    const firstPack = first.json<PackBody>().data.pack;
    const lines = await tasksOf(firstPack.id);
    const setCandleTables = taskOf(lines, (task) => task.title === "Set 2 x TEST ONLY round table", "set-up task for the two tables");
    expect(setCandleTables.detail).toContain("Notes: TEST ONLY candles");
    const setSeated = taskOf(lines, (task) => task.kind === "setup" && task.id !== setCandleTables.id, "set-up task for the seated table");
    await updateOpsTaskStatus(db, { opsTaskId: setCandleTables.id, status: "done", actorUserId: f.userId });
    await updateOpsTaskStatus(db, { opsTaskId: setSeated.id, status: "done", actorUserId: f.userId });

    // One of the two tables loses its candles; the other keeps them, so the row still reads "candles".
    await approveChanged(f, async () => {
      await db.update(schema.placedObjects).set({ metadata: {}, coordinateWriteToken: randomUUID() })
        .where(eq(schema.placedObjects.id, candlesAt[1] ?? ""));
    });
    const second = await f.compile();
    expect(second.statusCode, second.body).toBe(201);
    const secondPack = second.json<PackBody>().data.pack;

    const after = await tasksOf(secondPack.id);
    const again = taskOf(after, (task) => task.title === setCandleTables.title, "set-up task for the two tables");
    expect(words(again)).toBe(words(setCandleTables));
    expect(again.status).toBe("todo");
    expect(taskOf(after, (task) => task.title === setSeated.title, "set-up task for the seated table").status).toBe("done");
    expect(await progressRecorded(secondPack.id)).toEqual({ fromPackId: firstPack.id, kept: 1, leftOnEarlierPack: 1 });
  });

  // The technical supplier's line reads the same whatever the sheet holds
  // ("Technical items appear in the approved snapshot. Confirm delivery..."):
  // its mark stays on a new plan that leaves the technical items as they
  // stood, and it is asked again when one microphone becomes twenty.
  it("keeps the technical supplier's mark while its items stand as they were, and asks again when one microphone becomes twenty", async () => {
    const f = await fixture();
    const microphoneAssetId = randomUUID();
    await db.insert(schema.assetDefinitions).values({ id: microphoneAssetId, name: "TEST ONLY microphone", category: "av", widthM: "0.2", depthM: "0.2", heightM: "1.5", collisionType: "box" });
    const microphones = (count: number) => Array.from({ length: count }, (_, index) => ({
      configurationId: f.configId, assetDefinitionId: microphoneAssetId, positionX: String(-4 + index * 0.1), positionY: "0", positionZ: "-3",
      coordinateSpace: "real_m_v1" as const, coordinateWriteToken: randomUUID(),
    }));
    await approveChanged(f, async () => { await db.insert(schema.placedObjects).values(microphones(1)); });
    const first = await f.compile();
    expect(first.statusCode, first.body).toBe(201);
    const technical = taskOf(await tasksOf(first.json<PackBody>().data.pack.id), (task) => task.title === "Technical supplier handoff", "technical supplier task");
    await updateOpsTaskStatus(db, { opsTaskId: technical.id, status: "done", actorUserId: f.userId });

    // A new plan moves the table and leaves the microphone where it stood.
    await approveChanged(f, async () => {
      await db.update(schema.placedObjects).set({ positionX: "1.5", coordinateWriteToken: randomUUID() }).where(eq(schema.placedObjects.id, f.tableId));
    });
    const second = await f.compile();
    expect(second.statusCode, second.body).toBe(201);
    const secondPack = second.json<PackBody>().data.pack;
    const kept = taskOf(await tasksOf(secondPack.id), (task) => task.title === technical.title, "technical supplier task");
    expect(kept.status).toBe("done");

    // The next brings nineteen more microphones: the same words, other work.
    await approveChanged(f, async () => { await db.insert(schema.placedObjects).values(microphones(20).slice(1)); });
    const third = await f.compile();
    expect(third.statusCode, third.body).toBe(201);
    const thirdPack = third.json<PackBody>().data.pack;
    const asked = taskOf(await tasksOf(thirdPack.id), (task) => task.title === technical.title, "technical supplier task");
    expect(words(asked)).toBe(words(technical));
    expect(asked.status).toBe("todo");
    expect(await progressRecorded(thirdPack.id)).toEqual({ fromPackId: secondPack.id, kept: 0, leftOnEarlierPack: 1 });
  });

  it("asks catering to read the dietary notes again on a new pack, and keeps the mark on the access note it quotes", async () => {
    const f = await fixture({ notes: true });
    const first = await f.compile();
    expect(first.statusCode, first.body).toBe(201);
    const firstPack = first.json<PackBody>().data.pack;
    const lines = await tasksOf(firstPack.id);
    const catering = taskOf(lines, (task) => task.title === "Catering notes", "catering task");
    const access = taskOf(lines, (task) => task.title === "Load-in access notes", "access task");
    await updateOpsTaskStatus(db, { opsTaskId: catering.id, status: "done", actorUserId: f.userId });
    await updateOpsTaskStatus(db, { opsTaskId: access.id, status: "done", actorUserId: f.userId });
    const marked = await tasksOf(firstPack.id);

    // The office confirms the event, so this compile makes a new pack. The
    // catering line's words name no dietary note, so its mark cannot say
    // which notes were read: it starts again. The access line quotes its note.
    await db.update(schema.events).set({ status: "confirmed" }).where(eq(schema.events.id, f.eventId));
    const second = await f.compile();
    expect(second.statusCode, second.body).toBe(201);
    const secondPack = second.json<PackBody>().data.pack;
    expect(secondPack.id).not.toBe(firstPack.id);

    const after = await tasksOf(secondPack.id);
    expect(after.map(words)).toEqual(lines.map(words));
    expect(after.map((task) => [task.title, task.status])).toEqual(
      lines.map((task) => [task.title, task.id === access.id ? "done" : "todo"]),
    );
    expect(await tasksOf(firstPack.id)).toEqual(marked);
    expect(await progressRecorded(secondPack.id)).toEqual({ fromPackId: firstPack.id, kept: 1, leftOnEarlierPack: 1 });
  });

  // Long texts go on in tasks of their own (ops-compiler.ts): each is a line
  // like any other, so what the floor did on it goes with it.
  it("keeps the marks on the tasks that carry the rest of long instructions, on a new pack and a newly approved plan", async () => {
    const f = await fixture();
    const long = (what: string, count: number): string => Array.from({ length: count }, (_, index) =>
      `TEST ONLY ${what} ${String(index + 1)}, leave the east side clear until the piano is in.`).join(" ");
    await approveChanged(f, async () => {
      await db.update(schema.configurations).set({ metadata: { instructions: { ...INSTRUCTIONS, dietary: null, specialInstructions: long("instruction", 50) } } })
        .where(eq(schema.configurations.id, f.configId));
      await db.update(schema.placedObjects).set({ metadata: { groupId: f.tableId, notes: long("note", 70) }, coordinateWriteToken: randomUUID() })
        .where(eq(schema.placedObjects.id, f.tableId));
    });
    const first = await f.compile();
    expect(first.statusCode, first.body).toBe(201);
    const firstPack = first.json<PackBody>().data.pack;
    const lines = await tasksOf(firstPack.id);
    const rest = taskOf(lines, (task) => task.title.startsWith("Read the rest of the special instructions"), "rest of the special instructions");
    const notes = taskOf(lines, (task) => task.title.includes(": more notes (2 of 2)"), "rest of the table's notes");
    expect(rest.detail).toContain("TEST ONLY instruction 50,");
    expect(notes.detail).toContain("TEST ONLY note 70,");
    await updateOpsTaskStatus(db, { opsTaskId: rest.id, status: "done", actorUserId: f.userId });
    await updateOpsTaskStatus(db, { opsTaskId: notes.id, status: "done", actorUserId: f.userId });
    const marked = await tasksOf(firstPack.id);
    const marks = await marksOf(firstPack.id);

    // The same plan compiled again is the same pack; the board reads it.
    expect((await f.compile()).json<PackBody>().data.pack.id).toBe(firstPack.id);
    expect((await board(f)).setupProgress).toMatchObject({ totalTasks: tickable(lines).length, doneTasks: 2 });

    // Renamed and approved again, with nothing moved and no word changed.
    await approveChanged(f, async () => {
      await db.update(schema.configurations).set({ name: "TEST ONLY dinner, renamed" }).where(eq(schema.configurations.id, f.configId));
    });
    const second = await f.compile();
    expect(second.statusCode, second.body).toBe(201);
    const secondPack = second.json<PackBody>().data.pack;
    expect(secondPack.id).not.toBe(firstPack.id);
    expect((await tasksOf(secondPack.id)).map((task) => [words(task), task.status])).toEqual(marked.map((task) => [words(task), task.status]));
    expect(await marksOf(secondPack.id)).toEqual(marks);

    // One word of the instructions changed: the rest of them is to be read again.
    await approveChanged(f, async () => {
      await db.update(schema.configurations).set({ metadata: { instructions: { ...INSTRUCTIONS, dietary: null, specialInstructions: long("instruction", 50).replace("instruction 50,", "instruction 51,") } } })
        .where(eq(schema.configurations.id, f.configId));
    });
    const third = await f.compile();
    expect(third.statusCode, third.body).toBe(201);
    const after = await tasksOf(third.json<PackBody>().data.pack.id);
    expect(taskOf(after, (task) => task.title === rest.title, "rest of the special instructions").status).toBe("todo");
    expect(taskOf(after, (task) => task.title === notes.title, "rest of the table's notes").status).toBe("done");
  });

  /** Words the venue may not say in public, as a planner writes them to the crew. */
  const BAR_NOTE = "TEST ONLY Johnnie Walker Black Label for the toast. Drapes are not fire approved.";
  const ON_THE_DAY = "TEST ONLY AV production ready by 17:00.";
  /** As the eye reads it: a no-break space and hyphen as plain ones. */
  const plain = (text: string): string => text.replaceAll("\u00a0", " ").replaceAll("\u2011", "-");

  /** The fixture with those words on its table and in its special instructions, approved. */
  async function worded(): Promise<Fixture> {
    const f = await fixture();
    await approveChanged(f, async () => {
      await db.update(schema.configurations).set({ metadata: { instructions: { ...INSTRUCTIONS, specialInstructions: ON_THE_DAY } } })
        .where(eq(schema.configurations.id, f.configId));
      await db.update(schema.placedObjects).set({ metadata: { groupId: f.tableId, notes: BAR_NOTE }, coordinateWriteToken: randomUUID() })
        .where(eq(schema.placedObjects.id, f.tableId));
    });
    return f;
  }

  it("stores and serves the words as written", async () => {
    const f = await worded();
    const first = await f.compile();
    expect(first.statusCode, first.body).toBe(201);
    const pack = first.json<PackBody>().data.pack;

    // The pack's own page, and the event-day board: both read it with the pack's strict schemas.
    const opened = await server.inject({ method: "GET", url: `/ops/handoff-packs/${pack.id}`, headers: f.headers });
    expect(opened.statusCode, opened.body).toBe(200);
    const page = opened.json<{ data: { opsTasks: readonly TaskLine[]; beoDocument: { body: string } } }>().data;
    expect(plain(page.beoDocument.body)).toContain(`Special instructions: ${ON_THE_DAY}\n`);
    const shown = (await board(f)).handoffPack;
    if (shown === null) throw new Error("The board shows no pack");
    expect(plain(shown.beoDocument.body)).toContain(`Special instructions: ${ON_THE_DAY}\n`);
    for (const tasks of [page.opsTasks, shown.opsTasks]) {
      const details = tasks.filter((task) => task.kind === "setup").map((task) => plain(task.detail));
      expect(details).toEqual([expect.stringMatching(/^Place in .+\.$/u)]);
      expect(details[0]?.endsWith(` Notes: ${BAR_NOTE}`)).toBe(true);
    }

    // Compiled again with nothing changed: the same pack, and what was finished still is.
    const setTable = taskOf(await tasksOf(pack.id), (task) => task.kind === "setup", "set-up task");
    await updateOpsTaskStatus(db, { opsTaskId: setTable.id, status: "done", actorUserId: f.userId });
    const second = await f.compile();
    expect(second.statusCode, second.body).toBe(200);
    expect(second.json<PackBody>().data.pack.id).toBe(pack.id);
    expect(taskOf(await tasksOf(pack.id), (task) => task.id === setTable.id, "set-up task").status).toBe("done");
    expect((await board(f)).setupProgress.doneTasks).toBe(1);
  });

  // A pack made while the crew's own pack was still reworded. It is never
  // rewritten; the next compile says the planner's words in a new one.
  it("a pack made before keeps its answers, and its successor says the words", async () => {
    const f = await worded();
    const first = await f.compile();
    expect(first.statusCode, first.body).toBe(201);
    const firstPack = first.json<PackBody>().data.pack;
    const lines = await tasksOf(firstPack.id);
    const setTable = taskOf(lines, (task) => task.kind === "setup", "set-up task");
    const chairsAway = taskOf(lines, (task) => task.title === "Break down TEST ONLY chair", "breakdown task for the chairs");
    const reworded = safePlanningLanguage(plain(setTable.detail));
    expect(reworded).toContain("review-gated tier for the toast. Drapes are not requires appropriate fire review.");
    await pool.query("UPDATE ops_tasks SET detail = $2 WHERE id = $1", [setTable.id, reworded]);
    await updateOpsTaskStatus(db, { opsTaskId: setTable.id, status: "done", actorUserId: f.userId });
    await updateOpsTaskStatus(db, { opsTaskId: chairsAway.id, status: "done", actorUserId: f.userId });
    const marked = await tasksOf(firstPack.id);
    const marks = await marksOf(firstPack.id);
    expect(marks).toHaveLength(2);

    const second = await f.compile();
    expect(second.statusCode, second.body).toBe(201);
    const secondPack = second.json<PackBody>().data.pack;
    expect(secondPack.id).not.toBe(firstPack.id);
    const after = await tasksOf(secondPack.id);
    const setAgain = taskOf(after, (task) => task.kind === "setup", "set-up task");
    expect(plain(setAgain.detail).endsWith(` Notes: ${BAR_NOTE}`)).toBe(true);
    // The crew was told something else before, so that task is to do again; the other is still done.
    expect(after.map((task) => [task.title, task.status])).toEqual(
      lines.map((task) => [task.title, task.id === chairsAway.id ? "done" : "todo"]),
    );
    expect(await progressRecorded(secondPack.id)).toEqual({ fromPackId: firstPack.id, kept: 1, leftOnEarlierPack: 1 });
    // The earlier pack is as it stood, its marks on it.
    expect(await tasksOf(firstPack.id)).toEqual(marked);
    expect(await marksOf(firstPack.id)).toEqual(marks);
  });

  it("keeps the floor's marks on a newly approved plan that leaves the pieces where they stood", async () => {
    const f = await fixture();
    const first = await f.compile();
    expect(first.statusCode, first.body).toBe(201);
    const firstPack = first.json<PackBody>().data.pack;
    const lines = await tasksOf(firstPack.id);
    const setTable = taskOf(lines, (task) => task.kind === "setup", "set-up task");
    const chairsAway = taskOf(lines, (task) => task.title === "Break down TEST ONLY chair", "breakdown task for the chairs");
    await updateOpsTaskStatus(db, { opsTaskId: setTable.id, status: "done", actorUserId: f.userId });
    await updateOpsTaskStatus(db, { opsTaskId: chairsAway.id, status: "done", actorUserId: f.userId });
    const marked = await tasksOf(firstPack.id);
    const marks = await marksOf(firstPack.id);

    // The venue sends the plan back, the planner renames it and moves
    // nothing, and the venue approves it again: a new approved sheet.
    await db.update(schema.configurations).set({ reviewStatus: "changes_requested", name: "TEST ONLY dinner, renamed" })
      .where(eq(schema.configurations.id, f.configId));
    const renamed = await createSnapshot(db, { configId: f.configId, createdBy: f.userId, baseUrl: "http://localhost:3009" });
    expect(renamed.created).toBe(true);
    await approveSnapshot(db, renamed.snapshot.id, f.userId);
    const second = await f.compile();
    expect(second.statusCode, second.body).toBe(201);
    const secondPack = second.json<PackBody>().data.pack;
    expect(secondPack.id).not.toBe(firstPack.id);

    // Every line is asked for again, the table at the place it stood, and
    // keeps what was done on it, by whom and when.
    const after = await tasksOf(secondPack.id);
    expect(after.map((task) => [words(task), task.status])).toEqual(marked.map((task) => [words(task), task.status]));
    expect(await marksOf(secondPack.id)).toEqual(marks);
    expect(await progressRecorded(secondPack.id)).toEqual({ fromPackId: firstPack.id, kept: 2, leftOnEarlierPack: 0 });
  });

  // Two lines of a pack that read alike: each is paired with one line of the
  // new pack at most, in the board's order, and the other keeps its mark on
  // the pack it was made on.
  it("pairs lines that read alike one to one, in the board's order", async () => {
    const f = await fixture();
    const hallkeeperId = await hallkeeperOf(f.venueId);
    const first = await f.compile();
    expect(first.statusCode, first.body).toBe(201);
    const firstPack = first.json<PackBody>().data.pack;
    const setTable = taskOf(await tasksOf(firstPack.id), (task) => task.kind === "setup", "set-up task");
    const twinId = randomUUID();
    await pool.query(
      `INSERT INTO ops_tasks (id, handoff_pack_id, task_group_id, phase_id, kind, title, detail, status, sort_order, due_label, source_ref, spatial_anchors)
       SELECT $2, handoff_pack_id, task_group_id, phase_id, kind, title, detail, 'todo', 1000, due_label, source_ref, spatial_anchors
         FROM ops_tasks WHERE id = $1`, [setTable.id, twinId]);
    await updateOpsTaskStatus(db, { opsTaskId: setTable.id, status: "done", actorUserId: f.userId });
    await updateOpsTaskStatus(db, { opsTaskId: twinId, status: "blocked", actorUserId: hallkeeperId, note: "TEST ONLY no cloth" });
    const firstMoves = await movesOf(setTable.id);

    await db.update(schema.events).set({ status: "confirmed" }).where(eq(schema.events.id, f.eventId));
    const second = await f.compile();
    expect(second.statusCode, second.body).toBe(201);
    const secondPack = second.json<PackBody>().data.pack;
    const kept = taskOf(await tasksOf(secondPack.id), (task) => task.kind === "setup", "set-up task");
    expect(kept.status).toBe("done");
    expect(await movesOf(kept.id)).toEqual(firstMoves);
    expect(await movesOf(twinId)).toHaveLength(1);
    expect(await progressRecorded(secondPack.id)).toEqual({ fromPackId: firstPack.id, kept: 1, leftOnEarlierPack: 1 });
  });

  it("does not give a layout's lines the marks made on another layout's, though they read the same", async () => {
    const f = await fixture();
    const other = await layout({ venueId: f.venueId, roomId: f.roomId, userId: f.userId, eventId: f.eventId, headers: f.headers });
    const firstA = await f.compile();
    expect(firstA.statusCode, firstA.body).toBe(201);
    const firstB = await other.compile();
    expect(firstB.statusCode, firstB.body).toBe(201);
    // The other layout's pack stands for the event, and the floor finishes all of it.
    const otherLines = await tasksOf(firstB.json<PackBody>().data.pack.id);
    for (const task of otherLines) await updateOpsTaskStatus(db, { opsTaskId: task.id, status: "done", actorUserId: f.userId });

    const againA = await f.compile();
    expect(againA.statusCode, againA.body).toBe(201);
    const packA = againA.json<PackBody>().data.pack;
    const ownLines = await tasksOf(packA.id);
    // Both layouts hold the same furniture, so lines of the two packs read alike.
    const alike = ownLines.filter((task) => otherLines.some((otherTask) => words(otherTask) === words(task)));
    expect(alike.length).toBeGreaterThan(0);
    expect(ownLines.map((task) => task.status)).toEqual(ownLines.map(() => "todo"));
    expect(await progressRecorded(packA.id)).toBeUndefined();
  });

  // An event in two rooms has a pack for each. The event's newest pack was the
  // only one a new pack took ticks from, so the Grand Hall compiled again
  // after the Saloon found every tick of the morning gone.
  it("keeps a room's ticks when another room was compiled in between", async () => {
    const { hall, saloon } = await twoRooms();
    const hallkeeperId = await hallkeeperOf(hall.venueId);
    const hallPack = await compiled(hall);
    const lines = await tasksOf(hallPack.id);
    await updateOpsTaskStatus(db, { opsTaskId: taskOf(lines, (task) => task.kind === "setup", "set-up task").id, status: "done", actorUserId: hallkeeperId });
    await updateOpsTaskStatus(db, { opsTaskId: taskOf(lines, (task) => task.kind === "breakdown", "breakdown task").id, status: "blocked", actorUserId: hallkeeperId, note: "TEST ONLY van late" });
    const marks = await marksOf(hallPack.id);
    expect(marks).toHaveLength(2);

    // None of them is the Saloon's, though a line of it reads the same.
    const saloonPack = await compiled(saloon);
    expect(await marksOf(saloonPack.id)).toEqual([]);
    expect(await progressRecorded(saloonPack.id)).toBeUndefined();

    await db.update(schema.events).set({ status: "confirmed" }).where(eq(schema.events.id, hall.eventId));
    const again = await compiled(hall);
    expect(await marksOf(again.id)).toEqual(marks);
    expect(await progressRecorded(again.id)).toEqual({ fromPackId: hallPack.id, kept: 2, leftOnEarlierPack: 0 });
    expect(await progressRecorded(again.id, "roomFlipProgress")).toBeUndefined();
    // The Grand Hall's is the event's newest pack again: compiling is how the office chooses it.
    expect((await board(hall)).handoffPack?.pack.id).toBe(again.id);
  });

  it("takes no ticks from another layout of the same room when another room was compiled in between", async () => {
    const { hall, saloon } = await twoRooms();
    const replan = await layout({ venueId: hall.venueId, roomId: hall.roomId, userId: hall.userId, eventId: hall.eventId, headers: hall.headers });
    const markAll = async (packId: string): Promise<void> => {
      for (const task of await tasksOf(packId)) await updateOpsTaskStatus(db, { opsTaskId: task.id, status: "done", actorUserId: hall.userId });
    };
    await markAll((await compiled(hall)).id);
    await markAll((await compiled(replan)).id);
    await compiled(saloon);
    // The room's newest pack is the other layout's: that plan was set, not this one.
    const again = await compiled(hall);
    expect(await marksOf(again.id)).toEqual([]);
    expect(await progressRecorded(again.id)).toBeUndefined();
  });

  // Every pack lists every room flip of the event's running order, in the same
  // words, so its tick belongs to the event and follows it from room to room.
  it("carries a finished room flip to whichever room is compiled next", async () => {
    const { hall, saloon } = await twoRooms({ roomFlip: true });
    const isFlip = (task: TaskLine): boolean => task.kind === "room_flip";
    const hallPack = await compiled(hall);
    const hallLines = await tasksOf(hallPack.id);
    const hallkeeperId = await hallkeeperOf(hall.venueId);
    // A set-up line, a pack-down line that the Saloon's pack asks for in the same words, and the flip.
    for (const task of [taskOf(hallLines, (one) => one.kind === "setup", "set-up task"), taskOf(hallLines, (one) => one.kind === "breakdown", "breakdown task")]) {
      await updateOpsTaskStatus(db, { opsTaskId: task.id, status: "done", actorUserId: hall.userId });
    }
    await updateOpsTaskStatus(db, { opsTaskId: taskOf(hallLines, isFlip, "room flip").id, status: "in_progress", actorUserId: hallkeeperId, note: "TEST ONLY tables first" });
    const flipOf = async (packId: string) => (await marksOf(packId)).filter((mark) => mark.words.startsWith("room_flip: "));
    const started = await flipOf(hallPack.id);
    expect(started).toMatchObject([{ status: "in_progress", moves: [{ actor: hallkeeperId, note: "TEST ONLY tables first" }] }]);

    // The flip goes to the Saloon's pack with its history, and nothing else does.
    const saloonPack = await compiled(saloon);
    expect(await marksOf(saloonPack.id)).toEqual(started);
    expect(await progressRecorded(saloonPack.id)).toBeUndefined();
    expect(await progressRecorded(saloonPack.id, "roomFlipProgress")).toEqual({ fromPackId: hallPack.id, kept: 1, leftOnEarlierPack: 0 });

    // Finished there, it comes back to the Grand Hall as it was finished: from
    // the event's newest pack, not from the Grand Hall's own older one, once.
    await updateOpsTaskStatus(db, { opsTaskId: taskOf(await tasksOf(saloonPack.id), isFlip, "room flip").id, status: "done", actorUserId: hall.userId });
    const finished = await flipOf(saloonPack.id);
    expect(finished).toMatchObject([{ status: "done", moves: [{ to: "in_progress" }, { to: "done" }] }]);
    const again = await compiled(hall);
    expect(await flipOf(again.id)).toEqual(finished);
    expect((await marksOf(again.id)).map((mark) => mark.words.split(":")[0])).toEqual(["setup", "room_flip", "breakdown"]);
    expect(await progressRecorded(again.id)).toEqual({ fromPackId: hallPack.id, kept: 2, leftOnEarlierPack: 0 });
    expect(await progressRecorded(again.id, "roomFlipProgress")).toEqual({ fromPackId: saloonPack.id, kept: 1, leftOnEarlierPack: 0 });

    // A new layout of the Grand Hall is another plan, so nothing else is taken from the last one: the flip is the event's all the same.
    const replan = await layout({ venueId: hall.venueId, roomId: hall.roomId, userId: hall.userId, eventId: hall.eventId, headers: hall.headers });
    const replanned = await compiled(replan);
    expect(await marksOf(replanned.id)).toEqual(finished);
    expect(await progressRecorded(replanned.id)).toBeUndefined();
    expect(await progressRecorded(replanned.id, "roomFlipProgress")).toEqual({ fromPackId: again.id, kept: 1, leftOnEarlierPack: 0 });

    // The running order drops the flip: its mark stays where it was made, and the record says so.
    await db.delete(schema.eventPhases).where(and(eq(schema.eventPhases.eventId, hall.eventId), eq(schema.eventPhases.templateKey, "room-flip")));
    const without = await compiled(saloon);
    expect((await tasksOf(without.id)).filter(isFlip)).toEqual([]);
    expect(await progressRecorded(without.id, "roomFlipProgress")).toEqual({ fromPackId: replanned.id, kept: 0, leftOnEarlierPack: 1 });
  });

  it("keeps a room's ticks on a newly approved plan that moves nothing, when another room was compiled in between", async () => {
    const { hall, saloon } = await twoRooms();
    const hallPack = await compiled(hall);
    await updateOpsTaskStatus(db, { opsTaskId: taskOf(await tasksOf(hallPack.id), (task) => task.kind === "setup", "set-up task").id, status: "done", actorUserId: hall.userId });
    const marks = await marksOf(hallPack.id);
    // The Saloon has the same table in another place, so that the two sheets differ.
    await approveChanged({ ...hall, ...saloon }, async () => {
      await db.update(schema.placedObjects).set({ positionX: "2", coordinateWriteToken: randomUUID() }).where(eq(schema.placedObjects.id, saloon.tableId));
    });
    await compiled(saloon);
    // The lines are held against the Grand Hall's own earlier sheet, not the Saloon's.
    await approveChanged(hall, async () => {
      await db.update(schema.configurations).set({ name: "TEST ONLY dinner, renamed" }).where(eq(schema.configurations.id, hall.configId));
    });
    const again = await compiled(hall);
    expect(await marksOf(again.id)).toEqual(marks);
    expect(await progressRecorded(again.id)).toEqual({ fromPackId: hallPack.id, kept: 1, leftOnEarlierPack: 0 });
  });

  it("waits for a mark still being written when the compile reaches its task, and keeps it", async () => {
    const f = await fixture();
    const first = await f.compile();
    expect(first.statusCode, first.body).toBe(201);
    const firstPack = first.json<PackBody>().data.pack;
    const setTable = taskOf(await tasksOf(firstPack.id), (task) => task.kind === "setup", "set-up task");
    // So that the compile below makes a new pack.
    await db.update(schema.events).set({ status: "confirmed" }).where(eq(schema.events.id, f.eventId));

    // A status write as the board makes it, not yet committed: the event is
    // held for its key, then the task's row for the write.
    const writer = await observer.connect();
    let compiling: Promise<Awaited<ReturnType<typeof f.compile>>> | undefined;
    try {
      await writer.query("BEGIN");
      await writer.query("SELECT id FROM events WHERE id = $1 FOR KEY SHARE", [f.eventId]);
      await writer.query("UPDATE ops_tasks SET status = 'done', updated_at = clock_timestamp() WHERE id = $1", [setTable.id]);
      await writer.query(
        `INSERT INTO task_completion_events (ops_task_id, event_id, actor_user_id, from_status, to_status, created_at)
         VALUES ($1, $2, $3, 'todo', 'done', clock_timestamp())`, [setTable.id, f.eventId, f.userId]);
      compiling = f.compile();
      await expect.poll(async () => {
        await writer.query("SELECT pg_stat_clear_snapshot()");
        const waiting = await writer.query<{ waiting: number }>(
          "SELECT count(*)::int AS waiting FROM pg_stat_activity WHERE application_name = $1 AND wait_event_type = 'Lock'",
          [applicationName],
        );
        return waiting.rows[0]?.waiting;
      }, { timeout: 5000 }).toBe(1);
      await writer.query("COMMIT");
    } finally {
      // Nothing to undo once committed.
      await writer.query("ROLLBACK");
      writer.release();
    }
    if (compiling === undefined) throw new Error("The compile never started");
    const second = await compiling;
    expect(second.statusCode, second.body).toBe(201);
    const secondPack = second.json<PackBody>().data.pack;
    expect(secondPack.id).not.toBe(firstPack.id);
    const kept = taskOf(await tasksOf(secondPack.id), (task) => task.kind === "setup", "set-up task");
    expect(kept.status).toBe("done");
    expect(await movesOf(kept.id)).toEqual(await movesOf(setTable.id));
    expect((await board(f)).setupProgress).toMatchObject({ totalTasks: tickable(await tasksOf(secondPack.id)).length, doneTasks: 1 });
  });

  // The planner's Run of show, opened by a hallkeeper from the event: the
  // layout is already linked, so the pack is compiled against the event and
  // the event day board shows it. The events route refuses the hallkeeper a
  // link of their own, and the compiler refuses an event no link stands for,
  // so nothing the hallkeeper does widens what the event reaches.
  it("compiles a hallkeeper's pack against the event its layout is already linked to, and the board shows it", async () => {
    const f = await fixture();
    const hallkeeperId = randomUUID();
    await db.insert(schema.users).values({ id: hallkeeperId, venueId: f.venueId, email: `hallkeeper-${hallkeeperId}`, name: "TEST ONLY hallkeeper", role: "hallkeeper" });
    const hallkeeper = { authorization: `Bearer ${JSON.stringify({ id: hallkeeperId, email: `hallkeeper-${hallkeeperId}`, role: "hallkeeper", platformRole: "none", venueId: f.venueId })}` };

    const compiled = await server.inject({ method: "POST", url: `/ops/handoff-packs/from-configuration/${f.configId}`, headers: hallkeeper, payload: { eventId: f.eventId } });
    expect(compiled.statusCode, compiled.body).toBe(201);
    const pack = compiled.json<PackBody>().data.pack;
    expect((await board(f)).handoffPack?.pack.id).toBe(pack.id);

    // A link of their own is the events route's to refuse.
    const other = await layout({ venueId: f.venueId, roomId: f.roomId, userId: f.userId, eventId: f.eventId, headers: f.headers });
    await db.delete(schema.eventConfigurationLinks).where(eq(schema.eventConfigurationLinks.configurationId, other.configId));
    const linked = await server.inject({ method: "POST", url: `/events/${f.eventId}/configuration-links`, headers: hallkeeper,
      payload: { configurationId: other.configId, linkType: "source_configuration" } });
    expect(linked.statusCode, linked.body).toBe(403);
    const unlinked = await server.inject({ method: "POST", url: `/ops/handoff-packs/from-configuration/${other.configId}`, headers: hallkeeper, payload: { eventId: f.eventId } });
    expect(unlinked.statusCode, unlinked.body).toBe(409);
    expect(unlinked.json<{ code: string }>().code).toBe("EVENT_CONFIGURATION_BINDING_REQUIRED");
    expect((await board(f)).handoffPack?.pack.id).toBe(pack.id);
  });

  // The board as its pages read it, through its route. A page says in a header
  // which rooms it wants; one that says nothing, as every page from before
  // this does, gets the event's newest pack alone.
  describe("the board of an event in several rooms", () => {
    function readBoard(f: Fixture, asks?: string, headers: Record<string, string> = f.headers) {
      return server.inject({ method: "GET", url: `/events/${f.eventId}/ops-board`, headers: { ...headers, ...(asks === undefined ? {} : { [BOARD_ROOMS_HEADER]: asks }) } });
    }

    /** The board a page is answered with, read with the page's own schema. */
    async function boardAsked(f: Fixture, asks?: string): Promise<EventDayOpsBoard> {
      const answer = await readBoard(f, asks);
      expect(answer.statusCode, answer.body).toBe(200);
      return EventDayOpsBoardSchema.parse(answer.json<{ data: unknown }>().data);
    }

    function press(f: Fixture, opsTaskId: string, payload: Record<string, unknown>, asks?: string) {
      return server.inject({ method: "PATCH", url: `/ops-tasks/${opsTaskId}/status`, payload,
        headers: { ...f.headers, ...(asks === undefined ? {} : { [BOARD_ROOMS_HEADER]: asks }) } });
    }

    /** The titles of a pack's tasks of one kind, as they are stored, in its own order. */
    async function titlesOf(packId: string, kind: string): Promise<readonly string[]> {
      return (await tasksOf(packId)).filter((task) => task.kind === kind).map((task) => task.title);
    }

    async function supplierTitlesOf(packId: string): Promise<readonly string[]> {
      const rows = await db.select({ title: schema.supplierInstructions.title }).from(schema.supplierInstructions)
        .where(eq(schema.supplierInstructions.handoffPackId, packId)).orderBy(schema.supplierInstructions.sortOrder);
      return rows.map((row) => row.title);
    }

    /** The titles the board lists its tasks under, in its order. */
    function listed(shown: EventDayOpsBoard): readonly string[] {
      return shown.handoffPack?.opsTasks.map((task) => task.title) ?? [];
    }

    function roomsOf(shown: EventDayOpsBoard): readonly string[] | undefined {
      return shown.roomPacks?.map((room) => room.roomName);
    }

    /** A booking of the event in a room, inked unless `over` says otherwise. */
    async function booked(f: Fixture, spaceId: string, over: Partial<typeof schema.bookings.$inferInsert> = {}): Promise<string> {
      const id = randomUUID();
      await db.insert(schema.bookings).values({ id, venueId: f.venueId, spaceId, eventId: f.eventId, kind: "ink", title: "TEST ONLY wedding",
        startsAt: new Date("2026-12-04T16:00:00.000Z"), endsAt: new Date("2026-12-04T23:00:00.000Z"), ...over });
      return id;
    }

    it("shows every room's tasks to a page that asks, each named by its room", async () => {
      const { hall, saloon } = await twoRooms({ notes: true });
      const lecternAssetId = randomUUID();
      await db.insert(schema.assetDefinitions).values({ id: lecternAssetId, name: "TEST ONLY lectern", category: "lectern", widthM: "0.6", depthM: "0.5", heightM: "1.2", collisionType: "box" });
      await approveChanged(hall, async () => {
        await db.insert(schema.placedObjects).values({ configurationId: hall.configId, assetDefinitionId: lecternAssetId, positionX: "-4", positionY: "0", positionZ: "-3",
          coordinateSpace: "real_m_v1", coordinateWriteToken: randomUUID() });
      });
      const hallPack = await compiled(hall);
      const saloonPack = await compiled(saloon);
      // The Grand Hall has more than one line, and they stand in another order than they were written in, so that their own shows.
      expect((await titlesOf(hallPack.id, "setup")).length).toBeGreaterThan(1);
      await pool.query("UPDATE ops_tasks SET sort_order = 500 - sort_order WHERE handoff_pack_id = $1 AND kind = 'setup'", [hallPack.id]);
      const shown = await boardAsked(hall, BOARD_EVERY_ROOM);

      const expected = [
        ...(await titlesOf(hallPack.id, "setup")).map((title) => `Grand Hall: ${title}`),
        ...(await titlesOf(saloonPack.id, "setup")).map((title) => `Saloon: ${title}`),
      ];
      expect(expected).toContain("Grand Hall: Set 1 x TEST ONLY round table with 2 chairs");
      expect(listed(shown)).toEqual(expected);
      // Neither pack's supplier or breakdown tasks, which that page has no button for.
      expect(new Set(shown.handoffPack?.opsTasks.map((task) => task.kind))).toEqual(new Set(["setup"]));
      expect(shown.handoffPack?.supplierInstructions.map((line) => line.title)).toEqual([
        ...(await supplierTitlesOf(hallPack.id)).map((title) => `Grand Hall: ${title}`),
        ...(await supplierTitlesOf(saloonPack.id)).map((title) => `Saloon: ${title}`),
      ]);
      expect(shown.handoffPack?.supplierInstructions.map((line) => line.title)).toContain("Grand Hall: Load-in access notes");
      expect(shown.setupProgress).toEqual({ totalTasks: expected.length, doneTasks: 0, blockedTasks: 0, activeTasks: expected.length, percent: 0 });

      // The pack is the event's newest, whole but for those two lists, and the
      // changes and the status are that pack's.
      const newest = await getOpsHandoffPackBundle(db, saloonPack.id);
      expect(shown.handoffPack?.pack).toEqual(newest?.pack);
      expect({ ...shown.handoffPack, opsTasks: [], supplierInstructions: [] }).toEqual({ ...newest, opsTasks: [], supplierInstructions: [] });
      const plain = await boardAsked(hall);
      expect(shown.changesSinceLastHandoff).toEqual(plain.changesSinceLastHandoff);
      expect(shown.sourceStatus).toBe("ready");
      expect(shown.roomPacks).toEqual([
        { handoffPackId: hallPack.id, configId: hall.configId, roomName: "Grand Hall", version: 1, sourceLabel: "Approved configuration snapshot v2" },
        { handoffPackId: saloonPack.id, configId: saloon.configId, roomName: "Saloon", version: 1, sourceLabel: "Approved configuration snapshot v1" },
      ]);

      // A tick in each room, and the bar counts both.
      for (const packId of [hallPack.id, saloonPack.id]) {
        const task = taskOf(await tasksOf(packId), (one) => one.kind === "setup", "set-up task");
        expect((await press(hall, task.id, { status: "done" })).statusCode).toBe(200);
      }
      const after = await boardAsked(hall, BOARD_EVERY_ROOM);
      expect(after.setupProgress).toMatchObject({ totalTasks: expected.length, doneTasks: 2 });
      expect(after.handoffPack?.opsTasks.filter((task) => task.status === "done").map((task) => task.handoffPackId)).toEqual([hallPack.id, saloonPack.id]);

      // The rooms come in the venue's order, whichever was compiled last.
      await db.update(schema.spaces).set({ sortOrder: -1 }).where(eq(schema.spaces.id, saloon.roomId));
      expect(roomsOf(await boardAsked(hall, BOARD_EVERY_ROOM))).toEqual(["Saloon", "Grand Hall"]);
      // Two rooms at the same place in it come by name.
      await db.update(schema.spaces).set({ sortOrder: 0 }).where(eq(schema.spaces.id, saloon.roomId));
      expect(roomsOf(await boardAsked(hall, BOARD_EVERY_ROOM))).toEqual(["Grand Hall", "Saloon"]);
      await db.update(schema.spaces).set({ name: "Annexe" }).where(eq(schema.spaces.id, saloon.roomId));
      expect(roomsOf(await boardAsked(hall, BOARD_EVERY_ROOM))).toEqual(["Annexe", "Grand Hall"]);
    });

    it("reads each room's newest standing pack, and names no room when there is only one", async () => {
      const { hall, saloon } = await twoRooms({ notes: true });
      expect(await boardAsked(hall, BOARD_EVERY_ROOM)).toEqual({ ...await boardAsked(hall), roomPacks: [] });

      const first = await compiled(hall);
      const only = await boardAsked(hall, BOARD_EVERY_ROOM);
      expect(roomsOf(only)).toEqual(["Grand Hall"]);
      expect(listed(only)).toEqual(["Set 1 x TEST ONLY round table with 2 chairs"]);
      expect(only.handoffPack?.supplierInstructions.map((line) => line.title)).toEqual(await supplierTitlesOf(first.id));

      // Compiled again after the Saloon: one line of the Grand Hall's, from its newer pack.
      await compiled(saloon);
      const again = await compiled(hall);
      const both = await boardAsked(hall, BOARD_EVERY_ROOM);
      expect(both.handoffPack?.pack.id).toBe(again.id);
      expect(both.roomPacks?.[0]).toMatchObject({ roomName: "Grand Hall", handoffPackId: again.id, version: 2 });
      expect(listed(both)).toEqual(["Grand Hall: Set 1 x TEST ONLY round table with 2 chairs", "Saloon: Set 1 x TEST ONLY round table with 2 chairs"]);

      // A deleted layout's pack stands for nothing.
      await db.update(schema.configurations).set({ deletedAt: new Date() }).where(eq(schema.configurations.id, hall.configId));
      expect(roomsOf(await boardAsked(hall, BOARD_EVERY_ROOM))).toEqual(["Saloon"]);
    });

    it("lists a room flip once", async () => {
      const { hall, saloon } = await twoRooms({ roomFlip: true });
      await compiled(hall);
      const saloonPack = await compiled(saloon);
      const flips = async () => (await boardAsked(hall, BOARD_EVERY_ROOM)).handoffPack?.opsTasks.filter((task) => task.kind === "room_flip");

      // Both packs list it. It is the newest pack's line, where it is ticked, and the last on the board.
      const [flip, ...more] = await flips() ?? [];
      expect(more).toEqual([]);
      expect(flip).toMatchObject({ handoffPackId: saloonPack.id, title: "Grand Hall: Prepare room flip 1" });
      expect(listed(await boardAsked(hall, BOARD_EVERY_ROOM)).at(-1)).toBe("Grand Hall: Prepare room flip 1");
      expect((await boardAsked(hall, BOARD_EVERY_ROOM)).setupProgress.totalTasks).toBe(3);

      // Its phase turns the Saloon round instead, though no layout says so; then no room.
      const phase = and(eq(schema.eventPhases.eventId, hall.eventId), eq(schema.eventPhases.templateKey, "room-flip"));
      await db.update(schema.eventPhases).set({ spaceId: saloon.roomId }).where(phase);
      expect((await flips())?.map((task) => task.title)).toEqual(["Saloon: Prepare room flip 1"]);
      await db.update(schema.eventPhases).set({ spaceId: null }).where(phase);
      expect((await flips())?.map((task) => task.title)).toEqual(["Prepare room flip 1"]);
    });

    it("leaves out a room the event has moved away from", async () => {
      const { hall, saloon } = await twoRooms();
      await compiled(hall);
      const saloonPack = await compiled(saloon);
      const rooms = async (): Promise<readonly string[] | undefined> => {
        const shown = await boardAsked(hall, BOARD_EVERY_ROOM);
        // The event's newest pack is there each time, and the list holds the rooms named beside it.
        expect(shown.handoffPack?.pack.id).toBe(saloonPack.id);
        expect(shown.handoffPack?.opsTasks.map((task) => task.handoffPackId)).toEqual(shown.roomPacks?.map((room) => room.handoffPackId));
        return roomsOf(shown);
      };
      expect(await rooms()).toEqual(["Grand Hall", "Saloon"]);

      // The Diary has the event in the Saloon. In the Grand Hall it holds only
      // an interest, a booking that was cancelled, and somebody else's event.
      const inTheSaloon = await booked(hall, saloon.roomId);
      await booked(hall, hall.roomId, { kind: "prospect" });
      await booked(hall, hall.roomId, { status: "cancelled" });
      const anotherEventId = randomUUID();
      await db.insert(schema.events).values({ id: anotherEventId, venueId: hall.venueId, createdBy: hall.userId, name: "TEST ONLY lunch" });
      await booked(hall, hall.roomId, { eventId: anotherEventId });
      expect(await rooms()).toEqual(["Saloon"]);
      // One room is left, so its lines need no name before them.
      expect(listed(await boardAsked(hall, BOARD_EVERY_ROOM))).toEqual(["Set 1 x TEST ONLY round table with 2 chairs"]);

      // The running order still uses the Grand Hall.
      const phaseId = randomUUID();
      await db.insert(schema.eventPhases).values({ id: phaseId, eventId: hall.eventId, spaceId: hall.roomId, name: "Ceremony", sortOrder: 0, durationMinutes: 60 });
      expect(await rooms()).toEqual(["Grand Hall", "Saloon"]);
      await db.delete(schema.eventPhases).where(eq(schema.eventPhases.id, phaseId));
      expect(await rooms()).toEqual(["Saloon"]);

      // No booking is live any more, so the Diary says nothing of where the event is.
      await db.update(schema.bookings).set({ status: "cancelled" }).where(eq(schema.bookings.id, inTheSaloon));
      expect(await rooms()).toEqual(["Grand Hall", "Saloon"]);

      // Booked in the Grand Hall alone: the Saloon's pack is the event's newest, and stays.
      await booked(hall, hall.roomId, { startsAt: new Date("2026-12-05T16:00:00.000Z"), endsAt: new Date("2026-12-05T23:00:00.000Z") });
      expect(await rooms()).toEqual(["Grand Hall", "Saloon"]);
    });

    it("answers a layout's sheet with its own room's pack", async () => {
      const { hall, saloon } = await twoRooms({ notes: true });
      const annexe = await anotherRoom(hall, "Annexe", 2);
      const hallPack = await compiled(hall);
      await compiled(saloon);
      await updateOpsTaskStatus(db, { opsTaskId: taskOf(await tasksOf(hallPack.id), (task) => task.kind === "setup", "set-up task").id, status: "done", actorUserId: hall.userId });

      // The Grand Hall's own pack, whole and in its own words, though the Saloon's is newer.
      const sheet = await boardAsked(hall, hall.configId);
      expect(sheet.handoffPack).toEqual(await getOpsHandoffPackBundle(db, hallPack.id));
      expect(sheet.setupProgress).toMatchObject({ totalTasks: 1, doneTasks: 1, percent: 100 });
      expect(sheet.changesSinceLastHandoff.handoffPackId).toBe(hallPack.id);
      expect(sheet.sourceStatus).toBe("ready");
      expect("roomPacks" in sheet).toBe(false);

      // A room with no pack has none; no other room's stands in for it.
      const empty = await boardAsked(hall, annexe.configId);
      expect({ pack: empty.handoffPack, status: empty.sourceStatus, changes: empty.changesSinceLastHandoff.handoffPackId, total: empty.setupProgress.totalTasks })
        .toEqual({ pack: null, status: "missing_handoff", changes: null, total: 0 });
      expect("roomPacks" in empty).toBe(false);

      // Another venue's layout, one that is no layout, a deleted one, and words
      // that ask for nothing: each is answered as if nothing had been asked.
      const plain = await boardAsked(hall);
      const elsewhere = await fixture();
      await db.update(schema.configurations).set({ deletedAt: new Date() }).where(eq(schema.configurations.id, annexe.configId));
      for (const asks of [elsewhere.configId, randomUUID(), annexe.configId, "every room", `${BOARD_EVERY_ROOM}, ${BOARD_EVERY_ROOM}`, `${hall.configId}, ${hall.configId}`]) {
        expect(await boardAsked(hall, asks), asks).toEqual(plain);
      }

      // A newer layout of the same room: its pack is the room's now, and the sheet says so of itself.
      const replan = await layout({ venueId: hall.venueId, roomId: hall.roomId, userId: hall.userId, eventId: hall.eventId, headers: hall.headers });
      const newer = await compiled(replan);
      expect((await boardAsked(hall, hall.configId)).handoffPack?.pack).toMatchObject({ id: newer.id, configId: replan.configId });
    });

    // The floor ticks a flip on the event's newest pack. The Grand Hall's own pack is older, and its sheet lists the flip too.
    it("shows a room flip on a sheet as it stands for the event", async () => {
      const { hall, saloon } = await twoRooms({ roomFlip: true });
      // Dinner is cleared for the dancing: a second flip, known by its name. An event holds one step of a template.
      await db.insert(schema.eventPhases).values({ eventId: hall.eventId, spaceId: hall.roomId, name: "Turnaround", sortOrder: 3, durationMinutes: 30 });
      const hallPack = await compiled(hall);
      const flipsIn = async (packId: string) => (await tasksOf(packId)).filter((task) => task.kind === "room_flip");
      const statusesOn = async (configId: string) => (await boardAsked(hall, configId)).handoffPack?.opsTasks
        .filter((task) => task.kind === "room_flip").map((task) => [task.handoffPackId, task.title, task.status]);
      const flip = (packId: string, first: string, second: string) => [[packId, "Prepare room flip 1", first], [packId, "Prepare room flip 2", second]];
      const [early] = await flipsIn(hallPack.id);
      expect((await press(hall, early?.id ?? "", { status: "done" })).statusCode).toBe(200);
      const saloonPack = await compiled(saloon);
      expect(await statusesOn(hall.configId)).toEqual(flip(hallPack.id, "done", "todo"));

      // On the board the first is found not to be done after all, and the second is.
      const [first, second] = await flipsIn(saloonPack.id);
      expect((await press(hall, first?.id ?? "", { status: "todo" }, BOARD_EVERY_ROOM)).statusCode).toBe(200);
      const pressed = await press(hall, second?.id ?? "", { status: "done" }, BOARD_EVERY_ROOM);
      expect(pressed.statusCode, pressed.body).toBe(200);
      expect(await statusesOn(saloon.configId)).toEqual(flip(saloonPack.id, "todo", "done"));
      expect(await statusesOn(hall.configId)).toEqual(flip(hallPack.id, "todo", "done"));
      const sheet = await boardAsked(hall, hall.configId);
      expect(sheet.setupProgress).toMatchObject({ totalTasks: 3, doneTasks: 1 });
      expect(sheet.handoffPack?.opsTasks.find((task) => task.title === "Prepare room flip 2")?.updatedAt).toBe(pressed.json<{ data: { updatedAt: string } }>().data.updatedAt);
      // Only what the sheet is answered with: the older pack's own rows are as the floor left them.
      expect((await flipsIn(hallPack.id)).map((task) => task.status)).toEqual(["done", "todo"]);

      // The running order is written anew. Until the rooms are compiled again, the sheet goes on saying what the board says.
      await db.delete(schema.eventPhases).where(eq(schema.eventPhases.eventId, hall.eventId));
      expect(await statusesOn(hall.configId)).toEqual(flip(hallPack.id, "todo", "done"));
    });

    it("gives a page that asks nothing today's board", async () => {
      const { hall, saloon } = await twoRooms({ notes: true, roomFlip: true });
      await compiled(hall);
      const saloonPack = await compiled(saloon);
      const answer = await readBoard(hall);
      expect(answer.statusCode, answer.body).toBe(200);
      const { data } = answer.json<{ data: Record<string, unknown> }>();
      // Key for key: the schemas a page from before this carries refuse any other.
      expect(Object.keys(data).sort()).toEqual(["assignments", "changesSinceLastHandoff", "escalationNotes", "event", "handoffPack", "issues", "phases",
        "setupProgress", "sourceStatus", "statusUpdates", "supplierArrivals"]);
      expect(data["handoffPack"]).toEqual(await getOpsHandoffPackBundle(db, saloonPack.id));

      // The answer is another for another question, so it names both headers, and it is never kept.
      const varies = (answer.headers["vary"] ?? "").toLowerCase().split(",").map((name) => name.trim());
      expect(varies).toEqual(expect.arrayContaining([STAFF_WORDS_HEADER, BOARD_ROOMS_HEADER]));
      expect(answer.headers["cache-control"]).toBe("private, no-store");

      // What changed since the last handoff is asked elsewhere, of the event alone: the question is not heard there.
      const changes = await server.inject({ method: "GET", url: `/events/${hall.eventId}/changes-since-last-handoff`, headers: { ...hall.headers, [BOARD_ROOMS_HEADER]: hall.configId } });
      expect(changes.statusCode, changes.body).toBe(200);
      expect(changes.json<{ data: { handoffPackId: string } }>().data.handoffPackId).toBe(saloonPack.id);
    });

    it("keeps the board readable with a room name of 200 characters", async () => {
      const { hall, saloon } = await twoRooms({ notes: true, names: ["H".repeat(200), "S".repeat(200)] });
      await compiled(hall);
      await compiled(saloon);
      // boardAsked reads the body with the page's schema, which holds a title to 240 characters and a supplier line's to 200.
      const shown = await boardAsked(hall, BOARD_EVERY_ROOM);
      expect(listed(shown)).toEqual([`${"H".repeat(200)}: Set 1 x TEST ONLY round table with 2…`, `${"S".repeat(200)}: Set 1 x TEST ONLY round table with 2…`]);
      const lines = shown.handoffPack?.supplierInstructions.map((line) => line.title) ?? [];
      expect(new Set(lines)).toEqual(new Set([`${"H".repeat(199)}…`, `${"S".repeat(199)}…`]));
      expect(roomsOf(shown)).toEqual(["H".repeat(200), "S".repeat(200)]);
    });

    // The page puts the answer to a press in the row's place until its next
    // reading, so the answer names the room as the board does.
    it("answers a press with the room's name only when asked, and never fails for the name", async () => {
      const { hall, saloon } = await twoRooms({ roomFlip: true });
      const hallPack = await compiled(hall);
      const saloonPack = await compiled(saloon);
      const setTable = taskOf(await tasksOf(hallPack.id), (task) => task.kind === "setup", "set-up task");
      const plain = "Set 1 x TEST ONLY round table with 2 chairs";
      expect(setTable.title).toBe(plain);
      const titleIn = (answer: Awaited<ReturnType<typeof press>>): string => answer.json<{ data: { title: string } }>().data.title;

      // Saved, and the same press sent again under its key.
      for (let sent = 0; sent < 2; sent += 1) {
        const asked = await press(hall, setTable.id, { status: "in_progress", idempotencyKey: `press-${setTable.id}` }, BOARD_EVERY_ROOM);
        expect(asked.statusCode, asked.body).toBe(200);
        expect(asked.json<{ data: unknown }>().data).toMatchObject({ id: setTable.id, status: "in_progress", title: `Grand Hall: ${plain}` });
        expect((asked.headers["vary"] ?? "").toLowerCase()).toContain(BOARD_ROOMS_HEADER);
      }
      const shown = await boardAsked(hall, BOARD_EVERY_ROOM);
      expect(shown.handoffPack?.opsTasks.find((task) => task.id === setTable.id)?.title).toBe(`Grand Hall: ${plain}`);
      // A page that does not ask, and a sheet that asks for its layout, read the task's own words.
      expect(titleIn(await press(hall, setTable.id, { status: "todo" }))).toBe(plain);
      expect(titleIn(await press(hall, setTable.id, { status: "in_progress" }, hall.configId))).toBe(plain);
      // A flip is named as the board names it: by its phase's room, not by the pack's.
      const flip = taskOf(await tasksOf(saloonPack.id), (task) => task.kind === "room_flip", "room flip");
      expect(titleIn(await press(hall, flip.id, { status: "done" }, BOARD_EVERY_ROOM))).toBe("Grand Hall: Prepare room flip 1");

      // The task has moved on: the refusal shows it as it stands, named the same way.
      const conflicted = (asks?: string) => press(hall, setTable.id, { status: "done", expectedStatus: "blocked" }, asks);
      const refusedTitle = async (asks?: string): Promise<string> => {
        const refused = await conflicted(asks);
        expect(refused.statusCode, refused.body).toBe(409);
        const body = refused.json<{ code: string; details: { task: { title: string; status: string } } }>();
        expect({ code: body.code, status: body.details.task.status }).toEqual({ code: "TASK_STATUS_CONFLICT", status: "in_progress" });
        return body.details.task.title;
      };
      expect(await refusedTitle(BOARD_EVERY_ROOM)).toBe(`Grand Hall: ${plain}`);
      expect(await refusedTitle()).toBe(plain);

      // The rooms cannot be read once, after the tick is saved: it is still
      // answered as saved, in the task's own words, and the log says why.
      const roomsUnread = vi.spyOn(db, "selectDistinctOn");
      try {
        const unread = (): never => { throw new Error("TEST ONLY rooms unread"); };
        roomsUnread.mockImplementationOnce(unread);
        const saved = await press(hall, setTable.id, { status: "done" }, BOARD_EVERY_ROOM);
        expect(saved.statusCode, saved.body).toBe(200);
        expect(saved.json<{ data: unknown }>().data).toMatchObject({ status: "done", title: plain });
        expect(taskOf(await tasksOf(hallPack.id), (task) => task.id === setTable.id, "pressed task").status).toBe("done");
        const warnings = logLines.filter((line) => line.includes(setTable.id) && line.includes("event_day.task_room_unread"));
        expect(warnings).toHaveLength(1);
        expect(warnings[0]).not.toContain(plain);
        roomsUnread.mockImplementationOnce(unread);
        expect((await press(hall, setTable.id, { status: "todo", expectedStatus: "blocked" }, BOARD_EVERY_ROOM)).json<{ details: { task: unknown } }>().details.task)
          .toMatchObject({ status: "done", title: plain });
        expect(roomsUnread).toHaveBeenCalledTimes(2);
      } finally {
        roomsUnread.mockRestore();
      }

      // The name is the answer's alone: what is stored, and what the change feed quotes, is the task's own title.
      expect((await tasksOf(hallPack.id)).find((task) => task.id === setTable.id)?.title).toBe(plain);
      const feed = await db.select({ summary: schema.eventPlanChanges.summary }).from(schema.eventPlanChanges).where(eq(schema.eventPlanChanges.eventId, hall.eventId));
      const quoted = feed.map((change) => change.summary).filter((summary) => summary.includes(plain));
      expect(quoted).toHaveLength(4);
      expect(feed.map((change) => change.summary).join("\n")).not.toContain("Grand Hall:");

      // A tablet that has not read the board since the Grand Hall was compiled again presses the earlier pack's task.
      expect((await compiled(hall)).id).not.toBe(hallPack.id);
      expect(titleIn(await press(hall, setTable.id, { status: "todo" }, BOARD_EVERY_ROOM))).toBe(`Grand Hall: ${plain}`);
    });

    it("names no room in the answer to a press when the event has only one", async () => {
      const hall = await fixture({ roomName: "Grand Hall" });
      const only = await compiled(hall);
      const task = taskOf(await tasksOf(only.id), (one) => one.kind === "setup", "set-up task");
      const answer = await press(hall, task.id, { status: "done" }, BOARD_EVERY_ROOM);
      expect(answer.statusCode, answer.body).toBe(200);
      expect(answer.json<{ data: { title: string } }>().data.title).toBe(task.title);
    });

    it("answers nobody but the venue's own team, whatever is asked", async () => {
      const { hall, saloon } = await twoRooms();
      await compiled(hall);
      await compiled(saloon);
      const elsewhere = await fixture();
      const theirs = await hallkeeperOf(elsewhere.venueId);
      const outsider = { authorization: `Bearer ${JSON.stringify({ id: theirs, email: `${theirs}@recompile.invalid`, role: "hallkeeper", platformRole: "none", venueId: elsewhere.venueId })}` };
      for (const asks of [BOARD_EVERY_ROOM, hall.configId]) {
        const refused = await readBoard(hall, asks, outsider);
        expect(refused.statusCode, refused.body).toBe(403);
        expect(refused.body).not.toContain("Grand Hall");
        expect((await readBoard(hall, asks, {})).statusCode).toBe(401);
      }
    });
  });
});
