import { useEffect, useLayoutEffect, useState, type ReactElement } from "react";
import { useLocation, type createBrowserRouter } from "react-router-dom";
import { useAuthStore } from "../../stores/auth-store.js";
import { ActivityStatus } from "./Activity.js";
import { isPlannerArrivalPath } from "./arrival-media.js";
import "./PageOpening.css";

type AppRouter = Pick<ReturnType<typeof createBrowserRouter>, "subscribe">;

/** How long a press may go without its page before the screen says so. Pages
 *  are meant to be there sooner than this, and then it never shows. */
export const PAGE_LATE_MS = 500;

/** When a line that may have died is tried: soon, in case it died while the
 *  page in use was being read, and again for one that has died since. */
const LINE_TRIED_AFTER_MS = [2_000, 12_000, 24_000] as const;
/** When whoever still waits is offered a way on, by the rules, and in the
 *  words, of the app's own first file (index.html's first script, T-1066). */
export const PAGE_SLOW_MS = 25_000;

/** A line can die without a word, and Chrome and Edge never notice by
 *  themselves. A new question, more than ten seconds after the last byte, makes
 *  them look, for ten seconds: a file that will not come then fails, and is
 *  asked for again or handed to the route's error boundary. The answer says
 *  nothing here. */
function tryTheLine(): void {
  void fetch(window.location.pathname, { method: "HEAD", cache: "no-store" }).catch(() => undefined);
}

/** Loads the page that was asked for whole: its address is in the bar already.
 *  Past the browser's store, which only Firefox still tells apart: it gives up
 *  a dead line for nothing less. */
export function loadWhole(): void {
  const page: { readonly reload: (pastStore: boolean) => void } = window.location;
  page.reload(true);
}

/** Whether what calls this has stood on the page for so long that it should
 *  say so, and offer a way on: as long as a page may take to open. */
export function useLongWait(): boolean {
  const [long, setLong] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => { setLong(true); }, PAGE_SLOW_MS);
    return () => { window.clearTimeout(timer); };
  }, []);
  return long;
}

/** The wait for the sign-in service that left the page last: when it began, and when it left. Null once it has said who is here. */
let signInWait: { readonly since: number; readonly until: number } | null = null;
/** What the next page's own code may take to come between two of them. */
const SAME_WAIT_MS = 5_000;

/** As useLongWait, for what waits for the sign-in service. One place that does leads on to another, as a staff page that
 *  waits to hear who is signed in leads to the sign-in page, which waits for its form. To whoever sits before them that
 *  is one wait, and the way on is offered 25 seconds after it began. `waits` is false once what was waited for is there. */
export function useSignInWait(waits = true): boolean {
  const [long, setLong] = useState(false);
  // Before anything is painted: a wait that is long already is never said to have just begun.
  useLayoutEffect(() => {
    if (!waits) {
      // It came: whatever is waited for next, once somebody has signed in, is a wait of its own.
      signInWait = null;
      setLong(false);
      return undefined;
    }
    const now = performance.now();
    const gap = signInWait === null ? -1 : now - signInWait.until;
    const since = signInWait !== null && gap >= 0 && gap < SAME_WAIT_MS ? signInWait.since : now;
    const left = since + PAGE_SLOW_MS - now;
    if (left <= 0) setLong(true);
    const timer = left <= 0 ? undefined : window.setTimeout(() => { setLong(true); }, left);
    return () => {
      window.clearTimeout(timer);
      // With somebody signed in it was for something of theirs, as a list of events: the next one begins anew.
      signInWait = useAuthStore.getState().user === null ? { since, until: performance.now() } : null;
    };
  }, [waits]);
  return long;
}

/**
 * Says that the next page is on its way. A move inside the app keeps the page
 * in use on the screen until the next one's code has come, so on a slow line a
 * press seemed to do nothing. The page in use stays usable underneath. If the
 * code cannot be had at all, the route's error boundary takes over
 * (route-error-boundary.tsx); if it neither comes nor fails, as when the device
 * went from one network to another while a file was under way, this offers to
 * load the page whole. The planner has an arrival of its own.
 */
export function PageOpening({ router }: { readonly router: AppRouter }): ReactElement | null {
  // The router knows where the press leads at once; the address this renders
  // with changes only as the next page is shown. Until the router has said
  // where it is going, nothing is waited for. Two moves are never heard here:
  // the first page's own, when it leads on before this begins to listen, and
  // another router's (a test that draws the app's pages in its own).
  const { pathname: shown } = useLocation();
  const [asked, setAsked] = useState<string | null>(null);
  const [wait, setWait] = useState<"short" | "late" | "slow">("short");
  useEffect(() => router.subscribe((state) => { setAsked(state.location.pathname); }), [router]);

  const waiting = asked !== null && asked !== shown && !isPlannerArrivalPath(asked);
  useEffect(() => {
    if (!waiting) return;
    const timers = [
      window.setTimeout(() => { setWait("late"); }, PAGE_LATE_MS),
      ...LINE_TRIED_AFTER_MS.map((ms) => window.setTimeout(tryTheLine, ms)),
      window.setTimeout(() => { setWait("slow"); }, PAGE_SLOW_MS),
    ];
    return () => {
      for (const timer of timers) window.clearTimeout(timer);
      setWait("short");
    };
  }, [asked, waiting]);

  if (!waiting || wait === "short") return null;
  return (
    <div className="vv-page-opening">
      <ActivityStatus>{wait === "slow" ? "This is taking longer than usual." : "Opening the page…"}</ActivityStatus>
      {wait === "slow" && <button type="button" onClick={loadWhole}>Try again</button>}
    </div>
  );
}
