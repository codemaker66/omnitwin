import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { eq, and, isNull, sql } from "drizzle-orm";
import { canJoinLayoutLive } from "@omnitwin/types";
import { placedObjects, configurations, configurationLayoutRevisions } from "../db/schema.js";
import type { Database } from "../db/client.js";
import { authenticate, type JwtUser } from "../middleware/auth.js";
import {
  configLockedBody,
  editableAtWrite,
  holdEditableRowPlan,
  lockHolds,
  requireEditableConfig,
} from "../middleware/require-editable-config.js";
import { identityTakenRefusal, NAMED_BOTH_WAYS, namedOneWay, ownIdentities, syncPlacedObjectBatch, underIdentity, type PlacedObjectRow } from "../lib/placed-object-batch.js";
import {
  HELD_PIECE_OMITTED_REFUSAL,
  NOTE_HELD_REFUSAL,
  noteOf,
  settledMetadata,
  settledNotes,
  type SettledNotes,
} from "../lib/guest-plan-notes.js";
import { writeOrRefuse } from "../services/people-records.js";
import { canAccessResource } from "../utils/query.js";
import { emit } from "../observability/event-bus.js";
import {
  validatePlacementsInPolygon,
  loadSpacePolygon,
  placementOutOfBoundsBody,
  placementsToRefuse,
  refusedPlacements,
} from "../lib/placement-validation.js";
import {
  configurationRevisionEtag,
  loadRevisionChange,
  revisionConflictBody,
} from "../lib/configuration-revision.js";
import { PLAN_FORMAT_NEWER_REFUSAL, isRowPlanFormat, planFormatOf, rowPlanAtWrite } from "../lib/plan-format.js";
import { lockConflictOf, RETRY_ANSWER } from "../utils/sql-state.js";

// ---------------------------------------------------------------------------
// Zod schemas
// ---------------------------------------------------------------------------

const ConfigIdParam = z.object({ configId: z.uuid() });
const ObjectIdParam = z.object({ configId: z.uuid(), id: z.uuid() });

const CreateObjectBody = z.object({
  assetDefinitionId: z.uuid(),
  positionX: z.number(),
  positionY: z.number(),
  positionZ: z.number(),
  rotationX: z.number().default(0),
  rotationY: z.number().default(0),
  rotationZ: z.number().default(0),
  scale: z.number().positive().default(1),
  sortOrder: z.number().int().nonnegative().default(0),
  metadata: z.record(z.string(), z.unknown()).nullable().optional(),
});

const UpdateObjectBody = z.object({
  positionX: z.number().optional(),
  positionY: z.number().optional(),
  positionZ: z.number().optional(),
  rotationX: z.number().optional(),
  rotationY: z.number().optional(),
  rotationZ: z.number().optional(),
  scale: z.number().positive().optional(),
  sortOrder: z.number().int().nonnegative().optional(),
  metadata: z.record(z.string(), z.unknown()).nullable().optional(),
  // As on the batch (BatchBody.notesIncluded); read for the write, never stored.
  notesIncluded: z.boolean().optional(),
});

// A removal has no body, so it says it was read with the notes in its query.
const RemoveObjectQuery = z.object({ notesIncluded: z.enum(["true", "false"]).optional() });

const BatchObjectItem = z.object({
  // In small letters, as the database answers it: the rules below look a piece
  // up by its id as sent (a guest plan's notes, a row named twice), while the
  // database takes an id in any letters for the same row.
  id: z.uuid().toLowerCase().optional(),
  // For a piece without an id: the identity its planner made for it, which it
  // is stored under (lib/placed-object-batch.ts ownIdentities). In small
  // letters too.
  newId: z.uuid().toLowerCase().optional(),
  assetDefinitionId: z.uuid(),
  positionX: z.number(),
  positionY: z.number(),
  positionZ: z.number(),
  rotationX: z.number().default(0),
  rotationY: z.number().default(0),
  rotationZ: z.number().default(0),
  scale: z.number().positive().default(1),
  sortOrder: z.number().int().nonnegative().default(0),
  metadata: z.record(z.string(), z.unknown()).nullable().optional(),
}).refine(namedOneWay, { message: NAMED_BOTH_WAYS, path: ["newId"] });

