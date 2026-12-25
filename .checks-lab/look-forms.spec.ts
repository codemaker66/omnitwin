import { expect, test, type Page, type Route } from "@playwright/test";
import {
  CalendarResponseSchema, RotaPublishResultSchema, RotaShiftSchema, RotaWeekSchema, StaffRecordSchema, SupplierArrivalSchema, SupplierArrivalsOfBookingSchema, type RotaIssue,
} from "@omnitwin/types";
import { unreadableText } from "./support/readability.js";

// Pictures of what T-1063 changes, route-mocked, at phone and desktop size. Every name is made up.
const API = "http://localhost:3001", OUT = process.env.LAB_OUT ?? "test-results";
const id = (n: number): string => `40000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const VENUE = id(1), ROOM = id(2), DINNER = id(3), ME = id(7), BAND = id(9);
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
  // The site glides to where the keyboard goes next: read the page once it stands still.
  await page.evaluate(async () => {
    for (let still = 0, last = -1; still < 20;) {
      await new Promise((drawn) => { requestAnimationFrame(drawn); });
      still = window.scrollY === last ? still + 1 : 0;
      last = window.scrollY;
    }
  });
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

// --- Between pages, as the site's own links go: nothing is loaded again ----
async function go(page: Page, path: string): Promise<void> {
  await page.evaluate((to) => { window.history.pushState({}, "", to); window.dispatchEvent(new PopStateEvent("popstate")); }, path);
}
const lost = (route: Route): Promise<void> => route.abort("connectionreset");
const small = async (page: Page, name: string, root: string): Promise<void> => {
  const found = await page.locator(`${root} button:visible`).evaluateAll((all) => all.map((one) => ({ words: (one.textContent ?? "").trim(), high: Math.round(one.getBoundingClientRect().height) })).filter((one) => one.high < 44));
  if (found.length > 0) console.log(`SMALL ${name}: ${found.map((one) => `${one.words} ${String(one.high)}`).join(", ")}`);
};

// --- The rota's Publish ---------------------------------------------------
const READY = RotaWeekSchema.parse({ ...WEEK, shifts: [
  shift(31, MORAG, "2026-10-10T07:30:00.000Z", "2026-10-10T15:00:00.000Z", []), shift(32, CALLUM, "2026-10-09T08:00:00.000Z", "2026-10-09T12:00:00.000Z", []),
] });
const OUT_WEEK = RotaWeekSchema.parse({ ...READY, shifts: READY.shifts.map((one) => ({ ...one, status: "published", revision: 4, publishedAt: STAMP })) });

// --- The Day Board --------------------------------------------------------
const slot = {
  entryType: "booking", id: DINNER, spaceId: ROOM, kind: "ink", status: "active", state: "ink", title: "Incorporation dinner", eventType: "dinner",
  startsAt: "2026-10-02T17:00:00.000Z", endsAt: "2026-10-02T22:00:00.000Z", rank: null, jointFlag: false, decisionAt: null, ownerUserId: null,
  nextAction: null, nextActionDueAt: null, eventId: null, seriesId: null, guestCount: 120,
};
const TODAY = CalendarResponseSchema.parse({
  ...EMPTY_DIARY, range: { from: "2026-10-01T23:00:00.000Z", to: "2026-10-02T23:00:00.000Z" }, entries: [slot],
});
const band = (more: Record<string, unknown> = {}): unknown => SupplierArrivalSchema.parse({
  id: BAND, venueId: VENUE, bookingId: DINNER, supplierName: "The Kelvin Reelers", category: "band", arrivesAt: "2026-10-02T15:30:00.000Z", leavesBy: null,
  entrance: "Glassford Street", contact: "Isla, 0141 496 0000", note: null, arrivedAt: null, arrivedByName: null, leftAt: null, leftByName: null,
  revision: 1, updatedAt: "2026-10-01T09:00:00.000Z", ...more,
});
const NEWER = band({ entrance: "Loading door, Garth Street", contact: "Ross, 0141 496 0001", revision: 2, updatedAt: "2026-10-02T11:58:00.000Z" });

for (const width of [390, 1440]) {
  test(`${String(width)} a: Publish, its answer lost, and the week read again`, async ({ page }) => {
    let week = READY, reads = true;
    await open(page, "manager", width, "/dashboard?view=rota&week=2026-10-05", {
      [`/venues/${VENUE}/rota/week`]: (route) => reads ? json(route, week) : down(route), "/calendar": (route) => json(route, EMPTY_DIARY),
      [`/venues/${VENUE}/rota/publish`]: async (route) => { await new Promise((done) => { setTimeout(done, 1_500); }); await lost(route); },
    });
    const publish = page.getByRole("button", { name: "Publish this week" });
    await publish.scrollIntoViewIfNeeded();
    await publish.click();
    await look(page, "a1-asked", width, ".rota-publish");
    await small(page, `a1 ${String(width)}`, ".rota-publish");
    reads = false;
    await page.locator(".rota-confirm .rota-button--primary").click();
    await expect(page.getByText("Publishing…")).toBeVisible();
    await look(page, "a2-publishing", width, ".rota-publish");
    await expect(page.getByText("Publishing…")).toHaveCount(0, { timeout: 20_000 });
    await look(page, "a3-no-answer-and-not-read", width, "main");
    console.log(`WORDS a3 ${String(width)}: ${(await page.locator("[role=alert]:visible, [role=status]:visible").allInnerTexts()).filter(Boolean).join(" | ")}`);
    reads = true; week = OUT_WEEK;
    await page.getByRole("button", { name: /try again|read it again/iu }).first().click();
    await page.waitForTimeout(500);
    await look(page, "a4-it-had-gone-out", width, "main");
    console.log(`WORDS a4 ${String(width)}: ${(await page.locator("[role=alert]:visible, [role=status]:visible").allInnerTexts()).filter(Boolean).join(" | ")}`);
    expect(RotaPublishResultSchema.safeParse({ published: 2, told: 0, notTold: 2 }).success).toBe(true);
  });

  test(`${String(width)} b: the venue's details, left half typed, and a colleague's change meanwhile`, async ({ page }) => {
    let stored = { ...HALL }, refuse: "lost" | "down" = "down";
    await open(page, "manager", width, "/dashboard?view=settings", {
      [`/venues/${VENUE}`]: async (route) => {
        if (route.request().method() !== "PATCH") { await json(route, stored); return; }
        await new Promise((done) => { setTimeout(done, 1_000); });
        await (refuse === "down" ? down(route) : lost(route));
      },
      [`/venues/${VENUE}/rota/week`]: (route) => json(route, READY), "/calendar": (route) => json(route, EMPTY_DIARY),
    });
    await page.locator("#venue-settings-name").fill("Trades Hall of Glasgow");
    await page.locator("#venue-settings-address").fill("85 Glassford Street, Glasgow G1 1UH");
    await go(page, "/dashboard?view=rota&week=2026-10-05");
    await expect(page.locator(".rota-publish")).toBeVisible();
    stored = { ...HALL, address: "85 Glassford St, Merchant City" };
    await go(page, "/dashboard?view=settings");
    await expect(page.locator("#venue-settings-name")).toHaveValue("Trades Hall of Glasgow");
    await expect(page.getByTestId("saved-or-yours")).toBeVisible();
    await page.getByTestId("saved-or-yours").scrollIntoViewIfNeeded();
    await look(page, "b1-come-back-to", width, ".venue-settings");
    await small(page, `b1 ${String(width)}`, ".venue-settings");
    await page.getByRole("button", { name: /^Keep mine/u }).click();
    await page.getByRole("button", { name: "Save changes" }).click();
    await go(page, "/dashboard?view=rota&week=2026-10-05");
    await expect(page.locator(".rota-publish")).toBeVisible();
    await expect(page.getByRole("alert").first()).toBeVisible();
    await look(page, "b2-failed-after-leaving", width, "main");
    console.log(`WORDS b2 ${String(width)}: ${(await page.locator("[role=alert]:visible").allInnerTexts()).join(" | ")}`);
    refuse = "lost";
  });

  test(`${String(width)} c: a request on a slot, its answer lost, the slot closed and opened`, async ({ page }) => {
    const keys: string[] = [];
    await open(page, "manager", width, "/hallkeeper/today", {
      "/calendar": (route) => json(route, TODAY), [`/venues/${VENUE}/supplier-arrivals`]: (route) => json(route, []), [`/venues/${VENUE}/operating-settings`]: (route) => json(route, null),
      [`/venues/${VENUE}/requests`]: (route) => {
        if (route.request().method() !== "POST") return json(route, []);
        keys.push(route.request().headers()["idempotency-key"] ?? "none");
        return lost(route);
      },
    });
    const dinner = page.getByRole("button", { name: /^Incorporation dinner,/u });
    await dinner.click();
    await page.getByRole("button", { name: "Ask for something" }).click();
    await page.getByRole("button", { name: "Chairs", exact: true }).click();
    await page.getByLabel("How many").fill("12");
    await page.getByLabel("Anything to add").fill("For the top table, before the piper");
    await page.getByRole("button", { name: "Send it" }).click();
    await expect(page.locator(".vv-request-error")).toBeVisible();
    await page.locator(".vv-request-error").scrollIntoViewIfNeeded();
    await look(page, "c1-no-answer", width, ".vv-requests");
    await small(page, `c1 ${String(width)}`, ".vv-requests");
    console.log(`WORDS c1 ${String(width)}: ${await page.locator(".vv-request-error").innerText()}`);
    await page.locator(".dayboard-detail-close").click();
    await dinner.click();
    const on = page.getByRole("button", { name: "Go on with your request" });
    await on.or(page.getByLabel("Anything to add")).first().scrollIntoViewIfNeeded();
    await look(page, "c2-opened-again", width, ".vv-requests");
    if (await on.isVisible()) await on.click();
    await expect(page.getByLabel("Anything to add")).toHaveValue("For the top table, before the piper");
    await page.getByRole("button", { name: "Send it" }).click();
    await expect.poll(() => keys.length).toBe(2);
    expect(keys[1]).toBe(keys[0]);
  });

  test(`${String(width)} d: a supplier's change that a colleague came before`, async ({ page }) => {
    let now = band(); const sent: unknown[] = [];
    await open(page, "manager", width, "/hallkeeper/today", {
      "/calendar": (route) => json(route, TODAY), [`/venues/${VENUE}/requests`]: (route) => json(route, []), [`/venues/${VENUE}/operating-settings`]: (route) => json(route, null),
      [`/venues/${VENUE}/supplier-arrivals`]: (route) => new URL(route.request().url()).searchParams.has("bookingId")
        ? json(route, SupplierArrivalsOfBookingSchema.parse({ booking: { startsAt: slot.startsAt, endsAt: slot.endsAt }, arrivals: [now] })) : json(route, [now]),
      [`/venues/${VENUE}/supplier-arrivals/${BAND}`]: (route) => {
        sent.push(route.request().postDataJSON());
        if (sent.length > 1) { now = band({ entrance: "Loading door, Garth Street", contact: "Isla, 0141 496 0055", revision: 3 }); return json(route, now); }
        now = NEWER;
        return route.fulfill({ status: 409, json: { error: "Someone changed this arrival since you opened it. Read it again.", code: "STALE_ARRIVAL" } });
      },
    });
    const dinner = page.getByRole("button", { name: /^Incorporation dinner,/u });
    await dinner.click();
    await page.getByRole("button", { name: "Change The Kelvin Reelers" }).click();
    await page.getByRole("textbox", { name: "Contact on the day" }).fill("Isla, 0141 496 0055");
    // Away to another page and back: the form stands as it was left.
    await go(page, "/hallkeeper/rooms");
    await expect(dinner).toHaveCount(0);
    await go(page, "/hallkeeper/today");
    await dinner.click();
    await expect(page.getByRole("textbox", { name: "Contact on the day" })).toHaveValue("Isla, 0141 496 0055");
    await page.locator(".dayboard-supplier-form").scrollIntoViewIfNeeded();
    await look(page, "d1-come-back-to", width, ".dayboard-suppliers");
    await page.locator(".dayboard-supplier-form button[type=submit]").click();
    const question = page.locator(".dayboard-supplier-form").getByRole("group");
    await expect(question).toBeVisible();
    await expect(page.getByLabel("Door")).toHaveValue("Loading door, Garth Street");
    await expect(page.getByRole("textbox", { name: "Contact on the day" })).toHaveValue("Isla, 0141 496 0055");
    await question.scrollIntoViewIfNeeded();
    await look(page, "d2-both-changed-it", width, ".dayboard-suppliers");
    await small(page, `d2 ${String(width)}`, ".dayboard-supplier-form");
    console.log(`WORDS d2 ${String(width)}: ${(await page.locator(".dayboard-supplier-problem").allInnerTexts()).filter(Boolean).join(" | ")}`);
    await question.getByRole("button", { name: /^Keep mine/u }).click();
    await look(page, "d3-chosen", width, ".dayboard-suppliers");
    await page.locator(".dayboard-supplier-form button[type=submit]").click();
    await expect(page.locator(".dayboard-supplier-form")).toHaveCount(0);
    expect(sent[1]).toMatchObject({ expectedRevision: 2, entrance: "Loading door, Garth Street", contact: "Isla, 0141 496 0055" });
    await look(page, "d4-saved", width, ".dayboard-suppliers");
  });

  test(`${String(width)} e: another supplier asked for with a form open, a Save on its way and typed over, and nothing left to save`, async ({ page }) => {
    const FLOWERS = id(10);
    const flowers = band({ id: FLOWERS, supplierName: "Kelvinside Flowers", category: "florist", arrivesAt: "2026-10-02T13:00:00.000Z", contact: null });
    let now = band(), saves = 0, letIn: (() => void) | null = null;
    await open(page, "manager", width, "/hallkeeper/today", {
      "/calendar": (route) => json(route, TODAY), [`/venues/${VENUE}/requests`]: (route) => json(route, []), [`/venues/${VENUE}/operating-settings`]: (route) => json(route, null),
      [`/venues/${VENUE}/supplier-arrivals`]: (route) => new URL(route.request().url()).searchParams.has("bookingId")
        ? json(route, SupplierArrivalsOfBookingSchema.parse({ booking: { startsAt: slot.startsAt, endsAt: slot.endsAt }, arrivals: [flowers, now] })) : json(route, [flowers, now]),
      [`/venues/${VENUE}/supplier-arrivals/${BAND}`]: async (route) => {
        saves += 1;
        if (saves === 1) {
          await new Promise<void>((go) => { letIn = go; });
          now = band({ contact: "Isla, 0141 496 0055", revision: 2 });
          return json(route, now);
        }
        // A colleague has put the same note before this one came.
        now = band({ contact: "Isla, 0141 496 0055", note: "Two vans", revision: 3 });
        return route.fulfill({ status: 409, json: { error: "Someone changed this arrival since you opened it. Read it again.", code: "STALE_ARRIVAL" } });
      },
    });
    await page.getByRole("button", { name: /^Incorporation dinner,/u }).click();
    const form = page.locator(".dayboard-supplier-form"), save = page.locator(".dayboard-supplier-form button[type=submit]");
    const said = async (words: string, name: string): Promise<void> => {
      const line = page.locator(".dayboard-suppliers").getByText(words, { exact: true });
      await expect(line).toBeVisible();
      await line.scrollIntoViewIfNeeded();
      await look(page, name, width, ".dayboard-suppliers");
    };
    await page.getByRole("button", { name: "Change The Kelvin Reelers" }).click();
    await page.getByRole("textbox", { name: "Contact on the day" }).fill("Isla, 0141 496 0055");
    await page.getByRole("button", { name: "Change Kelvinside Flowers" }).click();
    await said("Save or cancel this first, then open another.", "e1-finish-first");
    await save.click();
    await expect.poll(() => letIn !== null).toBe(true);
    await page.getByRole("button", { name: "Change Kelvinside Flowers" }).click();
    await said("This is still being saved. Wait for its answer first.", "e2-still-being-saved");
    await page.getByRole("textbox", { name: "Note", exact: true }).fill("Two vans");
    (letIn as (() => void) | null)?.();
    await said("Saved, but without your latest changes: check the form, then save again.", "e3-saved-without-the-latest");
    await save.click();
    await said("Nothing left to save: The Kelvin Reelers stands as you typed it.", "e4-nothing-left-to-save");
    await expect(form).toHaveCount(0);
  });
}
