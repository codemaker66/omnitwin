// What a large layout costs the night in time. The nightly job runs on a hosted runner, far from the database: its
// own log shows about 80 to 137 ms between two single-statement steps. It is ended at five minutes. The removal
// writes each row back in a statement of its own, inside one transaction for the layout. Here the same removal
// and the same script run through a link that takes 80 ms there and back: how long a row costs, how many
// statements each form sends, and what is left when the job is ended while it is inside a large layout.
import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runScheduledCleanup } from "../scripts/run-cleanup.js";
import { removeLapsedPieceNotes } from "../services/piece-note-retention.js";
import * as before from "../services/zz-lab-pass-before.js";
import { loggedNotesOneAtATime, loggedNotesWeighed } from "../services/zz-lab-other-forms.js";
import {
  allergyNoteIn, dbOf, DEFAULT_OPTIONS, fill, heldBy, makeLapsed, makeLayout, makePool, makeWorld, nightlyScript, NO_ALLERGY_NOTE, note, NOTHING_HELD,
  sleep, target, type Db, type Sizes, type World,
} from "./zz-lab-kit.js";
import { slowLink, type SlowLink } from "./zz-lab-slow-link.js";

const NOTES = "cut-short";
const run = randomUUID().slice(0, 8);
const ONE_WAY_MS = 40;
const SMALL: Sizes = { pieces: 1, revisions: 1, sheets: 1, logged: 2, tasks: 1 };

describe.skipIf(target === undefined)("the removal through a link as slow as the nightly job's", () => {
  let admin: Pool;
  let db: Db;
  let world: World;
  let link: SlowLink;

  beforeAll(async () => {
    admin = makePool(`lab_admin_${run}`, undefined, 6);
    db = dbOf(admin);
    world = await makeWorld(db);
    link = await slowLink(String(target), ONE_WAY_MS);
  });
  afterAll(async () => { await link?.close(); await admin?.end(); });

  it("spends a round trip on every row it rewrites: the time and the statements of each form on 100 logged changes", async () => {
    const pool = makePool(`lab_slow_${run}`, DEFAULT_OPTIONS, 2, link.url);
    const sizes: Sizes = { pieces: 0, revisions: 0, sheets: 0, logged: 100, tasks: 0 };
    const measured: Record<string, unknown>[] = [];
    try {
      // The first statement on the link also pays for the connection.
      await pool.query("select 1");
      const forms: readonly { name: string; run: (through: Db, id: string) => Promise<unknown> }[] = [
        { name: "this code", run: (through, id) => removeLapsedPieceNotes(through as never, [id], false) },
        { name: "the code before", run: (through, id) => before.removeLapsedPieceNotes(through as never, [id], false) },
        { name: "one row at a time", run: (through, id) => loggedNotesOneAtATime(through as never, id) },
        { name: "weighed batches, each written back in one statement", run: (through, id) => loggedNotesWeighed(through as never, id) },
      ];
      for (const form of forms) {
        const secret = `LABNOTE${randomUUID().slice(0, 8)}`;
        const id = await makeLayout(db, world);
        await fill(db, admin, world, id, sizes, secret);
        const sent: { sql: string; params: unknown[] }[] = [];
        const started = Date.now();
        const result = await form.run(dbOf(pool, sent), id);
        const ms = Date.now() - started;
        const held = await heldBy(admin, id, secret);
        measured.push({ form: form.name, rows: sizes.logged, ms, msPerRow: Math.round(ms / sizes.logged), statements: sent.length, result,
          // Four minutes: the job's five less the minute its log shows it takes to install before the script starts.
          rowsInFourMinutes: Math.floor((240_000 * sizes.logged) / ms), stillHoldingANote: held.logged });
        expect(held, form.name).toEqual(NOTHING_HELD);
      }
    } finally {
      await pool.end();
    }
    note(NOTES, { case: "100 logged changes through a link of 80 ms there and back", measured });
  }, 240_000);

  it("takes the allergy note from every due layout even when the job is ended while it rewrites a large one", async () => {
    // Whatever is already due goes first, so the job below meets only these three.
    await runScheduledCleanup(db as never, () => undefined).catch(() => undefined);
    const text = (): string => `LABNOTE${randomUUID().slice(0, 8)}`;
    const first = await makeLapsed(db, admin, world, SMALL, text());
    const large = await makeLapsed(db, admin, world, { pieces: 1, revisions: 200, sheets: 1, logged: 300, tasks: 1 }, text());
    const last = await makeLapsed(db, admin, world, SMALL, text());
    // The large layout alone needs some forty seconds at this distance; the job is ended after twenty.
    const ran = await nightlyScript(link.url, 20_000);
    await sleep(1500);
    const left: Record<string, unknown> = {};
    for (const [name, one] of Object.entries({ first, large, last })) {
      left[name] = { pieceNotes: await heldBy(admin, one.id, `${one.text} piece`), allergyNote: await allergyNoteIn(admin, one) };
    }
    note(NOTES, { case: "the job ended while it rewrites a large layout", ran, stillHeld: left });
    expect(ran.cutShort).toBe(true);
    // The large layout is whole again: nothing half done.
    expect(await heldBy(admin, large.id, `${large.text} piece`)).toEqual({ pieces: 1, revisions: 200, sheets: 1, logged: 300, tasks: 1 });
    // The allergy note's own removal needs three statements, whatever the piece notes take.
    for (const one of [first, large, last]) expect(await allergyNoteIn(admin, one)).toEqual(NO_ALLERGY_NOTE);
  }, 240_000);
});
