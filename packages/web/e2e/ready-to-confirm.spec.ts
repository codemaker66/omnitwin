import { expect, test, type Locator, type Page, type Request } from "@playwright/test";
import type { Booking, BookingReadiness, CalendarResponse, ConfirmBasis, ConfirmRule, ConfirmRuleStanding, ReadyToConfirm } from "@omnitwin/types";
import type { Enquiry } from "../src/api/enquiries.js";
import { unreadableText } from "./support/readability.js";

// ---------------------------------------------------------------------------
// E2E: "Ready to confirm" above the Enquiries list when the day is not kind
// (T-1116).
//
// What is ready to confirm is read beside the list and can come after it, when
// somebody's finger or mouse is already on an enquiry: nothing on the page may
// move then. On a phone the answer to the press never comes either, and they go
// to an enquiry and back: the press is still there, still says that nobody can
// tell yet, and goes again under the key it went under first. The API is
// emulated as it serves the desk; the journeys walk the same press against the
// real one.
//
// The Diary's booking details say what is on record under the next step. The
// list grows with what is missing, and the form below it has to make room.
// ---------------------------------------------------------------------------

const API = "http://localhost:3001";
const id = (n: number): string => `00000000-0000-4000-8000-${String(840_000 + n).padStart(12, "0")}`;
const [VENUE_ID, HALL_ID, SALOON_ID, WEDDING_ID, DINNER_ID, PROPOSAL_ID, ENQUIRY_ID] = [id(1), id(2), id(3), id(4), id(5), id(6), id(7)];

const EARLIER: Enquiry = {
  id: ENQUIRY_ID, venueId: VENUE_ID, spaceId: HALL_ID, configurationId: null, userId: null,
  guestEmail: "elaine@ready.example.test", guestPhone: null, guestName: null, state: "submitted", name: "Elaine Fraser",
  email: "elaine@ready.example.test", preferredDate: "2027-05-14", eventType: "wedding", estimatedGuests: 120, message: null,
  source: "website", roomChosen: true, createdAt: "2026-12-20T09:00:00.000Z", updatedAt: "2026-12-20T09:00:00.000Z",
};
const RULE: ConfirmRule = { needsAccepted: true, needsSigned: true, needsDeposit: true, allowsException: false };
const BASIS: ConfirmBasis = {
  accepted: { state: "met", proposalId: PROPOSAL_ID, version: 3, at: "2026-12-10T10:00:00.000Z" },
  signed: { state: "met", agreementId: id(8), version: 1, at: "2026-12-12T10:00:00.000Z" },
  deposit: { state: "met", requestId: id(9), stands: "paid", cameBy: "written_down", amountMinor: 50_000, onRecordMinor: 50_000, currency: "GBP" },
};
function booking(over: Partial<Booking>): Booking {
  return {
    id: WEDDING_ID, venueId: VENUE_ID, spaceId: HALL_ID, eventId: null, kind: "hold", status: "active", state: "hold", title: "MacLeod wedding", eventType: "wedding",
    startsAt: "2027-06-12T15:00:00.000Z", endsAt: "2027-06-12T22:00:00.000Z", rank: 1, jointFlag: false, decisionAt: "2027-01-10T11:00:00.000Z", ownerUserId: null,
    nextAction: null, nextActionDueAt: null, seriesId: null, notes: null, createdBy: null, enquiryId: null,
    createdAt: "2026-12-01T09:00:00.000Z", updatedAt: "2026-12-12T10:00:00.000Z", ...over,
  };
}
const WEDDING = booking({});
const DINNER = booking({ id: DINNER_ID, spaceId: SALOON_ID, title: "Guild dinner", eventType: "dinner", startsAt: "2027-07-02T17:00:00.000Z", endsAt: "2027-07-02T22:00:00.000Z" });
function readiness(bookingId: string, over: Partial<BookingReadiness> = {}): BookingReadiness {
  return { bookingId, rule: RULE, ready: true, basis: BASIS, unknown: null, proposalId: PROPOSAL_ID, alsoHeldBy: bookingId === WEDDING_ID ? ["Rob Hay"] : [], confirmations: [], ...over };
}

