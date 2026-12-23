import { and, count, desc, eq, inArray, isNull, or, type Column } from "drizzle-orm";
import { z } from "zod";
import {
  CheckResultSchema,
  EvidenceItemSchema,
  EvidencePackBundleSchema,
  EvidencePackPayloadSchema,
  EvidencePackSchema,
  EvidenceRuntimeStatusSchema,
  EvidenceStalenessSchema,
  ReviewGateSchema,
  ReviewGateStatusSchema,
  AssumptionRecordSchema,
  ClaimStateSchema,
  TruthModeSummarySchema,
  evidencePackPayloadDigest,
  safePlanningLanguage,
  type AssumptionRecord,
  type CheckResult,
  type ConfigurationSheetSnapshot,
  type EvidenceItem,
  type EvidencePack,
  type EvidencePackBundle,
  type EvidencePackPayload,
  type EvidenceTargetType,
  type ReviewGate,
  type TruthModeSummary,
} from "@omnitwin/types";
import {
  assumptionRecords,
  checkResults,
  claimStates,
  configurations,
  evidenceItems,
  evidencePackItems,
  evidencePacks,
  generalAuditLog,
  reviewGates,
  runtimePackages,
  spaces,
  staleEvidenceEvents,
  users,
  venues,
} from "../db/schema.js";
import type { Database } from "../db/client.js";
import { assetSlugOfVenue } from "../lib/asset-venue-slug.js";
import { canManageVenue } from "../utils/query.js";
import { PG_UNIQUE_VIOLATION, pgConstraintName, pgErrorCode } from "./booking-mutations.js";
import { getLatestApprovedSnapshot } from "./sheet-snapshot.js";

type EvidenceItemRow = typeof evidenceItems.$inferSelect;
type CheckResultRow = typeof checkResults.$inferSelect;
type AssumptionRecordRow = typeof assumptionRecords.$inferSelect;
type ReviewGateRow = typeof reviewGates.$inferSelect;
type ClaimStateRow = typeof claimStates.$inferSelect;
type EvidencePackRow = typeof evidencePacks.$inferSelect;
type RuntimePackageRow = typeof runtimePackages.$inferSelect;

export class EvidenceSourceNotFoundError extends Error {
  constructor(readonly configId: string) {
    super(`Configuration ${configId} was not found.`);
  }
}

export class ApprovedSnapshotRequiredError extends Error {
  constructor(readonly configId: string) {
    super(`Configuration ${configId} does not have an approved snapshot.`);
  }
}

function dateToIso(value: Date | null): string | null {
  return value === null ? null : value.toISOString();
}

function numberFromDb(value: string | number | null): number | null {
  if (value === null) return null;
  if (typeof value === "number") return value;
  return Number(value);
}

function serializeEvidenceItem(row: EvidenceItemRow): EvidenceItem {
  return EvidenceItemSchema.parse({
    id: row.id,
    configId: row.configId,
    targetType: row.targetType,
    targetId: row.targetId,
    itemType: row.itemType,
    sourceType: row.sourceType,
    sourceLabel: row.sourceLabel,
    confidence: row.confidence,
    status: row.status,
    staleState: row.staleState,
    wording: row.wording,
    metadata: row.metadata,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  });
}

function serializeCheckResult(row: CheckResultRow): CheckResult {
  return CheckResultSchema.parse({
    id: row.id,
    evidenceItemId: row.evidenceItemId,
    configId: row.configId,
    targetType: row.targetType,
    targetId: row.targetId,
    checkType: row.checkType,
    status: row.status,
    severity: row.severity,
    message: row.message,
    measuredValue: numberFromDb(row.measuredValue),
    thresholdValue: numberFromDb(row.thresholdValue),
    unit: row.unit,
    sourceLabel: row.sourceLabel,
    createdAt: row.createdAt.toISOString(),
  });
}

function serializeAssumption(row: AssumptionRecordRow): AssumptionRecord {
  return AssumptionRecordSchema.parse({
    id: row.id,
    configId: row.configId,
    targetType: row.targetType,
    targetId: row.targetId,
    assumptionType: row.assumptionType,
    value: row.value,
    sourceLabel: row.sourceLabel,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
  });
}

