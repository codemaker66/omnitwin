import { planLabel, type PlateBox } from "@omnitwin/types";
import type { PlanPoint, ProjectedFrozenPlan } from "./hallkeeper-frozen-plan.js";

// ---------------------------------------------------------------------------
// What the planner called a piece, written on it as the setup sheet's paper
// has it: "Table 5" is "5". It is always the size of type, whatever size the
// plan is drawn at, so a name too long for its piece is left out: on a phone
// a numbered table has its number and a long name waits for a wider screen.
// ---------------------------------------------------------------------------

/** The size of the letters, in pixels. */
export const PLAN_NAME_PX = 13;
/** How wide a letter is at the most, and how high the capitals are, in parts of that size. */
const LETTER = 0.66, CAPITALS = 0.76;

export interface NameOnPlan {
  readonly id: string;
  readonly text: string;
  readonly at: PlanPoint;
  /** The size of the letters in the plan's own units. */
  readonly size: number;
  /** The ground that it takes up, which no mark covers. */
  readonly box: PlateBox;
}

/** The names that have room on their pieces where a unit of the plan is drawn `scale` pixels wide. */
export function namesOnPlan(plan: ProjectedFrozenPlan, scale: number): readonly NameOnPlan[] {
  const size = PLAN_NAME_PX / scale;
  return plan.objects.flatMap(({ object, center, corners }): readonly NameOnPlan[] => {
    const text = planLabel(object.label ?? "");
    if (text === "") return [];
    const wide = text.length * LETTER * size, high = CAPITALS * size;
    const xs = corners.map(({ x }) => x), ys = corners.map(({ y }) => y);
    if (wide > Math.max(...xs) - Math.min(...xs) || high > Math.max(...ys) - Math.min(...ys)) return [];
    return [{ id: object.objectId, text, at: center, size, box: { left: center.x - wide / 2, top: center.y - high / 2, right: center.x + wide / 2, bottom: center.y + high / 2 } }];
  });
}
