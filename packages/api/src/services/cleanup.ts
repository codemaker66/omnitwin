import { eq, and, gt, isNull, lt, sql, notExists, inArray } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import {
  assumptionRecords, canonicalLayoutSnapshots, checkResults, claimStates, configurationReviewHistory,
  configurationSheetSnapshots, configurations, configurationViewTokens, enquiries, eventArchitectCandidates,
  eventArchitectOpsReviews, eventArchitectRuns, eventConfigurationLinks, eventPlanChanges, evidenceItems,
  evidencePacks, files, gangwayDecisions, guestFlowReplays, guestFlowScenarios, hallkeeperProgress, handoffPacks, layoutVariants,
  navmeshVersions, phaseLayoutSnapshots, photoReferences, placedObjects, proposals, referencePhotos,
  revenueScenarios, reviewGates, sheetLineChanges, staleEvidenceEvents, venueNightItemPhotos,
} from "../db/schema.js";
import type { Database } from "../db/client.js";
import { NIGHT_PHOTO_CONTEXT, releaseLapsedNightPhotos } from "./night-photos.js";

// ---------------------------------------------------------------------------
// Cleanup — removes stale public preview configurations
// ---------------------------------------------------------------------------

/**
 * The keys that make a plan somebody's work. A row under any of them keeps
 * its plan from the preview sweep, however long the plan has gone unsaved.
 *
 * An ownerless public preview is not only a visitor's abandoned draft. The
 * venue can link one to an event, put it in a proposal, review and approve
 * it, compile it and study it, all without giving it an owner, and a plan in
 * the venue's work can never be claimed (routes/claim-config.ts). An approval
 * is not a save either, so such a plan soon looks unsaved for 72 hours.
 * Deleting it would delete those rows with it (ON DELETE CASCADE), leave them
 * without their layout (SET NULL), or be refused by the database (RESTRICT,
 * NO ACTION, a frozen phase snapshot's trigger). The sweep is one batch
 * statement, so a single refused row fails the whole batch, and with it the
 * retention passes that run after it (scripts/run-cleanup.ts).
 *
 * Every foreign key into configurations is either here or one of the plan's
 * own pieces, which go with it: placed_objects,
 * configuration_layout_revisions, layout_aliases,
 * configuration_claim_secrets, review_sessions, action_log,
 * hallkeeper_unticks (a tick keeps a plan; one taken off does not) and
 * configuration_view_tokens (only a working link keeps a plan, below).
 * remembered_dietary_notes outlives the layout it was saved from by design.
 * preview-sweep-kept-postgres.test.ts reads the keys from the catalogue and
 * fails when a new one has no meaning there: add a table that points at a
 * plan to this list unless its rows are the plan's own pieces.
 */
export const PLAN_KEPT_BY: readonly AnyPgColumn[] = [
  // Sent to the venue, and compiled for the day.
  enquiries.configurationId,
  handoffPacks.configId,
  // Linked to an event, or put in a proposal.
  eventConfigurationLinks.configurationId,
  layoutVariants.configurationId,
  phaseLayoutSnapshots.configurationId,
  eventPlanChanges.configurationId,
  proposals.configurationId,
  revenueScenarios.configurationId,
  // Reviewed or approved: the sheet versions, the review trail, what was decided on its gangways, the ticks, the changed lines.
  configurationSheetSnapshots.configurationId,
  configurationReviewHistory.configurationId,
  gangwayDecisions.configurationId,
  hallkeeperProgress.configId,
  sheetLineChanges.configurationId,
  // Evidence compiled from it.
  canonicalLayoutSnapshots.configurationId,
  evidenceItems.configId,
  checkResults.configId,
  assumptionRecords.configId,
  reviewGates.configId,
  claimStates.configId,
  evidencePacks.configId,
  staleEvidenceEvents.configId,
  // Guest flow studies and Event Architect runs.
  guestFlowScenarios.configurationId,
  navmeshVersions.configurationId,
  guestFlowReplays.configurationId,
  eventArchitectRuns.selectedConfigurationId,
  eventArchitectCandidates.configurationId,
  eventArchitectOpsReviews.configurationId,
  // Nothing writes this table now; its key refuses the delete.
  photoReferences.configurationId,
];

/**
 * Deletes public preview configurations (and their placed objects) that are:
 * - Unsaved for more than 72 hours (updated_at, which every save the planner
 *   makes of a plan or its pieces advances; judging by created_at deleted
 *   drafts still in use)
 * - Not claimed (userId is null, isPublicPreview is true)
 * - In nobody's work: no row under any key in PLAN_KEPT_BY (an enquiry, a
 *   handoff pack, an event link, a proposal, a review, an approved sheet …)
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
  const cutoff = new Date(now.getTime() - 72 * 60 * 60 * 1000);
  const inNobodysWork = and(...PLAN_KEPT_BY.map((key) => (
    sql`NOT EXISTS (SELECT 1 FROM ${key.table} WHERE ${key} = ${configurations.id})`
  )));
  const noLiveViewLink = notExists(
    db.select({ one: sql`1` })
      .from(configurationViewTokens)
      .where(and(
        eq(configurationViewTokens.configurationId, configurations.id),
        isNull(configurationViewTokens.revokedAt),
        gt(configurationViewTokens.expiresAt, now),
      )),
  );

  // Inactivity, not age: every save of the plan or its pieces advances
  // updated_at, so a draft worked on all week is not deleted on its fourth
  // day. Ownerless public previews only; an owned plan is never touched.
  const abandonedPreview = and(
    eq(configurations.isPublicPreview, true),
    isNull(configurations.userId),
    lt(configurations.updatedAt, cutoff),
    inNobodysWork,
    noLiveViewLink,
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
  /** Those of them that were sent for an enquiry, and whose enquiry is gone. */
  readonly ofEnquiries: number;
  /** Files of gone enquiries that wait for the next runs, because one run
   *  deletes only ENQUIRY_FILES_A_RUN of them. */
  readonly enquiryFilesWaiting: number;
  /** Orphans kept for the next run: their object could not be deleted. */
  readonly kept: number;
}

