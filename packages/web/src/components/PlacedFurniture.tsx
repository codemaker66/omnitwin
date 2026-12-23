import { memo, useEffect, useRef, useState, useCallback, useMemo } from "react";
import { plannerFeatureEnabled } from "../lib/planner-features.js";
import { useCaptionPresenceStore } from "../stores/caption-presence-store.js";
import { useFrame, useThree } from "@react-three/fiber";
import {
  CanvasTexture,
  DoubleSide,
  Group,
  LinearFilter,
  MeshBasicMaterial,
  SRGBColorSpace,
} from "three";
import type { PlannerRoomDimensions } from "../lib/room-floor.js";
import { usePlacementStore } from "../stores/placement-store.js";
import { useSelectionStore } from "../stores/selection-store.js";
import { useBookmarkStore } from "../stores/bookmark-store.js";
import { useRoomDimensionsStore } from "../stores/room-dimensions-store.js";
import { useLayoutTimelinePreviewStore } from "../stores/layout-timeline-preview-store.js";
import { TimelinePreviewFurniture } from "./editor/TimelinePreviewFurniture.js";
import { SAVED_LAYOUT_FURNITURE_GROUP } from "../lib/layout-timeline-capture.js";
import { useCockpitStore } from "../stores/cockpit-store.js";
import { useFurnitureInspectionStore } from "../stores/furniture-inspection-store.js";
import { useRetainedTexture } from "../hooks/use-retained-texture.js";
import { RetainedTextureCache, canvasFontGeneration } from "../lib/retained-texture-cache.js";
import { getCatalogueItem } from "../lib/catalogue.js";
import type { CatalogueItem } from "../lib/catalogue.js";
import { normalizeFurnitureScale } from "../lib/furniture-scale.js";
import { countLabel } from "../lib/count-label.js";
import {
  appliedTableLinenStyle,
  isDiningTableItem,
} from "../lib/furniture-semantics.js";
import { toRenderSpace } from "../constants/scale.js";
import { DRAWN_BY_STAND_IN, NOT_MEASURED, SELECTION_PICK_IGNORED } from "../lib/raycast-gate.js";
import { FurnitureProxy } from "./FurnitureProxy.js";
import { InstancedFurnitureLayer } from "./editor/InstancedFurnitureLayer.js";
import { drawnRotationY } from "./meshes/crafted/crafted-turn.js";
import { craftedSeenGeometries } from "./meshes/crafted/crafted-registry.js";
import { isCraftedFurnitureSlug } from "../lib/crafted-furniture.js";
import { FurnitureSelectionOutlines } from "./editor/FurnitureSelectionOutlines.js";
import { TableClothMesh } from "./meshes/TableClothMesh.js";
import { AnimatedTableCloth } from "./meshes/AnimatedTableCloth.js";
import { TableSettingMesh } from "./meshes/TableSettingMesh.js";
import {
  TableSettingResourcesContext,
  useOwnedTableSettingResources,
} from "./meshes/table-setting-resources.js";
import { sectionClipPlanes } from "./SectionPlane.js";
import { ConstraintViolationSkin } from "./ConstraintViolationSkin.js";
import {
  createGroupMemberIdsLookup,
  createPlacementOverlapIndex,
  getGroupMemberIds,
  getPlacementViolations,
  hasPlacementViolation,
} from "../lib/placement.js";
import type { PlacedItem } from "../lib/placement.js";
import { newlyClothedIds } from "../lib/newly-clothed.js";
import {
  TABLE_CLOTH_COLORS,
  isSceneFurniturePlacement,
  tableGroupedChairCounts,
} from "../lib/table-dressing.js";

// ---------------------------------------------------------------------------
// PlacedFurniture — renders all placed furniture items with selection highlight
// ---------------------------------------------------------------------------

// Only annotation/constraint work is bounded by viewport or camera motion.
// Model geometry, materials and applied table dressing retain identical fidelity.
export const COMPACT_PLANNER_OVERLAY_MIN_VIEWPORT_WIDTH = 1100;
/**
 * How many constraint-warning skins the lean (mobile/tablet/camera-motion) path
 * may draw. One warning, spent on the item the planner is touching — silently
 * hiding an invalid layout on a phone is worse than a little clutter.
 *
 * Non-zero also re-enables the full violation sweep at the guard below; see the
 * note there before changing this.
 */
export const MAX_LEAN_CONSTRAINT_VIOLATION_SKINS: number = 1;

export function shouldLimitPlannerFurnitureOverlays(
  viewportWidth: number,
  cameraInteractionActive = false,
): boolean {
  return cameraInteractionActive || viewportWidth < COMPACT_PLANNER_OVERLAY_MIN_VIEWPORT_WIDTH;
}

export function visibleConstraintViolationIds(
  violatingIds: ReadonlySet<string>,
  selectedIds: ReadonlySet<string>,
  maxVisible: number,
): ReadonlySet<string> {
  if (maxVisible <= 0) return new Set<string>();
  if (violatingIds.size <= maxVisible) return violatingIds;

  const visible = new Set<string>();
  for (const id of selectedIds) {
    if (!violatingIds.has(id)) continue;
    visible.add(id);
    if (visible.size >= maxVisible) return visible;
  }
  for (const id of violatingIds) {
    visible.add(id);
    if (visible.size >= maxVisible) return visible;
  }
  return visible;
}

