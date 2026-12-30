// ---------------------------------------------------------------------------
// stay-in-sight: the keyboard's new place is one that the person can see.
//
// The pages glide when they scroll (`scroll-behavior: smooth`, index.html). A
// glide that was on its way as a form folded away runs on to where it was
// going, and focus() does not stop it: it finds its button in sight at that
// moment, moves nothing, and the page then comes to rest with the button off
// the screen. So the button is brought into sight at once, and again whenever
// the page still moves, which ends the glide too, until the page has stood
// still for a few drawings.
//
// Whoever scrolls, points or types has the page from then on. A screen reader, a
// voice or a script moves it and touches nothing, so nobody can tell it from a
// glide: that is why it is held no longer than a glide needs.
// ---------------------------------------------------------------------------

/** Longer than a browser glides: up to three quarters of a second. A page that never stands still is held no longer. */
const GLIDE_MS = 1_000;
/** So many drawings in a row without a move, and the page has come to rest: a glide moves it at each. */
const STILL = 6;

/** What only a person does to a page. */
export const BY_HAND = ["wheel", "touchstart", "pointerdown", "keydown"] as const;

/** Gives `target` the keyboard and keeps it in sight until the page has come to rest. */
export function focusInSight(target: HTMLElement): void {
  const show = (): void => { target.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" }); };
  const watch = new AbortController();
  const stop = (): void => { watch.abort(); };
  let still = 0;
  // A move is told before the drawing that shows it.
  const drawn = (): void => {
    still += 1;
    if (still >= STILL) stop();
    if (!watch.signal.aborted) window.requestAnimationFrame(drawn);
  };

  target.focus({ preventScroll: true });
  show();
  // In the capture phase, because the scrolling of a panel within the page is told to nobody above it.
  window.addEventListener("scroll", () => {
    still = 0;
    if (document.activeElement === target) show(); else stop();
  }, { capture: true, passive: true, signal: watch.signal });
  for (const kind of BY_HAND) window.addEventListener(kind, stop, { capture: true, passive: true, signal: watch.signal });
  window.requestAnimationFrame(drawn);
  window.setTimeout(stop, GLIDE_MS);
}
