import { useEffect, useLayoutEffect, useMemo, useRef, useCallback, useState } from "react";
import { useThree, useFrame } from "@react-three/fiber";
import { OrbitControls } from "@react-three/drei";
import { Euler, PerspectiveCamera, Vector3 } from "three";
import { captureFallbackCameraGoal } from "../lib/capture-fallback-camera.js";
import type { OrbitControls as OrbitControlsImpl } from "three-stdlib";
import type { SpaceDimensions } from "@omnitwin/types";
import { useBookmarkStore } from "../stores/bookmark-store.js";
import { useCatalogueStore } from "../stores/catalogue-store.js";
import { useCameraReferenceStore } from "../stores/camera-reference-store.js";
import { useGuidelineStore } from "../stores/guideline-store.js";
import { useMarkupStore } from "../stores/markup-store.js";
import { useMeasurementStore } from "../stores/measurement-store.js";
import { useSelectionStore } from "../stores/selection-store.js";
import { useCockpitStore } from "../stores/cockpit-store.js";
import { touchOwnsFinger, useTouchGestureStore } from "../stores/touch-gesture-store.js";
import { sampleTransition } from "../lib/camera-animation.js";
import { sampleCameraTour } from "../lib/camera-tour.js";
import { applyCameraTourPose } from "../lib/camera-tour-controls.js";
import { finishPlannerShowcaseTour, plannerShowcaseStillCurrent } from "../lib/planner-showcase.js";
import {
  HUMAN_POV_TARGET_DISTANCE_M,
  computeHumanPovLookAngles,
  isHumanPovPointerButton,
  type HumanPovLookAngles,
} from "../lib/human-pov-camera.js";
import {
  DAMPING_FACTOR,
  DAMPING_SETTLE_FRAMES,
  MAX_POLAR_ANGLE,
  MIN_POLAR_ANGLE,
  PAN_KEYS,
  ZOOM_FRICTION,
  ZOOM_IMPULSE,
  ZOOM_VELOCITY_THRESHOLD,
  computeCameraTarget,
  computeDefaultCameraPosition,
  computeDistanceLimits,
  computeKeyboardPanDirection,
  computeKeyboardPanStep,
  computePanBounds,
  computeZoomFrameScale,
  holdOrbitTarget,
  isCameraKeyboardInputLocked,
  isCameraKeyboardPanSuspendedByPlannerState,
  zoomWhileFingersDown,
  type CameraKeyboardPlannerState,
  type FloorFootprint,
} from "../lib/camera-rig.js";
import { arrowHeldOnTheView, useEscapeLayer, usePlannerKeyBindings } from "../lib/planner-keys.js";
import { watchViewHand, type ViewHand } from "../lib/view-hand.js";

export {
  DAMPING_FACTOR,
  DAMPING_SETTLE_FRAMES,
  EDGE_SCROLL_ZONE,
  MAX_POLAR_ANGLE,
  MIN_POLAR_ANGLE,
  PAN_SPEED,
  ZOOM_FRICTION,
  ZOOM_IMPULSE,
  ZOOM_VELOCITY_THRESHOLD,
  computeCameraTarget,
  computeDefaultCameraPosition,
  computeDistanceLimits,
  computeEdgeScrollDirection,
  computeKeyboardPanDirection,
  computePanBounds,
  isCameraKeyboardInputLocked,
  isCameraKeyboardPanSuspendedByPlannerState,
  type CameraKeyboardPlannerState,
} from "../lib/camera-rig.js";

// ---------------------------------------------------------------------------
// Keyboard state tracking
// ---------------------------------------------------------------------------

/** Shared keyboard state — tracks which pan keys are currently held. */
const keyboardKeys = new Set<string>();

function readCameraKeyboardPlannerState(): CameraKeyboardPlannerState {
  const catalogue = useCatalogueStore.getState();
  const selection = useSelectionStore.getState();
  return {
    catalogueDrawerOpen: catalogue.drawerOpen,
    catalogueSelectionActive: catalogue.selectedItemId !== null,
    catalogueDragActive: catalogue.dragActive,
    cameraReferenceDraftOpen: useCameraReferenceStore.getState().draft !== null,
    guidelineActive: useGuidelineStore.getState().active,
    markupActive: useMarkupStore.getState().active,
    measurementActive: useMeasurementStore.getState().active,
    selectedItemCount: selection.selectedIds.size,
    marqueeActive: selection.marqueeActive,
  };
}

function isCameraKeyboardPanSuspended(): boolean {
  return isCameraKeyboardPanSuspendedByPlannerState(readCameraKeyboardPlannerState());
}

/**
 * Applies at once whatever an earlier drag or turn left the orbit coasting
 * through, so that its next update adds nothing. OrbitControls' update()
 * applies that coast whether or not the controls are on, so a takeover drains
 * it first, as a glide, a room's opening, Walk's exit, the hall's stage and the
 * tour do; docs/engineering/planner-camera.md names those that do not yet (T-806).
 */
function drainOrbitCoast(controls: OrbitControlsImpl): void {
  const damping = controls.enableDamping;
  controls.enableDamping = false;
  controls.update();
  controls.enableDamping = damping;
}

// ---------------------------------------------------------------------------
// Props
// ---------------------------------------------------------------------------

export interface CameraRigProps {
  readonly dimensions: SpaceDimensions;
  /**
   * Where the room's outline lies on the floor (its box): every pan is held
   * within it and its margin. Null for a room drawn about its origin from its
   * width and length.
   */
  readonly footprint?: FloorFootprint | null;
  readonly smoothControls?: boolean;
  /** A frozen timeline camera owns the canvas without changing the live rig. */
  readonly suspended?: boolean;
  /** Non-null only for terminal room-content failure, scoped to plan/source. */
  readonly captureUnavailableKey?: string | null;
  /**
   * A room's own opening framing on landscape screens (the Grand Hall's
   * three-quarter view). Must be a stable object. Portrait keeps the generic
   * interior angle. A function is asked for the framing at the window's
   * aspect (width over height), as a surveyed room's chosen view backs away
   * on a narrower window; it too must be stable, and while the camera has
   * not moved from it a resize asks it again.
   */
  readonly defaultPose?: OpeningPose | ((aspect: number) => OpeningPose) | null;
  /** Told each time the opening framing is applied: true when it was `defaultPose`. */
  readonly onOpeningPose?: (usedDefaultPose: boolean) => void;
}

/** Where the camera stands and what it looks at, in the room's frame (metres). */
interface OpeningPose {
  readonly position: readonly [number, number, number];
  readonly target: readonly [number, number, number];
}

