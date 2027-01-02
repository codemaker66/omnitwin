import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { depositPayments, payments } from "../db/schema.js";
import { lessReturns } from "../services/payments/card-payments.js";
import { moneyOnRecord } from "../services/payments/money-on-record.js";
import { inOrder, reversalKeyOf } from "../services/payments/recorded-payments.js";

// ---------------------------------------------------------------------------
// A proposal's money as its invoices are worked out from it (T-NNN): one list,
// in the order in which it was written down, of what came and what went back.
// ---------------------------------------------------------------------------

type Row = typeof payments.$inferSelect;
type CardRow = typeof depositPayments.$inferSelect;
const [VENUE, PROPOSAL, DEPOSIT] = [randomUUID(), randomUUID(), "deposit"];

/** A record, by when it was written down and the day it is for. */
const row = (id: string, at: string, on: string, amountMinor: number, over: Partial<Row> = {}): Row => ({
  id, venueId: VENUE, proposalId: PROPOSAL, kind: "received", amountMinor, currency: "GBP", method: "bank_transfer", paidOn: on, depositRequestId: null,
  reference: null, note: null, wordsRemovedAt: null, reversesId: null, reversesKind: null, reason: null, returnsId: null, returnsKind: null, returnsCardId: null,
  idempotencyKey: randomUUID(), recordedBy: randomUUID(), recordedAt: new Date(at), ...over,
});
const back = (id: string, at: string, on: string, amountMinor: number, over: Partial<Row> = {}): Row => row(id, at, on, amountMinor, { kind: "given_back", ...over });
const takesBack = (of: Row, at: string, over: Partial<Row> = {}): Row => row(`takes back ${of.id}`, at, "", of.amountMinor, {
  kind: "reversal", method: null, paidOn: null, reversesId: of.id, reversesKind: of.kind === "reversal" ? null : of.kind, reason: "wrong_booking", ...over,
});
/** The client's payment by card, half an hour before midnight in Greenwich and at midnight and a half in April's London. */
const card = (over: Partial<CardRow> = {}): CardRow => ({
  id: "card", venueId: VENUE, depositRequestId: DEPOSIT, stripeCheckoutSessionId: "page", stripePaymentIntentId: null, checkoutUrl: "https://pay.test", sessionExpiresAt: new Date("2027-03-20T10:00:00Z"),
  livemode: false, amountMinor: 50_000, currency: "GBP", amountReceivedMinor: 50_000, currencyReceived: "GBP", amountRefundedMinor: 0, paidAt: new Date("2027-03-19T23:30:00Z"), processingAt: null,
  declinedAt: null, failureMessage: null, failedAt: null, expiredAt: null, lastEventAt: null, createdAt: new Date("2027-03-19T23:00:00Z"), updatedAt: new Date("2027-03-19T23:30:00Z"), ...over,
});
function moneyOf(rows: readonly Row[], cards: readonly CardRow[] = []): ReturnType<typeof moneyOnRecord> {
  const records = inOrder(rows);
  return moneyOnRecord(records, lessReturns(cards, records), "Europe/London");
}

