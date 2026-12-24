import {
  FOUNDRY_CLAIMED_PROVIDER_COMMAND_V0,
  computeFoundryProviderCommandPayloadSha256,
  computeFoundryProviderRequestSha256,
  type FoundryClaimedProviderCommandV0,
} from "../../services/foundry-provider-command-executor.js";
import {
  FOUNDRY_PROVIDER_REQUEST_AUTHORIZATION_V0,
  FoundryProviderRequestAuthorizationV0Schema,
  deriveFoundryProviderClientRequestId,
  deriveFoundryProviderIdempotencyKey,
} from "../../services/foundry-provider-request-authorization.js";

// ---------------------------------------------------------------------------
// One claimed provider command that passes the store's own schema, and the
// request it carries: for the store's unit suite, which scripts the database's
// answers, and for the suite that asks a real PostgreSQL.
// ---------------------------------------------------------------------------

export const COMMAND_ID = "00000000-0000-4000-8000-000000000001";
export const EXECUTION_ID = "00000000-0000-4000-8000-000000000002";
export const ATTEMPT_ID = "00000000-0000-4000-8000-000000000003";
export const CLAIM_TOKEN = "00000000-0000-4000-8000-000000000004";
export const DIGEST_A = `sha256:${"a".repeat(64)}`;
export const DIGEST_B = `sha256:${"b".repeat(64)}`;
export const DIGEST_C = `sha256:${"c".repeat(64)}`;
export const DIGEST_D = `sha256:${"d".repeat(64)}`;
export const DIGEST_E = `sha256:${"e".repeat(64)}`;
export const PROFILE_SHA256 = `sha256:${"1".repeat(64)}`;
export const ADAPTER_CONFIGURATION_SHA256 = `sha256:${"2".repeat(64)}`;
export const WORKER_IMAGE = `registry.example/worker@sha256:${"3".repeat(64)}`;
export const CLAIMED_AT = new Date("2026-07-13T10:00:00.000Z");
export const CLAIM_EXPIRES_AT = new Date("2026-07-13T10:01:00.000Z");
export const IDEMPOTENCY_KEY = deriveFoundryProviderIdempotencyKey(
  DIGEST_A,
  ATTEMPT_ID,
);

