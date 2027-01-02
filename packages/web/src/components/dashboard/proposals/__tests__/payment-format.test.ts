import { describe, expect, it } from "vitest";
import type { DepositPaymentView, DepositRequestView, PaymentWritten, ProposalPayments, RecordedPayment, ReturnablePayment } from "@omnitwin/types";
import {
  afterPress, alikeLead, alikeWords, amountRefusal, checkWords, heldOn, heldWords, keptWords, moreAlikeWords, movedTo, overLeft, overWords, paymentAmount, paymentBody, paymentLine, placeNamed, placesFor, recordsOn, sayWhichBody, startPayment, startWhich,
  takeBackBody, takenBackWords, withPayment, type PaymentForm, type TakeBackForm,
} from "../payment-format.js";
import { allRecords } from "../../../../lib/payment-words.js";
import { standing } from "../../../../test/agreed-payments.js";

const DEPOSIT = "8c6d4f7e-1d0b-4e37-9a38-7b1f2f0c9d11";
const EARLIER = "9d6d4f7e-1d0b-4e37-9a38-7b1f2f0c9d12";
const TODAY = "2026-10-28";

const REQUEST: DepositRequestView = {
  id: DEPOSIT, state: "requested", basis: "percent", percentBasisPoints: 2_500, amountMinor: 62_500, currency: "GBP", quoteTotalMinor: 250_000,
  proposalVersion: 1, createdAt: "2026-10-27T10:00:00.000Z", cancelledAt: null, payments: [],
};

const BY_CARD: DepositPaymentView = {
  id: "2a6d4f7e-1d0b-4e37-9a38-7b1f2f0c9d11", state: "paid", amountMinor: 62_500, currency: "GBP", amountReceivedMinor: 62_500, amountRefundedMinor: 0,
  failureMessage: null, createdAt: "2026-10-27T11:00:00.000Z", paidAt: "2026-10-27T11:05:00.000Z", lastEventAt: "2026-10-27T11:05:00.000Z",
};

let made = 0;
function payment(overrides: Partial<RecordedPayment> = {}): RecordedPayment {
  made += 1;
  return {
    id: `1a6d4f7e-1d0b-4e37-9a38-${String(made).padStart(12, "0")}`, direction: "received", amountMinor: 62_500, currency: "GBP", method: "bank_transfer",
    paidOn: "2026-10-27", depositRequestId: DEPOSIT, reference: null, note: null, wordsRemoved: false, recordedBy: "Ada Fraser",
    recordedAt: `2026-10-27T12:00:${String(made % 60).padStart(2, "0")}.000Z`, takenBack: null, ...overrides,
  };
}

function view(payments: readonly RecordedPayment[], overrides: Partial<ProposalPayments> = {}): ProposalPayments {
  const empty: ProposalPayments = {
    today: TODAY, open: true, acceptedTotalMinor: 250_000, currency: "GBP", receivedMinor: 0, givenBackMinor: 0, heldMinor: 0, payments: [], ...overrides,
  };
  return [...payments].reduce(withPayment, empty);
}

const TAKEN = { reason: "wrong_amount", note: null, wordsRemoved: false, by: "Ben Ross", at: "2026-10-28T09:10:00.000Z" } as const;