export interface PlannerFurnitureRenderPartition {
  readonly instancedItems: readonly PlacedItem[];
  readonly instancedIds: ReadonlySet<string>;
}

/** Keep the inspected hierarchy out of the detailed instanced batch. */
export function plannerFurnitureRenderPartition(
  placedItems: readonly PlacedItem[],
  inspectedPlacedItemId: string | null,
): PlannerFurnitureRenderPartition {
  const instancedItems: PlacedItem[] = [];
  const instancedIds = new Set<string>();
  for (const placed of placedItems) {
    if (placed.id === inspectedPlacedItemId) continue;
    const item = getCatalogueItem(placed.catalogueItemId);
    // Keep a legacy applicator row in editor/save state, but exclude it from
    // every visual batch. It represents an action on a table, not furniture.
    if (!isSceneFurniturePlacement(placed)) continue;
    if (item !== undefined) {
      instancedItems.push(placed);
      instancedIds.add(placed.id);
    }
  }
  return { instancedItems, instancedIds };
}

export function shouldRenderIndividualFurnitureModel(options: {
  readonly inspected: boolean;
  readonly instanced: boolean;
  readonly instancingFailed: boolean;
}): boolean {
  return options.inspected || !options.instanced || options.instancingFailed;
}

export const EMPTY_VIOLATION_IDS: ReadonlySet<string> = new Set<string>();

/**
 * Which items the placement sweep still examines. On the lean path (small
 * viewport, or any camera motion) that is only what the planner is touching:
 * the full sweep still visits the whole layout while the cap discards all but
 * one result anyway.
 */
export function leanSweepCandidates(
  placedItems: readonly PlacedItem[],
  selectedIds: ReadonlySet<string>,
  leanRendering: boolean,
): readonly PlacedItem[] {
  if (!leanRendering) {
    return placedItems.every(isSceneFurniturePlacement)
      ? placedItems
      : placedItems.filter(isSceneFurniturePlacement);
  }
  return placedItems.filter(
    (placed) => selectedIds.has(placed.id) && isSceneFurniturePlacement(placed),
  );
}

/** Whether one scene-furniture candidate violates a placement rule. */
type PlacementViolationVerdict = (placed: PlacedItem, item: CatalogueItem) => boolean;

/**
 * Up to this many candidates, scanning the layout once per candidate is
 * cheaper than building the sweep index: measured break-even is three
 * candidates for 88–1,287-item banquet and theatre layouts. The lean path
 * usually sweeps the single selected item.
 */
export const DIRECT_VIOLATION_SCAN_MAX_CANDIDATES = 2;

/** O(n) per candidate: the group scan and every other item. */
function directViolationVerdict(
  allItems: readonly PlacedItem[],
  roomDims: PlannerRoomDimensions,
): PlacementViolationVerdict {
  return (placed, item) => getPlacementViolations(
    placed.x,
    placed.z,
    item,
    placed.rotationY,
    allItems,
    getGroupMemberIds(placed.id, allItems),
    placed.y,
    roomDims,
    placed.scale,
  ).length > 0;
}

/**
 * O(n) once, then each candidate visits only the furniture its footprint can
 * reach — the same rules and verdicts as the direct scan.
 */
function indexedViolationVerdict(
  allItems: readonly PlacedItem[],
  roomDims: PlannerRoomDimensions,
): PlacementViolationVerdict {
  const overlapIndex = createPlacementOverlapIndex(allItems);
  const groupMemberIds = createGroupMemberIdsLookup(allItems);
  return (placed, item) => hasPlacementViolation(
    placed.x,
    placed.z,
    item,
    placed.rotationY,
    overlapIndex,
    groupMemberIds(placed.id),
    placed.y,
    roomDims,
    placed.scale,
  );
}

/**
 * Ids among `candidates` that violate placement rules. Candidates are always
 * tested against the FULL item list: narrowing the outer loop is what makes the
 * lean path cheap, narrowing `allItems` would make it wrong — an item would
 * stop colliding with the furniture that is not selected.
 */
export function placementViolationIds(
  candidates: readonly PlacedItem[],
  allItems: readonly PlacedItem[],
  roomDims: PlannerRoomDimensions,
): ReadonlySet<string> {
  const ids = new Set<string>();
  if (candidates.length === 0) return ids;
  const violates = candidates.length <= DIRECT_VIOLATION_SCAN_MAX_CANDIDATES
    ? directViolationVerdict(allItems, roomDims)
    : indexedViolationVerdict(allItems, roomDims);
  for (const placed of candidates) {
    if (!isSceneFurniturePlacement(placed)) continue;
    const item = getCatalogueItem(placed.catalogueItemId);
    if (item === undefined) continue;
    if (violates(placed, item)) ids.add(placed.id);
  }
  return ids;
}

/**
 * The pick proxy of a piece InstancedFurnitureLayer draws: the layer's meshes
 * take no raycast, so this hidden box is what a click on the piece meets, and a
 * tape lands on it as a pick does (lib/measure-pick). The box is a little
 * larger than the piece (selectionBoxArgs: 2.5 cm each side and above), so a
 * tape on a top lands 2.5 cm above it.
 */
