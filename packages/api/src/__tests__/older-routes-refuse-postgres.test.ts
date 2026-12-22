import { randomUUID } from "node:crypto";
import rateLimit from "@fastify/rate-limit";
import Fastify, { type FastifyInstance, type LightMyRequestResponse } from "fastify";
import { asc, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool, type PoolClient } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "../db/client.js";
import { planDocuments } from "../db/plan-schema.js";
import * as schema from "../db/schema.js";
import { PLAN_FORMAT_NEWER_REFUSAL, isRowPlanFormat, planFormatOf } from "../lib/plan-format.js";
import { declarePlanRowsWriter } from "../lib/plan-rows-guard.js";
import type { JwtUser } from "../middleware/auth.js";
import { holdEditable, holdEditableRowPlan } from "../middleware/require-editable-config.js";
import { subscribe, type EventPayload } from "../observability/event-bus.js";
import { publicConfigRoutes } from "../routes/public-configs.js";
import { PLAN_CLAIM_SECRET_HEADER } from "../services/configuration-claim-secrets.js";
import { GUEST_SAVE_ALLOWANCE_BYTES, sharedGuestSaveBudget } from "../services/guest-save-budget.js";
import { withDocumentPlans } from "./helpers/document-plan.js";

// ---------------------------------------------------------------------------
// The older write routes and a plan kept as one document, on the migrated
// database (T-926).
//
// A plan kept as one document is changed only by its own writer. The routes
// that write a plan's rows refuse it, 409 PLAN_FORMAT_NEWER, and the test is
// part of the write: a plan can be turned into a document plan between a
// route's first read and its write, and a check made at the read alone would
// let that write through. Held here for the public batch, and for the locked
// read the single-piece routes will take (holdEditableRowPlan).
//
// For a row plan, today's every plan, nothing changes. The answers to a row
// plan's saves are written out below as the code before this change gives
// them, byte for byte, and the same case is run against that code.
//
// No document plan can exist in this release, so every case runs inside
// withDocumentPlans (helpers/document-plan.ts), which admits format 2 for as
// long as the case runs and removes what it made. A plan is "adopted" here by
// SQL of the test's own: its format set to 2 in a transaction that holds the
// plan's row, as the document's writer will.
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
    throw new Error("The older routes' refusal tests require the explicit disposable platform database");
  }
}

/** The answer as the contract words it, written out here and not read from the code under test. */
const REFUSAL_TEXT = "{\"error\":\"This plan was last saved in the new planner. Open it there to change it.\",\"code\":\"PLAN_FORMAT_NEWER\"}";
const NOON = Date.UTC(2026, 11, 22, 12, 0, 0);

type PieceRow = typeof schema.placedObjects.$inferSelect;
type Who = Pick<JwtUser, "role" | "venueId" | "platformRole">;
interface SentPiece {
  readonly id?: string;
  readonly newId?: string;
  readonly assetDefinitionId: string;
  readonly positionX: number; readonly positionY: number; readonly positionZ: number;
  readonly rotationX?: number; readonly rotationY?: number; readonly rotationZ?: number;
  readonly scale?: number; readonly sortOrder: number; readonly metadata?: Record<string, unknown> | null;
}
/** What of a plan a refused save must leave as it was. */
type Standing = {
  readonly revision: number; readonly planFormat: number; readonly reviewStatus: string; readonly updatedAt: string;
  readonly pieces: readonly { readonly id: string; readonly token: string; readonly x: string }[];
  readonly history: number;
};

