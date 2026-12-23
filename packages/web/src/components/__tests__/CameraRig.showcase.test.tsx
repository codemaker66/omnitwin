import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PerspectiveCamera, Vector3 } from "three";
import { CANONICAL_LAYOUT_SNAPSHOT_V0_FIXTURE, TRADES_HALL_ROOMS } from "@omnitwin/types";
import { frozenLayoutRoomModel } from "../../lib/frozen-layout-room.js";
import type { OrbitControls as OrbitControlsImpl } from "three-stdlib";
import type { RootState } from "@react-three/fiber";
import { useBookmarkStore } from "../../stores/bookmark-store.js";
import { useCockpitStore } from "../../stores/cockpit-store.js";
import { useEditorStore } from "../../stores/editor-store.js";
import { buildPlannerShowcaseTour } from "../../lib/planner-showcase.js";
import { advanceCameraTour } from "../../lib/camera-tour.js";
import { GRAND_HALL_ARRIVAL } from "../../lib/planner-room-arrival.js";

const harness = vi.hoisted(() => ({
  camera: null as PerspectiveCamera | null,
  canvas: null as HTMLCanvasElement | null,
  controls: null as OrbitControlsImpl | null,
  frames: new Set<(state: RootState, delta: number) => void>(),
  invalidate: vi.fn(),
  size: { width: 1200, height: 750 },
}));

vi.mock("@react-three/fiber", async () => {
  const React = await import("react");
  return {
    useThree: () => ({ camera: harness.camera, gl: { domElement: harness.canvas },
      controls: harness.controls, invalidate: harness.invalidate, size: harness.size }),
    useFrame: (callback: (state: RootState, delta: number) => void) => {
      React.useEffect(() => { harness.frames.add(callback); return () => { harness.frames.delete(callback); }; }, [callback]);
    },
  };
});
vi.mock("@react-three/drei", async () => {
  const React = await import("react");
  const { OrbitControls } = await import("three-stdlib");
  interface ControlProps { readonly target?: [number, number, number]; readonly enabled?: boolean; readonly enableDamping: boolean;
    readonly minPolarAngle: number; readonly maxPolarAngle: number; readonly minDistance: number; readonly maxDistance: number }
  return { OrbitControls: React.forwardRef<OrbitControlsImpl, ControlProps>((props, ref) => {
    const controls = React.useMemo(() => {
      if (harness.camera === null || harness.canvas === null) throw new Error("Missing harness camera");
      return new OrbitControls(harness.camera, harness.canvas);
    }, []);
    React.useImperativeHandle(ref, () => controls, [controls]);
    React.useLayoutEffect(() => {
      if (props.target !== undefined) controls.target.fromArray(props.target);
      if (props.enabled !== undefined) controls.enabled = props.enabled;
      controls.enableDamping = props.enableDamping;
      controls.minPolarAngle = props.minPolarAngle;
      controls.maxPolarAngle = props.maxPolarAngle;
      controls.minDistance = props.minDistance;
      controls.maxDistance = props.maxDistance;
      harness.controls = controls;
    }, [controls, props]);
    React.useEffect(() => () => { controls.dispose(); harness.controls = null; }, [controls]);
    return null;
  }) };
});

const { CameraRig } = await import("../CameraRig.js");
const { FrozenLayoutPreviewCamera, fitFrozenLayoutPreviewCamera, readFrozenPreviewViewport } = await import("../editor/FrozenLayoutPreviewCamera.js");
const frozenRoom = frozenLayoutRoomModel(CANONICAL_LAYOUT_SNAPSHOT_V0_FIXTURE.venueRuntime);
const dimensions = { width: 21, length: 10.5, height: 7 };
const source = { configId: "demo", spaceId: "hall", layerMode: "splat" as const,
  captureSource: "staged" as const, loadedChunks: 12, totalChunks: 12, proceduralGeometryVisible: false };

function tick(delta = 1 / 60): void {
  act(() => {
    // Mirrors Drei's earlier priority: enabled controls update before the rig.
    if (harness.controls?.enabled === true) harness.controls.update();
    for (const callback of harness.frames) callback({} as RootState, delta);
  });
}

