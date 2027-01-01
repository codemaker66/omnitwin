import { describe, expect, it } from "vitest";
import {
  ClientPaymentSchema,
  DeskDepositSchema,
  PaymentChecksSchema,
  ProposalPaymentsSchema,
  RecordPaymentSchema,
  RecordedPaymentSchema,
  ReversePaymentSchema,
  SayWhichPaymentSchema,
  depositByRecords,
  depositHeldTwice,
  depositStandsAt,
  holdsCardNumber,
  paymentTotals,
  recordsShutCardPage,
  type PaymentMovement,
  type RecordPayment,
} from "../payments.js";
import { depositDue, type DepositPaymentState } from "../deposits.js";

const BANK: RecordPayment = {
  direction: "received", amountMinor: 62_500, method: "bank_transfer", paidOn: "2026-12-23",
  depositRequestId: null, reference: "HENDERSON DEP", note: null,
};
const took = (amountMinor: number, takenBack = false): PaymentMovement => ({ direction: "received", amountMinor, takenBack });
const gave = (amountMinor: number, takenBack = false): PaymentMovement => ({ direction: "given_back", amountMinor, takenBack });

describe("what a colleague writes down of a payment", () => {
  it("takes a bank transfer as it was made, and keeps no empty words", () => {
    expect(RecordPaymentSchema.parse({ ...BANK, reference: "  HENDERSON DEP ", note: "   " }))
      .toEqual({ ...BANK, reference: "HENDERSON DEP", note: null });
    expect(RecordPaymentSchema.parse({ direction: "given_back", amountMinor: 1, method: "cash", paidOn: "2026-02-28", depositRequestId: null }))
      .toEqual({ direction: "given_back", amountMinor: 1, method: "cash", paidOn: "2026-02-28", depositRequestId: null, reference: null, note: null });
  });

  it("reads one request's id in capitals and in small letters as the same", () => {
    const id = "0F0E0D0C-0B0A-4908-8706-050403020100";
    expect(RecordPaymentSchema.parse({ ...BANK, depositRequestId: id }).depositRequestId).toBe(id.toLowerCase());
  });

  it.each([
    ["nothing", { amountMinor: 0 }],
    ["less than nothing", { amountMinor: -500 }],
    ["part of a penny", { amountMinor: 10.5 }],
    ["more than a million pounds", { amountMinor: 100_000_001 }],
    ["a day that does not exist", { paidOn: "2026-02-30" }],
    ["a day with a time", { paidOn: "2026-12-23T10:00:00Z" }],
    ["a way it does not know", { method: "bitcoin" }],
    ["a direction it does not know", { direction: "reversal" }],
    ["a field it does not know", { recordedBy: "Morag" }],
  ])("refuses %s", (_what, change) => {
    expect(RecordPaymentSchema.safeParse({ ...BANK, ...change }).success).toBe(false);
  });

  it("has to be told whether it is for a deposit that was asked for", () => {
    const { depositRequestId: _left, ...without } = BANK;
    expect(RecordPaymentSchema.safeParse(without).success).toBe(false);
  });

  it("holds its words to what the database keeps", () => {
    expect(RecordPaymentSchema.safeParse({ ...BANK, reference: "x".repeat(140) }).success).toBe(true);
    expect(RecordPaymentSchema.safeParse({ ...BANK, reference: "x".repeat(141) }).success).toBe(false);
    expect(RecordPaymentSchema.safeParse({ ...BANK, note: "x".repeat(501) }).success).toBe(false);
    expect(RecordPaymentSchema.safeParse({ ...BANK, note: "a\u0000b" }).success).toBe(false);
  });

  it("never keeps a card's number, in either box, and says what to write instead", () => {
    for (const box of ["reference", "note"] as const) {
      const read = RecordPaymentSchema.safeParse({ ...BANK, [box]: "Visa 4242 4242 4242 4242, by phone" });
      expect(read.success, box).toBe(false);
      expect(read.error?.issues[0]?.message).toBe("This looks like a card number. Never write one here: the last four digits are enough. If it is something else, put a word between the numbers.");
    }
  });
});

