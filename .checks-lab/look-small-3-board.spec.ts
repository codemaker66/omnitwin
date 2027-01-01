import { expect, test, type Page, type Route } from "@playwright/test";
import { EventDayIssueSchema, EventDayOpsBoardSchema, OpsTaskSchema, type EventDayOpsBoard } from "@omnitwin/types";

// ---------------------------------------------------------------------------
// E2E: the event-day board without a connection (/ops/events/:id), roadmap N4.
//
// A hallkeeper loses the venue's wifi mid-setup. Marking a task done and
// logging an issue both keep on the device and say so, the header counts
// what waits, and when the connection returns each write reaches the server
// once and the board reads Synced. The API is intercepted before transport,
// and interception answers even an offline context, so while the phone is
// offline the fixture drops every API request as the network would; the
// context goes offline too, so the page hears the browser's own events.
// ---------------------------------------------------------------------------

const API = "http://localhost:3001";
const NOW = "2026-10-03T12:00:00.000Z";
const VENUE = "20000000-0000-4000-8000-000000000002";
const EVENT = "20000000-0000-4000-8000-000000000301";
const PACK = "20000000-0000-4000-8000-000000000302";
const TASK = "20000000-0000-4000-8000-000000000303";
const uuid = (n: number): string => `20000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const HASH = "d".repeat(64);

function boardWith(taskStatus: "todo" | "done", issues: readonly unknown[]): EventDayOpsBoard {
  return EventDayOpsBoardSchema.parse({
    event: {
      id: EVENT, venueId: VENUE, createdBy: null, name: "Hammermen dinner", eventType: "dinner", status: "ready_for_ops",
      startsAt: NOW, endsAt: null, guestCount: 180, clientName: null, notes: null, createdAt: NOW, updatedAt: NOW,
    },
    phases: [],
    handoffPack: {
      pack: {
        id: PACK, eventId: EVENT, configId: uuid(304), snapshotId: uuid(305), snapshotHash: HASH, version: 2, status: "compiled",
        sourceLabel: "Approved configuration snapshot v2", summary: "Grand Hall dinner handoff.", createdBy: null, compiledAt: NOW, updatedAt: NOW,
      },
      taskGroups: [],
      opsTasks: [{
        id: TASK, handoffPackId: PACK, taskGroupId: null, phaseId: null, kind: "setup", title: "Set 18 round tables",
        detail: "From the approved Grand Hall dinner layout.", status: taskStatus, sortOrder: 0, dueLabel: "Before doors",
        sourceRef: "handoff-pack-v2", createdAt: NOW, updatedAt: NOW,
      }],
      furniturePickList: { id: uuid(306), handoffPackId: PACK, title: "Pick list", totalItems: 18, createdAt: NOW },
      pickListItems: [],
      supplierInstructions: [],
      loadInSequence: [],
      breakdownSequence: [],
      roomFlipPlans: [],
      beoDocument: {
        id: uuid(307), handoffPackId: PACK, title: "BEO", body: "Internal operations handoff.", sourceSnapshotHash: HASH,
        safeStatus: "internal_operations_handoff", createdAt: NOW,
      },
      snapshotDiff: {
        id: uuid(308), handoffPackId: PACK, previousSnapshotHash: null, currentSnapshotHash: HASH, addedCount: 0, removedCount: 0,
        changedCount: 0, summary: "No changes.", payload: { added: [], removed: [], changed: [] }, createdAt: NOW,
      },
    },
    assignments: [],
    issues,
    statusUpdates: [],
    setupProgress: { totalTasks: 1, doneTasks: taskStatus === "done" ? 1 : 0, blockedTasks: 0, activeTasks: taskStatus === "done" ? 0 : 1, percent: taskStatus === "done" ? 100 : 0 },
    supplierArrivals: [],
    escalationNotes: [],
    changesSinceLastHandoff: {
      handoffPackId: PACK, summary: "No changes.", added: [], removed: [], changed: [], currentSnapshotHash: HASH, previousSnapshotHash: null,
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
  }, VENUE);
  const json = (route: Route, data: unknown, status = 200): void => { void route.fulfill({ status, json: { data } }); };
  await page.route(`${API}/**`, (route) => { void route.fulfill({ status: 404, json: { error: "Not in this fixture", code: "NOT_FOUND" } }); });
  await page.route(`${API}/notifications**`, (route) => {
    json(route, new URL(route.request().url()).pathname.endsWith("unread-count") ? { unread: 0 } : []);
  });
  await page.route(`${API}/events/${EVENT}/ops-board`, (route) => { json(route, boardWith(taskStatus, issues)); });
  await page.route(`${API}/events/${EVENT}/change-feed**`, (route) => { json(route, []); });
  await page.route(`${API}/events/${EVENT}/changes-awaiting-acknowledgement`, (route) => { json(route, []); });
  await page.route(`${API}/events/${EVENT}/change-acknowledgements**`, (route) => { json(route, []); });
  await page.route(`${API}/events/${EVENT}/mission`, (route) => { void route.fulfill({ status: 404, json: { error: "No mission", code: "NOT_FOUND" } }); });
  await page.route(`${API}/ops-tasks/${TASK}/status`, (route) => {
    const body = route.request().postDataJSON() as { readonly status: "todo" | "done"; readonly idempotencyKey: string };
    taskWrites.push(body.idempotencyKey);
    taskStatus = body.status;
    json(route, OpsTaskSchema.parse({
      id: TASK, handoffPackId: PACK, taskGroupId: null, phaseId: null, kind: "setup", title: "Set 18 round tables",
      detail: "From the approved Grand Hall dinner layout.", status: body.status, sortOrder: 0, dueLabel: "Before doors",
      sourceRef: "handoff-pack-v2", createdAt: NOW, updatedAt: NOW,
    }));
  });
  await page.route(`${API}/events/${EVENT}/issues`, (route) => {
    const body = route.request().postDataJSON() as { readonly title: string; readonly detail: string; readonly severity: "info" | "attention" | "urgent" };
    issueWrites.push(body.title);
    const issue = EventDayIssueSchema.parse({
      id: uuid(320 + issues.length), eventId: EVENT, phaseId: null, opsTaskId: null, title: body.title, detail: body.detail,
      status: "open", severity: body.severity, source: "hallkeeper", reportedBy: null, assignedTo: null, escalationNote: null,
      createdAt: NOW, updatedAt: NOW, resolvedAt: null,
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
  await page.goto(`/ops/events/${EVENT}`);
  await expect(page.getByRole("heading", { name: "Hammermen dinner" })).toBeVisible();
  return network;
}

// The small mends of the third batch on the event-day board, looked at: the keyboard's way to the report, and the whole timeline.
test.use({ locale: "en-GB", timezoneId: "Europe/London", serviceWorkers: "block" });
test.describe.configure({ timeout: 150_000 });
const OUT = process.env["LAB_OUT"] ?? "test-results";
const PHASES = ["Arrival", "Drinks reception", "Dinner", "Speeches", "Ceilidh", "Carriages"];

for (const [width, height] of [[1440, 900], [390, 844]] as const) {
  const size = String(width);
  test(`the way to the report and the timeline at ${size}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const board = boardWith("todo", []);
    const [task] = board.handoffPack?.opsTasks ?? [];
    if (task === undefined || board.handoffPack === null) throw new Error("The stand-in has no task.");
    const full = EventDayOpsBoardSchema.parse({
      ...board,
      phases: PHASES.map((name, n) => ({
        id: uuid(400 + n), eventId: EVENT, spaceId: null, templateKey: "arrival", name, sortOrder: n, startsAt: NOW, durationMinutes: 30 + n * 15,
        guestCount: 180, opsTasksCount: 1, reviewGatesCount: 0, densityStatus: "not_checked", densityLabel: "Density not checked",
        staffConflictsStatus: "not_checked", staffConflictsLabel: "Staff conflicts not checked", notes: null, createdAt: NOW, updatedAt: NOW,
      })),
      handoffPack: { ...board.handoffPack, opsTasks: ["Set 18 round tables", "Lay the dance floor", "Put out the lectern"].map((title, n) => ({ ...task, id: uuid(500 + n), title, sortOrder: n })) },
      setupProgress: { totalTasks: 3, doneTasks: 0, blockedTasks: 0, activeTasks: 3, percent: 0 },
    });
    await openBoard(page);
    await page.route(`${API}/events/${EVENT}/ops-board`, (route) => { void route.fulfill({ json: { data: full } }); });
    await page.reload();
    await expect(page.getByText("Put out the lectern")).toBeVisible({ timeout: 30_000 });
    await page.screenshot({ path: `${OUT}/board-${size}.png` });

    // By the keyboard alone, from the page's own beginning.
    await page.locator("#dashboard-main").focus();
    await page.keyboard.press("Tab");
    const way = page.getByRole("button", { name: "Skip to the issue report" });
    await expect(way).toBeFocused();
    await expect(way).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: `${OUT}/board-${size}-way-shown.png` });
    await page.keyboard.press("Enter");
    await expect(page.getByLabel("Title", { exact: true })).toBeFocused();
    await page.waitForTimeout(900);
    await expect(page.getByLabel("Title", { exact: true })).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: `${OUT}/board-${size}-at-the-report.png` });

    const timeline = page.getByRole("region", { name: "Phase timeline" });
    await timeline.focus();
    await page.waitForTimeout(600);
    await page.screenshot({ path: `${OUT}/board-${size}-timeline.png` });
    await timeline.evaluate((element) => { element.scrollLeft = 0; });
    for (let press = 0; press < 30; press += 1) { await page.keyboard.press("ArrowRight"); await page.waitForTimeout(60); }
    await expect(timeline.getByText("Carriages")).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: `${OUT}/board-${size}-timeline-its-end.png` });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  });
}
