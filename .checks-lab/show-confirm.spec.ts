import { expect, test, type Page } from "@playwright/test";
import type {
  Booking, BookingReadiness, CalendarBookingEntry, CalendarResponse, ConfirmBasis, ConfirmRule, ConfirmRuleStanding, JoinOption, JoinOptions, ReadyToConfirm,
} from "@omnitwin/types";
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

// Pictures of confirming by the venue's rule (T-1116), at phone and desktop size: the first screen with one, three and
// none ready, after the press, and with a press nobody answered; the Diary's drawer with something missing, with an
// exception and confirmed; the board that says what is ready; and Venue settings. Put beside the browser stories
// (packages/web/e2e/) to run; LAB_OUT names the folder. Every name is made up.
const OUT = process.env.LAB_OUT ?? "test-results";
const API = "http://localhost:3001";
const id = (n: number): string => `00000000-0000-4000-8000-${String(930_000 + n).padStart(12, "0")}`;
const [VENUE, HALL, SALOON, WEDDING, DINNER, CEILIDH, PROPOSAL, OWNER] = [id(1), id(2), id(3), id(4), id(5), id(6), id(7), id(8)];
const NOW = "2026-12-27T10:00:00.000Z";
const OWN_EVENT = id(9);
const ROOMS = [{ id: HALL, name: "Grand Hall", slug: "grand-hall", sortOrder: 0 }, { id: SALOON, name: "Saloon", slug: "saloon", sortOrder: 1 }];

const RULE: ConfirmRule = { needsAccepted: true, needsSigned: true, needsDeposit: true, allowsException: false };
const WITH_REASON: ConfirmRule = { ...RULE, allowsException: true };
const FULL: ConfirmBasis = {
  accepted: { state: "met", proposalId: PROPOSAL, version: 3, at: "2026-12-10T10:00:00.000Z" },
  signed: { state: "met", agreementId: id(21), version: 1, at: "2026-12-12T10:00:00.000Z" },
  deposit: { state: "met", requestId: id(22), stands: "paid", cameBy: "written_down", amountMinor: 50_000, onRecordMinor: 50_000, currency: "GBP" },
};
const PART: ConfirmBasis = {
  ...FULL, signed: { ...FULL.signed, state: "missing", at: null },
  deposit: { ...FULL.deposit, state: "missing", stands: "requested", cameBy: null, onRecordMinor: 20_000 },
};

function booking(over: Partial<Booking>): Booking {
  return {
    id: WEDDING, venueId: VENUE, spaceId: HALL, eventId: null, kind: "hold", status: "active", state: "hold", title: "MacLeod wedding", eventType: "wedding",
    startsAt: "2027-01-30T15:00:00.000Z", endsAt: "2027-01-31T00:30:00.000Z", rank: 1, jointFlag: false, decisionAt: "2027-01-08T12:00:00.000Z", ownerUserId: OWNER,
    nextAction: "Ring Fiona about the band", nextActionDueAt: "2026-12-29T10:00:00.000Z", seriesId: null, notes: null, createdBy: null, enquiryId: null,
    createdAt: "2026-12-01T09:00:00.000Z", updatedAt: "2026-12-12T10:00:00.000Z", ...over,
  };
}
const FIRST = booking({});
const OTHERS = [
  booking({ id: DINNER, spaceId: SALOON, title: "Guild dinner", eventType: "dinner", startsAt: "2027-01-29T18:00:00.000Z", endsAt: "2027-01-29T22:00:00.000Z" }),
  booking({ id: CEILIDH, title: "Baird ceilidh", eventType: "ceilidh", startsAt: "2027-02-12T19:00:00.000Z", endsAt: "2027-02-13T00:00:00.000Z", rank: 2 }),
];
function entryOf(one: Booking): CalendarBookingEntry {
  const { id: bookingId, spaceId, kind, status, state, title, eventType, startsAt, endsAt, rank, jointFlag, decisionAt, ownerUserId, nextAction, nextActionDueAt, eventId, seriesId } = one;
  return { entryType: "booking", id: bookingId, spaceId, kind, status, state, title, eventType, startsAt, endsAt, rank, jointFlag, decisionAt, ownerUserId, nextAction, nextActionDueAt,
    eventId, seriesId, clientName: eventId === OWN_EVENT ? null : "Fiona MacLeod", ownerName: "Rob Hay" };
}
function readiness(over: Partial<BookingReadiness> = {}): BookingReadiness {
  return { bookingId: WEDDING, rule: RULE, ready: true, basis: FULL, unknown: null, proposalId: PROPOSAL, alsoHeldBy: ["Morag Kerr"], confirmations: [], ...over };
}
const CONFIRMED = readiness({ ready: false, confirmations: [{
  id: id(31), confirmedBy: "Moira Brown", confirmedAt: "2026-12-27T09:58:00.000Z", rule: RULE, basis: FULL, exceptionReason: null, exception: false, reasonRemoved: false, told: 1,
}] });
const BY_EXCEPTION = readiness({ ready: false, rule: WITH_REASON, basis: PART, confirmations: [{
  id: id(32), confirmedBy: "Moira Brown", confirmedAt: "2026-12-27T09:58:00.000Z", rule: WITH_REASON, basis: PART,
  exceptionReason: "The signed copy is on paper in the office, and the rest of the deposit comes on Monday.", exception: true, reasonRemoved: false, told: 2,
}] });

