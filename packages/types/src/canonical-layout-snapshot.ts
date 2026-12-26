import { z } from "zod";
import { ACTION_MAX_DEPTH, jsonDepth } from "./action-log-batch.js";
import {
  AssetDefinitionIdSchema,
  ConfigurationIdSchema,
  LayoutStyleSchema,
  PlacedObjectIdSchema,
  Vec3Schema,
  VisibilitySchema,
} from "./configuration.js";
import { sha256Hex, stableCanonicalJson, type CanonicalJsonValue } from "./canonical-json.js";
import { FurnitureCategorySchema } from "./furniture.js";
import {
  FloorPlanOutlineSchema,
  SpaceDimensionsSchema,
  SpaceIdSchema,
  SpaceSlugSchema,
} from "./space.js";
import { UserIdSchema } from "./user.js";
import { VenueIdSchema, VenueSlugSchema } from "./venue.js";
import { LayoutProofScenarioAssumptionCategorySchema } from "./layout-proof-object.js";

export const CANONICAL_LAYOUT_SNAPSHOT_V0_SCHEMA_VERSION = "layout_snapshot.v0";
export const CANONICAL_LAYOUT_SNAPSHOT_DOMAIN_PREFIX = "venviewer.layout_snapshot.v0\n";

const SHA256_HEX = /^[a-f0-9]{64}$/;

export { sha256Hex, stableCanonicalJson, type CanonicalJsonValue };

export const CanonicalJsonValueSchema: z.ZodType<CanonicalJsonValue> = z.lazy(() =>
  z.union([
    z.null(),
    z.boolean(),
    z.number(),
    z.string(),
    z.array(CanonicalJsonValueSchema),
    z.record(z.string(), CanonicalJsonValueSchema),
  ]),
);

/**
 * A free-form JSON object a client sends with a request (an AI draft's
 * context, an integration's config, a webhook test payload), refused above
 * `maxBytes` serialized or `ACTION_MAX_DEPTH` deep before any of its values is
 * parsed: zod reports one issue per bad element of an unbounded array, so a
 * 2 MB body of them costs hundreds of megabytes of heap
 * (.claude/gotchas/zod4-semantics.md), and the recursive parse would overflow
 * the stack on deep nesting.
 */
export function boundedJsonObjectSchema(maxBytes: number) {
  return z.preprocess((input, ctx) => {
    let serialized: string | undefined;
    try {
      serialized = JSON.stringify(input);
    } catch {
      serialized = undefined;
    }
    if (serialized === undefined || serialized.length > maxBytes) {
      ctx.addIssue({ code: "too_big", origin: "string", maximum: maxBytes, inclusive: true, input, message: `must be at most ${String(maxBytes)} bytes as JSON` });
      return z.NEVER;
    }
    if (jsonDepth(input) > ACTION_MAX_DEPTH) {
      ctx.addIssue({ code: "custom", input, message: `must be at most ${String(ACTION_MAX_DEPTH)} levels deep` });
      return z.NEVER;
    }
    return input;
  }, z.record(z.string(), CanonicalJsonValueSchema));
}

export const LayoutSnapshotSourceStateSchema = z.enum([
  "saved_configuration",
  "submitted_configuration",
  "approved_configuration",
]);
export type LayoutSnapshotSourceState = z.infer<typeof LayoutSnapshotSourceStateSchema>;

export const LayoutSnapshotAssumptionSourceSchema = z.enum([
  "planner_input",
  "venue_default",
  "policy_bundle",
  "system_default",
  "human_reviewer",
]);
export type LayoutSnapshotAssumptionSource = z.infer<
  typeof LayoutSnapshotAssumptionSourceSchema
>;

export const LayoutSnapshotRoomGeometrySourceSchema = z.enum([
  "space_floor_plan_outline",
  "hand_authored_room_geometry",
  "runtime_manifest",
]);
export type LayoutSnapshotRoomGeometrySource = z.infer<
  typeof LayoutSnapshotRoomGeometrySourceSchema
>;

export const LayoutSnapshotGeneratorTypeSchema = z.enum([
  "human",
  "ai_generated",
  "ai_assisted",
  "template",
  "imported",
]);
export type LayoutSnapshotGeneratorType = z.infer<typeof LayoutSnapshotGeneratorTypeSchema>;

export const LayoutSnapshotUnitsSchema = z.object({
  lengthUnit: z.literal("metre"),
  angleUnit: z.literal("radian"),
  timeUnit: z.literal("iso8601_utc_timestamp"),
  currency: z.literal("GBP").nullable(),
}).strict();
export type LayoutSnapshotUnits = z.infer<typeof LayoutSnapshotUnitsSchema>;

