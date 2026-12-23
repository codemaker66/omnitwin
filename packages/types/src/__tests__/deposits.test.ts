import { describe, expect, it } from "vitest";
import {
  AcceptedDueSchema,
  archivedUnsignedNote,
  archivedUnsignedVersionIn,
  DEPOSIT_REQUEST_STATES,
  RequestDepositSchema,
  depositAmount,
  depositDue,
  depositFromPercent,
  depositPaymentState,
  depositRequestState,
  formatDepositMoney,
  type DepositDue,
  type DepositPaymentFacts,
  type DepositPaymentState,
} from "../deposits.js";

const NONE: DepositPaymentFacts = {
  amountMinor: 50_000, currency: "GBP", amountReceivedMinor: null, currencyReceived: null, amountRefundedMinor: 0,
  paidAt: null, processingAt: null, declinedAt: null, failedAt: null, expiredAt: null,
};
const AT = "2026-10-27T12:00:00.000Z";

describe("a deposit figured from the accepted quote", () => {
  it("takes a percentage in whole pence, a half penny rounding up, with no floating-point rate", () => {
    expect(depositFromPercent(250_000, 2_500)).toBe(62_500);
    expect(depositFromPercent(333, 5_000)).toBe(167); // 166.5 → 167
    expect(depositFromPercent(100_000_000, 10_000)).toBe(100_000_000);
    expect(depositFromPercent(1, 1)).toBe(0);
  });

  it("refuses a rate outside 0 to 100% and a total that is not whole pence", () => {
    expect(() => depositFromPercent(100, 10_001)).toThrow(RangeError);
    expect(() => depositFromPercent(100, 0.5)).toThrow(RangeError);
    expect(() => depositFromPercent(10.5, 100)).toThrow(RangeError);
  });

  it("is never more than the total, never less than Stripe charges, and needs a quote", () => {
    const quote = { totalMinor: 250_000, currency: "GBP" as const };
    expect(depositAmount({ basis: "amount", amountMinor: 50_000 }, quote)).toEqual({ ok: true, amountMinor: 50_000 });
    expect(depositAmount({ basis: "percent", percentBasisPoints: 2_000 }, quote)).toEqual({ ok: true, amountMinor: 50_000 });
    expect(depositAmount({ basis: "amount", amountMinor: 250_001 }, quote)).toEqual({ ok: false, refusal: "over_total" });
    expect(depositAmount({ basis: "amount", amountMinor: 29 }, quote)).toEqual({ ok: false, refusal: "under_minimum" });
    expect(depositAmount({ basis: "percent", percentBasisPoints: 1 }, { totalMinor: 1_000, currency: "GBP" })).toEqual({ ok: false, refusal: "under_minimum" });
    expect(depositAmount({ basis: "amount", amountMinor: 100 }, null)).toEqual({ ok: false, refusal: "no_quote" });
    expect(depositAmount({ basis: "amount", amountMinor: 100 }, { totalMinor: 0, currency: "GBP" })).toEqual({ ok: false, refusal: "zero_total" });
  });

  it("accepts exactly one basis, with the version the screen showed, and nothing else", () => {
    expect(RequestDepositSchema.safeParse({ basis: "amount", amountMinor: 5_000, version: 2 }).success).toBe(true);
    expect(RequestDepositSchema.safeParse({ basis: "percent", percentBasisPoints: 2_500, version: 2 }).success).toBe(true);
    expect(RequestDepositSchema.safeParse({ basis: "percent", amountMinor: 5_000, version: 2 }).success).toBe(false);
    expect(RequestDepositSchema.safeParse({ basis: "amount", amountMinor: 50.5, version: 2 }).success).toBe(false);
    expect(RequestDepositSchema.safeParse({ basis: "amount", amountMinor: 5_000 }).success).toBe(false);
    expect(RequestDepositSchema.safeParse({ basis: "amount", amountMinor: 5_000, version: 2, venueId: "x" }).success).toBe(false);
  });
});

