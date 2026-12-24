import { lazy, type LazyExoticComponent } from "react";
import { isStylesheetLoadError, loadAhead } from "../route-error-boundary.js";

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
  /** Starts the chunk download for a page nobody has opened yet, unless it has
   *  been asked for already. `pressed` says that a link to the page is going
   *  down, not only being reached for. Settles when the download does; never
   *  rejects. */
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

export function lazyWithPreload<T extends LazyComponentType>(
  load: () => Promise<{ default: T }>,
): PreloadableLazyComponent<T> {
  let pending: Promise<{ default: T }> | null = null;
  let here: { default: T } | null = null;
  function request(ahead: boolean): Promise<{ default: T }> {
    if (pending !== null) return pending;
    const attempt = load();
    pending = attempt;
    attempt.then((module) => { here = module; }, (error: unknown) => {
      // A stylesheet that would not load ahead is the one failure kept. Vite
      // asks for a stylesheet once, so a second import would open the page
      // without its styling; kept, the failure reaches the route's boundary if
      // the page is opened, and that asks for the new build.
      if (ahead && isStylesheetLoadError(error)) return;
      if (pending === attempt) pending = null;
    });
    return attempt;
  }
  const loadOnce = (): Promise<{ default: T }> => request(false);
  return Object.assign(lazy(() => (here === null ? loadOnce() : alreadyHere(here))), {
    preload: (): void => {
      try {
        loadOnce().catch(() => undefined);
      } catch {
        // A loader that throws synchronously is retried and reported by render.
      }
    },
    preloadAhead: async (): Promise<void> => {
      if (pending !== null) return;
      try {
        await loadAhead(() => request(true));
      } catch {
        // Asked for again, and reported, if the page is opened.
      }
    },
  });
}
