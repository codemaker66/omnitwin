import { randomUUID } from "node:crypto";
import Fastify, { type FastifyInstance } from "fastify";
import { asc, eq, inArray, sql, TransactionRollbackError } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Client, Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "../db/client.js";
import { planDocuments, planDocumentSaves } from "../db/plan-schema.js";
import * as schema from "../db/schema.js";
import { declarePlanRowsWriter, isPlanRowsGuardRefusal, PLAN_ROWS_WRITER_SETTING, type PlanRowsWriter } from "../lib/plan-rows-guard.js";
import { placedObjectRoutes } from "../routes/placed-objects.js";
import { publicConfigRoutes } from "../routes/public-configs.js";
import { cleanupPreviewConfigurations } from "../services/cleanup.js";
import { withDocumentPlans } from "./helpers/document-plan.js";

// ---------------------------------------------------------------------------
// Plan documents on the migrated database (T-926).
//
// Two things are held here. A plan is a row plan unless it is made otherwise,
// and the database takes a row plan, a document plan and nothing else. And
// the row guard on placed_objects, which every save passes through, lets a
// row plan's rows be written exactly as before and refuses a document plan's
// rows to everyone but the three writers that declare themselves.
//
// No route makes a document plan yet, so the cases that need one plant their
// own (helpers/document-plan.ts) with SQL: a plan at format 2, a stored
// document, and rows written under the document writer's declaration.
//
// Opt-in, disposable PostgreSQL only: the migrated platform test database.
// .env is never consulted. What the migration's SQL says is read in
// plan-documents-migration.test.ts.
// ---------------------------------------------------------------------------

const target = process.env["VENVIEWER_PLATFORM_TEST_DATABASE_URL"];
if (target !== undefined) {
  const parsed = new URL(target);
  // 55477 is the platform gate's cluster; 55476 the other hosted checks'.
  if (parsed.protocol !== "postgresql:" || parsed.hostname !== "127.0.0.1" || !["55476", "55477"].includes(parsed.port)
    || parsed.pathname !== "/venviewer_platform_test" || parsed.search || parsed.hash) {
    throw new Error("Row guard tests require the explicit disposable platform database");
  }
}

const FORMAT_CHECK = "configurations_plan_format_check";
const SOURCE_CHECK = "configuration_layout_revisions_source_check";
const GUARD_SAYS = "A document plan's rows are written only by its declared writers";
const WRITERS: readonly PlanRowsWriter[] = ["document", "retention", "erasure"];
const HOUR_MS = 3_600_000;
/** Enough plans that reading every one of them costs the planner more than looking a few up by their key. */
const MANY_PLANS = 10_000;
/** The size of a large save's statement: the size at which the guard's lookup was measured reading every plan. */
const A_LARGE_SAVE = 500;

type PieceRow = typeof schema.placedObjects.$inferSelect;
interface SavedLayout { readonly objects: readonly PieceRow[]; readonly revision: number }
interface SentPiece {
  readonly id?: string;
  readonly assetDefinitionId: string;
  readonly positionX: number; readonly positionY: number; readonly positionZ: number;
  readonly rotationX: number; readonly rotationY: number; readonly rotationZ: number;
  readonly scale: number; readonly sortOrder: number; readonly metadata: Record<string, unknown> | null;
}

/** What the database said when it refused: the driver's own error, whether or not Drizzle wrapped it. */
function refusalOf(error: unknown): { readonly code: string; readonly constraint: string; readonly message: string; readonly all: string } {
  const cause: unknown = error instanceof Error && error.cause !== undefined ? error.cause : error;
  const text = (key: string): string => {
    if (typeof cause !== "object" || cause === null || !(key in cause)) return "";
    const value: unknown = (cause as Readonly<Record<string, unknown>>)[key];
    return typeof value === "string" ? value : "";
  };
  return {
    code: text("code"), constraint: text("constraint"), message: text("message"),
    all: ["message", "detail", "hint", "where", "internalQuery"].map(text).join("\n"),
  };
}

/** The error a write was refused with, or undefined when it was not refused. */
async function refused(write: () => PromiseLike<unknown>): Promise<unknown> {
  try {
    await write();
  } catch (error) {
    return error;
  }
  return undefined;
}

/** A piece's content without its identity and its write token: what two equal writes must agree on. */
function content(rows: readonly PieceRow[]): Omit<PieceRow, "id" | "configurationId" | "coordinateWriteToken">[] {
  return rows.map(({ id: _id, configurationId: _configurationId, coordinateWriteToken: _token, ...rest }) => rest);
}

