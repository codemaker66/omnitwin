// ---------------------------------------------------------------------------
// GrandHallModel — the Grand Hall as a real-time room
//
// Draws the hall as surveyed — the walls' scanned relief, the drawn oak floor,
// the coffered ceiling and the dome, each coloured by the scan's photographs
// with baked light — with the scan's gilt and bronze chandeliers and their
// flame bulbs, and the dollhouse cutaway (with the walls' cut bodies, whose
// section follows the relief's mouldings) that lets the planner look in from
// above; where it cuts a wall, that wall's doors swing open on a spring
// (hall-doors.ts), and each open door shows a short stub of the space beyond
// it, dissolving into the city or the dark, as the section style (`?section=`)
// draws it: the photographed floors (Ashlar), the first floor in card
// (Atelier, its plan loaded when chosen) or pools of light (Nocturne)
// (hall-beyond.ts, hall-neighbours.ts; the photographs load the first time a
// door opens and cross-fade in). Under the real sky its windows open
// onto the drawn city through panes of glass that reflect the room, behind
// the measured glazing bars (hall-glazing.ts). Its real lights are HallLightRig,
// mounted beside it; its reflections are its own, captured from the room
// itself (hall-capture.ts).
// The relief and the photographs stream in after the first frame (flat walls
// in their average colour until then); where the camera looks closely at a
// wall, its 2 mm detail streams in over the atlas, tile by tile (hall-detail.ts).
// Everything here renders on demand: frames are requested only while a mood
// blends, the cutaway eases, a door swings, the beyond's photographs or a wall's
// detail fade in, or a detail tile waits to be copied to the GPU.
// ---------------------------------------------------------------------------

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactElement } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { Color, Vector3, type BufferGeometry, type Intersection, type Material, type Mesh, type Raycaster, type Texture } from "three";
import { MeshBasicNodeMaterial, MeshStandardNodeMaterial } from "three/webgpu";
import { color, lights, mix, normalWorld, uniform, vec3 } from "three/tsl";
import { hallGeometry, hallThresholdGeometry, hallWallGeometry } from "./hall-geometry.js";
import { loadWallRelief, type WallRelief } from "./hall-relief.js";
import { hallChandeliers } from "./hall-chandeliers.js";
import { paintHallTextures, disposeHallTextures, type HallTextures } from "./hall-textures.js";
import {
  HallBeyondPhotos, buildFirstFloorCard, createBeyondFloorMaterial,
  createBeyondPoolMaterial, createBeyondSolidMaterial, createFirstFloorCardMaterial, hallBeyondGeometry, type BeyondMaterialContext,
} from "./hall-beyond.js";
import { loadFirstFloor, type FirstFloorPlan } from "./hall-neighbours.js";
import { HALL_PHOTO_COUNT, HallPhotos } from "./hall-photos.js";
import type { HallDetailLayer } from "./hall-detail.js";
import { useHallDetail } from "./use-hall-detail.js";
import { isHallInitialGeometryReady, prepareHallInitialGeometry, prepareWallRelief } from "./hall-arrival.js";
import { isThresholdActive, isThresholdCovering, usePlannerArrivalStore } from "../../stores/planner-arrival-store.js";
import { useHallViewStore } from "../../stores/hall-view-store.js";
import { useHallFinish, type HallFinish } from "./hall-finish.js";
import { createDoorLeafMaterials, createHallCasterMaterials, createHallMaterials, disposeHallMaterials, HallGlazingUniforms, HallSectionUniforms, type HallCasterMaterials, type HallMaterialOptions, type HallMaterials } from "./hall-materials.js";
import { DoorSwing, DoorSwingUniforms, doorCuts, hallDoorGeometry, raycastDoorLeaves } from "./hall-doors.js";
import { raycastUnderTheCuts, sectionMaskClearsBays } from "./hall-cut-raycast.js";
import type { HallMaterialKey } from "./hall-builders.js";
import { prefersReducedMotion } from "../../lib/reduced-motion.js";
import { buildGlazingPanes, createGlassMaterial, GLASS_PRESETS, parseGlassPreset, withGlazingClosed } from "./hall-glazing.js";
import { HALL_MOODS, HallMoodUniforms, hallFrameStep, moodEase, type HallMoodName, type HallMoodSpec } from "./hall-mood.js";
import { HALL_HALF_LENGTH, HALL_HALF_WIDTH, HALL_HEIGHT, HALL_WALLS, HALL_ELEVATION, type HallWall } from "./hall-spec.js";
import { resetSceneGrade, setSceneGrade } from "../../lib/scene-grade.js";
import { photographToeFor, setFilmToe } from "../../lib/film-toe.js";
import { setCandleLight } from "../../lib/event-light.js";
import { getNativeRenderer } from "../../lib/native-renderer.js";
import { nativeFramePrecompile } from "../../lib/native-frame-composer.js";
import { requestNativePrecompile } from "../../lib/native-precompile.js";
import { HALL_CAPTURE_POINT, HallEnvironmentCapture } from "./hall-capture.js";
import { STAGE_NEAR_CUT_M, hallChandelierCeiling } from "./hall-stage-cuts.js";
import { createHallSection, parseSectionPreset, SECTION_PRESETS, sectionRoomLine, type HallSection, type SectionPreset } from "./hall-section.js";
import { hallFrontCut } from "./hall-exterior-cut.js";
import { sectionCapGeometry } from "./hall-relief-section.js";
import { SlicedBuildCancelled, yieldToFrame } from "./hall-slices.js";
import { takeHallReflections } from "./hall-reflection-capture.js";
import { WALL_BODY_TOP } from "./hall-wall-body.js";
import { SELECTION_PICK_IGNORED } from "../../lib/raycast-gate.js";
import { hallSkyState } from "./hall-sky-runtime.js";
import { HALL_SUN_CASTER_LAYER, hallSun, hallSunCasterParts, hallSunMapSize, withoutSunMapDraw, type HallSun } from "./hall-sun.js";

declare global {
  interface Window {
    /** DEV-only: the walls' detail layer (hall-detail.ts: its accounting, held fades), for the capture harnesses; absent in production. */
    __venHallDetail?: HallDetailLayer;
    /** DEV-only: each slice of the relief's arrival build, milliseconds (hall-arrival.ts), for the capture harnesses. */
    __venHallArrivalSlices?: number[];
  }
}

/** The dark the drawn hall stands in (the planner's background around it). */
export const HALL_VOID = "#120e0b";

/** The room itself is never selected, so a press does not test its triangles. */
const HALL_USER_DATA = { [SELECTION_PICK_IGNORED]: true };

/** How the planner is looking at the room; "auto" decides from the camera. */
export type HallView = "plan" | "overview" | "walk" | "auto";

