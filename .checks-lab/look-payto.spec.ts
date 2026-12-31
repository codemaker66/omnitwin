import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  ClientPaymentsSchema, SaveVenuePayToSchema, VenuePayToSchema, standingOf, type ClientPayTo, type ClientPayments, type Schedule, type VenuePayTo,
} from "@omnitwin/types";
import { unreadableText } from "./support/readability.js";

// Pictures of the venue's bank details. "settings": Venue settings at 390 and 1440 px (never given, typed, refused at each field, the
// question, saved, changed by a colleague, no answer, known to nobody, taking them away, a manager's view, a test venue). "client": the
// client's page at 320, 390, 768 and 1440 px and on paper (due, beside a card request, nothing due, the event off, a reading that failed
// after they were shown, changed while the page was open, a copy the browser refuses, the longest name). Put beside the browser stories
// (packages/web/e2e/) to run; LAB_OUT names the folder. Every answer goes through the schemas that both sides share, and every name,
// price and number is made up.
test.use({ locale: "en-GB", launchOptions: { args: ["--lang=en-GB"] } });
// The first page of a cold server takes longer than the usual half minute allows.
test.describe.configure({ timeout: 150_000 });
const OUT = process.env.LAB_OUT ?? "test-results";
const API = "http://localhost:3001";
const id = (n: number): string => `00000000-0000-4000-8000-${String(970_000 + n).padStart(12, "0")}`;
const [VENUE, HALL, ME] = [id(1), id(2), id(91)];
const TOKEN = "clientPayToToken_0123456789abcdefghijklmnopqrstuvwx";
/** Two in the afternoon in Glasgow on Wednesday 3 March 2027; the wedding is on Saturday 5 June. */
const NOW = "2027-03-03T14:00:00.000Z", TODAY = "2027-03-03", DAY = "2027-06-05";

const RIVERBANK: ClientPayTo = { accountName: "Riverbank Rooms Ltd", sortCode: "123456", accountNumber: "12345678" };
const OTHER: ClientPayTo = { accountName: "Riverbank Rooms Ltd", sortCode: "123456", accountNumber: "87654321" };
const LONGEST: ClientPayTo = { ...RIVERBANK, accountName: "The Incorporated Society of Riverbank Rooms, Gardens and Boathouse Trustees, trading as Riverbank Weddings and Celebrations (Clients)" };
const stands = (payTo: ClientPayTo | null, revision: number, over: Partial<VenuePayTo> = {}): VenuePayTo => VenuePayToSchema.parse({
  payTo, revision, updatedAt: revision === 0 ? null : "2027-02-24T14:05:00.000Z", updatedBy: revision === 0 ? null : "Moira Brown", testVenue: false, ...over,
});
const NEVER = stands(null, 0), GIVEN = stands(RIVERBANK, 1);
const THEIRS = stands({ accountName: "Riverbank Weddings Ltd", sortCode: "112233", accountNumber: "11223344" }, 2, { updatedAt: "2027-03-03T13:52:00.000Z", updatedBy: "Ross Grant" });

type Answer = VenuePayTo | "lost" | "changed" | 403;
interface House { readonly role?: "admin" | "manager"; read: Answer; save?: Answer; saves: number }