const PICK_PROXY_FOR_AN_INSTANCED_PIECE = { [DRAWN_BY_STAND_IN]: true };
/**
 * Beside its own drawn model, or beside its tape surface, the proxy stands in
 * for nothing: the model, or the surface, takes the tape.
 */
const PICK_PROXY_BESIDE_ITS_MODEL = {};

/**
 * A round piece's box stands about its circle, 0.41 m clear of a 6 ft round's
 * rim at its corners, and a cloth, a poseur's cover with its flares down the
 * legs, a bare round's legs are nothing like it. So a round crafted piece the
 * instanced layer draws is met by the tape on the very geometry it is drawn
 * with (craftedSeenGeometries), hidden and turned and scaled as it is drawn,
 * and the box takes no tape: a click lands on what is drawn there, or goes
 * past to what lies beyond. The selection pick passes it by.
 */
const TAPE_SURFACE_USER_DATA = { [DRAWN_BY_STAND_IN]: true, [SELECTION_PICK_IGNORED]: true };
/** Front faces only, as every crafted material is drawn: a click meets what a person sees. */
const TAPE_SURFACE_MATERIAL = new MeshBasicMaterial();

function metOnItsDrawing(item: Pick<CatalogueItem, "tableShape" | "slug">): boolean {
  return item.tableShape === "round" && isCraftedFurnitureSlug(item.slug);
}

function pickProxyUserData(renderModel: boolean, item: Pick<CatalogueItem, "tableShape" | "slug">): Readonly<Record<string, boolean>> {
  return renderModel || metOnItsDrawing(item) ? PICK_PROXY_BESIDE_ITS_MODEL : PICK_PROXY_FOR_AN_INSTANCED_PIECE;
}

/** How far a pick proxy stands round its piece and above it, in metres. */
const PICK_PROXY_MARGIN = 0.025;

function selectionBoxArgs(
  item: { width: number; height: number; depth: number },
  scale: number,
): [number, number, number] {
  return [
    toRenderSpace(item.width) * scale + 2 * PICK_PROXY_MARGIN,
    item.height * scale + 2 * PICK_PROXY_MARGIN,
    toRenderSpace(item.depth) * scale + 2 * PICK_PROXY_MARGIN,
  ];
}

function fitCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  basePx: number,
  minPx: number,
  weight = 880,
): number {
  let size = basePx;
  while (size > minPx) {
    ctx.font = `${String(weight)} ${String(size)}px Inter, Arial, sans-serif`;
    if (ctx.measureText(text).width <= maxWidth) return size;
    size -= 4;
  }
  ctx.font = `${String(weight)} ${String(minPx)}px Inter, Arial, sans-serif`;
  return minPx;
}

interface NameplateTextureOptions {
  readonly cameraEnabled: boolean;
  /** Chairs grouped with the plate's table; a plate without one names only its label. */
  readonly groupedSeatCount?: number;
}

/** A plate is no surface in the room: the measuring tools pass through it (lib/measure-pick). */
const NAMEPLATE_USER_DATA = { [NOT_MEASURED]: true };

/** No plate is wider than this, in metres, so it never covers the layout it names. */
export const NAMEPLATE_MAX_WIDTH_M = 2.4;
/** A plate's lower edge stands this far above the top of its piece, in metres. */
export const NAMEPLATE_CLEARANCE_M = 0.9;
/** The widest plate's texture; narrower plates keep its pixels per metre. */
const NAMEPLATE_CANVAS_MAX_WIDTH = 1024;
const NAMEPLATE_CANVAS_HEIGHT = 176;
const NAMEPLATE_PADDING_PX = 60;
const NAMEPLATE_TEXT_PX = 96;
const NAMEPLATE_MIN_TEXT_PX = 64;
const NAMEPLATE_TEXT_WEIGHT = 760;

/**
 * Nameplates unmount and return with camera gestures and the compact overlay
 * budget. Sharing each texture (at most 1024×176, about 0.7 MB on the GPU) by
 * its pixel inputs, and keeping it briefly after the last plate unmounts,
 * stops every return from redrawing and re-uploading it. The idle window
 * covers a gesture and its settle; the cap bounds what waits unused.
 */
export const nameplateTextures = new RetainedTextureCache<CanvasTexture>({
  idleMs: 5_000,
  maxIdle: 64,
});

function nameplateLabel(label: string): string {
  return label.trim().slice(0, 80);
}

function nameplateSeatSuffix(groupedSeatCount: number | undefined): string {
  return groupedSeatCount !== undefined && groupedSeatCount > 0
    ? ` · ${countLabel(groupedSeatCount, "seat")}`
    : "";
}

/** The plate's one line: "Table 4 · 10 seats", or the label alone without grouped seats. */
export function nameplateText(label: string, groupedSeatCount?: number): string {
  return `${nameplateLabel(label)}${nameplateSeatSuffix(groupedSeatCount)}`;
}

/** Every input createNameplateTexture reads, plus the fonts its text is drawn in. */
export function nameplateTextureKey(
  label: string,
  options: NameplateTextureOptions,
): string {
  return JSON.stringify([
    nameplateLabel(label),
    options.groupedSeatCount ?? null,
    options.cameraEnabled,
    canvasFontGeneration(),
  ]);
}

/**
 * The plate in metres, [width, height]: the texture's aspect, with the widest
 * texture at NAMEPLATE_MAX_WIDTH_M, so every plate shares one text size.
 */