beforeEach(() => {
  useCockpitStore.getState().reset();
  useEditorStore.getState().reset();
  useEditorStore.setState({ configId: "demo", space: { id: "hall", venueId: "venue",
    name: "Grand Hall", slug: "grand-hall", widthM: "21.14", lengthM: "10.59", heightM: "7", floorPlanOutline: [...TRADES_HALL_ROOMS[0].floorPlanOutline] } });
  useBookmarkStore.setState({ tour: null, transition: null, pendingNavigationId: null, activeReferenceId: null });
  useCockpitStore.setState({ sceneSource: source, layerMode: "splat" });
  harness.camera = new PerspectiveCamera(55, 1.6, 0.1, 200);
  harness.canvas = document.createElement("canvas");
  document.body.appendChild(harness.canvas);
  harness.frames.clear();
  harness.size = { width: 1200, height: 750 };
});
afterEach(() => { cleanup(); harness.canvas?.remove(); harness.frames.clear(); });

function startCapturedTour() {
  const tour = buildPlannerShowcaseTour({ dimensions, configId: "demo", spaceId: "hall",
    roomSlug: "grand-hall", layerMode: "splat", sceneSource: source });
  if (tour === null) throw new Error("Missing captured tour");
  act(() => { useBookmarkStore.getState().startTour(tour); });
  return tour;
}

