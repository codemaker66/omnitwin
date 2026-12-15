// One cause that stops the allergy statement of every due layout, whatever the layout holds. Four layouts are due and
// one of them holds a guests' allergy note. How many does the night say kept one, and which does the audit log name?
import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { allergyFailureSentences, removeLapsedDietaryNotes } from "../services/dietary-retention.js";
import {
  allergyNoteIn, auditsOf, dbOf, makeLapsed, makePiecesDue, makePool, makeWorld, NO_ALLERGY_NOTE, note, settled, target, withGate,
  type Db, type Sizes, type World,
} from "./zz-lab-kit.js";

const NOTES = "one-cause";
const run = randomUUID().slice(0, 8);
const SMALL: Sizes = { pieces: 1, revisions: 1, sheets: 1, logged: 2, tasks: 1 };
const text = (): string => `LABNOTE${randomUUID().slice(0, 8)}`;

describe.skipIf(target === undefined)("one cause that stops every layout's allergy statement", () => {
  let admin: Pool;
  let db: Db;
  let world: World;

  beforeAll(async () => {
    admin = makePool(`lab_admin_${run}`, undefined, 6);
    db = dbOf(admin);
    world = await makeWorld(db);
  });
  afterAll(async () => { await admin?.end(); });
  beforeEach(async () => { await removeLapsedDietaryNotes(db as never, { now: new Date() }); });

  it.each([
    ["an index being built on the layouts", "lock table configurations in share mode", ["layouts"]],
    ["a writer that holds the lock every write of a layout or a sheet shares", "select pg_advisory_xact_lock(hashtextextended('foundry-kill:0:global', 0))", ["layouts", "sheets"]],
  ] as const)("says only the layout that held the note, with %s all night", async (cause, statement, copies) => {
    const both = await makeLapsed(db, admin, world, SMALL, text());
    const piecesOnly = [await makePiecesDue(db, admin, world, SMALL, text()), await makePiecesDue(db, admin, world, SMALL, text()),
      await makePiecesDue(db, admin, world, SMALL, text())];
    const outcome = await withGate(admin, statement, [], async () => settled(removeLapsedDietaryNotes(db as never, { now: new Date(), lockTimeoutMs: 200 })));
    const failures = outcome.ok ? outcome.value.allergyFailures : [];
    const named = async (id: string): Promise<unknown[]> => (await auditsOf(admin, id)).filter((row) => row.action === "retention.allergy_note_failed").map((row) => row.metadata);
    const seen = { outcome, said: outcome.ok ? allergyFailureSentences(outcome.value) : [], theOneThatHeldIt: await allergyNoteIn(admin, both),
      auditOfTheOne: await named(both.id), auditOfTheOthers: [await named(piecesOnly[0]?.id ?? ""), await named(piecesOnly[1]?.id ?? ""), await named(piecesOnly[2]?.id ?? "")] };
    const next = await settled(removeLapsedDietaryNotes(db as never, { now: new Date() }));
    note(NOTES, { cause, ...seen, next });
    expect(failures.map((one) => one.copy)).toEqual([...copies]);
    expect(seen.auditOfTheOne).toHaveLength(copies.length);
    // Three of the four never held a guests' allergy note.
    expect(failures.map((one) => one.layouts)).toEqual(copies.map(() => 1));
    expect(seen.auditOfTheOthers).toEqual([[], [], []]);
    expect(next).toMatchObject({ ok: true, value: { allergyFailures: [], pieceNotes: { failed: 0 } } });
    expect(await allergyNoteIn(admin, both)).toEqual(NO_ALLERGY_NOTE);
  }, 60_000);
});
