import { expect, test, type Page } from "@playwright/test";
import { CreateQuoteSchema, ProposalVersionPayloadSchema, quoteMoney, type ProposalVersionPayload, type VatTreatment, type VenueVat } from "@omnitwin/types";
import { unreadableText } from "./support/readability.js";

// Pictures of VAT on a quote: the composer at a venue whose prices include VAT, are before it, that has not said and that is not
// registered; the tick set and cleared; the two refusals and the next press; a next version, begun from one that said nothing of VAT and
// from one with VAT in its prices; what is said before such a version goes; an answer that could not be read; and the client's page and its print of
// the very quote that the composer wrote. At 390 and 1440 px wide, and the composer's foot at 320 by 568. Put beside the browser
// stories (packages/web/e2e/) to run; LAB_OUT names the folder. Every name and price is made up.
test.use({ locale: "en-GB", launchOptions: { args: ["--lang=en-GB"] } });
// The first page of a cold server takes longer than the usual half minute allows.
test.describe.configure({ timeout: 120_000 });
const OUT = process.env.LAB_OUT ?? "test-results";
const API = "http://localhost:3001";
const id = (n: number): string => `00000000-0000-4000-8000-${String(990_000 + n).padStart(12, "0")}`;
const [VENUE, HALL, ME, PROPOSAL, QUOTE] = [id(1), id(2), id(91), id(51), id(61)];
const TOKEN = "clientQuoteVatToken_0123456789abcdefghijklmnopqrstuv";
const NOW = "2027-01-05T14:20:00.000Z", TURNED_AT = "2027-01-05T14:05:00.000Z", DAY = "2027-01-05";

type Registered = Exclude<VenueVat, { basis: "not_registered" }>;
const registered = (over: Partial<Registered> = {}): Registered => ({ basis: "included", number: "GB123456789", usualTreatment: "standard", wholeBookingOccasions: [], ...over });
const INCLUDED = registered(), ADDED = registered({ basis: "added" }), WEDDINGS = registered({ wholeBookingOccasions: ["wedding"] });

interface House {
  /** How the venue stands with VAT, as the composer first reads it. */
  readonly vat: VenueVat | null;
  /** And from the first save on, where a colleague has changed it meanwhile. */
  readonly turned?: VenueVat;
  /** The server's sum is a penny of VAT more than the page's, as at another rate. */
  readonly drifts?: true;
  readonly occasion?: "conference" | "wedding";
  readonly role?: "manager" | "sales";
  /** A first version that is there already, and how the client reads it. */
  readonly before?: ProposalVersionPayload;
  readonly organisation?: true;
  /** The first answer about the venue's VAT is a failure. */
  readonly unread?: true;
}
interface Kept { version: ProposalVersionPayload | null }

const price = (n: number, name: string, type: string, amount: string, vatTreatment: VatTreatment | null, spaceId: string | null): Record<string, unknown> => ({
  id: id(100 + n), venueId: VENUE, spaceId, name, type, amount, currency: "GBP", minHours: null, minGuests: null, tiers: null, dayOfWeekModifiers: null, seasonalModifiers: null,
  appliesFrom: null, appliesUntil: null, isActive: true, validFrom: null, validTo: null, vatTreatment, createdAt: "2026-01-05T10:00:00.000Z", updatedAt: "2026-12-05T10:00:00.000Z", deletedAt: null,
});
const PRICES = [price(1, "Meeting room", "flat_rate", "450.00", "exempt", HALL), price(2, "Lunch", "per_head", "18.50", null, null), price(3, "Technician", "per_hour", "35.00", null, null), price(4, "Projector", "flat_rate", "60.00", "standard", null)];