describe("how a payment form starts", () => {
  it("has the deposit's amount, today and a bank transfer in it, so the usual one takes no typing", () => {
    const places = placesFor("received", [REQUEST], view([]));
    const form = startPayment("received", places, TODAY);
    expect(places.map((place) => place.words)).toEqual(["The deposit of £625.00", "Something else on this booking"]);
    expect(form).toEqual({
      kind: "record", direction: "received", amount: "625.00", method: "bank_transfer", paidOn: TODAY, requestId: DEPOSIT, chosen: false, offered: [DEPOSIT, null], reference: "", note: "",
    });
    expect(paymentBody(form, places)).toEqual({ body: {
      direction: "received", amountMinor: 62_500, method: "bank_transfer", paidOn: TODAY, depositRequestId: DEPOSIT, reference: "", note: "",
    } });
  });

  it("asks only for what is still due when part of the deposit is on record", () => {
    const form = startPayment("received", placesFor("received", [REQUEST], view([payment({ amountMinor: 20_000 })])), TODAY);
    expect(form.amount).toBe("425.00");
  });

  it("leaves the amount open where no deposit is being asked for, and names no deposit that is withdrawn or paid", () => {
    for (const requests of [[], [{ ...REQUEST, state: "cancelled" as const, cancelledAt: "2026-10-27T11:00:00.000Z" }], [{ ...REQUEST, state: "paid" as const, payments: [BY_CARD] }]]) {
      const places = placesFor("received", requests, view([]));
      expect(places).toEqual([{ requestId: null, words: "This booking", likelyMinor: null }]);
      expect(startPayment("received", places, TODAY).amount).toBe("");
    }
  });

  it("starts with what is left once the client's bank payment on its way has come, and with no sum where that is nothing", () => {
    const settling = (amountMinor: number): DepositRequestView => ({ ...REQUEST, state: "processing", amountMinor, payments: [{ ...BY_CARD, state: "processing", amountMinor, amountReceivedMinor: null, paidAt: null }] });
    const first = (told: Parameters<typeof standing>[0], ...requests: readonly DepositRequestView[]): string => startPayment("received", placesFor("received", requests, view([], { schedule: standing(told) })), TODAY).amount;
    expect([first({}), first({}, settling(322_245)), first({}, settling(100_000)), first({}, settling(500_000))]).toEqual(["3222.45", "", "2222.45", ""]);
    expect(first({ heldMinor: 100_000 }, settling(122_245))).toBe("1000.00");
    // A request made since: what is on its way for the one before it comes off that, too.
    const before = { ...settling(20_000), id: EARLIER, cancelledAt: "2026-10-27T11:00:00.000Z" };
    expect(placesFor("received", [REQUEST, before], view([]))[0]).toMatchObject({ requestId: DEPOSIT, likelyMinor: 42_500 });
    expect(placesFor("received", [REQUEST, { ...before, payments: settling(62_500).payments }], view([]))[0]).toMatchObject({ requestId: DEPOSIT, likelyMinor: null });
  });

  it("starts with what is left of the agreed payment that was asked for, also where money for it was written down beside the request", () => {
    const beside = (minor: number, sum: number): string =>
      startPayment("received", placesFor("received", [{ ...REQUEST, amountMinor: sum }], view([payment({ amountMinor: minor, depositRequestId: null })], { schedule: standing({ heldMinor: minor }) })), TODAY).amount;
    expect([beside(100_000, 322_245), beside(322_244, 322_245), beside(322_245, 322_245)]).toEqual(["2222.45", "0.01", ""]);
    // One for another sum is for a later payment, or a part: never more than is left of them all.
    expect([beside(322_245, 644_490), beside(966_735, 644_490), beside(1_288_980, 644_490)]).toEqual(["6444.90", "3222.45", ""]);
    // What is on record against the request itself is taken off once.
    const against = view([payment({ amountMinor: 100_000 })], { schedule: standing({ heldMinor: 100_000 }) });
    expect(startPayment("received", placesFor("received", [{ ...REQUEST, amountMinor: 322_245 }], against), TODAY).amount).toBe("2222.45");
  });

  it("starts with no sum once the event is off, as nothing is asked for any more", () => {
    const off = view([payment({ amountMinor: 20_000 })], { schedule: standing({ goingAhead: false, heldMinor: 20_000 }) });
    expect(placesFor("received", [REQUEST], off)).toEqual([
      { requestId: DEPOSIT, words: "The deposit of £625.00", likelyMinor: null }, { requestId: null, words: "Something else on this booking", likelyMinor: null },
    ]);
    // What to give back is what is there.
    expect(placesFor("given_back", [REQUEST], off)[0]?.likelyMinor).toBe(20_000);
  });

  it("offers the deposit exactly while the page says that it is still due, whichever of its two reads is the older", () => {
    const refunded: DepositRequestView = { ...REQUEST, state: "refunded", payments: [{ ...BY_CARD, state: "refunded", amountRefundedMinor: 62_500 }] };
    const part = view([payment({ amountMinor: 20_000 })]);
    // The card payment was given back in full, and the venue holds a part itself: the rest is due, and has its place.
    expect(startPayment("received", placesFor("received", [refunded], part), TODAY)).toMatchObject({ requestId: DEPOSIT, amount: "425.00" });
    // With nothing held it is given back; and one that the records meet is paid, whatever the older read said.
    for (const [request, records] of [[refunded, view([])], [REQUEST, view([payment()])]] as const) {
      expect(placesFor("received", [request], records)).toEqual([{ requestId: null, words: "This booking", likelyMinor: null }]);
    }
  });

  it("takes money given back from where the records say it is held, and from nowhere else", () => {
    const requests = [{ ...REQUEST, id: EARLIER, amountMinor: 50_000, cancelledAt: "2026-10-26T11:00:00.000Z" }, REQUEST];
    const records = view([payment(), payment({ depositRequestId: null, amountMinor: 10_000 }), payment({ depositRequestId: EARLIER, takenBack: TAKEN })]);
    expect(placesFor("given_back", requests, records)).toEqual([
      { requestId: DEPOSIT, words: "The deposit of £625.00, £625.00 held", likelyMinor: 62_500 },
      { requestId: null, words: "Other money on this booking, £100.00 held", likelyMinor: 10_000 },
    ]);
    expect(placesFor("given_back", requests, view([]))).toEqual([]);
  });

  it("moves its own amount with the place chosen, and never one that was typed", () => {
    const places = placesFor("received", [REQUEST], view([]));
    const form = startPayment("received", places, TODAY);
    const [deposit, other] = places;
    if (deposit === undefined || other === undefined) throw new Error("two places");
    expect(movedTo(form, places, other)).toMatchObject({ requestId: null, amount: "" });
    expect(movedTo(movedTo(form, places, other), places, deposit)).toMatchObject({ requestId: DEPOSIT, amount: "625.00" });
    expect(movedTo({ ...form, amount: "300" }, places, other)).toMatchObject({ requestId: null, amount: "300" });
  });

  it("names no place for somebody who was never shown the one that is on offer now, until they choose", () => {
    const before = placesFor("received", [], view([]));
    const after = placesFor("received", [REQUEST], view([]));
    const form = { ...startPayment("received", before, TODAY), amount: "625" };
    expect(placeNamed(form, before)).toEqual(before[0]);
    expect(placeNamed(form, after)).toBeNull();
    expect(paymentBody(form, after)).toEqual({ fault: { field: "place", words: "Say what this money was for." } });
    for (const place of after) {
      const chosen = movedTo(form, after, place);
      expect(placeNamed(chosen, after)).toBe(place);
      expect(paymentBody(chosen, after)).toMatchObject({ body: { depositRequestId: place.requestId, amountMinor: 62_500 } });
    }
    // Where the deposit went again, the form stands as it began; and a choice made stands beside a new place.
    expect(placeNamed(form, before)).toEqual(before[0]);
    const other = movedTo(startPayment("received", after, TODAY), after, { requestId: null, words: "", likelyMinor: null });
    expect(placeNamed(other, placesFor("received", [{ ...REQUEST, id: EARLIER }], view([])))?.requestId).toBeNull();
  });

  it("goes by places alone: one that is part paid by now is still the one the form began with", () => {
    const form = startPayment("received", placesFor("received", [REQUEST], view([])), TODAY);
    expect(placeNamed(form, placesFor("received", [REQUEST], view([payment({ amountMinor: 20_000 })])))?.requestId).toBe(DEPOSIT);
  });

  it("asks where money given back was taken from once there is another place it can come from", () => {
    const deposit = payment(), other = payment({ depositRequestId: null, amountMinor: 10_000 });
    const form = startPayment("given_back", placesFor("given_back", [REQUEST], view([other])), TODAY);
    const both = placesFor("given_back", [REQUEST], view([deposit, other]));
    expect(paymentBody(form, both)).toEqual({ fault: { field: "place", words: "Say where this money was taken from." } });
    // Only one is left, and it is the one the form began with.
    const two = startPayment("given_back", both, TODAY);
    expect(placeNamed(two, placesFor("given_back", [REQUEST], view([deposit])))?.requestId).toBe(DEPOSIT);
  });
});

