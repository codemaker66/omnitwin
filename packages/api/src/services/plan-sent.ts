import { and, desc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import type { ConfigurationReviewStatus, PlanEnvelopeV1, PlanReader } from "@omnitwin/types";
import { drawnPlan, type EnquiryPlan } from "@omnitwin/types/enquiry-plan";
import { digestOfEnquiryKey } from "@omnitwin/types/plan-enquiry-key";
import { planSends } from "../db/plan-schema.js";
import type { Database } from "../db/client.js";
import { configurationReviewHistory, configurationSheetSnapshots, configurations, enquiries } from "../db/schema.js";
import { parseHallkeeperSnapshotPayload } from "./layout-coordinate-space.js";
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
    .where(and(eq(planSends.configurationId, plan.id), eq(planSends.kind, "review"), eq(planSends.sentAt, new Date(sentAt))))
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

/**
 * The last version that went to the venue with an enquiry. The last is told by the plan's revision, which only rises, and
 * by the time between two of the same: two servers' clocks differ. "Saved since" goes by the revision, as for a review.
 */
export async function enquirySentOf(tx: Transaction, plan: Pick<PlanRecord, "id" | "revision">, reader: PlanReader): Promise<PlanEnvelopeV1["enquiry"]> {
  if (reader === "link") return null;
  const [send] = await tx.select({ key: planSends.sendKey, revision: planSends.revision, sentAt: planSends.sentAt, version: configurationSheetSnapshots.version })
    .from(planSends)
    .innerJoin(configurationSheetSnapshots, eq(configurationSheetSnapshots.id, planSends.snapshotId))
    .where(and(eq(planSends.configurationId, plan.id), eq(planSends.kind, "enquiry")))
    .orderBy(desc(planSends.revision), desc(planSends.sentAt))
    .limit(1);
  if (send === undefined) return null;
  return { sentAt: send.sentAt.toISOString(), version: send.version, savedSince: plan.revision !== send.revision, keyDigest: digestOfEnquiryKey(send.key) };
}

/** What an enquiry says of the plan that came with it: which version, when, and whether the plan was saved since. */
export type EnquirysPlan = Omit<NonNullable<PlanEnvelopeV1["enquiry"]>, "keyDigest">;

/**
 * The version that came with each of these enquiries, by the enquiry's id, for the venue's own desk. An enquiry and its
 * version are kept by one press under one key, so each is told of its own, and not of the last that its sender sent.
 * Nothing is asked when none of them can have brought one, and nothing is said of a plan that was removed since.
 */
export async function plansSentWith(
  db: Database, rows: readonly { readonly id: string; readonly configurationId: string | null; readonly idempotencyKey: string | null }[],
): Promise<ReadonlyMap<string, EnquirysPlan>> {
  const ids = rows.filter((row) => row.configurationId !== null && row.idempotencyKey !== null).map(({ id }) => id);
  if (ids.length === 0) return new Map();
  const found = await db.select({
    id: enquiries.id, sentAt: planSends.sentAt, version: configurationSheetSnapshots.version, sent: planSends.revision, now: configurations.revision,
  })
    .from(enquiries)
    .innerJoin(planSends, and(eq(planSends.configurationId, enquiries.configurationId), eq(planSends.sendKey, enquiries.idempotencyKey), eq(planSends.kind, "enquiry")))
    .innerJoin(configurationSheetSnapshots, eq(configurationSheetSnapshots.id, planSends.snapshotId))
    .innerJoin(configurations, and(eq(configurations.id, enquiries.configurationId), isNull(configurations.deletedAt)))
    .where(inArray(enquiries.id, ids));
  return new Map(found.map(({ id, sentAt, version, sent, now }) => [id, { sentAt: sentAt.toISOString(), version, savedSince: now !== sent }]));
}

/**
 * The layout that came with one enquiry, for the venue's own desk to draw: the version its press froze, whatever was sent
 * or saved since. What anybody wrote on a piece stays out of it, a note and a table's own name alike: whoever answers the
 * enquiry sees how the room is laid out, and opens the plan for the rest. Null where none came, or the plan was removed.
 */
export async function planThatCameWith(db: Database, enquiryId: string): Promise<EnquiryPlan | null> {
  const [found] = await db.select({
    sentAt: planSends.sentAt, version: configurationSheetSnapshots.version,
    payload: configurationSheetSnapshots.payload, coordinateSpace: configurationSheetSnapshots.coordinateSpace,
  })
    .from(enquiries)
    .innerJoin(planSends, and(eq(planSends.configurationId, enquiries.configurationId), eq(planSends.sendKey, enquiries.idempotencyKey), eq(planSends.kind, "enquiry")))
    .innerJoin(configurationSheetSnapshots, eq(configurationSheetSnapshots.id, planSends.snapshotId))
    .innerJoin(configurations, and(eq(configurations.id, enquiries.configurationId), isNull(configurations.deletedAt)))
    .where(eq(enquiries.id, enquiryId))
    .limit(1);
  if (found === undefined) return null;
  const sheet = parseHallkeeperSnapshotPayload(found.payload, found.coordinateSpace);
  return {
    version: found.version, sentAt: found.sentAt.toISOString(),
    drawing: sheet === null ? null : {
      room: sheet.space.name,
      floorPlan: sheet.floorPlan ? drawnPlan(sheet.floorPlan) : null,
      items: sheet.totals.entries.map(({ name, category, qty }) => ({ name, category, qty })),
    },
  };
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
