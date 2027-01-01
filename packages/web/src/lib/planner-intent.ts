import { useEffect, useMemo, useRef, type FocusEvent, type PointerEvent } from "react";
import { isPlannerArrivalPath, openingPictureHere, resolveArrivalMedia } from "../components/shared/arrival-media.js";
import { connectionIsSlow, dataSaverOn } from "./connection.js";
import { currentDeviceContext, deviceFormFactor, type DeviceContext } from "./device-tier.js";
import { focusedByKeyboard } from "./focused-by-keyboard.js";
import { nextPageOnItsWay } from "./new-page.js";
import { askForPicture } from "./picture-ahead.js";
import { codeAheadSince, hearDepartures } from "./route-ahead.js";

// ---------------------------------------------------------------------------
// Fetches the planner's code for the next page when someone reaches for a Plan
// link (T-685): the intent preloading X Engineering added to x.com. A pointer
// that comes to rest on the link for 100 ms counts, as does keyboard focus that
// stays as long; a link that merely scrolls under a still pointer does not,
// because only a moving pointer starts the wait. A finger landing on the link
// does not either, nor the focus that its tap brings with it: it may be the
// start of a scroll. On a slow line none of this counts: 1.3 MB for a link
// somebody only tabbed past would keep it busy for ten seconds.
//
// The staff header's link opens inside the app. The files are all there is to
// bring, and they come at once, for a mouse or pen press too, on a slow line as
// well. The public Plan links load the planner whole: its page comes first
// (below), then the picture that its curtain opens on, unless that is here
// already, and its files go to the browser's cache for that page to find. They
// come in portions, and none are asked for at the press, by whatever: the page
// names them itself, and a hundred requests just before it held it back.
//
// A click on a link to another page calls off the files that are still coming:
// that page needs the line first. They are asked for again once it has come and
// has finished. The picture is left to come: called off, it freed nothing, for
// the site's host has handed all of it to the line by then (28 Dec 2026).
//
// index.html defines the fetch (home-route-preload-plugin.ts). In development
// it does not exist, and this does nothing.
// ---------------------------------------------------------------------------

export const PLANNER_INTENT_REST_MS = 100;

/** The planner as the public pages' own links open it. */
export const PUBLIC_PLAN = "/plan?space=grand-hall";

/** How long a page's own photographs wait for the picture below at the most: its answer may never come. */
export const PICTURE_WAIT_MS = 5_000;

/** The files that the picture below may be, once it has been asked for. */
let pictureFiles = "";

/**
 * Asks for the picture that the page of `PUBLIC_PLAN` opens on: the hall, over which its curtain says what it is doing. In
 * the browser's cache by the press, it stands from that page's first frame; asked for by the page, it took half a second
 * more on a phone, and the screen was dark until then. Settles once it is here or will not come, or when there is none to
 * bring.
 */
async function bringCurtainPicture(): Promise<void> {
  const plate = dataSaverOn() ? null : resolveArrivalMedia(new URL(PUBLIC_PLAN, window.location.origin));
  if (plate === null) return;
  const opening = openingPictureHere(plate);
  pictureFiles = opening.srcSet;
  await askForPicture(opening);
}

/** The same for a page whose own photographs come behind it: settles after five seconds in any case. */
async function curtainPictureFirst(): Promise<void> {
  let limit = 0;
  const late = new Promise<void>((resolve) => { limit = window.setTimeout(resolve, PICTURE_WAIT_MS); });
  await Promise.race([bringCurtainPicture(), late]);
  window.clearTimeout(limit);
}

/** While the files wait for a page to finish: calls that wait off. */
let waiting: (() => void) | null = null;

/** Fetches the planner's code for the next page, or what is still to come of it. */
function prefetchPlanner(atOnce: boolean): void {
  waiting?.();
  waiting = null;
  window.__vvPlannerPrefetch?.(atOnce);
  hearDepartures(stepAside);
}

const bringPlannerAlong = (): void => { prefetchPlanner(false); };

