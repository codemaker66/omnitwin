import { describe, it, expect } from "vitest";
import type { FloorPlanPoint } from "@omnitwin/types";
import {
  placementsToRefuse,
} from "../lib/placement-validation.js";

// ---------------------------------------------------------------------------
// Test polygons
// ---------------------------------------------------------------------------

/** Simple square, anchored at origin: [0..10] × [0..10]. */
const SQUARE_ROOM: readonly FloorPlanPoint[] = [
  { x: 0, y: 0 },
  { x: 10, y: 0 },
  { x: 10, y: 10 },
  { x: 0, y: 10 },
];

describe("placementsToRefuse: a piece is judged when it is new or moved", () => {
  const stored = new Map([
    ["beyond", { positionX: 15, positionZ: 5 }],
    ["inside", { positionX: 5, positionZ: 5 }],
  ]);

  it("does not judge a piece re-sent where it stands, even off the floor", () => {
    expect(placementsToRefuse([
      { id: "beyond", positionX: 15, positionZ: 5 },
      { id: "beyond", positionX: 15.0004, positionZ: 4.9996 },
      { id: "inside", positionX: 5, positionZ: 5 },
    ], SQUARE_ROOM, stored)).toEqual([]);
  });

  it("judges that piece once it moves more than half a millimetre", () => {
    expect(placementsToRefuse([
      { id: "beyond", positionX: 15.01, positionZ: 5 },
      { id: "beyond", positionX: 15, positionZ: 5.0006 },
    ], SQUARE_ROOM, stored).map((refused) => refused.index)).toEqual([0, 1]);
  });

  it("judges a piece moved off the floor from inside it", () => {
    expect(placementsToRefuse([{ id: "inside", positionX: 15, positionZ: 5 }], SQUARE_ROOM, stored))
      .toEqual([{ index: 0, positionX: 15, positionZ: 5 }]);
  });

  it("judges a piece with no id, or an id the layout does not hold, as new", () => {
    expect(placementsToRefuse([
      { positionX: 15, positionZ: 5 },
      { id: "another-layouts-piece", positionX: 15, positionZ: 5 },
      { id: undefined, positionX: 5, positionZ: 5 },
    ], SQUARE_ROOM, stored).map((refused) => refused.index)).toEqual([0, 1]);
  });
});
