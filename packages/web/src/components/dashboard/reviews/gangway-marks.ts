import { gangwayLocationCentre, gangwayPlaceMark, gangwaysOf, type GangwayPlace } from "@omnitwin/types";
import type { PlanPoint, ProjectedFrozenPlan } from "../../../lib/hallkeeper-frozen-plan.js";

// ---------------------------------------------------------------------------
// Where the tight places stand on the frozen plan: the floor of each, as the
// planner recorded it, and its mark, as in the list: "1b", the second place
// of the first gangway. Tables without a number are all "the round" in words:
// the mark is what tells one place from the next. Both are in the room's own
// frame, as the pieces are.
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

export function gangwayMarks(places: readonly GangwayPlace[], plan: ProjectedFrozenPlan): readonly GangwayMark[] {
  return gangwaysOf(places).flatMap((group) => group.places.map((place) => {
    const { id, location, decision } = place;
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