export const LayoutSnapshotTolerancePolicySchema = z.object({
  positionPrecisionM: z.literal(0.001),
  rotationPrecisionRad: z.literal(0.00001),
  scalePrecision: z.literal(0.001),
  floorContainmentToleranceM: z.number().positive().max(1),
  clearanceToleranceM: z.number().positive().max(1),
  currencyPrecisionMinorUnit: z.literal(1),
}).strict();
export type LayoutSnapshotTolerancePolicy = z.infer<
  typeof LayoutSnapshotTolerancePolicySchema
>;

export const LayoutSnapshotAssetDefinitionSchema = z.object({
  assetDefinitionId: AssetDefinitionIdSchema,
  category: FurnitureCategorySchema,
  widthM: z.number().positive().max(100),
  depthM: z.number().positive().max(100),
  heightM: z.number().positive().max(100),
  seatCount: z.number().int().positive().nullable(),
  collisionType: z.string().trim().min(1).max(40),
}).strict();
export type LayoutSnapshotAssetDefinition = z.infer<
  typeof LayoutSnapshotAssetDefinitionSchema
>;

export const LayoutSnapshotPlacedObjectSchema = z.object({
  objectId: PlacedObjectIdSchema,
  assetDefinition: LayoutSnapshotAssetDefinitionSchema,
  position: Vec3Schema,
  rotation: Vec3Schema,
  scale: z.number().positive().max(100),
  sortOrder: z.number().int().nonnegative(),
  groupId: z.string().trim().min(1).max(120).nullable(),
  metadata: z.record(z.string(), CanonicalJsonValueSchema).nullable(),
}).strict();
export type LayoutSnapshotPlacedObject = z.infer<typeof LayoutSnapshotPlacedObjectSchema>;

/**
 * The pieces of a layout that stand in a stack: each piece whose
 * `metadata.stackBaseId` names another piece of the same layout (a member),
 * and each piece so named (a base with members). Stacked chairs are stock, not
 * seating: ten of them are ten chairs kept on one spot, and they seat nobody.
 * Stacked platforms are here too, and they are a raised stage in use; the seat
 * counts read chairs and tables only, so a stage changes them neither way. A
 * `stackBaseId` that names no other piece of the layout makes no stack, so a
 * stray key on an older plan's piece changes nothing.
 *
 * They are left out of the seats a frozen layout has: in the seat check at a
 * phase freeze, and in the seated capacity of the room's timeline, both where
 * the API works it out and where the answer's schema works it out again.
 */
export function layoutStackedObjectIds(
  objects: readonly LayoutSnapshotPlacedObject[],
): ReadonlySet<string> {
  const ids = new Set(objects.map((object) => object.objectId));
  const stacked = new Set<string>();
  for (const object of objects) {
    const baseId = object.metadata?.["stackBaseId"];
    if (typeof baseId !== "string" || baseId === object.objectId || !ids.has(baseId)) continue;
    stacked.add(object.objectId);
    stacked.add(baseId);
  }
  return stacked;
}

export const LayoutSnapshotEventMetadataSchema = z.object({
  eventType: z.string().trim().min(1).max(120).nullable(),
  guestCount: z.number().int().nonnegative(),
  preferredDate: z.string().trim().min(1).max(40).nullable(),
  startTime: z.string().trim().min(1).max(40).nullable(),
  endTime: z.string().trim().min(1).max(40).nullable(),
  specialInstructions: z.string().trim().max(4000).nullable(),
}).strict();
export type LayoutSnapshotEventMetadata = z.infer<
  typeof LayoutSnapshotEventMetadataSchema
>;

export const LayoutSnapshotScenarioAssumptionSchema = z.object({
  category: LayoutProofScenarioAssumptionCategorySchema,
  value: CanonicalJsonValueSchema,
  source: LayoutSnapshotAssumptionSourceSchema,
  sourceReference: z.string().trim().min(1).max(255).nullable(),
}).strict();
export type LayoutSnapshotScenarioAssumption = z.infer<
  typeof LayoutSnapshotScenarioAssumptionSchema
>;

export const LayoutSnapshotVenueRuntimeReferenceSchema = z.object({
  venueId: VenueIdSchema,
  venueSlug: VenueSlugSchema,
  spaceId: SpaceIdSchema,
  spaceSlug: SpaceSlugSchema,
  spaceName: z.string().trim().min(1).max(200),
  floorPlanOutline: FloorPlanOutlineSchema,
  floorPlanOutlineDigest: z.string().regex(SHA256_HEX).nullable(),
  spaceDimensions: SpaceDimensionsSchema,
  roomGeometrySource: LayoutSnapshotRoomGeometrySourceSchema,
  runtimeVenueManifestDigest: z.string().regex(SHA256_HEX).nullable(),
  runtimePackageId: z.string().trim().min(1).max(160).nullable(),
}).strict();
export type LayoutSnapshotVenueRuntimeReference = z.infer<
  typeof LayoutSnapshotVenueRuntimeReferenceSchema