function serializeReviewGate(row: ReviewGateRow): ReviewGate {
  return ReviewGateSchema.parse({
    id: row.id,
    configId: row.configId,
    targetType: row.targetType,
    targetId: row.targetId,
    gateType: row.gateType,
    status: row.status,
    title: row.title,
    description: row.description,
    requiredRole: row.requiredRole,
    decisionBy: row.decisionBy,
    decisionAt: dateToIso(row.decisionAt),
    decisionNote: row.decisionNote,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  });
}

function serializeClaimState(row: ClaimStateRow) {
  return ClaimStateSchema.parse({
    id: row.id,
    configId: row.configId,
    targetType: row.targetType,
    targetId: row.targetId,
    claimKey: row.claimKey,
    status: row.status,
    safeWording: row.safeWording,
    evidencePackId: row.evidencePackId,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  });
}

function serializeEvidencePack(row: EvidencePackRow): EvidencePack {
  return EvidencePackSchema.parse({
    id: row.id,
    configId: row.configId,
    snapshotId: row.snapshotId,
    snapshotHash: row.snapshotHash,
    payloadHash: row.payloadHash,
    status: row.status,
    humanReviewRequired: row.humanReviewRequired,
    payload: row.payload,
    generatedBy: row.generatedBy,
    generatedAt: row.generatedAt.toISOString(),
    staleAt: dateToIso(row.staleAt),
  });
}

function runtimeAssetStatus(runtimePackage: RuntimePackageRow | null): EvidencePackPayload["runtimeAssetStatus"] {
  if (runtimePackage === null) {
    return {
      status: "missing",
      runtimePackageId: null,
      evidenceStatus: null,
      wording: "No runtime asset evidence is linked to this snapshot.",
    };
  }

  if (runtimePackage.evidenceStatus === "human_reviewed") {
    return {
      status: "current",
      runtimePackageId: runtimePackage.id,
      evidenceStatus: runtimePackage.evidenceStatus,
      wording: "Runtime asset loaded as planning evidence; operational review remains separate.",
    };
  }

  return {
    status: "partial",
    runtimePackageId: runtimePackage.id,
    evidenceStatus: runtimePackage.evidenceStatus,
    wording: "Runtime asset record exists but is not yet human reviewed.",
  };
}

export function buildEvidencePackPayload(input: {
  readonly snapshot: ConfigurationSheetSnapshot;
  readonly runtimePackage: RuntimePackageRow | null;
}): EvidencePackPayload {
  const layoutCount = input.snapshot.payload.totals.totalRows;
  const guestCount = input.snapshot.payload.config.guestCount;
  const runtimeStatus = runtimeAssetStatus(input.runtimePackage);
  const capacityStatus = guestCount > 0 ? "requires_review" : "not_available";

  const reviewGates: EvidencePackPayload["reviewGates"] = [
    {
      gateType: "human_review_required",
      status: "open",
      title: "Human review required",
      description: "This evidence pack is planning support until reviewed by an appropriate person.",
    },
    {
      gateType: "missing_route_clearance",
      status: "open",
      title: "Route clearance not checked",
      description: "Route-clearance evidence is missing from this pack.",
    },
  ];

  if (runtimeStatus.status !== "current") {
    reviewGates.push({
      gateType: "runtime_asset_unverified",
      status: "open",
      title: "Runtime asset not verified",
      description: runtimeStatus.wording,
    });
  }

  return EvidencePackPayloadSchema.parse({
    schemaVersion: "evidence_pack.v0",
    snapshotHash: input.snapshot.sourceHash,
    layoutCount,
    capacityResult: {
      checkType: "capacity",
      status: capacityStatus,
      message: guestCount > 0
        ? "Guest count is captured from the frozen snapshot; capacity remains planning evidence and requires review."
        : "Guest count is missing from the frozen snapshot.",
    },
    routeClearanceResult: {
      checkType: "route_clearance",
      status: "not_checked",
      message: "Route-clearance result is not checked in this evidence pack.",
    },
    runtimeAssetStatus: runtimeStatus,
    assumptions: [
      {
        assumptionType: "guest_count",
        value: guestCount,
        sourceLabel: "Frozen layout snapshot",
      },
      {
        assumptionType: "layout_count",
        value: layoutCount,
        sourceLabel: "Frozen hallkeeper sheet rows",
      },
      {
        assumptionType: "route_clearance",
        value: "not_checked",
        sourceLabel: "Evidence generator v0",
      },
    ],
    reviewGates,
    safeWording: [
      "Planning evidence",
      "Human review required",
      "Not legally certified",
    ],
    humanReviewRequired: true,
  });
}

