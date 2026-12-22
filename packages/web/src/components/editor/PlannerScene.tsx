import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type PointerEvent, type ReactElement, type ReactNode } from "react";
import { useFrame, useThree, type RootState } from "@react-three/fiber";
import { NativeCanvas as Canvas, type NativeLiveFrame } from "../scene/NativeCanvas.js";
import { CaptureToneMapping } from "../scene/CaptureToneMapping.js";
import { PlannerRenderPipeline } from "../scene/PlannerRenderPipeline.js";
import { nativeFrameComposer, nativeFramePrecompile } from "../../lib/native-frame-composer.js";
import { nativePrecompilePending, requestNativePrecompile, subscribeNativePrecompile } from "../../lib/native-precompile.js";
import { governedRender, profilePixelRatio, readRenderDeviceContext, selectRenderProfile } from "../../lib/render-quality.js";
import { gpuProbeSettled, probeGpu, subscribeGpuProbe } from "../../lib/gpu-class.js";
import { RenderGovernor } from "../scene/RenderGovernor.js";
import { useRenderGovernorStore } from "../../stores/render-governor-store.js";
import type { SpaceDimensions } from "@omnitwin/types";
import { GRAND_HALL_RENDER_DIMENSIONS, scaleForRendering, toRenderSpace } from "../../constants/scale.js";
import type { FloorFootprint } from "../../lib/camera-rig.js";
import { PlannerCanvasBoundary } from "../PlannerCanvasBoundary.js";
import { CameraRig } from "../CameraRig.js";
import { InteriorCamera } from "../rooms/InteriorCamera.js";
import { roomSplatBundle, walkPoseForBundle } from "../../data/room-splat-bundles.js";
import { deviceDayGovernorOff } from "../../data/device-day-splat-bundles.js";
import { prefersReducedMotion } from "../../lib/reduced-motion.js";
import { GrandHallRoom } from "../GrandHallRoom.js";
import { RoomLighting } from "../RoomLighting.js";
import { FurnitureLightingExperiment } from "./FurnitureLightingExperiment.js";
import { resolveFurnitureLightingExperiment } from "../../lib/furniture-lighting-experiment.js";
import { FurnitureReflectionExperiment } from "./FurnitureReflectionExperiment.js";
import { resolveFurnitureReflectionExperiment } from "../../lib/furniture-reflection-experiment.js";
import { useLayoutTimelinePreviewStore } from "../../stores/layout-timeline-preview-store.js";
import { RoomMesh } from "./RoomMesh.js";
import { FrozenLayoutRoom } from "./FrozenLayoutRoom.js";
import { FrozenLayoutPreviewCamera } from "./FrozenLayoutPreviewCamera.js";
import { retainFrozenLayoutRoomModel, type FrozenLayoutRoomModel } from "../../lib/frozen-layout-room.js";
import { SectionPlane } from "../SectionPlane.js";
import { InvalidateOnToggle, AutoWallSelector } from "../WallTogglePanel.js";
import { XrayToggle } from "../XrayToggle.js";
import { MeasurementTool } from "../MeasurementTool.js";
import { TapeMeasure } from "../TapeMeasure.js";
import { PlacementGhost } from "../PlacementGhost.js";
import { WarmPieceInHand } from "../WarmPlacedVariants.js";
import { PlannerInteractionFloor } from "./PlannerInteractionFloor.js";
import { DiagramLabels } from "../DiagramLabels.js";
import { PlacedFurniture } from "../PlacedFurniture.js";
import { FurnitureContactShadows } from "./FurnitureContactShadows.js";
import { TableCandles } from "./TableCandles.js";
import { PipelineRetention, PlannerWarmup } from "./PlannerWarmup.js";
import { SelectionSystem } from "../SelectionSystem.js";
import { MarqueeSelect } from "../MarqueeSelect.js";
import { SnapGuides } from "../SnapGuides.js";
import { CirculationOverlay } from "../CirculationOverlay.js";
import { ClearanceRings } from "./ClearanceRings.js";
import { DoorClearSpaceLayer } from "./DoorClearSpaceLayer.js";
import { FurnitureMotion } from "./FurnitureMotion.js";
import { MarkupLayer } from "../MarkupLayer.js";
import { SceneProvider } from "../SceneProvider.js";
import { PerfMonitor } from "../PerfMonitor.js";
import { useEditorStore } from "../../stores/editor-store.js";
import { useCockpitStore } from "../../stores/cockpit-store.js";
import { useBookmarkStore } from "../../stores/bookmark-store.js";
import { hasPlannerBookmarkCamera, plannerArrivalKey, plannerArrivalPolicy, plannerInteriorOwnsCamera, plannerInteriorSpawn, plannerKeyboardNavigationEnabled } from "../../lib/planner-room-arrival.js";
import { usePlacementStore } from "../../stores/placement-store.js";
import { useSelectionStore } from "../../stores/selection-store.js";
import { useToolStore } from "../../stores/tool-store.js";
import { useCatalogueStore } from "../../stores/catalogue-store.js";
import { plannerFeatureEnabled } from "../../lib/planner-features.js";
import { useMarkupStore } from "../../stores/markup-store.js";
import { useMeasurementStore } from "../../stores/measurement-store.js";
import { useGuidelineStore } from "../../stores/guideline-store.js";
import { getCatalogueItemBySlug } from "../../lib/catalogue.js";
import { computeBoundingBox, resolveRoomGeometry } from "../../data/room-geometries.js";
import { useChunkArrivals } from "../../hooks/use-chunk-arrivals.js";
import { useRoomRuntimeSplat } from "../../hooks/use-room-runtime-splat.js";
import { useTradesHallVenue } from "../../hooks/use-trades-hall-venue.js";
import { shouldRenderPlannerMotionOverlays } from "../../lib/planner-render-policy.js";
import { captureAvailability, inkTargetOpacity, roomResolvePhase } from "../../lib/room-resolve-model.js";
import { PlannerArrival } from "./PlannerArrival.js";
import { CockpitSplatLayer } from "./CockpitSplatLayer.js";
import { StageFloor } from "../stage/StageFloor.js";
import { InkArchitectureLayer } from "./InkArchitectureLayer.js";
import { CockpitSceneOverlays } from "./CockpitSceneOverlays.js";
import { CockpitEvidenceBeam } from "./CockpitEvidenceBeam.js";
import { CockpitCameraFocus } from "./CockpitCameraFocus.js";
import { CockpitPlanningCamera } from "./CockpitPlanningCamera.js";
import { readNativePlannerPixelRatio, serverPlannerPixelRatio, subscribeNativePlannerPixelRatio } from "../../lib/planner-resolution-policy.js";
import { GrandHallModel } from "../grand-hall/GrandHallModel.js";
import { prepareHallInitialGeometry } from "../grand-hall/hall-arrival.js";
import { yieldToFrame } from "../grand-hall/hall-slices.js";
import { HallViewDirector, HALL_VIEW_POSES, HALL_WALK } from "../grand-hall/HallViewDirector.js";
import { HALL_HEIGHT } from "../grand-hall/hall-spec.js";
import { HallLightRig } from "../grand-hall/HallLightRig.js";
import { HallSky } from "../grand-hall/HallSky.js";
import { HallSunLight } from "../grand-hall/HallSunLight.js";
import { hallSettingRequested, hallSkyRequested } from "../../lib/hall-sky-access.js";
import { HallContext } from "../grand-hall/HallContext.js";
import { HallOpeningHour } from "../grand-hall/HallOpeningHour.js";
import { useHallViewStore } from "../../stores/hall-view-store.js";
import { rememberArrivalRoom } from "../shared/arrival-media.js";
import {
  THRESHOLD_SAFETY_CAP_MS,
  isThresholdCovering,
  usePlannerArrivalStore,
} from "../../stores/planner-arrival-store.js";
import { useSurveyedRoomStore } from "../../stores/surveyed-room-store.js";
import { ARRIVAL_FRAMES_REQUIRED, arrivalGateOpen, arrivalGateStage, startVisibleCeiling } from "./planner-arrival-gate.js";
import { useModelledGrandHall } from "../grand-hall/hall-space.js";
import { usePlannerSurveyedRoom } from "../surveyed-room/use-planner-surveyed-room.js";
import { assemblyAskedByLink, assemblyMode } from "../../floor/assembly/flag.js";
import { hasSeenLayout, useAssemblyRecall } from "../../floor/assembly/recall.js";
import { AssemblyReplay } from "../../floor/assembly/AssemblyReplay.js";
import { loadOptional } from "../../route-error-boundary.js";

