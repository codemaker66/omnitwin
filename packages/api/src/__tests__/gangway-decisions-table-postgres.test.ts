import { randomUUID } from "node:crypto";
import { drizzle } from "drizzle-orm/node-postgres";
import { getTableConfig } from "drizzle-orm/pg-core";
import { Pool, type QueryResult } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as schema from "../db/schema.js";
import { sqlStateOf } from "../utils/sql-state.js";

// ---------------------------------------------------------------------------
// The table of the venue's decisions on tight gangways as its migration ships
// it (T-1164), on migrated PostgreSQL and with no route or service in the way:
// what it holds by itself, whichever code writes. A decision is made on a
// version that is not approved yet, is never edited or removed, and goes only
// with its layout.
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
const [CHECK, UNIQUE, RESTRICT] = ["23514", "23505", "23001"];
const PLACE = "gangway:zMin:table-4+wall:zMin";

describe.skipIf(target === undefined)("the table of the venue's decisions on tight gangways, on migrated PostgreSQL", () => {
  let pool: Pool;
  let f: Awaited<ReturnType<typeof fixture>>;

  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit target required");
    pool = new Pool({ connectionString: target, max: 3, application_name: `gangway_table_${randomUUID()}` });
    expect((await pool.query<{ database: string }>("SELECT current_database() AS database")).rows[0]?.database).toBe("venviewer_platform_test");
  }, 60_000);
  afterAll(async () => { await pool?.end(); });
  beforeEach(async () => { f = await fixture(); });

  /** A venue with a layout, a version of it that was approved, and a newer one that waits. */
  async function fixture() {
    const db = drizzle(pool, { schema });
    const [venueId, roomId, userId, configId, approvedId, waitingId] = Array.from({ length: 6 }, () => randomUUID()) as [string, string, string, string, string, string];
    await db.insert(schema.venues).values({ id: venueId, name: "Synthetic gangways venue", slug: venueId, address: "Test only" });
    await db.insert(schema.users).values({ id: userId, venueId, name: "Synthetic person", email: `${userId}@venue.test`, role: "admin" });
    await db.insert(schema.spaces).values({ id: roomId, venueId, name: "Room", slug: roomId, widthM: "10", lengthM: "10", heightM: "3", floorPlanOutline: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }] });
    await db.insert(schema.configurations).values({ id: configId, venueId, spaceId: roomId, userId, name: "Synthetic layout", slug: configId, layoutStyle: "custom" });
    const version = { configurationId: configId, payload: {}, coordinateSpace: "real_m_v1" as const, createdBy: userId };
    await db.insert(schema.configurationSheetSnapshots).values([
      { ...version, id: approvedId, version: 1, sourceHash: "1".repeat(64), approvedAt: new Date(), approvedBy: userId },
      { ...version, id: waitingId, version: 2, sourceHash: "2".repeat(64) },
    ]);
    return { venueId, userId, configId, approvedId, waitingId };
  }

  const decision = (values: Row = {}): Row => ({
    venue_id: f.venueId, configuration_id: f.configId, snapshot_id: f.waitingId, version: 2, number: 1, place_id: PLACE,
    width_m: 0.66, centre_x: 0, centre_z: -5.2, decision: "approved", note: null, decided_by: f.userId, press_key: randomUUID(), ...values,
  });
  const write = (row: Row): Promise<QueryResult> => {
    const names = Object.keys(row);
    return pool.query(`INSERT INTO gangway_decisions (${names.join(", ")}) VALUES (${names.map((_name, index) => `$${String(index + 1)}`).join(", ")})`, Object.values(row));
  };
  const update = (set: string, number = 1): Promise<QueryResult> => pool.query(`UPDATE gangway_decisions SET ${set} WHERE configuration_id = $1 AND number = $2`, [f.configId, number]);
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
  const held = async (configId = f.configId): Promise<readonly Row[]> =>
    (await pool.query<Row>("SELECT number, decision, note, words_removed_at IS NOT NULL AS removed FROM gangway_decisions WHERE configuration_id = $1 ORDER BY number", [configId])).rows;

  it("has the columns the code reads, with their types and which of them can be empty", async () => {
    const { rows } = await pool.query<{ name: string; type: string; empty: boolean }>(
      `SELECT attname AS name, format_type(atttypid, atttypmod) AS type, NOT attnotnull AS empty
       FROM pg_attribute WHERE attrelid = 'gangway_decisions'::regclass AND attnum > 0 AND NOT attisdropped ORDER BY attname`);
    const typed = (type: string): string => type.replace(/^varchar\((\d+)\)$/u, "character varying($1)");
    expect(rows).toEqual(getTableConfig(schema.gangwayDecisions).columns
      .map((column) => ({ name: column.name, type: typed(column.getSQLType()), empty: !column.notNull }))
      .sort((a, b) => (a.name < b.name ? -1 : 1)));
  });

  it("keeps every decision in the order it was made, a change of mind as the next one, and one press for several places", async () => {
    const press = randomUUID();
    expect(await refusal(write(decision({ decision: "denied", note: "Too tight for the trolleys", press_key: press })))).toBeNull();
    expect(await refusal(write(decision({ number: 2, place_id: `${PLACE}+2`, decision: "denied", note: "Too tight for the trolleys", press_key: press })))).toBeNull();
    expect(await refusal(write(decision({ number: 3, width_m: 0 })))).toBeNull();
    expect((await held()).map((row) => row["decision"])).toEqual(["denied", "denied", "approved"]);
  });

  it.each<[what: string, values: Row, by: string]>([
    ["that is none of the three", { decision: "open" }, "decision"],
    ["that refuses without a word", { decision: "denied" }, "why"],
    ["that asks for a change without saying which", { decision: "adjustment-requested" }, "why"],
    ["with a note of nothing but space", { note: " \n " }, "note"],
    ["with a note over its length", { note: "n".repeat(501) }, "note"],
    ["on no place", { place_id: "" }, "place"],
    ["on a width below nothing", { width_m: -0.1 }, "width"],
    ["that begins at nothing", { number: 0 }, "number"],
  ])("refuses a decision %s", async (_what, values, by) => {
    expect(await refusal(write(decision(values)))).toEqual({ state: CHECK, by: `gangway_decisions_${by}_check` });
  });

  it("takes one press once for each place in a venue, and a number once in a layout", async () => {
    const press = randomUUID();
    await write(decision({ press_key: press }));
    expect(await refusal(write(decision({ number: 2, press_key: press })))).toEqual({ state: UNIQUE, by: "gangway_decisions_press_unique" });
    expect(await refusal(write(decision({ place_id: `${PLACE}+2` })))).toEqual({ state: UNIQUE, by: "gangway_decisions_number_unique" });
  });

  it("refuses a version that is approved, another layout's, a number that is not the version's, and another venue", async () => {
    const other = await fixture();
    const version = { state: CHECK, by: "gangway_decisions_version_check" };
    expect(await refusal(write(decision({ snapshot_id: f.approvedId, version: 1 })))).toEqual(version);
    expect(await refusal(write(decision({ snapshot_id: other.waitingId })))).toEqual(version);
    expect(await refusal(write(decision({ version: 1 })))).toEqual(version);
    expect(await refusal(write(decision({ venue_id: other.venueId })))).toEqual(version);
    expect(await held()).toEqual([]);
  });

  it("never edits a decision, and lets nothing but its words be taken out", async () => {
    await write(decision({ decision: "denied", note: "Jane Smith sits at table 4" }));
    for (const edit of ["decision = 'approved'", "decided_at = now()", `decided_by = '${randomUUID()}'`, "note = 'Something else'", "note = NULL", "width_m = 1.2", "number = 5", "place_id = 'another'", "version = 1",
      // Words that go with something else changing.
      "note = NULL, words_removed_at = now(), decision = 'approved'", "words_removed_at = now(), centre_x = 3"]) {
      expect(await refusal(update(edit)), edit).toMatchObject({ state: RESTRICT });
    }
    // An update that changes nothing is none.
    expect(await refusal(update("note = note"))).toBeNull();
    // A name out of the note, then the note itself; the decision stands as it was made.
    expect(await refusal(update("note = 'Erased sits at table 4', words_removed_at = now()"))).toBeNull();
    expect(await refusal(update("note = NULL, words_removed_at = now()"))).toBeNull();
    // What was taken out is not put back.
    expect(await refusal(update("note = 'Jane Smith sits at table 4', words_removed_at = now()"))).toMatchObject({ state: RESTRICT });
    expect(await refusal(update("words_removed_at = NULL"))).toMatchObject({ state: expect.stringMatching(/^(?:23001|23514)$/u) as string });
    expect(await held()).toEqual([{ number: 1, decision: "denied", note: null, removed: true }]);
  });

  it("removes no decision, keeps one when the version it was made on is tidied away, and lets it go only with its layout", async () => {
    await write(decision());
    expect(await refusal(pool.query("DELETE FROM gangway_decisions WHERE configuration_id = $1", [f.configId]))).toMatchObject({ state: RESTRICT });
    // In a transaction that is given up, so that a refusal that failed would not empty the table for its neighbours.
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      expect(await refusal(client.query("TRUNCATE gangway_decisions"))).toMatchObject({ state: RESTRICT });
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
    expect(await refusal(pool.query("DELETE FROM configuration_sheet_snapshots WHERE id = $1", [f.waitingId]))).toBeNull();
    expect(await held()).toHaveLength(1);
    expect(await refusal(pool.query("DELETE FROM configurations WHERE id = $1", [f.configId]))).toBeNull();
    expect(await held()).toEqual([]);
  });
});
