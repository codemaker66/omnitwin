import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MutableRefObject,
  type ReactElement,
} from "react";
import { useSearchParams } from "react-router-dom";
import { ActivityIndicator, ActivityStatus } from "../components/shared/Activity.js";
import { MeshErrorBoundary } from "../components/MeshErrorBoundary.js";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { OrbitControls, useGLTF } from "@react-three/drei";
import {
  Euler,
  Mesh,
  PerspectiveCamera,
  Raycaster,
  Vector2,
  Vector3,
  type Camera,
  type Texture,
  type Intersection,
  type Object3D,
  type Plane,
} from "three";
import type { TwinManifest, TwinScanNode } from "@omnitwin/types";
import { twinEquirectPath } from "@omnitwin/types/twin";
import {
  DOLLHOUSE_DOT_RADIUS_M,
  DollhouseStage,
  preloadDollhouse,
} from "./DollhouseStage.js";
import {
  FIRST_LIGHT_FAILSAFE_MS,
  FIRST_LIGHT_FOV_OFFSET_DEG,
  FIRST_LIGHT_OVERLAY_MAX_OPACITY,
  FIRST_LIGHT_PITCH_OFFSET_RAD,
  FIRST_LIGHT_SPRING,
  FIRST_LIGHT_YAW_OFFSET_RAD,
  firstLightEligible,
  firstLightSeen,
  markFirstLightSeen,
} from "./first-light.js";
import { NavMarkers } from "./NavMarkers.js";
import {
  canUploadInSlice,
  NEIGHBOUR_WARM_RELEASE_GRACE_MS,
  NEIGHBOUR_WARM_SLICE_MS,
  NEIGHBOUR_WARM_TIMEOUT_MS,
  planNeighbourWarm,
  runNeighbourWarmQueue,
  type IdleDeadlineLike,
  type WarmCandidate,
} from "./neighbour-warm.js";
import { fetchMeshAhead, letGoOfMesh } from "./mesh-bytes.js";
import { renewPano } from "./pano-bytes.js";
import { ParallaxStage } from "./ParallaxStage.js";
import { TravelControls } from "./TravelControls.js";
import { PanoStage } from "./PanoStage.js";
import { stepSpring, type SpringState } from "../lib/springs.js";
import { e57PointToThree, e57QuatToThree } from "./twin-basis.js";
import { decodeTwinLook, encodeTwinLook, type TwinLook } from "./twin-look.js";
import { planUsherRide } from "./travel-route.js";
import { FloorConstellation } from "./shell/FloorConstellation.js";
import { QuickActions } from "./shell/QuickActions.js";
import { RoomDossier } from "./shell/RoomDossier.js";
import { RoomSelector } from "./shell/RoomSelector.js";
import {
  MeasureLayer,
  type MeasurePoint,
  type MeasureScreenPoint,
} from "./measure/MeasureLayer.js";
import { MEASURE_GROUP_LABEL } from "./measure/measure-copy.js";
import type { MeasureVec3 } from "./measure/measure-math.js";
// The measure TRIGGER is painted while MeasureLayer is unmounted, so its
// stylesheet cannot arrive with the layer. See measure.css's header.
import "./measure/measure.css";
import {
  TWIN_DISCLOSURE,
  TWIN_MODE_DOLLHOUSE_LABEL,
  TWIN_MODE_GROUP_LABEL,
  TWIN_MODE_PLAN_LABEL,
  TWIN_MODE_WALK_LABEL,
  TWIN_MODEL_ERROR_LINE,
  TWIN_MODEL_LOADING_LINE,
  TWIN_RETRY_LABEL,
  TWIN_SURFACE_LABEL,
  TWIN_DETAIL_LOADING_LINE,
  TWIN_VIEW_RETRY_LOADING_LINE,
  TWIN_VIEWER_ROLE,
  TWIN_TOUR_LABEL,
  twinNodeLabelVenue,
  twinOpeningViewLine,
  twinViewerLabel,
  twinViewpointAnnouncement,
  whereStanding,
} from "./twin-copy.js";
import { lookUpRoom } from "./shell/twin-rooms.js";
import { prefersReducedMotion } from "./reduced-motion.js";
import { TwinCoachHint } from "./TwinCoachHint.js";
import { TwinViewerControls } from "./TwinViewerControls.js";
import { useDive, type DiveDirection } from "./useDive.js";
import { useTwinMode, type TwinMode } from "./useTwinMode.js";
import { advanceTextureResidency } from "./texture-residency.js";
import { warmEquirectBase } from "./useEquirectTexture.js";
import { useTwinPrefetch } from "./useTwinPrefetch.js";
import { useTwinWalk } from "./useTwinWalk.js";
import { lookStateFromCamera, WalkControls } from "./WalkControls.js";
import { useTwinGraphicsRecovery } from "./TwinContextLossWatch.js";

// -----------------------------------------------------------------------------
// TwinViewer — the walkable pano viewer (Twin Phase 1, Task 9).
//
// Composes the demand-frameloop Canvas: WalkControls (look/zoom springs), one
// PanoStage per live node — the current node fading out (1 − progress) and
// the hop target fading in (progress), keyed by node id so the settled
// target's textures survive the swap — plus the gold NavMarkers (hidden while
// a hop is in flight) and a CameraDolly that lerps the camera between the two
// node positions each frame from a ref, never React state.
//
// Outside the Canvas live the HUD pieces: the node label, the claim-safe
// disclosure line, the room dossier, the quick-action rail, and — bottom right
// — one mode-appropriate tool pill.
//
// THE MINIMAP IS GONE, and its removal is the point of this pass rather than a
// side effect. It drew all 149 scan positions as identical cream dots above two
// buttons reading "Floor 0" and "Floor -1". Three things were wrong with that.
// The dots are the same mark whatever they stand for, so 149 of them say
// nothing. It held 149 tab stops. And the storey labels were the SCANNER's
// vocabulary printed at a wedding customer: manifest floor 0 is the building's
// first floor (the Grand Hall, the Saloon) and floor −1 is the GROUND floor, the
// entrance — so a guest standing in the front door was told they were on floor
// minus one. shell/RoomSelector.tsx replaces it: four validated rooms, grouped
// by storey and named RELATIONALLY ("On this level", "One level down"), which is
// true at all 149 viewpoints without claiming a storey nobody scanned.
//
// TwinMinimap.tsx itself still sits in the tree, unmounted — its own test file
// belongs to another lane, so deleting it is not this lane's change to make. It
// renders nowhere, so no guest is told anything about a floor minus one.
//
// YawProbe survives the minimap it was written for: it still mirrors the full
// camera pose into `liveLookRef` every frame, which is what mints the "stand
// where I'm standing" share link. What it no longer does is lift yaw into React
// state — nothing consumed that once the view cone left.
//
// shell/ViewpointPlan.tsx IS DELIBERATELY NOT MOUNTED, and this is the record of
// that decision rather than an oversight to be found later. It is a good
// component — a plan view drawn off the real E57 poses, storey-filtered, with a
// view cone. But this HUD already has a PLAN: a top-level segment in the mode
// switcher that renders the actual building mesh from overhead at full stage
// size, with orbit, zoom and now the measure tool on it. ViewpointPlan would put
// a second overhead map on the same screen, at 260px, showing scan positions —
// which is the dot cloud the customer rejected in the first place, redrawn more
// carefully. Two controls doing one job is its own defect, and the smaller,
// less truthful of the two is not the one to keep. The room-level question it
// might have answered ("what else is there, and can I go") is now the Rooms
// panel's, answered in words and published figures rather than in dots.
//
// If it earns a mount later it belongs INSIDE plan mode as an overlay on the
// real overhead view, not as a third HUD panel competing with it.
//
// Phase 2 (Task 5) adds the mode machine: a segmented control (top-right,
// only when the bundle carries a mesh) switches walk ⇄ dollhouse ⇄ plan.
// Walk renders the Phase-1 content unchanged; the mesh modes render
// DollhouseStage under OrbitControls (target = node-extent centroid). Plan
// mode currently shares the dollhouse stage with an overhead vantage — the
// true orthographic floorplan with per-floor slicing is the plan's Task 7.
// The minimap shows in walk mode only.
//
// Plan: docs/superpowers/plans/2026-07-02-twin-phase1-walk.md (Tasks 9–10)
// and …/2026-07-02-twin-phase2-dollhouse.md (Tasks 4–5).
// -----------------------------------------------------------------------------

interface DollyState {
  from: readonly [number, number, number];
  to: readonly [number, number, number];
  progress: number;
  /** Yaw (three YXZ) to face while travelling; null outside hops. */
  travelYaw: number | null;
  /** Changes per hop so the dolly captures a fresh start orientation. */
  hopKey: string;
}

/** Shortest signed angular distance a→b (radians). */
function shortestYawDelta(a: number, b: number): number {
  const raw = (b - a) % (Math.PI * 2);
  if (raw > Math.PI) {
    return raw - Math.PI * 2;
  }
  if (raw < -Math.PI) {
    return raw + Math.PI * 2;
  }
  return raw;
}

/** Scratch Euler for the dolly's travel turn — no per-frame allocation. */
const dollyEuler = new Euler(0, 0, 0, "YXZ");

/**
 * Travel fov breath — the Street-View surge: +4° at mid-hop, back to the
 * departing fov by settle. A pure function of the travel spring's progress
 * (sin π·p), so the breath and the dolly ride the SAME spring and can never
 * drift apart (house rule: springs, never tweens). Under
 * prefers-reduced-motion useTwinWalk teleports instead of springing, so no
 * travelling frame — and therefore no breath — ever runs.
 *
 * The surge is a *single-step* gesture only: on a chained hold-to-walk it is
 * suppressed to zero (finding [28]). A held key fires a fresh hop the instant
 * the last one settles, and a per-hop sin() would strobe the fov ~1.5×/s —
 * seasick, not smooth. So a walk that flows node-to-node keeps a rock-steady
 * fov (Street View / Matterport breathe none while travelling); only a
 * deliberate, isolated click-step gets the surge.
 */
export const HOP_FOV_BREATH_DEG = 4;

/**
 * A hop that begins within this long (ms) of the previous one being active is a
 * chained hold-to-walk step, not a fresh intent — its fov surge is suppressed.
 * The inter-hop gap is one React round-trip (settle → continue-on-settle effect
 * → next hop), tens of ms; 250 ms clears it with margin while a deliberate
 * second click a third of a second later still reads as isolated and surges.
 * Measured on the wall clock, not frame delta: under the demand frameloop no
 * frames render while idle, so a delta accumulator would stop counting.
 */
const HOP_CHAIN_WINDOW_MS = 250;

