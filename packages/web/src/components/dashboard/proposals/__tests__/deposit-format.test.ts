import { describe, expect, it } from "vitest";
import type { DepositPaymentView, DepositRequestView, ProposalPayments, RecordedPayment } from "@omnitwin/types";
import {
  depositAskedWords, depositStanding, depositStandingWords, depositStateWords, depositWithdrawable, earlierNeedsSight, earlierRequestWords, moneyOnRecord, pageLeftOpen,
  parsePercentToBasisPoints, previewPercent,
} from "../deposit-format.js";
import { withPayment } from "../payment-format.js";
import { standing } from "../../../../test/agreed-payments.js";

const REQUEST: DepositRequestView = {
  id: "8c6d4f7e-1d0b-4e37-9a38-7b1f2f0c9d11",
  state: "requested",
  basis: "percent",
  percentBasisPoints: 2_500,
  amountMinor: 62_500,
  currency: "GBP",
  quoteTotalMinor: 250_000,
  proposalVersion: 1,
  createdAt: "2026-10-27T10:00:00.000Z",
  cancelledAt: null,
  payments: [],
};

function attempt(overrides: Partial<DepositPaymentView>): DepositPaymentView {
  return {
    id: "2a6d4f7e-1d0b-4e37-9a38-7b1f2f0c9d11", state: "open", amountMinor: 62_500, currency: "GBP", amountReceivedMinor: null,
    amountRefundedMinor: 0, failureMessage: null, createdAt: "2026-10-27T11:00:00.000Z", paidAt: null, lastEventAt: null, ...overrides,
  };
}

describe("the deposit where every link the client had is closed", () => {
  const without = (payments: DepositPaymentView[]): string => depositStandingWords({ ...REQUEST, payments }, null, false, false, true);
  const NEW_ONE = "The client has no link that opens. Issue a new one so that they can";

  it("never says that they can pay from a link, nor that it is they who are waited for", () => {
    expect(without([])).toBe(`Not paid yet. ${NEW_ONE} pay.`);
    expect(without([attempt({ state: "failed" })])).toBe(`The client's bank payment failed. ${NEW_ONE} pay again.`);
    expect(without([attempt({ state: "expired" })])).toBe(`The payment page lapsed unpaid. ${NEW_ONE} open it again.`);
    expect(depositStandingWords({ ...REQUEST, payments: [attempt({ state: "expired" })] }, null)).toBe("The payment page lapsed unpaid. The client can open it again from their link.");
    // Archived, nothing of it is waited for in any case.
    expect(depositStandingWords(REQUEST, null, true, false, true)).toBe("Not paid.");
  });
});

describe("whether any money is on record", () => {
  const asked = (state: DepositPaymentView["state"], paidAt: string | null = null): DepositRequestView => ({ ...REQUEST, payments: [attempt({ state, paidAt })] });
  const NONE: ProposalPayments = { today: "2026-10-28", open: true, acceptedTotalMinor: 250_000, currency: "GBP", receivedMinor: 0, givenBackMinor: 0, heldMinor: 0, payments: [] };
  const PAID: RecordedPayment = {
    id: "1a6d4f7e-1d0b-4e37-9a38-7b1f2f0c9d11", direction: "received", amountMinor: 62_500, currency: "GBP", method: "bank_transfer", paidOn: "2026-10-28",
    depositRequestId: null, reference: null, note: null, wordsRemoved: false, recordedBy: "Ada Fraser", recordedAt: "2026-10-28T12:00:00.000Z", takenBack: null,
  };
  const TAKEN: RecordedPayment = { ...PAID, takenBack: { reason: "entered_twice", note: null, wordsRemoved: false, by: "Ada Fraser", at: "2026-10-28T13:00:00.000Z" } };

  it("counts a card payment, given back since or not, and one the venue wrote down and has not taken back", () => {
    const at = "2026-10-27T11:05:00.000Z";
    for (const request of [asked("paid", at), asked("refunded", at), asked("processing")]) expect(moneyOnRecord([request], null)).toBe(true);
    for (const request of [asked("open"), asked("declined"), asked("expired")]) expect(moneyOnRecord([request], NONE)).toBe(false);
    expect([moneyOnRecord([], { ...NONE, payments: [PAID] }), moneyOnRecord([], { ...NONE, payments: [TAKEN] })]).toEqual([true, false]);
  });

  it("cannot say where the venue's own payments were not read", () => {
    expect(moneyOnRecord([asked("open")], null)).toBeNull();
  });
});