describe("a payment's state from what Stripe reported", () => {
  it("is open until Stripe says anything", () => {
    expect(depositPaymentState(NONE)).toBe("open");
  });

  it("stays paid whatever failure is reported, and reads refunds as they grow", () => {
    const paid = { ...NONE, paidAt: AT, amountReceivedMinor: 50_000, currencyReceived: "GBP" };
    expect(depositPaymentState(paid)).toBe("paid");
    expect(depositPaymentState({ ...paid, declinedAt: AT, expiredAt: AT, failedAt: AT })).toBe("paid");
    expect(depositPaymentState({ ...paid, amountRefundedMinor: 10_000 })).toBe("partially_refunded");
    expect(depositPaymentState({ ...paid, amountRefundedMinor: 50_000 })).toBe("refunded");
  });

  it("calls a payment reported without an amount a mismatch, never paid", () => {
    expect(depositPaymentState({ ...NONE, paidAt: AT })).toBe("mismatch");
  });

  it("calls a payment that is not the amount or currency asked for a mismatch, never paid", () => {
    expect(depositPaymentState({ ...NONE, paidAt: AT, amountReceivedMinor: 40_000, currencyReceived: "GBP" })).toBe("mismatch");
    expect(depositPaymentState({ ...NONE, paidAt: AT, amountReceivedMinor: 50_000, currencyReceived: "EUR" })).toBe("mismatch");
  });

  it("orders the unpaid outcomes: a failed bank payment, processing, a lapsed page, a declined card", () => {
    expect(depositPaymentState({ ...NONE, processingAt: AT, failedAt: AT })).toBe("failed");
    expect(depositPaymentState({ ...NONE, processingAt: AT, declinedAt: AT })).toBe("processing");
    expect(depositPaymentState({ ...NONE, declinedAt: AT, expiredAt: AT })).toBe("expired");
    expect(depositPaymentState({ ...NONE, declinedAt: AT })).toBe("declined");
  });

  it("gives a request the state of the attempt that settled it, else requested or cancelled", () => {
    expect(depositRequestState(false, [])).toBe("requested");
    expect(depositRequestState(true, [{ state: "expired" }])).toBe("cancelled");
    expect(depositRequestState(false, [{ state: "declined" }, { state: "paid" }])).toBe("paid");
    expect(depositRequestState(true, [{ state: "paid" }])).toBe("paid");
    expect(depositRequestState(false, [{ state: "paid" }, { state: "mismatch" }])).toBe("mismatch");
  });

  it("writes money the way the venue reads it", () => {
    expect(formatDepositMoney(62_500, "GBP")).toBe("£625.00");
  });
});

