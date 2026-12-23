// ---------------------------------------------------------------------------
// GrandAssembly — plays the Grand Assembly (Accio) in the drawn Grand Hall.
//
// PlannerScene mounts it where the Assembly may play (flag.ts: by default the
// first time a layout opens on a device) and the drawn hall is on screen. A
// press, or the Skip, plays the show on at speed; a second press, or Escape,
// goes straight to the end. When a saved layout opens (or a
// replay is asked for, recall.ts) it holds the room empty with the camera at
// the Assembly's opening view, waits a beat for the hall's surfaces, then
// plays: every frame it draws the show's frame through the presentation
// channel (instanced models, shadows and candles follow it), moves the
// `furniture-<id>` groups (cloths, settings, name plates) by the same change,
// raises the windows' light, and places the camera. It owns the camera
// through CameraRig's `suspended` prop (onCamera) and hands it back at the
// final framing, inside the orbit's limits.
//
// The placement store is never written. Skip (a click, a tap or Escape) and
// cancel (the layout changes, another opens, the planner leaves) both snap
// every piece to its saved transform at once; reduced motion skips a show
// nobody asked for (Present, or a link that names it, still plays: recall.ts),
// and the show it does play ends on the first press, never played on at speed.
// ---------------------------------------------------------------------------

import { useCallback, useEffect, useMemo, useRef, type ReactElement } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { AdditiveBlending, Mesh, PlaneGeometry, Vector3, type Object3D } from "three";
import { MeshBasicNodeMaterial } from "three/webgpu";
import { float, min, smoothstep, uniform, uv, vec3 } from "three/tsl";
import { usePlacementStore } from "../../stores/placement-store.js";
import type { PlacedItem } from "../../lib/placement.js";
import { currentPieceId, useEditorStore } from "../../stores/editor-store.js";
import { useSelectionStore } from "../../stores/selection-store.js";
import { useCockpitStore } from "../../stores/cockpit-store.js";
import { useHallViewStore } from "../../stores/hall-view-store.js";
import { isThresholdActive, isThresholdCovering, usePlannerArrivalStore } from "../../stores/planner-arrival-store.js";
import { useBookmarkStore } from "../../stores/bookmark-store.js";
import { publishFurnitureSettleFrame } from "../../lib/furniture-motion.js";
import { prefersReducedMotion } from "../../lib/reduced-motion.js";
import { useEscapeLayer } from "../../lib/planner-keys.js";
import { presentedPiece, publishFurniturePresentation, type PresentationFrame } from "../presentation-channel.js";
import { ACCIO_CAMERA_LANDSCAPE, ACCIO_CAMERA_PORTRAIT, accioWindows, type AccioWindow } from "./accio.js";
import { assemblySeed, createAssemblyShow, type AssemblyShow } from "./show.js";
import type { CameraPose } from "./engine.js";
import {
  EMPTY_ROOM, consumeAssemblyRequest, markLayoutSeen, notePressOverShow, pressBelongsToTheAsking, pressEndsAssembly, releaseHold,
  goOnStage, speedUpAssembly, takeHold, takePressForTheShow, useAssemblyRecallStore,
  type AssemblyRequest, type StagePlace,
} from "./recall.js";

/** A beat of the empty hall before the first piece comes, ms. */
const EMPTY_BEAT_MS = 450;
/** The longest the Assembly waits for the hall's surfaces before it plays anyway, ms. */
const SURFACES_WAIT_MS = 4500;
/**
 * The longest step a frame advances the show, seconds: a dropped frame, never a pause. Generous enough that
 * a slow renderer (4 fps) still plays the show in about its own time rather than in slow motion.
 */
const LONGEST_STEP = 0.25;
/** How much faster the show plays once the Skip is pressed (Blake: "a visible skip which speeds it up"). */
const FAST_RATE = 4;
/** Below this landscape aspect the Assembly frames the hall down its length, as the planner does. */
const PORTRAIT_BELOW = 1.2;
/** A show that plays to its end holds its last frame this long before the planner's working layers return, seconds of show time. */
const HELD_ENDING = 1.2;

