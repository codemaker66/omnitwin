import { useEffect, useState } from "react";
import { matchRoutes, type RouteObject } from "react-router-dom";
import { connectionIsSlow, dataSaverOn } from "./connection.js";
import type { AheadLoadable } from "./lazy-with-preload.js";
import { nextPageOnItsWay } from "./new-page.js";

// ---------------------------------------------------------------------------
// Has a page's code ready before the press that opens it. Every page is a
// chunk of its own, and without this its download starts with the press: the
// whole wait is then spent on the press. Two things bring the code sooner.
//
// Reaching for a link. One listener on the document serves every link in the
// app: a pointer resting on it or the keyboard arriving at it for
// ROUTE_REST_MS, or the press itself (a finger's or a mouse's: about a tenth
// of a second passes before the click). With Data Saver on, and on a slow line,
// nothing comes before the click: that opens the page, and what the page is
// about to ask for is then asked for together. A finger that lands may only be
// about to scroll: that brings this site's own code, and nothing from another
// company (`preloadAhead(true)`) before the click. The router's own table says which code
// the address needs (`handle.code`), so a new page needs one line there and
// nothing at its links. A control that opens a page without being a link names
// the address in `data-opens`.
//
// Finishing a page. A page may name the few places people go to from it
// (useCodeWhenIdle); their code comes once the page is quiet, one at a time,
// until somebody leaves for one of them or for another page. The page that comes
// then has a list of its own, and so has this one when the browser gives it back,
// or when somebody goes Back before the other has come.
// A phone has no hover, so there this is the only head start. Before it asks for
// small pictures of its own, a page may have the lightest of them brought first
// (bringCodeNow).
//
// Only code is asked for here, and the picture that a public page opens on
// (picture-ahead.ts): the page's guard still decides whether it opens.
// `hearPresses` tells once of each press on a link to another page, for
// whoever asks that page's first questions as well (staff-questions-ahead.ts).
// `hearDepartures` tells of the click, which a finger that only scrolls never
// makes: the planner's files are then called off (planner-intent.ts), and no
// more code is brought for other pages.
// The planner's routes name no code here: its Plan links have their own way (there
// too). An ornament that moves without end takes every one of its frames from
// the page that comes, so from the press on it stands still ([data-pressed]).
// ---------------------------------------------------------------------------

/** What a route carries so that its code can be asked for before it opens. */
export interface RouteCodeHandle {
  readonly code: readonly AheadLoadable[];
}

export function isRouteCodeHandle(handle: unknown): handle is RouteCodeHandle {
  return typeof handle === "object" && handle !== null && "code" in handle && Array.isArray(handle.code);
}

/** An address on this site, or null for any other. */
function addressHere(address: string): URL | null {
  try {
    const url = new URL(address, window.location.href);
    return url.origin === window.location.origin ? url : null;
  } catch {
    return null;
  }
}

/** The code of the page at an address: every matched route's, outermost first.
 *  Nothing for another site's address, or the page already showing. */
export function codeForAddress(routes: RouteObject[], address: string): readonly AheadLoadable[] {
  const url = addressHere(address);
  if (url === null || url.pathname === window.location.pathname) return [];
  return (matchRoutes(routes, url.pathname) ?? [])
    .flatMap(({ route }) => (isRouteCodeHandle(route.handle) ? route.handle.code : []));
}

/** How long a pointer or the keyboard stays on a link before it counts as
 *  reaching for it, so that crossing a row of links fetches nothing. */
export const ROUTE_REST_MS = 65;

/** The address a control opens in this tab, or null when it opens none. */
function addressAt(target: EventTarget | null): string | null {
  if (!(target instanceof Element)) return null;
  const control = target.closest<HTMLElement>("a[href], [data-opens]");
  if (control === null) return null;
  if (!(control instanceof HTMLAnchorElement)) return control.dataset["opens"] ?? null;
  if (control.hasAttribute("download") || (control.target !== "" && control.target !== "_self")) return null;
  return control.href;
}

/** Whether to spend nothing of the visitor's line before they have asked. */
function nothingAhead(): boolean {
  return dataSaverOn() || connectionIsSlow();
}

/** A plain press: with a key held or another button, the page opens elsewhere. */
function opensHere(event: MouseEvent): boolean {
  return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}

