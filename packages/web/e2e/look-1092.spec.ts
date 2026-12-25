import { test, expect, type Page } from "@playwright/test";
import { HallkeeperSheetV2Schema, type HallkeeperSheetV2 } from "@omnitwin/types";
import { edgeContrast, unreadableText } from "./support/readability.js";

// ---------------------------------------------------------------------------
// E2E: Hallkeeper page — events sheet web view
//
// The room is the main heading; the event is its subtitle. Setup categories
// reveal each phase's rows while the full manifest remains printable. Review
// metadata is visible in the summary/brief and on the printed approval stamp.
// API fixtures are intercepted before transport, so these tests exercise the
// client workflow and runtime contract, not server-side authorization.
// ---------------------------------------------------------------------------

const API = "http://localhost:3001";
const CONFIG_ID = "10000000-0000-4000-8000-000000000001";

// ---------------------------------------------------------------------------
// Runtime-validated standalone sheet fixture
// ---------------------------------------------------------------------------

// Validate the fixture at the same boundary as the page. Invalid UUIDs must
// fail here rather than masquerading as missing hallkeeper controls.
const MOCK_SHEET = HallkeeperSheetV2Schema.parse({
  venue: {
    name: "Trades Hall Glasgow",
    address: "85 Glassford Street, Glasgow G1 1UH",
    logoUrl: null,
    timezone: "Europe/London",
  },
  space: { name: "Grand Hall", widthM: 21, lengthM: 10, heightM: 7 },
  config: { id: CONFIG_ID, name: "Annual Gala", layoutStyle: "dinner-banquet", guestCount: 120 },
  timing: null,
  instructions: null,
  phases: [
    {
      phase: "structure",
      zones: [
        { zone: "North wall", rows: [
          { key: "structure|North wall|Stage Platform|0", name: "Stage Platform", category: "stage", qty: 1, afterDepth: 0, isAccessory: false, notes: "" },
        ] },
      ],
    },
    {
      phase: "furniture",
      zones: [
        { zone: "Centre", rows: [
          { key: "furniture|Centre|6ft Round Table with 10 chairs|0", name: "6ft Round Table with 10 chairs", category: "table", qty: 10, afterDepth: 0, isAccessory: false, notes: "" },
        ] },
      ],
    },
    {
      phase: "dress",
      zones: [
        { zone: "Centre", rows: [
          { key: "dress|Centre|Ivory Tablecloth|0", name: "Ivory Tablecloth", category: "decor", qty: 10, afterDepth: 0, isAccessory: true, notes: "" },
          { key: "dress|Centre|Gold Organza Runner|1", name: "Gold Organza Runner", category: "decor", qty: 10, afterDepth: 1, isAccessory: true, notes: "" },
        ] },
      ],
    },
  ],
  totals: {
    entries: [
      { name: "6ft Round Table with 10 chairs", category: "table", qty: 10 },
      { name: "Gold Organza Runner", category: "decor", qty: 10 },
      { name: "Ivory Tablecloth", category: "decor", qty: 10 },
      { name: "Stage Platform", category: "stage", qty: 1 },
    ],
    totalRows: 4,
    totalItems: 31,
  },
  diagramUrl: null,
  webViewUrl: `http://localhost:5173/hallkeeper/${CONFIG_ID}`,
  generatedAt: "2026-04-13T10:00:00.000Z",
  approval: null,
});

// ---------------------------------------------------------------------------
// Route-mock helper — fulfils /v2 (new) and leaves /data (v1) unmocked
// so a stale consumer fails loud rather than pretending to work.
// ---------------------------------------------------------------------------

async function mockSheetData(page: Page, data: HallkeeperSheetV2 = MOCK_SHEET): Promise<void> {
  const validated = HallkeeperSheetV2Schema.parse(data);
  await page.route(`${API}/hallkeeper/${CONFIG_ID}/v2`, (route) => {
    void route.fulfill({ json: { data: validated } });
  });
  // These standalone legacy sheets have no separately linked event/context or
  // review snapshot. Return their explicit unavailable states without a live API.
  await page.route(`${API}/configurations/${CONFIG_ID}`, (route) => {
    void route.fulfill({ status: 403, json: { error: "No linked context in this fixture", code: "FORBIDDEN" } });
  });
  await page.route(`${API}/configurations/${CONFIG_ID}/review/available-transitions`, (route) => {
    void route.fulfill({ status: 404, json: { error: "No review record", code: "NOT_FOUND" } });
  });
  await page.route(`${API}/configurations/${CONFIG_ID}/snapshot/latest`, (route) => {
    void route.fulfill({ status: 404, json: { error: "No snapshot", code: "NOT_FOUND" } });
  });
  // Mock the progress endpoint — starts with no checked rows
  await page.route(`${API}/hallkeeper/${CONFIG_ID}/progress`, (route) => {
    if (route.request().method() === "GET") {
      void route.fulfill({ json: { data: { configId: CONFIG_ID, checked: {} } } });
    } else if (route.request().method() === "PATCH") {
      // Optimistic UI — the page updates locally before the PATCH resolves
      const body = route.request().postDataJSON() as { rowKey: string; checked?: unknown };
      expect(typeof body.checked).toBe("boolean");
      const checked = body.checked;
      void route.fulfill({ json: { data: { configId: CONFIG_ID, rowKey: body.rowKey, checked } } });
    } else {
      void route.continue();
    }
  });
}