async function open(page: Page, house: House, size: { readonly width: number; readonly height: number }): Promise<Kept> {
  const role = house.role ?? "manager", occasion = house.occasion ?? "conference";
  const kept: Kept = { version: house.before ?? null };
  let stands: VenueVat | null = house.vat, saves = 0, reads = 0;
  await page.setViewportSize(size);
  await page.clock.setFixedTime(new Date(NOW));
  await page.addInitScript(({ venueId, role: as, me }) => {
    Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
    Object.defineProperty(window, "__OMNITWIN_SEED_USER__", {
      value: { id: me, email: `${as}@look.example.test`, role: as, platformRole: "none", venueId, name: "Sam Example" }, writable: false,
    });
  }, { venueId: VENUE, role, me: ME });
  const rooms = [{ id: HALL, name: "Grand Hall", slug: "grand-hall", sortOrder: 0, venueId: VENUE, widthM: "21", lengthM: "10.5", heightM: "7", floorPlanOutline: [] }];
  const venue = { id: VENUE, name: "The Example Rooms", slug: "example-rooms", address: "1 Example Street", logoUrl: null, brandColour: null, timezone: "Europe/London", spaces: rooms };
  const facts = { eventDate: "2027-06-12", guestCount: 40, occasion, roomName: "Grand Hall", roomSlug: "grand-hall" };
  const proposal = (): Record<string, unknown> => ({
    id: PROPOSAL, venueId: VENUE, opportunityId: null, enquiryId: null, configurationId: null, title: "Midsummer day", status: "draft", currentVersion: kept.version === null ? 0 : 1, shareCode: null,
    sentAt: null, createdBy: ME, createdAt: NOW, updatedAt: NOW, deletedAt: null, dealTitle: null, clientName: "Ada Client", eventDate: facts.eventDate, guestCount: 40, eventType: occasion,
    latestTotalMinor: kept.version?.quote?.totalMinor ?? null, latestCurrency: kept.version === null ? null : "GBP", linkOpenedAt: null, sentVersion: null, lastSentAt: null, hasLink: false, linkOpen: false,
    latestVatUnstated: kept.version !== null && kept.version.quote?.vat === undefined && stands !== null && stands.basis !== "not_registered" ? stands.basis : null, deposit: null, agreement: null,
  });
  await page.route(`${API}/**`, async (route) => {
    const request = route.request(), { pathname } = new URL(request.url());
    const data = (value: unknown, status = 200): Promise<void> => route.fulfill({ status, json: { data: value } });
    const refuse = (code: string, details: unknown): Promise<void> => route.fulfill({ status: 409, json: { error: "Not saved", code, details } });
    if (pathname === "/quotes" && request.method() === "POST") {
      saves += 1;
      if (house.turned !== undefined) stands = house.turned;
      const { vat, lineItems, name } = CreateQuoteSchema.parse(request.postDataJSON());
      const since = house.turned === undefined ? null : TURNED_AT;
      if (vat !== undefined && vat.basis !== stands?.basis) return refuse("VENUE_VAT_CHANGED", { vat: stands, since, vatMinor: null, totalMinor: null });
      const money = quoteMoney(vat?.basis ?? "not_registered", lineItems.map((line) => ({ lineTotalMinor: line.quantity * line.unitAmountMinor, treatment: line.vatTreatment ?? "outside" })), DAY);
      if (house.drifts === true && saves === 1) return refuse("QUOTE_TOTAL_CHANGED", { vat: stands, since: null, vatMinor: money.vatMinor + 1, totalMinor: money.totalMinor + (vat?.basis === "added" ? 1 : 0) });
      return data({
        id: QUOTE, venueId: VENUE, opportunityId: null, proposalId: PROPOSAL, enquiryId: null, spaceId: null, name, status: "draft", currency: "GBP", subtotalMinor: money.subtotalMinor,
        totalMinor: vat?.totalMinor ?? money.totalMinor, vatBasis: vat?.basis ?? null, vatMinor: vat?.vatMinor ?? null, validUntil: null, supersededByQuoteId: null, notes: null, createdBy: ME, createdAt: NOW, updatedAt: NOW, deletedAt: null,
        lineItems: lineItems.map((line, index) => ({
          id: id(200 + index), quoteId: QUOTE, pricingRuleId: line.pricingRuleId ?? null, description: line.description, quantity: line.quantity, unitAmountMinor: line.unitAmountMinor,
          lineTotalMinor: line.quantity * line.unitAmountMinor, sortOrder: index, vatTreatment: line.vatTreatment ?? null, vatRateBp: money.lineVat?.[index]?.rateBasisPoints ?? null, vatMinor: money.lineVat?.[index]?.vatMinor ?? null,
        })),
      }, 201);
    }
    const version = (): Record<string, unknown> => ({ id: id(71), proposalId: PROPOSAL, version: 1, payload: kept.version, sourceHash: "a".repeat(64), createdBy: ME, createdAt: NOW });
    if (pathname === `/proposals/${PROPOSAL}/versions` && request.method() === "POST") {
      // Held to what a version may be, as the API holds it.
      kept.version = ProposalVersionPayloadSchema.parse(request.postDataJSON());
      return data(version(), 201);
    }
    if (pathname === `/proposals/${PROPOSAL}/versions/latest` && kept.version !== null) return data(version());
    if (pathname === `/proposal-share/${TOKEN}` && kept.version !== null) {
      const { quote } = kept.version;
      return data({
        title: "Midsummer day", status: "sent", sentAt: NOW, venueName: venue.name, venueSlug: venue.slug, venueAddress: venue.address, preparedAt: NOW, facts, accepted: null,
        clientMessage: "Thank you for asking us. Here is your day.", capacityNote: null, quote, version: 1, comments: [], ...(house.organisation === true ? { saysBeforeVat: true } : {}),
      });
    }
    if (pathname === `/venues/${VENUE}/billing-details`) {
      reads += 1;
      if (house.unread === true && reads === 1) return route.fulfill({ status: 500, json: { error: "Failed", code: "INTERNAL" } });
      return data({ legalName: null, billingAddress: null, companyNumber: null, billContact: null, vat: stands, revision: 1, updatedAt: NOW, updatedBy: "Moira Brown" });
    }
    if (pathname === `/venues/${VENUE}/pricing`) {
      const usual = stands === null || stands.basis === "not_registered" ? null : stands.usualTreatment;
      return route.fulfill({ json: { vat: stands, data: PRICES.map((one) => (usual === null || one["vatTreatment"] === null || one["vatTreatment"] === usual ? one : { ...one, otherVat: one["vatTreatment"] })) } });
    }
    if (pathname === "/venues") return data([venue]);
    if (pathname === `/venues/${VENUE}`) return data(venue);
    if (pathname === `/venues/${VENUE}/spaces`) return data(rooms);
    if (pathname === `/venues/${VENUE}/proposal-templates`) return data([]);
    if (pathname === "/proposals/desk") {
      return route.fulfill({ json: { data: [proposal()], meta: { total: 1, limit: 50, offset: 0 }, statusCounts: { draft: 1 }, depositsToCome: 0, agreementsUnsigned: 0 } });
    }
    if (pathname === `/proposals/${PROPOSAL}`) return data(proposal());
    if (pathname === `/proposals/${PROPOSAL}/versions/next`) return data({ basedOn: kept.version === null ? 0 : 1, layout: "none", facts: { saved: kept.version === null ? null : facts, now: facts }, basis: "0".repeat(64) });
    if (pathname === `/proposals/${PROPOSAL}/event`) return data({ facts, event: null });
    if (pathname === "/ai/status") return data({ configured: false, provider: null, model: null, disabledReason: "None." });
    if (pathname === "/notifications/unread-count") return data({ unread: 0 });
    if (pathname.startsWith("/notifications") || /\/(?:history|comments)$/u.test(pathname)) return data([]);
    return route.fulfill({ status: 404, json: { error: `Not mocked: ${pathname}`, code: "NOT_FOUND" } });
  });
  await page.goto(`/dashboard?view=proposals&proposal=${PROPOSAL}`);
  await expect(page.getByTestId("composer")).toBeVisible({ timeout: 60_000 });
  return kept;
}

