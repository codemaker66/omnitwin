import { describe, expect, it } from "vitest";
import {
  InvoiceContentSchema, InvoicePaperSchema, invoiceContentDigest, invoicePaperDigest, invoiceRowWords, nextInvoice, ratesOf, readInvoicePaper,
  receiptsFor, shareOut, INVOICE_REFUSALS, INVOICE_ROW_WORDS_MAX, type EarlierInvoice, type InvoiceFrom, type InvoicePaper, type InvoiceRefusal,
} from "../invoice.js";
import { BILLING_ADDRESS_MAX, BILL_CONTACT_MAX, COMPANY_NUMBER_MAX, LEGAL_NAME_MAX } from "../billing-details.js";
import { MAX_LINE_ITEM_QUANTITY, MAX_PROPOSAL_TITLE_LENGTH, MAX_QUOTE_LINE_ITEMS, type QuoteSnapshot } from "../proposal.js";
import { SCHEDULE_PARTS_MAX, schedulePartNames, type Schedule } from "../schedule.js";
import { VAT_TREATMENTS } from "../vat.js";
import {
  CONFERENCE_DAY, NOT_REGISTERED, REGISTERED, REST, TODAY, WEDDING_DAY, YES, asEarlier, before, booking, byRate, chance, conference, conferenceParts, dayAfter,
  inTurn, issued, madeUp, paper, percent, quoteOf, refusal, said, scheduled, sums, wedding, weddingParts, words, type Note,
} from "./invoice-bookings.js";

// ---------------------------------------------------------------------------
// What an invoice comes to: the bookings that were worked through by hand, to
// the penny; the rules one by one; the shape a stored paper is held to; and
// 3,000 made-up bookings from the first invoice to the last.
// ---------------------------------------------------------------------------

const theConference = booking(conference, conferenceParts, CONFERENCE_DAY);
const theWedding = booking(wedding, weddingParts, WEDDING_DAY);

describe("the bookings worked through by hand", () => {
  it("divides the conference's first quarter by weight, and gives the last invoice what is left of the VAT", () => {
    const [first, last] = inTurn(theConference, TODAY, "2027-04-16");
    if (first === undefined || last === undefined) throw new Error("two invoices");
    expect(byRate(first)).toEqual([["standard", 22_000, 3_667], ["exempt", 11_250, 0]]);
    expect(sums(first)).toEqual([33_250, 3_667]);
    expect(first.dueOn).toBe(TODAY);
    expect(words(first)).toEqual(["Deposit for: Lunch; Technician", "Deposit for: Meeting room"]);
    expect(first.about).toEqual({ title: "Anna and Tom's wedding", eventDay: CONFERENCE_DAY, version: 2, part: "Deposit", payments: [{ number: 1, amountMinor: 33_250 }], agreedTotalMinor: 133_000 });

    // £660.00 by itself would hold £110.00.
    expect(byRate(last)).toEqual([["standard", 66_000, 10_999], ["exempt", 33_750, 0]]);
    expect(sums(last)).toEqual([99_750, 10_999]);
    expect(last.dueOn).toBe("2027-04-29");
    expect(last.rows.map(({ words: its, quantity, each, netMinor, vatMinor, grossMinor }) => [its, quantity, each, netMinor, vatMinor, grossMinor])).toEqual([
      ["Meeting room", 1, "450.00", 45_000, 0, 45_000],
      ["Lunch", 40, "15.4167", 61_667, 12_333, 74_000],
      ["Technician", 4, "29.1667", 11_667, 2_333, 14_000],
    ]);
    expect(last.less).toEqual([
      { label: "VV-0001", issuedOn: TODAY, rate: { treatment: "standard", basisPoints: 2_000 }, netMinor: 18_333, vatMinor: 3_667, grossMinor: 22_000 },
      { label: "VV-0001", issuedOn: TODAY, rate: { treatment: "exempt", basisPoints: 0 }, netMinor: 11_250, vatMinor: 0, grossMinor: 11_250 },
    ]);
  });

  it("gives the wedding, priced before VAT, its three invoices", () => {
    const papers = inTurn(theWedding, TODAY, "2027-03-10", "2027-05-10");
    expect(papers.map(sums)).toEqual([[322_245, 53_708], [644_490, 107_415], [322_245, 53_707]]);
    expect(papers.map(({ netMinor }) => netMinor)).toEqual([268_537, 537_075, 268_538]);
    // The later of the agreed day and the day it is issued.
    expect(papers.map(({ dueOn }) => dueOn)).toEqual([TODAY, "2027-04-06", "2027-05-22"]);
    expect(papers.map(({ about }) => about.part)).toEqual(["Deposit", "Second payment", "Balance"]);
    expect(papers[2]?.rows.map(({ each }) => each)).toEqual(["1800.00", "62.35", "212.50"]);
  });

  it("gives more guests an invoice of their own, and the first proposal its own two", () => {
    const quote = quoteOf("included", [["Hall", 1, 250_000], ["Dinner", 140, 6_200]]);
    const parts = scheduled(quote, WEDDING_DAY, [percent(2_500), YES], [REST, before(14)]);
    expect(inTurn(booking(quote, parts, WEDDING_DAY), TODAY, "2027-05-20").map(sums)).toEqual([[279_500, 46_583], [838_500, 139_751]]);
    const more = quoteOf("included", [["Dinner", 9, 6_200]]);
    expect(sums(paper(booking(more, scheduled(more, WEDDING_DAY, [REST, YES]), WEDDING_DAY)))).toEqual([55_800, 9_300]);
  });

  it("invoices the deposit that is kept when the event is off, and nothing where that has its invoice or was never there", () => {
    const quote = quoteOf("included", [["Hall", 1, 250_000], ["Dinner", 140, 6_200]]);
    const off = booking(quote, scheduled(quote, WEDDING_DAY, [percent(2_500), YES], [REST, before(14)]), WEDDING_DAY, {
      today: "2027-04-01", event: { day: WEDDING_DAY, goingAhead: false }, money: { received: [{ on: "2027-03-09", how: "bank transfer", amountMinor: 279_500 }], backMinor: 0 },
    });
    const kept = paper(off);
    expect(sums(kept)).toEqual([279_500, 46_583]);
    expect(kept.about).toMatchObject({ part: null, payments: [] });
    expect(words(kept)).toEqual(["Payment received for: Hall; Dinner"]);
    expect(kept.dueOn).toBe("2027-04-01");
    expect(kept.received).toEqual([{ on: "2027-03-09", how: "bank transfer", amountMinor: 279_500 }]);
    expect(kept.taxPoints).toEqual([{ on: "2027-03-09", amountMinor: 279_500, vatMinor: 46_583 }]);

    const none = "This event is not going ahead, and no money is on record that has no invoice, so nothing more is invoiced.";
    expect(said({ ...off, earlier: [asEarlier(issued(kept, 1, "2027-04-01"))] })).toBe(none);
    expect(said({ ...off, money: { received: [], backMinor: 0 } })).toBe(none);
    // The second invoice was credited because the event is off, and no money is there for it.
    const second = asEarlier(issued(paper({ ...off, event: theWedding.event, earlier: [asEarlier(issued(kept, 1, "2027-04-01"))] }), 2, "2027-04-01"), { because: "cancelled" });
    expect(said({ ...off, earlier: [asEarlier(issued(kept, 1, "2027-04-01")), second] })).toBe(none);
    // Of what is held, only what no invoice stands for: £500 came after the first.
    const more = { ...off, earlier: [asEarlier(issued(kept, 1, "2027-04-01"))], money: { received: [...off.money.received, { on: "2027-03-20", how: "card", amountMinor: 50_000 }], backMinor: 0 } };
    expect(paper(more)).toMatchObject({ totalMinor: 50_000, received: [{ on: "2027-03-20", how: "card", amountMinor: 50_000 }] });
  });

  it("leaves the odd penny to the last", () => {
    const quote = quoteOf("included", [["Room", 1, 10_001]]);
    const third = percent(3_333);
    expect(inTurn(booking(quote, scheduled(quote, WEDDING_DAY, [third, YES], [third, before(60)], [REST, before(14)]), WEDDING_DAY), TODAY, TODAY, TODAY).map(sums))
      .toEqual([[3_333, 556], [3_333, 556], [3_335, 555]]);
  });
});

describe("dividing an amount over the rates", () => {
  it.each([
    ["the pennies left over go to the largest remainders", 4, [1, 1, 10], [1, 0, 3]],
    ["of two that are equal, to the earlier", 1, [5, 5], [1, 0]],
    ["all of it", 12, [1, 1, 10], [1, 1, 10]],
    ["none of it", 0, [3, 4], [0, 0]],
    ["a rate with nothing open gets nothing", 7, [0, 9, 0], [0, 7, 0]],
    ["nothing open at all", 0, [], []],
  ] as const)("%s", (_what, amount, open, shares) => {
    expect(shareOut(amount, open)).toEqual(shares);
  });

  it("loses no penny at the largest sums, where a product is above what a number counts", () => {
    const open = [99_999_989, 7, 3];
    const amount = 99_999_998;
    expect(amount * 99_999_989).toBeGreaterThan(Number.MAX_SAFE_INTEGER);
    // 99,999,989 × 99,999,998 ÷ 99,999,999 is 99,999,988.00000011; of 7, 6.99999993; of 3, 2.99999997.
    expect(shareOut(amount, open)).toEqual([99_999_988, 7, 3]);
    // Here the two remainders are one apart, and an ordinary product is one too high: it would give the penny to the first.
    expect(shareOut(99_999_953, [94_318_179, 5_681_818])).toEqual([94_318_137, 5_681_816]);
  });

  it("puts a booking's lines together by rate, the highest first and then in the order the treatments have", () => {
    const quote = quoteOf("added", [["Room", 1, 1_000, "outside"], ["Heating", 1, 1_000, "reduced"], ["Book", 1, 1_000, "zero"], ["Dinner", 2, 500], ["Hall", 1, 1_000, "exempt"], ["Bar", 1, 333]]);
    expect(ratesOf(quote).map(({ rate, grossMinor, vatMinor }) => [rate?.treatment, rate?.basisPoints, grossMinor, vatMinor])).toEqual([
      ["standard", 2_000, 1_600, 267], ["reduced", 500, 1_050, 50], ["zero", 0, 1_000, 0], ["exempt", 0, 1_000, 0], ["outside", 0, 1_000, 0],
    ]);
    expect(ratesOf(quoteOf("not_registered", [["Hall", 1, 1_000], ["Dinner", 2, 500]]))).toEqual([{ rate: null, grossMinor: 2_000, vatMinor: 0 }]);
  });
});

