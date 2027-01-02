import { getTableColumns } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { HOLD_DECIDE_DAYS_MAX, HOLD_NEXT_STEP_MAX } from "@omnitwin/types";
import { venueHoldRules } from "../db/schema.js";
import { migrationText, sqlWithoutComments } from "./migration-text.js";

// ---------------------------------------------------------------------------
// The words of the migration that keeps a venue's rule for a new hold (T-1157):
// what it makes, and that it gives no venue a rule. A database that has it
// already does not run it again, so a change made here is seen here first. How
// the table behaves is held on PostgreSQL in hold-rule-table-postgres.test.ts.
// Found through the journal by the stable half of its tag, so that it can be
// renumbered.
// ---------------------------------------------------------------------------

/** Each statement on one line, without its comments. */
async function statements(): Promise<readonly string[]> {
  const text = (await migrationText("_hold_rule")).replaceAll("\r\n", "\n");
  return text.split("--> statement-breakpoint").map((one) => sqlWithoutComments(one).replace(/\s+/gu, " ").trim()).filter((one) => one !== "");
}

describe("the migration of the venue's rule for a new hold", () => {
  it("makes one table and nothing else, gives no venue a rule, and waits a bounded time for its locks", async () => {
    const all = await statements();
    expect(all.map((one) => one.replace(/ \(.+$/u, ""))).toEqual(["SET LOCAL lock_timeout = '5s';", 'CREATE TABLE "venue_hold_rules"', "SET LOCAL lock_timeout TO DEFAULT;"]);
  });

  it("makes it as the schema declares it, column for column", async () => {
    const made = (await statements())[1] ?? "";
    const columns = [...made.matchAll(/[(,] "([a-z_]+)" (?:uuid|boolean|integer|varchar|timestamp)([^,]*)/gu)]
      .map((found) => ({ name: found[1], required: /\bNOT NULL\b/u.test(found[2] ?? "") }));
    expect(columns).toEqual(Object.values(getTableColumns(venueHoldRules)).map((column) => ({ name: column.name, required: column.notNull })));
  });

  it("holds the bounds that the page and the route hold", async () => {
    const made = (await statements())[1] ?? "";
    expect(made).toContain(`CHECK ("decide_days" BETWEEN 1 AND ${String(HOLD_DECIDE_DAYS_MAX)})`);
    expect(made).toContain(`"next_step" varchar(${String(HOLD_NEXT_STEP_MAX)}),`);
  });
});