describe("what a payment form sends, and what it stops", () => {
  const places = placesFor("received", [REQUEST], view([]));
  const form = startPayment("received", places, TODAY);
  const fault = (overrides: Partial<PaymentForm>): unknown => paymentBody({ ...form, ...overrides }, places);

  it("reads an amount as it is written, a thousands comma included", () => {
    expect(paymentAmount("1,250.50")).toBe(125_050);
    expect(paymentAmount("0")).toBeNull();
    expect(paymentAmount("42,50")).toBeNull();
    expect(amountRefusal("0.00")).toBe("Enter an amount above nought.");
    expect(amountRefusal("")).toBe("Enter the amount in pounds, like 625 or 1,250.50.");
    expect(amountRefusal("42,50")).toBe("Enter the amount in pounds, like 625 or 1,250.50. A comma is for thousands, as in 2,800. The pence come after a point, as in 42.50.");
  });

  it("names the field that is wrong, and what is wrong with it", () => {
    expect(fault({ amount: "42,50" })).toMatchObject({ fault: { field: "amount" } });
    expect(fault({ amount: "1,000,000.01" })).toEqual({ fault: { field: "amount", words: "The most that can be entered is £1,000,000." } });
    expect(fault({ paidOn: "" })).toEqual({ fault: { field: "day", words: "Choose the day the money moved." } });
    expect(fault({ requestId: EARLIER })).toEqual({ fault: { field: "place", words: "Say what this money was for." } });
  });

  it("stops a whole card number before it leaves the page, in the reference and in the note", () => {
    const words = "This looks like a card number. Never write one here: the last four digits are enough. If it is something else, put a word between the numbers.";
    expect(fault({ reference: "4242 4242 4242 4242" })).toEqual({ fault: { field: "reference", words } });
    expect(fault({ note: "paid with 4242424242424242" })).toEqual({ fault: { field: "note", words } });
    expect(fault({ reference: "card ending 4242" })).toHaveProperty("body");
  });

  it("wants a reason to take a record back, and the words of it when it is another one", () => {
    const back: TakeBackForm = { kind: "take back", paymentId: "x", reason: null, note: "" };
    expect(takeBackBody(back)).toEqual({ fault: { field: "reason", words: "Choose why the record is taken back." } });
    expect(takeBackBody({ ...back, reason: "other", note: "  " })).toEqual({ fault: { field: "note", words: "Say why the record is taken back." } });
    expect(takeBackBody({ ...back, reason: "entered_twice" })).toEqual({ body: { reason: "entered_twice", note: "" } });
  });
});

