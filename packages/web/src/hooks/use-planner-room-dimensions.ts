import { useEffect, useMemo } from "react";
import { TRADES_HALL_ROOMS, type SpaceDimensions } from "@omnitwin/types";
import { GRAND_HALL_RENDER_DIMENSIONS, scaleForRendering } from "../constants/scale.js";
import { resolveRoomGeometry } from "../data/room-geometries.js";
import { pierRunsFor, plannerRoomOf, type PlannerRoomDimensions } from "../lib/room-floor.js";
import { useSectionStore } from "../stores/section-store.js";
import { useBookmarkStore } from "../stores/bookmark-store.js";
import { useEditorStore } from "../stores/editor-store.js";
import { useRoomDimensionsStore } from "../stores/room-dimensions-store.js";
import { useDoorClearSpaceStore } from "../stores/door-clear-space-store.js";
import { useModelledGrandHall } from "../components/grand-hall/hall-space.js";
import { useTradesHallVenue } from "./use-trades-hall-venue.js";

// ---------------------------------------------------------------------------
// The planner's room size, shared by today's editor (App), the page round it,
// whose 2D plan takes App's place (T-856), and the new chrome's room stage
// (T-671). Each reads the loaded space, renders at its
// size, and tells the section, bookmark and room-size stores, and the door
// store which doors keep a clear space: the Grand Hall's surveyed doors when
// the room is the recorded Grand Hall (isRecordedGrandHall, the test of its
// walls and its model), none in a room whose doors are not recorded.
// ---------------------------------------------------------------------------

// The Grand Hall until a space is loaded (runs once, at module load).
useSectionStore.getState().setMaxHeight(GRAND_HALL_RENDER_DIMENSIONS.height);
useBookmarkStore.getState().initialize(GRAND_HALL_RENDER_DIMENSIONS);

/**
 * Render dimensions from the loaded space's room geometry, falling back to the
 * Grand Hall with no space loaded; the stores that need them are kept in step.
 * The walls are the space's stored outline (resolveRoomGeometry); the floor
 * built from them is kept by the space's id and outline, so reading the space
 * again hands the stores the same floor.
 */
export function usePlannerRoomDimensions(): SpaceDimensions {
  const space = useEditorStore((s) => s.space);
  const tradesHallVenue = useTradesHallVenue(space?.venueId ?? null);
  const dimensions = useMemo((): PlannerRoomDimensions => {
    if (space === null) return GRAND_HALL_RENDER_DIMENSIONS;

    // The size of the walls' bounds and, where the walls are not the rectangle
    // of that size centred on the origin, the floor inside them (lib/room-floor),
    // with the pier runs of a Trades Hall room still at its recorded outline.
    const geom = resolveRoomGeometry(space, tradesHallVenue);
    if (geom !== null) return plannerRoomOf(geom.wallPolygon, geom.ceilingHeight, pierRunsFor(space.slug, geom.wallPolygon, tradesHallVenue));

    // Defensive: no polygon available (shouldn't happen post Prompt 7,
    // which makes floor-plan outlines required on every space write).
    return scaleForRendering({
      width: parseFloat(space.widthM),
      length: parseFloat(space.lengthM),
      height: parseFloat(space.heightM),
    });
  }, [space, tradesHallVenue]);

  const { width, length, height, floor } = dimensions;
  useEffect(() => {
    useSectionStore.getState().setMaxHeight(height);
    useBookmarkStore.getState().initialize({ width, length, height });
    useRoomDimensionsStore.getState().setDimensions(floor === undefined ? { width, length, height } : { width, length, height, floor });
  }, [width, length, height, floor]);

  // The recorded Grand Hall (isRecordedGrandHall, the walls' own test) is the one room whose survey is recorded:
  // its doors, the exits Lay out serves and its walls' names, all by the recorded hall's slug. No other row has them.
  const grandHall = useModelledGrandHall();
  useEffect(() => {
    useDoorClearSpaceStore.getState().setRecordedRoom(grandHall ? TRADES_HALL_ROOMS[0].slug : null);
  }, [grandHall]);

  // Last, once the size and the doors above are this room's: what is worked out from them can now be trusted to be.
  const roomId = space?.id ?? null;
  useEffect(() => { useRoomDimensionsStore.getState().setRoomId(roomId); }, [roomId]);

  return dimensions;
}