>;

export const LayoutSnapshotPolicyBundleReferenceSchema = z.object({
  policyBundleId: z.string().trim().min(1).max(160),
  policyBundleDigest: z.string().regex(SHA256_HEX).nullable(),
  policyBundleVersion: z.string().trim().min(1).max(80),
  effectiveFrom: z.iso.datetime().nullable(),
  effectiveTo: z.iso.datetime().nullable(),
  jurisdiction: z.string().trim().min(1).max(160),
  venueRuleSet: z.string().trim().min(1).max(160),
  humanReviewRequiredFor: z.array(z.string().trim().min(1).max(160)),
}).strict();
export type LayoutSnapshotPolicyBundleReference = z.infer<
  typeof LayoutSnapshotPolicyBundleReferenceSchema
>;

export const LayoutSnapshotGeneratorProvenanceSchema = z.object({
  generatorType: LayoutSnapshotGeneratorTypeSchema,
  generatorName: z.string().trim().min(1).max(160).nullable(),
  generatorVersion: z.string().trim().min(1).max(80).nullable(),
  promptDigest: z.string().regex(SHA256_HEX).nullable(),
  sourceTemplateId: z.string().trim().min(1).max(160).nullable(),
  humanEditedAfterGeneration: z.boolean(),
  generatedAt: z.iso.datetime().nullable(),
}).strict();
export type LayoutSnapshotGeneratorProvenance = z.infer<
  typeof LayoutSnapshotGeneratorProvenanceSchema
>;

export const CanonicalLayoutSnapshotV0Schema = z.object({
  schemaVersion: z.literal(CANONICAL_LAYOUT_SNAPSHOT_V0_SCHEMA_VERSION),
  configurationId: ConfigurationIdSchema,
  venueId: VenueIdSchema,
  spaceId: SpaceIdSchema,
  layoutName: z.string().trim().min(1).max(200),
  layoutStyle: LayoutStyleSchema,
  visibility: VisibilitySchema,
  guestCount: z.number().int().nonnegative(),
  createdFromConfigurationUpdatedAt: z.iso.datetime(),
  createdBy: UserIdSchema.nullable(),
  snapshotCreatedAt: z.iso.datetime(),
  sourceState: LayoutSnapshotSourceStateSchema,
  units: LayoutSnapshotUnitsSchema,
  tolerancePolicy: LayoutSnapshotTolerancePolicySchema,
  eventMetadata: LayoutSnapshotEventMetadataSchema,
  scenarioAssumptions: z.array(LayoutSnapshotScenarioAssumptionSchema),
  venueRuntime: LayoutSnapshotVenueRuntimeReferenceSchema,
  policyBundle: LayoutSnapshotPolicyBundleReferenceSchema,
  generatorProvenance: LayoutSnapshotGeneratorProvenanceSchema,
  objects: z.array(LayoutSnapshotPlacedObjectSchema),
}).strict();
export type CanonicalLayoutSnapshotV0 = z.infer<typeof CanonicalLayoutSnapshotV0Schema>;

function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function normalizedObject(object: LayoutSnapshotPlacedObject): LayoutSnapshotPlacedObject {
  return {
    ...object,
    position: {
      x: roundTo(object.position.x, 3),
      y: roundTo(object.position.y, 3),
      z: roundTo(object.position.z, 3),
    },
    rotation: {
      x: roundTo(object.rotation.x, 5),
      y: roundTo(object.rotation.y, 5),
      z: roundTo(object.rotation.z, 5),
    },
    scale: roundTo(object.scale, 3),
  };
}

export function normalizeCanonicalLayoutSnapshot(
  snapshot: CanonicalLayoutSnapshotV0,
): CanonicalLayoutSnapshotV0 {
  const parsed = CanonicalLayoutSnapshotV0Schema.parse(snapshot);
  return {
    ...parsed,
    objects: [...parsed.objects]
      .map(normalizedObject)
      .sort((left, right) => left.objectId.localeCompare(right.objectId)),
    scenarioAssumptions: [...parsed.scenarioAssumptions].sort((left, right) => {
      const leftKey = `${left.category}\u0000${left.source}\u0000${stableCanonicalJson(left.value)}`;
      const rightKey = `${right.category}\u0000${right.source}\u0000${stableCanonicalJson(right.value)}`;
      return leftKey.localeCompare(rightKey);
    }),
  };
}

export function canonicalLayoutSnapshotJson(snapshot: CanonicalLayoutSnapshotV0): string {
  return stableCanonicalJson(normalizeCanonicalLayoutSnapshot(snapshot) as CanonicalJsonValue);
}

