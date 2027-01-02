import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { depositPaymentState, depositStandsAt, type DepositRequestView, type PaymentDirection } from "@omnitwin/types";
import type { depositPayments, payments, proposalDepositRequests } from "../db/schema.js";
import { requestView } from "../services/deposits.js";
import { standingDeposit } from "../services/desk-deposits.js";
import { lessReturns } from "../services/payments/card-payments.js";
import { couldBe, paymentsThatCame } from "../services/payments/payments-that-came.js";
import { inOrder, movementOf, movementsOf, ownMoney, reversalKeyOf, type Recorded } from "../services/payments/recorded-payments.js";
import { heldOnProposal } from "../services/schedule-standing.js";

// ---------------------------------------------------------------------------
// Money given back that names its payment (T-NNN), without a database: what a
// name changes in the sums, and that nothing at all changes without one. The
// sums as they were are kept below, and compared on many made-up bookings.
// ---------------------------------------------------------------------------

type RequestRow = typeof proposalDepositRequests.$inferSelect;
type CardRow = typeof depositPayments.$inferSelect;
type Row = typeof payments.$inferSelect;

const [VENUE, PROPOSAL, AT] = [randomUUID(), randomUUID(), new Date("2027-03-03T10:00:00.000Z")];
const BOOKINGS = 6_000;

const request = (amountMinor: number, over: Partial<RequestRow> = {}): RequestRow => ({
  id: randomUUID(), venueId: VENUE, proposalId: PROPOSAL, eventId: null, proposalVersion: 1, proposalVersionHash: "a".repeat(64), basis: "amount",
  percentBasisPoints: null, quoteTotalMinor: 1_288_980, amountMinor, currency: "GBP", requestedBy: null, createdAt: AT, cancelledAt: null, cancelledBy: null, ...over,
});
const card = (of: RequestRow, over: Partial<CardRow> = {}): CardRow => ({
  id: randomUUID(), venueId: VENUE, depositRequestId: of.id, stripeCheckoutSessionId: randomUUID(), stripePaymentIntentId: null, checkoutUrl: "https://pay.test",
  sessionExpiresAt: AT, livemode: false, amountMinor: of.amountMinor, currency: "GBP", amountReceivedMinor: of.amountMinor, currencyReceived: "GBP", amountRefundedMinor: 0,
  paidAt: AT, processingAt: null, declinedAt: null, failureMessage: null, failedAt: null, expiredAt: null, lastEventAt: null, createdAt: AT, updatedAt: AT, ...over,
});
const row = (amountMinor: number, over: Partial<Row> = {}): Row => ({
  id: randomUUID(), venueId: VENUE, proposalId: PROPOSAL, kind: "received", amountMinor, currency: "GBP", method: "bank_transfer", paidOn: "2027-03-04", depositRequestId: null,
  reference: null, note: null, wordsRemovedAt: null, reversesId: null, reversesKind: null, reason: null, returnsId: null, returnsKind: null, returnsCardId: null,
  idempotencyKey: randomUUID(), recordedBy: randomUUID(), recordedAt: AT, ...over,
});
const reversal = (of: Row, over: Partial<Row> = {}): Row => row(of.amountMinor, {
  kind: "reversal", method: null, paidOn: null, reversesId: of.id, reversesKind: of.kind === "reversal" ? null : of.kind, reason: "other", note: "x", ...over,
});
const given = (amountMinor: number, over: Partial<Row> = {}): Row => row(amountMinor, { kind: "given_back", ...over });

