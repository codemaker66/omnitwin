// The batched removal beside the removal as it was before this change, on the same data: what each counts and
// records at sizes around one batch and two, rehearsed and real; rows the database's filter finds and the rewriter
// leaves as they are, first, last, as the last row of a full batch and filling a whole batch; and a piece's note
// that a planner clears while the removal waits for the piece.
import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as schema from "../db/schema.js";
import { PIECE_NOTE_BATCH, removeLapsedPieceNotes } from "../services/piece-note-retention.js";
import * as before from "../services/zz-lab-pass-before.js";
import {
  auditsOf, dbOf, fill, heldBy, makeLayout, makePool, makeWorld, note, NOTHING_HELD, settled, target, waiting, watchedPool, withGate,
  type Db, type Read, type World,
} from "./zz-lab-kit.js";

const NOTES = "batch-edges";
const run = randomUUID().slice(0, 8);
const APP = { admin: `lab_admin_${run}`, now: `lab_now_${run}`, old: `lab_old_${run}` };
const BATCH = PIECE_NOTE_BATCH;
const BATCHED = ["configuration_layout_revisions", "configuration_sheet_snapshots", "action_log", "ops_tasks"] as const;
const COUNTS = ["layouts", "pieces", "revisions", "sheets", "actionLog", "opsTasks"] as const;

/** The rows each read hands back when `total` rows match: full batches, then the first short one (an empty one after an exact number of batches). */
function readsOf(total: number): number[] {
  const rows: number[] = [];
  for (let left = total; ; left -= BATCH) {
    rows.push(Math.min(left, BATCH));
    if (left < BATCH) return rows;
  }
}

const counts = (value: Record<string, unknown>): Record<string, unknown> => Object.fromEntries(COUNTS.map((key) => [key, value[key]]));
const perTable = (reads: readonly Read[]): Record<string, number[]> =>
  Object.fromEntries(BATCHED.map((table) => [table, reads.filter((read) => read.table === table).map((read) => read.rows)]));

