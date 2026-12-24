import type { FastifyInstance } from "fastify";
import { and, desc, eq } from "drizzle-orm";
import {
  CreateGuestFlowReplayScenarioSchema,
  GuestFlowLatestReplayQuerySchema,
  GuestFlowReplayArtifactSchema,
  GuestFlowReplayIdSchema,
  GuestFlowReplayPersistenceResultSchema,
  StoredGuestFlowReplaySchema,
  StoredGuestFlowScenarioSchema,
  StoredNavmeshVersionSchema,
  type GuestFlowReplayArtifact,
  type GuestFlowReplayPersistenceResult,
  type StoredGuestFlowReplay,
  type StoredGuestFlowScenario,
  type StoredNavmeshVersion,
} from "@omnitwin/types";
import type { Database } from "../db/client.js";
import {
  agentTrajectories,
  configurations,
  densityHeatmaps,
  eventPhases,
  events,
  guestFlowReplays,
  guestFlowScenarios,
  navmeshVersions,
  queueZones,
  routeConflicts,
  staffLanes,
} from "../db/schema.js";
import { authenticate, isPlatformAdmin, type JwtUser } from "../middleware/auth.js";
import { generateGuestFlowReplayV0 } from "../services/guest-flow-replay.js";
import { isEventWriteRole } from "../utils/query.js";

type GuestFlowReplayRow = typeof guestFlowReplays.$inferSelect;
type GuestFlowScenarioRow = typeof guestFlowScenarios.$inferSelect;
type NavmeshVersionRow = typeof navmeshVersions.$inferSelect;

/** Replays are event planning: the roles that write events (manager, staff,
 *  the venue's admin), still held to the linked venue below. */
function canUseGuestFlowReplay(user: JwtUser): boolean {
  return isEventWriteRole(user);
}

function dateIso(value: Date): string {
  return value.toISOString();
}

function numericValue(value: string | number): number {
  return typeof value === "number" ? value : Number(value);
}

function storedScenario(row: GuestFlowScenarioRow): StoredGuestFlowScenario {
  return StoredGuestFlowScenarioSchema.parse({
    id: row.id,
    eventId: row.eventId,
    phaseId: row.phaseId,
    configurationId: row.configurationId,
    name: row.name,
    scenarioType: row.scenarioType,
    status: row.status,
    seed: row.seed,
    assumptions: row.assumptions,
    inputPayload: row.inputPayload,
    createdBy: row.createdBy,
    createdAt: dateIso(row.createdAt),
    updatedAt: dateIso(row.updatedAt),
  });
}

function storedNavmesh(row: NavmeshVersionRow): StoredNavmeshVersion {
  return StoredNavmeshVersionSchema.parse({
    id: row.id,
    eventId: row.eventId,
    phaseId: row.phaseId,
    configurationId: row.configurationId,
    scenarioId: row.scenarioId,
    navmeshHash: row.navmeshHash,
    inputHash: row.inputHash,
    algorithm: row.algorithm,
    cellSizeM: numericValue(row.cellSizeM),
    agentRadiusM: numericValue(row.agentRadiusM),
    walkableCellCount: row.walkableCellCount,
    blockedCellCount: row.blockedCellCount,
    payload: row.payload,
    limitations: row.limitations,
    createdBy: row.createdBy,
    createdAt: dateIso(row.createdAt),
  });
}

/** A navmesh is stored once for its room's geometry and shared by every
 *  scenario that walks the same room, so its links name the scenario that
 *  first made it: shown to that scenario, and to any other, none at all. */
function navmeshFor(row: NavmeshVersionRow, scenarioId: string | null): StoredNavmeshVersion {
  const stored = storedNavmesh(row);
  if (row.scenarioId !== null && row.scenarioId === scenarioId) return stored;
  return { ...stored, eventId: null, phaseId: null, configurationId: null, scenarioId: null, createdBy: null };
}

