import { randomUUID } from "node:crypto";
import Fastify, { type FastifyInstance, type LightMyRequestResponse } from "fastify";
import { asc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool, type PoolClient } from "pg";
import { emptyEventInstructions } from "@omnitwin/types";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "../db/client.js";
import { planDocuments } from "../db/plan-schema.js";
import * as schema from "../db/schema.js";
import { declarePlanRowsWriter } from "../lib/plan-rows-guard.js";
import type { JwtUser } from "../middleware/auth.js";
import { subscribe, type EventPayload } from "../observability/event-bus.js";
import { configurationRoutes } from "../routes/configurations.js";
import { placedObjectRoutes } from "../routes/placed-objects.js";
import { withDocumentPlans } from "./helpers/document-plan.js";

// ---------------------------------------------------------------------------
// The signed-in write routes and a plan kept as one document, on the migrated
// database (T-926): the batch save, the three routes that write one piece, and
// the plan's own PATCH. The public batch is held in
// older-routes-refuse-postgres.test.ts.
//
// A plan kept as one document is changed only by its own writer. These routes
// refuse it, 409 PLAN_FORMAT_NEWER, and the test is part of the write: a plan
// can be turned into a document plan between a route's first read and its
// write. The format is named before the lock and before the revision, so
// nobody is told to wait for a review, or offered a newer version, over a plan
// these routes cannot save either way (docs/engineering/studio-bridge.md 8.1).
//
// These are the routes staff and organisers save with today. For a row plan,
// today's every plan, nothing changes: the last case writes out what the code
// before this change answers, stores and announces, and is run against that
// code as well.
//
// No route makes a document plan yet, so every case that needs one runs inside
// withDocumentPlans (helpers/document-plan.ts). A plan is "adopted" here by
// SQL of the test's own, in a transaction that holds the plan's row, as the
// document's writer will.
//
// Opt-in, disposable PostgreSQL only: the migrated platform test database.
// .env is never consulted.
// ---------------------------------------------------------------------------

const target = process.env["VENVIEWER_PLATFORM_TEST_DATABASE_URL"];
if (target !== undefined) {
  const parsed = new URL(target);
  // 55477 is the platform gate's cluster; 55476 the other hosted checks'.
  if (parsed.protocol !== "postgresql:" || parsed.hostname !== "127.0.0.1" || !["55476", "55477"].includes(parsed.port)
    || parsed.pathname !== "/venviewer_platform_test" || parsed.search || parsed.hash) {
    throw new Error("The held routes' tests require the explicit disposable platform database");
  }
}

/** Each answer as it is sent, written out here and not read from the code under test. */
const REFUSAL_TEXT = "{\"error\":\"This plan was last saved in the new planner. Open it there to change it.\",\"code\":\"PLAN_FORMAT_NEWER\"}";
const lockedText = (status: string): string =>
  `{"error":"Configuration is locked for editing in state '${status}'. Withdraw the submission to edit, or request an admin override.","code":"CONFIG_LOCKED","reviewStatus":"${status}"}`;
const conflictText = (expected: number, current: number, changedBy: string, changedAt: string): string =>
  "{\"error\":\"Layout changed on the server. Reload before saving again.\",\"code\":\"REVISION_CONFLICT\","
  + `"details":{"expectedRevision":${String(expected)},"currentRevision":${String(current)},"changedBy":${changedBy},"changedAt":${changedAt}}}`;

type PieceRow = typeof schema.placedObjects.$inferSelect;
/** What of a plan a refused write must leave as it was. */
type Standing = {
  readonly revision: number; readonly planFormat: number; readonly reviewStatus: string; readonly updatedAt: string;
  readonly name: string; readonly guestCount: number;
  readonly pieces: readonly { readonly id: string; readonly token: string; readonly x: string }[];
  readonly history: number;
};
interface Made { readonly id: string; readonly rows: readonly string[] }
interface PlanOptions { readonly pieces?: number; readonly guestPlan?: boolean; readonly reviewStatus?: string; readonly revision?: number }

/** A stand-in for an id that differs from run to run. */
const standIn = (n: number): string => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;

/** One piece's row as these routes answer it, in the order its keys are sent. */
function rowText(row: {
  readonly id: string; readonly plan: string; readonly asset: string;
  readonly position: readonly [string, string, string]; readonly rotation?: readonly [string, string, string];
  readonly scale?: string; readonly sortOrder: number; readonly metadata: string; readonly token: string;
}): string {
  const turned = row.rotation ?? ["0.00000", "0.00000", "0.00000"];
  return `{"id":"${row.id}","configurationId":"${row.plan}","assetDefinitionId":"${row.asset}",`
    + `"positionX":"${row.position[0]}","positionY":"${row.position[1]}","positionZ":"${row.position[2]}",`
    + `"rotationX":"${turned[0]}","rotationY":"${turned[1]}","rotationZ":"${turned[2]}",`
    + `"scale":"${row.scale ?? "1.000"}","sortOrder":${String(row.sortOrder)},"metadata":${row.metadata},`
    + `"coordinateSpace":"real_m_v1","coordinateWriteToken":"${row.token}"}`;
}

