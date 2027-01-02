import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  ClientPaymentsSchema, DEPOSIT_REQUEST_STATES, addRotaDays, scheduleOf,
  type DepositRequestView, type PaymentDirection, type Schedule, type ScheduleDue, type ScheduleShare,
} from "@omnitwin/types";
import type { depositPayments, payments, proposalDepositRequests } from "../db/schema.js";
import { depositFact } from "../services/booking-readiness.js";
import { requestView } from "../services/deposits.js";
import { standingDeposit, type StandingDeposit } from "../services/desk-deposits.js";
import { lessReturns } from "../services/payments/card-payments.js";
import { movementsOf, type Recorded } from "../services/payments/recorded-payments.js";
import { heldOnProposal, standingAt, type Agreed } from "../services/schedule-standing.js";
import { THREE_PAYMENTS } from "./helpers/agreed-payments.js";

// ---------------------------------------------------------------------------
// What was agreed beside what is held, without a database: what the desk's row
// and the rule for confirming say in every state a card request can be in, and
// 20,000 made-up bookings on which the row, its count, the rule, the money
// panel and the client's page are of one mind to the penny.
// ---------------------------------------------------------------------------

type RequestRow = typeof proposalDepositRequests.$inferSelect;
type AttemptRow = typeof depositPayments.$inferSelect;
type RecordRow = typeof payments.$inferSelect;

const VENUE = randomUUID();
const PROPOSAL = randomUUID();
const AT = new Date("2027-03-03T10:00:00.000Z");
const NOW = Date.parse("2027-04-20T10:00:00.000Z");

const request = (amountMinor: number, over: Partial<RequestRow> = {}): RequestRow => ({
  id: randomUUID(), venueId: VENUE, proposalId: PROPOSAL, eventId: null, proposalVersion: 1, proposalVersionHash: "a".repeat(64), basis: "amount",
  percentBasisPoints: null, quoteTotalMinor: 1_288_980, amountMinor, currency: "GBP", requestedBy: null, createdAt: AT, cancelledAt: null, cancelledBy: null, ...over,
});
const attempt = (of: RequestRow, over: Partial<AttemptRow> = {}): AttemptRow => ({
  id: randomUUID(), venueId: VENUE, depositRequestId: of.id, stripeCheckoutSessionId: randomUUID(), stripePaymentIntentId: null, checkoutUrl: "https://pay.test",
  sessionExpiresAt: AT, livemode: false, amountMinor: of.amountMinor, currency: "GBP", amountReceivedMinor: null, currencyReceived: null, amountRefundedMinor: 0,
  paidAt: null, processingAt: null, declinedAt: null, failureMessage: null, failedAt: null, expiredAt: null, lastEventAt: null, createdAt: AT, updatedAt: AT, ...over,
});
const paidByCard = (of: RequestRow, refunded = 0): AttemptRow => attempt(of, { paidAt: AT, amountReceivedMinor: of.amountMinor, currencyReceived: "GBP", amountRefundedMinor: refunded });
const row = (amountMinor: number, over: Partial<RecordRow> = {}): RecordRow => ({
  id: randomUUID(), venueId: VENUE, proposalId: PROPOSAL, kind: "received", amountMinor, currency: "GBP", method: "bank_transfer", paidOn: "2027-03-04", depositRequestId: null,
  reference: null, note: null, wordsRemovedAt: null, reversesId: null, reversesKind: null, reason: null, returnsId: null, returnsKind: null, returnsCardId: null, idempotencyKey: randomUUID(), recordedBy: randomUUID(), recordedAt: AT, ...over,
});
const record = (amountMinor: number, depositRequestId: string | null = null, direction: PaymentDirection = "received", takenBack = false): Recorded => ({
  row: row(amountMinor, { depositRequestId, kind: direction }), direction, takenBackBy: takenBack ? row(amountMinor, { kind: "reversal", method: null, paidOn: null }) : null, anewAs: null,
});
const viewed = (requests: readonly RequestRow[], attempts: readonly AttemptRow[], records: readonly Recorded[]): readonly DepositRequestView[] =>
  requests.map((one) => requestView(one, lessReturns(attempts, records).filter(({ depositRequestId }) => depositRequestId === one.id), movementsOf(records, one.id)));

