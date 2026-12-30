import { expect, test, type Locator, type Page, type Route } from "@playwright/test";
import { CreateQuoteSchema, ProposalVersionPayloadSchema, scheduleOf, type ProposalVersionPayload, type Schedule } from "@omnitwin/types";
import { unreadableText } from "./support/readability.js";

// Pictures of when a quote is to be paid, as the office writes it. "1:" the composer: nothing said, two empty rows, three
// filled, an error under its row, a day that has passed, an event without a day, the two refusals and the press after each, a
// version that was kept without its payments, and what the client reads and prints of the version that this composer wrote.
// "2:" the venue's usual payments: in the composer (from the plan, being read, not to be read, one press away) and in Venue
// settings (never set, set, read by who may not, wrong, changed by a colleague, an answer that never came).
// At 390, 1280 and 1440 px wide, and 320 by 568 for the composer's foot and the last field of each form. Put beside the browser
// stories (packages/web/e2e/) to run; LAB_OUT names the folder. Every name and price is made up.
test.use({ locale: "en-GB", launchOptions: { args: ["--lang=en-GB"] } });
// The first page of a cold server takes longer than the usual half minute allows.
test.describe.configure({ timeout: 120_000 });
const OUT = process.env.LAB_OUT ?? "test-results";
const API = "http://localhost:3001";
const id = (n: number): string => `00000000-0000-4000-8000-${String(960_000 + n).padStart(12, "0")}`;
const [VENUE, HALL, ME, PROPOSAL, QUOTE] = [id(1), id(2), id(91), id(51), id(61)];
const TOKEN = "clientPayWriteToken_0123456789abcdefghijklmnopqrstuv";
/** Two in the afternoon in Glasgow on Wednesday 3 March 2027; the wedding is on Saturday 5 June. */
const NOW = "2027-03-03T14:00:00.000Z", TODAY = "2027-03-03", DAY = "2027-06-05";

type Part = Pick<Schedule["parts"][number], "share" | "due">;
interface Plan { readonly parts: readonly Part[] | null; readonly revision: number; readonly updatedAt: string | null; readonly updatedBy: string | null }
const quarter = { of: "percent", basisPoints: 2_500 } as const, half = { of: "percent", basisPoints: 5_000 } as const, rest = { of: "rest" } as const;
const before = (days: number) => ({ on: "before_event", days }) as const;
const USUAL: readonly Part[] = [{ share: quarter, due: { on: "acceptance" } }, { share: half, due: before(60) }, { share: rest, due: before(14) }];
const NO_PLAN: Plan = { parts: null, revision: 0, updatedAt: null, updatedBy: null };
const PLAN: Plan = { parts: USUAL, revision: 3, updatedAt: "2027-02-24T14:05:00.000Z", updatedBy: "Moira Brown" };
const THEIRS: Plan = { parts: [{ share: half, due: { on: "acceptance" } }, { share: rest, due: before(28) }], revision: 4, updatedAt: "2027-03-03T13:52:00.000Z", updatedBy: "Ross Grant" };

/** What the address of the usual payments answers: a plan, a refusal, no answer at all, or none yet. */
type Answer = Plan | "waits" | "lost" | "older" | "changed" | 401 | 403;
interface House {
  readonly role?: "manager" | "sales" | "admin" | "staff";
  readonly eventDay?: string | null;
  /** The usual payments as they are read: before any save of them, and then after each; the last goes on. */
  readonly plan?: readonly Answer[];
  readonly planSaves?: readonly Answer[];
  /** A first version that is there already. */
  readonly before?: ProposalVersionPayload;
  /** The first save meets this. */
  readonly meets?: "another-sum" | "another-day" | "dropped" | "not-taken";
}
interface Kept { versions: ProposalVersionPayload[]; day: string | null }

const venue = { id: VENUE, name: "The Example Rooms", slug: "example-rooms", address: "1 Example Street", logoUrl: null, brandColour: null, timezone: "Europe/London",
  spaces: [{ id: HALL, name: "Grand Hall", slug: "grand-hall", sortOrder: 0, venueId: VENUE, widthM: "21", lengthM: "10.5", heightM: "7", floorPlanOutline: [] }] };