/**
 * Camera position = lerp(from, to, progress), read from a ref each frame so
 * per-frame motion never re-renders React. While a hop is travelling the
 * dolly also owns orientation (Street View arrival rule: you end up facing
 * the direction you moved) and breathes the fov: WalkControls is disabled
 * during hops and re-adopts the camera's orientation and fov when it
 * re-engages at settle — the settle branch restores the exact pre-hop fov so
 * the handover carries zero residue from the breath.
 */
function CameraDolly({
  dolly,
}: {
  readonly dolly: MutableRefObject<DollyState>;
}): null {
  const camera = useThree((state) => state.camera);
  const invalidate = useThree((state) => state.invalidate);
  const hopStart = useRef<{
    key: string;
    yaw: number;
    pitch: number;
    fov: number;
    chained: boolean;
  } | null>(null);
  // Wall-clock stamp (ms) of the most recent in-flight hop frame. A fresh hop
  // that begins within HOP_CHAIN_WINDOW_MS of it is a hold-to-walk chain, so its
  // fov surge is suppressed. Seeded −∞ so the first hop of a session surges.
  const lastHopActiveMs = useRef(Number.NEGATIVE_INFINITY);

  useFrame(() => {
    const { from, to, progress, travelYaw, hopKey } = dolly.current;
    const x = from[0] + (to[0] - from[0]) * progress;
    const y = from[1] + (to[1] - from[1]) * progress;
    const z = from[2] + (to[2] - from[2]) * progress;
    if (camera.position.x !== x || camera.position.y !== y || camera.position.z !== z) {
      camera.position.set(x, y, z);
      invalidate();
    }

    if (travelYaw !== null && progress > 0 && progress < 1) {
      const now = performance.now();
      if (hopStart.current === null || hopStart.current.key !== hopKey) {
        dollyEuler.setFromQuaternion(camera.quaternion, "YXZ");
        hopStart.current = {
          key: hopKey,
          yaw: dollyEuler.y,
          pitch: dollyEuler.x,
          fov: camera instanceof PerspectiveCamera ? camera.fov : 75,
          chained: now - lastHopActiveMs.current < HOP_CHAIN_WINDOW_MS,
        };
      }
      lastHopActiveMs.current = now;
      const eased = progress * progress * (3 - 2 * progress); // smoothstep
      const start = hopStart.current;
      const yaw = start.yaw + shortestYawDelta(start.yaw, travelYaw) * eased;
      // Pitch is the visitor's to keep — gazing up at the dome should stay
      // gazing up as you walk. Only yaw eases, toward the heading of travel
      // (finding [26]); the old code leveled pitch to 0 and yanked the view.
      camera.quaternion.setFromEuler(dollyEuler.set(start.pitch, yaw, 0, "YXZ"));
      if (camera instanceof PerspectiveCamera) {
        // Isolated click-step surges; a chained hold-to-walk holds fov steady
        // so the walk glides instead of strobing the zoom (finding [28]).
        const surge = start.chained ? 0 : Math.sin(Math.PI * progress) * HOP_FOV_BREATH_DEG;
        camera.fov = start.fov + surge;
        camera.updateProjectionMatrix();
      }
      invalidate();
    } else if (progress <= 0 || progress >= 1) {
      if (hopStart.current !== null && camera instanceof PerspectiveCamera) {
        camera.fov = hopStart.current.fov;
        camera.updateProjectionMatrix();
        invalidate();
      }
      hopStart.current = null;
    }
  });

  return null;
}

interface DiveFlight {
  from: readonly [number, number, number];
  to: readonly [number, number, number];
  progress: number;
  fovFrom: number;
  fovTo: number;
  look: readonly [number, number, number];
}

/**
 * The dive's camera path: a quadratic bezier through a raised midpoint (the
 * camera swoops, never sinks), fov easing between the orbit's 50° and the
 * walk's 75°, gaze held on `look`. Reads a ref each frame — no React state.
 */
function DiveCamera({ flight }: { readonly flight: MutableRefObject<DiveFlight> }): null {
  const camera = useThree((state) => state.camera);
  const invalidate = useThree((state) => state.invalidate);

  useFrame(() => {
    const { from, to, progress, fovFrom, fovTo, look } = flight.current;
    const t = progress;
    const inv = 1 - t;
    const midX = (from[0] + to[0]) / 2;
    const midY = (from[1] + to[1]) / 2 + 2.5;
    const midZ = (from[2] + to[2]) / 2;
    camera.position.set(
      inv * inv * from[0] + 2 * inv * t * midX + t * t * to[0],
      inv * inv * from[1] + 2 * inv * t * midY + t * t * to[1],
      inv * inv * from[2] + 2 * inv * t * midZ + t * t * to[2],
    );
    camera.lookAt(look[0], look[1], look[2]);
    if (camera instanceof PerspectiveCamera) {
      camera.fov = fovFrom + (fovTo - fovFrom) * t;
      camera.updateProjectionMatrix();
    }
    invalidate();
  });

  return null;
}

/** Writes the live camera position into a ref (mesh modes) so a dot click
 *  can start the dive from exactly where the visitor is orbiting. */
function CameraProbe({
  position,
}: {
  readonly position: MutableRefObject<[number, number, number]>;
}): null {
  const camera = useThree((state) => state.camera);
  useFrame(() => {
    position.current[0] = camera.position.x;
    position.current[1] = camera.position.y;
    position.current[2] = camera.position.z;
  });
  return null;
}

/** Live camera pose for event-time reads (the share link) — a ref, never state. */
interface LiveLook {
  yawRad: number;
  pitchRad: number;
  fovDeg: number;
}

/**
 * Mirrors the full camera pose (yaw / pitch / fov) into `lookRef` every frame —
 * a plain ref write, read only at share-click time to mint the exact-view link.
 *
 * It USED to also lift yaw into React state, throttled to ~10 Hz and gated on a
 * 0.05 rad delta, to turn the minimap's view cone. The minimap is gone and
 * nothing else ever read that value, so the state, the throttle and its two
 * tuning constants went with it. Keeping a ~10 Hz setState alive for no consumer
 * would have been a re-render per look-drag paid for nothing.
 */
function YawProbe({ lookRef }: { readonly lookRef: MutableRefObject<LiveLook> }): null {
  const camera = useThree((state) => state.camera);

  useFrame(() => {
    if (!(camera instanceof PerspectiveCamera)) {
      return;
    }
    const { yaw, pitch } = lookStateFromCamera(camera);
    lookRef.current.yawRad = yaw;
    lookRef.current.pitchRad = pitch;
    lookRef.current.fovDeg = camera.fov;
  });

  return null;
}

// -----------------------------------------------------------------------------
// THE MEASURE PICK — where a click becomes a point in the building.
//
// MeasureLayer deliberately does no raycasting: the host owns the camera and the
// geometry, so the host is the only thing that can turn a click into a world
// point. This is the host half, and it is the piece that was missing — the layer
// has been built and tested since August and has never once been on screen.
//
// WHERE IT IS ARMED, AND WHY NOT IN WALK MODE. A pano is a sphere painted with a
// photograph, drawn AROUND the camera. A click on it yields a direction and no
// depth whatsoever, so two clicks in walk mode would produce an angle dressed up
// as a distance — the single worst thing a measuring tool can do. The mesh modes
// put the co-registered building geometry itself on screen, so a click there
// lands on a real wall at a real distance. The tool is therefore offered in
// Dollhouse and Plan and is honestly absent in Walk.
//
// ParallaxStage does carry the same mesh during walk hops, but it is `visible`
// only mid-hop and its BatchedMesh culls every instance outside the hop
// corridor, so it is not a collider anyone could pick against at rest. Mounting
// a second, hidden copy purely to enable a pick would mean a second 7 MB decode
// under a different drei cache key. That is the honest limit of this pass.
// -----------------------------------------------------------------------------

/** The name DollhouseStage gives the basis-conversion group that wraps the real
 *  geometry. Looked up rather than passed down: the mesh arrives through
 *  Suspense inside a component this file does not own, so there is no ref to
 *  thread — and a name lookup that finds nothing is exactly the "no geometry
 *  yet, take no pick" answer we want. */
const MEASURE_MESH_ROOT = "twin-mesh-root";

/** How far a pointer may travel between down and up and still count as a pick
 *  rather than an orbit drag. Orbiting is the primary gesture in these modes, so
 *  a tool that fired on every mouse-up would make the camera unusable. */
const MEASURE_DRAG_SLOP_PX = 5;

/** How far a projected point must move, as a fraction of the stage, before the
 *  overlay is re-rendered. Two points at 60 Hz is a cheap setState, but a
 *  sub-pixel one is a free one not taken. */
const MEASURE_PROJECT_EPSILON = 0.0015;

/** A tape drawn on the diagonal, with end caps and two graduations. 13px sits
 *  level with the 0.72rem uppercase label — the Rooms pill's own pairing, since
 *  the two share a slot and must read as one control changing job. */
const ICON_MEASURE: ReactElement = (
  <svg
    className="vv-twin-measure-trigger-icon"
    viewBox="0 0 24 24"
    width={13}
    height={13}
    fill="none"
    stroke="currentColor"
    strokeWidth="1.6"
    strokeLinecap="round"
    aria-hidden
  >
    <path d="M4.5 19.5 19.5 4.5" />
    <path d="M2.5 17.5 6.5 21.5M17.5 2.5l4 4" />
    <path d="m8.5 15.5 1.6 1.6M12.5 11.5l1.6 1.6" />
  </svg>
);

/** Scratch, module-scope, in the `dollyEuler` idiom — no per-pick allocation. */
const measureRaycaster = new Raycaster();
const measurePointer = new Vector2();
const measureProjection = new Vector3();

/**
 * Is this hit on a face the cutaway has clipped away?
 *
 * Dollhouse mode slices the shell open with clipping planes so the visitor can
 * see inside. Clipping is a RASTER operation — the raycaster knows nothing about
 * it — so without this filter the first hit is routinely the roof the visitor
 * cannot see, and the tool would measure to a surface that is not on screen.
 *
 * The planes are read off the hit material rather than recomputed from the
 * cutaway parameters. A second derivation would be a second thing to keep in
 * step with dollhouse-cutaway.ts; the material is the ground truth the GPU
 * itself uses, so this cannot drift from what the visitor sees.
 */
