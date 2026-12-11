// ---------------------------------------------------------------------------
// The planner HUD's parts of the room's scene
//
// The room's scene is every planner's, and what it imports every planner
// downloads. These belong to the HUD alone: the stage's hold on the camera
// (with its measurements and its lens), and the line on the floor round what
// is chosen. The scene fetches this one module, and only where a screen has
// asked for the stage or the mark (components/editor/PlannerScene.tsx), so the
// planner without the HUD downloads none of it. The watch for a hand on the
// view, which the stage asks as it mounts, is not here: the HUD's room hands
// it to the scene (planner-hud/HudRoom.tsx), so it watches from the room's
// first frame however late this module arrives (T-829).
// ---------------------------------------------------------------------------

export { ChosenMarks } from "../editor/ChosenMarks.js";
export { HallStage } from "../grand-hall/HallStage.js";