/** What the release before this one made of the same rows, kept here to be compared with. */
const before = {
  movement: ({ row: its, direction, takenBackBy }: Recorded) => ({ direction, amountMinor: its.amountMinor, takenBack: takenBackBy !== null }),
  on: (records: readonly Recorded[], place: string | null) => records.filter((one) => one.row.depositRequestId === place).map(before.movement),
  total: (movements: readonly { readonly direction: PaymentDirection; readonly amountMinor: number; readonly takenBack: boolean }[]): number =>
    movements.reduce((sum, one) => (one.takenBack ? sum : sum + (one.direction === "received" ? one.amountMinor : -one.amountMinor)), 0),
  state: (its: CardRow) => depositPaymentState(its),
  standing: (asked: RequestRow, cards: readonly CardRow[], records: readonly Recorded[]) =>
    depositStandsAt({ cancelled: asked.cancelledAt !== null, amountMinor: asked.amountMinor }, cards.map((its) => ({ state: before.state(its) })), before.on(records, asked.id)),
  held: (asked: readonly RequestRow[], cards: readonly CardRow[], records: readonly Recorded[]) => {
    let heldMinor = before.total(before.on(records, null));
    let byCardMinor = 0;
    for (const { id } of asked) {
      const byCard = cards.filter((its) => its.depositRequestId === id && ["paid", "partially_refunded"].includes(before.state(its)))
        .reduce((sum, its) => sum + its.amountMinor - its.amountRefundedMinor, 0);
      const byHand = before.total(before.on(records, id));
      heldMinor += Math.max(byCard, byHand);
      byCardMinor += Math.max(0, byCard - byHand);
    }
    return { heldMinor, byCardMinor };
  },
};

const viewed = (asked: readonly RequestRow[], cards: readonly CardRow[], records: readonly Recorded[]): readonly DepositRequestView[] =>
  asked.map((one) => requestView(one, lessReturns(cards, records).filter((its) => its.depositRequestId === one.id), movementsOf(records, one.id)));

/** Numbers that are the same on every run. */
function dice(seed: number): (upTo: number) => number {
  let now = seed;
  return (upTo) => {
    now = (now * 1_103_515_245 + 12_345) % 2_147_483_648;
    return Math.floor((now / 2_147_483_648) * upTo);
  };
}

interface Booking { readonly asked: readonly RequestRow[]; readonly cards: readonly CardRow[]; readonly rows: readonly Row[] }

/** A booking as a venue can have it: up to two requests, cards in every state, and records for each and for neither. */
function madeUp(roll: (upTo: number) => number): Booking {
  const asked = Array.from({ length: roll(3) }, (_one, index) => request((1 + roll(6)) * 10_000, index === 0 ? {} : { cancelledAt: AT }));
  const cards = asked.flatMap((one) => Array.from({ length: roll(3) }, () => card(one, [
    {}, { amountRefundedMinor: (1 + roll(10)) * 1_000 }, { amountRefundedMinor: one.amountMinor }, { paidAt: null, amountReceivedMinor: null }, { amountReceivedMinor: 1 },
    { paidAt: null, amountReceivedMinor: null, processingAt: AT }, { paidAt: null, amountReceivedMinor: null, failedAt: AT },
  ][roll(7)])));
  const rows: Row[] = [];
  for (let n = roll(7); n > 0; n -= 1) {
    const place = [null, ...asked.map(({ id }) => id)][roll(asked.length + 1)] ?? null;
    const one = row((1 + roll(6)) * 10_000, { depositRequestId: place, kind: roll(3) === 0 ? "given_back" : "received" });
    rows.push(one, ...(roll(4) === 0 ? [reversal(one)] : []));
  }
  return { asked, cards, rows };
}

describe("a booking in which no money given back names its payment", () => {
  it("is counted to the penny and in every word as it was before money could name one, on many made-up bookings", () => {
    const roll = dice(20_270_101);
    let returns = 0;
    for (let n = 0; n < BOOKINGS; n += 1) {
      const { asked, cards, rows } = madeUp(roll);
      const records = inOrder(rows);
      returns += rows.filter(({ kind }) => kind === "given_back").length;
      expect(records.map(({ row: its }) => its.id)).toEqual(rows.filter(({ kind }) => kind !== "reversal").map(({ id }) => id));
      for (const place of [null, ...asked.map(({ id }) => id)]) expect(movementsOf(records, place)).toEqual(before.on(records, place));
      expect(ownMoney(records).map(movementOf)).toEqual(records.map(before.movement));
      const views = viewed(asked, cards, records);
      expect(views.map(({ state }) => state)).toEqual(asked.map((one) => before.standing(one, cards.filter((its) => its.depositRequestId === one.id), records)));
      expect(views.flatMap((view) => view.payments.map(({ id, state, amountRefundedMinor }) => [id, state, amountRefundedMinor])))
        .toEqual(asked.flatMap((one) => cards.filter((its) => its.depositRequestId === one.id)).map((its) => [its.id, before.state(its), its.amountRefundedMinor]));
      expect(heldOnProposal(views, records)).toEqual(before.held(asked, cards, records));
      const { desk, cardHeldMinor } = standingDeposit(views, records, undefined, AT.getTime());
      const speaks = views.find(({ cancelledAt }) => cancelledAt === null) ?? views.find(({ state }) => state !== "cancelled" && state !== "requested");
      expect([desk.state, desk.heldMinor, cardHeldMinor]).toEqual(speaks === undefined
        ? ["not_asked", before.total(records.map(before.movement)), 0]
        : [speaks.state, before.total(before.on(records, speaks.id)), cards.filter((its) => its.depositRequestId === speaks.id && ["paid", "partially_refunded"].includes(before.state(its))).reduce((sum, its) => sum + its.amountMinor - its.amountRefundedMinor, 0)]);
    }
    expect(returns).toBeGreaterThan(BOOKINGS / 2);
  });
});

