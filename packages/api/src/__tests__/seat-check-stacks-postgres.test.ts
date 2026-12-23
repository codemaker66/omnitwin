import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import Fastify, { type FastifyInstance } from "fastify";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import {
  CANONICAL_LAYOUT_SNAPSHOT_V0_FIXTURE,
  CanonicalJsonValueSchema,
  FreezePhaseLayoutSnapshotResponseSchema,
  LAYOUT_VALIDATOR_DIGEST,
  LayoutValidatorRunSchema,
  RoomLayoutTimelineResponseSchema,
  canonicalLayoutSnapshotDigest,
  deterministicEventArchitectUuid,
  runLayoutValidator,
  sha256Hex,
  stableCanonicalJson,
  type FloorPlanPoint,
  type FreezePhaseLayoutSnapshotResponse,
  type LayoutSnapshotVenueRuntimeReference,
  type LayoutValidatorRun,
  type LayoutValidatorWitness,
} from "@omnitwin/types";
import type { Database } from "../db/client.js";
import * as schema from "../db/schema.js";
import type { JwtUser } from "../middleware/auth.js";
import { phaseLayoutSnapshotRoutes } from "../routes/phase-layout-snapshots.js";
import { roomLayoutTimelineRoutes } from "../routes/room-layout-timeline.js";
import { loadInventorySources } from "../services/inventory-reservation-source.js";
import { planningValidatorContext } from "../services/layout-planning-policy.js";
import { phaseLayoutSnapshotAppendId, verifiedLayoutProofDigest } from "../services/phase-layout-snapshot.js";
import { buildSavedLayoutSnapshot } from "../services/saved-layout-evidence.js";

// ---------------------------------------------------------------------------
// The seat check at a phase freeze, once a plan can hold a stack of chairs.
//
// From the second release of saving, a stack is stored as rows: the base, and
// one row for each member at the base's spot with metadata.stackBaseId and
// metadata.stackLevel (docs/engineering/studio-bridge.md 1.4). They are stock,
// not seats (8.1). The seat check's rule moved to version 2 for it, and the
// validator's own version did not move: a layout's evidence made before the
// change is made again at its next freeze, never refused, and each layout
// frozen before the change gets one more frozen row there, once. The room's
// timeline on the calendar states the same seats of what was frozen.
//
// Through the real freeze and timeline routes on the migrated disposable platform database.
// Never reads DATABASE_URL or an env file.
// ---------------------------------------------------------------------------

process.env["NODE_ENV"] = "test";
const target = process.env["VENVIEWER_PLATFORM_TEST_DATABASE_URL"];
if (target !== undefined) {
  const url = new URL(target);
  if (url.protocol !== "postgresql:" || url.hostname !== "127.0.0.1" || url.port !== "55477"
    || url.pathname !== "/venviewer_platform_test" || url.search || url.hash) {
    throw new Error("Seat check tests require the explicitly owned disposable platform database");
  }
}

/** The validator before stacks: its digest, and its proof of the shared fixture (packages/types' stacks test). */
const DIGEST_BEFORE_STACKS = "6788018575372b584b2b72f6b3da9c2ac0d901e10414192f63d35d783fb4a5a2";
const FIXTURE_PROOF_BEFORE_STACKS = "68e25996c1a911d29a42b78b0581dd1de09f34978bcd8633c828d6870654f7b7";
const WITNESS_DOMAIN_PREFIX = "venviewer.layout-witness.v0\n";
const PROOF_DOMAIN_PREFIX = "venviewer.layout-proof.v0\n";

const OUTLINE: FloorPlanPoint[] = [{ x: 0, y: 0 }, { x: 21, y: 0 }, { x: 21, y: 10.5 }, { x: 0, y: 10.5 }];
const FreezeEnvelopeSchema = z.object({ data: FreezePhaseLayoutSnapshotResponseSchema }).strict();
const TimelineEnvelopeSchema = z.object({ data: RoomLayoutTimelineResponseSchema }).strict();

