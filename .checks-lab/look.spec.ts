import { expect, test, type Page, type Route } from "@playwright/test";
import {
  BroughtAlongSchema, DayLeftBehindSchema, ProposalOutOfDateSchema, type Booking, type BroughtAlong, type CalendarBookingEntry, type DayLeftBehind, type ProposalOutOfDate,
} from "@omnitwin/types";
import { ANSWERS, FRIDAY_REFUSED } from "../src/test/moved-date-answers.js";
import { repliesAnswered } from "./support/enquiry-replies.js";
import { unreadableText } from "./support/readability.js";

// Pictures of a booking that was moved while its enquiry, its deal and its sent proposal still say the day it left (T-948): the Diary's
// notice with one, two and three things left, its press at work, done, half refused, unanswered and moved again; the question which day it is
// now, of two days and of five, answered by a day, by "right as it is" and by Undo; the mark on the proposals desk, on the deal and in the
// enquiry's panel, with the way to a new version. The answers are the API's real ones (src/test/moved-date-answers.ts). At 390 and 1440 px. Put beside the browser stories
// (packages/web/e2e/) to run; LAB_OUT names the folder. Every name, address and number is made up. Each picture is also read: nothing under
// 12 px or 4.5 to 1, no press lower than 44 px, nothing wider than the screen, the keyboard on something that is there.
test.use({ locale: "en-GB", timezoneId: "Europe/London", launchOptions: { args: ["--lang=en-GB"] }, serviceWorkers: "block" });
const OUT = process.env["LAB_OUT"] ?? "test-results";
const API = "http://localhost:3001";
const WIDTHS = [390, 1440] as const;
const id = (n: number): string => `00000000-0000-4000-8000-${String(948_000 + n).padStart(12, "0")}`;
const [VENUE, HALL, SALOON, GRANT, ENQUIRY, DEAL, SECOND, PROPOSAL, ACCEPTED, STAFF, EVENT] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map(id) as [string, string, string, string, string, string, string, string, string, string, string];
const NOW = "2027-02-10T10:00:00.000Z";
const SATURDAY = "2027-03-13", FRIDAY = "2027-03-12";

const days = (from: string, to = from) => ({ from, to });
/** What the API really answered, with this script's ids. */
const real = (answer: DayLeftBehind): DayLeftBehind => {
  const ids = [[ANSWERS.friday.enquiries[0]?.id, ENQUIRY], [ANSWERS.friday.deals[0]?.id, DEAL], [ANSWERS.friday.proposals[0]?.id, PROPOSAL]] as const;
  return DayLeftBehindSchema.parse(JSON.parse(ids.reduce((text, [from, to]) => from === undefined ? text : text.replaceAll(from, to), JSON.stringify(answer))));
};
const LEFT = real(ANSWERS.friday);
const WEEK = days("2027-03-19", "2027-03-20");
/** The Friday to set up and the wedding on the Saturday, moved a day on. */
const DAY_ON = real(ANSWERS.dayOn);
const ONE: DayLeftBehind = { ...LEFT, enquiries: [], deals: [] };
const TWO: DayLeftBehind = { ...LEFT, proposals: [] };
const OLD: DayLeftBehind = { ...LEFT, showing: [{ proposalId: PROPOSAL, title: "A spring wedding", sentAt: "2027-02-02T10:00:00.000Z", record: "deal", recordId: DEAL }] };
const MANY: DayLeftBehind = {
  ...LEFT, deals: [...LEFT.deals, { id: SECOND, title: "The evening before, for the Grants and the Reids of Kirkcudbright", day: SATURDAY, mayBring: true }],
  proposals: [...LEFT.proposals, { id: ACCEPTED, title: "The evening before", clientName: "Ailsa Grant", status: "accepted", sentAt: "2027-01-20T10:00:00.000Z", madeFor: SATURDAY, heldOn: [days(FRIDAY)], takesFrom: null }],
};
const DONE: BroughtAlong = BroughtAlongSchema.parse({ brought: { enquiryIds: [ENQUIRY], dealIds: [DEAL] }, left: [] });
const HALF: BroughtAlong = { brought: { enquiryIds: [ENQUIRY], dealIds: [] }, left: [{ record: "deal", id: DEAL, why: "changed", date: "2027-03-20" }] };

