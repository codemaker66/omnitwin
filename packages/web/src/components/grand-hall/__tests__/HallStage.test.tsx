import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import { StrictMode, useLayoutEffect } from "react";
import { MOUSE, PerspectiveCamera, Vector3 } from "three";
import { OrbitControls } from "three-stdlib";
import { MAX_POLAR_ANGLE, MIN_POLAR_ANGLE } from "../../../lib/camera-rig.js";
import { lensShift } from "../../../lib/lens-shift.js";
import { registerKeyBindings } from "../../../lib/planner-keys.js";
import { useBookmarkStore } from "../../../stores/bookmark-store.js";
import { useCatalogueStore } from "../../../stores/catalogue-store.js";
import { useCockpitStore } from "../../../stores/cockpit-store.js";
import { useHallViewStore } from "../../../stores/hall-view-store.js";
import { hallStageFraming, mixLens, stageLens, type HallStageFraming } from "../hall-stage.js";

type Frame = (state: unknown, delta: number) => void;
interface Scene {
  camera: PerspectiveCamera;
  controls: OrbitControls;
  gl: { domElement: HTMLCanvasElement };
  invalidate: () => void;
  size: { width: number; height: number };
}
const three = vi.hoisted(() => ({ state: null as unknown, frames: [] as { current: unknown }[] }));
vi.mock("@react-three/fiber", async () => {
  const { useEffect, useRef } = await import("react");
  return {
    useThree: (select: (state: unknown) => unknown) => select(three.state),
    // As the renderer calls them: each mounted part's latest callback, in the order they mounted, until it unmounts.
    useFrame: (callback: unknown) => {
      const latest = useRef(callback);
      latest.current = callback;
      useEffect(() => {
        three.frames.push(latest);
        return () => {
          const at = three.frames.indexOf(latest);
          if (at >= 0) three.frames.splice(at, 1);
        };
      }, []);
    },
  };
});
const { HallStage } = await import("../HallStage.js");
const { HallViewHand, hallViewHandOn } = await import("../HallViewHand.js");
const { HALL_VIEW_POSES } = await import("../HallViewDirector.js");

const SKY = 48;
const [WIDTH, HEIGHT] = [1440, 748];

function scene(): Scene { return three.state as Scene; }
function frame(delta = 1 / 60): void { act(() => { for (const one of [...three.frames]) (one.current as Frame)(null, delta); }); }

function stage(): HallStageFraming {
  const framing = hallStageFraming(WIDTH, HEIGHT, SKY);
  if (framing === null) throw new Error("no stage");
  return framing;
}

/** How far below level the camera looks, radians. */
function pitch(camera: PerspectiveCamera): number {
  return -Math.asin(camera.getWorldDirection(new Vector3()).y);
}

function expectAt(point: Vector3, at: readonly [number, number, number]): void {
  expect(point.x).toBeCloseTo(at[0], 6);
  expect(point.y).toBeCloseTo(at[1], 6);
  expect(point.z).toBeCloseTo(at[2], 6);
}

/** One event of a mouse button on the room (or on `target`), as a browser sends it. */
function pointer(type: string, init: PointerEventInit, target: EventTarget = scene().gl.domElement): void {
  act(() => { target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, pointerType: "mouse", ...init })); });
}

/** Lets go of the stage with a wheel, then glides back to it as the director sends the camera, and lands. */
function landOnTheStage(): void {
  const { camera, controls, gl } = scene();
  const framing = stage();
  act(() => { gl.domElement.dispatchEvent(new WheelEvent("wheel", { bubbles: true })); });
  act(() => {
    useHallViewStore.setState({ activePreset: "room" });
    useHallViewStore.getState().setStagePhase("arriving");
    useBookmarkStore.getState().startTransition(
      { id: "hall-view-room", name: "Room", position: framing.position, target: framing.freeTarget, kind: "default" },
      [camera.position.x, camera.position.y, camera.position.z], [controls.target.x, controls.target.y, controls.target.z],
    );
  });
  act(() => { useBookmarkStore.setState({ transition: null }); });
}

beforeEach(() => {
  const canvas = document.createElement("canvas");
  // The orbit turns by a drag's share of the canvas's height.
  Object.defineProperties(canvas, { clientWidth: { value: WIDTH }, clientHeight: { value: HEIGHT } });
  document.body.append(canvas);
  const camera = new PerspectiveCamera(55, WIDTH / HEIGHT, 0.1, 200);
  // Where the rig opens the Grand Hall, and with its limits.
  camera.position.set(...HALL_VIEW_POSES.room.position);
  const controls = new OrbitControls(camera, canvas);
  controls.target.set(...HALL_VIEW_POSES.room.target);
  controls.minPolarAngle = MIN_POLAR_ANGLE;
  controls.maxPolarAngle = MAX_POLAR_ANGLE;
  controls.minDistance = 1.5;
  controls.maxDistance = 33.8;
  controls.enableDamping = true;
  // The rig zooms by its own wheel; the orbit's is off but for a pinch.
  controls.enableZoom = false;
  // The rig's buttons: the left selects, the middle slides the camera and the right turns it.
  controls.mouseButtons = { LEFT: -1 as MOUSE, MIDDLE: MOUSE.PAN, RIGHT: MOUSE.ROTATE };
  controls.update();
  three.state = { camera, controls, gl: { domElement: canvas }, invalidate: () => undefined, size: { width: WIDTH, height: HEIGHT } } satisfies Scene;
  // A test that failed part-way leaves no frame callback behind for the next.
  three.frames.length = 0;
  useCockpitStore.getState().reset();
  useBookmarkStore.setState({ transition: null, pendingNavigationId: null, activeReferenceId: null, tour: null });
  useCatalogueStore.setState({ dragActive: false });
  useHallViewStore.setState({ viewRequest: null, activePreset: "room", stage: { skyPx: SKY }, stagePhase: "off" });
});

afterEach(() => {
  cleanup();
  scene().controls.dispose();
  scene().gl.domElement.remove();
  useHallViewStore.setState({ stage: null, stagePhase: "off", stagePoses: null, activePreset: "room" });
});

