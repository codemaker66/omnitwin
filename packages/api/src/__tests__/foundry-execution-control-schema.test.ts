import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { getTableColumns, getTableName } from "drizzle-orm";
import { getTableConfig, type AnyPgColumn, type PgTable } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import {
  foundryAttempts,
  foundryComputeApprovals,
  foundryCostObservations,
  foundryExecutionConfirmations,
  foundryExecutionEvents,
  foundryExecutionPolicies,
  foundryExecutions,
  foundryJobWorkerProfiles,
  foundryJobs,
  foundryKillSwitchEvents,
  foundryKillSwitches,
  foundryPreparedProviderRequests,
  foundryProviderAdapterArtifacts,
  foundryProviderCommandResultClassifications,
  foundryProviderCommandResultObservations,
  foundryProviderCommands,
  foundryProviderDeployments,
  foundryProviderRequestProfiles,
  foundryRightsApprovals,
  foundryRightsPolicyRevocations,
  foundryRightsPolicyVersions,
  foundryStopIntents,
  foundryTrustedWorkerProfiles,
  foundryVerifiedCheckpoints,
} from "../db/schema.js";

const MIGRATION_TAG = "0053_foundry_execution_control";

const FOUNDRY_TABLES = [
  foundryExecutionPolicies,
  foundryProviderAdapterArtifacts,
  foundryProviderDeployments,
  foundryProviderRequestProfiles,
  foundryTrustedWorkerProfiles,
  foundryJobs,
  foundryJobWorkerProfiles,
  foundryRightsPolicyVersions,
  foundryRightsPolicyRevocations,
  foundryRightsApprovals,
  foundryComputeApprovals,
  foundryExecutionConfirmations,
  foundryExecutions,
  foundryAttempts,
  foundryStopIntents,
  foundryPreparedProviderRequests,
  foundryKillSwitches,
  foundryKillSwitchEvents,
  foundryExecutionEvents,
  foundryProviderCommands,
  foundryProviderCommandResultObservations,
  foundryProviderCommandResultClassifications,
  foundryCostObservations,
  foundryVerifiedCheckpoints,
] as const;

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

function partialUniqueIndexShape(table: PgTable, name: string) {
  const candidate = getTableConfig(table).indexes.find((indexValue) => indexValue.config.name === name);
  if (candidate === undefined) throw new Error(`Missing Drizzle index ${name}`);
  return {
    unique: candidate.config.unique,
    hasPredicate: candidate.config.where !== undefined,
    columns: candidate.config.columns.map((column) => "name" in column ? column.name : "sql"),
  };
}

async function migrationSql(): Promise<string> {
  return readFile(resolve("drizzle", `${MIGRATION_TAG}.sql`), "utf8");
}

