import { test, expect, type Page } from "@playwright/test";
import { HallkeeperSheetV2Schema, type HallkeeperSheetV2 } from "@omnitwin/types";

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


const OUT = process.env.LAB_OUT ?? ".";
const TABLE = "furniture|Centre|6ft Round Table with 10 chairs|0";
const STAGE = "structure|North wall|Stage Platform|0";

/** The browser's own store hangs for every later open: a connection that does not give way to an upgrade. A tick made
 *  on this device earlier waits in it. Really IndexedDB, really unanswered; nothing of the page is stood in for. */
async function hangStore(page: Page): Promise<void> {
  await page.addInitScript(([config, row]) => {
    const w = window as unknown as { __release?: () => void; __hung?: Promise<void> };
    const first = indexedDB.open("omnitwin-hallkeeper", 1);
    first.onupgradeneeded = () => { first.result.createObjectStore("progress-queue"); };
    let conn: IDBDatabase | null = null;
    w.__hung = new Promise((done) => {
      first.onsuccess = () => {
        conn = first.result;
        const put = conn.transaction("progress-queue", "readwrite").objectStore("progress-queue")
          .put({ storedAt: "2026-10-10T09:00:00.000Z", value: { configId: config, eventId: null, rowKey: row, desiredChecked: true, queuedAt: "2026-10-10T09:00:00.000Z", opId: "10000000-0000-4000-8000-0000000000f1", authorUserId: "e2e-user-hallkeeper" } }, `${config}:${row}`);
        put.onsuccess = () => {
          const up = indexedDB.open("omnitwin-hallkeeper", 2);
          up.onupgradeneeded = () => { up.transaction?.abort(); };
          up.onerror = (event) => { event.preventDefault(); };
          up.onblocked = () => { done(); };
        };
      };
    });
    w.__release = () => { conn?.close(); };
  }, [CONFIG_ID, TABLE] as const);
}

for (const [name, width, height] of [["390", 390, 844], ["1180", 1180, 820], ["1440", 1440, 900]] as const) {
  test(`the sheet on a hung device, ${name}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await seedAuthenticatedHallkeeper(page);
    await mockSheetData(page);
    // A colleague has checked the stage; what this device sends is never answered with a 2xx, so its tick stays waiting.
    await page.unroute(`${API}/hallkeeper/${CONFIG_ID}/progress`);
    await page.route(`${API}/hallkeeper/${CONFIG_ID}/progress`, (route) => {
      void (route.request().method() === "GET"
        ? route.fulfill({ json: { data: { configId: CONFIG_ID, eventId: null, linkedEvents: 0, checked: { [STAGE]: "2026-10-10T09:30:00.000Z" } } } })
        : route.fulfill({ status: 503, json: { error: "Not now", code: "UNAVAILABLE" } }));
    });
    await hangStore(page);
    const from = Date.now();
    await page.goto(`/hallkeeper/${CONFIG_ID}`);
    await page.evaluate(() => (window as unknown as { __hung: Promise<void> }).__hung);
    const main = page.getByRole("main", { name: /^Hallkeeper sheet for Annual Gala/u });
    let shown = true;
    try { await main.waitFor({ timeout: 12_000 }); } catch { shown = false; }
    console.log(`LOOK ${name}: sheet shown ${String(shown)} after ${String(Date.now() - from)} ms`);
    await page.screenshot({ path: `${OUT}/${process.env.LOOK ?? "new"}-${name}-silent.png` });
    expect(shown).toBe(true);
    const line = page.getByText(/^This device has not answered yet/u);
    await expect(line).toBeVisible();
    const box = await line.boundingBox();
    console.log(`LOOK ${name}: line ${JSON.stringify(box)} page ${String(await page.evaluate(() => document.documentElement.scrollWidth))} wide of ${String(width)}`);
    await line.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${OUT}/new-${name}-line.png` });
    await page.evaluate(() => { (window as unknown as { __release: () => void }).__release(); });
    await expect(line).toHaveCount(0);
    await expect(page.getByRole("status", { name: "1 offline edit pending sync" })).toBeVisible();
    await page.screenshot({ path: `${OUT}/new-${name}-answered.png` });
  });
}
