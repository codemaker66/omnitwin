import type { FloorPlanPoint } from "./space.js";
import { distanceToEdge, pointInPolygon } from "./solver/geometry.js";

// ---------------------------------------------------------------------------
// Placement containment: the rule every API write of a placed piece applies.
//
// A piece's centre must stand on its room's floor, which is the space's stored
// outline (spaces.floor_plan_outline). The outline is 2D, with its `y` as the
// placed piece's `positionZ`; height (`positionY`) never matters.
//
// Judged on change. A piece is judged when it is new, or when the write would
// store it somewhere other than where it stands. A piece re-sent where it
// already stands is not judged again, so a layout that saved keeps saving
// whatever later happens to its room's outline: a corrected floor, an admin's
// edit, a survey.
//
// Walls only. The planner's wall bands and pier clearances say where Lay out
// prefers to put things, not what the room admits; the stricter footprint
// check is runLayoutValidator's, which reports rather than refuses.
// ---------------------------------------------------------------------------

/**
 * How far outside its floor's edge a centre may stand and still count as on
 * the floor: one millimetre, the resolution positions are stored at
 * (`numeric(8,3)`). It also settles a centre exactly on a wall, where ray
 * casting may answer either way, as inside.
 */
export const PLACEMENT_EDGE_TOLERANCE_M = 0.001;

/**
 * A piece re-sent less than this from its stored position, on each axis, has
 * not moved: storage rounds positions to the millimetre, so every such value
 * is stored where the piece already stands. A move of more than this is
 * stored elsewhere and is judged. At exactly this distance a value is a move
 * only when the database would round it to another millimetre
 * (`positionUnchanged`).
 */
export const UNCHANGED_POSITION_TOLERANCE_M = 0.0005;

/** Double arithmetic on a distance of one stored millimetre can land a few
 *  ulps either side of 0.001; a nanometre keeps such a centre on the floor. */
const EDGE_DISTANCE_SLACK_M = 1e-9;

/** numeric(8,3) holds at most 99999.999: 99,999,999 whole millimetres. */
const MAX_STORED_MILLIMETRES = 99_999_999;

/** A piece's floor position: `positionZ` is the floor plan's `y`. */
export interface FloorPlacement {
  readonly positionX: number;
  readonly positionZ: number;
}

/** A placement a save must refuse, by its index in the caller's list. */
export interface PlacementOutsideFloor {
  readonly index: number;
  readonly positionX: number;
  readonly positionZ: number;
}

/**
 * True when the placement's centre is inside the outline, or outside it by at
 * most PLACEMENT_EDGE_TOLERANCE_M. False for an outline of fewer than three
 * corners, and for a position that is not a finite number.
 */
export function placementInFloor(placement: FloorPlacement, outline: readonly FloorPlanPoint[]): boolean {
  if (outline.length < 3) return false;
  if (!Number.isFinite(placement.positionX) || !Number.isFinite(placement.positionZ)) return false;
  const centre: FloorPlanPoint = { x: placement.positionX, y: placement.positionZ };
  if (pointInPolygon(centre, outline)) return true;
  return distanceToEdge(centre, outline) <= PLACEMENT_EDGE_TOLERANCE_M + EDGE_DISTANCE_SLACK_M;
}

/**
 * The placements a save must refuse: those whose centre is off the floor,
 * except the ones `standsWhereStored` says are re-sent where they already
 * stand. `index` is the placement's position in `placements`, so a batch can
 * name every refused row.
 */
export function placementsOutsideFloor(
  placements: readonly FloorPlacement[],
  outline: readonly FloorPlanPoint[],
  standsWhereStored: (index: number) => boolean = () => false,
): readonly PlacementOutsideFloor[] {
  const outside: PlacementOutsideFloor[] = [];
  for (const [index, placement] of placements.entries()) {
    if (standsWhereStored(index)) continue;
    if (placementInFloor(placement, outline)) continue;
    outside.push({ index, positionX: placement.positionX, positionZ: placement.positionZ });
  }
  return outside;
}

/**
 * The whole millimetres PostgreSQL stores for `value` in a `numeric(p, 3)`
 * column when the API writes it as `String(value)`: that decimal text rounded
 * half away from zero, as numeric rounds. Null when the value is not finite or
 * does not fit `numeric(8,3)`.
 *
 * Exact on the decimal text, never on the binary double: 4.8005 is
 * 4.80049999... as a double but is sent as "4.8005", which PostgreSQL stores
 * as 4.801.
 */
export function storedMillimetres(value: number): number | null {
  if (!Number.isFinite(value) || Math.abs(value) >= 1e9) return null;
  // Below 1e21 String() writes plain digits, or d[.ddd]e-n under 1e-6.
  const match = /^(-?)(\d+)(?:\.(\d+))?(?:e([+-]\d+))?$/.exec(String(value));
  if (match === null) return null;
  const negative = match[1] === "-";
  const whole = match[2] ?? "";
  const fraction = match[3] ?? "";
  const exponent = match[4] === undefined ? 0 : Number(match[4]);
  const digits = whole + fraction;
  // digits[0, cut) are whole millimetres; digits[cut] decides the rounding.
  const cut = whole.length + exponent + 3;
  let millimetres: number;
  let nextDigit: number;
  if (cut < 0) {
    millimetres = 0;
    nextDigit = 0;
  } else if (cut >= digits.length) {
    millimetres = Number(digits + "0".repeat(cut - digits.length));
    nextDigit = 0;
  } else {
    millimetres = cut === 0 ? 0 : Number(digits.slice(0, cut));
    nextDigit = Number(digits[cut]);
  }
  if (nextDigit >= 5) millimetres += 1;
  if (millimetres > MAX_STORED_MILLIMETRES) return null;
  return negative && millimetres !== 0 ? -millimetres : millimetres;
}

/**
 * True when a piece sent at `sent` would be stored exactly where it is stored
 * now (`stored`, as read back from its `numeric(8,3)` columns): the same
 * millimetre on both axes. So a re-send that differs by less than
 * UNCHANGED_POSITION_TOLERANCE_M on each axis is unchanged, one that differs
 * by more is a move, and a value exactly half a millimetre off is a move only
 * when it would be stored at another millimetre. Never true for a position
 * that cannot be stored.
 *
 * Comparing what would be stored, rather than distances, means the exemption
 * only ever re-admits a position already stored for the piece: a re-send
 * cannot walk a piece across a wall a millimetre at a time through rounding.
 */
export function positionUnchanged(sent: FloorPlacement, stored: FloorPlacement): boolean {
  const sentX = storedMillimetres(sent.positionX);
  const sentZ = storedMillimetres(sent.positionZ);
  if (sentX === null || sentZ === null) return false;
  return sentX === storedMillimetres(stored.positionX) && sentZ === storedMillimetres(stored.positionZ);
}
