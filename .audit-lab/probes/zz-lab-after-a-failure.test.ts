// What a failed allergy statement leaves behind for the steps after it: the session and the transaction it ran in,
// the other two statements, the piece notes, and what the night then says. Through the database client the job
// itself makes, with the job's own command at the end.
import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDbConnection } from "../db/client.js";
import { removeLapsedDietaryNotes } from "../services/dietary-retention.js";
import {
  allergyNoteIn, auditsOf, dbOf, heldBy, makeLapsed, makePool, makeWorld, nightlyScript, note, NOTHING_HELD, refuse, settled, target, withGate,
  type Db, type Sizes, type World,
} from "./zz-lab-kit.js";

const NOTES = "after-a-failure";
const run = randomUUID().slice(0, 8);
const SMALL: Sizes = { pieces: 1, revisions: 1, sheets: 1, logged: 2, tasks: 1 };
const AN_ID = /[0-9a-f]{8}-[0-9a-f]{4}-/u;
const text = (): string => `LABNOTE${randomUUID().slice(0, 8)}`;

describe.skipIf(target === undefined)("what a failed allergy statement leaves behind", () => {
  let admin: Pool;
  let db: Db;
  let world: World;

  beforeAll(async () => {
    admin = makePool(`lab_admin_${run}`, undefined, 6);
    db = dbOf(admin);
    world = await makeWorld(db);
  });
  afterAll(async () => { await admin?.end(); });

  const allergySheetOf = async (id: string): Promise<string> => String((await admin.query<{ id: string }>(
    "select id from configuration_sheet_snapshots where configuration_id = $1 and payload #>> '{instructions,dietary,otherAllergies}' <> ''", [id])).rows[0]?.id);

  /** Sessions of this database left inside a transaction, other than this probe's own. */
  const leftOpen = async (): Promise<number> => (await admin.query<{ n: number }>(
    "select count(*)::int as n from pg_stat_activity where datname = current_database() and state like 'idle in transaction%' and application_name not like 'lab_admin_%'")).rows[0]?.n ?? -1;

  it("goes on with a new session when the server ends the one the sheets' statement runs in", async () => {
    const first = await makeLapsed(db, admin, world, SMALL, text());
    const ended = await makeLapsed(db, admin, world, SMALL, text());
    const sheet = await allergySheetOf(ended.id);
    const name = `zz_lab_end_${randomUUID().replaceAll("-", "_")}`;
    await admin.query(`create function ${name}() returns trigger language plpgsql as $$
      begin perform pg_terminate_backend(pg_backend_pid()); perform pg_sleep(2); return new; end $$`);
    await admin.query(`create trigger ${name} before update on configuration_sheet_snapshots for each row when (old.id = '${sheet}') execute function ${name}()`);
    const connection = createDbConnection(String(target));
    let outcome;
    try {
      outcome = await settled(removeLapsedDietaryNotes(connection.db, { now: new Date() }));
    } finally {
      await admin.query(`drop trigger if exists ${name} on configuration_sheet_snapshots`);
      await admin.query(`drop function if exists ${name}()`);
    }
    const seen = { outcome, sessionsLeftInATransaction: await leftOpen(),
      first: { pieceNotes: await heldBy(admin, first.id, `${first.text} piece`), allergyNote: await allergyNoteIn(admin, first) },
      ended: { pieceNotes: await heldBy(admin, ended.id, `${ended.text} piece`), allergyNote: await allergyNoteIn(admin, ended) } };
    await connection.close();
    note(NOTES, { case: "the server ends the session during the sheets' statement", ...seen });
    expect(outcome.ok).toBe(false);
    // The statement that died did nothing; the two others and every piece note were done on a session of their own.
    expect(seen.ended.allergyNote).toEqual({ layout: 0, sheets: 1, logged: 0 });
    expect(seen.first.allergyNote).toEqual({ layout: 0, sheets: 1, logged: 0 });
    expect(seen.first.pieceNotes).toEqual(NOTHING_HELD);
    expect(seen.ended.pieceNotes).toEqual(NOTHING_HELD);
    expect(seen.sessionsLeftInATransaction).toBe(0);
  }, 60_000);

  it("costs the night five seconds, and every due layout its own note for one night, when one layout's row is held", async () => {
    const held = await makeLapsed(db, admin, world, SMALL, text());
    const free = await makeLapsed(db, admin, world, SMALL, text());
    const connection = createDbConnection(String(target));
    const outcome = await withGate(admin, "select id from configurations where id = $1 for update", [held.id],
      async () => settled(removeLapsedDietaryNotes(connection.db, { now: new Date() })));
    // What the night with the held row left on the layout nobody held.
    const freeAfterThatNight = await allergyNoteIn(admin, free);
    const next = await settled(removeLapsedDietaryNotes(connection.db, { now: new Date() }));
    const seen = { outcome, freeAfterThatNight, next, held: await allergyNoteIn(admin, held), free: await allergyNoteIn(admin, free), auditOfTheHeldLayout: await auditsOf(admin, held.id) };
    await connection.close();
    note(NOTES, { case: "one due layout's row held throughout", ...seen });
    expect(outcome.ok).toBe(false);
    expect(next.ok).toBe(true);
    expect(seen.held).toEqual({ layout: 0, sheets: 0, logged: 0 });
    expect(seen.free).toEqual({ layout: 0, sheets: 0, logged: 0 });
  }, 60_000);

  it("says in the job's own words what a person can act on when an allergy statement and a layout both fail", async () => {
    const one = await makeLapsed(db, admin, world, SMALL, text());
    const two = await makeLapsed(db, admin, world, SMALL, text());
    const dropSheet = await refuse(admin, "configuration_sheet_snapshots", `old.id = '${await allergySheetOf(one.id)}'`, "77003");
    const dropLayout = await refuse(admin, "action_log", `old.configuration_id = '${two.id}' and old.intent like 'object.%'`, "77004");
    const ran = await nightlyScript(String(target)).finally(dropSheet).finally(dropLayout);
    const next = await nightlyScript(String(target));
    note(NOTES, { case: "an allergy statement and a layout both refused, the job's own process", ran, next, auditOfTheLayout: await auditsOf(admin, two.id) });
    const said = ran.lines.join("\n");
    expect(ran.code).toBe(1);
    expect(said).not.toMatch(AN_ID);
    expect(said).not.toMatch(/LABNOTE|REFUSED/u);
    expect(said).toContain("77003");
    expect((await auditsOf(admin, two.id)).map((row) => row.action)).toContain("retention.piece_notes_failed");
    expect(next.code).toBe(0);
  }, 60_000);
});
