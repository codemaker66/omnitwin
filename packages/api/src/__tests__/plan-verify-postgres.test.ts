import { randomUUID } from "node:crypto";
import { StoredPlanDocumentV1Schema, type StoredPlanDocumentV1, type StoredPlanPiece } from "@omnitwin/types/plan-document";
import { planStoredContentDigest } from "@omnitwin/types/plan-held";
import { asc, eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool, type PoolClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "../db/client.js";
import { planDocumentSaves } from "../db/plan-schema.js";
import * as schema from "../db/schema.js";
import { PLAN_ROWS_WRITER_SETTING } from "../lib/plan-rows-guard.js";
import { pruneOldSaveRecords, verifyPlanProjections } from "../services/plan-verify.js";
import { plantDocumentPlan, withDocumentPlans } from "./helpers/document-plan.js";

// ---------------------------------------------------------------------------
// The nightly check of plans kept as one document, on the migrated database
// (T-926; docs/engineering/studio-bridge.md, I1).
//
// The check recomputes the rows a stored document is written as and compares
// them with the rows that stand on placed_objects. What the database makes of
// a number, and of a row's details, is part of the question, so nothing here
// is a stand-in: each plan is planted as its writer will leave one, by the
// shared helper, and each difference is made in the table itself.
//
// Every case has its document plans to itself (helpers/document-plan.ts): the
// check sees the plans of the case and no others, which is why its counts are
// exact.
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
    throw new Error("Plan verifier tests require the explicit disposable platform database");
  }
}

const DAY_MS = 86_400_000;
const DIFFERS = "plan.rows_differ_from_document";

