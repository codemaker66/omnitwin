// -----------------------------------------------------------------------------
// tour-keys — whether a key press is the tour's to act on.
//
// The walk listens for its keys on the window, because a <canvas> takes no
// focus, so every press anywhere on the page reaches it. Many are not meant
// for it:
//   - a press held with Ctrl, Cmd or Alt is the browser's (page zoom, find,
//     back, bookmark). Shift stays the tour's: it types + and capitals.
//   - a press a control has already answered is spent: the Walk / Dollhouse /
//     Plan switch moves on the arrows and cancels them as it does. React's
//     listener sits on its root container, below the window, so the switch
//     has answered before a window listener hears the press.
//   - a field, a select or a list takes its own keys (W and S choose an event
//     type by its first letter; the arrows step through the list).
//   - nothing behind a dialog moves: focus inside one, or a modal dialog open
//     anywhere on the page.
// This is the planner's rule for its camera keys (isCameraKeyboardInputLocked
// in lib/camera-rig.ts), kept here so the tour's first load does not carry the
// planner's keyboard module. TravelControls, WalkControls and the measure
// tool's Escape all ask it.
// -----------------------------------------------------------------------------

/** Dialogs, open or not: focus inside one keeps its keys there. */
const DIALOG = "[role='dialog'], [role='alertdialog'], dialog";
/** A modal dialog on the page: everything behind it waits. */
const OPEN_MODAL = "[aria-modal='true'], dialog[open]";

/** Controls where a key types or chooses: the key belongs to the control. */
function takesItsOwnKeys(element: Element): boolean {
  if (
    element instanceof HTMLInputElement ||
    element instanceof HTMLTextAreaElement ||
    element instanceof HTMLSelectElement
  ) {
    return true;
  }
  if (element instanceof HTMLElement && element.isContentEditable) {
    return true;
  }
  const role = element.getAttribute("role");
  return role === "textbox" || role === "listbox";
}

/**
 * Whether this key press belongs to something other than the tour: the
 * browser, a control that has used it, a control that takes its own keys, or a
 * dialog. The tour neither acts on such a press nor cancels it.
 */
export function pressBelongsElsewhere(event: KeyboardEvent): boolean {
  if (event.ctrlKey || event.metaKey || event.altKey) {
    return true;
  }
  if (event.defaultPrevented) {
    return true;
  }
  // A press is aimed at the focused element; one sent to the window itself
  // (as a test does) is read against whatever holds focus.
  const at = event.target instanceof Element ? event.target : document.activeElement;
  if (at !== null && (takesItsOwnKeys(at) || at.closest(DIALOG) !== null)) {
    return true;
  }
  return document.querySelector(OPEN_MODAL) !== null;
}
