import {
  FoundryIngestManifestV0Schema,
  type FoundryIngestManifestV0,
  type FoundryInputType,
} from "@omnitwin/types";
import { z } from "zod";
import { compareCanonicalStrings } from "./canonical-order.js";
import { FoundryIntegrityError } from "./errors.js";

export const FOUNDRY_PIPELINE_WORKER_ROLES = [
  "inspect_sources",
  "decode_xgrids",
  "normalize_point_cloud",
  "normalize_mesh",
  "extract_video_frames",
  "reconstruct_from_images",
  "register_sources",
  "fuse_measured_geometry",
  "build_operational_mesh",
  "enhance_captured_appearance",
  "infer_hd_appearance",
  "infer_semantics",
  "optimize_neural_scene",
  "qa_candidate",
  "package_candidate",
] as const;

export const FoundryPipelineWorkerRoleSchema = z.enum(
  FOUNDRY_PIPELINE_WORKER_ROLES,
);
export type FoundryPipelineWorkerRole = z.infer<
  typeof FoundryPipelineWorkerRoleSchema
>;

export const FoundryReconstructionRecipeOptionsV0Schema = z
  .object({
    hdAppearance: z.enum([
      "captured_only",
      "pretrained_inference",
      "rights_gated_training",
    ]),
    includeSemanticInference: z.boolean(),
    buildOperationalMesh: z.boolean(),
    buildNeuralRepresentation: z.boolean(),
  })
  .strict()
  .superRefine((options, ctx) => {
    if (
      options.buildNeuralRepresentation &&
      options.hdAppearance !== "rights_gated_training"
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["buildNeuralRepresentation"],
        message: "neural scene optimization requires the explicit rights-gated training mode",
      });
    }
  });
export type FoundryReconstructionRecipeOptionsV0 = z.infer<
  typeof FoundryReconstructionRecipeOptionsV0Schema
>;

const POINT_CLOUD_TYPES: ReadonlySet<FoundryInputType> = new Set([
  "matterport_e57",
  "generic_e57",
  "las_laz",
  "xyz_point_cloud",
  "ply_point_cloud",
  "rgbd",
]);
const MESH_TYPES: ReadonlySet<FoundryInputType> = new Set([
  "obj",
  "fbx",
  "glb_gltf",
  "cad_bim",
  "openusd",
]);
const IMAGE_TYPES: ReadonlySet<FoundryInputType> = new Set([
  "matterport_panorama",
  "dslr_image",
  "generic_image",
  "panorama_360",
  "phone_image",
  "drone_media",
]);
const APPEARANCE_SPLAT_TYPES: ReadonlySet<FoundryInputType> = new Set([
  "spz",
  "sog",
  "gaussian_ply",
]);
const VISUAL_TYPES: ReadonlySet<FoundryInputType> = new Set<FoundryInputType>([
  ...POINT_CLOUD_TYPES,
  ...MESH_TYPES,
  ...IMAGE_TYPES,
  "video",
  ...APPEARANCE_SPLAT_TYPES,
]);
const RECONSTRUCTION_SUPPORT_TYPES: ReadonlySet<FoundryInputType> = new Set([
  "calibration_bundle",
  "trajectory",
  "colmap_database",
  "colmap_sparse_model",
]);
const REGISTRATION_SUPPORT_TYPES: ReadonlySet<FoundryInputType> = new Set([
  "imu",
  "gnss_rtk",
  "calibration_bundle",
  "trajectory",
  "control_network",
  "colmap_database",
  "colmap_sparse_model",
]);
const SEMANTIC_CONTEXT_TYPES: ReadonlySet<FoundryInputType> = new Set([
  ...VISUAL_TYPES,
  "floor_plan",
]);

const PIPELINE_ROLE_ORDER = new Map<FoundryPipelineWorkerRole, number>(
  FOUNDRY_PIPELINE_WORKER_ROLES.map((role, index) => [role, index]),
);

export interface FoundryStageAssetRouteV0 {
  readonly role: FoundryPipelineWorkerRole;
  readonly dependsOn: readonly FoundryPipelineWorkerRole[];
  readonly inputAssetIds: readonly string[];
}

export type FoundryStageAssetRoutingV0 = readonly FoundryStageAssetRouteV0[];

function fail(code: string, message: string): never {
  throw new FoundryIntegrityError(code, message);
}

function sortedUnique(values: readonly string[]): string[] {
  return [...new Set(values)].sort(compareCanonicalStrings);
}

function sortedRoles(
  values: readonly FoundryPipelineWorkerRole[],
): FoundryPipelineWorkerRole[] {
  return [...new Set(values)].sort(
    (left, right) =>
      (PIPELINE_ROLE_ORDER.get(left) ?? Number.MAX_SAFE_INTEGER) -
      (PIPELINE_ROLE_ORDER.get(right) ?? Number.MAX_SAFE_INTEGER),
  );
}

/**
 * Compiles the exact manifest assets that each planning stage may read.
 * It is deterministic, performs no I/O, and grants no execution authority.
 */