/** The desk's API: which bookings it holds as confirmed, what was pressed, and what is held back. */
interface Desk {
  readonly confirmed: Set<string>;
  readonly presses: Request[];
  loseTheAnswer: boolean;
  /** Answers what is ready to confirm; until then that read waits. */
  readonly answerReady: () => void;
}

/** Opens the desk with its list drawn, and what is ready to confirm not yet answered. */
async function openDesk(page: Page): Promise<Desk> {
  let answerReady: () => void = () => undefined;
  const released = new Promise<void>((resolve) => { answerReady = resolve; });
  const desk: Desk = { confirmed: new Set(), presses: [], loseTheAnswer: false, answerReady: () => { answerReady(); } };
  await page.addInitScript(({ venueId }) => {
    Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
    Object.defineProperty(window, "__OMNITWIN_SEED_USER__", {
      value: { id: "00000000-0000-4000-8000-000000840091", email: "staff@ready.example.test", role: "staff", platformRole: "none", venueId, name: "Sam Example" },
      writable: false,
    });
  }, { venueId: VENUE_ID });
  await page.route(`${API}/**`, async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    const about = /^\/bookings\/([^/]+)\/(transition|readiness)$/u.exec(pathname);
    if (pathname === "/bookings/ready-to-confirm") {
      await released;
      const left = [WEDDING, DINNER].filter((one) => !desk.confirmed.has(one.id));
      const first = left[0];
      const answer: ReadyToConfirm = {
        first: first === undefined ? null : { booking: first, roomName: first.spaceId === HALL_ID ? "Grand Hall" : "Saloon", clientName: "Fiona MacLeod", readiness: readiness(first.id) },
        others: Math.max(0, left.length - 1), timeZone: "Europe/London",
      };
      await route.fulfill({ json: { data: answer } });
    } else if (about !== null && about[2] === "transition") {
      desk.presses.push(request);
      const one = about[1] === WEDDING_ID ? WEDDING : DINNER;
      // The server confirms it, and only then is the answer lost.
      desk.confirmed.add(one.id);
      if (desk.loseTheAnswer) await route.abort("connectionreset");
      else await route.fulfill({ json: { data: { ...one, kind: "ink", state: "ink", rank: null, decisionAt: null } } });
    } else if (about !== null) {
      const of = about[1] ?? "";
      await route.fulfill({ json: { data: readiness(of, { ready: false, confirmations: [{
        id: id(10), confirmedBy: "Sam Example", confirmedAt: "2026-12-26T09:00:00.000Z", rule: RULE, basis: BASIS,
        exceptionReason: null, exception: false, reasonRemoved: false, told: of === WEDDING_ID ? 1 : 0,
      }] }) } });
    } else if (pathname === "/enquiries") {
      await route.fulfill({ json: { data: [EARLIER], meta: { total: 1, limit: 20, offset: 0, order: "created_desc" } } });
    } else if (pathname === `/enquiries/${ENQUIRY_ID}` || pathname === `/enquiries/${ENQUIRY_ID}/history`) {
      await route.fulfill({ json: { data: pathname.endsWith("/history") ? [] : EARLIER } });
    } else if (pathname === "/notifications/unread-count") {
      await route.fulfill({ json: { data: { unread: 0 } } });
    } else if (pathname.startsWith("/notifications")) {
      await route.fulfill({ json: { data: [] } });
    } else {
      await route.fulfill({ status: 404, json: { error: `Not mocked: ${pathname}` } });
    }
  });
  await page.goto("/dashboard?view=enquiries");
  // The development server sends the staff pages file by file on a first visit: only arrival is given longer.
  await expect(rowOf(page)).toBeVisible({ timeout: 20_000 });
  return desk;
}

const rowOf = (page: Page): Locator => page.locator("button[data-enquiry-id]").filter({ has: page.locator(".enq-row__title").getByText("Elaine Fraser", { exact: true }) });
const blockOf = (page: Page): Locator => page.getByRole("region", { name: "Ready to confirm", exact: true });
const doneOf = (page: Page): Locator => page.getByRole("region", { name: "Booking confirmed", exact: true });
const sidewaysBy = (page: Page): Promise<number> =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

/** Where everything that can be pressed beneath the block stands. */
async function places(page: Page): Promise<readonly unknown[]> {
  const stages = page.getByRole("group", { name: "Show enquiries by stage", exact: true }).getByRole("button");
  return Promise.all([rowOf(page), ...await stages.all()].map((one) => one.boundingBox()));
}