function stepAside(next: URL): void {
  if (isPlannerArrivalPath(next.pathname)) return;
  if (window.__vvPlannerPrefetchStop?.() !== true) return;
  waiting?.();
  waiting = oncePageHasFinished(bringPlannerAlong);
}

export interface PlannerIntentHandlers {
  readonly onPointerMove: (event: PointerEvent<HTMLAnchorElement>) => void;
  readonly onPointerLeave: () => void;
  readonly onPointerDown: (event: PointerEvent<HTMLAnchorElement>) => void;
  readonly onFocus: (event: FocusEvent<HTMLAnchorElement>) => void;
  readonly onBlur: () => void;
}

/** Handlers to spread on a link to the planner. */
export function usePlannerIntent(): PlannerIntentHandlers {
  const rest = useRef<number | null>(null);
  useEffect(() => () => {
    if (rest.current !== null) window.clearTimeout(rest.current);
  }, []);
  return useMemo(() => {
    const cancel = (): void => {
      if (rest.current !== null) window.clearTimeout(rest.current);
      rest.current = null;
    };
    // With all files asked for at once, the page's 12 KB came after them: half of the presses waited 1.3 to 1.8 s for it
    // on a line of 9 Mbit/s. Asked for at the press, they held a quick line up by 65 ms (27 Dec 2026).
    const loadsThePage = (link: HTMLAnchorElement): boolean => link.getAttribute("href") === PUBLIC_PLAN;
    const reachFor = (link: HTMLAnchorElement): void => {
      cancel();
      const pageFirst = loadsThePage(link);
      if (pageFirst) bringPlannerPage("immediate");
      rest.current = window.setTimeout(() => {
        rest.current = null;
        if (connectionIsSlow()) return;
        if (pageFirst) void bringCurtainPicture();
        prefetchPlanner(!pageFirst);
      }, PLANNER_INTENT_REST_MS);
    };
    return {
      // Each move restarts the wait, so only a pointer at rest counts. A touch
      // has no hover, and its landing may be a scroll (onPointerDown).
      onPointerMove: (event) => { if (event.pointerType !== "touch") reachFor(event.currentTarget); },
      onPointerLeave: cancel,
      onPointerDown: (event) => {
        cancel();
        if (event.pointerType !== "touch" && !loadsThePage(event.currentTarget)) prefetchPlanner(true);
      },
      onFocus: (event) => { if (focusedByKeyboard(event.currentTarget)) reachFor(event.currentTarget); },
      onBlur: cancel,
    };
  }, []);
}

// ---------------------------------------------------------------------------
// The public pages' Plan links load the planner whole, so with every file of it
// here a press still had to ask our server for its page, 12 KB, and to wait
// behind whatever else was on the line. Chrome and Edge can be told to have a
// page ready ("speculation rules"): they ask for it, run none of its code, and
// open it from memory for as long as it is fresh, five minutes. After that, and
// in every other browser, a press asks for it as before.
//
// They ask for it last of all that is on the line, and a press waits for one
// that is on its way; a page that only the press asks for comes first of all. So
// it goes ahead of the planner's files and, on a phone, of the rooms'
// photographs, and is left to the press while pictures of this page's own
// are still coming. Its letters do not hold it back: the front door's are on
// their way when its photograph has come, for a second more on a weak line.
//
// Firefox knows no such rules. Safari has since 27.3 (14 Dec 2026), and is left
// out until somebody has tried it on an iPhone: by its source it asks at once
// whatever a rule says, and keeps the page without any limit of age, so a tab
// left open over a release would open the planner of before.
// ---------------------------------------------------------------------------

/** How soon the browser asks: at once, or as somebody rests a pointer on a link to it or presses one. */
type PageAhead = "immediate" | "moderate";

/** Chrome's and Edge's rules: of the browsers that know any, only those can prerender as well. */
function takesRules(): boolean {
  return "prerendering" in document && typeof HTMLScriptElement.supports === "function" && HTMLScriptElement.supports("speculationrules");
}

