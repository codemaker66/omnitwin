import { randomUUID } from "node:crypto";
import { Pool, type PoolClient } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { eq } from "drizzle-orm";
import { StoredPlanDocumentV1Schema } from "@omnitwin/types/plan-document";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as schema from "../db/schema.js";
import { PLAN_ROWS_WRITER_SETTING } from "../lib/plan-rows-guard.js";
import { removeLapsedPieceNotes } from "../services/piece-note-retention.js";
import { verifyPlanProjections } from "../services/plan-verify.js";
import { sqlStateOf } from "../utils/sql-state.js";
import { plantDocumentPlan, withDocumentPlans } from "./helpers/document-plan.js";

// ---------------------------------------------------------------------------
// The note-keeping pass and the plan it takes notes from (T-993), on the
// migrated disposable cluster: what the pass holds of the plan's own row
// while it works, and what a save that meets it waits for. Row locks are
// database behaviour a mock cannot prove. The cluster is shared by the
// platform suites, so these cases assert on their own rows, never on totals.
//
// Never loads .env or falls back to DATABASE_URL.
// ---------------------------------------------------------------------------

const target = process.env["VENVIEWER_PLATFORM_TEST_DATABASE_URL"];
if (target !== undefined) {
  const parsed = new URL(target);
  if (parsed.protocol !== "postgresql:" || parsed.hostname !== "127.0.0.1" || parsed.port !== "55477"
    || parsed.pathname !== "/venviewer_platform_test" || parsed.search || parsed.hash) {
    throw new Error("Piece-note removal tests require the explicit disposable platform database");
  }
}

/** A row held on a connection of its own while a case runs. */
interface Hold {
  /** Ends the hold. */
  letGo(): Promise<void>;
  /** Keeps something the case started, so that it has settled before the next case begins. */
  keep<T>(running: Promise<T>): Promise<T>;
}

/** A save's copy of a plan: the count of removals it was read at, and the note it holds for one piece. */
interface SaveCopy {
  readonly readAt: number;
  readonly pieceId: string;
  readonly note: string;
}

/** A row the pass must wait for part-way through a plan's copies: what it is, its table, and the pass's statement that waits (ILIKE). */
interface Gate {
  readonly what: string;
  readonly table: string;
  readonly waitsLike: string;
  readonly copy: "logId" | "historyId" | "sheetId" | "taskId";
}

const GATES: readonly Gate[] = [
  { what: "a logged change", table: "action_log", waitsLike: '%from "action_log"%', copy: "logId" },
  { what: "a history entry", table: "configuration_layout_revisions", waitsLike: '%from "configuration_layout_revisions"%', copy: "historyId" },
  { what: "an issued sheet", table: "configuration_sheet_snapshots", waitsLike: '%from "configuration_sheet_snapshots"%', copy: "sheetId" },
  { what: "a setup task", table: "ops_tasks", waitsLike: '%update "ops_tasks"%', copy: "taskId" },
];

