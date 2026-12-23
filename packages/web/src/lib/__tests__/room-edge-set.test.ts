import { describe, expect, it, vi } from "vitest";
import { TRADES_HALL_ROOMS, placementsOutsideFloor } from "@omnitwin/types";
import { getCatalogueItemBySlug } from "../catalogue.js";
import { createPlacedItem, isWithinRoomBounds, type PlacedItem } from "../placement.js";
import { keepInRoom, roomEdgeOf } from "../room-edge.js";

// ---------------------------------------------------------------------------
// A large set carried past a wall. The edge asks the API's rule (placementInFloor)
// about a piece for each place the move and its slides try, so the work of one
// pointer move is the number of pieces it asks about, times the places it tries.
// A move asks only about the pieces it can bring near a wall: the footprint of
// each, swept along the move, must reach the room's walls or the stored outline.
// A piece the move cannot bring near them is never asked, so a 200-piece set
// carried west costs what its western pieces cost, whatever stands in the east.
// A set that stands wholly on the floor can go no further than the floor's bounds
// leave it, so a hand far past a wall is cut to them first: a hand a room-width or
// three room-widths past the wall costs what a hand a few metres past it costs.
// ---------------------------------------------------------------------------

const asked = vi.hoisted(() => ({ rule: 0 }));
vi.mock("@omnitwin/types", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@omnitwin/types")>();
  return {
    ...actual,
    placementInFloor: (...args: Parameters<typeof actual.placementInFloor>): boolean => {
      asked.rule += 1;
      return actual.placementInFloor(...args);
    },
  };
});

/** The Grand Hall's walls as the planner draws them (21.135 x 10.59 m) and its stored outline (21.14 x 10.59 m). */
const HALL_WALLS = { width: 21.135, length: 10.59, height: 6.7 } as const;
const EDGE = roomEdgeOf(HALL_WALLS, TRADES_HALL_ROOMS[0].floorPlanOutline);

const CHAIR = getCatalogueItemBySlug("banquet-chair");

/** 200 chairs on a 1 m grid across the hall: 20 columns of 10, from 9.9 m west of the middle. */
function banquet(): readonly PlacedItem[] {
  if (CHAIR === undefined) throw new Error("Missing the chair");
  const pieces: PlacedItem[] = [];
  for (let column = 0; column < 20; column += 1) {
    for (let row = 0; row < 10; row += 1) pieces.push(createPlacedItem(CHAIR.id, -9.9 + column, -4.5 + row));
  }
  return pieces;
}

/** What the move asks the API's rule, and what it answers. */
function carried(pieces: readonly PlacedItem[], dx: number, dz: number): { readonly asked: number; readonly move: ReturnType<typeof keepInRoom> } {
  asked.rule = 0;
  const move = keepInRoom(EDGE, pieces, dx, dz);
  return { asked: asked.rule, move };
}

describe("a set of 200 chairs carried west past the Grand Hall's wall", () => {
  it("stops at the wall a millimetre inside and slides along it, every chair in the room", () => {
    const pieces = banquet();
    expect(pieces).toHaveLength(200);
    const { move } = carried(pieces, -3, -0.3);
    if (move === null) throw new Error("The set stands in the room: it can be moved");
    expect(move.held).toBe(true);
    // The west column's chairs stand 0.225 m wide: flush a millimetre inside the 10.5675 m wall.
    expect(move.dx).toBeCloseTo(-10.5675 + 0.226 + 9.9, 5);
    expect(move.dz).toBeCloseTo(-0.3, 9);
    const moved = pieces.map((piece) => ({ ...piece, x: piece.x + move.dx, z: piece.z + move.dz }));
    expect(placementsOutsideFloor(moved.map((piece) => ({ positionX: piece.x, positionZ: piece.z })), TRADES_HALL_ROOMS[0].floorPlanOutline)).toEqual([]);
    if (CHAIR === undefined) throw new Error("Missing the chair");
    expect(moved.filter((piece) => !isWithinRoomBounds(piece.x, piece.z, CHAIR, piece.rotationY, HALL_WALLS, piece.scale))).toEqual([]);
  });

  it("asks only about the pieces the move can bring near a wall: the chairs in the east cost nothing but one question each", () => {
    const pieces = banquet();
    // The move is 3 m west with a drift of 0.3 m north, cut to the 0.44 m west the floor leaves the set (the drift is within what it leaves north).
    // The west column (x = -9.9) can reach the west wall in it; no chair from x = -6.9 east can reach any wall: not the
    // west one (3.226 m off at the nearest), nor the east one, nor the north and south walls (the drift is 0.3 m, the
    // nearest row 0.57 m off).
    const nearWest = pieces.filter((piece) => piece.x < -7);
    const rest = pieces.filter((piece) => piece.x >= -7);
    expect(nearWest).toHaveLength(30);
    expect(rest).toHaveLength(170);
    const all = carried(pieces, -3, -0.3);
    const west = carried(nearWest, -3, -0.3);
    expect(all.move).toEqual(west.move);
    // Each piece is asked once whether a save keeps it where it stands. Of the east ones, nothing more.
    expect(all.asked).toBe(west.asked + rest.length);
  });

  it("asks no more with the hand a room-width or three room-widths past the wall than with it 3 m past: the move is cut to what the floor allows the set", () => {
    const pieces = banquet();
    // From the lowest orbit a pointer near the horizon puts the hand tens of metres away. The set stands on the floor, so
    // it can go no further than the floor's bounds allow whatever the hand does: the hand 21.1 m or 63.4 m past the wall
    // is the hand a hand's breadth past it, and costs the same.
    const near = carried(pieces, -3, -0.3);
    const roomWidth = carried(pieces, -HALL_WALLS.width, -0.3);
    const threeRoomWidths = carried(pieces, -3 * HALL_WALLS.width, -0.3);
    expect(roomWidth.asked, "a room-width past the wall").toBe(near.asked);
    expect(threeRoomWidths.asked, "three room-widths past the wall").toBe(near.asked);
    // The set goes where it went: flush with the wall, and along it as far as the hand asked.
    expect(roomWidth.move).toEqual(near.move);
    expect(threeRoomWidths.move).toEqual(near.move);
    if (near.move === null) throw new Error("The set stands in the room: it can be moved");
    expect(near.move.held).toBe(true);
    expect(near.move.dx).toBeCloseTo(-10.5675 + 0.226 + 9.9, 5);
    expect(near.move.dz).toBeCloseTo(-0.3, 9);
    // A hand far past a corner is held at the corner, in the room.
    const { move: atTheCorner } = carried(pieces, -3 * HALL_WALLS.width, -3 * HALL_WALLS.length);
    if (atTheCorner === null) throw new Error("The set stands in the room: it can be moved");
    expect(atTheCorner.held).toBe(true);
    const moved = pieces.map((piece) => ({ ...piece, x: piece.x + atTheCorner.dx, z: piece.z + atTheCorner.dz }));
    expect(placementsOutsideFloor(moved.map((piece) => ({ positionX: piece.x, positionZ: piece.z })), TRADES_HALL_ROOMS[0].floorPlanOutline)).toEqual([]);
    if (CHAIR === undefined) throw new Error("Missing the chair");
    expect(moved.filter((piece) => !isWithinRoomBounds(piece.x, piece.z, CHAIR, piece.rotationY, HALL_WALLS, piece.scale))).toEqual([]);
  });
});