/** The page as a person has it, and what is too faint, too small to press or too wide in `part`. */
async function look(page: Page, name: string, width: number, part: string): Promise<void> {
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.screenshot({ path: `${OUT}/quotevat-${name}-${String(width)}.png` });
  await page.locator(part).first().screenshot({ path: `${OUT}/quotevat-${name}-${String(width)}-part.png` });
  expect.soft(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${name} at ${String(width)}: nothing runs off the side`).toBeLessThanOrEqual(1);
  expect.soft(await unreadableText(page, part, `${name} at ${String(width)}`)).toEqual([]);
  // "Back to proposals" is 36 px high, older than all of this, and a change of its own.
  if (width < 600) {
    const small = await page.locator(part).locator("button:visible, a:visible, select:visible, input[type=text]:visible, label:has(input[type=checkbox]):visible").evaluateAll((all) => all
      .map((one) => ({ what: (one.textContent ?? one.id).trim().slice(0, 40), height: Math.round(one.getBoundingClientRect().height) })).filter((one) => one.height < 44 && one.what !== "Back to proposals"));
    expect.soft(small, `${name}: a finger's size`).toEqual([]);
  }
}
const COMPOSER = "[data-testid=composer]";
const total = (page: Page) => page.getByTestId("quote-total");
/** The room, lunch for forty and four hours of a technician, from the list: five presses and one field. */
async function priceTheDay(page: Page): Promise<void> {
  await page.getByTestId("price-list-toggle").click();
  for (const one of PRICES.slice(0, 3)) await page.getByTestId(`price-${String(one["id"])}`).click();
  await page.getByTestId("quote-qty-2").fill("4");
}
/** What the client reads of the very quote that was just saved, and what they print of it. */
async function clientReads(page: Page, name: string, width: number, words: readonly string[]): Promise<void> {
  await page.goto(`/proposal-share/${TOKEN}`);
  const quote = page.getByTestId("proposal-total");
  await expect(quote).toBeVisible({ timeout: 60_000 });
  await expect(quote).toHaveText(words.join(""));
  await quote.scrollIntoViewIfNeeded();
  await look(page, `${name}-client`, width, "section:has([data-testid=proposal-total])");
  if (width < 600) return;
  await page.emulateMedia({ media: "print" });
  await page.pdf({ path: `${OUT}/quotevat-${name}-client.pdf`, format: "A4", printBackground: true });
  await page.screenshot({ path: `${OUT}/quotevat-${name}-client-print.png`, fullPage: true });
  await page.emulateMedia({ media: "screen" });
}

