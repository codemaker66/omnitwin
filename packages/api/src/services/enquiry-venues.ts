import { and, eq, isNull } from "drizzle-orm";
import { TRADES_HALL_ENQUIRY_VENUE_SLUG } from "@omnitwin/types";
import type { Database } from "../db/client.js";
import { venues } from "../db/schema.js";

// ---------------------------------------------------------------------------
// Which venues take an enquiry from the public (routes/public-enquiries.ts),
// and so which plans a visitor may send with one (services/plan-load.ts). One
// place for both: nobody is offered a send that the enquiry would refuse.
// ---------------------------------------------------------------------------

/**
 * Venues whose public twin is published and may therefore receive walkthrough
 * enquiries. This is the venue-path's OPT-IN GATE (2026-07 security review): a
 * venue slug is public and guessable, so without a gate any tenant would be
 * enumerable and spammable by slug. The config path reads it too, as decided
 * on 12 November 2026: anyone may make a public plan in any live venue's room
 * (POST /public/configurations, as the planner at /v/:venueSlug/plan does), so
 * a plan's id is no secret, and a
 * plan whose venue is not on this list answers the venue path's 404. A guest
 * may still plan in such a venue's room. The allowlist mirrors how the twin
 * bundle is actually deployed (manually, per venue, to R2); env-overridable so new
 * twins are enabled without a code change, defaulting to the flagship so the
 * live twin works with no extra deploy step. The default is the DATABASE slug
 * (TRADES_HALL_ENQUIRY_VENUE_SLUG), not the asset slug: this gate is checked
 * immediately before a `venues.slug` lookup, so an allowlist entry that is not
 * a real row passes the gate and then 404s on the lookup — which is exactly how
 * twin enquiries were being lost. Multi-venue should promote this to
 * a `venues.twinPublished` column.
 */
export function twinPublicVenueSlugs(): readonly string[] {
  return (process.env["TWIN_PUBLIC_VENUE_SLUGS"] ?? TRADES_HALL_ENQUIRY_VENUE_SLUG)
    .split(",")
    .map((slug) => slug.trim())
    .filter((slug) => slug.length > 0);
}

/** Whether this venue takes an enquiry now: it is on the list, and it has not been deleted. */
export async function takesEnquiries(conn: Pick<Database, "select">, venue: { readonly id: string; readonly slug: string }): Promise<boolean> {
  if (!twinPublicVenueSlugs().includes(venue.slug)) return false;
  const [live] = await conn.select({ id: venues.id }).from(venues).where(and(eq(venues.id, venue.id), isNull(venues.deletedAt))).limit(1);
  return live !== undefined;
}
