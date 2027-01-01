import { getTableColumns } from "drizzle-orm";
import { getTableConfig } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import { phaseLayoutSnapshots } from "../db/schema.js";
import { migrationText, sqlWithoutComments } from "./migration-text.js";

// ---------------------------------------------------------------------------
// A layout that is kept for an act says which version of its plan it was made
// from. Without the column the page could only say that some version was chosen
// once. What is written there, and what is told of a row that has none, is
// shown on PostgreSQL in plan-acts-postgres.test.ts, which skips itself without
// a database. Found through the journal by the stable half of its tag.
// ---------------------------------------------------------------------------

describe("migration acts_name_their_version", () => {
  it("adds the one column with its check, says nothing of the rows there are, and waits a bounded time for its lock", async () => {
    const statements = (await migrationText("_acts_name_their_version")).split("--> statement-breakpoint").map((statement) => sqlWithoutComments(statement).trim().replace(/\s+/gu, " "));
    expect(statements).toEqual([
      "SET LOCAL lock_timeout = '5s';",
      "ALTER TABLE \"phase_layout_snapshots\" ADD COLUMN \"plan_revision\" integer CONSTRAINT \"phase_layout_snapshots_plan_revision_check\" CHECK (\"plan_revision\" >= 1);",
      "SET LOCAL lock_timeout TO DEFAULT;",
    ]);
  });

  it("the code has the same column, and a row may stand without it", () => {
    const column = getTableColumns(phaseLayoutSnapshots).planRevision;
    expect([column.name, column.notNull, column.hasDefault]).toEqual(["plan_revision", false, false]);
    expect(getTableConfig(phaseLayoutSnapshots).checks.map((one) => one.name)).toContain("phase_layout_snapshots_plan_revision_check");
  });
});
