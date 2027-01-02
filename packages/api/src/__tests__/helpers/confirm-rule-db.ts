import { randomUUID } from "node:crypto";
import Fastify, { type FastifyInstance } from "fastify";
import rawBody from "fastify-raw-body";
import type { Pool, PoolClient } from "pg";
import {
  CONTRACT_CONSENT_STATEMENT,
  proposalVersionPayloadDigest,
  rotaLocalDate,
  type Booking,
  type BookingReadiness,
  type ConfirmRule,
  type ConfirmRuleStanding,
  type DepositRequestView,
  type PaymentWritten,
  type RequestDeposit,
  type SignatureWritten,
  type StaffContractVersion,
} from "@omnitwin/types";
import type { Database } from "../../db/client.js";
import { proposalBillToRoutes, proposalShareBillToRoutes } from "../../routes/bill-to.js";
import { proposalInvoiceRoutes } from "../../routes/invoices.js";
import { billingDetailsRoutes } from "../../routes/billing-details.js";
import { bookingRoutes } from "../../routes/bookings.js";
import { calendarRoutes } from "../../routes/calendar.js";
import { clientRoutes } from "../../routes/clients.js";
import { confirmRuleRoutes } from "../../routes/confirm-rule.js";
import { holdRuleRoutes } from "../../routes/hold-rule.js";
import { paymentPlanRoutes } from "../../routes/payment-plan.js";
import { payToRoutes } from "../../routes/pay-to.js";
import { enquiryRoutes } from "../../routes/enquiries.js";
import { proposalContractRoutes, proposalShareContractRoutes } from "../../routes/contracts.js";
import { proposalDepositRoutes, proposalShareDepositRoutes } from "../../routes/deposits.js";
import { proposalPaymentRoutes, proposalSharePaymentRoutes } from "../../routes/payments.js";
import { proposalAgreementRoutes, proposalShareAgreementRoutes } from "../../routes/recorded-agreements.js";
import { proposalRoutes, proposalShareRoutes } from "../../routes/proposals.js";
import { quoteRoutes } from "../../routes/quotes.js";
import { stripeWebhookRoutes } from "../../routes/stripe-webhook.js";
import {
  TestDepositGateway,
  openPaymentsDatabase,
  seedAcceptedProposal,
  stripeEvent,
  stripeSignature,
  type AcceptedProposalFixture,
} from "./payments-db.js";

// ---------------------------------------------------------------------------
// A venue with a booking that waits to be confirmed, for the suites of the
// rule for confirming (T-1116): the real routes that write each fact the rule
// can ask for, on the migrated payments database, with Stripe answered at the
// gateway. Nothing a case reads was written past the routes, but for the
// proposal and its venue (payments-db.ts), which are the start of it.
// ---------------------------------------------------------------------------

export interface Reply<T> {
  readonly status: number;
  readonly replay: unknown;
  readonly text: string;
  readonly body: { readonly data?: T; readonly code?: string; readonly error?: string; readonly details?: unknown };
}

type Headers = Record<string, string>;
type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

/** A venue with one of each of its people, and one proposal. */
export interface Place extends AcceptedProposalFixture {
  readonly slug: string;
  readonly spaceId: string;
  readonly enquiryId: string;
  readonly ids: Readonly<Record<"staff" | "admin" | "manager" | "sales", string>>;
  readonly admin: Headers;
  readonly manager: Headers;
  readonly sales: Headers;
  readonly otherAdmin: Headers;
}

export interface Notice {
  readonly title: string;
  readonly body: string;
  readonly role: string;
  readonly to: string | null;
  readonly path: string | null;
}

export const ALL_THREE: ConfirmRule = { needsAccepted: true, needsSigned: true, needsDeposit: true, allowsException: false };
export const HOLD_DAY = "2031-05-10";
export const AFTERNOON = { startsAt: `${HOLD_DAY}T12:00:00.000Z`, endsAt: `${HOLD_DAY}T20:00:00.000Z` } as const;
const HYGIENE = { decisionAt: "2031-04-01T10:00:00.000Z", nextAction: "Ring the client", nextActionDueAt: "2031-03-20T10:00:00.000Z" } as const;
const TERMS = "1. The deposit is 25% of the hire fee.";

