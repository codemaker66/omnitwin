import { useEditorStore } from "../../stores/editor-store.js";
import { useTradesHallVenue } from "../../hooks/use-trades-hall-venue.js";
import { isModelledGrandHall } from "./hall-identity.js";

// The test itself lives in hall-identity.ts, free of the editor, so the
// planner's route start applies it before the editor loads (T-685).
export { isModelledGrandHall } from "./hall-identity.js";

/**
 * The same test for the planner's selected space, so the model, its controls
 * and its captions always agree about which room they serve.
 */
export function useModelledGrandHall(): boolean {
  const space = useEditorStore((state) => state.space);
  const tradesHall = useTradesHallVenue(space?.name === "Grand Hall" ? space.venueId : null);
  return isModelledGrandHall(space, tradesHall);
}
