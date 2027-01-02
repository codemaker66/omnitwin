import { randomUUID } from "node:crypto";
import { getTableConfig, type PgTable } from "drizzle-orm/pg-core";
import { Pool, type QueryResult } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eventNumbersTold, venueNumbersTold } from "../db/schema.js";
import { sqlStateOf } from "../utils/sql-state.js";

// ---------------------------------------------------------------------------
// The two tables of who knows an event's guest numbers as their migration ships
// them (T-1160), on a migrated PostgreSQL and with no route or service in the
// way: what they hold by themselves, whichever code writes. What was said is
// never changed or removed, and is taken back once, by a row of its own.
// ---------------------------------------------------------------------------

const target = process.env["VENVIEWER_PLATFORM_TEST_DATABASE_URL"];
if (target !== undefined) {
  const url = new URL(target);
  if (url.protocol !== "postgresql:" || url.hostname !== "127.0.0.1" || url.port !== "55477"
    || url.pathname !== "/venviewer_platform_test" || url.search || url.hash) {
    throw new Error("The suite of the tables of who knows the numbers requires the explicitly owned disposable platform database");
  }
}

type Row = Readonly<Record<string, unknown>>;
const CHECK = "23514", KEY = "23503", TWICE = "23505", EMPTY = "23502", GUARD = "23001";

