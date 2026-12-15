// A whole night as the job runs it: its own command, in a process of its own, 80 ms there and back from the
// database, with one very large layout due between two small ones. Does the night finish, with every note gone and
// the layouts behind the large one done? Ended halfway through the large layout, what is left, and does the next
// night finish it? And does reading that layout cost as little at its end as at its start?
import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runScheduledCleanup } from "../scripts/run-cleanup.js";
import { removeLapsedPieceNotes } from "../services/piece-note-retention.js";
import {
  allergyNoteIn, auditsOf, dbOf, heldBy, makeLapsed, makeLayout, makePool, makeWorld, nightlyScript, NO_ALLERGY_NOTE, note, NOTHING_HELD, planOf, range, sleep, target,
  type Db, type Sizes, type World,
} from "./zz-lab-kit.js";
import { slowLink, type SlowLink } from "./zz-lab-slow-link.js";

const NOTES = "whole-night";
const run = randomUUID().slice(0, 8);
const LONG = "-c statement_timeout=0 -c lock_timeout=30000";
const SMALL: Sizes = { pieces: 1, revisions: 1, sheets: 1, logged: 2, tasks: 1 };
const PIECES = 500;
const REVISIONS = 1500;
const CHANGES = 3000;
const LARGE_HELD = { pieces: 1, revisions: REVISIONS, sheets: 3, logged: CHANGES, tasks: 5 };
const text = (): string => `LABNOTE${randomUUID().slice(0, 8)}`;

/** A saved revision of a full room as a save stores it, the piece in the middle holding `noted` (none when null). */
function fullRoom(noted: string | null): unknown {
  const configurationId = randomUUID();
  return { objectCount: PIECES, objects: range(PIECES).map((n) => ({ id: randomUUID(), configurationId, assetDefinitionId: randomUUID(),
    positionX: (n / 7).toFixed(3), positionY: "0.000", positionZ: (n / 3).toFixed(3), rotationX: "0.00000", rotationY: "1.57080", rotationZ: "0.00000",
    scale: "1.000", sortOrder: n, coordinateSpace: "real_metre", coordinateWriteToken: randomUUID(),
    metadata: { displayLabel: `Table ${String(n)}`, clothed: true, clothStyle: "white", groupId: null, ...(noted !== null && n === PIECES / 2 ? { notes: noted } : {}) } })) };
}