/** Venue settings at a venue that stands so. */
async function openSettings(page: Page, house: House, width: number): Promise<void> {
  const role = house.role ?? "admin";
  const venue = { id: VENUE, name: "The Example Rooms", slug: "example-rooms", address: "1 Example Street", logoUrl: null, brandColour: null, timezone: "Europe/London",
    spaces: [{ id: HALL, name: "Grand Hall", slug: "grand-hall", sortOrder: 0, venueId: VENUE, widthM: "21", lengthM: "10.5", heightM: "7", floorPlanOutline: [] }] };
  await page.setViewportSize({ width, height: width < 500 ? 844 : 900 });
  await page.clock.setFixedTime(new Date(NOW));
  await page.addInitScript(({ venueId, as, me }) => {
    Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
    Object.defineProperty(window, "__OMNITWIN_SEED_USER__", {
      value: { id: me, email: `${as}@look.example.test`, role: as, platformRole: "none", venueId, name: "Sam Example" }, writable: false,
    });
  }, { venueId: VENUE, as: role, me: ME });
  await page.route(`${API}/**`, async (route) => {
    const request = route.request(), { pathname } = new URL(request.url());
    const data = (value: unknown): Promise<void> => route.fulfill({ json: { data: value } });
    if (pathname === `/venues/${VENUE}/pay-to`) {
      const saving = request.method() === "PUT";
      if (saving) { house.saves += 1; SaveVenuePayToSchema.parse(request.postDataJSON()); }
      const answer = saving ? house.save ?? "lost" : house.read;
      if (answer === "lost") return route.abort("connectionreset");
      if (answer === "changed") return route.fulfill({ status: 409, json: { error: "Changed", code: "PAY_TO_CHANGED", details: THEIRS } });
      if (answer === 403) return route.fulfill({ status: 403, json: { error: "Insufficient permissions", code: "FORBIDDEN" } });
      return data(answer);
    }
    if (pathname === `/venues/${VENUE}/billing-details`) return data({ legalName: "Riverbank Rooms Ltd", billingAddress: null, companyNumber: null, billContact: null, vat: null, revision: 1, updatedAt: NOW, updatedBy: "Moira Brown" });
    if (pathname === `/venues/${VENUE}/payment-plan`) return data({ parts: null, revision: 0, updatedAt: null, updatedBy: null });
    if (pathname === `/venues/${VENUE}/contract-terms`) return data({ terms: null, revision: 0, updatedAt: null, updatedBy: null });
    if (pathname === `/venues/${VENUE}/confirm-rule`) return data({ rule: null, revision: 0, changedBy: null, changedAt: null });
    if (pathname === `/venues/${VENUE}/hold-rule`) return data({ rule: null, revision: 0, changedBy: null, changedAt: null, timeZone: "Europe/London" });
    if (pathname === `/venues/${VENUE}/turnaround-rules`) return data({ rules: [], rooms: [], eventTypes: [] });
    if (pathname === `/venues/${VENUE}/forward-book`) return data({ rooms: [] });
    if (pathname === `/venues/${VENUE}/spaces`) return data(venue.spaces);
    if (pathname === "/venues") return data([venue]);
    if (pathname === `/venues/${VENUE}`) return data(venue);
    if (pathname === "/notifications/unread-count") return data({ unread: 0 });
    if (pathname.startsWith("/notifications")) return data([]);
    return route.fulfill({ status: 404, json: { error: `Not mocked: ${pathname}`, code: "NOT_FOUND" } });
  });
  // As the notice of a change links to it.
  await page.goto("/dashboard?view=settings#bank-transfers");
  await expect(page.getByTestId("pay-to-settings")).toBeVisible({ timeout: 90_000 });
}