describe.skipIf(target === undefined)("the tables of who knows an event's numbers, on migrated PostgreSQL", () => {
  let pool: Pool;
  let venueId: string;
  let eventId: string;

  beforeAll(() => { pool = new Pool({ connectionString: target, application_name: `numbers-seen-table-${randomUUID()}`, max: 2 }); });
  afterAll(async () => { await pool?.end(); });

  const anEvent = async (at = venueId): Promise<string> => {
    const id = randomUUID();
    await pool.query("INSERT INTO events (id, venue_id, name, guest_count) VALUES ($1, $2, 'Test dinner', 120)", [id, at]);
    return id;
  };
  const aVenue = async (): Promise<string> => {
    const id = randomUUID();
    await pool.query("INSERT INTO venues (id, name, slug, address) VALUES ($1, 'Test venue', $2, 'Test only')", [id, id]);
    return id;
  };
  beforeEach(async () => { venueId = await aVenue(); eventId = await anEvent(); });

  const insert = (table: string, row: Row): Promise<QueryResult> => {
    const names = Object.keys(row);
    return pool.query(`INSERT INTO ${table} (${names.join(", ")}) VALUES (${names.map((_name, index) => `$${String(index + 1)}`).join(", ")})`, Object.values(row));
  };
  const list = (departments: unknown, over: Row = {}): Promise<QueryResult> =>
    insert("venue_numbers_told", { venue_id: venueId, departments: JSON.stringify(departments), revision: 1, changed_by: randomUUID(), ...over });
  const told = (over: Row = {}): Row => ({
    id: randomUUID(), venue_id: venueId, event_id: eventId, department: "Kitchen", kind: "told", headcount_expected: 120, said_by_kind: "staff", said_by: randomUUID(), ...over,
  });
  const back = (row: Row, over: Row = {}): Row => ({
    id: randomUUID(), venue_id: row["venue_id"], event_id: row["event_id"], department: row["department"], kind: "taken_back",
    takes_back_id: row["id"], takes_back_kind: "told", said_by_kind: "staff", said_by: randomUUID(), ...over,
  });
  const say = (row: Row): Promise<QueryResult> => insert("event_numbers_told", row);

  /** The state PostgreSQL refused with and the constraint that did; null when it did not. */
  async function refusal(work: Promise<QueryResult>): Promise<string | null> {
    try {
      await work;
      return null;
    } catch (error) {
      const by = error instanceof Error && "constraint" in error && typeof error.constraint === "string" ? ` ${error.constraint}` : "";
      return `${sqlStateOf(error) ?? "no state"}${by}`;
    }
  }

  it.each<[name: string, table: PgTable]>([["venue_numbers_told", venueNumbersTold], ["event_numbers_told", eventNumbersTold]])("has the columns the code reads in %s, with their types and which of them can be empty", async (name, table) => {
    const { rows } = await pool.query<{ name: string; type: string; empty: boolean }>(
      `SELECT attname AS name, format_type(atttypid, atttypmod) AS type, NOT attnotnull AS empty
       FROM pg_attribute WHERE attrelid = $1::regclass AND attnum > 0 AND NOT attisdropped ORDER BY attname`, [name]);
    const typed = (type: string): string => type.replace(/^varchar\((\d+)\)$/u, "character varying($1)");
    expect(rows).toEqual(getTableConfig(table).columns
      .map((column) => ({ name: column.name, type: typed(column.getSQLType()), empty: !column.notNull }))
      .sort((a, b) => (a.name < b.name ? -1 : 1)));
  });

  describe("a venue's list", () => {
    it.each<[what: string, departments: readonly string[]]>([
      ["one name", ["Kitchen"]],
      ["the longest name, a letter of the alphabet's edge in it", [`${"é".repeat(20)} ${"K".repeat(19)}`]],
      ["a name of one letter", ["K"]],
      ["twelve", Array.from({ length: 12 }, (_, at) => `Department ${String(at)}`)],
      ["none any more", []],
    ])("keeps %s", async (_what, departments) => {
      expect(await refusal(list(departments))).toBeNull();
      expect((await pool.query<{ departments: unknown }>("SELECT departments FROM venue_numbers_told WHERE venue_id = $1", [venueId])).rows).toEqual([{ departments }]);
    });

    it.each<[what: string, departments: unknown, by: string]>([
      ["thirteen", Array.from({ length: 13 }, (_, at) => `Department ${String(at)}`), "list"],
      ["words and no list", "Kitchen", "list"],
      ["an object", { Kitchen: true }, "list"],
      ["a blank name", ["Kitchen", ""], "names"],
      ["a name of nothing but space", ["  "], "names"],
      ["a name with space around it", ["Kitchen "], "names"],
      ["a name that is too long", ["K".repeat(41)], "names"],
      ["a name in two lines", ["Front\nof house"], "names"],
      ["a number for a name", ["Kitchen", 3], "names"],
      ["nothing for a name", [null], "names"],
      ["a list in the list", [["Kitchen"]], "names"],
    ])("refuses %s", async (_what, departments, by) => {
      expect(await refusal(list(departments))).toBe(`${CHECK} venue_numbers_told_${by}_check`);
    });

    it("is one for each venue, counted from one, and goes with its venue", async () => {
      expect(await refusal(list(["Kitchen"], { revision: 0 }))).toBe(`${CHECK} venue_numbers_told_revision_check`);
      expect(await refusal(list(["Kitchen"]))).toBeNull();
      expect(await refusal(list(["Bar"]))).toBe(`${TWICE} venue_numbers_told_pkey`);
      await pool.query("DELETE FROM events WHERE venue_id = $1", [venueId]);
      await pool.query("DELETE FROM venues WHERE id = $1", [venueId]);
      expect((await pool.query("SELECT 1 FROM venue_numbers_told WHERE venue_id = $1", [venueId])).rows).toEqual([]);
    });
  });

  describe("what was said", () => {
    it.each<[what: string, over: Row]>([
      ["one number", {}],
      ["all three", { headcount_guaranteed: 100, headcount_set_for: 130 }],
      ["the number guaranteed alone", { headcount_expected: null, headcount_guaranteed: 100 }],
      ["that there is no number any more", { headcount_expected: null }],
      ["by the holder of a pass", { said_by_kind: "pass" }],
      ["the longest name", { department: "K".repeat(40) }],
    ])("is kept with %s, at the clock of the press", async (_what, over) => {
      const row = told(over);
      expect(await refusal(say(row))).toBeNull();
      const { rows } = await pool.query<{ late: boolean }>("SELECT abs(extract(epoch FROM recorded_at - clock_timestamp())) > 60 AS late FROM event_numbers_told WHERE id = $1", [row["id"]]);
      expect(rows).toEqual([{ late: false }]);
    });

    it.each<[what: string, over: Row, refused: string]>([
      ["a number of none", { headcount_expected: 0 }, `${CHECK} event_numbers_told_counts_check`],
      ["one of the others of none", { headcount_set_for: 0 }, `${CHECK} event_numbers_told_counts_check`],
      ["no department", { department: "" }, `${CHECK} event_numbers_told_department_check`],
      ["space around the department", { department: " Kitchen" }, `${CHECK} event_numbers_told_department_check`],
      ["a department that is too long", { department: "K".repeat(41) }, "22001"],
      ["another kind of word", { kind: "guessed" }, `${CHECK} event_numbers_told_kind_check`],
      ["somebody of no kind", { said_by_kind: "client" }, `${CHECK} event_numbers_told_said_by_check`],
      ["nobody", { said_by: null }, EMPTY],
      ["an event of another venue", { venue_id: "other" }, `${KEY} event_numbers_told_event_venue_fk`],
    ])("is refused with %s", async (_what, over, refused) => {
      const row = told({ ...over, ...(over["venue_id"] === "other" ? { venue_id: await aVenue() } : {}) });
      expect(await refusal(say(row))).toBe(refused);
    });

    it("is taken back once, by a row that says of which it is and nothing else", async () => {
      const row = told();
      await say(row);
      const [elsewhere, bar] = [told({ event_id: await anEvent() }), told({ department: "Bar" })];
      await say(elsewhere);
      await say(bar);
      const cases: readonly [what: string, row: Row, refused: string][] = [
        ["with a number of its own", back(row, { headcount_expected: 120 }), `${CHECK} event_numbers_told_whole_check`],
        ["of nothing", back(row, { takes_back_id: null }), `${CHECK} event_numbers_told_whole_check`],
        ["without the kind it takes back", back(row, { takes_back_kind: null }), `${CHECK} event_numbers_told_whole_check`],
        ["of a row that is not there", back(row, { takes_back_id: randomUUID() }), `${KEY} event_numbers_told_takes_back_fk`],
        ["of another event's", back(row, { takes_back_id: elsewhere["id"] }), `${KEY} event_numbers_told_takes_back_fk`],
        ["of another department's", back(row, { takes_back_id: bar["id"] }), `${KEY} event_numbers_told_takes_back_fk`],
        ["by what was told", told({ takes_back_id: row["id"], takes_back_kind: "told" }), `${CHECK} event_numbers_told_whole_check`],
      ];
      for (const [what, wrong, refused] of cases) expect(await refusal(say(wrong)), what).toBe(refused);
      const taking = back(row);
      expect(await refusal(say(taking))).toBeNull();
      expect(await refusal(say(back(row)))).toBe(`${TWICE} event_numbers_told_taken_back_once`);
      // A taking back is not itself taken back: the department is told again.
      expect(await refusal(say(back(taking)))).toBe(`${KEY} event_numbers_told_takes_back_fk`);
      expect(await refusal(say(back(taking, { takes_back_kind: "taken_back" })))).toBe(`${CHECK} event_numbers_told_whole_check`);
    });

    it("is never changed or removed, and holds its event", async () => {
      const row = told();
      await say(row);
      const of = [row["id"]];
      expect(await refusal(pool.query("UPDATE event_numbers_told SET headcount_expected = 130 WHERE id = $1", of))).toBe(GUARD);
      expect(await refusal(pool.query("UPDATE event_numbers_told SET said_by = gen_random_uuid() WHERE id = $1", of))).toBe(GUARD);
      expect(await refusal(pool.query("DELETE FROM event_numbers_told WHERE id = $1", of))).toBe(GUARD);
      expect(await refusal(pool.query("TRUNCATE event_numbers_told"))).toBe(GUARD);
      expect(await refusal(pool.query("DELETE FROM events WHERE id = $1", [eventId]))).toBe(`${KEY} event_numbers_told_event_venue_fk`);
      expect((await pool.query("SELECT headcount_expected FROM event_numbers_told WHERE id = $1", of)).rows).toEqual([{ headcount_expected: 120 }]);
    });
  });
});
