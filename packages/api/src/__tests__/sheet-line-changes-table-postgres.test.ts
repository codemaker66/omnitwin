import { randomUUID } from "node:crypto";
import { drizzle } from "drizzle-orm/node-postgres";
import { getTableConfig } from "drizzle-orm/pg-core";
import { Pool, type QueryResult } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as schema from "../db/schema.js";
import { sqlStateOf } from "../utils/sql-state.js";

// ---------------------------------------------------------------------------
// The table of the venue's changes of a sheet's lines as its migration ships
// it (T-1159), on migrated PostgreSQL and with no route or service in the way:
// what it holds by itself, whichever code writes. A change follows the one
// before it, is never edited or removed, and goes only with what it belongs
// to.
//
// Opt-in only, on the disposable platform database; never reads DATABASE_URL
// or .env.
// ---------------------------------------------------------------------------

process.env["NODE_ENV"] = "test";
const target = process.env["VENVIEWER_PLATFORM_TEST_DATABASE_URL"];
if (target !== undefined) {
  const url = new URL(target);
  if (url.protocol !== "postgresql:" || url.hostname !== "127.0.0.1"
    || url.pathname !== "/venviewer_platform_test" || url.search || url.hash) {
    throw new Error("These tests require the disposable platform database");
  }
}

type Row = Readonly<Record<string, unknown>>;
const [CHECK, UNIQUE, RESTRICT, FOREIGN] = ["23514", "23505", "23001", "23503"];
const LINE = "furniture|Centre|Round table|0";