/** A room's own opening framing for a landscape window of `aspect`: a fixed pose as given, a fitted one asked for it. */
function openingAt(pose: CameraRigProps["defaultPose"], aspect: number): OpeningPose | null {
  if (pose === undefined || pose === null) return null;
  return typeof pose === "function" ? pose(aspect) : pose;
}

interface PlannerCameraPose {
  readonly position: Vector3;
  readonly target: Vector3;
}

interface HumanPovDragState {
  readonly pointerId: number;
  readonly startX: number;
  readonly startY: number;
  readonly startAngles: HumanPovLookAngles;
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

/**
 * RTS-style camera rig (StarCraft 2 feel) for venue planning.
 *
 * Controls:
 * - Arrow keys (nothing selected): Pan camera across the room
 * - Scroll wheel: Inertial zoom in/out (momentum-based, smooth coast)
 * - Right-click drag: Orbit (rotate around look-at point)
 * - Middle-click drag, or shift with the right button: Pan
 * - Two fingers: Pan, and pinch to zoom; one finger orbits
 * - Left-click: Reserved for object selection (no camera action)
 *
 * Pan speed scales with zoom distance (closer = slower, further = faster).
 * Every pan holds the orbit target within the room's bounds (computePanBounds:
 * the floor plan with a fifth of each side as margin, and as far below the
 * floor and above the ceiling as that reaches across the room) and moves the
 * camera by the same correction, so at a bound the view stops without turning
 * (T-724).
 */
export function CameraRig({ dimensions, footprint = null, smoothControls = true, suspended = false, captureUnavailableKey = null, defaultPose = null, onOpeningPose }: CameraRigProps): React.ReactElement {
  const { camera, gl, invalidate, size } = useThree();
  const suspendedRef = useRef(suspended);
  suspendedRef.current = suspended;
  const previouslySuspended = useRef(suspended);
  const pendingCaptureRecovery = useRef<{ readonly key: string; flowOverWalk: boolean } | null>(null);
  /** Recovers from a capture failure; `afterWalk` when Walk's exit has just put the orbit's pose back. */
  const recoverCapture = useRef<(afterWalk?: boolean) => void>(() => {});
  const [recoveryLimit, setRecoveryLimit] = useState<{ readonly key: string; readonly distance: number } | null>(null);
  const recoveryActive = captureUnavailableKey !== null && recoveryLimit?.key === captureUnavailableKey;
  const controlsRef = useRef<OrbitControlsImpl>(null);
  const tourNeedsFirstFrame = useRef(true);
  /** The glide whose clock has started (keyed by its stable start pose). */
  const transitionClockOwner = useRef<readonly number[] | null>(null);
  const humanPovActiveRef = useRef(false);
  const humanPovRestorePoseRef = useRef<PlannerCameraPose | null>(null);
  const humanPovDragRef = useRef<HumanPovDragState | null>(null);
  const humanPovAnglesRef = useRef<HumanPovLookAngles>({ yaw: 0, pitch: 0 });
  const humanPovEuler = useRef(new Euler(0, 0, 0, "YXZ"));
  const humanPovForward = useRef(new Vector3());


  // Parents may select a new immutable snapshot object at a timeline midpoint
  // even when its numeric room envelope is unchanged. Stabilise the bounds so
  // that identity-only endpoint changes do not reset the planning camera.
  const stableDimensions = useMemo<SpaceDimensions>(() => ({
    width: dimensions.width,
    length: dimensions.length,
    height: dimensions.height,
  }), [dimensions.height, dimensions.length, dimensions.width]);

  const ordinaryLimits = computeDistanceLimits(stableDimensions);
  const limits = { ...ordinaryLimits, maxDistance: recoveryActive
    ? Math.max(ordinaryLimits.maxDistance, recoveryLimit.distance) : ordinaryLimits.maxDistance };
  // The pan hold reads the current room's bounds from here (T-724).
  const bounds = computePanBounds(stableDimensions, footprint);
  const boundsRef = useRef(bounds);
  boundsRef.current = bounds;

  // Ordinary poses remain aspect-aware: portrait uses the captured interior
  // angle; landscape uses the elevated planning composition. Terminal capture
  // failure has a separate one-shot overview and must not reset on resize.
  const aspect = size.width / Math.max(size.height, 1);
  // Worked out once for each pose and window shape, so the opening below is applied again only when one of them changes.
  const openingPose = useMemo(() => (aspect >= 1.2 ? openingAt(defaultPose, aspect) : null), [aspect, defaultPose]);
  const onOpeningPoseRef = useRef(onOpeningPose);
  onOpeningPoseRef.current = onOpeningPose;
  const target = useMemo(
    () => openingPose?.target ?? computeCameraTarget(stableDimensions, aspect),
    [openingPose, stableDimensions, aspect],
  );
  // Custom inertial zoom — scroll ticks add velocity, friction decays it
  const zoomVelocity = useRef(0);
  /** The arrival the opening pose was applied for, and where that left the camera. */
  const opened = useRef<{ readonly dimensions: SpaceDimensions; readonly pose: CameraRigProps["defaultPose"]; readonly position: Vector3 } | null>(null);
  /** The view as of the camera's last change: what a resize keeps once the camera has left the opening pose. */
  const heldTarget = useRef<Vector3 | null>(null);
  /**
   * Whether a person or a glide has moved the camera since this room arrived: a
   * gesture's move, the wheel's zoom, the arrow pan, a glide. The capture's
   * recovery reads it beside the position compare, so a room whose opening was
   * skipped (Walk, a person's-eye view or a tour held the camera as it arrived)
   * does not count as unmoved however the camera has been turned since (T-806).
   */
  const movedSinceArrival = useRef(false);
  useEffect(() => { movedSinceArrival.current = false; }, [stableDimensions]);
  /**
   * Whether the orbit's own gesture or its settle is under way: from the
   * controls' start (for a finger the touch arbiter held, from its hand-over of
   * the orbit or pinch, if the controls took that finger) until the settle timer
   * ends it, or Walk or a suspension takes the camera (a glide, a tour or the
   * person's-eye view does not end it). Only then is a change of the controls a
   * person's move. The cockpit's
   * cameraInteractionActive is no proof of that: PlannerScene also holds it for a
   * moment after a wheel tick or a button's release, Walk's look included, when
   * the change may be the rig's own (Walk's restore, a room's opening) (T-806).
   */
  const orbitGesture = useRef(false);
  /**
   * Whether the controls took the gesture now under way: their start was heard
   * (a finger the touch arbiter holds included) and their end has not come. A
   * finger that lands while the controls are off (the person's-eye view, a tour,
   * a glide, a suspension) never starts them: alone, it turns nothing even once
   * they are back on, and its lift brings no end (T-806).
   */
  const controlsTookGesture = useRef(false);
  useEffect(() => {
    if (suspendedRef.current || previouslySuspended.current || captureUnavailableKey !== null) return;
    if (humanPovActiveRef.current || walkActiveRef.current || useBookmarkStore.getState().tour !== null) return;
    const controls = controlsRef.current;
    const last = opened.current;
    // A resize (window, browser zoom, rotation, devtools) is no new arrival:
    // once the camera has left the pose it opened on (a hand, a glide, a tour),
    // it keeps its view (A-04). R3F may have set the orbit target anew at a
    // portrait-landscape crossing; the view's own target is put back.
    if (last !== null && last.dimensions === stableDimensions && last.pose === defaultPose
      && camera.position.distanceToSquared(last.position) > 1e-8) {
      const held = heldTarget.current;
      if (controls !== null && held !== null && !controls.target.equals(held)) {
        controls.target.copy(held);
        controls.update();
        invalidate();
      }
      return;
    }
    const [x, y, z] = openingPose?.position ?? computeDefaultCameraPosition(stableDimensions, aspect);
    // A coast or a zoom still carrying the camera from before the room opened
    // ends here, so the room opens exactly where it opens (T-806).
    if (controls !== null) drainOrbitCoast(controls);
    zoomVelocity.current = 0;
    camera.position.set(x, y, z);
    camera.lookAt(target[0], target[1], target[2]);
    if (controls !== null) {
      controls.target.set(target[0], target[1], target[2]);
      controls.update();
      (heldTarget.current ??= new Vector3()).copy(controls.target);
    }
    opened.current = { dimensions: stableDimensions, pose: defaultPose, position: camera.position.clone() };
    // The room opens here: nothing has moved the camera since (the drain above included).
    movedSinceArrival.current = false;
    // A glide under way still owns where the camera ends up.
    if (useBookmarkStore.getState().transition === null) onOpeningPoseRef.current?.(openingPose !== null);
    invalidate();
  }, [camera, stableDimensions, target, aspect, invalidate, captureUnavailableKey, openingPose, defaultPose]);
  useEffect(() => { previouslySuspended.current = suspended; }, [suspended]);

  // Keyboard input — single keydown handler tracks state AND wakes demand-mode frame loop.
  // Uses stable ref to invalidate so the effect runs only once (mount/unmount).
  const invalidateRef = useRef(invalidate);
  invalidateRef.current = invalidate;

  const syncHumanPovTarget = useCallback((): void => {
    const controls = controlsRef.current;
    if (controls === null) return;
    const forward = humanPovForward.current;
    forward.set(0, 0, -1).applyQuaternion(camera.quaternion).normalize();
    controls.target.copy(camera.position).addScaledVector(forward, HUMAN_POV_TARGET_DISTANCE_M);
    controls.update();
    invalidate();
  }, [camera, invalidate]);

  const readHumanPovAngles = useCallback((): HumanPovLookAngles => {
    const euler = humanPovEuler.current;
    euler.setFromQuaternion(camera.quaternion, "YXZ");
    return {
      yaw: euler.y,
      pitch: euler.x,
    };
  }, [camera]);

  const applyHumanPovLook = useCallback((angles: HumanPovLookAngles): void => {
    humanPovAnglesRef.current = angles;
    humanPovEuler.current.set(angles.pitch, angles.yaw, 0, "YXZ");
    camera.quaternion.setFromEuler(humanPovEuler.current);
    syncHumanPovTarget();
  }, [camera, syncHumanPovTarget]);

  const savePlannerPoseBeforeHumanPov = useCallback((): void => {
    const controls = controlsRef.current;
    if (controls === null || humanPovRestorePoseRef.current !== null) return;
    humanPovRestorePoseRef.current = {
      position: camera.position.clone(),
      target: controls.target.clone(),
    };
  }, [camera]);

  const enterHumanPovMode = useCallback((): void => {
    const controls = controlsRef.current;
    if (controls === null) return;
    humanPovActiveRef.current = true;
    humanPovDragRef.current = null;
    humanPovAnglesRef.current = readHumanPovAngles();
    keyboardKeys.clear();
    controls.enabled = false;
    syncHumanPovTarget();
  }, [readHumanPovAngles, syncHumanPovTarget]);

  const leaveHumanPovMode = useCallback((restorePlannerPose: boolean): void => {
    const controls = controlsRef.current;
    humanPovActiveRef.current = false;
    humanPovDragRef.current = null;
    keyboardKeys.clear();

    if (controls !== null) {
      controls.enabled = true;
      const restorePose = humanPovRestorePoseRef.current;
      if (restorePlannerPose && restorePose !== null) {
        camera.position.copy(restorePose.position);
        controls.target.copy(restorePose.target);
        controls.update();
      }
    }

    humanPovRestorePoseRef.current = null;
    useBookmarkStore.setState({ activeReferenceId: null });
    invalidate();
  }, [camera, invalidate]);

  // ── Walk mode ──────────────────────────────────────────────────────────
  // The cockpit's walk toggle puts InteriorCamera in charge of the default
  // camera. The rig yields exactly the way it does for human POV: controls
  // disabled, keyboard state cleared, planner pose saved on entry and restored
  // on exit. Entering walk exits human POV first — two eye-level owners at
  // once would fight over the same camera.
  const walkActiveRef = useRef(false);
  const walkRestorePoseRef = useRef<{ position: Vector3; target: Vector3 } | null>(null);

  const applyWalkMode = useCallback((walk: boolean): void => {
    if (suspendedRef.current) return;
    if (walk === walkActiveRef.current) return;
    const controls = controlsRef.current;
    if (walk && humanPovActiveRef.current) leaveHumanPovMode(false);
    walkActiveRef.current = walk;
    keyboardKeys.clear();
    // Walk takes the camera, and gives it back: the orbit's gesture is over, so neither is a move of a person's.
    orbitGesture.current = false;
    if (walk) {
      if (controls !== null) {
        if (walkRestorePoseRef.current === null) {
          walkRestorePoseRef.current = {
            position: camera.position.clone(),
            target: controls.target.clone(),
          };
        }
        controls.enabled = false;
      }
      return;
    }
    if (controls !== null) {
      // A tour is already the next owner when PlannerScene yields Walk.
      // Restoring the old orbit pose here flashes it before the first frame.
      const tourOwnsCamera = useBookmarkStore.getState().tour !== null;
      controls.enabled = !tourOwnsCamera;
      const pose = walkRestorePoseRef.current;
      if (!tourOwnsCamera && pose !== null) {
        // A coast left as Walk began waited out the walk: drained, or the
        // restored view would drift off where the walk began (T-806).
        drainOrbitCoast(controls);
        camera.position.copy(pose.position);
        controls.target.copy(pose.target);
        controls.update();
      }
    }
    walkRestorePoseRef.current = null;
    recoverCapture.current(true);
    invalidate();
  }, [camera, invalidate, leaveHumanPovMode]);

  useEffect(() => {
    applyWalkMode(useCockpitStore.getState().walkMode);
    const unsubscribe = useCockpitStore.subscribe((state, previous) => {
      // A new lens choice after failure is fresh user intent, including leaving
      // and re-entering Flow while a frozen preview delays the handoff.
      if (state.activeMode !== previous.activeMode && pendingCaptureRecovery.current !== null) {
        pendingCaptureRecovery.current.flowOverWalk = false;
      }
      applyWalkMode(state.walkMode);
    });
    return () => {
      unsubscribe();
      pendingCaptureRecovery.current = null;
      // Unmounting mid-walk must not leave the store claiming a mode that no
      // longer has a camera behind it.
      applyWalkMode(false);
    };
  }, [applyWalkMode]);

  // Capture failure or explicit room state can change the live owner while
  // preview holds the camera. Reconcile after preview's layout-effect restore.
  useEffect(() => {
    if (!suspended) applyWalkMode(useCockpitStore.getState().walkMode);
  }, [suspended, applyWalkMode]);

  useEffect(() => {
    if (useBookmarkStore.getState().tour !== null) {
      if (controlsRef.current !== null) controlsRef.current.enabled = false;
      invalidateRef.current();
    }
    return useBookmarkStore.subscribe((state, previousState) => {
      if (
        state.pendingNavigationId !== null &&
        state.pendingNavigationId !== previousState.pendingNavigationId
      ) {
        invalidateRef.current();
      }
      // A demand-loop delta includes idle time before playback began. The
      // first rendered tour frame establishes its own clock; a new path or
      // an explicit rewind also starts a fresh first-frame boundary.
      if (state.tour === null) tourNeedsFirstFrame.current = true;
      if (state.tour !== null && (previousState.tour === null
        || state.tour.legs !== previousState.tour.legs
        || state.tour.elapsedSec < previousState.tour.elapsedSec)) {
        tourNeedsFirstFrame.current = true;
        if (controlsRef.current !== null) controlsRef.current.enabled = false;
        keyboardKeys.clear();
        invalidateRef.current();
      }
    });
  }, []);

  // Keys (T-671 slice 5), through the planner's one keyboard owner. The
  // arrows pan the orbit camera while nothing is selected (with a selection
  // they nudge it, and in Walk they walk); W A S D no longer pan.
  usePlannerKeyBindings([{
    keys: [...PAN_KEYS].map((code) => ({ code })),
    repeat: true,
    when: () => !suspendedRef.current && !useCockpitStore.getState().walkMode && !isCameraKeyboardPanSuspended(),
    run: (event) => {
      keyboardKeys.add(event.code);
      invalidateRef.current();
    },
    release: (event) => {
      if (event === null) keyboardKeys.clear();
      else keyboardKeys.delete(event.code);
    },
  }]);
  useEffect(() => () => { keyboardKeys.clear(); }, []);

  // Leaving a saved viewpoint, by Escape or by Exit POV on the command deck:
  // a flight into it still under way stops, and the planner's own view comes
  // back with orbit and zoom.
  const leaveSavedViewpoint = useCallback((): void => {
    useBookmarkStore.setState({ pendingNavigationId: null, transition: null });
    leaveHumanPovMode(true);
  }, [leaveHumanPovMode]);

  // Esc on the camera's own moves, each before anything else steps back: it
  // stops Present and hands control straight back; it stops a bookmark move
  // where it is (a camera move must never lock input behind an animation);
  // and it leaves the person's-eye view, restoring the planner's pose.
  useEscapeLayer("operation", {
    open: () => {
      if (suspendedRef.current) return false;
      const store = useBookmarkStore.getState();
      return store.tour !== null
        || (store.transition !== null && store.activeReferenceId === null)
        || humanPovActiveRef.current || humanPovRestorePoseRef.current !== null || store.activeReferenceId !== null;
    },
    onEscape: () => {
      const store = useBookmarkStore.getState();
      if (store.tour !== null) {
        finishPlannerShowcaseTour(store.tour);
      } else if (store.transition !== null && store.activeReferenceId === null) {
        useBookmarkStore.setState({ transition: null, pendingNavigationId: null });
      } else {
        leaveSavedViewpoint();
      }
      invalidateRef.current();
    },
  });

  // The viewpoint can also end in the store, not here: Exit POV on the command
  // deck clears it, as do deleting the viewpoint while looking through it and
  // Present started from it. The rig follows, so none of them leaves the camera
  // held at eye height with orbit and zoom off. A suspended rig is left to the
  // preview holding the camera, and follows once it lets go.
  const followEndedViewpoint = useCallback((): void => {
    if (suspendedRef.current) return;
    const store = useBookmarkStore.getState();
    if (store.activeReferenceId !== null) return;
    if (!humanPovActiveRef.current && humanPovRestorePoseRef.current === null) return;
    if (store.tour !== null) {
      // Present has the camera now, and gives the orbit back when it ends.
      leaveHumanPovMode(false);
      if (controlsRef.current !== null) controlsRef.current.enabled = false;
      return;
    }
    leaveSavedViewpoint();
  }, [leaveHumanPovMode, leaveSavedViewpoint]);
  useEffect(() => useBookmarkStore.subscribe((state, previous) => {
    if (state.activeReferenceId !== null || previous.activeReferenceId === null) return;
    if (state.transition !== null && state.transition !== previous.transition) {
      // A view chosen outside the frame loop has begun its glide: the eye view
      // ends where it is, and the glide carries the camera on from there.
      if (!suspendedRef.current && (humanPovActiveRef.current || humanPovRestorePoseRef.current !== null)) {
        leaveHumanPovMode(false);
      }
      return;
    }
    followEndedViewpoint();
  }), [followEndedViewpoint, leaveHumanPovMode]);
  useEffect(() => {
    if (!suspended) followEndedViewpoint();
  }, [suspended, followEndedViewpoint]);

  // Reusable vectors to avoid per-frame allocation
  const panDelta = useRef(new Vector3());
  const zoomDir = useRef(new Vector3());

  /** Where the target stood as the orbit's running update began: the pan that update applies is held against it. */
  const panFrom = useRef(new Vector3());
  /** Whether the orbit's update is running: the hold touches only the pan it applies. */
  const panning = useRef(false);
  /** Where the target stood before an arrow key's step. */
  const keyPanFrom = useRef(new Vector3());

  // Every pan holds the target within the room's bounds, the camera moved by
  // the same correction (T-724). OrbitControls pans in its update() and
  // nowhere else: each move of a drag or of two fingers, and each step of the
  // coast after release, adds to the target there. So the hold wraps that
  // update and holds just what it adds, against where the target stood as it
  // began: at "change", which the update sends once the camera has moved over
  // a millimetre from where it last reported, so that the rig's own record of
  // the view, and any "change" listener added after drei's, read the held
  // target; and as it returns, for the moves it does not report. Whatever
  // code places between updates (a glide, a tour, the hall's stage, the
  // opening, a restore) is never held, so a target code leaves outside the
  // bounds stays there: a pan may bring it back towards the room but carry it
  // no further out. The arrow keys move the target themselves and hold their
  // own step.
  const holdPan = useCallback((controls: OrbitControlsImpl): void => {
    if (panning.current) holdOrbitTarget(controls.target, controls.object.position, boundsRef.current, panFrom.current);
  }, []);
  // drei makes the controls once for each camera, so this wraps each one it makes.
  useEffect(() => {
    const controls = controlsRef.current;
    if (controls === null) return;
    const update = controls.update;
    controls.update = (): void => {
      // An update asked for while one runs (by something that heard its "change") is part of that one.
      if (panning.current) {
        update.call(controls);
        return;
      }
      panFrom.current.copy(controls.target);
      panning.current = true;
      try {
        update.call(controls);
        holdPan(controls);
      } finally {
        panning.current = false;
      }
    };
    return () => { controls.update = update; };
  }, [camera, holdPan]);

  // Damping decay — after an OrbitControls interaction (orbit, pan),
  // keep rendering frames so damping can interpolate smoothly.
  const dampingFrames = useRef(0);
  const cameraInteractionClearTimer = useRef<number | null>(null);

  const clearCameraInteractionTimer = useCallback((): void => {
    if (cameraInteractionClearTimer.current === null) return;
    window.clearTimeout(cameraInteractionClearTimer.current);
    cameraInteractionClearTimer.current = null;
  }, []);

  /** The orbit's gesture is a person's from here: a settle still running from an earlier one is over. */
  const beginOrbitGesture = useCallback((): void => {
    if (suspendedRef.current) return;
    clearCameraInteractionTimer();
    orbitGesture.current = true;
    useCockpitStore.getState().setCameraInteractionActive(true);
  }, [clearCameraInteractionTimer]);

  /** The controls' start. */
  const markCameraInteractionActive = useCallback((): void => {
    controlsTookGesture.current = true;
    // A finger the touch arbiter holds may yet place, lift or tap: it is the
    // camera's only once the arbiter says orbit or pinch (below).
    if (touchOwnsFinger(useTouchGestureStore.getState().mode)) return;
    beginOrbitGesture();
  }, [beginOrbitGesture]);

  // The touch arbiter (SelectionSystem.tsx) holds the orbit while a finger may
  // yet place, lift or tap, and hands it over when the finger turns out to be
  // looking round. The orbit took the touch's start as usual, so once it may
  // rotate again it catches up from where the finger landed. A finger the
  // controls never took (it landed while they were off) is no gesture of the
  // orbit's: its lift would bring no end to close it, and an earlier gesture's settle
  // runs on.
  useEffect(() => useTouchGestureStore.subscribe((state, previous) => {
    const controls = controlsRef.current;
    if (controls !== null && state.cameraHeld !== previous.cameraHeld) controls.enableRotate = !state.cameraHeld;
    if ((state.mode === "orbit" || state.mode === "two") && state.mode !== previous.mode && controlsTookGesture.current) {
      beginOrbitGesture();
    }
  }), [beginOrbitGesture]);

  const markCameraInteractionSettling = useCallback((): void => {
    // The controls' end: the gesture they took is over.
    controlsTookGesture.current = false;
    if (suspendedRef.current) return;
    clearCameraInteractionTimer();
    cameraInteractionClearTimer.current = window.setTimeout(() => {
      cameraInteractionClearTimer.current = null;
      orbitGesture.current = false;
      useCockpitStore.getState().setCameraInteractionActive(false);
    }, DAMPING_SETTLE_FRAMES * 16);
  }, [clearCameraInteractionTimer]);

  const onControlsChange = useCallback(() => {
    const controls = controlsRef.current;
    // Held first, so the view kept for a resize is the held one.
    if (controls !== null) holdPan(controls);
    if (suspendedRef.current) return;
    // A move under the orbit's own gesture (a drag, a finger, its coast): a person moved it.
    if (orbitGesture.current) movedSinceArrival.current = true;
    if (controls !== null) (heldTarget.current ??= new Vector3()).copy(controls.target);
    dampingFrames.current = smoothControls ? DAMPING_SETTLE_FRAMES : 0;
    invalidate();
  }, [holdPan, invalidate, smoothControls]);

  useEffect(() => () => {
    clearCameraInteractionTimer();
    orbitGesture.current = false;
    useCockpitStore.getState().setCameraInteractionActive(false);
  }, [clearCameraInteractionTimer]);

  // A hand on the view (lib/view-hand.ts): a pointer pressed on the canvas
  // (any button, a finger, a pen), a wheel turned a moment ago, the camera's
  // own gesture or a piece dragged in from the catalogue (T-806). Kept for as
  // long as the canvas it listens to, so no render forgets a pointer held down.
  const viewHand = useRef<ViewHand | null>(null);
  const canvasElement = gl.domElement;
  useEffect(() => {
    const hand = watchViewHand(canvasElement);
    viewHand.current = hand;
    return () => {
      hand.dispose();
      if (viewHand.current === hand) viewHand.current = null;
    };
  }, [canvasElement]);

  // Restoring Walk runs synchronously inside the capture handoff below.
  // Keep this callback current without changing
  // applyWalkMode's identity (which would tear down its saved-pose ownership).
  recoverCapture.current = (afterWalk = false) => {
    const pending = pendingCaptureRecovery.current;
    if (pending === null || pending.key !== captureUnavailableKey || suspendedRef.current) return;
    const bookmarks = useBookmarkStore.getState();
    if (humanPovActiveRef.current || bookmarks.activeReferenceId !== null
      || bookmarks.tour !== null || bookmarks.transition !== null || bookmarks.pendingNavigationId !== null
      || useCockpitStore.getState().layerMode === "mesh"
      || (useCockpitStore.getState().activeMode === "flow" && !pending.flowOverWalk)) {
      pendingCaptureRecovery.current = null;
      return;
    }
    if (walkActiveRef.current || useCockpitStore.getState().walkMode) return;
    const controls = controlsRef.current;
    if (controls === null || !(camera instanceof PerspectiveCamera)) return;
    pendingCaptureRecovery.current = null;
    const goal = captureFallbackCameraGoal(stableDimensions, camera.position.toArray(),
      controls.target.toArray(), aspect, camera.getEffectiveFOV());
    const maxDistance = Math.max(ordinaryLimits.maxDistance, goal.distance * 1.05);
    const far = Math.max(camera.far, goal.distance + Math.hypot(stableDimensions.width, stableDimensions.length, stableDimensions.height));
    // The overview is for a camera nobody has taken (T-806). With a hand on
    // the view (a pointer pressed on it, a wheel a moment ago, an arrow key
    // held that went to the view, a pan or a nudge, not a caret's or a slider's:
    // lib/planner-keys.ts decides that at each keydown), or with the camera
    // moved since this room arrived (by a person or a glide: movedSinceArrival;
    // or by anything, the hall's stage too, since its opening placed it), the
    // recovery moves nothing. It gives only the overview's reach
    // (its distance from the overview's aim, and a twentieth) and far plane,
    // where those exceed the ordinary ones. Walk's exit has just put the
    // orbit's own pose back in place of the walk, so the overview follows it there.
    const last = opened.current;
    const movedSinceOpening = movedSinceArrival.current || (last !== null && last.dimensions === stableDimensions
      && camera.position.distanceToSquared(last.position) > 1e-8);
    const taken = !afterWalk && ((viewHand.current?.isOn(performance.now()) ?? false) || arrowHeldOnTheView()
      || movedSinceOpening);
    if (taken) {
      controls.maxDistance = maxDistance;
      camera.far = far;
      camera.updateProjectionMatrix();
    } else {
      keyboardKeys.clear();
      zoomVelocity.current = 0;
      dampingFrames.current = 0;
      // Drain old OrbitControls damping before applying the new pose.
      const damping = controls.enableDamping;
      controls.enableDamping = false;
      controls.update();
      controls.maxDistance = maxDistance;
      controls.target.fromArray(goal.target);
      camera.position.fromArray(goal.position);
      camera.far = far;
      camera.updateProjectionMatrix();
      controls.update();
      controls.enableDamping = damping;
    }
    setRecoveryLimit({ key: pending.key, distance: maxDistance });
    invalidate();
  };
  useLayoutEffect(() => {
    const cockpit = useCockpitStore.getState();
    pendingCaptureRecovery.current = captureUnavailableKey === null ? null : {
      key: captureUnavailableKey,
      // Flow selected over Interior has no orbit goal to preserve.
      flowOverWalk: cockpit.walkMode && cockpit.activeMode === "flow",
    };
    // Canvas commits through a separate reconciler: a PlannerScene effect can
    // run before this layout effect. Record the old owner here before yielding
    // Interior, so Flow over Interior cannot be mistaken for a new orbit choice.
    if (captureUnavailableKey !== null && cockpit.walkMode) cockpit.setWalkMode(false);
  }, [captureUnavailableKey]);
  // Also covers failure in orbit and failure received during a frozen preview;
  // preview restores its camera in layout effects before this handoff runs.
  useEffect(() => { recoverCapture.current(); }, [captureUnavailableKey, suspended]);

  useLayoutEffect(() => {
    if (!suspended) return;
    const controls = controlsRef.current;
    if (controls !== null) controls.enabled = false;
    keyboardKeys.clear();
    humanPovDragRef.current = null;
    zoomVelocity.current = 0;
    dampingFrames.current = 0;
    clearCameraInteractionTimer();
    // The timer that ends the orbit's gesture will not fire now: it ends here.
    orbitGesture.current = false;
    useCockpitStore.getState().setCameraInteractionActive(false);
    const clearPendingCamera = (): void => {
      const state = useBookmarkStore.getState();
      if (state.tour !== null || state.transition !== null || state.pendingNavigationId !== null) {
        useBookmarkStore.setState({ tour: null, transition: null, pendingNavigationId: null });
      }
    };
    clearPendingCamera();
    // Late async navigation cannot queue a live-camera replay behind preview.
    return useBookmarkStore.subscribe(clearPendingCamera);
  }, [suspended, clearCameraInteractionTimer]);

  // Use ref for invalidate to avoid re-registering wheel listener every render.
  // invalidate is a new function from useThree() each render, but its behavior
  // is stable, so capturing via ref prevents event listener thrashing.
  const invalidateWheelRef = useRef(invalidate);
  invalidateWheelRef.current = invalidate;

  useEffect(() => {
    const canvas = gl.domElement;

    function onWheel(event: WheelEvent): void {
      event.preventDefault();
      if (suspendedRef.current) return;
      if (humanPovActiveRef.current || walkActiveRef.current) return;
      const raw = event.deltaY;
      const delta = Math.sign(raw) * Math.min(Math.abs(raw), 150);
      const normalizedDelta = delta / 100;
      const controls = controlsRef.current;
      if (controls === null) return;
      const distance = camera.position.distanceTo(controls.target);
      zoomVelocity.current += normalizedDelta * ZOOM_IMPULSE * distance;
      invalidateWheelRef.current();
    }

    canvas.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      canvas.removeEventListener("wheel", onWheel);
    };
  }, [camera, gl]);