/** The screen as a person has it, and what is too faint, too small to press, too wide or broken over two lines in `part`. */
async function look(page: Page, name: string, width: number, part: string): Promise<void> {
  const at = `${name} at ${String(width)}`, inside = page.locator(part).first();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await inside.scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${OUT}/payto-${name}-${String(width)}.png` });
  await inside.screenshot({ path: `${OUT}/payto-${name}-${String(width)}-part.png` });
  expect.soft(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${at}: nothing runs off the side`).toBeLessThanOrEqual(1);
  expect.soft(await unreadableText(page, part, at)).toEqual([]);
  // Nothing runs over the edge of the box that it stands in: on a dark box its light words would go with it.
  const over = await inside.evaluate((box) => {
    const inner = box.getBoundingClientRect().right - Number.parseFloat(getComputedStyle(box).paddingRight);
    return [...box.querySelectorAll("*")].filter((one) => one.closest(".vv-sr-only") === null && one.getClientRects().length > 0 && one.getBoundingClientRect().right > inner + 0.5)
      .map((one) => `${one.tagName} ${(one.textContent ?? "").trim().slice(0, 30)} by ${String(Math.round(one.getBoundingClientRect().right - inner))}`);
  });
  expect.soft(over, `${at}: nothing runs over the edge of its box`).toEqual([]);
  const lines = await inside.locator(".account-digits__shown").evaluateAll((all) => all.map((one) => {
    const range = document.createRange(), box = one.getBoundingClientRect();
    range.selectNodeContents(one);
    return { number: one.textContent, lines: new Set([...range.getClientRects()].map((line) => Math.round(line.top))).size, inside: box.left >= 0 && box.right <= window.innerWidth };
  }));
  for (const one of lines) expect.soft(one, `${at}: each number is whole on one line`).toEqual({ number: one.number, lines: 1, inside: true });
  const small = await inside.locator("button:visible, input:visible").evaluateAll((all) => all
    .map((one) => ({ what: (one.getAttribute("aria-label") ?? one.textContent ?? one.id).trim().slice(0, 40), height: Math.round(one.getBoundingClientRect().height), type: one instanceof HTMLInputElement ? Number.parseFloat(getComputedStyle(one).fontSize) : 16 }))
    .filter((one) => one.height < 44 || one.type < 16));
  if (width < 1_024) expect.soft(small, `${at}: a finger's size, and fields that do not zoom`).toEqual([]);
}
/** What has the keyboard is on the screen, with a ring around it. */
async function ringed(what: Locator, name: string): Promise<void> {
  await expect.soft(what, name).toBeFocused();
  await expect.soft(what, name).toBeInViewport();
  expect.soft(await what.evaluate((one) => { const style = getComputedStyle(one); return style.outlineStyle !== "none" || style.boxShadow !== "none"; }), `${name}: its ring`).toBe(true);
}
const SETTINGS = "[data-testid=pay-to-settings]", BOX = "[data-testid=client-standing]";

