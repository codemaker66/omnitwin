import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import {
  FOUNDRY_INGEST_MANIFEST_V0,
  FOUNDRY_INTAKE_ADMISSION_CAPABILITIES,
  FOUNDRY_INTAKE_ADMISSION_RESULT_V0,
  FoundryIngestManifestV0Schema,
  FoundryIntakeAdmissionResultPayloadSchema,
  FoundryIntakeAdmissionResultV0Schema,
  computeFoundryIngestManifestSha256,
  computeFoundryIntakeAdmissionResultSha256,
  type FoundryIngestManifestV0,
  type FoundryIntakeAdmissionResultV0,
} from "@omnitwin/types";
import {
  FOUNDRY_PLAN_PREVIEW_V0,
  FoundryPlanPreviewV0Schema,
  compileFoundryPlanPreview,
  computeFoundryPlanPreviewSha256,
} from "../plan-preview.js";
import {
  type FoundryReconstructionRecipeOptionsV0,
} from "../pipeline-recipe.js";

const NOW = "2026-07-13T12:00:00.000Z";
const CAPTURED_OPTIONS: FoundryReconstructionRecipeOptionsV0 = {
  hdAppearance: "captured_only",
  includeSemanticInference: false,
  buildOperationalMesh: true,
  buildNeuralRepresentation: false,
};

function asset(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "e57-main",
    sourceRootId: "source-root",
    relativePath: "capture.e57",
    inputType: "generic_e57",
    mediaType: "model/e57",
    sizeBytes: 2_048,
    sha256: `sha256:${"a".repeat(64)}`,
    immutable: true,
    captureState: "raw_capture",
    accessState: "direct",
    capturedAt: null,
    coordinateFrameId: "venue-control",
    calibrationAssetIds: [],
    parentAssetIds: [],
    rights: {
      basis: "customer_owned",
      commercialUse: "allowed",
      modelTrainingUse: "allowed",
      redistribution: "allowed",
      termsReviewedAt: "2026-07-13T10:00:00.000Z",
      termsReference: "https://rights.example/reception-room",
      restrictions: [],
    },
    provenanceClass: "captured",
    evidenceKinds: [],
    inspection: {
      geometryValue: "high",
      appearanceValue: "none",
      calibrationValue: "medium",
      scaleValue: "high",
      metadataKeys: ["astmE57Signature"],
      decisiveNextTest: "Run the bounded E57 metadata worker.",
    },
    notes: [],
    ...overrides,
  };
}

function manifest(
  assetOverrides: Record<string, unknown> = {},
  measuredFrame = true,
): FoundryIngestManifestV0 {
  const sourceAsset = asset({
    ...(measuredFrame ? {} : { coordinateFrameId: null }),
    ...assetOverrides,
  });
  return FoundryIngestManifestV0Schema.parse({
    schemaVersion: FOUNDRY_INGEST_MANIFEST_V0,
    projectId: "reception-room",
    createdAt: "2026-07-13T10:00:00.000Z",
    createdBy: "intake-reviewer",
    sourceRoots: [{
      id: "source-root",
      kind: "local_directory",
      displayName: "Reviewed read-only capture",
      locationRedacted: "FOUNDRY_SOURCE/[redacted]",
      caseSensitivity: "insensitive",
      readOnly: true,
    }],
    coordinateFrames: measuredFrame
      ? [{
          id: "venue-control",
          kind: "venue_control",
          units: "meters",
          handedness: "right",
          upAxis: "z",
          authority: "measured",
          provenanceAssetIds: ["e57-main"],
          crs: null,
        }]
      : [],
    transforms: [],
    assets: [sourceAsset],
    provenanceEdges: [],
    generatedRegions: [],
    legalReviewState: "requires_review",
    sourceMutationPermitted: false,
  });
}