  // A wheel, or any press on the room (a button or a finger), during a plain
  // view glide stops it where it is and hands the camera over: nobody waits
  // with a hand on the mouse, and a click lands on what was aimed at, never on
  // something still gliding past. It must happen at the press: OrbitControls
  // only follows a gesture it saw begin, so a takeover delayed to a drag's
  // first move or a second finger would lose the drag or read a pinch as a
  // turn. A tour, a flight into a saved viewpoint and a suspended rig keep the
  // camera. Heard on the window's capture, so the controls are on again before
  // the same wheel or press reaches them.
  useEffect(() => {
    const canvas = gl.domElement;
    function takeOver(event: Event): void {
      if (event.target !== canvas) return;
      const store = useBookmarkStore.getState();
      if (suspendedRef.current || store.transition === null || store.tour !== null || store.activeReferenceId !== null) return;
      store.clearTransition();
      if (controlsRef.current !== null) controlsRef.current.enabled = true;
      invalidateWheelRef.current();
    }
    window.addEventListener("wheel", takeOver, { capture: true, passive: true });
    window.addEventListener("pointerdown", takeOver, { capture: true });
    return () => {
      window.removeEventListener("wheel", takeOver, { capture: true });
      window.removeEventListener("pointerdown", takeOver, { capture: true });
    };
  }, [gl]);