describe("the records, in the booker's words", () => {
  it("says the money, the way and the day", () => {
    expect(paymentLine(payment())).toBe("£625.00 received by bank transfer on Tue 27 Oct 2026");
    expect(paymentLine(payment({ direction: "given_back", method: "cash", amountMinor: 5_000 }))).toBe("£50.00 given back in cash on Tue 27 Oct 2026");
  });

  it("counts what is held without the records taken back, place by place", () => {
    const records = view([payment(), payment({ takenBack: TAKEN }), payment({ direction: "given_back", amountMinor: 12_500 }), payment({ depositRequestId: null, amountMinor: 1_000 })]);
    expect(heldOn(DEPOSIT, records)).toBe(50_000);
    expect(heldOn(null, records)).toBe(1_000);
    expect(records.heldMinor).toBe(51_000);
    expect(heldWords(records)).toBe("£635.00 received and £125.00 given back: the venue holds £510.00 of the £2,500.00 accepted.");
    expect(heldWords(view([payment()]))).toBe("The venue holds £625.00 of the £2,500.00 accepted.");
    expect(heldWords(view([payment()], { acceptedTotalMinor: null }))).toBe("The venue holds £625.00.");
  });

  it("does not say again what is held of it all where the agreed payments stand above: only what was given back, and what came by card", () => {
    const agreed = (heldMinor: number) => ({ schedule: standing({ heldMinor }) });
    expect(heldWords(view([payment()], agreed(62_500)))).toBeNull();
    expect(heldWords(view([payment()], agreed(384_745)))).toBe("£3,222.45 of what is on record came by card on the client's link.");
    const back = [payment(), payment({ direction: "given_back", amountMinor: 12_500 })];
    expect(heldWords(view(back, agreed(50_000)))).toBe("£625.00 received and £125.00 given back.");
    expect(heldWords(view(back, agreed(372_245)))).toBe("£625.00 received and £125.00 given back. £3,222.45 of what is on record came by card on the client's link.");
  });

  it("gives them in the order they were written down, whatever day the money moved", () => {
    const first = payment({ paidOn: "2026-10-27", recordedAt: "2026-10-27T12:00:00.000Z" });
    const second = payment({ paidOn: "2026-10-20", recordedAt: "2026-10-27T13:00:00.000Z" });
    expect(recordsOn(DEPOSIT, view([second, first])).map(({ id }) => id)).toEqual([first.id, second.id]);
  });

  it("puts a new record where its day belongs, and a changed one in its own place", () => {
    const newer = payment({ paidOn: "2026-10-28" });
    const older = payment({ paidOn: "2026-10-20" });
    const both = view([newer, older]);
    const between = payment({ paidOn: "2026-10-25" });
    expect(withPayment(both, between).payments.map(({ id }) => id)).toEqual([newer.id, between.id, older.id]);
    const back = withPayment(both, { ...newer, takenBack: TAKEN });
    expect(back.payments.map(({ id }) => id)).toEqual([newer.id, older.id]);
    expect(back.heldMinor).toBe(62_500);
  });

  it("says who took a record back and why, and leaves another reason to its note", () => {
    expect(takenBackWords(TAKEN)).toBe("Taken back by Ben Ross, Wed 28 Oct, 09:10. The amount was wrong.");
    expect(takenBackWords({ ...TAKEN, reason: "other", note: "Sent to us by mistake" })).toBe("Taken back by Ben Ross, Wed 28 Oct, 09:10.");
  });

  it("asks about each thing in a sentence of its own", () => {
    expect(checkWords({ kind: "over_total", key: "a", acceptedTotalMinor: 250_000, heldMinor: 300_000, currency: "GBP" }))
      .toBe("With this the venue would hold £3,000.00, more than the £2,500.00 the client accepted.");
    const due = { kind: "deposit_still_due", key: "b", depositMinor: 62_500, dueMinor: 62_500, currency: "GBP" } as const;
    expect(checkWords(due)).toBe("The deposit of £625.00 is still due, and this is exactly that amount. Written down as something else, it leaves the deposit unpaid.");
    expect(checkWords({ ...due, dueMinor: 42_500 })).toMatch(/^£425\.00 of the £625\.00 deposit is still due, and this is exactly that amount\./u);
    expect(checkWords({ kind: "long_ago", key: "c", paidOn: "2026-01-05" })).toBe("Mon 5 Jan 2026 is more than 180 days ago.");
    const card = { kind: "paid_by_card", key: "d", paidMinor: 322_245, heldMinor: 322_245, paidOn: "2027-03-04", currency: "GBP" } as const;
    expect(checkWords(card)).toBe("The client paid £3,222.45 by card on 4 March 2027. Is this other money?");
    expect(checkWords({ ...card, heldMinor: 222_245 })).toBe("The venue holds £2,222.45 of the £3,222.45 that the client paid by card on 4 March 2027. Is this other money?");
    // Not said to be paid while it can still fail.
    expect(checkWords({ ...card, onItsWay: true })).toBe("A bank payment of £3,222.45 from the client has been on its way since 4 March 2027, and can still fail. Is this other money?");
  });

  it("gives each record the money may be already a line of its own: the day, the way, its reference and who wrote it down", () => {
    const again = { kind: "same_again", key: "b", paidOn: "2026-10-26", method: "bank_transfer", reference: "FT 0099", sameReference: true, recordedBy: "Ada Fraser" } as const;
    expect(alikeWords(again)).toBe("Mon 26 Oct 2026 by bank transfer, with the same reference (FT 0099), written down by Ada Fraser");
    expect(alikeWords({ ...again, sameReference: false })).toBe("Mon 26 Oct 2026 by bank transfer, with another reference (FT 0099), written down by Ada Fraser");
    // Where the new one has none, there is nothing to compare; where the old one has none, nothing to show.
    expect(alikeWords({ ...again, sameReference: null })).toBe("Mon 26 Oct 2026 by bank transfer, with the reference FT 0099, written down by Ada Fraser");
    expect(alikeWords({ ...again, sameReference: null, reference: null, method: "cash" })).toBe("Mon 26 Oct 2026 in cash, written down by Ada Fraser");
    expect(alikeWords({ ...again, reference: "Cheque 000482, Clydesdale Bank, Buchanan Street" })).toContain("(Cheque 000482, Clydesdale Bank, Buchana…)");
    expect(alikeLead("received")).toBe("The same amount is on record already:");
    expect(alikeLead("given_back")).toBe("The same amount is on record as given back already:");
    expect([moreAlikeWords(1), moreAlikeWords(3)]).toEqual(["1 more like these is asked about next.", "3 more like these are asked about next."]);
  });

  it("says what a kept press did to the client's card page", () => {
    const kept = (cardPage: PaymentWritten["cardPage"], one = payment()): string => keptWords({ payment: one, cardPage });
    expect(kept("none")).toBe("£625.00 received is on record.");
    expect(kept("closed")).toBe("£625.00 received is on record. The card page the client had open is closed.");
    expect(kept("paid")).toContain("one of the two may have to go back");
    expect(kept("open")).toContain("could not be closed");
    expect(kept("none", payment({ takenBack: TAKEN }))).toBe("The record of £625.00 received is taken back. It counts for nothing now.");
    // Taking back a record of money given back can leave the deposit paid, and the card page to be closed.
    expect(kept("open", payment({ direction: "given_back", takenBack: TAKEN })))
      .toMatch(/^The record of £625\.00 given back is taken back\. It counts for nothing now\. The card page the client had open could not be closed\./u);
  });
});