describe("which payment the next invoice is for", () => {
  it("puts two late payments on one paper, due the day it is issued, and an early press takes only the next", () => {
    const late = paper({ ...theWedding, today: "2027-04-20" });
    expect(late).toMatchObject({ totalMinor: 966_735, dueOn: "2027-04-20", about: { part: "Deposit and second payment" } });
    expect(words(late)).toEqual(["Deposit and second payment for: Grand Hall hire; Dinner; Sound engineer"]);
    expect(paper({ ...theWedding, today: "2027-04-06" }).totalMinor).toBe(966_735);
    expect(paper({ ...theWedding, today: "2027-04-05" }).totalMinor).toBe(322_245);
  });

  it("lists the booking once the last payment is in it", () => {
    const all = paper({ ...theWedding, today: "2027-05-22" });
    expect(all).toMatchObject({ totalMinor: 1_288_980, vatMinor: 214_830, less: [], about: { part: "Deposit, second payment and balance" } });
    expect(words(all)).toEqual(["Grand Hall hire", "Dinner", "Sound engineer"]);
  });

  it("takes every payment up to a late one, also one between them that has no day", () => {
    const quote = wedding;
    const parts = { parts: scheduled(quote, null, [percent(2_500), YES], [percent(5_000), before(60)], [REST, { on: "date", date: "2027-04-01" }]).parts };
    expect(paper(booking(quote, parts, null, { today: "2027-04-02" }))).toMatchObject({ totalMinor: 1_288_980, dueOn: "2027-04-02" });
  });

  it("asks for no day where the first of them has none and a later one is late", () => {
    const parts = scheduled(wedding, null, [percent(2_500), before(60)], [REST, { on: "date", date: "2027-04-01" }]);
    expect(paper(booking(wedding, parts, null, { today: "2027-04-02" }))).toMatchObject({ totalMinor: 1_288_980, dueOn: "2027-04-02" });
    expect(refusal(booking(wedding, parts, null, { today: "2027-03-31" }))).toMatchObject({ code: "DUE_DAY_NEEDED", because: "no_day" });
  });

  it("offers what a wrong invoice asked for again, and what was taken off the booking not", () => {
    const [first] = inTurn(theWedding, TODAY);
    if (first === undefined) throw new Error("one invoice");
    const again = paper({ ...theWedding, earlier: [asEarlier(first, { because: "mistake" })] });
    expect(sums(again)).toEqual([322_245, 53_708]);
    expect(again.about.part).toBe("Deposit");
    expect(paper({ ...theWedding, earlier: [asEarlier(first, { because: "reduction" })] })).toMatchObject({ totalMinor: 644_490, about: { part: "Second payment" } });
    // The wrong one stands for nothing, so the last paper does not take it off.
    expect(paper({ ...theWedding, today: "2027-06-01", earlier: [asEarlier(first, { because: "mistake" })] })).toMatchObject({ totalMinor: 1_288_980, less: [] });
  });

  it("takes off what is left of an invoice of which a part was wrong, with that part's VAT", () => {
    const [first] = inTurn(theWedding, TODAY);
    if (first === undefined) throw new Error("one invoice");
    const last = paper({ ...theWedding, today: "2027-06-01", earlier: [asEarlier(first, { because: "mistake", minor: 120_000 })] });
    expect(sums(last)).toEqual([1_288_980 - 202_245, 214_830 - 33_708]);
    expect(last.less).toEqual([{ label: "VV-0001", issuedOn: TODAY, rate: { treatment: "standard", basisPoints: 2_000 }, netMinor: 168_537, vatMinor: 33_708, grossMinor: 202_245 }]);
  });

  it("says that it is the rest of a payment where part of it was invoiced", () => {
    const off = { ...theWedding, event: { day: WEDDING_DAY, goingAhead: false }, money: { received: [{ on: TODAY, how: "card", amountMinor: 100_000 }], backMinor: 0 } };
    const next = paper({ ...theWedding, earlier: [asEarlier(issued(paper(off), 1, TODAY))] });
    expect(next).toMatchObject({ totalMinor: 222_245, about: { part: "Rest of the deposit" } });
    expect(words(next)).toEqual(["Rest of the deposit for: Grand Hall hire; Dinner; Sound engineer"]);
  });

  it("asks for a day where no payments were agreed, and invoices all of it", () => {
    const whole = booking(conference, undefined, CONFERENCE_DAY);
    expect(said(whole)).toBe("No payments were agreed in version 2. Say by when this is to be paid.");
    expect(said({ ...whole, dueOn: "2027-03-02" })).toBe("That day has passed. Say by when this is to be paid.");
    const all = paper({ ...whole, dueOn: "2027-03-31" });
    expect(sums(all)).toEqual([133_000, 14_666]);
    expect(all).toMatchObject({ dueOn: "2027-03-31", about: { part: null }, less: [] });
    // A day typed for a payment that has its own is not taken.
    expect(paper({ ...theWedding, dueOn: "2027-12-31" }).dueOn).toBe(TODAY);
  });

  it("asks for a day where the payment has none, because the event has none", () => {
    const parts = scheduled(wedding, null, [REST, before(14)]);
    const undated = booking(wedding, parts, null);
    expect(said(undated)).toBe("This payment has no day yet, because the event has none. Say by when it is to be paid.");
    expect(paper({ ...undated, dueOn: "2027-08-01" }).dueOn).toBe("2027-08-01");
  });
});

describe("where the numbers are taken elsewhere", () => {
  it("works out each payment as though those before it had been invoiced as they were agreed", () => {
    // The day is long past, and it is still one payment at a time.
    const papers = [1, 2, 3].map((part) => paper({ ...theWedding, today: "2027-07-01", part }));
    expect(papers.map(sums)).toEqual([[322_245, 53_708], [644_490, 107_415], [322_245, 53_707]]);
    expect(papers.map(({ about }) => about.part)).toEqual(["Deposit", "Second payment", "Balance"]);
    expect(papers[2]?.less.map(({ label, issuedOn, grossMinor, vatMinor }) => [label, issuedOn, grossMinor, vatMinor])).toEqual([["the deposit", null, 322_245, 53_708], ["the second payment", null, 644_490, 107_415]]);
  });

  it("knows nothing of the invoices here, and gives each payment its own money", () => {
    const money = { received: [{ on: "2027-03-03", how: "bank transfer", amountMinor: 400_000 }], backMinor: 0 };
    const [first] = inTurn(theWedding, TODAY);
    if (first === undefined) throw new Error("one invoice");
    expect(paper({ ...theWedding, part: 1, earlier: [asEarlier(first)] }).totalMinor).toBe(322_245);
    expect(paper({ ...theWedding, part: 2, money }).received).toEqual([{ on: "2027-03-03", how: "bank transfer", amountMinor: 77_755 }]);
  });

  it("offers a payment that is not there no paper, and one alone where none were agreed", () => {
    expect(said({ ...theWedding, part: 4 })).toBe("Version 2 has no such payment. Read this page again.");
    expect(refusal({ ...theWedding, part: 0 }).code).toBe("NO_SUCH_PART");
    const whole = booking(conference, undefined, CONFERENCE_DAY, { dueOn: "2027-03-31" });
    expect(paper({ ...whole, part: 1 }).totalMinor).toBe(133_000);
    expect(refusal({ ...whole, part: 2 }).code).toBe("NO_SUCH_PART");
  });

  it("offers of an event that is off only the payments that came", () => {
    const off = { ...theWedding, event: { day: WEDDING_DAY, goingAhead: false }, money: { received: [{ on: TODAY, how: "card", amountMinor: 400_000 }], backMinor: 0 } };
    expect(sums(paper({ ...off, part: 1 }))).toEqual([322_245, 53_708]);
    expect(paper({ ...off, part: 2 }).totalMinor).toBe(77_755);
    expect(said({ ...off, part: 3 })).toBe("This event is not going ahead, and no money is on record for this payment, so it is not invoiced.");
  });
});

