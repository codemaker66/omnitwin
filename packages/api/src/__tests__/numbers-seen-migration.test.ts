import { getTableColumns, type Table } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { DEPARTMENT_NAME_MAX, NUMBER_DEPARTMENTS_MAX } from "@omnitwin/types";
import { eventNumbersTold, venueNumbersTold } from "../db/schema.js";
import { migrationText, sqlWithoutComments } from "./migration-text.js";

// ---------------------------------------------------------------------------
// The words of the migration that keeps who knows an event's guest numbers
// (T-1160): what it makes, and that it names no department for any venue. A
// database that has it already does not run it again, so a change made here is
// seen here first. How the tables behave is held on PostgreSQL in
// numbers-seen-table-postgres.test.ts. Found through the journal by the stable
// half of its tag, so that it can be renumbered.
// ---------------------------------------------------------------------------

/** Each statement on one line, without its comments. */
async function statements(): Promise<readonly string[]> {
  const text = (await migrationText("_numbers_seen")).replaceAll("\r\n", "\n");
  return text.split("--> statement-breakpoint").map((one) => sqlWithoutComments(one).replace(/\s+/gu, " ").trim()).filter((one) => one !== "");
}
const making = async (table: string): Promise<string> => (await statements()).find((one) => one.startsWith(`CREATE TABLE "${table}"`)) ?? "";

describe("the migration of who knows the numbers", () => {
  it("makes two tables and what guards them, names nobody, and waits a bounded time for its locks", async () => {
    expect((await statements()).map((one) => one.replace(/ (?:\(|RETURNS|BEFORE|ON ").*$/u, ""))).toEqual([
      "SET LOCAL lock_timeout = '5s';",
      'CREATE TABLE "venue_numbers_told"',
      'CREATE TABLE "event_numbers_told"',
      'CREATE INDEX "event_numbers_told_event_idx"',
      'CREATE FUNCTION "event_numbers_told_deny_change"()',
      'CREATE TRIGGER "event_numbers_told_no_change"',
      'CREATE TRIGGER "event_numbers_told_no_truncate"',
      "SET LOCAL lock_timeout TO DEFAULT;",
    ]);
  });

  it.each<[name: string, table: Table]>([["venue_numbers_told", venueNumbersTold], ["event_numbers_told", eventNumbersTold]])("makes %s as the schema declares it, column for column", async (name, table) => {
    const columns = [...(await making(name)).matchAll(/[(,] "([a-z_]+)" [a-z]([^,]*)/gu)]
      .map((found) => ({ name: found[1], required: /\bNOT NULL\b/u.test(found[2] ?? "") }));
    expect(columns).toEqual(Object.values(getTableColumns(table)).map((column) => ({ name: column.name, required: column.notNull })));
  });

  it("holds the bounds that the page and the route hold", async () => {
    const [list, told] = [await making("venue_numbers_told"), await making("event_numbers_told")];
    expect(list).toContain(`jsonb_array_length("departments") <= ${String(NUMBER_DEPARTMENTS_MAX)} `);
    expect(list).toContain(`like_regex "^\\\\S(.{0,${String(DEPARTMENT_NAME_MAX - 2)}}\\\\S)?$"`);
    expect(told).toContain(`"department" varchar(${String(DEPARTMENT_NAME_MAX)}) NOT NULL`);
  });

  it("takes that somebody was told there is no number any more", async () => {
    expect(await making("event_numbers_told")).toContain(`CASE WHEN "kind" = 'told' THEN num_nonnulls("takes_back_id", "takes_back_kind") = 0 ELSE `);
  });

  it("lets nothing that was said be changed, and one row be taken back once", async () => {
    const all = await statements();
    expect(all).toContain('CREATE TRIGGER "event_numbers_told_no_change" BEFORE UPDATE OR DELETE ON "event_numbers_told" FOR EACH ROW EXECUTE FUNCTION "event_numbers_told_deny_change"();');
    expect(all).toContain('CREATE TRIGGER "event_numbers_told_no_truncate" BEFORE TRUNCATE ON "event_numbers_told" FOR EACH STATEMENT EXECUTE FUNCTION "event_numbers_told_deny_change"();');
    expect(await making("event_numbers_told")).toContain('CONSTRAINT "event_numbers_told_taken_back_once" UNIQUE ("takes_back_id")');
  });
});
