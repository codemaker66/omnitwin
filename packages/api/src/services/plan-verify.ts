import { asc, desc, eq, lt, not } from "drizzle-orm";
import { StoredPlanDocumentV1Schema } from "@omnitwin/types/plan-document";
import { projectionDifferences } from "@omnitwin/types/plan-projection";
import type { PlanRow } from "@omnitwin/types/plan-rows";
import type { Database } from "../db/client.js";
import { planDocuments, planDocumentSaves } from "../db/plan-schema.js";
import { configurations, generalAuditLog, placedObjects } from "../db/schema.js";
import { isRowPlanFormat, rowPlanAtWrite } from "../lib/plan-format.js";

// ---------------------------------------------------------------------------
// The nightly work on plans kept as one document (T-926;
// docs/engineering/studio-bridge.md, I1 and 8.1).
//
// A document plan is written twice: as its stored document, which is the
// plan, and as rows on placed_objects, which the older planner and every
// service that reads rows see. The rows, without their notes, must be what
// the document says (I1). One writer keeps the two together; this is the
// check that it does, and it changes nothing: whoever finds a difference has
// to know which of the two is right, and code cannot. The answer is two
// counts, which may be printed in a public log. The audit log names each plan
// and the kind of field that differs, never a value of it.
//
// No document plan can exist in this release, so until one can, both of these
// find nothing.
// ---------------------------------------------------------------------------

const DAY_MS = 86_400_000;

export interface PlanVerifyResult { readonly checked: number; readonly mismatched: number }

/** A plan's stored document as its column holds it (undefined when it has none), and its rows. */
interface PlanAsStored { readonly document: unknown; readonly rows: readonly PlanRow[] }

/**
 * One plan as it stands at one moment: a save that lands meanwhile is wholly
 * in what is read or wholly out of it, so no save is ever taken for a
 * difference. The database holds this read to reading. Null when the plan has
 * gone, or is a row plan, since it was listed.
 */
async function readDocumentPlan(db: Database, planId: string): Promise<PlanAsStored | null> {
  return db.transaction(async (tx) => {
    const [plan] = await tx.select({
      planFormat: configurations.planFormat, documentOf: planDocuments.configurationId, document: planDocuments.document,
    })
      .from(configurations)
      .leftJoin(planDocuments, eq(planDocuments.configurationId, configurations.id))
      .where(eq(configurations.id, planId))
      .limit(1);
    if (plan === undefined || isRowPlanFormat(plan.planFormat)) return null;
    const rows = await tx.select({
      id: placedObjects.id,
      assetDefinitionId: placedObjects.assetDefinitionId,
      positionX: placedObjects.positionX,
      positionY: placedObjects.positionY,
      positionZ: placedObjects.positionZ,
      rotationX: placedObjects.rotationX,
      rotationY: placedObjects.rotationY,
      rotationZ: placedObjects.rotationZ,
      scale: placedObjects.scale,
      sortOrder: placedObjects.sortOrder,
      metadata: placedObjects.metadata,
    })
      .from(placedObjects)
      .where(eq(placedObjects.configurationId, planId));
    return { document: plan.documentOf === null ? undefined : plan.document, rows };
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
}

/**
 * The fields in which a plan's rows are not its document's projection, one
 * entry for each difference. A document plan with no stored document, or with
 * one that cannot be read, has no projection its rows could be: that is one
 * difference, under a name of its own.
 */
function differingFields(plan: PlanAsStored): readonly string[] {
  if (plan.document === undefined) return ["document-missing"];
  const stored = StoredPlanDocumentV1Schema.safeParse(plan.document);
  // What could not be read is not said further: a schema's error can quote it.
  if (!stored.success) return ["document-unreadable"];
  return projectionDifferences(plan.rows, stored.data).map((difference) => difference.field);
}

/** How often each field differs, in the order they were met. */
function counted(fields: readonly string[]): Record<string, number> {
  const counts = new Map<string, number>();
  for (const field of fields) counts.set(field, (counts.get(field) ?? 0) + 1);
  return Object.fromEntries(counts);
}

/**
 * Reads every document plan, recomputes its projection, writes one audit row
 * naming each plan that differs, and repairs nothing. A plan its owner has
 * deleted is read like any other for as long as the database keeps it.
 *
 * With `limit`, no more than that many plans are read, those changed last first.
 */
export async function verifyPlanProjections(db: Database, options: { readonly limit?: number } = {}): Promise<PlanVerifyResult> {
  const { limit } = options;
  if (limit !== undefined && (!Number.isInteger(limit) || limit < 1)) throw new RangeError("The limit is a whole number, at least one");
  const listed = db.select({ id: configurations.id })
    .from(configurations)
    .where(not(rowPlanAtWrite()))
    .orderBy(desc(configurations.updatedAt), asc(configurations.id));
  const plans = await (limit === undefined ? listed : listed.limit(limit));

  let checked = 0;
  let mismatched = 0;
  for (const { id } of plans) {
    const plan = await readDocumentPlan(db, id);
    if (plan === null) continue;
    checked += 1;
    const fields = differingFields(plan);
    if (fields.length === 0) continue;
    mismatched += 1;
    await db.insert(generalAuditLog).values({
      actorUserId: null,
      action: "plan.rows_differ_from_document",
      targetType: "configuration",
      targetId: id,
      summary: "The plan's rows are not what its stored document says; nothing was changed",
      metadata: { differences: fields.length, fields: counted(fields) },
    });
  }
  return { checked, mismatched };
}

/**
 * Deletes the records of accepted saves older than `olderThanDays` at `now`,
 * and answers how many went. A record is what a save sent again after a lost
 * answer is recognised by, and the contract keeps it for thirty days. One of
 * exactly that age stays.
 */
export async function pruneOldSaveRecords(db: Database, olderThanDays: 30, now: Date): Promise<number> {
  const removed = await db.delete(planDocumentSaves)
    .where(lt(planDocumentSaves.savedAt, new Date(now.getTime() - olderThanDays * DAY_MS)))
    .returning({ saveId: planDocumentSaves.saveId });
  return removed.length;
}
