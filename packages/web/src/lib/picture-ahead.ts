import type { PictureSource } from "../components/shared/SiteImage.js";
import type { AheadLoadable } from "./lazy-with-preload.js";
import { loadAhead } from "../route-error-boundary.js";

// ---------------------------------------------------------------------------
// The picture that a page opens on, asked for before the page can name it. The
// browser keeps it, and gives it to the page's own <img> as that asks for it.
//
// A public page's photograph is asked for as someone reaches for the link to
// that page (`pictureAhead`). The page's code used to come first and only then
// name the picture, which left the first screen blank for as long as it took to
// come, with every smaller picture further down sharing the line. Only on
// reaching (lib/route-ahead.ts), not because a page has gone quiet: a
// photograph is more than most visitors who stay would thank us for.
//
// Two come by themselves all the same. The planner's curtain: the public pages
// whose main button opens the planner ask for its picture once they have
// finished, as they do for its page (lib/planner-intent.ts); for a saved plan
// lib/planner-route-start.ts asks, so that it comes before the hall's
// photographs. And About's, on a phone's front door, where the planner's large
// files follow and a press would wait behind them for it (router.tsx).
// ---------------------------------------------------------------------------

/** What the page's picture says (components/shared/SiteImage.tsx), so that both choose the same file. */
export interface OpeningPicture {
  readonly src?: string;
  readonly srcSet?: string | undefined;
  readonly sizes: string;
  readonly sources?: readonly PictureSource[];
}

/** Asks for a picture with the haste of a page's first. Settles once it is there, or will not come. */
export function askForPicture({ src, srcSet, sizes, sources = [] }: OpeningPicture): Promise<void> {
  const image = new Image();
  const settled = new Promise<void>((resolve) => {
    image.onload = () => { resolve(); };
    image.onerror = () => { resolve(); };
  });
  if (sources.length > 0) {
    // Before the image has an address of its own: it would ask for that one.
    document.createElement("picture").append(...sources.map((one) => {
      const source = document.createElement("source");
      if (one.type !== undefined) source.type = one.type;
      if (one.media !== undefined) source.media = one.media;
      if (one.sizes !== undefined) source.sizes = one.sizes;
      source.srcset = one.srcSet;
      return source;
    }), image);
  }
  image.setAttribute("fetchpriority", "high");
  image.sizes = sizes;
  if (srcSet !== undefined) image.srcset = srcSet;
  if (src !== undefined) image.src = src;
  return settled;
}

/** The picture as one more thing a route opens with. `which` imports the page's
 *  own module, which knows its picture; the page is asked for beside it. */
export function pictureAhead(which: () => Promise<OpeningPicture>): AheadLoadable {
  let asked = false;
  const preloadAhead = async (): Promise<void> => {
    if (asked) return;
    asked = true;
    try {
      void askForPicture(await loadAhead(which));
    } catch {
      // The page did not come either; opened, it asks for both again.
      asked = false;
    }
  };
  return { preload: () => { void preloadAhead(); }, preloadAhead };
}
