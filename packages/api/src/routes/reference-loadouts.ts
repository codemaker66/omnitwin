import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { eq, and, isNull, sql } from "drizzle-orm";
import { referenceLoadouts, referencePhotos, files, spaces, venues } from "../db/schema.js";
import type { Database } from "../db/client.js";
import { authenticate } from "../middleware/auth.js";
import { canManageVenue } from "../utils/query.js";
import { outerColumn } from "../utils/outer-column.js";
import type { Env } from "../env.js";
import { readUrlForUpload } from "./uploads.js";

// ---------------------------------------------------------------------------
// Zod schemas
// ---------------------------------------------------------------------------

const SpaceParams = z.object({ venueId: z.uuid(), spaceId: z.uuid() });
const LoadoutParams = z.object({ venueId: z.uuid(), spaceId: z.uuid(), id: z.uuid() });

const CreateLoadoutBody = z.object({
  /** Made by the page, so that the same press sent again is the same loadout. */
  id: z.uuid().optional(),
  name: z.string().trim().min(1).max(500),
  description: z.string().max(2000).nullable().optional(),
});

const UpdateLoadoutBody = z.object({
  name: z.string().trim().min(1).max(500).optional(),
  description: z.string().max(2000).nullable().optional(),
});

// ---------------------------------------------------------------------------
// Plugin — loadout CRUD
//
// Loadout photos are private venue uploads, so every read is for the venue's
// own staff: anonymous callers and other venues get 401/403 before any row
// is read, and each photo is served through a short-lived signed URL.
// ---------------------------------------------------------------------------