describe("a proposal's money in the order in which it was written down", () => {
  it("has each payment with all that came by it, and what went back with a day of its own", () => {
    const { happened, back: wentBack } = moneyOf([row("one", "2027-03-03T10:00:00Z", "2027-03-02", 30_000, { depositRequestId: DEPOSIT }), back("two", "2027-07-05T10:00:00Z", "2027-07-05", 10_000, { returnsId: "one", depositRequestId: DEPOSIT })]);
    expect(happened).toEqual([
      { what: "money came", id: "one", on: "2027-03-02", how: "by bank transfer", amountMinor: 30_000, place: DEPOSIT },
      { what: "money went back", on: "2027-07-05", amountMinor: 10_000, id: "one", place: DEPOSIT },
    ]);
    expect(wentBack).toEqual([{ on: "2027-07-05", amountMinor: 10_000, reported: false }]);
  });

  it("leaves out what was taken back as written down wrongly, and guesses no payment for money that names none", () => {
    const wrong = row("wrong", "2027-03-03T10:00:00Z", "2027-03-03", 99);
    expect(moneyOf([wrong, takesBack(wrong, "2027-03-03T11:00:00Z"), back("back", "2027-03-04T10:00:00Z", "2027-03-04", 5)]).happened)
      .toEqual([{ what: "money went back", on: "2027-03-04", amountMinor: 5, id: undefined, place: null }]);
  });

  it("keeps money that was written down anew, to say which payment it was, where it was first written down", () => {
    const unsaid = back("unsaid", "2027-03-04T10:00:00Z", "2027-03-04", 5), key = randomUUID();
    const said = back("said", "2027-03-09T10:00:00Z", "2027-03-04", 5, { returnsId: "first", returnsKind: "received", idempotencyKey: key });
    const { happened } = moneyOf([row("first", "2027-03-03T10:00:00Z", "2027-03-03", 50), unsaid, row("later", "2027-03-05T10:00:00Z", "2027-03-05", 60), takesBack(unsaid, "2027-03-09T10:00:00Z", { idempotencyKey: reversalKeyOf(key) }), said]);
    expect(happened.map((one) => ("id" in one ? `${one.what} ${String(one.id)}` : one.what))).toEqual(["money came first", "money went back first", "money came later"]);
  });

  it("has a payment by card where Stripe reported it, on the venue's own day, and its refunds as one sum on the day last reported", () => {
    const { happened, back: wentBack } = moneyOf([row("hand", "2027-04-02T10:00:00Z", "2027-04-02", 50_000)], [card({ amountRefundedMinor: 50_000, lastEventAt: new Date("2027-04-02T23:30:00Z") })]);
    expect(happened).toEqual([
      { what: "money came", id: "card", on: "2027-03-19", how: "by card", amountMinor: 50_000, place: DEPOSIT },
      { what: "money came", id: "hand", on: "2027-04-02", how: "by bank transfer", amountMinor: 50_000, place: null },
      { what: "money went back", on: "2027-04-03", amountMinor: 50_000, id: "card" },
    ]);
    expect(wentBack).toEqual([{ on: "2027-04-03", amountMinor: 50_000, reported: true }]);
  });

  it("stands in the order of its writing, also where money of an earlier day was written down later", () => {
    const { happened } = moneyOf([row("of the fifth", "2027-03-05T10:00:00Z", "2027-03-05", 50), row("of the third", "2027-03-07T10:00:00Z", "2027-03-03", 60)]);
    expect(happened.map((one) => ("on" in one ? one.on : one.what))).toEqual(["2027-03-05", "2027-03-03"]);
  });

  it("counts what the venue gave back itself of a card payment once: by its own record", () => {
    const { happened } = moneyOf([back("by hand", "2027-04-02T10:00:00Z", "2027-04-02", 20_000, { returnsCardId: "card", depositRequestId: DEPOSIT })], [card()]);
    expect(happened.map(({ what }) => what)).toEqual(["money came", "money went back"]);
    expect(happened[1]).toMatchObject({ id: "card", amountMinor: 20_000, on: "2027-04-02" });
  });

  it("leaves out a card payment that has not come, and one that is not in pounds", () => {
    expect(moneyOf([], [card({ paidAt: null, amountReceivedMinor: null, currencyReceived: null }), card({ currency: "EUR", currencyReceived: "EUR" })]).happened).toEqual([]);
  });

  it("says of a deposit that is on record by card and by the venue how much is on both, and only where the two come to more than was asked", () => {
    const own = row("own", "2027-04-02T10:00:00Z", "2027-04-02", 50_000, { depositRequestId: DEPOSIT });
    expect([moneyOf([own], [card()]), moneyOf([own], [card({ amountRefundedMinor: 50_000 })]), moneyOf([], [card()]), moneyOf([own])].map(({ twice }) => twice)).toEqual([[50_000], [], [], []]);
    // A card payment that is still on its way is not money on record.
    const onItsWay = moneyOf([own], [card({ paidAt: null, amountReceivedMinor: null, currencyReceived: null, processingAt: new Date("2027-03-19T23:10:00Z") })]);
    expect([onItsWay.twice, onItsWay.onItsWay]).toEqual([[], [50_000]]);
    // Come, failed or never begun, and in other money, it is on no way.
    const noneOfThese = [card(), card({ paidAt: null, amountReceivedMinor: null, processingAt: new Date("2027-03-19T23:10:00Z"), failedAt: new Date("2027-03-19T23:20:00Z") }), card({ paidAt: null, amountReceivedMinor: null }),
      card({ paidAt: null, amountReceivedMinor: null, processingAt: new Date("2027-03-19T23:10:00Z"), currency: "EUR" })];
    expect(moneyOf([], noneOfThese).onItsWay).toEqual([]);
    // Some of it, where only some can be the same money.
    const some = row("some", "2027-04-02T10:00:00Z", "2027-04-02", 20_000, { depositRequestId: DEPOSIT });
    expect([moneyOf([some], [card()]), moneyOf([some], [card({ amountRefundedMinor: 20_000 })]), moneyOf([some], [card({ amountRefundedMinor: 15_000 })])].map(({ twice }) => twice)).toEqual([[20_000], [], [5_000]]);
  });
});
