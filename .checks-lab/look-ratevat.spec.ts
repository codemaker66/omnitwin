import { expect, test, type Locator, type Page } from "@playwright/test";
import type { PriceVat, VatTreatment } from "@omnitwin/types";
import { unreadableText } from "./support/readability.js";

// Pictures of a rate's VAT: the price list, a rate and its form with prices that include VAT, before VAT, and at a venue that
// is not registered, and the composer's price list; at 390 and 1440 px wide. Put beside the browser stories
// (packages/web/e2e/) to run; LAB_OUT names the folder. Every name and price is made up.
test.use({ locale: "en-GB", launchOptions: { args: ["--lang=en-GB"] } });
// The first page of a cold server takes longer than the usual half minute allows.
test.describe.configure({ timeout: 120_000 });
const OUT = process.env.LAB_OUT ?? "test-results";
const API = "http://localhost:3001";
const id = (n: number): string => `00000000-0000-4000-8000-${String(980_000 + n).padStart(12, "0")}`;
const [VENUE, HALL, SALOON, ME, PROPOSAL] = [id(1), id(2), id(3), id(91), id(51)];
const NOW = "2027-01-05T14:20:00.000Z";

const rate = (n: number, name: string, over: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: id(100 + n), venueId: VENUE, spaceId: HALL, name, type: "flat_rate", amount: "2800.00", currency: "GBP", minHours: null, minGuests: null, tiers: null,
  dayOfWeekModifiers: null, seasonalModifiers: null, appliesFrom: "19:00:00", appliesUntil: "00:30:00", isActive: true, validFrom: null, validTo: null,
  vatTreatment: null, createdAt: "2026-01-05T10:00:00.000Z", updatedAt: "2026-12-05T10:00:00.000Z", deletedAt: null,
  history: [{ action: "updated", at: "2026-12-05T10:00:00.000Z", by: "Moira Brown", summary: `Changed "${name}": VAT.` }], ...over,
});
const RATES = [
  rate(1, "Grand Hall, evening"),
  rate(2, "Grand Hall, evening with the long name that a venue gives to a summer Saturday", { amount: "3450.00", validFrom: "2027-06-01", validTo: "2027-08-31", vatTreatment: "exempt" }),
  rate(3, "Books and printed programmes", { spaceId: null, type: "per_head", amount: "4.50", appliesFrom: null, appliesUntil: null, vatTreatment: "zero" }),
  rate(4, "Saloon, afternoon", { spaceId: SALOON, amount: "900.00", appliesFrom: "12:00:00", appliesUntil: "17:00:00" }),
];
const INCLUDED: PriceVat = { basis: "included", usualTreatment: "standard" }, ADDED: PriceVat = { basis: "added", usualTreatment: "standard" };
const NOT_REGISTERED: PriceVat = { basis: "not_registered" };

interface House {
  readonly vat: PriceVat | null;
  readonly role?: "manager" | "sales";
  /** To each save of a rate: stored, refused for a colleague's answer, or no answer at all. */
  readonly save?: "stored" | "changed" | "lost";
}

