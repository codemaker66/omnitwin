import { test, expect } from "@playwright/test";

// ---------------------------------------------------------------------------
// E2E: Performance — page load and rendering checks
//
// Verifies that the app loads within acceptable time bounds and doesn't
// produce console errors that indicate broken imports or runtime crashes.
//
// Note: "/" redirects to "/editor" which shows SpacePicker (no canvas).
// Tests that need the 3D editor navigate to /editor/:configId with a
// mocked config-load response so the Canvas mounts.
// ---------------------------------------------------------------------------

const API = "http://localhost:3001";
const CONFIG_ID = "e2e-config-001";

declare global {
  interface Window { __firstCanvasShownAt?: number | null }
}

/**
 * Records, in the page, when a canvas is first laid out and shown: a box of some size and not hidden, as Playwright
 * counts an element visible. The time is the page's own, from the start of the tab's first navigation, so a reload
 * cannot restart the clock.
 *
 * The page's own clock, and not the runner's, because the runner can only see the canvas when a check of its own gets a
 * turn on the page's main thread. CI draws in software, and the planner's first render-pipeline compile there holds that
 * thread for 2 to 3.5 s. When the compile began within a moment of the canvas appearing, the runner saw the canvas 4 to
 * 6 s after the page had shown it (T-944).
 */
async function recordFirstCanvasShown(page: import("@playwright/test").Page): Promise<void> {
  await page.addInitScript(() => {
    if (window.top !== window) return;
    let start = performance.timeOrigin;
    try {
      const stored = window.sessionStorage.getItem("e2e:first-canvas:start");
      if (stored === null) window.sessionStorage.setItem("e2e:first-canvas:start", String(start));
      else start = Number(stored);
    } catch {
      // Storage refused: this document's own navigation start is the clock left.
    }
    window.__firstCanvasShownAt = null;
    const check = (): void => {
      if (window.__firstCanvasShownAt !== null) return;
      for (const canvas of document.querySelectorAll("canvas")) {
        const box = canvas.getBoundingClientRect();
        if (box.width > 0 && box.height > 0 && window.getComputedStyle(canvas).visibility !== "hidden") {
          window.__firstCanvasShownAt = performance.timeOrigin + performance.now() - start;
          return;
        }
      }
    };
    // Added elements catch the canvas as it arrives; frames and a timer catch one sized or shown by style alone. Each
    // stops once the canvas has been seen.
    const observer = new MutationObserver(() => { check(); if (window.__firstCanvasShownAt !== null) observer.disconnect(); });
    observer.observe(document, { subtree: true, childList: true });
    const frame = (): void => { check(); if (window.__firstCanvasShownAt === null) window.requestAnimationFrame(frame); };
    window.requestAnimationFrame(frame);
    const timer = window.setInterval(() => { check(); if (window.__firstCanvasShownAt !== null) window.clearInterval(timer); }, 100);
  });
}

/** Register the mock route used by all editor-canvas tests. */
async function mockEditorConfig(page: import("@playwright/test").Page): Promise<void> {
  await page.route(`${API}/public/configurations/${CONFIG_ID}`, (route) => {
    void route.fulfill({
      json: {
        data: {
          id: CONFIG_ID,
          spaceId: "e2e-space-001",
          venueId: "e2e-venue-001",
          userId: null,
          name: "Test Layout",
          isPublicPreview: true,
          revision: 1,
          objects: [],
        },
      },
    });
  });
}

/**
 * How soon the built site must show the planner's canvas, on the page's own clock (T-965). On that clock, served by
 * Vite's preview of the Build job's dist as CI's built-site job serves it, 204 loads on 12 fresh hosted runners of both
 * clouds took 0.42 to 0.95 s, a machine's first load no slower than its later ones. 3 s is 3.2 times the slowest of
 * them. Not 2 s, about twice the slowest, because loads on different kinds of machine already ranged over more than
 * twofold, and a retried case fails the release gate: the margin is against flaking. So it catches a regression of about three times
 * or more, not a smaller one. docs/state/tasks/T-965-built-site-page-load.md has the figures.
 */
