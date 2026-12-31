import { useEffect, useReducer, type ReactElement } from "react";
import { isRouteErrorResponse, useRouteError, type RouteObject } from "react-router-dom";
import { ActivityStatus } from "./components/shared/Activity.js";
import { classifyError, RecoveryScreen } from "./error-boundary.js";
import { browserSaysOnline } from "./lib/online-status.js";
import { reportFailure } from "./observability/failure-reports.js";
import { captureBoundaryError } from "./observability/sentry.js";

// ---------------------------------------------------------------------------
// Route errors (release audit web-auth-routing-1). React Router catches what
// a route throws while rendering, and a lazy page whose chunk will not load,
// in a boundary of its own. Without one of ours it showed its raw
// "Unexpected Application Error!" page with a minified stack and no way on,
// and neither AppErrorBoundary nor Sentry heard of it. Every route now sits
// under one pathless root whose ErrorBoundary is RouteErrorFallback:
//
//   - a stale chunk after a deploy ("Failed to fetch dynamically imported
//     module") reloads the page once, so the new build's chunks are asked
//     for. A sessionStorage guard stops a second reload within a minute; a
//     failure inside that minute is real, and goes the way of any other;
//   - a chunk can also fail for want of a network (fresh read
//     web-shell-api-3), and a reload then only swaps the page, and whatever
//     was typed on it, for the browser's own offline error. So the reload
//     goes only where it would be served: the browser says it is online
//     (navigator.onLine is false only with no network at all, and true on
//     Wi-Fi that leads nowhere) and the app's own server answers a question
//     asked past every cache. Otherwise the recovery screen says the server
//     could not be reached, the tab's one reload stays unspent for a real
//     deploy, and Sentry is not told: the device's network is not a fault in
//     the app;
//   - any other error reaches Sentry once and shows AppErrorBoundary's
//     recovery screen.
//
// What none of this can answer for is the app's own first file: the first
// script in index.html does, by the same rules and with the same words. It
// also has Safari let go of a broken file (T-1066), and any browser of a "no
// such file" that it has kept (T-1083), or the reload would be handed the same
// answer again. The reload here waits for that.
//
// Vite's own preload failure (`vite:preloadError`) takes the same one reload,
// asked for the same way, except a script's failure while optional code loads
// (loadOptional): a measurement that will not load costs only itself; and the
// failure of a page asked for before anyone has opened it (loadAhead): the page
// in use must not reload because a pointer rested on a link. It never
// prevents the default: whether a reload would be served is known only once
// the server has answered, so the import fails on into whoever asked for it.
// For a page that is the route boundary, which waits on the same answer.
//
// A visitor on their way to another page is never taken back by that reload.
// Firefox breaks off whatever is still loading as soon as they set out, long
// before the next page is there, so a part of this one "will not load" just
// then (T-1066).
// ---------------------------------------------------------------------------

const SCRIPT_LOAD_FAILURE = /dynamically imported module|Importing a module script failed|error loading dynamically imported module/iu;
/** Vite's own words when a page's stylesheet will not preload. */
const STYLESHEET_PRELOAD_FAILURE = /^Unable to preload CSS for /u;

/** When this tab last reloaded for a stale chunk (milliseconds since epoch). */
export const CHUNK_RELOAD_GUARD_KEY = "venviewer.chunk-reload-at";
const CHUNK_RELOAD_GUARD_MS = 60_000;
/** How long the app's own server has to answer before a reload counts as one
 *  that would not be served. A working connection answers a HEAD in well
 *  under a second; while it waits the page says it is checking the connection. */
const ORIGIN_ANSWER_MS = 5_000;

/** The page the reload acts on: a seam for tests, the window otherwise. */
export const stalePage = {
  reload(): void { window.location.reload(); },
};

function isScriptLoadError(error: unknown): boolean {
  return error instanceof Error && SCRIPT_LOAD_FAILURE.test(error.message);
}

/** True for the error when a page's stylesheet will not load: Vite's, and that of lib/page-styles.ts. */
function isStylesheetLoadError(error: unknown): boolean {
  return error instanceof Error && STYLESHEET_PRELOAD_FAILURE.test(error.message);
}

/** True for the errors raised when a code-split chunk will not load: the
 *  browser's own for a script, and Vite's for a page's stylesheet. */
export function isChunkLoadError(error: unknown): boolean {
  return isScriptLoadError(error) || isStylesheetLoadError(error);
}

/** Whether this tab's one reload is free: none taken in the last minute, and
 *  session storage there to remember it. */
function staleChunkReloadFree(now: number): boolean {
  try {
    const last = Number(window.sessionStorage.getItem(CHUNK_RELOAD_GUARD_KEY));
    return !(Number.isFinite(last) && last > 0 && now - last < CHUNK_RELOAD_GUARD_MS);
  } catch {
    return false;
  }
}