describe("the stage's hold on the camera", () => {
  it("opens the planner on the stage: level, through the fallen lens, and says so", () => {
    render(<HallStage />);
    const { camera, controls } = scene();
    const framing = stage();
    expectAt(camera.position, framing.position);
    expectAt(controls.target, framing.heldTarget);
    expect(pitch(camera)).toBeCloseTo(0, 9);
    const lens = stageLens(framing, 0);
    expect(camera.fov).toBeCloseTo(lens.fov, 9);
    expect(lensShift(camera).y).toBeCloseTo(lens.shiftY, 9);
    expect(lens.shiftY).toBeGreaterThan(0.3);
    expect(useHallViewStore.getState().stagePhase).toBe("held");
  });

  it("says where its camera stands for Room and for Plan, for the views' director to send it there", () => {
    render(<HallStage />);
    const framing = stage();
    expect(useHallViewStore.getState().stagePoses).toEqual({
      room: { position: framing.position, target: framing.freeTarget },
      plan: { position: framing.plan.position, target: framing.plan.target },
    });
  });

  it("stays level through the orbit's own settling, whose limit stops short of level", () => {
    render(<HallStage />);
    const { camera, controls } = scene();
    for (let step = 0; step < 30; step++) controls.update();
    frame();
    expectAt(camera.position, stage().position);
    expect(pitch(camera)).toBeCloseTo(0, 9);
    expect(useHallViewStore.getState().stagePhase).toBe("held");
  });

  it("lets go at a wheel on the room: the same camera, tilted at the middle of the floor, and no view is the view", () => {
    render(<HallStage />);
    const { camera, controls, gl } = scene();
    const framing = stage();
    act(() => { gl.domElement.dispatchEvent(new WheelEvent("wheel", { bubbles: true, deltaY: -100 })); });
    expectAt(camera.position, framing.position);
    expectAt(controls.target, framing.freeTarget);
    expect(pitch(camera)).toBeCloseTo(framing.freePitch, 6);
    const lens = stageLens(framing, framing.freePitch);
    expect(camera.fov).toBeCloseTo(lens.fov, 9);
    expect(lensShift(camera).y).toBeCloseTo(lens.shiftY, 9);
    expect(controls.maxPolarAngle).toBe(MAX_POLAR_ANGLE);
    expect(useHallViewStore.getState().stagePhase).toBe("off");
    expect(useHallViewStore.getState().activePreset).toBeNull();
  });

  it("lets go at a drag that turns the camera, not at a press that selects or a right click that puts a card down", () => {
    render(<HallStage />);
    const { camera, controls, gl } = scene();
    const framing = stage();
    // What reaches the room's own listeners (the orbit's among them) of each move: they hear after the window's capture.
    const heard: number[] = [];
    const hear = (event: Event): void => { if (event instanceof PointerEvent) heard.push(event.clientX); };
    gl.domElement.addEventListener("pointermove", hear);

    // The left button selects, however far it travels.
    pointer("pointerdown", { button: 0, buttons: 1, clientX: 400, clientY: 300 });
    pointer("pointermove", { buttons: 1, clientX: 460, clientY: 300 });
    pointer("pointerup", { button: 0, clientX: 460, clientY: 300 });
    frame();
    expect(useHallViewStore.getState().stagePhase).toBe("held");
    expect(heard).toEqual([460]);

    // A right click, with the small shake of a hand: it puts the card in hand down, and the picture does not stir.
    pointer("pointerdown", { button: 2, buttons: 2, clientX: 400, clientY: 300 });
    pointer("pointermove", { buttons: 2, clientX: 403, clientY: 301 });
    pointer("pointerup", { button: 2, clientX: 403, clientY: 301 });
    frame();
    expect(useHallViewStore.getState().stagePhase).toBe("held");
    expect(useHallViewStore.getState().activePreset).toBe("room");
    expectAt(camera.position, framing.position);
    expect(pitch(camera)).toBeCloseTo(0, 9);
    // The orbit never heard the shake, so it turned nothing.
    expect(heard).toEqual([460]);

    // A drag elsewhere on the page is not on the room.
    pointer("pointerdown", { button: 2, buttons: 2, clientX: 400, clientY: 300 }, document.body);
    pointer("pointermove", { buttons: 2, clientX: 460, clientY: 300 }, document.body);
    pointer("pointerup", { button: 2, clientX: 460, clientY: 300 }, document.body);
    expect(useHallViewStore.getState().stagePhase).toBe("held");

    // A right drag turns the camera: the stage lets go as it becomes one, and the orbit takes the drag from there.
    pointer("pointerdown", { button: 2, buttons: 2, clientX: 400, clientY: 300 });
    pointer("pointermove", { buttons: 2, clientX: 402, clientY: 300 });
    expect(useHallViewStore.getState().stagePhase).toBe("held");
    pointer("pointermove", { buttons: 2, clientX: 430, clientY: 300 });
    expect(useHallViewStore.getState().stagePhase).toBe("off");
    expect(useHallViewStore.getState().activePreset).toBeNull();
    expect(heard).toEqual([460, 430]);
    // An ordinary orbit about the middle of the floor, turned by the drag.
    expectAt(controls.target, framing.freeTarget);
    expect(Math.abs(camera.position.x)).toBeGreaterThan(0.1);
    pointer("pointerup", { button: 2, clientX: 430, clientY: 300 });
    gl.domElement.removeEventListener("pointermove", hear);
  });

  it("forgets a press whose release it never heard, so a pointer coming back over the room is not a drag", () => {
    render(<HallStage />);
    pointer("pointerdown", { button: 2, buttons: 2, clientX: 400, clientY: 300 });
    // Released outside the window: the next move arrives with no button down.
    pointer("pointermove", { buttons: 0, clientX: 600, clientY: 300 });
    pointer("pointermove", { buttons: 0, clientX: 700, clientY: 300 });
    expect(useHallViewStore.getState().stagePhase).toBe("held");
  });

  it("lets go while it is still squaring up on the same picture: the camera is aimed at the floor again", () => {
    render(<HallStage />);
    const { camera, controls, gl } = scene();
    const framing = stage();
    landOnTheStage();
    frame();
    frame();
    frame();
    // Part-way level.
    expect(useHallViewStore.getState().stagePhase).toBe("arriving");
    expect(pitch(camera)).toBeGreaterThan(0.01);
    expect(pitch(camera)).toBeLessThan(framing.freePitch - 0.01);
    act(() => { gl.domElement.dispatchEvent(new WheelEvent("wheel", { bubbles: true })); });
    // Tilted at the middle of the floor through the tilted camera's lens: the picture it was showing.
    expectAt(camera.position, framing.position);
    expectAt(controls.target, framing.freeTarget);
    expect(pitch(camera)).toBeCloseTo(framing.freePitch, 6);
    const lens = stageLens(framing, framing.freePitch);
    expect(camera.fov).toBeCloseTo(lens.fov, 9);
    expect(lensShift(camera).y).toBeCloseTo(lens.shiftY, 9);
    expect(controls.maxPolarAngle).toBe(MAX_POLAR_ANGLE);
    expect(useHallViewStore.getState().stagePhase).toBe("off");
  });

  it("takes back the word that it is arriving when no glide is, so Room can be asked for again", () => {
    render(<HallStage />);
    const { gl } = scene();
    act(() => { gl.domElement.dispatchEvent(new WheelEvent("wheel", { bubbles: true })); });
    // Said by the director for a glide this never heard begin.
    act(() => { useHallViewStore.getState().setStagePhase("arriving"); });
    frame();
    expect(useHallViewStore.getState().stagePhase).toBe("off");
  });

  it("drops a glide's lens when the canvas no longer holds a stage", () => {
    const view = render(<HallStage />);
    const { camera, controls, gl } = scene();
    const framing = stage();
    act(() => { gl.domElement.dispatchEvent(new WheelEvent("wheel", { bubbles: true })); });
    camera.position.set(4, 9, 12);
    controls.update();
    act(() => {
      useHallViewStore.getState().setStagePhase("arriving");
      useBookmarkStore.getState().startTransition(
        { id: "hall-view-room", name: "Room", position: framing.position, target: framing.freeTarget, kind: "default" },
        [4, 9, 12], [0, 0, 0],
      );
    });
    // The window is stood on its end while the camera is on its way.
    scene().size = { width: 390, height: 560 };
    view.rerender(<HallStage />);
    camera.position.set(2, 10, 14);
    frame();
    expect(camera.fov).toBe(55);
    expect(lensShift(camera)).toEqual({ x: 0, y: 0 });
    expect(useHallViewStore.getState().stagePhase).toBe("off");
  });

  it("lets go when the director leaves for another view, before the glide reads where it starts", () => {
    render(<HallStage />);
    const { controls } = scene();
    act(() => { useHallViewStore.getState().setStagePhase("off"); });
    expectAt(controls.target, stage().freeTarget);
    expect(controls.maxPolarAngle).toBe(MAX_POLAR_ANGLE);
    // The named view is the director's to change, not the stage's.
    expect(useHallViewStore.getState().activePreset).toBe("room");
  });

  it("lets go, keeping the move, when the arrow keys pan the camera and what it looks at", () => {
    render(<HallStage />);
    const { camera, controls } = scene();
    const framing = stage();
    camera.position.x += 1.5;
    controls.target.x += 1.5;
    frame();
    expectAt(controls.target, [framing.freeTarget[0] + 1.5, framing.freeTarget[1], framing.freeTarget[2]]);
    expectAt(camera.position, [framing.position[0] + 1.5, framing.position[1], framing.position[2]]);
    expect(useHallViewStore.getState().stagePhase).toBe("off");
    expect(useHallViewStore.getState().activePreset).toBeNull();
  });

  it("carries the lens with a glide, lands tilted, then squares the camera up", () => {
    render(<HallStage />);
    const { camera, controls, gl } = scene();
    const framing = stage();
    // Away to Plan, as the director sends it.
    act(() => {
      useHallViewStore.setState({ activePreset: "plan" });
      useHallViewStore.getState().setStagePhase("off");
      useBookmarkStore.getState().startTransition(
        { id: "hall-view-plan", name: "Plan", position: framing.plan.position, target: framing.plan.target, kind: "default" },
        [camera.position.x, camera.position.y, camera.position.z], [controls.target.x, controls.target.y, controls.target.z],
      );
    });
    const free = stageLens(framing, framing.freePitch);
    // Half way there, the lens is half way too.
    camera.position.set(framing.position[0], (framing.position[1] + framing.plan.position[1]) / 2, (framing.position[2] + framing.plan.position[2]) / 2);
    frame();
    const halfway = mixLens(free, framing.plan.lens, 0.5);
    expect(camera.fov).toBeCloseTo(halfway.fov, 6);
    expect(lensShift(camera).y).toBeCloseTo(halfway.shiftY, 6);
    // Landed: Plan's own lens.
    camera.position.set(...framing.plan.position);
    controls.target.set(...framing.plan.target);
    act(() => { useBookmarkStore.setState({ transition: null }); });
    frame();
    expect(camera.fov).toBeCloseTo(framing.plan.lens.fov, 9);
    expect(lensShift(camera).y).toBeCloseTo(framing.plan.lens.shiftY, 9);

    // Back to the stage.
    act(() => {
      useHallViewStore.setState({ activePreset: "room" });
      useHallViewStore.getState().setStagePhase("arriving");
      useBookmarkStore.getState().startTransition(
        { id: "hall-view-room", name: "Room", position: framing.position, target: framing.freeTarget, kind: "default" },
        [camera.position.x, camera.position.y, camera.position.z], [controls.target.x, controls.target.y, controls.target.z],
      );
    });
    camera.position.set(...framing.position);
    controls.target.set(...framing.freeTarget);
    controls.update();
    act(() => { useBookmarkStore.setState({ transition: null }); });
    frame();
    // Squaring up: between tilted and level, still on its way.
    expect(useHallViewStore.getState().stagePhase).toBe("arriving");
    expect(pitch(camera)).toBeGreaterThan(0);
    expect(pitch(camera)).toBeLessThan(framing.freePitch);
    for (let step = 0; step < 90 && useHallViewStore.getState().stagePhase !== "held"; step++) frame();
    expect(useHallViewStore.getState().stagePhase).toBe("held");
    expect(pitch(camera)).toBeCloseTo(0, 9);
    expectAt(controls.target, framing.heldTarget);
    expect(lensShift(camera).y).toBeCloseTo(stageLens(framing, 0).shiftY, 9);
    // A hand on the room while it squares up would have let it go; none came.
    expect(gl.domElement.isConnected).toBe(true);
  });

  it("gives up the stage when a hand stops the glide on its way", () => {
    render(<HallStage />);
    const { camera, controls, gl } = scene();
    const framing = stage();
    act(() => { gl.domElement.dispatchEvent(new WheelEvent("wheel", { bubbles: true })); });
    camera.position.set(4, 9, 12);
    controls.update();
    act(() => {
      useHallViewStore.getState().setStagePhase("arriving");
      useBookmarkStore.getState().startTransition(
        { id: "hall-view-room", name: "Room", position: framing.position, target: framing.freeTarget, kind: "default" },
        [4, 9, 12], [0, 0, 0],
      );
    });
    frame();
    // Stopped where it is (the rig clears the glide at a press on the room).
    act(() => { useBookmarkStore.setState({ transition: null }); });
    frame();
    expect(useHallViewStore.getState().stagePhase).toBe("off");
    expect(controls.maxPolarAngle).toBe(MAX_POLAR_ANGLE);
  });

  it("walks through the plain lens, and stands on the stage again when the walk hands back its place", () => {
    render(<HallStage />);
    const { camera, controls } = scene();
    const framing = stage();
    act(() => { useCockpitStore.getState().setWalkMode(true); });
    expect(camera.fov).toBe(55);
    expect(lensShift(camera)).toEqual({ x: 0, y: 0 });
    expect(useHallViewStore.getState().stagePhase).toBe("off");
    // The rig restores the orbit as the walk began; here, as the stage held it.
    act(() => { useCockpitStore.getState().setWalkMode(false); });
    camera.position.set(...framing.position);
    controls.target.set(...framing.heldTarget);
    frame();
    expect(useHallViewStore.getState().stagePhase).toBe("held");
    expect(lensShift(camera).y).toBeCloseTo(stageLens(framing, 0).shiftY, 9);
  });

  it("takes the rig's own opening for a new arrival in the room", () => {
    render(<HallStage />);
    const { camera, controls, gl } = scene();
    act(() => { gl.domElement.dispatchEvent(new WheelEvent("wheel", { bubbles: true })); });
    camera.position.set(...HALL_VIEW_POSES.room.position);
    controls.target.set(...HALL_VIEW_POSES.room.target);
    frame();
    expect(useHallViewStore.getState().stagePhase).toBe("held");
    expect(useHallViewStore.getState().activePreset).toBe("room");
    expectAt(camera.position, stage().position);
  });

  it("offers no stage on an upright canvas: an ordinary orbit through the plain lens", () => {
    scene().size = { width: 390, height: 560 };
    render(<HallStage />);
    const { camera, controls } = scene();
    expectAt(camera.position, HALL_VIEW_POSES.room.position);
    expect(camera.fov).toBe(55);
    expect(lensShift(camera)).toEqual({ x: 0, y: 0 });
    expect(controls.maxPolarAngle).toBe(MAX_POLAR_ANGLE);
    expect(useHallViewStore.getState().stagePhase).toBe("off");
    // No stage here, so the views are the ordinary ones.
    expect(useHallViewStore.getState().stagePoses).toBeNull();
  });

  it("stands in the rig's own Room view when the canvas can no longer hold the stage, and takes the stage again when it can", () => {
    const view = render(<HallStage />);
    const { camera, controls } = scene();
    expect(useHallViewStore.getState().stagePhase).toBe("held");
    // A tablet turned upright.
    scene().size = { width: 820, height: 984 };
    view.rerender(<HallStage />);
    expect(useHallViewStore.getState().stagePhase).toBe("off");
    expectAt(camera.position, HALL_VIEW_POSES.room.position);
    expectAt(controls.target, HALL_VIEW_POSES.room.target);
    expect(camera.fov).toBe(55);
    expect(lensShift(camera)).toEqual({ x: 0, y: 0 });
    expect(controls.maxPolarAngle).toBe(MAX_POLAR_ANGLE);
    // Room is still the view: nobody took hold of the camera.
    expect(useHallViewStore.getState().activePreset).toBe("room");
    // And turned back: the stage, level, at the next frame.
    scene().size = { width: WIDTH, height: HEIGHT };
    view.rerender(<HallStage />);
    frame();
    expect(useHallViewStore.getState().stagePhase).toBe("held");
    expectAt(camera.position, stage().position);
    expect(pitch(camera)).toBeCloseTo(0, 6);
  });

  it("leaves a camera a hand has moved where it is when the canvas can hold a stage again", () => {
    const view = render(<HallStage />);
    const { camera, controls, gl } = scene();
    scene().size = { width: 820, height: 984 };
    view.rerender(<HallStage />);
    // On the upright canvas a hand takes the camera somewhere of its own.
    act(() => { gl.domElement.dispatchEvent(new WheelEvent("wheel", { bubbles: true })); });
    camera.position.set(3, 9, 14);
    controls.target.set(1, 0, -2);
    controls.update();
    const left = camera.position.clone();
    scene().size = { width: WIDTH, height: HEIGHT };
    view.rerender(<HallStage />);
    frame();
    expect(useHallViewStore.getState().stagePhase).toBe("off");
    expect(useHallViewStore.getState().activePreset).toBeNull();
    expectAt(camera.position, [left.x, left.y, left.z]);
  });

  it("stands in the rig's Room view when a walk that began on the stage ends on a canvas that holds none", () => {
    const view = render(<HallStage />);
    const { camera, controls } = scene();
    const framing = stage();
    act(() => { useCockpitStore.getState().setWalkMode(true); });
    // The tablet is turned upright during the walk.
    scene().size = { width: 820, height: 984 };
    view.rerender(<HallStage />);
    // The rig restores the orbit as the walk began: the stage's own place, which is no view for this canvas.
    act(() => { useCockpitStore.getState().setWalkMode(false); });
    camera.position.set(...framing.position);
    controls.target.set(...framing.freeTarget);
    frame();
    expectAt(camera.position, HALL_VIEW_POSES.room.position);
    expectAt(controls.target, HALL_VIEW_POSES.room.target);
    expect(camera.fov).toBe(55);
    expect(useHallViewStore.getState().stagePhase).toBe("off");
    // Turned back, the stage is taken again from there.
    scene().size = { width: WIDTH, height: HEIGHT };
    view.rerender(<HallStage />);
    frame();
    expect(useHallViewStore.getState().stagePhase).toBe("held");
    expectAt(camera.position, framing.position);
  });

  it("leaves the camera where such a walk hands it back when that is not the stage's old place", () => {
    const view = render(<HallStage />);
    const { camera, controls } = scene();
    act(() => { useCockpitStore.getState().setWalkMode(true); });
    scene().size = { width: 820, height: 984 };
    view.rerender(<HallStage />);
    act(() => { useCockpitStore.getState().setWalkMode(false); });
    // A place of the rig's own choosing.
    camera.position.set(4, 3, 6);
    controls.target.set(0, 1.2, 0);
    frame();
    expectAt(camera.position, [4, 3, 6]);
    expectAt(controls.target, [0, 1.2, 0]);
  });

  it("hands back an ordinary orbit and the plain lens when the screen that asked for it leaves", () => {
    const view = render(<HallStage />);
    const { camera, controls } = scene();
    view.unmount();
    expect(camera.fov).toBe(55);
    expect(lensShift(camera)).toEqual({ x: 0, y: 0 });
    expect(Object.hasOwn(camera, "updateProjectionMatrix")).toBe(false);
    expect(controls.maxPolarAngle).toBe(MAX_POLAR_ANGLE);
    expectAt(controls.target, stage().freeTarget);
    expect(useHallViewStore.getState().stagePhase).toBe("off");
    expect(useHallViewStore.getState().stagePoses).toBeNull();
  });
});

