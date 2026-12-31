import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { getTableColumns, getTableName } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import {
  foundryDerivativeRightsReviewsV1,
  foundryDerivativeTermsEvidenceCustodyV1,
} from "../db/schema.js";

const MIGRATION_TAG = "0055_foundry_derivative_rights_custody";
function extractCreatedTableColumns(sql: string, tableName: string): string[] {
  const body = new RegExp(
    `CREATE TABLE "${tableName}" \\(([\\s\\S]*?)\\r?\\n\\);`,
    "u",
  ).exec(sql)?.[1];
  if (body === undefined)
    throw new Error(`Migration does not create table ${tableName}`);
  return [...body.matchAll(/^\s{2}"([^"]+)"\s/gmu)].map(
    (match) => match[1] ?? "",
  );
}

function drizzleColumnNames(
  table:
    | typeof foundryDerivativeTermsEvidenceCustodyV1
    | typeof foundryDerivativeRightsReviewsV1,
): string[] {
  const columns = getTableColumns(table) as Record<string, { name: string }>;
  return Object.values(columns).map((column) => column.name);
}

describe("Foundry derivative-rights custody migration", () => {
  it("creates only the authority-none custody and review tables declared by Drizzle", async () => {
    const sql = await readFile(
      resolve("drizzle", `${MIGRATION_TAG}.sql`),
      "utf8",
    );
    const createdTables = [...sql.matchAll(/^CREATE TABLE "([^"]+)"/gmu)].map(
      (match) => match[1] ?? "",
    );
    const tables = [
      foundryDerivativeTermsEvidenceCustodyV1,
      foundryDerivativeRightsReviewsV1,
    ] as const;
    expect(createdTables).toEqual(tables.map((table) => getTableName(table)));
    for (const table of tables) {
      expect(extractCreatedTableColumns(sql, getTableName(table))).toEqual(
        drizzleColumnNames(table),
      );
    }
  });
});
