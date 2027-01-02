import { expect, test, type Page, type Route } from "@playwright/test";
import type { PricingAdvice, RateReplaces } from "@omnitwin/types";
import type { DeskRule, PricingDesk } from "../src/api/pricing-desk.js";
import { unreadableText } from "./support/readability.js";

// Pictures of "Which charge does it take the place of?": the form of a dated rate with one charge to be for, with several and nobody's
// choice yet, with one chosen, with "None", and with a choice taken back; the list with each line that asks; the rate's own panel and the
// question before a charge is retired; what a rate that was told keeps off, and what is charged on top of it; and Room Hire Pricing under
// Admin: its form with the same lines, with the rules unread, and the question before Delete. At 390 and 1440 px. Put beside the browser
// stories (packages/web/e2e/) to run; LAB_OUT names the folder. The venue, its rooms, its people and every price are made up.
// Each picture is also read: nothing under 12 px or 4.5 to 1, no press lower than 44 px, nothing wider than the screen, the keyboard on
// something that is there and its ring drawn.
test.use({ channel: "chromium", locale: "en-GB", timezoneId: "Europe/London", launchOptions: { args: ["--lang=en-GB"] }, serviceWorkers: "block" });
const OUT = process.env["LAB_OUT"] ?? "test-results";
const API = "http://localhost:3001";
const NOW = "2027-03-01T10:00:00.000Z";
const id = (n: number): string => `00000000-0000-4000-8000-${String(947_000 + n).padStart(12, "0")}`;
const VENUE = id(1);
const GALLERY = id(2);
const LIBRARY = id(3);
const QUESTION = "Which charge does it take the place of?";

function rule(n: number, name: string, amount: string, over: Partial<DeskRule> = {}): DeskRule {
  return {
    id: id(n), venueId: VENUE, spaceId: GALLERY, name, type: "flat_rate", amount, currency: "GBP", minHours: null, minGuests: null, tiers: null,
    dayOfWeekModifiers: null, seasonalModifiers: null, appliesFrom: "19:00:00", appliesUntil: "00:30:00", isActive: true, validFrom: null, validTo: null,
    replaces: null, createdAt: "2027-01-11T10:00:00.000Z", updatedAt: "2027-02-08T14:32:00.000Z", deletedAt: null,
    history: [{ action: "created", at: "2027-01-11T10:00:00.000Z", by: "Isla Reid", summary: `Added "${name}".` }], ...over,
  };
}
const forIt = (n: number): RateReplaces => ({ kind: "rate", ruleId: id(n) });
const HIRE = rule(10, "Evening hire", "2150.00");
const CLEANING = rule(11, "Evening cleaning", "275.00");
const LIBRARY_HIRE = rule(12, "Library, evening", "640.00", { spaceId: LIBRARY });
const HOGMANAY = rule(20, "Evening hire, Hogmanay", "3900.00", { validFrom: "2027-12-31", validTo: "2027-12-31" });
const LONG = rule(21, "Evening hire on the three nights of the Merchants' winter lights, with the late bar", "3125.50",
  { validFrom: "2027-12-03", validTo: "2027-12-05", replaces: forIt(90) });
const NEW_YEAR = rule(22, "Evening hire, over the new year", "3300.00", { validFrom: "2027-12-29", validTo: "2028-01-03", replaces: forIt(13) });
const HIRE_2027 = rule(13, "Evening hire until the new year", "2150.00", { validTo: "2027-12-31", replaces: { kind: "none" } });
const HIRE_2028 = rule(14, "Evening hire 2028", "2300.00", { validFrom: "2028-01-01", replaces: { kind: "none" } });

const ADVICE: PricingAdvice = {
  computedAt: NOW, timezone: "Europe/London", from: "2027-03-02", through: "2028-08-31", recordsBegin: null,
  basis: { bookings: 0, enquiries: 0, acceptedQuoteLines: 0 }, conversion: null, checked: 0, rateHolds: 0, tooLittleHistory: 0, dismissed: 0, total: 0, items: [],
};