async function stand(page: Page, house: House, size: { readonly width: number; readonly height: number }): Promise<Kept> {
  const role = house.role ?? "manager";
  const kept: Kept = { versions: house.before === undefined ? [] : [house.before], day: house.eventDay === undefined ? DAY : house.eventDay };
  let saves = 0, planSaves = 0;
  await page.setViewportSize(size);
  await page.clock.setFixedTime(new Date(NOW));
  await page.addInitScript(({ venueId, as, me }) => {
    Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
    Object.defineProperty(window, "__OMNITWIN_SEED_USER__", {
      value: { id: me, email: `${as}@look.example.test`, role: as, platformRole: "none", venueId, name: "Sam Example" }, writable: false,
    });
  }, { venueId: VENUE, as: role, me: ME });
  const latest = (): ProposalVersionPayload | undefined => kept.versions[kept.versions.length - 1];
  const facts = () => ({ eventDate: kept.day, guestCount: 110, occasion: "wedding", roomName: "Grand Hall", roomSlug: "grand-hall" });
  const proposal = (): Record<string, unknown> => ({
    id: PROPOSAL, venueId: VENUE, opportunityId: null, enquiryId: null, configurationId: null, title: "Midsummer wedding", status: "draft", currentVersion: kept.versions.length, shareCode: null,
    sentAt: null, createdBy: ME, createdAt: NOW, updatedAt: NOW, deletedAt: null, dealTitle: null, clientName: "Ada Client", eventDate: kept.day, guestCount: 110, eventType: "wedding",
    latestTotalMinor: latest()?.quote?.totalMinor ?? null, latestCurrency: latest() === undefined ? null : "GBP", linkOpenedAt: null, sentVersion: null, lastSentAt: null, hasLink: false, linkOpen: false,
    latestVatUnstated: null, deposit: null, agreement: null,
  });
  const version = (): Record<string, unknown> => ({ id: id(70 + kept.versions.length), proposalId: PROPOSAL, version: kept.versions.length, payload: latest(), sourceHash: "a".repeat(64), createdBy: ME, createdAt: NOW });

  /** As the route: the parts are worked out again for the quote and the event's day as they stand now, and held against what was sent. */
  const saveVersion = async (route: Route): Promise<void> => {
    saves += 1;
    const meets = saves === 1 ? house.meets : undefined;
    // Held to what a version may be, as the API holds it.
    const sent = ProposalVersionPayloadSchema.parse(route.request().postDataJSON());
    if (meets === "not-taken") { await route.fulfill({ status: 422, json: { error: "Not yet", code: "SCHEDULE_NOT_TAKEN" } }); return; }
    if (meets === "another-day") kept.day = "2027-06-12";
    const { schedule, ...without } = sent;
    if (schedule !== undefined && sent.quote !== null) {
      const worked = scheduleOf(schedule.parts, sent.quote.totalMinor + (meets === "another-sum" ? 100 : 0), kept.day, TODAY);
      if (!worked.ok) { await route.fulfill({ status: 422, json: { error: "Refused", code: "SCHEDULE_REFUSED", details: { at: worked.at, refusal: worked.refusal } } }); return; }
      if (worked.parts.some((part, at) => part.amountMinor !== schedule.parts[at]?.amountMinor)) {
        await route.fulfill({ status: 409, json: { error: "Changed", code: "SCHEDULE_CHANGED", details: { parts: worked.parts } } });
        return;
      }
      if (worked.parts.some((part, at) => part.dueOn !== schedule.parts[at]?.dueOn)) {
        await route.fulfill({ status: 409, json: { error: "The event changed", code: "REVISION_CONFLICT" } });
        return;
      }
    }
    kept.versions.push(meets === "dropped" ? without : sent);
    await route.fulfill({ status: 201, json: { data: version() } });
  };
  const usualPayments = async (route: Route): Promise<void> => {
    const saving = route.request().method() === "PUT", answers = (saving ? house.planSaves : house.plan) ?? [NO_PLAN];
    const answer = answers[Math.min(planSaves, answers.length - 1)];
    if (saving) planSaves += 1;
    if (answer === undefined || answer === "waits") return;
    if (answer === "lost") await route.abort("connectionreset");
    else if (answer === "older") await route.fulfill({ status: 404, json: { error: `Route ${route.request().method()} ${new URL(route.request().url()).pathname} not found.`, code: "NOT_FOUND" } });
    else if (answer === "changed") await route.fulfill({ status: 409, json: { error: "Changed", code: "PAYMENT_PLAN_CHANGED", details: THEIRS } });
    else if (typeof answer === "number") await route.fulfill({ status: answer, json: { error: "Refused", code: answer === 401 ? "UNAUTHORIZED" : "FORBIDDEN" } });
    else await route.fulfill({ json: { data: answer } });
  };
  await page.route(`${API}/**`, async (route) => {
    const request = route.request(), { pathname } = new URL(request.url());
    const data = (value: unknown, status = 200): Promise<void> => route.fulfill({ status, json: { data: value } });
    if (pathname === `/venues/${VENUE}/payment-plan`) return usualPayments(route);
    if (pathname === `/proposals/${PROPOSAL}/versions` && request.method() === "POST") return saveVersion(route);
    if (pathname === "/quotes" && request.method() === "POST") {
      const { lineItems, name } = CreateQuoteSchema.parse(request.postDataJSON());
      const totalMinor = lineItems.reduce((sum, line) => sum + line.quantity * line.unitAmountMinor, 0);
      return data({
        id: QUOTE, venueId: VENUE, opportunityId: null, proposalId: PROPOSAL, enquiryId: null, spaceId: null, name, status: "draft", currency: "GBP", subtotalMinor: totalMinor, totalMinor,
        vatBasis: null, vatMinor: null, validUntil: null, supersededByQuoteId: null, notes: null, createdBy: ME, createdAt: NOW, updatedAt: NOW, deletedAt: null,
        lineItems: lineItems.map((line, index) => ({
          id: id(200 + index), quoteId: QUOTE, pricingRuleId: null, description: line.description, quantity: line.quantity, unitAmountMinor: line.unitAmountMinor,
          lineTotalMinor: line.quantity * line.unitAmountMinor, sortOrder: index, vatTreatment: null, vatRateBp: null, vatMinor: null,
        })),
      }, 201);
    }
    if (pathname === `/quotes/${QUOTE}` && request.method() === "DELETE") return route.fulfill({ status: 204, body: "" });
    if (pathname === `/proposals/${PROPOSAL}/versions/latest` && kept.versions.length > 0) return data(version());
    const shown = latest();
    if (pathname === `/proposal-share/${TOKEN}` && shown !== undefined) {
      return data({
        title: "Midsummer wedding", status: "sent", sentAt: NOW, venueName: venue.name, venueSlug: venue.slug, venueAddress: venue.address, preparedAt: NOW, facts: facts(), eventDay: kept.day, accepted: null,
        clientMessage: "Thank you for asking us. Here is your day.", capacityNote: null, quote: shown.quote, ...(shown.schedule === undefined ? {} : { schedule: shown.schedule }),
        version: kept.versions.length, sentVersion: kept.versions.length, linkOpen: true, comments: [],
      });
    }
    if (pathname === `/venues/${VENUE}/billing-details`) return data({ legalName: null, billingAddress: null, companyNumber: null, billContact: null, vat: null, revision: 0, updatedAt: null, updatedBy: null });
    if (pathname === `/venues/${VENUE}/contract-terms`) return data({ terms: null, revision: 0, updatedAt: null, updatedBy: null });
    if (pathname === `/venues/${VENUE}/confirm-rule`) return data({ rule: null, revision: 0, changedBy: null, changedAt: null });
    if (pathname === `/venues/${VENUE}/hold-rule`) return data({ rule: null, revision: 0, changedBy: null, changedAt: null, timeZone: "Europe/London" });
    if (pathname === `/venues/${VENUE}/turnaround-rules`) return data({ rules: [], rooms: [], eventTypes: [] });
    if (pathname === `/venues/${VENUE}/forward-book`) return data({ rooms: [] });
    if (pathname === `/venues/${VENUE}/spaces`) return data(venue.spaces);
    if (pathname === `/venues/${VENUE}/pricing` || pathname === `/venues/${VENUE}/proposal-templates`) return data([]);
    if (pathname === "/venues") return data([venue]);
    if (pathname === `/venues/${VENUE}`) return data(venue);
    if (pathname === "/proposals/desk") {
      return route.fulfill({ json: { data: [proposal()], meta: { total: 1, limit: 50, offset: 0 }, statusCounts: { draft: 1 }, depositsToCome: 0, agreementsUnsigned: 0 } });
    }
    if (pathname === `/proposals/${PROPOSAL}`) return data(proposal());
    if (pathname === `/proposals/${PROPOSAL}/versions/next`) {
      return data({ basedOn: kept.versions.length, layout: "none", facts: { saved: kept.versions.length === 0 ? null : facts(), now: facts() }, basis: "0".repeat(64) });
    }
    if (pathname === `/proposals/${PROPOSAL}/event`) return data({ facts: facts(), event: null });
    if (pathname === "/ai/status") return data({ configured: false, provider: null, model: null, disabledReason: "None." });
    if (pathname === "/notifications/unread-count") return data({ unread: 0 });
    if (pathname.startsWith("/notifications") || /\/(?:history|comments)$/u.test(pathname)) return data([]);
    return route.fulfill({ status: 404, json: { error: `Not mocked: ${pathname}`, code: "NOT_FOUND" } });
  });
  return kept;
}
async function openComposer(page: Page, house: House, size: { readonly width: number; readonly height: number }): Promise<Kept> {
  const kept = await stand(page, house, size);
  await page.goto(`/dashboard?view=proposals&proposal=${PROPOSAL}`);
  await expect(page.getByTestId("composer")).toBeVisible({ timeout: 60_000 });
  return kept;
}