async function open(page: Page, house: House, width: number, view = "pricing"): Promise<void> {
  const role = house.role ?? "manager";
  await page.setViewportSize({ width, height: width < 500 ? 844 : 900 });
  await page.clock.setFixedTime(new Date(NOW));
  await page.addInitScript(({ venueId, role: as, me }) => {
    Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
    Object.defineProperty(window, "__OMNITWIN_SEED_USER__", {
      value: { id: me, email: `${as}@look.example.test`, role: as, platformRole: "none", venueId, name: "Sam Example" }, writable: false,
    });
  }, { venueId: VENUE, role, me: ME });
  let rates = RATES;
  const rooms = [["Grand Hall", HALL], ["Saloon", SALOON]].map(([name, room], sortOrder) => ({
    id: room, name, slug: (name ?? "").toLowerCase().replace(" ", "-"), sortOrder, venueId: VENUE, widthM: "21", lengthM: "10.5", heightM: "7", floorPlanOutline: [],
  }));
  const venue = { id: VENUE, name: "The Example Rooms", slug: "example-rooms", address: "1 Example Street", logoUrl: null, brandColour: null, timezone: "Europe/London", spaces: rooms };
  const proposal = {
    id: PROPOSAL, venueId: VENUE, opportunityId: null, enquiryId: null, configurationId: null, title: "Spring dinner", status: "draft", currentVersion: 0, shareCode: null, sentAt: null,
    createdBy: ME, createdAt: NOW, updatedAt: NOW, deletedAt: null, dealTitle: null, clientName: "Ada Client", eventDate: "2027-06-12", guestCount: 120, eventType: "dinner",
    latestTotalMinor: null, latestCurrency: null, linkOpenedAt: null, sentVersion: null, lastSentAt: null, hasLink: false, linkOpen: false,
  };
  const facts = { eventDate: "2027-06-12", guestCount: 120, occasion: "dinner", roomName: "Grand Hall", roomSlug: "grand-hall" };
  await page.route(`${API}/**`, async (route) => {
    const request = route.request(), { pathname } = new URL(request.url());
    const data = (value: unknown): Promise<void> => route.fulfill({ json: { data: value } });
    const usual = house.vat === null || house.vat.basis === "not_registered" ? null : house.vat.usualTreatment;
    if (request.method() === "PATCH" && pathname.startsWith(`/venues/${VENUE}/pricing/`)) {
      const was = rates.find((one) => pathname.endsWith(String(one["id"])));
      if (house.save === "lost") return route.abort("connectionreset");
      if (house.save === "changed") {
        const theirs = { ...was, vatTreatment: "zero", updatedAt: "2027-01-05T14:18:00.000Z" };
        rates = rates.map((one) => (one === was ? theirs : one));
        return route.fulfill({ status: 409, json: { error: "Changed", code: "PRICING_RULE_CHANGED_SINCE_SEEN", details: { fields: ["vatTreatment"], rule: theirs } } });
      }
      const { seen: _seen, ...changed } = request.postDataJSON() as Record<string, unknown>;
      const next = { ...was, ...changed };
      rates = rates.map((one) => (one === was ? next : one));
      return data(next);
    }
    if (pathname === `/venues/${VENUE}/pricing-desk`) {
      return data({ venue: { id: VENUE, name: venue.name, timezone: venue.timezone }, rooms: rooms.map(({ id: room, name }) => ({ id: room, name })), rules: rates, retired: [],
        setters: ["Moira Brown", "Ross Grant"], canSetPrices: role === "manager", vat: house.vat });
    }
    if (pathname === `/venues/${VENUE}/pricing`) {
      return data(rates.map((one) => (usual === null || one["vatTreatment"] === null || one["vatTreatment"] === usual ? one : { ...one, otherVat: one["vatTreatment"] })));
    }
    if (pathname === "/venues") return data([venue]);
    if (pathname === `/venues/${VENUE}`) return data(venue);
    if (pathname === `/venues/${VENUE}/spaces`) return data(rooms);
    if (pathname === `/venues/${VENUE}/proposal-templates`) return data([]);
    if (pathname === "/proposals/desk") {
      return route.fulfill({ json: { data: [{ ...proposal, deposit: null, agreement: null }], meta: { total: 1, limit: 50, offset: 0 }, statusCounts: { draft: 1 }, depositsToCome: 0, agreementsUnsigned: 0 } });
    }
    if (pathname === `/proposals/${PROPOSAL}`) return data(proposal);
    if (pathname === `/proposals/${PROPOSAL}/versions/next`) return data({ basedOn: 0, layout: "none", facts: { saved: null, now: facts }, basis: "0".repeat(64) });
    if (pathname === `/proposals/${PROPOSAL}/event`) return data({ facts, event: null });
    if (pathname === "/ai/status") return data({ configured: false, provider: null, model: null, disabledReason: "None." });
    if (pathname === "/notifications/unread-count") return data({ unread: 0 });
    if (pathname.startsWith("/notifications") || /\/(?:history|comments)$/u.test(pathname)) return data([]);
    return route.fulfill({ status: 404, json: { error: `Not mocked: ${pathname}`, code: "NOT_FOUND" } });
  });
  await page.goto(`/dashboard?view=${view}`);
}