describe("what had come for it, and the day of tax", () => {
  const up = (fromMinor: number, toMinor: number) => [{ fromMinor, toMinor }];
  const money = { received: [{ on: "2027-03-09", how: "bank transfer", amountMinor: 300_000 }, { on: "2027-03-03", how: "card", amountMinor: 100_000 }], backMinor: 0 };

  it("gives the oldest invoice the first money, and splits a payment that goes over two", () => {
    expect(receiptsFor(money, up(0, 322_245))).toEqual([{ on: "2027-03-03", how: "card", amountMinor: 100_000 }, { on: "2027-03-09", how: "bank transfer", amountMinor: 222_245 }]);
    expect(receiptsFor(money, up(322_245, 966_735))).toEqual([{ on: "2027-03-09", how: "bank transfer", amountMinor: 77_755 }]);
    expect(receiptsFor(money, up(400_000, 400_001))).toEqual([]);
    // An invoice for two payments, with one between them that has its own.
    expect(receiptsFor(money, [...up(0, 50_000), ...up(90_000, 120_000)])).toEqual([{ on: "2027-03-03", how: "card", amountMinor: 60_000 }, { on: "2027-03-09", how: "bank transfer", amountMinor: 20_000 }]);
  });

  it("takes what went back off the latest money", () => {
    expect(receiptsFor({ ...money, backMinor: 250_000 }, up(0, 322_245))).toEqual([{ on: "2027-03-03", how: "card", amountMinor: 100_000 }, { on: "2027-03-09", how: "bank transfer", amountMinor: 50_000 }]);
    expect(receiptsFor({ ...money, backMinor: 500_000 }, up(0, 322_245))).toEqual([]);
  });

  it("puts two payments of one day and one kind together", () => {
    const twice = { received: [{ on: TODAY, how: "cash", amountMinor: 5 }, { on: TODAY, how: "card", amountMinor: 7 }, { on: TODAY, how: "cash", amountMinor: 11 }], backMinor: 0 };
    expect(receiptsFor(twice, up(0, 100))).toEqual([{ on: TODAY, how: "cash", amountMinor: 16 }, { on: TODAY, how: "card", amountMinor: 7 }]);
  });

  it("has a payment's rest behind what its first invoice still asks for, and the next payment behind both", () => {
    const [first] = inTurn(theWedding, TODAY);
    if (first === undefined) throw new Error("one invoice");
    // £1,000.00 of the deposit's invoice was wrong, and the client paid the two parts of the deposit on two days.
    const from = { ...theWedding, money: { received: [["2027-03-09", 222_245], ["2027-03-11", 100_000], ["2027-04-05", 644_490]].map(([on, amountMinor]) => ({ on: String(on), how: "card", amountMinor: Number(amountMinor) })), backMinor: 0 } };
    const wrong = asEarlier(first, { because: "mistake", minor: 100_000 });
    const rest = paper({ ...from, today: "2027-03-20", earlier: [wrong] });
    expect(rest).toMatchObject({ totalMinor: 100_000, about: { part: "Rest of the deposit" }, received: [{ on: "2027-03-11", amountMinor: 100_000 }] });
    const second = paper({ ...from, today: "2027-04-06", earlier: [wrong, asEarlier(issued(rest, 2, "2027-03-20"))] });
    expect(second).toMatchObject({ about: { part: "Second payment" }, received: [{ on: "2027-04-05", amountMinor: 644_490 }] });
  });

  it("goes by what each invoice asks for now: money that was taken off is not waited for", () => {
    const [first] = inTurn(theWedding, TODAY);
    if (first === undefined) throw new Error("one invoice");
    const money = { received: [{ on: "2027-03-09", how: "card", amountMinor: 300_000 }, { on: "2027-04-05", how: "card", amountMinor: 644_490 }], backMinor: 0 };
    const second = paper({ ...theWedding, today: "2027-04-06", money, earlier: [asEarlier(first, { because: "reduction", minor: 22_245 })] });
    expect(second.received).toEqual([{ on: "2027-04-05", how: "card", amountMinor: 644_490 }]);
  });

  it("names the day of each sum that came before the invoice, and no day where it is the invoice's own", () => {
    expect(paper({ ...theWedding, today: "2027-03-20", money }).taxPoints)
      .toEqual([{ on: "2027-03-03", amountMinor: 100_000, vatMinor: 16_667 }, { on: "2027-03-09", amountMinor: 222_245, vatMinor: 37_041 }]);
    expect(paper(theWedding).taxPoints).toEqual([]);
    expect(paper({ ...theWedding, money: { received: [{ on: TODAY, how: "card", amountMinor: 1_000 }], backMinor: 0 } }).taxPoints).toEqual([]);
  });

  it("counts from the event once an invoice is more than 14 days behind it, and money that came after the event has no day of its own", () => {
    const paidLate = { received: [{ on: "2027-05-01", how: "card", amountMinor: 100_000 }, { on: "2027-06-10", how: "card", amountMinor: 100_000 }], backMinor: 0 };
    const last = (today: string) => paper({ ...theWedding, today, money: paidLate }).taxPoints;
    expect(last("2027-06-19")).toEqual([{ on: "2027-05-01", amountMinor: 100_000, vatMinor: 16_667 }]);
    // The last of them has what is left of the VAT: £2,148.30 in all.
    expect(last("2027-06-20")).toEqual([{ on: "2027-05-01", amountMinor: 100_000, vatMinor: 16_667 }, { on: WEDDING_DAY, amountMinor: 1_188_980, vatMinor: 198_163 }]);
  });

  it("gives money that came on the event's own day no day of its own", () => {
    const paidThen = { received: [{ on: "2027-06-04", how: "card", amountMinor: 100_000 }, { on: WEDDING_DAY, how: "card", amountMinor: 200_000 }], backMinor: 0 };
    expect(paper({ ...theWedding, today: "2027-06-08", money: paidThen }).taxPoints.map(({ on, amountMinor }) => [on, amountMinor])).toEqual([["2027-06-04", 100_000]]);
  });

  it("gives all money its own day where the event is off, also what came after the day it was to be", () => {
    const kept = { received: [{ on: "2027-06-01", how: "card", amountMinor: 100_000 }, { on: "2027-06-10", how: "card", amountMinor: 50_000 }], backMinor: 0 };
    expect(paper({ ...theWedding, today: "2027-07-30", event: { day: WEDDING_DAY, goingAhead: false }, money: kept }).taxPoints.map(({ on, amountMinor }) => [on, amountMinor]))
      .toEqual([["2027-06-01", 100_000], ["2027-06-10", 50_000]]);
  });

  it("splits the VAT over the days at every rate, and the days together never have more than the paper", () => {
    // £332.50, of which £36.67 is VAT, in three sums.
    const three = { received: [["2027-03-04", 10_000], ["2027-03-05", 10_000], ["2027-03-06", 13_250]].map(([on, amountMinor]) => ({ on: String(on), how: "card", amountMinor: Number(amountMinor) })), backMinor: 0 };
    const { vatMinor, taxPoints } = paper({ ...theConference, today: "2027-03-20", money: three });
    expect(taxPoints).toEqual([{ on: "2027-03-04", amountMinor: 10_000, vatMinor: 1_103 }, { on: "2027-03-05", amountMinor: 10_000, vatMinor: 1_103 }, { on: "2027-03-06", amountMinor: 13_250, vatMinor: 1_461 }]);
    expect(taxPoints.reduce((all, one) => all + one.vatMinor, 0)).toBe(vatMinor);
    // £1.00 holds 17p. Each 33p holds 6p, so 5p are left for the last 34p, which would hold 6p by themselves.
    const pound = quoteOf("included", [["Sweets", 1, 100]]);
    const pence = { received: [["2027-03-04", 33], ["2027-03-05", 33], ["2027-03-06", 34]].map(([on, amountMinor]) => ({ on: String(on), how: "card", amountMinor: Number(amountMinor) })), backMinor: 0 };
    expect(paper(booking(pound, scheduled(pound, WEDDING_DAY, [REST, YES]), WEDDING_DAY, { today: "2027-03-20", money: pence })).taxPoints.map((one) => one.vatMinor)).toEqual([6, 6, 5]);
  });

  it("has one day of tax for all that came on it, however it came", () => {
    const both = { received: [{ on: "2027-03-09", how: "card", amountMinor: 100_000 }, { on: "2027-03-09", how: "cash", amountMinor: 50_000 }], backMinor: 0 };
    const its = paper({ ...theWedding, today: "2027-03-20", money: both });
    expect(its.received).toHaveLength(2);
    expect(its.taxPoints).toEqual([{ on: "2027-03-09", amountMinor: 150_000, vatMinor: 25_000 }]);
  });

  it("does not count a payment that is written down for a day to come", () => {
    const early = { received: [{ on: TODAY, how: "card", amountMinor: 100_000 }, { on: "2027-03-04", how: "cheque", amountMinor: 100_000 }], backMinor: 0 };
    expect(paper({ ...theWedding, money: early }).received).toEqual([{ on: TODAY, how: "card", amountMinor: 100_000 }]);
    expect(paper({ ...theWedding, money: early, event: { day: WEDDING_DAY, goingAhead: false } }).totalMinor).toBe(100_000);
  });

  it("says no word of tax for a venue that is not registered", () => {
    const quote = quoteOf("not_registered", [["Hall", 1, 100_000], ["Dinner", 10, 2_000]]);
    const only = paper(booking(quote, scheduled(quote, WEDDING_DAY, [REST, YES]), WEDDING_DAY, { today: "2027-07-01", money: { received: [{ on: "2027-04-01", how: "card", amountMinor: 1_000 }], backMinor: 0 } }));
    expect(only).toMatchObject({ vatMinor: 0, taxPoints: [], amounts: [{ rate: null, grossMinor: 120_000 }], from: { vatNumber: null } });
    // The number may still be on record from before: a paper without a rate does not have it.
    expect(only.rows.every(({ rate }) => rate === null)).toBe(true);
    const part = scheduled(quote, WEDDING_DAY, [percent(5_000), YES], [REST, before(14)]);
    expect(paper(booking(quote, part, WEDDING_DAY)).rows).toHaveLength(1);
  });
});

