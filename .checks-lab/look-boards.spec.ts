import { expect, test, type Page, type Route } from "@playwright/test";
import { CalendarResponseSchema, EventAwaitingAcknowledgementSchema, EventDayIssueSchema, EventDayOpsBoardSchema, OpsTaskSchema, type EventDayIssue, type EventDayOpsBoard, type OpsTask } from "@omnitwin/types";
import { unreadableText } from "./support/readability.js";

// The Day Board and the event-day board used with real clicks, at phone and desktop size, route-mocked.
// LOOK names the pictures ("before" on the code before the change). Every name, time and number is made up.
const API = "http://localhost:3001";
const OUT = process.env["LAB_OUT"] ?? "test-results";
const LOOK = process.env["LOOK"] ?? "after";
const VENUE = "20000000-0000-4000-8000-000000000002";
const uuid = (n: number): string => `20000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const HASH = "d".repeat(64);
const HALL = "30000000-0000-4000-8000-000000000001", SALOON = "30000000-0000-4000-8000-000000000002", GALLERY = "30000000-0000-4000-8000-000000000003";
const TWICE = uuid(301), WEDDING = uuid(302);
const at = (hhmm: string): string => new Date(`2026-10-03T${hhmm}:00.000+01:00`).toISOString();
const json = (route: Route, data: unknown, status = 200): void => { void route.fulfill({ status, json: { data } }); };

async function begin(page: Page): Promise<void> {
  await page.addInitScript((venueId) => {
    Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
    Object.defineProperty(window, "__OMNITWIN_SEED_USER__", { value: { id: "e2e-user-hallkeeper", email: "hallkeeper@e2e.test", role: "hallkeeper", venueId, name: "E2E Hallkeeper" }, writable: false });
  }, VENUE);
  await page.route(`${API}/**`, (route) => { void route.fulfill({ status: 404, json: { error: "Not in this fixture", code: "NOT_FOUND" } }); });
  await page.route(`${API}/notifications**`, (route) => { json(route, new URL(route.request().url()).pathname.endsWith("unread-count") ? { unread: 0 } : []); });
  await page.route(`${API}/venues/${VENUE}`, (route) => {
    json(route, { id: VENUE, name: "Trades Hall Glasgow", slug: "trades-hall-glasgow", address: "85 Glassford Street", logoUrl: null, brandColour: null, timezone: "Europe/London", spaces: [] });
  });
  await page.route(`${API}/venues/${VENUE}/requests?**`, (route) => { json(route, []); });
}
async function picture(page: Page, name: string, w: string): Promise<void> {
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.screenshot({ path: `${OUT}/${LOOK}-${name}-${w}.png`, fullPage: true });
  expect.soft(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), `${name} at ${w}: nothing runs off the side`).toBeLessThanOrEqual(1);
}

const booking = (id: number, spaceId: string, title: string, eventType: string, from: string, to: string, eventId: string | null, guestCount: number): unknown => ({
  entryType: "booking", id: `50000000-0000-4000-8000-00000000000${String(id)}`, spaceId, kind: "ink", status: "active", state: "ink", title, eventType,
  startsAt: at(from), endsAt: at(to), rank: null, jointFlag: false, decisionAt: null, ownerUserId: null, nextAction: null, nextActionDueAt: null, eventId, seriesId: null, guestCount,
});
const phase = (id: number, spaceId: string, eventId: string, eventName: string, name: string, from: string, to: string): unknown => ({
  entryType: "phase", id: `51000000-0000-4000-8000-00000000000${String(id)}`, spaceId, eventId, eventName, name, startsAt: at(from), endsAt: at(to), sortOrder: id,
});
const DAY = CalendarResponseSchema.parse({
  venueId: VENUE, range: { from: at("00:00"), to: new Date("2026-10-04T00:00:00.000+01:00").toISOString() },
  rooms: [{ id: HALL, name: "Grand Hall", slug: "grand-hall", sortOrder: 0 }, { id: SALOON, name: "Saloon", slug: "saloon", sortOrder: 1 }, { id: GALLERY, name: "North Gallery", slug: "north-gallery", sortOrder: 2 }],
  entries: [
    booking(1, HALL, "Hammermen breakfast", "conference", "08:00", "10:00", TWICE, 60), booking(2, HALL, "Hammermen dinner", "dinner", "18:00", "23:00", TWICE, 180),
    phase(1, HALL, TWICE, "Hammermen day", "Breakfast set-up", "07:00", "08:00"), phase(2, HALL, TWICE, "Hammermen day", "Breakfast served", "08:15", "09:00"),
    phase(3, HALL, TWICE, "Hammermen day", "Dinner set-up", "15:00", "18:00"), phase(4, HALL, TWICE, "Hammermen day", "Speeches", "21:00", "21:30"),
    booking(3, SALOON, "Morning lecture", "conference", "09:00", "14:00", null, 70), booking(4, SALOON, "Anderson wedding", "wedding", "16:30", "23:00", WEDDING, 90),
    booking(5, GALLERY, "Weavers lunch", "dinner", "11:30", "14:00", null, 40), { ...(booking(6, GALLERY, "Show-round for the Baxters", "dinner", "15:00", "15:30", null, 2) as object), kind: "viewing", state: "viewing", eventType: null, guestCount: null },
  ],
  conflicts: { conflicts: [], checks: { inkDoubleBook: { status: "checked" }, holdOverlap: { status: "checked" }, turnaround: { status: "checked", uncoveredPairCount: 0, detail: "All gaps covered." } } },
  turnaroundRules: [
    { spaceId: null, eventType: "conference", name: "After a meeting", minutes: 30, isActive: true },
    { spaceId: null, eventType: "dinner", name: "Dinner", minutes: 120, isActive: true },
    { spaceId: null, eventType: "wedding", name: "Wedding", minutes: 240, isActive: true },
  ],
});

function opsBoard(eventId: string, name: string, startsAt: string | null, task: OpsTask, issues: readonly EventDayIssue[] = []): EventDayOpsBoard {
  const pack = task.handoffPackId, now = at("13:00"), done = task.status === "done";
  return EventDayOpsBoardSchema.parse({
    event: { id: eventId, venueId: VENUE, createdBy: null, name, eventType: "dinner", status: "ready_for_ops", startsAt, endsAt: null, guestCount: 180, clientName: null, notes: null, createdAt: now, updatedAt: now },
    phases: [],
    handoffPack: {
      pack: { id: pack, eventId, configId: uuid(304), snapshotId: uuid(305), snapshotHash: HASH, version: 2, status: "compiled", sourceLabel: "Approved configuration snapshot v2", summary: "Grand Hall dinner handoff.", createdBy: null, compiledAt: now, updatedAt: now },
      taskGroups: [], opsTasks: [task], furniturePickList: { id: uuid(306), handoffPackId: pack, title: "Pick list", totalItems: 18, createdAt: now }, pickListItems: [], supplierInstructions: [], loadInSequence: [], breakdownSequence: [], roomFlipPlans: [],
      beoDocument: { id: uuid(307), handoffPackId: pack, title: "BEO", body: "Internal operations handoff.", sourceSnapshotHash: HASH, safeStatus: "internal_operations_handoff", createdAt: now },
      snapshotDiff: { id: uuid(308), handoffPackId: pack, previousSnapshotHash: null, currentSnapshotHash: HASH, addedCount: 0, removedCount: 0, changedCount: 0, summary: "No changes.", payload: { added: [], removed: [], changed: [] }, createdAt: now },
    },
    assignments: [], issues, statusUpdates: [], supplierArrivals: [], escalationNotes: [], sourceStatus: "ready",
    setupProgress: { totalTasks: 1, doneTasks: done ? 1 : 0, blockedTasks: 0, activeTasks: done ? 0 : 1, percent: done ? 100 : 0 },
    changesSinceLastHandoff: { handoffPackId: pack, summary: "No changes.", added: [], removed: [], changed: [], currentSnapshotHash: HASH, previousSnapshotHash: null },
  });
}

interface Press { readonly status: OpsTask["status"]; readonly expectedStatus?: string; readonly earlierPressKeys?: readonly string[]; readonly idempotencyKey: string }
/** The server's own rule: a press goes in when the task still holds what it was made against, or was last written by one of the device's own earlier presses. */
class Server {
  task = OpsTaskSchema.parse({ id: uuid(303), handoffPackId: uuid(320), taskGroupId: null, phaseId: null, kind: "setup", title: "Set 18 round tables", detail: "From the approved Grand Hall dinner layout.", status: "todo", sortOrder: 0, dueLabel: "Before doors", sourceRef: "handoff-pack-v2", createdAt: at("09:00"), updatedAt: at("09:00") });
  private wroteLast = "";
  private ticks = 0;
  readonly holding: { readonly press: Press; readonly answer: () => void }[] = [];
  hold = false;
  /** The event's date on record, and its issues. */
  startsAt: string | null = at("17:00");
  issues: EventDayIssue[] = [];
  /** A colleague changes the task just before each of the next presses arrives. */
  colleague: OpsTask["status"][] = [];
  write(status: OpsTask["status"], key: string): void {
    this.ticks += 1; this.wroteLast = key;
    this.task = { ...this.task, status, updatedAt: new Date(Date.parse(at("12:59")) + this.ticks * 1000).toISOString() };
  }
  take(route: Route): void {
    const press = route.request().postDataJSON() as Press;
    const decide = (): void => {
      const theirs = this.colleague.shift();
      if (theirs !== undefined) this.write(theirs, "a colleague's");
      const follows = press.expectedStatus === undefined || press.expectedStatus === this.task.status || (press.earlierPressKeys ?? []).includes(this.wroteLast);
      if (!follows) { void route.fulfill({ status: 409, json: { error: "This task moved on before this status arrived.", code: "TASK_STATUS_CONFLICT", details: { task: this.task } } }); return; }
      if (press.status !== this.task.status) this.write(press.status, press.idempotencyKey);
      json(route, this.task);
    };
    if (this.hold) this.holding.push({ press, answer: decide }); else decide();
  }
  /** Lets the held press of this status reach the server and be answered. */
  async let(page: Page, status: string): Promise<void> {
    await expect.poll(() => this.holding.some((held) => held.press.status === status), { message: `a press "${status}" is on its way` }).toBe(true);
    const index = this.holding.findIndex((held) => held.press.status === status);
    this.holding.splice(index, 1)[0]?.answer();
    await page.waitForTimeout(300);
  }
}
async function openOps(page: Page, server: Server): Promise<{ holdReadings: boolean; readonly late: (() => void)[] }> {
  const readings: { holdReadings: boolean; readonly late: (() => void)[] } = { holdReadings: false, late: [] };
  await begin(page);
  for (const path of ["change-feed**", "changes-awaiting-acknowledgement", "change-acknowledgements**"]) await page.route(`${API}/events/*/${path}`, (route) => { json(route, []); });
  await page.route(`${API}/calendar?**`, (route) => { json(route, DAY); });
  await page.route(`${API}/events/${TWICE}/ops-board`, (route) => {
    const board = opsBoard(TWICE, "Hammermen dinner", server.startsAt, server.task, server.issues);
    if (readings.holdReadings) readings.late.push(() => { json(route, board); }); else json(route, board);
  });
  await page.route(`${API}/events/${WEDDING}/ops-board`, (route) => { json(route, opsBoard(WEDDING, "Burns supper, date to be agreed", null, server.task)); });
  await page.route(`${API}/events/${TWICE}/issues`, (route) => {
    const body = route.request().postDataJSON() as { readonly id?: string; readonly title: string; readonly detail: string; readonly severity: string };
    const now = new Date().toISOString();
    const issue = EventDayIssueSchema.parse({ id: body.id ?? uuid(330), eventId: TWICE, phaseId: null, opsTaskId: null, title: body.title, detail: body.detail, status: "open", severity: body.severity, source: "hallkeeper", reportedBy: null, assignedTo: null, escalationNote: null, createdAt: now, updatedAt: now, resolvedAt: null });
    server.issues = [issue, ...server.issues];
    json(route, issue, 201);
  });
  await page.route(`${API}/events/${TWICE}/issues/*`, (route) => {
    const change = route.request().postDataJSON() as { readonly status?: EventDayIssue["status"] };
    const id = new URL(route.request().url()).pathname.split("/").pop();
    const now = new Date().toISOString();
    server.issues = server.issues.map((one) => (one.id === id ? { ...one, status: change.status ?? one.status, updatedAt: now, resolvedAt: change.status === undefined ? null : now } : one));
    json(route, server.issues.find((one) => one.id === id));
  });
  await page.route(`${API}/ops-tasks/${uuid(303)}/status`, (route) => { server.take(route); });
  await page.goto(`/ops/events/${TWICE}`);
  await expect(page.getByRole("heading", { name: "Hammermen dinner" })).toBeVisible({ timeout: 50_000 });
  return readings;
}
const shown = (page: Page) => page.locator(".event-day-task > div > span").first();
const press = async (page: Page, name: string): Promise<void> => { await page.getByLabel("Set 18 round tables status actions").getByRole("button", { name }).click(); };

