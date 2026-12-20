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
    // Mutations catch the canvas as it is added; frames and a timer catch a canvas sized or shown by style alone.
    const observer = new MutationObserver(() => { check(); if (window.__firstCanvasShownAt !== null) observer.disconnect(); });
    observer.observe(document, { subtree: true, childList: true, attributes: true });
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

// A measurement on a throwaway branch, never to be merged (T-944): the page-load case as the change makes it, with
// both measures printed for every load, the runner's clock as before and the page's own.
test("both measures of the page-load case, load by load", async ({ page }, testInfo) => {
  await mockEditorConfig(page);
  await recordFirstCanvasShown(page);
  const start = Date.now();
  await page.goto(`/plan/${CONFIG_ID}`);
  await page.waitForSelector("canvas", { timeout: 15_000 });
  const runner = Date.now() - start;
  await expect.poll(() => page.evaluate(() => window.__firstCanvasShownAt ?? null), { timeout: 5_000 }).not.toBeNull();
  const shownAt = await page.evaluate(() => window.__firstCanvasShownAt ?? null);
  // eslint-disable-next-line no-console -- the measurement's output
  console.log(`T944PROOF repeat=${String(testInfo.repeatEachIndex)} runner=${String(runner)} page=${String(Math.round(shownAt ?? -1))}`);
});