const bearer = (id: string, role: string, venueId: string): Headers => ({
  authorization: `Bearer ${JSON.stringify({ id, email: `${role}-${id}@example.test`, role, venueId, platformRole: "none" })}`,
});

export class ConfirmRuleBench {
  private constructor(
    readonly pool: Pool,
    readonly db: Database,
    readonly server: FastifyInstance,
    private readonly connectionName: string,
    private readonly gateway: TestDepositGateway,
    readonly stripe: { status: "ready"; gateway: TestDepositGateway; venueSlug: string; frontendUrl: string },
  ) {}

  static async open(name: string): Promise<ConfirmRuleBench> {
    // The routes' own connections carry this name, so a case can see them wait.
    const connectionName = `${name}_${randomUUID().replaceAll("-", "")}`.slice(0, 60);
    const { pool, db } = await openPaymentsDatabase(connectionName);
    const gateway = new TestDepositGateway();
    const stripe = { status: "ready" as const, gateway, venueSlug: "unset", frontendUrl: "https://venviewer.test" };
    const server = Fastify();
    await server.register(rawBody, { field: "rawBody", global: false, runFirst: true, encoding: false });
    await server.register(bookingRoutes, { db, prefix: "/bookings" });
    await server.register(calendarRoutes, { db, prefix: "/calendar" });
    await server.register(clientRoutes, { db, prefix: "/clients" });
    await server.register(enquiryRoutes, { db, prefix: "/enquiries" });
    await server.register(confirmRuleRoutes, { db, prefix: "/venues/:venueId/confirm-rule" });
    await server.register(holdRuleRoutes, { db, prefix: "/venues/:venueId/hold-rule" });
    await server.register(billingDetailsRoutes, { db, prefix: "/venues/:venueId/billing-details" });
    await server.register(paymentPlanRoutes, { db, prefix: "/venues/:venueId/payment-plan" });
    await server.register(payToRoutes, { db, prefix: "/venues/:venueId/pay-to" });
    await server.register(proposalRoutes, { db, prefix: "/proposals" });
    await server.register(proposalShareRoutes, { db, prefix: "/proposal-share" });
    await server.register(quoteRoutes, { db, prefix: "/quotes" });
    await server.register(proposalContractRoutes, { db, prefix: "/proposals" });
    await server.register(proposalAgreementRoutes, { db, prefix: "/proposals" });
    await server.register(proposalShareContractRoutes, { db, prefix: "/proposal-share" });
    await server.register(proposalShareAgreementRoutes, { db, prefix: "/proposal-share" });
    await server.register(proposalDepositRoutes, { db, payments: stripe, prefix: "/proposals" });
    await server.register(proposalShareDepositRoutes, { db, payments: stripe, prefix: "/proposal-share" });
    await server.register(proposalPaymentRoutes, { db, payments: stripe, prefix: "/proposals" });
    await server.register(proposalSharePaymentRoutes, { db, prefix: "/proposal-share" });
    await server.register(proposalBillToRoutes, { db, prefix: "/proposals" });
    await server.register(proposalInvoiceRoutes, { db, prefix: "/proposals" });
    await server.register(proposalShareBillToRoutes, { db, prefix: "/proposal-share" });
    await server.register(stripeWebhookRoutes, { db, payments: stripe, prefix: "/webhooks" });
    await server.ready();
    return new ConfirmRuleBench(pool, db, server, connectionName, gateway, stripe);
  }

  async close(): Promise<void> {
    await this.server.close();
    await this.pool.end();
  }

  async call<T>(method: Method, url: string, headers: Headers = {}, payload?: unknown): Promise<Reply<T>> {
    const res = await this.server.inject({ method, url, headers, ...(payload === undefined ? {} : { payload: payload as Record<string, unknown> }) });
    return { status: res.statusCode, replay: res.headers["idempotency-replay"], text: res.body, body: res.body === "" ? {} : res.json() };
  }

  /** The answer's data, or the whole answer said. */
  async must<T>(answer: Promise<Reply<T>>): Promise<T> {
    const reply = await answer;
    if (reply.body.data === undefined) throw new Error(`refused: ${String(reply.status)} ${reply.text}`);
    return reply.body.data;
  }

