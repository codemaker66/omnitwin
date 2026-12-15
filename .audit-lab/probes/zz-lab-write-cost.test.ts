// What one grouped write costs as the tables grow. A batch's rewritten rows go back in one statement that joins
// them to the table by id and asks again, of the stored row, whether it still holds a note. When PostgreSQL
// answers that join by reading the whole table, the question is put to every row of every layout, and a saved
// revision has to be unpacked to be asked. Here the same removal runs on a layout of 100 noted revisions while
// the other layouts hold 1,000, then 5,000, then 20,000 saved revisions of a full room, beside the removal as it was
// before this change (one write a row, by id); then the same for the change log.
import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as schema from "../db/schema.js";
import { removeLapsedPieceNotes } from "../services/piece-note-retention.js";
import * as before from "../services/zz-lab-pass-before.js";
import { dbOf, logRow, makeLayout, makePool, makeWorld, note, range, target, type Db, type World } from "./zz-lab-kit.js";
import { slowLink } from "./zz-lab-slow-link.js";

const NOTES = process.env["LAB_NOTES"] ?? "write-cost";
const run = randomUUID().slice(0, 8);
const LONG = "-c statement_timeout=0 -c lock_timeout=30000";
const PIECES = 500;
const NOTED = 100;

/** A saved revision of a full room as a save stores it, one piece in the middle holding `text` (none when null). */
function fullRoom(text: string | null): { objectCount: number; objects: Record<string, unknown>[] } {
  const configurationId = randomUUID();
  return { objectCount: PIECES, objects: range(PIECES).map((n) => ({ id: randomUUID(), configurationId, assetDefinitionId: randomUUID(),
    positionX: (n / 7).toFixed(3), positionY: "0.000", positionZ: (n / 3).toFixed(3), rotationX: "0.00000", rotationY: "1.57080", rotationZ: "0.00000",
    scale: "1.000", sortOrder: n, coordinateSpace: "real_metre", coordinateWriteToken: randomUUID(),
    metadata: { displayLabel: `Table ${String(n)}`, clothed: true, clothStyle: "white", groupId: null, ...(text !== null && n === PIECES / 2 ? { notes: text } : {}) } })) };
}

interface Statement { kind: string; ms: number; chars: number }

