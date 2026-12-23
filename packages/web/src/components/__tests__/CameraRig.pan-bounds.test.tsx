import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PerspectiveCamera, Vector3 } from "three";
import type { OrbitControls as OrbitControlsImpl } from "three-stdlib";
import type { RootState } from "@react-three/fiber";
import type { ReactElement } from "react";
import { sampleTransition, type CameraBookmark } from "../../lib/camera-animation.js";
import { DAMPING_SETTLE_FRAMES, computeDistanceLimits, type FloorFootprint } from "../../lib/camera-rig.js";
import { advanceCameraTour, buildShowcaseTour } from "../../lib/camera-tour.js";
import { captureFallbackCameraGoal } from "../../lib/capture-fallback-camera.js";
import { arrowHeldOnTheView, arrowKeyHeld } from "../../lib/planner-keys.js";
import { useBookmarkStore } from "../../stores/bookmark-store.js";
import { useCockpitStore } from "../../stores/cockpit-store.js";
import { useSelectionStore } from "../../stores/selection-store.js";
import { useTouchGestureStore } from "../../stores/touch-gesture-store.js";

// ---------------------------------------------------------------------------
// T-724: every pan holds the orbit target inside the room's bounds and moves
// the camera by the same correction, so the view keeps its offset and angle;
// what code places is never held. The real three-stdlib controls receive real
// pointer events, and frames run as drei and R3F run them: the controls' own
// update at priority -1, then the rig's frames. T-806: a glide or a room's
// opening that takes the camera from a coast starts clean, and a capture that
// fails while someone has the camera leaves it where they put it.
// ---------------------------------------------------------------------------

interface FrameSubscriber {
  readonly priority: number;
  readonly callback: (state: RootState, delta: number) => void;
}

const harness = vi.hoisted(() => ({
  camera: null as PerspectiveCamera | null,
  canvas: null as HTMLCanvasElement | null,
  size: { width: 1600, height: 1000 },
  controls: null as OrbitControlsImpl | null,
  /** Every frame callback, kept in R3F's order: ascending priority, then subscription. */
  frames: [] as FrameSubscriber[],
  subscribe(subscriber: FrameSubscriber): () => void {
    this.frames.push(subscriber);
    this.frames.sort((a, b) => a.priority - b.priority);
    return () => {
      const index = this.frames.indexOf(subscriber);
      if (index >= 0) this.frames.splice(index, 1);
    };
  },
  invalidate: vi.fn(),
}));
vi.mock("@react-three/fiber", async () => {
  const React = await import("react");
  return {
    useThree: <T,>(selector?: (state: { camera: PerspectiveCamera | null; gl: { domElement: HTMLCanvasElement | null }; controls: OrbitControlsImpl | null; invalidate: () => void; size: { width: number; height: number } }) => T) => {
      const state = { camera: harness.camera, gl: { domElement: harness.canvas },
        controls: harness.controls, invalidate: harness.invalidate, size: harness.size };
      return selector === undefined ? state : selector(state);
    },
    useFrame: (callback: (state: RootState, delta: number) => void, priority = 0) => {
      React.useEffect(() => harness.subscribe({ priority, callback }), [callback, priority]);
    },
  };
});
// The real three-stdlib controls, wired as drei 9.122 wires them: updated each
// frame they are enabled, "change" invalidating and calling onChange, "start"
// and "end" calling onStart and onEnd, and each prop applied when its value
// changes (R3F never re-applies an unchanged primitive prop on a re-render).
vi.mock("@react-three/drei", async () => {
  const React = await import("react");
  const { OrbitControls } = await import("three-stdlib");
  interface ControlProps {
    readonly target?: [number, number, number]; readonly enabled?: boolean;
    readonly enableDamping: boolean; readonly dampingFactor: number;
    readonly enableZoom?: boolean; readonly enablePan?: boolean; readonly enableRotate?: boolean;
    readonly minPolarAngle?: number; readonly maxPolarAngle?: number;
    readonly mouseButtons?: OrbitControlsImpl["mouseButtons"];
    readonly minDistance: number; readonly maxDistance: number;
    readonly onChange?: () => void; readonly onStart?: () => void; readonly onEnd?: () => void;
  }
  return { OrbitControls: React.forwardRef<OrbitControlsImpl, ControlProps>((props, ref) => {
    const controls = React.useMemo(() => {
      if (harness.camera === null || harness.canvas === null) throw new Error("Missing camera fixture");
      return new OrbitControls(harness.camera, harness.canvas);
    }, []);
    React.useImperativeHandle(ref, () => controls, [controls]);
    const appliedTarget = React.useRef<string | null>(null);
    React.useLayoutEffect(() => {
      const key = props.target === undefined ? null : props.target.join(",");
      if (props.target !== undefined && key !== appliedTarget.current) controls.target.fromArray(props.target);
      appliedTarget.current = key;
    }, [controls, props.target]);
    React.useLayoutEffect(() => {
      if (props.enabled !== undefined) controls.enabled = props.enabled;
    }, [controls, props.enabled]);
    React.useLayoutEffect(() => {
      controls.enableDamping = props.enableDamping;
      controls.dampingFactor = props.dampingFactor;
    }, [controls, props.enableDamping, props.dampingFactor]);
    React.useLayoutEffect(() => {
      controls.minDistance = props.minDistance;
      controls.maxDistance = props.maxDistance;
    }, [controls, props.minDistance, props.maxDistance]);
    React.useLayoutEffect(() => {
      if (props.minPolarAngle !== undefined) controls.minPolarAngle = props.minPolarAngle;
      if (props.maxPolarAngle !== undefined) controls.maxPolarAngle = props.maxPolarAngle;
    }, [controls, props.minPolarAngle, props.maxPolarAngle]);
    React.useLayoutEffect(() => {
      if (props.enableZoom !== undefined) controls.enableZoom = props.enableZoom;
    }, [controls, props.enableZoom]);
    React.useLayoutEffect(() => {
      if (props.enablePan !== undefined) controls.enablePan = props.enablePan;
    }, [controls, props.enablePan]);
    React.useLayoutEffect(() => {
      if (props.enableRotate !== undefined) controls.enableRotate = props.enableRotate;
    }, [controls, props.enableRotate]);
    React.useLayoutEffect(() => {
      if (props.mouseButtons !== undefined) controls.mouseButtons = props.mouseButtons;
    }, [controls, props.mouseButtons]);
    React.useLayoutEffect(() => { harness.controls = controls; }, [controls]);
    // drei's own frame: the controls update each frame they are enabled, at priority -1.
    React.useEffect(() => harness.subscribe({
      priority: -1,
      callback: () => { if (controls.enabled) controls.update(); },
    }), [controls]);
    React.useEffect(() => {
      const onChange = (): void => { harness.invalidate(); props.onChange?.(); };
      const onStart = (): void => { props.onStart?.(); };
      const onEnd = (): void => { props.onEnd?.(); };
      controls.addEventListener("change", onChange);
      controls.addEventListener("start", onStart);
      controls.addEventListener("end", onEnd);
      return () => {
        controls.removeEventListener("change", onChange);
        controls.removeEventListener("start", onStart);
        controls.removeEventListener("end", onEnd);
      };
    }, [controls, props.onChange, props.onStart, props.onEnd]);
    React.useEffect(() => () => { controls.dispose(); harness.controls = null; }, [controls]);
    return null;
  }) };
});

const { CameraRig } = await import("../CameraRig.js");
const dimensions = { width: 21, length: 10.5, height: 7 };
/**
 * The room's bounds (computePanBounds): the floor plan with a fifth of each
 * side as margin, and as far below the floor and above the ceiling as that
 * reaches across the room (14.7 m from its centre).
 */
const BOUNDS = { minX: -14.7, maxX: 14.7, minY: -14.7, maxY: 21.7, minZ: -7.35, maxZ: 7.35 };
/** A held target stands on its bound, to the float error of the bound's own sum. */
const AT_BOUND = 1e-9;
/** OrbitControls reports ("change") only a move of the camera over a millimetre. */
const UNREPORTED = 1e-3;

/** One frame of the render loop, as R3F runs it: every callback in ascending priority (drei's controls at -1). */
function frame(): void {
  act(() => {
    for (const { callback } of [...harness.frames]) callback({} as RootState, 1 / 60);
  });
}

/** Runs frames for as long as the last one asked for another (at most `limit`); returns how many ran. */
function framesUntilRest(limit: number): number {
  let run = 0;
  while (run < limit) {
    harness.invalidate.mockClear();
    frame();
    run += 1;
    if (harness.invalidate.mock.calls.length === 0) break;
  }
  return run;
}

function controls(): OrbitControlsImpl {
  if (harness.controls === null) throw new Error("Missing controls");
  return harness.controls;
}

function camera(): PerspectiveCamera {
  if (harness.camera === null) throw new Error("Missing camera");
  return harness.camera;
}

function canvas(): HTMLCanvasElement {
  if (harness.canvas === null) throw new Error("Missing canvas");
  return harness.canvas;
}

/** The camera's offset from its orbit target: what a pan must keep. */
function offset(): Vector3 {
  return camera().position.clone().sub(controls().target);
}

/** How far the orbit target stands past the bounds, in metres (0 inside them). */
function outside(): number {
  const { x, y, z } = controls().target;
  return Math.max(0, x - BOUNDS.maxX, BOUNDS.minX - x, y - BOUNDS.maxY, BOUNDS.minY - y, z - BOUNDS.maxZ, BOUNDS.minZ - z);
}

function expectInBounds(where: string): void {
  expect(outside(), `${where}: metres past a bound`).toBeLessThanOrEqual(AT_BOUND);
}

type Axis = "x" | "y" | "z";

/**
 * A push past the bounds ended on them: the target stands inside, on a face
 * of the box across one of `axes` (a later leg names the axes it pushes on, so
 * an earlier leg's face cannot answer for it).
 */
function expectOnABound(where: string, axes: readonly Axis[] = ["x", "y", "z"]): void {
  expectInBounds(where);
  const target = controls().target;
  const faces: Record<Axis, readonly [number, number]> = {
    x: [BOUNDS.minX, BOUNDS.maxX], y: [BOUNDS.minY, BOUNDS.maxY], z: [BOUNDS.minZ, BOUNDS.maxZ],
  };
  const nearest = Math.min(...axes.flatMap((axis) => faces[axis].map((face) => Math.abs(target[axis] - face))));
  expect(nearest, `${where}: the pan carried the target to a bound across ${axes.join(" or ")}`).toBeLessThanOrEqual(AT_BOUND);
}

