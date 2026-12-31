import { getTableColumns } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { ACCOUNT_NAME_MAX } from "@omnitwin/types";
import { venuePayTo, venuePayToRevisions } from "../db/schema.js";
import { migrationText, sqlWithoutComments } from "./migration-text.js";

// ---------------------------------------------------------------------------
// The words of the migration that keeps where a venue's clients pay, and what
// stood there before (T-NNN). A database that has it already does not run it again, so a change made here is
// seen here first. How the tables behave is held on PostgreSQL in
// pay-to-postgres.test.ts. Found through the journal by the stable half of its
// tag, so that it can be renumbered.
// ---------------------------------------------------------------------------

async function statements(): Promise<readonly string[]> {
  const text = (await migrationText("_venue_pay_to")).replaceAll("\r\n", "\n");
  return text.split("--> statement-breakpoint").map((one) => sqlWithoutComments(one).replace(/\s+/gu, " ").trim()).filter((one) => one !== "");
}

describe("the migration of the venue's bank details", () => {
  it("makes two tables, the second with its guards, gives no venue any details, and waits a bounded time for its locks", async () => {
    expect((await statements()).map((one) => one.replace(/ \(.+$/u, "").replace(/\(\) RETURNS.+$| BEFORE .+$/u, ""))).toEqual([
      "SET LOCAL lock_timeout = '5s';", 'CREATE TABLE "venue_pay_to"', 'CREATE TABLE "venue_pay_to_revisions"',
      'CREATE FUNCTION "venue_pay_to_revisions_deny_change"', 'CREATE TRIGGER "venue_pay_to_revisions_no_change"', 'CREATE TRIGGER "venue_pay_to_revisions_no_truncate"',
      "SET LOCAL lock_timeout TO DEFAULT;",
    ]);
  });

  it.each([{ at: 1, table: venuePayTo }, { at: 2, table: venuePayToRevisions }])("makes them as the schema declares them, with room for the longest name that can be saved ($at)", async ({ at, table }) => {
    const made = (await statements())[at] ?? "";
    const columns = [...made.matchAll(/[(,] "([a-z_]+)" (?:uuid|integer|varchar\(\d+\)|timestamp)([^,]*)/gu)].map((found) => ({ name: found[1], required: /\bNOT NULL\b/u.test(found[2] ?? "") }));
    expect(columns).toEqual(Object.values(getTableColumns(table)).map((column) => ({ name: column.name, required: column.notNull })));
    expect(made).toContain(`"account_name" varchar(${String(ACCOUNT_NAME_MAX)}),`);
  });
});
