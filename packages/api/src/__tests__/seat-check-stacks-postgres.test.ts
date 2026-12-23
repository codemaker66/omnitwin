import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import Fastify, { type FastifyInstance } from "fastify";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import {
  CanonicalJsonValueSchema,
  CanonicalLayoutSnapshotV0Schema,
  EVENT_ARCHITECT_OPS_EVIDENCE_KINDS,
  EventArchitectCandidateSelectionSchema,
  EventArchitectOpsReviewGateSchema,
  EventArchitectRequestSchema,
  EventArchitectRunSchema,
  FreezePhaseLayoutSnapshotResponseSchema,
  LAYOUT_VALIDATOR_DIGEST,
  LayoutValidatorContextSchema,
  LayoutValidatorRunSchema,
  PersistedEventArchitectRunSchema,
  RoomLayoutTimelineResponseSchema,
  TRADES_HALL_ASSET_SLUG,
  TRADES_HALL_ENQUIRY_VENUE_SLUG,
  canonicalLayoutSnapshotDigest,
  deterministicEventArchitectUuid,
  normalizeCanonicalLayoutSnapshot,
  runLayoutValidator,
  sha256Hex,
  stableCanonicalJson,
  type FloorPlanPoint,
  type FreezePhaseLayoutSnapshotResponse,
  type InventoryActor,
  type LayoutSnapshotVenueRuntimeReference,
  type LayoutValidatorRuleId,
  type LayoutValidatorRun,
  type LayoutValidatorWitness,
} from "@omnitwin/types";
import type { Database } from "../db/client.js";
import * as schema from "../db/schema.js";
import type { JwtUser } from "../middleware/auth.js";
import { eventArchitectRoutes } from "../routes/event-architect.js";
import { phaseLayoutSnapshotRoutes } from "../routes/phase-layout-snapshots.js";
import { roomLayoutTimelineRoutes } from "../routes/room-layout-timeline.js";
import { approveInventoryReservation, assessVenueInventory } from "../services/inventory-reservations.js";
import { planningValidatorContext } from "../services/layout-planning-policy.js";
import { phaseLayoutSnapshotAppendId, verifiedLayoutProofDigest } from "../services/phase-layout-snapshot.js";
import { buildSavedLayoutSnapshot } from "../services/saved-layout-evidence.js";

// ---------------------------------------------------------------------------
// The layout check at a phase freeze, once a plan can hold a stack of chairs,
// and with a slanted piece measured as it stands.
//
// From the second release of saving, a stack is stored as rows: the base, and
// one row for each member at the base's spot with metadata.stackBaseId and
// metadata.stackLevel (docs/engineering/studio-bridge.md 1.4). A stacked chair
// is stock, not a seat (8.1). The two geometry rules measured a slanted piece
// as its mirror image (T-1027). All three rules moved to version 2 together,
// and the validator's own version did not move: a layout's evidence made
// before the change is made again at its next freeze, not refused, and a phase
// frozen before the change gets one more frozen row there, once, for the three
// rules together. The room's timeline on the calendar states the same seats of
// what was frozen.
//
// The evidence names the room's 3D package too, which Trades Hall files under
// another slug than its venue's (lib/asset-venue-slug.ts). That went out with
// the rest, because it costs a frozen phase its new row the same way.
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

/** The check's digest while every rule was at version 1. */
const DIGEST_AT_VERSION_1 = "6788018575372b584b2b72f6b3da9c2ac0d901e10414192f63d35d783fb4a5a2";
const WITNESS_DOMAIN_PREFIX = "venviewer.layout-witness.v0\n";
const PROOF_DOMAIN_PREFIX = "venviewer.layout-proof.v0\n";
/** The three rules that went to version 2 together. */
const MOVED: readonly LayoutValidatorRuleId[] = ["layout.footprint_containment", "layout.primary_furniture_clearance", "layout.seating_provision"];

/** A Saturday that is still to come: stock is approved for days ahead only. */
const DAY = "2031-03-08";
/** A hall with one corner cut off by a slanted wall. */
const OUTLINE: FloorPlanPoint[] = [{ x: 3, y: 0 }, { x: 21, y: 0 }, { x: 21, y: 10.5 }, { x: 0, y: 10.5 }, { x: 0, y: 3 }];
const FreezeEnvelopeSchema = z.object({ data: FreezePhaseLayoutSnapshotResponseSchema }).strict();
const TimelineEnvelopeSchema = z.object({ data: RoomLayoutTimelineResponseSchema }).strict();

const RunEnvelopeSchema = z.object({ data: PersistedEventArchitectRunSchema }).strict();
const SelectionEnvelopeSchema = z.object({ data: EventArchitectCandidateSelectionSchema }).strict();
const ReviewEnvelopeSchema = z.object({ data: EventArchitectOpsReviewGateSchema }).strict();

/** A run stored before the change, as fixed text (packages/types/src/__tests__/stored-runs/README.md). */
function storedBefore(name: "layout-check" | "event-architect-run"): Record<string, unknown> {
  return z.record(z.string(), z.unknown()).parse(JSON.parse(readFileSync(resolve("../types/src/__tests__/stored-runs", `${name}-version-1.json`), "utf8")));
}

