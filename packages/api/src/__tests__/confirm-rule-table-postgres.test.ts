import { randomUUID } from "node:crypto";
import { getTableConfig, type PgTable } from "drizzle-orm/pg-core";
import type { Pool, QueryResult } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as schema from "../db/schema.js";
import { sqlStateOf } from "../utils/sql-state.js";
import { openPaymentsDatabase, paymentsTestUrl, seedAcceptedProposal, type AcceptedProposalFixture } from "./helpers/payments-db.js";

// ---------------------------------------------------------------------------
// The two tables of a venue's rule for confirming a booking as their migration
// ships them (T-1116), on migrated PostgreSQL and with no route or service in
// the way: what they hold by themselves, whichever code writes. No venue gets a
// rule from the migration; what a booking was confirmed on is never changed or
// removed, but for a reason taken out; and nothing of one venue's is written
// against another's booking.
// ---------------------------------------------------------------------------

type Row = Readonly<Record<string, unknown>>;
const REFUSED = { check: "23514", key: "23503", unique: "23505", restricted: "23001" } as const;

describe.skipIf(paymentsTestUrl === undefined)("the tables of the rule for confirming, on migrated PostgreSQL", () => {
  let pool: Pool;
  let f: AcceptedProposalFixture;
  let elsewhere: AcceptedProposalFixture;
  let booking = "";

  beforeAll(async () => {
    ({ pool } = await openPaymentsDatabase(`confirm_rule_table_${randomUUID()}`));
  }, 180_000);
  afterAll(async () => { await pool?.end(); });

  beforeEach(async () => {
    [f, elsewhere] = await Promise.all([seedAcceptedProposal(pool), seedAcceptedProposal(pool)]);
    booking = randomUUID();
    await pool.query(
      `INSERT INTO bookings (id, venue_id, space_id, kind, status, title, starts_at, ends_at, created_by)
       SELECT $1, $2, s.id, 'internal_block', 'active', 'A block', '2031-03-01T10:00:00Z', '2031-03-01T12:00:00Z', u.id
       FROM spaces s, users u WHERE s.venue_id = $2 AND u.venue_id = $2 AND u.role = 'staff'`, [booking, f.venueId]);
  });

  const rule = (change: Row = {}): Row => ({
    venue_id: f.venueId, needs_accepted: true, needs_signed: true, needs_deposit: true, allows_exception: false, revision: 1, changed_by: randomUUID(), ...change,
  });
  const confirmation = (change: Row = {}): Row => ({
    id: randomUUID(), venue_id: f.venueId, booking_id: booking, needs_accepted: true, needs_signed: false, needs_deposit: false, allows_exception: true,
    rule_revision: 3, basis: JSON.stringify({ accepted: { state: "met" } }), is_exception: false, told: 0, confirmed_by: randomUUID(), ...change,
  });
  const BY_WAY_OF_EXCEPTION: Row = { is_exception: true, exception_reason: "A client of twenty years. The deposit follows on Friday." };

  async function write(table: "venue_confirm_rules" | "booking_confirmations", row: Row): Promise<Row> {
    const names = Object.keys(row);
    await pool.query(`INSERT INTO ${table} (${names.join(", ")}) VALUES (${names.map((_name, index) => `$${String(index + 1)}`).join(", ")})`, Object.values(row));
    return row;
  }
  /** The state and the constraint PostgreSQL refused with; null when it did not. */
  async function refusal(work: Promise<Row | QueryResult>): Promise<{ readonly state: string | null; readonly by: string | null } | null> {
    try {
      await work;
      return null;
    } catch (error) {
      const by = error instanceof Error && "constraint" in error && typeof error.constraint === "string" ? error.constraint : null;
      return { state: sqlStateOf(error) ?? null, by };
    }
  }
  const stored = async (id: unknown): Promise<Row | undefined> =>
    (await pool.query<{ row: Row }>("SELECT to_jsonb(c) AS row FROM booking_confirmations c WHERE id = $1", [id])).rows[0]?.row;

  it.each<[string, PgTable]>([
    ["venue_confirm_rules", schema.venueConfirmRules],
    ["booking_confirmations", schema.bookingConfirmations],
  ])("%s has the columns the code reads, with their types and which of them can be empty", async (name, table) => {
    const { rows } = await pool.query<{ name: string; type: string; empty: boolean }>(
      `SELECT attname AS name, format_type(atttypid, atttypmod) AS type, NOT attnotnull AS empty
       FROM pg_attribute WHERE attrelid = $1::regclass AND attnum > 0 AND NOT attisdropped ORDER BY attname`, [name]);
    const typed = (type: string): string => type.replace(/^varchar\((\d+)\)$/u, "character varying($1)");
    expect(rows).toEqual(getTableConfig(table).columns
      .map((column) => ({ name: column.name, type: typed(column.getSQLType()), empty: !column.notNull }))
      .sort((a, b) => (a.name < b.name ? -1 : 1)));
  });

  it("gives no venue a rule of its own accord", async () => {
    const { rows } = await pool.query("SELECT 1 FROM venue_confirm_rules WHERE venue_id = ANY($1)", [[f.venueId, elsewhere.venueId]]);
    expect(rows).toEqual([]);
  });

  it("keeps one rule for each venue, one that asks for nothing too, and counts from one", async () => {
    expect(await refusal(write("venue_confirm_rules", rule()))).toBeNull();
    expect(await refusal(write("venue_confirm_rules", rule()))).toEqual({ state: REFUSED.unique, by: "venue_confirm_rules_pkey" });
    expect(await refusal(write("venue_confirm_rules", rule({ venue_id: elsewhere.venueId, needs_accepted: false, needs_signed: false, needs_deposit: false })))).toBeNull();
    expect(await refusal(write("venue_confirm_rules", rule({ venue_id: f.otherVenueId, revision: 0 })))).toEqual({ state: REFUSED.check, by: "venue_confirm_rules_revision_check" });
  });

  it("keeps what a booking was confirmed on, and the reason of an exception", async () => {
    expect(await refusal(write("booking_confirmations", confirmation()))).toBeNull();
    expect(await refusal(write("booking_confirmations", confirmation(BY_WAY_OF_EXCEPTION)))).toBeNull();
  });

  it.each<[string, Row, string]>([
    ["no rule behind it", { needs_accepted: false }, "booking_confirmations_rule_check"],
    ["a basis that is a list", { basis: "[]" }, "booking_confirmations_basis_check"],
    ["an exception and no reason", { is_exception: true }, "booking_confirmations_reason_check"],
    ["an exception the venue does not allow", { is_exception: true, exception_reason: "Agreed by phone.", allows_exception: false }, "booking_confirmations_reason_check"],
    ["a reason and no exception", { exception_reason: "Agreed by phone." }, "booking_confirmations_reason_check"],
    ["a reason that is empty", { is_exception: true, exception_reason: "" }, "booking_confirmations_reason_words_check"],
    ["fewer than nobody told", { told: -1 }, "booking_confirmations_told_check"],
  ])("refuses a confirmation with %s", async (_what, change, by) => {
    expect(await refusal(write("booking_confirmations", confirmation(change)))).toEqual({ state: REFUSED.check, by });
  });

  it("is written against the venue's own booking only", async () => {
    expect(await refusal(write("booking_confirmations", confirmation({ venue_id: elsewhere.venueId }))))
      .toEqual({ state: REFUSED.key, by: "booking_confirmations_booking_venue_fk" });
  });

  it("is never changed, removed or emptied, whoever writes", async () => {
    const row = await write("booking_confirmations", confirmation(BY_WAY_OF_EXCEPTION));
    const before = await stored(row["id"]);
    const changes = [
      ["confirmed_by", randomUUID()], ["confirmed_at", "2020-01-01T00:00:00Z"], ["basis", JSON.stringify({ accepted: { state: "missing" } })],
      ["told", 4], ["allows_exception", false], ["exception_reason", "Another reason."], ["is_exception", false],
    ] as const;
    for (const [column, value] of changes) {
      expect(await refusal(pool.query(`UPDATE booking_confirmations SET ${column} = $2 WHERE id = $1`, [row["id"], value])), column)
        .toMatchObject({ state: REFUSED.restricted });
    }
    expect(await refusal(pool.query("DELETE FROM booking_confirmations WHERE id = $1", [row["id"]]))).toMatchObject({ state: REFUSED.restricted });
    expect(await refusal(pool.query("TRUNCATE booking_confirmations"))).toMatchObject({ state: REFUSED.restricted });
    expect(await stored(row["id"])).toEqual(before);
  });

  it("lets the reason alone be taken out, once, and says when", async () => {
    const row = await write("booking_confirmations", confirmation(BY_WAY_OF_EXCEPTION));
    const before = await stored(row["id"]);
    const take = (also = "") => pool.query(`UPDATE booking_confirmations SET exception_reason = NULL, reason_removed_at = now()${also} WHERE id = $1`, [row["id"]]);
    expect(await refusal(take(", told = 9"))).toMatchObject({ state: REFUSED.restricted });
    expect(await refusal(take())).toBeNull();
    const after = await stored(row["id"]);
    expect(after).toEqual({ ...before, exception_reason: null, reason_removed_at: expect.any(String) as string });
    // Nothing puts a reason back once it is out.
    expect(await refusal(pool.query("UPDATE booking_confirmations SET exception_reason = 'Back again', reason_removed_at = NULL WHERE id = $1", [row["id"]])))
      .toMatchObject({ state: REFUSED.restricted });
    expect(await stored(row["id"])).toEqual(after);
  });
});