/** The framing an "auto" view resolves to for a camera pose. */
export function resolveHallView(position: readonly [number, number, number], lookingDown: number, previous: Exclude<HallView, "auto">): Exclude<HallView, "auto"> {
  const [x, y, z] = position;
  const inside = Math.abs(x) < HALL_HALF_LENGTH - 0.1 && Math.abs(z) < HALL_HALF_WIDTH - 0.1 && y < HALL_HEIGHT - 0.35;
  if (inside) return "walk";
  const overFloor = Math.abs(x) < HALL_HALF_LENGTH && Math.abs(z) < HALL_HALF_WIDTH;
  // Hysteresis keeps a camera hovering at the threshold from flickering.
  const steep = previous === "plan" ? lookingDown > 0.9 : lookingDown > 0.95;
  return overFloor && steep ? "plan" : "overview";
}

export interface GrandHallModelProps {
  readonly mood: HallMoodName;
  readonly view: HallView;
  /** How much finish to draw; by default the device's own (hall-finish.ts). */
  readonly finish?: HallFinish;
  /** Chandeliers in the overview (always shown on a walk, never in plan). */
  readonly overviewChandeliers?: boolean;
  /** Seconds a mood takes to blend into the next. */
  readonly moodSeconds?: number;
  /**
   * Lit by the real sun and moon (HallSky, HallSunLight): every surface takes
   * their direct, shadowed light, and the room casts its shadows.
   */
  readonly sunlit?: boolean;
  /**
   * The scene pass is multisampled (a phone's profile): the windows' glass,
   * cut from the walls under the real sky, gets a smooth edge from alpha to
   * coverage.
   */
  readonly multisampled?: boolean;
  /**
   * The hall is shown as a stage (hall-stage.ts): the walls the camera stands
   * behind are lowered to the floor, the missing fourth wall, and the
   * chandeliers hang in the picture from the stage's height.
   */
  readonly stage?: boolean;
}

/** Heights the cutaway uses. */
export const HALL_CUTS = {
  /**
   * Walls nearest the camera are cut through the dado rail, 3 cm under its
   * top, where it stands furthest proud (the door wall's relief: 5.0 cm median,
   * every centimetre of the wall in section): the cut's edge is the rail's own
   * face. A centimetre over its top (1.96 m, to 22 October) the rail's top
   * ledge stood out a pixel or two beyond the cut, and shaded, gilt-edged and
   * a pixel wide it beaded the cut's edge along every near wall.
   */
  near: HALL_ELEVATION.dadoTop - 0.03,
  /** Plan view: above the doors, through the windows' heads, below the frieze. */
  plan: 3.12,
  /** Nothing cut. */
  none: 100,
  /** The ceiling removed. */
  hidden: -1,
} as const;

/** How far below the camera's eye a wall it stands behind is cut. */
const EYE_CLEARANCE = 0.6;

/**
 * The cut height for one wall seen from `camera` in `view`. In the overview,
 * walls the camera stands behind drop to `near` (the dado rail, or the floor
 * where the hall is shown as a stage) and the far walls keep
 * their full height, so the room reads tall while the floor stays open. A wall
 * the camera stands behind also stays below its eye: a phone orbiting at eye
 * height crosses the long walls a metre or two out, where the eased cut alone
 * still stood above the camera and its dark body filled the view.
 */
export function wallCutHeight(view: Exclude<HallView, "auto">, wall: HallWall, camera: readonly [number, number, number], near: number = HALL_CUTS.near): number {
  if (view === "walk") return HALL_CUTS.none;
  if (view === "plan") return HALL_CUTS.plan;
  // Distance of the camera behind the wall's plane (positive outside the room).
  const behind = -((camera[0] - wall.origin[0]) * wall.normal[0] + (camera[2] - wall.origin[2]) * wall.normal[2]);
  const t = Math.max(0, Math.min(1, (behind + 1.5) / 4));
  const eased = t * t * (3 - 2 * t);
  const cut = HALL_HEIGHT + 0.2 + (near - HALL_HEIGHT - 0.2) * eased;
  if (behind <= 0) return cut;
  // Never lower than a kerb, unless `near` itself asks for the wall to be gone.
  return Math.max(Math.min(0.05, near), Math.min(cut, camera[1] - EYE_CLEARANCE));
}

/**
 * The cut each wall heads for this frame, in HALL_WALLS order: the walls the
 * camera stands behind go down to the dado rail, or under the floor where the
 * hall is shown as a stage (STAGE_NEAR_CUT_M). The walls' cuts and the doors'
 * rule both read it, so the two cannot part.
 */
export function hallWallTargets(view: Exclude<HallView, "auto">, camera: readonly [number, number, number], stage: boolean): number[] {
  const near = stage ? STAGE_NEAR_CUT_M : HALL_CUTS.near;
  return HALL_WALLS.map((wall) => wallCutHeight(view, wall, camera, near));
}

/**
 * The cuts the doors swing by this frame: each wall's eased cut, and a wall the
 * view heads under the floor (the stage's fourth wall) shut (hall-doors.ts doorCuts).
 */
export function hallDoorCuts(view: Exclude<HallView, "auto">, camera: readonly [number, number, number], stage: boolean, eased: readonly number[]): number[] {
  return doorCuts(eased, hallWallTargets(view, camera, stage));
}

/**
 * What the hall's materials are built from for one sky, finish and preset.
 * The photographs, the walls' detail and the beyond's photographs are not
 * among them: they belong to the device and the preset, not the light, so
 * turning the real sky or the timeline's preview on or off rebuilds the
 * materials over the same textures, tiles and worker (R9, 22 October).
 */
export interface HallResources {
  readonly textures: HallTextures;
  readonly photos: HallPhotos;
  readonly mood: HallMoodUniforms;
  readonly section: HallSectionUniforms;
  /** Whether the windows' glass is open onto the drawn city (hall-glazing.ts). */
  readonly glazing: HallGlazingUniforms;
  readonly materials: ReturnType<typeof createHallMaterials>;
  readonly chandelierMaterials: ReadonlyMap<string, Material>;
  /** How far the chandeliers' metal is lit by its own lamps (1 with the reflection map). */
  readonly selfLit: { value: number };
  /** The bulbs' brightness: 1 on screen, CAPTURED_BULBS in the room's reflections. */
  readonly bulbScale: { value: number };
  /** The walls' bodies (cut in the shader), the relief's section and the plinth. */
  readonly cutaway: HallSection;
  /** Stand-ins the sun's shadow camera draws for the room, where the sun lights it. */
  readonly casters: HallCasterMaterials | null;
  /** The doors' angles, and their leaves' materials, which turn them in the shader (hall-doors.ts). */
  readonly doorSwing: DoorSwingUniforms;
  readonly doorMaterials: HallMaterials;
  /** What shows past the open doors for the section's preset (hall-beyond.ts). */
  readonly beyond: BeyondResources;
  /** The walls' 2 mm detail, streamed where the camera looks closely (hall-detail.ts; owned by useHallDetail). */
  readonly detail: HallDetailLayer;
}