/**
 * A run of today's validator as the validator before stacks wrote it, for a
 * layout without a stack: the seat check at version 1, that validator's
 * version and digest, and the digests that follow from them.
 */
function asWrittenBeforeStacks(run: LayoutValidatorRun): LayoutValidatorRun {
  const witnesses = run.witnesses.map((witness) => {
    if (witness.ruleId !== "layout.seating_provision") return witness;
    const { witnessId: _today, ...body } = { ...witness, ruleVersion: "1" };
    const witnessId = sha256Hex(`${WITNESS_DOMAIN_PREFIX}${stableCanonicalJson(CanonicalJsonValueSchema.parse(body))}`);
    return { witnessId, ...body };
  });
  const { proofDigest: _today, ...rest } = run;
  const body = { ...rest, validatorVersion: "0.1.0", validatorDigest: DIGEST_BEFORE_STACKS, witnesses };
  const proofDigest = sha256Hex(`${PROOF_DOMAIN_PREFIX}${stableCanonicalJson(CanonicalJsonValueSchema.parse(body))}`);
  return { ...body, proofDigest } as LayoutValidatorRun;
}

function seating(run: LayoutValidatorRun): LayoutValidatorWitness {
  const found = run.witnesses.find((witness) => witness.ruleId === "layout.seating_provision");
  if (found === undefined) throw new Error("no seating witness");
  return found;
}

