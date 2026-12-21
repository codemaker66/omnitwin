import { useEffect } from "react";
import { postPlacementNotice } from "../../stores/placement-notice-store.js";
import { subscribeFurnitureRemoved } from "../../stores/placement-store.js";
import { useEditorStore } from "../../stores/editor-store.js";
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
    // What is told of is what the editor recorded as removed: the Undo beside the words brings back that step. The
    // scene's bridge records it before the removal is announced, and leaves out what is not this person's to take
    // away, a colleague's piece that is not saved yet or is saved and not yet fetched here: that comes back with the
    // next live change. Such pieces are not told of, and when only they were chosen nothing is.
    const recorded = new Set((useEditorStore.getState().history.past.at(-1)?.removed ?? []).map(({ object }) => object.id));
    const mine = pieces.filter((piece) => recorded.has(piece.id));
    const words = mine.length === pieces.length ? label : piecesLabel(mine);
    // A piece the catalogue does not know has no name to be told of: with nothing else gone, there is nothing to say.
    if (words !== "") postPlacementNotice(`Removed ${words}`, { undo: true });
  }), []);
}
