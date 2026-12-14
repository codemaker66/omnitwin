// ---------------------------------------------------------------------------
// Which room is the drawn Grand Hall
//
// A module of its own, free of the editor and of three.js, so the planner's
// route start (planner-route-start.ts, T-685) applies the very test the hall
// does before either has loaded.
// ---------------------------------------------------------------------------

/**
 * Whether a planner space is drawn as the Grand Hall's real-time room: Trades
 * Hall's Grand Hall, by the same name test as the planner's room variant, and
 * never another venue's room of that name. `tradesHallVenue` is null while
 * the venue is still being read; the hall is drawn meanwhile, so it never
 * changes under Trades Hall's own planners.
 */
export function isModelledGrandHall(space: { readonly name: string } | null | undefined, tradesHallVenue: boolean | null): boolean {
  return space?.name === "Grand Hall" && tradesHallVenue !== false;
}
