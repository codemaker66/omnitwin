// ---------------------------------------------------------------------------
// stay-in-sight: the keyboard's new place is one that the person can see.
//
// The pages glide when they scroll (`scroll-behavior: smooth`, index.html). A
// glide that was on its way as a form folded away runs on to where it was
// going, and focus() does not stop it: it finds its button in sight at that
// moment, moves nothing, and the page then comes to rest with the button off
// the screen. So the button is brought into sight at once, and again whenever
// the page still moves in the second after, which ends the glide too.
//
// Whoever scrolls, points or types has the page from then on.
// ---------------------------------------------------------------------------

/** Longer than a browser glides: up to three quarters of a second. */
const GLIDE_MS = 1_000;

/** What only a person does to a page. */
export const BY_HAND = ["wheel", "touchstart", "pointerdown", "keydown"] as const;

/** Gives `target` the keyboard and keeps it in sight until the page has come to rest. */
export function focusInSight(target: HTMLElement): void {
  const show = (): void => { target.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" }); };
  const watch = new AbortController();
  const stop = (): void => { watch.abort(); };

  target.focus({ preventScroll: true });
  show();
  // In the capture phase, because the scrolling of a panel within the page is told to nobody above it.
  window.addEventListener("scroll", () => { if (document.activeElement === target) show(); else stop(); }, { capture: true, passive: true, signal: watch.signal });
  for (const kind of BY_HAND) window.addEventListener(kind, stop, { capture: true, passive: true, signal: watch.signal });
  window.setTimeout(stop, GLIDE_MS);
}