function mixedAppearanceManifest(): FoundryIngestManifestV0 {
  const base = manifest();
  return FoundryIngestManifestV0Schema.parse({
    ...base,
    assets: [
      ...base.assets,
      asset({
        id: "splat-enhanced",
        relativePath: "enhanced/scene.spz",
        inputType: "spz",
        mediaType: "application/octet-stream",
        sizeBytes: 4_096,
        sha256: `sha256:${"d".repeat(64)}`,
        captureState: "official_export",
        accessState: "official_export",
        provenanceClass: "enhanced_captured",
        inspection: {
          geometryValue: "low",
          appearanceValue: "high",
          calibrationValue: "low",
          scaleValue: "medium",
          metadataKeys: ["fixture-splat"],
          decisiveNextTest: "Review this splat only as an appearance source.",
        },
      }),
    ],
  });
}

function admissionResult(
  sourceManifest: FoundryIngestManifestV0,
): FoundryIntakeAdmissionResultV0 {
  const payload = FoundryIntakeAdmissionResultPayloadSchema.parse({
    schemaVersion: FOUNDRY_INTAKE_ADMISSION_RESULT_V0,
    receiptSha256: "b".repeat(64),
    reviewSha256: `sha256:${"c".repeat(64)}`,
    manifestSha256: computeFoundryIngestManifestSha256(sourceManifest),
    manifest: sourceManifest,
    exclusions: [],
    authority: "none",
    capabilities: FOUNDRY_INTAKE_ADMISSION_CAPABILITIES,
  });
  return FoundryIntakeAdmissionResultV0Schema.parse({
    ...payload,
    resultSha256: computeFoundryIntakeAdmissionResultSha256(payload),
  });
}

function capacity() {
  return {
    cpuCores: 16,
    ramGiB: 64,
    gpuCount: 1,
    perGpuVramGiB: 32,
    scratchGiB: 200,
    maximumInputBytes: 1_000_000,
  };
}

function estimateSnapshot() {
  return {
    currency: "USD" as const,
    observedAt: "2026-07-13T11:00:00.000Z",
    expiresAt: "2026-07-13T13:00:00.000Z",
    sourceReference: "trusted-provider-snapshot:reception-001",
    breakdown: {
      computeUsd: 2,
      storageUsd: 0.25,
      egressUsd: 0.1,
      imageAndModelPullUsd: 0.15,
      retryAllowanceUsd: 0.2,
      safetyMarginUsd: 0.3,
    },
    budgetCapUsd: 5,
  };
}

function previewInput(
  sourceManifest = manifest(),
  options: FoundryReconstructionRecipeOptionsV0 = CAPTURED_OPTIONS,
) {
  return {
    id: "reception-hd-preview",
    displayName: "Reception Room HD planning preview",
    createdAt: NOW,
    admissionResult: admissionResult(sourceManifest),
    manifest: sourceManifest,
    options,
    localRoutes: [{
      providerKind: "local_cuda" as const,
      providerAdapterId: "local-cuda-v0",
      capacity: capacity(),
    }],
    remoteRoutes: [{
      providerKind: "runpod" as const,
      providerAdapterId: "runpod-v0",
      objectStorageProfile: "foundry-private",
      capacity: capacity(),
      estimateSnapshot: estimateSnapshot(),
    }],
  };
}

