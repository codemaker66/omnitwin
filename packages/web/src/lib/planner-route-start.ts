import { listSpaces, listVenues } from "../api/spaces.js";
import { resolvePlannerVenue } from "./planner-venue-resolution.js";

// ---------------------------------------------------------------------------
// What the planner starts from its address alone (T-685, after X
// Engineering's rebuild of x.com)
//
// The planner's bootstrap reads the venue list, then the venue's rooms, then
// opens or makes a draft: requests in a row that used to start only once the
// planner's own code (1.3 MB) had arrived and run. The address already says
// what the bootstrap will read, so the router starts the two public reads as
// the route matches, beside the page's code, and the bootstrap joins them
// through the shared lists (api/spaces.ts). Only the fetches move: deciding
// a signed-in person's venue, the draft and its claim stay in the bootstrap.
// The router loads this module as a small chunk of its own, so the front
// door's entry does not carry it.
// ---------------------------------------------------------------------------

export interface PlannerRouteAddress {
  /** /plan/:code — a saved layout, which opens without the bootstrap. */
  readonly code: string | undefined;
  /** /v/:venueSlug/plan */
  readonly venueSlug: string | undefined;
  /** The address's query, as location.search gives it. */
  readonly search: string;
}

/** Whether the planner's bootstrap will open a room for this address: no saved layout and no event. */
export function plannerBootstrapAddress(address: PlannerRouteAddress): boolean {
  return address.code === undefined && !new URLSearchParams(address.search).has("eventId");
}

/**
 * Starts the reads the bootstrap will make for this address. Never throws: a
 * read that fails here is not shared, so the bootstrap makes it again.
 */
export function startPlannerRoute(address: PlannerRouteAddress): void {
  if (!plannerBootstrapAddress(address)) return;
  void listVenues({ shared: true })
    .then((venues) => {
      // The venue a guest's bootstrap opens. A signed-in person's may differ;
      // their bootstrap then reads its own rooms.
      const resolution = resolvePlannerVenue(venues, address.venueSlug, null);
      return resolution.status === "resolved" ? listSpaces(resolution.venue.id, { shared: true }) : undefined;
    })
    .catch(() => undefined);
}