/** What nobody can say yet: the booking stands on an event of its own, or on one whose proposal is for another day. */
const NOT_KNOWN: ConfirmBasis = {
  accepted: { state: "not_known", proposalId: null, version: null, at: null },
  signed: { state: "not_known", agreementId: null, version: null, at: null },
  deposit: { state: "not_known", requestId: null, stands: null, cameBy: null, amountMinor: null, onRecordMinor: null, currency: null },
};
const NOBODYS = readiness({ ready: false, basis: NOT_KNOWN, unknown: "no_proposal", proposalId: null });
const ANOTHER_DAY = readiness({ ready: false, basis: NOT_KNOWN, unknown: "other_day", days: { proposal: "2027-01-09", from: "2027-01-30", to: "2027-01-30" } });
const option = (n: number, over: Partial<JoinOption>): JoinOption =>
  ({ kind: "enquiry", id: id(60 + n), eventId: id(70 + n), name: "Fiona MacLeod", eventType: "wedding", guests: 120, day: "2027-01-30", ...over });
const SAME_DAY: JoinOptions = { from: "2027-01-30", to: "2027-01-30", more: false,
  options: [option(1, { kind: "proposal" }), option(2, { name: "The Incorporation of Hammermen of Glasgow", eventType: "dinner", guests: 180 }), option(3, { name: null, eventType: null, guests: null })] };
const BY_NAME: JoinOptions = { ...SAME_DAY, options: [option(4, { kind: "proposal", day: "2027-01-09" }), option(5, { name: "Rory MacLeod", eventType: "ceilidh", guests: 90, day: null })] };

const ENQUIRIES: readonly Enquiry[] = ["Elaine Fraser", "Hamish Baird", "Catriona Muir"].map((name, n): Enquiry => ({
  id: id(41 + n), venueId: VENUE, spaceId: HALL, configurationId: null, userId: null, guestEmail: `guest${String(n)}@look.example.test`, guestPhone: null, guestName: null,
  state: "submitted", name, email: `guest${String(n)}@look.example.test`, preferredDate: "2027-05-14", eventType: "wedding", estimatedGuests: 120 - n * 20,
  message: "We loved the Grand Hall. Is the date free?", source: "website", roomChosen: true, createdAt: "2026-12-26T09:00:00.000Z", updatedAt: "2026-12-26T09:00:00.000Z",
}));

interface House {
  readonly ready?: readonly Booking[];
  readonly reads?: BookingReadiness;
  readonly entries?: readonly Booking[];
  readonly standing?: ConfirmRuleStanding;
  readonly press?: "answers" | "lost" | "refuses";
  /** What the venue finds of a booking once it was joined. */
  readonly joined?: BookingReadiness;
  readonly role?: "staff" | "admin" | "manager";
  /** How long what is ready takes to be answered, so that it comes after the list. */
  readonly late?: number;
}

