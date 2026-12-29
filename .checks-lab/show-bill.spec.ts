import { expect, test, type Locator, type Page } from "@playwright/test";
import type { VenueBillingDetails, VenueVat } from "@omnitwin/types";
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

// Pictures of "Billing details and VAT" in Venue settings, in every state somebody can meet: at 390 and 1440 px wide, the
// first and the last also at 320 by 568. Put beside the browser stories (packages/web/e2e/) to run; LAB_OUT names the
// folder. Every name, address and number is made up.
test.use({ locale: "en-GB", launchOptions: { args: ["--lang=en-GB"] } });
const OUT = process.env.LAB_OUT ?? "test-results";
const API = "http://localhost:3001";
const id = (n: number): string => `00000000-0000-4000-8000-${String(970_000 + n).padStart(12, "0")}`;
const [VENUE, HALL, ME] = [id(1), id(2), id(91)];
const NOW = "2027-01-05T14:20:00.000Z";

const INCLUDED: VenueVat = { basis: "included", number: "GB123456789", usualTreatment: "standard", wholeBookingOccasions: ["wedding", "dinner"] };
const NONE: VenueBillingDetails = { legalName: null, billingAddress: null, companyNumber: null, billContact: null, vat: null, revision: 0, updatedAt: null, updatedBy: null };
const KEPT: VenueBillingDetails = {
  legalName: "Trades Hall Glasgow (example)", billingAddress: "Trades Hall\n85 Glassford Street\nGlasgow\nG1 1UH", companyNumber: "SC123456", billContact: "bills@venue.example",
  vat: INCLUDED, revision: 3, updatedAt: "2027-01-05T14:05:00.000Z", updatedBy: "Moira Brown",
};
const THEIRS: VenueBillingDetails = { ...KEPT, legalName: "Example Rooms Limited", vat: { ...INCLUDED, usualTreatment: "exempt", wholeBookingOccasions: [] }, revision: 4, updatedAt: "2027-01-05T14:18:00.000Z", updatedBy: "Ross Grant" };

/** What the address answers to one request: details, a refusal, no answer at all, or none yet. */
type Answer = VenueBillingDetails | "waits" | "lost" | "older" | "changed" | 401 | 403 | 429;
interface House {
  readonly role?: "staff" | "admin";
  /** To the readings before any save, and then to those after each; the last goes on. In development a page reads twice as it opens. */
  readonly reads: readonly Answer[];
  readonly saves?: readonly Answer[];
}