describe("money given back of a payment by card", () => {
  it("counts as the same sum refunded by the card company does, on many made-up bookings", () => {
    const roll = dice(7);
    let named = 0;
    for (let n = 0; n < BOOKINGS; n += 1) {
      const { asked, cards, rows } = madeUp(roll);
      const sums = new Map(cards.map((its) => [its.id, before.state(its) === "paid" || before.state(its) === "partially_refunded" ? roll(4) * 2_500 : 0]));
      const back = cards.flatMap((its) => {
        const sum = Math.min(sums.get(its.id) ?? 0, its.amountMinor - its.amountRefundedMinor);
        return sum <= 0 ? [] : [given(sum, { depositRequestId: its.depositRequestId, returnsCardId: its.id })];
      });
      named += back.length;
      const byHand = inOrder([...rows, ...back]);
      const refunded = cards.map((its) => ({ ...its, amountRefundedMinor: its.amountRefundedMinor + (back.find(({ returnsCardId }) => returnsCardId === its.id)?.amountMinor ?? 0) }));
      const byStripe = inOrder(rows);
      const [one, other] = [viewed(asked, cards, byHand), viewed(asked, refunded, byStripe)];
      expect(one).toEqual(other);
      expect(heldOnProposal(one, byHand)).toEqual(heldOnProposal(other, byStripe));
      expect(standingDeposit(one, byHand, undefined, AT.getTime())).toEqual(standingDeposit(other, byStripe, undefined, AT.getTime()));
      expect(ownMoney(byHand)).toEqual(byStripe);
    }
    expect(named).toBeGreaterThan(1_000);
  });

  it("stops counting once the record of it is taken back, and never makes more go back than was paid", () => {
    const asked = request(50_000);
    const paid = card(asked);
    const back = given(20_000, { depositRequestId: asked.id, returnsCardId: paid.id });
    const sums = (rows: readonly Row[], its: CardRow = paid): unknown => lessReturns([its], inOrder(rows)).map(({ amountRefundedMinor, refundedByStripeMinor }) => [amountRefundedMinor, refundedByStripeMinor]);
    expect(sums([back])).toEqual([[20_000, 0]]);
    expect(sums([back, reversal(back)])).toEqual([[0, 0]]);
    expect(sums([back, { ...back, id: randomUUID() }])).toEqual([[40_000, 0]]);
    // The card company sends the whole of it back as well, after that.
    expect(sums([back], { ...paid, amountRefundedMinor: 50_000 })).toEqual([[50_000, 50_000]]);
    // What is of another payment leaves this one alone.
    expect(sums([{ ...back, returnsCardId: randomUUID() }, given(10_000, { depositRequestId: asked.id })])).toEqual([[0, 0]]);
  });
});