function measureHitIsClipped(hit: Intersection): boolean {
  if (!(hit.object instanceof Mesh)) {
    return false;
  }
  // Read through an explicit shape rather than through `Mesh.material`.
  // @types/three 0.180 ships one bundled single-line declaration file and the
  // material property resolves to `any` at this call site, which
  // no-unsafe-assignment rightly refuses: an `any` here would silently swallow a
  // renamed `clippingPlanes`, the one property this whole filter reads. Naming
  // the shape gets the same narrowing with the type written down where a reader
  // can check it. A material can be one or many — three permits both, and the
  // dollhouse scene really does carry multi-material primitives.
  const source: unknown = (hit.object as { readonly material?: unknown }).material;
  const carriers: readonly unknown[] = Array.isArray(source)
    ? (source as readonly unknown[])
    : [source];
  return carriers.some((carrier) => {
    const planes = (carrier as { readonly clippingPlanes?: readonly Plane[] | null })
      .clippingPlanes;
    if (planes === undefined || planes === null) {
      return false;
    }
    return planes.some((plane) => plane.distanceToPoint(hit.point) < 0);
  });
}

/**
 * The nearest VISIBLE point of the building under normalised device coordinates
 * (x, y ∈ [−1, 1]), or null when the ray meets nothing pickable — no mesh
 * mounted yet, or the visitor clicked the sky.
 *
 * Exported and free of React so the clip rule can be tested against synthetic
 * hits without a renderer, which is the only way this branch gets covered:
 * happy-dom has no WebGL and therefore no real intersections at all.
 */
export function measurePickFrom(
  scene: Object3D,
  camera: Camera,
  ndcX: number,
  ndcY: number,
): MeasureVec3 | null {
  const root = scene.getObjectByName(MEASURE_MESH_ROOT);
  if (root === undefined) {
    return null;
  }
  measurePointer.set(ndcX, ndcY);
  measureRaycaster.setFromCamera(measurePointer, camera);
  for (const hit of measureRaycaster.intersectObject(root, true)) {
    if (!measureHitIsClipped(hit)) {
      return [hit.point.x, hit.point.y, hit.point.z];
    }
  }
  return null;
}

/**
 * Where a world point currently appears on the stage, as a fraction of its
 * width and height — or null when it is behind the camera, which is the layer's
 * cue to keep the figures and draw no line.
 */
function measureProject(world: MeasureVec3, camera: Camera): MeasureScreenPoint | null {
  measureProjection.set(world[0], world[1], world[2]).project(camera);
  if (measureProjection.z > 1) {
    return null;
  }
  return {
    x: (measureProjection.x + 1) / 2,
    y: (1 - measureProjection.y) / 2,
  };
}

/**
 * The in-Canvas half of the measure tool: turns clicks into world points, and
 * keeps the overlay's drawing registered to the camera as it orbits.
 *
 * Listens on the canvas element rather than through R3F's own pointer events
 * because the mesh is mounted by a component this file does not own — there is
 * no `onClick` to attach to without editing DollhouseStage. Down/up with a slop
 * threshold, so an orbit drag that happens to end over a wall is not a pick.
 */
function MeasurePicker({
  points,
  onPick,
  onProject,
  pickAtCentreRef,
}: {
  readonly points: readonly MeasureVec3[];
  readonly onPick: (world: MeasureVec3) => void;
  readonly onProject: (screens: readonly (MeasureScreenPoint | null)[]) => void;
  /** Filled with the centre-pick action while mounted, so the DOM panel's
   *  keyboard-reachable button can reach into the scene without a second
   *  raycaster living outside the Canvas. */
  readonly pickAtCentreRef: MutableRefObject<(() => void) | null>;
}): null {
  const camera = useThree((state) => state.camera);
  const scene = useThree((state) => state.scene);
  const gl = useThree((state) => state.gl);
  const invalidate = useThree((state) => state.invalidate);
  const lastProjected = useRef<readonly (MeasureScreenPoint | null)[]>([]);

  useEffect(() => {
    const element = gl.domElement;
    const down = { x: 0, y: 0 };

    const onPointerDown = (event: PointerEvent): void => {
      down.x = event.clientX;
      down.y = event.clientY;
    };
    const onPointerUp = (event: PointerEvent): void => {
      if (Math.hypot(event.clientX - down.x, event.clientY - down.y) > MEASURE_DRAG_SLOP_PX) {
        return; // an orbit drag, not a pick
      }
      const rect = element.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) {
        return;
      }
      const world = measurePickFrom(
        scene,
        camera,
        ((event.clientX - rect.left) / rect.width) * 2 - 1,
        -((event.clientY - rect.top) / rect.height) * 2 + 1,
      );
      if (world !== null) {
        onPick(world);
        // The demand loop is asleep at rest, and the projection below runs in a
        // frame. Without this the first point has no dot until the next orbit.
        invalidate();
      }
    };

    element.addEventListener("pointerdown", onPointerDown);
    element.addEventListener("pointerup", onPointerUp);
    return () => {
      element.removeEventListener("pointerdown", onPointerDown);
      element.removeEventListener("pointerup", onPointerUp);
    };
  }, [gl, scene, camera, onPick, invalidate]);

  useEffect(() => {
    pickAtCentreRef.current = (): void => {
      const world = measurePickFrom(scene, camera, 0, 0);
      if (world !== null) {
        onPick(world);
        invalidate();
      }
    };
    return () => {
      pickAtCentreRef.current = null;
    };
  }, [pickAtCentreRef, scene, camera, onPick, invalidate]);

  useFrame(() => {
    const next = points.map((world) => measureProject(world, camera));
    const previous = lastProjected.current;
    const moved =
      next.length !== previous.length ||
      next.some((screen, index) => {
        const was = previous[index] ?? null;
        if (screen === null || was === null) {
          return screen !== was;
        }
        return (
          Math.abs(screen.x - was.x) > MEASURE_PROJECT_EPSILON ||
          Math.abs(screen.y - was.y) > MEASURE_PROJECT_EPSILON
        );
      });
    if (moved) {
      lastProjected.current = next;
      onProject(next);
    }
  });

  return null;
}

/** Scratch Euler for the First-Light crane (module-scope, like dollyEuler). */
const firstLightEuler = new Euler(0, 0, 0, "YXZ");

/**
 * FirstLightRig — drives the establishing reveal (SS++ phase 1).
 *
 * One critically-damped spring 0→1 carries the whole overture: the camera
 * cranes down from a small lifted offset onto the resting hero frame, the fov
 * relaxes a few degrees, and the cool iris overlay (a DOM sibling, written by
 * ref) opens to nothing — all riding the SAME spring value so nothing can
 * drift. WalkControls is disabled while this runs and re-adopts the camera at
 * the end (its enable effect reads the live pose), so the handover is
 * seamless. Deactivation mid-flight (visitor interacts) simply stops the rig:
 * WalkControls adopts wherever the crane was — no snap.
 */
function FirstLightRig({
  active,
  overlayRef,
  onDone,
}: {
  readonly active: boolean;
  readonly overlayRef: MutableRefObject<HTMLDivElement | null>;
  readonly onDone: () => void;
}): null {
  const camera = useThree((state) => state.camera);
  const invalidate = useThree((state) => state.invalidate);
  const flightRef = useRef<{
    spring: SpringState;
    rest: { yaw: number; pitch: number; fov: number };
  } | null>(null);

  useFrame((_, delta) => {
    if (!active || !(camera instanceof PerspectiveCamera)) {
      return;
    }
    if (flightRef.current === null) {
      // First active frame: the current pose IS the authored resting frame.
      const { yaw, pitch } = lookStateFromCamera(camera);
      flightRef.current = {
        spring: { value: 0, velocity: 0 },
        rest: { yaw, pitch, fov: camera.fov },
      };
    }
    const flight = flightRef.current;
    stepSpring(flight.spring, 1, Math.min(delta, 1 / 20), FIRST_LIGHT_SPRING);
    const p = Math.min(flight.spring.value, 1);
    const away = 1 - p;
    camera.quaternion.setFromEuler(
      firstLightEuler.set(
        flight.rest.pitch + FIRST_LIGHT_PITCH_OFFSET_RAD * away,
        flight.rest.yaw + FIRST_LIGHT_YAW_OFFSET_RAD * away,
        0,
        "YXZ",
      ),
    );
    camera.fov = flight.rest.fov + FIRST_LIGHT_FOV_OFFSET_DEG * away;
    camera.updateProjectionMatrix();
    const overlay = overlayRef.current;
    if (overlay !== null) {
      overlay.style.opacity = String(FIRST_LIGHT_OVERLAY_MAX_OPACITY * away);
    }
    invalidate();
    if (p >= 0.995) {
      // Land exactly on the rest frame; WalkControls adopts it on re-enable.
      camera.quaternion.setFromEuler(
        firstLightEuler.set(flight.rest.pitch, flight.rest.yaw, 0, "YXZ"),
      );
      camera.fov = flight.rest.fov;
      camera.updateProjectionMatrix();
      onDone();
    }
  });

  return null;
}

/**
 * Seed the camera from a valid ?look= param, exactly once. Mounted BEFORE
 * WalkControls in the walk fragment: React runs sibling effects in mount
 * order, so this pose is on the camera by the time WalkControls' enable
 * effect adopts it as spring rest — the recipient simply IS standing where
 * the sender stood. (Canvas onCreated is NOT reliable for this: it can fire
 * after child effects, letting WalkControls adopt the default pose first and
 * spring straight back over the seed.)
 */
function InitialLookRig({ look }: { readonly look: TwinLook | null }): null {
  const camera = useThree((state) => state.camera);
  const invalidate = useThree((state) => state.invalidate);
  const appliedRef = useRef(false);

  useEffect(() => {
    if (appliedRef.current || look === null || !(camera instanceof PerspectiveCamera)) {
      return;
    }
    appliedRef.current = true;
    camera.quaternion.setFromEuler(
      firstLightEuler.set(
        (look.pitchDeg * Math.PI) / 180,
        (look.yawDeg * Math.PI) / 180,
        0,
        "YXZ",
      ),
    );
    camera.fov = look.fovDeg;
    camera.updateProjectionMatrix();
    invalidate();
  }, [camera, invalidate, look]);

  return null;
}

/** Does this engine schedule real idle work? Decided once, so a slice and its
 *  cancellation can never disagree about which handle space they are in. */
const HAS_IDLE_CALLBACK =
  typeof requestIdleCallback === "function" && typeof cancelIdleCallback === "function";
/** Slice cadence where requestIdleCallback is missing (Safari < 17, happy-dom). */
const WARM_FALLBACK_SLICE_MS = 350;

/** Ask for one warm slice. The fallback grants a nominal budget so the queue's
 *  deadline gate stays meaningful on engines with no real IdleDeadline. */
function requestWarmSlice(run: (deadline: IdleDeadlineLike) => void): number {
  if (HAS_IDLE_CALLBACK) {
    return requestIdleCallback(run, { timeout: NEIGHBOUR_WARM_TIMEOUT_MS });
  }
  return window.setTimeout(() => {
    run({ didTimeout: false, timeRemaining: () => NEIGHBOUR_WARM_SLICE_MS });
  }, WARM_FALLBACK_SLICE_MS);
}