type Stage =
  | { readonly kind: "idle" }
  | { readonly kind: "holding"; readonly since: number; readonly configId: string | null; readonly portrait: boolean; readonly request: AssemblyRequest }
  | { readonly kind: "playing"; readonly show: AssemblyShow; time: number; readonly manual: boolean; fresh: boolean; items: readonly PlacedItem[] };

export interface AssemblyPlayOptions {
  readonly seed: number;
  /** Wait for setTime instead of following the frame loop (captures). */
  readonly manual: boolean;
  readonly reducedMotion?: boolean;
  readonly portrait?: boolean;
}

/** What a capture harness drives (capture-bridge.ts, development only). */
export interface AssemblyDirector {
  /** A show over the furniture as placed now, from its first tick. */
  play(options: AssemblyPlayOptions): AssemblyShow | null;
  /** Draw the show at this time on the next frame (manual shows). */
  setTime(seconds: number): void;
  skip(): void;
  cancel(): void;
  show(): AssemblyShow | null;
  /** The last frame's playback step and writes, ms. */
  lastApplyMs(): number;
  /** Frames drawn since the Assembly mounted. */
  frames(): number;
}

function orbitTarget(controls: unknown): Vector3 | null {
  if (typeof controls !== "object" || controls === null || !("target" in controls)) return null;
  const { target } = controls;
  return target instanceof Vector3 ? target : null;
}

/** No planner glide may move the camera the Assembly holds, or carry it off when it hands back. */
function dropQueuedGlides(): void {
  const bookmarks = useBookmarkStore.getState();
  if (bookmarks.transition !== null || bookmarks.pendingNavigationId !== null) {
    useBookmarkStore.setState({ transition: null, pendingNavigationId: null });
  }
}

function restGroup(group: Object3D): void {
  group.matrixAutoUpdate = true;
  group.position.set(0, 0, 0);
  group.quaternion.identity();
  group.scale.set(1, 1, 1);
  group.updateMatrix();
  group.visible = true;
}

// --- The windows' light -----------------------------------------------------------

function levelUniform() {
  return uniform(0);
}

interface WindowLight {
  readonly window: AccioWindow;
  readonly level: ReturnType<typeof levelUniform>;
  readonly meshes: readonly Mesh[];
}

/** Warm gold: the light the pieces are summoned out of. */
const WINDOW_LIGHT = [1.0, 0.7, 0.34] as const;
/** The pane's brightness at full light, and the glow it throws into the reveal. */
const PANE_LEVEL = 2.0;
const HALO_LEVEL = 0.55;

function createWindowLights(windows: readonly AccioWindow[]): WindowLight[] {
  return windows.map((window) => {
    const level = levelUniform();
    const coords = uv();
    const edge = min(min(coords.x, coords.y), min(float(1).sub(coords.x), float(1).sub(coords.y)));
    const pane = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: AdditiveBlending, fog: false });
    pane.colorNode = vec3(...WINDOW_LIGHT).mul(smoothstep(0, 0.16, edge).mul(level).mul(PANE_LEVEL));
    pane.name = "assembly-window-light";
    const radial = coords.sub(0.5).length().mul(2);
    const halo = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: AdditiveBlending, fog: false });
    halo.colorNode = vec3(...WINDOW_LIGHT).mul(float(1).sub(smoothstep(0, 1, radial)).pow(2).mul(level).mul(HALO_LEVEL));
    halo.name = "assembly-window-halo";
    const height = window.top - window.sill;
    const middle = (window.top + window.sill) / 2;
    const paneMesh = new Mesh(new PlaneGeometry(window.width * 0.92, height), pane);
    paneMesh.position.set(window.x, middle, window.glassZ + 0.03);
    const haloMesh = new Mesh(new PlaneGeometry(window.width * 1.35, height * 1.2), halo);
    haloMesh.position.set(window.x, middle, window.glassZ + 0.42);
    for (const mesh of [paneMesh, haloMesh]) {
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.raycast = () => undefined;
      mesh.renderOrder = 2;
    }
    return { window, level, meshes: [paneMesh, haloMesh] };
  });
}

function disposeWindowLights(lights: readonly WindowLight[]): void {
  for (const light of lights) {
    for (const mesh of light.meshes) {
      mesh.geometry.dispose();
      if (!Array.isArray(mesh.material)) mesh.material.dispose();
    }
  }
}

