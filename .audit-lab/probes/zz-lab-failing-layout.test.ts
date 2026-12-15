// One layout whose removal fails, at each point of its own transaction: its own lock, the pieces' update, a saved
// revision, an issued sheet, a logged row in the second batch, a setup task, the audit row. The database itself
// refuses (a trigger of the probe's own whose message quotes the whole row, or a lock that is not given in time).
// Each case asks: is the failing layout exactly as it was, are the layouts on either side of it done, is it
// counted once with its SQLSTATE, and does anything the database said reach the result or the audit row?
import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as schema from "../db/schema.js";
import { removeLapsedDietaryNotes } from "../services/dietary-retention.js";
import { removeLapsedPieceNotes } from "../services/piece-note-retention.js";
import {
  allergyMetadata, auditsOf, dbOf, fill, heldBy, LOCK_NOT_AVAILABLE, logRow, makeLayout, makePool, makeWorld, note, NOTHING_HELD, refuse, settled,
  stateOf, target, throwingPool, withGate, type Db, type Filled, type Sizes, type World,
} from "./zz-lab-kit.js";

const NOTES = "failing-layout";
const run = randomUUID().slice(0, 8);
const APP = { admin: `lab_admin_${run}`, now: `lab_now_${run}`, short: `lab_short_${run}`, plain: `lab_plain_${run}` };
const SMALL: Sizes = { pieces: 1, revisions: 1, sheets: 1, logged: 2, tasks: 1 };
const LARGE: Sizes = { pieces: 3, revisions: 3, sheets: 3, logged: 53, tasks: 3 };
const NEIGHBOURS_DONE = { layouts: 2, pieces: 2, revisions: 2, sheets: 2, actionLog: 4, opsTasks: 2 };
const FAILED_SUMMARY = "Planner notes on single pieces could not be removed on the layout's retention date; the next pass tries again";
const AN_ID = /[0-9a-f]{8}-[0-9a-f]{4}-/u;

interface Made { id: string; secret: string; made: Filled }

