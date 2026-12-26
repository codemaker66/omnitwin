import { useEffect, useMemo, useRef, type FocusEvent, type PointerEvent } from "react";
import { isPlannerArrivalPath } from "../components/shared/arrival-media.js";
import { connectionIsSlow, dataSaverOn } from "./connection.js";
import { currentDeviceContext, deviceFormFactor, type DeviceContext } from "./device-tier.js";
import { nextPageOnItsWay } from "./new-page.js";
import { codeAheadSince, hearPresses } from "./route-ahead.js";

// ---------------------------------------------------------------------------
// Fetches the planner's code for the next page when someone reaches for a Plan
// link (T-685): the intent preloading X Engineering added to x.com. A pointer
// that comes to rest on the link for 100 ms counts, as do keyboard focus and a
// mouse or pen press; a link that merely scrolls under a still pointer does
// not, because only a moving pointer starts the wait. A finger landing on the
// link does not either: it may be the start of a scroll, and a real tap
// navigates at once, to a page whose own HTML starts the same files. The public
// Plan links are whole-page loads, so the files go to the browser's cache for
// the planner page to find; the staff header's opens inside the app. On a slow
// line only the press counts: 1.3 MB for a link somebody only tabbed past would
// keep it busy for ten seconds.
//
// A press on a link to another page lets the files that are still to come wait:
// that page needs the line first. They go on once it has come and has finished.
//
// index.html defines the fetch (home-route-preload-plugin.ts). In development
// it does not exist, and this does nothing.
// ---------------------------------------------------------------------------

export const PLANNER_INTENT_REST_MS = 100;

/** While the files wait for a page to finish: calls that wait off. */
let waiting: (() => void) | null = null;

/** Fetches the planner's code for the next page, or goes on with it: `atOnce`
 *  files at a time, all of them when somebody has reached for the planner. */
export function prefetchPlanner(atOnce?: number): void {
  waiting?.();
  waiting = null;
  window.__vvPlannerPrefetch?.(atOnce);
  hearPresses(stepAside);
}

function prefetchPlannerWhenIdle(): void {
  prefetchPlanner(PLANNER_IDLE_AT_ONCE);
}

function stepAside(next: URL): void {
  if (isPlannerArrivalPath(next.pathname)) return;
  const left = window.__vvPlannerPrefetchWait?.() === true;
  if (!left && waiting === null) return;
  waiting?.();
  waiting = oncePageHasFinished(prefetchPlannerWhenIdle);
}

export interface PlannerIntentHandlers {
  readonly onPointerMove: (event: PointerEvent<HTMLAnchorElement>) => void;
  readonly onPointerLeave: () => void;
  readonly onPointerDown: (event: PointerEvent<HTMLAnchorElement>) => void;
  readonly onFocus: (event: FocusEvent<HTMLAnchorElement>) => void;
}

/** Handlers to spread on a link to the planner. */
export function usePlannerIntent(): PlannerIntentHandlers {
  const rest = useRef<number | null>(null);
  useEffect(() => () => {
    if (rest.current !== null) window.clearTimeout(rest.current);
  }, []);
  return useMemo(() => {
    const reach = (): void => { if (!connectionIsSlow()) prefetchPlanner(); };
    const cancel = (): void => {
      if (rest.current !== null) window.clearTimeout(rest.current);
      rest.current = null;
    };
    return {
      // Each move restarts the wait, so only a pointer at rest counts. A touch
      // has no hover, and its landing may be a scroll (onPointerDown).
      onPointerMove: (event) => {
        if (event.pointerType === "touch") return;
        cancel();
        rest.current = window.setTimeout(() => {
          rest.current = null;
          reach();
        }, PLANNER_INTENT_REST_MS);
      },
      onPointerLeave: cancel,
      onPointerDown: (event) => {
        cancel();
        if (event.pointerType !== "touch") prefetchPlanner();
      },
      onFocus: reach,
    };
  }, []);
}

// ---------------------------------------------------------------------------
// On a phone, the front door also fetches the planner's code by itself once
// its own page has finished (the owner's choice, 6 Nov 2026). A phone has no
// hover to show intent, and a press comes too late to hide 1.3 MB on 4G.
// "Finished" means all of these:
// - the hero has settled (the front door passes it in);
// - the page's load event has fired;
// - no file has finished for PLANNER_IDLE_QUIET_MS, other than what is brought
//   for the pages people go to from here (route-ahead.ts);
// - nothing the page started is still arriving: an image begun but not complete
//   (the room posters wait for the hero), or a font still loading. A file in
//   flight shows up only when it ends, so quiet alone cannot tell.
// At the latest it fetches PLANNER_IDLE_CAP_MS after load. It never fetches
// from a hidden tab, and never on a phone whose Data Saver is on (Safari has
// no such setting to read). While a page that somebody has left this one for is
// still on its way, nothing counts as finished, the latest moment included:
// both waits are then counted anew. Files that stepped aside for that page go on
// once it has finished in the same sense.
// ---------------------------------------------------------------------------