/** The beyond's materials for one preset; the photographs (shared, not owned) only for Ashlar. */
interface BeyondResources {
  readonly photos: HallBeyondPhotos | null;
  readonly floors: Material | null;
  readonly solids: Material | null;
  readonly pools: Material | null;
  readonly card: Material | null;
  dispose(): void;
}

/** How bright the pools past the doors are, of the room's chandelier light: Nocturne's are all there is beyond; Atelier's warm the card. */
const POOL_STRENGTH = { "first-floor": 0.9, pools: 1.6 } as const;

/** Whether a preset shows the beyond's photographs (its floors, or its doorways' linings). */
function wantsBeyondPhotos(preset: SectionPreset): boolean {
  return preset.beyond === "photographs" || preset.liningPhotos;
}

function createBeyondResources(preset: SectionPreset, context: BeyondMaterialContext, textures: HallTextures, photos: HallBeyondPhotos | null): BeyondResources {
  const floors = preset.beyond === "photographs" && photos !== null ? createBeyondFloorMaterial(context, photos) : null;
  const solids = preset.beyond === "photographs" ? createBeyondSolidMaterial(context, textures) : null;
  const pools = preset.beyond === "photographs" ? null : createBeyondPoolMaterial(context, POOL_STRENGTH[preset.beyond]);
  const card = preset.beyond === "first-floor" ? createFirstFloorCardMaterial(context) : null;
  return {
    photos, floors, solids, pools, card,
    dispose: () => {
      for (const material of [floors, solids, pools, card]) material?.dispose();
    },
  };
}

/** The beyond's geometry, built on first use and shared: it never changes (the shader follows the doors). */
function beyondGeometry(): { readonly floors: BufferGeometry; readonly solids: BufferGeometry; readonly pools: BufferGeometry } {
  return hallBeyondGeometry();
}

/** Draw order of the beyond's blended meshes, after the opaque room: the floors, then the joinery, then the light on them. */
const BEYOND_ORDER = { floors: 1, solids: 2, pools: 3 } as const;

/** The chandeliers' own light on their metal where no reflection map gives it anything to mirror. */
const SELF_LIT_WITHOUT_REFLECTIONS = 2.5;

/**
 * The bulbs' brightness in the room's captured reflections. The capture point
 * stands beneath the dome fitting, whose bulbs would otherwise fill the
 * reflections' sky and burn out every gilt surface facing it; at this level
 * they glint in the metal and varnish, and the furniture's direct light
 * stays the point lights' alone.
 */
const CAPTURED_BULBS = 0.5;

/**
 * One number that moves with a mood's light (the channels' strengths and the
 * exposure), so reflections are recaptured only when the light has changed.
 */
function moodSignature(mood: HallMoodSpec): number {
  return mood.ambientIntensity + mood.chandelierIntensity * 1.3 + mood.daylightIntensity * 1.7
    + mood.uplightIntensity * 1.1 + mood.skyIntensity * 0.7 + mood.exposure * 2.3 + mood.glow;
}

/**
 * Whether light of `signature` differs enough to show from `captured`, the
 * light the reflections were last captured in. With none recorded (no
 * capture yet, or the last one in a mood's light rather than the sky's) it
 * always does.
 */
export function reflectionsOutdated(signature: number, captured: number | null): boolean {
  return captured === null || Math.abs(signature - captured) > 0.01;
}

/**
 * Frames a capture waits for the main pass to draw a pending sun map, so it
 * reflects the map of the whole scene at this moment rather than the last
 * one; past this it goes ahead with whatever map there is.
 */
const CAPTURE_SUN_MAP_WAITS = 2;

/**
 * The options the hall's materials are built with, for the device's finish
 * (hall-finish.ts): the floor carries its light (hall-floor-light.ts) where the
 * reflection map goes, so not on a software rasteriser (`liveLight` false).
 */
export function hallMaterialOptions(base: Omit<HallMaterialOptions, "floorLight">, liveLight: boolean): HallMaterialOptions {
  return { ...base, floorLight: liveLight };
}

/** What the resources share with every rebuild: the photographs, the walls' detail and the beyond's photographs. */
export interface HallShared {
  readonly photos: HallPhotos;
  readonly detail: HallDetailLayer;
  readonly beyondPhotos: HallBeyondPhotos | null;
}

/**
 * The hall's textures, materials and uniforms for a mood, a sun, a section and the device's finish: what the model
 * draws with. Exported for the tests, which build it as the model does, `paint` standing in for the canvas the
 * walls' textures are painted on.
 */
