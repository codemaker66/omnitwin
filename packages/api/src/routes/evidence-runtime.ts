import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { and, eq, isNull } from "drizzle-orm";
import {
  EvidenceTargetTypeSchema,
  ReviewGateDecisionInputSchema,
} from "@omnitwin/types";
import { configurationSheetSnapshots, configurations } from "../db/schema.js";
import type { Database } from "../db/client.js";
import { authenticate, isPlatformAdmin } from "../middleware/auth.js";
import { canAccessResource, canManageVenue } from "../utils/query.js";
import {
  ApprovedSnapshotRequiredError,
  EvidenceSourceNotFoundError,
  applyReviewGateDecision,
  generateEvidencePackFromConfiguration,
  getEvidencePackBundle,
  getTruthModeSummary,
  listEvidenceItemsForConfig,
  type TruthModeSummaryScope,
} from "../services/evidence-runtime.js";

/** An id in capitals is the same id. A uuid column reads it so; the evidence
 *  rows name their target as text, and would find nothing under it. */
const Id = z.uuid().transform((id) => id.toLowerCase());
const ConfigParam = z.object({ configId: Id });
const IdParam = z.object({ id: Id });
const EvidenceItemsQuery = z.object({ configId: Id });
const TruthModeSummaryQuery = z.object({
  targetType: EvidenceTargetTypeSchema,
  targetId: z.string().trim().min(1).max(160),
});

async function canAccessConfig(db: Database, user: FastifyRequestUser, configId: string): Promise<boolean | null> {
  const [config] = await db.select({
    userId: configurations.userId,
    venueId: configurations.venueId,
  })
    .from(configurations)
    .where(and(eq(configurations.id, configId), isNull(configurations.deletedAt)))
    .limit(1);

  if (config === undefined) return null;
  return canAccessResource(user, config.userId, config.venueId);
}

type FastifyRequestUser = Parameters<typeof canAccessResource>[0];

/** The layout a sheet snapshot belongs to, or null when no snapshot has the id. */
async function snapshotLayoutId(db: Database, snapshotId: string): Promise<string | null> {
  const [snapshot] = await db.select({ configurationId: configurationSheetSnapshots.configurationId })
    .from(configurationSheetSnapshots)
    .where(eq(configurationSheetSnapshots.id, snapshotId))
    .limit(1);
  return snapshot?.configurationId ?? null;
}

/** The layouts a summary may count for this person (canAccessResource, across rows). */
function truthModeScope(user: FastifyRequestUser): TruthModeSummaryScope {
  if (isPlatformAdmin(user)) return { kind: "every_venue" };
  const floorVenueId = user.venueId !== null && canManageVenue(user, user.venueId) ? user.venueId : null;
  return { kind: "own_layouts", userId: user.id, floorVenueId };
}

async function configAccessResponse(
  db: Database,
  user: FastifyRequestUser,
  configId: string,
): Promise<"missing" | "forbidden" | "ok"> {
  const access = await canAccessConfig(db, user, configId);
  if (access === null) return "missing";
  return access ? "ok" : "forbidden";
}

export async function evidencePackRoutes(server: FastifyInstance, opts: { db: Database }): Promise<void> {
  const { db } = opts;

  server.post("/from-configuration/:configId", { preHandler: [authenticate] }, async (request, reply) => {
    const params = ConfigParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid configuration ID", code: "VALIDATION_ERROR" });
    }

    const access = await configAccessResponse(db, request.user, params.data.configId);
    if (access === "missing") {
      return reply.status(404).send({ error: "Configuration not found", code: "NOT_FOUND" });
    }
    if (access === "forbidden") {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }

    try {
      const bundle = await generateEvidencePackFromConfiguration(db, {
        configId: params.data.configId,
        actorUserId: request.user.id,
      });
      return reply.status(201).send({ data: bundle });
    } catch (err) {
      if (err instanceof EvidenceSourceNotFoundError) {
        return reply.status(404).send({ error: "Configuration not found", code: "NOT_FOUND" });
      }
      if (err instanceof ApprovedSnapshotRequiredError) {
        return reply.status(409).send({
          error: "Evidence pack generation requires an approved layout snapshot",
          code: "APPROVED_SNAPSHOT_REQUIRED",
        });
      }
      throw err;
    }
  });

  server.get("/:id", { preHandler: [authenticate] }, async (request, reply) => {
    const params = IdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid evidence pack ID", code: "VALIDATION_ERROR" });
    }

    const bundle = await getEvidencePackBundle(db, params.data.id);
    if (bundle === null) {
      return reply.status(404).send({ error: "Evidence pack not found", code: "NOT_FOUND" });
    }

    const access = await configAccessResponse(db, request.user, bundle.pack.configId);
    if (access === "missing") {
      return reply.status(404).send({ error: "Configuration not found", code: "NOT_FOUND" });
    }
    if (access === "forbidden") {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }

    return { data: bundle };
  });
}

