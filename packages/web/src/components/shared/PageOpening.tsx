import { useEffect, useState, type ReactElement } from "react";
import { useLocation, type createBrowserRouter } from "react-router-dom";
import { ActivityStatus } from "./Activity.js";
import { isPlannerArrivalPath } from "./arrival-media.js";
import "./PageOpening.css";

type AppRouter = Pick<ReturnType<typeof createBrowserRouter>, "subscribe">;

/** How long a press may go without its page before the screen says so. Pages
 *  are meant to be there sooner than this, and then it never shows. */
export const PAGE_LATE_MS = 500;

/**
 * Says that the next page is on its way. A move inside the app keeps the page
 * in use on the screen until the next one's code has come, so on a slow line a
 * press seemed to do nothing. The page in use stays usable underneath. If the
 * code cannot be had at all, the route's error boundary takes over
 * (route-error-boundary.tsx). The planner has an arrival of its own.
 */
export function PageOpening({ router }: { readonly router: AppRouter }): ReactElement | null {
  // The router knows where the press leads at once; the address this renders
  // with changes only as the next page is shown.
  const { pathname: shown } = useLocation();
  const [asked, setAsked] = useState(shown);
  const [late, setLate] = useState(false);
  useEffect(() => router.subscribe((state) => { setAsked(state.location.pathname); }), [router]);

  const waiting = asked !== shown && !isPlannerArrivalPath(asked);
  useEffect(() => {
    if (!waiting) return;
    const timer = window.setTimeout(() => { setLate(true); }, PAGE_LATE_MS);
    return () => {
      window.clearTimeout(timer);
      setLate(false);
    };
  }, [asked, waiting]);

  if (!waiting || !late) return null;
  return <div className="vv-page-opening"><ActivityStatus>Opening the page…</ActivityStatus></div>;
}
