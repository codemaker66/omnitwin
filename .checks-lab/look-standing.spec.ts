import { expect, test, type Page } from "@playwright/test";
import {
  NAMED, NOW, ON_ITS_WAY_CHECK, STAFF_ID, STATES, VENUE_ID, WEDDING, depositAnswer, deskAnswer, paymentsAnswer, rowAnswer, sharedAnswer, theirDepositAnswer, theirPaymentsAnswer,
  versionAnswer, writtenAnswer, type State,
} from "./look-standing-answers.js";
import { readPdfPages, squashed } from "./support/pdf-text.js";
import { unreadableText } from "./support/readability.js";

// Pictures of the agreed payments beside what is on record: the money panel, the desk's row and the first screen at 390, 1024 and
// 1440; the client's page at 390, 768 and 1440 and on paper. Put beside the browser stories (packages/web/e2e/) with
// look-standing-answers.ts to run; LAB_OUT names the folder. Every name and figure is made up.
const OUT = process.env.LAB_OUT ?? "test-results";
const API = "http://localhost:3001";
const CLIENT_TOKEN = "clientStandingToken_0123456789abcdefghijklmnopqrstu";
const VENUE = { id: VENUE_ID, name: "Trades Hall Glasgow", slug: "trades-hall", address: "85 Glassford Street", logoUrl: null, brandColour: null, timezone: "Europe/London", spaces: [] };

/** What the API holds now: the state, whether the payments can be read, what was written down since, and the reads that wait for their answer. */
interface House { state: State; reads: "well" | "not" | "late"; recorded: number; readonly waiting: (() => void)[] }
const house = (state: State, reads: House["reads"] = "well"): House => ({ state, reads, recorded: 0, waiting: [] });
/** Holds a read back until the look lets it go. */
const held = (now: House): Promise<void> => now.reads === "late" ? new Promise((resolve) => { now.waiting.push(resolve); }) : Promise.resolve();
const letGo = (now: House): void => { now.reads = "well"; for (const go of now.waiting.splice(0)) go(); };
/** Somebody comes back to the page: with nothing hidden before, only the event itself. */
const comeBack = (page: Page): Promise<void> => page.evaluate(() => { document.dispatchEvent(new Event("visibilitychange")); });

/** The desk with one accepted wedding on it. */
async function openDesk(page: Page, width: number, now: House): Promise<void> {
  await page.setViewportSize({ width, height: width < 500 ? 844 : 900 });
  await page.addInitScript(({ venueId, staffId }) => {
    Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
    Object.defineProperty(window, "__OMNITWIN_SEED_USER__", {
      value: { id: staffId, email: "catherine@standing.test", role: "staff", platformRole: "none", venueId, name: "Catherine Tait" }, writable: false,
    });
  }, { venueId: VENUE_ID, staffId: STAFF_ID });
  await page.route(`${API}/**`, async (route) => {
    const request = route.request(), path = new URL(request.url()).pathname, of = `/proposals/${WEDDING}`;
    const say = (data: unknown, status = 200): Promise<void> => route.fulfill({ status, json: { data } });
    if (path === "/proposals/desk") await route.fulfill({ json: deskAnswer(now.state) });
    else if (path === of) await say(rowAnswer(now.state));
    else if (path === `${of}/versions/latest`) await say(versionAnswer(now.state));
    else if (path === `${of}/deposit`) await say(depositAnswer(now.state));
    else if (path === `${of}/payments` && request.method() === "POST" && now.state.request?.state === "processing") {
      await route.fulfill({ status: 409, json: { error: "Please look at this once more. Nothing has been recorded yet.", code: "PAYMENT_CHECK", details: ON_ITS_WAY_CHECK } });
    } else if (path === `${of}/payments` && request.method() === "POST") {
      now.recorded += (request.postDataJSON() as { amountMinor: number }).amountMinor;
      await say(writtenAnswer(now.state, now.recorded), 201);
    } else if (path === `${of}/payments`) {
      await held(now);
      if (now.reads === "not") await route.fulfill({ status: 503, json: { error: "Not now", code: "UNAVAILABLE" } });
      else await say(paymentsAnswer(now.state, now.recorded));
    } else if (path === `${of}/contract`) await say({ acceptedVersion: 2, clientEmail: "elaine@example.test", versions: [] });
    else if (path === `${of}/history` || path === `${of}/comments`) await say([]);
    else if (path === `${of}/event`) await say({ facts: { eventDate: "2027-06-05", guestCount: 110, occasion: "wedding", roomName: "Grand Hall", roomSlug: "grand-hall" }, spaceId: null });
    else if (path === `/venues/${VENUE_ID}` || path === "/venues") await say(path === "/venues" ? [VENUE] : VENUE);
    else if (path === "/enquiries") await route.fulfill({ json: { data: [], meta: { total: 0, limit: 20, offset: 0, order: "created_desc" } } });
    else if (path === "/enquiries/reply-alarm") await say({ thresholdHours: 24, asOf: NOW, overdue: 0, longest: null, enquiries: [], nextDueAt: null });
    else if (path === "/notifications/unread-count") await say({ unread: 0 });
    else if (path.startsWith("/notifications") || path.startsWith(`/venues/${VENUE_ID}/`)) await say([]);
    else await route.fulfill({ status: 404, json: { error: `Not emulated: ${path}` } });
  });
}

