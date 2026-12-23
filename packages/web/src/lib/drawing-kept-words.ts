// Where the notes drawn on the floor are kept, in the words the planner shows
// beside them: only what the device does. A device whose storage is refused or
// full keeps nothing, and the drawing lasts only as long as the tab.

export const DRAWING_KEPT_ON_DEVICE = "Drawings for this layout are kept on this device.";
export const DRAWING_KEPT_IN_TAB = "Drawings for this layout are kept in this tab until it closes.";

export function drawingKeptWords(keptOnDevice: boolean): string {
  return keptOnDevice ? DRAWING_KEPT_ON_DEVICE : DRAWING_KEPT_IN_TAB;
}