/** The same venue as Venviewer's own administrator has it, under Admin. Their account is of this venue, or of none; the rules are read, or refused for as long as `unread` says so. */
async function standAdmin(page: Page, width: number, rules: readonly DeskRule[], { venueId = VENUE, unread = { now: false } }: { readonly venueId?: string | null; readonly unread?: { now: boolean } } = {}): Promise<void> {
  const venue = { id: VENUE, name: "The Merchant House", slug: "merchant-house", address: "1 Example Street", logoUrl: null, brandColour: null, timezone: "Europe/London" };
  const space = (spaceId: string, name: string, slug: string): unknown => ({ id: spaceId, venueId: VENUE, name, slug, widthM: "18", lengthM: "9", heightM: "6",
    floorPlanOutline: [{ x: 0, y: 0 }, { x: 18, y: 0 }, { x: 18, y: 9 }, { x: 0, y: 9 }] });
  await page.setViewportSize({ width, height: width < 760 ? 844 : 900 });
  await page.clock.setFixedTime(new Date(NOW));
  await page.addInitScript((account) => {
    Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
    Object.defineProperty(window, "__OMNITWIN_SEED_USER__", {
      value: { id: "e2e-admin", email: "admin@example.test", role: "admin", platformRole: "admin", venueId: account, name: "Isla Reid" }, writable: false,
    });
  }, venueId);
  await page.route(`${API}/**`, async (route: Route): Promise<void> => {
    const { pathname } = new URL(route.request().url());
    const data = (value: unknown): Promise<void> => route.fulfill({ status: 200, json: { data: value } });
    switch (pathname) {
      case "/venues": return data([venue]);
      case `/venues/${VENUE}`: return data({ ...venue, spaces: [space(GALLERY, "Long Gallery", "long-gallery"), space(LIBRARY, "Library", "library")] });
      case `/venues/${VENUE}/pricing`: return unread.now ? route.fulfill({ status: 500, json: { error: "Not now", code: "INTERNAL_ERROR" } }) : data(rules.map(({ history: _, ...rule }) => rule));
      case "/notifications/unread-count": return data({ unread: 0 });
      case "/notifications": case "/bookings": return data([]);
      default: return route.fulfill({ status: 404, json: { error: `Not mocked: ${pathname}`, code: "NOT_FOUND" } });
    }
  });
  await page.goto("/dashboard?view=admin");
  await page.getByRole("button", { name: /The Merchant House/u }).first().click({ timeout: 30_000 });
  await expect(page.getByRole("button", { name: "New Rule" })).toBeVisible({ timeout: 30_000 });
}

