// The nightly job's own command, with its own five seconds a wait, on two kinds of bad night: a layout and its sheets
// held throughout, as an erasure by hand holds them, between two layouts nobody holds; and one cause that stops every
// layout's statement, 80 ms from the database, to see what each further due layout adds to the night.
import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { removeLapsedDietaryNotes } from "../services/dietary-retention.js";
import {
  allergyNoteIn, auditsOf, dbOf, heldBy, makeLapsed, makePool, makeWorld, nightlyScript, NO_ALLERGY_NOTE, note, NOTHING_HELD, range, target, withGate,
  type Db, type Night, type Sizes, type World,
} from "./zz-lab-kit.js";
import { slowLink } from "./zz-lab-slow-link.js";

const NOTES = "held-night";
const run = randomUUID().slice(0, 8);
const SMALL: Sizes = { pieces: 1, revisions: 1, sheets: 1, logged: 2, tasks: 1 };
const text = (): string => `LABNOTE${randomUUID().slice(0, 8)}`;
const AN_ID = /[0-9a-f]{8}-[0-9a-f]{4}-/u;
const TIMED_OUT = ["55", "P", "03"].join("");

describe.skipIf(target === undefined)("the job's own command on a bad night", () => {
  let admin: Pool;
  let db: Db;
  let world: World;
  beforeAll(async () => {
    admin = makePool(`lab_admin_${run}`, "-c statement_timeout=0 -c lock_timeout=30000", 6);
    db = dbOf(admin);
    world = await makeWorld(db);
  });
  afterAll(async () => { await admin?.end(); });
  beforeEach(async () => { await removeLapsedDietaryNotes(db as never, { now: new Date() }); });

  it("says each copy the held layout kept, once, clears the two beside it, and ends red; the next night is clean", async () => {
    const first = await makeLapsed(db, admin, world, SMALL, text());
    const held = await makeLapsed(db, admin, world, SMALL, text());
    const last = await makeLapsed(db, admin, world, SMALL, text());
    const ran = await withGate(admin, `with a as (select id from configurations where id = $1 for update),
        b as (select id from configuration_sheet_snapshots where configuration_id = $1 for update)
      select (select count(*) from a) as layouts, (select count(*) from b) as sheets`, [held.id], async () => nightlyScript(String(target), 300_000));
    const thatNight = { first: await allergyNoteIn(admin, first), held: await allergyNoteIn(admin, held), last: await allergyNoteIn(admin, last),
      pieces: { first: await heldBy(admin, first.id, `${first.text} piece`), last: await heldBy(admin, last.id, `${last.text} piece`) }, audit: await auditsOf(admin, held.id) };
    const next = await nightlyScript(String(target), 300_000);
    note(NOTES, { case: "one layout and its sheets held all night", ran, thatNight, next });
    expect(ran.code).toBe(1);
    const said = ran.lines.filter((line) => /allergy note|piece/u.test(line) && !line.includes("remembered"));
    expect(said).toEqual([
      "[cleanup] Removed the allergy note from 2 layout(s) and 2 event sheet(s) past their retention, and from 3 logged change(s)",
      "[cleanup] Removed the notes on single pieces from 2 layout(s) past their retention",
      `[cleanup] 1 layout(s) kept their allergy note (SQLSTATE ${TIMED_OUT}); the next night tries them again`,
      `[cleanup] 1 layout(s) kept the allergy note on their event sheets (SQLSTATE ${TIMED_OUT}); the next night tries them again`,
      `[cleanup] 1 layout(s) failed their piece-note removal (SQLSTATE ${TIMED_OUT}); the next night tries them again`,
    ]);
    expect(ran.lines.at(-1)).toBe("[cleanup] Fatal error: Error; Error");
    expect(ran.lines.join("\n")).not.toMatch(AN_ID);
    expect(ran.lines.join("\n")).not.toContain("LABNOTE");
    for (const one of [thatNight.first, thatNight.last]) expect(one).toEqual(NO_ALLERGY_NOTE);
    expect(thatNight.held).toEqual({ layout: 1, sheets: 1, logged: 0 });
    expect(thatNight.pieces).toEqual({ first: NOTHING_HELD, last: NOTHING_HELD });
    expect(thatNight.audit.map((row) => [row.action, row.metadata])).toEqual([
      ["retention.allergy_note_failed", { copy: "layouts", sqlState: TIMED_OUT }],
      ["retention.allergy_note_failed", { copy: "sheets", sqlState: TIMED_OUT }],
      ["retention.piece_notes_failed", { sqlState: TIMED_OUT }],
    ]);
    expect(next.code).toBe(0);
    expect(await allergyNoteIn(admin, held)).toEqual(NO_ALLERGY_NOTE);
  }, 400_000);

  it("adds under twenty seconds for each further layout when one cause stops them all", async () => {
    const link = await slowLink(String(target), 40);
    const nights: { due: number; ran: Night }[] = [];
    try {
      for (const due of [2, 4]) {
        await removeLapsedDietaryNotes(db as never, { now: new Date() });
        for (const _ of range(due)) await makeLapsed(db, admin, world, SMALL, text());
        nights.push({ due, ran: await withGate(admin, "select pg_advisory_xact_lock(hashtextextended('foundry-kill:0:global', 0))", [],
          async () => nightlyScript(link.url, 600_000)) });
      }
    } finally {
      await link.close();
    }
    const seconds = nights.map((one) => one.ran.ms / 1000);
    const each = ((seconds[1] ?? 0) - (seconds[0] ?? 0)) / 2;
    const others = (seconds[0] ?? 0) - 2 * each;
    note(NOTES, { case: "every layout's statement stopped, 80 ms from the database", nights, secondsForEachLayout: each, secondsForTheRest: others,
      layoutsThatFillTwentyNineMinutes: Math.floor((29 * 60 - others) / each) });
    for (const one of nights) expect(one.ran.code).toBe(1);
    expect(each).toBeLessThan(20);
  }, 900_000);
});