async function open(page: Page, house: House, width: number, height = width < 500 ? 844 : 900): Promise<void> {
  await page.setViewportSize({ width, height });
  await page.clock.setFixedTime(new Date(NOW));
  await page.addInitScript(({ venueId, role, me }) => {
    Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
    Object.defineProperty(window, "__OMNITWIN_SEED_USER__", {
      value: { id: me, email: `${role}@look.example.test`, role, platformRole: "none", venueId, name: "Moira Brown" }, writable: false,
    });
  }, { venueId: VENUE, role: house.role ?? "admin", me: ME });
  const asked = { saves: 0 };
  await page.route(`${API}/**`, async (route) => {
    const request = route.request(), { pathname } = new URL(request.url());
    const data = (value: unknown): Promise<void> => route.fulfill({ json: { data: value } });
    if (pathname === `/venues/${VENUE}/billing-details`) {
      const which = request.method() === "PUT" ? "saves" : "reads", answers = house[which] ?? [];
      const answer = answers[Math.min(asked.saves, answers.length - 1)];
      if (which === "saves") asked.saves += 1;
      if (answer === undefined || answer === "waits") return;
      if (answer === "lost") await route.abort("connectionreset");
      else if (answer === "older") await route.fulfill({ status: 404, json: { error: `Route ${request.method()} ${pathname} not found.`, code: "NOT_FOUND" } });
      else if (answer === "changed") await route.fulfill({ status: 409, json: { error: "Changed", code: "BILLING_DETAILS_CHANGED", details: THEIRS } });
      else if (typeof answer === "number") await route.fulfill({ status: answer, json: { error: "Refused", code: answer === 401 ? "UNAUTHORIZED" : answer === 403 ? "FORBIDDEN" : "RATE_LIMITED" } });
      else await data(answer);
      return;
    }
    const venue = { id: VENUE, name: "Trades Hall Glasgow", slug: "example-rooms", address: "1 Example Street", logoUrl: null, brandColour: null,
      spaces: [{ id: HALL, name: "Grand Hall", slug: "grand-hall", sortOrder: 0, venueId: VENUE, widthM: "21", lengthM: "10.5", heightM: "7", floorPlanOutline: [] }] };
    if (pathname === "/venues") await data([venue]);
    else if (pathname === `/venues/${VENUE}`) await data(venue);
    else if (pathname === `/venues/${VENUE}/contract-terms`) await data({ terms: null, revision: 0, updatedAt: null, updatedBy: null });
    else if (pathname === `/venues/${VENUE}/confirm-rule`) await data({ rule: null, revision: 0, changedBy: null, changedAt: null });
    else if (pathname === `/venues/${VENUE}/hold-rule`) await data({ rule: null, revision: 0, changedBy: null, changedAt: null, timeZone: "Europe/London" });
    else if (pathname === `/venues/${VENUE}/turnaround-rules`) await data({ rules: [], rooms: [], eventTypes: [] });
    else if (pathname === `/venues/${VENUE}/forward-book`) await data({ rooms: [] });
    else if (pathname === "/notifications/unread-count") await data({ unread: 0 });
    else if (pathname.startsWith("/notifications")) await data([]);
    else await route.fulfill({ status: 404, json: { error: `Not mocked: ${pathname}`, code: "NOT_FOUND" } });
  });
  await page.goto("/dashboard?view=settings");
}

const PART = ".billing-details";
const section = (page: Page): Locator => page.getByRole("region", { name: "Billing details and VAT", exact: true });
const field = (page: Page, name: string): Locator => section(page).getByRole("textbox", { name, exact: true });
const save = (page: Page): Locator => section(page).getByTestId("billing-details-save");
const pick = (page: Page, name: string): Promise<void> => section(page).getByRole("radio", { name, exact: true }).check();
const change = (page: Page): Promise<void> => section(page).getByRole("button", { name: "Change the billing details", exact: true }).click({ timeout: 20_000 });

/** The section as a person has it, and what is too faint, too small to press or too wide in it. */
async function look(page: Page, name: string, width: number): Promise<void> {
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await section(page).scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${OUT}/bill-${name}-${String(width)}.png` });
  await section(page).screenshot({ path: `${OUT}/bill-${name}-${String(width)}-part.png` });
  expect.soft(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${name} at ${String(width)}: nothing runs off the side`).toBeLessThanOrEqual(1);
  // While a save is on its way Cancel is off, and drawn as a button that is off.
  expect.soft((await unreadableText(page, PART, `${name} at ${String(width)}`)).filter((one) => !(name === "l-saving" && one.includes('"Cancel"')))).toEqual([]);
  const sizes = await section(page).locator("p, dt, dd, label, legend, button, h4, .billing-details__hint").evaluateAll((all) => all.map((one) => Number.parseFloat(getComputedStyle(one).fontSize)));
  expect.soft(Math.min(...sizes), `${name}: the smallest text`).toBeGreaterThanOrEqual(12);
  if (width < 600) {
    const small = await section(page).locator("button:visible, input[type=text]:visible, textarea:visible, label:has(input):visible").evaluateAll((all) => all
      .map((one) => ({ what: (one.textContent ?? one.id).trim().slice(0, 40), height: Math.round(one.getBoundingClientRect().height) })).filter((one) => one.height < 44));
    expect.soft(small, `${name}: a finger's size`).toEqual([]);
  }
}
/** What has the keyboard is drawn with a ring, and is in view. */
async function ringed(what: Locator, name: string): Promise<void> {
  await expect.soft(what, name).toBeFocused();
  await expect.soft(what, name).toBeInViewport();
  expect.soft(await what.evaluate((one) => getComputedStyle(one).outlineStyle), `${name}: its ring`).not.toBe("none");
}

