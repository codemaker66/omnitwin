import { describe, expect, it } from "vitest";
import {
  FOUNDRY_INPUT_TYPES,
  FOUNDRY_INGEST_MANIFEST_V0,
  FoundryIngestManifestV0Schema,
  type FoundryInputType,
} from "@omnitwin/types";
import {
  compileFoundryStageAssetRoutingV0,
  type FoundryPipelineWorkerRole,
} from "../pipeline-recipe.js";

const NOW = "2026-07-13T10:00:00.000Z";

function asset(
  id: string,
  relativePath: string,
  inputType: FoundryInputType,
  index: number,
  overrides: Record<string, unknown> = {},
) {
  return {
    id,
    sourceRootId: "source-root",
    relativePath,
    inputType,
    mediaType: "application/octet-stream",
    sizeBytes: 100 + index,
    sha256: `sha256:${index.toString(16).padStart(64, "0")}`,
    immutable: true as const,
    captureState: "official_export" as const,
    accessState: "official_export" as const,
    capturedAt: null,
    coordinateFrameId: "venue-control",
    calibrationAssetIds: [],
    parentAssetIds: [],
    rights: {
      basis: "customer_owned" as const,
      commercialUse: "allowed" as const,
      modelTrainingUse: "allowed" as const,
      redistribution: "allowed" as const,
      termsReviewedAt: NOW,
      termsReference: `https://rights.example/${id}`,
      restrictions: [],
    },
    provenanceClass: "captured" as const,
    evidenceKinds: [],
    inspection: {
      geometryValue: "high" as const,
      appearanceValue: "medium" as const,
      calibrationValue: "medium" as const,
      scaleValue: "high" as const,
      metadataKeys: ["fixture"],
      decisiveNextTest: `Inspect ${relativePath}.`,
    },
    notes: [],
    ...overrides,
  };
}

function manifest() {
  const assets = [
    asset("e57-main", "capture.e57", "generic_e57", 1),
    asset("mesh-main", "model.obj", "obj", 2),
    asset("mesh-glb", "model.glb", "glb_gltf", 3),
    asset("image-main", "frame.jpg", "dslr_image", 4),
    asset("video-main", "walkthrough.mp4", "video", 5),
    asset("splat-captured", "scene.spz", "spz", 6),
  ];
  return FoundryIngestManifestV0Schema.parse({
    schemaVersion: FOUNDRY_INGEST_MANIFEST_V0,
    projectId: "project-001",
    createdAt: "2026-07-13T09:59:00.000Z",
    createdBy: "intake@example.test",
    sourceRoots: [{
      id: "source-root",
      kind: "local_directory",
      displayName: "Read-only sources",
      locationRedacted: "FOUNDRY_SOURCE_ROOT",
      caseSensitivity: "insensitive",
      readOnly: true,
    }],
    coordinateFrames: [{
      id: "venue-control",
      kind: "venue_control",
      units: "meters",
      handedness: "right",
      upAxis: "z",
      authority: "measured",
      provenanceAssetIds: assets.map((candidate) => candidate.id),
      crs: null,
    }],
    transforms: [],
    assets,
    provenanceEdges: [],
    generatedRegions: [],
    legalReviewState: "approved",
    sourceMutationPermitted: false,
  });
}

function mixedProvenanceManifest() {
  const base = manifest();
  const generatedMask = asset(
    "generated-mask",
    "generated/mask.json",
    "evidence_record",
    7,
    {
      captureState: "reference",
      coordinateFrameId: null,
      evidenceKinds: ["mask"],
    },
  );
  const generatedSplat = asset(
    "generated-splat",
    "generated/scene.spz",
    "spz",
    8,
    {
      captureState: "derived",
      provenanceClass: "generated_cinematic",
      parentAssetIds: ["e57-main", "generated-mask"],
    },
  );
  const assets = [
    ...base.assets,
    asset("control-main", "control.json", "control_network", 9),
    asset("splat-enhanced", "enhanced/scene.spz", "spz", 10, {
      provenanceClass: "enhanced_captured",
    }),
    generatedMask,
    generatedSplat,
  ];
  return FoundryIngestManifestV0Schema.parse({
    ...base,
    coordinateFrames: base.coordinateFrames.map((frame) => ({
      ...frame,
      provenanceAssetIds: assets.map((candidate) => candidate.id),
    })),
    assets,
    provenanceEdges: [{
      id: "generated-splat-edge",
      operationId: "generated-splat-operation",
      inputAssetIds: ["e57-main", "generated-mask"],
      outputAssetId: "generated-splat",
      operationVersion: "v1",
      environmentDigest: `sha256:${"a".repeat(64)}`,
      createdAt: NOW,
    }],
    generatedRegions: [{
      id: "generated-splat-region",
      outputAssetId: "generated-splat",
      sourceAssetIds: ["e57-main"],
      maskAssetId: "generated-mask",
      provenanceClass: "generated_cinematic",
      modelName: "fixture-model",
      modelVersion: "v1",
      checkpointSha256: `sha256:${"b".repeat(64)}`,
      promptOrConditionDigest: `sha256:${"c".repeat(64)}`,
      confidence: 0.75,
      exportRestrictions: ["Fixture output remains separately labelled."],
      truthModeDisclosure:
        "This fixture region is generated appearance and is never measured geometry.",
    }],
  });
}