const mark = (of: Partial<ProposalOutOfDate> = {}): ProposalOutOfDate => ProposalOutOfDateSchema.parse({
  madeFor: SATURDAY, heldOn: [days(FRIDAY)], bookingId: GRANT, takesFrom: { record: "deal", id: DEAL, day: FRIDAY }, readsIt: false, ...of,
});
const STILL = { takesFrom: { record: "deal" as const, id: DEAL, day: SATURDAY } };

interface House {
  /** What the answer to a move says it left. */
  left: DayLeftBehind | null;
  /** What the press is answered with. */
  bring: BroughtAlong | "waits" | "cut off" | readonly [status: number, code: string, details?: unknown];
  day: string;
  /** The hall is held for the Friday before it too, to set up. */
  twoDays: boolean;
  /** What else stands in the Diary that week. */
  others: readonly CalendarBookingEntry[];
  proposals: Readonly<Record<string, unknown>>[];
}

const json = (route: Route, status: number, body: unknown): Promise<void> => route.fulfill({ status, json: body });
const VENUE_ROW = {
  id: VENUE, name: "Trades Hall Glasgow", slug: "trades-hall", address: "85 Glassford Street", logoUrl: null, brandColour: null, timezone: "Europe/London",
  spaces: [{ id: HALL, venueId: VENUE, name: "Grand Hall", slug: "grand-hall", widthM: "21", lengthM: "10.5", heightM: "7", floorPlanOutline: [] }],
};

const booked = (day: string, from = day): CalendarBookingEntry => ({
  entryType: "booking", id: GRANT, spaceId: HALL, kind: "hold", status: "active", state: "hold", title: "Grant wedding", eventType: "wedding",
  startsAt: `${from}T12:00:00.000Z`, endsAt: `${day}T20:00:00.000Z`, rank: 1, jointFlag: false, decisionAt: "2027-02-20T10:00:00.000Z", ownerUserId: STAFF, ownerName: "Morag Reid",
  nextAction: "Ring the client", nextActionDueAt: "2027-02-15T10:00:00.000Z", eventId: EVENT, seriesId: null, notes: null, clientName: "Ailsa Grant", guestCount: 120,
});
/** Another booking of the week, for the picture of the whole Diary. */
const beside = (n: number, title: string, spaceId: string, state: "ink" | "hold", day: string, from: string, to: string, guests: number): CalendarBookingEntry => ({
  ...booked(day), id: id(200 + n), title, spaceId, kind: state, state, startsAt: `${day}T${from}:00.000Z`, endsAt: `${day}T${to}:00.000Z`, eventId: null, clientName: null, guestCount: guests,
  ...(state === "ink" ? { rank: null, decisionAt: null } : {}),
});
const WEEKS_OTHERS: readonly CalendarBookingEntry[] = [
  beside(1, "Guild of Bakers dinner", HALL, "ink", "2027-03-11", "17:00", "23:00", 140), beside(2, "Kelvin Choir rehearsal", SALOON, "ink", "2027-03-12", "18:00", "21:30", 60),
  beside(3, "Murray christening", SALOON, "ink", SATURDAY, "11:00", "16:00", 70), beside(4, "Craft fair", HALL, "hold", "2027-03-14", "10:00", "17:00", 200),
];
const saved = (day: string): Booking => {
  const { entryType: _type, ownerName: _owner, clientName: _client, guestCount: _guests, ...row } = booked(day);
  return { ...row, venueId: VENUE, notes: null, createdBy: STAFF, enquiryId: ENQUIRY, createdAt: "2027-01-20T10:00:00.000Z", updatedAt: NOW };
};

