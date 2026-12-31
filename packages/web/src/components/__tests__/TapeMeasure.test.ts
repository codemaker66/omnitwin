import { describe, it, expect, beforeEach } from "vitest";
import { useGuidelineStore } from "../../stores/guideline-store.js";
import {
  detectWallHit,
  computeGuideline,
  GUIDELINE_COLOR,
} from "../../lib/guideline.js";
import { GRAND_HALL_RENDER_DIMENSIONS } from "../../constants/scale.js";
import { RENDER_SCALE } from "../../constants/scale.js";
import { TRADES_HALL_ROOM_FLOORS } from "@omnitwin/types";
import { NO_PIER_RUNS, plannerRoomOf } from "../../lib/room-floor.js";
import { useRoomDimensionsStore } from "../../stores/room-dimensions-store.js";

// ---------------------------------------------------------------------------
// These tests verify TapeMeasure's integration with the guideline store and
// the wall detection + guideline computation used when the user clicks walls.
// The component itself is an R3F controller — we test the store interactions
// and pure function pipeline that the component drives.
// ---------------------------------------------------------------------------

const { width, length } = GRAND_HALL_RENDER_DIMENSIONS;
const halfWidth = width / 2;
const halfLength = length / 2;

beforeEach(() => {
  useGuidelineStore.setState({
    active: false,
    guidelines: [],
    nextId: 1,
  });
});

describe("the guideline's colour", () => {
  it("dashed line colour matches constant", () => {
    expect(GUIDELINE_COLOR).toBe("#5080b0");
  });
});

describe("wainscoting click works same as wall", () => {
  it("wainscot-right produces same axis as wall-right", () => {
    const wallResult = detectWallHit([halfWidth, 3, 2], "wall-right");
    const wainscotResult = detectWallHit([halfWidth, 0.5, 2], "wainscot-right");
    expect(wallResult?.axis).toBe(wainscotResult?.axis);
    expect(wallResult?.wallCoord).toBe(wainscotResult?.wallCoord);
  });

  it("wainscot-back produces same axis as wall-back", () => {
    const wallResult = detectWallHit([4, 3, -halfLength], "wall-back");
    const wainscotResult = detectWallHit([4, 0.5, -halfLength], "wainscot-back");
    expect(wallResult?.axis).toBe(wainscotResult?.axis);
    expect(wallResult?.wallCoord).toBe(wainscotResult?.wallCoord);
  });
});

// A room that is not the rectangle of its size centred on the origin carries
// its floor in the room store (lib/room-floor). The Robert Adam Room: an upper
// section 11.4 m wide (x -5.7 to 5.7, z -3.7 to 3.7) and a lower section from
// x -5.7 to -0.1 down to z 8.7, its west wall bowed in to x -4.5 at z 6.2.
describe("in a shaped room the guideline runs from wall to wall", () => {
  const robertAdam = plannerRoomOf(
    TRADES_HALL_ROOM_FLOORS["robert-adam-room"].outline.map((point) => [point.x, point.y] as const),
    2.18,
    NO_PIER_RUNS,
  );

  it("across the lower section, from its east wall to the bowed west wall: 4.40 m", () => {
    const g = computeGuideline({ axis: "x", position: -0.1, wallCoord: 6.2 }, 1, robertAdam);
    expect(g.start[0]).toBeCloseTo(-4.5, 6);
    expect(g.end[0]).toBeCloseTo(-0.1, 6);
    expect(g.start[2]).toBe(6.2);
    expect(g.realDistance).toBeCloseTo(4.4, 6);
  });

  it("down the room from the north wall to the lower section's south wall, not the bounds centred on the origin", () => {
    const g = computeGuideline({ axis: "z", position: -3.7, wallCoord: -3 }, 1, robertAdam);
    expect(g.start[2]).toBeCloseTo(-3.7, 6);
    expect(g.end[2]).toBeCloseTo(8.7, 6);
    expect(g.start[0]).toBe(-3);
    expect(g.realDistance).toBeCloseTo(12.4, 6);
  });

  it("across the upper section, its full 11.40 m", () => {
    const g = computeGuideline({ axis: "x", position: 5.7, wallCoord: 0 }, 1, robertAdam);
    expect(g.start[0]).toBeCloseTo(-5.7, 6);
    expect(g.end[0]).toBeCloseTo(5.7, 6);
    expect(g.realDistance).toBeCloseTo(11.4, 6);
  });

  it("the T tape reads the room loaded in the planner", () => {
    const before = useRoomDimensionsStore.getState().dimensions;
    useRoomDimensionsStore.getState().setDimensions(robertAdam);
    try {
      useGuidelineStore.getState().activate();
      useGuidelineStore.getState().placeGuideline({ axis: "x", position: -0.1, wallCoord: 6.2 });
      expect(useGuidelineStore.getState().guidelines[0]?.realDistance).toBeCloseTo(4.4, 6);
    } finally {
      useRoomDimensionsStore.getState().setDimensions(before);
    }
  });

  it("a room that is its centred rectangle reads as before", () => {
    const rectangle = plannerRoomOf([[-6, -3.5], [6, -3.5], [6, 3.5], [-6, 3.5]], 3, NO_PIER_RUNS);
    expect(rectangle.floor).toBeUndefined();
    const g = computeGuideline({ axis: "x", position: -6, wallCoord: 1 }, 1, rectangle);
    expect(g.start[0]).toBe(-6);
    expect(g.end[0]).toBe(6);
    expect(g.realDistance).toBeCloseTo(12 / RENDER_SCALE);
  });
});