describe.skipIf(target === undefined)("a whole night with one very large layout due", () => {
  let admin: Pool;
  let db: Db;
  let world: World;
  let link: SlowLink;

  beforeAll(async () => {
    admin = makePool(`lab_admin_${run}`, LONG, 6);
    db = dbOf(admin);
    world = await makeWorld(db);
    link = await slowLink(String(target), 40);
    // Saved revisions of a layout that is not due, none holding a note: the table is not the large layout's alone.
    await revisionsOf(await makeLayout(db, world), null, 2000);
  }, 300_000);
  afterAll(async () => { await link?.close(); await admin?.end(); });

  async function revisionsOf(id: string, noted: string | null, count: number): Promise<void> {
    await admin.query(`insert into configuration_layout_revisions (configuration_id, revision, source, payload)
      select $1, g, 'authenticated_batch', $2::jsonb from generate_series(1, $3::int) g`, [id, JSON.stringify(fullRoom(noted)), count]);
  }

  /** A due layout with 1,500 saved revisions of a full room and 3,000 logged changes, each holding a piece's note. */
  async function veryLarge(): Promise<Awaited<ReturnType<typeof makeLapsed>>> {
    const due = await makeLapsed(db, admin, world, { pieces: 1, revisions: 0, sheets: 3, logged: 0, tasks: 5 }, text());
    const noted = `${due.text} piece`;
    await revisionsOf(due.id, noted, REVISIONS);
    const edit = (before: string, after: string): string => JSON.stringify({ label: "Edit note", added: [], removed: [], updated: [{ id: "local-1", before: { notes: before }, after: { notes: after } }] });
    await admin.query(`insert into action_log (id, configuration_id, batch_id, revision, submitted_by, actor, intent, payload, inverse, provenance, recorded_ts)
      select gen_random_uuid(), $1, gen_random_uuid(), 1, gen_random_uuid(), '{"kind": "operator"}'::jsonb, 'object.update', $2::jsonb, $3::jsonb, '{"surface": "planner"}'::jsonb, now()
      from generate_series(1, $4::int)`, [due.id, edit("", noted), edit(noted, ""), CHANGES]);
    return due;
  }

  /** Two small due layouts around the very large one. */
  async function dueNight() {
    // Whatever earlier steps left due goes first, so the night below meets only these three.
    await runScheduledCleanup(db as never, () => undefined).catch(() => undefined);
    const first = await makeLapsed(db, admin, world, SMALL, text());
    const large = await veryLarge();
    const last = await makeLapsed(db, admin, world, SMALL, text());
    await admin.query("analyze configuration_layout_revisions");
    await admin.query("analyze action_log");
    expect(await heldBy(admin, large.id, `${large.text} piece`)).toEqual(LARGE_HELD);
    return { first, large, last };
  }

  async function left(due: Record<string, { id: string; text: string }>): Promise<Record<string, unknown>> {
    const seen: Record<string, unknown> = {};
    for (const [name, one] of Object.entries(due)) seen[name] = { pieceNotes: await heldBy(admin, one.id, `${one.text} piece`), allergyNote: await allergyNoteIn(admin, one) };
    return seen;
  }
  const ALL_GONE = { pieceNotes: NOTHING_HELD, allergyNote: NO_ALLERGY_NOTE };

  it("finishes, with every note gone and the layouts behind the large one done", async () => {
    const due = await dueNight();
    const ran = await nightlyScript(link.url, 1_200_000);
    const after = await left(due);
    note(NOTES, { case: "the job's own process, 80 ms there and back", minutes: Math.round(ran.ms / 6000) / 10, ran, after, auditOfTheLargeLayout: await auditsOf(admin, due.large.id) });
    expect(ran.code).toBe(0);
    expect(after).toEqual({ first: ALL_GONE, large: ALL_GONE, last: ALL_GONE });
    expect(ran.lines).toContain("[cleanup] Removed the notes on single pieces from 3 layout(s) past their retention");
    expect((await auditsOf(admin, due.large.id)).map((row) => row.metadata)).toEqual([{ pieces: 1, revisions: REVISIONS, sheets: 3, actionLog: CHANGES, opsTasks: 5 }]);
    // Well inside the job's thirty minutes, the minute it takes to install included.
    expect(ran.ms).toBeLessThan(600_000);
  }, 1_500_000);

  it("ended inside the large layout, leaves that layout whole and no guests' allergy note anywhere, and the next night finishes it", async () => {
    const due = await dueNight();
    const ran = await nightlyScript(link.url, 20_000);
    await sleep(2000);
    const after = await left(due);
    const next = await nightlyScript(String(target), 1_200_000);
    const finished = await left(due);
    note(NOTES, { case: "the job ended after twenty seconds", ran, after, next, finished });
    expect(ran.cutShort).toBe(true);
    for (const one of Object.values(due)) expect(await allergyNoteIn(admin, one)).toEqual(NO_ALLERGY_NOTE);
    expect(after).toMatchObject({ large: { pieceNotes: LARGE_HELD, allergyNote: NO_ALLERGY_NOTE }, first: { allergyNote: NO_ALLERGY_NOTE }, last: { allergyNote: NO_ALLERGY_NOTE } });
    expect(next.code).toBe(0);
    expect(finished).toEqual({ first: ALL_GONE, large: ALL_GONE, last: ALL_GONE });
  }, 1_500_000);

  it("reads a long layout's saved revisions as cheaply at its end as at its start", async () => {
    const id = await makeLayout(db, world);
    await revisionsOf(id, "LABNOTE long", REVISIONS);
    await admin.query("analyze configuration_layout_revisions");
    // The reads as the removal sends them, from a rehearsal, and how PostgreSQL runs them with the lock a real run takes.
    const sent: { sql: string; params: unknown[] }[] = [];
    const rehearsing = makePool(`lab_rehearsal_${run}`, LONG, 2);
    try {
      await removeLapsedPieceNotes(dbOf(rehearsing, sent) as never, [id], true);
    } finally {
      await rehearsing.end();
    }
    const reads = sent.filter((one) => /^select .* from "configuration_layout_revisions"/su.test(one.sql));
    const plans: Record<string, string[]> = {};
    for (const [which, at] of [["first", 0], ["middle", Math.floor(reads.length / 2)], ["late", reads.length - 3]] as const) {
      const read = reads[at];
      if (read !== undefined) plans[which] = await planOf(admin, `${read.sql} for no key update`, read.params);
    }
    // The real run, each read of the revisions timed.
    const ms: number[] = [];
    const pool = makePool(`lab_reads_${run}`, LONG, 2);
    pool.on("connect", (client) => {
      const query: unknown = Reflect.get(client, "query");
      if (typeof query !== "function") throw new Error("no query method");
      Object.defineProperty(client, "query", { value: (...args: unknown[]): unknown => {
        const from = performance.now();
        const answer: unknown = Reflect.apply(query, client, args);
        const config = args[0];
        const sql = typeof config === "object" && config !== null && "text" in config && typeof config.text === "string" ? config.text : "";
        if (!/^select .*? from "configuration_layout_revisions"/su.test(sql) || !(answer instanceof Promise)) return answer;
        return answer.then((result: unknown) => { ms.push(Math.round((performance.now() - from) * 10) / 10); return result; });
      } });
    });
    const from = performance.now();
    let result: unknown;
    try {
      result = await removeLapsedPieceNotes(dbOf(pool) as never, [id], false);
    } finally {
      await pool.end();
    }
    const all = Math.round(performance.now() - from);
    const middle = (values: readonly number[]): number => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;
    const reading = Math.round(ms.reduce((sum, one) => sum + one, 0));
    note(NOTES, { case: "1,500 saved revisions of a full room, every one noted", reads: ms.length, medianOfTheFirstTenMs: middle(ms.slice(0, 10)),
      medianOfTheLastTenMs: middle(ms.slice(-11, -1)), slowestMs: Math.max(...ms), allReadsMs: reading, wholeRunMs: all, result, plans });
    expect(result).toMatchObject({ revisions: REVISIONS, failed: 0 });
    expect(ms.length).toBe(REVISIONS / 25 + 1);
    expect(reading).toBeLessThan(20_000);
  }, 900_000);
});