// The Grand Assembly (goal 03, S6; floor/assembly/flag.ts): loaded only where it
// may play, and fetched as soon as it may. It goes on its stage only once its code
// is in hand, so a download that fails never reaches the 3D view (below). The show
// is code the planner can do without, so it is loaded as optional code: a download
// that fails (venue Wi-Fi that drops the file, a file a release replaced) never has
// the page reload in the middle of someone's work (route-error-boundary.tsx; after
// a real release the next chunk the planner needs still finds the stale build).
type AssemblyCode = typeof import("../../floor/assembly/GrandAssembly.js");
const loadGrandAssembly = (): Promise<AssemblyCode> => loadOptional(() => import("../../floor/assembly/GrandAssembly.js"));

// The planner HUD's parts of this scene (the stage's hold on the camera, the line round what is chosen): one module,
// fetched only where a screen has asked for them, so the planner without the HUD downloads none of it.
type HudScene = typeof import("../planner-hud/hud-scene.js");
const loadHudScene = (): Promise<HudScene> => import("../planner-hud/hud-scene.js");

/**
 * Computes render dimensions from room geometry polygon data.
 * Falls back to Grand Hall dimensions if no space is loaded.
 */
// Which graphics draw the planner decides a desktop's profile (lib/gpu-class.ts).
// Asked as the planner's code arrives, so the answer is usually in while the
// layout and the room are still loading; the canvas waits for it (400 ms at
// most), as a profile changed after the first frame would compile it twice.
void probeGpu();

const COMPACT_PLANNER_MAX_VIEWPORT_WIDTH = 1099;
const CAMERA_INTERACTION_SETTLE_MS = 420;
/** The planner camera's vertical field of view, degrees: what the canvas is made with, and what a room's opening view is fitted to. */
const PLANNER_CAMERA_FOV = 55;

export interface PlannerCanvasGlOptions {
  readonly antialias: boolean;
  readonly powerPreference: "high-performance";
}

export function plannerCanvasGlOptions(): PlannerCanvasGlOptions {
  return {
    antialias: true,
    powerPreference: "high-performance",
  };
}

export function shouldUseSmoothPlannerControls(viewportWidth: number): boolean {
  return viewportWidth > COMPACT_PLANNER_MAX_VIEWPORT_WIDTH;
}

export function shouldRenderPlannerSceneOverlays(viewportWidth: number): boolean {
  return viewportWidth > COMPACT_PLANNER_MAX_VIEWPORT_WIDTH;
}

function readViewportWidth(): number {
  return typeof window === "undefined" ? 1440 : window.innerWidth;
}

function usePlannerViewportWidth(): number {
  const [viewportWidth, setViewportWidth] = useState(readViewportWidth);

  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const onResize = (): void => { setViewportWidth(window.innerWidth); };
    window.addEventListener("resize", onResize);
    return () => { window.removeEventListener("resize", onResize); };
  }, []);

  return viewportWidth;
}

declare global {
  interface Window {
    __walkDebug?: {
      walkMode: boolean;
      roomSlug: string | null;
      hasAsset: boolean;
      hasWalkData: boolean;
    };
    __setWalkMode?: (value: boolean) => void;
    __plannerHands?: {
      placeTable: (x: number, z: number) => string | null;
      select: (id: string) => void;
      activeTool: () => string;
    };
  }
}

function isCameraNavigationPointer(event: PointerEvent<HTMLDivElement>): boolean {
  // With the touch arbiter a finger is the camera's only once it orbits or
  // pinches, which CameraRig marks; a finger placing or lifting is not.
  if (event.pointerType === "touch") return !plannerFeatureEnabled("touchArbiter");
  return event.button === 1 || event.button === 2;
}

function plannerTouchLookEnabled(): boolean {
  return !useMarkupStore.getState().active && useCatalogueStore.getState().selectedItemId === null
    && !useMeasurementStore.getState().active && !useGuidelineStore.getState().active;
}

function PlannerMotionOverlayLayers(): ReactElement | null {
  const cameraInteractionActive = useCockpitStore((state) => state.cameraInteractionActive);
  if (!shouldRenderPlannerMotionOverlays(cameraInteractionActive)) return null;

  return (
    <>
      <CockpitEvidenceBeam />
      <SnapGuides />
      <CirculationOverlay />
      <ClearanceRings />
      <DoorClearSpaceLayer />
      <MarqueeSelect />
      <MarkupLayer />
      <DiagramLabels />
    </>
  );
}

/**
 * The arrival's epoch, marked again from inside the 3D tree. R3F commits the canvas's children in a root of its own,
 * after the page's: a frame drawn between the two commits shows the scene before the change. Marked in the canvas's
 * own layout phase, the epoch falls after the new scene is in (T-866).
 */
function ThresholdEpochMark({ mark, onMark }: { readonly mark: string; readonly onMark: () => void }): null {
  useLayoutEffect(() => { onMark(); }, [mark, onMark]);
  return null;
}

function ThresholdFrameNudge({ active }: { readonly active: boolean }): null {
  const invalidate = useThree((state) => state.invalidate);
  useEffect(() => {
    if (active) invalidate();
  }, [active, invalidate]);
  return null;
}

function PlannerScenePrecompiler({
  signature,
}: {
  readonly signature: string;
}): null {
  const gl = useThree((state) => state.gl);
  const scene = useThree((state) => state.scene);
  const camera = useThree((state) => state.camera);
  const invalidate = useThree((state) => state.invalidate);
  const previous = useRef<{
    signature: string; gl: typeof gl; scene: typeof scene; camera: typeof camera; composed: boolean;
  } | null>(null);
  const generation = useRef(0);

  useEffect(() => { invalidate(); }, [camera, gl, invalidate, scene, signature]);
  // Under a composer the scene draws into its pass's own targets: the
  // composer compiles them, queued ahead of the frames that would draw them
  // (lib/native-precompile.ts, F-01). A frame-loop compile below would come
  // on the very frame that draws, synchronously, too late. The composer is
  // read when the job runs: one replaced while it waited compiles its own.
  useLayoutEffect(() => {
    if (nativeFramePrecompile(gl) === null) return;
    void requestNativePrecompile(gl, (signal) => nativeFramePrecompile(gl)?.(signal) ?? Promise.resolve());
  }, [camera, gl, scene, signature]);
  useEffect(() => () => {
    generation.current++;
    previous.current = null;
  }, []);

  // Mounted after the camera owners: InteriorCamera applies its spawn in
  // useFrame, so compiling from a mount effect warms the wrong view/frustum.
  // This zero-priority subscriber leaves R3F's demand render loop in control.
  useFrame(() => {
    const composed = nativeFrameComposer(gl) !== null;
    const last = previous.current;
    if (last?.signature === signature && last.gl === gl && last.scene === scene && last.camera === camera
      && last.composed === composed) return;
    previous.current = { signature, gl, scene, camera, composed };
    // Shaders compile per render target. A composer draws the scene into its
    // own pass, so a compile for the canvas would build nothing it draws.
    if (composed) return;
    const request = ++generation.current;
    const completed = (): void => { if (generation.current === request) invalidate(); };
    // Compilation is a warmup. NativeCanvas surfaces actual draw failures;
    // a rejected warmup still permits the next ordinary draw to retry.
    void gl.compileAsync(scene, camera).then(completed, completed);
  });

  return null;
}