const proposal = (over: Readonly<Record<string, unknown>> = {}): Readonly<Record<string, unknown>> => ({
  id: PROPOSAL, venueId: VENUE, opportunityId: DEAL, enquiryId: ENQUIRY, configurationId: null, title: "A spring wedding", status: "sent", currentVersion: 1, sentVersion: 1,
  shareCode: null, sentAt: "2027-02-02T10:00:00.000Z", createdBy: STAFF, createdAt: "2027-02-01T09:00:00.000Z", updatedAt: "2027-02-02T10:00:00.000Z", deletedAt: null,
  dealTitle: "Grant wedding, spring", clientName: "Ailsa Grant", eventDate: FRIDAY, guestCount: 120, eventType: "wedding", latestTotalMinor: 1_240_000, latestCurrency: "GBP",
  linkOpenedAt: null, lastSentAt: "2027-02-02T10:00:00.000Z", hasLink: true, linkOpen: true, outOfDate: mark(), deposit: null, agreement: null, ...over,
});
const OTHER = proposal({ id: ACCEPTED, title: "Guild dinner", dealTitle: "Guild dinner", clientName: "Iain Robertson", eventDate: "2027-04-22", eventType: "dinner", outOfDate: null });

const enquiry = {
  id: ENQUIRY, venueId: VENUE, spaceId: HALL, configurationId: null, userId: null, guestEmail: "ailsa@example.test", guestPhone: "0141 496 0101", guestName: "Ailsa Grant", state: "approved",
  name: "Ailsa Grant", email: "ailsa@example.test", preferredDate: SATURDAY, eventType: "wedding", estimatedGuests: 120, message: "A wedding in the spring, with a ceilidh.", source: "website",
  roomChosen: true, createdAt: "2027-01-20T10:00:00.000Z", updatedAt: "2027-01-22T10:00:00.000Z",
};
const deal = {
  id: DEAL, venueId: VENUE, clientAccountId: null, primaryContactId: null, sourceEnquiryId: ENQUIRY, ownerUserId: STAFF, title: "Grant wedding, spring", stage: "proposal_sent", eventType: "wedding",
  preferredDate: SATURDAY, guestCount: 120, estimatedValueMinor: 1_240_000, currency: "GBP", nextAction: "Chase their answer on the proposal", nextActionDueAt: "2027-02-11T11:00:00.000Z",
  createdAt: "2027-01-21T09:00:00.000Z", updatedAt: "2027-02-02T10:00:00.000Z", closedAt: null, deletedAt: null, contactName: "Ailsa Grant",
};

