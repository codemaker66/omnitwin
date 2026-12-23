import { and, eq, isNull, type SQL } from "drizzle-orm";
import type { Database } from "../db/client.js";
import { configurations } from "../db/schema.js";

// ---------------------------------------------------------------------------
// A plan's format, as the older write routes meet it (T-926).
//
// A plan is kept as rows (format 1: today's every plan) or as one document
// (format 2), which only the document's own writer may change. The routes
// that write rows refuse a document plan, and the test is part of the write:
// a plan can be turned into a document plan between a route's first read and
// its write, and a check made at the read would let that write through. So a
// write to the plan's own row names the format in its WHERE (rowPlanAtWrite),
// and a write that leaves the plan's row alone reads the format in the read
// that holds the row to the end of its transaction
// (middleware/require-editable-config.ts holdEditableRowPlan).
//
// A format this code does not know is not a row plan: it is refused as newer.
// ---------------------------------------------------------------------------

type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

/** A plan kept as rows. */
const ROW_PLAN_FORMAT = 1;

/**
 * The older routes' answer for a plan they may not write, 409. A page loaded
 * before it knew this code shows `error` as it stands, so the sentence says
 * what to do.
 */
export const PLAN_FORMAT_NEWER_REFUSAL = {
  error: "This plan was last saved in the new planner. Open it there to change it.",
  code: "PLAN_FORMAT_NEWER",
} as const;

/** Whether a format read from a plan's row is a row plan's: the one test every reader of the column makes. */
export function isRowPlanFormat(planFormat: number): boolean {
  return planFormat === ROW_PLAN_FORMAT;
}

/** For the WHERE of a write to a plan's own row: the plan is still a row plan. */
export function rowPlanAtWrite(): SQL {
  return eq(configurations.planFormat, ROW_PLAN_FORMAT);
}

/**
 * The plan's format as it stands, for the branch that runs when a guarded
 * write matched no row: 2 is the reason nothing was written, and is named
 * before a lock or a newer revision. Null when the plan is gone.
 */
export async function planFormatOf(tx: Transaction, configId: string): Promise<1 | 2 | null> {
  const [plan] = await tx.select({ planFormat: configurations.planFormat })
    .from(configurations)
    .where(and(eq(configurations.id, configId), isNull(configurations.deletedAt)))
    .limit(1);
  if (plan === undefined) return null;
  return isRowPlanFormat(plan.planFormat) ? 1 : 2;
}
