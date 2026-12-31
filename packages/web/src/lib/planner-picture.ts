// ---------------------------------------------------------------------------
// The picture that the planner's page opens on goes first
//
// The site's host hands out what it is asked for in one moment in no order,
// whatever priority a file is given. Asked for together with the planner's
// code, 1.2 MB, the picture and the app's own files came after 1.0 second on a
// line of 9 Mbit/s and alone after 0.35; the code came 0.1 later for it (the
// live host, eight visits each way, 28 Dec 2026). So the heavy files of the
// page's own head (home-route-preload-plugin.ts) and the page's import
// (router.tsx) wait until it is here or will not come, and the hall's
// photographs wait for that import (planner-route-start.ts).
//
// index.html asks for it, and only on an address whose room is known from the
// start. Anywhere else, and in a browser that would choose the wrong file
// (Safari before 17.2), the curtain asks for its picture itself, and nothing
// waits for it.
// ---------------------------------------------------------------------------

/** A picture that takes longer than this once the curtain stands is not waited for: the planner is what they came for. */
export const PICTURE_LATE_MS = 2_000;

export function plannerPictureOver(): Promise<void> {
  const picture = window.__vvPlannerPicture;
  if (picture === undefined || picture.over) return Promise.resolve();
  return new Promise((resolve) => {
    const limit = window.setTimeout(resolve, PICTURE_LATE_MS);
    void picture.wait.then(() => {
      window.clearTimeout(limit);
      resolve();
    });
  });
}