describe("what a row says", () => {
  it("lists the items of its own rate once each, and none that costs nothing", () => {
    const quote = quoteOf("included", [["Hall", 1, 100_000, "exempt"], ["Dinner", 10, 2_000], ["Welcome drink", 10, 0], ["Dinner", 5, 1_500], ["Bar\n  staff", 2, 9_000]]);
    expect(words(paper(booking(quote, scheduled(quote, WEDDING_DAY, [percent(1_000), YES], [REST, before(14)]), WEDDING_DAY)))).toEqual(["Deposit for: Dinner; Bar staff", "Deposit for: Hall"]);
    // The last invoice lists the booking as it was agreed, with what costs nothing.
    expect(words(paper(booking(quote, undefined, WEDDING_DAY, { dueOn: TODAY })))).toEqual(["Hall", "Dinner", "Welcome drink", "Dinner", "Bar\n  staff"]);
  });

  it("stops at a whole item before it is too long", () => {
    const long = quoteOf("included", Array.from({ length: 5 }, (_, index) => [`${String(index)} ${"a".repeat(460)}`, 1, 1_000] as const));
    const [row] = paper(booking(long, scheduled(long, WEDDING_DAY, [percent(1_000), YES], [REST, before(14)]), WEDDING_DAY)).rows;
    expect(row?.words.length).toBeLessThanOrEqual(INVOICE_ROW_WORDS_MAX);
    expect(row?.words).toMatch(/; 2 a{460} and the other items of version 2 of the proposal$/u);
  });

  it("keeps room for saying where the others stand, however long the item before them is", () => {
    for (let length = 1_300; length <= INVOICE_ROW_WORDS_MAX; length += 1) {
      const said = invoiceRowWords("Deposit", ["Hall", "a".repeat(length), "Bar"], 12);
      expect(said.length).toBeLessThanOrEqual(INVOICE_ROW_WORDS_MAX);
      expect(said.endsWith("; Bar") || said.endsWith(" and the other items of version 12 of the proposal")).toBe(true);
    }
  });

  it.each([
    ["£18.50 with 20% in it", "included", 1_850, "standard", "15.4167"],
    ["£12.00 with 20% in it comes out in pence", "included", 1_200, "standard", "10.00"],
    ["£10.00 with 20% in it", "included", 1_000, "standard", "8.3333"],
    ["£1.05 with 5% in it", "included", 105, "reduced", "1.00"],
    ["£1.00 with 5% in it", "included", 100, "reduced", "0.9524"],
    ["£18.50 before it", "added", 1_850, "standard", "18.50"],
    ["£18.50 without any", "included", 1_850, "exempt", "18.50"],
    ["a million pounds", "included", 100_000_000, "standard", "833333.3333"],
    ["a free one", "included", 0, "standard", "0.00"],
  ] as const)("gives the price of one before VAT: %s", (_what, basis, unit, treatment, each) => {
    const quote = quoteOf(basis, [["Thing", 1, unit, treatment], ["Other", 1, 0]]);
    if (unit === 0) {
      const beside = quoteOf(basis, [["Thing", 3, unit, treatment], ["Other", 1, 100]]);
      expect(paper(booking(beside, undefined, null, { dueOn: TODAY })).rows[0]).toMatchObject({ each, grossMinor: 0 });
      return;
    }
    expect(paper(booking(quote, undefined, null, { dueOn: TODAY })).rows[0]?.each).toBe(each);
  });
});

type Made = (...notes: readonly Note[]) => EarlierInvoice;

describe("what cannot be invoiced", () => {
  const { accepted } = theWedding;
  if (accepted === null) throw new Error("the wedding is accepted");
  const later = { ...theWedding, today: "2027-05-10" };
  const [first, second] = [0, 1].map((at) => (...notes: readonly Note[]) => {
    const one = inTurn(theWedding, TODAY, TODAY)[at];
    if (one === undefined) throw new Error("two invoices");
    return asEarlier(one, ...notes);
  }) as [Made, Made];
  const smaller = quoteOf("added", [["Grand Hall hire", 1, 180_000]]);
  const all = () => asEarlier(issued(paper({ ...theWedding, today: "2027-06-01" }), 1, "2027-06-01"));
  const NEW_VERSION = "A new version that the client accepts puts that right.";

  // Each booking is made when its case runs: a paper that cannot be made is that case's fault and no other's.
  it.each<readonly [InvoiceRefusal["code"], () => InvoiceFrom, string]>([
    ["NOT_ACCEPTED", () => ({ ...theWedding, accepted: null }), "An invoice can be made once the client has accepted the proposal."],
    ["NO_QUOTE", () => ({ ...theWedding, accepted: { ...accepted, quote: null, schedule: undefined } }), "Version 2 has no quote, so there is nothing to invoice."],
    ["VAT_NOT_STATED", () => ({ ...theWedding, accepted: { ...accepted, quote: { ...quoteOf("not_registered", [["Hall", 1, 1_288_980]]), vat: undefined } } }),
      `Version 2 does not say what of its price is VAT, so no invoice can be made from it. ${NEW_VERSION}`],
    ["VAT_STATUS_CHANGED", () => ({ ...theWedding, venue: NOT_REGISTERED }), `Whether the venue is registered for VAT has changed since version 2 was written, so its figures no longer hold. ${NEW_VERSION}`],
    ["RATE_CHANGED", () => ({ ...theWedding, accepted: { ...accepted, quote: quoteOf("added", [["Hall", 1, 100_000]], "2010-12-01"), schedule: undefined } }),
      `A rate of VAT has changed since version 2 was written, and this invoice falls after the change. ${NEW_VERSION}`],
    ["CREDIT_FIRST", () => ({ ...later, earlier: [first()], accepted: { ...accepted, version: 3, quote: smaller, schedule: undefined } }),
      "Invoices already come to £3,222.45 at 20%, and version 3 has only £2,160.00 at 20%. Credit £1,062.45 of invoice VV-0001 first."],
    ["NOTHING_LEFT", () => ({ ...later, earlier: [all()] }), "Everything in version 2 is invoiced."],
    ["NOTHING_LEFT", () => booking(quoteOf("included", [["Hall", 1, 0]]), undefined, null), "Version 2 comes to nothing, so there is nothing to invoice."],
    ["BILLING_DETAILS_MISSING", () => ({ ...theWedding, venue: { ...REGISTERED, legalName: null, billingAddress: null } }), "The venue's name and address on invoices are not set."],
    ["BILLING_DETAILS_MISSING", () => ({ ...theWedding, venue: { ...REGISTERED, legalName: null } }), "The venue's name on invoices is not set."],
    ["BILLING_DETAILS_MISSING", () => ({ ...theWedding, venue: { ...REGISTERED, billingAddress: null } }), "The venue's address on invoices is not set."],
    ["BILLING_DETAILS_MISSING", () => ({ ...theWedding, venue: { ...REGISTERED, vat: null } }), "Nobody has said yet whether the venue is registered for VAT."],
    ["BILLING_DETAILS_MISSING", () => ({ ...theWedding, venue: { ...REGISTERED, legalName: " " } }), "The venue's name on invoices is not set."],
    ["BILL_TO_MISSING", () => ({ ...theWedding, billTo: null }), "Nobody has said yet whom the invoice is made out to."],
    ["BILL_TO_MISSING", () => ({ ...theWedding, billTo: { name: " \n", address: "2 Sample Road", reference: null } }), "Nobody has said yet whom the invoice is made out to."],
  ])("%s", (code, from, sentence) => {
    expect(refusal(from()).code).toBe(code);
    expect(said(from())).toBe(sentence);
    expect(INVOICE_REFUSALS).toContain(code);
  });

  it("names both things that are missing, and the latest invoice that can be credited", () => {
    expect(said({ ...theWedding, venue: { ...REGISTERED, legalName: null, billingAddress: null, vat: null } }))
      .toBe("The venue's name and address on invoices are not set. Nobody has said yet whether the venue is registered for VAT.");
    const over = { ...later, earlier: [first(), second()], accepted: { ...accepted, quote: smaller, schedule: undefined } };
    expect(refusal(over)).toMatchObject({ code: "CREDIT_FIRST", label: "VV-0002", creditMinor: 644_490, invoicedMinor: 966_735, agreedMinor: 216_000 });
    // One that was credited already has nothing to credit, and no longer counts for what the invoices come to.
    expect(refusal({ ...over, earlier: [first(), second({ because: "reduction" })] })).toMatchObject({ label: "VV-0001", creditMinor: 106_245, invoicedMinor: 322_245 });
  });

  it.each([
    ["at a rate that the version does not have", quoteOf("included", [["Hall", 1, 500_000, "exempt"]]), "£3,222.45 at 20%, and version 2 has nothing at 20%"],
  ] as const)("says what is too much: %s", (_what, quote, part) => {
    expect(said({ ...later, earlier: [first()], accepted: { ...accepted, quote, schedule: undefined } })).toContain(part);
  });

  it("says first what nobody can put right, then the version, then what somebody has to fill in", () => {
    const wrong: InvoiceFrom = {
      ...later, event: { day: null, goingAhead: false }, billTo: null, venue: { ...NOT_REGISTERED, legalName: null }, earlier: [all()],
      accepted: { ...accepted, quote: { ...smaller, vat: undefined }, schedule: undefined },
    };
    const on = { ...wrong, event: { day: null, goingAhead: true } };
    const stated = { ...on, accepted: { ...accepted, quote: quoteOf("added", [["Hall", 1, 100_000]], "2010-12-01"), schedule: undefined } };
    const registered = { ...stated, venue: { ...REGISTERED, legalName: null } };
    const small = { ...registered, accepted: { ...accepted, quote: smaller, schedule: undefined } };
    const right = { ...small, accepted: { ...accepted, schedule: undefined } };
    const open = { ...right, earlier: [] };
    const named = { ...open, venue: REGISTERED };
    expect([wrong, on, stated, registered, small, right, open, named, { ...named, billTo: theWedding.billTo }].map((from) => refusal(from).code)).toEqual([
      "EVENT_OFF", "VAT_NOT_STATED", "VAT_STATUS_CHANGED", "RATE_CHANGED", "CREDIT_FIRST", "NOTHING_LEFT", "BILLING_DETAILS_MISSING", "BILL_TO_MISSING", "DUE_DAY_NEEDED",
    ]);
  });
});

const came = (...sums: readonly (readonly [on: string, amountMinor: number])[]): InvoiceFrom["money"] =>
  ({ received: sums.map(([on, amountMinor]) => ({ on, how: "bank transfer", amountMinor })), backMinor: 0 });
/** The same booking with another accepted version. */
function newer(from: InvoiceFrom, version: number, quote: QuoteSnapshot, schedule?: Schedule): InvoiceFrom {
  if (from.accepted === null) throw new Error("it is accepted");
  return { ...from, accepted: { ...from.accepted, version, quote, schedule } };
}

