import { z } from "zod";
import { VenueIdSchema } from "./venue.js";

// ---------------------------------------------------------------------------
// Space ID — UUID v4
// ---------------------------------------------------------------------------

export const SpaceIdSchema = z.uuid();

export type SpaceId = z.infer<typeof SpaceIdSchema>;

// ---------------------------------------------------------------------------
// Space Slug — lowercase alphanumeric + hyphens
// ---------------------------------------------------------------------------

export const SpaceSlugSchema = z
  .string()
  .min(1)
  .max(100)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);

// ---------------------------------------------------------------------------
// Space Dimensions — convenience type for width/length/height in metres.
// Used by the web client for rendering. NOT stored as a nested object in DB
// (DB has separate widthM, lengthM, heightM numeric columns).
// ---------------------------------------------------------------------------

export const MAX_DIMENSION_METRES = 200;
const MAX_HEIGHT_METRES = 50;

export const SpaceDimensionsSchema = z.object({
  width: z.number().positive().max(MAX_DIMENSION_METRES),
  length: z.number().positive().max(MAX_DIMENSION_METRES),
  height: z.number().positive().max(MAX_HEIGHT_METRES),
});

export type SpaceDimensions = z.infer<typeof SpaceDimensionsSchema>;

// ---------------------------------------------------------------------------
// Floor Plan Point — 2D coordinate for polygon outlines
// ---------------------------------------------------------------------------

export const FloorPlanPointSchema = z.object({
  x: z.number(),
  y: z.number(),
});

export type FloorPlanPoint = z.infer<typeof FloorPlanPointSchema>;

const MIN_POLYGON_POINTS = 3;

export const FloorPlanOutlineSchema = z
  .array(FloorPlanPointSchema)
  .min(MIN_POLYGON_POINTS);

// ---------------------------------------------------------------------------
// Polygon bounding box — the single canonical derivation of width/length
// from a floor-plan outline.
//
// The backend treats `floorPlanOutline` as the authoritative shape of a space.
// `spaces.widthM` / `spaces.lengthM` in the DB are denormalised bounding-box
// values, recomputed from the polygon on every write via this helper. Keeping
// the derivation in one place — exported from the shared types package — means
// the API, seed, and any future client all compute bbox the same way.
// ---------------------------------------------------------------------------

export interface PolygonBoundingBox {
  readonly widthM: number;
  readonly lengthM: number;
}

export function polygonBoundingBox(
  outline: readonly FloorPlanPoint[],
): PolygonBoundingBox {
  if (outline.length < MIN_POLYGON_POINTS) {
    throw new Error(
      `polygon outline must have at least ${String(MIN_POLYGON_POINTS)} points`,
    );
  }
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of outline) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  return { widthM: maxX - minX, lengthM: maxY - minY };
}

/** Why an outline is no room: two of its walls cross, each named by the corner
 *  it starts from (counted from 1), its corners enclose no floor, or it has
 *  more corners than a room is drawn with. */
export type FloorPlanOutlineFault =
  | { readonly kind: "walls-cross"; readonly first: number; readonly second: number }
  | { readonly kind: "too-many-corners"; readonly corners: number }
  | { readonly kind: "no-floor" };

/** The most corners a room can be saved with. Every wall is held against every
 *  other, so an outline of a hundred thousand would keep the API from everybody
 *  else for minutes. No room of Trades Hall has thirty. */
export const MAX_OUTLINE_CORNERS = 500;

/** A hand's breadth of floor each way: less than this is no room. */
const LEAST_FLOOR_M2 = 0.01;

/** Which side of the line from `a` to `b` a point stands on: above nothing,
 *  below nothing, or on the line, to within a rounding. */
function sideOf(a: FloorPlanPoint, b: FloorPlanPoint, point: FloorPlanPoint): -1 | 0 | 1 {
  const turn = (b.x - a.x) * (point.y - a.y) - (b.y - a.y) * (point.x - a.x);
  if (Math.abs(turn) < 1e-9) return 0;
  return turn > 0 ? 1 : -1;
}

/**
 * What stops an outline being a room, or null when it is one. Asked of an
 * outline somebody is about to save. One already stored is read as it is
 * (FloorPlanOutlineSchema), so an old room still opens and can be put right.
 * Walls that only touch are left alone: a hall round a courtyard is drawn so.
 */
export function floorPlanOutlineFault(outline: readonly FloorPlanPoint[]): FloorPlanOutlineFault | null {
  if (outline.length < MIN_POLYGON_POINTS) return { kind: "no-floor" };
  if (outline.length > MAX_OUTLINE_CORNERS) return { kind: "too-many-corners", corners: outline.length };
  const walls = outline.map((from, index) => ({ from, to: outline[(index + 1) % outline.length] ?? from, corner: index + 1 }));
  for (const [index, wall] of walls.entries()) {
    for (const other of walls.slice(index + 1)) {
      if (sideOf(wall.from, wall.to, other.from) * sideOf(wall.from, wall.to, other.to) < 0
        && sideOf(other.from, other.to, wall.from) * sideOf(other.from, other.to, wall.to) < 0) {
        return { kind: "walls-cross", first: wall.corner, second: other.corner };
      }
    }
  }
  return polygonAreaM2(outline) < LEAST_FLOOR_M2 ? { kind: "no-floor" } : null;
}

