import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import {
  CreateEventArchitectRunInputSchema,
  CreateEventArchitectOpsReviewInputSchema,
  EventArchitectCandidateSelectionSchema,
  EventArchitectCandidateSchema,
  EventArchitectOpsReviewArtifactSchema,
  EventArchitectOpsReviewGateSchema,
  EventArchitectRequestSchema,
  PersistedEventArchitectRunSchema,
  SelectEventArchitectCandidateInputSchema,
  FloorPlanOutlineSchema,
  deterministicEventArchitectUuid,
  placementsOutsideFloor,
  runEventArchitect,
  sha256Hex,
  stableCanonicalJson,
  type CanonicalJsonValue,
  type CreateEventArchitectRunInput,
  type CreateEventArchitectOpsReviewInput,
  type EventArchitectCandidate,
  type EventArchitectCandidateSelection,
  type EventArchitectOpsEvidenceKind,
  type EventArchitectOpsEvidenceWitness,
  type EventArchitectOpsReviewArtifact,
  type EventArchitectOpsReviewGate,
  type EventArchitectOpsReviewerAuthority,
  type EventArchitectRequest,
  type FloorPlanPoint,
  type PersistedEventArchitectRun,
  type PlacementOutsideFloor,
  type SelectEventArchitectCandidateInput,
} from "@omnitwin/types";
import type { Database } from "../db/client.js";
import { REAL_METRE_COORDINATE_SPACE } from "../db/coordinate-space.js";
import {
  assetDefinitions,
  canonicalLayoutSnapshots,
  configurationLayoutRevisions,
  configurations,
  eventArchitectCandidates,
  eventArchitectOpsReviews,
  eventArchitectRuns,
  generalAuditLog,
  layoutValidationRuns,
  placedObjects,
  runtimePackages,
  spaces,
  venues,
} from "../db/schema.js";

import { assetSlugOfVenue } from "../lib/asset-venue-slug.js";
import { planningPolicyBundle, planningTolerancePolicy } from "./layout-planning-policy.js";

type EventArchitectRunRow = typeof eventArchitectRuns.$inferSelect;
type EventArchitectOpsReviewRow = typeof eventArchitectOpsReviews.$inferSelect;

export interface EventArchitectActor {
  readonly userId: string;
}

export class EventArchitectSourceNotFoundError extends Error {}
export class EventArchitectRunNotFoundError extends Error {}
export class EventArchitectCandidateNotFoundError extends Error {}
export class EventArchitectCatalogueNotReadyError extends Error {
  readonly missingAssetIds: readonly string[];

  constructor(missingAssetIds: readonly string[]) {
    super("The canonical asset catalogue is not ready for this generated layout.");
    this.name = "EventArchitectCatalogueNotReadyError";
    this.missingAssetIds = missingAssetIds;
  }
}
/** The run and the room a floor guard judges: ids and a slug, never a person. */
export interface FloorGuardRun {
  readonly runId: string;
  readonly spaceId: string;
  readonly spaceSlug: string;
}

/**
 * A generated candidate puts a piece's centre off its room's floor: a planner
 * bug, refused before anything is written. It names the run, the room and the
 * candidate, so the route can log it and report it to Sentry.
 */
export class EventArchitectPlacementOutOfBoundsError extends Error implements FloorGuardRun {
  readonly runId: string;
  readonly spaceId: string;
  readonly spaceSlug: string;
  readonly candidateId: string;
  readonly invalid: readonly PlacementOutsideFloor[];

  constructor(run: FloorGuardRun, candidateId: string, invalid: readonly PlacementOutsideFloor[]) {
    super("An Event Architect candidate places a piece off its room's floor.");
    this.name = "EventArchitectPlacementOutOfBoundsError";
    this.runId = run.runId;
    this.spaceId = run.spaceId;
    this.spaceSlug = run.spaceSlug;
    this.candidateId = candidateId;
    this.invalid = invalid;
  }
}
export class EventArchitectSelectionConflictError extends Error {}
export class EventArchitectRequestDigestConflictError extends Error {}
export class EventArchitectIdempotencyConflictError extends Error {}
export class EventArchitectOpsReviewCandidateNotSelectedError extends Error {}
export class EventArchitectOpsReviewDigestConflictError extends Error {}
export class EventArchitectOpsReviewIdempotencyConflictError extends Error {}
export class EventArchitectOpsReviewValidityError extends Error {}
/** A review whose evidence was seen later than the moment it is recorded at. It
 *  carries which evidence, and none of what was written about it. */
