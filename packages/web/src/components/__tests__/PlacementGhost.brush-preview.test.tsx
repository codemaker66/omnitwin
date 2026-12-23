// The row of chairs a press-drag shows is the row that letting go sets down (T-1028), in the Grand Hall,
// a room with no floor of its own. Each case drags on the canvas as a hand does, reads where the preview
// stands its chairs, lets go, and reads where the plan's chairs stand.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { DoubleSide, Mesh, MeshBasicMaterial, PerspectiveCamera, PlaneGeometry, Raycaster, Scene } from "three";
import { PlacementGhost } from "../PlacementGhost.js";
import { GRAND_HALL_RENDER_DIMENSIONS } from "../../constants/scale.js";
import { useCatalogueStore } from "../../stores/catalogue-store.js";
import { useDoorClearSpaceStore } from "../../stores/door-clear-space-store.js";
import { usePlacementNoticeStore } from "../../stores/placement-notice-store.js";
import { usePlacementStore } from "../../stores/placement-store.js";
import { useRoomDimensionsStore } from "../../stores/room-dimensions-store.js";
import { useSelectionStore } from "../../stores/selection-store.js";
import { useTouchGestureStore } from "../../stores/touch-gesture-store.js";
import { getCatalogueItemBySlug } from "../../lib/catalogue.js";
import { PLANNER_INTERACTION_FLOOR_NAME } from "../../lib/planner-interaction-floor.js";

const graphics = vi.hoisted(() => ({ get: vi.fn<() => {
  scene: Scene;
  camera: PerspectiveCamera;
  raycaster: Raycaster;
  gl: { domElement: HTMLCanvasElement };
  invalidate: () => void;
}>() }));
const frames = vi.hoisted(() => ({ latest: null as (() => void) | null }));
vi.mock("@react-three/fiber", () => ({
  useThree: () => graphics.get(),
  useFrame: (callback: () => void) => { frames.latest = callback; },
}));
vi.mock("../FurnitureProxy.js", () => ({ FurnitureProxy: () => null }));
vi.mock("../ConstraintViolationSkin.js", () => ({ ConstraintViolationSkin: () => null }));

const chair = getCatalogueItemBySlug("burgess-turini-18-3");
if (chair === undefined) throw new Error("no chair in the catalogue");
const chairId = chair.id;

let canvas: HTMLCanvasElement;
let floor: Mesh<PlaneGeometry, MeshBasicMaterial>;
const pointDescriptor = Object.getOwnPropertyDescriptor(document, "elementFromPoint");

type Point = readonly [x: number, y: number];

beforeEach(() => {
  frames.latest = null;
  useTouchGestureStore.getState().end(-Infinity);
  useSelectionStore.setState({ selectedIds: new Set() });
  useRoomDimensionsStore.getState().setDimensions(GRAND_HALL_RENDER_DIMENSIONS);
  useDoorClearSpaceStore.getState().setRoomSpaces(null);
  usePlacementNoticeStore.getState().dismiss();
  usePlacementStore.setState({ placedItems: [], ghostPosition: null, ghostRotation: 0, ghostValid: false, ghostInvalidReason: null, snapEnabled: true });
  canvas = document.createElement("canvas");
  document.body.appendChild(canvas);
  vi.spyOn(canvas, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 1000, 1000));
  Object.defineProperty(document, "elementFromPoint", { configurable: true, value: () => canvas });
  const scene = new Scene();
  floor = new Mesh(new PlaneGeometry(10, 10), new MeshBasicMaterial({ side: DoubleSide }));
  floor.name = PLANNER_INTERACTION_FLOOR_NAME;
  floor.rotation.x = -Math.PI / 2;
  scene.add(floor);
  scene.updateMatrixWorld(true);
  const camera = new PerspectiveCamera(60, 1, 0.1, 100);
  // Straight above, so a pixel is the same length of floor everywhere: 1000 pixels are 9.24 m.
  camera.position.set(0, 8, 0); camera.up.set(0, 0, -1); camera.lookAt(0, 0, 0); camera.updateMatrixWorld(true);
  graphics.get.mockReturnValue({ scene, camera, raycaster: new Raycaster(), gl: { domElement: canvas }, invalidate: vi.fn() });
});

afterEach(() => {
  cleanup(); canvas.remove(); floor.geometry.dispose(); floor.material.dispose();
  useDoorClearSpaceStore.getState().setRoomSpaces(null);
  if (pointDescriptor === undefined) Reflect.deleteProperty(document, "elementFromPoint");
  else Object.defineProperty(document, "elementFromPoint", pointDescriptor);
  vi.restoreAllMocks();
});

