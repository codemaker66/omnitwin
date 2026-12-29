import { gangwayKeyOf, gangwayLocationCentre, gangwayPlaceMark, gangwaysOf, type FloorPoint, type GangwayLocation, type GangwayPlace } from "@omnitwin/types";
import { convexPolygonClosestPoints } from "../../../lib/circulation.js";
import { savedFootprintCorners, type PlanPoint, type ProjectedFootprint, type ProjectedFrozenPlan } from "../../../lib/hallkeeper-frozen-plan.js";

// ---------------------------------------------------------------------------
// Where the tight places stand on the frozen plan: the floor of each, as the
// planner recorded it, and its mark, as in the list: "1b", the second place
// of the first gangway. Tables without a number are all "the round" in words:
// the mark is what tells one place from the next. Both are in the room's own
// frame, as the pieces are.
//
// Of a middle gangway the planner records the stretch that two tables narrow,
// where the gangway is planned and as wide as it is meant to be. One of them
// may well stand in it, and the gap beside it. A decision holds by that
// recorded spot (gangwayDecisionHolds), so it stays as it is, and the gap is
// worked out here, from the pieces of the version that is shown.
// ---------------------------------------------------------------------------

/** The mark's plate, in the plan's own units: 1000 wide. */
export const GANGWAY_PLATE_H = 48;
export const gangwayPlateWidth = (mark: string): number => 28 + 20 * Math.max(1, mark.length);

export interface GangwayMark {
  readonly id: string;
  /** "1b". */
  readonly mark: string;
  readonly accepted: boolean;
  readonly at: PlanPoint;
  readonly points: readonly PlanPoint[];
  /** A stretch of floor; false for the line across it. */
  readonly closed: boolean;
}

/** Keeps the plate whole on the picture, though its place is at the very wall. */
const within = (value: number, half: number, most: number): number => Math.min(most - half - 4, Math.max(half + 4, value));

/** A piece's outline on the floor, in metres. A round one is drawn with as many sides as leave it a millimetre out. */
function outlineOf({ object }: ProjectedFootprint): readonly FloorPoint[] {
  if (object.collisionType === "box") return savedFootprintCorners(object).map(({ x, y }) => ({ x, z: y }));
  const radius = (object.widthM * object.scale) / 2;
  return Array.from({ length: ROUND_SIDES }, (_, side) => {
    const angle = (2 * Math.PI * side) / ROUND_SIDES;
    return { x: object.x + radius * Math.cos(angle), z: object.z + radius * Math.sin(angle) };
  });
}
const ROUND_SIDES = 72;
/** How far the gap found may be from the width that was measured, in metres, and still be the one. */
const SAME_GAP_M = 0.01;

/**
 * The gap of a middle gangway, from piece to piece: the first two of its pieces that stand as far apart as was measured.
 * The planner names the closest two first (lib/auto-fill gangwayReview). Null where no two do, or they are not known.
 */
function middleGap({ id, pieceIds, widthM }: GangwayPlace, plan: ProjectedFrozenPlan): GangwayLocation | null {
  if (gangwayKeyOf(id) !== "spine") return null;
  const pieces = (pieceIds ?? []).flatMap((pieceId) => plan.objects.filter(({ object }) => object.objectId === pieceId)).map(outlineOf);
  for (const [index, one] of pieces.entries()) {
    for (const other of pieces.slice(index + 1)) {
      const { distance, pointA, pointB } = convexPolygonClosestPoints(one, other);
      if (Math.abs(distance - widthM) <= SAME_GAP_M) return { kind: "segment", from: pointA, to: pointB };
    }
  }
  return null;
}

export function gangwayMarks(places: readonly GangwayPlace[], plan: ProjectedFrozenPlan): readonly GangwayMark[] {
  return gangwaysOf(places).flatMap((group) => group.places.map((place) => {
    const { id, decision } = place, location = middleGap(place, plan) ?? place.location;
    const mark = gangwayPlaceMark(group, place), centre = gangwayLocationCentre(location);
    const at = plan.project({ x: centre.x, y: centre.z });
    return {
      id, mark,
      accepted: decision?.decision === "approved",
      at: { x: within(at.x, gangwayPlateWidth(mark) / 2, 1000), y: within(at.y, GANGWAY_PLATE_H / 2, 600) },
      points: (location.kind === "segment" ? [location.from, location.to] : location.points).map(({ x, z }) => plan.project({ x, y: z })),
      closed: location.kind === "polygon",
    };
  }));
}
