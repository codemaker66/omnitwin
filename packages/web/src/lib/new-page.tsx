import { useEffect, useLayoutEffect, useRef, useState, type ReactElement } from "react";
import { NavigationType, useLocation, useNavigationType, type createBrowserRouter } from "react-router-dom";
import { visitOf } from "./visit.js";
import "./new-page.css";

// ---------------------------------------------------------------------------
// What a browser does by itself when a page is loaded whole, for a move made
// inside the app (react-router-dom does neither):
//
// - the new page opens at its top. Pressing "About and enquiries" at the foot
//   of the front door used to open that page half way down;
// - Back, and Forward, return to where the person was on the page. The browser
//   tries, but the page that is being left is still the one on the screen then,
//   and may be the shorter one;
// - a screen reader says the new page's title. A page that takes the focus
//   itself, as the staff shell does, has already said where the person is;
// - the page is known by the address in the bar. The document goes on naming
//   the address of the page that it was loaded with (its canonical link), and
//   a phone may share that one instead.
//
// Only for a move to another page. A change to the same page's address (a
// desk's filters, an open enquiry) leaves the scroll alone, and so does an
// address with a #target, which the page scrolls to (use-hash-target.ts).
// ---------------------------------------------------------------------------

type AppRouter = Pick<ReturnType<typeof createBrowserRouter>, "state" | "subscribe">;

/** The address of the page on the screen, once the app's frame stands. */
let shown: string | null = null;

/** Whether somebody has left the page on the screen for one that has not come
 *  yet: the address bar already names that one. */
export function nextPageOnItsWay(): boolean {
  return shown !== null && shown !== window.location.pathname;
}

/** How often a page that somebody is leaving looks whether they still are. */
export const STILL_LEAVING_MS = 250;

/**
 * For what the page on the screen still wants for itself: somebody who has pressed for another page has the line to it.
 * Settles at once while nobody has, or when they have come back before that page was here. Its coming ends the wait as well.
 */
export function nobodyIsLeaving(): Promise<void> {
  return new Promise((resolve) => {
    if (!nextPageOnItsWay()) {
      resolve();
      return;
    }
    // Back tells of itself, a press on a link to the page that they are on does not.
    const look = window.setInterval(() => {
      if (nextPageOnItsWay()) return;
      window.clearInterval(look);
      resolve();
    }, STILL_LEAVING_MS);
  });
}

/** How long a page that somebody returns to may take to be as long again as it was. */
const RETURN_FOLLOWED_MS = 3_000;

let returned = false;

/** Whether the page on the screen was returned to, and stands where the person had left it. */
export function returnedToItsPlace(): boolean {
  return returned;
}

/**
 * Goes to a place on the page now drawn, before it is painted. A desk whose
 * answers are still on their way is too short for that: then this goes as far as
 * it can, and on as the desk fills, until the person does something themselves.
 * How a page opens by its own choice, at today's card for instance, counts for a
 * first look and not for this one. Returns how to stop.
 */
function returnTo(top: number, ended: () => void): () => void {
  const until = performance.now() + RETURN_FOLLOWED_MS;
  const person = new AbortController();
  let frame = 0;
  function go(): void {
    window.scrollTo({ top, left: 0, behavior: "instant" });
    frame = requestAnimationFrame(() => {
      if (Math.abs(window.scrollY - top) <= 1 || performance.now() > until) stop();
      else go();
    });
  }
  function stop(): void {
    cancelAnimationFrame(frame);
    person.abort();
    ended();
  }
  for (const move of ["wheel", "touchstart", "pointerdown", "keydown"]) {
    window.addEventListener(move, stop, { capture: true, passive: true, signal: person.signal });
  }
  go();
  return stop;
}

/** Stands before the page in the app's frame: the window is at its top, or back
 *  at its place, before the page is painted and before a page that scrolls to
 *  something does so. */
export function NewPageTop({ router }: { readonly router: AppRouter }): null {
  const location = useLocation();
  const action = useNavigationType();
  const drawn = useRef(location);
  const places = useRef(new Map<string, number>());
  const stopReturn = useRef<(() => void) | null>(null);

  // The router leaves a page at the press or at Back, while that page is still
  // the one on the screen and nothing has moved it yet. One that is still being
  // returned to is left at the place it was on its way to.
  useEffect(() => {
    let at = visitOf(router.state.location);
    return router.subscribe(({ location: next }) => {
      const from = at;
      at = visitOf(next);
      if (at !== from && from === visitOf(drawn.current) && stopReturn.current === null) places.current.set(from, window.scrollY);
    });
  }, [router]);

  useLayoutEffect(() => {
    const from = drawn.current;
    drawn.current = location;
    shown = location.pathname;
    if (from.pathname === location.pathname) return;
    stopReturn.current?.();
    const place = places.current.get(visitOf(location));
    returned = place !== undefined;
    if (place !== undefined) stopReturn.current = returnTo(place, () => { stopReturn.current = null; });
    else if (action !== NavigationType.Pop && location.hash === "") window.scrollTo({ top: 0, left: 0, behavior: "instant" });
  }, [action, location]);
  useEffect(() => () => {
    stopReturn.current?.();
    returned = false;
    shown = null;
  }, []);
  return null;
}

/** Stands after the page in the app's frame, so that the page has given its
 *  title and taken any focus by the time this looks. */
export function NewPageTitle(): ReactElement {
  const { pathname } = useLocation();
  const titleOf = useRef({ pathname, title: document.title });
  const [title, setTitle] = useState("");
  useEffect(() => {
    const before = titleOf.current;
    if (before.pathname === pathname) return;
    titleOf.current = { pathname, title: document.title };
    document.querySelector('link[rel="canonical"]')?.remove();
    const focused = document.activeElement;
    const unsaid = focused === null || focused === document.body;
    // A page whose code is still on its way has not given its title yet: the
    // old one is not said again for it (its waiting line speaks for itself).
    setTitle(unsaid && document.title !== before.title ? document.title : "");
  }, [pathname]);
  return <p className="vv-sr-only vv-new-page-title" aria-live="polite">{title}</p>;
}