  async place(options: Parameters<typeof seedAcceptedProposal>[1] = {}): Promise<Place> {
    const slug = `cr-${randomUUID().slice(0, 12)}`;
    // For the day its holds are on, unless told otherwise.
    const f = await seedAcceptedProposal(this.pool, { venueSlug: slug, eventDate: HOLD_DAY, ...options });
    const ids = { staff: "", admin: randomUUID(), manager: randomUUID(), sales: randomUUID() };
    await this.pool.query(
      `INSERT INTO users (id, email, name, role, venue_id, platform_role) VALUES
        ($1, $2, 'Isla Admin', 'admin', $7, 'none'), ($3, $4, 'Moira Manager', 'manager', $7, 'none'), ($5, $6, 'Sam Sales', 'sales', $7, 'none')`,
      [ids.admin, `${ids.admin}@example.test`, ids.manager, `${ids.manager}@example.test`, ids.sales, `${ids.sales}@example.test`, f.venueId]);
    const { rows: [found] } = await this.pool.query<{ staff: string; space: string; enquiry: string }>(
      `SELECT (SELECT id FROM users WHERE venue_id = $1 AND role = 'staff') AS staff, (SELECT id FROM spaces WHERE venue_id = $1) AS space,
              (SELECT enquiry_id FROM proposals WHERE id = $2) AS enquiry`, [f.venueId, f.proposalId]);
    if (found === undefined) throw new Error("the venue was not found");
    return {
      ...f, slug, spaceId: found.space, enquiryId: found.enquiry, ids: { ...ids, staff: found.staff },
      admin: bearer(ids.admin, "admin", f.venueId),
      manager: bearer(ids.manager, "manager", f.venueId),
      sales: bearer(ids.sales, "sales", f.venueId),
      otherAdmin: bearer(randomUUID(), "admin", f.otherVenueId),
    };
  }

  setRule(p: Place, rule: ConfirmRule | null, seen = 0, headers = p.admin): Promise<Reply<ConfirmRuleStanding>> {
    return this.call("PUT", `/venues/${p.venueId}/confirm-rule`, headers, { rule, seen });
  }

  /** A provisional booking on the proposal's event, unless told otherwise; Sam Sales owns it. */
  hold(p: Place, over: Record<string, unknown> = {}): Promise<Booking> {
    return this.must(this.call<Booking>("POST", "/bookings", p.staff, {
      venueId: p.venueId, spaceId: p.spaceId, kind: "hold", title: "Autumn gala", ownerUserId: p.ids.sales, ...AFTERNOON, ...HYGIENE,
      ...(p.proposalEventId === null ? {} : { eventId: p.proposalEventId }), ...over,
    }));
  }

  /** Another client's provisional booking in the same room, an event of its own. */
  otherHold(p: Place, title: string, over: Record<string, unknown> = {}): Promise<Booking> {
    return this.hold(p, { title, eventId: undefined, rank: 2, ...over });
  }

  /** An enquiry as it reached the venue, for HOLD_DAY unless told otherwise, with no event yet. */
  async enquiry(p: Place, name: string, over: { readonly day?: string | null; readonly state?: string; readonly eventType?: string; readonly venueId?: string } = {}): Promise<string> {
    const { rows: [made] } = await this.pool.query<{ id: string }>(
      `INSERT INTO enquiries (venue_id, space_id, name, email, state, event_type, preferred_date, estimated_guests)
       VALUES ($1, (SELECT id FROM spaces WHERE venue_id = $1 OR id = $2 ORDER BY venue_id = $1 DESC LIMIT 1), $3, $4, $5, $6, $7, 120) RETURNING id`,
      [over.venueId ?? p.venueId, p.spaceId, name, `${randomUUID().slice(0, 8)}@example.test`, over.state ?? "submitted", over.eventType ?? "wedding", over.day === undefined ? HOLD_DAY : over.day]);
    if (made === undefined) throw new Error("the enquiry was not kept");
    return made.id;
  }

  confirm(p: Place, bookingId: string, over: Record<string, unknown> = {}, headers: Headers = p.staff): Promise<Reply<Booking>> {
    return this.call("POST", `/bookings/${bookingId}/transition`, headers, { toState: "ink", ...over });
  }

  readiness(p: Place, bookingId: string, headers: Headers = p.staff): Promise<BookingReadiness> {
    return this.must(this.call<BookingReadiness>("GET", `/bookings/${bookingId}/readiness`, headers));
  }

