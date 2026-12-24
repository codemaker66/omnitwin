import { expect, test, type Page, type Route } from "@playwright/test";
import {
  CalendarResponseSchema, EventDayOpsBoardSchema, EventDayIssueSchema, EventMissionBoardSchema, EventMissionEventSchema, EventPhaseGraphSchema,
  HallkeeperSheetV2Schema, OpsHandoffPackBundleSchema, RotaShiftSchema, RotaWeekSchema, StaffRecordSchema, VenueTeamSchema, type RotaIssue,
} from "@omnitwin/types";
import { unreadableText } from "./support/readability.js";

// Pictures of what T-1038 changes, route-mocked, at phone and desktop size. Every name is made up.
const API = "http://localhost:3001", OUT = process.env.LAB_OUT ?? "test-results";
const id = (n: number): string => `40000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const VENUE = id(1), ROOM = id(2), EVENT = id(3), CONFIG = id(4), PACK = id(5), MISSION = id(6), ME = id(7), WEDDING = id(8);
/** 13:00 in Glasgow on Friday 2 October 2026. */
const NOW = new Date("2026-10-02T12:00:00.000Z"), STAMP = NOW.toISOString();
const json = (route: Route, data: unknown, status = 200): Promise<void> => route.fulfill({ status, json: { data } });
const down = (route: Route): Promise<void> => route.fulfill({ status: 503, json: { error: "Not answering", code: "UNAVAILABLE" } });
const HALL = {
  id: VENUE, name: "Trades Hall Glasgow", slug: "trades-hall-glasgow", address: "85 Glassford Street", logoUrl: null, brandColour: null, timezone: "Europe/London",
  spaces: [{ id: ROOM, venueId: VENUE, name: "Grand Hall", slug: "grand-hall", widthM: "21", lengthM: "10.5", heightM: "7", floorPlanOutline: [] }],
};

type Answers = Readonly<Record<string, (route: Route) => Promise<void>>>;

async function open(page: Page, role: "admin" | "manager" | "hallkeeper", width: number, path: string, answers: Answers): Promise<void> {
  await page.setViewportSize({ width, height: width < 500 ? 844 : 1000 });
  await page.clock.install({ time: NOW });
  await page.addInitScript(({ seededRole, venueId, userId }) => {
    Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
    Object.defineProperty(window, "__OMNITWIN_SEED_USER__", {
      value: { id: userId, email: "someone@e2e.test", role: seededRole, platformRole: "none", venueId, name: "Catherine Tait" }, writable: false,
    });
  }, { seededRole: role, venueId: VENUE, userId: ME });
  await page.route(`${API}/**`, (route) => {
    const where = new URL(route.request().url()).pathname;
    const answer = answers[where];
    if (answer !== undefined) return answer(route);
    if (where === `/venues/${VENUE}`) return json(route, HALL);
    if (where === "/venues") return json(route, [HALL]);
    if (where === "/notifications/unread-count") return json(route, { unread: 0 });
    if (where.startsWith("/notifications")) return json(route, []);
    return route.fulfill({ status: 404, json: { error: `Not in this fixture: ${where}`, code: "NOT_FOUND" } });
  });
  await page.goto(path);
}

/** Several desks lie on a sheet drawn as a ::before, which the reading of what is behind a text
 *  passes over: for as long as it reads, the element has its sheet's colour. */
async function sheets(page: Page, laid: boolean): Promise<void> {
  await page.evaluate((lay) => {
    for (const element of document.querySelectorAll<HTMLElement>("body *")) {
      if (!lay) { if (element.dataset["sheet"] !== undefined) { element.style.backgroundColor = ""; delete element.dataset["sheet"]; } continue; }
      if (element.style.backgroundColor !== "") continue;
      for (const part of ["::before", "::after"]) {
        const drawn = getComputedStyle(element, part), box = element.getBoundingClientRect();
        if (drawn.content === "none" || drawn.position !== "absolute" || /rgba\(0, 0, 0, 0\)|transparent/u.test(drawn.backgroundColor)) continue;
        if (Number.parseFloat(drawn.width) < box.width * 0.9 || Number.parseFloat(drawn.height) < box.height * 0.9 || box.width === 0) continue;
        element.style.backgroundColor = drawn.backgroundColor;
        element.dataset["sheet"] = "";
      }
    }
  }, laid);
}