/** Hold a moved-on warm queue's textures briefly, so the node just walked to
 *  still finds the base prepared for it (NEIGHBOUR_WARM_RELEASE_GRACE_MS). */
function deferWarmReleases(releases: readonly (() => void)[]): void {
  window.setTimeout(() => {
    for (const release of releases) release();
  }, NEIGHBOUR_WARM_RELEASE_GRACE_MS);
}

function cancelWarmSlice(handle: number): void {
  if (HAS_IDLE_CALLBACK) {
    cancelIdleCallback(handle);
    return;
  }
  window.clearTimeout(handle);
}

/**
 * At rest, decode AND GPU-upload the nearest neighbours' base panos (shared
 * texture registry), so the NEXT hop starts sharp on both sides — the walk
 * never shows a loading photograph.
 *
 * The queue policy — which neighbours, in what order, how many — lives in
 * neighbour-warm.ts, where the cap and the deadline gate are unit-tested
 * without a GPU. This component is only the wiring: it turns nav-graph
 * adjacency into ranked candidates, and turns "acquire" and "upload" into the
 * two real operations. Crucially the upload is NOT run in the acquire's
 * promise continuation (which lands long after the idle window has closed) but
 * stashed and performed in later slices, behind a live deadline check, one
 * bounded texture-residency step per slice. The previous neighbour set's
 * registry refs are released as the walk moves on.
 *
 * It rests while the visitor's own view waits for its pictures: on a slow line
 * a neighbour's would stand beside them. Setting off gives up the picture on its
 * way, unless it is of the view they walk to, and lets no other out; what has
 * come is still made ready while they walk.
 */
function NeighborWarmer({
  neighbors,
  currentNode,
  nodesById,
  assetBase,
  resting,
  ownViewRef,
}: {
  readonly neighbors: readonly string[];
  readonly currentNode: TwinScanNode;
  readonly nodesById: ReadonlyMap<string, TwinScanNode>;
  readonly assetBase: string;
  readonly resting: boolean;
  readonly ownViewRef: Readonly<MutableRefObject<{ readonly nodeId: string }>>;
}): null {
  const gl = useThree((state) => state.gl);
  const queue = useMemo(() => {
    const candidates: WarmCandidate[] = [];
    for (const id of neighbors) {
      const node = nodesById.get(id);
      if (node !== undefined) {
        candidates.push({ id, position: e57PointToThree(node.pose.t) });
      }
    }
    return planNeighbourWarm(e57PointToThree(currentNode.pose.t), candidates);
  }, [neighbors, nodesById, currentNode]);

  // The queue begins once its view has its pictures, and lasts until the next view.
  const [begun, setBegun] = useState<readonly string[] | null>(null);
  if (!resting && begun !== queue) setBegun(queue);
  const hasBegun = begun === queue;
  const restingRef = useRef(resting);
  restingRef.current = resting;
  const fetchingRef = useRef<{ readonly id: string; readonly line: AbortController } | null>(null);
  const giveUpOthers = useCallback(() => {
    const fetching = fetchingRef.current;
    if (fetching !== null && fetching.id !== ownViewRef.current.nodeId) fetching.line.abort();
  }, [ownViewRef]);
  useEffect(() => {
    if (resting) giveUpOthers();
  }, [resting, giveUpOthers]);

  useEffect(() => {
    if (!hasBegun) return;
    const dispose = runNeighbourWarmQueue<Texture>({
      ids: queue,
      acquire: async (id) => {
        if (restingRef.current && id !== ownViewRef.current.nodeId) return null;
        const fetching = { id, line: new AbortController() };
        fetchingRef.current = fetching;
        // warmEquirectBase hands the texture to its callback synchronously
        // once decoded; stash it rather than uploading, so the ~33.5 MB
        // upload can be spent in slices that have time for it.
        const slot: { texture: Texture | null } = { texture: null };
        const release = await warmEquirectBase(id, assetBase, (texture) => {
          slot.texture = texture;
        }, fetching.line.signal);
        if (fetchingRef.current === fetching) fetchingRef.current = null;
        const texture = slot.texture;
        if (texture === null) {
          release();
          return null;
        }
        return { texture, release };
      },
      upload: (texture, deadline) =>
        advanceTextureResidency(gl, texture, () => canUploadInSlice(deadline)),
      requestSlice: requestWarmSlice,
      cancelSlice: cancelWarmSlice,
      releaseOnDispose: deferWarmReleases,
    });
    return () => {
      dispose();
      giveUpOthers();
    };
  }, [queue, assetBase, gl, hasBegun, ownViewRef, giveUpOthers]);
  return null;
}

/** A walk asks for the building's model this often; one that never comes, or
 *  cannot be read, would otherwise be fetched again at every view. */
const WALK_MESH_TRIES = 3;

/** Stands with the building's model under one Suspense, so it is put up when the model is there. */
function ModelArrival({ onThere }: { readonly onThere: () => void }): null {
  useEffect(onThere, [onThere]);
  return null;
}

/** Orbit tilt limit for the dollhouse — never under the floor plane. */
const DOLLHOUSE_MAX_POLAR_RAD = (85 * Math.PI) / 180;
/** Plan-mode interim tilt limit — keeps the vantage overhead until Task 7. */
const PLAN_MAX_POLAR_RAD = (30 * Math.PI) / 180;
/** Never let the orbit camera dolly closer than this (metres). */
const ORBIT_MIN_DISTANCE_M = 2;
/** Smallest orbit radius — tiny bundles still get a readable dollhouse. */
const ORBIT_MIN_RADIUS_M = 4;
/** Visual-gate value for the Trades Hall camera-facing dollhouse section. */
export const TRADES_HALL_DOLLHOUSE_CUTAWAY_INSET_M = 4;

/** Keep the presentation treatment venue-scoped until another scan is reviewed. */
export function dollhouseCutawayInsetForVenue(venueSlug: string): number | undefined {
  return venueSlug === "trades-hall" ? TRADES_HALL_DOLLHOUSE_CUTAWAY_INSET_M : undefined;
}

/**
 * Section boundary between the current storey and the nearest storey below.
 * Scan poses sit at camera height. The lowest pose classified on the current
 * storey is a conservative lower bound for occupied current-floor content.
 * One marker radius of clearance keeps the lowest current-floor dot visible.
 */
export function lowerFloorSectionMinimumY(
  nodes: readonly TwinScanNode[],
  currentFloor: number,
): number | undefined {
  let nearestLowerFloor = Number.NEGATIVE_INFINITY;
  let currentMinimumY = Number.POSITIVE_INFINITY;
  for (const node of nodes) {
    if (node.floor === currentFloor) {
      currentMinimumY = Math.min(currentMinimumY, node.pose.t[2]);
    } else if (node.floor < currentFloor) {
      nearestLowerFloor = Math.max(nearestLowerFloor, node.floor);
    }
  }
  if (!Number.isFinite(currentMinimumY) || !Number.isFinite(nearestLowerFloor)) {
    return undefined;
  }
  return currentMinimumY - DOLLHOUSE_DOT_RADIUS_M;
}

interface NodeExtent {
  readonly center: [number, number, number];
  readonly radius: number;
}

