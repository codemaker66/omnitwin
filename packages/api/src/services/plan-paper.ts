import type { Database } from "../db/client.js";
import type { PlanCaller } from "./plan-access.js";
import { planToShare, type NotShared } from "./plan-share-links.js";
import { loadSharedPlan, type VisitorPlan } from "./visitor-plan-pdf.js";

// ---------------------------------------------------------------------------
// A plan on paper, for whoever may give it out
//
// It is the page that a view-only link offers its reader, and whoever may make
// such a link (canShare, services/plan-access.ts) may have it at once. So it
// holds what a link shows and no more: no guest, note, price, date or id.
//
// The plan and what stands in it are read as they were at one moment, so that
// the page can say which version the paper shows. The drawing is done after
// that, with nothing of the database held.
// ---------------------------------------------------------------------------

export type PlanPaperRead =
  | { readonly kind: "read"; readonly plan: VisitorPlan; readonly revision: number }
  | { readonly kind: "room-gone" }
  | NotShared;

export async function readPlanForPaper(db: Database, planId: string, caller: PlanCaller): Promise<PlanPaperRead> {
  return db.transaction(async (tx): Promise<PlanPaperRead> => {
    const found = await planToShare(tx, planId, caller, { forUpdate: false });
    if (found.kind !== "open") return found;
    const plan = await loadSharedPlan(tx, planId);
    return plan === null ? { kind: "room-gone" } : { kind: "read", plan, revision: found.plan.revision };
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
}
