import { test, expect, type Page } from "@playwright/test";

// T-965 probe, never to be merged: the page-load case's own measure, on the built site, printed for every load.
// "warm" draws once in this browser's graphics, so a load after it does not pay a fresh machine's first use of them.

const API = "http://localhost:3001";
const CONFIG_ID = "e2e-config-001";

declare global {
  interface Window { __firstCanvasShownAt?: number | null }
}

async function recordFirstCanvasShown(page: Page): Promise<void> {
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
    const observer = new MutationObserver(() => { check(); if (window.__firstCanvasShownAt !== null) observer.disconnect(); });
    observer.observe(document, { subtree: true, childList: true });
    const frame = (): void => { check(); if (window.__firstCanvasShownAt === null) window.requestAnimationFrame(frame); };
    window.requestAnimationFrame(frame);
    const timer = window.setInterval(() => { check(); if (window.__firstCanvasShownAt !== null) window.clearInterval(timer); }, 100);
  });
}

async function mockEditorConfig(page: Page): Promise<void> {
  await page.route(`${API}/public/configurations/${CONFIG_ID}`, (route) => {
    void route.fulfill({
      json: {
        data: {
          id: CONFIG_ID, spaceId: "e2e-space-001", venueId: "e2e-venue-001", userId: null,
          name: "Test Layout", isPublicPreview: true, revision: 1, objects: [],
        },
      },
    });
  });
}

test("warm the graphics", async ({ page }) => {
  const started = Date.now();
  await page.setContent("<canvas id=a width=512 height=512></canvas><canvas id=b width=256 height=256></canvas>");
  const renderer = await page.evaluate(async () => {
    const two = (document.getElementById("a") as HTMLCanvasElement).getContext("2d");
    if (two !== null) {
      two.fillRect(0, 0, 1, 1); two.fillText("warm", 10, 10); two.getImageData(0, 0, 8, 8);
    }
    const gl = (document.getElementById("b") as HTMLCanvasElement).getContext("webgl2");
    let name = "no WebGL2";
    if (gl !== null) {
      gl.clearColor(0.2, 0.3, 0.4, 1); gl.clear(gl.COLOR_BUFFER_BIT); gl.finish();
      const info = gl.getExtension("WEBGL_debug_renderer_info");
      name = info === null ? "unnamed" : String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL));
    }
    await new Promise<void>((done) => { requestAnimationFrame(() => { requestAnimationFrame(() => { done(); }); }); });
    return name;
  });
  // eslint-disable-next-line no-console -- the probe's output
  console.log(`T965WARM ms=${String(Date.now() - started)} renderer=${renderer}`);
});

test("built-site load", async ({ page }) => {
  await mockEditorConfig(page);
  await recordFirstCanvasShown(page);
  const started = Date.now();
  await page.goto(`/plan/${CONFIG_ID}`);
  await page.waitForSelector("canvas", { timeout: 15_000 });
  const runner = Date.now() - started;
  await expect.poll(() => page.evaluate(() => window.__firstCanvasShownAt ?? null), { timeout: 5_000 }).not.toBeNull();
  const shownAt = await page.evaluate(() => window.__firstCanvasShownAt ?? -1);
  const nav = await page.evaluate(() => {
    const entry = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
    return entry === undefined ? "none" : `dcl=${String(Math.round(entry.domContentLoadedEventEnd))} load=${String(Math.round(entry.loadEventEnd))}`;
  });
  // eslint-disable-next-line no-console -- the probe's output
  console.log(`T965 page=${String(Math.round(shownAt))} runner=${String(runner)} ${nav}`);
});