describe("after a credit note", () => {
  // £3,600.00 invoiced; the version accepted since comes to £2,880.00.
  const whole = booking(quoteOf("included", [["Dinner", 1, 360_000]]), undefined, WEDDING_DAY, { dueOn: "2027-04-01" });
  const smaller = newer(whole, 3, quoteOf("included", [["Dinner", 1, 288_000]]));
  const paid = () => issued(paper(whole), 1, TODAY);

  it.each(["version", "reduction", "cancelled", "mistake"] as const)("asks once for what a smaller version makes too much, whatever the credit note says: %s", (because) => {
    expect(said({ ...smaller, earlier: [asEarlier(paid())] })).toBe("Invoices already come to £3,600.00 at 20%, and version 3 has only £2,880.00 at 20%. Credit £720.00 of invoice VV-0001 first.");
    expect(said({ ...smaller, earlier: [asEarlier(paid(), { because, minor: 72_000, version: 3 })] })).toBe("Everything in version 3 is invoiced.");
  });

  it("asks for no more of the rest than is too much, and makes the whole of it out again where all was credited", () => {
    expect(refusal({ ...smaller, earlier: [asEarlier(paid(), { because: "version", minor: 50_000, version: 3 })] })).toMatchObject({ code: "CREDIT_FIRST", invoicedMinor: 310_000, creditMinor: 22_000 });
    const again = paper({ ...smaller, today: "2027-03-20", earlier: [asEarlier(paid(), { because: "mistake", version: 3 })], money: came(["2027-03-10", 288_000]) });
    expect(sums(again)).toEqual([288_000, 48_000]);
    expect(again).toMatchObject({ less: [], taxPoints: [{ on: "2027-03-10", amountMinor: 288_000, vatMinor: 48_000 }] });
  });

  it("holds nothing back at another rate once that is credited", () => {
    const old = booking(quoteOf("included", [["Dinner", 1, 90_000]]), undefined, WEDDING_DAY, { dueOn: "2027-04-01" });
    const next = newer(old, 3, quoteOf("included", [["Dinner", 1, 60_000], ["Hall", 1, 270_000, "exempt"]]));
    const first = issued(paper(old), 1, TODAY);
    expect(refusal({ ...next, earlier: [asEarlier(first)] })).toMatchObject({ code: "CREDIT_FIRST", creditMinor: 30_000 });
    for (const because of ["version", "reduction"] as const) {
      const hall = paper({ ...next, earlier: [asEarlier(first, { because, minor: 30_000, version: 3 })] });
      expect(byRate(hall)).toEqual([["exempt", 270_000, 0]]);
    }
  });

  it("lists no booking of which more was taken at a rate than it has, also where the rate has no VAT to show it", () => {
    const old = booking(quoteOf("included", [["Hall", 1, 120_000, "exempt"]]), undefined, WEDDING_DAY, { dueOn: "2027-04-01" });
    const next = newer(old, 3, quoteOf("included", [["Hall", 1, 90_000, "exempt"], ["Dinner", 1, 50_000]]));
    const dinner = paper({ ...next, earlier: [asEarlier(issued(paper(old), 1, TODAY), { because: "reduction", minor: 30_000, version: 3 })] });
    expect(dinner).toMatchObject({ totalMinor: 50_000, less: [] });
    expect(words(dinner)).toEqual(["Balance for: Dinner"]);
  });

  it("asks again for what was taken off an older version, which the newer one has in its own total", () => {
    const [first] = inTurn(theWedding, TODAY);
    if (first === undefined) throw new Error("one invoice");
    const off = asEarlier(first, { because: "reduction", minor: 22_245, version: 2 });
    expect(paper({ ...theWedding, today: "2027-06-01", earlier: [off] }).totalMinor).toBe(1_288_980 - 322_245);
    expect(paper({ ...newer(theWedding, 3, wedding, weddingParts), today: "2027-06-01", earlier: [off] }).totalMinor).toBe(1_288_980 - 300_000);
  });

  it("takes off the last paper what each invoice still asks for, and in a row of its own what was taken off the booking", () => {
    const [first, second] = inTurn(theWedding, TODAY, TODAY);
    if (first === undefined || second === undefined) throw new Error("two invoices");
    // £50.00 off the first, then the rest of it was wrong and stands for nothing. £100.00 off the second.
    const earlier = [asEarlier(first, { because: "reduction", minor: 5_000 }, { because: "mistake" }), asEarlier(second, { because: "reduction", minor: 10_000 })];
    const last = paper({ ...theWedding, today: "2027-06-01", earlier });
    expect(last.less.map(({ label, issuedOn, grossMinor, vatMinor }) => [label, issuedOn, grossMinor, vatMinor])).toEqual([["VV-0002", TODAY, 634_490, 105_748], [null, null, 15_000, 2_500]]);
    expect(sums(last)).toEqual([1_288_980 - 644_490 - 5_000, 214_830 - 107_415 - 833]);
    expect(last.about).toMatchObject({ part: "Rest of the deposit and balance", payments: [{ number: 1, amountMinor: 317_245 }, { number: 3, amountMinor: 322_245 }] });
    expect(InvoicePaperSchema.safeParse(issued(last, 3, "2027-06-01")).success).toBe(true);
  });
});

describe("an invoice that is made out again", () => {
  // A quarter on acceptance and paid, a half in June, the rest in September. The first two are invoiced.
  const day = "2027-09-18";
  const quote = quoteOf("included", [["Dinner", 1, 900_000]]);
  const from = booking(quote, scheduled(quote, day, [percent(2_500), YES], [percent(5_000), { on: "date", date: "2027-06-01" }], [REST, before(14)]), day, { money: came(["2027-03-10", 225_000]) });
  const two = () => {
    const [first, second] = inTurn(from, "2027-03-04", "2027-04-10");
    if (first === undefined || second === undefined) throw new Error("two invoices");
    return [first, second] as const;
  };

  it("is for the payment that it was for, due at once, with the money and the day of tax of that payment", () => {
    const [first, second] = two();
    const again = paper({ ...from, today: "2027-04-12", earlier: [asEarlier(first, { because: "mistake" }), asEarlier(second)] });
    expect(again).toMatchObject({
      totalMinor: 225_000, vatMinor: 37_500, dueOn: "2027-04-12", about: { part: "Deposit", payments: [{ number: 1, amountMinor: 225_000 }] },
      received: [{ on: "2027-03-10", amountMinor: 225_000 }], taxPoints: [{ on: "2027-03-10", amountMinor: 225_000, vatMinor: 37_500 }],
    });
    expect(words(again)).toEqual(["Deposit for: Dinner"]);
    // The second payment's own paper has none of that money, whichever was made first.
    expect(second.received).toEqual([]);
    const third = asEarlier(issued(again, 3, "2027-04-12"));
    expect(paper({ ...from, today: "2027-09-01", earlier: [asEarlier(first, { because: "mistake" }), asEarlier(second), third] })).toMatchObject({ totalMinor: 225_000, about: { part: "Balance" }, received: [] });
  });

  it("goes on one paper with the next that is late, and passes over the payment between them that has its invoice", () => {
    const [first, second] = two();
    const both = paper({ ...from, today: "2027-09-04", earlier: [asEarlier(first, { because: "mistake" }), asEarlier(second)], money: came(["2027-03-10", 225_000], ["2027-06-02", 450_000], ["2027-08-20", 100_000]) });
    expect(both).toMatchObject({ totalMinor: 450_000, dueOn: "2027-09-04", about: { part: "Deposit and balance", payments: [{ number: 1, amountMinor: 225_000 }, { number: 3, amountMinor: 225_000 }] } });
    expect(both.received.map(({ on, amountMinor }) => [on, amountMinor])).toEqual([["2027-03-10", 225_000], ["2027-08-20", 100_000]]);
    expect(both.less.map(({ label, grossMinor }) => [label, grossMinor])).toEqual([["VV-0002", 450_000]]);
  });

  it("leaves an invoice for two payments what stands of the first of them first", () => {
    const both = issued(paper({ ...from, today: "2027-06-01" }), 1, "2027-06-01");
    expect(both.about.payments).toEqual([{ number: 1, amountMinor: 225_000 }, { number: 2, amountMinor: 450_000 }]);
    const rest = paper({ ...from, today: "2027-06-02", earlier: [asEarlier(both, { because: "mistake", minor: 400_000 })] });
    expect(rest).toMatchObject({ totalMinor: 400_000, about: { part: "Rest of the second payment", payments: [{ number: 2, amountMinor: 400_000 }] } });
  });

  it("fills the payments of a newer version from the top with what an older one's invoices took", () => {
    const [first, second] = two();
    const next = newer(from, 3, quote, scheduled(quote, day, [percent(1_000), YES], [REST, before(14)]));
    expect(paper({ ...next, today: "2027-04-12", earlier: [asEarlier(first), asEarlier(second)] })).toMatchObject({ totalMinor: 225_000, about: { part: "Rest of the balance", payments: [{ number: 2, amountMinor: 225_000 }] } });
    // The older one's second payment is not the newer one's: what stands of it covers the deposit and the second here.
    const other = newer(from, 3, quote, scheduled(quote, day, [percent(1_000), YES], [percent(4_000), { on: "date", date: "2027-06-01" }], [REST, before(14)]));
    expect(paper({ ...other, today: "2027-04-12", earlier: [asEarlier(first, { because: "mistake" }), asEarlier(second)] })).toMatchObject({ totalMinor: 450_000, about: { part: "Balance", payments: [{ number: 3, amountMinor: 450_000 }] } });
  });
});