function useRoomDimensions(): SpaceDimensions {
  const space = useEditorStore((s) => s.space);
  const tradesHallVenue = useTradesHallVenue(space?.venueId ?? null);
  return useMemo(() => {
    if (space === null) return GRAND_HALL_RENDER_DIMENSIONS;
    const geom = resolveRoomGeometry(space, tradesHallVenue);
    if (geom !== null) {
      const bbox = computeBoundingBox(geom.wallPolygon);
      return scaleForRendering({ width: bbox.width, length: bbox.depth, height: geom.ceilingHeight });
    }
    return scaleForRendering({
      width: parseFloat(space.widthM),
      length: parseFloat(space.lengthM),
      height: parseFloat(space.heightM),
    });
  }, [space, tradesHallVenue]);
}

/**
 * Where the room's outline lies on the floor (its box, scaled as its
 * dimensions are): the camera holds every pan within it and its margin, so an
 * outline drawn off the origin stays within reach (T-724). The walls are the
 * ones the scene draws, by the same venue read (resolveRoomGeometry). Null
 * where the room is drawn about its origin from its width and length.
 */
function useRoomFootprint(): FloorFootprint | null {
  const space = useEditorStore((s) => s.space);
  const tradesHallVenue = useTradesHallVenue(space?.venueId ?? null);
  return useMemo(() => {
    if (space === null) return null;
    const geom = resolveRoomGeometry(space, tradesHallVenue);
    if (geom === null) return null;
    const box = computeBoundingBox(geom.wallPolygon);
    return { minX: toRenderSpace(box.minX), maxX: toRenderSpace(box.maxX), minZ: toRenderSpace(box.minZ), maxZ: toRenderSpace(box.maxZ) };
  }, [space, tradesHallVenue]);
}

/** How long after the last wheel tick the camera counts as still driving —
 *  long enough to cover the rig's inertial zoom coast. */
const WHEEL_INTERACTION_SETTLE_MS = 450;

/**
 * The live editable planner scene — the single R3F canvas plus every editing
 * system (room geometry, furniture, selection, markup, circulation, camera).
 * Extracted from App so the planner cockpit can host it in its stage cell.
 */
