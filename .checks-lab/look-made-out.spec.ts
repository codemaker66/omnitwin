import { expect, test, type Page, type Route } from "@playwright/test";
import { BILL_TO_CHANGED, ClientBillToSchema, PROPOSAL_ARCHIVED, PROPOSAL_LINK_CLOSED, ProposalBillToSchema, SaveBillToSchema, type ProposalBillTo } from "@omnitwin/types";
import { unreadableText } from "./support/readability.js";

// Pictures of whom an accepted proposal's invoices are made out to. "1:" the client's page: asked, wrong, typed, being saved, saved, being
// changed, written by the venue, changed by the venue meanwhile, an answer that never came (found, not there, nobody can tell), the
// link closed, too many saves, and the event off. "2:" the desk: nobody said yet, the form, the address from the People Book, given by the
// client, changed by the client meanwhile, a reader who may not open the People Book, open again, not to be read, and the event off.
// "4:" what each page says of words it could not read again, of a proposal that the venue has closed, and of a form that goes by itself.
// "5:" the links that the office has sent, closed: the button, its question, what stands afterwards, a lost answer, and the page of a closed link.
// "6:" the desk once what it had was removed; the links of a proposal that is archived, closed for good; a press after a colleague has made a new
// link; what the desk says of signing, paying and writing once no link opens; and the way back from the card page to a closed link.
// The client's page at 390, 768 and 1440 px wide, the desk at 390, 1024 and 1440, and both forms at 320. Put beside the browser stories
// (packages/web/e2e/) to run; LAB_OUT names the folder. Every name and address is made up, and every answer goes through the shared schemas.
test.use({ locale: "en-GB", launchOptions: { args: ["--lang=en-GB"] } });
// The first page of a cold server takes longer than the usual half minute allows.
test.describe.configure({ timeout: 180_000 });
const OUT = process.env.LAB_OUT ?? "test-results";
const API = "http://localhost:3001";
const id = (n: number): string => `00000000-0000-4000-8000-${String(970_000 + n).padStart(12, "0")}`;
const [VENUE, ME, PROPOSAL] = [id(1), id(91), id(51)];
const TOKEN = "clientMadeOutToToken_0123456789abcdefghijklmnopqrstuv", CLOSED_TOKEN = "clientClosedLinkToken_0123456789abcdefghijklmnopqrstu";
/** Half past two in the afternoon in Glasgow on Thursday 4 March 2027; the wedding is on Saturday 5 June. */
const NOW = "2027-03-04T14:30:00.000Z", DAY = "2027-06-05";

const NOBODY: ProposalBillTo = {
  name: null, address: null, reference: null, revision: 0, givenBy: null, updatedAt: null, acceptedName: "Anna Example", asks: true, updatedBy: null, clearedAt: null,
  known: { name: "Example Events Ltd", address: "9 Sample Square\nExampletown EX1 1AA" }, mayChange: true,
};
const GIVEN: ProposalBillTo = {
  ...NOBODY, name: "Anna Example and Tom Example", address: "2 Sample Road\nExampletown EX2 2BB", reference: "PO 2027-14", revision: 1, givenBy: "client", updatedAt: "2027-03-03T10:00:00.000Z",
};
const BY_VENUE: ProposalBillTo = { ...GIVEN, name: "Example Events Ltd", reference: null, revision: 2, givenBy: "venue", updatedBy: "Moira Brown", updatedAt: "2027-03-04T14:05:00.000Z" };
const LONG: ProposalBillTo = {
  ...GIVEN, name: "The Exampletown and District Amalgamated Society of Sample Makers (Weddings and Functions Committee)",
  address: "Unit 14b, Second Floor\nThe Old Sample Works, Extraordinarily-Long-Street-Name-Without-Any-Break\nExampletown\nEX2 2BB", reference: "PO/2027/000000000014/WEDDINGS/EXAMPLETOWN",
};

/** What was here is gone: the count goes on, and nobody has said it since. */
const REMOVED: ProposalBillTo = { ...NOBODY, revision: 3, clearedAt: "2027-03-01T03:20:00.000Z" };
const SHORT: ProposalBillTo = { ...GIVEN, name: "Di Ho", address: "1 A Rd", reference: null };
/** The venue has archived the proposal: the client reads it, and changes nothing. */
const ARCHIVED: ProposalBillTo = { ...GIVEN, asks: false, mayChange: false };