const agreedTo = (over: Partial<Agreed> = {}): Agreed => ({
  version: 1, schedule: THREE_PAYMENTS, recordedOn: "2027-03-03", recordedByVenue: false, agreedForDay: "2027-06-05", eventDay: "2027-06-05", goingAhead: true, timeZone: "Europe/London", ...over,
});
const AFTERWARDS: Schedule = { parts: [{ share: { of: "rest" }, due: { on: "after_event", days: 14 }, amountMinor: 1_288_980, dueOn: "2027-06-19" }] };

describe("what is held on a proposal", () => {
  it("counts money that Stripe and the venue both have on record once, and everything else beside it", () => {
    const asked = request(322_245);
    const held = (attempts: readonly AttemptRow[], records: readonly Recorded[]): unknown => heldOnProposal(viewed([asked], attempts, records), records);
    expect(held([paidByCard(asked)], [])).toEqual({ heldMinor: 322_245, byCardMinor: 322_245 });
    expect(held([paidByCard(asked)], [record(322_245, asked.id)])).toEqual({ heldMinor: 322_245, byCardMinor: 0 });
    expect(held([paidByCard(asked)], [record(100_000, asked.id)])).toEqual({ heldMinor: 322_245, byCardMinor: 222_245 });
    expect(held([paidByCard(asked)], [record(177_755)])).toEqual({ heldMinor: 500_000, byCardMinor: 322_245 });
    expect(held([paidByCard(asked, 22_245)], [])).toEqual({ heldMinor: 300_000, byCardMinor: 300_000 });
    expect(held([paidByCard(asked, 322_245)], [])).toEqual({ heldMinor: 0, byCardMinor: 0 });
    expect(held([], [record(50_000), record(20_000, null, "given_back"), record(9_000, null, "received", true)])).toEqual({ heldMinor: 30_000, byCardMinor: 0 });
  });

  it("counts a withdrawn request that was paid all the same, beside the one in force", () => {
    const [withdrawn, inForce] = [request(100_000, { cancelledAt: AT }), request(322_245)];
    expect(heldOnProposal(viewed([inForce, withdrawn], [paidByCard(withdrawn)], []), [])).toEqual({ heldMinor: 100_000, byCardMinor: 100_000 });
  });
});