async function loadRuntimePackageForConfig(db: Database, configId: string): Promise<RuntimePackageRow | null> {
  const [room] = await db.select({ venueSlug: venues.slug, spaceSlug: spaces.slug })
    .from(configurations)
    .innerJoin(venues, eq(configurations.venueId, venues.id))
    .innerJoin(spaces, eq(configurations.spaceId, spaces.id))
    .where(and(eq(configurations.id, configId), isNull(configurations.deletedAt)))
    .limit(1);
  if (room === undefined) return null;

  const [pkg] = await db.select()
    .from(runtimePackages)
    .where(and(
      eq(runtimePackages.venueSlug, assetSlugOfVenue(room.venueSlug)),
      eq(runtimePackages.roomSlug, room.spaceSlug),
      inArray(runtimePackages.runtimeStatus, ["internal_ready", "published"]),
    ))
    .orderBy(desc(runtimePackages.revision))
    .limit(1);
  return pkg ?? null;
}

export async function getEvidencePackBundle(db: Database, evidencePackId: string): Promise<EvidencePackBundle | null> {
  const [packRow] = await db.select()
    .from(evidencePacks)
    .where(eq(evidencePacks.id, evidencePackId))
    .limit(1);

  if (packRow === undefined) return null;

  const packItems = await db.select({
    evidenceItem: evidenceItems,
  })
    .from(evidencePackItems)
    .innerJoin(evidenceItems, eq(evidencePackItems.evidenceItemId, evidenceItems.id))
    .where(eq(evidencePackItems.evidencePackId, evidencePackId));

  const itemRows = packItems.map((row) => row.evidenceItem);
  const itemIds = itemRows.map((row) => row.id);

  const [checkRows, assumptionRows, gateRows, claimRows] = await Promise.all([
    itemIds.length === 0
      ? Promise.resolve([])
      : db.select().from(checkResults).where(inArray(checkResults.evidenceItemId, itemIds)),
    db.select().from(assumptionRecords).where(eq(assumptionRecords.configId, packRow.configId)),
    db.select().from(reviewGates).where(eq(reviewGates.configId, packRow.configId)),
    db.select().from(claimStates).where(eq(claimStates.evidencePackId, packRow.id)),
  ]);

  return EvidencePackBundleSchema.parse({
    pack: serializeEvidencePack(packRow),
    evidenceItems: itemRows.map(serializeEvidenceItem),
    checkResults: checkRows.map(serializeCheckResult),
    assumptions: assumptionRows.map(serializeAssumption),
    reviewGates: gateRows.map(serializeReviewGate),
    claimStates: claimRows.map(serializeClaimState),
  });
}

export async function generateEvidencePackFromConfiguration(
  db: Database,
  input: {
    readonly configId: string;
    readonly actorUserId: string | null;
  },
): Promise<EvidencePackBundle> {
  const [config] = await db.select({
    id: configurations.id,
  })
    .from(configurations)
    .where(and(eq(configurations.id, input.configId), isNull(configurations.deletedAt)))
    .limit(1);

  if (config === undefined) throw new EvidenceSourceNotFoundError(input.configId);

  const snapshot = await getLatestApprovedSnapshot(db, input.configId);
  if (snapshot === null) throw new ApprovedSnapshotRequiredError(input.configId);

  const runtimePackage = await loadRuntimePackageForConfig(db, input.configId);
  const payload = buildEvidencePackPayload({ snapshot, runtimePackage });
  const payloadHash = evidencePackPayloadDigest(payload);

  const existing = await findEvidencePackBundle(db, snapshot.id, payloadHash);
  if (existing !== null) return existing;

  try {
    return await insertEvidencePack(db, { ...input, snapshot, payload, payloadHash });
  } catch (error) {
    // Asked for twice at once: neither request found the pack, and the unique
    // key let one of them write it. The other's rows were rolled back with its
    // refusal, and it is given the pack the first one made.
    if (pgErrorCode(error) !== PG_UNIQUE_VIOLATION || pgConstraintName(error) !== EVIDENCE_PACK_UNIQUE_KEY) throw error;
    const made = await findEvidencePackBundle(db, snapshot.id, payloadHash);
    if (made === null) throw error;
    return made;
  }
}