// ---------------------------------------------------------------------------
// Auth seeding — the hallkeeper route is gated by ProtectedRoute, so tests
// that expect to reach the page must seed an authenticated user before the
// app mounts. main.tsx reads `window.__OMNITWIN_E2E__` + `__OMNITWIN_SEED_USER__`
// on first render (dev-only branch, dead-code-eliminated in prod builds).
// ---------------------------------------------------------------------------

async function seedAuthenticatedPlanner(page: Page): Promise<void> {
  await page.addInitScript(() => {
    // Opt in to the E2E auth bypass
    Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
    Object.defineProperty(window, "__OMNITWIN_SEED_USER__", {
      value: {
        id: "e2e-user-planner",
        email: "planner@e2e.test",
        role: "planner",
        venueId: null,
        name: "E2E Planner",
      },
      writable: false,
    });
  });
}

/** The venue's own hallkeeper: the person whose ticks the checklist records.
 *  A layout's planner reads the checklist and ticks nothing (release audit
 *  tenancy-f-2); the phone cases below read it as the planner. */
async function seedAuthenticatedHallkeeper(page: Page): Promise<void> {
  await page.addInitScript(() => {
    Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
    Object.defineProperty(window, "__OMNITWIN_SEED_USER__", {
      value: {
        id: "e2e-user-hallkeeper",
        email: "hallkeeper@e2e.test",
        role: "hallkeeper",
        venueId: "00000000-0000-4000-8000-0000000000e2",
        name: "E2E Hallkeeper",
      },
      writable: false,
    });
  });
}

async function seedUnauthenticatedE2E(page: Page): Promise<void> {
  await page.addInitScript(() => {
    Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
    Object.defineProperty(window, "__OMNITWIN_SEED_USER__", { value: null, writable: false });
  });
}

// ---------------------------------------------------------------------------
// Hallkeeper page — full-data render tests
// ---------------------------------------------------------------------------

const OUT = "D:/claude/whole-project-20261224/sheet/looks";
type Answer = "none" | "silent" | "rejected" | "approved";
for (const [size, width, height, scale] of [["phone", 390, 844, 2], ["desk", 1440, 900, 1]] as const) {
  test.describe(size, () => {
    test.use({ viewport: { width, height }, deviceScaleFactor: scale });
    test(`look 1092 ${size}`, async ({ page }) => {
      test.setTimeout(180_000);
      let answer: Answer = "none"; let asked = 0;
      await seedAuthenticatedHallkeeper(page);
      await mockSheetData(page);
      await page.route(`${API}/configurations/${CONFIG_ID}/review/available-transitions`, (route) => {
        asked += 1;
        if (answer === "silent") return;
        if (answer === "none") { void route.fulfill({ status: 503, json: { error: "No answer yet", code: "UNAVAILABLE" } }); return; }
        void route.fulfill({ json: { data: { configurationId: CONFIG_ID, currentStatus: answer, availableTransitions: [], internalDemoReviewEligible: false } } });
      });
      const shoot = async (name: string): Promise<void> => {
        await page.waitForTimeout(400);
        await page.screenshot({ path: `${OUT}/${size}-${name}.png` });
        console.log(`LOOK ${size} ${name}: asked ${String(asked)}; wider than the screen: ${String(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth))}; bands: ${JSON.stringify(await page.locator(".hkf-approval-band").allInnerTexts())}`);
      };
      await page.goto(`/hallkeeper/${CONFIG_ID}`);
      await page.getByText("Approval not known", { exact: true }).first().waitFor({ timeout: 60_000 });
      await shoot("1-not-known");
      await page.emulateMedia({ media: "print" }); await page.setViewportSize({ width: 794, height: 1123 }); await shoot("2-paper-not-known");
      await page.emulateMedia({ media: "screen" }); await page.setViewportSize({ width, height });
      answer = "rejected"; await page.evaluate(() => { window.dispatchEvent(new Event("online")); });
      await page.getByRole("alert").filter({ hasText: "Rejected" }).waitFor();
      await shoot("3-rejected");
      answer = "approved"; await page.reload();
      await page.getByText("Not the approved sheet", { exact: true }).first().waitFor({ timeout: 60_000 });
      await shoot("4-not-the-approved-sheet");
      await page.emulateMedia({ media: "print" }); await page.setViewportSize({ width: 794, height: 1123 }); await shoot("5-paper-not-the-approved-sheet");
      await page.emulateMedia({ media: "screen" }); await page.setViewportSize({ width, height });
      answer = "silent"; await page.reload();
      await page.getByRole("heading", { level: 1, name: "Grand Hall" }).waitFor({ timeout: 60_000 });
      await shoot("6-first-moments");
      const from = Date.now(); await page.getByText("Approval not known", { exact: true }).first().waitFor({ timeout: 20_000 });
      console.log(`LOOK ${size} said it cannot tell ${String(Date.now() - from)} ms later`);
    });
  });
}