for (const width of [390, 1440]) {
  test.describe(`where clients pay, in Venue settings at ${String(width)}`, () => {
    test("settings: never given, refused at each field, typed, the question, saved", async ({ page }) => {
      const house: House = { read: NEVER, save: GIVEN, saves: 0 };
      await openSettings(page, house, width);
      await expect(page.getByRole("heading", { name: "Bank transfers" })).toBeInViewport();
      await look(page, "a-never-given", width, SETTINGS);
      // From here on with the keyboard alone.
      await page.getByRole("button", { name: "Give the bank details" }).focus();
      await page.keyboard.press("Enter");
      const [name, code, number] = ["Name on the account", "Sort code", "Account number"].map((label) => page.getByLabel(label));
      if (name === undefined || code === undefined || number === undefined) throw new Error("three fields");
      await ringed(name, "the first field");
      await expect(name).toHaveValue("Riverbank Rooms Ltd");
      await look(page, "b-begun", width, SETTINGS);
      await name.fill("");
      await page.keyboard.press("Tab");
      await page.keyboard.type("12345");
      await page.keyboard.press("Tab");
      await page.keyboard.type("1234567");
      await page.keyboard.press("Enter");
      await ringed(name, "the first field that is wrong");
      await look(page, "c-refused", width, SETTINGS);
      await page.keyboard.type("Riverbank Rooms Ltd");
      await code.fill("12 34 56");
      await number.fill("12345678");
      await look(page, "d-typed", width, SETTINGS);
      await page.getByRole("button", { name: "Save the bank details" }).focus();
      await page.keyboard.press("Enter");
      const question = page.getByTestId("pay-to-question");
      await ringed(question, "the question");
      await look(page, "e-question", width, SETTINGS);
      // Escape goes back to the button, and Enter asks again.
      await page.keyboard.press("Escape");
      await ringed(page.getByRole("button", { name: "Save the bank details" }), "the button it came from");
      await page.keyboard.press("Enter");
      await page.keyboard.press("Tab");
      const yes = page.getByRole("button", { name: "Yes, use this account" });
      await ringed(yes, "the yes");
      await page.waitForTimeout(600);
      await page.keyboard.press("Enter");
      await expect(page.getByText("Clients read this now:")).toBeVisible();
      await ringed(page.getByRole("button", { name: "Change the bank details" }), "the button after it");
      expect(house.saves).toBe(1);
      await look(page, "f-saved", width, SETTINGS);
    });

    test("settings: two taps on Save are no yes", async ({ page }) => {
      const house: House = { read: GIVEN, save: stands(OTHER, 2), saves: 0 };
      await openSettings(page, house, width);
      await page.getByRole("button", { name: "Change the bank details" }).click();
      await page.getByLabel("Account number").fill("87654321");
      await page.getByRole("button", { name: "Save the bank details" }).click();
      const yes = page.getByRole("button", { name: "Yes, use this account" });
      await yes.click();
      await page.waitForTimeout(200);
      expect(house.saves).toBe(0);
      await page.waitForTimeout(600);
      await yes.click();
      await expect(page.getByText("Clients read this now:")).toBeVisible();
      expect(house.saves).toBe(1);
    });

    test("settings: changed by a colleague, no answer, known to nobody, refused, taken away", async ({ page }) => {
      const house: House = { read: GIVEN, save: "changed", saves: 0 };
      await openSettings(page, house, width);
      const save = async (): Promise<void> => {
        await page.getByRole("button", { name: "Save the bank details" }).click();
        await page.waitForTimeout(600);
        await page.getByRole("button", { name: "Yes, use this account" }).click();
      };
      await page.getByRole("button", { name: "Change the bank details" }).click();
      await page.getByLabel("Account number").fill("87654321");
      await save();
      await expect(page.getByTestId("saved-or-yours")).toBeVisible();
      await look(page, "g-changed-by-a-colleague", width, SETTINGS);
      await page.getByRole("button", { name: /^Keep mine/u }).click();
      await look(page, "h-asked-again", width, SETTINGS);
      await page.waitForTimeout(600);
      house.save = "lost";
      house.read = "lost";
      await page.getByRole("button", { name: "Yes, use this account" }).click();
      await expect(page.getByText("Look here again before you tell a client.")).toBeVisible({ timeout: 30_000 });
      await look(page, "i-known-to-nobody", width, SETTINGS);
      house.read = THEIRS;
      await page.getByRole("button", { name: "Look again" }).click();
      await expect(page.getByText("Nothing was changed: press save again.")).toBeVisible();
      await look(page, "j-not-on-record", width, SETTINGS);
      house.save = 403;
      await save();
      await expect(page.getByText("Only the venue's administrators can change these, so nothing was changed.")).toBeVisible();
      await look(page, "k-refused", width, SETTINGS);
      await page.getByRole("button", { name: "Cancel" }).click();
      await page.getByRole("button", { name: "Take them away" }).click();
      await look(page, "l-taking-away", width, SETTINGS);
      await page.waitForTimeout(600);
      house.save = stands(null, 3);
      await page.getByRole("button", { name: "Yes, take them away" }).click();
      await expect(page.getByText("Clients read none now.")).toBeVisible();
      await look(page, "m-taken-away", width, SETTINGS);
    });

    test("settings: asked over a reading that failed, and over one that a colleague's change has overtaken", async ({ page }) => {
      const house: House = { read: GIVEN, saves: 0 };
      await openSettings(page, house, width);
      await page.getByRole("button", { name: "Change the bank details" }).click();
      await page.getByLabel("Account number").fill("87654321");
      house.read = "lost";
      await comeBack(page);
      await page.getByRole("button", { name: "Save the bank details" }).click();
      const over = page.getByTestId("pay-to-over");
      await expect(over).toContainText("When last read it was");
      await look(page, "e2-asked-over-an-old-reading", width, SETTINGS);
      house.read = THEIRS;
      await comeBack(page);
      await expect(over).toContainText("What stood before is");
      await expect(page.getByTestId("pay-to-since")).toContainText("changed by Ross Grant");
      await look(page, "e3-asked-over-what-stood-before", width, SETTINGS);
      await page.getByRole("button", { name: "Go on with the changes" }).click();
      await page.getByRole("button", { name: "Cancel" }).click();
      house.read = "lost";
      await comeBack(page);
      await expect(page.getByText("The bank details could not be read again just now.")).toBeVisible();
      await page.getByRole("button", { name: "Take them away" }).click();
      await expect(over).toHaveText("That account stood there when last read.");
      await look(page, "e4-taking-away-what-was-last-read", width, SETTINGS);
    });

    test("settings: a save without an answer that is read as stored under the open form", async ({ page }) => {
      const house: House = { read: GIVEN, save: "lost", saves: 0 };
      await openSettings(page, house, width);
      await page.getByRole("button", { name: "Change the bank details" }).click();
      await page.getByLabel("Account number").fill("87654321");
      await page.getByRole("button", { name: "Save the bank details" }).click();
      house.read = "lost";
      await page.waitForTimeout(700);
      await page.getByRole("button", { name: "Yes, use this account" }).click();
      await expect(page.getByRole("button", { name: "Look again" })).toBeVisible({ timeout: 60_000 });
      house.read = stands(OTHER, 2);
      await comeBack(page);
      await expect(page.getByText("Your last change went through after all.")).toBeVisible();
      await look(page, "e5-went-through-after-all", width, SETTINGS);
    });

    test("settings: a manager's view, a test venue, the longest name", async ({ page }) => {
      await openSettings(page, { role: "manager", read: GIVEN, saves: 0 }, width);
      await expect(page.getByText("Only the venue’s administrators can change these.")).toBeVisible();
      await expect(page.locator(SETTINGS).getByRole("button")).toHaveCount(0);
      await look(page, "n-manager", width, SETTINGS);
    });
    test("settings: a test venue, with the longest name", async ({ page }) => {
      await openSettings(page, { read: { ...stands(LONGEST, 1), testVenue: true }, saves: 0 }, width);
      await look(page, "o-test-venue", width, SETTINGS);
      await page.getByRole("button", { name: "Change the bank details" }).click();
      await page.getByLabel("Account number").fill("87654321");
      await page.getByRole("button", { name: "Save the bank details" }).click();
      await look(page, "p-test-venue-question", width, SETTINGS);
    });
  });
}

