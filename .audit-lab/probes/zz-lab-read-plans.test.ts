// How PostgreSQL runs each batched read of the removal on a database large enough for a whole-table read to show:
// one layout of 3,000 logged changes, 400 saved revisions, 400 issued sheets, 500 pieces and 500 setup tasks
// among 300 other layouts. Each statement is taken as the removal itself sends it (first, middle and last batch
// of each table) and explained with its real run counts, inside a transaction that is rolled back. A rehearsal
// over the large layout is timed read by read, to see whether a later batch costs more than an early one.
import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PIECE_NOTE_BATCH, removeLapsedPieceNotes } from "../services/piece-note-retention.js";
import {
  dbOf, fill, makeLayout, makePool, makeWorld, note, planOf, range, target, watchedPool, type Db, type Read, type Sizes, type World,
} from "./zz-lab-kit.js";

const NOTES = "read-plans";
const run = randomUUID().slice(0, 8);
const APP = { admin: `lab_admin_${run}`, now: `lab_now_${run}` };
const LARGE: Sizes = { pieces: 500, revisions: 400, sheets: 400, logged: 3000, tasks: 500 };
const OTHER: Sizes = { pieces: 10, revisions: 20, sheets: 20, logged: 40, tasks: 10 };
const OTHERS = 300;
const TABLES = ["configuration_layout_revisions", "configuration_sheet_snapshots", "action_log", "ops_tasks"] as const;
const INDEX_OF: Record<string, string> = {
  configuration_layout_revisions: "configuration_layout_revisions_config_revision_unique",
  configuration_sheet_snapshots: "config_sheet_snapshot_version_unique",
  action_log: "action_log_config_ordinal_idx",
};

interface Sent { sql: string; params: unknown[] }
const tableOf = (sql: string): string | undefined => /^select .*? from "([a-z_]+)"/su.exec(sql)?.[1];
const median = (values: readonly number[]): number => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;

describe.skipIf(target === undefined)("the plans of the removal's batched reads on a large database", () => {
  let admin: Pool;
  let db: Db;
  let world: World;
  let large = "";
  let empty = "";
  const sent: Sent[] = [];

  beforeAll(async () => {
    admin = makePool(APP.admin, undefined, 8);
    db = dbOf(admin);
    world = await makeWorld(db);
    const started = Date.now();
    for (const group of range(OTHERS / 6)) {
      await Promise.all(range(6).map(async (n) => {
        const id = await makeLayout(db, world);
        await fill(db, admin, world, id, OTHER, `LABOTHER${String(group * 6 + n)}x`);
      }));
    }
    large = await makeLayout(db, world);
    await fill(db, admin, world, large, LARGE, "LABLARGE");
    empty = await makeLayout(db, world);
    for (const table of ["placed_objects", ...TABLES, "handoff_packs", "configurations"]) await admin.query(`analyze ${table}`);
    const sizes = await admin.query<{ relname: string; rows: string; size: string }>(`select relname, n_live_tup::text as rows, pg_size_pretty(pg_total_relation_size(relid)) as size
      from pg_stat_user_tables where relname = any($1::text[]) order by relname`, [["placed_objects", ...TABLES]]);
    note(NOTES, { seededInMs: Date.now() - started, tables: sizes.rows });
    // The statements as the removal sends them, from a rehearsal over the large layout.
    const pool = makePool(APP.now);
    try {
      await removeLapsedPieceNotes(dbOf(pool, sent) as never, [large], true);
    } finally {
      await pool.end();
    }
  }, 600_000);
  afterAll(async () => { await admin?.end(); });

  for (const table of TABLES) {
    it(`reads ${table} a batch at a time through an index, never the whole table`, async () => {
      const batches = sent.filter((one) => tableOf(one.sql) === table);
      expect(batches.length).toBeGreaterThan(2);
      const chosen = { first: batches[0], middle: batches[Math.floor(batches.length / 2)], last: batches[batches.length - 1] };
      const plans: Record<string, string[]> = {};
      for (const [which, batch] of Object.entries(chosen)) {
        if (batch === undefined) continue;
        // The logged rows are read with row locks on a real run: the same statement with the locking clause.
        const sql = table === "action_log" ? `${batch.sql} for update` : batch.sql;
        plans[which] = await planOf(admin, sql, batch.params);
      }
      note(NOTES, { case: `the plans for ${table}`, batches: batches.length, statement: batches[1]?.sql.replace(/\s+/gu, " ").slice(0, 400),
        parametersOfTheMiddleBatch: chosen.middle?.params, plans });
      for (const plan of Object.values(plans)) {
        const text = plan.join("\n");
        expect(text).not.toContain(`Seq Scan on ${table}`);
        const index = INDEX_OF[table];
        if (index !== undefined) expect(text).toContain(index);
        // The setup tasks are read through their pack or through their own key: which one is recorded, not judged.
      }
    }, 120_000);
  }

  it("reads the large layout whole in bounded reads, and records what each read costs and how many statements a real run sends", async () => {
    const reads: Read[] = [];
    const pool = watchedPool(APP.now, reads);
    const statements: Sent[] = [];
    const counting = makePool(APP.now);
    try {
      const rehearsal = await removeLapsedPieceNotes(dbOf(pool) as never, [large], true);
      const perTable = Object.fromEntries(TABLES.map((table) => {
        const of = reads.filter((read) => read.table === table);
        return [table, { reads: of.length, mostRows: Math.max(0, ...of.map((read) => read.rows)), firstMs: of[0]?.ms,
          medianOfTheFirstTenMs: median(of.slice(0, 10).map((read) => read.ms)), medianOfTheLastTenMs: median(of.slice(-10).map((read) => read.ms)),
          slowestMs: Math.max(0, ...of.map((read) => read.ms)) }];
      }));
      const started = Date.now();
      const real = await removeLapsedPieceNotes(dbOf(counting, statements) as never, [large], false);
      const ms = Date.now() - started;
      const nothing = await removeLapsedPieceNotes(dbOf(counting) as never, [empty], true);
      note(NOTES, { case: "the large layout", rehearsal, perTable, real, realRunMs: ms, statementsOfTheRealRun: statements.length,
        rowsRewrittenOneStatementEach: statements.filter((one) => /^update /u.test(one.sql)).length, aLayoutWithNothing: nothing });
      for (const table of TABLES) {
        const of = reads.filter((read) => read.table === table);
        expect(Math.max(0, ...of.map((read) => read.rows)), table).toBeLessThanOrEqual(PIECE_NOTE_BATCH);
      }
      expect(rehearsal).toMatchObject({ layouts: 1, pieces: 500, revisions: 400, sheets: 400, actionLog: 3000, opsTasks: 500, failed: 0 });
      expect(real).toEqual(rehearsal);
      expect(nothing).toMatchObject({ layouts: 0, failed: 0 });
    } finally {
      await Promise.all([pool.end(), counting.end()]);
    }
  }, 300_000);
});
