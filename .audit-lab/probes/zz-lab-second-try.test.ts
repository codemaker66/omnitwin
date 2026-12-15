// When an allergy statement for every due layout fails, it runs again one layout at a time. What that second try
// leaves, counts and says: after a deadlock, after a lost session, with one of a layout's sheets held, with a
// layout's event moved to a later date in between, and what is done by the time the piece notes are reached.
import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createDbConnection } from "../db/client.js";
import * as schema from "../db/schema.js";
import { removeLapsedDietaryNotes } from "../services/dietary-retention.js";
import { removeLapsedDietaryNotes as removeAsBefore } from "../services/zz-lab-dietary-before.js";
import { removeLapsedDietaryNotes as removeAsReviewed } from "../services/zz-lab-dietary-reviewed.js";
import {
  allergyMetadata, allergyNoteIn, auditsOf, dbOf, DEADLOCK, DEFAULT_OPTIONS, heldBy, listeningPool, LOCK_NOT_AVAILABLE, makeLapsed, makePool, makeWorld,
  NO_ALLERGY_NOTE, note, NOTHING_HELD, settled, target, waiting, withGate, type Db, type Heard, type Sizes, type World,
} from "./zz-lab-kit.js";

const NOTES = "second-try";
const run = randomUUID().slice(0, 8);
const SMALL: Sizes = { pieces: 1, revisions: 1, sheets: 1, logged: 2, tasks: 1 };
const text = (): string => `LABNOTE${randomUUID().slice(0, 8)}`;
const name = (): string => `lab_second_${randomUUID().slice(0, 8)}`;

