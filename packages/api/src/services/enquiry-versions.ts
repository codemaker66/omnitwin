import { and, eq, inArray, sql } from "drizzle-orm";
import type { Database } from "../db/client.js";
import { planSends } from "../db/plan-schema.js";
import { configurations, configurationSheetSnapshots } from "../db/schema.js";
import { outerColumn } from "../utils/outer-column.js";
import { sqlStateOf } from "../utils/sql-state.js";
import { RETENTION_LOCK_TIMEOUT_MS, setLockTimeout } from "./piece-note-retention.js";
import { versionsInUse } from "./sheet-snapshot.js";

// ---------------------------------------------------------------------------
// The version of a plan that went to the venue with an enquiry
// (services/plan-enquiry.ts) is a part of that enquiry, and goes when it does.
//
// An enquiry is removed 24 months after the last contact, as the privacy page
// says, or sooner when its guest asks (services/people-erasure.ts). Nothing
// points from it to the version, so this pass looks for the versions whose
// enquiry has gone. It is the scheduled clean-up's first: the plan of a
// visitor with no account, which the version alone still kept, then goes with
// the sweep of the same night, and a plan that is somebody's stays as it is,
// without the version.
//
// A version that has another use by now is the venue's own record and stays:
// one it approved, one it was also asked to review, one that another enquiry
// brought, or that a pack or a comparison was made from.
//
// One plan at a time, its row held first as every send holds it, so that no
// send can name a version while it is taken away. A plan somebody else holds
// is left for the next night. Run again, it finds nothing.
// ---------------------------------------------------------------------------

export interface EnquiryVersionsPass {
  /** The versions that were removed. */
  readonly versions: number;
  /** The plans that could not be done this time, each left as it was, and the SQLSTATEs that say why. */
  readonly failed: number;
  readonly failedStates: readonly string[];
}

/** What went with an enquiry that is no longer there. The two are written in one transaction, under one key. */
const itsEnquiryHasGone = sql`${outerColumn(planSends.kind)} = 'enquiry' AND NOT EXISTS (
  SELECT 1 FROM "enquiries" AS came
  WHERE came."configuration_id" = ${outerColumn(planSends.configurationId)} AND came."idempotency_key" = ${outerColumn(planSends.sendKey)})`;

export async function removeVersionsOfGoneEnquiries(
  db: Database, { lockTimeoutMs = RETENTION_LOCK_TIMEOUT_MS }: { readonly lockTimeoutMs?: number } = {},
): Promise<EnquiryVersionsPass> {
  const plans = await db.selectDistinct({ id: planSends.configurationId }).from(planSends).where(itsEnquiryHasGone);
  let versions = 0;
  const failedStates: string[] = [];
  for (const { id } of plans) {
    try {
      versions += await removeFrom(db, id, lockTimeoutMs);
    } catch (error) {
      // The database's own refusal is this plan's alone; anything else is a fault of the pass.
      const state = sqlStateOf(error);
      if (state === null) throw error;
      failedStates.push(state);
    }
  }
  return { versions, failed: failedStates.length, failedStates };
}

async function removeFrom(db: Database, planId: string, lockTimeoutMs: number): Promise<number> {
  return db.transaction(async (tx) => {
    await setLockTimeout(tx, lockTimeoutMs);
    await tx.select({ id: configurations.id }).from(configurations).where(eq(configurations.id, planId)).for("update");
    // Asked again now that the plan is held: a press that was under way has ended.
    const went = await tx.delete(planSends).where(and(eq(planSends.configurationId, planId), itsEnquiryHasGone)).returning({ snapshotId: planSends.snapshotId });
    if (went.length === 0) return 0;
    const rows = await tx.select({ id: configurationSheetSnapshots.id, sourceHash: configurationSheetSnapshots.sourceHash, approvedAt: configurationSheetSnapshots.approvedAt })
      .from(configurationSheetSnapshots).where(inArray(configurationSheetSnapshots.id, went.map(({ snapshotId }) => snapshotId))).for("update");
    const inUse = await versionsInUse(tx, planId, rows);
    const unused = rows.filter((row) => row.approvedAt === null && !inUse.has(row.id)).map(({ id }) => id);
    if (unused.length === 0) return 0;
    const removed = await tx.delete(configurationSheetSnapshots).where(inArray(configurationSheetSnapshots.id, unused)).returning({ id: configurationSheetSnapshots.id });
    return removed.length;
  });
}

/** The scheduled job's sentence for the plans that were left, or null when none was: a count and SQLSTATEs, never a plan. */
export function enquiryVersionsFailureSentence({ failed, failedStates }: EnquiryVersionsPass): string | null {
  return failed === 0 ? null
    : `${String(failed)} layout(s) kept a version whose enquiry has gone (SQLSTATE ${[...new Set(failedStates)].join(", ")}); the next night tries them again`;
}