describe("an event that is off", () => {
  // £6,000.00: £4,400.00 at 20% and £1,600.00 exempt, invoiced as £1,500.00 and £4,500.00.
  const day = "2027-09-18";
  const quote = quoteOf("included", [["Dinner", 1, 440_000], ["Hall", 1, 160_000, "exempt"]]);
  const from = booking(quote, scheduled(quote, day, [percent(2_500), YES], [REST, before(14)]), day, { money: came(["2027-03-10", 150_000]) });
  const off = { ...from, today: "2027-04-11", event: { day, goingAhead: false } };
  const credited = (because: "cancelled" | "mistake") => inTurn(from, TODAY, TODAY).map((one) => asEarlier(one, { because }));

  it.each(["cancelled", "mistake"] as const)("has an invoice for the money that is kept, though its invoices were credited: %s", (because) => {
    const kept = paper({ ...off, earlier: credited(because) });
    expect(sums(kept)).toEqual([150_000, 18_333]);
    expect(kept).toMatchObject({ dueOn: "2027-04-11", taxPoints: [{ on: "2027-03-10", amountMinor: 150_000, vatMinor: 18_333 }] });
    const none = "This event is not going ahead, and no money is on record that has no invoice, so nothing more is invoiced.";
    const third = asEarlier(issued(kept, 3, "2027-04-11"));
    expect(said({ ...off, earlier: [...credited(because), third] })).toBe(none);
    // Some of it given back, and as much taken off its invoice.
    expect(said({ ...off, money: { ...off.money, backMinor: 50_000 }, earlier: [...credited(because), asEarlier(issued(kept, 3, "2027-04-11"), { because: "cancelled", minor: 50_000 })] })).toBe(none);
  });

  it("names the money that is kept, not the money that an invoice stands for already", () => {
    const [deposit] = inTurn(from, TODAY);
    if (deposit === undefined) throw new Error("one invoice");
    const kept = paper({ ...off, earlier: [asEarlier(deposit)], money: came(["2027-03-10", 150_000], ["2027-04-02", 80_000]) });
    expect(kept).toMatchObject({ totalMinor: 80_000, received: [{ on: "2027-04-02", amountMinor: 80_000 }], taxPoints: [{ on: "2027-04-02", amountMinor: 80_000 }] });
  });

  it("is invoiced from the first payment on once it goes ahead after all", () => {
    expect(paper({ ...from, today: "2027-04-12", earlier: credited("cancelled") })).toMatchObject({ totalMinor: 150_000, about: { part: "Deposit" } });
    expect(sums(paper({ ...from, today: "2027-09-04", earlier: credited("cancelled") }))).toEqual([600_000, 73_333]);
  });

  it("says what is held above all that can be invoiced", () => {
    const earlier = inTurn(from, TODAY, TODAY).map((one) => asEarlier(one));
    const much = { ...off, earlier, money: came(["2027-03-10", 610_000]) };
    expect(said(much)).toBe("This event is not going ahead, and version 2 has nothing more to invoice. £100.00 is on record that no invoice stands for: give it back, or enter it in your accounts.");
    for (const held of [600_000, 100_000]) expect(refusal({ ...much, money: came(["2027-03-10", held]) })).toMatchObject({ code: "EVENT_OFF", aboveMinor: 0 });
    // More than the booking comes to, and none of it invoiced: a paper for all of the booking, and the rest is said once that is made.
    expect(sums(paper({ ...much, earlier: [] }))).toEqual([600_000, 73_333]);
  });

  it("is sent to the accounts where the version cannot say its VAT: nobody accepts a new one", () => {
    const instead = "As the event is not going ahead, enter the £1,500.00 that is kept in your accounts instead.";
    expect(said({ ...off, venue: NOT_REGISTERED })).toBe(`Whether the venue is registered for VAT has changed since version 2 was written, so its figures no longer hold. ${instead}`);
    expect(said(newer(off, 2, { ...quoteOf("not_registered", [["Hall", 1, 600_000]]), vat: undefined }))).toBe(`Version 2 does not say what of its price is VAT, so no invoice can be made from it. ${instead}`);
    expect(said(newer({ ...off, venue: REGISTERED }, 2, quoteOf("not_registered", [["Hall", 1, 600_000]])))).toBe(`Whether the venue is registered for VAT has changed since version 2 was written, so its figures no longer hold. ${instead}`);
  });
});

describe("what has changed since the version was written", () => {
  // The one change of rate that the code knows: 17.5% until 3 January 2011, 20% from the 4th.
  const quote = quoteOf("included", [["Dinner", 1, 470_000]], "2010-10-01");
  const parts: Schedule = { parts: [
    { share: { of: "amount", amountMinor: 100_000 }, due: YES, amountMinor: 100_000, dueOn: null },
    { share: REST, due: before(14), amountMinor: 370_000, dueOn: null },
  ] };
  const dinner = (day: string, more: Partial<InvoiceFrom>): InvoiceFrom => {
    const from = booking(quote, parts, day, more);
    if (from.accepted === null) throw new Error("it is accepted");
    return { ...from, accepted: { ...from.accepted, recordedOn: "2010-10-01" } };
  };
  const CHANGED = "A rate of VAT has changed since version 2 was written, and this invoice falls after the change. A new version that the client accepts puts that right.";
  const deposit = (from: InvoiceFrom) => asEarlier(issued(paper({ ...from, today: "2010-11-01" }), 1, "2010-11-01"));

  it("says nothing of a booking that is wholly invoiced", () => {
    const all = (from: InvoiceFrom) => asEarlier(issued(paper({ ...from, today: "2010-12-28" }), 1, "2010-12-28"));
    const over = dinner("2010-12-11", { today: "2027-05-01" });
    for (const venue of [REGISTERED, NOT_REGISTERED]) expect(said({ ...over, venue, earlier: [all(over)] })).toBe("Everything in version 2 is invoiced.");
  });

  it("keeps the rate of an event before the change, whenever its invoice is made", () => {
    const from = dinner("2010-12-11", {});
    for (const today of ["2011-01-03", "2011-01-04", "2011-03-01"]) {
      expect(paper({ ...from, today, earlier: [deposit(from)] })).toMatchObject({ totalMinor: 370_000, vatMinor: 55_106, taxPoints: [{ on: "2010-12-11", amountMinor: 370_000, vatMinor: 55_106 }] });
    }
    // Within the 14 days the day of tax is the invoice's own, and the venue may keep to the event's rate.
    const late = dinner("2010-12-30", { today: "2011-01-05" });
    expect(paper({ ...late, earlier: [deposit(late)] })).toMatchObject({ vatMinor: 55_106, taxPoints: [] });
  });

  it("does not hold for an event after the change, but for money that came before it", () => {
    const from = dinner("2011-02-01", { today: "2011-01-05" });
    expect(said(from)).toBe(CHANGED);
    expect(paper({ ...from, today: "2011-01-03" })).toMatchObject({ totalMinor: 100_000, vatMinor: 14_894 });
    expect(paper({ ...from, money: came(["2010-12-20", 100_000]) })).toMatchObject({ totalMinor: 100_000, vatMinor: 14_894, taxPoints: [{ on: "2010-12-20" }] });
    expect(said({ ...from, money: came(["2010-12-20", 99_999]) })).toBe(CHANGED);
    expect(said({ ...from, today: "2011-01-06", money: came(["2010-12-20", 50_000], ["2011-01-05", 50_000]) })).toBe(CHANGED);
    // The event's own day is after the change, and more than 14 days ago.
    expect(said({ ...dinner("2011-01-04", { today: "2011-01-20" }) })).toBe(CHANGED);
    expect(said({ ...dinner("2011-01-04", { today: "2011-01-10" }) })).toBe(CHANGED);
    expect(said({ ...from, event: { day: null, goingAhead: true } })).toBe(CHANGED);
  });

  it("holds the rate that a version from after the change was written at, also for money from before it", () => {
    const after = newer(dinner("2011-02-01", { today: "2011-01-06", money: came(["2010-12-20", 100_000]) }), 3, quoteOf("included", [["Dinner", 1, 470_000]], "2011-01-05"), parts);
    expect(paper(after)).toMatchObject({ totalMinor: 100_000, vatMinor: 16_667 });
  });

  it("sends what is kept of an event that is off to the accounts", () => {
    const off = { ...dinner("2011-02-01", { today: "2011-01-06" }), event: { day: "2011-02-01", goingAhead: false } };
    expect(paper({ ...off, money: came(["2010-12-20", 100_000]) })).toMatchObject({ totalMinor: 100_000, vatMinor: 14_894 });
    expect(said({ ...off, money: came(["2011-01-05", 100_000]) }))
      .toBe("A rate of VAT has changed since version 2 was written, and this invoice falls after the change. As the event is not going ahead, enter the £1,000.00 that is kept in your accounts instead.");
  });
});

describe("many lines of a few pence", () => {
  it("leaves the last invoice no more VAT than money", () => {
    // Ten lines of 3p with 20% in them: half a penny each, rounded up, is 10p of VAT in 30p. 27p by its rate holds 5p, and 5p of VAT would be left in 3p.
    const sweets = quoteOf("included", Array.from({ length: 10 }, () => ["Sweet", 1, 3] as const));
    const papers = inTurn(booking(sweets, scheduled(sweets, WEDDING_DAY, [percent(9_000), YES], [REST, before(14)]), WEDDING_DAY), TODAY, TODAY);
    expect(papers.map(sums)).toEqual([[27, 7], [3, 3]]);
    expect(papers.map(({ netMinor }) => netMinor)).toEqual([20, 0]);
  });

  it("asks for no VAT where rounding line by line left none", () => {
    // Ten lines of 2p with 20% in them: a third of a penny each, rounded down. 10p by its rate would hold 2p.
    const sweets = quoteOf("included", Array.from({ length: 10 }, () => ["Sweet", 1, 2] as const));
    const papers = inTurn(booking(sweets, scheduled(sweets, WEDDING_DAY, [percent(5_000), YES], [REST, before(14)]), WEDDING_DAY), TODAY, TODAY);
    expect(papers.map(sums)).toEqual([[10, 0], [10, 0]]);
  });
});