export class EventArchitectOpsReviewEvidenceLaterError extends Error {
  readonly kind: EventArchitectOpsEvidenceKind;

  constructor(kind: EventArchitectOpsEvidenceKind) {
    super("Event Architect Ops review evidence is dated later than the review.");
    this.name = "EventArchitectOpsReviewEvidenceLaterError";
    this.kind = kind;
  }
}
export class EventArchitectOpsReviewEvidenceIntegrityError extends Error {}

function toCanonicalJson(value: unknown): CanonicalJsonValue {
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error("Non-finite runtime manifest value cannot be canonicalised.");
    return value;
  }
  if (Array.isArray(value)) return value.map((entry) => toCanonicalJson(entry));
  if (typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [key, toCanonicalJson(entry)]),
    );
  }
  throw new Error("Unsupported runtime manifest value.");
}

function serializeRun(row: EventArchitectRunRow): PersistedEventArchitectRun {
  return PersistedEventArchitectRunSchema.parse({
    run: row.runPayload,
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
    selectedCandidateId: row.selectedCandidateId,
    selectedConfigurationId: row.selectedConfigurationId,
    selectedSnapshotDigest: row.selectedSnapshotDigest,
    selectedProofDigest: row.selectedProofDigest,
  });
}

function createEnvelopeMatches(
  row: EventArchitectRunRow,
  input: CreateEventArchitectRunInput,
): boolean {
  return row.venueId === input.venueId &&
    row.spaceId === input.spaceId &&
    stableCanonicalJson(toCanonicalJson(row.requestPayload.brief)) ===
      stableCanonicalJson(toCanonicalJson(input.brief));
}

async function existingRunForIdempotency(
  db: Database,
  actorUserId: string,
  idempotencyKey: string,
): Promise<EventArchitectRunRow | null> {
  const [row] = await db.select().from(eventArchitectRuns).where(and(
    eq(eventArchitectRuns.createdBy, actorUserId),
    eq(eventArchitectRuns.idempotencyKey, idempotencyKey),
  )).limit(1);
  return row ?? null;
}

async function buildFrozenRequest(
  db: Database,
  input: CreateEventArchitectRunInput,
  actor: EventArchitectActor,
): Promise<EventArchitectRequest> {
  const [source] = await db.select({ venue: venues, space: spaces })
    .from(spaces)
    .innerJoin(venues, eq(spaces.venueId, venues.id))
    .where(and(
      eq(spaces.id, input.spaceId),
      eq(spaces.venueId, input.venueId),
      isNull(spaces.deletedAt),
      isNull(venues.deletedAt),
    ))
    .limit(1);
  if (source === undefined) throw new EventArchitectSourceNotFoundError();

  const [runtime] = await db.select().from(runtimePackages).where(and(
    eq(runtimePackages.venueSlug, assetSlugOfVenue(source.venue.slug)),
    eq(runtimePackages.roomSlug, source.space.slug),
    or(
      eq(runtimePackages.runtimeStatus, "internal_ready"),
      eq(runtimePackages.runtimeStatus, "published"),
    ),
  )).orderBy(desc(runtimePackages.revision)).limit(1);

  const outline = FloorPlanOutlineSchema.parse(source.space.floorPlanOutline);
  const now = new Date().toISOString();
  return EventArchitectRequestSchema.parse({
    configurationId: deterministicEventArchitectUuid(
      `request:${actor.userId}:${input.idempotencyKey}:${input.venueId}:${input.spaceId}`,
    ),
    createdBy: actor.userId,
    configurationUpdatedAt: now,
    snapshotCreatedAt: now,
    brief: input.brief,
    room: {
      venueId: source.venue.id,
      venueSlug: source.venue.slug,
      spaceId: source.space.id,
      spaceSlug: source.space.slug,
      spaceName: source.space.name,
      floorPlanOutline: outline,
      floorPlanOutlineDigest: sha256Hex(stableCanonicalJson(toCanonicalJson(outline))),
      spaceDimensions: {
        width: Number(source.space.widthM),
        length: Number(source.space.lengthM),
        height: Number(source.space.heightM),
      },
      roomGeometrySource: "space_floor_plan_outline",
      runtimeVenueManifestDigest: runtime === undefined
        ? null
        : sha256Hex(stableCanonicalJson(toCanonicalJson(runtime.manifestJson))),
      runtimePackageId: runtime?.id ?? null,
    },
    policyBundle: planningPolicyBundle(),
    tolerancePolicy: planningTolerancePolicy(),
    validatorPolicy: {
      minPrimaryFurnitureClearanceM: 1.2,
      clearanceWarningMarginM: 0.2,
    },
    // Pricing is deliberately absent until an asset-complete, versioned price
    // book exists. The validator emits not_checked + a blocking review gate.
    pricingCatalogue: null,
  });
}

