import { createHmac, randomBytes } from "node:crypto";
import http, { type ClientRequest, type IncomingMessage, type ServerResponse } from "node:http";
import https, { type RequestOptions } from "node:https";
import { STRIPE_API_HOST } from "../services/payments/deposit-gateway.js";
import { JOURNEYS_CONTROL_PORT, JOURNEYS_HOST } from "./journeys-stack-target.js";
import { answer, readBody } from "./stand-in-http.js";

// ---------------------------------------------------------------------------
// The journeys' stand-in for the card provider (scripts/journeys-stack.ts): it
// takes no card and moves no money, and nothing asked of it leaves this
// machine.
//
// The API is not told that it talks to a stand-in. It asks through the
// provider's own client, which knows one address; in the stack's process, and
// nowhere else, what that client sends there is carried to this port instead
// (sendCardsToTheStandIn). The stand-in keeps each checkout page it is asked
// to open, shows it with one button, and reports a payment made on it to the
// API as the provider does: an event signed with the endpoint's secret, sent
// to the webhook. So the deposit a journey pays goes through all of the
// product's own code, from the client's press to the paid deposit.
//
// The page's address has to be the provider's own, for the product accepts no
// other. A browser on a journey asks this port for it (support/stack.ts).
// ---------------------------------------------------------------------------

/** Where the provider shows its payment pages; the stand-in answers for them under the same path. */
const CARD_PAGE_ORIGIN = "https://checkout.stripe.com";
const CARD_PAGE_PATH = "/c/pay/";
const SESSIONS_PATH = "/v1/checkout/sessions";

function isForTheCardProvider(asked: unknown): asked is RequestOptions {
  return typeof asked === "object" && asked !== null && Reflect.get(asked, "host") === STRIPE_API_HOST;
}

/** What https.request is while the stand-in takes the card provider's requests; null while it does not. */
let carrying: unknown = null;

function putHttpsRequest(request: unknown): void {
  Object.defineProperty(https, "request", { value: request, configurable: true, enumerable: true, writable: true });
}

/**
 * From now on this process's requests to the card provider go to the stand-in
 * on this machine. Every other request is left as it was. Returns how to put
 * it back.
 */
export function sendCardsToTheStandIn(port: number = JOURNEYS_CONTROL_PORT): () => void {
  const before = https.request;
  const carried = (asked: RequestOptions): ClientRequest => {
    const request = http.request({
      host: JOURNEYS_HOST, port, path: asked.path ?? "/", method: asked.method ?? "GET", ...(asked.headers === undefined ? {} : { headers: asked.headers }), agent: false,
    });
    // The provider's client writes its request once the connection is secure. On this machine there is nothing
    // to secure, so it is told so as soon as there is a connection.
    request.once("socket", (socket) => {
      if (socket.connecting) socket.once("connect", () => { socket.emit("secureConnect"); });
    });
    return request;
  };
  const request = (...asked: readonly unknown[]): ClientRequest =>
    isForTheCardProvider(asked[0]) ? carried(asked[0]) : Reflect.apply(before, https, asked) as ClientRequest;
  putHttpsRequest(request);
  carrying = request;
  return () => {
    putHttpsRequest(before);
    carrying = null;
  };
}

/** Refuses unless what this process asks of the card provider is carried to the stand-in. */
export function requireCardsAtTheStandIn(): void {
  if (carrying === null || https.request !== carrying) {
    throw new Error("The journeys' stack starts its API only while every request to the card provider goes to its own stand-in on this machine");
  }
}

/** One checkout page the stand-in was asked to open. */
interface CheckoutPage {
  readonly id: string;
  readonly amountMinor: number;
  readonly currency: string;
  readonly description: string;
  readonly successUrl: string;
  readonly expiresAt: number;
  readonly metadata: Readonly<Record<string, string>>;
  /** The version of the provider's contract it was asked in; its report is written in the same one. */
  readonly version: string | null;
  readonly status: "open" | "complete" | "expired";
  readonly paymentIntent: string | null;
}

export interface CardStandInSettings {
  /** The only key it answers to. */
  readonly key: string;
  /** What it signs its reports with. */
  readonly signingSecret: string;
  /** Where it reports a payment. */
  readonly reportsTo: string;
}

export interface CardStandIn {
  /** Whether a path is the card provider's to answer. */
  readonly answersFor: (path: string) => boolean;
  readonly answer: (request: IncomingMessage, response: ServerResponse, path: string) => Promise<void>;
}

const seconds = (): number => Math.floor(Date.now() / 1000);
const madeUp = (kind: "cs_test" | "pi" | "evt"): string => `${kind}_${randomBytes(12).toString("hex")}`;

/** The page as the provider's own answers describe one. */
function described(page: CheckoutPage): Record<string, unknown> {
  return {
    id: page.id,
    object: "checkout.session",
    livemode: false,
    mode: "payment",
    status: page.status,
    payment_status: page.status === "complete" ? "paid" : "unpaid",
    url: page.status === "open" ? `${CARD_PAGE_ORIGIN}${CARD_PAGE_PATH}${page.id}` : null,
    expires_at: page.expiresAt,
    amount_total: page.amountMinor,
    currency: page.currency,
    payment_intent: page.paymentIntent,
    metadata: page.metadata,
  };
}

