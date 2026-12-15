// What is written back, byte for byte: the same hostile rows on two layouts, one rewritten by the removal as it was
// before this change (a statement a row) and one by this code (a JSON array of rows in one statement), then every
// stored column of every row compared as PostgreSQL writes it out. The rows hold numbers at and past a double's
// ends, text with every kind of escape, keys a script object treats specially, and an inverse that is absent.
import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as schema from "../db/schema.js";
import { removeLapsedPieceNotes } from "../services/piece-note-retention.js";
import * as before from "../services/zz-lab-pass-before.js";
import { dbOf, makeLayout, makePool, makeWorld, note, target, type Db, type World } from "./zz-lab-kit.js";

const NOTES = process.env["LAB_NOTES"] ?? "same-bytes";
const run = randomUUID().slice(0, 8);
const NOTED = `{"id": "local-1", "label": "Table 5", "notes": "LABNOTE nut allergy"}`;

/** Members that must come through as the old write left them, each as JSON text, so PostgreSQL reads them itself. */
const MEMBERS: Readonly<Record<string, string>> = {
  "the largest double": "[1e308, -1e308, 1.7976931348623157e308]",
  "the smallest double": "[5e-324, -5e-324, 2.2250738585072014e-308]",
  "past a double": "[1e400, 1e-400]",
  "more digits than a double": "[12345678901234567890, 0.1234567890123456789, 9007199254740993, 123456789012345678901234567890.123456789]",
  "other ways to write a number": "[1.0, 1.50, 100, 1e2, 1E+5, -0, -0.0, 0.000001, 1e-7, 1e21]",
  "control characters": `"\\u0001\\u0008\\u001f\\u007f\\n\\r\\t\\f\\b"`,
  "quotes and slashes": `"\\"quoted\\" back\\\\slash \\\\u0041 \\/ </script> {braces} [brackets] $1 $$ '' ''''"`,
  "separators and marks": `"\\u2028\\u2029\\ufeff a\\u0300 \\u00e9"`,
  "astral characters": `"\\ud83d\\ude00 \\ud83c\\udff4\\udb40\\udc67"`,
  "special keys": `{"__proto__": {"notes": "LABNOTE under a special key", "kept": 1}, "constructor": 1, "toString": null, "hasOwnProperty": false, "": "empty key", " ": "a space"}`,
  "keys that look like numbers": `{"10": 1, "2": 2, "1": 3, "01": 4, "-1": 5, "1.0": 6}`,
  "keys near the one removed": `{"note": "kept", "Notes": "kept", "notes ": "kept", "NOTES": 1}`,
  "empties": `[{}, [], "", null, false, 0, [[]], {"a": {}}]`,
  "a note that is not text": `[{"notes": 5}, {"notes": true}, {"notes": {"a": "LABNOTE"}}, {"notes": ["LABNOTE"]}, {"notes": null}, {"notes": ""}]`,
  "a mark already there": `{"notes": "LABNOTE", "notesRedacted": false, "after": 1}`,
};