/**
 * Claim this tab's one reload for a stale chunk: true, and the guard set,
 * when none was taken in the last minute; false otherwise, and false when
 * session storage is unavailable, so a page that cannot remember never loops.
 */
export function claimStaleChunkReload(now: number = Date.now()): boolean {
  if (!staleChunkReloadFree(now)) return false;
  try {
    window.sessionStorage.setItem(CHUNK_RELOAD_GUARD_KEY, String(now));
    return true;
  } catch {
    return false;
  }
}

/**
 * Whether the app's own server would serve a reload now: a HEAD of the very
 * address the reload loads (its path and query; a hash is never sent), past
 * every cache. It carries the site's cookies on purpose, as the reload would:
 * a protected preview lets the reload through on its cookie. An error answer
 * is a fault at the origin rather than the device's network, so Sentry hears
 * of it once; no answer at all is the network, and stays unreported.
 */
export async function serverAnswers(): Promise<boolean> {
  const question = new AbortController();
  const timer = setTimeout(() => { question.abort(); }, ORIGIN_ANSWER_MS);
  try {
    const address = `${window.location.pathname}${window.location.search}`;
    const response = await fetch(address, { method: "HEAD", cache: "no-store", credentials: "same-origin", signal: question.signal });
    if (!response.ok) reportFailure("reload-check-refused", { status: response.status });
    return response.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/** How long a page counts as being left once the visitor has set out. By then
 *  the next one is there, or they stayed after all (they pressed Stop, chose to
 *  stay when asked about unsaved words, or the link was a download), and
 *  nothing tells a page that. */
const LEAVING_MS = 10_000;

/** While the visitor is on their way to another page: settles if they are still
 *  here when LEAVING_MS is over. */
let leaving: Promise<void> | null = null;

function noteLeaving(): void {
  const stayed = new Promise<void>((resolve) => { setTimeout(resolve, LEAVING_MS); });
  leaving = stayed;
  void stayed.then(() => { if (leaving === stayed) leaving = null; });
}

/** Loads the page again at a person's own press, for a part of it that would not load however often it was asked for. */
export async function loadPageAgain(): Promise<void> {
  // As before the page's own reload, below: the browser lets go first of the files it had kept as missing.
  await window.__vvFilesMended?.();
  stalePage.reload();
}

type ReloadOutcome = "reloading" | "unserved" | "refused";

/** The question in flight, shared by Vite's listener and the route boundary,
 *  so one failure that both see asks once and reloads once. */
let pendingReload: Promise<ReloadOutcome> | null = null;

async function askThenReload(): Promise<ReloadOutcome> {
  const answered = leaving !== null || await serverAnswers();
  // Five seconds at the most, and nothing to wait for unless the browser had kept a refusal.
  await window.__vvFilesMended?.();
  // A reload now would take the visitor back from where they are going.
  if (leaving !== null) {
    await leaving;
    return "unserved";
  }
  if (!answered) return "unserved";
  if (!claimStaleChunkReload()) return "refused";
  stalePage.reload();
  return "reloading";
}

/** Reload for a stale chunk if the server answers and the tab's reload is
 *  still free; "unserved" when the server does not answer, or when the visitor
 *  had set out for another page and is still here. */
function reloadIfServed(): Promise<ReloadOutcome> {
  if (pendingReload !== null) return pendingReload;
  const attempt = askThenReload();
  pendingReload = attempt;
  const settle = (): void => { if (pendingReload === attempt) pendingReload = null; };
  void attempt.then(settle, settle);
  return attempt;
}

/** How many loads of optional code are under way. */
let optionalLoads = 0;

/**
 * Loads code the page can do without (the field web vitals reporter and its
 * library, never a page): if it will not load (a blocker, offline, a deploy
 * in between), the promise rejects and the page stays as it is.
 *
 * While it loads, a script that will not load (the browser's module error)
 * takes no reload here, since the listener cannot tell whose import failed:
 * it falls to the import's own handler. For a route that is the route
 * boundary, which reloads on that same error; for this optional code it is
 * the caller's catch. A stylesheet that will not preload ("Unable to preload
 * CSS") is asked about as ever: only a page's chunk has one.
 */
export async function loadOptional<T>(load: () => Promise<T>): Promise<T> {
  optionalLoads += 1;
  try {
    return await load();
  } finally {
    optionalLoads -= 1;
  }
}

/** How many loads of pages nobody has opened yet are under way, and what those that failed failed with. */
let aheadLoads = 0;
const failedAhead = new WeakSet();

/**
 * Loads a page's code before anyone has opened the page (lazy-with-preload.ts).
 * Its failure takes no reload: whoever is reading or typing on the present page
 * keeps it. If the page is opened after all, its own failure reaches the route
 * boundary, which takes that same one reload.
 */
export async function loadAhead<T>(load: () => Promise<T>): Promise<T> {
  aheadLoads += 1;
  try {
    return await load();
  } catch (error) {
    if (typeof error === "object" && error !== null) failedAhead.add(error);
    throw error;
  } finally {
    aheadLoads -= 1;
  }
}

/** Vite's preload failure: the same one reload, once the server has answered,
 *  except a script's failure while optional code loads (loadOptional) and the
 *  failure of a page that was loading ahead (loadAhead). */
export function installStaleChunkReload(target: Window = window): void {
  target.addEventListener("vite:preloadError", ({ payload }) => {
    if (optionalLoads > 0 && isScriptLoadError(payload)) return;
    const reload = (): void => {
      if (!browserSaysOnline() || !staleChunkReloadFree(Date.now())) return;
      void reloadIfServed();
    };
    if (aheadLoads === 0) {
      reload();
      return;
    }
    // Vite tells before it throws, so whose failure it is shows a moment later. Counting alone would not do: one
    // load ahead that hangs on a dead line would keep every other failure from its reload for as long.
    setTimeout(() => { if (!failedAhead.has(payload)) reload(); });
  });
  // The other browsers go on loading until the next page is there, and need no listener.
  if (/Firefox\//u.test(navigator.userAgent)) target.addEventListener("beforeunload", noteLeaving);
}

function asError(value: unknown): Error {
  if (value instanceof Error) return value;
  if (isRouteErrorResponse(value)) return new Error(`${String(value.status)} ${value.statusText}`);
  return new Error(typeof value === "string" ? value : "Unexpected route error");
}

/** "asking": the server is being asked whether a reload would be served.
 *  "unreachable": it would not, or the browser has no network at all. */
type Decision = "reload" | "report" | "unreachable" | "asking";

const ANSWERED: Readonly<Record<ReloadOutcome, Decision>> = {
  reloading: "reload",
  unserved: "unreachable",
  refused: "report",
};

// Decided once per thrown value, so a second render (StrictMode, a parent's
// update) neither asks or claims the guard again nor reports again.
const decisions = new WeakMap<object, Decision>();
const reported = new WeakSet();

function decide(key: object, error: Error): Decision {
  const known = decisions.get(key);
  if (known !== undefined) return known;
  let decision: Decision = "report";
  if (isChunkLoadError(error)) {
    if (!browserSaysOnline()) decision = "unreachable";
    else if (staleChunkReloadFree(Date.now())) decision = "asking";
  }
  decisions.set(key, decision);
  return decision;
}

/** The root route's ErrorBoundary. */
export function RouteErrorFallback(): ReactElement | null {
  const thrown = useRouteError();
  const error = asError(thrown);
  const key: object = typeof thrown === "object" && thrown !== null ? thrown : error;
  const decision = decide(key, error);
  const [, answered] = useReducer((count: number) => count + 1, 0);

  useEffect(() => {
    if (decision === "asking") {
      let live = true;
      const record = (outcome: ReloadOutcome): void => {
        decisions.set(key, ANSWERED[outcome]);
        if (live) answered();
      };
      void reloadIfServed().then(record, () => { record("refused"); });
      return () => { live = false; };
    }
    if (decision === "report" && !reported.has(key)) {
      reported.add(key);
      void captureBoundaryError(error, { componentStack: "" });
    }
    return undefined;
  }, [decision, error, key]);

  // A reload is on its way; the recovery screen would only flash.
  if (decision === "reload") return null;
  if (decision === "asking") return <ConnectionCheck />;
  // Each browser has its own words for a part that will not load ("Importing a module script failed." in Safari).
  // The visitor reads the same ones everywhere.
  return <RecoveryScreen error={error} kind={decision === "unreachable" || isChunkLoadError(error) ? "network" : classifyError(error)} />;
}

/** While the app's own server is asked whether a reload would be served: the
 *  house status on the recovery screen's own surface, so the page does not
 *  stand empty for up to ORIGIN_ANSWER_MS and the answer replaces it in place. */
function ConnectionCheck(): ReactElement {
  return (
    <div style={{
      minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center",
      color: "#333", background: "#f5f5f0",
    }}>
      <ActivityStatus variant="panel">Checking the connection…</ActivityStatus>
    </div>
  );
}

/** Every route under one pathless root that catches what they throw. When an
 *  optional root `element` is supplied it renders `<Outlet />` alongside any
 *  persistent route-level host, keeping all child routes at the top level. */
export function underRouteErrorBoundary(routes: RouteObject[], element?: ReactElement): RouteObject[] {
  return [{ ErrorBoundary: RouteErrorFallback, ...(element !== undefined ? { element } : {}), children: routes }];
}