export function canonicalLayoutSnapshotDigest(snapshot: CanonicalLayoutSnapshotV0): string {
  return sha256Hex(
    `${CANONICAL_LAYOUT_SNAPSHOT_DOMAIN_PREFIX}${canonicalLayoutSnapshotJson(snapshot)}`,
  );
}

export const CANONICAL_LAYOUT_SNAPSHOT_V0_FIXTURE: CanonicalLayoutSnapshotV0 = {
  schemaVersion: CANONICAL_LAYOUT_SNAPSHOT_V0_SCHEMA_VERSION,
  configurationId: "11111111-1111-4111-8111-111111111111",
  venueId: "22222222-2222-4222-8222-222222222222",
  spaceId: "33333333-3333-4333-8333-333333333333",
  layoutName: "Grand Hall saved dinner layout",
  layoutStyle: "dinner-rounds",
  visibility: "private",
  guestCount: 120,
  createdFromConfigurationUpdatedAt: "2026-06-07T10:00:00.000Z",
  createdBy: "44444444-4444-4444-8444-444444444444",
  snapshotCreatedAt: "2026-06-07T10:05:00.000Z",
  sourceState: "saved_configuration",
  units: {
    lengthUnit: "metre",
    angleUnit: "radian",
    timeUnit: "iso8601_utc_timestamp",
    currency: "GBP",
  },
  tolerancePolicy: {
    positionPrecisionM: 0.001,
    rotationPrecisionRad: 0.00001,
    scalePrecision: 0.001,
    floorContainmentToleranceM: 0.01,
    clearanceToleranceM: 0.01,
    currencyPrecisionMinorUnit: 1,
  },
  eventMetadata: {
    eventType: "dinner",
    guestCount: 120,
    preferredDate: null,
    startTime: null,
    endTime: null,
    specialInstructions: null,
  },
  scenarioAssumptions: [
    {
      category: "guest_count",
      value: 120,
      source: "planner_input",
      sourceReference: "configuration.guestCount",
    },
    {
      category: "seating_style",
      value: "dinner-rounds",
      source: "planner_input",
      sourceReference: "configuration.layoutStyle",
    },
  ],
  venueRuntime: {
    venueId: "22222222-2222-4222-8222-222222222222",
    venueSlug: "trades-hall",
    spaceId: "33333333-3333-4333-8333-333333333333",
    spaceSlug: "grand-hall",
    spaceName: "Grand Hall",
    floorPlanOutline: [
      { x: 0, y: 0 },
      { x: 21, y: 0 },
      { x: 21, y: 10.5 },
      { x: 0, y: 10.5 },
    ],
    floorPlanOutlineDigest: null,
    spaceDimensions: {
      width: 21,
      length: 10.5,
      height: 7,
    },
    roomGeometrySource: "space_floor_plan_outline",
    runtimeVenueManifestDigest: null,
    runtimePackageId: null,
  },
  policyBundle: {
    policyBundleId: "trades-hall-planning-draft-v0",
    policyBundleDigest: null,
    policyBundleVersion: "0.0.0",
    effectiveFrom: null,
    effectiveTo: null,
    jurisdiction: "Scotland planning evidence draft",
    venueRuleSet: "trades-hall-draft",
    humanReviewRequiredFor: ["egress_planning", "accessibility_planning"],
  },
  generatorProvenance: {
    generatorType: "human",
    generatorName: null,
    generatorVersion: null,
    promptDigest: null,
    sourceTemplateId: null,
    humanEditedAfterGeneration: false,
    generatedAt: null,
  },
  objects: [
    {
      objectId: "55555555-5555-4555-8555-555555555555",
      assetDefinition: {
        assetDefinitionId: "66666666-6666-4666-8666-666666666666",
        category: "table",
        widthM: 1.83,
        depthM: 1.83,
        heightM: 0.75,
        seatCount: 10,
        collisionType: "circle",
      },
      position: { x: 5.1234, y: 0, z: 4.9876 },
      rotation: { x: 0, y: 0.123456, z: 0 },
      scale: 1.0004,
      sortOrder: 2,
      groupId: null,
      metadata: {
        phase: "dinner",
      },
    },
    {
      objectId: "77777777-7777-4777-8777-777777777777",
      assetDefinition: {
        assetDefinitionId: "88888888-8888-4888-8888-888888888888",
        category: "chair",
        widthM: 0.45,
        depthM: 0.5,
        heightM: 0.9,
        seatCount: 1,
        collisionType: "box",
      },
      position: { x: 7, y: 0, z: 4 },
      rotation: { x: 0, y: 1.570796, z: 0 },
      scale: 1,
      sortOrder: 1,
      groupId: "group_table_1",
      metadata: {
        side: "north",
      },
    },
  ],
};
