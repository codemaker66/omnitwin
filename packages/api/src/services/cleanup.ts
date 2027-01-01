import { and, eq, inArray, isNull, lt, notExists, sql } from "drizzle-orm";
import { configurations, files, placedObjects, referencePhotos, venueNightItemPhotos } from "../db/schema.js";
import type { Database } from "../db/client.js";
import { NIGHT_PHOTO_CONTEXT, releaseLapsedNightPhotos } from "./night-photos.js";
import { nothingKeeps, UNKEPT_PLAN_HOURS } from "./plan-keep.js";

// ---------------------------------------------------------------------------
// Cleanup — removes stale public preview configurations
// ---------------------------------------------------------------------------

/**
 * Deletes public preview configurations (and their placed objects) that are:
 * - Unsaved for more than 72 hours (updated_at, which every save the planner
 *   makes of a plan or its pieces advances; judging by created_at deleted
 *   drafts still in use)
 * - Not claimed (userId is null, isPublicPreview is true)
 * - In nobody's work: no row under any key in PLAN_KEPT_BY (plan-keep.ts: an
 *   enquiry, a handoff pack, an event link, a proposal, a review …)
 * - Not shown by a working view-only link (fix-first item 11): someone the
 *   organiser sent the plan to must not find it gone. A stopped or expired
 *   link keeps nothing, and every link expires (services/plan-view-links.ts).
 *   View links go with their plan (ON DELETE CASCADE).
 *
 * This is the only hard delete of configurations. The rule keeps operational
 * records, and keeps cleanup working around the ones the database guards
 * itself (0095: a supplier pass RESTRICTs its handoff pack, a reply its pass;
 * snapshot pruning keeps snapshots a handoff pack refers to, and passes are
 * withdrawn, never deleted). The keys are what guarantee those records.
 *
 * The candidates are read under row locks, in one transaction with the
 * DELETE, which judges them again. Whatever would give a plan a use (an
 * enquiry, an event link, a review, a claim, a save) needs that row: it has
 * either committed before the lock, so the DELETE sees it and keeps the plan,
 * or it waits and finds the plan gone. A plan whose row someone holds as the
 * sweep reads is left for the next run (SKIP LOCKED). Judging again in the
 * DELETE alone was not enough: it judged by what was committed when the
 * statement began, so an event link committed while the DELETE waited for
 * the plan's row was deleted with the plan.
 *
 * To run on a cron: wire into a scheduled job (e.g. node-cron, platform cron,
 * or a GitHub Actions schedule) calling POST /admin/cleanup with an admin token.
 */
export async function cleanupPreviewConfigurations(db: Database, now: Date = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - UNKEPT_PLAN_HOURS * 60 * 60 * 1000);

  // Inactivity, not age: every save of the plan or its pieces advances
  // updated_at, so a draft worked on all week is not deleted on its fourth
  // day. Ownerless public previews only; an owned plan is never touched.
  const abandonedPreview = and(
    eq(configurations.isPublicPreview, true),
    isNull(configurations.userId),
    lt(configurations.updatedAt, cutoff),
    nothingKeeps(db, now),
  );

  return db.transaction(async (tx) => {
    const stale = await tx.select({ id: configurations.id })
      .from(configurations)
      .where(abandonedPreview)
      .for("update", { skipLocked: true });

    if (stale.length === 0) return 0;

    const staleIds = stale.map((c) => c.id);

    // The configurations go first, under the whole rule again, so a plan
    // claimed or saved, or given a use, before its row was locked keeps its
    // configuration and its placed objects. Placed objects cascade with their
    // configuration; the explicit delete stays for the ones removed.
    const deleted = await tx.delete(configurations)
      .where(and(inArray(configurations.id, staleIds), abandonedPreview))
      .returning({ id: configurations.id });
    const deletedIds = deleted.map((row) => row.id);
    if (deletedIds.length > 0) {
      await tx.delete(placedObjects).where(inArray(placedObjects.configurationId, deletedIds));
    }

    return deletedIds.length;
  });
}

