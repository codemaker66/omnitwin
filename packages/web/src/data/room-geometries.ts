import { TRADES_HALL_ROOM_FLOORS, type TradesHallShapedRoomSlug } from "@omnitwin/types";

// ---------------------------------------------------------------------------
// Room geometry data — accurate wall polygons for Trades Hall Glasgow
// Coordinates are in real-world metres, origin at the room's centre (the
// Robert Adam Room's upper section's centre).
// Polygons are clockwise when viewed from above (Y-down in 2D → XZ plane).
// ---------------------------------------------------------------------------

export interface RoomFeature {
  readonly type: "platform" | "alcove" | "column";
  readonly polygon: readonly (readonly [number, number])[];
  readonly height: number;
  readonly label: string;
}

export interface RoomGeometry {
  /** Wall outline as [x, z] pairs in metres, clockwise on the page (+z down), room-centred. */
  readonly wallPolygon: readonly (readonly [number, number])[];
  /** Ceiling height in metres. */
  readonly ceilingHeight: number;
  /** Additional architectural features (balconies, platforms, alcoves). */
  readonly features: readonly RoomFeature[];
  /** Whether this room has a dome. */
  readonly hasDome: boolean;
  /** Dome radius in metres (only if hasDome is true). */
  readonly domeRadius: number;
}

// ---------------------------------------------------------------------------
// 1. Grand Hall — the panelled interior as the hall's laser scan measures it:
// 21.135 m along x (fireplace wall to end wall) by 10.59 m along z (window
// wall to door wall), from the Matterport E57 capture of 11 July 2026
// (HALL_LENGTH and HALL_WIDTH in components/grand-hall/hall-spec.ts; the method
// is in tools/grand-hall-survey/README.md). The planner draws the hall's walls
// there, so this outline, which places, snaps and bounds every piece, stands
// on those walls too. Blake's decision, 11 November 2026: the lidar (E57)
// measurements. It was a hand-drawn 21 m × 10.5 m before.
//
// A layout save refuses a piece centred outside the outline the API stores for
// the room (lib/placement-validation.ts in the API), so that outline must
// contain this one. It does: production stores the hall as 21.14 × 10.59 m,
// ±10.57 × ±5.295 m (migration 0106, packages/api/src/db/grand-hall-e57.ts).
//
// Its ceiling height is the scan's clear 6.7 m, floor to the underside of the
// coffered ceiling (HALL_HEIGHT in hall-spec.ts). The gilded dome at the centre
// of that ceiling springs from a ring 3.32 m in radius, about 6.64 m across
// (HALL_DOME.footRadius in hall-spec.ts; the procedural RoomMesh draws it at
// domeRadius 3.5 below); it rises above part of the hall and is never the
// room's height. The section slider's top reads the height through
// usePlannerRoomDimensions; the default bookmarks frame the width and length
// only (computeDefaultBookmarks in lib/camera-animation.ts).
// ---------------------------------------------------------------------------

const GRAND_HALL_HW = 10.5675; // half the x extent = 21.135 m / 2
const GRAND_HALL_HL = 5.295; // half the z extent = 10.59 m / 2

const grandHallPolygon: readonly (readonly [number, number])[] = [
  [-GRAND_HALL_HW, -GRAND_HALL_HL],
  [GRAND_HALL_HW, -GRAND_HALL_HL],
  [GRAND_HALL_HW, GRAND_HALL_HL],
  [-GRAND_HALL_HW, GRAND_HALL_HL],
];

const grandHallFeatures: readonly RoomFeature[] = [];

// ---------------------------------------------------------------------------
// 2-4. The shaped rooms: the Saloon (alcoves in its end walls), the Reception
// Room (an L that steps in to a narrower lower section) and the Robert Adam
// Room (a wide upper section and a narrower lower one, left-aligned, with a
// curved wall and two door recesses; centred on its upper section, so its
// walls run from z = -3.7 to z = +9.0).
//
// Each floor is its record in @omnitwin/types (trades-hall-room-floors.ts):
// the one source text the API's stored row, its seed and this planner all take
// it from, so the planner draws the floor the save check judges. Each room's
// polygon is built once here: the planner's pier runs (lib/room-floor.ts
// PIER_RUNS) attach to this array by identity.
// ---------------------------------------------------------------------------

