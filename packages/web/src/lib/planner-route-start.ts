import { listSpaces, listVenues } from "../api/spaces.js";
import { resolvePlannerVenue } from "./planner-venue-resolution.js";

// ---------------------------------------------------------------------------
// What the planner starts from its address alone (T-685, after X
// Engineering's rebuild of x.com)
//
// The planner's bootstrap reads the venue list, then the venue's rooms, then
// opens or makes a draft: requests in a row that used to start only once the
// planner's own code (1.3 MB) had arrived and run. The address says what a
// fresh bootstrap will read, so the router starts the two public reads as the
// route matches, beside the page's code, and the bootstrap joins them through
// the shared lists (api/spaces.ts). When the bootstrap reopens a plan this
// entry already made, or a layout is already open, it reads neither, and the
// reads started here go unused. Only the fetches move: whether a signed-in
// person may use the venue, the draft and its claim stay in the bootstrap.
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

/**
 * Whether a fresh bootstrap at this address lists the venues and a venue's
 * rooms: no saved layout and no event. It skips them when it reopens a plan
 * this entry already made or a layout is already open.
 */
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
      // The venue the bootstrap opens, whoever is signed in. For a signed-in
      // person who may not use it, the bootstrap shows the forbidden screen
      // and these rooms go unused.
      const resolution = resolvePlannerVenue(venues, address.venueSlug, null);
      return resolution.status === "resolved" ? listSpaces(resolution.venue.id, { shared: true }) : undefined;
    })
    .catch(() => undefined);
}