/** Their link. */
async function serve(page: Page, now: House): Promise<void> {
  const share = `${API}/proposal-share/${CLIENT_TOKEN}`;
  await page.route(share, (route) => route.fulfill({ json: { data: sharedAnswer(now.state) } }));
  await page.route(`${share}/deposit`, (route) => route.fulfill({ json: { data: theirDepositAnswer(now.state) } }));
  await page.route(`${share}/payments`, async (route) => {
    await held(now);
    if (now.reads === "not") await route.fulfill({ status: 503, json: { error: "Not now", code: "UNAVAILABLE" } });
    else await route.fulfill({ json: { data: theirPaymentsAnswer(now.state) } });
  });
  await page.route(`${share}/contract`, (route) => route.fulfill({ json: { data: { consentStatement: "I agree.", contract: null } } }));
}

/** Several desks lie on a sheet drawn as a ::before, which the reading of what is behind a text passes over: while it reads, the element has its sheet's colour. */
async function sheets(page: Page, laid: boolean): Promise<void> {
  await page.evaluate((lay) => {
    for (const element of document.querySelectorAll<HTMLElement>("body *")) {
      if (!lay) { if (element.dataset["sheet"] !== undefined) { element.style.backgroundColor = ""; delete element.dataset["sheet"]; } continue; }
      if (element.style.backgroundColor !== "") continue;
      for (const part of ["::before", "::after"]) {
        const drawn = getComputedStyle(element, part), box = element.getBoundingClientRect();
        if (drawn.content === "none" || drawn.position !== "absolute" || /rgba\(0, 0, 0, 0\)|transparent/u.test(drawn.backgroundColor)) continue;
        if (Number.parseFloat(drawn.width) < box.width * 0.9 || Number.parseFloat(drawn.height) < box.height * 0.9 || box.width === 0) continue;
        element.style.backgroundColor = drawn.backgroundColor;
        element.dataset["sheet"] = "";
      }
    }
  }, laid);
}