describe.skipIf(target === undefined)("the table of the venue's changes of a sheet's lines, on migrated PostgreSQL", () => {
  let pool: Pool;
  let f: Awaited<ReturnType<typeof fixture>>;

  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit target required");
    pool = new Pool({ connectionString: target, max: 3, application_name: `line_table_${randomUUID()}` });
    expect((await pool.query<{ database: string }>("SELECT current_database() AS database")).rows[0]?.database).toBe("venviewer_platform_test");
  }, 60_000);
  afterAll(async () => { await pool?.end(); });
  beforeEach(async () => { f = await fixture(); });

  /** A venue with a layout, an approved version of its sheet, one that is not approved, and an event. */
  async function fixture() {
    const db = drizzle(pool, { schema });
    const [venueId, roomId, userId, configId, eventId, approvedId, draftId] = Array.from({ length: 7 }, () => randomUUID()) as [string, string, string, string, string, string, string];
    await db.insert(schema.venues).values({ id: venueId, name: "Synthetic lines venue", slug: venueId, address: "Test only" });
    await db.insert(schema.users).values({ id: userId, venueId, name: "Synthetic person", email: `${userId}@venue.test`, role: "admin" });
    await db.insert(schema.spaces).values({ id: roomId, venueId, name: "Room", slug: roomId, widthM: "10", lengthM: "10", heightM: "3", floorPlanOutline: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }] });
    await db.insert(schema.configurations).values({ id: configId, venueId, spaceId: roomId, userId, name: "Synthetic layout", slug: configId, layoutStyle: "custom" });
    await db.insert(schema.events).values({ id: eventId, venueId, createdBy: userId, name: "Synthetic dinner" });
    const version = { configurationId: configId, payload: {}, coordinateSpace: "real_m_v1" as const, createdBy: userId };
    await db.insert(schema.configurationSheetSnapshots).values([
      { ...version, id: approvedId, version: 1, sourceHash: "1".repeat(64), approvedAt: new Date(), approvedBy: userId },
      { ...version, id: draftId, version: 2, sourceHash: "2".repeat(64) },
    ]);
    return { venueId, userId, configId, eventId, approvedId, draftId };
  }

  const change = (values: Row = {}): Row => ({
    venue_id: f.venueId, configuration_id: f.configId, snapshot_id: f.approvedId, event_id: f.eventId, number: 1, row_key: LINE,
    was_quantity: 12, now_quantity: 13, note_changed: false, note: null, note_from: 0, why: null, changed_by: f.userId, press_key: randomUUID(), feed_change_id: randomUUID(), ...values,
  });
  const write = (row: Row): Promise<QueryResult> => {
    const names = Object.keys(row);
    return pool.query(`INSERT INTO sheet_line_changes (${names.join(", ")}) VALUES (${names.map((_name, index) => `$${String(index + 1)}`).join(", ")})`, Object.values(row));
  };
  const update = (set: string, number = 1): Promise<QueryResult> => pool.query(`UPDATE sheet_line_changes SET ${set} WHERE configuration_id = $1 AND number = $2`, [f.configId, number]);
  /** The state and the constraint PostgreSQL refused with; null when it did not. */
  async function refusal(work: Promise<QueryResult>): Promise<{ readonly state: string | null; readonly by: string | null } | null> {
    try {
      await work;
      return null;
    } catch (error) {
      const by = error instanceof Error && "constraint" in error && typeof error.constraint === "string" ? error.constraint : null;
      return { state: sqlStateOf(error) ?? null, by };
    }
  }
  const held = async (): Promise<readonly Row[]> => (await pool.query<Row>("SELECT number, was_quantity AS was, now_quantity AS now, note, why, words_removed_at IS NOT NULL AS removed, looked_by FROM sheet_line_changes WHERE configuration_id = $1 ORDER BY number", [f.configId])).rows;

  it("has the columns the code reads, with their types and which of them can be empty", async () => {
    const { rows } = await pool.query<{ name: string; type: string; empty: boolean }>(
      `SELECT attname AS name, format_type(atttypid, atttypmod) AS type, NOT attnotnull AS empty
       FROM pg_attribute WHERE attrelid = 'sheet_line_changes'::regclass AND attnum > 0 AND NOT attisdropped ORDER BY attname`);
    const typed = (type: string): string => type.replace(/^varchar\((\d+)\)$/u, "character varying($1)");
    expect(rows).toEqual(getTableConfig(schema.sheetLineChanges).columns
      .map((column) => ({ name: column.name, type: typed(column.getSQLType()), empty: !column.notNull }))
      .sort((a, b) => (a.name < b.name ? -1 : 1)));
  });

  it("keeps changes that follow on, each from what the line said last, counted for each event by itself", async () => {
    expect(await refusal(write(change()))).toBeNull();
    expect(await refusal(write(change({ number: 2, was_quantity: 13, now_quantity: 0, note_changed: true, note: "", note_from: 2, why: "One less" })))).toBeNull();
    // Another line starts from its own number, and the numbering goes on.
    expect(await refusal(write(change({ number: 3, row_key: "furniture|Centre|Lectern|0", was_quantity: 1, now_quantity: 2 })))).toBeNull();
    const second = randomUUID();
    await pool.query("INSERT INTO events (id, venue_id, created_by, name) VALUES ($1, $2, $3, 'Synthetic lunch')", [second, f.venueId, f.userId]);
    expect(await refusal(write(change({ event_id: second })))).toBeNull();
    expect((await held()).map((row) => [row["number"], row["was"], row["now"]])).toEqual(expect.arrayContaining([[1, 12, 13], [2, 13, 0], [3, 1, 2]]));
  });

  it.each<[what: string, values: Row, by: string]>([
    ["that changes nothing", { now_quantity: 12 }, "something"],
    ["to fewer than none", { now_quantity: -1 }, "now"],
    ["to more than a sheet takes", { now_quantity: 10_000 }, "now"],
    ["from fewer than none", { was_quantity: -1 }, "was"],
    ["of no line", { row_key: "" }, "row"],
    ["of a note without its words", { note_changed: true, note_from: 1 }, "note"],
    ["with a note that it says it did not change", { note: "By the door" }, "note"],
    ["with a note over its length", { note_changed: true, note: "n".repeat(4001), note_from: 1 }, "note_length"],
    ["with a note from a change that is still to come", { note_changed: true, note: "By the door", note_from: 2 }, "note_from"],
    ["with a reason of nothing but space", { why: " \n " }, "why"],
    ["with a reason over its length", { why: "w".repeat(301) }, "why"],
    ["that somebody looked at, and nobody is named", { looked_at: new Date() }, "looked"],
    ["that skips a number", { number: 2 }, "next"],
    ["that begins at nothing", { number: 0, note_from: 0 }, "(?:number|next)"],
  ])("refuses a change %s", async (_what, values, by) => {
    const refused = await refusal(write(change(values)));
    expect(refused?.state).toBe(CHECK);
    expect(refused?.by).toMatch(new RegExp(`^sheet_line_changes_${by}_check$`, "u"));
  });

  it("refuses one that does not start from what the line said last, and a number that is taken", async () => {
    await write(change());
    expect(await refusal(write(change({ number: 2, was_quantity: 12, now_quantity: 14 })))).toEqual({ state: CHECK, by: "sheet_line_changes_last_check" });
    expect(await refusal(write(change({ was_quantity: 13, now_quantity: 14 })))).toMatchObject({ state: CHECK, by: "sheet_line_changes_next_check" });
  });

  it("takes one press once in a venue, whichever line it is for", async () => {
    const pressed = randomUUID();
    await write(change({ press_key: pressed }));
    expect(await refusal(write(change({ number: 2, row_key: "furniture|Centre|Lectern|0", was_quantity: 1, now_quantity: 2, press_key: pressed })))).toEqual({ state: UNIQUE, by: "sheet_line_changes_press_unique" });
  });

  it("refuses a sheet that is not approved, another layout's, and another venue's event or layout", async () => {
    const other = await fixture();
    const sheet = { state: CHECK, by: "sheet_line_changes_sheet_check" };
    expect(await refusal(write(change({ snapshot_id: f.draftId })))).toEqual(sheet);
    expect(await refusal(write(change({ snapshot_id: other.approvedId })))).toEqual(sheet);
    expect(await refusal(write(change({ venue_id: other.venueId, event_id: other.eventId })))).toEqual(sheet);
    expect(await refusal(write(change({ event_id: other.eventId })))).toEqual({ state: FOREIGN, by: "sheet_line_changes_event_venue_fk" });
  });

  it("never edits a change, and lets two things alone be written on it later", async () => {
    await write(change({ note_changed: true, note: "Jane Smith at table 4", note_from: 1, why: "Asked for by Jane Smith" }));
    for (const edit of ["now_quantity = 14", "changed_at = now()", `changed_by = '${randomUUID()}'`, "note = 'Something else'", "number = 5", "note_from = 0", "why = NULL", "row_key = 'another'",
      // Words that go with something else changing, and a look without a name.
      "note = NULL, words_removed_at = now(), now_quantity = 14", "words_removed_at = now(), feed_change_id = gen_random_uuid()"]) {
      expect(await refusal(update(edit)), edit).toMatchObject({ state: RESTRICT });
    }
    expect(await refusal(update("looked_at = now()"))).toMatchObject({ state: CHECK, by: "sheet_line_changes_looked_check" });
    // An update that changes nothing is none.
    expect(await refusal(update("note = note"))).toBeNull();

    // A name out of the note, then the words themselves; the change stands as it was made.
    expect(await refusal(update("note = 'Erased at table 4', why = NULL, words_removed_at = now()"))).toBeNull();
    expect(await refusal(update("note = NULL, words_removed_at = now()"))).toBeNull();
    // What was taken out is not put back.
    expect(await refusal(update("note = 'Jane Smith at table 4', words_removed_at = now()"))).toMatchObject({ state: RESTRICT });
    expect(await refusal(update("why = 'Asked for', words_removed_at = now()"))).toMatchObject({ state: RESTRICT });

    // Somebody looked at it: once.
    expect(await refusal(update(`looked_at = now(), looked_by = '${f.userId}'`))).toBeNull();
    expect(await refusal(update(`looked_at = now(), looked_by = '${randomUUID()}'`))).toMatchObject({ state: RESTRICT });
    expect(await held()).toEqual([{ number: 1, was: 12, now: 13, note: null, why: null, removed: true, looked_by: f.userId }]);
  });

  it("removes no change, and lets it go only with its event, its version or its layout", async () => {
    await write(change());
    expect(await refusal(pool.query("DELETE FROM sheet_line_changes WHERE configuration_id = $1", [f.configId]))).toMatchObject({ state: RESTRICT });
    // In a transaction that is given up, so that a refusal that failed would not empty the table for its neighbours.
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      expect(await refusal(client.query("TRUNCATE sheet_line_changes"))).toMatchObject({ state: RESTRICT });
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
    expect(await held()).toHaveLength(1);

    for (const [table, id] of [["events", "eventId"], ["configuration_sheet_snapshots", "approvedId"], ["configurations", "configId"]] as const) {
      f = await fixture();
      await write(change());
      if (table === "configurations") await pool.query("DELETE FROM configuration_sheet_snapshots WHERE id = $1", [f.draftId]);
      expect(await refusal(pool.query(`DELETE FROM ${table} WHERE id = $1`, [f[id]])), table).toBeNull();
      expect(await held(), table).toEqual([]);
    }
  });
});
