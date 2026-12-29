import { getTableColumns, getTableName } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { bookingConfirmations, venueConfirmRules } from "../db/schema.js";
import { migrationText, sqlWithoutComments } from "./migration-text.js";

// ---------------------------------------------------------------------------
// The words of the migration that keeps a venue's rule and what each
// confirmation rested on (T-1116): what it makes, whom it gives a rule, and
// what its triggers let through. A database that has it already does not run
// it again, so a change made here is seen here first. How the tables behave is
// held on PostgreSQL in confirm-rule-table-postgres.test.ts. Found through the
// journal by the stable half of its tag, so that it can be renumbered.
// ---------------------------------------------------------------------------

/** Each statement on one line, without its comments. */
async function statements(): Promise<readonly string[]> {
  const text = (await migrationText("_confirm_rule")).replaceAll("\r\n", "\n");
  return text.split("--> statement-breakpoint").map((one) => sqlWithoutComments(one).replace(/\s+/gu, " ").trim()).filter((one) => one !== "");
}

/** The one statement that makes what is named. */
async function making(what: string): Promise<string> {
  const found = (await statements()).filter((one) => one.startsWith(`CREATE ${what}`));
  expect(found, what).toHaveLength(1);
  return found.join("");
}

describe("the migration of the venue's rule for confirming", () => {
  it("makes the two tables as the schema declares them, column for column", async () => {
    for (const table of [venueConfirmRules, bookingConfirmations]) {
      const made = await making(`TABLE "${getTableName(table)}"`);
      const columns = [...made.matchAll(/[(,] "([a-z_]+)" (?:uuid|boolean|integer|jsonb|varchar|timestamp)([^,]*)/gu)]
        .map((found) => ({ name: found[1], required: /\bNOT NULL\b/u.test(found[2] ?? "") }));
      expect(columns).toEqual(Object.values(getTableColumns(table)).map((column) => ({ name: column.name, required: column.notNull })));
    }
  });

  it("gives no venue a rule, touches no row and no table of today, and waits a bounded time for its locks", async () => {
    const all = await statements();
    const kinds = all.map((one) => /^(?:CREATE (?:TABLE|INDEX|FUNCTION|TRIGGER)|SET LOCAL lock_timeout)\b/u.exec(one)?.[0] ?? one);
    expect([...new Set(kinds)].sort()).toEqual(["CREATE FUNCTION", "CREATE INDEX", "CREATE TABLE", "CREATE TRIGGER", "SET LOCAL lock_timeout"]);
    expect([all[0], all.at(-1)]).toEqual(["SET LOCAL lock_timeout = '5s';", "SET LOCAL lock_timeout TO DEFAULT;"]);
  });

  it("refuses to change, delete or empty what a booking was confirmed on, for every row", async () => {
    const triggers = (await statements()).filter((one) => one.startsWith("CREATE TRIGGER")).map((one) => one.slice(one.indexOf(" BEFORE ") + 1));
    // A WHEN, or a trigger for some columns alone, would leave a way past it.
    expect(triggers).toEqual([
      'BEFORE UPDATE ON "booking_confirmations" FOR EACH ROW EXECUTE FUNCTION "booking_confirmations_guard_update"();',
      'BEFORE DELETE ON "booking_confirmations" FOR EACH ROW EXECUTE FUNCTION "booking_confirmations_deny_removal"();',
      'BEFORE TRUNCATE ON "booking_confirmations" FOR EACH STATEMENT EXECUTE FUNCTION "booking_confirmations_deny_removal"();',
    ]);
    const removal = await making('FUNCTION "booking_confirmations_deny_removal"');
    expect(removal).toMatch(/ BEGIN RAISE EXCEPTION '[^']+' USING ERRCODE = 'restrict_violation'; END; \$\$;$/u);
  });

  it("lets one change through, that takes the reason out and leaves all the rest as it was", async () => {
    const guard = await making('FUNCTION "booking_confirmations_guard_update"');
    expect(guard).toContain("words CONSTANT text[] := ARRAY['exception_reason', 'reason_removed_at'];");
    const letThrough = [...guard.matchAll(/ IF (.+?) THEN RETURN NEW; END IF;/gu)].map((found) => found[1]);
    expect(letThrough).toEqual([
      "to_jsonb(NEW) = to_jsonb(OLD)",
      'OLD."exception_reason" IS NOT NULL AND NEW."reason_removed_at" IS NOT NULL AND (to_jsonb(NEW) - words) = (to_jsonb(OLD) - words)',
    ]);
    expect(guard.match(/RETURN NEW/gu)).toHaveLength(2);
    expect(guard).toMatch(/ END IF; RAISE EXCEPTION '[^']+' USING ERRCODE = 'restrict_violation'; END; \$\$;$/u);
  });
});