export function nameplatePlaneSize(
  canvasWidth: number,
  canvasHeight: number,
): readonly [number, number] {
  if (canvasWidth <= 0) return [0, 0];
  const width = Math.min(
    NAMEPLATE_MAX_WIDTH_M,
    (canvasWidth / NAMEPLATE_CANVAS_MAX_WIDTH) * NAMEPLATE_MAX_WIDTH_M,
  );
  return [width, (width * canvasHeight) / canvasWidth];
}

/** The line that fits: a label too long even at the smallest size shortens, its seat count kept. */
function fittedNameplateLine(
  ctx: CanvasRenderingContext2D,
  label: string,
  groupedSeatCount: number | undefined,
  maxWidth: number,
): string {
  const full = nameplateText(label, groupedSeatCount);
  if (ctx.measureText(full).width <= maxWidth) return full;
  const display = nameplateLabel(label);
  const suffix = nameplateSeatSuffix(groupedSeatCount);
  for (let end = display.length - 1; end > 0; end -= 1) {
    const line = `${display.slice(0, end).trimEnd()}…${suffix}`;
    if (ctx.measureText(line).width <= maxWidth) return line;
  }
  return `…${suffix}`;
}

function createNameplateTexture(
  label: string,
  options: NameplateTextureOptions,
): CanvasTexture | null {
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = NAMEPLATE_CANVAS_MAX_WIDTH;
  canvas.height = NAMEPLATE_CANVAS_HEIGHT;
  const ctx = canvas.getContext("2d");
  if (ctx === null) return null;

  const maxLineWidth = NAMEPLATE_CANVAS_MAX_WIDTH - NAMEPLATE_PADDING_PX * 2;
  const textPx = fitCanvasText(
    ctx,
    nameplateText(label, options.groupedSeatCount),
    maxLineWidth,
    NAMEPLATE_TEXT_PX,
    NAMEPLATE_MIN_TEXT_PX,
    NAMEPLATE_TEXT_WEIGHT,
  );
  const line = fittedNameplateLine(ctx, label, options.groupedSeatCount, maxLineWidth);
  // The plate hugs its line, no narrower than a pill. Resizing the canvas
  // resets the context, so the font is set again before drawing.
  canvas.width = Math.ceil(Math.min(
    NAMEPLATE_CANVAS_MAX_WIDTH,
    Math.max(NAMEPLATE_CANVAS_HEIGHT * 2, ctx.measureText(line).width + NAMEPLATE_PADDING_PX * 2),
  ));
  const { width, height } = canvas;
  // The rim sits at the canvas edge, so the plane's lower edge is the plate's.
  const inset = 3;
  const radius = (height - inset * 2) / 2;

  ctx.clearRect(0, 0, width, height);
  const bg = ctx.createLinearGradient(0, 0, width, height);
  bg.addColorStop(0, "rgba(10, 10, 9, 0.97)");
  bg.addColorStop(0.52, "rgba(24, 21, 17, 0.95)");
  bg.addColorStop(1, "rgba(8, 8, 7, 0.97)");
  ctx.fillStyle = bg;
  roundedRect(ctx, inset, inset, width - inset * 2, height - inset * 2, radius);
  ctx.fill();

  const rim = ctx.createLinearGradient(0, 0, width, height);
  rim.addColorStop(0, options.cameraEnabled ? "rgba(151, 230, 255, 0.96)" : "rgba(255, 229, 142, 1)");
  rim.addColorStop(0.5, options.cameraEnabled ? "rgba(76, 205, 255, 0.62)" : "rgba(151, 105, 30, 0.72)");
  rim.addColorStop(1, options.cameraEnabled ? "rgba(151, 230, 255, 0.96)" : "rgba(255, 226, 134, 1)");
  ctx.strokeStyle = rim;
  ctx.lineWidth = 5;
  roundedRect(ctx, inset, inset, width - inset * 2, height - inset * 2, radius);
  ctx.stroke();

  ctx.font = `${String(NAMEPLATE_TEXT_WEIGHT)} ${String(textPx)}px Inter, Arial, sans-serif`;
  ctx.fillStyle = "#fff3d2";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(line, width / 2, height / 2);

  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.minFilter = LinearFilter;
  texture.magFilter = LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

function roundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + width - radius, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + radius);
  ctx.lineTo(x + width, y + height - radius);
  ctx.quadraticCurveTo(x + width, y + height, x + width - radius, y + height);
  ctx.lineTo(x + radius, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

/**
 * The selected piece that carries the one selection nameplate, or null.
 *
 * The selection store holds a plain set, with no primary or last-selected
 * member, so the rule reads the selection's shape. It must be one unit: a
 * single piece, or pieces that all share one group (the outliner selects a
 * table with its seats). The plate goes on that unit's one table, or else
 * on its one piece that is not a chair. Chairs never carry it, and separate
 * pieces (Shift-clicks, a marquee over several tables) name nothing, because
 * nothing says which of them is meant.
 */
export function primaryNameplateId(
  selectedIds: ReadonlySet<string>,
  placedItems: readonly PlacedItem[],
): string | null {
  if (selectedIds.size === 0) return null;
  let unitGroupId: string | null | undefined;
  let table: string | null = null;
  let tables = 0;
  let piece: string | null = null;
  let pieces = 0;
  for (const placed of placedItems) {
    if (!selectedIds.has(placed.id) || !isSceneFurniturePlacement(placed)) continue;
    if (unitGroupId === undefined) unitGroupId = placed.groupId;
    else if (placed.groupId === null || placed.groupId !== unitGroupId) return null;
    const category = getCatalogueItem(placed.catalogueItemId)?.category;
    if (category === undefined || category === "chair") continue;
    if (category === "table") {
      table = placed.id;
      tables += 1;
    } else {
      piece = placed.id;
      pieces += 1;
    }
  }
  if (tables === 1) return table;
  return tables === 0 && pieces === 1 ? piece : null;
}

function FurnitureNamePlate({
  label,
  item,
  position,
  rotationY,
  cameraEnabled,
  groupedSeatCount,
  scale,
}: {
  readonly label: string;
  readonly item: CatalogueItem;
  readonly position: readonly [number, number, number];
  readonly rotationY: number;
  readonly cameraEnabled: boolean;
  readonly groupedSeatCount?: number;
  readonly scale?: number;
}): React.ReactElement | null {
  const groupRef = useRef<Group>(null);
  const { camera } = useThree();
  // Only a table counts seats: a chair's grouped count is its neighbours.
  const textureOptions: NameplateTextureOptions = {
    cameraEnabled,
    groupedSeatCount: item.category === "table" ? groupedSeatCount : undefined,
  };
  const texture = useRetainedTexture(
    nameplateTextures,
    nameplateTextureKey(label, textureOptions),
    () => createNameplateTexture(label, textureOptions),
  );

  useFrame(() => {
    if (groupRef.current !== null) {
      groupRef.current.lookAt(camera.position);
    }
  });

  if (texture === null) return null;

  const [width, height] = nameplatePlaneSize(texture.image.width, texture.image.height);

  // The group turns to the camera about the plate's lower edge, which stays
  // NAMEPLATE_CLEARANCE_M above the piece however far the plate tilts. It is
  // drawn over everything and is no surface in the room: a tape passes it.
  return (
    <group
      ref={groupRef}
      name="item-nameplate"
      userData={NAMEPLATE_USER_DATA}
      position={[position[0], position[1] + furnitureNamePlateYOffset(item, scale), position[2]]}
      rotation={[0, rotationY, 0]}
    >
      <mesh position={[0, height / 2, 0]} renderOrder={cameraEnabled ? 21 : 20}>
        <planeGeometry args={[width, height]} />
        <meshBasicMaterial
          map={texture}
          side={DoubleSide}
          transparent
          opacity={cameraEnabled ? 1 : 0.96}
          depthTest={false}
          depthWrite={false}
          clippingPlanes={sectionClipPlanes}
        />
      </mesh>
    </group>
  );
}

function CameraReferenceGlow({
  item,
  position,
  active,
  scale,
}: {
  readonly item: CatalogueItem;
  readonly position: readonly [number, number, number];
  readonly active: boolean;
  readonly scale?: number;
}): React.ReactElement {
  const resolvedScale = normalizeFurnitureScale(scale);
  const radius = cameraReferenceGlowRadius(item, resolvedScale);
  return (
    <group name="camera-reference-glow" position={position}>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.035, 0]} renderOrder={7}>
        <torusGeometry args={[radius, active ? 0.035 : 0.024, 12, 72]} />
        <meshBasicMaterial
          color={active ? "#ffe28a" : "#c9a84c"}
          transparent
          opacity={active ? 0.86 : 0.48}
          depthTest={false}
          depthWrite={false}
          clippingPlanes={sectionClipPlanes}
        />
      </mesh>
      <pointLight
        color="#f2c75e"
        intensity={active ? 0.72 : 0.34}
        distance={2.8 * resolvedScale}
        decay={2}
        position={[0, Math.max(0.5, item.height * resolvedScale + 0.35), 0]}
      />
    </group>
  );
}

