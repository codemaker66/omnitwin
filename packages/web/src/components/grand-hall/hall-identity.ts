import { isRecordedGrandHall, type GrandHallCandidate } from "../../data/room-geometries.js";

// ---------------------------------------------------------------------------
// Which room is the drawn Grand Hall
//
// A module of its own, free of the editor and of three.js, so the planner's
// route start (planner-route-start.ts, T-685) applies the very test the hall
// does before either has loaded.
// ---------------------------------------------------------------------------

/**
 * Whether a planner space is drawn as the Grand Hall's real-time room: the
 * recorded Grand Hall (isRecordedGrandHall in data/room-geometries), the one
 * test the scan's walls use too, so the model is drawn only where the floor
 * the planner judges is the hall's. Never another venue's room of that name,
 * and never another row named "Grand Hall" (an edited outline, a second space
 * of the name): the model is the recorded hall, and such a row is drawn and
 * judged as stored. `tradesHallVenue` is null while the venue is still being
 * read; the hall is drawn meanwhile, so it never changes under Trades Hall's
 * own planners.
 */
export function isModelledGrandHall(space: GrandHallCandidate | null | undefined, tradesHallVenue: boolean | null): boolean {
  return space !== null && space !== undefined && isRecordedGrandHall(space, tradesHallVenue);
}
