import Fastify, { type FastifyInstance } from "fastify";
import rawBody from "fastify-raw-body";
import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  ACCEPTED_DUE_CODE,
  PaymentChecksSchema,
  addRotaDays,
  rotaLocalDate,
  type ClientDepositView,
  type ClientPayments,
  type DepositRequestView,
  type DeskDeposit,
  type PaymentCheck,
  type PaymentChecks,
  type PaymentWritten,
  type ProposalPayments,
  type StaffDepositView,
} from "@omnitwin/types";
import { proposalDepositRoutes, proposalShareDepositRoutes } from "../routes/deposits.js";
import { proposalPaymentRoutes, proposalSharePaymentRoutes } from "../routes/payments.js";
import { proposalRoutes } from "../routes/proposals.js";
import { stripeWebhookRoutes } from "../routes/stripe-webhook.js";
import type { DepositPayments } from "../services/payments/deposit-gateway.js";
import {
  TestDepositGateway,
  openPaymentsDatabase,
  paymentsTestUrl,
  seedAcceptedProposal,
  stripeEvent,
  stripeSignature,
  type AcceptedProposalFixture,
} from "./helpers/payments-db.js";
import { QUOTE_VAT_ADDED } from "./helpers/quote-with-vat.js";

// ---------------------------------------------------------------------------
// Payments the venue took itself (T-943), through the real routes on migrated
// PostgreSQL, with Stripe answered at the gateway:
//
//   - a colleague who may price a proposal writes down money received or given
//     back on one its client accepted; nobody else can, nor on any other;
//   - the same press sent twice, or by two requests at once, writes one row;
//   - a likely slip is asked about once and recorded when it is confirmed;
//   - a wrong record is taken back, once, and stays to be seen;
//   - a deposit met by such money is paid: it is not due, not withdrawn while
//     the money is held, and the client's card page is shut;
//   - the client's link shows what was received, and nobody's name or words.
// ---------------------------------------------------------------------------

process.env["NODE_ENV"] = "test";

interface Reply<T> {
  readonly status: number;
  readonly replay: unknown;
  readonly body: { readonly data?: T; readonly code?: string; readonly error?: string; readonly details?: unknown };
}

const LONDON = "Europe/London";
const today = (timeZone = LONDON): string => rotaLocalDate(Date.now(), timeZone);

