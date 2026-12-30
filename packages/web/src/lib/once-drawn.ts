// ---------------------------------------------------------------------------
// Waits until the browser has drawn what stands on the page now.
//
// Code that is already here is read and run the moment it is asked for, ahead
// of the next drawing. The planner's is half a second of a phone's time: with
// its files brought ahead, whoever pressed Plan looked at an empty dark screen
// for as long, although the curtain that says what is opening stood ready
// (26 Dec 2026).
// ---------------------------------------------------------------------------

/** A browser that shows the page and draws nothing in all this time will not be waited for. */
const NO_DRAWING_MS = 1_000;

/** Settles after the next drawing; at once where nobody can see the page, for then there is none. */
export function onceDrawn(): Promise<void> {
  return new Promise((resolve) => {
    if (document.visibilityState === "hidden") {
      resolve();
      return;
    }
    const limit = window.setTimeout(resolve, NO_DRAWING_MS);
    // What a frame asks for runs before it is drawn; a task of its own comes after.
    window.requestAnimationFrame(() => {
      window.setTimeout(() => {
        window.clearTimeout(limit);
        resolve();
      }, 0);
    });
  });
}
