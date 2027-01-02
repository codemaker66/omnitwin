import { expect, test, type Page, type TestInfo } from "@playwright/test";
import {
  ClientPaymentsSchema, EarlierPayToSchema, NotificationSchema, SaveVenuePayToSchema, VenuePayToSchema, standingOf,
  type ClientPayTo, type ClientPayments, type Schedule, type VenuePayTo,
} from "@omnitwin/types";
import { unreadableText } from "./support/readability.js";

// ---------------------------------------------------------------------------
// E2E: where a venue's clients pay by bank transfer, changed while somebody
// has the page open (T-NNN).
//
// In Venue settings an administrator is changing the account while a colleague
// saves another. What stands now is read again as they come back to the page and
// as they follow the notice of it, what they typed is still theirs, and neither
// account is ever written over unseen. On the client's page Copy waits for as
// long as the account is being read again, and the sentence that it was changed
// stays until both numbers have been copied anew. The API is emulated with the
// answers' own schemas; the numbers are made up.
// ---------------------------------------------------------------------------

const API = "http://localhost:3001";
const id = (n: number): string => `00000000-0000-4000-8000-${String(971_000 + n).padStart(12, "0")}`;
const [VENUE, HALL, ME] = [id(1), id(2), id(3)];
const TOKEN = "clientPayToToken_0123456789abcdefghijklmnopqrstuvwx";
const NOW = new Date("2027-03-03T14:00:00.000Z");
const MINUTE = 60_000;

const RIVERBANK: ClientPayTo = { accountName: "Riverbank Rooms Ltd", sortCode: "123456", accountNumber: "12345678" };
const OTHER: ClientPayTo = { ...RIVERBANK, accountNumber: "87654321" };
const GIVEN: VenuePayTo = VenuePayToSchema.parse({ payTo: RIVERBANK, revision: 1, updatedAt: "2027-02-24T14:05:00.000Z", updatedBy: "Moira Brown", testVenue: false });
const THEIRS: VenuePayTo = VenuePayToSchema.parse({
  payTo: { accountName: "Riverbank Weddings Ltd", sortCode: "112233", accountNumber: "11223344" }, revision: 2, updatedAt: "2027-03-03T13:52:00.000Z", updatedBy: "Ross Grant", testVenue: false,
});
const NOTICE = NotificationSchema.parse({
  id: id(4), changeId: null, eventId: null, venueId: VENUE, audienceRole: "admin", recipientUserId: null, title: "The venue's bank details were changed",
  body: "The venue's bank details for its clients were changed by Ross Grant (ross@venue.test) at 13:52 on Wed 3 Mar. Open Venue settings and compare the account with a bank statement.",
  severity: "urgent", actionPath: "/dashboard?view=settings#bank-transfers", createdAt: "2027-03-03T13:52:00.000Z", readAt: null,
});

/** An answer that is held back until the case lets it go. */
class Gate {
  private waits: Promise<void> = Promise.resolve();
  private opens: () => void = () => undefined;
  close(): void { this.waits = new Promise((open) => { this.opens = open; }); }
  open(): void { this.opens(); }
  passed(): Promise<void> { return this.waits; }
}

/** They look at something else and come back to the page. */
async function comeBack(page: Page): Promise<void> {
  await page.evaluate(() => { document.dispatchEvent(new Event("visibilitychange")); });
}

