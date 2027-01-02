import { getTableColumns } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { SCHEDULE_PARTS_MAX } from "@omnitwin/types";
import { venuePaymentPlans } from "../db/schema.js";
import { migrationText, sqlWithoutComments } from "./migration-text.js";

// ---------------------------------------------------------------------------
// The words of the migration that keeps a venue's usual payments (T-NNN). A
// database that has it already does not run it again, so a change made here is
// seen here first. How the table behaves is held on PostgreSQL in
// payment-plan-postgres.test.ts. Found through the journal by the stable half
// of its tag, so that it can be renumbered.
// ---------------------------------------------------------------------------

async function statements(): Promise<readonly string[]> {
  const text = (await migrationText("_venue_payment_plans")).replaceAll("\r\n", "\n");
  return text.split("--> statement-breakpoint").map((one) => sqlWithoutComments(one).replace(/\s+/gu, " ").trim()).filter((one) => one !== "");
}

describe("the migration of the venue's usual payments", () => {
  it("makes one table, sets nothing for any venue, and waits a bounded time for its locks", async () => {
    expect((await statements()).map((one) => one.replace(/ \(.+$/u, ""))).toEqual([
      "SET LOCAL lock_timeout = '5s';", 'CREATE TABLE "venue_payment_plans"', "SET LOCAL lock_timeout TO DEFAULT;",
    ]);
  });

  it("makes it as the schema declares it, with as many payments as a version may have, and the rest as the last of them", async () => {
    const made = (await statements())[1] ?? "";
    const columns = [...made.matchAll(/[(,] "([a-z_]+)" (?:uuid|integer|jsonb|timestamp)([^,]*)/gu)].map((found) => ({ name: found[1], required: /\bNOT NULL\b/u.test(found[2] ?? "") }));
    expect(columns).toEqual(Object.values(getTableColumns(venuePaymentPlans)).map((column) => ({ name: column.name, required: column.notNull })));
    expect(made).toContain(`BETWEEN 1 AND ${String(SCHEDULE_PARTS_MAX)} ELSE false END AND coalesce("parts" -> -1 -> 'share' ->> 'of' = 'rest', false)))`);
  });
});