describe("CameraRig Showcase owner handoff", () => {
  it("starts a cold captured tour at zero instead of consuming the demand loop's 20-second idle delta", () => {
    render(<CameraRig dimensions={dimensions} />);
    const tour = startCapturedTour();
    tick(20);
    expect(useBookmarkStore.getState().tour?.elapsedSec).toBe(0);
    for (const axis of [0, 1, 2] as const) expect(harness.camera?.position.getComponent(axis)).toBeCloseTo(GRAND_HALL_ARRIVAL.position[axis], 10);
    for (let frame = 0; frame < 120; frame++) tick(1 / 60);
    expect(useBookmarkStore.getState().tour?.elapsedSec).toBeCloseTo(2, 10);
    expect(harness.camera?.position.z).toBeLessThan(GRAND_HALL_ARRIVAL.position[2] - 1);
    expect(harness.camera?.position.z).toBeGreaterThan(GRAND_HALL_ARRIVAL.position[2] - 2.5);
    expect(useBookmarkStore.getState().tour?.totalSec).toBe(tour.totalSec);
    for (let frame = 0; frame < 680; frame++) tick(1 / 60);
    expect(useBookmarkStore.getState().tour).toBeNull();
    expect(useCockpitStore.getState().walkMode).toBe(true);
  });

  it("does not flash the saved orbit pose when the existing planner yields Walk to a tour", () => {
    render(<CameraRig dimensions={dimensions} />);
    const camera = harness.camera;
    if (camera === null) throw new Error("Missing camera");
    act(() => { useCockpitStore.getState().setWalkMode(true); });
    camera.position.fromArray(GRAND_HALL_ARRIVAL.position);
    camera.rotation.set(GRAND_HALL_ARRIVAL.pitch, GRAND_HALL_ARRIVAL.yaw, 0, "YXZ");
    const interior = camera.clone();
    // PlannerScene's actual synchronous ownership handoff, before the next frame.
    const unsubscribe = useBookmarkStore.subscribe((state) => {
      if (state.tour !== null && useCockpitStore.getState().walkMode) useCockpitStore.getState().setWalkMode(false);
    });
    try {
      startCapturedTour();
      expect(camera.position.distanceTo(interior.position)).toBeLessThan(1e-10);
      expect(camera.quaternion.angleTo(interior.quaternion)).toBeLessThan(1e-7);
      expect(harness.controls?.enabled).toBe(false);
      tick(25);
      expect(useBookmarkStore.getState().tour?.elapsedSec).toBe(0);
      expect(camera.position.distanceTo(interior.position)).toBeLessThan(1e-10);
    } finally { unsubscribe(); }
  });

  it("owns a fresh first-frame clock after Escape and a restart before any idle frame", () => {
    render(<CameraRig dimensions={dimensions} />);
    startCapturedTour();
    tick();
    tick(1);
    act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { code: "Escape", bubbles: true })); });
    startCapturedTour();
    tick(30);
    expect(useBookmarkStore.getState().tour?.elapsedSec).toBe(0);
    tick(0.25);
    expect(useBookmarkStore.getState().tour?.elapsedSec).toBe(0.25);
  });

  it("resets the frame boundary for a replacement tour and explicit rewind without slowing ordinary playback", () => {
    render(<CameraRig dimensions={dimensions} />);
    startCapturedTour();
    tick(20);
    tick(1);
    expect(useBookmarkStore.getState().tour?.elapsedSec).toBe(1);
    const replacement = startCapturedTour();
    tick(25);
    expect(useBookmarkStore.getState().tour?.elapsedSec).toBe(0);
    tick(0.5);
    tick(0.5);
    expect(useBookmarkStore.getState().tour?.elapsedSec).toBe(1);
    act(() => { useBookmarkStore.getState().startTour(replacement); });
    tick(30);
    expect(useBookmarkStore.getState().tour?.elapsedSec).toBe(0);
    tick(0.75);
    expect(useBookmarkStore.getState().tour?.elapsedSec).toBe(0.75);
  });

  it("suspends live input and stale commands, fits frozen bounds, then restores the live lens and pose", () => {
    const view = render(<><CameraRig dimensions={dimensions} /><FrozenLayoutPreviewCamera active={false} room={null} /></>);
    const camera = harness.camera;
    const controls = harness.controls;
    if (camera === null || controls === null || harness.canvas === null) throw new Error("Missing camera");
    camera.position.set(0.4, 1.6, 7.5);
    camera.rotation.set(0.0784, 0.0286, 0, "YXZ");
    camera.fov = 61;
    camera.zoom = 1.2;
    camera.filmOffset = 0.4;
    camera.updateProjectionMatrix();
    controls.target.set(0.17, 2.23, -0.47);
    const original = camera.clone();
    const originalTarget = controls.target.clone();
    act(() => { useCockpitStore.getState().setWalkMode(true); });
    startCapturedTour();
    view.rerender(<><CameraRig dimensions={dimensions} suspended /><FrozenLayoutPreviewCamera active room={frozenRoom} /></>);
    expect(useBookmarkStore.getState().tour).toBeNull();
    const overview = camera.position.clone();
    expect(overview.y).toBeGreaterThan(frozenRoom.geometry.ceilingHeight);
    act(() => {
      harness.canvas?.dispatchEvent(new WheelEvent("wheel", { deltaY: 100 }));
      window.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyW" }));
      useBookmarkStore.setState({ pendingNavigationId: "stale", tour: buildPlannerShowcaseTour({
        dimensions, configId: "demo", spaceId: "hall", roomSlug: "grand-hall", layerMode: "splat", sceneSource: source,
      }) });
    });
    tick();
    expect(camera.position.equals(overview)).toBe(true);
    expect(useBookmarkStore.getState().tour).toBeNull();
    expect(useBookmarkStore.getState().pendingNavigationId).toBeNull();
    expect(controls.enabled).toBe(false);
    view.rerender(<><CameraRig dimensions={dimensions} /><FrozenLayoutPreviewCamera active={false} room={null} /></>);
    expect(camera.position.distanceTo(original.position)).toBeLessThan(1e-10);
    expect(camera.quaternion.angleTo(original.quaternion)).toBeLessThan(1e-7);
    expect(controls.target.equals(originalTarget)).toBe(true);
    expect(camera.fov).toBe(61);
    expect(camera.zoom).toBe(1.2);
    expect(camera.filmOffset).toBe(0.4);
    tick();
    expect(camera.position.distanceTo(original.position)).toBeLessThan(1e-10);
  });

  it("keeps a null gap blank, reframes on resize and restores without a live-room default-pose reset", () => {
    const view = render(<><CameraRig dimensions={dimensions} /><FrozenLayoutPreviewCamera active={false} room={null} /></>);
    const camera = harness.camera;
    if (camera === null) throw new Error("Missing camera");
    const original = camera.clone();
    view.rerender(<><CameraRig dimensions={dimensions} suspended /><FrozenLayoutPreviewCamera active room={null} /></>);
    expect(camera.position.distanceTo(original.position)).toBeLessThan(1e-10);
    harness.size = { width: 390, height: 844 };
    view.rerender(<><CameraRig dimensions={dimensions} suspended /><FrozenLayoutPreviewCamera active room={frozenRoom} /></>);
    for (const [x, z] of frozenRoom.geometry.wallPolygon) for (const y of [0, frozenRoom.geometry.ceilingHeight]) {
      const projected = new Vector3(x, y, z).project(camera);
      expect(Math.abs(projected.x)).toBeLessThan(1);
      expect(Math.abs(projected.y)).toBeLessThan(1);
      expect(projected.z).toBeGreaterThan(-1);
      expect(projected.z).toBeLessThan(1);
    }
    view.rerender(<><CameraRig dimensions={dimensions} /><FrozenLayoutPreviewCamera active={false} room={null} /></>);
    expect(camera.position.distanceTo(original.position)).toBeLessThan(1e-10);
    expect(camera.aspect).toBeCloseTo(390 / 844);
    expect(camera.fov).toBe(original.fov);
  });

  it("fits the actual polygon when declared dimensions understate its envelope", () => {
    const camera = new PerspectiveCamera(45, 390 / 844, 0.1, 200);
    const room = { ...frozenRoom, geometry: { ...frozenRoom.geometry,
      wallPolygon: [[-50, -2], [50, -2], [50, 2], [-50, 2]] as const } };
    fitFrozenLayoutPreviewCamera(camera, room);
    for (const [x, z] of room.geometry.wallPolygon) for (const y of [0, room.geometry.ceilingHeight]) {
      const projected = new Vector3(x, y, z).project(camera);
      expect(Math.abs(projected.x)).toBeLessThan(1);
      expect(Math.abs(projected.y)).toBeLessThan(1);
    }
  });

  it("places frozen bounds inside the measured visible canvas between docks and timeline", () => {
    const canvas = harness.canvas;
    if (canvas === null) throw new Error("Missing canvas");
    const shell = document.createElement("div");
    shell.className = "cockpit-shell";
    document.body.appendChild(shell);
    shell.appendChild(canvas);
    const width = 1327, height = 747;
    vi.spyOn(canvas, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, width, height));
    function dock(className: string, x: number, y: number, w: number, h: number): HTMLElement {
      const element = document.createElement("div");
      element.className = className;
      vi.spyOn(element, "getBoundingClientRect").mockReturnValue(new DOMRect(x, y, w, h));
      shell.appendChild(element);
      return element;
    }
    dock("reference-left-dock", 12, 14, 260, 400);
    const inspector = dock("reference-inspector-dock", 1065, 14, 248, 330);
    dock("cockpit-bottom", 12, 441, 1301, 292);
    dock("planner-tool-pill", 440, 21, 450, 48);
    const caption = dock("layout-timeline-preview-caption", 400, height - 16 - 48, 500, 48);
    try {
      const viewport = readFrozenPreviewViewport(canvas, width, height);
      expect(viewport).toMatchObject({ left: 280, top: 77, width: 777, height: 356 });
      const camera = new PerspectiveCamera(45, width / height, 0.1, 200);
      fitFrozenLayoutPreviewCamera(camera, frozenRoom, viewport);
      for (const [x, z] of frozenRoom.geometry.wallPolygon) for (const y of [0, frozenRoom.geometry.ceilingHeight]) {
        const point = new Vector3(x, y, z).project(camera);
        const screenX = (point.x + 1) * width / 2;
        const screenY = (1 - point.y) * height / 2;
        expect(screenX).toBeGreaterThan(viewport.left);
        expect(screenX).toBeLessThan(viewport.left + viewport.width);
        expect(screenY).toBeGreaterThan(viewport.top);
        expect(screenY).toBeLessThan(viewport.top + viewport.height);
      }
      inspector.style.display = "none";
      expect(readFrozenPreviewViewport(canvas, width, height).width).toBe(width - viewport.left);
      vi.spyOn(caption, "getBoundingClientRect").mockReturnValue(new DOMRect(400, 380, 500, 48));
      expect(readFrozenPreviewViewport(canvas, width, height)).toMatchObject({ top: 77, height: 295 });
    } finally { document.body.appendChild(canvas); shell.remove(); }
  });

  it.each([false, true])("reconciles live walkMode changed from %s during suspension", (initialWalk) => {
    const view = render(<><CameraRig dimensions={dimensions} /><FrozenLayoutPreviewCamera active={false} room={null} /></>);
    const camera = harness.camera;
    if (camera === null) throw new Error("Missing camera");
    const plannerPosition = camera.position.clone();
    if (initialWalk) {
      act(() => { useCockpitStore.getState().setWalkMode(true); });
      camera.position.set(0.4, 1.6, 7.5);
    }
    view.rerender(<><CameraRig dimensions={dimensions} suspended /><FrozenLayoutPreviewCamera active room={frozenRoom} /></>);
    act(() => { useCockpitStore.getState().setWalkMode(!initialWalk); });
    const previewPosition = camera.position.clone();
    tick();
    expect(camera.position.equals(previewPosition)).toBe(true);
    view.rerender(<><CameraRig dimensions={dimensions} /><FrozenLayoutPreviewCamera active={false} room={null} /></>);
    tick();
    expect(harness.controls?.enabled).toBe(initialWalk);
    expect(camera.position.distanceTo(plannerPosition)).toBeLessThan(1e-8);
  });

  it("restores on unmount but never restores another live configuration's old camera", () => {
    const camera = harness.camera;
    if (camera === null) throw new Error("Missing camera");
    camera.position.set(0.4, 1.6, 7.5);
    const initial = camera.position.clone();
    const first = render(<FrozenLayoutPreviewCamera active room={frozenRoom} />);
    first.unmount();
    expect(camera.position.equals(initial)).toBe(true);
    const second = render(<FrozenLayoutPreviewCamera active room={frozenRoom} />);
    act(() => { useEditorStore.setState({ configId: "another-document" }); });
    camera.position.set(10, 20, 30);
    second.rerender(<FrozenLayoutPreviewCamera active={false} room={null} />);
    expect(camera.position.toArray()).toEqual([10, 20, 30]);
  });

  it("finishes at the interior arrival and keeps controls disabled through the next frame", () => {
    render(<CameraRig dimensions={dimensions} />);
    const tour = startCapturedTour();
    tick();
    for (const axis of [0, 1, 2] as const) expect(harness.camera?.position.getComponent(axis)).toBeCloseTo(GRAND_HALL_ARRIVAL.position[axis], 10);
    act(() => { useBookmarkStore.setState({ tour: advanceCameraTour(tour, tour.totalSec) }); });
    tick();
    expect(useBookmarkStore.getState().tour).toBeNull();
    expect(useCockpitStore.getState().walkMode).toBe(true);
    expect(harness.controls?.enabled).toBe(false);
    tick();
    for (const axis of [0, 1, 2] as const) expect(harness.camera?.position.getComponent(axis)).toBeCloseTo(GRAND_HALL_ARRIVAL.position[axis], 10);
    expect(harness.controls?.enabled).toBe(false);
  });

  it("Escape clears playback and yields to Interior; capture failure does not restore an unavailable owner", () => {
    render(<CameraRig dimensions={dimensions} />);
    startCapturedTour();
    tick();
    act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { code: "Escape", bubbles: true })); });
    expect(useBookmarkStore.getState().tour).toBeNull();
    expect(useCockpitStore.getState().walkMode).toBe(true);
    tick();
    expect(harness.controls?.enabled).toBe(false);
    act(() => { useCockpitStore.getState().setWalkMode(false); });
    startCapturedTour();
    act(() => { useCockpitStore.setState({ sceneSource: { ...source, captureSource: "none" } }); });
    tick();
    expect(useBookmarkStore.getState().tour).toBeNull();
    expect(useCockpitStore.getState().walkMode).toBe(false);
  });
});


