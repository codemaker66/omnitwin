import "./lib/app-runs.js";
import { StrictMode } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { RouterProvider } from "react-router-dom";
import { router } from "./router.js";
import { JackieLarkinHeart } from "./components/JackieLarkinHeart.js";
import { PerfOverlayMount } from "./components/PerfOverlayMount.js";
import { isPlannerArrivalPath } from "./components/shared/arrival-media.js";
import { useAuthStore, type AuthUser } from "./stores/auth-store.js";
import { setTokenGetter } from "./api/auth-bridge.js";
import { AppErrorBoundary } from "./error-boundary.js";
import { initBrowserSentry } from "./observability/sentry.js";
import { recordLandingRoute } from "./observability/landing-route.js";
import { webVitalsSampleRate } from "./observability/web-vitals-rate.js";
import { loadOptional } from "./route-error-boundary.js";
import { isE2EAuthBypassEnabled } from "./lib/e2e-auth-bypass.js";
import { registerPushWorker } from "./lib/push-worker.js";
import { appendFontBuildStyle, fontBuildFor } from "./lib/self-hosted-fonts.js";
import { keepGoingWhenTranslated } from "./lib/translated-page.js";
import siteFontsFirefoxWindows from "./styles/fonts/site-slim.firefox-windows.css?inline";
import "./global.css";

// ---------------------------------------------------------------------------
// E2E auth seeding — dev/test-only bypass for Clerk
//
// Playwright tests cannot produce a real Clerk session. To test protected
// routes end-to-end, tests set `window.__OMNITWIN_E2E__ = true` and an
// `__OMNITWIN_SEED_USER__` payload via `page.addInitScript` before the app
// mounts. When that flag is present (and only in dev builds or an explicitly
// flagged production-preview E2E build), main.tsx:
//   1. Seeds the auth store synchronously from the payload
//   2. Skips ClerkAuthBridge so Clerk's real (unauthenticated) state does
//      not overwrite the seeded user
//
// Real production builds do not set VITE_ENABLE_E2E_AUTH_BYPASS, so this is
// unavailable unless the build was made specifically for Playwright preview
// parity.
// ---------------------------------------------------------------------------

interface E2EWindow extends Window {
  readonly __OMNITWIN_E2E__?: boolean;
  readonly __OMNITWIN_SEED_USER__?: AuthUser | null;
}

const E2E_ENABLED = isE2EAuthBypassEnabled();

if (E2E_ENABLED) {
  const seed = (window as E2EWindow).__OMNITWIN_SEED_USER__ ?? null;
  useAuthStore.getState().setUser(seed);
  setTokenGetter(seed === null ? null : () => Promise.resolve(JSON.stringify({
    id: seed.id,
    email: seed.email,
    name: seed.name,
    role: seed.role,
    platformRole: seed.platformRole,
    venueId: seed.venueId,
  })));
}

// ---------------------------------------------------------------------------
// AppRoot — public routes stay auth-provider-free. Routes that need Clerk are
// wrapped lazily in router.tsx so client-facing planning surfaces do not pay
// the Clerk script/long-task cost.
// ---------------------------------------------------------------------------

function AppRoot(): React.ReactElement {
  return (
    <>
      <RouterProvider router={router} />
      <JackieLarkinHeart />
      <PerfOverlayMount />
    </>
  );
}

// index.html links the default build of the site's faces. Where Google Fonts
// served this browser a different build, its rules must win before the app
// renders (see lib/self-hosted-fonts.ts).
appendFontBuildStyle({ "firefox-windows": siteFontsFirefoxWindows }, fontBuildFor(navigator.userAgent), document);

// A visitor whose browser translates the page keeps the page.
keepGoingWhenTranslated();

const rootElement = document.getElementById("root");
if (rootElement === null) {
  throw new Error("Root element #root not found");
}

const root = createRoot(rootElement);
const drawApp = (): void => {
  root.render(
    <StrictMode>
      <AppErrorBoundary>
        <AppRoot />
      </AppErrorBoundary>
    </StrictMode>,
  );
};
// The planner's curtain at once, in this very task. In a task of React's own it
// waited behind the answers to the planner's many files, which the browser hands
// to the page one after the other (lib/home-route-preload-plugin.ts). Any other
// page is drawn best in one go with its own code, which is there by then or
// nearly: drawn at once it would only show its waiting screen first. And it may
// lead on to another as it is drawn, which no address of the planner does: the
// web vitals below read the one that somebody came to after this.
if (isPlannerArrivalPath(window.location.pathname)) flushSync(drawApp);
else drawApp();

// Monitoring is optional and its SDK is a large deferred chunk. Start it only
// after React owns the root so a slow import can never hold the first screen
// blank. The error boundary shares the same idempotent initializer.
void initBrowserSentry();

// Field web vitals (goal 07). The condition is a build-time constant: Vite
// writes an unset VITE_ variable as `undefined`, so a build without the
// variable has none of this, not even the two small modules it uses. (Set at
// all, even to "0", the code stays in; webVitalsSampleRate then reads it as
// off.) A sampling build records the route this page load landed on and
// fetches the reporter, which draws the sample. The reporter is optional
// code: a chunk that fails to load (offline, a deploy in between, a blocker)
// costs only the measurement, and never reloads the page.
if (import.meta.env.VITE_WEB_VITALS_SAMPLE_RATE !== undefined) {
  const env = { MODE: import.meta.env.MODE, VITE_WEB_VITALS_SAMPLE_RATE: import.meta.env.VITE_WEB_VITALS_SAMPLE_RATE };
  if (webVitalsSampleRate(env) > 0) {
    const landing = recordLandingRoute(router);
    void loadOptional(async () => {
      const { startWebVitals } = await import("./observability/web-vitals.js");
      return startWebVitals({ env, landing });
    }).catch(() => { landing.stop(); });
  }
}

// The push worker (goal 19 S7): registered after the root is up, harmless
// where the browser has no push. It caches nothing and answers no fetch.
registerPushWorker();

// Planner work kept on this device past its age goes, for everyone who uses
// this browser, including drafts whose layouts are never opened again. It
// runs a while after the page has settled, from its own module, so no route's
// first load carries the planner's draft code (the walkable twin's byte
// budget, e2e/twin-performance). Reading a draft checks its age too, so a
// stale one is never restored in the meantime. Guest lists kept in this
// browser past their removal day go the same way, from their own module,
// which makes no database for a visitor who never kept one. So does a start of
// an event's layout that nobody settled in its day (it names the event). All
// are optional code: one that does not load costs only that tidying, tried
// again on the next visit, and never reloads the page somebody is working on.
const PLANNER_DRAFT_SWEEP_DELAY_MS = 30_000;
window.setTimeout(() => {
  void loadOptional(async () => {
    const { sweepExpiredPlannerDrafts } = await import("./lib/planner-draft-storage.js");
    sweepExpiredPlannerDrafts();
  }).catch(() => { /* Tried again on the next visit. */ });
  void loadOptional(async () => {
    const { sweepGuestListsAtBoot } = await import("./lib/guest-list/boot-sweep.js");
    await sweepGuestListsAtBoot();
  }).catch(() => { /* Tried again on the next visit. */ });
  void loadOptional(async () => {
    const { forgetOldEventLayoutStarts } = await import("./lib/event-layout-starts.js");
    forgetOldEventLayoutStarts();
  }).catch(() => { /* Tried again on the next visit. */ });
}, PLANNER_DRAFT_SWEEP_DELAY_MS);
