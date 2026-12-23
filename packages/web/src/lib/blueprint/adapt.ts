import { CANONICAL_ASSETS, type CanonicalAsset } from "@omnitwin/types";
import type { EditorObject } from "../../stores/editor-store.js";
import type { Space } from "../../api/spaces.js";
import { toRealWorld, toRenderSpace } from "../../constants/scale.js";
import { computeBoundingBox, resolveRoomGeometry } from "../../data/room-geometries.js";
import { normalizeFurnitureScale } from "../furniture-scale.js";
import {
  effectiveTableLinenStyle,
  isFreestandingFloorEquipmentItem,
  isPassiveFreestandingAvFloorItem,
  isPoseurTableItem,
} from "../furniture-semantics.js";
import { isTableDressingApplicatorSlug } from "../table-dressing.js";
import { seatingCountsFromCatalogueIds } from "../seating-counts.js";
import type {
  BlueprintItem,
  BlueprintScene,
  EventType,
  ItemKind,
  Point,
  RoomDimensions,
} from "./types.js";

// ---------------------------------------------------------------------------
// Editor-state → BlueprintScene adapter
//
// The 3D editor stores placed objects with full 3D transforms (x, y, z) on a
// centred room origin. The 2D blueprint view uses a top-down top-left origin
// with metres as its unit. This module is the bridge.
//
// Assumptions (explicit so they're easy to revisit):
//
//   1. 3D origin is the ROOM CENTRE at floor level, except in a room whose
//      walls' bounds are not centred on it (the Robert Adam Room, or a room
//      drawn from a stored outline that starts at a corner): there the
//      plan's corner is the bounds' own (RoomDimensions.originM).
//      X/Z are stored in render-space units; the blueprint uses real-world
//      metres. The bridge projects (render x, render z) → (metre x, metre y).
//
//   2. The catalogue's `CANONICAL_ASSETS` array is the source of truth
//      for an asset's physical dimensions and shape. Placed-object
//      rotation around Y is honoured as the blueprint item's rotation,
//      which SVG turns the other way: see rotationDeg below.
//
//   3. Items without a meaningful floor footprint (single chairs, tabletop
//      AV, decor, tablecloths) are filtered out. Freestanding floor equipment
//      remains first-class because planners need its occupied floor area.
// ---------------------------------------------------------------------------

const ASSET_BY_ID = new Map<string, CanonicalAsset>(
  CANONICAL_ASSETS.map((a) => [a.id, a]),
);

/** The plan's frame in the editor's scene: its size and, where the room is not centred on the origin, its corner. */
type PlanFrame = Pick<RoomDimensions, "widthM" | "lengthM" | "originM">;

/** Under this, a room's bounds are centred on the scene's origin (metres). */
const CENTRED_M = 1e-9;

/**
 * Convert an editor/3D XZ position into blueprint metre-space.
 *
 * Editor positions are centred render-space coordinates. Blueprint
 * positions are top-left-origin real metres. Keeping this conversion in
 * one helper prevents the 2D and 3D views from drifting by RENDER_SCALE.
 */
export function editorPositionToBlueprintPoint(
  positionX: number,
  positionZ: number,
  room: PlanFrame,
): Point {
  // A room whose bounds are not centred on the scene's origin: the plan's corner is theirs.
  if (room.originM !== undefined) {
    return {
      x: toRealWorld(positionX) - room.originM.x,
      y: toRealWorld(positionZ) - room.originM.z,
    };
  }
  return {
    x: toRealWorld(positionX) + room.widthM / 2,
    y: toRealWorld(positionZ) + room.lengthM / 2,
  };
}

/**
 * Convert a blueprint metre-space point back into editor/3D render-space.
 */
export function blueprintPointToEditorPosition(
  point: Point,
  room: PlanFrame,
): { readonly positionX: number; readonly positionZ: number } {
  if (room.originM !== undefined) {
    return {
      positionX: toRenderSpace(point.x + room.originM.x),
      positionZ: toRenderSpace(point.y + room.originM.z),
    };
  }
  return {
    positionX: toRenderSpace(point.x - room.widthM / 2),
    positionZ: toRenderSpace(point.y - room.lengthM / 2),
  };
}

/** Resolve a placed object to its canonical catalogue definition. */
export function assetForObject(o: EditorObject): CanonicalAsset | undefined {
  return ASSET_BY_ID.get(o.assetDefinitionId);
}

/**
 * Map a catalogue asset to a blueprint item kind. Returns `null` when
 * the asset has no meaningful 2D footprint (chairs, tabletop AV, cloths) so
 * callers can skip it.
 */