async function open(page: Page, house: House, address: string, width: number): Promise<void> {
  await page.setViewportSize({ width, height: width < 500 ? 844 : 900 });
  await page.clock.setFixedTime(new Date(NOW));
  await page.addInitScript(({ venueId, role }) => {
    Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
    // The Diary's guide was read before: it lies over the board the first time.
    window.localStorage.setItem("venviewer:diary-welcome-seen:00000000-0000-4000-8000-000000930091", "1");
    Object.defineProperty(window, "__OMNITWIN_SEED_USER__", {
      value: { id: "00000000-0000-4000-8000-000000930091", email: `${role}@look.example.test`, role, platformRole: "none", venueId, name: "Moira Brown" }, writable: false,
    });
  }, { venueId: VENUE, role: house.role ?? "staff" });
  const ready = house.ready ?? [], entries = house.entries ?? [FIRST, ...OTHERS];
  let confirmed = false, joined = false;
  await page.route(`${API}/**`, async (route) => {
    const request = route.request(), url = new URL(request.url()), { pathname } = url;
    const data = (value: unknown): Promise<void> => route.fulfill({ json: { data: value } });
    if (pathname === "/bookings/ready-to-confirm") {
      if (house.late !== undefined) await new Promise((done) => { setTimeout(done, house.late); });
      const left = confirmed ? ready.slice(1) : ready, [first] = left;
      const answer: ReadyToConfirm = { others: Math.max(0, left.length - 1), timeZone: "Europe/London",
        first: first === undefined ? null : { booking: first, roomName: first.spaceId === HALL ? "Grand Hall" : "Saloon", clientName: "Fiona MacLeod", readiness: readiness({ bookingId: first.id }) } };
      await data(answer);
    } else if (pathname.endsWith("/transition")) {
      if (house.press === "lost") await route.abort("connectionreset");
      else if (house.press === "refuses") await route.fulfill({ status: 409, json: { code: "CONFIRM_RULE_NOT_MET", details: readiness({ ready: false, basis: PART }),
        error: "Not confirmed: the agreement is not signed and the deposit is not received. This venue confirms a booking once its proposal is accepted, its agreement is signed and its deposit is received. Open the booking in the Diary to see what is on record." } });
      else { confirmed = true; await data({ ...FIRST, kind: "ink", state: "ink", rank: null, decisionAt: null }); }
    } else if (pathname.endsWith("/join-options")) await data(url.searchParams.has("q") ? BY_NAME : SAME_DAY);
    else if (request.method() === "PATCH" && pathname === `/bookings/${WEDDING}`) {
      if (house.press === "lost") await route.abort("connectionreset");
      else {
        const { eventId } = request.postDataJSON() as { readonly eventId: string | null };
        joined = eventId !== null && eventId !== OWN_EVENT;
        await data(booking({ eventId }));
      }
    } else if (pathname.endsWith("/readiness")) await data(confirmed ? CONFIRMED : joined ? house.joined ?? readiness() : house.reads ?? readiness());
    else if (pathname === "/calendar") {
      const answer: CalendarResponse = {
        venueId: VENUE, range: { from: url.searchParams.get("from") ?? NOW, to: url.searchParams.get("to") ?? NOW }, rooms: ROOMS, entries: entries.map(entryOf),
        conflicts: { conflicts: [], checks: { inkDoubleBook: { status: "checked" }, holdOverlap: { status: "checked" },
          turnaround: { status: "checked", uncoveredPairCount: 0, detail: "Every gap is covered by a turnaround rule." } } },
        readyToConfirm: { bookings: ready.map(entryOf), total: ready.length },
      };
      await data(answer);
    } else if (pathname === `/venues/${VENUE}/confirm-rule`) await data(house.standing ?? { rule: null, revision: 0, changedBy: null, changedAt: null });
    else if (pathname === `/venues/${VENUE}/turnaround-rules`) await data({ rules: [], rooms: [], eventTypes: [] });
    else if (pathname === `/venues/${VENUE}/forward-book`) await data({ rooms: [] });
    else if (pathname === `/venues/${VENUE}` || pathname === "/venues") {
      const venue = { id: VENUE, name: "Trades Hall Glasgow", slug: "trades-hall", address: "85 Glassford Street", logoUrl: null, brandColour: null,
        spaces: ROOMS.map((room) => ({ ...room, venueId: VENUE, widthM: "21", lengthM: "10.5", heightM: "7", floorPlanOutline: [] })) };
      await data(pathname === "/venues" ? [venue] : venue);
    } else if (pathname === "/enquiries") await route.fulfill({ json: { data: ENQUIRIES, meta: { total: ((({ submitted: 3, under_review: 2, approved: 14, rejected: 4, withdrawn: 1 }) as Record<string, number>)[url.searchParams.get("status") ?? ""] ?? 24), limit: 20, offset: 0, order: "created_desc" } } });
    else if (pathname === "/notifications/unread-count") await data({ unread: 0 });
    else if (pathname.startsWith("/notifications") || pathname === "/bookings") await data([]);
    else await route.fulfill({ status: 404, json: { error: `Not mocked: ${pathname}` } });
  });
  await page.goto(address);
}

