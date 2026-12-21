import { act, cleanup, createEvent, fireEvent, render } from "@testing-library/react";
import { BoxGeometry, DoubleSide, Group, Matrix4, Mesh, MeshBasicMaterial, PerspectiveCamera, PlaneGeometry, Raycaster, Scene, Vector3 } from "three";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// ---------------------------------------------------------------------------
// A finger on the room during the Grand Hall's opening show. The show takes a
// press on the room as its Skip and keeps it from the planner (floor/assembly
// README). On a touch screen the planner's touch arbiter hears the same press
// on the window, so a finger held still on a landed table once lifted it,
// carried it and set it down, and the layout's autosave kept the move. Here the
// show and the planner's selection run over one canvas, in both orders the
// window may hear them, and a finger is held on a landed table: once while the
// show plays on, and once (where the device asks for reduced motion) as the
// press that ends the show. Neither moves anything; after the show the same
// hold lifts and moves the table as always.
//
// A finger (or the mouse) that goes on moving on the room during the show is
// the show's for as long as it is down: nothing it does reaches the planner,
// neither its moves nor its lift. A box selection started from where the last
// press was, and left open by the lift the show keeps, would select pieces
// nobody chose and hold the camera's keyboard pan. Each case looks after the
// animation frame the box is updated on has run, and again once the show has
// ended.
//
// The same holds for a mouse that went down during the show on the Skip, or on
// the planner's chrome beside the room, and is dragged onto the room: the
// planner never heard that press either, and what the pointer does on the room
// is kept from it until it lets go. Its press, its moves off the room and its
// lift on the Skip are not the show's to keep: the Skip still answers its own
// click.
// ---------------------------------------------------------------------------

const state = vi.hoisted(() => ({
  three: {} as Record<string, unknown>,
  frame: null as ((root: unknown, delta: number) => void) | null,
  reducedMotion: false,
}));
vi.mock("@react-three/fiber", () => ({
  useThree: (selector?: (root: Record<string, unknown>) => unknown) => (selector === undefined ? state.three : selector(state.three)),
  useFrame: (callback: (root: unknown, delta: number) => void) => { state.frame = callback; },
}));
vi.mock("../../lib/reduced-motion.js", () => ({ prefersReducedMotion: () => state.reducedMotion }));

const { SelectionSystem } = await import("../SelectionSystem.js");
const { GrandAssembly } = await import("../../floor/assembly/GrandAssembly.js");
const { AssemblyReplay } = await import("../../floor/assembly/AssemblyReplay.js");
const { requestAssemblyReplay, resetAssemblyRecallForTests, useAssemblyRecallStore } = await import("../../floor/assembly/recall.js");
const { currentFurniturePresentation } = await import("../../floor/presentation-channel.js");
const { getCatalogueItemBySlug } = await import("../../lib/catalogue.js");
const { createTableGroup } = await import("../../lib/table-group.js");
const { PLANNER_INTERACTION_FLOOR_NAME } = await import("../../lib/planner-interaction-floor.js");
const { setPlannerFeaturesForTesting } = await import("../../lib/planner-features.js");
const { LIFT_HOLD_MS } = await import("../../lib/touch-arbiter.js");
const { isCameraKeyboardPanSuspendedByPlannerState } = await import("../../lib/camera-rig.js");
const { useCatalogueStore } = await import("../../stores/catalogue-store.js");
const { useCockpitStore } = await import("../../stores/cockpit-store.js");
const { useEditorStore } = await import("../../stores/editor-store.js");
const { useHallViewStore } = await import("../../stores/hall-view-store.js");
const { useLayoutTimelinePreviewStore } = await import("../../stores/layout-timeline-preview-store.js");
const { usePlacementStore } = await import("../../stores/placement-store.js");
const { useSelectionStore } = await import("../../stores/selection-store.js");
const { useTouchGestureStore } = await import("../../stores/touch-gesture-store.js");

/** Where the round stands: in view of the show's camera from its first framing to its last. */
const ROUND = { x: -3, z: -1.5 } as const;
/** The 3D view's size on the page. */
const VIEW = 400;
const STEP_MS = 16;
const IDENTITY = new Matrix4();

