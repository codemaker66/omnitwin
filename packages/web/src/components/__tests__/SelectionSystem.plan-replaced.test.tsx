import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { BoxGeometry, Group, Mesh, MeshBasicMaterial, PerspectiveCamera, Raycaster, Scene, Vector3 } from "three";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TRADES_HALL_ROOMS } from "@omnitwin/types";
import { SelectionSystem } from "../SelectionSystem.js";
import { EditorBridge, __resetEditorBridgeMountCountForTests, placedItemToEditor } from "../editor/EditorBridge.js";
import type { Space } from "../../api/spaces.js";
import { getCatalogueItemBySlug, type CatalogueItem } from "../../lib/catalogue.js";
import { createPlacedItem, type PlacedItem } from "../../lib/placement.js";
import { useCatalogueStore } from "../../stores/catalogue-store.js";
import { useEditorStore, type EditorObject } from "../../stores/editor-store.js";
import { useLayoutTimelinePreviewStore } from "../../stores/layout-timeline-preview-store.js";
import { usePlacementNoticeStore } from "../../stores/placement-notice-store.js";
import { usePlacementStore } from "../../stores/placement-store.js";
import { useRoomDimensionsStore } from "../../stores/room-dimensions-store.js";
import { useSelectionStore } from "../../stores/selection-store.js";
import { useToolStore } from "../../stores/tool-store.js";

// ---------------------------------------------------------------------------
// A piece carried outside the room, and the plan replaced under the hand. A
// piece stored outside the room's walls follows the hand and, let go or cut
// off still outside, is set back where it was taken up. That set-back belongs
// to the plan the carry began on. Where the plan is replaced during the carry
// (a reload after a conflict, Ctrl+Z, a history preview that holds the layout
// still), the gesture is closed and writes nothing: the scene's bridge carries
// a placement write to the editor at once, so the old scene would land over
// the new plan, marked unsaved.
// ---------------------------------------------------------------------------

const renderer = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
vi.mock("@react-three/fiber", () => ({ useThree: () => renderer.value }));
vi.mock("../../lib/reduced-motion.js", () => ({ prefersReducedMotion: () => true }));
vi.mock("../../api/configuration-conflict.js", () => ({ parseRevisionConflict: vi.fn(() => null) }));
vi.mock("../../api/configurations.js", () => ({
  publicBatchSave: vi.fn(), authBatchSave: vi.fn(),
}));
vi.mock("../../api/action-log.js", () => ({ postActionBatch: vi.fn() }));

const CANVAS = 400;
const TOP = 0.45;
let canvas: HTMLCanvasElement;
let scene: Scene;
let camera: PerspectiveCamera;
let now = 0;
const disposables: { dispose(): void }[] = [];

/** The Grand Hall as its row stores it: 21.14 x 10.59 m, centred. */
const GRAND_HALL: Space = {
  id: "s-gh", venueId: "v-th", name: "Grand Hall", slug: "grand-hall",
  widthM: "21.14", lengthM: "10.59", heightM: "6.70",
  floorPlanOutline: [...TRADES_HALL_ROOMS[0].floorPlanOutline],
};
/** The hall's walls as the planner draws them, at the scan's 21.135 x 10.59 m. */
const HALL_WALLS = { width: 21.135, length: 10.59, height: 6.7 } as const;

function catalogue(slug: string): CatalogueItem {
  const item = getCatalogueItemBySlug(slug);
  if (item === undefined) throw new Error(`Missing catalogue fixture ${slug}`);
  return item;
}

beforeEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
  now = 10_000;
  vi.spyOn(Date, "now").mockImplementation(() => now);
  localStorage.clear();
  useLayoutTimelinePreviewStore.getState().clear();
  useEditorStore.getState().reset();
  useSelectionStore.getState().clearSelection();
  useCatalogueStore.getState().clearSelection();
  useToolStore.getState().setTool("select");
  usePlacementNoticeStore.getState().dismiss();
  __resetEditorBridgeMountCountForTests();
  canvas = document.createElement("canvas");
  const captured = new Set<number>();
  canvas.setPointerCapture = (id) => { captured.add(id); };
  canvas.hasPointerCapture = (id) => captured.has(id);
  canvas.releasePointerCapture = (id) => { captured.delete(id); };
  document.body.append(canvas);
  vi.spyOn(canvas, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, CANVAS, CANVAS));
  camera = new PerspectiveCamera(50, 1, 0.1, 200);
  scene = new Scene();
});

afterEach(() => {
  cleanup();
  canvas.remove();
  for (const item of disposables.splice(0)) item.dispose();
  useLayoutTimelinePreviewStore.getState().clear();
  useEditorStore.getState().reset();
  useRoomDimensionsStore.getState().setDimensions({ width: 21.135, length: 10.59, height: 6.7 });
  vi.restoreAllMocks();
});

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

