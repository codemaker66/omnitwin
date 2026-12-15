// The order in which the removal takes its locks, beside the other writers of a layout: another removal of this
// code, the removal as it was before this change (the nightly job and the deployed API can run different commits
// for a while), a planner's save, and the allergy note's own statement on the log. Each case holds one row with a
// transaction of the probe's own so that the two writers overlap, lets it go, and records who waited where, who
// finished, who was ended and what still holds a note. Every case says what should be true; a case that fails
// shows where it is not.
import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as schema from "../db/schema.js";
import { syncPlacedObjectBatch } from "../lib/placed-object-batch.js";
import { removeLapsedPieceNotes } from "../services/piece-note-retention.js";
import * as before from "../services/zz-lab-pass-before.js";
import {
  auditsOf, dbOf, DEADLOCK, fill, heldBy, idleInTransaction, logRow, makeLayout, makePool, makeWorld, note, NOTHING_HELD, settled, sleep, stopAtUpdate, target,
  waiting, withGate,
  type Db, type Filled, type Settled, type Sizes, type World,
} from "./zz-lab-kit.js";
import { slowLink } from "./zz-lab-slow-link.js";

const NOTES = "lock-order";
const run = randomUUID().slice(0, 8);
const APP = { admin: `lab_admin_${run}`, now: `lab_now_${run}`, old: `lab_old_${run}`, save: `lab_save_${run}`, other: `lab_other_${run}` };
const EVERY: Sizes = { pieces: 3, revisions: 3, sheets: 3, logged: 30, tasks: 3 };
const SMALL: Sizes = { pieces: 1, revisions: 1, sheets: 1, logged: 2, tasks: 1 };
const COUNTS = ["layouts", "pieces", "revisions", "sheets", "actionLog", "opsTasks"] as const;
type Counts = Record<(typeof COUNTS)[number], number>;

const where = (rows: readonly { wait_event: string; q: string }[]): string[] => rows.map((row) => `${row.wait_event}: ${row.q.slice(0, 64)}`);
const ended = (outcome: Settled<unknown>): boolean => !outcome.ok && outcome.code === DEADLOCK;
/** Whether a removal of this code counted a layout as failed by a deadlock (it does not throw for one). */
const countedADeadlock = (outcome: Settled<{ failedStates?: readonly string[] }>): boolean =>
  outcome.ok && (outcome.value.failedStates ?? []).includes(DEADLOCK);

