import { TRADES_HALL_ROOMS, TRADES_HALL_ROOM_FLOORS, type TradesHallShapedRoomSlug } from "@omnitwin/types";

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

/** The recorded Grand Hall as the planner draws it (resolveRoomGeometry, isRecordedGrandHall). */
const grandHallGeometry: RoomGeometry = {
  wallPolygon: grandHallPolygon,
  ceilingHeight: 6.7, // hall-spec HALL_HEIGHT: the clear height to the coffered ceiling
  features: grandHallFeatures,
  hasDome: true,
  domeRadius: 3.5,
};

// ---------------------------------------------------------------------------
// 2-4. The shaped rooms: the Saloon (alcoves in its end walls), the Reception
// Room (an L that steps in to a narrower lower section) and the Robert Adam
// Room (a wide upper section and a narrower lower one, left-aligned, with a
// curved wall and two door recesses; centred on its upper section, so its
// walls run from z = -3.7 to z = +9.0).
//
// Each floor is its record in @omnitwin/types (trades-hall-room-floors.ts):
// the one source text the API's stored row, its seed and this planner all take
// it from. Since T-773's third release the planner draws every room from its
// stored row (resolveRoomGeometry, below), so these polygons are the records
// for the pages that show Trades Hall's own rooms, and the planner keeps only
// the entries' presentation.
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
  "Grand Hall": grandHallGeometry,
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
// Per-space geometry resolution (T-773's third release): the room's stored
// row is its floor. Every room's walls come from its own floorPlanOutline,
// the polygon the API's save check judges, so an admin's edit of an outline,
// T-662's surveyed floors and another venue's room all draw as stored. A
// named Trades Hall room keeps only its presentation here (ceiling, features),
// and only while the venue is not known to be another.
//
// One exception: the Grand Hall's entry above, the scan's walls under the
// coffered ceiling and the dome, is the recorded Grand Hall's alone
// (isRecordedGrandHall): a room named "Grand Hall" while the venue is not
// known to be another AND its stored row is the recorded hall, the outline
// Trades Hall stores for it (migration 0106, TRADES_HALL_ROOMS in
// @omnitwin/types), point for point and in the same order. That row is the
// measured hall rounded up to the centimetre so that it contains these walls
// (packages/api/src/db/grand-hall-e57.ts), so the planner draws the hall where
// the scan measured it, 2.5 mm inside the row at each end. The same test
// decides everything else the planner keeps for the hall alone: its model,
// views, walk, captions, capture, arrival and surveyed doors. Any other row
// named "Grand Hall" (an admin's edit, a second space of that name, another
// venue's hall) is a plain room: its own walls at its own height, with no
// dome and no model.
//
// A space's converted walls are kept by its id, name, stored height, whether
// its named presentation applies and its outline's exact text, so a space read
// again draws with the same arrays and the floor built from them
// (lib/room-floor) is the same object, while it is among the last KEPT_ROOMS
// rooms read.
// ---------------------------------------------------------------------------

export interface SpaceLike {
  /** Keys the converted walls; a space without one is converted each time. */
  readonly id?: string;
  readonly name: string;
  readonly heightM: string;
  readonly floorPlanOutline: readonly { readonly x: number; readonly y: number }[];
}

const MIN_POLYGON_POINTS = 3;

/** How many converted rooms are kept, the least recently read dropped first; a planner opens a handful. */
export const KEPT_ROOMS = 32;
const keptGeometries = new Map<string, RoomGeometry>();

/** An outline's exact text: equal outlines give equal text, any change of any point another. */
export function outlineDigest(outline: readonly { readonly x: number; readonly y: number }[]): string {
  return outline.map((point) => `${String(point.x)},${String(point.y)}`).join(";");
}

/** Within this, two corners of an outline are the same point: a record's literals as a stored row's JSON gives them back. */
const SAME_POINT_M = 1e-9;

/**
 * Whether an outline is a recorded one: as many corners as the record, each
 * within SAME_POINT_M of the record's along both axes, in the record's order.
 * A rotated start, the reversed winding or a repeated closing point is another
 * outline. The one comparison for the recorded Grand Hall (isRecordedGrandHall,
 * below) and the pier runs (lib/room-floor pierRunsFor).
 */