type AddressListener = (address: URL) => void;
const listeners = new Set<AddressListener>();
/** Tells `listener` of each press on a link to another page from now on. */
export function hearPresses(listener: AddressListener): void {
  listeners.add(listener);
}
const departureListeners = new Set<AddressListener>();
/** Tells `listener` of each click that leaves for another page from now on, before it does. What comes back ends that. */
export function hearDepartures(listener: AddressListener): () => void {
  departureListeners.add(listener);
  return () => { departureListeners.delete(listener); };
}

/** How long ornaments stand still after a press on a link to another page
 *  ([data-pressed] on the root element). It may have been the start of a
 *  scroll, or the page may be long in coming: then they go on. */
export const STANDS_STILL_MS = 2_000;
let goesOn: number | undefined;
function standStill(root: HTMLElement): void {
  root.dataset["pressed"] = "";
  window.clearTimeout(goesOn);
  goesOn = window.setTimeout(() => { delete root.dataset["pressed"]; }, STANDS_STILL_MS);
}

/** How long after a scroll that began on a link the next finger to land counts
 *  as another: the questions of the page behind it then wait for the click. */
export const SCROLLING_MS = 60_000;

/** Asks for a page's code when someone reaches for any link to it. */
export function installRouteIntent(routes: RouteObject[], page: Document = document): () => void {
  let waiting: { readonly address: string; readonly timer: number } | null = null;
  /** The address whose questions the last press asked, until its click. */
  let asked: string | null = null;
  let scrollingUntil = 0;

  function ask(address: string, pressed: boolean): void {
    for (const code of codeForAddress(routes, address)) void code.preloadAhead(pressed);
  }
  function forget(): void {
    if (waiting !== null) window.clearTimeout(waiting.timer);
    waiting = null;
  }
  function restOn(address: string | null): void {
    if (address !== null && waiting?.address === address) return;
    forget();
    if (address === null || nothingAhead()) return;
    waiting = { address, timer: window.setTimeout(() => { waiting = null; ask(address, false); }, ROUTE_REST_MS) };
  }
  function onPointerOver(event: PointerEvent): void {
    // A finger has no hover: its landing is the press, below.
    if (event.pointerType !== "touch") restOn(addressAt(event.target));
  }
  function onFocusIn(event: FocusEvent): void {
    restOn(addressAt(event.target));
  }
  /** Tells of a press or a click on a link to another page here. */
  function tell(those: ReadonlySet<AddressListener>, address: string): void {
    const url = addressHere(address);
    if (url === null || url.pathname + url.search === window.location.pathname + window.location.search) return;
    // What comes from here on is the next page's own.
    aheadSince = Infinity;
    standStill(page.documentElement);
    for (const listener of those) listener(url);
  }
  function onPointerDown(event: PointerEvent): void {
    asked = null;
    if (!opensHere(event) || nothingAhead()) return;
    const address = addressAt(event.target);
    if (address === null) return;
    forget();
    const mayScroll = event.pointerType !== "mouse";
    ask(address, !mayScroll);
    if (mayScroll && performance.now() < scrollingUntil) return;
    asked = address;
    tell(listeners, address);
  }
  /** The browser has taken the finger for a scroll: there will be no click. */
  function onPointerCancel(): void {
    if (asked === null) return;
    asked = null;
    scrollingUntil = performance.now() + SCROLLING_MS;
  }
  /** The click itself: for what its press has left out, and for one made from the keyboard. */
  function onClick(event: MouseEvent): void {
    const already = asked;
    asked = null;
    if (!opensHere(event)) return;
    const address = addressAt(event.target);
    if (address === null) return;
    forget();
    ask(address, true);
    if (address !== already) tell(listeners, address);
    tell(departureListeners, address);
  }

  page.addEventListener("pointerover", onPointerOver, { passive: true });
  page.addEventListener("focusin", onFocusIn, { passive: true });
  page.addEventListener("pointerdown", onPointerDown, { passive: true });
  page.addEventListener("pointercancel", onPointerCancel, { passive: true });
  // Before the link's own handler, which leaves for the page.
  page.addEventListener("click", onClick, { capture: true, passive: true });
  return () => {
    forget();
    page.removeEventListener("pointerover", onPointerOver);
    page.removeEventListener("focusin", onFocusIn);
    page.removeEventListener("pointerdown", onPointerDown);
    page.removeEventListener("pointercancel", onPointerCancel);
    page.removeEventListener("click", onClick, { capture: true });
  };
}