/** One pack per approved snapshot and payload (migration 0028). */
const EVIDENCE_PACK_UNIQUE_KEY = "evidence_packs_snapshot_hash_unique";

async function findEvidencePackBundle(
  db: Database,
  snapshotId: string,
  payloadHash: string,
): Promise<EvidencePackBundle | null> {
  const [pack] = await db.select({ id: evidencePacks.id })
    .from(evidencePacks)
    .where(and(eq(evidencePacks.snapshotId, snapshotId), eq(evidencePacks.payloadHash, payloadHash)))
    .limit(1);
  return pack === undefined ? null : getEvidencePackBundle(db, pack.id);
}

async function insertEvidencePack(
  db: Database,
  input: {
    readonly configId: string;
    readonly actorUserId: string | null;
    readonly snapshot: ConfigurationSheetSnapshot;
    readonly payload: EvidencePackPayload;
    readonly payloadHash: string;
  },
): Promise<EvidencePackBundle> {
  const { snapshot, payload, payloadHash } = input;
  const targetId = input.configId;

  return db.transaction(async (tx) => {
    const itemInputs = [
      {
        configId: input.configId,
        targetType: "layout_snapshot",
        targetId: snapshot.id,
        itemType: "layout_snapshot",
        sourceType: "approved_layout_snapshot",
        sourceLabel: "Approved layout snapshot",
        confidence: "medium",
        status: "current",
        staleState: "current",
        wording: "Approved layout snapshot loaded as planning evidence.",
        metadata: { snapshotHash: snapshot.sourceHash, version: snapshot.version },
      },
      {
        configId: input.configId,
        targetType: "configuration",
        targetId,
        itemType: "capacity_result",
        sourceType: "system_generated",
        sourceLabel: "Evidence generator v0",
        confidence: "low",
        status: payload.capacityResult.status === "not_available" ? "missing" : "partial",
        staleState: "review_due",
        wording: payload.capacityResult.message,
        metadata: { guestCount: snapshot.payload.config.guestCount },
      },
      {
        configId: input.configId,
        targetType: "route",
        targetId,
        itemType: "route_clearance_result",
        sourceType: "system_generated",
        sourceLabel: "Evidence generator v0",
        confidence: "unknown",
        status: "not_checked",
        staleState: "unknown",
        wording: payload.routeClearanceResult.message,
        metadata: null,
      },
      {
        configId: input.configId,
        targetType: "runtime_asset",
        targetId: payload.runtimeAssetStatus.runtimePackageId ?? targetId,
        itemType: "runtime_asset_status",
        sourceType: "runtime_asset_registry",
        sourceLabel: "Runtime asset registry",
        confidence: payload.runtimeAssetStatus.status === "current" ? "medium" : "unknown",
        status: payload.runtimeAssetStatus.status,
        staleState: payload.runtimeAssetStatus.status === "current" ? "current" : "unknown",
        wording: payload.runtimeAssetStatus.wording,
        metadata: {
          runtimePackageId: payload.runtimeAssetStatus.runtimePackageId,
          evidenceStatus: payload.runtimeAssetStatus.evidenceStatus,
        },
      },
      {
        configId: input.configId,
        targetType: "configuration",
        targetId,
        itemType: "human_review_required",
        sourceType: "system_generated",
        sourceLabel: "Evidence generator v0",
        confidence: "medium",
        status: "partial",
        staleState: "review_due",
        wording: "Human review required before this planning evidence is used as an operational decision.",
        metadata: null,
      },
    ];

    const insertedItems = await tx.insert(evidenceItems).values(itemInputs).returning();

    const itemByType = new Map(insertedItems.map((item) => [item.itemType, item]));

    await tx.insert(checkResults).values([
      {
        evidenceItemId: itemByType.get("layout_snapshot")?.id,
        configId: input.configId,
        targetType: "layout_snapshot",
        targetId: snapshot.id,
        checkType: "snapshot_hash",
        status: "passed",
        severity: "info",
        message: "Snapshot hash recorded for replayable planning evidence.",
        measuredValue: null,
        thresholdValue: null,
        unit: null,
        sourceLabel: "Approved layout snapshot",
      },
      {
        evidenceItemId: itemByType.get("layout_snapshot")?.id,
        configId: input.configId,
        targetType: "configuration",
        targetId,
        checkType: "layout_count",
        status: "passed",
        severity: "info",
        message: "Layout row count recorded from the frozen snapshot.",
        measuredValue: String(payload.layoutCount),
        thresholdValue: null,
        unit: "rows",
        sourceLabel: "Frozen hallkeeper sheet rows",
      },
      {
        evidenceItemId: itemByType.get("capacity_result")?.id,
        configId: input.configId,
        targetType: "configuration",
        targetId,
        checkType: "capacity",
        status: payload.capacityResult.status,
        severity: "warning",
        message: payload.capacityResult.message,
        measuredValue: String(snapshot.payload.config.guestCount),
        thresholdValue: null,
        unit: "guests",
        sourceLabel: "Frozen layout snapshot",
      },
      {
        evidenceItemId: itemByType.get("route_clearance_result")?.id,
        configId: input.configId,
        targetType: "route",
        targetId,
        checkType: "route_clearance",
        status: "not_checked",
        severity: "warning",
        message: payload.routeClearanceResult.message,
        measuredValue: null,
        thresholdValue: null,
        unit: null,
        sourceLabel: "Evidence generator v0",
      },
      {
        evidenceItemId: itemByType.get("runtime_asset_status")?.id,
        configId: input.configId,
        targetType: "runtime_asset",
        targetId: payload.runtimeAssetStatus.runtimePackageId ?? targetId,
        checkType: "runtime_asset_status",
        status: payload.runtimeAssetStatus.status === "current" ? "passed" : "requires_review",
        severity: payload.runtimeAssetStatus.status === "current" ? "info" : "warning",
        message: payload.runtimeAssetStatus.wording,
        measuredValue: null,
        thresholdValue: null,
        unit: null,
        sourceLabel: "Runtime asset registry",
      },
    ]);

    await tx.insert(assumptionRecords).values(payload.assumptions.map((assumption) => ({
      configId: input.configId,
      targetType: "configuration",
      targetId,
      assumptionType: assumption.assumptionType,
      value: assumption.value,
      sourceLabel: assumption.sourceLabel,
      status: "active",
    })));

    await tx.insert(reviewGates).values(payload.reviewGates.map((gate) => ({
      configId: input.configId,
      targetType: "configuration",
      targetId,
      gateType: gate.gateType,
      status: gate.status,
      title: gate.title,
      description: gate.description,
      requiredRole: "venue_staff",
    })));

    const [pack] = await tx.insert(evidencePacks).values({
      configId: input.configId,
      snapshotId: snapshot.id,
      snapshotHash: snapshot.sourceHash,
      payloadHash,
      status: "generated",
      humanReviewRequired: true,
      payload,
      generatedBy: input.actorUserId,
    }).returning();

    if (pack === undefined) {
      throw new Error("Evidence pack insertion returned no row.");
    }

    await tx.insert(evidencePackItems).values(insertedItems.map((item) => ({
      evidencePackId: pack.id,
      evidenceItemId: item.id,
      itemRole: item.itemType,
    })));

    const safeWording = safePlanningLanguage("Planning evidence; human review required; not legally certified.");
    await tx.insert(claimStates).values({
      configId: input.configId,
      targetType: "configuration",
      targetId,
      claimKey: "layout_evidence_scope",
      status: "human_review_required",
      safeWording,
      evidencePackId: pack.id,
    }).onConflictDoUpdate({
      target: [claimStates.targetType, claimStates.targetId, claimStates.claimKey],
      set: {
        status: "human_review_required",
        safeWording,
        evidencePackId: pack.id,
        updatedAt: new Date(),
      },
    });

    await tx.insert(generalAuditLog).values({
      actorUserId: input.actorUserId,
      action: "evidence_pack.generated",
      targetType: "configuration",
      targetId,
      summary: "Evidence pack generated from approved layout snapshot.",
      metadata: { evidencePackId: pack.id, snapshotId: snapshot.id, payloadHash },
    });

    const bundle = await getEvidencePackBundle(tx, pack.id);
    if (bundle === null) {
      throw new Error("Evidence pack bundle could not be loaded after insertion.");
    }
    return bundle;
  });
}