describe("the deposit where payments were agreed", () => {
  const judged = (requests: readonly RequestRow[], attempts: readonly AttemptRow[], records: readonly Recorded[], agreed: Agreed | "unread" = agreedTo()): StandingDeposit =>
    standingDeposit(viewed(requests, attempts, records), records, agreed, NOW);
  const withNoneAgreed = (requests: readonly RequestRow[], attempts: readonly AttemptRow[], records: readonly Recorded[]): StandingDeposit =>
    standingDeposit(viewed(requests, attempts, records), records, undefined, NOW);
  const DUE = { minor: 644_490, day: "2027-04-06", sinceMinor: 644_490, today: "2027-04-20" };
  const FIRST = { name: "Deposit", amountMinor: 322_245, heldMinor: 0, on: "acceptance", days: null, dueOn: "2027-03-03", dayKept: true, state: "due", today: "2027-04-20" };
  /** The row, with so much held of the first payment. */
  const deskWith = (heldMinor = 0, state = heldMinor === 322_245 ? "paid" : "due") => ({
    state: state === "paid" ? "paid" : "requested", amountMinor: 322_245, heldMinor, currency: "GBP", toCome: state === "due", first: { ...FIRST, heldMinor, state }, dueSince: DUE,
  });

  it("is the first of them, to the penny, on the row and by the rule", () => {
    const said = (heldMinor: number): unknown => {
      const deposit = judged([], [], heldMinor === 0 ? [] : [record(heldMinor)]);
      return [deposit.desk, depositFact(deposit)];
    };
    const fact = { state: "missing", requestId: null, stands: "requested", cameBy: null, amountMinor: 322_245, onRecordMinor: 0, currency: "GBP", agreed: true };
    expect(said(0)).toEqual([deskWith(), fact]);
    expect(said(322_244)).toEqual([deskWith(322_244), { ...fact, onRecordMinor: 322_244 }]);
    const met = { ...fact, state: "met", stands: "paid", cameBy: "written_down", onRecordMinor: 322_245 };
    expect(said(322_245)).toEqual([deskWith(322_245), met]);
    expect(said(322_246)).toEqual([{ ...deskWith(322_245), dueSince: { ...DUE, minor: 644_489, sinceMinor: 644_489 } }, met]);
  });

  /** Each state a request of £1,000.00 can be in, and what the row says beside it: its state, its sum and what is held of the £3,222.45. */
  const STATES: readonly (readonly [(typeof DEPOSIT_REQUEST_STATES)[number], () => StandingDeposit, readonly [string, number, number, boolean]])[] = [
    ["requested", () => { const r = request(100_000); return judged([r], [attempt(r)], []); }, ["requested", 322_245, 0, true]],
    ["processing", () => { const r = request(100_000); return judged([r], [attempt(r, { processingAt: AT })], []); }, ["processing", 100_000, 0, true]],
    ["paid", () => { const r = request(100_000); return judged([r], [paidByCard(r)], []); }, ["requested", 322_245, 100_000, true]],
    ["partially_refunded", () => { const r = request(100_000); return judged([r], [paidByCard(r, 40_000)], []); }, ["requested", 322_245, 60_000, true]],
    ["refunded", () => { const r = request(100_000); return judged([r], [paidByCard(r, 100_000)], []); }, ["requested", 322_245, 0, true]],
    ["mismatch", () => { const r = request(100_000); return judged([r], [attempt(r, { paidAt: AT, amountReceivedMinor: 90_000 })], []); }, ["mismatch", 100_000, 0, true]],
    ["cancelled", () => { const r = request(100_000, { cancelledAt: AT }); return judged([r], [attempt(r, { expiredAt: AT })], []); }, ["requested", 322_245, 0, true]],
  ];
  it.each(STATES)("says of a request for £1,000.00 that is %s what is held of the agreed part", (_state, of, [state, amountMinor, heldMinor, toCome]) => {
    const deposit = of();
    expect(deposit.desk).toEqual({ ...deskWith(heldMinor), state, amountMinor, toCome });
    expect(depositFact(deposit)).toMatchObject({ state: "missing", cameBy: null, amountMinor: 322_245, onRecordMinor: heldMinor, agreed: true });
  });
  it("has said it of each state there is", () => { expect(STATES.map(([state]) => state).sort()).toEqual([...DEPOSIT_REQUEST_STATES].sort()); });

  it("is there once the whole of it is, whatever is still wrong with a request", () => {
    for (const over of [{ processingAt: AT }, { paidAt: AT, amountReceivedMinor: 90_000 }]) {
      const asked = request(100_000);
      expect(judged([asked], [attempt(asked, over)], [record(322_245)]).desk).toMatchObject({ state: "paid", amountMinor: 322_245, toCome: false });
    }
  });

  it("has a bank payment that is on its way for a payment after it said beside it, and no other", () => {
    const asked = request(644_490);
    const beside = (over: Parameters<typeof attempt>[1], heldMinor = 322_245) => judged([asked], [attempt(asked, over)], [record(heldMinor)]).desk;
    expect(beside({ processingAt: AT })).toEqual({ ...deskWith(322_245), onItsWayMinor: 644_490 });
    for (const over of [{}, { processingAt: AT, failedAt: AT }, { paidAt: AT, amountReceivedMinor: 90_000 }]) expect(beside(over)).toEqual(deskWith(322_245));
    // While the deposit is not whole the row's own state says it, once.
    expect(beside({ processingAt: AT }, 100_000)).toEqual({ ...deskWith(100_000), state: "processing", amountMinor: 644_490 });
  });

  it("came by card only where the venue's own records do not come to it", () => {
    const asked = request(322_245);
    expect(depositFact(judged([asked], [paidByCard(asked)], []))).toMatchObject({ state: "met", cameBy: "card", requestId: asked.id });
    expect(depositFact(judged([asked], [paidByCard(asked)], [record(322_244)]))).toMatchObject({ state: "met", cameBy: "card" });
    expect(depositFact(judged([asked], [paidByCard(asked)], [record(322_245)]))).toMatchObject({ state: "met", cameBy: "written_down" });
  });

  it("is none where the first is due after the event: not met by whatever is held, and no deposit to come", () => {
    const agreed = agreedTo({ schedule: AFTERWARDS });
    const nothing = judged([], [], [], agreed);
    expect(nothing.desk).toEqual({ state: "not_asked", amountMinor: null, heldMinor: 0, currency: "GBP", toCome: false, noneAgreed: true });
    expect(depositFact(nothing)).toMatchObject({ state: "missing", noneAgreed: true });
    expect(depositFact(judged([], [], [record(1_288_980)], agreed))).toMatchObject({ state: "missing", noneAgreed: true, onRecordMinor: 1_288_980 });
    // One that the office asked for all the same speaks for itself, as it does where nothing was agreed.
    const asked = request(100_000);
    expect(judged([asked], [], [], agreed).desk).toEqual({ state: "requested", amountMinor: 100_000, heldMinor: 0, currency: "GBP", toCome: true });
    expect(depositFact(judged([asked], [paidByCard(asked)], [], agreed))).toEqual({
      state: "met", requestId: asked.id, stands: "paid", cameBy: "card", amountMinor: 100_000, onRecordMinor: 100_000, currency: "GBP",
    });
  });

  it("asks for nothing once the event is off, and goes on saying what is held", () => {
    const off = agreedTo({ goingAhead: false });
    const { dueSince: _none, ...asked100 } = deskWith(100_000, "off");
    expect(judged([], [], [], off).desk).toEqual({ ...asked100, state: "not_asked", amountMinor: null, heldMinor: 0, first: { ...asked100.first, heldMinor: 0 } });
    expect(judged([], [], [record(100_000)], off).desk).toEqual(asked100);
    expect(judged([], [], [record(322_245)], off).desk).toMatchObject({ state: "paid", toCome: false });
    const asked = request(100_000);
    expect(judged([asked], [], [], agreedTo({ goingAhead: false, schedule: AFTERWARDS })).desk.toCome).toBe(false);
  });

  it("is not met by any penny where this release cannot read what was agreed, and says of the row what it said before", () => {
    const unread = judged([], [], [record(1)], "unread");
    expect(unread.desk).toEqual({ state: "not_asked", amountMinor: null, heldMinor: 1, currency: "GBP", toCome: false });
    expect(depositFact(unread).state).toBe("missing");
  });

  it("is as it was, whole, where no payments were agreed", () => {
    expect(withNoneAgreed([], [], [record(1)])).toEqual({
      desk: { state: "not_asked", amountMinor: null, heldMinor: 1, currency: "GBP", toCome: false }, requestId: null, proposalVersion: null, cardHeldMinor: 0,
    });
    const asked = request(100_000);
    const deposit = withNoneAgreed([asked], [paidByCard(asked)], [record(50_000)]);
    expect(deposit).toEqual({
      desk: { state: "paid", amountMinor: 100_000, heldMinor: 0, currency: "GBP", toCome: false }, requestId: asked.id, proposalVersion: 1, cardHeldMinor: 100_000,
    });
    expect(depositFact(deposit)).toEqual({ state: "met", requestId: asked.id, stands: "paid", cameBy: "card", amountMinor: 100_000, onRecordMinor: 100_000, currency: "GBP" });
  });
});

