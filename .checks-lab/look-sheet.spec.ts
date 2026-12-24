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


const LAB = process.env["LAB_OUT"] ?? "test-results";
const LOOK = process.env["LOOK"] ?? "after";
async function picture(page: Page, name: string): Promise<void> {
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.screenshot({ path: `${LAB}/${LOOK}-${name}.png`, fullPage: true });
  expect.soft(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), `${name}: nothing runs off the side`).toBeLessThanOrEqual(1);
}

for (const [width, height] of [[390, 844], [1440, 900]] as const) {
  test(`the sheet says from when other people's checks are, at ${String(width)}`, async ({ page }) => {
    let answer: "ok" | "refused" | "never" = "ok";
    await page.setViewportSize({ width, height });
    await page.clock.install({ time: new Date("2026-10-03T12:00:00.000Z") });
    await seedAuthenticatedHallkeeper(page);
    await mockSheetData(page);
    await page.route(`${API}/hallkeeper/${CONFIG_ID}/progress**`, (route) => {
      if (route.request().method() !== "GET") { void route.fallback(); return; }
      if (answer === "refused") { void route.fulfill({ status: 503, json: { error: "Unavailable", code: "UNAVAILABLE" } }); return; }
      if (answer === "never") return;
      void route.fulfill({ json: { data: { configId: CONFIG_ID, checked: {} } } });
    });
    await page.goto(`/hallkeeper/${CONFIG_ID}`);
    await expect(page.getByRole("heading", { name: "Grand Hall" }).first()).toBeVisible();
    await expect(page.getByText(/as read at/u)).toHaveCount(0);
    await picture(page, `sheet-in-touch-${String(width)}`);

    answer = "refused";
    await page.clock.runFor(61_000);
    const said = page.getByRole("status").filter({ hasText: "Other people's checks are as read at 13:00; they could not be read since." });
    await expect(said).toBeVisible();
    expect.soft(await unreadableText(page, "body", `the notice at ${String(width)}`)).toEqual([]);
    await picture(page, `sheet-refused-${String(width)}`);
    await page.emulateMedia({ media: "print" });
    await expect(page.getByText(/setup rows checked; other people's checks as read at 13:00/u)).toBeVisible();
    await picture(page, `sheet-printed-${String(width)}`);
    if (width === 1440) await page.pdf({ path: `${LAB}/${LOOK}-sheet.pdf`, format: "A4", printBackground: true });
    await page.emulateMedia({ media: "screen" });

    answer = "ok";
    await page.clock.runFor(61_000);
    await expect(said).toHaveCount(0);

    // Nobody answers at all: it is said once 25 seconds have gone.
    answer = "never";
    await page.clock.runFor(61_000);
    await expect(page.getByText(/as read at/u)).toHaveCount(0);
    await page.clock.runFor(26_000);
    await expect(page.getByRole("status").filter({ hasText: /as read at 13:0\d; they could not be read since/u })).toBeVisible();
    // The next morning the time has its day beside it.
    await page.clock.setSystemTime(new Date("2026-10-04T07:00:00.000Z"));
    await page.clock.runFor(61_000 + 26_000);
    await picture(page, `sheet-next-morning-${String(width)}`);
    await expect(page.getByRole("status").filter({ hasText: /as read at .*13:0\d.*; they could not be read since/u })).toBeVisible();
  });
}
