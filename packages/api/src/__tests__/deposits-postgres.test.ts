import Fastify, { type FastifyInstance } from "fastify";
import rawBody from "fastify-raw-body";
import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ClientDepositViewSchema, proposalVersionPayloadDigest, type ClientDepositView, type ClientLetter, type ClientLetters, type DepositRequestView, type EarlierDeposit, type StaffDepositView } from "@omnitwin/types";
import type { Database } from "../db/client.js";
import { proposalDepositRoutes, proposalShareDepositRoutes } from "../routes/deposits.js";
import { proposalPaymentRoutes } from "../routes/payments.js";
import { peopleRoutes } from "../routes/people.js";
import { proposalRoutes } from "../routes/proposals.js";
import { stripeWebhookRoutes } from "../routes/stripe-webhook.js";
import { __resetResendClientForTests } from "../services/email.js";
import type { DepositPayments } from "../services/payments/deposit-gateway.js";
import {
  TestDepositGateway,
  addColleague,
  openPaymentsDatabase,
  paymentsTestUrl,
  seedAcceptedProposal,
  stripeEvent,
  stripeSignature,
  type AcceptedProposalFixture,
} from "./helpers/payments-db.js";
import { QUOTE_VAT_ADDED, QUOTE_VAT_INCLUDED } from "./helpers/quote-with-vat.js";

// ---------------------------------------------------------------------------
// The deposit flow through its real routes on migrated PostgreSQL, with
// Stripe answered at the gateway (Plan 19 L5):
//
//   - the venue asks for an amount or a percentage of the ACCEPTED quote,
//     never of a version saved since, once, and can withdraw an unpaid one;
//   - only the venue's own commercial team can, and only at the venue whose
//     Stripe account is configured; another venue's staff are refused;
//   - the client's Pay opens one checkout page per request, re-opens the same
//     one, refuses a request that no longer matches what was accepted (an
//     amount mismatch), and refuses once the deposit is paid;
//   - with payments refused (a live key), no route takes a payment;
//   - asked with the client's address, the same press emails them, once, with a
//     link of the letter's own, and never of a deposit withdrawn by then. The
//     email service's client is a stand-in: nothing leaves the process.
// ---------------------------------------------------------------------------

process.env["NODE_ENV"] = "test";

interface Mail { readonly to: string; readonly subject: string; readonly html: string }
const post = vi.hoisted(() => ({ send: vi.fn<(mail: Mail) => Promise<unknown>>() }));
vi.mock("resend", () => ({
  Resend: class {
    readonly emails = { send: post.send };
  },
}));

interface Reply<T> {
  readonly status: number;
  readonly body: { readonly data?: T; readonly code?: string; readonly error?: string; readonly letter?: ClientLetter | null; readonly letters?: ClientLetters };
}