/** The screen as they see it, the part by itself, and that nothing in it is too wide, too small, too faint or broken in the middle of a sum. */
async function look(page: Page, name: string, width: number, part: string): Promise<void> {
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.locator(part).first().scrollIntoViewIfNeeded();
  await page.evaluate(() => Promise.all(document.getAnimations()
    .filter((one) => one.effect?.getComputedTiming().endTime !== Infinity).map((one) => one.finished.catch(() => undefined))).then(() => undefined));
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${OUT}/${name}-${String(width)}.png` });
  await page.locator(part).first().screenshot({ path: `${OUT}/${name}-close-${String(width)}.png` });
  const at = `${name} at ${String(width)}`;
  expect.soft(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), `${at} is not wider than the screen`).toBeLessThanOrEqual(1);
  const broken = await page.locator(part).first().evaluate((root) => {
    const found: string[] = [], walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walk.nextNode(); node !== null; node = walk.nextNode()) {
      for (const sum of (node.textContent ?? "").matchAll(/£[\d,.]*\d/gu)) {
        const range = document.createRange();
        range.setStart(node, sum.index);
        range.setEnd(node, sum.index + sum[0].length);
        if (new Set([...range.getClientRects()].map((box) => Math.round(box.top))).size > 1) found.push(sum[0]);
      }
    }
    return found;
  });
  expect.soft(broken, `${at}: each sum stays on one line`).toEqual([]);
  await expect.soft(page.locator(part).first(), `${at}: no reproach and no thanks`).not.toContainText(/overdue|outstanding|arrears|thank/iu);
  await sheets(page, true);
  const unreadable = await unreadableText(page, part, at);
  await sheets(page, false);
  expect.soft(unreadable).toEqual([]);
}

/** The money panel's three parts: the deposit, the agreed payments and what the venue wrote down, with its form. */
const MONEY = ["deposit-panel", "agreed-standing", "recorded-payments"] as const;

const ROW = `[data-testid=proposal-row-${WEDDING}]`;

/** Every word of the row's money can be read: none of it is cut, and all of it is inside the row. */
async function uncut(page: Page, says: readonly string[], at: string): Promise<void> {
  const line = page.locator(`${ROW} .pr-row__money`);
  await expect.soft(line, at).toHaveText(says.join(" · "));
  const seen = await line.evaluate((words) => {
    const row = words.closest("button")?.getBoundingClientRect(), range = document.createRange();
    range.selectNodeContents(words);
    const outside = [...range.getClientRects()].filter((box) => row === undefined || box.left < row.left || box.right > row.right || box.top < row.top || box.bottom > row.bottom);
    return { over: words.scrollWidth - words.clientWidth, outside: outside.length, lines: new Set([...range.getClientRects()].map((box) => Math.round(box.top))).size };
  });
  expect.soft(seen.over, `${at}: nothing of it is cut`).toBeLessThanOrEqual(0);
  expect.soft(seen.outside, `${at}: all of it is inside the row`).toBe(0);
  const facts = await page.locator(`${ROW} .enq-row__meta`).evaluate((words) => words.getBoundingClientRect().height / Number.parseFloat(getComputedStyle(words).lineHeight));
  // On a phone the facts wrap too, as they did.
  if ((page.viewportSize()?.width ?? 0) >= 1024) expect.soft(Math.round(facts), `${at}: the facts stay on one line`).toBe(1);
}

for (const width of [320, 390, 1024, 1280, 1440]) {
  test(`the row's money is never cut, by itself and beside an open proposal, at ${String(width)}`, async ({ page }) => {
    test.setTimeout(300_000);
    const now = house(NAMED.LONGEST);
    await openDesk(page, width, now);
    for (const state of [...STATES, NAMED.AFTER_THE_EVENT]) {
      now.state = state;
      await page.clock.setFixedTime(new Date(state.at ?? NOW));
      await page.goto("/dashboard?view=proposals");
      await uncut(page, state.row.says, `${state.name} at ${String(width)}`);
      if (state === NAMED.LONGEST) await look(page, "money-longest", width, ROW);
      // Below this the open proposal has the screen to itself.
      if (width < 1180) continue;
      await page.goto(`/dashboard?view=proposals&proposal=${WEDDING}`);
      await uncut(page, state.row.says, `${state.name} at ${String(width)}, beside the open proposal`);
      if (state === NAMED.LONGEST) await look(page, "money-longest-beside", width, ROW);
    }
  });
}

