import { expect, test, type Page } from "@playwright/test";
import type { Booking, CalendarBookingEntry, CalendarResponse, HoldRule, HoldRuleStanding } from "@omnitwin/types";
import type { Enquiry } from "../src/api/enquiries.js";
import { unreadableText } from "./support/readability.js";

test.use({ deviceScaleFactor: 2, locale: "en-GB", launchOptions: { args: ["--lang=en-GB"] } });

/** The moment as the owner is to see it: a window that holds the whole form, and put back as it was. */
async function show(page: Page, name: string, width: number, at: string | null, tall: number, block: "start" | "center" | "end" | "only" = "start", phone = 844): Promise<void> {
  if (width !== 390 && width !== 1440) return;
  const was = page.viewportSize();
  await page.setViewportSize({ width, height: width < 500 ? phone : tall });
  await page.waitForTimeout(600);
  const file = `${process.env["LAB_OUT"] ?? "test-results"}/${name}-${String(width)}.png`;
  if (at !== null && block === "only") {
    // A picture of a part taller than the window catches the hidden link of the page's head in its middle.
    await page.addStyleTag({ content: ".dashboard-layout-skip:not(:focus) { visibility: hidden !important; }" });
    await page.locator(at).first().screenshot({ path: file, animations: "disabled" });
    if (was !== null) await page.setViewportSize(was);
    return;
  }
  if (at !== null) await page.locator(at).first().evaluate((one, where) => { one.scrollIntoView({ block: where, behavior: "instant" }); }, block === "only" ? "start" : block);
  await page.waitForTimeout(500);
  await page.screenshot({ path: file });
  if (was !== null) await page.setViewportSize(was);
}

// Pictures of a hold by the venue's rule, at phone and desktop size: "Holds" in Venue settings, empty, filled, with
// mistakes, saved by a colleague meanwhile and turned off; a new hold's form from an enquiry and written straight into the
// Diary, with a rule, with none, with a near event, with a rule still being read and with one that could not be read.
// Put beside the browser stories (packages/web/e2e/) to run; LAB_OUT names the folder. Every name is made up.
// A native date field follows the browser's own language, not the page's.
test.use({ locale: "en-GB", launchOptions: { args: ["--lang=en-GB"] } });
const OUT = process.env.LAB_OUT ?? "test-results";
const API = "http://localhost:3001";
const id = (n: number): string => `00000000-0000-4000-8000-${String(940_000 + n).padStart(12, "0")}`;
const [VENUE, HALL, SALOON, WEDDING, ENQUIRY, OWNER, ME] = [id(1), id(2), id(3), id(4), id(5), id(6), id(91)];
// A Friday, at ten.
const NOW = "2027-01-01T10:00:00.000Z";
const ROOMS = [{ id: HALL, name: "Grand Hall", slug: "grand-hall", sortOrder: 0 }, { id: SALOON, name: "Saloon", slug: "saloon", sortOrder: 1 }];

const RULE: HoldRule = { decideDays: 14, decideTime: "12:00", nextStep: "Ring to ask how they are getting on", nextStepDaysBefore: 2, fridayBefore: true };
const NONE: HoldRuleStanding = { rule: null, revision: 0, changedBy: null, changedAt: null, timeZone: "Europe/London" };
const SET: HoldRuleStanding = { ...NONE, rule: RULE, revision: 2, changedBy: "Moira Brown", changedAt: "2026-12-12T10:00:00.000Z" };
const THEIRS: HoldRuleStanding = { ...SET, rule: { ...RULE, decideDays: 21 }, revision: 3, changedBy: "Ross Grant", changedAt: "2027-01-01T09:58:00.000Z" };

