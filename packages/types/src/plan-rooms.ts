import { TRADES_HALL_DATABASE_VENUE_SLUG } from "./trades-hall-room-floors.js";

// ---------------------------------------------------------------------------
// The rooms the Studio planner furnishes (T-925)
//
// Studio draws furniture in one room today. A plan in any other room opens in
// the older planner. A room is the pair of its venue's slug and its own, as the
// database has them: never its name, its place in a list or an id, which
// differ from one database to the next.
// ---------------------------------------------------------------------------

export interface FurnishedRoom {
  readonly venueSlug: string;
  readonly spaceSlug: string;
}

export const STUDIO_FURNISHED_ROOMS: readonly FurnishedRoom[] = [
  { venueSlug: TRADES_HALL_DATABASE_VENUE_SLUG, spaceSlug: "grand-hall" },
];

export function studioFurnishes(venueSlug: string, spaceSlug: string): boolean {
  return STUDIO_FURNISHED_ROOMS.some((room) => room.venueSlug === venueSlug && room.spaceSlug === spaceSlug);
}