describe("money still due on the request in force, which keeps an accepted proposal accepted", () => {
  const paid = { ...NONE, paidAt: AT, amountReceivedMinor: 50_000, currencyReceived: "GBP" };
  // Each thing an attempt can come to on the client's link, and Stripe's
  // reports after it, as the request in force then stands.
  const table: [string, DepositPaymentFacts, DepositDue | null][] = [
    ["a payment page open, nothing paid", NONE, "unpaid"],
    ["a card declined", { ...NONE, declinedAt: AT }, "unpaid"],
    ["a page that lapsed unpaid", { ...NONE, expiredAt: AT }, "unpaid"],
    ["a bank payment that failed after completing", { ...NONE, processingAt: AT, failedAt: AT, amountReceivedMinor: 50_000, currencyReceived: "GBP" }, "unpaid"],
    ["a bank payment Stripe has not confirmed", { ...NONE, processingAt: AT, amountReceivedMinor: 50_000, currencyReceived: "GBP" }, "paying"],
    ["paid", paid, null],
    ["paid, with a failure reported late", { ...paid, failedAt: AT, declinedAt: AT }, null],
    ["paid, then refunded in part", { ...paid, amountRefundedMinor: 20_000 }, null],
    ["paid, then refunded in full", { ...paid, amountRefundedMinor: 50_000 }, null],
    ["paid at another amount", { ...paid, amountReceivedMinor: 40_000 }, "mismatch"],
    ["paid in another currency", { ...paid, currencyReceived: "EUR" }, "mismatch"],
    ["reported paid with no amount", { ...NONE, paidAt: AT }, "mismatch"],
  ];

  // The request in force, as the API reads it: its state from its attempts.
  const inForce = (states: readonly DepositPaymentState[]) => ({ state: depositRequestState(false, states.map((state) => ({ state }))), cancelledAt: null });
  const withdrawn = (states: readonly DepositPaymentState[]) => ({ state: depositRequestState(true, states.map((state) => ({ state }))), cancelledAt: AT });

  it.each(table)("with %s", (_, facts, due) => {
    expect(depositDue(inForce([depositPaymentState(facts)]))).toBe(due);
  });

  it("is due while any attempt leaves it unpaid, and not once one settled it", () => {
    expect(depositDue(inForce([]))).toBe("unpaid");
    expect(depositDue(inForce(["failed", "open"]))).toBe("unpaid");
    expect(depositDue(inForce(["expired", "paid"]))).toBeNull();
  });

  it("is never due on a request withdrawn, whatever its attempts came to", () => {
    expect(depositDue(withdrawn([]))).toBeNull();
    expect(depositDue(withdrawn(["open"]))).toBeNull();
    expect(depositDue(withdrawn(["paid"]))).toBeNull();
    // Withdrawn as a bank payment was on its way, or with a payment at another
    // amount: on its record (its state says so), but not in force, so not due.
    expect(withdrawn(["processing"]).state).toBe("processing");
    expect(depositDue(withdrawn(["processing"]))).toBeNull();
    expect(withdrawn(["mismatch"]).state).toBe("mismatch");
    expect(depositDue(withdrawn(["mismatch"]))).toBeNull();
    expect(depositDue(withdrawn(["partially_refunded"]))).toBeNull();
  });

  it("answers for every state a request can be in, in force or withdrawn", () => {
    const due = Object.fromEntries(DEPOSIT_REQUEST_STATES.map((state) => [state, depositDue({ state, cancelledAt: null })]));
    expect(due).toEqual({
      requested: "unpaid", processing: "paying", mismatch: "mismatch",
      paid: null, partially_refunded: null, refunded: null, cancelled: null,
    });
    expect(DEPOSIT_REQUEST_STATES.filter((state) => depositDue({ state, cancelledAt: AT }) !== null)).toEqual([]);
  });

  it("reads what the API says is due, and refuses a reason it does not know", () => {
    expect(AcceptedDueSchema.parse({ deposit: "unpaid", contract: "unsigned" })).toEqual({ deposit: "unpaid", contract: "unsigned" });
    expect(AcceptedDueSchema.parse({ deposit: null, contract: "unsigned" })).toEqual({ deposit: null, contract: "unsigned" });
    expect(AcceptedDueSchema.safeParse({ deposit: "owed", contract: null }).success).toBe(false);
  });
});

describe("the record of an archive made with the contract unsigned", () => {
  it("names the version, and is known again only in those words, trimmed", () => {
    expect(archivedUnsignedNote(2)).toBe("Archived with contract version 2 unsigned.");
    expect(archivedUnsignedVersionIn(archivedUnsignedNote(12))).toBe(12);
    expect(archivedUnsignedVersionIn(`  ${archivedUnsignedNote(3)}\n`)).toBe(3);
    expect(archivedUnsignedVersionIn(`Client asked: ${archivedUnsignedNote(1)}`)).toBeNull();
    expect(archivedUnsignedVersionIn("Archived with contract version 02 unsigned.")).toBeNull();
    expect(archivedUnsignedVersionIn("Archived with the contract unsigned.")).toBeNull();
  });
});
