import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { eq, and, inArray, isNull, sql, type SQL } from "drizzle-orm";
import {
  ConfigurationMetadataSchema,
  ConfigurationStatusSchema,
  EventInstructionsSchema,
  LayoutStyleSchema,
  VisibilitySchema,
} from "@omnitwin/types";
import { configurations, spaces, placedObjects } from "../db/schema.js";
import type { Database } from "../db/client.js";
import { authenticate, isPlatformAdmin } from "../middleware/auth.js";
import { configLockedBody, editableAtWrite, lockHolds, requireEditableConfig } from "../middleware/require-editable-config.js";
import { lockConflictOf, RETRY_ANSWER, sqlStateOf } from "../utils/sql-state.js";
import { PaginationQuerySchema, paginate } from "../utils/pagination.js";
import { canAccessResource, canManageVenue } from "../utils/query.js";
import { configurationAnswer } from "../lib/configuration-answer.js";
import { configurationRevisionEtag } from "../lib/configuration-revision.js";
import {
  INSTRUCTIONS_BASE_REQUIRED_BODY,
  INSTRUCTIONS_SAVE_TOO_LATE_BODY,
  INSTRUCTIONS_WRITE_WITHIN_MS,
  instructionsChangedBody,
  mergeInstructions,
  settledInstructions,
  unreadIn,
} from "../lib/event-instructions-merge.js";
import { PLAN_FORMAT_NEWER_REFUSAL, isRowPlanFormat, rowPlanAtWrite } from "../lib/plan-format.js";

// ---------------------------------------------------------------------------
// Zod schemas
//
// `layoutStyle` is the one field sourced from `@omnitwin/types` (LayoutStyleSchema)
// so the API and the shared types package cannot silently diverge on that enum.
// All other request/response shapes are defined locally here — drift between
// local definitions and @omnitwin/types is tracked in the types-source-of-truth
// test. Punch list #13.
// ---------------------------------------------------------------------------

const IdParam = z.object({ id: z.uuid() });

const SummaryIdsQuery = z.object({
  ids: z.string()
    .transform((value) => [...new Set(value.split(","))])
    .pipe(z.array(z.uuid()).min(1).max(100)),
});

const CreateConfigBody = z.object({
  spaceId: z.uuid(),
  venueId: z.uuid(),
  name: z.string().trim().min(1).max(200),
  layoutStyle: LayoutStyleSchema,
  guestCount: z.number().int().nonnegative().default(0),
  isTemplate: z.boolean().default(false),
  visibility: VisibilitySchema.default("private"),
});

const UpdateConfigBody = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  state: ConfigurationStatusSchema.optional(),
  layoutStyle: LayoutStyleSchema.optional(),
  guestCount: z.number().int().nonnegative().optional(),
  visibility: VisibilitySchema.optional(),
  thumbnailUrl: z.string().refine(
    (s) => s.startsWith("data:image/") || /^https?:\/\//.test(s),
    { message: "Must be a data:image/* URL or an https URL" },
  ).nullable().optional(),
  /**
   * Planner-authored context — special instructions, day-of contact,
   * phase deadlines, access notes. Validated against the canonical
   * ConfigurationMetadataSchema which uses passthrough so forward-
   * compatible keys are preserved without breaking existing records.
   * Pass null to clear all instructions.
   */
  metadata: ConfigurationMetadataSchema.nullable().optional(),
  /**
   * The instructions as the Event details sheet opened them, sent beside
   * metadata.instructions (T-935). The save is merged onto the instructions
   * as stored when it writes, field by field, and refused where a field it
   * changed was changed elsewhere too (lib/event-instructions-merge). A save
   * of instructions without it is refused: nothing could tell what it changed.
   */
  instructionsBase: EventInstructionsSchema.optional(),
  /**
   * The collisions a refusal told the person of, sent back with the same save
   * once they have chosen their own over them (T-935). Each is only compared
   * with what the layout holds: changed again since, the save is refused again.
   */
  instructionsToReplace: z.array(z.object({ at: z.string().max(200), stored: z.unknown().optional() })).max(100).optional(),
});

/** The stored instructions as text: what a merged save is merged onto, and checked against when it writes. */
const storedInstructions = sql<string | null>`(${configurations.metadata} -> 'instructions')::text`;

