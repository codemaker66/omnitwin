// ---------------------------------------------------------------------------
// What the drawn hall changes when it is shown as a stage (hall-stage.ts)
//
// Two heights, kept apart from the stage's own measurements: the hall's model
// reads these in every planner, while the measurements are fetched only by a
// screen that holds the stage (components/planner-hud/hud-scene.ts).
// ---------------------------------------------------------------------------

import type { HallStagePhase } from "../../stores/hall-view-store.js";

/**
 * Walls the camera stands behind are lowered to this on the stage: under the
 * floor, so nothing of the fourth wall, its doors or its section is left
 * standing along the picture's foot.
 */
export const STAGE_NEAR_CUT_M = -1;

/**
 * The chandeliers show in the overview below this camera height while the
 * stage is held or the camera is on its way to it: above every stage camera.
 * The highest stands near 12.7 m, on any canvas with the height for the film
 * frame's 2.39:1 (hall-stage.ts, NEAR_EDGE_SLOPE).
 */
export const STAGE_CHANDELIER_CEILING_M = 13.5;
/**
 * And below this one in the new screen's other views: a canvas that holds no
 * stage (a tablet held upright), or the orbit once the stage is let go. The
 * rig's Room pose, 12.6 m up, stays above it, so the chandeliers stay put away
 * there between the camera and the tables, as they were before the lens changed.
 */
export const HUD_CHANDELIER_CEILING_M = 12.5;
/** Every other planner's overview. */
export const OVERVIEW_CHANDELIER_CEILING_M = 10.5;

/** The camera height under which the overview shows the chandeliers: on a screen that asks for a stage, and while one is held or arriving. */
export function overviewChandelierCeiling(stageAsked: boolean, stageShown: boolean): number {
  if (!stageAsked) return OVERVIEW_CHANDELIER_CEILING_M;
  return stageShown ? STAGE_CHANDELIER_CEILING_M : HUD_CHANDELIER_CEILING_M;
}

/** The ceiling the hall's model uses each frame: the stage counts as shown while it is held or arriving (the view store's stagePhase). */
export function hallChandelierCeiling(stageAsked: boolean, phase: HallStagePhase): number {
  return overviewChandelierCeiling(stageAsked, stageAsked && phase !== "off");
}
