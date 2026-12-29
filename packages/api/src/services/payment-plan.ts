import { eq, sql } from "drizzle-orm";
import { FORMER_COLLEAGUE, PAYMENT_PLAN_CHANGED, PlanPartsSchema, VenuePaymentPlanSchema, type SaveVenuePaymentPlan, type VenuePaymentPlan } from "@omnitwin/types";
import { generalAuditLog, users, venuePaymentPlans } from "../db/schema.js";
import type { Database } from "../db/client.js";
import { userDisplayName } from "../utils/user-display-name.js";

// ---------------------------------------------------------------------------
// When the venue's clients usually pay (T-NNN): the one reader and the one
// writer of "venue_payment_plans". A first version starts with it on the page
// that writes it; no version reads it as it is saved, and none already saved
// changes with it. A save takes this row and nothing else.
// ---------------------------------------------------------------------------

type Parts = VenuePaymentPlan["parts"];
const partsOf = (stored: unknown): Parts => PlanPartsSchema.nullable().parse(stored);
/** Both read through the schema, which puts their words in one order: PostgreSQL keeps them in its own. */
const same = (one: Parts, other: Parts): boolean => JSON.stringify(one) === JSON.stringify(other);

/** The plan with who saved it last, and when. */
export async function readPaymentPlan(db: Pick<Database, "select">, venueId: string): Promise<VenuePaymentPlan> {
  const [found] = await db.select({ row: venuePaymentPlans, name: userDisplayName }).from(venuePaymentPlans)
    .leftJoin(users, eq(users.id, venuePaymentPlans.updatedBy))
    .where(eq(venuePaymentPlans.venueId, venueId))
    .limit(1);
  if (found === undefined) return { parts: null, revision: 0, updatedAt: null, updatedBy: null };
  const { row } = found;
  return VenuePaymentPlanSchema.parse({ parts: row.parts, revision: row.revision, updatedAt: row.updatedAt.toISOString(), updatedBy: found.name ?? FORMER_COLLEAGUE });
}

export type PlanSaved =
  | { readonly kind: "saved"; readonly plan: VenuePaymentPlan }
  | { readonly kind: "changed"; readonly body: { readonly error: string; readonly code: string; readonly details: VenuePaymentPlan } };

/**
 * Saves the whole plan the page sent, begun from the revision it showed. One
 * that was changed since is left as it stands and said, unless it says the same
 * already: a save sent again after its answer was lost is answered as saved, and
 * counted once. Each save leaves a trace of the payments before and after.
 */
export async function savePaymentPlan(db: Database, input: SaveVenuePaymentPlan & { readonly venueId: string; readonly by: string }): Promise<PlanSaved> {
  const { venueId, parts, revision, by } = input;
  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(venuePaymentPlans).where(eq(venuePaymentPlans.venueId, venueId)).for("update");
    let written = false;
    if (row === undefined && revision === 0) {
      // The first save. Two at once: the second meets the first's row and changes nothing.
      written = (await tx.insert(venuePaymentPlans).values({ venueId, parts, updatedBy: by })
        .onConflictDoNothing({ target: venuePaymentPlans.venueId }).returning({ venueId: venuePaymentPlans.venueId })).length > 0;
    } else if (row?.revision === revision && !same(partsOf(row.parts), parts)) {
      await tx.update(venuePaymentPlans).set({ parts, updatedBy: by, updatedAt: sql`now()`, revision: revision + 1 }).where(eq(venuePaymentPlans.venueId, venueId));
      written = true;
    }
    if (written) {
      await tx.insert(generalAuditLog).values({
        actorUserId: by,
        action: "venue_payment_plan.changed",
        targetType: "venue",
        targetId: venueId,
        summary: "Changed when the venue's clients usually pay.",
        metadata: { venueId, from: row?.parts ?? null, to: parts },
      });
    }
    // Read again: a first save that met another's row may still have met its own payments.
    const plan = await readPaymentPlan(tx, venueId);
    if (written || (plan.revision > 0 && same(plan.parts, parts))) return { kind: "saved", plan };
    return {
      kind: "changed",
      body: { error: "These payments were changed after this page read them. Nothing was saved.", code: PAYMENT_PLAN_CHANGED, details: plan },
    };
  });
}
