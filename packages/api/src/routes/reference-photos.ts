import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { eq, and, isNull } from "drizzle-orm";
import { referencePhotos, referenceLoadouts, files } from "../db/schema.js";
import type { Database } from "../db/client.js";
import { authenticate, type JwtUser } from "../middleware/auth.js";
import { canManageVenue } from "../utils/query.js";
import { sql } from "drizzle-orm";

// ---------------------------------------------------------------------------
// Zod schemas
// ---------------------------------------------------------------------------

const LoadoutIdParam = z.object({ loadoutId: z.uuid() });
const PhotoIdParam = z.object({ loadoutId: z.uuid(), id: z.uuid() });

const AddPhotoBody = z.object({
  fileId: z.uuid(),
  caption: z.string().max(500).nullable().optional(),
  sortOrder: z.number().int().nonnegative().optional(),
});

const UpdatePhotoBody = z.object({
  caption: z.string().max(500).nullable().optional(),
  sortOrder: z.number().int().nonnegative().optional(),
}).refine(
  (data) => data.caption !== undefined || data.sortOrder !== undefined,
  { message: "At least one field (caption or sortOrder) must be provided" },
);

const ReorderBody = z.object({
  // A loadout's photos; far above any loadout's count, it refuses a body
  // built to make the parser work (one issue per element when unbounded).
  photoIds: z.array(z.uuid()).min(1).max(500),
}).refine(
  (data) => new Set(data.photoIds).size === data.photoIds.length,
  { message: "photoIds must not contain duplicates" },
);

// ---------------------------------------------------------------------------
// Helper: verify loadout access
// ---------------------------------------------------------------------------

async function verifyLoadoutAccess(
  db: Database,
  loadoutId: string,
  user: JwtUser,
): Promise<{ venueId: string } | { error: string; code: string; status: number }> {
  const [loadout] = await db.select({ venueId: referenceLoadouts.venueId })
    .from(referenceLoadouts)
    .where(and(eq(referenceLoadouts.id, loadoutId), isNull(referenceLoadouts.deletedAt)))
    .limit(1);

  if (loadout === undefined) {
    return { error: "Loadout not found", code: "NOT_FOUND", status: 404 };
  }

  if (!canManageVenue(user, loadout.venueId)) {
    return { error: "Insufficient permissions", code: "FORBIDDEN", status: 403 };
  }

  return { venueId: loadout.venueId };
}

/**
 * A loadout's photos with the detail read's photo fields (GET
 * /venues/:venueId/spaces/:spaceId/loadouts/:id): each with its file's key,
 * name and type, but without the detail read's signed readUrl; the web reads
 * the detail again after every write to draw the pictures. Every write below
 * answers in this shape. They used to answer with the bare reference_photos
 * row, which the web could not read, so a photo that had been linked,
 * captioned or moved was reported as a failure and a retry linked it twice.
 */
function photosAsRead(db: Pick<Database, "select">, loadoutId: string, photoId?: string) {
  return db.select({
    id: referencePhotos.id,
    fileId: referencePhotos.fileId,
    caption: referencePhotos.caption,
    sortOrder: referencePhotos.sortOrder,
    fileKey: files.fileKey,
    filename: files.filename,
    contentType: files.contentType,
  })
    .from(referencePhotos)
    .innerJoin(files, eq(referencePhotos.fileId, files.id))
    .where(photoId === undefined
      ? eq(referencePhotos.loadoutId, loadoutId)
      : and(eq(referencePhotos.loadoutId, loadoutId), eq(referencePhotos.id, photoId)))
    // Two added at once before today may share a place: the earlier comes first.
    .orderBy(referencePhotos.sortOrder, referencePhotos.createdAt, referencePhotos.id);
}

// ---------------------------------------------------------------------------
// Plugin
// ---------------------------------------------------------------------------