/** A page from the form the provider's client sends, or null when it lacks what a page needs. */
function pageFrom(form: URLSearchParams, version: string | null): CheckoutPage | null {
  const line = "line_items[0]";
  const amountMinor = Number(form.get(`${line}[price_data][unit_amount]`));
  const currency = form.get(`${line}[price_data][currency]`);
  const description = form.get(`${line}[price_data][product_data][name]`);
  const successUrl = form.get("success_url");
  const expiresAt = Number(form.get("expires_at"));
  if (form.get("mode") !== "payment" || form.get(`${line}[quantity]`) !== "1" || !Number.isSafeInteger(amountMinor) || amountMinor <= 0
    || currency === null || description === null || successUrl === null || !Number.isSafeInteger(expiresAt) || expiresAt <= seconds()) return null;
  const metadata: Record<string, string> = {};
  for (const [name, value] of form) {
    const key = /^metadata\[([^\]]+)\]$/u.exec(name)?.[1];
    if (key !== undefined) metadata[key] = value;
  }
  return { id: madeUp("cs_test"), amountMinor, currency, description, successUrl, expiresAt, metadata, version, status: "open", paymentIntent: null };
}

const asText = (words: string): string => words.replace(/[&<>"]/gu, (one) => `&#${String(one.charCodeAt(0))};`);

function money(page: CheckoutPage): string {
  return new Intl.NumberFormat("en-GB", { style: "currency", currency: page.currency.toUpperCase() }).format(page.amountMinor / 100);
}

/** The payment page: what is paid, how much, and one button. The provider's own asks for a card first. */
function pageShown(page: CheckoutPage): string {
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Card payment, for a test</title></head>
<body>
<main>
<h1>Card payment, for a test</h1>
<p>${asText(page.description)}</p>
<button type="button">Pay ${asText(money(page))}</button>
<p role="status"></p>
</main>
<script>
document.querySelector("button").addEventListener("click", async () => {
  const answered = await fetch(location.pathname, { method: "POST" });
  const said = await answered.json();
  if (answered.ok) location.assign(said.url);
  else document.querySelector("[role=status]").textContent = said.error.message;
});
</script>
</body>
</html>
`;
}

export function cardStandIn({ key, signingSecret, reportsTo }: CardStandInSettings): CardStandIn {
  const pages = new Map<string, CheckoutPage>();
  const refuse = (response: ServerResponse, status: number, message: string): void => {
    answer(response, status, { error: { type: "invalid_request_error", message } });
  };

  /** Tells the API that a page was paid, as the provider does. Returns how the API answered. */
  const report = async (page: CheckoutPage): Promise<number> => {
    const created = seconds();
    const event = JSON.stringify({
      id: madeUp("evt"), object: "event", type: "checkout.session.completed", api_version: page.version, created, livemode: false,
      data: { object: described(page) },
    });
    const signature = createHmac("sha256", signingSecret).update(`${String(created)}.${event}`, "utf8").digest("hex");
    const taken = await fetch(reportsTo, {
      method: "POST", headers: { "content-type": "application/json; charset=utf-8", "stripe-signature": `t=${String(created)},v1=${signature}` }, body: event,
    });
    return taken.status;
  };

  const answerProvider = (response: ServerResponse, method: string, path: string, form: string, version: string | null): void => {
    if (path === SESSIONS_PATH && method === "POST") {
      const page = pageFrom(new URLSearchParams(form), version);
      if (page === null) { refuse(response, 400, "The stand-in opens a page for one payment of one amount only"); return; }
      pages.set(page.id, page);
      answer(response, 200, described(page));
      return;
    }
    const [id = "", act] = path.slice(SESSIONS_PATH.length + 1).split("/");
    const page = pages.get(id);
    if (page === undefined) { refuse(response, 404, "No such checkout session"); return; }
    if (method === "GET" && act === undefined) { answer(response, 200, described(page)); return; }
    if (method === "POST" && act === "expire") {
      if (page.status !== "open") { refuse(response, 400, "Only an open checkout session can be expired"); return; }
      const closed = { ...page, status: "expired" } as const;
      pages.set(id, closed);
      answer(response, 200, described(closed));
      return;
    }
    refuse(response, 404, "The stand-in does not answer this");
  };

  const answerPage = async (response: ServerResponse, method: string, id: string): Promise<void> => {
    const page = pages.get(id);
    if (page === undefined) { refuse(response, 404, "No such payment page"); return; }
    if (method === "GET") {
      response.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
      response.end(pageShown(page));
      return;
    }
    if (method !== "POST") { refuse(response, 405, "The payment page is read and paid, and nothing else"); return; }
    if (page.status !== "open") { refuse(response, 409, "This page can no longer be paid"); return; }
    // Paid from here on, whatever the API makes of the report: a second press finds the page closed.
    const paid = { ...page, status: "complete", paymentIntent: madeUp("pi") } as const;
    pages.set(id, paid);
    const taken = await report(paid);
    if (taken !== 200) { refuse(response, 502, `The API answered the report of this payment with ${String(taken)}`); return; }
    answer(response, 200, { url: page.successUrl });
  };

  return {
    answersFor: (path) => path === SESSIONS_PATH || path.startsWith(`${SESSIONS_PATH}/`) || path.startsWith(CARD_PAGE_PATH),
    answer: async (request, response, path) => {
      const method = request.method ?? "GET";
      const body = await readBody(request);
      if (path.startsWith(CARD_PAGE_PATH)) {
        await answerPage(response, method, path.slice(CARD_PAGE_PATH.length));
        return;
      }
      if (request.headers.authorization !== `Bearer ${key}`) {
        answer(response, 401, { error: { type: "invalid_request_error", message: "The stand-in answers to its own key only" } });
        return;
      }
      const version = request.headers["stripe-version"];
      answerProvider(response, method, path, body, typeof version === "string" ? version : null);
    },
  };
}
