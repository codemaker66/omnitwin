import http, { createServer, type Server } from "node:http";
import https from "node:https";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cardStandIn, requireCardsAtTheStandIn, sendCardsToTheStandIn } from "../scripts/journeys-card-stand-in.js";
import { CARD_STAND_IN_KEY, CARD_STAND_IN_SIGNING_SECRET, JOURNEYS_HOST } from "../scripts/journeys-stack-target.js";
import { readBody } from "../scripts/stand-in-http.js";
import { parseStripeEvent } from "../services/payments/deposit-events.js";
import { StripeDepositGateway, type CheckoutSessionRequest } from "../services/payments/deposit-gateway.js";

// ---------------------------------------------------------------------------
// The journeys' stand-in for the card provider, asked by the product's own
// gateway through the provider's own client: nothing of either is replaced but
// where a request to the provider goes. A second server stands for the API's
// webhook and keeps what is reported to it.
// ---------------------------------------------------------------------------

const servers: Server[] = [];
let leave: (() => void) | null = null;
let origin = "";
let reports: { readonly body: string; readonly signature: string | undefined }[] = [];
let webhookAnswers = 200;

function listen(server: Server): Promise<string> {
  servers.push(server);
  return new Promise((up) => {
    server.listen(0, JOURNEYS_HOST, () => { up(`http://${JOURNEYS_HOST}:${String((server.address() as AddressInfo).port)}`); });
  });
}

beforeEach(async () => {
  reports = [];
  webhookAnswers = 200;
  const webhook = await listen(createServer((request, response) => {
    void readBody(request).then((body) => {
      const signature = request.headers["stripe-signature"];
      reports.push({ body, signature: typeof signature === "string" ? signature : undefined });
      response.writeHead(webhookAnswers).end();
    });
  }));
  const cards = cardStandIn({ key: CARD_STAND_IN_KEY, signingSecret: CARD_STAND_IN_SIGNING_SECRET, reportsTo: `${webhook}/webhooks/stripe` });
  origin = await listen(createServer((request, response) => {
    const path = new URL(request.url ?? "/", "http://stand-in.test").pathname;
    if (cards.answersFor(path)) void cards.answer(request, response, path);
    else response.writeHead(404).end();
  }));
  leave = sendCardsToTheStandIn(Number(new URL(origin).port));
});

afterEach(async () => {
  leave?.();
  leave = null;
  for (const server of servers.splice(0)) {
    await new Promise<void>((closed) => {
      server.close(() => { closed(); });
      server.closeAllConnections();
    });
  }
});

const gateway = (key: string = CARD_STAND_IN_KEY): StripeDepositGateway => new StripeDepositGateway(key, CARD_STAND_IN_SIGNING_SECRET);

function deposit(change: Partial<CheckoutSessionRequest> = {}): CheckoutSessionRequest {
  return {
    amountMinor: 62_500, currency: "GBP", description: "Deposit: Kinnear <retirement> dinner", customerEmail: null,
    successUrl: "http://127.0.0.1:5183/deposit-return?outcome=returned", cancelUrl: "http://127.0.0.1:5183/deposit-return?outcome=left",
    expiresAt: new Date(Date.now() + 60 * 60_000),
    metadata: { venue_id: "venue", proposal_id: "proposal", deposit_request_id: "request", deposit_payment_id: "payment" },
    idempotencyKey: "venviewer-deposit-payment", ...change,
  };
}

/** The page's address on this machine: where a journey's browser is answered from when it opens the provider's. */
const here = (url: string): string => `${origin}${new URL(url).pathname}`;
const press = (url: string): Promise<Response> => fetch(here(url), { method: "POST" });

