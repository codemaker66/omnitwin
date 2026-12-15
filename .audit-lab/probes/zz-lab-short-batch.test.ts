// A locked batch that meets rows another transaction has just changed. The removal reads a layout's logged rows
// 25 at a time with row locks and stops at the first batch shorter than 25. If a batch could come back short
// because rows it waited for no longer match, while rows that still hold a note lie beyond it, the removal would
// stop early. Each case here holds rows with a transaction of the probe's own, starts the real removal, lets the
// holder commit, and then looks at what every read handed back and at what still holds a note.
import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as schema from "../db/schema.js";
import { PIECE_NOTE_BATCH, removeLapsedPieceNotes } from "../services/piece-note-retention.js";
import { loggedNotesWeighed } from "../services/zz-lab-other-forms.js";
import {
  auditsOf, dbOf, fill, heldBy, inlined, logRow, makeLayout, makePool, makeWorld, notedAction, note, range, settled, target, waiting,
  watchedPool, withGate, type Db, type Read, type World,
} from "./zz-lab-kit.js";

const NOTES = "short-batch";
const run = randomUUID().slice(0, 8);
const APP = { admin: `lab_admin_${run}`, now: `lab_now_${run}`, other: `lab_other_${run}` };
const BATCH = PIECE_NOTE_BATCH;
const LOGGED = 2 * BATCH + 3;