/** Where an upload's object lives (routes/uploads.ts `deleteUploadObject`);
 *  tests give a fake. */
export interface UploadObjectStore {
  /** Resolves true once the object is gone, false when its storage cannot be
   *  reached from here (not configured); rejects on a provider error. */
  remove(fileKey: string, visibility: "private" | "public"): Promise<boolean>;
}

export interface OrphanedFileCleanup {
  /** File rows deleted, each after its object was deleted. */
  readonly deleted: number;
  /** Orphans kept for the next run: their object could not be deleted. */
  readonly kept: number;
}

/** The most orphans one pass deletes: each is a call to the bucket made
 *  while its row is locked, so a backlog drains over a few nights. */
export const ORPHANED_FILE_BATCH = 200;

/**
 * Deletes loadout-context uploads that are older than 24 hours and have no
 * reference_photos entry, object first, then row. These are abandoned
 * presigned-URL uploads, where the user received a presigned URL but never
 * attached the file to a loadout, and photos since taken off their loadout
 * (the Remove Photo dialog says that the file goes). A photograph of a night
 * (context night_close) goes the same way once no item of its night names it;
 * the ones past their year are taken off their items first, so that they go
 * in the same pass. Scoped to these two contexts to avoid touching
 * venue/space/asset files which are referenced differently (direct URL
 * columns, not reference_photos). See F17 in audit findings.
 *
 * Deleting only the row left the object in the bucket with nothing pointing
 * at it, so the upload outlived every record of it. Now, in one transaction:
 * the orphans are locked (FOR UPDATE SKIP LOCKED: attaching a photo takes a
 * key-share lock on its file, so a file being attached is skipped, and none
 * can be attached until the pass commits), checked again for a photo, their
 * objects deleted, and only the rows whose object went are deleted. An object
 * that cannot be deleted (a provider error, or no storage configured here)
 * keeps its row, so the next run tries again and no key is forgotten.
 */
export async function cleanupOrphanedFiles(
  db: Database,
  store: UploadObjectStore,
  now: Date = new Date(),
): Promise<OrphanedFileCleanup> {
  const cutoff = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  await releaseLapsedNightPhotos(db, now);

  return db.transaction(async (tx) => {
    const stale = await tx.select({ id: files.id, fileKey: files.fileKey, visibility: files.visibility })
      .from(files)
      .where(and(
        inArray(files.context, ["loadout", NIGHT_PHOTO_CONTEXT]),
        lt(files.uploadedAt, cutoff),
        notExists(
          tx.select({ one: sql`1` })
            .from(referencePhotos)
            .where(eq(referencePhotos.fileId, files.id)),
        ),
        notExists(
          tx.select({ one: sql`1` })
            .from(venueNightItemPhotos)
            .where(eq(venueNightItemPhotos.fileId, files.id)),
        ),
      ))
      .orderBy(files.uploadedAt)
      .limit(ORPHANED_FILE_BATCH)
      .for("update", { skipLocked: true });
    if (stale.length === 0) return { deleted: 0, kept: 0 };

    // Read again under the locks: a photo committed while this pass waited
    // keeps its file.
    const ids = stale.map((row) => row.id);
    const attached = new Set([
      ...await tx.select({ fileId: referencePhotos.fileId }).from(referencePhotos).where(inArray(referencePhotos.fileId, ids)),
      ...await tx.select({ fileId: venueNightItemPhotos.fileId }).from(venueNightItemPhotos).where(inArray(venueNightItemPhotos.fileId, ids)),
    ].map((row) => row.fileId));

    const gone: string[] = [];
    let kept = 0;
    for (const row of stale) {
      if (attached.has(row.id)) continue;
      let removed: boolean;
      try {
        removed = await store.remove(row.fileKey, row.visibility === "public" ? "public" : "private");
      } catch {
        removed = false;
      }
      if (removed) gone.push(row.id);
      else kept += 1;
    }

    if (gone.length > 0) await tx.delete(files).where(inArray(files.id, gone));
    return { deleted: gone.length, kept };
  });
}