describe.skipIf(target === undefined)("the nightly check of document plans on migrated PostgreSQL", () => {
  let pool: Pool;
  let db: Database;
  const venueId = randomUUID();
  const spaceId = randomUUID();
  const ownerId = randomUUID();
  const chairId = randomUUID();
  const lecternId = randomUUID();

  type Piece = Partial<StoredPlanPiece> & Pick<StoredPlanPiece, "id">;
  const PLACED = { assetDefinitionId: lecternId, positionX: 2, positionY: 0, positionZ: 3, rotationX: 0, rotationY: 0, rotationZ: 0, scale: 1 };
  const piece = (overrides: Piece): StoredPlanPiece => ({ ...PLACED, ...overrides });
  /** A stored document, read by its own schema, so no case stands on one the server could not keep. */
  const documentOf = (...pieces: readonly StoredPlanPiece[]): StoredPlanDocumentV1 => StoredPlanDocumentV1Schema.parse({
    schema: "plan-document.v1", frame: "real_m_v1", room: { pieces, tableSets: null }, rigidGroups: null, counts: { plannedGuests: 40 }, brief: null,
  });

  /** A lectern with a label and a stack of three chairs: the least that has everything a difference can be made in. */
  function smallRoom(): { readonly stored: StoredPlanDocumentV1; readonly lectern: string; readonly chairs: readonly string[] } {
    const lectern = randomUUID();
    const chairs = [randomUUID(), randomUUID(), randomUUID()];
    const [base = "", ...above] = chairs;
    const stack = { ...PLACED, assetDefinitionId: chairId, positionX: 7.25, positionZ: 1.5, rotationY: 1.5708 };
    return {
      lectern, chairs,
      stored: documentOf(
        piece({ id: lectern, label: "Speeches from here" }),
        piece({ ...stack, id: base, stacked: above.map((id) => ({ ...stack, id })) }),
      ),
    };
  }

  async function plant(stored: StoredPlanDocumentV1, notes?: ReadonlyMap<string, string>): Promise<string> {
    const id = randomUUID();
    await plantDocumentPlan(pool, { id, venueId, spaceId, ownerId, isPublicPreview: false, stored, ...(notes === undefined ? {} : { notes }) });
    return id;
  }

  /** Changes a document plan's rows as a fault in its writer would: declared to the row guard, so that the change lands. */
  async function changeRows(change: (client: PoolClient) => Promise<{ readonly rowCount: number | null }>): Promise<void> {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config($1, 'document', true)", [PLAN_ROWS_WRITER_SETTING]);
      expect((await change(client)).rowCount, "one row was changed").toBe(1);
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  interface AuditRow { readonly actorUserId: string | null; readonly action: string; readonly targetType: string; readonly targetId: string; readonly summary: string; readonly metadata: unknown }
  async function auditOf(planIds: readonly string[]): Promise<readonly AuditRow[]> {
    const log = schema.generalAuditLog;
    return db.select({ actorUserId: log.actorUserId, action: log.action, targetType: log.targetType, targetId: log.targetId, summary: log.summary, metadata: log.metadata })
      .from(log).where(inArray(log.targetId, [...planIds])).orderBy(asc(log.createdAt));
  }

  /** Every row of a plan in every table that holds one, whole, with the mark each write leaves on a row it touched. */
  async function everythingOf(planId: string): Promise<unknown> {
    const found: Record<string, unknown> = {};
    for (const [table, key] of [["configurations", "id"], ["placed_objects", "configuration_id"], ["plan_documents", "configuration_id"],
      ["plan_document_saves", "configuration_id"], ["configuration_layout_revisions", "configuration_id"]] as const) {
      const rows = await pool.query<{ row: unknown }>(
        `SELECT to_jsonb(t.*) || jsonb_build_object('written by', t.xmin::text, 'at', t.ctid::text) AS row FROM ${table} AS t WHERE t.${key} = $1 ORDER BY t.ctid`, [planId]);
      found[table] = rows.rows.map((one) => one.row);
    }
    return found;
  }

  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    // One connection is held by withDocumentPlans for as long as a case runs, and one case holds a second while the check reads.
    pool = new Pool({ connectionString: target, max: 5, options: "-c statement_timeout=10000 -c lock_timeout=8000" });
    expect((await pool.query<{ name: string }>("SELECT current_database() AS name")).rows[0]?.name).toBe("venviewer_platform_test");
    db = drizzle(pool, { schema });
    await db.insert(schema.venues).values({ id: venueId, name: "TEST ONLY plan verifier venue", slug: venueId, address: "Disposable fixture" });
    await db.insert(schema.spaces).values({ id: spaceId, venueId, name: "Room", slug: "room", widthM: "20", lengthM: "20", heightM: "4",
      floorPlanOutline: [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 20 }, { x: 0, y: 20 }] });
    await db.insert(schema.users).values({ id: ownerId, name: "TEST ONLY plan verifier owner", email: `${ownerId}@verifier.invalid`, role: "planner" });
    await db.insert(schema.assetDefinitions).values([
      { id: chairId, name: "TEST ONLY chair", category: "chair", widthM: "0.5", depthM: "0.5", heightM: "0.9" },
      { id: lecternId, name: "TEST ONLY lectern", category: "decor", widthM: "0.6", depthM: "0.6", heightM: "1.2" },
    ]);
  }, 60_000);

  afterAll(async () => {
    await pool?.end();
  });

  it("a document plan whose rows are its projection is clean", async () => {
    await withDocumentPlans(pool, async () => {
      const lectern = randomUUID();
      // Everything the projection writes on a row, and keys that other services put there.
      const full = await plant(documentOf(
        piece({ id: lectern, label: "Speeches from here", groupId: "table-1", clothed: true, clothStyle: "black", tableSetting: "service-5",
          chairStyle: "gold", centerpiece: "Low flowers", carried: { eventKey: { depth: [1, { two: null }] }, colour: "oak" } }),
        piece({ id: randomUUID(), groupId: null, clothed: null, clothStyle: null, tableSetting: null, chairStyle: null, centerpiece: null }),
        piece({ id: randomUUID(), clothed: false, tableSetting: "dinner", label: "Table 7" }),
        // A label a dining table's number would be read from is written on one row only, however many wear it.
        piece({ id: randomUUID(), label: "table 7" }),
      ), new Map([[lectern, "Leave a gap for the ramp"]]));
      const small = await plant(smallRoom().stored);
      const empty = await plant(documentOf());
      expect(await verifyPlanProjections(db)).toEqual({ checked: 3, mismatched: 0, unread: 0 });
      expect(await auditOf([full, small, empty])).toEqual([]);
    });
  }, 30_000);

  it("a moved row, a missing member, a row too many and a changed label are each counted, and the audit row names the plan and never a value", async () => {
    await withDocumentPlans(pool, async () => {
      const rooms = [smallRoom(), smallRoom(), smallRoom(), smallRoom(), smallRoom()] as const;
      const note = "Severe nut allergy at seat 4";
      const ids: string[] = [];
      for (const room of rooms) ids.push(await plant(room.stored, new Map([[room.lectern, note]])));
      const [moved = "", missing = "", extra = "", renamed = "", clean = ""] = ids;
      await changeRows((client) => client.query(
        "UPDATE placed_objects SET position_x = position_x + 0.001, coordinate_write_token = gen_random_uuid() WHERE id = $1", [rooms[0].lectern]));
      await changeRows((client) => client.query("DELETE FROM placed_objects WHERE id = $1", [rooms[1].chairs[2]]));
      await changeRows((client) => client.query(
        `INSERT INTO placed_objects (configuration_id, asset_definition_id, position_x, position_y, position_z, sort_order, metadata, coordinate_write_token)
         VALUES ($1, $2, 4, 0, 4, 9, '{"displayLabel": "Nobody asked for this"}', gen_random_uuid())`, [extra, chairId]));
      await changeRows((client) => client.query(
        `UPDATE placed_objects SET metadata = jsonb_set(metadata, '{displayLabel}', '"Mrs Erasable sits here"') WHERE id = $1`, [rooms[3].lectern]));

      expect(await verifyPlanProjections(db)).toEqual({ checked: 5, mismatched: 4, unread: 0 });

      const written = await auditOf(ids);
      const row = (targetId: string, field: string): AuditRow => ({
        actorUserId: null, action: DIFFERS, targetType: "configuration", targetId,
        summary: "The plan's rows are not what its stored document says; nothing was changed",
        metadata: { differences: 1, fields: { [field]: 1 } },
      });
      expect(written).toHaveLength(4);
      expect(written).toEqual(expect.arrayContaining([
        row(moved, "positionX"), row(missing, "row-missing"), row(extra, "row-extra"), row(renamed, "metadata.displayLabel"),
      ]));
      expect(written.map((one) => one.targetId)).not.toContain(clean);
      // Not a word anybody wrote, on the row or in the document, and no piece.
      const said = JSON.stringify(written);
      for (const value of [note, "Speeches", "Nobody asked", "Erasable", ...rooms.flatMap((room) => [room.lectern, ...room.chairs]), "2.001", "7.25"]) {
        expect(said, `the audit rows do not hold "${value}"`).not.toContain(value);
      }
    });
  }, 30_000);

  it("a document plan with no stored document, or with one that cannot be read, is counted and named", async () => {
    await withDocumentPlans(pool, async () => {
      const without = await plant(smallRoom().stored);
      const unreadable = await plant(smallRoom().stored);
      const clean = await plant(smallRoom().stored);
      await pool.query("DELETE FROM plan_documents WHERE configuration_id = $1", [without]);
      await pool.query(`UPDATE plan_documents SET document = jsonb_set(document, '{brief}', '"The Erasable wedding"') WHERE configuration_id = $1`, [unreadable]);
      expect(await verifyPlanProjections(db)).toEqual({ checked: 3, mismatched: 2, unread: 0 });
      const written = await auditOf([without, unreadable, clean]);
      expect(new Map(written.map((one) => [one.targetId, one.metadata]))).toEqual(new Map([
        [without, { differences: 1, fields: { "document-missing": 1 } }],
        [unreadable, { differences: 1, fields: { "document-unreadable": 1 } }],
      ]));
      expect(JSON.stringify(written)).not.toContain("Erasable");
    });
  }, 30_000);

  it("a digest that is not its document's, and a document kept for a row plan, are counted and named", async () => {
    await withDocumentPlans(pool, async () => {
      const stale = await plant(smallRoom().stored);
      await pool.query("UPDATE plan_documents SET content_digest = repeat('0', 64) WHERE configuration_id = $1", [stale]);
      const [row] = await db.insert(schema.configurations)
        .values({ venueId, spaceId, userId: ownerId, name: "TEST ONLY row plan", layoutStyle: "custom" }).returning({ id: schema.configurations.id });
      if (row === undefined) throw new Error("The row plan was not made");
      const kept = documentOf();
      await pool.query("INSERT INTO plan_documents (configuration_id, schema, document, content_digest) VALUES ($1, $2, $3::jsonb, $4)",
        [row.id, kept.schema, JSON.stringify(kept), planStoredContentDigest(kept)]);
      try {
        expect(await verifyPlanProjections(db)).toEqual({ checked: 2, mismatched: 2, unread: 0 });
        expect(new Map((await auditOf([stale, row.id])).map((one) => [one.targetId, one.metadata]))).toEqual(new Map([
          [stale, { differences: 1, fields: { "content-digest": 1 } }],
          [row.id, { differences: 1, fields: { "document-of-a-row-plan": 1 } }],
        ]));
      } finally {
        await pool.query("DELETE FROM configurations WHERE id = $1", [row.id]);
      }
    });
  }, 30_000);

  it("a plan whose comparison fails is counted and named, and every other plan is compared all the same", async () => {
    await withDocumentPlans(pool, async () => {
      const failing = await plant(smallRoom().stored);
      const without = await plant(smallRoom().stored);
      await pool.query("DELETE FROM plan_documents WHERE configuration_id = $1", [without]);
      const clean = await plant(smallRoom().stored);
      // Listed in this order: those changed last come first.
      for (const [plan, day] of [[failing, 3], [without, 2], [clean, 1]] as const) {
        await pool.query("UPDATE configurations SET updated_at = $2 WHERE id = $1", [plan, new Date(Date.UTC(2026, 10, day))]);
      }
      let reads = 0;
      const once = new Proxy(db, {
        get: (whole, key) => key !== "transaction" ? Reflect.get(whole, key) as unknown
          : (...given: Parameters<Database["transaction"]>) => (reads += 1) === 1
            ? Promise.reject(new Error("Failed query: params: Morag Erasable")) : whole.transaction(...given),
      });
      expect(await verifyPlanProjections(once)).toEqual({ checked: 2, mismatched: 1, unread: 1 });
      const written = await auditOf([failing, without, clean]);
      expect(written.map((one) => [one.targetId, one.action, one.metadata])).toEqual([
        [failing, "plan.not_compared_with_document", {}],
        [without, DIFFERS, { differences: 1, fields: { "document-missing": 1 } }],
      ]);
      expect(JSON.stringify(written)).not.toContain("Erasable");
    });
  }, 30_000);

  it("rounding, write tokens and notes are not differences", async () => {
    await withDocumentPlans(pool, async () => {
      // Numbers a column cannot keep as they were sent: half a figure more than it holds, a turn past its size, a scale
      // under its least, and sums a device makes. The database rounds the row; the document keeps what was sent.
      const awkward: readonly Partial<StoredPlanPiece>[] = [
        { positionX: 1.0005, positionY: 0.1 + 0.2, positionZ: -2.0005 },
        { positionX: 2.6745, positionZ: 1e-7, rotationY: 0.000005 },
        { rotationX: 0.123455, rotationY: -0.785398163, rotationZ: -0.000005 },
        { rotationY: 1234.56789, rotationX: 999.999999 },
        { scale: 0.0004 }, { scale: 99.9999 }, { scale: 1.0005 }, { positionX: 99_999.999, positionZ: -99_999.999 },
      ];
      const pieces = awkward.map((numbers) => piece({ id: randomUUID(), ...numbers }));
      const noted = pieces[0]?.id ?? "";
      const plan = await plant(documentOf(...pieces), new Map([[noted, "As it was written"]]));
      expect(await verifyPlanProjections(db)).toEqual({ checked: 1, mismatched: 0, unread: 0 });

      // A note changed, one added, one gone; and every row's write token its own again.
      await changeRows((client) => client.query(`UPDATE placed_objects SET metadata = '{"notes": "Reworded since"}' WHERE id = $1`, [noted]));
      await changeRows((client) => client.query(`UPDATE placed_objects SET metadata = '{"notes": {"kept": "as an object"}}' WHERE id = $1`, [pieces[1]?.id]));
      expect(await verifyPlanProjections(db)).toEqual({ checked: 1, mismatched: 0, unread: 0 });
      await changeRows((client) => client.query("UPDATE placed_objects SET metadata = metadata - 'notes' WHERE id = $1", [noted]));
      await changeRows((client) => client.query("UPDATE placed_objects SET coordinate_write_token = gen_random_uuid() WHERE id = $1", [pieces[2]?.id]));
      expect(await verifyPlanProjections(db)).toEqual({ checked: 1, mismatched: 0, unread: 0 });
      expect(await auditOf([plan])).toEqual([]);
    });
  }, 30_000);

  it("it repairs nothing", async () => {
    await withDocumentPlans(pool, async () => {
      const room = smallRoom();
      const plan = await plant(room.stored);
      await db.insert(planDocumentSaves).values({ configurationId: plan, saveId: randomUUID(), revision: 1, notesInId: false });
      await changeRows((client) => client.query("DELETE FROM placed_objects WHERE id = $1", [room.chairs[1]]));
      await changeRows((client) => client.query(
        "UPDATE placed_objects SET position_z = 11, coordinate_write_token = gen_random_uuid() WHERE id = $1", [room.lectern]));
      const before = await everythingOf(plan);
      expect(await verifyPlanProjections(db)).toEqual({ checked: 1, mismatched: 1, unread: 0 });
      expect(await everythingOf(plan)).toEqual(before);
      // So it is found again the next night, and said again.
      expect(await verifyPlanProjections(db)).toEqual({ checked: 1, mismatched: 1, unread: 0 });
      expect((await auditOf([plan])).map((row) => row.metadata)).toEqual(Array.from({ length: 2 }, () => ({
        differences: 2, fields: { positionZ: 1, "row-missing": 1 },
      })));
      expect(await everythingOf(plan)).toEqual(before);
    });
  }, 30_000);

  it("a save that lands while a plan is read is no difference", async () => {
    await withDocumentPlans(pool, async () => {
      const before = smallRoom().stored;
      const plan = await plant(before);
      const after = documentOf(...before.room.pieces.slice(1));
      const saving = await pool.connect();
      try {
        // The save holds the rows' table, so the check reads the plan and its document and then waits for the rows.
        await saving.query("BEGIN");
        await saving.query("LOCK TABLE placed_objects IN ACCESS EXCLUSIVE MODE");
        const holder = (await saving.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows[0]?.pid;
        const check = verifyPlanProjections(db);
        const state = { ended: false };
        const ended = (): void => { state.ended = true; };
        void check.then(ended, ended);
        // Asked outside the save's transaction: inside one, PostgreSQL goes on showing the sessions it first saw there.
        const waiting = async (): Promise<number> => (await pool.query<{ n: number }>(
          "SELECT count(*)::int AS n FROM pg_stat_activity WHERE $1::int = ANY (pg_blocking_pids(pid))", [holder])).rows[0]?.n ?? 0;
        const until = Date.now() + 7_000;
        while (await waiting() === 0) {
          if (state.ended) throw new Error(`The check ended without waiting for the rows: ${JSON.stringify(await check)}`);
          if (Date.now() > until) throw new Error("The check never waited for the rows");
          await new Promise((resolve) => { setTimeout(resolve, 20); });
        }
        await saving.query("SELECT set_config($1, 'document', true)", [PLAN_ROWS_WRITER_SETTING]);
        await saving.query("UPDATE plan_documents SET document = $2::jsonb, content_digest = $3 WHERE configuration_id = $1",
          [plan, JSON.stringify(after), planStoredContentDigest(after)]);
        await saving.query("DELETE FROM placed_objects WHERE id = $1", [before.room.pieces[0]?.id]);
        await saving.query("UPDATE placed_objects SET sort_order = sort_order - 1 WHERE configuration_id = $1", [plan]);
        await saving.query("COMMIT");
        expect(await check).toEqual({ checked: 1, mismatched: 0, unread: 0 });
      } finally {
        await saving.query("ROLLBACK").catch(() => undefined);
        saving.release();
      }
      // The save itself left the plan whole: read afterwards it is clean too.
      expect(await verifyPlanProjections(db)).toEqual({ checked: 1, mismatched: 0, unread: 0 });
      expect(await auditOf([plan])).toEqual([]);
    });
  }, 30_000);

  it("a check with a limit reads the plans changed last, and refuses a limit that is none", async () => {
    await withDocumentPlans(pool, async () => {
      const plans: string[] = [];
      for (const day of [1, 3, 2]) {
        const plan = await plant(documentOf());
        await pool.query("UPDATE configurations SET updated_at = $2 WHERE id = $1", [plan, new Date(Date.UTC(2026, 10, day))]);
        await pool.query("DELETE FROM plan_documents WHERE configuration_id = $1", [plan]);
        plans.push(plan);
      }
      expect(await verifyPlanProjections(db, { limit: 2 })).toEqual({ checked: 2, mismatched: 2, unread: 0 });
      expect((await auditOf(plans)).map((row) => row.targetId)).toEqual([plans[1], plans[2]]);
      for (const limit of [0, -1, 1.5, Number.NaN]) await expect(verifyPlanProjections(db, { limit })).rejects.toThrow(RangeError);
    });
  }, 30_000);

  it("save records older than thirty days go and newer ones stay", async () => {
    await withDocumentPlans(pool, async () => {
      const plan = await plant(documentOf());
      const now = new Date("2026-12-22T02:00:00.000Z");
      const ages: readonly (readonly [number, string])[] = [
        [400 * DAY_MS, "last year's"], [31 * DAY_MS, "a day past it"], [30 * DAY_MS + 1, "a moment past it"],
        [30 * DAY_MS, "exactly thirty days"], [29.5 * DAY_MS, "half a day short of it"], [0, "this moment's"],
      ];
      await db.insert(planDocumentSaves).values(ages.map(([age], index) => ({
        configurationId: plan, saveId: randomUUID(), revision: index + 2, notesInId: false, savedAt: new Date(now.getTime() - age),
      })));
      expect(await pruneOldSaveRecords(db, 30, now)).toBe(3);
      const left = await db.select({ revision: planDocumentSaves.revision }).from(planDocumentSaves)
        .where(eq(planDocumentSaves.configurationId, plan)).orderBy(asc(planDocumentSaves.revision));
      expect(left.map(({ revision }) => ages[revision - 2]?.[1])).toEqual(["exactly thirty days", "half a day short of it", "this moment's"]);
      expect(await pruneOldSaveRecords(db, 30, now)).toBe(0);
    });
  }, 30_000);

  it("with no document plan it counts none", async () => {
    await withDocumentPlans(pool, async () => {
      // As it is while saving is closed: every plan is a row plan, whatever stands on its rows.
      const [plan] = await db.insert(schema.configurations)
        .values({ venueId, spaceId, userId: ownerId, name: "TEST ONLY row plan", layoutStyle: "custom" }).returning({ id: schema.configurations.id });
      if (plan === undefined) throw new Error("The row plan was not made");
      await db.insert(schema.placedObjects).values({ configurationId: plan.id, assetDefinitionId: chairId, positionX: "3", positionY: "0", positionZ: "3",
        metadata: { displayLabel: "Table 1" }, coordinateWriteToken: randomUUID() });
      const before = await everythingOf(plan.id);
      expect(await verifyPlanProjections(db)).toEqual({ checked: 0, mismatched: 0, unread: 0 });
      expect(await pruneOldSaveRecords(db, 30, new Date())).toBe(0);
      expect(await everythingOf(plan.id)).toEqual(before);
      expect(await auditOf([plan.id])).toEqual([]);
    });
  }, 30_000);
});