// -- The client's page --------------------------------------------------------

const before = (days: number) => ({ on: "before_event", days }) as const;
const SCHEDULE: Schedule = { parts: [
  { share: { of: "percent", basisPoints: 2_500 }, due: { on: "acceptance" }, amountMinor: 322_245, dueOn: null },
  { share: { of: "percent", basisPoints: 5_000 }, due: before(60), amountMinor: 644_490, dueOn: "2027-04-06" },
  { share: { of: "rest" }, due: before(14), amountMinor: 322_245, dueOn: "2027-05-22" },
] };
/** The answer of the client's own link, which has the key only where there is something to read. */
function answer(payTo: ClientPayTo | null, heldMinor = 0, goingAhead = true): ClientPayments {
  const standing = standingOf(SCHEDULE, { heldMinor, recordedOn: "2027-03-01", today: TODAY, eventDay: DAY, goingAhead });
  return ClientPaymentsSchema.parse({
    currency: "GBP", receivedMinor: 0, givenBackMinor: 0, payments: [],
    schedule: { version: 1, today: TODAY, recordedByVenue: false, goingAhead, ...standing }, ...(payTo === null ? {} : { payTo, payToSince: payTo === OTHER ? TODAY : "2027-01-11" }),
  });
}
interface Link { payments: ClientPayments | "lost"; card?: number }
async function openLink(page: Page, link: Link, width: number): Promise<void> {
  await page.setViewportSize({ width, height: width < 500 ? 844 : 900 });
  await page.clock.setFixedTime(new Date(NOW));
  const share = `${API}/proposal-share/${TOKEN}`;
  await page.route(`${API}/**`, (route) => route.fulfill({ status: 404, json: { error: "Not mocked", code: "PROPOSAL_NOT_FOUND" } }));
  await page.route(share, (route) => route.fulfill({ json: { data: {
    title: "Midsummer wedding", status: "accepted", sentAt: "2027-02-26T10:00:00.000Z", venueName: "The Example Rooms", venueSlug: "example-rooms", venueAddress: "1 Example Street",
    preparedAt: "2027-02-26T09:30:00.000Z", facts: { eventDate: DAY, guestCount: 110, occasion: "wedding", roomName: "Grand Hall", roomSlug: "grand-hall" }, eventDay: DAY,
    accepted: { by: "Ada Client", at: "2027-03-01T12:00:00.000Z" }, clientMessage: "Here is your day.", capacityNote: null, version: 1, sentVersion: 1, linkOpen: true, comments: [],
    quote: { quoteId: null, currency: "GBP", subtotalMinor: 1_288_980, totalMinor: 1_288_980, lineItems: [
      { description: "Grand Hall hire", quantity: 1, unitAmountMinor: 440_000, lineTotalMinor: 440_000 }, { description: "Dinner", quantity: 110, unitAmountMinor: 7_718, lineTotalMinor: 848_980 }] },
    schedule: SCHEDULE,
  } } }));
  await page.route(`${share}/payments`, (route) => link.payments === "lost" ? route.abort("connectionreset") : route.fulfill({ json: { data: link.payments } }));
  await page.route(`${share}/deposit`, (route) => route.fulfill({ json: { data: { mode: "test", payable: link.card !== undefined, request: link.card === undefined ? null : {
    id: id(11), state: "requested", basis: "amount", percentBasisPoints: null, amountMinor: link.card, currency: "GBP", quoteTotalMinor: 1_288_980, proposalVersion: 1,
    createdAt: "2027-03-01T12:30:00.000Z", cancelledAt: null, payments: [],
  } } } }));
  await page.route(`${share}/contract`, (route) => route.fulfill({ json: { data: { consentStatement: "I agree.", contract: null } } }));
  await page.goto(`/proposal-share/${TOKEN}`);
  await expect(page.locator(BOX)).toBeVisible({ timeout: 90_000 });
}
/** They come back to the page, more than a second after the last time. */
async function comeBack(page: Page): Promise<void> {
  await page.waitForTimeout(1_100);
  await page.evaluate(() => { document.dispatchEvent(new Event("visibilitychange")); });
}

