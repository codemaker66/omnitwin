import { PAYMENT_PLAN_CHANGED, VenuePaymentPlanSchema, type SaveVenuePaymentPlan, type VenuePaymentPlan } from "@omnitwin/types";
import { ApiError, api } from "./client.js";

// ---------------------------------------------------------------------------
// When the venue's clients usually pay (T-NNN). Whoever writes the venue's
// quotes reads it; its administrators and managers save it.
// ---------------------------------------------------------------------------

const planPath = (venueId: string): string => `/venues/${encodeURIComponent(venueId)}/payment-plan`;

export function getPaymentPlan(venueId: string): Promise<VenuePaymentPlan> {
  return api.get(planPath(venueId), VenuePaymentPlanSchema);
}

export function savePaymentPlan(venueId: string, plan: SaveVenuePaymentPlan): Promise<VenuePaymentPlan> {
  return api.put(planPath(venueId), plan, VenuePaymentPlanSchema);
}

/** The plan as it stands, from the refusal of a save made over an older one. */
export function planFromRefusal(error: unknown): VenuePaymentPlan | null {
  if (!(error instanceof ApiError) || error.code !== PAYMENT_PLAN_CHANGED) return null;
  const told = VenuePaymentPlanSchema.safeParse(error.details);
  return told.success ? told.data : null;
}