async function look(page: Page, name: string, width: number, root: string): Promise<void> {
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), `${name} at ${String(width)} is not wider than the screen`).toBeLessThanOrEqual(1);
  // A day just picked fades to its new colours: read it when it has arrived.
  await page.evaluate(() => Promise.all(document.getAnimations()
    .filter((one) => one.effect?.getComputedTiming().endTime !== Infinity).map((one) => one.finished.catch(() => undefined))).then(() => undefined));
  await page.screenshot({ path: `${OUT}/${name}-${String(width)}.png` });
  await sheets(page, true);
  const unreadable = await unreadableText(page, root, `${name} at ${String(width)}`);
  await sheets(page, false);
  // A button that is switched off is drawn faint on purpose.
  const off = await page.locator('button[aria-disabled="true"], button:disabled').allInnerTexts();
  expect(unreadable.filter((line) => !off.some((words) => words.trim() !== "" && line.includes(`button`) && line.includes(`"${words.trim()}"`)))).toEqual([]);
}

// --- The rota -------------------------------------------------------------
const MORAG = id(21), CALLUM = id(22);
const staff = (one: string, displayName: string, rightToWorkCheckedOn: string): unknown => StaffRecordSchema.parse({
  id: one, displayName, venueId: VENUE, userId: null, account: null, email: null, phone: null, employmentType: "casual", skills: ["setup", "bar"],
  barTrainedOn: "2025-04-01", turns18On: null, rightToWorkCheckedOn, rightToWorkExpiresOn: null, workingTimeOptOut: false, isActive: true, revision: 1, updatedAt: STAMP,
});
const shift = (n: number, staffMemberId: string, startsAt: string, endsAt: string, issues: readonly RotaIssue[]): unknown => RotaShiftSchema.parse({
  id: id(n), venueId: VENUE, staffMemberId, role: "setup", startsAt, endsAt, breakMinutes: 20, eventId: null, eventName: null, spaceId: ROOM, spaceName: "Grand Hall",
  note: null, status: "draft", revision: 3, publishedAt: null, cancelledAt: null, cancellationNoticeHours: null, updatedAt: STAMP, updatedByName: null, issues,
});
const KEPT = { code: "short_rest" as const, reason: "Morag asked for both, and starts with the late set-up.", byUserId: ME, byName: "Catherine Tait", at: "2026-09-30T09:00:00.000Z", extent: [{ about: id(33), over: 120 }] };
const WEEK = RotaWeekSchema.parse({
  venueId: VENUE, timeZone: "Europe/London", weekStart: "2026-10-05", from: "2026-10-04T23:00:00.000Z", to: "2026-10-11T23:00:00.000Z", access: "manage",
  people: [{ id: MORAG, displayName: "Morag Sinclair" }, { id: CALLUM, displayName: "Callum Reid" }].map((one) => ({ ...one, employmentType: "casual", skills: ["setup", "bar"], isActive: true, hasAccount: false })),
  records: [staff(MORAG, "Morag Sinclair", "2025-03-01"), staff(CALLUM, "Callum Reid", "2026-10-12")],
  shifts: [
    shift(31, MORAG, "2026-10-10T07:30:00.000Z", "2026-10-10T15:00:00.000Z", [{
      code: "short_rest", severity: "warning", kept: null, keptBefore: KEPT, extent: [{ about: id(33), over: 240 }], short: "7 h rest before; 11 needed",
      message: "Morag Sinclair would have 7 hours between Friday's bar shift and Saturday's set-up; 11 are needed.",
    }]),
    shift(32, CALLUM, "2026-10-09T08:00:00.000Z", "2026-10-09T12:00:00.000Z", [{
      code: "right_to_work_missing", severity: "block", kept: null, extent: [{ about: "2026-10-12", over: 0 }], short: "Right-to-work check comes later",
      message: "Callum Reid's right-to-work check is dated 12 October, after this shift, so it cannot be published.",
    }]),
    shift(33, MORAG, "2026-10-09T16:00:00.000Z", "2026-10-10T00:30:00.000Z", [{
      code: "unavailable", severity: "warning", kept: null, short: "On leave",
      extent: [{ about: "unavailable 2026-10-09T14:00:00.000Z 2026-10-09T17:00:00.000Z", over: 0 }, { about: "leave 2026-10-09T21:00:00.000Z 2026-10-10T20:00:00.000Z", over: 0 }],
      message: "Morag Sinclair is marked unavailable on Friday 9 October, 15:00 to 18:00, and is on leave from Friday 9 October, 22:00 to Saturday 10 October, 21:00.",
    }]),
  ],
  unavailability: [], rooms: [{ id: ROOM, name: "Grand Hall" }], accounts: [],
});
const EMPTY_DIARY = CalendarResponseSchema.parse({
  venueId: VENUE, range: { from: "2026-10-04T23:00:00.000Z", to: "2026-10-11T23:00:00.000Z" }, rooms: [{ id: ROOM, name: "Grand Hall", slug: "grand-hall", sortOrder: 0 }], entries: [],
  conflicts: { conflicts: [], checks: { inkDoubleBook: { status: "checked" }, holdOverlap: { status: "checked" }, turnaround: { status: "checked", uncoveredPairCount: 0, detail: "" } } },
});
const ROTA: Answers = {
  [`/venues/${VENUE}/rota/week`]: (route) => json(route, WEEK), "/calendar": (route) => json(route, EMPTY_DIARY),
  // The warning has grown since the page read it: refused, and the week is read again.
  [`/venues/${VENUE}/rota/shifts/${id(31)}/keep`]: (route) => route.fulfill({ status: 409, json: {
    error: "This warning has changed since you read it, so it was not kept. Here is how it stands now.", code: "WARNING_CHANGED", details: WEEK.shifts[0] } }),
};

