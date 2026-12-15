// A rehearsal whose count of the layouts' allergy notes cannot be read says so, and writes nothing, not even the
// audit row a real night writes for a layout that kept its note.
import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { removeLapsedDietaryNotes } from "../services/dietary-retention.js";
import { allergyNoteIn, auditsOf, dbOf, makeLapsed, makePool, makeWorld, note, settled, target, throwingPool, type Db, type Sizes, type World } from "./zz-lab-kit.js";

const run = randomUUID().slice(0, 8);
const SMALL: Sizes = { pieces: 1, revisions: 1, sheets: 1, logged: 2, tasks: 1 };
const text = (): string => `LABNOTE${randomUUID().slice(0, 8)}`;

describe.skipIf(target === undefined)("a rehearsal that cannot count one copy", () => {
  let admin: Pool;
  let db: Db;
  let world: World;
  beforeAll(async () => {
    admin = makePool(`lab_admin_${run}`, undefined, 4);
    db = dbOf(admin);
    world = await makeWorld(db);
  });
  afterAll(async () => { await admin?.end(); });

  it("names the copy and its layouts, and leaves no row in the audit log", async () => {
    await removeLapsedDietaryNotes(db as never, { now: new Date() });
    const two = [await makeLapsed(db, admin, world, SMALL, text()), await makeLapsed(db, admin, world, SMALL, text())];
    const pool = throwingPool(`lab_dry_${run}`, (sql) => /^select/u.test(sql) && sql.includes('"configurations"."id" in ('), "refused");
    const outcome = await settled(removeLapsedDietaryNotes(dbOf(pool) as never, { now: new Date(), dryRun: true })).finally(async () => { await pool.end(); });
    const after = [];
    for (const one of two) after.push({ allergyNote: await allergyNoteIn(admin, one), audit: await auditsOf(admin, one.id) });
    note("dry-run-failure", { outcome, after });
    expect(outcome).toMatchObject({ ok: true, value: { dryRun: true, sheets: 2, allergyFailures: [{ copy: "layouts", layouts: 2, failedStates: ["unknown", "unknown"] }] } });
    expect(after).toEqual(two.map(() => ({ allergyNote: { layout: 1, sheets: 1, logged: 1 }, audit: [] })));
  }, 60_000);
});