export function providerRequest() {
  return FoundryProviderRequestAuthorizationV0Schema.parse({
    schemaVersion: FOUNDRY_PROVIDER_REQUEST_AUTHORIZATION_V0,
    authority: "none",
    commandKind: "provider_submit",
    commandId: COMMAND_ID,
    commandSequence: 1,
    preparedAt: "2026-07-13T09:59:00.000Z",
    execution: {
      executionId: EXECUTION_ID,
      attemptId: ATTEMPT_ID,
      attemptOrdinal: 1,
      fencingToken: "7",
      executionSubjectSha256: DIGEST_A,
      subjectId: "subject-001",
      projectId: "project-001",
      jobId: "job-001",
    },
    requestIdentity: {
      providerIdempotencyKey: IDEMPOTENCY_KEY,
      clientRequestId: deriveFoundryProviderClientRequestId(
        "provider_submit",
        COMMAND_ID,
      ),
      resourceMarker: {
        executionSubjectSha256: DIGEST_A,
        providerIdempotencyKey: IDEMPOTENCY_KEY,
      },
    },
    evidence: {
      jobSpecSha256: DIGEST_E,
      reviewedIngestManifestSha256: DIGEST_E,
      intakeAdmissionResultSha256: DIGEST_E,
      intakeStagingIndexSha256: DIGEST_E,
      executionEnvelopeSha256: DIGEST_B,
      executionPolicySha256: DIGEST_E,
      providerPlanSha256: DIGEST_E,
      providerDeploymentSha256: DIGEST_D,
      workerProfileSha256s: [DIGEST_E],
      executionConfirmationSha256: DIGEST_E,
      computeApprovalSha256: DIGEST_E,
    },
    provider: {
      providerKind: "runpod",
      providerAdapterId: "runpod-v1",
      providerAdapterVersion: "1.2.3",
      providerAdapterArtifactSha256: DIGEST_C,
      providerAdapterConfigurationSha256: ADAPTER_CONFIGURATION_SHA256,
      providerDeploymentId: "runpod-deployment-001",
      providerDeploymentSha256: DIGEST_D,
      accountProjectAlias: "omnitwin-production",
      region: "eu",
      dataResidency: "eu",
      providerRequestProfileId: "runpod-request-profile-001",
      providerRequestProfileVersion: "1.0.0",
      providerRequestProfileSha256: PROFILE_SHA256,
      target: {
        targetKind: "remote_worker_pool",
        poolId: "runpod-pool-eu-secure",
      },
    },
    rights: {
      rightsApprovalSha256: DIGEST_E,
      rightsPolicyEvidenceSha256: DIGEST_E,
      rightsPolicyDefinitionSha256: DIGEST_E,
      policyVersion: "rights-v1",
      policyGeneration: 1,
      decision: "allowed",
      stagePurposes: [{
        stageId: "geometry",
        purposes: ["commercial_internal_use"],
      }],
    },
    storage: {
      sourceMountMode: "read_only",
      objectStorageProfile: "object-store-readonly-001",
      outputPrefix: "foundry/project-001/job-001",
    },
    runtime: {
      maximumApiCallSeconds: 30,
      maximumWallClockSeconds: 3_600,
      workerSelfDeadlineSeconds: 3_300,
      providerMaximumExecutionTtlSeconds: 3_600,
      dispatchDeadline: "2026-07-13T11:00:00.000Z",
      observationIntervalSeconds: 15,
      checkpointIntervalSeconds: 300,
      cancelGracePeriodSeconds: 30,
      terminationGracePeriodSeconds: 60,
      terminationConfirmationTimeoutSeconds: 120,
      budgetPolicy: {
        currency: "USD",
        costWarningMicroUsd: "1000000",
        costHardStopMicroUsd: "2000000",
        terminationReserveMicroUsd: "100000",
        absoluteCostCapMicroUsd: "2500000",
        costObservationMaximumAgeSeconds: 60,
      },
      checkpointContract: null,
    },
    stages: [{
      stageId: "geometry",
      stageKind: "geometry",
      dependsOn: [],
      workerProfileId: "geometry-worker",
      workerProfileVersion: "1.0.0",
      workerProfileSha256: DIGEST_E,
      operationClass: "deterministic_transformation",
      containerImage: WORKER_IMAGE,
      command: ["omnitwin-worker", "geometry"],
      networkAccess: "object_storage_only",
      inputAssetIds: ["asset-001"],
      outputNames: ["mesh"],
      rightsPurposes: ["commercial_internal_use"],
      checkpoint: "periodic",
      resumable: true,
      capacityClass: "gpu-l40s",
      requestedResources: {
        cpuCores: 4,
        ramGiB: 16,
        gpuCount: 1,
        minimumGpuVramGiB: 12,
        scratchGiB: 80,
      },
      authorizedCapacity: {
        cpuCores: 8,
        ramGiB: 32,
        gpuCount: 1,
        perGpuVramGiB: 24,
        scratchGiB: 100,
      },
      estimatedCostMicroUsd: "500000",
      maximumRuntimeSeconds: 1_800,
    }],
    action: { kind: "provider_submit", providerCommandRef: null },
  });
}

export function command(): FoundryClaimedProviderCommandV0 {
  const request = providerRequest();
  const payload = {
    commandKind: "provider_submit" as const,
    executionSubjectSha256: DIGEST_A,
    providerRequest: request,
    providerRequestSha256: computeFoundryProviderRequestSha256(request),
    providerIdempotencyKey: IDEMPOTENCY_KEY,
    stageIds: ["geometry"],
    maximumApiCallSeconds: 30,
    providerCommandRef: null,
    submitLineage: null,
    stopIntentId: null,
  };
  return {
    schemaVersion: FOUNDRY_CLAIMED_PROVIDER_COMMAND_V0,
    commandKind: "provider_submit",
    commandId: COMMAND_ID,
    executionId: EXECUTION_ID,
    attemptId: ATTEMPT_ID,
    projectId: "project-001",
    jobId: "job-001",
    executionEnvelopeSha256: DIGEST_B,
    providerKind: "runpod",
    providerAdapterId: "runpod-v1",
    providerAdapterVersion: "1.2.3",
    providerAdapterArtifactSha256: DIGEST_C,
    providerAdapterConfigurationSha256: ADAPTER_CONFIGURATION_SHA256,
    providerDeploymentSha256: DIGEST_D,
    providerRequestProfileId: "runpod-request-profile-001",
    providerRequestProfileVersion: "1.0.0",
    providerRequestProfileSha256: PROFILE_SHA256,
    attemptOrdinal: 1,
    fencingToken: "7",
    commandSequence: 1,
    claimedBy: "executor-001",
    claimToken: CLAIM_TOKEN,
    claimedAt: CLAIMED_AT.toISOString(),
    claimExpiresAt: CLAIM_EXPIRES_AT.toISOString(),
    payload,
    payloadSha256: computeFoundryProviderCommandPayloadSha256(payload),
  };
}