describe.skipIf(target === undefined)("what is written back, byte for byte", () => {
  let admin: Pool;
  let db: Db;
  let world: World;
  let old: Pool;
  let now: Pool;

  beforeAll(async () => {
    admin = makePool(`lab_admin_${run}`, undefined, 4);
    db = dbOf(admin);
    world = await makeWorld(db);
    old = makePool(`lab_old_${run}`);
    now = makePool(`lab_now_${run}`);
  });
  afterAll(async () => { await Promise.all([now, old, admin].map((pool) => pool?.end())); });

  /** A layout whose log, saved revisions, issued sheets and setup tasks hold every hostile member beside a piece's note. */
  async function hostileLayout(): Promise<string> {
    const id = await makeLayout(db, world);
    const sheetId = randomUUID();
    await db.insert(schema.configurationSheetSnapshots).values({ id: sheetId, configurationId: id, version: 1, sourceHash: "a".repeat(64), payload: { floorPlan: { objects: [] } } });
    const [pack] = await db.insert(schema.handoffPacks).values({ configId: id, snapshotId: sheetId, snapshotHash: "a".repeat(64), sourceLabel: "TEST ONLY",
      summary: "TEST ONLY pack" }).returning({ id: schema.handoffPacks.id });
    const logged = async (payload: string, inverse: string | null): Promise<void> => {
      await admin.query(`insert into action_log (id, configuration_id, batch_id, revision, submitted_by, actor, intent, payload, inverse, provenance, recorded_ts)
        values ($1, $2, $3, 1, $4, '{"kind": "operator"}'::jsonb, 'object.batch', $5::jsonb, $6::jsonb, '{"surface": "planner"}'::jsonb, now())`,
      [randomUUID(), id, randomUUID(), randomUUID(), payload, inverse]);
    };
    let n = 0;
    for (const member of Object.values(MEMBERS)) {
      n += 1;
      await logged(`{"label": "Delete item", "removed": [{"object": ${NOTED}, "index": 0}], "hostile": ${member}}`, `{"added": [{"object": ${NOTED}, "index": 0}], "hostile": ${member}}`);
      await logged(`{"hostile": ${member}, "object": ${NOTED}}`, null);
      await admin.query("insert into configuration_layout_revisions (configuration_id, revision, source, payload) values ($1, $2, 'authenticated_batch', $3::jsonb)",
        [id, n, `{"objectCount": 1, "hostile": ${member}, "objects": [{"id": "x", "hostile": ${member}, "metadata": {"notes": "LABNOTE seat ${String(n)}", "hostile": ${member}}}]}`]);
      await admin.query("insert into configuration_sheet_snapshots (configuration_id, version, source_hash, payload) values ($1, $2, repeat('b', 64), $3::jsonb)",
        [id, n + 1, `{"hostile": ${member}, "floorPlan": {"hostile": ${member}, "objects": [{"objectId": "x", "label": "Table", "note": "LABNOTE seat ${String(n)}", "hostile": ${member}}]},
          "phases": [{"hostile": ${member}, "zones": [{"rows": [{"key": "round", "notes": "LABNOTE row", "hostile": ${member}}]}]}]}`]);
    }
    // A note in the inverse only, beside a payload that is not an object; a JSON null for an inverse.
    for (const payload of [`"text only"`, "5", "true", "[]", "{}", `["a", 1e308]`]) await logged(payload, `{"added": [{"object": ${NOTED}}]}`);
    await logged(`{"object": ${NOTED}}`, "null");
    for (const detail of [`Place "in" Main\\during \t Setup \u2028 \u{1F600}. Notes: LABNOTE one Notes: two`, "Notes first? Notes: LABNOTE", "  Notes: LABNOTE"]) {
      await db.insert(schema.opsTasks).values({ handoffPackId: String(pack?.id), kind: "setup", title: "Set a table", detail });
    }
    return id;
  }

  interface Stored { table: string; at: string; first: string; second: string | null; secondIsNull: boolean; type: string }

  async function stored(id: string): Promise<Stored[]> {
    return (await admin.query<Stored>(`
      select 'log' as table, (row_number() over (order by ordinal))::text as at, payload::text as first, inverse::text as second, inverse is null as "secondIsNull", jsonb_typeof(payload) as type
        from action_log where configuration_id = $1
      union all select 'revisions', revision::text, payload::text, null, true, jsonb_typeof(payload) from configuration_layout_revisions where configuration_id = $1
      union all select 'sheets', version::text, payload::text, pdf_url, pdf_url is null, jsonb_typeof(payload) from configuration_sheet_snapshots where configuration_id = $1
      union all select 'tasks', (row_number() over (order by t.detail, t.id))::text, t.detail, null, true, 'text' from ops_tasks t join handoff_packs h on h.id = t.handoff_pack_id where h.config_id = $1
      order by 1, 2`, [id])).rows;
  }

  it("leaves every column of every row as the statement a row left it", async () => {
    const a = await hostileLayout();
    const b = await hostileLayout();
    const was = await stored(a);
    const counts = { before: await before.removeLapsedPieceNotes(dbOf(old) as never, [a], false), now: await removeLapsedPieceNotes(dbOf(now) as never, [b], false) };
    const [byOld, byNow] = [await stored(a), await stored(b)];
    const different = byNow.filter((row, at) => JSON.stringify(row) !== JSON.stringify(byOld[at]))
      .map((row) => ({ now: row, before: byOld.find((one) => one.table === row.table && one.at === row.at) }));
    // What either write changes besides the note: a number JavaScript cannot hold is the same loss in both.
    const lost = byOld.filter((row) => row.table === "log").flatMap((row) => {
      const first = was.find((one) => one.table === row.table && one.at === row.at)?.first ?? "";
      return /1e\+?400|12345678901234567890|0\.1234567890123456789/u.test(first) || first.includes("0".repeat(330)) ? [{ at: row.at, was: first.slice(0, 160), now: row.first.slice(0, 160) }] : [];
    }).slice(0, 4);
    note(NOTES, { case: "every stored column after the two writes", rows: byNow.length, counts, different: different.slice(0, 6), howManyDiffer: different.length, numbersNeitherWriteKeeps: lost });
    expect(counts.now).toMatchObject({ ...counts.before, failed: 0, failedStates: [] });
    expect(different).toEqual([]);
    expect(byNow).toEqual(byOld);
    expect(JSON.stringify(byNow)).not.toContain("LABNOTE nut");
  }, 120_000);

  it("leaves them so when the rows go back in several small statements", async () => {
    const a = await hostileLayout();
    const b = await hostileLayout();
    await before.removeLapsedPieceNotes(dbOf(old) as never, [a], false);
    const pass = await removeLapsedPieceNotes(dbOf(now) as never, [b], false, { writeChars: 900 });
    expect(pass.failed).toBe(0);
    expect(await stored(b)).toEqual(await stored(a));
  }, 120_000);
});