/** Stays for as long as the document does: the other public pages have the same link. */
function bringPlannerPage(eagerness: PageAhead): void {
  if (!takesRules() || dataSaverOn() || document.head.querySelector(`script[data-planner-page="${eagerness}"]`) !== null || picturesStillArriving()) return;
  const rules = document.createElement("script");
  rules.type = "speculationrules";
  rules.dataset["plannerPage"] = eagerness;
  rules.textContent = JSON.stringify({ prefetch: [{ urls: [PUBLIC_PLAN], eagerness }] });
  document.head.append(rules);
}

/**
 * Has the browser bring the planner's page before somebody presses a link to `PUBLIC_PLAN` on this one, once this page is
 * `ready` and has finished (below). A finger gives no sign before it presses, so a phone brings it `byItself` where the
 * page says so; elsewhere the browser watches for whoever reaches for the link, as this page does for a mouse and the
 * keyboard (above).
 *
 * The picture comes by itself on every device, 0.2 to 0.7 MB, also in a browser that leaves the page to the press. Left to
 * the reach for the link, it was still on the line at most presses. The planner's page was here by then and opened at once,
 * which threw away what had come of the picture, and it came again from its beginning: 1.1 seconds on a line of 9 Mbit/s
 * for a mouse that had rested for 0.3, and 0.14 with the picture here (28 Dec 2026). A line that the browser measures as 3G
 * or worse has it only on the phone that brings the whole planner by itself.
 */
export function usePlannerPageAhead(ready: boolean, byItself = false): void {
  useEffect(() => {
    if (!ready) return;
    const atOnce = byItself && plannerIdlePrefetchAllowed(currentDeviceContext(), dataSaverOn());
    return oncePageHasFinished(() => {
      bringPlannerPage(atOnce ? "immediate" : "moderate");
      if (atOnce || !connectionIsSlow()) void bringCurtainPicture();
    }, PLANNER_PAGE_QUIET_MS);
  }, [ready, byItself]);
}

// The front door and About ask for one thing after another (RoomsHomePage.tsx, FreshPage.tsx), and do not leave these two to the
// end of it. Behind all of the rooms' photographs, neither was here for a press in the first seconds. On a weak line the screen then stood
// still for 1.4 seconds, and for 2.4 at the next press on Plan: the browser keeps a page that it has brought ahead for
// five minutes, whoever has been to it since, and had none to keep (1.6 Mbit/s, 28 Dec 2026).

/**
 * Whether the planner's page and its picture may come now. Not from a tab nobody is looking at, not on a slow line, and not
 * while somebody has pressed for another page, which has the line to it: then they wait for this one to finish, as above.
 */
function mayComeNow(): boolean {
  return document.visibilityState !== "hidden" && !connectionIsSlow() && !nextPageOnItsWay();
}

/** A page whose own photograph was here this soon after it had begun is on a line that brings a phone the planner's in 0.2 seconds. */
export const LINE_QUICK_MS = 1_500;

/**
 * For the moment a page's own photograph is here, on a phone without Data Saver: the planner's page and, on a quick line, the
 * picture that it opens on. Behind the first of the rooms' photographs that picture was here
 * 0.7 seconds after the front door stood, and a press on Plan before then took 0.6 to 0.7 seconds; asked for now, 0.4 (9
 * Mbit/s, 29 Dec 2026). On a weaker line it takes half a second and more, and what a press on "Log in" needs would share the
 * line with it: there it comes once that is here (`bringPhonePictureNow`).
 */
export function bringPlannerPageNow(): void {
  if (!mayComeNow() || !plannerIdlePrefetchAllowed(currentDeviceContext(), dataSaverOn())) return;
  bringPlannerPage("immediate");
  if (performance.now() < LINE_QUICK_MS) void bringCurtainPicture();
}

/**
 * For the moment between the light code and the rooms' photographs, on such a phone: the picture that the planner opens on.
 * Settles once it is here or is late. Behind the two of them on the screen, a press on Plan 1.5 seconds after a weak line's front door
 * stood took 1.7 seconds and waited for this alone; in front of them, 0.3 (1.6 Mbit/s, 29 Dec 2026).
 */