export async function evidenceItemRoutes(server: FastifyInstance, opts: { db: Database }): Promise<void> {
  const { db } = opts;

  server.get("/items", { preHandler: [authenticate] }, async (request, reply) => {
    const query = EvidenceItemsQuery.safeParse(request.query);
    if (!query.success) {
      return reply.status(400).send({ error: "Invalid query", code: "VALIDATION_ERROR", details: query.error.issues });
    }

    const access = await configAccessResponse(db, request.user, query.data.configId);
    if (access === "missing") {
      return reply.status(404).send({ error: "Configuration not found", code: "NOT_FOUND" });
    }
    if (access === "forbidden") {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }

    return { data: await listEvidenceItemsForConfig(db, query.data.configId) };
  });
}

export async function reviewGateRoutes(server: FastifyInstance, opts: { db: Database }): Promise<void> {
  const { db } = opts;

  server.post("/:id/decision", { preHandler: [authenticate] }, async (request, reply) => {
    const params = IdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid review gate ID", code: "VALIDATION_ERROR" });
    }

    const body = ReviewGateDecisionInputSchema.safeParse(request.body);
    if (!body.success) {
      return reply.status(400).send({ error: "Invalid body", code: "VALIDATION_ERROR", details: body.error.issues });
    }

    const outcome = await applyReviewGateDecision(db, {
      reviewGateId: params.data.id,
      actorUserId: request.user.id,
      status: body.data.status,
      // An empty box is no note.
      note: body.data.note === undefined || body.data.note === "" ? null : body.data.note,
    });
    switch (outcome.kind) {
      case "decided":
        return { data: outcome.gate };
      case "already-decided":
        return reply.status(409).send({
          error: `This review was already decided: ${outcome.gate.status}. Your decision was not saved. Read the one that stands before you go on.`,
          code: "REVIEW_GATE_ALREADY_DECIDED",
          current: outcome.gate,
        });
      case "not-found":
        return reply.status(404).send({ error: "Review gate not found", code: "NOT_FOUND" });
      case "unscoped":
        return reply.status(409).send({
          error: "Review gate is not linked to a configuration scope",
          code: "UNSCOPED_REVIEW_GATE",
        });
      case "forbidden":
        return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }
  });
}

export async function truthModeRoutes(server: FastifyInstance, opts: { db: Database }): Promise<void> {
  const { db } = opts;

  server.get("/summary", { preHandler: [authenticate] }, async (request, reply) => {
    const query = TruthModeSummaryQuery.safeParse(request.query);
    if (!query.success) {
      return reply.status(400).send({ error: "Invalid query", code: "VALIDATION_ERROR", details: query.error.issues });
    }

    // A target that names one layout is answered as the sibling routes answer
    // that layout. Any other target counts only the caller's own layouts.
    const { targetType } = query.data;
    const asId = Id.safeParse(query.data.targetId);
    const targetId = asId.success ? asId.data : query.data.targetId;
    if (targetType === "configuration" || targetType === "layout_snapshot") {
      if (!asId.success) {
        return reply.status(400).send({ error: "Invalid query", code: "VALIDATION_ERROR", details: asId.error.issues });
      }
      const configId = targetType === "configuration" ? asId.data : await snapshotLayoutId(db, asId.data);
      if (configId === null) {
        return reply.status(404).send({ error: "Layout snapshot not found", code: "NOT_FOUND" });
      }
      const access = await configAccessResponse(db, request.user, configId);
      if (access === "missing") {
        return reply.status(404).send({ error: "Configuration not found", code: "NOT_FOUND" });
      }
      if (access === "forbidden") {
        return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
      }
    }

    return {
      data: await getTruthModeSummary(db, { targetType, targetId, scope: truthModeScope(request.user) }),
    };
  });
}
