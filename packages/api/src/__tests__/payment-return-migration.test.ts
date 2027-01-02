import { getTableConfig } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import { depositPayments, payments } from "../db/schema.js";
import { migrationText, sqlWithoutComments } from "./migration-text.js";

// ---------------------------------------------------------------------------
// The words of the migration that lets money given back name its payment
// (T-NNN). A database that has it already does not run it again, so a change
// made here is seen here first. How the columns behave is held on PostgreSQL
// in payments-table-postgres.test.ts. Found through the journal by the stable
// half of its tag, so that it can be renumbered.
// ---------------------------------------------------------------------------

async function statements(): Promise<readonly string[]> {
  const text = (await migrationText("_payment_return_names_its_payment")).replaceAll("\r\n", "\n");
  return text.split("--> statement-breakpoint").map((one) => sqlWithoutComments(one).replace(/\s+/gu, " ").trim()).filter((one) => one !== "");
}

describe("the migration that lets money given back name its payment", () => {
  it("adds to two tables, writes and removes nothing, and waits a bounded time for its locks", async () => {
    const made = await statements();
    expect(made.map((one) => one.replace(/ ADD .+$/u, ""))).toEqual([
      "SET LOCAL lock_timeout = '5s';", 'ALTER TABLE "deposit_payments"', 'ALTER TABLE "payments"', 'ALTER TABLE "payments"', "SET LOCAL lock_timeout TO DEFAULT;",
    ]);
    // No answer is written for anybody: not by a statement, and not by a default.
    expect(made.join(" ")).not.toMatch(/\b(?:UPDATE|INSERT|DELETE|DROP|TRIGGER|DEFAULT (?!;)|SET NOT NULL)\b/u);
  });

  it("adds three columns that can be empty, as the schema declares them", async () => {
    const added = [...(await statements()).join(" ").matchAll(/ADD COLUMN "([a-z_]+)" ([a-z]+(?:\(\d+\))?)([^,]*)/gu)].map((found) => [found[1], found[2], found[3]?.trim()]);
    const declared = getTableConfig(payments).columns.filter((column) => column.name.startsWith("returns_"));
    expect(added).toEqual(declared.map((column) => [column.name, column.getSQLType(), column.notNull ? "NOT NULL" : ""]));
    expect(added).toHaveLength(3);
  });

  it("lets only money given back name a payment, one and no more, and one by card only beside its deposit", async () => {
    expect((await statements()).join(" ")).toContain(`ADD CONSTRAINT "payments_returns_check" CHECK ( ${[
      `CASE WHEN "kind" = 'given_back'`,
      `THEN num_nonnulls("returns_id", "returns_card_id") <= 1`,
      `AND num_nonnulls("returns_id", "returns_kind") IN (0, 2)`,
      `AND coalesce("returns_kind", 'received') = 'received'`,
      `AND ("returns_card_id" IS NULL OR "deposit_request_id" IS NOT NULL)`,
      `ELSE num_nonnulls("returns_id", "returns_kind", "returns_card_id") = 0`,
      "END);",
    ].join(" ")}`);
  });

  it("gives its keys and its unique rules the names and the columns that the schema gives them", async () => {
    const text = (await statements()).join(" ");
    const list = (columns: readonly { readonly name: string }[]): string => `(${columns.map(({ name }) => `"${name}"`).join(", ")})`;
    const mine = [...getTableConfig(payments).foreignKeys].filter((key) => key.getName().startsWith("payments_returns"));
    expect(mine).toHaveLength(2);
    for (const key of mine) {
      const { columns, foreignColumns, foreignTable } = key.reference();
      expect(text).toContain(`ADD CONSTRAINT "${key.getName()}" FOREIGN KEY ${list(columns)} REFERENCES "${getTableConfig(foreignTable).name}"${list(foreignColumns)}`);
    }
    for (const [table, name] of [[payments, "payments_return_target_unique"], [depositPayments, "deposit_payments_return_target_unique"]] as const) {
      const rule = getTableConfig(table).uniqueConstraints.find((one) => one.getName() === name);
      expect(text).toContain(`ADD CONSTRAINT "${name}" UNIQUE ${list(rule?.columns ?? [])}`);
    }
  });
});