function storedReplay(row: GuestFlowReplayRow): StoredGuestFlowReplay {
  return StoredGuestFlowReplaySchema.parse({
    id: row.id,
    scenarioId: row.scenarioId,
    navmeshVersionId: row.navmeshVersionId,
    eventId: row.eventId,
    phaseId: row.phaseId,
    configurationId: row.configurationId,
    scenarioType: row.scenarioType,
    status: row.status,
    simulatorSource: row.simulatorSource,
    seed: row.seed,
    inputHash: row.inputHash,
    artifactHash: row.artifactHash,
    snapshotHash: row.snapshotHash,
    assumptions: row.assumptions,
    inputPayload: row.inputPayload,
    metrics: row.metrics,
    disclosureLabel: row.disclosureLabel,
    createdBy: row.createdBy,
    createdAt: dateIso(row.createdAt),
  });
}

async function venueForConfiguration(db: Database, configurationId: string): Promise<string | null> {
  const [row] = await db.select({ venueId: configurations.venueId })
    .from(configurations)
    .where(eq(configurations.id, configurationId))
    .limit(1);
  return row?.venueId ?? null;
}

async function venueForEvent(db: Database, eventId: string): Promise<string | null> {
  const [row] = await db.select({ venueId: events.venueId })
    .from(events)
    .where(eq(events.id, eventId))
    .limit(1);
  return row?.venueId ?? null;
}

async function eventForPhase(db: Database, phaseId: string): Promise<{ eventId: string; venueId: string } | null> {
  const [phase] = await db.select({ eventId: eventPhases.eventId })
    .from(eventPhases)
    .where(eq(eventPhases.id, phaseId))
    .limit(1);
  if (phase === undefined) return null;
  const venueId = await venueForEvent(db, phase.eventId);
  if (venueId === null) return null;
  return { eventId: phase.eventId, venueId };
}

async function validateLinkedVenue(
  db: Database,
  user: JwtUser,
  links: {
    readonly eventId: string | null;
    readonly phaseId: string | null;
    readonly configurationId: string | null;
  },
): Promise<{ ok: true; eventId: string | null; venueId: string | null } | { ok: false; status: number; error: string; code: string }> {
  if (!canUseGuestFlowReplay(user)) {
    return { ok: false, status: 403, error: "Only venue staff can manage guest-flow replay artifacts", code: "FORBIDDEN" };
  }

  const linkedVenueIds = new Set<string>();
  let resolvedEventId = links.eventId;

  if (links.configurationId !== null) {
    const venueId = await venueForConfiguration(db, links.configurationId);
    if (venueId === null) {
      return { ok: false, status: 404, error: "Configuration not found", code: "NOT_FOUND" };
    }
    linkedVenueIds.add(venueId);
  }

  if (links.eventId !== null) {
    const venueId = await venueForEvent(db, links.eventId);
    if (venueId === null) {
      return { ok: false, status: 404, error: "Event not found", code: "NOT_FOUND" };
    }
    linkedVenueIds.add(venueId);
  }

  if (links.phaseId !== null) {
    const phase = await eventForPhase(db, links.phaseId);
    if (phase === null) {
      return { ok: false, status: 404, error: "Event phase not found", code: "NOT_FOUND" };
    }
    if (resolvedEventId !== null && resolvedEventId !== phase.eventId) {
      return { ok: false, status: 422, error: "Event phase belongs to a different event", code: "EVENT_PHASE_MISMATCH" };
    }
    resolvedEventId = phase.eventId;
    linkedVenueIds.add(phase.venueId);
  }

  if (linkedVenueIds.size > 1) {
    return { ok: false, status: 422, error: "Guest-flow replay links must belong to one venue", code: "VENUE_MISMATCH" };
  }
  const linkedVenueId = Array.from(linkedVenueIds)[0] ?? null;

  if (!isPlatformAdmin(user)) {
    if (linkedVenueIds.size === 0) {
      return { ok: false, status: 422, error: "Venue replay requests must be linked to an event, phase, or configuration", code: "VENUE_SCOPE_REQUIRED" };
    }
    const [venueId] = Array.from(linkedVenueIds);
    if (user.venueId === null || venueId !== user.venueId) {
      return { ok: false, status: 403, error: "Insufficient venue scope for guest-flow replay", code: "FORBIDDEN" };
    }
  }

  return { ok: true, eventId: resolvedEventId, venueId: linkedVenueId };
}