/** The desk as it stands once every number on it has been read or given up. */
async function atRest(page: Page): Promise<readonly unknown[]> {
  let before: readonly unknown[] = [];
  await expect.poll(async () => {
    const now = await places(page);
    const same = JSON.stringify(now) === JSON.stringify(before);
    before = now;
    return same;
  }, { intervals: [300] }).toBe(true);
  return before;
}

/** The Diary with one hold, and nothing on record for it but its accepted proposal. */
async function openInTheDiary(page: Page): Promise<Locator> {
  await openDesk(page);
  const rooms = [{ id: HALL_ID, name: "Grand Hall", slug: "grand-hall", sortOrder: 0 }];
  const standing: ConfirmRuleStanding = { rule: RULE, revision: 1, changedBy: "Sam Example", changedAt: "2026-12-12T10:00:00.000Z" };
  await page.route(new RegExp(`^${API}/(calendar|venues|bookings/${WEDDING_ID}/readiness)`, "u"), async (route) => {
    const { pathname, searchParams } = new URL(route.request().url());
    if (pathname === "/calendar") {
      const { id: bookingId, venueId: _venue, nextAction, notes: _notes, createdBy: _by, enquiryId: _enquiry, createdAt: _made, updatedAt: _changed, ...entry } = WEDDING;
      const answer: CalendarResponse = {
        venueId: VENUE_ID, range: { from: searchParams.get("from") ?? WEDDING.startsAt, to: searchParams.get("to") ?? WEDDING.endsAt }, rooms,
        entries: [{ entryType: "booking", id: bookingId, nextAction, clientName: "Fiona MacLeod", ownerName: null, ...entry }],
        conflicts: { conflicts: [], checks: { inkDoubleBook: { status: "checked" }, holdOverlap: { status: "checked" },
          turnaround: { status: "checked", uncoveredPairCount: 0, detail: "Every gap is covered by a turnaround rule." } } },
        readyToConfirm: { bookings: [], total: 0 },
      };
      await route.fulfill({ json: { data: answer } });
    } else if (pathname.endsWith("/readiness")) {
      await route.fulfill({ json: { data: readiness(WEDDING_ID, { ready: false, basis: {
        ...BASIS, signed: { ...BASIS.signed, state: "missing", at: null },
        deposit: { ...BASIS.deposit, state: "missing", stands: "requested", cameBy: null, onRecordMinor: 20_000 },
      } }) } });
    } else if (pathname.endsWith("/confirm-rule")) {
      await route.fulfill({ json: { data: standing } });
    } else if (pathname.endsWith("/hold-rule")) {
      await route.fulfill({ json: { data: { rule: null, revision: 0, changedBy: null, changedAt: null, timeZone: "Europe/London" } } });
    } else if (pathname.endsWith("/turnaround-rules")) {
      await route.fulfill({ json: { data: { rules: [], rooms: [], eventTypes: [] } } });
    } else {
      await route.fallback();
    }
  });
  await page.goto(`/diary?goto=2027-06-12&booking=${WEDDING_ID}`);
  const drawer = page.getByRole("dialog", { name: "Booking details", exact: true });
  await expect(drawer.getByText("Not ready. It can be confirmed once the rest is on record.", { exact: true })).toBeVisible({ timeout: 20_000 });
  return drawer;
}

for (const { name, size } of [{ name: "a phone", size: { width: 390, height: 844 } }, { name: "a desk", size: { width: 1440, height: 900 } }]) {
  test(`what a booking still needs stands clear of the form below it, at ${name}`, async ({ page }) => {
    await page.setViewportSize(size);
    const drawer = await openInTheDiary(page);
    const list = drawer.getByRole("region", { name: "What this venue asks for", exact: true });
    const last = await list.getByRole("link", { name: "Open the proposal", exact: true }).boundingBox();
    const field = await drawer.getByLabel("Room", { exact: false }).and(drawer.locator("select")).boundingBox();
    if (last === null || field === null) throw new Error("The list or the form is not drawn");
    expect(field.y).toBeGreaterThanOrEqual(last.y + last.height);
    expect(await unreadableText(page, ".diary-confirm-facts", "what a booking still needs")).toEqual([]);
  });
}