/** A stand-in for an id that differs from run to run: as long as a UUID, so a body keeps its length. */
function standIn(n: number): string {
  return `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
}

/** One piece's row as the batch answers it, in the order its keys are sent. */
function rowText(row: {
  readonly id: string; readonly plan: string; readonly asset: string;
  readonly position: readonly [string, string, string]; readonly rotation: readonly [string, string, string];
  readonly scale: string; readonly sortOrder: number; readonly metadata: string; readonly token: string;
}): string {
  return `{"id":"${row.id}","configurationId":"${row.plan}","assetDefinitionId":"${row.asset}",`
    + `"positionX":"${row.position[0]}","positionY":"${row.position[1]}","positionZ":"${row.position[2]}",`
    + `"rotationX":"${row.rotation[0]}","rotationY":"${row.rotation[1]}","rotationZ":"${row.rotation[2]}",`
    + `"scale":"${row.scale}","sortOrder":${String(row.sortOrder)},"metadata":${row.metadata},`
    + `"coordinateSpace":"real_m_v1","coordinateWriteToken":"${row.token}"}`;
}

describe.skipIf(target === undefined)("the older write routes and a plan kept as one document, on migrated PostgreSQL", () => {
  const applicationName = `older_routes_refuse_${randomUUID()}`;
  let pool: Pool;
  let db: Database;
  let server: FastifyInstance;
  let unsubscribe: (() => void) | undefined;
  const heard: EventPayload<"layout.changed">[] = [];
  const venueId = randomUUID();
  const spaceId = randomUUID();
  const ownerId = randomUUID();
  const chairId = randomUUID();
  const tableId = randomUUID();

  const planner: Who = { role: "planner", venueId: null, platformRole: "none" };
  const venueAdmin: Who = { role: "admin", venueId, platformRole: "none" };
  const platformAdmin: Who = { role: "planner", venueId: null, platformRole: "admin" };

  /** One piece as SQL writes it: at its own place on the floor, with a write token of its own. */
  const piece = (configurationId: string, index: number): typeof schema.placedObjects.$inferInsert => ({
    configurationId, assetDefinitionId: chairId,
    positionX: String(1 + index), positionY: "0", positionZ: "2",
    sortOrder: index, coordinateWriteToken: randomUUID(),
  });

  /** One piece as the planner sends it to a batch save. */
  const sent = (index: number, overrides: Partial<SentPiece> = {}): SentPiece => ({
    assetDefinitionId: chairId, positionX: 1 + index, positionY: 0, positionZ: 3, sortOrder: index, ...overrides,
  });

  interface Made { readonly id: string; readonly rows: readonly string[] }
  interface PlanOptions { readonly pieces?: number; readonly owned?: boolean; readonly reviewStatus?: string; readonly revision?: number }

  function planValues(options: PlanOptions, name: string): typeof schema.configurations.$inferInsert {
    const owned = options.owned === true;
    return {
      id: randomUUID(), venueId, spaceId, name, layoutStyle: "custom",
      userId: owned ? ownerId : null, isPublicPreview: !owned, visibility: owned ? "private" : "public",
      ...(options.reviewStatus === undefined ? {} : { reviewStatus: options.reviewStatus }),
      ...(options.revision === undefined ? {} : { revision: options.revision }),
    };
  }

  /** A row plan, today's kind, written as today's code writes one: it names no format. A visitor's plan unless owned. */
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
        configurationId: plan.id, schema: "plan-document.v1", document: { pieces: [] }, contentDigest: "a".repeat(64),
        updatedBy: options.owned === true ? ownerId : null,
      });
      const rows = await tx.insert(schema.placedObjects)
        .values(Array.from({ length: options.pieces ?? 2 }, (_, index) => piece(plan.id, index))).returning({ id: schema.placedObjects.id });
      return { id: plan.id, rows: rows.map((row) => row.id) };
    });
  }

  async function standing(planId: string): Promise<Standing> {
    const found = await pool.query<Standing>(
      `SELECT c.revision, c.plan_format AS "planFormat", c.review_status AS "reviewStatus", c.updated_at::text AS "updatedAt",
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

  async function rowsOf(configurationId: string): Promise<PieceRow[]> {
    return db.select().from(schema.placedObjects).where(eq(schema.placedObjects.configurationId, configurationId))
      .orderBy(asc(schema.placedObjects.sortOrder), asc(schema.placedObjects.id));
  }

  /** One save through the public batch, as the planner sends it. */
  function batch(app: FastifyInstance, planId: string, expectedRevision: number, objects: readonly SentPiece[], remoteAddress?: string): Promise<LightMyRequestResponse> {
    return app.inject({
      method: "POST", url: `/public/configurations/${planId}/objects/batch`,
      payload: { expectedRevision, objects },
      ...(remoteAddress === undefined ? {} : { remoteAddress }),
    });
  }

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
   * commits it. So `meanwhile` is committed after whatever `started` read
   * without the row and before the statement of it that needs the row: the
   * public batch's first read, and its write.
   */
  async function whileItWaits<T>(planId: string, what: string, started: () => Promise<T>, meanwhile: (holder: PoolClient) => Promise<unknown>): Promise<T> {
    const holder = await pool.connect();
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
        await meanwhile(holder);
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
  const adopt = (planId: string) => (holder: PoolClient): Promise<unknown> =>
    holder.query("UPDATE configurations SET plan_format = 2 WHERE id = $1", [planId]);

  function expectRefused(answer: LightMyRequestResponse): void {
    expect(answer.statusCode, answer.body).toBe(409);
    expect(answer.body).toBe(REFUSAL_TEXT);
    // A conflict carries the plan's revision for the planner to reload from; this answer offers no such choice.
    expect(answer.headers["etag"]).toBeUndefined();
    expect(answer.headers["retry-after"]).toBeUndefined();
  }

  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    // withDocumentPlans holds one connection while a case runs; a racing case holds a second, the save it races two
    // more in turn, and the look at who is waiting a fifth.
    pool = new Pool({ connectionString: target, application_name: applicationName, max: 8,
      options: "-c statement_timeout=10000 -c lock_timeout=8000" });
    expect((await pool.query<{ name: string }>("SELECT current_database() AS name")).rows[0]?.name).toBe("venviewer_platform_test");
    db = drizzle(pool, { schema });
    await db.insert(schema.venues).values({ id: venueId, name: "TEST ONLY older routes venue", slug: venueId, address: "Disposable fixture" });
    await db.insert(schema.spaces).values({ id: spaceId, venueId, name: "Room", slug: "room", widthM: "20", lengthM: "20", heightM: "4",
      floorPlanOutline: [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 20 }, { x: 0, y: 20 }] });
    await db.insert(schema.users).values({ id: ownerId, name: "TEST ONLY older routes owner", email: `${ownerId}@refuse.invalid`, role: "planner" });
    await db.insert(schema.assetDefinitions).values([
      { id: chairId, name: "TEST ONLY chair", category: "chair", widthM: "0.5", depthM: "0.5", heightM: "0.9" },
      { id: tableId, name: "TEST ONLY table", category: "table", widthM: "1.8", depthM: "1.8", heightM: "0.75" },
    ]);
    unsubscribe = subscribe("layout.changed", { name: "older-routes-refuse-test", handle: (event) => { heard.push(event); } });
    // Registered as the API registers it: no allowance and no limiter of the test's own.
    server = Fastify();
    await server.register(publicConfigRoutes, { db, prefix: "/public" });
    await server.ready();
  }, 60_000);

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    unsubscribe?.();
    await server?.close();
    await pool?.end();
  });

  it("the public batch refuses a document plan", async () => {
    await withDocumentPlans(pool, async () => {
      const charge = vi.spyOn(sharedGuestSaveBudget, "charge");
      const plan = await documentPlan({ pieces: 2 });
      const before = await standing(plan.id);
      expect(before).toMatchObject({ revision: 1, planFormat: 2, reviewStatus: "draft", history: 0 });
      expect(before.pieces).toHaveLength(2);

      // A save that would change every row, one that would change none, and one that would empty the plan.
      const first = before.pieces[0];
      if (first === undefined) throw new Error("The document plan has no piece");
      for (const objects of [[sent(0), sent(1), sent(2)], [sent(0, { id: first.id, positionX: Number(first.x) })], []]) {
        expectRefused(await batch(server, plan.id, 1, objects));
      }
      // A save from a revision that is not the plan's is told the same, not sent to reload a plan it cannot save.
      for (const expectedRevision of [2, 7]) expectRefused(await batch(server, plan.id, expectedRevision, [sent(0)]));
      // The browser that made the plan is refused as anyone is: the secret opens notes, not the format.
      const withSecret = await server.inject({
        method: "POST", url: `/public/configurations/${plan.id}/objects/batch`,
        headers: { [PLAN_CLAIM_SECRET_HEADER]: "s".repeat(32) }, payload: { expectedRevision: 1, objects: [sent(0)], notesIncluded: true },
      });
      expectRefused(withSecret);

      // Nothing of the plan moved, nothing was said of it, and the refusal cost its address nothing.
      expect(await standing(plan.id)).toEqual(before);
      expect(await toldOf(plan.id)).toEqual([]);
      expect(charge).not.toHaveBeenCalled();

      // What is wrong with the request itself is still said first, and a plan that is not there is still not found.
      const malformed = await server.inject({ method: "POST", url: `/public/configurations/${plan.id}/objects/batch`, payload: { objects: [] } });
      expect(malformed.statusCode, malformed.body).toBe(400);
      const owned = await documentPlan({ owned: true });
      const notPublic = await batch(server, owned.id, 1, []);
      expect(notPublic.statusCode, notPublic.body).toBe(404);
      expect(notPublic.json()).toEqual({ error: "Public preview configuration not found", code: "NOT_FOUND" });
    });
  });

  it("an adoption that commits between the public batch's read and its write is refused by the write itself", async () => {
    await withDocumentPlans(pool, async () => {
      // A plan with nothing on it, saved with nothing: the save touches no row, so the database's row guard has
      // nothing to refuse and only the write's own test stands between this save and a new revision.
      const empty = await rowPlan();
      const emptyBefore = await standing(empty.id);
      expect(emptyBefore).toMatchObject({ revision: 1, planFormat: 1, pieces: [], history: 0 });
      const emptied = await whileItWaits(empty.id, "The save", () => batch(server, empty.id, 1, []), adopt(empty.id));
      expectRefused(emptied);
      expect(await standing(empty.id)).toEqual({ ...emptyBefore, planFormat: 2 });
      expect(await toldOf(empty.id)).toEqual([]);

      // A plan with pieces, saved with other pieces: the adoption left its revision and its review where the save
      // read them, so the format is all that tells the write the plan is no longer its to change.
      const laid = await rowPlan({ pieces: 3 });
      const laidBefore = await standing(laid.id);
      expect(laidBefore.pieces).toHaveLength(3);
      const answered = await whileItWaits(laid.id, "The save", () => batch(server, laid.id, 1, [sent(0), sent(1)]), adopt(laid.id));
      expectRefused(answered);
      expect(await standing(laid.id)).toEqual({ ...laidBefore, planFormat: 2 });
      expect(await toldOf(laid.id)).toEqual([]);

      // The same save a moment later, with no race to lose, is given the same answer.
      expectRefused(await batch(server, laid.id, 1, [sent(0), sent(1)]));
      expect(await standing(laid.id)).toEqual({ ...laidBefore, planFormat: 2 });
    });
  }, 40_000);

  it("the refusal names the format before the lock and before the revision", async () => {
    await withDocumentPlans(pool, async () => {
      // At the first read: a document plan the venue is reviewing, saved at its own revision and at two others.
      const reviewed = await documentPlan({ reviewStatus: "submitted", revision: 4 });
      const reviewedBefore = await standing(reviewed.id);
      for (const expectedRevision of [4, 1, 9]) expectRefused(await batch(server, reviewed.id, expectedRevision, [sent(0)]));
      expect(await standing(reviewed.id)).toEqual(reviewedBefore);

      // At the write: while the save waited the plan was adopted, sent for review and saved on by its new writer.
      const all = await rowPlan({ pieces: 2 });
      const allBefore = await standing(all.id);
      const everything = await whileItWaits(all.id, "The save", () => batch(server, all.id, 1, [sent(0)]), (holder) =>
        holder.query("UPDATE configurations SET plan_format = 2, review_status = 'submitted', revision = revision + 1 WHERE id = $1", [all.id]));
      expectRefused(everything);
      expect(await standing(all.id)).toEqual({ ...allBefore, planFormat: 2, reviewStatus: "submitted", revision: 2 });

      // Each alone: adopted and sent for review; adopted and saved on.
      const locked = await rowPlan({ pieces: 1 });
      expectRefused(await whileItWaits(locked.id, "The save", () => batch(server, locked.id, 1, [sent(0)]), (holder) =>
        holder.query("UPDATE configurations SET plan_format = 2, review_status = 'under_review' WHERE id = $1", [locked.id])));
      const moved = await rowPlan({ pieces: 1 });
      expectRefused(await whileItWaits(moved.id, "The save", () => batch(server, moved.id, 1, [sent(0)]), (holder) =>
        holder.query("UPDATE configurations SET plan_format = 2, revision = revision + 3 WHERE id = $1", [moved.id])));
      expect(await standing(moved.id)).toMatchObject({ planFormat: 2, revision: 4, history: 0 });

      // The locked read names it first too, to whoever asks: a planner the review holds back, and the venue's
      // administrator and the platform's, whom no review holds back.
      const owned = await documentPlan({ owned: true, reviewStatus: "submitted" });
      for (const who of [planner, venueAdmin, platformAdmin]) {
        expect(await db.transaction((tx) => holdEditableRowPlan(tx, owned.id, who))).toEqual({ status: "format_newer" });
      }
      // holdEditable, which three routes still take, knows nothing of the format and answers as it did.
      expect(await db.transaction((tx) => holdEditable(tx, owned.id, planner))).toEqual({ status: "locked", reviewStatus: "submitted" });
      expect(await db.transaction((tx) => holdEditable(tx, owned.id, venueAdmin))).toEqual({ status: "editable" });
    });
  }, 40_000);

  it("the locked read sees an adoption that committed while it waited", async () => {
    await withDocumentPlans(pool, async () => {
      // The read arrives while the adoption holds the plan's row, waits for it, and answers for the plan as adopted.
      const plan = await rowPlan({ owned: true, pieces: 2 });
      expect(await db.transaction((tx) => holdEditableRowPlan(tx, plan.id, planner))).toEqual({ status: "editable" });
      const seen = await whileItWaits(plan.id, "The locked read",
        () => db.transaction((tx) => holdEditableRowPlan(tx, plan.id, planner)), adopt(plan.id));
      expect(seen).toEqual({ status: "format_newer" });

      // The other way round: a write that has taken the read holds the plan's row to its end, so an adoption that
      // arrives meanwhile waits, and the write's piece is in the plan the adoption takes over.
      const held = await rowPlan({ owned: true, pieces: 1 });
      const adopter = await pool.connect();
      try {
        const adoption = await db.transaction(async (tx) => {
          expect(await holdEditableRowPlan(tx, held.id, planner)).toEqual({ status: "editable" });
          const writer = (await tx.execute<{ pid: number }>(sql`SELECT pg_backend_pid() AS pid`)).rows[0]?.pid;
          if (writer === undefined) throw new Error("The write has no session id");
          const ended = adopter.query("UPDATE configurations SET plan_format = 2 WHERE id = $1", [held.id])
            .then(() => "adopted" as const, (error: unknown) => error);
          await waitingOn(writer, "The adoption");
          expect((await standing(held.id)).planFormat).toBe(1);
          await tx.insert(schema.placedObjects).values(piece(held.id, 1));
          // Handed back unawaited: the adoption ends only once this transaction has.
          return { ended };
        });
        expect(await adoption.ended).toBe("adopted");
      } finally {
        adopter.release();
      }
      const after = await standing(held.id);
      expect(after.planFormat).toBe(2);
      expect(after.pieces).toHaveLength(2);
    });
  }, 40_000);

  it("for a row plan the locked read answers as holdEditable does, and the format is read as it stands", async () => {
    await withDocumentPlans(pool, async () => {
      const draft = await rowPlan({ owned: true });
      const reviewed = await rowPlan({ owned: true, reviewStatus: "under_review" });
      const gone = await rowPlan({ owned: true });
      await db.update(schema.configurations).set({ deletedAt: new Date() }).where(eq(schema.configurations.id, gone.id));
      for (const planId of [draft.id, reviewed.id, gone.id, randomUUID()]) {
        for (const who of [planner, venueAdmin, platformAdmin]) {
          const asBefore = await db.transaction((tx) => holdEditable(tx, planId, who));
          expect(await db.transaction((tx) => holdEditableRowPlan(tx, planId, who))).toEqual(asBefore);
        }
      }
      expect(await db.transaction((tx) => holdEditableRowPlan(tx, draft.id, planner))).toEqual({ status: "editable" });
      expect(await db.transaction((tx) => holdEditableRowPlan(tx, reviewed.id, planner))).toEqual({ status: "locked", reviewStatus: "under_review" });
      expect(await db.transaction((tx) => holdEditableRowPlan(tx, reviewed.id, venueAdmin))).toEqual({ status: "editable" });
      expect(await db.transaction((tx) => holdEditableRowPlan(tx, gone.id, planner))).toEqual({ status: "not_found" });

      const document = await documentPlan({ owned: true });
      const deletedDocument = await documentPlan({ owned: true });
      await db.update(schema.configurations).set({ deletedAt: new Date() }).where(eq(schema.configurations.id, deletedDocument.id));
      expect(await db.transaction((tx) => planFormatOf(tx, draft.id))).toBe(1);
      expect(await db.transaction((tx) => planFormatOf(tx, reviewed.id))).toBe(1);
      expect(await db.transaction((tx) => planFormatOf(tx, document.id))).toBe(2);
      expect(await db.transaction((tx) => planFormatOf(tx, gone.id))).toBeNull();
      expect(await db.transaction((tx) => planFormatOf(tx, deletedDocument.id))).toBeNull();
      expect(await db.transaction((tx) => planFormatOf(tx, randomUUID()))).toBeNull();
      expect(await db.transaction((tx) => holdEditableRowPlan(tx, deletedDocument.id, planner))).toEqual({ status: "not_found" });
      // Only 1 is a row plan: a format this code does not know is not written as one.
      expect([0, 1, 2, 3].map(isRowPlanFormat)).toEqual([false, true, false, false]);
    });
  });

  it("a row plan saves through the public batch exactly as before", async () => {
    await withDocumentPlans(pool, async () => {
      // Every text below is what the code before this change answers, worked out from that code and written out
      // here; the hosted checks run this case against that code as well. What differs from run to run (the ids
      // the test and the database make, and each write's token) is put to a stand-in of the same length first.
      const plan = await rowPlan();
      const [first, third] = [randomUUID(), randomUUID()];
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
          expect(names.has(row.coordinateWriteToken), "a write token is new with every write").toBe(false);
          names.set(row.coordinateWriteToken, standIn(0xf1 + tokensNamed));
          tokensNamed += 1;
        }
      };
      const [PLAN, CHAIR, TABLE] = [standIn(0xa), standIn(0xc), standIn(0xd)];
      const [made] = await db.select({ updatedAt: schema.configurations.updatedAt }).from(schema.configurations).where(eq(schema.configurations.id, plan.id));
      if (made === undefined) throw new Error("The row plan is not there");

      // A first save: a table under an identity of the planner's own, a chair under none, a chair under another.
      const one = await batch(server, plan.id, 1, [
        { newId: first, assetDefinitionId: tableId, positionX: 3.25, positionY: 0, positionZ: 4.5, rotationY: 1.5707963, sortOrder: 0, metadata: { grouped: true, label: "Table 1" } },
        { assetDefinitionId: chairId, positionX: 12.3456, positionY: 0, positionZ: 7, scale: 1.25, sortOrder: 1 },
        { newId: third, assetDefinitionId: chairId, positionX: 5, positionY: 0.75, positionZ: 6.125, rotationX: 0.1, rotationY: -0.5, rotationZ: 3.14159265, sortOrder: 2, metadata: null },
      ]);
      expect(one.statusCode, one.body).toBe(200);
      const savedOne = one.json<{ data: { objects: PieceRow[]; revision: number } }>().data;
      expect(savedOne.objects.map((row) => row.id)).toEqual([first, savedOne.objects[1]?.id, third]);
      nameRows(savedOne.objects);
      const textOne = `{"data":{"objects":[${[
        rowText({ id: standIn(1), plan: PLAN, asset: TABLE, position: ["3.250", "0.000", "4.500"], rotation: ["0.00000", "1.57080", "0.00000"],
          scale: "1.000", sortOrder: 0, metadata: "{\"label\":\"Table 1\",\"grouped\":true}", token: standIn(0xf1) }),
        rowText({ id: standIn(2), plan: PLAN, asset: CHAIR, position: ["12.346", "0.000", "7.000"], rotation: ["0.00000", "0.00000", "0.00000"],
          scale: "1.250", sortOrder: 1, metadata: "null", token: standIn(0xf2) }),
        rowText({ id: standIn(3), plan: PLAN, asset: CHAIR, position: ["5.000", "0.750", "6.125"], rotation: ["0.10000", "-0.50000", "3.14159"],
          scale: "1.000", sortOrder: 2, metadata: "null", token: standIn(0xf3) }),
      ].join(",")}],"revision":2}}`;
      expect(named(one.body)).toBe(textOne);
      expect(one.headers["etag"]).toBe("\"configuration:2\"");
      expect(one.headers["content-type"]).toBe("application/json; charset=utf-8");
      expect(one.headers["content-length"]).toBe(String(Buffer.byteLength(textOne)));
      expect(await rowsOf(plan.id)).toEqual(savedOne.objects);

      // A second save: the table moved and relabelled, the first chair left out, the second sent as it stands, one new.
      const second = savedOne.objects[1]?.id;
      const two = await batch(server, plan.id, 2, [
        { id: first, assetDefinitionId: tableId, positionX: 8, positionY: 0, positionZ: 4.5, rotationY: 1.5707963, sortOrder: 0, metadata: { label: "Table 1", grouped: true, seats: 10 } },
        { id: third, assetDefinitionId: chairId, positionX: 5, positionY: 0.75, positionZ: 6.125, rotationX: 0.1, rotationY: -0.5, rotationZ: 3.14159265, sortOrder: 2, metadata: null },
        { assetDefinitionId: chairId, positionX: 1, positionY: 0, positionZ: 1, sortOrder: 3 },
      ]);
      expect(two.statusCode, two.body).toBe(200);
      const savedTwo = two.json<{ data: { objects: PieceRow[]; revision: number } }>().data;
      nameRows(savedTwo.objects);
      const textTwo = `{"data":{"objects":[${[
        rowText({ id: standIn(1), plan: PLAN, asset: TABLE, position: ["8.000", "0.000", "4.500"], rotation: ["0.00000", "1.57080", "0.00000"],
          scale: "1.000", sortOrder: 0, metadata: "{\"label\":\"Table 1\",\"seats\":10,\"grouped\":true}", token: standIn(0xf4) }),
        rowText({ id: standIn(3), plan: PLAN, asset: CHAIR, position: ["5.000", "0.750", "6.125"], rotation: ["0.10000", "-0.50000", "3.14159"],
          scale: "1.000", sortOrder: 2, metadata: "null", token: standIn(0xf5) }),
        rowText({ id: standIn(4), plan: PLAN, asset: CHAIR, position: ["1.000", "0.000", "1.000"], rotation: ["0.00000", "0.00000", "0.00000"],
          scale: "1.000", sortOrder: 3, metadata: "null", token: standIn(0xf6) }),
      ].join(",")}],"revision":3}}`;
      expect(named(two.body)).toBe(textTwo);
      expect(two.headers["etag"]).toBe("\"configuration:3\"");
      expect(two.headers["content-type"]).toBe("application/json; charset=utf-8");
      expect(two.headers["content-length"]).toBe(String(Buffer.byteLength(textTwo)));

      // The rows written are the rows answered, and the chair left out is gone.
      const rows = await rowsOf(plan.id);
      expect(rows).toEqual(savedTwo.objects);
      expect(rows.map((row) => row.id)).not.toContain(second);

      // The plan's own row: two revisions on, still a row plan in draft, its two new counts untouched.
      const [stored] = await db.select().from(schema.configurations).where(eq(schema.configurations.id, plan.id));
      expect(stored).toMatchObject({ revision: 3, planFormat: 1, reviewStatus: "draft", removals: 1, notesRemovedAt: 1, isPublicPreview: true, deletedAt: null });
      expect(stored?.updatedAt.getTime()).toBeGreaterThanOrEqual(made.updatedAt.getTime());

      // Its history: one entry for each save, holding what the save answered.
      const history = await db.select().from(schema.configurationLayoutRevisions)
        .where(eq(schema.configurationLayoutRevisions.configurationId, plan.id)).orderBy(asc(schema.configurationLayoutRevisions.revision));
      expect(history.map(({ revision, source, actorUserId, coordinateSpace, payload }) => ({ revision, source, actorUserId, coordinateSpace, payload }))).toEqual([
        { revision: 2, source: "public_batch", actorUserId: null, coordinateSpace: "real_m_v1", payload: { objectCount: 3, objects: savedOne.objects } },
        { revision: 3, source: "public_batch", actorUserId: null, coordinateSpace: "real_m_v1", payload: { objectCount: 3, objects: savedTwo.objects } },
      ]);

      // The room is told once for each save, after it.
      expect((await toldOf(plan.id)).map(({ at: _at, ...event }) => event)).toEqual([
        { configId: plan.id, revision: 2, actorUserId: null, source: "public_batch" },
        { configId: plan.id, revision: 3, actorUserId: null, source: "public_batch" },
      ]);

      // A save from a revision that has passed: the conflict, with the plan's revision to reload from.
      const changedAt = history[1]?.createdAt.toISOString();
      const stale = await batch(server, plan.id, 2, [sent(0)]);
      expect(stale.statusCode, stale.body).toBe(409);
      expect(stale.body).toBe("{\"error\":\"Layout changed on the server. Reload before saving again.\",\"code\":\"REVISION_CONFLICT\","
        + `"details":{"expectedRevision":2,"currentRevision":3,"changedBy":null,"changedAt":"${String(changedAt)}"}}`);
      expect(stale.headers["etag"]).toBe("\"configuration:3\"");

      // A save that loses its place between its read and its write, to another save: the same conflict, from the
      // branch that runs when the write matched no row.
      const overtaken = await whileItWaits(plan.id, "The save", () => batch(server, plan.id, 3, [sent(0)]), (holder) =>
        holder.query("UPDATE configurations SET revision = revision + 1 WHERE id = $1", [plan.id]));
      expect(overtaken.statusCode, overtaken.body).toBe(409);
      expect(overtaken.body).toBe("{\"error\":\"Layout changed on the server. Reload before saving again.\",\"code\":\"REVISION_CONFLICT\","
        + "\"details\":{\"expectedRevision\":3,\"currentRevision\":4,\"changedBy\":null,\"changedAt\":null}}");
      expect(overtaken.headers["etag"]).toBe("\"configuration:4\"");

      // And to a review begun meanwhile, and then at the first read: the plan is with the venue.
      const LOCKED = "{\"error\":\"This plan is with the venue for review, so it cannot be changed now.\",\"code\":\"CONFIG_LOCKED\",\"reviewStatus\":\"submitted\"}";
      const taken = await whileItWaits(plan.id, "The save", () => batch(server, plan.id, 4, [sent(0)]), (holder) =>
        holder.query("UPDATE configurations SET review_status = 'submitted' WHERE id = $1", [plan.id]));
      expect(taken.statusCode, taken.body).toBe(409);
      expect(taken.body).toBe(LOCKED);
      const heldBack = await batch(server, plan.id, 4, [sent(0)]);
      expect(heldBack.statusCode, heldBack.body).toBe(409);
      expect(heldBack.body).toBe(LOCKED);

      // None of the four refused saves wrote anything or was told to the room.
      expect(await rowsOf(plan.id)).toEqual(savedTwo.objects);
      expect(await standing(plan.id)).toMatchObject({ revision: 4, planFormat: 1, reviewStatus: "submitted", history: 2 });
      expect(await toldOf(plan.id)).toHaveLength(2);

      // A plan that is not there.
      const absent = await batch(server, randomUUID(), 1, []);
      expect(absent.statusCode, absent.body).toBe(404);
      expect(absent.body).toBe("{\"error\":\"Public preview configuration not found\",\"code\":\"NOT_FOUND\"}");
    });
  }, 40_000);

  it("the refusal's sentence is the one the older planner shows", async () => {
    await withDocumentPlans(pool, async () => {
      // The older planner does not know this code. It shows a refused save's `error` as it stands when that is a
      // sentence at the top of the body, so the sentence is the whole of what its person is told.
      expect(PLAN_FORMAT_NEWER_REFUSAL).toEqual({
        error: "This plan was last saved in the new planner. Open it there to change it.",
        code: "PLAN_FORMAT_NEWER",
      });
      expect(JSON.stringify(PLAN_FORMAT_NEWER_REFUSAL)).toBe(REFUSAL_TEXT);

      // As sent, at the first read and from the write itself: the same bytes, as JSON, and nothing else to read.
      const plan = await documentPlan();
      const early = await batch(server, plan.id, 1, [sent(0)]);
      const raced = await rowPlan({ pieces: 1 });
      const late = await whileItWaits(raced.id, "The save", () => batch(server, raced.id, 1, [sent(0)]), adopt(raced.id));
      for (const answer of [early, late]) {
        expectRefused(answer);
        expect(answer.headers["content-type"]).toBe("application/json; charset=utf-8");
        expect(answer.headers["content-length"]).toBe(String(Buffer.byteLength(REFUSAL_TEXT)));
        const body = answer.json<Record<string, unknown>>();
        expect(Object.keys(body)).toEqual(["error", "code"]);
        expect(typeof body["error"] === "string" && body["error"].trim().length > 0).toBe(true);
      }
      expect(late.body).toBe(early.body);
    });
  }, 40_000);

  it("one allowance, not two", async () => {
    await withDocumentPlans(pool, async () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(NOON);
      const address = "203.0.113.41";
      const pieces = [sent(0), sent(1)];
      const saveBytes = Buffer.byteLength(JSON.stringify({ expectedRevision: 1, objects: pieces }));
      // The routes registered a second time, as a second way to save would be: neither is given an allowance of its own.
      const again = Fastify();
      await again.register(publicConfigRoutes, { db, prefix: "/public" });
      await again.ready();
      try {
        // The address has one save's worth left of the process's allowance.
        expect(sharedGuestSaveBudget.charge(address, GUEST_SAVE_ALLOWANCE_BYTES - saveBytes, NOON)).toEqual({ ok: true });
        const charge = vi.spyOn(sharedGuestSaveBudget, "charge");
        const [here, there] = [await rowPlan(), await rowPlan()];

        // It spends that through one registration, and the other knows.
        const landed = await batch(server, here.id, 1, pieces, address);
        expect(landed.statusCode, landed.body).toBe(200);
        const refused = await batch(again, there.id, 1, pieces, address);
        expect(refused.statusCode, refused.body).toBe(429);
        expect(refused.json()).toEqual({ error: "Too many requests — please slow down.", code: "RATE_LIMITED" });
        expect(refused.headers["retry-after"]).toBe("1");
        expect(await standing(there.id)).toMatchObject({ revision: 1, pieces: [], history: 0 });
        // Both drew on the one allowance, each for the bytes it sent.
        expect(charge.mock.calls).toEqual([[address, saveBytes, NOON], [address, saveBytes, NOON]]);

        // Somebody at another address is not held up, through either; a second on, the first address saves again.
        const neighbour = await batch(again, there.id, 1, pieces, "203.0.113.42");
        expect(neighbour.statusCode, neighbour.body).toBe(200);
        vi.setSystemTime(NOON + 1_000);
        const resumed = await batch(again, there.id, 2, pieces, address);
        expect(resumed.statusCode, resumed.body).toBe(200);
      } finally {
        await again.close();
      }
    });
  }, 40_000);

  it("given a limiter the public create draws on it, and given none it keeps its own sixty an hour", async () => {
    await withDocumentPlans(pool, async () => {
      const create = (app: FastifyInstance): Promise<LightMyRequestResponse> =>
        app.inject({ method: "POST", url: "/public/configurations", payload: { spaceId } });
      const allowance = (answer: LightMyRequestResponse): readonly unknown[] =>
        [answer.statusCode, answer.headers["x-ratelimit-limit"], answer.headers["x-ratelimit-remaining"]];

      // Given one: three an hour here, which another way of making a plan draws on too.
      const given = Fastify();
      await given.register(rateLimit, { max: 1000, timeWindow: "1 minute" });
      const createLimit = given.rateLimit({ max: 3, timeWindow: "1 hour" });
      given.post("/another-way-to-make-a-plan", { onRequest: createLimit }, (_request, reply) => reply.send({ made: true }));
      await given.register(publicConfigRoutes, { db, prefix: "/public", createLimit });
      await given.ready();
      try {
        expect(allowance(await create(given))).toEqual([201, "3", "2"]);
        expect(allowance(await given.inject({ method: "POST", url: "/another-way-to-make-a-plan" }))).toEqual([200, "3", "1"]);
        expect(allowance(await create(given))).toEqual([201, "3", "0"]);
        // The fourth, whichever way it comes, is over the one allowance.
        const over = await create(given);
        expect(allowance(over)).toEqual([429, "3", "0"]);
        expect((await given.inject({ method: "POST", url: "/another-way-to-make-a-plan" })).statusCode).toBe(429);
        // The other routes of the plugin are not counted on it: this one keeps the limit it had.
        const read = await given.inject({ method: "GET", url: `/public/configurations/${randomUUID()}` });
        expect([read.statusCode, read.headers["x-ratelimit-limit"]]).toEqual([404, "1000"]);
      } finally {
        await given.close();
      }

      // Given none: its own sixty an hour, as today, whatever the rest of the API allows.
      const own = Fastify();
      await own.register(rateLimit, { max: 1000, timeWindow: "1 minute" });
      await own.register(publicConfigRoutes, { db, prefix: "/public" });
      await own.ready();
      try {
        expect(allowance(await create(own))).toEqual([201, "60", "59"]);
        for (let made = 2; made <= 60; made += 1) {
          const answer = await create(own);
          expect(answer.statusCode, `plan ${String(made)}: ${answer.body}`).toBe(201);
        }
        expect(allowance(await create(own))).toEqual([429, "60", "0"]);
      } finally {
        await own.close();
      }
    });
  }, 60_000);
});