interface PointerInit {
  readonly pointerId: number;
  readonly pointerType: "mouse" | "touch";
  readonly button: number;
  readonly buttons: number;
  readonly shiftKey?: boolean;
}

/** A pointer event at (x, y). happy-dom leaves pageX and pageY at 0; OrbitControls' touch pan reads them. */
function pointer(type: string, init: PointerInit, x: number, y: number): PointerEvent {
  const event = new PointerEvent(type, {
    pointerId: init.pointerId, pointerType: init.pointerType, button: init.button, buttons: init.buttons,
    shiftKey: init.shiftKey ?? false, clientX: x, clientY: y, bubbles: true, cancelable: true,
  });
  Object.defineProperty(event, "pageX", { configurable: true, value: x });
  Object.defineProperty(event, "pageY", { configurable: true, value: y });
  return event;
}

/** The mouse's pan: the middle button held. */
const MIDDLE: PointerInit = { pointerId: 1, pointerType: "mouse", button: 1, buttons: 4 };
/** OrbitControls' other mouse pan: shift held with the button that turns the view. */
const SHIFT_RIGHT: PointerInit = { pointerId: 1, pointerType: "mouse", button: 2, buttons: 2, shiftKey: true };
/** The right button alone turns the view. */
const RIGHT: PointerInit = { pointerId: 1, pointerType: "mouse", button: 2, buttons: 2 };

/**
 * A mouse drag from (x, y) by (dx, dy) in `steps` moves, a frame drawn after
 * each move as a browser draws them; calls `during` after every frame.
 */
function mouseDrag(init: PointerInit, dx: number, dy: number, steps = 30, during?: () => void): void {
  const [x0, y0] = [800, 500];
  act(() => { canvas().dispatchEvent(pointer("pointerdown", init, x0, y0)); });
  for (let step = 1; step <= steps; step++) {
    const at: [number, number] = [x0 + (dx * step) / steps, y0 + (dy * step) / steps];
    act(() => { document.dispatchEvent(pointer("pointermove", init, at[0], at[1])); });
    frame();
    during?.();
  }
  act(() => { document.dispatchEvent(pointer("pointerup", { ...init, buttons: 0 }, x0 + dx, y0 + dy)); });
}

/** Two fingers 200 px apart moved together by (dx, dy) in `steps`: OrbitControls' two-finger pan. */
function twoFingerPan(dx: number, dy: number, steps = 30): void {
  const one: PointerInit = { pointerId: 11, pointerType: "touch", button: 0, buttons: 1 };
  const two: PointerInit = { pointerId: 12, pointerType: "touch", button: 0, buttons: 1 };
  const [x0, y0] = [700, 500];
  act(() => {
    canvas().dispatchEvent(pointer("pointerdown", one, x0, y0));
    canvas().dispatchEvent(pointer("pointerdown", two, x0 + 200, y0));
  });
  for (let step = 1; step <= steps; step++) {
    const [mx, my] = [(dx * step) / steps, (dy * step) / steps];
    act(() => {
      document.dispatchEvent(pointer("pointermove", one, x0 + mx, y0 + my));
      document.dispatchEvent(pointer("pointermove", two, x0 + 200 + mx, y0 + my));
    });
    frame();
  }
  act(() => {
    document.dispatchEvent(pointer("pointerup", { ...one, buttons: 0 }, x0 + dx, y0 + dy));
    document.dispatchEvent(pointer("pointerup", { ...two, buttons: 0 }, x0 + 200 + dx, y0 + dy));
  });
}

/** Holds an arrow key down for `frames` frames, calling `during` after each. */
function pressArrow(key: "ArrowRight" | "ArrowLeft", frames: number, during?: () => void): void {
  act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { code: key, key, bubbles: true })); });
  for (let index = 0; index < frames; index++) {
    frame();
    during?.();
  }
  act(() => { window.dispatchEvent(new KeyboardEvent("keyup", { code: key, key, bubbles: true })); });
}

/** Glides to `bookmark` as the planner's saved views do (the controls off), lands, and lets the frames rest. */
function glideTo(bookmark: CameraBookmark): void {
  const { x, y, z } = controls().target;
  const at = camera().position;
  act(() => { useBookmarkStore.getState().startTransition(bookmark, [at.x, at.y, at.z], [x, y, z]); });
  for (let index = 0; index < 600 && useBookmarkStore.getState().transition !== null; index++) frame();
  expect(useBookmarkStore.getState().transition, "the glide landed").toBeNull();
  framesUntilRest(400);
}

function mount(smooth = true, footprint: FloorFootprint | null = null, room = dimensions): (ui: ReactElement) => void {
  const { rerender } = render(<CameraRig dimensions={room} footprint={footprint} smoothControls={smooth} />);
  framesUntilRest(400);
  // The controls read their angles on update(); bring them up to the opening pose.
  act(() => { controls().update(); });
  framesUntilRest(400);
  return rerender;
}

beforeEach(() => {
  useCockpitStore.getState().reset();
  useTouchGestureStore.setState(useTouchGestureStore.getInitialState(), true);
  useBookmarkStore.setState({ tour: null, transition: null, pendingNavigationId: null, activeReferenceId: null });
  harness.size = { width: 1600, height: 1000 };
  harness.camera = new PerspectiveCamera(55, 1600 / 1000, 0.1, 200);
  harness.camera.position.set(0, 14, 18);
  harness.canvas = document.createElement("canvas");
  // happy-dom lays nothing out; OrbitControls pans by the drag over the element's height.
  Object.defineProperty(harness.canvas, "clientHeight", { configurable: true, value: 1000 });
  Object.defineProperty(harness.canvas, "clientWidth", { configurable: true, value: 1600 });
  document.body.appendChild(harness.canvas);
  harness.frames.length = 0;
  harness.invalidate.mockClear();
});
afterEach(() => {
  cleanup();
  harness.canvas?.remove();
  harness.frames.length = 0;
});

// A wide window runs smooth (damped) controls; a compact one (1099 px or narrower) runs lean ones.
describe.each([["a wide window", true], ["a compact window", false]])("every pan in %s", (_window, smooth) => {
  it.each([
    ["the middle button", MIDDLE],
    ["shift and the right button", SHIFT_RIGHT],
  ])("stops the target on the room's bounds on a drag with %s, the camera keeping its offset", (_input, init) => {
    mount(smooth);
    const before = offset();
    mouseDrag(init, -6000, 0);
    framesUntilRest(400);
    expectOnABound("after a long sideways drag");
    expect(offset().distanceTo(before), "the camera moved by the target's correction").toBeLessThan(1e-6);
    mouseDrag(init, 0, -6000);
    framesUntilRest(400);
    expectOnABound("after a long drag up the screen", ["y", "z"]);
    mouseDrag(init, 0, 6000);
    framesUntilRest(400);
    expectOnABound("after a long drag down the screen", ["y", "z"]);
    expect(offset().distanceTo(before), "and still keeps its offset").toBeLessThan(1e-6);
  });

  it("stops the target on the room's bounds on a two-finger pan, the camera keeping its offset", () => {
    mount(smooth);
    const before = offset();
    twoFingerPan(-6000, 0);
    framesUntilRest(400);
    expectOnABound("after a long two-finger pan");
    twoFingerPan(0, 6000);
    framesUntilRest(400);
    expectOnABound("after a long two-finger pan down the screen", ["y", "z"]);
    expect(offset().distanceTo(before), "two fingers moved together pan without a pinch").toBeLessThan(1e-3);
  });
});

describe("the arrow keys' pan", () => {
  it("stops the target on the room's bounds, the camera moving by the same step", () => {
    mount();
    const before = offset();
    let worst = 0;
    pressArrow("ArrowRight", 900, () => { worst = Math.max(worst, outside()); });
    framesUntilRest(400);
    expect(worst, "no step carried the target past a bound").toBeLessThanOrEqual(AT_BOUND);
    expectOnABound("after fifteen seconds on the arrow");
    expect(offset().distanceTo(before), "the camera stopped with its target, keeping the view").toBeLessThan(1e-6);
  });
});

describe("the boundary", () => {
  it("stops a damped pan without a bounce: no frame shows the target past it or the camera off its offset", () => {
    mount(true);
    const before = offset();
    let worst = 0;
    const check = (): void => {
      worst = Math.max(worst, outside());
      expect(offset().distanceTo(before), "every frame keeps the camera's offset").toBeLessThan(1e-6);
    };
    // A fast push into the wall, released while still moving: the damping coast carries on into it,
    // its last steps under a millimetre, which OrbitControls does not report.
    mouseDrag(MIDDLE, -6000, 600, 12, check);
    let run = 0;
    for (; run < 400; run++) {
      harness.invalidate.mockClear();
      frame();
      check();
      if (harness.invalidate.mock.calls.length === 0) break;
    }
    expect(worst, "no frame draws the target past a bound").toBeLessThanOrEqual(AT_BOUND);
    expect(run, "the coast settles and the loop rests").toBeLessThan(400);
  });

  it("is held when the controls report a change: a listener added after the rig's reads the held target", () => {
    mount(true);
    let heard = 0;
    let worst = 0;
    const listen = (): void => {
      heard += 1;
      worst = Math.max(worst, outside());
    };
    controls().addEventListener("change", listen);
    mouseDrag(MIDDLE, -6000, 600, 12);
    framesUntilRest(400);
    controls().removeEventListener("change", listen);
    expect(heard, "the push into the wall was reported").toBeGreaterThan(10);
    expect(worst, "no listener read a target past a bound").toBeLessThanOrEqual(AT_BOUND);
  });

  it("lets a drag up the screen follow the cursor on below the floor's level: the floor is no bound", () => {
    mount(true);
    // The Grand Hall's Room view (HALL_VIEW_POSES.room), looking down the room at about 54 degrees: from here
    // a drag up the screen lowers the target more than it carries it across the room.
    glideTo({ id: "room", name: "Room", position: [10.2, 12.6, 13.2], target: [0, 0.6, 0] });
    const start = controls().target.clone();
    const before = offset();
    // OrbitControls pans a perspective camera, for each pixel of drag, by twice the target's distance times
    // tan(fov / 2) over the element's height, along the camera's up, which lowers the target by sin(polar).
    const perPx = (2 * before.length() * Math.tan((camera().fov * Math.PI) / 360)) / 1000;
    const lowers = Math.sin(Math.acos(before.y / before.length()));
    const px = Math.round((start.y + 2) / lowers / perPx);
    mouseDrag(MIDDLE, 0, -px);
    framesUntilRest(400);
    act(() => { for (let index = 0; index < 400; index++) controls().update(); });
    expect(controls().target.y, "the target went on to 2 m below the floor's level").toBeCloseTo(-2, 1);
    expect(controls().target.distanceTo(start) / (px * perPx), "the pan followed the cursor in full").toBeCloseTo(1, 3);
    expect(offset().distanceTo(before), "the camera kept its offset").toBeLessThan(1e-6);
  });

  it("lets the pan slide along a wall it has reached", () => {
    mount(true);
    mouseDrag(MIDDLE, -6000, 0);
    framesUntilRest(400);
    const atWall = controls().target.clone();
    // Along the wall: the camera looks down the room, so a drag up the screen moves the target along it.
    mouseDrag(MIDDLE, -600, -400);
    framesUntilRest(400);
    const slid = controls().target.clone();
    expect(slid.distanceTo(atWall), "the pan still moves the target along the wall").toBeGreaterThan(0.5);
    expectInBounds("after sliding along the wall");
  });

  it("keeps a held view across a resize to a portrait window: the target restored is the bounded one", () => {
    const rerender = mount(true);
    mouseDrag(MIDDLE, -6000, 0);
    framesUntilRest(400);
    act(() => { for (let index = 0; index < 400; index++) controls().update(); });
    const held = controls().target.clone();
    const at = camera().position.clone();
    // Narrower than 1.2:1 the rig aims at another target, which R3F writes into the
    // controls; the rig then puts back the view's own, as of its last "change".
    harness.size = { width: 900, height: 1000 };
    rerender(<CameraRig dimensions={dimensions} smoothControls />);
    framesUntilRest(400);
    expect(controls().target.distanceTo(held), "the resize keeps the bounded target").toBeLessThan(UNREPORTED);
    expect(camera().position.distanceTo(at), "and the camera where it stood").toBeLessThan(UNREPORTED);
    expectInBounds("after the resize");
  });
});

