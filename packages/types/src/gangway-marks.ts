import { gangwayKeyOf, gangwayPlaceMark, gangwaysOf } from "./gangway-decisions.js";
import { gangwayLocationCentre, type FloorPoint, type GangwayLocation, type GangwayReviewItem } from "./gangway-review.js";
import type { HallkeeperFloorPlan } from "./hallkeeper-v2.js";
import { turnedCorners } from "./turned-footprint.js";

// ---------------------------------------------------------------------------
// Where the marks of the tight places stand on a plan
//
// "1b" is what a place is called wherever it is spoken of: on the desk, on the
// setup sheet, on its paper and in the message to the planner. Tables without
// a number are all "the round" in words, so the mark is what tells one place
// from the next, and every plan that is drawn beside those words has it.
//
// Of a middle gangway the planner records the stretch that two tables narrow,
// where the gangway is planned and as wide as it is meant to be. One of them
// may well stand in it, and the gap beside it. A decision holds by that
// recorded spot (gangwayDecisionHolds), so it stays as it is, and the gap is
// worked out here, from the pieces of the version that is drawn.
// ---------------------------------------------------------------------------

type PlanPiece = Pick<HallkeeperFloorPlan["objects"][number], "objectId" | "collisionType" | "x" | "z" | "rotationY" | "scale" | "widthM" | "depthM">;
/** What a place needs to be found on a plan. */
export type MarkedPlace = Pick<GangwayReviewItem, "id" | "gangway" | "widthM" | "location"> & { readonly pieceIds?: readonly string[] };

export interface GangwaySpot<Place extends MarkedPlace = MarkedPlace> {
  readonly place: Place;
  /** "1b". */
  readonly mark: string;
  /** The gap between two pieces, or the stretch that was recorded. */
  readonly location: GangwayLocation;
  readonly centre: FloorPoint;
}

/** What a drawing writes on a piece: "Table 5" is "5" there; any other name is written as it is. */
export function planLabel(label: string): string {
  const numbered = /^table\s+(\S+)$/iu.exec(label.trim());
  return numbered?.[1] ?? label.trim();
}

const ROUND_SIDES = 72;
/** How far the gap found may be from the width that was measured, in metres, and still be the one. */
const SAME_GAP_M = 0.01;

/** A piece's outline on the floor, in metres. A round one has as many sides as leave it a millimetre out. */
function outlineOf(piece: PlanPiece): readonly FloorPoint[] {
  if (piece.collisionType === "box") return turnedCorners(piece);
  const radius = (piece.widthM * piece.scale) / 2;
  return Array.from({ length: ROUND_SIDES }, (_, side) => {
    const angle = (2 * Math.PI * side) / ROUND_SIDES;
    return { x: piece.x + radius * Math.cos(angle), z: piece.z + radius * Math.sin(angle) };
  });
}

/** The point of an edge that is nearest to a corner. */
function nearestOn(from: FloorPoint, to: FloorPoint, corner: FloorPoint): FloorPoint {
  const x = to.x - from.x, z = to.z - from.z, length = x * x + z * z;
  const along = length === 0 ? 0 : Math.min(1, Math.max(0, ((corner.x - from.x) * x + (corner.z - from.z) * z) / length));
  return { x: from.x + along * x, z: from.z + along * z };
}

/** Whether an edge of the one has the whole of the other beyond it. */
function standsClear(one: readonly FloorPoint[], other: readonly FloorPoint[]): boolean {
  const side = (from: FloorPoint, to: FloorPoint, point: FloorPoint): number => (to.x - from.x) * (point.z - from.z) - (to.z - from.z) * (point.x - from.x);
  return one.some((from, index) => {
    const to = one[(index + 1) % one.length] ?? from;
    const inside = Math.sign(one.reduce((sum, point) => sum + side(from, to, point), 0));
    return other.every((point) => side(from, to, point) * inside <= 0);
  });
}

