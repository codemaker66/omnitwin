import { and, desc, eq, isNotNull } from "drizzle-orm";
import type { ConfigurationReviewStatus, PlanEnvelopeV1, PlanReader } from "@omnitwin/types";
import { planSends } from "../db/plan-schema.js";
import { configurationReviewHistory, configurationSheetSnapshots } from "../db/schema.js";
import type { PlanRecord, Transaction } from "./plan-access.js";
import { isVenuesAnswer, sentAtOf } from "./plan-review-facts.js";

// ---------------------------------------------------------------------------
// What the venue has of a plan, as its planner is told it (T-1052): when it
// went, which version went, and whether the plan was saved again since; and,
// once the venue has answered, when it did.
//
// The load and the state read (services/plan-load.ts,
// routes/plan-save-routes.ts) both ask here, each in its own transaction, so
// that the two cannot differ and each answer is of one moment.
//
// Whoever holds only a plan's link is told none of it: not when it went, and
// not that a version of it exists.
// ---------------------------------------------------------------------------

/** What `review` says of the last send. */
export type PlanSent = Pick<PlanEnvelopeV1["review"], "sentAt" | "savedSinceSent" | "sentVersion">;

/**
 * The send that stands: the one that put the plan where the venue has it. It is known by its time, which that send wrote
 * on the plan's row and in its own record alike, and not by being the latest of the plan's records: two servers' clocks
 * differ, so the record of an earlier send can carry a later time.
 *
 * All three are null once the plan is its planner's to change again. A plan that went without a record of it, as every
 * plan kept as rows does, says when it went and not what.
 */
export async function planSentOf(
  tx: Transaction, plan: Pick<PlanRecord, "id" | "revision" | "submittedAt">, reader: PlanReader, reviewStatus: ConfigurationReviewStatus,
): Promise<PlanSent> {
  const sentAt = reader === "link" ? null : sentAtOf(reviewStatus, plan.submittedAt);
  if (sentAt === null) return { sentAt, savedSinceSent: null, sentVersion: null };
  const [send] = await tx.select({ revision: planSends.revision, version: configurationSheetSnapshots.version })
    .from(planSends)
    .innerJoin(configurationSheetSnapshots, eq(configurationSheetSnapshots.id, planSends.snapshotId))
    .where(and(eq(planSends.configurationId, plan.id), eq(planSends.sentAt, new Date(sentAt))))
    .limit(1);
  if (send === undefined) return { sentAt, savedSinceSent: null, sentVersion: null };
  // By the revision, which a save moves and nothing else does: a new name, a step of the review and an erasure are no save.
  return { sentAt, savedSinceSent: plan.revision !== send.revision, sentVersion: send.version };
}

/**
 * When the venue gave the answer that stands: the last move of the review into the state the plan is in, while that is
 * one the venue's note is given in (venueNoteOf). A plan can be sent back twice in the same words, and then this alone
 * says that they are of another round. Null for a move nobody recorded.
 */
export async function answeredAtOf(
  tx: Transaction, plan: Pick<PlanRecord, "id">, reader: PlanReader, reviewStatus: ConfigurationReviewStatus,
): Promise<string | null> {
  if (reader === "link" || !isVenuesAnswer(reviewStatus)) return null;
  const [answer] = await tx.select({ at: configurationReviewHistory.createdAt })
    .from(configurationReviewHistory)
    .where(and(eq(configurationReviewHistory.configurationId, plan.id), eq(configurationReviewHistory.toStatus, reviewStatus)))
    .orderBy(desc(configurationReviewHistory.createdAt))
    .limit(1);
  return answer?.at.toISOString() ?? null;
}

/** The highest version of the plan that the venue approved, whatever has become of the plan since. */
export async function approvedVersionOf(tx: Transaction, plan: Pick<PlanRecord, "id">, reader: PlanReader): Promise<number | null> {
  if (reader === "link") return null;
  const [approved] = await tx.select({ version: configurationSheetSnapshots.version })
    .from(configurationSheetSnapshots)
    .where(and(eq(configurationSheetSnapshots.configurationId, plan.id), isNotNull(configurationSheetSnapshots.approvedAt)))
    .orderBy(desc(configurationSheetSnapshots.version))
    .limit(1);
  return approved?.version ?? null;
}