describe.skipIf(target === undefined)("the signed-in write routes and a plan kept as one document, on migrated PostgreSQL", () => {
  const applicationName = `older_routes_held_${randomUUID()}`;
  let pool: Pool;
  let db: Database;
  let server: FastifyInstance;
  let unsubscribe: (() => void) | undefined;
  const heard: EventPayload<"layout.changed">[] = [];
  const venueId = randomUUID();
  const spaceId = randomUUID();
  const chairId = randomUUID();
  const tableId = randomUUID();

  const person = (name: string, role: string, at: string | null, platformRole: "none" | "admin" = "none"): JwtUser => {
    const id = randomUUID();
    return { id, email: `${id}@held.invalid`, name: `TEST ONLY held routes ${name}`, role, platformRole, venueId: at };
  };
  const owner = person("owner", "planner", null);
  const staff = person("staff", "staff", venueId);
  const venueAdmin = person("venue admin", "admin", venueId);
  const platformAdmin = person("platform admin", "planner", null, "admin");
  const stranger = person("stranger", "planner", null);

  const piece = (configurationId: string, index: number): typeof schema.placedObjects.$inferInsert => ({
    configurationId, assetDefinitionId: chairId,
    positionX: String(1 + index), positionY: "0", positionZ: "2",
    sortOrder: index, coordinateWriteToken: randomUUID(),
  });
  const sent = (index: number) => ({ assetDefinitionId: chairId, positionX: 1 + index, positionY: 0, positionZ: 3, sortOrder: index });

  const planValues = (options: PlanOptions, name: string): typeof schema.configurations.$inferInsert => ({
    id: randomUUID(), venueId, spaceId, name, layoutStyle: "custom",
    userId: options.guestPlan === true ? null : owner.id, isPublicPreview: options.guestPlan === true,
    visibility: options.guestPlan === true ? "public" : "private",
    ...(options.reviewStatus === undefined ? {} : { reviewStatus: options.reviewStatus }),
    ...(options.revision === undefined ? {} : { revision: options.revision }),
  });

  /** A row plan, today's kind, written as today's code writes one: it names no format. The owner's, unless a visitor's. */
  async function rowPlan(options: PlanOptions = {}): Promise<Made> {
    const [plan] = await db.insert(schema.configurations).values(planValues(options, "TEST ONLY row plan")).returning({ id: schema.configurations.id });
    if (plan === undefined) throw new Error("The row plan was not made");
    const count = options.pieces ?? 0;
    const rows = count === 0 ? [] : await db.insert(schema.placedObjects)
      .values(Array.from({ length: count }, (_, index) => piece(plan.id, index))).returning({ id: schema.placedObjects.id });
    return { id: plan.id, rows: rows.map((row) => row.id) };
  }

  /** A document plan as its writer will leave one: format 2, its stored document, its rows written under the writer's declaration. */
  async function documentPlan(options: PlanOptions = {}): Promise<Made> {
    return db.transaction(async (tx) => {
      await declarePlanRowsWriter(tx, "document");
      const [plan] = await tx.insert(schema.configurations)
        .values({ ...planValues(options, "TEST ONLY document plan"), planFormat: 2 }).returning({ id: schema.configurations.id });
      if (plan === undefined) throw new Error("The document plan was not made");
      await tx.insert(planDocuments).values({
        configurationId: plan.id, schema: "plan-document.v1", document: { pieces: [] }, contentDigest: "a".repeat(64), updatedBy: owner.id,
      });
      const rows = await tx.insert(schema.placedObjects)
        .values(Array.from({ length: options.pieces ?? 2 }, (_, index) => piece(plan.id, index))).returning({ id: schema.placedObjects.id });
      return { id: plan.id, rows: rows.map((row) => row.id) };
    });
  }

  async function standing(planId: string): Promise<Standing> {
    const found = await pool.query<Standing>(
      `SELECT c.revision, c.plan_format AS "planFormat", c.review_status AS "reviewStatus", c.updated_at::text AS "updatedAt",
              c.name, c.guest_count AS "guestCount",
              (SELECT coalesce(json_agg(json_build_object('id', p.id, 'token', p.coordinate_write_token, 'x', p.position_x::text)
                                        ORDER BY p.sort_order, p.id), '[]'::json)
                 FROM placed_objects p WHERE p.configuration_id = c.id) AS pieces,
              (SELECT count(*)::int FROM configuration_layout_revisions h WHERE h.configuration_id = c.id) AS history
         FROM configurations c WHERE c.id = $1`,
      [planId],
    );
    const plan = found.rows[0];
    if (plan === undefined) throw new Error("The plan is not there");
    return plan;
  }

  const rowsOf = (configurationId: string): Promise<PieceRow[]> =>
    db.select().from(schema.placedObjects).where(eq(schema.placedObjects.configurationId, configurationId))
      .orderBy(asc(schema.placedObjects.sortOrder), asc(schema.placedObjects.id));

  type Method = "GET" | "POST" | "PATCH" | "DELETE";
  function ask(who: JwtUser, method: Method, path: string, payload?: object): Promise<LightMyRequestResponse> {
    return server.inject({
      method, url: `/configurations/${path}`, headers: { authorization: `Bearer ${JSON.stringify(who)}` },
      ...(payload === undefined ? {} : { payload }),
    });
  }
  const batch = (who: JwtUser, planId: string, expectedRevision: number, objects: readonly object[]): Promise<LightMyRequestResponse> =>
    ask(who, "POST", `${planId}/objects/batch`, { expectedRevision, objects });

  /** The three routes that write one piece, each as the planner sends it to a plan that has one. */
  const PIECE_WRITES: readonly { readonly name: string; readonly send: (who: JwtUser, plan: Made) => Promise<LightMyRequestResponse> }[] = [
    { name: "adding a piece", send: (who, plan) => ask(who, "POST", `${plan.id}/objects`, sent(5)) },
    { name: "changing a piece", send: (who, plan) => ask(who, "PATCH", `${plan.id}/objects/${String(plan.rows[0])}`, { positionX: 9, metadata: { displayLabel: "Moved" } }) },
    { name: "taking a piece away", send: (who, plan) => ask(who, "DELETE", `${plan.id}/objects/${String(plan.rows[0])}`) },
  ];
  /** A save of Event details from a sheet that opened with nothing in it: what it opened with goes beside what it saves. */
  const detailsSaved = (accessNotes: string): object => ({ metadata: { instructions: { ...emptyEventInstructions(), accessNotes } }, instructionsBase: emptyEventInstructions() });

  /** Every write these routes make of a plan's rows or of its guest count. */
  const HELD_WRITES: typeof PIECE_WRITES = [
    { name: "the batch save", send: (who, plan) => batch(who, plan.id, 1, [sent(0), sent(1)]) },
    ...PIECE_WRITES,
    { name: "a guest count", send: (who, plan) => ask(who, "PATCH", plan.id, { guestCount: 60 }) },
    { name: "a guest count beside a name", send: (who, plan) => ask(who, "PATCH", plan.id, { name: "TEST ONLY renamed", guestCount: 60 }) },
    // Event details are merged onto what is stored, in a loop and a transaction of their own: the format is named there too.
    { name: "a guest count beside the event's details", send: (who, plan) => ask(who, "PATCH", plan.id, { guestCount: 60, ...detailsSaved("By the side door") }) },
  ];

  /** The events told of a plan so far, once whatever was emitted has been handed on. */
  async function toldOf(planId: string): Promise<EventPayload<"layout.changed">[]> {
    await new Promise((resolve) => { setImmediate(resolve); });
    return heard.filter((event) => event.configId === planId);
  }

  /** Waits until one session of this file's pool is waiting on a lock that `blockerPid` holds. */
  async function waitingOn(blockerPid: number, what: string): Promise<void> {
    for (let attempt = 0; ; attempt += 1) {
      const { rows } = await pool.query<{ pid: number }>(
        `SELECT pid FROM pg_stat_activity
          WHERE application_name = $1 AND wait_event_type = 'Lock' AND $2 = ANY(pg_blocking_pids(pid))`,
        [applicationName, blockerPid],
      );
      if (rows.length === 1) return;
      if (rows.length > 1) throw new Error("More than one session waited on the holder");
      if (attempt >= 280) throw new Error(`${what} never waited on the plan's row`);
      await new Promise((resolve) => { setTimeout(resolve, 25); });
    }
  }

  /**
   * Holds a plan's row as a writer of it does, starts `started`, and once that
   * is waiting on the row runs `meanwhile` in the holder's transaction and
   * commits it. So `meanwhile` is committed after whatever the route read
   * without the row, and before the statement of it that needs the row.
   */
  async function whileItWaits(planId: string, what: string, started: () => Promise<LightMyRequestResponse>, meanwhile: string): Promise<LightMyRequestResponse> {
    const holder: PoolClient = await pool.connect();
    try {
      await holder.query("BEGIN");
      const pid = (await holder.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows[0]?.pid;
      if (pid === undefined) throw new Error("The holder has no session id");
      await holder.query("SELECT id FROM configurations WHERE id = $1 FOR UPDATE", [planId]);
      const settled = started().then(
        (value) => ({ ok: true as const, value }),
        (error: unknown) => ({ ok: false as const, error }),
      );
      try {
        await waitingOn(pid, what);
        await holder.query(meanwhile, [planId]);
        await holder.query("COMMIT");
      } catch (error) {
        await holder.query("ROLLBACK");
        await settled;
        throw error;
      }
      const outcome = await settled;
      if (!outcome.ok) throw outcome.error;
      return outcome.value;
    } finally {
      holder.release();
    }
  }

  /** The plan becomes a document plan, and nothing else of it moves: not its revision, not its review. */
  const ADOPTED = "UPDATE configurations SET plan_format = 2 WHERE id = $1";

  function expectRefused(answer: LightMyRequestResponse, what: string): void {
    expect(answer.statusCode, `${what}: ${answer.body}`).toBe(409);
    expect(answer.body, what).toBe(REFUSAL_TEXT);
    // A conflict carries the plan's revision to reload from; this answer offers no such choice.
    expect(answer.headers["etag"], what).toBeUndefined();
  }

  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    // withDocumentPlans holds one connection while a case runs; a racing case holds a second, the write it races two
    // more in turn, and the look at who is waiting a fifth.
    pool = new Pool({ connectionString: target, application_name: applicationName, max: 8,
      options: "-c statement_timeout=10000 -c lock_timeout=8000" });
    expect((await pool.query<{ name: string }>("SELECT current_database() AS name")).rows[0]?.name).toBe("venviewer_platform_test");
    db = drizzle(pool, { schema });
    await db.insert(schema.venues).values({ id: venueId, name: "TEST ONLY held routes venue", slug: venueId, address: "Disposable fixture" });
    await db.insert(schema.spaces).values({ id: spaceId, venueId, name: "Room", slug: "room", widthM: "20", lengthM: "20", heightM: "4",
      floorPlanOutline: [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 20 }, { x: 0, y: 20 }] });
    await db.insert(schema.users).values([owner, staff, venueAdmin, platformAdmin, stranger]);
    await db.insert(schema.assetDefinitions).values([
      { id: chairId, name: "TEST ONLY chair", category: "chair", widthM: "0.5", depthM: "0.5", heightM: "0.9" },
      { id: tableId, name: "TEST ONLY table", category: "table", widthM: "1.8", depthM: "1.8", heightM: "0.75" },
    ]);
    unsubscribe = subscribe("layout.changed", { name: "older-routes-held-test", handle: (event) => { heard.push(event); } });
    // Registered as the API registers them.
    server = Fastify();
    await server.register(configurationRoutes, { db, prefix: "/configurations" });
    await server.register(placedObjectRoutes, { db, prefix: "/configurations/:configId/objects" });
    await server.ready();
  }, 60_000);

  afterAll(async () => {
    unsubscribe?.();
    await server?.close();
    await pool?.end();
  });

  it("each signed-in write of a plan's rows, and of its guest count, refuses a document plan", async () => {
    await withDocumentPlans(pool, async () => {
      const plan = await documentPlan({ pieces: 2 });
      const before = await standing(plan.id);
      expect(before).toMatchObject({ revision: 1, planFormat: 2, reviewStatus: "draft", guestCount: 0, history: 0 });
      expect(before.pieces).toHaveLength(2);

      // Whoever asks: the plan's owner, the venue's staff and administrator, and the platform's.
      for (const who of [owner, staff, venueAdmin, platformAdmin]) {
        for (const { name, send } of HELD_WRITES) expectRefused(await send(who, plan), `${name}, by ${who.name}`);
      }
      // A save that would change no row and one that would empty the plan; and one from a revision that is not the
      // plan's, which is not sent to reload a plan it cannot save.
      const first = before.pieces[0];
      if (first === undefined) throw new Error("The document plan has no piece");
      expectRefused(await batch(owner, plan.id, 1, [{ ...sent(0), id: first.id, positionX: Number(first.x) }]), "a save of a piece where it stands");
      expectRefused(await batch(owner, plan.id, 1, []), "a save of nothing");
      for (const expectedRevision of [2, 7]) expectRefused(await batch(owner, plan.id, expectedRevision, [sent(0)]), `a save from revision ${String(expectedRevision)}`);
      // A guest count that is the one the plan has is refused like any other: what is stored is not looked at.
      expectRefused(await ask(owner, "PATCH", plan.id, { guestCount: 0 }), "the guest count it has");

      // Nothing of the plan moved, and nothing was said of it.
      expect(await standing(plan.id)).toEqual(before);
      expect(await toldOf(plan.id)).toEqual([]);

      // What is wrong with the request itself is still said first; and somebody the plan is closed to is told only that.
      expect((await ask(owner, "POST", `${plan.id}/objects/batch`, { objects: [] })).statusCode).toBe(400);
      expect((await ask(owner, "PATCH", plan.id, { guestCount: -1 })).statusCode).toBe(400);
      for (const { name, send } of HELD_WRITES) {
        const answer = await send(stranger, plan);
        expect([answer.statusCode, answer.json<unknown>()], name).toEqual([403, { error: "Insufficient permissions", code: "FORBIDDEN" }]);
      }
    });
  });

  it("an adoption that commits between a route's check and its write is refused by the write", async () => {
    await withDocumentPlans(pool, async () => {
      // A plan with nothing on it, saved with nothing: no row is touched, so the database's row guard has nothing to
      // refuse, and only the write's own test stands between this save and a new revision.
      const empty = await rowPlan();
      const emptyBefore = await standing(empty.id);
      expectRefused(await whileItWaits(empty.id, "The save", () => batch(owner, empty.id, 1, []), ADOPTED), "a save of nothing");
      expect(await standing(empty.id)).toEqual({ ...emptyBefore, planFormat: 2 });

      // Every other write, each on a plan of its own. The adoption leaves the plan's revision and its review where the
      // route read them, so the format is all that tells the write the plan is no longer its to change.
      for (const { name, send } of HELD_WRITES) {
        const plan = await rowPlan({ pieces: 2 });
        const before = await standing(plan.id);
        expect(before.planFormat, name).toBe(1);
        expectRefused(await whileItWaits(plan.id, name, () => send(owner, plan), ADOPTED), name);
        expect(await standing(plan.id), name).toEqual({ ...before, planFormat: 2 });
        expect(await toldOf(plan.id), name).toEqual([]);
      }

      // A visitor's plan, saved by the venue without saying it read the notes: that save holds the plan's row before
      // its write, and the write still tests the format.
      const visitors = await rowPlan({ guestPlan: true, pieces: 1 });
      const visitorsBefore = await standing(visitors.id);
      expectRefused(await whileItWaits(visitors.id, "The venue's save", () => batch(staff, visitors.id, 1, [sent(0)]), ADOPTED), "a visitor's plan");
      expect(await standing(visitors.id)).toEqual({ ...visitorsBefore, planFormat: 2 });
    });
  }, 40_000);

  it("the format is named before the lock and before the revision, by the check and by the write", async () => {
    await withDocumentPlans(pool, async () => {
      // A document plan the venue is reviewing, whose owner the review holds back: a write these routes could never
      // make is not said to be waiting for that review, whatever revision it comes from.
      const reviewed = await documentPlan({ reviewStatus: "submitted", revision: 4 });
      const reviewedBefore = await standing(reviewed.id);
      for (const { name, send } of HELD_WRITES) {
        for (const who of [owner, venueAdmin]) expectRefused(await send(who, reviewed), `${name}, in review`);
      }
      for (const expectedRevision of [4, 9]) expectRefused(await batch(owner, reviewed.id, expectedRevision, [sent(0)]), "a save, in review");
      expect(await standing(reviewed.id)).toEqual(reviewedBefore);
      // The lock still holds what these routes could otherwise write, and what they read is answered as before.
      const renamed = await ask(owner, "PATCH", reviewed.id, { name: "TEST ONLY renamed" });
      expect([renamed.statusCode, renamed.body]).toEqual([409, lockedText("submitted")]);
      const read = await ask(owner, "GET", `${reviewed.id}/objects`);
      expect([read.statusCode, read.body]).toEqual([409, lockedText("submitted")]);
      // And it tells nobody more of a plan that is closed to them.
      const closed = await ask(stranger, "PATCH", reviewed.id, { guestCount: 60 });
      expect([closed.statusCode, closed.json<{ code: string }>().code]).toEqual([403, "FORBIDDEN"]);

      // At the write: while it waited the plan was adopted, sent for review and saved on by its new writer.
      for (const { name, send } of HELD_WRITES) {
        const plan = await rowPlan({ pieces: 1 });
        const before = await standing(plan.id);
        expectRefused(await whileItWaits(plan.id, name, () => send(owner, plan),
          "UPDATE configurations SET plan_format = 2, review_status = 'submitted', revision = revision + 1 WHERE id = $1"), name);
        expect(await standing(plan.id), name).toEqual({ ...before, planFormat: 2, reviewStatus: "submitted", revision: 2 });
      }
    });
  }, 40_000);

  it("a document plan's Event details are answered for the plan's format and its lock before their own words", async () => {
    await withDocumentPlans(pool, async () => {
      const stored = { ...emptyEventInstructions(), accessNotes: "By the front door" };
      const withDetails = async (reviewStatus: string): Promise<string> => {
        const plan = await documentPlan({ reviewStatus, pieces: 1 });
        await pool.query("UPDATE configurations SET metadata = $2 WHERE id = $1", [plan.id, JSON.stringify({ instructions: stored })]);
        return plan.id;
      };
      // An open page from before the base existed, and a sheet whose copy of the same line is not the stored one: on their
      // own, 428 to reload and 409 to choose between the two.
      const noBase = { metadata: { instructions: { ...emptyEventInstructions(), accessNotes: "By the side door" } } };
      const clash = { ...noBase, instructionsBase: { ...emptyEventInstructions(), accessNotes: "By the lift" } };
      const codeOf = (answer: LightMyRequestResponse): unknown => [answer.statusCode, answer.json<{ code: string }>().code];

      const open = await withDetails("draft");
      const before = await standing(open);
      expect(codeOf(await ask(owner, "PATCH", open, noBase))).toEqual([428, "INSTRUCTIONS_BASE_REQUIRED"]);
      expect(codeOf(await ask(owner, "PATCH", open, clash))).toEqual([409, "INSTRUCTIONS_CHANGED"]);
      // With a guest count neither a reload nor a choice would let the save through: it could never be made here.
      for (const details of [noBase, clash]) expectRefused(await ask(owner, "PATCH", open, { guestCount: 60, ...details }), "a guest count beside the event's details");

      // And while a review holds the plan nobody is sent to reload, or to choose between two texts, for a save the
      // review refuses either way.
      const held = await withDetails("submitted");
      const heldBefore = await standing(held);
      for (const details of [noBase, clash]) {
        const answer = await ask(owner, "PATCH", held, details);
        expect([answer.statusCode, answer.body]).toEqual([409, lockedText("submitted")]);
        expectRefused(await ask(owner, "PATCH", held, { guestCount: 60, ...details }), "a guest count beside the event's details, in review");
        // Whoever may write through the review is told of the details themselves.
        expect(codeOf(await ask(venueAdmin, "PATCH", held, details))).toEqual(details === noBase ? [428, "INSTRUCTIONS_BASE_REQUIRED"] : [409, "INSTRUCTIONS_CHANGED"]);
      }
      expect([await standing(open), await standing(held)]).toEqual([before, heldBefore]);
    });
  }, 40_000);

  it("without a guest count a document plan's PATCH is not refused", async () => {
    await withDocumentPlans(pool, async () => {
      // What is not in the document is the plan's own row's, whichever way the plan is kept: its name, its state, its
      // picture, its instructions.
      const plan = await documentPlan({ pieces: 1 });
      const before = await standing(plan.id);
      const edits = {
        name: "TEST ONLY renamed", state: "published", layoutStyle: "dinner-rounds", visibility: "private",
        thumbnailUrl: "data:image/png;base64,iVBORw0KGgo=", metadata: { instructions: { accessNotes: "By the side door" } },
      };
      const answer = await ask(owner, "PATCH", plan.id, { ...edits, ...detailsSaved("By the side door") });
      expect(answer.statusCode, answer.body).toBe(200);
      expect(answer.json<{ data: object }>().data).toMatchObject({ id: plan.id, ...edits, guestCount: 0, revision: 1 });
      expect(await standing(plan.id)).toEqual({ ...before, name: "TEST ONLY renamed", updatedAt: expect.any(String) as string });
      // Event details alone, which are merged onto what is stored, and answered without the columns the API keeps for itself.
      const again = await ask(staff, "PATCH", plan.id, { metadata: { instructions: { ...emptyEventInstructions(), accessNotes: "By the side door", specialInstructions: "TEST ONLY candles" } },
        instructionsBase: { ...emptyEventInstructions(), accessNotes: "By the side door" } });
      expect(again.statusCode, again.body).toBe(200);
      expect(again.json<{ data: object }>().data).toMatchObject({ metadata: { instructions: { accessNotes: "By the side door", specialInstructions: "TEST ONLY candles" } } });
      for (const own of ["planFormat", "removals", "notesRemovedAt"]) expect(again.json<{ data: object }>().data, own).not.toHaveProperty(own);

      // So is one that waits out an adoption: it changes nothing the document holds.
      const adopted = await rowPlan({ pieces: 1 });
      const late = await whileItWaits(adopted.id, "The new name", () => ask(owner, "PATCH", adopted.id, { name: "TEST ONLY renamed" }), ADOPTED);
      expect(late.statusCode, late.body).toBe(200);
      expect(await standing(adopted.id)).toMatchObject({ planFormat: 2, name: "TEST ONLY renamed", guestCount: 0, revision: 1 });

      // And it still waits for a review begun meanwhile, which is the reason it is given.
      const held = await rowPlan();
      const taken = await whileItWaits(held.id, "The new name", () => ask(owner, "PATCH", held.id, { name: "TEST ONLY renamed" }),
        "UPDATE configurations SET plan_format = 2, review_status = 'under_review' WHERE id = $1");
      expect([taken.statusCode, taken.body]).toEqual([409, lockedText("under_review")]);
      expect((await standing(held.id)).name).toBe("TEST ONLY row plan");
    });
  }, 40_000);

  it("a row plan is written, answered and announced exactly as before", async () => {
    await withDocumentPlans(pool, async () => {
      // Every text below is what the code before this change answers, worked out from that code and written out here;
      // the hosted checks run this case against that code as well. What differs from run to run (the ids the test and
      // the database make, and each write's token) is put to a stand-in first.
      const plan = await rowPlan();
      const first = randomUUID();
      const names = new Map<string, string>([[plan.id, standIn(0xa)], [chairId, standIn(0xc)], [tableId, standIn(0xd)]]);
      const named = (text: string): string => [...names].reduce((said, [actual, stand]) => said.replaceAll(actual, stand), text);
      let piecesNamed = 0;
      let tokensNamed = 0;
      /** Names each row of an answer (pieces from 1, tokens from 0xf1), in the order they first appear. */
      const nameRows = (rows: readonly PieceRow[]): void => {
        for (const row of rows) {
          if (!names.has(row.id)) {
            piecesNamed += 1;
            names.set(row.id, standIn(piecesNamed));
          }
          if (names.has(row.coordinateWriteToken)) continue;
          names.set(row.coordinateWriteToken, standIn(0xf1 + tokensNamed));
          tokensNamed += 1;
        }
      };
      const [PLAN, CHAIR, TABLE] = [standIn(0xa), standIn(0xc), standIn(0xd)];

      // --- The batch save ---
      const one = await batch(owner, plan.id, 1, [
        { newId: first, assetDefinitionId: tableId, positionX: 3.25, positionY: 0, positionZ: 4.5, rotationY: 1.5707963, sortOrder: 0, metadata: { grouped: true, label: "Table 1" } },
        { assetDefinitionId: chairId, positionX: 12.3456, positionY: 0.75, positionZ: 7, rotationX: 0.1, rotationZ: 3.14159265, scale: 1.25, sortOrder: 1 },
      ]);
      expect(one.statusCode, one.body).toBe(200);
      const savedOne = one.json<{ data: { objects: PieceRow[]; revision: number } }>().data;
      nameRows(savedOne.objects);
      expect(named(one.body)).toBe(`{"data":{"objects":[${[
        rowText({ id: standIn(1), plan: PLAN, asset: TABLE, position: ["3.250", "0.000", "4.500"], rotation: ["0.00000", "1.57080", "0.00000"],
          sortOrder: 0, metadata: "{\"label\":\"Table 1\",\"grouped\":true}", token: standIn(0xf1) }),
        rowText({ id: standIn(2), plan: PLAN, asset: CHAIR, position: ["12.346", "0.750", "7.000"], rotation: ["0.10000", "0.00000", "3.14159"],
          scale: "1.250", sortOrder: 1, metadata: "null", token: standIn(0xf2) }),
      ].join(",")}],"revision":2}}`);
      expect(one.headers["etag"]).toBe("\"configuration:2\"");

      // A second save: the table moved and relabelled, the chair left out, one new.
      const two = await batch(owner, plan.id, 2, [
        { id: first, assetDefinitionId: tableId, positionX: 8, positionY: 0, positionZ: 4.5, rotationY: 1.5707963, sortOrder: 0, metadata: { label: "Table 1", grouped: true, seats: 10 } },
        { assetDefinitionId: chairId, positionX: 1, positionY: 0, positionZ: 1, sortOrder: 3 },
      ]);
      expect(two.statusCode, two.body).toBe(200);
      const savedTwo = two.json<{ data: { objects: PieceRow[]; revision: number } }>().data;
      nameRows(savedTwo.objects);
      expect(named(two.body)).toBe(`{"data":{"objects":[${[
        rowText({ id: standIn(1), plan: PLAN, asset: TABLE, position: ["8.000", "0.000", "4.500"], rotation: ["0.00000", "1.57080", "0.00000"],
          sortOrder: 0, metadata: "{\"label\":\"Table 1\",\"seats\":10,\"grouped\":true}", token: standIn(0xf3) }),
        rowText({ id: standIn(3), plan: PLAN, asset: CHAIR, position: ["1.000", "0.000", "1.000"], sortOrder: 3, metadata: "null", token: standIn(0xf4) }),
      ].join(",")}],"revision":3}}`);
      expect(two.headers["etag"]).toBe("\"configuration:3\"");
      expect(await rowsOf(plan.id)).toEqual(savedTwo.objects);

      // Its history: one entry for each save, holding what the save answered, and who saved. The room is told once for each.
      const history = await db.select().from(schema.configurationLayoutRevisions)
        .where(eq(schema.configurationLayoutRevisions.configurationId, plan.id)).orderBy(asc(schema.configurationLayoutRevisions.revision));
      expect(history.map(({ revision, source, actorUserId, coordinateSpace, payload }) => ({ revision, source, actorUserId, coordinateSpace, payload }))).toEqual([
        { revision: 2, source: "authenticated_batch", actorUserId: owner.id, coordinateSpace: "real_m_v1", payload: { objectCount: 2, objects: savedOne.objects } },
        { revision: 3, source: "authenticated_batch", actorUserId: owner.id, coordinateSpace: "real_m_v1", payload: { objectCount: 2, objects: savedTwo.objects } },
      ]);
      const told = [
        { configId: plan.id, revision: 2, actorUserId: owner.id, source: "authenticated_batch" },
        { configId: plan.id, revision: 3, actorUserId: owner.id, source: "authenticated_batch" },
      ];
      expect((await toldOf(plan.id)).map(({ at: _at, ...event }) => event)).toEqual(told);

      // A save from a revision that has passed: the conflict, with who made the newer one and when.
      const stale = await batch(owner, plan.id, 2, [sent(0)]);
      expect([stale.statusCode, stale.body]).toEqual([409, conflictText(2, 3, `{"userId":"${owner.id}","name":"${owner.name}"}`, `"${String(history[1]?.createdAt.toISOString())}"`)]);
      expect(stale.headers["etag"]).toBe("\"configuration:3\"");
      // One overtaken between its read and its write: the same conflict, from the branch where no row was written.
      const overtaken = await whileItWaits(plan.id, "The save", () => batch(owner, plan.id, 3, [sent(0)]), "UPDATE configurations SET revision = revision + 1 WHERE id = $1");
      expect([overtaken.statusCode, overtaken.body]).toEqual([409, conflictText(3, 4, "null", "null")]);
      expect(overtaken.headers["etag"]).toBe("\"configuration:4\"");

      // --- One piece at a time: none of the three moves the plan's revision, its history or the room ---
      const added = await ask(owner, "POST", `${plan.id}/objects`, { assetDefinitionId: chairId, positionX: 6.5, positionY: 0, positionZ: 2.125, rotationY: -0.5, sortOrder: 4, metadata: { seat: 3 } });
      expect(added.statusCode, added.body).toBe(201);
      const addedRow = added.json<{ data: PieceRow }>().data;
      nameRows([addedRow]);
      expect(named(added.body)).toBe(`{"data":${rowText({ id: standIn(4), plan: PLAN, asset: CHAIR, position: ["6.500", "0.000", "2.125"],
        rotation: ["0.00000", "-0.50000", "0.00000"], sortOrder: 4, metadata: "{\"seat\":3}", token: standIn(0xf5) })}}`);
      const moved = await ask(owner, "PATCH", `${plan.id}/objects/${addedRow.id}`, { positionX: 7, metadata: { seat: 4 } });
      expect(moved.statusCode, moved.body).toBe(200);
      nameRows([moved.json<{ data: PieceRow }>().data]);
      expect(named(moved.body)).toBe(`{"data":${rowText({ id: standIn(4), plan: PLAN, asset: CHAIR, position: ["7.000", "0.000", "2.125"],
        rotation: ["0.00000", "-0.50000", "0.00000"], sortOrder: 4, metadata: "{\"seat\":4}", token: standIn(0xf6) })}}`);
      // A change that leaves the piece where it stands keeps its write token.
      const turned = await ask(owner, "PATCH", `${plan.id}/objects/${addedRow.id}`, { rotationY: 1 });
      expect(named(turned.body)).toBe(`{"data":${rowText({ id: standIn(4), plan: PLAN, asset: CHAIR, position: ["7.000", "0.000", "2.125"],
        rotation: ["0.00000", "1.00000", "0.00000"], sortOrder: 4, metadata: "{\"seat\":4}", token: standIn(0xf6) })}}`);
      const removed = await ask(owner, "DELETE", `${plan.id}/objects/${addedRow.id}`);
      expect([removed.statusCode, removed.body]).toEqual([204, ""]);
      expect(await rowsOf(plan.id)).toEqual(savedTwo.objects);
      const gone = await ask(owner, "PATCH", `${plan.id}/objects/${addedRow.id}`, { positionX: 7 });
      expect([gone.statusCode, gone.body]).toEqual([404, "{\"error\":\"Placed object not found\",\"code\":\"NOT_FOUND\"}"]);
      expect(await standing(plan.id)).toMatchObject({ revision: 4, planFormat: 1, history: 2 });
      expect(await toldOf(plan.id)).toHaveLength(2);

      // --- The plan's own PATCH, with a guest count and without ---
      const counted = await ask(owner, "PATCH", plan.id, { name: "TEST ONLY counted", guestCount: 60 });
      expect(counted.statusCode, counted.body).toBe(200);
      expect(counted.headers["etag"]).toBe("\"configuration:4\"");
      expect(counted.json<{ data: object }>().data).toMatchObject({ id: plan.id, name: "TEST ONLY counted", guestCount: 60, revision: 4, reviewStatus: "draft" });
      const renamed = await ask(staff, "PATCH", plan.id, { name: "TEST ONLY renamed" });
      expect(renamed.statusCode, renamed.body).toBe(200);
      expect(await standing(plan.id)).toMatchObject({ name: "TEST ONLY renamed", guestCount: 60, revision: 4, planFormat: 1, history: 2 });

      // --- A review: begun while each write waited, and then met at the first read. The owner is told, by every one. ---
      const table: Made = { id: plan.id, rows: [first] };
      const writes = [{ name: "the batch save", send: (who: JwtUser) => batch(who, plan.id, 4, [sent(0)]) }, ...HELD_WRITES.slice(1), { name: "a name", send: (who: JwtUser) => ask(who, "PATCH", plan.id, { name: "TEST ONLY late" }) }];
      const beforeReview = await rowsOf(plan.id);
      for (const { name, send } of writes) {
        const taken = await whileItWaits(plan.id, name, () => send(owner, table), "UPDATE configurations SET review_status = 'submitted' WHERE id = $1");
        expect([taken.statusCode, taken.body], name).toEqual([409, lockedText("submitted")]);
        const heldBack = await send(owner, table);
        expect([heldBack.statusCode, heldBack.body], name).toEqual([409, lockedText("submitted")]);
        await pool.query("UPDATE configurations SET review_status = 'draft' WHERE id = $1", [plan.id]);
      }
      expect(await rowsOf(plan.id)).toEqual(beforeReview);
      expect(await standing(plan.id)).toMatchObject({ name: "TEST ONLY renamed", guestCount: 60, revision: 4, history: 2 });
      expect((await toldOf(plan.id)).map(({ at: _at, ...event }) => event)).toEqual(told);

      // The venue's own administrator is not held back by it, and writes as ever.
      await pool.query("UPDATE configurations SET review_status = 'approved' WHERE id = $1", [plan.id]);
      expect((await ask(venueAdmin, "PATCH", plan.id, { guestCount: 61 })).statusCode).toBe(200);
      expect((await batch(venueAdmin, plan.id, 4, [])).json<unknown>()).toEqual({ data: { objects: [], revision: 5 } });
      expect(await standing(plan.id)).toMatchObject({ guestCount: 61, revision: 5, pieces: [], history: 3 });

      // A plan that is not there.
      for (const { name, send } of HELD_WRITES) {
        const absent = await send(owner, { id: randomUUID(), rows: [first] });
        expect([absent.statusCode, absent.body], name).toEqual([404, "{\"error\":\"Configuration not found\",\"code\":\"NOT_FOUND\"}"]);
      }
    });
  }, 40_000);
});
