import { randomUUID } from "node:crypto";
import { getTableConfig, type PgTable } from "drizzle-orm/pg-core";
import type { Pool, QueryResult } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as schema from "../db/schema.js";
import { sqlStateOf } from "../utils/sql-state.js";
import { openPaymentsDatabase, paymentsTestUrl, seedAcceptedProposal, type AcceptedProposalFixture } from "./helpers/payments-db.js";

// ---------------------------------------------------------------------------
// The tables of recorded agreements as their migration ships them (0128), on
// migrated PostgreSQL and with no route or service in the way: what they hold
// by themselves, whichever code writes. At most one signature stands on an
// agreement; a client's own is never taken back; nothing written is changed or
// removed but a note's words; one press is kept once.
// ---------------------------------------------------------------------------

type Row = Readonly<Record<string, unknown>>;
const REFUSED = { check: "23514", key: "23503", unique: "23505", missing: "23502", restricted: "23001" } as const;
const HASH = "b".repeat(64);

describe.skipIf(paymentsTestUrl === undefined)("the recorded agreements' tables on migrated PostgreSQL", () => {
  let pool: Pool;
  let f: AcceptedProposalFixture;
  let elsewhere: AcceptedProposalFixture;
  let agreement = "";
  let theirs = "";

  beforeAll(async () => {
    ({ pool } = await openPaymentsDatabase(`agreements_table_${randomUUID()}`));
  }, 180_000);
  afterAll(async () => { await pool?.end(); });

  async function prepared(at: AcceptedProposalFixture, version = 1): Promise<string> {
    const id = randomUUID();
    await pool.query(
      `INSERT INTO proposal_contract_versions (id, venue_id, proposal_id, version, proposal_version, proposal_version_hash, document, document_hash)
       VALUES ($1, $2, $3, $4, 1, $5, '{}', $6)`, [id, at.venueId, at.proposalId, version, "a".repeat(64), HASH]);
    return id;
  }

  beforeEach(async () => {
    [f, elsewhere] = await Promise.all([seedAcceptedProposal(pool), seedAcceptedProposal(pool)]);
    [agreement, theirs] = await Promise.all([prepared(f), prepared(elsewhere)]);
  });

  /** The client's own, given on the link, as a release from before this table writes it. */
  const pressed = (change: Row = {}): Row => ({
    id: randomUUID(), venue_id: f.venueId, contract_version_id: agreement, document_hash: HASH, signer_name: "Ada Client",
    signer_email: f.clientEmail, consent_statement: "I agree", ...change,
  });
  /** One the venue wrote down. */
  const recorded = (change: Row = {}): Row => ({
    id: randomUUID(), venue_id: f.venueId, contract_version_id: agreement, document_hash: HASH, signer_name: "Ada Client",
    given: "recorded", how: "paper", signed_on: "2026-12-23", recorded_by: randomUUID(), idempotency_key: randomUUID(), ...change,
  });
  const takenBack = (of: Row, change: Row = {}): Row => ({
    signature_id: of["id"], contract_version_id: of["contract_version_id"], venue_id: of["venue_id"],
    reason: "wrong_name", recorded_by: randomUUID(), idempotency_key: randomUUID(), ...change,
  });
  async function write(table: string, row: Row): Promise<Row> {
    const names = Object.keys(row);
    await pool.query(`INSERT INTO ${table} (${names.join(", ")}) VALUES (${names.map((_name, index) => `$${String(index + 1)}`).join(", ")})`, Object.values(row));
    return row;
  }
  const sign = (row: Row): Promise<Row> => write("proposal_contract_signatures", row);
  const withdraw = (row: Row): Promise<Row> => write("proposal_contract_signature_withdrawals", row);
  const jot = (of: Row, note: string | null, change: Row = {}): Promise<Row> => write("proposal_contract_signature_notes", {
    signature_id: of["id"], contract_version_id: of["contract_version_id"], venue_id: of["venue_id"], note, ...change,
  });
  async function refusal(work: Promise<Row | QueryResult>): Promise<{ readonly state: string | null; readonly by: string | null } | null> {
    try {
      await work;
      return null;
    } catch (error) {
      const by = error instanceof Error && "constraint" in error && typeof error.constraint === "string" ? error.constraint : null;
      return { state: sqlStateOf(error) ?? null, by };
    }
  }

  it.each<[string, PgTable]>([
    ["signatures", schema.proposalContractSignatures], ["withdrawals", schema.proposalContractSignatureWithdrawals],
    ["notes", schema.proposalContractSignatureNotes], ["the venue's terms", schema.venueContractTerms], ["the proposals' history", schema.proposalStatusHistory],
  ])("has the columns the code reads, with their types and which of them can be empty: %s", async (_what, table) => {
    const { rows } = await pool.query<{ name: string; type: string; empty: boolean }>(
      `SELECT attname AS name, format_type(atttypid, atttypmod) AS type, NOT attnotnull AS empty
       FROM pg_attribute WHERE attrelid = $1::regclass AND attnum > 0 AND NOT attisdropped ORDER BY attname`, [getTableConfig(table).name]);
    const typed = (type: string): string => type.replace(/^varchar\((\d+)\)$/u, "character varying($1)");
    expect(rows).toEqual(getTableConfig(table).columns
      .map((column) => ({ name: column.name, type: typed(column.getSQLType()), empty: !column.notNull }))
      .sort((a, b) => (a.name < b.name ? -1 : 1)));
  });

  describe("a signature", () => {
    it("is kept as the client's own by a release that names none of the new columns", async () => {
      const row = await sign(pressed());
      const { rows } = await pool.query("SELECT given, how, signed_on, recorded_by, idempotency_key, follows_id FROM proposal_contract_signatures WHERE id = $1", [row["id"]]);
      expect(rows).toEqual([{ given: "link", how: null, signed_on: null, recorded_by: null, idempotency_key: null, follows_id: null }]);
    });

    it("is kept as recorded, on paper, by email and by phone, with no address and no words agreed to", async () => {
      for (const how of ["paper", "email", "phone"]) {
        const at = await prepared(f, 2 + ["paper", "email", "phone"].indexOf(how));
        expect(await refusal(sign(recorded({ contract_version_id: at, how })))).toBeNull();
      }
    });

    it.each<[string, "pressed" | "recorded", Row]>([
      ["the client's own without an email", "pressed", { signer_email: null }],
      ["the client's own without the words agreed to", "pressed", { consent_statement: null }],
      ["the client's own with a way", "pressed", { how: "paper" }],
      ["the client's own with a colleague who recorded it", "pressed", { recorded_by: randomUUID() }],
      ["a recorded one without its way", "recorded", { how: null }],
      ["a recorded one without its day", "recorded", { signed_on: null }],
      ["a recorded one without who recorded it", "recorded", { recorded_by: null }],
      ["a recorded one without its press", "recorded", { idempotency_key: null }],
      ["a recorded one with the client's address", "recorded", { signer_email: "ada@example.test" }],
      ["a recorded one with words the client never agreed to here", "recorded", { consent_statement: "I agree" }],
      ["a recorded one that names a link", "recorded", { share_token_prefix: "abcdefgh" }],
    ])("is refused in between the two kinds: %s", async (_what, kind, change) => {
      expect(await refusal(sign(kind === "pressed" ? pressed(change) : recorded(change)))).toEqual({ state: REFUSED.check, by: "proposal_contract_signatures_kind_shape" });
    });

    it("is never dated more than a day ahead, for a venue east of here", async () => {
      const day = async (ahead: number): Promise<string> =>
        (await pool.query<{ day: string }>("SELECT to_char((now() AT TIME ZONE 'UTC')::date + $1::int, 'YYYY-MM-DD') AS day", [ahead])).rows[0]?.day ?? "";
      expect(await refusal(sign(recorded({ signed_on: await day(2) })))).toEqual({ state: REFUSED.check, by: "proposal_contract_signatures_signed_on_check" });
      expect(await refusal(sign(recorded({ signed_on: await day(1) })))).toBeNull();
    });

    it("is bound to the agreement's own fingerprint and venue", async () => {
      expect(await refusal(sign(recorded({ document_hash: "c".repeat(64) })))).toEqual({ state: REFUSED.key, by: "proposal_contract_signatures_version_hash_fk" });
      expect(await refusal(sign(recorded({ venue_id: elsewhere.venueId })))).toEqual({ state: REFUSED.key, by: "proposal_contract_signatures_version_venue_fk" });
    });

    it("is still never changed or removed, the new facts included", async () => {
      const row = await sign(recorded());
      for (const set of ["signer_name = 'Somebody Else'", "how = 'phone'", "signed_on = '2026-12-01'", "recorded_by = gen_random_uuid()", "given = 'link'"]) {
        expect(await refusal(pool.query(`UPDATE proposal_contract_signatures SET ${set} WHERE id = $1`, [row["id"]]))).toMatchObject({ state: REFUSED.restricted });
      }
      expect(await refusal(pool.query("DELETE FROM proposal_contract_signatures WHERE id = $1", [row["id"]]))).toMatchObject({ state: REFUSED.restricted });
      expect(await refusal(pool.query("TRUNCATE proposal_contract_signatures CASCADE"))).toMatchObject({ state: REFUSED.restricted });
    });

    it("is written once for one press at a venue", async () => {
      const key = randomUUID();
      await sign(recorded({ idempotency_key: key }));
      const second = await prepared(f, 2);
      expect(await refusal(sign(recorded({ contract_version_id: second, idempotency_key: key })))).toEqual({ state: REFUSED.unique, by: "proposal_contract_signatures_one_press" });
      expect(await refusal(sign(recorded({ venue_id: elsewhere.venueId, contract_version_id: theirs, idempotency_key: key })))).toBeNull();
    });
  });

  describe("one that stands", () => {
    it.each<["pressed" | "recorded", "pressed" | "recorded"]>([
      ["pressed", "recorded"], ["recorded", "pressed"], ["pressed", "pressed"], ["recorded", "recorded"],
    ])("is the only one on its agreement: after a %s one, a %s one is refused", async (first, second) => {
      const make = { pressed, recorded };
      await sign(make[first]());
      expect(await refusal(sign(make[second]()))).toEqual({ state: REFUSED.unique, by: "proposal_contract_signatures_first_of_version" });
    });

    it("gives way to one more, once it has been taken back, of either kind", async () => {
      const wrong = await sign(recorded());
      expect(await refusal(sign(pressed({ follows_id: wrong["id"] })))).toEqual({ state: REFUSED.key, by: "proposal_contract_signatures_follows_fk" });
      await withdraw(takenBack(wrong));
      expect(await refusal(sign(pressed()))).toEqual({ state: REFUSED.unique, by: "proposal_contract_signatures_first_of_version" });
      const right = await sign(recorded({ follows_id: wrong["id"] }));
      expect(await refusal(sign(pressed({ follows_id: wrong["id"] })))).toEqual({ state: REFUSED.unique, by: "proposal_contract_signatures_one_after" });
      await withdraw(takenBack(right));
      expect(await refusal(sign(pressed({ follows_id: right["id"] })))).toBeNull();
    });

    it("never follows one of another agreement", async () => {
      const wrong = await sign(recorded());
      await withdraw(takenBack(wrong));
      const second = await prepared(f, 2);
      expect(await refusal(sign(recorded({ contract_version_id: second, follows_id: wrong["id"] })))).toEqual({ state: REFUSED.key, by: "proposal_contract_signatures_follows_fk" });
    });
  });

  describe("taking one back", () => {
    it("is refused for the client's own, whichever kind is claimed", async () => {
      const own = await sign(pressed());
      expect(await refusal(withdraw(takenBack(own)))).toEqual({ state: REFUSED.key, by: "proposal_contract_signature_withdrawals_signature_fk" });
      expect(await refusal(withdraw(takenBack(own, { given: "link" })))).toEqual({ state: REFUSED.check, by: "proposal_contract_signature_withdrawals_given_check" });
    });

    it("happens once, with a reason, and with words for one that is none of the listed", async () => {
      const wrong = await sign(recorded());
      expect(await refusal(withdraw(takenBack(wrong, { reason: "because" })))).toEqual({ state: REFUSED.check, by: "proposal_contract_signature_withdrawals_reason_check" });
      expect(await refusal(withdraw(takenBack(wrong, { reason: "other" })))).toEqual({ state: REFUSED.check, by: "proposal_contract_signature_withdrawals_other_check" });
      expect(await refusal(withdraw(takenBack(wrong, { venue_id: elsewhere.venueId })))).toMatchObject({ state: REFUSED.key });
      expect(await refusal(withdraw(takenBack(wrong, { reason: "other", note: "Signed the draft" })))).toBeNull();
      expect(await refusal(withdraw(takenBack(wrong)))).toMatchObject({ state: REFUSED.unique });
    });
  });

  describe("the words beside a recorded signature", () => {
    it("are kept for a recorded one only", async () => {
      const own = await sign(pressed());
      expect(await refusal(jot(own, "Came in by post"))).toEqual({ state: REFUSED.key, by: "proposal_contract_signature_notes_signature_fk" });
      expect(await refusal(jot(own, "Came in by post", { given: "link" }))).toEqual({ state: REFUSED.check, by: "proposal_contract_signature_notes_given_check" });
    });

    it("can be taken out, once, and nothing else with them", async () => {
      const kept = await sign(recorded());
      await jot(kept, "Morag Henderson brought it in");
      await withdraw(takenBack(kept, { reason: "other", note: "Morag Henderson signed for her sister" }));
      for (const table of ["proposal_contract_signature_notes", "proposal_contract_signature_withdrawals"]) {
        const change = (set: string): Promise<{ readonly state: string | null; readonly by: string | null } | null> =>
          refusal(pool.query(`UPDATE ${table} SET ${set} WHERE signature_id = $1`, [kept["id"]]));
        expect(await change("note = 'Something else'")).toMatchObject({ state: REFUSED.restricted });
        expect(await change("note = NULL")).not.toBeNull();
        expect(await change("note = NULL, words_removed_at = now(), venue_id = gen_random_uuid()")).toMatchObject({ state: REFUSED.restricted });
        expect(await change("note = NULL, words_removed_at = now()")).toBeNull();
        expect(await change("words_removed_at = NULL")).not.toBeNull();
        expect(await change("note = 'back again', words_removed_at = NULL")).toMatchObject({ state: REFUSED.restricted });
      }
      const { rows } = await pool.query("SELECT reason, note, words_removed_at IS NOT NULL AS gone FROM proposal_contract_signature_withdrawals WHERE signature_id = $1", [kept["id"]]);
      expect(rows).toEqual([{ reason: "other", note: null, gone: true }]);
    });

    it("and the taking back are never removed", async () => {
      const kept = await sign(recorded());
      await jot(kept, "Came in by post");
      await withdraw(takenBack(kept));
      for (const table of ["proposal_contract_signature_notes", "proposal_contract_signature_withdrawals"]) {
        expect(await refusal(pool.query(`DELETE FROM ${table} WHERE signature_id = $1`, [kept["id"]]))).toMatchObject({ state: REFUSED.restricted });
        expect(await refusal(pool.query(`TRUNCATE ${table} CASCADE`))).toMatchObject({ state: REFUSED.restricted });
      }
    });
  });

  it("keeps a venue's terms once, never as empty words", async () => {
    const terms = (words: string | null): Promise<Row> => write("venue_contract_terms", { venue_id: f.venueId, terms: words, updated_by: randomUUID() });
    expect(await refusal(terms("  "))).toEqual({ state: REFUSED.check, by: "venue_contract_terms_terms_check" });
    expect(await refusal(terms("x".repeat(20_001)))).toEqual({ state: REFUSED.check, by: "venue_contract_terms_terms_check" });
    expect(await refusal(terms(null))).toBeNull();
    expect(await refusal(terms("Pay in full 28 days before."))).toMatchObject({ state: REFUSED.unique });
  });

  it("keeps how and when an acceptance came only on a line that is one, and both or neither", async () => {
    const line = (change: Row): Promise<Row> => write("proposal_status_history", { proposal_id: f.proposalId, from_status: "sent", to_status: "accepted", ...change });
    const by = "proposal_status_history_accepted_check";
    expect(await refusal(line({ accepted_how: "phone", accepted_on: "2026-12-23" }))).toBeNull();
    expect(await refusal(line({}))).toBeNull();
    expect(await refusal(line({ accepted_how: "phone" }))).toEqual({ state: REFUSED.check, by });
    expect(await refusal(line({ accepted_how: "carrier pigeon", accepted_on: "2026-12-23" }))).not.toBeNull();
    expect(await refusal(line({ to_status: "declined", accepted_how: "phone", accepted_on: "2026-12-23" }))).toEqual({ state: REFUSED.check, by });
    expect(await refusal(line({ accepted_how: "in_person", accepted_on: "2999-01-01" }))).toEqual({ state: REFUSED.check, by });
  });
});