export async function listEvidenceItemsForConfig(db: Database, configId: string): Promise<readonly EvidenceItem[]> {
  const rows = await db.select()
    .from(evidenceItems)
    .where(eq(evidenceItems.configId, configId))
    .orderBy(desc(evidenceItems.createdAt));
  return rows.map(serializeEvidenceItem);
}

export interface ReviewGateDecision {
  readonly reviewGateId: string;
  readonly actorUserId: string;
  readonly status: "approved" | "rejected" | "waived";
  readonly note: string | null;
}

export type ReviewGateDecisionOutcome =
  /** The gate holds this decision: just made, or made by an earlier press of the same one. */
  | { readonly kind: "decided"; readonly gate: ReviewGate }
  /** Somebody decided it otherwise first. The gate is as they left it. */
  | { readonly kind: "already-decided"; readonly gate: ReviewGate }
  /** No such gate, or its layout has been deleted. */
  | { readonly kind: "not-found" }
  | { readonly kind: "unscoped" }
  | { readonly kind: "forbidden" };

/**
 * Decides a review gate, once. A decision is a person's word on the plan with
 * their reason beside it, so a second one never writes over it: the second
 * person is shown the first one's, and the same press again (its answer was
 * lost on the way) finds its own decision and changes nothing.
 *
 * The person is judged again here, as the database holds them, under a lock
 * that taking them off the venue's team waits for (and which waits for it), so
 * nobody decides for a venue they have already left. Their row before the
 * gate's, as a removal takes a person before anything of theirs.
 */
