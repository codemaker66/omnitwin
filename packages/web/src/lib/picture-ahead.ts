import type { AheadLoadable } from "./lazy-with-preload.js";
import { loadAhead } from "../route-error-boundary.js";

// ---------------------------------------------------------------------------
// The photograph a public page opens on, asked for as someone reaches for the
// link to that page. The page's code used to come first and only then name the
// picture, which left the first screen blank for as long as it took to come,
// with every smaller picture further down sharing the line.
//
// Only on reaching (lib/route-ahead.ts), never because a page has gone quiet:
// a photograph is more than most visitors who stay would thank us for. The
// browser keeps it, and gives it to the page's own <img> as that asks for it.
// ---------------------------------------------------------------------------

/** What the page's <img> says, so that both choose the same file. */
export interface OpeningPicture {
  readonly src?: string;
  readonly srcSet?: string | undefined;
  readonly sizes: string;
}

function askFor({ src, srcSet, sizes }: OpeningPicture): void {
  const picture = new Image();
  picture.setAttribute("fetchpriority", "high");
  picture.sizes = sizes;
  if (srcSet !== undefined) picture.srcset = srcSet;
  if (src !== undefined) picture.src = src;
}

/** The picture as one more thing a route opens with. `which` imports the page's
 *  own module, which knows its picture; the page is asked for beside it. */
export function pictureAhead(which: () => Promise<OpeningPicture>): AheadLoadable {
  let asked = false;
  const preloadAhead = async (): Promise<void> => {
    if (asked) return;
    asked = true;
    try {
      askFor(await loadAhead(which));
    } catch {
      // The page did not come either; opened, it asks for both again.
      asked = false;
    }
  };
  return { preload: () => { void preloadAhead(); }, preloadAhead };
}