/** The page as a person has it, and what is too faint, too small to press or too wide in `part`. */
async function look(page: Page, name: string, width: number, part: string): Promise<void> {
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.screenshot({ path: `${OUT}/pay-${name}-${String(width)}.png` });
  await page.locator(part).first().screenshot({ path: `${OUT}/pay-${name}-${String(width)}-part.png` });
  expect.soft(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${name} at ${String(width)}: nothing runs off the side`).toBeLessThanOrEqual(1);
  // The list's own "Previous" and "Next", switched off, are the desk's frame and older than the payments.
  expect.soft((await unreadableText(page, part, `${name} at ${String(width)}`)).filter((one) => !/button\.enq-back "(?:Previous|Next)"/u.test(one))).toEqual([]);
  const inside = page.locator(part).first();
  // Nothing in a row lies over its neighbour, and no field is too narrow for what is in it.
  const crowded = await inside.locator(".pr-pays__row").evaluateAll((all) => all.flatMap((one) => {
    const boxes = [...one.querySelectorAll("input, select, button, .pr-pays__name, .pr-pays__rest, .pr-pays__note, .pr-pays__comes p")].map((part) => ({ part, box: part.getBoundingClientRect() }));
    return [
      ...boxes.flatMap(({ part, box }, at) => boxes.slice(at + 1).filter((other) => box.left < other.box.right - 1 && other.box.left < box.right - 1 && box.top < other.box.bottom - 1 && other.box.top < box.bottom - 1)
        .map((other) => `${part.className || part.tagName} over ${other.part.className || other.part.tagName}`)),
      ...boxes.filter(({ part }) => part instanceof HTMLInputElement && part.scrollWidth > part.clientWidth + 1).map(({ part }) => `${part.getAttribute("aria-label") ?? "a field"} is cut off`),
    ];
  }));
  expect.soft(crowded, `${name} at ${String(width)}: room for everything in a row`).toEqual([]);
  // Nothing under or over the composer's buttons sticks to them.
  const stuck = await inside.locator(".pr-pays-block > .enq-actions").evaluateAll((all) => all.flatMap((one) => {
    const next = one.nextElementSibling, room = next === null ? 99 : Math.round(next.getBoundingClientRect().top - one.getBoundingClientRect().bottom);
    return room < 8 ? [`${(next?.textContent ?? "").slice(0, 40)}: ${String(room)} px under the buttons`] : [];
  }));
  expect.soft(stuck, `${name} at ${String(width)}: room under the buttons`).toEqual([]);
  if (width < 600) {
    const small = await inside.locator("button:visible, select:visible, input[type=text]:visible, input[type=date]:visible, input:not([type]):visible").evaluateAll((all) => all
      .map((one) => ({ what: (one.getAttribute("aria-label") ?? one.textContent ?? one.id).trim().slice(0, 40), height: Math.round(one.getBoundingClientRect().height) }))
      .filter((one) => one.height < 44 && one.what !== "Back to proposals"));
    expect.soft(small, `${name}: a finger's size`).toEqual([]);
  }
}
/** What has the keyboard is drawn with a ring, and no foot or bar that stays on the screen lies over it. */
async function ringed(page: Page, what: Locator, name: string): Promise<void> {
  await expect.soft(what, name).toBeFocused();
  await expect.soft(what, name).toBeInViewport();
  await page.waitForTimeout(400);
  const seen = await what.evaluate((one) => {
    const box = one.getBoundingClientRect(), style = getComputedStyle(one);
    const over = [0.15, 0.85].map((down) => document.elementFromPoint(box.left + box.width / 2, box.top + box.height * down));
    return { ring: style.outlineStyle !== "none" || style.boxShadow !== "none", free: over.every((top) => top === one || one.contains(top)) };
  });
  expect.soft(seen, `${name}: its ring, and nothing over it`).toEqual({ ring: true, free: true });
}