function allAssetIds(candidates: readonly EventArchitectCandidate[]): string[] {
  return [...new Set(candidates.flatMap((candidate) =>
    candidate.snapshot.objects.map((object) => object.assetDefinition.assetDefinitionId)
  ))].sort();
}

async function assertCatalogueReady(
  db: Database,
  candidates: readonly EventArchitectCandidate[],
): Promise<void> {
  const requiredIds = allAssetIds(candidates);
  if (requiredIds.length === 0) return;
  const rows = await db.select({ id: assetDefinitions.id })
    .from(assetDefinitions)
    .where(inArray(assetDefinitions.id, requiredIds));
  const present = new Set(rows.map((row) => row.id));
  const missing = requiredIds.filter((id) => !present.has(id));
  if (missing.length > 0) throw new EventArchitectCatalogueNotReadyError(missing);
}

/** What the floor guard reads of a candidate: its id and its pieces' floor positions. */
export interface CandidatePlacements {
  readonly candidateId: string;
  readonly snapshot: { readonly objects: readonly { readonly position: { readonly x: number; readonly z: number } }[] };
}

/**
 * The layout routes' containment rule, applied to every candidate a run would
 * write: each piece is new, so each is judged against the frozen floor the
 * engine planned in. The engine's own validator reports footprints outside
 * the room as evidence and does not stop the write; this stops a centre off
 * the floor, a planner bug, before anything is written. A run's stored
 * payload lists all its candidates, so one bad candidate refuses the run.
 * The refusal names `run` (its id and room) for the log and Sentry.
 */
export function assertCandidatesOnFloor(
  outline: readonly FloorPlanPoint[],
  candidates: readonly CandidatePlacements[],
  run: FloorGuardRun,
): void {
  for (const candidate of candidates) {
    const invalid = placementsOutsideFloor(
      candidate.snapshot.objects.map((object) => ({ positionX: object.position.x, positionZ: object.position.z })),
      outline,
    );
    if (invalid.length > 0) throw new EventArchitectPlacementOutOfBoundsError(run, candidate.candidateId, invalid);
  }
}

function snapshotIdFor(candidate: EventArchitectCandidate): string {
  return deterministicEventArchitectUuid(`canonical-snapshot:${candidate.snapshotDigest}`);
}

function validationIdFor(candidate: EventArchitectCandidate): string {
  return deterministicEventArchitectUuid(`layout-validation:${candidate.validation.proofDigest}`);
}