for (const size of [{ width: 390, height: 844 }, { width: 1440, height: 900 }]) {
  const w = String(size.width);
  test.describe(w, () => {
    test.use({ viewport: size });
    test.setTimeout(120_000);

    test("day-board", async ({ page }) => {
      await page.clock.setFixedTime(new Date(at("13:00")));
      await begin(page);
      await page.route(`${API}/calendar?**`, (route) => { json(route, DAY); });
      await page.route(`${API}/events/awaiting-acknowledgement?**`, (route) => {
        json(route, [EventAwaitingAcknowledgementSchema.parse({ eventId: WEDDING, truncated: false, lastAcknowledgement: null, changes: [{
          id: uuid(401), eventId: WEDDING, venueId: VENUE, configurationId: null, proposalId: null, handoffPackId: null, actorUserId: null, actorRole: "staff", actorLabel: "Events desk", sourceKind: "event", sourceId: WEDDING,
          title: "Event plan updated", summary: "Anderson wedding: guests now 90.", beforeSummary: "no guest count set", afterSummary: "90 guests", affectedSurfaces: ["guest_flow"], audienceRoles: ["staff", "hallkeeper"], riskLevel: "attention",
          requiresHallkeeperAcknowledgement: true, createdAt: at("10:00"), movedTo: null, eventWide: true }] })]);
      });
      await page.goto("/hallkeeper/today");
      await expect(page.locator(".dayboard-slab").first()).toBeVisible({ timeout: 50_000 });
      await picture(page, "day-board", w);
      const names = await page.locator("[aria-label*='Hammermen dinner'], [aria-label*='Anderson wedding']").evaluateAll((all) => all.map((one) => one.getAttribute("aria-label")));
      console.log(`SAID ${LOOK} ${w} ${JSON.stringify(names)}`);
      await page.getByRole("button", { name: /^Hammermen dinner,/u }).first().click();
      const phases = page.getByRole("list", { name: "Planned event phases" });
      await expect(phases).toBeVisible();
      await picture(page, "day-board-dinner-open", w);
      console.log(`PHASES ${LOOK} ${w} ${JSON.stringify(await phases.innerText())}`);
      console.log(`FAINT ${LOOK} ${w} ${JSON.stringify(await unreadableText(page, ".dayboard", "the Day Board"))}`);
      await expect.soft(phases).toContainText("Dinner set-up");
      await expect.soft(phases, "the dinner lists its own running order").not.toContainText("Breakfast");
      const viewing = (await page.locator("[aria-label*='Show-round for the Baxters']").first().getAttribute("aria-label") ?? "").replaceAll("\u00a0", " ");
      console.log(`VIEWING ${LOOK} ${w} ${JSON.stringify(viewing)}`);
      expect.soft(viewing, "a viewing after a lunch: what that lunch needs").toContain("needs 2 h");
      expect.soft(names.join(" | ").replaceAll("\u00a0", " "), "the wedding's own turn-round").toContain("needs 4 h");
      // The room's second function is in its list for the day, which starts folded.
      await page.getByRole("region", { name: "Saloon" }).getByRole("button", { name: /All of today/u }).click();
      await page.getByRole("button", { name: /^Anderson wedding,/u }).first().click();
      await expect(page.getByText("Event plan updated")).toBeVisible();
      await picture(page, "day-board-wedding-open", w);
    });

    test("late-reading", async ({ page }) => {
      const server = new Server();
      const readings = await openOps(page, server);
      await picture(page, "event-day", w);
      readings.holdReadings = true;
      await expect.poll(() => readings.late.length, { message: "the ten-second reading has set out", timeout: 20_000 }).toBeGreaterThan(0);
      await press(page, "Done");
      await expect(shown(page)).toHaveText("Done");
      for (const land of readings.late.splice(0)) land();
      await page.waitForTimeout(700);
      await picture(page, "event-day-after-a-late-reading", w);
      await expect(shown(page), "done stays done").toHaveText("Done");
    });

    test("two-quick-presses", async ({ page }) => {
      const server = new Server(); server.hold = true;
      await openOps(page, server);
      await press(page, "Start"); await press(page, "Done");
      await server.let(page, "done"); await server.let(page, "in_progress");
      server.hold = false; for (const held of server.holding.splice(0)) held.answer();
      await page.waitForTimeout(700);
      await picture(page, "event-day-two-quick-presses", w);
      expect.soft(server.task.status, "the server ends on the last press").toBe("done");
      await expect(shown(page)).toHaveText("Done");
    });

    test("a-take-back-puts-back-what-a-slow-press-was-made-on", async ({ page }) => {
      const server = new Server();
      await openOps(page, server);
      await press(page, "Start"); await expect(shown(page)).toHaveText("In progress");
      server.hold = true;
      await press(page, "Done"); await press(page, "Block"); await server.let(page, "blocked");
      await press(page, "Start"); await page.waitForTimeout(300);
      server.hold = false; for (const held of server.holding.splice(0).reverse()) { held.answer(); await page.waitForTimeout(300); }
      await expect(page.getByText("Synced", { exact: true })).toBeVisible();
      await page.waitForTimeout(700);
      await picture(page, "event-day-three-presses", w);
      expect.soft(server.task.status, "the server ends on the last press").toBe("in_progress");
      await expect(shown(page)).toHaveText("In progress");
    });

    test("refused-three-times", async ({ page }) => {
      const server = new Server();
      await openOps(page, server);
      server.colleague = ["blocked", "in_progress", "blocked"];
      await press(page, "Done");
      await expect(page.getByText("Task update was rejected by the server.")).toBeVisible();
      await page.waitForTimeout(500);
      await picture(page, "event-day-refused-three-times", w);
      expect.soft(server.task.status, "the colleague's last change stands").toBe("blocked");
      await expect(shown(page), "and is what the board shows").toHaveText("Blocked");
    });

    test("issue-kept", async ({ page }) => {
      const server = new Server();
      const readings = await openOps(page, server);
      const list = page.locator(".event-day-issue-list:not(.is-resolved) h3");
      readings.holdReadings = true;
      await expect.poll(() => readings.late.length, { message: "the ten-second reading has set out", timeout: 20_000 }).toBeGreaterThan(0);
      await page.getByLabel("Title").fill("Fire door propped open");
      await page.getByLabel("Detail").fill("North stair, beside the cloakroom.");
      await page.getByRole("button", { name: "Log issue" }).click();
      await expect(list).toHaveText(["Fire door propped open"]);
      for (const land of readings.late.splice(0)) land();
      await page.waitForTimeout(700);
      await picture(page, "event-day-issue-after-a-late-reading", w);
      await expect.soft(list, "the issue just logged stays").toHaveText(["Fire door propped open"]);
      // Then closed, while the next reading is out.
      await expect(list).toHaveText(["Fire door propped open"], { timeout: 25_000 });
      await expect.poll(() => readings.late.length, { message: "the next reading has set out", timeout: 20_000 }).toBeGreaterThan(0);
      await page.getByRole("button", { name: "Close", exact: true }).click();
      await expect(list).toHaveCount(0);
      for (const land of readings.late.splice(0)) land();
      await page.waitForTimeout(700);
      await expect(list, "the issue just closed stays off the list").toHaveCount(0);
    });

    test("date-taken-off", async ({ page }) => {
      const server = new Server();
      await openOps(page, server);
      const kicker = page.locator(".event-day-kicker");
      const when = page.locator(".event-day-hero h1 + p");
      await expect(when).toContainText("08:00");
      server.startsAt = null;
      await expect(kicker).toContainText("Date not set", { timeout: 20_000 });
      await picture(page, "event-day-date-taken-off", w);
      console.log(`TAKEN-OFF ${LOOK} ${w} ${JSON.stringify([await kicker.innerText(), await when.innerText()])}`);
      await expect(when, "no hour of a day it no longer has").not.toContainText(/\d{2}:\d{2}/u);
    });

    test("no-date", async ({ page }) => {
      await openOps(page, new Server());
      const kicker = page.locator(".event-day-kicker");
      const when = page.locator(".event-day-hero h1 + p");
      await expect(when, "the Diary's hour, not the planned one").toContainText("08:00");
      const before = await when.innerText();
      await page.evaluate((to) => { window.history.pushState(null, "", to); window.dispatchEvent(new PopStateEvent("popstate")); }, `/ops/events/${WEDDING}`);
      await expect(page.getByRole("heading", { name: "Burns supper, date to be agreed" })).toBeVisible();
      await picture(page, "event-day-no-date", w);
      console.log(`KICKER ${LOOK} ${w} ${JSON.stringify([before, await kicker.innerText(), await when.innerText()])}`);
      await expect(when, "an event without a date shows no hour of another").not.toContainText(/\d{2}:\d{2}/u);
    });
  });
}
