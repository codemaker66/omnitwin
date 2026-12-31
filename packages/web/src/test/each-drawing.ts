import { onTestFinished, vi } from "vitest";
import { turnsAsInABrowser } from "./react-turns.js";

const now = performance.now.bind(performance);
let late = 0;

/**
 * Calls `look` each time the page has changed, at the moment a browser could put the change on the screen: what a
 * drawing does by itself is done, and what React leaves for after it is not. On a busy machine a person's key, or a
 * test's own look, falls just here. The watch ends with the test.
 *
 * On a quick machine React does both in one go and there is no such moment: a browser gets the machine back only after
 * 5 ms, and a page test only when all is done. So while the watch is on, React's turns are a browser's and each reading
 * of the clock is 6 ms later than the one before.
 */
export function onEachDrawing(look: () => void): void {
  onTestFinished(turnsAsInABrowser());
  const clock = vi.spyOn(performance, "now").mockImplementation(() => now() + (late += 6));
  const watch = new MutationObserver(look);
  watch.observe(document.body, { attributes: true, characterData: true, childList: true, subtree: true });
  onTestFinished(() => {
    watch.disconnect();
    clock.mockRestore();
  });
}

/** Whether the keyboard was on a control in the very drawing that first showed it, from now on. */
export function keyboardAsDrawn(find: () => HTMLElement | null): () => boolean {
  let first: boolean | null = null;
  onEachDrawing(() => {
    const control = first === null ? find() : null;
    if (control !== null) first = document.activeElement === control;
  });
  return () => first === true;
}