export function createHallResources(
  quality: number, initialMood: HallMoodSpec, sun: HallSun | null, multisampled: boolean, sectionPreset: SectionPreset, shared: HallShared, liveLight: boolean,
  paint: (quality: number) => HallTextures = paintHallTextures,
): HallResources {
  const textures = paint(quality);
  const { photos, detail } = shared;
  const mood = new HallMoodUniforms();
  mood.apply(initialMood, initialMood, 1);
  const section = new HallSectionUniforms();
  const glazing = new HallGlazingUniforms();
  // Without slots (a software rasteriser) the walls' shaders leave the detail out entirely.
  const fine = detail.enabled ? detail : null;
  // The photographs give back what the curve's toe takes (lib/film-toe.ts):
  // all of it by default, so they are on the screen as scanned, or as much as
  // the view's address asks for (`?toe=0.04` is the hall under Neutral alone).
  setFilmToe(photographToeFor(window.location.search));
  const materials = createHallMaterials(textures, photos, mood, section, sun, hallMaterialOptions({
    glazing, alphaToCoverage: multisampled, detail: fine,
    // A near wall's slivers of moulding past its cut take the section's room line (hall-materials.ts outsideSliver).
    sliverColour: sectionRoomLine(sectionPreset, mood, sun !== null, sun),
  }, liveLight));
  const casters = sun === null ? null : createHallCasterMaterials(photos);
  const doorSwing = new DoorSwingUniforms();
  const doorMaterials = createDoorLeafMaterials(textures, photos, mood, section, doorSwing, sun, { card: sectionPreset.leaves === "card", detail: fine });
  const beyond = createBeyondResources(sectionPreset, { mood, swing: doorSwing, section, sun }, textures, shared.beyondPhotos);

  // As scanned: pale silver-gilt fittings on dark bronze stems, and white
  // bulbs, which warm with the mood's chandelier light.
  const warm = mood.chandelier.rgb;
  const ambient = mood.ambient.rgb.mul(mood.ambientIntensity);
  // Flame bulbs: warm white, warming further with the mood's chandelier light.
  const bulbWhite = mix(vec3(1.0, 0.95, 0.86), warm, 0.2);
  // Gilt brass, as the panoramas show it: a metal's colour is its
  // reflectance, here in linear light, close to gold leaf's (1, 0.77, 0.34).
  const gilt = vec3(0.98, 0.75, 0.36);
  // Lit by its own lamps; faces turned down, away from them and from the lit
  // room above, fall dark, as the fittings' undersides do in the scan. The
  // scan's foliage reads as a mass through that contrast, deep shadow between
  // bright leaves.
  const facingUp = normalWorld.y.mul(0.65).add(0.35).max(0.05);
  // Without the reflection map (a software rasteriser) the metal has nothing
  // to mirror, so its own light carries more of its brightness; the finish
  // sets this (below).
  const selfLit = uniform(1);
  const giltMetal = new MeshStandardNodeMaterial({ roughness: 0.22, metalness: 1 });
  giltMetal.colorNode = gilt;
  // Each gilt surface sits centimetres from a bulb, light no reflection map
  // seen from the room's centre can carry; this stands in for it.
  giltMetal.emissiveNode = gilt.mul(bulbWhite.mul(mood.glow.mul(0.42)).add(ambient.mul(0.12))).mul(facingUp).mul(selfLit);
  const darkBronze = color("#4f4234").rgb;
  const bronze = new MeshStandardNodeMaterial({ roughness: 0.42, metalness: 1 });
  bronze.colorNode = darkBronze;
  bronze.emissiveNode = darkBronze.mul(ambient.mul(0.35)).mul(selfLit);
  // The metal takes the room's reflections and its own lamps' light, not the
  // point light standing in for each whole fitting (HallLightRig): a few
  // centimetres from it, inverse-square falloff turned the gilt white.
  const fittingLights = lights([]);
  giltMetal.lightsNode = fittingLights;
  bronze.lightsNode = fittingLights;
  // Bright enough for the pipeline's bloom to halo each bulb: the glow is the
  // camera's, so a phone's pass draws it as a desktop's does, with no sprites.
  const bulbScale = uniform(1);
  const bulb = new MeshBasicNodeMaterial();
  bulb.colorNode = bulbWhite.mul(mood.glow.mul(4).add(0.6)).mul(bulbScale);
  const chandelierMaterials = new Map<string, Material>([["gilt", giltMetal], ["bronze", bronze], ["bulb", bulb]]);
  const cutaway = createHallSection(section, mood, { preset: sectionPreset, sunlit: sun !== null, multisampled, sun, textures, beyond: beyond.photos });
  return { textures, photos, mood, section, glazing, materials, chandelierMaterials, selfLit, bulbScale, cutaway, casters, doorSwing, doorMaterials, beyond, detail };
}

/** Disposes what createHallResources made (the shared photographs and detail are disposed with their owners). */
function disposeResources(resources: HallResources): void {
  disposeHallTextures(resources.textures);
  disposeHallMaterials(resources.materials);
  disposeHallMaterials(resources.doorMaterials);
  for (const material of resources.chandelierMaterials.values()) material.dispose();
  resources.cutaway.dispose();
  resources.beyond.dispose();
  resources.casters?.glazed.dispose();
  resources.casters?.solid.dispose();
}

let paneGeometry: ReturnType<typeof buildGlazingPanes> | null = null;

/** The windows' panes, built once and shared: they never change. */
function glazingPanes(): ReturnType<typeof buildGlazingPanes> {
  paneGeometry ??= buildGlazingPanes();
  return paneGeometry;
}

export function GrandHallModel(props: GrandHallModelProps): ReactElement | null {
  const [geometryReady, setGeometryReady] = useState(
    () => isHallInitialGeometryReady() || !isThresholdCovering(usePlannerArrivalStore.getState().phase),
  );
  useEffect(() => {
    if (geometryReady) return undefined;
    let live = true;
    void prepareHallInitialGeometry({ budgetMs: 6, yieldNow: yieldToFrame }).then(() => {
      if (live) setGeometryReady(true);
    }, () => {
      if (live) setGeometryReady(true);
    });
    return () => { live = false; };
  }, [geometryReady]);
  if (!geometryReady) return null;
  return <GrandHallModelBody {...props} />;
}

