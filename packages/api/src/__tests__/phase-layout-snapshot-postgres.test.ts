import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { FastifyInstance } from "fastify";
import { eq, sql } from "drizzle-orm";
import { drizzle as nodeDrizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Client, Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import {
  CANONICAL_LAYOUT_SNAPSHOT_V0_FIXTURE,
  CANONICAL_ASSETS,
  CanonicalJsonValueSchema,
  CanonicalLayoutSnapshotV0Schema,
  EventArchitectCandidateSelectionSchema,
  EventPhaseGraphSchema,
  EventPhaseSchema,
  FreezePhaseLayoutSnapshotResponseSchema,
  PersistedEventArchitectRunSchema,
  PlacedObjectSchema,
  RoomLayoutTimelineResponseSchema,
  LAYOUT_VALIDATOR_DIGEST,
  canonicalLayoutSnapshotDigest,
  layoutValidatorContextDigest,
  runLayoutValidator,
  sha256Hex,
  stableCanonicalJson,
  type CanonicalLayoutSnapshotV0,
  type FloorPlanPoint,
  type LayoutValidatorContext,
} from "@omnitwin/types";
import { createDb, type Database } from "../db/client.js";
import { seedCanonicalAssets } from "../db/seed-canonical-assets.js";
import {
  assetDefinitions,
  assetVersions,
  canonicalLayoutSnapshots,
  configurations,
  eventPhases,
  events,
  layoutValidationRuns,
  phaseLayoutSnapshots,
  placedObjects,
  revenueScenarios,
  runtimePackages,
  spaces,
  users,
  venues,
} from "../db/schema.js";
import { planningPolicyBundle, planningValidatorContext } from "../services/layout-planning-policy.js";

// Opt-in, and only against a disposable local database named for this suite.
// It never reads DATABASE_URL, which may name a shared or production database:
// the server it builds is pointed at this validated URL in-process.
const TEST_DATABASE_URL = process.env["VENVIEWER_PHASE_LAYOUT_TEST_DATABASE_URL"] ?? "";
const RUN_ENABLED = TEST_DATABASE_URL !== "";
const SAFE_DATABASE_PREFIX = "omnitwin_timeline_0060_";

function isSafeDisposableDatabaseUrl(databaseUrl: string): boolean {
  try {
    const parsed = new URL(databaseUrl);
    const databaseName = parsed.pathname.slice(1);
    // Loopback and the dedicated name are the safety; any port (CI serves 55476).
    // No query string or fragment: a client takes ?host= over the address's own host.
    return ["postgres:", "postgresql:"].includes(parsed.protocol)
      && (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")
      && databaseName.startsWith(SAFE_DATABASE_PREFIX)
      && /^[a-z0-9_]+$/u.test(databaseName)
      && parsed.search === "" && parsed.hash === "";
  } catch {
    return false;
  }
}

if (RUN_ENABLED && !isSafeDisposableDatabaseUrl(TEST_DATABASE_URL)) {
  throw new Error(
    "VENVIEWER_PHASE_LAYOUT_TEST_DATABASE_URL must name a disposable local PostgreSQL database "
      + `(localhost or 127.0.0.1, named ${SAFE_DATABASE_PREFIX}*).`,
  );
}

function outlineDigest(outline: readonly FloorPlanPoint[]): string {
  return sha256Hex(stableCanonicalJson(CanonicalJsonValueSchema.parse(outline)));
}

// The seeded evidence states the seeded room, today's planning policy and a
// run under today's validator context, as evidence made just now would: an
// unedited layout reuses its evidence only while all of that still holds.
const SNAPSHOT: CanonicalLayoutSnapshotV0 = {
  ...CANONICAL_LAYOUT_SNAPSHOT_V0_FIXTURE,
  venueRuntime: {
    ...CANONICAL_LAYOUT_SNAPSHOT_V0_FIXTURE.venueRuntime,
    floorPlanOutlineDigest: outlineDigest(CANONICAL_LAYOUT_SNAPSHOT_V0_FIXTURE.venueRuntime.floorPlanOutline),
  },
  policyBundle: planningPolicyBundle(),
};
const SNAPSHOT_DIGEST = canonicalLayoutSnapshotDigest(SNAPSHOT);
const PROOF = runLayoutValidator(SNAPSHOT, planningValidatorContext());
const ROOM_OUTLINE = SNAPSHOT.venueRuntime.floorPlanOutline;
// The same room with its far end drawn where it truly is.
const CORRECTED_OUTLINE: readonly FloorPlanPoint[] = [{ x: 0, y: 0 }, { x: 24, y: 0 }, { x: 24, y: 10.5 }, { x: 0, y: 10.5 }];

const EVENT_ID = "99999999-9999-4999-8999-999999999999";
const PHASE_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OVERNIGHT_PHASE_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaab";
const CANONICAL_SNAPSHOT_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const VALIDATION_RUN_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const EVENT_ARCHITECT_CANDIDATE_ID = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const ACTOR_ID = "44444444-4444-4444-8444-444444444444";
const PHASE_START = new Date("2026-06-07T19:30:00.000Z");
const MALFORMED_FROZEN_ID = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const MUTABLE_SNAPSHOT_ID = "ffffffff-ffff-4fff-8fff-fffffffffff1";
const MISSING_LINEAGE_SNAPSHOT_ID = "ffffffff-ffff-4fff-8fff-fffffffffff2";
const PROOF_MISMATCH_PHASE_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaac";
const CANONICAL_MISMATCH_PHASE_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaad";
const OTHER_CONFIGURATION_ID = "44444444-4444-4444-8444-444444444445";
const MATCHING_REVENUE_SCENARIO_ID = "12121212-1212-4212-8212-121212121212";
const OTHER_VENUE_ID = "11111111-1111-4111-8111-111111111112";
const CROSS_VENUE_SPACE_ID = "33333333-3333-4333-8333-333333333334";
const CROSS_TENANT_EVENT_ID = "99999999-9999-4999-8999-999999999998";
const CROSS_TENANT_PHASE_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa8";
const CROSS_TENANT_CONFIGURATION_ID = "44444444-4444-4444-8444-444444444446";
const SIBLING_SPACE_ID = "33333333-3333-4333-8333-333333333337";
const SIBLING_SPACE_PHASE_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa6";
const SIBLING_SPACE_SNAPSHOT_ID = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeea";
const FOREIGN_VENUE_PHASE_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa5";
const FOREIGN_VENUE_SNAPSHOT_ID = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeeb";
const SIBLING_SPACE_PHASE_NAME = "Sibling room confidential phase";
const FOREIGN_VENUE_PHASE_NAME = "Foreign venue confidential phase";
const SIBLING_SPACE_GUEST_COUNT = 9_123;
const FOREIGN_VENUE_GUEST_COUNT = 9_876;
const MISSING_PHASE_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa7";
const MISSING_CONFIGURATION_ID = "44444444-4444-4444-8444-444444444449";
const DELETED_SPACE_ID = "33333333-3333-4333-8333-333333333335";
const MISSING_SPACE_ID = "33333333-3333-4333-8333-333333333336";
const INCOMPLETE_CAPACITY_CONFIGURATION_ID = "44444444-4444-4444-8444-444444444447";
const INCOMPLETE_CAPACITY_PHASE_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaae";
const INCOMPLETE_CAPACITY_CANONICAL_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbc";
const INCOMPLETE_CAPACITY_SNAPSHOT_ID = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeec";
const PRECEDENCE_PHASE_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaf";
const PRECEDENCE_T1_ID = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeed1";
const PRECEDENCE_T2_ID = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeed2";
const PRECEDENCE_T3_ID = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeed3";
const PRECEDENCE_MUTABLE_ID = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeed4";
const RESTRICT_ACTOR_ID = "44444444-4444-4444-8444-444444444448";
const RESTRICT_SNAPSHOT_ID = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeed5";

const FreezeEnvelopeSchema = z.object({
  data: FreezePhaseLayoutSnapshotResponseSchema,
}).strict();
const TimelineEnvelopeSchema = z.object({
  data: RoomLayoutTimelineResponseSchema,
}).strict();
const ArchitectRunEnvelopeSchema = z.object({
  data: PersistedEventArchitectRunSchema,
}).strict();
const ArchitectSelectionEnvelopeSchema = z.object({
  data: EventArchitectCandidateSelectionSchema,
}).strict();
const EventGraphEnvelopeSchema = z.object({ data: EventPhaseGraphSchema }).strict();
const EventPhaseEnvelopeSchema = z.object({ data: EventPhaseSchema }).strict();

let server: FastifyInstance | null = null;
let database: Database | null = null;
let buildServerForReload: (() => Promise<FastifyInstance>) | null = null;
let applicationArtifact: {
  readonly eventId: string;
  readonly phaseId: string;
  readonly configurationId: string;
  readonly canonicalSnapshotId: string;
  readonly proofDigest: string;
  readonly snapshotHash: string;
  readonly payload: CanonicalLayoutSnapshotV0;
} | null = null;

function requiredServer(): FastifyInstance {
  if (server === null) throw new Error("Integration server is not available.");
  return server;
}

function requiredDatabase(): Database {
  if (database === null) throw new Error("Integration database is not available.");
  return database;
}

function requiredServerBuilder(): () => Promise<FastifyInstance> {
  if (buildServerForReload === null) throw new Error("Integration server builder is unavailable.");
  return buildServerForReload;
}

function fixed(value: number, precision: number): string {
  const factor = 10 ** precision;
  return (Math.round(value * factor) / factor).toFixed(precision);
}

function authHeaders(input: {
  readonly id?: string;
  readonly role?: string;
  readonly venueId?: string | null;
  readonly platformRole?: "none" | "admin";
} = {}): { readonly authorization: string } {
  return {
    authorization: `Bearer ${JSON.stringify({
      id: input.id ?? ACTOR_ID,
      email: "timeline-rehearsal@integration.test",
      name: "Timeline Rehearsal",
      role: input.role ?? "staff",
      platformRole: input.platformRole ?? "none",
      venueId: input.venueId === undefined ? SNAPSHOT.venueId : input.venueId,
    })}`,
  };
}

function errorProperty(error: unknown, key: string): unknown {
  if (typeof error !== "object" || error === null || !(key in error)) return undefined;
  return (error as Readonly<Record<string, unknown>>)[key];
}

async function expectForeignKeyViolation(
  operation: () => Promise<unknown>,
  constraint: string,
): Promise<void> {
  try {
    await operation();
    throw new Error(`Expected PostgreSQL constraint ${constraint} to reject the operation.`);
  } catch (error: unknown) {
    const cause = errorProperty(error, "cause");
    expect(errorProperty(cause, "code")).toBe("23503");
    expect(errorProperty(cause, "constraint")).toBe(constraint);
  }
}

async function expectDatabaseViolation(
  operation: () => Promise<unknown>,
  code: string,
  constraint: string,
): Promise<void> {
  try {
    await operation();
    throw new Error(`Expected PostgreSQL constraint ${constraint} to reject the operation.`);
  } catch (error: unknown) {
    const cause = errorProperty(error, "cause");
    expect(errorProperty(cause, "code") ?? errorProperty(error, "code")).toBe(code);
    expect(errorProperty(cause, "constraint") ?? errorProperty(error, "constraint"))
      .toBe(constraint);
  }
}

async function waitForConfigurationLockWaiters(
  observer: Client,
  lockerPid: number,
  stage: "edit" | "edit_and_freeze",
): Promise<void> {
  const deadline = Date.now() + 5_000;
  let lastActivity: readonly Readonly<Record<string, unknown>>[] = [];
  while (Date.now() < deadline) {
    const result = await observer.query<{
      readonly pid: number;
      readonly state: string;
      readonly waitEventType: string | null;
      readonly waitEvent: string | null;
      readonly query: string;
      readonly blockers: number[];
    }>(`
      SELECT
        pid,
        state,
        wait_event_type AS "waitEventType",
        wait_event AS "waitEvent",
        query,
        pg_blocking_pids(pid) AS blockers
      FROM pg_stat_activity
      WHERE datname = current_database()
        AND pid <> pg_backend_pid()
      ORDER BY pid
    `);
    lastActivity = result.rows;
    const editWaiter = result.rows.find((row) => (
      row.waitEventType === "Lock"
      && row.blockers.includes(lockerPid)
      && /update\s+"?configurations"?/iu.test(row.query)
      && row.query.toLowerCase().includes("revision")
    ));
    const freezeWaiting = result.rows.some((row) => (
      row.waitEventType === "Lock"
      && editWaiter !== undefined
      && row.blockers.includes(editWaiter.pid)
      && /from\s+"?configurations"?/iu.test(row.query)
      && row.query.toLowerCase().includes("for share")
    ));
    if (editWaiter !== undefined && (stage === "edit" || freezeWaiting)) return;
    await new Promise<void>((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(
    `Timed out waiting for ${stage} configuration lock queries: ${JSON.stringify(lastActivity)}`,
  );
}

/**
 * Waits until a statement matching `pattern` is waiting on a lock that the
 * backend `blockedBy` holds, as the database's own lock view reports it, and
 * returns that statement's backend.
 */
async function waitForStatementBlockedBy(observer: Client, pattern: RegExp, blockedBy: number): Promise<number> {
  const deadline = Date.now() + 5_000;
  let seen: readonly Readonly<Record<string, unknown>>[] = [];
  while (Date.now() < deadline) {
    const result = await observer.query<{ readonly pid: number; readonly query: string; readonly blockers: number[] }>(
      "SELECT pid, query, pg_blocking_pids(pid) AS blockers FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'",
    );
    seen = result.rows;
    const match = result.rows.find((row) => pattern.test(row.query) && row.blockers.includes(blockedBy));
    if (match !== undefined) return match.pid;
    await new Promise<void>((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`No statement matching ${pattern.source} waited on backend ${String(blockedBy)}: ${JSON.stringify(seen)}`);
}

async function backendPid(client: Client): Promise<number> {
  const pid = (await client.query<{ readonly pid: number }>("SELECT pg_backend_pid()::int AS pid")).rows[0]?.pid;
  if (pid === undefined) throw new Error("No backend for the connection");
  return pid;
}

const ROOM_READ_UNDER_LOCK = /from\s+"spaces"[\s\S]*for share/iu;

async function seedFixture(db: Database): Promise<void> {
  await db.insert(venues).values({
    id: SNAPSHOT.venueId,
    name: "Trades Hall Glasgow",
    slug: SNAPSHOT.venueRuntime.venueSlug,
    address: "85 Glassford Street, Glasgow",
    timezone: "Europe/London",
  });
  await db.insert(venues).values({
    id: OTHER_VENUE_ID,
    name: "Decoy Venue",
    slug: "timeline-decoy-venue",
    address: "Outside the event tenant",
    timezone: "Europe/London",
  });
  await db.insert(spaces).values({
    id: SNAPSHOT.spaceId,
    venueId: SNAPSHOT.venueId,
    name: SNAPSHOT.venueRuntime.spaceName,
    slug: SNAPSHOT.venueRuntime.spaceSlug,
    widthM: fixed(SNAPSHOT.venueRuntime.spaceDimensions.width, 2),
    lengthM: fixed(SNAPSHOT.venueRuntime.spaceDimensions.length, 2),
    heightM: fixed(SNAPSHOT.venueRuntime.spaceDimensions.height, 2),
    floorPlanOutline: SNAPSHOT.venueRuntime.floorPlanOutline,
  });
  await db.insert(spaces).values([
    {
      id: CROSS_VENUE_SPACE_ID,
      venueId: OTHER_VENUE_ID,
      name: "Cross-venue room",
      slug: "cross-venue-room",
      widthM: "10.00",
      lengthM: "10.00",
      heightM: "3.00",
      floorPlanOutline: SNAPSHOT.venueRuntime.floorPlanOutline,
    },
    {
      id: DELETED_SPACE_ID,
      venueId: SNAPSHOT.venueId,
      name: "Deleted room",
      slug: "deleted-room",
      widthM: "10.00",
      lengthM: "10.00",
      heightM: "3.00",
      floorPlanOutline: SNAPSHOT.venueRuntime.floorPlanOutline,
      deletedAt: new Date("2026-01-01T00:00:00.000Z"),
    },
  ]);
  await db.insert(users).values({
    id: ACTOR_ID,
    email: "timeline-rehearsal@integration.test",
    name: "Timeline Rehearsal",
    role: "staff",
    platformRole: "none",
    venueId: SNAPSHOT.venueId,
  });
  await db.insert(configurations).values({
    id: SNAPSHOT.configurationId,
    spaceId: SNAPSHOT.spaceId,
    venueId: SNAPSHOT.venueId,
    userId: ACTOR_ID,
    name: SNAPSHOT.layoutName,
    layoutStyle: SNAPSHOT.layoutStyle,
    guestCount: SNAPSHOT.guestCount,
    visibility: SNAPSHOT.visibility,
    slug: "timeline-rehearsal",
    createdAt: new Date(SNAPSHOT.createdFromConfigurationUpdatedAt),
    updatedAt: new Date(SNAPSHOT.createdFromConfigurationUpdatedAt),
  });
  await db.insert(configurations).values({
    id: CROSS_TENANT_CONFIGURATION_ID,
    spaceId: CROSS_VENUE_SPACE_ID,
    venueId: OTHER_VENUE_ID,
    userId: ACTOR_ID,
    name: "Foreign tenant secret layout",
    layoutStyle: SNAPSHOT.layoutStyle,
    guestCount: SNAPSHOT.guestCount,
    visibility: "private",
    slug: "foreign-tenant-secret-layout",
  });
  await db.insert(assetDefinitions).values(SNAPSHOT.objects.map((object, index) => ({
    id: object.assetDefinition.assetDefinitionId,
    name: index === 0 ? "Timeline round table" : "Timeline dining chair",
    category: object.assetDefinition.category,
    widthM: fixed(object.assetDefinition.widthM, 3),
    depthM: fixed(object.assetDefinition.depthM, 3),
    heightM: fixed(object.assetDefinition.heightM, 3),
    seatCount: object.assetDefinition.seatCount,
    collisionType: object.assetDefinition.collisionType,
  })));
  // Catalogue migrations may already own rows in this fresh database. Verify
  // those identities and seed only missing assets without replacing them.
  await seedCanonicalAssets(db);
  await db.insert(placedObjects).values(SNAPSHOT.objects.map((object) => ({
    id: object.objectId,
    configurationId: SNAPSHOT.configurationId,
    assetDefinitionId: object.assetDefinition.assetDefinitionId,
    positionX: fixed(object.position.x, 3),
    positionY: fixed(object.position.y, 3),
    positionZ: fixed(object.position.z, 3),
    rotationX: fixed(object.rotation.x, 5),
    rotationY: fixed(object.rotation.y, 5),
    rotationZ: fixed(object.rotation.z, 5),
    scale: fixed(object.scale, 3),
    sortOrder: object.sortOrder,
    metadata: {
      ...(object.metadata ?? {}),
      groupId: object.groupId,
      eventArchitectCandidateId: EVENT_ARCHITECT_CANDIDATE_ID,
    },
    coordinateSpace: "real_m_v1" as const,
    coordinateWriteToken: randomUUID(),
  })));
  await db.insert(events).values({
    id: EVENT_ID,
    venueId: SNAPSHOT.venueId,
    createdBy: ACTOR_ID,
    name: "Elaine & James",
    eventType: "dinner",
    status: "confirmed",
    startsAt: new Date("2026-06-07T17:00:00.000Z"),
    endsAt: new Date("2026-06-08T00:30:00.000Z"),
    guestCount: SNAPSHOT.guestCount,
    clientName: "Elaine & James",
  });
  await db.insert(events).values({
    id: CROSS_TENANT_EVENT_ID,
    venueId: OTHER_VENUE_ID,
    createdBy: ACTOR_ID,
    name: "Foreign tenant secret event",
    eventType: "dinner",
    status: "confirmed",
    startsAt: new Date("2026-06-07T17:00:00.000Z"),
    endsAt: new Date("2026-06-08T00:30:00.000Z"),
    guestCount: SNAPSHOT.guestCount,
    clientName: "Foreign tenant secret client",
  });
  await db.insert(eventPhases).values({
    id: PHASE_ID,
    eventId: EVENT_ID,
    spaceId: SNAPSHOT.spaceId,
    templateKey: "dinner",
    name: "Dinner service",
    sortOrder: 2,
    startsAt: PHASE_START,
    durationMinutes: 105,
    guestCount: SNAPSHOT.guestCount,
  });
  await db.insert(eventPhases).values({
    id: OVERNIGHT_PHASE_ID,
    eventId: EVENT_ID,
    spaceId: SNAPSHOT.spaceId,
    templateKey: "dancing",
    name: "Late evening party",
    sortOrder: 3,
    startsAt: new Date("2026-06-08T22:30:00.000Z"),
    durationMinutes: 180,
    guestCount: SNAPSHOT.guestCount,
  });
  await db.insert(eventPhases).values({
    id: CROSS_TENANT_PHASE_ID,
    eventId: CROSS_TENANT_EVENT_ID,
    spaceId: CROSS_VENUE_SPACE_ID,
    templateKey: "dinner",
    name: "Foreign tenant secret phase",
    sortOrder: 1,
    startsAt: PHASE_START,
    durationMinutes: 105,
    guestCount: SNAPSHOT.guestCount,
  });
  await db.insert(canonicalLayoutSnapshots).values({
    id: CANONICAL_SNAPSHOT_ID,
    configurationId: SNAPSHOT.configurationId,
    venueId: SNAPSHOT.venueId,
    spaceId: SNAPSHOT.spaceId,
    schemaVersion: SNAPSHOT.schemaVersion,
    snapshotDigest: SNAPSHOT_DIGEST,
    payload: SNAPSHOT,
    createdBy: ACTOR_ID,
    createdAt: new Date(SNAPSHOT.snapshotCreatedAt),
  });
  await db.insert(layoutValidationRuns).values({
    id: VALIDATION_RUN_ID,
    snapshotId: CANONICAL_SNAPSHOT_ID,
    snapshotDigest: SNAPSHOT_DIGEST,
    validatorVersion: PROOF.validatorVersion,
    validatorDigest: PROOF.validatorDigest,
    contextDigest: PROOF.contextDigest,
    proofDigest: PROOF.proofDigest,
    payload: PROOF,
    createdAt: new Date(SNAPSHOT.snapshotCreatedAt),
  });
}

const ManualConfigurationEnvelope = z.object({ data: z.object({ id: z.string().uuid(), revision: z.number().int() }) });

async function createManualPlan(spaceId: string = SNAPSHOT.spaceId) {
  // Each scenario is a separate application rehearsal, not one >100 request burst.
  await requiredServer().close();
  server = await requiredServerBuilder()();
  const app = requiredServer();
  const created = await app.inject({ method: "POST", url: "/configurations", headers: authHeaders(), payload: {
    venueId: SNAPSHOT.venueId, spaceId,
    name: `DEMO ONLY manual evidence ${randomUUID()}`, layoutStyle: "custom", guestCount: 12,
  } });
  expect(created.statusCode, created.body).toBe(201);
  const configuration = ManualConfigurationEnvelope.parse(created.json()).data;
  const inserts = SNAPSHOT.objects.map((object) => {
    const asset = CANONICAL_ASSETS.find((candidate) => candidate.category === object.assetDefinition.category && ["box", "cylinder"].includes(candidate.collisionType));
    if (asset === undefined) throw new Error("Canonical catalogue lacks matching furniture");
    return {
      assetDefinitionId: asset.id,
      positionX: object.position.x, positionY: object.position.y, positionZ: object.position.z,
      rotationX: object.rotation.x, rotationY: object.rotation.y, rotationZ: object.rotation.z,
      scale: object.scale, sortOrder: object.sortOrder, metadata: object.metadata,
    };
  });
  const batch = await app.inject({ method: "POST", url: `/configurations/${configuration.id}/objects/batch`, headers: authHeaders(), payload: { expectedRevision: configuration.revision, objects: inserts } });
  expect(batch.statusCode, batch.body).toBe(200);
  const saved = z.object({ data: z.object({ objects: z.array(PlacedObjectSchema), revision: z.number().int() }) }).parse(batch.json()).data;
  expect(saved.objects).toHaveLength(inserts.length);
  const objects = saved.objects.map((object) => ({ ...object, positionX: Number(object.positionX), positionY: Number(object.positionY), positionZ: Number(object.positionZ), rotationX: Number(object.rotationX), rotationY: Number(object.rotationY), rotationZ: Number(object.rotationZ), scale: Number(object.scale) }));
  const phases: string[] = [];
  for (const name of ["Manual dinner", "Manual dancing"]) {
    const createdPhase = await app.inject({ method: "POST", url: `/events/${EVENT_ID}/phases`, headers: authHeaders(), payload: { name, spaceId, startsAt: "2026-09-07T15:00:00.000Z", durationMinutes: 45 } });
    expect(createdPhase.statusCode, createdPhase.body).toBe(201);
    phases.push(EventPhaseEnvelopeSchema.parse(createdPhase.json()).data.id);
  }
  const [phaseId, secondPhaseId] = phases;
  if (phaseId === undefined || secondPhaseId === undefined) throw new Error("Missing manual phases");
  return { configurationId: configuration.id, revision: saved.revision, objects, phaseId, secondPhaseId };
}

function freezeManual(plan: { readonly configurationId: string; readonly phaseId: string }, app = requiredServer()) {
  return app.inject({ method: "POST", url: `/events/${EVENT_ID}/phases/${plan.phaseId}/layout-snapshots`, headers: authHeaders(), payload: { configurationId: plan.configurationId } });
}

async function evidenceRows(configurationId: string) {
  return requiredDatabase().select().from(canonicalLayoutSnapshots)
    .where(eq(canonicalLayoutSnapshots.configurationId, configurationId));
}

/** A room of this venue of its own, drawn as the seeded room is, so a case can change it alone. */
async function createRoom(name = "Evidence room"): Promise<string> {
  const id = randomUUID();
  await requiredDatabase().insert(spaces).values({
    id, venueId: SNAPSHOT.venueId, name, slug: `evidence-${id}`,
    widthM: "21.00", lengthM: "10.50", heightM: "7.00", floorPlanOutline: ROOM_OUTLINE,
  });
  return id;
}

/** The room's first runtime package, ready inside the venue, with the visual it names. */
async function publishRuntimePackage(roomId: string): Promise<string> {
  const db = requiredDatabase();
  const venueSlug = SNAPSHOT.venueRuntime.venueSlug;
  const roomSlug = `evidence-${roomId}`;
  const [visual] = await db.insert(assetVersions).values({
    venueSlug, roomSlug, assetKind: "splat", sourceType: "manual", fileName: "room.spz", fileExt: ".spz",
    r2Key: `venues/${venueSlug}/${roomSlug}/room.spz`, runtimeStatus: "usable",
  }).returning({ id: assetVersions.id });
  if (visual === undefined) throw new Error("No visual asset written");
  const [runtime] = await db.insert(runtimePackages).values({
    venueSlug, roomSlug, revision: 1, identityKind: "content_sha256", contentDigest: sha256Hex(`runtime package for ${roomSlug}`),
    primaryVisualAssetVersionId: visual.id, runtimeStatus: "internal_ready",
    manifestJson: {
      schemaVersion: "venviewer.runtime-package.v1", venueSlug, roomSlug, packageType: "room-runtime",
      assets: { primaryVisualAssetVersionId: visual.id, semanticMeshAssetVersionId: null, collisionAssetVersionId: null, pointCloudAssetVersionId: null },
    },
  }).returning({ id: runtimePackages.id });
  if (runtime === undefined) throw new Error("No runtime package written");
  return runtime.id;
}

async function frozenPhaseRow(snapshotId: string) {
  const [row] = await requiredDatabase().select().from(phaseLayoutSnapshots).where(eq(phaseLayoutSnapshots.id, snapshotId));
  if (row === undefined) throw new Error("Missing frozen phase row");
  return { ...row, payload: CanonicalLayoutSnapshotV0Schema.parse(row.payload) };
}

async function validationRun(snapshotId: string) {
  const [row] = await requiredDatabase().select().from(layoutValidationRuns).where(eq(layoutValidationRuns.snapshotId, snapshotId));
  if (row === undefined) throw new Error("Missing validation run");
  return row;
}

const LAYOUT_PROOF_DOMAIN_PREFIX = "venviewer.layout-proof.v0\n";

/**
 * Leaves evidence for a saved layout as an earlier release of Venviewer would
 * have left it, for the same saved revision: its newest evidence with `change`
 * applied, a run under `context`, and that run named for `validatorDigest`
 * when given. A freeze then meets it as the layout's newest evidence.
 */
async function recordEarlierEvidence(configurationId: string, input: {
  readonly change?: (payload: CanonicalLayoutSnapshotV0) => CanonicalLayoutSnapshotV0;
  readonly context?: LayoutValidatorContext;
  readonly validatorDigest?: string;
}): Promise<string> {
  const newest = [...await evidenceRows(configurationId)]
    .sort((left, right) => right.createdAt.getTime() - left.createdAt.getTime())[0];
  if (newest === undefined) throw new Error("No evidence to stand before");
  const createdAt = new Date(newest.createdAt.getTime() + 1);
  const changed = input.change === undefined ? newest.payload : input.change(newest.payload);
  const payload: CanonicalLayoutSnapshotV0 = { ...changed, snapshotCreatedAt: createdAt.toISOString() };
  const snapshotDigest = canonicalLayoutSnapshotDigest(payload);
  const run = runLayoutValidator(payload, input.context ?? planningValidatorContext());
  const body = {
    schemaVersion: run.schemaVersion, validatorVersion: run.validatorVersion,
    validatorDigest: input.validatorDigest ?? run.validatorDigest, snapshotDigest: run.snapshotDigest,
    contextDigest: run.contextDigest, witnesses: run.witnesses, summary: run.summary,
  };
  const proofDigest = sha256Hex(`${LAYOUT_PROOF_DOMAIN_PREFIX}${stableCanonicalJson(CanonicalJsonValueSchema.parse(body))}`);
  const id = randomUUID();
  const db = requiredDatabase();
  await db.insert(canonicalLayoutSnapshots).values({
    id, configurationId, venueId: newest.venueId, spaceId: newest.spaceId, schemaVersion: payload.schemaVersion,
    snapshotDigest, sourceKind: "saved_configuration", payload, createdBy: ACTOR_ID, createdAt,
  });
  await db.insert(layoutValidationRuns).values({
    id: randomUUID(), snapshotId: id, snapshotDigest, validatorVersion: body.validatorVersion,
    validatorDigest: body.validatorDigest, contextDigest: body.contextDigest, proofDigest,
    payload: { ...body, proofDigest }, createdAt,
  });
  return id;
}

/** The second phase's freeze of a layout already frozen for its first phase. */
async function freezeSecondPhase(plan: { readonly configurationId: string; readonly secondPhaseId: string }) {
  const response = await freezeManual({ configurationId: plan.configurationId, phaseId: plan.secondPhaseId });
  expect(response.statusCode, response.body).toBe(201);
  return FreezeEnvelopeSchema.parse(response.json()).data;
}

describe.runIf(RUN_ENABLED)("phase layout PostgreSQL rehearsal", () => {
  const shellDatabaseUrl = process.env["DATABASE_URL"];

  beforeAll(async () => {
    process.env["NODE_ENV"] = "test";
    // The server reads DATABASE_URL when it is built; give it the test URL.
    process.env["DATABASE_URL"] = TEST_DATABASE_URL;
    // The suite migrates its own fresh database, as its siblings do; the
    // lineage case below then reads the ledger the real chain wrote.
    const migrationPool = new Pool({ connectionString: TEST_DATABASE_URL, max: 1 });
    try {
      await migrate(nodeDrizzle(migrationPool), { migrationsFolder: resolve(import.meta.dirname, "../../drizzle") });
    } finally {
      await migrationPool.end();
    }
    database = createDb(TEST_DATABASE_URL);
    await seedFixture(database);
    const { buildServer } = await import("../index.js");
    buildServerForReload = buildServer;
    server = await buildServer();
  }, 180_000);

  afterAll(async () => {
    if (server !== null) await server.close();
    if (shellDatabaseUrl === undefined) delete process.env["DATABASE_URL"];
    else process.env["DATABASE_URL"] = shellDatabaseUrl;
  });

  it("applies the exact 0059 → 0060 lineage step and the 0063 immutability trigger", async () => {
    const db = requiredDatabase();
    const ledger = await db.execute(sql<{ readonly hash: string; readonly createdAt: string }>`
      SELECT hash, created_at::text AS "createdAt"
      FROM drizzle.__drizzle_migrations
      ORDER BY created_at, id
    `);
    const migration0060Entries = ledger.rows.filter(
      (entry) => entry.createdAt === "1784383200000",
    );
    expect(migration0060Entries).toHaveLength(1);
    // Keep the complete contiguous lineage and inventory segment pinned without
    // assuming that no later migration can ever be appended to the journal.
    const expectedLineageTimestamps = [
      "1784376000000",
      "1784383200000",
      "1784469600000",
      "1784556000000",
      "1785672000000",
      "1788717600000",
      "1788717700000",
      "1788717800000",
    ];
    const lineageStart = ledger.rows.findIndex(
      (entry) => entry.createdAt === expectedLineageTimestamps[0],
    );
    expect(lineageStart).toBeGreaterThanOrEqual(0);
    expect(ledger.rows.slice(lineageStart, lineageStart + expectedLineageTimestamps.length)
      .map((entry) => entry.createdAt)).toEqual(expectedLineageTimestamps);

    const migrationBytes = await readFile(new URL(
      "../../drizzle/0060_phase_layout_snapshot_lineage.sql",
      import.meta.url,
    ));
    const migrationHash = createHash("sha256").update(migrationBytes).digest("hex");
    expect(migration0060Entries[0]?.hash).toBe(migrationHash);

    const catalog = await db.execute(sql<{
      readonly lineageColumns: number;
      readonly restrictiveForeignKeys: number;
      readonly checks: number;
      readonly indexes: number;
      readonly immutableTriggers: number;
      readonly eventArchitectRevisionSource: boolean;
    }>`
      SELECT
        (
          SELECT count(*)::int
          FROM information_schema.columns
          WHERE table_schema = 'public'
            AND table_name = 'phase_layout_snapshots'
            AND column_name IN (
              'canonical_snapshot_id', 'proof_digest', 'supersedes_snapshot_id', 'frozen_by'
            )
        ) AS "lineageColumns",
        (
          SELECT count(*)::int
          FROM pg_constraint
          WHERE conname IN (
            'phase_layout_snapshots_canonical_snapshot_fk',
            'phase_layout_snapshots_proof_digest_fk',
            'phase_layout_snapshots_supersedes_fk',
            'phase_layout_snapshots_frozen_by_fk'
          )
            AND contype = 'f'
            AND confdeltype = 'r'
        ) AS "restrictiveForeignKeys",
        (
          SELECT count(*)::int
          FROM pg_constraint
          WHERE conname IN (
            'phase_layout_snapshots_proof_digest_shape',
            'phase_layout_snapshots_no_self_supersession'
          )
            AND contype = 'c'
        ) AS checks,
        (
          SELECT count(*)::int
          FROM pg_indexes
          WHERE schemaname = 'public'
            AND tablename = 'phase_layout_snapshots'
            AND indexname IN (
              'phase_layout_snapshots_canonical_idx',
              'phase_layout_snapshots_supersedes_idx'
            )
        ) AS indexes,
        (
          SELECT count(*)::int
          FROM pg_trigger
          WHERE tgname = 'phase_layout_snapshots_frozen_immutable'
            AND tgrelid = 'phase_layout_snapshots'::regclass
            AND NOT tgisinternal
        ) AS "immutableTriggers"
        , EXISTS (
          SELECT 1
          FROM pg_constraint
          WHERE conname = 'configuration_layout_revisions_source_check'
            AND pg_get_constraintdef(oid) LIKE '%event_architect_candidate%'
            AND pg_get_constraintdef(oid) LIKE '%public_batch%'
            AND pg_get_constraintdef(oid) LIKE '%authenticated_batch%'
        ) AS "eventArchitectRevisionSource"
    `);
    expect(catalog.rows[0]).toEqual({
      lineageColumns: 4,
      restrictiveForeignKeys: 4,
      checks: 2,
      indexes: 2,
      immutableTriggers: 1,
      eventArchitectRevisionSource: true,
    });
  });

  it("enforces the staff/admin write boundary and loaded-row tenant scope", async () => {
    const app = requiredServer();
    const url = `/events/${EVENT_ID}/phases/${PHASE_ID}/layout-snapshots`;
    for (const role of ["planner", "hallkeeper"] as const) {
      const response = await app.inject({
        method: "POST",
        url,
        headers: authHeaders({ role }),
        payload: { configurationId: SNAPSHOT.configurationId },
      });
      expect(response.statusCode, response.body).toBe(403);
    }
    const crossTenant = await app.inject({
      method: "POST",
      url,
      headers: authHeaders({ venueId: "11111111-1111-4111-8111-111111111112" }),
      payload: { configurationId: SNAPSHOT.configurationId },
    });
    expect(crossTenant.statusCode, crossTenant.body).toBe(403);
  });

  it("makes missing and cross-tenant phase or configuration ids indistinguishable", async () => {
    const app = requiredServer();
    const freeze = (phaseId: string, configurationId: string) => app.inject({
      method: "POST",
      url: `/events/${EVENT_ID}/phases/${phaseId}/layout-snapshots`,
      headers: authHeaders(),
      payload: { configurationId },
    });

    const [missingPhase, crossTenantPhase] = await Promise.all([
      freeze(MISSING_PHASE_ID, SNAPSHOT.configurationId),
      freeze(CROSS_TENANT_PHASE_ID, SNAPSHOT.configurationId),
    ]);
    expect(missingPhase.statusCode, missingPhase.body).toBe(404);
    expect(crossTenantPhase.statusCode, crossTenantPhase.body).toBe(404);
    expect(missingPhase.json()).toEqual({ error: "Phase not found", code: "NOT_FOUND" });
    expect(crossTenantPhase.body).toBe(missingPhase.body);
    expect(crossTenantPhase.json()).toEqual(missingPhase.json());

    const [missingConfiguration, crossTenantConfiguration] = await Promise.all([
      freeze(PHASE_ID, MISSING_CONFIGURATION_ID),
      freeze(PHASE_ID, CROSS_TENANT_CONFIGURATION_ID),
    ]);
    expect(missingConfiguration.statusCode, missingConfiguration.body).toBe(404);
    expect(crossTenantConfiguration.statusCode, crossTenantConfiguration.body).toBe(404);
    expect(missingConfiguration.json()).toEqual({
      error: "Configuration not found",
      code: "NOT_FOUND",
    });
    expect(crossTenantConfiguration.body).toBe(missingConfiguration.body);
    expect(crossTenantConfiguration.json()).toEqual(missingConfiguration.json());

    for (const response of [crossTenantPhase, crossTenantConfiguration]) {
      expect(response.body).not.toContain(CROSS_TENANT_EVENT_ID);
      expect(response.body).not.toContain(CROSS_TENANT_PHASE_ID);
      expect(response.body).not.toContain(CROSS_TENANT_CONFIGURATION_ID);
      expect(response.body).not.toContain(OTHER_VENUE_ID);
      expect(response.body).not.toContain("Foreign tenant secret");
    }
  });

  it("serializes concurrent freezes and serves the resulting canonical keyframe", async () => {
    const app = requiredServer();
    const freezeUrl = `/events/${EVENT_ID}/phases/${PHASE_ID}/layout-snapshots`;
    const freezeRequest = () => app.inject({
      method: "POST",
      url: freezeUrl,
      headers: authHeaders(),
      payload: { configurationId: SNAPSHOT.configurationId },
    });

    const freezeResponses = await Promise.all([freezeRequest(), freezeRequest()]);
    expect(freezeResponses.map((response) => response.statusCode).sort()).toEqual([200, 201]);
    const freezeBodies = freezeResponses.map((response) => (
      FreezeEnvelopeSchema.parse(response.json()).data
    ));
    expect(freezeBodies.map((body) => body.outcome).sort()).toEqual([
      "already_current",
      "created",
    ]);
    expect(freezeBodies[0]?.snapshotId).toBe(freezeBodies[1]?.snapshotId);

    const platformAdminResponse = await app.inject({
      method: "POST",
      url: freezeUrl,
      headers: authHeaders({ role: "admin", venueId: null, platformRole: "admin" }),
      payload: { configurationId: SNAPSHOT.configurationId },
    });
    expect(platformAdminResponse.statusCode, platformAdminResponse.body).toBe(200);
    expect(FreezeEnvelopeSchema.parse(platformAdminResponse.json()).data.outcome)
      .toBe("already_current");

    const rows = await requiredDatabase().select({
      id: phaseLayoutSnapshots.id,
      canonicalSnapshotId: phaseLayoutSnapshots.canonicalSnapshotId,
      proofDigest: phaseLayoutSnapshots.proofDigest,
      supersedesSnapshotId: phaseLayoutSnapshots.supersedesSnapshotId,
      frozenBy: phaseLayoutSnapshots.frozenBy,
      snapshotHash: phaseLayoutSnapshots.snapshotHash,
      status: phaseLayoutSnapshots.status,
      objectCount: phaseLayoutSnapshots.objectCount,
      guestCount: phaseLayoutSnapshots.guestCount,
      coordinateSpace: phaseLayoutSnapshots.coordinateSpace,
    }).from(phaseLayoutSnapshots).where(eq(phaseLayoutSnapshots.eventPhaseId, PHASE_ID));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toEqual({
      id: freezeBodies[0]?.snapshotId,
      canonicalSnapshotId: CANONICAL_SNAPSHOT_ID,
      proofDigest: PROOF.proofDigest,
      supersedesSnapshotId: null,
      frozenBy: ACTOR_ID,
      snapshotHash: SNAPSHOT_DIGEST,
      status: "frozen",
      objectCount: SNAPSHOT.objects.length,
      guestCount: SNAPSHOT.guestCount,
      coordinateSpace: "real_m_v1",
    });

    const timelineQuery = new URLSearchParams({
      venueId: SNAPSHOT.venueId,
      spaceId: SNAPSHOT.spaceId,
      from: "2026-06-07T18:00:00.000Z",
      to: "2026-06-07T23:00:00.000Z",
    });
    const timelineResponse = await app.inject({
      method: "GET",
      url: `/calendar/layout-timeline?${timelineQuery.toString()}`,
      headers: authHeaders(),
    });
    expect(timelineResponse.statusCode).toBe(200);
    const timeline = TimelineEnvelopeSchema.parse(timelineResponse.json()).data;
    expect(timeline.timeZone).toBe("Europe/London");
    expect(timeline.range).toEqual({
      scope: "custom",
      anchorDate: null,
      from: "2026-06-07T18:00:00.000Z",
      to: "2026-06-07T23:00:00.000Z",
    });
    expect(timeline.frames).toHaveLength(1);
    const frame = timeline.frames[0];
    expect(frame?.kind).toBe("phase");
    expect(frame?.phaseId).toBe(PHASE_ID);
    expect(frame?.keyframe.state).toBe("available");
    if (frame?.keyframe.state !== "available") {
      throw new Error("Expected the frozen layout to resolve as an available keyframe.");
    }
    expect(frame.keyframe.snapshotId).toBe(freezeBodies[0]?.snapshotId);
    expect(frame.keyframe.snapshotStatus).toBe("frozen");
    expect(frame.keyframe.objectCount).toBe(SNAPSHOT.objects.length);
    expect(frame.keyframe.guestCount).toBe(SNAPSHOT.guestCount);
    expect(frame.keyframe.payload).toEqual(SNAPSHOT);
  });

  it("does not leak same-range phases, figures, or keyframes from other rooms or venues", async () => {
    const db = requiredDatabase();
    await db.insert(spaces).values({
      id: SIBLING_SPACE_ID,
      venueId: SNAPSHOT.venueId,
      name: "Sibling room",
      slug: "timeline-sibling-room",
      widthM: "10.00",
      lengthM: "10.00",
      heightM: "3.00",
      floorPlanOutline: SNAPSHOT.venueRuntime.floorPlanOutline,
    });
    await db.insert(eventPhases).values([
      {
        id: SIBLING_SPACE_PHASE_ID,
        eventId: EVENT_ID,
        spaceId: SIBLING_SPACE_ID,
        templateKey: null,
        name: SIBLING_SPACE_PHASE_NAME,
        sortOrder: 90,
        startsAt: PHASE_START,
        durationMinutes: 105,
        guestCount: SIBLING_SPACE_GUEST_COUNT,
      },
      {
        id: FOREIGN_VENUE_PHASE_ID,
        eventId: CROSS_TENANT_EVENT_ID,
        spaceId: CROSS_VENUE_SPACE_ID,
        templateKey: null,
        name: FOREIGN_VENUE_PHASE_NAME,
        sortOrder: 91,
        startsAt: PHASE_START,
        durationMinutes: 105,
        guestCount: FOREIGN_VENUE_GUEST_COUNT,
      },
    ]);
    await db.insert(phaseLayoutSnapshots).values([
      {
        id: SIBLING_SPACE_SNAPSHOT_ID,
        eventPhaseId: SIBLING_SPACE_PHASE_ID,
        status: "draft",
        objectCount: 91,
        guestCount: SIBLING_SPACE_GUEST_COUNT,
      },
      {
        id: FOREIGN_VENUE_SNAPSHOT_ID,
        eventPhaseId: FOREIGN_VENUE_PHASE_ID,
        status: "draft",
        objectCount: 92,
        guestCount: FOREIGN_VENUE_GUEST_COUNT,
      },
    ]);

    const response = await requiredServer().inject({
      method: "GET",
      url: `/calendar/layout-timeline?${new URLSearchParams({
        venueId: SNAPSHOT.venueId,
        spaceId: SNAPSHOT.spaceId,
        from: "2026-06-07T18:00:00.000Z",
        to: "2026-06-07T23:00:00.000Z",
      }).toString()}`,
      headers: authHeaders(),
    });
    expect(response.statusCode, response.body).toBe(200);
    const timeline = TimelineEnvelopeSchema.parse(response.json()).data;
    expect(timeline.frames.map((frame) => frame.phaseId)).toEqual([PHASE_ID]);

    const keyframeSnapshotIds = timeline.frames.flatMap((frame) => (
      "snapshotId" in frame.keyframe ? [frame.keyframe.snapshotId] : []
    ));
    for (const foreignPhase of [
      {
        phaseId: SIBLING_SPACE_PHASE_ID,
        phaseName: SIBLING_SPACE_PHASE_NAME,
        guestCount: SIBLING_SPACE_GUEST_COUNT,
        snapshotId: SIBLING_SPACE_SNAPSHOT_ID,
      },
      {
        phaseId: FOREIGN_VENUE_PHASE_ID,
        phaseName: FOREIGN_VENUE_PHASE_NAME,
        guestCount: FOREIGN_VENUE_GUEST_COUNT,
        snapshotId: FOREIGN_VENUE_SNAPSHOT_ID,
      },
    ] as const) {
      expect(timeline.frames.map((frame) => frame.phaseId)).not.toContain(foreignPhase.phaseId);
      expect(timeline.frames.map((frame) => frame.phaseName)).not.toContain(foreignPhase.phaseName);
      expect(timeline.frames.map((frame) => frame.figures.guests.value))
        .not.toContain(foreignPhase.guestCount);
      expect(keyframeSnapshotIds).not.toContain(foreignPhase.snapshotId);
      expect(response.body).not.toContain(foreignPhase.phaseId);
      expect(response.body).not.toContain(foreignPhase.phaseName);
      expect(response.body).not.toContain(foreignPhase.snapshotId);
    }
  });

  it("applies the room-planning read matrix without widening write authority", async () => {
    const url = `/calendar/layout-timeline?${new URLSearchParams({
      venueId: SNAPSHOT.venueId,
      spaceId: SNAPSHOT.spaceId,
      scope: "day",
      anchorDate: "2026-06-07",
    }).toString()}`;
    const unauthenticated = await requiredServer().inject({ method: "GET", url });
    expect(unauthenticated.statusCode, unauthenticated.body).toBe(401);

    // The venue floor reads the room's day. A planner reads its own event
    // through the scoped client schedule instead (04dbd8bb, 15 September), so
    // it never sees another client's phases in the same room.
    for (const role of ["manager", "staff", "hallkeeper", "admin"] as const) {
      const allowed = await requiredServer().inject({
        method: "GET",
        url,
        headers: authHeaders({ role }),
      });
      expect(allowed.statusCode, `${role}: ${allowed.body}`).toBe(200);
    }
    for (const venueId of [null, "11111111-1111-4111-8111-111111111112"] as const) {
      const platformAdmin = await requiredServer().inject({
        method: "GET",
        url,
        headers: authHeaders({ role: "admin", platformRole: "admin", venueId }),
      });
      expect(platformAdmin.statusCode, platformAdmin.body).toBe(200);
    }
    for (const denied of [
      { role: "client", venueId: SNAPSHOT.venueId },
      { role: "planner", venueId: SNAPSHOT.venueId },
      { role: "future_role", venueId: SNAPSHOT.venueId },
      { role: "planner", venueId: null },
      { role: "planner", venueId: "11111111-1111-4111-8111-111111111112" },
    ] as const) {
      const response = await requiredServer().inject({
        method: "GET",
        url,
        headers: authHeaders(denied),
      });
      expect(response.statusCode, response.body).toBe(403);
    }
  });

  it("serves truthful synchronized figures from frozen and matching planning evidence", async () => {
    const db = requiredDatabase();
    await db.insert(configurations).values({
      id: OTHER_CONFIGURATION_ID,
      spaceId: SNAPSHOT.spaceId,
      venueId: SNAPSHOT.venueId,
      userId: ACTOR_ID,
      name: "Revenue decoy layout",
      layoutStyle: SNAPSHOT.layoutStyle,
      guestCount: SNAPSHOT.guestCount,
      visibility: "private",
      slug: "timeline-revenue-decoy",
    });
    await db.insert(revenueScenarios).values([
      {
        id: MATCHING_REVENUE_SCENARIO_ID,
        venueId: SNAPSHOT.venueId,
        eventId: EVENT_ID,
        configurationId: SNAPSHOT.configurationId,
        name: "Dinner layout planning estimate",
        scenarioKind: "layout_based",
        status: "active",
        currency: "GBP",
        plannedGuestCount: SNAPSHOT.guestCount,
        estimatedRevenueMinor: 2_875_000,
        estimatedCostMinor: 0,
        estimatedMarginMinor: 2_875_000,
        comfortStatus: "not_checked",
        reviewGateCount: 1,
        createdBy: ACTOR_ID,
        updatedAt: new Date("2026-06-01T12:00:00.000Z"),
      },
      {
        id: "12121212-1212-4212-8212-121212121213",
        venueId: SNAPSHOT.venueId,
        eventId: EVENT_ID,
        configurationId: OTHER_CONFIGURATION_ID,
        name: "Wrong configuration estimate",
        scenarioKind: "layout_based",
        status: "active",
        currency: "GBP",
        plannedGuestCount: SNAPSHOT.guestCount,
        estimatedRevenueMinor: 88_000_000,
        estimatedCostMinor: 0,
        estimatedMarginMinor: 88_000_000,
        comfortStatus: "not_checked",
        createdBy: ACTOR_ID,
      },
      {
        id: "12121212-1212-4212-8212-121212121214",
        venueId: SNAPSHOT.venueId,
        eventId: EVENT_ID,
        configurationId: null,
        name: "Event-only high-value decoy",
        scenarioKind: "manual",
        status: "active",
        currency: "GBP",
        plannedGuestCount: SNAPSHOT.guestCount,
        estimatedRevenueMinor: 99_000_000,
        estimatedCostMinor: 0,
        estimatedMarginMinor: 99_000_000,
        comfortStatus: "not_checked",
        createdBy: ACTOR_ID,
      },
    ]);

    const response = await requiredServer().inject({
      method: "GET",
      url: `/calendar/layout-timeline?${new URLSearchParams({
        venueId: SNAPSHOT.venueId,
        spaceId: SNAPSHOT.spaceId,
        scope: "day",
        anchorDate: "2026-06-07",
      }).toString()}`,
      headers: authHeaders({ role: "manager" }),
    });
    expect(response.statusCode, response.body).toBe(200);
    const frame = TimelineEnvelopeSchema.parse(response.json()).data.frames
      .find((candidate) => candidate.phaseId === PHASE_ID);
    expect(frame?.figures).toEqual({
      guests: { value: SNAPSHOT.guestCount, source: "frozen_snapshot" },
      seatedCapacity: {
        state: "available",
        value: 1,
        source: "frozen_snapshot",
        basis: "chair_objects",
      },
      staffing: {
        state: "not_checked",
        value: null,
        source: "phase_staff_conflicts",
        staffConflictsStatus: "not_checked",
        staffConflictsLabel: "Staff conflicts not checked",
      },
      revenue: {
        state: "available",
        source: "planning_scenario",
        scenario: {
          id: MATCHING_REVENUE_SCENARIO_ID,
          name: "Dinner layout planning estimate",
          status: "active",
          scenarioKind: "layout_based",
          currency: "GBP",
          plannedGuestCount: SNAPSHOT.guestCount,
          estimatedRevenueMinor: 2_875_000,
          comfortStatus: "not_checked",
          reviewGateCount: 1,
          updatedAt: "2026-06-01T12:00:00.000Z",
        },
        disclosure: "Planning scenario estimate; not a quote or approval.",
      },
    });

    for (const actor of [
      { role: "staff" },
      { role: "admin" },
      { role: "admin", platformRole: "admin" as const, venueId: null },
    ]) {
      const authorized = await requiredServer().inject({
        method: "GET",
        url: `/calendar/layout-timeline?${new URLSearchParams({
          venueId: SNAPSHOT.venueId,
          spaceId: SNAPSHOT.spaceId,
          scope: "day",
          anchorDate: "2026-06-07",
        }).toString()}`,
        headers: authHeaders(actor),
      });
      expect(authorized.statusCode, authorized.body).toBe(200);
      const revenue = TimelineEnvelopeSchema.parse(authorized.json()).data.frames
        .find((candidate) => candidate.phaseId === PHASE_ID)?.figures.revenue;
      expect(revenue).toMatchObject({
        state: "available",
        scenario: { id: MATCHING_REVENUE_SCENARIO_ID },
      });
    }

    // A hallkeeper reads the room's day, but a revenue estimate is a price:
    // facts and photos only (decision 6b). That holds for the one who made
    // the event as staff, a manager or an admin, too: who made it grants
    // nothing.
    for (const id of ["44444444-4444-4444-8444-444444444446", ACTOR_ID]) {
      const hallkeeper = await requiredServer().inject({
        method: "GET",
        url: `/calendar/layout-timeline?${new URLSearchParams({
          venueId: SNAPSHOT.venueId,
          spaceId: SNAPSHOT.spaceId,
          scope: "day",
          anchorDate: "2026-06-07",
        }).toString()}`,
        headers: authHeaders({ id, role: "hallkeeper" }),
      });
      expect(hallkeeper.statusCode, hallkeeper.body).toBe(200);
      const restricted = TimelineEnvelopeSchema.parse(hallkeeper.json()).data.frames
        .find((candidate) => candidate.phaseId === PHASE_ID)?.figures.revenue;
      expect(restricted, id).toEqual({
        state: "restricted",
        reason: "insufficient_commercial_access",
      });
      expect(hallkeeper.body).not.toContain(MATCHING_REVENUE_SCENARIO_ID);
      expect(hallkeeper.body).not.toContain("Dinner layout planning estimate");
      expect(hallkeeper.body).not.toContain("2875000");
      expect(hallkeeper.body).not.toContain('"estimatedRevenueMinor"');
      expect(hallkeeper.body).not.toContain('"source":"planning_scenario"');
    }
  });

  it("marks seated capacity unavailable when frozen seat metadata is incomplete", async () => {
    const payload: CanonicalLayoutSnapshotV0 = {
      ...SNAPSHOT,
      configurationId: INCOMPLETE_CAPACITY_CONFIGURATION_ID,
      layoutName: "Incomplete seating evidence",
      objects: SNAPSHOT.objects.map((object) => ({
        ...object,
        assetDefinition: { ...object.assetDefinition, seatCount: null },
      })),
    };
    const digest = canonicalLayoutSnapshotDigest(payload);
    const proof = runLayoutValidator(payload, {
      policyBundleId: payload.policyBundle.policyBundleId,
      policyBundleDigest: payload.policyBundle.policyBundleDigest,
      policyBundleVersion: payload.policyBundle.policyBundleVersion,
      minPrimaryFurnitureClearanceM: 1,
      clearanceWarningMarginM: 0.2,
      pricing: null,
    });
    const frozenAt = new Date("2026-06-07T21:00:00.000Z");
    await requiredDatabase().insert(configurations).values({
      id: INCOMPLETE_CAPACITY_CONFIGURATION_ID,
      spaceId: SNAPSHOT.spaceId,
      venueId: SNAPSHOT.venueId,
      userId: ACTOR_ID,
      name: payload.layoutName,
      layoutStyle: payload.layoutStyle,
      guestCount: payload.guestCount,
      visibility: payload.visibility,
      slug: "timeline-incomplete-seating",
    });
    await requiredDatabase().insert(eventPhases).values({
      id: INCOMPLETE_CAPACITY_PHASE_ID,
      eventId: EVENT_ID,
      spaceId: SNAPSHOT.spaceId,
      templateKey: null,
      name: "Incomplete seating evidence",
      sortOrder: 4,
      startsAt: new Date("2026-06-07T21:00:00.000Z"),
      durationMinutes: 30,
      guestCount: payload.guestCount,
    });
    await requiredDatabase().insert(canonicalLayoutSnapshots).values({
      id: INCOMPLETE_CAPACITY_CANONICAL_ID,
      configurationId: payload.configurationId,
      venueId: payload.venueId,
      spaceId: payload.spaceId,
      schemaVersion: payload.schemaVersion,
      snapshotDigest: digest,
      payload,
      createdBy: ACTOR_ID,
      createdAt: frozenAt,
    });
    await requiredDatabase().insert(layoutValidationRuns).values({
      id: "cccccccc-cccc-4ccc-8ccc-cccccccccccd",
      snapshotId: INCOMPLETE_CAPACITY_CANONICAL_ID,
      snapshotDigest: digest,
      validatorVersion: proof.validatorVersion,
      validatorDigest: proof.validatorDigest,
      contextDigest: proof.contextDigest,
      proofDigest: proof.proofDigest,
      payload: proof,
      createdAt: frozenAt,
    });
    await requiredDatabase().insert(phaseLayoutSnapshots).values({
      id: INCOMPLETE_CAPACITY_SNAPSHOT_ID,
      eventPhaseId: INCOMPLETE_CAPACITY_PHASE_ID,
      configurationId: payload.configurationId,
      canonicalSnapshotId: INCOMPLETE_CAPACITY_CANONICAL_ID,
      proofDigest: proof.proofDigest,
      frozenBy: ACTOR_ID,
      snapshotHash: digest,
      status: "frozen",
      objectCount: payload.objects.length,
      guestCount: payload.guestCount,
      payload,
      coordinateSpace: "real_m_v1",
      createdAt: frozenAt,
      frozenAt,
    });

    const response = await requiredServer().inject({
      method: "GET",
      url: `/calendar/layout-timeline?${new URLSearchParams({
        venueId: SNAPSHOT.venueId,
        spaceId: SNAPSHOT.spaceId,
        scope: "day",
        anchorDate: "2026-06-07",
      }).toString()}`,
      headers: authHeaders(),
    });
    expect(response.statusCode, response.body).toBe(200);
    const frame = TimelineEnvelopeSchema.parse(response.json()).data.frames
      .find((candidate) => candidate.phaseId === INCOMPLETE_CAPACITY_PHASE_ID);
    expect(frame?.keyframe.state).toBe("available");
    expect(frame?.figures.seatedCapacity).toEqual({
      state: "unavailable",
      reason: "capacity_evidence_incomplete",
    });
  });

  it("creates an Event Architect layout and event through real APIs, freezes it, and reloads the same Day keyframe", async () => {
    const app = requiredServer();
    const architectResponse = await app.inject({
      method: "POST",
      url: "/event-architect/runs",
      headers: authHeaders(),
      payload: {
        venueId: SNAPSHOT.venueId,
        spaceId: SNAPSHOT.spaceId,
        idempotencyKey: "timeline-application-happy-path-v1",
        brief: {
          eventName: "Application timeline dinner",
          eventType: "dinner",
          guestCount: 20,
          layoutStyle: "dinner-rounds",
          budgetLimitMinor: null,
          preferredDate: "2026-07-14",
          startTime: "19:00",
          endTime: "22:00",
          serviceModel: "plated",
          accessibilityRequirements: [],
          planningPrompt: "Create a proof-carrying dinner layout for the timeline rehearsal.",
        },
      },
    });
    expect(architectResponse.statusCode, architectResponse.body).toBe(201);
    const architectRun = ArchitectRunEnvelopeSchema.parse(architectResponse.json()).data;
    const candidate = architectRun.run.candidates[0];
    if (candidate === undefined) throw new Error("Event Architect returned no candidate.");

    const selectionResponse = await app.inject({
      method: "POST",
      url: `/event-architect/candidates/${candidate.candidateId}/select`,
      headers: authHeaders(),
      payload: {
        idempotencyKey: "timeline-candidate-selection-v1",
        expectedRequestDigest: architectRun.run.requestDigest,
      },
    });
    expect(selectionResponse.statusCode, selectionResponse.body).toBe(200);
    const selection = ArchitectSelectionEnvelopeSchema.parse(selectionResponse.json()).data;

    const eventResponse = await app.inject({
      method: "POST",
      url: "/events",
      headers: authHeaders(),
      payload: {
        venueId: SNAPSHOT.venueId,
        name: "Application timeline dinner",
        eventType: "dinner",
        status: "confirmed",
        startsAt: "2026-07-14T18:00:00.000Z",
        endsAt: "2026-07-14T22:00:00.000Z",
        guestCount: candidate.snapshot.guestCount,
      },
    });
    expect(eventResponse.statusCode, eventResponse.body).toBe(201);
    const eventGraph = EventGraphEnvelopeSchema.parse(eventResponse.json()).data;
    const dinnerPhase = eventGraph.phases.find((phase) => phase.templateKey === "dinner");
    if (dinnerPhase === undefined) throw new Error("Created event has no dinner phase.");

    const createdPhaseResponse = await app.inject({
      method: "POST",
      url: `/events/${eventGraph.event.id}/phases`,
      headers: authHeaders(),
      payload: {
        name: "Layout check",
        spaceId: SNAPSHOT.spaceId,
        startsAt: "2026-07-14T17:30:00.000Z",
        durationMinutes: 30,
      },
    });
    expect(createdPhaseResponse.statusCode, createdPhaseResponse.body).toBe(201);
    const createdPhase = EventPhaseEnvelopeSchema.parse(createdPhaseResponse.json()).data;
    expect(createdPhase.spaceId).toBe(SNAPSHOT.spaceId);

    const unassignedPhaseResponse = await app.inject({
      method: "PATCH",
      url: `/event-phases/${createdPhase.id}`,
      headers: authHeaders(),
      payload: { spaceId: null },
    });
    expect(unassignedPhaseResponse.statusCode, unassignedPhaseResponse.body).toBe(200);
    expect(EventPhaseEnvelopeSchema.parse(unassignedPhaseResponse.json()).data.spaceId).toBeNull();
    const unassignedFreeze = await app.inject({
      method: "POST",
      url: `/events/${eventGraph.event.id}/phases/${createdPhase.id}/layout-snapshots`,
      headers: authHeaders(),
      payload: { configurationId: selection.configurationId },
    });
    expect(unassignedFreeze.statusCode, unassignedFreeze.body).toBe(409);
    expect(unassignedFreeze.json()).toMatchObject({ code: "PHASE_ROOM_UNSCOPED" });

    const spaceMismatch = {
      error: "Event phase room must be an active room at the event venue",
      code: "EVENT_PHASE_SPACE_MISMATCH",
    };
    const phaseCountBefore = await requiredDatabase().select({ id: eventPhases.id })
      .from(eventPhases).where(eq(eventPhases.eventId, eventGraph.event.id));
    for (const badSpaceId of [CROSS_VENUE_SPACE_ID, DELETED_SPACE_ID, MISSING_SPACE_ID]) {
      const badSpaceResponse = await app.inject({
        method: "PATCH",
        url: `/event-phases/${dinnerPhase.id}`,
        headers: authHeaders(),
        payload: { spaceId: badSpaceId },
      });
      expect(badSpaceResponse.statusCode, badSpaceResponse.body).toBe(422);
      expect(badSpaceResponse.json()).toEqual(spaceMismatch);

      const badCreateResponse = await app.inject({
        method: "POST",
        url: `/events/${eventGraph.event.id}/phases`,
        headers: authHeaders(),
        payload: { name: `Bad room ${badSpaceId}`, spaceId: badSpaceId },
      });
      expect(badCreateResponse.statusCode, badCreateResponse.body).toBe(422);
      expect(badCreateResponse.json()).toEqual(spaceMismatch);
    }
    const phaseCountAfter = await requiredDatabase().select({ id: eventPhases.id })
      .from(eventPhases).where(eq(eventPhases.eventId, eventGraph.event.id));
    expect(phaseCountAfter).toHaveLength(phaseCountBefore.length);
    const unchangedDinner = await requiredDatabase().select({ spaceId: eventPhases.spaceId })
      .from(eventPhases).where(eq(eventPhases.id, dinnerPhase.id));
    expect(unchangedDinner[0]?.spaceId).toBeNull();

    const phaseResponse = await app.inject({
      method: "PATCH",
      url: `/event-phases/${dinnerPhase.id}`,
      headers: authHeaders(),
      payload: {
        spaceId: SNAPSHOT.spaceId,
        startsAt: "2026-07-14T18:30:00.000Z",
        durationMinutes: 150,
        guestCount: candidate.snapshot.guestCount,
      },
    });
    expect(phaseResponse.statusCode, phaseResponse.body).toBe(200);
    expect(EventPhaseEnvelopeSchema.parse(phaseResponse.json()).data.spaceId)
      .toBe(SNAPSHOT.spaceId);

    const freezeResponse = await app.inject({
      method: "POST",
      url: `/events/${eventGraph.event.id}/phases/${dinnerPhase.id}/layout-snapshots`,
      headers: authHeaders(),
      payload: { configurationId: selection.configurationId },
    });
    expect(freezeResponse.statusCode, freezeResponse.body).toBe(201);
    const frozen = FreezeEnvelopeSchema.parse(freezeResponse.json()).data;

    const timelineQuery = new URLSearchParams({
      venueId: SNAPSHOT.venueId,
      spaceId: SNAPSHOT.spaceId,
      scope: "day",
      anchorDate: "2026-07-14",
    });
    const timelineUrl = `/calendar/layout-timeline?${timelineQuery.toString()}`;
    const firstTimelineResponse = await app.inject({
      method: "GET",
      url: timelineUrl,
      headers: authHeaders(),
    });
    expect(firstTimelineResponse.statusCode, firstTimelineResponse.body).toBe(200);
    const firstTimeline = TimelineEnvelopeSchema.parse(firstTimelineResponse.json()).data;
    const firstFrame = firstTimeline.frames.find((frame) => frame.phaseId === dinnerPhase.id);
    expect(firstFrame?.keyframe.state).toBe("available");
    if (firstFrame?.keyframe.state !== "available") {
      throw new Error("Expected the application-created frozen keyframe.");
    }
    expect(firstFrame.keyframe.snapshotId).toBe(frozen.snapshotId);
    expect(firstFrame.keyframe.canonicalSnapshotId).toBe(frozen.canonicalSnapshotId);
    expect(firstFrame.keyframe.proofDigest).toBe(frozen.proofDigest);
    expect(firstFrame.keyframe.payload).toEqual(candidate.snapshot);

    const reloaded = await requiredServerBuilder()();
    try {
      const reloadResponse = await reloaded.inject({
        method: "GET",
        url: timelineUrl,
        headers: authHeaders(),
      });
      expect(reloadResponse.statusCode, reloadResponse.body).toBe(200);
      const reloadTimeline = TimelineEnvelopeSchema.parse(reloadResponse.json()).data;
      const reloadFrame = reloadTimeline.frames.find((frame) => frame.phaseId === dinnerPhase.id);
      expect(reloadFrame?.keyframe.state).toBe("available");
      if (reloadFrame?.keyframe.state !== "available") {
        throw new Error("Expected the frozen keyframe after server reload.");
      }
      expect(reloadFrame.keyframe.snapshotId).toBe(frozen.snapshotId);
      expect(reloadFrame.keyframe.payload).toEqual(firstFrame.keyframe.payload);
    } finally {
      await reloaded.close();
    }

    applicationArtifact = {
      eventId: eventGraph.event.id,
      phaseId: dinnerPhase.id,
      configurationId: selection.configurationId,
      canonicalSnapshotId: frozen.canonicalSnapshotId,
      proofDigest: frozen.proofDigest,
      snapshotHash: frozen.snapshotHash,
      payload: candidate.snapshot,
    };
  });

  it("rejects independently valid canonical/proof rows and copied payloads that do not form one lineage", async () => {
    const artifact = applicationArtifact;
    if (artifact === null) throw new Error("Application-created lineage is unavailable.");
    const db = requiredDatabase();
    await db.insert(eventPhases).values([
      {
        id: PROOF_MISMATCH_PHASE_ID,
        eventId: EVENT_ID,
        spaceId: SNAPSHOT.spaceId,
        templateKey: null,
        name: "Proof mismatch",
        sortOrder: 4,
        startsAt: new Date("2026-06-10T18:00:00.000Z"),
        durationMinutes: 60,
        guestCount: SNAPSHOT.guestCount,
      },
      {
        id: CANONICAL_MISMATCH_PHASE_ID,
        eventId: EVENT_ID,
        spaceId: SNAPSHOT.spaceId,
        templateKey: null,
        name: "Canonical mismatch",
        sortOrder: 5,
        startsAt: new Date("2026-06-10T20:00:00.000Z"),
        durationMinutes: 60,
        guestCount: artifact.payload.guestCount,
      },
    ]);
    const firstAt = new Date("2026-06-10T12:00:00.000Z");
    const secondAt = new Date("2026-06-10T12:01:00.000Z");
    await db.insert(phaseLayoutSnapshots).values([
      {
        id: randomUUID(),
        eventPhaseId: PROOF_MISMATCH_PHASE_ID,
        configurationId: SNAPSHOT.configurationId,
        canonicalSnapshotId: CANONICAL_SNAPSHOT_ID,
        // Valid proof B, but canonical A: both independent 0060 FKs pass.
        proofDigest: artifact.proofDigest,
        frozenBy: ACTOR_ID,
        snapshotHash: SNAPSHOT_DIGEST,
        status: "frozen",
        objectCount: SNAPSHOT.objects.length,
        guestCount: SNAPSHOT.guestCount,
        payload: SNAPSHOT,
        coordinateSpace: "real_m_v1",
        createdAt: firstAt,
        frozenAt: firstAt,
      },
      {
        id: randomUUID(),
        eventPhaseId: CANONICAL_MISMATCH_PHASE_ID,
        configurationId: artifact.configurationId,
        // Copied payload/hash B, but referenced canonical/proof A.
        canonicalSnapshotId: CANONICAL_SNAPSHOT_ID,
        proofDigest: PROOF.proofDigest,
        frozenBy: ACTOR_ID,
        snapshotHash: artifact.snapshotHash,
        status: "frozen",
        objectCount: artifact.payload.objects.length,
        guestCount: artifact.payload.guestCount,
        payload: artifact.payload,
        coordinateSpace: "real_m_v1",
        createdAt: secondAt,
        frozenAt: secondAt,
      },
    ]);

    const query = new URLSearchParams({
      venueId: SNAPSHOT.venueId,
      spaceId: SNAPSHOT.spaceId,
      scope: "day",
      anchorDate: "2026-06-10",
    });
    const response = await requiredServer().inject({
      method: "GET",
      url: `/calendar/layout-timeline?${query.toString()}`,
      headers: authHeaders(),
    });
    expect(response.statusCode, response.body).toBe(200);
    const timeline = TimelineEnvelopeSchema.parse(response.json()).data;
    expect(timeline.frames.find((frame) => frame.phaseId === PROOF_MISMATCH_PHASE_ID)?.keyframe)
      .toMatchObject({ state: "invalid", reason: "proof_lineage_mismatch" });
    expect(timeline.frames.find((frame) => frame.phaseId === CANONICAL_MISMATCH_PHASE_ID)?.keyframe)
      .toMatchObject({ state: "invalid", reason: "canonical_lineage_mismatch" });
  });

  it("pins effective frozen precedence and never falls back from invalid newest frozen lineage", async () => {
    const artifact = applicationArtifact;
    if (artifact === null) throw new Error("Application-created proof is unavailable.");
    const db = requiredDatabase();
    await db.insert(eventPhases).values({
      id: PRECEDENCE_PHASE_ID,
      eventId: EVENT_ID,
      spaceId: SNAPSHOT.spaceId,
      templateKey: null,
      name: "Frozen precedence",
      sortOrder: 7,
      startsAt: new Date("2026-06-11T18:00:00.000Z"),
      durationMinutes: 60,
      guestCount: SNAPSHOT.guestCount,
    });
    const keyframe = async () => {
      const response = await requiredServer().inject({
        method: "GET",
        url: `/calendar/layout-timeline?${new URLSearchParams({
          venueId: SNAPSHOT.venueId,
          spaceId: SNAPSHOT.spaceId,
          scope: "day",
          anchorDate: "2026-06-11",
        }).toString()}`,
        headers: authHeaders(),
      });
      expect(response.statusCode, response.body).toBe(200);
      const frame = TimelineEnvelopeSchema.parse(response.json()).data.frames
        .find((candidate) => candidate.phaseId === PRECEDENCE_PHASE_ID);
      if (frame === undefined) throw new Error("Precedence frame is unavailable.");
      return frame.keyframe;
    };
    const t1At = new Date("2026-06-11T12:00:00.000Z");
    await db.insert(phaseLayoutSnapshots).values({
      id: PRECEDENCE_T1_ID,
      eventPhaseId: PRECEDENCE_PHASE_ID,
      configurationId: SNAPSHOT.configurationId,
      canonicalSnapshotId: CANONICAL_SNAPSHOT_ID,
      proofDigest: PROOF.proofDigest,
      frozenBy: ACTOR_ID,
      snapshotHash: SNAPSHOT_DIGEST,
      status: "frozen",
      objectCount: SNAPSHOT.objects.length,
      guestCount: SNAPSHOT.guestCount,
      payload: SNAPSHOT,
      coordinateSpace: "real_m_v1",
      createdAt: t1At,
      frozenAt: t1At,
    });
    await db.insert(phaseLayoutSnapshots).values({
      id: PRECEDENCE_MUTABLE_ID,
      eventPhaseId: PRECEDENCE_PHASE_ID,
      configurationId: SNAPSHOT.configurationId,
      snapshotHash: SNAPSHOT_DIGEST,
      status: "draft",
      objectCount: SNAPSHOT.objects.length,
      guestCount: SNAPSHOT.guestCount,
      payload: SNAPSHOT,
      coordinateSpace: "real_m_v1",
      createdAt: new Date("2026-06-11T13:00:00.000Z"),
    });
    for (const status of ["draft", "stale", "superseded"] as const) {
      if (status !== "draft") {
        await db.update(phaseLayoutSnapshots).set({ status }).where(
          eq(phaseLayoutSnapshots.id, PRECEDENCE_MUTABLE_ID),
        );
      }
      expect(await keyframe()).toMatchObject({
        state: "available",
        snapshotId: PRECEDENCE_T1_ID,
      });
    }

    const t2At = new Date("2026-06-11T14:00:00.000Z");
    await db.insert(phaseLayoutSnapshots).values({
      id: PRECEDENCE_T2_ID,
      eventPhaseId: PRECEDENCE_PHASE_ID,
      configurationId: SNAPSHOT.configurationId,
      canonicalSnapshotId: CANONICAL_SNAPSHOT_ID,
      proofDigest: PROOF.proofDigest,
      supersedesSnapshotId: PRECEDENCE_T1_ID,
      frozenBy: ACTOR_ID,
      snapshotHash: SNAPSHOT_DIGEST,
      status: "frozen",
      objectCount: SNAPSHOT.objects.length,
      guestCount: SNAPSHOT.guestCount,
      payload: SNAPSHOT,
      coordinateSpace: "real_m_v1",
      createdAt: t2At,
      frozenAt: t2At,
    });
    expect(await keyframe()).toMatchObject({
      state: "available",
      snapshotId: PRECEDENCE_T2_ID,
    });

    const t3At = new Date("2026-06-11T15:00:00.000Z");
    await db.insert(phaseLayoutSnapshots).values({
      id: PRECEDENCE_T3_ID,
      eventPhaseId: PRECEDENCE_PHASE_ID,
      configurationId: SNAPSHOT.configurationId,
      canonicalSnapshotId: CANONICAL_SNAPSHOT_ID,
      proofDigest: artifact.proofDigest,
      supersedesSnapshotId: PRECEDENCE_T2_ID,
      frozenBy: ACTOR_ID,
      snapshotHash: SNAPSHOT_DIGEST,
      status: "frozen",
      objectCount: SNAPSHOT.objects.length,
      guestCount: SNAPSHOT.guestCount,
      payload: SNAPSHOT,
      coordinateSpace: "real_m_v1",
      createdAt: t3At,
      frozenAt: t3At,
    });
    const invalid = await keyframe();
    expect(invalid).toMatchObject({
      state: "invalid",
      snapshotId: PRECEDENCE_T3_ID,
      reason: "proof_lineage_mismatch",
    });
    expect(invalid).not.toHaveProperty("payload");
  });

  it("resolves 04:00 operational day/week bounds across overnight phases and both DST edges", async () => {
    const app = requiredServer();
    const load = async (
      scope: "day" | "week",
      anchorDate: string,
      headers = authHeaders(),
    ) => {
      const query = new URLSearchParams({
        venueId: SNAPSHOT.venueId,
        spaceId: SNAPSHOT.spaceId,
        scope,
        anchorDate,
      });
      const response = await app.inject({
        method: "GET",
        url: `/calendar/layout-timeline?${query.toString()}`,
        headers,
      });
      expect(response.statusCode, response.body).toBe(200);
      return TimelineEnvelopeSchema.parse(response.json()).data;
    };

    const overnightOwner = await load("day", "2026-06-08", authHeaders({ role: "hallkeeper" }));
    expect(overnightOwner.range).toEqual({
      scope: "day",
      anchorDate: "2026-06-08",
      from: "2026-06-08T03:00:00.000Z",
      to: "2026-06-09T03:00:00.000Z",
    });
    expect(overnightOwner.frames.map((frame) => frame.phaseId)).toContain(OVERNIGHT_PHASE_ID);
    const followingDay = await load("day", "2026-06-09");
    expect(followingDay.frames.map((frame) => frame.phaseId)).not.toContain(OVERNIGHT_PHASE_ID);

    const spring = await load("day", "2026-03-28");
    expect(spring.range.from).toBe("2026-03-28T04:00:00.000Z");
    expect(spring.range.to).toBe("2026-03-29T03:00:00.000Z");
    expect(Date.parse(spring.range.to) - Date.parse(spring.range.from))
      .toBe(23 * 60 * 60 * 1_000);

    const autumn = await load("day", "2026-10-24");
    expect(autumn.range.from).toBe("2026-10-24T03:00:00.000Z");
    expect(autumn.range.to).toBe("2026-10-25T04:00:00.000Z");
    expect(Date.parse(autumn.range.to) - Date.parse(autumn.range.from))
      .toBe(25 * 60 * 60 * 1_000);

    const week = await load("week", "2026-10-22");
    expect(week.range).toEqual({
      scope: "week",
      anchorDate: "2026-10-22",
      from: "2026-10-18T23:00:00.000Z",
      to: "2026-10-26T00:00:00.000Z",
    });
    expect(Date.parse(week.range.to) - Date.parse(week.range.from))
      .toBe(169 * 60 * 60 * 1_000);

    const springWeek = await load("week", "2026-03-26");
    expect(springWeek.range).toEqual({
      scope: "week",
      anchorDate: "2026-03-26",
      from: "2026-03-23T00:00:00.000Z",
      to: "2026-03-29T23:00:00.000Z",
    });
    expect(Date.parse(springWeek.range.to) - Date.parse(springWeek.range.from))
      .toBe(167 * 60 * 60 * 1_000);
  });

  it("never exposes mutable or lineage-free snapshots to the room viewer", async () => {
    const db = requiredDatabase();
    const app = requiredServer();
    const loadOvernightKeyframe = async () => {
      const query = new URLSearchParams({
        venueId: SNAPSHOT.venueId,
        spaceId: SNAPSHOT.spaceId,
        scope: "day",
        anchorDate: "2026-06-08",
      });
      const response = await app.inject({
        method: "GET",
        url: `/calendar/layout-timeline?${query.toString()}`,
        headers: authHeaders(),
      });
      expect(response.statusCode, response.body).toBe(200);
      const timeline = TimelineEnvelopeSchema.parse(response.json()).data;
      const frame = timeline.frames.find((candidate) => candidate.phaseId === OVERNIGHT_PHASE_ID);
      if (frame === undefined) throw new Error("Expected the overnight phase frame.");
      return frame.keyframe;
    };

    await db.insert(phaseLayoutSnapshots).values({
      id: MUTABLE_SNAPSHOT_ID,
      eventPhaseId: OVERNIGHT_PHASE_ID,
      configurationId: SNAPSHOT.configurationId,
      snapshotHash: SNAPSHOT_DIGEST,
      status: "draft",
      objectCount: SNAPSHOT.objects.length,
      guestCount: SNAPSHOT.guestCount,
      payload: SNAPSHOT,
      coordinateSpace: "real_m_v1",
    });
    for (const status of ["draft", "stale", "superseded"] as const) {
      if (status !== "draft") {
        await db.update(phaseLayoutSnapshots).set({ status }).where(
          eq(phaseLayoutSnapshots.id, MUTABLE_SNAPSHOT_ID),
        );
      }
      expect(await loadOvernightKeyframe()).toMatchObject({
        state: "invalid",
        snapshotStatus: status,
        reason: "snapshot_not_frozen",
      });
    }
    await db.delete(phaseLayoutSnapshots).where(eq(
      phaseLayoutSnapshots.id,
      MUTABLE_SNAPSHOT_ID,
    ));

    const frozenAt = new Date("2026-06-08T18:00:00.000Z");
    await db.insert(phaseLayoutSnapshots).values({
      id: MISSING_LINEAGE_SNAPSHOT_ID,
      eventPhaseId: OVERNIGHT_PHASE_ID,
      configurationId: SNAPSHOT.configurationId,
      snapshotHash: SNAPSHOT_DIGEST,
      status: "frozen",
      objectCount: SNAPSHOT.objects.length,
      guestCount: SNAPSHOT.guestCount,
      payload: SNAPSHOT,
      coordinateSpace: "real_m_v1",
      createdAt: frozenAt,
      frozenAt,
    });
    expect(await loadOvernightKeyframe()).toMatchObject({
      state: "invalid",
      snapshotStatus: "frozen",
      reason: "frozen_lineage_missing",
    });
  });

  it("does not treat a persisted guest-count mismatch as already current", async () => {
    const db = requiredDatabase();
    const [current] = await db.select({
      id: phaseLayoutSnapshots.id,
      frozenAt: phaseLayoutSnapshots.frozenAt,
    }).from(phaseLayoutSnapshots)
      .where(eq(phaseLayoutSnapshots.eventPhaseId, PHASE_ID))
      .orderBy(sql`${phaseLayoutSnapshots.frozenAt} desc`)
      .limit(1);
    if (current === undefined || current.frozenAt === null) {
      throw new Error("Expected the initial frozen phase snapshot.");
    }
    const malformedAt = new Date(current.frozenAt.getTime() + 1_000);
    await db.insert(phaseLayoutSnapshots).values({
      id: MALFORMED_FROZEN_ID,
      eventPhaseId: PHASE_ID,
      configurationId: SNAPSHOT.configurationId,
      canonicalSnapshotId: CANONICAL_SNAPSHOT_ID,
      proofDigest: PROOF.proofDigest,
      supersedesSnapshotId: current.id,
      frozenBy: ACTOR_ID,
      snapshotHash: SNAPSHOT_DIGEST,
      status: "frozen",
      objectCount: SNAPSHOT.objects.length,
      guestCount: SNAPSHOT.guestCount + 1,
      payload: SNAPSHOT,
      coordinateSpace: "real_m_v1",
      createdAt: malformedAt,
      frozenAt: malformedAt,
    });

    const response = await requiredServer().inject({
      method: "POST",
      url: `/events/${EVENT_ID}/phases/${PHASE_ID}/layout-snapshots`,
      headers: authHeaders(),
      payload: { configurationId: SNAPSHOT.configurationId },
    });
    expect(response.statusCode, response.body).toBe(201);
    const corrected = FreezeEnvelopeSchema.parse(response.json()).data;
    expect(corrected.outcome).toBe("created");
    expect(corrected.guestCount).toBe(SNAPSHOT.guestCount);
    expect(corrected.supersedesSnapshotId).toBe(MALFORMED_FROZEN_ID);
  });

  it("makes frozen rows immutable while allowing append/supersession and draft cleanup", async () => {
    const db = requiredDatabase();
    await expectDatabaseViolation(
      () => db.update(phaseLayoutSnapshots).set({ guestCount: 1 }).where(
        eq(phaseLayoutSnapshots.id, MALFORMED_FROZEN_ID),
      ),
      "55000",
      "phase_layout_snapshots_frozen_immutable",
    );
    await expectDatabaseViolation(
      () => db.delete(phaseLayoutSnapshots).where(
        eq(phaseLayoutSnapshots.id, MALFORMED_FROZEN_ID),
      ),
      "55000",
      "phase_layout_snapshots_frozen_immutable",
    );
    await expectDatabaseViolation(
      () => db.delete(eventPhases).where(eq(eventPhases.id, PHASE_ID)),
      "55000",
      "phase_layout_snapshots_frozen_immutable",
    );

    const draftId = randomUUID();
    await db.insert(phaseLayoutSnapshots).values({
      id: draftId,
      eventPhaseId: OVERNIGHT_PHASE_ID,
      status: "draft",
      objectCount: 0,
      coordinateSpace: "real_m_v1",
    });
    await expectDatabaseViolation(
      () => db.update(phaseLayoutSnapshots).set({ status: "frozen" }).where(
        eq(phaseLayoutSnapshots.id, draftId),
      ),
      "55000",
      "phase_layout_snapshots_frozen_immutable",
    );
    await expect(db.update(phaseLayoutSnapshots).set({ objectCount: 1 }).where(
      eq(phaseLayoutSnapshots.id, draftId),
    )).resolves.toBeDefined();
    await expect(db.delete(phaseLayoutSnapshots).where(
      eq(phaseLayoutSnapshots.id, draftId),
    )).resolves.toBeDefined();
    const [remainingDraft] = await db.select({ id: phaseLayoutSnapshots.id })
      .from(phaseLayoutSnapshots)
      .where(eq(phaseLayoutSnapshots.id, draftId));
    expect(remainingDraft).toBeUndefined();

    const [predecessor] = await db.select({
      id: phaseLayoutSnapshots.id,
      frozenAt: phaseLayoutSnapshots.frozenAt,
    }).from(phaseLayoutSnapshots)
      .where(eq(phaseLayoutSnapshots.eventPhaseId, PHASE_ID))
      .orderBy(sql`${phaseLayoutSnapshots.frozenAt} desc`)
      .limit(1);
    if (predecessor === undefined || predecessor.frozenAt === null) {
      throw new Error("Expected a frozen predecessor for lineage testing.");
    }
    const crossPhaseAt = new Date(predecessor.frozenAt.getTime() + 10_000);
    await expectDatabaseViolation(
      () => db.insert(phaseLayoutSnapshots).values({
        id: randomUUID(),
        eventPhaseId: OVERNIGHT_PHASE_ID,
        supersedesSnapshotId: predecessor.id,
        status: "frozen",
        objectCount: 0,
        coordinateSpace: "real_m_v1",
        createdAt: crossPhaseAt,
        frozenAt: crossPhaseAt,
      }),
      "23514",
      "phase_layout_snapshots_supersedes_lineage",
    );
  });

  it("enforces restrictive lineage references at runtime", async () => {
    const db = requiredDatabase();
    await db.insert(users).values({
      id: RESTRICT_ACTOR_ID,
      email: "timeline-restrict-actor@integration.test",
      name: "Timeline Restrict Actor",
      role: "staff",
      platformRole: "none",
      venueId: SNAPSHOT.venueId,
    });
    const restrictAt = new Date("2026-06-12T12:00:00.000Z");
    await db.insert(phaseLayoutSnapshots).values({
      id: RESTRICT_SNAPSHOT_ID,
      eventPhaseId: OVERNIGHT_PHASE_ID,
      frozenBy: RESTRICT_ACTOR_ID,
      status: "frozen",
      objectCount: 0,
      coordinateSpace: "real_m_v1",
      createdAt: restrictAt,
      frozenAt: restrictAt,
    });
    await expectForeignKeyViolation(
      () => db.delete(users).where(eq(users.id, RESTRICT_ACTOR_ID)),
      "phase_layout_snapshots_frozen_by_fk",
    );
    await expectForeignKeyViolation(
      () => db.delete(canonicalLayoutSnapshots).where(eq(
        canonicalLayoutSnapshots.id,
        CANONICAL_SNAPSHOT_ID,
      )),
      "phase_layout_snapshots_canonical_snapshot_fk",
    );
    await expectForeignKeyViolation(
      () => db.delete(layoutValidationRuns).where(eq(
        layoutValidationRuns.id,
        VALIDATION_RUN_ID,
      )),
      "phase_layout_snapshots_proof_digest_fk",
    );
  });

  it("linearizes the real batch-edit path ahead of freeze and returns a retryable 409", async () => {
    const app = requiredServer();
    // A second server instance gives the freeze request an independent Neon
    // pool, matching horizontally scaled production and preventing a blocked
    // batch writer from monopolising one test server's driver connection.
    const freezeApp = await requiredServerBuilder()();
    const db = requiredDatabase();
    const [configuration] = await db.select({ revision: configurations.revision })
      .from(configurations)
      .where(eq(configurations.id, SNAPSHOT.configurationId));
    if (configuration === undefined) throw new Error("Expected the seeded configuration.");
    const beforeRows = await db.select({ id: phaseLayoutSnapshots.id })
      .from(phaseLayoutSnapshots)
      .where(eq(phaseLayoutSnapshots.eventPhaseId, PHASE_ID));

    const batchPayload = {
      expectedRevision: configuration.revision,
      objects: SNAPSHOT.objects.map((object, index) => ({
        id: object.objectId,
        assetDefinitionId: object.assetDefinition.assetDefinitionId,
        positionX: object.position.x + (index === 0 ? 0.001 : 0),
        positionY: object.position.y,
        positionZ: object.position.z,
        rotationX: object.rotation.x,
        rotationY: object.rotation.y,
        rotationZ: object.rotation.z,
        scale: object.scale,
        sortOrder: object.sortOrder,
        metadata: {
          ...(object.metadata ?? {}),
          groupId: object.groupId,
          eventArchitectCandidateId: EVENT_ARCHITECT_CANDIDATE_ID,
        },
      })),
    };

    const locker = new Client({ connectionString: TEST_DATABASE_URL });
    const observer = new Client({ connectionString: TEST_DATABASE_URL });
    await Promise.all([locker.connect(), observer.connect()]);
    const lockerPidResult = await locker.query<{ readonly pid: number }>(
      "SELECT pg_backend_pid()::int AS pid",
    );
    const lockerPid = lockerPidResult.rows[0]?.pid;
    if (lockerPid === undefined) throw new Error("Native locker returned no backend PID.");
    let released = false;
    try {
      await locker.query("BEGIN");
      await locker.query(
        "SELECT id FROM configurations WHERE id = $1 FOR UPDATE",
        [SNAPSHOT.configurationId],
      );

      // Queue the actual optimistic batch writer first, then freeze. Resolve
      // the Fastify thenables immediately so both requests are dispatched
      // before lock polling rather than remaining lazy until awaited.
      let editSettled = false;
      const editPromise = app.inject({
        method: "POST",
        url: `/configurations/${SNAPSHOT.configurationId}/objects/batch`,
        headers: authHeaders(),
        payload: batchPayload,
      }).then((response) => response).finally(() => { editSettled = true; });
      await waitForConfigurationLockWaiters(observer, lockerPid, "edit");
      expect(editSettled).toBe(false);
      let freezeSettled = false;
      const freezePromise = freezeApp.inject({
        method: "POST",
        url: `/events/${EVENT_ID}/phases/${PHASE_ID}/layout-snapshots`,
        headers: authHeaders(),
        payload: { configurationId: SNAPSHOT.configurationId },
      }).then((response) => response).finally(() => { freezeSettled = true; });
      const freezeBeforeLock = await Promise.race([
        waitForConfigurationLockWaiters(observer, lockerPid, "edit_and_freeze")
          .then(() => null),
        freezePromise.then((response) => response),
      ]);
      if (freezeBeforeLock !== null) {
        throw new Error(
          `Freeze settled before waiting on the configuration lock: ${String(freezeBeforeLock.statusCode)} ${freezeBeforeLock.body}`,
        );
      }
      expect(freezeSettled).toBe(false);
      await locker.query("COMMIT");
      released = true;

      const [editResponse, freezeResponse] = await Promise.all([editPromise, freezePromise]);
      expect(editResponse.statusCode, editResponse.body).toBe(200);
      expect(freezeResponse.statusCode, freezeResponse.body).toBe(409);
      expect(freezeResponse.json()).toEqual({
        error: "The saved plan changed while its phase snapshot was being frozen. Try again.",
        code: "CONFIGURATION_CHANGED_DURING_FREEZE",
      });
    } finally {
      if (!released) await locker.query("ROLLBACK");
      await Promise.all([locker.end(), observer.end()]);
      await freezeApp.close();
    }

    const afterRows = await db.select({ id: phaseLayoutSnapshots.id })
      .from(phaseLayoutSnapshots)
      .where(eq(phaseLayoutSnapshots.eventPhaseId, PHASE_ID));
    expect(afterRows).toHaveLength(beforeRows.length);
  });

  it("freezes a real manually saved and approved plan with genuine failing/unknown witnesses", async () => {
    const plan = await createManualPlan();
    for (const action of ["submit", "start-review"]) {
      const response = await requiredServer().inject({ method: "POST", url: `/configurations/${plan.configurationId}/review/${action}`, headers: authHeaders(), payload: {} });
      expect(response.statusCode, response.body).toBe(200);
    }
    const submitted = await freezeManual(plan);
    expect(submitted.statusCode, submitted.body).toBe(201);
    const submittedRows = await evidenceRows(plan.configurationId);
    expect(submittedRows[0]?.payload.sourceState).toBe("submitted_configuration");
    const approved = await requiredServer().inject({ method: "POST", url: `/configurations/${plan.configurationId}/review/approve`, headers: authHeaders(), payload: {} });
    expect(approved.statusCode, approved.body).toBe(200);
    const response = await freezeManual(plan);
    expect(response.statusCode, response.body).toBe(201);
    const frozen = FreezeEnvelopeSchema.parse(response.json()).data;
    const rows = await evidenceRows(plan.configurationId);
    expect(rows).toHaveLength(2);
    const row = rows.find((entry) => entry.id === frozen.canonicalSnapshotId);
    expect(row?.payload.createdFromConfigurationUpdatedAt).toBe(submittedRows[0]?.payload.createdFromConfigurationUpdatedAt);
    expect(rows.find((entry) => entry.id === submittedRows[0]?.id)).toEqual(submittedRows[0]);
    if (row === undefined) throw new Error("Missing produced evidence");
    expect(row.id).toBe(frozen.canonicalSnapshotId);
    expect(row.sourceKind).toBe("saved_configuration");
    expect(row.payload.sourceState).toBe("approved_configuration");
    expect(row.payload.generatorProvenance.generatorType).toBe("human");
    expect(row.payload.venueRuntime.floorPlanOutline).toEqual(SNAPSHOT.venueRuntime.floorPlanOutline);
    expect(row.payload.venueRuntime.runtimePackageId).toBeNull();
    expect(row.payload.objects.map((object) => object.objectId).sort()).toEqual(plan.objects.map((object) => object.id).sort());
    const proofs = await requiredDatabase().select().from(layoutValidationRuns).where(eq(layoutValidationRuns.snapshotId, row.id));
    expect(proofs).toHaveLength(1);
    expect(proofs[0]?.payload).toEqual(runLayoutValidator(row.payload, {
      policyBundleId: row.payload.policyBundle.policyBundleId,
      policyBundleDigest: row.payload.policyBundle.policyBundleDigest,
      policyBundleVersion: row.payload.policyBundle.policyBundleVersion,
      minPrimaryFurnitureClearanceM: 1.2, clearanceWarningMarginM: 0.2, pricing: null,
    }));
    expect(proofs[0]?.payload.summary.fail).toBeGreaterThan(0);
    expect(proofs[0]?.payload.summary.notChecked).toBeGreaterThan(0);
    expect(proofs[0]?.payload.witnesses.some((witness) => witness.status === "not_checked" && witness.reviewGate !== null)).toBe(true);
  });

  it("serializes different phases sharing one manual plan and remains idempotent across server instances", async () => {
    const plan = await createManualPlan();
    const otherApp = await requiredServerBuilder()();
    try {
      const responses = await Promise.all([freezeManual(plan), freezeManual({ ...plan, phaseId: plan.secondPhaseId }, otherApp)]);
      for (const response of responses) expect(response.statusCode, response.body).toBe(201);
      const [first, second] = responses.map((response) => FreezeEnvelopeSchema.parse(response.json()).data);
      expect(first?.canonicalSnapshotId).toBe(second?.canonicalSnapshotId);
      expect(first?.proofDigest).toBe(second?.proofDigest);
      expect(await evidenceRows(plan.configurationId)).toHaveLength(1);
      const repeats = await Promise.all([freezeManual(plan), freezeManual(plan, otherApp)]);
      for (const repeat of repeats) {
        expect(repeat.statusCode, repeat.body).toBe(200);
        expect(FreezeEnvelopeSchema.parse(repeat.json()).data.snapshotId).toBe(first?.snapshotId);
      }
    } finally { await otherApp.close(); }
  });

  it("appends changed saved geometry and retains old phase canonical/proof lineage", async () => {
    const plan = await createManualPlan();
    const initial = await freezeManual(plan);
    expect(initial.statusCode, initial.body).toBe(201);
    const old = FreezeEnvelopeSchema.parse(initial.json()).data;
    const before = await evidenceRows(plan.configurationId);
    const changedObjects = plan.objects.map((object, index) => ({ ...object, positionX: object.positionX + (index === 0 ? 0.25 : 0) }));
    const save = await requiredServer().inject({ method: "POST", url: `/configurations/${plan.configurationId}/objects/batch`, headers: authHeaders(), payload: { expectedRevision: plan.revision, objects: changedObjects } });
    expect(save.statusCode, save.body).toBe(200);
    const second = await freezeManual({ ...plan, phaseId: plan.secondPhaseId });
    expect(second.statusCode, second.body).toBe(201);
    const current = FreezeEnvelopeSchema.parse(second.json()).data;
    expect(current.canonicalSnapshotId).not.toBe(old.canonicalSnapshotId);
    expect(current.proofDigest).not.toBe(old.proofDigest);
    const after = await evidenceRows(plan.configurationId);
    expect(after).toHaveLength(2);
    expect(after.find((row) => row.id === old.canonicalSnapshotId)).toEqual(before[0]);
    const originalPhase = await requiredDatabase().select().from(phaseLayoutSnapshots).where(eq(phaseLayoutSnapshots.id, old.snapshotId));
    expect(originalPhase[0]?.canonicalSnapshotId).toBe(old.canonicalSnapshotId);
    expect(originalPhase[0]?.proofDigest).toBe(old.proofDigest);
    const timeline = await requiredServer().inject({ method: "GET", url: `/calendar/layout-timeline?venueId=${SNAPSHOT.venueId}&spaceId=${SNAPSHOT.spaceId}&scope=day&anchorDate=2026-09-07`, headers: authHeaders() });
    expect(timeline.statusCode, timeline.body).toBe(200);
    const frames = TimelineEnvelopeSchema.parse(timeline.json()).data.frames;
    expect(frames.find((frame) => frame.phaseId === plan.secondPhaseId)?.keyframe).toMatchObject({ state: "available", canonicalSnapshotId: current.canonicalSnapshotId });
    expect(frames.find((frame) => frame.phaseId === plan.phaseId)?.keyframe).toMatchObject({ state: "available", canonicalSnapshotId: old.canonicalSnapshotId, proofDigest: old.proofDigest, payload: before[0]?.payload });
    const appended = await freezeManual(plan);
    expect(appended.statusCode, appended.body).toBe(201);
    expect(FreezeEnvelopeSchema.parse(appended.json()).data).toMatchObject({ canonicalSnapshotId: current.canonicalSnapshotId, supersedesSnapshotId: old.snapshotId });
    expect(await evidenceRows(plan.configurationId)).toHaveLength(2);
  });

  it("rejects same-timestamp object corruption without appending replacement evidence", async () => {
    const plan = await createManualPlan();
    const initial = await freezeManual(plan);
    expect(initial.statusCode, initial.body).toBe(201);
    const before = await evidenceRows(plan.configurationId);
    const object = plan.objects[0];
    if (object === undefined) throw new Error("Missing stored object");
    await requiredDatabase().update(placedObjects).set({ positionX: fixed(object.positionX + 0.1, 3), coordinateWriteToken: randomUUID() }).where(eq(placedObjects.id, object.id));
    const response = await freezeManual(plan);
    expect(response.statusCode, response.body).toBe(409);
    expect(response.json()).toMatchObject({ code: "CONFIGURATION_OBJECT_CONTENT_MISMATCH" });
    expect(await evidenceRows(plan.configurationId)).toEqual(before);
  });

  it("rolls back produced canonical and validation rows when the final phase append fails", async () => {
    const plan = await createManualPlan();
    const db = requiredDatabase();
    await db.execute(sql.raw(`CREATE FUNCTION manual_evidence_reject_test() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.event_phase_id = '${plan.phaseId}'::uuid THEN RAISE EXCEPTION 'deliberate phase append failure'; END IF; RETURN NEW; END $$`));
    await db.execute(sql.raw("CREATE TRIGGER manual_evidence_reject_test BEFORE INSERT ON phase_layout_snapshots FOR EACH ROW EXECUTE FUNCTION manual_evidence_reject_test()"));
    try {
      const response = await freezeManual(plan);
      expect(response.statusCode, response.body).toBe(500);
      expect(await evidenceRows(plan.configurationId)).toHaveLength(0);
      const orphanProofs = await db.execute(sql`SELECT count(*)::int AS count FROM layout_validation_runs p LEFT JOIN canonical_layout_snapshots c ON c.id=p.snapshot_id WHERE c.id IS NULL`);
      expect(orphanProofs.rows[0]).toEqual({ count: 0 });
      const phases = await db.select().from(phaseLayoutSnapshots).where(eq(phaseLayoutSnapshots.eventPhaseId, plan.phaseId));
      expect(phases).toHaveLength(0);
    } finally {
      await db.execute(sql.raw("DROP TRIGGER manual_evidence_reject_test ON phase_layout_snapshots"));
      await db.execute(sql.raw("DROP FUNCTION manual_evidence_reject_test()"));
    }
    const retry = await freezeManual(plan);
    expect(retry.statusCode, retry.body).toBe(201);
  });

  it("rejects invalid room sources and cross-tenant/room/manual room-flip freezes without producing evidence", async () => {
    const plan = await createManualPlan();
    const invalid = [
      { phaseId: CROSS_TENANT_PHASE_ID, eventId: CROSS_TENANT_EVENT_ID, status: 403, code: "FORBIDDEN" },
      { phaseId: SIBLING_SPACE_PHASE_ID, eventId: EVENT_ID, status: 409, code: "CONFIGURATION_SPACE_MISMATCH" },
    ];
    for (const entry of invalid) {
      const response = await requiredServer().inject({ method: "POST", url: `/events/${entry.eventId}/phases/${entry.phaseId}/layout-snapshots`, headers: authHeaders(), payload: { configurationId: plan.configurationId } });
      expect(response.statusCode, response.body).toBe(entry.status);
      expect(response.json()).toMatchObject({ code: entry.code });
    }
    await requiredDatabase().update(eventPhases).set({ templateKey: "room-flip" }).where(eq(eventPhases.id, plan.phaseId));
    const flip = await freezeManual(plan);
    expect(flip.statusCode, flip.body).toBe(409);
    expect(flip.json()).toMatchObject({ code: "ROOM_FLIP_NOT_LAYOUT_PHASE" });
    await requiredDatabase().update(eventPhases).set({ templateKey: null }).where(eq(eventPhases.id, plan.phaseId));
    await requiredDatabase().update(spaces).set({ floorPlanOutline: [] }).where(eq(spaces.id, SNAPSHOT.spaceId));
    try {
      const response = await freezeManual(plan);
      expect(response.statusCode, response.body).toBe(409);
      expect(response.json()).toMatchObject({ code: "CONFIGURATION_PLANNING_SOURCE_INVALID" });
      expect(await evidenceRows(plan.configurationId)).toHaveLength(0);
    } finally { await requiredDatabase().update(spaces).set({ floorPlanOutline: SNAPSHOT.venueRuntime.floorPlanOutline }).where(eq(spaces.id, SNAPSHOT.spaceId)); }
  });

  it("does not repair corrupt prior proof when a newer saved revision needs evidence", async () => {
    const plan = await createManualPlan();
    const first = await freezeManual(plan);
    expect(first.statusCode, first.body).toBe(201);
    const frozen = FreezeEnvelopeSchema.parse(first.json()).data;
    const before = await evidenceRows(plan.configurationId);
    // Deliberate corruption in the disposable DB tests integrity, never a fixture shortcut.
    await requiredDatabase().update(layoutValidationRuns).set({ payload: { ...PROOF, snapshotDigest: frozen.snapshotHash } }).where(eq(layoutValidationRuns.snapshotId, frozen.canonicalSnapshotId));
    const saved = await requiredServer().inject({ method: "PATCH", url: `/configurations/${plan.configurationId}`, headers: authHeaders(), payload: { name: "DEMO ONLY revised manual plan" } });
    expect(saved.statusCode, saved.body).toBe(200);
    const response = await freezeManual(plan);
    expect(response.statusCode, response.body).toBe(409);
    expect(response.json()).toMatchObject({ code: "CONFIGURATION_PROOF_INVALID" });
    expect(await evidenceRows(plan.configurationId)).toEqual(before);
  });

  it("persists explicit instruction clearing through actual PATCH and a new frozen revision", async () => {
    const plan = await createManualPlan();
    const app = requiredServer();
    const authored = await app.inject({ method: "PATCH", url: `/configurations/${plan.configurationId}`, headers: authHeaders(), payload: { metadata: { instructions: { specialInstructions: "Old instruction to remove" } }, instructionsBase: {} } });
    expect(authored.statusCode, authored.body).toBe(200);
    const initial = await freezeManual(plan);
    expect(initial.statusCode, initial.body).toBe(201);
    const old = FreezeEnvelopeSchema.parse(initial.json()).data;
    const cleared = await app.inject({ method: "PATCH", url: `/configurations/${plan.configurationId}`, headers: authHeaders(), payload: { metadata: null } });
    expect(cleared.statusCode, cleared.body).toBe(200);
    const current = await freezeManual(plan);
    expect(current.statusCode, current.body).toBe(201);
    const frozen = FreezeEnvelopeSchema.parse(current.json()).data;
    const rows = await evidenceRows(plan.configurationId);
    expect(rows).toHaveLength(2);
    expect(rows.find((row) => row.id === old.canonicalSnapshotId)?.payload.eventMetadata.specialInstructions).toBe("Old instruction to remove");
    expect(rows.find((row) => row.id === frozen.canonicalSnapshotId)?.payload.eventMetadata.specialInstructions).toBeNull();
  });


  it("linearizes phase-room reassignment after the active freeze and withdraws mismatched historical evidence", async () => {
    const plan = await createManualPlan();
    const db = requiredDatabase();
    const siblingId = randomUUID();
    await db.insert(spaces).values({ id: siblingId, venueId: SNAPSHOT.venueId, name: "Manual race sibling", slug: `race-${siblingId}`, widthM: "20", lengthM: "10", heightM: "4", floorPlanOutline: SNAPSHOT.venueRuntime.floorPlanOutline });
    const freezeApp = await requiredServerBuilder()();
    const locker = new Client({ connectionString: TEST_DATABASE_URL });
    const observer = new Client({ connectionString: TEST_DATABASE_URL });
    await Promise.all([locker.connect(), observer.connect()]);
    const pending: Promise<unknown>[] = [];
    let released = false;
    async function waitForBlocked(pattern: RegExp, blockedBy?: number): Promise<number> {
      const deadline = Date.now() + 5000;
      while (Date.now() < deadline) {
        const rows = (await observer.query<{ pid: number; query: string; blockers: number[] }>("SELECT pid,query,pg_blocking_pids(pid) blockers FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock'")).rows;
        const match = rows.find((row) => pattern.test(row.query) && (blockedBy === undefined || row.blockers.includes(blockedBy)));
        if (match !== undefined) return match.pid;
        await new Promise<void>((resolve) => setTimeout(resolve, 20));
      }
      throw new Error(`No actual blocked statement matching ${pattern.source}`);
    }
    try {
      await locker.query("BEGIN");
      await locker.query("SELECT id FROM configurations WHERE id=$1 FOR UPDATE", [plan.configurationId]);
      const lockerPid = (await locker.query<{ pid: number }>("SELECT pg_backend_pid()::int pid")).rows[0]?.pid;
      if (lockerPid === undefined) throw new Error("No locker backend");
      const freezing = freezeManual(plan, freezeApp).then((response) => response);
      pending.push(freezing);
      const freezePid = await waitForBlocked(/from\s+"configurations"[\s\S]*for share/iu, lockerPid);
      const moving = requiredServer().inject({ method: "PATCH", url: `/event-phases/${plan.phaseId}`, headers: authHeaders(), payload: { spaceId: siblingId } }).then((response) => response);
      pending.push(moving);
      // The PATCH takes its event's lock before the phase's (T-672: a Diary
      // move shifts phases under that lock), so it waits behind the freeze at
      // whichever it reaches first.
      const blockedOrFinished = await Promise.race([
        waitForBlocked(/update\s+"event_phases"|from\s+"events"[\s\S]*for no key update/iu, freezePid).then(() => null),
        moving,
      ]);
      expect(blockedOrFinished, "The real phase PATCH must wait for the freezing transaction's event and phase read locks").toBeNull();
      await locker.query("COMMIT"); released = true;
      const [frozenResponse, movedResponse] = await Promise.all([freezing, moving]);
      expect(frozenResponse.statusCode, frozenResponse.body).toBe(201);
      expect(movedResponse.statusCode, movedResponse.body).toBe(200);
      const frozen = FreezeEnvelopeSchema.parse(frozenResponse.json()).data;
      const rows = await evidenceRows(plan.configurationId);
      expect(rows).toHaveLength(1);
      expect(rows[0]?.spaceId).toBe(SNAPSHOT.spaceId);
      const immutable = await db.select().from(phaseLayoutSnapshots).where(eq(phaseLayoutSnapshots.id, frozen.snapshotId));
      expect(immutable[0]?.canonicalSnapshotId).toBe(frozen.canonicalSnapshotId);
      const url = (spaceId: string) => `/calendar/layout-timeline?venueId=${SNAPSHOT.venueId}&spaceId=${spaceId}&scope=day&anchorDate=2026-09-07`;
      const oldRoom = await requiredServer().inject({ method: "GET", url: url(SNAPSHOT.spaceId), headers: authHeaders() });
      const newRoom = await requiredServer().inject({ method: "GET", url: url(siblingId), headers: authHeaders() });
      expect(oldRoom.statusCode, oldRoom.body).toBe(200);
      expect(newRoom.statusCode, newRoom.body).toBe(200);
      expect(TimelineEnvelopeSchema.parse(oldRoom.json()).data.frames.some((frame) => frame.phaseId === plan.phaseId)).toBe(false);
      expect(TimelineEnvelopeSchema.parse(newRoom.json()).data.frames.find((frame) => frame.phaseId === plan.phaseId)?.keyframe.state).toBe("invalid");
    } finally {
      if (!released) await locker.query("ROLLBACK");
      await Promise.allSettled(pending);
      await Promise.all([locker.end(), observer.end(), freezeApp.close()]);
    }
  });

  it("freezes an unedited layout for a later phase against the room's outline as it stands, and keeps the earlier phase's walls", async () => {
    const roomId = await createRoom();
    const plan = await createManualPlan(roomId);
    const first = await freezeManual(plan);
    expect(first.statusCode, first.body).toBe(201);
    const earlier = FreezeEnvelopeSchema.parse(first.json()).data;
    const before = await evidenceRows(plan.configurationId);
    expect(before).toHaveLength(1);
    const corrected = await requiredServer().inject({ method: "PATCH", url: `/venues/${SNAPSHOT.venueId}/spaces/${roomId}`, headers: authHeaders(), payload: { floorPlanOutline: CORRECTED_OUTLINE } });
    expect(corrected.statusCode, corrected.body).toBe(200);

    const later = await freezeSecondPhase(plan);
    const laterRow = await frozenPhaseRow(later.snapshotId);
    expect(laterRow.payload.venueRuntime.floorPlanOutline).toEqual(CORRECTED_OUTLINE);
    expect(laterRow.payload.venueRuntime.floorPlanOutlineDigest).toBe(outlineDigest(CORRECTED_OUTLINE));
    expect(laterRow.payload.venueRuntime.spaceDimensions).toEqual({ width: 24, length: 10.5, height: 7 });
    expect(later.canonicalSnapshotId).not.toBe(earlier.canonicalSnapshotId);
    expect(later.proofDigest).not.toBe(earlier.proofDigest);
    const run = await validationRun(later.canonicalSnapshotId);
    expect(run.proofDigest).toBe(later.proofDigest);
    expect(run.payload.snapshotDigest).toBe(later.snapshotHash);
    const after = await evidenceRows(plan.configurationId);
    expect(after).toHaveLength(2);
    expect(after.find((row) => row.id === earlier.canonicalSnapshotId)).toEqual(before[0]);

    // The phase frozen before the correction still reads, today, as the room stood then.
    const earlierRow = await frozenPhaseRow(earlier.snapshotId);
    expect(earlierRow.canonicalSnapshotId).toBe(earlier.canonicalSnapshotId);
    expect(earlierRow.payload.venueRuntime.floorPlanOutline).toEqual(ROOM_OUTLINE);
    const timeline = await requiredServer().inject({ method: "GET", url: `/calendar/layout-timeline?venueId=${SNAPSHOT.venueId}&spaceId=${roomId}&scope=day&anchorDate=2026-09-07`, headers: authHeaders() });
    expect(timeline.statusCode, timeline.body).toBe(200);
    const frames = TimelineEnvelopeSchema.parse(timeline.json()).data.frames;
    expect(frames.find((frame) => frame.phaseId === plan.phaseId)?.keyframe).toMatchObject({ state: "available", canonicalSnapshotId: earlier.canonicalSnapshotId, payload: { venueRuntime: { floorPlanOutline: ROOM_OUTLINE } } });
    expect(frames.find((frame) => frame.phaseId === plan.secondPhaseId)?.keyframe).toMatchObject({ state: "available", canonicalSnapshotId: later.canonicalSnapshotId, payload: { venueRuntime: { floorPlanOutline: CORRECTED_OUTLINE } } });

    // Freezing the earlier phase again now records today's room, after its old row.
    const again = await freezeManual(plan);
    expect(again.statusCode, again.body).toBe(201);
    expect(FreezeEnvelopeSchema.parse(again.json()).data).toMatchObject({ canonicalSnapshotId: later.canonicalSnapshotId, supersedesSnapshotId: earlier.snapshotId });
    expect(await evidenceRows(plan.configurationId)).toHaveLength(2);
  });

  it("does not reuse evidence that states another runtime package than the room has now", async () => {
    const plan = await createManualPlan(await createRoom());
    expect((await freezeManual(plan)).statusCode).toBe(201);
    const otherPackage = await recordEarlierEvidence(plan.configurationId, {
      change: (payload) => ({ ...payload, venueRuntime: { ...payload.venueRuntime, runtimePackageId: randomUUID(), runtimeVenueManifestDigest: sha256Hex("another runtime package") } }),
    });
    const later = await freezeSecondPhase(plan);
    expect(later.canonicalSnapshotId).not.toBe(otherPackage);
    const laterRow = await frozenPhaseRow(later.snapshotId);
    expect(laterRow.payload.venueRuntime.runtimePackageId).toBeNull();
    expect(laterRow.payload.venueRuntime.runtimeVenueManifestDigest).toBeNull();
    expect(await evidenceRows(plan.configurationId)).toHaveLength(3);
  });

  it("does not reuse evidence made under another planning policy", async () => {
    const plan = await createManualPlan(await createRoom());
    expect((await freezeManual(plan)).statusCode).toBe(201);
    // Not part of the validator's context, so only the policy itself tells them apart.
    const earlierPolicy = await recordEarlierEvidence(plan.configurationId, {
      change: (payload) => ({ ...payload, policyBundle: { ...payload.policyBundle, humanReviewRequiredFor: ["egress route"] } }),
    });
    const later = await freezeSecondPhase(plan);
    expect(later.canonicalSnapshotId).not.toBe(earlierPolicy);
    expect((await frozenPhaseRow(later.snapshotId)).payload.policyBundle).toEqual(planningPolicyBundle());
  });

  it("does not reuse evidence made under other planning tolerances", async () => {
    const plan = await createManualPlan(await createRoom());
    expect((await freezeManual(plan)).statusCode).toBe(201);
    const earlierTolerances = await recordEarlierEvidence(plan.configurationId, {
      change: (payload) => ({ ...payload, tolerancePolicy: { ...payload.tolerancePolicy, floorContainmentToleranceM: 0.05 } }),
    });
    const later = await freezeSecondPhase(plan);
    expect(later.canonicalSnapshotId).not.toBe(earlierTolerances);
    expect((await frozenPhaseRow(later.snapshotId)).payload.tolerancePolicy).toEqual(SNAPSHOT.tolerancePolicy);
  });

  it("does not reuse evidence whose run another validator made", async () => {
    const plan = await createManualPlan(await createRoom());
    expect((await freezeManual(plan)).statusCode).toBe(201);
    const earlierValidator = await recordEarlierEvidence(plan.configurationId, { validatorDigest: sha256Hex("an earlier validator") });
    const later = await freezeSecondPhase(plan);
    expect(later.canonicalSnapshotId).not.toBe(earlierValidator);
    expect((await validationRun(later.canonicalSnapshotId)).validatorDigest).toBe(LAYOUT_VALIDATOR_DIGEST);
  });

  it("does not reuse evidence whose run had another validator context", async () => {
    const plan = await createManualPlan(await createRoom());
    expect((await freezeManual(plan)).statusCode).toBe(201);
    const earlierContext = await recordEarlierEvidence(plan.configurationId, {
      context: { ...planningValidatorContext(), minPrimaryFurnitureClearanceM: 1 },
    });
    const later = await freezeSecondPhase(plan);
    expect(later.canonicalSnapshotId).not.toBe(earlierContext);
    expect((await validationRun(later.canonicalSnapshotId)).contextDigest).toBe(layoutValidatorContextDigest(planningValidatorContext()));
  });

  it("gives two people freezing one unedited layout at once after its room changed one new piece of evidence", async () => {
    const roomId = await createRoom();
    const plan = await createManualPlan(roomId);
    const first = await freezeManual(plan);
    expect(first.statusCode, first.body).toBe(201);
    const earlier = FreezeEnvelopeSchema.parse(first.json()).data;
    const corrected = await requiredServer().inject({ method: "PATCH", url: `/venues/${SNAPSHOT.venueId}/spaces/${roomId}`, headers: authHeaders(), payload: { floorPlanOutline: CORRECTED_OUTLINE } });
    expect(corrected.statusCode, corrected.body).toBe(200);
    const otherApp = await requiredServerBuilder()();
    try {
      const responses = await Promise.all([freezeManual(plan), freezeManual({ ...plan, phaseId: plan.secondPhaseId }, otherApp)]);
      for (const response of responses) expect(response.statusCode, response.body).toBe(201);
      const [again, later] = responses.map((response) => FreezeEnvelopeSchema.parse(response.json()).data);
      expect(again?.canonicalSnapshotId).toBe(later?.canonicalSnapshotId);
      expect(again?.canonicalSnapshotId).not.toBe(earlier.canonicalSnapshotId);
      expect(again?.supersedesSnapshotId).toBe(earlier.snapshotId);
      const rows = await evidenceRows(plan.configurationId);
      expect(rows).toHaveLength(2);
      expect(rows.find((row) => row.id === later?.canonicalSnapshotId)?.payload.venueRuntime.floorPlanOutline).toEqual(CORRECTED_OUTLINE);
    } finally { await otherApp.close(); }
  });

  it("freezes an unedited layout against the room's name or height as it stands after either alone changed", async () => {
    const roomId = await createRoom();
    const plan = await createManualPlan(roomId);
    const first = await freezeManual(plan);
    expect(first.statusCode, first.body).toBe(201);
    const earlier = FreezeEnvelopeSchema.parse(first.json()).data;
    const renamed = await requiredServer().inject({ method: "PATCH", url: `/venues/${SNAPSHOT.venueId}/spaces/${roomId}`, headers: authHeaders(), payload: { name: "Evidence room east" } });
    expect(renamed.statusCode, renamed.body).toBe(200);
    const afterRename = await freezeSecondPhase(plan);
    expect(afterRename.canonicalSnapshotId).not.toBe(earlier.canonicalSnapshotId);
    expect((await frozenPhaseRow(afterRename.snapshotId)).payload.venueRuntime.spaceName).toBe("Evidence room east");
    const raised = await requiredServer().inject({ method: "PATCH", url: `/venues/${SNAPSHOT.venueId}/spaces/${roomId}`, headers: authHeaders(), payload: { heightM: 9 } });
    expect(raised.statusCode, raised.body).toBe(200);
    const again = await freezeManual(plan);
    expect(again.statusCode, again.body).toBe(201);
    const afterRaise = FreezeEnvelopeSchema.parse(again.json()).data;
    expect(afterRaise.canonicalSnapshotId).not.toBe(afterRename.canonicalSnapshotId);
    const raisedRow = await frozenPhaseRow(afterRaise.snapshotId);
    expect(raisedRow.payload.venueRuntime.spaceDimensions).toEqual({ width: 21, length: 10.5, height: 9 });
    expect(raisedRow.payload.venueRuntime.spaceName).toBe("Evidence room east");
    expect(await evidenceRows(plan.configurationId)).toHaveLength(3);
  });

  it("reuses an unedited layout's evidence while the room and its runtime package are as they were", async () => {
    const roomId = await createRoom();
    const runtimeId = await publishRuntimePackage(roomId);
    const plan = await createManualPlan(roomId);
    const first = await freezeManual(plan);
    expect(first.statusCode, first.body).toBe(201);
    const earlier = FreezeEnvelopeSchema.parse(first.json()).data;
    const later = await freezeSecondPhase(plan);
    expect(later.canonicalSnapshotId).toBe(earlier.canonicalSnapshotId);
    const laterRow = await frozenPhaseRow(later.snapshotId);
    expect(laterRow.payload.venueRuntime.runtimePackageId).toBe(runtimeId);
    expect(laterRow.payload.venueRuntime.runtimeVenueManifestDigest).toMatch(/^[a-f0-9]{64}$/u);
    const again = await freezeManual(plan);
    expect(again.statusCode, again.body).toBe(200);
    expect(FreezeEnvelopeSchema.parse(again.json()).data).toMatchObject({ outcome: "already_current", snapshotId: earlier.snapshotId });
    expect(await evidenceRows(plan.configurationId)).toHaveLength(1);
  });

  it("reuses evidence for a room whose stored name has spaces at its ends, and says already current", async () => {
    const plan = await createManualPlan(await createRoom("  Evidence room  "));
    const first = await freezeManual(plan);
    expect(first.statusCode, first.body).toBe(201);
    const earlier = FreezeEnvelopeSchema.parse(first.json()).data;
    expect((await frozenPhaseRow(earlier.snapshotId)).payload.venueRuntime.spaceName).toBe("Evidence room");
    const later = await freezeSecondPhase(plan);
    expect(later.canonicalSnapshotId).toBe(earlier.canonicalSnapshotId);
    const again = await freezeManual(plan);
    expect(again.statusCode, again.body).toBe(200);
    expect(FreezeEnvelopeSchema.parse(again.json()).data).toMatchObject({ outcome: "already_current", snapshotId: earlier.snapshotId });
    expect(await evidenceRows(plan.configurationId)).toHaveLength(1);
  });

  it("refuses an unedited layout whose room's size cannot be read as a number, without a server error", async () => {
    const roomId = await createRoom();
    const plan = await createManualPlan(roomId);
    expect((await freezeManual(plan)).statusCode).toBe(201);
    const before = await evidenceRows(plan.configurationId);
    await requiredDatabase().update(spaces).set({ heightM: "NaN" }).where(eq(spaces.id, roomId));
    const response = await freezeManual({ ...plan, phaseId: plan.secondPhaseId });
    expect(response.statusCode, response.body).toBe(409);
    expect(response.json()).toMatchObject({ code: "CONFIGURATION_PLANNING_SOURCE_INVALID" });
    expect(await evidenceRows(plan.configurationId)).toEqual(before);
  });

  it("does not reuse evidence stating instructions since reworded without the layout being saved", async () => {
    const plan = await createManualPlan(await createRoom());
    const authored = await requiredServer().inject({ method: "PATCH", url: `/configurations/${plan.configurationId}`, headers: authHeaders(), payload: { metadata: { instructions: { specialInstructions: "Ring the bride's father at the door" } }, instructionsBase: {} } });
    expect(authored.statusCode, authored.body).toBe(200);
    const first = await freezeManual(plan);
    expect(first.statusCode, first.body).toBe(201);
    const earlier = FreezeEnvelopeSchema.parse(first.json()).data;
    expect((await frozenPhaseRow(earlier.snapshotId)).payload.eventMetadata.specialInstructions).toBe("Ring the bride's father at the door");
    // A person's erasure rewords a layout's instructions and leaves its updated_at as it was (services/people-erasure.ts).
    await requiredDatabase().update(configurations).set({ metadata: { instructions: { specialInstructions: "Ring the family at the door" } } })
      .where(eq(configurations.id, plan.configurationId));
    const later = await freezeSecondPhase(plan);
    expect(later.canonicalSnapshotId).not.toBe(earlier.canonicalSnapshotId);
    expect((await frozenPhaseRow(later.snapshotId)).payload.eventMetadata.specialInstructions).toBe("Ring the family at the door");
  });

  it("freezes a layout one of whose event details does not read, and states its instructions (T-1016)", async () => {
    const plan = await createManualPlan(await createRoom());
    // As a person's erasure could leave an address until T-993: the layout could then be frozen for no phase.
    await requiredDatabase().update(configurations).set({ metadata: { instructions: { specialInstructions: "Ring the family at the door", dayOfContact: { name: "TEST ONLY Anna", email: "anna.Erased" } } } })
      .where(eq(configurations.id, plan.configurationId));
    const first = await freezeManual(plan);
    expect(first.statusCode, first.body).toBe(201);
    const frozen = FreezeEnvelopeSchema.parse(first.json()).data;
    expect((await frozenPhaseRow(frozen.snapshotId)).payload.eventMetadata.specialInstructions).toBe("Ring the family at the door");
    // The evidence states today's instructions, so a later phase reuses it.
    expect((await freezeSecondPhase(plan)).canonicalSnapshotId).toBe(frozen.canonicalSnapshotId);
  });

  it("does not reuse evidence naming a maker the layout no longer has", async () => {
    const plan = await createManualPlan(await createRoom());
    const first = await freezeManual(plan);
    expect(first.statusCode, first.body).toBe(201);
    const earlier = FreezeEnvelopeSchema.parse(first.json()).data;
    expect((await frozenPhaseRow(earlier.snapshotId)).payload.createdBy).toBe(ACTOR_ID);
    // Offboarding hands a person's layouts to the venue and leaves their updated_at as it was (services/offboarding.ts).
    await requiredDatabase().update(configurations).set({ userId: null }).where(eq(configurations.id, plan.configurationId));
    const later = await freezeSecondPhase(plan);
    expect(later.canonicalSnapshotId).not.toBe(earlier.canonicalSnapshotId);
    expect((await frozenPhaseRow(later.snapshotId)).payload.createdBy).toBeNull();
  });

  it("makes a freeze wait for a room change under way, and freezes the room as that change leaves it", async () => {
    const roomId = await createRoom();
    const plan = await createManualPlan(roomId);
    expect((await freezeManual(plan)).statusCode).toBe(201);
    const freezeApp = await requiredServerBuilder()();
    const editor = new Client({ connectionString: TEST_DATABASE_URL });
    const observer = new Client({ connectionString: TEST_DATABASE_URL });
    await Promise.all([editor.connect(), observer.connect()]);
    const pending: Promise<unknown>[] = [];
    let open = false;
    try {
      await editor.query("BEGIN");
      open = true;
      await editor.query("UPDATE spaces SET floor_plan_outline = $1::jsonb, width_m = 24, updated_at = now() WHERE id = $2", [JSON.stringify(CORRECTED_OUTLINE), roomId]);
      const freezing = freezeManual({ ...plan, phaseId: plan.secondPhaseId }, freezeApp).then((response) => response);
      pending.push(freezing);
      await waitForStatementBlockedBy(observer, ROOM_READ_UNDER_LOCK, await backendPid(editor));
      await editor.query("COMMIT");
      open = false;
      const response = await freezing;
      expect(response.statusCode, response.body).toBe(201);
      const frozen = FreezeEnvelopeSchema.parse(response.json()).data;
      expect((await frozenPhaseRow(frozen.snapshotId)).payload.venueRuntime.floorPlanOutline).toEqual(CORRECTED_OUTLINE);
    } finally {
      if (open) await editor.query("ROLLBACK");
      await Promise.allSettled(pending);
      await Promise.all([editor.end(), observer.end(), freezeApp.close()]);
    }
  });

  it("makes a freeze wait for a room's deletion under way, and then refuses it", async () => {
    const roomId = await createRoom();
    const plan = await createManualPlan(roomId);
    expect((await freezeManual(plan)).statusCode).toBe(201);
    const before = await evidenceRows(plan.configurationId);
    const freezeApp = await requiredServerBuilder()();
    const editor = new Client({ connectionString: TEST_DATABASE_URL });
    const observer = new Client({ connectionString: TEST_DATABASE_URL });
    await Promise.all([editor.connect(), observer.connect()]);
    const pending: Promise<unknown>[] = [];
    let open = false;
    try {
      await editor.query("BEGIN");
      open = true;
      await editor.query("UPDATE spaces SET deleted_at = now(), updated_at = now() WHERE id = $1", [roomId]);
      const freezing = freezeManual({ ...plan, phaseId: plan.secondPhaseId }, freezeApp).then((response) => response);
      pending.push(freezing);
      await waitForStatementBlockedBy(observer, ROOM_READ_UNDER_LOCK, await backendPid(editor));
      await editor.query("COMMIT");
      open = false;
      const response = await freezing;
      expect(response.statusCode, response.body).toBe(409);
      expect(response.json()).toMatchObject({ code: "CONFIGURATION_PLANNING_SOURCE_INVALID" });
      expect(await evidenceRows(plan.configurationId)).toEqual(before);
    } finally {
      if (open) await editor.query("ROLLBACK");
      await Promise.allSettled(pending);
      await Promise.all([editor.end(), observer.end(), freezeApp.close()]);
    }
  });

  it("makes a room change wait for a freeze under way, which records the room as it read it", async () => {
    const roomId = await createRoom();
    const plan = await createManualPlan(roomId);
    expect((await freezeManual(plan)).statusCode).toBe(201);
    const db = requiredDatabase();
    const holdKey = `frozen-evidence-hold:${plan.secondPhaseId}`;
    // Holds the freeze inside its transaction, after it has read the room, until the holder lets go.
    await db.execute(sql.raw(`CREATE FUNCTION frozen_evidence_hold_test() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.event_phase_id = '${plan.secondPhaseId}'::uuid THEN PERFORM pg_advisory_xact_lock(hashtextextended('${holdKey}', 0)); END IF; RETURN NEW; END $$`));
    await db.execute(sql.raw("CREATE TRIGGER frozen_evidence_hold_test BEFORE INSERT ON phase_layout_snapshots FOR EACH ROW EXECUTE FUNCTION frozen_evidence_hold_test()"));
    const freezeApp = await requiredServerBuilder()();
    const holder = new Client({ connectionString: TEST_DATABASE_URL });
    const observer = new Client({ connectionString: TEST_DATABASE_URL });
    await Promise.all([holder.connect(), observer.connect()]);
    const pending: Promise<unknown>[] = [];
    let held = false;
    try {
      await holder.query("SELECT pg_advisory_lock(hashtextextended($1, 0))", [holdKey]);
      held = true;
      const freezing = freezeManual({ ...plan, phaseId: plan.secondPhaseId }, freezeApp).then((response) => response);
      pending.push(freezing);
      const freezePid = await waitForStatementBlockedBy(observer, /insert\s+into\s+"phase_layout_snapshots"/iu, await backendPid(holder));
      const changing = requiredServer().inject({ method: "PATCH", url: `/venues/${SNAPSHOT.venueId}/spaces/${roomId}`, headers: authHeaders(), payload: { floorPlanOutline: CORRECTED_OUTLINE } }).then((response) => response);
      pending.push(changing);
      // The change takes the room before it judges it, so that read is where it waits.
      await waitForStatementBlockedBy(observer, /from\s+"spaces"[\s\S]*for no key update/iu, freezePid);
      await holder.query("SELECT pg_advisory_unlock(hashtextextended($1, 0))", [holdKey]);
      held = false;
      const [frozenResponse, changedResponse] = await Promise.all([freezing, changing]);
      expect(frozenResponse.statusCode, frozenResponse.body).toBe(201);
      expect(changedResponse.statusCode, changedResponse.body).toBe(200);
      const frozen = FreezeEnvelopeSchema.parse(frozenResponse.json()).data;
      expect((await frozenPhaseRow(frozen.snapshotId)).payload.venueRuntime.floorPlanOutline).toEqual(ROOM_OUTLINE);
    } finally {
      if (held) await holder.query("SELECT pg_advisory_unlock(hashtextextended($1, 0))", [holdKey]);
      await Promise.allSettled(pending);
      await Promise.all([holder.end(), observer.end(), freezeApp.close()]);
      await db.execute(sql.raw("DROP TRIGGER frozen_evidence_hold_test ON phase_layout_snapshots"));
      await db.execute(sql.raw("DROP FUNCTION frozen_evidence_hold_test()"));
    }
  });

  it("refuses an unedited layout whose name was reworded without it being saved, until it is saved", async () => {
    const plan = await createManualPlan(await createRoom());
    expect((await freezeManual(plan)).statusCode).toBe(201);
    const before = await evidenceRows(plan.configurationId);
    // A person's erasure rewords a layout's name and leaves its updated_at as it was (services/people-erasure.ts).
    await requiredDatabase().update(configurations).set({ name: "DEMO ONLY reworded manual evidence" }).where(eq(configurations.id, plan.configurationId));
    const refused = await freezeManual({ ...plan, phaseId: plan.secondPhaseId });
    expect(refused.statusCode, refused.body).toBe(409);
    expect(refused.json()).toMatchObject({ code: "CONFIGURATION_LAYOUT_MISMATCH" });
    expect(await evidenceRows(plan.configurationId)).toEqual(before);
    const saved = await requiredServer().inject({ method: "PATCH", url: `/configurations/${plan.configurationId}`, headers: authHeaders(), payload: { name: "DEMO ONLY renamed manual evidence" } });
    expect(saved.statusCode, saved.body).toBe(200);
    const later = await freezeSecondPhase(plan);
    expect((await frozenPhaseRow(later.snapshotId)).payload.layoutName).toBe("DEMO ONLY renamed manual evidence");
  });

  it("refuses an unedited layout whose catalogue size changed, and writes no evidence", async () => {
    const plan = await createManualPlan(await createRoom());
    expect((await freezeManual(plan)).statusCode).toBe(201);
    const before = await evidenceRows(plan.configurationId);
    const assetId = plan.objects[0]?.assetDefinitionId;
    if (assetId === undefined) throw new Error("Missing stored object");
    const db = requiredDatabase();
    const [asset] = await db.select({ widthM: assetDefinitions.widthM }).from(assetDefinitions).where(eq(assetDefinitions.id, assetId));
    if (asset === undefined) throw new Error("Missing catalogue row");
    await db.update(assetDefinitions).set({ widthM: fixed(Number(asset.widthM) + 0.1, 3) }).where(eq(assetDefinitions.id, assetId));
    try {
      const refused = await freezeManual({ ...plan, phaseId: plan.secondPhaseId });
      expect(refused.statusCode, refused.body).toBe(409);
      expect(refused.json()).toMatchObject({ code: "CONFIGURATION_OBJECT_CONTENT_MISMATCH" });
      expect(await evidenceRows(plan.configurationId)).toEqual(before);
    } finally {
      await db.update(assetDefinitions).set({ widthM: asset.widthM }).where(eq(assetDefinitions.id, assetId));
    }
  });

  it("refuses to freeze an unedited layout whose room's outline is gone, or whose room is deleted, and adds no evidence", async () => {
    const roomId = await createRoom();
    const plan = await createManualPlan(roomId);
    const first = await freezeManual(plan);
    expect(first.statusCode, first.body).toBe(201);
    const earlier = FreezeEnvelopeSchema.parse(first.json()).data;
    const before = await evidenceRows(plan.configurationId);
    const db = requiredDatabase();
    await db.update(spaces).set({ floorPlanOutline: [] }).where(eq(spaces.id, roomId));
    const outlineGone = await freezeManual({ ...plan, phaseId: plan.secondPhaseId });
    expect(outlineGone.statusCode, outlineGone.body).toBe(409);
    expect(outlineGone.json()).toMatchObject({ code: "CONFIGURATION_PLANNING_SOURCE_INVALID" });
    await db.update(spaces).set({ floorPlanOutline: ROOM_OUTLINE, deletedAt: new Date() }).where(eq(spaces.id, roomId));
    const roomGone = await freezeManual({ ...plan, phaseId: plan.secondPhaseId });
    expect(roomGone.statusCode, roomGone.body).toBe(409);
    expect(roomGone.json()).toMatchObject({ code: "CONFIGURATION_PLANNING_SOURCE_INVALID" });
    expect(await evidenceRows(plan.configurationId)).toEqual(before);
    expect(await db.select().from(phaseLayoutSnapshots).where(eq(phaseLayoutSnapshots.eventPhaseId, plan.secondPhaseId))).toHaveLength(0);
    expect((await frozenPhaseRow(earlier.snapshotId)).canonicalSnapshotId).toBe(earlier.canonicalSnapshotId);
  });

});