describe("the room's bounds", () => {
  /** The target after four long pushes, one each way along the screen. */
  function pushEachWay(): Vector3[] {
    const reached: Vector3[] = [];
    for (const [dx, dy] of [[-6000, 0], [6000, 0], [0, -6000], [0, 6000]] as const) {
      mouseDrag(MIDDLE, dx, dy);
      framesUntilRest(400);
      reached.push(controls().target.clone());
    }
    return reached;
  }

  it("follow an outline drawn off the room's origin, so its far side stays within reach", () => {
    // The same room drawn from (0, 0) to (21, 10.5): its bounds are its own box with a fifth of each side.
    mount(true, { minX: 0, maxX: 21, minZ: 0, maxZ: 10.5 });
    const reached = pushEachWay();
    const xs = reached.map((target) => target.x);
    const zs = reached.map((target) => target.z);
    expect(Math.max(...xs), "the far side, past the width a centred box would stop at").toBeCloseTo(25.2, 9);
    expect(Math.min(...xs)).toBeCloseTo(-4.2, 9);
    expect(Math.max(...zs)).toBeCloseTo(12.6, 9);
    expect(Math.min(...zs)).toBeCloseTo(-2.1, 9);
  });

  it("follow the room: once the room changes under the rig, a pan is held to the new room's bounds", () => {
    const rerender = mount(true);
    mouseDrag(MIDDLE, -6000, 0);
    framesUntilRest(400);
    // A smaller room, 10 by 8 by 3 m: across it the bounds are x within 7 m and z within 5.6 m of its centre.
    rerender(<CameraRig dimensions={{ width: 10, length: 8, height: 3 }} smoothControls />);
    framesUntilRest(400);
    const reached = pushEachWay();
    for (const target of reached) {
      expect(Math.abs(target.x), "held across the small room's width").toBeLessThanOrEqual(7 + AT_BOUND);
      expect(Math.abs(target.z), "and its length").toBeLessThanOrEqual(5.6 + AT_BOUND);
    }
    expect(Math.max(...reached.map((target) => Math.abs(target.x))), "a push reaches the small room's bound").toBeCloseTo(7, 9);
  });

  it("let a drag up the screen in a low room follow the cursor deeper than the room is high", () => {
    // About the Robert Adam Room: 2.18 m high, its floor plan 11.4 by 12.7 m, so 8.89 m of slack below the floor.
    mount(true, null, { width: 11.4, length: 12.7, height: 2.18 });
    glideTo({ id: "low", name: "Low", position: [6, 7, 8], target: [0, 0.3, 0] });
    const start = controls().target.clone();
    const before = offset();
    const perPx = (2 * before.length() * Math.tan((camera().fov * Math.PI) / 360)) / 1000;
    const lowers = Math.sin(Math.acos(before.y / before.length()));
    const px = Math.round((start.y + 5) / lowers / perPx);
    mouseDrag(MIDDLE, 0, -px);
    framesUntilRest(400);
    act(() => { for (let index = 0; index < 400; index++) controls().update(); });
    expect(controls().target.y, "the target went on to 5 m below the floor, more than twice the room's height").toBeCloseTo(-5, 1);
    expect(controls().target.distanceTo(start) / (px * perPx), "the pan followed the cursor in full").toBeCloseTo(1, 3);
  });
});

describe("a view that code places", () => {
  /** Far above and in front of the hall, where the facade study's far views look from. */
  const FAR: CameraBookmark = { id: "far", name: "Far", position: [0, 60, -80], target: [0, 40, -60] };

  it("outside the bounds is left where the glide put it, and turning the view there does not pull it in", () => {
    mount(true);
    glideTo(FAR);
    expect(controls().target.distanceTo(new Vector3(0, 40, -60)), "the glide lands where it was sent").toBeLessThan(1e-6);
    mouseDrag(RIGHT, 160, 0);
    framesUntilRest(400);
    expect(controls().target.distanceTo(new Vector3(0, 40, -60)), "a turn leaves the target alone").toBeLessThan(1e-6);
  });

  /** At the bound on +x, the camera looking along -z: a drag to the left, or the right arrow, carries the target out along +x. */
  const AT_EDGE: CameraBookmark = { id: "edge", name: "Edge", position: [14.7, 12, 12], target: [14.7, 0.7, 0] };

  /** Glides to `bookmark` and stops on the frame that lands it: nothing runs between the landing and what follows. */
  function landOn(bookmark: CameraBookmark): void {
    const { x, y, z } = controls().target;
    const at = camera().position;
    act(() => { useBookmarkStore.getState().startTransition(bookmark, [at.x, at.y, at.z], [x, y, z]); });
    for (let index = 0; index < 600 && useBookmarkStore.getState().transition !== null; index++) frame();
    expect(useBookmarkStore.getState().transition, "the glide landed").toBeNull();
  }

  it("on a bound holds a drag that starts the moment a glide lands there, from its first move", () => {
    mount(true);
    landOn(AT_EDGE);
    let worst = 0;
    mouseDrag(MIDDLE, -6000, 0, 30, () => { worst = Math.max(worst, outside()); });
    framesUntilRest(400);
    expect(worst, "not one move carried the target past the bound").toBeLessThanOrEqual(AT_BOUND);
    expectOnABound("after the drag");
  });

  it("on a bound holds an arrow pan that starts the moment a glide lands there, from its first step", () => {
    mount(true);
    landOn(AT_EDGE);
    let worst = 0;
    pressArrow("ArrowRight", 60, () => { worst = Math.max(worst, outside()); });
    framesUntilRest(400);
    expect(worst, "not one step carried the target past the bound").toBeLessThanOrEqual(AT_BOUND);
    expectOnABound("after the arrow");
  });

  it("outside the bounds can be panned back towards the room but no further out", () => {
    mount(true);
    glideTo(FAR);
    const start = controls().target.clone();
    for (const [dx, dy] of [[-6000, 0], [6000, 0], [0, 6000], [0, -6000]] as const) {
      mouseDrag(MIDDLE, dx, dy);
      framesUntilRest(400);
      const { x, y, z } = controls().target;
      expect(x).toBeGreaterThanOrEqual(BOUNDS.minX - AT_BOUND);
      expect(x).toBeLessThanOrEqual(BOUNDS.maxX + AT_BOUND);
      expect(y, "no higher than the glide left it").toBeLessThanOrEqual(start.y + AT_BOUND);
      expect(y).toBeGreaterThanOrEqual(BOUNDS.minY - AT_BOUND);
      expect(z, "no further in front than the glide left it").toBeGreaterThanOrEqual(start.z - AT_BOUND);
      expect(z).toBeLessThanOrEqual(BOUNDS.maxZ + AT_BOUND);
    }
    expect(controls().target.distanceTo(start), "the pans brought it back towards the room").toBeGreaterThan(1);
  });

  /** A pose above the bounds, placed as the hall's stage places its own: with the controls on. */
  const ABOVE = { position: new Vector3(0, 34, 16.3), target: new Vector3(0, 30, -5.3) };

  /** HallStage's setPose: damping off, an update to finish any coast, the pose, an update. */
  function placeWithTheControlsOn(position: Vector3, target: Vector3): void {
    act(() => {
      const orbit = controls();
      const damping = orbit.enableDamping;
      orbit.enableDamping = false;
      orbit.update();
      camera().position.copy(position);
      orbit.target.copy(target);
      orbit.update();
      orbit.enableDamping = damping;
    });
  }

  it("with the controls on is never held, however far outside; a pan from there goes no further out", () => {
    mount(true);
    expect(controls().enabled, "the controls are on").toBe(true);
    placeWithTheControlsOn(ABOVE.position, ABOVE.target);
    framesUntilRest(400);
    expect(camera().position.distanceTo(ABOVE.position), "the camera stands where code put it").toBeLessThan(1e-9);
    expect(controls().target.distanceTo(ABOVE.target), "and looks where code aimed it").toBeLessThan(1e-9);
    // Code turning the view a step a frame with the controls on, as the stage squares up: each step stands.
    for (let step = 1; step <= 10; step++) {
      const aim = new Vector3(0, 30 + step * 0.2, -5.3);
      act(() => {
        controls().target.copy(aim);
        controls().update();
      });
      frame();
      expect(controls().target.distanceTo(aim), `step ${String(step)} stands where code aimed it`).toBeLessThan(1e-9);
    }
    const from = controls().target.clone();
    // Near level, a drag down the screen lifts the target: held where code left it, never higher.
    mouseDrag(MIDDLE, 0, 6000);
    framesUntilRest(400);
    expect(controls().target.y, "no higher than code left it").toBeLessThanOrEqual(from.y + AT_BOUND);
    // A drag up the screen lowers it back towards the room.
    mouseDrag(MIDDLE, 0, -6000);
    framesUntilRest(400);
    expect(controls().target.y, "a pan brings it back down").toBeLessThan(from.y - 1);
  });

  it("outside the bounds holds an arrow pan from where code left it: the step stands, nothing is pulled in", () => {
    mount(true);
    placeWithTheControlsOn(ABOVE.position, ABOVE.target);
    framesUntilRest(400);
    const placed = controls().target.clone();
    const before = offset();
    let lowest = placed.y;
    pressArrow("ArrowRight", 30, () => { lowest = Math.min(lowest, controls().target.y); });
    framesUntilRest(400);
    const moved = controls().target.clone();
    expect(Math.hypot(moved.x - placed.x, moved.z - placed.z), "the arrow panned across the room").toBeGreaterThan(0.01);
    expect(lowest, "on no step was the target pulled down into the room").toBeGreaterThanOrEqual(placed.y - AT_BOUND);
    expect(moved.y, "it stays as high as code left it").toBeCloseTo(placed.y, 9);
    expect(offset().distanceTo(before), "the camera moved with each step, keeping the view").toBeLessThan(1e-6);
  });
});

