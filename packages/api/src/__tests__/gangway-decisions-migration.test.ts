import { getTableColumns } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { GANGWAY_DECISIONS, GANGWAY_NOTE_MAX, GANGWAY_PLACE_ID_MAX } from "@omnitwin/types";
import { gangwayDecisions } from "../db/schema.js";
import { migrationText, sqlWithoutComments } from "./migration-text.js";

// ---------------------------------------------------------------------------
// The words of the migration that keeps what the venue decided on a tight
// gangway (T-1164): what it makes, and that it touches nothing that stands. A
// database that has it already does not run it again, so a change made here is
// seen here first. How the table behaves is held on PostgreSQL in
// gangway-decisions-table-postgres.test.ts. Found through the journal by the
// stable half of its tag, so that it can be renumbered.
// ---------------------------------------------------------------------------

/** Each statement on one line, without its comments. */
async function statements(): Promise<readonly string[]> {
  const text = (await migrationText("_gangway_decisions")).replaceAll("\r\n", "\n");
  return text.split("--> statement-breakpoint").map((one) => sqlWithoutComments(one).replace(/\s+/gu, " ").trim()).filter((one) => one !== "");
}

describe("the migration of the venue's decisions on tight gangways", () => {
  it("makes one table with its guards and nothing else, and waits a bounded time for its locks", async () => {
    const all = await statements();
    expect(all.map((one) => /^(?:SET LOCAL.+|CREATE \w+ "[a-z_]+")/u.exec(one)?.[0])).toEqual([
      "SET LOCAL lock_timeout = '5s';",
      'CREATE TABLE "gangway_decisions"',
      'CREATE FUNCTION "gangway_decisions_follow_on"',
      'CREATE TRIGGER "gangway_decisions_follow_on"',
      'CREATE FUNCTION "gangway_decisions_guard_update"',
      'CREATE TRIGGER "gangway_decisions_guard_update"',
      'CREATE FUNCTION "gangway_decisions_deny_removal"',
      'CREATE TRIGGER "gangway_decisions_no_delete"',
      'CREATE TRIGGER "gangway_decisions_no_truncate"',
      "SET LOCAL lock_timeout TO DEFAULT;",
    ]);
    // Nothing of a plan, an approval or a frozen version is written, by this file or by what it makes.
    expect(all.join("\n")).not.toMatch(/\b(?:ALTER TABLE|INSERT INTO|DELETE FROM|UPDATE "|DROP )/u);
  });

  it("makes it as the schema declares it, column for column", async () => {
    const made = (await statements())[1] ?? "";
    const columns = [...made.matchAll(/[(,] "([a-z_]+)" (?:uuid|integer|varchar|text|timestamp|double precision)([^,]*)/gu)]
      .map((found) => ({ name: found[1], required: /\bNOT NULL\b/u.test(found[2] ?? "") }));
    expect(columns).toEqual(Object.values(getTableColumns(gangwayDecisions)).map((column) => ({ name: column.name, required: column.notNull })));
  });

  it("holds each rule under the name that a refusal is known by", async () => {
    const made = (await statements())[1] ?? "";
    expect([...made.matchAll(/CONSTRAINT "gangway_decisions_(\w+)" (UNIQUE \([^)]+\)|CHECK)/gu)].map((found) => `${found[1] ?? ""}: ${found[2] ?? ""}`)).toEqual([
      'number_unique: UNIQUE ("configuration_id", "number")',
      'press_unique: UNIQUE ("venue_id", "press_key", "place_id")',
      "number_check: CHECK", "place_check: CHECK", "width_check: CHECK", "decision_check: CHECK", "why_check: CHECK", "note_check: CHECK",
    ]);
  });

  it("holds the bounds and the words that the desk and the route hold", async () => {
    const made = (await statements())[1] ?? "";
    expect(made).toContain(`CHECK ("decision" IN (${GANGWAY_DECISIONS.map((one) => `'${one}'`).join(", ")}))`);
    expect(made).toContain(`CHECK (char_length("note") <= ${String(GANGWAY_NOTE_MAX)} AND`);
    expect(made).toContain(`"place_id" varchar(${String(GANGWAY_PLACE_ID_MAX)})`);
  });
});