  // OrbitControls' zoom is the two-finger pinch's dolly, on only while a finger
  // is down; every wheel and trackpad has the inertial zoom above (on a
  // touch-first device both used to zoom one wheel turn).
  useEffect(() => zoomWhileFingersDown(window, (on) => {
    const controls = controlsRef.current;
    if (controls !== null) controls.enableZoom = on;
  }), []);

  useEffect(() => {
    const canvas = gl.domElement;

    function onContextMenu(event: MouseEvent): void {
      event.preventDefault();
    }

    function onPointerDown(event: PointerEvent): void {
      if (suspendedRef.current) return;
      if (!humanPovActiveRef.current || !isHumanPovPointerButton(event.button)) return;
      event.preventDefault();
      event.stopPropagation();
      if (controlsRef.current !== null) controlsRef.current.enabled = false;
      humanPovDragRef.current = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        startAngles: readHumanPovAngles(),
      };
      try {
        canvas.setPointerCapture(event.pointerId);
      } catch {
        // Pointer capture can fail if the browser has already cancelled the pointer.
      }
    }

    function onPointerMove(event: PointerEvent): void {
      if (suspendedRef.current) return;
      const drag = humanPovDragRef.current;
      if (!humanPovActiveRef.current || drag === null || drag.pointerId !== event.pointerId) return;
      event.preventDefault();
      event.stopPropagation();
      applyHumanPovLook(
        computeHumanPovLookAngles(drag.startAngles, {
          deltaX: event.clientX - drag.startX,
          deltaY: event.clientY - drag.startY,
        }),
      );
    }

    function onPointerUp(event: PointerEvent): void {
      if (suspendedRef.current) return;
      const drag = humanPovDragRef.current;
      if (drag === null || drag.pointerId !== event.pointerId) return;
      event.preventDefault();
      event.stopPropagation();
      humanPovDragRef.current = null;
      try {
        canvas.releasePointerCapture(event.pointerId);
      } catch {
        // Pointer capture may already be gone after browser-level cancellation.
      }
    }

    canvas.addEventListener("contextmenu", onContextMenu);
    canvas.addEventListener("pointerdown", onPointerDown);
    canvas.addEventListener("pointermove", onPointerMove);
    canvas.addEventListener("pointerup", onPointerUp);
    canvas.addEventListener("pointercancel", onPointerUp);
    canvas.addEventListener("lostpointercapture", onPointerUp);
    return () => {
      canvas.removeEventListener("contextmenu", onContextMenu);
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerup", onPointerUp);
      canvas.removeEventListener("pointercancel", onPointerUp);
      canvas.removeEventListener("lostpointercapture", onPointerUp);
    };
  }, [applyHumanPovLook, gl, readHumanPovAngles]);

  // Per-frame: bookmark transition animation
  // Runs before the main camera loop — if a transition is active, it takes
  // full control of the camera and skips normal pan/zoom/orbit.
  useFrame((_state, frameDelta) => {
    const controls = controlsRef.current;
    if (controls === null) return;
    if (suspendedRef.current) { controls.enabled = false; return; }

    let store = useBookmarkStore.getState();

    // Cinematic showcase tour takes full control of the camera while playing,
    // overriding pan/zoom/orbit and any pending navigation (same discipline as
    // a bookmark transition). It samples the eased multi-keyframe path each
    // frame and hands control back when the tour completes.
    if (store.tour !== null) {
      if (!plannerShowcaseStillCurrent(store.tour)) {
        finishPlannerShowcaseTour(store.tour);
        invalidate();
        return;
      }
      const { position, target, done } = sampleCameraTour(store.tour);
      applyCameraTourPose(camera, controls, { position, target });
      if (done) {
        finishPlannerShowcaseTour(store.tour);
        controls.enabled = !useCockpitStore.getState().walkMode;
      } else {
        const playbackDelta = tourNeedsFirstFrame.current ? 0 : frameDelta;
        tourNeedsFirstFrame.current = false;
        store.updateTour(playbackDelta);
        invalidate();
      }
      return;
    }

    // Consume pending navigation request — UI sets this, we start the transition
    if (store.pendingNavigationId !== null) {
      const bookmark = store.bookmarks.find((b) => b.id === store.pendingNavigationId);
      if (bookmark !== undefined) {
        if (bookmark.kind === "reference") {
          if (walkActiveRef.current) useCockpitStore.getState().setWalkMode(false);
          if (!humanPovActiveRef.current) savePlannerPoseBeforeHumanPov();
        } else if (humanPovActiveRef.current || humanPovRestorePoseRef.current !== null) {
          leaveHumanPovMode(false);
        }
        const pos: readonly [number, number, number] = [
          camera.position.x, camera.position.y, camera.position.z,
        ];
        const tgt: readonly [number, number, number] = [
          controls.target.x, controls.target.y, controls.target.z,
        ];
        store.startTransition(bookmark, pos, tgt);
      }
      useBookmarkStore.setState({ pendingNavigationId: null });
      // The glide just begun is this frame's to draw. The state read above
      // predates it (each change makes a new state), and drawing from that
      // would let the controls run on a frame (a coast's step drawn ahead of
      // the glide's start), or draw the glide it replaces (T-806).
      store = useBookmarkStore.getState();
      invalidate();
    }

    if (store.transition === null) {
      if (humanPovActiveRef.current || walkActiveRef.current) {
        if (controls.enabled) controls.enabled = false;
        return;
      }
      // Re-enable controls when no transition is active
      if (!controls.enabled) {
        controls.enabled = true;
      }
      return;
    }

    // Disable user controls during transition
    controls.enabled = false;

    // A glide takes the camera over wherever an earlier drag or turn left it
    // coasting, and update() applies that coast whether or not the controls
    // are on: drained as the glide starts, or each of its frames would carry
    // some of it, and the orbit the rest once it lands. The wheel's own coast
    // ends there too: a glide that lands on its first frame (reduced motion)
    // gives the controls back before this frame's zoom would be dropped (T-806).
    if (transitionClockOwner.current !== store.transition.fromPosition) {
      drainOrbitCoast(controls);
      zoomVelocity.current = 0;
      movedSinceArrival.current = true;
    }

    const { position: interpPos, target: interpTarget, done } = sampleTransition(store.transition);

    camera.position.set(interpPos[0], interpPos[1], interpPos[2]);
    controls.target.set(interpTarget[0], interpTarget[1], interpTarget[2]);
    controls.update();

    // A finished glide hands the camera on: into the saved viewpoint it flew
    // to, or back to the orbit.
    const arrive = (): void => {
      if (store.activeReferenceId !== null) enterHumanPovMode();
      else controls.enabled = true;
    };
    if (done) {
      store.clearTransition();
      arrive();
    } else {
      const active = store.transition;
      // A glide started outside a frame (a view button, say) first draws after
      // the demand loop's idle gap; that gap is not time spent gliding.
      const firstFrame = transitionClockOwner.current !== active.fromPosition;
      transitionClockOwner.current = active.fromPosition;
      if (!store.updateTransition(firstFrame ? 0 : frameDelta)) {
        // The step that completes the glide ends it in the store, so this
        // frame lands it: a long frame (a slow device, a shader compiling)
        // must not leave the camera wherever the last drawn frame put it.
        camera.position.set(active.toPosition[0], active.toPosition[1], active.toPosition[2]);
        controls.target.set(active.toTarget[0], active.toTarget[1], active.toTarget[2]);
        controls.update();
        arrive();
      }
      invalidate();
    }
  });

  // Per-frame: inertial zoom + arrow-key panning + damping decay
  useFrame((_state, delta) => {
    const controls = controlsRef.current;
    if (controls === null) return;
    if (suspendedRef.current) { controls.enabled = false; return; }

    // Skip normal camera controls while a bookmark transition is active.
    // Drop banked/coasting zoom velocity while something else owns the
    // camera (transition, tour, human POV) — wheel input received during a
    // locked move must be discarded, not replayed as a lurch on handback.
    if (!controls.enabled) {
      zoomVelocity.current = 0;
      return;
    }

    if (
      (typeof document !== "undefined" && isCameraKeyboardInputLocked(document.activeElement)) ||
      isCameraKeyboardPanSuspended()
    ) {
      if (keyboardKeys.size > 0) keyboardKeys.clear();
      return;
    }

    // Keep rendering while damping settles after orbit/pan. An update that
    // still moves the camera fires "change", which re-arms these frames and
    // asks for the next one; an update that moves nothing lets the loop rest
    // (a pose set in code leaves nothing to damp, and on a software-rendered
    // device each needless frame costs a quarter of a second).
    if (smoothControls && dampingFrames.current > 0) {
      dampingFrames.current--;
      controls.update();
    }

    // Inertial zoom — apply velocity then decay via friction
    if (Math.abs(zoomVelocity.current) > ZOOM_VELOCITY_THRESHOLD) {
      // Zoom direction: camera → target (positive velocity = zoom out = move away)
      const dir = zoomDir.current;
      dir.subVectors(camera.position, controls.target).normalize();

      // ~60 fps feel, capped so an idle demand-render frame cannot lurch.
      const move = zoomVelocity.current * computeZoomFrameScale(delta);
      const zoomFrom = camera.position.distanceTo(controls.target);
      camera.position.addScaledVector(dir, move);

      // Clamp distance to limits
      const distance = camera.position.distanceTo(controls.target);
      if (distance < limits.minDistance) {
        dir.subVectors(camera.position, controls.target).normalize();
        camera.position.copy(controls.target).addScaledVector(dir, limits.minDistance);
        zoomVelocity.current = 0; // Kill velocity at limits
      } else if (distance > limits.maxDistance) {
        dir.subVectors(camera.position, controls.target).normalize();
        camera.position.copy(controls.target).addScaledVector(dir, limits.maxDistance);
        zoomVelocity.current = 0;
      }
      // The wheel moved the camera (not at a limit it already stood on): a person moved it.
      if (Math.abs(camera.position.distanceTo(controls.target) - zoomFrom) > 1e-9) movedSinceArrival.current = true;

      // Friction: decay velocity each frame
      zoomVelocity.current *= (1 - ZOOM_FRICTION);

      // Snap to zero when negligible
      if (Math.abs(zoomVelocity.current) < ZOOM_VELOCITY_THRESHOLD) {
        zoomVelocity.current = 0;
      } else {
        invalidate(); // Keep rendering while coasting
      }

      controls.update();
    }

    // Keyboard pan direction
    const [dx, dz] = computeKeyboardPanDirection(keyboardKeys);

    if (dx === 0 && dz === 0) return;

    // Scale pan speed with zoom distance — closer = finer control
    const distance = camera.position.distanceTo(controls.target);
    const referenceDistance = (limits.minDistance + limits.maxDistance) / 2;
    const speedScale = distance / referenceDistance;
    const speed = computeKeyboardPanStep(delta, speedScale);

    // Apply pan in camera-relative XZ plane
    // Get camera's forward direction projected onto XZ plane
    const forward = panDelta.current;
    camera.getWorldDirection(forward);
    forward.y = 0;
    forward.normalize();

    // Right vector = forward × up
    const rightX = -forward.z;
    const rightZ = forward.x;

    const moveX = (rightX * dx + forward.x * -dz) * speed;
    const moveZ = (rightZ * dx + forward.z * -dz) * speed;

    // Move camera by same amount to keep relative offset, the step held
    // within the room's bounds as a pan is (T-724).
    keyPanFrom.current.copy(controls.target);
    controls.target.x += moveX;
    controls.target.z += moveZ;
    camera.position.x += moveX;
    camera.position.z += moveZ;
    holdOrbitTarget(controls.target, camera.position, boundsRef.current, keyPanFrom.current);
    // The step moved the view (not held still on a bound): a person moved it.
    if (controls.target.distanceToSquared(keyPanFrom.current) > 1e-12) movedSinceArrival.current = true;

    controls.update();
    invalidate();
  });

  return (
    <OrbitControls
      ref={controlsRef}
      makeDefault
      regress={false}
      enabled={suspended ? false : undefined}
      enableDamping={smoothControls}
      dampingFactor={DAMPING_FACTOR}
      enableZoom={false}
      minPolarAngle={MIN_POLAR_ANGLE}
      maxPolarAngle={MAX_POLAR_ANGLE}
      minDistance={limits.minDistance}
      maxDistance={limits.maxDistance}
      target={suspended || recoveryActive ? undefined : [target[0], target[1], target[2]]}
      enableRotate
      enablePan
      mouseButtons={{
        LEFT: -1 as number, // Disabled — reserved for object selection
        MIDDLE: 2, // THREE.MOUSE.PAN
        RIGHT: 0 as number, // THREE.MOUSE.ROTATE: a mouse's right-drag looks around at every width
      }}
      onStart={markCameraInteractionActive}
      onChange={onControlsChange}
      onEnd={markCameraInteractionSettling}
    />
  );
}