describe.skipIf(target === undefined)("the seat check at a phase freeze leaves stacks out, on disposable PostgreSQL", () => {
  let pool: Pool;
  let db: Database;
  let server: FastifyInstance;

  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit target required");
    pool = new Pool({ connectionString: target, application_name: `seat-check-stacks-${randomUUID()}`, max: 4 });
    expect((await pool.query<{ database: string }>("SELECT current_database() AS database")).rows[0]?.database)
      .toBe("venviewer_platform_test");
    // The platform gate migrates first; alone, the file migrates the database itself.
    await migrate(drizzle(pool), { migrationsFolder: resolve(import.meta.dirname, "../../drizzle") });
    db = drizzle(pool, { schema });
    server = Fastify();
    await server.register(phaseLayoutSnapshotRoutes, { db, prefix: "/events" });
    await server.register(roomLayoutTimelineRoutes, { db, prefix: "/calendar" });
    await server.ready();
  }, 300_000);
  afterAll(async () => { await server?.close(); await pool?.end(); });

  interface Hall {
    readonly venueId: string;
    readonly venueSlug: string;
    readonly roomId: string;
    readonly roomSlug: string;
    readonly staff: JwtUser;
    readonly chairAssetId: string;
    readonly tableAssetId: string;
    readonly eventId: string;
  }

  interface Piece {
    readonly id?: string;
    readonly kind: "chair" | "table";
    readonly x: number;
    readonly z: number;
    readonly metadata?: Record<string, string | number>;
  }

  /** A venue of its own with one room, a member of staff, a one-seat chair, a ten-seat table and an event. */
  async function hall(): Promise<Hall> {
    const venueId = randomUUID(); const roomId = randomUUID(); const staffId = randomUUID();
    const chairAssetId = randomUUID(); const tableAssetId = randomUUID(); const eventId = randomUUID();
    const venueSlug = `seat-check-${venueId}`; const roomSlug = `hall-${roomId}`;
    await db.insert(schema.venues).values({ id: venueId, name: "TEST ONLY seat check venue", slug: venueSlug, address: "Disposable fixture" });
    await db.insert(schema.spaces).values({ id: roomId, venueId, name: "TEST ONLY hall", slug: roomSlug, widthM: "21.00", lengthM: "10.50", heightM: "7.00", floorPlanOutline: OUTLINE });
    await db.insert(schema.users).values({ id: staffId, venueId, name: "TEST ONLY staff", email: `${staffId}@seat-check.invalid`, role: "staff", platformRole: "none" });
    await db.insert(schema.assetDefinitions).values([
      { id: chairAssetId, name: "TEST ONLY chair", category: "chair", widthM: "0.450", depthM: "0.450", heightM: "0.900", seatCount: 1, collisionType: "box" },
      { id: tableAssetId, name: "TEST ONLY round table", category: "table", widthM: "1.800", depthM: "1.800", heightM: "0.750", seatCount: 10, collisionType: "cylinder" },
    ]);
    await db.insert(schema.events).values({ id: eventId, venueId, createdBy: staffId, name: "TEST ONLY dinner" });
    const staff: JwtUser = { id: staffId, email: `${staffId}@seat-check.invalid`, name: "TEST ONLY staff", role: "staff", platformRole: "none", venueId };
    return { venueId, venueSlug, roomId, roomSlug, staff, chairAssetId, tableAssetId, eventId };
  }

  async function phase(h: Hall, name: string, sortOrder: number): Promise<string> {
    const id = randomUUID();
    await db.insert(schema.eventPhases).values({ id, eventId: h.eventId, spaceId: h.roomId, name, sortOrder, startsAt: new Date("2027-03-06T18:00:00.000Z"), durationMinutes: 120 });
    return id;
  }

  /** A saved layout in the hall: its rows as stored, written straight to the table as saving writes them. */
  async function layout(h: Hall, guestCount: number, pieces: readonly Piece[]): Promise<string> {
    const configurationId = randomUUID();
    await db.insert(schema.configurations).values({ id: configurationId, venueId: h.venueId, spaceId: h.roomId, userId: h.staff.id, name: "TEST ONLY dinner layout", slug: `seat-check-${configurationId}`, layoutStyle: "dinner-rounds", visibility: "private", guestCount });
    await db.insert(schema.placedObjects).values(pieces.map((item, index) => ({
      id: item.id ?? randomUUID(), configurationId, assetDefinitionId: item.kind === "chair" ? h.chairAssetId : h.tableAssetId,
      positionX: item.x.toFixed(3), positionY: "0.000", positionZ: item.z.toFixed(3), sortOrder: index,
      metadata: item.metadata ?? null, coordinateSpace: "real_m_v1" as const, coordinateWriteToken: randomUUID(),
    })));
    return configurationId;
  }

  /** Ten stacked chairs at one spot: the base, and nine members naming it, levels 1 to 9. */
  function stackOfTen(x: number, z: number): Piece[] {
    const baseId = randomUUID();
    return [
      { id: baseId, kind: "chair", x, z },
      ...Array.from({ length: 9 }, (_, index): Piece => ({ kind: "chair", x, z, metadata: { stackBaseId: baseId, stackLevel: index + 1 } })),
    ];
  }

  async function freeze(h: Hall, phaseId: string, configurationId: string): Promise<{ readonly status: number; readonly data: FreezePhaseLayoutSnapshotResponse }> {
    const response = await server.inject({
      method: "POST", url: `/events/${h.eventId}/phases/${phaseId}/layout-snapshots`,
      headers: { authorization: `Bearer ${JSON.stringify(h.staff)}` }, payload: { configurationId },
    });
    expect([200, 201], response.body).toContain(response.statusCode);
    return { status: response.statusCode, data: FreezeEnvelopeSchema.parse(response.json()).data };
  }

  async function runOf(canonicalSnapshotId: string): Promise<LayoutValidatorRun> {
    const rows = await db.select().from(schema.layoutValidationRuns).where(eq(schema.layoutValidationRuns.snapshotId, canonicalSnapshotId));
    expect(rows).toHaveLength(1);
    return LayoutValidatorRunSchema.parse(rows[0]?.payload);
  }

  async function evidenceOf(configurationId: string) {
    const canonical = await db.select().from(schema.canonicalLayoutSnapshots).where(eq(schema.canonicalLayoutSnapshots.configurationId, configurationId));
    const runs = (await Promise.all(canonical.map((row) => db.select().from(schema.layoutValidationRuns)
      .where(eq(schema.layoutValidationRuns.snapshotId, row.id))))).flat();
    return { canonical, runs };
  }

  async function frozenRowsOf(phaseId: string) {
    return db.select().from(schema.phaseLayoutSnapshots).where(eq(schema.phaseLayoutSnapshots.eventPhaseId, phaseId));
  }

  /**
   * The evidence of a layout, a run of it and the phase's frozen row, as a
   * freeze left them: "today" as this code's freeze does, "before stacks" as
   * the freeze before this change did. Built by the freeze's own code from the
   * stored rows, the room as stored and today's planning policy.
   */
  async function frozenEarlier(h: Hall, phaseId: string, configurationId: string, made: "today" | "before stacks") {
    const [configuration] = await db.select().from(schema.configurations).where(eq(schema.configurations.id, configurationId));
    if (configuration === undefined) throw new Error("no layout");
    const rows = await db.select({
      id: schema.placedObjects.id, assetDefinitionId: schema.placedObjects.assetDefinitionId,
      positionX: schema.placedObjects.positionX, positionY: schema.placedObjects.positionY, positionZ: schema.placedObjects.positionZ,
      rotationX: schema.placedObjects.rotationX, rotationY: schema.placedObjects.rotationY, rotationZ: schema.placedObjects.rotationZ,
      scale: schema.placedObjects.scale, sortOrder: schema.placedObjects.sortOrder, metadata: schema.placedObjects.metadata,
      coordinateSpace: schema.placedObjects.coordinateSpace, assetCategory: schema.assetDefinitions.category,
      assetWidthM: schema.assetDefinitions.widthM, assetDepthM: schema.assetDefinitions.depthM, assetHeightM: schema.assetDefinitions.heightM,
      assetSeatCount: schema.assetDefinitions.seatCount, assetCollisionType: schema.assetDefinitions.collisionType,
    }).from(schema.placedObjects)
      .innerJoin(schema.assetDefinitions, eq(schema.placedObjects.assetDefinitionId, schema.assetDefinitions.id))
      .where(eq(schema.placedObjects.configurationId, configurationId));
    const persistedObjects = rows.map((row) => ({
      ...row,
      positionX: Number(row.positionX), positionY: Number(row.positionY), positionZ: Number(row.positionZ),
      rotationX: Number(row.rotationX), rotationY: Number(row.rotationY), rotationZ: Number(row.rotationZ),
      scale: Number(row.scale), assetWidthM: Number(row.assetWidthM), assetDepthM: Number(row.assetDepthM), assetHeightM: Number(row.assetHeightM),
    }));
    const room: LayoutSnapshotVenueRuntimeReference = {
      venueId: h.venueId, venueSlug: h.venueSlug, spaceId: h.roomId, spaceSlug: h.roomSlug, spaceName: "TEST ONLY hall",
      floorPlanOutline: OUTLINE, floorPlanOutlineDigest: sha256Hex(stableCanonicalJson(CanonicalJsonValueSchema.parse(OUTLINE))),
      spaceDimensions: { width: 21, length: 10.5, height: 7 }, roomGeometrySource: "space_floor_plan_outline",
      runtimeVenueManifestDigest: null, runtimePackageId: null,
    };
    const createdAt = new Date(Date.now() - 60_000);
    const payload = buildSavedLayoutSnapshot({ configuration, persistedObjects, room, previous: null, snapshotCreatedAt: createdAt.toISOString() });
    const today = runLayoutValidator(payload, planningValidatorContext());
    const run = made === "today" ? today : asWrittenBeforeStacks(today);
    const snapshotDigest = canonicalLayoutSnapshotDigest(payload);
    const canonicalId = deterministicEventArchitectUuid(`saved-layout-evidence:${snapshotDigest}`);
    await db.insert(schema.canonicalLayoutSnapshots).values({
      id: canonicalId, configurationId, venueId: h.venueId, spaceId: h.roomId, snapshotDigest, payload,
      schemaVersion: payload.schemaVersion, sourceKind: "saved_configuration", createdBy: configuration.userId, createdAt,
    });
    await db.insert(schema.layoutValidationRuns).values({
      id: deterministicEventArchitectUuid(`saved-layout-validation:${run.proofDigest}`), snapshotId: canonicalId, snapshotDigest,
      proofDigest: run.proofDigest, payload: run, validatorVersion: run.validatorVersion, validatorDigest: run.validatorDigest,
      contextDigest: run.contextDigest, createdAt,
    });
    const frozenAt = new Date(createdAt.getTime() + 1);
    const snapshotId = phaseLayoutSnapshotAppendId(phaseId, snapshotDigest, null);
    await db.insert(schema.phaseLayoutSnapshots).values({
      id: snapshotId, eventPhaseId: phaseId, layoutVariantId: null, configurationId, canonicalSnapshotId: canonicalId,
      proofDigest: run.proofDigest, supersedesSnapshotId: null, frozenBy: h.staff.id, snapshotHash: snapshotDigest, status: "frozen",
      objectCount: payload.objects.length, guestCount: payload.guestCount, payload, coordinateSpace: "real_m_v1", createdAt: frozenAt, frozenAt,
    });
    return { canonicalId, snapshotId, snapshotDigest, run };
  }

  const TABLE_AND_THREE_CHAIRS = (): Piece[] => [
    { kind: "table", x: 6, z: 5 }, { kind: "chair", x: 4.8, z: 5 }, { kind: "chair", x: 7.2, z: 5 }, { kind: "chair", x: 6, z: 6.2 },
  ];

  it("a frozen layout's seat check leaves its stack of ten chairs out of the seats", async () => {
    const h = await hall();
    const stack = stackOfTen(2, 9);
    const configurationId = await layout(h, 12, [{ kind: "chair", x: 5, z: 5 }, { kind: "chair", x: 6, z: 5 }, ...stack]);
    const frozen = await freeze(h, await phase(h, "TEST ONLY dinner", 1), configurationId);
    expect(frozen.status).toBe(201);
    expect(frozen.data.objectCount).toBe(12);

    const witness = seating(await runOf(frozen.data.canonicalSnapshotId));
    expect(witness.messageArgs).toEqual({ guestCount: 12, seatsProvided: 2, deficit: 10 });
    expect(witness.facts).toEqual({
      guestCount: 12, seatsProvided: 2, deficit: 10, basis: "chair_objects", basisObjectCount: 2, stackedObjectCount: 10,
    });
    expect(witness.status).toBe("fail");
    expect(witness.ruleVersion).toBe("2");
    // The stack reached the check through the stored rows: each member names its base in the frozen copy.
    const [row] = await db.select().from(schema.phaseLayoutSnapshots).where(eq(schema.phaseLayoutSnapshots.id, frozen.data.snapshotId));
    const members = z.object({ objects: z.array(z.object({ metadata: z.record(z.string(), z.unknown()).nullable() }).loose()) }).loose()
      .parse(row?.payload).objects.filter((object) => object.metadata?.["stackBaseId"] === stack[0]?.id);
    expect(members).toHaveLength(9);
  });

  it("the room's timeline opens on a day whose frozen layouts hold stacks, and says the seats the seat check counted", async () => {
    const h = await hall();
    const day = [
      { name: "TEST ONLY two chairs beside ten stored", pieces: [{ kind: "chair", x: 5, z: 5 }, { kind: "chair", x: 6, z: 5 }, ...stackOfTen(2, 9)] satisfies Piece[],
        capacity: { state: "available", value: 2, source: "frozen_snapshot", basis: "chair_objects" }, seats: 2 },
      { name: "TEST ONLY a table and ten stored chairs", pieces: [{ kind: "table", x: 6, z: 5 }, ...stackOfTen(2, 9)] satisfies Piece[],
        capacity: { state: "available", value: 10, source: "frozen_snapshot", basis: "table_seat_counts" }, seats: 10 },
      { name: "TEST ONLY nothing but ten stored chairs", pieces: stackOfTen(2, 9),
        capacity: { state: "unavailable", reason: "capacity_evidence_incomplete" }, seats: 0 },
      { name: "TEST ONLY no stack", pieces: TABLE_AND_THREE_CHAIRS(),
        capacity: { state: "available", value: 3, source: "frozen_snapshot", basis: "chair_objects" }, seats: 3 },
    ];
    for (const [index, one] of day.entries()) {
      const frozen = await freeze(h, await phase(h, one.name, index + 1), await layout(h, 10, one.pieces));
      expect(seating(await runOf(frozen.data.canonicalSnapshotId)).messageArgs, one.name)
        .toEqual({ guestCount: 10, seatsProvided: one.seats, deficit: 10 - one.seats });
    }

    const response = await server.inject({
      method: "GET", url: `/calendar/layout-timeline?venueId=${h.venueId}&spaceId=${h.roomId}&scope=day&anchorDate=2027-03-06`,
      headers: { authorization: `Bearer ${JSON.stringify(h.staff)}` },
    });
    expect(response.statusCode, response.body).toBe(200);
    const { frames } = TimelineEnvelopeSchema.parse(response.json()).data;
    const said = new Map(frames.map((frame) => [frame.phaseName, {
      capacity: frame.figures.seatedCapacity, pieces: frame.keyframe.state === "available" ? frame.keyframe.objectCount : null,
    }]));
    expect(said).toEqual(new Map(day.map((one) => [one.name, { capacity: one.capacity, pieces: one.pieces.length }])));
  });

  it("a proof made before the change is made again at the layout's next freeze, not refused, and one made today is kept", async () => {
    // The earlier proof written here is the one the validator before stacks wrote: pinned on the shared fixture.
    const fixtureContext = {
      policyBundleId: CANONICAL_LAYOUT_SNAPSHOT_V0_FIXTURE.policyBundle.policyBundleId,
      policyBundleDigest: CANONICAL_LAYOUT_SNAPSHOT_V0_FIXTURE.policyBundle.policyBundleDigest,
      policyBundleVersion: CANONICAL_LAYOUT_SNAPSHOT_V0_FIXTURE.policyBundle.policyBundleVersion,
      minPrimaryFurnitureClearanceM: 1, clearanceWarningMarginM: 0.2, pricing: null,
    };
    expect(asWrittenBeforeStacks(runLayoutValidator(CANONICAL_LAYOUT_SNAPSHOT_V0_FIXTURE, fixtureContext)).proofDigest)
      .toBe(FIXTURE_PROOF_BEFORE_STACKS);

    const h = await hall();
    // The control: evidence made by today's freeze is the layout's evidence still.
    const keptPhase = await phase(h, "TEST ONLY kept", 1);
    const keptLayout = await layout(h, 3, TABLE_AND_THREE_CHAIRS());
    const kept = await frozenEarlier(h, keptPhase, keptLayout, "today");
    const again = await freeze(h, keptPhase, keptLayout);
    expect(again.status).toBe(200);
    expect(again.data).toMatchObject({ outcome: "already_current", snapshotId: kept.snapshotId, canonicalSnapshotId: kept.canonicalId });
    expect((await evidenceOf(keptLayout)).canonical).toHaveLength(1);

    // The same layout, with evidence the freeze before this change made.
    const earlierPhase = await phase(h, "TEST ONLY earlier", 2);
    const earlierLayout = await layout(h, 3, TABLE_AND_THREE_CHAIRS());
    const earlier = await frozenEarlier(h, earlierPhase, earlierLayout, "before stacks");
    expect(earlier.run.validatorDigest).toBe(DIGEST_BEFORE_STACKS);
    const before = await evidenceOf(earlierLayout);
    const beforeRows = await frozenRowsOf(earlierPhase);

    const next = await freeze(h, earlierPhase, earlierLayout);
    expect(next.status).toBe(201);
    expect(next.data).toMatchObject({ outcome: "created", supersedesSnapshotId: earlier.snapshotId });
    expect(next.data.canonicalSnapshotId).not.toBe(earlier.canonicalId);
    const rebuilt = await runOf(next.data.canonicalSnapshotId);
    expect(rebuilt.validatorDigest).toBe(LAYOUT_VALIDATOR_DIGEST);
    expect(rebuilt.validatorDigest).not.toBe(DIGEST_BEFORE_STACKS);
    expect(rebuilt.validatorVersion).toBe("0.1.0");
    expect(seating(rebuilt).ruleVersion).toBe("2");
    // No stack: the check says what it said.
    const { status, messageKey, messageArgs, facts } = seating(earlier.run);
    expect(seating(rebuilt)).toMatchObject({ status, messageKey, messageArgs, facts });
    expect(facts).toEqual({ guestCount: 3, seatsProvided: 3, deficit: 0, basis: "chair_objects", basisObjectCount: 3 });

    // What was frozen before stays as it was, and still proves itself.
    const after = await evidenceOf(earlierLayout);
    expect(after.canonical).toHaveLength(2);
    expect(after.canonical.filter((row) => row.id === earlier.canonicalId)).toEqual(before.canonical);
    expect(after.runs.filter((row) => row.snapshotId === earlier.canonicalId)).toEqual(before.runs);
    expect((await frozenRowsOf(earlierPhase)).filter((row) => row.id === earlier.snapshotId)).toEqual(beforeRows);
    expect(verifiedLayoutProofDigest(
      { snapshotId: earlier.canonicalId, snapshotDigest: earlier.snapshotDigest, proofDigest: earlier.run.proofDigest, payload: before.runs[0]?.payload },
      earlier.canonicalId, earlier.snapshotDigest,
    )).toBe(earlier.run.proofDigest);
  });

  it("an unchanged layout frozen before the change is superseded once at its next freeze, and is then current", async () => {
    const h = await hall();
    const dinner = await phase(h, "TEST ONLY dinner", 1);
    const dancing = await phase(h, "TEST ONLY dancing", 2);
    const configurationId = await layout(h, 3, TABLE_AND_THREE_CHAIRS());
    const earlier = await frozenEarlier(h, dinner, configurationId, "before stacks");
    // What an approval of the event's stock is compared with: it holds the newest frozen row of each phase and its proof.
    const stockEvidence = async (): Promise<string> => {
      const { sources } = await loadInventorySources(db, h.venueId, { startsAt: "2027-03-06T17:00:00.000Z", endsAt: "2027-03-06T21:00:00.000Z" });
      expect(sources.map((source) => source.eventId)).toEqual([h.eventId]);
      return sources[0]?.sourceDigest ?? "";
    };
    const stockBefore = await stockEvidence();

    const first = await freeze(h, dinner, configurationId);
    expect(first.status).toBe(201);
    expect(first.data).toMatchObject({ outcome: "created", supersedesSnapshotId: earlier.snapshotId });
    // So an approval given before that freeze reads "Source changed — review required" after it, once.
    const stockAfter = await stockEvidence();
    expect(stockAfter).not.toBe(stockBefore);

    const second = await freeze(h, dinner, configurationId);
    expect(await stockEvidence()).toBe(stockAfter);
    expect(second.status).toBe(200);
    expect(second.data).toMatchObject({ outcome: "already_current", snapshotId: first.data.snapshotId, canonicalSnapshotId: first.data.canonicalSnapshotId });

    // Another phase of the same layout takes the evidence made once, and makes none of its own.
    const other = await freeze(h, dancing, configurationId);
    expect(other.status).toBe(201);
    expect(other.data).toMatchObject({ outcome: "created", supersedesSnapshotId: null, canonicalSnapshotId: first.data.canonicalSnapshotId });

    const evidence = await evidenceOf(configurationId);
    expect(evidence.canonical).toHaveLength(2);
    expect(evidence.runs).toHaveLength(2);
    expect((await frozenRowsOf(dinner)).map((row) => row.id).sort()).toEqual([earlier.snapshotId, first.data.snapshotId].sort());
    expect(await frozenRowsOf(dancing)).toHaveLength(1);
  });
});
