import { randomUUID } from "node:crypto";
import { getTableConfig } from "drizzle-orm/pg-core";
import type { Pool, QueryResult } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { venueHoldRules } from "../db/schema.js";
import { sqlStateOf } from "../utils/sql-state.js";
import { openPaymentsDatabase, paymentsTestUrl, seedAcceptedProposal, type AcceptedProposalFixture } from "./helpers/payments-db.js";

// ---------------------------------------------------------------------------
// The table of a venue's rule for a new hold as its migration ships it
// (T-1157), on migrated PostgreSQL and with no route or service in the way: what
// it holds by itself, whichever code writes. No venue gets a rule from the
// migration, and a rule is whole and within its bounds, or empty.
// ---------------------------------------------------------------------------

type Row = Readonly<Record<string, unknown>>;
const CHECK = "23514";
const EMPTY: Row = { decide_days: null, decide_time: null, next_step: null, next_step_days_before: null, friday_before: null };

describe.skipIf(paymentsTestUrl === undefined)("the table of the rule for a new hold, on migrated PostgreSQL", () => {
  let pool: Pool;
  let f: AcceptedProposalFixture;

  beforeAll(async () => {
    ({ pool } = await openPaymentsDatabase(`hold_rule_table_${randomUUID()}`));
  }, 180_000);
  afterAll(async () => { await pool?.end(); });
  beforeEach(async () => { f = await seedAcceptedProposal(pool); });

  const rule = (change: Row = {}): Row => ({
    venue_id: f.venueId, decide_days: 14, decide_time: "12:00", next_step: "Ring the client", next_step_days_before: 2, friday_before: true,
    revision: 1, changed_by: randomUUID(), ...change,
  });
  const write = (row: Row): Promise<QueryResult> => {
    const names = Object.keys(row);
    return pool.query(`INSERT INTO venue_hold_rules (${names.join(", ")}) VALUES (${names.map((_name, index) => `$${String(index + 1)}`).join(", ")})`, Object.values(row));
  };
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

  it("has the columns the code reads, with their types and which of them can be empty", async () => {
    const { rows } = await pool.query<{ name: string; type: string; empty: boolean }>(
      `SELECT attname AS name, format_type(atttypid, atttypmod) AS type, NOT attnotnull AS empty
       FROM pg_attribute WHERE attrelid = 'venue_hold_rules'::regclass AND attnum > 0 AND NOT attisdropped ORDER BY attname`);
    const typed = (type: string): string => type.replace(/^varchar\((\d+)\)$/u, "character varying($1)");
    expect(rows).toEqual(getTableConfig(venueHoldRules).columns
      .map((column) => ({ name: column.name, type: typed(column.getSQLType()), empty: !column.notNull }))
      .sort((a, b) => (a.name < b.name ? -1 : 1)));
  });

  it("gives no venue a rule of its own accord, and keeps one for each", async () => {
    expect((await pool.query("SELECT 1 FROM venue_hold_rules WHERE venue_id = $1", [f.venueId])).rows).toEqual([]);
    expect(await refusal(write(rule()))).toBeNull();
    expect(await refusal(write(rule()))).toEqual({ state: "23505", by: "venue_hold_rules_pkey" });
    expect(await refusal(write(rule({ venue_id: f.otherVenueId })))).toBeNull();
  });

  it.each<[what: string, change: Row]>([
    ["one day to decide, and the step on that day", { decide_days: 1, next_step_days_before: 0 }],
    ["a year to decide, and the step the day after it is placed", { decide_days: 365, next_step_days_before: 364 }],
    ["the first minute of a day", { decide_time: "00:00" }],
    ["the last minute of a day", { decide_time: "23:59" }],
    ["the longest words", { next_step: "a".repeat(200) }],
    ["a rule that was turned off", { ...EMPTY, revision: 2 }],
  ])("keeps %s", async (_what, change) => {
    expect(await refusal(write(rule(change)))).toBeNull();
  });

  it.each<[what: string, change: Row, by: string]>([
    ["no days", { decide_days: null }, "whole"],
    ["no time", { decide_time: null }, "whole"],
    ["no words", { next_step: null }, "whole"],
    ["no day for the next step", { next_step_days_before: null }, "whole"],
    ["no word on weekends", { friday_before: null }, "whole"],
    ["nothing but the days", { ...EMPTY, decide_days: 14 }, "whole"],
    ["nothing but a word on weekends", { ...EMPTY, friday_before: false }, "whole"],
    ["no day to decide", { decide_days: 0, next_step_days_before: 0 }, "(?:days|step)"],
    ["more than a year to decide", { decide_days: 366 }, "days"],
    ["a time that is none", { decide_time: "24:00" }, "time"],
    ["a time of one figure", { decide_time: "9:00" }, "time"],
    ["a time that is empty", { decide_time: "" }, "time"],
    ["words that are empty", { next_step: "" }, "words"],
    ["words of nothing but space", { next_step: " \t\n " }, "words"],
    ["a next step after the decision", { next_step_days_before: -1 }, "step"],
    ["a next step on the day it is placed", { next_step_days_before: 14 }, "step"],
    ["a count that begins at nothing", { revision: 0 }, "revision"],
  ])("refuses a rule with %s", async (_what, change, by) => {
    const refused = await refusal(write(rule(change)));
    expect(refused?.state).toBe(CHECK);
    expect(refused?.by).toMatch(new RegExp(`^venue_hold_rules_${by}_check$`, "u"));
  });

  it("refuses longer words than a hold's page shows, and goes with its venue", async () => {
    expect(await refusal(write(rule({ next_step: "a".repeat(201) })))).toMatchObject({ state: "22001" });
    const venueId = randomUUID();
    await pool.query("INSERT INTO venues (id, name, slug, address) SELECT $1, 'A venue', $2, address FROM venues WHERE id = $3", [venueId, `hr-${venueId.slice(0, 8)}`, f.venueId]);
    await write(rule({ venue_id: venueId }));
    await pool.query("DELETE FROM venues WHERE id = $1", [venueId]);
    expect((await pool.query("SELECT 1 FROM venue_hold_rules WHERE venue_id = $1", [venueId])).rows).toEqual([]);
  });
});