describe("the rig's hold on the controls' update", () => {
  it("is let go when the rig unmounts", () => {
    mount(true);
    const orbit = controls();
    const held = orbit.update;
    cleanup();
    expect(orbit.update, "the controls' own update is back").not.toBe(held);
  });
});

/** Runs a glide frame by frame until it lands, returning how far any frame drew the camera or its aim off the glide's path. */
function glideOffPath(): number {
  let worst = 0;
  for (let index = 0; index < 600; index++) {
    const glide = useBookmarkStore.getState().transition;
    if (glide === null) break;
    const sample = sampleTransition(glide);
    frame();
    // The frame that completes the glide lands it on its end; every other draws its sample.
    const landed = useBookmarkStore.getState().transition === null;
    const position = new Vector3(...(landed ? glide.toPosition : sample.position));
    const target = new Vector3(...(landed ? glide.toTarget : sample.target));
    worst = Math.max(worst, camera().position.distanceTo(position), controls().target.distanceTo(target));
  }
  expect(useBookmarkStore.getState().transition, "the glide landed").toBeNull();
  return worst;
}

/** A short hop across the room with the view's angle kept, so no pose on the way meets the orbit's limits. */
function hopFromHere(id = "hop", dx = 3, dz = -2): CameraBookmark {
  const at = camera().position;
  const aim = controls().target;
  return { id, name: id, position: [at.x + dx, at.y, at.z + dz], target: [aim.x + dx, aim.y, aim.z + dz] };
}

/**
 * Runs frames until the damped orbit has stopped altogether. framesUntilRest stops at the first frame that asks for no
 * other, and the controls ask only for a move over a millimetre, so a coast's last fraction of one carries on later.
 */
function coastOut(limit = 600): void {
  let last = camera().position.clone();
  for (let index = 0; index < limit; index++) {
    frame();
    const moved = camera().position.distanceTo(last);
    last = camera().position.clone();
    if (index > 2 && moved < 1e-12) return;
  }
  throw new Error("the orbit never stopped");
}

/** A saved view chosen as the planner's views are (requestNavigation): the rig begins its glide inside its next frame. */
function chooseSavedView(bookmark: CameraBookmark): void {
  act(() => {
    useBookmarkStore.setState({ bookmarks: [bookmark] });
    useBookmarkStore.getState().requestNavigation(bookmark.id);
  });
}

