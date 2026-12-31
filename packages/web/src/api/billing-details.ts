import { BILLING_DETAILS_CHANGED, VenueBillingDetailsSchema, type SaveVenueBillingDetails, type VenueBillingDetails } from "@omnitwin/types";
import { ApiError, api } from "./client.js";

// ---------------------------------------------------------------------------
// Who the venue is on paper, and how its prices stand with VAT (T-1162). Whoever
// writes the venue's quotes reads it; its administrators and managers save it.
// ---------------------------------------------------------------------------

function detailsPath(venueId: string): string {
  return `/venues/${encodeURIComponent(venueId)}/billing-details`;
}

export function getBillingDetails(venueId: string): Promise<VenueBillingDetails> {
  return api.get(detailsPath(venueId), VenueBillingDetailsSchema);
}

export function saveBillingDetails(venueId: string, details: SaveVenueBillingDetails): Promise<VenueBillingDetails> {
  return api.put(detailsPath(venueId), details, VenueBillingDetailsSchema);
}

/** The details as they stand, from the refusal of a save made over older ones. */
export function billingDetailsFromRefusal(error: unknown): VenueBillingDetails | null {
  if (!(error instanceof ApiError) || error.code !== BILLING_DETAILS_CHANGED) return null;
  const told = VenueBillingDetailsSchema.safeParse(error.details);
  return told.success ? told.data : null;
}
