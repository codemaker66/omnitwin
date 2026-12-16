import { useEditorStore } from "../stores/editor-store.js";

// ---------------------------------------------------------------------------
// The way to the choice a save clash leaves to the person, for the controls
// that say how saving stands (the room header, the toolbox, the phone's top
// bar). While the choice waits nothing is saved, so they ask for it instead.
// The notice itself is components/editor/SaveClashNotice.
// ---------------------------------------------------------------------------

/** What a save control says while a choice between versions waits. */
export const CHOOSE_A_VERSION = "Choose a version";

/** The notice, for the keyboard to be put on. */
export const SAVE_CLASH_ID = "vv-save-clash";

/** Bring the choice back, if it was put away, and put the keyboard on it. */
export function goToSaveClash(): void {
  useEditorStore.getState().askAboutConflict();
  // Once the notice is in the page.
  requestAnimationFrame(() => { document.getElementById(SAVE_CLASH_ID)?.focus(); });
}