describe("which payment it was that money went back of", () => {
  const ID = "0F0E0D0C-0B0A-4908-8706-050403020100";
  const back: RecordPayment = { ...BANK, direction: "given_back" };

  it("is said of money given back, by the payment's id in any letters, and need not be: a page from before does not say it", () => {
    for (const kind of ["recorded", "card"] as const) {
      expect(RecordPaymentSchema.parse({ ...back, returnOf: { kind, id: ID } }).returnOf).toEqual({ kind, id: ID.toLowerCase() });
    }
    expect(RecordPaymentSchema.parse(back)).not.toHaveProperty("returnOf");
  });

  it("is refused of money received, of a kind there is not, and beside anything else", () => {
    const refused = [
      { ...BANK, returnOf: { kind: "recorded", id: ID } }, { ...back, returnOf: { kind: "refund", id: ID } }, { ...back, returnOf: { kind: "card" } },
      { ...back, returnOf: { kind: "card", id: "the deposit" } }, { ...back, returnOf: { kind: "card", id: ID, amountMinor: 5 } }, { ...back, returnOf: null },
    ];
    for (const body of refused) expect([body.returnOf, RecordPaymentSchema.safeParse(body).success]).toEqual([body.returnOf, false]);
  });

  it("is said afterwards of a record that does not have it, and nothing else with it", () => {
    expect(SayWhichPaymentSchema.parse({ returnOf: { kind: "card", id: ID } })).toEqual({ returnOf: { kind: "card", id: ID.toLowerCase() } });
    for (const body of [{}, { returnOf: null }, { returnOf: { kind: "card", id: ID }, amountMinor: 5 }]) expect(SayWhichPaymentSchema.safeParse(body).success).toBe(false);
  });
});

describe("a payment card's number among other words", () => {
  it.each([
    ["written together", "4242424242424242"],
    ["in fours", "card 5555 5555 5555 4444 taken by phone"],
    ["with hyphens", "5555-5555-5555-4444"],
    ["with the long dash a phone puts in", "4242\u20134242\u20134242\u20134242"],
    ["of fifteen digits, as American Express writes it", "3782 822463 10005"],
    ["of nineteen digits", "6304 0000 0000 0000 000"],
    ["after another number", "ref 12 4242 4242 4242 4242"],
    ["on two lines", "4242 4242\n4242 4242"],
    ["in two eights", "42424242 42424242"],
    ["in six and ten", "424242 4242424242"],
    ["in twelve and four", "424242424242 4242"],
  ])("is seen %s", (_how, text) => {
    expect(holdsCardNumber(text)).toBe(true);
  });

  it.each([
    ["a sort code and an account number", "83-06-08 12345678"],
    ["the two without hyphens, which pass the card check together", "404040 12345670"],
    ["the two before a day, which pass it with the day", "404040 12345670 18 12 2026"],
    ["the two before a year, which pass it with the year", "404040 42345670 2026"],
    ["an account number before a day, which passes it with the day", "40-40-40 42345670 18 12 2026"],
    ["a bank's long reference that fails the card check", "4242424242424241"],
    ["the last four digits", "Visa ending 4242"],
    ["a phone number", "+44 141 552 2418"],
    ["a cheque's number and a day", "cheque 100238, 23 12 2026"],
    ["an international account number", "GB33BUKB20201555555555"],
    ["nothing", ""],
  ])("is not seen in %s", (_what, text) => {
    expect(holdsCardNumber(text)).toBe(false);
  });
});

describe("taking a record back", () => {
  it("says why, in the venue's own words when the reason is none of those listed", () => {
    expect(ReversePaymentSchema.parse({ reason: "entered_twice" })).toEqual({ reason: "entered_twice", note: null });
    expect(ReversePaymentSchema.safeParse({ reason: "other" }).success).toBe(false);
    expect(ReversePaymentSchema.safeParse({ reason: "other", note: "  " }).success).toBe(false);
    expect(ReversePaymentSchema.parse({ reason: "other", note: "Paid to the Trades House by mistake" }).note).toBe("Paid to the Trades House by mistake");
    expect(ReversePaymentSchema.safeParse({ reason: "changed_my_mind" }).success).toBe(false);
  });
});

describe("what the records add up to", () => {
  it("counts money in and money back, and nothing that was taken back", () => {
    expect(paymentTotals([took(50_000), took(12_500), took(12_500, true), gave(2_000), gave(9_000, true)]))
      .toEqual({ receivedMinor: 62_500, givenBackMinor: 2_000, heldMinor: 60_500 });
    expect(paymentTotals([])).toEqual({ receivedMinor: 0, givenBackMinor: 0, heldMinor: 0 });
  });

  it.each<[string, PaymentMovement[], ReturnType<typeof depositByRecords>]>([
    ["nothing recorded", [], null],
    ["part of it", [took(30_000)], null],
    ["all of it", [took(50_000)], "paid"],
    ["in two parts", [took(30_000), took(20_000)], "paid"],
    ["more than it", [took(60_000)], "paid"],
    ["all of it, taken back as a mistake", [took(50_000, true)], null],
    ["all of it, some given back", [took(50_000), gave(10_000)], "partially_refunded"],
    ["all of it, all given back", [took(50_000), gave(50_000)], "refunded"],
    ["all of it, the giving back taken back", [took(50_000), gave(50_000, true)], "paid"],
    ["part of it, given back again", [took(30_000), gave(30_000)], null],
    ["an instalment given back before the rest came, and never the whole at one time", [took(30_000), gave(30_000), took(30_000)], null],
  ])("puts a deposit of 500 pounds, with %s", (_what, movements, state) => {
    expect(depositByRecords(50_000, movements)).toBe(state);
  });
});