export async function applyReviewGateDecision(
  db: Database,
  input: ReviewGateDecision,
): Promise<ReviewGateDecisionOutcome> {
  // The decision and its audit row in one transaction: the row is written
  // exactly when the decision stands. Written after the decision's own commit,
  // it could be refused in a full pool: the decision stood without its row, and
  // the person deciding was told 503.
  return db.transaction(async (tx): Promise<ReviewGateDecisionOutcome> => {
    const [actor] = await tx.select({ role: users.role, venueId: users.venueId, platformRole: users.platformRole })
      .from(users)
      .where(eq(users.id, input.actorUserId))
      .limit(1)
      .for("share");
    const [scope] = await tx.select({ configId: reviewGates.configId, venueId: configurations.venueId, layoutDeletedAt: configurations.deletedAt })
      .from(reviewGates)
      .leftJoin(configurations, eq(reviewGates.configId, configurations.id))
      .where(eq(reviewGates.id, input.reviewGateId))
      .limit(1);
    if (scope === undefined || scope.layoutDeletedAt !== null) return { kind: "not-found" };
    if (scope.configId === null || scope.venueId === null) return { kind: "unscoped" };
    if (actor === undefined || !canManageVenue({
      role: actor.role, venueId: actor.venueId, platformRole: actor.platformRole === "admin" ? "admin" : "none",
    }, scope.venueId)) return { kind: "forbidden" };

    const [held] = await tx.select().from(reviewGates).where(eq(reviewGates.id, input.reviewGateId)).limit(1).for("update");
    if (held === undefined) return { kind: "not-found" };
    if (held.status !== "open") {
      const samePress = held.status === input.status && held.decisionBy === input.actorUserId && held.decisionNote === input.note;
      return { kind: samePress ? "decided" : "already-decided", gate: serializeReviewGate(held) };
    }

    const now = new Date();
    const [gate] = await tx.update(reviewGates)
      .set({
        status: input.status,
        decisionBy: input.actorUserId,
        decisionAt: now,
        decisionNote: input.note,
        updatedAt: now,
      })
      .where(eq(reviewGates.id, input.reviewGateId))
      .returning();
    if (gate === undefined) return { kind: "not-found" };

    await tx.insert(generalAuditLog).values({
      actorUserId: input.actorUserId,
      action: "review_gate.decision",
      targetType: "review_gate",
      targetId: input.reviewGateId,
      summary: "Review gate decision recorded.",
      metadata: { status: input.status },
    });
    return { kind: "decided", gate: serializeReviewGate(gate) };
  });
}

