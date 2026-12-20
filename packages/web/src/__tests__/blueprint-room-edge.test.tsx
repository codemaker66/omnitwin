import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { CANONICAL_ASSETS, TRADES_HALL_ROOMS, placementsOutsideFloor } from "@omnitwin/types";
import type { Space } from "../api/spaces.js";
import { BlueprintPage } from "../pages/BlueprintPage.js";
import { useEditorStore, type EditorObject } from "../stores/editor-store.js";
import { useCockpitStore } from "../stores/cockpit-store.js";

// ---------------------------------------------------------------------------
// A table dragged in the 2D plan past a wall of the Grand Hall. The plan moves
// the layout's own objects (editor store), so it is held to the room's edge
// there as the 3D drag is (lib/room-edge): it stops flush against the wall the
// planner draws, its save kept, and goes where the pointer goes along it. It
// went wherever the pointer went.
//
// The page reads the pointer through the drawing's screen matrix, which the
// test's document does not compute: here it is the identity, so a pixel the
// pointer moves is a pixel of the drawing, and the move asked for is as long
// as the pointer's move at the plan's scale.
// ---------------------------------------------------------------------------

vi.mock("../hooks/use-trades-hall-venue.js", () => ({ useTradesHallVenue: () => true, useTradesHallVenueStatus: () => "trades-hall" }));

/** The Grand Hall as its row stores it: 21.14 x 10.59 m, centred. */
const GRAND_HALL: Space = {
  id: "s-gh", venueId: "v-th", name: "Grand Hall", slug: "grand-hall",
  widthM: "21.14", lengthM: "10.59", heightM: "6.70",
  floorPlanOutline: [...TRADES_HALL_ROOMS[0].floorPlanOutline],
};
/** The 6 ft round, 1.83 m across, against the walls the planner draws at the scan's 21.135 m. */
const ROUND_HALF = 1.83 / 2;
const DRAWN_HALF_X = 21.135 / 2;

const saved = new Map<string, PropertyDescriptor | undefined>();
beforeAll(() => {
  const proto = window.SVGSVGElement.prototype;
  for (const name of ["createSVGPoint", "getScreenCTM"]) saved.set(name, Object.getOwnPropertyDescriptor(proto, name));
  Object.defineProperty(proto, "createSVGPoint", {
    configurable: true,
    writable: true,
    value: () => {
      const point = { x: 0, y: 0, matrixTransform: () => ({ x: point.x, y: point.y }) };
      return point;
    },
  });
  Object.defineProperty(proto, "getScreenCTM", { configurable: true, writable: true, value: () => ({ inverse: () => ({}) }) });
});
afterAll(() => {
  const proto = window.SVGSVGElement.prototype;
  for (const [name, descriptor] of saved) {
    if (descriptor === undefined) Reflect.deleteProperty(proto, name);
    else Object.defineProperty(proto, name, descriptor);
  }
});

beforeEach(() => {
  useEditorStore.getState().reset();
  useCockpitStore.getState().reset();
});
afterEach(() => {
  cleanup();
  useEditorStore.getState().reset();
  useCockpitStore.getState().reset();
});

function round(id: string, x: number, z: number): EditorObject {
  const asset = CANONICAL_ASSETS.find((item) => item.slug === "round-table-6ft");
  if (asset === undefined) throw new Error("Missing the 6 ft round");
  return {
    id, assetDefinitionId: asset.id, groupId: null,
    positionX: x, positionY: 0, positionZ: z,
    rotationX: 0, rotationY: 0, rotationZ: 0, scale: 1, sortOrder: 0,
    clothed: false, clothStyle: null, tableSetting: null, chairStyle: null, centerpiece: null, notes: "",
  };
}

function standing(id: string): EditorObject {
  const found = useEditorStore.getState().objects.find((object) => object.id === id);
  if (found === undefined) throw new Error("The table is gone");
  return found;
}

describe("a table dragged in the 2D plan past a wall of the Grand Hall", () => {
  it("stops against the wall, its save kept, and slides along it with the pointer", () => {
    useEditorStore.setState({ configId: "plan", space: GRAND_HALL, objects: [round("table", -6, 0)] });
    const { container } = render(<BlueprintPage source="editor-store" />);
    const [shape] = container.querySelectorAll("g.bp-furn");
    if (shape === undefined) throw new Error("The plan draws no table");
    fireEvent.pointerDown(shape, { pointerId: 1, button: 0, buttons: 1, clientX: 400, clientY: 300 });
    // Far past the west wall, and a little along it.
    fireEvent.pointerMove(shape, { pointerId: 1, buttons: 1, clientX: 400 - 100_000, clientY: 300 });
    const held = standing("table");
    // Against the wall the planner draws, a millimetre off it (the hand's clearance, lib/room-edge).
    expect(held.positionX - ROUND_HALF + DRAWN_HALF_X).toBeGreaterThan(0.001 - 1e-6);
    expect(held.positionX - ROUND_HALF + DRAWN_HALF_X).toBeLessThan(0.0011);
    expect(placementsOutsideFloor([{ positionX: held.positionX, positionZ: held.positionZ }], GRAND_HALL.floorPlanOutline)).toEqual([]);
    // Along the wall it follows the pointer: 40 px down the drawing is 40 px of the plan's scale south.
    fireEvent.pointerMove(shape, { pointerId: 1, buttons: 1, clientX: 400 - 100_000, clientY: 340 });
    const slid = standing("table");
    expect(slid.positionX).toBeCloseTo(held.positionX, 6);
    expect(slid.positionZ).toBeGreaterThan(held.positionZ + 0.1);
    fireEvent.pointerUp(shape, { pointerId: 1, button: 0, buttons: 0, clientX: 400 - 100_000, clientY: 340 });
    expect(placementsOutsideFloor([{ positionX: slid.positionX, positionZ: slid.positionZ }], GRAND_HALL.floorPlanOutline)).toEqual([]);
  });
});