describe("where a request stands from Stripe and the records together", () => {
  const asked = { cancelled: false, amountMinor: 50_000 };

  it("is what Stripe says while the records do not come to the deposit", () => {
    expect(depositStandsAt(asked, [], [])).toBe("requested");
    expect(depositStandsAt(asked, [{ state: "open" }], [took(49_999)])).toBe("requested");
    expect(depositStandsAt(asked, [{ state: "processing" }], [took(10)])).toBe("processing");
    expect(depositStandsAt({ ...asked, cancelled: true }, [], [])).toBe("cancelled");
  });

  it("is paid once the records come to it, whatever the client's page did", () => {
    for (const state of ["open", "declined", "failed", "expired"] as const) {
      expect(depositStandsAt(asked, [{ state }], [took(50_000)]), state).toBe("paid");
    }
  });

  it("takes the way that holds the most when both ways were used", () => {
    expect(depositStandsAt(asked, [{ state: "refunded" }], [took(50_000)])).toBe("paid");
    expect(depositStandsAt(asked, [{ state: "paid" }], [took(50_000), gave(50_000)])).toBe("paid");
    expect(depositStandsAt(asked, [{ state: "processing" }], [took(50_000), gave(50_000)])).toBe("processing");
  });

  it("goes on asking for the rest once a card payment was given back, while the venue holds a part itself", () => {
    const given = [{ state: "refunded" as const }];
    expect(depositStandsAt(asked, given, [])).toBe("refunded");
    expect(depositStandsAt(asked, given, [took(20_000)])).toBe("requested");
    expect(depositStandsAt(asked, given, [took(20_000), gave(20_000)])).toBe("refunded");
    expect(depositStandsAt(asked, given, [took(20_000, true)])).toBe("refunded");
    expect(depositStandsAt(asked, given, [took(20_000), took(30_000)])).toBe("paid");
    expect(depositStandsAt(asked, given, [took(50_000), gave(20_000)])).toBe("partially_refunded");
    // Withdrawn, it is asked for no more.
    expect(depositStandsAt({ ...asked, cancelled: true }, given, [took(20_000)])).toBe("refunded");
  });

  it("holds a deposit twice only while card and record together come to more than it asked", () => {
    const card = (state: DepositPaymentState, amountRefundedMinor = 0) => [{ state, amountMinor: 50_000, amountRefundedMinor }];
    expect(depositHeldTwice(50_000, card("paid"), [took(20_000)])).toBe(true);
    expect(depositHeldTwice(50_000, card("processing"), [took(20_000)])).toBe(true);
    expect(depositHeldTwice(50_000, card("partially_refunded", 10_000), [took(20_000)])).toBe(true);
    expect(depositHeldTwice(50_000, card("partially_refunded", 20_000), [took(20_000)])).toBe(false);
    expect(depositHeldTwice(50_000, card("refunded", 50_000), [took(50_000)])).toBe(false);
    expect(depositHeldTwice(50_000, card("open"), [took(50_000)])).toBe(false);
    expect(depositHeldTwice(50_000, card("paid"), [took(20_000), gave(20_000)])).toBe(false);
    expect(depositHeldTwice(50_000, card("paid"), [])).toBe(false);
    // Given to the venue twice over: a record of its own to put right, not a card payment beside it.
    expect(depositHeldTwice(50_000, [], [took(50_000), took(50_000)])).toBe(false);
  });

  it("still asks the venue to look at a payment Stripe reports at another amount", () => {
    expect(depositStandsAt(asked, [{ state: "mismatch" }], [took(50_000)])).toBe("mismatch");
  });

  it("leaves nothing due once recorded in full, also after it was given back, and something due while it is part", () => {
    const due = (movements: PaymentMovement[]): ReturnType<typeof depositDue> =>
      depositDue({ state: depositStandsAt(asked, [], movements), cancelledAt: null });
    expect(due([took(30_000)])).toBe("unpaid");
    expect(due([took(50_000)])).toBeNull();
    expect(due([took(50_000), gave(50_000)])).toBeNull();
    expect(due([took(50_000, true)])).toBe("unpaid");
  });

  it("keeps the client's card page shut while the venue holds money for it, or held the whole of it", () => {
    expect(recordsShutCardPage(50_000, [])).toBe(false);
    expect(recordsShutCardPage(50_000, [took(1)])).toBe(true);
    expect(recordsShutCardPage(50_000, [took(30_000), gave(30_000)])).toBe(false);
    expect(recordsShutCardPage(50_000, [took(50_000), gave(50_000)])).toBe(true);
    expect(recordsShutCardPage(50_000, [took(50_000, true)])).toBe(false);
  });
});