describe.skipIf(target === undefined)("plan documents, closed, and the row guard on migrated PostgreSQL", () => {
  const applicationName = `plan_rows_guard_${randomUUID()}`;
  let pool: Pool;
  let db: Database;
  let server: FastifyInstance;
  const venueId = randomUUID();
  const spaceId = randomUUID();
  const ownerId = randomUUID();
  const chairId = randomUUID();
  const tableId = randomUUID();

  const authHeaders = (): { authorization: string } => ({
    authorization: `Bearer ${JSON.stringify({ id: ownerId, email: `${ownerId}@guard.invalid`, role: "planner", platformRole: "none", venueId: null })}`,
  });

  /** One piece as SQL writes it: at its own place on the floor, with a write token of its own. */
  const piece = (configurationId: string, index: number): typeof schema.placedObjects.$inferInsert => ({
    configurationId, assetDefinitionId: chairId,
    positionX: String(1 + index), positionY: "0", positionZ: "2",
    sortOrder: index, coordinateWriteToken: randomUUID(),
  });

  /** One piece as the planner sends it to a batch save. */
  const sent = (index: number, overrides: Partial<SentPiece> = {}): SentPiece => ({
    assetDefinitionId: index % 2 === 0 ? chairId : tableId,
    positionX: 1 + (index % 17), positionY: 0, positionZ: 1 + Math.floor(index / 17),
    rotationX: 0, rotationY: 0.25 * index, rotationZ: 0, scale: 1, sortOrder: index,
    metadata: { label: `Seat ${String(index)}` }, ...overrides,
  });

  interface Made { readonly id: string; readonly rows: readonly string[] }
  interface PlanOptions { readonly pieces?: number; readonly preview?: boolean; readonly savedAt?: Date }

  function planValues(options: PlanOptions, name: string): typeof schema.configurations.$inferInsert {
    const preview = options.preview === true;
    return {
      id: randomUUID(), venueId, spaceId, name, layoutStyle: "custom",
      userId: preview ? null : ownerId, isPublicPreview: preview, visibility: preview ? "public" : "private",
      ...(options.savedAt === undefined ? {} : { createdAt: options.savedAt, updatedAt: options.savedAt }),
    };
  }

  /** A row plan, today's kind, written as today's code writes one: it names no format and declares nothing. */
  async function rowPlan(options: PlanOptions = {}): Promise<Made> {
    const [plan] = await db.insert(schema.configurations).values(planValues(options, "TEST ONLY row plan")).returning({ id: schema.configurations.id });
    if (plan === undefined) throw new Error("The row plan was not made");
    const count = options.pieces ?? 0;
    const rows = count === 0 ? [] : await db.insert(schema.placedObjects)
      .values(Array.from({ length: count }, (_, index) => piece(plan.id, index))).returning({ id: schema.placedObjects.id });
    return { id: plan.id, rows: rows.map((row) => row.id) };
  }

  /**
   * A document plan as its writer will leave one: the plan at format 2, its
   * stored document, and its rows written under the writer's declaration,
   * made through the API's own declarePlanRowsWriter. Only inside
   * withDocumentPlans, which also removes it.
   */
  async function documentPlan(options: PlanOptions = {}): Promise<Made> {
    return db.transaction(async (tx) => {
      await declarePlanRowsWriter(tx, "document");
      const [plan] = await tx.insert(schema.configurations)
        .values({ ...planValues(options, "TEST ONLY document plan"), planFormat: 2 }).returning({ id: schema.configurations.id });
      if (plan === undefined) throw new Error("The document plan was not made");
      await tx.insert(planDocuments).values({
        configurationId: plan.id, schema: "plan-document.v1", document: { pieces: [] }, contentDigest: "a".repeat(64),
        updatedBy: options.preview === true ? null : ownerId,
      });
      const rows = await tx.insert(schema.placedObjects)
        .values(Array.from({ length: options.pieces ?? 2 }, (_, index) => piece(plan.id, index))).returning({ id: schema.placedObjects.id });
      return { id: plan.id, rows: rows.map((row) => row.id) };
    });
  }

  async function rowsOf(configurationId: string): Promise<PieceRow[]> {
    return db.select().from(schema.placedObjects).where(eq(schema.placedObjects.configurationId, configurationId))
      .orderBy(asc(schema.placedObjects.sortOrder), asc(schema.placedObjects.id));
  }

  /** How much of a plan is left: the plan itself, its rows, its stored document, its save records, its history. */
  async function leftOf(configurationId: string): Promise<{ plans: number; pieces: number; documents: number; saves: number; history: number }> {
    const found = await pool.query<{ plans: number; pieces: number; documents: number; saves: number; history: number }>(
      `SELECT (SELECT count(*)::int FROM configurations WHERE id = $1) AS plans,
              (SELECT count(*)::int FROM placed_objects WHERE configuration_id = $1) AS pieces,
              (SELECT count(*)::int FROM plan_documents WHERE configuration_id = $1) AS documents,
              (SELECT count(*)::int FROM plan_document_saves WHERE configuration_id = $1) AS saves,
              (SELECT count(*)::int FROM configuration_layout_revisions WHERE configuration_id = $1) AS history`,
      [configurationId],
    );
    const left = found.rows[0];
    if (left === undefined) throw new Error("Nothing was counted");
    return left;
  }
  const NOTHING = { plans: 0, pieces: 0, documents: 0, saves: 0, history: 0 };

  async function save(configId: string, revision: number, objects: readonly SentPiece[], guest = false): Promise<SavedLayout> {
    const response = await server.inject({
      method: "POST",
      url: guest ? `/public/configurations/${configId}/objects/batch` : `/configurations/${configId}/objects/batch`,
      headers: guest ? {} : authHeaders(), payload: { expectedRevision: revision, objects },
    });
    expect(response.statusCode, response.body).toBe(200);
    return response.json<{ data: SavedLayout }>().data;
  }

  /** The id of a piece that must be there. */
  function at(rows: readonly string[], index: number): string {
    const id = rows[index];
    if (id === undefined) throw new Error(`No piece at ${String(index)}`);
    return id;
  }

  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    // One connection is held by withDocumentPlans for as long as a case runs, and one case holds a second.
    pool = new Pool({ connectionString: target, application_name: applicationName, max: 5,
      options: "-c statement_timeout=10000 -c lock_timeout=8000" });
    expect((await pool.query<{ name: string }>("SELECT current_database() AS name")).rows[0]?.name).toBe("venviewer_platform_test");
    db = drizzle(pool, { schema });
    await db.insert(schema.venues).values({ id: venueId, name: "TEST ONLY row guard venue", slug: venueId, address: "Disposable fixture" });
    await db.insert(schema.spaces).values({ id: spaceId, venueId, name: "Room", slug: "room", widthM: "20", lengthM: "20", heightM: "4",
      floorPlanOutline: [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 20 }, { x: 0, y: 20 }] });
    await db.insert(schema.users).values({ id: ownerId, name: "TEST ONLY row guard owner", email: `${ownerId}@guard.invalid`, role: "planner" });
    await db.insert(schema.assetDefinitions).values([
      { id: chairId, name: "TEST ONLY chair", category: "chair", widthM: "0.5", depthM: "0.5", heightM: "0.9" },
      { id: tableId, name: "TEST ONLY table", category: "table", widthM: "1.8", depthM: "1.8", heightM: "0.75" },
    ]);
    server = Fastify();
    await server.register(placedObjectRoutes, { db, prefix: "/configurations/:configId/objects" });
    await server.register(publicConfigRoutes, { db, prefix: "/public" });
    await server.ready();
  }, 60_000);

  afterAll(async () => {
    await server?.close();
    await pool?.end();
  });

  it("the database takes a row plan and a document plan, and a plan of no other format", async () => {
    for (const planFormat of [0, 3, -1]) {
      const error = await refused(() => db.insert(schema.configurations).values({ ...planValues({}, "TEST ONLY plan of another format"), planFormat }));
      expect(refusalOf(error), `a new plan of format ${String(planFormat)}`).toMatchObject({ code: "23514", constraint: FORMAT_CHECK });
    }
    // Nor is a row plan turned into one, or left with no format at all.
    const plan = await rowPlan({ pieces: 1 });
    const turned = await refused(() => db.update(schema.configurations).set({ planFormat: 3 }).where(eq(schema.configurations.id, plan.id)));
    expect(refusalOf(turned)).toMatchObject({ code: "23514", constraint: FORMAT_CHECK });
    const emptied = await refused(() => pool.query("UPDATE configurations SET plan_format = NULL WHERE id = $1", [plan.id]));
    expect(refusalOf(emptied).code).toBe("23502");
    const [kept] = await db.select({ planFormat: schema.configurations.planFormat }).from(schema.configurations).where(eq(schema.configurations.id, plan.id));
    expect(kept).toEqual({ planFormat: 1 });
    // A document plan is one the database takes, made so or turned into one; none is left behind here.
    await db.transaction(async (tx) => {
      const [made] = await tx.insert(schema.configurations).values({ ...planValues({}, "TEST ONLY document plan"), planFormat: 2 }).returning({ planFormat: schema.configurations.planFormat });
      expect(made).toEqual({ planFormat: 2 });
      const [adopted] = await tx.update(schema.configurations).set({ planFormat: 2 }).where(eq(schema.configurations.id, plan.id)).returning({ planFormat: schema.configurations.planFormat });
      expect(adopted).toEqual({ planFormat: 2 });
      tx.rollback();
    }).catch((error: unknown) => { if (!(error instanceof TransactionRollbackError)) throw error; });
    // The check is one the database has validated: it holds for every plan that was there before it, too.
    const check = await pool.query<{ validated: boolean }>(
      "SELECT convalidated AS validated FROM pg_constraint WHERE conname = $1 AND conrelid = 'configurations'::regclass", [FORMAT_CHECK]);
    expect(check.rows).toEqual([{ validated: true }]);
  });

  it("the guard's three triggers are in place and enabled, each after its statement", async () => {
    const found = await pool.query<{ name: string; event: string; timing: string; orientation: string; old: string | null; fresh: string | null; enabled: string | null; runs: string | null }>(
      `SELECT i.trigger_name::text AS name, i.event_manipulation::text AS event, i.action_timing::text AS timing,
              i.action_orientation::text AS orientation, i.action_reference_old_table::text AS old, i.action_reference_new_table::text AS fresh,
              (SELECT t.tgenabled::text FROM pg_trigger t WHERE t.tgrelid = 'placed_objects'::regclass AND t.tgname = i.trigger_name) AS enabled,
              (SELECT p.proname::text FROM pg_trigger t JOIN pg_proc p ON p.oid = t.tgfoid
                WHERE t.tgrelid = 'placed_objects'::regclass AND t.tgname = i.trigger_name) AS runs
         FROM information_schema.triggers i
        WHERE i.event_object_schema = current_schema() AND i.event_object_table = 'placed_objects'
          AND i.trigger_name LIKE 'placed\\_objects\\_plan\\_rows\\_guard\\_%'
        ORDER BY i.trigger_name`);
    const guard = { timing: "AFTER", orientation: "STATEMENT", enabled: "O", runs: "plan_rows_guard" };
    expect(found.rows).toEqual([
      { name: "placed_objects_plan_rows_guard_delete", event: "DELETE", old: "plan_rows_old", fresh: null, ...guard },
      { name: "placed_objects_plan_rows_guard_insert", event: "INSERT", old: null, fresh: "plan_rows_new", ...guard },
      { name: "placed_objects_plan_rows_guard_update", event: "UPDATE", old: "plan_rows_old", fresh: "plan_rows_new", ...guard },
    ]);
  });

  it("the guard looks up only the plans its statement touched, however many plans there are", async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    // What a save of today pays for the guard must not grow with the number of
    // plans in the table. The guard's lookup is planned once for each session,
    // at the first statement that runs it there, so this is a session of its
    // own whose first writes of pieces are a large save's. Everything happens
    // in one transaction that is rolled back: the many plans are never there
    // for another session, and the counter read is this transaction's own.
    const client = new Client({ connectionString: target, application_name: applicationName,
      options: "-c statement_timeout=20000 -c lock_timeout=8000" });
    await client.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        `INSERT INTO configurations (venue_id, space_id, name, layout_style)
         SELECT $1, $2, 'TEST ONLY one of many plans', 'custom' FROM generate_series(1, $3::int)`,
        [venueId, spaceId, MANY_PLANS],
      );
      const made = await client.query<{ id: string }>(
        "INSERT INTO configurations (venue_id, space_id, name, layout_style) VALUES ($1, $2, 'TEST ONLY row plan', 'custom') RETURNING id",
        [venueId, spaceId],
      );
      const planId = made.rows[0]?.id;
      if (planId === undefined) throw new Error("The row plan was not made");
      // The planner is told how many plans there now are, as the database's own housekeeping tells it.
      await client.query("ANALYZE configurations");

      /** How often this transaction has read the plans' table from end to end. */
      const readsOfEveryPlan = async (): Promise<number> => {
        const found = await client.query<{ reads: number }>(
          "SELECT coalesce((SELECT seq_scan FROM pg_stat_xact_user_tables WHERE relid = 'configurations'::regclass), 0)::int AS reads");
        const reads = found.rows[0]?.reads;
        if (reads === undefined) throw new Error("The counter was not read");
        return reads;
      };
      // The counter counts: a question no key answers reads every plan, once.
      const before = await readsOfEveryPlan();
      await client.query("SELECT count(*) FROM configurations WHERE name || '' = 'no plan has this name'");
      let reads = await readsOfEveryPlan();
      expect(reads - before, "a read of every plan is counted").toBeGreaterThanOrEqual(1);

      // A large save's three statements on one row plan, each the first of its kind in this session.
      const added: Record<string, { readonly rows: number | null; readonly readsOfEveryPlan: number }> = {};
      const write = async (what: string, statement: string, values: readonly unknown[]): Promise<void> => {
        const done = await client.query(statement, [...values]);
        const now = await readsOfEveryPlan();
        added[what] = { rows: done.rowCount, readsOfEveryPlan: now - reads };
        reads = now;
      };
      await write("insert",
        `INSERT INTO placed_objects (configuration_id, asset_definition_id, position_x, position_y, position_z, sort_order, coordinate_write_token)
         SELECT $1, $2, 1 + (n % 17), 0, 1 + (n / 17), n, gen_random_uuid() FROM generate_series(1, $3::int) AS n`,
        [planId, chairId, A_LARGE_SAVE]);
      await write("update", "UPDATE placed_objects SET sort_order = sort_order + 1000 WHERE configuration_id = $1", [planId]);
      await write("delete", "DELETE FROM placed_objects WHERE configuration_id = $1", [planId]);
      const untouched = { rows: A_LARGE_SAVE, readsOfEveryPlan: 0 };
      expect(added).toEqual({ insert: untouched, update: untouched, delete: untouched });
    } finally {
      await client.query("ROLLBACK").catch(() => undefined);
      // ANALYZE writes how big the table is outside the transaction, so the
      // rollback leaves ten thousand plans believed in that are not there, and
      // every later file of this run would be planned for them.
      await client.query("VACUUM (ANALYZE) configurations").catch(() => undefined);
      await client.end();
    }
    const believed = await pool.query<{ plans: number }>("SELECT reltuples::int AS plans FROM pg_class WHERE oid = 'configurations'::regclass");
    expect(believed.rows[0]?.plans, "the plans the database believes in, once they are gone").toBeLessThan(MANY_PLANS);
  }, 60_000);

  /**
   * One document plan in a transaction of its own that is rolled back, so that
   * nothing is left to remove. So a case here fails by the rule it names, and not because the helper of the
   * cases below, which deletes its plans too, could not clean up. Answers what
   * became of the plan's deletion, declared by nobody, and what was then left.
   */
  async function deletionOfAPlanWith(what: "rows" | "a stored document"): Promise<{ readonly deletion: string; readonly left: number }> {
    const planId = randomUUID();
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("INSERT INTO configurations (id, venue_id, space_id, name, layout_style, plan_format) VALUES ($1, $2, $3, 'TEST ONLY document plan', 'custom', 2)",
        [planId, venueId, spaceId]);
      if (what === "rows") {
        await client.query("SELECT set_config($1, 'document', true)", [PLAN_ROWS_WRITER_SETTING]);
        await client.query(`INSERT INTO placed_objects (configuration_id, asset_definition_id, position_x, position_y, position_z, sort_order, coordinate_write_token)
          SELECT $1, $2, n, 0, 2, n, gen_random_uuid() FROM generate_series(1, 3) AS n`, [planId, chairId]);
        await client.query("SELECT set_config($1, '', true)", [PLAN_ROWS_WRITER_SETTING]);
      } else {
        await client.query("INSERT INTO plan_documents (configuration_id, schema, document, content_digest) VALUES ($1, 'plan-document.v1', '{}', $2)",
          [planId, "a".repeat(64)]);
      }
      const error = await refused(() => client.query("DELETE FROM configurations WHERE id = $1", [planId]));
      if (error !== undefined) return { deletion: `refused with ${refusalOf(error).code}`, left: 1 };
      const found = await client.query<{ left: number }>(
        `SELECT (SELECT count(*) FROM configurations WHERE id = $1)::int + (SELECT count(*) FROM placed_objects WHERE configuration_id = $1)::int
              + (SELECT count(*) FROM plan_documents WHERE configuration_id = $1)::int AS left`, [planId]);
      return { deletion: "done", left: found.rows[0]?.left ?? Number.NaN };
    } finally {
      await client.query("ROLLBACK").catch(() => undefined);
      client.release();
    }
  }

  it("a document plan's own deletion is no write of its rows: the guard lets it pass", async () => {
    expect(await deletionOfAPlanWith("rows")).toEqual({ deletion: "done", left: 0 });
  });

  it("a stored document goes with its plan", async () => {
    expect(await deletionOfAPlanWith("a stored document")).toEqual({ deletion: "done", left: 0 });
  });

  describe("with document plans of a case's own", () => {
    it("an undeclared insert, update and delete of a document plan's rows are each refused, and the refusal is the guard's own", async () => {
      await withDocumentPlans(pool, async () => {
        const plan = await documentPlan({ pieces: 3 });
        const before = await rowsOf(plan.id);
        expect(before).toHaveLength(3);
        const first = at(plan.rows, 0);
        const ofThePlan = eq(schema.placedObjects.configurationId, plan.id);
        const attempts: readonly (readonly [string, () => PromiseLike<unknown>])[] = [
          ["an insert", () => db.insert(schema.placedObjects).values(piece(plan.id, 9))],
          ["an update of every row", () => db.update(schema.placedObjects).set({ sortOrder: 40 }).where(ofThePlan)],
          ["a move of one row", () => db.update(schema.placedObjects).set({ positionX: "9.000", coordinateWriteToken: randomUUID() }).where(eq(schema.placedObjects.id, first))],
          ["a deletion of one row", () => db.delete(schema.placedObjects).where(eq(schema.placedObjects.id, first))],
          ["a deletion of every row", () => db.delete(schema.placedObjects).where(ofThePlan)],
        ];
        for (const [what, write] of attempts) {
          const error = await refused(write);
          expect(isPlanRowsGuardRefusal(error), `${what} is refused, and by the guard`).toBe(true);
          const said = refusalOf(error);
          expect(said.code, what).toBe("VP001");
          expect(said.message, what).toBe(GUARD_SAYS);
          // The refusal names no plan: a public preview is never named in a log by its id.
          expect(said.all, what).not.toContain(plan.id);
        }
        // The driver's own error carries the code, with nothing wrapped round it.
        await expect(pool.query("DELETE FROM placed_objects WHERE configuration_id = $1", [plan.id])).rejects.toMatchObject({ code: "VP001" });
        // And nothing was written.
        expect(await rowsOf(plan.id)).toEqual(before);
      });
    }, 30_000);

    it("an unset, empty or unknown value is no declaration", async () => {
      await withDocumentPlans(pool, async () => {
        const plan = await documentPlan({ pieces: 1 });
        for (const word of ["", "someone", "Document", " document", "documents", "true"]) {
          const error = await refused(() => db.transaction(async (tx) => {
            await tx.execute(sql`SELECT set_config(${PLAN_ROWS_WRITER_SETTING}, ${word}, true)`);
            await tx.insert(schema.placedObjects).values(piece(plan.id, 9));
          }));
          expect(isPlanRowsGuardRefusal(error), `"${word}" declares nobody`).toBe(true);
        }
        expect(await rowsOf(plan.id)).toHaveLength(1);
      });
    }, 30_000);

    it("each of the three declared writers passes", async () => {
      await withDocumentPlans(pool, async () => {
        for (const writer of WRITERS) {
          const plan = await documentPlan({ pieces: 3 });
          const first = at(plan.rows, 0);
          const second = at(plan.rows, 1);
          await db.transaction(async (tx) => {
            await declarePlanRowsWriter(tx, writer);
            await tx.insert(schema.placedObjects).values(piece(plan.id, 7));
            await tx.update(schema.placedObjects).set({ metadata: { label: `kept by ${writer}` } }).where(eq(schema.placedObjects.configurationId, plan.id));
            await tx.update(schema.placedObjects).set({ positionX: "6.500", coordinateWriteToken: randomUUID() }).where(eq(schema.placedObjects.id, first));
            await tx.delete(schema.placedObjects).where(eq(schema.placedObjects.id, second));
          });
          const after = await rowsOf(plan.id);
          expect(after.map((row) => [row.sortOrder, row.positionX, row.metadata]), writer).toEqual([
            [0, "6.500", { label: `kept by ${writer}` }],
            [2, "3.000", { label: `kept by ${writer}` }],
            [7, "8.000", { label: `kept by ${writer}` }],
          ]);
        }
      });
    }, 30_000);

    it("a declaration does not outlive its transaction on the same connection", async () => {
      await withDocumentPlans(pool, async () => {
        const plan = await documentPlan({ pieces: 2 });
        class Undone extends Error {}
        // One connection of the pool, kept for the whole case: what a pooled
        // connection's next user would inherit is what is left on it here.
        const client = await pool.connect();
        try {
          const one: Database = drizzle(client, { schema });
          const declared = async (): Promise<string> => {
            const found = await client.query<{ writer: string }>("SELECT coalesce(current_setting($1, true), '') AS writer", [PLAN_ROWS_WRITER_SETTING]);
            return found.rows[0]?.writer ?? "nothing was read";
          };
          expect(await declared()).toBe("");

          // Declared and committed.
          await one.transaction(async (tx) => {
            await declarePlanRowsWriter(tx, "document");
            const inside = await tx.execute(sql`SELECT current_setting(${PLAN_ROWS_WRITER_SETTING}, true) AS writer`);
            expect(inside.rows[0]?.["writer"]).toBe("document");
            await tx.insert(schema.placedObjects).values(piece(plan.id, 5));
          });
          expect(await declared(), "after a commit").toBe("");
          expect(isPlanRowsGuardRefusal(await refused(() => one.insert(schema.placedObjects).values(piece(plan.id, 6)))), "the next write on it, after a commit").toBe(true);

          // Declared and rolled back.
          const undone = await refused(() => one.transaction(async (tx) => {
            await declarePlanRowsWriter(tx, "erasure");
            await tx.delete(schema.placedObjects).where(eq(schema.placedObjects.configurationId, plan.id));
            throw new Undone("rolled back");
          }));
          expect(undone).toBeInstanceOf(Undone);
          expect(await declared(), "after a rollback").toBe("");
          expect(isPlanRowsGuardRefusal(await refused(() => one.delete(schema.placedObjects).where(eq(schema.placedObjects.configurationId, plan.id)))), "the next write on it, after a rollback").toBe(true);

          expect((await rowsOf(plan.id)).map((row) => row.sortOrder)).toEqual([0, 1, 5]);
        } finally {
          // Closed, not handed back: had a declaration stayed on it, no later case may inherit it.
          client.release(true);
        }
      });
    }, 30_000);

    it("a row plan's rows are written as before, declared or not", async () => {
      await withDocumentPlans(pool, async () => {
        // A document plan stands in the same room, so the guard has one to find.
        await documentPlan();
        const plain = await rowPlan();
        const declaredToo = await rowPlan();

        // The four writes a save makes, on a row plan.
        const write = async (on: Database, configurationId: string): Promise<void> => {
          const made = await on.insert(schema.placedObjects)
            .values([0, 1, 2, 3].map((index) => piece(configurationId, index))).returning({ id: schema.placedObjects.id });
          const ids = made.map((row) => row.id);
          await on.update(schema.placedObjects).set({ rotationY: "1.57080", metadata: { label: "turned" } }).where(eq(schema.placedObjects.configurationId, configurationId));
          await on.update(schema.placedObjects).set({ positionX: "7.250", coordinateWriteToken: randomUUID() }).where(eq(schema.placedObjects.id, at(ids, 0)));
          await on.delete(schema.placedObjects).where(eq(schema.placedObjects.id, at(ids, 3)));
        };
        await db.transaction(async (tx) => { await write(tx, plain.id); });
        await db.transaction(async (tx) => {
          await declarePlanRowsWriter(tx, "retention");
          await write(tx, declaredToo.id);
        });

        const stored = await rowsOf(plain.id);
        expect(stored.map((row) => [row.sortOrder, row.positionX, row.positionZ, row.rotationY, row.scale, row.metadata])).toEqual([
          [0, "7.250", "2.000", "1.57080", "1.000", { label: "turned" }],
          [1, "2.000", "2.000", "1.57080", "1.000", { label: "turned" }],
          [2, "3.000", "2.000", "1.57080", "1.000", { label: "turned" }],
        ]);
        expect(content(await rowsOf(declaredToo.id))).toEqual(content(stored));

        // One undeclared statement over two row plans, and a row plan deleted with its rows: both as before.
        await db.update(schema.placedObjects).set({ sortOrder: sql`${schema.placedObjects.sortOrder} + 10` })
          .where(inArray(schema.placedObjects.configurationId, [plain.id, declaredToo.id]));
        expect((await rowsOf(declaredToo.id)).map((row) => row.sortOrder)).toEqual([10, 11, 12]);
        await db.delete(schema.configurations).where(eq(schema.configurations.id, plain.id));
        expect(await leftOf(plain.id)).toEqual(NOTHING);
        expect((await leftOf(declaredToo.id)).pieces).toBe(3);
      });
    }, 30_000);

    it("today's batch saves of a row plan go through as before while document plans stand beside it", async () => {
      await withDocumentPlans(pool, async () => {
        await documentPlan();
        // Signed in: new pieces, every piece moved, some removed and one added, then none.
        const owned = await rowPlan();
        const first = await save(owned.id, 1, Array.from({ length: 6 }, (_, index) => sent(index)));
        expect(first.revision).toBe(2);
        expect(first.objects.map((row) => row.sortOrder)).toEqual([0, 1, 2, 3, 4, 5]);
        const moved = await save(owned.id, first.revision, first.objects.map((row, index) => sent(index, { id: row.id, positionX: 2.5 + index })));
        expect(moved.objects.map((row) => row.id)).toEqual(first.objects.map((row) => row.id));
        expect((await rowsOf(owned.id)).map((row) => row.positionX)).toEqual(["2.500", "3.500", "4.500", "5.500", "6.500", "7.500"]);
        const fewer = await save(owned.id, moved.revision, [
          ...moved.objects.slice(0, 2).map((row, index) => sent(index, { id: row.id, positionX: 2.5 + index })), sent(8),
        ]);
        expect((await rowsOf(owned.id)).map((row) => row.sortOrder)).toEqual([0, 1, 8]);
        const none = await save(owned.id, fewer.revision, []);
        expect([none.objects, none.revision]).toEqual([[], 5]);
        expect(await rowsOf(owned.id)).toEqual([]);

        // A visitor's plan, by the public batch.
        const visitor = await rowPlan({ preview: true });
        const guest = await save(visitor.id, 1, [sent(0), sent(1), sent(2)], true);
        const again = await save(visitor.id, guest.revision, [sent(0, { id: at(guest.objects.map((row) => row.id), 0) }), sent(3)], true);
        expect(again.revision).toBe(3);
        expect((await rowsOf(visitor.id)).map((row) => row.sortOrder)).toEqual([0, 3]);

        // Each save left its history entry under today's own source.
        const history = await db.select({ configurationId: schema.configurationLayoutRevisions.configurationId, revision: schema.configurationLayoutRevisions.revision, source: schema.configurationLayoutRevisions.source })
          .from(schema.configurationLayoutRevisions).where(inArray(schema.configurationLayoutRevisions.configurationId, [owned.id, visitor.id]))
          .orderBy(asc(schema.configurationLayoutRevisions.revision));
        expect(history.filter((entry) => entry.configurationId === owned.id).map((entry) => [entry.revision, entry.source]))
          .toEqual([[2, "authenticated_batch"], [3, "authenticated_batch"], [4, "authenticated_batch"], [5, "authenticated_batch"]]);
        expect(history.filter((entry) => entry.configurationId === visitor.id).map((entry) => [entry.revision, entry.source]))
          .toEqual([[2, "public_batch"], [3, "public_batch"]]);
      });
    }, 60_000);

    it("deleting a document plan takes its rows with it", async () => {
      await withDocumentPlans(pool, async () => {
        const plan = await documentPlan({ pieces: 3 });
        const beside = await documentPlan({ pieces: 2 });
        await db.insert(planDocumentSaves).values({ configurationId: plan.id, saveId: randomUUID(), revision: 2, notesInId: false });
        await db.insert(schema.configurationLayoutRevisions).values({ configurationId: plan.id, revision: 2, source: "plan_document", payload: { pieces: [] } });
        expect(await leftOf(plan.id)).toEqual({ plans: 1, pieces: 3, documents: 1, saves: 1, history: 1 });

        // Undeclared: whoever deletes a plan does not write its rows, the database does, after the plan has gone.
        await db.delete(schema.configurations).where(eq(schema.configurations.id, plan.id));
        expect(await leftOf(plan.id)).toEqual(NOTHING);
        expect(await leftOf(beside.id)).toEqual({ plans: 1, pieces: 2, documents: 1, saves: 0, history: 0 });

        // Several plans of both kinds in one statement.
        const row = await rowPlan({ pieces: 2 });
        await db.delete(schema.configurations).where(inArray(schema.configurations.id, [beside.id, row.id]));
        expect(await leftOf(beside.id)).toEqual(NOTHING);
        expect(await leftOf(row.id)).toEqual(NOTHING);
      });
    }, 30_000);

    it("the sweep's own delete of the rows passes", async () => {
      await withDocumentPlans(pool, async () => {
        // The sweep's clock is set long ago, so that it takes this case's
        // plans and no plan of another file's: a visitor's plan last saved
        // 73 hours before it, of each kind, with rows.
        const lastSaved = new Date("1987-03-01T00:00:00Z");
        const clock = new Date(lastSaved.getTime() + 73 * HOUR_MS);
        const left = await documentPlan({ pieces: 3, preview: true, savedAt: lastSaved });
        const leftRows = await rowPlan({ pieces: 2, preview: true, savedAt: lastSaved });
        const inUse = await documentPlan({ pieces: 2, preview: true, savedAt: new Date(clock.getTime() - HOUR_MS) });
        const owned = await documentPlan({ pieces: 2, savedAt: lastSaved });

        // It deletes the plans, then deletes their rows by name, declaring nothing.
        expect(await cleanupPreviewConfigurations(db, clock)).toBeGreaterThanOrEqual(2);
        expect(await leftOf(left.id)).toEqual(NOTHING);
        expect(await leftOf(leftRows.id)).toEqual(NOTHING);
        expect(await leftOf(inUse.id)).toEqual({ plans: 1, pieces: 2, documents: 1, saves: 0, history: 0 });
        expect(await leftOf(owned.id)).toEqual({ plans: 1, pieces: 2, documents: 1, saves: 0, history: 0 });

        // The same statement over rows of plans that are gone touches nothing and passes;
        // over a document plan that is still there it is refused like any other.
        await db.delete(schema.placedObjects).where(inArray(schema.placedObjects.configurationId, [left.id, leftRows.id]));
        const stillThere = await refused(() => db.delete(schema.placedObjects).where(inArray(schema.placedObjects.configurationId, [left.id, inUse.id])));
        expect(isPlanRowsGuardRefusal(stillThere)).toBe(true);
      });
    }, 30_000);

    it("one statement that touches a row plan and a document plan is refused whole", async () => {
      await withDocumentPlans(pool, async () => {
        const row = await rowPlan({ pieces: 2 });
        const document = await documentPlan({ pieces: 2 });
        const before = [await rowsOf(row.id), await rowsOf(document.id)];
        const both = inArray(schema.placedObjects.configurationId, [row.id, document.id]);
        const attempts: readonly (readonly [string, () => PromiseLike<unknown>])[] = [
          ["an update of both", () => db.update(schema.placedObjects).set({ sortOrder: sql`${schema.placedObjects.sortOrder} + 10` }).where(both)],
          ["a deletion of both", () => db.delete(schema.placedObjects).where(both)],
          ["an insert into both", () => db.insert(schema.placedObjects).values([piece(row.id, 5), piece(document.id, 5)])],
        ];
        for (const [what, write] of attempts) {
          expect(isPlanRowsGuardRefusal(await refused(write)), what).toBe(true);
          // Whole: the row plan's half did not happen either.
          expect([await rowsOf(row.id), await rowsOf(document.id)], what).toEqual(before);
        }
        // The row plan's half alone is today's write, and passes.
        await db.update(schema.placedObjects).set({ sortOrder: sql`${schema.placedObjects.sortOrder} + 10` }).where(eq(schema.placedObjects.configurationId, row.id));
        expect((await rowsOf(row.id)).map((one) => one.sortOrder)).toEqual([10, 11]);
      });
    }, 30_000);

    it("an update is judged by the plan the row left and the plan it joined", async () => {
      await withDocumentPlans(pool, async () => {
        const row = await rowPlan({ pieces: 2 });
        const otherRow = await rowPlan({ pieces: 1 });
        const document = await documentPlan({ pieces: 2 });
        const before = [await rowsOf(row.id), await rowsOf(document.id)];
        const joins = await refused(() => db.update(schema.placedObjects).set({ configurationId: document.id }).where(eq(schema.placedObjects.id, at(row.rows, 0))));
        expect(isPlanRowsGuardRefusal(joins), "a row plan's row moved into a document plan").toBe(true);
        const leaves = await refused(() => db.update(schema.placedObjects).set({ configurationId: row.id }).where(eq(schema.placedObjects.id, at(document.rows, 0))));
        expect(isPlanRowsGuardRefusal(leaves), "a document plan's row moved out into a row plan").toBe(true);
        expect([await rowsOf(row.id), await rowsOf(document.id)]).toEqual(before);
        // Between two row plans nothing is guarded.
        await db.update(schema.placedObjects).set({ configurationId: row.id, sortOrder: 9 }).where(eq(schema.placedObjects.id, at(otherRow.rows, 0)));
        expect((await rowsOf(row.id)).map((one) => one.sortOrder)).toEqual([0, 1, 9]);
      });
    }, 30_000);

    it("the history takes a saved plan and one that was brought back, and refuses a source nobody named", async () => {
      await withDocumentPlans(pool, async () => {
        const plan = await documentPlan({ pieces: 1 });
        const entry = (revision: number, source: string): PromiseLike<unknown> => db.insert(schema.configurationLayoutRevisions)
          .values({ configurationId: plan.id, revision, source, payload: { pieces: [] } });
        const sources = ["plan_document", "plan_document_back", "public_batch", "authenticated_batch", "event_architect_candidate"];
        for (const [index, source] of sources.entries()) await entry(index + 1, source);
        for (const source of ["plan_documents", "PLAN_DOCUMENT", "studio", ""]) {
          expect(refusalOf(await refused(() => entry(9, source))), `the source "${source}"`).toMatchObject({ code: "23514", constraint: SOURCE_CHECK });
        }
        const kept = await db.select({ source: schema.configurationLayoutRevisions.source }).from(schema.configurationLayoutRevisions)
          .where(eq(schema.configurationLayoutRevisions.configurationId, plan.id)).orderBy(asc(schema.configurationLayoutRevisions.revision));
        expect(kept.map((one) => one.source)).toEqual(sources);
      });
    }, 30_000);

    it("a save record's revision is unique within its plan", async () => {
      await withDocumentPlans(pool, async () => {
        const plan = await documentPlan({ pieces: 1 });
        const beside = await documentPlan({ pieces: 1 });
        const first = randomUUID();
        const second = randomUUID();
        const record = (configurationId: string, saveId: string, revision: number): PromiseLike<unknown> =>
          db.insert(planDocumentSaves).values({ configurationId, saveId, revision, notesInId: false });
        await record(plan.id, first, 2);
        // Another save may not take the same revision of the same plan, and one save is recorded once.
        expect(refusalOf(await refused(() => record(plan.id, second, 2)))).toMatchObject({ code: "23505", constraint: "plan_document_saves_revision_unique" });
        expect(refusalOf(await refused(() => record(plan.id, first, 3)))).toMatchObject({ code: "23505", constraint: "plan_document_saves_pkey" });
        // Within its plan: another plan has a revision 2 of its own, and may meet the same save id.
        await record(beside.id, second, 2);
        await record(beside.id, first, 3);
        await record(plan.id, second, 3);
        const kept = await db.select({ saveId: planDocumentSaves.saveId, revision: planDocumentSaves.revision }).from(planDocumentSaves)
          .where(eq(planDocumentSaves.configurationId, plan.id)).orderBy(asc(planDocumentSaves.revision));
        expect(kept).toEqual([{ saveId: first, revision: 2 }, { saveId: second, revision: 3 }]);
      });
    }, 30_000);

    it("removals and the count at the last pass start at 1 on every plan", async () => {
      await withDocumentPlans(pool, async () => {
        const counts = async (id: string): Promise<unknown> => (await db
          .select({ planFormat: schema.configurations.planFormat, removals: schema.configurations.removals, notesRemovedAt: schema.configurations.notesRemovedAt })
          .from(schema.configurations).where(eq(schema.configurations.id, id)))[0];
        // A plan written by code that has never heard of the three columns.
        expect(await counts((await rowPlan()).id)).toEqual({ planFormat: 1, removals: 1, notesRemovedAt: 1 });
        // A visitor's plan, made by the route the planner calls on a first visit.
        const made = await server.inject({ method: "POST", url: "/public/configurations", payload: { spaceId } });
        expect(made.statusCode, made.body).toBe(201);
        expect(await counts(made.json<{ data: { id: string } }>().data.id)).toEqual({ planFormat: 1, removals: 1, notesRemovedAt: 1 });
        // A document plan starts its counts at 1 as well.
        expect(await counts((await documentPlan()).id)).toEqual({ planFormat: 2, removals: 1, notesRemovedAt: 1 });

        // The columns' own defaults, and no plan anywhere below 1.
        const columns = await pool.query<{ name: string; starts: string | null; nullable: string }>(
          `SELECT column_name::text AS name, column_default::text AS starts, is_nullable::text AS nullable FROM information_schema.columns
            WHERE table_schema = current_schema() AND table_name = 'configurations' AND column_name IN ('plan_format', 'removals', 'notes_removed_at')
            ORDER BY column_name`);
        expect(columns.rows).toEqual([
          { name: "notes_removed_at", starts: "1", nullable: "NO" },
          { name: "plan_format", starts: "1", nullable: "NO" },
          { name: "removals", starts: "1", nullable: "NO" },
        ]);
        const below = await pool.query<{ plans: number }>("SELECT count(*)::int AS plans FROM configurations WHERE removals < 1 OR notes_removed_at < 1");
        expect(below.rows).toEqual([{ plans: 0 }]);
      });
    }, 30_000);
  });

  it("afterwards no document plan is left", async () => {
    const left = await pool.query<{ plans: number }>("SELECT count(*)::int AS plans FROM configurations WHERE plan_format <> 1");
    expect(left.rows).toEqual([{ plans: 0 }]);
  });
});