let canvas: HTMLCanvasElement;
/** The 3D view's own container, the canvas's parent: the room, for a press. */
let host: HTMLDivElement;
/** The planner's canvas host, as PlannerScene lays it out: the 3D view's container, and the Skip beside it, not in it. */
let stage: HTMLDivElement;
let skipSlot: HTMLDivElement;
/** A control of the planner's chrome, outside the 3D view. */
let chromeButton: HTMLButtonElement;
let scene: Scene;
let camera: PerspectiveCamera;
let tableId = "";
let now = 0;
const disposables: { dispose(): void }[] = [];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame"] });
  now = 1_000;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  state.reducedMotion = false;
  state.frame = null;
  setPlannerFeaturesForTesting({ touchArbiter: true });
  resetAssemblyRecallForTests();
  useLayoutTimelinePreviewStore.getState().clear();
  useEditorStore.getState().reset();
  useSelectionStore.getState().clearSelection();
  useCatalogueStore.getState().clearSelection();
  useCockpitStore.setState({ walkMode: false, cameraInteractionActive: false });
  useTouchGestureStore.getState().end(Number.NEGATIVE_INFINITY);
  useHallViewStore.setState({ surfaces: { total: 0, loaded: 0, failed: 0 } });
  // The 3D view: its canvas in the planner's host, as PlannerScene lays it out.
  host = document.createElement("div");
  canvas = document.createElement("canvas");
  const captured = new Set<number>();
  canvas.setPointerCapture = (id) => { captured.add(id); };
  canvas.hasPointerCapture = (id) => captured.has(id);
  canvas.releasePointerCapture = (id) => { captured.delete(id); };
  host.append(canvas);
  stage = document.createElement("div");
  skipSlot = document.createElement("div");
  chromeButton = document.createElement("button");
  stage.append(host, skipSlot);
  document.body.append(stage, chromeButton);
  vi.spyOn(canvas, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, VIEW, VIEW));
  Object.defineProperty(window, "innerHeight", { configurable: true, value: 852 });
  camera = new PerspectiveCamera(50, 1, 0.1, 200);
  scene = new Scene();
  // The planning floor, and a round of eight whose furniture group holds the table's body where it stands.
  const floorGeometry = new PlaneGeometry(40, 40);
  const floorMaterial = new MeshBasicMaterial({ side: DoubleSide });
  const floor = new Mesh(floorGeometry, floorMaterial);
  floor.name = PLANNER_INTERACTION_FLOOR_NAME;
  floor.visible = false;
  floor.rotation.x = -Math.PI / 2;
  scene.add(floor);
  const round = getCatalogueItemBySlug("round-table-6ft");
  if (round === undefined) throw new Error("Missing canonical table");
  const group = createTableGroup(round.id, ROUND.x, ROUND.z, 0, 8);
  const primary = group.find((item) => item.catalogueItemId === round.id);
  if (primary === undefined) throw new Error("Missing primary table");
  tableId = primary.id;
  usePlacementStore.setState({ placedItems: group, snapEnabled: false, ghostPosition: null });
  const root = new Group();
  root.name = "placed-furniture";
  const furniture = new Group();
  furniture.name = `furniture-${primary.id}`;
  const boxGeometry = new BoxGeometry(1.8, 1, 1.8);
  const boxMaterial = new MeshBasicMaterial();
  const body = new Mesh(boxGeometry, boxMaterial);
  body.position.set(ROUND.x, 0.5, ROUND.z);
  furniture.add(body);
  root.add(furniture);
  scene.add(root);
  scene.updateMatrixWorld(true);
  disposables.push(floorGeometry, floorMaterial, boxGeometry, boxMaterial);
  const three: Record<string, unknown> = {
    scene, camera, raycaster: new Raycaster(), invalidate: () => undefined, gl: { domElement: canvas },
    controls: { target: new Vector3(), enabled: true }, size: { width: VIEW, height: VIEW },
  };
  three["get"] = () => three;
  state.three = three;
});