export function compileFoundryStageAssetRoutingV0(
  manifestInput: unknown,
  optionsInput: unknown,
): FoundryStageAssetRoutingV0 {
  const manifest = FoundryIngestManifestV0Schema.parse(manifestInput);
  const options = FoundryReconstructionRecipeOptionsV0Schema.parse(optionsInput);
  const assets = [...manifest.assets].sort((left, right) =>
    compareCanonicalStrings(left.id, right.id)
  );
  const allAssetIds = assets.map((asset) => asset.id);
  const xbinAssetIds = assets
    .filter((asset) => asset.inputType === "xgrids_xbin")
    .map((asset) => asset.id);
  if (xbinAssetIds.length > 0) {
    fail(
      "PIPELINE_INPUT_UNROUTABLE_XGRIDS_XBIN",
      `Raw XGRIDS .xbin assets have no verified processing route: ${xbinAssetIds.join(", ")}.`,
    );
  }

  const ids = (
    predicate: (asset: FoundryIngestManifestV0["assets"][number]) => boolean,
  ): string[] => assets.filter(predicate).map((asset) => asset.id);
  const captured = (asset: FoundryIngestManifestV0["assets"][number]): boolean =>
    asset.provenanceClass === "captured";
  const capturedPointCloudIds = ids(
    (asset) => captured(asset) && POINT_CLOUD_TYPES.has(asset.inputType),
  );
  const capturedMeshIds = ids(
    (asset) => captured(asset) && MESH_TYPES.has(asset.inputType),
  );
  const capturedImageIds = ids(
    (asset) => captured(asset) && IMAGE_TYPES.has(asset.inputType),
  );
  const capturedVideoIds = ids(
    (asset) => captured(asset) && asset.inputType === "video",
  );
  const capturedReconstructionSupportIds = ids(
    (asset) => captured(asset) && RECONSTRUCTION_SUPPORT_TYPES.has(asset.inputType),
  );
  const capturedRegistrationSupportIds = ids(
    (asset) => captured(asset) && REGISTRATION_SUPPORT_TYPES.has(asset.inputType),
  );
  const measuredGeometrySourceIds = sortedUnique([
    ...capturedPointCloudIds,
    ...capturedMeshIds,
    ...capturedImageIds,
    ...capturedVideoIds,
  ]);
  const measuredGeometrySourceIdSet = new Set(measuredGeometrySourceIds);
  const referencedRegistrationAssetIds = new Set<string>();
  for (const asset of assets) {
    if (!measuredGeometrySourceIdSet.has(asset.id)) continue;
    for (const calibrationAssetId of asset.calibrationAssetIds) {
      referencedRegistrationAssetIds.add(calibrationAssetId);
    }
  }
  for (const transform of manifest.transforms) {
    if (transform.state !== "reviewed") continue;
    const referencedIds = [
      ...transform.provenanceAssetIds,
      transform.transformArtifactAssetId,
      transform.residualReportAssetId,
      transform.projectionArtifactAssetId,
      transform.reviewerAttestationAssetId,
    ].filter((value): value is string => value !== null);
    for (const referencedId of referencedIds) {
      referencedRegistrationAssetIds.add(referencedId);
    }
  }
  const capturedReferencedRegistrationAssetIds = ids(
    (asset) => captured(asset) && referencedRegistrationAssetIds.has(asset.id),
  );
  const registeredSourceIds = sortedUnique([
    ...measuredGeometrySourceIds,
    ...capturedRegistrationSupportIds,
    ...capturedReferencedRegistrationAssetIds,
  ]);
  const reconstructionSourceIds = sortedUnique([
    ...capturedImageIds,
    ...capturedVideoIds,
    ...capturedReconstructionSupportIds,
  ]);
  const capturedAppearanceIds = ids(
    (asset) => captured(asset) && VISUAL_TYPES.has(asset.inputType),
  );
  const conditionable = (asset: FoundryIngestManifestV0["assets"][number]): boolean =>
    asset.provenanceClass === "captured" || asset.provenanceClass === "enhanced_captured";
  const conditionableAppearanceIds = ids(
    (asset) => conditionable(asset) && VISUAL_TYPES.has(asset.inputType),
  );
  const semanticContextIds = ids(
    (asset) => conditionable(asset) && SEMANTIC_CONTEXT_TYPES.has(asset.inputType),
  );

  const routes: FoundryStageAssetRouteV0[] = [];
  const addRoute = (
    role: FoundryPipelineWorkerRole,
    dependsOn: readonly FoundryPipelineWorkerRole[],
    inputAssetIds: readonly string[],
  ): void => {
    routes.push({
      role,
      dependsOn: sortedRoles(dependsOn),
      inputAssetIds: sortedUnique(inputAssetIds),
    });
  };

  addRoute("inspect_sources", [], allAssetIds);
  if (capturedPointCloudIds.length > 0) {
    addRoute("normalize_point_cloud", ["inspect_sources"], capturedPointCloudIds);
  }
  if (capturedMeshIds.length > 0) {
    addRoute("normalize_mesh", ["inspect_sources"], capturedMeshIds);
  }
  if (capturedVideoIds.length > 0) {
    addRoute("extract_video_frames", ["inspect_sources"], capturedVideoIds);
  }
  if (capturedImageIds.length + capturedVideoIds.length > 0) {
    addRoute(
      "reconstruct_from_images",
      [
        "inspect_sources",
        ...(capturedVideoIds.length > 0 ? ["extract_video_frames" as const] : []),
      ],
      reconstructionSourceIds,
    );
  }

  const geometryProducerRoles = routes
    .filter((route) =>
      route.role === "normalize_point_cloud" || route.role === "normalize_mesh" ||
      route.role === "reconstruct_from_images"
    )
    .map((route) => route.role);
  let geometryTerminalRole: FoundryPipelineWorkerRole | null = null;
  if (geometryProducerRoles.length > 0) {
    addRoute("register_sources", geometryProducerRoles, registeredSourceIds);
    addRoute("fuse_measured_geometry", ["register_sources"], registeredSourceIds);
    geometryTerminalRole = "fuse_measured_geometry";
    if (options.buildOperationalMesh) {
      addRoute("build_operational_mesh", ["fuse_measured_geometry"], registeredSourceIds);
      geometryTerminalRole = "build_operational_mesh";
    }
  }

  let appearanceBaseRole: FoundryPipelineWorkerRole | null = geometryTerminalRole;
  let appearanceSourceIds = geometryTerminalRole === null ? [] : registeredSourceIds;
  if (capturedAppearanceIds.length > 0) {
    appearanceSourceIds = sortedUnique([
      ...appearanceSourceIds,
      ...capturedAppearanceIds,
    ]);
    addRoute(
      "enhance_captured_appearance",
      [geometryTerminalRole ?? "inspect_sources"],
      appearanceSourceIds,
    );
    appearanceBaseRole = "enhance_captured_appearance";
  }
  if (
    options.hdAppearance !== "captured_only" &&
    conditionableAppearanceIds.length > 0
  ) {
    appearanceSourceIds = sortedUnique([
      ...appearanceSourceIds,
      ...conditionableAppearanceIds,
    ]);
    addRoute(
      "infer_hd_appearance",
      [appearanceBaseRole ?? "inspect_sources"],
      appearanceSourceIds,
    );
  }
  if (options.includeSemanticInference && semanticContextIds.length > 0) {
    addRoute(
      "infer_semantics",
      [appearanceBaseRole ?? "inspect_sources"],
      sortedUnique([...appearanceSourceIds, ...semanticContextIds]),
    );
  }
  if (options.buildNeuralRepresentation && geometryTerminalRole !== null) {
    addRoute(
      "optimize_neural_scene",
      ["fuse_measured_geometry"],
      registeredSourceIds,
    );
  }

  const referencedDependencies = new Set(
    routes.flatMap((route) => route.dependsOn),
  );
  const terminalRoles = routes
    .map((route) => route.role)
    .filter((role) => role !== "inspect_sources" && !referencedDependencies.has(role));
  addRoute(
    "qa_candidate",
    terminalRoles.length > 0 ? terminalRoles : ["inspect_sources"],
    allAssetIds,
  );
  addRoute("package_candidate", ["qa_candidate"], allAssetIds);
  const routeByRole = new Map(routes.map((route) => [route.role, route] as const));
  const routeIndexByRole = new Map(routes.map((route, index) => [route.role, index] as const));
  const routeSourceIdsByRole = new Map(
    routes.map((route) => [route.role, new Set(route.inputAssetIds)] as const),
  );
  if (routeByRole.size !== routes.length) {
    fail("PIPELINE_ROUTING_ROLE_DUPLICATE", "Deterministic stage routing contains a duplicate role.");
  }
  for (const [routeIndex, route] of routes.entries()) {
    if (route.inputAssetIds.length === 0) {
      fail(
        "PIPELINE_ROUTING_SOURCE_SET_EMPTY",
        `Stage ${route.role} has no meaningful manifest-source input.`,
      );
    }
    for (const dependencyRole of route.dependsOn) {
      const dependency = routeByRole.get(dependencyRole);
      if (
        dependency === undefined ||
        (routeIndexByRole.get(dependencyRole) ?? Number.MAX_SAFE_INTEGER) >= routeIndex
      ) {
        fail(
          "PIPELINE_ROUTING_SOURCE_CLOSURE_INVALID",
          `Stage ${route.role} has an invalid dependency on ${dependencyRole}.`,
        );
      }
      if (
        dependencyRole !== "inspect_sources" &&
        dependency.inputAssetIds.some(
          (assetId) => routeSourceIdsByRole.get(route.role)?.has(assetId) !== true,
        )
      ) {
        fail(
          "PIPELINE_ROUTING_SOURCE_CLOSURE_INVALID",
          `Stage ${route.role} does not preserve the manifest-source closure of ${dependencyRole}.`,
        );
      }
    }
  }
  return routes;
}
