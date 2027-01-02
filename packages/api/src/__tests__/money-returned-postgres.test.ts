import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  ACCEPTED_DUE_CODE, PaymentChecksSchema, addRotaDays, proposalVersionPayloadDigest, rotaLocalDate, sameAgainKey, scheduleOf,
  type ClientDepositView, type LiveClientFile, type ClientPayments, type DepositRequestView, type DeskDeposit, type PaymentWritten, type ProposalPayments, type ReturnOf, type StaffDepositView,
} from "@omnitwin/types";
import { PRICE } from "./helpers/agreed-payments.js";
import { ALL_THREE, ConfirmRuleBench, HOLD_DAY, type Place, type Reply } from "./helpers/confirm-rule-db.js";
import { addColleague, paymentsTestUrl } from "./helpers/payments-db.js";

// ---------------------------------------------------------------------------
// Money given back names the payment that it was of (T-NNN), through the real
// routes on migrated PostgreSQL:
//
//   - one that the venue wrote down, or one that the client made by card;
//   - no more goes back of it than is left, what Stripe refunded counted;
//   - a payment of which something went back is not taken back before that is;
//   - what went back of a card payment is held no more, on any page that says
//     what is held, exactly as where Stripe had refunded it;
//   - a record that names none is asked about, and a colleague can say it.
// ---------------------------------------------------------------------------

process.env["NODE_ENV"] = "test";

const today = (): string => rotaLocalDate(Date.now(), "Europe/London");
const NOBODY = "0f0e0d0c-0b0a-4908-8706-050403020100";