/** A pool that times every statement on it: an update by its table, a select by its table. */
function timedPool(app: string, seen: Statement[], url?: string): Pool {
  const pool = makePool(app, LONG, 2, url);
  pool.on("connect", (client) => {
    const query: unknown = Reflect.get(client, "query");
    if (typeof query !== "function") throw new Error("no query method");
    Object.defineProperty(client, "query", { value: (...args: unknown[]): unknown => {
      const from = performance.now();
      const answer: unknown = Reflect.apply(query, client, args);
      const config = args[0];
      const text = typeof config === "string" ? config
        : typeof config === "object" && config !== null && "text" in config && typeof config.text === "string" ? config.text : "";
      const written = /^(?:with changed as \(|with removed as \(\s*)?update "([a-z_]+)"/u.exec(text)?.[1];
      const read = /^select .*? from "([a-z_]+)"/su.exec(text)?.[1];
      const values = Array.isArray(args[1]) ? args[1] as unknown[] : [];
      if (!(answer instanceof Promise)) return answer;
      return answer.then((result: unknown) => {
        seen.push({ kind: written !== undefined ? `write ${written}` : read !== undefined ? `read ${read}` : "other", ms: Math.round((performance.now() - from) * 10) / 10,
          chars: typeof values[0] === "string" ? values[0].length : 0 });
        return result;
      });
    } });
  });
  return pool;
}

const median = (values: readonly number[]): number => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;
const total = (values: readonly number[]): number => Math.round(values.reduce((sum, one) => sum + one, 0));

describe.skipIf(target === undefined)("what a grouped write costs as the tables grow", () => {
  let admin: Pool;
  let db: Db;
  let world: World;

  beforeAll(async () => {
    admin = makePool(`lab_admin_${run}`, LONG, 4);
    db = dbOf(admin);
    world = await makeWorld(db);
  });
  afterAll(async () => { await admin?.end(); });

  /** `count` more saved revisions of other layouts, a thousand a layout, none holding a note. */
  async function otherRevisions(count: number): Promise<void> {
    for (let made = 0; made < count; made += 1000) {
      const id = await makeLayout(db, world);
      await admin.query(`insert into configuration_layout_revisions (configuration_id, revision, source, payload)
        select $1, g, 'authenticated_batch', $2::jsonb from generate_series(1, $3::int) g`, [id, JSON.stringify(fullRoom(null)), Math.min(1000, count - made)]);
    }
    await admin.query("analyze configuration_layout_revisions");
  }

  async function notedRevisions(): Promise<string> {
    const id = await makeLayout(db, world);
    await admin.query(`insert into configuration_layout_revisions (configuration_id, revision, source, payload)
      select $1, g, 'authenticated_batch', $2::jsonb from generate_series(1, $3::int) g`, [id, JSON.stringify(fullRoom("LABNOTE table 250")), NOTED]);
    return id;
  }

  /** `count` more logged moves of other layouts' pieces, none holding a note. */
  async function otherMoves(count: number): Promise<void> {
    const moved = (x: number): unknown => ({ label: "Move 6ft Round Table", added: [], removed: [], selectionBefore: ["local-1"], selectionAfter: ["local-1"],
      updated: [{ id: "local-1", before: { positionX: x, positionZ: 2 }, after: { positionX: x + 1, positionZ: 2 } }] });
    for (let made = 0; made < count; made += 1000) {
      const id = await makeLayout(db, world);
      await admin.query(`insert into action_log (id, configuration_id, batch_id, revision, submitted_by, actor, intent, payload, inverse, provenance, recorded_ts)
        select gen_random_uuid(), $1, gen_random_uuid(), 1, gen_random_uuid(), '{"kind": "operator"}'::jsonb, 'object.update', $2::jsonb, $3::jsonb, '{"surface": "planner"}'::jsonb, now()
        from generate_series(1, $4::int)`, [id, JSON.stringify(moved(1)), JSON.stringify(moved(0)), Math.min(1000, count - made)]);
    }
    await admin.query("analyze action_log");
  }

  async function notedChanges(): Promise<string> {
    const id = await makeLayout(db, world);
    await db.insert(schema.actionLog).values(range(NOTED).map((n) => logRow(id, { intent: "object.update",
      payload: { label: "Edit note", added: [], removed: [], updated: [{ id: "local-1", before: { notes: "" }, after: { notes: `LABNOTE ${String(n)}` } }] },
      inverse: { label: "Edit note", added: [], removed: [], updated: [{ id: "local-1", before: { notes: `LABNOTE ${String(n)}` }, after: { notes: "" } }] } })) as never);
    return id;
  }

  interface Measured { ms: number; writes: number; msAWrite: number; msOfAllWrites: number; msOfAllReads: number; result: unknown }

  /** The same removal by this code and by the code before it, each on a layout of its own made by `make`. */
  async function both(table: string, make: () => Promise<string>, url?: string): Promise<{ now: Measured; before: Measured; planOfAWrite: string[] }> {
    const forms = {
      now: (through: Db, id: string): Promise<unknown> => removeLapsedPieceNotes(through as never, [id], false),
      before: (through: Db, id: string): Promise<unknown> => before.removeLapsedPieceNotes(through as never, [id], false),
    };
    const measure = async (remove: (through: Db, id: string) => Promise<unknown>): Promise<{ measured: Measured; sent: { sql: string; params: unknown[] }[] }> => {
      const id = await make();
      const seen: Statement[] = [];
      const sent: { sql: string; params: unknown[] }[] = [];
      const pool = timedPool(`lab_cost_${run}`, seen, url);
      try {
        await pool.query("select 1");
        const from = performance.now();
        const result = await remove(dbOf(pool, sent), id);
        const ms = Math.round(performance.now() - from);
        const writes = seen.filter((one) => one.kind === `write ${table}`).map((one) => one.ms);
        return { sent, measured: { ms, writes: writes.length, msAWrite: median(writes), msOfAllWrites: total(writes),
          msOfAllReads: total(seen.filter((one) => one.kind === `read ${table}`).map((one) => one.ms)), result } };
      } finally {
        await pool.end();
      }
    };
    const now = await measure(forms.now);
    const old = await measure(forms.before);
    // The plan of the first grouped write, run again and rolled back: the rows hold no note any more, the way to them is the same.
    const write = now.sent.find((one) => one.sql.includes(`update "${table}"`));
    let planOfAWrite: string[] = [];
    if (write !== undefined) {
      const client = await admin.connect();
      try {
        await client.query("begin");
        planOfAWrite = (await client.query<Record<string, string>>(`explain (analyze, buffers) ${write.sql}`, write.params)).rows
          .map((row) => String(Object.values(row)[0]).slice(0, 260));
      } finally {
        await client.query("rollback").catch(() => undefined);
        client.release();
      }
    }
    return { now: now.measured, before: old.measured, planOfAWrite };
  }

  it("costs a layout's saved revisions the same however many the other layouts hold", async () => {
    const stages: number[] = [];
    let others = 0;
    for (const upTo of [1_000, 5_000, 20_000]) {
      const from = Date.now();
      await otherRevisions(upTo - others);
      others = upTo;
      const seen = await both("configuration_layout_revisions", notedRevisions);
      stages.push(seen.now.msAWrite);
      note(NOTES, { case: "100 noted revisions of a full room", revisionsOfOtherLayouts: others, seededInMs: Date.now() - from, ...seen });
    }
    // The same at the nightly job's distance: 80 ms there and back.
    const link = await slowLink(String(target), 40);
    try {
      const far = await both("configuration_layout_revisions", notedRevisions, link.url);
      note(NOTES, { case: "100 noted revisions through a link of 80 ms there and back", revisionsOfOtherLayouts: others, now: far.now, before: far.before });
    } finally {
      await link.close();
    }
    const [least = 0, , most = 0] = stages;
    expect(most).toBeLessThan(least * 3 + 100);
  }, 1_800_000);

  it("costs a layout's logged changes about the same however long the log is", async () => {
    const stages: number[] = [];
    let others = 0;
    for (const upTo of [1_000, 5_000, 20_000]) {
      await otherMoves(upTo - others);
      others = upTo;
      const seen = await both("action_log", notedChanges);
      stages.push(seen.now.msAWrite);
      note(NOTES, { case: "100 noted logged changes", changesOfOtherLayouts: others, ...seen });
    }
    const [least = 0, , most = 0] = stages;
    expect(most).toBeLessThan(least * 3 + 100);
  }, 600_000);
});
