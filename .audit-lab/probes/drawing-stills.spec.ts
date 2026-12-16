import { mkdirSync } from "node:fs";
import { test, expect, type Page } from "@playwright/test";

// Stills of the Draw tools for the owner: the panel with its sentence on where the drawing is kept, at
// two desktop sizes and a phone's, in a browser that refuses the site its storage and in one that keeps
// it. Each still is written whether or not the panel says what it should; the last check says that.

const API = "http://localhost:3001";
const CONFIG_ID = "e2e-config-001";
const OUT = `${process.env["LAB_OUT"] ?? "test-results"}/stills`;

const SIZES = [
  { name: "1280x720", width: 1280, height: 720, touch: false },
  { name: "1920x1080", width: 1920, height: 1080, touch: false },
  { name: "phone-390x844", width: 390, height: 844, touch: true },
] as const;
const BROWSERS = [
  { name: "refuses-storage", refuses: true, words: "Drawings for this layout are kept in this tab until it closes." },
  { name: "keeps-storage", refuses: false, words: "Drawings for this layout are kept on this device." },
] as const;

async function routeTheLayout(page: Page): Promise<void> {
  const space = { id: "e2e-space-001", venueId: "e2e-venue-001", name: "Test room", slug: "test-room",
    widthM: "20", lengthM: "15", heightM: "6", floorPlanOutline: [] };
  const venue = { id: "e2e-venue-001", name: "Test venue", slug: "test-venue", address: "Test address",
    logoUrl: null, brandColour: null, spaces: [space] };
  await page.route(`${API}/venues/e2e-venue-001`, (route) => route.fulfill({ json: { data: venue } }));
  await page.route(`${API}/venues/e2e-venue-001/spaces/e2e-space-001`, (route) => route.fulfill({ json: { data: space } }));
  await page.route(`${API}/public/configurations/${CONFIG_ID}`, (route) => route.fulfill({ json: { data: {
    id: CONFIG_ID, spaceId: "e2e-space-001", venueId: "e2e-venue-001", userId: null, name: "Test Layout",
    isPublicPreview: true, revision: 1, objects: [] } } }));
  await page.route(`${API}/assets/runtime-packages/latest*`, (route) => route.fulfill({ json: { data: null } }));
  await page.route(`${API}/truth-mode/summary*`, (route) => route.fulfill({ json: { data: {
    targetType: "configuration", targetId: CONFIG_ID, source: "Planning context - not a measured source of record",
    confidence: "unknown", assumption: "Human review required before reliance", evidenceStatus: "not_checked",
    reviewGate: "Human review required", staleState: "unknown",
    safeWording: ["Planning evidence - human review required before operational reliance."], humanReviewRequired: true,
    counts: { evidenceItems: 0, checkResults: 0, assumptions: 0, reviewGates: 0, staleEvents: 0 } } } }));
}

for (const size of SIZES) {
  test.describe(`the Draw tools at ${size.name}`, () => {
    test.use({ viewport: { width: size.width, height: size.height }, hasTouch: size.touch });
    for (const browser of BROWSERS) {
      test(`in a browser that ${browser.refuses ? "refuses" : "keeps"} storage`, async ({ page }) => {
        if (browser.refuses) {
          await page.addInitScript(() => {
            for (const name of ["localStorage", "sessionStorage"] as const) {
              Object.defineProperty(window, name, {
                configurable: true,
                get: () => { throw new DOMException("The operation is insecure.", "SecurityError"); },
              });
            }
          });
        }
        await routeTheLayout(page);
        await page.goto(`/plan/${CONFIG_ID}?event-question=off`);
        await page.waitForSelector("canvas", { timeout: 20_000 });
        // Open the Draw tools as the planner's own Draw commands do, on a desktop and on a phone alike.
        await page.evaluate(() => {
          window.dispatchEvent(new CustomEvent("venviewer:planner-toolbar-command", { detail: "open-markup" }));
        });
        const panel = page.getByTestId("markup-panel");
        mkdirSync(OUT, { recursive: true });
        const stem = `${OUT}/${size.name}-${browser.name}`;
        try {
          await expect(panel).toBeVisible({ timeout: 10_000 });
          // The panel slides in; the still waits for its own animations to end.
          await panel.evaluate(async (element) => {
            await Promise.all(element.getAnimations({ subtree: true })
              .filter((animation) => animation.effect?.getComputedTiming().endTime !== Infinity)
              .map(async (animation) => { await animation.finished.catch(() => undefined); }));
          });
        } finally {
          await page.screenshot({ path: `${stem}-page.png` });
          if (await panel.isVisible()) await panel.screenshot({ path: `${stem}-panel.png` });
        }
        await expect(panel.getByText(browser.words, { exact: true })).toBeVisible();
      });
    }
  });
}