const NO_VAT = "Items marked “no\u00a0VAT” carry none.";
const STANDS = [
  ["a-included", { vat: INCLUDED }, "Comes to £1,330.00, including £146.66 VAT.", ["Total£1,330.00", `VAT is included: £146.66 at 20%. ${NO_VAT}`]],
  ["b-before", { vat: ADDED, organisation: true }, "Comes to £1,506.00: £1,330.00 and £176.00 VAT.", ["Total£1,506.00", `VAT is included: £176.00 at 20%. ${NO_VAT}`, "Before VAT: £1,330.00."]],
  ["c-not-said", { vat: null }, "Comes to £1,330.00. VAT is not stated. State it in Venue settings", ["Total£1,330.00"]],
  ["d-not-said-sales", { vat: null, role: "sales" }, "Comes to £1,330.00. VAT is not stated.", ["Total£1,330.00"]],
  ["e-not-registered", { vat: { basis: "not_registered" } }, "Comes to £1,330.00.", ["Total£1,330.00"]],
] as const satisfies readonly (readonly [string, House, string, readonly string[]])[];

for (const width of [390, 1440]) {
  const size = { width, height: width < 500 ? 844 : 900 };
  test.describe(`VAT on a quote at ${String(width)}`, () => {
    for (const [name, house, words, client] of STANDS) {
      test(`the composer and what its client reads: ${name}`, async ({ page }) => {
        await open(page, house, size);
        await priceTheDay(page);
        await expect(total(page)).toHaveText(words);
        await look(page, name, width, COMPOSER);
        if (name === "a-included") {
          await page.getByTestId("quote-vat-0").click();
          await expect(page.getByRole("group", { name: "How line 1 stands with VAT" })).toBeVisible();
          await page.getByTestId("quote-vat-0").scrollIntoViewIfNeeded();
          await look(page, `${name}-answers`, width, COMPOSER);
          await page.keyboard.press("Escape");
          await expect(page.getByTestId("quote-vat-0")).toBeFocused();
        }
        await page.getByTestId("composer-save").click();
        await expect(page.getByText("Version 1 is saved.")).toBeVisible({ timeout: 30_000 });
        await look(page, `${name}-saved`, width, ".pr-panel, [data-testid=composer]");
        await clientReads(page, name, width, client);
      });
    }

    test("a wedding, where the venue has said that everything is at one rate", async ({ page }) => {
      await open(page, { vat: WEDDINGS, occasion: "wedding" }, size);
      await priceTheDay(page);
      await expect(page.getByTestId("quote-whole")).toBeChecked();
      await expect(total(page)).toHaveText("Comes to £1,330.00, including £221.66 VAT.");
      await expect(page.getByTestId("composer").getByText("Set for a wedding, as in the venue's settings.")).toBeVisible();
      await expect(page.getByTestId("price-list")).toContainText("Prices include VAT.For a wedding everything is at 20% VAT.");
      await expect(page.getByTestId("price-list")).not.toContainText("Exempt from VAT");
      await look(page, "f-wedding", width, COMPOSER);
      await page.getByTestId("quote-whole").uncheck();
      await expect(total(page)).toHaveText("Comes to £1,330.00, including £146.66 VAT.");
      await expect(page.getByTestId("price-list")).toContainText("Exempt from VAT");
      await look(page, "g-wedding-cleared", width, COMPOSER);
    });

    for (const [name, basis, words] of [["l-list-before", "added", "20% VAT, not in this price"], ["m-list-included", "included", "20% VAT, included"]] as const) {
      test(`the price list where the usual is exempt and one price is not: ${name}`, async ({ page }) => {
        await open(page, { vat: registered({ basis, usualTreatment: "exempt" }) }, size);
        await page.getByTestId("price-list-toggle").click();
        await expect(page.getByTestId("price-list")).toContainText("Prices are exempt from VAT unless one says otherwise.");
        await expect(page.getByTestId(`price-${id(104)}`)).toHaveText(`Projector£60${words}`);
        await page.getByTestId("price-list").scrollIntoViewIfNeeded();
        await look(page, name, width, COMPOSER);
      });
    }

    test("a colleague's change of the venue's answer meanwhile, and the press that takes it", async ({ page }) => {
      const kept = await open(page, { vat: INCLUDED, turned: ADDED }, size);
      await priceTheDay(page);
      await page.getByTestId("composer-save").click();
      await expect(total(page)).toHaveText("Comes to £1,506.00: £1,330.00 and £176.00 VAT.", { timeout: 30_000 });
      await expect(page.getByTestId("composer")).toContainText("so this quote comes to £1,506.00 instead of £1,330.00. Nothing is saved yet. Save again if that is right.");
      await expect(page.getByTestId("price-list")).toContainText("Prices are before VAT, 20% unless a price says otherwise.");
      await look(page, "h-venue-turned", width, COMPOSER);
      await page.getByTestId("composer-save").click();
      await expect(page.getByText("Version 1 is saved.")).toBeVisible({ timeout: 30_000 });
      expect(kept.version?.quote).toMatchObject({ totalMinor: 150_600, vat: { basis: "added", vatMinor: 17_600 } });
    });

    test("another sum at the server, and the press that takes it", async ({ page }) => {
      const kept = await open(page, { vat: ADDED, drifts: true }, size);
      await priceTheDay(page);
      await page.getByTestId("composer-save").click();
      await expect(page.getByTestId("composer")).toContainText("The quote comes to £1,506.01, not £1,506.00 as this page had it. Nothing is saved yet. Save again to take £1,506.01.", { timeout: 30_000 });
      await look(page, "i-other-sum", width, COMPOSER);
      expect(kept.version).toBeNull();
    });

    test("the next version of a quote that said nothing of VAT", async ({ page }) => {
      const before = ProposalVersionPayloadSchema.parse({
        schemaVersion: "venviewer.proposal-version.v1", title: "Midsummer day", clientMessage: "Here is your day.", configurationId: null, layoutRevision: null, capacityNote: null,
        quote: { quoteId: null, currency: "GBP", subtotalMinor: 119_000, totalMinor: 119_000, lineItems: [
          { description: "Meeting room", quantity: 1, unitAmountMinor: 45_000, lineTotalMinor: 45_000 }, { description: "Lunch", quantity: 40, unitAmountMinor: 1_850, lineTotalMinor: 74_000 }] },
      });
      await open(page, { vat: ADDED, before }, size);
      await expect(page.getByTestId("composer")).toContainText("This version changes the quote from £1,190.00 to £1,428.00: VAT is stated for the first time. If a price already has VAT in it, write it without.", { timeout: 30_000 });
      await look(page, "j-stated-first", width, COMPOSER);
      // The version that says nothing may still be sent: what that is worth is said first.
      await page.getByRole("button", { name: "Send to the client…" }).click();
      const asks = page.getByText("Version 1 comes to £1,190.00 and does not say whether VAT is in that. The venue's prices are before VAT now. Save a new version before it goes, and write any price that already has VAT in it without.");
      await expect(asks).toBeVisible();
      await asks.scrollIntoViewIfNeeded();
      await look(page, "n-before-it-goes", width, ".pr-panel, [data-testid=composer]");
    });

    test("the next version of a quote that had VAT in its prices", async ({ page }) => {
      const at20 = (vatMinor: number) => ({ treatment: "standard" as const, rateBasisPoints: 2000, vatMinor });
      const before = ProposalVersionPayloadSchema.parse({
        schemaVersion: "venviewer.proposal-version.v1", title: "Midsummer day", clientMessage: "Here is your day.", configurationId: null, layoutRevision: null, capacityNote: null,
        quote: { quoteId: null, currency: "GBP", subtotalMinor: 119_000, totalMinor: 119_000, vat: { basis: "included", vatMinor: 12_333 }, lineItems: [
          { description: "Meeting room", quantity: 1, unitAmountMinor: 45_000, lineTotalMinor: 45_000, vat: { treatment: "exempt", rateBasisPoints: 0, vatMinor: 0 } },
          { description: "Lunch", quantity: 40, unitAmountMinor: 1_850, lineTotalMinor: 74_000, vat: at20(12_333) }] },
      });
      await open(page, { vat: ADDED, before }, size);
      const asks = "Its prices had VAT in them: write them without, or it is charged twice.";
      await expect(page.getByTestId("composer-start")).toContainText(asks, { timeout: 30_000 });
      await look(page, "o-prices-had-vat", width, COMPOSER);
      await page.getByTestId("quote-price-1").fill("15.42");
      await expect(page.getByTestId("composer-start")).not.toContainText(asks);
    });

    test("an answer about VAT that could not be read, and Try again", async ({ page }) => {
      await open(page, { vat: INCLUDED, unread: true }, size);
      await priceTheDay(page);
      await expect(page.getByTestId("quote-total-unread")).toBeVisible({ timeout: 30_000 });
      await look(page, "p-unread", width, COMPOSER);
      await page.getByTestId("quote-vat-retry").focus();
      await page.keyboard.press("Enter");
      await expect(total(page)).toHaveText("Comes to £1,330.00, including £146.66 VAT.");
      await expect(total(page)).toBeFocused();
      await look(page, "q-read-again", width, COMPOSER);
    });
  });
}