/** A shaped room's floor as [x, z] pairs, from its record's {x, y}. */
function drawnFloor(slug: TradesHallShapedRoomSlug): readonly (readonly [number, number])[] {
  return TRADES_HALL_ROOM_FLOORS[slug].outline.map((point) => [point.x, point.y] as const);
}

const saloonPolygon = drawnFloor("saloon");
const receptionPolygon = drawnFloor("reception-room");
const robertAdamPolygon = drawnFloor("robert-adam-room");

// ---------------------------------------------------------------------------
// Export all room geometries keyed by space name
// ---------------------------------------------------------------------------

export const roomGeometries: Readonly<Record<string, RoomGeometry>> = {
  "Grand Hall": {
    wallPolygon: grandHallPolygon,
    ceilingHeight: 6.7, // hall-spec HALL_HEIGHT: the clear height to the coffered ceiling
    features: grandHallFeatures,
    hasDome: true,
    domeRadius: 3.5,
  },
  "Saloon": {
    wallPolygon: saloonPolygon,
    ceilingHeight: 5.4,
    features: [],
    hasDome: false,
    domeRadius: 0,
  },
  "Reception Room": {
    wallPolygon: receptionPolygon,
    ceilingHeight: 3.2,
    features: [],
    hasDome: false,
    domeRadius: 0,
  },
  "Robert Adam Room": {
    wallPolygon: robertAdamPolygon,
    ceilingHeight: 2.18,
    features: [],
    hasDome: false,
    domeRadius: 0,
  },
};

// ---------------------------------------------------------------------------
// Per-space geometry resolution — prefers the hand-authored Trades Hall
// geometry (balconies, dome, alcoves), falls back to the space's own
// floorPlanOutline, and null only as a last resort.
//
// Historically the editor looked up geometries by space NAME. That meant any
// space outside the original four Trades Hall rooms — future venues, custom
// admin-authored spaces — rendered against the generic GrandHallRoom fallback
// instead of its own floor plan. This resolver honours the polygon-as-source-
// of-truth invariant from the backend: if the space has a polygon, we render
// that polygon.
// ---------------------------------------------------------------------------

export interface SpaceLike {
  readonly name: string;
  readonly heightM: string;
  readonly floorPlanOutline: readonly { readonly x: number; readonly y: number }[];
}

const MIN_POLYGON_POINTS = 3;

export function resolveRoomGeometry(space: SpaceLike): RoomGeometry | null {
  // 1. Hand-authored geometry for known Trades Hall rooms.
  const named = roomGeometries[space.name];
  if (named !== undefined) return named;

  // 2. Derive from the space's own polygon. The backend guarantees a
  //    ≥3-point outline on every space (enforced by routes/spaces.ts +
  //    the 0007 migration) — this is the polygon-driven runtime path.
  if (space.floorPlanOutline.length >= MIN_POLYGON_POINTS) {
    const wallPolygon: readonly (readonly [number, number])[] = space.floorPlanOutline.map(
      (p) => [p.x, p.y] as const,
    );
    const height = parseFloat(space.heightM);
    return {
      wallPolygon,
      ceilingHeight: Number.isFinite(height) && height > 0 ? height : 3,
      features: [],
      hasDome: false,
      domeRadius: 0,
    };
  }

  // 3. No usable polygon — caller falls back to the hard-coded GrandHallRoom.
  return null;
}

// ---------------------------------------------------------------------------
// Utility: compute bounding box of a polygon
// ---------------------------------------------------------------------------

export function computeBoundingBox(polygon: readonly (readonly [number, number])[]): {
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
  readonly width: number;
  readonly depth: number;
} {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const [x, z] of polygon) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  return { minX, maxX, minZ, maxZ, width: maxX - minX, depth: maxZ - minZ };
}

/**
 * Point-in-polygon test using ray casting algorithm.
 * Works for any simple polygon (convex or concave, no self-intersections).
 */
export function isPointInPolygon(
  px: number,
  pz: number,
  polygon: readonly (readonly [number, number])[],
): boolean {
  let inside = false;
  const n = polygon.length;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = polygon[i]?.[0] ?? 0;
    const zi = polygon[i]?.[1] ?? 0;
    const xj = polygon[j]?.[0] ?? 0;
    const zj = polygon[j]?.[1] ?? 0;

    if ((zi > pz) !== (zj > pz) && px < ((xj - xi) * (pz - zi)) / (zj - zi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}