async function stand(page: Page, width: number, given: Partial<House> = {}): Promise<House> {
  const house: House = { left: LEFT, bring: DONE, day: SATURDAY, twoDays: false, others: [], proposals: [proposal(), OTHER], ...given };
  await page.setViewportSize({ width, height: width < 760 ? 844 : 900 });
  await page.clock.setFixedTime(new Date(NOW));
  await page.addInitScript(({ venueId, staff }) => {
    Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
    Object.defineProperty(window, "__OMNITWIN_SEED_USER__", { value: { id: staff, email: "morag@venue.test", role: "staff", platformRole: "none", venueId, name: "Morag Reid" }, writable: false });
    window.localStorage.setItem(`venviewer:diary-welcome-seen:${staff}`, "1");
  }, { venueId: VENUE, staff: STAFF });
  await page.route(`${API}/**`, async (route: Route): Promise<void> => {
    if (repliesAnswered(route)) return;
    const request = route.request(), url = new URL(request.url()), { pathname } = url;
    const data = (value: unknown, status = 200): Promise<void> => json(route, status, { data: value });
    if (request.method() === "POST" && pathname === `/bookings/${GRANT}/bring-along`) {
      const { bring } = house;
      if (bring === "waits") return undefined;
      if (bring === "cut off") return route.abort("connectionreset");
      if ("brought" in bring) {
        house.proposals = house.proposals.map((row) => row["id"] === PROPOSAL ? { ...row, outOfDate: mark() } : row);
        return data(bring);
      }
      return json(route, bring[0], { code: bring[1], error: "Refused.", details: bring[2] });
    }
    const one = house.proposals.find((row) => pathname === `/proposals/${String(row["id"])}` || pathname.startsWith(`/proposals/${String(row["id"])}/`));
    if (one !== undefined) {
      const rest = pathname.slice(`/proposals/${String(one["id"])}`.length);
      if (rest === "") return data(one);
      if (rest === "/transition") {
        const now = { ...one, status: (request.postDataJSON() as { status: string }).status };
        house.proposals = house.proposals.map((row) => row["id"] === one["id"] ? now : row);
        return data(now);
      }
      const facts = { eventDate: one["eventDate"], guestCount: 120, occasion: "wedding", roomName: "Grand Hall", roomSlug: "grand-hall" };
      if (rest === "/versions/latest") {
        return data({
          id: id(90), proposalId: one["id"], version: 1, sourceHash: "a".repeat(64), createdBy: STAFF, createdAt: "2027-02-01T10:00:00.000Z",
          payload: {
            schemaVersion: "venviewer.proposal-version.v1", title: one["title"], clientMessage: "The Grand Hall from noon, with dinner at five.", configurationId: null, layoutRevision: null, capacityNote: null,
            quote: { quoteId: null, currency: "GBP", subtotalMinor: 1_240_000, totalMinor: 1_240_000, lineItems: [{ description: "Grand Hall hire", quantity: 1, unitAmountMinor: 1_240_000, lineTotalMinor: 1_240_000 }] },
          },
        });
      }
      if (rest === "/versions/next") return data({ basedOn: 1, layout: "none", facts: { saved: { ...facts, eventDate: SATURDAY }, now: facts }, basis: "0".repeat(64) });
      if (rest === "/history" || rest === "/comments") return data([]);
      return json(route, 404, { error: "Not found", code: "NOT_FOUND" });
    }
    switch (pathname) {
      case "/calendar": {
        const from = url.searchParams.get("from") ?? "", to = url.searchParams.get("to") ?? "";
        const row = booked(house.day, house.twoDays ? FRIDAY : house.day);
        return data({
          venueId: VENUE, range: { from, to },
          rooms: [{ id: HALL, name: "Grand Hall", slug: "grand-hall", sortOrder: 0 }, { id: SALOON, name: "Saloon", slug: "saloon", sortOrder: 1 }],
          entries: [row, ...house.others].filter((entry) => Date.parse(entry.startsAt) < Date.parse(to) && Date.parse(entry.endsAt) > Date.parse(from)),
          conflicts: { conflicts: [], checks: { inkDoubleBook: { status: "checked" }, holdOverlap: { status: "checked" }, turnaround: { status: "checked", uncoveredPairCount: 0, detail: "Every gap is covered." } } },
        });
      }
      case "/proposals/desk": return json(route, 200, {
        data: house.proposals, meta: { total: house.proposals.length, limit: 50, offset: 0 }, depositsToCome: 0, agreementsUnsigned: 0,
        statusCounts: house.proposals.reduce<Record<string, number>>((counts, row) => ({ ...counts, [String(row["status"])]: (counts[String(row["status"])] ?? 0) + 1 }), {}),
      });
      case "/crm/pipeline": return data({
        opportunities: [deal], todayTasks: [], stageCounts: { proposal_sent: 1 }, stageValues: { proposal_sent: 1_240_000 }, due: { overdue: 0, today: 0 }, pipelineValueMinor: 1_240_000, currency: "GBP",
        page: { total: 1, limit: 50, offset: 0, taskTotal: 0, taskLimit: 50, taskOffset: 0 },
      });
      case `/opportunities/${DEAL}`: return data({ opportunity: deal, activities: [], tasks: [], proposals: house.proposals, history: [], contact: null, room: "Grand Hall", latestQuote: null });
      case "/enquiries": return json(route, 200, { data: [enquiry], meta: { total: 1, limit: 20, offset: 0, order: "created_desc" } });
      case `/enquiries/${ENQUIRY}`: return data(enquiry);
      case `/enquiries/${ENQUIRY}/history`: return data([]);
      case `/enquiries/${ENQUIRY}/out-of-date`: return data(house.proposals.filter((row) => row["outOfDate"] !== null).map((row) => ({ id: row["id"], title: row["title"], outOfDate: row["outOfDate"] })));
      case "/bookings": return data([saved(FRIDAY)]);
      case "/notifications/unread-count": return data({ unread: 0 });
      case "/notifications": case `/venues/${VENUE}/spaces`: case `/venues/${VENUE}/pricing`: case `/venues/${VENUE}/proposal-templates`: return data([]);
      case "/ai/status": return data({ configured: false, provider: null, model: null, disabledReason: null });
      case `/venues/${VENUE}`: return data(VENUE_ROW);
      case "/venues": return data([VENUE_ROW]);
      default: return json(route, 404, { error: `Not mocked: ${pathname}`, code: "NOT_FOUND" });
    }
  });
  await page.routeWebSocket(`${API.replace(/^http/u, "ws")}/ws/diary`, (ws) => {
    ws.onMessage((raw) => {
      const message = JSON.parse(String(raw)) as { type: string; command?: { kind: string; commandId: string } };
      if (message.type === "auth") ws.send(JSON.stringify({ type: "hello", venueId: VENUE, presence: [{ userId: STAFF, name: "Morag Reid", role: "staff" }] }));
      else if (message.type === "diary.command" && message.command?.kind === "booking.update") {
        if (!house.twoDays) house.day = house.day === SATURDAY ? FRIDAY : SATURDAY;
        ws.send(JSON.stringify({ type: "diary.ack", commandId: message.command.commandId, outcome: "applied", replay: false, status: 200, booking: saved(house.day), leftBehind: house.left }));
      }
    });
  });
  return house;
}