describe("20,000 made-up bookings", () => {
  // The same numbers on every run.
  let seed = 20_270_406;
  const next = (below: number): number => {
    seed = (Math.imul(seed, 1_103_515_245) + 12_345) >>> 0;
    return Math.floor((seed / 4_294_967_296) * below);
  };
  const one = <T>(of: readonly [T, ...T[]]): T => of[next(of.length)] ?? of[0];

  function madeUpSchedule(totalMinor: number, eventDay: string | null): Schedule {
    // One in eight pays only once the event is over.
    const afterwards = next(8) === 0;
    for (;;) {
      const count = 1 + next(6);
      const dues: ScheduleDue[] = Array.from({ length: count }, (_, index): ScheduleDue => (
        afterwards ? { on: "after_event", days: 1 + index * 5 + next(5) } : index === 0 && next(3) > 0 ? { on: "acceptance" } : next(8) === 0 ? { on: "after_event", days: 1 + next(30) } : { on: "before_event", days: next(200) }));
      const shares = Array.from({ length: count - 1 }, (): ScheduleShare => (
        next(2) === 0 ? { of: "percent", basisPoints: 1 + next(4_000) } : { of: "amount", amountMinor: 1 + next(Math.max(1, Math.floor(totalMinor / 4))) }));
      const made = scheduleOf([...shares, { of: "rest" } as const].map((share, index) => ({ share, due: dues[index] ?? { on: "acceptance" } })), totalMinor, eventDay, "2027-01-01");
      if (made.ok) return { parts: made.parts };
    }
  }

  it("fill the payments to the penny, and the row, its count, the rule, the panel and the client's page say the same of the deposit", () => {
    const seen = { there: 0, short: 0, none: 0, card: 0, over: 0, off: 0 };
    for (let booking = 0; booking < 20_000; booking += 1) {
      const totalMinor = 1 + next(3_000_000);
      const agreedForDay = next(6) === 0 ? null : addRotaDays("2027-02-01", next(300));
      const agreed = agreedTo({
        schedule: madeUpSchedule(totalMinor, agreedForDay), recordedOn: addRotaDays("2027-01-01", next(200)), recordedByVenue: next(2) === 0, agreedForDay,
        eventDay: next(4) === 0 ? null : addRotaDays("2027-02-01", next(300)), goingAhead: next(5) > 0,
      });
      const requests: RequestRow[] = [];
      const attempts: AttemptRow[] = [];
      const records: Recorded[] = [];
      let expected = 0;
      /** Money the venue wrote down in one place, some of it given back or taken back since: never more back than is there. */
      const written = (place: string | null, upTo: number): number => {
        let held = 0;
        for (let left = next(4); left > 0; left -= 1) {
          const amount = 1 + next(upTo);
          const takenBack = next(5) === 0;
          if (held >= amount && next(3) === 0) { records.push(record(amount, place, "given_back", takenBack)); held -= takenBack ? 0 : amount; }
          else { records.push(record(amount, place, "received", takenBack)); held += takenBack ? 0 : amount; }
        }
        return held;
      };
      for (let index = next(4); index > 0; index -= 1) {
        const asked = request(1 + next(totalMinor), requests.length === 0 && next(3) > 0 ? {} : { cancelledAt: AT });
        requests.push(asked);
        const refunded = one([0, 0, 1 + next(asked.amountMinor), asked.amountMinor]);
        const [made, byCard] = one<readonly [readonly AttemptRow[], number]>([
          [[], 0], [[attempt(asked, { processingAt: AT })], 0], [[attempt(asked, { expiredAt: AT }), attempt(asked, { declinedAt: AT })], 0],
          [[attempt(asked, { paidAt: AT, amountReceivedMinor: asked.amountMinor + 1 })], 0], [[paidByCard(asked, refunded)], asked.amountMinor - refunded],
        ]);
        attempts.push(...made);
        expected += Math.max(byCard, written(asked.id, asked.amountMinor));
        if (byCard > 0) seen.card += 1;
      }
      expected += written(null, totalMinor);

      const views = viewed(requests, attempts, records);
      const deposit = standingDeposit(views, records, agreed, NOW);
      const fact = depositFact(deposit);
      const panel = standingAt(agreed, heldOnProposal(views, records).heldMinor, NOW);
      const client = ClientPaymentsSchema.parse({ currency: "GBP", receivedMinor: 0, givenBackMinor: 0, payments: [], schedule: panel }).schedule;

      expect(panel.heldMinor).toBe(expected);
      expect(panel.parts.reduce((sum, part) => sum + part.heldMinor, 0) + panel.overMinor).toBe(expected);
      expect(panel.parts.every((part) => part.heldMinor >= 0 && part.heldMinor <= part.amountMinor) && panel.overMinor >= 0).toBe(true);
      expect(panel.totalMinor).toBe(totalMinor);
      expect(client?.parts).toEqual(panel.parts);
      if (!agreed.goingAhead) { seen.off += 1; expect([deposit.desk.toCome, deposit.desk.dueSince, panel.parts.some(({ state }) => state === "due")]).toEqual([false, undefined, false]); }
      if (panel.overMinor > 0) seen.over += 1;

      const [first] = panel.parts;
      if (first === undefined) throw new Error("a booking without a payment");
      // The row has the first payment as the panel and the client's page have it, its day with it, and for the same day.
      expect(deposit.desk.first).toEqual(panel.depositFirst ? { ...first, today: panel.today } : undefined);
      if (agreed.schedule.parts[0]?.due.on === "after_event") {
        seen.none += 1;
        if (deposit.requestId === null) expect([fact.state, fact.noneAgreed, deposit.desk.toCome]).toEqual(["missing", true, false]);
        continue;
      }
      const there = expected >= first.amountMinor;
      seen[there ? "there" : "short"] += 1;
      expect([deposit.desk.state === "paid", !deposit.desk.toCome, fact.state === "met", first.state === "paid", client?.parts[0]?.state === "paid"])
        .toEqual([there, there || !agreed.goingAhead, there, there, there]);
      expect([deposit.desk.heldMinor, fact.onRecordMinor, fact.amountMinor]).toEqual([first.heldMinor, first.heldMinor, first.amountMinor]);
    }
    // None of it holds because the case never came up.
    for (const count of Object.values(seen)) expect(count).toBeGreaterThan(1_000);
  }, 60_000);
});