/** How long a page has been up, with everything it first loads, before the
 *  code of the places people go to from it is asked for. */
export const ROUTE_IDLE_MS = 1_000;

/** How long a page's own pictures wait at the most for code that it brings in front of them. */
export const CODE_FIRST_MS = 1_000;

/** Asks for these pages' code at once and together, for a page that asks for pictures of its own next. Settles when all of it is
 *  here, and after CODE_FIRST_MS in any case. The site's host has an order of its own for what it is asked for in one moment: with
 *  0.4 MB of pictures asked for just behind this code, the code came with the last of them in 13 visits of 18 (28 Dec 2026). As
 *  below, not from a tab nobody is looking at, not with Data Saver on and not on a slow line. */
export async function bringCodeNow(code: readonly AheadLoadable[]): Promise<void> {
  if (nothingAhead() || document.visibilityState === "hidden") return;
  const late = new Promise<void>((resolve) => { window.setTimeout(resolve, CODE_FIRST_MS); });
  await Promise.race([late, Promise.all(code.map((page) => page.preloadAhead()))]);
}

let aheadSince = Infinity;
/** When the page on the screen began to bring code for others, by
 *  performance.now(): the files asked for since are no sign that it is still
 *  busy itself. Infinity until then, and from a press on a link to the next. */
export function codeAheadSince(): number {
  return aheadSince;
}

/**
 * Asks for these pages' code once this one has finished: its load event has
 * fired, ROUTE_IDLE_MS have passed and the browser has a moment to spare. One
 * page at a time, so that running one never delays a press for long, and no more
 * once a click has left for another page: what that one needs would come behind
 * it. The list begins again with another `place`, for what stays on the screen
 * while the visitor goes from one to the next, when the browser gives the page
 * back as it was left (after a page of another document, such as the planner),
 * and when somebody goes Back before the page they pressed for has come. Not
 * from a tab nobody is looking at, not with Data Saver on and not on a slow
 * line, where the visitor's next request needs all of it. Pass a stable list.
 */
export function useCodeWhenIdle(code: readonly AheadLoadable[], place = ""): void {
  const [givenBack, setGivenBack] = useState(0);
  useEffect(() => {
    const again = (): void => { setGivenBack((times) => times + 1); };
    const onShown = (event: PageTransitionEvent): void => { if (event.persisted) again(); };
    // Back before the page that was pressed for has come: this one never left the screen.
    const onBack = (): void => { if (!nextPageOnItsWay()) again(); };
    window.addEventListener("pageshow", onShown);
    window.addEventListener("popstate", onBack);
    return () => {
      window.removeEventListener("pageshow", onShown);
      window.removeEventListener("popstate", onBack);
    };
  }, []);
  useEffect(() => {
    if (code.length === 0 || nothingAhead()) return;
    let over = false;
    let timer: number | null = null;
    let idle: number | null = null;
    const forget = hearDepartures(() => { over = true; });

    function whenSpare(run: () => void): void {
      // Safari has no requestIdleCallback; the wait before it has to do there.
      if (typeof window.requestIdleCallback === "function") idle = window.requestIdleCallback(run, { timeout: 2_000 });
      else timer = window.setTimeout(run, 50);
    }
    function next(index: number): void {
      const page = code[index];
      if (over || page === undefined) return;
      if (document.visibilityState === "hidden") {
        document.addEventListener("visibilitychange", () => { next(index); }, { once: true });
        return;
      }
      whenSpare(() => {
        if (!over) void page.preloadAhead().then(() => { next(index + 1); });
      });
    }
    function begin(): void {
      if (over) return;
      timer = window.setTimeout(() => {
        if (over) return;
        aheadSince = performance.now();
        next(0);
      }, ROUTE_IDLE_MS);
    }

    if (document.readyState === "complete") begin();
    else window.addEventListener("load", begin, { once: true });
    return () => {
      over = true;
      forget();
      aheadSince = Infinity;
      if (timer !== null) window.clearTimeout(timer);
      if (idle !== null && typeof window.cancelIdleCallback === "function") window.cancelIdleCallback(idle);
      window.removeEventListener("load", begin);
    };
  }, [code, place, givenBack]);
}
