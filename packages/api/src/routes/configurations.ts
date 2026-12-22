import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { eq, and, inArray, isNull, sql } from "drizzle-orm";
import {
  ConfigurationMetadataSchema,
  ConfigurationStatusSchema,
  LayoutStyleSchema,
  VisibilitySchema,
} from "@omnitwin/types";
import { configurations, spaces, placedObjects } from "../db/schema.js";
import type { Database } from "../db/client.js";
import { authenticate, isPlatformAdmin } from "../middleware/auth.js";
import { configLockedBody, editableAtWrite, lockHolds, requireEditableConfig } from "../middleware/require-editable-config.js";
import { lockConflictOf, RETRY_ANSWER } from "../utils/sql-state.js";
import { PaginationQuerySchema, paginate } from "../utils/pagination.js";
import { canAccessResource, canManageVenue } from "../utils/query.js";
import { configurationAnswer } from "../lib/configuration-answer.js";
import { configurationRevisionEtag } from "../lib/configuration-revision.js";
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
});

// ---------------------------------------------------------------------------
// Plugin
// ---------------------------------------------------------------------------

export async function configurationRoutes(
  server: FastifyInstance,
  opts: { db: Database },
): Promise<void> {
  const { db } = opts;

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
  server.get("/:id", { preHandler: [authenticate] }, async (request, reply) => {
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

    // Only what the access check reads; the response is the UPDATE's own
    // RETURNING row. Skipping thumbnail_url keeps a metadata save from reading
    // the stored data URL twice.
    const [config] = await db.select({
      userId: configurations.userId,
      venueId: configurations.venueId,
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
    if (parsed.data.metadata !== undefined) {
      // Preserve the .loose() contract declared on ConfigurationMetadataSchema:
      // unknown sibling keys (e.g. a future seatingChart or dietary flags) must
      // survive a partial PATCH that only updates `instructions`. Null clears the
      // column outright (SQL NULL); an object merges onto the stored blob
      // shallowly, each top-level key it carries replacing the stored one whole.
      // The merge happens in the UPDATE itself, on the row as it stands: two
      // saves of different keys at once (Event details' instructions, the
      // planner's gangway review and event kind) once read the same old blob
      // and the later write dropped the other's key. A stored value that is not
      // an object (none is written today: a jsonb 'null' or an array put there
      // from outside the route) starts again from {}, as the old read-and-spread
      // did, instead of `||` wrapping it into an array.
      updateData["metadata"] = parsed.data.metadata === null
        ? null
        : sql`(case when jsonb_typeof(${configurations.metadata}) = 'object' then ${configurations.metadata} else '{}'::jsonb end) || ${JSON.stringify(parsed.data.metadata)}::jsonb`;
    }

    const rows = await db.update(configurations)
      .set(updateData)
      .where(and(
        eq(configurations.id, params.data.id),
        isNull(configurations.deletedAt),
        editableAtWrite(request.user, config.venueId),
        parsed.data.guestCount === undefined ? undefined : rowPlanAtWrite(),
      ))
      .returning()
      .catch((error: unknown) => {
        // A deadlock with a submit (it locks the row before migration 0058's
        // global lock, which this write takes first): nothing was written.
        const pgCode = lockConflictOf(error);
        if (pgCode === null) throw error;
        request.log.warn({ event: "configurations.patch.retry", configId: params.data.id, pgCode }, "layout write met a lock conflict");
        return null;
      });
    if (rows === null) return reply.status(409).send(RETRY_ANSWER);
    const [updated] = rows;

    if (updated === undefined) {
      // A review begun since the check holds the layout, or it is gone (or
      // its review moved on and back while this saved: try again). A guest
      // count sent for a plan kept as one document is refused for that, named
      // before the lock: it could not be saved here after the review either.
      const [now] = await db.select({ reviewStatus: configurations.reviewStatus, planFormat: configurations.planFormat })
        .from(configurations)
        .where(and(eq(configurations.id, params.data.id), isNull(configurations.deletedAt)))
        .limit(1);
      if (now === undefined) return reply.status(404).send({ error: "Configuration not found", code: "NOT_FOUND" });
      if (parsed.data.guestCount !== undefined && !isRowPlanFormat(now.planFormat)) return reply.status(409).send(PLAN_FORMAT_NEWER_REFUSAL);
      return reply.status(409).send(lockHolds(request.user, config.venueId, now.reviewStatus)
        ? configLockedBody(now.reviewStatus) : RETRY_ANSWER);
    }
    reply.header("ETag", configurationRevisionEtag(updated.revision));
    return { data: configurationAnswer(updated) };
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