/** The fault in words, for whoever is drawing the room. */
export function floorPlanOutlineFaultWords(fault: FloorPlanOutlineFault): string {
  if (fault.kind === "too-many-corners") {
    return `This outline has ${fault.corners.toLocaleString("en-GB")} corners. A room can have ${String(MAX_OUTLINE_CORNERS)} at most.`;
  }
  return fault.kind === "walls-cross"
    ? `The wall from corner ${String(fault.first)} crosses the wall from corner ${String(fault.second)}. Put the corners in order round the edge of the room.`
    : "These corners enclose no floor. A room needs at least three that are not in one line.";
}

/** A floor plan's area in square metres: the shoelace formula, unrounded.
 *  An outline that crosses itself has no area of its own and this is not it:
 *  none is saved now, though a room stored earlier may have one. */
export function polygonAreaM2(outline: readonly FloorPlanPoint[]): number {
  if (outline.length < MIN_POLYGON_POINTS) {
    throw new Error(
      `polygon outline must have at least ${String(MIN_POLYGON_POINTS)} points`,
    );
  }
  let twiceArea = 0;
  for (const [index, current] of outline.entries()) {
    const next = outline[(index + 1) % outline.length] ?? current;
    twiceArea += current.x * next.y - next.x * current.y;
  }
  return Math.abs(twiceArea) / 2;
}

// ---------------------------------------------------------------------------
// Space — the full persisted entity (matches DB columns)
//
// DB stores dimensions as separate numeric columns: widthM, lengthM, heightM.
// NOT as a nested dimensions object. The SpaceDimensions type above is a
// client-side convenience, not a DB shape.
// ---------------------------------------------------------------------------

export const SpaceSchema = z.object({
  id: SpaceIdSchema,
  venueId: VenueIdSchema,
  name: z.string().trim().min(1).max(200),
  slug: SpaceSlugSchema,
  description: z.string().max(2000).nullable(),
  widthM: z.string(), // numeric(6,2) stored as string by Drizzle
  lengthM: z.string(),
  heightM: z.string(),
  floorPlanOutline: FloorPlanOutlineSchema,
  meshUrl: z.url().nullable(),
  thumbnailUrl: z.url().nullable(),
  sortOrder: z.number().int().nonnegative(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

export type Space = z.infer<typeof SpaceSchema>;

// ---------------------------------------------------------------------------
// CreateSpace — fields needed to create a new space
// ---------------------------------------------------------------------------

export const CreateSpaceSchema = z.object({
  venueId: VenueIdSchema,
  name: z.string().trim().min(1).max(200),
  slug: SpaceSlugSchema,
  widthM: z.number().positive().max(MAX_DIMENSION_METRES),
  lengthM: z.number().positive().max(MAX_DIMENSION_METRES),
  heightM: z.number().positive().max(MAX_HEIGHT_METRES),
  floorPlanOutline: FloorPlanOutlineSchema,
  sortOrder: z.number().int().nonnegative().default(0),
});

export type CreateSpace = z.infer<typeof CreateSpaceSchema>;

// ---------------------------------------------------------------------------
// Trades Hall Room Constants (client-side convenience)
// ---------------------------------------------------------------------------

/** The Grand Hall's stored and published size, from its laser scan: 21.14 m
 *  (the scanned 21.135 m rounded up) by 10.59 m, and its clear 6.7 m to the
 *  underside of the coffered ceiling; the dome rises above part of the hall and
 *  is not its height. Production stores these figures (migration 0106,
 *  packages/api/src/db/grand-hall-e57.ts) and the public pages show them. The
 *  planner draws and places in the unrounded scan instead
 *  (GRAND_HALL_RENDER_DIMENSIONS in packages/web/src/constants/scale.ts, from
 *  hall-spec.ts). Blake's decision, 11 November 2026: the lidar (E57)
 *  measurements. */
export const TRADES_HALL_GRAND_HALL_DIMENSIONS: SpaceDimensions = { width: 21.14, length: 10.59, height: 6.7 };
export const TRADES_HALL_ROBERT_ADAM_ROOM_DIMENSIONS: SpaceDimensions = { width: 9.7, length: 5.6, height: 2.18 };
export const TRADES_HALL_RECEPTION_ROOM_DIMENSIONS: SpaceDimensions = { width: 13.4, length: 11.2, height: 3.2 };
export const TRADES_HALL_SALOON_DIMENSIONS: SpaceDimensions = { width: 12, length: 7, height: 5.4 };

// TRADES_HALL_ROOMS, the four photographed rooms with their floors, is in
// trades-hall-room-floors.ts, beside the shaped rooms' floor records it takes
// them from: the enquiry forms' bundles carry this module (see
// enquiry-module-imports.test.ts) and need none of the rooms' floors.