// --- The sheet and Mission Control ----------------------------------------
const GRAPH = EventPhaseGraphSchema.parse({
  event: { id: EVENT, venueId: VENUE, createdBy: null, name: "Incorporation dinner", eventType: "dinner", status: "in_planning", startsAt: "2026-10-02T17:00:00.000Z", endsAt: null, guestCount: 120,
    clientName: null, notes: null, createdAt: STAMP, updatedAt: STAMP },
  phases: [], scenarios: [], layoutVariants: [], configurationLinks: [], phaseLayoutSnapshots: [],
});
const BOARD = EventDayOpsBoardSchema.parse({
  event: GRAPH.event, phases: [], assignments: [], issues: [], statusUpdates: [], supplierArrivals: [], escalationNotes: [], sourceStatus: "ready",
  setupProgress: { totalTasks: 0, doneTasks: 0, blockedTasks: 0, activeTasks: 0, percent: 0 },
  changesSinceLastHandoff: { handoffPackId: null, summary: "No handoff", added: [], removed: [], changed: [], currentSnapshotHash: null, previousSnapshotHash: null },
  handoffPack: OpsHandoffPackBundleSchema.parse({
    pack: { id: PACK, eventId: EVENT, configId: CONFIG, snapshotId: id(41), snapshotHash: "a".repeat(64), version: 1, status: "compiled", sourceLabel: "Approved snapshot", summary: "Internal handoff.",
      createdBy: null, compiledAt: STAMP, updatedAt: STAMP },
    taskGroups: [], opsTasks: [], pickListItems: [], supplierInstructions: [], loadInSequence: [], breakdownSequence: [], roomFlipPlans: [],
    furniturePickList: { id: id(42), handoffPackId: PACK, title: "Pick list", totalItems: 0, createdAt: STAMP },
    beoDocument: { id: id(43), handoffPackId: PACK, title: "Internal BEO", body: "Internal handoff.", sourceSnapshotHash: "a".repeat(64), safeStatus: "internal_operations_handoff", createdAt: STAMP },
    snapshotDiff: { id: id(44), handoffPackId: PACK, previousSnapshotHash: null, currentSnapshotHash: "a".repeat(64), addedCount: 0, removedCount: 0, changedCount: 0, summary: "First snapshot.",
      payload: { added: [], removed: [], changed: [] }, createdAt: STAMP },
  }),
});
const SHEET = HallkeeperSheetV2Schema.parse({
  config: { id: CONFIG, name: "Incorporation dinner, rounds", guestCount: 120, layoutStyle: "dinner-rounds" },
  venue: { name: "Trades Hall Glasgow", address: "85 Glassford Street", timezone: "Europe/London" }, space: { name: "Grand Hall", widthM: 21, lengthM: 10.5, heightM: 7 },
  timing: null, instructions: null,
  phases: [{ phase: "furniture", zones: [{ zone: "Centre", rows: [
    { key: "furniture|Centre|Round table|0", name: "Round table", category: "table", qty: 12, afterDepth: 0, isAccessory: false, notes: "", positions: [] }] }] }],
  totals: { entries: [{ name: "Round table", category: "table", qty: 12 }], totalRows: 1, totalItems: 12 }, diagramUrl: null, floorPlan: null,
  webViewUrl: `http://localhost:5173/hallkeeper/${CONFIG}`, generatedAt: STAMP, approval: null,
});
function sheet(ops: (route: Route) => Promise<void>): Answers {
  return {
    [`/hallkeeper/${CONFIG}/v2`]: (route) => json(route, SHEET),
    [`/hallkeeper/${CONFIG}/progress`]: (route) => json(route, { configId: CONFIG, checked: {} }),
    [`/configurations/${CONFIG}`]: (route) => json(route, { id: CONFIG, venueId: VENUE, spaceId: ROOM, name: "Incorporation dinner, rounds", userId: null, isPublicPreview: false, revision: 1 }),
    [`/events/${EVENT}/phase-graph`]: (route) => json(route, GRAPH),
    [`/events/${EVENT}/ops-board`]: ops,
  };
}
const ISSUE = EventDayIssueSchema.parse({
  id: id(51), eventId: EVENT, phaseId: null, opsTaskId: null, title: "Lift out of service", detail: "Use the north stair for the tables.", severity: "urgent", status: "open",
  source: "staff", reportedBy: ME, assignedTo: null, escalationNote: null, resolvedAt: null, createdAt: STAMP, updatedAt: STAMP,
});
const STARTED = EventMissionEventSchema.parse({
  id: id(61), missionId: MISSION, eventId: EVENT, venueId: VENUE, sequence: 1, kind: "mission_started", entityType: "mission", entityId: null, entityRevision: null, actorUserId: ME, actorRole: "hallkeeper",
  actorLabel: "Duty manager", actorKey: `user:${ME}`, idempotencyKey: "picture-event:1", requiresAcknowledgement: false, payload: { kind: "mission_started", baselineHash: "b".repeat(64) }, occurredAt: STAMP, createdAt: STAMP,
});
const LIVE = EventMissionBoardSchema.parse({
  mission: { id: MISSION, eventId: EVENT, venueId: VENUE, handoffPackId: PACK, sourceSnapshotHash: "a".repeat(64), status: "live", baselineHash: "b".repeat(64), lastSequence: 1, createdBy: ME,
    startedAt: STAMP, completedAt: null, cancelledAt: null, createdAt: STAMP, updatedAt: STAMP },
  phases: ["Arrival", "Dinner"].map((name, sortOrder) => ({ id: id(70 + sortOrder), missionId: MISSION, eventId: EVENT, phaseId: id(80 + sortOrder), name, sortOrder, status: sortOrder === 0 ? "active" : "pending", revision: 1,
    actualStartedAt: sortOrder === 0 ? STAMP : null, actualEndedAt: null, updatedBy: null, createdAt: STAMP, updatedAt: STAMP })),
  tasks: [], incidents: [], acknowledgements: [], presence: [], latestSequence: 1,
});