export function itemKindForAsset(asset: CanonicalAsset): ItemKind | null {
  const slug = asset.slug;
  if (isTableDressingApplicatorSlug(slug)) return null;
  if (isPassiveFreestandingAvFloorItem(asset)) return "mic-stand";
  if (isFreestandingFloorEquipmentItem(asset)) return "floor-equipment";
  if (slug.includes("bar")) return "bar";
  if (slug.includes("dancefloor") || slug.includes("parquet")) return "dancefloor";
  if (asset.category === "stage") return "stage";
  if (asset.category === "table") {
    if (isPoseurTableItem(asset)) return "poseur-table";
    if (asset.tableShape === "round") return "round-table";
    if (slug.startsWith("top-") || slug.includes("head-table")) return "top-table";
    return "long-table";
  }
  return null;
}

function linenLabelForObject(
  asset: CanonicalAsset,
  object: EditorObject,
): "Black" | "Ivory" | "Included cloth" | undefined {
  const style = effectiveTableLinenStyle(asset, object);
  if (style === null) return undefined;
  return style === "black" ? "Black" : style === "included" ? "Included cloth" : "Ivory";
}

/**
 * Convert a single editor object into a blueprint item, given the
 * room dimensions for centre-to-corner origin translation. Returns
 * `null` for assets that don't belong on the floor plan.
 *
 * `chairsByGroupId` is an optional pre-computed lookup of chair points
 * indexed by their groupId. When supplied, round tables that share a
 * groupId with chairs receive the actual chair positions on the
 * `chairs` field — required so the 2D view reflects the 3D scene's
 * wall-clearance offsets rather than drawing a uniform algorithmic ring.
 */
export function editorObjectToBlueprintItem(
  o: EditorObject,
  room: PlanFrame,
  chairsByGroupId?: ReadonlyMap<string, readonly Point[]>,
): BlueprintItem | null {
  const asset = assetForObject(o);
  if (asset === undefined) return null;
  const kind = itemKindForAsset(asset);
  if (kind === null) return null;

  // Translate render-space centre-origin → metre-space corner-origin.
  const center = editorPositionToBlueprintPoint(o.positionX, o.positionZ, room);
  const cx = center.x;
  const cy = center.y;
  // On this page +Z runs down, so a positive rotationY turns a piece
  // anticlockwise, and an SVG rotate is clockwise. `0 -` keeps a plain 0.
  const rotationDeg = radToDeg(0 - o.rotationY);
  const scale = normalizeFurnitureScale(o.scale);

  if (kind === "round-table") {
    const diameterM = asset.widthM * scale;
    // A supplied lookup is authoritative, including no placed chairs. Only
    // standalone authored blueprint items may use a synthetic capacity ring.
    const chairs = chairsByGroupId === undefined
      ? undefined
      : o.groupId === null ? [] : chairsByGroupId.get(o.groupId) ?? [];
    return {
      id: o.id,
      kind: "round-table",
      shape: "round",
      center: { x: cx, y: cy },
      diameterM,
      seats: asset.seatCount ?? undefined,
      linen: linenLabelForObject(asset, o),
      centrepiece: undefined,
      rotationDeg,
      chairs,
    };
  }

  if (kind === "poseur-table") {
    const linen = linenLabelForObject(asset, o);
    return {
      id: o.id,
      kind: "poseur-table",
      shape: "round",
      center: { x: cx, y: cy },
      diameterM: asset.widthM * scale,
      rotationDeg,
      ...(linen === undefined ? {} : { linen }),
    };
  }

  // Rect-like items: blueprint stores top-left, so back off by half-extents.
  const widthM = asset.widthM * scale;
  const lengthM = asset.depthM * scale;
  const topLeft = { x: cx - widthM / 2, y: cy - lengthM / 2 };

  if (kind === "floor-equipment") {
    return {
      id: o.id, kind, shape: "rect", label: asset.name,
      topLeft, widthM, lengthM, rotationDeg,
    };
  }

  if (kind === "dancefloor") {
    return {
      id: o.id,
      kind: "dancefloor",
      shape: "dancefloor",
      topLeft,
      widthM,
      lengthM,
      rotationDeg,
    };
  }
  if (kind === "mic-stand") {
    return {
      id: o.id,
      kind: "mic-stand",
      shape: "rect",
      topLeft,
      widthM,
      lengthM,
      rotationDeg,
    };
  }
  if (kind === "stage" || kind === "long-table" || kind === "top-table") {
    return {
      id: o.id,
      kind,
      shape: "rect",
      topLeft,
      widthM,
      lengthM,
      seats: asset.seatCount ?? undefined,
      linen: linenLabelForObject(asset, o),
      rotationDeg,
    };
  }
  // kind === "bar"
  return {
    id: o.id,
    kind: "bar",
    shape: "bar",
    topLeft,
    widthM,
    lengthM,
    rotationDeg,
  };
}

function radToDeg(rad: number): number {
  return (rad * 180) / Math.PI;
}

