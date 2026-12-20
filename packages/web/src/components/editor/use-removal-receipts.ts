import { useEffect } from "react";
import { postPlacementNotice } from "../../stores/placement-notice-store.js";
import { subscribeFurnitureRemoved } from "../../stores/placement-store.js";
import { isRemotePlacementKey } from "../../lib/layout-live/live-document.js";
import { piecesLabel } from "../../lib/pieces-label.js";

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
  useEffect(() => subscribeFurnitureRemoved((_ids, label, pieces) => {
    // A colleague's piece that is not saved yet is not this person's to take away: the scene drops the removal and
    // the piece comes back with the next live change (EditorBridge). It is not told of as removed, and when only
    // such pieces were chosen nothing is.
    const mine = pieces.filter((piece) => !isRemotePlacementKey(piece.id));
    const words = mine.length === pieces.length ? label : piecesLabel(mine);
    // A piece the catalogue does not know has no name to be told of: with nothing else gone, there is nothing to say.
    if (words !== "") postPlacementNotice(`Removed ${words}`, { undo: true });
  }), []);
}
