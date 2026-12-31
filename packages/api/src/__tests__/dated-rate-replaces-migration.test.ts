import { getTableColumns } from "drizzle-orm";
import { getTableConfig } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import { pricingRules } from "../db/schema.js";
import { migrationText, sqlWithoutComments } from "./migration-text.js";

// ---------------------------------------------------------------------------
// The words of the migration that keeps what a dated rate takes the place of
// (T-947): what it adds, to which table, and that it writes one thing alone. A
// database that has it already does not run it again, so a change made here is
// seen here first. Which rates it writes, what the columns hold and that no
// price moves are proved on PostgreSQL in
// dated-rate-replaces-migration-postgres.test.ts. Found through the journal by
// the stable half of its tag, so that it can be renumbered.
// ---------------------------------------------------------------------------

/** Each statement on one line, without its comments. */
async function statements(): Promise<readonly string[]> {
  const text = (await migrationText("_dated_rate_replaces")).replaceAll("\r\n", "\n");
  return text.split("--> statement-breakpoint").map((one) => sqlWithoutComments(one).replace(/\s+/gu, " ").trim()).filter((one) => one !== "");
}

describe("the migration of what a dated rate takes the place of", () => {
  it("adds to the price list alone, writes it once, and waits a bounded time for its lock", async () => {
    const all = await statements();
    expect(all).toHaveLength(5);
    expect(all[0]).toBe("SET LOCAL lock_timeout = '5s';");
    expect(all[1]).toMatch(/^ALTER TABLE "pricing_rules" ADD COLUMN/u);
    expect(all[2]).toMatch(/^ALTER TABLE "pricing_rules" ADD CONSTRAINT/u);
    expect(all[3]).toMatch(/^WITH "listed" AS .* UPDATE "pricing_rules" SET "replaces_kind" = 'rate', "replaces_rule_id" = "certain"\."made_for" FROM "certain" WHERE "pricing_rules"\."id" = "certain"\."id";$/u);
    expect(all[4]).toBe("SET LOCAL lock_timeout TO DEFAULT;");
    expect(all.join(" ")).not.toMatch(/\b(?:INSERT INTO|DELETE FROM|DROP |TRUNCATE|"updated_at"|"quotes"|"quote_line_items"|"proposal)/u);
  });

  it("adds each column empty, as the schema reads it", async () => {
    const added = [...((await statements())[1] ?? "").matchAll(/ADD COLUMN "([a-z_]+)" ([^,;]+)/gu)].map((found) => [found[1], found[2]]);
    const declared = Object.values(getTableColumns(pricingRules)).filter((column) => column.name.startsWith("replaces_"))
      .map((column) => [column.name, column.notNull || column.hasDefault ? "not empty" : column.getSQLType()]);
    expect(added).toEqual(declared);
    expect(added).toHaveLength(2);
  });

  it("holds each rule under the name that the schema gives it", async () => {
    const made = [...(await statements()).join(" ").matchAll(/ADD CONSTRAINT "(\w+)"/gu)].map((found) => found[1] ?? "").sort();
    const config = getTableConfig(pricingRules);
    const declared = [
      ...config.uniqueConstraints.map((one) => one.name ?? ""),
      ...config.foreignKeys.map((one) => one.getName()).filter((name) => name.includes("replaces")),
      ...config.checks.map((one) => one.name).filter((name) => name.includes("replaces")),
    ].sort();
    expect(made).toEqual(declared);
    expect(made).toEqual(["pricing_rules_id_venue_unique", "pricing_rules_replaces_check", "pricing_rules_replaces_venue_fk"]);
  });
});