const BUILT_SITE_LOAD_BUDGET_MS = 3_000;

test.describe("Performance", () => {
  // It times the built site a visitor loads. CI's built-site job serves the Build job's own dist with Vite's preview and
  // runs this case there alone (.github/gpu/built-site-tests.txt); the development server the other cases use is not
  // what it measures, so it skips there. To run it: build the web app, then run it with E2E_WEB_SERVER=preview.
  test("page loads within its budget, on the built site", async ({ page }) => {
    test.skip(process.env["E2E_WEB_SERVER"] !== "preview", "it times the built site, served by Vite's preview (E2E_WEB_SERVER=preview)");
    await mockEditorConfig(page);
    await recordFirstCanvasShown(page);
    await page.goto(`/plan/${CONFIG_ID}`);
    await page.waitForSelector("canvas", { timeout: 15_000 });
    // The page's mark is taken as the canvas is shown, so it is there once the runner sees the canvas, or very soon after.
    await expect.poll(() => page.evaluate(() => window.__firstCanvasShownAt ?? null), { timeout: 5_000 }).not.toBeNull();
    const shownAt = await page.evaluate(() => window.__firstCanvasShownAt ?? null);
    // Every run's report carries the time, so its headroom under the budget, and any drift towards it, can be read.
    test.info().annotations.push({ type: "canvas shown, page clock",
      description: `${shownAt === null ? "not recorded" : String(Math.round(shownAt))} ms of a ${String(BUILT_SITE_LOAD_BUDGET_MS)} ms budget` });
    expect(shownAt, "when the page first showed a canvas, on its own clock").toBeLessThan(BUILT_SITE_LOAD_BUDGET_MS);
  });

  test("no uncaught JavaScript errors on load", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => { errors.push(err.message); });

    await mockEditorConfig(page);
    await page.goto(`/plan/${CONFIG_ID}`);
    await page.waitForSelector("canvas", { timeout: 15_000 });
    // Allow a brief settle period
    await page.waitForTimeout(1_000);

    // Filter out known benign warnings (Three.js deprecation warnings, etc.)
    const criticalErrors = errors.filter((e) =>
      !e.includes("deprecated") &&
      !e.includes("THREE.") &&
      !e.includes("WebGL"),
    );
    expect(criticalErrors).toHaveLength(0);
  });

  test("no failed network requests for core assets", async ({ page }) => {
    const failedRequests: string[] = [];
    page.on("requestfailed", (req) => {
      const url = req.url();
      // Ignore external requests (Clerk, analytics, etc.)
      if (url.includes("localhost") || url.includes("127.0.0.1")) {
        failedRequests.push(`${req.method()} ${url}: ${req.failure()?.errorText ?? "unknown"}`);
      }
    });

    await mockEditorConfig(page);
    await page.goto(`/plan/${CONFIG_ID}`);
    await page.waitForSelector("canvas", { timeout: 15_000 });
    await page.waitForTimeout(2_000);

    // Allow API calls to fail (no backend) but JS/CSS assets must load
    const assetFailures = failedRequests.filter((r) =>
      r.includes(".js") || r.includes(".css") || r.includes(".woff"),
    );
    expect(assetFailures).toHaveLength(0);
  });

  test("code splitting works — hallkeeper chunk loads lazily", async ({ page }) => {
    const loadedScripts: string[] = [];
    page.on("response", (res) => {
      if (res.url().endsWith(".js")) {
        loadedScripts.push(res.url());
      }
    });

    await mockEditorConfig(page);
    await page.goto(`/plan/${CONFIG_ID}`);
    await page.waitForSelector("canvas", { timeout: 15_000 });

    // The route chunks should NOT be loaded on the editor page. Shared
    // domain modules in @omnitwin/types include "hallkeeper" in their file
    // names, so match only actual page/chunk entry points.
    const routeChunks = loadedScripts.filter((s) =>
      s.includes("/src/pages/HallkeeperPage")
      || s.includes("/src/pages/DashboardPage")
      || /assets\/(?:HallkeeperPage|DashboardPage)-/.test(s),
    );
    expect(routeChunks).toHaveLength(0);
  });
});