const COMPOSER = "[data-testid=composer]", BLOCK = "[data-testid=composer-payments]", SETTINGS = "[data-testid=payment-plan-settings]";
const field = (page: Page, mark: string): Locator => page.getByTestId(`pays-${mark}`);
const comes = (page: Page): Locator => page.locator(`${BLOCK} [data-testid$='-comes']`);
const saveVersionOf = (page: Page): Promise<void> => page.getByTestId("composer-save").click();
const FROM_USUAL = "From the venue’s usual payments.";
const THREE = ["£3,222.45", "£6,444.90 by 6 April 2027", "£3,222.45 by 22 May 2027"];
/** The hall and dinner for a hundred and ten: £12,889.80. */
async function priceTheDay(page: Page): Promise<void> {
  for (const [index, [what, many, pounds]] of [["Grand Hall hire", "1", "4400"], ["Dinner", "110", "77.18"]].entries()) {
    await page.getByTestId("add-quote-line").click();
    await page.getByTestId(`quote-desc-${String(index)}`).fill(what ?? "");
    await page.getByTestId(`quote-qty-${String(index)}`).fill(many ?? "");
    await page.getByTestId(`quote-price-${String(index)}`).fill(pounds ?? "");
  }
  await expect(page.getByTestId("quote-total")).toContainText("Comes to £12,889.80");
}
/** The venue's settings are changed on another screen, and then somebody comes back to this page. */
async function changedMeanwhile(page: Page, now: Plan): Promise<void> {
  await page.route(`${API}/venues/${VENUE}/payment-plan`, (route) => route.fulfill({ json: { data: now } }));
  // Coming back twice within a second is answered once.
  await page.waitForTimeout(1_100);
  await page.evaluate(() => { window.dispatchEvent(new Event("focus")); });
}
/** A quarter on acceptance, half sixty days before and the rest a fortnight before: two presses and four fields. */
async function sayThePayments(page: Page): Promise<void> {
  await page.getByTestId("pays-say").click();
  await field(page, "0-figure").fill("25");
  // The rows have moved under the finger: what comes under it takes no press for half a second.
  await page.waitForTimeout(600);
  await page.getByTestId("pays-add").click();
  await field(page, "1-figure").fill("50");
  await field(page, "1-days").fill("60");
  await field(page, "2-days").fill("14");
  await page.waitForTimeout(600);
}
const firstVersion = (schedule?: Schedule): ProposalVersionPayload => ProposalVersionPayloadSchema.parse({
  schemaVersion: "venviewer.proposal-version.v1", title: "Midsummer wedding", clientMessage: "Here is your day.", configurationId: null, layoutRevision: null, capacityNote: null,
  quote: { quoteId: null, currency: "GBP", subtotalMinor: 1_288_980, totalMinor: 1_288_980, lineItems: [
    { description: "Grand Hall hire", quantity: 1, unitAmountMinor: 440_000, lineTotalMinor: 440_000 }, { description: "Dinner", quantity: 110, unitAmountMinor: 7_718, lineTotalMinor: 848_980 }] },
  ...(schedule === undefined ? {} : { schedule }),
});
const sharedOut = (parts: readonly Part[], day: string | null = DAY, today = "2027-02-01"): Schedule => {
  const worked = scheduleOf(parts, 1_288_980, day, today);
  if (!worked.ok) throw new Error(worked.refusal);
  return { parts: [...worked.parts] };
};
/** What the client reads of the very version that was just saved, and what they print of it. */
async function clientReads(page: Page, name: string, width: number, payments: readonly string[]): Promise<void> {
  await page.goto(`/proposal-share/${TOKEN}`);
  const list = page.getByTestId("schedule-payments");
  await expect(list.getByRole("listitem")).toHaveText([...payments], { timeout: 60_000 });
  await list.scrollIntoViewIfNeeded();
  await look(page, `${name}-client`, width, "section:has([data-testid=proposal-total])");
  if (width < 1_440) return;
  await page.emulateMedia({ media: "print" });
  await page.pdf({ path: `${OUT}/pay-${name}-client.pdf`, format: "A4", printBackground: true });
  await page.screenshot({ path: `${OUT}/pay-${name}-client-print.png`, fullPage: true });
  await page.emulateMedia({ media: "screen" });
}