function pointer(type: "pointerDown" | "pointerMove" | "pointerUp", at: { readonly x: number; readonly y: number }): void {
  act(() => {
    fireEvent[type](canvas, { pointerId: 1, pointerType: "mouse", isPrimary: true, button: 0,
      buttons: type === "pointerUp" ? 0 : 1, clientX: at.x, clientY: at.y });
  });
}

function placedNow(id: string): PlacedItem {
  const found = usePlacementStore.getState().placedItems.find((item) => item.id === id);
  if (found === undefined) throw new Error("The piece is gone");
  return found;
}

/**
 * A chair stored 0.23 m past the Grand Hall's west wall (the layout was stored before the hall's outline was what
 * it is), in a layout the editor holds and the scene shows, with a camera above it.
 */
function setUp(): { readonly piece: PlacedItem; readonly stored: EditorObject } {
  useRoomDimensionsStore.getState().setDimensions(HALL_WALLS);
  const chair = catalogue("banquet-chair");
  const piece = createPlacedItem(chair.id, -10.8, 0);
  const stored = placedItemToEditor(piece, undefined);
  usePlacementStore.setState({ placedItems: [piece], snapEnabled: false, ghostPosition: null });
  useEditorStore.setState({
    configId: "pointer-layout", configRevision: 1, isPublicPreview: true, space: GRAND_HALL,
    objects: [stored], baseObjects: [stored],
  });
  camera.position.set(-6, 4, 3);
  camera.lookAt(-10, 0, 0);
  camera.updateMatrixWorld();
  camera.updateProjectionMatrix();
  standPickBox(piece, chair, TOP);
  return { piece, stored };
}

/** Takes the chair up and carries it further out, past the west wall: it follows the hand, still outside. */
function carryFurtherOut(piece: PlacedItem): void {
  pointer("pointerDown", screenOf(-10.8, TOP, 0));
  for (let step = 1; step <= 6; step += 1) {
    pointer("pointerMove", screenOf(-10.8 - 0.4 * (step / 6), TOP, 0.6 * (step / 6)));
  }
  expect(placedNow(piece.id).x).toBeLessThan(-10.9);
}

describe("a piece carried outside the room when the plan is replaced", () => {
  it("a reload that brings another plan in is not written over by the old scene, and says nothing was set back", () => {
    const { piece, stored } = setUp();
    render(<><SelectionSystem /><EditorBridge /></>);
    carryFurtherOut(piece);
    // The page reloads after a conflict: another plan, with the chair where the server holds it.
    const reloaded = [{ ...stored, positionX: -4, positionZ: 1 }];
    act(() => {
      useEditorStore.setState({ configId: "reloaded-layout", configRevision: 9, objects: reloaded, baseObjects: reloaded, isDirty: false });
    });
    // The new plan stands as it was loaded: nothing of the old scene landed over it, nothing is marked unsaved.
    expect(useEditorStore.getState().objects).toBe(reloaded);
    expect(useEditorStore.getState().isDirty).toBe(false);
    expect(placedNow(piece.id).x).toBeCloseTo(-4, 9);
    expect(placedNow(piece.id).z).toBeCloseTo(1, 9);
    expect(usePlacementNoticeStore.getState().notice).toBeNull();
  });

  it("Ctrl+Z leaves the undone plan as undo made it, and says nothing was set back", () => {
    const { piece } = setUp();
    render(<><SelectionSystem /><EditorBridge /></>);
    carryFurtherOut(piece);
    // The carry's own frames are the timeline's one step: undo takes it back.
    expect(useEditorStore.getState().history.past.length).toBeGreaterThan(0);
    let undone: readonly EditorObject[] = [];
    act(() => {
      useEditorStore.getState().undo();
      undone = useEditorStore.getState().objects;
    });
    expect(useEditorStore.getState().history.past).toHaveLength(0);
    expect(useEditorStore.getState().objects).toBe(undone);
    expect(placedNow(piece.id).x).toBeCloseTo(-10.8, 9);
    expect(usePlacementNoticeStore.getState().notice).toBeNull();
  });

  it("a history preview that holds the layout still takes the carry off the hand and says nothing was set back", () => {
    const { piece } = setUp();
    render(<SelectionSystem />);
    carryFurtherOut(piece);
    const carried = placedNow(piece.id).x;
    act(() => { useLayoutTimelinePreviewStore.getState().showPending("Loading phase"); });
    // The preview locks the layout: no move is made, so none is said.
    expect(placedNow(piece.id).x).toBe(carried);
    expect(usePlacementNoticeStore.getState().notice).toBeNull();
  });
});
