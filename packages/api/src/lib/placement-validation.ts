import { and, eq, inArray } from "drizzle-orm";
import {
  placementsOutsideFloor,
  positionUnchanged,
  type FloorPlacement,
  type FloorPlanPoint,
  type PlacementOutsideFloor,
} from "@omnitwin/types";
import { placedObjects, spaces } from "../db/schema.js";
import type { Database } from "../db/client.js";

// ---------------------------------------------------------------------------
// Placement validation: is a placed piece's centre on its room's floor?
//
// Every write of a piece's position applies one rule, shared from
// @omnitwin/types (placement-containment.ts):
//
//   - the floor is the space's stored outline (spaces.floor_plan_outline),
//     with the outline's `y` as the piece's `positionZ`; height never counts;
//   - the centre must be inside it, or outside by at most a millimetre;
//   - only a new piece, or one the write would store somewhere other than
//     where it stands, is judged. A piece re-sent where it already stands is
//     not judged again, so a layout that saved keeps saving when its room's
//     outline changes.
//
// Why the polygon, not a bounding box: for non-convex rooms (an L, alcoves,
// a narrower lower section) the box includes floor that is not the room's.
// ---------------------------------------------------------------------------

/** What a write says about a piece's position; `id` names a piece it already holds. */
export interface PlacementCandidate extends FloorPlacement {
  readonly id?: string | undefined;
}

export type InvalidPlacement = PlacementOutsideFloor;

/** Where a layout's pieces stand now, by id, as their numeric(8,3) columns read back. */
export type StoredPositions = ReadonlyMap<string, FloorPlacement>;

type Reader = Pick<Database, "select">;

/**
 * Every placement whose centre is off the floor, each judged as new. For a
 * write of new pieces only; a write that names existing pieces uses
 * `placementsToRefuse` with their stored positions.
 */
export function validatePlacementsInPolygon(
  placements: readonly FloorPlacement[],
  outline: readonly FloorPlanPoint[],
): readonly InvalidPlacement[] {
  return placementsOutsideFloor(placements, outline);
}

/**
 * The placements a save must refuse: new ones, and ones naming a piece of
 * this layout that the write would move, whose centre is off the floor. A
 * placement naming a piece of this layout where that piece already stands is
 * never refused. An id absent from `stored` (a piece of another layout, or one
 * gone) is judged as new. `index` is the placement's position in the list.
 */
export function placementsToRefuse(
  placements: readonly PlacementCandidate[],
  outline: readonly FloorPlanPoint[],
  stored: StoredPositions,
): readonly InvalidPlacement[] {
  return placementsOutsideFloor(placements, outline, (index) => {
    const placement = placements[index];
    if (placement?.id === undefined) return false;
    const standing = stored.get(placement.id);
    return standing !== undefined && positionUnchanged(placement, standing);
  });
}

/**
 * Where the named pieces of this layout stand now. Ids of other layouts'
 * pieces, and of pieces that no longer exist, are absent from the result.
 */
export async function loadStoredPositions(
  db: Reader,
  configurationId: string,
  ids: readonly string[],
): Promise<StoredPositions> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return new Map();
  const rows = await db.select({ id: placedObjects.id, positionX: placedObjects.positionX, positionZ: placedObjects.positionZ })
    .from(placedObjects)
    .where(and(eq(placedObjects.configurationId, configurationId), inArray(placedObjects.id, unique)));
  return new Map(rows.map((row) => [row.id, { positionX: Number(row.positionX), positionZ: Number(row.positionZ) }]));
}

/**
 * Loads the floor-plan outline for a space. Returns `null` if the space
 * doesn't exist (e.g. soft-deleted or bad id), so the caller can return
 * the right 404 for its context.
 *
 * The outline column is jsonb; the shape is guaranteed by the write-path
 * Zod validation in `routes/spaces.ts` and the bbox-invariant migration
 * (0007_polygon_bbox_invariant), so an unchecked cast is safe at read time.
 */
export async function loadSpacePolygon(
  db: Reader,
  spaceId: string,
): Promise<readonly FloorPlanPoint[] | null> {
  const [row] = await db.select({ outline: spaces.floorPlanOutline })
    .from(spaces)
    .where(eq(spaces.id, spaceId))
    .limit(1);
  if (row === undefined) return null;
  return row.outline as readonly FloorPlanPoint[];
}

/**
 * Judges a write to one layout against its room's floor and where the pieces
 * it names stand now, both read with `db`. The HTTP routes call it before
 * their transaction, so a revision conflict still answers first and a refused
 * guest save is never charged; the socket calls it inside its own. Null when
 * the space has no outline.
 */
export async function refusedPlacements(
  db: Reader,
  spaceId: string,
  configurationId: string,
  placements: readonly PlacementCandidate[],
): Promise<readonly InvalidPlacement[] | null> {
  if (placements.length === 0) return [];
  const outline = await loadSpacePolygon(db, spaceId);
  if (outline === null) return null;
  const ids = placements.flatMap((placement) => placement.id === undefined ? [] : [placement.id]);
  const stored = await loadStoredPositions(db, configurationId, ids);
  return placementsToRefuse(placements, outline, stored);
}

// ---------------------------------------------------------------------------
// Standard 422 response body — shared by every write path so the admin UI
// and public editor parse a single shape.
// ---------------------------------------------------------------------------

export const PLACEMENT_OUT_OF_BOUNDS_CODE = "PLACEMENT_OUT_OF_BOUNDS";

export interface PlacementOutOfBoundsResponse {
  readonly error: string;
  readonly code: typeof PLACEMENT_OUT_OF_BOUNDS_CODE;
  readonly details: { readonly invalid: readonly InvalidPlacement[] };
}

export function placementOutOfBoundsBody(
  invalid: readonly InvalidPlacement[],
): PlacementOutOfBoundsResponse {
  return {
    error: "One or more placements fall outside the space's floor plan.",
    code: PLACEMENT_OUT_OF_BOUNDS_CODE,
    details: { invalid },
  };
}