const HELD: Booking = {
  id: WEDDING, venueId: VENUE, spaceId: HALL, eventId: null, kind: "hold", status: "active", state: "hold", title: "MacLeod wedding", eventType: "wedding",
  startsAt: "2027-06-26T14:00:00.000Z", endsAt: "2027-06-26T23:00:00.000Z", rank: 1, jointFlag: false, decisionAt: "2027-02-01T12:00:00.000Z", ownerUserId: OWNER,
  nextAction: "Ring Fiona about the band", nextActionDueAt: "2027-01-28T10:00:00.000Z", seriesId: null, notes: null, createdBy: null, enquiryId: null,
  createdAt: "2026-12-01T09:00:00.000Z", updatedAt: "2026-12-12T10:00:00.000Z",
};
function entryOf(one: Booking): CalendarBookingEntry {
  const { id: bookingId, spaceId, kind, status, state, title, eventType, startsAt, endsAt, rank, jointFlag, decisionAt, ownerUserId, nextAction, nextActionDueAt, eventId, seriesId } = one;
  return { entryType: "booking", id: bookingId, spaceId, kind, status, state, title, eventType, startsAt, endsAt, rank, jointFlag, decisionAt, ownerUserId, nextAction, nextActionDueAt,
    eventId, seriesId, clientName: "Fiona MacLeod", ownerName: "Rob Hay" };
}
const enquiryFor = (preferredDate: string): Enquiry => ({
  id: ENQUIRY, venueId: VENUE, spaceId: HALL, configurationId: null, userId: null, guestEmail: "guest@look.example.test", guestPhone: null, guestName: null,
  state: "submitted", name: "Elaine Fraser", email: "guest@look.example.test", preferredDate, eventType: "wedding", estimatedGuests: 100,
  message: "We loved the Grand Hall. Is the date free?", source: "website", roomChosen: true, createdAt: "2026-12-30T09:00:00.000Z", updatedAt: "2026-12-30T09:00:00.000Z",
});

interface House {
  readonly role?: "staff" | "admin";
  /** What the rule's address answers: a standing, nothing yet, nothing at all, or that it is not there. */
  readonly rule: HoldRuleStanding | "waits" | "fails" | "older";
  /** The day the enquiry asks for. */
  readonly day?: string;
  /** What a save meets. */
  readonly save?: HoldRuleStanding | "refuses";
}