/** The picture as the person has it, the whole of what it is about, and what is wrong with either. */
async function look(page: Page, name: string, width: number, scope: string, keyboard = true): Promise<void> {
  const what = `${name} at ${String(width)}`;
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: `${OUT}/${name}-${String(width)}-seen.png` });
  const read = page.locator(scope).first();
  await read.screenshot({ path: `${OUT}/${name}-${String(width)}.png` });
  const low = await read.locator("a:visible, button:visible, select:visible").evaluateAll((all) => all
    .map((one) => [(one.getAttribute("aria-label") ?? one.textContent ?? "").slice(0, 60), Math.round(one.getBoundingClientRect().height * 10) / 10] as const)
    .filter(([, height]) => height > 1 && height < 44).map(([words, height]) => `${words}: ${String(height)} px`));
  expect.soft(low, `${what}: presses lower than a finger`).toEqual([]);
  expect.soft(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), `${what}: wider than the screen by`).toBeLessThanOrEqual(0);
  // A press that is off while another is on its way is told by its look; WCAG asks no contrast of it.
  const off = await read.locator("button:disabled, button[aria-disabled=true]").evaluateAll((all) => all.map((one) => `"${(one.textContent ?? "").trim()}"`));
  expect.soft((await unreadableText(page, scope, what)).filter((line) => !off.some((words) => line.includes(words)))).toEqual([]);
  // On a phone the Diary draws one day, and a booking moved off it leaves with the keyboard's place, as before this change.
  if (keyboard && !(width < 760 && scope === NOTICE)) expect.soft(await page.evaluate(() => document.activeElement?.tagName ?? "nothing"), `${what}: the keyboard`).not.toBe("BODY");
}

const NOTICE = "[data-testid=diary-left-behind]", DAY = "[data-testid=made-for-another-day]";

/** Moves the wedding with the keyboard, as somebody who cannot drag does. */
async function move(page: Page, width: number): Promise<void> {
  await page.goto(width < 760 ? `/diary?view=day&date=${SATURDAY}` : `/diary?view=week&date=${FRIDAY}`);
  await expect(page.getByRole("heading", { level: 1, name: "The Diary" })).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(".diary-live.is-connected")).toBeVisible({ timeout: 15_000 });
  const timeline = page.getByRole("button", { name: "Timeline" });
  if (await timeline.isVisible()) await timeline.click();
  const block = page.getByRole("button", { name: /^Grant wedding — /u }).first();
  await block.focus();
  for (const key of ["Space", "ArrowLeft", "Space"]) await page.keyboard.press(key);
}

