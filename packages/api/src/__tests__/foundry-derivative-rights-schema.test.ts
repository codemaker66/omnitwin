import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import {
  foundryUsdNumberToMicroUsd,
  sha256Hex,
  stableCanonicalJson,
} from "@omnitwin/types";
import { getTableColumns, getTableName } from "drizzle-orm";
import { getTableConfig, type AnyPgColumn, type PgTable } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import {
  foundryDerivativeRightsApprovals,
  foundryDerivativeRightsPolicyRevocations,
  foundryDerivativeRightsPolicyVersions,
} from "../db/schema.js";

const MIGRATION_TAG = "0054_foundry_derivative_rights";

const REGISTRY_TABLES = [
  foundryDerivativeRightsPolicyVersions,
  foundryDerivativeRightsPolicyRevocations,
  foundryDerivativeRightsApprovals,
] as const;

const REGISTRY_TABLE_NAMES = REGISTRY_TABLES.map((table) => getTableName(table));

// Captured from PostgreSQL 16's foundry_ecmascript_domain_jsonb_sha256.
const POSTGRESQL_ECMASCRIPT_NUMERIC_GOLDEN_SHA256 =
  "sha256:bc7c15c2c39207bf55aeb1f339eef64a33dc15533c893eec8805fae7a5dd2ea1";

function extractCreatedTableColumns(sql: string, tableName: string): string[] {
  const body = new RegExp(`CREATE TABLE "${tableName}" \\(([\\s\\S]*?)\\r?\\n\\);`, "u")
    .exec(sql)?.[1];
  if (body === undefined) throw new Error(`Migration does not create table ${tableName}`);
  return [...body.matchAll(/^\s{2}"([^"]+)"\s/gmu)].map((match) => match[1] ?? "");
}

function drizzleColumnNames(table: PgTable): string[] {
  return (Object.values(getTableColumns(table)) as AnyPgColumn[]).map((column) => column.name);
}

function foreignKeyShape(table: PgTable, name: string) {
  const key = getTableConfig(table).foreignKeys.find((candidate) => candidate.getName() === name);
  if (key === undefined) throw new Error(`Missing Drizzle foreign key ${name}`);
  const reference = key.reference();
  return {
    columns: reference.columns.map((column) => column.name),
    foreignColumns: reference.foreignColumns.map((column) => column.name),
  };
}

async function migrationSql(): Promise<string> {
  return readFile(resolve("drizzle", `${MIGRATION_TAG}.sql`), "utf8");
}

describe("Foundry derivative-rights registry migration", () => {
  it("creates exactly three additive registry tables aligned with Drizzle", async () => {
    const sql = await migrationSql();
    const createdTables = [...sql.matchAll(/^CREATE TABLE "([^"]+)"/gmu)]
      .map((match) => match[1] ?? "");

    expect(createdTables).toEqual(REGISTRY_TABLE_NAMES);
    for (const table of REGISTRY_TABLES) {
      const tableName = getTableName(table);
      expect(extractCreatedTableColumns(sql, tableName), tableName)
        .toEqual(drizzleColumnNames(table));
    }
  });

  it("uses exact composite policy foreign keys, including the approval TTL", () => {
    expect(foreignKeyShape(
      foundryDerivativeRightsPolicyRevocations,
      "foundry_derivative_revocation_policy_fk",
    )).toEqual({
      columns: ["policy_version", "policy_definition_sha256", "policy_generation"],
      foreignColumns: ["policy_version", "policy_definition_sha256", "generation"],
    });
    expect(foreignKeyShape(
      foundryDerivativeRightsApprovals,
      "foundry_derivative_approval_policy_fk",
    )).toEqual({
      columns: [
        "policy_version",
        "policy_definition_sha256",
        "policy_generation",
        "policy_maximum_approval_ttl_seconds",
      ],
      foreignColumns: [
        "policy_version",
        "policy_definition_sha256",
        "generation",
        "maximum_approval_ttl_seconds",
      ],
    });
  });

  it("matches the PostgreSQL ECMAScript canonicalizer on numeric edge spellings", () => {
    const numericVector = {
      numbers: [
        1e-7,
        0.000001,
        100000000000000000000,
        1e21,
        Number("333333333.33333329"),
        -0,
      ],
    };
    const typesDigest = `sha256:${sha256Hex(
      `omnitwin.foundry.job-spec.v0\n${stableCanonicalJson(numericVector)}`,
    )}`;

    expect(typesDigest).toBe(POSTGRESQL_ECMASCRIPT_NUMERIC_GOLDEN_SHA256);
    expect(foundryUsdNumberToMicroUsd(Number("9007199254.740991"))).toBeNull();
    expect(foundryUsdNumberToMicroUsd(Number("9007199254.74099")))
      .toBe("9007199254740990");
    expect(foundryUsdNumberToMicroUsd(Number("5758141201.9515085")))
      .toBe("5758141201951509");
  });
});