describe("money given back, with the payment that it was of", () => {
  const TRANSFER: ReturnablePayment = { kind: "recorded", id: "3a6d4f7e-1d0b-4e37-9a38-7b1f2f0c9d11", amountMinor: 30_000, method: "bank_transfer", paidOn: "2026-10-26", leftMinor: 30_000, depositRequestId: null };
  const CARD: ReturnablePayment = { kind: "card", id: BY_CARD.id, amountMinor: 62_500, method: "card", paidOn: "2026-10-27", leftMinor: 52_500, depositRequestId: DEPOSIT };
  const CASH: ReturnablePayment = { ...TRANSFER, id: "4a6d4f7e-1d0b-4e37-9a38-7b1f2f0c9d11", method: "cash", amountMinor: 5_000, leftMinor: 5_000 };
  const places = (...returnable: readonly ReturnablePayment[]) => placesFor("given_back", [REQUEST], view([], { returnable: [...returnable] }));
  const start = (...returnable: readonly ReturnablePayment[]): PaymentForm => startPayment("given_back", places(...returnable), TODAY);

  it("is chosen among the payments by sum, way and day, with what is left of one that is not whole any more", () => {
    expect(places(CARD, TRANSFER)).toEqual([
      { requestId: DEPOSIT, of: { kind: "card", id: CARD.id }, words: "£625.00 by card on the client's link on Tue 27 Oct 2026, £525.00 of it left", likelyMinor: 52_500 },
      { requestId: null, of: { kind: "recorded", id: TRANSFER.id }, words: "£300.00 by bank transfer on Mon 26 Oct 2026", likelyMinor: 30_000 },
    ]);
    expect(places()).toEqual([]);
  });

  it("is of the only one there is, and of several is never guessed", () => {
    expect(start(CARD)).toMatchObject({ amount: "525.00", requestId: DEPOSIT, of: { kind: "card", id: CARD.id } });
    expect(paymentBody(start(CARD), places(CARD))).toEqual({ body: {
      direction: "given_back", amountMinor: 52_500, method: "bank_transfer", paidOn: TODAY, depositRequestId: DEPOSIT, returnOf: { kind: "card", id: CARD.id }, reference: "", note: "",
    } });
    const [both, form] = [places(CARD, TRANSFER), start(CARD, TRANSFER)];
    expect([form.amount, placeNamed(form, both)]).toEqual(["", null]);
    expect(paymentBody({ ...form, amount: "100" }, both)).toEqual({ fault: { field: "place", words: "Say which payment it was." } });
    const [, transfer] = both;
    if (transfer === undefined) throw new Error("two payments");
    expect(movedTo(form, both, transfer)).toMatchObject({ amount: "300.00", requestId: null, of: { kind: "recorded", id: TRANSFER.id } });
    expect(paymentBody(movedTo({ ...form, amount: "100" }, both, transfer), both)).toMatchObject({ body: { amountMinor: 10_000, depositRequestId: null, returnOf: { kind: "recorded", id: TRANSFER.id } } });
  });

  it("asks again where a payment has come since that the form never offered, and where the one it named is gone", () => {
    expect(placeNamed(start(CARD), places(CARD, TRANSFER))).toBeNull();
    expect(placeNamed(start(CARD), places(TRANSFER))).toBeNull();
  });

  it("is recorded of one payment as far as that goes, and the form opens again with the rest and the others", () => {
    const all = places(TRANSFER, CARD), [transfer, card] = all;
    if (transfer === undefined || card === undefined) throw new Error("two payments");
    const form = { ...movedTo(start(TRANSFER, CARD), all, transfer), amount: "500", note: "By phone", method: "cheque" as const };
    const over = overLeft(form, all);
    expect(over).toEqual({ leftMinor: 30_000, overMinor: 20_000, others: [card] });
    expect(over === null ? null : overWords(over, "GBP")).toBe("Only £300.00 is left of that payment. That much is recorded of it first, and the form then opens again for the other £200.00.");
    const sent = paymentBody(form, all);
    expect(sent).toMatchObject({ body: { amountMinor: 30_000, returnOf: { kind: "recorded", id: TRANSFER.id }, note: "By phone" } });
    // One is left to choose, so it is chosen; the day, the way and the words are the same money's.
    expect("rest" in sent ? sent.rest : null).toEqual({ ...form, amount: "200.00", requestId: DEPOSIT, of: { kind: "card", id: CARD.id }, chosen: false, offered: [CARD.id] });
    const three = places(TRANSFER, CARD, CASH);
    const more = paymentBody({ ...form, offered: three.map((place) => place.of?.id ?? null) }, three);
    expect("rest" in more ? more.rest : null).toMatchObject({ amount: "200.00", requestId: null, chosen: false, offered: [CARD.id, CASH.id] });
    expect("rest" in more ? more.rest?.of : null).toBeUndefined();
    // What is left is enough: nothing is split.
    expect(overLeft({ ...form, amount: "300" }, all)).toBeNull();
    expect(paymentBody({ ...form, amount: "300" }, all)).not.toHaveProperty("rest");
  });

  it("is each of them where it is all that is left of them: it begins with the first, and nobody has to say which", () => {
    const all = places(TRANSFER, CARD), [transfer, card] = all;
    const form = { ...start(TRANSFER, CARD), amount: "825.00" };
    expect(placeNamed(form, all)).toBe(transfer);
    expect(overLeft(form, all)).toEqual({ leftMinor: 30_000, overMinor: 52_500, others: [card] });
    const sent = paymentBody(form, all);
    expect(sent).toMatchObject({ body: { amountMinor: 30_000, returnOf: { kind: "recorded", id: TRANSFER.id } }, rest: { amount: "525.00", of: { kind: "card", id: CARD.id } } });
    // Of three it goes on by itself.
    const three = places(TRANSFER, CARD, CASH), most = { ...start(TRANSFER, CARD, CASH), amount: "875.00" };
    const first = paymentBody(most, three), second = "rest" in first && first.rest !== undefined ? paymentBody(first.rest, places(CARD, CASH)) : null;
    expect(second).toMatchObject({ body: { returnOf: { kind: "card", id: CARD.id } }, rest: { of: { kind: "recorded", id: CASH.id } } });
    // A penny less, and it has to be said; nor is another put in the place of one that was named and is gone.
    expect(placeNamed({ ...form, amount: "824.99" }, all)).toBeNull();
    expect(placeNamed({ ...form, chosen: true, of: { kind: "recorded", id: CASH.id } }, all)).toBeNull();
    // Of what an older API says is held in two places, nobody can say that it is each of them.
    const held = all.map(({ requestId, words, likelyMinor }) => ({ requestId, words, likelyMinor }));
    expect(placeNamed({ ...form, chosen: true, requestId: CASH.id }, held)).toBeNull();
  });

  it("is refused where it is more than is left of all of them", () => {
    const [only] = places(TRANSFER), both = places(TRANSFER, CARD);
    if (only === undefined || both[0] === undefined) throw new Error("a payment");
    expect(paymentBody({ ...start(TRANSFER), amount: "300.01" }, [only])).toEqual({ fault: { field: "amount", words: "Only £300.00 is left of that payment." } });
    expect(paymentBody({ ...movedTo(start(TRANSFER, CARD), both, both[0]), amount: "825.01" }, both)).toEqual({ fault: { field: "amount", words: "Only £825.00 is left of these payments together." } });
    expect(paymentBody({ ...movedTo(start(TRANSFER, CARD), both, both[0]), amount: "825" }, both)).toHaveProperty("rest");
  });

  it("is asked for where it was held, as before, by an API that takes no answer to which payment it was", () => {
    const records = view([payment()]);
    const [form, held] = [startPayment("given_back", placesFor("given_back", [REQUEST], records), TODAY), placesFor("given_back", [REQUEST], records)];
    expect(held[0]?.words).toBe("The deposit of £625.00, £625.00 held");
    expect(paymentBody(form, held)).toEqual({ body: { direction: "given_back", amountMinor: 62_500, method: "bank_transfer", paidOn: TODAY, depositRequestId: DEPOSIT, reference: "", note: "" } });
    // That API says itself when it is too much.
    expect(paymentBody({ ...form, amount: "900" }, held)).toMatchObject({ body: { amountMinor: 90_000 } });
  });

  it("is said afterwards of one payment alone, never guessed among several", () => {
    const back = payment({ direction: "given_back", amountMinor: 5_000, depositRequestId: null });
    expect(startWhich({ ...back, couldBe: [TRANSFER, CASH] })).toEqual({ kind: "which", paymentId: back.id, of: null });
    expect(startWhich({ ...back, couldBe: [CASH] })).toEqual({ kind: "which", paymentId: back.id, of: { kind: "recorded", id: CASH.id } });
    expect(sayWhichBody({ kind: "which", paymentId: back.id, of: null }, [TRANSFER, CASH])).toEqual({ fault: { field: "place", words: "Say which payment it was." } });
    expect(sayWhichBody(startWhich({ ...back, couldBe: [CASH] }), [CASH])).toEqual({ body: { returnOf: { kind: "recorded", id: CASH.id } } });
    // The one it named cannot have been it any more.
    expect(sayWhichBody(startWhich({ ...back, couldBe: [CASH] }), [TRANSFER])).toHaveProperty("fault");
  });

  it("stands in the list with the rest, the newest money first, and the sums are of the venue's own money alone", () => {
    const mine = payment({ paidOn: "2026-10-26" });
    const ofCard = payment({ direction: "given_back", amountMinor: 10_000, paidOn: "2026-10-27", returnOf: CARD });
    const old = payment({ paidOn: "2026-10-20" });
    const records = { ...view([old, mine]), cardReturns: [ofCard] };
    expect(allRecords(records).map(({ id }) => id)).toEqual([ofCard.id, mine.id, old.id]);
    expect(heldOn(DEPOSIT, records)).toBe(125_000);
    // With nothing of its own there is no sum of the venue's own to say.
    expect(heldWords({ ...view([]), cardReturns: [ofCard] })).toBeNull();
    expect(heldWords({ ...view([], { schedule: standing({ heldMinor: 52_500 }) }), cardReturns: [ofCard] })).toBe("£525.00 of what is on record came by card on the client's link.");
  });

  it("is told with its payment, and what is still to be recorded of it", () => {
    const back = payment({ direction: "given_back", amountMinor: 30_000, returnOf: TRANSFER });
    const kept: PaymentWritten = { payment: back, cardPage: "none" };
    expect(keptWords(kept)).toBe("£300.00 given back is on record, of the £300.00 by bank transfer on Mon 26 Oct 2026.");
    expect(keptWords(kept, { ...start(CARD), amount: "200.00" })).toBe("£300.00 given back is on record, of the £300.00 by bank transfer on Mon 26 Oct 2026. The other £200.00 is still to be recorded.");
  });

  it("takes all of them as the press's own answer gives them, so that nothing waits for another read", () => {
    const [before, after] = [view([payment()]), { ...view([payment({ takenBack: TAKEN })]), returnable: [] }];
    const made = payment({ direction: "given_back", returnOf: CARD });
    expect(afterPress(before, { payment: made, cardPage: "none", payments: after })).toEqual(after);
    // An older API gives the one record, and the page puts it in its place.
    expect(afterPress(before, { payment: made, cardPage: "none" }).payments).toHaveLength(2);
  });

  it("asks whether it is the money that the card company gave back itself", () => {
    expect(checkWords({ kind: "refunded_by_card", key: "k", refundedMinor: 10_000, refundedOn: "2026-10-28", currency: "GBP" }))
      .toBe("Stripe has given back £100.00 of this payment itself, last on 28 October 2026. Is this other money?");
  });
});
