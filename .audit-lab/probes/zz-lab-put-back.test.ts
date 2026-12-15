// A guests' allergy note put back by writing back what was read. The piece pass reads an issued sheet whole and
// writes it back whole, and looks again only at whether the sheet still holds a piece's note. When another run's
// allergy statement takes the guests' note out of that sheet between the read and the write, does the write bring
// it back? The other run's statement is sent the moment the pass's read of the sheets has been answered and
// before the pass sees the answer, so it always lands in between. The run that reads is one whose own allergy
// statement on the sheets did not succeed (or one of the code before this change, which reads the sheets first).
import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { removeLapsedDietaryNotes } from "../services/dietary-retention.js";
import { removeLapsedPieceNotes } from "../services/piece-note-retention.js";
import * as before from "../services/zz-lab-pass-before.js";
import * as schema from "../db/schema.js";
import { allergyMetadata, dbOf, heldBy, makeLapsed, makePool, makeWorld, note, NOTHING_HELD, settled, sleep, target, type Db, type World } from "./zz-lab-kit.js";

const NOTES = process.env["LAB_NOTES"] ?? "put-back";
const run = randomUUID().slice(0, 8);
const ALLERGY_ON_SHEETS = `update configuration_sheet_snapshots set payload = jsonb_set(payload, '{instructions,dietary,otherAllergies}', '""'::jsonb), pdf_url = null
  where configuration_id in ($1) and coalesce(payload #>> '{instructions,dietary,otherAllergies}', '') <> '' returning id`;

describe.skipIf(target === undefined)("a guests' allergy note put back by writing back what was read", () => {
  let admin: Pool;
  let other: Pool;
  let db: Db;
  let world: World;

  beforeAll(async () => {
    admin = makePool(`lab_admin_${run}`, undefined, 4);
    other = makePool(`lab_other_${run}`, undefined, 2);
    db = dbOf(admin);
    world = await makeWorld(db);
  });
  afterAll(async () => { await Promise.all([other, admin].map((pool) => pool?.end())); });

  /** A pool on which `meanwhile` runs after the first read of the issued sheets is answered and before the reader
   *  has the answer. It is not waited for longer than a second: it may have to wait for the reader itself. */
  function betweenReadAndWrite(meanwhile: () => Promise<unknown>): { pool: Pool; done: () => Promise<unknown> } {
    const pool = makePool(`lab_reader_${run}`, undefined, 2);
    const started: { it: Promise<unknown> | null } = { it: null };
    pool.on("connect", (client) => {
      const query: unknown = Reflect.get(client, "query");
      if (typeof query !== "function") throw new Error("no query method");
      Object.defineProperty(client, "query", { value: (...args: unknown[]): unknown => {
        const answer: unknown = Reflect.apply(query, client, args);
        const config = args[0];
        const text = typeof config === "object" && config !== null && "text" in config && typeof config.text === "string" ? config.text : "";
        if (!/^select .*? from "configuration_sheet_snapshots"/su.test(text) || started.it !== null || !(answer instanceof Promise)) return answer;
        return answer.then(async (result: unknown) => {
          started.it = meanwhile();
          await Promise.race([started.it, sleep(1000)]);
          return result;
        });
      } });
    });
    return { pool, done: async () => await started.it };
  }

  for (const code of ["this code", "the code before"] as const) {
    it(`a removal of ${code} beside another run's allergy statement on the same sheet: the guests' note stays gone`, async () => {
      const text = `LABNOTE${randomUUID().slice(0, 8)}`;
      const due = await makeLapsed(db, admin, world, { pieces: 0, revisions: 0, sheets: 0, logged: 0, tasks: 0 }, text);
      // One sheet with both notes on it, as a sheet issued from a layout that holds both.
      await db.insert(schema.configurationSheetSnapshots).values({ configurationId: due.id, version: 9, sourceHash: "c".repeat(64),
        payload: { ...allergyMetadata(`${text} allergy`), floorPlan: { objects: [{ objectId: "x", label: "Table 5", note: `${text} piece` }] } } });
      const meeting = betweenReadAndWrite(async () => await settled(other.query(ALLERGY_ON_SHEETS, [due.id])));
      try {
        const removed = code === "this code"
          ? await settled(removeLapsedPieceNotes(dbOf(meeting.pool) as never, [due.id], false))
          : await settled(before.removeLapsedPieceNotes(dbOf(meeting.pool) as never, [due.id], false));
        const blanked = await meeting.done();
        const onSheets = (await heldBy(admin, due.id, `${text} allergy`)).sheets;
        note(NOTES, { case: `a removal of ${code}, the other run's statement between its read and its write`, removed,
          otherRun: (blanked as { ok?: boolean; value?: { rowCount?: number }; code?: string; ms?: number }).ok === true
            ? { ok: true, sheets: (blanked as { value: { rowCount: number } }).value.rowCount, ms: (blanked as { ms: number }).ms } : blanked,
          sheetsHoldingTheGuestsNoteAfterBoth: onSheets });
        // The next night finds whatever was put back: the sheet's layout is due as long as any copy holds a note.
        const next = await settled(removeLapsedDietaryNotes(db as never, { now: new Date() }));
        const left = await heldBy(admin, due.id, text);
        note(NOTES, { case: `a removal of ${code}: the next night`, next, left });
        expect(left).toEqual(NOTHING_HELD);
        if (code === "this code") expect(onSheets).toBe(0);
      } finally {
        await meeting.done().catch(() => undefined);
        await meeting.pool.end();
      }
    }, 60_000);
  }
});