afterEach(() => {
  cleanup();
  stage.remove();
  chromeButton.remove();
  for (const item of disposables.splice(0)) item.dispose();
  setPlannerFeaturesForTesting(null);
  resetAssemblyRecallForTests();
  useEditorStore.getState().reset();
  usePlacementStore.setState({ placedItems: [] });
  useHallViewStore.setState({ surfaces: null });
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** `ms` of the page: its timers, and the planner's frames, each drawn as the renderer draws them. */
function advance(ms: number): void {
  for (let left = ms; left > 0; left -= STEP_MS) {
    const step = Math.min(STEP_MS, left);
    act(() => {
      now += step;
      vi.advanceTimersByTime(step);
      state.frame?.({}, step / 1000);
      scene.updateMatrixWorld(true);
    });
  }
}

/** A finger on the 3D view at (x, y), now. */
function finger(type: "pointerDown" | "pointerMove" | "pointerUp", x: number, y: number): void {
  act(() => {
    const event = createEvent[type](canvas, {
      pointerId: 1, pointerType: "touch", isPrimary: true, button: 0, buttons: type === "pointerUp" ? 0 : 1, clientX: x, clientY: y,
    });
    Object.defineProperty(event, "timeStamp", { value: now });
    fireEvent(canvas, event);
  });
}

/** The mouse with its left button down on `target` at (x, y), now; lifted for a `pointerUp`. */
function mouseOn(target: Element, type: "pointerDown" | "pointerMove" | "pointerUp", x: number, y: number): void {
  act(() => {
    const event = createEvent[type](target, {
      pointerId: 1, pointerType: "mouse", isPrimary: true, button: 0, buttons: type === "pointerUp" ? 0 : 1, clientX: x, clientY: y,
    });
    Object.defineProperty(event, "timeStamp", { value: now });
    fireEvent(target, event);
  });
}

/** The mouse with its left button down on the 3D view at (x, y), now. */
function mouse(type: "pointerDown" | "pointerMove" | "pointerUp", x: number, y: number): void {
  mouseOn(canvas, type, x, y);
}

/** The click a browser makes of a press and a lift on `target`, now. */
function clickOn(target: Element): void {
  act(() => {
    const event = createEvent.click(target);
    Object.defineProperty(event, "timeStamp", { value: now });
    fireEvent(target, event);
  });
}

/** The Skip, drawn beside the 3D view as the planner draws it (outside the view's own container), while the show plays. */
function theSkip(): HTMLElement {
  render(<AssemblyReplay />, { container: skipSlot });
  const skip = skipSlot.querySelector<HTMLElement>(".assembly-replay");
  if (skip === null) throw new Error("Missing Skip");
  return skip;
}

/** Where the round's table shows on the 3D view through the camera as it is now. */
function tableOnScreen(): { readonly x: number; readonly y: number } {
  const at = new Vector3(ROUND.x, 0.5, ROUND.z).project(camera);
  expect(Math.abs(at.x) < 1 && Math.abs(at.y) < 1 && at.z < 1, "the table is in view").toBe(true);
  return { x: ((at.x + 1) / 2) * VIEW, y: ((1 - at.y) / 2) * VIEW };
}

function tableAt(): { readonly x: number; readonly z: number } {
  const table = usePlacementStore.getState().placedItems.find((item) => item.id === tableId);
  if (table === undefined) throw new Error("Missing table");
  return { x: table.x, z: table.z };
}

/** The table has come down at its place and stands there, while the show goes on round it. */
function tableDownDuringTheShow(): boolean {
  const frame = currentFurniturePresentation();
  if (frame === null) return false;
  const shown = frame.pieces.get(tableId);
  if (shown === undefined) return frame.others === "placed";
  return shown.visible && shown.delta.elements.every((value, index) => Math.abs(value - (IDENTITY.elements[index] ?? Number.NaN)) < 1e-6);
}

/** A finger held still on the table past the lift's hold, moved a little, and lifted; `pressed` is read as it goes down. */
function holdOnTheTable(pressed: () => void): void {
  const at = tableOnScreen();
  finger("pointerDown", at.x, at.y);
  pressed();
  advance(LIFT_HOLD_MS + 3 * STEP_MS);
  finger("pointerMove", at.x - 6, at.y);
  finger("pointerUp", at.x - 6, at.y);
}

/** A finger held on the table after the show, carried 60 px along and lifted. */
function carryTheTable(): void {
  const at = tableOnScreen();
  finger("pointerDown", at.x, at.y);
  advance(LIFT_HOLD_MS + 3 * STEP_MS);
  finger("pointerMove", at.x - 60, at.y);
  finger("pointerUp", at.x - 60, at.y);
}

/** A pointer put down on the table and moved across the room in eight steps, one frame apart, then lifted. */
function swipeAcrossTheRoom(kind: "touch" | "mouse"): void {
  const put = (type: "pointerDown" | "pointerMove" | "pointerUp", x: number, y: number): void => {
    if (kind === "touch") finger(type, x, y);
    else mouse(type, x, y);
  };
  const at = tableOnScreen();
  put("pointerDown", at.x, at.y);
  advance(STEP_MS);
  for (let step = 1; step <= 8; step += 1) {
    put("pointerMove", at.x + 15 * step, at.y + 10 * step);
    advance(STEP_MS);
  }
  put("pointerUp", at.x + 120, at.y + 80);
}

/** The animation frame a selection box is updated on, and the one after it. */
function afterTheFrame(): void {
  advance(2 * STEP_MS);
}

/**
 * What the planner holds after a gesture the show kept for itself: nothing selected, no selection box, and so the
 * camera's keyboard pan (suspended by either) free.
 */
function expectThePlannerUntouched(): void {
  const selection = useSelectionStore.getState();
  expect([...selection.selectedIds]).toEqual([]);
  expect(selection.marqueeActive).toBe(false);
  expect(isCameraKeyboardPanSuspendedByPlannerState({
    catalogueDrawerOpen: false, catalogueSelectionActive: false, catalogueDragActive: false, cameraReferenceDraftOpen: false,
    guidelineActive: false, markupActive: false, measurementActive: false,
    selectedItemCount: selection.selectedIds.size, marqueeActive: selection.marqueeActive,
  })).toBe(false);
}

/** Which of the two the window lets hear a press first: each adds its listener as it mounts. */
const ORDERS: readonly { readonly first: string; readonly then: string; readonly selectionFirst: boolean }[] = [
  { first: "the planner's selection", then: "the show", selectionFirst: true },
  { first: "the show", then: "the planner's selection", selectionFirst: false },
];

describe.each(ORDERS)("a finger on a landed table during the Grand Hall's opening show, $first hearing it before $then", ({ selectionFirst }) => {
  function startTheShow(): void {
    const show = <GrandAssembly key="show" onCamera={() => undefined} />;
    const selection = <SelectionSystem key="selection" />;
    render(<>{selectionFirst ? [selection, show] : [show, selection]}</>);
    act(() => { requestAssemblyReplay(); });
    for (let waited = 0; waited < 6_000 && !tableDownDuringTheShow(); waited += STEP_MS) advance(STEP_MS);
    expect(tableDownDuringTheShow()).toBe(true);
    expect(useAssemblyRecallStore.getState().active).toBe(true);
  }

  function playToRest(): void {
    for (let waited = 0; waited < 12_000 && useAssemblyRecallStore.getState().active; waited += STEP_MS) advance(STEP_MS);
    expect(useAssemblyRecallStore.getState().active).toBe(false);
    expect(currentFurniturePresentation()).toBeNull();
  }

  it("hurries the show and moves nothing while the show plays on; after the show the same hold moves the table", () => {
    startTheShow();
    const placed = usePlacementStore.getState().placedItems;
    const before = tableAt();
    // The press is the Skip's first: the show plays on, at speed.
    holdOnTheTable(() => { expect(useAssemblyRecallStore.getState()).toMatchObject({ active: true, fast: true }); });
    expect(usePlacementStore.getState().placedItems).toBe(placed);
    expect(tableAt()).toEqual(before);
    // The frame a selection box would be updated on has run: still nothing selected, no box, the keys free.
    afterTheFrame();
    expectThePlannerUntouched();
    playToRest();
    afterTheFrame();
    expectThePlannerUntouched();
    carryTheTable();
    expect(tableAt().x).not.toBeCloseTo(before.x, 2);
  });

  it("ends the show and moves nothing with the press that ends it, on a device that asks for reduced motion", () => {
    state.reducedMotion = true;
    startTheShow();
    const placed = usePlacementStore.getState().placedItems;
    const before = tableAt();
    // On such a device the Skip's first press goes to the end: this press ends the show as it goes down.
    holdOnTheTable(() => { expect(useAssemblyRecallStore.getState().active).toBe(false); });
    expect(usePlacementStore.getState().placedItems).toBe(placed);
    expect(tableAt()).toEqual(before);
    // The show is over, and the finger that ended it moved and lifted: the planner has none of it.
    afterTheFrame();
    expectThePlannerUntouched();
    carryTheTable();
    expect(tableAt().x).not.toBeCloseTo(before.x, 2);
  });

  it("starts no selection box for a finger moved only 6 px on the room, as it moves, as it lifts, after the next frame and once the show has ended", () => {
    startTheShow();
    const at = tableOnScreen();
    finger("pointerDown", at.x + 30, at.y + 30);
    advance(STEP_MS);
    finger("pointerMove", at.x + 36, at.y + 30);
    expectThePlannerUntouched();
    finger("pointerUp", at.x + 36, at.y + 30);
    afterTheFrame();
    expectThePlannerUntouched();
    playToRest();
    afterTheFrame();
    expectThePlannerUntouched();
  });

  it("starts no selection box for a long swipe across the room, as it moves, as it lifts, after the next frame and once the show has ended", () => {
    startTheShow();
    const before = tableAt();
    swipeAcrossTheRoom("touch");
    afterTheFrame();
    expectThePlannerUntouched();
    playToRest();
    afterTheFrame();
    expectThePlannerUntouched();
    expect(tableAt()).toEqual(before);
  });

  it("starts no selection box for a mouse drag across the room, as it moves, as it lifts, after the next frame and once the show has ended", () => {
    startTheShow();
    const before = tableAt();
    swipeAcrossTheRoom("mouse");
    afterTheFrame();
    expectThePlannerUntouched();
    playToRest();
    afterTheFrame();
    expectThePlannerUntouched();
    expect(tableAt()).toEqual(before);
  });

  it("keeps a finger that goes on moving after the show has ended under it from starting a selection box", () => {
    startTheShow();
    const at = tableOnScreen();
    finger("pointerDown", at.x, at.y);
    // The press hurried the show, and the show comes to its end while the finger is still down.
    playToRest();
    for (let step = 1; step <= 6; step += 1) {
      finger("pointerMove", at.x + 18 * step, at.y + 12 * step);
      advance(STEP_MS);
    }
    expectThePlannerUntouched();
    finger("pointerUp", at.x + 108, at.y + 72);
    afterTheFrame();
    expectThePlannerUntouched();
    // The next press is the planner's own again: the same hold lifts and carries the table.
    const before = tableAt();
    carryTheTable();
    expect(tableAt().x).not.toBeCloseTo(before.x, 2);
  });

  it("hears a mouse's moves again once it moves with no button down: its release happened where the page did not see it", () => {
    startTheShow();
    const heard = vi.fn();
    canvas.addEventListener("pointermove", heard);
    const at = tableOnScreen();
    mouse("pointerDown", at.x, at.y);
    mouse("pointerMove", at.x + 10, at.y + 10);
    // Held by the show: the canvas does not hear it.
    expect(heard).not.toHaveBeenCalled();
    act(() => {
      const hover = createEvent.pointerMove(canvas, { pointerId: 1, pointerType: "mouse", isPrimary: true, button: -1, buttons: 0, clientX: at.x + 20, clientY: at.y + 20 });
      Object.defineProperty(hover, "timeStamp", { value: now });
      fireEvent(canvas, hover);
    });
    // No button is down: the press is over, and the planner hears the mouse as it always does.
    expect(heard).toHaveBeenCalledTimes(1);
    canvas.removeEventListener("pointermove", heard);
    afterTheFrame();
    expectThePlannerUntouched();
  });

  it("keeps each of two fingers on the room from the planner, the first one's moves too once the second is down", () => {
    startTheShow();
    const at = tableOnScreen();
    finger("pointerDown", at.x, at.y);
    // A second finger goes down: a pinch, for the show a press like the first.
    act(() => {
      const second = createEvent.pointerDown(canvas, { pointerId: 2, pointerType: "touch", isPrimary: false, button: 0, buttons: 1, clientX: at.x + 80, clientY: at.y });
      Object.defineProperty(second, "timeStamp", { value: now });
      fireEvent(canvas, second);
    });
    for (let step = 1; step <= 6; step += 1) {
      finger("pointerMove", at.x - 15 * step, at.y - 10 * step);
      advance(STEP_MS);
    }
    afterTheFrame();
    expectThePlannerUntouched();
    finger("pointerUp", at.x - 90, at.y - 60);
    playToRest();
    afterTheFrame();
    expectThePlannerUntouched();
  });

  it("keeps a mouse pressed on the Skip and dragged onto the room from the planner, as it moves, as it lifts, after the next frame and once the show has ended", () => {
    startTheShow();
    const skip = theSkip();
    const lifted = vi.fn();
    canvas.addEventListener("pointerup", lifted);
    const at = tableOnScreen();
    // The press is on the Skip, which is not in the 3D view's container: the planner never hears it, and a box
    // selection started by the moves that follow would be measured from wherever the last press it heard was.
    mouseOn(skip, "pointerDown", 40, VIEW - 20);
    advance(STEP_MS);
    for (let step = 1; step <= 8; step += 1) {
      mouse("pointerMove", at.x + 15 * step, at.y + 10 * step);
      advance(STEP_MS);
    }
    expectThePlannerUntouched();
    mouse("pointerUp", at.x + 120, at.y + 80);
    // Its lift on the room is not heard either: the planner would take it for a click on empty ground.
    expect(lifted).not.toHaveBeenCalled();
    canvas.removeEventListener("pointerup", lifted);
    afterTheFrame();
    expectThePlannerUntouched();
    // A press on the Skip, now, hurries the show to its end.
    clickOn(skip);
    playToRest();
    afterTheFrame();
    expectThePlannerUntouched();
  });

  it("keeps a mouse pressed on the planner's chrome beside the room from the planner when it goes on onto the room after the show has ended, and leaves its moves over the chrome alone", () => {
    startTheShow();
    const chromeHeard = vi.fn();
    chromeButton.addEventListener("pointermove", chromeHeard);
    const at = tableOnScreen();
    // A press anywhere is the Skip's too: it hurries the show. The press is not on the room, so the planner never hears it.
    mouseOn(chromeButton, "pointerDown", 10, 10);
    expect(useAssemblyRecallStore.getState()).toMatchObject({ active: true, fast: true });
    mouseOn(chromeButton, "pointerMove", 12, 12);
    // Moves over the chrome are the chrome's own, as always.
    expect(chromeHeard).toHaveBeenCalledTimes(1);
    chromeButton.removeEventListener("pointermove", chromeHeard);
    playToRest();
    for (let step = 1; step <= 6; step += 1) {
      mouse("pointerMove", at.x + 18 * step, at.y + 12 * step);
      advance(STEP_MS);
    }
    expectThePlannerUntouched();
    mouse("pointerUp", at.x + 108, at.y + 72);
    afterTheFrame();
    expectThePlannerUntouched();
    // The next press is the planner's own again: the same hold lifts and carries the table.
    const before = tableAt();
    carryTheTable();
    expect(tableAt().x).not.toBeCloseTo(before.x, 2);
  });

  it("hears a mouse pressed on the Skip again once it moves with no button down: its release happened where the page did not see it", () => {
    startTheShow();
    const skip = theSkip();
    const heard = vi.fn();
    canvas.addEventListener("pointermove", heard);
    const at = tableOnScreen();
    mouseOn(skip, "pointerDown", 40, VIEW - 20);
    mouse("pointerMove", at.x + 10, at.y + 10);
    // Held from the planner: the canvas does not hear it.
    expect(heard).not.toHaveBeenCalled();
    act(() => {
      const hover = createEvent.pointerMove(canvas, { pointerId: 1, pointerType: "mouse", isPrimary: true, button: -1, buttons: 0, clientX: at.x + 20, clientY: at.y + 20 });
      Object.defineProperty(hover, "timeStamp", { value: now });
      fireEvent(canvas, hover);
    });
    // No button is down: the press is over, and the planner hears the mouse as it always does.
    expect(heard).toHaveBeenCalledTimes(1);
    canvas.removeEventListener("pointermove", heard);
    afterTheFrame();
    expectThePlannerUntouched();
  });

  it("still answers the Skip's own press and lift, which hurry the show and then end it", () => {
    startTheShow();
    const skip = theSkip();
    expect(useAssemblyRecallStore.getState().fast).toBe(false);
    mouseOn(skip, "pointerDown", 40, VIEW - 20);
    mouseOn(skip, "pointerUp", 40, VIEW - 20);
    clickOn(skip);
    expect(useAssemblyRecallStore.getState()).toMatchObject({ active: true, fast: true });
    mouseOn(skip, "pointerDown", 40, VIEW - 20);
    mouseOn(skip, "pointerUp", 40, VIEW - 20);
    clickOn(skip);
    expect(useAssemblyRecallStore.getState().active).toBe(false);
    afterTheFrame();
    expectThePlannerUntouched();
  });
});