const spot = (x: number, z: number): string => `${(x + 0).toFixed(3)}, ${(z + 0).toFixed(3)}`;

/** Where a point of the floor is on the canvas. */
function pixel([x, z]: Point): Point {
  const perMetre = 1000 / (2 * 8 * Math.tan(Math.PI / 6));
  return [500 + x * perMetre, 500 + z * perMetre];
}

/** Where the preview stands its chairs, or null while no row is shown. */
function shown(container: HTMLElement): readonly string[] | null {
  const preview = container.querySelector('group[name="chair-brush-preview"]');
  if (preview === null) return null;
  return [...preview.children].map((one) => {
    const [x, , z] = (one.getAttribute("position") ?? "").split(",").map(Number);
    if (x === undefined || z === undefined || Number.isNaN(x) || Number.isNaN(z)) throw new Error("a preview chair with no place");
    return spot(x, z);
  });
}

const placed = (): readonly string[] => usePlacementStore.getState().placedItems.map((one) => spot(one.x, one.z));

/** Presses at one floor point and drags to another, frame by frame; gives back what the preview shows and lets go. */
function drag(from: Point, to: Point): { readonly shown: readonly string[] | null; readonly letGo: () => void } {
  useCatalogueStore.setState({ selectedItemId: chairId, dragActive: true });
  const { container } = render(<PlacementGhost />);
  const [ax, ay] = pixel(from);
  const [bx, by] = pixel(to);
  act(() => { fireEvent.pointerDown(canvas, { clientX: ax, clientY: ay, button: 0, buttons: 1 }); });
  for (let step = 0; step <= 4; step += 1) {
    act(() => { fireEvent.pointerMove(window, { clientX: ax + ((bx - ax) * step) / 4, clientY: ay + ((by - ay) * step) / 4, buttons: 1 }); });
    act(() => { frames.latest?.(); });
  }
  return {
    shown: shown(container),
    letGo: () => {
      act(() => { fireEvent.pointerUp(window, { clientX: bx, clientY: by, button: 0 }); });
      act(() => { fireEvent.mouseUp(window, { clientX: bx, clientY: by, button: 0 }); });
      act(() => { fireEvent.click(canvas, { clientX: bx, clientY: by, button: 0 }); });
    },
  };
}

describe("the row a drag shows in the Grand Hall is the row it sets", () => {
  it.each([
    // Just past where the grid makes one row of it: a block was shown and a row set.
    ["a block that the grid makes a row", [-1.2, 0.45], [0.7, 1.45]],
    ["a long row", [-3.2, 1.1], [2.4, 1.3]],
    ["a column", [1.4, -2.6], [1.6, 2.7]],
    ["a block", [-2.6, -1.6], [2.6, 1.7]],
  ] as const)("on the grid, %s", (_what, from, to) => {
    const row = drag(from, to);
    row.letGo();
    expect(placed().length).toBeGreaterThan(1);
    expect(row.shown).toEqual(placed());
  });

  it("off the grid", () => {
    usePlacementStore.setState({ snapEnabled: false });
    const row = drag([-1.2, 0.45], [0.7, 1.45]);
    row.letGo();
    expect(placed().length).toBeGreaterThan(1);
    expect(row.shown).toEqual(placed());
  });

  it("with the chairs turned 30 degrees", () => {
    usePlacementStore.setState({ ghostRotation: Math.PI / 6 });
    const row = drag([-2.2, 0.45], [1.7, -1.45]);
    row.letGo();
    expect(placed().length).toBeGreaterThan(1);
    expect(row.shown).toEqual(placed());
  });

  it("shows no row for a drag the grid makes one chair of, and sets that one chair", () => {
    // 0.9 m on the floor, both ends nearest the same grid point: two chairs were shown and none was set.
    const row = drag([-0.45, 0.1], [0.45, 0.1]);
    expect(row.shown).toBeNull();
    row.letGo();
    expect(placed()).toEqual([spot(0, 0)]);
  });

  it("leaves a door's clear space empty in the row it shows, as in the row it sets", () => {
    useDoorClearSpaceStore.getState().setRoomSpaces([{ id: "door", name: "the main door", rect: { minX: -0.8, maxX: 0.8, minZ: 0.5, maxZ: 1.5 }, inward: [0, -1] }]);
    const row = drag([-3, 1], [3, 1]);
    row.letGo();
    expect(placed().length).toBeGreaterThan(1);
    expect(placed().length).toBeLessThan(11);
    expect(row.shown).toEqual(placed());
  });
});
