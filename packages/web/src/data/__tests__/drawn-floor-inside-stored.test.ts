import { describe, expect, it } from "vitest";
import { TRADES_HALL_ROOMS, placementInFloor } from "@omnitwin/types";
import { resolveRoomGeometry } from "../room-geometries.js";

// ---------------------------------------------------------------------------
// Every room the planner opens draws its floor inside the outline its saves
// are judged on. The hand stops a piece on the drawn floor (lib/room-edge),
// and the ghost, paste and Lay out judge only the drawn floor; a drawn floor
// reaching past the stored outline would let any of them set a piece down
// where its save is refused. The recorded Grand Hall is drawn at the scan's
// 21.135 m inside its stored 21.14 m; every other room draws its stored
// outline itself.
//
// This holds for the rooms as they are, on master too: it guards that they
// stay so.
// ---------------------------------------------------------------------------

/** Points along every drawn wall: each corner and forty between each pair. */
function pointsAlong(polygon: readonly (readonly [number, number])[]): readonly (readonly [number, number])[] {
  return polygon.flatMap(([ax, az], index) => {
    const [bx, bz] = polygon[(index + 1) % polygon.length] ?? [ax, az];
    return Array.from({ length: 41 }, (_unused, step) => [ax + (bx - ax) * (step / 41), az + (bz - az) * (step / 41)] as const);
  });
}

describe("the floor the planner draws for each Trades Hall room", () => {
  for (const room of TRADES_HALL_ROOMS) {
    for (const venueRead of [true, null] as const) {
      it(`stands inside the ${room.name}'s stored outline (the venue read ${String(venueRead)})`, () => {
        const geometry = resolveRoomGeometry({ id: `s-${room.slug}`, name: room.name, heightM: String(room.dimensions.height), floorPlanOutline: room.floorPlanOutline }, venueRead);
        expect(geometry).not.toBeNull();
        const outside = pointsAlong(geometry?.wallPolygon ?? [])
          .filter(([x, z]) => !placementInFloor({ positionX: x, positionZ: z }, room.floorPlanOutline))
          .map(([x, z]) => `${x.toFixed(4)}, ${z.toFixed(4)}`);
        expect(outside).toEqual([]);
      });
    }
  }
});