export async function referencePhotoRoutes(
  server: FastifyInstance,
  opts: { db: Database },
): Promise<void> {
  const { db } = opts;

  // POST /loadouts/:loadoutId/photos — add photo to loadout
  server.post("/", { preHandler: [authenticate] }, async (request, reply) => {
    const params = LoadoutIdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid params", code: "VALIDATION_ERROR" });
    }

    const parsed = AddPhotoBody.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: "Validation failed", code: "VALIDATION_ERROR", details: parsed.error.issues });
    }

    const access = await verifyLoadoutAccess(db, params.data.loadoutId, request.user);
    if ("error" in access) {
      return reply.status(access.status).send({ error: access.error, code: access.code });
    }

    // Verify the fileId exists and belongs to this loadout's context
    const [file] = await db.select({ id: files.id }).from(files)
      .where(and(
        eq(files.id, parsed.data.fileId),
        eq(files.context, "loadout"),
        eq(files.contextId, params.data.loadoutId),
      ))
      .limit(1);
    if (file === undefined) {
      return reply.status(400).send({ error: "File not found or does not belong to this loadout", code: "VALIDATION_ERROR" });
    }

    // The loadout is held while its next place is worked out and taken, so two
    // photos added at once (the web sends every chosen file together) get two
    // places, not the same one.
    // The answer is read on the photo's own connection before it commits. Read
    // after, it could be refused in a full pool: the photo stood but was
    // answered 503, and sending it again added it twice.
    const { linked, added } = await db.transaction(async (tx) => {
      await tx.select({ id: referenceLoadouts.id }).from(referenceLoadouts)
        .where(eq(referenceLoadouts.id, params.data.loadoutId)).for("no key update");
      // Every upload is a file of its own, so one that is on the loadout
      // already is the same press sent again, its first answer lost: it is
      // answered with the photo it is, never added a second time.
      const [standing] = await tx.select({ id: referencePhotos.id }).from(referencePhotos)
        .where(and(eq(referencePhotos.loadoutId, params.data.loadoutId), eq(referencePhotos.fileId, parsed.data.fileId)))
        .orderBy(referencePhotos.sortOrder, referencePhotos.createdAt, referencePhotos.id)
        .limit(1);
      if (standing !== undefined) {
        const [photo] = await photosAsRead(tx, params.data.loadoutId, standing.id);
        return { linked: photo, added: false };
      }
      let sortOrder = parsed.data.sortOrder;
      if (sortOrder === undefined) {
        const [maxRow] = await tx.select({ max: sql<number>`coalesce(max(sort_order), -1)::int` })
          .from(referencePhotos)
          .where(eq(referencePhotos.loadoutId, params.data.loadoutId));
        sortOrder = (maxRow?.max ?? -1) + 1;
      }

      const [photo] = await tx.insert(referencePhotos).values({
        loadoutId: params.data.loadoutId,
        fileId: parsed.data.fileId,
        caption: parsed.data.caption ?? null,
        sortOrder,
      }).returning();
      const [read] = photo === undefined ? [] : await photosAsRead(tx, params.data.loadoutId, photo.id);
      return { linked: read, added: true };
    });

    if (linked === undefined) {
      return reply.status(500).send({ error: "The photo was not linked", code: "INSERT_FAILED" });
    }
    return reply.status(added ? 201 : 200).send({ data: linked });
  });

  // PATCH /loadouts/:loadoutId/photos/:id — update caption/sortOrder
  server.patch("/:id", { preHandler: [authenticate] }, async (request, reply) => {
    const params = PhotoIdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid params", code: "VALIDATION_ERROR" });
    }

    const parsed = UpdatePhotoBody.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: "Validation failed", code: "VALIDATION_ERROR", details: parsed.error.issues });
    }

    const access = await verifyLoadoutAccess(db, params.data.loadoutId, request.user);
    if ("error" in access) {
      return reply.status(access.status).send({ error: access.error, code: access.code });
    }

    const [existing] = await db.select().from(referencePhotos)
      .where(and(eq(referencePhotos.id, params.data.id), eq(referencePhotos.loadoutId, params.data.loadoutId)))
      .limit(1);
    if (existing === undefined) {
      return reply.status(404).send({ error: "Photo not found", code: "NOT_FOUND" });
    }

    const updateData: Record<string, unknown> = {};
    if (parsed.data.caption !== undefined) updateData["caption"] = parsed.data.caption;
    if (parsed.data.sortOrder !== undefined) updateData["sortOrder"] = parsed.data.sortOrder;

    await db.update(referencePhotos)
      .set(updateData)
      .where(eq(referencePhotos.id, params.data.id));

    const [updated] = await photosAsRead(db, params.data.loadoutId, params.data.id);
    if (updated === undefined) {
      // Removed between the check above and the write.
      return reply.status(404).send({ error: "Photo not found", code: "NOT_FOUND" });
    }
    return { data: updated };
  });

  // DELETE /loadouts/:loadoutId/photos/:id — hard delete of the link. The nightly clean-up then deletes the file, once it is a day old (services/cleanup.ts cleanupOrphanedFiles).
  server.delete("/:id", { preHandler: [authenticate] }, async (request, reply) => {
    const params = PhotoIdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid params", code: "VALIDATION_ERROR" });
    }

    const access = await verifyLoadoutAccess(db, params.data.loadoutId, request.user);
    if ("error" in access) {
      return reply.status(access.status).send({ error: access.error, code: access.code });
    }

    const [existing] = await db.select({ id: referencePhotos.id }).from(referencePhotos)
      .where(and(eq(referencePhotos.id, params.data.id), eq(referencePhotos.loadoutId, params.data.loadoutId)))
      .limit(1);
    if (existing === undefined) {
      return reply.status(404).send({ error: "Photo not found", code: "NOT_FOUND" });
    }

    await db.delete(referencePhotos).where(eq(referencePhotos.id, params.data.id));

    return reply.status(204).send();
  });

  // POST /loadouts/:loadoutId/photos/reorder — reorder all photos
  server.post("/reorder", { preHandler: [authenticate] }, async (request, reply) => {
    const params = LoadoutIdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid params", code: "VALIDATION_ERROR" });
    }

    const parsed = ReorderBody.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: "Validation failed", code: "VALIDATION_ERROR", details: parsed.error.issues });
    }

    const access = await verifyLoadoutAccess(db, params.data.loadoutId, request.user);
    if ("error" in access) {
      return reply.status(access.status).send({ error: access.error, code: access.code });
    }

    // Verify the submitted list covers every photo in the loadout — partial
    // or surplus lists would leave stale ordering or silently skip IDs.
    const currentPhotos = await db.select({ id: referencePhotos.id })
      .from(referencePhotos)
      .where(eq(referencePhotos.loadoutId, params.data.loadoutId));

    if (currentPhotos.length !== parsed.data.photoIds.length) {
      return reply.status(400).send({
        error: `photoIds must contain exactly ${String(currentPhotos.length)} IDs (the complete set for this loadout)`,
        code: "VALIDATION_ERROR",
      });
    }

    const currentIdSet = new Set(currentPhotos.map((p) => p.id));
    const unknownIds = parsed.data.photoIds.filter((id) => !currentIdSet.has(id));
    if (unknownIds.length > 0) {
      return reply.status(400).send({
        error: "photoIds contains IDs that do not belong to this loadout",
        code: "VALIDATION_ERROR",
      });
    }

    // Update each photo's sortOrder atomically to prevent interleaving, and
    // read the new order on the same connection before it commits: read after,
    // it could be refused in a full pool, a reorder that stood answered 503.
    const photos = await db.transaction(async (tx) => {
      for (let i = 0; i < parsed.data.photoIds.length; i++) {
        const photoId = parsed.data.photoIds[i];
        if (photoId === undefined) continue;
        await tx.update(referencePhotos)
          .set({ sortOrder: i })
          .where(and(
            eq(referencePhotos.id, photoId),
            eq(referencePhotos.loadoutId, params.data.loadoutId),
          ));
      }
      // The loadout's photos in their new order.
      return photosAsRead(tx, params.data.loadoutId);
    });

    return { data: photos };
  });
}
