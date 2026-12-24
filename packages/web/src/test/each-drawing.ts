import { onTestFinished } from "vitest";

/**
 * Calls `look` each time the page has changed, at the moment a browser could put the change on the screen: what a
 * drawing does by itself is done, and what React leaves for after it is not. On a busy machine a person's key, or a
 * test's own look, falls just here. The watch ends with the test.
 */
export function onEachDrawing(look: () => void): void {
  const watch = new MutationObserver(look);
  watch.observe(document.body, { attributes: true, characterData: true, childList: true, subtree: true });
  onTestFinished(() => { watch.disconnect(); });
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