/** The most orphaned photographs one pass deletes: each is a call to the
 *  bucket made while its row is locked, so a backlog drains over a few nights. */
export const ORPHANED_FILE_BATCH = 200;

/** The most files of gone enquiries one run deletes, the oldest first. What
 *  is deleted does not come back, and an enquiry can be missing by mistake,
 *  after a restore or a slip by hand: that mistake then costs ten files, and
 *  the next morning's log shows it. */
export const ENQUIRY_FILES_A_RUN = 10;

/** How many of them a run reads to find those ten, so that one whose object
 *  cannot be deleted does not hold up the ones after it. */
const ENQUIRY_FILES_READ = 50;

/** The upload context of a file sent for an enquiry; its context id is the
 *  enquiry's (routes/uploads.ts). */
const ENQUIRY_CONTEXT = "enquiry";

/**
 * Deletes loadout-context uploads that are older than 24 hours and have no
 * reference_photos entry, object first, then row. These are abandoned
 * presigned-URL uploads, where the user received a presigned URL but never
 * attached the file to a loadout, and photos since taken off their loadout
 * (the Remove Photo dialog says that the file goes). A photograph of a night
 * (context night_close) goes the same way once no item of its night names it;
 * the ones past their year are taken off their items first, so that they go
 * in the same pass. A file sent for an enquiry (context enquiry) belongs to
 * the enquiry itself, so it goes once no such enquiry stands. One that still
 * stands keeps its files whatever its state, a draft nobody ever sent among
 * them: the address to upload to is given only for an enquiry that is there
 * (routes/uploads.ts `resolveUploadScope`), and no code brings an enquiry
 * back under its id, so there is no "not there yet" to mistake for "gone".
 * Rows copied back by hand from a backup are the exception: this pass stays
 * off until the copy is complete (docs/operations/disaster-recovery.md), and
 * one run deletes no more than ENQUIRY_FILES_A_RUN of these files.
 * Scoped to these three contexts to avoid touching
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
    const read = { id: files.id, fileKey: files.fileKey, visibility: files.visibility };
    // A day old, and kept by no loadout and no night.
    const loose = and(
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
    );
    const enquiryGone = and(
      eq(files.context, ENQUIRY_CONTEXT),
      notExists(
        tx.select({ one: sql`1` })
          .from(enquiries)
          .where(eq(enquiries.id, files.contextId)),
      ),
      loose,
    );
    const photographs = await tx.select(read).from(files)
      .where(and(inArray(files.context, ["loadout", NIGHT_PHOTO_CONTEXT]), loose))
      .orderBy(files.uploadedAt)
      .limit(ORPHANED_FILE_BATCH)
      .for("update", { skipLocked: true });
    const sent = await tx.select(read).from(files)
      .where(enquiryGone)
      .orderBy(files.uploadedAt)
      .limit(ENQUIRY_FILES_READ)
      .for("update", { skipLocked: true });
    if (photographs.length + sent.length === 0) return { deleted: 0, ofEnquiries: 0, enquiryFilesWaiting: 0, kept: 0 };

    // Read again under the locks: a photo committed while this pass waited
    // keeps its file.
    const ids = [...photographs, ...sent].map((row) => row.id);
    const attached = new Set([
      ...await tx.select({ fileId: referencePhotos.fileId }).from(referencePhotos).where(inArray(referencePhotos.fileId, ids)),
      ...await tx.select({ fileId: venueNightItemPhotos.fileId }).from(venueNightItemPhotos).where(inArray(venueNightItemPhotos.fileId, ids)),
    ].map((row) => row.fileId));

    const gone: string[] = [];
    let kept = 0;
    /** Deletes the file's object. Its row goes with the others at the end, or stays for the next run. */
    const remove = async (row: (typeof sent)[number]): Promise<void> => {
      if (attached.has(row.id)) return;
      let removed: boolean;
      try {
        removed = await store.remove(row.fileKey, row.visibility === "public" ? "public" : "private");
      } catch {
        removed = false;
      }
      if (removed) gone.push(row.id);
      else kept += 1;
    };
    for (const row of photographs) await remove(row);
    const [ofPhotographs, photographsKept] = [gone.length, kept];
    for (const row of sent) {
      if (gone.length - ofPhotographs === ENQUIRY_FILES_A_RUN) break;
      await remove(row);
    }

    if (gone.length > 0) await tx.delete(files).where(inArray(files.id, gone));
    // Counted once the rows are gone, so what is left of them waits, or could not be deleted.
    const [left] = await tx.select({ count: sql<number>`count(*)::int` }).from(files).where(enquiryGone);
    return {
      deleted: gone.length,
      ofEnquiries: gone.length - ofPhotographs,
      enquiryFilesWaiting: Math.max(0, (left?.count ?? 0) - (kept - photographsKept)),
      kept,
    };
  });
}