/** The part of the page as it stands, kept as a picture; nothing in it is too faint, too small to press or off the side. */
async function look(page: Page, testInfo: TestInfo, part: string, name: string): Promise<void> {
  const place = page.locator(part);
  await place.scrollIntoViewIfNeeded();
  await place.screenshot({ path: testInfo.outputPath(`${name}.png`) });
  expect.soft(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${name}: off the side`).toBeLessThanOrEqual(1);
  expect.soft(await unreadableText(page, part, name)).toEqual([]);
  const low = await place.locator("button:visible").evaluateAll((all) => all.filter((one) => one.getBoundingClientRect().height < 44).map((one) => one.textContent));
  expect.soft(low, `${name}: a finger's size`).toEqual([]);
}

for (const width of [390, 1440]) {
  const size = { width, height: width < 500 ? 844 : 900 };

  test(`an administrator's changes and a colleague's meet in Venue settings, and neither account is written over unseen, at ${String(width)} px`, async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    const venue = { id: VENUE, name: "The Example Rooms", slug: "example-rooms", address: "1 Example Street", logoUrl: null, brandColour: null, timezone: "Europe/London",
      spaces: [{ id: HALL, name: "Grand Hall", slug: "grand-hall", sortOrder: 0, venueId: VENUE, widthM: "21", lengthM: "10.5", heightM: "7", floorPlanOutline: [] }] };
    const reading = new Gate(), sent: unknown[] = [];
    let stands = GIVEN;
    await page.setViewportSize(size);
    await page.clock.setFixedTime(NOW);
    await page.addInitScript(({ venueId, me }) => {
      Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
      Object.defineProperty(window, "__OMNITWIN_SEED_USER__", {
        value: { id: me, email: "sam@venue.test", role: "admin", platformRole: "none", venueId, name: "Sam Example" }, writable: false,
      });
    }, { venueId: VENUE, me: ME });
    await page.route(`${API}/**`, async (route) => {
      const request = route.request(), { pathname } = new URL(request.url());
      const data = (value: unknown): Promise<void> => route.fulfill({ json: { data: value } });
      const at = `/venues/${VENUE}`;
      if (pathname === `${at}/pay-to` && request.method() === "PUT") {
        const save = SaveVenuePayToSchema.parse(request.postDataJSON());
        sent.push(save);
        // As the API does: details that were changed since the page read them stand.
        if (save.revision !== stands.revision) return route.fulfill({ status: 409, json: { error: "Changed", code: "PAY_TO_CHANGED", details: stands } });
        return route.abort();
      }
      if (pathname === `${at}/pay-to`) {
        const answer = stands;
        await reading.passed();
        return data(answer);
      }
      if (pathname === `${at}/pay-to/earlier`) return data(EarlierPayToSchema.parse({ more: false, earlier: [
        { revision: 1, payTo: RIVERBANK, from: GIVEN.updatedAt, until: THEIRS.updatedAt, changedBy: "Moira Brown" }] }));
      if (pathname === `${at}/payment-plan`) return data({ parts: null, revision: 0, updatedAt: null, updatedBy: null });
      if (pathname === `${at}/contract-terms`) return data({ terms: null, revision: 0, updatedAt: null, updatedBy: null });
      if (pathname === `${at}/confirm-rule`) return data({ rule: null, revision: 0, changedBy: null, changedAt: null });
      if (pathname === `${at}/hold-rule`) return data({ rule: null, revision: 0, changedBy: null, changedAt: null, timeZone: "Europe/London" });
      if (pathname === `${at}/turnaround-rules`) return data({ rules: [], rooms: [], eventTypes: [] });
      if (pathname === `${at}/spaces`) return data(venue.spaces);
      if (pathname === "/venues") return data([venue]);
      if (pathname === at) return data(venue);
      if (pathname === "/notifications/unread-count") return data({ unread: 1 });
      if (pathname === `/notifications/${NOTICE.id}/read`) return data({ ...NOTICE, readAt: NOW.toISOString() });
      if (pathname === "/notifications") return data([NOTICE]);
      return route.fulfill({ status: 404, json: { error: `Not mocked: ${pathname}`, code: "NOT_FOUND" } });
    });
    await page.goto("/dashboard?view=settings#bank-transfers");
    const SECTION = "[data-testid=pay-to-settings]", section = page.locator(SECTION), press = (name: string | RegExp): Promise<void> => section.getByRole("button", { name }).click();
    await expect(section.getByText("Clients read this now:")).toBeVisible({ timeout: 60_000 });

    // The question has both accounts, one under the other, and what is different in words.
    await press("Change the bank details");
    await section.getByLabel("Account number").fill("87654321");
    await press("Save the bank details");
    const question = section.getByTestId("pay-to-question");
    await expect(question).toContainText("What stands now is");
    await expect(question).toContainText("Only the account number is different.");
    await expect(question).toContainText("Their page shows the new details, and since what day they have been there. Ring anybody who has paid into the other account.");
    await look(page, testInfo, SECTION, "1 asked over the account that stands");
    await question.press("Escape");

    // The notice of a colleague's change is followed with the form open: nothing in it moves.
    const number = section.getByLabel("Account number"), before = await number.boundingBox();
    stands = THEIRS;
    await page.getByRole("button", { name: /^Notifications: /u }).click();
    await page.getByRole("button", { name: `View: ${NOTICE.title}` }).click();
    await expect(section.getByTestId("pay-to-since")).toContainText("The bank details were changed by Ross Grant at 13:52, after you began.");
    await expect(number).toHaveValue("87654321");
    expect((await number.boundingBox())?.height).toBe(before?.height);
    await look(page, testInfo, SECTION, "2 told under the open form");

    // Closed with the words kept, it is read again as they come back, and says so meanwhile.
    await number.press("Escape");
    await expect(section.getByText("The bank details were changed after you began your changes.")).toBeVisible();
    reading.close();
    await comeBack(page);
    await expect(section.getByText("Reading the bank details again…")).toBeVisible();
    await expect(section.getByText("Clients read this now:")).toHaveCount(0);
    await look(page, testInfo, SECTION, "3 being read again");
    reading.open();
    await expect(section.getByText("Clients read this now:")).toBeVisible();
    await expect(section.getByTestId("pay-to-standing")).toContainText("11223344");
    await look(page, testInfo, SECTION, "4 what stands now, with the changes kept");

    // Their own account goes on being saved over the one that it was begun from: both are shown, and they choose.
    await press("Go on with the changes");
    await press("Save the bank details");
    // The second tap of Save would be a yes.
    await page.waitForTimeout(600);
    await press("Yes, use this account");
    await expect(section.getByTestId("saved-or-yours")).toBeVisible();
    expect(sent).toEqual([{ ...OTHER, revision: 1 }]);
    await look(page, testInfo, SECTION, "5 one account or the other");
    await press("Use what is saved: Bank details");

    await press("Take them away");
    await expect(question).toContainText("Clients will not be told to pay into");
    await expect(question).toContainText("Riverbank Weddings Ltd");
    await look(page, testInfo, SECTION, "6 taking away names the account");
    await press("Leave them as they are");

    // What stood before, for who asks for it.
    const list = section.getByTestId("earlier-pay-to");
    await expect(list).toBeHidden();
    await press("Earlier bank details");
    await expect(list).toContainText("From Wed 24 Feb 2027, 14:05 until Wed 3 Mar 2027, 13:52. Saved by Moira Brown.");
    await look(page, testInfo, SECTION, "7 what stood before");
    expect(sent).toHaveLength(1);
  });

  test(`a client copies no number that is being read again, and is told of a change until both are copied anew, at ${String(width)} px`, async ({ page, context }, testInfo) => {
    test.setTimeout(180_000);
    const DAY = "2027-06-05";
    const schedule: Schedule = { parts: [
      { share: { of: "percent", basisPoints: 2_500 }, due: { on: "acceptance" }, amountMinor: 322_245, dueOn: null },
      { share: { of: "rest" }, due: { on: "before_event", days: 14 }, amountMinor: 966_735, dueOn: "2027-05-22" },
    ] };
    const answer = (payTo: ClientPayTo): ClientPayments => ClientPaymentsSchema.parse({
      currency: "GBP", receivedMinor: 0, givenBackMinor: 0, payments: [], payTo, payToSince: payTo === RIVERBANK ? "2027-01-11" : "2027-03-03",
      schedule: { version: 1, today: "2027-03-03", recordedByVenue: false, goingAhead: true, ...standingOf(schedule, { heldMinor: 0, recordedOn: "2027-03-01", today: "2027-03-03", eventDay: DAY, goingAhead: true }) },
    });
    const reading = new Gate();
    let payTo = RIVERBANK, reads = 0;
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.setViewportSize(size);
    await page.clock.setFixedTime(NOW);
    const share = `${API}/proposal-share/${TOKEN}`;
    await page.route(`${API}/**`, (route) => route.fulfill({ status: 404, json: { error: "Not mocked", code: "PROPOSAL_NOT_FOUND" } }));
    await page.route(share, (route) => route.fulfill({ json: { data: {
      title: "Midsummer wedding", status: "accepted", sentAt: "2027-02-26T10:00:00.000Z", venueName: "The Example Rooms", venueSlug: "example-rooms", venueAddress: "1 Example Street",
      preparedAt: "2027-02-26T09:30:00.000Z", facts: { eventDate: DAY, guestCount: 110, occasion: "wedding", roomName: "Grand Hall", roomSlug: "grand-hall" }, eventDay: DAY,
      accepted: { by: "Ada Client", at: "2027-03-01T12:00:00.000Z" }, clientMessage: "Here is your day.", capacityNote: null, version: 1, sentVersion: 1, linkOpen: true, comments: [],
      quote: { quoteId: null, currency: "GBP", subtotalMinor: 1_288_980, totalMinor: 1_288_980, lineItems: [{ description: "Grand Hall hire and dinner", quantity: 1, unitAmountMinor: 1_288_980, lineTotalMinor: 1_288_980 }] },
      schedule,
    } } }));
    await page.route(`${share}/payments`, async (route) => {
      reads += 1;
      const now = answer(payTo);
      await reading.passed();
      await route.fulfill({ json: { data: now } });
    });
    await page.route(`${share}/deposit`, (route) => route.fulfill({ json: { data: { mode: "test", payable: false, request: null } } }));
    await page.route(`${share}/contract`, (route) => route.fulfill({ json: { data: { consentStatement: "I agree.", contract: null } } }));
    await page.goto(`/proposal-share/${TOKEN}`);
    const DUE = "[data-testid=client-standing]", due = page.locator(DUE);
    const copy = (which: "sort code" | "account number") => due.getByRole("button", { name: `Copy the ${which}` });
    const clipboard = (): Promise<string> => page.evaluate(() => navigator.clipboard.readText());
    await expect(copy("account number")).toBeVisible({ timeout: 60_000 });
    await copy("sort code").click();
    await expect(due.getByText("The sort code is copied.")).toBeVisible();
    expect(await clipboard()).toBe("12-34-56");

    // Back from the bank's own page, while the venue has changed its account.
    payTo = OTHER;
    // Neither the button nor anything under it moves while they are read.
    const places = async (): Promise<unknown> => [await copy("account number").boundingBox(), await due.boundingBox()];
    const stood = await places();
    reading.close();
    await comeBack(page);
    await expect(due.getByText("Reading the bank details again…")).toBeVisible();
    await expect(copy("account number")).toHaveAttribute("aria-disabled", "true");
    expect(await places()).toEqual(stood);
    await copy("account number").click({ force: true });
    await look(page, testInfo, DUE, "1 Copy waits while they are read again");
    reading.open();
    await expect(due.getByRole("alert")).toHaveText("The venue has changed its bank details. These are the ones that hold now. If you noted the ones before, do not use them. If this surprises you, ring the venue on a number you already know. What you copied before no longer holds. Copy both again.");
    await expect(copy("account number")).toHaveAttribute("aria-disabled", "false");
    // The press that came too early copied nothing, then or now.
    expect(await clipboard()).toBe("12-34-56");
    await look(page, testInfo, DUE, "2 the sentence of the change");

    // On the smallest phones a button goes under its number, and nothing runs over the edge of the box.
    await page.setViewportSize({ width: 320, height: 640 });
    const over = (): Promise<number> => due.evaluate((box) => {
      const inner = box.getBoundingClientRect().right - Number.parseFloat(getComputedStyle(box).paddingRight);
      return Math.max(...[...box.querySelectorAll(".pd-transfer *")].filter((one) => one.closest(".vv-sr-only") === null).map((one) => one.getBoundingClientRect().right - inner));
    });
    expect(await over()).toBeLessThanOrEqual(0.5);
    await look(page, testInfo, DUE, "2b the smallest phone");
    await page.setViewportSize(size);

    await page.waitForTimeout(600);
    await copy("account number").click();
    await expect(due.getByText("The account number is copied.")).toBeVisible();
    expect(await clipboard()).toBe("87654321");
    await comeBack(page);
    await expect(copy("sort code")).toHaveAttribute("aria-disabled", "false");
    await expect(due.getByRole("alert")).toBeVisible();
    await copy("sort code").click();
    await expect(due.getByRole("alert")).toHaveCount(0);
    expect(await clipboard()).toBe("12-34-56");

    // Read more than a minute ago: the press asks first, and the next one copies.
    await page.waitForTimeout(600);
    await page.clock.setFixedTime(new Date(NOW.getTime() + 2 * MINUTE));
    const asked = reads;
    await copy("account number").click();
    await expect(due.getByText("Read again just now. You can copy them.")).toBeVisible();
    expect([reads, await clipboard()]).toEqual([asked + 1, "12-34-56"]);
    await look(page, testInfo, DUE, "3 read again by the press");
    await copy("account number").click();
    await expect(due.getByText("The account number is copied.")).toBeVisible();
    expect(await clipboard()).toBe("87654321");
  });
}