/** The venue a stored replay belongs to, through what it is linked to. */
async function venueOfReplay(db: Database, replay: GuestFlowReplayRow): Promise<string | null> {
  if (replay.eventId !== null) return venueForEvent(db, replay.eventId);
  if (replay.configurationId !== null) return venueForConfiguration(db, replay.configurationId);
  if (replay.phaseId !== null) return (await eventForPhase(db, replay.phaseId))?.venueId ?? null;
  return null;
}

async function assembleStoredReplay(
  db: Database,
  replay: GuestFlowReplayRow,
): Promise<GuestFlowReplayPersistenceResult | null> {
  if (replay.navmeshVersionId === null) return null;

  const [navmesh] = await db.select()
    .from(navmeshVersions)
    .where(eq(navmeshVersions.id, replay.navmeshVersionId))
    .limit(1);
  if (navmesh === undefined) return null;

  const [scenario] = replay.scenarioId === null
    ? []
    : await db.select()
      .from(guestFlowScenarios)
      .where(eq(guestFlowScenarios.id, replay.scenarioId))
      .limit(1);

  const [trajectoryRows, heatmapRows, conflictRows, queueRows, laneRows] = await Promise.all([
    db.select().from(agentTrajectories).where(eq(agentTrajectories.replayId, replay.id)),
    db.select().from(densityHeatmaps).where(eq(densityHeatmaps.replayId, replay.id)).limit(1),
    db.select().from(routeConflicts).where(eq(routeConflicts.replayId, replay.id)),
    db.select().from(queueZones).where(eq(queueZones.replayId, replay.id)),
    db.select().from(staffLanes).where(eq(staffLanes.replayId, replay.id)),
  ]);

  const heatmap = heatmapRows[0];
  if (heatmap === undefined) return null;

  const artifact: GuestFlowReplayArtifact = GuestFlowReplayArtifactSchema.parse({
    schemaVersion: "venviewer.guest-flow-replay.v0",
    artifactHash: replay.artifactHash,
    inputHash: replay.inputHash,
    scenarioType: replay.scenarioType,
    phase: replay.inputPayload.phase,
    seed: replay.seed,
    simulatorSource: replay.simulatorSource,
    evidenceStatus: "simulated_planning_support",
    disclosureLabel: replay.disclosureLabel,
    assumptions: replay.assumptions,
    trajectories: trajectoryRows.map((row) => ({
      agentId: row.agentId,
      profile: row.profile,
      spawnId: row.spawnId,
      destinationId: row.destinationId,
      points: row.points,
    })),
    densityHeatmap: {
      cellSizeM: numericValue(heatmap.cellSizeM),
      maxDensity: numericValue(heatmap.maxDensity),
      cells: heatmap.cells,
    },
    routeConflicts: conflictRows.map((row) => ({
      id: row.conflictKey,
      conflictType: row.conflictType,
      severity: row.severity,
      point: row.point,
      involvedAgentIds: row.involvedAgentIds,
      message: row.message,
    })),
    queueZones: queueRows.map((row) => ({
      id: row.zoneKey,
      destinationId: row.destinationId,
      label: row.label,
      centre: row.centre,
      estimatedAgents: row.estimatedAgents,
    })),
    staffLanes: laneRows.map((row) => ({
      id: row.laneKey,
      label: row.label,
      line: row.line,
    })),
    navmesh: navmesh.payload,
    metrics: replay.metrics,
  });

  return GuestFlowReplayPersistenceResultSchema.parse({
    created: false,
    scenario: scenario === undefined ? null : storedScenario(scenario),
    navmeshVersion: navmeshFor(navmesh, replay.scenarioId),
    replay: storedReplay(replay),
    artifact,
  });
}