/** What the summary says of the review gates, a refusal and a waiver by name: neither is an approval. */
function reviewGateWording(gates: { readonly open: number; readonly rejected: number; readonly waived: number }): string {
  const said = [
    gates.open > 0 ? `${gates.open.toLocaleString("en-GB")} open review gate(s).` : null,
    gates.rejected > 0 ? `${gates.rejected.toLocaleString("en-GB")} review gate(s) rejected.` : null,
    gates.waived > 0 ? `${gates.waived.toLocaleString("en-GB")} review gate(s) waived.` : null,
  ].filter((sentence) => sentence !== null);
  if (gates.open === 0) said.unshift("No open review gate is linked.");
  return said.join(" ");
}

export function buildTruthModeSummary(input: {
  readonly targetType: EvidenceTargetType;
  readonly targetId: string;
  readonly evidenceItems: readonly Pick<EvidenceItem, "status" | "staleState">[];
  readonly reviewGates: readonly Pick<ReviewGate, "status">[];
  readonly checkResultCount: number;
  readonly assumptionCount: number;
  readonly staleEventCount: number;
}): TruthModeSummary {
  const currentItems = input.evidenceItems.filter((item) => item.status === "current");
  const gatesWith = (status: ReviewGate["status"]): number => input.reviewGates.filter((gate) => gate.status === status).length;
  const openGates = gatesWith("open");
  const rejectedGates = gatesWith("rejected");
  // Settled by nobody: still open, or refused. A refusal closes the gate and
  // leaves the plan as unresolved as it was.
  const unresolvedGates = openGates + rejectedGates;
  const staleItems = input.evidenceItems.filter((item) => item.staleState === "stale" || item.staleState === "review_due");
  // Anything short of current: a partial item is not current evidence, whatever became of the gates.
  const unresolvedItems = input.evidenceItems.length - currentItems.length;
  const confidence = currentItems.length > 0 && unresolvedGates === 0
    ? "medium"
    : input.evidenceItems.length > 0
      ? "low"
      : "unknown";
  const evidenceStatus = input.evidenceItems.length === 0
    ? "missing"
    : unresolvedItems > 0 || unresolvedGates > 0
      ? "partial"
      : "current";
  const staleState = input.staleEventCount > 0 || staleItems.length > 0
    ? "review_due"
    : input.evidenceItems.length > 0
      ? "current"
      : "unknown";

  return TruthModeSummarySchema.parse({
    targetType: input.targetType,
    targetId: input.targetId,
    source: input.evidenceItems.length > 0
      ? `${input.evidenceItems.length.toLocaleString("en-GB")} evidence item(s) linked.`
      : "No runtime evidence item is linked to this selection.",
    confidence,
    assumption: input.assumptionCount > 0
      ? `${input.assumptionCount.toLocaleString("en-GB")} active assumption(s) linked.`
      : "No explicit assumption record is linked.",
    evidenceStatus,
    reviewGate: reviewGateWording({ open: openGates, rejected: rejectedGates, waived: gatesWith("waived") }),
    staleState,
    safeWording: [
      "Planning evidence",
      input.evidenceItems.length === 0
        ? "Evidence missing"
        : evidenceStatus === "current" ? "Purpose-fit evidence" : "Evidence partial",
      unresolvedGates > 0 || unresolvedItems > 0 ? "Human review required" : "No open review gate is linked",
    ],
    humanReviewRequired: unresolvedGates > 0 || unresolvedItems > 0,
    counts: {
      evidenceItems: input.evidenceItems.length,
      checkResults: input.checkResultCount,
      assumptions: input.assumptionCount,
      reviewGates: openGates,
      staleEvents: input.staleEventCount,
    },
  });
}