const BatchBody = z.object({
  expectedRevision: z.number().int().min(1),
  objects: z.array(BatchObjectItem).max(500),
  // The document being saved was read with the plan's notes: for a guest
  // plan, through the signed-in read, which shows everyone these routes admit
  // every note. Without it, a guest plan's notes are settled note by note
  // (lib/guest-plan-notes.ts), so a stale planner build that saves a copy read
  // without them through the public read cannot erase them (T-759; review of
  // #388 and #389, R8X2). A protocol-version marker against such builds, not
  // an authorization control: anyone these routes admit may change every note
  // anyway, so nothing may lean on it as a guard. Every other layout's save
  // is taken as sent, said or not.
  notesIncluded: z.boolean().optional(),
});

/** How a signed-in save ends. Only "saved" keeps anything it wrote. */
type SignedInSaveOutcome =
  | { readonly status: "saved"; readonly objects: readonly PlacedObjectRow[]; readonly revision: number }
  | { readonly status: "format-newer" }
  | { readonly status: "conflict"; readonly currentRevision: number }
  | { readonly status: "locked"; readonly reviewStatus: string }
  | { readonly status: "note-held" }
  | { readonly status: "held-piece-omitted" }
  | { readonly status: "identity-taken"; readonly identities: readonly string[] };

/**
 * The piece's details, where it stands, and whether its layout is a guest
 * plan, read under a lock on the piece: a single-piece write settles the note
 * it reads here, and judges a move from the position it reads here, and no
 * other write may change either before this one lands. Runs after
 * holdEditableRowPlan, which holds the layout's row, so the layout cannot stop
 * being a guest plan (a claim) meanwhile. The layout's row, then the piece:
 * the order every layout write takes them in.
 */
async function pieceUnderLock(
  tx: Parameters<Parameters<Database["transaction"]>[0]>[0],
  configId: string,
  pieceId: string,
): Promise<{ readonly metadata: unknown; readonly isPublicPreview: boolean; readonly positionX: string; readonly positionZ: string } | undefined> {
  const [piece] = await tx.select({
    metadata: placedObjects.metadata,
    isPublicPreview: configurations.isPublicPreview,
    positionX: placedObjects.positionX,
    positionZ: placedObjects.positionZ,
  })
    .from(placedObjects)
    .innerJoin(configurations, eq(configurations.id, placedObjects.configurationId))
    .where(and(eq(placedObjects.id, pieceId), eq(placedObjects.configurationId, configId)))
    .limit(1)
    .for("update", { of: placedObjects });
  return piece;
}

// ---------------------------------------------------------------------------
// Helper: verify config ownership
//
// Runs on every planner save, so it reads only the columns these routes use.
// A whole row would also carry `thumbnail_url`, an image data URL of tens to
// hundreds of KB that no object route needs.
// ---------------------------------------------------------------------------

type ConfigAccessRow = Pick<typeof configurations.$inferSelect, "userId" | "venueId" | "spaceId" | "revision" | "isPublicPreview" | "planFormat">;

async function verifyConfigAccess(
  db: Database,
  configId: string,
  user: JwtUser,
): Promise<{ config: ConfigAccessRow } | { error: string; code: string; status: number }> {
  const [config] = await db.select({
    userId: configurations.userId,
    venueId: configurations.venueId,
    spaceId: configurations.spaceId,
    revision: configurations.revision,
    isPublicPreview: configurations.isPublicPreview,
    planFormat: configurations.planFormat,
  })
    .from(configurations)
    .where(and(eq(configurations.id, configId), isNull(configurations.deletedAt)))
    .limit(1);

  if (config === undefined) {
    return { error: "Configuration not found", code: "NOT_FOUND", status: 404 };
  }

  if (!canAccessResource(user, config.userId, config.venueId)) {
    return { error: "Insufficient permissions", code: "FORBIDDEN", status: 403 };
  }

  return { config };
}

/**
 * Who made a newer revision is told only to those who see each other in the
 * layout's live room (the same predicate admits them there); anyone else who
 * may open the layout — a customer who owns it — is named only their own
 * revision. Never a second rule for the same question.
 */
