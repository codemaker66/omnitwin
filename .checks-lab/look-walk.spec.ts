import { expect, test, type Page, type Route } from "@playwright/test";
import { CalendarResponseSchema, EventDayOpsBoardSchema, EventMissionBoardSchema, OpenUrgentIssueSchema, OpsHandoffPackBundleSchema, type EventDayOpsBoard } from "@omnitwin/types";
import { unreadableText } from "./support/readability.js";

// Pictures of the five things that a walk through one booking found, at phone and desktop size: the way to the handoff on the event's page,
// the urgent issue on its room's card (one, several, a long one) and where its link comes to, tomorrow's line on the Day Board, and the
// words of the live running order and of the handoff's page. The parts of a new event's day have no page of their own.
// Put beside the browser stories (packages/web/e2e/) to run; LAB_OUT names the folder. Every name is made up. Not part of the product.

test.use({ locale: "en-GB", timezoneId: "Europe/London", launchOptions: { args: ["--lang=en-GB"] } });
const OUT = process.env["LAB_OUT"] ?? "test-results";
const API = "http://localhost:3001";
const VENUE = "20000000-0000-4000-8000-000000000002";
const ROOMS = [
  ["30000000-0000-4000-8000-000000000001", "Grand Hall", "grand-hall"],
  ["30000000-0000-4000-8000-000000000002", "Saloon", "saloon"],
  ["30000000-0000-4000-8000-000000000003", "North Gallery", "north-gallery"],
  ["30000000-0000-4000-8000-000000000004", "South Gallery", "south-gallery"],
] as const;
const at = (hhmm: string, day = "2026-10-03"): string => new Date(`${day}T${hhmm}:00.000+01:00`).toISOString();
const ONE = new Date(at("13:00")), MORNING = new Date(at("09:30"));
const uuid = (n: number): string => `60000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [DINNER, LUNCH, PACK, MISSION] = [uuid(1), uuid(2), uuid(3), uuid(4)];
const HASH = "a".repeat(64);
const WIDTHS = [390, 1440] as const;
const json = (route: Route, data: unknown): Promise<void> => route.fulfill({ json: { data } });

const booking = (n: number, room: number, title: string, from: string, to: string, eventId: string | null, day = "2026-10-03", more: Record<string, unknown> = {}): unknown => ({
  entryType: "booking", id: uuid(500 + n), spaceId: ROOMS[room]?.[0], kind: "ink", status: "active", state: "ink", title, eventType: "dinner",
  startsAt: at(from, day), endsAt: at(to, day), rank: null, jointFlag: false, decisionAt: null, ownerUserId: null, nextAction: null, nextActionDueAt: null,
  eventId, seriesId: null, guestCount: 120, ...more,
});
const calendar = (entries: readonly unknown[]): unknown => CalendarResponseSchema.parse({
  venueId: VENUE, range: { from: at("00:00"), to: at("00:00", "2026-10-04") },
  rooms: ROOMS.map(([id, name, slug], sortOrder) => ({ id, name, slug, sortOrder })), entries,
  conflicts: { conflicts: [], checks: { inkDoubleBook: { status: "checked" }, holdOverlap: { status: "checked" }, turnaround: { status: "checked", uncoveredPairCount: 0, detail: "All gaps covered." } } },
});
const TODAY = [booking(1, 0, "Hammermen dinner", "12:00", "23:00", DINNER), booking(2, 1, "Chamber lunch", "12:30", "15:00", LUNCH), booking(3, 2, "Choir rehearsal", "17:00", "19:00", null)];
const TOMORROW = [booking(4, 1, "Autumn conference", "08:00", "17:00", uuid(5), "2026-10-04"), booking(5, 0, "Anniversary dinner", "18:00", "23:00", uuid(6), "2026-10-04")];
const urgent = (n: number, eventId: string, words: string, loggedAt: string): unknown => OpenUrgentIssueSchema.parse({ id: uuid(700 + n), eventId, words, loggedAt, spaceId: null });
const LIFT = urgent(1, DINNER, "Lift is stuck: Nobody inside. Engineer called.", at("12:40"));
const LONG = urgent(2, LUNCH, "Water through the ceiling of the back corridor beside the servery: it began a quarter of an hour ago and is coming faster now. Two buckets are under it, the floor is wet as far as the cloakroom door, and the lights on that side are off at the board until somebody has looked at them. Nobody is to use the corridor; guests are being taken round by the main stair.", at("12:52"));

async function signedIn(page: Page, role: "manager" | "hallkeeper", now: Date): Promise<void> {
  await page.clock.setFixedTime(now);
  await page.addInitScript(({ venueId, as }) => {
    Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
    Object.defineProperty(window, "__OMNITWIN_SEED_USER__", { value: { id: "e2e-user", email: `${as}@e2e.test`, role: as, venueId, name: "Test Person" }, writable: false });
  }, { venueId: VENUE, as: role });
  await page.route(`${API}/**`, (route) => route.abort("connectionrefused"));
  await page.route(`${API}/notifications**`, (route) => json(route, new URL(route.request().url()).pathname.endsWith("unread-count") ? { unread: 0 } : []));
  await page.route(`${API}/venues/${VENUE}/requests?**`, (route) => json(route, []));
  await page.route(`${API}/venues/${VENUE}`, (route) => json(route, { id: VENUE, name: "Trades Hall Glasgow", slug: "trades-hall-glasgow", address: "85 Glassford Street", logoUrl: null, brandColour: null, timezone: "Europe/London", spaces: [] }));
}

async function look(page: Page, name: string, width: number, scope: string, close: string | null): Promise<void> {
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.screenshot({ path: `${OUT}/${name}-${String(width)}.png`, fullPage: true });
  if (close !== null) await page.locator(close).first().screenshot({ path: `${OUT}/${name}-close-${String(width)}.png` });
  expect.soft(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), `${name} at ${String(width)} is not wider than the screen`).toBeLessThanOrEqual(1);
  expect.soft(await unreadableText(page, scope, `${name} at ${String(width)}`)).toEqual([]);
}
/** What a finger presses is 44 px high. */
async function tall(page: Page, selector: string, name: string): Promise<void> {
  const heights = await page.locator(selector).evaluateAll((all) => all.map((one) => Math.round(one.getBoundingClientRect().height)));
  expect.soft(heights.length, `${name} is there`).toBeGreaterThan(0);
  expect.soft(heights.filter((high) => high < 44), name).toEqual([]);
}