const EvidenceStateSchema = z.object({ status: EvidenceRuntimeStatusSchema, staleState: EvidenceStalenessSchema });
const GateStateSchema = z.object({ status: ReviewGateStatusSchema });

/**
 * Whose layouts a Truth Mode summary may count. Every evidence row belongs to
 * one layout (configuration), so a summary counts only the rows of layouts the
 * caller may open: the rule canAccessResource applies to one layout (its
 * owner or its venue's floor), with a platform admin reading every venue.
 */
export type TruthModeSummaryScope =
  | { readonly kind: "every_venue" }
  | { readonly kind: "own_layouts"; readonly userId: string; readonly floorVenueId: string | null };

export async function getTruthModeSummary(
  db: Database,
  input: {
    readonly targetType: EvidenceTargetType;
    readonly targetId: string;
    readonly scope: TruthModeSummaryScope;
  },
): Promise<TruthModeSummary> {
  const scope = input.scope;
  const openableLayouts = scope.kind === "every_venue"
    ? null
    : db.select({ id: configurations.id })
      .from(configurations)
      .where(and(
        isNull(configurations.deletedAt),
        scope.floorVenueId === null
          ? eq(configurations.userId, scope.userId)
          : or(eq(configurations.userId, scope.userId), eq(configurations.venueId, scope.floorVenueId)),
      ));
  const withinScope = (configId: Column) =>
    openableLayouts === null ? undefined : inArray(configId, openableLayouts);

  // Statuses and counts only: the notes, wording and values on these rows are
  // not part of the answer, so they are not read for it.
  const itemRows = await db.select({
    configId: evidenceItems.configId, status: evidenceItems.status, staleState: evidenceItems.staleState,
  })
    .from(evidenceItems)
    .where(and(
      eq(evidenceItems.targetType, input.targetType),
      eq(evidenceItems.targetId, input.targetId),
      withinScope(evidenceItems.configId),
    ));
  const configIds = [...new Set(itemRows.map((item) => item.configId).filter((id): id is string => id !== null))];

  const [[checks], [assumptions], gateRows, [staleEvents]] = await Promise.all([
    db.select({ n: count() })
      .from(checkResults)
      .where(and(
        eq(checkResults.targetType, input.targetType),
        eq(checkResults.targetId, input.targetId),
        withinScope(checkResults.configId),
      )),
    db.select({ n: count() })
      .from(assumptionRecords)
      .where(and(
        configIds.length === 0
          ? and(eq(assumptionRecords.targetType, input.targetType), eq(assumptionRecords.targetId, input.targetId))
          : or(
            and(eq(assumptionRecords.targetType, input.targetType), eq(assumptionRecords.targetId, input.targetId)),
            inArray(assumptionRecords.configId, configIds),
          ),
        withinScope(assumptionRecords.configId),
      )),
    db.select({ status: reviewGates.status })
      .from(reviewGates)
      .where(and(
        configIds.length === 0
          ? and(eq(reviewGates.targetType, input.targetType), eq(reviewGates.targetId, input.targetId))
          : or(
            and(eq(reviewGates.targetType, input.targetType), eq(reviewGates.targetId, input.targetId)),
            inArray(reviewGates.configId, configIds),
          ),
        withinScope(reviewGates.configId),
      )),
    db.select({ n: count() })
      .from(staleEvidenceEvents)
      .where(and(
        eq(staleEvidenceEvents.targetType, input.targetType),
        eq(staleEvidenceEvents.targetId, input.targetId),
        withinScope(staleEvidenceEvents.configId),
      )),
  ]);

  return buildTruthModeSummary({
    targetType: input.targetType,
    targetId: input.targetId,
    evidenceItems: itemRows.map((row) => EvidenceStateSchema.parse(row)),
    reviewGates: gateRows.map((row) => GateStateSchema.parse(row)),
    checkResultCount: checks?.n ?? 0,
    assumptionCount: assumptions?.n ?? 0,
    staleEventCount: staleEvents?.n ?? 0,
  });
}
