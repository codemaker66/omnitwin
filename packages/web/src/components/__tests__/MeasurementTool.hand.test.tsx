import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { DoubleSide, Mesh, MeshBasicMaterial, PerspectiveCamera, PlaneGeometry, Raycaster, Scene } from "three";
import { PlacementGhost } from "../PlacementGhost.js";
import { MeasurementTool } from "../MeasurementTool.js";
import { TapeMeasure } from "../TapeMeasure.js";
import { useCatalogueStore } from "../../stores/catalogue-store.js";
import { usePlacementStore } from "../../stores/placement-store.js";
import { useSelectionStore } from "../../stores/selection-store.js";
import { useMeasurementStore } from "../../stores/measurement-store.js";
import { useGuidelineStore } from "../../stores/guideline-store.js";
import { useToolStore } from "../../stores/tool-store.js";
import { useTouchGestureStore } from "../../stores/touch-gesture-store.js";
import { getCatalogueItemBySlug } from "../../lib/catalogue.js";
import { PLANNER_INTERACTION_FLOOR_NAME } from "../../lib/planner-interaction-floor.js";

// ---------------------------------------------------------------------------
// A piece in hand and a tape taken up, both listening to the canvas: taking up
// the tape puts the piece down, so a measuring click sets nothing on the
// layout (as picking up the pen does).
// ---------------------------------------------------------------------------

const graphics = vi.hoisted(() => ({ get: vi.fn<() => {
  scene: Scene;
  camera: PerspectiveCamera;
  raycaster: Raycaster;
  gl: { domElement: HTMLCanvasElement };
  invalidate: () => void;
}>() }));
vi.mock("@react-three/fiber", () => ({
  useThree: () => graphics.get(),
  useFrame: () => undefined,
}));
vi.mock("@react-three/drei", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@react-three/drei")>()),
  Html: () => null,
}));
vi.mock("../FurnitureProxy.js", () => ({ FurnitureProxy: () => null }));
vi.mock("../GhostSet.js", () => ({ GhostSet: () => null }));
vi.mock("../ConstraintViolationSkin.js", () => ({ ConstraintViolationSkin: () => null }));

const poseur = getCatalogueItemBySlug("poseur-table");
if (poseur === undefined) throw new Error("Poseur fixture missing");
const poseurId = poseur.id;

let canvas: HTMLCanvasElement;
let floor: Mesh<PlaneGeometry, MeshBasicMaterial>;
const pointDescriptor = Object.getOwnPropertyDescriptor(document, "elementFromPoint");

beforeEach(() => {
  useTouchGestureStore.getState().end(-Infinity);
  useToolStore.setState({ activeTool: "select", liveValue: null });
  useMeasurementStore.setState({ active: false, measurements: [], pendingPoint: null });
  useGuidelineStore.setState({ active: false, guidelines: [], nextId: 1 });
  useSelectionStore.setState({ selectedIds: new Set() });
  useCatalogueStore.setState({ selectedItemId: poseurId, dragActive: false });
  usePlacementStore.setState({ placedItems: [], ghostPosition: null, ghostRotation: 0, ghostValid: false, ghostInvalidReason: null });
  canvas = document.createElement("canvas");
  document.body.appendChild(canvas);
  vi.spyOn(canvas, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 100, 100));
  Object.defineProperty(document, "elementFromPoint", { configurable: true, value: vi.fn(() => canvas) });
  const scene = new Scene();
  floor = new Mesh(new PlaneGeometry(10, 10), new MeshBasicMaterial({ side: DoubleSide }));
  floor.name = PLANNER_INTERACTION_FLOOR_NAME;
  floor.visible = false;
  floor.rotation.x = -Math.PI / 2;
  scene.add(floor);
  scene.updateMatrixWorld(true);
  const camera = new PerspectiveCamera(60, 1, 0.1, 100);
  camera.position.set(0, 4, 4);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld(true);
  graphics.get.mockReturnValue({ scene, camera, raycaster: new Raycaster(), gl: { domElement: canvas }, invalidate: vi.fn() });
});

afterEach(() => {
  cleanup();
  canvas.remove();
  floor.geometry.dispose();
  floor.material.dispose();
  if (pointDescriptor === undefined) Reflect.deleteProperty(document, "elementFromPoint");
  else Object.defineProperty(document, "elementFromPoint", pointDescriptor);
  useToolStore.setState({ activeTool: "select", liveValue: null });
  useMeasurementStore.setState({ active: false, measurements: [], pendingPoint: null });
  useGuidelineStore.setState({ active: false, guidelines: [], nextId: 1 });
  useCatalogueStore.setState({ selectedItemId: null });
  vi.restoreAllMocks();
});

function clickFloor(): void {
  act(() => { fireEvent.click(canvas, { clientX: 50, clientY: 50, button: 0 }); });
}

describe("taking up a tape with a piece in hand", () => {
  it("a click with the piece in hand and no tape still sets the piece down", () => {
    render(<><PlacementGhost /><MeasurementTool /></>);
    clickFloor();
    expect(usePlacementStore.getState().placedItems).toHaveLength(1);
  });

  it("Measure puts the piece down, and its click starts a tape without setting a piece on the layout", () => {
    render(<><PlacementGhost /><MeasurementTool /></>);
    act(() => { useToolStore.getState().setTool("measure"); });
    clickFloor();
    expect(usePlacementStore.getState().placedItems).toHaveLength(0);
    expect(useCatalogueStore.getState().selectedItemId).toBeNull();
    expect(useMeasurementStore.getState().pendingPoint).not.toBeNull();
  });

  it("the T tape puts the piece down, so a click on the floor sets nothing on the layout", () => {
    render(<><PlacementGhost /><TapeMeasure /></>);
    act(() => { useGuidelineStore.getState().toggle(); });
    clickFloor();
    expect(usePlacementStore.getState().placedItems).toHaveLength(0);
    expect(useCatalogueStore.getState().selectedItemId).toBeNull();
  });
});