describe("the payments that money can go back of", () => {
  const asked = request(50_000);
  const paid = card(asked, { paidAt: new Date("2027-03-19T23:30:00.000Z") });
  const [first, second] = [row(50_000, { depositRequestId: asked.id, paidOn: "2027-08-01" }), row(30_000, { depositRequestId: asked.id, paidOn: "2027-08-10", method: "cash" })];
  const lefts = (rows: readonly Row[], cards: readonly CardRow[] = []): unknown => {
    const records = inOrder(rows);
    return paymentsThatCame(records, lessReturns(cards, records), "Europe/London").map(({ id, leftMinor }) => [id, leftMinor]);
  };

  it("are the venue's own and the client's by card, the newest first, each with its way, its day at the venue and its place", () => {
    const apart = row(9_000, { paidOn: "2027-09-01", method: "cheque" });
    const records = inOrder([first, second, apart, row(70_000, { depositRequestId: asked.id }), reversal(row(1))]);
    const all = paymentsThatCame(records, lessReturns([paid], records), "Europe/London");
    expect(all.slice(0, 3)).toEqual([
      { kind: "recorded", id: apart.id, amountMinor: 9_000, leftMinor: 9_000, method: "cheque", paidOn: "2027-09-01", depositRequestId: null },
      { kind: "recorded", id: second.id, amountMinor: 30_000, leftMinor: 30_000, method: "cash", paidOn: "2027-08-10", depositRequestId: asked.id },
      { kind: "recorded", id: first.id, amountMinor: 50_000, leftMinor: 50_000, method: "bank_transfer", paidOn: "2027-08-01", depositRequestId: asked.id },
    ]);
    expect(all[3]).toEqual({ kind: "card", id: paid.id, amountMinor: 50_000, leftMinor: 50_000, method: "card", paidOn: "2027-03-19", depositRequestId: asked.id });
    expect(all).toHaveLength(5);
  });

  it("have less left by what went back of them, by hand and by card company, and no record that was taken back is one", () => {
    const back = given(20_000, { depositRequestId: asked.id, returnsId: first.id, returnsKind: "received" });
    expect(lefts([first, second, back])).toEqual([[second.id, 30_000], [first.id, 30_000]]);
    expect(lefts([first, second, back, reversal(back)])).toEqual([[second.id, 30_000], [first.id, 50_000]]);
    expect(lefts([first, second, reversal(second)])).toEqual([[first.id, 50_000]]);
    expect(lefts([given(15_000, { depositRequestId: asked.id, returnsCardId: paid.id })], [{ ...paid, amountRefundedMinor: 10_000 }])).toEqual([[paid.id, 25_000]]);
  });

  it("never have more left than is held where they were paid, for money that went back and does not say of which", () => {
    const back = given(20_000, { depositRequestId: asked.id });
    expect(lefts([first, back])).toEqual([[first.id, 30_000]]);
    expect(lefts([first, second, back, given(25_000, { depositRequestId: asked.id })])).toEqual([[second.id, 30_000], [first.id, 35_000]]);
  });

  it("are no card payments that did not come, came as another sum, or came in another currency", () => {
    const cards = [card(asked, { paidAt: null, amountReceivedMinor: null, processingAt: AT }), card(asked, { amountReceivedMinor: 1 }), card(asked, { currency: "EUR", currencyReceived: "EUR" }), card(asked, { paidAt: null, amountReceivedMinor: null })];
    expect(lefts([], cards)).toEqual([]);
    expect(lefts([], [card(asked, { amountRefundedMinor: 50_000 })])).toMatchObject([[expect.any(String), 0]]);
  });

  it("are asked about only where money given back names none and can have been of more than one", () => {
    const ask = (rows: readonly Row[], of: Row, cards: readonly CardRow[] = []): unknown => {
      const records = inOrder(rows);
      const its = records.find((one) => one.row.id === of.id);
      if (its === undefined) throw new Error("no such record");
      return couldBe(its, records, paymentsThatCame(records, lessReturns(cards, records), "Europe/London"))?.map(({ id, leftMinor }) => [id, leftMinor]);
    };
    const back = given(30_000, { depositRequestId: asked.id });
    expect(ask([first, back], back)).toBeUndefined();
    expect(ask([first, row(40_000), back], back)).toBeUndefined();
    expect(ask([first, second, back], back)).toEqual([[second.id, 30_000], [first.id, 50_000]]);
    expect(ask([first, back], back, [paid])).toEqual([[first.id, 50_000], [paid.id, 50_000]]);
    // Said, or taken back: nothing to ask.
    const said = { ...back, returnsId: first.id, returnsKind: "received" as const };
    expect(ask([first, second, said], said)).toBeUndefined();
    expect(ask([first, second, back, reversal(back)], back)).toBeUndefined();
    expect(ask([first, second, back], first)).toBeUndefined();
    // All that is left of them in one transfer is each of them, also where something went back of one before; a penny less is not.
    const half = given(50_000, { depositRequestId: asked.id, returnsId: first.id, returnsKind: "received" });
    expect(ask([first, second, { ...back, amountMinor: first.amountMinor + second.amountMinor }], back)).toBeUndefined();
    expect(ask([{ ...first, amountMinor: 80_000 }, second, half, { ...back, amountMinor: 30_000 + second.amountMinor }], back)).toBeUndefined();
    expect(ask([first, second, { ...back, amountMinor: first.amountMinor + second.amountMinor - 1 }], back)).toEqual([]);
    // Where the others have nothing left it can still be said, since it may have gone back before they did.
    const whole = given(50_000, { depositRequestId: asked.id, returnsId: first.id, returnsKind: "received" });
    expect(ask([first, second, whole, back], back)).toEqual([[second.id, 30_000]]);
    // What others went back of has less room; and more than any one of them went back of several.
    const other = given(30_000, { depositRequestId: asked.id });
    expect(ask([first, second, { ...other, returnsId: second.id, returnsKind: "received" }, back], back)).toEqual([[first.id, 50_000]]);
    const more = given(60_000, { depositRequestId: asked.id });
    expect(ask([first, second, more], more)).toEqual([]);
  });

  it("are offered for it only if they had come by then, unless none of those has room for it", () => {
    const ask = (back: Row, rows: readonly Row[] = [first, second]): unknown => {
      const records = inOrder([...rows, back]);
      const its = records.find((one) => one.row.id === back.id);
      if (its === undefined) throw new Error("no such record");
      return couldBe(its, records, paymentsThatCame(records, [], "Europe/London"))?.map(({ id }) => id);
    };
    const back = (amountMinor: number, paidOn: string): Row => given(amountMinor, { depositRequestId: asked.id, paidOn });
    // The first came on 1 August with 500 pounds, the second on the 10th with 300.
    expect(ask(back(30_000, "2027-08-09"))).toEqual([first.id]);
    expect(ask(back(30_000, "2027-08-10"))).toEqual([second.id, first.id]);
    expect(ask(back(30_000, "2027-07-31"))).toEqual([second.id, first.id]);
    const larger = row(70_000, { depositRequestId: asked.id, paidOn: "2027-08-20" });
    expect(ask(back(60_000, "2027-08-12"), [first, second, larger])).toEqual([larger.id]);
    // All that is left of them is each of them still, whatever its day.
    expect(ask(back(80_000, "2027-08-02"))).toBeUndefined();
  });
});

