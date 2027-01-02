import { expect, test, type Page, type Route } from "@playwright/test";
import { EventDayIssueSchema, EventDayOpsBoardSchema, HallkeeperSheetV2Schema, OpsTaskSchema, type EventDayOpsBoard, type HallkeeperSheetV2 } from "@omnitwin/types";
import { emulate, openDiary } from "./support/diary-timetable.js";

const OUT = process.env.LAB_OUT ?? "test-results";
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

const DAY_NOW = "2026-10-03T12:00:00.000Z";
const DAY_VENUE = "20000000-0000-4000-8000-000000000002";
const DAY_EVENT = "20000000-0000-4000-8000-000000000301";
const DAY_PACK = "20000000-0000-4000-8000-000000000302";
const DAY_TASK = "20000000-0000-4000-8000-000000000303";
const uuid = (n: number): string => `20000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const DAY_HASH = "d".repeat(64);

function boardWith(taskStatus: "todo" | "done", issues: readonly unknown[]): EventDayOpsBoard {
  return EventDayOpsBoardSchema.parse({
    event: {
      id: DAY_EVENT, venueId: DAY_VENUE, createdBy: null, name: "Hammermen dinner", eventType: "dinner", status: "ready_for_ops",
      startsAt: DAY_NOW, endsAt: null, guestCount: 180, clientName: null, notes: null, createdAt: DAY_NOW, updatedAt: DAY_NOW,
    },
    phases: [],
    handoffPack: {
      pack: {
        id: DAY_PACK, eventId: DAY_EVENT, configId: uuid(304), snapshotId: uuid(305), snapshotHash: DAY_HASH, version: 2, status: "compiled",
        sourceLabel: "Approved configuration snapshot v2", summary: "Grand Hall dinner handoff.", createdBy: null, compiledAt: DAY_NOW, updatedAt: DAY_NOW,
      },
      taskGroups: [],
      opsTasks: [{
        id: DAY_TASK, handoffPackId: DAY_PACK, taskGroupId: null, phaseId: null, kind: "setup", title: "Set 18 round tables",
        detail: "From the approved Grand Hall dinner layout.", status: taskStatus, sortOrder: 0, dueLabel: "Before doors",
        sourceRef: "handoff-pack-v2", createdAt: DAY_NOW, updatedAt: DAY_NOW,
      }],
      furniturePickList: { id: uuid(306), handoffPackId: DAY_PACK, title: "Pick list", totalItems: 18, createdAt: DAY_NOW },
      pickListItems: [],
      supplierInstructions: [],
      loadInSequence: [],
      breakdownSequence: [],
      roomFlipPlans: [],
      beoDocument: {
        id: uuid(307), handoffPackId: DAY_PACK, title: "BEO", body: "Internal operations handoff.", sourceSnapshotHash: DAY_HASH,
        safeStatus: "internal_operations_handoff", createdAt: DAY_NOW,
      },
      snapshotDiff: {
        id: uuid(308), handoffPackId: DAY_PACK, previousSnapshotHash: null, currentSnapshotHash: DAY_HASH, addedCount: 0, removedCount: 0,
        changedCount: 0, summary: "No changes.", payload: { added: [], removed: [], changed: [] }, createdAt: DAY_NOW,
      },
    },
    assignments: [],
    issues,
    statusUpdates: [],
    setupProgress: { totalTasks: 1, doneTasks: taskStatus === "done" ? 1 : 0, blockedTasks: 0, activeTasks: taskStatus === "done" ? 0 : 1, percent: taskStatus === "done" ? 100 : 0 },
    supplierArrivals: [],
    escalationNotes: [],
    changesSinceLastHandoff: {
      handoffPackId: DAY_PACK, summary: "No changes.", added: [], removed: [], changed: [], currentSnapshotHash: DAY_HASH, previousSnapshotHash: null,
    },
    sourceStatus: "ready",
  });
}

interface Network {
  readonly taskWrites: string[];
  readonly issueWrites: string[];
  /** While true, every API request fails as a dropped connection would. */
  offline: boolean;
}

async function openBoard(page: Page): Promise<Network> {
  const taskWrites: string[] = [];
  const issueWrites: string[] = [];
  let taskStatus: "todo" | "done" = "todo";
  const issues: unknown[] = [];
  await page.addInitScript((venueId) => {
    Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
    Object.defineProperty(window, "__OMNITWIN_SEED_USER__", {
      value: { id: "e2e-user-hallkeeper", email: "hallkeeper@e2e.test", role: "hallkeeper", venueId, name: "E2E Hallkeeper" },
      writable: false,
    });
  }, DAY_VENUE);
  const json = (route: Route, data: unknown, status = 200): void => { void route.fulfill({ status, json: { data } }); };
  await page.route(`${API}/**`, (route) => { void route.fulfill({ status: 404, json: { error: "Not in this fixture", code: "NOT_FOUND" } }); });
  await page.route(`${API}/notifications**`, (route) => {
    json(route, new URL(route.request().url()).pathname.endsWith("unread-count") ? { unread: 0 } : []);
  });
  await page.route(`${API}/events/${DAY_EVENT}/ops-board`, (route) => { json(route, boardWith(taskStatus, issues)); });
  await page.route(`${API}/events/${DAY_EVENT}/change-feed**`, (route) => { json(route, []); });
  await page.route(`${API}/events/${DAY_EVENT}/changes-awaiting-acknowledgement`, (route) => { json(route, []); });
  await page.route(`${API}/events/${DAY_EVENT}/change-acknowledgements**`, (route) => { json(route, []); });
  await page.route(`${API}/events/${DAY_EVENT}/mission`, (route) => { void route.fulfill({ status: 404, json: { error: "No mission", code: "NOT_FOUND" } }); });
  await page.route(`${API}/ops-tasks/${DAY_TASK}/status`, (route) => {
    const body = route.request().postDataJSON() as { readonly status: "todo" | "done"; readonly idempotencyKey: string };
    taskWrites.push(body.idempotencyKey);
    taskStatus = body.status;
    json(route, OpsTaskSchema.parse({
      id: DAY_TASK, handoffPackId: DAY_PACK, taskGroupId: null, phaseId: null, kind: "setup", title: "Set 18 round tables",
      detail: "From the approved Grand Hall dinner layout.", status: body.status, sortOrder: 0, dueLabel: "Before doors",
      sourceRef: "handoff-pack-v2", createdAt: DAY_NOW, updatedAt: DAY_NOW,
    }));
  });
  await page.route(`${API}/events/${DAY_EVENT}/issues`, (route) => {
    const body = route.request().postDataJSON() as { readonly title: string; readonly detail: string; readonly severity: "info" | "attention" | "urgent" };
    issueWrites.push(body.title);
    const issue = EventDayIssueSchema.parse({
      id: uuid(320 + issues.length), eventId: DAY_EVENT, phaseId: null, opsTaskId: null, title: body.title, detail: body.detail,
      status: "open", severity: body.severity, source: "hallkeeper", reportedBy: null, assignedTo: null, escalationNote: null,
      createdAt: DAY_NOW, updatedAt: DAY_NOW, resolvedAt: null,
    });
    issues.push(issue);
    json(route, issue, 201);
  });
  const network: Network = { taskWrites, issueWrites, offline: false };
  // Registered last, so it runs first: no answer while the phone is offline.
  await page.route(`${API}/**`, (route) => {
    if (network.offline) void route.abort("internetdisconnected");
    else void route.fallback();
  });
  await page.goto(`/ops/events/${DAY_EVENT}`);
  await expect(page.getByRole("heading", { name: "Hammermen dinner" })).toBeVisible();
  return network;
}


const round = (zone: string, chairs: number, qty: number) => ({ key: `furniture|${zone}|6ft Round Table with ${String(chairs)} chairs|0`, name: `6ft Round Table with ${String(chairs)} chairs`, category: "table", qty, afterDepth: 0, isAccessory: false, notes: "" });
const TWO_PARTS = HallkeeperSheetV2Schema.parse({ ...MOCK_SHEET, phases: [
  { phase: "furniture", zones: [
    { zone: "Centre", rows: [round("Centre", 10, 6)] },
    { zone: "Perimeter", rows: [round("Perimeter", 10, 3), round("Perimeter", 9, 2), { key: "furniture|Perimeter|Trestle Table with 3 chairs|0", name: "Trestle Table with 3 chairs", category: "table", qty: 4, afterDepth: 0, isAccessory: false, notes: "" }] },
  ] },
  ...MOCK_SHEET.phases.filter(({ phase }) => phase === "dress"),
] });

for (const [width, height] of [[1440, 900], [768, 1024], [390, 844], [320, 640]] as const) {
  test(`the sheet's sums at ${String(width)}`, async ({ page }) => {
    await page.setViewportSize({ width, height }); await page.emulateMedia({ reducedMotion: "reduce" });
    await seedAuthenticatedHallkeeper(page); await mockSheetData(page, TWO_PARTS);
    await page.goto(`/hallkeeper/${CONFIG_ID}`);
    const sums = page.getByRole("list", { name: "Furniture in all" });
    await expect(sums).toBeVisible();
    await sums.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${OUT}/sheet-sums-${String(width)}.png` });
    await page.getByRole("region", { name: "Setup workspace" }).screenshot({ path: `${OUT}/sheet-work-${String(width)}.png` });
    console.log(`LOOK sheet ${String(width)}: ${(await sums.innerText()).replace(/\n/gu, " | ")}; page scrolls sideways by ${String(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth))}`);
  });
  test(`the event day's task buttons at ${String(width)}`, async ({ page }) => {
    await page.setViewportSize({ width, height }); await page.emulateMedia({ reducedMotion: "reduce" });
    await openBoard(page);
    const actions = page.locator(".event-day-task-actions");
    await actions.scrollIntoViewIfNeeded();
    const before = await actions.boundingBox();
    await actions.getByRole("button", { name: "Done" }).click();
    await expect(actions.getByRole("button", { name: "Done" })).toHaveAttribute("aria-pressed", "true");
    expect(await actions.boundingBox()).toEqual(before);
    await page.mouse.move(2, 2);
    await page.screenshot({ path: `${OUT}/event-day-${String(width)}.png` });
    await page.locator(".event-day-task").first().screenshot({ path: `${OUT}/event-day-task-${String(width)}.png` });
    // What a finger has: one pixel over and under what is seen belongs to the button.
    const tall = await actions.getByRole("button", { name: "Start" }).evaluate((node) => {
      const box = node.getBoundingClientRect(); const x = box.left + box.width / 2; let from = box.top; let to = box.bottom;
      while (document.elementFromPoint(x, from - 1) === node) from -= 1;
      while (document.elementFromPoint(x, to) === node) to += 1;
      return to - from;
    });
    console.log(`LOOK event day ${String(width)}: a finger has ${String(tall)} px on Start`);
    expect(tall).toBeGreaterThanOrEqual(44);
  });
  test(`the brand's own line at ${String(width)}`, async ({ page }) => {
    await page.setViewportSize({ width, height }); await page.emulateMedia({ reducedMotion: "reduce" });
    await emulate(page); await openDiary(page);
    const brand = page.locator(".dashboard-layout-brand-name");
    const reach = await brand.evaluate((node) => {
      const box = node.getBoundingClientRect(); const x = box.left + box.width / 2; let from = box.top; let to = box.bottom;
      while (from > 0 && document.elementFromPoint(x, from - 1) === node) from -= 1;
      while (document.elementFromPoint(x, to) === node) to += 1;
      return { seen: box.height, reach: to - from };
    });
    console.log(`LOOK brand ${String(width)}: ${String(reach.seen)} px seen, ${String(reach.reach)} px to press`);
    expect(reach.reach).toBeGreaterThanOrEqual(24);
    await page.locator("header.dashboard-layout-header").screenshot({ path: `${OUT}/header-${String(width)}.png` });
  });
}