describe("CameraRig capture failure recovery", () => {
  function portrait(): void {
    harness.size = { width: 390, height: 844 };
    if (harness.camera === null) throw new Error("Missing camera");
    harness.camera.aspect = 390 / 844;
    harness.camera.updateProjectionMatrix();
  }
  function assertRoomFramed(): void {
    const camera = harness.camera;
    if (camera === null) throw new Error("Missing camera");
    camera.updateMatrixWorld(true);
    for (const x of [-dimensions.width / 2, dimensions.width / 2]) {
      for (const y of [0, dimensions.height]) for (const z of [-dimensions.length / 2, dimensions.length / 2]) {
        const point = new Vector3(x, y, z).project(camera);
        expect(Math.abs(point.x)).toBeLessThan(0.81);
        expect(Math.abs(point.y)).toBeLessThan(0.81);
      }
    }
  }
  it.each(["desktop", "initial portrait", "resize while held"])("owns the capture-failure Interior handoff in %s without a parent store mutation", (viewport) => {
    if (viewport === "initial portrait") portrait();
    const view = render(<CameraRig dimensions={dimensions} />);
    act(() => { useCockpitStore.getState().setWalkMode(true); });
    harness.camera?.position.fromArray(GRAND_HALL_ARRIVAL.position);
    act(() => { useCockpitStore.setState({ activeMode: "flow" }); });
    if (viewport === "resize while held") {
      portrait();
      view.rerender(<CameraRig dimensions={dimensions} />);
    }
    view.rerender(<CameraRig dimensions={dimensions} captureUnavailableKey="hall:failed" />);
    expect(useCockpitStore.getState().walkMode).toBe(false);
    tick();
    assertRoomFramed();
    expect(harness.controls?.enabled).toBe(true);
  });
  it("frames portrait after owning the Walk restore and keeps real controls from clamping it back", () => {
    portrait();
    const view = render(<CameraRig dimensions={dimensions} />);
    act(() => { useCockpitStore.getState().setWalkMode(true); });
    harness.camera?.position.fromArray(GRAND_HALL_ARRIVAL.position);
    view.rerender(<CameraRig dimensions={dimensions} captureUnavailableKey="hall:failed" />);
    expect(useCockpitStore.getState().walkMode).toBe(false);
    tick();
    assertRoomFramed();
    expect(harness.camera?.position.y).toBeGreaterThan(dimensions.height);
    expect(harness.controls?.enabled).toBe(true);
  });
  it("recovers Flow selected during Walk after capture failure releases Interior", () => {
    portrait();
    const view = render(<CameraRig dimensions={dimensions} />);
    act(() => { useCockpitStore.getState().setWalkMode(true); });
    harness.camera?.position.fromArray(GRAND_HALL_ARRIVAL.position);
    // Flow can be a lens over Interior without creating an orbit camera goal.
    act(() => { useCockpitStore.setState({ activeMode: "flow" }); });
    view.rerender(<CameraRig dimensions={dimensions} captureUnavailableKey="hall:failed" />);
    expect(useCockpitStore.getState().walkMode).toBe(false);
    tick();
    assertRoomFramed();
    expect(harness.controls?.enabled).toBe(true);
  });
  it.each([false, true])("respects a new Flow choice after failure was requested (initial Flow: %s)", (initialFlow) => {
    portrait();
    const view = render(<CameraRig dimensions={dimensions} />);
    if (harness.camera === null || harness.controls === null) throw new Error("Missing controls");
    harness.camera.position.set(0, 6, 15);
    harness.controls.target.set(0, 2, 0);
    harness.controls.update();
    const saved = harness.camera.position.clone();
    act(() => { useCockpitStore.getState().setWalkMode(true); });
    harness.camera.position.fromArray(GRAND_HALL_ARRIVAL.position);
    if (initialFlow) act(() => { useCockpitStore.setState({ activeMode: "flow" }); });
    view.rerender(<CameraRig dimensions={dimensions} suspended captureUnavailableKey="hall:failed" />);
    if (initialFlow) act(() => { useCockpitStore.setState({ activeMode: "design" }); });
    act(() => { useCockpitStore.setState({ activeMode: "flow" }); });
    view.rerender(<CameraRig dimensions={dimensions} captureUnavailableKey="hall:failed" />);
    expect(harness.camera.position.distanceTo(saved)).toBeLessThan(1e-8);
  });
  it("recovers in orbit once, then preserves the user's camera and target across rerenders", () => {
    portrait();
    const view = render(<CameraRig dimensions={dimensions} captureUnavailableKey="hall:failed" />);
    tick();
    assertRoomFramed();
    const camera = harness.camera, controls = harness.controls;
    if (camera === null || controls === null) throw new Error("Missing controls");
    camera.position.x += 1;
    controls.target.x += 1;
    controls.update();
    const position = camera.position.clone(), target = controls.target.clone();
    view.rerender(<CameraRig dimensions={{ ...dimensions }} captureUnavailableKey="hall:failed" />);
    tick();
    expect(camera.position.distanceTo(position)).toBeLessThan(1e-8);
    expect(controls.target.distanceTo(target)).toBeLessThan(1e-8);
  });
  it("preserves ordinary Walk restoration without a capture failure", () => {
    render(<CameraRig dimensions={dimensions} />);
    const camera = harness.camera, controls = harness.controls;
    if (camera === null || controls === null) throw new Error("Missing controls");
    const position = camera.position.clone(), target = controls.target.clone();
    act(() => { useCockpitStore.getState().setWalkMode(true); });
    camera.position.fromArray(GRAND_HALL_ARRIVAL.position);
    act(() => { useCockpitStore.getState().setWalkMode(false); });
    expect(camera.position.distanceTo(position)).toBeLessThan(1e-8);
    expect(controls.target.distanceTo(target)).toBeLessThan(1e-8);
  });
  it("leaves an explicit Model choice alone", () => {
    portrait();
    useCockpitStore.setState({ layerMode: "mesh" });
    const view = render(<CameraRig dimensions={dimensions} />);
    const position = harness.camera?.position.clone();
    view.rerender(<CameraRig dimensions={dimensions} captureUnavailableKey="hall:failed" />);
    expect(harness.camera?.position.equals(position ?? new Vector3())).toBe(true);
    act(() => { useCockpitStore.setState({ layerMode: "splat" }); });
    view.rerender(<CameraRig dimensions={dimensions} captureUnavailableKey="hall:failed" />);
    expect(harness.camera?.position.equals(position ?? new Vector3())).toBe(true);
  });
  it.each(["tour", "pending", "reference", "transition", "flow"])("does not steal or queue recovery behind %s ownership", (owner) => {
    const view = render(<CameraRig dimensions={dimensions} />);
    if (owner === "flow") useCockpitStore.setState({ activeMode: "flow" });
    else if (owner === "tour") startCapturedTour();
    else if (owner === "pending") useBookmarkStore.setState({ pendingNavigationId: "saved-view" });
    else if (owner === "reference") useBookmarkStore.setState({ activeReferenceId: "saved-view" });
    else {
      const position = harness.camera?.position.toArray() ?? [0, 1, 4];
      useBookmarkStore.setState({ transition: { fromPosition: position, toPosition: [0, 3, 5],
        fromTarget: [0, 0, 0], toTarget: [0, 0, 0], elapsed: 0, duration: 1 } });
    }
    const position = harness.camera?.position.clone();
    view.rerender(<CameraRig dimensions={dimensions} captureUnavailableKey="hall:failed" />);
    expect(harness.camera?.position.equals(position ?? new Vector3())).toBe(true);
    useBookmarkStore.setState({ tour: null, pendingNavigationId: null, activeReferenceId: null, transition: null });
    useCockpitStore.setState({ activeMode: "design" });
    view.rerender(<CameraRig dimensions={dimensions} captureUnavailableKey="hall:failed" />);
    expect(harness.camera?.position.equals(position ?? new Vector3())).toBe(true);
  });
  it("defers recovery through a frozen preview and applies after its restored Walk handoff", () => {
    portrait();
    const view = render(<><CameraRig dimensions={dimensions} /><FrozenLayoutPreviewCamera active={false} room={null} /></>);
    act(() => { useCockpitStore.getState().setWalkMode(true); });
    view.rerender(<><CameraRig dimensions={dimensions} suspended /><FrozenLayoutPreviewCamera active room={frozenRoom} /></>);
    const frozen = harness.camera?.position.clone();
    view.rerender(<><CameraRig dimensions={dimensions} suspended captureUnavailableKey="hall:failed" /><FrozenLayoutPreviewCamera active room={frozenRoom} /></>);
    act(() => { useCockpitStore.getState().setWalkMode(false); });
    expect(harness.camera?.position.equals(frozen ?? new Vector3())).toBe(true);
    view.rerender(<><CameraRig dimensions={dimensions} captureUnavailableKey="hall:failed" /><FrozenLayoutPreviewCamera active={false} room={null} /></>);
    tick();
    assertRoomFramed();
  });
});