describe.skipIf(target === undefined)("a locked batch beside rows another transaction changes", () => {
  let admin: Pool;
  let db: Db;
  let world: World;

  beforeAll(async () => {
    admin = makePool(APP.admin, undefined, 6);
    db = dbOf(admin);
    world = await makeWorld(db);
    note(NOTES, { batch: BATCH, server: (await admin.query<{ v: string }>("select current_setting('server_version') as v")).rows[0]?.v,
      isolation: (await admin.query<{ v: string }>("select current_setting('default_transaction_isolation') as v")).rows[0]?.v });
  });
  afterAll(async () => { await admin?.end(); });

  /** The removal run on a layout of `count` logged notes while a transaction that has changed the rows at
   *  `positions` (in ordinal order) still holds them; that transaction commits once the removal waits on it. */
  async function beside(label: string, count: number, positions: readonly number[], change: "rewrite" | "delete") {
    const secret = `LABNOTE${randomUUID().slice(0, 8)}`;
    const id = await makeLayout(db, world);
    const made = await fill(db, admin, world, id, { pieces: 0, revisions: 0, sheets: 0, logged: count, tasks: 0 }, secret);
    const ids = positions.map((at) => made.logIds[at]);
    const statement = change === "rewrite"
      ? "update action_log set payload = jsonb_build_object('label', 'rewritten by another transaction'), inverse = null where id = any($1::uuid[])"
      : "delete from action_log where id = any($1::uuid[])";
    const reads: Read[] = [];
    const pool = watchedPool(APP.now, reads);
    try {
      return await withGate(admin, statement, [ids], async (letGo) => {
        const passing = settled(removeLapsedPieceNotes(dbOf(pool) as never, [id], false));
        const waiters = await waiting(admin, APP.now, 1);
        await letGo("commit");
        const outcome = await passing;
        const logged = reads.filter((read) => read.table === "action_log");
        const held = await heldBy(admin, id, secret);
        note(NOTES, { case: label, rows: count, changedByTheOther: positions.length, how: change,
          waitedIn: waiters.map((waiter) => `${waiter.wait_event}: ${waiter.q.slice(0, 70)}`),
          rowsEachReadHandedBack: logged.map((read) => read.rows), everyReadAskedForLocks: logged.every((read) => read.locks),
          outcome, stillHoldingANote: held, audit: await auditsOf(admin, id) });
        return { outcome, rows: logged.map((read) => read.rows), held };
      });
    } finally {
      await pool.end();
    }
  }

  it("fills its first batch from the rows after ten that another transaction rewrote at the start", async () => {
    const seen = await beside("ten rewritten at the start", LOGGED, range(10), "rewrite");
    expect(seen.outcome).toMatchObject({ ok: true, value: { actionLog: LOGGED - 10, failed: 0 } });
    expect(seen.rows).toEqual([BATCH, LOGGED - 10 - BATCH]);
    expect(seen.held.logged).toBe(0);
  }, 60_000);

  it("fills its first batch from the rows after eleven rewritten in its middle", async () => {
    const seen = await beside("eleven rewritten in the middle", LOGGED, range(11).map((n) => n + 19), "rewrite");
    expect(seen.outcome).toMatchObject({ ok: true, value: { actionLog: LOGGED - 11, failed: 0 } });
    expect(seen.rows).toEqual([BATCH, LOGGED - 11 - BATCH]);
    expect(seen.held.logged).toBe(0);
  }, 60_000);

  it("reads on when every row of its first batch was rewritten by the other transaction", async () => {
    const seen = await beside("the whole first batch rewritten", LOGGED, range(BATCH), "rewrite");
    expect(seen.outcome).toMatchObject({ ok: true, value: { actionLog: LOGGED - BATCH, failed: 0 } });
    expect(seen.rows).toEqual([BATCH, LOGGED - 2 * BATCH]);
    expect(seen.held.logged).toBe(0);
  }, 60_000);

  it("reads on past ten rows the other transaction deleted", async () => {
    const seen = await beside("ten deleted at the start", LOGGED, range(10), "delete");
    expect(seen.outcome).toMatchObject({ ok: true, value: { actionLog: LOGGED - 10, failed: 0 } });
    expect(seen.rows).toEqual([BATCH, LOGGED - 10 - BATCH]);
    expect(seen.held.logged).toBe(0);
  }, 60_000);

  it("ends on an empty read when what is left is an exact number of batches", async () => {
    const seen = await beside("three rewritten, fifty left", LOGGED, range(3), "rewrite");
    expect(seen.outcome).toMatchObject({ ok: true, value: { actionLog: 2 * BATCH, failed: 0 } });
    expect(seen.rows).toEqual([BATCH, BATCH, 0]);
    expect(seen.held.logged).toBe(0);
  }, 60_000);

  it("finds the notes logged behind another removal's rows when that removal commits while this one waits", async () => {
    const secret = `LABNOTE${randomUUID().slice(0, 8)}`;
    const id = await makeLayout(db, world);
    const made = await fill(db, admin, world, id, { pieces: 0, revisions: 0, sheets: 0, logged: LOGGED, tasks: 1 }, secret);
    const firstPool = makePool(APP.now);
    const reads: Read[] = [];
    const secondPool = watchedPool(APP.other, reads);
    const later = 30;
    try {
      // The first removal is stopped at the layout's one setup task, after it has rewritten every logged row.
      await withGate(admin, "select id from ops_tasks where id = $1 for update", [made.taskIds[0]], async (letGo) => {
        const first = settled(removeLapsedPieceNotes(dbOf(firstPool) as never, [id], false));
        await waiting(admin, APP.now, 1, /update "ops_tasks"/u);
        // A planner logs thirty more noted changes, committed before the second removal's first read begins.
        await db.insert(schema.actionLog).values(range(later).map((n) => logRow(id, notedAction(randomUUID(), `${secret} logged later ${String(n)}`))) as never);
        const second = settled(removeLapsedPieceNotes(dbOf(secondPool) as never, [id], false));
        const waiters = await waiting(admin, APP.other, 1, /from "action_log"/u);
        await letGo("commit");
        const [one, two] = await Promise.all([first, second]);
        const logged = reads.filter((read) => read.table === "action_log").map((read) => read.rows);
        const held = await heldBy(admin, id, secret);
        note(NOTES, { case: "another removal commits while this one waits",
          secondWaitedIn: waiters.map((waiter) => `${waiter.wait_event}: ${waiter.q.slice(0, 70)}`),
          first: one, second: two, rowsEachReadOfTheSecondHandedBack: logged, stillHoldingANote: held, audit: await auditsOf(admin, id) });
        expect(one).toMatchObject({ ok: true, value: { actionLog: LOGGED, opsTasks: 1, failed: 0 } });
        expect(two).toMatchObject({ ok: true, value: { actionLog: later, failed: 0 } });
        expect(logged).toEqual([BATCH, later - BATCH]);
        expect(held).toMatchObject({ logged: 0, tasks: 0 });
      });
    } finally {
      await Promise.all([firstPool.end(), secondPool.end()]);
    }
  }, 60_000);

  it("rehearses without waiting while another transaction holds the layout's logged rows", async () => {
    const secret = `LABNOTE${randomUUID().slice(0, 8)}`;
    const id = await makeLayout(db, world);
    await fill(db, admin, world, id, { pieces: 0, revisions: 0, sheets: 0, logged: 30, tasks: 0 }, secret);
    // A rehearsal that asked for the rows' locks would wait here and give up after two seconds.
    const pool = makePool(APP.now, "-c statement_timeout=60000 -c lock_timeout=2000");
    try {
      await withGate(admin, "select id from action_log where configuration_id = $1 for update", [id], async () => {
        const rehearsal = await settled(removeLapsedPieceNotes(dbOf(pool) as never, [id], true));
        note(NOTES, { case: "a rehearsal while the rows are held", rehearsal });
        expect(rehearsal).toMatchObject({ ok: true, value: { actionLog: 30, failed: 0, failedStates: [] } });
        expect(rehearsal.ms).toBeLessThan(1500);
      });
    } finally {
      await pool.end();
    }
  }, 60_000);

  it("locks under its limit: the plan puts the row locks below the limit, so a row that no longer matches is replaced by the next", async () => {
    const secret = `LABNOTE${randomUUID().slice(0, 8)}`;
    const id = await makeLayout(db, world);
    await fill(db, admin, world, id, { pieces: 0, revisions: 0, sheets: 0, logged: LOGGED, tasks: 0 }, secret);
    const sent: { sql: string; params: unknown[] }[] = [];
    const pool = makePool(APP.now);
    try {
      await removeLapsedPieceNotes(dbOf(pool, sent) as never, [id], false);
    } finally {
      await pool.end();
    }
    const batches = sent.filter((one) => /^select .* from "action_log"/su.test(one.sql) && /for update\s*$/u.test(one.sql));
    expect(batches.length).toBe(3);
    const plans: string[][] = [];
    for (const batch of [batches[0], batches[1]]) {
      if (batch === undefined) continue;
      const rows = await admin.query<Record<string, string>>(`explain (costs off) ${inlined(batch.sql, batch.params)}`);
      plans.push(rows.rows.map((row) => String(Object.values(row)[0])));
    }
    note(NOTES, { case: "the plan of a locked batch", firstBatch: plans[0], aLaterBatch: plans[1],
      statementEnds: batches[1]?.sql.replace(/\s+/gu, " ").slice(-90) });
    expect(plans.length).toBe(2);
    for (const plan of plans) {
      const limit = plan.findIndex((line) => line.includes("Limit"));
      const locks = plan.findIndex((line) => line.includes("LockRows"));
      expect(limit).toBe(0);
      expect(locks).toBeGreaterThan(limit);
    }
  }, 60_000);

  it("shows what a batch bounded by bytes must not do: rows chosen before they are locked can come back as none while notes remain beyond", async () => {
    const secret = `LABNOTE${randomUUID().slice(0, 8)}`;
    const id = await makeLayout(db, world);
    const made = await fill(db, admin, world, id, { pieces: 0, revisions: 0, sheets: 0, logged: LOGGED, tasks: 0 }, secret);
    const holdsANote = (alias: string): string => `jsonb_path_exists(${alias}.payload, '$.**.notes ? (@ != "")')`;
    // The next 25 rows weighed in a subquery, those within the budget locked and read by the outer statement.
    const chosenFirst = `select a.ordinal from action_log a where a.configuration_id = $1 and ${holdsANote("a")} and a.ordinal in (
        select w.ordinal from (select c.ordinal, sum(c.bytes) over (order by c.ordinal) as running from (
          select b.ordinal, octet_length(b.payload::text) + coalesce(octet_length(b.inverse::text), 0) as bytes from action_log b
          where b.configuration_id = $1 and ${holdsANote("b")} order by b.ordinal limit ${String(BATCH)}) c) w
        where w.running <= 10000000) order by a.ordinal for update of a`;
    const pool = makePool(APP.now);
    try {
      await withGate(admin, "update action_log set payload = jsonb_build_object('label', 'rewritten by another transaction'), inverse = null where id = any($1::uuid[])",
        [made.logIds.slice(0, BATCH)], async (letGo) => {
          const reading = settled(pool.query<{ ordinal: string }>(chosenFirst, [id]));
          await waiting(admin, APP.now, 1);
          await letGo("commit");
          const read = await reading;
          const held = await heldBy(admin, id, secret);
          note(NOTES, { case: "rows chosen by weight in a subquery, then locked", handedBack: read.ok ? read.value.rowCount : read, stillHoldingANote: held });
          expect(read.ok && read.value.rowCount).toBe(0);
          expect(held.logged).toBe(LOGGED - BATCH);
        });
    } finally {
      await pool.end();
    }
  }, 60_000);

  it("a weighed batch whose cursor follows the rows it chose reaches every note in the same meeting", async () => {
    const secret = `LABNOTE${randomUUID().slice(0, 8)}`;
    const id = await makeLayout(db, world);
    const made = await fill(db, admin, world, id, { pieces: 0, revisions: 0, sheets: 0, logged: LOGGED, tasks: 0 }, secret);
    const pool = makePool(APP.now);
    try {
      await withGate(admin, "update action_log set payload = jsonb_build_object('label', 'rewritten by another transaction'), inverse = null where id = any($1::uuid[])",
        [made.logIds.slice(0, BATCH)], async (letGo) => {
          const removing = settled(loggedNotesWeighed(dbOf(pool) as never, id, 2000));
          await waiting(admin, APP.now, 1);
          await letGo("commit");
          const removed = await removing;
          const held = await heldBy(admin, id, secret);
          note(NOTES, { case: "the weighed form in the same meeting", removed, stillHoldingANote: held });
          expect(removed).toMatchObject({ ok: true, value: LOGGED - BATCH });
          expect(held.logged).toBe(0);
        });
    } finally {
      await pool.end();
    }
  }, 60_000);
});
