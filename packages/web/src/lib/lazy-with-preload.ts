import { lazy, type LazyExoticComponent } from "react";
import { loadAhead } from "../route-error-boundary.js";
import { pageStylesInPlace, pageStylesNamed, watchPageStyles } from "./page-styles.js";

// ---------------------------------------------------------------------------
// lazyWithPreload — React.lazy whose chunk can be requested before it renders
//
// Guarded routes render their page only after the account check resolves, so
// a plain lazy() page starts downloading only then. preload() lets the route
// request the same chunk as soon as it matches, while the guard still decides
// whether the page may render. Both paths share one import, so the chunk and
// its stylesheets are requested once.
//
// A failed early request is forgotten rather than cached: the render-time
// import then makes its own attempt and reports its own error through the
// usual Suspense/error-boundary path, exactly as a plain lazy() page would.
// A page is here once its code is and its stylesheets are, also those that it
// shares with another page, which Vite does not wait for (lib/page-styles.ts).
//
// preloadAhead() is the same request made before anyone has opened the page:
// someone has reached for its link, or the page they are on has finished
// (lib/route-ahead.ts). Its failure costs nothing there and then, least of all
// a reload of the page they are still using.
//
// Code that is already here is drawn at once. React.lazy asks a promise, and a
// promise answers a moment later even when it has long been settled, so a page
// that was ready still opened on its waiting line. React then holds back what
// comes next for up to half a second after such a line, so that they do not
// flicker past, and a staff page stands behind three of these in a row.
// ---------------------------------------------------------------------------

export interface Preloadable {
  /** Starts (or joins) the chunk download. Never throws; never rejects. */
  readonly preload: () => void;
}

export interface AheadLoadable extends Preloadable {
  /** Starts (or joins) the chunk download for a page nobody has opened yet.
   *  `pressed` says that a link to the page is going down, not only being
   *  reached for. Settles when the download does; never rejects. */
  readonly preloadAhead: (pressed?: boolean) => Promise<void>;
}

/** The component types React.lazy itself accepts (its own type constraint). */
type LazyComponentType = Parameters<typeof lazy>[0] extends () => Promise<{ default: infer C }> ? C : never;

export type PreloadableLazyComponent<T extends LazyComponentType> = LazyExoticComponent<T> & AheadLoadable;

/** A promise for something already here, which says so while it is being asked.
 *  React.lazy looks for the answer straight after asking and then never waits. */
function alreadyHere<M>(module: M): Promise<M> {
  const settled = Promise.resolve(module);
  const then: Promise<M>["then"] = (whenHere, whenNot) => (whenHere === undefined || whenHere === null
    ? settled.then(whenHere, whenNot)
    : new Promise((resolve) => { resolve(whenHere(module)); }));
  return Object.assign(Promise.resolve(module), { then });
}

/** `first`: what has to be done before the page's code is asked for. */
export function lazyWithPreload<T extends LazyComponentType>(
  load: () => Promise<{ default: T }>,
  first?: () => Promise<void>,
): PreloadableLazyComponent<T> {
  watchPageStyles();
  let pending: Promise<{ default: T }> | null = null;
  let here: { default: T } | null = null;
  async function wholePage(): Promise<{ default: T }> {
    if (first !== undefined) await first();
    const code = load();
    const styles = pageStylesNamed();
    const module = await code;
    await pageStylesInPlace(styles);
    return module;
  }
  function request(): Promise<{ default: T }> {
    if (pending !== null) return pending;
    const attempt = wholePage();
    pending = attempt;
    attempt.then((module) => { here = module; }, () => { pending = null; });
    return attempt;
  }
  const loadOnce = (): Promise<{ default: T }> => (here === null ? request() : alreadyHere(here));
  return Object.assign(lazy(loadOnce), {
    preload: (): void => {
      loadOnce().catch(() => undefined);
    },
    preloadAhead: async (): Promise<void> => {
      try {
        await (pending ?? loadAhead(request));
      } catch {
        // Asked for again, and reported, if the page is opened.
      }
    },
  });
}
