// ---------------------------------------------------------------------------
// The room the planner opens when an address names none, or one it lacks
//
// The Grand Hall owns the default /plan experience (the owner's decision of
// 26 Oct 2026, superseding CARD A1's Reception Room): the drawn hall, the Grand Assembly
// and the card dock live there. Venues seeded without it fall back to the
// Reception Room, then the first space. The planner's bootstrap and its route
// start (planner-route-start.ts, T-685) choose the same room with this.
// ---------------------------------------------------------------------------

export const PLANNER_DEFAULT_SPACE_SLUG = "grand-hall";
export const PLANNER_FALLBACK_SPACE_SLUG = "reception-room";

/** The room the planner opens for `wantedSlug` among a venue's rooms; undefined when it has none. */
export function choosePlannerRoom<T extends { readonly slug: string }>(rooms: readonly T[], wantedSlug: string): T | undefined {
  return rooms.find((room) => room.slug === wantedSlug)
    ?? rooms.find((room) => room.slug === PLANNER_DEFAULT_SPACE_SLUG)
    ?? rooms.find((room) => room.slug === PLANNER_FALLBACK_SPACE_SLUG)
    ?? rooms[0];
}