  prepare(p: Place, terms = TERMS): Promise<StaffContractVersion> {
    return this.must(this.call<StaffContractVersion>("POST", `/proposals/${p.proposalId}/contract`, p.staff, { terms, version: 1 }));
  }

  /** The agreement prepared, and signed by the client on their link. */
  async sign(p: Place, terms = TERMS): Promise<StaffContractVersion> {
    const version = await this.prepare(p, terms);
    await this.must(this.call("POST", `/proposal-share/${p.token}/contract/sign`, {}, {
      contractVersion: version.version, documentHash: version.documentHash, signerName: "Ada Client", consent: true, consentStatement: CONTRACT_CONSENT_STATEMENT,
    }));
    return version;
  }

  /** The office writes down that this agreement was signed on paper, on that day. */
  async writeSignature(p: Place, on: StaffContractVersion, signedOn: string): Promise<string> {
    return (await this.must(this.call<SignatureWritten>("POST", `/proposals/${p.proposalId}/contract/signature`, { ...p.staff, "idempotency-key": randomUUID() }, {
      contractVersion: on.version, documentHash: on.documentHash, signerName: "Ada Client", how: "paper", signedOn, note: null,
    }))).signature.id;
  }

  /** The office takes back a signature it wrote down. */
  takeSignatureBack(p: Place, signatureId: string): Promise<unknown> {
    return this.must(this.call("POST", `/proposals/${p.proposalId}/contract/signature/${signatureId}/withdrawal`, { ...p.staff, "idempotency-key": randomUUID() },
      { reason: "not_signed", note: null }));
  }

  /** The client accepts the version sent to them, on their link. */
  accept(p: Place, version = 1): Promise<unknown> {
    return this.must(this.call("POST", `/proposal-share/${p.token}/approve`, {}, { version, authorName: "Ada Client" }));
  }

  /** The client asks for changes, and is sent a second version, for that day. */
  async sendAnother(p: Place, eventDate: string): Promise<void> {
    await this.move(p, "changes_requested");
    const payload = { ...p.payload, facts: { guestCount: null, occasion: null, roomName: null, roomSlug: null, ...p.payload.facts, eventDate } };
    await this.pool.query("INSERT INTO proposal_versions (proposal_id, version, payload, source_hash) VALUES ($1, 2, $2, $3)",
      [p.proposalId, JSON.stringify(payload), proposalVersionPayloadDigest(payload)]);
    await this.pool.query("UPDATE proposals SET status = 'sent', current_version = 2, sent_version = 2 WHERE id = $1", [p.proposalId]);
  }

  /** The proposal taken a step on the Proposals desk, as Archive is; an administrator may take any. */
  move(p: Place, status: string, headers: Headers = p.admin): Promise<unknown> {
    return this.must(this.call("POST", `/proposals/${p.proposalId}/transition`, headers, { status }));
  }

  async askDeposit(p: Place, amountMinor = 50_000): Promise<string> {
    return (await this.askFor(p, { version: 1, basis: "amount", amountMinor })).id;
  }

  askFor(p: Place, ask: RequestDeposit): Promise<DepositRequestView> {
    // Deposits are open at one venue at a time: this one.
    this.stripe.venueSlug = p.slug;
    return this.must(this.call<DepositRequestView>("POST", `/proposals/${p.proposalId}/deposit`, p.staff, ask));
  }

  /** The deposit written down by the office as a transfer received today, or a part of it given back. */
  async record(p: Place, depositRequestId: string | null, amountMinor = 50_000, direction: "received" | "given_back" = "received"): Promise<string> {
    return (await this.must(this.call<PaymentWritten>("POST", `/proposals/${p.proposalId}/payments`, { ...p.staff, "idempotency-key": randomUUID() }, {
      direction, amountMinor, method: "bank_transfer", paidOn: rotaLocalDate(Date.now(), "Europe/London"), depositRequestId, reference: null, note: null,
    }))).payment.id;
  }