// Thirty seconds a case: a case with two connections in flight waits on
// several locks in turn, which the default ten-second budget can cut short on
// a loaded machine.
describe.skipIf(target === undefined)("the note-keeping pass and the plan it takes notes from, on migrated PostgreSQL", { timeout: 30_000 }, () => {
  const APP_NAME = `piece_note_removals_${randomUUID()}`;
  const venueId = randomUUID();
  const spaceId = randomUUID();
  const assetId = randomUUID();
  let pool: Pool;
  let db: ReturnType<typeof drizzle<typeof schema>>;

  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    pool = new Pool({ connectionString: target, application_name: APP_NAME, max: 6,
      options: "-c statement_timeout=10000 -c lock_timeout=8000" });
    expect((await pool.query<{ name: string }>("SELECT current_database() AS name")).rows[0]?.name)
      .toBe("venviewer_platform_test");
    db = drizzle(pool, { schema });
    await db.insert(schema.venues).values({ id: venueId, name: "TEST ONLY piece-note removals", slug: venueId, address: "Disposable fixture" });
    await db.insert(schema.spaces).values({ id: spaceId, venueId, name: "Grand Hall", slug: "grand-hall", widthM: "10", lengthM: "21", heightM: "8",
      floorPlanOutline: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 21 }, { x: 0, y: 21 }] });
    await db.insert(schema.assetDefinitions).values({ id: assetId, name: "TEST ONLY round", category: "table", widthM: "1.8", depthM: "1.8", heightM: "0.75" });
  });
  afterAll(async () => { await pool?.end(); });

  /** A plan kept as rows, with nothing on it yet. */
  async function plan(): Promise<string> {
    const id = randomUUID();
    await db.insert(schema.configurations).values({ id, venueId, spaceId, userId: null, name: "TEST ONLY plan", layoutStyle: "dinner-rounds" });
    return id;
  }

  /** One piece with a note on the plan, and every other copy of the note: a
   *  history entry, an issued sheet's plan and rows, a logged change and a
   *  setup task. The pass locks only rows that hold a note, so each is one. */
  async function notedPiece(planId: string, note: string) {
    const [piece] = await db.insert(schema.placedObjects).values({
      configurationId: planId, assetDefinitionId: assetId, positionX: "1", positionY: "0", positionZ: "1",
      coordinateWriteToken: randomUUID(), metadata: { notes: note, displayLabel: "Table 5" },
    }).returning({ id: schema.placedObjects.id });
    if (piece === undefined) throw new Error("piece fixture missing");
    const [history] = await db.insert(schema.configurationLayoutRevisions).values({ configurationId: planId, revision: 1, source: "authenticated_batch",
      payload: { objects: [{ id: piece.id, metadata: { notes: note, displayLabel: "Table 5" } }] } })
      .returning({ id: schema.configurationLayoutRevisions.id });
    if (history === undefined) throw new Error("history fixture missing");
    const sheetId = randomUUID();
    await db.insert(schema.configurationSheetSnapshots).values({ id: sheetId, configurationId: planId, version: 1, sourceHash: "b".repeat(64),
      payload: { floorPlan: { objects: [{ objectId: piece.id, label: "Table 5", note }] },
        phases: [{ phase: "setup", zones: [{ zone: "main", rows: [{ key: "round", qty: 1, notes: note }] }] }] } });
    const logId = randomUUID();
    await db.insert(schema.actionLog).values({ id: logId, configurationId: planId, batchId: randomUUID(), revision: 1, submittedBy: randomUUID(),
      actor: { kind: "operator" }, intent: "object.update", provenance: { surface: "planner" }, recordedTs: new Date(),
      payload: { label: "Edit note", added: [], removed: [], updated: [{ id: piece.id, before: { notes: "" }, after: { notes: note } }] },
      inverse: { label: "Edit note", added: [], removed: [], updated: [{ id: piece.id, before: { notes: note }, after: { notes: "" } }] } });
    const [pack] = await db.insert(schema.handoffPacks).values({ configId: planId, snapshotId: sheetId, snapshotHash: "b".repeat(64),
      sourceLabel: "TEST ONLY", summary: "TEST ONLY pack" }).returning({ id: schema.handoffPacks.id });
    if (pack === undefined) throw new Error("pack fixture missing");
    const [task] = await db.insert(schema.opsTasks).values({ handoffPackId: pack.id, kind: "setup", title: "Set 1 x Round",
      detail: `Place in Main during Setup. Notes: ${note}` }).returning({ id: schema.opsTasks.id });
    if (task === undefined) throw new Error("task fixture missing");
    return { pieceId: piece.id, historyId: history.id, sheetId, logId, taskId: task.id };
  }

  /** A plan kept as one document, with one noted piece among its rows, as the
   *  document's writer leaves it: the rows are what the document says, and the
   *  note is on its row alone. Only inside withDocumentPlans, which removes it. */
  async function documentPlan(note: string): Promise<{ id: string; pieceId: string }> {
    const id = randomUUID();
    const pieceId = randomUUID();
    const stored = StoredPlanDocumentV1Schema.parse({
      schema: "plan-document.v1", frame: "real_m_v1", rigidGroups: null, counts: { plannedGuests: null }, brief: null,
      room: { tableSets: null, pieces: [{ id: pieceId, assetDefinitionId: assetId, label: "Table 5",
        positionX: 1, positionY: 0, positionZ: 1, rotationX: 0, rotationY: 0, rotationZ: 0, scale: 1 }] },
    });
    await plantDocumentPlan(pool, { id, venueId, spaceId, ownerId: null, isPublicPreview: false, stored, notes: new Map([[pieceId, note]]) });
    return { id, pieceId };
  }

  /** The stored document's own row: the document as text, its digest and its time. */
  async function storedDocument(planId: string) {
    const { rows } = await pool.query<{ document: string; digest: string; updatedAt: string }>(
      `select document::text as document, content_digest as digest, updated_at::text as "updatedAt" from plan_documents where configuration_id = $1`, [planId]);
    return rows;
  }

  /** Every copy on the plan that can hold a piece's note, as one text. */
  async function everyCopy(planId: string): Promise<string> {
    const { rows } = await pool.query<{ copies: string }>(
      `select coalesce((select string_agg(metadata::text, ' ') from placed_objects where configuration_id = $1), '')
        || coalesce((select string_agg(payload::text, ' ') from configuration_layout_revisions where configuration_id = $1), '')
        || coalesce((select string_agg(payload::text, ' ') from configuration_sheet_snapshots where configuration_id = $1), '')
        || coalesce((select string_agg(payload::text || coalesce(inverse::text, ''), ' ') from action_log where configuration_id = $1), '')
        || coalesce((select string_agg(t.detail, ' ') from ops_tasks t join handoff_packs p on p.id = t.handoff_pack_id where p.config_id = $1), '')
        as copies`, [planId]);
    return rows[0]?.copies ?? "";
  }

  /** What the plan's own row holds: its revision, its time, its count of
   *  removals and the count at the pass's last removal. */
  async function planRow(planId: string) {
    const [row] = await db.select({ revision: schema.configurations.revision, updatedAt: schema.configurations.updatedAt,
      removals: schema.configurations.removals, notesRemovedAt: schema.configurations.notesRemovedAt })
      .from(schema.configurations).where(eq(schema.configurations.id, planId));
    if (row === undefined) throw new Error("plan fixture missing");
    return row;
  }

  /** What the audit log holds about the plan, oldest first: each row's action and what it counted. */
  async function audited(planId: string): Promise<[string, unknown][]> {
    const rows = await db.select({ action: schema.generalAuditLog.action, metadata: schema.generalAuditLog.metadata })
      .from(schema.generalAuditLog).where(eq(schema.generalAuditLog.targetId, planId)).orderBy(schema.generalAuditLog.createdAt);
    return rows.map((row): [string, unknown] => [row.action, row.metadata]);
  }

  // A save that reads the plan's count of removals, as a save of a plan kept
  // as one document will: it takes the plan's row, and when the count there
  // is not the one its copy was read at, words have been taken out since, so
  // it writes nothing and says so. These statements stand in for that save
  // until the route that makes it exists.

  /** The save takes the plan's row; the count it finds there. */
  async function saveBegins(save: PoolClient, planId: string): Promise<number> {
    await save.query("begin");
    const { rows } = await save.query<{ removals: number }>("select removals from configurations where id = $1 for update", [planId]);
    const found = rows[0]?.removals;
    if (found === undefined) throw new Error("plan fixture missing");
    return found;
  }

  /** The save ends: refused when the count moved since its copy was read,
   *  else its copy's note is written to the piece and to a new history entry
   *  under the plan's next revision. */
  async function saveEnds(save: PoolClient, planId: string, copy: SaveCopy, found: number): Promise<"WORDS_REMOVED" | "saved"> {
    if (found !== copy.readAt) {
      await save.query("rollback");
      return "WORDS_REMOVED";
    }
    const advanced = await save.query<{ revision: number }>(
      "update configurations set revision = revision + 1, updated_at = now() where id = $1 returning revision", [planId]);
    const revision = advanced.rows[0]?.revision;
    if (revision === undefined) throw new Error("plan fixture missing");
    await save.query("select set_config($1, 'document', true)", [PLAN_ROWS_WRITER_SETTING]);
    await save.query("update placed_objects set metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object('notes', $2::text) where id = $1",
      [copy.pieceId, copy.note]);
    await save.query("insert into configuration_layout_revisions (configuration_id, revision, source, payload) values ($1, $2, 'authenticated_batch', $3::jsonb)",
      [planId, revision, JSON.stringify({ objects: [{ id: copy.pieceId, metadata: { notes: copy.note } }] })]);
    await save.query("commit");
    return "saved";
  }

  /** Runs `work` with a connection for a save, rolled back and handed back however `work` ends. */
  async function withSave<T>(work: (save: PoolClient) => Promise<T>): Promise<T> {
    const save = await pool.connect();
    try {
      return await work(save);
    } finally {
      await save.query("rollback").catch(() => undefined);
      save.release();
    }
  }

  /** Waits until `count` statements of this suite like `pattern` (ILIKE) wait
   *  on a lock. Asked outside any transaction, so each look is a new one. */
  async function lockWaits(pattern: string, count = 1): Promise<void> {
    for (let attempt = 0; attempt < 200; attempt += 1) {
      const waiting = await pool.query<{ n: number }>(
        "select count(*)::int as n from pg_stat_activity where application_name = $1 and wait_event_type = 'Lock' and query ilike $2", [APP_NAME, pattern]);
      if ((waiting.rows[0]?.n ?? 0) >= count) return;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    const others = await pool.query<{ query: string }>(
      "select left(query, 160) as query from pg_stat_activity where application_name = $1 and wait_event_type = 'Lock'", [APP_NAME]);
    throw new Error(`nothing waited on a lock in a statement like ${pattern}; waiting instead: ${others.rows.map((row) => row.query).join(" | ") || "nothing"}`);
  }

  /** Runs `work` while a connection of its own holds the rows `statement`
   *  locks. The hold ends when `work` lets go, or when it ends; whatever
   *  `work` kept has settled before this returns, so a case that fails while
   *  something waits leaves nothing running into the next. */
  async function whileHeld<T>(statement: string, params: readonly string[], work: (hold: Hold) => Promise<T>): Promise<T> {
    const holder = await pool.connect();
    const running: Promise<unknown>[] = [];
    try {
      await holder.query("begin");
      await holder.query(statement, [...params]);
      return await work({
        letGo: async () => { await holder.query("commit"); },
        keep: (started) => {
          running.push(started.catch(() => undefined));
          return started;
        },
      });
    } finally {
      await holder.query("rollback").catch(() => undefined);
      holder.release();
      await Promise.allSettled(running);
    }
  }

  /** Whether a lock of that strength on the plan's row would have to wait
   *  now: the refusal's SQLSTATE, or null when it is granted. Asked and let
   *  go in one statement. */
  async function refusal(planId: string, strength: "for share" | "for key share"): Promise<string | null> {
    try {
      await pool.query(`select id from configurations where id = $1 ${strength} nowait`, [planId]);
      return null;
    } catch (error) {
      return sqlStateOf(error) ?? "unknown";
    }
  }

  it("holds the plan's row as an update of it does while it works, and no harder", async () => {
    const id = await plan();
    const copies = await notedPiece(id, "SECRET-HELD seat 4");
    await whileHeld("select id from configuration_layout_revisions where id = $1 for update", [copies.historyId], async (hold) => {
      const pass = hold.keep(removeLapsedPieceNotes(db, [id], false));
      // The pass has taken the plan's row and rewritten the piece, and waits to read the history entry.
      await lockWaits('%from "configuration_layout_revisions"%');
      // What the write of a single piece asks of the plan's row waits for the pass...
      expect(await refusal(id, "for share")).toBe("55P03");
      // ...and what a row that only refers to the plan asks (a new history entry, a handoff pack) does not.
      expect(await refusal(id, "for key share")).toBeNull();
      await hold.letGo();
      expect(await pass).toMatchObject({ failed: 0, failedStates: [], pieces: 1, revisions: 1 });
    });
    expect(await everyCopy(id)).not.toContain("SECRET");
  });

  it("makes a save's advance of the plan's revision wait for the pass at the plan's row, and both finish", async () => {
    const id = await plan();
    const copies = await notedPiece(id, "SECRET-ADVANCE seat 4");
    const before = await planRow(id);
    const save = await pool.connect();
    try {
      await whileHeld("select id from configuration_layout_revisions where id = $1 for update", [copies.historyId], async (hold) => {
        const pass = hold.keep(removeLapsedPieceNotes(db, [id], false));
        await lockWaits('%from "configuration_layout_revisions"%');
        // A save, as every save goes: the plan's revision first, then its pieces.
        await save.query("begin");
        const advance = hold.keep(save.query("update configurations set revision = revision + 1, updated_at = now() where id = $1", [id]));
        await lockWaits("%update configurations set revision%");
        await hold.letGo();
        await advance;
        await save.query("update placed_objects set metadata = metadata where configuration_id = $1", [id]);
        await save.query("commit");
        expect(await pass).toMatchObject({ failed: 0, failedStates: [] });
      });
    } finally {
      await save.query("rollback").catch(() => undefined);
      save.release();
    }
    // The save's advance and the pass's count are both on the plan's row.
    expect(await planRow(id)).toMatchObject({ revision: before.revision + 1, removals: before.removals + 1 });
    expect(await everyCopy(id)).not.toContain("SECRET");
  });

  it("takes the note from a piece of a plan kept as one document, and leaves the stored document as it was", async () => {
    await withDocumentPlans(pool, async () => {
      const kept = await documentPlan("SECRET-DOCUMENT seat 4");
      const before = await storedDocument(kept.id);
      expect(before).toHaveLength(1);
      expect(await removeLapsedPieceNotes(db, [kept.id], false)).toMatchObject({ failed: 0, failedStates: [], layouts: 1, pieces: 1 });
      const { rows } = await pool.query<{ metadata: unknown }>("select metadata from placed_objects where id = $1", [kept.pieceId]);
      expect(rows).toEqual([{ metadata: { displayLabel: "Table 5" } }]);
      expect(await storedDocument(kept.id)).toEqual(before);
      // The nightly check, which reads no note, still finds the rows what the document says.
      expect(await verifyPlanProjections(db)).toEqual({ checked: 1, mismatched: 0, unread: 0 });
      // Counted on the plan's own row, whichever way the plan is kept.
      expect(await planRow(kept.id)).toMatchObject({ removals: 2, notesRemovedAt: 2 });
    });
  });

  it("counts one removal on the plan for a pass that took notes from it, and moves nothing else of the plan", async () => {
    const id = await plan();
    await notedPiece(id, "SECRET-COUNTED seat 4");
    // As after three erasures: the count stands at 4, and the pass last took notes at 1.
    await pool.query("update configurations set removals = 4 where id = $1", [id]);
    const before = await planRow(id);
    expect(await removeLapsedPieceNotes(db, [id], false))
      .toMatchObject({ failed: 0, failedStates: [], layouts: 1, pieces: 1, revisions: 1, sheets: 1, actionLog: 1, opsTasks: 1, changedLines: 0, gangways: 0 });
    // The count, and the count at the pass's last removal, which follows it; the revision and the time stay.
    expect(await planRow(id)).toEqual({ ...before, removals: 5, notesRemovedAt: 5 });
    expect(await audited(id)).toEqual([["retention.piece_notes_removed", { pieces: 1, revisions: 1, sheets: 1, actionLog: 1, opsTasks: 1, changedLines: 0, gangways: 0 }]]);
    expect(await everyCopy(id)).not.toContain("SECRET");
  });

  it("counts nothing for a pass that took no note, for a dry run, or for a second pass over the same plan", async () => {
    const bare = await plan();
    const noted = await plan();
    await notedPiece(noted, "SECRET-ONCE seat 4");
    const before = { bare: await planRow(bare), noted: await planRow(noted) };
    // A plan with no note: nothing is taken, so nothing is counted or recorded.
    expect(await removeLapsedPieceNotes(db, [bare], false)).toMatchObject({ failed: 0, layouts: 0 });
    expect(await planRow(bare)).toEqual(before.bare);
    expect(await audited(bare)).toEqual([]);
    // A dry run says what it would take, and takes and counts nothing.
    expect(await removeLapsedPieceNotes(db, [noted], true)).toMatchObject({ failed: 0, layouts: 1, pieces: 1 });
    expect(await planRow(noted)).toEqual(before.noted);
    expect(await everyCopy(noted)).toContain("SECRET-ONCE");
    expect(await audited(noted)).toEqual([]);
    // The pass itself counts once; a second pass finds no note and counts nothing.
    const taken = { ...before.noted, removals: before.noted.removals + 1, notesRemovedAt: before.noted.removals + 1 };
    expect(await removeLapsedPieceNotes(db, [noted], false)).toMatchObject({ failed: 0, layouts: 1, pieces: 1 });
    expect(await planRow(noted)).toEqual(taken);
    expect(await removeLapsedPieceNotes(db, [noted], false)).toMatchObject({ failed: 0, layouts: 0, pieces: 0 });
    expect(await planRow(noted)).toEqual(taken);
    expect(await audited(noted)).toHaveLength(1);
  });

  it("tells a save whose copy was read before the pass that words were removed, and the note is not stored again", async () => {
    const id = await plan();
    const copies = await notedPiece(id, "SECRET-BEFORE seat 4");
    const copy: SaveCopy = { readAt: (await planRow(id)).removals, pieceId: copies.pieceId, note: "SECRET-BEFORE seat 4" };
    expect(await removeLapsedPieceNotes(db, [id], false)).toMatchObject({ failed: 0, failedStates: [], pieces: 1 });
    expect(await withSave(async (save) => await saveEnds(save, id, copy, await saveBegins(save, id)))).toBe("WORDS_REMOVED");
    expect((await planRow(id)).removals).toBe(copy.readAt + 1);
    expect(await everyCopy(id)).not.toContain("SECRET");
  });

  it("waits at the plan's row for a save that holds it, takes the note that save wrote, and tells the next save from the same copy that words were removed", async () => {
    const id = await plan();
    const copies = await notedPiece(id, "SECRET-DURING seat 4");
    const copy: SaveCopy = { readAt: (await planRow(id)).removals, pieceId: copies.pieceId, note: "SECRET-DURING seat 4" };
    const running: Promise<unknown>[] = [];
    try {
      await withSave(async (save) => {
        const found = await saveBegins(save, id);
        const pass = removeLapsedPieceNotes(db, [id], false);
        running.push(pass.catch(() => undefined));
        // The pass waits at its first statement, the plan's row, which the save holds.
        await lockWaits('%select "id" from "configurations"%');
        expect(await saveEnds(save, id, copy, found)).toBe("saved");
        // The save's note is on the piece and in its new history entry; the pass, let through, takes both.
        expect(await pass).toMatchObject({ failed: 0, failedStates: [], pieces: 1, revisions: 2 });
      });
      expect(await withSave(async (save) => await saveEnds(save, id, copy, await saveBegins(save, id)))).toBe("WORDS_REMOVED");
    } finally {
      await Promise.allSettled(running);
    }
    expect((await planRow(id)).removals).toBe(copy.readAt + 1);
    expect(await everyCopy(id)).not.toContain("SECRET");
  });

  it.each(GATES)("keeps a save out of the plan while the pass waits for $what, and then tells it that words were removed", async (gate) => {
    const id = await plan();
    const copies = await notedPiece(id, "SECRET-BETWEEN seat 4");
    const copy: SaveCopy = { readAt: (await planRow(id)).removals, pieceId: copies.pieceId, note: "SECRET-BETWEEN seat 4" };
    const answered = await withSave(async (save) => await whileHeld(`select id from ${gate.table} where id = $1 for update`, [copies[gate.copy]], async (hold) => {
      const pass = hold.keep(removeLapsedPieceNotes(db, [id], false));
      await lockWaits(gate.waitsLike);
      // The pass is part-way through the plan's copies. The save waits for the plan's row, which the pass holds.
      const begun = hold.keep(saveBegins(save, id));
      await lockWaits("%select removals from configurations%");
      await hold.letGo();
      expect(await pass).toMatchObject({ failed: 0, failedStates: [] });
      return await saveEnds(save, id, copy, await begun);
    }));
    expect(answered).toBe("WORDS_REMOVED");
    expect((await planRow(id)).removals).toBe(copy.readAt + 1);
    expect(await everyCopy(id)).not.toContain("SECRET");
  });

  it("leaves the notes and the count as they were when the pass fails on the plan, and counts once when it next succeeds", async () => {
    const id = await plan();
    const copies = await notedPiece(id, "SECRET-FAILED seat 4");
    const before = await planRow(id);
    await whileHeld("select id from configuration_sheet_snapshots where id = $1 for update", [copies.sheetId], async () => {
      expect(await removeLapsedPieceNotes(db, [id], false, { lockTimeoutMs: 200 })).toMatchObject({ failed: 1, failedStates: ["55P03"] });
      // The piece was rewritten before the pass met the held sheet: rolled back with the rest.
      const { rows } = await pool.query<{ note: string | null }>("select metadata ->> 'notes' as note from placed_objects where id = $1", [copies.pieceId]);
      expect(rows).toEqual([{ note: "SECRET-FAILED seat 4" }]);
      expect(await planRow(id)).toEqual(before);
    });
    expect(await removeLapsedPieceNotes(db, [id], false)).toMatchObject({ failed: 0, failedStates: [], pieces: 1 });
    expect(await planRow(id)).toEqual({ ...before, removals: before.removals + 1, notesRemovedAt: before.removals + 1 });
    expect((await audited(id)).map(([action]) => action)).toEqual(["retention.piece_notes_failed", "retention.piece_notes_removed"]);
    expect(await everyCopy(id)).not.toContain("SECRET");
  });

  // A save that meets the pass on a plan waits until the pass has finished
  // that plan, so how long the pass takes on a large plan is how long a
  // person's save can wait. This prints it and holds it to no limit: a limit
  // would fail on a slow machine for no fault of the code.
  it("takes a thousand pieces' notes from one plan in one pass, and prints how long the pass took", async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    const id = await plan();
    await pool.query(
      `insert into placed_objects (configuration_id, asset_definition_id, position_x, position_y, position_z, coordinate_write_token, metadata)
       select $1, $2, (n % 40) * 0.25, 0, (n / 40) * 0.25, gen_random_uuid(),
         jsonb_build_object('notes', 'SECRET-TIMED seat ' || n, 'displayLabel', 'Table ' || n)
       from generate_series(1, 1000) as n`, [id, assetId]);
    // The history entry of the save that wrote them: one row that holds all thousand notes.
    await pool.query(
      `insert into configuration_layout_revisions (configuration_id, revision, source, payload)
       select $1, 1, 'authenticated_batch', jsonb_build_object('objects', jsonb_agg(jsonb_build_object('id', id, 'metadata', metadata)))
       from placed_objects where configuration_id = $1`, [id]);
    const before = await planRow(id);
    // A connection with none of this suite's statement limits, so the time printed is the pass's own.
    const unhurried = new Pool({ connectionString: target, application_name: APP_NAME, max: 1 });
    try {
      const started = performance.now();
      const result = await removeLapsedPieceNotes(drizzle(unhurried, { schema }), [id], false);
      const ms = Math.round(performance.now() - started);
      // One line a script can find.
      console.log(`PASS-TIMING pieces=1000 ms=${String(ms)} history=1`);
      expect(result).toMatchObject({ failed: 0, failedStates: [], layouts: 1, pieces: 1000, revisions: 1 });
    } finally {
      await unhurried.end();
    }
    const { rows } = await pool.query<{ pieces: number; noted: number }>(
      "select count(*)::int as pieces, (count(*) filter (where metadata ? 'notes'))::int as noted from placed_objects where configuration_id = $1", [id]);
    expect(rows).toEqual([{ pieces: 1000, noted: 0 }]);
    expect(await everyCopy(id)).not.toContain("SECRET");
    expect(await planRow(id)).toEqual({ ...before, removals: before.removals + 1, notesRemovedAt: before.removals + 1 });
  }, 300_000);
});
