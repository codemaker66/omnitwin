import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import {
  computeFoundryDerivativeRightsPolicyRevocationSha256,
  computeFoundryDerivativeRightsPolicySha256,
  computeFoundryDerivativeRightsRestrictionSha256,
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

const GOLDEN_POLICY = {
  schemaVersion: "omnitwin.foundry.derivative-rights-policy.v0",
  policyVersion: "derivative-rights-2026-07",
  generation: 1,
  effectiveAt: "2026-07-14T08:00:00.000Z",
  maximumApprovalTtlSeconds: 7_200,
  requireNonUnknownRightsBasis: true,
  requireHttpsTermsReference: true,
  requireTermsReviewedAt: true,
  authorizedActions: ["read_source", "create_internal_derivative"],
  forbiddenDownstreamUses: ["model_training", "redistribution", "public_release"],
  operations: [{
    operationId: "normalize_mesh_glb/v0",
    derivativeClass: "lossless_internal_format_normalization",
    requiredStageKind: "geometry",
    requiredInputType: "glb_gltf",
    requiredMediaType: "model/gltf-binary",
    requiredFileExtension: ".glb",
    requiredAssetCount: 1,
    requiredRightsPurposes: ["commercial_internal_use"],
    requiredCommand: ["omnitwin-sealed-worker", "normalize_mesh_glb", "v0"],
    requiredNetworkAccess: "none",
    deterministic: true,
  }],
} as const;

const GOLDEN_POLICY_SHA256 =
  "sha256:d60c18355be3b08bc9b54bf0c6c0543fd5640c3d58209363b72714a75659f5b8";
const GOLDEN_REVOCATION_SHA256 =
  "sha256:1db2544c8d5bdb835c4808d5b8f734fbcd4e5a15a51193dc0a19d94c471598df";
const GOLDEN_RESTRICTION_SHA256 =
  "sha256:3971427f6ec2960f1108006384d09a3471a6b3d81e728b41d2c824fd6f6a9951";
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

  it("pins canonical TypeScript policy, revocation, and restriction digest vectors", () => {
    const revocation = {
      schemaVersion: "omnitwin.foundry.derivative-rights-policy-revocation.v0",
      revocationId: "derivative-rights-revocation",
      policyVersion: GOLDEN_POLICY.policyVersion,
      policyDefinitionSha256: GOLDEN_POLICY_SHA256,
      policyGeneration: GOLDEN_POLICY.generation,
      revokedAt: "2026-07-14T11:30:00.000Z",
      revokedBy: "rights-reviewer@example.test",
      reason: "The source owner withdrew permission for further derivatives.",
    } as const;

    expect(computeFoundryDerivativeRightsPolicySha256(GOLDEN_POLICY))
      .toBe(GOLDEN_POLICY_SHA256);
    expect(computeFoundryDerivativeRightsPolicyRevocationSha256(revocation))
      .toBe(GOLDEN_REVOCATION_SHA256);
    expect(computeFoundryDerivativeRightsRestrictionSha256({
      assetId: "mesh-a",
      restrictionIndex: 0,
      restrictionText: "Internal lossless derivatives only.",
    })).toBe(GOLDEN_RESTRICTION_SHA256);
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
