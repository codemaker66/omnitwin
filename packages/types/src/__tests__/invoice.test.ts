import { describe, expect, it } from "vitest";
import {
  InvoiceContentSchema, InvoicePaperSchema, invoiceContentDigest, invoicePaperDigest, invoiceRefusalWords, invoiceRowWords, nextInvoice, ratesOf, readInvoicePaper,
  receiptsFor, shareOut, INVOICE_REFUSALS, INVOICE_ROW_WORDS_MAX, type InvoiceContent, type InvoiceFrom, type InvoicePaper, type InvoiceRefusal,
} from "../invoice.js";
import { schedulePartNames } from "../schedule.js";
import {
  CONFERENCE_DAY, NOT_REGISTERED, REGISTERED, REST, TODAY, WEDDING_DAY, YES, asEarlier, before, booking, chance, conference, conferenceParts, dayAfter,
  issued, madeUp, percent, quoteOf, scheduled, wedding, weddingParts,
} from "./invoice-bookings.js";

// ---------------------------------------------------------------------------
// What an invoice comes to: the bookings that were worked through by hand, to
// the penny; the rules one by one; the shape a stored paper is held to; and
// 3,000 made-up bookings from the first invoice to the last.
// ---------------------------------------------------------------------------

function paper(from: InvoiceFrom): InvoiceContent {
  const next = nextInvoice(from);
  if (!next.ok) throw new Error(`refused: ${next.refusal.code}`);
  // Whatever it makes is what a stored paper is held to.
  return InvoiceContentSchema.parse(next.content);
}
function refusal(from: InvoiceFrom): InvoiceRefusal {
  const next = nextInvoice(from);
  if (next.ok) throw new Error("it made an invoice");
  return next.refusal;
}
const said = (from: InvoiceFrom): string => invoiceRefusalWords(refusal(from));
const sums = ({ totalMinor, vatMinor }: InvoiceContent): readonly [number, number] => [totalMinor, vatMinor];
const byRate = ({ amounts }: InvoiceContent): readonly (readonly [string | null, number, number])[] =>
  amounts.map(({ rate, grossMinor, vatMinor }) => [rate?.treatment ?? null, grossMinor, vatMinor]);
const words = ({ rows }: InvoiceContent): readonly string[] => rows.map((row) => row.words);

const theConference = booking(conference, conferenceParts, CONFERENCE_DAY);
const theWedding = booking(wedding, weddingParts, WEDDING_DAY);

/** Every invoice of a booking in turn, each issued on the day given. */
function inTurn(from: InvoiceFrom, ...days: readonly string[]): readonly InvoicePaper[] {
  const papers: InvoicePaper[] = [];
  for (const [index, today] of days.entries()) papers.push(InvoicePaperSchema.parse(issued(paper({ ...from, today, earlier: papers.map((one) => asEarlier(one)) }), index + 1, today)));
  return papers;
}

