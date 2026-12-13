import { TRADES_HALL_VENUE_SLUG } from "@omnitwin/types";

// ---------------------------------------------------------------------------
// Whether a venue slug is Trades Hall's: the one rule, by exact slug. The
// building has two spellings, the twin/asset slug and the seeded database
// slug, and a slug that merely contains "trades-hall" is another venue's.
//
// No dependencies, so the planner arrival's plate table, which loads while the
// planner's own code is still downloading, can ask it without the venue API.
// index.html's boot script mirrors this set (planner-boot-prefetch.test.ts
// holds the two together).
// ---------------------------------------------------------------------------

const TRADES_HALL_SLUGS: ReadonlySet<string> = new Set([TRADES_HALL_VENUE_SLUG, "trades-hall-glasgow"]);

/** Whether a venue slug is Trades Hall's. */
export function isTradesHallVenueSlug(slug: string): boolean {
  return TRADES_HALL_SLUGS.has(slug);
}
