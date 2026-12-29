import { and, eq, inArray, sql } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import { z } from "zod";
import { getCanonicalAssetById, planContentDigest, planDocumentDigest, type ConfigurationReviewStatus, type StoredPlanDocumentV1 } from "@omnitwin/types";
import { travelFromStored } from "@omnitwin/types/plan-held";
import type { PlanSendAnswer, PlanSendRequest } from "@omnitwin/types/plan-send";
import { FROZEN_PLAN_KEY, PLAN_SNAPSHOT_SCHEMA, PlanSnapshotV1Schema, type FrozenCatalogueEntry, type PlanSnapshotV1 } from "@omnitwin/types/plan-snapshot";
import type { Database } from "../db/client.js";
import { planSends } from "../db/plan-schema.js";
import { assetDefinitions, configurationSheetSnapshots } from "../db/schema.js";
import { lockConflictOf } from "../utils/sql-state.js";
import { writeOrRefuse } from "./people-records.js";
import { goingByTheSwitches, storedValue, type PlanRecord, type ReadPlanSwitches, type Transaction } from "./plan-access.js";
import { StoredPlanUnreadable, planRoom, planUnreadable, readHeldDocument, storedDocument } from "./plan-load.js";
import { SEND_RETRY, SEND_UNREADABLE, type SendRefusal } from "./plan-send-refusals.js";
import { readPlanSwitches } from "./plan-switches.js";
import { SnapshotConflictError } from "./sheet-snapshot.js";

// ---------------------------------------------------------------------------
// Sending a plan kept as one document to its venue (T-1052): what a send asks
// of the plan once it holds the plan's row, each question by itself. Whoever
// sends puts them in their order: the submit for a review
// (routes/configuration-reviews.ts), and an enquiry that brings its plan
// (services/plan-enquiry.ts). Everything here runs in its transaction. The
// contract is docs/engineering/studio-bridge.md, section 6.
//
// Nothing here logs or throws a word of a plan.
// ---------------------------------------------------------------------------

/**
 * One send in one transaction: all of it is stored, or nothing is. What stops it is answered as a refusal its sender can
 * act on, a lock it lost included; only a failure of the server is thrown. `lostALock` is told of the first, for its log.
 */
export async function asOneSend<T>(
  db: Database, log: FastifyBaseLogger, lostALock: (pgCode: string | null) => void,
  work: (tx: Transaction, refuse: (refusal: SendRefusal) => never, switches: ReadPlanSwitches) => Promise<T | SendRefusal>,
): Promise<T | SendRefusal> {
  try {
    return await goingByTheSwitches(readPlanSwitches, log, (switches) => writeOrRefuse<T | SendRefusal>(db, (tx, refuse) => work(tx, refuse, switches)));
  } catch (error) {
    const pgCode = lockConflictOf(error);
    if (pgCode !== null || error instanceof SnapshotConflictError) {
      lostALock(pgCode);
      return SEND_RETRY;
    }
    if (!(error instanceof StoredPlanUnreadable)) throw error;
    log.error({ event: "plan.document_unreadable" }, error.message);
    return SEND_UNREADABLE;
  }
}

/** What a send was for: the venue to review the plan, or an enquiry that brought it. */
export type SendKind = (typeof planSends.$inferSelect)["kind"];

/** A send that went, as its key is answered for good. */
export interface KeptSend {
  readonly kind: SendKind;
  /** The plan's revision that was sent. */
  readonly revision: number;
  readonly snapshotId: string;
  readonly version: number;
  /** Of the document as the version froze it, which it goes on naming after an erasure has reworded the document. */
  readonly contentDigest: string;
  /** Whether this send made that version. */
  readonly created: boolean;
  readonly frozenAt: Date;
  readonly sentAt: Date;
  readonly sentBy: string | null;
}

const FrozenWithSchema = z.object({ contentDigest: z.string(), frozenAt: z.iso.datetime() });

/** The send that this key made of this plan, or null when it made none. */
export async function keptSend(tx: Transaction, planId: string, key: string): Promise<KeptSend | null> {
  // Out of the version, two values and not the whole of it: it holds a sheet and a document.
  const frozen = (value: "contentDigest" | "frozenAt") => sql<unknown>`${configurationSheetSnapshots.payload} -> ${FROZEN_PLAN_KEY}::text ->> ${value}::text`;
  const [kept] = await tx.select({
    kind: planSends.kind,
    revision: planSends.revision,
    snapshotId: planSends.snapshotId,
    version: configurationSheetSnapshots.version,
    contentDigest: frozen("contentDigest"),
    created: planSends.versionCreated,
    frozenAt: frozen("frozenAt"),
    sentAt: planSends.sentAt,
    sentBy: planSends.sentBy,
  })
    .from(planSends)
    .innerJoin(configurationSheetSnapshots, eq(configurationSheetSnapshots.id, planSends.snapshotId))
    .where(and(eq(planSends.configurationId, planId), eq(planSends.sendKey, key)))
    .limit(1);
  if (kept === undefined) return null;
  const { contentDigest, frozenAt } = storedValue(FrozenWithSchema, kept, "The plan in a version that was sent");
  return { ...kept, contentDigest, frozenAt: new Date(frozenAt) };
}