export const PLANNER_IDLE_QUIET_MS = 1_500;
export const PLANNER_IDLE_CAP_MS = 15_000;
/** How many files this fetch has on their way at a time. All of them at once
 *  held a phone's line for a second after a press on another link (the about
 *  page came after 1.1 s, 25 Dec 2026); four, of about 50 KB each, fill the
 *  line and leave it soon. */
export const PLANNER_IDLE_AT_ONCE = 4;

/** Whether this visit may spend data on the planner unasked: a phone, with Data Saver off. */
export function plannerIdlePrefetchAllowed(context: DeviceContext, saveData: boolean): boolean {
  return deviceFormFactor(context) === "phone" && !saveData;
}

/**
 * How far below the screen a lazy picture counts as already asked for: the
 * smaller of these two, so every engine has asked for it. Measured on
 * 12 Dec 2026 at three screen heights, counting requests at the server:
 * - WebKit 26.4 asks for lazy pictures as far below as the screen is tall.
 *   At 343 px it asked up to 300 px (not 350); at 659, up to 600 (not 700);
 *   at 1,200, up to 1,200 (not 1,600).
 * - Chromium 147 asked to at least 1,600 px at all three.
 * Sideways, as in the room rail, nothing counts this way.
 */
const LAZY_ASKED_MARGIN_MAX_PX = 300;
const LAZY_ASKED_MARGIN_SHARE = 0.5;

/**
 * Whether a picture on the page is still arriving. Neither engine reports this
 * directly. Chromium leaves currentSrc empty until the first byte; WebKit sets
 * it on lazy pictures it has never asked for. So a picture counts when it is
 * not complete and any of these holds:
 * - part of it has come (both engines then know its width);
 * - it is eager, so it was asked for when it joined the page;
 * - it is lazy and on the screen, or close enough below it that every engine
 *   has asked for it. A picture with no box (display: none) reports a box of
 *   all zeros, so it never counts this way.
 */
function pictureStillArriving(image: HTMLImageElement): boolean {
  if (image.complete) return false;
  if (image.naturalWidth > 0) return true;
  if (image.getAttribute("loading")?.toLowerCase() !== "lazy") return true;
  const box = image.getBoundingClientRect();
  const below = Math.min(LAZY_ASKED_MARGIN_MAX_PX, LAZY_ASKED_MARGIN_SHARE * window.innerHeight);
  return box.bottom > 0 && box.top < window.innerHeight + below && box.right > 0 && box.left < window.innerWidth;
}

/** Whether the page is still bringing in something it started: a picture (above) or a font. */
function pageStillLoading(): boolean {
  const fonts = (document as { readonly fonts?: FontFaceSet }).fonts;
  if (fonts !== undefined && fonts.status === "loading") return true;
  return Array.from(document.querySelectorAll("img")).some(pictureStillArriving);
}

/** Calls `run` once the page on the screen has finished (above). What comes back calls that off. */
function oncePageHasFinished(run: () => void): () => void {
  let quiet: number | null = null;
  let cap: number | null = null;
  let observer: PerformanceObserver | null = null;
  let done = false;

  function stop(): void {
    done = true;
    if (quiet !== null) window.clearTimeout(quiet);
    if (cap !== null) window.clearTimeout(cap);
    observer?.disconnect();
    window.removeEventListener("load", watch);
    document.removeEventListener("visibilitychange", runOnceShown);
  }
  function runNow(): void {
    if (done) return;
    document.removeEventListener("visibilitychange", runOnceShown);
    if (nextPageOnItsWay()) {
      waitAnew();
      return;
    }
    // A tab nobody is looking at waits until it is shown.
    if (document.visibilityState === "hidden") {
      document.addEventListener("visibilitychange", runOnceShown);
      return;
    }
    stop();
    run();
  }
  function runOnceShown(): void {
    if (document.visibilityState !== "hidden") runNow();
  }
  function onQuiet(): void {
    quiet = null;
    if (!nextPageOnItsWay() && pageStillLoading()) waitForQuiet();
    else runNow();
  }
  function waitForQuiet(): void {
    if (quiet !== null) window.clearTimeout(quiet);
    quiet = window.setTimeout(onQuiet, PLANNER_IDLE_QUIET_MS);
  }
  function waitAnew(): void {
    if (cap !== null) window.clearTimeout(cap);
    cap = window.setTimeout(runNow, PLANNER_IDLE_CAP_MS);
    waitForQuiet();
  }
  function watch(): void {
    // Each file that finishes starts the quiet wait again.
    try {
      observer = new PerformanceObserver((files) => {
        if (files.getEntries().some((file) => file.startTime < codeAheadSince())) waitForQuiet();
      });
      observer.observe({ type: "resource" });
    } catch {
      observer = null;
    }
    waitAnew();
  }

  if (document.readyState === "complete") watch();
  else window.addEventListener("load", watch, { once: true });
  return stop;
}

/** On a phone, fetches the planner's code once the front door has finished (above); `ready`: the hero has settled. */
export function usePlannerIdlePrefetch(ready: boolean): void {
  useEffect(() => {
    if (!ready || !plannerIdlePrefetchAllowed(currentDeviceContext(), dataSaverOn())) return;
    return oncePageHasFinished(prefetchPlannerWhenIdle);
  }, [ready]);
}