async function open(page: Page, house: House, address: string, width: number): Promise<{ readonly answerLate: () => void }> {
  await page.setViewportSize({ width, height: width < 500 ? 844 : 900 });
  await page.clock.setFixedTime(new Date(NOW));
  await page.addInitScript(({ venueId, role, me }) => {
    Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
    // The Diary's guide was read before: it lies over the board the first time.
    window.localStorage.setItem(`venviewer:diary-welcome-seen:${me}`, "1");
    Object.defineProperty(window, "__OMNITWIN_SEED_USER__", {
      value: { id: me, email: `${role}@look.example.test`, role, platformRole: "none", venueId, name: "Moira Brown" }, writable: false,
    });
  }, { venueId: VENUE, role: house.role ?? "staff", me: ME });
  let answerLate: () => void = () => undefined;
  const late = new Promise<void>((resolve) => { answerLate = resolve; });
  const enquiry = enquiryFor(house.day ?? "2027-05-14");
  await page.route(`${API}/**`, async (route) => {
    const request = route.request(), url = new URL(request.url()), { pathname } = url;
    const data = (value: unknown): Promise<void> => route.fulfill({ json: { data: value } });
    if (pathname === `/venues/${VENUE}/hold-rule`) {
      if (request.method() === "PUT") {
        if (house.save === "refuses") await route.fulfill({ status: 409, json: { error: "The rule was changed after you opened it. Nothing of yours has been saved.", code: "HOLD_RULE_CHANGED", details: THEIRS } });
        else await data(house.save ?? NONE);
      } else if (house.rule === "waits") {
        await late;
        await data(SET);
      } else if (house.rule === "fails") await route.abort("connectionreset");
      else if (house.rule === "older") await route.fulfill({ status: 404, json: { error: "Not found", code: "NOT_FOUND" } });
      else await data(house.rule);
    } else if (pathname === "/calendar") {
      const answer: CalendarResponse = {
        venueId: VENUE, range: { from: url.searchParams.get("from") ?? NOW, to: url.searchParams.get("to") ?? NOW }, rooms: ROOMS, entries: [entryOf(HELD)],
        conflicts: { conflicts: [], checks: { inkDoubleBook: { status: "checked" }, holdOverlap: { status: "checked" },
          turnaround: { status: "checked", uncoveredPairCount: 0, detail: "Every gap is covered by a turnaround rule." } } },
      };
      await data(answer);
    } else if (pathname === `/venues/${VENUE}/confirm-rule`) await data({ rule: null, revision: 0, changedBy: null, changedAt: null });
    else if (pathname === `/venues/${VENUE}/turnaround-rules`) await data({ rules: [], rooms: [], eventTypes: [] });
    else if (pathname === `/venues/${VENUE}/forward-book`) await data({ rooms: [] });
    else if (pathname === `/venues/${VENUE}` || pathname === "/venues") {
      const venue = { id: VENUE, name: "Trades Hall Glasgow", slug: "trades-hall", address: "85 Glassford Street", logoUrl: null, brandColour: null,
        spaces: ROOMS.map((room) => ({ ...room, venueId: VENUE, widthM: "21", lengthM: "10.5", heightM: "7", floorPlanOutline: [] })) };
      await data(pathname === "/venues" ? [venue] : venue);
    } else if (pathname === "/enquiries") await route.fulfill({ json: { data: [enquiry], meta: { total: 1, limit: 20, offset: 0, order: "created_desc" } } });
    else if (pathname === `/enquiries/${ENQUIRY}`) await data(enquiry);
    else if (pathname === "/notifications/unread-count") await data({ unread: 0 });
    else if (pathname.startsWith("/notifications") || pathname === "/bookings") await data([]);
    else await route.fulfill({ status: 404, json: { error: `Not mocked: ${pathname}` } });
  });
  await page.goto(address);
  return { answerLate };
}