export async function bringPhonePictureNow(): Promise<void> {
  if (mayComeNow() && plannerIdlePrefetchAllowed(currentDeviceContext(), dataSaverOn())) await curtainPictureFirst();
}

/**
 * The picture that the planner opens on, for the moment between the rooms' photographs on the screen and the others, and on
 * the about page in front of all of them. Settles once it is here or is late. The planner's page comes with it where a small
 * picture of this one's own, such as the arms, was still on its way at first.
 */
export async function bringPlannerPictureNow(): Promise<void> {
  if (!mayComeNow()) return;
  if (plannerIdlePrefetchAllowed(currentDeviceContext(), dataSaverOn())) bringPlannerPage("immediate");
  await curtainPictureFirst();
}

// ---------------------------------------------------------------------------
// On a phone, the front door also fetches the planner's code by itself once
// its own page has finished (the owner's choice, 6 Nov 2026). A phone has no
// hover to show intent, and a press comes too late to hide 1.3 MB on 4G.
// "Finished" means all of these:
// - the last of its photographs has been asked for (the front door passes it in);
// - the page's load event has fired;
// - no file has finished for PLANNER_IDLE_QUIET_MS, other than what a finished
//   page brings for the pages people go to from it (useCodeWhenIdle in
//   route-ahead.ts) and the planner's own picture (above);
// - nothing the page started is still arriving: an image begun but not complete,
//   or a font still loading. A file in flight shows up only when it ends, so
//   quiet alone cannot tell.
// At the latest it fetches PLANNER_IDLE_CAP_MS after load. It never fetches
// from a hidden tab, and never on a phone whose Data Saver is on (Safari has
// no such setting to read). While a page that somebody has left this one for is
// still on its way, nothing counts as finished, the latest moment included:
// both waits are then counted anew. Files that were called off for that page are
// asked for again once it has finished in the same sense.
// ---------------------------------------------------------------------------

export const PLANNER_IDLE_QUIET_MS = 1_500;
export const PLANNER_IDLE_CAP_MS = 15_000;
/** The planner's page alone weighs next to nothing, and goes ahead of its code. */
export const PLANNER_PAGE_QUIET_MS = 300;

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

function picturesStillArriving(): boolean {
  return Array.from(document.querySelectorAll("img")).some(pictureStillArriving);
}

/** Whether the page is still bringing in something it started: a picture (above) or a font. */
function pageStillLoading(): boolean {
  const fonts = (document as { readonly fonts?: FontFaceSet }).fonts;
  return fonts?.status === "loading" || picturesStillArriving();
}

/** Whether a file that has finished is the page's own, not one brought for a page that somebody may go to. */
function ofThisPage(file: PerformanceEntry): boolean {
  return file.startTime < codeAheadSince() && !pictureFiles.includes(new URL(file.name).pathname);
}

/** Calls `run` once the page on the screen has finished (above), `quietMs` after its last file. What comes back calls that off. */
function oncePageHasFinished(run: () => void, quietMs = PLANNER_IDLE_QUIET_MS): () => void {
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
    quiet = window.setTimeout(onQuiet, quietMs);
  }
  function waitAnew(): void {
    if (cap !== null) window.clearTimeout(cap);
    cap = window.setTimeout(runNow, PLANNER_IDLE_CAP_MS);
    waitForQuiet();
  }
  function watch(): void {
    // Each file of the page that finishes starts the quiet wait again.
    try {
      observer = new PerformanceObserver((files) => {
        if (files.getEntries().some(ofThisPage)) waitForQuiet();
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

/** On a phone, fetches the planner's code once the front door has finished (above); `ready`: it has asked for all of its photographs. */
export function usePlannerIdlePrefetch(ready: boolean): void {
  useEffect(() => {
    if (!ready || !plannerIdlePrefetchAllowed(currentDeviceContext(), dataSaverOn())) return;
    return oncePageHasFinished(bringPlannerAlong);
  }, [ready]);
}