/** Centroid + bounding radius of the node poses in three space. */
function nodeExtent(nodes: readonly TwinScanNode[]): NodeExtent {
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (const node of nodes) {
    const [x, y, z] = e57PointToThree(node.pose.t);
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    minZ = Math.min(minZ, z);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
    maxZ = Math.max(maxZ, z);
  }
  if (!Number.isFinite(minX)) {
    return { center: [0, 0, 0], radius: ORBIT_MIN_RADIUS_M };
  }
  const radius =
    Math.max(maxX - minX, maxY - minY, maxZ - minZ, ORBIT_MIN_RADIUS_M * 2) / 2;
  return {
    center: [(minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2],
    radius,
  };
}

/**
 * Orbit rig for the mesh modes: boots the camera to a vantage on mode entry
 * (three-quarter for dollhouse, overhead for plan), then hands control to
 * drei's OrbitControls around the node-extent centroid. The demand loop is
 * woken by the house `onChange={() => { invalidate(); }}` pattern.
 */
function MeshOrbitRig({
  mode,
  extent,
  enabled,
}: {
  readonly mode: TwinMode;
  readonly extent: NodeExtent;
  /** False while a dive flight owns the camera. */
  readonly enabled: boolean;
}): ReactElement {
  const camera = useThree((state) => state.camera);
  const invalidate = useThree((state) => state.invalidate);

  useEffect(() => {
    if (!enabled) {
      return; // the DiveCamera owns the camera; it lands ON the boot vantage
    }
    const [cx, cy, cz] = extent.center;
    if (mode === "plan") {
      // Slight z lean keeps the up-vector defined when looking straight down.
      camera.position.set(cx, cy + extent.radius * 2.4, cz + 0.01);
    } else {
      camera.position.set(
        cx + extent.radius * 1.15,
        cy + extent.radius * 0.95,
        cz + extent.radius * 1.15,
      );
    }
    camera.lookAt(cx, cy, cz);
    invalidate();
  }, [mode, camera, extent, invalidate, enabled]);

  return (
    <OrbitControls
      makeDefault
      enabled={enabled}
      enableDamping
      target={extent.center}
      maxPolarAngle={mode === "plan" ? PLAN_MAX_POLAR_RAD : DOLLHOUSE_MAX_POLAR_RAD}
      minDistance={ORBIT_MIN_DISTANCE_M}
      maxDistance={extent.radius * 5}
      onChange={() => {
        invalidate();
      }}
    />
  );
}

/** The dollhouse-mode boot vantage — also the surfacing flight's destination,
 *  so the rig's re-boot after a dive up is a visual no-op. */
function orbitVantage(extent: NodeExtent): [number, number, number] {
  return [
    extent.center[0] + extent.radius * 1.15,
    extent.center[1] + extent.radius * 0.95,
    extent.center[2] + extent.radius * 1.15,
  ];
}

const TWIN_MODE_OPTIONS: readonly { readonly id: TwinMode; readonly label: string }[] = [
  { id: "walk", label: TWIN_MODE_WALK_LABEL },
  { id: "dollhouse", label: TWIN_MODE_DOLLHOUSE_LABEL },
  { id: "plan", label: TWIN_MODE_PLAN_LABEL },
];

/**
 * The segmented view-mode control (WAI-ARIA radio group): click or arrow-key
 * between Walk / Dollhouse / Plan. Roving tabindex — the active segment is
 * the group's single tab stop, arrows move both selection and focus.
 */
function TwinModeControl({
  mode,
  setMode,
  onWarmMesh,
}: {
  readonly mode: TwinMode;
  readonly setMode: (mode: TwinMode) => void;
  /** Fired on hover/focus of the control — intent to view the mesh. */
  readonly onWarmMesh?: () => void;
}): ReactElement {
  const buttonsRef = useRef(new Map<TwinMode, HTMLButtonElement | null>());

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const step =
      event.key === "ArrowRight" || event.key === "ArrowDown"
        ? 1
        : event.key === "ArrowLeft" || event.key === "ArrowUp"
          ? -1
          : 0;
    if (step === 0) {
      return;
    }
    event.preventDefault();
    const index = TWIN_MODE_OPTIONS.findIndex((option) => option.id === mode);
    const next =
      TWIN_MODE_OPTIONS[(index + step + TWIN_MODE_OPTIONS.length) % TWIN_MODE_OPTIONS.length];
    if (next !== undefined) {
      setMode(next.id);
      buttonsRef.current.get(next.id)?.focus();
    }
  };

  return (
    <div
      className="vv-twin-mode"
      role="radiogroup"
      aria-label={TWIN_MODE_GROUP_LABEL}
      data-testid="twin-mode-control"
      onKeyDown={onKeyDown}
      onPointerEnter={onWarmMesh}
      onFocus={onWarmMesh}
    >
      {TWIN_MODE_OPTIONS.map(({ id, label }) => (
        <button
          key={id}
          ref={(element) => {
            buttonsRef.current.set(id, element);
          }}
          type="button"
          role="radio"
          aria-checked={mode === id}
          tabIndex={mode === id ? 0 : -1}
          className={
            mode === id ? "vv-twin-mode-option vv-twin-mode-option--active" : "vv-twin-mode-option"
          }
          onClick={() => {
            setMode(id);
          }}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

/**
 * The initial-load shimmer's phases: "loading" while the FIRST node streams
 * toward its base tier, "fading" while the hairline fades out, "done" once
 * unmounted. Hops never re-arm it — the shimmer belongs to the opening
 * moment only.
 */
export type TwinShimmerPhase = "loading" | "fading" | "done";

/** Milliseconds the fading shimmer stays mounted for its CSS fade. */
export const SHIMMER_FADE_MS = 450;

/**
 * Pure transition for the shimmer: a base-tier arrival on the initial node
 * ends it, as does ANY tier report from a different node (the visitor walked
 * on — the opening moment is over). Preview tiers on the initial node keep
 * it shimmering. Exported for unit tests.
 */
export function shimmerPhaseAfterTier(
  phase: TwinShimmerPhase,
  reportedNodeId: string,
  initialNodeId: string,
  tier: "preview" | "base",
): TwinShimmerPhase {
  if (phase !== "loading") {
    return phase;
  }
  if (reportedNodeId !== initialNodeId) {
    return "fading";
  }
  return tier === "base" ? "fading" : phase;
}

export interface TwinViewerProps {
  readonly manifest: TwinManifest;
  /** Bundle base URL including the venue segment, e.g. `/twin/trades-hall`. */
  readonly assetBase: string;
}

export function TwinViewer({ manifest, assetBase }: TwinViewerProps): ReactElement | null {
  const walk = useTwinWalk(manifest);
  const hasMesh = manifest.mesh !== undefined;
  const { mode, setMode } = useTwinMode(hasMesh);
  // The element the fullscreen button takes fullscreen — the viewer root, so
  // the canvas AND the HUD stay inside the fullscreen surface.
  const viewerRef = useRef<HTMLDivElement>(null);
  // The browser can take the canvas's graphics away (a backgrounded phone, a
  // driver reset); this brings them back, or gives the tour a new canvas.
  const graphics = useTwinGraphicsRecovery();
  // Dollhouse warm gating (finding [33]): only desktops with memory headroom
  // pay the ~7 MB glb speculatively; everyone else waits for intent so a
  // walk-only mobile visitor never downloads it.
  const [warmMesh, setWarmMesh] = useState(false);
  const desktopCanWarm = useMemo(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return false;
    }
    const mem = (navigator as { deviceMemory?: number }).deviceMemory;
    return (mem === undefined || mem >= 4) && window.matchMedia("(pointer: fine)").matches;
  }, []);

  // The opening: the canvas holds black until the first pano texture is on
  // stage, then fades in (CSS, ~500 ms; reduced motion cuts straight in).
  // The shimmer under the node label runs for the initial node's stream only.
  const [stageLive, setStageLive] = useState(false);
  const [shimmerPhase, setShimmerPhase] = useState<TwinShimmerPhase>("loading");
  const initialNodeIdRef = useRef(walk.currentId);
  const activePanoRef = useRef({ nodeId: walk.currentId, mode });
  activePanoRef.current = { nodeId: walk.targetId ?? walk.currentId, mode };
  const [panoFailure, setPanoFailure] = useState<{ nodeId: string; hasPreview: boolean } | null>(null);
  const [panoRetries, setPanoRetries] = useState<Readonly<Record<string, number>>>({});
  const retryingPanoRef = useRef<string | null>(null);

  // — the exact-view deep link (?look=): decoded ONCE from the pristine URL.
  // Applied only when it names the node the walk actually opened on (the share
  // button writes ?node= and &look= consistently; a tampered mismatch or a
  // malformed value is simply ignored — never a broken load).
  const [searchParams] = useSearchParams();
  const initialLookRef = useRef(
    (() => {
      const look = decodeTwinLook(searchParams.get("look"));
      if (look !== null && look.nodeId === walk.currentId) {
        return look;
      }
      // No shared view: open on the AUTHORED hero frame. The first frame is
      // the product — it faces the room's best view (the dome), never
      // whatever direction the scanner happened to call north.
      if (manifest.entryLook !== undefined && walk.currentId === manifest.entryNodeId) {
        return { nodeId: walk.currentId, ...manifest.entryLook };
      }
      return null;
    })(),
  );

  // Live camera pose, mirrored by YawProbe each frame — read at share-click
  // time to mint the "stand where I'm standing" link.
  const liveLookRef = useRef<LiveLook>({ yawRad: 0, pitchRad: 0, fovDeg: 75 });

  // — First Light: the once-per-session establishing reveal. Decided from the
  // PRISTINE first render (before useTwinWalk canonicalises ?node= into the
  // URL): arrivals with intent (?node=/?look=/?mode=), reduced motion, and
  // repeat visits this session all skip straight to "done".
  const [firstLight, setFirstLight] = useState<"waiting" | "running" | "done">(() =>
    firstLightEligible({
      hasNodeParam: searchParams.get("node") !== null,
      hasLookParam: searchParams.get("look") !== null,
      hasModeParam: searchParams.get("mode") !== null,
      reducedMotion: prefersReducedMotion(),
      seenThisSession: firstLightSeen(),
    })
      ? "waiting"
      : "done",
  );
  const firstLightOverlayRef = useRef<HTMLDivElement | null>(null);

  // The Usher's pending route — state here (its consumer effect sits below,
  // after the hop flag it needs); documentation lives at that effect.
  const [usherQueue, setUsherQueue] = useState<readonly string[]>([]);

  const onPanoTier = useCallback((nodeId: string, tier: "preview" | "base") => {
    if (activePanoRef.current.mode !== "walk" || activePanoRef.current.nodeId !== nodeId) return;
    setStageLive(true);
    if (tier === "base") setPanoFailure((failure) => failure?.nodeId === nodeId ? null : failure);
    // A retry may immediately reapply its retained preview. It still has real
    // work outstanding even when this is no longer the opening viewpoint.
    if (retryingPanoRef.current !== nodeId || tier === "base") {
      setShimmerPhase((phase) =>
        shimmerPhaseAfterTier(phase, nodeId, initialNodeIdRef.current, tier),
      );
    }
    if (tier === "base" && retryingPanoRef.current === nodeId) retryingPanoRef.current = null;
    // First Light arms only once the HERO's base tier is on stage — the
    // overture never cranes over a soft preview.
    if (tier === "base" && nodeId === initialNodeIdRef.current) {
      setFirstLight((status) => {
        if (status !== "waiting") {
          return status;
        }
        markFirstLightSeen();
        return "running";
      });
    }
  }, []);

  const onPanoFailure = useCallback((nodeId: string, hasPreview: boolean) => {
    if (activePanoRef.current.mode !== "walk" || activePanoRef.current.nodeId !== nodeId) return;
    setPanoFailure({ nodeId, hasPreview });
    retryingPanoRef.current = null;
    setShimmerPhase("done");
    setFirstLight("done");
    if (hasPreview) setStageLive(true);
  }, []);

  // Any interaction dismisses the overture instantly — the visitor's intent
  // always wins. WalkControls re-adopts the camera wherever the crane was
  // (its enable effect reads the live pose), so there is never a snap.
  useEffect(() => {
    if (firstLight === "done") {
      return;
    }
    const cancel = (): void => {
      markFirstLightSeen();
      setFirstLight("done");
    };
    window.addEventListener("pointerdown", cancel);
    window.addEventListener("keydown", cancel);
    window.addEventListener("wheel", cancel);
    return () => {
      window.removeEventListener("pointerdown", cancel);
      window.removeEventListener("keydown", cancel);
      window.removeEventListener("wheel", cancel);
    };
  }, [firstLight]);

  // Never hold a slow connection hostage to choreography: if the hero base
  // hasn't landed in time, skip the overture and just be a viewer.
  useEffect(() => {
    if (firstLight !== "waiting") {
      return;
    }
    const timer = window.setTimeout(() => {
      markFirstLightSeen();
      setFirstLight("done");
    }, FIRST_LIGHT_FAILSAFE_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [firstLight]);

  // Mesh modes paint their own stage — never hold the canvas dark for them
  // (?mode=dollhouse deep links mount without any pano tier report).
  useEffect(() => {
    if (mode !== "walk") {
      setStageLive(true);
      // No pano tier ever reports in a mesh mode, so the opening shimmer would
      // spin forever (finding [21]); retire it the same way walking off the
      // initial node does — advance loading → fading and let it play out.
      setShimmerPhase((phase) => (phase === "loading" ? "fading" : phase));
      // Leaving the walk abandons any Usher ride mid-route.
      setUsherQueue([]);
    }
  }, [mode]);

  // Walking off the initial node ends the opening even without a base tier
  // (teleports and reduced-motion swaps land with no travelling report).
  useEffect(() => {
    if (walk.currentId !== initialNodeIdRef.current) {
      setShimmerPhase((phase) => (phase === "loading" ? "fading" : phase));
    }
  }, [walk.currentId]);

  // The fading shimmer unmounts once its CSS fade has played out.
  useEffect(() => {
    if (shimmerPhase !== "fading") {
      return;
    }
    const timer = window.setTimeout(() => {
      setShimmerPhase("done");
    }, SHIMMER_FADE_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [shimmerPhase]);

  // The dive (Phase 2, Task 6): down = dollhouse → node (arrive lands the
  // walk there); up = surfacing (mode already dollhouse; flight ends on the
  // orbit boot vantage so the rig re-boot is a visual no-op).
  const dive = useDive({
    onArrive: (nodeId, direction: DiveDirection) => {
      if (direction === "down") {
        walk.hopTo(nodeId, { teleport: true });
        setMode("walk");
      }
    },
  });
  const orbitPosRef = useRef<[number, number, number]>([0, 0, 0]);
  const flightRef = useRef<DiveFlight>({
    from: [0, 0, 0],
    to: [0, 0, 0],
    progress: 0,
    fovFrom: 50,
    fovTo: 75,
    look: [0, 0, 0],
  });

  const meshUrl = manifest.mesh === undefined ? null : `${assetBase}/${manifest.mesh.path}`;
  const extent = useMemo(() => nodeExtent(manifest.nodes), [manifest]);
  const dollhouseCutawayInsetM = dollhouseCutawayInsetForVenue(manifest.venueSlug);

  const nodesById = useMemo(
    () => new Map<string, TwinScanNode>(manifest.nodes.map((node) => [node.id, node])),
    [manifest],
  );

  // The line belongs to the view the visitor stands in, or is walking to: its
  // own pictures first, then its neighbours', nearest first (the likeliest next
  // step, and the order NeighborWarmer decodes them in), then the mesh. A mesh
  // mode shows no panorama, so there the line is the mesh's at once.
  const ownViewId = walk.targetId ?? walk.currentId;
  const { neighborsOf } = walk;
  const ownNeighboursNearestFirst = useMemo(() => {
    const own = nodesById.get(ownViewId);
    if (own === undefined) return [];
    const candidates = neighborsOf(ownViewId).flatMap((id): WarmCandidate[] => {
      const node = nodesById.get(id);
      return node === undefined ? [] : [{ id, position: e57PointToThree(node.pose.t) }];
    });
    return planNeighbourWarm(e57PointToThree(own.pose.t), candidates, candidates.length);
  }, [nodesById, ownViewId, neighborsOf]);
  const line = useTwinPrefetch(
    manifest.imagery === "equirect" && mode === "walk" ? ownViewId : null,
    ownNeighboursNearestFirst,
    assetBase,
    panoRetries[ownViewId] ?? 0,
  );
  // Whether the walk's mesh waits for its turn, is on its way, or is its loader's.
  const [meshTurn, setMeshTurn] = useState<"waits" | "comes" | "loads">("waits");
  const walkMeshMisses = useRef(0);
  // A mesh that does not come leaves the walk as it is and gives its turn back:
  // it is asked for again when a next view has everything. The dollhouse and
  // the plan are nothing without it. There a first failure may be an old one,
  // kept from a line that has long come back, so it is answered by asking
  // again; a second one is told.
  const [meshAsk, setMeshAsk] = useState<"first" | "again" | "failed" | "there">("first");
  const [meshAskedIn, setMeshAskedIn] = useState(mode);
  if (meshAskedIn !== mode) {
    setMeshAskedIn(mode);
    // Between the dollhouse and the plan a request under way goes on.
    setMeshAsk(mode === "walk" || meshAsk === "failed" ? "first" : meshAsk);
  }
  const onMeshError = (): void => {
    // The loader keeps a failure and would throw it at whoever asks next.
    if (meshUrl !== null) {
      useGLTF.clear(meshUrl);
      letGoOfMesh(meshUrl);
    }
    setMeshTurn("waits");
    setWarmMesh(false);
    if (mode === "walk") walkMeshMisses.current += 1;
    else setMeshAsk((ask) => ask === "first" ? "again" : "failed");
  };
  const onMeshThere = useCallback(() => {
    walkMeshMisses.current = 0;
    if (meshUrl !== null) letGoOfMesh(meshUrl);
    setMeshTurn("loads");
    setMeshAsk((ask) => ask === "again" ? "there" : ask);
  }, [meshUrl]);

  // Warm the dollhouse so a Surface dive never flies through an unloaded void.
  // Intent (a hover/focus on the mesh affordances) warms immediately; a capable
  // desktop also warms speculatively after a beat so its dive is always instant
  // — but a mobile / low-memory walk-only visitor never pays the 7 MB unless
  // they reach for the mesh (finding [33]). The walk's own pictures never
  // compete with the fetch: it waits for its turn. A file on its way is waited
  // for, by the dollhouse too: a second request would start again from nothing.
  useEffect(() => {
    // The dollhouse and the plan ask for themselves: a failure in here would be
    // kept unseen, and answer the next press on "Try again".
    if (mode !== "walk" || meshUrl === null || meshTurn === "comes" ||
      !((desktopCanWarm && meshTurn === "loads") || warmMesh)) {
      return;
    }
    const timer = window.setTimeout(
      () => {
        preloadDollhouse(meshUrl);
      },
      warmMesh ? 0 : 2500,
    );
    return () => {
      window.clearTimeout(timer);
    };
  }, [mode, meshUrl, desktopCanWarm, meshTurn, warmMesh]);

  const currentNode = nodesById.get(walk.currentId);
  const targetNode = walk.targetId === null ? undefined : nodesById.get(walk.targetId);
  const dollhouseCutawayMinimumY =
    dollhouseCutawayInsetM === undefined || currentNode === undefined
      ? undefined
      : lowerFloorSectionMinimumY(manifest.nodes, currentNode.floor);
  const hopping = targetNode !== undefined;
  // Parallax hops (the moonshot): mount the projective mesh stage only on a
  // fine-pointer device, and only once the stage is live AND the browser has
  // idled — the ~7 MB dollhouse glb must never compete with the panos for
  // first paint (finding [33] still holds: no speculative download before the
  // visitor is actually walking).
  const [parallaxReady, setParallaxReady] = useState(false);
  useEffect(() => {
    if (!stageLive || parallaxReady) {
      return;
    }
    if (
      typeof window === "undefined" ||
      typeof window.matchMedia !== "function" ||
      !window.matchMedia("(pointer: fine)").matches
    ) {
      return;
    }
    if (typeof requestIdleCallback === "function") {
      const handle = requestIdleCallback(() => {
        setParallaxReady(true);
      });
      return () => {
        if (typeof cancelIdleCallback === "function") {
          cancelIdleCallback(handle);
        }
      };
    }
    const timer = window.setTimeout(() => {
      setParallaxReady(true);
    }, 1500);
    return () => {
      window.clearTimeout(timer);
    };
  }, [stageLive, parallaxReady]);
  // The mesh's ~7 MB go the first time that a view has had everything it wants.
  // Somebody who has reached for the mesh has sent its loader for it already.
  const meshWanted = useRef(false);
  meshWanted.current = warmMesh || mode !== "walk";
  useEffect(() => {
    if (line !== "free" || !parallaxReady || walkMeshMisses.current >= WALK_MESH_TRIES) return;
    setMeshTurn((turn) => turn !== "waits" ? turn : meshWanted.current ? "loads" : "comes");
  }, [line, parallaxReady]);
  useEffect(() => {
    if (meshTurn !== "comes" || meshUrl === null) return;
    const leaving = new AbortController();
    void fetchMeshAhead(meshUrl, leaving.signal).then((came) => {
      if (leaving.signal.aborted) return;
      if (!came) walkMeshMisses.current += 1;
      setMeshTurn(came ? "loads" : "waits");
    });
    return () => {
      leaving.abort();
    };
  }, [meshTurn, meshUrl]);
  useEffect(() => () => {
    if (meshUrl !== null) letGoOfMesh(meshUrl);
  }, [meshUrl]);
  // "In motion" holds true through the sub-frame gaps BETWEEN chained hops, so
  // the arriving pano keeps deferring its heavy base upload for the whole walk —
  // not just one hop — and fires it only once you actually stop (~250 ms after
  // the last hop). Without this, a continuous hold-to-walk sneaks a ~50 ms base
  // upload into each hop the instant `hopping` flickers false, re-introducing
  // the stutter (finding [32]).
  const [inMotion, setInMotion] = useState(false);
  useEffect(() => {
    if (hopping) {
      setInMotion(true);
      return;
    }
    const timer = window.setTimeout(() => {
      setInMotion(false);
    }, 250);
    return () => {
      window.clearTimeout(timer);
    };
  }, [hopping]);

  // — The Usher (SS++ phase 1): a minimap pick GLIDES the real corridor route
  // (shortest path over the nav graph) instead of teleport-cutting, building
  // the visitor's mental model of how the building connects. The queue feeds
  // the existing hop machine one neighbour at a time, so all the chained-hop
  // craft (fov-surge suppression, base-tier deferral, seamless crossfade)
  // applies automatically. A second pick mid-ride short-circuits straight to
  // that target; a pick during a single glide rides on from where it lands;
  // any manual travel clears the ride.
  useEffect(() => {
    if (hopping || usherQueue.length === 0) {
      return;
    }
    const [next, ...rest] = usherQueue;
    if (next !== undefined && next !== walk.currentId) {
      walk.hopTo(next);
    }
    setUsherQueue(rest);
  }, [hopping, usherQueue, walk]);

  const diveNode = dive.target === null ? undefined : nodesById.get(dive.target);

  // Refresh the flight ref after every commit; DiveCamera reads it per frame.
  useEffect(() => {
    if (diveNode === undefined) {
      return;
    }
    const nodePos = e57PointToThree(diveNode.pose.t);
    const flight = flightRef.current;
    flight.progress = dive.progress;
    flight.from = dive.from;
    if (dive.direction === "down") {
      flight.to = nodePos;
      flight.fovFrom = 50;
      flight.fovTo = 75;
      // Gaze: through the destination, extended along the flight's horizontal
      // direction so arrival looks INTO the room, not at a point underfoot.
      flight.look = [
        nodePos[0] + (nodePos[0] - dive.from[0]) * 0.35,
        nodePos[1],
        nodePos[2] + (nodePos[2] - dive.from[2]) * 0.35,
      ];
    } else {
      flight.to = orbitVantage(extent);
      flight.fovFrom = 75;
      flight.fovTo = 50;
      flight.look = extent.center;
    }
  });

  // The dolly ref is refreshed after every commit; CameraDolly's useFrame
  // reads it on the next painted frame.
  const dollyRef = useRef<DollyState>({
    from: [0, 0, 0],
    to: [0, 0, 0],
    progress: 0,
    travelYaw: null,
    hopKey: "",
  });
  useEffect(() => {
    if (currentNode === undefined) {
      return;
    }
    const from = e57PointToThree(currentNode.pose.t);
    dollyRef.current.from = from;
    if (targetNode === undefined) {
      dollyRef.current.to = from;
      dollyRef.current.progress = 0;
      dollyRef.current.travelYaw = null;
      dollyRef.current.hopKey = "";
    } else {
      const to = e57PointToThree(targetNode.pose.t);
      dollyRef.current.to = to;
      dollyRef.current.progress = walk.progress;
      // three YXZ yaw facing the horizontal travel direction (-Z forward).
      dollyRef.current.travelYaw = Math.atan2(-(to[0] - from[0]), -(to[2] - from[2]));
      dollyRef.current.hopKey = `${currentNode.id}->${targetNode.id}`;
    }
  });

  // The share link carries the exact view (SS++ "the irresistible link"):
  // ?node= keeps the walk's source of truth, &look= adds the camera, so the
  // recipient lands standing where the sender stood, gazing at the same dome.
  // Mesh modes share the plain location (a look param is a walk concept).
  const shareUrl = useCallback((): string => {
    const url = new URL(window.location.href);
    if (mode === "walk") {
      const live = liveLookRef.current;
      url.searchParams.set("node", walk.currentId);
      url.searchParams.set(
        "look",
        encodeTwinLook({
          nodeId: walk.currentId,
          yawDeg: (live.yawRad * 180) / Math.PI,
          pitchDeg: (live.pitchRad * 180) / Math.PI,
          fovDeg: live.fovDeg,
        }),
      );
    }
    return url.toString();
  }, [mode, walk.currentId]);

  // The Usher, as one function rather than two copies. The minimap and the
  // quick-action rail must behave identically — a room reached by naming it
  // should glide exactly as a room reached by pointing at it — and the fallback
  // ladder below is subtle enough that two hand-maintained versions would drift.
  // The decision itself is planUsherRide (travel-route.ts), pure and tested on
  // its own: a pick during a glide rides on from where that glide lands.
  const usherTo = useCallback(
    (id: string): void => {
      const plan = planUsherRide(
        {
          fromId: walk.currentId,
          landingId: walk.targetId,
          ridePending: usherQueue.length > 0,
          toId: id,
          reducedMotion: prefersReducedMotion(),
        },
        manifest.edges,
      );
      if (plan.kind === "teleport") {
        setUsherQueue([]);
        walk.hopTo(id, { teleport: true });
        return;
      }
      setUsherQueue(plan.steps);
    },
    [manifest.edges, usherQueue.length, walk],
  );

  // — the measure tool.
  //
  // The rooms the rail used to offer as "Walk to <room>" chips now live in the
  // Rooms panel, which states each room's published figures beside its name and
  // groups them by storey. Passing them BOTH would give a screen-reader user two
  // identically named controls going to the same place, and it is also what
  // makes the left column overflow: the slot model in RoomSelector.test.tsx
  // proves the four-chip rail rises through its own neighbours. So the rail
  // keeps only the capability the panel does not have — the plan view.
  const [measuring, setMeasuring] = useState(false);
  const [measurePicks, setMeasurePicks] = useState<readonly MeasureVec3[]>([]);
  const [measureScreens, setMeasureScreens] = useState<
    readonly (MeasureScreenPoint | null)[]
  >([]);
  const measurePickAtCentreRef = useRef<(() => void) | null>(null);
  // Armed only where a click can land on real geometry. See the picker's header.
  const measureArmed = measuring && hasMesh && mode !== "walk";

  const onMeasurePick = useCallback((world: MeasureVec3): void => {
    // A third pick starts a fresh measurement rather than being ignored. A tool
    // that goes inert after two points makes the visitor hunt for Clear before
    // they can measure the next thing, which is the whole interaction.
    setMeasurePicks((was) => (was.length >= 2 ? [world] : [...was, world]));
  }, []);

  const clearMeasure = useCallback((): void => {
    setMeasurePicks([]);
    setMeasureScreens([]);
  }, []);

  const dismissMeasure = useCallback((): void => {
    setMeasuring(false);
    setMeasurePicks([]);
    setMeasureScreens([]);
  }, []);

  // Leaving the mesh modes puts the tool away. Left armed, its Escape listener
  // would outlive the geometry it measures and swallow Escape for the enquiry
  // modal and the fullscreen control while doing nothing visible.
  useEffect(() => {
    if (mode === "walk") {
      setMeasuring(false);
      setMeasurePicks([]);
      setMeasureScreens([]);
    }
  }, [mode]);

  const measurePoints = useMemo<readonly MeasurePoint[]>(
    () =>
      measurePicks.map((world, index) => ({
        world,
        screen: measureScreens[index] ?? null,
      })),
    [measurePicks, measureScreens],
  );

  const onPickAtCentre = useCallback((): void => {
    measurePickAtCentreRef.current?.();
  }, []);

  if (currentNode === undefined) {
    // Unreachable in practice: the walk only yields ids from this manifest.
    return null;
  }

  // Crossfade with NO black flash: the departing pano stays fully opaque
  // UNDERNEATH (renderOrder 0) while the arriving pano fades in ON TOP
  // (renderOrder 1). Once both textures are loaded this is identical to a
  // cross-dissolve (opaque base + alpha-`progress` overlay = progress blend);
  // but if the arriving node's texture is still streaming over the network the
  // opaque departing pano keeps filling the view, so a hop can never flash black
  // between nodes the way a symmetric 1−progress / progress fade did.
  const stages: { node: TwinScanNode; opacity: number; renderOrder: number }[] = [
    { node: currentNode, opacity: 1, renderOrder: 0 },
  ];
  if (targetNode !== undefined) {
    stages.push({ node: targetNode, opacity: walk.progress, renderOrder: 1 });
  }

  // Where the visitor stands, for the HUD label: the confirmed room or the
  // viewpoint number (twin-copy.ts whereStanding).
  const currentWhere = whereStanding(walk.currentId);

  return (
    <div
      ref={viewerRef}
      className={stageLive ? "vv-twin-viewer vv-twin-viewer--live" : "vv-twin-viewer"}
      // Named, described interactive region so a screen-reader user meets a
      // real walkthrough — not an anonymous <canvas> (finding [12]). WASD /
      // arrow travel already works by keyboard, which the application role
      // signals; keyboard look/zoom is the remaining gap (finding [9]).
      role="application"
      aria-label={twinViewerLabel(manifest.name)}
      aria-roledescription={TWIN_VIEWER_ROLE}
    >
      <div className="vv-twin-canvas">
      <Canvas
        key={graphics.canvasKey}
        frameloop="demand"
        dpr={[1, 2]}
        gl={{ powerPreference: "high-performance" }}
        camera={{ fov: 75, near: 0.1, far: 200 }}
      >
        {graphics.watch}
        {mode === "walk" ? (
          <>
            {/* Order matters: the look seed must land before WalkControls
                adopts the camera as its spring rest. */}
            <InitialLookRig look={initialLookRef.current} />
            <WalkControls enabled={!hopping && firstLight !== "running"} />
            <CameraDolly dolly={dollyRef} />
            <FirstLightRig
              active={firstLight === "running"}
              overlayRef={firstLightOverlayRef}
              onDone={() => {
                setFirstLight("done");
              }}
            />
            <TravelControls
              enabled
              hopping={hopping}
              currentNode={currentNode}
              neighbors={walk.neighbors}
              nodesById={nodesById}
              onTravel={(id) => {
                setUsherQueue([]); // manual travel always ends an Usher ride
                walk.hopTo(id);
              }}
            />
            {stages.map(({ node, opacity, renderOrder }) => (
              <PanoStage
                key={node.id}
                nodeId={node.id}
                position={e57PointToThree(node.pose.t)}
                quaternion={e57QuatToThree(node.pose.q)}
                assetBase={assetBase}
                opacity={opacity}
                renderOrder={renderOrder}
                hopping={inMotion}
                exposure={node.exposure}
                imagery={manifest.imagery}
                onTier={onPanoTier}
                onFailure={onPanoFailure}
                retryKey={panoRetries[node.id] ?? 0}
              />
            ))}
            {/* The moonshot: during hops the panos are projected onto the real
                building geometry, so movement carries TRUE parallax instead of
                a sliding crossfade. Invisible at rest (the spheres remain the
                optically-perfect photograph); pixel-identical at both hop
                endpoints by construction, so there is no seam to hide. */}
            {parallaxReady && (
              <NeighborWarmer
                neighbors={walk.neighbors}
                currentNode={currentNode}
                nodesById={nodesById}
                assetBase={assetBase}
                resting={line === "own"}
                ownViewRef={activePanoRef}
              />
            )}
            {parallaxReady && meshTurn === "loads" && meshUrl !== null && (
              <MeshErrorBoundary meshUrl={meshUrl} fallback={null} onError={onMeshError}>
                <Suspense fallback={null}>
                  <ParallaxStage
                    meshUrl={meshUrl}
                    assetBase={assetBase}
                    currentNode={currentNode}
                    targetNode={targetNode}
                    progress={walk.progress}
                  />
                </Suspense>
              </MeshErrorBoundary>
            )}
            {/* The building's own navigation graph, drawn on the floor it
                describes. Mounted BEFORE the nav rings so the rings paint over
                it: the constellation is the map, the rings are the affordance,
                and the map must never be the brighter of the two. Hidden during
                a hop, like the rings — a graph sliding under a moving camera
                reads as an artefact rather than as ground. */}
            {!hopping && (
              <FloorConstellation
                nodes={manifest.nodes}
                edges={manifest.edges}
                currentId={walk.currentId}
              />
            )}
            {!hopping && (
              <NavMarkers
                neighbors={walk.neighbors}
                nodesById={nodesById}
                onHop={(id) => {
                  setUsherQueue([]); // manual travel always ends an Usher ride
                  walk.hopTo(id);
                }}
              />
            )}
            <YawProbe lookRef={liveLookRef} />
          </>
        ) : (
          meshUrl !== null && (
            <>
              {meshAsk !== "failed" && meshTurn !== "comes" && (
                <MeshErrorBoundary
                  key={meshAsk === "first" ? "first" : "again"}
                  meshUrl={meshUrl}
                  fallback={null}
                  onError={onMeshError}
                >
                  <Suspense fallback={null}>
                    <DollhouseStage
                      meshUrl={meshUrl}
                      nodes={manifest.nodes}
                      currentId={walk.currentId}
                      cutaway={
                        dollhouseCutawayInsetM === undefined
                          ? undefined
                          : {
                              enabled: mode === "dollhouse" && !dive.diving,
                              target: extent.center,
                              insetM: dollhouseCutawayInsetM,
                              ...(dollhouseCutawayMinimumY === undefined
                                ? {}
                                : { minimumY: dollhouseCutawayMinimumY }),
                            }
                      }
                      onDive={(id) => {
                        // A dot press while measuring would fly the visitor into
                        // the walk mid-measurement, taking the geometry the picks
                        // were made against off stage with it.
                        if (measureArmed) {
                          return;
                        }
                        dive.dive(id, {
                          position: [...orbitPosRef.current],
                          direction: "down",
                        });
                      }}
                    />
                    <ModelArrival onThere={onMeshThere} />
                  </Suspense>
                </MeshErrorBoundary>
              )}
              <MeshOrbitRig mode={mode} extent={extent} enabled={!dive.diving} />
              <CameraProbe position={orbitPosRef} />
              {measureArmed && (
                <MeasurePicker
                  points={measurePicks}
                  onPick={onMeasurePick}
                  onProject={setMeasureScreens}
                  pickAtCentreRef={measurePickAtCentreRef}
                />
              )}
              {dive.diving && <DiveCamera flight={flightRef} />}
              {/* The dive's crossfade: descending, the target pano closes in
                  late (the camera flies through the real mesh interior);
                  surfacing, the departed pano releases early. */}
              {diveNode !== undefined && dive.direction === "down" && dive.progress > 0.45 && (
                <PanoStage
                  nodeId={diveNode.id}
                  position={e57PointToThree(diveNode.pose.t)}
                  quaternion={e57QuatToThree(diveNode.pose.q)}
                  assetBase={assetBase}
                  opacity={(dive.progress - 0.45) / 0.55}
                  exposure={diveNode.exposure}
                  imagery={manifest.imagery}
                />
              )}
              {diveNode !== undefined && dive.direction === "up" && dive.progress < 0.55 && (
                <PanoStage
                  nodeId={diveNode.id}
                  position={e57PointToThree(diveNode.pose.t)}
                  quaternion={e57QuatToThree(diveNode.pose.q)}
                  assetBase={assetBase}
                  opacity={1 - dive.progress / 0.55}
                  exposure={diveNode.exposure}
                  imagery={manifest.imagery}
                />
              )}
            </>
          )
        )}
      </Canvas>
      {graphics.notice}
      </div>
      {/* The opening wait, named. Until the first panorama is on stage the
          canvas holds black (its opacity is 0); the live walk measured 4 s of
          it on a desktop and 8 s or more on a phone, with only a small pill
          that a phone's clipped label hid. While nothing is on screen the
          stage says, centred, what it is waiting for; once the preview is
          up, the pill under the label carries the rest. Mounted only while
          that work is outstanding (the shimmer phase), so a failure or a
          finished view stops it. */}
      {shimmerPhase !== "done" && !stageLive && panoFailure === null && (
        <div
          data-testid="twin-load-shimmer"
          className={
            shimmerPhase === "fading"
              ? "vv-twin-opening vv-twin-opening--out"
              : "vv-twin-opening"
          }
        >
          <ActivityStatus variant="panel">
            {twinOpeningViewLine(lookUpRoom(walk.currentId)?.name ?? null)}
          </ActivityStatus>
        </div>
      )}
      <p className="vv-twin-work-in-progress">{TWIN_TOUR_LABEL}</p>
      <div className="vv-twin-viewer-content">
      {/* Polite arrival announcement — where the walk just moved to (finding
          [10]). Keyed span so identical text still re-announces on revisit. */}
      <p className="vv-sr-only" aria-live="polite" data-testid="twin-live-region">
        {twinViewpointAnnouncement(walk.currentId)}
      </p>

      {/* Settle vignette — deepens a few percent in motion, relaxes on arrival.
          Kept static at rest under reduced motion (never breathes). */}
      <div
        aria-hidden
        className={
          inMotion && !prefersReducedMotion()
            ? "vv-twin-vignette vv-twin-vignette--motion"
            : "vv-twin-vignette"
        }
      />

      {/* First Light's iris — a cool wash the rig opens to nothing as the
          camera cranes onto the hero frame. Mounted only while the overture
          is pending or playing; the rig writes its opacity by ref. */}
      {firstLight !== "done" && (
        <div
          ref={firstLightOverlayRef}
          aria-hidden
          data-testid="twin-first-light"
          className="vv-twin-first-light"
        />
      )}

      <div className="vv-twin-node-label" data-testid="twin-node-label">
        {/* Keyed span: node changes remount the text through a 200 ms fade. */}
        {/* Reads as twinNodeLabel: the venue, then where the visitor stands
            (the room where it is confirmed, else the viewpoint number). */}
        <span key={walk.currentId} className="vv-twin-node-label-text">
          {currentWhere === null ? manifest.name : (
            <>
              <span className="vv-twin-node-label-venue">{twinNodeLabelVenue(manifest.name)}</span>
              {currentWhere}
            </>
          )}
        </span>
        {shimmerPhase !== "done" && stageLive && mode === "walk" && (
          <span
            role="status"
            data-testid="twin-load-shimmer"
            className={
              shimmerPhase === "fading"
                ? "vv-twin-load-shimmer vv-twin-load-shimmer--out"
                : "vv-twin-load-shimmer"
            }
          ><ActivityIndicator size={24} /> {retryingPanoRef.current === walk.currentId
            ? TWIN_VIEW_RETRY_LOADING_LINE
            : TWIN_DETAIL_LOADING_LINE}</span>
        )}
        {mode === "walk" && panoFailure?.nodeId === walk.currentId && (
          <div className="vv-twin-load-error" role="status">
            <span>{panoFailure.hasPreview
              ? "Preview available. Full detail could not load."
              : "This view could not load."}</span>
            <button type="button" onClick={() => {
              retryingPanoRef.current = walk.currentId;
              for (const lod of panoFailure.hasPreview ? [4096] as const : [512, 4096] as const) {
                renewPano(`${assetBase}/${twinEquirectPath(walk.currentId, lod)}`);
              }
              setPanoFailure(null);
              setShimmerPhase("loading");
              setPanoRetries((previous) => ({
                ...previous, [walk.currentId]: (previous[walk.currentId] ?? 0) + 1,
              }));
            }}>Retry view</button>
          </div>
        )}
        {mode !== "walk" && meshAsk === "again" && (
          <span className="vv-twin-load-shimmer" role="status">
            <ActivityIndicator size={24} /> {TWIN_MODEL_LOADING_LINE}
          </span>
        )}
        {mode !== "walk" && meshAsk === "failed" && (
          <div className="vv-twin-load-error" role="status">
            <span>{TWIN_MODEL_ERROR_LINE}</span>
            <button type="button" onClick={() => {
              setMeshAsk("again");
              // This button goes; the keyboard stays with the mode they are in.
              viewerRef.current?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]')?.focus();
            }}>{TWIN_RETRY_LABEL}</button>
          </div>
        )}
      </div>
      {hasMesh && (
        <TwinModeControl
          mode={mode}
          setMode={setMode}
          // Reaching for the view-mode switch is intent to see the mesh — warm
          // the dollhouse now so the switch/dive is instant (finding [33]).
          onWarmMesh={() => {
            setWarmMesh(true);
          }}
        />
      )}
      {hasMesh && mode === "walk" && !hopping && (
        <button
          type="button"
          className="vv-twin-surface"
          onPointerEnter={() => {
            setWarmMesh(true);
          }}
          onFocus={() => {
            setWarmMesh(true);
          }}
          onClick={() => {
            // Surfacing: same flight, reversed — the mode flips first so the
            // mesh is on stage, then the spring carries the camera up to the
            // orbit vantage while the pano releases.
            const position = e57PointToThree(currentNode.pose.t);
            setMode("dollhouse");
            dive.dive(walk.currentId, { position, direction: "up" });
          }}
        >
          {TWIN_SURFACE_LABEL} <span aria-hidden>↑</span>
        </button>
      )}
      <TwinViewerControls
        venueName={manifest.name}
        viewerRef={viewerRef}
        shareUrl={shareUrl}
      />
      {/* The first place the twin is allowed to name a room. It renders only at
          the handful of viewpoints whose room a human validated against
          ground-truth photography (shell/twin-rooms.ts) and is silent
          everywhere else — the manifest's roomSlug is null on every node, and a
          guest told they are in the Grand Hall while looking at the Saloon has
          been lied to about the most basic claim the product makes. */}
      {mode === "walk" && (
        <RoomDossier currentId={walk.currentId} venueName={manifest.name} />
      )}

      {/* Offered next moves — now ONE, and the subtraction is deliberate. The
          rail used to carry a "Walk to <room>" chip per validated room; those
          moved into the Rooms panel, where each one arrives with the room's
          published figures beside it and grouped onto its storey. Leaving them
          here as well would put two identically named controls on screen going
          to the same place, and would keep the left column overflowing at
          landscape-phone heights. The plan view is the one capability the panel
          does not have, so it is the one chip that stays. */}
      {mode === "walk" && (
        <QuickActions
          onSeeThePlan={
            hasMesh
              ? () => {
                  setWarmMesh(true);
                  setMode("plan");
                }
              : undefined
          }
          onWalkTo={usherTo}
        />
      )}

      <p className="vv-twin-disclosure vv-twin-viewer-disclosure">{TWIN_DISCLOSURE}</p>
      {/* The coach waits in the wings until the overture has played. */}
      {mode === "walk" && firstLight === "done" && <TwinCoachHint />}

      {/* — the bottom-right slot: exactly one occupant, chosen by mode —
          Rooms while walking, the tape once there is geometry to lay it on.
          The two never coexist because the mode machine admits one mode, which
          is a stronger disjointness guarantee than any arithmetic. */}
      {mode === "walk" && (
        <RoomSelector
          nodes={manifest.nodes}
          currentId={walk.currentId}
          // The Usher, not a teleport: a room reached by naming it glides the
          // real corridor route, exactly like a room reached by pointing at it.
          onWalkTo={usherTo}
        />
      )}
      {hasMesh && mode !== "walk" && !measuring && (
        <button
          type="button"
          className="vv-twin-measure-trigger"
          onClick={() => {
            setMeasuring(true);
          }}
          data-testid="twin-measure-trigger"
        >
          {ICON_MEASURE}
          <span className="vv-twin-measure-trigger-label">{MEASURE_GROUP_LABEL}</span>
        </button>
      )}
      </div>
      {/* Projected positions use canvas fractions, so this overlay shares the
          full viewer bounds rather than the shorter HUD content area. */}
      {measureArmed && (
        <MeasureLayer
          points={measurePoints}
          onDismiss={dismissMeasure}
          onClear={clearMeasure}
          onPickAtCentre={onPickAtCentre}
        />
      )}
    </div>
  );
}