  /** The deposit paid by card on Stripe's page, as Stripe reports it. */
  async payByCard(p: Place, requestId: string, amountMinor = 50_000): Promise<void> {
    this.stripe.venueSlug = p.slug;
    await this.must(this.call("POST", `/proposal-share/${p.token}/deposit/checkout`, {}, { requestId }));
    const { rows: [page] } = await this.pool.query<{ session: string }>(
      "SELECT stripe_checkout_session_id AS session FROM deposit_payments WHERE deposit_request_id = $1 ORDER BY created_at DESC LIMIT 1", [requestId]);
    const said = stripeEvent("checkout.session.completed", {
      id: page?.session ?? "", payment_status: "paid", amount_total: amountMinor, currency: "gbp",
      payment_intent: `pi_${randomUUID().replaceAll("-", "")}`, metadata: this.gateway.created.at(-1)?.metadata,
    });
    const res = await this.server.inject({
      method: "POST", url: "/webhooks/stripe", payload: said, headers: { "content-type": "application/json", "stripe-signature": stripeSignature(said) },
    });
    if (res.statusCode !== 200) throw new Error(`Stripe's word was refused: ${res.body}`);
  }

  /** So much of what was paid by card refunded in Stripe, in all, as Stripe reports it. Answers the payment's id. */
  async refundByCard(requestId: string, refundedMinor: number, at = new Date()): Promise<string> {
    const { rows: [paid] } = await this.pool.query<{ id: string; intent: string; amount: number }>(
      "SELECT id, stripe_payment_intent_id AS intent, amount_minor AS amount FROM deposit_payments WHERE deposit_request_id = $1 AND paid_at IS NOT NULL", [requestId]);
    if (paid === undefined) throw new Error("nothing was paid by card");
    const created = Math.floor(at.getTime() / 1000);
    const said = stripeEvent("charge.refunded", {
      id: `ch_${paid.id}`, payment_intent: paid.intent, amount_captured: paid.amount, amount_refunded: refundedMinor, currency: "gbp", created, paid: true,
    }, { created });
    const res = await this.server.inject({
      method: "POST", url: "/webhooks/stripe", payload: said, headers: { "content-type": "application/json", "stripe-signature": stripeSignature(said) },
    });
    if (res.statusCode !== 200) throw new Error(`Stripe's word was refused: ${res.body}`);
    return paid.id;
  }

  /** Signed, and the deposit asked for and written down: with an accepted proposal, all three. */
  async complete(p: Place): Promise<void> {
    await this.sign(p);
    await this.record(p, await this.askDeposit(p));
  }

  /** The notices about the venue's bookings, not those of a proposal, a plan or a payment. */
  async notices(p: Place): Promise<readonly Notice[]> {
    const { rows } = await this.pool.query<Notice>(
      `SELECT title, body, audience_role AS role, recipient_user_id AS to, action_path AS path FROM event_plan_notifications
       WHERE venue_id = $1 AND action_path LIKE '/diary%' ORDER BY title, audience_role, body`, [p.venueId]);
    return rows;
  }

  async confirmations(bookingId: string): Promise<number> {
    const { rows } = await this.pool.query<{ n: number }>("SELECT count(*)::int AS n FROM booking_confirmations WHERE booking_id = $1", [bookingId]);
    return rows[0]?.n ?? -1;
  }

  async kindOf(bookingId: string): Promise<string | undefined> {
    return (await this.pool.query<{ kind: string }>("SELECT kind FROM bookings WHERE id = $1", [bookingId])).rows[0]?.kind;
  }

  /** How many of the routes' connections stand behind a lock. */
  async waiting(): Promise<number> {
    const { rows } = await this.pool.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM pg_stat_activity WHERE application_name = $1 AND wait_event_type = 'Lock'", [this.connectionName]);
    return rows[0]?.n ?? -1;
  }

  /**
   * Another person's change, made but not yet kept, while `during` begins; it is
   * kept once a route's connection waits for it (or `waiters` of them do), or
   * after a moment if none does.
   */
  async asItLands<T>(change: (theirs: PoolClient) => Promise<unknown>, during: () => Promise<T>, waiters = 1): Promise<{ readonly answer: T; readonly waited: boolean }> {
    const theirs = await this.pool.connect();
    try {
      await theirs.query("BEGIN");
      await change(theirs);
      const answer = during();
      // A rejection is met below; until then nobody has asked for it.
      answer.catch(() => undefined);
      let waited = false;
      for (let tries = 0; tries < 60 && !waited; tries += 1) {
        await new Promise((resolve) => { setTimeout(resolve, 50); });
        waited = await this.waiting() >= waiters;
      }
      await theirs.query("COMMIT");
      return { answer: await answer, waited };
    } catch (error) {
      await theirs.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      theirs.release();
    }
  }
}
