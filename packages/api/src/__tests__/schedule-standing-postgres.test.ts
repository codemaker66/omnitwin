import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  addRotaDays, proposalVersionPayloadDigest, rotaLocalDate, scheduleOf,
  type ClientPayments, type ConfirmBasis, type DeskDeposit, type PaymentChecks, type PaymentWritten, type ProposalPayments, type ProposalVersionPayload, type Schedule, type ScheduleDue,
} from "@omnitwin/types";
import { PRICE } from "./helpers/agreed-payments.js";
import { ALL_THREE, ConfirmRuleBench, HOLD_DAY, type Place } from "./helpers/confirm-rule-db.js";
import { paymentsTestUrl } from "./helpers/payments-db.js";

// ---------------------------------------------------------------------------
// The payments that an accepted version agrees, beside what is on record,
// through the real routes on migrated PostgreSQL. The desk's row and its count,
// the venue's rule for confirming, the money panel and the client's page are
// each asked, and are of one mind. A proposal that agrees none is answered to
// the byte as before.
// ---------------------------------------------------------------------------

process.env["NODE_ENV"] = "test";

const DEPOSIT_ALONE = { ...ALL_THREE, needsAccepted: false, needsSigned: false };
const LONDON = "Europe/London";
const today = (): string => rotaLocalDate(Date.now(), LONDON);

/** A quarter first, half sixty days before the event and the rest a fortnight before it: 11 March and 26 April, for the day of the holds. */
function threeFor(eventDate: string | null, first: ScheduleDue = { on: "acceptance" }): Schedule {
  const made = scheduleOf([
    { share: { of: "percent", basisPoints: 2_500 }, due: first },
    { share: { of: "percent", basisPoints: 5_000 }, due: { on: "before_event", days: 60 } },
    { share: { of: "rest" }, due: { on: "before_event", days: 14 } },
  ], PRICE.totalMinor, eventDate, "2026-12-01");
  if (!made.ok) throw new Error(made.refusal);
  return { parts: made.parts };
}
const AFTERWARDS: Schedule = { parts: [{ share: { of: "rest" }, due: { on: "after_event", days: 14 }, amountMinor: PRICE.totalMinor, dueOn: "2031-05-24" }] };

