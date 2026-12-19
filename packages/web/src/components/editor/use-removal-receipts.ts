import { useEffect } from "react";
import { postPlacementNotice } from "../../stores/placement-notice-store.js";
import { subscribeFurnitureRemoved } from "../../stores/placement-store.js";

// ---------------------------------------------------------------------------
// Taking furniture away says what went, with Undo beside it (PlacementNotice),
// whichever control took it: the keys, the phone's bar, the command deck or the
// inspector. A table goes with all its chairs, and a phone folds Undo away
// under More, so the way back stands beside the words.
//
// Mounted once, by today's planner. The chrome with a store to put things back
// in says it in its own words (planner-chrome/put-back.ts).
// ---------------------------------------------------------------------------

export function useRemovalReceipts(): void {
  useEffect(() => subscribeFurnitureRemoved((_ids, label) => {
    // A piece the catalogue does not know has no name to be told of: with nothing else gone, there is nothing to say.
    if (label !== "") postPlacementNotice(`Removed ${label}`, { undo: true });
  }), []);
}