// The desk stands beside the menu here: the composer is at its narrowest that is not a phone's.
for (const width of [1024, 1280]) {
  test(`how each line stands with VAT, and the five answers, at ${String(width)}`, async ({ page }) => {
    await open(page, { vat: ADDED }, { width, height: 800 });
    await priceTheDay(page);
    await expect(total(page)).toHaveText("Comes to £1,506.00: £1,330.00 and £176.00 VAT.");
    await page.getByTestId("quote-vat-0").click();
    await expect(page.getByRole("group", { name: "How line 1 stands with VAT" })).toBeVisible();
    await page.getByTestId("quote-vat-0").scrollIntoViewIfNeeded();
    await look(page, "r-answers", width, COMPOSER);
  });
}

test("the composer's foot on the smallest phone", async ({ page }) => {
  await open(page, { vat: ADDED }, { width: 320, height: 568 });
  await priceTheDay(page);
  await expect(total(page)).toHaveText("Comes to £1,506.00: £1,330.00 and £176.00 VAT.");
  await page.getByTestId("composer-save").scrollIntoViewIfNeeded();
  await look(page, "k-foot", 320, COMPOSER);
  // The total and the press that saves it are on one screen together.
  const [sum, press] = [await total(page).boundingBox(), await page.getByTestId("composer-save").boundingBox()];
  expect((press?.y ?? 9_999) + (press?.height ?? 0) - (sum?.y ?? 0)).toBeLessThan(568);
});
