import { TRADES_HALL_ROOM_FLOORS, TRADES_HALL_SALOON_DIMENSIONS, polygonBoundingBox, type FloorPlanPoint, type Space, type SpaceDimensions } from "@omnitwin/types";
import { scaleForRendering } from "../constants/scale.js";
import { computeBoundingBox, resolveRoomGeometry } from "../data/room-geometries.js";

// ---------------------------------------------------------------------------
// The planner lab's other rooms
//
// /dev/planner-lab shows the planner's scene in the Grand Hall. `?space=<slug>`
// shows another Trades Hall room instead, as a made-up Space with no backend:
// the way to look at a surveyed room in the planner's own scene, from the
// planner's own cameras (components/surveyed-room/use-planner-surveyed-room.ts).
// Without the parameter, or with a slug that is not listed here, the lab is
// the Grand Hall exactly as before.
// ---------------------------------------------------------------------------

/** The lab's made-up venue, which it answers for as Trades Hall (the same id as its Grand Hall's). */
export const PLANNER_LAB_VENUE_ID = "00000000-0000-4000-8000-00000000a11a";

/** A room as its stored row holds it: the outline, and its bounds as numeric(6,2) width and length. */
function labRoom(id: string, name: string, slug: string, outline: readonly FloorPlanPoint[], heightM: number, sortOrder: number): Space {
  const box = polygonBoundingBox(outline);
  return {
    id,
    venueId: PLANNER_LAB_VENUE_ID,
    name,
    slug,
    description: null,
    widthM: box.widthM.toFixed(2),
    lengthM: box.lengthM.toFixed(2),
    heightM: heightM.toFixed(2),
    floorPlanOutline: outline.map((point) => ({ x: point.x, y: point.y })),
    meshUrl: null,
    thumbnailUrl: null,
    sortOrder,
    createdAt: "2026-10-10T00:00:00.000Z",
    updatedAt: "2026-10-10T00:00:00.000Z",
  };
}

/** The rooms `?space=` can ask for, by slug: each as production stores its row once T-773's data release has
 *  written the shaped rooms' floors (@omnitwin/types trades-hall-room-floors). */
const ROOMS: ReadonlyMap<string, Space> = new Map([
  ["saloon", labRoom("00000000-0000-4000-8000-00000000a11c", "Saloon", "saloon", TRADES_HALL_ROOM_FLOORS.saloon.outline, TRADES_HALL_SALOON_DIMENSIONS.height, 3)],
]);

/** The room `?space=<slug>` asks for, or null for the lab's own Grand Hall. */
export function plannerLabRoom(search: string): Space | null {
  const asked = new URLSearchParams(search).get("space");
  return asked === null ? null : ROOMS.get(asked) ?? null;
}

/** The size the planner draws and places in for a room, as its own hooks work it out from the room's data. */
export function plannerLabRoomDimensions(space: Space): SpaceDimensions {
  // The lab answers for its made-up venue as Trades Hall (PLANNER_LAB_VENUE_ID), so its venue read is true.
  const geometry = resolveRoomGeometry(space, true);
  if (geometry === null) return scaleForRendering({ width: parseFloat(space.widthM), length: parseFloat(space.lengthM), height: parseFloat(space.heightM) });
  const bounds = computeBoundingBox(geometry.wallPolygon);
  return scaleForRendering({ width: bounds.width, length: bounds.depth, height: geometry.ceilingHeight });
}
