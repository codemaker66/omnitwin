import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { BoxGeometry, Group, Mesh, MeshBasicMaterial, PerspectiveCamera, Plane, Raycaster, Scene, Vector2, Vector3 } from "three";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TRADES_HALL_ROOMS, placementsOutsideFloor } from "@omnitwin/types";
import { SelectionSystem } from "../SelectionSystem.js";
import type { Space } from "../../api/spaces.js";
import { getCatalogueItem, getCatalogueItemBySlug, type CatalogueItem } from "../../lib/catalogue.js";
import { computeRotatedFootprint, createPlacedItem, isWithinRoomBounds, type PlacedItem } from "../../lib/placement.js";
import { createTableGroup } from "../../lib/table-group.js";
import { setPlannerFeaturesForTesting } from "../../lib/planner-features.js";
import { copySelection, resetEditingMemoryForTesting, undoKeyBindings } from "../../lib/planner-keymap.js";
import { registerKeyBindings } from "../../lib/planner-keys.js";
import { LIFT_HOLD_MS, ghostRaisePx } from "../../lib/touch-arbiter.js";
import { useCatalogueStore } from "../../stores/catalogue-store.js";
import { useCockpitStore } from "../../stores/cockpit-store.js";
import { useEditorStore } from "../../stores/editor-store.js";
import { usePlacementStore } from "../../stores/placement-store.js";
import { useRoomDimensionsStore } from "../../stores/room-dimensions-store.js";
import { useSelectionStore } from "../../stores/selection-store.js";
import { useToolStore } from "../../stores/tool-store.js";
import { useTouchGestureStore } from "../../stores/touch-gesture-store.js";
import { usePlacementNoticeStore } from "../../stores/placement-notice-store.js";
import { useLayoutTimelinePreviewStore } from "../../stores/layout-timeline-preview-store.js";

// ---------------------------------------------------------------------------
// A piece in the hand. The point a person grabs stays under the pointer at
// the height it was grabbed, whatever the camera's height, for a mouse, a pen
// and a finger; and the room's edge stops the piece, which slides along it
// and is let go in the room, where its save is kept.
//
// The expected place is derived here from the geometry alone: where the
// pointer's ray meets the level plane at the grabbed height (three's Ray,
// the same canvas arithmetic the planner uses), less where the press met the
// piece. Measured on the floor instead, a piece grabbed g metres up runs
// h / (h - g) times as far as the pointer for a camera h metres up.
// ---------------------------------------------------------------------------

const renderer = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
vi.mock("@react-three/fiber", () => ({ useThree: () => renderer.value }));
// Where Ctrl V would set a copy down: the floor point under the pointer, which a case says outright when it needs one.
// Everywhere else the planner's own reading of the floor stands.
const pasteSpot = vi.hoisted(() => ({ at: null as { readonly x: number; readonly z: number } | null }));
vi.mock("../../lib/planner-interaction-floor.js", async (original) => {
  const actual = await original<typeof import("../../lib/planner-interaction-floor.js")>();
  return { ...actual, placementFloorPoint: (...args: Parameters<typeof actual.placementFloorPoint>) => pasteSpot.at ?? actual.placementFloorPoint(...args) };
});
vi.mock("../../lib/reduced-motion.js", () => ({ prefersReducedMotion: () => true }));

const CANVAS = 400;
let canvas: HTMLCanvasElement;
let scene: Scene;
let camera: PerspectiveCamera;
let now = 0;
const disposables: { dispose(): void }[] = [];

/** A seeded stream of numbers in [0, 1): each case is the same on every run. */
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function catalogue(slug: string): CatalogueItem {
  const item = getCatalogueItemBySlug(slug);
  if (item === undefined) throw new Error(`Missing catalogue fixture ${slug}`);
  return item;
}

/** The Grand Hall as its row stores it: 21.14 x 10.59 m, centred. */
const GRAND_HALL: Space = {
  id: "s-gh", venueId: "v-th", name: "Grand Hall", slug: "grand-hall",
  widthM: "21.14", lengthM: "10.59", heightM: "6.70",
  floorPlanOutline: [...TRADES_HALL_ROOMS[0].floorPlanOutline],
};
/** The hall's walls as the planner draws them, at the scan's 21.135 x 10.59 m. */
const HALL_WALLS = { width: 21.135, length: 10.59, height: 6.7 } as const;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame"] });
  now = 1_000;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  setPlannerFeaturesForTesting({ touchArbiter: true });
  useLayoutTimelinePreviewStore.getState().clear();
  useEditorStore.getState().reset();
  useSelectionStore.getState().clearSelection();
  useCatalogueStore.getState().clearSelection();
  useToolStore.getState().setTool("select");
  useCockpitStore.setState({ walkMode: false, cameraInteractionActive: false });
  useTouchGestureStore.getState().end(-Infinity);
  usePlacementNoticeStore.getState().dismiss();
  canvas = document.createElement("canvas");
  const captured = new Set<number>();
  canvas.setPointerCapture = (id) => { captured.add(id); };
  canvas.hasPointerCapture = (id) => captured.has(id);
  canvas.releasePointerCapture = (id) => { captured.delete(id); };
  document.body.append(canvas);
  vi.spyOn(canvas, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, CANVAS, CANVAS));
  Object.defineProperty(window, "innerHeight", { configurable: true, value: 852 });
  camera = new PerspectiveCamera(50, 1, 0.1, 200);
  scene = new Scene();
});