/** What a read or a save meets; the last goes on. */
type Read = ProposalBillTo | "lost" | "older" | "waits";
type Save = "kept" | "lost" | "kept but lost" | "waits" | "closed" | "archived" | "too many" | ProposalBillTo;
/** What becomes of the press that closes the links. */
type Closing = "closed" | "closed but lost" | "lost" | "lost, and nothing can be read" | "waits" | "a link made since";
interface House {
  readonly reads: readonly Read[]; readonly saves?: readonly Save[]; readonly status?: "accepted" | "draft" | "sent" | "archived";
  /** How many links open; without it the API is one that does not count them. */
  readonly links?: number; readonly closing?: Closing;
  /** An agreement is prepared, and the deposit asked for: paid, or not yet. */
  readonly behind?: "paid" | "to pay";
}

async function stand(page: Page, house: House, size: { readonly width: number; readonly height: number }): Promise<void> {
  let reads = 0, saves = 0, dark = false;
  const links = house.links === undefined ? {} : { openLinks: house.links, closedLinks: 0, madeLinks: house.links };
  let since = house.closing === "a link made since";
  /** What a save has put on record here: read from then on. */
  let onRecord: ProposalBillTo | null = null;
  const status = house.status ?? "accepted";
  await page.setViewportSize(size);
  await page.clock.setFixedTime(new Date(NOW));
  const billTo = async (route: Route, office: boolean): Promise<void> => {
    const answer = (view: ProposalBillTo): ProposalBillTo | ReturnType<typeof ClientBillToSchema.parse> => (office ? ProposalBillToSchema.parse(view) : ClientBillToSchema.parse(view));
    const refuse = (code: number, name: string, details?: unknown): Promise<void> => route.fulfill({ status: code, json: { error: "Refused", code: name, details } });
    if (route.request().method() === "PUT") {
      const sent = SaveBillToSchema.parse(route.request().postDataJSON()), all = house.saves ?? ["kept"], meets = all[Math.min(saves, all.length - 1)] ?? "kept";
      saves += 1;
      if (meets === "waits") return;
      if (meets === "closed") return refuse(404, PROPOSAL_LINK_CLOSED);
      if (meets === "archived") return refuse(409, PROPOSAL_ARCHIVED);
      if (meets === "too many") return refuse(429, "RATE_LIMITED");
      if (typeof meets === "object") { onRecord = meets; return refuse(409, BILL_TO_CHANGED, answer(meets)); }
      if (meets !== "lost") onRecord = { ...NOBODY, ...sent, revision: sent.revision + 1, givenBy: office ? "venue" : "client", updatedBy: office ? "Sam Example" : null, updatedAt: NOW };
      if (meets !== "kept") return route.abort("connectionreset");
      return route.fulfill({ json: { data: answer(onRecord ?? NOBODY) } });
    }
    const meets = house.reads[Math.min(reads, house.reads.length - 1)] ?? NOBODY;
    reads += 1;
    if (meets === "waits") return;
    if (meets === "lost") return route.abort("connectionreset");
    if (meets === "older") return refuse(404, "NOT_FOUND");
    return route.fulfill({ json: { data: answer(onRecord ?? meets) } });
  };
  const venue = { id: VENUE, name: "The Example Rooms", slug: "example-rooms", address: "1 Example Street", logoUrl: null, brandColour: null, timezone: "Europe/London", spaces: [] };
  const facts = { eventDate: DAY, guestCount: 110, occasion: "wedding", roomName: "Grand Hall", roomSlug: "grand-hall" };
  const quote = { quoteId: null, currency: "GBP", subtotalMinor: 440_000, totalMinor: 440_000, lineItems: [{ description: "Grand Hall hire", quantity: 1, unitAmountMinor: 440_000, lineTotalMinor: 440_000 }] };
  const proposal = {
    id: PROPOSAL, venueId: VENUE, opportunityId: null, enquiryId: null, configurationId: null, title: "Midsummer wedding", status, currentVersion: 1, shareCode: null, sentAt: "2027-02-20T10:00:00.000Z",
    createdBy: ME, createdAt: "2027-02-19T10:00:00.000Z", updatedAt: "2027-03-02T10:00:00.000Z", deletedAt: null, dealTitle: null, clientName: "Anna Example", eventDate: DAY, guestCount: 110, eventType: "wedding",
    latestTotalMinor: 440_000, latestCurrency: "GBP", linkOpenedAt: null, sentVersion: 1, lastSentAt: "2027-02-20T10:00:00.000Z", hasLink: true, linkOpen: true, latestVatUnstated: null, deposit: null, agreement: null,
  };
  const row = (): object => ({ ...proposal, ...links });
  await page.route(`${API}/**`, async (route) => {
    const { pathname } = new URL(route.request().url());
    const data = (value: unknown): Promise<void> => route.fulfill({ json: { data: value } });
    if (pathname === `/proposal-share/${TOKEN}/bill-to`) return billTo(route, false);
    if (pathname === `/proposals/${PROPOSAL}/bill-to`) return billTo(route, true);
    if (pathname === `/proposal-share/${TOKEN}`) {
      return data({
        title: "Midsummer wedding", status, sentAt: "2027-02-20T10:00:00.000Z", venueName: venue.name, venueSlug: venue.slug, venueAddress: venue.address, preparedAt: "2027-02-20T10:00:00.000Z", facts, eventDay: DAY,
        accepted: { by: "Anna Example", at: "2027-03-02T10:00:00.000Z" }, clientMessage: "Thank you for asking us.", capacityNote: null, quote, version: 1, sentVersion: 1, linkOpen: true, comments: [],
      });
    }
    if (pathname === `/proposal-share/${CLOSED_TOKEN}`) return route.fulfill({ status: 404, json: { error: "Not found", code: "NOT_FOUND" } });
    if (pathname === `/proposals/${PROPOSAL}/close-links`) {
      const meets = house.closing ?? "closed";
      if (meets === "waits") return;
      if (since) {
        since = false;
        Object.assign(links, { openLinks: (links.openLinks ?? 0) + 1, madeLinks: (links.openLinks ?? 0) + 1 });
        return route.fulfill({ status: 409, json: { error: "A new link to this proposal has been made since. Nothing was closed.", code: "LINK_MADE_SINCE" } });
      }
      dark = meets === "lost, and nothing can be read";
      const closed = links.openLinks ?? 0;
      const done = meets.startsWith("closed") || meets === "a link made since";
      if (done) Object.assign(links, { openLinks: 0, closedLinks: closed });
      return done && meets !== "closed but lost" ? data({ closed, proposal: row() }) : route.abort("connectionreset");
    }
    if (dark) return route.abort("connectionreset");
    if (pathname === `/proposals/${PROPOSAL}`) return data(row());
    if (pathname === "/proposals/desk") {
      return route.fulfill({ json: { data: [row()], meta: { total: 1, limit: 50, offset: 0 }, statusCounts: { [status]: 1 }, depositsToCome: 0, agreementsUnsigned: 0 } });
    }
    if (pathname === `/proposals/${PROPOSAL}/history`) {
      return data([
        ...(status === "draft" ? [{ id: id(73), proposalId: PROPOSAL, fromStatus: "accepted", toStatus: "draft", changedBy: ME, changedByName: "Sam Example", note: null, createdAt: "2027-03-03T10:00:00.000Z" }] : []),
        { id: id(72), proposalId: PROPOSAL, fromStatus: "sent", toStatus: "accepted", changedBy: null, changedByName: null, note: null, createdAt: "2027-03-02T10:00:00.000Z" },
      ]);
    }
    if (pathname === `/proposals/${PROPOSAL}/versions/latest`) {
      return data({
        id: id(71), proposalId: PROPOSAL, version: 1, sourceHash: "a".repeat(64), createdBy: ME, createdAt: "2027-02-19T10:00:00.000Z",
        payload: { schemaVersion: "venviewer.proposal-version.v1", title: "Midsummer wedding", clientMessage: "Thank you for asking us.", configurationId: null, layoutRevision: null, capacityNote: null, quote },
      });
    }
    if (pathname === `/proposals/${PROPOSAL}/contract` && house.behind !== undefined) {
      return data({ acceptedVersion: 1, clientEmail: "anna@look.example.test", versions: [{
        id: id(81), version: 1, proposalVersion: 1, documentHash: "c".repeat(64), createdAt: "2027-03-02T10:00:00.000Z", createdByLabel: "Sam Example", signature: null,
        document: {
          schemaVersion: "venviewer.contract.v1", contractVersion: 1, preparedAt: "2027-03-02T10:00:00.000Z", venue: { name: venue.name, address: venue.address }, client: { name: "Anna Example", email: "anna@look.example.test" },
          proposal: { title: "Midsummer wedding", version: 1, versionHash: "b".repeat(64) }, event: facts, quote, terms: "1. A deposit of 25% holds the date.",
        },
      }] });
    }
    if (pathname === `/proposals/${PROPOSAL}/agreement` && house.behind !== undefined) {
      return data({ today: NOW.slice(0, 10), agreement: null, toRecord: null, venueTerms: null, recorded: [] });
    }
    if (pathname === `/proposals/${PROPOSAL}/deposit`) {
      const paid = house.behind === "paid";
      return data({ availability: "test", requests: house.behind === undefined ? [] : [{
        id: id(82), state: paid ? "paid" : "requested", basis: "percent", percentBasisPoints: 2_500, amountMinor: 110_000, currency: "GBP", quoteTotalMinor: 440_000, proposalVersion: 1, createdAt: "2027-03-02T11:00:00.000Z", cancelledAt: null,
        payments: !paid ? [] : [{
          id: id(83), state: "paid", amountMinor: 110_000, currency: "GBP", amountReceivedMinor: 110_000, amountRefundedMinor: 0, failureMessage: null, createdAt: "2027-03-02T12:00:00.000Z", paidAt: "2027-03-02T12:05:00.000Z", lastEventAt: null,
        }],
      }] });
    }
    if (pathname === `/proposals/${PROPOSAL}/payments`) {
      return data({ today: NOW.slice(0, 10), open: status === "accepted", acceptedTotalMinor: 440_000, currency: "GBP", receivedMinor: 0, givenBackMinor: 0, heldMinor: 0, payments: [] });
    }
    if (pathname === `/venues/${VENUE}/spaces` || pathname === `/venues/${VENUE}/pricing` || pathname === `/venues/${VENUE}/proposal-templates`) return data([]);
    if (pathname === "/venues") return data([venue]);
    if (pathname === `/venues/${VENUE}`) return data(venue);
    if (pathname === "/ai/status") return data({ configured: false, provider: null, model: null, disabledReason: "None." });
    if (pathname === "/notifications/unread-count") return data({ unread: 0 });
    if (pathname.startsWith("/notifications") || pathname.endsWith("/comments")) return data([]);
    return route.fulfill({ status: 404, json: { error: `Not mocked: ${pathname}`, code: "NOT_FOUND" } });
  });
}