describe.skipIf(target === undefined)("the batched removal beside the removal before it, on the same data", () => {
  let admin: Pool;
  let db: Db;
  let world: World;
  let oldPool: Pool;
  let nowPool: Pool;
  const reads: Read[] = [];

  beforeAll(async () => {
    admin = makePool(APP.admin, undefined, 6);
    db = dbOf(admin);
    world = await makeWorld(db);
    oldPool = makePool(APP.old);
    nowPool = watchedPool(APP.now, reads);
  });
  afterAll(async () => { await Promise.all([nowPool, oldPool, admin].map((pool) => pool?.end())); });

  for (const size of [0, 1, BATCH - 1, BATCH, BATCH + 1, 2 * BATCH, 2 * BATCH + 1]) {
    it(`counts and records ${String(size)} of every copy as the code before does, rehearsed and real`, async () => {
      const sizes = { pieces: size, revisions: size, sheets: size, logged: size, tasks: size };
      const secret = `LABNOTE${randomUUID().slice(0, 8)}`;
      const batched = await makeLayout(db, world);
      const whole = await makeLayout(db, world);
      await fill(db, admin, world, batched, sizes, secret);
      await fill(db, admin, world, whole, sizes, secret);

      const rehearsedNow = await removeLapsedPieceNotes(dbOf(nowPool) as never, [batched], true);
      const mark = reads.length;
      const realNow = await removeLapsedPieceNotes(dbOf(nowPool) as never, [batched], false);
      const realReads = perTable(reads.slice(mark));
      const rehearsedOld = await before.removeLapsedPieceNotes(dbOf(oldPool) as never, [whole], true);
      const realOld = await before.removeLapsedPieceNotes(dbOf(oldPool) as never, [whole], false);
      const auditNow = (await auditsOf(admin, batched)).map((row) => [row.action, row.metadata]);
      const auditOld = (await auditsOf(admin, whole)).map((row) => [row.action, row.metadata]);
      note(NOTES, { case: `${String(size)} of every copy`, thisCode: { rehearsed: rehearsedNow, real: realNow, audit: auditNow, rowsEachReadHandedBack: realReads },
        theCodeBefore: { rehearsed: rehearsedOld, real: realOld, audit: auditOld } });

      const all = size === 0 ? { layouts: 0, pieces: 0, revisions: 0, sheets: 0, actionLog: 0, opsTasks: 0 }
        : { layouts: 1, pieces: size, revisions: size, sheets: size, actionLog: size, opsTasks: size };
      expect(realOld).toEqual(all);
      expect(rehearsedOld).toEqual(all);
      expect(realNow).toEqual({ ...all, failed: 0, failedStates: [] });
      expect(rehearsedNow).toEqual({ ...all, failed: 0, failedStates: [] });
      expect(auditNow).toEqual(auditOld);
      expect(auditNow).toEqual(size === 0 ? [] : [["retention.piece_notes_removed", { pieces: size, revisions: size, sheets: size, actionLog: size, opsTasks: size }]]);
      for (const table of BATCHED) expect(realReads[table], table).toEqual(readsOf(size));
      expect(await heldBy(admin, batched, secret)).toEqual(NOTHING_HELD);
      expect(await heldBy(admin, whole, secret)).toEqual(NOTHING_HELD);
    }, 120_000);
  }

  /** A layout whose saved revisions and issued sheets follow `pattern`, in the order they are read: "n" is a row
   *  holding a piece's note, "s" a row the database's filter finds and the rewriter leaves as it is. */
  async function patterned(pattern: string, secret: string): Promise<string> {
    const id = await makeLayout(db, world);
    const kinds = [...pattern];
    await db.insert(schema.configurationLayoutRevisions).values(kinds.map((kind, n) => ({ configurationId: id, revision: n + 1, source: "authenticated_batch",
      payload: kind === "n" ? { objects: [{ id: randomUUID(), metadata: { notes: `${secret} revision ${String(n)}`, displayLabel: "Table" } }] }
        : { objects: { metadata: { notes: "LABSTUCK" } } } })));
    await db.insert(schema.configurationSheetSnapshots).values(kinds.map((kind, n) => ({ configurationId: id, version: n + 1, sourceHash: "c".repeat(64),
      payload: kind === "n" ? { floorPlan: { objects: [{ objectId: randomUUID(), label: "Table", note: `${secret} sheet ${String(n)}` }] } }
        : { floorPlan: { objects: [{ objectId: "", label: "LABSTUCK", note: "" }] } } })));
    return id;
  }

  async function leftAlone(id: string): Promise<{ revisions: number; sheets: number }> {
    const result = await admin.query<{ revisions: number; sheets: number }>(`select
      (select count(*)::int from configuration_layout_revisions where configuration_id = $1 and payload::text like '%LABSTUCK%') as revisions,
      (select count(*)::int from configuration_sheet_snapshots where configuration_id = $1 and payload::text like '%LABSTUCK%') as sheets`, [id]);
    return result.rows[0] ?? { revisions: -1, sheets: -1 };
  }

  const PATTERNS: readonly (readonly [string, string])[] = [
    ["one left alone first", `s${"n".repeat(30)}`],
    ["one left alone last", `${"n".repeat(30)}s`],
    ["one left alone as the last row of a full batch", `${"n".repeat(BATCH - 1)}s${"n".repeat(6)}`],
    ["a whole first batch left alone", `${"s".repeat(BATCH)}${"n".repeat(30)}`],
    ["more than a batch left alone", `${"s".repeat(BATCH + 1)}${"n".repeat(5)}`],
  ];

  for (const [name, pattern] of PATTERNS) {
    it(`moves past rows the rewriter leaves alone: ${name}`, async () => {
      const secret = `LABNOTE${randomUUID().slice(0, 8)}`;
      const noted = [...pattern].filter((kind) => kind === "n").length;
      const stuck = pattern.length - noted;
      const batched = await patterned(pattern, secret);
      const whole = await patterned(pattern, secret);

      const rehearsedNow = await removeLapsedPieceNotes(dbOf(nowPool) as never, [batched], true);
      const mark = reads.length;
      const realNow = await removeLapsedPieceNotes(dbOf(nowPool) as never, [batched], false);
      const realReads = perTable(reads.slice(mark));
      const again = reads.length;
      const secondNow = await removeLapsedPieceNotes(dbOf(nowPool) as never, [batched], false);
      const secondReads = perTable(reads.slice(again));
      const realOld = await before.removeLapsedPieceNotes(dbOf(oldPool) as never, [whole], false);
      note(NOTES, { case: name, rows: pattern.length, holdingANote: noted, leftAloneByTheRewriter: stuck,
        thisCode: { rehearsed: counts(rehearsedNow), real: counts(realNow), rowsEachReadHandedBack: realReads,
          aSecondRun: counts(secondNow), rowsEachReadOfTheSecondRunHandedBack: secondReads },
        theCodeBefore: realOld, leftAlone: await leftAlone(batched) });

      const all = { layouts: 1, pieces: 0, revisions: noted, sheets: noted, actionLog: 0, opsTasks: 0 };
      expect(counts(realNow)).toEqual(all);
      expect(counts(rehearsedNow)).toEqual(all);
      expect(realOld).toEqual(all);
      expect(realNow.failed).toBe(0);
      expect(realReads["configuration_layout_revisions"]).toEqual(readsOf(pattern.length));
      expect(realReads["configuration_sheet_snapshots"]).toEqual(readsOf(pattern.length));
      expect(await heldBy(admin, batched, secret)).toEqual(NOTHING_HELD);
      expect(await leftAlone(batched)).toEqual({ revisions: stuck, sheets: stuck });
      // A second run finds only the rows left alone, reads past them and changes nothing.
      expect(counts(secondNow)).toEqual({ layouts: 0, pieces: 0, revisions: 0, sheets: 0, actionLog: 0, opsTasks: 0 });
      expect(secondReads["configuration_layout_revisions"]).toEqual(readsOf(stuck));
    }, 120_000);
  }

  it("counts the pieces it changed: a note a planner clears while the removal waits for the piece is not counted (the code before counted it)", async () => {
    const secret = `LABNOTE${randomUUID().slice(0, 8)}`;
    const sizes = { pieces: 3, revisions: 0, sheets: 0, logged: 0, tasks: 0 };
    const cleared = "update placed_objects set metadata = metadata - 'notes' where id = $1";
    const batched = await makeLayout(db, world);
    const whole = await makeLayout(db, world);
    const batchedMade = await fill(db, admin, world, batched, sizes, secret);
    const wholeMade = await fill(db, admin, world, whole, sizes, secret);
    const plainNow = makePool(`${APP.now}_pieces`);
    try {
      const now = await withGate(admin, cleared, [batchedMade.pieceIds[1]], async (letGo) => {
        const removing = settled(removeLapsedPieceNotes(dbOf(plainNow) as never, [batched], false));
        await waiting(admin, `${APP.now}_pieces`, 1, /"placed_objects"/u);
        await letGo("commit");
        return removing;
      });
      const old = await withGate(admin, cleared, [wholeMade.pieceIds[1]], async (letGo) => {
        const removing = settled(before.removeLapsedPieceNotes(dbOf(oldPool) as never, [whole], false));
        await waiting(admin, APP.old, 1, /"placed_objects"/u);
        await letGo("commit");
        return removing;
      });
      note(NOTES, { case: "a piece's note cleared by a planner in between", thisCode: now, theCodeBefore: old,
        auditOfThisCode: (await auditsOf(admin, batched)).map((row) => row.metadata), auditOfTheCodeBefore: (await auditsOf(admin, whole)).map((row) => row.metadata) });
      expect(now).toMatchObject({ ok: true, value: { layouts: 1, pieces: 2, failed: 0 } });
      expect(old).toMatchObject({ ok: true, value: { layouts: 1, pieces: 3 } });
      expect(await heldBy(admin, batched, secret)).toEqual(NOTHING_HELD);
      expect(await heldBy(admin, whole, secret)).toEqual(NOTHING_HELD);
    } finally {
      await plainNow.end();
    }
  }, 120_000);
});