for (const width of [320, 390, 768, 1440]) {
  test.describe(`where a client pays, at ${String(width)}`, () => {
    test("client: due, copied, refused to be copied, selected by hand, changed while open, not read again, and read again", async ({ page, context }) => {
      await context.grantPermissions(["clipboard-read", "clipboard-write"]);
      const link: Link = { payments: answer(RIVERBANK) };
      await openLink(page, link, width);
      await expect(page.getByTestId("pay-by-transfer")).toBeVisible();
      await look(page, "q-due", width, BOX);
      const clipboard = (): Promise<string> => page.evaluate(() => navigator.clipboard.readText());
      await page.getByRole("button", { name: "Copy the sort code" }).click();
      await expect(page.getByText("The sort code is copied.")).toBeVisible();
      expect(await clipboard()).toBe("12-34-56");
      await page.getByRole("button", { name: "Copy the account number" }).click();
      await expect(page.getByText("The account number is copied.")).toBeVisible();
      expect(await clipboard()).toBe("12345678");
      await look(page, "r-copied", width, BOX);
      // By hand: one click takes the whole number, and nothing of what is only heard.
      await page.locator(".account-digits__shown").first().click();
      expect(await page.evaluate(() => getSelection()?.toString().trim())).toBe("12-34-56");
      await page.evaluate(() => { Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: () => Promise.reject(new Error("denied")) } }); });
      await page.getByRole("button", { name: "Copy the account number" }).click();
      await expect(page.getByText("Select the number and copy it by hand.")).toBeVisible();
      await look(page, "s-copy-refused", width, BOX);
      link.payments = answer(OTHER);
      await comeBack(page);
      await expect(page.getByText("The venue has changed its bank details. These are the ones that hold now.")).toBeVisible();
      await look(page, "t-changed-while-open", width, BOX);
      link.payments = "lost";
      await comeBack(page);
      await expect(page.getByText("The venue’s bank details could not be read again just now. Try again before you pay.")).toBeVisible({ timeout: 30_000 });
      await expect(page.locator(BOX)).not.toContainText("87654321");
      await look(page, "u-not-read-again", width, BOX);
      link.payments = answer(OTHER);
      await page.getByRole("button", { name: "Read them again" }).click();
      await expect(page.getByTestId("pay-by-transfer")).toBeVisible();
      link.payments = answer(null);
      await comeBack(page);
      await expect(page.getByText("The venue has taken its bank details off this page.")).toBeVisible();
      await look(page, "v-taken-off", width, BOX);
    });

    if (width === 390) test("client: a page that nobody has touched for ten minutes", async ({ page }) => {
      await openLink(page, { payments: answer(RIVERBANK) }, width);
      await expect(page.getByTestId("pay-by-transfer")).toBeVisible();
      await page.clock.setFixedTime(new Date(Date.parse(NOW) + 11 * 60_000));
      await expect(page.getByText("This page has been open for a while.")).toBeVisible({ timeout: 60_000 });
      await expect(page.locator(BOX)).not.toContainText("12345678");
      await look(page, "v2-left-alone", width, BOX);
      await page.mouse.move(40, 300);
      await page.mouse.move(60, 320);
      await expect(page.getByTestId("pay-by-transfer")).toBeVisible();
    });

    test("client: beside a card request, the longest name, nothing due, the event off, and on paper", async ({ page }) => {
      const link: Link = { payments: answer(LONGEST), card: 322_245 };
      await openLink(page, link, width);
      await expect(page.getByText("You can pay it by card below.")).toBeVisible();
      await look(page, "w-beside-a-card", width, BOX);
      await page.emulateMedia({ media: "print" });
      // The payments are not on the paper, so no old account number is either.
      await expect(page.locator(BOX)).toBeHidden();
      expect(await page.evaluate(() => document.body.innerText)).not.toMatch(/12-34-56|12345678/u);
      await page.screenshot({ path: `${OUT}/payto-x-print-${String(width)}.png`, fullPage: true });
      if (width === 1440) await page.pdf({ path: `${OUT}/payto-x-print.pdf`, format: "A4", printBackground: true });
      await page.emulateMedia({ media: "screen" });
      delete link.card;
      link.payments = answer(null, 1_288_980);
      await page.reload();
      await expect(page.getByText("The venue has all of it on record.")).toBeVisible({ timeout: 60_000 });
      await expect(page.getByTestId("pay-by-transfer")).toHaveCount(0);
      await look(page, "y-nothing-due", width, BOX);
      link.payments = answer(null, 322_245, false);
      await page.reload();
      await expect(page.getByText("nothing more is asked for here")).toBeVisible({ timeout: 60_000 });
      await look(page, "z-event-off", width, BOX);
    });
  });
}