function revisionDisclosure(user: JwtUser, config: ConfigAccessRow): { discloseActor: boolean; callerUserId: string } {
  return {
    discloseActor: canJoinLayoutLive(
      { userId: user.id, role: user.role, venueId: user.venueId, platformRole: user.platformRole },
      { ownerUserId: config.userId, venueId: config.venueId },
    ),
    callerUserId: user.id,
  };
}

// ---------------------------------------------------------------------------
// Plugin
// ---------------------------------------------------------------------------

export async function placedObjectRoutes(
  server: FastifyInstance,
  opts: { db: Database },
): Promise<void> {
  const { db } = opts;

  // GET /configurations/:configId/objects — authenticated
  server.get("/", { preHandler: [authenticate, requireEditableConfig(db, { paramName: "configId" })] }, async (request, reply) => {
    const params = ConfigIdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid config ID", code: "VALIDATION_ERROR" });
    }

    const result = await verifyConfigAccess(db, params.data.configId, request.user);
    if ("error" in result) {
      return reply.status(result.status).send({ error: result.error, code: result.code });
    }

    const rows = await db.select()
      .from(placedObjects)
      .where(eq(placedObjects.configurationId, params.data.configId))
      .orderBy(placedObjects.sortOrder);

    return { data: rows };
  });

  // POST /configurations/:configId/objects — owner of config
  server.post("/", { preHandler: [authenticate, requireEditableConfig(db, { paramName: "configId" })] }, async (request, reply) => {
    const params = ConfigIdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid config ID", code: "VALIDATION_ERROR" });
    }

    const parsed = CreateObjectBody.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: "Validation failed", code: "VALIDATION_ERROR", details: parsed.error.issues });
    }

    const result = await verifyConfigAccess(db, params.data.configId, request.user);
    if ("error" in result) {
      return reply.status(result.status).send({ error: result.error, code: result.code });
    }

    // Containment: a new piece's centre must be on the room's floor
    // (lib/placement-validation.ts).
    const outline = await loadSpacePolygon(db, result.config.spaceId);
    if (outline === null) {
      return reply.status(500).send({ error: "Space outline missing for configuration", code: "INTERNAL_ERROR" });
    }
    const invalid = validatePlacementsInPolygon(
      [{ positionX: parsed.data.positionX, positionZ: parsed.data.positionZ }],
      outline,
    );
    if (invalid.length > 0) {
      return reply.status(422).send(placementOutOfBoundsBody(invalid));
    }

    const created = await db.transaction(async (tx) => {
      const lock = await holdEditableRowPlan(tx, params.data.configId, request.user);
      if (lock.status !== "editable") return lock;
      const [obj] = await tx.insert(placedObjects).values({
        configurationId: params.data.configId,
        assetDefinitionId: parsed.data.assetDefinitionId,
        positionX: String(parsed.data.positionX),
        positionY: String(parsed.data.positionY),
        positionZ: String(parsed.data.positionZ),
        rotationX: String(parsed.data.rotationX),
        rotationY: String(parsed.data.rotationY),
        rotationZ: String(parsed.data.rotationZ),
        scale: String(parsed.data.scale),
        sortOrder: parsed.data.sortOrder,
        metadata: parsed.data.metadata ?? null,
        coordinateWriteToken: randomUUID(),
      }).returning();
      return { status: "created" as const, obj };
    });
    if (created.status === "not_found") return reply.status(404).send({ error: "Configuration not found", code: "NOT_FOUND" });
    if (created.status === "format_newer") return reply.status(409).send(PLAN_FORMAT_NEWER_REFUSAL);
    if (created.status === "locked") return reply.status(409).send(configLockedBody(created.reviewStatus));

    return reply.status(201).send({ data: created.obj });
  });

  // PATCH /configurations/:configId/objects/:id — owner of config
  server.patch("/:id", { preHandler: [authenticate, requireEditableConfig(db, { paramName: "configId" })] }, async (request, reply) => {
    const params = ObjectIdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid params", code: "VALIDATION_ERROR" });
    }

    const parsed = UpdateObjectBody.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: "Validation failed", code: "VALIDATION_ERROR", details: parsed.error.issues });
    }

    const result = await verifyConfigAccess(db, params.data.configId, request.user);
    if ("error" in result) {
      return reply.status(result.status).send({ error: result.error, code: result.code });
    }

    const [existing] = await db.select()
      .from(placedObjects)
      .where(and(eq(placedObjects.id, params.data.id), eq(placedObjects.configurationId, params.data.configId)))
      .limit(1);

    if (existing === undefined) {
      return reply.status(404).send({ error: "Placed object not found", code: "NOT_FOUND" });
    }

    // Containment is judged only when the edit moves the piece on the floor.
    // Height (positionY), rotation, scale and metadata edits cannot, and an
    // x or z re-sent where the piece already stands does not: a piece saved
    // inside an earlier outline keeps every other edit
    // (lib/placement-validation.ts). The room's floor is read here; the piece
    // is judged in the transaction below, where it stands under its lock.
    const movesOnFloor = parsed.data.positionX !== undefined || parsed.data.positionZ !== undefined;
    const outline = movesOnFloor ? await loadSpacePolygon(db, result.config.spaceId) : null;
    if (movesOnFloor && outline === null) {
      return reply.status(500).send({ error: "Space outline missing for configuration", code: "INTERNAL_ERROR" });
    }

    const updateData: Record<string, unknown> = {};
    if (parsed.data.positionX !== undefined) updateData["positionX"] = String(parsed.data.positionX);
    if (parsed.data.positionY !== undefined) updateData["positionY"] = String(parsed.data.positionY);
    if (parsed.data.positionZ !== undefined) updateData["positionZ"] = String(parsed.data.positionZ);
    if (parsed.data.positionX !== undefined || parsed.data.positionZ !== undefined) {
      updateData["coordinateWriteToken"] = randomUUID();
    }
    if (parsed.data.rotationX !== undefined) updateData["rotationX"] = String(parsed.data.rotationX);
    if (parsed.data.rotationY !== undefined) updateData["rotationY"] = String(parsed.data.rotationY);
    if (parsed.data.rotationZ !== undefined) updateData["rotationZ"] = String(parsed.data.rotationZ);
    if (parsed.data.scale !== undefined) updateData["scale"] = String(parsed.data.scale);
    if (parsed.data.sortOrder !== undefined) updateData["sortOrder"] = parsed.data.sortOrder;
    if (parsed.data.metadata !== undefined) updateData["metadata"] = parsed.data.metadata;

    const written = await db.transaction(async (tx) => {
      const lock = await holdEditableRowPlan(tx, params.data.configId, request.user);
      if (lock.status !== "editable") return lock;
      const metadata = parsed.data.metadata;
      const settlesNote = metadata !== undefined && parsed.data.notesIncluded !== true;
      const piece = movesOnFloor || settlesNote
        ? await pieceUnderLock(tx, params.data.configId, params.data.id)
        : undefined;
      // A move is judged where the piece stands now, under its lock, not where
      // it stood when read above: a layout save landing in between could
      // otherwise leave the sent axis beside an axis nobody judged with it.
      // The axis not sent is the one held here, so the pair written is the
      // pair judged.
      if (movesOnFloor && outline !== null) {
        if (piece === undefined) return { status: "piece-not-found" as const };
        const standing = { positionX: Number(piece.positionX), positionZ: Number(piece.positionZ) };
        const invalid = placementsToRefuse([{
          id: params.data.id,
          positionX: parsed.data.positionX ?? standing.positionX,
          positionZ: parsed.data.positionZ ?? standing.positionZ,
        }], outline, new Map([[params.data.id, standing]]));
        if (invalid.length > 0) return { status: "out-of-bounds" as const, invalid };
      }
      // A guest plan's note changes only from a write that says it was read
      // with the notes (BatchBody.notesIncluded); any other keeps it, or is
      // refused for changing it (lib/guest-plan-notes.ts settledMetadata).
      if (settlesNote && piece?.isPublicPreview === true) {
        const settled = settledMetadata(noteOf(piece.metadata), metadata, undefined);
        if (settled === null) return { status: "note-held" as const };
        updateData["metadata"] = settled.metadata;
      }
      const [updated] = await tx.update(placedObjects)
        .set(updateData)
        .where(eq(placedObjects.id, params.data.id))
        .returning();
      return { status: "updated" as const, updated };
    });
    if (written.status === "not_found") return reply.status(404).send({ error: "Configuration not found", code: "NOT_FOUND" });
    if (written.status === "format_newer") return reply.status(409).send(PLAN_FORMAT_NEWER_REFUSAL);
    if (written.status === "locked") return reply.status(409).send(configLockedBody(written.reviewStatus));
    if (written.status === "piece-not-found") return reply.status(404).send({ error: "Placed object not found", code: "NOT_FOUND" });
    if (written.status === "out-of-bounds") return reply.status(422).send(placementOutOfBoundsBody(written.invalid));
    if (written.status === "note-held") return reply.status(409).send(NOTE_HELD_REFUSAL);

    return { data: written.updated };
  });

  // DELETE /configurations/:configId/objects/:id — owner, hard delete
  server.delete("/:id", { preHandler: [authenticate, requireEditableConfig(db, { paramName: "configId" })] }, async (request, reply) => {
    const params = ObjectIdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid params", code: "VALIDATION_ERROR" });
    }
    const query = RemoveObjectQuery.safeParse(request.query);
    if (!query.success) {
      return reply.status(400).send({ error: "Validation failed", code: "VALIDATION_ERROR", details: query.error.issues });
    }

    const result = await verifyConfigAccess(db, params.data.configId, request.user);
    if ("error" in result) {
      return reply.status(result.status).send({ error: result.error, code: result.code });
    }

    const [existing] = await db.select({ id: placedObjects.id })
      .from(placedObjects)
      .where(and(eq(placedObjects.id, params.data.id), eq(placedObjects.configurationId, params.data.configId)))
      .limit(1);

    if (existing === undefined) {
      return reply.status(404).send({ error: "Placed object not found", code: "NOT_FOUND" });
    }

    const removed = await db.transaction(async (tx) => {
      const lock = await holdEditableRowPlan(tx, params.data.configId, request.user);
      if (lock.status !== "editable") return lock;
      // A guest plan's piece that holds a note goes only with a removal that
      // says it was read with the notes; any other would take the note too.
      if (query.data.notesIncluded !== "true") {
        const piece = await pieceUnderLock(tx, params.data.configId, params.data.id);
        if (piece?.isPublicPreview === true && noteOf(piece.metadata) !== null) return { status: "held-piece-omitted" as const };
      }
      await tx.delete(placedObjects).where(eq(placedObjects.id, params.data.id));
      return { status: "deleted" as const };
    });
    if (removed.status === "not_found") return reply.status(404).send({ error: "Configuration not found", code: "NOT_FOUND" });
    if (removed.status === "format_newer") return reply.status(409).send(PLAN_FORMAT_NEWER_REFUSAL);
    if (removed.status === "locked") return reply.status(409).send(configLockedBody(removed.reviewStatus));
    if (removed.status === "held-piece-omitted") return reply.status(409).send(HELD_PIECE_OMITTED_REFUSAL);

    return reply.status(204).send();
  });

  // POST /configurations/:configId/objects/batch — owner, upsert multiple
  //
  // The layout's saves have an allowance of their own, apart from the hundred
  // a minute most of what a person does draws on, so working in a layout
  // with someone else cannot spend that hundred and nothing else can spend
  // this. 120 a minute is two a second. The planner saves 400 ms after a
  // change and one save at a time, so only someone making a change every
  // half second for a whole minute without a pause would reach it; in a
  // layout two people are changing, a save that meets the other's newer one
  // is sent again, so there one change a second can. Every save
  // is kept whole in the layout's revision log, so each one allowed above
  // what real people need is room for one account to fill that log.
  server.post("/batch", {
    preHandler: [authenticate, requireEditableConfig(db, { paramName: "configId" })],
    config: { rateLimit: { max: 120, timeWindow: "1 minute" } },
  }, async (request, reply) => {
    const params = ConfigIdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid config ID", code: "VALIDATION_ERROR" });
    }

    const parsed = BatchBody.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: "Validation failed", code: "VALIDATION_ERROR", details: parsed.error.issues });
    }

    const result = await verifyConfigAccess(db, params.data.configId, request.user);
    if ("error" in result) {
      return reply.status(result.status).send({ error: result.error, code: result.code });
    }

    // A plan kept as one document is not saved from here. Said before the
    // revision, so nobody is offered a newer version to choose over a plan
    // that cannot be saved from here either way. This answer is only the early
    // one: the write below makes the test itself.
    if (!isRowPlanFormat(result.config.planFormat)) return reply.status(409).send(PLAN_FORMAT_NEWER_REFUSAL);

    if (result.config.revision !== parsed.data.expectedRevision) {
      const change = await loadRevisionChange(db, params.data.configId, result.config.revision,
        { ...revisionDisclosure(request.user, result.config), log: request.log });
      reply.header("ETag", configurationRevisionEtag(result.config.revision));
      return reply.status(409).send(
        revisionConflictBody(parsed.data.expectedRevision, result.config.revision, change),
      );
    }

    // Containment. Batches are atomic: every new or moved piece is judged
    // before the transaction opens, after the revision check (so a stale save
    // answers 409 first), and any failure fails the whole batch with a 422
    // that lists every offending row so the client can highlight them all at
    // once. A piece of this layout re-sent where it stands is not judged again
    // (lib/placement-validation.ts).
    const invalid = await refusedPlacements(db, result.config.spaceId, params.data.configId, parsed.data.objects.map(underIdentity));
    if (invalid === null) {
      return reply.status(500).send({ error: "Space outline missing for configuration", code: "INTERNAL_ERROR" });
    }
    if (invalid.length > 0) {
      return reply.status(422).send(placementOutOfBoundsBody(invalid));
    }

    // Full-sync batch: delete stale + update existing + insert new, all atomic.
    const configId = params.data.configId;

    // A save refused for a guest plan's note has already advanced the
    // revision by then, so its transaction is rolled back and keeps nothing.
    const saveResult = await writeOrRefuse<SignedInSaveOutcome>(db, async (tx, refuse) => {
      const txResults: (typeof placedObjects.$inferSelect)[] = [];

      // A save that will be settled note by note (a guest plan's, not saying
      // it was read with the notes) holds the layout FOR UPDATE first, before
      // it reads the stored notes. The retention pass
      // (services/piece-note-retention.ts) takes the layout FOR KEY SHARE,
      // which the revision advance below (FOR NO KEY UPDATE) does not wait on,
      // so a note the pass took off between this save's read and its write
      // was written back. FOR UPDATE conflicts with FOR KEY SHARE: the pass
      // waits for this save, or this save for the pass, and the note this save
      // reads is the one it writes. Taken first, so this save never holds a
      // weaker lock on the row while it waits for the stronger.
      //
      // So this save takes the layout's row before migration 0058's root lock,
      // which the advance's statement trigger takes, as a submit, a claim and
      // an erasure already do. Planner writes take the root lock shared, so
      // they never wait on one another for it; but a queued exclusive taker of
      // it (the kill switch, a foundry write) can make this save wait behind it
      // for up to deadlock_timeout, which PostgreSQL resolves by reordering its
      // queue. Nothing aborts, and no note is at risk. No cycle forms because
      // the only exclusive holders of the root lock never lock a layout row; if
      // one ever did, the deadlock is answered 409 RETRY (the catch below).
      //
      // The cost: for the rest of this save, any other transaction that
      // inserts or updates a row referencing this layout (a foreign-key check,
      // FOR KEY SHARE) waits behind it. A plan claimed since the access read is
      // locked for nothing.
      if (result.config.isPublicPreview && parsed.data.notesIncluded !== true) {
        await tx.select({ id: configurations.id }).from(configurations)
          .where(eq(configurations.id, configId))
          .for("update");
      }

      const [advanced] = await tx.update(configurations)
        .set({
          revision: sql`${configurations.revision} + 1`,
          updatedAt: new Date(),
        })
        .where(and(
          eq(configurations.id, configId),
          eq(configurations.revision, parsed.data.expectedRevision),
          isNull(configurations.deletedAt),
          editableAtWrite(request.user, result.config.venueId),
          rowPlanAtWrite(),
        ))
        .returning({ revision: configurations.revision, isPublicPreview: configurations.isPublicPreview });

      if (advanced === undefined) {
        // A plan turned into a document plan since the check: named before
        // the lock and the revision, as the check names it.
        if (await planFormatOf(tx, configId) === 2) return { status: "format-newer" as const };
        const [current] = await tx.select({ revision: configurations.revision, reviewStatus: configurations.reviewStatus })
          .from(configurations)
          .where(and(eq(configurations.id, configId), isNull(configurations.deletedAt)))
          .limit(1);
        // A review begun since the check holds the layout: that, not a newer
        // version, is why nothing was saved.
        if (current !== undefined && lockHolds(request.user, result.config.venueId, current.reviewStatus)) {
          return { status: "locked" as const, reviewStatus: current.reviewStatus };
        }
        return {
          status: "conflict" as const,
          currentRevision: current?.revision ?? result.config.revision,
        };
      }

      // A guest plan's notes are taken as sent only from a save that says it
      // was read with them (BatchBody.notesIncluded). The others are read
      // here, under the layout held FOR UPDATE above: no other write lands a
      // note between this read and the batch, and the retention pass cannot
      // take one off. Every other layout's save is taken as sent, as before.
      // A piece sent under an identity that is a row here is that row first.
      const pieces = await ownIdentities(tx, configId, parsed.data.objects);
      const settled: SettledNotes = advanced.isPublicPreview && parsed.data.notesIncluded !== true
        ? await settledNotes(tx, configId, pieces)
        : { pieces, refused: [], omitted: [] };
      // As on the public save: a save that would remove a held note is
      // answered for that first.
      if (settled.omitted.length > 0) return refuse({ status: "held-piece-omitted" });
      if (settled.refused.length > 0) return refuse({ status: "note-held" });
      txResults.push(...await syncPlacedObjectBatch(tx, configId, settled.pieces,
        (identities) => refuse({ status: "identity-taken", identities })));

      await tx.insert(configurationLayoutRevisions).values({
        configurationId: configId,
        revision: advanced.revision,
        source: "authenticated_batch",
        actorUserId: request.user.id,
        payload: {
          objectCount: txResults.length,
          objects: txResults,
        },
      });

      return {
        status: "saved" as const,
        objects: txResults,
        revision: advanced.revision,
      };
    }).catch((error: unknown) => {
      // A deadlock or serialisation failure rolled the whole save back. A
      // declared save takes migration 0058's root lock (its advance's
      // statement trigger) before the layout's row; an undeclared save of a
      // guest plan takes the row first (above), as a submit does. Writes that
      // hold them in opposite orders can deadlock, behind a queued exclusive
      // taker of the root lock; PostgreSQL usually resolves that by reordering
      // its queue, and a deadlock it does not is asked to try again here.
      const pgCode = lockConflictOf(error);
      if (pgCode === null) throw error;
      request.log.warn({ event: "placed_objects.batch.retry", configId, pgCode }, "layout save met a lock conflict");
      return { status: "retry" as const };
    });

    if (saveResult.status === "retry") return reply.status(409).send(RETRY_ANSWER);
    if (saveResult.status === "format-newer") return reply.status(409).send(PLAN_FORMAT_NEWER_REFUSAL);
    if (saveResult.status === "locked") {
      return reply.status(409).send(configLockedBody(saveResult.reviewStatus));
    }
    if (saveResult.status === "note-held") return reply.status(409).send(NOTE_HELD_REFUSAL);
    if (saveResult.status === "held-piece-omitted") return reply.status(409).send(HELD_PIECE_OMITTED_REFUSAL);
    if (saveResult.status === "identity-taken") return reply.status(409).send(identityTakenRefusal(saveResult.identities));
    if (saveResult.status === "conflict") {
      const change = await loadRevisionChange(db, configId, saveResult.currentRevision,
        { ...revisionDisclosure(request.user, result.config), log: request.log });
      reply.header("ETag", configurationRevisionEtag(saveResult.currentRevision));
      return reply.status(409).send(
        revisionConflictBody(parsed.data.expectedRevision, saveResult.currentRevision, change),
      );
    }

    // Commit, then announce: the transaction above has resolved, so an
    // uncommitted write can never be broadcast (live co-editing v1).
    emit(request.log, "layout.changed", {
      configId,
      revision: saveResult.revision,
      actorUserId: request.user.id,
      source: "authenticated_batch",
      at: new Date().toISOString(),
    });
    reply.header("ETag", configurationRevisionEtag(saveResult.revision));
    return { data: { objects: saveResult.objects, revision: saveResult.revision } };
  });
}
