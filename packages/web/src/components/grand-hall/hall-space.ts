import { useEditorStore } from "../../stores/editor-store.js";
import { useTradesHallVenue } from "../../hooks/use-trades-hall-venue.js";
import { isRecordedGrandHall, type GrandHallCandidate } from "../../data/room-geometries.js";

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

/**
 * The same test for the planner's selected space, its name and its stored
 * outline, so the model, its controls and its captions always agree with the
 * walls about which room they serve. The venue is read only for a space that
 * would be the hall while its venue is unread.
 */
export function useModelledGrandHall(): boolean {
  const space = useEditorStore((state) => state.space);
  const tradesHall = useTradesHallVenue(space !== null && isModelledGrandHall(space, null) ? space.venueId : null);
  return isModelledGrandHall(space, tradesHall);
}