export async function referenceLoadoutRoutes(
  server: FastifyInstance,
  opts: { db: Database; env: Env },
): Promise<void> {
  const { db, env } = opts;

  // GET / — venue staff, list loadouts for a space with photo count + cover.
  // Loadout photos are private venue uploads, so their keys are read only by
  // those who manage the venue.
  server.get("/", { preHandler: [authenticate] }, async (request, reply) => {
    const params = SpaceParams.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid params", code: "VALIDATION_ERROR" });
    }

    if (!canManageVenue(request.user, params.data.venueId)) {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }

    // Verify venue and space are active — prevents leaking child data for soft-deleted parents
    const [venue] = await db.select({ id: venues.id }).from(venues)
      .where(and(eq(venues.id, params.data.venueId), isNull(venues.deletedAt)))
      .limit(1);
    if (venue === undefined) {
      return reply.status(404).send({ error: "Venue not found", code: "NOT_FOUND" });
    }
    const [space] = await db.select({ id: spaces.id }).from(spaces)
      .where(and(eq(spaces.id, params.data.spaceId), eq(spaces.venueId, params.data.venueId), isNull(spaces.deletedAt)))
      .limit(1);
    if (space === undefined) {
      return reply.status(404).send({ error: "Space not found", code: "NOT_FOUND" });
    }

    // Count and cover only the photos the detail read will show: files
    // uploaded into this loadout's own scope. The outer row is named in full
    // because Drizzle renders ${referenceLoadouts.id} in a select list as a
    // bare "id", which inside these subqueries means rp.id or f.id instead.
    const rows = await db.select({
      id: referenceLoadouts.id,
      name: referenceLoadouts.name,
      description: referenceLoadouts.description,
      createdAt: referenceLoadouts.createdAt,
      // Only photos uploaded into this loadout's own scope count or cover it;
      // the outer row is named in full (outerColumn) inside each subquery.
      photoCount: sql<number>`(SELECT count(*)::int FROM reference_photos rp JOIN files f ON f.id = rp.file_id AND f.context = 'loadout' AND f.context_id = ${outerColumn(referenceLoadouts.id)} WHERE rp.loadout_id = ${outerColumn(referenceLoadouts.id)})`,
      coverFileKey: sql<string | null>`(SELECT f.file_key FROM reference_photos rp JOIN files f ON f.id = rp.file_id AND f.context = 'loadout' AND f.context_id = ${outerColumn(referenceLoadouts.id)} WHERE rp.loadout_id = ${outerColumn(referenceLoadouts.id)} ORDER BY rp.sort_order, rp.created_at, rp.id LIMIT 1)`,
    })
      .from(referenceLoadouts)
      .where(and(
        eq(referenceLoadouts.spaceId, params.data.spaceId),
        eq(referenceLoadouts.venueId, params.data.venueId),
        isNull(referenceLoadouts.deletedAt),
      ))
      .orderBy(referenceLoadouts.createdAt);

    // Staff-only data with private file keys: no shared cache keeps it.
    reply.header("Cache-Control", "private, no-store");
    return { data: rows };
  });

  // GET /:id — venue staff, single loadout with all photos
  server.get("/:id", { preHandler: [authenticate] }, async (request, reply) => {
    const params = LoadoutParams.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid params", code: "VALIDATION_ERROR" });
    }

    if (!canManageVenue(request.user, params.data.venueId)) {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }

    // Verify venue and space are active
    const [venue] = await db.select({ id: venues.id }).from(venues)
      .where(and(eq(venues.id, params.data.venueId), isNull(venues.deletedAt)))
      .limit(1);
    if (venue === undefined) {
      return reply.status(404).send({ error: "Venue not found", code: "NOT_FOUND" });
    }
    const [space] = await db.select({ id: spaces.id }).from(spaces)
      .where(and(eq(spaces.id, params.data.spaceId), eq(spaces.venueId, params.data.venueId), isNull(spaces.deletedAt)))
      .limit(1);
    if (space === undefined) {
      return reply.status(404).send({ error: "Space not found", code: "NOT_FOUND" });
    }

    const [loadout] = await db.select()
      .from(referenceLoadouts)
      .where(and(
        eq(referenceLoadouts.id, params.data.id),
        eq(referenceLoadouts.venueId, params.data.venueId),
        eq(referenceLoadouts.spaceId, params.data.spaceId),
        isNull(referenceLoadouts.deletedAt),
      ))
      .limit(1);

    if (loadout === undefined) {
      return reply.status(404).send({ error: "Loadout not found", code: "NOT_FOUND" });
    }

    // Only files uploaded to this loadout's own scope are signed, whatever a
    // reference_photos row points at.
    const rows = await db.select({
      id: referencePhotos.id,
      fileId: referencePhotos.fileId,
      caption: referencePhotos.caption,
      sortOrder: referencePhotos.sortOrder,
      fileKey: files.fileKey,
      filename: files.filename,
      contentType: files.contentType,
      visibility: files.visibility,
    })
      .from(referencePhotos)
      .innerJoin(files, and(
        eq(referencePhotos.fileId, files.id),
        eq(files.context, "loadout"),
        eq(files.contextId, params.data.id),
      ))
      .where(eq(referencePhotos.loadoutId, params.data.id))
      .orderBy(referencePhotos.sortOrder, referencePhotos.createdAt, referencePhotos.id);

    const photos = await Promise.all(rows.map(async ({ visibility, ...photo }) => ({
      ...photo,
      readUrl: await readUrlForUpload(env, photo.fileKey, visibility === "public" ? "public" : "private"),
    })));

    // The body carries live signed URLs: no shared or browser cache may keep it.
    reply.header("Cache-Control", "private, no-store");
    return { data: { ...loadout, photos } };
  });

  // POST / — hallkeeper or admin
  server.post("/", { preHandler: [authenticate] }, async (request, reply) => {
    const params = SpaceParams.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid params", code: "VALIDATION_ERROR" });
    }

    if (!canManageVenue(request.user, params.data.venueId)) {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }

    const parsed = CreateLoadoutBody.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: "Validation failed", code: "VALIDATION_ERROR", details: parsed.error.issues });
    }

    // Verify space belongs to the URL venue (prevents cross-venue mismatches)
    const [space] = await db.select({ id: spaces.id }).from(spaces)
      .where(and(eq(spaces.id, params.data.spaceId), eq(spaces.venueId, params.data.venueId), isNull(spaces.deletedAt)))
      .limit(1);
    if (space === undefined) {
      return reply.status(404).send({ error: "Space not found in this venue", code: "NOT_FOUND" });
    }

    const [loadout] = await db.insert(referenceLoadouts).values({
      ...(parsed.data.id === undefined ? {} : { id: parsed.data.id }),
      spaceId: params.data.spaceId,
      venueId: params.data.venueId,
      name: parsed.data.name,
      description: parsed.data.description ?? null,
      createdBy: request.user.id,
    }).onConflictDoNothing({ target: referenceLoadouts.id }).returning();
    if (loadout !== undefined) return reply.status(201).send({ data: loadout });

    // Only an id the page made can meet one that is there. The same press again, its first answer lost, is answered with
    // the loadout it made, as it stands now.
    const [held] = parsed.data.id === undefined ? []
      : await db.select().from(referenceLoadouts).where(eq(referenceLoadouts.id, parsed.data.id)).limit(1);
    if (held === undefined || held.venueId !== params.data.venueId || held.spaceId !== params.data.spaceId) {
      return reply.status(409).send({ error: "This loadout could not be made. Try again.", code: "LOADOUT_ID_TAKEN" });
    }
    if (held.deletedAt !== null) {
      return reply.status(409).send({ error: "This loadout was made, and has been deleted since. Create makes it again.", code: "LOADOUT_DELETED" });
    }
    return reply.send({ data: held });
  });

  // PATCH /:id — hallkeeper or admin
  server.patch("/:id", { preHandler: [authenticate] }, async (request, reply) => {
    const params = LoadoutParams.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid params", code: "VALIDATION_ERROR" });
    }

    if (!canManageVenue(request.user, params.data.venueId)) {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }

    const parsed = UpdateLoadoutBody.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: "Validation failed", code: "VALIDATION_ERROR", details: parsed.error.issues });
    }

    // Verify loadout belongs to the URL venue and space (prevents cross-venue mutation)
    const [existing] = await db.select().from(referenceLoadouts)
      .where(and(
        eq(referenceLoadouts.id, params.data.id),
        eq(referenceLoadouts.venueId, params.data.venueId),
        eq(referenceLoadouts.spaceId, params.data.spaceId),
        isNull(referenceLoadouts.deletedAt),
      ))
      .limit(1);
    if (existing === undefined) {
      return reply.status(404).send({ error: "Loadout not found", code: "NOT_FOUND" });
    }

    const updateData: Record<string, unknown> = { updatedAt: new Date() };
    if (parsed.data.name !== undefined) updateData["name"] = parsed.data.name;
    if (parsed.data.description !== undefined) updateData["description"] = parsed.data.description;

    const [updated] = await db.update(referenceLoadouts)
      .set(updateData)
      .where(eq(referenceLoadouts.id, params.data.id))
      .returning();

    return { data: updated };
  });

  // DELETE /:id — hallkeeper or admin, soft delete
  server.delete("/:id", { preHandler: [authenticate] }, async (request, reply) => {
    const params = LoadoutParams.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid params", code: "VALIDATION_ERROR" });
    }

    if (!canManageVenue(request.user, params.data.venueId)) {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }

    // Verify loadout belongs to the URL venue and space
    const [existing] = await db.select().from(referenceLoadouts)
      .where(and(
        eq(referenceLoadouts.id, params.data.id),
        eq(referenceLoadouts.venueId, params.data.venueId),
        eq(referenceLoadouts.spaceId, params.data.spaceId),
        isNull(referenceLoadouts.deletedAt),
      ))
      .limit(1);
    if (existing === undefined) {
      return reply.status(404).send({ error: "Loadout not found", code: "NOT_FOUND" });
    }

    await db.update(referenceLoadouts)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(eq(referenceLoadouts.id, params.data.id));

    return reply.status(204).send();
  });
}