/** The gap between two outlines, from the one to the other; null where they lie on each other. */
function gapBetween(one: readonly FloorPoint[], other: readonly FloorPoint[]): { readonly from: FloorPoint; readonly to: FloorPoint; readonly widthM: number } | null {
  if (!standsClear(one, other) && !standsClear(other, one)) return null;
  // Two convex outlines are nearest at a corner of the one or of the other.
  const pairs = [[one, other], [other, one]].flatMap(([corners = [], edges = []], turn) => corners.flatMap((corner) => edges.map((from, index) => {
    const on = nearestOn(from, edges[(index + 1) % edges.length] ?? from, corner);
    return { from: turn === 0 ? corner : on, to: turn === 0 ? on : corner, widthM: Math.hypot(on.x - corner.x, on.z - corner.z) };
  })));
  return pairs.reduce((nearest, pair) => (pair.widthM < nearest.widthM ? pair : nearest));
}

/**
 * The gap of a middle gangway, from piece to piece: the first two of its pieces that stand as far apart as was measured.
 * The planner names the closest two first (lib/auto-fill gangwayReview). Null where no two do, or they are not known.
 */
function middleGap({ id, pieceIds, widthM }: MarkedPlace, pieces: readonly PlanPiece[]): GangwayLocation | null {
  if (gangwayKeyOf(id) !== "spine") return null;
  const outlines = (pieceIds ?? []).flatMap((pieceId) => pieces.filter(({ objectId }) => objectId === pieceId)).map(outlineOf);
  for (const [index, one] of outlines.entries()) {
    for (const other of outlines.slice(index + 1)) {
      const gap = gapBetween(one, other);
      if (gap !== null && Math.abs(gap.widthM - widthM) <= SAME_GAP_M) return { kind: "segment", from: gap.from, to: gap.to };
    }
  }
  return null;
}

/** Every tight place with its mark and where it is on the floor, in the order of the marks. */
export function gangwaySpots<Place extends MarkedPlace>(places: readonly Place[], pieces: readonly PlanPiece[]): readonly GangwaySpot<Place>[] {
  return gangwaysOf(places).flatMap((group) => group.places.map((place) => {
    const location = middleGap(place, pieces) ?? place.location;
    return { place, mark: gangwayPlaceMark(group, place), location, centre: gangwayLocationCentre(location) };
  }));
}

// ------------------------------------------------------ the marks' plates --

export interface PlatePoint { readonly x: number; readonly y: number }
export interface PlateBox { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number }
export interface GangwayPlate { readonly at: PlatePoint; readonly width: number; readonly height: number }

/** The ground that a plate covers. */
export function plateBox({ at, width, height }: GangwayPlate): PlateBox {
  return { left: at.x - width / 2, top: at.y - height / 2, right: at.x + width / 2, bottom: at.y + height / 2 };
}

const DIRECTIONS = 16;
/** How far a plate looks for free ground, in its own heights, and in what steps. */
const FARTHEST = 12;
const STEP = 0.25;

/**
 * Where the plates go on a drawing, in its own units, the first mark first: each on its place, and one that would lie
 * on another plate, on what is written there already or over the edge as near to it as there is free ground. One that
 * finds none stays on its place.
 */
export function platesApart(plates: readonly GangwayPlate[], sheet: PlateBox, written: readonly PlateBox[] = []): readonly PlatePoint[] {
  const taken: PlateBox[] = [...written];
  return plates.map(({ at, width, height }) => {
    const within = ({ x, y }: PlatePoint): PlatePoint => ({
      x: Math.min(sheet.right - width / 2, Math.max(sheet.left + width / 2, x)),
      y: Math.min(sheet.bottom - height / 2, Math.max(sheet.top + height / 2, y)),
    });
    const free = (point: PlatePoint): boolean => {
      const own = plateBox({ at: point, width, height });
      return !taken.some((other) => own.left < other.right && other.left < own.right && own.top < other.bottom && other.top < own.bottom);
    };
    const tried = [within(at)];
    for (let reach = STEP; reach <= FARTHEST; reach += STEP) {
      for (let turn = 0; turn < DIRECTIONS; turn += 1) {
        const angle = (2 * Math.PI * turn) / DIRECTIONS;
        tried.push(within({ x: at.x + reach * height * Math.cos(angle), y: at.y + reach * height * Math.sin(angle) }));
      }
    }
    const point = tried.find(free) ?? within(at);
    taken.push(plateBox({ at: point, width, height }));
    return point;
  });
}