/** How many times a merged save merges again when the instructions change between its read and its write. */
const INSTRUCTIONS_SAVE_ATTEMPTS = 4;

/** A merged save's write that the time left would not allow (T-935). */
const TOO_LATE = Symbol("too late");

/**
 * The metadata a PATCH writes, merged in the UPDATE itself onto the row as it
 * stands. Preserves the .loose() contract declared on ConfigurationMetadataSchema:
 * unknown sibling keys (e.g. a future seatingChart or dietary flags) survive a
 * partial PATCH that only updates `instructions`. Each top-level key it carries
 * replaces the stored one whole. Two saves of different keys at once (Event
 * details' instructions, the planner's gangway review and event kind) once
 * read the same old blob and the later write dropped the other's key. A
 * stored value that is not an object (none is written today: a jsonb 'null' or
 * an array put there from outside the route) starts again from {}, as the old
 * read-and-spread did, instead of `||` wrapping it into an array.
 */
function metadataMergedOntoRow(metadata: Readonly<Record<string, unknown>>): SQL {
  return sql`(case when jsonb_typeof(${configurations.metadata}) = 'object' then ${configurations.metadata} else '{}'::jsonb end) || ${JSON.stringify(metadata)}::jsonb`;
}

// ---------------------------------------------------------------------------
// Plugin
// ---------------------------------------------------------------------------