describe("what the answers carry", () => {
  it("drops from the client's view whatever the venue alone may read", () => {
    const row = {
      direction: "received", amountMinor: 62_500, currency: "GBP", method: "cheque", paidOn: "2026-12-23", depositRequestId: null, correctedOn: null,
      recordedBy: "Morag", reference: "100238", note: "Rang to ask about parking",
    };
    expect(ClientPaymentSchema.parse(row)).toEqual({
      direction: "received", amountMinor: 62_500, currency: "GBP", method: "cheque", paidOn: "2026-12-23", depositRequestId: null, correctedOn: null,
    });
  });

  it("lets a list say a state that this page does not know yet, and keeps no more than the row shows", () => {
    const row = { state: "disputed", amountMinor: null, heldMinor: 0, currency: "GBP", toCome: true };
    expect(DeskDepositSchema.parse({ ...row, recordedBy: "Morag" })).toEqual(row);
    expect(DeskDepositSchema.safeParse({ ...row, toCome: undefined }).success).toBe(false);
  });

  it("asks about nothing only by not asking", () => {
    expect(PaymentChecksSchema.safeParse({ checks: [] }).success).toBe(false);
    const checks = [{ kind: "long_ago", key: "long_ago:2025-01-01", paidOn: "2025-01-01" }];
    expect(PaymentChecksSchema.parse({ checks })).toEqual({ checks });
    expect(PaymentChecksSchema.parse({ checks, moreAlike: 2 })).toEqual({ checks, moreAlike: 2 });
  });

  it("asks whether the client's card payment is the same money", () => {
    const card = { kind: "paid_by_card", key: "paid_by_card:one:322245", heldMinor: 322_245, paidMinor: 322_245, paidOn: "2027-03-04", currency: "GBP" };
    for (const checks of [[card], [{ ...card, onItsWay: true }]]) expect(PaymentChecksSchema.parse({ checks })).toEqual({ checks });
  });

  it("asks whether money that the card company has given back already is meant", () => {
    const back = { kind: "refunded_by_card", key: "refunded_by_card:one:10000", refundedMinor: 10_000, refundedOn: "2027-04-03", currency: "GBP" };
    expect(PaymentChecksSchema.parse({ checks: [back] })).toEqual({ checks: [back] });
  });

  it("reads the team's view of an API that does not say which payment money was of, and of one that does", () => {
    const record = {
      id: "0f0e0d0c-0b0a-4908-8706-050403020100", direction: "given_back", amountMinor: 30_000, currency: "GBP", method: "bank_transfer", paidOn: "2027-09-02",
      depositRequestId: null, reference: null, note: null, wordsRemoved: false, recordedBy: "Ada Example", recordedAt: "2027-09-02T10:00:00.000Z", takenBack: null,
    };
    const view = { today: "2027-09-03", open: true, acceptedTotalMinor: 133_000, currency: "GBP", receivedMinor: 80_000, givenBackMinor: 30_000, heldMinor: 50_000, payments: [record] };
    expect(ProposalPaymentsSchema.parse(view)).toEqual(view);
    const one = { kind: "recorded", id: "1f0e0d0c-0b0a-4908-8706-050403020100", amountMinor: 50_000, method: "card", paidOn: "2027-08-01" };
    const left = { ...one, leftMinor: 20_000, depositRequestId: null };
    const said = { ...view, payments: [{ ...record, couldBe: [left] }], returnable: [left], cardReturns: [{ ...record, returnOf: { ...one, kind: "card" } }] };
    expect(ProposalPaymentsSchema.parse(said)).toEqual(said);
    expect(RecordedPaymentSchema.parse({ ...record, returnOf: one, laterField: 1 })).toEqual({ ...record, returnOf: one });
  });
});