interface Board { readonly now?: Date; readonly today?: readonly unknown[]; readonly tomorrow?: readonly unknown[] | null; readonly issues?: readonly unknown[] | null }
async function dayBoard(page: Page, { now = ONE, today = TODAY, tomorrow = TOMORROW, issues = [] }: Board, path = "/hallkeeper/today"): Promise<void> {
  await signedIn(page, "hallkeeper", now);
  await page.route(`${API}/calendar?**`, (route) => {
    const next = (new URL(route.request().url()).searchParams.get("from") ?? "") >= at("00:00", "2026-10-04");
    if (next && tomorrow === null) return route.abort("connectionreset");
    return json(route, calendar(next ? tomorrow ?? [] : today));
  });
  await page.route(`${API}/events/urgent-issues?**`, (route) => (issues === null ? route.abort("connectionreset") : json(route, issues)));
  await page.goto(path);
  await expect(page.locator(".dayboard-rooms, .dayboard-free").first()).toBeVisible({ timeout: 20_000 });
}

const issue = (n: number, title: string, detail: string, severity: "urgent" | "attention"): EventDayOpsBoard["issues"][number] => ({
  id: uuid(700 + n), eventId: DINNER, phaseId: null, opsTaskId: null, title, detail, status: "open", severity, source: "hallkeeper", reportedBy: null, assignedTo: null,
  escalationNote: null, createdAt: at("12:40"), updatedAt: at("12:40"), resolvedAt: null,
});
const pack = OpsHandoffPackBundleSchema.parse({
  pack: { id: PACK, eventId: DINNER, configId: uuid(20), snapshotId: uuid(21), snapshotHash: HASH, version: 4, status: "compiled", sourceLabel: "Approved configuration snapshot v4",
    summary: "Grand Hall handoff: 2 pick-list lines, 1 task, 1 supplier note.", createdBy: null, compiledAt: at("10:15"), updatedAt: at("10:15") },
  taskGroups: [{ id: uuid(22), handoffPackId: PACK, title: "Setup tasks", kind: "setup", sortOrder: 0, createdAt: at("10:15") }],
  opsTasks: [{ id: uuid(23), handoffPackId: PACK, taskGroupId: uuid(22), phaseId: null, kind: "setup", title: "Set 14 round tables", detail: "Place tables as the layout has them.", status: "todo", sortOrder: 0,
    dueLabel: "Before guests arrive", sourceRef: "handoff-pack-v4", createdAt: at("10:15"), updatedAt: at("10:15") }],
  furniturePickList: { id: uuid(24), handoffPackId: PACK, title: "Grand Hall furniture pick list", totalItems: 134, createdAt: at("10:15") },
  pickListItems: [["Round Table", "table", 14], ["Gold Chiavari Chair", "chair", 120]].map(([name, category, quantity], sortOrder) => ({ id: uuid(25 + sortOrder), pickListId: uuid(24), name, category, quantity, sourcePhase: null,
    sourceZone: "Grand Hall", notes: null, sortOrder, createdAt: at("10:15") })),
  supplierInstructions: [{ id: uuid(28), handoffPackId: PACK, supplierId: null, category: "floral", title: "Florist load-in", detail: "Wait until the linen has been looked over.", arrivalWindow: "15:30-16:00", sourceRef: "supplier notes", sortOrder: 0, createdAt: at("10:15") }],
  loadInSequence: [], breakdownSequence: [], roomFlipPlans: [],
  beoDocument: { id: uuid(29), handoffPackId: PACK, title: "Grand Hall handoff", body: "Tables, chairs and the florist, as the layout has them.", sourceSnapshotHash: HASH, safeStatus: "internal_operations_handoff", createdAt: at("10:15") },
  snapshotDiff: { id: uuid(30), handoffPackId: PACK, previousSnapshotHash: null, currentSnapshotHash: HASH, addedCount: 0, removedCount: 0, changedCount: 0, summary: "The first handoff for this layout.", payload: { added: [], removed: [], changed: [] }, createdAt: at("10:15") },
});
const eventBoard = (more: Partial<EventDayOpsBoard>): EventDayOpsBoard => EventDayOpsBoardSchema.parse({
  event: { id: DINNER, venueId: VENUE, createdBy: null, name: "Hammermen dinner", eventType: "dinner", status: "ready_for_ops", startsAt: at("18:00"), endsAt: at("23:00"), guestCount: 120, clientName: "Hammermen", notes: null, createdAt: at("09:00"), updatedAt: at("09:00") },
  phases: [], handoffPack: null, assignments: [], issues: [], statusUpdates: [], setupProgress: { totalTasks: 0, doneTasks: 0, blockedTasks: 0, activeTasks: 0, percent: 0 }, supplierArrivals: [], escalationNotes: [],
  changesSinceLastHandoff: { handoffPackId: null, summary: "No handoff is linked to this event yet.", added: [], removed: [], changed: [], currentSnapshotHash: null, previousSnapshotHash: null }, sourceStatus: "missing_handoff", ...more,
});
const WITH_PACK: Partial<EventDayOpsBoard> = {
  handoffPack: pack, sourceStatus: "ready", setupProgress: { totalTasks: 1, doneTasks: 0, blockedTasks: 0, activeTasks: 0, percent: 0 },
  changesSinceLastHandoff: { handoffPackId: PACK, summary: "The first handoff for this layout.", added: [], removed: [], changed: [], currentSnapshotHash: HASH, previousSnapshotHash: null },
};
const running = (status: "live" | "completed"): unknown => EventMissionBoardSchema.parse({
  mission: { id: MISSION, eventId: DINNER, venueId: VENUE, handoffPackId: PACK, sourceSnapshotHash: HASH, status, baselineHash: "b".repeat(64), lastSequence: 0, createdBy: uuid(90), startedAt: at("12:00"),
    completedAt: status === "completed" ? at("12:55") : null, cancelledAt: null, createdAt: at("12:00"), updatedAt: at("12:00") },
  phases: ["Arrival", "Dinner", "Speeches", "Breakdown"].map((name, sortOrder) => ({ id: uuid(300 + sortOrder), missionId: MISSION, eventId: DINNER, phaseId: uuid(400 + sortOrder), name, sortOrder,
    status: status === "completed" ? "completed" : "pending", revision: 1, actualStartedAt: status === "completed" ? at("12:05") : null, actualEndedAt: status === "completed" ? at("12:50") : null, updatedBy: null, createdAt: at("12:00"), updatedAt: at("12:00") })),
  tasks: [], incidents: [], acknowledgements: [], presence: [], latestSequence: 0,
});
async function eventPage(page: Page, board: EventDayOpsBoard, mission: unknown, role: "manager" | "hallkeeper" = "manager", hash = ""): Promise<void> {
  await signedIn(page, role, ONE);
  await serveEvent(page, board, mission);
  await page.goto(`/ops/events/${DINNER}${hash}`);
  await expect(page.getByRole("heading", { level: 1, name: "Hammermen dinner" })).toBeVisible({ timeout: 20_000 });
}
async function serveEvent(page: Page, board: EventDayOpsBoard, mission: unknown): Promise<void> {
  await page.route(`${API}/events/${DINNER}/ops-board`, (route) => json(route, board));
  for (const list of ["change-feed**", "changes-awaiting-acknowledgement", "change-acknowledgements**"]) await page.route(`${API}/events/${DINNER}/${list}`, (route) => json(route, []));
  await page.route(`${API}/events/${DINNER}/mission`, (route) => json(route, mission));
  await page.route(`${API}/event-missions/${MISSION}/timeline**`, (route) => json(route, { missionId: MISSION, events: [], latestSequence: 0, hasMore: false }));
  await page.route(`${API}/event-missions/${MISSION}/presence**`, (route) => (route.request().method() === "DELETE" ? route.fulfill({ status: 204 })
    : json(route, { missionId: MISSION, sessionId: uuid(600), userId: uuid(90), displayName: "Test Person", role: "manager", activePhaseId: null, activeTaskId: null, view: "board", lastSeenAt: at("13:00") })));
}