const TEAM = VenueTeamSchema.parse({
  members: [{ id: ME, name: "Catherine Tait", email: "catherine@hall.test", role: "admin", joinedAt: "2025-03-03T12:00:00.000Z" },
    { id: id(91), name: "Rory Douglas", email: "rory@hall.test", role: "hallkeeper", joinedAt: "2025-06-10T12:00:00.000Z" }],
  invitations: [{ id: id(92), email: "anna@hall.test", role: "sales", invitedAt: "2026-09-20T12:00:00.000Z", expiresAt: "2026-10-20T12:00:00.000Z", invitedByName: "Catherine Tait" }],
});
const WAITING = { entries: [{ id: WEDDING, name: "Anderson wedding reception", venueId: VENUE, spaceId: ROOM, userId: id(93), reviewStatus: "submitted", submittedAt: "2026-10-01T15:00:00.000Z", updatedAt: "2026-10-01T15:00:00.000Z",
  guestCount: 160, spaceName: "Grand Hall", plannerName: "Fiona Grant", eventStartsAt: "2027-06-05T13:00:00.000Z", stageSince: "2026-10-01T15:00:00.000Z", stageByName: "Fiona Grant" }] };

for (const width of [390, 1440]) {
  test.describe(`at ${String(width)}`, () => {
    test("a: a kept warning that has grown is open again, with the reason it was kept for before", async ({ page }) => {
      await open(page, "admin", width, "/dashboard?view=rota&week=2026-10-05", ROTA);
      if (width < 760) await page.getByRole("tab", { name: /^Saturday 10 October/u }).click();
      await page.getByRole("button", { name: /^Morag Sinclair, Saturday 10 October/u }).click();
      const before = page.getByText(/It has changed since it was kept by Catherine Tait/u);
      await expect(before).toBeVisible();
      await before.scrollIntoViewIfNeeded();
      await look(page, "a-kept-before", width, ".rota");
      await page.getByRole("button", { name: "Keep as it is…" }).click();
      await page.getByRole("textbox", { name: /why|reason/iu }).last().fill("She would rather do both than lose the hours.");
      await page.getByRole("button", { name: /^Keep/u }).last().click();
      const refused = page.getByText(/This warning has changed since you read it/u).first();
      await expect(refused).toBeVisible();
      await refused.scrollIntoViewIfNeeded();
      await look(page, "a-not-kept", width, ".rota");
    });

    test("b: a shift from before the right-to-work check cannot be published", async ({ page }) => {
      await open(page, "admin", width, "/dashboard?view=rota&week=2026-10-05", ROTA);
      if (width < 760) await page.getByRole("tab", { name: /^Friday 9 October/u }).click();
      await expect(page.getByText("Right-to-work check comes later").first()).toBeVisible();
      await look(page, "b-week", width, ".rota");
      await page.getByRole("button", { name: /^Callum Reid, Friday 9 October/u }).click();
      const why = page.getByText(/dated 12 October, after this shift/u);
      await expect(why).toBeVisible();
      await why.scrollIntoViewIfNeeded();
      await look(page, "b-shift", width, ".rota");
    });

    test("c: a queue that was never read is not said to be done", async ({ page }) => {
      await open(page, "manager", width, "/dashboard?view=reviews", { "/configurations/reviews/pending": down });
      // The panel beside the queue is drawn on a desk only; the queue says it at every width.
      await expect(page.getByText(/^The queue could not be read/u).first()).toBeVisible();
      await expect(page.getByText(/all done|caught up|Nothing is waiting/iu)).toHaveCount(0);
      if (width >= 1024) await expect(page.getByText("The queue has not been read").first()).toBeVisible();
      await look(page, "c-never-read", width, ".enq-desk, .reviews");
    });

    test("d: a queue whose later read fails says from when it is", async ({ page }) => {
      let reads = 0;
      await open(page, "manager", width, "/dashboard?view=reviews", { "/configurations/reviews/pending": (route) => { reads += 1; return reads <= 2 ? json(route, WAITING) : down(route); } });
      await expect(page.getByText("Anderson wedding reception").first()).toBeVisible();
      for (let n = 0; n < 6 && await page.getByTestId("reviews-behind").count() === 0; n += 1) { await page.clock.runFor(60_000); await page.waitForTimeout(200); }
      await expect(page.getByTestId("reviews-behind")).toBeVisible();
      await look(page, "d-behind", width, ".enq-desk, .reviews");
    });

    test("i: a decision that no answer came to is read again, never called unmade", async ({ page }) => {
      const steps = (currentStatus: string, availableTransitions: readonly string[]) => ({ configurationId: WEDDING, currentStatus, availableTransitions, internalDemoReviewEligible: false });
      await open(page, "manager", width, "/dashboard?view=reviews", {
        "/configurations/reviews/pending": (route) => json(route, WAITING),
        [`/configurations/${WEDDING}/review/available-transitions`]: (route) => json(route, steps("submitted", ["under_review"])),
        [`/configurations/${WEDDING}/review/history`]: (route) => json(route, { configurationId: WEDDING, entries: [] }),
        [`/configurations/${WEDDING}/review/start-review`]: (route) => route.abort(),
      });
      await page.locator("button[data-review-id]").first().click();
      await page.getByRole("button", { name: "Start review" }).click();
      const said = page.getByTestId("review-action-error");
      await expect(said).toHaveText("No answer came. The review was read again and has not moved, so you can make the same choice again.");
      await said.scrollIntoViewIfNeeded();
      await look(page, "i-no-answer", width, ".enq-desk, .reviews");
    });

    test("k: a choice that no answer came to lands late: the form goes, and the page says where the review stands", async ({ page }) => {
      let status = "under_review";
      const NOTE = "Please leave the fire exit by the stage clear.";
      await open(page, "manager", width, "/dashboard?view=reviews", {
        "/configurations/reviews/pending": (route) => json(route, { entries: WAITING.entries.map((one) => ({ ...one, reviewStatus: status })) }),
        [`/configurations/${WEDDING}/review/available-transitions`]: (route) => json(route, { configurationId: WEDDING, currentStatus: status,
          availableTransitions: status === "under_review" ? ["approved", "rejected", "changes_requested", "withdrawn"] : ["withdrawn"], internalDemoReviewEligible: false }),
        [`/configurations/${WEDDING}/review/history`]: (route) => json(route, { configurationId: WEDDING, entries: [] }),
        [`/configurations/${WEDDING}/review/request-changes`]: (route) => route.abort(),
      });
      await page.locator("button[data-review-id]").first().click();
      await page.getByRole("button", { name: "Ask for changes…" }).click();
      const note = page.getByRole("textbox", { name: "What needs to change" });
      await note.fill(NOTE);
      await page.getByRole("button", { name: "Send to the planner" }).click();
      await expect(page.getByTestId("review-action-error")).toHaveText("No answer came. The review was read again and has not moved, so you can make the same choice again.");
      await expect(note).toHaveValue(NOTE);
      await note.focus();
      // The first one lands late, and the next quiet read of the queue shows it.
      status = "changes_requested";
      const moved = page.getByTestId("review-moved-on");
      for (let n = 0; n < 6 && await moved.count() === 0; n += 1) { await page.clock.runFor(60_000); await page.waitForTimeout(200); }
      await expect(moved).toHaveText("Anderson wedding reception is now back with the planner for changes. No answer came to your own choice, so this page cannot say whether that was you or somebody else.");
      await expect(note).toHaveCount(0);
      await expect(page.getByText("has not moved")).toHaveCount(0);
      // The keyboard has moved on to something that can be seen, not to nothing and not to under the header.
      await expect.poll(() => page.evaluate(() => {
        const held = document.activeElement;
        if (held === null || held === document.body) return "nothing";
        const box = held.getBoundingClientRect(), there = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
        return there !== null && (held.contains(there) || there.contains(held)) ? "in sight" : "covered";
      })).toBe("in sight");
      await look(page, "k-landed-late", width, ".enq-desk, .reviews");
    });

    test("j: a warning names both absences", async ({ page }) => {
      await open(page, "admin", width, "/dashboard?view=rota&week=2026-10-05", ROTA);
      if (width < 760) await page.getByRole("tab", { name: /^Friday 9 October/u }).click();
      await page.getByRole("button", { name: /^Morag Sinclair, Friday 9 October/u }).click();
      const both = page.getByText(/marked unavailable on Friday 9 October, 15:00 to 18:00, and is on leave/u);
      await expect(both).toBeVisible();
      await both.scrollIntoViewIfNeeded();
      await look(page, "j-two-absences", width, ".rota");
    });

    test("e: an open sheet hears of an issue, and says when it could not ask", async ({ page }) => {
      let reads = 0;
      await open(page, "hallkeeper", width, `/hallkeeper/${CONFIG}?eventId=${EVENT}`, sheet((route) => { reads += 1; return reads === 1 ? json(route, BOARD) : reads === 2 ? json(route, { ...BOARD, issues: [ISSUE] }) : down(route); }));
      const strip = page.getByText("No open issues.");
      await expect(strip).toBeVisible();
      await page.clock.runFor(61_000);
      await expect(page.getByText("Lift out of service").first()).toBeVisible();
      await page.clock.runFor(61_000);
      const since = page.getByText(/^Not read again since/u);
      await expect(since).toBeVisible();
      await since.scrollIntoViewIfNeeded();
      await look(page, "e-issue-not-read-again", width, "main");
    });

    test("f: Mission Control says from when it is while its reads fail", async ({ page }) => {
      let reads = 0;
      await open(page, "hallkeeper", width, `/ops/events/${EVENT}`, {
        [`/events/${EVENT}/ops-board`]: (route) => json(route, BOARD), [`/events/${EVENT}/change-feed`]: (route) => json(route, []),
        [`/events/${EVENT}/changes-awaiting-acknowledgement`]: (route) => json(route, []), [`/events/${EVENT}/change-acknowledgements`]: (route) => json(route, []),
        [`/events/${EVENT}/mission`]: (route) => { reads += 1; return reads === 1 ? json(route, LIVE) : down(route); },
        [`/event-missions/${MISSION}/timeline`]: (route) => json(route, { missionId: MISSION, events: [STARTED], latestSequence: 1, hasMore: false }),
      });
      const shell = page.getByRole("region", { name: "Event mission record" });
      await expect(shell.getByText("Live now")).toBeVisible();
      await page.clock.runFor(12_000);
      const said = shell.getByText(/^Mission Control could not be read again/u);
      await expect(said).toBeVisible();
      await expect(shell.getByText("Live now")).toHaveCount(0);
      await said.scrollIntoViewIfNeeded();
      await look(page, "f-as-at", width, ".mission-shell");
    });

    test("g: the paper check says when it asked, and drops the answer it cannot repeat", async ({ page }) => {
      let reads = 0;
      await open(page, "hallkeeper", width, `/sheet-check?s=${id(41)}&v=7&h=0123456789abcdef&p=2026-10-02T06:02`, {
        "/public/sheet-check": (route) => { reads += 1; return reads === 1 ? json(route, { state: "current", version: 7 }) : reads === 2 ? json(route, { state: "superseded", currentVersion: 8 }) : route.abort(); },
      });
      await expect(page.getByRole("heading", { name: "This is the current sheet." })).toBeVisible();
      await expect(page.getByText(/^Checked at 13:00/u)).toBeVisible();
      await look(page, "g-current", width, ".sheet-check");
      await page.clock.runFor(121_000);
      await expect(page.getByRole("heading", { name: "Superseded." })).toBeVisible();
      await look(page, "g-superseded", width, ".sheet-check");
      await page.clock.runFor(121_000);
      await expect(page.getByRole("heading", { name: "Can't check: no signal." })).toBeVisible();
      await look(page, "g-no-signal", width, ".sheet-check");
    });

    test("h: an invitation whose answer was lost may have been recorded, and the page says who it lists", async ({ page }) => {
      await open(page, "admin", width, "/dashboard?view=team", {
        [`/venues/${VENUE}/team`]: (route) => json(route, TEAM),
        [`/venues/${VENUE}/team/invitations`]: (route) => route.fulfill({ status: 201, contentType: "application/json", body: '{"data":{"invit' }),
      });
      await expect(page.getByText(/A client or a planner is listed only while they wait to join/u)).toBeVisible();
      await look(page, "h-team", width, ".team");
      await page.getByLabel("Email address").fill("new@hall.test");
      await page.getByRole("radio", { name: /^Venue manager/u }).check();
      await page.getByRole("button", { name: "Send invitation" }).click();
      const lost = page.getByRole("alert").first();
      await expect(lost).toBeVisible();
      await lost.scrollIntoViewIfNeeded();
      await look(page, "h-lost-answer", width, ".team");
    });
  });
}