describe("CameraRig view glides", () => {
  const destination = { id: "hall-view-plan", name: "Plan", kind: "default" as const,
    position: [0, 21.5, 2.3] as const, target: [0, 0, 0] as const };

  function startGlide(): readonly [number, number, number] {
    const camera = harness.camera;
    const controls = harness.controls;
    if (camera === null || controls === null) throw new Error("Missing harness");
    const from = [camera.position.x, camera.position.y, camera.position.z] as const;
    act(() => {
      useBookmarkStore.getState().startTransition(destination, from, [controls.target.x, controls.target.y, controls.target.z]);
    });
    return from;
  }

  it("does not spend the demand loop's idle gap on a glide started outside a frame", () => {
    useCockpitStore.setState({ layerMode: "mesh" });
    render(<CameraRig dimensions={dimensions} />);
    tick();
    const from = startGlide();
    tick(20);
    expect(useBookmarkStore.getState().transition?.elapsed).toBe(0);
    for (const axis of [0, 1, 2] as const) expect(harness.camera?.position.getComponent(axis)).toBeCloseTo(from[axis], 6);
    for (let frame = 0; frame < 20; frame++) tick(1 / 60);
    expect(useBookmarkStore.getState().transition).not.toBeNull();
    const midway = harness.camera?.position.clone() ?? new Vector3();
    expect(midway.distanceTo(new Vector3(...from))).toBeGreaterThan(0.01);
    for (let frame = 0; frame < 240; frame++) tick(1 / 60);
    expect(useBookmarkStore.getState().transition).toBeNull();
    expect(harness.camera?.position.distanceTo(new Vector3(...destination.position))).toBeLessThan(0.05);
  });

  it("reports which opening framing it applied", () => {
    useCockpitStore.setState({ layerMode: "mesh" });
    const pose = { position: [10.2, 12.6, 13.2] as const, target: [0, 0.6, 0] as const };
    const landscape = vi.fn();
    const { unmount } = render(<CameraRig dimensions={dimensions} defaultPose={pose} onOpeningPose={landscape} />);
    expect(landscape).toHaveBeenLastCalledWith(true);
    for (const axis of [0, 1, 2] as const) expect(harness.camera?.position.getComponent(axis)).toBeCloseTo(pose.position[axis], 6);
    unmount();
    harness.size = { width: 600, height: 900 };
    const portrait = vi.fn();
    render(<CameraRig dimensions={dimensions} defaultPose={pose} onOpeningPose={portrait} />);
    expect(portrait).toHaveBeenLastCalledWith(false);
  });

  it("enters the saved viewpoint once its glide lands", () => {
    useCockpitStore.setState({ layerMode: "mesh" });
    const eye = { id: "saved-eye", name: "By the fireplace", kind: "reference" as const,
      position: [2, 1.6, 3] as const, target: [0, 1.5, 0] as const };
    useBookmarkStore.setState({ bookmarks: [eye] });
    render(<CameraRig dimensions={dimensions} />);
    tick();
    act(() => { useBookmarkStore.getState().requestNavigation(eye.id); });
    for (let frame = 0; frame < 300; frame++) tick(1 / 60);
    expect(useBookmarkStore.getState().transition).toBeNull();
    expect(useBookmarkStore.getState().activeReferenceId).toBe(eye.id);
    // The viewpoint owns the camera, as after an instant (reduced-motion) arrival.
    expect(harness.controls?.enabled).toBe(false);
    expect(harness.camera?.position.x).toBeCloseTo(eye.position[0], 2);
    expect(harness.camera?.position.z).toBeCloseTo(eye.position[2], 2);
  });

  it("lands on the destination when one long frame carries the glide past its end", () => {
    useCockpitStore.setState({ layerMode: "mesh" });
    render(<CameraRig dimensions={dimensions} />);
    tick();
    startGlide();
    tick(1 / 60);
    tick(1 / 60);
    tick(3);
    expect(useBookmarkStore.getState().transition).toBeNull();
    for (const axis of [0, 1, 2] as const) {
      expect(harness.camera?.position.getComponent(axis)).toBeCloseTo(destination.position[axis], 6);
      expect(harness.controls?.target.getComponent(axis)).toBeCloseTo(destination.target[axis], 6);
    }
  });
});