// --- The director ---------------------------------------------------------------------

export interface GrandAssemblyProps {
  /** Told when the Assembly takes the camera from the planner's rig, and when it gives it back. */
  readonly onCamera: (owned: boolean) => void;
}

export function GrandAssembly({ onCamera }: GrandAssemblyProps): ReactElement {
  const get = useThree((state) => state.get);
  const invalidate = useThree((state) => state.invalidate);
  const scene = useThree((state) => state.scene);
  const stage = useRef<Stage>({ kind: "idle" });
  const groups = useRef(new Map<string, Object3D>());
  const touched = useRef(new Set<string>());
  const applyMs = useRef(0);
  const framesDrawn = useRef(0);
  /** The windows' light is drawn, at nothing, for its first frames, so its shaders compile before any show. */
  const warmFrames = useRef(4);
  /** The framing to hold until CameraRig has taken the camera back. */
  const handback = useRef<CameraPose | null>(null);
  /** The held ending, on the show's clock: the planner's working layers return at `until`. */
  const ending = useRef<{ time: number; readonly until: number; readonly manual: boolean } | null>(null);
  /**
   * Every pointer the show took at its press (a finger, the mouse), until it lets go: a pinch has two. All that a
   * pointer does from its press to its lift is the show's, whether the show is still on or has since ended. Kept
   * across the listeners being set again, which can be between a press and its lift.
   */
  const pointersTaken = useRef(new Set<number>());
  /**
   * Every pointer that went down while the show held the room or played, but not on the room: on the Skip, or on the
   * planner's chrome. Its press is its own to answer, but the planner never heard it, so what it does on the room
   * afterwards (a drag that crosses onto it) would start a box selection from the last press the planner did hear. Until
   * it lets go, whether the show is still on or has since ended, its moves and its lift on the room are kept from the
   * planner as a taken pointer's are; its moves and its lift anywhere else, and the click that the Skip answers, are not.
   * Kept across the listeners being set again, like the taken pointers.
   */
  const pointersFromElsewhere = useRef(new Set<number>());

  /** The planner's chrome, working overlays and the replay control come back. */
  const returnPlanner = useCallback((): void => {
    ending.current = null;
    useCockpitStore.getState().setCameraInteractionActive(false);
    useAssemblyRecallStore.setState({ active: false, fast: false, restedAt: performance.now() });
  }, []);
  const onCameraRef = useRef(onCamera);
  onCameraRef.current = onCamera;
  const request = useAssemblyRecallStore((state) => state.request);
  const lights = useMemo(() => createWindowLights(accioWindows()), []);
  useEffect(() => () => { disposeWindowLights(lights); }, [lights]);

  const findGroup = useCallback((id: string): Object3D | undefined => {
    const cached = groups.current.get(id);
    if (cached !== undefined && cached.parent !== null) return cached;
    const found = scene.getObjectByName(`furniture-${id}`);
    if (found === undefined) groups.current.delete(id);
    else groups.current.set(id, found);
    return found;
  }, [scene]);

  /** The `furniture-<id>` groups follow the frame as the channel's followers do. */
  const moveGroups = useCallback((frame: PresentationFrame | null): void => {
    const moved = touched.current;
    if (frame === null) {
      for (const id of moved) {
        const group = findGroup(id);
        if (group !== undefined) restGroup(group);
      }
      moved.clear();
      return;
    }
    for (const item of usePlacementStore.getState().placedItems) {
      const shown = presentedPiece(frame, item.id);
      if (shown === null) {
        if (!moved.delete(item.id)) continue;
        const group = findGroup(item.id);
        if (group !== undefined) restGroup(group);
        continue;
      }
      const group = findGroup(item.id);
      if (group === undefined) continue;
      group.matrixAutoUpdate = false;
      if (shown === "hidden") {
        group.visible = false;
      } else {
        group.visible = true;
        group.matrix.copy(shown.delta);
      }
      group.matrixWorldNeedsUpdate = true;
      moved.add(item.id);
    }
  }, [findGroup]);

  const placeCamera = useCallback((pose: CameraPose): void => {
    const state = get();
    state.camera.position.set(...pose.position);
    orbitTarget(state.controls)?.set(...pose.target);
    state.camera.lookAt(...pose.target);
    state.camera.updateMatrixWorld();
  }, [get]);

  const setLights = useCallback((show: AssemblyShow | null): void => {
    for (const light of lights) {
      const level = show?.light(light.window.id) ?? 0;
      light.level.value = level;
      // Drawn whenever a show is on, even at nothing (it is additive), so its
      // shaders are ready before the light first rises.
      for (const mesh of light.meshes) mesh.visible = show !== null;
    }
  }, [lights]);

  const isPortrait = useCallback((): boolean => {
    const { size } = get();
    return size.width / Math.max(1, size.height) < PORTRAIT_BELOW;
  }, [get]);

  /**
   * Everything to its saved transform now; the camera to `cameraTo`, or left
   * where it is. A show that played to its end (`held`) keeps the room clear
   * of the planner's working layers for a beat; skip and cancel return them
   * at once, since the person wants to work.
   */
  const finish = useCallback((cameraTo: CameraPose | null, held: { readonly time: number; readonly manual: boolean } | null = null): void => {
    const wasActive = stage.current.kind !== "idle";
    stage.current = { kind: "idle" };
    // A glide queued while the Assembly held the camera would carry it off its final framing.
    if (wasActive) dropQueuedGlides();
    publishFurniturePresentation(null);
    moveGroups(null);
    setLights(null);
    publishFurnitureSettleFrame([]);
    if (cameraTo !== null) placeCamera(cameraTo);
    if (wasActive) {
      // Hand the camera back where it is. CameraRig resumes in a React commit
      // between frames that re-aims its orbit at the planner's opening target
      // (and, while suspended, it drops any glide queued for it); the frames
      // until that commit has landed (its controls enabled again) keep this
      // framing, so the planner carries on from it without a jump.
      const state = get();
      const target = orbitTarget(state.controls);
      handback.current = {
        position: [state.camera.position.x, state.camera.position.y, state.camera.position.z],
        target: target === null ? cameraTo?.target ?? [0, 0, 0] : [target.x, target.y, target.z],
      };
      onCameraRef.current(false);
      if (held === null) returnPlanner();
      else ending.current = { time: held.time, until: held.time + HELD_ENDING, manual: held.manual };
    }
    invalidate();
  }, [get, invalidate, moveGroups, placeCamera, returnPlanner, setLights]);

  const finalFraming = useCallback((portrait: boolean): CameraPose | null => {
    const keys = portrait ? ACCIO_CAMERA_PORTRAIT : ACCIO_CAMERA_LANDSCAPE;
    const last = keys[keys.length - 1];
    return last === undefined ? null : { position: [...last.position], target: [...last.target] };
  }, []);

  const skip = useCallback((): void => {
    const current = stage.current;
    if (current.kind === "idle") {
      // During the held ending: the planner, at once.
      if (ending.current !== null) returnPlanner();
      return;
    }
    if (current.kind === "holding") {
      consumeAssemblyRequest(current.request);
      if (current.request.reason === "open" && current.configId !== null) markLayoutSeen(current.configId);
      finish(finalFraming(current.portrait));
      return;
    }
    current.show.skip();
    finish(current.show.camera());
  }, [finalFraming, finish, returnPlanner]);

  /** The true state at once. `leaving`: the Assembly is unmounting, and its request outlives a remount. */
  const cancel = useCallback((leaving = false): void => {
    const current = stage.current;
    if (current.kind === "idle") return;
    if (current.kind === "holding" && !leaving) consumeAssemblyRequest(current.request);
    if (current.kind === "playing") current.show.cancel();
    finish(null);
  }, [finish]);

  const begin = useCallback((announceActive = true): void => {
    // The Assembly owns the camera now: a glide under way or queued is dropped.
    handback.current = null;
    ending.current = null;
    dropQueuedGlides();
    useSelectionStore.getState().clearSelection();
    // The planner's working overlays and chrome step back, as for a camera move.
    useCockpitStore.getState().setCameraInteractionActive(true);
    if (announceActive) useAssemblyRecallStore.setState({ active: true, fast: false });
    onCameraRef.current(true);
  }, []);

  const play = useCallback((options: AssemblyPlayOptions): AssemblyShow | null => {
    const items = usePlacementStore.getState().placedItems;
    const portrait = options.portrait ?? isPortrait();
    const show = createAssemblyShow(items, { seed: options.seed, reducedMotion: options.reducedMotion, portrait });
    if (stage.current.kind === "idle") begin();
    stage.current = { kind: "playing", show, time: 0, manual: options.manual, fresh: true, items };
    if (show.done()) {
      finish(null);
      return show;
    }
    invalidate();
    return show;
  }, [begin, finish, invalidate, isPortrait]);

  // A layout opened, or a replay asked for: hold the room empty at the opening view.
  // The request is taken up only when the show starts (or is skipped), so a
  // remount (React's development double mount) finds it and holds again.
  useEffect(() => {
    if (request === null) return;
    takeHold();
    if (prefersReducedMotion() && !request.asked) {
      // Reduced motion: the layout is simply there, unless someone asked to see it set itself.
      consumeAssemblyRequest(request);
      releaseHold();
      return;
    }
    const current = stage.current;
    if (current.kind === "holding" && current.request.nonce === request.nonce) return;
    if (current.kind === "playing") current.show.cancel();
    const portrait = isPortrait();
    const covering = isThresholdActive(usePlannerArrivalStore.getState().phase);
    if (current.kind === "idle") begin(!covering);
    stage.current = {
      kind: "holding", since: performance.now(), configId: request.configId ?? useEditorStore.getState().configId, portrait, request,
    };
    publishFurniturePresentation(EMPTY_ROOM);
    moveGroups(EMPTY_ROOM);
    const opening = (portrait ? ACCIO_CAMERA_PORTRAIT : ACCIO_CAMERA_LANDSCAPE)[0];
    if (opening !== undefined) placeCamera({ position: [...opening.position], target: [...opening.target] });
    invalidate();
  }, [begin, invalidate, isPortrait, moveGroups, placeCamera, request]);

  // Escape (as an operation in the planner's Escape order) goes straight to the end; so does the Skip's second press.
  // A show held while the arrival's curtain covers or dissolves has not begun: Escape leaves it be (AH1, R3).
  const heldUnderCurtain = (): boolean => stage.current.kind === "holding"
    && isThresholdActive(usePlannerArrivalStore.getState().phase);
  useEscapeLayer("operation", {
    open: () => (stage.current.kind !== "idle" && !heldUnderCurtain()) || ending.current !== null,
    onEscape: skip,
  });
  useEffect(() => useAssemblyRecallStore.subscribe((state, previous) => {
    if (state.skipNonce !== previous.skipNonce) skip();
    // Hurrying a show that has already played to its end (its held ending) ends it there.
    else if (state.fast && !previous.fast && stage.current.kind === "idle") skip();
  }), [skip]);
  useEffect(() => {
    const canvasHost = (): HTMLElement | null => get().gl.domElement.parentElement;
    const owned = pointersTaken.current;
    const elsewhere = pointersFromElsewhere.current;
    /** Whether an event's target is on the room: inside the 3D view's own container, which the Skip is beside. */
    const onTheRoom = (target: EventTarget | null): boolean => {
      const host = canvasHost();
      return host !== null && target instanceof Node && host.contains(target);
    };
    let swallowClick = false;
    const swallow = (event: Event): void => {
      event.stopPropagation();
      event.preventDefault();
    };
    const down = (event: PointerEvent): void => {
      // A new press starts clean. A drag on the room ends with its pointerup and no click, and the click that was
      // to be kept from the planner would otherwise be the person's next tap, wherever it lands. (A pointer's id is
      // used again by its next press: whatever the last one left is forgotten.)
      owned.delete(event.pointerId);
      elsewhere.delete(event.pointerId);
      swallowClick = false;
      // A press that goes down while the show has the room is the show's, whatever it does to the show below: the
      // touch arbiter may hear it after this, once the show is over, and must not lift a piece with it (recall.ts).
      if (stage.current.kind !== "idle") takePressForTheShow(event);
      // One that goes down off the room (on the Skip, on the chrome, on the arrival's curtain) is not the planner's to
      // hear, now or as it moves onto the room: it never heard the press. What it does on the room is kept from it.
      if (stage.current.kind !== "idle" && !onTheRoom(event.target)) elsewhere.add(event.pointerId);
      // A press on the arrival's curtain (or its links) is not the show's at all (AH1).
      const phase = usePlannerArrivalStore.getState().phase;
      if (isThresholdCovering(phase)) {
        notePressOverShow(false);
        return;
      }
      // As the curtain dissolves the room fades in with its show still held. A press on it is kept from the planner,
      // whose pieces are still hidden, but it neither hurries nor ends a show that has not begun (the lead's R3).
      if (isThresholdActive(phase) && stage.current.kind === "holding") {
        notePressOverShow(false);
        if (onTheRoom(event.target)) {
          swallow(event);
          owned.add(event.pointerId);
        }
        return;
      }
      // Present asks about the press behind its click: one that went down over the show starts no replay as it
      // lets go (recall.ts, requestAssemblyReplay).
      notePressOverShow(stage.current.kind !== "idle" || ending.current !== null);
      // The Skip control answers its own presses, in the held ending too: taken here first, a press on it
      // brought the planner back and left the control, now at rest, to read its click as a replay.
      if (event.target instanceof Element && event.target.closest(".assembly-replay") !== null) return;
      if (stage.current.kind === "idle") {
        // A press during the held ending brings the planner back and is the planner's own.
        if (ending.current !== null) returnPlanner();
        return;
      }
      // A press is a skip: the first plays the show on at speed, a second goes straight to the end. Where the
      // device asks for reduced motion the first press ends it (recall.ts, pressEndsAssembly). The second click of
      // the double-click that asked for the show is not a skip: it is still that press, and changes nothing.
      if (!pressBelongsToTheAsking(event.timeStamp)) {
        if (pressEndsAssembly(useAssemblyRecallStore.getState().fast, prefersReducedMotion())) skip();
        else speedUpAssembly();
      }
      // A press on the room only skips: it does not also select or start a drag.
      if (onTheRoom(event.target)) {
        swallow(event);
        owned.add(event.pointerId);
      }
    };
    const move = (event: PointerEvent): void => {
      // A pointer the show took is the show's until it lets go. Its moves reach nothing of the planner's: from a press
      // the planner never heard, a move would start a box selection from wherever the last press was, and the lift
      // kept here would never end it. A mouse that moves with no button down let go where the page did not see it
      // (a context menu took the release): its press is over, and its moves are the planner's again.
      if (event.pointerType === "mouse" && event.buttons === 0) {
        owned.delete(event.pointerId);
        elsewhere.delete(event.pointerId);
      }
      if (owned.has(event.pointerId)) swallow(event);
      // One that went down off the room is the planner's own wherever it moves but on the room.
      else if (elsewhere.has(event.pointerId) && onTheRoom(event.target)) swallow(event);
    };
    const up = (event: PointerEvent): void => {
      if (!owned.delete(event.pointerId)) {
        // A pointer from elsewhere that lifts on the room is kept from the planner, which never heard its press. Its
        // lift on the Skip or the chrome is theirs, and so is the Skip's click: nothing here keeps it.
        if (elsewhere.delete(event.pointerId) && onTheRoom(event.target)) swallow(event);
        return;
      }
      swallow(event);
      swallowClick = true;
    };
    const cancelled = (event: PointerEvent): void => {
      // The browser took the gesture over (a scroll, a pinch): no release of this press is the show's to keep.
      owned.delete(event.pointerId);
      elsewhere.delete(event.pointerId);
    };
    const click = (event: MouseEvent): void => {
      if (!swallowClick) return;
      swallowClick = false;
      swallow(event);
      notePressOverShow(false);
    };
    // After the click has been answered (Present's own handler runs before this one), the press is over.
    const pressOver = (): void => { notePressOverShow(false); };
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("pointermove", move, true);
    window.addEventListener("pointerup", up, true);
    window.addEventListener("pointercancel", cancelled, true);
    window.addEventListener("click", click, true);
    window.addEventListener("click", pressOver);
    return () => {
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("pointermove", move, true);
      window.removeEventListener("pointerup", up, true);
      window.removeEventListener("pointercancel", cancelled, true);
      window.removeEventListener("click", click, true);
      window.removeEventListener("click", pressOver);
    };
  }, [get, returnPlanner, skip]);
  // The press under way is forgotten only as the Assembly leaves: the listeners above are set again whenever one of
  // their callbacks changes, which can be between a press going down and letting go.
  useEffect(() => () => { notePressOverShow(false); }, []);

  // Leaving (another room, walking, the timeline, a route change): the true state at once.
  const cancelOnLeave = useRef(cancel);
  cancelOnLeave.current = cancel;
  /** What an older Assembly puts back when it leaves while a newer one has the room: only what is its own. */
  const putOwnBack = useCallback((): void => {
    stage.current = { kind: "idle" };
    ending.current = null;
    handback.current = null;
    moveGroups(null);
    setLights(null);
  }, [moveGroups, setLights]);
  const putOwnBackOnLeave = useRef(putOwnBack);
  putOwnBackOnLeave.current = putOwnBack;
  const returnOnLeave = useRef(returnPlanner);
  returnOnLeave.current = returnPlanner;
  const mounted = useRef(false);
  const stagePlace = useRef<StagePlace | null>(null);
  useEffect(() => {
    mounted.current = true;
    // On its stage until it leaves: a replay asked for meanwhile (Present) is taken up here. While the show holds the
    // room or plays, a press on the room is the show's alone, by touch as by mouse. Leaving takes it off its stage only
    // if no newer Assembly has gone on since (recall.ts, goOnStage).
    const place = goOnStage(() => stage.current.kind !== "idle");
    stagePlace.current = place;
    return () => {
      mounted.current = false;
      place.leave();
    };
  }, []);
  useEffect(() => () => {
    // An older Assembly that leaves after a newer one has taken the room (a 3D view built again) goes quietly: the
    // room, the camera, the planner's layers and the request are the newer show's now, and giving any of them back
    // here would take them from it. What is its own, the furniture it moved and its windows' light, it puts back.
    if (stagePlace.current?.newerShowHasTheRoom() === true) {
      putOwnBackOnLeave.current();
      return;
    }
    const pending = useAssemblyRecallStore.getState().request;
    cancelOnLeave.current(true);
    // A held ending still under way: its layers come back with the planner.
    if (ending.current !== null) returnOnLeave.current();
    // Really leaving drops the request; React's development remount keeps it.
    if (pending !== null) window.setTimeout(() => { if (!mounted.current) consumeAssemblyRequest(pending); }, 0);
  }, []);

  // Development: the capture harness's handle (window.__assembly).
  useEffect(() => {
    if (!import.meta.env.DEV) return undefined;
    const director: AssemblyDirector = {
      play,
      setTime: (seconds) => {
        const current = stage.current;
        if (current.kind === "idle" && ending.current !== null) {
          ending.current.time = seconds;
          invalidate();
          return;
        }
        if (current.kind !== "playing") return;
        current.time = seconds;
        invalidate();
      },
      skip,
      cancel: () => { cancel(); },
      show: () => (stage.current.kind === "playing" ? stage.current.show : null),
      lastApplyMs: () => applyMs.current,
      frames: () => framesDrawn.current,
    };
    let uninstall: (() => void) | null = null;
    let live = true;
    void import("./capture-bridge.js").then(({ installAssemblyBridge }) => {
      if (live) uninstall = installAssemblyBridge(director, get);
    });
    return () => {
      live = false;
      uninstall?.();
    };
  }, [cancel, get, invalidate, play, skip]);

  useFrame((_state, delta) => {
    framesDrawn.current += 1;
    const rate = useAssemblyRecallStore.getState().fast ? FAST_RATE : 1;
    if (warmFrames.current > 0) {
      warmFrames.current -= 1;
      // Additive light at level 0 adds nothing to the picture.
      for (const light of lights) for (const mesh of light.meshes) mesh.visible = warmFrames.current > 0 || stage.current.kind !== "idle";
      invalidate();
    }
    const current = stage.current;
    const held = handback.current;
    if (current.kind === "idle" && held !== null) {
      // Runs after the orbit's own update: this frame draws the held framing.
      placeCamera(held);
      const { controls } = get();
      const resumed = typeof controls === "object" && controls !== null && "enabled" in controls && controls.enabled === true;
      if (resumed) handback.current = null;
      else invalidate();
    }
    const closing = ending.current;
    if (current.kind === "idle" && closing !== null) {
      if (!closing.manual) closing.time += Math.min(delta, LONGEST_STEP) * rate;
      if (closing.time >= closing.until) {
        returnPlanner();
      } else {
        // The room holds still, clear of the planner's working layers.
        const cockpit = useCockpitStore.getState();
        if (!cockpit.cameraInteractionActive) cockpit.setCameraInteractionActive(true);
        if (!closing.manual) invalidate();
      }
    }
    if (current.kind === "idle") return;
    const started = performance.now();
    const cockpit = useCockpitStore.getState();
    if (!cockpit.cameraInteractionActive) cockpit.setCameraInteractionActive(true);
    if (current.kind === "holding") {
      // The windows' light is drawn, at nothing, while the room is held: its shaders compile now.
      for (const light of lights) {
        light.level.value = 0;
        for (const mesh of light.meshes) mesh.visible = true;
      }
      // Pieces arriving in the store while the room is held are held too.
      moveGroups(EMPTY_ROOM);
      // While the Living Threshold curtain covers shader/surface setup, keep
      // holding the empty hall at the opening camera without surfacing Skip or
      // spending the empty-beat timer prematurely.
      if (isThresholdActive(usePlannerArrivalStore.getState().phase)) {
        stage.current = { ...current, since: started };
        invalidate();
        return;
      }
      if (!useAssemblyRecallStore.getState().active) {
        useAssemblyRecallStore.setState({ active: true, fast: false });
      }
      const surfaces = useHallViewStore.getState().surfaces;
      const surfacesIn = surfaces !== null && (surfaces.total <= 0 || surfaces.loaded + surfaces.failed >= surfaces.total);
      const waited = started - current.since;
      const furnished = usePlacementStore.getState().placedItems.length > 0;
      if (!furnished && waited >= SURFACES_WAIT_MS) {
        // The floor emptied under the hold (an undo, a co-editor): there is nothing to set, and the room is given back.
        cancel();
        return;
      }
      const ready = furnished && ((surfacesIn && waited >= EMPTY_BEAT_MS) || waited >= SURFACES_WAIT_MS);
      if (ready) {
        consumeAssemblyRequest(current.request);
        // Seen here from now on: by default it opens as placed next time.
        if (current.request.reason === "open" && current.configId !== null) markLayoutSeen(current.configId);
        play({ seed: assemblySeed(current.configId), manual: false, portrait: current.portrait });
      }
      invalidate();
      return;
    }
    const { show } = current;
    // The layout changed under the show (an edit, a co-editor, another layout): its true state at once.
    // The same layout handed over again is not a change: a store re-sync, or a save's answer, which gives new pieces
    // the ids the server chose (currentPieceId) and keeps each place as the layout stores it. The show then goes on,
    // each piece drawn under the id it goes by now.
    const placed = usePlacementStore.getState().placedItems;
    if (placed !== current.items) {
      if (!show.follow(placed, currentPieceId)) {
        cancel();
        return;
      }
      current.items = placed;
    }
    if (!current.manual) {
      // The waking frame's delta is the idle gap before it, not time the show has played.
      current.time += current.fresh ? 0 : Math.min(delta, LONGEST_STEP) * rate;
    }
    current.fresh = false;
    show.advanceTo(current.time);
    const frame = show.frame();
    if (frame === null) {
      finish(show.camera(), { time: current.time, manual: current.manual });
      applyMs.current = performance.now() - started;
      return;
    }
    publishFurniturePresentation(frame);
    moveGroups(frame);
    setLights(show);
    const camera = show.camera();
    if (camera !== null) placeCamera(camera);
    // The room's sun or moon shadows follow the pieces while they move (HallSunLight).
    publishFurnitureSettleFrame(show.playback.live());
    applyMs.current = performance.now() - started;
    if (!current.manual) invalidate();
  });

  return (
    <group name="grand-assembly">
      {lights.flatMap((light) => light.meshes.map((mesh) => <primitive key={mesh.uuid} object={mesh} />))}
    </group>
  );
}

export default GrandAssembly;
