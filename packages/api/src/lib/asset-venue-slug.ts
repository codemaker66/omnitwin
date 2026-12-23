import { TRADES_HALL_ASSET_SLUG, TRADES_HALL_ENQUIRY_VENUE_SLUG } from "@omnitwin/types";

/**
 * The slug a venue's 3D rooms are filed under. Trades Hall's row in `venues`
 * and its assets have two different slugs (types/src/enquiry.ts says why), so
 * a room package is never looked up by the row's slug as it stands: that
 * lookup found nothing, and said so as if the room had no package. Every other
 * venue's assets are filed under the row's own slug.
 */
export function assetSlugOfVenue(venueSlug: string): string {
  return venueSlug === TRADES_HALL_ENQUIRY_VENUE_SLUG ? TRADES_HALL_ASSET_SLUG : venueSlug;
}