describe("Foundry plan preview bridge", () => {
  it("gives the same plain-language preview twice, with no authority and only the supplied price", () => {
    const input = previewInput();
    const first = compileFoundryPlanPreview(input);
    const second = compileFoundryPlanPreview(input);

    expect(second).toEqual(first);
    expect(FoundryPlanPreviewV0Schema.parse(first)).toEqual(first);
    expect(first).toMatchObject({
      schemaVersion: FOUNDRY_PLAN_PREVIEW_V0,
      authority: "none",
      capabilities: {
        planning: "preview_only",
        execution: "not_authorized",
        processLaunch: "not_available",
        networkAccess: "not_available",
        providerSdk: "not_available",
        credentialAccess: "not_available",
        spend: "not_authorized",
        sourceMutation: "not_authorized",
      },
    });
    expect(first.routes.local[0]).toMatchObject({
      cost: { state: "not_supplied", amountUsd: null },
    });
    expect(first.routes.local[0]?.cost.explanation).toContain("does not call local computing free");
    expect(first.routes.cloud[0]).toMatchObject({
      cost: {
        state: "calculated_from_supplied_snapshot",
        amountUsd: 3,
        budgetCapUsd: 5,
        sourceReference: "trusted-provider-snapshot:reception-001",
      },
    });
    expect(first.truthSeparation).toMatchObject({
      measuredCoordinateFrameIds: ["venue-control"],
      sourceAssetIds: {
        captured: ["e57-main"],
        enhancedCaptured: [],
        generatedCinematic: [],
        conceptImagination: [],
      },
    });
  });

  it("uses locale-independent code-unit ordering for punctuation-bearing route IDs", () => {
    const input = previewInput();
    const remoteTemplate = input.remoteRoutes[0]!;
    input.localRoutes = [];
    input.remoteRoutes = [
      { ...remoteTemplate, providerAdapterId: "adapter_a" },
      { ...remoteTemplate, providerAdapterId: "adapter.a" },
      { ...remoteTemplate, providerAdapterId: "adapter-a" },
    ];

    const preview = compileFoundryPlanPreview(input);

    expect(preview.routes.cloud.map((route) => route.providerAdapterId)).toEqual([
      "adapter-a",
      "adapter.a",
      "adapter_a",
    ]);
    expect(FoundryPlanPreviewV0Schema.parse(preview)).toEqual(preview);
  });

  it("stops proprietary XBIN before recipe creation", () => {
    const xbinManifest = manifest({
      id: "xbin-main",
      relativePath: "capture.xbin",
      inputType: "xgrids_xbin",
      mediaType: "application/octet-stream",
      captureState: "reference",
      accessState: "blocked_technical",
      coordinateFrameId: null,
      rights: {
        basis: "unknown",
        commercialUse: "unknown",
        modelTrainingUse: "unknown",
        redistribution: "unknown",
        termsReviewedAt: null,
        termsReference: null,
        restrictions: ["Decoder and rights review are not established."],
      },
    }, false);
    const input = previewInput(xbinManifest);
    const preview = compileFoundryPlanPreview(input);
    expect(preview.status).toBe("blocked_before_recipe");
    expect(preview.planningGate.blockers.map((blocker) => blocker.code)).toEqual([
      "proprietary_xgrids_xbin_decoder_not_verified",
    ]);
    expect(preview.exactArtifacts).toEqual({
      state: "withheld_planning_gate_blocked",
      reconstructionRecipe: null,
      planOnlyDossier: null,
    });
    expect([...preview.routes.local, ...preview.routes.cloud].every(
      (route) => route.status === "blocked" && route.jobSpecSha256 === null,
    )).toBe(true);
    expect(preview.human.summary).toContain(".xbin remains unchanged as evidence");
  });

  it("names every file that may not be read, and keeps that preview to the byte", () => {
    const readable = manifest({}, false);
    const sourceManifest = FoundryIngestManifestV0Schema.parse({
      ...readable,
      assets: [
        ...readable.assets,
        ...(["unknown", "metadata_only", "blocked_technical", "blocked_legal"] as const).map(
          (accessState) => asset({
            id: `e57-${accessState}`,
            relativePath: `${accessState}.e57`,
            coordinateFrameId: null,
            captureState: "reference",
            accessState,
          }),
        ),
        asset({
          id: "xbin-main",
          relativePath: "capture.xbin",
          inputType: "xgrids_xbin",
          coordinateFrameId: null,
          captureState: "reference",
          accessState: "metadata_only",
        }),
      ],
    });

    const preview = compileFoundryPlanPreview(previewInput(sourceManifest));

    expect(preview.planningGate.blockers.map(({ code, affectedAssetIds }) => ({
      code,
      affectedAssetIds,
    }))).toEqual([
      {
        code: "proprietary_xgrids_xbin_decoder_not_verified",
        affectedAssetIds: ["xbin-main"],
      },
      {
        code: "source_asset_access_does_not_allow_processing",
        affectedAssetIds: [
          "e57-blocked_legal",
          "e57-blocked_technical",
          "e57-metadata_only",
          "e57-unknown",
        ],
      },
    ]);
    // Taken on the code as it was before the rule moved to processing-access.ts.
    expect(preview.previewSha256).toBe(
      "sha256:f5219f2ca05475e37964debb61a3b63bee5854d688d09b90210f6161fbfc1e53",
    );
  });

  it("lists an enhanced capture apart from the captured files", () => {
    const sourceManifest = mixedAppearanceManifest();
    const options: FoundryReconstructionRecipeOptionsV0 = {
      ...CAPTURED_OPTIONS,
      hdAppearance: "pretrained_inference",
    };
    const preview = compileFoundryPlanPreview(previewInput(sourceManifest, options));

    expect(preview.truthSeparation.sourceAssetIds.enhancedCaptured).toEqual([
      "splat-enhanced",
    ]);
  });

  it("names the missing capacity and price of every route without inventing a zero", () => {
    const input = previewInput();
    input.localRoutes[0]!.capacity = null as never;
    input.remoteRoutes[0]!.capacity = null as never;
    input.remoteRoutes[0]!.estimateSnapshot = null as never;
    const preview = compileFoundryPlanPreview(input);

    expect(preview.status).toBe("blocked_before_recipe");
    expect(preview.routes.local[0]?.blockers.map((blocker) => blocker.code)).toEqual([
      "route_capacity_not_supplied",
      "trusted_worker_binding_missing",
    ]);
    expect(preview.routes.cloud[0]?.blockers.map((blocker) => blocker.code)).toEqual([
      "provider_estimate_not_supplied",
      "route_capacity_not_supplied",
      "trusted_worker_binding_missing",
    ]);
    expect(preview.routes.cloud[0]?.cost).toMatchObject({ state: "not_supplied", amountUsd: null, budgetCapUsd: null });
  });

  it("says why each route is blocked in words of its own", () => {
    const input = previewInput();
    input.localRoutes[0]!.capacity.maximumInputBytes = 2_047;
    input.remoteRoutes[0]!.capacity = null as never;
    input.remoteRoutes[0]!.estimateSnapshot = null as never;
    const { local, cloud } = compileFoundryPlanPreview(input).routes;

    expect(local[0]?.blockers).toEqual([
      {
        code: "input_bytes_exceed_route_limit",
        explanation: "The admitted files are larger than this route's declared input limit.",
      },
      expect.objectContaining({ code: "trusted_worker_binding_missing" }),
    ]);
    expect(cloud[0]?.blockers).toEqual([
      {
        code: "provider_estimate_not_supplied",
        explanation:
          "No trusted cloud price snapshot was supplied. The route stays blocked because the preview will not guess a price.",
      },
      {
        code: "route_capacity_not_supplied",
        explanation:
          "No trusted capacity record was supplied for this route, so the preview cannot decide whether the computer is large enough.",
      },
      expect.objectContaining({ code: "trusted_worker_binding_missing" }),
    ]);

    // The one file has exactly 2,048 bytes.
    input.localRoutes[0]!.capacity.maximumInputBytes = 2_048;
    expect(compileFoundryPlanPreview(input).routes.local[0]?.blockers.map((blocker) => blocker.code))
      .toEqual(["trusted_worker_binding_missing"]);
  });

  it("accepts one route alone, on this computer or in the cloud, and refuses none", () => {
    const onThisComputer = compileFoundryPlanPreview({ ...previewInput(), remoteRoutes: [] });
    expect(onThisComputer.routes.local).toHaveLength(1);
    expect(onThisComputer.routes.cloud).toEqual([]);

    const inTheCloud = compileFoundryPlanPreview({ ...previewInput(), localRoutes: [] });
    expect(inTheCloud.routes.local).toEqual([]);
    expect(inTheCloud.routes.cloud).toHaveLength(1);

    expect(() => compileFoundryPlanPreview({ ...previewInput(), localRoutes: [], remoteRoutes: [] }))
      .toThrow("plan preview input is invalid");
  });

  it("refuses a blocked preview without a reason, or with a route that could run", () => {
    const { previewSha256: _previewSha256, ...blocked } = compileFoundryPlanPreview(previewInput());
    const withLocalRoute = (change: Record<string, unknown>) => ({
      ...blocked,
      routes: { ...blocked.routes, local: blocked.routes.local.map((route) => ({ ...route, ...change })) },
    });

    expect(() => computeFoundryPlanPreviewSha256({
      ...blocked,
      planningGate: { status: "blocked", blockers: [] },
    })).toThrow("a blocked gate has at least one");
    expect(() => computeFoundryPlanPreviewSha256(withLocalRoute({ blockers: [] })))
      .toThrow("a blocked plan has at least one");
    expect(() => computeFoundryPlanPreviewSha256(withLocalRoute({
      status: "plan_available",
      blockers: [],
      jobSpecSha256: `sha256:${"e".repeat(64)}`,
    }))).toThrow("a blocked planning gate must withhold artifacts and block every route");
  });

  it("refuses a route whose reasons stand out of order", () => {
    const input = previewInput();
    input.remoteRoutes[0]!.capacity = null as never;
    input.remoteRoutes[0]!.estimateSnapshot = null as never;
    const { previewSha256: _previewSha256, ...preview } = compileFoundryPlanPreview(input);
    // Three reasons the other way round: the one in the middle keeps its place.
    expect(preview.routes.cloud[0]?.blockers).toHaveLength(3);

    expect(() => computeFoundryPlanPreviewSha256({
      ...preview,
      routes: {
        ...preview.routes,
        cloud: preview.routes.cloud.map((route) => ({ ...route, blockers: [...route.blockers].reverse() })),
      },
    })).toThrow("route blockers must be unique and sorted by code");
  });

  it("turns missing workers into an explicit blocker", () => {
    const missingWorkers = compileFoundryPlanPreview(previewInput());
    expect(missingWorkers.status).toBe("blocked_before_recipe");
    expect(missingWorkers.planningGate.blockers[0]).toMatchObject({
      code: "trusted_worker_binding_missing",
      affectedWorkerRoles: expect.arrayContaining([
        "inspect_sources",
        "normalize_point_cloud",
        "package_candidate",
      ]),
    });
    const { previewSha256: _previewSha256, ...blockedPayload } = missingWorkers;
    const falseOutputPayload = {
      ...blockedPayload,
      truthSeparation: {
        ...blockedPayload.truthSeparation,
        outputStageIds: {
          ...blockedPayload.truthSeparation.outputStageIds,
          capturedDerivatives: ["inspect_sources"],
        },
      },
    };
    expect(() => computeFoundryPlanPreviewSha256(falseOutputPayload)).toThrow(
      "a blocked preview cannot claim compiled output stages",
    );
    expect(() => computeFoundryPlanPreviewSha256({
      ...blockedPayload,
      planningGate: { status: "clear", blockers: [] },
    })).toThrow("a clear planning gate must bind the exact compiled artifacts");
  });

  it("rejects manifest substitution, extra credential fields, and preview tampering", () => {
    const input = previewInput();
    const otherManifest = manifest({
      sizeBytes: 2_049,
      sha256: `sha256:${"d".repeat(64)}`,
    });
    expect(() => compileFoundryPlanPreview({
      ...input,
      manifest: otherManifest,
    })).toThrow("not the exact manifest bound by the admission result");
    expect(() => compileFoundryPlanPreview({
      ...input,
      apiKey: "must-not-be-accepted",
    })).toThrow("plan preview input is invalid");

    const preview = compileFoundryPlanPreview(input);
    expect(FoundryPlanPreviewV0Schema.safeParse({
      ...preview,
      human: { ...preview.human, headline: "tampered" },
    }).success).toBe(false);
  });

  it("keeps the production bridge free of filesystem, process, network, and SDK calls", async () => {
    const source = await readFile(new URL("../plan-preview.ts", import.meta.url), "utf8");
    expect(source).not.toMatch(/from\s+["']node:/u);
    expect(source).not.toMatch(/\b(?:fetch|spawn|execFile|fork)\s*\(/u);
    expect(source).not.toMatch(/child_process|node:worker_threads/u);
    expect(source).not.toMatch(/\bprocess\.(?:env|cwd|argv|exit)/u);
    expect(source).not.toMatch(/@aws-sdk|runpod\/sdk|dockerode/u);
  });
});