describe("the stand-in card provider, asked by the product's own gateway", () => {
  it("opens a page at the provider's address, for the amount asked, in test mode", async () => {
    const asked = deposit();
    const page = await gateway().createCheckoutSession(asked);
    expect(page).toEqual({
      id: expect.stringMatching(/^cs_test_/u) as string, url: `https://checkout.stripe.com/c/pay/${page.id}`,
      expiresAt: new Date(Math.floor(asked.expiresAt.getTime() / 1000) * 1000), livemode: false,
    });
    const shown = await (await fetch(here(page.url))).text();
    expect(shown).toContain(">Pay £625.00</button>");
    // The proposal's title is somebody's typing: it is shown as words, never read as part of the page.
    expect(shown).toContain("Deposit: Kinnear &#60;retirement&#62; dinner");
  });

  it("reports a payment made on the page once, signed as the provider signs, and sends the client back", async () => {
    const stripe = gateway();
    const page = await stripe.createCheckoutSession(deposit());
    const paid = await press(page.url);
    expect(paid.status).toBe(200);
    expect(await paid.json()).toEqual({ url: "http://127.0.0.1:5183/deposit-return?outcome=returned" });
    expect(reports).toHaveLength(1);
    const verified = stripe.verifyWebhook(Buffer.from(reports[0]?.body ?? "", "utf8"), reports[0]?.signature);
    expect(parseStripeEvent(verified)).toMatchObject({
      type: "checkout.session.completed", livemode: false,
      event: { kind: "session_paid", sessionId: page.id, amountMinor: 62_500, currency: "gbp", paymentIntentId: expect.stringMatching(/^pi_/u) as string },
    });
    // The same page is not paid twice.
    expect((await press(page.url)).status).toBe(409);
    expect(reports).toHaveLength(1);
  });

  it("does not send the client back as paid when the API would not take the report", async () => {
    const page = await gateway().createCheckoutSession(deposit());
    webhookAnswers = 500;
    expect((await press(page.url)).status).toBe(502);
  });

  it("closes an open page, which then cannot be paid, and says of a paid one that it is", async () => {
    const stripe = gateway();
    const open = await stripe.createCheckoutSession(deposit());
    expect(await stripe.closeCheckoutSession(open.id)).toBe("closed");
    expect((await press(open.url)).status).toBe(409);
    expect(reports).toHaveLength(0);
    const paid = await stripe.createCheckoutSession(deposit());
    await press(paid.url);
    expect(await stripe.closeCheckoutSession(paid.id)).toBe("complete");
  });

  it("answers to its own key and to no other", async () => {
    await expect(gateway("sk_test_not_ours").createCheckoutSession(deposit())).rejects.toThrow("its own key only");
  });

  it("opens no page that has lapsed as it is asked for", async () => {
    await expect(gateway().createCheckoutSession(deposit({ expiresAt: new Date(Date.now() - 60_000) }))).rejects.toThrow("one payment of one amount");
  });
});

describe("where this process's requests to the card provider go", () => {
  it("only the provider's own are carried: any other is made as it was asked", async () => {
    const other = await listen(createServer((request, response) => { response.writeHead(200).end(request.url); }));
    // Asked the way Stripe's client asks, of another host: https keeps it, and there is no certificate on this port.
    const answered = await new Promise<string>((done) => {
      const request = https.request({ host: JOURNEYS_HOST, port: Number(new URL(other).port), path: "/v1/checkout/sessions" }, () => { done("answered"); });
      request.on("error", (error: NodeJS.ErrnoException) => { done(error.code ?? "refused"); });
      request.end();
    });
    expect(answered).not.toBe("answered");
    expect(await (await fetch(`${other}/plain`)).text()).toBe("/plain");
  });

  it("is said by a check while they are carried, and refused before and after", () => {
    expect(() => { requireCardsAtTheStandIn(); }).not.toThrow();
    leave?.();
    leave = null;
    expect(() => { requireCardsAtTheStandIn(); }).toThrow("its own stand-in on this machine");
  });

  it("is refused when something else has taken their place since", () => {
    const carried = https.request;
    Object.defineProperty(https, "request", { value: http.request, configurable: true, enumerable: true, writable: true });
    try {
      expect(() => { requireCardsAtTheStandIn(); }).toThrow("its own stand-in on this machine");
    } finally {
      Object.defineProperty(https, "request", { value: carried, configurable: true, enumerable: true, writable: true });
    }
  });

  it("is put back as it was", () => {
    const carried = https.request;
    leave?.();
    leave = null;
    expect(https.request).not.toBe(carried);
    const again = https.request;
    leave = sendCardsToTheStandIn(Number(new URL(origin).port));
    leave();
    leave = null;
    expect(https.request).toBe(again);
  });
});