describe.skipIf(target === undefined)("one layout whose removal fails", () => {
  let admin: Pool;
  let db: Db;
  let world: World;
  let nowPool: Pool;
  let shortPool: Pool;

  beforeAll(async () => {
    admin = makePool(APP.admin, undefined, 6);
    db = dbOf(admin);
    world = await makeWorld(db);
    nowPool = makePool(APP.now);
    // A connection that gives up on a lock after half a second.
    shortPool = makePool(APP.short, "-c statement_timeout=60000 -c lock_timeout=500");
  });
  afterAll(async () => { await Promise.all([nowPool, shortPool, admin].map((pool) => pool?.end())); });

  async function layoutOf(sizes: Sizes): Promise<Made> {
    const secret = `LABNOTE${randomUUID().slice(0, 8)}`;
    const id = await makeLayout(db, world);
    return { id, secret, made: await fill(db, admin, world, id, sizes, secret) };
  }

  /** The failing layout between two that should be done whatever happens to it. */
  async function three(): Promise<{ first: Made; failing: Made; last: Made; was: string }> {
    const first = await layoutOf(SMALL);
    const failing = await layoutOf(LARGE);
    const last = await layoutOf(SMALL);
    return { first, failing, last, was: await stateOf(admin, failing.id) };
  }

  /** What every case checks once the removal has run over the three. */
  async function alone(label: string, set: Awaited<ReturnType<typeof three>>, outcome: Awaited<ReturnType<typeof settled>>, state: string,
    wantsFailureRow = true): Promise<void> {
    const audit = await auditsOf(admin, set.failing.id);
    const failingNow = await stateOf(admin, set.failing.id);
    note(NOTES, { case: label, outcome, theFailingLayoutIsAsItWas: failingNow === set.was, audit,
      first: await heldBy(admin, set.first.id, set.first.secret), last: await heldBy(admin, set.last.id, set.last.secret) });
    // Counted once, with its SQLSTATE; the layouts on either side are done.
    expect(outcome).toMatchObject({ ok: true, value: { ...NEIGHBOURS_DONE, failed: 1, failedStates: [state] } });
    expect(failingNow).toBe(set.was);
    expect(await heldBy(admin, set.first.id, set.first.secret)).toEqual(NOTHING_HELD);
    expect(await heldBy(admin, set.last.id, set.last.secret)).toEqual(NOTHING_HELD);
    // Nothing the database said, no note and no id, in the result or in the audit row.
    const said = JSON.stringify(outcome);
    expect(said).not.toContain(set.failing.secret);
    expect(said).not.toContain("REFUSED");
    expect(said).not.toMatch(AN_ID);
    expect(audit).toEqual(wantsFailureRow ? [{ action: "retention.piece_notes_failed", summary: FAILED_SUMMARY, metadata: { sqlState: state } }] : []);
  }

  /** The next night, with whatever refused gone: the failing layout is done whole. */
  async function nextNight(label: string, set: Awaited<ReturnType<typeof three>>): Promise<void> {
    const again = await settled(removeLapsedPieceNotes(dbOf(nowPool) as never, [set.failing.id], false));
    note(NOTES, { case: `${label}: the next night`, again });
    expect(again).toMatchObject({ ok: true, value: { layouts: 1, pieces: 3, revisions: 3, sheets: 3, actionLog: 53, opsTasks: 3, failed: 0, failedStates: [] } });
    expect(await heldBy(admin, set.failing.id, set.failing.secret)).toEqual(NOTHING_HELD);
  }

  const POINTS: readonly { name: string; table: string; when: (f: Made) => string; code: string; event?: "insert" }[] = [
    { name: "the pieces' update", table: "placed_objects", when: (f) => `old.configuration_id = '${f.id}'`, code: "77001" },
    { name: "the second saved revision", table: "configuration_layout_revisions", when: (f) => `old.id = '${String(f.made.revisionIds[1])}'`, code: "77002" },
    { name: "the second issued sheet", table: "configuration_sheet_snapshots", when: (f) => `old.id = '${String(f.made.sheetIds[1])}'`, code: "77003" },
    { name: "a logged row in the second batch", table: "action_log", when: (f) => `old.id = '${String(f.made.logIds[30])}'`, code: "77004" },
    { name: "the second setup task", table: "ops_tasks", when: (f) => `old.id = '${String(f.made.taskIds[1])}'`, code: "77005" },
    { name: "the audit row of the removal", table: "general_audit_log", event: "insert", code: "77006",
      when: (f) => `new.target_id = '${f.id}' and new.action = 'retention.piece_notes_removed'` },
  ];

  for (const point of POINTS) {
    it(`fails alone when the database refuses ${point.name}`, async () => {
      const set = await three();
      const drop = await refuse(admin, point.table, point.when(set.failing), point.code, point.event ?? "update");
      const outcome = await settled(removeLapsedPieceNotes(dbOf(nowPool) as never, [set.first.id, set.failing.id, set.last.id], false)).finally(drop);
      await alone(point.name, set, outcome, point.code);
      await nextNight(point.name, set);
      expect((await auditsOf(admin, set.failing.id)).map((row) => row.action)).toEqual(["retention.piece_notes_failed", "retention.piece_notes_removed"]);
    }, 120_000);
  }

  it("fails alone when the layout's own row is held by another transaction and the lock is not given in time", async () => {
    const set = await three();
    await withGate(admin, "select id from configurations where id = $1 for update", [set.failing.id], async () => {
      const outcome = await settled(removeLapsedPieceNotes(dbOf(shortPool) as never, [set.first.id, set.failing.id, set.last.id], false));
      await alone("the layout's own lock", set, outcome, LOCK_NOT_AVAILABLE);
    });
    await nextNight("the layout's own lock", set);
  }, 120_000);

  it("still counts the layout, and throws nothing, when the row that would name it cannot be written either", async () => {
    const set = await three();
    const dropRewrite = await refuse(admin, "action_log", `old.id = '${String(set.failing.made.logIds[30])}'`, "77004");
    const dropRow = await refuse(admin, "general_audit_log", `new.target_id = '${set.failing.id}'`, "77007", "insert");
    const outcome = await settled(removeLapsedPieceNotes(dbOf(nowPool) as never, [set.first.id, set.failing.id, set.last.id], false))
      .finally(dropRewrite).finally(dropRow);
    await alone("the failure row refused too", set, outcome, "77004", false);
    await nextNight("the failure row refused too", set);
  }, 120_000);

  it("counts a failure that carries no SQLSTATE as unknown, with nothing of its message", async () => {
    const set = await three();
    const tasks = new Set(set.failing.made.taskIds);
    // The driver itself fails the failing layout's first task rewrite: a plain error whose message holds the note.
    const pool = throwingPool(APP.plain, (text, values) => /^update "ops_tasks"/u.test(text) && values.some((value) => typeof value === "string" && tasks.has(value)),
      `${set.failing.secret} said by the driver`);
    try {
      const outcome = await settled(removeLapsedPieceNotes(dbOf(pool) as never, [set.first.id, set.failing.id, set.last.id], false));
      await alone("no SQLSTATE", set, outcome, "unknown");
    } finally {
      await pool.end();
    }
    await nextNight("no SQLSTATE", set);
  }, 120_000);

  it("removes the allergy note everywhere although every lapsed layout's piece notes fail", async () => {
    const day = 24 * 3600_000;
    const text = `LABNOTE${randomUUID().slice(0, 8)}`;
    const lapsed: { id: string; was: string }[] = [];
    for (const n of [0, 1, 2]) {
      // Lapsed by the real date: its event ended 31 days ago.
      const id = await makeLayout(db, world, { metadata: allergyMetadata(`${text} allergy ${String(n)}`), updatedAt: new Date(Date.now() - 5 * day),
        endedAt: new Date(Date.now() - 31 * day) });
      await fill(db, admin, world, id, SMALL, `${text} piece`);
      await db.insert(schema.configurationSheetSnapshots).values({ configurationId: id, version: 3, sourceHash: "b".repeat(64),
        payload: allergyMetadata(`${text} allergy ${String(n)}`) });
      await db.insert(schema.actionLog).values(logRow(id, { intent: "event.details.update", payload: allergyMetadata(`${text} allergy ${String(n)}`),
        inverse: allergyMetadata("") }) as never);
      lapsed.push({ id, was: "" });
    }
    const ids = lapsed.map((one) => `'${one.id}'`).join(", ");
    const drop = await refuse(admin, "action_log", `old.configuration_id in (${ids}) and old.intent like 'object.%'`, "77004");
    const outcome = await settled(removeLapsedDietaryNotes(dbOf(nowPool) as never, { now: new Date() })).finally(drop);
    const left: Record<string, unknown>[] = [];
    for (const one of lapsed) {
      const piece = await heldBy(admin, one.id, `${text} piece`);
      const allergy = await heldBy(admin, one.id, `${text} allergy`);
      const own = (await admin.query<{ n: number }>("select count(*)::int as n from configurations where id = $1 and metadata::text like $2", [one.id, `%${text} allergy%`])).rows[0]?.n;
      left.push({ pieceNotesStillHeld: piece, allergyNoteStillInSheetsOrLog: allergy, allergyNoteStillOnTheLayout: own, audit: await auditsOf(admin, one.id) });
    }
    note(NOTES, { case: "every lapsed layout fails", outcome, left });
    expect(outcome).toMatchObject({ ok: true, value: { layouts: 3, sheets: 3, actionLog: 3,
      pieceNotes: { failed: 3, failedStates: ["77004", "77004", "77004"] } } });
    for (const one of left) {
      expect(one["pieceNotesStillHeld"]).toEqual({ pieces: 1, revisions: 1, sheets: 1, logged: 2, tasks: 1 });
      expect(one["allergyNoteStillInSheetsOrLog"]).toEqual(NOTHING_HELD);
      expect(one["allergyNoteStillOnTheLayout"]).toBe(0);
    }
    // The next night, with the refusal gone.
    const again = await settled(removeLapsedDietaryNotes(dbOf(nowPool) as never, { now: new Date() }));
    note(NOTES, { case: "every lapsed layout fails: the next night", again });
    expect(again).toMatchObject({ ok: true, value: { pieceNotes: { failed: 0 } } });
    for (const one of lapsed) expect(await heldBy(admin, one.id, `${text} piece`)).toEqual(NOTHING_HELD);
  }, 120_000);

  it("writes no row and changes nothing when a rehearsal cannot read: every layout is counted as failed", async () => {
    const set = await three();
    const firstWas = await stateOf(admin, set.first.id);
    // Nobody can read the setup tasks while this transaction holds the table.
    const outcome = await withGate(admin, "lock table ops_tasks in access exclusive mode", [], async () =>
      settled(removeLapsedPieceNotes(dbOf(shortPool) as never, [set.first.id, set.failing.id, set.last.id], true)));
    const audit = [...await auditsOf(admin, set.first.id), ...await auditsOf(admin, set.failing.id), ...await auditsOf(admin, set.last.id)];
    note(NOTES, { case: "a rehearsal that cannot read the setup tasks", outcome, audit });
    expect(outcome).toMatchObject({ ok: true, value: { layouts: 0, failed: 3, failedStates: [LOCK_NOT_AVAILABLE, LOCK_NOT_AVAILABLE, LOCK_NOT_AVAILABLE] } });
    expect(audit).toEqual([]);
    expect(await stateOf(admin, set.failing.id)).toBe(set.was);
    expect(await stateOf(admin, set.first.id)).toBe(firstWas);
  }, 120_000);

  it("writes no row and changes nothing when one layout of a rehearsal fails", async () => {
    const set = await three();
    const pool = throwingPool(APP.plain, (text, values) => /^select .* from "ops_tasks"/su.test(text) && values.includes(set.failing.id),
      `${set.failing.secret} said by the driver`);
    try {
      const outcome = await settled(removeLapsedPieceNotes(dbOf(pool) as never, [set.first.id, set.failing.id, set.last.id], true));
      const audit = await auditsOf(admin, set.failing.id);
      note(NOTES, { case: "one layout of a rehearsal fails", outcome, audit });
      expect(outcome).toMatchObject({ ok: true, value: { ...NEIGHBOURS_DONE, failed: 1, failedStates: ["unknown"] } });
      expect(JSON.stringify(outcome)).not.toContain(set.failing.secret);
      expect(audit).toEqual([]);
      expect(await stateOf(admin, set.failing.id)).toBe(set.was);
      // A rehearsal: the layouts on either side still hold their notes.
      expect(await heldBy(admin, set.first.id, set.first.secret)).toEqual({ pieces: 1, revisions: 1, sheets: 1, logged: 2, tasks: 1 });
    } finally {
      await pool.end();
    }
  }, 120_000);
});