describe.skipIf(paymentsTestUrl === undefined)("money given back that names its payment, on migrated PostgreSQL", () => {
  let bench: ConfirmRuleBench;
  beforeAll(async () => { bench = await ConfirmRuleBench.open("money_returned"); }, 180_000);
  afterAll(async () => { await bench?.close(); });

  const press = (p: Place, over: Record<string, unknown>, key: string = randomUUID(), headers = p.staff): Promise<Reply<PaymentWritten>> =>
    bench.call("POST", `/proposals/${p.proposalId}/payments`, { ...headers, "idempotency-key": key }, {
      direction: "given_back", amountMinor: 20_000, method: "bank_transfer", paidOn: today(), depositRequestId: null, reference: null, note: null, ...over,
    });
  const which = (p: Place, paymentId: string, returnOf: ReturnOf, key: string = randomUUID(), headers = p.staff): Promise<Reply<PaymentWritten>> =>
    bench.call("POST", `/proposals/${p.proposalId}/payments/${paymentId}/which`, { ...headers, "idempotency-key": key }, { returnOf });
  const takeBack = (p: Place, paymentId: string): Promise<Reply<PaymentWritten>> =>
    bench.call("POST", `/proposals/${p.proposalId}/payments/${paymentId}/reversal`, { ...p.staff, "idempotency-key": randomUUID() }, { reason: "wrong_booking" });
  const team = (p: Place): Promise<ProposalPayments> => bench.must(bench.call("GET", `/proposals/${p.proposalId}/payments`, p.staff));
  const theirs = (p: Place): Promise<ClientPayments> => bench.must(bench.call("GET", `/proposal-share/${p.token}/payments`));
  const deposit = async (p: Place): Promise<DepositRequestView | undefined> => (await bench.must(bench.call<StaffDepositView>("GET", `/proposals/${p.proposalId}/deposit`, p.staff))).requests[0];
  const rows = async (p: Place): Promise<number> => (await bench.pool.query("SELECT 1 FROM payments WHERE proposal_id = $1", [p.proposalId])).rowCount ?? -1;
  const cardOf = async (requestId: string): Promise<string> =>
    (await bench.pool.query<{ id: string }>("SELECT id FROM deposit_payments WHERE deposit_request_id = $1 ORDER BY created_at DESC LIMIT 1", [requestId])).rows[0]?.id ?? "";
  /** A deposit of 500 pounds that the client paid by card. */
  async function paidByCard(p: Place): Promise<{ readonly requestId: string; readonly card: ReturnOf }> {
    const requestId = await bench.askDeposit(p);
    await bench.payByCard(p, requestId);
    return { requestId, card: { kind: "card", id: await cardOf(requestId) } };
  }
  const recorded = (id: string): ReturnOf => ({ kind: "recorded", id });

  describe("of a payment the venue wrote down", () => {
    it("says which it was, and leaves that much less of it and as much as there was of the others", async () => {
      const p = await bench.place();
      const [first, second] = [await bench.record(p, null, 50_000), await bench.record(p, null, 30_000)];
      const written = await press(p, { returnOf: recorded(first) });
      expect(written.status).toBe(201);
      const of = { kind: "recorded", id: first, amountMinor: 50_000, method: "bank_transfer", paidOn: today() };
      expect(written.body.data?.payment).toMatchObject({ direction: "given_back", amountMinor: 20_000, returnOf: of });
      const view = await team(p);
      expect(view).toMatchObject({ receivedMinor: 80_000, givenBackMinor: 20_000, heldMinor: 60_000 });
      expect(view.payments.find(({ direction }) => direction === "given_back")).toMatchObject({ returnOf: of });
      expect(view.payments.every(({ couldBe }) => couldBe === undefined)).toBe(true);
      expect(view.returnable).toEqual([
        { ...of, id: second, amountMinor: 30_000, leftMinor: 30_000, depositRequestId: null }, { ...of, leftMinor: 30_000, depositRequestId: null },
      ]);
      expect(view.cardReturns).toBeUndefined();
    });

    it("is never more than is left of that one, however much is held beside it", async () => {
      const p = await bench.place();
      const [first] = [await bench.record(p, null, 30_000), await bench.record(p, null, 50_000)];
      expect((await press(p, { returnOf: recorded(first), amountMinor: 30_001 })).body).toEqual({
        code: "MORE_THAN_LEFT", details: { leftMinor: 30_000 },
        error: "Only £300.00 is left of that payment, so £300.01 cannot be recorded as given back of it. Nothing was recorded.",
      });
      expect((await press(p, { returnOf: recorded(first), amountMinor: 30_000 })).status).toBe(201);
      expect((await press(p, { returnOf: recorded(first), amountMinor: 1 })).body).toMatchObject({
        code: "MORE_THAN_LEFT", details: { leftMinor: 0 }, error: "Nothing is left of that payment, so no more can be recorded as given back of it. Nothing was recorded.",
      });
      expect((await team(p)).returnable?.map(({ leftMinor }) => leftMinor)).toEqual([50_000]);
      expect(await rows(p)).toBe(3);
    });

    it("is refused, and nothing written, of one that is not there, was taken back, went out, or is another proposal's or in another place", async () => {
      const [p, other] = [await bench.place(), await bench.place()];
      const requestId = await bench.askDeposit(p);
      const [kept, wrong, apart] = [await bench.record(p, requestId, 50_000), await bench.record(p, null, 40_000), await bench.record(p, null, 30_000)];
      expect((await takeBack(p, wrong)).status).toBe(201);
      const out = (await bench.must(press(p, { returnOf: recorded(apart), amountMinor: 5_000 }))).payment.id;
      const before = await rows(p);
      const elsewhere = await bench.record(other, null, 50_000);
      for (const returnOf of [recorded(NOBODY), recorded(wrong), recorded(out), recorded(elsewhere), recorded(kept), { kind: "card" as const, id: apart }, { kind: "card" as const, id: NOBODY }]) {
        const refused = await press(p, { returnOf });
        expect([returnOf, refused.status, refused.body.code]).toEqual([returnOf, 409, "PAYMENT_CHANGED"]);
      }
      expect((await press(p, { returnOf: recorded(apart), depositRequestId: requestId })).body.code).toBe("PAYMENT_CHANGED");
      expect((await press(p, { direction: "received", returnOf: recorded(kept) })).status).toBe(400);
      expect(await rows(p)).toBe(before);
    });

    it("is refused with a day before the payment came, and written with the day it came", async () => {
      const p = await bench.place();
      const first = await bench.record(p, null, 50_000);
      const early = await press(p, { returnOf: recorded(first), paidOn: addRotaDays(today(), -1) });
      expect([early.status, early.body.code, early.body.details]).toEqual([422, "BEFORE_IT_CAME", { paidOn: today() }]);
      expect(early.body.error).toMatch(/^That payment came on [A-Z][a-z]+day \d{1,2} [A-Z][a-z]+ \d{4}, so nothing of it can have gone back before then\. Nothing was recorded\./u);
      expect(await rows(p)).toBe(1);
      expect((await press(p, { returnOf: recorded(first) })).status).toBe(201);
    });

    it("keeps that payment from being taken back until it is taken back itself", async () => {
      const p = await bench.place();
      const [first] = [await bench.record(p, null, 50_000), await bench.record(p, null, 90_000)];
      const back = (await bench.must(press(p, { returnOf: recorded(first) }))).payment.id;
      // There is money enough beside it: it is of this payment all the same.
      expect((await takeBack(p, first)).body.code).toBe("PAYMENT_GIVEN_BACK");
      expect((await takeBack(p, back)).status).toBe(201);
      expect((await takeBack(p, first)).status).toBe(201);
    });

    it("is written once for one press, and the key is good for no other payment", async () => {
      const p = await bench.place();
      const [first, second] = [await bench.record(p, null, 50_000), await bench.record(p, null, 50_001)];
      const key = randomUUID();
      const [one, again] = [await press(p, { returnOf: recorded(first) }, key), await press(p, { returnOf: recorded(first) }, key)];
      expect([one.status, again.status, again.replay, again.body.data?.payment]).toEqual([201, 200, "true", one.body.data?.payment]);
      for (const returnOf of [recorded(second), undefined]) expect((await press(p, { returnOf }, key)).body.code).toBe("IDEMPOTENCY_KEY_REUSED");
      expect(await rows(p)).toBe(3);
    });

    it("never takes more of one payment than it had, where two colleagues give the rest of it back in the same moment", async () => {
      const p = await bench.place();
      const [first] = [await bench.record(p, null, 50_000), await bench.record(p, null, 50_001)];
      const colleague = await addColleague(bench.pool, p.venueId, "sales", "Second colleague");
      const both = await Promise.all([press(p, { returnOf: recorded(first), amountMinor: 40_000 }), press(p, { returnOf: recorded(first), amountMinor: 30_000, method: "cash" }, randomUUID(), colleague.headers)]);
      expect(both.map(({ status }) => status).sort()).toEqual([201, 409]);
      expect(both.find(({ status }) => status === 409)?.body.code).toBe("MORE_THAN_LEFT");
    });
  });

  describe("of a payment the client made by card", () => {
    it("is held no more, and stands beside the venue's own money and not in its sums", async () => {
      const p = await bench.place();
      const { requestId, card } = await paidByCard(p);
      await bench.record(p, null, 9_000);
      const written = await press(p, { returnOf: card, depositRequestId: requestId, reference: "FT 0100" });
      expect([written.status, written.body.data?.cardPage]).toEqual([201, "none"]);
      const view = await team(p);
      expect(view).toMatchObject({ receivedMinor: 9_000, givenBackMinor: 0, heldMinor: 9_000, payments: [{ direction: "received", amountMinor: 9_000 }] });
      expect(view.cardReturns).toEqual([written.body.data?.payment]);
      expect(view.cardReturns?.[0]).toMatchObject({ amountMinor: 20_000, reference: "FT 0100", returnOf: { ...card, amountMinor: 50_000, method: "card", paidOn: today() } });
      expect(view.returnable?.map(({ kind, leftMinor }) => [kind, leftMinor]).sort()).toEqual([["card", 30_000], ["recorded", 9_000]]);
      expect(await deposit(p)).toMatchObject({ state: "partially_refunded", payments: [{ state: "partially_refunded", amountMinor: 50_000, amountRefundedMinor: 20_000 }] });
      // The client sees that it went back, and nobody's name or words.
      const client = await bench.call<ClientPayments>("GET", `/proposal-share/${p.token}/payments`);
      expect(client.body.data).toMatchObject({ receivedMinor: 9_000, givenBackMinor: 0, payments: [{ amountMinor: 9_000 }] });
      expect(client.body.data?.cardReturns).toEqual([{ direction: "given_back", amountMinor: 20_000, currency: "GBP", method: "bank_transfer", paidOn: today(), depositRequestId: requestId, correctedOn: null }]);
      expect(client.text).not.toMatch(/FT 0100|Fixture staff|returnOf/u);
    });

    interface Wedding { readonly p: Place; readonly requestId: string; readonly card: ReturnOf; readonly bookingId: string; readonly person: string }
    /** A wedding with three agreed payments and a provisional booking, whose deposit is asked for and paid by card. Its client is in the People Book. */
    async function wedding(agreed: boolean): Promise<Wedding> {
      const p = await bench.place({ status: "sent", quote: PRICE }), person = randomUUID();
      await bench.pool.query("INSERT INTO contacts (id, venue_id, name) VALUES ($1, $2, 'Ada Client')", [person, p.venueId]);
      await bench.pool.query("UPDATE enquiries SET contact_id = $2 WHERE id = $1", [p.enquiryId, person]);
      if (agreed) {
        const made = scheduleOf([
          { share: { of: "percent", basisPoints: 2_500 }, due: { on: "acceptance" } }, { share: { of: "rest" }, due: { on: "before_event", days: 14 } },
        ], PRICE.totalMinor, HOLD_DAY, "2026-12-01");
        if (!made.ok) throw new Error(made.refusal);
        const payload = { ...p.payload, schedule: { parts: made.parts } };
        await bench.pool.query("UPDATE proposal_versions SET payload = $2, source_hash = $3 WHERE proposal_id = $1", [p.proposalId, JSON.stringify(payload), proposalVersionPayloadDigest(payload)]);
        await bench.pool.query("UPDATE enquiries SET preferred_date = $2 WHERE id = $1", [p.enquiryId, HOLD_DAY]);
      }
      await bench.must(bench.call("POST", `/proposal-share/${p.token}/approve`, {}, { version: 1, authorName: "Ada Client", ...(agreed ? { scheduleShown: true } : {}) }));
      await bench.setRule(p, { ...ALL_THREE, needsSigned: false });
      const booking = await bench.hold(p);
      const requestId = (await bench.askFor(p, { version: 1, basis: "amount", amountMinor: 322_245 })).id;
      await bench.payByCard(p, requestId, 322_245);
      return { p, requestId, card: { kind: "card", id: await cardOf(requestId) }, bookingId: booking.id, person };
    }
    /** All that says what is held: the deposit's own view, the desk's row, the rule for confirming, the panel, the client file and the client's two parts. */
    async function said({ p, bookingId, person }: Wedding): Promise<unknown> {
      // Its link tells of a deposit only at a venue that takes cards, and here that is one at a time.
      bench.stripe.venueSlug = p.slug;
      const desk = (await bench.server.inject({ method: "GET", url: "/proposals/desk", headers: p.staff })).json<{ data: readonly { id: string; deposit: DeskDeposit | null }[]; depositsToCome: number }>();
      const [view, panel, client, clientDeposit, readiness, file] = [await deposit(p), await team(p), await theirs(p),
        await bench.must(bench.call<ClientDepositView>("GET", `/proposal-share/${p.token}/deposit`)), await bench.readiness(p, bookingId),
        await bench.must(bench.call<LiveClientFile>("GET", `/clients/file/contact/${person}`, p.staff))];
      // The record of what the venue gave back is a line of its own there; these are the deposit's and the card payment's.
      const filed = file.entries.filter(({ kind }) => kind.startsWith("deposit-"));
      expect(filed.map(({ kind }) => kind).sort()).toEqual(["deposit-payment", "deposit-request"]);
      const shown = (of: DepositRequestView | null | undefined): unknown => [of?.state, of?.payments.map(({ state, amountMinor, amountRefundedMinor }) => [state, amountMinor, amountRefundedMinor])];
      const { requestId: _its, ...rule } = readiness.basis.deposit;
      return {
        deposit: shown(view), desk: desk.data.find(({ id }) => id === p.proposalId)?.deposit, toCome: desk.depositsToCome, rule,
        own: [panel.receivedMinor, panel.givenBackMinor, panel.heldMinor, panel.payments.length], schedule: panel.schedule, returnable: panel.returnable?.map(({ kind, leftMinor }) => [kind, leftMinor]),
        client: [client.receivedMinor, client.givenBackMinor, client.payments.length, client.schedule], clientDeposit: [shown(clientDeposit.request), clientDeposit.payable],
        file: Object.fromEntries(filed.map(({ kind, summary, facts }) => [kind, [summary, facts?.state]])),
      };
    }

    it.each([["agreed", 100_000], ["agreed", 322_245], ["not agreed", 100_000], ["not agreed", 322_245]] as const)("with payments %s, %i pence given back by the venue reads on every page as that sum refunded by Stripe does", async (agreed, amountMinor) => {
      const [byHand, byStripe] = [await wedding(agreed === "agreed"), await wedding(agreed === "agreed")];
      expect(await said(byHand)).toEqual(await said(byStripe));
      const before = await said(byHand);
      const back = (await bench.must(press(byHand.p, { returnOf: byHand.card, depositRequestId: byHand.requestId, amountMinor }))).payment.id;
      await bench.refundByCard(byStripe.requestId, amountMinor);
      const after = await said(byHand);
      expect(after).toEqual(await said(byStripe));
      expect(after).not.toEqual(before);
      // The record of it taken back, the money is held again.
      expect((await takeBack(byHand.p, back)).status).toBe(201);
      expect(await said(byHand)).toEqual(before);
    });

    it("lets the deposit be withdrawn and another asked for once the whole of it went back, and not before", async () => {
      const p = await bench.place();
      const { requestId, card } = await paidByCard(p);
      const withdraw = () => bench.call<DepositRequestView>("POST", `/proposals/${p.proposalId}/deposit/${requestId}/cancel`, p.staff);
      expect((await press(p, { returnOf: card, depositRequestId: requestId, amountMinor: 49_999 })).status).toBe(201);
      expect((await withdraw()).body).toMatchObject({ code: "DEPOSIT_SETTLING", error: expect.stringContaining("Refund it in full in Stripe, or record it as given back") as string });
      expect((await press(p, { returnOf: card, depositRequestId: requestId, amountMinor: 1, method: "cash" })).status).toBe(201);
      // Nothing is left of it, so it is not among those that money can go back of.
      expect((await team(p)).returnable).toEqual([]);
      expect((await withdraw()).status).toBe(200);
      expect((await bench.askFor(p, { version: 1, basis: "amount", amountMinor: 40_000 })).state).toBe("requested");
    });

    it("keeps the proposal from being filed away while only a part of the deposit is held after it", async () => {
      const p = await bench.place();
      const { requestId, card } = await paidByCard(p);
      expect((await press(p, { returnOf: card, depositRequestId: requestId, amountMinor: 50_000 })).status).toBe(201);
      await bench.record(p, requestId, 20_000);
      expect((await deposit(p))?.state).toBe("requested");
      const fileAway = (): Promise<Reply<unknown>> => bench.call("POST", `/proposals/${p.proposalId}/transition`, p.staff, { status: "archived" });
      expect((await fileAway()).body).toMatchObject({ code: ACCEPTED_DUE_CODE, details: { deposit: "unpaid" } });
      await bench.record(p, requestId, 30_000);
      expect((await fileAway()).status).toBe(200);
    });

    it("is never more than is left of it, with what Stripe refunded counted, and asks whether it is that money", async () => {
      const p = await bench.place();
      const { requestId, card } = await paidByCard(p);
      // Half past midnight at the venue. Stripe's word of the payment itself was of today, so this is the later one.
      const night = new Date(`${String(new Date().getUTCFullYear() + 1)}-06-03T23:30:00.000Z`);
      await bench.refundByCard(requestId, 15_000, night);
      const give = (amountMinor: number, confirmed: readonly string[] = []) => press(p, { returnOf: card, depositRequestId: requestId, amountMinor, confirmed });
      expect((await give(35_001)).body).toMatchObject({ code: "MORE_THAN_LEFT", details: { leftMinor: 35_000 } });
      const asked = await give(15_000);
      const key = `refunded_by_card:${card.id}:15000`;
      expect(asked.body).toMatchObject({ code: "PAYMENT_CHECK" });
      expect(PaymentChecksSchema.parse(asked.body.details).checks).toEqual([{ kind: "refunded_by_card", key, refundedMinor: 15_000, refundedOn: `${String(night.getUTCFullYear())}-06-04`, currency: "GBP" }]);
      expect(await rows(p)).toBe(0);
      expect((await give(15_000, [key])).status).toBe(201);
      expect(await deposit(p)).toMatchObject({ state: "partially_refunded", payments: [{ amountRefundedMinor: 30_000 }] });
    });

    it("tells the team, when Stripe refunds such a payment afterwards, that it can be the same money, and never holds less than nothing", async () => {
      const p = await bench.place();
      const { requestId, card } = await paidByCard(p);
      const back = (await bench.must(press(p, { returnOf: card, depositRequestId: requestId, amountMinor: 50_000 }))).payment.id;
      await bench.refundByCard(requestId, 50_000);
      const { rows: notices } = await bench.pool.query<{ body: string }>("SELECT body FROM event_plan_notifications WHERE venue_id = $1 AND title = 'Deposit refunded'", [p.venueId]);
      expect(notices[0]?.body).toContain("£500.00 of the £500.00 deposit on Autumn gala was refunded in Stripe. Your own record has £500.00 given back of the same payment. If that is the same money, take that record back.");
      expect(await deposit(p)).toMatchObject({ state: "refunded", payments: [{ state: "refunded", amountRefundedMinor: 50_000 }] });
      expect((await takeBack(p, back)).status).toBe(201);
      expect(await deposit(p)).toMatchObject({ state: "refunded", payments: [{ amountRefundedMinor: 50_000 }] });
    });

    it("tells the team of a second refund too, where their own record has money given back of that payment, and of none where it has not", async () => {
      const notices = async (p: Place): Promise<readonly string[]> =>
        (await bench.pool.query<{ body: string }>("SELECT body FROM event_plan_notifications WHERE venue_id = $1 AND title = 'Deposit partly refunded' ORDER BY created_at", [p.venueId])).rows.map(({ body }) => body);
      const p = await bench.place();
      const { requestId, card } = await paidByCard(p);
      await bench.refundByCard(requestId, 10_000);
      await bench.refundByCard(requestId, 12_000);
      const before = await notices(p);
      expect(new Set(before)).toEqual(new Set(["£100.00 of the £500.00 deposit on Autumn gala was refunded in Stripe."]));
      const back = (await bench.must(press(p, { returnOf: card, depositRequestId: requestId, amountMinor: 20_000, confirmed: [`refunded_by_card:${card.id}:12000`] }))).payment.id;
      await bench.refundByCard(requestId, 32_000);
      const after = await notices(p);
      expect(after).toHaveLength(before.length * 2);
      expect(after.at(-1)).toBe("£320.00 of the £500.00 deposit on Autumn gala was refunded in Stripe. Your own record has £200.00 given back of the same payment. If that is the same money, take that record back.");
      // Once that record is taken back there is nothing to compare with.
      expect((await takeBack(p, back)).status).toBe(201);
      await bench.refundByCard(requestId, 35_000);
      expect(await notices(p)).toHaveLength(after.length);
    });

    it("asks about a refund that Stripe reports in the same moment, whether the record is new or is told its payment", async () => {
      const refunded = (id: string) => async (theirs: { readonly query: (text: string, values: unknown[]) => Promise<unknown> }): Promise<void> => {
        await theirs.query("SELECT 1 FROM deposit_payments WHERE id = $1 FOR UPDATE", [id]);
        await theirs.query("UPDATE deposit_payments SET amount_refunded_minor = 40000 WHERE id = $1", [id]);
      };
      const p = await bench.place();
      const { requestId, card } = await paidByCard(p);
      const { answer, waited } = await bench.asItLands(refunded(card.id), () => press(p, { returnOf: card, depositRequestId: requestId, amountMinor: 10_000 }));
      expect([waited, answer.status, answer.body.code]).toEqual([true, 409, "PAYMENT_CHECK"]);
      expect(PaymentChecksSchema.parse(answer.body.details).checks.map(({ key }) => key)).toEqual([`refunded_by_card:${card.id}:40000`]);
      expect(await rows(p)).toBe(0);

      const q = await bench.place();
      const its = await paidByCard(q);
      await bench.pool.query(
        `INSERT INTO payments (venue_id, proposal_id, kind, amount_minor, currency, method, paid_on, deposit_request_id, idempotency_key, recorded_by)
         VALUES ($1, $2, 'received', 30000, 'GBP', 'cash', $3, $4, gen_random_uuid(), gen_random_uuid())`, [q.venueId, q.proposalId, today(), its.requestId]);
      const back = (await bench.must(press(q, { depositRequestId: its.requestId, amountMinor: 20_000 }))).payment.id;
      // Of the 500 pounds 100 are left now: no room for these 200.
      const said = await bench.asItLands(refunded(its.card.id), () => which(q, back, its.card));
      expect([said.waited, said.answer.status, said.answer.body.code]).toEqual([true, 409, "PAYMENT_CHANGED"]);
      expect(await rows(q)).toBe(2);
    });

    it("names no card payment that has not come", async () => {
      const p = await bench.place();
      const requestId = await bench.askDeposit(p);
      await bench.must(bench.call("POST", `/proposal-share/${p.token}/deposit/checkout`, {}, { requestId }));
      expect((await team(p)).returnable).toEqual([]);
      expect((await press(p, { returnOf: { kind: "card", id: await cardOf(requestId) }, depositRequestId: requestId })).body.code).toBe("PAYMENT_CHANGED");
    });
  });

  describe("that does not say which payment it was", () => {
    it("is taken from a page that does not know the question, by what is held in its place, as before", async () => {
      const p = await bench.place();
      await bench.record(p, null, 50_000);
      await bench.record(p, null, 30_000);
      expect((await press(p, { amountMinor: 80_001 })).body).toMatchObject({ code: "MORE_THAN_HELD", details: { heldMinor: 80_000 } });
      const all = (await bench.must(press(p, { amountMinor: 80_000 }))).payment.id;
      // It is each of them, so nobody is asked.
      expect((await team(p)).payments.find(({ id }) => id === all)).not.toHaveProperty("couldBe");
    });

    it("is said of one transfer for two payments as two records of its day, each with its payment and its part, also where they are as much", async () => {
      const p = await bench.place();
      const [first, second] = [await bench.record(p, null, 30_000), await bench.record(p, null, 40_000)];
      const both = (await bench.must(press(p, { amountMinor: 50_000, reference: "FT 0301" }))).payment.id;
      expect((await team(p)).payments.find(({ id }) => id === both)?.couldBe).toEqual([]);
      expect((await takeBack(p, both)).status).toBe(201);
      const part = { amountMinor: 25_000, reference: "FT 0301" };
      const one = (await bench.must(press(p, { ...part, returnOf: recorded(first) }))).payment.id;
      // As much on the same day, by the same way: asked once, whoever writes the second down, and not where the page says that it is other money.
      const asked = await press(p, { ...part, returnOf: recorded(second) });
      expect([asked.status, asked.body.code, PaymentChecksSchema.parse(asked.body.details).checks.map(({ key }) => key)]).toEqual([409, "PAYMENT_CHECK", [sameAgainKey(one)]]);
      expect((await press(p, { ...part, returnOf: recorded(second), confirmed: [sameAgainKey(one)] })).status).toBe(201);
      const view = await team(p);
      expect(view.payments.flatMap(({ returnOf, amountMinor, paidOn, takenBack }) => (returnOf === undefined || takenBack !== null ? [] : [[returnOf.id, amountMinor, paidOn]])).sort())
        .toEqual([[first, 25_000, today()], [second, 25_000, today()]].sort());
      expect([view.heldMinor, view.returnable?.map(({ id, leftMinor }) => [id, leftMinor]).sort()]).toEqual([20_000, [[first, 5_000], [second, 15_000]].sort()]);
    });

    it("is asked about while it can have been of more than one, and left alone where there was one", async () => {
      const p = await bench.place();
      const first = await bench.record(p, null, 50_000);
      const back = (await bench.must(press(p, {}))).payment.id;
      expect((await team(p)).payments.find(({ id }) => id === back)?.couldBe).toBeUndefined();
      const second = await bench.record(p, null, 30_000);
      const view = await team(p);
      expect(view.payments.find(({ id }) => id === back)?.couldBe?.map(({ id, leftMinor }) => [id, leftMinor])).toEqual([[second, 30_000], [first, 50_000]]);
      expect(view.payments.filter(({ couldBe }) => couldBe !== undefined)).toHaveLength(1);
    });

    it("is written again with the payment a colleague says it was, in one press, with its words, its way and its day", async () => {
      const p = await bench.place();
      const [first, second] = [await bench.record(p, null, 50_000), await bench.record(p, null, 30_000)];
      const on = addRotaDays(today(), -2);
      const back = (await bench.must(press(p, { paidOn: on, method: "cheque", reference: "CHQ 7", note: "Posted to them." }))).payment.id;
      const [sums, client] = [await team(p), await theirs(p)];
      const manager = await addColleague(bench.pool, p.venueId, "manager", "Said Later");
      const key = randomUUID();
      const written = await which(p, back, recorded(second), key, manager.headers);
      expect(written.status).toBe(201);
      const anew = written.body.data?.payment;
      expect(anew).toMatchObject({
        direction: "given_back", amountMinor: 20_000, method: "cheque", paidOn: on, reference: "CHQ 7", note: "Posted to them.", recordedBy: "Said Later", takenBack: null,
        returnOf: recorded(second),
      });
      const view = await team(p);
      expect([view.receivedMinor, view.givenBackMinor, view.heldMinor]).toEqual([sums.receivedMinor, sums.givenBackMinor, sums.heldMinor]);
      expect(view.payments.find(({ id }) => id === back)?.takenBack).toMatchObject({ reason: "other", note: "Written again, with the payment that it was.", by: "Said Later" });
      expect(view.payments.every(({ couldBe }) => couldBe === undefined)).toBe(true);
      expect(view.returnable?.map(({ id, leftMinor }) => [id, leftMinor])).toEqual([[second, 10_000], [first, 50_000]]);
      // To the client nothing was corrected, and nothing moved.
      expect(await theirs(p)).toEqual(client);
      // The same press again writes nothing; the key for another answer, or another press, is refused.
      const again = await which(p, back, recorded(second), key, manager.headers);
      expect([again.status, again.replay, again.body.data?.payment.id]).toEqual([200, "true", anew?.id]);
      expect((await which(p, back, recorded(first), key, manager.headers)).body.code).toBe("IDEMPOTENCY_KEY_REUSED");
      expect((await which(p, back, recorded(second), key)).body.code).toBe("IDEMPOTENCY_KEY_REUSED");
      expect((await which(p, back, recorded(first))).body.code).toBe("PAYMENT_ALREADY_TAKEN_BACK");
      expect((await which(p, anew?.id ?? "", recorded(first))).body.code).toBe("PAYMENT_CHANGED");
      expect(await rows(p)).toBe(5);
    });

    it("counts as money of the card payment once that is said, and leaves the venue's own sums", async () => {
      const p = await bench.place();
      const { requestId, card } = await paidByCard(p);
      // Written down beside the card payment, before money could be said to be of it.
      await bench.pool.query(
        `INSERT INTO payments (venue_id, proposal_id, kind, amount_minor, currency, method, paid_on, deposit_request_id, idempotency_key, recorded_by)
         VALUES ($1, $2, 'received', 30000, 'GBP', 'cash', $3, $4, gen_random_uuid(), gen_random_uuid())`, [p.venueId, p.proposalId, today(), requestId]);
      const back = (await bench.must(press(p, { depositRequestId: requestId, amountMinor: 10_000 }))).payment.id;
      expect(await team(p)).toMatchObject({ heldMinor: 20_000, payments: [{ couldBe: [{ kind: "recorded" }, { kind: "card" }] }, {}] });
      expect((await which(p, back, card)).status).toBe(201);
      const view = await team(p);
      expect(view).toMatchObject({ heldMinor: 30_000, givenBackMinor: 0, cardReturns: [{ amountMinor: 10_000, returnOf: { kind: "card" } }] });
      expect(view.payments.map(({ id, takenBack }) => [id === back, takenBack !== null])).toContainEqual([true, true]);
      expect((await deposit(p))?.payments[0]).toMatchObject({ state: "partially_refunded", amountRefundedMinor: 10_000 });
      expect((await theirs(p)).cardReturns).toHaveLength(1);
    });

    it("offers no payment that has not room for the whole of it, and none where it was more than any", async () => {
      const p = await bench.place();
      const [first, second] = [await bench.record(p, null, 50_000), await bench.record(p, null, 30_000)];
      const [more, some] = [(await bench.must(press(p, { amountMinor: 45_000 }))).payment.id, (await bench.must(press(p, { amountMinor: 30_000, method: "cash" }))).payment.id];
      const could = async (id: string) => (await team(p)).payments.find((one) => one.id === id)?.couldBe?.map((one) => one.id);
      expect([await could(more), await could(some)]).toEqual([[first], [second, first]]);
      expect((await which(p, more, recorded(second))).body.code).toBe("PAYMENT_CHANGED");
      expect((await which(p, more, recorded(first))).status).toBe(201);
      expect(await could(some)).toEqual([second]);
      expect((await which(p, some, recorded(first))).body.code).toBe("PAYMENT_CHANGED");
      expect((await which(p, some, recorded(second))).status).toBe(201);
    });

    it("is said once, where two colleagues say two things in the same moment", async () => {
      const p = await bench.place();
      const [first, second] = [await bench.record(p, null, 50_000), await bench.record(p, null, 30_000)];
      const back = (await bench.must(press(p, {}))).payment.id;
      const both = await Promise.all([which(p, back, recorded(first)), which(p, back, recorded(second), randomUUID(), p.manager)]);
      expect(both.map(({ status }) => status).sort()).toEqual([201, 409]);
      expect(both.find(({ status }) => status === 409)?.body.code).toBe("PAYMENT_ALREADY_TAKEN_BACK");
      expect(await rows(p)).toBe(5);
    });

    it("is said by the venue's own commercial team alone, of money given back, and with a key", async () => {
      const p = await bench.place();
      const [first] = [await bench.record(p, null, 50_000), await bench.record(p, null, 30_000)];
      const back = (await bench.must(press(p, {}))).payment.id;
      expect((await which(p, back, recorded(first), randomUUID(), p.hallkeeper)).status).toBe(403);
      expect((await which(p, back, recorded(first), randomUUID(), p.otherStaff)).status).toBe(403);
      expect((await which(p, back, recorded(first), randomUUID(), {})).status).toBe(401);
      expect((await which(p, back, recorded(first), "not a key")).status).toBe(400);
      expect((await bench.call("POST", `/proposals/${p.proposalId}/payments/${back}/which`, { ...p.staff, "idempotency-key": randomUUID() }, { returnOf: recorded(first), amountMinor: 1 })).status).toBe(400);
      expect((await which(p, first, recorded(first))).status).toBe(404);
      expect((await which(p, NOBODY, recorded(first))).status).toBe(404);
      expect(await rows(p)).toBe(3);
    });
  });
});