/** The page as a person has it, the part this change made, and what is too faint, too small to press or too wide there. */
async function look(page: Page, name: string, width: number, part: string): Promise<void> {
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.evaluate(() => Promise.all(document.getAnimations()
    .filter((one) => one.effect?.getComputedTiming().endTime !== Infinity).map((one) => one.finished.catch(() => undefined))).then(() => undefined));
  await page.screenshot({ path: `${OUT}/${name}-${String(width)}.png` });
  expect.soft(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${name} at ${String(width)}: nothing runs off the side`).toBeLessThanOrEqual(1);
  await page.locator(part).first().screenshot({ path: `${OUT}/${name}-${String(width)}-part.png` });
  expect.soft(await unreadableText(page, part, `${name} at ${String(width)}`)).toEqual([]);
  if (width < 600) {
    const small = await page.locator(`${part} button:visible, ${part} a:visible, ${part} input:not([type=checkbox]):visible, ${part} label:has(input[type=checkbox]):visible`).evaluateAll((all) => all
      .map((one) => ({ what: (one.textContent ?? one.getAttribute("aria-label") ?? one.id).trim().slice(0, 40), height: Math.round(one.getBoundingClientRect().height) })).filter((one) => one.height < 44));
    if (small.length > 0) console.log(`SMALL ${name} ${JSON.stringify(small)}`);
  }
}

const HOLDS = ".hold-rule";
const DRAWER = ".diary-drawer";
const holds = (page: Page) => page.getByRole("region", { name: "Holds", exact: true });
const form = (page: Page) => page.getByRole("dialog", { name: /^(?:Hold a date for this enquiry|New booking)$/u });
const press = (page: Page) => form(page).getByRole("button", { name: /^(?:Hold the date|Add to the diary)$/u });

async function fillIn(page: Page, over: Partial<Record<"days" | "before" | "step", string>> = {}): Promise<void> {
  const section = holds(page);
  await section.getByLabel("Days the client has to decide", { exact: true }).fill(over.days ?? "14");
  await section.getByLabel("Time of day it ends", { exact: true }).fill("12:00");
  await section.getByLabel("What is done next", { exact: true }).fill(over.step ?? RULE.nextStep);
  await section.getByLabel("Days before the decision that it is due", { exact: true }).fill(over.before ?? "2");
}

/** The button stands whole in view, and what stands over the fields hides none that has the keyboard. */
async function inReach(page: Page, name: string): Promise<void> {
  await expect.soft(press(page), `${name}: the button is in view as the form opens`).toBeInViewport({ ratio: 1 });
  const foot = form(page).locator(".diary-drawer-foot");
  for (const label of ["Decision date", "Next action due"]) {
    const field = form(page).getByLabel(label, { exact: false }).first();
    await field.focus();
    const [box, over] = [await field.boundingBox(), await foot.boundingBox()];
    expect.soft(box !== null && over !== null && box.y + box.height <= over.y + 1, `${name}: ${label} is not under the buttons while it has the keyboard`).toBe(true);
  }
  await form(page).evaluate((drawer) => { drawer.scrollTop = 0; if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); });
}

for (const width of [390, 1440]) {
  test.describe(`a hold by the venue's rule at ${String(width)}`, () => {
    test("Venue settings: none set, empty, with mistakes, and filled", async ({ page }) => {
      await open(page, { rule: NONE, role: "admin", save: SET }, "/dashboard?view=settings#holds", width);
      const section = holds(page);
      await expect(section.getByRole("button", { name: "Set a rule: Holds", exact: true })).toBeVisible({ timeout: 20_000 });
      await expect.soft(section, "the Diary's link arrives at the section").toBeInViewport();
      await look(page, "settings-a-none", width, HOLDS);
      await section.getByRole("button", { name: "Set a rule: Holds", exact: true }).click();
      await section.scrollIntoViewIfNeeded();
      await look(page, "settings-b-empty", width, HOLDS);
      await fillIn(page, { step: "", before: "14" });
      await section.getByRole("button", { name: "Save the rule: Holds", exact: true }).click();
      await expect(section.getByText("Write what is done next.", { exact: true })).toBeVisible();
      await expect(section.getByLabel("What is done next", { exact: true })).toBeFocused();
      await look(page, "settings-c-mistakes", width, HOLDS);
      await fillIn(page);
      await section.getByRole("checkbox").check();
      await expect(section.getByText("A hold placed today: decide by Friday 15 January, 12:00. Next: Ring to ask how they are getting on, by Wednesday 13 January.", { exact: true })).toBeVisible();
      await look(page, "settings-d-filled", width, HOLDS);
await show(page, "hold-rule", width, HOLDS, 1000, "only", 1700);
      await section.getByRole("button", { name: "Save the rule: Holds", exact: true }).click();
      await expect(section.getByRole("button", { name: "Change the rule: Holds", exact: true })).toBeFocused();
      await look(page, "settings-e-saved", width, HOLDS);
      await section.getByRole("button", { name: "Turn the rule off: Holds", exact: true }).click();
      await look(page, "settings-f-turn-off", width, HOLDS);
    });

    test("Venue settings: saved by a colleague meanwhile", async ({ page }) => {
      await open(page, { rule: SET, role: "admin", save: "refuses" }, "/dashboard?view=settings", width);
      const section = holds(page);
      await section.getByRole("button", { name: "Change the rule: Holds", exact: true }).click({ timeout: 20_000 });
      await section.getByLabel("Days the client has to decide", { exact: true }).fill("10");
      await section.getByRole("button", { name: "Save the rule: Holds", exact: true }).click();
      await expect(section.getByText(/^Somebody changed the rule since you opened it\./u)).toBeVisible();
      await look(page, "settings-g-colleague", width, HOLDS);
    });

    test("Venue settings: for somebody who does not set it", async ({ page }) => {
      await open(page, { rule: SET }, "/dashboard?view=settings", width);
      await expect(holds(page).getByText(/administrators and managers set this rule\.$/u)).toBeVisible({ timeout: 20_000 });
      await look(page, "settings-h-reader", width, HOLDS);
    });

    for (const [name, house, said] of [
      ["filled", { rule: SET }, /^Filled in from the venue's rule for holds\. /u],
      ["near-event", { rule: SET, day: "2027-01-12" }, /this booking is close\.$/u],
      ["tomorrow", { rule: SET, day: "2027-01-02" }, /its day for the next action has passed: choose one\.$/u],
      ["too-near", { rule: SET, day: "2027-01-01" }, /^This booking is too close for the venue's rule/u],
      ["no-rule-staff", { rule: NONE }, /^A provisional hold needs a decision date/u],
      ["no-rule-administrator", { rule: NONE, role: "admin" }, /^The venue can keep a rule that fills these in/u],
      ["older-api", { rule: "older" }, /^A provisional hold needs a decision date/u],
      ["could-not-be-read", { rule: "fails" }, /^The venue's rule for holds could not be read\./u],
    ] as const satisfies readonly (readonly [string, House, RegExp])[]) {
      test(`the form from an enquiry: ${name}`, async ({ page }) => {
        await open(page, house, `/diary?date=${"day" in house ? house.day : "2027-05-14"}&enquiry=${ENQUIRY}`, width);
        await expect(form(page).getByText(said)).toBeVisible({ timeout: 20_000 });
        await inReach(page, name);
        await look(page, `form-${name}`, width, DRAWER);
if (name === "filled") await show(page, "hold-form", width, null, 1000);
        await form(page).getByText(said).evaluate((line) => { line.scrollIntoView({ block: "center", behavior: "instant" }); });
        await look(page, `form-${name}-fields`, width, DRAWER);
      });
    }

    test("the form from an enquiry: the rule comes late, and moves nothing", async ({ page }) => {
      const { answerLate } = await open(page, { rule: "waits" }, `/diary?date=2027-05-14&enquiry=${ENQUIRY}`, width);
      await expect(form(page).getByText("Reading the venue's rule for holds…", { exact: false })).toBeVisible({ timeout: 20_000 });
      const step = form(page).getByLabel("Next action", { exact: true });
      await step.fill("Send the menus");
      await look(page, "form-late-a-reading", width, DRAWER);
      const before = await step.boundingBox();
      answerLate();
      await expect(form(page).getByLabel("Decision date")).toHaveValue("2027-01-15T12:00");
      expect.soft((await step.boundingBox())?.y, "the field being written in stays where it is").toBeCloseTo(before?.y ?? 0, 0);
      await expect.soft(step).toBeFocused();
      await expect.soft(step).toHaveValue("Send the menus");
      await look(page, "form-late-b-come", width, DRAWER);
    });

    test("the form written straight into the Diary, with a mistake under the button", async ({ page }) => {
      await open(page, { rule: SET }, "/diary?date=2027-05-14", width);
      await page.getByRole("button", { name: "New booking", exact: true }).click({ timeout: 20_000 });
      await expect(form(page).getByText(/^Filled in from the venue's rule|^From the venue's rule|sooner than it says/u)).toBeVisible({ timeout: 20_000 });
      await inReach(page, "new");
      await look(page, "new-a-filled", width, DRAWER);
      await press(page).click();
      await expect(form(page).getByLabel(/^Title/u)).toBeFocused();
      await look(page, "new-b-no-title", width, DRAWER);
    });
  });
}

// A phone on its side: the buttons stand after the fields again, or they would leave no room for them.
test("the form on a phone held sideways", async ({ page }) => {
  await open(page, { rule: SET }, `/diary?date=2027-05-14&enquiry=${ENQUIRY}`, 844);
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(form(page)).toBeVisible({ timeout: 20_000 });
  await look(page, "form-sideways", 844, DRAWER);
});
