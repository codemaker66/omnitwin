import { getTableColumns } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { SHEET_LINE_NOTE_MAX, SHEET_LINE_QUANTITY_MAX, SHEET_LINE_WHY_MAX } from "@omnitwin/types";
import { sheetLineChanges } from "../db/schema.js";
import { migrationText, sqlWithoutComments } from "./migration-text.js";

// ---------------------------------------------------------------------------
// The words of the migration that keeps the venue's changes of a sheet's lines
// (T-1159): what it makes, and that it touches nothing that stands. A database
// that has it already does not run it again, so a change made here is seen
// here first. How the table behaves is held on PostgreSQL in
// sheet-line-changes-table-postgres.test.ts. Found through the journal by the
// stable half of its tag, so that it can be renumbered.
// ---------------------------------------------------------------------------

/** Each statement on one line, without its comments. */
async function statements(): Promise<readonly string[]> {
  const text = (await migrationText("_sheet_line_changes")).replaceAll("\r\n", "\n");
  return text.split("--> statement-breakpoint").map((one) => sqlWithoutComments(one).replace(/\s+/gu, " ").trim()).filter((one) => one !== "");
}

describe("the migration of the venue's changes of a sheet's lines", () => {
  it("makes one table with its guards and nothing else, and waits a bounded time for its locks", async () => {
    const all = await statements();
    expect(all.map((one) => /^(?:SET LOCAL.+|CREATE \w+ "[a-z_]+")/u.exec(one)?.[0])).toEqual([
      "SET LOCAL lock_timeout = '5s';",
      'CREATE TABLE "sheet_line_changes"',
      'CREATE INDEX "sheet_line_changes_layout_idx"',
      'CREATE INDEX "sheet_line_changes_event_idx"',
      'CREATE FUNCTION "sheet_line_changes_follow_on"',
      'CREATE TRIGGER "sheet_line_changes_follow_on"',
      'CREATE FUNCTION "sheet_line_changes_guard_update"',
      'CREATE TRIGGER "sheet_line_changes_guard_update"',
      'CREATE FUNCTION "sheet_line_changes_deny_removal"',
      'CREATE TRIGGER "sheet_line_changes_no_delete"',
      'CREATE TRIGGER "sheet_line_changes_no_truncate"',
      "SET LOCAL lock_timeout TO DEFAULT;",
    ]);
    // Nothing of a plan, an approval or a frozen sheet is written, by this file or by what it makes.
    expect(all.join("\n")).not.toMatch(/\b(?:ALTER TABLE|INSERT INTO|DELETE FROM|UPDATE "|DROP )/u);
  });

  it("makes it as the schema declares it, column for column", async () => {
    const made = (await statements())[1] ?? "";
    const columns = [...made.matchAll(/[(,] "([a-z_]+)" (?:uuid|boolean|integer|varchar|text|timestamp)([^,]*)/gu)]
      .map((found) => ({ name: found[1], required: /\bNOT NULL\b/u.test(found[2] ?? "") }));
    expect(columns).toEqual(Object.values(getTableColumns(sheetLineChanges)).map((column) => ({ name: column.name, required: column.notNull })));
  });

  it("holds each rule under the name that a refusal is known by", async () => {
    const made = (await statements())[1] ?? "";
    expect([...made.matchAll(/CONSTRAINT "sheet_line_changes_(\w+)" (FOREIGN KEY|UNIQUE \([^)]+\)|CHECK)/gu)].map((found) => `${found[1] ?? ""}: ${found[2] ?? ""}`)).toEqual([
      "event_venue_fk: FOREIGN KEY",
      'number_unique: UNIQUE ("snapshot_id", "event_id", "number")',
      'press_unique: UNIQUE ("venue_id", "press_key")',
      "number_check: CHECK", "row_check: CHECK", "was_check: CHECK", "now_check: CHECK", "something_check: CHECK", "note_check: CHECK",
      "note_length_check: CHECK", "note_from_check: CHECK", "why_check: CHECK", "looked_check: CHECK",
    ]);
  });

  it("holds the bounds that the page and the route hold", async () => {
    const made = (await statements())[1] ?? "";
    expect(made).toContain(`CHECK ("now_quantity" BETWEEN 0 AND ${String(SHEET_LINE_QUANTITY_MAX)})`);
    expect(made).toContain(`CHECK (char_length("note") <= ${String(SHEET_LINE_NOTE_MAX)})`);
    expect(made).toContain(`CHECK (char_length("why") <= ${String(SHEET_LINE_WHY_MAX)} AND`);
  });
});
