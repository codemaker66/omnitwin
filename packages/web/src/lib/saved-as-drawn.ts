import { flushAutoSave } from "../components/editor/EditorBridge.js";
import {
  captureEditorSession,
  isCurrentEditorSession,
  isEditorGestureActive,
  useEditorStore,
} from "../stores/editor-store.js";

// ---------------------------------------------------------------------------
// savedAsDrawn — for whatever leaves the planner next (a PDF, a link, a plan
// sent to the venue): is everything on screen saved?
//
// flushAutoSave answers for one save. A save carries the pieces as they stood
// when it left, so it can land, and be answered true, while a chair moved on
// the way is still unsaved; what is made from the server then is already out
// of date. This saves again until nothing is unsaved.
//
// Whether anything is unsaved is read from the editor store, not from the
// flush's own answer: a flush that meets a save already on its way, started
// by the automatic save or by another caller, answers false at once, though
// that save may carry everything on screen. It is the store's own test of
// "nothing unsaved": no change waiting, no save on its way, and no revision
// conflict standing. A conflict stands once a save of this tab's has met
// another tab's newer layout. While it stands the server holds that layout,
// whatever this one shows, and no save settles it (the store saves nothing
// until the person chooses), so it answers false at once and asks for no save.
//
// A newer layout that this tab has not met is not seen. A guest plan has no
// live layer, so a tab learns of another's save only when a save of its own
// is refused, and a plan with nothing unsaved sends none: it answers true, and
// what is made from the server then shows the other tab's layout.
//
// It is bounded twice. A guest's saves are counted by the hour, so a plan that
// changes under every save is given up on; and a save nobody answers, or a
// piece that is never put down, must not hold the person for ever. It answers
// false whenever it cannot say yes. The work itself is not lost by that: it
// stays unsaved, and the planner's own automatic save goes on with it. A
// caller that stops waiting aborts its signal, and no save is started for it
// after that. A save already on its way lands as it would have; so does the
// one save a flush still under way may send after it, which carries what the
// automatic save was about to send (the flush took over its timer).
//
// The 30 seconds are not shorter than the API's own deadline for one save: a
// request waits at most 20 seconds for a database connection, and its socket
// is dropped after 30 silent seconds. A save this stops waiting for is not cut
// off. It lands or fails as it would have, and the next call waits for it
// before saving anything more, so nothing is sent twice.
//
// At the moment it answers true, the pieces on screen are the pieces this tab
// last saved, and no clash it has met stands.
// ---------------------------------------------------------------------------

/** The saves one call may ask for. */
export const SAVES_AT_MOST = 5;
/** The longest one call may take, from the first save to its answer. */
export const SAVED_AS_DRAWN_LIMIT_MS = 30_000;
/** How often to look whether the piece in hand has been put down. */
const IN_HAND_CHECK_MS = 100;

const pause = (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms); });

/** Another tab's layout is the one saved, until the person chooses between the two. */
const conflictStands = (): boolean => useEditorStore.getState().saveConflict !== null;

async function saveUntilNothingIsUnsaved(isOver: () => boolean): Promise<boolean> {
  const session = captureEditorSession();
  if (conflictStands()) return false;
  for (let saves = 0; saves < SAVES_AT_MOST; saves += 1) {
    // The store saves nothing in the middle of a move: wait for the piece to
    // be put down, rather than call that a failed save.
    while (useEditorStore.getState().isDirty && isEditorGestureActive()) {
      await pause(IN_HAND_CHECK_MS);
      if (isOver() || !isCurrentEditorSession(session)) return false;
    }
    const landed = await flushAutoSave();
    if (isOver() || !isCurrentEditorSession(session)) return false;
    // A save that met another tab's newer layout: no further save settles it.
    if (conflictStands()) return false;
    const { isDirty, isSaving } = useEditorStore.getState();
    // Nothing unsaved and nothing on its way, whoever's save it was.
    if (!isDirty && !isSaving) return true;
    // Refused or failed, unless a piece was picked up just before it went, or
    // a save is still on its way (the next flush waits for it).
    if (!landed && !isSaving && !isEditorGestureActive()) return false;
  }
  return false;
}

/**
 * Saves until nothing is unsaved. False when it cannot, for any reason, and
 * at once when `signal` is aborted: its caller has stopped waiting.
 */
export async function savedAsDrawn(signal?: AbortSignal): Promise<boolean> {
  if (signal?.aborted === true) return false;
  let over = false;
  let limit: ReturnType<typeof setTimeout> | undefined;
  let stop = (): void => undefined;
  const ended = new Promise<false>((resolve) => {
    stop = () => {
      over = true;
      resolve(false);
    };
    limit = setTimeout(stop, SAVED_AS_DRAWN_LIMIT_MS);
  });
  signal?.addEventListener("abort", stop);
  try {
    return await Promise.race([saveUntilNothingIsUnsaved(() => over), ended]);
  } finally {
    clearTimeout(limit);
    signal?.removeEventListener("abort", stop);
  }
}
