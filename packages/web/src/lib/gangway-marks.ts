import { gangwaySpots, platesApart, type MarkedPlace, type PlateBox } from "@omnitwin/types";
import type { PlanPoint, ProjectedFrozenPlan } from "./hallkeeper-frozen-plan.js";

// ---------------------------------------------------------------------------
// The marks of the tight places on the frozen plan as a page draws it: the
// floor or the gap of each, and the plate with its mark ("1b"). Where they
// are and what they are called is worked out with the server's paper, in
// gangway-marks.ts of the shared package.
// ---------------------------------------------------------------------------

/** The mark's plate, in the plan's own units: 1000 wide. */
export const GANGWAY_PLATE_H = 48;
export const gangwayPlateWidth = (mark: string): number => 28 + 20 * Math.max(1, mark.length);
/** What a plate leaves free along the edge of the picture. */
const EDGE = 4;

export interface GangwayMark {
  readonly id: string;
  /** "1b". */
  readonly mark: string;
  readonly accepted: boolean;
  /** The middle of the place. */
  readonly at: PlanPoint;
  /** The middle of the plate: on the place, or beside it where another plate is there already. */
  readonly plate: PlanPoint;
  readonly points: readonly PlanPoint[];
  /** A stretch of floor; false for the line across it. */
  readonly closed: boolean;
}

/** `written`: ground of the picture that has something on it already, which no plate covers. */
export function gangwayMarks(
  places: readonly (MarkedPlace & { readonly decision?: { readonly decision: string } | null })[], plan: ProjectedFrozenPlan, written: readonly PlateBox[] = [],
): readonly GangwayMark[] {
  const marks = gangwaySpots(places, plan.objects.map(({ object }) => object)).map(({ place, mark, location, centre }) => ({
    id: place.id, mark, accepted: place.decision?.decision === "approved",
    at: plan.project({ x: centre.x, y: centre.z }),
    points: (location.kind === "segment" ? [location.from, location.to] : location.points).map(({ x, z }) => plan.project({ x, y: z })),
    closed: location.kind === "polygon",
  }));
  const plates = platesApart(marks.map(({ at, mark }) => ({ at, width: gangwayPlateWidth(mark), height: GANGWAY_PLATE_H })), { left: EDGE, top: EDGE, right: 1000 - EDGE, bottom: 600 - EDGE }, written);
  return marks.map((mark, index) => ({ ...mark, plate: plates[index] ?? mark.at }));
}