function parseM(value: string): number {
  const n = parseFloat(value);
  return Number.isFinite(n) && n > 0 ? n : 10;
}

/** The space as the plan reads it: its name and stored size and, where the caller holds them, its id, stored outline and height. */
type PlanSpace = Pick<Space, "name" | "widthM" | "lengthM"> & Partial<Pick<Space, "id" | "heightM" | "floorPlanOutline">>;

function resolveBlueprintRoom(space: PlanSpace | null, tradesHallVenue: boolean | null): PlanFrame {
  if (space === null) return { widthM: 10, lengthM: 10 };

  // The walls the 3D planner draws the room from, by the one rule it uses (resolveRoomGeometry, which
  // hooks/use-planner-room-dimensions hands to lib/room-floor plannerRoomOf): the space's stored outline,
  // and Trades Hall's Grand Hall at its measured walls while its row is the recorded hall. The ceiling's
  // height is not the plan's concern.
  const walls = resolveRoomGeometry({
    ...(space.id === undefined ? {} : { id: space.id }),
    name: space.name, heightM: space.heightM ?? "", floorPlanOutline: space.floorPlanOutline ?? [],
  }, tradesHallVenue)?.wallPolygon;
  const bounds = walls === undefined ? null : computeBoundingBox(walls);
  // An outline that encloses no floor says nothing: the stored size below.
  if (bounds !== null && bounds.width > 0 && bounds.depth > 0) {
    const size = { widthM: bounds.width, lengthM: bounds.depth };
    // The Robert Adam Room's walls are drawn about the middle of its upper section, so their bounds
    // run from z = −3.7 to z = +9.0, and a stored outline may start at a corner: the plan stands where
    // the walls do (audit editor-save-4). Bounds centred on the origin take the two lines they always did.
    const centred = Math.abs(bounds.minX + bounds.maxX) <= CENTRED_M && Math.abs(bounds.minZ + bounds.maxZ) <= CENTRED_M;
    return centred ? size : { ...size, originM: { x: bounds.minX, z: bounds.minZ } };
  }

  return {
    widthM: parseM(space.widthM),
    lengthM: parseM(space.lengthM),
  };
}

/**
 * Top-level: read everything the blueprint view needs from the editor
 * state snapshot. The adapter is pure — no subscriptions, no effects.
 */
export interface AdaptInput {
  readonly space: PlanSpace | null;
  readonly objects: readonly EditorObject[];
  readonly lastSavedAt: Date | null;
  /** User-chosen event type; falls back to "wedding" when null. */
  readonly eventType?: EventType;
  /** User-entered guest count; falls back to 0 when null. */
  readonly guestCount?: number;
  /** Layout name to display in the chrome. */
  readonly layoutName?: string;
  /** Review status for the header chip. */
  readonly status?: "draft" | "submitted" | "approved";
  /** The venue read (useTradesHallVenue), which every caller passes: null while unread, false keeps another venue's room from Trades Hall's named presentation and walls. */
  readonly tradesHallVenue: boolean | null;
}

export function adaptEditorStateToBlueprintScene(input: AdaptInput): BlueprintScene {
  const room = resolveBlueprintRoom(input.space, input.tradesHallVenue);

  // Pre-pass: collect chair positions per groupId so each round table can
  // receive its actual chairs on the `chairs` field. Chairs are otherwise
  // filtered out of the blueprint (they have no first-class footprint),
  // but the visual ring drawn around a round table needs the real
  // positions to match what the 3D auto-arrange produced.
  const chairsByGroupId = new Map<string, Point[]>();
  for (const obj of input.objects) {
    const asset = ASSET_BY_ID.get(obj.assetDefinitionId);
    if (asset === undefined) continue;
    if (asset.category !== "chair") continue;
    if (obj.groupId === null) continue;
    const point = editorPositionToBlueprintPoint(obj.positionX, obj.positionZ, room);
    const list = chairsByGroupId.get(obj.groupId) ?? [];
    list.push(point);
    chairsByGroupId.set(obj.groupId, list);
  }

  const items: BlueprintItem[] = [];
  for (const obj of input.objects) {
    const item = editorObjectToBlueprintItem(obj, room, chairsByGroupId);
    if (item !== null) items.push(item);
  }

  return {
    roomName: input.space?.name ?? "Untitled space",
    layoutName: input.layoutName ?? "Draft layout",
    status: input.status ?? "draft",
    eventType: input.eventType ?? "wedding",
    guestCount: input.guestCount ?? 0,
    placedChairCount: seatingCountsFromCatalogueIds(input.objects.map((object) => object.assetDefinitionId)).chairs,
    room,
    items,
    lastSavedAtMs: input.lastSavedAt !== null ? input.lastSavedAt.getTime() : null,
  };
}