/** What a rule said before the change, where it says something else now. */
type Said = Partial<Record<LayoutValidatorRuleId, Pick<LayoutValidatorWitness, "status" | "messageKey" | "messageArgs" | "facts" | "affectedObjectIds" | "reviewGate">>>;

/**
 * A run of today's check as the check before the change wrote it: each rule at
 * version 1 with what it said then, that check's digest, and the digests that
 * follow from them. Held to a stored run by the first case.
 */
function asWrittenBefore(today: LayoutValidatorRun, said: Said): LayoutValidatorRun {
  const witnesses = today.witnesses.map((witness) => {
    const { witnessId: _today, ...body } = { ...witness, ...said[witness.ruleId], ruleVersion: "1" };
    const witnessId = sha256Hex(`${WITNESS_DOMAIN_PREFIX}${stableCanonicalJson(CanonicalJsonValueSchema.parse(body))}`);
    return { witnessId, ...body };
  });
  const answered = (status: LayoutValidatorWitness["status"]): number => witnesses.filter((witness) => witness.status === status).length;
  const { proofDigest: _today, ...rest } = today;
  const body = {
    ...rest, validatorDigest: DIGEST_AT_VERSION_1, witnesses,
    summary: { ...rest.summary, pass: answered("pass"), warn: answered("warn"), fail: answered("fail") },
  };
  const proofDigest = sha256Hex(`${PROOF_DOMAIN_PREFIX}${stableCanonicalJson(CanonicalJsonValueSchema.parse(body))}`);
  return LayoutValidatorRunSchema.parse({ ...body, proofDigest });
}

function answers(run: LayoutValidatorRun): Record<string, readonly [version: string, status: string]> {
  return Object.fromEntries(run.witnesses.map((witness) => [witness.ruleId, [witness.ruleVersion, witness.status] as const]));
}

function seating(run: LayoutValidatorRun): LayoutValidatorWitness {
  const found = run.witnesses.find((witness) => witness.ruleId === "layout.seating_provision");
  if (found === undefined) throw new Error("no seating witness");
  return found;
}

