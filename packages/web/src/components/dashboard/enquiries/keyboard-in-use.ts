function isField(element: Element): boolean {
  return element instanceof HTMLTextAreaElement || element instanceof HTMLInputElement
    || element instanceof HTMLSelectElement || (element instanceof HTMLElement && element.isContentEditable);
}

function dialogOpen(): boolean {
  return document.querySelector('[aria-modal="true"]:not([aria-hidden="true"])') !== null;
}

/** Whether somebody is writing, anywhere on the page, or has a dialog open over it. */
export function writingNow(): boolean {
  return dialogOpen() || (document.activeElement !== null && isField(document.activeElement));
}

/** Whether the keyboard is somewhere that an answer landing in the desk must
 *  not take it from: a dialog over the page (Find), another part of the page,
 *  or a field being typed in. The confirmation being answered does not count. */
export function keyboardInUse(desk: HTMLElement | null): boolean {
  if (dialogOpen()) return true;
  const active = document.activeElement;
  if (active === null || active === document.body || desk === null || active.contains(desk)) return false;
  if (!desk.contains(active)) return true;
  return isField(active) && active.closest(".enq-confirm") === null;
}
