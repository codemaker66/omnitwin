import { randomUUID } from "node:crypto";
import { getTableConfig } from "drizzle-orm/pg-core";
import type { Pool, QueryResult } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as schema from "../db/schema.js";
import { sqlStateOf } from "../utils/sql-state.js";
import { openPaymentsDatabase, paymentsTestUrl, seedAcceptedProposal, type AcceptedProposalFixture } from "./helpers/payments-db.js";

// ---------------------------------------------------------------------------
// The payments table as its migration ships it (T-943), on migrated
// PostgreSQL and with no route or service in the way: what it holds by
// itself, whichever code writes. A record is never changed or removed; a
// reversal is held to the row it takes back; one press is kept once; nothing
// of one venue's is written against another's.
// ---------------------------------------------------------------------------

type Row = Readonly<Record<string, unknown>>;
const REFUSED = { check: "23514", key: "23503", unique: "23505", missing: "23502", restricted: "23001", tooLong: "22001" } as const;

describe.skipIf(paymentsTestUrl === undefined)("the payments table on migrated PostgreSQL", () => {
  let pool: Pool;
  let f: AcceptedProposalFixture;
  let elsewhere: AcceptedProposalFixture;
  let request = "";

  beforeAll(async () => {
    ({ pool } = await openPaymentsDatabase(`payments_table_${randomUUID()}`));
  }, 180_000);
  afterAll(async () => { await pool?.end(); });

  async function asked(at: AcceptedProposalFixture): Promise<string> {
    const id = randomUUID();
    await pool.query(
      `INSERT INTO proposal_deposit_requests (id, venue_id, proposal_id, proposal_version, proposal_version_hash, basis, quote_total_minor, amount_minor, currency)
       VALUES ($1, $2, $3, 1, $4, 'amount', 250000, 50000, 'GBP')`, [id, at.venueId, at.proposalId, "a".repeat(64)]);
    return id;
  }

  beforeEach(async () => {
    [f, elsewhere] = await Promise.all([seedAcceptedProposal(pool), seedAcceptedProposal(pool)]);
    request = await asked(f);
  });

  /** A bank transfer of 500 pounds against the deposit, with whatever a case changes in it. */
  const taken = (change: Row = {}): Row => ({
    id: randomUUID(), venue_id: f.venueId, proposal_id: f.proposalId, kind: "received", amount_minor: 50_000, currency: "GBP",
    method: "bank_transfer", paid_on: "2026-12-23", deposit_request_id: request, reference: "HENDERSON DEP", note: null,
    idempotency_key: randomUUID(), recorded_by: randomUUID(), ...change,
  });
  /** A reversal of that row, with whatever a case changes in it. */
  const back = (of: Row, change: Row = {}): Row => ({
    id: randomUUID(), venue_id: of["venue_id"], proposal_id: of["proposal_id"], kind: "reversal", amount_minor: of["amount_minor"], currency: of["currency"],
    reverses_id: of["id"], reverses_kind: of["kind"], reason: "entered_twice", idempotency_key: randomUUID(), recorded_by: randomUUID(), ...change,
  });
  async function write(row: Row): Promise<Row> {
    const names = Object.keys(row);
    await pool.query(`INSERT INTO payments (${names.join(", ")}) VALUES (${names.map((_name, index) => `$${String(index + 1)}`).join(", ")})`, Object.values(row));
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
    (await pool.query<Row>("SELECT to_jsonb(p) AS row FROM payments p WHERE id = $1", [id])).rows.map((entry) => entry["row"] as Row)[0];

  it("has the columns the code reads, with their types and which of them can be empty", async () => {
    const { rows } = await pool.query<{ name: string; type: string; empty: boolean }>(
      `SELECT attname AS name, format_type(atttypid, atttypmod) AS type, NOT attnotnull AS empty
       FROM pg_attribute WHERE attrelid = 'payments'::regclass AND attnum > 0 AND NOT attisdropped ORDER BY attname`);
    const typed = (type: string): string => type.replace(/^varchar\((\d+)\)$/u, "character varying($1)");
    expect(rows).toEqual(getTableConfig(schema.payments).columns
      .map((column) => ({ name: column.name, type: typed(column.getSQLType()), empty: !column.notNull }))
      .sort((a, b) => (a.name < b.name ? -1 : 1)));
  });

  it("keeps a transfer, a card, cash and a cheque, money given back, and one that is for no deposit", async () => {
    for (const method of ["bank_transfer", "card", "cash", "cheque"]) expect(await refusal(write(taken({ method }))), method).toBeNull();
    expect(await refusal(write(taken({ kind: "given_back" })))).toBeNull();
    expect(await refusal(write(taken({ deposit_request_id: null, reference: null })))).toBeNull();
  });

  it.each<[string, Row, string]>([
    ["no money", { amount_minor: 0 }, "payments_amount_check"],
    ["money less than nothing", { amount_minor: -1 }, "payments_amount_check"],
    ["more than a million pounds", { amount_minor: 100_000_001 }, "payments_amount_check"],
    ["a kind it does not know", { kind: "fee" }, "payments_kind_check"],
    ["a way it does not know", { method: "bitcoin" }, "payments_method_check"],
    ["no way", { method: null }, "payments_shape_check"],
    ["no day", { paid_on: null }, "payments_shape_check"],
    ["a day well ahead", { paid_on: "2099-01-01" }, "payments_paid_on_check"],
    ["a reason, on a payment", { reason: "entered_twice" }, "payments_shape_check"],
    ["words that are empty", { reference: "" }, "payments_words_check"],
    ["words taken out that are still there", { words_removed_at: "2026-12-24T12:00:00Z" }, "payments_words_removed_check"],
    ["a currency that is not one", { currency: "gbp" }, "payments_currency_shape"],
  ])("refuses a payment with %s", async (_what, change, by) => {
    expect(await refusal(write(taken(change)))).toEqual({ state: REFUSED.check, by });
  });

  it("lets a payment be dated the day after the day in UTC, for a venue east of it, and no later", async () => {
    const day = async (days: number): Promise<string> =>
      (await pool.query<{ day: string }>("SELECT ((clock_timestamp() AT TIME ZONE 'UTC')::date + $1::int)::text AS day", [days])).rows[0]?.day ?? "";
    expect(await refusal(write(taken({ paid_on: await day(1) })))).toBeNull();
    expect(await refusal(write(taken({ paid_on: await day(3) })))).toEqual({ state: REFUSED.check, by: "payments_paid_on_check" });
  });

  it("is written against one venue's own proposal and that proposal's own deposit", async () => {
    expect(await refusal(write(taken({ venue_id: elsewhere.venueId })))).toEqual({ state: REFUSED.key, by: expect.stringMatching(/^payments_(proposal_venue|deposit_request)_fk$/u) as string });
    expect(await refusal(write(taken({ venue_id: elsewhere.venueId, deposit_request_id: null })))).toEqual({ state: REFUSED.key, by: "payments_proposal_venue_fk" });
    const theirs = await asked(elsewhere);
    expect(await refusal(write(taken({ deposit_request_id: theirs })))).toEqual({ state: REFUSED.key, by: "payments_deposit_request_fk" });
  });

  it("does not take one proposal's deposit for another proposal of the same venue", async () => {
    const second = randomUUID();
    await pool.query("INSERT INTO proposals (id, venue_id, title, status) VALUES ($1, $2, 'Second', 'draft')", [second, f.venueId]);
    expect(await refusal(write(taken({ proposal_id: second })))).toEqual({ state: REFUSED.key, by: "payments_deposit_request_fk" });
    expect(await refusal(write(taken({ proposal_id: second, deposit_request_id: null })))).toBeNull();
  });

  it("keeps one press once at a venue, and lets another venue use the same key", async () => {
    const first = await write(taken());
    expect(await refusal(write(taken({ idempotency_key: first["idempotency_key"] })))).toEqual({ state: REFUSED.unique, by: "payments_one_press" });
    expect(await refusal(write(taken({
      idempotency_key: first["idempotency_key"], venue_id: elsewhere.venueId, proposal_id: elsewhere.proposalId, deposit_request_id: null,
    })))).toBeNull();
    expect(await refusal(write(taken({ idempotency_key: null })))).toMatchObject({ state: REFUSED.missing });
  });

  describe("a reversal", () => {
    it("takes back a payment, and money given back, once each", async () => {
      for (const kind of ["received", "given_back"]) {
        const row = await write(taken({ kind }));
        expect(await refusal(write(back(row))), kind).toBeNull();
        expect(await refusal(write(back(row))), kind).toEqual({ state: REFUSED.unique, by: "payments_reversed_once" });
      }
    });

    it.each<[string, () => Row]>([
      ["part of the amount", () => ({ amount_minor: 49_999 })],
      ["another currency", () => ({ currency: "EUR" })],
      ["the other way", () => ({ reverses_kind: "given_back" })],
      ["another venue's", () => ({ venue_id: elsewhere.venueId, proposal_id: elsewhere.proposalId })],
      ["a row that is not there", () => ({ reverses_id: randomUUID() })],
    ])("cannot take back %s", async (_what, change) => {
      const row = await write(taken());
      expect(await refusal(write(back(row, change())))).toEqual({ state: REFUSED.key, by: "payments_reverses_fk" });
      expect(await refusal(write(back(row)))).toBeNull();
    });

    it("cannot itself be taken back", async () => {
      const undone = await write(back(await write(taken())));
      expect(await refusal(write(back(undone)))).toEqual({ state: REFUSED.check, by: "payments_shape_check" });
      expect(await refusal(write(back(undone, { reverses_kind: "received" })))).toEqual({ state: REFUSED.key, by: "payments_reverses_fk" });
    });

    it.each<[string, Row, string]>([
      ["no reason", { reason: null }, "payments_shape_check"],
      ["a reason it does not know", { reason: "changed_my_mind" }, "payments_reason_check"],
      ["another reason, and no words for it", { reason: "other" }, "payments_other_reason_check"],
      ["nothing it takes back", { reverses_id: null }, "payments_shape_check"],
      ["a day, as if money had moved", { paid_on: "2026-12-23" }, "payments_shape_check"],
      ["a reference", { reference: "HENDERSON DEP" }, "payments_shape_check"],
    ])("is refused with %s", async (_what, change, by) => {
      const row = await write(taken());
      expect(await refusal(write(back(row, change)))).toEqual({ state: REFUSED.check, by });
    });
  });

  describe("money given back", () => {
    /** A payment that the client made by card against a deposit. */
    async function byCard(at: AcceptedProposalFixture, against: string): Promise<string> {
      const id = randomUUID();
      await pool.query(
        `INSERT INTO deposit_payments (id, venue_id, deposit_request_id, stripe_checkout_session_id, checkout_url, session_expires_at, amount_minor, currency)
         VALUES ($1, $2, $3, $4, 'https://pay.example.test/one', now(), 50000, 'GBP')`, [id, at.venueId, against, `cs_test_${id}`]);
      return id;
    }

    it("names a payment written down here, or one by card, or neither, as rows from before do", async () => {
      const received = await write(taken());
      const given = (change: Row): Row => taken({ kind: "given_back", ...change });
      expect(await refusal(write(given({ returns_id: received["id"], returns_kind: "received" })))).toBeNull();
      expect(await refusal(write(given({ returns_card_id: await byCard(f, request) })))).toBeNull();
      expect(await refusal(write(given({})))).toBeNull();
      // Money of several payments can be given back in several rows, and of one payment too.
      expect(await refusal(write(given({ returns_id: received["id"], returns_kind: "received", deposit_request_id: null })))).toBeNull();
    });

    it("never names two, half of one, or a payment by card without the deposit it was for", async () => {
      const received = await write(taken());
      const card = await byCard(f, request);
      const both = { returns_id: received["id"], returns_kind: "received" };
      for (const change of [
        { ...both, returns_card_id: card }, { returns_id: received["id"] }, { returns_kind: "received" }, { ...both, returns_kind: "given_back" },
        { returns_card_id: card, deposit_request_id: null },
      ]) expect([change, await refusal(write(taken({ kind: "given_back", ...change })))]).toEqual([change, { state: REFUSED.check, by: "payments_returns_check" }]);
    });

    it("is the only thing that names one", async () => {
      const received = await write(taken());
      const card = await byCard(f, request);
      const mine = { state: REFUSED.check, by: "payments_returns_check" };
      expect(await refusal(write(taken({ returns_id: received["id"], returns_kind: "received" })))).toEqual(mine);
      expect(await refusal(write(taken({ returns_card_id: card })))).toEqual(mine);
      expect(await refusal(write(back(received, { returns_id: received["id"], returns_kind: "received" })))).toEqual(mine);
    });

    it("names only money received, and only of its own venue and proposal", async () => {
      const second = randomUUID();
      await pool.query("INSERT INTO proposals (id, venue_id, title, status) VALUES ($1, $2, 'Second', 'draft')", [second, f.venueId]);
      const returned = await write(taken({ kind: "given_back" }));
      const named = [
        returned, await write(taken({ proposal_id: second, deposit_request_id: null })), { id: randomUUID() },
        await write(taken({ venue_id: elsewhere.venueId, proposal_id: elsewhere.proposalId, deposit_request_id: null })),
      ];
      for (const row of named) {
        expect(await refusal(write(taken({ kind: "given_back", returns_id: row["id"], returns_kind: "received" })))).toEqual({ state: REFUSED.key, by: "payments_returns_fk" });
      }
    });

    it("names a payment by card only of the deposit it is against", async () => {
      await pool.query("UPDATE proposal_deposit_requests SET cancelled_at = now() WHERE id = $1", [request]);
      for (const card of [await byCard(f, await asked(f)), await byCard(elsewhere, await asked(elsewhere)), randomUUID()]) {
        expect(await refusal(write(taken({ kind: "given_back", returns_card_id: card })))).toEqual({ state: REFUSED.key, by: "payments_returns_card_fk" });
      }
    });

    it("keeps the payment it names when its words are taken out, and never has it changed", async () => {
      const received = await write(taken());
      const row = await write(taken({ kind: "given_back", returns_id: received["id"], returns_kind: "received" }));
      const before = await stored(row["id"]);
      for (const set of ["returns_id = NULL, returns_kind = NULL", "reference = NULL, words_removed_at = now(), returns_id = NULL, returns_kind = NULL"]) {
        expect((await refusal(pool.query(`UPDATE payments SET ${set} WHERE id = $1`, [row["id"]])))?.state).toBe(REFUSED.restricted);
      }
      expect(await refusal(pool.query("UPDATE payments SET reference = NULL, words_removed_at = '2026-12-24T12:00:00Z' WHERE id = $1", [row["id"]]))).toBeNull();
      expect(await stored(row["id"])).toEqual({ ...before, reference: null, words_removed_at: "2026-12-24T12:00:00+00:00" });
    });
  });

  describe("a record once written", () => {
    it.each<[string, string]>([
      ["its amount", "amount_minor = 60000"], ["its day", "paid_on = '2026-12-01'"], ["its way", "method = 'cash'"], ["its kind", "kind = 'given_back'"],
      ["the deposit it is for", "deposit_request_id = NULL"], ["who wrote it", "recorded_by = gen_random_uuid()"], ["when", "recorded_at = now()"],
      ["its reference to other words", "reference = 'SMITH DEP'"], ["its reference to none, without saying so", "reference = NULL"],
      ["a word, together with the amount", "reference = NULL, words_removed_at = now(), amount_minor = 1"],
      ["the mark of words taken out, with new ones put in", "reference = NULL, words_removed_at = now(), note = 'new'"],
    ])("never has %s changed", async (_what, set) => {
      const row = await write(taken());
      const before = await stored(row["id"]);
      const refused = await refusal(pool.query(`UPDATE payments SET ${set} WHERE id = $1`, [row["id"]]));
      expect([REFUSED.restricted, REFUSED.check]).toContain(refused?.state);
      expect(await stored(row["id"])).toEqual(before);
    });

    it("lets its free words be taken out, once, and nothing else with them", async () => {
      const row = await write(taken({ note: "Morag Henderson rang to say it is on its way" }));
      const before = await stored(row["id"]);
      expect(await refusal(pool.query("UPDATE payments SET reference = NULL, note = NULL, words_removed_at = '2026-12-24T12:00:00Z' WHERE id = $1", [row["id"]]))).toBeNull();
      expect(await stored(row["id"])).toEqual({ ...before, reference: null, note: null, words_removed_at: "2026-12-24T12:00:00+00:00" });
      expect(await refusal(pool.query("UPDATE payments SET words_removed_at = now() WHERE id = $1", [row["id"]]))).toMatchObject({ state: REFUSED.restricted });
      expect(await refusal(pool.query("UPDATE payments SET words_removed_at = NULL WHERE id = $1", [row["id"]]))).toMatchObject({ state: REFUSED.restricted });
      expect(await refusal(pool.query("UPDATE payments SET reference = 'back again', words_removed_at = NULL WHERE id = $1", [row["id"]]))).toMatchObject({ state: REFUSED.restricted });
      expect(await refusal(pool.query("UPDATE payments SET note = NULL WHERE id = $1", [row["id"]]))).toBeNull();
    });

    it("lets a reversal's own words go too, also the ones that were its reason", async () => {
      const undone = await write(back(await write(taken()), { reason: "other", note: "Mrs Henderson's sister paid by mistake" }));
      expect(await refusal(pool.query("UPDATE payments SET note = NULL, words_removed_at = now() WHERE id = $1", [undone["id"]]))).toBeNull();
      expect(await stored(undone["id"])).toMatchObject({ reason: "other", note: null });
    });

    it("is not marked as having lost words it never had", async () => {
      const row = await write(taken({ reference: null }));
      expect(await refusal(pool.query("UPDATE payments SET words_removed_at = now() WHERE id = $1", [row["id"]]))).toMatchObject({ state: REFUSED.restricted });
    });

    it("is never deleted, alone, with its proposal or with the whole table", async () => {
      const row = await write(taken());
      expect(await refusal(pool.query("DELETE FROM payments WHERE id = $1", [row["id"]]))).toMatchObject({ state: REFUSED.restricted });
      expect(await refusal(pool.query("DELETE FROM proposals WHERE id = $1", [f.proposalId]))).toMatchObject({ state: REFUSED.key });
      expect(await refusal(pool.query("TRUNCATE payments"))).toMatchObject({ state: REFUSED.restricted });
      expect(await refusal(pool.query("TRUNCATE proposals CASCADE"))).toMatchObject({ state: REFUSED.restricted });
      expect(await stored(row["id"])).toBeDefined();
    });
  });

  it("orders two records by when each was let through, not by which transaction began first", async () => {
    const [early, late] = [await pool.connect(), await pool.connect()];
    try {
      await early.query("BEGIN");
      await early.query("SELECT now()");
      const put = (row: Row): [string, unknown[]] => [`INSERT INTO payments (${Object.keys(row).join(", ")}) VALUES (${Object.keys(row).map((_name, index) => `$${String(index + 1)}`).join(", ")})`, Object.values(row)];
      const [second, first] = [taken({ reference: "second" }), taken({ reference: "first" })];
      await late.query(...put(first));
      await early.query(...put(second));
      await early.query("COMMIT");
      const { rows } = await pool.query<{ reference: string }>("SELECT reference FROM payments WHERE proposal_id = $1 ORDER BY recorded_at", [f.proposalId]);
      expect(rows.map((row) => row.reference)).toEqual(["first", "second"]);
    } finally {
      early.release();
      late.release();
    }
  });
});
