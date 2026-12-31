import { useEditorStore } from "../../stores/editor-store.js";
import { useTradesHallVenue } from "../../hooks/use-trades-hall-venue.js";
import { isModelledGrandHall } from "./hall-identity.js";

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