describe.skipIf(target === undefined)("the second try, one layout at a time", () => {
  let admin: Pool;
  let db: Db;
  let world: World;

  beforeAll(async () => {
    admin = makePool(`lab_admin_${run}`, undefined, 8);
    db = dbOf(admin);
    world = await makeWorld(db);
  });
  afterAll(async () => { await admin?.end(); });
  // Whatever an earlier step left due goes first, so each case meets only its own layouts.
  beforeEach(async () => { await removeLapsedDietaryNotes(db as never, { now: new Date() }); });

  const due = (): ReturnType<typeof makeLapsed> => makeLapsed(db, admin, world, SMALL, text());

  /** Two due layouts that come in the same order by id and as stored, so a statement goes through the earlier one
   *  first whichever way PostgreSQL reads the rows. */
  async function pairInOrder(): Promise<{ earlier: Awaited<ReturnType<typeof due>>; later: Awaited<ReturnType<typeof due>> }> {
    for (;;) {
      const earlier = await due();
      const later = await due();
      if (earlier.id < later.id) return { earlier, later };
      await removeLapsedDietaryNotes(db as never, { now: new Date() });
    }
  }

  it("finishes both layouts, counts each once and says no failure when PostgreSQL ended the whole statement in a deadlock", async () => {
    const seen: { arrangement: string; ended: boolean; outcome: unknown; left: unknown }[] = [];
    for (const holdsTheLater of [true, false]) {
      const { earlier, later } = await pairInOrder();
      const [holds, wants] = holdsTheLater ? [later, earlier] : [earlier, later];
      const app = name();
      const heard: Heard[] = [];
      // The removal's sessions look for a deadlock after a second and a half, the other writer's after a minute, so
      // PostgreSQL ends the removal's statement and not the writer's.
      const pool = listeningPool(app, heard, `${DEFAULT_OPTIONS} -c deadlock_timeout=1500ms`, 2);
      const writer = await admin.connect();
      try {
        await writer.query("begin");
        await writer.query("set local deadlock_timeout = '60s'");
        await writer.query("select id from configurations where id = $1 for update", [holds.id]);
        const running = settled(removeLapsedDietaryNotes(dbOf(pool) as never, { now: new Date(), lockTimeoutMs: 20_000 }));
        await waiting(admin, app, 1, /update "configurations"/u);
        await writer.query("select id from configurations where id = $1 for update", [wants.id]);
        await writer.query("commit");
        const outcome = await running;
        seen.push({ arrangement: holdsTheLater ? "the writer holds the later layout" : "the writer holds the earlier layout",
          ended: heard.some((one) => one.code === DEADLOCK && one.text.startsWith('update "configurations"')), outcome,
          left: [await allergyNoteIn(admin, earlier), await allergyNoteIn(admin, later)] });
      } finally {
        await writer.query("rollback").catch(() => undefined);
        writer.release();
        await pool.end();
      }
    }
    note(NOTES, { case: "a deadlock ends the whole statement", seen });
    // A writer that holds the later layout and wants the earlier one closes the circle; the other way round it does not.
    expect(seen.filter((one) => one.ended)).toHaveLength(1);
    for (const one of seen) {
      expect(one.outcome, one.arrangement).toMatchObject({ ok: true, value: { layouts: 2, sheets: 2, actionLog: 2, allergyFailures: [], pieceNotes: { failed: 0 } } });
      expect(one.left, one.arrangement).toEqual([NO_ALLERGY_NOTE, NO_ALLERGY_NOTE]);
    }
  }, 120_000);

  it("finishes in sessions of its own, and leaves none open, when the server ended the whole statement's session", async () => {
    const one = await due();
    const two = await due();
    const once = `zz_lab_once_${randomUUID().replaceAll("-", "_")}`;
    await admin.query(`create sequence ${once}`);
    // Only the first rewrite of that layout meets it: a sequence keeps its count when a session is ended.
    await admin.query(`create function ${once}_end() returns trigger language plpgsql as $$
      begin
        if nextval('${once}') = 1 then perform pg_terminate_backend(pg_backend_pid()); perform pg_sleep(2); end if;
        return new;
      end $$`);
    await admin.query(`create trigger ${once} before update on configurations for each row when (old.id = '${two.id}') execute function ${once}_end()`);
    const connection = createDbConnection(String(target));
    let outcome;
    try {
      outcome = await settled(removeLapsedDietaryNotes(connection.db, { now: new Date() }));
    } finally {
      await admin.query(`drop trigger if exists ${once} on configurations`);
      await admin.query(`drop function if exists ${once}_end()`);
      await admin.query(`drop sequence if exists ${once}`);
    }
    const open = (await admin.query<{ n: number }>("select count(*)::int as n from pg_stat_activity where datname = current_database() and state like 'idle in transaction%' and application_name not like 'lab_admin_%'")).rows[0]?.n;
    const left = [await allergyNoteIn(admin, one), await allergyNoteIn(admin, two)];
    await connection.close();
    note(NOTES, { case: "the server ends the session of the whole statement", outcome, left, sessionsLeftInATransaction: open });
    expect(outcome).toMatchObject({ ok: true, value: { layouts: 2, sheets: 2, actionLog: 2, allergyFailures: [], pieceNotes: { failed: 0 } } });
    expect(left).toEqual([NO_ALLERGY_NOTE, NO_ALLERGY_NOTE]);
    expect(open).toBe(0);
  }, 60_000);

  it("keeps all of one layout's sheets when one of them is held, says one layout, and clears them the next night", async () => {
    const held = await due();
    const beside = await due();
    for (const version of [4, 5]) {
      await db.insert(schema.configurationSheetSnapshots).values({ configurationId: held.id, version, sourceHash: "d".repeat(64),
        payload: allergyMetadata(`${held.text} allergy`) });
    }
    const middle = (await admin.query<{ id: string }>("select id from configuration_sheet_snapshots where configuration_id = $1 and version = 4", [held.id])).rows[0]?.id;
    const outcome = await withGate(admin, "select id from configuration_sheet_snapshots where id = $1 for no key update", [middle],
      async () => settled(removeLapsedDietaryNotes(db as never, { now: new Date(), lockTimeoutMs: 300 })));
    const thatNight = { held: await allergyNoteIn(admin, held), beside: await allergyNoteIn(admin, beside), audit: await auditsOf(admin, held.id) };
    const next = await settled(removeLapsedDietaryNotes(db as never, { now: new Date() }));
    note(NOTES, { case: "one of a layout's three sheets held", outcome, thatNight, next });
    expect(outcome).toMatchObject({ ok: true, value: { layouts: 2, sheets: 1, allergyFailures: [{ copy: "sheets", layouts: 1, failedStates: [LOCK_NOT_AVAILABLE] }], pieceNotes: { failed: 0 } } });
    expect(thatNight.held).toEqual({ layout: 0, sheets: 3, logged: 0 });
    expect(thatNight.beside).toEqual(NO_ALLERGY_NOTE);
    expect(thatNight.audit.filter((row) => row.action === "retention.allergy_note_failed").map((row) => row.metadata)).toEqual([{ copy: "sheets", sqlState: LOCK_NOT_AVAILABLE }]);
    expect(next).toMatchObject({ ok: true, value: { layouts: 0, sheets: 3, allergyFailures: [] } });
    expect(await allergyNoteIn(admin, held)).toEqual(NO_ALLERGY_NOTE);
  }, 60_000);

  it("treats a layout whose event moved to a later date while the first try waited as the code before the change does", async () => {
    const seen: Record<string, unknown> = {};
    for (const [which, remove] of [["before", removeAsBefore], ["reviewed", removeAsReviewed], ["this", removeLapsedDietaryNotes]] as const) {
      await removeLapsedDietaryNotes(db as never, { now: new Date() });
      const held = await due();
      const moved = await due();
      const app = name();
      const pool = makePool(app, DEFAULT_OPTIONS, 2);
      try {
        const outcome = await withGate(admin, "select id from configurations where id = $1 for no key update", [held.id], async (letGo) => {
          const running = settled((remove as typeof removeLapsedDietaryNotes)(dbOf(pool) as never, { now: new Date(), lockTimeoutMs: 1000 }));
          await waiting(admin, app, 1, /update "configurations"/u);
          await admin.query(`update events set starts_at = now() + interval '200 days', ends_at = now() + interval '200 days 6 hours'
            where id in (select event_id from event_configuration_links where configuration_id = $1)`, [moved.id]);
          // The code before has no limit of its own on the wait: its statement goes on once the row is let go.
          if (which === "before") await letGo();
          return await running;
        });
        seen[which] = { ok: outcome.ok, ms: outcome.ms, moved: await allergyNoteIn(admin, moved), held: await allergyNoteIn(admin, held) };
      } finally {
        await pool.end();
      }
    }
    note(NOTES, { case: "a layout's event moved to next year while the first try waited", seen });
    expect((seen["this"] as { moved: unknown }).moved).toEqual((seen["before"] as { moved: unknown }).moved);
  }, 60_000);

  it("has the guests' note off every layout nobody holds before the first piece note is waited for", async () => {
    const held = await due();
    const beside = await due();
    const app = name();
    const pool = makePool(app, DEFAULT_OPTIONS, 2);
    try {
      const seen = await withGate(admin, "select id from configurations where id = $1 for no key update", [held.id], async () =>
        withGate(admin, "select id from action_log where id = $1 for update", [beside.made.logIds[0]], async (letGo) => {
          const running = settled(removeLapsedDietaryNotes(dbOf(pool) as never, { now: new Date(), lockTimeoutMs: 3000 }));
          await waiting(admin, app, 1, /from "action_log"/u);
          const atTheWait = { held: await allergyNoteIn(admin, held), beside: await allergyNoteIn(admin, beside), besidePieces: await heldBy(admin, beside.id, `${beside.text} piece`) };
          await letGo();
          return { atTheWait, outcome: await running };
        }));
      const after = { beside: await heldBy(admin, beside.id, `${beside.text} piece`), held: await heldBy(admin, held.id, `${held.text} piece`) };
      note(NOTES, { case: "what is gone when the piece notes are first waited for, after a first try that failed", ...seen, after });
      expect(seen.atTheWait.beside).toEqual(NO_ALLERGY_NOTE);
      expect(seen.atTheWait.held).toEqual({ layout: 1, sheets: 0, logged: 0 });
      expect(seen.atTheWait.besidePieces.logged).toBe(2);
      expect(seen.outcome).toMatchObject({ ok: true, value: { allergyFailures: [{ copy: "layouts", layouts: 1, failedStates: [LOCK_NOT_AVAILABLE] }], pieceNotes: { failed: 0 } } });
      expect(after).toEqual({ beside: NOTHING_HELD, held: NOTHING_HELD });
    } finally {
      await pool.end();
    }
  }, 60_000);
});