for (const width of [390, 1024, 1440]) {
  test(`the money panel and the row say the same of each state, at ${String(width)}`, async ({ page }) => {
    test.setTimeout(300_000);
    const now = house(NAMED.NOTHING_HELD);
    await openDesk(page, width, now);
    for (const state of [...STATES, NAMED.AFTER_THE_EVENT]) {
      now.state = state;
      await page.clock.setFixedTime(new Date(state.at ?? NOW));
      await page.goto("/dashboard?view=proposals");
      await expect.soft(page.locator(ROW)).toHaveAttribute("aria-label", new RegExp(`, ${state.row.says.join(", ").replaceAll(".", "\\.")}(,|$)`, "u"));
      await look(page, `row-${state.name}`, width, ROW);
      await page.goto(`/dashboard?view=proposals&proposal=${WEDDING}`);
      const agreed = page.getByTestId("agreed-standing");
      await expect(agreed.getByRole("listitem")).toHaveText([...state.staff.list]);
      await expect.soft(agreed.locator("p")).toHaveText([...state.staff.notes]);
      // What a payment on its way is for is not pressed for.
      if (state.request?.state === "processing") await expect.soft(agreed.getByRole("listitem").first().locator("strong")).toHaveCount(0);
      if (state.staff.deposit !== undefined) await expect.soft(page.getByTestId("deposit-agreed")).toHaveText(state.staff.deposit);
      const { heldMinor = 0, goingAhead = true } = state.told;
      await expect.soft(page.getByTestId("archive-not-on-record")).toHaveCount(heldMinor < 1_288_980 && goingAhead ? 1 : 0);
      await look(page, `desk-${state.name}`, width, "[data-testid=agreed-standing]");
    }
  });

  test(`a payment written down moves the list, the record and the words beside Archive in one step, at ${String(width)}`, async ({ page }) => {
    const now = house(NAMED.FIRST_PART);
    await openDesk(page, width, now);
    await page.clock.setFixedTime(new Date(NOW));
    await page.goto(`/dashboard?view=proposals&proposal=${WEDDING}`);
    const agreed = page.getByTestId("agreed-standing"), amount = page.getByTestId("payment-amount");
    await expect(agreed.locator("p")).toHaveText("£3,222.45 of £12,889.80 is on record.");
    await page.getByTestId("record-payment").click();
    await expect(amount).toHaveValue("6444.90");
    await amount.fill("1777.55");
    // From here the page has only the answer to the press: every later read fails.
    now.reads = "not";
    await page.getByTestId("payment-confirm").click();
    await expect(agreed.locator("p").first()).toHaveText("£5,000.00 of £12,889.80 is on record.");
    await expect(agreed.getByRole("listitem").nth(1)).toHaveText("Second payment · £6,444.90 £4,667.35 due since 6 April 2027, £1,777.55 on record");
    // What is held of it all is said once, with the agreed payments.
    await expect(page.getByTestId("payments-held")).toHaveCount(0);
    await expect(page.getByTestId("archive-not-on-record")).toHaveText("£7,889.80 of the agreed payments is not on record here.");
    await expect(agreed).toContainText("This may be out of date: the payments could not be read again just now.");
    await look(page, "desk-q-after-a-press-and-a-lost-read", width, "[data-testid=agreed-standing]");
  });

  test(`an answer that is late is a missed one until it comes, at ${String(width)}`, async ({ page }) => {
    test.setTimeout(90_000);
    const now = house(NAMED.FIRST_PART);
    await openDesk(page, width, now);
    await page.clock.setFixedTime(new Date(NOW));
    await page.goto(`/dashboard?view=proposals&proposal=${WEDDING}`);
    const agreed = page.getByTestId("agreed-standing");
    await expect(agreed.locator("p")).toHaveText("£3,222.45 of £12,889.80 is on record.");
    now.state = NAMED.FIVE_THOUSAND;
    now.reads = "late";
    await comeBack(page);
    await expect(agreed).toContainText("This may be out of date: the payments could not be read again just now.", { timeout: 25_000 });
    await expect(agreed.locator("p").first()).toHaveText("£3,222.45 of £12,889.80 is on record.");
    await look(page, "desk-w-answer-late", width, "[data-testid=agreed-standing]");
    letGo(now);
    // For a moment the word that it may be out of date still stands beside it.
    await expect(agreed.locator("p")).toHaveCount(1);
    await expect(agreed.locator("p")).toHaveText("£5,000.00 of £12,889.80 is on record.");
  });

  test(`a bank payment on its way is asked about by its own name before it is written down, at ${String(width)}`, async ({ page }) => {
    await openDesk(page, width, house(NAMED.ON_ITS_WAY));
    await page.clock.setFixedTime(new Date(NOW));
    await page.goto(`/dashboard?view=proposals&proposal=${WEDDING}`);
    await expect(page.getByTestId("deposit-state")).toContainText("Not paid yet: a bank payment of £3,222.45 is on its way.");
    await expect(page.getByTestId("agreed-standing")).toContainText("A bank payment of £3,222.45 is on its way. It is not counted here yet.");
    await page.getByTestId("record-payment").click();
    // Nobody holds that money: no sum is filled in.
    await expect(page.getByTestId("payment-amount")).toHaveValue("");
    await look(page, "desk-m2-form-beside-a-payment-on-its-way", width, "[data-testid=recorded-payments]");
    await page.getByTestId("payment-amount").fill("3222.45");
    await page.getByTestId("payment-confirm").click();
    const question = page.getByTestId("payment-question");
    await expect(question).toContainText("A bank payment of £3,222.45 from the client has been on its way since 19 April 2027, and can still fail. Is this other money?");
    for (const part of MONEY) await expect(page.getByTestId(part)).not.toContainText(/card payment|by card on/iu);
    await look(page, "desk-m3-question-on-its-way", width, "[data-testid=payment-question]");
  });

  test(`an event that is off asks for nothing in the money panel, and the form begins with no sum, at ${String(width)}`, async ({ page }) => {
    await openDesk(page, width, house(NAMED.OFF_WITH_A_PART));
    await page.clock.setFixedTime(new Date(NOW));
    await page.goto(`/dashboard?view=proposals&proposal=${WEDDING}`);
    await expect(page.getByTestId("deposit-state")).toHaveText("£1,000.00 of it is received, by the venue's own record.");
    await expect(page.getByTestId("deposit-asked")).toContainText("£3,222.45");
    for (const part of MONEY) await expect(page.getByTestId(part)).not.toContainText(/still due|due since|due now|waiting for/iu);
    await page.getByTestId("record-payment").click();
    await expect(page.getByTestId("payment-amount")).toHaveValue("");
    await look(page, "desk-k3-event-off-form", width, "[data-testid=recorded-payments]");
  });

  test(`a list that was never read is not an empty one, at ${String(width)}`, async ({ page }) => {
    const now = house(NAMED.FIVE_THOUSAND, "not");
    await openDesk(page, width, now);
    await page.clock.setFixedTime(new Date(NOW));
    await page.goto(`/dashboard?view=proposals&proposal=${WEDDING}`);
    const record = page.getByTestId("recorded-payments");
    await expect(record).toContainText("What is due, and the payments the venue wrote down, could not be read.");
    await expect(page.getByTestId("agreed-standing")).toHaveCount(0);
    await look(page, "desk-r-not-read", width, "[data-testid=recorded-payments]");
    now.reads = "well";
    await record.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByTestId("agreed-standing").getByRole("listitem")).toHaveCount(3);
  });

  test(`the first screen counts the deposits that are not whole, at ${String(width)}`, async ({ page }) => {
    const now = house(NAMED.NOTHING_HELD);
    await openDesk(page, width, now);
    await page.clock.setFixedTime(new Date(NOW));
    await page.goto("/dashboard");
    await expect(page.getByTestId("deposits-not-on-record")).toHaveText("1 deposit not on record");
    await look(page, "first-a-one", width, ".enq-head");
    now.state = NAMED.FIRST_PART;
    const counted = page.waitForResponse((answer) => new URL(answer.url()).pathname === "/proposals/desk");
    await page.goto("/dashboard");
    await counted;
    await expect(page.locator(".enq-head")).toBeVisible();
    await expect(page.getByTestId("deposits-not-on-record")).toHaveCount(0);
    await look(page, "first-b-none", width, ".enq-head");
  });
}