describe("the deposit on the desk, in the booker's words", () => {
  it("reads a percentage in basis points, never a floating rate", () => {
    expect(parsePercentToBasisPoints("25")).toBe(2_500);
    expect(parsePercentToBasisPoints("12.5")).toBe(1_250);
    expect(parsePercentToBasisPoints("33.33%")).toBe(3_333);
    expect(parsePercentToBasisPoints("100")).toBe(10_000);
    for (const bad of ["", "0", "100.01", "12.345", "-5", "ten", "1,000"]) expect(parsePercentToBasisPoints(bad)).toBeNull();
  });

  it("previews what the API will ask for, a half penny rounding up", () => {
    expect(previewPercent(250_000, 2_500)).toBe(62_500);
    expect(previewPercent(333, 5_000)).toBe(167);
  });

  it("says what was asked for and from which accepted version", () => {
    expect(depositAskedWords(REQUEST)).toBe("£625.00, 25% of version 1's £2,500.00");
    expect(depositAskedWords({ ...REQUEST, basis: "amount", percentBasisPoints: null, amountMinor: 50_000 })).toBe("£500.00, against version 1's £2,500.00");
  });

  it("says an unpaid request on an archived proposal is not paid, as its link can no longer pay, and a settled one as before", () => {
    expect(depositStateWords(REQUEST, true)).toBe("Not paid.");
    expect(depositStateWords({ ...REQUEST, payments: [attempt({ state: "expired" })] }, true)).toBe("Not paid.");
    expect(depositStateWords({ ...REQUEST, state: "refunded", payments: [attempt({ state: "refunded" })] }, true)).toBe("Paid, then refunded in full in Stripe.");
  });

  it("says where it stands from what Stripe reported, the declines and refunds included", () => {
    expect(depositStateWords(REQUEST)).toBe("Waiting for the client. They have not opened the payment page.");
    expect(depositStateWords({ ...REQUEST, payments: [attempt({ state: "declined", failureMessage: "Your card was declined." })] }))
      .toBe("The client's last attempt was declined: Your card was declined.");
    expect(depositStateWords({ ...REQUEST, payments: [attempt({ state: "expired" })] })).toContain("lapsed unpaid");
    expect(depositStateWords({ ...REQUEST, state: "partially_refunded", payments: [attempt({ state: "partially_refunded", paidAt: "2026-10-27T11:05:00.000Z", amountRefundedMinor: 10_000 })] }))
      .toContain("£100.00 refunded in Stripe.");
    expect(depositStateWords({ ...REQUEST, state: "refunded", payments: [attempt({ state: "refunded" })] })).toBe("Paid, then refunded in full in Stripe.");
    expect(depositStateWords({ ...REQUEST, state: "mismatch", payments: [attempt({ state: "mismatch", amountReceivedMinor: 100 })] }))
      .toBe("Stripe reported £1.00 against the £625.00 asked for. Check the payment in Stripe before relying on it.");
  });

  it("never calls money paid that has not settled, nor gives an amount Stripe did not", () => {
    expect(depositStateWords({ ...REQUEST, state: "processing", payments: [attempt({ state: "processing" })] }))
      .toBe("Not paid yet: a bank payment of £625.00 is on its way. Stripe confirms it in a few working days, and until then it can still fail.");
    expect(depositStateWords({ ...REQUEST, state: "mismatch", payments: [attempt({ state: "mismatch", paidAt: "2026-10-27T11:05:00.000Z" })] }))
      .toBe("Stripe reported a payment without its amount, against the £625.00 asked for. Check the payment in Stripe before relying on it.");
    expect(depositStateWords({ ...REQUEST, state: "mismatch", payments: [attempt({ state: "mismatch", amountReceivedMinor: 62_500, currencyReceived: "EUR" })] }))
      .toBe("Stripe reported a payment in EUR, not the £625.00 asked for. Check the payment in Stripe before relying on it.");
  });

  it("knows the page a withdrawn request may have left open, for the hour a page lasts", () => {
    const gone: DepositRequestView = { ...REQUEST, state: "cancelled", cancelledAt: "2026-10-27T11:10:00.000Z", payments: [attempt({})] };
    const at = (time: string): number => Date.parse(`2026-10-27T${time}.000Z`);
    expect(pageLeftOpen(gone, at("11:59:59"))?.id).toBe(gone.payments[0]?.id);
    expect(pageLeftOpen(gone, at("12:00:00"))).toBeNull();
    expect(pageLeftOpen({ ...gone, payments: [attempt({ state: "expired" })] }, at("11:20:00"))).toBeNull();
    // One in force is meant to be open.
    expect(pageLeftOpen({ ...gone, state: "requested", cancelledAt: null }, at("11:20:00"))).toBeNull();
  });

  it("can be withdrawn while no attempt holds money, as the API decides", () => {
    expect(depositWithdrawable(REQUEST)).toBe(true);
    for (const state of ["open", "declined", "expired", "refunded", "mismatch"] as const) {
      expect(depositWithdrawable({ ...REQUEST, payments: [attempt({ state })] })).toBe(true);
    }
    for (const state of ["processing", "paid", "partially_refunded"] as const) {
      expect(depositWithdrawable({ ...REQUEST, payments: [attempt({ state })] })).toBe(false);
    }
    expect(depositWithdrawable({ ...REQUEST, state: "cancelled", cancelledAt: "2026-10-27T12:00:00.000Z" })).toBe(false);
  });
});

