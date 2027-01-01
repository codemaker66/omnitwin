import { getTableColumns } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { BILL_TO_MAX } from "@omnitwin/types";
import { proposalBillTo } from "../db/schema.js";
import { migrationText, sqlWithoutComments } from "./migration-text.js";

// ---------------------------------------------------------------------------
// The words of the migration that keeps whom an accepted proposal's invoices
// are made out to (T-NNN). A database that has it already does not run it
// again, so a change made here is seen here first. How the table behaves is
// held on PostgreSQL in bill-to-postgres.test.ts. Found through the journal by
// the stable half of its tag, so that it can be renumbered.
// ---------------------------------------------------------------------------

async function statements(): Promise<readonly string[]> {
  const text = (await migrationText("_proposal_bill_to")).replaceAll("\r\n", "\n");
  return text.split("--> statement-breakpoint").map((one) => sqlWithoutComments(one).replace(/\s+/gu, " ").trim()).filter((one) => one !== "");
}

describe("the migration of whom an invoice is made out to", () => {
  it("makes one table, says nothing for any proposal, and waits a bounded time for its locks", async () => {
    expect((await statements()).map((one) => one.replace(/ \(.+$/u, ""))).toEqual([
      "SET LOCAL lock_timeout = '5s';", 'CREATE TABLE "proposal_bill_to"', "SET LOCAL lock_timeout TO DEFAULT;",
    ]);
  });

  it("makes it as the schema declares it, with room for as much as a save may hold", async () => {
    const made = (await statements())[1] ?? "";
    const columns = [...made.matchAll(/[(,] "([a-z_]+)" (?:uuid|integer|varchar\(\d+\)|timestamp)([^,]*)/gu)].map((found) => ({ name: found[1], required: /\bNOT NULL\b/u.test(found[2] ?? "") }));
    expect(columns).toEqual(Object.values(getTableColumns(proposalBillTo)).map((column) => ({ name: column.name, required: column.notNull })));
    for (const [name, max] of Object.entries(BILL_TO_MAX)) expect(made).toContain(`"${name}" varchar(${String(max)})`);
  });

  it("lets a row hold its words, or the mark of when and for what they were taken out, and never both", async () => {
    const made = (await statements())[1] ?? "";
    expect(made).toContain('"cleared_for" IS NULL AND "name" IS NOT NULL AND "address" IS NOT NULL AND "given_by" IS NOT NULL');
    // Every column that says something of somebody is empty beside the mark.
    expect(made).toContain('ELSE "cleared_for" IS NOT NULL AND num_nonnulls("name", "address", "reference", "given_by", "updated_by") = 0 END');
    expect(made).toContain("CHECK (\"cleared_for\" IN ('erasure', 'time'))");
  });
});
