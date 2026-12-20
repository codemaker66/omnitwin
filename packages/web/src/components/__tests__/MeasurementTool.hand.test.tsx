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
import { useChairDialogStore } from "../../stores/chair-dialog-store.js";
import { cancelChairQuestion } from "../../lib/chair-question.js";
import { armOrCancel } from "../planner-chrome/card-keys.js";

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

// ---------------------------------------------------------------------------
// The other order: with a tape up, a piece taken into the hand, by whatever way,
// puts the tape down (Measure gives way to Select; the T tape is put away). The
// next click is then a placing click and never also a tape point.
// ---------------------------------------------------------------------------
describe("taking a piece into the hand with a tape up", () => {
  const roundTable = getCatalogueItemBySlug("round-table-6ft");
  if (roundTable === undefined) throw new Error("Round table fixture missing");
  const roundTableId = roundTable.id;

  const ways: readonly (readonly [string, () => void])[] = [
    ["the furniture list", () => { useCatalogueStore.getState().selectItem(poseurId); }],
    ["a digit on the card rail", () => { armOrCancel("piece:poseur-table"); }],
    ["a catalogue card", () => { useCatalogueStore.getState().armCard("piece:poseur-table"); }],
    ["the table offered back after the chair question", () => {
      useChairDialogStore.getState().showDialog({ catalogueItemId: roundTableId, x: 0, z: 0, rotationY: 0, tableShape: "round" });
      cancelChairQuestion();
    }],
  ];

  beforeEach(() => {
    useCatalogueStore.setState({ selectedItemId: null, armedCardId: null, cardParams: null, dragActive: false });
  });

  afterEach(() => {
    useChairDialogStore.getState().clearDialog();
  });

  it.each(ways)("by %s, Measure gives way to Select and the click starts no tape", (_way, fill) => {
    render(<><PlacementGhost /><MeasurementTool /></>);
    act(() => { useToolStore.getState().setTool("measure"); });
    act(() => { fill(); });
    expect(useCatalogueStore.getState().selectedItemId).not.toBeNull();
    expect(useToolStore.getState().activeTool).toBe("select");
    expect(useMeasurementStore.getState().active).toBe(false);
    clickFloor();
    expect(useMeasurementStore.getState().pendingPoint).toBeNull();
    expect(useMeasurementStore.getState().measurements).toHaveLength(0);
  });

  /**
   * A drawn wall across the middle of the view, between the camera and the floor, so the canvas's centre is a
   * click on a wall: where a T tape that is up starts a guideline.
   */
  function standAWallInView(): void {
    const { scene } = graphics.get();
    const wall = new Mesh(new PlaneGeometry(10, 10), new MeshBasicMaterial({ side: DoubleSide }));
    wall.name = "wall-back";
    wall.position.set(0, 1, 1);
    scene.add(wall);
    scene.updateMatrixWorld(true);
  }

  it("with nothing taken, a click on a wall starts a guideline: the click the case below makes", () => {
    standAWallInView();
    render(<><PlacementGhost /><TapeMeasure /></>);
    act(() => { useGuidelineStore.getState().toggle(); });
    clickFloor();
    expect(useGuidelineStore.getState().guidelines).toHaveLength(1);
  });

  it.each(ways)("by %s, the T tape is put away, and a click on a wall starts no guideline", (_way, fill) => {
    standAWallInView();
    render(<><PlacementGhost /><TapeMeasure /></>);
    act(() => { useGuidelineStore.getState().toggle(); });
    act(() => { fill(); });
    expect(useCatalogueStore.getState().selectedItemId).not.toBeNull();
    expect(useGuidelineStore.getState().active).toBe(false);
    clickFloor();
    expect(useGuidelineStore.getState().guidelines).toHaveLength(0);
  });
});
