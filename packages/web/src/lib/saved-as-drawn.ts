import { flushAutoSave } from "../components/editor/EditorBridge.js";
import {
  captureEditorSession,
  isCurrentEditorSession,
  isEditorGestureActive,
  useEditorStore,
} from "../stores/editor-store.js";

// ---------------------------------------------------------------------------
// savedAsDrawn — for whatever leaves the planner next (a PDF, a link, a plan
// sent to the venue): is the plan on screen the plan the server holds?
//
// flushAutoSave answers for one save. A save carries the pieces as they stood
// when it left, so it can land, and be answered true, while a chair moved on
// the way is still unsaved; what is made from the server then is already out
// of date. This saves again until nothing is unsaved.
//
// It is bounded twice. A guest's saves are counted by the hour, so a plan that
// changes under every save is given up on; and a save nobody answers, or a
// piece that is never put down, must not hold the person for ever. It answers
// false whenever it cannot say yes. The work itself is not lost by that: it
// stays unsaved, and the planner's own automatic save goes on with it.
//
// At the moment it answers true, the pieces on screen are the pieces saved.
// ---------------------------------------------------------------------------

/** The saves one call may ask for. */
export const SAVES_AT_MOST = 5;
/** The longest one call may take, from the first save to its answer. */
export const SAVED_AS_DRAWN_LIMIT_MS = 30_000;
/** How often to look whether the piece in hand has been put down. */
const IN_HAND_CHECK_MS = 100;

const pause = (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms); });

async function saveUntilNothingIsUnsaved(isOver: () => boolean): Promise<boolean> {
  const session = captureEditorSession();
  for (let saves = 0; saves < SAVES_AT_MOST; saves += 1) {
    // The store saves nothing in the middle of a move: wait for the piece to
    // be put down, rather than call that a failed save.
    while (useEditorStore.getState().isDirty && isEditorGestureActive()) {
      await pause(IN_HAND_CHECK_MS);
      if (isOver() || !isCurrentEditorSession(session)) return false;
    }
    const landed = await flushAutoSave();
    if (isOver() || !isCurrentEditorSession(session)) return false;
    const { isDirty, isSaving } = useEditorStore.getState();
    if (landed && !isDirty && !isSaving) return true;
    // Refused or failed, unless a piece was picked up just before it went.
    if (!landed && !isEditorGestureActive()) return false;
  }
  return false;
}

/** Saves until nothing is unsaved. False when it cannot, for any reason. */
export async function savedAsDrawn(): Promise<boolean> {
  let over = false;
  let limit: ReturnType<typeof setTimeout> | undefined;
  const tooLong = new Promise<false>((resolve) => {
    limit = setTimeout(() => {
      over = true;
      resolve(false);
    }, SAVED_AS_DRAWN_LIMIT_MS);
  });
  try {
    return await Promise.race([saveUntilNothingIsUnsaved(() => over), tooLong]);
  } finally {
    clearTimeout(limit);
  }
}