for (const width of [390, 1280, 1440]) {
  const size = { width, height: width < 500 ? 844 : 900 };
  test.describe(`when a quote is to be paid, at ${String(width)}`, () => {
    test("1: nothing said, two empty rows, what is missing, three filled, saved, and what the client reads", async ({ page }) => {
      const kept = await openComposer(page, {}, size);
      await expect(page.getByTestId("composer-payments")).toHaveCount(0);
      await priceTheDay(page);
      await expect(page.getByTestId("composer-payments")).toContainText("This version says nothing about when it is to be paid.");
      await page.getByTestId("pays-say").scrollIntoViewIfNeeded();
      await look(page, "a-nothing-said", width, COMPOSER);
      await page.getByTestId("pays-say").click();
      await ringed(page, field(page, "0-figure"), "the first figure");
      await look(page, "b-two-empty", width, COMPOSER);
      await page.waitForTimeout(600);
      await saveVersionOf(page);
      await expect(page.locator(`${BLOCK} [role=alert]`)).toHaveText(["Give a percentage or an amount.", "Give the number of days."]);
      await ringed(page, field(page, "0-figure"), "the first that is missing");
      await look(page, "c-missing", width, COMPOSER);
      await field(page, "0-figure").fill("25");
      await page.getByTestId("pays-add").click();
      await ringed(page, field(page, "1-figure"), "the new payment");
      await field(page, "1-figure").fill("50");
      await field(page, "1-days").fill("60");
      await field(page, "2-days").fill("14");
      await expect(comes(page)).toHaveText(THREE);
      await look(page, "d-three", width, COMPOSER);
      await page.waitForTimeout(600);
      await saveVersionOf(page);
      await expect(page.getByText("Version 1 is saved.")).toBeVisible({ timeout: 30_000 });
      await look(page, "e-saved", width, ".pr-panel, [data-testid=composer]");
      expect(kept.versions).toHaveLength(1);
      await clientReads(page, "e", width, ["Deposit, on acceptance £3,222.45", "Second payment, by 6 April 2027 £6,444.90", "Balance, by 22 May 2027 £3,222.45"]);
    });

    test("1: six payments, a date, an amount, out of order, left out and Undo", async ({ page }) => {
      await openComposer(page, {}, size);
      await priceTheDay(page);
      await page.getByTestId("pays-say").click();
      for (let more = 0; more < 4; more += 1) {
        await page.waitForTimeout(600);
        await page.getByTestId("pays-add").click();
      }
      await expect(page.getByTestId("pays-add")).toHaveCount(0);
      await field(page, "0-figure").fill("£1500");
      await expect(field(page, "0-unit")).toHaveValue("amount");
      for (const [row, figure] of [["1", "10"], ["2", "33.33"], ["3", "12.5"], ["4", "5"]] as const) await field(page, `${row}-figure`).fill(figure);
      await field(page, "1-when").selectOption("date");
      await field(page, "1-date").fill("2027-03-31");
      await field(page, "2-days").fill("60");
      await field(page, "3-days").fill("90");
      await field(page, "4-days").fill("0");
      await field(page, "5-when").selectOption("after");
      await field(page, "5-days").fill("14");
      await field(page, "5-days").press("Tab");
      await expect(page.getByTestId("pays-3-fault")).toHaveText("This payment is due before the one above it.");
      await page.getByTestId("pays-3-fault").scrollIntoViewIfNeeded();
      await look(page, "f-out-of-order", width, COMPOSER);
      await field(page, "3-days").fill("30");
      await expect(page.getByTestId("pays-3-fault")).toHaveCount(0);
      await look(page, "g-six", width, COMPOSER);
      await page.waitForTimeout(600);
      // By the keyboard: a ring is for whoever has pressed a key, and not for a mouse.
      await page.getByTestId("pays-out").press("Enter");
      await ringed(page, page.getByTestId("pays-undo"), "Undo");
      await look(page, "h-left-out", width, COMPOSER);
      await page.waitForTimeout(600);
      await page.getByTestId("pays-undo").press("Enter");
      await expect(comes(page)).toHaveCount(6);
    });

    test("1: a day that has passed, and an event without one", async ({ page }) => {
      await openComposer(page, { before: firstVersion(sharedOut([{ share: quarter, due: { on: "acceptance" } }, { share: half, due: before(100) }, { share: rest, due: before(14) }])) }, size);
      await expect(page.getByTestId("pays-1-passed")).toHaveText("25 February 2027 has passed, so this is due on acceptance.", { timeout: 30_000 });
      await page.getByTestId("pays-1-passed").scrollIntoViewIfNeeded();
      await look(page, "i-day-passed", width, COMPOSER);
      await page.unrouteAll({ behavior: "ignoreErrors" });
      const kept = await openComposer(page, { eventDay: null }, size);
      await priceTheDay(page);
      await sayThePayments(page);
      await expect(page.getByTestId("composer-payments")).toContainText("These days are counted once the event has a date.");
      await look(page, "j-no-event-day", width, COMPOSER);
      await saveVersionOf(page);
      await expect(page.getByText("Version 1 is saved.")).toBeVisible({ timeout: 30_000 });
      expect(kept.versions[0]?.schedule?.parts.map((part) => part.dueOn)).toEqual([null, null, null]);
      await clientReads(page, "j", width, ["Deposit, on acceptance £3,222.45", "Second payment, 60 days before your event £6,444.90", "Balance, 14 days before your event £3,222.45"]);
    });

    for (const [name, meets, words, after] of [
      ["k-another-sum", "another-sum", "The payments do not come to what this page showed, so nothing was saved. Read them again and save.", THREE],
      ["l-another-day", "another-day", "The layout or the event's details changed before the version arrived, so it did not save. Your changes are still here.",
        ["£3,222.45", "£6,444.90 by 13 April 2027", "£3,222.45 by 29 May 2027"]],
      ["m-not-taken", "not-taken", "Venviewer is being updated and cannot do this just yet. Try again in a few minutes. Your changes are still here.", THREE],
    ] as const) {
      test(`1: a save that stores nothing, and the next press: ${name}`, async ({ page }) => {
        const kept = await openComposer(page, { meets }, size);
        await priceTheDay(page);
        await sayThePayments(page);
        await saveVersionOf(page);
        await expect(page.getByTestId("composer-error")).toHaveText(words, { timeout: 30_000 });
        await expect(comes(page)).toHaveText([...after]);
        expect(kept.versions).toHaveLength(0);
        await look(page, name, width, COMPOSER);
        await saveVersionOf(page);
        await expect(page.getByText("Version 1 is saved.")).toBeVisible({ timeout: 30_000 });
        expect(kept.versions[0]?.schedule?.parts).toHaveLength(3);
      });
    }

    test("1: a version that was kept without its payments", async ({ page }) => {
      await openComposer(page, { meets: "dropped" }, size);
      await priceTheDay(page);
      await sayThePayments(page);
      await saveVersionOf(page);
      await expect(page.getByText("This version was saved without its payments. Save a new version to add them.")).toBeVisible({ timeout: 30_000 });
      await expect(page.getByText("Version 1 is saved.")).toHaveCount(0);
      await look(page, "n-kept-without", width, ".pr-panel, [data-testid=composer]");
    });

    test("2: a first version starts with the venue's usual payments", async ({ page }) => {
      const kept = await openComposer(page, { plan: [PLAN] }, size);
      await priceTheDay(page);
      await expect(comes(page)).toHaveText(THREE);
      await expect(page.getByTestId("pays-from-usual")).toHaveText(FROM_USUAL);
      await page.getByTestId("pays-from-usual").scrollIntoViewIfNeeded();
      await look(page, "o-from-the-plan", width, COMPOSER);
      await saveVersionOf(page);
      await expect(page.getByText("Version 1 is saved.")).toBeVisible({ timeout: 30_000 });
      expect(kept.versions[0]?.schedule?.parts.map((part) => part.amountMinor)).toEqual([322_245, 644_490, 322_245]);
    });

    test("2: the usual payments being read, not to be read, and one press away", async ({ page }) => {
      await openComposer(page, { plan: ["waits"] }, size);
      await priceTheDay(page);
      await page.getByTestId("composer-payments").scrollIntoViewIfNeeded();
      await look(page, "p-being-read", width, COMPOSER);
      await saveVersionOf(page);
      await expect(page.getByTestId("composer-waits")).toBeVisible();
      await look(page, "q-save-waits", width, COMPOSER);
      await page.unrouteAll({ behavior: "ignoreErrors" });
      await openComposer(page, { plan: ["lost"] }, size);
      await priceTheDay(page);
      await expect(page.getByTestId("pays-unread")).toBeVisible({ timeout: 40_000 });
      await page.getByTestId("pays-unread").scrollIntoViewIfNeeded();
      await look(page, "r-not-read", width, COMPOSER);
      await page.unrouteAll({ behavior: "ignoreErrors" });
      await openComposer(page, { plan: [PLAN], before: firstVersion() }, size);
      const usual = page.getByTestId("pays-usual");
      await expect(usual).toBeVisible({ timeout: 30_000 });
      await usual.scrollIntoViewIfNeeded();
      await look(page, "s-one-press-away", width, COMPOSER);
      await usual.press("Enter");
      await expect(comes(page)).toHaveText(THREE);
      await ringed(page, page.getByTestId("pays-out"), "Leave payments out");
    });

    test("2: the usual payments changed since somebody began, taken by one press, and given up by the venue", async ({ page }) => {
      const kept = await openComposer(page, { plan: [PLAN] }, size);
      await priceTheDay(page);
      await expect(comes(page)).toHaveText(THREE);
      await changedMeanwhile(page, THEIRS);
      const since = page.getByTestId("pays-turned"), usual = page.getByTestId("pays-usual");
      await expect(since).toHaveText("The venue’s usual payments have changed since you began.");
      await expect(comes(page)).toHaveText(THREE);
      await expect(page.getByTestId("pays-from-usual")).toHaveCount(0);
      await since.scrollIntoViewIfNeeded();
      await look(page, "sa-changed-since", width, COMPOSER);
      await usual.focus();
      await page.keyboard.press("Enter");
      await expect(comes(page)).toHaveText(["£6,444.90", "£6,444.90 by 8 May 2027"]);
      await expect(page.getByTestId("pays-from-usual")).toHaveText(FROM_USUAL);
      await expect(since).toHaveText("");
      await expect(page.locator(`${BLOCK} [data-pays=title]`)).toBeFocused();
      await look(page, "sb-the-new-ones", width, COMPOSER);
      // On a quick machine the pictures take less than the half second in which nothing that has just moved takes a press.
      await page.waitForTimeout(600);
      await saveVersionOf(page);
      await expect(page.getByText("Version 1 is saved.")).toBeVisible({ timeout: 30_000 });
      expect(kept.versions[0]?.schedule?.parts.map((part) => part.amountMinor)).toEqual([644_490, 644_490]);
      await page.unrouteAll({ behavior: "ignoreErrors" });
      await openComposer(page, { plan: [PLAN] }, size);
      await priceTheDay(page);
      await expect(comes(page)).toHaveText(THREE);
      await changedMeanwhile(page, { ...THEIRS, parts: null });
      await expect(since).toHaveText("The venue has stopped using usual payments since you began.");
      await expect(usual).toHaveCount(0);
      await since.scrollIntoViewIfNeeded();
      await look(page, "sc-stopped", width, COMPOSER);
    });

    test("2: a version left and taken up again while the usual payments cannot be read, and then have changed", async ({ page }) => {
      await openComposer(page, { plan: [PLAN] }, size);
      await priceTheDay(page);
      await expect(comes(page)).toHaveText(THREE);
      await expect(page.getByTestId("pays-from-usual")).toHaveText(FROM_USUAL);
      const usualRoute = `${API}/venues/${VENUE}/payment-plan`;
      await page.route(usualRoute, (route) => route.abort("connectionreset"));
      // To another desk and back, without a new page: what was typed is kept for as long as the page is.
      await page.evaluate(() => { history.pushState(null, "", "/dashboard?view=settings"); window.dispatchEvent(new PopStateEvent("popstate", { state: null })); });
      await expect(page.getByTestId("composer")).toHaveCount(0);
      await page.evaluate((to) => { history.pushState(null, "", to); window.dispatchEvent(new PopStateEvent("popstate", { state: null })); }, `/dashboard?view=proposals&proposal=${PROPOSAL}`);
      await expect(page.getByTestId("composer")).toBeVisible({ timeout: 30_000 });
      const unread = page.getByTestId("pays-unread"), again = page.getByTestId("pays-usual-retry"), since = page.getByTestId("pays-turned");
      await expect(unread).toHaveText("The venue’s usual payments could not be read.", { timeout: 40_000 });
      await expect(comes(page)).toHaveText(THREE);
      await expect(page.getByTestId("pays-from-usual")).toHaveCount(0);
      await unread.scrollIntoViewIfNeeded();
      await look(page, "sd-unread-over-rows", width, COMPOSER);
      let answered: () => void = () => undefined;
      const wait = new Promise<void>((done) => { answered = done; });
      await page.route(usualRoute, async (route) => { await wait; await route.fulfill({ json: { data: THEIRS } }); });
      await again.focus();
      await page.keyboard.press("Enter");
      await expect(page.locator(BLOCK).getByText("Reading the venue’s usual payments…")).toBeVisible();
      await expect(comes(page)).toHaveText(THREE);
      await look(page, "sda-read-again-over-rows", width, COMPOSER);
      answered();
      await expect(since).toHaveText("The venue’s usual payments have changed since you began.");
      await ringed(page, page.locator(`${BLOCK} [data-pays=title]`), "the payments' title, once Try again has gone");
      await look(page, "se-then-changed", width, COMPOSER);
      // Somebody writes in a row below: the word stays, and the row stands still under them.
      const first = field(page, "0-figure"), before = (await first.boundingBox())?.y;
      await first.fill("30");
      await expect(since).toHaveText("The venue’s usual payments have changed since you began.");
      expect((await first.boundingBox())?.y).toBe(before);
      await look(page, "sf-changed-and-written", width, COMPOSER);
      const wrote = await comes(page).allTextContents(), theirs = page.getByTestId("pays-usual"), undo = page.getByTestId("pays-undo");
      await theirs.press("Enter");
      await expect(comes(page)).toHaveText(["£6,444.90", "£6,444.90 by 8 May 2027"]);
      await undo.scrollIntoViewIfNeeded();
      await look(page, "sg-taken-with-undo", width, COMPOSER);
      await undo.press("Enter");
      await expect(comes(page)).toHaveText(wrote);
      await ringed(page, page.getByTestId("pays-out"), "Leave payments out, once the Undo has gone");
    });

    test("2: in Venue settings, never set, set, and wrong", async ({ page }) => {
      await stand(page, { role: "admin", plan: [NO_PLAN, { ...PLAN, revision: 1, updatedAt: NOW, updatedBy: "Sam Example" }], planSaves: [{ ...PLAN, revision: 1, updatedAt: NOW, updatedBy: "Sam Example" }] }, size);
      await page.goto("/dashboard?view=settings");
      const section = page.getByTestId("payment-plan-settings");
      const begin = section.getByRole("button", { name: "Set the usual payments", exact: true });
      await expect(begin).toBeVisible({ timeout: 60_000 });
      await begin.scrollIntoViewIfNeeded();
      await look(page, "t-never-set", width, SETTINGS);
      await begin.press("Enter");
      await ringed(page, field(page, "0-figure"), "the plan's first figure");
      await look(page, "u-form-empty", width, SETTINGS);
      await field(page, "0-figure").fill("60");
      await section.getByTestId("pays-add").press("Enter");
      await field(page, "1-figure").fill("50");
      await field(page, "1-days").fill("60");
      await field(page, "2-days").fill("14");
      await section.getByTestId("payment-plan-save").press("Enter");
      await expect(section.getByTestId("pays-1-fault")).toBeVisible();
      await ringed(page, field(page, "1-figure"), "the share that is too much");
      await look(page, "v-form-wrong", width, SETTINGS);
      await field(page, "0-figure").fill("25");
      await expect(section.getByTestId("payment-plan-example")).toContainText("£250.00");
      await look(page, "w-form-filled", width, SETTINGS);
      await section.getByTestId("payment-plan-save").press("Enter");
      await ringed(page, section.getByRole("button", { name: "Change the usual payments", exact: true }), "saved: back on the button");
      await look(page, "x-set", width, SETTINGS);
    });

    test("2: in Venue settings, read by who may not set them, and not to be read", async ({ page }) => {
      for (const [name, plan, words] of [["y-reader", PLAN, "administrators and managers set these."], ["y-reader-none", NO_PLAN, "Nothing is set."], ["y-unread", "lost", "could not be read."], ["y-older", "older", "Try again in a few minutes"]] as const) {
        await page.unrouteAll({ behavior: "ignoreErrors" });
        await stand(page, { role: "staff", plan: [plan] }, size);
        await page.goto("/dashboard?view=settings");
        const section = page.getByTestId("payment-plan-settings");
        await expect(section).toContainText(words, { timeout: 60_000 });
        await expect(section.getByRole("button", { name: /usual payments/u })).toHaveCount(0);
        await section.scrollIntoViewIfNeeded();
        await look(page, name, width, SETTINGS);
      }
    });

    test("2: in Venue settings, changed by a colleague meanwhile, and an answer that never came", async ({ page }) => {
      for (const [name, plan, planSaves] of [["za-colleague", [PLAN], ["changed"]], ["zb-not-known", [PLAN, "lost"], ["lost"]], ["zc-signed-out", [PLAN], [401]], ["zd-saving", [PLAN], ["waits"]]] as const) {
        await page.unrouteAll({ behavior: "ignoreErrors" });
        await stand(page, { role: "admin", plan, planSaves }, size);
        await page.goto("/dashboard?view=settings");
        const section = page.getByTestId("payment-plan-settings");
        await section.getByRole("button", { name: "Change the usual payments", exact: true }).click({ timeout: 60_000 });
        await field(page, "0-figure").fill("30");
        await section.getByTestId("payment-plan-save").press("Enter");
        if (name === "zd-saving") await expect(section.getByTestId("payment-plan-save")).toHaveText("Saving the usual payments…");
        else await expect(section.getByRole("alert").or(section.getByTestId("saved-or-yours")).first()).toBeVisible({ timeout: 40_000 });
        await expect.soft(field(page, "0-figure")).toHaveValue("30");
        await section.scrollIntoViewIfNeeded();
        await look(page, name, width, SETTINGS);
        if (name !== "za-colleague") continue;
        await section.getByRole("button", { name: /^Keep mine/u }).press("Enter");
        await ringed(page, section.getByTestId("payment-plan-save"), "settled: on the save");
      }
    });
  });
}