/** Points of geometry one scenario may carry: far above a whole Grand Hall, far below what zod would walk in a 2 MB body. */
export const GUEST_FLOW_SCENARIO_POINT_BUDGET = 20_000;

/** The 400 reply's issue list stops here; the first issues say what is wrong. */
const MAX_REPORTED_ISSUES = 20;

function arrayLength(value: unknown): number {
  return Array.isArray(value) ? value.length : 0;
}

function fieldOf(value: unknown, key: string): unknown {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>)[key] : undefined;
}

/**
 * Counts a create body's points before validation. Every list has its own
 * ceiling, but 500 obstacles of 1,000 points and 100 lanes of 1,000 points
 * still pass them, and zod then reports an issue per bad point (about
 * 600,000 for 1.2 MB). Counting first refuses that body with one issue.
 */
function scenarioPointCount(body: unknown): number {
  const input = fieldOf(body, "input");
  let points = arrayLength(fieldOf(input, "roomPolygon"));
  const obstacles = fieldOf(input, "obstacles");
  if (Array.isArray(obstacles)) for (const obstacle of obstacles) points += arrayLength(fieldOf(obstacle, "polygon"));
  const lanes = fieldOf(input, "staffLanes");
  if (Array.isArray(lanes)) for (const lane of lanes) points += arrayLength(fieldOf(lane, "line"));
  return points;
}

/** The same inputs were stored by another request while this one was working. */
class ReplayStoredMeanwhileError extends Error {}