describe("Foundry stage asset routing", () => {
  it("routes mixed modalities through exact source lanes and a stable non-linear DAG", () => {
    const sourceManifest = mixedProvenanceManifest();
    const options = {
      hdAppearance: "captured_only" as const,
      includeSemanticInference: false,
      buildOperationalMesh: true,
      buildNeuralRepresentation: false,
    };
    const routes = compileFoundryStageAssetRoutingV0(sourceManifest, options);
    const byRole = new Map(routes.map((route) => [route.role, route] as const));
    const allAssetIds = [
      "control-main",
      "e57-main",
      "generated-mask",
      "generated-splat",
      "image-main",
      "mesh-glb",
      "mesh-main",
      "splat-captured",
      "splat-enhanced",
      "video-main",
    ];
    const measuredSourceIds = [
      "control-main",
      "e57-main",
      "image-main",
      "mesh-glb",
      "mesh-main",
      "video-main",
    ];

    expect(routes.map((route) => route.role)).toEqual([
      "inspect_sources",
      "normalize_point_cloud",
      "normalize_mesh",
      "extract_video_frames",
      "reconstruct_from_images",
      "register_sources",
      "fuse_measured_geometry",
      "build_operational_mesh",
      "enhance_captured_appearance",
      "qa_candidate",
      "package_candidate",
    ]);
    expect(byRole.get("inspect_sources")).toEqual({
      role: "inspect_sources",
      dependsOn: [],
      inputAssetIds: allAssetIds,
    });
    expect(byRole.get("normalize_point_cloud")).toEqual({
      role: "normalize_point_cloud",
      dependsOn: ["inspect_sources"],
      inputAssetIds: ["e57-main"],
    });
    expect(byRole.get("normalize_mesh")).toEqual({
      role: "normalize_mesh",
      dependsOn: ["inspect_sources"],
      inputAssetIds: ["mesh-glb", "mesh-main"],
    });
    expect(byRole.get("extract_video_frames")).toEqual({
      role: "extract_video_frames",
      dependsOn: ["inspect_sources"],
      inputAssetIds: ["video-main"],
    });
    expect(byRole.get("reconstruct_from_images")).toEqual({
      role: "reconstruct_from_images",
      dependsOn: ["inspect_sources", "extract_video_frames"],
      inputAssetIds: ["image-main", "video-main"],
    });
    expect(byRole.get("register_sources")).toEqual({
      role: "register_sources",
      dependsOn: [
        "normalize_point_cloud",
        "normalize_mesh",
        "reconstruct_from_images",
      ],
      inputAssetIds: measuredSourceIds,
    });
    expect(byRole.get("fuse_measured_geometry")).toEqual({
      role: "fuse_measured_geometry",
      dependsOn: ["register_sources"],
      inputAssetIds: measuredSourceIds,
    });
    expect(byRole.get("build_operational_mesh")).toEqual({
      role: "build_operational_mesh",
      dependsOn: ["fuse_measured_geometry"],
      inputAssetIds: measuredSourceIds,
    });
    expect(byRole.get("enhance_captured_appearance")).toEqual({
      role: "enhance_captured_appearance",
      dependsOn: ["build_operational_mesh"],
      inputAssetIds: [
        "control-main",
        "e57-main",
        "image-main",
        "mesh-glb",
        "mesh-main",
        "splat-captured",
        "video-main",
      ],
    });
    expect(byRole.get("qa_candidate")).toEqual({
      role: "qa_candidate",
      dependsOn: ["enhance_captured_appearance"],
      inputAssetIds: allAssetIds,
    });
    expect(byRole.get("package_candidate")).toEqual({
      role: "package_candidate",
      dependsOn: ["qa_candidate"],
      inputAssetIds: allAssetIds,
    });
  });

  it("keeps enhanced/generated splats outside measured geometry and is order-independent", () => {
    const sourceManifest = mixedProvenanceManifest();
    const options = {
      hdAppearance: "pretrained_inference" as const,
      includeSemanticInference: true,
      buildOperationalMesh: true,
      buildNeuralRepresentation: false,
    };
    const routes = compileFoundryStageAssetRoutingV0(sourceManifest, options);
    const measuredRoles = new Set<FoundryPipelineWorkerRole>([
      "normalize_point_cloud",
      "normalize_mesh",
      "reconstruct_from_images",
      "register_sources",
      "fuse_measured_geometry",
      "build_operational_mesh",
    ]);
    const provenanceById = new Map(
      sourceManifest.assets.map((candidate) => [candidate.id, candidate.provenanceClass]),
    );
    expect(
      routes
        .filter((route) => measuredRoles.has(route.role))
        .flatMap((route) => route.inputAssetIds)
        .every((assetId) => provenanceById.get(assetId) === "captured"),
    ).toBe(true);
    expect(
      routes
        .filter((route) => measuredRoles.has(route.role))
        .flatMap((route) => route.inputAssetIds)
        .some((assetId) =>
          ["splat-captured", "splat-enhanced", "generated-splat"].includes(assetId)
        ),
    ).toBe(false);
    expect(routes.find((route) => route.role === "infer_hd_appearance")?.inputAssetIds)
      .toEqual([
        "control-main",
        "e57-main",
        "image-main",
        "mesh-glb",
        "mesh-main",
        "splat-captured",
        "splat-enhanced",
        "video-main",
      ]);
    expect(
      routes
        .filter((route) =>
          !["inspect_sources", "qa_candidate", "package_candidate"].includes(route.role)
        )
        .every((route) => !route.inputAssetIds.includes("generated-splat")),
    ).toBe(true);

    const reordered = FoundryIngestManifestV0Schema.parse({
      ...sourceManifest,
      assets: [...sourceManifest.assets].reverse(),
      provenanceEdges: [...sourceManifest.provenanceEdges].reverse(),
      generatedRegions: [...sourceManifest.generatedRegions].reverse(),
    });
    expect(compileFoundryStageAssetRoutingV0(reordered, options)).toEqual(routes);
  });

  it("gives semantics a lane of its own in a captured-only plan, with the floor plan among its files", () => {
    const base = mixedProvenanceManifest();
    const assets = [...base.assets, asset("plan-main", "plan.pdf", "floor_plan", 11)];
    const sourceManifest = FoundryIngestManifestV0Schema.parse({
      ...base,
      coordinateFrames: base.coordinateFrames.map((frame) => ({
        ...frame,
        provenanceAssetIds: assets.map((candidate) => candidate.id),
      })),
      assets,
    });
    const options = {
      hdAppearance: "captured_only" as const,
      includeSemanticInference: true,
      buildOperationalMesh: false,
      buildNeuralRepresentation: false,
    };
    const lanes = (chosen: typeof options) => compileFoundryStageAssetRoutingV0(sourceManifest, chosen)
      .filter((route) => route.role === "infer_semantics" || route.role === "infer_hd_appearance");

    expect(lanes(options)).toEqual([{
      role: "infer_semantics",
      dependsOn: ["enhance_captured_appearance"],
      inputAssetIds: [
        "control-main", "e57-main", "image-main", "mesh-glb", "mesh-main",
        "plan-main", "splat-captured", "splat-enhanced", "video-main",
      ],
    }]);
    expect(lanes({ ...options, includeSemanticInference: false })).toEqual([]);
  });

  it("adds the two AI steps for a single captured picture, and only when they are asked for", () => {
    const base = manifest();
    const sourceManifest = FoundryIngestManifestV0Schema.parse({
      ...base,
      coordinateFrames: base.coordinateFrames.map((frame) => ({
        ...frame,
        provenanceAssetIds: ["image-main"],
      })),
      assets: base.assets.filter((candidate) => candidate.id === "image-main"),
    });
    const roles = (
      hdAppearance: "captured_only" | "pretrained_inference",
      includeSemanticInference: boolean,
    ) => compileFoundryStageAssetRoutingV0(sourceManifest, {
      hdAppearance,
      includeSemanticInference,
      buildOperationalMesh: false,
      buildNeuralRepresentation: false,
    }).map((route) => route.role);
    const before = [
      "inspect_sources",
      "reconstruct_from_images",
      "register_sources",
      "fuse_measured_geometry",
      "enhance_captured_appearance",
    ];
    const after = ["qa_candidate", "package_candidate"];

    expect(roles("captured_only", false)).toEqual([...before, ...after]);
    expect(roles("pretrained_inference", true)).toEqual([
      ...before,
      "infer_hd_appearance",
      "infer_semantics",
      ...after,
    ]);
  });

  it("hands every step the files of the steps before it, for each kind of file alone and beside a picture", () => {
    const base = manifest();
    const picture = asset("image-main", "frame.jpg", "dslr_image", 4);
    for (const inputType of FOUNDRY_INPUT_TYPES) {
      if (inputType === "xgrids_xbin") continue; // refused before any step is chosen
      const other = asset("other", "other.file", inputType, 5, {
        evidenceKinds: inputType === "evidence_record" ? ["mask"] : [],
      });
      for (const [assets, buildOperationalMesh] of [
        [[other], true], [[other], false], [[picture, other], true], [[picture, other], false],
      ] as const) {
        const routes = compileFoundryStageAssetRoutingV0({
          ...base,
          coordinateFrames: base.coordinateFrames.map((frame) => ({
            ...frame,
            provenanceAssetIds: assets.map((candidate) => candidate.id),
          })),
          assets,
        }, {
          hdAppearance: "rights_gated_training",
          includeSemanticInference: true,
          buildOperationalMesh,
          buildNeuralRepresentation: true,
        });
        expect(new Set(routes.map((route) => route.role)).size, inputType).toBe(routes.length);
        for (const [index, route] of routes.entries()) {
          const step = `${inputType}, ${String(assets.length)} files: ${route.role}`;
          expect(route.inputAssetIds, step).not.toEqual([]);
          for (const role of route.dependsOn) {
            const earlier = routes.slice(0, index).find((candidate) => candidate.role === role);
            expect(earlier, step).toBeDefined();
            if (role === "inspect_sources") continue; // looks at every file, also those a step has no use for
            expect(route.inputAssetIds, step).toEqual(expect.arrayContaining([...earlier?.inputAssetIds ?? []]));
          }
        }
      }
    }
  });

  it("orders punctuation-bearing asset IDs by explicit code-unit order", () => {
    const base = manifest();
    const assets = [
      asset("a_1", "captures/a_1.e57", "generic_e57", 91),
      asset("a.1", "captures/a.1.e57", "generic_e57", 92),
      asset("a-1", "captures/a-1.e57", "generic_e57", 90),
    ];
    const sourceManifest = FoundryIngestManifestV0Schema.parse({
      ...base,
      coordinateFrames: base.coordinateFrames.map((frame) => ({
        ...frame,
        provenanceAssetIds: assets.map((candidate) => candidate.id),
      })),
      assets,
    });
    const options = {
      hdAppearance: "captured_only" as const,
      includeSemanticInference: false,
      buildOperationalMesh: true,
      buildNeuralRepresentation: false,
    };
    const routes = compileFoundryStageAssetRoutingV0(sourceManifest, options);

    expect(routes.find((route) => route.role === "inspect_sources")?.inputAssetIds)
      .toEqual(["a-1", "a.1", "a_1"]);
    expect(routes.find((route) => route.role === "normalize_point_cloud")?.inputAssetIds)
      .toEqual(["a-1", "a.1", "a_1"]);
    expect(compileFoundryStageAssetRoutingV0({
      ...sourceManifest,
      assets: [...sourceManifest.assets].reverse(),
    }, options)).toEqual(routes);
  });

  it("blocks raw XBIN when no verified processing route exists", () => {
    const base = manifest();
    const xbinManifest = FoundryIngestManifestV0Schema.parse({
      ...base,
      assets: [
        ...base.assets,
        asset("xgrids-main", "capture.xbin", "xgrids_xbin", 99, {
          captureState: "reference",
          accessState: "blocked_technical",
          coordinateFrameId: null,
        }),
      ],
    });
    const options = {
      hdAppearance: "captured_only",
      includeSemanticInference: false,
      buildOperationalMesh: true,
      buildNeuralRepresentation: false,
    } as const;
    expect(() => compileFoundryStageAssetRoutingV0(xbinManifest, options))
      .toThrow("Raw XGRIDS .xbin assets have no verified processing route");
  });

  it("keeps opaque vendor containers in inspection, QA, and package lanes only", () => {
    const base = manifest();
    const opaqueIds = ["lcc-main", "lcc2-main", "matterpak-main", "mcap-main"];
    const sourceManifest = FoundryIngestManifestV0Schema.parse({
      ...base,
      assets: [
        ...base.assets,
        asset("lcc-main", "archive/scene.lcc", "lcc", 70),
        asset("lcc2-main", "archive/scene.lcc2", "lcc2", 71),
        asset("matterpak-main", "archive/space.zip", "matterpak_bundle", 72),
        asset("mcap-main", "archive/sensors.mcap", "sensor_log_mcap", 73),
      ],
    });
    const routes = compileFoundryStageAssetRoutingV0(sourceManifest, {
      hdAppearance: "captured_only",
      includeSemanticInference: false,
      buildOperationalMesh: true,
      buildNeuralRepresentation: false,
    });
    for (const opaqueId of opaqueIds) {
      expect(
        routes
          .filter((route) => route.inputAssetIds.includes(opaqueId))
          .map((route) => route.role),
      ).toEqual(["inspect_sources", "qa_candidate", "package_candidate"]);
    }
  });
});