test("1: on the smallest phone the composer's foot never lies over the field that has the keyboard", async ({ page }) => {
  await openComposer(page, {}, { width: 320, height: 568 });
  await priceTheDay(page);
  await page.getByTestId("pays-say").click();
  await ringed(page, field(page, "0-figure"), "the first figure");
  await page.waitForTimeout(600);
  await page.getByTestId("pays-add").click();
  await field(page, "0-figure").focus();
  // Along the whole form with Tab, as somebody without a mouse goes: to the last button of the block.
  for (const mark of ["0-unit", "0-when", "0-remove", "1-figure", "1-unit", "1-when", "1-days", "1-remove", "2-when", "2-days"]) {
    await page.keyboard.press("Tab");
    await ringed(page, field(page, mark), mark);
  }
  await look(page, "o-smallest", 320, COMPOSER);
  await field(page, "2-days").fill("14");
  await saveVersionOf(page);
  await ringed(page, field(page, "0-figure"), "the first that is missing");
  await look(page, "p-smallest-missing", 320, COMPOSER);
});

test("2: on the smallest phone the usual payments are written without a field out of sight", async ({ page }) => {
  await stand(page, { role: "admin", plan: [NO_PLAN] }, { width: 320, height: 568 });
  await page.goto("/dashboard?view=settings");
  const section = page.getByTestId("payment-plan-settings");
  await section.getByRole("button", { name: "Set the usual payments", exact: true }).click({ timeout: 60_000 });
  await ringed(page, field(page, "0-figure"), "the plan's first figure");
  for (const mark of ["0-unit", "0-when", "0-remove", "1-when", "1-days"]) {
    await page.keyboard.press("Tab");
    await ringed(page, field(page, mark), mark);
  }
  await look(page, "ze-smallest-settings", 320, SETTINGS);
});