export async function guestFlowReplayRoutes(
  server: FastifyInstance,
  opts: { db: Database },
): Promise<void> {
  const { db } = opts;

  server.post("/scenarios", { preHandler: [authenticate] }, async (request, reply) => {
    if (scenarioPointCount(request.body) > GUEST_FLOW_SCENARIO_POINT_BUDGET) {
      return reply.status(400).send({
        error: "Validation failed",
        code: "VALIDATION_ERROR",
        details: [{ code: "too_big", path: ["input"], message: `A scenario carries at most ${GUEST_FLOW_SCENARIO_POINT_BUDGET.toLocaleString("en-GB")} points of geometry` }],
      });
    }
    const parsed = CreateGuestFlowReplayScenarioSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: "Validation failed", code: "VALIDATION_ERROR", details: parsed.error.issues.slice(0, MAX_REPORTED_ISSUES) });
    }

    const configurationId = parsed.data.configurationId ?? parsed.data.input.layout.configurationId;
    const phaseId = parsed.data.phaseId ?? parsed.data.input.phase.phaseId;
    const links = {
      eventId: parsed.data.eventId ?? null,
      phaseId: phaseId ?? null,
      configurationId: configurationId ?? null,
    };
    const scope = await validateLinkedVenue(db, request.user, links);
    if (!scope.ok) {
      return reply.status(scope.status).send({ error: scope.error, code: scope.code });
    }

    const artifact = generateGuestFlowReplayV0(parsed.data.input);
    // A replay is stored once for its exact inputs, whichever venue asked:
    // another venue's is not this one's answer, and its words stay its own.
    const answerStored = async (): Promise<GuestFlowReplayPersistenceResult | "taken" | null> => {
      const [stored] = await db.select()
        .from(guestFlowReplays)
        .where(eq(guestFlowReplays.artifactHash, artifact.artifactHash))
        .limit(1);
      if (stored === undefined) return null;
      if (!isPlatformAdmin(request.user) && await venueOfReplay(db, stored) !== scope.venueId) return "taken";
      return assembleStoredReplay(db, stored);
    };
    const sendTaken = () => reply.status(409).send({
      error: "These exact inputs were already replayed elsewhere. Change the seed to replay them here.",
      code: "REPLAY_INPUTS_TAKEN",
    });
    const before = await answerStored();
    if (before === "taken") return sendTaken();
    if (before !== null) return { data: before };

    const created = await db.transaction(async (tx) => {
      const [scenario] = await tx.insert(guestFlowScenarios).values({
        eventId: scope.eventId,
        phaseId: links.phaseId,
        configurationId: links.configurationId,
        name: parsed.data.name,
        scenarioType: artifact.scenarioType,
        status: "ready",
        seed: artifact.seed,
        assumptions: artifact.assumptions,
        inputPayload: parsed.data.input,
        createdBy: request.user.id,
      }).returning();
      if (scenario === undefined) throw new Error("guest-flow scenario insert returned no row");

      const storedNavmesh = () => tx.select()
        .from(navmeshVersions)
        .where(eq(navmeshVersions.navmeshHash, artifact.navmesh.navmeshHash))
        .limit(1);
      // Two first replays of one room at once: the second waits on the first's
      // navmesh here and then takes it.
      const navmesh = (await storedNavmesh())[0] ?? (await tx.insert(navmeshVersions).values({
        eventId: scope.eventId,
        phaseId: links.phaseId,
        configurationId: links.configurationId,
        scenarioId: scenario.id,
        navmeshHash: artifact.navmesh.navmeshHash,
        inputHash: artifact.inputHash,
        algorithm: artifact.navmesh.algorithm,
        cellSizeM: String(artifact.navmesh.cellSizeM),
        agentRadiusM: String(artifact.navmesh.agentRadiusM),
        walkableCellCount: artifact.navmesh.walkableCellCount,
        blockedCellCount: artifact.navmesh.blockedCellCount,
        payload: artifact.navmesh,
        limitations: artifact.navmesh.limitations,
        createdBy: request.user.id,
      }).onConflictDoNothing({ target: navmeshVersions.navmeshHash }).returning())[0] ?? (await storedNavmesh())[0];
      if (navmesh === undefined) throw new Error("navmesh insert returned no row");

      const [replay] = await tx.insert(guestFlowReplays).values({
        scenarioId: scenario.id,
        navmeshVersionId: navmesh.id,
        eventId: scope.eventId,
        phaseId: links.phaseId,
        configurationId: links.configurationId,
        scenarioType: artifact.scenarioType,
        status: artifact.evidenceStatus,
        simulatorSource: artifact.simulatorSource,
        seed: artifact.seed,
        inputHash: artifact.inputHash,
        artifactHash: artifact.artifactHash,
        snapshotHash: parsed.data.input.layout.snapshotHash,
        assumptions: artifact.assumptions,
        inputPayload: parsed.data.input,
        metrics: artifact.metrics,
        disclosureLabel: artifact.disclosureLabel,
        createdBy: request.user.id,
      }).onConflictDoNothing({ target: guestFlowReplays.artifactHash }).returning();
      // The same request pressed twice: nothing of this one is kept, and it is
      // answered below with what the other one stored.
      if (replay === undefined) throw new ReplayStoredMeanwhileError();

      if (artifact.trajectories.length > 0) {
        await tx.insert(agentTrajectories).values(artifact.trajectories.map((trajectory) => ({
          replayId: replay.id,
          agentId: trajectory.agentId,
          profile: trajectory.profile,
          spawnId: trajectory.spawnId,
          destinationId: trajectory.destinationId,
          points: trajectory.points,
        })));
      }

      await tx.insert(densityHeatmaps).values({
        replayId: replay.id,
        cellSizeM: String(artifact.densityHeatmap.cellSizeM),
        maxDensity: String(artifact.densityHeatmap.maxDensity),
        cells: artifact.densityHeatmap.cells,
      });

      if (artifact.routeConflicts.length > 0) {
        await tx.insert(routeConflicts).values(artifact.routeConflicts.map((conflict) => ({
          replayId: replay.id,
          conflictKey: conflict.id,
          conflictType: conflict.conflictType,
          severity: conflict.severity,
          point: conflict.point,
          involvedAgentIds: conflict.involvedAgentIds,
          message: conflict.message,
        })));
      }

      if (artifact.queueZones.length > 0) {
        await tx.insert(queueZones).values(artifact.queueZones.map((zone) => ({
          replayId: replay.id,
          zoneKey: zone.id,
          destinationId: zone.destinationId,
          label: zone.label,
          centre: zone.centre,
          estimatedAgents: zone.estimatedAgents,
        })));
      }

      if (artifact.staffLanes.length > 0) {
        await tx.insert(staffLanes).values(artifact.staffLanes.map((lane) => ({
          replayId: replay.id,
          laneKey: lane.id,
          label: lane.label,
          line: lane.line,
        })));
      }

      return GuestFlowReplayPersistenceResultSchema.parse({
        created: true,
        scenario: storedScenario(scenario),
        navmeshVersion: navmeshFor(navmesh, scenario.id),
        replay: storedReplay(replay),
        artifact,
      });
    }).catch((error: unknown) => {
      if (error instanceof ReplayStoredMeanwhileError) return null;
      throw error;
    });
    if (created !== null) return reply.status(201).send({ data: created });

    const meanwhile = await answerStored();
    if (meanwhile === "taken") return sendTaken();
    if (meanwhile === null) throw new Error("guest-flow replay insert returned no row");
    return { data: meanwhile };
  });

  server.get("/replays/latest", { preHandler: [authenticate] }, async (request, reply) => {
    const parsed = GuestFlowLatestReplayQuerySchema.safeParse(request.query);
    if (!parsed.success) {
      return reply.status(400).send({ error: "Invalid query", code: "VALIDATION_ERROR", details: parsed.error.issues });
    }

    const links = {
      eventId: parsed.data.eventId ?? null,
      phaseId: parsed.data.phaseId ?? null,
      configurationId: parsed.data.configurationId ?? null,
    };
    const scope = await validateLinkedVenue(db, request.user, links);
    if (!scope.ok) {
      return reply.status(scope.status).send({ error: scope.error, code: scope.code });
    }

    const conditions = [];
    if (scope.eventId !== null) conditions.push(eq(guestFlowReplays.eventId, scope.eventId));
    if (links.phaseId !== null) conditions.push(eq(guestFlowReplays.phaseId, links.phaseId));
    if (links.configurationId !== null) conditions.push(eq(guestFlowReplays.configurationId, links.configurationId));

    const rows = conditions.length === 0
      ? await db.select().from(guestFlowReplays).orderBy(desc(guestFlowReplays.createdAt)).limit(1)
      : await db.select().from(guestFlowReplays).where(and(...conditions)).orderBy(desc(guestFlowReplays.createdAt)).limit(1);
    const replay = rows[0];
    if (replay === undefined) {
      return reply.status(404).send({ error: "Guest-flow replay not found", code: "NOT_FOUND" });
    }

    const stored = await assembleStoredReplay(db, replay);
    if (stored === null) {
      return reply.status(500).send({ error: "Stored replay artifact is incomplete", code: "REPLAY_INCOMPLETE" });
    }
    return { data: stored };
  });

  server.get("/replays/:id", { preHandler: [authenticate] }, async (request, reply) => {
    const params = GuestFlowReplayIdSchema.safeParse((request.params as { id?: unknown }).id);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid replay ID", code: "VALIDATION_ERROR" });
    }

    const [replay] = await db.select()
      .from(guestFlowReplays)
      .where(eq(guestFlowReplays.id, params.data))
      .limit(1);
    if (replay === undefined) {
      return reply.status(404).send({ error: "Guest-flow replay not found", code: "NOT_FOUND" });
    }

    const scope = await validateLinkedVenue(db, request.user, {
      eventId: replay.eventId,
      phaseId: replay.phaseId,
      configurationId: replay.configurationId,
    });
    if (!scope.ok) {
      return reply.status(scope.status).send({ error: scope.error, code: scope.code });
    }

    const stored = await assembleStoredReplay(db, replay);
    if (stored === null) {
      return reply.status(500).send({ error: "Stored replay artifact is incomplete", code: "REPLAY_INCOMPLETE" });
    }
    return { data: stored };
  });
}