export function isRecordedOutline(
  record: readonly { readonly x: number; readonly y: number }[],
  outline: readonly { readonly x: number; readonly y: number }[],
): boolean {
  return outline.length === record.length && record.every((point, i) => {
    const corner = outline[i];
    return corner !== undefined && Math.abs(corner.x - point.x) <= SAME_POINT_M && Math.abs(corner.y - point.y) <= SAME_POINT_M;
  });
}

/** What the Grand Hall's test reads of a space: its name and its stored outline. */
export interface GrandHallCandidate {
  readonly name: string;
  readonly floorPlanOutline: readonly { readonly x: number; readonly y: number }[];
}

/** Trades Hall's Grand Hall as its row stores it (migration 0106): TRADES_HALL_ROOMS lists it first, and this type holds it to that. */
const STORED_GRAND_HALL: GrandHallCandidate & { readonly name: "Grand Hall" } = TRADES_HALL_ROOMS[0];

/**
 * Whether a space is the recorded Grand Hall: named "Grand Hall", its venue
 * read not false (true for Trades Hall, or null while unread), and its stored
 * outline the recorded hall's (TRADES_HALL_ROOMS, migration 0106) point for
 * point in the same order (isRecordedOutline). The one test for everything the
 * planner keeps for the hall alone: the scan's walls (resolveRoomGeometry),
 * the modelled hall with its views, walk, captions and controls
 * (components/grand-hall/hall-space), its capture and arrival
 * (hooks/use-room-runtime-splat) and its surveyed doors
 * (hooks/use-planner-room-dimensions). The model is the recorded hall, so any
 * other row named "Grand Hall" is drawn and judged as its row, with none of it.
 */
export function isRecordedGrandHall(space: GrandHallCandidate, tradesHallVenue: boolean | null): boolean {
  return tradesHallVenue !== false
    && space.name === STORED_GRAND_HALL.name
    && isRecordedOutline(STORED_GRAND_HALL.floorPlanOutline, space.floorPlanOutline);
}

/**
 * The room the planner draws for a space. `tradesHallVenue` is the venue
 * read, which every caller passes: true for Trades Hall, false for another
 * venue, null while unread (named presentation, and the Grand Hall's entry on
 * its recorded row, apply unless it is false). Null only when the space has
 * no usable outline.
 */
export function resolveRoomGeometry(space: SpaceLike, tradesHallVenue: boolean | null): RoomGeometry | null {
  if (isRecordedGrandHall(space, tradesHallVenue)) return grandHallGeometry;
  // The Grand Hall's entry is the recorded hall's (above): another row of that name takes nothing from it.
  const entry = tradesHallVenue === false ? undefined : roomGeometries[space.name];
  const named = entry === grandHallGeometry ? undefined : entry;
  if (space.floorPlanOutline.length < MIN_POLYGON_POINTS) return null;

  const height = parseFloat(space.heightM);
  const key = space.id === undefined ? null
    : [space.id, named === undefined ? "own" : "named", space.name, space.heightM, outlineDigest(space.floorPlanOutline)].join("|");
  const kept = key === null ? undefined : keptGeometries.get(key);
  if (key !== null && kept !== undefined) {
    // Read again: now the most recently read, so the least recently read room is the one dropped.
    keptGeometries.delete(key);
    keptGeometries.set(key, kept);
    return kept;
  }

  const geometry: RoomGeometry = {
    wallPolygon: space.floorPlanOutline.map((point) => [point.x, point.y] as const),
    ceilingHeight: named?.ceilingHeight ?? (Number.isFinite(height) && height > 0 ? height : 3),
    features: named?.features ?? [],
    hasDome: named?.hasDome ?? false,
    domeRadius: named?.domeRadius ?? 0,
  };
  if (key !== null) {
    keptGeometries.set(key, geometry);
    if (keptGeometries.size > KEPT_ROOMS) {
      const oldest = keptGeometries.keys().next().value;
      if (oldest !== undefined) keptGeometries.delete(oldest);
    }
  }
  return geometry;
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