async function stand(page: Page, width: number, rules: readonly DeskRule[], refusal: string | null = null): Promise<void> {
  const desk: PricingDesk = {
    venue: { id: VENUE, name: "The Merchant House", timezone: "Europe/London" },
    rooms: [{ id: GALLERY, name: "Long Gallery" }, { id: LIBRARY, name: "Library" }], rules: [...rules], retired: [], setters: ["Isla Reid"], canSetPrices: true,
  };
  await page.setViewportSize({ width, height: width < 760 ? 844 : 900 });
  await page.clock.setFixedTime(new Date(NOW));
  await page.addInitScript((venueId) => {
    Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
    Object.defineProperty(window, "__OMNITWIN_SEED_USER__", {
      value: { id: "e2e-user", email: "isla@example.test", role: "manager", platformRole: "none", venueId, name: "Isla Reid" }, writable: false,
    });
  }, VENUE);
  await page.route(`${API}/**`, async (route: Route): Promise<void> => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    const data = (value: unknown, status = 200): Promise<void> => route.fulfill({ status, json: { data: value } });
    if (request.method() === "POST" && pathname === `/venues/${VENUE}/pricing` && refusal !== null) {
      return route.fulfill({ status: 409, json: { code: "RATE_CANNOT_REPLACE", error: refusal } });
    }
    switch (pathname) {
      case `/venues/${VENUE}/pricing-desk`: return data(desk);
      case `/venues/${VENUE}/pricing-desk/advice`: return data(ADVICE);
      case `/venues/${VENUE}/competitor-watch`: return data({ today: "2027-03-01", timezone: "Europe/London", limit: 12, suggestedSetOffered: false, competitors: [] });
      case "/notifications/unread-count": return data({ unread: 0 });
      case "/notifications": case "/bookings": return data([]);
      case "/enquiries": return route.fulfill({ status: 200, json: { data: [], meta: { total: 0, limit: 20, offset: 0, order: "created_desc" } } });
      case `/venues/${VENUE}`: return data({ id: VENUE, name: "The Merchant House", slug: "merchant-house", address: "1 Example Street", logoUrl: null, brandColour: null, timezone: "Europe/London", spaces: [] });
      case "/venues": return data([{ id: VENUE, name: "The Merchant House", slug: "merchant-house", address: "1 Example Street", logoUrl: null, brandColour: null, timezone: "Europe/London", spaces: [] }]);
      default: return route.fulfill({ status: 404, json: { error: `Not mocked: ${pathname}`, code: "NOT_FOUND" } });
    }
  });
  await page.goto("/dashboard?view=pricing");
  await expect(page.getByRole("heading", { name: "Pricing", exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("button", { name: /^Evening /u }).first()).toBeVisible({ timeout: 30_000 });
}

/** The picture as the person has it, the whole of it, and what is wrong with either. */
async function look(page: Page, name: string, width: number, scope: string, keyboard = true): Promise<void> {
  const what = `${name} at ${String(width)}`;
  await page.evaluate(async () => { await document.fonts.ready; await Promise.all([...document.images].filter((one) => one.checkVisibility()).map((one) => { one.loading = "eager"; return one.decode().catch(() => undefined); })); });
  await page.screenshot({ path: `${OUT}/${name}-${String(width)}-seen.png` });
  const read = page.locator(scope).first();
  await read.screenshot({ path: `${OUT}/${name}-${String(width)}.png` });
  const low = await read.locator("a:visible, button:visible, select:visible, input:visible").evaluateAll((all) => all
    .map((one) => {
      const pressed = one.closest("label.pdk-check") ?? one;
      return [(one.getAttribute("aria-label") ?? one.textContent ?? one.getAttribute("type") ?? "").slice(0, 60), Math.round(pressed.getBoundingClientRect().height * 10) / 10] as const;
    }).filter(([, height]) => height > 1 && height < 44).map(([words, height]) => `${words}: ${String(height)} px`));
  expect.soft(low, `${what}: presses lower than a finger`).toEqual([]);
  expect.soft(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), `${what}: wider than the screen by`).toBeLessThanOrEqual(0);
  expect.soft(await unreadableText(page, scope, what)).toEqual([]);
  if (!keyboard) return;
  const ring = await page.evaluate(() => {
    const at = document.activeElement;
    if (!(at instanceof HTMLElement) || at === document.body) return "nothing has the keyboard";
    const { outlineStyle, outlineWidth, boxShadow } = getComputedStyle(at);
    return (outlineStyle !== "none" && Number.parseFloat(outlineWidth) >= 2) || boxShadow !== "none" ? "drawn" : `no ring on ${at.tagName}`;
  });
  expect.soft(ring, `${what}: the keyboard's place`).toBe("drawn");
}

const form = (page: Page): ReturnType<Page["locator"]> => page.locator("form.pdk-form");
const question = (page: Page): ReturnType<Page["getByRole"]> => page.getByRole("radiogroup", { name: QUESTION });

/** Hogmanay put on the list, all but the question. */
async function addHogmanay(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Add a rate" }).first().click();
  await expect(form(page)).toBeVisible();
  await page.getByLabel("Name, as the price list shows it").fill("Evening hire, Hogmanay");
  await page.getByLabel("Price, £").fill("3900");
  await page.getByLabel("From", { exact: true }).fill("19:00");
  await page.getByLabel("Until", { exact: true }).fill("00:30");
  await expect(question(page)).toHaveCount(0);
  await page.getByLabel("First date").fill("2027-12-31");
  await page.getByLabel("Last date").fill("2027-12-31");
  await expect(question(page)).toBeVisible();
}

