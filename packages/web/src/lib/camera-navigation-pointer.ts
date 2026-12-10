// ---------------------------------------------------------------------------
// Which presses can move the planner's camera
//
// The rig's mouse buttons: the middle slides the camera and the right turns
// it; the left selects, places and carries pieces. A finger is the camera's
// from its press where the touch arbiter is off; with it on, a finger is the
// camera's only once it orbits or pinches, which CameraRig marks on the
// cockpit store (`cameraInteractionActive`), and a finger placing or lifting
// is not. The scene marks the camera's gesture by this, and the HUD's watch on
// the hall's view keeps a press for its next frame by it (T-829).
// ---------------------------------------------------------------------------

import { plannerFeatureEnabled } from "./planner-features.js";

/** A press as the browser reports it: React's pointer events and the DOM's both carry these. */
export interface Press {
  readonly pointerType: string;
  readonly button: number;
}

/** Whether a press can move the camera from the moment it goes down. */
export function isCameraNavigationPointer(press: Press): boolean {
  if (press.pointerType === "touch") return !plannerFeatureEnabled("touchArbiter");
  return press.button === 1 || press.button === 2;
}