// For the owner's page: the week with its other bookings, set so that the day it came to and the day it left stand side by side.
test("the whole Diary after a move", async ({ page }) => {
  test.setTimeout(240_000);
  await stand(page, 1440, { others: WEEKS_OTHERS });
  await move(page, 1440);
  await expect(page.locator(NOTICE)).toBeVisible();
  const block = page.getByRole("button", { name: /^Grant wedding — /u }).first();
  await block.evaluate((one) => {
    let box = one.parentElement;
    while (box !== null && box.scrollWidth <= box.clientWidth + 4) box = box.parentElement;
    if (box !== null) box.scrollLeft += one.getBoundingClientRect().left - box.getBoundingClientRect().left - 420;
  });
  await page.waitForTimeout(600);
  await expect(block).toBeInViewport();
  await look(page, "diary-whole-week", 1440, NOTICE);
});

for (const width of WIDTHS) {
  test(`the Diary's notice at ${String(width)}`, async ({ context }) => {
    test.setTimeout(420_000);
    const scene = async (name: string, given: Partial<House>, act?: (page: Page, house: House) => Promise<void>, scope = NOTICE): Promise<void> => {
      const page = await context.newPage();
      const house = await stand(page, width, given);
      await move(page, width);
      await expect(page.locator(NOTICE)).toBeVisible();
      await act?.(page, house);
      await look(page, name, width, scope);
      await page.close();
    };
    const press = (page: Page): Promise<void> => page.locator(NOTICE).getByRole("button", { name: /^Bring / }).click();
    await scene("diary-one-left", { left: ONE });
    await scene("diary-two-left", { left: TWO });
    await scene("diary-three-left", {}, async (page) => {
      // Heard once, whole.
      await expect(page.getByTestId("diary-left-behind-said")).toHaveText(
        "Grant wedding. Now on Friday 12 March. Still on Saturday 13 March: the enquiry, the deal, and the proposal Ailsa Grant has (sent 2 February).");
      await expect(page.locator(".diary-toast")).toHaveCount(0);
    });
    await scene("diary-more-left", { left: MANY });
    await scene("diary-client-reads-the-deal", { left: OLD });
    await scene("diary-bringing", { bring: "waits" }, async (page) => { await press(page); await expect(page.getByRole("button", { name: "Bringing the enquiry and the deal to 12 March" })).toBeVisible(); });
    await scene("diary-brought", {}, async (page) => { await press(page); await expect(page.locator(NOTICE)).toContainText("The enquiry and the deal are now on Friday 12 March."); });
    await scene("diary-half-brought", { bring: HALF }, async (page) => { await press(page); await expect(page.locator(NOTICE)).toContainText("The deal was left as it is: its date has been changed to Saturday 20 March since."); });
    await scene("diary-no-answer", { bring: "cut off" }, async (page) => { await press(page); await expect(page.locator(NOTICE)).toContainText("No answer came back", { timeout: 60_000 }); });
    await scene("diary-refused", { bring: [500, "INTERNAL"] }, async (page) => { await press(page); await expect(page.locator(".diary-left-failure")).toBeVisible({ timeout: 60_000 }); });
    await scene("diary-moved-again", { bring: [409, "BOOKING_MOVED_AGAIN", FRIDAY_REFUSED] }, async (page) => {
      await press(page);
      await expect(page.locator(NOTICE)).toContainText("This booking has been moved again and is now on Thursday 11 March, so nothing was changed.");
    });
    await scene("diary-all-brought", { left: TWO }, async (page) => {
      await press(page);
      await expect(page.locator(NOTICE)).toHaveCount(0);
      await expect(page.locator(".diary-toast")).toContainText("The enquiry and the deal are now on Friday 12 March.");
    }, ".diary-notices");
    const RIGHT = "It is right as it is";
    await scene("diary-which-day", { left: DAY_ON, twoDays: true }, async (page) => {
      await expect(page.locator(NOTICE).getByRole("heading")).toHaveText("Now from Saturday 13 to Sunday 14 March");
      await expect(page.getByRole("group", { name: "Which day is it now?" }).getByRole("button")).toHaveText(["Sunday 14 March", RIGHT]);
      await expect(page.getByTestId("diary-left-behind-said")).toContainText("Which day is it now?");
    });
    await scene("diary-which-day-a-week-on", { left: { ...real(ANSWERS.weekOn), showing: OLD.showing }, twoDays: true }, async (page) => {
      await expect(page.getByRole("group", { name: "Which day is it now?" }).getByRole("button")).toHaveText(["Saturday 20 March", "Sunday 21 March"]);
    });
    await scene("diary-which-day-pressed", { left: DAY_ON, twoDays: true, bring: "waits" }, async (page) => {
      await page.getByRole("button", { name: "Sunday 14 March" }).click();
      await expect(page.getByRole("button", { name: "Bringing the enquiry and the deal to 14 March" })).toBeVisible();
    });
    await scene("diary-which-day-brought", { left: DAY_ON, twoDays: true }, async (page) => {
      await page.getByRole("button", { name: "Sunday 14 March" }).click();
      await expect(page.locator(NOTICE)).toContainText("Made for Saturday 13 March. Its deal now says Sunday 14 March.");
    });
    await scene("diary-right-as-it-is", { left: DAY_ON, twoDays: true }, async (page) => {
      await page.getByRole("button", { name: RIGHT }).click();
      await expect(page.locator(NOTICE)).toHaveCount(0);
      await expect(page.locator(".diary-toast")).toContainText("The enquiry and the deal stay on Saturday 13 March.");
    }, ".diary-notices");
    await scene("diary-five-days", { left: real(ANSWERS.fiveDaysOn), twoDays: true }, async (page) => {
      await expect(page.getByRole("combobox", { name: "Which day is it now?" })).toHaveValue("");
    });
    await scene("diary-five-days-picked", { left: real(ANSWERS.fiveDaysOn), twoDays: true }, async (page) => {
      await page.getByRole("combobox", { name: "Which day is it now?" }).selectOption("2027-03-11");
      await expect(page.getByRole("button", { name: "Bring the enquiry and the deal to 11 March" })).toBeVisible();
    });
    await scene("diary-two-days-undone", { left: DAY_ON, twoDays: true }, async (page, house) => {
      // What the API answers to the Undo names all three again; the page names none.
      house.left = real(ANSWERS.dayOnUndone);
      await page.locator(NOTICE).getByRole("button", { name: "Undo" }).click();
      await expect(page.locator(NOTICE)).toHaveCount(0);
      await expect(page.locator(".diary-toast")).toContainText("Move undone.");
    }, ".diary-notices");
    await scene("diary-undone", { left: LEFT }, async (page, house) => {
      house.left = null;
      await page.locator(NOTICE).getByRole("button", { name: "Undo" }).click();
      await expect(page.locator(NOTICE)).toHaveCount(0);
      await expect(page.locator(".diary-toast")).toBeVisible();
    }, ".diary-notices");
  });

  test(`the mark on the proposals desk at ${String(width)}`, async ({ context }) => {
    test.setTimeout(300_000);
    const list = await context.newPage();
    await stand(list, width);
    await list.goto("/dashboard?view=proposals");
    await expect(list.getByTestId("out-of-date-mark").first()).toBeVisible({ timeout: 30_000 });
    await look(list, "desk-row", width, `[data-testid=proposal-row-${PROPOSAL}]`, false);
    await list.close();
    const scene = async (name: string, over: Readonly<Record<string, unknown>>, act?: (page: Page) => Promise<void>, given: Partial<House> = {}, scope = DAY): Promise<void> => {
      const page = await context.newPage();
      await stand(page, width, { proposals: [proposal(over), OTHER], ...given });
      await page.goto(`/dashboard?view=proposals&proposal=${PROPOSAL}`);
      await expect(page.locator(DAY)).toBeVisible({ timeout: 30_000 });
      await act?.(page);
      await page.locator(DAY).scrollIntoViewIfNeeded();
      await look(page, name, width, scope);
      await page.close();
    };
    const bring = (page: Page) => page.getByTestId("bring-record").getByRole("button");
    await scene("proposal-sent", {});
    await scene("proposal-which-day", { eventDate: SATURDAY, outOfDate: mark({ ...STILL, heldOn: [WEEK], readsIt: true }) }, async (page) => {
      await expect(page.getByRole("group", { name: "Which day is it now?" }).getByRole("button")).toHaveText(["Friday 19 March", "Saturday 20 March"]);
    });
    await scene("proposal-five-days", { eventDate: SATURDAY, outOfDate: mark({ ...STILL, heldOn: [days("2027-03-15", "2027-03-19")] }) }, async (page) => {
      await page.getByRole("combobox", { name: "Which day is it now?" }).selectOption("2027-03-17");
      await expect(page.getByRole("button", { name: "Bring the deal to 17 March" })).toBeVisible();
    });
    // Everything was brought along to the other day of the two: the hall is held on both, and the mark says what its deal says.
    await scene("proposal-deal-on-the-other-day", { eventDate: "2027-03-14", outOfDate: mark({ heldOn: [days(SATURDAY, "2027-03-14")], takesFrom: { record: "deal", id: DEAL, day: "2027-03-14" } }) }, async (page) => {
      await expect(page.getByTestId("out-of-date-mark").last()).toHaveText("Made for Saturday 13 March. Its deal now says Sunday 14 March.");
    });
    await scene("proposal-asks-first", {}, async (page) => { await page.getByTestId("write-new-version").click(); await expect(page.getByTestId("new-version-confirm")).toBeVisible(); });
    await scene("proposal-started", {}, async (page) => {
      await page.getByTestId("write-new-version").click();
      await page.getByTestId("new-version-start").click();
      await expect(page.getByTestId("composer-start")).toBeFocused();
    });
    await scene("proposal-deal-still-old", { eventDate: SATURDAY, outOfDate: mark({ ...STILL, readsIt: true }) });
    await scene("proposal-bringing", { eventDate: SATURDAY, outOfDate: mark(STILL) }, async (page) => { await bring(page).click(); await expect(bring(page)).toHaveAttribute("aria-busy", "true"); }, { bring: "waits" });
    await scene("proposal-deal-brought", { eventDate: SATURDAY, outOfDate: mark(STILL) }, async (page) => { await bring(page).click(); await expect(page.getByTestId("dates-brought")).toHaveText("The deal is now on Friday 12 March."); }, { bring: { ...DONE, brought: { enquiryIds: [], dealIds: [DEAL] } } });
    await scene("proposal-no-answer", { eventDate: SATURDAY, outOfDate: mark(STILL) }, async (page) => { await bring(page).click(); await expect(page.locator(DAY).getByRole("alert")).toBeVisible({ timeout: 60_000 }); }, { bring: "cut off" });
    await scene("proposal-written-not-sent", { status: "changes_requested", currentVersion: 2 });
    await scene("proposal-accepted", { status: "accepted", outOfDate: mark(STILL) });
    await scene("proposal-several-days", { outOfDate: mark({ heldOn: [days(FRIDAY), days("2027-03-20"), days("2027-03-27"), days("2027-04-03")], bookingId: null }) });
  });

  test(`the mark on the deal and the enquiry at ${String(width)}`, async ({ context }) => {
    test.setTimeout(120_000);
    const pipeline = await context.newPage();
    await stand(pipeline, width);
    await pipeline.goto(`/dashboard?view=pipeline&opportunity=${DEAL}`);
    await expect(pipeline.getByTestId("out-of-date-mark")).toBeVisible({ timeout: 30_000 });
    await pipeline.getByTestId("out-of-date-mark").scrollIntoViewIfNeeded();
    await look(pipeline, "deal", width, ".cl-item:has([data-testid=out-of-date-mark])");
    await pipeline.close();
    const inbox = await context.newPage();
    await stand(inbox, width);
    await inbox.goto("/dashboard?view=enquiries");
    await inbox.getByRole("button", { name: /^Ailsa Grant,/u }).click();
    await expect(inbox.getByTestId("enquiry-out-of-date")).toBeVisible({ timeout: 30_000 });
    await inbox.getByTestId("enquiry-out-of-date").scrollIntoViewIfNeeded();
    await look(inbox, "enquiry", width, "[data-testid=enquiry-out-of-date]");
    await inbox.close();
  });
}
