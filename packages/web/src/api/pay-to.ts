import { EarlierPayToSchema, PAY_TO_CHANGED, VenuePayToSchema, type EarlierPayTo, type SaveVenuePayTo, type VenuePayTo } from "@omnitwin/types";
import { ApiError, api } from "./client.js";

// ---------------------------------------------------------------------------
// Where the venue's clients pay by bank transfer (T-NNN). Whoever writes the
// venue's quotes reads it; its administrators change it. A client reads it
// with what is due (payments.ts).
// ---------------------------------------------------------------------------

const payToPath = (venueId: string): string => `/venues/${encodeURIComponent(venueId)}/pay-to`;

export function getPayTo(venueId: string): Promise<VenuePayTo> {
  return api.get(payToPath(venueId), VenuePayToSchema);
}

/** What stood there before, for the venue's administrators. */
export function getEarlierPayTo(venueId: string): Promise<EarlierPayTo> {
  return api.get(`${payToPath(venueId)}/earlier`, EarlierPayToSchema);
}

export function savePayTo(venueId: string, sent: SaveVenuePayTo): Promise<VenuePayTo> {
  return api.put(payToPath(venueId), sent, VenuePayToSchema);
}

/** The details as they stand, from the refusal of a save made over older ones. */
export function payToFromRefusal(error: unknown): VenuePayTo | null {
  if (!(error instanceof ApiError) || error.code !== PAY_TO_CHANGED) return null;
  const told = VenuePayToSchema.safeParse(error.details);
  return told.success ? told.data : null;
}