export async function createEventArchitectRun(
  db: Database,
  input: CreateEventArchitectRunInput,
  actor: EventArchitectActor,
): Promise<PersistedEventArchitectRun> {
  const parsed = CreateEventArchitectRunInputSchema.parse(input);
  const existing = await existingRunForIdempotency(db, actor.userId, parsed.idempotencyKey);
  if (existing !== null) {
    if (!createEnvelopeMatches(existing, parsed)) throw new EventArchitectIdempotencyConflictError();
    return serializeRun(existing);
  }

  const request = await buildFrozenRequest(db, parsed, actor);
  const run = runEventArchitect(request);
  assertCandidatesOnFloor(request.room.floorPlanOutline, run.candidates, {
    runId: run.runId,
    spaceId: request.room.spaceId,
    spaceSlug: request.room.spaceSlug,
  });
  await assertCatalogueReady(db, run.candidates);

  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`${actor.userId}:${parsed.idempotencyKey}`}, 0))`);
    const [idempotent] = await tx.select().from(eventArchitectRuns).where(and(
      eq(eventArchitectRuns.createdBy, actor.userId),
      eq(eventArchitectRuns.idempotencyKey, parsed.idempotencyKey),
    )).limit(1);
    if (idempotent !== undefined) {
      if (!createEnvelopeMatches(idempotent, parsed)) throw new EventArchitectIdempotencyConflictError();
      return serializeRun(idempotent);
    }

    const now = new Date(request.snapshotCreatedAt);
    const [runRow] = await tx.insert(eventArchitectRuns).values({
      id: run.runId,
      venueId: request.room.venueId,
      spaceId: request.room.spaceId,
      createdBy: actor.userId,
      idempotencyKey: parsed.idempotencyKey,
      requestDigest: run.requestDigest,
      engineVersion: run.engineVersion,
      engineDigest: run.engineDigest,
      requestPayload: request,
      runPayload: run,
      createdAt: now,
    }).returning();
    if (runRow === undefined) throw new Error("Event Architect run insertion returned no row.");

    for (const candidate of run.candidates) {
      const snapshotId = snapshotIdFor(candidate);
      const validationRunId = validationIdFor(candidate);
      await tx.insert(configurations).values({
        id: candidate.snapshot.configurationId,
        spaceId: request.room.spaceId,
        venueId: request.room.venueId,
        userId: actor.userId,
        name: candidate.snapshot.layoutName,
        state: "draft",
        reviewStatus: "draft",
        layoutStyle: candidate.snapshot.layoutStyle,
        guestCount: candidate.snapshot.guestCount,
        visibility: "private",
        revision: 1,
        metadata: {
          eventArchitect: {
            schemaVersion: "venviewer.event-architect-candidate.v0",
            runId: run.runId,
            candidateId: candidate.candidateId,
            rank: candidate.rank,
            strategy: candidate.strategy,
            snapshotDigest: candidate.snapshotDigest,
            proofDigest: candidate.validation.proofDigest,
          },
        },
        createdAt: now,
        updatedAt: now,
      });

      if (candidate.snapshot.objects.length > 0) {
        const placementRows: Array<typeof placedObjects.$inferInsert> = candidate.snapshot.objects.map((object) => ({
          id: object.objectId,
          configurationId: candidate.snapshot.configurationId,
          assetDefinitionId: object.assetDefinition.assetDefinitionId,
          positionX: String(object.position.x),
          positionY: String(object.position.y),
          positionZ: String(object.position.z),
          rotationX: String(object.rotation.x),
          rotationY: String(object.rotation.y),
          rotationZ: String(object.rotation.z),
          scale: String(object.scale),
          sortOrder: object.sortOrder,
          metadata: {
            ...(object.metadata ?? {}),
            groupId: object.groupId,
            eventArchitectCandidateId: candidate.candidateId,
          },
          coordinateSpace: REAL_METRE_COORDINATE_SPACE,
          coordinateWriteToken: randomUUID(),
        }));
        await tx.insert(placedObjects).values(placementRows);
      }

      await tx.insert(configurationLayoutRevisions).values({
        configurationId: candidate.snapshot.configurationId,
        revision: 1,
        source: "event_architect_candidate",
        actorUserId: actor.userId,
        payload: {
          schemaVersion: "venviewer.event-architect-candidate.v0",
          runId: run.runId,
          candidateId: candidate.candidateId,
          snapshotDigest: candidate.snapshotDigest,
          proofDigest: candidate.validation.proofDigest,
          snapshot: candidate.snapshot,
        },
        coordinateSpace: REAL_METRE_COORDINATE_SPACE,
        createdAt: now,
      });
      await tx.insert(canonicalLayoutSnapshots).values({
        id: snapshotId,
        configurationId: candidate.snapshot.configurationId,
        venueId: request.room.venueId,
        spaceId: request.room.spaceId,
        schemaVersion: candidate.snapshot.schemaVersion,
        snapshotDigest: candidate.snapshotDigest,
        sourceKind: "event_architect_candidate",
        payload: candidate.snapshot,
        createdBy: actor.userId,
        createdAt: now,
      });
      await tx.insert(layoutValidationRuns).values({
        id: validationRunId,
        snapshotId,
        snapshotDigest: candidate.snapshotDigest,
        validatorVersion: candidate.validation.validatorVersion,
        validatorDigest: candidate.validation.validatorDigest,
        contextDigest: candidate.validation.contextDigest,
        proofDigest: candidate.validation.proofDigest,
        payload: candidate.validation,
        createdAt: now,
      });
      await tx.insert(eventArchitectCandidates).values({
        id: candidate.candidateId,
        runId: run.runId,
        rank: candidate.rank,
        strategy: candidate.strategy,
        configurationId: candidate.snapshot.configurationId,
        snapshotId,
        validationRunId,
        snapshotDigest: candidate.snapshotDigest,
        proofDigest: candidate.validation.proofDigest,
        payload: candidate,
        createdAt: now,
      });
    }

    return serializeRun(runRow);
  });
}

export async function getEventArchitectRun(
  db: Database,
  runId: string,
): Promise<PersistedEventArchitectRun | null> {
  const [row] = await db.select().from(eventArchitectRuns)
    .where(eq(eventArchitectRuns.id, runId))
    .limit(1);
  return row === undefined ? null : serializeRun(row);
}

export async function loadEventArchitectRunScope(
  db: Database,
  runId: string,
): Promise<{ readonly venueId: string; readonly createdBy: string } | null> {
  const [row] = await db.select({
    venueId: eventArchitectRuns.venueId,
    createdBy: eventArchitectRuns.createdBy,
  }).from(eventArchitectRuns).where(eq(eventArchitectRuns.id, runId)).limit(1);
  return row ?? null;
}

export async function loadEventArchitectCandidateScope(
  db: Database,
  candidateId: string,
): Promise<{ readonly runId: string; readonly venueId: string; readonly createdBy: string } | null> {
  const [row] = await db.select({
    runId: eventArchitectRuns.id,
    venueId: eventArchitectRuns.venueId,
    createdBy: eventArchitectRuns.createdBy,
  }).from(eventArchitectCandidates)
    .innerJoin(eventArchitectRuns, eq(eventArchitectCandidates.runId, eventArchitectRuns.id))
    .where(eq(eventArchitectCandidates.id, candidateId))
    .limit(1);
  return row ?? null;
}

export async function selectEventArchitectCandidate(
  db: Database,
  candidateId: string,
  input: SelectEventArchitectCandidateInput,
  actor: EventArchitectActor,
): Promise<EventArchitectCandidateSelection> {
  const parsed = SelectEventArchitectCandidateInputSchema.parse(input);
  return db.transaction(async (tx) => {
    const [joined] = await tx.select({
      candidate: eventArchitectCandidates,
      run: eventArchitectRuns,
    }).from(eventArchitectCandidates)
      .innerJoin(eventArchitectRuns, eq(eventArchitectCandidates.runId, eventArchitectRuns.id))
      .where(eq(eventArchitectCandidates.id, candidateId))
      .limit(1);
    if (joined === undefined) throw new EventArchitectCandidateNotFoundError();
    if (joined.run.requestDigest !== parsed.expectedRequestDigest) {
      throw new EventArchitectRequestDigestConflictError();
    }
    if (joined.run.selectedCandidateId !== null && joined.run.selectedCandidateId !== joined.candidate.id) {
      throw new EventArchitectSelectionConflictError();
    }
    if (joined.run.selectedCandidateId === joined.candidate.id && joined.run.selectedAt !== null) {
      return EventArchitectCandidateSelectionSchema.parse({
        runId: joined.run.id,
        candidateId: joined.candidate.id,
        configurationId: joined.candidate.configurationId,
        snapshotDigest: joined.candidate.snapshotDigest,
        proofDigest: joined.candidate.proofDigest,
        plannerPath: `/plan/${joined.candidate.configurationId}`,
        selectedAt: joined.run.selectedAt.toISOString(),
      });
    }

    const now = new Date();
    const [selectedRun] = await tx.update(eventArchitectRuns).set({
      selectedCandidateId: joined.candidate.id,
      selectedConfigurationId: joined.candidate.configurationId,
      selectedSnapshotDigest: joined.candidate.snapshotDigest,
      selectedProofDigest: joined.candidate.proofDigest,
      selectionIdempotencyKey: parsed.idempotencyKey,
      selectedBy: actor.userId,
      selectedAt: now,
    }).where(and(
      eq(eventArchitectRuns.id, joined.run.id),
      isNull(eventArchitectRuns.selectedCandidateId),
    )).returning();
    if (selectedRun === undefined) throw new EventArchitectSelectionConflictError();

    await tx.update(eventArchitectCandidates).set({
      selectedBy: actor.userId,
      selectedAt: now,
    }).where(and(
      eq(eventArchitectCandidates.id, joined.candidate.id),
      eq(eventArchitectCandidates.runId, joined.run.id),
    ));
    return EventArchitectCandidateSelectionSchema.parse({
      runId: selectedRun.id,
      candidateId: joined.candidate.id,
      configurationId: joined.candidate.configurationId,
      snapshotDigest: joined.candidate.snapshotDigest,
      proofDigest: joined.candidate.proofDigest,
      plannerPath: `/plan/${joined.candidate.configurationId}`,
      selectedAt: now.toISOString(),
    });
  });
}

const OPS_REVIEW_MIN_VALIDITY_MS = 60 * 60 * 1000;
const OPS_REVIEW_MAX_VALIDITY_MS = 90 * 24 * 60 * 60 * 1000;

function orderedOpsWitnesses(
  witnesses: readonly EventArchitectOpsEvidenceWitness[],
): readonly EventArchitectOpsEvidenceWitness[] {
  return [...witnesses].sort((left, right) => left.kind.localeCompare(right.kind));
}

function serializeOpsReview(row: EventArchitectOpsReviewRow): EventArchitectOpsReviewArtifact {
  return EventArchitectOpsReviewArtifactSchema.parse({
    schemaVersion: "venviewer.event-architect-ops-review.v0",
    artifactId: row.id,
    artifactDigest: row.artifactDigest,
    candidateId: row.candidateId,
    runId: row.runId,
    venueId: row.venueId,
    configurationId: row.configurationId,
    decision: row.decision,
    reviewerUserId: row.reviewerUserId,
    reviewerAuthority: row.reviewerAuthority,
    requestDigest: row.requestDigest,
    snapshotDigest: row.snapshotDigest,
    proofDigest: row.proofDigest,
    guestFlowArtifactHash: row.guestFlowArtifactHash,
    witnesses: row.witnesses,
    note: row.note,
    reviewedAt: row.reviewedAt.toISOString(),
    validUntil: row.validUntil.toISOString(),
  });
}

function reviewInputMatches(
  row: EventArchitectOpsReviewRow,
  input: CreateEventArchitectOpsReviewInput,
  reviewerAuthority: EventArchitectOpsReviewerAuthority,
): boolean {
  return row.reviewerAuthority === reviewerAuthority &&
    row.decision === input.decision &&
    row.requestDigest === input.expectedRequestDigest &&
    row.snapshotDigest === input.expectedSnapshotDigest &&
    row.proofDigest === input.expectedProofDigest &&
    row.guestFlowArtifactHash === input.expectedGuestFlowArtifactHash &&
    row.note === input.note &&
    row.validUntil.getTime() === new Date(input.validUntil).getTime() &&
    stableCanonicalJson(toCanonicalJson(row.witnesses)) ===
      stableCanonicalJson(toCanonicalJson(orderedOpsWitnesses(input.witnesses)));
}

async function loadOpsReviewCandidate(
  db: Database,
  candidateId: string,
) {
  const [joined] = await db.select({
    candidate: eventArchitectCandidates,
    run: eventArchitectRuns,
  }).from(eventArchitectCandidates)
    .innerJoin(eventArchitectRuns, eq(eventArchitectCandidates.runId, eventArchitectRuns.id))
    .where(eq(eventArchitectCandidates.id, candidateId))
    .limit(1);
  return joined ?? null;
}

export async function getEventArchitectOpsReviewGate(
  db: Database,
  candidateId: string,
  now = new Date(),
): Promise<EventArchitectOpsReviewGate | null> {
  const joined = await loadOpsReviewCandidate(db, candidateId);
  if (joined === null) return null;
  const candidate = EventArchitectCandidateSchema.safeParse(joined.candidate.payload);
  if (!candidate.success) throw new EventArchitectOpsReviewEvidenceIntegrityError();

  const rows = await db.select().from(eventArchitectOpsReviews).where(and(
    eq(eventArchitectOpsReviews.candidateId, candidateId),
    eq(eventArchitectOpsReviews.runId, joined.run.id),
    eq(eventArchitectOpsReviews.venueId, joined.run.venueId),
    eq(eventArchitectOpsReviews.configurationId, joined.candidate.configurationId),
    eq(eventArchitectOpsReviews.requestDigest, joined.run.requestDigest),
    eq(eventArchitectOpsReviews.snapshotDigest, joined.candidate.snapshotDigest),
    eq(eventArchitectOpsReviews.proofDigest, joined.candidate.proofDigest),
    eq(
      eventArchitectOpsReviews.guestFlowArtifactHash,
      candidate.data.guestFlowEvidence.artifactHash,
    ),
  )).orderBy(desc(eventArchitectOpsReviews.reviewedAt));

  const history = rows.map(serializeOpsReview);
  const latest = history[0] ?? null;
  const active = latest !== null && new Date(latest.validUntil) > now ? latest : null;
  const status = latest === null
    ? "open"
    : active === null
      ? "expired"
      : active.decision;

  return EventArchitectOpsReviewGateSchema.parse({
    candidateId,
    status,
    blockingForOpsCompilation: status !== "approved",
    requiredData: [
      "surveyed_door_positions",
      "reviewed_route_model",
      "venue_operations_signoff",
    ],
    activeArtifact: active,
    history,
  });
}

export async function createEventArchitectOpsReview(
  db: Database,
  candidateId: string,
  input: CreateEventArchitectOpsReviewInput,
  actor: EventArchitectActor & {
    readonly reviewerAuthority: EventArchitectOpsReviewerAuthority;
  },
): Promise<EventArchitectOpsReviewGate> {
  const parsed = CreateEventArchitectOpsReviewInputSchema.parse(input);
  const witnesses = orderedOpsWitnesses(parsed.witnesses);

  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`${candidateId}:${actor.userId}:${parsed.idempotencyKey}`}, 0))`);
    const joined = await loadOpsReviewCandidate(tx, candidateId);
    if (joined === null) throw new EventArchitectCandidateNotFoundError();
    const candidate = EventArchitectCandidateSchema.safeParse(joined.candidate.payload);
    if (!candidate.success) throw new EventArchitectOpsReviewEvidenceIntegrityError();

    const [existing] = await tx.select().from(eventArchitectOpsReviews).where(and(
      eq(eventArchitectOpsReviews.candidateId, candidateId),
      eq(eventArchitectOpsReviews.reviewerUserId, actor.userId),
      eq(eventArchitectOpsReviews.idempotencyKey, parsed.idempotencyKey),
    )).limit(1);
    if (existing !== undefined) {
      if (!reviewInputMatches(existing, parsed, actor.reviewerAuthority)) {
        throw new EventArchitectOpsReviewIdempotencyConflictError();
      }
      const gate = await getEventArchitectOpsReviewGate(tx, candidateId);
      if (gate === null) throw new EventArchitectCandidateNotFoundError();
      return gate;
    }

    if (joined.run.selectedCandidateId !== candidateId) {
      throw new EventArchitectOpsReviewCandidateNotSelectedError();
    }
    if (
      joined.run.requestDigest !== parsed.expectedRequestDigest ||
      joined.candidate.snapshotDigest !== parsed.expectedSnapshotDigest ||
      joined.candidate.proofDigest !== parsed.expectedProofDigest ||
      candidate.data.guestFlowEvidence.artifactHash !== parsed.expectedGuestFlowArtifactHash
    ) {
      throw new EventArchitectOpsReviewDigestConflictError();
    }

    const reviewedAt = new Date();
    const validUntil = new Date(parsed.validUntil);
    const validityMs = validUntil.getTime() - reviewedAt.getTime();
    if (
      !Number.isFinite(validityMs) ||
      validityMs < OPS_REVIEW_MIN_VALIDITY_MS ||
      validityMs > OPS_REVIEW_MAX_VALIDITY_MS
    ) {
      throw new EventArchitectOpsReviewValidityError();
    }
    // In the order they were sent, which is the form's; `witnesses` is sorted for the digest.
    const seenLater = parsed.witnesses.find((witness) => new Date(witness.observedAt) > reviewedAt);
    if (seenLater !== undefined) throw new EventArchitectOpsReviewEvidenceLaterError(seenLater.kind);

    const artifactDigest = sha256Hex(stableCanonicalJson(toCanonicalJson({
      schemaVersion: "venviewer.event-architect-ops-review.v0",
      candidateId,
      runId: joined.run.id,
      venueId: joined.run.venueId,
      configurationId: joined.candidate.configurationId,
      reviewerUserId: actor.userId,
      reviewerAuthority: actor.reviewerAuthority,
      decision: parsed.decision,
      requestDigest: joined.run.requestDigest,
      snapshotDigest: joined.candidate.snapshotDigest,
      proofDigest: joined.candidate.proofDigest,
      guestFlowArtifactHash: candidate.data.guestFlowEvidence.artifactHash,
      witnesses,
      note: parsed.note,
      reviewedAt: reviewedAt.toISOString(),
      validUntil: validUntil.toISOString(),
    })));

    const [created] = await tx.insert(eventArchitectOpsReviews).values({
      candidateId,
      runId: joined.run.id,
      venueId: joined.run.venueId,
      configurationId: joined.candidate.configurationId,
      reviewerUserId: actor.userId,
      reviewerAuthority: actor.reviewerAuthority,
      idempotencyKey: parsed.idempotencyKey,
      decision: parsed.decision,
      requestDigest: joined.run.requestDigest,
      snapshotDigest: joined.candidate.snapshotDigest,
      proofDigest: joined.candidate.proofDigest,
      guestFlowArtifactHash: candidate.data.guestFlowEvidence.artifactHash,
      artifactDigest,
      witnesses,
      note: parsed.note,
      reviewedAt,
      validUntil,
    }).returning();
    if (created === undefined) throw new Error("Event Architect Ops review insertion returned no row.");

    await tx.insert(generalAuditLog).values({
      actorUserId: actor.userId,
      action: "event_architect.ops_review_recorded",
      targetType: "event_architect_candidate",
      targetId: candidateId,
      summary: "Append-only Event Architect Ops review evidence recorded.",
      metadata: {
        artifactId: created.id,
        artifactDigest,
        decision: parsed.decision,
        validUntil: validUntil.toISOString(),
      },
    });

    const gate = await getEventArchitectOpsReviewGate(tx, candidateId, reviewedAt);
    if (gate === null) throw new EventArchitectCandidateNotFoundError();
    return gate;
  });
}
