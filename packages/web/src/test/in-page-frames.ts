// -----------------------------------------------------------------------------
// The production route pass's reader of a page's frames.
//
// Both functions run inside the page (page.evaluate sends their source), so
// each is self-contained and this file imports nothing; they live under src so
// that a unit test can run the very same code (in-page-frames.test.ts).
//
// No time between the two is left out. The first reading runs from the moment
// it began, and the last ends with a frame drawn after it was asked for: a
// page that stands still from beginning to end is one long frame, not none.
// -----------------------------------------------------------------------------

declare global {
  interface Window { __frameWatch?: { readonly frames: number[]; on: boolean } }
}

/** Begins to write down how long each frame of the page takes. */
export function watchFramesInPage(): void {
  const watch: NonNullable<Window["__frameWatch"]> = { frames: [], on: true };
  window.__frameWatch = watch;
  let last = performance.now();
  const tick = (now: number): void => {
    if (!watch.on) return;
    // A frame's own time can lie just before the moment that the watch began.
    watch.frames.push(Math.max(0, now - last));
    last = Math.max(last, now);
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

/** Lets the page go on for a while, and ends the watch with the next frame it draws. */
export function framesWatchedInPage(forMs: number): Promise<readonly number[]> {
  const watch = window.__frameWatch;
  if (watch === undefined) return Promise.reject(new Error("No frames are being watched: the page was left, or the watch was never begun."));
  return new Promise((resolve) => {
    setTimeout(() => {
      // Asked for behind the watch's own frame, so that one is written down first.
      requestAnimationFrame(() => {
        watch.on = false;
        delete window.__frameWatch;
        resolve(watch.frames);
      });
    }, forMs);
  });
}