const CLIENT = "[data-testid=client-bill-to]", QUESTION = "[role=dialog]", DESK = "[data-testid=bill-to-panel]";
const field = (page: Page, name: string) => page.locator(`${CLIENT}, ${DESK}`).getByRole("textbox", { name, exact: true });
const press = (page: Page, name: string | RegExp): Promise<void> => page.locator(`${CLIENT}, ${DESK}`).getByRole("button", { name }).click();
const status = (page: Page) => page.locator(`${CLIENT}, ${DESK}`).locator(".bill-to__saved");
const alert = (page: Page) => page.locator(`${CLIENT}, ${DESK}`).getByRole("alert");
/** Somebody else's section can say the same thing in the same place: each is waited for by its own words. */
async function openClient(page: Page, house: House, width: number): Promise<void> {
  await stand(page, house, { width, height: width < 600 ? 844 : 900 });
  await page.goto(`/proposal-share/${TOKEN}`);
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible({ timeout: 90_000 });
}
async function openDesk(page: Page, house: House, width: number): Promise<void> {
  await page.addInitScript(({ venueId, me }) => {
    Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
    Object.defineProperty(window, "__OMNITWIN_SEED_USER__", { value: { id: me, email: "sam@look.example.test", role: "manager", platformRole: "none", venueId, name: "Sam Example" }, writable: false });
  }, { venueId: VENUE, me: ME });
  await stand(page, house, { width, height: width < 600 ? 844 : 900 });
  await page.goto(`/dashboard?view=proposals&proposal=${PROPOSAL}`);
  await expect(page.getByRole("heading", { name: "Midsummer wedding" }).first()).toBeVisible({ timeout: 90_000 });
}

