import { expect, test, type Page } from "@playwright/test";
import { unreadableText } from "./support/readability.js";

test.use({ deviceScaleFactor: 2 });

const API = "http://localhost:3001";
const TOKEN = "clientDepositToken_0123456789abcdefghijklmnopqrstuv";
const CHECKOUT = "https://checkout.stripe.com/c/pay/cs_test_e2e_deposit";

// ---------------------------------------------------------------------------
// The client's deposit (Plan 19 L5), against route-mocked API responses
// (house pattern): below an accepted proposal, what is asked and from which
// version, the test-mode line, Pay that opens Stripe's own page, the page on
// return once Stripe has confirmed, and a declined attempt the client can try
// again. Stripe's page itself is stubbed: nothing leaves the browser.
// ---------------------------------------------------------------------------

const ACCEPTED = {
  title: "Autumn gala — Grand Hall",
  status: "accepted",
  sentAt: "2026-10-20T10:00:00.000Z",
  venueName: "Trades Hall Glasgow",
  venueSlug: "trades-hall-glasgow",
  venueAddress: "85 Glassford Street, Glasgow G1 1UH",
  preparedAt: "2026-10-20T09:30:00.000Z",
  facts: { eventDate: "2026-12-05", guestCount: 180, occasion: "gala", roomName: "Grand Hall", roomSlug: "grand-hall" },
  accepted: { by: "Ada Client", at: "2026-10-21T12:00:00.000Z" },
  clientMessage: null,
  capacityNote: null,
  quote: {
    quoteId: null, currency: "GBP",
    lineItems: [{ description: "Grand Hall hire", quantity: 1, unitAmountMinor: 250000, lineTotalMinor: 250000 }],
    subtotalMinor: 250000, totalMinor: 250000,
  },
  version: 1,
  comments: [],
};

const REQUEST = {
  id: "8c6d4f7e-1d0b-4e37-9a38-7b1f2f0c9d11", state: "requested", basis: "percent", percentBasisPoints: 2500,
  amountMinor: 62500, currency: "GBP", quoteTotalMinor: 250000, proposalVersion: 1,
  createdAt: "2026-10-27T10:00:00.000Z", cancelledAt: null, payments: [] as unknown[],
};


async function serve(page: Page, deposit: unknown, onCheckout?: (body: unknown) => void, payments: readonly Record<string, unknown>[] = [], payable = true): Promise<void> {
  await page.route(`${API}/proposal-share/${TOKEN}`, (route) => { void route.fulfill({ json: { data: ACCEPTED } }); });
  await page.route(`${API}/proposal-share/${TOKEN}/deposit`, (route) => { void route.fulfill({ json: { data: { mode: "test", request: deposit, payable } } }); });
  // What the venue wrote down itself: a bank transfer, cash, a cheque.
  const received = payments.reduce((sum, payment) => sum + (payment["correctedOn"] === null ? Number(payment["amountMinor"]) : 0), 0);
  await page.route(`${API}/proposal-share/${TOKEN}/payments`, (route) => {
    void route.fulfill({ json: { data: { currency: "GBP", receivedMinor: received, givenBackMinor: 0, payments } } });
  });
  // No contract prepared here (proposal-contract.spec.ts signs one).
  await page.route(`${API}/proposal-share/${TOKEN}/contract`, (route) => { void route.fulfill({ json: { data: { consentStatement: "I agree.", contract: null } } }); });
  await page.route(`${API}/proposal-share/${TOKEN}/deposit/checkout`, (route) => {
    onCheckout?.(route.request().postDataJSON());
    void route.fulfill({ json: { data: { url: CHECKOUT } } });
  });
  await page.route("https://checkout.stripe.com/**", (route) => {
    void route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Stripe test checkout</title><h1>Stripe test checkout</h1>" });
  });
}