export function PlannerScene({ inCanvas }: {
  /**
   * Mounted inside the canvas beside the editing systems: the new chrome's
   * screen anchors (its caption follows its piece), handed in by its
   * RoomStage so today's planner never loads them (T-671 slice 11′).
   */
  readonly inCanvas?: ReactNode;
}): ReactElement {
  const space = useEditorStore((s) => s.space);
  const timelinePreviewActive = useLayoutTimelinePreviewStore((state) => state.mode !== "inactive");
  const previewRuntime = useLayoutTimelinePreviewStore((state) => state.activeVenueRuntime);
  const frozenRoomRef = useRef<FrozenLayoutRoomModel | null>(null);
  const frozenRoom = useMemo(() => {
    frozenRoomRef.current = retainFrozenLayoutRoomModel(frozenRoomRef.current, timelinePreviewActive ? previewRuntime : null);
    return frozenRoomRef.current;
  }, [previewRuntime, timelinePreviewActive]);
  const dimensions = useRoomDimensions();
  const footprint = useRoomFootprint();
  const configId = useEditorStore((s) => s.configId);
  const arrivalKey = plannerArrivalKey(configId, space?.id ?? null);
  // The Grand Assembly plays a saved layout the first time it opens on a device
  // (flag.ts: `?assembly=accio` every time, `?assembly=off` never).
  const assemblyPlayMode = useMemo(() => (typeof window === "undefined" ? "off" : assemblyMode(window.location.search)), []);
  const assemblyAsked = assemblyPlayMode !== "off";
  // The show's own file, asked for below once it may play here. A file that could not be had leaves the planner as
  // one that never asked for the show: the layout's arrival and Present are those of a room without it.
  const [assemblyCode, setAssemblyCode] = useState<AssemblyCode | "failed" | null>(null);
  const assemblyShowAsked = assemblyAsked && assemblyCode !== "failed";
  // This open's own link asks for the show: it plays even where the device asks for reduced motion (recall.ts).
  const assemblyLinkAsks = useMemo(() => typeof window !== "undefined" && assemblyAskedByLink(window.location.search), []);
  const layoutLoading = useEditorStore((s) => s.isLoading);
  const layoutFurnished = useEditorStore((s) => s.objects.length > 0);
  const viewportWidth = usePlannerViewportWidth();
  const nativeDpr = useSyncExternalStore(subscribeNativePlannerPixelRatio, readNativePlannerPixelRatio, serverPlannerPixelRatio);
  // One render profile per page (phone, tablet, desktop or office); phones and
  // tablets draw within a pixel budget instead of their full native density.
  // Chosen once the graphics probe has answered, before the canvas exists.
  const gpuKnown = useSyncExternalStore(subscribeGpuProbe, gpuProbeSettled, () => true);
  const renderProfile = useMemo(() => selectRenderProfile(readRenderDeviceContext(import.meta.env.DEV)), [gpuKnown]);
  const profileDpr = profilePixelRatio(renderProfile, nativeDpr, viewportWidth, typeof window === "undefined" ? 900 : window.innerHeight);
  // A device that cannot hold its frame rate gives up quality, a rung at a
  // time, cheapest to lose first (lib/render-governor.ts); `?governor=off`
  // measures without it in development, and with a device-day cut anywhere.
  const governorGiven = useRenderGovernorStore((s) => s.given);
  const governed = useMemo(() => governedRender(renderProfile, profileDpr, governorGiven), [renderProfile, profileDpr, governorGiven]);
  const governorEnabled = renderProfile.name !== "off"
    && !(import.meta.env.DEV && typeof window !== "undefined" && new URLSearchParams(window.location.search).get("governor") === "off")
    && !deviceDayGovernorOff();
  const canvasDpr = governed.pixelRatio;
  const canvasGl = useMemo(plannerCanvasGlOptions, []);
  const smoothCameraControls = shouldUseSmoothPlannerControls(viewportWidth);
  const renderSceneOverlays = shouldRenderPlannerSceneOverlays(viewportWidth);
  // Memoized like useRoomDimensions above: the generic floorPlanOutline path
  // allocates a fresh wallPolygon per call, and this component re-renders on
  // every chunk arrival — an unmemoized call would thrash the ink layer's
  // geometry memo during the develop window (reviewer MEDIUM finding).
  const tradesHallVenue = useTradesHallVenue(space?.venueId ?? null);
  const roomGeometry = useMemo(
    () => (space !== null ? resolveRoomGeometry(space, tradesHallVenue) : null),
    [space, tradesHallVenue],
  );
  // The recorded Grand Hall (isRecordedGrandHall, the walls' own test) is drawn
  // as the real room: generated architecture with its own light, moods and
  // cutaway, instead of the generic procedural shell. Its capture, where one
  // may be shown, appears only when asked for. Any other row named "Grand
  // Hall" is the procedural shell on its own row, with none of these.
  const realHall = useModelledGrandHall();
  const hallMood = useHallViewStore((state) => state.mood);
  // A planner screen that shows the hall as a stage says so (hall-stage.ts).
  const hallStageAsked = useHallViewStore((state) => state.stage !== null);
  // The opening framing is the hall's Room view on landscape screens; on
  // portrait ones it is no named view.
  const markHallOpeningPose = useCallback((framed: boolean) => {
    useHallViewStore.getState().setActivePreset(framed ? "room" : null);
  }, []);

  // Captured interior keeps the procedural shell out of the source image.
  // Explicit Mesh/Hybrid choices and unavailable captures retain the shell.
  const layerMode = useCockpitStore((s) => s.layerMode);
  // The drawn hall has no combined view: its capture shows on its own or not
  // at all (HallViewControls), so a combined choice carried in from another
  // room shows the drawn hall here.
  const sceneLayerMode = realHall && layerMode === "hybrid" ? "mesh" : layerMode;
  const { splatUrls, environmentUrls, transform, hasAsset, status: splatStatus, roomSlug, source: captureSource } = useRoomRuntimeSplat();

  // Walk mode — stand in the captured room at eye level. Available only when
  // the mounted capture carries walk data (where the scanner stood and how far
  // it went); a capture without it has no honest spawn point, so the toggle
  // stays off rather than guessing one.
  const walkMode = useCockpitStore((s) => s.walkMode);
  const walkBundle = useMemo(
    () => (roomSlug !== null ? roomSplatBundle(roomSlug) : null),
    [roomSlug],
  );
  // The drawn Grand Hall is walkable on its own, from its own arrival point.
  const hallWalkData = useMemo(() => realHall ? {
    spawn: { position: [...HALL_WALK.spawn.position] as [number, number, number], yaw: HALL_WALK.spawn.yaw, pitch: HALL_WALK.spawn.pitch },
    bounds: { min: [...HALL_WALK.bounds.min] as [number, number, number], max: [...HALL_WALK.bounds.max] as [number, number, number] },
    roomHeightM: HALL_HEIGHT,
  } : null, [realHall]);
  const walkData = useMemo(() => {
    // Retain the captured walk bounds. The Grand Hall has an authored arrival
    // within those bounds; other rooms keep the scanner-derived starting point.
    const pose = walkBundle === null ? null : walkPoseForBundle(walkBundle);
    if (!hasAsset || pose === null) return hallWalkData;
    const { bounds: walkBounds } = pose;
    return {
      spawn: plannerInteriorSpawn(roomSlug, pose),
      bounds: {
        min: [...walkBounds.min] as [number, number, number],
        max: [...walkBounds.max] as [number, number, number],
      },
      roomHeightM: walkBundle?.extentM[1],
    };
  }, [hasAsset, walkBundle, roomSlug, hallWalkData]);

  useEffect(() => {
    const initial = useCockpitStore.getState();
    if (initial.walkMode || initial.layerMode !== "hybrid" || initial.activeMode !== "design"
      || initial.focusRequest !== null || initial.cameraInteractionActive || hasPlannerBookmarkCamera()) {
      plannerArrivalPolicy.choose(arrivalKey);
    }
    const unsubscribeCockpit = useCockpitStore.subscribe((state, previous) => {
      if (state.walkMode !== previous.walkMode || state.layerMode !== previous.layerMode
        || state.activeMode !== previous.activeMode
        || state.focusRequest !== previous.focusRequest
        || (state.cameraInteractionActive && !previous.cameraInteractionActive)) {
        plannerArrivalPolicy.choose(arrivalKey);
      }
    });
    const unsubscribeBookmarks = useBookmarkStore.subscribe(() => {
      if (useLayoutTimelinePreviewStore.getState().mode !== "inactive") return;
      if (!hasPlannerBookmarkCamera()) return;
      plannerArrivalPolicy.choose(arrivalKey);
      // Ordinary bookmarks and tours must exit the interior owner too, not
      // only saved human POVs. The synchronous guard also covers this frame.
      if (useCockpitStore.getState().walkMode) useCockpitStore.getState().setWalkMode(false);
    });
    return () => { unsubscribeCockpit(); unsubscribeBookmarks(); };
  }, [arrivalKey]);

  useEffect(() => {
    if (timelinePreviewActive || layoutLoading) return;
    // Where the Grand Assembly plays this opening (a furnished layout this device has not seen), the arrival is
    // the Assembly in the drawn hall, not a walk in the capture: decided now, so nothing walks after the show.
    if (assemblyShowAsked && layoutFurnished && configId !== null && (assemblyPlayMode === "always" || !hasSeenLayout(configId))) {
      plannerArrivalPolicy.choose(arrivalKey);
      return;
    }
    // The walk into the capture is the recorded hall's arrival: its capture mounts for no other row (plannerCaptureRoom).
    if (!plannerArrivalPolicy.claim(arrivalKey, realHall && hasAsset && walkData !== null)) return;
    useCockpitStore.setState({ layerMode: "splat", walkMode: true });
  }, [arrivalKey, assemblyShowAsked, assemblyPlayMode, configId, hasAsset, layoutFurnished, layoutLoading, realHall, timelinePreviewActive, walkData]);
  // If the room changes to one with no walk data, the mode cannot stand.
  useEffect(() => {
    if (walkMode && walkData === null) useCockpitStore.getState().setWalkMode(false);
  }, [walkMode, walkData]);

  // DEV bridge for the walk mount conditions — the e2e reads this to say WHICH
  // gate refused, instead of inferring it from a silent camera. __setWalkMode
  // lets a probe flip the mode without a click, isolating input handling from
  // the mount path.
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    window.__walkDebug = {
      walkMode,
      roomSlug,
      hasAsset,
      hasWalkData: walkData !== null,
    };
    window.__setWalkMode = (value: boolean) => { useCockpitStore.getState().setWalkMode(value); };
    // __plannerHands: deterministic furniture setup for the tool-pill e2e —
    // placing through the catalogue UI would couple the pill's evidence to
    // drawer choreography. placeTable corrects position after placeItem so a
    // probe can stage exact planning gaps regardless of grid snap.
    window.__plannerHands = {
      placeTable: (x: number, z: number): string | null => {
        const table = getCatalogueItemBySlug("round-table-6ft");
        if (table === undefined) return null;
        const placement = usePlacementStore.getState();
        placement.placeItem(table.id, x, z);
        const items = usePlacementStore.getState().placedItems;
        const placed = items[items.length - 1];
        if (placed === undefined) return null;
        // Exact staging: placeItem/moveItem both grid-snap AND magnetise to
        // nearby furniture (alignment snap pulled a 0.60 m test gap shut).
        // A probe needs the coordinates it asked for, verbatim.
        usePlacementStore.setState({
          placedItems: usePlacementStore.getState().placedItems.map((item) =>
            item.id === placed.id ? { ...item, x, z } : item),
        });
        return placed.id;
      },
      select: (id: string) => { useSelectionStore.getState().select(id); },
      activeTool: () => useToolStore.getState().activeTool,
    };
  }, [walkMode, roomSlug, hasAsset, walkData]);

  // DEV bisect flag: ?walkNoCam=1 keeps walk mode's state transitions (the
  // CameraRig yield included) but skips mounting InteriorCamera, so a hang can
  // be attributed to one side or the other.
  const walkCameraDisabled = import.meta.env.DEV
    && new URLSearchParams(window.location.search).has("walkNoCam");

  // CARD A2 — "the room resolves": count chunk arrivals, derive the resolve
  // phase, and publish it for the quiet caption + the stage's honesty
  // attribute. Still-mounted URLs retain their draws; a recreated renderer
  // must draw them again before progress can settle.
  const [rendererGeneration, setRendererGeneration] = useState(0);
  // The Living Threshold's frames (planner-arrival-gate.ts): GPU-acknowledged frames counted only from the epoch,
  // the last change to anything that decides the room as drawn. A frame whose work began before it shows what
  // stood there before, so it is not counted and another is asked for; readiness is judged when a frame is drawn,
  // not when its work completes. A new renderer starts the count again.
  const [liveFrames, setLiveFrames] = useState(0);
  const liveFramesRef = useRef(0);
  const epochStartedAt = useRef(0);
  const liveRendererRef = useRef<object | null>(null);
  const [liveRenderer, setLiveRenderer] = useState<object | null>(null);
  const invalidateRef = useRef<(() => void) | null>(null);
  const bumpArrivalEpoch = useCallback((): void => {
    if (!isThresholdCovering(usePlannerArrivalStore.getState().phase)) return;
    epochStartedAt.current = performance.now();
    liveFramesRef.current = 0;
    setLiveFrames(0);
    invalidateRef.current?.();
  }, []);
  // A 3D view on its couldn't-start or stopped card: no arrival may open over
  // it as if the room were still opening, whichever layout it opens for.
  const [canvasUnavailable, setCanvasUnavailable] = useState(false);
  const markCanvasUnavailable = useCallback(() => {
    setCanvasUnavailable(true);
    usePlannerArrivalStore.getState().dismissImmediately();
  }, []);
  const handleCanvasCreated = useCallback((state: RootState) => {
    setRendererGeneration((generation) => generation + 1);
    invalidateRef.current = state.invalidate;
    bumpArrivalEpoch();
    setCanvasUnavailable(false);
  }, [bumpArrivalEpoch]);
  const handleLiveFrame = useCallback((frame: NativeLiveFrame): boolean => {
    if (frame.renderer !== liveRendererRef.current) {
      // Another renderer (a lost context's replacement never calls onCreated): its count starts again.
      liveRendererRef.current = frame.renderer;
      setLiveRenderer(frame.renderer);
      liveFramesRef.current = 0;
    }
    // A frame whose work began at or before the last change shows what stood there before.
    if (frame.createdAt <= epochStartedAt.current) return true;
    const next = Math.min(ARRIVAL_FRAMES_REQUIRED, liveFramesRef.current + 1);
    liveFramesRef.current = next;
    setLiveFrames(next);
    return next < ARRIVAL_FRAMES_REQUIRED;
  }, []);
  const arrivals = useChunkArrivals(splatUrls.join("|"), rendererGeneration);
  const totalChunks = splatUrls.length;
  const loadedChunks = Math.min(arrivals.loadedCount, totalChunks);
  const failedChunks = Math.min(arrivals.failedCount, totalChunks - loadedChunks);
  const availability = captureAvailability({
    urls: splatUrls, environmentUrls, loadedUrls: arrivals.loadedUrls, failedUrls: arrivals.failedUrls,
  });
  const captureFailed = totalChunks > 0 && availability === "unavailable";
  const [enteredRooms, setEnteredRooms] = useState<ReadonlySet<string>>(() => new Set());
  const enterRoom = useCallback(() => {
    if (arrivalKey === null) return;
    setEnteredRooms((previous) => previous.has(arrivalKey)
      ? previous : new Set([...previous, arrivalKey]));
  }, [arrivalKey]);
  // Initial arrival only. A byte-decoded chunk is not yet a visible room.
  // Once entered (or bypassed), later refinements never cover the workspace. The recorded hall's alone, as its capture is.
  const showArrival = arrivalKey !== null && realHall && !timelinePreviewActive
    && sceneLayerMode !== "mesh"
    && !enteredRooms.has(arrivalKey) && !captureFailed && !canvasUnavailable
    && (splatStatus === "loading" || hasAsset);
  const meshVisible = !timelinePreviewActive && (!hasAsset || captureFailed || sceneLayerMode !== "splat");
  const splatActive = !timelinePreviewActive && hasAsset && !captureFailed && sceneLayerMode !== "mesh";
  // A capture carries its own camera response; the drawn hall and furniture
  // take the planner's pipeline. A capture is on screen only once a chunk has
  // drawn: switching the pipeline off for one still loading (or held, then
  // failing) drew the first frames plainly and compiled every shader twice.
  const captureDrawn = splatActive && loadedChunks > 0;
  // The drawn hall stands in a dark room; everything else on parchment.
  const hallDrawn = realHall && meshVisible;
  // Another Trades Hall room drawn as surveyed, where this device asks for it. Only the seam is imported here
  // (surveyed-room/use-planner-surveyed-room.ts): the code that loads and draws a room is fetched where a survey
  // is asked for, and hands back the room's model and its opening view (the planner's own from far enough back
  // to hold the room as surveyed). Both are null while it arrives or if it cannot, and the plain shell stays.
  // Its photographs stand as the hall's do, and its pose is held while the survey is the room's, whichever
  // layer shows, as the hall's is: one that came and went with the layer would open the camera afresh each time.
  const surveyedRoom = usePlannerSurveyedRoom(space, !realHall, dimensions, PLANNER_CAMERA_FOV);
  const photographed = hallDrawn || (surveyedRoom.model !== null && meshVisible);
  const isTradesHall = useTradesHallVenue(space?.venueId ?? null);
  useLayoutEffect(() => usePlannerArrivalStore.getState().registerSceneMount(), []);
  const thresholdPhase = usePlannerArrivalStore((s) => s.phase);
  const thresholdSessionId = usePlannerArrivalStore((s) => s.sessionId);
  const thresholdCovering = isThresholdCovering(thresholdPhase);
  // The room is known, or its read has failed. Before either the scene is the plain fallback, and no frame of it
  // may lift the curtain: on /plan/:code the room is read after the layout, so its first frames come first (AL1).
  const spaceLoadFailed = useEditorStore((s) => s.spaceLoadFailed);
  const roomKnown = space !== null || spaceLoadFailed;
  const hallSurfaces = useHallViewStore((s) => s.surfaces);
  const hallReflection = useHallViewStore((s) => s.reflection);
  const hallSurfacesSettled = hallSurfaces !== null
    && (hallSurfaces.total <= 0 || hallSurfaces.loaded + hallSurfaces.failed >= hallSurfaces.total);
  const reflectionOwed = hallDrawn && hallReflection === "owed";
  // A surveyed room asked for and its model still loading (its code included, not its photographs): the curtain
  // waits for the model, under the same ceiling (AH8).
  const surveyPending = useSurveyedRoomStore((s) => s.status?.phase === "loading");
  const [reflectionGraceElapsed, setReflectionGraceElapsed] = useState(false);
  useEffect(() => {
    // A capture can wait on a blend or a moving sky: once the surfaces are in it has a grace, then the arrival goes on.
    if (!thresholdCovering || !hallSurfacesSettled || !reflectionOwed) {
      setReflectionGraceElapsed(false);
      return undefined;
    }
    const timer = window.setTimeout(() => { setReflectionGraceElapsed(true); }, 1_800);
    return () => { window.clearTimeout(timer); };
  }, [hallSurfacesSettled, reflectionOwed, thresholdCovering]);
  // Frames drawn before a precompile do not show what it compiles: while one runs, the count starts again after it.
  const [precompilePending, setPrecompilePending] = useState(false);
  useEffect(() => {
    if (liveRenderer === null || !thresholdCovering) return undefined;
    const sync = (): void => {
      const pending = nativePrecompilePending(liveRenderer);
      setPrecompilePending(pending);
      if (pending) bumpArrivalEpoch();
    };
    sync();
    return subscribeNativePrecompile(liveRenderer, sync);
  }, [bumpArrivalEpoch, liveRenderer, thresholdCovering]);

  // Pre-build static Grand Hall geometry in 6ms frame-yielding slices as soon
  // as the planner mounts (overlapping WebGPU adapter negotiation) so mounting
  // GrandHallModel never stalls the arrival video or bespoke SVG animation.
  useEffect(() => {
    if (!realHall || !thresholdCovering) return;
    void prepareHallInitialGeometry({ budgetMs: 6, yieldNow: yieldToFrame }).catch(() => undefined);
  }, [realHall, thresholdCovering]);

  // Keep the Living Threshold's words honest: the stage it is at, and the room only once the room is known (AL1),
  // without wiping already-resolved room identity while space data settles. Once the known room has drawn, the
  // stage stays on its surfaces and light while they settle (the release lead's R2).
  const [drewRoom, setDrewRoom] = useState(false);
  useEffect(() => { setDrewRoom(false); }, [thresholdSessionId]);
  // The count as it stands, not this render's: the epoch the room's arrival bumps has already reset it to nought.
  useEffect(() => { if (roomKnown && liveFramesRef.current > 0) setDrewRoom(true); }, [liveFrames, roomKnown]);
  useEffect(() => {
    if (!thresholdCovering) return;
    usePlannerArrivalStore.getState().updateArrival({
      // From the count as it stands too: in the commit where the room arrives, this render's count is the one from
      // before the epoch it bumps, and would read "surfaces" for a moment before the next render put "gpu" back.
      // The work line is a live region, so that flip would be read out again on a new node.
      stage: drewRoom ? "surfaces" : arrivalGateStage({ gpuKnown, roomKnown, framesSinceEpoch: liveFramesRef.current }),
      headingOverride: null,
      workingOverride: null,
      ...(space !== null ? { roomSlug: space.slug, roomName: space.name } : {}),
      ...(isTradesHall !== null ? { isTradesHall } : {}),
    });
  }, [drewRoom, gpuKnown, isTradesHall, liveFrames, roomKnown, space, thresholdCovering]);

  // Remember this layout's real room locally so reloads and revisits open straight
  // onto the exact room at millisecond 0 without ever flashing an unknown screen.
  useEffect(() => {
    if (configId === null || space === null || isTradesHall === null) return;
    rememberArrivalRoom(configId, {
      roomSlug: space.slug,
      roomName: space.name,
      venueName: null,
      isTradesHall,
    });
  }, [configId, isTradesHall, space]);

  // Dismiss the Living Threshold synchronously before paint whenever another
  // arrival owner (splat welcome dialog), frozen timeline preview, or canvas
  // fallback card owns the viewport. When handing off to PlannerArrival, let
  // any held sibling dialog (such as EventKindPicker) portal first so the
  // welcome still opens on top of it in both DOM order and the top layer.
  const [deferArrivalForHandoff, setDeferArrivalForHandoff] = useState(false);
  useLayoutEffect(() => {
    if (!thresholdCovering) return;
    if (timelinePreviewActive || canvasUnavailable || showArrival) {
      if (showArrival) setDeferArrivalForHandoff(true);
      usePlannerArrivalStore.getState().dismissImmediately();
    }
  }, [canvasUnavailable, showArrival, thresholdCovering, timelinePreviewActive]);
  useEffect(() => {
    if (!deferArrivalForHandoff || thresholdCovering) return;
    setDeferArrivalForHandoff(false);
  }, [deferArrivalForHandoff, thresholdCovering]);

  // Lift the Living Threshold only once every input it waits on holds (planner-arrival-gate.ts), then let the
  // lifted frame reach the screen: two animation frames, unless a precompile began in between (that also moves
  // the epoch, which closes the gate again).
  const gateOpen = arrivalGateOpen({
    covering: thresholdCovering,
    heldElsewhere: timelinePreviewActive || canvasUnavailable || showArrival,
    gpuKnown,
    roomKnown,
    framesSinceEpoch: liveFrames,
    precompilePending,
    hallDrawn,
    hallSurfacesSettled,
    reflectionSettled: !reflectionOwed || reflectionGraceElapsed,
    surveyPending,
  });
  useEffect(() => {
    if (!gateOpen) return undefined;
    let frame1 = 0;
    let frame2 = 0;
    frame1 = window.requestAnimationFrame(() => {
      frame2 = window.requestAnimationFrame(() => {
        const renderer = liveRendererRef.current;
        if (renderer !== null && nativePrecompilePending(renderer)) return;
        usePlannerArrivalStore.getState().markRevealing(thresholdSessionId, "gate");
      });
    });
    return () => {
      window.cancelAnimationFrame(frame1);
      window.cancelAnimationFrame(frame2);
    };
  }, [gateOpen, thresholdSessionId]);

  // Hard ceiling so a stalled GPU driver or network hiccup can never hold the curtain, counted in visible time
  // only: a hidden tab draws nothing, and lifting there would uncover a room never drawn (AH2).
  useEffect(() => {
    if (!thresholdCovering || typeof document === "undefined") return undefined;
    return startVisibleCeiling(THRESHOLD_SAFETY_CAP_MS, () => {
      usePlannerArrivalStore.getState().markRevealing(thresholdSessionId, "ceiling");
    }, document);
  }, [thresholdCovering, thresholdSessionId]);
  // The real sun, moon and sky over the drawn hall, where this device asks for them.
  const hallSkyAsked = useMemo(() => typeof window !== "undefined" && hallSkyRequested(window.location.search), []);
  const skyLit = hallSkyAsked && hallDrawn && !timelinePreviewActive;
  // The Grand Assembly: a saved layout that opens assembles itself in the drawn
  // hall. While it plays it holds the camera through CameraRig's `suspended`.
  // (The drawn hall is never shown under the timeline's frozen preview.)
  const assemblyStage = assemblyAsked && hallDrawn && !walkMode;
  const [assemblyCamera, setAssemblyCamera] = useState(false);
  // The stage holds the live camera of the drawn hall (never drawn under the frozen preview), and not an assembling one.
  const hallStage = hallStageAsked && hallDrawn && !assemblyCamera;
  // The HUD's parts of the scene arrive as soon as a screen asks for either of them. Should the fetch fail, the room
  // is left an ordinary orbit with the planner's other marks, and nothing else of it is disturbed.
  const hudSceneAsked = hallStageAsked || plannerFeatureEnabled("chosenMark");
  const [hudScene, setHudScene] = useState<HudScene | null>(null);
  useEffect(() => {
    if (!hudSceneAsked) return undefined;
    let current = true;
    void loadHudScene().then((parts) => { if (current) setHudScene(parts); }, () => undefined);
    return () => { current = false; };
  }, [hudSceneAsked]);
  // A room known not to be the drawn Grand Hall lets a held layout go at once.
  const assemblyElsewhere = space !== null && !realHall;
  // The Assembly's code is fetched as soon as it may play here (the Grand Hall,
  // or a room not yet known), so it is there by the time the hall is drawn. It is
  // put on its stage only once it is in hand: inside the 3D view a download that
  // failed would stop the whole view, and trying the view again would fail again.
  const assemblyMayPlay = assemblyAsked && !assemblyElsewhere;
  useEffect(() => {
    if (!assemblyMayPlay) return undefined;
    let current = true;
    void loadGrandAssembly().then(
      (code) => { if (current) setAssemblyCode(code); },
      () => { if (current) setAssemblyCode("failed"); },
    );
    return () => { current = false; };
  }, [assemblyMayPlay]);
  // While the room is still unknown a held layout waits for it. Once the hall is drawn, the hold waits for the
  // Assembly to be on its stage (recall.ts): its code arriving, and the 3D view building the hall, which can hold a
  // slow device's page for seconds (T-742). A 3D view that could not start is no stage. Where the code could not be
  // had nothing asks for the show: a held layout is let go at once, and the room stands as placed.
  const assemblyComing = assemblyMayPlay && !walkMode && space === null;
  useAssemblyRecall(assemblyShowAsked, assemblyStage && !canvasUnavailable, assemblyElsewhere, assemblyComing, assemblyPlayMode === "always", assemblyLinkAsks);
  const hallSetting = useMemo(() => (typeof window === "undefined" ? "none" : hallSettingRequested(window.location.search)), []);
  // A capture that fails behind the drawn hall changes nothing on screen: the
  // camera and a walk of the drawn hall carry on.
  const captureInUse = !(realHall && sceneLayerMode === "mesh");
  // Walking the drawn hall starts in the drawn hall, not at the capture's spot.
  const interiorWalk = realHall && !splatActive ? hallWalkData : walkData;
  const furnitureLighting = resolveFurnitureLightingExperiment({
    search: typeof window === "undefined" ? "" : window.location.search,
    development: import.meta.env.DEV,
    roomSlug,
    layerMode: sceneLayerMode,
    splatActive,
    timelinePreviewActive,
  });
  const furnitureReflections = resolveFurnitureReflectionExperiment({
    search: typeof window === "undefined" ? "" : window.location.search,
    development: import.meta.env.DEV,
    roomSlug, captureSource, layerMode: sceneLayerMode, splatActive, timelinePreviewActive,
  });
  const resolvePhase = roomResolvePhase({ splatStatus, hasAsset: hasAsset && !captureFailed, totalChunks, loadedChunks, failedChunks, captureAvailability: availability });
  // CameraRig owns the failure handoff so it records Interior before yielding it.
  useEffect(() => {
    useCockpitStore.getState().setRoomResolve({ phase: resolvePhase, loadedChunks, totalChunks });
  }, [loadedChunks, resolvePhase, totalChunks]);
  // Aggregate progress controls global ink opacity; it cannot identify the
  // physical regions missing from failed chunks. The caption reports failure.
  const inkOpacity = inkTargetOpacity({ splatActive, loadedChunks, totalChunks });
  useEffect(() => {
    const source = {
      configId, spaceId: space?.id ?? null, layerMode: sceneLayerMode,
      captureSource: hasAsset && splatActive ? captureSource : "none" as const,
      loadedChunks: timelinePreviewActive ? 0 : loadedChunks,
      totalChunks: timelinePreviewActive ? 0 : totalChunks,
      proceduralGeometryVisible: timelinePreviewActive ? frozenRoom !== null : meshVisible || (roomGeometry !== null && inkOpacity > 0),
    };
    useCockpitStore.getState().setSceneSource(source);
    // A previous canvas must not withdraw a newer canvas's evidence.
    return () => { useCockpitStore.getState().clearSceneSource(source); };
  }, [captureSource, configId, frozenRoom, hasAsset, inkOpacity, sceneLayerMode, loadedChunks, meshVisible, roomGeometry, space?.id, splatActive, timelinePreviewActive, totalChunks]);
  const cameraInteractionClearTimer = useRef<number | null>(null);
  const sceneWarmupSignature = timelinePreviewActive
    ? `frozen:${frozenRoom?.envelopeKey ?? "unavailable"}`
    : `${space?.id ?? (spaceLoadFailed ? "fallback-after-failed-read" : "fallback-grand-hall")}:${surveyedRoom.model !== null ? "surveyed" : realHall ? "grand-hall" : "generic"}:${sceneLayerMode}:${String(hasAsset)}:shell:${String(meshVisible)}`;
  // The arrival's epoch: a change to anything that decides the room as drawn (the layout and its room, the room
  // becoming known, the hall drawn, its surfaces, an owed reflection, a survey, the scene's precompile set) starts
  // the count of acknowledged frames again, and asks for a frame (AL2).
  useLayoutEffect(() => {
    bumpArrivalEpoch();
  }, [arrivalKey, bumpArrivalEpoch, hallDrawn, hallSurfacesSettled, reflectionOwed, roomKnown, sceneWarmupSignature, surveyPending, thresholdCovering]);
  // The same inputs, for the mark the canvas's own tree makes once it has committed them (ThresholdEpochMark).
  const arrivalEpochMark = [arrivalKey, hallDrawn, hallSurfacesSettled, reflectionOwed, roomKnown, sceneWarmupSignature, surveyPending, thresholdCovering].join("|");

  const clearCameraInteractionTimer = useCallback((): void => {
    if (cameraInteractionClearTimer.current === null) return;
    window.clearTimeout(cameraInteractionClearTimer.current);
    cameraInteractionClearTimer.current = null;
  }, []);

  const markCameraInteractionActive = useCallback((event: PointerEvent<HTMLDivElement>): void => {
    if (!isCameraNavigationPointer(event)) return;
    clearCameraInteractionTimer();
    useCockpitStore.getState().setCameraInteractionActive(true);
  }, [clearCameraInteractionTimer]);

  // Pointer capture below never sees wheel zoom — the sort-heaviest
  // interaction of all — so the wheel marks interaction itself, with a settle
  // window sized to the rig's inertial coast.
  const markWheelInteraction = useCallback((): void => {
    clearCameraInteractionTimer();
    useCockpitStore.getState().setCameraInteractionActive(true);
    cameraInteractionClearTimer.current = window.setTimeout(() => {
      cameraInteractionClearTimer.current = null;
      useCockpitStore.getState().setCameraInteractionActive(false);
    }, WHEEL_INTERACTION_SETTLE_MS);
  }, [clearCameraInteractionTimer]);

  const markCameraInteractionSettling = useCallback((): void => {
    clearCameraInteractionTimer();
    cameraInteractionClearTimer.current = window.setTimeout(() => {
      cameraInteractionClearTimer.current = null;
      useCockpitStore.getState().setCameraInteractionActive(false);
    }, CAMERA_INTERACTION_SETTLE_MS);
  }, [clearCameraInteractionTimer]);

  useEffect(() => () => {
    clearCameraInteractionTimer();
    useCockpitStore.getState().setCameraInteractionActive(false);
  }, [clearCameraInteractionTimer]);

  // Until the graphics probe answers (lib/gpu-class.ts): the host and the arrival, no canvas yet.
  if (!gpuKnown) {
    return (
      <PlannerCanvasBoundary>
        <div className="planner-scene-canvas-host" />
        {showArrival && !thresholdCovering && !deferArrivalForHandoff && <PlannerArrival onEnter={enterRoom} />}
      </PlannerCanvasBoundary>
    );
  }

  return (
    <PlannerCanvasBoundary>
      <div
        className="planner-scene-canvas-host"
        onPointerDownCapture={markCameraInteractionActive}
        onWheelCapture={markWheelInteraction}
        onPointerUpCapture={markCameraInteractionSettling}
        onPointerCancelCapture={markCameraInteractionSettling}
        onPointerLeave={markCameraInteractionSettling}
      >
        {hallSkyAsked && <HallOpeningHour />}
        <Canvas
          onCreated={handleCanvasCreated}
          onUnavailable={markCanvasUnavailable}
          onLiveFrame={thresholdCovering ? handleLiveFrame : undefined}
          suppressInitOverlay={thresholdCovering}
          shadows={furnitureLighting === "panorama-shadow" || skyLit ? "percentage" : false}
          frameloop="demand"
          dpr={canvasDpr}
          gl={canvasGl}
          camera={{ fov: PLANNER_CAMERA_FOV, near: 0.1, far: 200 }}
          style={{ width: "100%", height: "100%" }}
        >
          <color attach="background" args={[photographed ? "#120e0b" : "#eee9de"]} />
          {!timelinePreviewActive && !photographed && <fog attach="fog" args={["#efe9dc", 54, 138]} />}
          <SceneProvider />
          <CaptureToneMapping captureShown={captureDrawn} photographedRoom={photographed} />
          <PlannerRenderPipeline enabled={!captureDrawn} profile={governed.profile} sceneNormals={renderProfile.ambientOcclusion !== null} />
          <RenderGovernor profile={renderProfile} baseRatio={profileDpr} enabled={governorEnabled} />
          <PipelineRetention />
          {furnitureReflections && <FurnitureReflectionExperiment />}
          {!timelinePreviewActive && <SectionPlane />}
          {!timelinePreviewActive && <InvalidateOnToggle />}
          {/* Furniture needs scene lighting even when the captured layer hides
              the procedural shell or camera motion selects its lean version.
              The Grand Hall's rig stays mounted whichever way the hall shows. */}
          {furnitureLighting !== "baseline" ? (
            <FurnitureLightingExperiment shadows={furnitureLighting === "panorama-shadow"} />
          ) : realHall ? (
            <>
              <HallLightRig mood={hallMood} standInEnvironment={!hallDrawn} />
              {skyLit && <HallSky />}
              {skyLit && <HallSunLight />}
              {skyLit && hallSetting === "city" && <HallContext />}
            </>
          ) : (
            <RoomLighting variant={!timelinePreviewActive && roomGeometry === null ? "grand-hall" : "polygon"} />
          )}
          {meshVisible && (realHall ? (
            <GrandHallModel mood={hallMood} view={walkMode ? "walk" : "auto"} sunlit={skyLit} multisampled={governed.profile.sceneSamples > 0} stage={hallStage} />
          ) : surveyedRoom.model !== null ? (
            surveyedRoom.model
          ) : roomGeometry !== null ? (
            // Only a room that is not the recorded hall comes here, so its shell is plain: the hall's
            // parquet and ornaments are the recorded hall's alone, as its model is (T-815).
            <RoomMesh geometry={roomGeometry} variant="generic" includeLighting={false} />
          ) : thresholdCovering && space === null && !spaceLoadFailed ? null : (
            <>
              <AutoWallSelector />
              <GrandHallRoom includeLighting={false} />
            </>
          ))}
          {timelinePreviewActive && frozenRoom !== null && <FrozenLayoutRoom room={frozenRoom} />}
          {!timelinePreviewActive && roomGeometry !== null && !photographed && (
            <InkArchitectureLayer
              polygon={roomGeometry.wallPolygon}
              ceilingHeightM={roomGeometry.ceilingHeight}
              targetOpacity={inkOpacity}
            />
          )}
          {hasAsset && (
            // Keep decoded meshes and their renderer host, but hide the whole
            // capture immediately when unavailable or previewing history:
            // a dissolve must not leave a failed background over the fallback.
            <group name="live-room-capture" visible={!timelinePreviewActive && !captureFailed}>
              <CockpitSplatLayer
                urls={splatUrls}
                transform={transform}
                active={splatActive}
                onFirstFrame={loadedChunks + failedChunks === totalChunks && loadedChunks > 0 ? enterRoom : undefined}
                minimumDrawnSources={loadedChunks}
                onChunkLoaded={arrivals.markLoaded}
                onChunkFailed={arrivals.markFailed}
              />
              {/* The floor-skin manifest is built for one particular staged
                  capture's own frame. A registered package's transform is
                  identity (it carries its own baked alignment instead), so
                  drawing the capture-frame floor under THAT transform would
                  stand it on edge. Only the staged capture it was built for
                  may load or draw it. It shows in Capture mode only: Combined
                  mode draws the model floor at y = 0, which the measured floor
                  (−10 to +3.9 cm, tilted 0.22°) would fight, so Combined keeps
                  the model floor over the capture's own floor. */}
              <StageFloor
                roomSlug={captureSource === "staged" ? roomSlug : null}
                transform={transform}
                active={splatActive && sceneLayerMode === "splat"}
              />
            </group>
          )}
          {!timelinePreviewActive && <>
            <PlannerInteractionFloor geometry={roomGeometry} dimensions={dimensions} />
            <CockpitCameraFocus />
            <XrayToggle />
            <MeasurementTool />
            <TapeMeasure />
            <PlacementGhost />
            <WarmPieceInHand />
            <SelectionSystem />
            <FurnitureMotion />
            <CockpitSceneOverlays renderGeometry={renderSceneOverlays} />
            {inCanvas}
            <PlannerMotionOverlayLayers />
          </>}
          <group name="planner-furniture-frame" position={timelinePreviewActive && frozenRoom !== null ? [...frozenRoom.furnitureOffset] : [0, 0, 0]}>
            {!timelinePreviewActive && <FurnitureContactShadows />}
            {!timelinePreviewActive && hudScene !== null && plannerFeatureEnabled("chosenMark") && <hudScene.ChosenMarks />}
            {!timelinePreviewActive && hallDrawn && <TableCandles />}
            <PlacedFurniture />
          </group>
          {realHall && !timelinePreviewActive && <HallViewDirector />}
          <CockpitPlanningCamera suspended={timelinePreviewActive || assemblyCamera} />
          <CameraRig dimensions={dimensions} footprint={footprint} smoothControls={smoothCameraControls} suspended={timelinePreviewActive || assemblyCamera}
            defaultPose={realHall ? HALL_VIEW_POSES.room : surveyedRoom.opening}
            onOpeningPose={realHall ? markHallOpeningPose : undefined}
            captureUnavailableKey={captureFailed && captureInUse ? `${arrivalKey ?? "unassigned"}:${splatUrls.join("|")}` : null} />
          {/* After the rig: it sets the lens and squares the camera up once the rig has moved it. */}
          {hallStage && hudScene !== null && <hudScene.HallStage />}
          {walkMode && interiorWalk !== null && !walkCameraDisabled && (!captureFailed || !captureInUse) && (
            <InteriorCamera
              key={`${roomSlug ?? "walk"}:${interiorWalk === hallWalkData ? "model" : "capture"}`}
              spawn={interiorWalk.spawn}
              bounds={interiorWalk.bounds}
              roomHeightM={interiorWalk.roomHeightM}
              inputPolicy="planner"
              ownsCamera={plannerInteriorOwnsCamera}
              touchLookEnabled={plannerTouchLookEnabled}
              keyboardNavigationEnabled={plannerKeyboardNavigationEnabled}
              reducedMotion={prefersReducedMotion()}
              // Canvas owns native resolution from its first frame. Switching
              // camera modes must not resize or restore an older drawing buffer.
              managePixelRatio={false}
            />
          )}
          <FrozenLayoutPreviewCamera active={timelinePreviewActive} room={frozenRoom} />
          {assemblyStage && assemblyCode !== null && assemblyCode !== "failed" && (
            <assemblyCode.GrandAssembly onCamera={setAssemblyCamera} />
          )}
          {import.meta.env.DEV && <PerfMonitor />}
          {!timelinePreviewActive && <PlannerWarmup />}
          {/* Re-register last when a camera owner mounts or the room shell changes. */}
          <ThresholdEpochMark mark={arrivalEpochMark} onMark={bumpArrivalEpoch} />
          <ThresholdFrameNudge active={thresholdCovering && liveFrames < ARRIVAL_FRAMES_REQUIRED} />
          <PlannerScenePrecompiler key={`${sceneWarmupSignature}:${String(walkMode)}`} signature={sceneWarmupSignature} />
        </Canvas>
        {assemblyStage && <AssemblyReplay />}
      </div>
      {/* The survey's loader, where one is asked for: beside the canvas, drawing nothing. */}
      {surveyedRoom.loader}
      {showArrival && !thresholdCovering && !deferArrivalForHandoff && <PlannerArrival onEnter={enterRoom} />}
    </PlannerCanvasBoundary>
  );
}