/** The page as a person has it, and what is too faint, too small to press or too wide in `part`. */
async function look(page: Page, name: string, width: number, part: string): Promise<void> {
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.screenshot({ path: `${OUT}/ratevat-${name}-${String(width)}.png` });
  await page.locator(part).first().screenshot({ path: `${OUT}/ratevat-${name}-${String(width)}-part.png` });
  expect.soft(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${name} at ${String(width)}: nothing runs off the side`).toBeLessThanOrEqual(1);
  expect.soft(await unreadableText(page, part, `${name} at ${String(width)}`)).toEqual([]);
  if (width < 600) {
    const small = await page.locator(part).locator("button:visible, a:visible, select:visible, input[type=text]:visible").evaluateAll((all) => all
      .map((one) => ({ what: (one.textContent ?? one.id).trim().slice(0, 40), height: Math.round(one.getBoundingClientRect().height) })).filter((one) => one.height < 44));
    expect.soft(small, `${name}: a finger's size`).toEqual([]);
  }
}
const row = (page: Page, name: RegExp): Locator => page.getByRole("button", { name });
const vat = (page: Page): Locator => page.getByRole("combobox", { name: "VAT", exact: true });
async function form(page: Page, name: RegExp): Promise<void> {
  await row(page, name).click({ timeout: 40_000 });
  await page.getByRole("button", { name: "Change this rate", exact: true }).click();
  await expect(page.locator(".pdk-form")).toBeVisible();
}
const EVENING = /^Grand Hall, evening, £/u, SUMMER = /^Grand Hall, evening with the long name/u;
const choose = (page: Page, treatment: VatTreatment | ""): Promise<unknown> => vat(page).selectOption(treatment);

for (const width of [390, 1440]) {
  test.describe(`the VAT of a rate at ${String(width)}`, () => {
    for (const [name, stands, words] of [["a-included", INCLUDED, "Prices include VAT."], ["b-before", ADDED, "Prices are before VAT."], ["c-not-registered", NOT_REGISTERED, null], ["d-not-said", null, null]] as const) {
      test(`the list, a rate and its form: ${name}`, async ({ page }) => {
        await open(page, { vat: stands }, width);
        await expect(row(page, EVENING)).toBeVisible({ timeout: 40_000 });
        if (words === null) await expect(page.getByTestId("pricing-vat")).toHaveCount(0);
        else await expect(page.getByTestId("pricing-vat")).toContainText(words);
        await look(page, `${name}-list`, width, ".enq-sheet");
        await row(page, SUMMER).click();
        await expect(page.getByText("Exempt from VAT. Kept with this rate", { exact: false })).toHaveCount(words === null ? 0 : 1);
        await look(page, `${name}-rate`, width, ".pdk-panel");
        await page.getByRole("button", { name: "Change this rate", exact: true }).click();
        await expect(vat(page)).toHaveCount(words === null ? 0 : 1);
        await look(page, `${name}-form`, width, ".pdk-panel");
        if (words === null) return;
        await choose(page, "");
        await vat(page).focus();
        await look(page, `${name}-as-usual`, width, ".pdk-panel");
        await page.getByRole("button", { name: "Save change", exact: true }).scrollIntoViewIfNeeded();
        await look(page, `${name}-when-you-save`, width, ".pdk-panel");
      });
    }

    test("somebody who cannot set prices", async ({ page }) => {
      await open(page, { vat: ADDED, role: "sales" }, width);
      await expect(page.getByTestId("pricing-vat")).toHaveText("Prices are before VAT.", { timeout: 40_000 });
      await look(page, "e-reader-list", width, ".enq-sheet");
    });

    test("a colleague's answer beside one's own, and an answer that never came", async ({ page }) => {
      await open(page, { vat: INCLUDED, save: "changed" }, width);
      await form(page, EVENING);
      await choose(page, "exempt");
      await page.getByRole("button", { name: "Save change", exact: true }).click();
      await expect(page.getByText("Saved elsewhere: 0%")).toBeVisible({ timeout: 20_000 });
      await look(page, "f-colleague", width, ".pdk-panel");
      await page.unrouteAll({ behavior: "ignoreErrors" });
      await open(page, { vat: INCLUDED, save: "lost" }, width);
      await form(page, EVENING);
      await choose(page, "exempt");
      await page.getByRole("button", { name: "Save change", exact: true }).click();
      await expect(page.getByText("read again just now, does not have it", { exact: false })).toBeVisible({ timeout: 40_000 });
      await look(page, "g-not-there", width, ".pdk-panel");
    });

    test("the composer's price list", async ({ page }) => {
      await open(page, { vat: ADDED }, width, `proposals&proposal=${PROPOSAL}`);
      await page.getByTestId("price-list-toggle").click({ timeout: 40_000 });
      await expect(page.getByTestId(`price-${id(102)}`)).toContainText("Exempt from VAT", { timeout: 20_000 });
      await page.getByTestId("price-list").scrollIntoViewIfNeeded();
      await look(page, "h-composer", width, ".pr-prices");
    });
  });
}