function GrandHallModelBody({ mood, view, finish: finishOverride, overviewChandeliers = true, moodSeconds = 1.6, sunlit = false, multisampled = false, stage = false }: GrandHallModelProps): ReactElement {
  const gl = useThree((state) => state.gl);
  const scene = useThree((state) => state.scene);
  const invalidate = useThree((state) => state.invalidate);
  const geometry = useMemo(() => hallGeometry(), []);
  const [relief, setRelief] = useState<WallRelief | null>(null);
  const walls = useMemo(() => hallWallGeometry(relief), [relief]);
  const chandeliers = useMemo(() => hallChandeliers(), []);
  const deviceFinish = useHallFinish();
  const { photoQuality: quality, liveLight, detailSlots: slots } = finishOverride ?? deviceFinish;
  const detailSlots = Number.isFinite(slots) ? slots : 0;
  const sun = useMemo(() => (sunlit ? hallSun(hallSunMapSize(quality, liveLight)) : null), [liveLight, quality, sunlit]);
  // The section's finish: `?section=` (Ashlar by default; nothing is remembered).
  const sectionPreset = useMemo(() => SECTION_PRESETS[parseSectionPreset(typeof window === "undefined" ? null : window.location.search)], []);
  // What outlives a rebuild of the materials (a change of sky): the
  // photographs, the walls' detail (useHallDetail) and the beyond's photographs.
  const photos = useMemo(() => new HallPhotos(), [quality]);
  useEffect(() => () => { photos.dispose(); }, [photos]);
  const { layer: detail, wake: detailWake } = useHallDetail(detailSlots, quality, invalidate, {}, gl);
  const beyondPhotos = useMemo(() => (wantsBeyondPhotos(sectionPreset) ? new HallBeyondPhotos() : null), [sectionPreset]);
  useEffect(() => () => { beyondPhotos?.dispose(); }, [beyondPhotos]);
  const resources = useMemo(
    () => createHallResources(quality, HALL_MOODS[mood], sun, multisampled, sectionPreset, { photos, detail, beyondPhotos }, liveLight),
    [beyondPhotos, detail, liveLight, multisampled, photos, quality, sectionPreset, sun],
  );
  const thresholds = useMemo(() => hallThresholdGeometry(), []);
  // The doors' leaves (hall-doors.ts): built once, swung in the shader.
  const doors = useMemo(() => hallDoorGeometry(), []);
  const doorSwing = useRef(new DoorSwing());
  const doorsMoving = useRef(false);
  // The relief's section, cut wherever the walls are cut (hall-relief-section.ts).
  const sectionCap = useMemo(() => (relief === null ? null : sectionCapGeometry(relief)), [relief]);
  // Past the open doors (hall-beyond.ts): Ashlar's floors and joinery, the
  // pools of light, and for Atelier the first floor in card, its plan fetched
  // only then (without it the card is simply not drawn). The card's own floor
  // is drawn only without the real sky, whose city gives the floor otherwise.
  const beyondFading = useRef(false);
  const [firstFloor, setFirstFloor] = useState<FirstFloorPlan | null>(null);
  useEffect(() => {
    if (sectionPreset.beyond !== "first-floor") return undefined;
    const controller = new AbortController();
    loadFirstFloor(controller.signal).then((plan) => {
      if (controller.signal.aborted) return;
      setFirstFloor(plan);
      invalidate();
    }, () => { /* Without the plan the first floor is not drawn; the doors' light still falls. */ });
    return () => { controller.abort(); };
  }, [invalidate, sectionPreset]);
  const cardGeometry = useMemo(() => (firstFloor === null ? null : buildFirstFloorCard(firstFloor, !sunlit)), [firstFloor, sunlit]);
  useEffect(() => () => { cardGeometry?.dispose(); }, [cardGeometry]);
  // The mood resources were created with is applied directly; later moods blend.
  const blend = useRef<{ from: HallMoodSpec; to: HallMoodSpec; t: number; started: boolean } | null>(null);
  const settledMood = useRef<HallMoodName>(mood);
  /** The published sky last applied, and the sky's light the reflections were last captured in. */
  const skyVersion = useRef(-1);
  const capturedSignature = useRef<number | null>(null);
  /** Frames the waiting capture has given the sun's pending map. */
  const captureWaits = useRef(0);
  const cutState = useRef<number[]>([HALL_CUTS.none, HALL_CUTS.none, HALL_CUTS.none, HALL_CUTS.none, HALL_CUTS.none]);
  // A raycast (a tape measure, a pick) meets the leaves where they are drawn,
  // swung and cut, not where the shut geometry lies (raycastDoorLeaves).
  const doorRaycast = useMemo(() => function raycast(this: Mesh, raycaster: Raycaster, intersects: Intersection[]): void {
    raycastDoorLeaves(this, raycaster, intersects, (door) => doorSwing.current.angle(door), (wall) => cutState.current[wall] ?? HALL_CUTS.none);
  }, []);
  // The room, its walls and its thresholds the same way: a raycast meets only
  // what this frame's cuts leave drawn, never a ledge or a ceiling the cutaway
  // has taken away (raycastUnderTheCuts), whose material keeps that mask.
  const hallRaycast = useMemo(() => {
    const underTheCuts = (clearsBays: boolean) => function raycast(this: Mesh, raycaster: Raycaster, intersects: Intersection[]): void {
      raycastUnderTheCuts(this, raycaster, intersects, cutState.current, clearsBays);
    };
    const clearing = underTheCuts(true);
    const keeping = underTheCuts(false);
    return (key: HallMaterialKey) => (sectionMaskClearsBays(key) ? clearing : keeping);
  }, []);
  const cutsEasing = useRef(false);
  // The cuts ease in the frame loop, which draws on demand: the stage coming or going asks for a frame. Where no
  // screen shows the hall as a stage, this asks for none.
  useEffect(() => {
    if (!stage) return undefined;
    invalidate();
    return () => { invalidate(); };
  }, [invalidate, stage]);
  const resolvedView = useRef<Exclude<HallView, "auto">>(view === "auto" ? "overview" : view);
  const chandelierGroup = useRef<import("three").Group | null>(null);
  const chandeliersShown = useRef(false);
  // Hidden fittings draw vanishingly small for their first frames, so their
  // shaders compile while the room loads, not when the camera first comes
  // down to them (a half-second stall in the middle of a zoom otherwise).
  const chandelierWarmFrames = useRef(4);
  const room = useRef<import("three").Group | null>(null);
  const lookDirection = useMemo(() => new Vector3(), []);
  // The room's own environment, recaptured whenever a surface or a mood settles.
  // A finish without live light (a software rasteriser) has no reflection map:
  // six cube faces and their blur passes would run on the CPU at every settle.
  const captureNeeded = useRef(true);
  /** The capture whose environment texture is installed (prepare, in the frame loop). */
  const prepared = useRef<HallEnvironmentCapture | null>(null);
  const environment = useMemo(() => {
    const renderer = getNativeRenderer(gl);
    return renderer === null || !liveLight ? null : new HallEnvironmentCapture(renderer, new Color(HALL_VOID));
  }, [gl, liveLight]);

  useEffect(() => () => { disposeResources(resources); }, [resources]);

  // The walls' 2 mm detail (useHallDetail): its index loads at once; tiles
  // follow the camera (useFrame below). A tile arriving asks for a frame; a
  // camera too quick to fetch for is looked at again shortly after it stops.
  const detailRenderer = useMemo(() => getNativeRenderer(gl), [gl]);
  const detailActive = useRef(false);

  // The section cuts the relief once it has arrived (the flat walls need none).
  useEffect(() => {
    resources.cutaway.profile.setRelief(relief);
    invalidate();
  }, [invalidate, relief, resources]);

  // The windows: under the real sky their glass opens onto the drawn city and
  // its panes reflect the room (hall-glazing.ts). The panes need the room's
  // captured reflections, so they appear with the first capture.
  const panes = useRef<Mesh | null>(null);
  const [reflection, setReflection] = useState<Texture | null>(null);
  const glassPreset = useMemo(() => GLASS_PRESETS[parseGlassPreset(typeof window === "undefined" ? null : window.location.search)], []);
  const glass = useMemo(() => (sunlit && reflection !== null
    ? createGlassMaterial({ environment: reflection, capturePoint: HALL_CAPTURE_POINT, photos: resources.photos, section: resources.section, preset: glassPreset })
    : null), [glassPreset, reflection, resources, sunlit]);
  useEffect(() => () => { glass?.material.dispose(); }, [glass]);
  useEffect(() => {
    resources.glazing.set(sunlit);
    invalidate();
  }, [invalidate, resources, sunlit]);
  useEffect(() => {
    setReflection(null);
    // A device with live light owes the room its first capture; one without plans none, so the arrival waits for
    // none (AL6: it used to wait out the grace on every software renderer).
    useHallViewStore.getState().planReflections(environment !== null);
    return () => { useHallViewStore.getState().planReflections(false); };
  }, [environment]);

  // A layout effect, before the precompile job's below: the job installs the
  // capture's texture as it starts, and what was there before is kept first.
  useLayoutEffect(() => {
    if (environment === null) return undefined;
    const previous = scene.environment;
    const previousIntensity = scene.environmentIntensity;
    captureNeeded.current = true;
    invalidate();
    return () => {
      scene.environment = previous;
      scene.environmentIntensity = previousIntensity;
      environment.dispose();
    };
  }, [environment, invalidate, scene]);

  // The room's pipelines, for its reflection capture and the planner's scene
  // pass, compiled before either first draws them (F-01): drawn first, each
  // compiled synchronously on the GPU process's frame thread, and the screen
  // presented nothing for 2.6-3.7 s on arrival. The view holds its frames
  // while this runs (lib/native-precompile.ts).
  useLayoutEffect(() => {
    const renderer = getNativeRenderer(gl);
    const roomGroup = room.current;
    if (renderer === null || roomGroup === null) return undefined;
    let live = true;
    // Read after each await: the effect may have been torn down meanwhile.
    const stillMounted = (): boolean => live;
    void requestNativePrecompile(renderer, async (signal) => {
      if (!stillMounted()) return;
      // What the job shows and hides goes back as it ends, or the moment it is
      // aborted at its limit (a compile stuck there may never settle).
      const fittings = chandelierGroup.current;
      const fittingsShown = fittings?.visible ?? false;
      const paneMesh = panes.current;
      const panesShown = paneMesh?.visible ?? false;
      let restored = false;
      const wasRestored = (): boolean => restored;
      const restore = (): void => {
        if (restored) return;
        restored = true;
        if (fittings !== null) fittings.visible = fittingsShown;
        if (paneMesh !== null) paneMesh.visible = panesShown;
      };
      signal.addEventListener("abort", restore, { once: true });
      // The chandeliers compile for both passes: the capture always draws
      // them, and the view does on a walk, in the overview once the camera
      // comes down, and in its first frames (their warm frames, below).
      if (fittings !== null) fittings.visible = true;
      try {
        if (environment !== null) {
          // Installed as the first frame would (the frame loop below): the
          // scene's materials are built against the texture they keep.
          if (prepared.current !== environment) {
            prepared.current = environment;
            scene.environment = environment.prepare();
            scene.environmentIntensity = resources.mood.reflections;
          }
          // The capture draws the room with the panes away (the capture below).
          if (paneMesh !== null) paneMesh.visible = false;
          try {
            await environment.compile(roomGroup, signal);
          } finally {
            if (paneMesh !== null && !wasRestored()) paneMesh.visible = panesShown;
          }
        }
        const scenePass = nativeFramePrecompile(renderer);
        if (stillMounted() && !signal.aborted && scenePass !== null) await scenePass(signal);
      } finally {
        signal.removeEventListener("abort", restore);
        restore();
      }
    });
    return () => { live = false; };
    // The section's cap arrives with the walls' relief, often after the first
    // job has run, and the captures after it draw the cap: a second job then
    // compiles it (all else is built by then, so it holds the frames briefly).
  }, [environment, gl, resources, scene, sectionCap]);

  // Without the reflection map the chandeliers' metal leans on its own light.
  useEffect(() => {
    resources.selfLit.value = liveLight ? 1 : SELF_LIT_WITHOUT_REFLECTIONS;
    invalidate();
  }, [invalidate, liveLight, resources]);

  // The scan's photographs and the walls' relief stream in after the first
  // frame; the planner's caption counts them in. They are the device's, not
  // the light's: a change of sky does not fetch them again. What the relief
  // makes (the walls as drawn, their geometry, the section's cap and slicer)
  // is built in slices as it arrives (hall-arrival.ts), so the page never
  // stops for the whole of it.
  const sunRef = useRef(sun);
  useEffect(() => { sunRef.current = sun; }, [sun]);
  useEffect(() => {
    let live = true;
    const surfaces = useHallViewStore.getState();
    surfaces.startSurfaces(HALL_PHOTO_COUNT + 1);
    photos.load(quality, (_kind, loaded) => {
      if (!live) return;
      // A photograph arriving changes what the light falls on: settling it owes a capture for it in the same store
      // update (hall-view-store.ts), so the arrival never sees the surfaces settled beside reflections without them.
      useHallViewStore.getState().settleSurface(loaded);
      // The walls' glazing (its alpha) decides where the sun comes through. Always wake a
      // frame when settling so a deferred initial reflection capture can run.
      if (loaded) { captureNeeded.current = true; sunRef.current?.redraw(); }
      invalidate();
    });
    const slices: number[] = [];
    if (import.meta.env.DEV) window.__venHallArrivalSlices = slices;
    const onSlice = import.meta.env.DEV ? (ms: number): void => { slices.push(ms); } : undefined;
    const useFrameYield = isThresholdCovering(usePlannerArrivalStore.getState().phase);
    loadWallRelief().then((loaded) => prepareWallRelief(loaded, {
      live: () => live,
      ...(useFrameYield ? { budgetMs: 6, yieldNow: yieldToFrame } : {}),
      ...(onSlice === undefined ? {} : { onSlice }),
    })).then((drawn) => {
      if (!live) return;
      // As drawn: without the relief inside the doorways, which the modelled leaves replace. Settling it owes a capture
      // for it in the same store update.
      setRelief(drawn);
      useHallViewStore.getState().settleSurface(true);
      captureNeeded.current = true;
      sunRef.current?.redraw();
      invalidate();
    }, (error: unknown) => {
      // Without the relief the walls stay flat photographs (a build stopped by unmounting says nothing).
      if (live && !(error instanceof SlicedBuildCancelled)) {
        useHallViewStore.getState().settleSurface(false);
        invalidate();
      }
    });
    return () => {
      live = false;
      useHallViewStore.getState().endSurfaces();
    };
  }, [invalidate, photos, quality]);

  // The mood's exposure and grade apply from the first frame and are restored on exit.
  useEffect(() => {
    const previous = gl.toneMappingExposure;
    gl.toneMappingExposure = resources.mood.exposure;
    setSceneGrade(resources.mood.whiteBalance, resources.mood.saturation);
    setCandleLight(resources.mood.candles);
    invalidate();
    return () => {
      gl.toneMappingExposure = previous;
      resetSceneGrade();
      setCandleLight(0);
    };
  }, [gl, invalidate, resources]);

  // Start a blend whenever the requested mood changes.
  useEffect(() => {
    if (mood === settledMood.current && blend.current === null) return;
    blend.current = { from: resources.mood.snapshot(HALL_MOODS[settledMood.current]), to: HALL_MOODS[mood], t: 0, started: false };
    settledMood.current = mood;
    invalidate();
  }, [invalidate, mood, resources]);

  // Wake close-up wall detail streaming once the arrival threshold has finished dissolving.
  const thresholdActive = usePlannerArrivalStore((s) => isThresholdActive(s.phase));
  useEffect(() => {
    if (!thresholdActive) invalidate();
  }, [invalidate, thresholdActive]);

  useFrame((state, delta) => {
    let moving = false;
    // The room's environment is installed before its first frame, the void
    // until the first capture fills the same texture (HallEnvironmentCapture
    // .prepare): the materials compile once against it, not again after it.
    if (environment !== null && prepared.current !== environment) {
      prepared.current = environment;
      try {
        state.scene.environment = environment.prepare();
        state.scene.environmentIntensity = resources.mood.reflections;
      } catch {
        // The first capture installs it instead.
      }
    }
    // The real sky, where it drives the hall, replaces the moods: its light is
    // applied as published; reflections are recaptured once the sun is at rest
    // and only if the light has changed enough to show.
    const sky = hallSkyState.sky;
    if (sky !== null && skyVersion.current !== hallSkyState.version) {
      skyVersion.current = hallSkyState.version;
      blend.current = null;
      resources.mood.apply(sky.mood, sky.mood, 1);
      state.gl.toneMappingExposure = resources.mood.exposure;
      setSceneGrade(resources.mood.whiteBalance, resources.mood.saturation);
      setCandleLight(resources.mood.candles);
      if (!hallSkyState.moving && reflectionsOutdated(moodSignature(sky.mood), capturedSignature.current)) {
        captureNeeded.current = true;
        useHallViewStore.getState().oweReflection();
      }
    }
    const active = sky === null ? blend.current : null;
    if (active !== null) {
      active.t = Math.min(1, active.t + hallFrameStep(delta, !active.started) / Math.max(0.05, moodSeconds));
      active.started = true;
      resources.mood.apply(active.from, active.to, moodEase(active.t));
      state.gl.toneMappingExposure = resources.mood.exposure;
      setSceneGrade(resources.mood.whiteBalance, resources.mood.saturation);
      setCandleLight(resources.mood.candles);
      if (active.t >= 1) { blend.current = null; captureNeeded.current = true; useHallViewStore.getState().oweReflection(); }
      else moving = true;
    }
    // Recapture the room's environment once nothing is blending: whole, with
    // its chandeliers lit and no cutaway, then restore this frame's cuts below.
    // The capture renders the room on a private stage, which must never draw
    // the sun's shared map (hall-sun.ts): a map waiting to be redrawn is left
    // to this frame's main pass, and the capture follows on the next.
    const roomGroup = room.current;
    // While the arrival threshold covers the stage, wait until all room photos
    // and wall relief settle before running the PMREM reflection capture once
    // (instead of capturing 5 times back-to-back as each surface arrives).
    const arrivalPhase = usePlannerArrivalStore.getState().phase;
    const surfaces = useHallViewStore.getState().surfaces;
    const waitingOnInitialSurfaces = isThresholdCovering(arrivalPhase)
      && surfaces !== null
      && surfaces.total > 0
      && surfaces.loaded + surfaces.failed < surfaces.total;
    if (environment !== null && captureNeeded.current && !waitingOnInitialSurfaces && blend.current === null && !hallSkyState.moving && roomGroup !== null) {
      if (sun !== null && sun.light.shadow.needsUpdate && captureWaits.current < CAPTURE_SUN_MAP_WAITS) {
        captureWaits.current += 1;
      } else {
        captureNeeded.current = false;
        captureWaits.current = 0;
        for (let index = 0; index < cutState.current.length; index++) resources.section.set(index, HALL_CUTS.none);
        const fittings = chandelierGroup.current;
        const shownBefore = fittings?.visible ?? false;
        const scaleBefore = fittings?.scale.x ?? 1;
        if (fittings !== null) { fittings.visible = true; fittings.scale.setScalar(1); }
        resources.bulbScale.value = CAPTURED_BULBS;
        // The room's reflections see its doors shut, as photographed.
        const doorAngles = resources.doorSwing.shut();
        try {
          // Settles the capture the arrival is owed either way: without its own reflections the room keeps the
          // previous environment (hall-reflection-capture.ts).
          takeHallReflections(
            () => withGlazingClosed(resources.glazing, panes.current, () => withoutSunMapDraw(sun, () => environment.capture(roomGroup))),
            (captured) => {
              state.scene.environment = captured;
              state.scene.environmentIntensity = resources.mood.reflections;
              if (reflection !== captured) setReflection(captured);
              // The light it was captured in, so a later sky recaptures only once it differs.
              capturedSignature.current = sky === null ? null : moodSignature(sky.mood);
            },
          );
        } finally {
          resources.doorSwing.restore(doorAngles);
          resources.bulbScale.value = 1;
          if (fittings !== null) { fittings.visible = shownBefore; fittings.scale.setScalar(scaleBefore); }
        }
      }
      moving = true;
    }
    // Ease every cut toward its target for this camera and view.
    const camera: [number, number, number] = [state.camera.position.x, state.camera.position.y, state.camera.position.z];
    state.camera.getWorldDirection(lookDirection);
    const effective = view === "auto" ? resolveHallView(camera, -lookDirection.y, resolvedView.current) : view;
    resolvedView.current = effective;
    const targets = hallWallTargets(effective, camera, stage);
    targets.push(effective === "walk" ? HALL_CUTS.none : HALL_CUTS.hidden);
    // Chandeliers: always on a walk, never in plan, and in the overview only
    // once the camera comes down toward the room (with hysteresis).
    const group = chandelierGroup.current;
    if (group !== null) {
      const shown = chandeliersShown.current;
      // Higher while the stage is held or the camera is on its way to it (hall-stage-cuts.ts).
      const chandelierCeiling = hallChandelierCeiling(stage, useHallViewStore.getState().stagePhase);
      const show = effective === "walk" || (effective === "overview" && overviewChandeliers
        && (shown ? camera[1] < chandelierCeiling + 1 : camera[1] < chandelierCeiling));
      if (shown !== show) { chandeliersShown.current = show; moving = true; }
      const warming = !show && chandelierWarmFrames.current > 0;
      if (warming) { chandelierWarmFrames.current -= 1; moving = true; }
      group.visible = show || warming;
      group.scale.setScalar(show ? 1 : 1e-4);
    }
    // A cut that starts to move does not spend the demand loop's idle gap.
    const damping = 1 - Math.exp(-hallFrameStep(delta, !cutsEasing.current) * 7);
    let easing = false;
    targets.forEach((target, index) => {
      const current = cutState.current[index] ?? target;
      // Snap across the "no cut" sentinel instead of easing through 100 m.
      const next = Math.abs(target - current) > 20 || Math.abs(target - current) < 0.002 ? target : current + (target - current) * damping;
      if (Math.abs(next - target) >= 0.002) easing = true;
      cutState.current[index] = next;
      resources.section.set(index, next);
      // The front outside the window wall (HALL_WALLS[0]) is cut with it (hall-exterior-cut.ts).
      if (index === 0) hallFrontCut.value = next;
    });
    // The floor's reflections of the chandeliers soften while they are put
    // away (Plan, the overview from high up), easing as the cuts do.
    const awayTarget = chandeliersShown.current ? 0 : 1;
    const awayNow = resources.section.chandeliersAway.value;
    const awayNext = Math.abs(awayTarget - awayNow) < 0.002 ? awayTarget : awayNow + (awayTarget - awayNow) * damping;
    resources.section.chandeliersAway.value = awayNext;
    if (awayNext !== awayTarget) easing = true;
    cutsEasing.current = easing;
    moving = moving || easing;
    // Each wall's doors swing open while it is cut, and shut on a walk; under
    // reduced motion they are there at once. A door that starts to move does
    // not spend the demand loop's idle gap.
    // A wall headed under the floor (the stage's fourth wall) keeps its doors shut, so nothing past them shows (doorCuts).
    const swinging = doorSwing.current.step(hallDoorCuts(effective, camera, stage, cutState.current), effective === "walk", hallFrameStep(delta, !doorsMoving.current), prefersReducedMotion);
    doorsMoving.current = swinging;
    resources.doorSwing.set((door) => doorSwing.current.angle(door));
    moving = moving || swinging;
    // The photographs beyond the doors load the first time a door opens, and
    // cross-fade in once they arrive (at once under reduced motion).
    const beyondPhotos = resources.beyond.photos;
    if (beyondPhotos !== null) {
      if (beyondPhotos.status === "idle" && resources.doorSwing.values().some((angle) => angle > 0.01)) {
        beyondPhotos.load(quality, () => { invalidate(); });
      }
      const fading = beyondPhotos.step(hallFrameStep(delta, !beyondFading.current), prefersReducedMotion);
      beyondFading.current = fading;
      moving = moving || fading;
    }
    // The walls' detail follows the camera and this frame's cuts. Hold close-up
    // 2 mm tile streaming while the Living Threshold covers or dissolves so
    // texture uploads never contend with the arrival choreography.
    if (detail.enabled && !isThresholdActive(arrivalPhase)) {
      const result = detail.update({
        camera: state.camera, heightPx: state.gl.domElement.height, cuts: cutState.current,
        delta: hallFrameStep(delta, !detailActive.current), reducedMotion: prefersReducedMotion, renderer: detailRenderer,
      });
      detailActive.current = result.active;
      moving = moving || result.active;
      // The earliest look wanted wins (a pan's 150 ms over a retry's seconds).
      if (result.wakeMs !== null) detailWake.request(result.wakeMs);
    }
    // The relief's section follows each wall's cut (cut again only when it moves).
    resources.cutaway.profile.update(cutState.current, WALL_BODY_TOP);
    // The walls' bodies follow the cuts in their shader (hall-wall-body.ts).
    if (moving) invalidate();
  });

  return (
    <group ref={room} name="grand-hall" userData={HALL_USER_DATA}>
      {[...geometry.geometries].map(([key, part]) => {
        const material = resources.materials.get(key);
        if (material === undefined) return null;
        return <mesh key={key} name={`grand-hall-${key}`} geometry={part} material={material} frustumCulled={false} receiveShadow={sun !== null} raycast={hallRaycast(key)} />;
      })}
      {[...walls.geometries].map(([key, part]) => {
        const material = resources.materials.get(key);
        if (material === undefined) return null;
        return <mesh key={`walls-${key}`} name={`grand-hall-walls-${key}`} geometry={part} material={material} frustumCulled={false} receiveShadow={sun !== null} raycast={hallRaycast(key)} />;
      })}
      {resources.casters !== null && (
        <group name="grand-hall-sun-casters">
          {hallSunCasterParts({
            room: geometry.geometries, walls: walls.geometries, doors: doors.geometries, body: resources.cutaway.bodyCasters,
          }).map(({ key, geometry: part, glazed }, index) => (
            <mesh
              key={`caster-${String(index)}-${key}`}
              geometry={part}
              material={glazed ? resources.casters?.glazed : resources.casters?.solid}
              layers={HALL_SUN_CASTER_LAYER}
              castShadow
              frustumCulled={false}
              raycast={() => undefined}
            />
          ))}
        </group>
      )}
      {[...doors.geometries].map(([key, part]) => {
        const material = resources.doorMaterials.get(key);
        if (material === undefined) return null;
        return <mesh key={`doors-${key}`} name={`grand-hall-doors-${key}`} geometry={part} material={material} frustumCulled={false} receiveShadow={sun !== null} raycast={doorRaycast} />;
      })}
      <group ref={chandelierGroup} name="grand-hall-chandeliers" visible={false}>
        {[...chandeliers.geometries].map(([key, part]) => (
          <mesh key={key} name={`chandelier-${key}`} geometry={part} material={resources.chandelierMaterials.get(key)} />
        ))}
      </group>
      {glass !== null && (
        <mesh
          ref={panes}
          name="grand-hall-glazing-panes"
          geometry={glazingPanes()}
          material={glass.material}
          frustumCulled={false}
          raycast={() => undefined}
        />
      )}
      <mesh name="grand-hall-plinth" geometry={resources.cutaway.plinth} material={resources.cutaway.materials.plinth} />
      <mesh name="grand-hall-wall-body" geometry={resources.cutaway.body} material={resources.cutaway.materials.body} raycast={() => undefined} />
      {sectionCap !== null && (
        <mesh name="grand-hall-section-cap" geometry={sectionCap} material={resources.cutaway.materials.cap} frustumCulled={false} raycast={() => undefined} />
      )}
      {resources.cutaway.coping !== null && (
        <mesh name="grand-hall-coping" geometry={resources.cutaway.coping.geometry} material={resources.cutaway.coping.material} raycast={() => undefined} />
      )}
      {resources.beyond.floors !== null && (
        <mesh name="grand-hall-beyond-floors" geometry={beyondGeometry().floors} material={resources.beyond.floors} renderOrder={BEYOND_ORDER.floors} raycast={() => undefined} />
      )}
      {resources.beyond.solids !== null && (
        <mesh name="grand-hall-beyond-solids" geometry={beyondGeometry().solids} material={resources.beyond.solids} renderOrder={BEYOND_ORDER.solids} raycast={() => undefined} />
      )}
      {resources.beyond.pools !== null && (
        <mesh name="grand-hall-beyond-pools" geometry={beyondGeometry().pools} material={resources.beyond.pools} renderOrder={BEYOND_ORDER.pools} raycast={() => undefined} />
      )}
      {resources.beyond.card !== null && cardGeometry !== null && (
        <mesh name="grand-hall-first-floor-card" geometry={cardGeometry} material={resources.beyond.card} raycast={() => undefined} />
      )}
      {[...thresholds.geometries].map(([key, part]) => {
        const material = resources.materials.get(key);
        if (material === undefined) return null;
        return <mesh key={`thresholds-${key}`} name="grand-hall-thresholds" geometry={part} material={material} frustumCulled={false} receiveShadow={sun !== null} raycast={hallRaycast(key)} />;
      })}
    </group>
  );
}