for (const width of [390, 768, 1440]) {
  test(`the client reads what comes next, at ${String(width)}`, async ({ page }) => {
    test.setTimeout(300_000);
    await page.setViewportSize({ width, height: width < 500 ? 844 : 1000 });
    const now = house(NAMED.NOTHING_HELD);
    await serve(page, now);
    for (const state of [NAMED.AFTER_THE_EVENT, ...STATES]) {
      now.state = state;
      await page.clock.setFixedTime(new Date(state.at ?? NOW));
      await page.goto(`/proposal-share/${CLIENT_TOKEN}`);
      const section = page.getByTestId("client-standing");
      await expect(section).toBeVisible();
      await expect(section.getByRole("listitem")).toHaveText([...state.client.list]);
      for (const words of state.client.says) await expect.soft(section).toContainText(words);
      // Where nothing more is asked for, nothing can be paid.
      const asks = state.request?.state === "requested" && state.told.goingAhead !== false;
      if (state.request !== undefined) {
        // Once the event is off there is no word of a deposit that was neither paid nor on its way.
        if (state.told.goingAhead === false) {
          await expect(page.getByText("Checking for a deposit…")).toHaveCount(0);
          await expect(page.getByTestId("client-deposit")).toHaveCount(0);
        } else {
          await expect(page.getByTestId("client-deposit")).toBeVisible();
          await look(page, `deposit-${state.name}`, width, "[data-testid=client-deposit]");
        }
      }
      await expect.soft(page.getByTestId("pay-deposit")).toHaveCount(asks ? 1 : 0);
      await expect.soft(page.locator("body")).not.toContainText(/INVENTED-REFERENCE|An office note|Catherine Tait/u);
      await look(page, `client-${state.name}`, width, "[data-testid=client-standing]");
    }
    // One payment has one day on the whole page: written down on the 10th, it is due from then, under the total and in the list.
    const later = STATES.find(({ name }) => name === "n-written-down-later") ?? NAMED.NOTHING_HELD;
    now.state = later;
    await page.clock.setFixedTime(new Date(NOW));
    await page.goto(`/proposal-share/${CLIENT_TOKEN}`);
    await expect(page.getByTestId("schedule-payments").locator("p")).toContainText("10 April 2027");
    await expect(page.getByTestId("client-standing")).toContainText("recorded 10 April 2027");
  });

  test(`the client is told that an answer is late, and reads it once it comes, at ${String(width)}`, async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width, height: width < 500 ? 844 : 1000 });
    const now = house(NAMED.FIRST_PART);
    await serve(page, now);
    await page.clock.setFixedTime(new Date(NOW));
    await page.goto(`/proposal-share/${CLIENT_TOKEN}`);
    const next = page.getByTestId("next-payment");
    await expect(next).toContainText("Next: £6,444.90, due since 6 April 2027.");
    now.state = NAMED.FIVE_THOUSAND;
    now.reads = "late";
    await comeBack(page);
    await expect(page.getByText("This may be out of date: it could not be read again just now.")).toBeVisible({ timeout: 25_000 });
    await expect(next).toContainText("Next: £6,444.90, due since 6 April 2027.");
    await look(page, "client-w-answer-late", width, "[data-testid=client-standing]");
    letGo(now);
    await expect(next).toContainText("Next: £4,667.35, due since 6 April 2027.");
    await expect(page.getByText("This may be out of date: it could not be read again just now.")).toHaveCount(0);
  });

  test(`the client is told what could not be read, at ${String(width)}`, async ({ page }) => {
    await page.setViewportSize({ width, height: width < 500 ? 844 : 1000 });
    const now = house(NAMED.FIVE_THOUSAND, "not");
    await serve(page, now);
    await page.clock.setFixedTime(new Date(NOW));
    await page.goto(`/proposal-share/${CLIENT_TOKEN}`);
    const record = page.getByTestId("client-payments");
    await expect(record.getByRole("alert")).toHaveText("What is due, and whether the venue has payments from you on record, could not be read just now.");
    await expect(page.getByTestId("client-standing")).toHaveCount(0);
    await look(page, "client-r-not-read", width, "[data-testid=client-payments]");
    now.reads = "well";
    await record.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByTestId("next-payment")).toContainText("Next: £4,667.35, due since 6 April 2027.");
  });
}

test("on paper the client has the proposal with its agreed days, and no list that will be out of date", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.clock.setFixedTime(new Date(NOW));
  await serve(page, house(NAMED.FIVE_THOUSAND));
  await page.goto(`/proposal-share/${CLIENT_TOKEN}`);
  await expect(page.getByTestId("client-standing")).toBeVisible();
  const paper = readPdfPages(await page.pdf({ format: "A4", printBackground: true, path: `${OUT}/client-on-paper.pdf` })).map((sheet) => squashed(sheet.text)).join("");
  expect(paper).toContain("Secondpayment,by6April2027");
  expect(paper).not.toContain("Yourpayments");
  expect(paper).not.toContain("Next:");
});