/** The page as a person has it, the part this change made, and what is too faint, too small to press or too wide there. */
async function look(page: Page, name: string, width: number, part: string | null): Promise<void> {
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.evaluate(() => Promise.all(document.getAnimations()
    .filter((one) => one.effect?.getComputedTiming().endTime !== Infinity).map((one) => one.finished.catch(() => undefined))).then(() => undefined));
  if (part !== null) await page.locator(part).first().evaluate((element) => { element.scrollIntoView({ block: "nearest", behavior: "instant" }); });
  await page.screenshot({ path: `${OUT}/${name}-${String(width)}.png` });
  expect.soft(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${name} at ${String(width)}: nothing runs off the side`).toBeLessThanOrEqual(1);
  if (part === null) return;
  await page.locator(part).first().screenshot({ path: `${OUT}/${name}-${String(width)}-part.png` });
  expect.soft(await unreadableText(page, part, `${name} at ${String(width)}`)).toEqual([]);
  if (width < 600) {
    const small = await page.locator(`${part} button:visible, ${part} a:visible, ${part} label:has(input[type=checkbox]):visible`).evaluateAll((all) => all
      .map((one) => ({ what: (one.textContent ?? "").trim().slice(0, 40), height: Math.round(one.getBoundingClientRect().height) })).filter((one) => one.height < 44));
    if (small.length > 0) console.log(`SMALL ${name} ${JSON.stringify(small)}`);
  }
}

const place = ".ready-place";
const confirmIt = (page: Page) => page.getByRole("button", { name: "Confirm it", exact: true });

for (const width of [390, 1440]) {
  test.describe(`confirming by the venue's rule at ${String(width)}`, () => {
    for (const [name, ready] of [["one-ready", [FIRST]], ["three-ready", [FIRST, ...OTHERS]]] as const) {
      test(`the first screen: ${name}`, async ({ page }) => {
        await open(page, { ready }, "/dashboard", width);
        await expect(page.getByRole("region", { name: "Ready to confirm", exact: true })).toBeVisible({ timeout: 20_000 });
        await look(page, `first-${name}`, width, place);
await show(page, "confirm-first", width, null, 1000);
      });
    }

    test("the first screen: none ready", async ({ page }) => {
      await open(page, { ready: [] }, "/dashboard", width);
      await expect(page.getByRole("button", { name: /^Elaine Fraser,/u })).toBeVisible({ timeout: 20_000 });
      await expect(page.locator(".ready-block, .ready-late")).toHaveCount(0);
      await look(page, "first-none-ready", width, null);
    });

    for (const [name, press, said] of [
      ["confirmed", "answers", /has been told\. Nothing was released\.$/u], ["no-answer", "lost", /^No answer came/u], ["refused", "refuses", /^Not confirmed: the agreement/u],
    ] as const) {
      test(`the first screen after the press: ${name}`, async ({ page }) => {
        await open(page, { ready: [FIRST, ...OTHERS], press }, "/dashboard", width);
        await confirmIt(page).click({ timeout: 20_000 });
        await expect(page.locator(place).getByText(said)).toBeVisible();
        await look(page, `first-${name}`, width, place);
      });
    }

    for (const [name, house, wait] of [
      ["ready", {}, /^Ready to confirm\./u],
      ["something-missing", { reads: readiness({ ready: false, basis: PART }) }, /^Not ready\./u],
      ["ready-for-a-manager", { role: "manager" }, /^Ready to confirm\. Staff or an administrator/u],
      ["confirmed", { reads: CONFIRMED, entries: [booking({ kind: "ink", state: "ink", rank: null, decisionAt: null }), ...OTHERS] }, /^Confirmed by Moira Brown/u],
      ["confirmed-by-exception", { reads: BY_EXCEPTION, entries: [booking({ kind: "ink", state: "ink", rank: null, decisionAt: null }), ...OTHERS] }, /The reason given:/u],
    ] as const satisfies readonly (readonly [string, House, RegExp])[]) {
      test(`the drawer: ${name}`, async ({ page }) => {
        await open(page, { ready: [FIRST], ...house }, `/diary?goto=2027-01-30&booking=${WEDDING}`, width);
        const drawer = page.getByRole("dialog", { name: "Booking details" });
        await expect(drawer.getByText(wait)).toBeVisible({ timeout: 20_000 });
        await look(page, `drawer-${name}`, width, ".diary-confirm-facts");
      });
    }

    test("the drawer: the reason for an exception", async ({ page }) => {
      await open(page, { reads: readiness({ ready: false, rule: WITH_REASON, basis: PART }) }, `/diary?goto=2027-01-30&booking=${WEDDING}`, width);
      await page.getByRole("button", { name: "Confirm it…", exact: true }).click({ timeout: 20_000 });
      await expect(page.getByRole("group", { name: /all the same\?$/u })).toBeVisible();
      await look(page, "drawer-reason", width, ".diary-consequence");
await page.getByRole("group", { name: /all the same\?$/u }).getByRole("textbox").fill("Rang on Monday: the deposit comes on Friday.");
      await show(page, "confirm-reason", width, ".diary-consequence", 1000, "center", 1000);
    });

    test("the drawer: a proposal for another day, and a room closed then", async ({ page }) => {
      await open(page, { reads: ANOTHER_DAY }, `/diary?goto=2027-01-30&booking=${WEDDING}`, width);
      const drawer = page.getByRole("dialog", { name: "Booking details" });
      await expect(drawer.getByText(/9 January 2027/u).first()).toBeVisible({ timeout: 20_000 });
      await look(page, "drawer-another-day", width, ".diary-confirm-facts");
      await open(page, { reads: readiness({ closedFor: ["Floor being sanded"] }) }, `/diary?goto=2027-01-30&booking=${WEDDING}`, width);
      await expect(drawer.getByText(/Floor being sanded/u).first()).toBeVisible({ timeout: 20_000 });
      await look(page, "drawer-closed-room", width, ".diary-confirm-facts");
    });

    test("the drawer: whose booking it is", async ({ page }) => {
      const mine = booking({ eventId: OWN_EVENT });
      await open(page, { reads: NOBODYS, entries: [mine, ...OTHERS] }, `/diary?goto=2027-01-30&booking=${WEDDING}`, width);
      const drawer = page.getByRole("dialog", { name: "Booking details" }), join = drawer.getByRole("button", { name: "Join it to its enquiry", exact: true });
      await expect(join).toBeVisible({ timeout: 20_000 });
      await look(page, "join-a-offered", width, ".diary-confirm-facts");
      // Refused by what the drawer knows already: the words say "below", so the way stands below them.
      // It says that it is not ready (aria-disabled) and still answers a press, which Playwright alone would wait for.
      await confirmIt(page).click({ force: true });
      const refusal = drawer.getByRole("alert").filter({ hasText: "Not confirmed" });
      await expect(refusal).toBeVisible();
      const [words, way] = [await refusal.boundingBox(), await join.boundingBox()];
      expect.soft(words !== null && way !== null && words.y < way.y, "the way to join it stands below the words that say so").toBe(true);
      await look(page, "join-b-refused", width, null);
      await join.click();
      await expect(drawer.getByRole("list", { name: "For Saturday 30 January 2027" })).toBeVisible();
      await look(page, "join-c-same-day", width, ".diary-join");
await show(page, "confirm-whose", width, ".diary-join", 1000, "end");
      await drawer.getByRole("searchbox", { name: "Search the others by name" }).fill("MacLeod");
      await expect(drawer.getByText("2 found.")).toBeVisible();
      await look(page, "join-d-found", width, ".diary-join");
      await drawer.getByRole("button", { name: /^Fiona MacLeod/u }).first().click();
      await expect(drawer.getByRole("button", { name: "Undo", exact: true })).toBeVisible();
      await expect(drawer.getByText(/^Ready to confirm\./u)).toBeVisible();
      await look(page, "join-e-joined", width, ".diary-confirm-facts");
      await drawer.getByRole("button", { name: "Undo", exact: true }).click();
      await expect(drawer.getByText("Undone. This booking is as it was before.")).toBeVisible();
      await look(page, "join-f-undone", width, ".diary-confirm-facts");
    });

    test("the drawer: a join that nobody answered", async ({ page }) => {
      await open(page, { reads: NOBODYS, press: "lost", entries: [booking({ eventId: OWN_EVENT }), ...OTHERS] }, `/diary?goto=2027-01-30&booking=${WEDDING}`, width);
      const drawer = page.getByRole("dialog", { name: "Booking details" });
      await drawer.getByRole("button", { name: "Join it to its enquiry", exact: true }).click({ timeout: 20_000 });
      await drawer.getByRole("button", { name: /^Fiona MacLeod/u }).first().click();
      await expect(drawer.getByText(/^The Diary did not say whether this booking was joined/u)).toBeVisible({ timeout: 20_000 });
      await look(page, "join-g-no-answer", width, ".diary-confirm-facts");
    });

    test("the board and its list", async ({ page }) => {
      await open(page, { ready: [FIRST, ...OTHERS] }, "/diary?ready=1", width);
      await expect(page.getByRole("region", { name: "Ready to confirm", exact: true })).toBeVisible({ timeout: 20_000 });
      await look(page, "board-list", width, ".diary-ready");
      await open(page, { ready: [FIRST, ...OTHERS] }, "/diary?goto=2027-01-30", width);
      await expect(page.getByRole("button", { name: /^MacLeod wedding — .*Ready to confirm/u }).first()).toBeVisible({ timeout: 20_000 });
      await look(page, "board-marks", width, null);
    });

    for (const [name, standing] of [
      ["none", { rule: null, revision: 0, changedBy: null, changedAt: null }],
      ["set", { rule: WITH_REASON, revision: 2, changedBy: "Moira Brown", changedAt: "2026-12-12T10:00:00.000Z" }],
    ] as const satisfies readonly (readonly [string, ConfirmRuleStanding])[]) {
      test(`Venue settings: ${name}`, async ({ page }) => {
        await open(page, { standing, role: "admin" }, "/dashboard?view=settings", width);
        const act = page.getByRole("button", { name: standing.rule === null ? /^Set a rule/u : /^Change the rule/u });
        await expect(act).toBeVisible({ timeout: 20_000 });
        await look(page, `settings-${name}`, width, ".confirm-rule");
        await act.click();
        if (standing.rule === null) await page.getByRole("checkbox", { name: "The client has accepted the proposal" }).check();
        await look(page, `settings-${name}-open`, width, ".confirm-rule");
      });
    }
  });
}

// To a finger, an answer that comes after the list is one line that moves nothing.
test.describe("confirming by the venue's rule, by touch", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  test("the first screen: an answer that comes after the list", async ({ page }) => {
    await open(page, { ready: [FIRST, ...OTHERS], late: 4_000 }, "/dashboard", 390);
    await expect(page.getByRole("button", { name: /^Elaine Fraser,/u })).toBeVisible({ timeout: 20_000 });
    const line = page.getByRole("button", { name: "Show 3 bookings ready to confirm", exact: true });
    await expect(line).toBeVisible({ timeout: 20_000 });
    await look(page, "first-late-line", 390, ".ready-late");
    await line.tap();
    await expect(confirmIt(page)).toBeVisible();
    await look(page, "first-late-opened", 390, place);
  });
});