/** What a send that went is answered with, of the plan as it stands: the same words for a review and with an enquiry. */
export function sendAnswer(send: KeptSend, plan: { readonly name: string; readonly reviewStatus: ConfigurationReviewStatus }, replayed: boolean): PlanSendAnswer["data"] {
  const { version, revision, contentDigest, frozenAt, created, sentAt } = send;
  return {
    snapshot: { version, revision, contentDigest, frozenAt: frozenAt.toISOString(), created },
    sentAt: sentAt.toISOString(), name: plan.name, reviewStatus: plan.reviewStatus, replayed,
  };
}

/** Whether the plan is still what its sender had on screen. */
export type AsSeen =
  | { readonly kind: "stands"; readonly document: StoredPlanDocumentV1 }
  | { readonly kind: "moved"; readonly currentRevision: number }
  | { readonly kind: "words-removed"; readonly removals: number; readonly notesRemovedAt: number };

/**
 * Holds the plan to what the sender named: its revision, how often words were taken out of it, and the digest of the
 * document as they were given it, notes included. Whoever may send a plan is shown its notes.
 *
 * The removals are asked before the digest and whether or not it differs. An erasure may touch the plan's name alone,
 * which no digest covers, and a screen that holds a name since erased must never send it back. Where the digest differs
 * and nothing was removed, the plan is not the one they saw, though its revision is the same.
 */
export async function standsAsSeen(tx: Transaction, plan: PlanRecord, seen: PlanSendRequest): Promise<AsSeen> {
  const moved = { kind: "moved", currentRevision: plan.revision } as const;
  if (seen.revision !== plan.revision) return moved;
  if (seen.removals !== plan.removals) return { kind: "words-removed", removals: plan.removals, notesRemovedAt: plan.notesRemovedAt };
  const held = await readHeldDocument(tx, plan);
  const document = storedDocument(plan, held.document);
  return planDocumentDigest(travelFromStored(document, (id) => held.notes.get(id))) === seen.digest ? { kind: "stands", document } : moved;
}

/** What each kind of piece in the plan is today, for whoever reads the plan once the catalogue has changed. */
async function frozenCatalogue(tx: Transaction, document: StoredPlanDocumentV1): Promise<Record<string, FrozenCatalogueEntry>> {
  // A stack is of one kind, so its base says it.
  const kinds = [...new Set(document.room.pieces.map((piece) => piece.assetDefinitionId))];
  if (kinds.length === 0) return {};
  const rows = await tx.select({
    id: assetDefinitions.id, name: assetDefinitions.name, category: assetDefinitions.category,
    widthM: assetDefinitions.widthM, depthM: assetDefinitions.depthM, heightM: assetDefinitions.heightM, seatCount: assetDefinitions.seatCount,
  }).from(assetDefinitions).where(inArray(assetDefinitions.id, kinds));
  return Object.fromEntries(rows.map(({ id, widthM, depthM, heightM, ...row }) => {
    const canonical = getCanonicalAssetById(id);
    return [id, {
      slug: canonical?.slug ?? null, ...row,
      widthM: Number(widthM), depthM: Number(depthM), heightM: Number(heightM),
      tableShape: canonical?.tableShape ?? null,
    }];
  }));
}

/** Who sends a plan: somebody signed in, in the role they act in at its venue, or the visitor whose browser made it. */
export type PlanSender = { readonly userId: string; readonly role: string } | { readonly userId: null; readonly role: "visitor" };

/**
 * The plan as it goes to the venue, for createSnapshot to keep with the version it makes. Its document is the stored
 * one less what the server alone keeps, with no note and no mark of one: a note is kept in one place, from which it can
 * be taken out. It is read once as every later reader will read it, so that no version is sent that nobody can open.
 */
export async function frozenPlanOf(
  tx: Transaction, plan: PlanRecord, document: StoredPlanDocumentV1, by: PlanSender, at: Date,
): Promise<Omit<PlanSnapshotV1, "version">> {
  const travels = travelFromStored(document, () => undefined);
  const frozen: Omit<PlanSnapshotV1, "version"> = {
    schema: PLAN_SNAPSHOT_SCHEMA,
    configurationId: plan.id,
    revision: plan.revision,
    contentDigest: planContentDigest(travels),
    // Nobody signed out sends a plan for a review, and nobody signed in sends one with an enquiry.
    cause: by.userId === null ? "enquiry" : "review-submit",
    frozenAt: at.toISOString(),
    frozenBy: by,
    venue: plan.venue,
    space: planRoom(plan),
    catalogue: await frozenCatalogue(tx, document),
    document: travels,
    facts: null,
  };
  const read = PlanSnapshotV1Schema.safeParse({ ...frozen, version: 1 });
  if (!read.success) throw planUnreadable(plan, "a frozen copy", read.error);
  return frozen;
}

/** Keeps a send under its key, for the same key to be answered the same. The version must be one of the plan's own. */
export async function recordSend(
  tx: Transaction,
  send: { readonly planId: string; readonly key: string; readonly revision: number; readonly snapshotId: string; readonly created: boolean; readonly sentBy: string | null; readonly sentAt: Date },
): Promise<void> {
  await tx.insert(planSends).values({
    configurationId: send.planId, sendKey: send.key, kind: send.sentBy === null ? "enquiry" : "review", revision: send.revision,
    snapshotId: send.snapshotId, versionCreated: send.created, sentBy: send.sentBy, sentAt: send.sentAt,
  });
}