test.describe("Ready to confirm, by touch", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test("moves nothing when the answer comes late, and a press whose answer was lost goes again as the same one", async ({ page }) => {
    const desk = await openDesk(page);
    const before = await atRest(page);
    desk.answerReady();
    const line = page.getByRole("button", { name: "Show 2 bookings ready to confirm", exact: true });
    await expect(line).toBeVisible();
    expect(await places(page)).toEqual(before);
    expect(await sidewaysBy(page)).toBeLessThanOrEqual(0);
    expect(await unreadableText(page, ".ready-place", "a late answer on a phone")).toEqual([]);

    await line.tap();
    const block = blockOf(page);
    await expect(block.getByText("On record: accepted (version 3), signed, £500.00 of £500.00 on record.", { exact: true })).toBeVisible();
    await expect(block.getByText("Rob Hay, who holds the room then too, will be told.", { exact: true })).toBeVisible();
    expect(await sidewaysBy(page)).toBeLessThanOrEqual(0);

    desk.loseTheAnswer = true;
    await block.getByRole("button", { name: "Confirm it", exact: true }).tap();
    const lost = block.getByText("No answer came, so nobody can tell yet whether MacLeod wedding is confirmed.", { exact: false });
    await expect(lost).toBeInViewport();
    expect(await unreadableText(page, ".ready-place", "a lost answer on a phone")).toEqual([]);

    // An enquiry takes the list's place, and the press is there when they come back.
    await rowOf(page).tap();
    await expect(block).toHaveCount(0);
    await page.getByRole("button", { name: /Back to enquiries/u }).tap();
    await expect(lost).toBeVisible();
    desk.loseTheAnswer = false;
    await block.getByRole("button", { name: "Confirm it again", exact: true }).tap();
    await expect(doneOf(page).getByText(/^Confirmed by Sam Example on 26 Dec 2026: accepted \(version 3\), signed/u)).toBeVisible();
    // Answered only the second time: whoever holds the room by now need not be the one who was told.
    await expect(doneOf(page).getByText("One other hold was on the room then, and a notice about it went out. Nothing was released.", { exact: true })).toBeVisible();
    expect(desk.presses).toHaveLength(2);
    const [first, second] = desk.presses;
    expect(first?.headers()["idempotency-key"]).toMatch(/^[0-9a-f-]{36}$/u);
    expect(second?.headers()["idempotency-key"]).toBe(first?.headers()["idempotency-key"]);
    expect(second?.postData()).toBe(first?.postData());
    expect(await sidewaysBy(page)).toBeLessThanOrEqual(0);
  });
});

test.describe("Ready to confirm, at a desk", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("moves nothing under a mouse on an enquiry, opens by itself where it is on none, and confirms with one press", async ({ page }) => {
    const desk = await openDesk(page);
    await rowOf(page).hover();
    const before = await atRest(page);
    desk.answerReady();
    await expect(page.getByRole("button", { name: "Show 2 bookings ready to confirm", exact: true })).toBeVisible();
    expect(await places(page)).toEqual(before);

    await page.mouse.move(700, 4);
    await page.reload();
    await expect(rowOf(page)).toBeVisible({ timeout: 20_000 });
    const block = blockOf(page);
    await expect(block.getByRole("link", { name: "1 more is ready", exact: true })).toHaveAttribute("href", "/diary?ready=1");
    expect(await unreadableText(page, ".ready-place", "ready to confirm at a desk")).toEqual([]);
    // Pressed twice, as an impatient hand does: the second press meets no other button.
    await block.getByRole("button", { name: "Confirm it", exact: true }).dblclick();
    const done = doneOf(page);
    await expect(done.getByText("Confirmed", { exact: true })).toBeVisible();
    await expect(done.getByText("Rob Hay, who holds the room then too, has been told. Nothing was released.", { exact: true })).toBeVisible();
    expect(desk.presses).toHaveLength(1);
    expect(await unreadableText(page, ".ready-place", "a booking confirmed at a desk")).toEqual([]);
    await done.getByRole("button", { name: "Dismiss: MacLeod wedding", exact: true }).click();
    // The next one: open, or one line where the list has come up under the mouse.
    await expect(blockOf(page).or(page.getByRole("button", { name: "Show the booking ready to confirm", exact: true }))).toBeVisible();
  });
});