describe.skipIf(target === undefined)("the layout check at a phase freeze, on disposable PostgreSQL", () => {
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
    readonly manager: InventoryActor;
    readonly assetIds: Readonly<Record<Piece["kind"], string>>;
    readonly eventId: string;
  }

  interface Piece {
    readonly id?: string;
    readonly kind: "chair" | "table" | "trestle";
    readonly x: number;
    readonly z: number;
    readonly rotationY?: number;
    readonly metadata?: Record<string, string | number>;
  }

  /** A venue of its own with one room, a member of staff, a manager, a chair, two tables and an event booked in the room. */
  async function hall(): Promise<Hall> {
    const venueId = randomUUID(); const roomId = randomUUID(); const staffId = randomUUID(); const managerId = randomUUID(); const eventId = randomUUID();
    const assetIds = { chair: randomUUID(), table: randomUUID(), trestle: randomUUID() };
    const venueSlug = `seat-check-${venueId}`; const roomSlug = `hall-${roomId}`;
    await db.insert(schema.venues).values({ id: venueId, name: "TEST ONLY seat check venue", slug: venueSlug, address: "Disposable fixture" });
    await db.insert(schema.spaces).values({ id: roomId, venueId, name: "TEST ONLY hall", slug: roomSlug, widthM: "21.00", lengthM: "10.50", heightM: "7.00", floorPlanOutline: OUTLINE });
    await db.insert(schema.users).values([
      { id: staffId, venueId, name: "TEST ONLY staff", email: `${staffId}@seat-check.invalid`, role: "staff", platformRole: "none" },
      { id: managerId, venueId, name: "TEST ONLY manager", email: `${managerId}@seat-check.invalid`, role: "manager", platformRole: "none" },
    ]);
    await db.insert(schema.assetDefinitions).values([
      { id: assetIds.chair, name: "TEST ONLY chair", category: "chair", widthM: "0.450", depthM: "0.450", heightM: "0.900", seatCount: 1, collisionType: "box" },
      { id: assetIds.table, name: "TEST ONLY round table", category: "table", widthM: "1.800", depthM: "1.800", heightM: "0.750", seatCount: 10, collisionType: "cylinder" },
      { id: assetIds.trestle, name: "TEST ONLY trestle", category: "table", widthM: "1.830", depthM: "0.760", heightM: "0.750", seatCount: 6, collisionType: "box" },
    ]);
    await db.insert(schema.events).values({ id: eventId, venueId, createdBy: staffId, name: "TEST ONLY dinner" });
    await db.insert(schema.bookings).values({ venueId, spaceId: roomId, eventId, kind: "ink", title: "TEST ONLY dinner", startsAt: new Date(`${DAY}T17:00:00.000Z`), endsAt: new Date(`${DAY}T23:00:00.000Z`) });
    const staff: JwtUser = { id: staffId, email: `${staffId}@seat-check.invalid`, name: "TEST ONLY staff", role: "staff", platformRole: "none", venueId };
    return { venueId, venueSlug, roomId, roomSlug, staff, manager: { userId: managerId, venueId, role: "manager" }, assetIds, eventId };
  }

  async function phase(h: Hall, name: string, sortOrder: number): Promise<string> {
    const id = randomUUID();
    await db.insert(schema.eventPhases).values({ id, eventId: h.eventId, spaceId: h.roomId, name, sortOrder, startsAt: new Date(`${DAY}T18:00:00.000Z`), durationMinutes: 120 });
    return id;
  }

  /** A saved layout in the hall: its rows as stored, written straight to the table as saving writes them. */
  async function layout(h: Hall, guestCount: number, pieces: readonly Piece[]): Promise<string> {
    const configurationId = randomUUID();
    await db.insert(schema.configurations).values({ id: configurationId, venueId: h.venueId, spaceId: h.roomId, userId: h.staff.id, name: "TEST ONLY dinner layout", slug: `seat-check-${configurationId}`, layoutStyle: "dinner-rounds", visibility: "private", guestCount });
    await db.insert(schema.placedObjects).values(pieces.map((item, index) => ({
      id: item.id ?? randomUUID(), configurationId, assetDefinitionId: h.assetIds[item.kind],
      positionX: item.x.toFixed(3), positionY: "0.000", positionZ: item.z.toFixed(3), rotationY: String(item.rotationY ?? 0), sortOrder: index,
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
   * freeze left them: "today" as this code's freeze does, or as the freeze
   * before this change did, with what its rules said then. Built by the
   * freeze's own code from the stored rows, the room as stored and today's
   * planning policy.
   */
  async function frozenEarlier(h: Hall, phaseId: string, configurationId: string, made: "today" | Said) {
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
    const run = made === "today" ? today : asWrittenBefore(today, made);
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

  /** Two trestles at 45 degrees with 0.43 m between them, one with a corner through the slanted wall, and three chairs. */
  function slantedTrestles(): { readonly ids: Readonly<Record<"near" | "beside" | "atTheWall", string>>; readonly pieces: Piece[]; readonly saidBefore: Said } {
    const ids = { near: randomUUID(), beside: randomUUID(), atTheWall: randomUUID() };
    const pair = [ids.near, ids.beside].sort();
    return {
      ids,
      pieces: [
        { id: ids.near, kind: "trestle", x: 6, z: 5, rotationY: 0.7854 }, { id: ids.beside, kind: "trestle", x: 7.6, z: 3.4, rotationY: 0.7854 },
        { id: ids.atTheWall, kind: "trestle", x: 1.924, z: 1.924, rotationY: -0.7854 },
        { kind: "chair", x: 12, z: 6 }, { kind: "chair", x: 13, z: 6 }, { kind: "chair", x: 14, z: 6 },
      ],
      // Measured as their mirror image the two stood 1.5 m apart and the third inside the room: both rules passed.
      saidBefore: {
        "layout.footprint_containment": {
          status: "pass", messageKey: "layout_footprints_inside_room", messageArgs: { outsideCount: 0 }, affectedObjectIds: [], reviewGate: null,
          facts: { checkedObjectCount: 6, outsideObjectCount: 0, outsideObjectIds: [], containmentToleranceM: 0.01, footprintMethod: "oriented_bounding_box" },
        },
        "layout.primary_furniture_clearance": {
          status: "pass", messageKey: "layout_primary_clearance_met", messageArgs: { measuredM: 1.502742, requiredM: 1.2 }, affectedObjectIds: pair, reviewGate: null,
          facts: { primaryObjectCount: 3, checkedPairCount: 3, measuredM: 1.502742, requiredM: 1.2, warningBoundaryM: 1.4, shortfallM: 0, closestObjectIds: pair },
        },
      },
    };
  }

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
      method: "GET", url: `/calendar/layout-timeline?venueId=${h.venueId}&spaceId=${h.roomId}&scope=day&anchorDate=${DAY}`,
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
    // The earlier proofs written here are what the check before the change wrote: today's run of the stored layout,
    // with what the stored run says, is the stored run to the letter.
    const stored = storedBefore("layout-check");
    const storedRun = LayoutValidatorRunSchema.parse(stored["run"]);
    const todaysRun = runLayoutValidator(CanonicalLayoutSnapshotV0Schema.parse(stored["snapshot"]), LayoutValidatorContextSchema.parse(stored["context"]));
    const storedSaid: Said = Object.fromEntries(storedRun.witnesses.filter((witness) => MOVED.includes(witness.ruleId)).map((
      { ruleId, status, messageKey, messageArgs, facts, affectedObjectIds, reviewGate },
    ) => [ruleId, { status, messageKey, messageArgs, facts, affectedObjectIds, reviewGate }]));
    expect(todaysRun).not.toEqual(stored["run"]);
    expect(asWrittenBefore(todaysRun, storedSaid)).toEqual(stored["run"]);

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
    const earlier = await frozenEarlier(h, earlierPhase, earlierLayout, {});
    expect(earlier.run.validatorDigest).toBe(DIGEST_AT_VERSION_1);
    const before = await evidenceOf(earlierLayout);
    const beforeRows = await frozenRowsOf(earlierPhase);

    const next = await freeze(h, earlierPhase, earlierLayout);
    expect(next.status).toBe(201);
    expect(next.data).toMatchObject({ outcome: "created", supersedesSnapshotId: earlier.snapshotId });
    expect(next.data.canonicalSnapshotId).not.toBe(earlier.canonicalId);
    const rebuilt = await runOf(next.data.canonicalSnapshotId);
    expect(rebuilt.validatorDigest).toBe(LAYOUT_VALIDATOR_DIGEST);
    expect(rebuilt.validatorDigest).not.toBe(DIGEST_AT_VERSION_1);
    expect(rebuilt.validatorVersion).toBe("0.1.0");
    // No stack and nothing slanted: the check says what it said, under the new versions.
    const saying = (run: LayoutValidatorRun) => run.witnesses.map(({ ruleId, status, messageKey, messageArgs, facts }) => ({ ruleId, status, messageKey, messageArgs, facts }));
    expect(saying(rebuilt)).toEqual(saying(earlier.run));
    expect(rebuilt.witnesses.filter((witness) => witness.ruleVersion === "2").map((witness) => witness.ruleId)).toEqual(MOVED);
    expect(seating(rebuilt).facts).toEqual({ guestCount: 3, seatsProvided: 3, deficit: 0, basis: "chair_objects", basisObjectCount: 3 });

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

  it("three rules moving together cost a phase frozen before one frozen row and its event one more approval of the stock", async () => {
    const h = await hall();
    const dinner = await phase(h, "TEST ONLY dinner", 1);
    const { ids, pieces, saidBefore } = slantedTrestles();
    const configurationId = await layout(h, 3, pieces);
    const earlier = await frozenEarlier(h, dinner, configurationId, saidBefore);
    expect(answers(earlier.run)).toMatchObject({
      "layout.footprint_containment": ["1", "pass"], "layout.primary_furniture_clearance": ["1", "pass"], "layout.seating_provision": ["1", "pass"],
    });

    // The stock page's own reading and the manager's own approval.
    const stock = async () => {
      const { data } = await assessVenueInventory(db, h.manager, h.venueId, { startsAt: `${DAY}T17:00:00.000Z`, endsAt: `${DAY}T23:00:00.000Z` });
      expect(data.sources.map((source) => source.eventId)).toEqual([h.eventId]);
      const [source] = data.sources;
      if (source === undefined) throw new Error("no stock for the event");
      return { data, source };
    };
    const approve = async (): Promise<number> => {
      const { data, source } = await stock();
      const { data: approved } = await approveInventoryReservation(db, h.manager, h.venueId, {
        commandId: randomUUID(), eventId: h.eventId, spaceId: h.roomId, window: data.window, expectedSourceDigest: source.sourceDigest,
        expectedAssessmentDigest: data.assessmentDigest, reason: "TEST ONLY stock looked at", occupiedWindowConfirmed: true,
      });
      return approved.release.revision;
    };
    expect(await approve()).toBe(1);
    expect((await stock()).source.state).toBe("approved");

    const first = await freeze(h, dinner, configurationId);
    expect(first.status).toBe(201);
    expect(first.data).toMatchObject({ outcome: "created", supersedesSnapshotId: earlier.snapshotId });
    const rebuilt = await runOf(first.data.canonicalSnapshotId);
    expect(answers(rebuilt)).toEqual({
      "layout.budget": ["1", "not_checked"], "layout.snapshot_identity": ["1", "pass"], "layout.seating_provision": ["2", "pass"],
      "layout.footprint_containment": ["2", "fail"], "layout.primary_furniture_clearance": ["2", "fail"],
    });
    expect(rebuilt.witnesses.find((witness) => witness.ruleId === "layout.footprint_containment")?.affectedObjectIds).toEqual([ids.atTheWall]);
    expect(rebuilt.witnesses.find((witness) => witness.ruleId === "layout.primary_furniture_clearance")?.facts)
      .toMatchObject({ measuredM: 0.432742, requiredM: 1.2, closestObjectIds: [ids.near, ids.beside].sort() });
    // The approval given before that freeze reads "Source changed — review required" after it; the demand is what it was.
    const { source } = await stock();
    expect(source.state).toBe("stale");
    expect(source.demands).toEqual(source.approvedRelease?.demands);
    expect(await approve()).toBe(2);

    // Once: the next freeze changes nothing, and the second approval stands.
    const second = await freeze(h, dinner, configurationId);
    expect(second.status).toBe(200);
    expect(second.data).toMatchObject({ outcome: "already_current", snapshotId: first.data.snapshotId, canonicalSnapshotId: first.data.canonicalSnapshotId });
    expect((await stock()).source).toMatchObject({ state: "approved", releaseRevision: 2 });
    expect((await frozenRowsOf(dinner)).map((row) => row.id).sort()).toEqual([earlier.snapshotId, first.data.snapshotId].sort());

    // Another phase of the same layout takes the evidence made once, and makes none of its own.
    const dancing = await phase(h, "TEST ONLY dancing", 2);
    const other = await freeze(h, dancing, configurationId);
    expect(other.status).toBe(201);
    expect(other.data).toMatchObject({ outcome: "created", supersedesSnapshotId: null, canonicalSnapshotId: first.data.canonicalSnapshotId });
    const evidence = await evidenceOf(configurationId);
    expect(evidence.canonical).toHaveLength(2);
    expect(evidence.runs).toHaveLength(2);
    expect(await frozenRowsOf(dancing)).toHaveLength(1);
  });

  it("an Event Architect run made before the change opens, is chosen, reviewed and frozen", async () => {
    const stored = storedBefore("event-architect-run");
    const request = EventArchitectRequestSchema.parse(stored["request"]);
    const run = EventArchitectRunSchema.parse(stored["run"]);
    const chosen = run.candidates.find((candidate) => candidate.strategy === "balanced");
    if (chosen === undefined) throw new Error("the stored run has no balanced option");
    const idempotencyKey = "stored-before-version-2";
    // The stored run keeps its own ids, so all of this is taken back at the end: the file can run again on one database.
    const undo = new Error("take it all back");
    try {
      await db.transaction(async (tx) => {
        const { room } = request;
        const at = new Date(request.snapshotCreatedAt);
        const eventId = randomUUID(); const phaseId = randomUUID();
        await tx.insert(schema.venues).values({ id: room.venueId, name: "TEST ONLY venue", slug: room.venueSlug, address: "Disposable fixture" });
        await tx.insert(schema.spaces).values({
          id: room.spaceId, venueId: room.venueId, name: room.spaceName, slug: room.spaceSlug, floorPlanOutline: room.floorPlanOutline,
          widthM: String(room.spaceDimensions.width), lengthM: String(room.spaceDimensions.length), heightM: String(room.spaceDimensions.height),
        });
        const staffId = z.uuid().parse(request.createdBy);
        const staff: JwtUser = { id: staffId, email: `${staffId}@seat-check.invalid`, name: "TEST ONLY staff", role: "staff", platformRole: "none", venueId: room.venueId };
        await tx.insert(schema.users).values({ id: staff.id, venueId: room.venueId, name: "TEST ONLY staff", email: staff.email, role: "staff", platformRole: "none" });
        const assets = new Map(run.candidates.flatMap((candidate) => candidate.snapshot.objects.map((object) => [object.assetDefinition.assetDefinitionId, object.assetDefinition])));
        await tx.insert(schema.assetDefinitions).values([...assets].map(([id, asset]) => ({
          id, name: `TEST ONLY ${asset.category}`, category: asset.category, widthM: String(asset.widthM), depthM: String(asset.depthM), heightM: String(asset.heightM),
          seatCount: asset.seatCount, collisionType: asset.collisionType,
        }))).onConflictDoNothing();
        await tx.insert(schema.events).values({ id: eventId, venueId: room.venueId, createdBy: staff.id, name: "TEST ONLY dinner" });
        await tx.insert(schema.eventPhases).values({ id: phaseId, eventId, spaceId: room.spaceId, name: "TEST ONLY dinner", sortOrder: 1, startsAt: new Date(`${DAY}T18:00:00.000Z`), durationMinutes: 120 });

        // What POST /event-architect/runs stores (services/event-architect.ts), with the run as it was written.
        await tx.insert(schema.eventArchitectRuns).values({
          id: run.runId, venueId: room.venueId, spaceId: room.spaceId, createdBy: staff.id, idempotencyKey, requestDigest: run.requestDigest,
          engineVersion: run.engineVersion, engineDigest: run.engineDigest, requestPayload: request, runPayload: run, createdAt: at,
        });
        const { snapshot, validation } = chosen;
        const snapshotId = deterministicEventArchitectUuid(`canonical-snapshot:${chosen.snapshotDigest}`);
        const validationRunId = deterministicEventArchitectUuid(`layout-validation:${validation.proofDigest}`);
        await tx.insert(schema.configurations).values({
          id: snapshot.configurationId, spaceId: room.spaceId, venueId: room.venueId, userId: staff.id, name: snapshot.layoutName, slug: `stored-before-${snapshot.configurationId}`,
          layoutStyle: snapshot.layoutStyle, guestCount: snapshot.guestCount, visibility: "private", createdAt: at, updatedAt: at,
        });
        await tx.insert(schema.placedObjects).values(snapshot.objects.map((object) => ({
          id: object.objectId, configurationId: snapshot.configurationId, assetDefinitionId: object.assetDefinition.assetDefinitionId,
          positionX: String(object.position.x), positionY: String(object.position.y), positionZ: String(object.position.z),
          rotationX: String(object.rotation.x), rotationY: String(object.rotation.y), rotationZ: String(object.rotation.z), scale: String(object.scale), sortOrder: object.sortOrder,
          metadata: { ...(object.metadata ?? {}), groupId: object.groupId, eventArchitectCandidateId: chosen.candidateId },
          coordinateSpace: "real_m_v1" as const, coordinateWriteToken: randomUUID(),
        })));
        await tx.insert(schema.canonicalLayoutSnapshots).values({
          id: snapshotId, configurationId: snapshot.configurationId, venueId: room.venueId, spaceId: room.spaceId, schemaVersion: snapshot.schemaVersion,
          snapshotDigest: chosen.snapshotDigest, sourceKind: "event_architect_candidate", payload: snapshot, createdBy: staff.id, createdAt: at,
        });
        await tx.insert(schema.layoutValidationRuns).values({
          id: validationRunId, snapshotId, snapshotDigest: chosen.snapshotDigest, validatorVersion: validation.validatorVersion, validatorDigest: validation.validatorDigest,
          contextDigest: validation.contextDigest, proofDigest: validation.proofDigest, payload: validation, createdAt: at,
        });
        await tx.insert(schema.eventArchitectCandidates).values({
          id: chosen.candidateId, runId: run.runId, rank: chosen.rank, strategy: chosen.strategy, configurationId: snapshot.configurationId, snapshotId, validationRunId,
          snapshotDigest: chosen.snapshotDigest, proofDigest: validation.proofDigest, payload: chosen, createdAt: at,
        });

        const app = Fastify();
        try {
          await app.register(eventArchitectRoutes, { db: tx, prefix: "/event-architect" });
          await app.register(phaseLayoutSnapshotRoutes, { db: tx, prefix: "/events" });
          const send = async (method: "GET" | "POST", url: string, status: number, payload?: Record<string, unknown>): Promise<unknown> => {
            const response = await app.inject({ method, url, headers: { authorization: `Bearer ${JSON.stringify(staff)}` }, ...(payload === undefined ? {} : { payload }) });
            expect(response.statusCode, `${method} ${url}: ${response.body.slice(0, 800)}`).toBe(status);
            return response.json();
          };

          // It opens as it was written, and the same request sent again is answered with it, not with a new one.
          expect(RunEnvelopeSchema.parse(await send("GET", `/event-architect/runs/${run.runId}`, 200)).data.run).toEqual(stored["run"]);
          const again = await send("POST", "/event-architect/runs", 201, { venueId: room.venueId, spaceId: room.spaceId, idempotencyKey, brief: request.brief });
          expect(RunEnvelopeSchema.parse(again).data.run).toEqual(stored["run"]);

          const selection = SelectionEnvelopeSchema.parse(await send("POST", `/event-architect/candidates/${chosen.candidateId}/select`, 200, {
            idempotencyKey: "choose-the-stored-one", expectedRequestDigest: run.requestDigest,
          })).data;
          expect(selection).toMatchObject({ configurationId: snapshot.configurationId, snapshotDigest: chosen.snapshotDigest, proofDigest: validation.proofDigest });
          const reviewed = { status: "approved", blockingForOpsCompilation: false };
          expect(ReviewEnvelopeSchema.parse(await send("POST", `/event-architect/candidates/${chosen.candidateId}/ops-review`, 201, {
            idempotencyKey: "review-the-stored-one", expectedRequestDigest: run.requestDigest, expectedSnapshotDigest: chosen.snapshotDigest,
            expectedProofDigest: validation.proofDigest, expectedGuestFlowArtifactHash: chosen.guestFlowEvidence.artifactHash, decision: "approved",
            note: "TEST ONLY doors and routes walked", validUntil: new Date(Date.now() + 7 * 86_400_000).toISOString(),
            witnesses: EVENT_ARCHITECT_OPS_EVIDENCE_KINDS.map((kind) => ({
              kind, sourceLabel: "TEST ONLY walk", sourceReference: `fixture://seat-check/${kind}`, contentDigest: sha256Hex(kind), observedAt: at.toISOString(),
            })),
          })).data).toMatchObject(reviewed);

          // Its freeze makes the evidence again, once, over the pieces as they were stored: their rows keep
          // a place to the millimetre, and the evidence lists them by their ids.
          const freezeIt = async (status: number) => FreezeEnvelopeSchema.parse(await send("POST", `/events/${eventId}/phases/${phaseId}/layout-snapshots`, status, { configurationId: snapshot.configurationId })).data;
          const frozen = await freezeIt(201);
          expect(frozen.outcome).toBe("created");
          expect(frozen.canonicalSnapshotId).not.toBe(snapshotId);
          const [proof] = await tx.select().from(schema.layoutValidationRuns).where(eq(schema.layoutValidationRuns.snapshotId, frozen.canonicalSnapshotId));
          const checked = LayoutValidatorRunSchema.parse(proof?.payload);
          expect(checked.validatorDigest).toBe(LAYOUT_VALIDATOR_DIGEST);
          expect(checked.witnesses.map((witness) => [witness.ruleId, witness.status])).toEqual(validation.witnesses.map((witness) => [witness.ruleId, witness.status]));
          const [evidence] = await tx.select().from(schema.canonicalLayoutSnapshots).where(eq(schema.canonicalLayoutSnapshots.id, frozen.canonicalSnapshotId));
          expect(CanonicalLayoutSnapshotV0Schema.parse(evidence?.payload).objects.map(({ objectId, position, rotation }) => ({ objectId, position, rotation })))
            .toEqual(normalizeCanonicalLayoutSnapshot(snapshot).objects.map(({ objectId, position, rotation }) => ({ objectId, position, rotation })));
          expect(await freezeIt(200)).toMatchObject({ outcome: "already_current", snapshotId: frozen.snapshotId, canonicalSnapshotId: frozen.canonicalSnapshotId });
          // The review stands, and the stored run reads as before but for the choice.
          expect(ReviewEnvelopeSchema.parse(await send("GET", `/event-architect/candidates/${chosen.candidateId}/ops-review`, 200)).data).toMatchObject(reviewed);
          const last = RunEnvelopeSchema.parse(await send("GET", `/event-architect/runs/${run.runId}`, 200)).data;
          expect(last).toMatchObject({ selectedCandidateId: chosen.candidateId, selectedProofDigest: validation.proofDigest });
          expect(last.run).toEqual(stored["run"]);
        } finally { await app.close(); }
        throw undo;
      });
    } catch (error) { if (error !== undo) throw error; }
    expect(await db.select().from(schema.eventArchitectRuns).where(eq(schema.eventArchitectRuns.id, run.runId))).toHaveLength(0);
  });

  it("a frozen layout and the Event Architect's options name the room's own 3D package: Trades Hall's, filed under another slug than its venue, and another venue's", async () => {
    const stored = storedBefore("event-architect-run");
    const { brief, room } = EventArchitectRequestSchema.parse(stored["request"]);
    const run = EventArchitectRunSchema.parse(stored["run"]);
    // Two venues with a room of the same slug, and each room's package filed for it.
    const roomSlug = `hall-${randomUUID()}`;
    const elsewhere = `elsewhere-${randomUUID()}`;
    const halls = [
      { venueSlug: TRADES_HALL_ENQUIRY_VENUE_SLUG, filedUnder: TRADES_HALL_ASSET_SLUG, revisions: [1, 2] },
      { venueSlug: elsewhere, filedUnder: elsewhere, revisions: [1] },
    ].map((one) => ({ ...one, venueId: randomUUID(), spaceId: randomUUID(), staffId: randomUUID(), eventId: randomUUID(), drawnPhaseId: randomUUID(), generatedPhaseId: randomUUID(), configurationId: randomUUID() }));
    // The hall's slug is one of a kind, and another file may hold it on a fixture of its own: all of this is taken back at the end.
    const undo = new Error("take it all back");
    try {
      await db.transaction(async (tx) => {
        await tx.update(schema.venues).set({ slug: `not-the-hall-${randomUUID()}` }).where(eq(schema.venues.slug, TRADES_HALL_ENQUIRY_VENUE_SLUG));
        const assets = new Map(run.candidates.flatMap((candidate) => candidate.snapshot.objects.map((object) => [object.assetDefinition.assetDefinitionId, object.assetDefinition])));
        await tx.insert(schema.assetDefinitions).values([...assets].map(([id, asset]) => ({
          id, name: `TEST ONLY ${asset.category}`, category: asset.category, widthM: String(asset.widthM), depthM: String(asset.depthM), heightM: String(asset.heightM),
          seatCount: asset.seatCount, collisionType: asset.collisionType,
        }))).onConflictDoNothing();
        const [asset] = assets.keys();
        if (asset === undefined) throw new Error("the stored run places nothing");

        const packages = new Map<string, LayoutSnapshotVenueRuntimeReference["runtimePackageId"]>();
        const digests = new Map<string, string>();
        for (const h of halls) {
          await tx.insert(schema.venues).values({ id: h.venueId, name: "TEST ONLY hall", slug: h.venueSlug, address: "Disposable fixture" });
          await tx.insert(schema.spaces).values({
            id: h.spaceId, venueId: h.venueId, name: room.spaceName, slug: roomSlug, floorPlanOutline: room.floorPlanOutline,
            widthM: String(room.spaceDimensions.width), lengthM: String(room.spaceDimensions.length), heightM: String(room.spaceDimensions.height),
          });
          await tx.insert(schema.users).values({ id: h.staffId, venueId: h.venueId, name: "TEST ONLY staff", email: `${h.staffId}@seat-check.invalid`, role: "staff", platformRole: "none" });
          await tx.insert(schema.events).values({ id: h.eventId, venueId: h.venueId, createdBy: h.staffId, name: "TEST ONLY dinner" });
          await tx.insert(schema.eventPhases).values([h.drawnPhaseId, h.generatedPhaseId].map((id, index) => ({
            id, eventId: h.eventId, spaceId: h.spaceId, name: "TEST ONLY dinner", sortOrder: index + 1, startsAt: new Date(`${DAY}T${String(18 + index)}:00:00.000Z`), durationMinutes: 60,
          })));
          await tx.insert(schema.configurations).values({ id: h.configurationId, venueId: h.venueId, spaceId: h.spaceId, userId: h.staffId, name: "TEST ONLY dinner layout", slug: `seat-check-${h.configurationId}`, layoutStyle: "dinner-rounds", visibility: "private", guestCount: 7 });
          await tx.insert(schema.placedObjects).values({
            id: randomUUID(), configurationId: h.configurationId, assetDefinitionId: asset, positionX: "4.500", positionY: "0.000", positionZ: "4.500", rotationY: "0", sortOrder: 0,
            coordinateSpace: "real_m_v1" as const, coordinateWriteToken: randomUUID(),
          });
          const [visual] = await tx.insert(schema.assetVersions).values({
            venueSlug: h.filedUnder, roomSlug, assetKind: "splat", sourceType: "manual", fileName: "room.spz", fileExt: ".spz",
            r2Key: `test-only/${h.filedUnder}/${roomSlug}/room.spz`, runtimeStatus: "usable",
          }).returning({ id: schema.assetVersions.id });
          if (visual === undefined) throw new Error("the visual was not written");
          // The database numbers a room's packages from 1 without a gap; the newest is the one in use, and stays in the maps.
          for (const revision of h.revisions) {
            const [filed] = await tx.insert(schema.runtimePackages).values({
              venueSlug: h.filedUnder, roomSlug, revision, identityKind: "content_sha256", contentDigest: sha256Hex(`${h.filedUnder}/${roomSlug}/${String(revision)}`),
              primaryVisualAssetVersionId: visual.id, runtimeStatus: "internal_ready",
              manifestJson: {
                schemaVersion: "venviewer.runtime-package.v1", venueSlug: h.filedUnder, roomSlug, packageType: "room-runtime",
                assets: { primaryVisualAssetVersionId: visual.id, semanticMeshAssetVersionId: null, collisionAssetVersionId: null, pointCloudAssetVersionId: null },
              },
            }).returning({ id: schema.runtimePackages.id, manifest: schema.runtimePackages.manifestJson });
            if (filed === undefined) throw new Error("the package was not written");
            packages.set(h.venueSlug, filed.id);
            digests.set(h.venueSlug, sha256Hex(stableCanonicalJson(CanonicalJsonValueSchema.parse(filed.manifest))));
          }
        }
        expect(new Set(packages.values()).size).toBe(2);

        const app = Fastify();
        try {
          await app.register(eventArchitectRoutes, { db: tx, prefix: "/event-architect" });
          await app.register(phaseLayoutSnapshotRoutes, { db: tx, prefix: "/events" });
          for (const h of halls) {
            const staff: JwtUser = { id: h.staffId, email: `${h.staffId}@seat-check.invalid`, name: "TEST ONLY staff", role: "staff", platformRole: "none", venueId: h.venueId };
            const send = async (url: string, status: number, payload: Record<string, unknown>): Promise<unknown> => {
              const response = await app.inject({ method: "POST", url, headers: { authorization: `Bearer ${JSON.stringify(staff)}` }, payload });
              expect(response.statusCode, `${h.venueSlug} ${url}: ${response.body.slice(0, 800)}`).toBe(status);
              return response.json();
            };
            const freezeIn = async (phaseId: string, configurationId: string): Promise<FreezePhaseLayoutSnapshotResponse> =>
              FreezeEnvelopeSchema.parse(await send(`/events/${h.eventId}/phases/${phaseId}/layout-snapshots`, 201, { configurationId })).data;
            const evidenceFor = (configurationId: string) => tx.select().from(schema.canonicalLayoutSnapshots).where(eq(schema.canonicalLayoutSnapshots.configurationId, configurationId));
            // The venue keeps its own slug in what is stored; the package is the one filed for its room.
            const named = { venueId: h.venueId, venueSlug: h.venueSlug, spaceSlug: roomSlug, runtimePackageId: packages.get(h.venueSlug), runtimeVenueManifestDigest: digests.get(h.venueSlug) };

            await freezeIn(h.drawnPhaseId, h.configurationId);
            const drawn = await evidenceFor(h.configurationId);
            expect(drawn).toHaveLength(1);
            expect(CanonicalLayoutSnapshotV0Schema.parse(drawn[0]?.payload).venueRuntime, h.venueSlug).toMatchObject(named);

            const made = RunEnvelopeSchema.parse(await send("/event-architect/runs", 201, { venueId: h.venueId, spaceId: h.spaceId, idempotencyKey: "names-the-package", brief })).data.run;
            expect(made.candidates.length).toBeGreaterThan(0);
            for (const candidate of made.candidates) expect(candidate.snapshot.venueRuntime, h.venueSlug).toMatchObject(named);

            // The generator and the freeze see one room: an option frozen straight away keeps the evidence it was made with.
            const [option] = made.candidates;
            if (option === undefined) throw new Error("no option was made");
            await send(`/event-architect/candidates/${option.candidateId}/select`, 200, { idempotencyKey: "choose-it", expectedRequestDigest: made.requestDigest });
            const frozen = await freezeIn(h.generatedPhaseId, option.snapshot.configurationId);
            const kept = await evidenceFor(option.snapshot.configurationId);
            expect(kept.map((row) => row.id), h.venueSlug).toEqual([frozen.canonicalSnapshotId]);
            expect(kept[0]?.snapshotDigest).toBe(option.snapshotDigest);
          }
        } finally { await app.close(); }
        throw undo;
      });
    } catch (error) { if (error !== undo) throw error; }
    for (const h of halls) expect(await db.select().from(schema.venues).where(eq(schema.venues.id, h.venueId))).toHaveLength(0);
  });
});