describe("Foundry execution-control migration", () => {
  it("keeps every migration table column aligned with Drizzle", async () => {
    const sql = await migrationSql();
    for (const table of FOUNDRY_TABLES) {
      const tableName = getTableName(table);
      expect(extractCreatedTableColumns(sql, tableName), tableName).toEqual(drizzleColumnNames(table));
    }
  });

  it("binds the complete immutable execution envelope rather than JobSpec alone", () => {
    expect(foreignKeyShape(foundryExecutions, "foundry_exec_job_fk").columns).toEqual([
      "job_id", "project_id", "execution_envelope_sha256", "job_spec_sha256",
      "provider_plan_sha256", "reviewed_ingest_manifest_sha256", "execution_policy_sha256",
      "intake_admission_result_sha256", "intake_staging_index_sha256", "pricing_snapshot_sha256",
      "provider_kind", "provider_adapter_id", "provider_adapter_version",
      "provider_adapter_artifact_sha256", "provider_deployment_sha256",
      "trusted_worker_profile_set_sha256", "trusted_worker_profile_count",
      "pricing_snapshot_expires_at", "budget_cap_micro_usd",
      "cost_warning_micro_usd", "cost_hard_stop_micro_usd", "termination_reserve_micro_usd",
      "absolute_cost_cap_micro_usd", "max_wall_clock_seconds", "orchestration_overhead_seconds",
      "cancel_grace_seconds",
      "termination_grace_seconds", "worker_self_deadline_seconds",
      "termination_confirmation_timeout_seconds", "provider_maximum_execution_ttl_seconds",
      "dispatch_deadline",
    ]);
  });

  it("makes rights policy definitions trusted, effective, and revocable", () => {
    expect(foreignKeyShape(foundryRightsApprovals, "foundry_rights_policy_fk")).toEqual({
      columns: [
        "policy_version", "policy_definition_sha256", "policy_evidence_sha256", "policy_generation",
        "policy_maximum_approval_ttl_seconds",
      ],
      foreignColumns: [
        "policy_version", "policy_definition_sha256", "policy_evidence_sha256", "generation",
        "maximum_approval_ttl_seconds",
      ],
    });
  });

  it("binds trusted policy, adapter artifact, deployment, and worker-profile registries", () => {
    expect(foreignKeyShape(foundryProviderDeployments, "foundry_deployment_adapter_fk")).toEqual({
      columns: [
        "provider_adapter_artifact_sha256", "provider_kind", "provider_adapter_id",
        "provider_adapter_version",
      ],
      foreignColumns: [
        "provider_adapter_artifact_sha256", "provider_kind", "provider_adapter_id",
        "provider_adapter_version",
      ],
    });
    expect(foreignKeyShape(
      foundryProviderRequestProfiles,
      "foundry_provider_request_profile_deployment_fk",
    )).toEqual({
      columns: [
        "provider_deployment_sha256", "provider_kind", "provider_adapter_id",
        "provider_adapter_version", "provider_adapter_artifact_sha256",
      ],
      foreignColumns: [
        "provider_deployment_sha256", "provider_kind", "provider_adapter_id",
        "provider_adapter_version", "provider_adapter_artifact_sha256",
      ],
    });
  });

  it("materializes every admission evidence object beside its exact digest", () => {
    expect(foreignKeyShape(foundryExecutions, "foundry_exec_rights_fk").columns)
      .toContain("rights_approval_sha256");
    expect(foreignKeyShape(foundryExecutions, "foundry_exec_compute_fk").columns)
      .toContain("compute_approval_sha256");
    expect(foreignKeyShape(foundryExecutions, "foundry_exec_confirmation_fk").columns)
      .toContain("confirmation_sha256");
  });

  it("enforces fenced attempts, contiguous sequences, CAS revisions, and an inert outbox", () => {
    expect(foreignKeyShape(foundryExecutionEvents, "foundry_event_provider_command_fk")).toEqual({
      columns: ["provider_command_id"],
      foreignColumns: ["id"],
    });
    expect(foreignKeyShape(foundryAttempts, "foundry_attempt_execution_subject_fk")).toEqual({
      columns: ["execution_id", "execution_subject_sha256"],
      foreignColumns: ["id", "execution_subject_sha256"],
    });
    expect(foreignKeyShape(foundryStopIntents, "foundry_stop_intent_subject_fk")).toEqual({
      columns: ["execution_id", "execution_subject_sha256"],
      foreignColumns: ["id", "execution_subject_sha256"],
    });
    expect(foreignKeyShape(
      foundryPreparedProviderRequests,
      "foundry_prepared_request_profile_fk",
    )).toEqual({
      columns: [
        "provider_request_profile_sha256", "provider_request_profile_id",
        "provider_request_profile_version", "provider_kind", "provider_adapter_id",
        "provider_adapter_version", "provider_adapter_artifact_sha256",
        "provider_adapter_configuration_sha256", "provider_deployment_sha256",
      ],
      foreignColumns: [
        "provider_request_profile_sha256", "profile_id", "profile_version", "provider_kind",
        "provider_adapter_id", "provider_adapter_version", "provider_adapter_artifact_sha256",
        "provider_adapter_configuration_sha256", "provider_deployment_sha256",
      ],
    });
    expect(foreignKeyShape(foundryProviderCommands, "foundry_command_prepared_request_fk")).toEqual({
      columns: [
        "prepared_provider_request_id", "id", "execution_id", "attempt_id",
        "execution_subject_sha256", "command_sequence", "command_kind",
        "provider_request_sha256", "provider_request_profile_id",
        "provider_request_profile_version", "provider_request_profile_sha256",
        "provider_adapter_configuration_sha256", "provider_idempotency_key",
        "provider_client_request_id", "maximum_api_call_seconds",
        "created_by_actor_kind", "created_by_actor_key",
      ],
      foreignColumns: [
        "id", "provider_command_id", "execution_id", "attempt_id",
        "execution_subject_sha256", "command_sequence", "command_kind",
        "provider_request_sha256", "provider_request_profile_id",
        "provider_request_profile_version", "provider_request_profile_sha256",
        "provider_adapter_configuration_sha256", "provider_idempotency_key",
        "provider_client_request_id", "maximum_api_call_seconds",
        "prepared_by_actor_kind", "prepared_by_actor_key",
      ],
    });
    expect(foreignKeyShape(foundryProviderCommands, "foundry_command_originating_submit_fk"))
      .toEqual({ columns: ["originating_submit_command_id"], foreignColumns: ["id"] });

    for (const [table, name, columns] of [
      [foundryAttempts, "foundry_attempt_one_nonterminal_unique", ["execution_id"]],
      [foundryKillSwitches, "foundry_kill_one_global_unique", ["scope"]],
      [foundryKillSwitches, "foundry_kill_one_provider_unique", [
        "provider_kind", "provider_adapter_id", "provider_adapter_version",
      ]],
      [foundryKillSwitches, "foundry_kill_one_project_unique", ["project_id"]],
      [foundryKillSwitches, "foundry_kill_one_execution_unique", ["execution_id"]],
      [foundryKillSwitches, "foundry_kill_one_attempt_unique", ["attempt_id"]],
      [foundryProviderCommands, "foundry_command_one_active_kind_unique", [
        "attempt_id", "command_kind",
      ]],
      [foundryProviderCommands, "foundry_command_one_active_non_stop_unique", ["attempt_id"]],
      [foundryProviderCommands, "foundry_command_submit_provider_idempotency_unique", [
        "provider_kind", "provider_adapter_id", "provider_adapter_version",
        "provider_deployment_sha256", "provider_idempotency_key",
      ]],
      [foundryExecutionEvents, "foundry_event_one_invocation_start_unique", [
        "provider_command_id", "claim_token",
      ]],
      [foundryExecutionEvents, "foundry_event_one_command_completion_unique", [
        "provider_command_id",
      ]],
    ] as const) {
      expect(partialUniqueIndexShape(table, name)).toEqual({
        unique: true,
        hasPredicate: true,
        columns,
      });
    }
  });
});
