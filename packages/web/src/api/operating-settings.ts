import {
  VenueOperatingSettingsSchema,
  type UpdateVenueOperatingSettings,
  type VenueOperatingSettings,
} from "@omnitwin/types";
import { api } from "./client.js";

// ---------------------------------------------------------------------------
// The venue's operating settings (goal 19 S7): windows, quiet hours, the
// duty admin, the wall's day boundary. A venue that has set none reads the
// house's; null comes only from an API from before that.
// ---------------------------------------------------------------------------

const MaybeSettings = VenueOperatingSettingsSchema.nullable();

export function operatingSettingsPath(venueId: string): string {
  return `/venues/${encodeURIComponent(venueId)}/operating-settings`;
}

export async function getOperatingSettings(venueId: string, signal?: AbortSignal): Promise<VenueOperatingSettings | null> {
  return api.get(operatingSettingsPath(venueId), MaybeSettings, signal);
}

export async function updateOperatingSettings(venueId: string, patch: UpdateVenueOperatingSettings): Promise<VenueOperatingSettings> {
  return api.patch(`/venues/${encodeURIComponent(venueId)}/operating-settings`, patch, VenueOperatingSettingsSchema);
}
