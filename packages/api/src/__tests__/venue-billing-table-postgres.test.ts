import { randomUUID } from "node:crypto";
import { getTableConfig, type PgTable } from "drizzle-orm/pg-core";
import type { Pool, QueryResult } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { pricingRules, quoteLineItems, quotes, venueBillingDetails } from "../db/schema.js";
import { sqlStateOf } from "../utils/sql-state.js";
import { openPaymentsDatabase, paymentsTestUrl, seedAcceptedProposal, type AcceptedProposalFixture } from "./helpers/payments-db.js";

// ---------------------------------------------------------------------------
// A venue's billing details, and the VAT of a price, a quote and its lines, as
// the migration ships them (T-1162), on migrated PostgreSQL and with no route or
// service in the way: what the database holds by itself, whichever code writes.
// A CHECK lets an empty value through, so each rule is tried with one too.
// ---------------------------------------------------------------------------

type Row = Readonly<Record<string, unknown>>;
type Refusal = { readonly state: string | null; readonly by: string | null } | null;
const CHECK = "23514";

describe.skipIf(paymentsTestUrl === undefined)("the tables of billing details and VAT, on migrated PostgreSQL", () => {
  let pool: Pool;
  let f: AcceptedProposalFixture;

  beforeAll(async () => {
    ({ pool } = await openPaymentsDatabase(`venue_billing_${randomUUID()}`));
  }, 180_000);
  afterAll(async () => { await pool?.end(); });
  beforeEach(async () => { f = await seedAcceptedProposal(pool); });

  const write = (table: string, row: Row): Promise<QueryResult<{ id: string }>> => {
    const names = Object.keys(row);
    return pool.query<{ id: string }>(`INSERT INTO ${table} (${names.join(", ")}) VALUES (${names.map((_name, index) => `$${String(index + 1)}`).join(", ")})
      RETURNING ${table === "venue_billing_details" ? "venue_id" : "id"} AS id`, Object.values(row));
  };
  /** The state and the constraint PostgreSQL refused with; null when it did not. */
  async function refusal(work: Promise<QueryResult>): Promise<Refusal> {
    try {
      await work;
      return null;
    } catch (error) {
      const by = error instanceof Error && "constraint" in error && typeof error.constraint === "string" ? error.constraint : null;
      return { state: sqlStateOf(error) ?? null, by };
    }
  }

  it.each<[name: string, table: PgTable]>([
    ["venue_billing_details", venueBillingDetails], ["pricing_rules", pricingRules], ["quotes", quotes], ["quote_line_items", quoteLineItems],
  ])("%s has the columns the code reads, with their types and which of them can be empty", async (name, table) => {
    const { rows } = await pool.query<{ name: string; type: string; empty: boolean }>(
      `SELECT attname AS name, format_type(atttypid, atttypmod) AS type, NOT attnotnull AS empty
       FROM pg_attribute WHERE attrelid = $1::regclass AND attnum > 0 AND NOT attisdropped ORDER BY attname`, [name]);
    const typed = (type: string): string => type.replace(/^varchar\((\d+)\)$/u, "character varying($1)").replace(/^time$/u, "time without time zone").replaceAll(", ", ",");
    expect(rows).toEqual(getTableConfig(table).columns
      .map((column) => ({ name: column.name, type: typed(column.getSQLType()), empty: !column.notNull }))
      .sort((a, b) => (a.name < b.name ? -1 : 1)));
  });

  describe("a venue's details", () => {
    const EMPTY: Row = { vat_basis: null, vat_number: null, usual_vat_treatment: null, whole_booking_occasions: [] };
    const details = (change: Row = {}): Row => ({
      venue_id: f.venueId, legal_name: "Example Rooms Ltd", billing_address: "1 Example Street\nGlasgow", company_number: "SC123456", bill_contact: "bills@venue.example",
      vat_basis: "included", vat_number: "GB123456789", usual_vat_treatment: "standard", whole_booking_occasions: ["wedding"], updated_by: randomUUID(), ...change,
    });
    const keep = (change: Row = {}): Promise<Refusal> => refusal(write("venue_billing_details", details(change)));

    it("are none until somebody writes them, one row for each venue, counted from 1, and gone with it", async () => {
      expect((await pool.query("SELECT 1 FROM venue_billing_details WHERE venue_id = $1", [f.venueId])).rows).toEqual([]);
      expect(await keep()).toBeNull();
      expect(await keep()).toEqual({ state: "23505", by: "venue_billing_details_pkey" });
      expect(await keep({ venue_id: f.otherVenueId })).toBeNull();
      const { rows } = await pool.query("SELECT revision, vat_basis_changed_at FROM venue_billing_details WHERE venue_id = $1", [f.venueId]);
      expect(rows).toEqual([{ revision: 1, vat_basis_changed_at: null }]);
      const venueId = randomUUID();
      await pool.query("INSERT INTO venues (id, name, slug, address) SELECT $1, 'A venue', $2, address FROM venues WHERE id = $3", [venueId, `vb-${venueId.slice(0, 8)}`, f.venueId]);
      await write("venue_billing_details", details({ venue_id: venueId }));
      await pool.query("DELETE FROM venues WHERE id = $1", [venueId]);
      expect((await pool.query("SELECT 1 FROM venue_billing_details WHERE venue_id = $1", [venueId])).rows).toEqual([]);
    });

    it.each<[what: string, change: Row]>([
      ["prices before VAT", { vat_basis: "added" }],
      ["no occasion", { whole_booking_occasions: [] }],
      ["a branch's number", { vat_number: "GB123456789001" }],
      ["a usual VAT that comes to nothing", { usual_vat_treatment: "exempt" }],
      ["a venue that is not registered", { ...EMPTY, vat_basis: "not_registered" }],
      ["a venue that has not said", EMPTY],
      ["nothing on paper", { legal_name: null, billing_address: null, company_number: null, bill_contact: null }],
    ])("keep %s", async (_what, change) => {
      expect(await keep(change)).toBeNull();
    });

    it.each<[what: string, change: Row, by: string]>([
      ["a name of nothing", { legal_name: "" }, "words"],
      ["a name of blanks", { legal_name: "  " }, "words"],
      ["an address of blanks", { billing_address: " \n\t " }, "words"],
      ["a company number of blanks", { company_number: "  " }, "words"],
      ["a contact of nothing", { bill_contact: "" }, "words"],
      ["a basis there is not", { vat_basis: "both" }, "(?:basis|registered|occasions)"],
      ["a basis of nothing", { ...EMPTY, vat_basis: "" }, "basis"],
      ["no basis, and the rest of a registered venue", { vat_basis: null, whole_booking_occasions: [] }, "registered"],
      ["a registered venue without a number", { vat_number: null }, "registered"],
      ["a registered venue without a usual VAT", { usual_vat_treatment: null }, "registered"],
      ["a registered venue with neither", { vat_number: null, usual_vat_treatment: null }, "registered"],
      ["a venue not registered with a number", { ...EMPTY, vat_basis: "not_registered", vat_number: "GB123456789" }, "registered"],
      ["a venue not registered with a usual VAT", { ...EMPTY, vat_basis: "not_registered", usual_vat_treatment: "zero" }, "registered"],
      ["a venue not registered with occasions", { ...EMPTY, vat_basis: "not_registered", whole_booking_occasions: ["wedding"] }, "occasions"],
      ["a venue that has not said with occasions", { ...EMPTY, whole_booking_occasions: ["wedding"] }, "occasions"],
      ["an occasion that is empty", { whole_booking_occasions: ["wedding", null] }, "occasions"],
      ["a number of eight digits", { vat_number: "GB12345678" }, "number"],
      ["a number of ten digits", { vat_number: "GB1234567890" }, "number"],
      ["a number with blanks", { vat_number: "GB 123456789" }, "number"],
      ["a number in small letters", { vat_number: "gb123456789" }, "number"],
      ["a number of nothing", { vat_number: "" }, "number"],
      ["a usual VAT there is not", { usual_vat_treatment: "20%" }, "usual"],
      ["a count that begins at nothing", { revision: 0 }, "revision"],
    ])("refuse %s", async (_what, change, by) => {
      const refused = await keep(change);
      expect(refused?.state).toBe(CHECK);
      expect(refused?.by).toMatch(new RegExp(`^venue_billing_details_${by}_check$`, "u"));
    });

    it("refuse to be written by nobody", async () => {
      expect(await keep({ updated_by: null })).toMatchObject({ state: "23502" });
      expect(await keep({ whole_booking_occasions: null })).toMatchObject({ state: "23502" });
    });
  });

  describe("a price on the list", () => {
    const price = (change: Row = {}): Promise<Refusal> => refusal(write("pricing_rules", { venue_id: f.venueId, name: "Hire", type: "flat_rate", amount: "450.00", ...change }));

    it("says nothing of VAT where the release before writes it, and one of five words where somebody does", async () => {
      expect(await price()).toBeNull();
      expect((await pool.query("SELECT vat_treatment FROM pricing_rules WHERE venue_id = $1", [f.venueId])).rows).toEqual([{ vat_treatment: null }]);
      for (const word of ["standard", "reduced", "zero", "exempt", "outside"]) expect([word, await price({ vat_treatment: word })]).toEqual([word, null]);
      for (const word of ["", "none", "Standard"]) expect([word, await price({ vat_treatment: word })]).toEqual([word, { state: CHECK, by: "pricing_rules_vat_treatment_check" }]);
    });
  });

  describe("a quote", () => {
    const quote = (change: Row = {}): Promise<Refusal> => refusal(write("quotes", { venue_id: f.venueId, name: "Autumn gala", subtotal_minor: 133_000, total_minor: 133_000, ...change }));

    it("says nothing of VAT where the release before writes it, whatever its total", async () => {
      expect(await quote()).toBeNull();
      expect(await quote({ total_minor: 120_000 })).toBeNull();
      expect((await pool.query("SELECT DISTINCT vat_basis, vat_minor FROM quotes WHERE venue_id = $1", [f.venueId])).rows).toEqual([{ vat_basis: null, vat_minor: null }]);
    });

    it.each<[what: string, change: Row]>([
      ["VAT in its prices", { vat_basis: "included", vat_minor: 14_666 }],
      ["VAT added to them", { vat_basis: "added", vat_minor: 17_600, total_minor: 150_600 }],
      ["no VAT to add", { vat_basis: "added", vat_minor: 0 }],
      ["a venue that is not registered", { vat_basis: "not_registered", vat_minor: 0 }],
      ["the largest sum there is", { vat_basis: "included", vat_minor: 0, subtotal_minor: 2_147_483_647, total_minor: 2_147_483_647 }],
    ])("keeps %s", async (_what, change) => {
      expect(await quote(change)).toBeNull();
    });

    it.each<[what: string, change: Row, by: string]>([
      ["a basis without its VAT", { vat_basis: "included" }, "whole"],
      ["VAT without a basis", { vat_minor: 14_666 }, "whole"],
      ["a basis there is not", { vat_basis: "both", vat_minor: 0 }, "basis"],
      ["a basis of nothing", { vat_basis: "", vat_minor: 0 }, "basis"],
      ["VAT below nothing", { vat_basis: "included", vat_minor: -1 }, "amount"],
      ["VAT of a venue that is not registered", { vat_basis: "not_registered", vat_minor: 1 }, "amount"],
      ["VAT added that the total does not have", { vat_basis: "added", vat_minor: 17_600 }, "total"],
      ["VAT in its prices put on the total too", { vat_basis: "included", vat_minor: 14_666, total_minor: 147_666 }, "total"],
      ["another total at a venue that is not registered", { vat_basis: "not_registered", vat_minor: 0, total_minor: 133_001 }, "total"],
      ["a sum past the largest there is", { vat_basis: "added", vat_minor: 1, subtotal_minor: 2_147_483_647, total_minor: 2_147_483_647 }, "total"],
    ])("refuses %s", async (_what, change, by) => {
      expect(await quote(change)).toEqual({ state: CHECK, by: `quotes_vat_${by}_check` });
    });
  });

  describe("a line of a quote", () => {
    let quoteId = "";
    beforeEach(async () => {
      quoteId = (await write("quotes", { venue_id: f.venueId, name: "Autumn gala" })).rows[0]?.id ?? "";
    });
    /** One of its lines at this price, with this VAT: a treatment, a rate and what it comes to. */
    const line = (price: number, vat: readonly [unknown, unknown, unknown] | null): Promise<Refusal> => refusal(write("quote_line_items", {
      quote_id: quoteId, description: "Lunch", quantity: 1, unit_amount_minor: price, line_total_minor: price,
      ...(vat === null ? {} : { vat_treatment: vat[0], vat_rate_bp: vat[1], vat_minor: vat[2] }),
    }));

    it("says nothing of VAT where the release before writes it", async () => {
      expect(await line(74_000, null)).toBeNull();
      expect((await pool.query("SELECT vat_treatment, vat_rate_bp, vat_minor FROM quote_line_items WHERE quote_id = $1", [quoteId])).rows)
        .toEqual([{ vat_treatment: null, vat_rate_bp: null, vat_minor: null }]);
    });

    it.each<[what: string, price: number, vat: readonly [string, number, number]]>([
      ["20% in its price", 74_000, ["standard", 2000, 12_333]],
      ["20% on its price", 74_000, ["standard", 2000, 14_800]],
      ["5% on its price", 74_000, ["reduced", 500, 3_700]],
      ["the penny a rounding may take below", 1_013, ["standard", 2000, 168]],
      ["the penny a rounding may put above", 1_013, ["standard", 2000, 203]],
      ["20% of nothing", 0, ["standard", 2000, 0]],
      ["20% of the largest sum there is", 2_147_483_647, ["standard", 2000, 429_496_729]],
      ["none at all, each of three ways", 45_000, ["exempt", 0, 0]],
      ["none at all at 0%", 45_000, ["zero", 0, 0]],
      ["none at all outside VAT", 45_000, ["outside", 0, 0]],
    ])("keeps %s", async (_what, price, vat) => {
      expect(await line(price, vat)).toBeNull();
    });

    it.each<[what: string, price: number, vat: readonly [unknown, unknown, unknown], by: string]>([
      ["a treatment alone", 74_000, ["standard", null, null], "(?:whole|rate|amount)"],
      ["a rate alone", 74_000, [null, 2000, null], "whole"],
      ["VAT alone", 74_000, [null, null, 14_800], "whole"],
      ["no rate", 74_000, ["standard", null, 14_800], "(?:whole|rate|amount)"],
      ["no VAT", 74_000, ["exempt", 0, null], "whole"],
      ["a treatment there is not", 74_000, ["vat", 0, 0], "treatment"],
      ["a treatment of nothing", 74_000, ["", 0, 0], "treatment"],
      ["a rate of nothing where there is VAT", 74_000, ["standard", 0, 0], "rate"],
      ["a rate where there is none", 74_000, ["exempt", 2000, 0], "(?:rate|amount)"],
      ["a rate where there is none, on a line of nothing", 0, ["exempt", 2000, 0], "rate"],
      ["a rate below nothing", 74_000, ["standard", -1, 0], "(?:rate|amount)"],
      ["a rate above the whole", 74_000, ["standard", 10_001, 74_000], "rate"],
      ["VAT where there is none", 74_000, ["zero", 0, 1], "amount"],
      ["VAT below nothing", 0, ["standard", 2000, -1], "amount"],
      ["less VAT than the rate gives", 74_000, ["standard", 2000, 12_332], "amount"],
      ["more VAT than the rate gives", 74_000, ["standard", 2000, 14_802], "amount"],
      ["the VAT of another line", 14_000, ["standard", 2000, 14_800], "amount"],
    ])("refuses %s", async (_what, price, vat, by) => {
      const refused = await line(price, vat);
      expect(refused?.state).toBe(CHECK);
      expect(refused?.by).toMatch(new RegExp(`^quote_line_items_vat_${by}_check$`, "u"));
    });
  });
});