// ---- T-943, looked at: from here on this lab's own scenes; what stands above is the spec's own stand-in server. ----
const OUT = process.env["LAB_OUT"] ?? "test-results";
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
/** The place as a person has it before them, the whole part it stands in, and what is too faint, too small to press or too wide there. */
async function look(page: Page, name: string, width: number, part: string, at?: string): Promise<void> {
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  if (at !== undefined) await page.locator(at).first().evaluate((element) => { element.scrollIntoView({ block: "center", behavior: "instant" }); });
  await page.evaluate(() => Promise.all(document.getAnimations()
    .filter((one) => one.effect?.getComputedTiming().endTime !== Infinity).map((one) => one.finished.catch(() => undefined))).then(() => undefined));
  await page.screenshot({ path: `${OUT}/${name}-${String(width)}.png` });
  await page.locator(part).first().screenshot({ path: `${OUT}/${name}-${String(width)}-part.png` });
  await sheets(page, true);
  const faint = await unreadableText(page, part, `${name} at ${String(width)}`);
  await sheets(page, false);
  expect.soft(faint, `${name} at ${String(width)}: every word can be read`).toEqual([]);
  if (width < 600) {
    const small = await page.locator(`${part} button:visible, ${part} label:has(input[type=radio]):visible, ${part} input:not([type=radio]):visible, ${part} textarea:visible`).evaluateAll((all) => all
      .map((one) => ({ what: (one.textContent ?? "").trim().slice(0, 40) || one.getAttribute("data-testid"), height: Math.round(one.getBoundingClientRect().height) })).filter((one) => one.height < 44));
    if (small.length > 0) console.log(`SMALL ${name} ${JSON.stringify(small)}`);
  }
  expect.soft(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${name} at ${String(width)}: nothing runs off the side`).toBeLessThanOrEqual(1);
}

const PAID = { direction: "received", amountMinor: 62500, currency: "GBP", method: "bank_transfer", paidOn: "2026-10-27", depositRequestId: REQUEST.id, correctedOn: null };
const DEPOSIT = "[data-testid='client-deposit']", ON_RECORD = "[data-testid='client-payments']";

for (const width of [390, 1440]) {
  test.describe(`the client's page at ${String(width)}`, () => {
    test.use({ viewport: { width, height: width < 600 ? 844 : 900 } });
    test.setTimeout(120_000);

    test("g the deposit came by bank transfer, beside a line the venue put right", async ({ page }) => {
      await serve(page, { ...REQUEST, state: "paid" }, undefined, [PAID, { ...PAID, amountMinor: 65200, correctedOn: "2026-10-28" }], false);
      await page.goto(`/proposal-share/${TOKEN}`);
      await expect(page.getByTestId("deposit-standing")).toContainText("£625.00");
      await expect(page.getByRole("button", { name: /^Pay/u })).toHaveCount(0);
      await look(page, "g-paid", width, DEPOSIT, DEPOSIT);
      await look(page, "g-on-record", width, ON_RECORD, ON_RECORD);
    });

    test("h part of it is with the venue, so the card page stays shut and says why", async ({ page }) => {
      await serve(page, REQUEST, undefined, [{ ...PAID, amountMinor: 20000, method: "cash" }], false);
      await page.goto(`/proposal-share/${TOKEN}`);
      await expect(page.getByTestId("client-payments").getByRole("listitem")).toHaveCount(1);
      await expect(page.getByRole("button", { name: /^Pay/u })).toHaveCount(0);
      await look(page, "h-part", width, DEPOSIT, DEPOSIT);
    });

    test("i the venue's records cannot be read, and the deposit still stands", async ({ page }) => {
      await serve(page, REQUEST);
      await page.route(`${API}/proposal-share/${TOKEN}/payments`, (route) => { void route.fulfill({ status: 503, json: { error: "Please try again in a moment", code: "UNAVAILABLE" } }); });
      await page.goto(`/proposal-share/${TOKEN}`);
      await expect(page.getByTestId("client-payments").getByRole("alert")).toBeVisible();
      await look(page, "i-unread", width, ON_RECORD, ON_RECORD);
      await look(page, "i-deposit", width, DEPOSIT, DEPOSIT);
    });
  });
}