describe("a hand that took the camera while the capture showed, before the hall was drawn (T-829)", () => {
  // The screen that asks for the stage watches the room's view from its opening (HallViewHand, PlannerScene). The stage
  // itself is drawn only with the modelled hall, which after a capture fails can be long after a hand took the camera.

  it("leaves a camera a hand is holding as the drawn hall appears: no stage, and Room is not the view", () => {
    render(<HallViewHand />);
    const { camera, controls } = scene();
    // The right button held on the room, the camera not yet turned.
    pointer("pointerdown", { button: 2, buttons: 2, clientX: 400, clientY: 300 });
    render(<HallStage />);
    expectAt(camera.position, HALL_VIEW_POSES.room.position);
    expectAt(controls.target, HALL_VIEW_POSES.room.target);
    expect(useHallViewStore.getState().stagePhase).toBe("off");
    expect(useHallViewStore.getState().activePreset).toBeNull();
    // Nor does a frame take the Room view while the hand is on it.
    frame();
    expectAt(camera.position, HALL_VIEW_POSES.room.position);
    expect(useHallViewStore.getState().stagePhase).toBe("off");
    pointer("pointerup", { button: 2, clientX: 400, clientY: 300 });
  });

  it("passes over its arrival for good: let go, the camera stays where the hand had it, and Room is still not the view", () => {
    render(<HallViewHand />);
    const { camera, controls } = scene();
    pointer("pointerdown", { button: 2, buttons: 2, clientX: 400, clientY: 300 });
    render(<HallStage />);
    // A right click with no drag: it put the card in hand down, and the camera never moved.
    pointer("pointerup", { button: 2, clientX: 400, clientY: 300 });
    frame();
    frame();
    expectAt(camera.position, HALL_VIEW_POSES.room.position);
    expectAt(controls.target, HALL_VIEW_POSES.room.target);
    expect(useHallViewStore.getState().stagePhase).toBe("off");
    expect(useHallViewStore.getState().activePreset).toBeNull();
  });

  it("takes a later arrival in the Room view, once the camera has left the one it passed over", () => {
    render(<HallViewHand />);
    const { camera, controls } = scene();
    pointer("pointerdown", { button: 2, buttons: 2, clientX: 400, clientY: 300 });
    render(<HallStage />);
    pointer("pointerup", { button: 2, clientX: 400, clientY: 300 });
    frame();
    // The camera leaves that view, and the rig opens the room on its Room view again, a new arrival.
    camera.position.set(3, 9, 14);
    controls.target.set(1, 0, -2);
    frame();
    camera.position.set(...HALL_VIEW_POSES.room.position);
    controls.target.set(...HALL_VIEW_POSES.room.target);
    frame();
    expectAt(camera.position, stage().position);
    expect(useHallViewStore.getState().stagePhase).toBe("held");
    expect(useHallViewStore.getState().activePreset).toBe("room");
  });

  it("passes over its arrival while an arrow key is held, whatever it drives (here a nudge: the camera has not moved)", () => {
    const unlisten = registerKeyBindings([{ keys: [{ code: "KeyX" }], run: () => undefined }]);
    try {
      render(<HallViewHand />);
      const { camera } = scene();
      act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { code: "ArrowLeft", key: "ArrowLeft", bubbles: true })); });
      render(<HallStage />);
      expectAt(camera.position, HALL_VIEW_POSES.room.position);
      expect(useHallViewStore.getState().stagePhase).toBe("off");
      expect(useHallViewStore.getState().activePreset).toBeNull();
      act(() => { window.dispatchEvent(new KeyboardEvent("keyup", { code: "ArrowLeft", key: "ArrowLeft", bubbles: true })); });
    } finally {
      unlisten();
    }
  });

  it("leaves a camera a person turned while the capture showed where they left it", () => {
    render(<HallViewHand />);
    const { camera } = scene();
    frame();
    // A right drag turns the camera (the orbit hears it), and is let go.
    pointer("pointerdown", { button: 2, buttons: 2, clientX: 400, clientY: 300 });
    pointer("pointermove", { buttons: 2, clientX: 460, clientY: 300 });
    frame();
    pointer("pointerup", { button: 2, clientX: 460, clientY: 300 });
    expect(useHallViewStore.getState().activePreset).toBeNull();
    const left = camera.position.clone();
    expect(left.distanceTo(new Vector3(...HALL_VIEW_POSES.room.position))).toBeGreaterThan(0.1);
    render(<HallStage />);
    expectAt(camera.position, [left.x, left.y, left.z]);
    expect(useHallViewStore.getState().stagePhase).toBe("off");
  });

  it("ends Room as the view when an arrow key pans the camera", () => {
    // The planner's keyboard owner listens while anything is registered with it, as the rig's own pan always is.
    const unlisten = registerKeyBindings([{ keys: [{ code: "KeyX" }], run: () => undefined }]);
    try {
      render(<HallViewHand />);
      const { camera, controls } = scene();
      frame();
      act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { code: "ArrowLeft", key: "ArrowLeft", bubbles: true })); });
      // The rig slides the camera and what it looks at together.
      camera.position.x -= 0.5;
      controls.target.x -= 0.5;
      frame();
      act(() => { window.dispatchEvent(new KeyboardEvent("keyup", { code: "ArrowLeft", key: "ArrowLeft", bubbles: true })); });
      expect(useHallViewStore.getState().activePreset).toBeNull();
    } finally {
      unlisten();
    }
  });

  it("keeps Room as the view through a move no hand made, as the rig's recovery from a failed capture: the stage takes the camera", () => {
    render(<HallViewHand />);
    const { camera, controls } = scene();
    frame();
    // The rig's overview of the drawn hall, put there with no hand on the view.
    camera.position.set(0, 16, 30);
    controls.target.set(0, 3, 0);
    controls.update();
    frame();
    expect(useHallViewStore.getState().activePreset).toBe("room");
    render(<HallStage />);
    expectAt(camera.position, stage().position);
    expect(useHallViewStore.getState().stagePhase).toBe("held");
  });

  it("keeps no press that only selects for its next frame: a click, then the rig's recovery, and the stage takes the camera", () => {
    render(<HallViewHand />);
    const { camera, controls } = scene();
    frame();
    // A left click selects (the rig's camera buttons are the middle and the right), and is let go before the next frame.
    pointer("pointerdown", { button: 0, buttons: 1, clientX: 400, clientY: 300 });
    pointer("pointerup", { button: 0, clientX: 400, clientY: 300 });
    // The rig's overview of the drawn hall, put there with no hand on the view.
    camera.position.set(0, 16, 30);
    controls.target.set(0, 3, 0);
    controls.update();
    frame();
    expect(useHallViewStore.getState().activePreset).toBe("room");
    render(<HallStage />);
    expectAt(camera.position, stage().position);
    expect(useHallViewStore.getState().stagePhase).toBe("held");
  });

  it("keeps no catalogue drag for its next frame: a piece carried in and set down, then the rig's recovery, and the stage takes the camera", () => {
    render(<HallViewHand />);
    const { camera, controls } = scene();
    frame();
    // A piece is carried in from the catalogue and set down between two frames: a hand while carried, moving no camera.
    act(() => { useCatalogueStore.setState({ dragActive: true }); });
    act(() => { useCatalogueStore.setState({ dragActive: false }); });
    // The rig's overview of the drawn hall, put there with no hand on the view.
    camera.position.set(0, 16, 30);
    controls.target.set(0, 3, 0);
    controls.update();
    frame();
    expect(useHallViewStore.getState().activePreset).toBe("room");
    render(<HallStage />);
    expectAt(camera.position, stage().position);
    expect(useHallViewStore.getState().stagePhase).toBe("held");
  });

  it.each([
    ["a walk", () => { useCockpitStore.getState().setWalkMode(true); }],
    ["a glide", () => {
      useBookmarkStore.getState().startTransition(
        { id: "hall-view-plan", name: "Plan", position: [0, 30, 1], target: [0, 0, 0], kind: "default" },
        HALL_VIEW_POSES.room.position, HALL_VIEW_POSES.room.target,
      );
    }],
    ["a tour", () => { useBookmarkStore.setState({ tour: { legs: [], elapsedSec: 0, totalSec: 1 } }); }],
    ["the stage", () => { useHallViewStore.getState().setStagePhase("held"); }],
  ])("keeps Room as the view through the moves of %s, which answers for them, with a hand on the view", (_owner, take) => {
    render(<HallViewHand />);
    const { camera, controls } = scene();
    frame();
    act(take);
    // A press that selects, held while the camera is moved.
    pointer("pointerdown", { button: 0, buttons: 1, clientX: 400, clientY: 300 });
    camera.position.set(2, 8, 12);
    controls.target.set(0, 1, 0);
    frame();
    pointer("pointerup", { button: 0, clientX: 400, clientY: 300 });
    expect(useHallViewStore.getState().activePreset).toBe("room");
  });

  it("keeps Room as the view through the step a glide lands with, taken in the frame that ends it", () => {
    render(<HallViewHand />);
    const { camera, controls } = scene();
    frame();
    act(() => {
      useBookmarkStore.getState().startTransition(
        { id: "hall-view-plan", name: "Plan", position: [0, 30, 1], target: [0, 0, 0], kind: "default" },
        HALL_VIEW_POSES.room.position, HALL_VIEW_POSES.room.target,
      );
    });
    camera.position.set(1, 20, 6);
    frame();
    // A piece is picked up from the catalogue as the last step comes: a hand, but not one that stops a glide (a press
    // or a wheel on the room would have).
    act(() => { useCatalogueStore.setState({ dragActive: true }); });
    // The rig's frame takes the last step and ends the glide; this frame is the first to see neither under way.
    act(() => { useBookmarkStore.setState({ transition: null }); });
    camera.position.set(0, 30, 1);
    controls.target.set(0, 0, 0);
    frame();
    act(() => { useCatalogueStore.setState({ dragActive: false }); });
    expect(useHallViewStore.getState().activePreset).toBe("room");
  });

  it("ends Room as the view for a hand's move in the frame after the one a glide ended in", () => {
    render(<HallViewHand />);
    const { camera, controls } = scene();
    frame();
    act(() => {
      useBookmarkStore.getState().startTransition(
        { id: "hall-view-plan", name: "Plan", position: [0, 30, 1], target: [0, 0, 0], kind: "default" },
        HALL_VIEW_POSES.room.position, HALL_VIEW_POSES.room.target,
      );
    });
    frame();
    act(() => { useBookmarkStore.setState({ transition: null }); });
    camera.position.set(0, 30, 1);
    controls.target.set(0, 0, 0);
    frame();
    // Landed: a hand moves the camera from there.
    pointer("pointerdown", { button: 2, buttons: 2, clientX: 400, clientY: 300 });
    camera.position.set(3, 26, 9);
    frame();
    pointer("pointerup", { button: 2, clientX: 400, clientY: 300 });
    expect(useHallViewStore.getState().activePreset).toBeNull();
  });

  it("passes over its arrival when a hand is on and the camera stands in the rig's Room view, Room named or not", () => {
    // The rig re-opened on its Room view with a hand on, and Room had already ended.
    useHallViewStore.setState({ activePreset: null });
    render(<HallViewHand />);
    const { camera } = scene();
    pointer("pointerdown", { button: 0, buttons: 1, clientX: 400, clientY: 300 });
    render(<HallStage />);
    frame();
    pointer("pointerup", { button: 0, clientX: 400, clientY: 300 });
    frame();
    expectAt(camera.position, HALL_VIEW_POSES.room.position);
    expect(useHallViewStore.getState().stagePhase).toBe("off");
  });

  it("keeps Room as the view through a move that lands exactly on the rig's Room view, as the rig's re-opening does, a hand on", () => {
    const { camera, controls } = scene();
    // Somewhere of the rig's own (no hand on), seen by the watch.
    camera.position.set(4, 3, 6);
    controls.target.set(0, 1.2, 0);
    render(<HallViewHand />);
    frame();
    pointer("pointerdown", { button: 0, buttons: 1, clientX: 400, clientY: 300 });
    // The rig opens the room on its Room view again (the window's shape crossed its line): only it puts the camera there.
    camera.position.set(...HALL_VIEW_POSES.room.position);
    controls.target.set(...HALL_VIEW_POSES.room.target);
    frame();
    pointer("pointerup", { button: 0, clientX: 400, clientY: 300 });
    expect(useHallViewStore.getState().activePreset).toBe("room");
  });

  it.each([
    ["a press on the canvas", () => { pointer("pointerdown", { button: 2, buttons: 2, clientX: 400, clientY: 300 }); pointer("pointerup", { button: 2, clientX: 430, clientY: 300 }); }],
    ["a wheel on the canvas", () => { act(() => { scene().gl.domElement.dispatchEvent(new WheelEvent("wheel", { bubbles: true, deltaY: -100 })); }); }],
    ["the camera's own gesture", () => {
      act(() => { useCockpitStore.getState().setCameraInteractionActive(true); });
      act(() => { useCockpitStore.getState().setCameraInteractionActive(false); });
    }],
  ])("ends Room as the view for a move made between two frames by %s, the hand gone by the next frame", (_hand, touch) => {
    render(<HallViewHand />);
    const { camera } = scene();
    frame();
    // The canvas draws nothing in between (it compiles, or recovers its context), and the hand comes and goes.
    const now = performance.now();
    const clock = vi.spyOn(performance, "now");
    try {
      clock.mockReturnValue(now);
      touch();
      camera.position.set(3, 9, 14);
      // Long after: a wheel's hold has run out.
      clock.mockReturnValue(now + 10_000);
      frame();
    } finally {
      clock.mockRestore();
    }
    expect(useHallViewStore.getState().activePreset).toBeNull();
  });

  it("counts no arrow held in a field that keeps the arrows: the stage takes the Room view", () => {
    const unlisten = registerKeyBindings([{ keys: [{ code: "KeyX" }], run: () => undefined }]);
    const field = document.createElement("input");
    document.body.append(field);
    try {
      render(<HallViewHand />);
      const { camera } = scene();
      field.focus();
      act(() => { field.dispatchEvent(new KeyboardEvent("keydown", { code: "ArrowLeft", key: "ArrowLeft", bubbles: true })); });
      render(<HallStage />);
      expectAt(camera.position, stage().position);
      expect(useHallViewStore.getState().stagePhase).toBe("held");
      act(() => { field.dispatchEvent(new KeyboardEvent("keyup", { code: "ArrowLeft", key: "ArrowLeft", bubbles: true })); });
    } finally {
      field.remove();
      unlisten();
    }
  });

  it("counts no arrow that went down in a field, though focus has moved to the canvas while it is held", () => {
    const unlisten = registerKeyBindings([{ keys: [{ code: "KeyX" }], run: () => undefined }]);
    const field = document.createElement("input");
    document.body.append(field);
    const canvas = scene().gl.domElement;
    canvas.tabIndex = 0;
    try {
      render(<HallViewHand />);
      field.focus();
      act(() => { field.dispatchEvent(new KeyboardEvent("keydown", { code: "ArrowLeft", key: "ArrowLeft", bubbles: true })); });
      // The arrow is still held as focus goes to the room.
      canvas.focus();
      expect(document.activeElement).toBe(canvas);
      render(<HallStage />);
      expectAt(scene().camera.position, stage().position);
      expect(useHallViewStore.getState().stagePhase).toBe("held");
      act(() => { canvas.dispatchEvent(new KeyboardEvent("keyup", { code: "ArrowLeft", key: "ArrowLeft", bubbles: true })); });
    } finally {
      field.remove();
      unlisten();
    }
  });

  it("keeps Room as the view through the place a walk hands back, though a press comes in before the next frame", () => {
    render(<HallViewHand />);
    const { camera, controls } = scene();
    act(() => { useCockpitStore.getState().setWalkMode(true); });
    frame();
    // The walk ends with no hand on, and the rig hands back the place the walk began from.
    act(() => { useCockpitStore.getState().setWalkMode(false); });
    camera.position.set(4, 3, 6);
    controls.target.set(0, 1.2, 0);
    // A click comes in before the next frame: the walk's hand-back is still the walk's.
    pointer("pointerdown", { button: 0, buttons: 1, clientX: 400, clientY: 300 });
    frame();
    pointer("pointerup", { button: 0, clientX: 400, clientY: 300 });
    expect(useHallViewStore.getState().activePreset).toBe("room");
  });

  it("hears a press in the first frame the room shows: it listens from the commit that mounts it, before the first paint", () => {
    const { camera, gl } = scene();
    /** A press made as the canvas appears: dispatched in the same commit, after the watch's own layout work. */
    function PressAsTheRoomAppears(): null {
      useLayoutEffect(() => {
        gl.domElement.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, pointerId: 1, pointerType: "mouse", button: 0, buttons: 1, clientX: 400, clientY: 300 }));
      }, []);
      return null;
    }
    render(<><HallViewHand /><PressAsTheRoomAppears /></>);
    expect(hallViewHandOn(gl.domElement, performance.now())).toBe(true);
    // The first frame finds the room; under that hand the camera then moves, and Room is no longer the view.
    frame();
    camera.position.set(3, 9, 12);
    frame();
    pointer("pointerup", { button: 0, clientX: 400, clientY: 300 });
    expect(useHallViewStore.getState().activePreset).toBeNull();
  });

  it("judges its first frame against the camera as it mounted: a turn made and let go before any frame ends Room, and the stage leaves the camera", () => {
    render(<HallViewHand />);
    const { camera } = scene();
    // No frame is drawn yet (the canvas is compiling): a right drag turns the camera, and is let go, before the first.
    pointer("pointerdown", { button: 2, buttons: 2, clientX: 400, clientY: 300 });
    pointer("pointermove", { buttons: 2, clientX: 460, clientY: 300 });
    pointer("pointerup", { button: 2, clientX: 460, clientY: 300 });
    const left = camera.position.clone();
    expect(left.distanceTo(new Vector3(...HALL_VIEW_POSES.room.position))).toBeGreaterThan(0.1);
    frame();
    frame();
    expect(useHallViewStore.getState().activePreset).toBeNull();
    render(<HallStage />);
    expectAt(camera.position, [left.x, left.y, left.z]);
    expect(useHallViewStore.getState().stagePhase).toBe("off");
  });

  it("judges its first frame only by a hand heard since it mounted: a place set by code as it mounts, the camera's gesture already on, keeps Room", () => {
    // A wheel over the room as a frozen preview closed: the camera's gesture is marked before the watch mounts again.
    act(() => { useCockpitStore.getState().setCameraInteractionActive(true); });
    render(<HallViewHand />);
    const { camera, controls } = scene();
    // The preview hands the live camera back in the same commit, after the watch noted where the camera stood.
    camera.position.set(0, 16, 30);
    controls.target.set(0, 3, 0);
    frame();
    expect(useHallViewStore.getState().activePreset).toBe("room");
    act(() => { useCockpitStore.getState().setCameraInteractionActive(false); });
    render(<HallStage />);
    expectAt(camera.position, stage().position);
    expect(useHallViewStore.getState().stagePhase).toBe("held");
  });

  it("knows no hand once it has gone: an arrow held and a press on the canvas after it unmounts", () => {
    const unlisten = registerKeyBindings([{ keys: [{ code: "KeyX" }], run: () => undefined }]);
    try {
      const watch = render(<HallViewHand />);
      watch.unmount();
      act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { code: "ArrowLeft", key: "ArrowLeft", bubbles: true })); });
      pointer("pointerdown", { button: 0, buttons: 1, clientX: 400, clientY: 300 });
      expect(hallViewHandOn(scene().gl.domElement, performance.now())).toBe(false);
      pointer("pointerup", { button: 0, clientX: 400, clientY: 300 });
      act(() => { window.dispatchEvent(new KeyboardEvent("keyup", { code: "ArrowLeft", key: "ArrowLeft", bubbles: true })); });
    } finally {
      unlisten();
    }
  });

  it("passes over its arrival with the watch mounted under StrictMode, which mounts it twice", () => {
    render(<StrictMode><HallViewHand /></StrictMode>);
    const { camera } = scene();
    pointer("pointerdown", { button: 2, buttons: 2, clientX: 400, clientY: 300 });
    render(<HallStage />);
    expectAt(camera.position, HALL_VIEW_POSES.room.position);
    expect(useHallViewStore.getState().stagePhase).toBe("off");
    pointer("pointerup", { button: 2, clientX: 400, clientY: 300 });
  });

  it("takes its arrival after a walk ends with a hand on it: that hand was the walk's, as the rig's recovery has it", () => {
    render(<HallViewHand />);
    const { camera, controls } = scene();
    act(() => { useCockpitStore.getState().setWalkMode(true); });
    frame();
    // A look round in the walk, the right button held.
    pointer("pointerdown", { button: 2, buttons: 2, clientX: 400, clientY: 300 });
    // Every chunk fails: the walk ends, and the rig puts the camera on its overview whatever the hand is doing.
    act(() => {
      useCockpitStore.getState().setWalkMode(false);
      camera.position.set(0, 16, 30);
      controls.target.set(0, 3, 0);
      controls.update();
    });
    render(<HallStage />);
    pointer("pointerup", { button: 2, clientX: 400, clientY: 300 });
    frame();
    expectAt(camera.position, stage().position);
    expect(useHallViewStore.getState().stagePhase).toBe("held");
    expect(useHallViewStore.getState().activePreset).toBe("room");
  });

  it("takes its arrival after a tour ends with a hand on it: a press does not stop a tour, so that hand was the tour's", () => {
    render(<HallViewHand />);
    const { camera, controls } = scene();
    act(() => { useBookmarkStore.setState({ tour: { legs: [], elapsedSec: 0, totalSec: 1 } }); });
    frame();
    pointer("pointerdown", { button: 0, buttons: 1, clientX: 400, clientY: 300 });
    // The tour ends with the press still on, and the hall is drawn.
    act(() => {
      useBookmarkStore.setState({ tour: null });
      camera.position.set(0, 16, 30);
      controls.target.set(0, 3, 0);
      controls.update();
    });
    render(<HallStage />);
    pointer("pointerup", { button: 0, clientX: 400, clientY: 300 });
    frame();
    expectAt(camera.position, stage().position);
    expect(useHallViewStore.getState().stagePhase).toBe("held");
    expect(useHallViewStore.getState().activePreset).toBe("room");
  });

  it("keeps Room as the view as the orbit draws a tour's last pose back within its limits a frame after the tour, the tour's press still held", () => {
    render(<HallViewHand />);
    const { camera, controls } = scene();
    act(() => { useBookmarkStore.setState({ tour: { legs: [], elapsedSec: 0, totalSec: 1 } }); });
    frame();
    pointer("pointerdown", { button: 0, buttons: 1, clientX: 400, clientY: 300 });
    // The tour ends on a pose at eye level, looking a little up: past the orbit's own limit, which a tour sets aside.
    act(() => {
      camera.position.set(0, 1.7, 9);
      controls.target.set(0, 2.3, 1);
      useBookmarkStore.setState({ tour: null });
    });
    frame();
    // The orbit's next update, a frame later, draws the camera back within its limits: no person's move.
    const before = camera.position.clone();
    controls.update();
    expect(camera.position.distanceTo(before)).toBeGreaterThan(0.1);
    frame();
    expect(useHallViewStore.getState().activePreset).toBe("room");
    pointer("pointerup", { button: 0, clientX: 400, clientY: 300 });
    render(<HallStage />);
    expectAt(camera.position, stage().position);
    expect(useHallViewStore.getState().stagePhase).toBe("held");
  });

  it("counts a hand again once the walk's hand has lifted and a new one is put on", () => {
    render(<HallViewHand />);
    act(() => { useCockpitStore.getState().setWalkMode(true); });
    frame();
    pointer("pointerdown", { button: 2, buttons: 2, clientX: 400, clientY: 300 });
    act(() => { useCockpitStore.getState().setWalkMode(false); });
    pointer("pointerup", { button: 2, clientX: 400, clientY: 300 });
    // A new press, on the orbit's camera now.
    pointer("pointerdown", { button: 2, buttons: 2, clientX: 400, clientY: 300 });
    render(<HallStage />);
    expectAt(scene().camera.position, HALL_VIEW_POSES.room.position);
    expect(useHallViewStore.getState().stagePhase).toBe("off");
    pointer("pointerup", { button: 2, clientX: 400, clientY: 300 });
  });

  it("counts an arrow held through the walk's end as the walk's until it is let go, then a new one as a hand", () => {
    const unlisten = registerKeyBindings([{ keys: [{ code: "KeyX" }], run: () => undefined }]);
    try {
      render(<HallViewHand />);
      act(() => { useCockpitStore.getState().setWalkMode(true); });
      frame();
      // Walking on the arrows as the walk ends.
      act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { code: "ArrowUp", key: "ArrowUp", bubbles: true })); });
      act(() => { useCockpitStore.getState().setWalkMode(false); });
      act(() => { window.dispatchEvent(new KeyboardEvent("keyup", { code: "ArrowUp", key: "ArrowUp", bubbles: true })); });
      frame();
      // A new arrow, on the orbit's camera.
      act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { code: "ArrowLeft", key: "ArrowLeft", bubbles: true })); });
      render(<HallStage />);
      expectAt(scene().camera.position, HALL_VIEW_POSES.room.position);
      expect(useHallViewStore.getState().stagePhase).toBe("off");
      act(() => { window.dispatchEvent(new KeyboardEvent("keyup", { code: "ArrowLeft", key: "ArrowLeft", bubbles: true })); });
    } finally {
      unlisten();
    }
  });

  it("ends Room as the view when an arrow held through the walk's end pans the camera after it, and the stage then leaves the camera", () => {
    const unlisten = registerKeyBindings([{ keys: [{ code: "KeyX" }], run: () => undefined }]);
    try {
      render(<HallViewHand />);
      const { camera, controls } = scene();
      act(() => { useCockpitStore.getState().setWalkMode(true); });
      frame();
      // Walking forward on the arrow as every chunk fails: the walk ends, and the rig puts its overview in its place.
      act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { code: "ArrowUp", key: "ArrowUp", bubbles: true })); });
      act(() => {
        useCockpitStore.getState().setWalkMode(false);
        camera.position.set(0, 16, 30);
        controls.target.set(0, 3, 0);
        controls.update();
      });
      frame();
      // The arrow, still held, now pans the orbit: the rig slides the camera and what it looks at together, two frames.
      for (let step = 0; step < 2; step += 1) {
        camera.position.z -= 0.5;
        controls.target.z -= 0.5;
        frame();
      }
      act(() => { window.dispatchEvent(new KeyboardEvent("keyup", { code: "ArrowUp", key: "ArrowUp", bubbles: true })); });
      frame();
      // The HUD's scene code arrives after the pan: the stage leaves the camera where the person panned it.
      const left = camera.position.clone();
      render(<HallStage />);
      expectAt(camera.position, [left.x, left.y, left.z]);
      expect(useHallViewStore.getState().stagePhase).toBe("off");
      expect(useHallViewStore.getState().activePreset).toBeNull();
    } finally {
      unlisten();
    }
  });

  /** On Plan, a glide to Room begun and its first step taken, part-way. */
  function aRoomGlidePartWay(): void {
    const { camera, controls } = scene();
    camera.position.set(...HALL_VIEW_POSES.plan.position);
    controls.target.set(...HALL_VIEW_POSES.plan.target);
    controls.update();
    frame();
    act(() => {
      useHallViewStore.setState({ activePreset: "room" });
      useBookmarkStore.getState().startTransition(
        { id: "hall-view-room", name: "Room", position: HALL_VIEW_POSES.room.position, target: HALL_VIEW_POSES.room.target, kind: "default" },
        HALL_VIEW_POSES.plan.position, HALL_VIEW_POSES.plan.target);
    });
    camera.position.set(5.1, 17.05, 7.75);
    controls.target.set(0, 0.3, 0);
    controls.update();
    frame();
  }

  it("ends Room as the view when a glide to it is cut short by a press that moves nothing, and the stage then leaves the camera", () => {
    render(<HallViewHand />);
    const { camera } = scene();
    aRoomGlidePartWay();
    // A click that selects stops the glide where it is: the rig's take-over, heard on the window's capture, ends the
    // glide before the press reaches the canvas. Nothing moves the camera after.
    act(() => { useBookmarkStore.getState().clearTransition(); });
    pointer("pointerdown", { button: 0, buttons: 1, clientX: 400, clientY: 300 });
    pointer("pointerup", { button: 0, clientX: 400, clientY: 300 });
    frame();
    frame();
    expect(useHallViewStore.getState().activePreset).toBeNull();
    const stopped = camera.position.clone();
    render(<HallStage />);
    expectAt(camera.position, [stopped.x, stopped.y, stopped.z]);
    expect(useHallViewStore.getState().stagePhase).toBe("off");
  });

  it("waits out a walk that ends a glide part-way: the Walk view asked for stays the view", () => {
    render(<HallViewHand />);
    const { camera, controls } = scene();
    aRoomGlidePartWay();
    // Walk is asked for: the views' director ends the glide and the walk takes the camera inside the room.
    act(() => {
      useHallViewStore.setState({ activePreset: "walk" });
      useBookmarkStore.setState({ transition: null });
      useCockpitStore.getState().setWalkMode(true);
    });
    camera.position.set(0, 1.6, 4);
    controls.target.set(0, 1.6, 0);
    frame();
    frame();
    expect(useHallViewStore.getState().activePreset).toBe("walk");
  });

  it("keeps Room as the view when a glide to it lands", () => {
    render(<HallViewHand />);
    const { camera, controls } = scene();
    aRoomGlidePartWay();
    // The rig's last step puts the camera on the glide's end, and the glide ends.
    camera.position.set(...HALL_VIEW_POSES.room.position);
    controls.target.set(...HALL_VIEW_POSES.room.target);
    act(() => { useBookmarkStore.getState().clearTransition(); });
    frame();
    frame();
    expect(useHallViewStore.getState().activePreset).toBe("room");
  });

  it("keeps Room as the view when a glide ends with the camera put on the rig's Room view, as a canvas too narrow for the stage does", () => {
    render(<HallViewHand />);
    const { camera, controls } = scene();
    camera.position.set(...HALL_VIEW_POSES.plan.position);
    controls.target.set(...HALL_VIEW_POSES.plan.target);
    controls.update();
    frame();
    act(() => {
      useBookmarkStore.getState().startTransition(
        { id: "hall-view-room", name: "Room", position: [0, 4, 9], target: [0, 1, 0], kind: "default" },
        HALL_VIEW_POSES.plan.position, HALL_VIEW_POSES.plan.target);
    });
    frame();
    act(() => { useBookmarkStore.setState({ transition: null }); });
    camera.position.set(...HALL_VIEW_POSES.room.position);
    controls.target.set(...HALL_VIEW_POSES.room.target);
    frame();
    expect(useHallViewStore.getState().activePreset).toBe("room");
  });

  it("passes over its arrival for a wheel turned a moment before it mounts", () => {
    render(<HallViewHand />);
    act(() => { scene().gl.domElement.dispatchEvent(new WheelEvent("wheel", { bubbles: true, deltaY: -100 })); });
    render(<HallStage />);
    expectAt(scene().camera.position, HALL_VIEW_POSES.room.position);
    expect(useHallViewStore.getState().stagePhase).toBe("off");
  });

  it("takes its arrival once a wheel's hold has run out, on the clock the hand keeps", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    try {
      vi.advanceTimersByTime(5_000);
      render(<HallViewHand />);
      act(() => { scene().gl.domElement.dispatchEvent(new WheelEvent("wheel", { bubbles: true, deltaY: -100 })); });
      act(() => { vi.advanceTimersByTime(400); });
      render(<HallStage />);
      expectAt(scene().camera.position, stage().position);
      expect(useHallViewStore.getState().stagePhase).toBe("held");
    } finally {
      vi.useRealTimers();
    }
  });

  it("takes the Room view again when Room is named again after it passed over, as when the rig opens the room anew", () => {
    render(<HallViewHand />);
    const { camera } = scene();
    pointer("pointerdown", { button: 2, buttons: 2, clientX: 400, clientY: 300 });
    render(<HallStage />);
    pointer("pointerup", { button: 2, clientX: 400, clientY: 300 });
    frame();
    expectAt(camera.position, HALL_VIEW_POSES.room.position);
    act(() => { useHallViewStore.getState().setActivePreset("room"); });
    frame();
    expectAt(camera.position, stage().position);
    expect(useHallViewStore.getState().stagePhase).toBe("held");
  });
});