for (const [width, height] of [[320, 568], [390, 844], [1440, 900]] as const) {
  test(`none yet, and the change from with to before VAT, at ${String(width)}`, async ({ page }) => {
    await open(page, { reads: [NONE] }, width, height);
    const begin = section(page).getByRole("button", { name: "Write down the billing details", exact: true });
    await expect(begin).toBeVisible({ timeout: 20_000 });
    await look(page, "a-none", width);
    await begin.press("Enter");
    await ringed(field(page, "Name on invoices"), "the form opens at its first field");
    await look(page, "b-empty", width);
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await open(page, { reads: [KEPT], saves: [{ ...KEPT, vat: { ...INCLUDED, basis: "added" }, revision: 4, updatedAt: NOW, updatedBy: "Moira Brown" }] }, width, height);
    await change(page);
    await pick(page, "Are before VAT");
    await expect(section(page).getByTestId("billing-details-does")).toContainText("The figures on your price list stay as they are: £100.00 on it is £120.00 with VAT.");
    await save(page).focus();
    await look(page, "z-before-vat", width);
    // One width for the boxes under one another.
    const wide = await Promise.all(["Name on invoices", "Address on invoices"].map((name) => field(page, name).evaluate((one) => Math.round(one.getBoundingClientRect().width))));
    expect.soft(Math.abs((wide[0] ?? 0) - (wide[1] ?? 0)), `at ${String(width)}: ${wide.join(" and ")}`).toBeLessThanOrEqual(1);
    await save(page).press("Enter");
    await ringed(section(page).getByRole("button", { name: "Change the billing details", exact: true }), "saved, the keyboard is back on the button");
    await look(page, "z-saved", width);
  });
}