describe.skipIf(paymentsTestUrl === undefined)("agreed payments beside what is on record, on migrated PostgreSQL", () => {
  let bench: ConfirmRuleBench;
  beforeAll(async () => { bench = await ConfirmRuleBench.open("schedule_standing"); }, 180_000);
  afterAll(async () => { await bench?.close(); });
  afterEach(() => { vi.useRealTimers(); });

  /** Only the server's clock moves; what the database stamps keeps its own. */
  const at = (instant: string): void => { vi.useFakeTimers({ toFake: ["Date"], now: new Date(instant) }); };
  const sql = (text: string, values: readonly unknown[]): Promise<unknown> => bench.pool.query(text, [...values]);

  async function store(p: Place, version: number, payload: ProposalVersionPayload): Promise<void> {
    await sql(`INSERT INTO proposal_versions (proposal_id, version, payload, source_hash) VALUES ($1, $2, $3, $4)
      ON CONFLICT (proposal_id, version) DO UPDATE SET payload = excluded.payload, source_hash = excluded.source_hash`, [p.proposalId, version, JSON.stringify(payload), proposalVersionPayloadDigest(payload)]);
  }
  const eventDay = (p: Place, day: string | null): Promise<unknown> => sql("UPDATE enquiries SET preferred_date = $2 WHERE id = $1", [p.enquiryId, day]);

  /** A proposal accepted by its client on their link, with these payments; null for none. */
  async function agreed(schedule: Schedule | null = threeFor(HOLD_DAY), eventDate: string | null = HOLD_DAY): Promise<Place> {
    const p = await bench.place({ status: "sent", quote: PRICE, eventDate });
    if (schedule !== null) await store(p, 1, { ...p.payload, schedule });
    await eventDay(p, eventDate);
    await bench.must(bench.call("POST", `/proposal-share/${p.token}/approve`, {}, { version: 1, authorName: "Ada Client", ...(schedule === null ? {} : { scheduleShown: true }) }));
    return p;
  }

  const listed = async (p: Place): Promise<{ readonly deposit: DeskDeposit | null | undefined; readonly toCome: number }> => {
    const res = await bench.server.inject({ method: "GET", url: "/proposals/desk", headers: p.staff });
    const body = res.json<{ data: readonly { id: string; deposit: DeskDeposit | null }[]; depositsToCome: number }>();
    return { deposit: body.data.find(({ id }) => id === p.proposalId)?.deposit, toCome: body.depositsToCome };
  };
  const panel = (p: Place): Promise<ProposalPayments> => bench.must(bench.call("GET", `/proposals/${p.proposalId}/payments`, p.staff));
  const theirs = (p: Place): Promise<ClientPayments> => bench.must(bench.call("GET", `/proposal-share/${p.token}/payments`));
  const takeBack = (p: Place, paymentId: string): Promise<PaymentWritten> =>
    bench.must(bench.call("POST", `/proposals/${p.proposalId}/payments/${paymentId}/reversal`, { ...p.staff, "idempotency-key": randomUUID() }, { reason: "wrong_amount" }));
  const write = (p: Place, over: Record<string, unknown>) => bench.call<PaymentWritten>("POST", `/proposals/${p.proposalId}/payments`, { ...p.staff, "idempotency-key": randomUUID() }, {
    direction: "received", amountMinor: 50_000, method: "bank_transfer", paidOn: today(), depositRequestId: null, reference: null, note: null, ...over,
  });
  /** What all five say of the deposit: the row, how many are to come, the rule, the panel and the client's page. */
  async function said(p: Place, bookingId: string): Promise<readonly unknown[]> {
    const [row, readiness, team, client] = [await listed(p), await bench.readiness(p, bookingId), await panel(p), await theirs(p)];
    return [row.deposit?.state, row.toCome, readiness.basis.deposit.state, team.schedule?.parts[0]?.state, client.schedule?.parts[0]?.state];
  }
  const NOT_YET = ["requested", 1, "missing", "due", "due"];
  const THERE = ["paid", 0, "met", "paid", "paid"];

  describe("the deposit is its first part", () => {
    it.each([[322_244, NOT_YET], [322_245, THERE], [322_246, THERE]] as const)("with %i pence on record the row, its count, the rule, the panel and the client's page say the same", async (amountMinor, expected) => {
      const p = await agreed();
      await bench.setRule(p, DEPOSIT_ALONE);
      const booking = await bench.hold(p);
      expect(await said(p, booking.id)).toEqual(NOT_YET);
      const payment = await bench.record(p, null, amountMinor);
      expect(await said(p, booking.id)).toEqual(expected);
      expect((await bench.confirm(p, booking.id)).status).toBe(expected === THERE ? 200 : 409);
      if (expected === THERE) return;
      await takeBack(p, payment);
      expect(await said(p, booking.id)).toEqual(NOT_YET);
    });

    it("is said whole: what the row, the panel and the client's page answer, and the press that wrote a payment down", async () => {
      const p = await agreed();
      const yes = today();
      const written = await write(p, { amountMinor: 500_000, reference: "FT 0099", note: "Rang to say it is on its way." });
      const part = (name: string, amountMinor: number, heldMinor: number, on: string, days: number | null, dueOn: string, state: string) =>
        ({ name, amountMinor, heldMinor, on, days, dueOn, dayKept: true, state });
      const forClient = {
        version: 1, today: yes, totalMinor: 1_288_980, heldMinor: 500_000, overMinor: 0, goingAhead: true, recordedByVenue: false,
        parts: [
          part("Deposit", 322_245, 322_245, "acceptance", null, yes, "paid"),
          part("Second payment", 644_490, 177_755, "before_event", 60, "2031-03-11", "later"),
          part("Balance", 322_245, 0, "before_event", 14, "2031-04-26", "later"),
        ],
      };
      const schedule = { ...forClient, agreedForDay: HOLD_DAY, eventDay: HOLD_DAY, depositFirst: true };
      expect(written.body.data).toMatchObject({ payment: { amountMinor: 500_000 }, schedule });
      expect(await panel(p)).toMatchObject({ schedule, heldMinor: 500_000, payments: [{ reference: "FT 0099" }] });
      const client = await bench.call<ClientPayments>("GET", `/proposal-share/${p.token}/payments`);
      expect(client.body.data).toEqual({
        currency: "GBP", receivedMinor: 500_000, givenBackMinor: 0, schedule: forClient,
        payments: [{ direction: "received", amountMinor: 500_000, currency: "GBP", method: "bank_transfer", paidOn: yes, depositRequestId: null, correctedOn: null }],
      });
      expect(client.text).not.toMatch(/FT 0099|Rang to say|Fixture staff|agreedForDay|eventDay|depositFirst/u);
      const [first] = forClient.parts;
      expect(await listed(p)).toEqual({
        deposit: { state: "paid", amountMinor: 322_245, heldMinor: 322_245, currency: "GBP", toCome: false, first: { ...first, today: yes } }, toCome: 0,
      });
      // Taken back, the press says it too.
      expect((await takeBack(p, written.body.data?.payment.id ?? "")).schedule).toMatchObject({ heldMinor: 0, parts: [{ heldMinor: 0, state: "due" }, { heldMinor: 0 }, {}] });
      expect((await bench.call("GET", `/proposals/${p.proposalId}/payments`, p.otherStaff)).text).not.toContain("322245");
    });

    it("comes to it from a request for another sum and what is written down beside it, and from one withdrawn that was paid all the same", async () => {
      const p = await agreed();
      await bench.setRule(p, DEPOSIT_ALONE);
      const booking = await bench.hold(p);
      const request = await bench.askDeposit(p, 100_000);
      await bench.payByCard(p, request, 100_000);
      expect((await listed(p)).deposit).toMatchObject({ state: "requested", amountMinor: 322_245, heldMinor: 100_000, toCome: true });
      expect((await bench.readiness(p, booking.id)).basis.deposit).toMatchObject({ state: "missing", requestId: request, stands: "requested", amountMinor: 322_245, onRecordMinor: 100_000 });
      expect((await bench.confirm(p, booking.id)).body.error).toMatch(/^Not confirmed: £2,222\.45 of the agreed deposit of £3,222\.45 is not received\./u);
      await sql("UPDATE proposal_deposit_requests SET cancelled_at = now() WHERE id = $1", [request]);
      expect((await panel(p)).schedule?.heldMinor).toBe(100_000);
      await bench.record(p, null, 222_245);
      expect(await said(p, booking.id)).toEqual(THERE);
      expect((await bench.readiness(p, booking.id)).basis.deposit).toMatchObject({ cameBy: "card", amountMinor: 322_245, onRecordMinor: 322_245 });
      expect(await theirs(p)).toMatchObject({ receivedMinor: 222_245, schedule: { heldMinor: 322_245 } });
    });

    it("leaves a bank payment on its way on the row, for the sum that is on its way", async () => {
      const p = await agreed();
      const request = await bench.askDeposit(p, 100_000);
      await sql(`INSERT INTO deposit_payments (venue_id, deposit_request_id, stripe_checkout_session_id, checkout_url, session_expires_at, amount_minor, currency, processing_at)
        VALUES ($1, $2, $3, 'https://pay.test', now(), 100000, 'GBP', now())`, [p.venueId, request, `cs_${randomUUID()}`]);
      expect(await listed(p)).toMatchObject({ deposit: { state: "processing", amountMinor: 100_000, heldMinor: 0, currency: "GBP", toCome: true, first: { amountMinor: 322_245 } }, toCome: 1 });
    });

    it("is asked about as more than was accepted with the card's money counted", async () => {
      const p = await agreed();
      await bench.payByCard(p, await bench.askDeposit(p, 322_245), 322_245);
      const asked = await write(p, { amountMinor: 966_736 });
      expect(asked.status).toBe(409);
      expect((asked.body.details as PaymentChecks).checks).toMatchObject([{ kind: "over_total", acceptedTotalMinor: 1_288_980, heldMinor: 1_288_981 }]);
      expect((await write(p, { amountMinor: 966_735 })).status).toBe(201);
    });

    it("is not counted a second time without a word, where a colleague writes the card's money down for something else", async () => {
      const p = await agreed();
      await bench.payByCard(p, await bench.askDeposit(p, 322_245), 322_245);
      const asked = await write(p, { amountMinor: 322_245 });
      expect(asked.status).toBe(409);
      expect((asked.body.details as PaymentChecks).checks).toMatchObject([{ kind: "paid_by_card", paidMinor: 322_245, heldMinor: 322_245, paidOn: today() }]);
      expect((await panel(p)).schedule?.heldMinor).toBe(322_245);
      expect((await write(p, { amountMinor: 322_245, confirmed: (asked.body.details as PaymentChecks).checks.map(({ key }) => key) })).status).toBe(201);
      expect((await panel(p)).schedule?.heldMinor).toBe(644_490);
    });
  });

  describe("the rule for confirming", () => {
    const deposit = async (p: Place, bookingId: string, headers = p.staff): Promise<ConfirmBasis["deposit"]> => (await bench.readiness(p, bookingId, headers)).basis.deposit;

    it("names the sum to whoever may see it, and to nobody else", async () => {
      const p = await agreed();
      await bench.setRule(p, DEPOSIT_ALONE);
      const booking = await bench.hold(p);
      expect((await bench.confirm(p, booking.id)).body.error).toBe("Not confirmed: the agreed deposit of £3,222.45 is not received. This venue confirms a booking once its deposit is received. Open the booking in the Diary to see what is on record.");
      expect(await deposit(p, booking.id)).toEqual({ state: "missing", requestId: null, stands: "requested", cameBy: null, amountMinor: 322_245, onRecordMinor: 0, currency: "GBP", agreed: true });
      expect(await deposit(p, booking.id, p.hallkeeper)).toEqual({ state: "missing", requestId: null, stands: "requested", cameBy: null, amountMinor: null, onRecordMinor: null, currency: null, agreed: true });
    });

    it("lets one deposit stand under one of two dates, with no request, and with one that was made between them", async () => {
      const p = await agreed(threeFor(null), null);
      await bench.setRule(p, DEPOSIT_ALONE);
      const first = await bench.hold(p);
      await bench.record(p, null, 322_245);
      expect((await bench.confirm(p, first.id)).status).toBe(200);
      expect((await bench.readiness(p, first.id)).confirmations).toMatchObject([{ exception: false, basis: { deposit: { state: "met", requestId: null, agreed: true, onRecordMinor: 322_245 } } }]);
      await bench.must(bench.call("PATCH", `/bookings/${first.id}`, p.staff, { startsAt: "2031-05-24T12:00:00.000Z", endsAt: "2031-05-24T20:00:00.000Z" }));
      // The version is for the 10th from here on, and another booking stands on it.
      await store(p, 1, { ...p.payload, facts: { guestCount: null, occasion: null, roomName: null, roomSlug: null, ...p.payload.facts, eventDate: HOLD_DAY }, schedule: threeFor(HOLD_DAY) });
      const second = await bench.hold(p);
      const elsewhere = /^Not confirmed: the deposit on record is for Saturday 24 May 2031\./u;
      expect((await bench.confirm(p, second.id)).body.error).toMatch(elsewhere);
      await bench.askDeposit(p, 100_000);
      expect((await bench.confirm(p, second.id)).body.error).toMatch(elsewhere);
      await bench.must(bench.call("POST", `/bookings/${first.id}/transition`, p.admin, { toState: "cancelled" }));
      expect((await bench.confirm(p, second.id)).status).toBe(200);
    });

    it("finds none where the first payment is due after the event, whatever is held, says why, and takes a reason", async () => {
      const p = await agreed(AFTERWARDS);
      await bench.setRule(p, { ...DEPOSIT_ALONE, allowsException: true });
      const booking = await bench.hold(p);
      expect(await listed(p)).toEqual({ deposit: { state: "not_asked", amountMinor: null, heldMinor: 0, currency: "GBP", toCome: false, noneAgreed: true }, toCome: 0 });
      await bench.record(p, null, 50_000);
      expect((await listed(p)).deposit).toMatchObject({ heldMinor: 50_000, toCome: false, noneAgreed: true });
      expect((await bench.confirm(p, booking.id)).body.error).toMatch(/^Not confirmed: no payment is agreed before the event\. /u);
      expect((await bench.confirm(p, booking.id, { exceptionReason: "They pay by invoice, as agreed." }, p.admin)).status).toBe(200);
    });

    it("goes by it once the proposal is filed too, while nothing else speaks of payments then", async () => {
      const p = await agreed();
      await bench.setRule(p, DEPOSIT_ALONE);
      const booking = await bench.hold(p);
      await bench.record(p, null, 50_000);
      await sql("UPDATE proposals SET status = 'archived' WHERE id = $1", [p.proposalId]);
      await sql("INSERT INTO proposal_status_history (proposal_id, from_status, to_status, created_at) VALUES ($1, 'accepted', 'archived', now() + interval '1 second')", [p.proposalId]);
      expect(await deposit(p, booking.id)).toMatchObject({ state: "missing", amountMinor: 322_245, onRecordMinor: 50_000, agreed: true });
      expect([(await panel(p)).schedule, (await theirs(p)).schedule]).toEqual([undefined, undefined]);
      expect(await panel(p)).toMatchObject({ open: true, heldMinor: 50_000 });
    });
  });

  describe("the rule for confirming, once an accepted proposal is open again", () => {
    /** So much of a hundred on acceptance, and the rest a fortnight before. */
    const firstOf = (basisPoints: number): Schedule => {
      const made = scheduleOf([{ share: { of: "percent", basisPoints }, due: { on: "acceptance" } }, { share: { of: "rest" }, due: { on: "before_event", days: 14 } }], PRICE.totalMinor, HOLD_DAY, "2026-12-01");
      if (!made.ok) throw new Error(made.refusal);
      return { parts: made.parts };
    };
    const QUARTER = firstOf(2_500);
    const HALF = firstOf(5_000);
    const TENTH = firstOf(1_000);
    const ALL_AT_ONCE: Schedule = { parts: [{ share: { of: "rest" }, due: { on: "acceptance" }, amountMinor: PRICE.totalMinor, dueOn: null }] };

    const facts = (p: Place, eventDate: string): NonNullable<ProposalVersionPayload["facts"]> => ({ guestCount: null, occasion: null, roomName: null, roomSlug: null, ...p.payload.facts, eventDate });
    /** A colleague saves the next version. By hand, because the route takes no agreed payments yet. */
    const save = async (p: Place, version: number, schedule: Schedule | null, eventDate: string = HOLD_DAY): Promise<void> => {
      await store(p, version, { ...p.payload, facts: facts(p, eventDate), ...(schedule === null ? {} : { schedule }) });
      await sql("UPDATE proposals SET current_version = $2 WHERE id = $1", [p.proposalId, version]);
    };
    const send = (p: Place): Promise<unknown> => bench.move(p, "sent", p.staff);
    const reopen = (p: Place): Promise<unknown> => bench.move(p, "changes_requested");
    const approve = (p: Place, version: number, schedule: Schedule | null): Promise<unknown> =>
      bench.must(bench.call("POST", `/proposal-share/${p.token}/approve`, {}, { version, authorName: "Ada Client", ...(schedule === null ? {} : { scheduleShown: true }) }));
    /** The client has asked for changes, and is sent this one instead. */
    const sendInstead = async (p: Place, version: number, schedule: Schedule | null, eventDate: string = HOLD_DAY): Promise<void> => {
      await save(p, version, schedule, eventDate);
      await send(p);
    };
    /** With the client, who has not answered. */
    async function sent(schedule: Schedule | null): Promise<Place> {
      const p = await bench.place({ status: "sent", quote: PRICE, eventDate: HOLD_DAY });
      await eventDay(p, HOLD_DAY);
      await save(p, 1, schedule);
      return p;
    }
    /** Money that is there though the venue could not have written it down: the proposal is not accepted now, or never was. */
    const putThere = (p: Place, amountMinor: number): Promise<unknown> => sql(
      `INSERT INTO payments (venue_id, proposal_id, kind, amount_minor, currency, method, paid_on, idempotency_key, recorded_by)
       VALUES ($1, $2, 'received', $3, 'GBP', 'bank_transfer', $4, $5, $6)`, [p.venueId, p.proposalId, amountMinor, today(), randomUUID(), p.ids.staff]);
    const deposit = async (p: Place, bookingId: string): Promise<ConfirmBasis["deposit"]> => (await bench.readiness(p, bookingId)).basis.deposit;
    const refused = async (p: Place, bookingId: string, words: RegExp): Promise<void> => {
      const answer = await bench.confirm(p, bookingId);
      expect([answer.status, answer.body.error]).toEqual([409, expect.stringMatching(words)]);
    };
    const confirmed = async (p: Place, bookingId: string): Promise<void> => {
      const answer = await bench.confirm(p, bookingId);
      expect([answer.status, answer.body.error]).toEqual([200, undefined]);
    };

    it("asks for the deposit they agreed, all of it, also while a smaller one is with them, and no page lists payments for it", async () => {
      const p = await agreed();
      await bench.setRule(p, DEPOSIT_ALONE);
      const booking = await bench.hold(p);
      await bench.record(p, null, 322_244);
      await reopen(p);
      await refused(p, booking.id, /^Not confirmed: £0\.01 of the agreed deposit of £3,222\.45 is not received\. /u);
      for (const [version, schedule] of [[2, TENTH], [3, AFTERWARDS], [4, null]] as const) {
        await sendInstead(p, version, schedule);
        await refused(p, booking.id, /^Not confirmed: £0\.01 of the agreed deposit of £3,222\.45 is not received\. /u);
        await reopen(p);
      }
      expect(await deposit(p, booking.id)).toMatchObject({ state: "missing", agreed: true, amountMinor: 322_245, onRecordMinor: 322_244 });
      expect((await bench.readiness(p, booking.id, p.hallkeeper)).basis.deposit).toMatchObject({ state: "missing", agreed: true, amountMinor: null, onRecordMinor: null });
      expect([(await panel(p)).schedule, (await listed(p)).deposit]).toEqual([undefined, null]);
      expect((await bench.call("GET", `/proposal-share/${p.token}/payments`)).status).toBe(404);
      await putThere(p, 1);
      await confirmed(p, booking.id);
      expect((await bench.readiness(p, booking.id)).confirmations).toMatchObject([{ exception: false, basis: { deposit: { state: "met", agreed: true, onRecordMinor: 322_245 } } }]);
    });

    /** Each stands accepted at the end, whatever came before it. */
    const HISTORIES: readonly (readonly [string, () => Promise<Place>, number, Schedule | null])[] = [
      ["bargained down from a half before they said yes", async () => {
        const p = await sent(HALF);
        await reopen(p);
        await sendInstead(p, 2, QUARTER);
        await approve(p, 2, QUARTER);
        return p;
      }, 322_245, null],
      ["with a half sent since, which nobody has accepted", async () => {
        const p = await sent(TENTH);
        await approve(p, 1, TENTH);
        return p;
      }, 128_898, HALF],
      ["with all of it at once in a version that was put right before anybody sent it", async () => {
        const p = await sent(ALL_AT_ONCE);
        await sql("UPDATE proposals SET status = 'draft', sent_version = NULL, sent_at = NULL WHERE id = $1", [p.proposalId]);
        await sendInstead(p, 2, QUARTER);
        await approve(p, 2, QUARTER);
        return p;
      }, 322_245, null],
      ["with a smaller one agreed at a second yes, and the agreement signed at the first", async () => {
        const p = await sent(QUARTER);
        await approve(p, 1, QUARTER);
        await bench.sign(p);
        await reopen(p);
        await sendInstead(p, 2, TENTH);
        await approve(p, 2, TENTH);
        return p;
      }, 128_898, HALF],
      ["with no payments in the one they accepted, and a quarter in one before it", async () => {
        const p = await sent(QUARTER);
        await reopen(p);
        await sendInstead(p, 2, null);
        await approve(p, 2, null);
        return p;
      }, 10_000, null],
    ];
    it.each(HISTORIES)("confirms one whose deposit is there, %s", async (_history, accepted, amountMinor, since) => {
      const p = await accepted();
      await bench.setRule(p, DEPOSIT_ALONE);
      const booking = await bench.hold(p);
      await bench.record(p, null, amountMinor);
      const whileAccepted = await deposit(p, booking.id);
      expect(whileAccepted).toMatchObject({ state: "met", onRecordMinor: amountMinor });
      await reopen(p);
      expect(await deposit(p, booking.id)).toEqual(whileAccepted);
      if (since !== null) await sendInstead(p, 3, since);
      expect(await deposit(p, booking.id)).toEqual(whileAccepted);
      await confirmed(p, booking.id);
    });

    it("finds none where what they accepted is due after the event alone, whatever is held and whatever was sent since, and takes a reason", async () => {
      const p = await agreed(AFTERWARDS);
      await bench.setRule(p, { ...DEPOSIT_ALONE, allowsException: true });
      const booking = await bench.hold(p);
      await bench.record(p, null, 100);
      const whileAccepted = await deposit(p, booking.id);
      expect(whileAccepted).toMatchObject({ state: "missing", noneAgreed: true, onRecordMinor: 100 });
      await reopen(p);
      for (const [version, schedule] of [[2, AFTERWARDS], [3, QUARTER], [4, null]] as const) {
        await sendInstead(p, version, schedule);
        expect(await deposit(p, booking.id)).toEqual(whileAccepted);
        await refused(p, booking.id, /^Not confirmed: no payment is agreed before the event\. /u);
        await reopen(p);
      }
      expect((await bench.confirm(p, booking.id, { exceptionReason: "They pay by invoice, as agreed." }, p.admin)).status).toBe(200);
    });

    it("answers as before where what they accepted agrees no payments, whatever was sent since, and where they never accepted", async () => {
      const p = await agreed(null);
      await bench.setRule(p, DEPOSIT_ALONE);
      const booking = await bench.hold(p);
      await bench.record(p, null, 100);
      await reopen(p);
      await sendInstead(p, 2, QUARTER);
      expect(await deposit(p, booking.id)).toEqual({ state: "met", requestId: null, stands: "not_asked", cameBy: "written_down", amountMinor: null, onRecordMinor: 100, currency: "GBP" });
      await confirmed(p, booking.id);
      const never = await sent(QUARTER);
      await bench.setRule(never, DEPOSIT_ALONE);
      const waiting = await bench.hold(never);
      await refused(never, waiting.id, /^Not confirmed: the deposit is not received\. /u);
      // Nor where nothing says when it was sent, as of one from before that was kept.
      await sql("DELETE FROM proposal_share_tokens WHERE proposal_id = $1", [never.proposalId]);
      await refused(never, waiting.id, /^Not confirmed: the deposit is not received\. /u);
      await putThere(never, 100);
      await confirmed(never, waiting.id);
    });

    it("counts it for the date they accepted, and not for one that they have only been sent", async () => {
      const p = await agreed();
      await bench.setRule(p, DEPOSIT_ALONE);
      const first = await bench.hold(p);
      await bench.record(p, null, 322_244);
      await reopen(p);
      await sendInstead(p, 2, QUARTER, "2031-06-14");
      const second = await bench.hold(p, { startsAt: "2031-06-14T12:00:00.000Z", endsAt: "2031-06-14T20:00:00.000Z" });
      await refused(p, first.id, /^Not confirmed: £0\.01 of the agreed deposit of £3,222\.45 is not received\. /u);
      await putThere(p, 1);
      await refused(p, second.id, /^Not confirmed: the deposit on record is for Saturday 10 May 2031\. /u);
      await confirmed(p, first.id);
      await refused(p, second.id, /^Not confirmed: the deposit on record is for Saturday 10 May 2031\. /u);
    });

    it("takes no money for a deposit that this release cannot read", async () => {
      const p = await agreed();
      await bench.setRule(p, DEPOSIT_ALONE);
      const booking = await bench.hold(p);
      await bench.record(p, null, 500_000);
      await reopen(p);
      await sql("UPDATE proposal_versions SET payload = jsonb_set(payload, '{schedule,parts,1,due}', '{\"on\":\"each_month\"}') WHERE proposal_id = $1", [p.proposalId]);
      await refused(p, booking.id, /^Not confirmed: the deposit is not received\. /u);
      await sendInstead(p, 2, TENTH);
      await refused(p, booking.id, /^Not confirmed: the deposit is not received\. /u);
    });

    describe("which version it was that they accepted", () => {
      /** Open again, with a tenth sent since: what the rule then asks for tells which one was accepted. */
      const asksFor = async (p: Place): Promise<number | null> => {
        await bench.setRule(p, DEPOSIT_ALONE);
        const booking = await bench.hold(p);
        await reopen(p);
        await sendInstead(p, 3, TENTH);
        return (await deposit(p, booking.id)).amountMinor;
      };
      const newLink = (p: Place): Promise<unknown> => bench.must(bench.call("POST", `/proposals/${p.proposalId}/share-token`, p.staff, {}));
      const operatorSaves = (p: Place) => bench.call<unknown>("POST", `/proposals/${p.proposalId}/versions`, p.platformAdmin, p.payload);

      it("is the one that was with them, and not one saved beside it that nobody sent", async () => {
        const p = await sent(QUARTER);
        await save(p, 2, HALF);
        await approve(p, 1, QUARTER);
        expect((await panel(p)).schedule?.version).toBe(1);
        expect(await asksFor(p)).toBe(322_245);
      });

      it("is one saved beside it once a new link has sent it, and not one that a link made since the yes sent nobody", async () => {
        const p = await sent(QUARTER);
        await save(p, 2, HALF);
        await newLink(p);
        await approve(p, 2, HALF);
        expect(await asksFor(p)).toBe(644_490);
        const other = await sent(QUARTER);
        await approve(other, 1, QUARTER);
        await save(other, 2, HALF);
        await newLink(other);
        await reopen(other);
        await bench.move(other, "accepted");
        expect((await panel(other)).schedule?.version).toBe(1);
        expect(await asksFor(other)).toBe(322_245);
      });

      /** The proposal's row held by somebody else, as `begin` starts and waits for it; `meanwhile` is what they do before they let go. */
      async function whileHeld<T>(p: Place, begin: () => Promise<T>, meanwhile: (theirs: PoolClient) => Promise<unknown>): Promise<T> {
        const theirs = await bench.pool.connect();
        try {
          await theirs.query("BEGIN");
          await theirs.query("SELECT 1 FROM proposals WHERE id = $1 FOR UPDATE", [p.proposalId]);
          const answer = begin();
          answer.catch(() => undefined);
          await vi.waitFor(async () => { expect(await bench.waiting()).toBeGreaterThan(0); }, { timeout: 10_000, interval: 20 });
          await meanwhile(theirs);
          await theirs.query("COMMIT");
          return await answer;
        } catch (error) {
          await theirs.query("ROLLBACK").catch(() => undefined);
          throw error;
        } finally {
          theirs.release();
        }
      }

      /** What somebody who holds the row saves as the second version. */
      const secondSaved = async (p: Place, theirs: PoolClient, schedule: Schedule): Promise<void> => {
        const payload = { ...p.payload, schedule };
        await theirs.query("INSERT INTO proposal_versions (proposal_id, version, payload, source_hash, created_at) VALUES ($1, 2, $2, $3, clock_timestamp())", [p.proposalId, JSON.stringify(payload), proposalVersionPayloadDigest(payload)]);
        await theirs.query("UPDATE proposals SET current_version = 2 WHERE id = $1", [p.proposalId]);
      };

      it("is not one whose save began before the send and was kept after it: a colleague's is refused, and an operator's was not sent", async () => {
        const p = await sent(QUARTER);
        await reopen(p);
        const sendHere = async (theirs: PoolClient): Promise<void> => {
          await theirs.query("UPDATE proposals SET status = 'sent', sent_version = current_version, sent_at = now() WHERE id = $1", [p.proposalId]);
          await theirs.query("INSERT INTO proposal_status_history (proposal_id, from_status, to_status, created_at) VALUES ($1, 'changes_requested', 'sent', clock_timestamp())", [p.proposalId]);
        };
        const colleague = await whileHeld(p, () => bench.call("POST", `/proposals/${p.proposalId}/versions`, p.staff, p.payload), sendHere);
        expect([colleague.status, colleague.body.code]).toEqual([422, "NOT_EDITABLE"]);
        await reopen(p);
        const operator = await whileHeld(p, () => operatorSaves(p), sendHere);
        expect(operator.status).toBe(201);
        await approve(p, 1, QUARTER);
        expect((await panel(p)).schedule?.version).toBe(1);
        expect(await asksFor(p)).toBe(322_245);
      });

      it.each([
        ["the desk's move", (p: Place) => send(p)],
        ["a new link", (p: Place) => newLink(p)],
      ] as const)("is one kept while the send of it waited, by %s", async (_way, sends) => {
        const p = await sent(QUARTER);
        await reopen(p);
        await whileHeld(p, () => sends(p), (theirs) => secondSaved(p, theirs, HALF));
        await approve(p, 2, HALF);
        expect((await panel(p)).schedule?.version).toBe(2);
        expect(await asksFor(p)).toBe(644_490);
      });

      it("is not the one that a waiting link sent after the yes and its taking back, though the press for the link came first", async () => {
        const p = await sent(QUARTER);
        await reopen(p);
        await save(p, 2, HALF);
        await whileHeld(p, () => newLink(p), async (theirs) => {
          for (const [from, to] of [["changes_requested", "accepted"], ["accepted", "changes_requested"]] as const) {
            await theirs.query("INSERT INTO proposal_status_history (proposal_id, from_status, to_status, created_at) VALUES ($1, $2, $3, clock_timestamp())", [p.proposalId, from, to]);
          }
        });
        await bench.setRule(p, DEPOSIT_ALONE);
        const booking = await bench.hold(p);
        expect((await deposit(p, booking.id)).amountMinor).toBe(322_245);
      });

      it("is the one that was sent while the yes waited, where the yes names none", async () => {
        const p = await sent(QUARTER);
        await whileHeld(p, () => bench.move(p, "accepted"), async (theirs) => {
          await secondSaved(p, theirs, HALF);
          await theirs.query("UPDATE proposals SET sent_version = 2 WHERE id = $1", [p.proposalId]);
          await theirs.query("INSERT INTO proposal_status_history (proposal_id, from_status, to_status, created_at) VALUES ($1, 'sent', 'sent', clock_timestamp())", [p.proposalId]);
        });
        expect((await panel(p)).schedule?.version).toBe(2);
        expect(await asksFor(p)).toBe(644_490);
      });
    });
  });

  describe("the days", () => {
    const states = async (p: Place): Promise<readonly unknown[]> => ((await panel(p)).schedule?.parts ?? []).map(({ dueOn, state }) => [dueOn, state]);

    it("are the venue's own: due from midnight there, in winter and in summer", async () => {
      const winter = await agreed();
      at("2031-03-10T23:59:59.000Z");
      expect((await states(winter))[1]).toEqual(["2031-03-11", "later"]);
      expect((await listed(winter)).deposit).not.toHaveProperty("dueSince");
      expect((await listed(winter)).deposit?.first).toMatchObject({ state: "due", today: "2031-03-10" });
      at("2031-03-11T00:00:00.000Z");
      expect((await states(winter))[1]).toEqual(["2031-03-11", "due"]);
      expect((await listed(winter)).deposit).toMatchObject({ dueSince: { minor: 644_490, day: "2031-03-11", sinceMinor: 644_490, today: "2031-03-11" } });
      expect((await theirs(winter)).schedule).toMatchObject({ today: "2031-03-11", parts: [{}, { state: "due" }, {}] });
      vi.useRealTimers();
      const summer = await agreed(threeFor("2031-08-30"), "2031-08-30");
      at("2031-06-30T23:00:00.000Z");
      expect((await states(summer))[1]).toEqual(["2031-07-01", "due"]);
      at("2031-06-30T22:59:59.000Z");
      expect((await states(summer))[1]).toEqual(["2031-07-01", "later"]);
    });

    it("of a first payment due by a day of its own are on the row: before it, on it and after it, as the panel and the client's page have them", async () => {
      const p = await agreed({ parts: [{ share: { of: "rest" }, due: { on: "before_event", days: 37 }, amountMinor: 1_288_980, dueOn: addRotaDays(HOLD_DAY, -37) }] });
      const day = addRotaDays(HOLD_DAY, -37);
      for (const [today, state] of [[addRotaDays(day, -1), "later"], [day, "due"], [addRotaDays(day, 1), "due"]] as const) {
        at(`${today}T12:00:00.000Z`);
        const first = { name: "Payment in full", amountMinor: 1_288_980, heldMinor: 0, on: "before_event", days: 37, dueOn: day, dayKept: true, state };
        expect((await listed(p)).deposit).toEqual({ state: "requested", amountMinor: 1_288_980, heldMinor: 0, currency: "GBP", toCome: true, first: { ...first, today } });
        for (const { schedule } of [await panel(p), await theirs(p)]) expect(schedule).toMatchObject({ today, parts: [first] });
      }
    });

    it("are said for the day that they were worked out for: of a venue in New York at half past nine in the evening, the day it is there", async () => {
      const p = await agreed();
      await sql("UPDATE venues SET timezone = 'America/New_York' WHERE id = $1", [p.venueId]);
      // Half past two in the morning of the 11th in Glasgow, and still the 10th at the venue: nothing has come due.
      at("2031-03-11T01:30:00.000Z");
      for (const { schedule } of [await panel(p), await theirs(p)]) expect(schedule).toMatchObject({ today: "2031-03-10", parts: [{}, { dueOn: "2031-03-11", state: "later" }, {}] });
      at("2031-03-12T01:30:00.000Z");
      for (const { schedule } of [await panel(p), await theirs(p)]) expect(schedule).toMatchObject({ today: "2031-03-11", parts: [{}, { dueOn: "2031-03-11", state: "due" }, {}] });
      expect((await listed(p)).deposit?.dueSince).toEqual({ minor: 644_490, day: "2031-03-11", sinceMinor: 644_490, today: "2031-03-11" });
    });

    const wentOnRecord = (p: Place, instant: string): Promise<unknown> =>
      sql("UPDATE proposal_status_history SET created_at = $2 WHERE proposal_id = $1 AND to_status = 'accepted'", [p.proposalId, instant]);

    it("count from the client's own press, on the venue's calendar, and a payment that was still to come keeps its day", async () => {
      const p = await agreed();
      await wentOnRecord(p, "2030-07-14T23:30:00Z");
      at("2031-03-20T12:00:00.000Z");
      expect(await states(p)).toEqual([["2030-07-15", "due"], ["2031-03-11", "due"], ["2031-04-26", "later"]]);
      expect((await panel(p)).schedule?.recordedByVenue).toBe(false);
    });

    it("count from the day the venue wrote an acceptance down, and not from the one it was given on, which only the rule tells", async () => {
      const p = await bench.place({ status: "sent", quote: PRICE, eventDate: HOLD_DAY });
      await store(p, 1, { ...p.payload, schedule: threeFor(HOLD_DAY) });
      await eventDay(p, HOLD_DAY);
      const { clientRecordId } = await bench.must(bench.call<{ readonly clientRecordId: string | null }>("GET", `/proposals/${p.proposalId}`, p.staff));
      await bench.must(bench.call("POST", `/proposals/${p.proposalId}/acceptance`, p.staff, { version: 1, clientRecordId, acceptedBy: "Ada Client", how: "phone", acceptedOn: "2026-12-14", note: null }));
      // Said on 1 March, written down on the 20th: the payment for the 11th is due on the 20th, the one for 26 April on its own day.
      await wentOnRecord(p, "2031-03-20T10:00:00Z");
      await sql("UPDATE proposal_status_history SET accepted_on = '2031-03-01' WHERE proposal_id = $1 AND to_status = 'accepted'", [p.proposalId]);
      await bench.record(p, null, 322_245);
      for (const day of ["2031-03-20", "2031-03-21"]) {
        at(`${day}T12:00:00.000Z`);
        expect(await states(p)).toEqual([["2031-03-20", "paid"], ["2031-03-20", "due"], ["2031-04-26", "later"]]);
        expect((await theirs(p)).schedule).toMatchObject({ recordedByVenue: true, parts: [{}, { on: "acceptance", dueOn: "2031-03-20" }, { dueOn: "2031-04-26" }] });
        expect((await listed(p)).deposit?.dueSince).toEqual({ minor: 644_490, day: "2031-03-20", sinceMinor: 644_490, today: day });
      }
      const booking = await bench.hold(p);
      expect((await bench.readiness(p, booking.id)).basis.accepted.at).toBe("2031-03-01T12:00:00.000Z");
    });

    it("of a payment accepted without one are counted from the event's, as it is now, and are never since", async () => {
      const p = await agreed(threeFor(null), null);
      await bench.record(p, null, 322_245);
      expect((await states(p)).slice(1)).toEqual([[null, "no_day"], [null, "no_day"]]);
      at("2031-03-20T12:00:00.000Z");
      await eventDay(p, HOLD_DAY);
      expect((await states(p)).slice(1)).toEqual([["2031-03-11", "due"], ["2031-04-26", "later"]]);
      expect((await panel(p)).schedule).toMatchObject({ agreedForDay: null, eventDay: HOLD_DAY, parts: [{}, { dayKept: false }, { dayKept: false }] });
      expect((await listed(p)).deposit?.dueSince).toEqual({ minor: 644_490, day: null, sinceMinor: 0, today: "2031-03-20" });
      await eventDay(p, "2031-06-10");
      expect((await states(p)).slice(1)).toEqual([["2031-04-11", "later"], ["2031-05-27", "later"]]);
    });

    it("of a payment accepted without one are never from before the acceptance, however near the event's day then is", async () => {
      const p = await agreed(threeFor(null), null);
      await wentOnRecord(p, "2031-03-20T10:00:00Z");
      await bench.record(p, null, 322_245);
      at("2031-03-24T12:00:00.000Z");
      // Sixty days before 10 May is 11 March: they had not said yes by then, and nobody had told them of a day.
      await eventDay(p, HOLD_DAY);
      for (const { schedule } of [await panel(p), await theirs(p)]) {
        expect(schedule?.parts.slice(1)).toMatchObject([
          { on: "before_event", days: 60, dueOn: "2031-03-20", dayKept: false, state: "due" }, { on: "before_event", days: 14, dueOn: "2031-04-26", dayKept: false, state: "later" },
        ]);
      }
      expect((await listed(p)).deposit?.dueSince).toEqual({ minor: 644_490, day: null, sinceMinor: 0, today: "2031-03-24" });
    });

    it("that were agreed stay as the event moves, and the office's page has both of its days", async () => {
      const p = await agreed();
      await eventDay(p, "2031-05-17");
      expect((await panel(p)).schedule).toMatchObject({ agreedForDay: HOLD_DAY, eventDay: "2031-05-17", parts: [{}, { dueOn: "2031-03-11" }, { dueOn: "2031-04-26" }] });
    });
  });

  it.each(["cancelled", "lost"])("asks for nothing on any page once the event is %s, counts none to come, and says what is held", async (status) => {
    const p = await agreed();
    await bench.record(p, null, 279_500);
    at("2031-03-20T12:00:00.000Z");
    await sql("UPDATE events SET status = $2 WHERE id = $1", [p.proposalEventId, status]);
    expect(await listed(p)).toMatchObject({ deposit: { state: "requested", amountMinor: 322_245, heldMinor: 279_500, currency: "GBP", toCome: false, first: { state: "off" } }, toCome: 0 });
    for (const { schedule } of [await panel(p), await theirs(p)]) {
      expect(schedule).toMatchObject({ goingAhead: false, heldMinor: 279_500, parts: [{ state: "off" }, { state: "off" }, { state: "off" }] });
    }
  });

  it("is the accepted version's alone: not a later one that an administrator saved, and none once the proposal is open again", async () => {
    const p = await agreed();
    await bench.record(p, null, 50_000);
    await store(p, 2, { ...p.payload, schedule: AFTERWARDS });
    await sql("UPDATE proposals SET current_version = 2 WHERE id = $1", [p.proposalId]);
    expect((await panel(p)).schedule).toMatchObject({ version: 1, parts: [{ name: "Deposit" }, {}, {}] });
    await bench.move(p, "changes_requested");
    expect(await panel(p)).toEqual(expect.not.objectContaining({ schedule: expect.anything() as unknown }));
    expect((await panel(p)).heldMinor).toBe(50_000);
    expect((await listed(p)).deposit).toBeNull();
  });

  it("answers a proposal that agrees no payments to the byte as before", async () => {
    const p = await agreed(null);
    await bench.setRule(p, DEPOSIT_ALONE);
    const booking = await bench.hold(p);
    const written = await write(p, {});
    const payment = written.body.data?.payment;
    const paidOn = today();
    const all = {
      today: paidOn, open: true, acceptedTotalMinor: 1_288_980, currency: "GBP", receivedMinor: 50_000, givenBackMinor: 0, heldMinor: 50_000, payments: [payment],
      returnable: [{ kind: "recorded", id: payment?.id, amountMinor: 50_000, method: "bank_transfer", paidOn, leftMinor: 50_000, depositRequestId: null }],
      // Nothing agreed, so the whole booking is one invoice.
      invoices: [{ part: 1, name: null, amountMinor: 1_288_980 }],
    };
    // A press answers with all of them as they stand with it: what the next reading of them says.
    expect(written.body.data).toEqual({ payment, payments: all, cardPage: "none" });
    expect((await bench.call("GET", `/proposals/${p.proposalId}/payments`, p.staff)).text).toBe(JSON.stringify({ data: all }));
    expect((await bench.call("GET", `/proposal-share/${p.token}/payments`)).text).toBe(JSON.stringify({
      data: {
        currency: "GBP", receivedMinor: 50_000, givenBackMinor: 0,
        payments: [{ direction: "received", amountMinor: 50_000, currency: "GBP", method: "bank_transfer", paidOn, depositRequestId: null, correctedOn: null }],
      },
    }));
    const row = await bench.server.inject({ method: "GET", url: "/proposals/desk", headers: p.staff });
    expect(row.body).toContain('"deposit":{"state":"not_asked","amountMinor":null,"heldMinor":50000,"currency":"GBP","toCome":false}');
    expect(row.body).not.toMatch(/noneAgreed|dueSince/u);
    const readiness = await bench.call("GET", `/bookings/${booking.id}/readiness`, p.staff);
    expect(readiness.text).toContain('"deposit":{"state":"met","requestId":null,"stands":"not_asked","cameBy":"written_down","amountMinor":null,"onRecordMinor":50000,"currency":"GBP"}');
    expect((await bench.confirm(p, booking.id)).status).toBe(200);
  });
});