for (const width of [390, 1440] as const) {
  test(`the form at ${String(width)}`, async ({ context }) => {
    test.setTimeout(300_000);
    const scene = async (name: string, rules: readonly DeskRule[], act: (page: Page) => Promise<void>, refusal: string | null = null): Promise<void> => {
      const page = await context.newPage();
      await stand(page, width, rules, refusal);
      await addHogmanay(page);
      await act(page);
      await look(page, name, width, "form.pdk-form", false);
      await page.close();
    };
    await scene("form-one", [CLEANING], async (page) => {
      await expect(question(page).getByRole("radio")).toHaveCount(2);
      await expect(question(page).getByRole("radio", { checked: true })).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Save rate" })).toBeDisabled();
    });
    await scene("form-several", [HIRE, CLEANING, LIBRARY_HIRE], async (page) => {
      await expect(question(page).getByRole("radio", { checked: true })).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Save rate" })).toBeDisabled();
    });
    await scene("form-several-chosen", [HIRE, CLEANING], async (page) => {
      // The words beside it are the press.
      await question(page).getByText("Evening hire, £2,150").click();
      await expect(form(page)).toContainText("“Evening cleaning” (£275) is charged as well.");
      await expect(page.getByRole("button", { name: "Save rate" })).toBeEnabled();
    });
    await scene("form-none", [HIRE, CLEANING], async (page) => {
      await question(page).getByText("None: it is added on these dates").click();
      await expect(form(page)).toContainText("It takes no charge's place: it is added on its dates.");
    });
    await scene("form-taken-back", [HIRE, CLEANING, LIBRARY_HIRE], async (page) => {
      await question(page).getByText("Evening hire, £2,150").click();
      await form(page).getByRole("combobox", { name: /^Room/u }).selectOption(LIBRARY);
      await expect(question(page)).toContainText("“Evening hire” is for another room, so it is no longer chosen.");
    });
    await scene("form-refused", [HIRE, CLEANING], async (page) => {
      await question(page).getByText("Evening hire, £2,150").click();
      await page.getByRole("button", { name: "Save rate" }).click();
      await expect(form(page).getByRole("alert")).toContainText("has been retired", { timeout: 30_000 });
    }, "“Evening hire” has been retired, so this rate cannot take its place. Nothing was saved.");
  });

  test(`the list at ${String(width)}`, async ({ context }) => {
    test.setTimeout(300_000);
    const page = await context.newPage();
    await stand(page, width, [HIRE, CLEANING, LIBRARY_HIRE, HOGMANAY, LONG]);
    await expect(page.locator(".pdk-ask")).toHaveCount(2);
    await look(page, "list", width, ".enq-sheet", false);
    // From the line to the question by the keyboard alone, and back to the row.
    await page.getByRole("button", { name: "Say which charge, for Evening hire, Hogmanay" }).focus();
    await page.keyboard.press("Enter");
    await expect(question(page).getByRole("radio").first()).toBeFocused();
    await look(page, "from-the-list", width, "form.pdk-form");
    await page.keyboard.press("Space");
    await expect(question(page).getByRole("radio").first()).toBeChecked();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("button", { name: /^Evening hire, Hogmanay, £/u })).toBeFocused();
    await page.close();

    const partly = await context.newPage();
    await stand(partly, width, [HIRE_2027, HIRE_2028, CLEANING, NEW_YEAR]);
    await expect(partly.locator(".pdk-ask")).toContainText("From 1 Jan 2028 to 3 Jan 2028 the charge it was made for is not on the list.");
    await look(partly, "list-partly", width, ".enq-sheet", false);
    await partly.close();
  });

  test(`the hire that comes last at ${String(width)}`, async ({ context }) => {
    const told = [{ ...HOGMANAY, replaces: forIt(11) }, rule(23, "Evening hire, Burns Night", "3100.00", { validFrom: "2028-01-25", validTo: "2028-01-25", replaces: { kind: "none" } })];
    const page = await context.newPage();
    await stand(page, width, [CLEANING, ...told]);
    await page.getByRole("button", { name: "Add a rate" }).first().click();
    await page.getByLabel("Name, as the price list shows it").fill("Evening hire");
    await page.getByLabel("Price, £").fill("2150");
    await page.getByLabel("From", { exact: true }).fill("19:00");
    await page.getByLabel("Until", { exact: true }).fill("00:30");
    await expect(form(page)).toContainText("“Evening hire, Hogmanay” (£3,900, 31 Dec 2027 only) is charged as well as this rate: it takes the place of “Evening cleaning”, not of this one.");
    await expect(form(page)).toContainText("“Evening hire, Burns Night” (£3,100, 25 Jan 2028 only) is charged as well as this rate: it takes no charge's place.");
    await look(page, "hire-last", width, "form.pdk-form", false);
    await page.close();

    const after = await context.newPage();
    await stand(after, width, [HIRE, CLEANING, ...told]);
    await after.getByRole("button", { name: /^Evening hire, £/u }).click();
    await expect(after.locator(".pdk-panel")).toContainText("If one of them should take the place of this rate, open that one and say so.");
    await look(after, "hire-last-panel", width, ".pdk-panel", false);
    await after.close();
  });

  test(`the cleaning that comes last at ${String(width)}`, async ({ context }) => {
    const year = rule(24, "Evening hire 2027", "2150.00", { validFrom: "2027-01-01", validTo: "2027-12-31" });
    const TAKEN = "“Evening hire 2027” (£2,150, 1 Jan 2027 to 31 Dec 2027) takes the place of this rate on its dates: nobody has said which charge it is for.";
    const page = await context.newPage();
    await stand(page, width, [year]);
    await page.getByRole("button", { name: "Add a rate" }).first().click();
    await page.getByLabel("Name, as the price list shows it").fill("Evening cleaning");
    await page.getByLabel("Price, £").fill("275");
    await page.getByLabel("From", { exact: true }).fill("19:00");
    await page.getByLabel("Until", { exact: true }).fill("00:30");
    await expect(form(page)).toContainText(TAKEN);
    await look(page, "cleaning-last", width, "form.pdk-form", false);
    await page.close();

    const after = await context.newPage();
    await stand(after, width, [year, { ...CLEANING, createdAt: "2027-03-01T11:00:00.000Z" }]);
    await expect(after.locator(".pdk-ask")).toContainText("It takes the place of Evening cleaning (£275), a charge added after it. Say which one it is for.");
    await look(after, "cleaning-last-list", width, ".enq-sheet", false);
    await after.getByRole("button", { name: /^Evening cleaning, £/u }).click();
    await expect(after.locator(".pdk-panel")).toContainText(TAKEN);
    await look(after, "cleaning-last-panel", width, ".pdk-panel", false);
    await after.close();
  });

  test(`what a rate that was told keeps off at ${String(width)}`, async ({ context }) => {
    const year = rule(24, "Evening hire 2027", "2150.00", { validFrom: "2027-01-01", validTo: "2027-12-31", createdAt: "2027-02-01T10:00:00.000Z" });
    const KEEPS = "“Evening hire 2027” keeps “Evening cleaning” (£275) off these dates, and this rate with it.";
    const TELL = "Say in “Evening hire 2027” which charge it is for.";
    const page = await context.newPage();
    await stand(page, width, [CLEANING, year, rule(25, "Dinner", "65.00", { type: "per_head" })]);
    await addHogmanay(page);
    await question(page).getByText("Evening hire 2027, £2,150").click();
    await expect(form(page)).toContainText(KEEPS);
    await expect(form(page)).toContainText(TELL);
    await expect(form(page)).toContainText("is charged as well: it is charged another way.");
    await expect(form(page)).not.toContainText("Any other charge stays on the quote");
    await look(page, "keeps-off", width, "form.pdk-form", false);
    await page.close();

    const after = await context.newPage();
    await stand(after, width, [CLEANING, year, { ...HOGMANAY, replaces: forIt(24) }]);
    await expect(after.locator(".pdk-ask")).toContainText("Nobody has said which charge it is for, so “Evening cleaning” (£275) is off on the dates of “Evening hire, Hogmanay” too. Say which one it is for.");
    await look(after, "keeps-off-list", width, ".enq-sheet", false);
    await after.getByRole("button", { name: /^Evening hire, Hogmanay, £/u }).click();
    await expect(after.locator(".pdk-panel")).toContainText(KEEPS);
    await look(after, "keeps-off-panel", width, ".pdk-panel", false);
    await after.close();

    // Six evenings that were made for the hire: one sentence of a charge that comes after them.
    const many = await context.newPage();
    await stand(many, width, [HIRE, ...[4, 5, 6, 7, 8, 9].map((month) => rule(30 + month, `Evening gala ${String(month - 3)}`, "3500.00", { validFrom: `2027-0${String(month)}-14`, validTo: `2027-0${String(month)}-14`, replaces: forIt(10) }))]);
    await many.getByRole("button", { name: "Add a rate" }).first().click();
    await many.getByLabel("Name, as the price list shows it").fill("Evening cleaning");
    await many.getByLabel("Price, £").fill("275");
    await many.getByLabel("From", { exact: true }).fill("19:00");
    await many.getByLabel("Until", { exact: true }).fill("00:30");
    await expect(form(many)).toContainText("and 2 more are charged as well as this rate: they take the place of “Evening hire”, not of this one.");
    await look(many, "six-evenings", width, "form.pdk-form", false);
    await many.close();
  });

  test(`the rule form under Admin at ${String(width)}`, async ({ context }) => {
    const WHO = "Only the venue's own managers and administrators can say which charge a rate is for, on their Pricing desk.";
    const LINK = "Open this venue's Pricing desk in a new tab";
    // A year's hire over Hogmanay would take the place of the new hire on that evening too, and nothing would then be charged beside it: so it is the year after.
    const RULES = [CLEANING, { ...HOGMANAY, replaces: { kind: "none" } as const }, rule(24, "Evening hire 2028", "2150.00", { validFrom: "2028-01-01", validTo: "2028-12-31" })];
    const fill = async (page: Page): Promise<ReturnType<Page["getByRole"]>> => {
      await page.getByRole("button", { name: "New Rule" }).click();
      const dialog = page.getByRole("dialog", { name: "New Pricing Rule" });
      await dialog.getByLabel("Rule Name").fill("Evening hire");
      await dialog.getByLabel("Amount (GBP)").fill("2150");
      await dialog.getByLabel("Space (optional)").selectOption(GALLERY);
      await dialog.getByLabel("Applies from").fill("19:00");
      await dialog.getByLabel("Applies until").fill("00:30");
      return dialog;
    };
    const seen = async (page: Page, name: string): Promise<void> => {
      await page.evaluate(async () => { await document.fonts.ready; await Promise.all([...document.images].filter((one) => one.checkVisibility()).map((one) => { one.loading = "eager"; return one.decode().catch(() => undefined); })); });
      await page.screenshot({ path: `${OUT}/${name}-${String(width)}-seen.png` });
      // A button that cannot be pressed yet need not reach the contrast of one that can.
      const resting = await page.locator("[role=dialog] button:disabled").allTextContents();
      const faint = await unreadableText(page, "[role=dialog]", `${name} at ${String(width)}`);
      expect.soft(faint.filter((line) => !resting.some((words) => line.includes(`"${words.trim()}"`)))).toEqual([]);
      expect.soft(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), `${name}: wider than the screen by`).toBeLessThanOrEqual(0);
    };
    const page = await context.newPage();
    await standAdmin(page, width, RULES);
    const dialog = await fill(page);
    await expect(dialog).toContainText("“Evening hire, Hogmanay” (£3,900, 31 Dec 2027 only) is charged as well as this rate: it takes no charge's place.");
    await expect(dialog).toContainText("“Evening hire 2028” (£2,150, 1 Jan 2028 to 31 Dec 2028) takes the place of this rate on its dates: nobody has said which charge it is for.");
    await expect(dialog).toContainText(WHO);
    await expect(dialog.getByRole("link", { name: LINK })).toHaveAttribute("href", "/dashboard?view=pricing");
    await dialog.getByText(WHO, { exact: false }).scrollIntoViewIfNeeded();
    await seen(page, "admin-rule");
    await expect(dialog.getByRole("button", { name: "Create Rule" })).toBeEnabled();
    await page.close();

    // The rules cannot be read: the form says so, saving waits, and a press reads them again.
    const unread = { now: true };
    const without = await context.newPage();
    await standAdmin(without, width, RULES, { venueId: null, unread });
    const waiting = await fill(without);
    await expect(waiting.getByRole("alert")).toContainText("The venue's rules could not be read, so this form cannot say what the rule does beside them.", { timeout: 30_000 });
    await expect(waiting.getByRole("button", { name: "Create Rule" })).toBeDisabled();
    await waiting.getByRole("button", { name: "Read the rules again" }).scrollIntoViewIfNeeded();
    await seen(without, "admin-unread");
    unread.now = false;
    await waiting.getByRole("button", { name: "Read the rules again" }).click();
    await expect(waiting).toContainText(WHO, { timeout: 30_000 });
    await expect(waiting.getByLabel("Rule Name")).toHaveValue("Evening hire");
    await expect(waiting.getByRole("button", { name: "Create Rule" })).toBeEnabled();
    // An account of no venue is not sent to a Pricing desk that it cannot open.
    await expect(waiting.getByRole("link")).toHaveCount(0);
    await seen(without, "admin-read-again");
    await without.close();

    // Delete asks first, and names the rates that were made for the rule.
    const gone = await context.newPage();
    await standAdmin(gone, width, [HIRE, CLEANING, { ...HOGMANAY, replaces: forIt(10) }, rule(23, "Evening hire, Burns Night", "3100.00", { validFrom: "2028-01-25", validTo: "2028-01-25", replaces: forIt(10) })]);
    await gone.getByRole("button", { name: "Delete pricing rule Evening hire", exact: true }).click();
    const asked = gone.getByRole("dialog", { name: "Delete Pricing Rule" });
    await expect(asked).toContainText("“Evening hire, Hogmanay” and “Evening hire, Burns Night” were made for it: the list will ask which charge they are for now.");
    await expect(asked).toContainText(WHO);
    await expect(asked.getByRole("button", { name: LINK })).toBeVisible();
    await seen(gone, "admin-delete");
    await gone.keyboard.press("Escape");
    await expect(asked).toHaveCount(0);
    await expect(gone.getByRole("button", { name: "Delete pricing rule Evening hire", exact: true })).toBeFocused();
    await gone.close();
  });

  test(`the charge that moves at ${String(width)}`, async ({ context }) => {
    const page = await context.newPage();
    await stand(page, width, [HIRE, CLEANING, { ...HOGMANAY, replaces: forIt(10) }]);
    await page.getByRole("button", { name: /^Evening hire, £/u }).click();
    await page.getByRole("button", { name: "Change this rate" }).click();
    await page.getByRole("combobox", { name: /^Room/u }).selectOption(LIBRARY);
    await expect(form(page)).toContainText("“Evening hire, Hogmanay” was made for this rate and will not find it on its dates: the list will ask which charge it is for.");
    await look(page, "charge-moves", width, "form.pdk-form", false);
    await page.close();
  });

  test(`the rate and the charge at ${String(width)}`, async ({ context }) => {
    const page = await context.newPage();
    await stand(page, width, [HIRE, CLEANING, { ...HOGMANAY, replaces: forIt(10) }]);
    await page.getByRole("button", { name: /^Evening hire, Hogmanay, £/u }).click();
    await expect(page.locator(".pdk-panel")).toContainText("It takes the place of “Evening hire” on its dates.");
    await look(page, "panel", width, ".pdk-panel", false);
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: /^Evening hire, £/u }).click();
    await page.getByRole("button", { name: "Retire…" }).click();
    await expect(page.locator(".pdk-panel")).toContainText("“Evening hire, Hogmanay” was made for it");
    await look(page, "retire", width, ".pdk-panel", false);
    await page.close();
  });
}