/** The section as a person has it, and what is too faint, too small to press, too small to type in or too wide. */
async function look(page: Page, name: string, width: number, part: string): Promise<void> {
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  const section = page.locator(part);
  await section.scrollIntoViewIfNeeded();
  await page.waitForTimeout(250);
  await page.screenshot({ path: `${OUT}/made-out-${name}-${String(width)}.png` });
  await section.screenshot({ path: `${OUT}/made-out-${name}-${String(width)}-part.png` });
  expect.soft(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${name} at ${String(width)}: nothing runs off the side`).toBeLessThanOrEqual(0);
  expect.soft(await unreadableText(page, part, `${name} at ${String(width)}`)).toEqual([]);
  const cut = await section.evaluate((one) => { const box = one.getBoundingClientRect(); return [...one.querySelectorAll("*")].filter((child) => child.getClientRects().length > 0 && !child.classList.contains("vv-sr-only") && child.getBoundingClientRect().right > box.right + 1).map((child) => child.className || child.tagName); });
  expect.soft(cut, `${name} at ${String(width)}: all of it inside its section`).toEqual([]);
  const small = await section.locator("button:visible").evaluateAll((all) => all.map((one) => [one.textContent, Math.round(one.getBoundingClientRect().height)] as const).filter(([, height]) => height < 44));
  const zooms = await section.locator("input:visible, textarea:visible").evaluateAll((all) => all.filter((one) => Number.parseFloat(getComputedStyle(one).fontSize) < 16).map((one) => one.getAttribute("name")));
  if (width < 600) expect.soft([small, zooms], `${name} at ${String(width)}: a finger's size, and no zoom on a field`).toEqual([[], []]);
}
/** What came of a press is on the screen, and not under its edge. */
async function inSight(page: Page, words: string): Promise<void> {
  await expect(alert(page)).toHaveText(words);
  await page.waitForTimeout(900);
  await expect.soft(alert(page), words).toBeInViewport({ ratio: 0.9 });
}
async function typeIt(page: Page, name = "Anna Example and Tom Example"): Promise<void> {
  await field(page, "Name").fill(name);
  await field(page, "Address").click();
  // Enter in the address makes a line, and saves nothing.
  await page.keyboard.type("2 Sample Road");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Exampletown EX2 2BB");
}

for (const width of [390, 768, 1440]) {
  test(`1: the client's page, from asked to saved, at ${String(width)}`, async ({ page }) => {
    await openClient(page, { reads: [NOBODY] }, width);
    await expect(field(page, "Name")).toHaveValue("Anna Example");
    await look(page, "client-asked", width, CLIENT);
    await press(page, "Save");
    await expect(field(page, "Address")).toBeFocused();
    await look(page, "client-wrong", width, CLIENT);
    await typeIt(page);
    await expect(field(page, "Address")).toHaveValue("2 Sample Road\nExampletown EX2 2BB");
    await field(page, "Your own reference").fill("PO 2027-14");
    await look(page, "client-typed", width, CLIENT);
    // Enter in a field of one line saves.
    await page.keyboard.press("Enter");
    await expect(status(page)).toHaveText("Saved.");
    await expect(page.locator(CLIENT).getByRole("button", { name: /^Change/u })).toBeFocused();
    await expect(page.getByTestId("bill-to-standing")).toBeInViewport();
    await look(page, "client-saved", width, CLIENT);
    await press(page, /^Change/u);
    await look(page, "client-changing", width, CLIENT);
  });
  test(`1: the client's page, being saved and written by the venue, at ${String(width)}`, async ({ page }) => {
    await openClient(page, { reads: [BY_VENUE], saves: ["waits"] }, width);
    await expect(page.getByText("Written down by the venue on 4 March 2027.")).toBeVisible();
    await expect(page.locator(CLIENT)).not.toContainText("Moira");
    await look(page, "client-by-venue", width, CLIENT);
    await press(page, /^Change/u);
    await field(page, "Name").fill("Tom Example");
    await press(page, "Save");
    await expect(page.locator(CLIENT).getByRole("button", { name: "Saving…" })).toBeFocused();
    await look(page, "client-saving", width, CLIENT);
  });
  const failures = [
    ["changed", { reads: [GIVEN], saves: [BY_VENUE] }, "The venue changed this at 14:05. Theirs is shown at the top, and in the boxes you left alone. The name you typed is still in its box: save to put it on record."],
    ["not-there", { reads: [NOBODY], saves: ["lost"] }, "No answer came to that save, and what is on record does not have it. What you typed is still here: save again."],
    ["unknown", { reads: [NOBODY, NOBODY, "lost"], saves: ["lost"] }, "No answer came, and nobody can tell whether it was saved. What you typed is still here. Saving again is safe."],
    ["closed", { reads: [NOBODY], saves: ["closed"] }, "This link no longer opens the proposal, so nothing was saved. Ask the venue team for a new one."],
    ["archived", { reads: [NOBODY], saves: ["archived"] }, "Nothing was saved. The venue has closed this proposal. Ask them if something has to change."],
    ["too-many", { reads: [NOBODY], saves: ["too many"] }, "Too much was sent from your connection in the last hour, so nothing was saved. What you typed is still here. Save again later."],
  ] as const;
  for (const [name, house, words] of failures) {
    test(`1: the client's page, a save that did not go as it should (${name}), at ${String(width)}`, async ({ page }) => {
      await openClient(page, house, width);
      if (name === "changed") await press(page, /^Change/u);
      await field(page, "Name").fill("Tom Example");
      if (name !== "changed") await typeIt(page, "Tom Example");
      await press(page, "Save");
      await inSight(page, words);
      await expect(field(page, "Name")).toHaveValue("Tom Example");
      await look(page, `client-${name}`, width, CLIENT);
    });
  }
  test(`1: the client's page, a lost answer found, long words and an event that is off, at ${String(width)}`, async ({ page }) => {
    await openClient(page, { reads: [NOBODY], saves: ["kept but lost"] }, width);
    await typeIt(page);
    await press(page, "Save");
    await expect(status(page)).toHaveText("Saved.");
    await look(page, "client-found", width, CLIENT);
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await openClient(page, { reads: [{ ...LONG, asks: false }] }, width);
    await expect(page.getByTestId("bill-to-standing")).toBeVisible();
    await look(page, "client-off-long", width, CLIENT);
    await page.unrouteAll({ behavior: "ignoreErrors" });
    const read = page.waitForResponse((answer) => answer.url().endsWith("/bill-to"));
    await openClient(page, { reads: [{ ...NOBODY, asks: false }] }, width);
    await read;
    await expect(page.locator(CLIENT)).toHaveCount(0);
  });
}

for (const width of [390, 1024, 1440]) {
  test(`2: the desk, nobody has said yet, and the address from the People Book, at ${String(width)}`, async ({ page }) => {
    await openDesk(page, { reads: [NOBODY] }, width);
    await expect(page.getByText("Nobody has said yet whom to make the invoices out to.")).toBeVisible();
    await look(page, "desk-nobody", width, DESK);
    await press(page, "Add it");
    await expect(field(page, "Name")).toBeFocused();
    await expect(page.locator(DESK).getByText("The client reads this on their page.")).toBeVisible();
    await expect(page.locator(DESK).getByText("What you save here changes nothing in the People Book.")).toBeVisible();
    await look(page, "desk-form", width, DESK);
    await press(page, "Use the address in the People Book");
    await expect(field(page, "Address")).toHaveValue("9 Sample Square\nExampletown EX1 1AA");
    await look(page, "desk-people-book", width, DESK);
    await press(page, "Save");
    await expect(status(page)).toHaveText("Saved.");
    await expect(page.getByText("Written down by Sam Example on 4 March 2027.")).toBeVisible();
    await look(page, "desk-saved", width, DESK);
  });
  test(`2: the desk, given by the client, and changed by them meanwhile, at ${String(width)}`, async ({ page }) => {
    await openDesk(page, { reads: [GIVEN], saves: [{ ...GIVEN, name: "Anna Example", revision: 2, updatedAt: "2027-03-04T14:05:00.000Z" }] }, width);
    await expect(page.getByText("Given by the client on 3 March 2027.")).toBeVisible();
    await look(page, "desk-given", width, DESK);
    await press(page, /^Change/u);
    await field(page, "Name").fill("Example Events Ltd");
    await press(page, "Save");
    await inSight(page, "The client changed this at 14:05. Theirs is shown at the top, and in the boxes you left alone. The name you typed is still in its box: save to put it on record.");
    await look(page, "desk-changed", width, DESK);
  });
  test(`2: the desk, no People Book, open again, not to be read and an event that is off, at ${String(width)}`, async ({ page }) => {
    await openDesk(page, { reads: [{ ...LONG, known: null }] }, width);
    await press(page, /^Change/u);
    await expect(page.getByRole("button", { name: "Use the address in the People Book" })).toHaveCount(0);
    await look(page, "desk-no-book-long", width, DESK);
    for (const [name, house, words] of [
      ["open-again", { reads: [{ ...BY_VENUE, asks: false, mayChange: false }], status: "draft" }, "This proposal is open again. This can be changed once it is accepted."],
      ["not-read", { reads: ["lost"] }, "Whom to invoice could not be read."],
      ["off", { reads: [{ ...GIVEN, asks: false }] }, "Given by the client on 3 March 2027."],
    ] as const) {
      await page.unrouteAll({ behavior: "ignoreErrors" });
      await openDesk(page, house, width);
      await expect(page.locator(DESK).getByText(words)).toBeVisible();
      await look(page, `desk-${name}`, width, DESK);
    }
  });
}

for (const width of [390, 768, 1440]) {
  test(`4: the client's page, what could not be read again, a short name, and a proposal that the venue has closed, at ${String(width)}`, async ({ page }) => {
    // The first read goes twice on a server that is being worked on.
    await openClient(page, { reads: [GIVEN, GIVEN, "lost", "lost", GIVEN], saves: ["lost"] }, width);
    await press(page, /^Change/u);
    await field(page, "Name").fill("Tom Example");
    await press(page, "Save");
    await expect(alert(page)).toHaveText(/nobody can tell whether it was saved/u);
    await press(page, "Cancel");
    await expect(alert(page)).toHaveText("What the venue has for your invoices could not be read again just now, so what shows here may be out of date.");
    await look(page, "client-stale", width, CLIENT);
    await press(page, "Read it again");
    await expect(alert(page)).toHaveCount(0);
    await expect(page.locator(CLIENT).getByRole("heading", { name: "For your invoices" })).toBeFocused();
    await look(page, "client-read-again", width, CLIENT);
    for (const [name, view, words] of [
      ["short", SHORT, "Di Ho"], ["closed-by-venue", ARCHIVED, "The venue has closed this proposal. Ask them if something has to change."],
    ] as const) {
      await page.unrouteAll({ behavior: "ignoreErrors" });
      await openClient(page, { reads: [view] }, width);
      await expect(page.locator(CLIENT).getByText(words)).toBeVisible();
      await expect(page.locator(CLIENT).getByRole("button", { name: /^Change/u })).toHaveCount(view.mayChange ? 1 : 0);
      await look(page, `client-${name}`, width, CLIENT);
    }
  });
  test(`4: both pages, a form that goes by itself, at ${String(width)}`, async ({ page }) => {
    await openDesk(page, { reads: [NOBODY], saves: [{ ...GIVEN, updatedAt: "2027-03-04T14:05:00.000Z" }] }, width);
    await press(page, "Add it");
    // The same words as the client has just sent: there is nothing to choose between.
    await typeIt(page);
    await field(page, "The client’s own reference").fill("PO 2027-14");
    await press(page, "Save");
    await expect(status(page)).toHaveText("What you typed is on record already, so the form is closed.");
    await expect(page.locator(DESK).getByRole("button", { name: /^Change/u })).toBeFocused();
    await look(page, "desk-went", width, DESK);
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await openClient(page, { reads: [GIVEN], saves: [BY_VENUE] }, width);
    await press(page, /^Change/u);
    await press(page, "Save");
    await inSight(page, "The venue changed this at 14:05. Theirs is shown at the top and in the boxes.");
    await look(page, "client-changed-nothing-typed", width, CLIENT);
  });
}

const sentLinks = (page: Page) => page.getByTestId("close-links-open");
/** What became of the links has the keyboard, and all of it can be read: nothing lies over it, the header neither. */
async function closedInSight(page: Page, then = ". Issue a new link if the client should read it."): Promise<void> {
  const line = page.getByTestId("links-closed");
  await expect(line).toHaveText(`The links sent so far are closed, so nobody can open this proposal by one${then}`);
  await expect(line).toBeFocused();
  await expect.poll(() => line.evaluate((said) => {
    const { left, top, bottom } = said.getBoundingClientRect();
    return [top + 4, bottom - 4].every((down) => said.contains(document.elementFromPoint(left + 8, down)));
  }), "the whole line is in sight").toBe(true);
}
/** The part of the desk where links are made, with its buttons. */
const NEXT = "section.enq-next";
for (const width of [320, 390, 1024, 1440]) {
  test(`5: the links sent so far, closed, at ${String(width)}`, async ({ page }) => {
    await openDesk(page, { reads: ["older"], status: "sent", links: 2 }, width);
    await expect(sentLinks(page)).toHaveText("Close the links sent so far…");
    await look(page, "links-open", width, NEXT);
    await sentLinks(page).click();
    await expect(page.locator(QUESTION)).toContainText("Nobody can open this proposal by a link you have sent, the client included, until you send a new one.");
    await look(page, "links-question", width, QUESTION);
    await page.keyboard.press("Escape");
    await expect(page.locator(QUESTION)).toHaveCount(0);
    await expect(sentLinks(page)).toBeFocused();
    await sentLinks(page).click();
    await page.locator(QUESTION).getByRole("button", { name: "Close the links" }).click();
    await closedInSight(page);
    await expect(sentLinks(page)).toHaveCount(0);
    await look(page, "links-closed", width, NEXT);
  });
  for (const [name, closing, words] of [
    ["found", "closed but lost", null],
    ["not-there", "lost", "We could not confirm whether that went through. The proposal, read again just now, still has a link that opens, so you can press it again."],
    ["unknown", "lost, and nothing can be read", "We could not confirm whether the links were closed, and the proposal could not be read again. Press it again once you are connected: closing them twice does no harm."],
  ] as const) {
    test(`5: closing the links, its answer lost (${name}), at ${String(width)}`, async ({ page }) => {
      await openDesk(page, { reads: ["older"], status: "sent", links: 1, closing }, width);
      await sentLinks(page).click();
      await page.locator(QUESTION).getByRole("button", { name: "Close the links" }).click();
      if (words === null) {
        await closedInSight(page);
        await look(page, `links-${name}`, width, NEXT);
        return;
      }
      await expect(page.locator(QUESTION).getByRole("alert")).toHaveText(words);
      await look(page, `links-${name}`, width, QUESTION);
      await page.locator(QUESTION).getByRole("button", { name: "Not yet" }).click();
      await expect(page.getByTestId("links-failed")).toHaveText(words);
      await look(page, `links-${name}-after`, width, NEXT);
    });
  }
  test(`5: closing the links, and the page of a closed one, at ${String(width)}`, async ({ page }) => {
    await openDesk(page, { reads: ["older"], status: "accepted", links: 1, closing: "waits" }, width);
    await sentLinks(page).click();
    await page.locator(QUESTION).getByRole("button", { name: "Close the links" }).click();
    await expect(page.locator(QUESTION).locator("[aria-busy=true]")).toHaveCount(1);
    // Its buttons are switched off meanwhile, and so may be faint: only looked at.
    await page.screenshot({ path: `${OUT}/made-out-links-closing-${String(width)}.png` });
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await stand(page, { reads: ["older"] }, { width, height: width < 600 ? 844 : 900 });
    await page.goto(`/proposal-share/${CLOSED_TOKEN}`);
    await expect(page.getByRole("heading", { name: "This proposal link isn't available" })).toBeVisible({ timeout: 90_000 });
    await expect(page.getByText("The link may have expired or been withdrawn. Please ask the venue team who sent it for a current copy.")).toBeVisible();
    await look(page, "links-page-of-a-closed-one", width, "main");
  });
}

const NO_LINK = "The client has no link that opens.";
for (const width of [320, 390, 1024, 1440]) {
  test(`6: the desk, what was there is removed, at ${String(width)}`, async ({ page }) => {
    await openDesk(page, { reads: [REMOVED] }, width);
    await expect(page.locator(DESK).getByText("The details that were here were removed on 1 March 2027. If an invoice is still to come, they are needed again.")).toBeVisible();
    await look(page, "desk-removed", width, DESK);
  });
  test(`6: the links of an archived proposal, closed for good, at ${String(width)}`, async ({ page }) => {
    await openDesk(page, { reads: ["older"], status: "archived", links: 1, behind: "paid" }, width);
    await expect(page.getByTestId("contract-version")).toBeVisible();
    await expect(page.getByTestId("deposit-state")).toContainText("Paid");
    await sentLinks(page).click();
    await expect(page.locator(QUESTION)).toContainText(
      "Nobody can open this proposal by a link you have sent, the client included, and no new link can be made for it. The client can no longer read the agreement or their payments there.");
    await look(page, "links-for-good-question", width, QUESTION);
    await page.locator(QUESTION).getByRole("button", { name: "Close the links" }).click();
    await closedInSight(page, ", and no new link can be made for it.");
    await look(page, "links-for-good", width, NEXT);
  });
  test(`6: closing the links, and a colleague has made another, at ${String(width)}`, async ({ page }) => {
    await openDesk(page, { reads: ["older"], status: "sent", links: 1, closing: "a link made since" }, width);
    await sentLinks(page).click();
    const press = page.locator(QUESTION).getByRole("button", { name: "Close the links" });
    await press.click();
    await expect(page.locator(QUESTION).getByRole("alert")).toHaveText("A new link has been made since. Nothing was closed. 2 links open this proposal now.");
    await look(page, "links-since", width, QUESTION);
    await press.click();
    await closedInSight(page);
  });
  test(`6: what the desk says once no link opens, at ${String(width)}`, async ({ page }) => {
    await openDesk(page, { reads: [GIVEN], status: "accepted", links: 1, behind: "to pay" }, width);
    await sentLinks(page).click();
    await page.locator(QUESTION).getByRole("button", { name: "Close the links" }).click();
    await closedInSight(page);
    await expect(page.getByTestId("contract-signature")).toHaveText(`Not signed yet. ${NO_LINK} Issue a new one so that they can sign.`);
    await look(page, "no-link-contract", width, "[data-testid=contract-panel]");
    await expect(page.getByTestId("deposit-state")).toHaveText(`Not paid yet. ${NO_LINK} Issue a new one so that they can pay.`);
    await look(page, "no-link-deposit", width, "[data-testid=deposit-panel]");
    await expect(page.getByTestId("proposal-conversation")).toContainText(`${NO_LINK} Issue a new one so that they can write.`);
    // The sentence alone: the box for a reply below it has letters of 14.5 px on a phone, as every box of this panel has had.
    await look(page, "no-link-conversation", width, "[data-testid=proposal-conversation] > p:first-of-type");
    await expect(page.locator(DESK)).not.toContainText("on their page");
    // Narrower than this the desk shows the proposal alone, without the list beside it.
    if (width >= 1440) await expect(page.getByTestId(`proposal-row-${PROPOSAL}`)).toContainText("links closed");
  });
  test(`6: back from the card page to a closed link, at ${String(width)}`, async ({ page }) => {
    await stand(page, { reads: ["older"] }, { width, height: width < 600 ? 844 : 900 });
    await page.goto(`/proposal-share/${CLOSED_TOKEN}?deposit=returned`);
    await expect(page.getByRole("heading", { name: "This proposal link isn't available" })).toBeVisible({ timeout: 90_000 });
    await expect(page.getByText("If you have just paid, your payment goes to the venue all the same.")).toBeVisible();
    await look(page, "links-back-from-the-card-page", width, "main");
  });
}

test("3: both forms on the narrowest phone", async ({ page }) => {
  await openClient(page, { reads: [LONG] }, 320);
  await press(page, /^Change/u);
  await look(page, "client-narrow", 320, CLIENT);
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await openDesk(page, { reads: [LONG] }, 320);
  await press(page, /^Change/u);
  await look(page, "desk-narrow", 320, DESK);
});