describe("money given back that was written anew with its payment", () => {
  it("stands where it was first written down, so that a deposit never comes to have been whole that was not", () => {
    const asked = request(60_000);
    const [came, back, again] = [row(30_000, { depositRequestId: asked.id }), given(30_000, { depositRequestId: asked.id }), row(30_000, { depositRequestId: asked.id })];
    const key = randomUUID();
    const undone = reversal(back, { idempotencyKey: reversalKeyOf(key) });
    const anew = given(30_000, { depositRequestId: asked.id, returnsId: came.id, returnsKind: "received", idempotencyKey: key });
    const records = inOrder([came, back, again, undone, anew]);
    expect(records.map(({ row: its, anewAs }) => [its.id, anewAs?.id ?? null])).toEqual([[came.id, null], [back.id, anew.id], [anew.id, null], [again.id, null]]);
    const state = (of: readonly Recorded[]): string => requestView(asked, [], movementsOf(of, asked.id)).state;
    expect(state(inOrder([came, back, again]))).toBe("requested");
    expect(state(records)).toBe("requested");
  });

  it("is told from one that a colleague took back and wrote again", () => {
    const back = given(30_000);
    expect(inOrder([back, reversal(back), given(30_000, { returnsId: randomUUID(), returnsKind: "received" })]).map(({ anewAs }) => anewAs)).toEqual([null, null]);
    expect(reversalKeyOf(back.idempotencyKey)).not.toBe(back.idempotencyKey);
    expect(reversalKeyOf(back.idempotencyKey)).toBe(reversalKeyOf(back.idempotencyKey));
  });
});