/** Height of a plate's lower edge above the piece's base: its scaled top plus the clearance. */
export function furnitureNamePlateYOffset(
  item: Pick<CatalogueItem, "height">,
  scale?: number,
): number {
  return item.height * normalizeFurnitureScale(scale) + NAMEPLATE_CLEARANCE_M;
}

export function cameraReferenceGlowRadius(
  item: Pick<CatalogueItem, "width" | "depth">,
  scale?: number,
): number {
  return Math.max(toRenderSpace(item.width), toRenderSpace(item.depth))
    * normalizeFurnitureScale(scale)
    * 0.66;
}

// ---------------------------------------------------------------------------
// Per-item child wrapped in React.memo. Punch list #15: previously the parent
// .map() reconstructed all N JSX subtrees on every store update because the
// parent component itself re-rendered. Zustand preserves object identity for
// unchanged items in `placedItems.map((item) => item.id === id ? {...} : item)`,
// so memo's default shallow prop comparison correctly skips ~(N-1) of N
// children when one item changes. selectionBoxArgs is wrapped in useMemo so
// the BoxGeometry's `args` reference stays stable across re-renders within a
// single child — without it, R3F would dispose and reallocate the GPU buffer
// on every drag frame for every selected item.
// ---------------------------------------------------------------------------