describe.skipIf(paymentsTestUrl === undefined)("payments recorded by hand, through the routes on migrated PostgreSQL", () => {
  let pool: Pool;
  let server: FastifyInstance;
  let offServer: FastifyInstance;
  // The routes' own connections carry this name, so a case can see them wait.
  const connectionName = `hand_payments_${randomUUID().replaceAll("-", "")}`;
  const gateway = new TestDepositGateway();
  const stripe = { status: "ready" as const, gateway, venueSlug: "unset", frontendUrl: "https://venviewer.test" };

  beforeAll(async () => {
    const opened = await openPaymentsDatabase(connectionName);
    pool = opened.pool;
    const serve = async (payments: DepositPayments): Promise<FastifyInstance> => {
      const app = Fastify();
      await app.register(rawBody, { field: "rawBody", global: false, runFirst: true, encoding: false });
      await app.register(proposalRoutes, { db: opened.db, prefix: "/proposals" });
      await app.register(proposalDepositRoutes, { db: opened.db, payments, prefix: "/proposals" });
      await app.register(proposalPaymentRoutes, { db: opened.db, payments, prefix: "/proposals" });
      await app.register(proposalShareDepositRoutes, { db: opened.db, payments, prefix: "/proposal-share" });
      await app.register(proposalSharePaymentRoutes, { db: opened.db, prefix: "/proposal-share" });
      await app.register(stripeWebhookRoutes, { db: opened.db, payments, prefix: "/webhooks" });
      await app.ready();
      return app;
    };
    server = await serve(stripe);
    offServer = await serve({ status: "refused", reason: "a live key without the live flag" });
  }, 180_000);

  afterAll(async () => {
    await server?.close();
    await offServer?.close();
    await pool?.end();
  });

  async function call<T>(method: "GET" | "POST" | "PATCH" | "DELETE", url: string, headers: Record<string, string> = {}, payload?: unknown, app = server): Promise<Reply<T>> {
    const res = await app.inject({ method, url, headers, ...(payload === undefined ? {} : { payload: payload as Record<string, unknown> }) });
    return { status: res.statusCode, replay: res.headers["idempotency-replay"], body: res.body === "" ? {} : res.json() };
  }

  async function accepted(options: Parameters<typeof seedAcceptedProposal>[1] = {}): Promise<AcceptedProposalFixture> {
    const slug = `th-${randomUUID().slice(0, 12)}`;
    stripe.venueSlug = slug;
    return seedAcceptedProposal(pool, { venueSlug: slug, ...options });
  }

  /** Money in by bank transfer today, for no deposit in particular, unless told otherwise. */
  const money = (over: Record<string, unknown> = {}) => ({
    direction: "received", amountMinor: 50_000, method: "bank_transfer", paidOn: today(), depositRequestId: null, reference: null, note: null, ...over,
  });
  const record = (f: AcceptedProposalFixture, over: Record<string, unknown> = {}, key: string = randomUUID(), headers = f.staff, app = server) =>
    call<PaymentWritten>("POST", `/proposals/${f.proposalId}/payments`, { ...headers, "idempotency-key": key }, money(over), app);
  const takeBack = (f: AcceptedProposalFixture, paymentId: string, body: Record<string, unknown> = { reason: "wrong_amount" }, key: string = randomUUID(), headers = f.staff) =>
    call<PaymentWritten>("POST", `/proposals/${f.proposalId}/payments/${paymentId}/reversal`, { ...headers, "idempotency-key": key }, body);
  const read = async (f: AcceptedProposalFixture, headers = f.staff): Promise<ProposalPayments> => {
    const res = await call<ProposalPayments>("GET", `/proposals/${f.proposalId}/payments`, headers);
    if (res.body.data === undefined) throw new Error(`the payments were not read: ${JSON.stringify(res)}`);
    return res.body.data;
  };
  const ask = async (f: AcceptedProposalFixture, amountMinor = 50_000): Promise<string> => {
    const res = await call<DepositRequestView>("POST", `/proposals/${f.proposalId}/deposit`, f.staff, { version: 1, basis: "amount", amountMinor });
    if (res.body.data === undefined) throw new Error(`the deposit was not asked for: ${JSON.stringify(res)}`);
    return res.body.data.id;
  };
  const deposit = async (f: AcceptedProposalFixture) => (await call<StaffDepositView>("GET", `/proposals/${f.proposalId}/deposit`, f.staff)).body.data?.requests[0];
  const pay = (f: AcceptedProposalFixture, requestId: string) => call<{ url: string }>("POST", `/proposal-share/${f.token}/deposit/checkout`, {}, { requestId });
  const withdraw = (f: AcceptedProposalFixture, requestId: string) => call<DepositRequestView>("POST", `/proposals/${f.proposalId}/deposit/${requestId}/cancel`, f.staff);
  const archive = (f: AcceptedProposalFixture) => call<unknown>("POST", `/proposals/${f.proposalId}/transition`, f.staff, { status: "archived" });

  async function rowsOf(f: AcceptedProposalFixture): Promise<readonly { readonly kind: string; readonly amount_minor: number }[]> {
    return (await pool.query<{ kind: string; amount_minor: number }>("SELECT kind, amount_minor FROM payments WHERE proposal_id = $1 ORDER BY recorded_at", [f.proposalId])).rows;
  }
  async function pageOf(requestId: string): Promise<string> {
    const { rows } = await pool.query<{ session: string }>(
      "SELECT stripe_checkout_session_id AS session FROM deposit_payments WHERE deposit_request_id = $1 ORDER BY created_at DESC LIMIT 1", [requestId]);
    return rows[0]?.session ?? "";
  }
  async function stripeSays(type: string, object: Record<string, unknown>): Promise<void> {
    const body = stripeEvent(type, object);
    const res = await server.inject({ method: "POST", url: "/webhooks/stripe", payload: body, headers: { "content-type": "application/json", "stripe-signature": stripeSignature(body) } });
    expect(res.statusCode).toBe(200);
  }
  const checkedOut = async (requestId: string, payment_status: "paid" | "unpaid", type = "checkout.session.completed") => stripeSays(type, {
    id: await pageOf(requestId), payment_status, amount_total: 50_000, currency: "gbp",
    payment_intent: `pi_${randomUUID().replaceAll("-", "")}`, metadata: gateway.created.at(-1)?.metadata,
  });
  const paidOnStripe = (requestId: string) => checkedOut(requestId, "paid");

  /** Waits until this many of the routes' connections stand behind a lock. */
  async function waiting(count: number): Promise<void> {
    await expect.poll(async () => {
      const { rows } = await pool.query<{ n: number }>("SELECT count(*)::int AS n FROM pg_stat_activity WHERE application_name = $1 AND wait_event_type = 'Lock'", [connectionName]);
      return rows[0]?.n;
    }, { timeout: 20_000 }).toBe(count);
  }
  /** Runs `during` while another transaction holds the row, then lets it go. */
  async function whileHeld<T>(statement: string, id: string, during: (holder: PoolClient) => Promise<T>): Promise<T> {
    const holder = await pool.connect();
    try {
      await holder.query("BEGIN");
      await holder.query(statement, [id]);
      return await during(holder);
    } finally {
      await holder.query("ROLLBACK");
      holder.release();
    }
  }
  const HOLD_PROPOSAL = "SELECT 1 FROM proposals WHERE id = $1 FOR UPDATE";
  const HOLD_REQUEST = "SELECT 1 FROM proposal_deposit_requests WHERE id = $1 FOR UPDATE";

  describe("writing one down", () => {
    it("keeps what was typed under the colleague's name, and adds it up beside the accepted total", async () => {
      const f = await accepted();
      const res = await record(f, { amountMinor: 62_500, method: "cheque", paidOn: addRotaDays(today(), -3), reference: " Cheque 000114 ", note: "" });
      expect([res.status, res.replay]).toEqual([201, "false"]);
      expect(res.body.data).toMatchObject({
        cardPage: "none",
        payment: {
          direction: "received", amountMinor: 62_500, currency: "GBP", method: "cheque", paidOn: addRotaDays(today(), -3),
          depositRequestId: null, reference: "Cheque 000114", note: null, wordsRemoved: false, recordedBy: "Fixture staff", takenBack: null,
        },
      });
      expect(await read(f)).toEqual({
        today: today(), open: true, acceptedTotalMinor: 250_000, currency: "GBP",
        receivedMinor: 62_500, givenBackMinor: 0, heldMinor: 62_500, payments: [res.body.data?.payment],
        returnable: [{ kind: "recorded", id: res.body.data?.payment.id, amountMinor: 62_500, method: "cheque", paidOn: addRotaDays(today(), -3), leftMinor: 62_500, depositRequestId: null }],
      });
    });

    it("shows the newest money first, whatever the order it was written down in", async () => {
      const f = await accepted();
      await record(f, { amountMinor: 1_000, paidOn: addRotaDays(today(), -1) });
      await record(f, { amountMinor: 2_000, paidOn: addRotaDays(today(), -9) });
      await record(f, { amountMinor: 3_000, paidOn: addRotaDays(today(), -1) });
      expect((await read(f)).payments.map((payment) => payment.amountMinor)).toEqual([3_000, 1_000, 2_000]);
    });

    it("refuses what cannot be a payment, and writes nothing", async () => {
      const f = await accepted();
      for (const wrong of [
        { amountMinor: 0 }, { amountMinor: -5 }, { amountMinor: 10.5 }, { amountMinor: 100_000_001 }, { method: "bitcoin" }, { direction: "reversal" },
        { paidOn: "2026-02-30" }, { reference: "4242 4242 4242 4242" }, { note: "x".repeat(501) }, { recordedBy: randomUUID() }, { depositRequestId: undefined },
      ]) {
        const res = await record(f, wrong);
        expect([JSON.stringify(wrong), res.status, res.body.code]).toEqual([JSON.stringify(wrong), 400, "VALIDATION_ERROR"]);
      }
      expect(await rowsOf(f)).toEqual([]);
    });

    it("needs a key for the press, so that a lost answer can never write money twice", async () => {
      const f = await accepted();
      const url = `/proposals/${f.proposalId}/payments`;
      for (const headers of [f.staff, { ...f.staff, "idempotency-key": "again" }]) {
        const res = await call("POST", url, headers, money());
        expect([res.status, res.body.details]).toEqual([400, [{ path: ["idempotency-key"], message: "Send an Idempotency-Key: a uuid for this press" }]]);
      }
      expect(await rowsOf(f)).toEqual([]);
    });

    it("is for the venue's own commercial team, to write and to read", async () => {
      const f = await accepted();
      const made = (await record(f)).body.data?.payment.id ?? "";
      const url = `/proposals/${f.proposalId}/payments`;
      for (const headers of [f.otherStaff, f.hallkeeper]) {
        expect((await record(f, {}, randomUUID(), headers)).status).toBe(403);
        expect((await takeBack(f, made, undefined, randomUUID(), headers)).status).toBe(403);
        expect((await call("GET", url, headers)).status).toBe(403);
      }
      expect((await call("POST", url, { "idempotency-key": randomUUID() }, money())).status).toBe(401);
      expect((await call("GET", url)).status).toBe(401);
      expect((await call("GET", `/proposals/${randomUUID()}/payments`, f.staff)).status).toBe(404);
      expect(await rowsOf(f)).toHaveLength(1);
      expect((await record(f, { amountMinor: 700 }, randomUUID(), f.platformAdmin)).status).toBe(201);
    });

    it("waits for the client's yes, and goes on being possible once the accepted proposal is archived", async () => {
      const sent = await accepted({ status: "sent" });
      expect((await record(sent)).body.code).toBe("NOT_ACCEPTED");
      expect(await read(sent)).toMatchObject({ open: false, acceptedTotalMinor: null, payments: [] });

      // Archived without ever being accepted: the venue's own filing of a proposal nobody took up.
      const lapsed = await accepted({ status: "sent" });
      await pool.query("UPDATE proposals SET status = 'archived' WHERE id = $1", [lapsed.proposalId]);
      await pool.query("INSERT INTO proposal_status_history (proposal_id, from_status, to_status) VALUES ($1, 'sent', 'archived')", [lapsed.proposalId]);
      expect((await record(lapsed)).body.code).toBe("NOT_ACCEPTED");

      const done = await accepted();
      expect((await archive(done)).status).toBe(200);
      expect((await record(done)).status).toBe(201);
      expect(await read(done)).toMatchObject({ open: true, acceptedTotalMinor: 250_000, heldMinor: 50_000 });
    });

    it("takes no day that is still to come on the venue's own calendar", async () => {
      // The two are never on the same day: 25 hours lie between them.
      const [ahead, behind] = [await accepted(), await accepted()];
      await pool.query("UPDATE venues SET timezone = 'Pacific/Kiritimati' WHERE id = $1", [ahead.venueId]);
      await pool.query("UPDATE venues SET timezone = 'Pacific/Pago_Pago' WHERE id = $1", [behind.venueId]);
      const day = today("Pacific/Kiritimati");
      expect((await record(ahead, { paidOn: day })).status).toBe(201);
      const refused = await record(behind, { paidOn: day });
      expect([refused.status, refused.body.code, refused.body.details]).toEqual([422, "PAID_ON_AHEAD", { today: today("Pacific/Pago_Pago") }]);
      expect((await read(behind)).today).toBe(today("Pacific/Pago_Pago"));
      expect(await rowsOf(behind)).toEqual([]);
    });
  });

  describe("one press, once", () => {
    it("answers the same press again with the record it made, however things have moved on", async () => {
      const f = await accepted();
      const key = randomUUID();
      const first = await record(f, { reference: "FT 0099" }, key);
      // Taken back since: the press that made it is still answered, with where it stands now.
      await takeBack(f, first.body.data?.payment.id ?? "");
      const again = await record(f, { reference: "FT 0099" }, key.toUpperCase());
      expect([again.status, again.replay, again.body.data?.payment.id]).toEqual([200, "true", first.body.data?.payment.id]);
      expect(again.body.data?.payment.takenBack).toMatchObject({ reason: "wrong_amount", by: "Fixture staff" });
      expect((await rowsOf(f)).map((row) => row.kind)).toEqual(["received", "reversal"]);
    });

    it("refuses the key for anything else: other words, another colleague, another proposal of the venue", async () => {
      const f = await accepted();
      const key = randomUUID();
      const depositRequestId = await ask(f, 40_000);
      expect((await record(f, {}, key)).status).toBe(201);
      for (const other of [{ amountMinor: 50_001 }, { method: "cash" }, { paidOn: addRotaDays(today(), -1) }, { note: "in two parts" }, { reference: "1" }, { depositRequestId }]) {
        const res = await record(f, other, key);
        expect([JSON.stringify(other), res.status, res.body.code]).toEqual([JSON.stringify(other), 409, "IDEMPOTENCY_KEY_REUSED"]);
      }
      expect((await record(f, {}, key, f.platformAdmin)).body.code).toBe("IDEMPOTENCY_KEY_REUSED");
      const second = randomUUID();
      await pool.query("INSERT INTO proposals (id, venue_id, title, status, current_version, sent_version, sent_at) SELECT $1, venue_id, 'Another', 'accepted', 1, 1, now() FROM proposals WHERE id = $2", [second, f.proposalId]);
      expect((await call("POST", `/proposals/${second}/payments`, { ...f.staff, "idempotency-key": key }, money())).body.code).toBe("IDEMPOTENCY_KEY_REUSED");
      expect(await rowsOf(f)).toHaveLength(1);
    });

    it("writes one row when the press arrives several times at once", async () => {
      const f = await accepted();
      const key = randomUUID();
      const answers = await whileHeld(HOLD_PROPOSAL, f.proposalId, async (holder) => {
        const sent = [0, 1, 2].map(() => record(f, {}, key));
        await waiting(3);
        await holder.query("COMMIT");
        return Promise.all(sent);
      });
      expect(answers.map((answer) => answer.status).sort()).toEqual([200, 200, 201]);
      expect(new Set(answers.map((answer) => answer.body.data?.payment.id)).size).toBe(1);
      expect(await rowsOf(f)).toHaveLength(1);
    });
  });

  describe("asked once before it is written", () => {
    const question = (res: Reply<unknown>): PaymentChecks => PaymentChecksSchema.parse(res.body.details);
    const checks = (res: Reply<unknown>): readonly PaymentCheck[] => question(res).checks;
    const keys = (res: Reply<unknown>): readonly string[] => checks(res).map((check) => check.key);
    /** One written down whatever is asked about it, and the key it is named by from then on. */
    const written = async (f: AcceptedProposalFixture, over: Record<string, unknown>, headers = f.staff): Promise<string> => {
      const key = randomUUID();
      let confirmed: readonly string[] = [];
      let res = await record(f, over, key, headers);
      while (res.status === 409) {
        confirmed = [...confirmed, ...keys(res)];
        res = await record(f, { ...over, confirmed }, key, headers);
      }
      return `same_again:${res.body.data?.payment.id ?? ""}`;
    };

    it("asks about the same money again, naming the day, the way and who wrote it down, and records it when told so", async () => {
      const f = await accepted();
      const first = (await record(f)).body.data?.payment;
      const key = randomUUID();
      const asked = await record(f, { reference: "second half" }, key);
      expect([asked.status, asked.body.code]).toEqual([409, "PAYMENT_CHECK"]);
      // Nothing beside it: one that has no reference is neither of the same nor of another.
      expect(asked.body.details).toEqual({ checks: [{
        kind: "same_again", key: `same_again:${first?.id ?? ""}`, paidOn: today(), method: "bank_transfer", reference: null, sameReference: null,
        recordedBy: "Fixture staff",
      }] });
      expect(await rowsOf(f)).toHaveLength(1);
      expect((await record(f, { reference: "second half", confirmed: [`same_again:${first?.id ?? ""}`] }, key)).status).toBe(201);
      expect((await read(f)).heldMinor).toBe(100_000);
    });

    it("does not ask about one that was taken back, another way of paying or a day more than a week off", async () => {
      const f = await accepted();
      const first = (await record(f)).body.data?.payment.id ?? "";
      expect((await record(f, { method: "cash" })).status).toBe(201);
      expect((await record(f, { paidOn: addRotaDays(today(), -8) })).status).toBe(201);
      expect((await record(f, { amountMinor: 50_001 })).status).toBe(201);
      await takeBack(f, first, { reason: "entered_twice" });
      expect((await record(f)).status).toBe(201);
    });

    it("asks when two colleagues write one bank transfer down on two days, though the form gave each their own day", async () => {
      const f = await accepted();
      const first = (await record(f, { reference: "FT 0099 ADA CLIENT", paidOn: addRotaDays(today(), -30) })).body.data?.payment;
      const about = {
        kind: "same_again", key: `same_again:${first?.id ?? ""}`, paidOn: addRotaDays(today(), -30), method: "bank_transfer", reference: "FT 0099 ADA CLIENT",
      };
      // However it is typed, and whatever way of paying was chosen.
      for (const over of [{ reference: "ft-0099 Ada Client" }, { reference: " FT 0099 ADA CLIENT ", method: "card" }, { reference: "ＦＴ 0099 ada client" }]) {
        const asked = await record(f, over);
        expect([asked.status, asked.body.code], over.reference).toEqual([409, "PAYMENT_CHECK"]);
        expect(checks(asked)).toMatchObject([{ ...about, sameReference: true }]);
      }
      expect(await rowsOf(f)).toHaveLength(1);
      // Another payment: another reference a month on, or the same one with another amount.
      expect((await record(f, { reference: "FT 0100 ADA CLIENT", method: "card" })).status).toBe(201);
      expect((await record(f, { reference: "FT 0099 ADA CLIENT", amountMinor: 40_000 })).status).toBe(201);
      // Two that are true can both stand.
      expect((await record(f, { reference: "FT 0099 ADA CLIENT", confirmed: [about.key] })).status).toBe(201);
    });

    it("asks about the same money within a week of itself, paid the same way, whatever the two references say", async () => {
      const f = await accepted();
      const first = await written(f, { paidOn: addRotaDays(today(), -10), reference: "FT 0099" });
      const asked = async (over: Record<string, unknown>): Promise<boolean | null | undefined> => {
        const res = await record(f, over);
        if (res.status !== 409) return undefined;
        const [check] = checks(res);
        expect(check).toMatchObject({ kind: "same_again", key: first, reference: "FT 0099" });
        return check?.kind === "same_again" ? check.sameReference : undefined;
      };
      expect(await asked({ paidOn: addRotaDays(today(), -3) })).toBeNull();
      expect(await asked({ paidOn: addRotaDays(today(), -17) })).toBeNull();
      // One bank line, copied by two people on two days.
      expect(await asked({ paidOn: addRotaDays(today(), -9), reference: "FT 0099 ADA CLIENT" })).toBe(false);
      expect(await asked({ paidOn: addRotaDays(today(), -9), reference: "ft-0099" })).toBe(true);
      expect(await rowsOf(f)).toHaveLength(1);
      // A day more than a week off, or paid another way, another reference is another payment.
      expect(await asked({ paidOn: addRotaDays(today(), -2), reference: "FT 0100" })).toBeUndefined();
      expect(await asked({ paidOn: addRotaDays(today(), -9), reference: "FT 0101", method: "card" })).toBeUndefined();
      expect(await asked({ paidOn: addRotaDays(today(), -18), reference: "FT 0102" })).toBeUndefined();
      expect(await rowsOf(f)).toHaveLength(4);
    });

    it("names every record alike, the most alike first and five at the most, and takes a yes only for those it named", async () => {
      const f = await accepted();
      const on = (days: number, over: Record<string, unknown> = {}) => ({ amountMinor: 10_000, paidOn: addRotaDays(today(), -days), ...over });
      const lastWeek = await written(f, on(6));
      const today1 = await written(f, on(0));
      const lastMonth = await written(f, on(30, { reference: "Smith wedding" }));
      const theOther = await written(f, on(3, { reference: "FT 7" }));
      const before = await written(f, on(60, { reference: "SMITH-WEDDING" }));
      const today2 = await written(f, on(0, { reference: "SMITH WEDDING", method: "cash" }));
      // Not the same money: paid another way, or more than a week off with another reference.
      await written(f, on(5, { method: "cheque" }));
      await written(f, on(8, { reference: "FT 8" }));

      const key = randomUUID();
      const asked = await record(f, on(0, { reference: "SMITH WEDDING" }), key);
      expect(keys(asked)).toEqual([today2, today1, lastMonth, before, theOther]);
      expect(question(asked).moreAlike).toBe(1);

      // A colleague writes one more down while the question stands: a yes to those five is no yes to it.
      const since = await written(f, on(0), f.platformAdmin);
      const again = await record(f, on(0, { reference: "SMITH WEDDING", confirmed: keys(asked) }), key);
      expect(keys(again)).toEqual([since, lastWeek]);
      expect(checks(again)[0]).toMatchObject({ recordedBy: "Platform admin" });
      expect(question(again).moreAlike).toBeUndefined();
      expect((await record(f, on(0, { reference: "SMITH WEDDING", confirmed: [...keys(asked), ...keys(again)] }), key)).status).toBe(201);

      // Of a day further back, the one of its own week comes before a newer one.
      const back = await accepted();
      const near = await written(back, on(43, { reference: "FT 9" }));
      const newer = await written(back, on(2, { reference: "FT 9" }));
      expect(keys(await record(back, on(40, { reference: "FT 9" })))).toEqual([near, newer]);
    });

    it("asks when money for something else is exactly what the deposit in force still wants", async () => {
      const f = await accepted();
      const requestId = await ask(f);
      const asked = await record(f);
      expect(checks(asked)).toEqual([{ kind: "deposit_still_due", key: `deposit_still_due:${requestId}:50000`, depositMinor: 50_000, dueMinor: 50_000, currency: "GBP" }]);
      expect((await record(f, { amountMinor: 49_999 })).status).toBe(201);
      expect((await record(f, { depositRequestId: requestId, amountMinor: 20_000 })).status).toBe(201);
      const rest = await record(f, { amountMinor: 30_000 });
      expect(checks(rest)).toMatchObject([{ kind: "deposit_still_due", key: `deposit_still_due:${requestId}:30000`, depositMinor: 50_000, dueMinor: 30_000 }]);
      // Money given back is never what a deposit wants, and a yes to the first amount is none to this one.
      expect((await record(f, { direction: "given_back", amountMinor: 30_000 })).status).toBe(201);
      expect(keys(await record(f, { amountMinor: 30_000, confirmed: keys(asked) }))).toEqual(keys(rest));
      expect((await record(f, { amountMinor: 30_000, confirmed: keys(rest) })).status).toBe(201);
      expect((await deposit(f))?.state).toBe("requested");

      const withdrawn = await accepted();
      await withdraw(withdrawn, await ask(withdrawn));
      expect((await record(withdrawn)).status).toBe(201);
    });

    it("asks whether money of exactly what the client paid by card is that payment, on every request there is", async () => {
      const f = await accepted();
      const requestId = await ask(f);
      await pay(f, requestId);
      await paidOnStripe(requestId);
      const key = randomUUID();
      const asked = await record(f, {}, key);
      expect([asked.status, asked.body.code]).toEqual([409, "PAYMENT_CHECK"]);
      const card = { kind: "paid_by_card", key: `paid_by_card:${requestId}:50000`, paidMinor: 50_000, heldMinor: 50_000, paidOn: today(), currency: "GBP" };
      expect(checks(asked)).toEqual([card]);
      expect(await rowsOf(f)).toEqual([]);
      // Other sums are other money, and money given back is never what came in.
      expect((await record(f, { amountMinor: 49_999 })).status).toBe(201);
      expect((await record(f, { direction: "given_back", amountMinor: 49_999 })).status).toBe(201);
      expect((await record(f, { confirmed: [card.key] }, key)).status).toBe(201);
      expect((await read(f)).heldMinor).toBe(50_000);
      expect((await record(f, { direction: "given_back" })).status).toBe(201);
    });

    it("asks it too of money written against the next request, where the client paid the one that was withdrawn", async () => {
      const f = await accepted();
      const withdrawn = await ask(f);
      await pay(f, withdrawn);
      await pool.query("UPDATE proposal_deposit_requests SET cancelled_at = now() WHERE id = $1", [withdrawn]);
      const next = await ask(f, 60_000);
      await paidOnStripe(withdrawn);
      expect(checks(await record(f, { depositRequestId: next }))).toMatchObject([{ kind: "paid_by_card", key: `paid_by_card:${withdrawn}:50000` }]);
      expect((await record(f, { depositRequestId: next, amountMinor: 49_999 })).status).toBe(201);
    });

    it("asks by what is still held of a card payment once a part of it was given back, and not at all once all of it was", async () => {
      const f = await accepted();
      const requestId = await ask(f);
      await pay(f, requestId);
      await paidOnStripe(requestId);
      await pool.query("UPDATE deposit_payments SET amount_refunded_minor = 20000, paid_at = '2027-01-14T23:30:00Z' WHERE deposit_request_id = $1", [requestId]);
      await pool.query("UPDATE venues SET timezone = 'Europe/Berlin' WHERE id = $1", [f.venueId]);
      const paidOn = today("Europe/Berlin");
      expect((await record(f, { paidOn })).status).toBe(201);
      // Half past midnight on the 15th at the venue.
      expect(checks(await record(f, { paidOn, amountMinor: 30_000 }))).toMatchObject([{ kind: "paid_by_card", paidMinor: 50_000, heldMinor: 30_000, paidOn: "2027-01-15" }]);
      await pool.query("UPDATE deposit_payments SET amount_refunded_minor = 50000 WHERE deposit_request_id = $1", [requestId]);
      expect((await record(f, { paidOn, amountMinor: 30_000 })).status).toBe(201);
    });

    it("asks it too while the client's payment is on its way, by the same key, and of one that failed no more", async () => {
      const f = await accepted();
      const requestId = await ask(f);
      await pay(f, requestId);
      // They paid by a method that settles later.
      await checkedOut(requestId, "unpaid");
      expect((await deposit(f))?.state).toBe("processing");
      const press = randomUUID();
      const asked = await record(f, {}, press);
      expect([asked.status, asked.body.code]).toEqual([409, "PAYMENT_CHECK"]);
      const card = { kind: "paid_by_card", key: `paid_by_card:${requestId}:50000`, paidMinor: 50_000, heldMinor: 50_000, paidOn: today(), currency: "GBP" };
      expect(checks(asked)).toEqual([{ ...card, onItsWay: true }]);
      expect(await rowsOf(f)).toEqual([]);
      // Against the deposit itself it is refused, and another sum is other money.
      expect((await record(f, { depositRequestId: requestId })).body).toMatchObject({ code: "DEPOSIT_SETTLING", error: expect.stringMatching(/ or their bank payment is on its way\./u) as unknown });
      expect((await record(f, { amountMinor: 49_999 })).status).toBe(201);
      // It came: the same question, now of money that is there, and the yes to the one is a yes to the other.
      await checkedOut(requestId, "paid", "checkout.session.async_payment_succeeded");
      expect(checks(await record(f))).toEqual([card]);
      expect((await record(f, { confirmed: [card.key] }, press)).status).toBe(201);

      const failed = await accepted();
      const again = await ask(failed);
      await pay(failed, again);
      await checkedOut(again, "unpaid");
      await checkedOut(again, "unpaid", "checkout.session.async_payment_failed");
      expect(checks(await record(failed))).toMatchObject([{ kind: "deposit_still_due" }]);
    });

    it("asks it of money on its way for a request that was withdrawn meanwhile, on the day it was paid at the venue", async () => {
      const f = await accepted();
      const withdrawn = await ask(f);
      await pay(f, withdrawn);
      await checkedOut(withdrawn, "unpaid");
      await pool.query("UPDATE proposal_deposit_requests SET cancelled_at = now() WHERE id = $1", [withdrawn]);
      await pool.query("UPDATE deposit_payments SET last_event_at = '2027-01-14T23:30:00Z' WHERE deposit_request_id = $1", [withdrawn]);
      await pool.query("UPDATE venues SET timezone = 'Europe/Berlin' WHERE id = $1", [f.venueId]);
      expect(checks(await record(f, { paidOn: today("Europe/Berlin") }))).toMatchObject([{ kind: "paid_by_card", key: `paid_by_card:${withdrawn}:50000`, paidOn: "2027-01-15", onItsWay: true }]);
    });

    it("does not take money given back for the money that came in", async () => {
      const f = await accepted();
      expect((await record(f, { reference: "FT 0099" })).status).toBe(201);
      expect((await record(f, { direction: "given_back", reference: "FT 0099" })).status).toBe(201);
    });

    it("asks when the venue would hold more than the client accepted, and again when that has changed since", async () => {
      const f = await accepted();
      expect((await record(f, { amountMinor: 250_000 })).status).toBe(201);
      const asked = await record(f, { amountMinor: 1 });
      expect(checks(asked)).toEqual([{ kind: "over_total", key: "over_total:250001", acceptedTotalMinor: 250_000, heldMinor: 250_001, currency: "GBP" }]);
      // A colleague records another pound in the meantime: the yes was to £2,500.01, not to this.
      expect((await record(f, { amountMinor: 100, confirmed: ["over_total:250100"] })).status).toBe(201);
      const later = await record(f, { amountMinor: 1, confirmed: ["over_total:250001"] });
      expect(checks(later).map((check) => check.key)).toEqual(["over_total:250101"]);
    });

    it("holds the money against what the client pays, where the quote's VAT is on top of its lines", async () => {
      // The lines come to £1,330.00, and the client said yes to £1,506.00.
      const f = await accepted({ quote: QUOTE_VAT_ADDED });
      expect((await record(f, { amountMinor: 150_600 })).status).toBe(201);
      expect(checks(await record(f, { amountMinor: 1 }))).toEqual([{ kind: "over_total", key: "over_total:150601", acceptedTotalMinor: 150_600, heldMinor: 150_601, currency: "GBP" }]);
    });

    it("asks about a day long gone, and never about money given back being too much for the quote", async () => {
      const f = await accepted();
      const lastYear = addRotaDays(today(), -365);
      const asked = await record(f, { paidOn: lastYear });
      expect(checks(asked)).toEqual([{ kind: "long_ago", key: `long_ago:${lastYear}`, paidOn: lastYear }]);
      expect((await record(f, { amountMinor: 200_000, paidOn: addRotaDays(today(), -180) })).status).toBe(201);
      // Counted as money in, it would come to £3,000.00 of the £2,500.00 accepted.
      expect((await record(f, { direction: "given_back", amountMinor: 100_000, method: "cash" })).status).toBe(201);
    });

    it("tells the second of two colleagues who write the same money down in the same moment", async () => {
      const f = await accepted();
      const answers = await whileHeld(HOLD_PROPOSAL, f.proposalId, async (holder) => {
        const sent = [record(f), record(f, {}, randomUUID(), f.platformAdmin)];
        await waiting(2);
        await holder.query("COMMIT");
        return Promise.all(sent);
      });
      expect(answers.map((answer) => answer.status).sort()).toEqual([201, 409]);
      const asked = answers.find((answer) => answer.status === 409);
      expect(asked?.body.code).toBe("PAYMENT_CHECK");
      expect(await rowsOf(f)).toHaveLength(1);
    });
  });

  describe("money given back", () => {
    it("is never more than is recorded as held in the same place", async () => {
      const f = await accepted();
      const requestId = await ask(f);
      await record(f, { depositRequestId: requestId });
      const refusal = async (over: Record<string, unknown>) => {
        const res = await record(f, { direction: "given_back", ...over });
        return [res.status, res.body.code, res.body.error];
      };
      expect(await refusal({ amountMinor: 50_001, depositRequestId: requestId })).toEqual([409, "MORE_THAN_HELD", "Only £500.00 is recorded as held for this deposit, so £500.01 cannot be recorded as given back."]);
      expect(await refusal({ amountMinor: 1 })).toEqual([409, "MORE_THAN_HELD", "No money is recorded as held apart from the deposit, so none can be recorded as given back."]);
      const none = await accepted();
      expect((await record(none, { direction: "given_back", amountMinor: 1 })).body.error).toBe("No money is recorded as held on this proposal, so none can be recorded as given back.");
      expect((await record(f, { direction: "given_back", amountMinor: 50_000, depositRequestId: requestId })).status).toBe(201);
      expect(await read(f)).toMatchObject({ receivedMinor: 50_000, givenBackMinor: 50_000, heldMinor: 0 });
    });
  });

  describe("taking a record back", () => {
    it("keeps the record to be seen, says who took it back and why, and counts it for nothing", async () => {
      const f = await accepted();
      const made = (await record(f)).body.data?.payment;
      const res = await takeBack(f, made?.id ?? "", { reason: "other", note: "Meant for the Smith wedding" }, randomUUID(), f.platformAdmin);
      expect(res.status).toBe(201);
      expect(res.body.data?.payment).toMatchObject({ id: made?.id, amountMinor: 50_000, takenBack: { reason: "other", note: "Meant for the Smith wedding", by: "Platform admin", wordsRemoved: false } });
      expect(await read(f)).toMatchObject({ receivedMinor: 0, givenBackMinor: 0, heldMinor: 0, payments: [{ id: made?.id }] });
    });

    it("happens once: the same press again is answered alike, another is told", async () => {
      const f = await accepted();
      const paymentId = (await record(f)).body.data?.payment.id ?? "";
      const key = randomUUID();
      expect((await takeBack(f, paymentId, { reason: "did_not_clear" }, key)).status).toBe(201);
      const again = await takeBack(f, paymentId, { reason: "did_not_clear" }, key);
      expect([again.status, again.replay]).toEqual([200, "true"]);
      expect((await takeBack(f, paymentId, { reason: "wrong_amount" }, key)).body.code).toBe("IDEMPOTENCY_KEY_REUSED");
      expect((await takeBack(f, paymentId)).body.code).toBe("PAYMENT_ALREADY_TAKEN_BACK");
      expect(await rowsOf(f)).toHaveLength(2);
    });

    it("happens once when two colleagues press in the same moment", async () => {
      const f = await accepted();
      const paymentId = (await record(f)).body.data?.payment.id ?? "";
      const answers = await whileHeld(HOLD_PROPOSAL, f.proposalId, async (holder) => {
        const sent = [takeBack(f, paymentId), takeBack(f, paymentId, { reason: "entered_twice" }, randomUUID(), f.platformAdmin)];
        await waiting(2);
        await holder.query("COMMIT");
        return Promise.all(sent);
      });
      expect(answers.map((answer) => answer.body.code ?? answer.status).sort()).toEqual([201, "PAYMENT_ALREADY_TAKEN_BACK"]);
      expect(await rowsOf(f)).toHaveLength(2);
    });

    it("waits while some of the money is recorded as given back, and goes through once that is taken back", async () => {
      const f = await accepted();
      const received = (await record(f)).body.data?.payment.id ?? "";
      const returned = (await record(f, { direction: "given_back", amountMinor: 20_000 })).body.data?.payment.id ?? "";
      expect((await takeBack(f, received)).body.code).toBe("PAYMENT_GIVEN_BACK");
      expect((await takeBack(f, returned)).status).toBe(201);
      expect((await takeBack(f, received)).status).toBe(201);
      expect((await read(f)).heldMinor).toBe(0);
    });

    it("needs a reason, and finds only a payment of this proposal: not another's, nor a taking back", async () => {
      const [f, other] = [await accepted(), await accepted()];
      const made = (await record(f)).body.data?.payment.id ?? "";
      expect((await takeBack(f, made, {})).status).toBe(400);
      expect((await takeBack(f, made, { reason: "other", note: "  " })).status).toBe(400);
      expect((await takeBack(other, made)).status).toBe(404);
      await takeBack(f, made);
      const { rows } = await pool.query<{ id: string }>("SELECT id FROM payments WHERE reverses_id = $1", [made]);
      expect((await takeBack(f, rows[0]?.id ?? "")).status).toBe(404);
    });
  });

  describe("a deposit the venue took itself", () => {
    it("is still due after a part, paid once the whole is there, and given back when it goes back", async () => {
      const f = await accepted();
      const depositRequestId = await ask(f);
      await record(f, { depositRequestId, amountMinor: 20_000 });
      expect((await deposit(f))?.state).toBe("requested");
      expect((await archive(f)).body.code).toBe(ACCEPTED_DUE_CODE);
      await record(f, { depositRequestId, amountMinor: 30_000 });
      expect((await deposit(f))?.state).toBe("paid");
      expect((await record(f, { depositRequestId, amountMinor: 100 })).body.code).toBe("DEPOSIT_ALREADY_RECORDED");
      await record(f, { depositRequestId, direction: "given_back", amountMinor: 10_000 });
      expect((await deposit(f))?.state).toBe("partially_refunded");
      await record(f, { depositRequestId, direction: "given_back", amountMinor: 40_000 });
      expect((await deposit(f))?.state).toBe("refunded");
      expect((await archive(f)).status).toBe(200);
    });

    it("is due again when the record of it is taken back", async () => {
      const f = await accepted();
      const depositRequestId = await ask(f);
      const made = (await record(f, { depositRequestId })).body.data?.payment.id ?? "";
      await takeBack(f, made, { reason: "did_not_clear" });
      expect((await deposit(f))?.state).toBe("requested");
      expect((await archive(f)).body.code).toBe(ACCEPTED_DUE_CODE);
      expect((await call<ClientDepositView>("GET", `/proposal-share/${f.token}/deposit`)).body.data?.payable).toBe(true);
      expect((await pay(f, depositRequestId)).status).toBe(200);
    });

    it("lets money for something else leave the deposit as it was", async () => {
      const f = await accepted();
      const requestId = await ask(f);
      expect((await record(f, { amountMinor: 50_001 })).status).toBe(201);
      expect((await deposit(f))?.state).toBe("requested");
      expect((await pay(f, requestId)).status).toBe(200);
    });

    it("cannot be withdrawn while the money is held, and can once it went back", async () => {
      const f = await accepted();
      const depositRequestId = await ask(f);
      const made = (await record(f, { depositRequestId, amountMinor: 20_000 })).body.data?.payment.id ?? "";
      const refused = await withdraw(f, depositRequestId);
      expect([refused.status, refused.body.code]).toEqual([409, "DEPOSIT_RECORDED"]);
      expect((await deposit(f))?.state).toBe("requested");
      await takeBack(f, made);
      const withdrawn = await withdraw(f, depositRequestId);
      expect([withdrawn.status, withdrawn.body.data?.state]).toEqual([200, "cancelled"]);
      expect((await record(f, { depositRequestId })).body.code).toBe("DEPOSIT_REQUEST_CHANGED");
    });

    it("keeps another from being asked for while money stands against one withdrawn since", async () => {
      const f = await accepted();
      const depositRequestId = await ask(f);
      await record(f, { depositRequestId });
      const returned = (await record(f, { depositRequestId, direction: "given_back" })).body.data?.payment.id ?? "";
      expect((await withdraw(f, depositRequestId)).status).toBe(200);
      // The cheque sent back to the client was never cashed, say: the venue holds the deposit after all.
      await takeBack(f, returned, { reason: "did_not_clear" });
      const again = await call("POST", `/proposals/${f.proposalId}/deposit`, f.staff, { version: 1, basis: "amount", amountMinor: 60_000 });
      expect([again.status, again.body.code]).toEqual([409, "DEPOSIT_RECORDED"]);
    });

    it("is not recorded against a request of another proposal, or one the client has paid by card", async () => {
      const [f, other] = [await accepted(), await accepted()];
      const others = await ask(other);
      expect((await record(f, { depositRequestId: others })).body.code).toBe("DEPOSIT_REQUEST_CHANGED");
      await pay(other, others);
      await paidOnStripe(others);
      expect((await record(other, { depositRequestId: others })).body.code).toBe("DEPOSIT_SETTLING");
      // Money for the rest of the bill is.
      expect((await record(other, { amountMinor: 60_000 })).status).toBe(201);
      expect((await deposit(other))?.state).toBe("paid");
    });

    it("shuts the client's card page: none is opened, and an open one is closed", async () => {
      const f = await accepted();
      const depositRequestId = await ask(f);
      expect((await pay(f, depositRequestId)).status).toBe(200);
      const page = await pageOf(depositRequestId);
      const part = await record(f, { depositRequestId, amountMinor: 20_000 });
      expect(part.body.data?.cardPage).toBe("closed");
      expect(gateway.expired).toContain(page);
      const opened = gateway.created.length;
      const refused = await pay(f, depositRequestId);
      expect([refused.status, refused.body.code]).toEqual([409, "DEPOSIT_RECORDED"]);
      expect((await call<ClientDepositView>("GET", `/proposal-share/${f.token}/deposit`)).body.data).toMatchObject({ payable: false, request: { state: "requested" } });
      expect(gateway.created).toHaveLength(opened);
    });

    it("stands, and says what became of the page, when Stripe has it paid or cannot be reached", async () => {
      const f = await accepted();
      const paidFor = await ask(f);
      await pay(f, paidFor);
      gateway.completed.add(await pageOf(paidFor));
      const key = randomUUID();
      expect((await record(f, { depositRequestId: paidFor }, key)).body.data?.cardPage).toBe("paid");

      const g = await accepted();
      const lost = await ask(g);
      await pay(g, lost);
      gateway.failNextClose = true;
      const press = randomUUID();
      const first = await record(g, { depositRequestId: lost }, press);
      expect([first.status, first.body.data?.cardPage]).toEqual([201, "open"]);
      // The same press again asks Stripe once more, and writes nothing.
      const again = await record(g, { depositRequestId: lost }, press);
      expect([again.status, again.body.data?.cardPage]).toEqual([200, "closed"]);
      expect(await rowsOf(g)).toHaveLength(1);
    });

    it("says of a bank payment that failed whether the client can pay again, or the venue's own record stands", async () => {
      const told = async (own: boolean): Promise<string | undefined> => {
        const f = await accepted();
        const depositRequestId = await ask(f);
        await pay(f, depositRequestId);
        const page = await pageOf(depositRequestId);
        // The client had pressed Pay by a method that settles later, and Stripe had not said so yet.
        gateway.completed.add(page);
        if (own) expect((await record(f, { depositRequestId })).body.data?.cardPage).toBe("paid");
        const reported = { id: page, payment_status: "unpaid", amount_total: 50_000, currency: "gbp", payment_intent: `pi_${randomUUID().replaceAll("-", "")}`, metadata: gateway.created.at(-1)?.metadata };
        await stripeSays("checkout.session.completed", reported);
        await stripeSays("checkout.session.async_payment_failed", reported);
        expect((await deposit(f))?.state).toBe(own ? "paid" : "requested");
        const { rows } = await pool.query<{ body: string }>("SELECT body FROM event_plan_notifications WHERE venue_id = $1 AND title = 'Deposit payment failed'", [f.venueId]);
        return rows[0]?.body;
      };
      expect(await told(true)).toMatch(/the client's bank payment failed\. Your own record of money for this deposit stands\.$/u);
      expect(await told(false)).toMatch(/the client's bank payment failed\. They can pay again from their link\.$/u);
    });

    it("tells the team, as the client pays by card, that the venue's own record holds money for that deposit too", async () => {
      const told = async (own: number | null, settled: boolean): Promise<string | undefined> => {
        const f = await accepted();
        const depositRequestId = await ask(f);
        await pay(f, depositRequestId);
        const page = await pageOf(depositRequestId);
        // The client had pressed Pay, and Stripe had not said so yet.
        gateway.completed.add(page);
        if (own !== null) expect((await record(f, { depositRequestId, amountMinor: own })).status).toBe(201);
        await stripeSays("checkout.session.completed", {
          id: page, payment_status: settled ? "paid" : "unpaid", amount_total: 50_000, currency: "gbp",
          payment_intent: `pi_${randomUUID().replaceAll("-", "")}`, metadata: gateway.created.at(-1)?.metadata,
        });
        const { rows } = await pool.query<{ body: string }>("SELECT body FROM event_plan_notifications WHERE venue_id = $1 AND title = $2",
          [f.venueId, settled ? "Deposit paid" : "Deposit payment processing"]);
        // One for each role of the team, in the same words.
        expect(rows.length).toBeGreaterThan(0);
        expect(new Set(rows.map(({ body }) => body)).size).toBe(1);
        return rows[0]?.body;
      };
      for (const settled of [true, false]) {
        expect(await told(50_000, settled)).toContain(" Your own record holds £500.00 for this deposit as well, so money may have to go back.");
        expect(await told(20_000, settled)).toContain(" Your own record holds £200.00 for this deposit as well, so money may have to go back.");
        expect(await told(null, settled)).not.toMatch(/own record|go back/u);
      }
    });

    it("is recorded where the venue's card payments are switched off, and says that an open page may stand", async () => {
      const f = await accepted();
      expect((await record(f, {}, randomUUID(), f.staff, offServer)).body.data?.cardPage).toBe("none");
      const depositRequestId = await ask(f);
      await pay(f, depositRequestId);
      const res = await record(f, { depositRequestId, method: "cash" }, randomUUID(), f.staff, offServer);
      expect([res.status, res.body.data?.cardPage]).toEqual([201, "open"]);
    });

    it("never ends beside a card page that can still be paid, when the client opens one in the same moment", async () => {
      for (const clientFirst of [true, false]) {
        const f = await accepted();
        const depositRequestId = await ask(f);
        const [written, opened] = await whileHeld(HOLD_REQUEST, depositRequestId, async (holder) => {
          const send = { client: () => pay(f, depositRequestId), team: () => record(f, { depositRequestId }) };
          const first = clientFirst ? send.client() : send.team();
          await waiting(1);
          const second = clientFirst ? send.team() : send.client();
          await waiting(2);
          await holder.query("COMMIT");
          const [a, b] = await Promise.all([first, second]);
          return (clientFirst ? [b, a] : [a, b]) as readonly [Reply<PaymentWritten>, Reply<{ url: string }>];
        });
        expect(written.status).toBe(201);
        if (opened.status === 200) {
          expect(written.body.data?.cardPage).toBe("closed");
          expect(gateway.expired).toContain(await pageOf(depositRequestId));
        } else {
          expect(opened.body.code).toBe("DEPOSIT_RECORDED");
        }
      }
    });

    it("never ends withdrawn, when a colleague withdraws the request in the same moment", async () => {
      for (const recordFirst of [true, false]) {
        const f = await accepted();
        const depositRequestId = await ask(f);
        const [written, withdrawn] = await whileHeld(HOLD_REQUEST, depositRequestId, async (holder) => {
          const send = { record: () => record(f, { depositRequestId }), withdraw: () => withdraw(f, depositRequestId) };
          const first = recordFirst ? send.record() : send.withdraw();
          await waiting(1);
          const second = recordFirst ? send.withdraw() : send.record();
          await waiting(2);
          await holder.query("COMMIT");
          const [a, b] = await Promise.all([first, second]);
          return (recordFirst ? [a, b] : [b, a]) as readonly [Reply<PaymentWritten>, Reply<DepositRequestView>];
        });
        expect([written.status, withdrawn.status].sort()).toSatisfy((pair: number[]) => pair[1] === 409 && (pair[0] === 200 || pair[0] === 201));
        expect(written.status === 201 ? withdrawn.body.code : written.body.code).toBe(written.status === 201 ? "DEPOSIT_RECORDED" : "DEPOSIT_REQUEST_CHANGED");
      }
    });
  });

  describe("the list of proposals", () => {
    const listed = async (f: AcceptedProposalFixture, query = ""): Promise<{ readonly deposit: DeskDeposit | null | undefined; readonly toCome: number; readonly rows: number }> => {
      const res = await server.inject({ method: "GET", url: `/proposals/desk${query}`, headers: f.staff });
      const body = res.json<{ data: readonly { id: string; deposit: DeskDeposit | null }[]; depositsToCome: number }>();
      return { deposit: body.data.find((row) => row.id === f.proposalId)?.deposit, toCome: body.depositsToCome, rows: body.data.length };
    };
    const ASKED = { state: "requested", amountMinor: 50_000, heldMinor: 0, currency: "GBP", toCome: true };

    it("says where each deposit stands as its panel does, and counts those with none on record", async () => {
      const f = await accepted();
      expect(await listed(f)).toEqual({ deposit: { ...ASKED, state: "not_asked", amountMinor: null }, toCome: 1, rows: 1 });
      const depositRequestId = await ask(f);
      // What the deposit's own panel is told at each step, beside what the row says of it.
      const asItsPanelDoes = async (): Promise<void> => {
        const panel = await deposit(f);
        expect(panel?.id).toBe(depositRequestId);
        expect((await listed(f)).deposit?.state).toBe(panel?.state);
      };
      expect(await listed(f, "?deposit=to_come")).toEqual({ deposit: ASKED, toCome: 1, rows: 1 });
      await asItsPanelDoes();
      await record(f, { depositRequestId, amountMinor: 20_000 });
      expect(await listed(f, "?deposit=to_come")).toEqual({ deposit: { ...ASKED, heldMinor: 20_000 }, toCome: 1, rows: 1 });
      await asItsPanelDoes();
      const rest = (await record(f, { depositRequestId, amountMinor: 30_000 })).body.data?.payment.id ?? "";
      expect(await listed(f)).toEqual({ deposit: { ...ASKED, state: "paid", heldMinor: 50_000, toCome: false }, toCome: 0, rows: 1 });
      expect(await listed(f, "?deposit=to_come")).toEqual({ deposit: undefined, toCome: 0, rows: 0 });
      await asItsPanelDoes();
      // The record of it taken back: it is to come again.
      await takeBack(f, rest, { reason: "did_not_clear" });
      expect(await listed(f)).toEqual({ deposit: { ...ASKED, heldMinor: 20_000 }, toCome: 1, rows: 1 });
      await asItsPanelDoes();
    });

    it("counts money that was never asked for as a payment, until it is given back", async () => {
      const f = await accepted();
      await record(f, { amountMinor: 70_000 });
      expect(await listed(f)).toEqual({ deposit: { ...ASKED, state: "not_asked", amountMinor: null, heldMinor: 70_000, toCome: false }, toCome: 0, rows: 1 });
      await record(f, { direction: "given_back", amountMinor: 70_000 });
      expect((await listed(f)).toCome).toBe(1);
    });

    it("says nothing of a deposit where the client accepted no quote, until a payment is written down for it", async () => {
      const f = await accepted({ withoutQuote: true });
      const nothing = { deposit: null, toCome: 0, rows: 1 };
      expect(await listed(f)).toEqual(nothing);
      expect(await listed(f, "?deposit=to_come")).toEqual({ deposit: undefined, toCome: 0, rows: 0 });
      // As its own panel has it: there is nothing to take one from.
      const asked = await call("POST", `/proposals/${f.proposalId}/deposit`, f.staff, { version: 1, basis: "amount", amountMinor: 50_000 });
      expect([asked.status, asked.body.error]).toEqual([422, "The accepted version has no quote to take a deposit from."]);
      // Money for it can be written down all the same, and is then said.
      const made = await record(f, { amountMinor: 20_000 });
      expect(made.status).toBe(201);
      expect(await listed(f)).toEqual({ deposit: { ...ASKED, state: "not_asked", amountMinor: null, heldMinor: 20_000, toCome: false }, toCome: 0, rows: 1 });
      await takeBack(f, made.body.data?.payment.id ?? "", { reason: "wrong_booking" });
      expect(await listed(f)).toEqual(nothing);
      // One the venue did ask for is due, whatever its version reads as since.
      const asking = await accepted();
      await ask(asking);
      await pool.query("UPDATE proposal_versions SET payload = jsonb_set(payload, '{quote}', 'null') WHERE proposal_id = $1", [asking.proposalId]);
      expect(await listed(asking)).toEqual({ deposit: ASKED, toCome: 1, rows: 1 });
    });

    it("does not take other money for the deposit that was asked for, nor a withdrawn request for one", async () => {
      const f = await accepted();
      const requestId = await ask(f);
      await record(f, { amountMinor: 70_000 });
      expect(await listed(f)).toEqual({ deposit: ASKED, toCome: 1, rows: 1 });
      await withdraw(f, requestId);
      expect((await listed(f)).deposit).toEqual({ ...ASKED, state: "not_asked", amountMinor: null, heldMinor: 70_000, toCome: false });
    });

    it("goes on counting a deposit whose card payment was given back, while the venue holds a part of it itself", async () => {
      const f = await accepted();
      const depositRequestId = await ask(f);
      expect((await pay(f, depositRequestId)).status).toBe(200);
      const page = await pageOf(depositRequestId);
      const intent = `pi_${randomUUID().replaceAll("-", "")}`;
      // A part is written down as the client pays the whole by card.
      gateway.completed.add(page);
      expect((await record(f, { depositRequestId, amountMinor: 20_000, method: "cash" })).body.data?.cardPage).toBe("paid");
      await stripeSays("checkout.session.completed", { id: page, payment_status: "paid", amount_total: 50_000, currency: "gbp", payment_intent: intent, metadata: gateway.created.at(-1)?.metadata });
      expect((await listed(f)).deposit).toEqual({ ...ASKED, state: "paid", heldMinor: 20_000, toCome: false });
      await stripeSays("charge.refunded", { id: "ch_1", payment_intent: intent, amount_captured: 50_000, amount_refunded: 50_000, currency: "gbp", created: Math.floor(Date.now() / 1000), paid: true });
      expect(await listed(f, "?deposit=to_come")).toEqual({ deposit: { ...ASKED, heldMinor: 20_000 }, toCome: 1, rows: 1 });
      expect((await deposit(f))?.state).toBe("requested");
      expect((await call<ClientDepositView>("GET", `/proposal-share/${f.token}/deposit`)).body.data).toMatchObject({ payable: false, request: { state: "requested" } });
      expect((await archive(f)).body.code).toBe(ACCEPTED_DUE_CODE);
      // The part given back as well: there is nothing left of it, and nothing to come.
      const returned = (await record(f, { depositRequestId, direction: "given_back", amountMinor: 20_000 })).body.data?.payment.id ?? "";
      expect(await listed(f)).toEqual({ deposit: { ...ASKED, state: "refunded", toCome: false }, toCome: 0, rows: 1 });
      await takeBack(f, returned, { reason: "wrong_booking" });
      // The rest of it can be written down where it belongs, and meets the deposit.
      expect((await record(f, { depositRequestId, amountMinor: 30_000 })).status).toBe(201);
      expect(await listed(f)).toEqual({ deposit: { ...ASKED, state: "paid", heldMinor: 50_000, toCome: false }, toCome: 0, rows: 1 });
      expect((await archive(f)).status).toBe(200);
    });

    it("says it of one the client paid by card, and shows no other venue's", async () => {
      const f = await accepted();
      const requestId = await ask(f);
      expect((await pay(f, requestId)).status).toBe(200);
      await paidOnStripe(requestId);
      expect(await listed(f)).toEqual({ deposit: { ...ASKED, state: "paid", toCome: false }, toCome: 0, rows: 1 });
      const elsewhere = await accepted();
      expect((await listed(f)).rows).toBe(1);
      expect((await listed(elsewhere)).toCome).toBe(1);
    });
  });

  describe("what the record keeps in place", () => {
    it("keeps the proposal: nobody deletes it while a payment stands on it", async () => {
      const f = await accepted();
      const made = (await record(f)).body.data?.payment.id ?? "";
      const refused = await call("DELETE", `/proposals/${f.proposalId}`, f.platformAdmin);
      expect([refused.status, refused.body.code]).toEqual([409, "PROPOSAL_HAS_PAYMENTS"]);
      await takeBack(f, made, { reason: "wrong_booking" });
      expect((await call("DELETE", `/proposals/${f.proposalId}`, f.platformAdmin)).status).toBe(204);
      expect((await call("GET", `/proposals/${f.proposalId}/payments`, f.staff)).status).toBe(404);
      expect((await record(f)).status).toBe(404);
    });

    it("keeps the proposal with its event", async () => {
      const move = async (f: AcceptedProposalFixture) => {
        const elsewhere = randomUUID(), deal = randomUUID();
        await pool.query("INSERT INTO events (id, venue_id, name) VALUES ($1, $2, 'Another evening')", [elsewhere, f.venueId]);
        await pool.query(
          `INSERT INTO opportunities (id, venue_id, source_enquiry_id, event_id, title, stage) SELECT $1, venue_id, enquiry_id, $2, 'Another evening', 'proposal_sent' FROM proposals WHERE id = $3`,
          [deal, elsewhere, f.proposalId]);
        // Only a platform administrator may still change an accepted proposal.
        return call("PATCH", `/proposals/${f.proposalId}`, f.platformAdmin, { opportunityId: deal });
      };
      const free = await accepted();
      expect((await move(free)).status).toBe(200);
      const f = await accepted();
      await record(f);
      const refused = await move(f);
      expect([refused.status, refused.body.code]).toEqual([409, "PROPOSAL_EVENT_FIXED"]);
    });
  });

  describe("the client's link", () => {
    it("shows the money, the way and the day, and nobody's name, words or reasons", async () => {
      const f = await accepted();
      await record(f, { method: "cash", note: "Paid by her mother", reference: "Till 2" });
      const wrong = (await record(f, { amountMinor: 700, paidOn: addRotaDays(today(), -2), note: "Not hers" })).body.data?.payment.id ?? "";
      await takeBack(f, wrong, { reason: "wrong_booking", note: "It was the Smiths'" });
      await record(f, { direction: "given_back", amountMinor: 10_000 });
      const res = await call<ClientPayments>("GET", `/proposal-share/${f.token}/payments`);
      expect(res.status).toBe(200);
      const shown = { currency: "GBP", correctedOn: null, depositRequestId: null };
      expect(res.body.data).toEqual({
        currency: "GBP", receivedMinor: 50_000, givenBackMinor: 10_000,
        payments: [
          { ...shown, direction: "given_back", amountMinor: 10_000, method: "bank_transfer", paidOn: today() },
          { ...shown, direction: "received", amountMinor: 50_000, method: "cash", paidOn: today() },
          { ...shown, direction: "received", amountMinor: 700, method: "bank_transfer", paidOn: addRotaDays(today(), -2), correctedOn: today() },
        ],
      });
    });

    it("shows them where the venue takes no card payments, and nothing before the client accepted", async () => {
      const f = await accepted();
      await record(f);
      expect((await call("GET", `/proposal-share/${f.token}/deposit`, {}, undefined, offServer)).status).toBe(404);
      expect((await call<ClientPayments>("GET", `/proposal-share/${f.token}/payments`, {}, undefined, offServer)).body.data?.receivedMinor).toBe(50_000);
      const sent = await accepted({ status: "sent" });
      expect((await call("GET", `/proposal-share/${sent.token}/payments`)).status).toBe(404);
      expect((await call("GET", `/proposal-share/${"x".repeat(43)}/payments`)).status).toBe(404);
      expect((await call("GET", "/proposal-share/short/payments")).status).toBe(400);
    });
  });
});
