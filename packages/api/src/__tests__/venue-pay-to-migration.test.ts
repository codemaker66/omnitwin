import { getTableColumns } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { ACCOUNT_NAME_MAX } from "@omnitwin/types";
import { venuePayTo } from "../db/schema.js";
import { migrationText, sqlWithoutComments } from "./migration-text.js";

// ---------------------------------------------------------------------------
// The words of the migration that keeps where a venue's clients pay (T-NNN). A
// database that has it already does not run it again, so a change made here is
// seen here first. How the table behaves is held on PostgreSQL in
// pay-to-postgres.test.ts. Found through the journal by the stable half of its
// tag, so that it can be renumbered.
// ---------------------------------------------------------------------------

async function statements(): Promise<readonly string[]> {
  const text = (await migrationText("_venue_pay_to")).replaceAll("\r\n", "\n");
  return text.split("--> statement-breakpoint").map((one) => sqlWithoutComments(one).replace(/\s+/gu, " ").trim()).filter((one) => one !== "");
}

describe("the migration of the venue's bank details", () => {
  it("makes one table, gives no venue any details, and waits a bounded time for its locks", async () => {
    expect((await statements()).map((one) => one.replace(/ \(.+$/u, ""))).toEqual([
      "SET LOCAL lock_timeout = '5s';", 'CREATE TABLE "venue_pay_to"', "SET LOCAL lock_timeout TO DEFAULT;",
    ]);
  });

  it("makes it as the schema declares it, with room for the longest name that can be saved", async () => {
    const made = (await statements())[1] ?? "";
    const columns = [...made.matchAll(/[(,] "([a-z_]+)" (?:uuid|integer|varchar\(\d+\)|timestamp)([^,]*)/gu)].map((found) => ({ name: found[1], required: /\bNOT NULL\b/u.test(found[2] ?? "") }));
    expect(columns).toEqual(Object.values(getTableColumns(venuePayTo)).map((column) => ({ name: column.name, required: column.notNull })));
    expect(made).toContain(`"account_name" varchar(${String(ACCOUNT_NAME_MAX)}),`);
  });
});