export async function configurationRoutes(
  server: FastifyInstance,
  opts: {
    db: Database;
    /** How long after reaching the API a merged Event details save may still write; INSTRUCTIONS_WRITE_WITHIN_MS but in a test. */
    instructionsWriteWithinMs?: number;
  },
): Promise<void> {
  const { db } = opts;
  const writeWithinMs = opts.instructionsWriteWithinMs ?? INSTRUCTIONS_WRITE_WITHIN_MS;
  // When each PATCH reached the API, by this process's monotonic clock. Fastify's
  // own reply.elapsedTime is no help: it reads 0 on a server that does not log
  // requests, unless the route has an onResponse hook or a handler timeout.
  const arrivals = new WeakMap<FastifyRequest, number>();

  // GET /configurations — authenticated, filtered by role
  server.get("/", { preHandler: [authenticate] }, async (request, reply) => {
    const pq = PaginationQuerySchema.safeParse(request.query);
    if (!pq.success) {
      return reply.status(400).send({ error: "Invalid pagination", code: "VALIDATION_ERROR" });
    }

    const user = request.user;
    let whereClause;

    if (isPlatformAdmin(user)) {
      // Venviewer platform admin sees all non-deleted configurations
      whereClause = isNull(configurations.deletedAt);
    } else if (user.venueId !== null && canManageVenue(user, user.venueId)) {
      // Everyone who works the venue's floor sees that venue's configurations
      whereClause = and(
        eq(configurations.venueId, user.venueId),
        isNull(configurations.deletedAt),
      );
    } else {
      // Everyone else sees only their own
      whereClause = and(
        eq(configurations.userId, user.id),
        isNull(configurations.deletedAt),
      );
    }

    const [countResult] = await db.select({ count: sql<number>`count(*)::int` })
      .from(configurations)
      .where(whereClause);

    const total = countResult?.count ?? 0;

    const rows = await db.select()
      .from(configurations)
      .where(whereClause)
      .limit(pq.data.limit)
      .offset(pq.data.offset)
      .orderBy(configurations.updatedAt);

    return paginate(rows.map(configurationAnswer), total, pq.data);
  });

  // GET /configurations/summaries?ids=a,b — name and room of up to 100 layouts
  // in one read, for event-linked layout choices that previously fetched each
  // whole layout (objects and thumbnail). The access rule is GET /:id's; ids
  // that are missing, deleted or not permitted are omitted alike.
  server.get("/summaries", { preHandler: [authenticate] }, async (request, reply) => {
    const query = SummaryIdsQuery.safeParse(request.query);
    if (!query.success) {
      return reply.status(400).send({ error: "Invalid configuration ids", code: "VALIDATION_ERROR", details: query.error.issues });
    }

    const rows = await db.select({
      id: configurations.id,
      name: configurations.name,
      spaceId: configurations.spaceId,
      venueId: configurations.venueId,
      userId: configurations.userId,
    })
      .from(configurations)
      .where(and(inArray(configurations.id, query.data.ids), isNull(configurations.deletedAt)));

    const byId = new Map(rows.map((row) => [row.id, row]));
    const data = query.data.ids.flatMap((id) => {
      const row = byId.get(id);
      return row !== undefined && canAccessResource(request.user, row.userId, row.venueId)
        ? [{ id: row.id, name: row.name, spaceId: row.spaceId, venueId: row.venueId }]
        : [];
    });
    return { data };
  });

  // GET /configurations/:id — authenticated, owner/venue-admin/admin
  //
  // Reading a layout whole has an allowance of its own, apart from the
  // hundred a minute most of what a person does draws on. The planner
  // reads the layout when it opens it, once for the saves of others in it
  // that it has not seen, and when its own save meets a newer revision. 180
  // a minute is three colleagues each saving once a second; every read above
  // what real people need is a whole layout more for one account to pull.
  // No HEAD beside it: the framework would register one as a route of its
  // own, which the limiter gives another 180 of its own, and nothing asks it.
  server.get("/:id", {
    preHandler: [authenticate],
    exposeHeadRoute: false,
    config: { rateLimit: { max: 180, timeWindow: "1 minute" } },
  }, async (request, reply) => {
    const params = IdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid ID", code: "VALIDATION_ERROR" });
    }

    const [config] = await db.select()
      .from(configurations)
      .where(and(eq(configurations.id, params.data.id), isNull(configurations.deletedAt)))
      .limit(1);

    if (config === undefined) {
      return reply.status(404).send({ error: "Configuration not found", code: "NOT_FOUND" });
    }

    if (!canAccessResource(request.user, config.userId, config.venueId)) {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }

    // Include placed objects (same as public GET)
    const objects = await db.select()
      .from(placedObjects)
      .where(eq(placedObjects.configurationId, params.data.id))
      .orderBy(placedObjects.sortOrder);

    reply.header("ETag", configurationRevisionEtag(config.revision));
    return { data: { ...configurationAnswer(config), objects } };
  });

  // POST /configurations — authenticated
  server.post("/", { preHandler: [authenticate] }, async (request, reply) => {
    const parsed = CreateConfigBody.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: "Validation failed", code: "VALIDATION_ERROR", details: parsed.error.issues });
    }

    // Verify space exists and derive venueId from it (don't trust client-supplied venueId)
    const [space] = await db.select({ id: spaces.id, venueId: spaces.venueId })
      .from(spaces)
      .where(and(eq(spaces.id, parsed.data.spaceId), isNull(spaces.deletedAt)))
      .limit(1);

    if (space === undefined) {
      return reply.status(404).send({ error: "Space not found", code: "NOT_FOUND" });
    }

    const [config] = await db.insert(configurations).values({
      spaceId: parsed.data.spaceId,
      venueId: space.venueId,
      userId: request.user.id,
      name: parsed.data.name,
      layoutStyle: parsed.data.layoutStyle,
      guestCount: parsed.data.guestCount,
      isTemplate: parsed.data.isTemplate,
      visibility: parsed.data.visibility,
    }).returning();

    if (config === undefined) {
      return reply.status(500).send({ error: "Insert returned no row", code: "INSERT_FAILED" });
    }

    reply.header("ETag", configurationRevisionEtag(config.revision));
    return reply.status(201).send({ data: configurationAnswer(config) });
  });

  // PATCH /configurations/:id — owner or admin
  // Blocked by requireEditableConfig when the config is in a
  // submitted/under_review/approved review state (except for admin),
  // to preserve the snapshot-immutability invariant of the approval
  // workflow. See packages/api/src/middleware/require-editable-config.ts.
  //
  // A plan kept as one document (lib/plan-format.ts) holds its guest count in
  // that document, so a PATCH that carries one is refused for such a plan, in
  // the write itself. Everything else here is the plan's own row's either way.
  server.patch("/:id", {
    // When the request reached the API, before its body was read or its sender
    // signed in: a merged save's time is counted from here (T-935).
    onRequest: (request, _reply, done) => { arrivals.set(request, performance.now()); done(); },
    preHandler: [authenticate, requireEditableConfig(db, { paramName: "id" })],
  }, async (request, reply) => {
    const params = IdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid ID", code: "VALIDATION_ERROR" });
    }

    const parsed = UpdateConfigBody.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: "Validation failed", code: "VALIDATION_ERROR", details: parsed.error.issues });
    }

    // Event details' instructions are merged onto what is stored, from the
    // copy the sheet opened with (T-935). Without that copy nothing can tell
    // what this save changed, and taken whole it would put back anything
    // saved since: an open page from before the base existed is told to reload.
    const sentMetadata = parsed.data.metadata;
    const sentInstructions = sentMetadata?.instructions;
    const instructionsBase = parsed.data.instructionsBase;
    const merging = sentMetadata === undefined || sentMetadata === null || sentInstructions === undefined || instructionsBase === undefined
      ? null
      : { metadata: sentMetadata, mine: sentInstructions, base: instructionsBase, toReplace: parsed.data.instructionsToReplace };

    // Only what the checks and a merged save read; the response is the
    // UPDATE's own RETURNING row. Skipping thumbnail_url keeps a metadata save
    // from reading the stored data URL twice.
    const [config] = await db.select({
      userId: configurations.userId,
      venueId: configurations.venueId,
      planFormat: configurations.planFormat,
      reviewStatus: configurations.reviewStatus,
      instructions: storedInstructions,
    })
      .from(configurations)
      .where(and(eq(configurations.id, params.data.id), isNull(configurations.deletedAt)))
      .limit(1);

    if (config === undefined) {
      return reply.status(404).send({ error: "Configuration not found", code: "NOT_FOUND" });
    }

    if (!canAccessResource(request.user, config.userId, config.venueId)) {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }
    // What refuses a plan kept as one document, in the order the write names it below: a guest count, which is saved
    // there and not here, then the review that holds the plan, which requireEditableConfig leaves to this route. Both
    // before the instructions: nobody is sent to reload, or to choose between two texts, for a save refused either way.
    if (!isRowPlanFormat(config.planFormat)) {
      if (parsed.data.guestCount !== undefined) return reply.status(409).send(PLAN_FORMAT_NEWER_REFUSAL);
      if (lockHolds(request.user, config.venueId, config.reviewStatus)) return reply.status(409).send(configLockedBody(config.reviewStatus));
    }
    if (sentInstructions !== undefined && instructionsBase === undefined) return reply.status(428).send(INSTRUCTIONS_BASE_REQUIRED_BODY);

    const updateData: Record<string, unknown> = { updatedAt: new Date() };
    if (parsed.data.name !== undefined) updateData["name"] = parsed.data.name;
    if (parsed.data.state !== undefined) {
      updateData["state"] = parsed.data.state;
      if (parsed.data.state === "published") updateData["publishedAt"] = new Date();
    }
    if (parsed.data.layoutStyle !== undefined) updateData["layoutStyle"] = parsed.data.layoutStyle;
    if (parsed.data.guestCount !== undefined) updateData["guestCount"] = parsed.data.guestCount;
    if (parsed.data.visibility !== undefined) updateData["visibility"] = parsed.data.visibility;
    if (parsed.data.thumbnailUrl !== undefined) updateData["thumbnailUrl"] = parsed.data.thumbnailUrl;
    // Null clears the column outright (SQL NULL).
    if (sentMetadata !== undefined) updateData["metadata"] = sentMetadata === null ? null : metadataMergedOntoRow(sentMetadata);

    // A merged save is merged onto the instructions it read, and written only
    // while the row still holds exactly those: the UPDATE re-checks its
    // condition on the row as it stands once any write it waited for commits.
    // Changed in between (another sheet's save, the allergy note's retention
    // date, a person's erasure), the save reads them again and merges again.
    // It writes within INSTRUCTIONS_WRITE_WITHIN_MS of reaching the API or not at
    // all: each write is given no more than the time left, a wait for the row's
    // lock included, and none is begun once it has run out.
    let seen = config.instructions;
    for (let attempt = 1; attempt <= INSTRUCTIONS_SAVE_ATTEMPTS; attempt += 1) {
      if (merging !== null) {
        const stored: unknown = seen === null ? undefined : JSON.parse(seen);
        const merge = mergeInstructions(merging.base, merging.mine, settledInstructions(stored), merging.toReplace, unreadIn(stored));
        if (merge.kind === "conflict") return reply.status(409).send(instructionsChangedBody(merge));
        updateData["metadata"] = metadataMergedOntoRow({ ...merging.metadata, instructions: merge.stored });
      }

      const where = and(
        eq(configurations.id, params.data.id),
        isNull(configurations.deletedAt),
        editableAtWrite(request.user, config.venueId),
        parsed.data.guestCount === undefined ? undefined : rowPlanAtWrite(),
        merging === null ? undefined : sql`${storedInstructions} is not distinct from ${seen}`,
      );
      const update = (on: Pick<Database, "update">) => on.update(configurations).set(updateData).where(where).returning();
      const rows = await (merging === null
        ? update(db)
        : db.transaction(async (tx) => {
          // Counted once the connection is in hand: the database ends the write, and the transaction with it, when the
          // time left runs out.
          const left = Math.floor(writeWithinMs - (performance.now() - (arrivals.get(request) ?? Number.NEGATIVE_INFINITY)));
          if (left <= 0) return TOO_LATE;
          await tx.execute(sql`select set_config('statement_timeout', ${String(left)}, true)`);
          return update(tx);
        }))
        .catch((error: unknown) => {
          // Ended for running out of time: nothing was written.
          if (merging !== null && sqlStateOf(error) === "57014") return TOO_LATE;
          // A deadlock with a submit (it locks the row before migration 0058's
          // global lock, which this write takes first): nothing was written.
          const pgCode = lockConflictOf(error);
          if (pgCode === null) throw error;
          request.log.warn({ event: "configurations.patch.retry", configId: params.data.id, pgCode }, "layout write met a lock conflict");
          return null;
        });
      if (rows === TOO_LATE) return reply.status(503).send(INSTRUCTIONS_SAVE_TOO_LATE_BODY);
      if (rows === null) return reply.status(409).send(RETRY_ANSWER);
      const [updated] = rows;
      if (updated !== undefined) {
        reply.header("ETag", configurationRevisionEtag(updated.revision));
        return { data: configurationAnswer(updated) };
      }

      // A review begun since the check holds the layout, or it is gone, or
      // (a merged save) its instructions changed since they were read: merge
      // again. Otherwise its review moved on and back while this saved: try again.
      // A guest count sent for a plan kept as one document is refused for that,
      // named before the lock: it could not be saved here after the review either.
      const [now] = await db.select({ reviewStatus: configurations.reviewStatus, instructions: storedInstructions, planFormat: configurations.planFormat })
        .from(configurations)
        .where(and(eq(configurations.id, params.data.id), isNull(configurations.deletedAt)))
        .limit(1);
      if (now === undefined) return reply.status(404).send({ error: "Configuration not found", code: "NOT_FOUND" });
      if (parsed.data.guestCount !== undefined && !isRowPlanFormat(now.planFormat)) return reply.status(409).send(PLAN_FORMAT_NEWER_REFUSAL);
      if (lockHolds(request.user, config.venueId, now.reviewStatus)) return reply.status(409).send(configLockedBody(now.reviewStatus));
      if (merging === null || now.instructions === seen) return reply.status(409).send(RETRY_ANSWER);
      seen = now.instructions;
    }
    return reply.status(409).send(RETRY_ANSWER);
  });

  // DELETE /configurations/:id — owner or admin, soft delete
  server.delete("/:id", { preHandler: [authenticate] }, async (request, reply) => {
    const params = IdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid ID", code: "VALIDATION_ERROR" });
    }

    const [config] = await db.select({ userId: configurations.userId, venueId: configurations.venueId })
      .from(configurations)
      .where(and(eq(configurations.id, params.data.id), isNull(configurations.deletedAt)))
      .limit(1);

    if (config === undefined) {
      return reply.status(404).send({ error: "Configuration not found", code: "NOT_FOUND" });
    }

    if (!canAccessResource(request.user, config.userId, config.venueId)) {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }

    await db.update(configurations)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(eq(configurations.id, params.data.id));

    return reply.status(204).send();
  });
}
