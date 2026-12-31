import { getTableColumns, type Table } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { BILLING_ADDRESS_MAX, BILL_CONTACT_MAX, COMPANY_NUMBER_MAX, LEGAL_NAME_MAX, VAT_BASES, VAT_TREATMENTS } from "@omnitwin/types";
import { pricingRules, quoteLineItems, quotes, venueBillingDetails } from "../db/schema.js";
import { migrationText, sqlWithoutComments } from "./migration-text.js";

// ---------------------------------------------------------------------------
// The words of the migration that keeps a venue's billing details and leaves
// room for VAT on a price, a quote and its lines (T-1162): what it makes, and
// that it says nothing for anybody. A database that has it already does not
// run it again, so a change made here is seen here first. How the tables behave
// is held on PostgreSQL in venue-billing-table-postgres.test.ts. Found through
// the journal by the stable half of its tag, so that it can be renumbered.
// ---------------------------------------------------------------------------

/** Each statement on one line, without its comments. */
async function statements(): Promise<readonly string[]> {
  const text = (await migrationText("_venue_billing")).replaceAll("\r\n", "\n");
  return text.split("--> statement-breakpoint").map((one) => sqlWithoutComments(one).replace(/\s+/gu, " ").trim()).filter((one) => one !== "");
}
const listed = (words: readonly string[]): string => `(${words.map((word) => `'${word}'`).join(", ")})`;

describe("the migration of the venue's billing details", () => {
  it("makes one table, adds to three, says nothing for any venue, and waits a bounded time for its locks", async () => {
    const all = await statements();
    expect(all.map((one) => one.replace(/ (?:\(|ADD ).+$/u, ""))).toEqual([
      "SET LOCAL lock_timeout = '5s';", 'CREATE TABLE "venue_billing_details"',
      'ALTER TABLE "pricing_rules"', 'ALTER TABLE "quotes"', 'ALTER TABLE "quote_line_items"', "SET LOCAL lock_timeout TO DEFAULT;",
    ]);
  });

  it("makes the table as the schema declares it, column for column", async () => {
    const made = (await statements())[1] ?? "";
    const columns = [...made.matchAll(/[(,] "([a-z_]+)" (?:uuid|integer|varchar|text\[\]|timestamp)([^,]*)/gu)]
      .map((found) => ({ name: found[1], required: /\bNOT NULL\b/u.test(found[2] ?? "") }));
    expect(columns).toEqual(Object.values(getTableColumns(venueBillingDetails)).map((column) => ({ name: column.name, required: column.notNull })));
  });

  it("leaves every new column of a price, a quote and a line empty, as the schema reads it", async () => {
    const [, , prices = "", quoted = "", lines = ""] = await statements();
    const added = (text: string): readonly (readonly string[])[] => [...text.matchAll(/ADD COLUMN "([a-z_]+)" ([^,;]+)/gu)].map((found) => [found[1] ?? "", found[2] ?? ""]);
    const declared = (table: Table): readonly (readonly string[])[] => Object.values(getTableColumns(table)).filter((column) => column.name.startsWith("vat_"))
      .map((column) => [column.name, column.notNull || column.hasDefault ? "not empty" : column.getSQLType()]);
    expect(added(prices)).toEqual(declared(pricingRules));
    expect(added(quoted)).toEqual(declared(quotes));
    expect(added(lines)).toEqual(declared(quoteLineItems));
  });

  it("holds the words and the lengths that the page and the route hold", async () => {
    const all = (await statements()).join(" ");
    expect(all.match(/_treatment", 'standard'\) IN \([^)]+\)/gu)).toEqual(Array.from({ length: 3 }, () => `_treatment", 'standard') IN ${listed(VAT_TREATMENTS)}`));
    expect(all.match(/_basis", 'not_registered'\) IN \([^)]+\)/gu)).toEqual(Array.from({ length: 2 }, () => `_basis", 'not_registered') IN ${listed(VAT_BASES)}`));
    for (const [column, max] of [["legal_name", LEGAL_NAME_MAX], ["billing_address", BILLING_ADDRESS_MAX], ["company_number", COMPANY_NUMBER_MAX], ["bill_contact", BILL_CONTACT_MAX]] as const) {
      expect(all).toContain(`"${column}" varchar(${String(max)}),`);
    }
  });
});