interface PlacedFurnitureItemProps {
  readonly placed: PlacedItem;
  readonly isSelected: boolean;
  readonly isAnimating: boolean;
  readonly hasCameraReference: boolean;
  readonly isActiveCameraReference: boolean;
  readonly hasConstraintViolation: boolean;
  readonly tableSettingCount?: number;
  /**
   * When false, the model is drawn by InstancedFurnitureLayer and this item
   * renders only an invisible pick proxy (so selection/drag stay unchanged).
   */
  readonly renderModel: boolean;
  /** Whether this piece shows its camera-facing nameplate: the primary selection's, or a camera reference's. */
  readonly renderNamePlate: boolean;
  readonly generatedInspectionActive: boolean;
  readonly generatedExplodeProgress: number;
  readonly generatedSelectedPartId: string | null;
  readonly onGeneratedPartSelect: (partId: string) => void;
  readonly onAnimationComplete: (id: string) => void;
}

const PlacedFurnitureItem = memo(function PlacedFurnitureItem({
  placed,
  isSelected,
  isAnimating,
  hasCameraReference,
  isActiveCameraReference,
  hasConstraintViolation,
  tableSettingCount,
  renderModel,
  renderNamePlate,
  generatedInspectionActive,
  generatedExplodeProgress,
  generatedSelectedPartId,
  onGeneratedPartSelect,
  onAnimationComplete,
}: PlacedFurnitureItemProps): React.ReactElement | null {
  const catalogueItem = getCatalogueItem(placed.catalogueItemId);
  const presentationScale = normalizeFurnitureScale(placed.scale);

  // useMemo MUST be called before any early return so the hook order is
  // stable across renders (rules-of-hooks). When catalogueItem is undefined
  // the tuple is unused; the early return below short-circuits the render.
  const memoizedSelectionArgs = useMemo(
    (): [number, number, number] => (
      catalogueItem !== undefined
        ? selectionBoxArgs(catalogueItem, presentationScale)
        : [0, 0, 0]
    ),
    [catalogueItem, presentationScale],
  );
  const tapeSurface = useMemo(
    () => (catalogueItem !== undefined && !renderModel && metOnItsDrawing(catalogueItem)
      ? craftedSeenGeometries({ slug: catalogueItem.slug, width: catalogueItem.width, depth: catalogueItem.depth, height: catalogueItem.height })
      : null),
    [catalogueItem, renderModel],
  );

  if (
    catalogueItem === undefined
    || !isSceneFurniturePlacement(placed)
  ) return null;

  const appliedClothStyle = appliedTableLinenStyle(catalogueItem, placed);
  const clothColor = TABLE_CLOTH_COLORS[appliedClothStyle ?? "black"];
  const hasDinnerSetting = placed.tableSetting === "dinner" && isDiningTableItem(catalogueItem);
  const displayLabel = (placed.label ?? "").trim();
  const itemPosition = [placed.x, placed.y, placed.z] as const;

  return (
    <group name={`furniture-${placed.id}`}>
      {/* Table always visible — cloth drapes over it */}
      {renderModel ? (
        <FurnitureProxy
          item={catalogueItem}
          position={[placed.x, placed.y, placed.z]}
          rotationY={drawnRotationY(placed)}
          scale={presentationScale}
          name={`furniture-${placed.id}-mesh`}
          generatedExplodeProgress={generatedInspectionActive ? generatedExplodeProgress : 0}
          generatedSelectedPartId={generatedInspectionActive ? generatedSelectedPartId : null}
          onGeneratedPartSelect={generatedInspectionActive ? onGeneratedPartSelect : undefined}
        />
      ) : null}
      {(!renderModel || isSelected) && (
        // Keep instanced picking and the selected model's former box hit area.
        // The raycaster hits invisible meshes, and
        // its neutral name lets findFurnitureItemId resolve to the parent
        // `furniture-{id}` group exactly as the real model did.
        <mesh
          name="item-pick-proxy"
          position={[
            placed.x,
            placed.y + (catalogueItem.height * presentationScale) / 2,
            placed.z,
          ]}
          rotation={[0, placed.rotationY, 0]}
          visible={false}
          userData={pickProxyUserData(renderModel, catalogueItem)}
        >
          <boxGeometry args={memoizedSelectionArgs} />
          <meshBasicMaterial />
        </mesh>
      )}
      {tapeSurface !== null && (
        <group
          name="item-tape-surface"
          position={[placed.x, placed.y, placed.z]}
          rotation={[0, drawnRotationY(placed), 0]}
          scale={presentationScale}
          visible={false}
          userData={TAPE_SURFACE_USER_DATA}
        >
          {tapeSurface.map((geometry) => <mesh key={geometry.uuid} geometry={geometry} material={TAPE_SURFACE_MATERIAL} />)}
        </group>
      )}

      {hasCameraReference && (
        <CameraReferenceGlow
          item={catalogueItem}
          position={itemPosition}
          active={isActiveCameraReference}
          scale={presentationScale}
        />
      )}

      {/* Animated unfurl for newly clothed tables, turned as the table is drawn (crafted-turn) */}
      {appliedClothStyle !== null && isAnimating && (
        <group
          position={[placed.x, placed.y, placed.z]}
          rotation={[0, drawnRotationY(placed), 0]}
          scale={presentationScale}
        >
          <AnimatedTableCloth
            tableItem={catalogueItem}
            colorOverride={clothColor}
            onComplete={() => { onAnimationComplete(placed.id); }}
          />
        </group>
      )}

      {/* Static cloth for settled tables */}
      {appliedClothStyle !== null && !isAnimating && (
        <group
          position={[placed.x, placed.y, placed.z]}
          rotation={[0, drawnRotationY(placed), 0]}
          scale={presentationScale}
        >
          <TableClothMesh tableItem={catalogueItem} colorOverride={clothColor} />
        </group>
      )}

      {hasDinnerSetting && (
        <group
          position={[placed.x, placed.y, placed.z]}
          rotation={[0, placed.rotationY, 0]}
          scale={presentationScale}
        >
          <TableSettingMesh tableItem={catalogueItem} settingsCount={tableSettingCount} />
        </group>
      )}

      {renderNamePlate && displayLabel.length > 0 && (
        <FurnitureNamePlate
          label={displayLabel}
          item={catalogueItem}
          position={itemPosition}
          rotationY={placed.rotationY}
          cameraEnabled={hasCameraReference}
          groupedSeatCount={tableSettingCount}
          scale={presentationScale}
        />
      )}

      {hasConstraintViolation && (
        <group position={[placed.x, 0, placed.z]} rotation={[0, placed.rotationY, 0]}>
          <ConstraintViolationSkin
            item={catalogueItem}
            y={placed.y}
            scale={presentationScale}
          />
        </group>
      )}
    </group>
  );
});