describe("where a deposit stands once the venue has written down money of its own", () => {
  let n = 0;
  const money = (amountMinor: number, over: Partial<RecordedPayment> = {}): RecordedPayment => {
    n += 1;
    return {
      id: `1a6d4f7e-1d0b-4e37-9a38-${String(n).padStart(12, "0")}`, direction: "received", amountMinor, currency: "GBP", method: "bank_transfer",
      paidOn: "2026-10-28", depositRequestId: REQUEST.id, reference: null, note: null, wordsRemoved: false, recordedBy: "Ada Fraser",
      recordedAt: `2026-10-28T12:00:${String(n % 60).padStart(2, "0")}.000Z`, takenBack: null, ...over,
    };
  };
  const back = (amountMinor: number): RecordedPayment => money(amountMinor, { direction: "given_back" });
  const onRecord = (...payments: readonly RecordedPayment[]): ProposalPayments => payments.reduce(withPayment, {
    today: "2026-10-28", open: true, acceptedTotalMinor: 250_000, currency: "GBP", receivedMinor: 0, givenBackMinor: 0, heldMinor: 0, payments: [],
  });
  const paidByCard = { ...REQUEST, state: "paid" as const, payments: [attempt({ state: "paid", paidAt: "2026-10-27T11:05:00.000Z", amountReceivedMinor: 62_500 })] };

  it("names the one payment that met it, and counts them where there were several", () => {
    expect(depositStandingWords(REQUEST, onRecord(money(62_500)))).toBe("Paid: £625.00 received by bank transfer on Wed 28 Oct 2026.");
    expect(depositStandingWords(REQUEST, onRecord(money(20_000), money(42_500, { method: "cash" })))).toBe("Paid: £625.00 received in 2 payments.");
    expect(depositStanding(REQUEST, onRecord(money(62_500)))).toBe("paid");
  });

  it("says what is still due after a part, and why the client's card page is shut, only while the client could pay", () => {
    const part = onRecord(money(20_000));
    expect(depositStandingWords(REQUEST, part))
      .toBe("£200.00 of it is received, by the venue's own record. £425.00 is still due, and the client cannot pay that by card while part of it is recorded here.");
    expect(depositStandingWords(REQUEST, part, true)).toBe("£200.00 of it is received, by the venue's own record.");
    expect(depositStanding(REQUEST, part)).toBe("requested");
  });

  it("asks for nothing more once the event is off, and goes on saying what came and what was asked for", () => {
    const off = (...payments: readonly RecordedPayment[]): ProposalPayments => ({ ...onRecord(...payments), schedule: standing({ goingAhead: false }) });
    expect(depositStandingWords(REQUEST, off(money(20_000)))).toBe("£200.00 of it is received, by the venue's own record.");
    expect(depositStandingWords(REQUEST, off())).toBe("Not paid.");
    expect(depositStandingWords({ ...REQUEST, payments: [attempt({ state: "declined", failureMessage: "Your card was declined." })] }, off())).toBe("Not paid.");
    expect(depositStandingWords(paidByCard, off())).toMatch(/^Paid /u);
    expect(depositAskedWords(REQUEST)).toBe("£625.00, 25% of version 1's £2,500.00");
    const settling = { ...REQUEST, state: "processing" as const, payments: [attempt({ state: "processing" })] };
    expect(depositStandingWords(settling, off())).toMatch(/^Not paid yet: a bank payment of £625\.00 is on its way\./u);
  });

  it("says that a card page may still be open while the venue's own record holds money, and then not that the client cannot pay by card", () => {
    const at = Date.parse("2026-10-27T11:20:00.000Z");
    const opened = { ...REQUEST, payments: [attempt({})] };
    const part = onRecord(money(20_000));
    expect(pageLeftOpen(opened, at, part)?.id).toBe(opened.payments[0]?.id);
    expect(depositStandingWords(opened, part, false, true)).toBe("£200.00 of it is received, by the venue's own record. £425.00 is still due.");
    // Given back in full, the deposit is not to be paid again either.
    expect(pageLeftOpen(opened, at, onRecord(money(62_500), back(62_500)))).not.toBeNull();
    // Nothing written down for it, or nothing known: the page is meant to be open.
    expect(pageLeftOpen(opened, at, onRecord(money(20_000, { depositRequestId: null })))).toBeNull();
    expect(pageLeftOpen(opened, at, null)).toBeNull();
    // Stripe said that it is closed, or its hour is up.
    expect(pageLeftOpen({ ...opened, payments: [attempt({ state: "expired" })] }, at, part)).toBeNull();
    expect(pageLeftOpen(opened, Date.parse("2026-10-27T12:00:00.000Z"), part)).toBeNull();
  });

  it("says that nothing is due when the client paid the whole of it by card beside a part on record", () => {
    const words = depositStandingWords(paidByCard, onRecord(money(20_000)));
    expect(words).toMatch(/^£200\.00 of it is received, by the venue's own record\. By card: paid /u);
    expect(words).toMatch(/Both are on record, so one of the two may have to go back\.$/u);
    expect(words).not.toContain("due");
    const settling = { ...REQUEST, state: "processing" as const, payments: [attempt({ state: "processing" })] };
    expect(depositStandingWords(settling, onRecord(money(20_000)))).not.toContain("still due");
  });

  it("goes on asking for the rest once the card payment was given back beside a part on record, and says nothing more has to go back", () => {
    const given = attempt({ state: "refunded", paidAt: "2026-10-27T11:05:00.000Z", amountReceivedMinor: 62_500, amountRefundedMinor: 62_500 });
    const request = { ...REQUEST, state: "requested" as const, payments: [given] };
    const part = onRecord(money(20_000));
    expect(depositStanding(request, part)).toBe("requested");
    expect(depositStandingWords(request, part)).toBe(
      "£200.00 of it is received, by the venue's own record. £425.00 is still due, and the client cannot pay that by card while part of it is recorded here. By card: paid, then refunded in full in Stripe.");
    expect(depositStandingWords(request, onRecord(money(20_000), money(42_500, { method: "card" })))).toBe("Paid: £625.00 received in 2 payments. By card: paid, then refunded in full in Stripe.");
    // The part went back too, or was never there: the deposit is given back, as the list says.
    for (const records of [onRecord(money(20_000), back(20_000)), onRecord()]) {
      expect(depositStanding(request, records)).toBe("refunded");
      expect(depositStandingWords(request, records)).toBe("Paid, then refunded in full in Stripe.");
    }
    expect(depositStandingWords(request, null)).toBe("Part of it is received, by the venue's own record, and the rest is still due.");
  });

  it("says that one of the two may have to go back only until as much of it has", () => {
    const refunded = (amountRefundedMinor: number): DepositRequestView => ({
      ...REQUEST, state: "partially_refunded", payments: [attempt({ state: "partially_refunded", paidAt: "2026-10-27T11:05:00.000Z", amountReceivedMinor: 62_500, amountRefundedMinor })],
    });
    const part = onRecord(money(20_000));
    expect(depositStandingWords(refunded(10_000), part)).toContain("may have to go back");
    expect(depositStandingWords(refunded(20_000), part))
      .toBe("£200.00 of it is received, by the venue's own record. By card: paid Tue 27 Oct, 11:05. £200.00 refunded in Stripe.");
  });

  it("says what went back, and is not due again for it", () => {
    expect(depositStandingWords(REQUEST, onRecord(money(62_500), back(10_000))))
      .toBe("Paid, and since then partly given back: the venue holds £525.00 by its own record.");
    expect(depositStandingWords(REQUEST, onRecord(money(62_500), back(62_500)))).toBe("Paid, then given back in full, by the venue's own record.");
    expect(depositStanding(REQUEST, onRecord(money(62_500), back(62_500)))).toBe("refunded");
  });

  it("counts nothing taken back, and nothing recorded for another deposit or for none", () => {
    const undone = money(62_500, { takenBack: { reason: "did_not_clear", note: null, wordsRemoved: false, by: "Ada Fraser", at: "2026-10-28T13:00:00.000Z" } });
    const waiting = "Waiting for the client. They have not opened the payment page.";
    expect(depositStandingWords(REQUEST, onRecord(undone))).toBe(waiting);
    expect(depositStandingWords(REQUEST, onRecord(money(62_500, { depositRequestId: null })))).toBe(waiting);
  });

  it("keeps the two sources apart, and says when both hold money", () => {
    expect(depositStandingWords(paidByCard, onRecord())).toBe("Paid Tue 27 Oct, 11:05.");
    const both = depositStandingWords(paidByCard, onRecord(money(62_500)));
    expect(both).toBe("Paid: £625.00 received by bank transfer on Wed 28 Oct 2026. By card: paid Tue 27 Oct, 11:05. Both are on record, so one of the two may have to go back.");
  });

  it("goes by what the API made of the records when this page could not read them", () => {
    expect(depositStandingWords({ ...REQUEST, state: "paid" }, null)).toBe("Paid, by the venue's own record.");
    expect(depositStandingWords({ ...REQUEST, state: "refunded" }, null)).toBe("Paid, then given back in full, by the venue's own record.");
    expect(depositStandingWords(paidByCard, null)).toBe("Paid Tue 27 Oct, 11:05.");
    expect(depositStanding({ ...REQUEST, state: "paid" }, null)).toBe("paid");
  });

  it("cannot be withdrawn while the venue holds money for it, and can once it went back", () => {
    expect(depositWithdrawable(REQUEST, onRecord(money(100)))).toBe(false);
    expect(depositWithdrawable(REQUEST, onRecord(money(100), back(100)))).toBe(true);
    expect(depositWithdrawable(REQUEST, onRecord())).toBe(true);
  });

  it("keeps a withdrawn request in sight while money stands on it", () => {
    const withdrawn: DepositRequestView = { ...REQUEST, state: "cancelled", cancelledAt: "2026-10-28T09:00:00.000Z" };
    const at = Date.parse("2026-10-29T09:00:00.000Z");
    expect(earlierNeedsSight(withdrawn, at, onRecord())).toBe(false);
    expect(earlierNeedsSight(withdrawn, at, onRecord(money(20_000)))).toBe(true);
    expect(earlierRequestWords(withdrawn, onRecord(money(62_500))))
      .toBe("Withdrawn Wed 28 Oct, 09:00. Paid: £625.00 received by bank transfer on Wed 28 Oct 2026.");
    expect(earlierRequestWords(withdrawn, onRecord())).toBe("Withdrawn Wed 28 Oct, 09:00.");
  });
});

describe("a card payment that the venue gave back itself", () => {
  const PAID_BY_CARD = attempt({ state: "partially_refunded", paidAt: "2026-10-27T11:05:00.000Z", amountReceivedMinor: 62_500, amountRefundedMinor: 30_000 });
  const WHOLE = { ...PAID_BY_CARD, state: "refunded" as const, amountRefundedMinor: 62_500 };
  const back = (amountMinor: number, over: Partial<RecordedPayment> = {}): RecordedPayment => ({
    id: "5a6d4f7e-1d0b-4e37-9a38-7b1f2f0c9d11", direction: "given_back", amountMinor, currency: "GBP", method: "bank_transfer", paidOn: "2026-10-28", depositRequestId: REQUEST.id,
    reference: null, note: null, wordsRemoved: false, recordedBy: "Ada Fraser", recordedAt: "2026-10-28T12:00:00.000Z", takenBack: null,
    returnOf: { kind: "card", id: PAID_BY_CARD.id, amountMinor: 62_500, method: "card", paidOn: "2026-10-27" }, ...over,
  });
  const words = (payment: DepositPaymentView, ...cardReturns: readonly RecordedPayment[]): string => depositStandingWords({ ...REQUEST, state: payment.state === "refunded" ? "refunded" : "partially_refunded", payments: [payment] }, {
    today: "2026-10-28", open: true, acceptedTotalMinor: 250_000, currency: "GBP", receivedMinor: 0, givenBackMinor: 0, heldMinor: 0, payments: [], returnable: [], ...(cardReturns.length === 0 ? {} : { cardReturns: [...cardReturns] }),
  });

  it("is never said to have been refunded in Stripe, which knows nothing of it", () => {
    expect(words(PAID_BY_CARD, back(30_000))).toBe("Paid Tue 27 Oct, 11:05. £300.00 given back by the venue itself.");
    expect(words(PAID_BY_CARD, back(20_000))).toBe("Paid Tue 27 Oct, 11:05. £100.00 refunded in Stripe and £200.00 given back by the venue itself.");
    expect(words(WHOLE, back(62_500))).toBe("Paid, then given back in full, by the venue's own record.");
    expect(words(WHOLE, back(20_000))).toBe("Paid, then given back in full, £200.00 of it by the venue's own record.");
  });

  it("is Stripe's own where no record of the venue's names it, or the one that did was taken back", () => {
    const undone = back(30_000, { takenBack: { reason: "entered_twice", note: null, wordsRemoved: false, by: "Ada Fraser", at: "2026-10-28T13:00:00.000Z" } });
    const ofAnother = back(30_000, { returnOf: { kind: "card", id: "6a6d4f7e-1d0b-4e37-9a38-7b1f2f0c9d11", amountMinor: 62_500, method: "card", paidOn: "2026-10-27" } });
    for (const records of [[], [undone], [ofAnother]]) expect(words(PAID_BY_CARD, ...records)).toBe("Paid Tue 27 Oct, 11:05. £300.00 refunded in Stripe.");
    expect(words(WHOLE)).toBe("Paid, then refunded in full in Stripe.");
  });

  it("is nobody's in particular while the venue's records cannot be read", () => {
    expect(depositStandingWords({ ...REQUEST, state: "partially_refunded", payments: [PAID_BY_CARD] }, null)).toBe("Paid Tue 27 Oct, 11:05. £300.00 given back.");
    expect(depositStandingWords({ ...REQUEST, state: "refunded", payments: [WHOLE] }, null)).toBe("Paid, then given back in full.");
  });
});