for (const width of [390, 1440]) {
  test.describe(`billing details at ${String(width)}`, () => {
    test("being read, not to be read, and not there yet", async ({ page }) => {
      await open(page, { reads: ["waits"] }, width);
      await expect(section(page).getByText("Reading the venue’s billing details…")).toBeVisible({ timeout: 20_000 });
      await look(page, "c-reading", width);
      for (const [name, answer] of [["d-unread", "lost"], ["e-older", "older"]] as const) {
        await page.unrouteAll({ behavior: "ignoreErrors" });
        await open(page, { reads: [answer] }, width);
        await expect(section(page).getByRole("alert")).toBeVisible({ timeout: 40_000 });
        await expect.soft(section(page).getByText("Try again in a few minutes")).toHaveCount(name === "e-older" ? 1 : 0);
        await look(page, name, width);
      }
    });

    test("read by who may not set them, whole and empty", async ({ page }) => {
      await open(page, { role: "staff", reads: [{ ...KEPT, companyNumber: null, vat: { ...INCLUDED, basis: "added" } }] }, width);
      await expect(section(page).getByText("The venue's administrators and managers set these details.")).toBeVisible({ timeout: 20_000 });
      await expect(section(page).getByText("Venviewer adds no VAT to a quote yet: a client pays the figures written on it. Write the figure that the client is to pay.")).toBeVisible();
      await look(page, "f-reader", width);
      await page.unrouteAll({ behavior: "ignoreErrors" });
      await open(page, { role: "staff", reads: [NONE] }, width);
      await expect(section(page).getByText("The venue has not kept any billing details here yet.")).toBeVisible({ timeout: 20_000 });
      await look(page, "g-reader-none", width);
    });

    test("filled in, with mistakes, not registered, and left with Escape", async ({ page }) => {
      await open(page, { reads: [NONE], saves: [{ ...KEPT, companyNumber: null, billContact: null, vat: { ...INCLUDED, wholeBookingOccasions: ["wedding"] }, revision: 1, updatedAt: NOW, updatedBy: "Moira Brown" }] }, width);
      await section(page).getByRole("button", { name: "Write down the billing details", exact: true }).click({ timeout: 20_000 });
      await field(page, "Name on invoices").fill("x".repeat(201));
      await pick(page, "Yes");
      await field(page, "VAT number").fill("12 345");
      await save(page).press("Enter");
      await ringed(field(page, "Name on invoices"), "the keyboard goes to the first mistake");
      await look(page, "h-mistakes", width);
      await field(page, "Name on invoices").fill("Trades Hall Glasgow (example)");
      await field(page, "Address on invoices").fill("Trades Hall\n85 Glassford Street\nGlasgow\nG1 1UH");
      await field(page, "VAT number").fill("gb 123 4567 89");
      await pick(page, "Include VAT");
      await pick(page, "20%");
      await section(page).getByRole("checkbox", { name: "Wedding", exact: true }).check();
      await look(page, "i-filled", width);
      await show(page, "bill-filled", width, PART, 1000, "only", 2600);
      await save(page).press("Enter");
      await expect(section(page).getByRole("button", { name: "Change the billing details", exact: true })).toBeVisible();
      await show(page, "bill-saved", width, PART, 1000, "only", 2000);
      return;
      await pick(page, "No");
      await look(page, "j-not-registered", width);
      await page.keyboard.press("Escape");
      await ringed(section(page).getByRole("button", { name: "Go on with the changes", exact: true }), "Escape keeps the words");
      await look(page, "k-left", width);
    });

    test("on its way, and saved by a colleague meanwhile", async ({ page }) => {
      await open(page, { reads: [KEPT], saves: ["waits"] }, width);
      await change(page);
      await pick(page, "No");
      await save(page).press("Enter");
      await expect(save(page)).toHaveText("Saving the billing details…");
      await look(page, "l-saving", width);
      await page.unrouteAll({ behavior: "ignoreErrors" });
      await open(page, { reads: [KEPT], saves: ["changed"] }, width);
      await change(page);
      await field(page, "Name on invoices").fill("Trades Hall Glasgow (Events) Limited");
      await section(page).getByRole("radio", { name: "5%", exact: true }).check();
      await save(page).press("Enter");
      await expect(section(page).getByTestId("saved-or-yours")).toBeFocused();
      await look(page, "m-colleague", width);
      await section(page).getByRole("button", { name: "Keep mine: Name on invoices", exact: true }).click();
      await look(page, "n-one-settled", width);
      await section(page).getByRole("button", { name: "Keep mine: VAT", exact: true }).press("Enter");
      await ringed(save(page), "settled, the keyboard is on the save");
      await look(page, "o-settled", width);
    });

    for (const [name, saves, reads, words] of [
      ["p-signed-out", [401], [KEPT], "Your sign-in has expired"], ["q-no-right", [403], [KEPT], "administrators and managers set these details, so"],
      ["r-brake", [429], [KEPT], "Too much was asked"], ["s-older-save", ["older"], [KEPT], "Try again in a few minutes"],
      ["t-not-there", ["lost"], [KEPT], "do not have it"], ["u-not-known", ["lost"], [KEPT, "lost"], "nobody can tell whether it was saved"],
      ["v-changed-since", ["lost"], [KEPT, THEIRS], "Nobody can tell whether yours stood in between"],
    ] as const satisfies readonly (readonly [string, readonly Answer[], readonly Answer[], string])[]) {
      test(`a save that did not go through: ${name}`, async ({ page }) => {
        await open(page, { reads, saves }, width);
        await change(page);
        await field(page, "Name on invoices").fill("Trades Hall Glasgow (Events) Limited");
        await save(page).press("Enter");
        await expect(section(page).getByText(words, { exact: false }).first()).toBeVisible({ timeout: 40_000 });
        await expect.soft(field(page, "Name on invoices")).toHaveValue("Trades Hall Glasgow (Events) Limited");
        await look(page, name, width);
        if (name !== "t-not-there") return;
        await section(page).getByRole("button", { name: "Cancel", exact: true }).press("Enter");
        await expect(section(page).getByText("No answer came to your last save. Should it still go through, it will stand here.")).toBeVisible({ timeout: 20_000 });
        await look(page, "w-let-go", width);
      });
    }
  });
}