describe.skipIf(target === undefined)("the order of the removal's locks beside the other writers", () => {
  let admin: Pool;
  let db: Db;
  let world: World;
  let nowPool: Pool;
  let oldPool: Pool;
  let savePool: Pool;
  let otherPool: Pool;

  beforeAll(async () => {
    admin = makePool(APP.admin, undefined, 8);
    db = dbOf(admin);
    world = await makeWorld(db);
    nowPool = makePool(APP.now);
    oldPool = makePool(APP.old);
    savePool = makePool(APP.save);
    otherPool = makePool(APP.other);
    note(NOTES, { deadlockTimeout: (await admin.query<{ v: string }>("select current_setting('deadlock_timeout') as v")).rows[0]?.v });
  });
  afterAll(async () => { await Promise.all([nowPool, oldPool, savePool, otherPool, admin].map((pool) => pool?.end())); });

  async function layoutOf(sizes: Sizes): Promise<{ id: string; secret: string; made: Filled }> {
    const secret = `LABNOTE${randomUUID().slice(0, 8)}`;
    const id = await makeLayout(db, world);
    // Above any revision the fixture numbers, so a save's own revision row never meets one of them.
    await admin.query("update configurations set revision = 1000 where id = $1", [id]);
    return { id, secret, made: await fill(db, admin, world, id, sizes, secret) };
  }

  function sum(outcomes: readonly Settled<Counts>[]): Counts {
    const total: Counts = { layouts: 0, pieces: 0, revisions: 0, sheets: 0, actionLog: 0, opsTasks: 0 };
    for (const outcome of outcomes) {
      if (!outcome.ok) continue;
      for (const key of COUNTS) total[key] += outcome.value[key];
    }
    return total;
  }

  it("two removals of this code at once on a layout with every copy: neither fails and every copy is counted once", async () => {
    const layout = await layoutOf(EVERY);
    await withGate(admin, "select id from placed_objects where configuration_id = $1 for update", [layout.id], async (letGo) => {
      const first = settled(removeLapsedPieceNotes(dbOf(nowPool) as never, [layout.id], false));
      const second = settled(removeLapsedPieceNotes(dbOf(nowPool) as never, [layout.id], false));
      const waiters = await waiting(admin, APP.now, 2);
      await letGo("commit");
      const outcomes = await Promise.all([first, second]);
      const held = await heldBy(admin, layout.id, layout.secret);
      const audit = await auditsOf(admin, layout.id);
      note(NOTES, { case: "two of this code, every copy", bothWaitedIn: where(waiters), outcomes, countedBetweenThem: sum(outcomes as Settled<Counts>[]),
        stillHoldingANote: held, audit });
      expect(outcomes.every((outcome) => outcome.ok && outcome.value.failed === 0)).toBe(true);
      expect(sum(outcomes as Settled<Counts>[])).toEqual({ layouts: 1, pieces: 3, revisions: 3, sheets: 3, actionLog: 30, opsTasks: 3 });
      expect(held).toEqual(NOTHING_HELD);
      expect(audit.map((row) => row.action)).toEqual(["retention.piece_notes_removed"]);
    });
  }, 120_000);

  it("two removals of this code at once on a layout with no noted piece: neither fails; saved revisions, read without a row lock, may be counted by both", async () => {
    const layout = await layoutOf({ ...EVERY, pieces: 0 });
    await withGate(admin, "select id from configuration_layout_revisions where configuration_id = $1 for update", [layout.id], async (letGo) => {
      const first = settled(removeLapsedPieceNotes(dbOf(nowPool) as never, [layout.id], false));
      const second = settled(removeLapsedPieceNotes(dbOf(nowPool) as never, [layout.id], false));
      const waiters = await waiting(admin, APP.now, 2);
      await letGo("commit");
      const outcomes = await Promise.all([first, second]);
      const counted = sum(outcomes as Settled<Counts>[]);
      const held = await heldBy(admin, layout.id, layout.secret);
      const audit = await auditsOf(admin, layout.id);
      note(NOTES, { case: "two of this code, no noted piece", bothWaitedIn: where(waiters), outcomes, countedBetweenThem: counted, stillHoldingANote: held, audit });
      expect(outcomes.every((outcome) => outcome.ok && outcome.value.failed === 0)).toBe(true);
      expect(counted).toMatchObject({ pieces: 0, sheets: 3, actionLog: 30, opsTasks: 3 });
      expect([3, 6]).toContain(counted.revisions);
      expect(held).toEqual(NOTHING_HELD);
    });
  }, 120_000);

  /** What is recorded after this code and the code before it met on one layout, each with a layout of its own behind it. */
  async function afterMeeting(label: string, layout: { id: string; secret: string }, behindOld: { id: string; secret: string },
    behindNow: { id: string; secret: string }, old: Settled<Counts>, now: Settled<Counts & { failed: number; failedStates: readonly string[] }>,
    waited: Record<string, string[]>): Promise<void> {
    const held = await heldBy(admin, layout.id, layout.secret);
    note(NOTES, { case: label, waited, theCodeBefore: old, thisCode: now,
      endedByADeadlock: { theCodeBefore: ended(old), thisCodeCountedIt: countedADeadlock(now) },
      stillHoldingANote: held,
      theLayoutBehindTheCodeBefore: await heldBy(admin, behindOld.id, behindOld.secret),
      theLayoutBehindThisCode: await heldBy(admin, behindNow.id, behindNow.secret),
      audit: await auditsOf(admin, layout.id) });
    // The next night: this code alone on the same layout.
    const again = await settled(removeLapsedPieceNotes(dbOf(nowPool) as never, [layout.id], false));
    note(NOTES, { case: `${label}: run again afterwards`, again, stillHoldingANote: await heldBy(admin, layout.id, layout.secret) });
  }

  it("this code beside the code before it, which reaches the logged rows first: neither removal is ended by a deadlock", async () => {
    const layout = await layoutOf(EVERY);
    const behindOld = await layoutOf(SMALL);
    const behindNow = await layoutOf(SMALL);
    await withGate(admin, "select id from action_log where configuration_id = $1 for update", [layout.id], async (letGo) => {
      const old = settled(before.removeLapsedPieceNotes(dbOf(oldPool) as never, [layout.id, behindOld.id], false));
      const oldWaits = await waiting(admin, APP.old, 1);
      const now = settled(removeLapsedPieceNotes(dbOf(nowPool) as never, [layout.id, behindNow.id], false));
      const nowWaits = await waiting(admin, APP.now, 1);
      await letGo("commit");
      const [oldDone, nowDone] = await Promise.all([old, now]);
      await afterMeeting("the code before reaches the logged rows first", layout, behindOld, behindNow, oldDone as Settled<Counts>, nowDone,
        { theCodeBefore: where(oldWaits), thisCode: where(nowWaits) });
      expect(ended(oldDone)).toBe(false);
      expect(countedADeadlock(nowDone)).toBe(false);
      expect(nowDone).toMatchObject({ ok: true, value: { failed: 0 } });
      expect(await heldBy(admin, layout.id, layout.secret)).toEqual(NOTHING_HELD);
    });
  }, 120_000);

  it("this code first at the pieces, the code before it then takes the logged rows: neither removal is ended by a deadlock", async () => {
    const layout = await layoutOf(EVERY);
    const behindOld = await layoutOf(SMALL);
    const behindNow = await layoutOf(SMALL);
    // This code is stopped at the layout's first noted sheet, after it has written the pieces and the revisions.
    await withGate(admin, "select id from configuration_sheet_snapshots where id = $1 for update", [layout.made.sheetIds[0]], async (letGo) => {
      const now = settled(removeLapsedPieceNotes(dbOf(nowPool) as never, [layout.id, behindNow.id], false));
      const nowWaits = await waiting(admin, APP.now, 1);
      const old = settled(before.removeLapsedPieceNotes(dbOf(oldPool) as never, [layout.id, behindOld.id], false));
      const oldWaits = await waiting(admin, APP.old, 1);
      await letGo("commit");
      const [oldDone, nowDone] = await Promise.all([old, now]);
      await afterMeeting("this code first at the pieces", layout, behindOld, behindNow, oldDone as Settled<Counts>, nowDone,
        { thisCode: where(nowWaits), theCodeBefore: where(oldWaits) });
      expect(ended(oldDone)).toBe(false);
      expect(countedADeadlock(nowDone)).toBe(false);
      expect(nowDone).toMatchObject({ ok: true, value: { failed: 0 } });
      expect(await heldBy(admin, layout.id, layout.secret)).toEqual(NOTHING_HELD);
    });
  }, 120_000);

  it("two removals of the code before this change at once, for comparison: neither is ended by a deadlock", async () => {
    const layout = await layoutOf(EVERY);
    await withGate(admin, "select id from action_log where configuration_id = $1 for update", [layout.id], async (letGo) => {
      const first = settled(before.removeLapsedPieceNotes(dbOf(oldPool) as never, [layout.id], false));
      const second = settled(before.removeLapsedPieceNotes(dbOf(oldPool) as never, [layout.id], false));
      const waiters = await waiting(admin, APP.old, 2);
      await letGo("commit");
      const outcomes = await Promise.all([first, second]);
      note(NOTES, { case: "two of the code before, every copy", bothWaitedIn: where(waiters), outcomes,
        countedBetweenThem: sum(outcomes as Settled<Counts>[]), stillHoldingANote: await heldBy(admin, layout.id, layout.secret),
        audit: await auditsOf(admin, layout.id) });
      expect(outcomes.every((outcome) => outcome.ok)).toBe(true);
      expect(await heldBy(admin, layout.id, layout.secret)).toEqual(NOTHING_HELD);
    });
  }, 120_000);

  /** The pieces as a planner's open layout holds them, notes included: what its next save sends. */
  async function bundleOf(layoutId: string) {
    const rows = await db.select().from(schema.placedObjects).where(eq(schema.placedObjects.configurationId, layoutId));
    return rows.map((row) => ({ id: row.id, assetDefinitionId: row.assetDefinitionId, positionX: Number(row.positionX), positionY: Number(row.positionY),
      positionZ: Number(row.positionZ), rotationX: Number(row.rotationX), rotationY: Number(row.rotationY), rotationZ: Number(row.rotationZ),
      scale: Number(row.scale), sortOrder: row.sortOrder, metadata: row.metadata as Record<string, unknown> | null }));
  }

  /** A signed-in save's own statements in its own order (routes/placed-objects.ts): the revision advanced on the
   *  layout's row, the pieces rewritten by the real batch writer, the saved revision inserted. It waits for
   *  `hold`, when given, between the pieces and the revision. */
  async function save(layoutId: string, bundle: Awaited<ReturnType<typeof bundleOf>>, hold?: Promise<void>): Promise<number> {
    return dbOf(savePool).transaction(async (tx) => {
      const [advanced] = await tx.update(schema.configurations)
        .set({ revision: sql`${schema.configurations.revision} + 1`, updatedAt: new Date() })
        .where(eq(schema.configurations.id, layoutId)).returning({ revision: schema.configurations.revision });
      if (advanced === undefined) throw new Error("the layout is gone");
      const written = await syncPlacedObjectBatch(tx as never, layoutId, bundle);
      if (hold !== undefined) await hold;
      await tx.insert(schema.configurationLayoutRevisions).values({ configurationId: layoutId, revision: advanced.revision, source: "authenticated_batch",
        payload: { objectCount: written.length, objects: written } });
      return advanced.revision;
    });
  }

  it("a planner's save that arrives while this removal holds the pieces: both finish, and the save, taken as sent, writes back the notes its bundle held", async () => {
    const layout = await layoutOf(EVERY);
    const bundle = await bundleOf(layout.id);
    await withGate(admin, "select id from configuration_layout_revisions where configuration_id = $1 for update", [layout.id], async (letGo) => {
      const removing = settled(removeLapsedPieceNotes(dbOf(nowPool) as never, [layout.id], false));
      const removalWaits = await waiting(admin, APP.now, 1, /update "configuration_layout_revisions"/u);
      const saving = settled(save(layout.id, bundle));
      const saveWaits = await waiting(admin, APP.save, 1);
      await letGo("commit");
      const [removed, saved] = await Promise.all([removing, saving]);
      const held = await heldBy(admin, layout.id, layout.secret);
      // What one saved revision weighs as the save's own writer stores it: the size the batch limit is reckoned by.
      const revision = (await admin.query<{ bytes: number; pieces: number }>(`select octet_length(payload::text) as bytes, jsonb_array_length(payload->'objects') as pieces
        from configuration_layout_revisions where configuration_id = $1 and revision = 1001`, [layout.id])).rows[0];
      note(NOTES, { case: "a save arrives while the removal holds the pieces", removalWaitedIn: where(removalWaits), saveWaitedIn: where(saveWaits),
        removed, saved, stillHoldingANote: held, theSavedRevision: revision });
      expect(removed).toMatchObject({ ok: true, value: { pieces: 3, revisions: 3, sheets: 3, actionLog: 30, opsTasks: 3, failed: 0 } });
      expect(saved.ok).toBe(true);
      expect(held).toEqual({ pieces: 3, revisions: 1, sheets: 0, logged: 0, tasks: 0 });
    });
    // The next night.
    const again = await settled(removeLapsedPieceNotes(dbOf(nowPool) as never, [layout.id], false));
    note(NOTES, { case: "a save arrives while the removal holds the pieces: the next night", again });
    expect(again).toMatchObject({ ok: true, value: { pieces: 3, revisions: 1, failed: 0 } });
    expect(await heldBy(admin, layout.id, layout.secret)).toEqual(NOTHING_HELD);
  }, 120_000);

  for (const code of ["this code", "the code before"] as const) {
    it(`a removal of ${code} that arrives while a planner's save holds the pieces: both finish`, async () => {
      const layout = await layoutOf(EVERY);
      const bundle = await bundleOf(layout.id);
      const pool = code === "this code" ? nowPool : oldPool;
      const app = code === "this code" ? APP.now : APP.old;
      const hold: { release: () => void } = { release: () => undefined };
      const held = new Promise<void>((resolve) => { hold.release = resolve; });
      const saving = settled(save(layout.id, bundle, held));
      try {
        // The save has rewritten the pieces and rests inside its transaction before the removal starts.
        await idleInTransaction(admin, APP.save, /^update "placed_objects"/u);
        const removing = code === "this code"
          ? settled(removeLapsedPieceNotes(dbOf(pool) as never, [layout.id], false))
          : settled(before.removeLapsedPieceNotes(dbOf(pool) as never, [layout.id], false));
        const removalWaits = await waiting(admin, app, 1, /"placed_objects"/u);
        hold.release();
        const [removed, saved] = await Promise.all([removing, saving]);
        const left = await heldBy(admin, layout.id, layout.secret);
        note(NOTES, { case: `a removal of ${code} arrives while a save holds the pieces`, removalWaitedIn: where(removalWaits), removed, saved,
          stillHoldingANote: left });
        expect(removed.ok).toBe(true);
        expect(saved.ok).toBe(true);
        // The code before read the saved revisions before the save's own was there; it is recorded, not judged.
        if (code === "this code") expect(left).toEqual(NOTHING_HELD);
      } finally {
        hold.release();
        await saving;
      }
    }, 120_000);
  }

  for (const code of ["this code", "the code before"] as const) {
    it(`a planner's save that arrives while a removal of ${code} is rewriting the logged rows: the save does not wait for them`, async () => {
      const layout = await layoutOf(EVERY);
      const bundle = await bundleOf(layout.id);
      const key = 1 + Math.floor(Math.random() * 2_000_000_000);
      const takeAway = await stopAtUpdate(admin, "action_log", `old.configuration_id = '${layout.id}'`, key);
      try {
        await withGate(admin, "select pg_advisory_xact_lock($1)", [key], async (letGo) => {
          const removing = code === "this code"
            ? settled(removeLapsedPieceNotes(dbOf(nowPool) as never, [layout.id], false))
            : settled(before.removeLapsedPieceNotes(dbOf(oldPool) as never, [layout.id], false));
          await waiting(admin, code === "this code" ? APP.now : APP.old, 1, /update "action_log"/u);
          const saving = settled(save(layout.id, bundle));
          const within = await Promise.race([saving.then(() => "saved"), sleep(3000).then(() => "still waiting after three seconds")]);
          await letGo("commit");
          const [removed, saved] = await Promise.all([removing, saving]);
          note(NOTES, { case: `a save while a removal of ${code} rewrites the logged rows`, theSave: within, saved, removed,
            stillHoldingANote: await heldBy(admin, layout.id, layout.secret) });
          expect(removed.ok).toBe(true);
          expect(saved.ok).toBe(true);
          // The code before holds the pieces by then too; it is recorded, not judged.
          if (code === "this code") expect(within).toBe("saved");
        });
      } finally {
        await takeAway();
      }
    }, 120_000);
  }

  /** A co-editing save writes a layout's pieces one statement at a time, in its own order (ws/auto-save.ts): the
   *  revision advanced, then one piece, then, once `resume` is called, the others from the last to the first. */
  async function coEditingSave(layoutId: string, pieceIds: readonly string[], firstAt: number, resume: Promise<void>): Promise<number> {
    const client = await savePool.connect();
    try {
      await client.query("begin");
      await client.query("update configurations set revision = revision + 1, updated_at = now() where id = $1", [layoutId]);
      await client.query("update placed_objects set sort_order = sort_order + 1 where id = $1", [pieceIds[firstAt]]);
      await resume;
      for (let at = pieceIds.length - 1; at >= 0; at -= 1) {
        if (at !== firstAt) await client.query("update placed_objects set sort_order = sort_order + 1 where id = $1", [pieceIds[at]]);
      }
      await client.query("commit");
      return pieceIds.length;
    } catch (error) {
      await client.query("rollback").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  for (const code of ["this code", "the code before"] as const) {
    it(`a removal of ${code} beside a co-editing save that holds one piece and goes on to the others: the save is kept`, async () => {
      const layout = await layoutOf({ ...EVERY, pieces: 10 });
      const behind = await layoutOf(SMALL);
      const pool = code === "this code" ? nowPool : oldPool;
      const app = code === "this code" ? APP.now : APP.old;
      const go: { on: () => void } = { on: () => undefined };
      const resume = new Promise<void>((resolve) => { go.on = resolve; });
      const saving = settled(coEditingSave(layout.id, layout.made.pieceIds, 5, resume));
      try {
        await idleInTransaction(admin, APP.save, /^update placed_objects/u);
        const removing: Promise<Settled<Counts & { failed?: number; failedStates?: readonly string[] }>> = code === "this code"
          ? settled(removeLapsedPieceNotes(dbOf(pool) as never, [layout.id, behind.id], false))
          : settled(before.removeLapsedPieceNotes(dbOf(pool) as never, [layout.id, behind.id], false));
        const removalWaits = await waiting(admin, app, 1, /"placed_objects"/u);
        go.on();
        const [removed, saved] = await Promise.all([removing, saving]);
        note(NOTES, { case: `a removal of ${code} beside a co-editing save`, removalWaitedIn: where(removalWaits), removed, saved,
          endedByADeadlock: { theRemoval: ended(removed), theRemovalCountedIt: countedADeadlock(removed), theSave: ended(saved) },
          stillHoldingANote: await heldBy(admin, layout.id, layout.secret), theLayoutBehind: await heldBy(admin, behind.id, behind.secret) });
        expect(saved.ok).toBe(true);
        if (code === "this code") {
          // Whatever became of this layout, the one behind it is done.
          expect(removed.ok).toBe(true);
          expect(await heldBy(admin, behind.id, behind.secret)).toEqual(NOTHING_HELD);
          const again = await settled(removeLapsedPieceNotes(dbOf(nowPool) as never, [layout.id], false));
          note(NOTES, { case: "beside a co-editing save: the next night", again });
          expect(await heldBy(admin, layout.id, layout.secret)).toEqual(NOTHING_HELD);
        }
      } finally {
        go.on();
        await saving;
      }
    }, 120_000);
  }

  // The allergy note's own statement on the log, as services/dietary-retention.ts sends it, kept to one layout here.
  const NOTE_PATH = "'{instructions,dietary,otherAllergies}'";
  const MARK_PATH = "'{instructions,dietary,otherAllergiesRedacted}'";
  const blanked = (column: string): string => `case when coalesce(${column} #>> ${NOTE_PATH}, '') <> ''
    then jsonb_set(jsonb_set(${column}, ${NOTE_PATH}, '""'::jsonb), ${MARK_PATH}, 'true'::jsonb) else ${column} end`;
  const ALLERGY_STATEMENT = `update action_log set payload = ${blanked("payload")}, inverse = ${blanked("inverse")}
    where configuration_id = $1 and (coalesce(payload #>> ${NOTE_PATH}, '') <> '' or coalesce(inverse #>> ${NOTE_PATH}, '') <> '')`;

  /** A layout whose log ends with a restore that holds both the layout's allergy note and a piece's note. */
  async function withBothNotes(): Promise<{ id: string; secret: string; made: Filled; rowId: string }> {
    const layout = await layoutOf({ pieces: 0, revisions: 0, sheets: 0, logged: 3, tasks: 1 });
    const row = logRow(layout.id, { intent: "layout.restore", inverse: null,
      payload: { label: "Restore layout", instructions: { dietary: { otherAllergies: `${layout.secret} allergy note` } },
        objects: [{ id: "local-1", label: "Table 5", notes: `${layout.secret} piece note` }] } });
    await db.insert(schema.actionLog).values(row as never);
    return { ...layout, rowId: row.id };
  }

  async function bothGone(label: string, layout: { id: string; secret: string; rowId: string }): Promise<void> {
    const stored = (await admin.query<{ payload: { instructions?: { dietary?: Record<string, unknown> }; objects?: Record<string, unknown>[] } }>(
      "select payload from action_log where id = $1", [layout.rowId])).rows[0]?.payload;
    note(NOTES, { case: label, theRowWithBothNotesNowHolds: stored });
    expect(JSON.stringify(stored)).not.toContain(layout.secret);
    expect(stored?.instructions?.dietary).toMatchObject({ otherAllergies: "", otherAllergiesRedacted: true });
    expect(stored?.objects?.[0]).toMatchObject({ id: "local-1", label: "Table 5", notesRedacted: true });
    expect(await heldBy(admin, layout.id, layout.secret)).toEqual(NOTHING_HELD);
  }

  it("the allergy statement of another run holds a logged row first: the removal waits and rewrites the row as that statement left it", async () => {
    const layout = await withBothNotes();
    await withGate(admin, ALLERGY_STATEMENT, [layout.id], async (letGo) => {
      const removing = settled(removeLapsedPieceNotes(dbOf(nowPool) as never, [layout.id], false));
      const waits = await waiting(admin, APP.now, 1, /from "action_log"/u);
      await letGo("commit");
      const removed = await removing;
      note(NOTES, { case: "the allergy statement first", removalWaitedIn: where(waits), removed });
      expect(removed).toMatchObject({ ok: true, value: { actionLog: 4, opsTasks: 1, failed: 0 } });
    });
    await bothGone("the allergy statement first: the row afterwards", layout);
  }, 120_000);

  it("the removal holds a logged row first: the allergy statement of another run waits and blanks the row as the removal left it", async () => {
    const layout = await withBothNotes();
    // The removal is stopped at the layout's setup task, after it has rewritten the logged rows.
    await withGate(admin, "select id from ops_tasks where id = $1 for update", [layout.made.taskIds[0]], async (letGo) => {
      const removing = settled(removeLapsedPieceNotes(dbOf(nowPool) as never, [layout.id], false));
      await waiting(admin, APP.now, 1, /update "ops_tasks"/u);
      const blanking = settled(otherPool.query(ALLERGY_STATEMENT, [layout.id]));
      const waits = await waiting(admin, APP.other, 1, /update action_log/u);
      await letGo("commit");
      const [removed, statement] = await Promise.all([removing, blanking]);
      note(NOTES, { case: "the removal first", allergyStatementWaitedIn: where(waits), removed,
        allergyStatement: statement.ok ? { rows: statement.value.rowCount } : statement });
      expect(removed).toMatchObject({ ok: true, value: { actionLog: 4, opsTasks: 1, failed: 0 } });
      expect(statement.ok).toBe(true);
    });
    await bothGone("the removal first: the row afterwards", layout);
  }, 120_000);

  // The allergy note's own statement on the issued sheets, as services/dietary-retention.ts sends it.
  const SHEETS_STATEMENT = `update configuration_sheet_snapshots set payload = jsonb_set(payload, ${NOTE_PATH}, '""'::jsonb), pdf_url = null
    where configuration_id in ($1) and coalesce(payload #>> ${NOTE_PATH}, '') <> '' returning id`;

  for (const code of ["this code", "the code before"] as const) {
    it(`a removal of ${code} beside another run's allergy statement on sheets that lie in another order than their versions: what becomes of each`, async () => {
      const layout = await layoutOf({ pieces: 0, revisions: 0, sheets: 2, logged: 0, tasks: 0 });
      // Both sheets hold both notes, and the older version was touched last, so a read of the table meets the newer one first.
      await admin.query(`update configuration_sheet_snapshots set payload = payload || jsonb_build_object('instructions', jsonb_build_object('dietary',
        jsonb_build_object('otherAllergies', $2::text))) where configuration_id = $1 and version > 1`, [layout.id, `${layout.secret} allergy note`]);
      await admin.query("update configuration_sheet_snapshots set diagram_url = 'lab' where id = $1", [layout.made.sheetIds[0]]);
      const link = await slowLink(String(target), 150);
      const slow = makePool(`${APP.now}_slow`, undefined, 2, link.url);
      // The plan a long list of layouts gets: the whole table, in the order its rows lie.
      const whole = makePool(`${APP.other}_whole`, "-c statement_timeout=60000 -c lock_timeout=30000 -c enable_indexscan=off -c enable_bitmapscan=off", 2);
      try {
        await Promise.all([slow.query("select 1"), whole.query("select 1")]);
        const removing: Promise<Settled<Counts & { failed?: number; failedStates?: readonly string[] }>> = code === "this code"
          ? settled(removeLapsedPieceNotes(dbOf(slow) as never, [layout.id], false))
          : settled(before.removeLapsedPieceNotes(dbOf(slow) as never, [layout.id], false));
        // As soon as the removal holds one of the two sheets, the other run's statement starts.
        let free = 2;
        for (let attempt = 0; attempt < 2000 && free === 2; attempt += 1) {
          free = (await admin.query("select id from configuration_sheet_snapshots where configuration_id = $1 and version > 1 for update skip locked", [layout.id])).rowCount ?? 0;
          if (free === 2) await sleep(10);
        }
        const blanking = settled(whole.query(SHEETS_STATEMENT, [layout.id]));
        const [removed, statement] = await Promise.all([removing, blanking]);
        const shown = statement.ok ? { ok: true, rows: statement.value.rowCount, ms: statement.ms } : statement;
        note(NOTES, { case: `a removal of ${code} beside another run's allergy statement on the sheets`, sheetsFreeWhenItStarted: free, removed, allergyStatement: shown,
          endedByADeadlock: { theRemoval: ended(removed) || countedADeadlock(removed), theAllergyStatement: ended(statement) },
          stillHoldingANote: await heldBy(admin, layout.id, layout.secret) });
        expect(free).toBeLessThan(2);
        // The next night, whatever was ended here: nothing is left.
        await otherPool.query(SHEETS_STATEMENT, [layout.id]);
        await removeLapsedPieceNotes(dbOf(nowPool) as never, [layout.id], false);
        expect(await heldBy(admin, layout.id, layout.secret)).toEqual(NOTHING_HELD);
      } finally {
        await Promise.all([slow.end(), whole.end()]);
        await link.close();
      }
    }, 120_000);
  }
});