export function PlacedFurniture(): React.ReactElement {
  const { invalidate, size } = useThree();
  // C2 Run of Show: while a phase preview holds the stage, the SAVED plan
  // rests and the frozen keyframe renders instead. This mount lives here
  // (not PlannerScene) deliberately — the scene file is the walk-mode
  // lane's surface (docs/handoffs/COMMAND-CENTRE-LANES.md).
  const timelinePreviewMode = useLayoutTimelinePreviewStore((state) => state.mode);
  const placedItems = usePlacementStore((s) => s.placedItems);
  const selectedIds = useSelectionStore((s) => s.selectedIds);
  const marqueeActive = useSelectionStore((s) => s.marqueeActive);
  const bookmarks = useBookmarkStore((s) => s.bookmarks);
  const activeReferenceId = useBookmarkStore((s) => s.activeReferenceId);
  const roomDims = useRoomDimensionsStore((s) => s.dimensions);
  const cameraInteractionActive = useCockpitStore((s) => s.cameraInteractionActive);
  const inspectedPlacedItemId = useFurnitureInspectionStore(
    (state) => state.inspectedPlacedItemId,
  );
  const generatedSelectedPartId = useFurnitureInspectionStore(
    (state) => state.selectedGeneratedPartId,
  );
  const generatedExplodeProgress = useFurnitureInspectionStore(
    (state) => state.explodeProgress,
  );
  const closeInspection = useFurnitureInspectionStore((state) => state.closeInspection);
  const selectGeneratedPart = useFurnitureInspectionStore(
    (state) => state.selectGeneratedPart,
  );
  const limitFurnitureOverlays = shouldLimitPlannerFurnitureOverlays(size.width, cameraInteractionActive);
  const [failedInstancedVariantIds, setFailedInstancedVariantIds] =
    useState<ReadonlySet<string>>(new Set());
  const handleFailedVariantIdsChange = useCallback((ids: ReadonlySet<string>): void => {
    setFailedInstancedVariantIds(ids);
  }, []);
  // One geometry and material per cover part for every dressed table, created
  // here once and disposed with the layout.
  const tableSettingResources = useOwnedTableSettingResources(1);

  useEffect(() => {
    if (inspectedPlacedItemId === null) return;
    const stillPlaced = placedItems.some(
      (placed) => placed.id === inspectedPlacedItemId && isSceneFurniturePlacement(placed),
    );
    if (!stillPlaced || !selectedIds.has(inspectedPlacedItemId)) closeInspection();
  }, [closeInspection, inspectedPlacedItemId, placedItems, selectedIds]);

  // Track which items are currently animating their cloth unfurl
  const [animatingIds, setAnimatingIds] = useState<ReadonlySet<string>>(new Set());
  const prevItemsRef = useRef<readonly PlacedItem[] | null>(null);

  // A cloth drapes only when someone puts it on a piece already in the
  // layout (newlyClothedIds): never on the first render, nor for the ids a
  // save re-keys, an undo restores or a newly loaded layout brings.
  useEffect(() => {
    const newlyClothed = newlyClothedIds(prevItemsRef.current, placedItems);
    prevItemsRef.current = placedItems;
    if (newlyClothed.length === 0) return;
    setAnimatingIds((cur) => {
      const next = new Set(cur);
      for (const id of newlyClothed) next.add(id);
      return next;
    });
  }, [placedItems]);

  const handleAnimationComplete = useCallback((id: string) => {
    setAnimatingIds((prev) => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
    invalidate();
  }, [invalidate]);

  const cameraReferenceItemIds = useMemo(() => {
    const ids = new Set<string>();
    for (const bookmark of bookmarks) {
      const placedItemId = bookmark.reference?.placedItemId;
      if (bookmark.kind === "reference" && typeof placedItemId === "string" && placedItemId.length > 0) {
        ids.add(placedItemId);
      }
    }
    return ids;
  }, [bookmarks]);
  // One plate, for the piece in hand (primaryNameplateId), and none while a
  // marquee sweeps: a plate over every labelled table covers the very layout
  // it describes, and the layers list names every table. A camera reference
  // keeps its plate whenever the camera rests. While the new chrome's
  // caption is on screen it names the piece in hand, so that piece gets no
  // plate (T-671 slice 11′); where the caption steps aside, the plate is back.
  const captionShown = useCaptionPresenceStore((s) => s.shown);
  const primaryNameplateItemId = useMemo(
    () => primaryNameplateId(selectedIds, placedItems),
    [placedItems, selectedIds],
  );
  const canRenderNameplate = useCallback((placedId: string): boolean => (
    !cameraInteractionActive
    && (
      cameraReferenceItemIds.has(placedId)
      || (!captionShown && !marqueeActive && placedId === primaryNameplateItemId && plannerFeatureEnabled("roomCallouts"))
    )
  ), [cameraInteractionActive, cameraReferenceItemIds, captionShown, marqueeActive, primaryNameplateItemId]);

  const activeReferenceItemId = useMemo(() => {
    if (activeReferenceId === null) return null;
    const bookmark = bookmarks.find((candidate) => candidate.id === activeReferenceId);
    const placedItemId = bookmark?.reference?.placedItemId;
    return typeof placedItemId === "string" && placedItemId.length > 0 ? placedItemId : null;
  }, [activeReferenceId, bookmarks]);

  // Two memos, deliberately. The lean sweep has to react to selection changes;
  // the full sweep must NOT, or every desktop click would re-sweep the whole
  // layout. React has no conditional dependency array, so they are split and
  // each early-returns on the path it does not serve. The full sweep does
  // re-run on every drag frame (placedItems changes), which is why it is
  // indexed rather than O(n²).
  const fullConstraintViolationIds = useMemo(
    () => (limitFurnitureOverlays
      ? EMPTY_VIOLATION_IDS
      : placementViolationIds(placedItems, placedItems, roomDims)),
    [placedItems, roomDims, limitFurnitureOverlays],
  );
  const leanConstraintViolationIds = useMemo(
    () => (limitFurnitureOverlays && MAX_LEAN_CONSTRAINT_VIOLATION_SKINS > 0
      ? placementViolationIds(
        leanSweepCandidates(placedItems, selectedIds, true),
        placedItems,
        roomDims,
      )
      : EMPTY_VIOLATION_IDS),
    [placedItems, roomDims, selectedIds, limitFurnitureOverlays],
  );
  const constraintViolationIds = limitFurnitureOverlays
    ? leanConstraintViolationIds
    : fullConstraintViolationIds;
  const renderedConstraintViolationIds = useMemo(
    () => (
      limitFurnitureOverlays
        ? visibleConstraintViolationIds(
          constraintViolationIds,
          selectedIds,
          MAX_LEAN_CONSTRAINT_VIOLATION_SKINS,
        )
        : constraintViolationIds
    ),
    [constraintViolationIds, selectedIds, limitFurnitureOverlays],
  );

  const tableSettingCounts = useMemo(() => tableGroupedChairCounts(placedItems), [placedItems]);

  // Repeated procedural and imported models share detailed material batches.
  // Imported templates refresh the batch when their GLB finishes loading.
  const { instancedItems, instancedIds } = useMemo(
    () => plannerFurnitureRenderPartition(placedItems, inspectedPlacedItemId),
    [inspectedPlacedItemId, placedItems],
  );

  if (timelinePreviewMode !== "inactive") {
    return (
      <group name="timeline-preview-furniture">
        <TimelinePreviewFurniture />
      </group>
    );
  }

  return (
    <group name={SAVED_LAYOUT_FURNITURE_GROUP}>
    <group name="placed-furniture">
      <InstancedFurnitureLayer
        items={instancedItems}
        onFailedVariantIdsChange={handleFailedVariantIdsChange}
      />
      <TableSettingResourcesContext.Provider value={tableSettingResources}>
      {placedItems.map((placed) => (
        <PlacedFurnitureItem
          key={placed.id}
          placed={placed}
          isSelected={selectedIds.has(placed.id)}
          isAnimating={animatingIds.has(placed.id)}
          hasCameraReference={cameraReferenceItemIds.has(placed.id)}
          isActiveCameraReference={activeReferenceItemId === placed.id}
          hasConstraintViolation={renderedConstraintViolationIds.has(placed.id)}
          tableSettingCount={tableSettingCounts.get(placed.id)}
          renderNamePlate={canRenderNameplate(placed.id)}
          generatedInspectionActive={placed.id === inspectedPlacedItemId}
          generatedExplodeProgress={generatedExplodeProgress}
          generatedSelectedPartId={generatedSelectedPartId}
          onGeneratedPartSelect={selectGeneratedPart}
          onAnimationComplete={handleAnimationComplete}
          renderModel={
            shouldRenderIndividualFurnitureModel({
              inspected: placed.id === inspectedPlacedItemId,
              instanced: instancedIds.has(placed.id),
              instancingFailed: failedInstancedVariantIds.has(placed.catalogueItemId),
            })
          }
        />
      ))}
      </TableSettingResourcesContext.Provider>
      <FurnitureSelectionOutlines items={placedItems} selectedIds={selectedIds} />
    </group>
    </group>
  );
}
