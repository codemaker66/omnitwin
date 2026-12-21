import { test, expect, type Page } from "@playwright/test";

// T-965 proof, never to be merged: the page-load case as changed, with one planted fault. Every canvas is hidden by a
// style until 4 s after the start, past the case's 3 s budget, so the case must fail on the built site.

const API = "http://localhost:3001";
const CONFIG_ID = "e2e-config-001";

declare global {
  interface Window { __firstCanvasShownAt?: number | null; __t965Fault?: string }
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

test("page loads within its budget, on the built site, with a planted fault", async ({ page }) => {
  test.skip(process.env["E2E_WEB_SERVER"] !== "preview", "it times the built site");
  await mockEditorConfig(page);
  await recordFirstCanvasShown(page);
  // The planted fault, adopted by the document itself, which exists before any element does.
  await page.addInitScript(() => {
    if (window.top !== window) return;
    const sheet = new CSSStyleSheet();
    sheet.replaceSync("canvas { visibility: hidden !important; }");
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    window.__t965Fault = "planted";
    window.setTimeout(() => {
      document.adoptedStyleSheets = document.adoptedStyleSheets.filter((one) => one !== sheet);
      window.__t965Fault = "lifted";
    }, Math.max(0, 4_000 - performance.now()));
  });
  await page.goto(`/plan/${CONFIG_ID}`);
  await page.waitForSelector("canvas", { state: "attached", timeout: 15_000 });
  const seen = await page.evaluate(() => ({
    fault: window.__t965Fault ?? "absent",
    hidden: [...document.querySelectorAll("canvas")].some((one) => window.getComputedStyle(one).visibility === "hidden"),
    at: Math.round(performance.now()),
  }));
  await page.waitForSelector("canvas", { timeout: 15_000 });
  await expect.poll(() => page.evaluate(() => window.__firstCanvasShownAt ?? null), { timeout: 5_000 }).not.toBeNull();
  const shownAt = await page.evaluate(() => window.__firstCanvasShownAt ?? null);
  // eslint-disable-next-line no-console -- the proof's output
  console.log(`T965FAULT fault=${seen.fault} hiddenCanvasAt=${String(seen.hidden ? seen.at : -1)} page=${String(Math.round(shownAt ?? -1))}`);
  expect(shownAt, "when the page first showed a canvas, on its own clock").toBeLessThan(3_000);
});