for (const width of WIDTHS) {
  test.describe(`at ${String(width)}`, () => {
    test.use({ viewport: { width, height: width === 390 ? 844 : 900 } });

    test("the eve: tomorrow in one line", async ({ page }) => {
      await dayBoard(page, {});
      const line = page.getByRole("button", { name: "Tomorrow: 2 events, the first at 08:00." });
      await expect(line).toBeVisible();
      await tall(page, ".dayboard-tomorrow", "tomorrow's line");
      await look(page, "eve", width, ".dayboard", ".dayboard-tomorrow");
      await line.focus();
      await look(page, "eve-focus", width, ".dayboard", ".dayboard-tomorrow");
      await page.keyboard.press("Enter");
      await expect(page.getByText("Autumn conference")).toBeVisible();
      await expect(page.locator(".dayboard-tomorrow")).toHaveCount(0);
      await look(page, "eve-opened", width, ".dayboard", null);
    });

    test("the eve: nothing tomorrow, a day with nothing on, and tomorrow not read", async ({ page }) => {
      await dayBoard(page, { tomorrow: [] });
      await expect(page.getByRole("button", { name: "Tomorrow: nothing in the Diary." })).toBeVisible();
      await look(page, "eve-nothing", width, ".dayboard", ".dayboard-tomorrow");
      await page.unrouteAll({ behavior: "ignoreErrors" });
      await dayBoard(page, { now: MORNING, today: [] });
      await expect(page.getByRole("button", { name: "Tomorrow: 2 events, the first at 08:00." })).toBeVisible();
      await look(page, "eve-empty-morning", width, ".dayboard", ".dayboard-tomorrow");
      await page.unrouteAll({ behavior: "ignoreErrors" });
      await dayBoard(page, { tomorrow: null });
      await expect(page.getByText("Hammermen dinner").first()).toBeVisible();
      await expect(page.locator(".dayboard-tomorrow")).toHaveCount(0);
      await look(page, "eve-not-read", width, ".dayboard", null);
    });

    test("urgent issues on their rooms' cards, and the one that is opened", async ({ page }) => {
      await dayBoard(page, { issues: [LONG, LIFT, urgent(3, DINNER, "Fire door blocked: By the crates.", at("12:10")), urgent(4, DINNER, "No power at the bar: The fuse has gone twice.", at("21:05", "2026-10-02"))] });
      const hall = page.getByRole("region", { name: "Grand Hall" }).getByRole("link", { name: /^Urgent/u });
      await expect(hall).toHaveText("Urgent: Lift is stuck: Nobody inside. Engineer called, 12:40 and 2 more");
      await tall(page, ".dayboard-urgent", "the urgent line");
      await look(page, "urgent", width, ".dayboard", '[aria-label="Grand Hall"]');
      await page.getByRole("region", { name: "Saloon" }).screenshot({ path: `${OUT}/urgent-long-close-${String(width)}.png` });
      await page.emulateMedia({ media: "print" });
      await page.screenshot({ path: `${OUT}/urgent-paper-${String(width)}.png`, fullPage: true });
      await page.emulateMedia({ media: "screen" });

      const issues = [issue(9, "Two chairs short", "Table nine.", "attention"), issue(8, "Coats on the stair", "Moved to the cloakroom.", "attention"), issue(1, "Lift is stuck", "Nobody inside. Engineer called.", "urgent")];
      await serveEvent(page, eventBoard({ ...WITH_PACK, issues }), null);
      await hall.focus();
      await page.keyboard.press("Enter");
      const row = page.getByRole("listitem").filter({ hasText: "Lift is stuck" }).first();
      await expect(row).toBeFocused({ timeout: 20_000 });
      await expect(row).toBeInViewport({ ratio: 1 });
      // Clear of the bar at the top: what is drawn at the row's own middle is the row.
      await expect.poll(() => row.evaluate((one) => { const box = one.getBoundingClientRect(); return one.contains(document.elementFromPoint(box.left + box.width / 2, box.top + 6)); })).toBe(true);
      await page.screenshot({ path: `${OUT}/urgent-opened-${String(width)}.png` });
    });

    test("urgent issues that were never read: the board says nothing of them", async ({ page }) => {
      await dayBoard(page, { issues: null });
      await expect(page.getByText("Hammermen dinner").first()).toBeVisible();
      await expect(page.locator(".dayboard-urgent")).toHaveCount(0);
      await look(page, "urgent-not-read", width, ".dayboard", null);
    });

    test("an event with nothing handed over", async ({ page }) => {
      await eventPage(page, eventBoard({}), null);
      await expect(page.getByRole("heading", { name: "Start the day" })).toBeVisible();
      await expect(page.getByRole("button", { name: "Needs the handoff first" })).toBeDisabled();
      await look(page, "no-handoff", width, ".event-day-page", ".mission-launch");
      await page.unrouteAll({ behavior: "ignoreErrors" });
      await eventPage(page, eventBoard({}), null, "hallkeeper");
      await look(page, "no-handoff-hallkeeper", width, ".event-day-page", null);
    });

    test("the day before it is started, running, and finished", async ({ page }) => {
      await eventPage(page, eventBoard(WITH_PACK), null);
      await expect(page.getByRole("button", { name: "Start the running order" })).toBeEnabled();
      await look(page, "start-the-day", width, ".event-day-page", ".mission-launch");
      for (const [status, name] of [["live", "running"], ["completed", "finished"]] as const) {
        await page.unrouteAll({ behavior: "ignoreErrors" });
        await eventPage(page, eventBoard(WITH_PACK), running(status));
        await expect(page.getByRole("region", { name: "Live running order" })).toBeVisible();
        await look(page, name, width, ".event-day-page", ".mission-shell");
      }
    });

    test("the handoff's page, and one that is not there", async ({ page }) => {
      await signedIn(page, "manager", ONE);
      await page.route(`${API}/ops/handoff-packs/${PACK}`, (route) => json(route, pack));
      await page.goto(`/ops/handoff/${PACK}`);
      await expect(page.getByText("Made", { exact: true }).first()).toBeVisible({ timeout: 20_000 });
      await look(page, "handoff", width, "main", null);
      await page.route(`${API}/ops/handoff-packs/${PACK}`, (route) => route.fulfill({ status: 404, json: { error: "Handoff pack not found", code: "NOT_FOUND" } }));
      await page.reload();
      await expect(page.getByText("make it again in the planner from the approved layout")).toBeVisible({ timeout: 20_000 });
      await look(page, "handoff-not-there", width, "main", null);
    });
  });
}