describe("a newer version beside invoices of an older one", () => {
  it("never takes more VAT than there is, nor less than none, and then says it by rate", () => {
    // Ten lines of 3p hold 10p of VAT between them, one line of 30p only 5p.
    const lines = quoteOf("included", Array.from({ length: 10 }, () => ["Sweet", 1, 3] as const));
    const one = quoteOf("included", [["Sweets", 1, 30], ["Hall", 1, 1_000, "exempt"]]);
    const old = asEarlier(issued(paper(booking(lines, undefined, null, { dueOn: TODAY })), 1, TODAY));
    const next = paper(booking(one, undefined, null, { dueOn: TODAY, earlier: [old] }));
    expect(byRate(next)).toEqual([["exempt", 1_000, 0]]);
    expect(next.less).toEqual([]);
    expect(words(next)).toEqual(["Balance for: Hall"]);
    // The other way round 5p of VAT would be left without any money: nobody is asked for it, and no row hides it.
    const less = asEarlier(issued(paper(booking(quoteOf("included", [["Sweets", 1, 30]]), undefined, null, { dueOn: TODAY })), 1, TODAY));
    const more = paper(booking({ ...quoteOf("included", [...Array.from({ length: 10 }, () => ["Sweet", 1, 3] as const), ["Hall", 1, 1_000, "exempt"]]) }, undefined, null, { dueOn: TODAY, earlier: [less] }));
    expect(byRate(more)).toEqual([["exempt", 1_000, 0]]);
    expect(more.less).toEqual([]);
  });
});

/** Written out, and never to be changed: a last invoice with an earlier one, a sum taken off, money, two days of tax and bank details. */
const ISSUED: InvoicePaper = {
  schemaVersion: "venviewer.invoice.v1", test: false, label: "RR-0003", number: 3, issuedOn: "2027-06-25",
  from: { name: "Riverbank Rooms Ltd", address: "1 Quay Street\nExampletown\nEX1 1AA", companyNumber: "01234567", vatNumber: "GB123456789", contact: "accounts@riverbank.example.test" },
  to: { name: "Anna Example and Tom Example", address: "2 Sample Road\nExampletown\nEX2 2BB", reference: "PO 17" },
  about: { title: "Anna and Tom’s wedding", eventDay: "2027-06-05", version: 2, part: "Balance", payments: [{ number: 2, amountMinor: 80_000 }], agreedTotalMinor: 132_000 },
  rows: [
    { words: "Dinner", quantity: 12, each: "83.3333", rate: { treatment: "standard", basisPoints: 2_000 }, netMinor: 100_000, vatMinor: 20_000, grossMinor: 120_000 },
    { words: "Hall", quantity: 1, each: "120.00", rate: { treatment: "exempt", basisPoints: 0 }, netMinor: 12_000, vatMinor: 0, grossMinor: 12_000 },
  ],
  less: [
    { label: "RR-0001", issuedOn: "2027-03-03", rate: { treatment: "standard", basisPoints: 2_000 }, netMinor: 35_000, vatMinor: 7_000, grossMinor: 42_000 },
    { label: null, issuedOn: null, rate: { treatment: "exempt", basisPoints: 0 }, netMinor: 10_000, vatMinor: 0, grossMinor: 10_000 },
  ],
  amounts: [
    { rate: { treatment: "standard", basisPoints: 2_000 }, netMinor: 65_000, vatMinor: 13_000, grossMinor: 78_000 },
    { rate: { treatment: "exempt", basisPoints: 0 }, netMinor: 2_000, vatMinor: 0, grossMinor: 2_000 },
  ],
  currency: "GBP", netMinor: 67_000, vatMinor: 13_000, totalMinor: 80_000,
  received: [{ on: "2027-05-20", how: "bank transfer", amountMinor: 30_000 }],
  taxPoints: [{ on: "2027-05-20", amountMinor: 30_000, vatMinor: 4_875 }, { on: "2027-06-05", amountMinor: 50_000, vatMinor: 8_125 }],
  payTo: { accountName: "Riverbank Rooms Ltd", sortCode: "12-34-56", accountNumber: "12345678" }, dueOn: "2027-06-25",
};