describe.skipIf(paymentsTestUrl === undefined)("deposits through the routes on migrated PostgreSQL", () => {
  let pool: Pool;
  let db: Database;
  let server: FastifyInstance;
  let refusedServer: FastifyInstance;
  const gateway = new TestDepositGateway();
  // Each fixture's venue is the one the key belongs to; set per test.
  const payments = { status: "ready" as const, gateway, venueSlug: "unset", frontendUrl: "https://venviewer.test" };

  async function serve(config: DepositPayments, on = db): Promise<FastifyInstance> {
    const app = Fastify();
    await app.register(rawBody, { field: "rawBody", global: false, runFirst: true, encoding: false });
    await app.register(proposalDepositRoutes, { db: on, payments: config, prefix: "/proposals" });
    await app.register(proposalRoutes, { db, prefix: "/proposals" });
    await app.register(proposalShareDepositRoutes, { db, payments: config, prefix: "/proposal-share" });
    await app.register(stripeWebhookRoutes, { db, payments: config, prefix: "/webhooks" });
    await app.register(proposalPaymentRoutes, { db, payments: config, prefix: "/proposals" });
    await app.register(peopleRoutes, { db, prefix: "/people" });
    await app.ready();
    return app;
  }

  beforeAll(async () => {
    ({ pool, db } = await openPaymentsDatabase(`deposits_${randomUUID()}`));
    server = await serve(payments);
    refusedServer = await serve({ status: "refused", reason: "a live key without the live flag" });
  }, 180_000);

  afterAll(async () => {
    await server?.close();
    await refusedServer?.close();
    await pool?.end();
  });

  async function call<T>(method: "GET" | "POST", url: string, headers: Record<string, string> = {}, payload?: unknown, app = server): Promise<Reply<T>> {
    const res = await app.inject({ method, url, headers, ...(payload === undefined ? {} : { payload: payload as Record<string, unknown> }) });
    return { status: res.statusCode, body: res.body === "" ? {} : res.json() };
  }

  async function accepted(options: Parameters<typeof seedAcceptedProposal>[1] = {}): Promise<AcceptedProposalFixture> {
    const slug = `th-${randomUUID().slice(0, 12)}`;
    payments.venueSlug = slug;
    return seedAcceptedProposal(pool, { venueSlug: slug, ...options });
  }

  const ask = (f: AcceptedProposalFixture, body: Record<string, unknown>, headers = f.staff) =>
    call<DepositRequestView>("POST", `/proposals/${f.proposalId}/deposit`, headers, { version: 1, ...body });
  const pay = (f: AcceptedProposalFixture, requestId: string) =>
    call<{ url: string }>("POST", `/proposal-share/${f.token}/deposit/checkout`, {}, { requestId });

  async function sessionsOf(requestId: string): Promise<{ readonly id: string; readonly session: string }[]> {
    const { rows } = await pool.query<{ id: string; stripe_checkout_session_id: string }>(
      "SELECT id, stripe_checkout_session_id FROM deposit_payments WHERE deposit_request_id = $1 ORDER BY created_at", [requestId]);
    return rows.map((row) => ({ id: row.id, session: row.stripe_checkout_session_id }));
  }

  async function stripeSays(type: string, object: Record<string, unknown>): Promise<string | undefined> {
    const body = stripeEvent(type, object);
    const res = await server.inject({ method: "POST", url: "/webhooks/stripe", payload: body, headers: { "content-type": "application/json", "stripe-signature": stripeSignature(body) } });
    return res.json<{ outcome?: string }>().outcome;
  }

  const paidSession = (session: string, metadata: unknown, intent = `pi_${randomUUID().replaceAll("-", "")}`) => ({
    id: session, payment_status: "paid", amount_total: 50_000, currency: "gbp", payment_intent: intent, metadata,
  });

  async function requestEvent(requestId: string): Promise<string | null | undefined> {
    const { rows } = await pool.query<{ event_id: string | null }>("SELECT event_id FROM proposal_deposit_requests WHERE id = $1", [requestId]);
    return rows[0]?.event_id;
  }

  describe("the event a request is for", () => {
    it("is its proposal's own event, not the event its plan is linked to", async () => {
      const f = await accepted();
      const res = await ask(f, { basis: "amount", amountMinor: 50_000 });
      expect(res.status).toBe(201);
      const eventId = await requestEvent(res.body.data?.id ?? "");
      expect(eventId).toBe(f.proposalEventId);
      expect(eventId).not.toBe(f.eventId);
    });

    it("is none while its proposal has none, even when the proposal's plan is linked to an event", async () => {
      const f = await accepted({ ownEvent: false });
      expect(f.proposalEventId).toBeNull();
      // The fixture still links the proposal's plan to an event, or this case proves nothing.
      const linked = await pool.query(
        `SELECT 1 FROM proposals p
         JOIN event_configuration_links k ON k.configuration_id = p.configuration_id
         WHERE p.id = $1 AND k.event_id = $2`,
        [f.proposalId, f.eventId],
      );
      expect(linked.rowCount).toBe(1);
      const res = await ask(f, { basis: "amount", amountMinor: 50_000 });
      expect(res.status).toBe(201);
      expect(await requestEvent(res.body.data?.id ?? "")).toBeNull();
    });

    it("is its proposal's, when the proposal is moved to another event as the deposit is asked for", async () => {
      for (let round = 0; round < 10; round += 1) {
        const f = await accepted();
        // A deal of the proposal's own enquiry, on another event.
        const elsewhere = randomUUID(), deal = randomUUID();
        await pool.query("INSERT INTO events (id, venue_id, name) VALUES ($1, $2, 'The deal''s')", [elsewhere, f.venueId]);
        await pool.query(`INSERT INTO opportunities (id, venue_id, title, source_enquiry_id, event_id)
          SELECT $1, venue_id, 'Autumn gala', enquiry_id, $2 FROM proposals WHERE id = $3`, [deal, elsewhere, f.proposalId]);
        const [asked, moved] = await Promise.all([
          ask(f, { basis: "amount", amountMinor: 50_000 }),
          server.inject({ method: "PATCH", url: `/proposals/${f.proposalId}`, headers: f.platformAdmin, payload: { opportunityId: deal } }),
        ]);
        expect(asked.status).toBe(201);
        // Asked for first, the request holds the proposal where it is; moved first, the request is for where it went.
        const refused = moved.statusCode === 409;
        if (refused) expect(moved.json<{ code: string }>().code).toBe("PROPOSAL_EVENT_FIXED");
        else expect(moved.statusCode, moved.body).toBe(200);
        const { rows } = await pool.query<{ event_id: string | null }>("SELECT event_id FROM proposals WHERE id = $1", [f.proposalId]);
        expect(rows[0]?.event_id).toBe(refused ? f.proposalEventId : elsewhere);
        expect(await requestEvent(asked.body.data?.id ?? "")).toBe(rows[0]?.event_id);
      }
    });

    it("is the event the proposal holds once its lock is had, not the one read before it", async () => {
      const f = await accepted();
      const moved = randomUUID();
      await pool.query("INSERT INTO events (id, venue_id, name) VALUES ($1, $2, 'Moved to')", [moved, f.venueId]);
      const holder = await pool.connect();
      let asking: ReturnType<typeof ask> | undefined;
      try {
        const holderPid = (await holder.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows[0]?.pid;
        if (holderPid === undefined) throw new Error("The holder has no backend");
        await holder.query("BEGIN");
        await holder.query("SELECT id FROM proposals WHERE id = $1 FOR UPDATE", [f.proposalId]);
        // The route reads the proposal plainly first (its event is still the old one), then waits here for its lock.
        asking = ask(f, { basis: "amount", amountMinor: 50_000 });
        await expect.poll(async () => (await pool.query<{ n: number }>(
          `SELECT count(*)::int AS n FROM pg_stat_activity
           WHERE datname = current_database() AND application_name LIKE 'deposits_%' AND wait_event_type = 'Lock' AND pid <> $1`,
          [holderPid],
        )).rows[0]?.n, { timeout: 10_000 }).toBe(1);
        // A writer moves the proposal to another event while the route waits.
        await holder.query("UPDATE proposals SET event_id = $1 WHERE id = $2", [moved, f.proposalId]);
        await holder.query("COMMIT");
        const res = await asking;
        expect(res.status).toBe(201);
        expect(await requestEvent(res.body.data?.id ?? "")).toBe(moved);
      } finally {
        await holder.query("ROLLBACK");
        holder.release();
        await asking?.catch(() => undefined);
      }
    }, 30_000);
  });

  describe("the venue asks", () => {
    it("for a percentage of what the client pays, VAT and all, however the venue writes its prices", async () => {
      // £1,330.00 with its VAT in it, and £1,506.00 with it added to the same lines.
      for (const [quote, amountMinor, quoteTotalMinor] of [[QUOTE_VAT_INCLUDED, 33_250, 133_000], [QUOTE_VAT_ADDED, 37_650, 150_600]] as const) {
        const f = await accepted({ quote });
        const res = await ask(f, { basis: "percent", percentBasisPoints: 2_500 });
        expect(res.status).toBe(201);
        expect(res.body.data).toMatchObject({ amountMinor, quoteTotalMinor });
        // And the request still holds when the client comes to pay it.
        expect((await pay(f, res.body.data?.id ?? "")).status).toBe(200);
      }
    });

    it("for a percentage of the accepted quote, in whole pence, against the proposal's event", async () => {
      const f = await accepted({ totalMinor: 333_333 });
      const res = await ask(f, { basis: "percent", percentBasisPoints: 2_500 });
      expect(res.status).toBe(201);
      expect(res.body.data).toMatchObject({ state: "requested", basis: "percent", percentBasisPoints: 2_500, amountMinor: 83_333, quoteTotalMinor: 333_333, proposalVersion: 1 });
      const { rows } = await pool.query("SELECT event_id, proposal_version_hash FROM proposal_deposit_requests WHERE proposal_id = $1", [f.proposalId]);
      expect(rows[0]).toEqual({ event_id: f.proposalEventId, proposal_version_hash: proposalVersionPayloadDigest(f.payload) });
      const view = await call<StaffDepositView>("GET", `/proposals/${f.proposalId}/deposit`, f.staff);
      expect(view.body.data?.availability).toBe("test");
      expect(view.body.data?.requests).toHaveLength(1);
    });

    it("from the accepted version even after a platform admin saves another on the accepted proposal", async () => {
      const f = await accepted();
      const later = { ...f.payload, quote: { ...f.payload.quote, lineItems: [{ description: "Grand Hall hire", quantity: 1, unitAmountMinor: 900_000, lineTotalMinor: 900_000 }], subtotalMinor: 900_000, totalMinor: 900_000 } };
      await pool.query("INSERT INTO proposal_versions (proposal_id, version, payload, source_hash) VALUES ($1, 2, $2, $3)", [f.proposalId, JSON.stringify(later), proposalVersionPayloadDigest(later as typeof f.payload)]);
      await pool.query("UPDATE proposals SET current_version = 2 WHERE id = $1", [f.proposalId]);
      expect((await ask(f, { basis: "percent", percentBasisPoints: 1_000, version: 2 })).body.code).toBe("PROPOSAL_VERSION_CHANGED");
      const res = await ask(f, { basis: "percent", percentBasisPoints: 1_000 });
      expect(res.body.data).toMatchObject({ amountMinor: 25_000, quoteTotalMinor: 250_000, proposalVersion: 1 });
    });

    it("once: a second request waits until the first is withdrawn", async () => {
      const f = await accepted();
      const first = await ask(f, { basis: "amount", amountMinor: 50_000 });
      expect((await ask(f, { basis: "amount", amountMinor: 60_000 })).body.code).toBe("DEPOSIT_ALREADY_REQUESTED");
      const withdrawn = await call<DepositRequestView>("POST", `/proposals/${f.proposalId}/deposit/${first.body.data?.id ?? ""}/cancel`, f.staff);
      expect(withdrawn.body.data?.state).toBe("cancelled");
      expect((await ask(f, { basis: "amount", amountMinor: 60_000 })).status).toBe(201);
    });

    it("never for more than the quote, less than Stripe takes, or before acceptance", async () => {
      const f = await accepted();
      expect((await ask(f, { basis: "amount", amountMinor: 250_001 })).body.code).toBe("DEPOSIT_OVER_TOTAL");
      expect((await ask(f, { basis: "amount", amountMinor: 29 })).body.code).toBe("DEPOSIT_UNDER_MINIMUM");
      expect((await ask(f, { basis: "percent", percentBasisPoints: 10_001 })).status).toBe(400);
      const sent = await accepted({ status: "sent" });
      expect((await ask(sent, { basis: "amount", amountMinor: 50_000 })).body.code).toBe("NOT_ACCEPTED");
    });

    it("only as the venue's own commercial team: another venue's staff and the floor are refused", async () => {
      const f = await accepted();
      const made = await ask(f, { basis: "amount", amountMinor: 50_000 });
      const requestId = made.body.data?.id ?? "";
      for (const headers of [f.otherStaff, f.hallkeeper]) {
        expect((await call("GET", `/proposals/${f.proposalId}/deposit`, headers)).status).toBe(403);
        expect((await ask(f, { basis: "amount", amountMinor: 1_000 }, headers)).status).toBe(403);
        expect((await call("POST", `/proposals/${f.proposalId}/deposit/${requestId}/cancel`, headers)).status).toBe(403);
      }
      expect((await call("GET", `/proposals/${f.proposalId}/deposit`)).status).toBe(401);
      // A request is withdrawn only through its own proposal.
      const other = await accepted();
      expect((await call("POST", `/proposals/${other.proposalId}/deposit/${requestId}/cancel`, other.staff)).status).toBe(404);
    });

    it("only at the venue whose Stripe account is configured", async () => {
      const f = await accepted();
      payments.venueSlug = "another-venues-account";
      expect((await ask(f, { basis: "amount", amountMinor: 50_000 })).body.code).toBe("DEPOSITS_OFF");
      expect((await call<StaffDepositView>("GET", `/proposals/${f.proposalId}/deposit`, f.staff)).body.data?.availability).toBe("off");
      expect((await call("GET", `/proposal-share/${f.token}/deposit`)).status).toBe(404);
    });
  });

  describe("the client pays", () => {
    it("through one checkout page per request, opened again rather than twice", async () => {
      const f = await accepted();
      const requestId = (await ask(f, { basis: "percent", percentBasisPoints: 2_000 })).body.data?.id ?? "";
      const before = gateway.created.length;
      const first = await pay(f, requestId);
      expect(first.status).toBe(200);
      expect(first.body.data?.url).toMatch(/^https:\/\/checkout\.stripe\.com\//u);
      expect((await pay(f, requestId)).body.data?.url).toBe(first.body.data?.url);
      expect(gateway.created.length - before).toBe(1);
      const sent = gateway.created.at(-1);
      expect(sent).toMatchObject({ amountMinor: 50_000, currency: "GBP", customerEmail: f.clientEmail });
      // Stripe keeps and shows these addresses: never the client's share token.
      expect(sent?.successUrl).toBe("https://venviewer.test/deposit-return?outcome=returned");
      expect(sent?.cancelUrl).toBe("https://venviewer.test/deposit-return?outcome=left");
      expect(JSON.stringify(sent)).not.toContain(f.token);
      expect(sent?.description).toBe("Deposit: Autumn gala, Grand Hall");
      expect(sent?.metadata).toMatchObject({ venue_id: f.venueId, proposal_id: f.proposalId, deposit_request_id: requestId });
      const view = await call<ClientDepositView>("GET", `/proposal-share/${f.token}/deposit`);
      expect(view.body.data).toMatchObject({ mode: "test", payable: true, request: { id: requestId, state: "requested", amountMinor: 50_000 } });
    });

    it("keeps one page when Pay is pressed twice at once, closing the spare at Stripe", async () => {
      const f = await accepted();
      const requestId = (await ask(f, { basis: "amount", amountMinor: 40_000 })).body.data?.id ?? "";
      const expiredBefore = gateway.expired.length;
      const [a, b] = await Promise.all([pay(f, requestId), pay(f, requestId)]);
      expect(a.body.data?.url).toBe(b.body.data?.url);
      const { rows } = await pool.query("SELECT count(*)::int AS n FROM deposit_payments WHERE deposit_request_id = $1", [requestId]);
      expect(rows[0]).toEqual({ n: 1 });
      expect(gateway.expired.length - expiredBefore).toBeLessThanOrEqual(1);
    });

    it("is refused a request that no longer matches what was accepted, and nothing reaches Stripe", async () => {
      const f = await accepted();
      const requestId = (await ask(f, { basis: "percent", percentBasisPoints: 2_000 })).body.data?.id ?? "";
      // Tampered after it was asked for: 20% of £2,500 is £500, not £400.
      await pool.query("UPDATE proposal_deposit_requests SET amount_minor = 40000 WHERE id = $1", [requestId]);
      const before = gateway.created.length;
      const res = await pay(f, requestId);
      expect(res.status).toBe(409);
      expect(res.body.code).toBe("DEPOSIT_AMOUNT_MISMATCH");
      expect(gateway.created.length).toBe(before);
      const { rows } = await pool.query("SELECT title FROM event_plan_notifications WHERE venue_id = $1", [f.venueId]);
      expect(rows.map((row: { title: string }) => row.title)).toContain("Deposit could not be paid");
      expect(res.body.error).toBe("This deposit no longer matches the proposal that was accepted, so it cannot be paid. The venue team has been told.");
    });

    it("is not told that the venue team knows of it when their notice could not be written", async () => {
      const f = await accepted();
      const requestId = (await ask(f, { basis: "percent", percentBasisPoints: 2_000 })).body.data?.id ?? "";
      await pool.query("UPDATE proposal_deposit_requests SET amount_minor = 40000 WHERE id = $1", [requestId]);
      await pool.query("ALTER TABLE event_plan_notifications ADD CONSTRAINT test_only_no_deposit_notice CHECK (title <> 'Deposit could not be paid') NOT VALID");
      try {
        const res = await pay(f, requestId);
        expect([res.status, res.body.code]).toEqual([409, "DEPOSIT_AMOUNT_MISMATCH"]);
        expect(res.body.error).toBe("This deposit no longer matches the proposal that was accepted, so it cannot be paid. Please tell the venue team.");
      } finally {
        await pool.query("ALTER TABLE event_plan_notifications DROP CONSTRAINT test_only_no_deposit_notice");
      }
    });

    it("cannot be paid on a page that could not be put on record: it is closed at Stripe, and the next press opens one that is", async () => {
      const f = await accepted();
      const requestId = (await ask(f, { basis: "amount", amountMinor: 50_000 })).body.data?.id ?? "";
      const [created, closed] = [gateway.created.length, gateway.expired.length];
      await pool.query("ALTER TABLE deposit_payments ADD CONSTRAINT test_only_no_payment CHECK (false) NOT VALID");
      try {
        expect((await pay(f, requestId)).status).toBe(500);
      } finally {
        await pool.query("ALTER TABLE deposit_payments DROP CONSTRAINT test_only_no_payment");
      }
      expect([gateway.created.length - created, gateway.expired.length - closed]).toEqual([1, 1]);
      const opened = await pay(f, requestId);
      expect(opened.status).toBe(200);
      const onRecord = await sessionsOf(requestId);
      expect(onRecord).toHaveLength(1);
      expect(opened.body.data?.url.endsWith(onRecord[0]?.session ?? "none")).toBe(true);
      expect(gateway.expired).not.toContain(onRecord[0]?.session);
    });

    it("is refused once paid, and the venue can no longer withdraw it", async () => {
      const f = await accepted();
      const requestId = (await ask(f, { basis: "amount", amountMinor: 50_000 })).body.data?.id ?? "";
      await pay(f, requestId);
      const session = gateway.created.at(-1);
      const { rows } = await pool.query<{ stripe_checkout_session_id: string; id: string }>("SELECT id, stripe_checkout_session_id FROM deposit_payments WHERE deposit_request_id = $1", [requestId]);
      const body = stripeEvent("checkout.session.completed", {
        id: rows[0]?.stripe_checkout_session_id, payment_status: "paid", amount_total: 50_000, currency: "gbp", payment_intent: `pi_${randomUUID().replaceAll("-", "")}`, metadata: session?.metadata,
      });
      const delivered = await server.inject({ method: "POST", url: "/webhooks/stripe", payload: body, headers: { "content-type": "application/json", "stripe-signature": stripeSignature(body) } });
      expect(delivered.json()).toMatchObject({ outcome: "applied" });
      const view = await call<ClientDepositView>("GET", `/proposal-share/${f.token}/deposit`);
      expect(view.body.data?.request?.state).toBe("paid");
      expect(view.body.data?.request?.payments[0]?.paidAt).not.toBeNull();
      expect((await pay(f, requestId)).body.code).toBe("DEPOSIT_SETTLING");
      expect((await call("POST", `/proposals/${f.proposalId}/deposit/${requestId}/cancel`, f.staff)).body.code).toBe("DEPOSIT_SETTLING");
    });

    it("cannot pay a withdrawn request: its open page is closed at Stripe", async () => {
      const f = await accepted();
      const requestId = (await ask(f, { basis: "amount", amountMinor: 50_000 })).body.data?.id ?? "";
      await pay(f, requestId);
      const { rows } = await pool.query<{ stripe_checkout_session_id: string }>("SELECT stripe_checkout_session_id FROM deposit_payments WHERE deposit_request_id = $1", [requestId]);
      await call("POST", `/proposals/${f.proposalId}/deposit/${requestId}/cancel`, f.staff);
      expect(gateway.expired).toContain(rows[0]?.stripe_checkout_session_id);
      expect((await call<ClientDepositView>("GET", `/proposal-share/${f.token}/deposit`)).body.data?.request).toBeNull();
      expect((await pay(f, requestId)).body.code).toBe("DEPOSIT_REQUEST_CHANGED");
    });

    it("only through a link to this proposal: another proposal's request is not theirs", async () => {
      const f = await accepted();
      const theirs = await accepted();
      const requestId = (await ask(theirs, { basis: "amount", amountMinor: 50_000 })).body.data?.id ?? "";
      payments.venueSlug = (await pool.query<{ slug: string }>("SELECT slug FROM venues WHERE id = $1", [f.venueId])).rows[0]?.slug ?? "";
      expect((await pay(f, requestId)).body.code).toBe("DEPOSIT_REQUEST_CHANGED");
      expect((await call("GET", "/proposal-share/not-a-real-token-but-long-enough-to-pass-the-shape/deposit")).status).toBe(404);
    });

    it("hears plainly when Stripe cannot be reached, and nothing is written", async () => {
      const f = await accepted();
      const requestId = (await ask(f, { basis: "amount", amountMinor: 50_000 })).body.data?.id ?? "";
      gateway.failNextCreate = true;
      const res = await pay(f, requestId);
      expect(res.status).toBe(502);
      expect(res.body.code).toBe("PAYMENT_PROVIDER_UNAVAILABLE");
      const { rows } = await pool.query("SELECT count(*)::int AS n FROM deposit_payments WHERE deposit_request_id = $1", [requestId]);
      expect(rows[0]).toEqual({ n: 0 });
    });
  });

  describe("when Stripe and our record disagree for a moment (the webhook lags)", () => {
    it("believes Stripe when the client pays as the venue withdraws: refused, recorded, and shown to the client", async () => {
      const f = await accepted();
      const requestId = (await ask(f, { basis: "amount", amountMinor: 50_000 })).body.data?.id ?? "";
      await pay(f, requestId);
      const [attempt] = await sessionsOf(requestId);
      gateway.completed.add(attempt?.session ?? "");
      const withdrawn = await call("POST", `/proposals/${f.proposalId}/deposit/${requestId}/cancel`, f.staff);
      expect(withdrawn.status).toBe(409);
      expect(withdrawn.body.code).toBe("DEPOSIT_PAID_AS_WITHDRAWN");
      // No new deposit is asked for over money already being paid.
      expect(await stripeSays("checkout.session.completed", paidSession(attempt?.session ?? "", gateway.created.at(-1)?.metadata))).toBe("applied");
      expect((await ask(f, { basis: "amount", amountMinor: 60_000 })).body.code).toBe("DEPOSIT_HELD");
      // The client sees what they paid, read only.
      const view = (await call<ClientDepositView>("GET", `/proposal-share/${f.token}/deposit`)).body.data;
      expect(view).toMatchObject({ payable: false, request: { id: requestId, state: "paid" } });
    });

    it("never opens a second page while Stripe says the first was paid", async () => {
      const f = await accepted();
      const requestId = (await ask(f, { basis: "amount", amountMinor: 50_000 })).body.data?.id ?? "";
      await pay(f, requestId);
      const [first] = await sessionsOf(requestId);
      // About to lapse in our record, and already paid at Stripe.
      await pool.query("UPDATE deposit_payments SET session_expires_at = now() + interval '1 minute' WHERE id = $1", [first?.id]);
      gateway.completed.add(first?.session ?? "");
      const before = gateway.created.length;
      const again = await pay(f, requestId);
      expect(again.status).toBe(409);
      expect(again.body.code).toBe("DEPOSIT_SETTLING");
      expect(gateway.created.length).toBe(before);
    });

    it("closes a lapsing page at Stripe before opening the next, so two pages are never both payable", async () => {
      const f = await accepted();
      const requestId = (await ask(f, { basis: "amount", amountMinor: 50_000 })).body.data?.id ?? "";
      await pay(f, requestId);
      const [first] = await sessionsOf(requestId);
      await pool.query("UPDATE deposit_payments SET session_expires_at = now() + interval '1 minute' WHERE id = $1", [first?.id]);
      const next = await pay(f, requestId);
      expect(next.status).toBe(200);
      expect(gateway.expired).toContain(first?.session);
      expect(await sessionsOf(requestId)).toHaveLength(2);
    });

    it("says so when Stripe cannot be reached to close a withdrawn request's page", async () => {
      const f = await accepted();
      const requestId = (await ask(f, { basis: "amount", amountMinor: 50_000 })).body.data?.id ?? "";
      await pay(f, requestId);
      gateway.failNextClose = true;
      const withdrawn = await call("POST", `/proposals/${f.proposalId}/deposit/${requestId}/cancel`, f.staff);
      expect(withdrawn.status).toBe(502);
      expect(withdrawn.body.error).toContain("If they pay on it, the payment is recorded");
    });

    it("asks Stripe about the page again when a withdrawn request is withdrawn again, and says so while it cannot be closed", async () => {
      const f = await accepted();
      const requestId = (await ask(f, { basis: "amount", amountMinor: 50_000 })).body.data?.id ?? "";
      await pay(f, requestId);
      const [attempt] = await sessionsOf(requestId);
      const withdraw = () => call<DepositRequestView>("POST", `/proposals/${f.proposalId}/deposit/${requestId}/cancel`, f.staff);
      gateway.failNextClose = true;
      expect((await withdraw()).status).toBe(502);
      gateway.failNextClose = true;
      const second = await withdraw();
      expect(second.status).toBe(502);
      expect(second.body.error).toContain("could not be reached to close the payment page");
      const third = await withdraw();
      expect(third.status).toBe(200);
      expect(third.body.data?.state).toBe("cancelled");
      expect(gateway.expired.filter((session) => session === attempt?.session)).toHaveLength(1);
    });
  });

  describe("when another deposit is asked for after one was withdrawn", () => {
    const withdraw = (f: AcceptedProposalFixture, requestId: string) =>
      call<DepositRequestView>("POST", `/proposals/${f.proposalId}/deposit/${requestId}/cancel`, f.staff);
    const clientSees = async (f: AcceptedProposalFixture) => {
      const res = await server.inject({ method: "GET", url: `/proposal-share/${f.token}/deposit` });
      return res.json<{ data: ClientDepositView; earlier: EarlierDeposit[] }>();
    };
    const refunded = (intent: string, amount = 50_000) => stripeSays("charge.refunded", {
      id: `ch_${randomUUID().replaceAll("-", "")}`, payment_intent: intent, amount_captured: 50_000, amount_refunded: amount, currency: "gbp", created: Math.floor(Date.now() / 1000), paid: true,
    });

    /** A deposit whose page the client has open. */
    async function opened(f: AcceptedProposalFixture, amountMinor = 50_000): Promise<{ readonly id: string; readonly session: string; readonly metadata: unknown }> {
      const id = (await ask(f, { basis: "amount", amountMinor })).body.data?.id ?? "";
      expect((await pay(f, id)).status).toBe(200);
      return { id, session: (await sessionsOf(id))[0]?.session ?? "", metadata: gateway.created.at(-1)?.metadata };
    }
    /** ...and withdrawn while Stripe could not be reached, so the client can still pay on it. */
    async function leftOpen(f: AcceptedProposalFixture): ReturnType<typeof opened> {
      const page = await opened(f);
      gateway.failNextClose = true;
      expect((await withdraw(f, page.id)).status).toBe(502);
      expect(gateway.expired).not.toContain(page.session);
      return page;
    }
    /** Runs `meanwhile` once, while Stripe is being asked: its answer comes after. */
    function whileStripeIsAsked(call: "closeCheckoutSession" | "createCheckoutSession", meanwhile: () => Promise<unknown>): void {
      const answer = gateway[call].bind(gateway) as (asked: never) => Promise<never>;
      gateway[call] = async (asked: never): Promise<never> => {
        Reflect.deleteProperty(gateway, call);
        await meanwhile();
        return answer(asked);
      };
    }
    async function requestsOn(f: AcceptedProposalFixture): Promise<{ readonly id: string; readonly in_force: boolean }[]> {
      const { rows } = await pool.query<{ id: string; in_force: boolean }>(
        "SELECT id, cancelled_at IS NULL AS in_force FROM proposal_deposit_requests WHERE proposal_id = $1 ORDER BY created_at", [f.proposalId]);
      return rows;
    }
    /** A second request on record beside a withdrawn one, whatever became of the first one's page. */
    async function onRecordBeside(f: AcceptedProposalFixture): Promise<string> {
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO proposal_deposit_requests (venue_id, proposal_id, event_id, proposal_version, proposal_version_hash, basis, quote_total_minor, amount_minor, currency)
         VALUES ($1, $2, $3, 1, $4, 'amount', 250000, 60000, 'GBP') RETURNING id`,
        [f.venueId, f.proposalId, f.proposalEventId, proposalVersionPayloadDigest(f.payload)]);
      return rows[0]?.id ?? "";
    }

    it("is asked for once every page of the one before it is closed at Stripe, and the record says that it is", async () => {
      const f = await accepted();
      const first = await leftOpen(f);
      expect((await ask(f, { basis: "amount", amountMinor: 60_000 })).status).toBe(201);
      expect(gateway.expired).toContain(first.session);
      const { requests } = (await call<StaffDepositView>("GET", `/proposals/${f.proposalId}/deposit`, f.staff)).body.data ?? { requests: [] };
      expect(requests.map(({ amountMinor, state, payments }) => [amountMinor, state, payments.map((page) => page.state)]))
        .toEqual([[60_000, "requested", []], [50_000, "cancelled", ["expired"]]]);
      // Stripe's own report of it, after: the record stands as it did.
      expect(await stripeSays("checkout.session.expired", { id: first.session, payment_status: "unpaid", amount_total: 50_000, currency: "gbp", payment_intent: null, metadata: first.metadata })).toBe("applied");
      expect((await clientSees(f)).data).toMatchObject({ payable: true, request: { amountMinor: 60_000 } });
    });

    it("is not asked for where Stripe says that the client paid, before its report and after it, until that is refunded in full", async () => {
      const f = await accepted();
      const first = await opened(f);
      gateway.completed.add(first.session);
      expect((await withdraw(f, first.id)).body.code).toBe("DEPOSIT_PAID_AS_WITHDRAWN");
      const early = await ask(f, { basis: "amount", amountMinor: 60_000 });
      expect([early.status, early.body.code]).toEqual([409, "DEPOSIT_HELD"]);
      expect(early.body.error).toBe("The client has paid, or is paying, the deposit that was withdrawn, so no other was asked for. The payment shows here once Stripe confirms it. Refund it in full in Stripe before asking for another.");
      expect(await requestsOn(f)).toEqual([{ id: first.id, in_force: false }]);
      const intent = `pi_${randomUUID().replaceAll("-", "")}`;
      expect(await stripeSays("checkout.session.completed", paidSession(first.session, first.metadata, intent))).toBe("applied");
      expect((await ask(f, { basis: "amount", amountMinor: 60_000 })).body.code).toBe("DEPOSIT_HELD");
      expect(await clientSees(f)).toMatchObject({ data: { payable: false, request: { id: first.id, state: "paid" } }, earlier: [] });
      await refunded(intent);
      expect((await ask(f, { basis: "amount", amountMinor: 60_000 })).status).toBe(201);
      // What they paid stays on their page beside the new one, which they can pay.
      expect(await clientSees(f)).toMatchObject({ data: { payable: true, request: { amountMinor: 60_000 } }, earlier: [{ held: false, request: { id: first.id, state: "refunded" } }] });
    });

    it("is not asked for while Stripe gives no answer, and is once it does", async () => {
      const f = await accepted();
      const first = await leftOpen(f);
      gateway.failNextClose = true;
      const unanswered = await ask(f, { basis: "amount", amountMinor: 60_000 });
      expect([unanswered.status, unanswered.body.code]).toEqual([502, "PAYMENT_PROVIDER_UNAVAILABLE"]);
      expect(unanswered.body.error).toBe("Stripe could not be reached to close the payment page of the deposit that was withdrawn, so nothing was asked for. Try again in a moment.");
      expect(await requestsOn(f)).toEqual([{ id: first.id, in_force: false }]);
      expect((await clientSees(f)).data.request).toBeNull();
      expect((await ask(f, { basis: "amount", amountMinor: 60_000 })).status).toBe(201);
    });

    it("holds no row while Stripe is asked, and is refused where a payment is reported before its answer comes", async () => {
      const f = await accepted();
      const first = await leftOpen(f);
      whileStripeIsAsked("closeCheckoutSession", async () => {
        const free = await pool.connect();
        try {
          await free.query("BEGIN");
          await free.query("SELECT 1 FROM proposals WHERE id = $1 FOR UPDATE NOWAIT", [f.proposalId]);
          await free.query("SELECT 1 FROM proposal_deposit_requests WHERE id = $1 FOR UPDATE NOWAIT", [first.id]);
          await free.query("SELECT 1 FROM deposit_payments WHERE deposit_request_id = $1 FOR UPDATE NOWAIT", [first.id]);
        } finally {
          await free.query("ROLLBACK");
          free.release();
        }
        expect(await stripeSays("checkout.session.completed", paidSession(first.session, first.metadata))).toBe("applied");
      });
      expect((await ask(f, { basis: "amount", amountMinor: 60_000 })).body.code).toBe("DEPOSIT_HELD");
      expect(await requestsOn(f)).toEqual([{ id: first.id, in_force: false }]);
      expect((await clientSees(f)).data).toMatchObject({ payable: false, request: { id: first.id, state: "paid" } });
    });

    it("looks again at what a colleague did before Stripe's answer: a page opened for a request of theirs is closed too", async () => {
      const f = await accepted();
      await leftOpen(f);
      let theirs = "";
      whileStripeIsAsked("closeCheckoutSession", async () => { theirs = (await leftOpen(f)).session; });
      expect((await ask(f, { basis: "amount", amountMinor: 60_000 })).status).toBe(201);
      expect(theirs).not.toBe("");
      expect(gateway.expired).toContain(theirs);
      expect((await requestsOn(f)).map((row) => row.in_force)).toEqual([false, false, true]);
    });

    it("is one, when two colleagues ask in one moment", async () => {
      const f = await accepted();
      const first = await leftOpen(f);
      const answers = await Promise.all([ask(f, { basis: "amount", amountMinor: 60_000 }), ask(f, { basis: "amount", amountMinor: 70_000 })]);
      expect(answers.map(({ status, body }) => body.code ?? status).sort()).toEqual([201, "DEPOSIT_ALREADY_REQUESTED"]);
      expect(gateway.expired).toContain(first.session);
      expect((await requestsOn(f)).map((row) => row.in_force)).toEqual([false, true]);
    });

    it("waits for a withdrawal under way, and closes the page that one leaves", async () => {
      const f = await accepted();
      const first = await opened(f);
      const colleague = await pool.connect();
      let asking: ReturnType<typeof ask> | undefined;
      try {
        await colleague.query("BEGIN");
        await colleague.query("UPDATE proposal_deposit_requests SET cancelled_at = now() WHERE id = $1", [first.id]);
        asking = ask(f, { basis: "amount", amountMinor: 60_000 });
        await expect.poll(async () => (await pool.query<{ n: number }>(
          "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND application_name LIKE 'deposits_%' AND wait_event_type = 'Lock'",
        )).rows[0]?.n, { timeout: 10_000 }).toBe(1);
        await colleague.query("COMMIT");
        expect((await asking).status).toBe(201);
        expect(gateway.expired).toContain(first.session);
      } finally {
        await colleague.query("ROLLBACK");
        colleague.release();
        await asking?.catch(() => undefined);
      }
    }, 30_000);

    it("names what the client paid on the withdrawn one beside another on record, and offers no Pay for that while it is held", async () => {
      const f = await accepted();
      const first = await leftOpen(f);
      const second = await onRecordBeside(f);
      expect(await clientSees(f)).toMatchObject({ data: { payable: true, request: { id: second } }, earlier: [] });
      const intent = `pi_${randomUUID().replaceAll("-", "")}`;
      await stripeSays("checkout.session.completed", paidSession(first.session, first.metadata, intent));
      expect(await clientSees(f)).toMatchObject({ data: { payable: false, request: { id: second } }, earlier: [{ held: true, request: { id: first.id, state: "paid", amountMinor: 50_000 } }] });
      // A page from before this reads the view strictly: what is new stands beside it.
      expect(ClientDepositViewSchema.safeParse((await clientSees(f)).data).success).toBe(true);
      const before = gateway.created.length;
      const refused = await pay(f, second);
      expect([refused.status, refused.body.code]).toEqual([409, "DEPOSIT_SETTLING"]);
      expect(refused.body.error).toBe("The venue has a payment from you for a deposit it has since withdrawn, so this one cannot be paid now. Please ask the venue team.");
      expect(gateway.created).toHaveLength(before);
      await refunded(intent, 20_000);
      expect((await pay(f, second)).status).toBe(409);
      await refunded(intent);
      expect(await clientSees(f)).toMatchObject({ data: { payable: true }, earlier: [{ held: false, request: { state: "refunded" } }] });
      expect((await pay(f, second)).status).toBe(200);
    });

    it("gives out no page where that payment is reported while Stripe opens one, and closes the page", async () => {
      const f = await accepted();
      const first = await leftOpen(f);
      const second = await onRecordBeside(f);
      whileStripeIsAsked("createCheckoutSession", () => stripeSays("checkout.session.completed", paidSession(first.session, first.metadata)));
      const closed = gateway.expired.length;
      expect((await pay(f, second)).body.code).toBe("DEPOSIT_SETTLING");
      expect(gateway.expired.length - closed).toBe(1);
      expect(await sessionsOf(second)).toEqual([]);
    });
  });

  describe("the letter that tells the client it is asked for", { timeout: 60_000 }, () => {
    const SET_HERE = { RESEND_API_KEY: "re_test_only_not_a_key", EMAIL_FROM: "Trades Hall Glasgow <events@example.test>", FRONTEND_URL: "https://pages.example.test/" };
    const saved = Object.keys(SET_HERE).map((name) => [name, process.env[name]] as const);
    /** What the clients of these cases have been sent. */
    const inbox: Mail[] = [];
    const takes = (mail: Mail): Promise<unknown> => {
      inbox.push(mail);
      return Promise.resolve({ data: { id: `test-only-${randomUUID()}` }, error: null });
    };

    beforeEach(() => {
      inbox.length = 0;
      post.send.mockReset().mockImplementation(takes);
      Object.assign(process.env, SET_HERE);
      __resetResendClientForTests();
    });

    afterAll(() => {
      for (const [name, value] of saved) {
        if (value === undefined) Reflect.deleteProperty(process.env, name);
        else process.env[name] = value;
      }
      __resetResendClientForTests();
    });

    const askAndEmail = (f: AcceptedProposalFixture, body: Record<string, unknown> = {}, app = server) =>
      call<DepositRequestView>("POST", `/proposals/${f.proposalId}/deposit`, f.staff, { version: 1, basis: "amount", amountMinor: 50_000, emailTo: f.clientEmail, ...body }, app);
    const lettersOf = async (f: AcceptedProposalFixture): Promise<ClientLetters | undefined> =>
      (await call<StaffDepositView>("GET", `/proposals/${f.proposalId}/deposit`, f.staff)).body.letters;
    const withdraw = (f: AcceptedProposalFixture, requestId: string) => call("POST", `/proposals/${f.proposalId}/deposit/${requestId}/cancel`, f.staff);
    const standing = async (f: AcceptedProposalFixture): Promise<readonly string[]> =>
      (await pool.query<{ id: string }>("SELECT id FROM proposal_deposit_requests WHERE proposal_id = $1 AND cancelled_at IS NULL", [f.proposalId])).rows.map(({ id }) => id);
    const linksOf = async (f: AcceptedProposalFixture): Promise<number> =>
      (await pool.query("SELECT 1 FROM proposal_share_tokens WHERE proposal_id = $1", [f.proposalId])).rowCount ?? 0;
    /** The words of a letter as its reader has them. */
    const wordsOf = (mail: Mail | undefined): string => (mail?.html ?? "").replace(/<!--[\s\S]*?-->|<style[\s\S]*?<\/style>/gu, "").replace(/<[^>]+>/gu, " ").replaceAll("&#x27;", "'").replace(/\s+/gu, " ");
    const linkIn = (mail: Mail | undefined): string => /\/proposal-share\/([A-Za-z0-9_-]+)/u.exec(mail?.html ?? "")?.[1] ?? "";

    /** Asks, and does something else after the deposit is asked for and before its letter is begun. */
    async function askWhile(f: AcceptedProposalFixture, meanwhile: () => Promise<unknown>): Promise<Reply<DepositRequestView>> {
      let begun = 0;
      const between = new Proxy(db, {
        get(target, name) {
          if (name === "transaction") {
            return async (...args: Parameters<Database["transaction"]>) => {
              begun += 1;
              if (begun === 2) await meanwhile();
              return target.transaction(...args);
            };
          }
          const value: unknown = Reflect.get(target, name, target);
          return typeof value === "function" ? (value as (...args: unknown[]) => unknown).bind(target) : value;
        },
      });
      const app = await serve(payments, between);
      try {
        return await askAndEmail(f, {}, app);
      } finally {
        await app.close();
      }
    }

    it("goes to the address named beside the press, says how much and for what, and its link opens the deposit", async () => {
      const f = await accepted();
      expect(await lettersOf(f)).toEqual({ client: { to: f.clientEmail, name: "Ada", why: null, testVenue: false }, sent: [] });
      const res = await askAndEmail(f, { basis: "percent", percentBasisPoints: 2_500, amountMinor: undefined });
      expect(res.status).toBe(201);
      const requestId = res.body.data?.id ?? "";
      expect(res.body.letter).toMatchObject({ about: requestId, to: f.clientEmail, email: { state: "sent" }, openedAt: null });
      expect(inbox).toHaveLength(1);
      expect(inbox[0]).toMatchObject({ to: f.clientEmail, subject: "TEST ONLY Trades Hall asks for a deposit: Autumn gala, Grand Hall" });
      const words = wordsOf(inbox[0]);
      expect(words).toContain("Dear Ada, TEST ONLY Trades Hall asks for a deposit of £625.00 for Autumn gala, Grand Hall. That is 25% of the £2,500.00 accepted in version 1 of the proposal.");
      expect(words).toContain("version 1 of the proposal. See the deposit https://pages.example.test/proposal-share/");
      expect(words).toContain("Test mode: this is a rehearsal of the payment.");
      // Its own link opens the same deposit as the link they had, and only its hash is kept.
      const link = linkIn(inbox[0]);
      expect(link).not.toBe(f.token);
      for (const token of [link, f.token]) {
        expect((await call<ClientDepositView>("GET", `/proposal-share/${token}/deposit`)).body.data?.request?.id).toBe(requestId);
      }
      expect(JSON.stringify([res.body, await lettersOf(f)])).not.toContain(link);
      expect((await lettersOf(f))?.sent).toEqual([res.body.letter]);
      // What an older page reads is as it was: the letters stand beside it.
      expect(Object.keys((await call<StaffDepositView>("GET", `/proposals/${f.proposalId}/deposit`, f.staff)).body.data ?? {})).toEqual(["availability", "requests"]);
    });

    it("is not written where the press names no address, and the deposit is asked for", async () => {
      const f = await accepted();
      const res = await ask(f, { basis: "amount", amountMinor: 50_000 });
      expect([res.status, res.body.letter]).toEqual([201, null]);
      expect(inbox).toEqual([]);
      expect((await lettersOf(f))?.sent).toEqual([]);
    });

    it("goes once, however many press at the same moment", async () => {
      const f = await accepted();
      const pressed = await Promise.all([askAndEmail(f), askAndEmail(f), askAndEmail(f)]);
      expect(pressed.map(({ status }) => status).sort()).toEqual([201, 409, 409]);
      // And pressed again after an answer that was lost.
      expect((await askAndEmail(f)).body.code).toBe("DEPOSIT_ALREADY_REQUESTED");
      expect(inbox).toHaveLength(1);
      expect(wordsOf(inbox[0])).toContain("asks for a deposit of £500.00 for Autumn gala, Grand Hall. The total accepted in version 1 of the proposal is £2,500.00.");
      expect(await standing(f)).toHaveLength(1);
    });

    it("does not go for a deposit withdrawn before its turn came, and leaves no link", async () => {
      const f = await accepted();
      const res = await askWhile(f, async () => {
        const [requestId = ""] = await standing(f);
        expect((await withdraw(f, requestId)).status).toBe(200);
      });
      expect(res.body.letter?.email.state).toBe("not_sent");
      expect(inbox).toEqual([]);
      expect(await linksOf(f)).toBe(1);
      expect((await lettersOf(f))?.sent[0]?.email.state).toBe("not_sent");
    });

    it("does not go to an address the client no longer has when its turn comes", async () => {
      const f = await accepted();
      const res = await askWhile(f, () => pool.query("UPDATE enquiries SET email = 'ada.now@example.test' WHERE email = $1", [f.clientEmail]));
      expect([res.status, res.body.letter?.email.state]).toEqual([201, "not_sent"]);
      expect(inbox).toEqual([]);
    });

    it("does not go once the desk has said that it did not, however late its turn comes", async () => {
      const f = await accepted();
      const res = await askWhile(f, async () => {
        await pool.query("UPDATE email_sends SET updated_at = updated_at - interval '80 seconds' WHERE recipient = $1", [f.clientEmail]);
        expect((await lettersOf(f))?.sent[0]?.email.state).toBe("not_sent");
      });
      expect([res.status, res.body.letter?.email.state]).toEqual([201, "not_sent"]);
      expect(inbox).toEqual([]);
      expect(await linksOf(f)).toBe(1);
      expect((await lettersOf(f))?.sent[0]?.email.state).toBe("not_sent");
    });

    it.each([
      ["paid by card", async (f: AcceptedProposalFixture, requestId: string) => {
        expect((await pay(f, requestId)).status).toBe(200);
        const [attempt] = await sessionsOf(requestId);
        return stripeSays("checkout.session.completed", paidSession(attempt?.session ?? "", gateway.created.at(-1)?.metadata));
      }, "applied"],
      ["recorded in part by the venue", async (f: AcceptedProposalFixture, requestId: string) =>
        (await call("POST", `/proposals/${f.proposalId}/payments`, { ...f.staff, "idempotency-key": randomUUID() }, {
          direction: "received", amountMinor: 20_000, method: "bank_transfer", paidOn: "2026-10-01", depositRequestId: requestId, reference: null, note: null,
        })).status, 201],
    ] as const)("does not go for a deposit %s before its turn came", async (_, happens, answered) => {
      const f = await accepted();
      const res = await askWhile(f, async () => {
        expect(await happens(f, (await standing(f))[0] ?? "")).toBe(answered);
      });
      expect([res.status, res.body.letter?.email.state]).toEqual([201, "not_sent"]);
      expect(inbox).toEqual([]);
      expect(await linksOf(f)).toBe(1);
    });

    it("stays on record with its deposit, whose client is not erased: before it goes, while it goes, nor after", async () => {
      const f = await accepted();
      const admin = await addColleague(pool, f.venueId, "admin", "TEST ONLY administrator");
      const [personId, dealId] = [randomUUID(), randomUUID()];
      await pool.query("INSERT INTO contacts (id, venue_id, name, email) VALUES ($1, $2, 'Ada Client', $3)", [personId, f.venueId, f.clientEmail]);
      await pool.query(
        "INSERT INTO opportunities (id, venue_id, title, primary_contact_id, source_enquiry_id) SELECT $1, venue_id, 'Autumn gala', $2, enquiry_id FROM proposals WHERE id = $3",
        [dealId, personId, f.proposalId]);
      await pool.query("UPDATE proposals SET opportunity_id = $1 WHERE id = $2", [dealId, f.proposalId]);
      const answers: (string | undefined)[] = [];
      const erase = async (): Promise<void> => {
        answers.push((await call("POST", `/people/${personId}/erase`, admin.headers)).body.code);
      };
      post.send.mockImplementation(async (mail) => { await erase(); return takes(mail); });
      const res = await askWhile(f, erase);
      await erase();
      expect(answers).toEqual(["PERSON_HAS_CONTRACT", "PERSON_HAS_CONTRACT", "PERSON_HAS_CONTRACT"]);
      expect([res.status, res.body.letter?.email.state, inbox.length]).toEqual([201, "sent", 1]);
      expect((await lettersOf(f))?.sent).toEqual([res.body.letter]);
      for (const token of [linkIn(inbox[0]), f.token]) {
        expect((await call<ClientDepositView>("GET", `/proposal-share/${token}/deposit`)).body.data?.request?.id).toBe(res.body.data?.id);
      }
    });

    it("goes nowhere, and nothing is asked for, where the client's address is another than the one named", async () => {
      const f = await accepted();
      await pool.query("UPDATE enquiries SET email = 'ada.now@example.test' WHERE email = $1", [f.clientEmail]);
      const res = await askAndEmail(f);
      expect([res.status, res.body.code]).toEqual([409, "CLIENT_ADDRESS_CHANGED"]);
      expect(await standing(f)).toEqual([]);
      expect(inbox).toEqual([]);
    });

    it("has nobody to go to where the client has no address, and the deposit is asked for", async () => {
      const f = await accepted();
      await pool.query("UPDATE enquiries SET email = NULL, guest_phone = '0141 496 0000' WHERE email = $1", [f.clientEmail]);
      expect((await lettersOf(f))?.client).toEqual({
        to: null, name: "Ada", why: "There is no email address for this client, so nothing is emailed. Add one to their deal or their enquiry.", testVenue: false,
      });
      const res = await askAndEmail(f);
      expect([res.status, res.body.letter]).toEqual([201, null]);
      expect(await standing(f)).toHaveLength(1);
      expect(inbox).toEqual([]);
    });

    it("that the email service refused is said not to have gone, with the deposit asked for all the same", async () => {
      const f = await accepted();
      post.send.mockResolvedValue({ data: null, error: { name: "validation_error", statusCode: 422, message: "Invalid `to` field" } });
      const res = await askAndEmail(f);
      expect([res.status, res.body.letter?.email]).toEqual([201, { state: "not_sent", sentAt: null, why: "address_refused", canSendAgain: false }]);
      expect(await standing(f)).toEqual([res.body.data?.id]);
      expect(await linksOf(f)).toBe(1);
    });

    it("that the email service never answered for is said to be one nobody can tell of, until its link is opened", async () => {
      const f = await accepted();
      post.send.mockImplementation(async (mail) => { await takes(mail); throw new Error("TEST ONLY: the connection closed"); });
      const res = await askAndEmail(f);
      expect([res.status, res.body.letter?.email.state]).toEqual([201, "unknown"]);
      await pool.query("UPDATE proposal_share_tokens SET first_viewed_at = now(), last_viewed_at = now(), view_count = 1 WHERE id = $1", [res.body.data?.id]);
      expect((await lettersOf(f))?.sent[0]?.email.state).toBe("sent");
    });
  });

  describe("after a refund", () => {
    it("can be withdrawn once refunded in full, and asked for again", async () => {
      const f = await accepted();
      const requestId = (await ask(f, { basis: "amount", amountMinor: 50_000 })).body.data?.id ?? "";
      await pay(f, requestId);
      const [attempt] = await sessionsOf(requestId);
      const intent = `pi_${randomUUID().replaceAll("-", "")}`;
      await stripeSays("checkout.session.completed", paidSession(attempt?.session ?? "", gateway.created.at(-1)?.metadata, intent));
      const refund = (amount: number) => stripeSays("charge.refunded", {
        id: `ch_${randomUUID().replaceAll("-", "")}`, payment_intent: intent, amount_captured: 50_000, amount_refunded: amount, currency: "gbp", created: Math.floor(Date.now() / 1000), paid: true,
      });
      await refund(20_000);
      expect((await call("POST", `/proposals/${f.proposalId}/deposit/${requestId}/cancel`, f.staff)).body.code).toBe("DEPOSIT_SETTLING");
      await refund(50_000);
      const withdrawn = await call<DepositRequestView>("POST", `/proposals/${f.proposalId}/deposit/${requestId}/cancel`, f.staff);
      expect(withdrawn.status).toBe(200);
      expect((await ask(f, { basis: "amount", amountMinor: 60_000 })).status).toBe(201);
    });
  });

  describe("a payment Stripe reported in another currency", () => {
    it("is told to the venue in that currency's name, and one in the currency asked for is not", async () => {
      const f = await accepted();
      const requestId = (await ask(f, { basis: "amount", amountMinor: 50_000 })).body.data?.id ?? "";
      await pay(f, requestId);
      const [row] = await sessionsOf(requestId);
      const seen = async () => (await call<StaffDepositView>("GET", `/proposals/${f.proposalId}/deposit`, f.staff)).body.data?.requests[0];
      expect((await seen())?.payments[0]).not.toHaveProperty("currencyReceived");
      await stripeSays("checkout.session.completed", { ...paidSession(row?.session ?? "", gateway.created.at(-1)?.metadata), currency: "eur" });
      expect(await seen()).toMatchObject({ state: "mismatch", currency: "GBP", payments: [{ state: "mismatch", currency: "GBP", amountReceivedMinor: 50_000, currencyReceived: "EUR" }] });

      // Another amount in the right money is told by its amount alone: naming the currency would say that it was the wrong one.
      const less = await accepted();
      const second = (await ask(less, { basis: "amount", amountMinor: 50_000 })).body.data?.id ?? "";
      await pay(less, second);
      const [its] = await sessionsOf(second);
      await stripeSays("checkout.session.completed", { ...paidSession(its?.session ?? "", gateway.created.at(-1)?.metadata), amount_total: 40_000 });
      const told = (await call<StaffDepositView>("GET", `/proposals/${less.proposalId}/deposit`, less.staff)).body.data?.requests[0]?.payments[0];
      expect(told).toMatchObject({ state: "mismatch", currency: "GBP", amountReceivedMinor: 40_000 });
      expect(told).not.toHaveProperty("currencyReceived");
    });
  });

  describe("on a proposal the team archived after acceptance", () => {
    it("shows the client the deposit read only, and takes no payment", async () => {
      const f = await accepted();
      const requestId = (await ask(f, { basis: "amount", amountMinor: 50_000 })).body.data?.id ?? "";
      await pool.query("UPDATE proposals SET status = 'archived' WHERE id = $1", [f.proposalId]);
      await pool.query("INSERT INTO proposal_status_history (proposal_id, from_status, to_status) VALUES ($1, 'accepted', 'archived')", [f.proposalId]);
      const view = await call<ClientDepositView>("GET", `/proposal-share/${f.token}/deposit`);
      expect(view.body.data).toMatchObject({ payable: false, request: { id: requestId } });
      expect((await pay(f, requestId)).body.code).toBe("DEPOSIT_REQUEST_CHANGED");
    });
  });

  describe("at a marked test venue, though the payment account is set to its slug", () => {
    it("asks for nothing and opens no payment page, not even for a request already on record", async () => {
      const f = await accepted({ testMailTo: "checks@example.test" });
      const before = gateway.created.length;
      expect((await ask(f, { basis: "amount", amountMinor: 50_000 })).body.code).toBe("DEPOSITS_OFF");
      expect((await call<StaffDepositView>("GET", `/proposals/${f.proposalId}/deposit`, f.staff)).body.data?.availability).toBe("off");
      const requestId = randomUUID();
      await pool.query(
        `INSERT INTO proposal_deposit_requests (id, venue_id, proposal_id, event_id, proposal_version, proposal_version_hash, basis, quote_total_minor, amount_minor, currency)
         VALUES ($1, $2, $3, $4, 1, $5, 'amount', 250000, 50000, 'GBP')`,
        [requestId, f.venueId, f.proposalId, f.eventId, proposalVersionPayloadDigest(f.payload)],
      );
      expect((await call("GET", `/proposal-share/${f.token}/deposit`)).status).toBe(404);
      expect((await pay(f, requestId)).status).toBe(404);
      expect(gateway.created).toHaveLength(before);
      expect(await sessionsOf(requestId)).toEqual([]);
    });
  });

  describe("with payments refused (a live key without the live flag)", () => {
    it("says so when a request is withdrawn whose payment page it cannot close, and nothing when there is no page", async () => {
      const f = await accepted();
      const first = (await ask(f, { basis: "amount", amountMinor: 50_000 })).body.data?.id ?? "";
      const withdraw = (id: string) => call<DepositRequestView>("POST", `/proposals/${f.proposalId}/deposit/${id}/cancel`, f.staff, undefined, refusedServer);
      expect((await withdraw(first)).status).toBe(200);
      const second = (await ask(f, { basis: "amount", amountMinor: 50_000 })).body.data?.id ?? "";
      await pay(f, second);
      const closed = gateway.expired.length;
      const res = await withdraw(second);
      expect([res.status, res.body.code]).toEqual([502, "PAYMENT_PROVIDER_UNAVAILABLE"]);
      expect(res.body.error).toMatch(/^Withdrawn, but deposits are switched off for this venue just now/u);
      expect(gateway.expired.length).toBe(closed);
      const { rows } = await pool.query("SELECT cancelled_at IS NOT NULL AS withdrawn FROM proposal_deposit_requests WHERE id = $1", [second]);
      expect(rows[0]).toEqual({ withdrawn: true });
    });

    it("takes nothing: the venue cannot ask, the client finds nothing to pay, and the webhook answers 503", async () => {
      const f = await accepted();
      expect((await ask(f, { basis: "amount", amountMinor: 50_000 })).status).toBe(201);
      const requestId = (await pool.query<{ id: string }>("SELECT id FROM proposal_deposit_requests WHERE proposal_id = $1", [f.proposalId])).rows[0]?.id ?? "";
      expect((await call("POST", `/proposals/${f.proposalId}/deposit`, f.staff, { basis: "amount", amountMinor: 1_000, version: 1 }, refusedServer)).body.code).toBe("DEPOSITS_OFF");
      expect((await call<StaffDepositView>("GET", `/proposals/${f.proposalId}/deposit`, f.staff, undefined, refusedServer)).body.data?.availability).toBe("off");
      expect((await call("GET", `/proposal-share/${f.token}/deposit`, {}, undefined, refusedServer)).status).toBe(404);
      expect((await call("POST", `/proposal-share/${f.token}/deposit/checkout`, {}, { requestId }, refusedServer)).status).toBe(404);
      const body = stripeEvent("checkout.session.completed", {});
      expect((await refusedServer.inject({ method: "POST", url: "/webhooks/stripe", payload: body, headers: { "content-type": "application/json", "stripe-signature": stripeSignature(body) } })).statusCode).toBe(503);
    });
  });
});
