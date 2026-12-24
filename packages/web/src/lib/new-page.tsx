import { useEffect, useLayoutEffect, useRef, useState, type ReactElement } from "react";
import { NavigationType, useLocation, useNavigationType } from "react-router-dom";
import "./new-page.css";

// ---------------------------------------------------------------------------
// What a browser does by itself when a page is loaded whole, for a move made
// inside the app (react-router-dom does neither):
//
// - the new page opens at its top. Pressing "About and enquiries" at the foot
//   of the front door used to open that page half way down;
// - a screen reader says the new page's title. A page that takes the focus
//   itself, as the staff shell does, has already said where the person is.
//
// Only for a move to another page. A change to the same page's address (a
// desk's filters, an open enquiry) leaves the scroll alone, and so does an
// address with a #target, which the page scrolls to (use-hash-target.ts).
// Going back is the browser's own: it returns to where the person was.
// ---------------------------------------------------------------------------

/** Stands before the page in the app's frame: the window is at its top before
 *  the page is painted, and before a page that scrolls to something does so. */
export function NewPageTop(): null {
  const { pathname, hash } = useLocation();
  const action = useNavigationType();
  const topOf = useRef(pathname);
  useLayoutEffect(() => {
    if (topOf.current === pathname) return;
    topOf.current = pathname;
    if (action === NavigationType.Pop || hash !== "") return;
    window.scrollTo({ top: 0, left: 0, behavior: "instant" });
  }, [action, hash, pathname]);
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
    const focused = document.activeElement;
    const unsaid = focused === null || focused === document.body;
    // A page whose code is still on its way has not given its title yet: the
    // old one is not said again for it (its waiting line speaks for itself).
    setTitle(unsaid && document.title !== before.title ? document.title : "");
  }, [pathname]);
  return <p className="vv-sr-only vv-new-page-title" aria-live="polite">{title}</p>;
}
