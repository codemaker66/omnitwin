import { and, eq, gt, isNull, notExists, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import type { Database } from "../db/client.js";
import {
  assumptionRecords, canonicalLayoutSnapshots, checkResults, claimStates, configurationReviewHistory, configurations,
  configurationSheetSnapshots, configurationViewTokens, enquiries, eventArchitectCandidates, eventArchitectOpsReviews,
  eventArchitectRuns, eventConfigurationLinks, eventPlanChanges, evidenceItems, evidencePacks, guestFlowReplays,
  guestFlowScenarios, hallkeeperProgress, handoffPacks, layoutVariants, navmeshVersions, phaseLayoutSnapshots,
  photoReferences, proposals, revenueScenarios, reviewGates, staleEvidenceEvents,
} from "../db/schema.js";

// ---------------------------------------------------------------------------
// What keeps a plan that is nobody's.
//
// The sweep that removes such plans (services/cleanup.ts) and the answers that
// tell whoever made one that it will be removed (services/plan-load.ts,
// routes/plan-save-routes.ts) go by this one rule. Nothing in this file writes.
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
 * configuration_claim_secrets, review_sessions, action_log, plan_documents,
 * plan_document_saves, plan_sends, plan_guests (with the names that hang on
 * it) and configuration_view_tokens (only a working link keeps a plan, below).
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
  // Reviewed or approved: the sheet versions, the review trail, the ticks.
  configurationSheetSnapshots.configurationId,
  configurationReviewHistory.configurationId,
  hallkeeperProgress.configId,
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

/** How long after its last save a plan that is nobody's, and that nothing keeps, is removed. */
export const UNKEPT_PLAN_HOURS = 72;

/** Nothing keeps the plan of this row: it is in nobody's work, and no working link shows it. Of a claim and of the time since its last save this says nothing. */
export function nothingKeeps(db: Pick<Database, "select">, now: Date): SQL | undefined {
  return and(
    ...PLAN_KEPT_BY.map((key) => sql`NOT EXISTS (SELECT 1 FROM ${key.table} WHERE ${key} = ${configurations.id})`),
    notExists(
      db.select({ one: sql`1` })
        .from(configurationViewTokens)
        .where(and(
          eq(configurationViewTokens.configurationId, configurations.id),
          isNull(configurationViewTokens.revokedAt),
          gt(configurationViewTokens.expiresAt, now),
        )),
    ),
  );
}

/** How many hours after its last save this plan is removed, by the sweep's own rule; null for a plan that stays. */
export async function hoursUntilRemoved(db: Pick<Database, "select">, planId: string, now: Date = new Date()): Promise<number | null> {
  const [unkept] = await db.select({ id: configurations.id })
    .from(configurations)
    .where(and(eq(configurations.id, planId), eq(configurations.isPublicPreview, true), isNull(configurations.userId), nothingKeeps(db, now)))
    .limit(1);
  return unkept === undefined ? null : UNKEPT_PLAN_HOURS;
}