describe("the bookings worked through by hand", () => {
  it("divides the conference's first quarter by weight, and gives the last invoice what is left of the VAT", () => {
    const [first, last] = inTurn(theConference, TODAY, "2027-04-16");
    if (first === undefined || last === undefined) throw new Error("two invoices");
    expect(byRate(first)).toEqual([["standard", 22_000, 3_667], ["exempt", 11_250, 0]]);
    expect(sums(first)).toEqual([33_250, 3_667]);
    expect(first.dueOn).toBe(TODAY);
    expect(words(first)).toEqual(["Deposit for: Lunch; Technician", "Deposit for: Meeting room"]);
    expect(first.about).toEqual({ title: "Anna and Tom's wedding", eventDay: CONFERENCE_DAY, version: 2, part: "Deposit", agreedTotalMinor: 133_000 });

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
    expect(kept.about.part).toBeNull();
    expect(words(kept)).toEqual(["Payment received for: Hall; Dinner"]);
    expect(kept.dueOn).toBe("2027-04-01");
    expect(kept.received).toEqual([{ on: "2027-03-09", how: "bank transfer", amountMinor: 279_500 }]);
    expect(kept.taxPoints).toEqual([{ on: "2027-03-09", amountMinor: 279_500 }]);

    const none = "This event is not going ahead, and no money is on record that has no invoice, so nothing more is invoiced.";
    expect(said({ ...off, earlier: [asEarlier(issued(kept, 1, "2027-04-01"))] })).toBe(none);
    expect(said({ ...off, money: { received: [], backMinor: 0 } })).toBe(none);
    // The second invoice was credited because the event is off: what it asked for is not asked for again.
    const second = asEarlier(issued(paper({ ...off, event: theWedding.event, earlier: [asEarlier(issued(kept, 1, "2027-04-01"))] }), 2, "2027-04-01"), "off");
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
    const again = paper({ ...theWedding, earlier: [asEarlier(first, "again")] });
    expect(sums(again)).toEqual([322_245, 53_708]);
    expect(again.about.part).toBe("Deposit");
    expect(paper({ ...theWedding, earlier: [asEarlier(first, "off")] })).toMatchObject({ totalMinor: 644_490, about: { part: "Second payment" } });
    // The wrong one stands for nothing, so the last paper does not take it off.
    expect(paper({ ...theWedding, today: "2027-06-01", earlier: [asEarlier(first, "again")] })).toMatchObject({ totalMinor: 1_288_980, less: [] });
  });

  it("takes off what is left of an invoice of which a part was wrong, with that part's VAT", () => {
    const [first] = inTurn(theWedding, TODAY);
    if (first === undefined) throw new Error("one invoice");
    const { amounts, ...its } = asEarlier(first);
    const partly = { ...its, amounts: amounts.map((one) => ({ ...one, creditedMinor: 120_000, again: { grossMinor: 120_000, vatMinor: 20_000 } })) };
    const last = paper({ ...theWedding, today: "2027-06-01", earlier: [partly] });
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
  const money = { received: [{ on: "2027-03-09", how: "bank transfer", amountMinor: 300_000 }, { on: "2027-03-03", how: "card", amountMinor: 100_000 }], backMinor: 0 };

  it("gives the oldest invoice the first money, and splits a payment that goes over two", () => {
    expect(receiptsFor(money, 0, 322_245)).toEqual([{ on: "2027-03-03", how: "card", amountMinor: 100_000 }, { on: "2027-03-09", how: "bank transfer", amountMinor: 222_245 }]);
    expect(receiptsFor(money, 322_245, 644_490)).toEqual([{ on: "2027-03-09", how: "bank transfer", amountMinor: 77_755 }]);
    expect(receiptsFor(money, 400_000, 1)).toEqual([]);
  });

  it("takes what went back off the latest money", () => {
    expect(receiptsFor({ ...money, backMinor: 250_000 }, 0, 322_245)).toEqual([{ on: "2027-03-03", how: "card", amountMinor: 100_000 }, { on: "2027-03-09", how: "bank transfer", amountMinor: 50_000 }]);
    expect(receiptsFor({ ...money, backMinor: 500_000 }, 0, 322_245)).toEqual([]);
  });

  it("puts two payments of one day and one kind together", () => {
    const twice = { received: [{ on: TODAY, how: "cash", amountMinor: 5 }, { on: TODAY, how: "card", amountMinor: 7 }, { on: TODAY, how: "cash", amountMinor: 11 }], backMinor: 0 };
    expect(receiptsFor(twice, 0, 100)).toEqual([{ on: TODAY, how: "cash", amountMinor: 16 }, { on: TODAY, how: "card", amountMinor: 7 }]);
  });

  it("names the day of each sum that came before the invoice, and no day where it is the invoice's own", () => {
    expect(paper({ ...theWedding, today: "2027-03-20", money }).taxPoints).toEqual([{ on: "2027-03-03", amountMinor: 100_000 }, { on: "2027-03-09", amountMinor: 222_245 }]);
    expect(paper(theWedding).taxPoints).toEqual([]);
    expect(paper({ ...theWedding, money: { received: [{ on: TODAY, how: "card", amountMinor: 1_000 }], backMinor: 0 } }).taxPoints).toEqual([]);
  });

  it("counts from the event once an invoice is more than 14 days behind it, and money that came after the event has no day of its own", () => {
    const paidLate = { received: [{ on: "2027-05-01", how: "card", amountMinor: 100_000 }, { on: "2027-06-10", how: "card", amountMinor: 100_000 }], backMinor: 0 };
    const last = (today: string) => paper({ ...theWedding, today, money: paidLate }).taxPoints;
    expect(last("2027-06-19")).toEqual([{ on: "2027-05-01", amountMinor: 100_000 }]);
    expect(last("2027-06-20")).toEqual([{ on: "2027-05-01", amountMinor: 100_000 }, { on: WEDDING_DAY, amountMinor: 1_188_980 }]);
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

describe("what cannot be invoiced", () => {
  const { accepted } = theWedding;
  if (accepted === null) throw new Error("the wedding is accepted");
  const later = { ...theWedding, today: "2027-05-10" };
  const [first, second] = inTurn(theWedding, TODAY, TODAY);
  if (first === undefined || second === undefined) throw new Error("two invoices");
  const smaller = quoteOf("added", [["Grand Hall hire", 1, 180_000]]);
  const all = asEarlier(issued(paper({ ...theWedding, today: "2027-06-01" }), 1, "2027-06-01"));

  it.each<readonly [InvoiceRefusal["code"], InvoiceFrom, string]>([
    ["NOT_ACCEPTED", { ...theWedding, accepted: null }, "An invoice can be made once the client has accepted the proposal."],
    ["NO_QUOTE", { ...theWedding, accepted: { ...accepted, quote: null, schedule: undefined } }, "Version 2 has no quote, so there is nothing to invoice."],
    ["VAT_NOT_STATED", { ...theWedding, accepted: { ...accepted, quote: { ...quoteOf("not_registered", [["Hall", 1, 1_288_980]]), vat: undefined } } },
      "Version 2 does not say what of its price is VAT, so no invoice can be made from it."],
    ["VAT_STATUS_CHANGED", { ...theWedding, venue: NOT_REGISTERED }, "Whether the venue is registered for VAT has changed since version 2 was written, so its figures no longer hold."],
    ["RATE_CHANGED", { ...theWedding, accepted: { ...accepted, quote: quoteOf("added", [["Hall", 1, 100_000]], "2010-12-01"), schedule: undefined } },
      "A rate of VAT has changed since version 2 was written, so its figures no longer hold."],
    ["CREDIT_FIRST", { ...later, earlier: [asEarlier(first)], accepted: { ...accepted, version: 3, quote: smaller, schedule: undefined } },
      "Invoices already come to £3,222.45 at 20%, and version 3 has only £2,160.00 at 20%. Credit £1,062.45 of invoice VV-0001 first."],
    ["NOTHING_LEFT", { ...later, earlier: [all] }, "Everything in version 2 is invoiced."],
    ["NOTHING_LEFT", booking(quoteOf("included", [["Hall", 1, 0]]), undefined, null), "Version 2 comes to nothing, so there is nothing to invoice."],
    ["BILLING_DETAILS_MISSING", { ...theWedding, venue: { ...REGISTERED, legalName: null, billingAddress: null } }, "The venue's name and address on invoices are not set."],
    ["BILLING_DETAILS_MISSING", { ...theWedding, venue: { ...REGISTERED, legalName: null } }, "The venue's name on invoices is not set."],
    ["BILLING_DETAILS_MISSING", { ...theWedding, venue: { ...REGISTERED, billingAddress: null } }, "The venue's address on invoices is not set."],
    ["BILLING_DETAILS_MISSING", { ...theWedding, venue: { ...REGISTERED, vat: null } }, "Nobody has said yet whether the venue is registered for VAT."],
    ["BILLING_DETAILS_MISSING", { ...theWedding, venue: { ...REGISTERED, legalName: " " } }, "The venue's name on invoices is not set."],
    ["BILL_TO_MISSING", { ...theWedding, billTo: null }, "Nobody has said yet whom the invoice is made out to."],
    ["BILL_TO_MISSING", { ...theWedding, billTo: { name: " \n", address: "2 Sample Road", reference: null } }, "Nobody has said yet whom the invoice is made out to."],
  ])("%s", (code, from, sentence) => {
    expect(refusal(from).code).toBe(code);
    expect(said(from)).toBe(sentence);
    expect(INVOICE_REFUSALS).toContain(code);
  });

  it("names both things that are missing, and the latest invoice that can be credited", () => {
    expect(said({ ...theWedding, venue: { ...REGISTERED, legalName: null, billingAddress: null, vat: null } }))
      .toBe("The venue's name and address on invoices are not set. Nobody has said yet whether the venue is registered for VAT.");
    const over = { ...later, earlier: [asEarlier(first), asEarlier(second)], accepted: { ...accepted, quote: smaller, schedule: undefined } };
    expect(refusal(over)).toMatchObject({ code: "CREDIT_FIRST", label: "VV-0002", creditMinor: 644_490, invoicedMinor: 966_735, agreedMinor: 216_000 });
    // One that was credited already has nothing to credit.
    expect(refusal({ ...over, earlier: [asEarlier(first), asEarlier(second, "off")] })).toMatchObject({ label: "VV-0001", creditMinor: 322_245 });
  });

  it.each([
    ["at a rate that the version does not have", quoteOf("included", [["Hall", 1, 500_000, "exempt"]]), "£3,222.45 at 20%, and version 2 has nothing at 20%"],
  ] as const)("says what is too much: %s", (_what, quote, part) => {
    expect(said({ ...later, earlier: [asEarlier(first)], accepted: { ...accepted, quote, schedule: undefined } })).toContain(part);
  });

  it("says first what nobody can put right, then the version, then what somebody has to fill in", () => {
    const wrong: InvoiceFrom = {
      ...later, event: { day: null, goingAhead: false }, billTo: null, venue: { ...NOT_REGISTERED, legalName: null }, earlier: [all],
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
  });
});

describe("the shape a paper is held to", () => {
  const last = inTurn(theConference, TODAY, "2027-04-16")[1];
  if (last === undefined) throw new Error("two invoices");
  const reads = (change: Partial<Record<keyof InvoicePaper, unknown>>): boolean => InvoicePaperSchema.safeParse({ ...last, ...change }).success;
  const [room, lunch, technician] = last.rows;
  if (room === undefined || lunch === undefined || technician === undefined) throw new Error("three rows");

  it("reads its own", () => { expect(reads({})).toBe(true); });

  it.each<readonly [string, Partial<Record<keyof InvoicePaper, unknown>>]>([
    ["a row a penny off", { rows: [room, { ...lunch, netMinor: 61_668, grossMinor: 74_001 }, technician] }],
    ["a row whose sums do not come to it", { rows: [room, { ...lunch, netMinor: 61_668 }, technician] }],
    ["a penny moved from one rate to the other", { rows: [{ ...room, netMinor: 45_001, grossMinor: 45_001 }, { ...lunch, netMinor: 61_666, grossMinor: 73_999 }, technician] }],
    ["a total a penny off", { totalMinor: 99_751, netMinor: 88_752 }],
    ["VAT a penny off", { vatMinor: 11_000, netMinor: 88_750 }],
    ["VAT on what is exempt", { rows: [{ ...room, netMinor: 44_999, vatMinor: 1 }, { ...lunch, netMinor: 61_668, vatMinor: 12_332 }, technician] }],
    ["a rate without a number", { from: { ...last.from, vatNumber: null } }],
    ["a treatment that has a rate, without one", { rows: last.rows.map((row) => ({ ...row, rate: { treatment: "exempt", basisPoints: 2_000 } })) }],
    ["one rate twice", { amounts: [{ ...last.amounts[1], netMinor: 1, grossMinor: 1 }, last.amounts[0], { ...last.amounts[1], netMinor: 33_749, grossMinor: 33_749 }] }],
    ["an invoice for nothing", { amounts: [], rows: [{ ...room, netMinor: 0, grossMinor: 0 }], less: [], netMinor: 0, vatMinor: 0, totalMinor: 0 }],
    ["more received than it is for", { received: [{ on: TODAY, how: "card", amountMinor: 99_751 }] }],
    ["more at its tax points than it is for", { taxPoints: [{ on: TODAY, amountMinor: 99_751 }] }],
    ["money that came after it", { received: [{ on: "2027-04-17", how: "card", amountMinor: 1 }] }],
    ["bank details on a test", { test: true }],
    ["to be paid before it is issued", { dueOn: "2027-04-15" }],
    ["a day that is not in the calendar", { dueOn: "2027-04-31" }],
    ["a number that its label does not have", { number: 3 }],
    ["an earlier paper without a day", { less: last.less.map((row) => ({ ...row, issuedOn: null })) }],
    ["an earlier paper from a later day", { less: last.less.map((row) => ({ ...row, issuedOn: "2027-04-17" })) }],
    ["a key that nobody knows", { note: "x" } as Partial<Record<keyof InvoicePaper, unknown>>],
    ["a price of one with three decimals", { rows: [{ ...room, each: "450.000" }, lunch, technician] }],
    ["a quantity without a price", { rows: [{ ...room, each: null }, lunch, technician] }],
    ["another shape", { schemaVersion: "venviewer.invoice.v2" }],
    // Put right in the reading, it would no longer be what its hash was made of, and never be shown again.
    ["words with a space too many", { about: { ...last.about, title: `${last.about.title} ` } }],
  ])("does not read %s", (_what, change) => { expect(reads(change)).toBe(false); });

  it("does not read VAT on what is exempt, though every sum comes to it", () => {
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
    expect(InvoiceContentSchema.safeParse({ ...plain, taxPoints: [{ on: TODAY, amountMinor: 1 }] }).success).toBe(false);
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

  it("is known by its hash: one letter changed, and it is not shown", () => {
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