describe("the shape a paper is held to", () => {
  // Made when a case asks for it: a paper that cannot be made is that case's fault and no other's.
  const made = () => {
    const last = inTurn(theConference, TODAY, "2027-04-16")[1];
    const [room, lunch, technician] = last?.rows ?? [];
    if (last === undefined || room === undefined || lunch === undefined || technician === undefined) throw new Error("two invoices, and three rows on the last");
    return { last, room, lunch, technician };
  };
  type Change = Partial<Record<keyof InvoicePaper, unknown>>;
  const reads = (change: Change): boolean => InvoicePaperSchema.safeParse({ ...made().last, ...change }).success;

  it("reads its own", () => { expect(reads({})).toBe(true); });

  it.each<readonly [string, (its: ReturnType<typeof made>) => Change]>([
    ["a row a penny off", ({ room, lunch, technician }) => ({ rows: [room, { ...lunch, netMinor: 61_668, grossMinor: 74_001 }, technician] })],
    ["a row whose sums do not come to it", ({ room, lunch, technician }) => ({ rows: [room, { ...lunch, netMinor: 61_668 }, technician] })],
    ["a penny moved from one rate to the other", ({ room, lunch, technician }) => ({ rows: [{ ...room, netMinor: 45_001, grossMinor: 45_001 }, { ...lunch, netMinor: 61_666, grossMinor: 73_999 }, technician] })],
    ["a total a penny off", () => ({ totalMinor: 99_751, netMinor: 88_752 })],
    ["VAT a penny off", () => ({ vatMinor: 11_000, netMinor: 88_750 })],
    ["VAT on what is exempt", ({ room, lunch, technician }) => ({ rows: [{ ...room, netMinor: 44_999, vatMinor: 1 }, { ...lunch, netMinor: 61_668, vatMinor: 12_332 }, technician] })],
    ["a rate without a number", ({ last }) => ({ from: { ...last.from, vatNumber: null } })],
    ["a treatment that has a rate, without one", ({ last }) => ({ rows: last.rows.map((row) => ({ ...row, rate: { treatment: "exempt", basisPoints: 2_000 } })) })],
    ["one rate twice", ({ last }) => ({ amounts: [{ ...last.amounts[1], netMinor: 1, grossMinor: 1 }, last.amounts[0], { ...last.amounts[1], netMinor: 33_749, grossMinor: 33_749 }] })],
    ["an invoice for nothing", ({ room }) => ({ amounts: [], rows: [{ ...room, netMinor: 0, grossMinor: 0 }], less: [], netMinor: 0, vatMinor: 0, totalMinor: 0 })],
    ["more received than it is for", () => ({ received: [{ on: TODAY, how: "card", amountMinor: 99_751 }] })],
    ["more at its tax points than it is for", () => ({ taxPoints: [{ on: TODAY, amountMinor: 99_751, vatMinor: 0 }] })],
    ["money that came after it", () => ({ received: [{ on: "2027-04-17", how: "card", amountMinor: 1 }] })],
    ["bank details on a test", () => ({ test: true })],
    ["to be paid before it is issued", () => ({ dueOn: "2027-04-15" })],
    ["a day that is not in the calendar", () => ({ dueOn: "2027-04-31" })],
    ["a number that its label does not have", () => ({ number: 3 })],
    ["an earlier paper without a day", ({ last }) => ({ less: last.less.map((row) => ({ ...row, issuedOn: null })) })],
    ["an earlier paper from a later day", ({ last }) => ({ less: last.less.map((row) => ({ ...row, issuedOn: "2027-04-17" })) })],
    ["a key that nobody knows", () => ({ note: "x" } as Change)],
    ["a price of one with three decimals", ({ room, lunch, technician }) => ({ rows: [{ ...room, each: "450.000" }, lunch, technician] })],
    ["a quantity without a price", ({ room, lunch, technician }) => ({ rows: [{ ...room, each: null }, lunch, technician] })],
    ["another shape", () => ({ schemaVersion: "venviewer.invoice.v2" })],
    // Put right in the reading, it would no longer be what its hash was made of, and never be shown again.
    ["words with a space too many", ({ last }) => ({ about: { ...last.about, title: `${last.about.title} ` } })],
    ["more VAT at its tax points than it has", () => ({ taxPoints: [{ on: TODAY, amountMinor: 90_000, vatMinor: 11_000 }] })],
    ["all of it at its tax points, and not all of its VAT", ({ last }) => ({ taxPoints: [{ on: TODAY, amountMinor: last.totalMinor, vatMinor: last.vatMinor - 1 }] })],
    ["a day of tax with more VAT than money", () => ({ taxPoints: [{ on: TODAY, amountMinor: 1, vatMinor: 2 }] })],
    ["one day of tax twice", () => ({ taxPoints: [{ on: TODAY, amountMinor: 1, vatMinor: 0 }, { on: TODAY, amountMinor: 1, vatMinor: 0 }] })],
    ["its own day among the others", () => ({ taxPoints: [{ on: "2027-04-16", amountMinor: 1, vatMinor: 0 }] })],
    ["payments that do not come to it", ({ last }) => ({ about: { ...last.about, payments: [{ number: 2, amountMinor: last.totalMinor - 1 }] } })],
    ["payments with a name and no number", ({ last }) => ({ about: { ...last.about, payments: [] } })],
    ["payments with a number and no name", ({ last }) => ({ about: { ...last.about, part: null } })],
    ["one payment twice", ({ last }) => ({ about: { ...last.about, payments: [{ number: 2, amountMinor: 1 }, { number: 2, amountMinor: last.totalMinor - 1 }] } })],
    ["a day for what was taken off the booking", ({ last }) => ({ less: last.less.map((one) => ({ ...one, label: null })) })],
  ])("does not read %s", (_what, change) => { expect(reads(change(made()))).toBe(false); });

  it("does not read VAT on what is exempt, though every sum comes to it", () => {
    const { last, room, lunch, technician } = made();
    const [standard, exempt] = last.amounts;
    if (standard === undefined || exempt === undefined) throw new Error("two rates");
    expect(reads({
      rows: [{ ...room, netMinor: room.netMinor - 1, vatMinor: 1 }, lunch, technician], amounts: [standard, { ...exempt, netMinor: exempt.netMinor - 1, vatMinor: 1 }],
      netMinor: last.netMinor - 1, vatMinor: last.vatMinor + 1,
    })).toBe(false);
  });

  it.each([
    ["a rate on what is exempt", "standard", "exempt"],
    ["what has a rate, without one", "exempt", "standard"],
  ] as const)("does not read %s, though it says so throughout", (_what, treatment, instead) => {
    const right = JSON.stringify(paper(booking(quoteOf("included", [["Hall", 1, 1_000, treatment]]), undefined, null, { dueOn: TODAY })));
    const wrong = right.replaceAll(`"treatment":"${treatment}"`, `"treatment":"${instead}"`);
    expect(wrong).not.toBe(right);
    expect(InvoiceContentSchema.safeParse(JSON.parse(right)).success).toBe(true);
    expect(InvoiceContentSchema.safeParse(JSON.parse(wrong)).success).toBe(false);
  });

  it("does not read a number for VAT where no row has a rate", () => {
    const quote = quoteOf("not_registered", [["Hall", 1, 1_000]]);
    const plain = paper(booking(quote, undefined, null, { dueOn: TODAY }));
    expect(InvoiceContentSchema.safeParse({ ...plain, from: { ...plain.from, vatNumber: "GB123456789" } }).success).toBe(false);
    expect(InvoiceContentSchema.safeParse({ ...plain, taxPoints: [{ on: TODAY, amountMinor: 1, vatMinor: 0 }] }).success).toBe(false);
  });

  it("gives a test no bank details", () => {
    expect(paper({ ...theWedding, test: true })).toMatchObject({ test: true, payTo: null });
    expect(paper(theWedding).payTo).toEqual(theWedding.payTo);
  });

  it("is made without the spaces that the shape refuses", () => {
    const { accepted, venue, billTo } = theWedding;
    if (accepted === null || accepted.quote === null || billTo === null) throw new Error("the wedding has all of it");
    const quote = { ...accepted.quote, lineItems: accepted.quote.lineItems.map((line) => ({ ...line, description: ` ${line.description}\n` })) };
    const spaced = { ...theWedding, accepted: { ...accepted, title: ` ${accepted.title} `, quote }, venue: { ...venue, legalName: ` ${String(venue.legalName)}` }, billTo: { ...billTo, name: `${billTo.name} ` } };
    expect(paper(spaced)).toEqual(paper(theWedding));
    expect(paper({ ...spaced, today: "2027-06-01" })).toEqual(paper({ ...theWedding, today: "2027-06-01" }));
  });

  it("holds all that the pages take today, and has limits of its own", () => {
    const { last } = made();
    const { from, to, about } = last;
    const full = (change: Change): boolean => InvoicePaperSchema.safeParse({ ...last, ...change }).success;
    expect(full({
      from: { ...from, name: "n".repeat(LEGAL_NAME_MAX), address: "a".repeat(BILLING_ADDRESS_MAX), companyNumber: "1".repeat(COMPANY_NUMBER_MAX), contact: "c".repeat(BILL_CONTACT_MAX) },
      about: { ...about, title: "t".repeat(MAX_PROPOSAL_TITLE_LENGTH) },
    })).toBe(true);
    // As issued. Whatever a page asks for from tomorrow, a paper with these is read.
    expect(full({ from: { ...from, name: "n".repeat(200), address: "a".repeat(500), companyNumber: "1".repeat(20), contact: "c".repeat(200), vatNumber: "GB123456789012" }, about: { ...about, title: "t".repeat(200) } })).toBe(true);
    for (const change of [{ name: "n".repeat(201) }, { address: "a".repeat(501) }, { companyNumber: "1".repeat(21) }, { contact: "c".repeat(201) }, { vatNumber: "GB12345678" }]) expect(full({ from: { ...from, ...change } })).toBe(false);
    expect(full({ about: { ...about, title: "t".repeat(201) } })).toBe(false);
    expect(full({ to: { ...to, address: "a".repeat(501) } })).toBe(false);
    // The longest quote there can be, the most of one thing, all treatments, and every payment it can have.
    const long = quoteOf("included", Array.from({ length: MAX_QUOTE_LINE_ITEMS }, (_, index) => ["Item", index === 0 ? MAX_LINE_ITEM_QUANTITY : 1, 1, VAT_TREATMENTS[index % VAT_TREATMENTS.length]] as const));
    const parts = Array.from({ length: SCHEDULE_PARTS_MAX }, (_, index) => [index === SCHEDULE_PARTS_MAX - 1 ? REST : percent(1_000), before(60 - index)] as const);
    const whole = issued(paper(booking(long, scheduled(long, WEDDING_DAY, ...parts), WEDDING_DAY, { today: "2027-06-01" })), 1, "2027-06-01");
    expect([whole.rows.length, whole.about.payments.length, whole.amounts.length]).toEqual([200, 6, 5]);
    expect(InvoicePaperSchema.safeParse(whole).success).toBe(true);
    expect(InvoicePaperSchema.safeParse({ ...whole, rows: [...whole.rows, { ...whole.rows[1], grossMinor: 0, netMinor: 0, vatMinor: 0 }] }).success).toBe(false);
  });

  // The paper as it was issued, and its hashes. Were this to fail, papers issued before could no longer be shown:
  // what is new in the shape has to leave this one and its hash as they are.
  it("still reads a paper that was issued, by the hash it was issued with", () => {
    expect(invoicePaperDigest(ISSUED)).toBe("73359b798f559ee99c9c3a6e9c8f25a1ce2c31e83881706b38c50b53b8e93b47");
    expect(readInvoicePaper(JSON.parse(JSON.stringify(ISSUED)), "73359b798f559ee99c9c3a6e9c8f25a1ce2c31e83881706b38c50b53b8e93b47")).toEqual(ISSUED);
    const { label: _label, number: _number, issuedOn: _issuedOn, ...content } = ISSUED;
    expect(invoiceContentDigest(content)).toBe("30ebd610f136495853a95cd1c8eb0dcb0d735948549c1ac609a8b79e63275d6a");
  });

  it("is known by its hash: one letter changed, and it is not shown", () => {
    const { last } = made();
    const hash = invoicePaperDigest(last);
    expect(hash).toMatch(/^[a-f0-9]{64}$/u);
    expect(readInvoicePaper(JSON.parse(JSON.stringify(last)), hash)).toEqual(last);
    expect(readInvoicePaper({ ...last, about: { ...last.about, title: "Anna and Tim's wedding" } }, hash)).toBeNull();
    expect(readInvoicePaper({ ...last, totalMinor: 1 }, hash)).toBeNull();
    expect(readInvoicePaper(null, hash)).toBeNull();
    // The order in which a store hands its keys back is no change.
    expect(invoicePaperDigest(Object.fromEntries(Object.entries(last).reverse()) as InvoicePaper)).toBe(hash);
  });

  it("is seen by the hash of everything but its number and day", () => {
    const { last } = made();
    const seen = invoiceContentDigest(paper(theWedding));
    expect(invoiceContentDigest(paper({ ...theWedding }))).toBe(seen);
    for (const changed of [
      { ...theWedding, venue: { ...REGISTERED, billingAddress: "2 Quay Street" } },
      { ...theWedding, billTo: { name: "Anna Example", address: "2 Sample Road", reference: "PO 1" } },
      { ...theWedding, payTo: null },
      { ...theWedding, money: { received: [{ on: TODAY, how: "card", amountMinor: 1 }], backMinor: 0 } },
    ]) expect(invoiceContentDigest(paper(changed))).not.toBe(seen);
    expect(invoicePaperDigest(issued(paper(theWedding), 1, TODAY))).not.toBe(seen);
    // What was seen is never taken for what was issued, were they the same to the letter.
    expect(invoiceContentDigest(last)).not.toBe(invoicePaperDigest(last));
  });
});

describe("3,000 made-up bookings, from the first invoice to the last", () => {
  it("come to what was agreed and its VAT, with no figure below nothing and none left without money", () => {
    const next = chance(20_270_605);
    let papers = 0;
    let papersOff = 0;
    for (let count = 0; count < 3_000; count += 1) {
      const from = madeUp(next);
      const quote = from.accepted?.quote;
      if (quote === null || quote === undefined) throw new Error("each has a quote");
      const agreed = [quote.totalMinor, quote.vat?.vatMinor ?? 0];
      const earlier: InvoicePaper[] = [];
      let today = TODAY;
      for (let turn = 0; turn < 8; turn += 1) {
        const one = nextInvoice({ ...from, today, dueOn: today, earlier: earlier.map((paperBefore) => asEarlier(paperBefore)) });
        if (!one.ok) {
          expect(one.refusal.code).toBe("NOTHING_LEFT");
          break;
        }
        earlier.push(issued(one.content, turn + 1, today));
        papers += 1;
        today = dayAfter(today, next(90));
      }
      // Read whole once in ten: the reading takes far longer than the sums.
      if (count % 10 === 0) for (const one of earlier) InvoicePaperSchema.parse(one);
      const all = [earlier.reduce((gross, one) => gross + one.totalMinor, 0), earlier.reduce((vat, one) => vat + one.vatMinor, 0)];
      const below = earlier.some(({ amounts }) => amounts.some(({ netMinor, vatMinor, grossMinor }) => netMinor < 0 || vatMinor < 0 || grossMinor < 1));
      if (all[0] !== agreed[0] || all[1] !== agreed[1] || below) papersOff += 1;

      // The same payments, one by one, for a venue that takes its numbers elsewhere.
      const parts = from.accepted?.schedule?.parts ?? [];
      if (parts.length > 0 && count % 4 === 0) {
        const each = parts.map((_, index) => nextInvoice({ ...from, dueOn: TODAY, part: index + 1 }));
        const amounts = each.map((one) => (one.ok ? one.content.totalMinor : 0));
        expect(amounts).toEqual(parts.map(({ amountMinor }) => amountMinor));
        expect(each.reduce((vat, one) => vat + (one.ok ? one.content.vatMinor : 0), 0)).toBe(agreed[1]);
        expect(each.map((one) => (one.ok ? one.content.about.part : null))).toEqual(schedulePartNames(parts));
      }
    }
    expect(papersOff).toBe(0);
    expect(papers).toBeGreaterThan(6_000);
  });
});