afterEach(() => {
  cleanup();
  canvas.remove();
  for (const item of disposables.splice(0)) item.dispose();
  setPlannerFeaturesForTesting(null);
  useEditorStore.getState().reset();
  useRoomDimensionsStore.getState().setDimensions({ width: 21.135, length: 10.59, height: 6.7 });
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** The camera `height` metres up, `back` metres south of `at`, looking at it on the floor. */
function aim(at: { readonly x: number; readonly z: number }, height: number, back: number): void {
  camera.position.set(at.x, height, at.z + back);
  camera.lookAt(at.x, 0, at.z);
  camera.updateMatrixWorld();
  camera.updateProjectionMatrix();
}

/** The piece's pick box, standing on the floor `top` metres high where the piece stands, as the planner draws one. */
function standPickBox(piece: PlacedItem, item: CatalogueItem, top: number): void {
  scene.clear();
  const root = new Group();
  root.name = "placed-furniture";
  const furniture = new Group();
  furniture.name = `furniture-${piece.id}`;
  furniture.position.set(piece.x, 0, piece.z);
  const geometry = new BoxGeometry(item.width, top, item.depth);
  const material = new MeshBasicMaterial();
  const box = new Mesh(geometry, material);
  box.position.y = top / 2;
  furniture.add(box);
  root.add(furniture);
  scene.add(root);
  scene.updateMatrixWorld(true);
  disposables.push(geometry, material);
  renderer.value = { scene, camera, raycaster: new Raycaster(), gl: { domElement: canvas }, invalidate: vi.fn() };
}

/** Where a world point shows on the canvas, to the whole pixel, as a pointer reports it. */
function screenOf(x: number, y: number, z: number): { readonly x: number; readonly y: number } {
  const projected = new Vector3(x, y, z).project(camera);
  return { x: Math.round((projected.x + 1) * CANVAS / 2), y: Math.round((1 - projected.y) * CANVAS / 2) };
}

/** Where the pointer's ray at a canvas point meets the level plane `height` metres up: derived here, not asked of the planner. */
function rayAt(at: { readonly x: number; readonly y: number }, height: number): { readonly x: number; readonly z: number } {
  const caster = new Raycaster();
  caster.setFromCamera(new Vector2((at.x / CANVAS) * 2 - 1, -(at.y / CANVAS) * 2 + 1), camera);
  const hit = caster.ray.intersectPlane(new Plane(new Vector3(0, 1, 0), -height), new Vector3());
  if (hit === null) throw new Error("The ray never meets that plane");
  return { x: hit.x, z: hit.z };
}

function onCanvas(at: { readonly x: number; readonly y: number }): boolean {
  return at.x >= 8 && at.x <= CANVAS - 8 && at.y >= 8 && at.y <= CANVAS - 8;
}

function pointer(type: "pointerDown" | "pointerMove" | "pointerUp", pointerType: "mouse" | "pen" | "touch", at: { readonly x: number; readonly y: number }, time: number): void {
  act(() => {
    const elapsed = Math.max(0, time - now);
    now = time;
    vi.advanceTimersByTime(elapsed);
    fireEvent[type](canvas, { pointerId: 1, pointerType, isPrimary: true, button: 0,
      buttons: type === "pointerUp" ? 0 : 1, clientX: at.x, clientY: at.y });
  });
}

function placedNow(id: string): PlacedItem {
  const found = usePlacementStore.getState().placedItems.find((item) => item.id === id);
  if (found === undefined) throw new Error("The piece is gone");
  return found;
}

interface HandCase {
  readonly slug: string;
  readonly top: number;
  readonly height: number;
  readonly back: number;
  readonly start: { readonly x: number; readonly z: number };
  readonly target: { readonly x: number; readonly z: number };
}

/** Generated hands: pieces grabbed by their tops at chair, table and poseur height, under cameras from eye height to 20 m. */
function handCases(seed: number, count: number): readonly HandCase[] {
  const next = seeded(seed);
  const pieces = [["banquet-chair", 0.45], ["round-table-6ft", 0.74], ["trestle-6ft", 0.74], ["poseur-table", 1.1]] as const;
  const cases: HandCase[] = [];
  while (cases.length < count) {
    const [slug, top] = pieces[Math.floor(next() * pieces.length)] ?? pieces[0];
    // At least twice the grab's height, where the plane it is held on is the grab's own (lib/furniture-drag
    // holdHeight): the ordinary drag, exact. Grabs nearer the camera's height have cases of their own below.
    const height = Math.max(top + 0.9, top * 2.05) + next() * 18;
    const start = { x: (next() - 0.5) * 8, z: (next() - 0.5) * 4 };
    const angle = next() * Math.PI * 2;
    const reach = 0.5 + next() * 1.5;
    cases.push({ slug, top, height, back: 1.5 + height * (0.4 + next() * 0.8), start, target: { x: start.x + Math.cos(angle) * reach, z: start.z + Math.sin(angle) * reach } });
  }
  return cases;
}

describe("a piece in the hand stays under the pointer where it was grabbed", () => {
  for (const pointerType of ["mouse", "pen"] as const) {
    it(`by a ${pointerType}, at every camera height: the grabbed point is where the pointer's ray meets its height`, () => {
      // A room so large its walls stop nothing here: this is the hand alone.
      useRoomDimensionsStore.getState().setDimensions({ width: 60, length: 60, height: 7 });
      let checked = 0;
      for (const [index, hand] of handCases(pointerType === "mouse" ? 20_261_216 : 20_261_217, 40).entries()) {
        cleanup();
        const item = catalogue(hand.slug);
        const piece = createPlacedItem(item.id, hand.start.x, hand.start.z);
        usePlacementStore.setState({ placedItems: [piece], snapEnabled: false, ghostPosition: null });
        useSelectionStore.getState().clearSelection();
        aim(hand.start, hand.height, hand.back);
        standPickBox(piece, item, hand.top);
        const press = screenOf(hand.start.x, hand.top, hand.start.z);
        const goal = screenOf(hand.target.x, hand.top, hand.target.z);
        if (!onCanvas(press) || !onCanvas(goal) || Math.hypot(goal.x - press.x, goal.y - press.y) < 12) continue;
        render(<SelectionSystem />);
        // Where the press met the piece, at its top: what the hand holds.
        const held = rayAt(press, hand.top);
        const grab = { x: held.x - hand.start.x, z: held.z - hand.start.z };
        const t0 = 2_000 + index * 1_000;
        pointer("pointerDown", pointerType, press, t0);
        const middle = { x: Math.round((press.x + goal.x) / 2), y: Math.round((press.y + goal.y) / 2) };
        pointer("pointerMove", pointerType, middle, t0 + 16);
        pointer("pointerMove", pointerType, goal, t0 + 32);
        const under = rayAt(goal, hand.top);
        const carried = placedNow(piece.id);
        expect({ x: carried.x + grab.x, z: carried.z + grab.z, case: index }).toEqual({ x: expect.closeTo(under.x, 6) as number, z: expect.closeTo(under.z, 6) as number, case: index });
        pointer("pointerUp", pointerType, goal, t0 + 48);
        // Let go where it was carried: the snap is off, and nothing here is near a wall.
        expect(placedNow(piece.id).x).toBeCloseTo(under.x - grab.x, 6);
        checked += 1;
      }
      expect(checked).toBeGreaterThanOrEqual(25);
    });
  }

  it("by a finger, at every camera height: the grabbed point rides the lift's raise above the finger, and follows it", () => {
    useRoomDimensionsStore.getState().setDimensions({ width: 60, length: 60, height: 7 });
    const raise = ghostRaisePx(852);
    let checked = 0;
    for (const [index, hand] of handCases(20_261_218, 24).entries()) {
      cleanup();
      useTouchGestureStore.getState().end(-Infinity);
      const item = catalogue(hand.slug);
      const piece = createPlacedItem(item.id, hand.start.x, hand.start.z);
      usePlacementStore.setState({ placedItems: [piece], snapEnabled: false, ghostPosition: null });
      useSelectionStore.getState().clearSelection();
      aim(hand.start, hand.height, hand.back);
      standPickBox(piece, item, hand.top);
      const press = screenOf(hand.start.x, hand.top, hand.start.z);
      const goal = screenOf(hand.target.x, hand.top, hand.target.z);
      const finger = { x: goal.x, y: goal.y + raise };
      if (!onCanvas(press) || !onCanvas({ x: press.x, y: press.y - raise }) || !onCanvas(finger) || !onCanvas(goal)) continue;
      render(<SelectionSystem />);
      const held = rayAt(press, hand.top);
      const grab = { x: held.x - hand.start.x, z: held.z - hand.start.z };
      const t0 = 2_000 + index * 2_000;
      pointer("pointerDown", "touch", press, t0);
      act(() => { now = t0 + LIFT_HOLD_MS + 20; vi.advanceTimersByTime(LIFT_HOLD_MS + 20); });
      expect(useTouchGestureStore.getState().mode).toBe("lift");
      // The finger moves; the piece rides `raise` px above it, its grabbed point under that spot.
      pointer("pointerMove", "touch", finger, t0 + 600);
      const under = rayAt(goal, hand.top);
      const carried = placedNow(piece.id);
      expect({ x: carried.x + grab.x, z: carried.z + grab.z, case: index }).toEqual({ x: expect.closeTo(under.x, 6) as number, z: expect.closeTo(under.z, 6) as number, case: index });
      pointer("pointerUp", "touch", finger, t0 + 700);
      checked += 1;
    }
    expect(checked).toBeGreaterThanOrEqual(12);
  });
});

/**
 * A piece grabbed near or above the camera's own height, as in a level view or at a chosen eye height. The drag
 * holds it on a plane no higher than half the camera's height (lib/furniture-drag holdHeight), by the point on its
 * own vertical at that height, which keeps its offset from the pointer on the screen. Derived here: where the press
 * met the pick box (three's Raycaster on the box), that point's foot at half the camera's height and where it shows,
 * and where the pointer's ray, so offset, meets that plane. Each pointer move is about 100 px of a 1280 x 720 window
 * (7.5 degrees). On the plane at the grab's own height a 1.65 m grab under a 1.7 m eye ran 2.5 m for it and could
 * not be pushed away; above the eye it went away as the pointer came down.
 */
describe("a piece grabbed near or above the camera's height", () => {
  const STEP = 60;
  const cases = [
    { eye: 1.7, slug: "mic-stand", top: 1.65, note: "just under a 1.7 m eye" },
    { eye: 1.7, slug: "projector-screen", top: 2.2, note: "above a 1.7 m eye (a screen on a platform)" },
    { eye: 1.65, slug: "mic-stand", top: 1.6, note: "just under a standing eye" },
    { eye: 1.18, slug: "mic-stand", top: 1.6, note: "above a sitting eye" },
  ] as const;

  /** Where the press met the pick box: three's own raycast of the box, not the planner's. */
  function grabbedAt(at: { readonly x: number; readonly y: number }): Vector3 {
    const caster = new Raycaster();
    caster.setFromCamera(new Vector2((at.x / CANVAS) * 2 - 1, -(at.y / CANVAS) * 2 + 1), camera);
    const [hit] = caster.intersectObjects(scene.children, true);
    if (hit === undefined) throw new Error("The press meets no piece");
    return hit.point;
  }

  /** Where the drag must carry the piece for a pointer at `at`: its held point's ray on the held plane, less the hold's offset. */
  function expectedFor(at: { readonly x: number; readonly y: number }, hold: { readonly height: number; readonly shift: { readonly x: number; readonly y: number }; readonly offset: { readonly x: number; readonly z: number } }): { readonly x: number; readonly z: number } {
    const held = rayAt({ x: at.x + hold.shift.x, y: at.y + hold.shift.y }, hold.height);
    return { x: held.x - hold.offset.x, z: held.z - hold.offset.z };
  }

  function setUp(eye: number, slug: string, top: number): { readonly piece: PlacedItem; readonly press: { readonly x: number; readonly y: number }; readonly hold: { readonly height: number; readonly shift: { readonly x: number; readonly y: number }; readonly offset: { readonly x: number; readonly z: number } } } {
    useRoomDimensionsStore.getState().setDimensions({ width: 60, length: 60, height: 7 });
    const item = catalogue(slug);
    const piece = createPlacedItem(item.id, 0, 0);
    usePlacementStore.setState({ placedItems: [piece], snapEnabled: false, ghostPosition: null });
    useSelectionStore.getState().clearSelection();
    // Level but for a little: 3 m from the piece, looking 0.4 m down over 6 m.
    camera.position.set(0, eye, 3);
    camera.lookAt(0, eye - 0.4, -3);
    camera.updateMatrixWorld();
    camera.updateProjectionMatrix();
    standPickBox(piece, item, top);
    // On its top where the eye is above it; on its front, near the top, where the eye is below it.
    const press = top < eye ? screenOf(0, top, 0) : screenOf(0, top - 0.1, item.depth / 2);
    const grab = grabbedAt(press);
    const height = eye / 2;
    expect(grab.y, "the press met the piece above half the camera's height").toBeGreaterThan(height);
    const foot = new Vector3(grab.x, height, grab.z).project(camera);
    const shift = { x: (foot.x + 1) * CANVAS / 2 - press.x, y: (1 - foot.y) * CANVAS / 2 - press.y };
    const base = rayAt({ x: press.x + shift.x, y: press.y + shift.y }, height);
    return { piece, press, hold: { height, shift, offset: { x: base.x - piece.x, z: base.z - piece.z } } };
  }

  const fromEye = (spot: { readonly x: number; readonly z: number }): number => Math.hypot(spot.x - camera.position.x, spot.z - camera.position.z);

  for (const { eye, slug, top, note } of cases) {
    it(`is carried calmly when grabbed ${note}: never still, never the wrong way, as if held at half the camera's height`, () => {
      const { piece, press, hold } = setUp(eye, slug, top);
      render(<SelectionSystem />);
      const start = fromEye(piece);
      pointer("pointerDown", "mouse", press, 2_000);
      const moves = [
        { way: "down", at: { x: press.x, y: press.y + STEP }, most: 1.5 },
        { way: "up", at: { x: press.x, y: press.y - STEP }, most: 6 },
        { way: "sideways", at: { x: press.x + STEP, y: press.y }, most: 0.6 },
      ] as const;
      for (const [index, { way, at, most }] of moves.entries()) {
        pointer("pointerMove", "mouse", at, 2_016 + index * 16);
        const carried = placedNow(piece.id);
        const expected = expectedFor(at, hold);
        expect({ way, x: carried.x, z: carried.z }).toEqual({ way, x: expect.closeTo(expected.x, 6) as number, z: expect.closeTo(expected.z, 6) as number });
        const travel = Math.hypot(carried.x - piece.x, carried.z - piece.z);
        expect(travel, `${way}: the piece moves`).toBeGreaterThan(0.05);
        expect(travel, `${way}: by no more than ${String(most)} m`).toBeLessThan(most);
        if (way === "down") expect(fromEye(carried), "down brings it nearer").toBeLessThan(start);
        if (way === "up") expect(fromEye(carried), "up takes it further").toBeGreaterThan(start);
      }
      pointer("pointerUp", "mouse", press, 2_100);
    });
  }

  it("is held exactly where it was grabbed when the camera looks up at it close by, where the point below would stand behind the eye", () => {
    useRoomDimensionsStore.getState().setDimensions({ width: 60, length: 60, height: 7 });
    const item = catalogue("projector-screen");
    const piece = createPlacedItem(item.id, 0, 0);
    usePlacementStore.setState({ placedItems: [piece], snapEnabled: false, ghostPosition: null });
    // A 1.6 m eye half a metre before a 2.2 m screen, looking up at 45 degrees: as a walk lets a person look.
    camera.position.set(0, 1.6, 0.8);
    camera.lookAt(0, 2.6, -0.2);
    camera.updateMatrixWorld();
    camera.updateProjectionMatrix();
    standPickBox(piece, item, 2.2);
    const press = screenOf(0, 2, item.depth / 2);
    const grab = grabbedAt(press);
    // The fixture is the one the guard is for: the point on the screen's vertical at half the eye's height (0.8 m)
    // stands behind the eye's plane.
    const look = camera.getWorldDirection(new Vector3());
    const grabDepth = grab.clone().sub(camera.position).dot(look);
    expect(grabDepth - (grab.y - 0.8) * look.y, "the point below stands behind the eye").toBeLessThan(0);
    render(<SelectionSystem />);
    pointer("pointerDown", "mouse", press, 2_000);
    const held = rayAt(press, grab.y);
    const at = { x: press.x + 30, y: press.y };
    pointer("pointerMove", "mouse", at, 2_016);
    const under = rayAt(at, grab.y);
    const carried = placedNow(piece.id);
    // Held at the height it was grabbed: the grabbed point is under the pointer, and the piece moved.
    expect({ x: carried.x + held.x - piece.x, z: carried.z + held.z - piece.z }).toEqual({ x: expect.closeTo(under.x, 6) as number, z: expect.closeTo(under.z, 6) as number });
    expect(Math.hypot(carried.x - piece.x, carried.z - piece.z)).toBeGreaterThan(0.01);
    pointer("pointerUp", "mouse", at, 2_100);
  });

  it("is carried the same way by a finger, the lift's raise above it", () => {
    const { piece, press, hold } = setUp(1.7, "projector-screen", 2.2);
    const raise = ghostRaisePx(852);
    render(<SelectionSystem />);
    const start = fromEye(piece);
    pointer("pointerDown", "touch", press, 2_000);
    act(() => { now = 2_000 + LIFT_HOLD_MS + 20; vi.advanceTimersByTime(LIFT_HOLD_MS + 20); });
    expect(useTouchGestureStore.getState().mode).toBe("lift");
    const at = { x: press.x, y: press.y + STEP };
    pointer("pointerMove", "touch", { x: at.x, y: at.y + raise }, 2_600);
    const carried = placedNow(piece.id);
    const expected = expectedFor(at, hold);
    expect({ x: carried.x, z: carried.z }).toEqual({ x: expect.closeTo(expected.x, 6) as number, z: expect.closeTo(expected.z, 6) as number });
    expect(fromEye(carried)).toBeLessThan(start);
    pointer("pointerUp", "touch", { x: at.x, y: at.y + raise }, 2_700);
  });
});

/**
 * A camera brought down to the plane a piece is held on, or below it, during the carry (a wheel zoom in the lowest
 * orbit takes it to about 0.76 m, below a poseur table held at 1.075 m). The pointer's ray then meets that plane only
 * above the horizon, where moving the pointer down sends the piece away. The piece stays where it is until the
 * camera is above the plane again.
 */
describe("a camera brought down to the plane a piece is held on, during the carry", () => {
  it("leaves the piece where it is, and carries it again once the camera is back above that plane", () => {
    useRoomDimensionsStore.getState().setDimensions({ width: 60, length: 60, height: 7 });
    const item = catalogue("poseur-table");
    const top = 1.075;
    const piece = createPlacedItem(item.id, 0, 0);
    usePlacementStore.setState({ placedItems: [piece], snapEnabled: false, ghostPosition: null });
    useSelectionStore.getState().clearSelection();
    aim({ x: 0, z: 0 }, 3, 4);
    standPickBox(piece, item, top);
    const press = screenOf(0, top, 0);
    render(<SelectionSystem />);
    pointer("pointerDown", "mouse", press, 2_000);
    const held = rayAt(press, top);
    const grab = { x: held.x - piece.x, z: held.z - piece.z };
    const first = { x: press.x + 40, y: press.y };
    pointer("pointerMove", "mouse", { x: press.x + 20, y: press.y }, 2_016);
    pointer("pointerMove", "mouse", first, 2_032);
    const under = rayAt(first, top);
    const carried = placedNow(piece.id);
    expect({ x: carried.x + grab.x, z: carried.z + grab.z }).toEqual({ x: expect.closeTo(under.x, 6) as number, z: expect.closeTo(under.z, 6) as number });
    expect(Math.hypot(carried.x - piece.x, carried.z - piece.z), "the carry moved the piece").toBeGreaterThan(0.1);
    // The wheel brings the camera to 0.76 m, below the plane the table is held on, looking up at its top.
    camera.position.set(0, 0.76, 4);
    camera.lookAt(0, 1, 0);
    camera.updateMatrixWorld();
    camera.updateProjectionMatrix();
    const target = screenOf(0.6, top, 0.3);
    const there = rayAt(target, top);
    // The fixture is the one this is for: the ray meets the plane, and held at it the piece would go somewhere else.
    expect(Math.hypot(there.x - grab.x - carried.x, there.z - grab.z - carried.z)).toBeGreaterThan(0.1);
    pointer("pointerMove", "mouse", target, 2_048);
    pointer("pointerMove", "mouse", { x: target.x, y: target.y + 30 }, 2_064);
    expect(placedNow(piece.id).x).toBe(carried.x);
    expect(placedNow(piece.id).z).toBe(carried.z);
    // The camera above the plane again: the piece follows the pointer, as before.
    aim({ x: 0, z: 0 }, 3, 4);
    const back = { x: press.x - 40, y: press.y };
    pointer("pointerMove", "mouse", back, 2_080);
    const returned = rayAt(back, top);
    const followed = placedNow(piece.id);
    expect({ x: followed.x + grab.x, z: followed.z + grab.z }).toEqual({ x: expect.closeTo(returned.x, 6) as number, z: expect.closeTo(returned.z, 6) as number });
    pointer("pointerUp", "mouse", back, 2_100);
  });
});

/** Every piece of the layout whose footprint crosses the walls the planner draws, or whose save the API would refuse. */
function outsideTheRoom(): readonly string[] {
  const placed = usePlacementStore.getState().placedItems;
  const refused = new Set(placementsOutsideFloor(placed.map((piece) => ({ positionX: piece.x, positionZ: piece.z })), GRAND_HALL.floorPlanOutline).map(({ index }) => index));
  return placed.flatMap((piece, index) => {
    const item = getCatalogueItem(piece.catalogueItemId);
    const through = item !== undefined && !isWithinRoomBounds(piece.x, piece.z, item, piece.rotationY, HALL_WALLS, piece.scale);
    return refused.has(index) || through ? [`${piece.id} at ${piece.x.toFixed(3)}, ${piece.z.toFixed(3)}`] : [];
  });
}

/** How far the layout's footprints reach toward each wall: the least gap to it, metres. */
function gapsToWalls(): { readonly west: number; readonly east: number; readonly north: number; readonly south: number } {
  let west = Infinity;
  let east = Infinity;
  let north = Infinity;
  let south = Infinity;
  for (const piece of usePlacementStore.getState().placedItems) {
    const item = getCatalogueItem(piece.catalogueItemId);
    if (item === undefined) continue;
    const { halfW, halfD } = computeRotatedFootprint(item, piece.rotationY, piece.scale);
    west = Math.min(west, piece.x - halfW + HALL_WALLS.width / 2);
    east = Math.min(east, HALL_WALLS.width / 2 - (piece.x + halfW));
    north = Math.min(north, piece.z - halfD + HALL_WALLS.length / 2);
    south = Math.min(south, HALL_WALLS.length / 2 - (piece.z + halfD));
  }
  return { west, east, north, south };
}

describe("a table carried past a wall of the Grand Hall", () => {
  const walls = [
    { wall: "west", push: { x: -1, z: 0 } },
    { wall: "east", push: { x: 1, z: 0 } },
    { wall: "north", push: { x: 0, z: -1 } },
    { wall: "south", push: { x: 0, z: 1 } },
  ] as const;
  for (const { wall, push } of walls) {
    for (const [view, height] of [["low", 1.7], ["high", 9]] as const) {
      it(`stops at the ${wall} wall with its chairs, slides along it, and is let go in the room (${view} camera)`, () => {
        useRoomDimensionsStore.getState().setDimensions(HALL_WALLS);
        useEditorStore.setState({ space: GRAND_HALL });
        const table = catalogue("round-table-6ft");
        const next = seeded(20_261_219 + height * 10 + (push.x + 2) * 3 + push.z);
        const top = 0.74;
        let checked = 0;
        for (let round = 0; round < 8 && checked < 3; round += 1) {
          cleanup();
          // A round of eight well inside, a few metres from the wall.
          const start = { x: push.x === 0 ? (next() - 0.5) * 10 : push.x * (5 + next() * 2), z: push.z === 0 ? (next() - 0.5) * 3 : push.z * (1 + next()) };
          // A round with its eight chairs, and on every other round a round alone, whose flush spot by the long walls is nearer the grid line past the wall.
          const group = createTableGroup(table.id, start.x, start.z, 0, round % 2 === 0 ? 8 : 0);
          const primary = group.find((piece) => piece.catalogueItemId === table.id);
          if (primary === undefined) throw new Error("Missing the round");
          usePlacementStore.setState({ placedItems: group, snapEnabled: true, ghostPosition: null });
          useSelectionStore.getState().clearSelection();
          // The camera behind the table from the wall it goes to, looking past it toward that wall.
          camera.position.set(start.x - push.x * (height + 2), height, start.z - push.z * (height + 2) + (push.z === 0 ? height * 0.6 : 0));
          camera.lookAt(start.x + push.x * 2, 0, start.z + push.z * 2);
          camera.updateMatrixWorld();
          camera.updateProjectionMatrix();
          standPickBox(primary, table, top);
          const press = screenOf(start.x, top, start.z);
          // The hand goes past the wall, by half a metre to three, drifting up to a metre along it.
          const along = (next() - 0.5) * 2;
          const beyond = 0.5 + next() * 2.5;
          const wallLine = push.x === 0 ? HALL_WALLS.length / 2 : HALL_WALLS.width / 2;
          const reach = wallLine + beyond - Math.abs(push.x === 0 ? start.z : start.x);
          const path = Array.from({ length: 12 }, (_unused, i) => {
            const f = (i + 1) / 12;
            return screenOf(start.x + push.x * reach * f + (push.x === 0 ? along * f : 0), top, start.z + push.z * reach * f + (push.z === 0 ? along * f : 0));
          });
          const last = path.at(-1);
          if (last === undefined || !onCanvas(press) || !path.every(onCanvas)) continue;
          render(<SelectionSystem />);
          const held = rayAt(press, top);
          const grab = { x: held.x - start.x, z: held.z - start.z };
          const t0 = 2_000 + round * 5_000;
          pointer("pointerDown", "mouse", press, t0);
          for (const [i, at] of path.entries()) pointer("pointerMove", "mouse", at, t0 + (i + 1) * 16);
          // In the hand: in the room, its chairs against the wall it was pushed to, a millimetre off it, so the
          // save's answer, rounded to the millimetre, never puts one through it.
          expect(outsideTheRoom()).toEqual([]);
          expect(gapsToWalls()[wall]).toBeGreaterThan(0.001 - 1e-6);
          expect(gapsToWalls()[wall]).toBeLessThan(0.0011);
          // And along the wall it went where the hand went: the grabbed point under the pointer along the wall.
          const under = rayAt(last, top);
          const carried = placedNow(primary.id);
          if (push.x === 0) expect(carried.x + grab.x).toBeCloseTo(under.x, 6);
          else expect(carried.z + grab.z).toBeCloseTo(under.z, 6);
          pointer("pointerUp", "mouse", last, t0 + 400);
          // Let go: still in the room, the grid taking it only where it keeps the room.
          expect(outsideTheRoom()).toEqual([]);
          checked += 1;
        }
        expect(checked).toBe(3);
      });
    }
  }
});

describe("a piece already standing outside the room, where a save refuses it", () => {
  function carry(to: { readonly x: number; readonly z: number }, from: { readonly x: number; readonly z: number }, t0: number): void {
    const top = 0.45;
    const press = screenOf(from.x, top, from.z);
    pointer("pointerDown", "mouse", press, t0);
    for (let step = 1; step <= 6; step += 1) {
      const f = step / 6;
      pointer("pointerMove", "mouse", screenOf(from.x + (to.x - from.x) * f, top, from.z + (to.z - from.z) * f), t0 + step * 16);
    }
    pointer("pointerUp", "mouse", screenOf(to.x, top, to.z), t0 + 200);
  }

  function setUp(): PlacedItem {
    useRoomDimensionsStore.getState().setDimensions(HALL_WALLS);
    useEditorStore.setState({ space: GRAND_HALL });
    const chair = catalogue("banquet-chair");
    // Stored before the hall's outline was what it is: its centre 0.23 m past the west wall.
    const piece = createPlacedItem(chair.id, -10.8, 0);
    usePlacementStore.setState({ placedItems: [piece], snapEnabled: false, ghostPosition: null });
    camera.position.set(-6, 4, 3);
    camera.lookAt(-10, 0, 0);
    camera.updateMatrixWorld();
    camera.updateProjectionMatrix();
    standPickBox(piece, chair, 0.45);
    return piece;
  }

  it("is set back where it was taken up when it is let go still outside, and the line says why; carried back in, it stays", () => {
    const piece = setUp();
    render(<SelectionSystem />);
    carry({ x: -11.2, z: 0.6 }, { x: -10.8, z: 0 }, 2_000);
    expect(placedNow(piece.id).x).toBeCloseTo(-10.8, 9);
    expect(placedNow(piece.id).z).toBeCloseTo(0, 9);
    expect(usePlacementNoticeStore.getState().notice?.text).toBe("Set back where it was. A piece cannot be set down outside the room's walls.");
    usePlacementNoticeStore.getState().dismiss();
    // Carried back into the room it follows the hand, and is let go where the hand lets it go.
    carry({ x: -8.5, z: 0.5 }, { x: -10.8, z: 0 }, 4_000);
    expect(placedNow(piece.id).x).toBeCloseTo(-8.5, 1);
    expect(outsideTheRoom()).toEqual([]);
    expect(usePlacementNoticeStore.getState().notice).toBeNull();
  });

  for (const cut of ["the window losing focus", "the browser cancelling the pointer"] as const) {
    it(`is set back where it was taken up when the carry is cut off by ${cut}, as a release sets it back`, () => {
      const piece = setUp();
      render(<SelectionSystem />);
      const top = 0.45;
      pointer("pointerDown", "mouse", screenOf(-10.8, top, 0), 2_000);
      for (let step = 1; step <= 6; step += 1) {
        pointer("pointerMove", "mouse", screenOf(-10.8 - 0.4 * (step / 6), top, 0.6 * (step / 6)), 2_000 + step * 16);
      }
      // Carried, still outside: somewhere else than where it was taken up.
      expect(placedNow(piece.id).x).toBeLessThan(-10.9);
      act(() => {
        if (cut === "the window losing focus") window.dispatchEvent(new Event("blur"));
        else fireEvent.pointerCancel(canvas, { pointerId: 1, pointerType: "mouse", isPrimary: true });
      });
      expect(placedNow(piece.id).x).toBeCloseTo(-10.8, 9);
      expect(placedNow(piece.id).z).toBeCloseTo(0, 9);
      expect(usePlacementNoticeStore.getState().notice?.text).toBe("Set back where it was. A piece cannot be set down outside the room's walls.");
    });
  }
});

/**
 * A seat key pressed during a carry. The + and - keys edit the selection as the arrows, R, Delete and the other keys
 * do, so a carry in the hand is closed first, and set back where it was taken up if it stands where a save refuses it.
 * The key's own edit starts a new undo step, which makes the carry's gesture stale: a carry left open is closed by the
 * next move of the pointer without the set-back, and the table stays at a new place outside the room.
 */
describe("a seat key pressed while a table stored outside the room is carried", () => {
  const top = 0.74;

  /** A round with four chairs stored 0.23 m past the Grand Hall's west wall, in a scene with the camera above it. */
  function setUpTable(): { readonly table: PlacedItem; readonly stored: readonly PlacedItem[] } {
    useRoomDimensionsStore.getState().setDimensions(HALL_WALLS);
    useEditorStore.setState({ space: GRAND_HALL });
    const round = catalogue("round-table-6ft");
    const stored = createTableGroup(round.id, -10.8, 0, 0, 4);
    const table = stored.find((piece) => piece.catalogueItemId === round.id);
    if (table === undefined) throw new Error("Missing the round");
    usePlacementStore.setState({ placedItems: stored, snapEnabled: false, ghostPosition: null });
    useSelectionStore.getState().clearSelection();
    camera.position.set(-6, 4, 3);
    camera.lookAt(-10, 0, 0);
    camera.updateMatrixWorld();
    camera.updateProjectionMatrix();
    standPickBox(table, round, top);
    return { table, stored };
  }

  /** Takes the table up and carries it further out, past the west wall, then presses `key`, moves on and lets go. */
  function carryAndPress(key: { readonly key: string; readonly code: string; readonly shiftKey?: boolean }): { readonly table: PlacedItem; readonly stored: readonly PlacedItem[] } {
    const { table, stored } = setUpTable();
    render(<SelectionSystem />);
    pointer("pointerDown", "mouse", screenOf(-10.8, top, 0), 2_000);
    for (let step = 1; step <= 6; step += 1) {
      pointer("pointerMove", "mouse", screenOf(-10.8 - 0.4 * (step / 6), top, 0.6 * (step / 6)), 2_000 + step * 16);
    }
    // Carried, still outside: somewhere else than where it was taken up.
    expect(placedNow(table.id).x).toBeLessThan(-10.9);
    act(() => { fireEvent.keyDown(window, key); });
    pointer("pointerMove", "mouse", screenOf(-11.3, top, 0.9), 2_200);
    pointer("pointerUp", "mouse", screenOf(-11.3, top, 0.9), 2_300);
    return { table, stored };
  }

  /** The pieces that stand outside the room, where a save refuses them, at a place other than the one the layout was stored at. */
  function movedOutside(stored: readonly PlacedItem[]): readonly string[] {
    const placed = usePlacementStore.getState().placedItems;
    const refused = new Set(placementsOutsideFloor(placed.map((piece) => ({ positionX: piece.x, positionZ: piece.z })), GRAND_HALL.floorPlanOutline).map(({ index }) => index));
    return placed.flatMap((piece, index) => {
      const was = stored.find((candidate) => candidate.id === piece.id);
      const moved = was === undefined || Math.abs(was.x - piece.x) > 1e-9 || Math.abs(was.z - piece.z) > 1e-9;
      return refused.has(index) && moved ? [`${piece.id} at ${piece.x.toFixed(3)}, ${piece.z.toFixed(3)}`] : [];
    });
  }

  it("pressing plus during the carry sets the table back where it was taken up, and no piece is left at a new place outside", () => {
    const { table, stored } = carryAndPress({ key: "+", code: "Equal", shiftKey: true });
    expect(placedNow(table.id).x).toBeCloseTo(-10.8, 9);
    expect(placedNow(table.id).z).toBeCloseTo(0, 9);
    expect(movedOutside(stored)).toEqual([]);
  });

  it("pressing minus during the carry sets the table back where it was taken up, and no piece is left at a new place outside", () => {
    const { table, stored } = carryAndPress({ key: "-", code: "Minus" });
    expect(placedNow(table.id).x).toBeCloseTo(-10.8, 9);
    expect(placedNow(table.id).z).toBeCloseTo(0, 9);
    expect(movedOutside(stored)).toEqual([]);
  });
});

/**
 * Keys that edit, pressed while a table stored outside the room is carried further out. Each closes the carry first, so
 * the table goes back where it was taken up, and the line says so beside whatever the key's own edit then says: the
 * planner says one line at a time, and the key's own line must not take the set-back's place.
 */
describe("a key pressed while a table stored outside the room is carried", () => {
  const top = 0.74;
  const SET_BACK = "Set back where it was. A piece cannot be set down outside the room's walls.";
  const SEATS_HELD = "Seats not changed at Table 4: a chair would stand outside the room's walls.";
  const pointDescriptor = Object.getOwnPropertyDescriptor(document, "elementFromPoint");
  const undoKeys: (() => void)[] = [];

  beforeEach(() => {
    setPlannerFeaturesForTesting({ touchArbiter: true, editingKeys: true });
    resetEditingMemoryForTesting();
    Object.defineProperty(document, "elementFromPoint", { configurable: true, value: vi.fn(() => canvas) });
  });

  afterEach(() => {
    pasteSpot.at = null;
    while (undoKeys.length > 0) undoKeys.pop()?.();
    resetEditingMemoryForTesting();
    if (pointDescriptor === undefined) Reflect.deleteProperty(document, "elementFromPoint");
    else Object.defineProperty(document, "elementFromPoint", pointDescriptor);
  });

  /**
   * Table 4, a round with four chairs stored 0.23 m past the Grand Hall's west wall, taken up and carried further out
   * past it (the hand stays on the canvas). A chair stands free in the room, copied beforehand, when `copied` is set.
   */
  function carryTableFurtherOut(copied: boolean): { readonly table: PlacedItem; readonly stored: readonly PlacedItem[] } {
    useRoomDimensionsStore.getState().setDimensions(HALL_WALLS);
    useEditorStore.setState({ space: GRAND_HALL });
    const round = catalogue("round-table-6ft");
    const stored = createTableGroup(round.id, -10.8, 0, 0, 4).map((piece) => (piece.catalogueItemId === round.id ? { ...piece, label: "Table 4" } : piece));
    const table = stored.find((piece) => piece.catalogueItemId === round.id);
    if (table === undefined) throw new Error("Missing the round");
    const free = createPlacedItem(catalogue("banquet-chair").id, -3, 2);
    usePlacementStore.setState({ placedItems: copied ? [...stored, free] : stored, snapEnabled: false, ghostPosition: null });
    useSelectionStore.getState().clearSelection();
    if (copied) {
      useSelectionStore.getState().select(free.id);
      expect(copySelection()).toBe(true);
      useSelectionStore.getState().clearSelection();
    }
    camera.position.set(-6, 4, 3);
    camera.lookAt(-10, 0, 0);
    camera.updateMatrixWorld();
    camera.updateProjectionMatrix();
    standPickBox(table, round, top);
    render(<SelectionSystem />);
    pointer("pointerDown", "mouse", screenOf(-10.8, top, 0), 2_000);
    for (let step = 1; step <= 6; step += 1) {
      pointer("pointerMove", "mouse", screenOf(-10.8 - 0.4 * (step / 6), top, 0.6 * (step / 6)), 2_000 + step * 16);
    }
    // Carried, still outside: somewhere else than where it was taken up.
    expect(placedNow(table.id).x).toBeLessThan(-10.9);
    return { table, stored };
  }

  /** Moves the pointer on and lets go, as a person does after pressing a key mid-carry. */
  function moveOnAndLetGo(): void {
    pointer("pointerMove", "mouse", screenOf(-11.3, top, 0.9), 2_200);
    pointer("pointerUp", "mouse", screenOf(-11.3, top, 0.9), 2_300);
  }

  it("Ctrl V during the carry sets the table back where it was taken up, and the copy is set down in the room", () => {
    const { table, stored } = carryTableFurtherOut(true);
    pasteSpot.at = { x: 2, z: 2 };
    act(() => { fireEvent.keyDown(window, { key: "v", code: "KeyV", ctrlKey: true }); });
    moveOnAndLetGo();
    expect(placedNow(table.id).x).toBeCloseTo(-10.8, 9);
    expect(placedNow(table.id).z).toBeCloseTo(0, 9);
    // The copy of the free chair stands where the pointer was: the paste was made, as one step after the set-back.
    const placed = usePlacementStore.getState().placedItems;
    expect(placed).toHaveLength(stored.length + 2);
    expect(placed.some((piece) => Math.abs(piece.x - 2) < 0.2 && Math.abs(piece.z - 2) < 0.2)).toBe(true);
    expect(usePlacementNoticeStore.getState().notice?.text).toBe(SET_BACK);
  });

  it("plus during the carry says both: the table set back and the seats the wall left as they were", () => {
    const { table } = carryTableFurtherOut(false);
    act(() => { fireEvent.keyDown(window, { key: "+", code: "Equal", shiftKey: true }); });
    expect(placedNow(table.id).x).toBeCloseTo(-10.8, 9);
    expect(usePlacementNoticeStore.getState().notice?.text).toBe(`${SET_BACK} ${SEATS_HELD}`);
    moveOnAndLetGo();
  });

  it("minus during the carry says both: the table set back and the seats the wall left as they were", () => {
    const { table } = carryTableFurtherOut(false);
    act(() => { fireEvent.keyDown(window, { key: "-", code: "Minus" }); });
    expect(placedNow(table.id).x).toBeCloseTo(-10.8, 9);
    expect(usePlacementNoticeStore.getState().notice?.text).toBe(`${SET_BACK} ${SEATS_HELD}`);
    moveOnAndLetGo();
  });

  /**
   * A key held down repeats. The first press closed the carry and said the set-back beside its own line; a repeat has no
   * carry left to close, and what it says of its own must not take that line's place.
   */
  it("plus held down keeps the set-back line beside the seats line at each repeat", () => {
    const { table } = carryTableFurtherOut(false);
    act(() => { fireEvent.keyDown(window, { key: "+", code: "Equal", shiftKey: true }); });
    expect(usePlacementNoticeStore.getState().notice?.text).toBe(`${SET_BACK} ${SEATS_HELD}`);
    for (let repeat = 0; repeat < 3; repeat += 1) {
      act(() => { fireEvent.keyDown(window, { key: "+", code: "Equal", shiftKey: true, repeat: true }); });
      expect(usePlacementNoticeStore.getState().notice?.text).toBe(`${SET_BACK} ${SEATS_HELD}`);
    }
    expect(placedNow(table.id).x).toBeCloseTo(-10.8, 9);
    moveOnAndLetGo();
  });

  /**
   * Undo and Redo that find nothing to apply change nothing, so the carry is not ended by them: the next move of the
   * hand goes on carrying, and the piece is set back where it was taken up when the hand lets go. Only a step that is
   * applied replaces the plan under the hand (the editor store's cases). Nothing here writes to the editor's timeline,
   * so every one of these finds it empty.
   */
  for (const key of [
    { name: "Ctrl Y", verb: "redo", init: { key: "y", code: "KeyY", ctrlKey: true } },
    { name: "Ctrl Shift Z", verb: "redo", init: { key: "Z", code: "KeyZ", ctrlKey: true, shiftKey: true } },
    { name: "Ctrl Z", verb: "undo", init: { key: "z", code: "KeyZ", ctrlKey: true } },
  ] as const) {
    it(`${key.name} during the carry, with nothing to ${key.verb}, leaves it open: the table is set back where it was taken up, and the line says so`, () => {
      const { table } = carryTableFurtherOut(false);
      undoKeys.push(registerKeyBindings(undoKeyBindings()));
      act(() => { fireEvent.keyDown(window, key.init); });
      moveOnAndLetGo();
      expect(placedNow(table.id).x).toBeCloseTo(-10.8, 9);
      expect(placedNow(table.id).z).toBeCloseTo(0, 9);
      expect(usePlacementNoticeStore.getState().notice?.text).toBe(SET_BACK);
    });
  }
});