describe("a glide that starts while the orbit still coasts (T-806)", () => {
  /** Lets go of a quick drag while it still moves, and checks that the damped orbit coasts on. */
  function releaseMoving(init: PointerInit): void {
    mouseDrag(init, 240, 0, 6);
    const released = camera().position.clone();
    frame();
    expect(camera().position.distanceTo(released), "the orbit was coasting as the glide began").toBeGreaterThan(1e-3);
  }

  it.each([["a pan", MIDDLE], ["a turn", RIGHT]] as const)("from a view button after %s, keeps to its path and lands where it was sent", (_gesture, init) => {
    mount(true);
    releaseMoving(init);
    const at = camera().position.clone();
    const aim = controls().target.clone();
    const hop = hopFromHere();
    act(() => { useBookmarkStore.getState().startTransition(hop, [at.x, at.y, at.z], [aim.x, aim.y, aim.z]); });
    expect(glideOffPath(), "no frame of the glide carried any of the coast").toBeLessThan(1e-9);
    framesUntilRest(400);
    expect(camera().position.distanceTo(new Vector3(...hop.position)), "the camera stands where the glide sent it").toBeLessThan(1e-9);
    expect(controls().target.distanceTo(new Vector3(...hop.target)), "and looks where it was aimed: no coast after the landing").toBeLessThan(1e-9);
    expect(controls().enableDamping, "the drain gave damping back").toBe(true);
  });

  it.each([["a pan", MIDDLE], ["a turn", RIGHT]] as const)("to a saved view after %s, draws its start on the frame that takes the choice, then keeps to its path", (_gesture, init) => {
    mount(true);
    releaseMoving(init);
    const hop = hopFromHere();
    chooseSavedView(hop);
    frame();
    const glide = useBookmarkStore.getState().transition;
    expect(glide, "the frame took the choice and began the glide").not.toBeNull();
    if (glide === null) throw new Error("No glide");
    expect(camera().position.distanceTo(new Vector3(...glide.fromPosition)), "that frame draws the glide's start, no step of the coast past it").toBeLessThan(1e-9);
    expect(controls().target.distanceTo(new Vector3(...glide.fromTarget)), "and aims at its start").toBeLessThan(1e-9);
    expect(glideOffPath(), "no later frame carried any of the coast").toBeLessThan(1e-9);
    framesUntilRest(400);
    expect(camera().position.distanceTo(new Vector3(...hop.position)), "the camera stands on the saved view").toBeLessThan(1e-9);
    expect(controls().target.distanceTo(new Vector3(...hop.target)), "and looks where it looks").toBeLessThan(1e-9);
  });

  it("under reduced motion, lands a saved view on the frame that takes the choice and leaves it there: the wheel's coast is dropped", () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(prefers-reduced-motion: reduce)" }));
    try {
      mount(true);
      for (let tick = 0; tick < 3; tick++) act(() => { canvas().dispatchEvent(new WheelEvent("wheel", { deltaY: 120, bubbles: true, cancelable: true })); });
      frame();
      const zooming = camera().position.clone();
      frame();
      expect(camera().position.distanceTo(zooming), "the wheel's zoom was coasting").toBeGreaterThan(1e-3);
      const hop = hopFromHere();
      chooseSavedView(hop);
      frame();
      expect(useBookmarkStore.getState().transition, "under reduced motion the glide landed on the frame that took the choice").toBeNull();
      coastOut();
      expect(camera().position.distanceTo(new Vector3(...hop.position)), "the camera stays on the saved view").toBeLessThan(1e-9);
      expect(controls().target.distanceTo(new Vector3(...hop.target)), "looking where it looks").toBeLessThan(1e-9);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("under reduced motion, takes a person's-eye view chosen on the frame that takes the choice: it reads the glide just begun", () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(prefers-reduced-motion: reduce)" }));
    try {
      mount(true);
      framesUntilRest(400);
      const eye: CameraBookmark = { ...hopFromHere("eye"), kind: "reference" };
      chooseSavedView(eye);
      frame();
      expect(useBookmarkStore.getState().transition, "the glide landed on the frame that took the choice").toBeNull();
      expect(useBookmarkStore.getState().activeReferenceId, "the person's-eye view is chosen").toBe("eye");
      expect(controls().enabled, "and has the camera: the orbit is off").toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("to a saved view chosen while another glide flies, takes over from where that glide stands and lands on the saved view", () => {
    mount(true);
    const at = camera().position.clone();
    const aim = controls().target.clone();
    act(() => { useBookmarkStore.getState().startTransition(hopFromHere("first", 4, -3), [at.x, at.y, at.z], [aim.x, aim.y, aim.z]); });
    for (let index = 0; index < 6; index++) frame();
    const midway = camera().position.clone();
    const midAim = controls().target.clone();
    const saved = hopFromHere("saved", -2, 1);
    chooseSavedView(saved);
    frame();
    const glide = useBookmarkStore.getState().transition;
    expect(glide?.toPosition, "the saved view's glide has taken over").toEqual(saved.position);
    expect(camera().position.distanceTo(midway), "the frame that takes the choice draws where the first glide stood: no step on along it").toBeLessThan(1e-9);
    expect(controls().target.distanceTo(midAim), "nor of its aim").toBeLessThan(1e-9);
    expect(glideOffPath(), "the saved view's glide keeps to its path").toBeLessThan(1e-9);
    framesUntilRest(400);
    expect(camera().position.distanceTo(new Vector3(...saved.position)), "and lands on the saved view, not the first glide's end").toBeLessThan(1e-9);
  });
});

describe("Walk over a coasting orbit (T-806)", () => {
  it("gives back the planner's view exactly where Walk began, with nothing coasting on after it", () => {
    mount(true);
    mouseDrag(RIGHT, 240, 0, 6);
    frame();
    const at = camera().position.clone();
    const aim = controls().target.clone();
    act(() => { useCockpitStore.getState().setWalkMode(true); });
    // Walk's own camera stands somewhere else in the room meanwhile.
    camera().position.set(1, 1.6, 2);
    frame();
    act(() => { useCockpitStore.getState().setWalkMode(false); });
    framesUntilRest(400);
    expect(camera().position.distanceTo(at), "the camera is back where Walk began").toBeLessThan(1e-9);
    expect(controls().target.distanceTo(aim), "looking where it looked").toBeLessThan(1e-9);
    expect(controls().enableDamping, "the drain gave damping back").toBe(true);
  });
});

describe("a room's opening over the wheel's coast (T-806)", () => {
  it("opens where it opens: the wheel's zoom still coasting ends there", () => {
    const rerender = mount(true);
    for (let tick = 0; tick < 3; tick++) act(() => { canvas().dispatchEvent(new WheelEvent("wheel", { deltaY: 120, bubbles: true, cancelable: true })); });
    frame();
    const zooming = camera().position.clone();
    frame();
    expect(camera().position.distanceTo(zooming), "the wheel's zoom was coasting").toBeGreaterThan(1e-3);
    const next = { width: 12, length: 9, height: 4 };
    rerender(<CameraRig dimensions={next} smoothControls />);
    const opening = camera().position.clone();
    coastOut();
    expect(camera().position.distanceTo(opening), "nothing carries on past the opening").toBeLessThan(1e-9);
  });
});

describe("a capture that fails in a wide window (T-806)", () => {
  it("leaves a taken camera's reach as it was where the ordinary reach already takes in the overview", () => {
    const rerender = mount(true);
    const goal = captureFallbackCameraGoal(dimensions, camera().position.toArray() as [number, number, number],
      controls().target.toArray() as [number, number, number], 1600 / 1000, camera().getEffectiveFOV());
    const ordinary = computeDistanceLimits(dimensions).maxDistance;
    expect(goal.distance * 1.05, "in this window the ordinary reach is the longer").toBeLessThan(ordinary);
    const LEFT_PRESS: PointerInit = { pointerId: 3, pointerType: "mouse", button: 0, buttons: 1 };
    const at = camera().position.clone();
    act(() => { canvas().dispatchEvent(pointer("pointerdown", LEFT_PRESS, 800, 500)); });
    try {
      rerender(<CameraRig dimensions={dimensions} smoothControls captureUnavailableKey="room:failed" />);
      expect(camera().position.distanceTo(at), "a hand is on it: the camera stays").toBeLessThan(1e-9);
      expect(controls().maxDistance, "the ordinary reach stands").toBe(ordinary);
      expect(camera().far, "and the planner's far plane, which already takes the overview in").toBe(200);
    } finally {
      act(() => { window.dispatchEvent(pointer("pointerup", { ...LEFT_PRESS, buttons: 0 }, 800, 500)); });
    }
  });
});

describe("a capture that fails while someone has the camera (T-806)", () => {
  /** A phone held upright: there the overview stands far beyond the orbit's ordinary reach, so the reach given shows. */
  const PORTRAIT = { width: 390, height: 844 };
  /** A near far plane, so the plane the overview needs shows too. */
  const NEAR_FAR = 50;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    harness.size = { ...PORTRAIT };
    camera().aspect = PORTRAIT.width / PORTRAIT.height;
    camera().far = NEAR_FAR;
    camera().updateProjectionMatrix();
    Object.defineProperty(canvas(), "clientHeight", { configurable: true, value: PORTRAIT.height });
    Object.defineProperty(canvas(), "clientWidth", { configurable: true, value: PORTRAIT.width });
  });
  afterEach(() => { vi.useRealTimers(); });

  /** What the recovery's overview looks at (captureFallbackCameraGoal): the room's centre, a quarter of its height up. */
  const OVERVIEW_AIM = new Vector3(0, dimensions.height * 0.25, 0);

  /** The reach and far plane the recovery gives from this pose: the overview's distance and a twentieth, or the ordinary reach if more. */
  function overviewReach(): { readonly reach: number; readonly far: number; readonly at: Vector3 } {
    const goal = captureFallbackCameraGoal(dimensions, camera().position.toArray() as [number, number, number],
      controls().target.toArray() as [number, number, number], PORTRAIT.width / PORTRAIT.height, camera().getEffectiveFOV());
    const ordinary = computeDistanceLimits(dimensions).maxDistance;
    expect(goal.distance * 1.05, "in this window the overview stands beyond the ordinary reach").toBeGreaterThan(ordinary);
    return { reach: goal.distance * 1.05, far: Math.max(NEAR_FAR, goal.distance + Math.hypot(dimensions.width, dimensions.length, dimensions.height)),
      at: new Vector3(...goal.position) };
  }

  function failCapture(rerender: (ui: ReactElement) => void): void {
    rerender(<CameraRig dimensions={dimensions} smoothControls captureUnavailableKey="room:failed" />);
  }

  function expectReachGiven(given: { readonly reach: number; readonly far: number; readonly at: Vector3 }): void {
    expect(controls().maxDistance, "the overview's reach is given").toBe(given.reach);
    expect(camera().far, "and the far plane that takes it in").toBe(given.far);
    const fresh = camera().clone();
    fresh.updateProjectionMatrix();
    expect(camera().projectionMatrix.equals(fresh.projectionMatrix), "and the projection drawn with it").toBe(true);
  }

  it.each([["as the button goes down", 0], ["partway through the drag", 3]] as const)("leaves a held drag its view when it fails %s: the drag pans on, nothing jumps, and only the overview's reach is given", (_when, before) => {
    const rerender = mount(true);
    const [x0, y0] = [200, 420];
    act(() => { canvas().dispatchEvent(pointer("pointerdown", MIDDLE, x0, y0)); });
    for (let step = 1; step <= before; step++) {
      act(() => { document.dispatchEvent(pointer("pointermove", MIDDLE, x0 - step * 10, y0)); });
      frame();
    }
    const given = overviewReach();
    const view = offset();
    failCapture(rerender);
    expectReachGiven(given);
    let last = controls().target.clone();
    for (let step = before + 1; step <= before + 5; step++) {
      act(() => { document.dispatchEvent(pointer("pointermove", MIDDLE, x0 - step * 10, y0)); });
      frame();
      expect(controls().target.distanceTo(last), `move ${String(step)}: the drag still pans`).toBeGreaterThan(1e-3);
      expect(offset().distanceTo(view), `move ${String(step)}: the view it had`).toBeLessThan(1e-9);
      last = controls().target.clone();
    }
    act(() => {
      document.dispatchEvent(pointer("pointerup", { ...MIDDLE, buttons: 0 }, x0 - 100, y0));
      window.dispatchEvent(pointer("pointerup", { ...MIDDLE, buttons: 0 }, x0 - 100, y0));
    });
    coastOut();
    const left = camera().position.clone();
    const leftAim = controls().target.clone();
    act(() => { vi.advanceTimersByTime(DAMPING_SETTLE_FRAMES * 16 + 1); });
    coastOut();
    expect(useBookmarkStore.getState().transition, "nothing glides after the release").toBeNull();
    expect(camera().position.distanceTo(left), "the camera stays where the hand left it").toBeLessThan(1e-9);
    expect(controls().target.distanceTo(leftAim), "looking where the hand left it").toBeLessThan(1e-9);
    expect(camera().position.distanceTo(given.at), "far from the overview's own place").toBeGreaterThan(1);
    expectReachGiven(given);
  });

  it.each([["as the key goes down", 0], ["after it has panned", 2]] as const)("leaves a held arrow key its view when it fails %s, and gives only the overview's reach", (_when, before) => {
    const rerender = mount(true);
    act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { code: "ArrowRight", key: "ArrowRight", bubbles: true })); });
    for (let index = 0; index < before; index++) frame();
    const given = overviewReach();
    const view = offset();
    failCapture(rerender);
    expectReachGiven(given);
    let last = controls().target.clone();
    for (let index = 0; index < 10; index++) {
      frame();
      expect(controls().target.distanceTo(last), `frame ${String(index)}: the arrow still pans`).toBeGreaterThan(1e-4);
      expect(offset().distanceTo(view), `frame ${String(index)}: the view it had`).toBeLessThan(1e-9);
      last = controls().target.clone();
    }
    act(() => { window.dispatchEvent(new KeyboardEvent("keyup", { code: "ArrowRight", key: "ArrowRight", bubbles: true })); });
    framesUntilRest(400);
    const left = camera().position.clone();
    framesUntilRest(400);
    expect(useBookmarkStore.getState().transition, "nothing glides after the key is let go").toBeNull();
    expect(camera().position.distanceTo(left), "the camera stays where the key left it").toBeLessThan(1e-9);
    expect(camera().position.distanceTo(given.at), "far from the overview's own place").toBeGreaterThan(1);
    expectReachGiven(given);
  });

  it("leaves the view to a press that carries a piece or draws a box: the left button, no camera gesture", () => {
    const rerender = mount(true);
    const LEFT_PRESS: PointerInit = { pointerId: 3, pointerType: "mouse", button: 0, buttons: 1 };
    act(() => { canvas().dispatchEvent(pointer("pointerdown", LEFT_PRESS, 200, 420)); });
    expect(useCockpitStore.getState().cameraInteractionActive, "the left button is no camera gesture").toBe(false);
    const at = camera().position.clone();
    const aim = controls().target.clone();
    const given = overviewReach();
    failCapture(rerender);
    frame();
    expect(camera().position.distanceTo(at), "the camera stays").toBeLessThan(1e-9);
    expect(controls().target.distanceTo(aim), "looking where it looked").toBeLessThan(1e-9);
    expectReachGiven(given);
    act(() => { window.dispatchEvent(pointer("pointerup", { ...LEFT_PRESS, buttons: 0 }, 200, 420)); });
  });

  it("leaves a view the person has moved to, once the hand has gone, and gives only the overview's reach", () => {
    const rerender = mount(true);
    mouseDrag(MIDDLE, -120, 0, 6);
    act(() => { window.dispatchEvent(pointer("pointerup", { ...MIDDLE, buttons: 0 }, 680, 500)); });
    coastOut();
    act(() => { vi.advanceTimersByTime(DAMPING_SETTLE_FRAMES * 16 + 1); });
    expect(useCockpitStore.getState().cameraInteractionActive, "the drag has settled").toBe(false);
    const at = camera().position.clone();
    const aim = controls().target.clone();
    const given = overviewReach();
    failCapture(rerender);
    coastOut();
    expect(useBookmarkStore.getState().transition, "no glide").toBeNull();
    expect(camera().position.distanceTo(at), "the camera stays where they left it").toBeLessThan(1e-9);
    expect(controls().target.distanceTo(aim), "looking where they left it").toBeLessThan(1e-9);
    expectReachGiven(given);
    // The rig's own wheel (the only pull back on a desktop) reaches past the orbit's ordinary limit now.
    for (let tick = 0; tick < 40; tick++) {
      act(() => { canvas().dispatchEvent(new WheelEvent("wheel", { deltaY: 150, bubbles: true, cancelable: true })); });
      frame();
    }
    coastOut();
    expect(camera().position.distanceTo(controls().target), "a pull back goes past the ordinary reach")
      .toBeGreaterThan(computeDistanceLimits(dimensions).maxDistance + 1);
  });

  it("with no hand on the camera and the room's opening view unmoved, places the overview at once, as before", () => {
    const rerender = mount(true);
    framesUntilRest(400);
    const given = overviewReach();
    failCapture(rerender);
    expect(useBookmarkStore.getState().transition, "no glide").toBeNull();
    expect(controls().target.distanceTo(OVERVIEW_AIM), "the camera looks at the overview's aim at once").toBeLessThan(1e-9);
    expectReachGiven(given);
  });

  it("leaves the view to an arrow key that nudges a selected piece: no camera pan, still a hand on the view", () => {
    const rerender = mount(true);
    try {
      act(() => { useSelectionStore.setState({ selectedIds: new Set(["piece"]) }); });
      act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { code: "ArrowRight", key: "ArrowRight", bubbles: true })); });
      frame();
      const at = camera().position.clone();
      const aim = controls().target.clone();
      const given = overviewReach();
      failCapture(rerender);
      frame();
      expect(camera().position.distanceTo(at), "the camera stays").toBeLessThan(1e-9);
      expect(controls().target.distanceTo(aim), "looking where it looked").toBeLessThan(1e-9);
      expectReachGiven(given);
    } finally {
      act(() => { window.dispatchEvent(new KeyboardEvent("keyup", { code: "ArrowRight", key: "ArrowRight", bubbles: true })); });
      act(() => { useSelectionStore.setState({ selectedIds: new Set() }); });
    }
  });

  /** A key pressed or let go on the window, as a person's keys arrive. */
  function key(type: "keydown" | "keyup", code: string, init: KeyboardEventInit = {}): void {
    act(() => { window.dispatchEvent(new KeyboardEvent(type, { code, key: code, bubbles: true, ...init })); });
  }

  /** With a piece selected the arrows nudge it, so the camera stays where the room opened it. */
  function withAPieceSelected(steps: () => void): void {
    act(() => { useSelectionStore.setState({ selectedIds: new Set(["piece"]) }); });
    try {
      steps();
    } finally {
      act(() => { useSelectionStore.setState({ selectedIds: new Set() }); });
    }
  }

  /** The recovery on a camera nobody has taken: the overview at once, and its reach. */
  function expectOverviewPlaced(rerender: (ui: ReactElement) => void): void {
    const given = overviewReach();
    failCapture(rerender);
    expect(controls().target.distanceTo(OVERVIEW_AIM), "the overview is placed").toBeLessThan(1e-9);
    expectReachGiven(given);
  }

  it("places the overview once the arrow key is let go: a key no longer held is no hand", () => {
    const rerender = mount(true);
    framesUntilRest(400);
    withAPieceSelected(() => {
      key("keydown", "ArrowRight");
      expect(arrowHeldOnTheView(), "held, on the view, it counts").toBe(true);
      key("keyup", "ArrowRight");
      expectOverviewPlaced(rerender);
    });
  });

  it("places the overview once the window loses focus with an arrow down: its keyup goes with the focus", () => {
    const rerender = mount(true);
    framesUntilRest(400);
    withAPieceSelected(() => {
      key("keydown", "ArrowRight");
      expect(arrowHeldOnTheView(), "held, on the view, it counts").toBe(true);
      act(() => { window.dispatchEvent(new Event("blur")); });
      expectOverviewPlaced(rerender);
    });
  });

  it.each([["Command, then the arrow", ["MetaLeft", "ArrowLeft"]], ["the arrow, then Command", ["ArrowLeft", "MetaLeft"]]] as const)(
    "places the overview after %s, the arrow let go under Command: macOS sends only Command's keyup", (_order, presses) => {
      const rerender = mount(true);
      framesUntilRest(400);
      withAPieceSelected(() => {
        let command = false;
        for (const code of presses) {
          if (code === "MetaLeft") command = true;
          key("keydown", code, { key: code === "MetaLeft" ? "Meta" : code, metaKey: command });
        }
        expect(arrowHeldOnTheView(), "the arrow counts, on the view, while it is down").toBe(true);
        key("keyup", "MetaLeft", { key: "Meta" });
        expectOverviewPlaced(rerender);
      });
    });

  /** A text field on the page, focused, as the planner's own fields are. */
  function focusedField(): HTMLInputElement {
    const field = document.createElement("input");
    document.body.append(field);
    act(() => { field.focus(); });
    return field;
  }

  it("places the overview while a caret's arrow is held in a focused field: the field owns its arrows, the view is untouched", () => {
    const rerender = mount(true);
    framesUntilRest(400);
    const field = focusedField();
    try {
      act(() => { field.dispatchEvent(new KeyboardEvent("keydown", { code: "ArrowRight", key: "ArrowRight", bubbles: true })); });
      expect(arrowKeyHeld(), "the arrow is held").toBe(true);
      expectOverviewPlaced(rerender);
    } finally {
      act(() => { field.dispatchEvent(new KeyboardEvent("keyup", { code: "ArrowRight", key: "ArrowRight", bubbles: true })); });
      field.remove();
    }
  });

  it("places the overview when an arrow held in a field outlasts the field's focus: no keydown of it has reached the view", () => {
    const rerender = mount(true);
    framesUntilRest(400);
    const field = focusedField();
    try {
      act(() => { field.dispatchEvent(new KeyboardEvent("keydown", { code: "ArrowRight", key: "ArrowRight", bubbles: true })); });
      act(() => { field.blur(); });
      expect(arrowKeyHeld(), "still held").toBe(true);
      expectOverviewPlaced(rerender);
    } finally {
      act(() => { window.dispatchEvent(new KeyboardEvent("keyup", { code: "ArrowRight", key: "ArrowRight", bubbles: true })); });
      field.remove();
    }
  });

  it("places the overview after a nudge's arrow went into a select's popup: the press that opened it let the arrow go", () => {
    const rerender = mount(true);
    framesUntilRest(400);
    withAPieceSelected(() => {
      key("keydown", "ArrowRight");
      expect(arrowHeldOnTheView(), "the nudge's arrow is on the view").toBe(true);
      const linen = document.createElement("select");
      document.body.append(linen);
      try {
        // The press opens the select's own popup; the arrow is let go in there, its keyup never reaching the page.
        act(() => { linen.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })); });
        expectOverviewPlaced(rerender);
      } finally {
        linen.remove();
      }
    });
  });

  /** What can move the camera after a room arrives: a person (a drag, the wheel, an arrow's pan) or a glide. */
  const MOVERS: readonly (readonly [string, () => void])[] = [
    ["a drag", () => {
      mouseDrag(MIDDLE, -120, 0, 6);
      act(() => { window.dispatchEvent(pointer("pointerup", { ...MIDDLE, buttons: 0 }, 680, 500)); });
      coastOut();
    }],
    ["the wheel", () => {
      for (let tick = 0; tick < 3; tick++) act(() => { canvas().dispatchEvent(new WheelEvent("wheel", { deltaY: 120, bubbles: true, cancelable: true })); });
      coastOut();
    }],
    ["an arrow's pan", () => {
      pressArrow("ArrowRight", 12);
      coastOut();
    }],
    ["a glide", () => { glideTo(hopFromHere()); }],
  ];

  it.each(MOVERS)("leaves a camera moved by %s after a room arrived while Walk held the camera: the skipped opening does not make it unmoved", (_mover, move) => {
    const rerender = mount(true);
    framesUntilRest(400);
    act(() => { useCockpitStore.getState().setWalkMode(true); });
    const next = { width: 12, length: 9, height: 4 };
    // The next room arrives while Walk holds the camera: its opening is skipped.
    rerender(<CameraRig dimensions={next} smoothControls />);
    act(() => { useCockpitStore.getState().setWalkMode(false); });
    move();
    act(() => { vi.advanceTimersByTime(DAMPING_SETTLE_FRAMES * 16 + 1); });
    // Well past a wheel's 0.3 s hold: only the move itself can count.
    const later = performance.now() + 1_000;
    const clock = vi.spyOn(performance, "now").mockImplementation(() => later);
    try {
      const at = camera().position.clone();
      const aim = controls().target.clone();
      rerender(<CameraRig dimensions={next} smoothControls captureUnavailableKey="next-room:failed" />);
      expect(camera().position.distanceTo(at), "it was moved: it stays").toBeLessThan(1e-9);
      expect(controls().target.distanceTo(aim), "looking where it looked").toBeLessThan(1e-9);
    } finally {
      clock.mockRestore();
    }
  });

  it.each([[100, true], [400, false]] as const)("reads a wheel turned %i ms before the failure, moving nothing, as a hand: %s (the view hand holds a wheel 0.3 s; in the planner its scene, not mounted here, holds the flag 0.45 s)", (ago, held) => {
    const rerender = mount(true);
    framesUntilRest(400);
    let now = 10_000;
    const clock = vi.spyOn(performance, "now").mockImplementation(() => now);
    try {
      // A sideways turn: the wheel's zoom reads only deltaY, so the camera does not move; the wheel itself is a hand.
      act(() => { canvas().dispatchEvent(new WheelEvent("wheel", { deltaX: 120, deltaY: 0, bubbles: true, cancelable: true })); });
      now += ago;
      if (held) {
        const at = camera().position.clone();
        const given = overviewReach();
        failCapture(rerender);
        expect(camera().position.distanceTo(at), "the wheel's hold: the camera stays").toBeLessThan(1e-9);
        expectReachGiven(given);
      } else {
        expectOverviewPlaced(rerender);
      }
    } finally {
      clock.mockRestore();
    }
  });

  it("keeps the view a failure's key comes back to: the rig's own overview counts as moved, and only the reach is given again", () => {
    // No control brings a failed key back today (the Grand Hall's Capture button is off while its capture is
    // unavailable); should one, the rule stands: the view is kept.
    const rerender = mount(true);
    framesUntilRest(400);
    expectOverviewPlaced(rerender);
    rerender(<CameraRig dimensions={dimensions} smoothControls />);
    framesUntilRest(400);
    const between = camera().position.clone();
    const again = overviewReach();
    failCapture(rerender);
    framesUntilRest(400);
    expect(camera().position.distanceTo(between), "the key came back: the view it has stays").toBeLessThan(1e-9);
    expectReachGiven(again);
  });

  it("leaves the view to a finger held on the canvas while the touch arbiter still decides: the held pointer is the hand", () => {
    const rerender = mount(true);
    framesUntilRest(400);
    // On a phone the arbiter holds a still finger, so the orbit's gesture does not start: only the pointer tells.
    act(() => { useTouchGestureStore.setState({ mode: "pending" }); });
    const FINGER: PointerInit = { pointerId: 7, pointerType: "touch", button: 0, buttons: 1 };
    act(() => { canvas().dispatchEvent(pointer("pointerdown", FINGER, 200, 420)); });
    try {
      expect(useCockpitStore.getState().cameraInteractionActive, "the arbiter holds the finger: no gesture of the camera's").toBe(false);
      const at = camera().position.clone();
      const given = overviewReach();
      failCapture(rerender);
      expect(camera().position.distanceTo(at), "the finger's: the camera stays").toBeLessThan(1e-9);
      expectReachGiven(given);
    } finally {
      act(() => { window.dispatchEvent(pointer("pointerup", { ...FINGER, buttons: 0 }, 200, 420)); });
      act(() => { useTouchGestureStore.setState({ mode: "idle" }); });
    }
  });

  it("places the overview after Walk is left while the planner's scene still holds the interaction flag: Walk's own restore is no person's move", () => {
    const rerender = mount(true);
    framesUntilRest(400);
    act(() => { useCockpitStore.getState().setWalkMode(true); });
    // Walk's look or wheel moved the eye, and the planner's scene holds the flag for a moment after either.
    act(() => { camera().position.set(1, 1.6, 2); });
    act(() => { useCockpitStore.getState().setCameraInteractionActive(true); });
    act(() => { useCockpitStore.getState().setWalkMode(false); });
    act(() => { useCockpitStore.getState().setCameraInteractionActive(false); });
    framesUntilRest(400);
    expectOverviewPlaced(rerender);
  });

  /** A middle press let go where it went down: the orbit's gesture starts and ends and moves nothing, and its settle runs on. */
  function pressAndLetGo(): void {
    act(() => { canvas().dispatchEvent(pointer("pointerdown", MIDDLE, 800, 500)); });
    act(() => {
      document.dispatchEvent(pointer("pointerup", { ...MIDDLE, buttons: 0 }, 800, 500));
      window.dispatchEvent(pointer("pointerup", { ...MIDDLE, buttons: 0 }, 800, 500));
    });
    expect(useCockpitStore.getState().cameraInteractionActive, "the orbit's gesture still settles").toBe(true);
  }

  it("places the overview after Walk is taken and left inside the orbit's settle: Walk ends the orbit's gesture", () => {
    const rerender = mount(true);
    framesUntilRest(400);
    pressAndLetGo();
    // The Interior toggle pressed twice in quick succession.
    act(() => { useCockpitStore.getState().setWalkMode(true); });
    act(() => { camera().position.set(1, 1.6, 2); });
    act(() => { useCockpitStore.getState().setWalkMode(false); });
    act(() => { vi.advanceTimersByTime(DAMPING_SETTLE_FRAMES * 16 + 1); });
    framesUntilRest(400);
    expectOverviewPlaced(rerender);
  });

  it("places the overview after a suspension that came inside the orbit's settle: the suspension ends the orbit's gesture", () => {
    const rerender = mount(true);
    framesUntilRest(400);
    pressAndLetGo();
    rerender(<CameraRig dimensions={dimensions} smoothControls suspended />);
    rerender(<CameraRig dimensions={dimensions} smoothControls />);
    codeMoveAwayAndBack();
    act(() => { vi.advanceTimersByTime(DAMPING_SETTLE_FRAMES * 16 + 1); });
    framesUntilRest(400);
    expectOverviewPlaced(rerender);
  });

  /**
   * Code moves the view a metre aside and back (camera and aim together, so no angle or reach of the orbit's clamps it):
   * changes no person made, ending where the room opened it, so only a stale gesture could count them.
   */
  function codeMoveAwayAndBack(): void {
    const from = camera().position.clone();
    act(() => {
      camera().position.x += 1;
      controls().target.x += 1;
      controls().update();
      camera().position.x -= 1;
      controls().target.x -= 1;
      controls().update();
    });
    expect(camera().position.distanceTo(from), "back where the room opened it").toBeLessThan(1e-9);
  }

  it("places the overview after a press let go, its settle over, and a later code move away and back: the orbit's gesture ends with its settle", () => {
    const rerender = mount(true);
    framesUntilRest(400);
    pressAndLetGo();
    act(() => { vi.advanceTimersByTime(DAMPING_SETTLE_FRAMES * 16 + 1); });
    expect(useCockpitStore.getState().cameraInteractionActive, "the settle is over").toBe(false);
    codeMoveAwayAndBack();
    framesUntilRest(400);
    expectOverviewPlaced(rerender);
  });

  it("leaves a camera that something other than a person or a glide moved since the room opened: where it stands counts alone", () => {
    const rerender = mount(true);
    framesUntilRest(400);
    // The hall's stage, Flow's ease or the minimap's focus: none of them a person's move or a glide.
    act(() => {
      camera().position.x += 1;
      controls().target.x += 1;
      controls().update();
    });
    framesUntilRest(400);
    const at = camera().position.clone();
    const given = overviewReach();
    failCapture(rerender);
    expect(camera().position.distanceTo(at), "it was moved: it stays").toBeLessThan(1e-9);
    expectReachGiven(given);
  });

  it("keeps the view a person just chose though its glide moved nothing: every glide is a person's command", () => {
    const rerender = mount(true);
    framesUntilRest(400);
    // Room pressed while the camera already stands at Room: the overview would cut away from the view just chosen.
    glideTo(hopFromHere("here", 0, 0));
    const at = camera().position.clone();
    const given = overviewReach();
    failCapture(rerender);
    expect(camera().position.distanceTo(at), "the view just chosen stays").toBeLessThan(1e-9);
    expectReachGiven(given);
  });

  /** The next room: when it arrives while Walk holds the camera its opening is skipped, so only a move since it arrived counts. */
  const NEXT = { width: 12, length: 9, height: 4 };
  /** Where the next room's overview looks: its centre, a quarter of its height up. */
  const NEXT_AIM = new Vector3(0, NEXT.height * 0.25, 0);

  function arriveUnderWalk(rerender: (ui: ReactElement) => void): void {
    act(() => { useCockpitStore.getState().setWalkMode(true); });
    rerender(<CameraRig dimensions={NEXT} smoothControls />);
    act(() => { useCockpitStore.getState().setWalkMode(false); });
    framesUntilRest(400);
  }

  /** The next room's capture fails, past every timer and well past a wheel's hold. */
  function failNextRoomLater(rerender: (ui: ReactElement) => void): void {
    act(() => { vi.advanceTimersByTime(1_000); });
    const later = performance.now() + 1_000;
    const clock = vi.spyOn(performance, "now").mockImplementation(() => later);
    try {
      rerender(<CameraRig dimensions={NEXT} smoothControls captureUnavailableKey="next-room:failed" />);
    } finally {
      clock.mockRestore();
    }
  }

  it("places the overview for a room that arrives inside a drag's settle: its own opening is no person's move", () => {
    const rerender = mount(true);
    framesUntilRest(400);
    mouseDrag(MIDDLE, -120, 0, 6);
    act(() => { window.dispatchEvent(pointer("pointerup", { ...MIDDLE, buttons: 0 }, 680, 500)); });
    coastOut();
    expect(useCockpitStore.getState().cameraInteractionActive, "the drag still settles").toBe(true);
    rerender(<CameraRig dimensions={NEXT} smoothControls />);
    const opening = camera().position.clone();
    coastOut();
    failNextRoomLater(rerender);
    expect(controls().target.distanceTo(NEXT_AIM), "the overview is placed").toBeLessThan(1e-9);
    expect(camera().position.distanceTo(opening), "the camera left the opening for it").toBeGreaterThan(1);
  });

  it("places the overview after a wheel turned at the zoom's furthest reach, which moves nothing: the wheel counts only when it moves the camera", () => {
    const rerender = mount(true);
    framesUntilRest(400);
    arriveUnderWalk(rerender);
    // Out at the next room's furthest reach, placed there: no person's move, and no opening to compare with.
    act(() => {
      const away = camera().position.clone().sub(controls().target).normalize();
      camera().position.copy(controls().target).addScaledVector(away, controls().maxDistance);
      controls().update();
    });
    framesUntilRest(400);
    const stood = camera().position.clone();
    for (let tick = 0; tick < 3; tick++) act(() => { canvas().dispatchEvent(new WheelEvent("wheel", { deltaY: 120, bubbles: true, cancelable: true })); });
    coastOut();
    expect(camera().position.distanceTo(stood), "held at the furthest reach").toBeLessThan(1e-9);
    failNextRoomLater(rerender);
    expect(controls().target.distanceTo(NEXT_AIM), "the overview is placed").toBeLessThan(1e-9);
  });

  it("places the overview after an arrow held against a bound the view stands beyond, which moves nothing: the arrow pan counts only when it moves the view", () => {
    const rerender = mount(true);
    framesUntilRest(400);
    // Far beyond the next room's bounds, on the side ArrowRight pans towards (along forward x up).
    const forward = new Vector3();
    camera().getWorldDirection(forward);
    const shift = new Vector3(Math.sign(-forward.z) * 40, 0, Math.sign(forward.x) * 40);
    act(() => {
      camera().position.add(shift);
      controls().target.add(shift);
      controls().update();
    });
    framesUntilRest(400);
    arriveUnderWalk(rerender);
    const stood = controls().target.clone();
    pressArrow("ArrowRight", 12);
    coastOut();
    expect(controls().target.distanceTo(stood), "held still on the bound it stands beyond").toBeLessThan(1e-9);
    failNextRoomLater(rerender);
    expect(controls().target.distanceTo(NEXT_AIM), "the overview is placed").toBeLessThan(1e-9);
  });

  it("leaves a camera a finger turned once the touch arbiter handed it the orbit: the arbiter's orbit is a person's move", () => {
    const rerender = mount(true);
    framesUntilRest(400);
    arriveUnderWalk(rerender);
    const FINGER: PointerInit = { pointerId: 9, pointerType: "touch", button: 0, buttons: 1 };
    act(() => { useTouchGestureStore.setState({ mode: "pending" }); });
    act(() => { canvas().dispatchEvent(pointer("pointerdown", FINGER, 700, 500)); });
    try {
      expect(useCockpitStore.getState().cameraInteractionActive, "the arbiter holds the finger").toBe(false);
      // The finger turns out to be looking round: the arbiter hands the orbit over, and it turns as the finger moves.
      act(() => { useTouchGestureStore.setState({ mode: "orbit" }); });
      for (let step = 1; step <= 6; step++) {
        act(() => { document.dispatchEvent(pointer("pointermove", FINGER, 700 - step * 20, 500)); });
        frame();
      }
    } finally {
      act(() => {
        document.dispatchEvent(pointer("pointerup", { ...FINGER, buttons: 0 }, 580, 500));
        window.dispatchEvent(pointer("pointerup", { ...FINGER, buttons: 0 }, 580, 500));
      });
      act(() => { useTouchGestureStore.setState({ mode: "idle" }); });
    }
    coastOut();
    const at = camera().position.clone();
    failNextRoomLater(rerender);
    expect(camera().position.distanceTo(at), "the finger turned it: it stays").toBeLessThan(1e-9);
  });

  it("places the overview after a person's-eye view held through a finger's look and a room's arrival is left: an orbit the controls could not carry out is no person's move", () => {
    const rerender = mount(true);
    framesUntilRest(400);
    // A saved viewpoint: the person's-eye view takes the camera, and the orbit is off.
    chooseSavedView({ ...hopFromHere("eye"), kind: "reference" });
    for (let index = 0; index < 600 && useBookmarkStore.getState().transition !== null; index++) frame();
    framesUntilRest(400);
    expect(controls().enabled, "the person's-eye view has the camera: the orbit is off").toBe(false);
    // A finger looks round there: the arbiter hands it the orbit, which the controls, off, never see start or end.
    const FINGER: PointerInit = { pointerId: 9, pointerType: "touch", button: 0, buttons: 1 };
    act(() => { useTouchGestureStore.setState({ mode: "pending" }); });
    act(() => { canvas().dispatchEvent(pointer("pointerdown", FINGER, 700, 500)); });
    act(() => { useTouchGestureStore.setState({ mode: "orbit" }); });
    act(() => { window.dispatchEvent(pointer("pointerup", { ...FINGER, buttons: 0 }, 700, 500)); });
    act(() => { useTouchGestureStore.setState({ mode: "idle" }); });
    // The planner's scene lets its interaction flag go a moment after the lift.
    act(() => { useCockpitStore.getState().setCameraInteractionActive(false); });
    // The next room arrives while the person's-eye view still holds the camera, and Escape then leaves that view.
    rerender(<CameraRig dimensions={NEXT} smoothControls />);
    act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true })); });
    expect(useBookmarkStore.getState().activeReferenceId, "Escape left the person's-eye view").toBeNull();
    framesUntilRest(400);
    failNextRoomLater(rerender);
    expect(controls().target.distanceTo(NEXT_AIM), "the overview is placed").toBeLessThan(1e-9);
  });

  const RESTING: PointerInit = { pointerId: 9, pointerType: "touch", button: 0, buttons: 1 };

  /** A saved viewpoint flown into: the person's-eye view takes the camera, and the orbit is off. */
  function intoTheEyeView(id: string): void {
    chooseSavedView({ ...hopFromHere(id), kind: "reference" });
    for (let index = 0; index < 600 && useBookmarkStore.getState().transition !== null; index++) frame();
    framesUntilRest(400);
    expect(controls().enabled, "the person's-eye view has the camera: the orbit is off").toBe(false);
  }

  function pressEscape(): void {
    act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true })); });
    expect(useBookmarkStore.getState().activeReferenceId, "Escape left the person's-eye view").toBeNull();
  }

  /** A finger lands on the room and rests there: the touch arbiter holds it, as it may yet place, lift or tap. */
  function fingerLands(): void {
    act(() => { useTouchGestureStore.setState({ mode: "pending" }); });
    act(() => { canvas().dispatchEvent(pointer("pointerdown", RESTING, 700, 500)); });
  }

  /** The finger turns out to be looking round, and lifts: the planner's scene lets its interaction flag go after. */
  function handedTheOrbitAndLifted(): void {
    act(() => { useTouchGestureStore.setState({ mode: "orbit" }); });
    act(() => {
      document.dispatchEvent(pointer("pointerup", { ...RESTING, buttons: 0 }, 700, 500));
      window.dispatchEvent(pointer("pointerup", { ...RESTING, buttons: 0 }, 700, 500));
    });
    act(() => { useTouchGestureStore.setState({ mode: "idle" }); });
    act(() => { useCockpitStore.getState().setCameraInteractionActive(false); });
  }

  /** The next room arrives while the person's-eye view holds the camera, and Escape then leaves that view. */
  function nextRoomUnderTheEyeView(rerender: (ui: ReactElement) => void): void {
    rerender(<CameraRig dimensions={NEXT} smoothControls />);
    pressEscape();
    framesUntilRest(400);
  }

  it("places the overview after a finger that landed in the person's-eye view is handed the orbit once Escape gave it back: the controls never took that finger", () => {
    const rerender = mount(true);
    framesUntilRest(400);
    intoTheEyeView("eye");
    fingerLands();
    // Escape, on a keyboard beside the screen, gives the orbit back under the resting finger.
    pressEscape();
    expect(controls().enabled, "the orbit is back on").toBe(true);
    handedTheOrbitAndLifted();
    act(() => { vi.advanceTimersByTime(DAMPING_SETTLE_FRAMES * 16 + 1); });
    framesUntilRest(400);
    // Later, the person's-eye view again.
    intoTheEyeView("eye-later");
    nextRoomUnderTheEyeView(rerender);
    failNextRoomLater(rerender);
    expect(controls().target.distanceTo(NEXT_AIM), "the overview is placed").toBeLessThan(1e-9);
  });

  it("places the overview after a finger the controls never took is handed the orbit inside an earlier orbit's settle: that settle still ends the earlier gesture", () => {
    const rerender = mount(true);
    framesUntilRest(400);
    pressAndLetGo();
    // Inside the settle, a saved viewpoint is chosen, and a finger lands on its glide, which has the orbit off.
    chooseSavedView({ ...hopFromHere("eye"), kind: "reference" });
    frame();
    expect(controls().enabled, "the glide has the orbit off").toBe(false);
    fingerLands();
    handedTheOrbitAndLifted();
    act(() => { vi.advanceTimersByTime(DAMPING_SETTLE_FRAMES * 16 + 1); });
    for (let index = 0; index < 600 && useBookmarkStore.getState().transition !== null; index++) frame();
    framesUntilRest(400);
    expect(useBookmarkStore.getState().activeReferenceId, "the glide landed in the person's-eye view").not.toBeNull();
    nextRoomUnderTheEyeView(rerender);
    failNextRoomLater(rerender);
    expect(controls().target.distanceTo(NEXT_AIM), "the overview is placed").toBeLessThan(1e-9);
  });

  it("leaves a camera a finger turned after a tour gave the orbit back: the controls took that finger as it landed, so its hand-over during the tour is the orbit's gesture", () => {
    const rerender = mount(true);
    framesUntilRest(400);
    arriveUnderWalk(rerender);
    fingerLands();
    try {
      // Present, pressed with the other hand, plays a tour: the orbit is off, and the arbiter hands the finger over.
      act(() => { useBookmarkStore.getState().startTour(buildShowcaseTour(NEXT)); });
      frame();
      expect(controls().enabled, "the tour has the orbit off").toBe(false);
      act(() => { useTouchGestureStore.setState({ mode: "orbit" }); });
      // The tour ends and gives the orbit back under the finger, which then turns the view.
      const tour = useBookmarkStore.getState().tour;
      if (tour === null) throw new Error("the tour is playing");
      act(() => { useBookmarkStore.setState({ tour: advanceCameraTour(tour, tour.totalSec) }); });
      frame();
      expect(useBookmarkStore.getState().tour, "the tour ended").toBeNull();
      expect(controls().enabled, "the orbit is back on").toBe(true);
      for (let step = 1; step <= 6; step++) {
        act(() => { document.dispatchEvent(pointer("pointermove", RESTING, 700 - step * 20, 500)); });
        frame();
      }
    } finally {
      act(() => {
        document.dispatchEvent(pointer("pointerup", { ...RESTING, buttons: 0 }, 580, 500));
        window.dispatchEvent(pointer("pointerup", { ...RESTING, buttons: 0 }, 580, 500));
      });
      act(() => { useTouchGestureStore.setState({ mode: "idle" }); });
    }
    coastOut();
    const at = camera().position.clone();
    failNextRoomLater(rerender);
    expect(camera().position.distanceTo(at), "the finger turned it: it stays").toBeLessThan(1e-9);
  });

  it("after Walk's exit, places the overview though the view was moved before Walk began", () => {
    const rerender = mount(true);
    mouseDrag(MIDDLE, -120, 0, 6);
    act(() => { window.dispatchEvent(pointer("pointerup", { ...MIDDLE, buttons: 0 }, 680, 500)); });
    coastOut();
    act(() => { vi.advanceTimersByTime(DAMPING_SETTLE_FRAMES * 16 + 1); });
    act(() => { useCockpitStore.getState().setWalkMode(true); });
    failCapture(rerender);
    expect(useCockpitStore.getState().walkMode, "the failure ends Walk").toBe(false);
    expect(controls().target.distanceTo(OVERVIEW_AIM), "and the camera is on the overview").toBeLessThan(1e-9);
  });

  it("for a room opened while the last room's coast still ran, places the overview: the opening ends that coast", () => {
    const rerender = mount(true);
    mouseDrag(MIDDLE, -120, 0, 6);
    act(() => { window.dispatchEvent(pointer("pointerup", { ...MIDDLE, buttons: 0 }, 680, 500)); });
    // framesUntilRest stops at the controls' 1 mm report: the coast's last fraction is still to come.
    framesUntilRest(400);
    act(() => { vi.advanceTimersByTime(DAMPING_SETTLE_FRAMES * 16 + 1); });
    const next = { width: 12, length: 9, height: 4 };
    rerender(<CameraRig dimensions={next} smoothControls />);
    framesUntilRest(400);
    coastOut();
    rerender(<CameraRig dimensions={next} smoothControls captureUnavailableKey="next-room:failed" />);
    expect(controls().target.distanceTo(new Vector3(0, next.height * 0.25, 0)), "the new room's overview").toBeLessThan(1e-9);
  });

  it("for a room whose capture fails as it opens, places the overview though the last room's view was moved", () => {
    const rerender = mount(true);
    mouseDrag(MIDDLE, -120, 0, 6);
    act(() => { window.dispatchEvent(pointer("pointerup", { ...MIDDLE, buttons: 0 }, 680, 500)); });
    framesUntilRest(400);
    act(() => { vi.advanceTimersByTime(DAMPING_SETTLE_FRAMES * 16 + 1); });
    const next = { width: 12, length: 9, height: 4 };
    rerender(<CameraRig dimensions={next} smoothControls captureUnavailableKey="next-room:failed" />);
    expect(useBookmarkStore.getState().transition, "no glide").toBeNull();
    expect(controls().target.distanceTo(new Vector3(0, next.height * 0.25, 0)), "the new room's overview").toBeLessThan(1e-9);
  });

  it("after Walk's exit, places the overview even with a hand on the view: the exit has already cut the view", () => {
    const rerender = mount(true);
    act(() => { useCockpitStore.getState().setWalkMode(true); });
    act(() => { canvas().dispatchEvent(pointer("pointerdown", MIDDLE, 200, 420)); });
    failCapture(rerender);
    expect(useCockpitStore.getState().walkMode, "the failure ends Walk").toBe(false);
    expect(controls().target.distanceTo(OVERVIEW_AIM), "and the camera is on the overview").toBeLessThan(1e-9);
    act(() => { window.dispatchEvent(pointer("pointerup", { ...MIDDLE, buttons: 0 }, 200, 420)); });
  });
});
