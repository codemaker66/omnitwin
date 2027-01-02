import { describe, expect, it } from "vitest";
import {
  InvoiceContentSchema, InvoicePaperSchema, invoiceContentDigest, invoicePaperDigest, invoiceRefusalWords, invoiceRowWords, moneyOnInvoices, ratesOf, readInvoicePaper,
  shareOut, INVOICE_REFUSALS, INVOICE_ROW_WORDS_MAX, type Happened, type InvoicePaper, type InvoiceReceipt, type InvoiceRefusal,
} from "../invoice.js";
import { BILLING_ADDRESS_MAX, BILL_CONTACT_MAX, COMPANY_NUMBER_MAX, LEGAL_NAME_MAX } from "../billing-details.js";
import { MAX_LINE_ITEM_QUANTITY, MAX_PROPOSAL_TITLE_LENGTH, MAX_QUOTE_LINE_ITEMS, type QuoteSnapshot } from "../proposal.js";
import { SCHEDULE_PARTS_MAX, schedulePartNames, type Schedule } from "../schedule.js";
import { VAT_TREATMENTS } from "../vat.js";
import {
  CONFERENCE_DAY, NOT_REGISTERED, REGISTERED, REST, TODAY, WEDDING_DAY, YES, asEarlier, before, booking, byRate, chance, conference, conferenceParts, dayAfter,
  happenedIn, inItsOrder, inTurn, issued, madeUp, nextOf, paper, percent, quoteOf, refusal, said, scheduled, sums, wedding, weddingParts, words, type Earlier, type Money, type Note, type Told,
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
      today: "2027-04-01", event: { day: WEDDING_DAY, goingAhead: false }, money: { received: [{ on: "2027-03-09", how: "bank transfer", amountMinor: 279_500 }], back: [] },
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
    expect(said({ ...off, money: { received: [], back: [] } })).toBe(none);
    // The second invoice was credited because the event is off, and no money is there for it.
    const second = asEarlier(issued(paper({ ...off, event: theWedding.event, earlier: [asEarlier(issued(kept, 1, "2027-04-01"))] }), 2, "2027-04-01"), { because: "cancelled" });
    expect(said({ ...off, earlier: [asEarlier(issued(kept, 1, "2027-04-01")), second] })).toBe(none);
    // Of what is held, only what no invoice stands for: £500 came after the first.
    const more = { ...off, earlier: [asEarlier(issued(kept, 1, "2027-04-01"))], money: { received: [...off.money.received, { on: "2027-03-20", how: "card", amountMinor: 50_000 }], back: [] } };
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

  it("takes off the invoices before it in the order in which they were issued, also one that was made out again after the next", () => {
    const [first, second] = inTurn(theWedding, TODAY, "2027-04-07");
    if (first === undefined || second === undefined) throw new Error("two invoices");
    const both = [asEarlier(first, { because: "mistake", on: "2027-04-08" }), asEarlier(second)];
    const again = asEarlier(issued(paper({ ...theWedding, today: "2027-04-08", earlier: both }), 3, "2027-04-08"));
    expect(paper({ ...theWedding, today: "2027-05-22", earlier: [...both, again] }).less.map(({ label, grossMinor }) => [label, grossMinor])).toEqual([["VV-0002", 644_490], ["VV-0003", 322_245]]);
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
    const off = { ...theWedding, event: { day: WEDDING_DAY, goingAhead: false }, money: { received: [{ on: TODAY, how: "card", amountMinor: 100_000 }], back: [] } };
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
    const money = { received: [{ on: "2027-03-03", how: "bank transfer", amountMinor: 400_000 }], back: [] };
    const [first] = inTurn(theWedding, TODAY);
    if (first === undefined) throw new Error("one invoice");
    expect(paper({ ...theWedding, part: 1, earlier: [asEarlier(first)] }).totalMinor).toBe(322_245);
    expect(paper({ ...theWedding, part: 2, money }).received).toEqual([{ on: "2027-03-03", how: "bank transfer", amountMinor: 77_755 }]);
  });

  it("divides each payment as the invoices here would be", () => {
    // 5p with VAT beside 5p without, in 1p, 1p and the rest. The first penny is at 20%, so of what is open more is without VAT, and the second is.
    const pence = quoteOf("included", [["Sweets", 1, 5], ["Room", 1, 5, "exempt"]]);
    const from = booking(pence, scheduled(pence, WEDDING_DAY, [{ of: "amount", amountMinor: 1 }, YES], [{ of: "amount", amountMinor: 1 }, before(60)], [REST, before(14)]), WEDDING_DAY);
    expect(byRate(paper({ ...from, part: 3 }))).toEqual([["standard", 4, 1], ["exempt", 4, 0]]);
    expect(byRate(paper({ ...from, today: "2027-06-01", earlier: inTurn(from, TODAY, "2027-04-10").map((one) => asEarlier(one)) }))).toEqual([["standard", 4, 1], ["exempt", 4, 0]]);
  });

  it("offers a payment that is not there no paper, and one alone where none were agreed", () => {
    expect(said({ ...theWedding, part: 4 })).toBe("Version 2 has no such payment. Read this page again.");
    expect(refusal({ ...theWedding, part: 0 }).code).toBe("NO_SUCH_PART");
    const whole = booking(conference, undefined, CONFERENCE_DAY, { dueOn: "2027-03-31" });
    expect(paper({ ...whole, part: 1 }).totalMinor).toBe(133_000);
    expect(refusal({ ...whole, part: 2 }).code).toBe("NO_SUCH_PART");
  });

  it("offers of an event that is off only the payments that came", () => {
    const off = { ...theWedding, event: { day: WEDDING_DAY, goingAhead: false }, money: { received: [{ on: TODAY, how: "card", amountMinor: 400_000 }], back: [] } };
    expect(sums(paper({ ...off, part: 1 }))).toEqual([322_245, 53_708]);
    expect(paper({ ...off, part: 2 }).totalMinor).toBe(77_755);
    expect(said({ ...off, part: 3 })).toBe("This event is not going ahead, and no money is on record for this payment, so it is not invoiced.");
  });
});

type Named = readonly (readonly InvoiceReceipt[])[];
/**
 * What each of these papers has of the money, and last what is on none. The line
 * says of each payment, the first being 1, whose it is and how much it asks for.
 * Each named so much when it was issued. What goes back does so after that.
 */
function shared({ received, back }: Money, named: Named, line: readonly (readonly [paper: number, amountMinor: number])[]): Named {
  const today = "2027-12-31";
  const papers = named.map((its, paper): Earlier => {
    const payments = line.flatMap(([whose, amountMinor], index) => (whose === paper ? [{ number: index + 1, amountMinor }] : []));
    const [asksMinor, namedMinor] = [payments, its].map((all) => all.reduce((minor, { amountMinor }) => minor + amountMinor, 0));
    const grossMinor = Math.max(asksMinor ?? 0, namedMinor ?? 0);
    const off = { rate: null, grossMinor: grossMinor - (asksMinor ?? 0), vatMinor: 0 };
    // One that named more than it asks for now was reduced since.
    return { label: String(paper), issuedOn: null, version: 2, payments, received: its, amounts: [{ rate: null, grossMinor, vatMinor: 0 }], notes: off.grossMinor === 0 ? [] : [{ because: "reduction", on: null, amounts: [off] }] };
  });
  const theirs = happenedIn({ earlier: papers, money: { received: [], back: [] }, today });
  // What a paper names had come before the papers, and what none of them names came after.
  const isNamed = (one: Happened): boolean => one.what === "money came" && named.some((its) => its.some(({ on, how }) => on === one.on && how === one.how));
  const cameAndWent = happenedIn({ earlier: [], money: { received, back }, today });
  const happened = [...cameAndWent.filter(isNamed), ...theirs, ...cameAndWent.filter((one) => !isNamed(one))];
  const stands = moneyOnInvoices({ accepted: null, event: { day: null, goingAhead: true }, today, happened });
  if (!stands.ok) throw new Error(stands.refusal.code);
  // As a paper prints it: each day and kind once.
  const inWords = (its: readonly { readonly id: string; readonly amountMinor: number }[]): readonly InvoiceReceipt[] => {
    const once = new Map<string, InvoiceReceipt>();
    for (const { id, amountMinor } of its) {
      const of = received[Number(id.slice(4))];
      if (of !== undefined) once.set(`${of.on} ${of.how}`, { on: of.on, how: of.how, amountMinor: amountMinor + (once.get(`${of.on} ${of.how}`)?.amountMinor ?? 0) });
    }
    return [...once.values()];
  };
  return [...papers.map(({ label }) => inWords(stands.invoices.find((one) => one.label === label)?.money ?? [])), inWords(stands.none)];
}

type Sums = readonly (readonly [on: string, amountMinor: number])[];
/** What went back, and of which payment: the day on which that had come. Where there is one payment alone nobody has to say it. */
type Returns = readonly (readonly [on: string, amountMinor: number, cameOn?: string])[];
/** The same money, of which some went back. */
const wentBack = (money: Money, ...sums: Returns): Money => ({
  ...money, back: sums.map(([on, amountMinor, cameOn]) => {
    const at = money.received.findIndex((its) => its.on === cameOn);
    if (cameOn !== undefined && at < 0) throw new Error(`nothing came on ${cameOn}`);
    return { on, amountMinor, ...(cameOn === undefined ? {} : { id: `pay-${String(at).padStart(3, "0")}` }) };
  }),
});

describe("what had come for it, and the day of tax", () => {
  /** Papers that named nothing yet, and the line of what they ask for: the first paper is 0. */
  const papersOf = (from: Money, ...line: readonly (readonly [paper: number, amountMinor: number])[]) => shared(from, [[], []], line).map((its) => its.map(({ on, how, amountMinor }) => [on, how, amountMinor]));
  const money = { received: [{ on: "2027-03-09", how: "bank transfer", amountMinor: 300_000 }, { on: "2027-03-03", how: "card", amountMinor: 100_000 }], back: [] };

  it("gives the first in the line the first money, and splits a payment that goes over two", () => {
    expect(papersOf(money, [0, 322_245], [1, 644_490])).toEqual([[["2027-03-03", "card", 100_000], ["2027-03-09", "bank transfer", 222_245]], [["2027-03-09", "bank transfer", 77_755]], []]);
    expect(papersOf(money, [0, 390_000], [1, 9_999])).toEqual([[["2027-03-03", "card", 100_000], ["2027-03-09", "bank transfer", 290_000]], [["2027-03-09", "bank transfer", 9_999]], [["2027-03-09", "bank transfer", 1]]]);
    // An invoice for two payments, with one between them that has its own.
    expect(papersOf(money, [0, 50_000], [1, 40_000], [0, 30_000])[0]).toEqual([["2027-03-03", "card", 60_000], ["2027-03-09", "bank transfer", 20_000]]);
  });

  it("takes what went back off the payment that it was, wherever that is", () => {
    const [THIRD, NINTH] = ["2027-03-03", "2027-03-09"];
    const back = (...sums: Returns) => papersOf(wentBack(money, ...sums), [0, 322_245]);
    expect(back(["2027-03-10", 250_000, NINTH])).toEqual([[["2027-03-03", "card", 100_000], ["2027-03-09", "bank transfer", 50_000]], [], []]);
    // On the day it came itself, and on the day before the second came.
    expect(back([NINTH, 100_000, NINTH])).toEqual([[["2027-03-03", "card", 100_000], ["2027-03-09", "bank transfer", 200_000]], [], []]);
    expect(back(["2027-03-08", 100_000, THIRD])).toEqual([[["2027-03-09", "bank transfer", 300_000]], [], []]);
    // In the order of their days, however they are listed.
    expect(back(["2027-03-10", 30_000, NINTH], ["2027-03-04", 60_000, THIRD])).toEqual([[["2027-03-03", "card", 40_000], ["2027-03-09", "bank transfer", 270_000]], [], []]);
    expect(back(["2027-03-10", 300_000, NINTH], ["2027-03-10", 100_000, THIRD])).toEqual([[], [], []]);
    // What is left goes out as before, the oldest first.
    expect(papersOf(wentBack(money, ["2027-03-10", 30_000, NINTH]), [0, 90_000], [1, 500_000])).toEqual([[["2027-03-03", "card", 90_000]], [["2027-03-03", "card", 10_000], ["2027-03-09", "bank transfer", 270_000]], []]);
    // The first return is the sum that is on no paper, the second the latest paper's: also where the second is written down first.
    const [one, two, ten] = ["2027-03-01", "2027-03-02", "2027-03-10"].map((on) => ({ on, how: "card", amountMinor: 100 }));
    if (one === undefined || two === undefined || ten === undefined) throw new Error("three payments");
    const returns: Returns = [["2027-03-05", 100, one.on], ["2027-03-12", 100, ten.on]];
    for (const listed of [returns, [...returns].reverse()]) {
      expect(shared(wentBack({ received: [one, two, ten], back: [] }, ...listed), [[two], [ten]], [[0, 100], [1, 100]])).toEqual([[two], [], []]);
    }
  });

  it("takes what went back of two payments off both, also where they had not come yet by its day", () => {
    const line = { received: [["2027-03-03", 100_000], ["2027-03-09", 300_000], ["2027-03-20", 50_000]].map(([on, amountMinor]) => ({ on: String(on), how: "card", amountMinor: Number(amountMinor) })), back: [] };
    const back = (on: string, ...minor: readonly number[]) => papersOf(wentBack(line, ...minor.map((one, index) => [on, one, line.received[index]?.on] as const)), [0, 90_000], [1, 500_000]);
    expect(back("2027-03-04", 100_000, 30_000)).toEqual([[["2027-03-09", "card", 90_000]], [["2027-03-09", "card", 180_000], ["2027-03-20", "card", 50_000]], []]);
    expect(back("2027-03-01", 100_000, 30_000)).toEqual([[["2027-03-09", "card", 90_000]], [["2027-03-09", "card", 180_000], ["2027-03-20", "card", 50_000]], []]);
    expect(back("2027-03-01", 100_000, 300_000, 10_000)).toEqual([[["2027-03-20", "card", 40_000]], [], []]);
  });

  it("puts two payments of one day and one kind together", () => {
    const twice = { received: [{ on: TODAY, how: "cash", amountMinor: 5 }, { on: TODAY, how: "card", amountMinor: 7 }, { on: TODAY, how: "cash", amountMinor: 11 }], back: [] };
    expect(papersOf(twice, [0, 100])[0]).toEqual([[TODAY, "cash", 16], [TODAY, "card", 7]]);
  });

  it("leaves each paper the money it named, as far as it is still there and still asked for", () => {
    const [card, transfer] = [{ on: "2027-03-03", how: "card" }, { on: "2027-03-09", how: "bank transfer" }];
    const share = (first: number, ...back: Returns) => {
      return shared(wentBack(money, ...back), [[{ ...transfer, amountMinor: 250_000 }], [{ ...card, amountMinor: 100_000 }, { ...transfer, amountMinor: 10_000 }]], [[0, first], [1, 200_000]]).map((its) => its.map(({ on, amountMinor }) => [on, amountMinor]));
    };
    // The first asks for 2,600.00 and named 2,500.00: it has 100.00 of what nobody named, and the second the rest of that.
    expect(share(260_000)).toEqual([[["2027-03-09", 260_000]], [["2027-03-03", 100_000], ["2027-03-09", 40_000]], []]);
    // Less is asked for now: what the first named beyond that is free, and the second has it.
    expect(share(200_000)).toEqual([[["2027-03-09", 200_000]], [["2027-03-03", 100_000], ["2027-03-09", 100_000]], []]);
    // 400.00 more came than they named: 100.00 has paid the rest of the first, and 300.00 are on the second. Given back, they are all of the second, which is the last.
    expect(share(260_000, ["2027-03-10", 40_000, transfer.on])).toEqual([[["2027-03-09", 260_000]], [["2027-03-03", 100_000]], []]);
    expect(share(260_000, ["2027-03-10", 55_000, transfer.on])).toEqual([[["2027-03-09", 245_000]], [["2027-03-03", 100_000]], []]);
    // It was the card's money, whatever is free since: both papers ask for that.
    expect(share(260_000, ["2027-03-05", 30_000, card.on])).toEqual([[["2027-03-09", 260_000]], [["2027-03-03", 70_000], ["2027-03-09", 40_000]], []]);
    // All of that, and 100.00 of the transfer.
    expect(share(260_000, ["2027-03-05", 100_000, card.on], ["2027-03-12", 10_000, transfer.on])).toEqual([[["2027-03-09", 260_000]], [["2027-03-09", 30_000]], []]);
    // A payment was put right: 500.00 less came than the first had named.
    expect(shared({ received: [{ ...transfer, amountMinor: 200_000 }], back: [] }, [[{ ...transfer, amountMinor: 250_000 }], []], [[0, 250_000], [1, 50_000]])).toEqual([[{ ...transfer, amountMinor: 200_000 }], [], []]);
    // The first of what it named never came. It keeps the rest, and has other money in its place.
    expect(shared({ received: [{ ...transfer, amountMinor: 290_000 }], back: [] }, [[{ ...card, amountMinor: 100_000 }, { ...transfer, amountMinor: 190_000 }]], [[0, 290_000]])).toEqual([[{ ...transfer, amountMinor: 290_000 }], []]);
    // Two sums of one day stand as they were written down, whichever of them the paper named first.
    const cash = { ...card, how: "cash" };
    expect(shared({ received: [{ ...card, amountMinor: 70_000 }, { ...cash, amountMinor: 30_000 }], back: [] }, [[{ ...cash, amountMinor: 30_000 }]], [[0, 90_000]])[0])
      .toEqual([{ ...card, amountMinor: 60_000 }, { ...cash, amountMinor: 30_000 }]);
  });

  it("has a payment's rest behind what its first invoice still asks for, and the next payment behind both", () => {
    const [first] = inTurn(theWedding, TODAY);
    if (first === undefined) throw new Error("one invoice");
    // £1,000.00 of the deposit's invoice was wrong, and the client paid the two parts of the deposit on two days.
    const from = { ...theWedding, money: { received: [["2027-03-09", 222_245], ["2027-03-11", 100_000], ["2027-04-05", 644_490]].map(([on, amountMinor]) => ({ on: String(on), how: "card", amountMinor: Number(amountMinor) })), back: [] } };
    const wrong = asEarlier(first, { because: "mistake", minor: 100_000 });
    const rest = paper({ ...from, today: "2027-03-20", earlier: [wrong] });
    expect(rest).toMatchObject({ totalMinor: 100_000, about: { part: "Rest of the deposit" }, received: [{ on: "2027-03-11", amountMinor: 100_000 }] });
    const second = paper({ ...from, today: "2027-04-06", earlier: [wrong, asEarlier(issued(rest, 2, "2027-03-20"))] });
    expect(second).toMatchObject({ about: { part: "Second payment" }, received: [{ on: "2027-04-05", amountMinor: 644_490 }] });
  });

  it("goes by what each invoice asks for now: money that was taken off is not waited for", () => {
    const [first] = inTurn(theWedding, TODAY);
    if (first === undefined) throw new Error("one invoice");
    const money = { received: [{ on: "2027-03-09", how: "card", amountMinor: 300_000 }, { on: "2027-04-05", how: "card", amountMinor: 644_490 }], back: [] };
    const second = paper({ ...theWedding, today: "2027-04-06", money, earlier: [asEarlier(first, { because: "reduction", minor: 22_245 })] });
    expect(second.received).toEqual([{ on: "2027-04-05", how: "card", amountMinor: 644_490 }]);
  });

  it("names the day of each sum that came before the invoice, and no day where it is the invoice's own", () => {
    expect(paper({ ...theWedding, today: "2027-03-20", money }).taxPoints)
      .toEqual([{ on: "2027-03-03", amountMinor: 100_000, vatMinor: 16_667 }, { on: "2027-03-09", amountMinor: 222_245, vatMinor: 37_041 }]);
    expect(paper(theWedding).taxPoints).toEqual([]);
    expect(paper({ ...theWedding, money: { received: [{ on: TODAY, how: "card", amountMinor: 1_000 }], back: [] } }).taxPoints).toEqual([]);
  });

  it("counts from the event once an invoice is more than 14 days behind it, and money that came after the event has no day of its own", () => {
    const paidLate = { received: [{ on: "2027-05-01", how: "card", amountMinor: 100_000 }, { on: "2027-06-10", how: "card", amountMinor: 100_000 }], back: [] };
    const last = (today: string) => paper({ ...theWedding, today, money: paidLate }).taxPoints;
    expect(last("2027-06-19")).toEqual([{ on: "2027-05-01", amountMinor: 100_000, vatMinor: 16_667 }]);
    // The last of them has what is left of the VAT: £2,148.30 in all.
    expect(last("2027-06-20")).toEqual([{ on: "2027-05-01", amountMinor: 100_000, vatMinor: 16_667 }, { on: WEDDING_DAY, amountMinor: 1_188_980, vatMinor: 198_163 }]);
  });

  it("gives money that came on the event's own day no day of its own", () => {
    const paidThen = { received: [{ on: "2027-06-04", how: "card", amountMinor: 100_000 }, { on: WEDDING_DAY, how: "card", amountMinor: 200_000 }], back: [] };
    expect(paper({ ...theWedding, today: "2027-06-08", money: paidThen }).taxPoints.map(({ on, amountMinor }) => [on, amountMinor])).toEqual([["2027-06-04", 100_000]]);
  });

  it("gives all money its own day where the event is off, also what came after the day it was to be", () => {
    const kept = { received: [{ on: "2027-06-01", how: "card", amountMinor: 100_000 }, { on: "2027-06-10", how: "card", amountMinor: 50_000 }], back: [] };
    expect(paper({ ...theWedding, today: "2027-07-30", event: { day: WEDDING_DAY, goingAhead: false }, money: kept }).taxPoints.map(({ on, amountMinor }) => [on, amountMinor]))
      .toEqual([["2027-06-01", 100_000], ["2027-06-10", 50_000]]);
  });

  it("splits the VAT over the days at every rate, and the days together never have more than the paper", () => {
    // £332.50, of which £36.67 is VAT, in three sums.
    const three = { received: [["2027-03-04", 10_000], ["2027-03-05", 10_000], ["2027-03-06", 13_250]].map(([on, amountMinor]) => ({ on: String(on), how: "card", amountMinor: Number(amountMinor) })), back: [] };
    const { vatMinor, taxPoints } = paper({ ...theConference, today: "2027-03-20", money: three });
    expect(taxPoints).toEqual([{ on: "2027-03-04", amountMinor: 10_000, vatMinor: 1_103 }, { on: "2027-03-05", amountMinor: 10_000, vatMinor: 1_103 }, { on: "2027-03-06", amountMinor: 13_250, vatMinor: 1_461 }]);
    expect(taxPoints.reduce((all, one) => all + one.vatMinor, 0)).toBe(vatMinor);
    // £1.00 holds 17p. Each 33p holds 6p, so 5p are left for the last 34p, which would hold 6p by themselves.
    const pound = quoteOf("included", [["Sweets", 1, 100]]);
    const pence = { received: [["2027-03-04", 33], ["2027-03-05", 33], ["2027-03-06", 34]].map(([on, amountMinor]) => ({ on: String(on), how: "card", amountMinor: Number(amountMinor) })), back: [] };
    expect(paper(booking(pound, scheduled(pound, WEDDING_DAY, [REST, YES]), WEDDING_DAY, { today: "2027-03-20", money: pence })).taxPoints.map((one) => one.vatMinor)).toEqual([6, 6, 5]);
  });

  it("has one day of tax for all that came on it, however it came", () => {
    const both = { received: [{ on: "2027-03-09", how: "card", amountMinor: 100_000 }, { on: "2027-03-09", how: "cash", amountMinor: 50_000 }], back: [] };
    const its = paper({ ...theWedding, today: "2027-03-20", money: both });
    expect(its.received).toHaveLength(2);
    expect(its.taxPoints).toEqual([{ on: "2027-03-09", amountMinor: 150_000, vatMinor: 25_000 }]);
  });

  it("gives a day of tax the VAT of every rate", () => {
    // Half of 1,200.00 at 20% and of 630.00 at 5% came on the day: 100.00 and 15.00.
    const quote = quoteOf("included", [["Dinner", 1, 120_000], ["Heating", 1, 63_000, "reduced"]]);
    const money = { received: [{ on: "2027-03-04", how: "card", amountMinor: 91_500 }], back: [] };
    expect(paper(booking(quote, undefined, WEDDING_DAY, { today: "2027-03-20", dueOn: "2027-04-20", money })).taxPoints).toEqual([{ on: "2027-03-04", amountMinor: 91_500, vatMinor: 11_500 }]);
  });

  it("does not count a payment that is written down for a day to come", () => {
    const early = { received: [{ on: TODAY, how: "card", amountMinor: 100_000 }, { on: "2027-03-04", how: "cheque", amountMinor: 100_000 }], back: [] };
    expect(paper({ ...theWedding, money: early }).received).toEqual([{ on: TODAY, how: "card", amountMinor: 100_000 }]);
    expect(paper({ ...theWedding, money: early, event: { day: WEDDING_DAY, goingAhead: false } }).totalMinor).toBe(100_000);
  });

  it("says no word of tax for a venue that is not registered", () => {
    const quote = quoteOf("not_registered", [["Hall", 1, 100_000], ["Dinner", 10, 2_000]]);
    const only = paper(booking(quote, scheduled(quote, WEDDING_DAY, [REST, YES]), WEDDING_DAY, { today: "2027-07-01", money: { received: [{ on: "2027-04-01", how: "card", amountMinor: 1_000 }], back: [] } }));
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
  const first = (...notes: readonly Note[]) => asEarlier(issued(paper(theWedding), 1, TODAY), ...notes);
  const all = () => asEarlier(issued(paper({ ...theWedding, today: "2027-06-01" }), 1, "2027-06-01"));
  const ELSEWHERE = "Make this invoice in your accounts.";

  // Each booking is made when its case runs: a paper that cannot be made is that case's fault and no other's.
  it.each<readonly [InvoiceRefusal["code"], () => Told, string]>([
    ["NOT_ACCEPTED", () => ({ ...theWedding, accepted: null }), "An invoice can be made once the client has accepted the proposal."],
    ["NO_QUOTE", () => ({ ...theWedding, accepted: { ...accepted, quote: null, schedule: undefined } }), "Version 2 has no quote, so there is nothing to invoice."],
    ["VAT_NOT_STATED", () => ({ ...theWedding, accepted: { ...accepted, quote: { ...quoteOf("not_registered", [["Hall", 1, 1_288_980]]), vat: undefined } } }),
      `Version 2 does not say what of its price is VAT, so no invoice can be made from it. ${ELSEWHERE}`],
    ["VAT_STATUS_CHANGED", () => ({ ...theWedding, venue: NOT_REGISTERED }), `Whether the venue is registered for VAT has changed since version 2 was written, so its figures no longer hold. ${ELSEWHERE}`],
    ["RATE_CHANGED", () => ({ ...theWedding, accepted: { ...accepted, quote: quoteOf("added", [["Hall", 1, 100_000]], "2010-12-01"), schedule: undefined } }),
      `A rate of VAT has changed since version 2 was written, and this invoice falls after the change. ${ELSEWHERE}`],
    ["NEWER_VERSION", () => ({ ...later, earlier: [first()], accepted: { ...accepted, version: 3 } }), `The client accepted version 3 after invoice VV-0001 was issued, and invoices for that cannot be made here yet. ${ELSEWHERE}`],
    ["ACCOUNTANT_DECIDES", () => ({ ...theWedding, earlier: [first()], venue: NOT_REGISTERED }),
      `Whether the venue is registered for VAT has changed, and part of this booking is from before that: an invoice, money or the event itself. The venue's accountant has to say what of it is VAT. ${ELSEWHERE}`],
    ["ACCOUNTANT_DECIDES", () => ({ ...later, earlier: [first()], accepted: { ...accepted, quote: quoteOf("added", [["Hall", 1, 100_000]], "2010-12-01"), schedule: undefined } }),
      `A rate of VAT has changed, and part of this booking is from before that: an invoice, money or the event itself. The venue's accountant has to say which rate it has. ${ELSEWHERE}`],
    ["WHICH_PAYMENT", () => ({ ...later, money: { ...came([TODAY, 100_000], [TODAY, 200_000]), back: [{ on: "2027-04-02", amountMinor: 150_050 }] } }), "£1,500.50 was given back on 2 April. Say which payment it was. If it was of more than one, take that record back and write down how much of each payment went back."],
    ["SEVERAL_PAYMENTS", () => ({ ...later, money: { ...came([TODAY, 100_000], [TODAY, 100_000]), back: [{ on: "2027-04-02", amountMinor: 150_050 }] } }),
      "£1,500.50 was given back on 2 April. No one payment that it could be of had so much left. Take that record back, and write down how much of each payment went back."],
    ["PAYMENT_MISSING", () => ({ ...later, money: { ...came([TODAY, 100_000]), back: [{ on: "2027-04-02", amountMinor: 150_050 }] } }),
      "Of what was given back on 2 April, £500.50 is of no payment that is on record. Write down the payment that is missing, or take that record back."],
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

  it("names all that the venue has not said, and the latest invoice from before the version", () => {
    expect(said({ ...theWedding, venue: { ...REGISTERED, legalName: null, billingAddress: null, vat: null } }))
      .toBe("The venue's name and address on invoices are not set. Nobody has said yet whether the venue is registered for VAT.");
    const [one, two] = inTurn(theWedding, TODAY, TODAY).map((its) => asEarlier(its));
    if (one === undefined || two === undefined) throw new Error("two invoices");
    expect(refusal({ ...later, earlier: [one, two], accepted: { ...accepted, version: 3 } })).toEqual({ code: "NEWER_VERSION", version: 3, label: "VV-0002" });
  });

  it("says first what cannot be done here, then what the venue has to say, then what a change of VAT stops, then what this invoice needs", () => {
    const wrong: Told = {
      ...later, event: { day: null, goingAhead: false }, billTo: null, venue: { ...REGISTERED, legalName: null, vat: null }, earlier: [all()],
      accepted: { ...accepted, version: 3, quote: { ...quoteOf("not_registered", [["Hall", 1, 100_000]]), vat: undefined }, schedule: undefined }, vatAnswers: [{ on: TODAY, registered: false }, { on: "2027-05-01", registered: true }],
      money: { received: [{ on: TODAY, how: "card", amountMinor: 200_000 }], back: [] },
    };
    const same = { ...wrong, accepted: { ...accepted, schedule: undefined }, money: { received: [], back: [] } };
    // 1,500.00 went back: of two payments of a day, of both of them, or of 1,000.00.
    const [which, several, less] = [[100_000, 200_000], [100_000, 100_000], [100_000]].map((sums): Told => ({ ...same, money: { ...came(...sums.map((minor) => [TODAY, minor] as const)), back: [{ on: "2027-04-02", amountMinor: 150_000 }] } }));
    if (which === undefined || several === undefined || less === undefined) throw new Error("three of them");
    const on = { ...same, event: { day: null, goingAhead: true } };
    const none = { ...wrong, earlier: [], event: { day: null, goingAhead: true } };
    const told = { ...none, venue: REGISTERED };
    const silent = { ...told, vatAnswers: [] };
    const old = { ...silent, accepted: { ...accepted, quote: quoteOf("added", [["Hall", 1, 100_000]], "2010-12-01"), schedule: undefined } };
    const right = { ...old, accepted: { ...accepted, schedule: undefined } };
    const states: readonly Told[] = [{ ...wrong, accepted: null }, { ...wrong, accepted: { ...accepted, quote: null }, part: 9 }, { ...wrong, part: 9 }, wrong, which, several, less, same, on, none, told, silent, { ...silent, venue: NOT_REGISTERED, accepted: { ...accepted, schedule: undefined } }, old, right, { ...right, billTo: theWedding.billTo }];
    const codes = states.map((from) => refusal(from).code);
    expect(codes).toEqual([
      "NOT_ACCEPTED", "NO_QUOTE", "NO_SUCH_PART", "NEWER_VERSION", "WHICH_PAYMENT", "SEVERAL_PAYMENTS", "PAYMENT_MISSING", "EVENT_OFF", "NOTHING_LEFT", "BILLING_DETAILS_MISSING", "ACCOUNTANT_DECIDES", "VAT_NOT_STATED", "VAT_STATUS_CHANGED", "RATE_CHANGED", "BILL_TO_MISSING", "DUE_DAY_NEEDED",
    ]);
    expect(codes).toEqual(INVOICE_REFUSALS);
  });
});

const came = (...sums: Sums): Money =>
  ({ received: sums.map(([on, amountMinor]) => ({ on, how: "bank transfer", amountMinor })), back: [] });
/** The same booking with another accepted version. */
function newer(from: Told, version: number, quote: QuoteSnapshot, schedule?: Schedule): Told {
  if (from.accepted === null) throw new Error("it is accepted");
  return { ...from, accepted: { ...from.accepted, version, quote, schedule } };
}

describe("a newer version", () => {
  it("has its invoices where none was made before it, and none where one was, credited or not", () => {
    const [first] = inTurn(theWedding, TODAY);
    if (first === undefined) throw new Error("one invoice");
    // Not a figure of it is another.
    const next = newer(theWedding, 3, wedding, weddingParts);
    expect(paper(next)).toMatchObject({ totalMinor: 322_245, about: { version: 3, part: "Deposit" } });
    const none = "The client accepted version 3 after invoice VV-0001 was issued, and invoices for that cannot be made here yet. Make this invoice in your accounts.";
    for (const notes of [[], [{ because: "mistake" }], [{ because: "reduction", minor: 22_245 }]] as const) expect(said({ ...next, today: "2027-04-12", earlier: [asEarlier(first, ...notes)] })).toBe(none);
    // Numbers that are taken elsewhere are not known here, and nor are those invoices.
    expect(paper({ ...next, part: 1, earlier: [asEarlier(first)] }).totalMinor).toBe(322_245);
  });

  it("keeps no money for a wrong invoice that nobody can make again, as the version has nothing at its rate: that pays the one that stands", () => {
    const dinner = quoteOf("included", [["Dinner", 1, 900_000]]);
    const from = booking(dinner, scheduled(dinner, WEDDING_DAY, [percent(2_500), YES], [REST, before(14)]), WEDDING_DAY);
    const [first, second] = inTurn(from, TODAY, TODAY);
    if (first === undefined || second === undefined) throw new Error("two invoices");
    const now: Told = { ...from, today: "2027-04-12", earlier: [asEarlier(first, { because: "mistake", on: "2027-04-12" }), asEarlier(second)], money: came(["2027-04-10", 225_000]) };
    const its = [{ id: "pay-000", amountMinor: 225_000 }];
    expect(moneyOnInvoices(inItsOrder(now))).toEqual({ ok: true, invoices: [{ label: "VV-0002", toPayMinor: 675_000, money: [] }], none: its });
    const exempt = newer(now, 3, quoteOf("included", [["Hall hire", 1, 900_000, "exempt"]]));
    expect(moneyOnInvoices(inItsOrder(exempt))).toEqual({ ok: true, invoices: [{ label: "VV-0002", toPayMinor: 675_000, money: its }], none: [] });
  });
});

describe("after a credit note", () => {
  const whole = booking(quoteOf("included", [["Dinner", 1, 360_000]]), undefined, WEDDING_DAY, { dueOn: "2027-04-01" });

  it("does not invoice again what was taken off the booking, also where the rest of that invoice was wrong", () => {
    const paid = issued(paper(whole), 1, TODAY);
    expect(said({ ...whole, earlier: [asEarlier(paid, { because: "reduction", minor: 72_000 })] })).toBe("Everything in version 2 is invoiced.");
    const again = paper({ ...whole, earlier: [asEarlier(paid, { because: "reduction", minor: 72_000 }, { because: "mistake" })] });
    expect(sums(again)).toEqual([288_000, 48_000]);
    expect(again.less.map(({ label, grossMinor, vatMinor }) => [label, grossMinor, vatMinor])).toEqual([[null, 72_000, 12_000]]);
    for (const because of ["mistake", "cancelled"] as const) expect(sums(paper({ ...whole, earlier: [asEarlier(paid, { because, minor: 72_000 })] }))).toEqual([72_000, 12_000]);
  });

  it("takes off the last paper what each invoice still asks for, and in a row of its own what was taken off the booking", () => {
    const [first, second] = inTurn(theWedding, TODAY, TODAY);
    if (first === undefined || second === undefined) throw new Error("two invoices");
    // £50.00 off the first, then the rest of it was wrong and stands for nothing. £100.00 off the second.
    const earlier = [asEarlier(first, { because: "reduction", minor: 5_000 }, { because: "mistake" }), asEarlier(second, { because: "reduction", minor: 10_000 })];
    const last = paper({ ...theWedding, today: "2027-06-01", earlier });
    expect(last.less.map(({ label, issuedOn, grossMinor, vatMinor }) => [label, issuedOn, grossMinor, vatMinor])).toEqual([["VV-0002", TODAY, 634_490, 105_748], [null, null, 15_000, 2_500]]);
    expect(sums(last)).toEqual([1_288_980 - 644_490 - 5_000, 214_830 - 107_415 - 833]);
    expect(last.about).toMatchObject({ part: "Deposit and balance", payments: [{ number: 1, amountMinor: 317_245 }, { number: 3, amountMinor: 322_245 }] });
    expect(InvoicePaperSchema.safeParse(issued(last, 3, "2027-06-01")).success).toBe(true);
  });
});

describe("a last invoice with very many before it", () => {
  it("lists the booking and up to 200 of them, and with more says by rate what it is for", () => {
    const quote = quoteOf("included", [["Dinner", 1, 100_000]]);
    const off = { ...booking(quote, undefined, WEDDING_DAY, { dueOn: "2027-04-01" }), event: { day: WEDDING_DAY, goingAhead: false }, money: { received: [{ on: TODAY, how: "card", amountMinor: 1 }], back: [] } };
    const penny = asEarlier(issued(paper(off), 1, TODAY));
    const after = (many: number) => paper({ ...off, event: theWedding.event, money: { received: [], back: [] }, earlier: Array.from({ length: many }, (_, index) => ({ ...penny, label: `VV-${String(index + 1)}` })) });
    expect(after(200)).toMatchObject({ totalMinor: 99_800, rows: [{ words: "Dinner" }] });
    expect(after(200).less).toHaveLength(200);
    expect(after(201)).toMatchObject({ totalMinor: 99_799, rows: [{ words: "Balance for: Dinner" }], less: [] });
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

  it("counts every invoice of a payment for it, not the last alone", () => {
    const [first, second] = two();
    const wrong = asEarlier(second, { because: "mistake", minor: 100_000 });
    const rest = paper({ ...from, today: "2027-06-02", earlier: [asEarlier(first), wrong] });
    expect(rest).toMatchObject({ totalMinor: 100_000, about: { part: "Rest of the second payment" } });
    // Then the deposit's is found wrong as well.
    const again = paper({ ...from, today: "2027-06-03", earlier: [asEarlier(first, { because: "mistake" }), wrong, asEarlier(issued(rest, 3, "2027-06-02"))] });
    expect(again).toMatchObject({ totalMinor: 225_000, about: { part: "Deposit" } });
  });

  it("gives a paper for two payments the money of both before the next has any", () => {
    const both = issued(paper({ ...from, today: "2027-06-01" }), 1, "2027-06-01");
    expect(both.received).toMatchObject([{ on: "2027-03-10", amountMinor: 225_000 }]);
    const last = paper({ ...from, today: "2027-09-04", earlier: [asEarlier(both)], money: came(["2027-03-10", 225_000], ["2027-06-02", 450_000], ["2027-08-20", 100_000]) });
    expect(last).toMatchObject({ about: { part: "Balance" }, received: [{ on: "2027-08-20", amountMinor: 100_000 }] });
  });

  it("has the money that the wrong paper named, also where the next one was made before it", () => {
    // Both payments came and both papers named theirs. Then money that had come before either is found.
    const paid = { ...from, today: "2027-06-03", money: came(["2027-03-10", 225_000], ["2027-06-02", 450_000]) };
    const first = issued(paper({ ...paid, today: "2027-03-11" }), 1, "2027-03-11");
    const second = issued(paper({ ...paid, earlier: [asEarlier(first)] }), 2, "2027-06-03");
    const again = paper({ ...paid, today: "2027-06-04", money: came(["2027-03-10", 225_000], ["2027-06-02", 450_000], ["2027-03-01", 100_000]), earlier: [asEarlier(first, { because: "mistake" }), asEarlier(second)] });
    expect(again).toMatchObject({ about: { part: "Deposit" }, received: [{ on: "2027-03-10", amountMinor: 225_000 }] });
    // Where only a part of it was wrong, it keeps the first of its money and the new one has the last.
    const inTwo = { ...from, today: "2027-03-20", money: came(["2027-03-09", 125_000], ["2027-03-11", 100_000]) };
    const part = asEarlier(issued(paper(inTwo), 1, "2027-03-20"), { because: "mistake", minor: 100_000 });
    expect(paper({ ...inTwo, today: "2027-03-21", earlier: [part], money: came(["2027-03-09", 125_000], ["2027-03-11", 100_000], ["2027-03-01", 100_000]) }))
      .toMatchObject({ about: { part: "Rest of the deposit" }, received: [{ on: "2027-03-11", amountMinor: 100_000 }] });
    // Only for the payment that it was for.
    const later = { ...paid, today: "2027-06-04", money: came(["2027-03-10", 225_000], ["2027-06-02", 450_000]), earlier: [asEarlier(first), asEarlier(second, { because: "mistake" })] };
    expect(paper(later)).toMatchObject({ about: { part: "Second payment" }, received: [{ on: "2027-06-02", amountMinor: 450_000 }] });
    const unpaid = { ...from, today: "2027-05-06", money: came(["2027-05-05", 600_000]) };
    const early = issued(paper({ ...unpaid, earlier: [asEarlier(two()[0])] }), 2, "2027-05-06");
    expect(early).toMatchObject({ about: { part: "Second payment" }, received: [{ on: "2027-05-05", amountMinor: 375_000 }] });
    const wrong = [two()[0], early].map((one) => asEarlier(one, { because: "mistake" }));
    expect(paper({ ...unpaid, today: "2027-05-20", money: came(["2027-05-05", 600_000], ["2027-03-01", 225_000]), earlier: wrong }))
      .toMatchObject({ about: { part: "Deposit" }, received: [{ on: "2027-03-01", amountMinor: 225_000 }] });
  });
});

/** 9,800.00, of which 1,800.00 exempt: 2,450.00 at the yes, 4,900.00 by 29 June and 2,450.00 by 14 August. */
const HALL_DAY = "2027-08-28";
const hall = quoteOf("included", [["Hall hire", 1, 180_000, "exempt"], ["Dinner", 110, 6_500], ["Band", 1, 85_000]]);
const theHall = booking(hall, scheduled(hall, HALL_DAY, [percent(2_500), YES], [percent(5_000), before(60)], [REST, before(14)]), HALL_DAY);

describe("the VAT of a paper that is made out again", () => {
  /** The same booking in four quarters: 2,000.00 at 20% and 450.00 exempt each. */
  const quarters = { ...theHall, ...booking(hall, scheduled(hall, HALL_DAY, [percent(2_500), YES], [percent(2_500), before(90)], [percent(2_500), before(60)], [REST, before(14)]), HALL_DAY) };
  const second = (...notes: readonly Note[]) => {
    const [deposit, next] = inTurn(theHall, TODAY, "2027-06-10");
    if (deposit === undefined || next === undefined) throw new Error("two invoices");
    return [asEarlier(deposit), asEarlier(next, ...notes)];
  };

  it("is that of the wrong one, as it stood when it was credited", () => {
    // The band does not come: 850.00 at 20% off the second invoice, which leaves 4,050.00 with 525.00. Then the name on it is found wrong.
    const earlier = second({ because: "reduction", minor: 85_000 }, { because: "mistake" });
    const again = paper({ ...theHall, today: "2027-06-15", earlier });
    expect(sums(again)).toEqual([405_000, 52_500]);
    expect(byRate(again)).toEqual([["standard", 315_000, 52_500], ["exempt", 90_000, 0]]);
    const last = paper({ ...theHall, today: "2027-08-10", earlier: [...earlier, asEarlier(issued(again, 3, "2027-06-15"))] });
    expect(sums(last)).toEqual([245_000, 33_334]);
  });

  it("is that of the last wrong one, and what is asked for the first time beside it is divided as always", () => {
    const [deposit, next] = inTurn(quarters, TODAY, "2027-05-20");
    if (deposit === undefined || next === undefined) throw new Error("two invoices");
    // 850.00 at 20% off the second: 1,150.00 with 191.66, and 450.00. Its name was wrong, and wrong once more on the one in its place.
    const wrong = [asEarlier(deposit), asEarlier(next, { because: "reduction", minor: 85_000 }, { because: "mistake" })];
    const again = paper({ ...quarters, today: "2027-06-01", earlier: wrong });
    expect(byRate(again)).toEqual([["standard", 115_000, 19_166], ["exempt", 45_000, 0]]);
    const twice = [...wrong, asEarlier(issued(again, 3, "2027-06-01"), { because: "mistake" })];
    // By then the third payment is due too: 2,450.00 of the 4,900.00 that no paper ever asked for.
    expect(byRate(paper({ ...quarters, today: "2027-07-01", earlier: twice }))).toEqual([["standard", 315_000, 52_500], ["exempt", 90_000, 0]]);
    // 100.00 more had come off that one before it was found wrong: 1,050.00 with 174.99.
    const less = [...wrong, asEarlier(issued(again, 3, "2027-06-01"), { because: "reduction", minor: 10_000 }, { because: "mistake" })];
    expect(byRate(paper({ ...quarters, today: "2027-07-01", earlier: less }))).toEqual([["standard", 305_000, 50_833], ["exempt", 90_000, 0]]);
  });

  it("is that of each wrong one where it comes in the place of two, and counts one for two payments once", () => {
    const [deposit, next] = inTurn(quarters, TODAY, "2027-05-20");
    if (deposit === undefined || next === undefined) throw new Error("two invoices");
    // 850.00 off the one and 400.00 off the other: 1,150.00 with 191.66 and 1,600.00 with 266.66.
    const each = [asEarlier(deposit, { because: "reduction", minor: 85_000 }, { because: "mistake" }), asEarlier(next, { because: "reduction", minor: 40_000 }, { because: "mistake" })];
    expect(byRate(paper({ ...quarters, today: "2027-06-01", earlier: each }))).toEqual([["standard", 275_000, 45_832], ["exempt", 90_000, 0]]);
    // The first two on one paper: 850.00 off it leaves 3,150.00 with 525.00 and 900.00. The third is asked for with them.
    const both = issued(paper({ ...quarters, today: "2027-06-01", money: came(["2027-05-30", 300_000]) }), 1, "2027-06-01");
    const wrong = asEarlier(both, { because: "reduction", minor: 85_000 }, { because: "mistake" });
    const again = paper({ ...quarters, today: "2027-07-01", earlier: [wrong], money: came(["2027-05-30", 300_000], ["2027-03-10", 100_000]) });
    expect(byRate(again)).toEqual([["standard", 515_000, 52_500 + 33_333], ["exempt", 135_000, 0]]);
    expect(again.received).toMatchObject([{ on: "2027-03-10", amountMinor: 100_000 }, { on: "2027-05-30", amountMinor: 300_000 }]);
  });

  it("is that of the wrong one that had its very sum, before that of a later wrong one", () => {
    // 1,000.00 at 20% of the paper in the first one's place are cancelled, and the name on the rest is wrong too: all 2,450.00 are asked for again.
    const first = asEarlier(issued(paper(theHall), 1, TODAY), { because: "mistake" });
    const again = asEarlier(issued(paper({ ...theHall, earlier: [first] }), 2, TODAY), { because: "cancelled", minor: 100_000 }, { because: "mistake" });
    expect(byRate(paper({ ...theHall, today: "2027-04-05", earlier: [first, again] }))).toEqual([["standard", 200_000, 33_333], ["exempt", 45_000, 0]]);
  });

  it("has as much of it as is asked for again, and only what a mistake took back", () => {
    const off = { ...theHall, today: "2027-04-02", event: { day: HALL_DAY, goingAhead: false }, money: came(["2027-03-10", 245_000]) };
    // Kept, and 850.00 at 20% off it: 1,150.00 and 450.00 of 1,600.00. Then the name is wrong, and 800.00 of the money went back.
    const kept = asEarlier(issued(paper(off), 1, "2027-04-02"), { because: "reduction", minor: 85_000 }, { because: "mistake" });
    expect(byRate(paper({ ...off, today: "2027-04-05", earlier: [kept], money: wentBack(off.money, ["2027-04-03", 165_000]) }))).toEqual([["standard", 57_500, 9_583], ["exempt", 22_500, 0]]);
    // The last of two wrong ones is the one that it comes in the place of.
    const both = [asEarlier(issued(paper(off), 1, "2027-04-02"), { because: "mistake" }), { ...kept, label: "HH-0002" }];
    expect(byRate(paper({ ...off, today: "2027-04-05", earlier: both, money: wentBack(off.money, ["2027-04-03", 85_000]) }))).toEqual([["standard", 115_000, 19_166], ["exempt", 45_000, 0]]);
    // Neither had the sum that is kept now: the last one still.
    expect(byRate(paper({ ...off, today: "2027-04-05", earlier: both, money: wentBack(off.money, ["2027-04-03", 165_000]) }))).toEqual([["standard", 57_500, 9_583], ["exempt", 22_500, 0]]);
    // The deposit's own invoice was wrong, and what is kept comes in its place under no payment's name.
    const deposit = (on: string) => asEarlier(issued(paper(theHall), 1, TODAY), { because: "reduction", minor: 85_000, on }, { because: "mistake", on });
    expect(byRate(paper({ ...off, earlier: [deposit("2027-04-02")], money: wentBack(off.money, ["2027-04-01", 85_000]) }))).toEqual([["standard", 115_000, 19_166], ["exempt", 45_000, 0]]);
    // Also where that was credited before any money came: what comes meanwhile is put by for it.
    expect(byRate(paper({ ...off, earlier: [deposit(TODAY)], money: wentBack(off.money, ["2027-04-01", 85_000]) }))).toEqual([["standard", 115_000, 19_166], ["exempt", 45_000, 0]]);
    // Cancelled before any money came, nothing was ever paid on it: by the weight of what is open, 7,150.00 and 1,800.00.
    const before_ = asEarlier(issued(paper(theHall), 1, TODAY), { because: "reduction", minor: 85_000, on: TODAY }, { because: "cancelled", on: TODAY });
    expect(byRate(paper({ ...off, earlier: [before_], money: wentBack(off.money, ["2027-04-01", 85_000]) }))).toEqual([["standard", 127_821, 21_304], ["exempt", 32_179, 0]]);
    // So does what was cancelled: the money that is left was paid on it.
    const cancelled = asEarlier(issued(paper(off), 1, "2027-04-02"), { because: "reduction", minor: 85_000 }, { because: "cancelled" });
    expect(byRate(paper({ ...off, today: "2027-04-05", earlier: [cancelled], money: wentBack(off.money, ["2027-04-03", 165_000]) }))).toEqual([["standard", 57_500, 9_583], ["exempt", 22_500, 0]]);
  });
});

describe("no pound on two papers", () => {
  it("leaves an invoice the money it named when an earlier payment is found and written down after it", () => {
    const quote = quoteOf("included", [["Dinner", 1, 900_000]]);
    const from = booking(quote, scheduled(quote, "2027-09-18", [percent(2_500), YES], [percent(5_000), { on: "date", date: "2027-06-01" }], [REST, before(14)]), "2027-09-18", { today: "2027-04-05", money: came(["2027-04-02", 225_000]) });
    const first = issued(paper(from), 1, "2027-04-05");
    expect(first.received).toMatchObject([{ on: "2027-04-02", amountMinor: 225_000 }]);
    const second = paper({ ...from, today: "2027-04-06", money: came(["2027-04-02", 225_000], ["2027-03-30", 225_000]), earlier: [asEarlier(first)] });
    expect(second).toMatchObject({ totalMinor: 450_000, received: [{ on: "2027-03-30", amountMinor: 225_000 }], taxPoints: [{ on: "2027-03-30", amountMinor: 225_000, vatMinor: 37_500 }] });
  });

  it("gives the last paper the money that a reduction of the first set free", () => {
    // 180.00 off the deposit after the second invoice named its money.
    const paid = { ...theHall, money: came(["2027-02-19", 245_000], ["2027-06-28", 490_000]) };
    const first = issued(paper({ ...paid, today: "2027-02-15" }), 1, "2027-02-15");
    const second = issued(paper({ ...paid, today: "2027-06-29", earlier: [asEarlier(first)] }), 2, "2027-06-29");
    expect(second.received).toMatchObject([{ on: "2027-06-28", amountMinor: 490_000 }]);
    const last = paper({ ...paid, today: "2027-08-14", earlier: [asEarlier(first, { because: "reduction", minor: 18_000 }), asEarlier(second)] });
    expect(last).toMatchObject({ totalMinor: 245_000, received: [{ on: "2027-02-19", amountMinor: 18_000 }] });
  });

  it("leaves what was given back out of the paper that nobody has made yet", () => {
    const [first] = inTurn({ ...theWedding, money: came([TODAY, 322_245]) }, TODAY);
    if (first === undefined) throw new Error("one invoice");
    const from = { ...theWedding, today: "2027-04-06", earlier: [asEarlier(first)], money: wentBack(came([TODAY, 322_245], ["2027-03-01", 50_000]), ["2027-04-01", 20_000, "2027-03-01"]) };
    expect(paper(from).received).toMatchObject([{ on: "2027-03-01", amountMinor: 30_000 }]);
    expect(paper({ ...from, money: wentBack(from.money, ["2027-04-01", 50_000, "2027-03-01"], ["2027-04-01", 10_000, TODAY]) }).received).toEqual([]);
  });
});

describe("money that went back", () => {
  /** What the next paper of this booking names, and the days of tax it says. */
  const names = (today: string, came_: Sums, back: Returns, earlier: readonly Earlier[] = [], from = theHall) => {
    const { about, received, taxPoints } = paper({ ...from, today, earlier, money: wentBack(came(...came_), ...back) });
    return [about.part, received.map(({ on, amountMinor }) => [on, amountMinor]), taxPoints.map(({ on, amountMinor, vatMinor }) => [on, amountMinor, vatMinor])];
  };
  const made = (today: string, number: number, came_: Sums = [], back: Returns = [], earlier: readonly Earlier[] = []) => issued(paper({ ...theHall, today, earlier, money: wentBack(came(...came_), ...back) }), number, today);

  it("is not on a paper made after it came again: the paper has the day on which it came again", () => {
    const again = ["Deposit", [["2027-04-05", 245_000]], [["2027-04-05", 245_000, 33_333]]];
    // By card and not to be, then by transfer.
    expect(names("2027-04-06", [["2027-03-28", 245_000], ["2027-04-05", 245_000]], [["2027-04-02", 245_000, "2027-03-28"]])).toEqual(again);
    // Called off, given back and credited; then the event goes ahead after all.
    const first = made("2027-03-28", 1, [["2027-03-28", 245_000]]);
    expect(first.received).toMatchObject([{ on: "2027-03-28", amountMinor: 245_000 }]);
    expect(names("2027-04-06", [["2027-03-28", 245_000], ["2027-04-05", 245_000]], [["2027-04-02", 245_000, "2027-03-28"]], [asEarlier(first, { because: "cancelled" })])).toEqual(again);
    // Where no payments were agreed.
    const whole = { ...theHall, ...booking(hall, undefined, HALL_DAY) };
    expect(names("2027-04-06", [["2027-03-28", 980_000], ["2027-04-05", 980_000]], [["2027-04-02", 980_000, "2027-03-28"]], [], whole)).toEqual([null, [["2027-04-05", 980_000]], [["2027-04-05", 980_000, 133_334]]]);
  });

  it("is of the payment that it was, and leaves the next one whole", () => {
    const second = ["Second payment", [["2027-06-20", 490_000]], [["2027-06-20", 490_000, 66_667]]];
    const deposit = asEarlier(made("2027-02-15", 1));
    // The deposit paid twice; and 100.00 of it off as goodwill.
    expect(names("2027-06-21", [["2027-02-19", 245_000], ["2027-02-20", 245_000], ["2027-06-20", 490_000]], [["2027-02-22", 245_000, "2027-02-20"]], [deposit])).toEqual(second);
    expect(names("2027-06-21", [["2027-02-19", 245_000], ["2027-06-20", 490_000]], [["2027-03-01", 10_000, "2027-02-19"]], [asEarlier(made("2027-02-15", 1), { because: "reduction", minor: 10_000 })])).toEqual(second);
    // The deposit's own paper named the money that went back, and has what came for it again.
    const named = asEarlier(made("2027-02-20", 1, [["2027-02-19", 245_000]]));
    expect(names("2027-06-21", [["2027-02-19", 245_000], ["2027-03-15", 245_000], ["2027-06-20", 490_000]], [["2027-03-10", 245_000, "2027-02-19"]], [named])).toEqual(second);
    // One paper for each payment.
    expect(names("2027-06-21", [["2027-02-19", 245_000], ["2027-02-20", 245_000], ["2027-06-20", 490_000]], [["2027-02-22", 245_000, "2027-02-20"]], [], { ...theHall, part: 2 })).toEqual(second);
  });

  it("comes off nothing before its day has come, like a payment that is still to come", () => {
    expect(names("2027-03-05", [["2027-03-04", 245_000]], [["2027-03-06", 245_000]])).toEqual(["Deposit", [["2027-03-04", 245_000]], [["2027-03-04", 245_000, 33_333]]]);
    const off = { ...theHall, today: "2027-03-05", event: { day: HALL_DAY, goingAhead: false }, money: wentBack(came(["2027-03-04", 245_000]), ["2027-03-06", 245_000]) };
    expect(paper(off).totalMinor).toBe(245_000);
    expect(refusal({ ...off, today: "2027-03-06" }).code).toBe("EVENT_OFF");
  });

  it("takes a payment that became smaller, or that never came, off the paper that named it and off no other", () => {
    const [february, june] = [["2027-02-19", 245_000], ["2027-06-20", 490_000]] as const;
    const first = made("2027-02-20", 1, [february]);
    const second = made("2027-06-21", 2, [february, june], [], [asEarlier(first)]);
    const both = [asEarlier(first), asEarlier(second)];
    const last = (...sums: Sums) => names("2027-08-10", sums, [], both);
    const place = (...sums: Sums) => shared(came(...sums), both.map(({ received }) => received), [[0, 245_000], [1, 490_000]]).slice(0, 2).map((its) => its.map(({ on, amountMinor }) => [on, amountMinor]));
    // 500.00 of the deposit went back to the card it came from.
    expect(place(["2027-02-19", 195_000], june)).toEqual([[["2027-02-19", 195_000]], [june]]);
    expect(place(june)).toEqual([[], [june]]);
    // The deposit still waits for them, before the balance has any of what comes next.
    expect(last(["2027-02-19", 195_000], june, ["2027-08-09", 245_000])).toEqual(["Balance", [["2027-08-09", 195_000]], [["2027-08-09", 195_000, 26_531]]]);
    expect(last(june, ["2027-08-09", 245_000])).toEqual(["Balance", [], []]);
  });
});

describe("in whose place a paper comes", () => {
  const offOn = { ...theHall.event, goingAhead: false };
  /** The next paper of the hall: on this day, for what came and went back, behind these invoices; of an event that is off with `offOn`. */
  const next = (today: string, came_: Sums, earlier: readonly Earlier[] = [], back: Returns = [], more: Partial<Told> = {}) => paper({ ...theHall, today, earlier, money: wentBack(came(...came_), ...back), ...more });
  const made = (number: number, ...asked: Parameters<typeof next>) => issued(next(...asked), number, asked[0]);
  const says = (...asked: Parameters<typeof next>) => { const its = next(...asked); return [its.about.part, ...sums(its), its.received.map(({ on, amountMinor }) => [on, amountMinor])]; };
  const [march, june] = [["2027-03-10", 245_000], ["2027-06-20", 490_000]] as const;
  /** The first two invoices of the hall, each paid. */
  const deposit = () => made(1, "2027-03-11", [march]);
  const second = () => made(2, "2027-06-21", [march, june], [asEarlier(deposit())]);

  // Both invoices are credited in full, and some of the money goes back: what is kept came first.
  it.each([
    ["the second payment", [["2027-07-05", 490_000, "2027-06-20"]], [245_000, 33_333, [march]]],
    ["all but 1,000.00", [["2027-07-05", 490_000, "2027-06-20"], ["2027-07-05", 145_000, "2027-03-10"]], [100_000, 13_606, [["2027-03-10", 100_000]]]],
    ["as much as the deposit", [["2027-07-05", 245_000, "2027-06-20"]], [490_000, 66_667, [march, ["2027-06-20", 245_000]]]],
  ] as const)("has of an event that is off the money that is still there, what went back is off before it takes any over: %s", (_what, back, kept) => {
    for (const because of ["cancelled", "mistake"] as const) {
      const both = [asEarlier(deposit(), { because }), asEarlier(second(), { because })];
      expect(says("2027-07-06", [march, june], both, back, { event: offOn })).toEqual([null, ...kept]);
    }
  });

  it("has of an event that is off the money of the invoice that was cancelled, not that of the one that stands", () => {
    // Only the deposit's invoice is credited. The second stands, and was paid after it was issued.
    const unpaid = made(2, "2027-06-11", [march], [asEarlier(deposit())]);
    expect(unpaid.received).toEqual([]);
    expect(says("2027-07-06", [march, june], [asEarlier(deposit(), { because: "cancelled" }), asEarlier(unpaid)], [], { event: offOn })).toEqual([null, 245_000, 33_333, [march]]);
  });

  it("has of an event that is off the money of a wrong one and of a cancelled one on one paper, once no invoice that stands is unpaid", () => {
    // Half of the second payment came, and nothing of the balance, whose invoice stands. The name on the deposit's was wrong.
    const half: Sums = [march, ["2027-06-20", 245_000]];
    const part = made(2, "2027-06-21", half, [asEarlier(deposit())]);
    const last = made(3, "2027-08-10", half, [asEarlier(deposit()), asEarlier(part)]);
    expect(last.received).toEqual([]);
    const both = [asEarlier(deposit(), { because: "mistake" }), asEarlier(part, { because: "cancelled" })];
    expect(said({ ...theHall, today: "2027-08-12", event: offOn, money: came(...half), earlier: [...both, asEarlier(last)] })).toBe("Invoice VV-0003 is not paid. Credit it if it is no longer to be paid.");
    expect(says("2027-08-12", half, [...both, asEarlier(last, { because: "cancelled" })], [], { event: offOn })).toEqual([null, 490_000, 66_667, half]);
  });

  it("has the money of the wrong one, though a later invoice stands: where no payments were agreed", () => {
    const whole = { accepted: booking(hall, undefined, HALL_DAY).accepted, dueOn: "2027-08-14" };
    const kept = made(1, "2027-03-15", [march], [], [], { ...whole, event: offOn });
    const rest = made(2, "2027-04-02", [march], [asEarlier(kept)], [], whole);
    expect(sums(rest)).toEqual([735_000, 100_001]);
    expect(says("2027-04-06", [march], [asEarlier(kept, { because: "mistake" }), asEarlier(rest)], [], whole)).toEqual([null, 245_000, 33_333, [march]]);
  });

  it("has the money of the wrong one, though a later invoice stands: for the rest of the same payment", () => {
    // 2,000.00 at 20% of the second payment are cancelled and given back while it is off, and invoiced again once it goes ahead.
    const less = { because: "cancelled", minor: 200_000 } as const;
    const back: Returns = [["2027-07-05", 200_000, "2027-06-20"]];
    const rest = made(3, "2027-07-10", [march, june], [asEarlier(deposit()), asEarlier(second(), less)], back);
    expect(rest).toMatchObject({ about: { part: "Rest of the second payment" }, totalMinor: 200_000, received: [] });
    expect(says("2027-07-12", [march, june], [asEarlier(deposit()), asEarlier(second(), less, { because: "mistake", on: "2027-07-12" }), asEarlier(rest)], back)).toEqual(["Rest of the second payment", 290_000, 33_334, [["2027-06-20", 290_000]]]);
  });

  it("has the money of the wrong one for its own payment, before that of a later wrong one of the same sum for none", () => {
    // As much as the deposit comes once more and is kept while it is off. Both names were wrong, and it goes ahead.
    const all: Sums = [march, ["2027-03-20", 245_000]];
    const kept = made(2, "2027-03-21", all, [asEarlier(deposit())], [], { event: offOn });
    expect(kept).toMatchObject({ totalMinor: 245_000, received: [{ on: "2027-03-20" }] });
    expect(says("2027-03-25", all, [asEarlier(deposit(), { because: "mistake" }), asEarlier(kept, { because: "mistake" })])).toEqual(["Deposit", 245_000, 33_333, [march]]);
  });

  it("has the money of a wrong one that named no payment", () => {
    // 1,000.00 of the deposit are kept while it is off. It goes ahead, the rest of the deposit has its invoice, and the first name was wrong.
    const some: Sums = [["2027-03-10", 100_000]];
    const kept = made(1, "2027-03-13", some, [], [], { event: offOn });
    const rest = made(2, "2027-04-01", some, [asEarlier(kept)]);
    expect(rest).toMatchObject({ about: { part: "Rest of the deposit" }, totalMinor: 145_000, received: [] });
    expect(says("2027-04-05", some, [asEarlier(kept, { because: "mistake" }), asEarlier(rest)])).toEqual(["Rest of the deposit", 100_000, 13_606, some]);
  });

  it("has the VAT of the wrong one, though a later invoice stands", () => {
    // 500.00 at 20% off the deposit that is kept: 1,950.00 with 250.00. As much comes again and has its own paper; then the first name was wrong.
    const kept = made(1, "2027-03-13", [march], [], [], { event: offOn });
    const less = { because: "reduction", minor: 50_000 } as const;
    const back: Returns = [["2027-03-20", 50_000, "2027-03-10"]];
    const all: Sums = [march, ["2027-04-02", 50_000]];
    const later = made(2, "2027-04-03", all, [asEarlier(kept, less)], back, { event: offOn });
    expect(later.received).toMatchObject([{ on: "2027-04-02", amountMinor: 50_000 }]);
    expect(says("2027-04-05", all, [asEarlier(kept, less, { because: "mistake" }), asEarlier(later)], back, { event: offOn })).toEqual([null, 195_000, 25_000, [["2027-03-10", 195_000]]]);
    // 100.00 more come in: 1,950.00 as on the wrong one, and 100.00 divided by what is open, 81.63 of it at 20%.
    const more: Sums = [...all, ["2027-04-04", 10_000]];
    expect(byRate(next("2027-04-05", more, [asEarlier(kept, less, { because: "mistake" }), asEarlier(later)], back, { event: offOn }))).toEqual([["standard", 158_163, 26_361], ["exempt", 46_837, 0]]);
    // It goes ahead, and 1,000.00 were kept, less 100.00 at 20%: 716.33 with 119.39 and 183.67. The rest of the deposit is 1,450.00 more.
    const small = asEarlier(made(1, "2027-03-13", [["2027-03-10", 100_000]], [], [], { event: offOn }), { because: "reduction", minor: 10_000 }, { because: "mistake" });
    expect(byRate(next("2027-04-05", [["2027-03-10", 90_000]], [small]))).toEqual([["standard", 190_000, 31_667], ["exempt", 45_000, 0]]);
  });

  it("has the money of a wrong one whose own payment is full with what was kept, in whatever payment its sum is open now", () => {
    // The deposit has its invoice; 1,000.00 more are kept while it is off; once it goes ahead the rest of the second payment has one.
    const all: Sums = [march, ["2027-03-20", 100_000]];
    const kept = made(2, "2027-04-02", all, [asEarlier(deposit())], [], { event: offOn });
    const rest = made(3, "2027-04-11", all, [asEarlier(deposit()), asEarlier(kept)]);
    expect(rest).toMatchObject({ about: { part: "Rest of the second payment" }, totalMinor: 390_000 });
    const wrong = [asEarlier(deposit(), { because: "mistake" }), asEarlier(kept), asEarlier(rest)];
    const again = made(4, "2027-04-12", all, wrong);
    expect([again.about.part, ...sums(again), again.received]).toMatchObject(["Rest of the deposit", 145_000, 19_728, [{ on: "2027-03-10", amountMinor: 145_000 }]]);
    // The other 1,000.00 of it: they were paid on the wrong one, and no invoice that is still open gets them.
    expect(says("2027-04-12", all, [...wrong, asEarlier(again)])).toEqual(["Rest of the second payment", 100_000, 13_605, [["2027-03-10", 100_000]]]);
  });

  it("keeps, while the event goes ahead, what was paid on the wrong one when other money goes back", () => {
    // The deposit came on 20 March and is on its invoice. 1,000.00 of 10 March are found later, and 500.00 go back: of those.
    const [paid, found]: Sums = [["2027-03-20", 245_000], ["2027-03-10", 100_000]];
    if (paid === undefined || found === undefined) throw new Error("two sums");
    const unpaid = asEarlier(made(1, "2027-03-11", []), { because: "mistake" });
    const named = made(2, "2027-03-21", [paid], [unpaid]);
    expect(says("2027-03-26", [paid, found], [unpaid, asEarlier(named, { because: "mistake" })], [["2027-03-25", 50_000, "2027-03-10"]])).toEqual(["Deposit", 245_000, 33_333, [paid]]);
  });

  it("has no money that went back when an invoice was cancelled, once the event goes ahead after all", () => {
    const all = [march, ["2027-03-20", 490_000]] as const;
    const paid = made(2, "2027-03-21", all, [asEarlier(deposit())]);
    const back: Returns = [["2027-04-05", 245_000, "2027-03-10"]];
    expect(says("2027-04-21", all, [asEarlier(deposit(), { because: "cancelled" }), asEarlier(paid)], back)).toEqual(["Deposit", 245_000, 33_333, []]);
    // Nor where the name on that invoice had been wrong before, and only a part of the one in its place was cancelled.
    const again = made(2, "2027-03-12", [march], [asEarlier(deposit(), { because: "mistake" })]);
    const three = [asEarlier(deposit(), { because: "mistake" }), asEarlier(again), asEarlier(made(3, "2027-03-21", all, [asEarlier(deposit(), { because: "mistake" }), asEarlier(again)]))];
    const some = [three[0], asEarlier(again, { because: "cancelled", minor: 50_000 }), three[2]].flatMap((one) => one ?? []);
    expect(says("2027-04-21", all, some, [["2027-04-05", 50_000, "2027-03-10"]])).toEqual(["Rest of the deposit", 50_000, 8_333, []]);
  });

  it("has each pound once, and leaves an earlier invoice what nobody had named", () => {
    // The deposit's invoice stands unpaid. While it is off 3,450.00 come: 1,000.00 are above it, are kept, and the name on that paper is wrong.
    const all: Sums = [["2027-04-03", 345_000]];
    const unpaid = made(1, "2027-03-11", []);
    const kept = made(2, "2027-04-04", all, [asEarlier(unpaid)], [], { event: offOn });
    expect(sums(kept)).toEqual([100_000, 13_606]);
    expect(says("2027-05-29", all, [asEarlier(unpaid), asEarlier(kept, { because: "mistake" })])).toEqual(["Second payment", 490_000, 66_667, [["2027-04-03", 100_000]]]);
    // The second payment's own, paid in part with the same 3,450.00: the deposit has the rest of them.
    const part: Sums = [["2027-06-10", 345_000]];
    const second_ = made(2, "2027-06-12", part, [asEarlier(unpaid)]);
    expect(second_.received).toMatchObject([{ on: "2027-06-10", amountMinor: 100_000 }]);
    expect(says("2027-06-13", part, [asEarlier(unpaid), asEarlier(second_, { because: "mistake" })])).toEqual(["Second payment", 490_000, 66_667, [["2027-06-10", 100_000]]]);
    // Wrong twice, and 1,000.00 more of the same day: they are no part of it.
    const more: Sums = [["2027-03-10", 345_000]];
    const again = made(2, "2027-03-12", more, [asEarlier(deposit(), { because: "mistake" })]);
    expect(says("2027-03-13", more, [asEarlier(deposit(), { because: "mistake" }), asEarlier(again, { because: "mistake" })])).toEqual(["Deposit", 245_000, 33_333, [march]]);
    // Those 1,000.00 are found once the second is invoiced, and fill that one: the wrong one has had what it named.
    const both = [asEarlier(deposit(), { because: "mistake" }), asEarlier(made(2, "2027-03-12", [march], [asEarlier(deposit(), { because: "mistake" })]))];
    const open = made(3, "2027-06-12", [march], both);
    expect(says("2027-08-10", more, [...both, asEarlier(open)])).toEqual(["Balance", 245_000, 33_334, []]);
  });

  /** 3,450.00 came in one transfer; the deposit's invoice stands unpaid, so 1,000.00 are on the second payment's, whose name is wrong. */
  const oneTransfer = () => {
    const all: Sums = [["2027-06-10", 345_000]];
    const unpaid = asEarlier(made(1, "2027-03-11", []));
    const second_ = made(2, "2027-06-12", all, [unpaid]);
    expect(second_.received).toMatchObject([{ on: "2027-06-10", amountMinor: 100_000 }]);
    return { all, earlier: [unpaid, asEarlier(second_, { because: "mistake", on: "2027-06-12" })] };
  };

  it("has a pound that two wrong papers named once, and the deposit has the rest of that transfer", () => {
    const { all, earlier } = oneTransfer();
    const third = made(3, "2027-06-13", all, earlier);
    expect(says("2027-06-14", all, [...earlier, asEarlier(third, { because: "mistake" })])).toEqual(["Second payment", 490_000, 66_667, [["2027-06-10", 100_000]]]);
  });

  it("does not have what a later paper has by now", () => {
    // Called off, the 1,000.00 are kept on a paper of their own; then it goes ahead.
    const { all, earlier } = oneTransfer();
    const kept = made(3, "2027-06-14", all, earlier, [], { event: offOn });
    expect(kept).toMatchObject({ totalMinor: 100_000, received: [{ on: "2027-06-10", amountMinor: 100_000 }] });
    expect(says("2027-06-15", all, [...earlier, asEarlier(kept)])).toEqual(["Rest of the second payment", 390_000, 53_061, []]);
  });

  it("has the money of the wrong one, though a later paper named more of the same transfer", () => {
    // 9,800.00 in two transfers. Off, all but the deposit is kept on one paper, and 500.00 are taken off that. Then the deposit's name was wrong.
    const all: Sums = [["2027-03-10", 490_000], ["2027-03-12", 490_000]];
    const kept = made(2, "2027-03-20", all, [asEarlier(deposit())], [], { event: offOn });
    expect(kept.received).toMatchObject([{ on: "2027-03-10", amountMinor: 245_000 }, { on: "2027-03-12", amountMinor: 490_000 }]);
    const less = asEarlier(kept, { because: "reduction", minor: 50_000 });
    expect(says("2027-03-25", all, [asEarlier(deposit(), { because: "mistake" }), less], [], { event: offOn })).toEqual([null, 245_000, 33_333, [march]]);
  });

  it("has the money of one transfer that paid two invoices, each its own part, though another payment went back", () => {
    // The deposit by card; the second payment and the balance in one transfer; the card's money goes back. The deposit is unpaid, not the others.
    const all = [{ on: "2027-03-10", how: "card", amountMinor: 245_000 }, { on: "2027-06-20", how: "bank transfer", amountMinor: 735_000 }];
    const [before, after] = [{ received: all, back: [] }, { received: all, back: [{ on: "2027-06-25", amountMinor: 245_000, id: "pay-000" }] }];
    const one = made(1, "2027-03-11", [], [], [], { money: { received: all.slice(0, 1), back: [] } });
    const two = made(2, "2027-06-21", [], [asEarlier(one)], [], { money: before });
    const three = made(3, "2027-06-21", [], [asEarlier(one), asEarlier(two)], [], { money: before });
    expect([two, three].map(({ received }) => received.map(({ on, amountMinor }) => [on, amountMinor]))).toEqual([[["2027-06-20", 490_000]], [["2027-06-20", 245_000]]]);
    const kept = (...notes: readonly Note[]) => [asEarlier(one), asEarlier(two, ...notes), asEarlier(three)];
    expect(says("2027-06-26", [], kept({ because: "mistake" }), [], { money: after })).toEqual(["Second payment", 490_000, 66_667, [["2027-06-20", 490_000]]]);
    // Of the second 1,000.00 at 20% were cancelled and are asked for again: what the rest of it still has of that transfer is not in their way.
    expect(says("2027-06-26", [], kept({ because: "cancelled", minor: 100_000 }), [], { money: after })).toEqual(["Rest of the second payment", 100_000, 16_667, [["2027-06-20", 100_000]]]);
    // The balance's name was the wrong one: what an earlier paper has of that transfer is not the later one's.
    expect(says("2027-06-26", [], [asEarlier(one), asEarlier(two), asEarlier(three, { because: "mistake" })], [], { money: after })).toEqual(["Balance", 245_000, 33_334, [["2027-06-20", 245_000]]]);
  });

  it("fills the places of a paper for two payments one after the other", () => {
    // 1.50 and 3.00 on the first paper, and 2.00 on another between them.
    const papers = shared(came(["2027-03-10", 100], ["2027-03-20", 200]), [[{ on: "2027-03-10", how: "bank transfer", amountMinor: 100 }], []], [[0, 150], [1, 200], [0, 300]]);
    expect(papers.map((its) => its.map(({ on, amountMinor }) => [on, amountMinor]))).toEqual([[["2027-03-10", 100], ["2027-03-20", 50]], [["2027-03-20", 150]], []]);
  });
});

describe("which payment it was that went back", () => {
  const [card, transfer] = [{ on: "2027-03-19", how: "card", amountMinor: 245_000, place: "one" }, { on: "2027-04-02", how: "bank transfer", amountMinor: 245_000, place: null }];
  const [CARD, TRANSFER] = [{ id: "pay-000" }, { id: "pay-001" }];
  const asked = (back: Partial<Money["back"][number]>, more: Partial<Told> = {}, received: Money["received"] = [card, transfer]): Told =>
    ({ ...theHall, today: "2027-04-04", money: { received, back: [{ on: "2027-04-03", amountMinor: 245_000, ...back }] }, ...more });
  const names = (...its: Parameters<typeof asked>) => paper(asked(...its)).received;
  const held = [{ on: "2027-04-02", how: "bank transfer", amountMinor: 245_000 }], other = [{ on: "2027-03-19", how: "card", amountMinor: 245_000 }];
  const several = (amount: string) => `${amount} was given back on 3 April. No one payment that it could be of had so much left. Take that record back, and write down how much of each payment went back.`;
  const which = (amount: string, day = "3 April") => `${amount} was given back on ${day}. Say which payment it was. If it was of more than one, take that record back and write down how much of each payment went back.`;
  const before = (amount: string, several = false) => `${amount} was given back on 3 April, but by then less than that was left of the payments on record that it could be of. If a payment is missing, write it down. If not, ${several ? "take that record back, and write down the right day and how much of each payment went back." : "say which payment it was. If it was of more than one, take that record back and write down how much of each payment went back."}`;

  it("is said by its id, or by what it had been for where one payment alone was for that", () => {
    // The deposit by card, the same once more by transfer, and the card's money back: the venue holds the transfer.
    expect(names(CARD)).toEqual(held);
    expect(names({ place: "one" })).toEqual(held);
    for (const back of [TRANSFER, { place: null }]) expect(names(back)).toEqual(other);
    // Money that was for no deposit is known too, and is not the same as unknown.
    expect(names({ place: null }, {}, [{ ...card, place: null }, { ...transfer, place: "one" }])).toEqual(held);
    // Its id says it whatever else is said, and it comes off the paper that named it too.
    expect(names({ ...CARD, place: null })).toEqual(held);
    const first = asEarlier(issued(paper({ ...theHall, today: "2027-03-20", money: { received: [card], back: [] } }), 1, "2027-03-20"));
    expect(names(CARD, { earlier: [first], today: "2027-06-30" })).toEqual([]);
  });

  it("is asked for where it could be one of several, and nothing is worked out until it is said", () => {
    expect(refusal(asked({}))).toEqual({ code: "WHICH_PAYMENT", on: "2027-04-03", amountMinor: 245_000, early: false });
    expect(said(asked({}))).toBe(which("£2,450.00"));
    expect(said(asked({ place: "one" }, {}, [card, { ...transfer, place: "one" }]))).toBe(which("£2,450.00"));
    // Also where all but one of them came later than it went back: one of the days may be wrong.
    expect(said(asked({ on: "2027-03-25" }))).toBe(which("£2,450.00", "25 March"));
    // With one payment on record there is nothing to ask, nor before the day of the second, nor before the return's own.
    expect(names({ amountMinor: 45_000 }, {}, [card])).toEqual([{ on: "2027-03-19", how: "card", amountMinor: 200_000 }]);
    expect(names({ on: "2027-04-01", amountMinor: 45_000 }, { today: "2027-04-01" })).toEqual([{ on: "2027-03-19", how: "card", amountMinor: 200_000 }]);
    expect(names({ on: "2027-04-05" })).toEqual(other);
    // The same where one payment alone is worked out, where the event is off, and where only the money is looked at.
    expect(said(asked({}, { part: 2 }))).toBe(which("£2,450.00"));
    expect(said(asked({}, { event: { day: HALL_DAY, goingAhead: false } }))).toBe(which("£2,450.00"));
    const { today, accepted, event, happened } = inItsOrder(asked({}));
    expect(moneyOnInvoices({ today, accepted, event, happened })).toEqual({ ok: false, refusal: { code: "WHICH_PAYMENT", on: "2027-04-03", amountMinor: 245_000, early: false } });
    // Of two that are not clear the first is asked for, whichever was written down first.
    const two = [{ on: "2027-04-03", amountMinor: 100 }, { on: "2027-03-30", amountMinor: 200 }];
    for (const back of [two, [...two].reverse()]) expect(refusal({ ...asked({}), money: { received: [card, transfer], back } })).toMatchObject({ on: "2027-03-30", amountMinor: 200 });
  });

  it("is each of them where all that was left went back, and nothing is asked", () => {
    // The deposit came in two halves of a day each, and went back in one transfer: for its place, or with no place said.
    const halves = [{ ...card, amountMinor: 100_000 }, { ...transfer, amountMinor: 145_000, place: "one" }], balance = { on: "2027-04-02", how: "cheque", amountMinor: 300_000, place: null };
    expect(names({}, {}, halves)).toEqual([]);
    expect(names({ place: "one" }, {}, [...halves, balance])).toEqual([{ on: "2027-04-02", how: "cheque", amountMinor: 245_000 }]);
    // Of the first half some had gone already, by its name: the rest of both is what is left.
    const some = { on: "2027-04-02", amountMinor: 40_000, ...CARD };
    const after = (back: Partial<Money["back"][number]>) => asked({}, { money: { received: halves, back: [some, { on: "2027-04-03", amountMinor: 205_000, ...back }] } });
    expect(paper(after({})).received).toEqual([]);
    // And where the whole of the first half had gone, the other is the one that it can be of.
    expect(paper(asked({}, { money: { received: halves, back: [{ ...some, amountMinor: 100_000 }, { on: "2027-04-03", amountMinor: 45_000 }] } })).received).toEqual([{ on: "2027-04-02", how: "bank transfer", amountMinor: 100_000 }]);
    // A penny less, and nobody knows of which.
    expect(said(asked({ amountMinor: 244_999 }, {}, halves))).toBe(several("£2,449.99"));
    expect(said(asked({ amountMinor: 145_000 }, {}, halves))).toBe(which("£1,450.00"));
  });

  it("is none that came later, unless somebody says so: a payment can be missing, and then the paper would ask for money that is there", () => {
    // The deposit came in two halves, one of which nobody wrote down, and went back whole. On 9 April the client paid as much as that half again.
    const half = { on: "2027-03-05", how: "bank transfer", amountMinor: 122_500, place: "one" }, again = { ...half, on: "2027-04-09" }, late = { today: "2027-04-10" };
    const whole = { code: "SEVERAL_PAYMENTS", on: "2027-04-03", amountMinor: 245_000, early: true };
    for (const back of [{}, { place: "one" }]) {
      expect(refusal(asked(back, late, [half, again]))).toEqual(whole);
      expect(said(asked(back, late, [half, again]))).toBe(before("£2,450.00", true));
    }
    // Both ways on lead out: the half that was missing, and how much of each it was.
    expect(names({}, late, [half, { ...half, on: "2027-03-12", how: "cash" }])).toEqual([]);
    expect(said(asked({}, late, [half, { ...half, on: "2027-03-12", how: "cash" }, again]))).toBe(several("£2,450.00"));
    const each = (...ids: readonly string[]) => ids.map((id) => ({ on: "2027-04-03", amountMinor: 122_500, id }));
    expect(names({}, { ...late, money: { received: [half, { ...half, on: "2027-03-12", how: "cash" }, again], back: each("pay-000", "pay-001") } })).toEqual([{ on: "2027-04-09", how: "bank transfer", amountMinor: 122_500 }]);
    expect(names({}, { ...late, money: { received: [half, again], back: each("pay-000", "pay-001") } })).toEqual([]);
    // The same of one payment alone, and of one that came on that very day there is nothing to ask.
    expect(refusal(asked({ amountMinor: 122_500 }, late, [again]))).toEqual({ code: "WHICH_PAYMENT", on: "2027-04-03", amountMinor: 122_500, early: true });
    expect(said(asked({ amountMinor: 50_000 }, late, [again]))).toBe(before("£500.00"));
    expect(names({ amountMinor: 50_000, ...CARD }, late, [again])).toEqual([{ on: "2027-04-09", how: "bank transfer", amountMinor: 72_500 }]);
    expect(names({ amountMinor: 245_000 }, late, [half, { ...again, on: "2027-04-03" }])).toEqual([]);
    // Where enough had come by then, a later one is only one more that it can be of.
    expect(said(asked({ amountMinor: 122_500 }, late, [half, again]))).toBe(which("£1,225.00"));
  });

  it("that is named is off first, of those that went back on one day, and the others are asked about only where more than one is left", () => {
    const [large, small] = [{ ...card, amountMinor: 300_000 }, { ...transfer, amountMinor: 150_000, place: "one" }], day = "2027-04-03";
    const back = [{ on: day, amountMinor: 300_000, ...CARD }, { on: day, amountMinor: 150_000 }];
    for (const order of [back, [...back].reverse()]) expect(names({}, { money: { received: [large, small], back: order } })).toEqual([]);
    // Of two of one sum for two places the same is asked about first, whichever was written down first: what is asked differs here.
    const alike = [{ on: day, amountMinor: 200_000, place: "one" }, { on: day, amountMinor: 200_000, place: null }], received = [{ ...card, place: null }, transfer, { ...card, on: "2027-04-09" }];
    for (const back of [alike, [...alike].reverse()]) expect(said(asked({}, { today: "2027-04-10", money: { received, back } }))).toBe(which("£2,000.00"));
  });

  it("is of more than one where no payment had so much left: that is said, and no payment is called missing that is on record", () => {
    // Of its name, of its place, or of any of them.
    expect(refusal(asked({ ...CARD, amountMinor: 300_000 }))).toEqual({ code: "SEVERAL_PAYMENTS", on: "2027-04-03", amountMinor: 300_000, early: false });
    expect(said(asked({ ...CARD, amountMinor: 300_000 }))).toBe(several("£3,000.00"));
    expect(said(asked({ place: "one", amountMinor: 245_001 }))).toBe(several("£2,450.01"));
    expect(said(asked({ amountMinor: 245_001 }))).toBe(several("£2,450.01"));
    expect(said(asked({ amountMinor: 489_999 }))).toBe(several("£4,899.99"));
    // Two returns of one payment are looked at together: the later one is what is too much, whichever was written down first.
    const two = [{ on: "2027-03-30", amountMinor: 200_000, ...CARD }, { on: "2027-04-03", amountMinor: 100_000, ...CARD }];
    for (const back of [two, [...two].reverse()]) expect(refusal({ ...asked({}), money: { received: [card, transfer], back } })).toEqual({ code: "SEVERAL_PAYMENTS", on: "2027-04-03", amountMinor: 100_000, early: false });
    // The same where nothing at all was left of it.
    expect(refusal(asked({}, { money: { received: [card, transfer], back: [{ on: "2027-03-30", amountMinor: 245_000, ...CARD }, { on: "2027-04-03", amountMinor: 1, ...CARD }] } }))).toEqual({ code: "SEVERAL_PAYMENTS", on: "2027-04-03", amountMinor: 1, early: false });
    // Of one day both count: £1,000.00 is gone of it, and the other payment makes that good.
    expect(names({}, { money: { received: [card, transfer], back: [{ on: "2027-04-03", amountMinor: 45_000, ...CARD }, { on: "2027-04-03", amountMinor: 55_000, ...CARD }] } })).toEqual([{ on: "2027-03-19", how: "card", amountMinor: 145_000 }, { on: "2027-04-02", how: "bank transfer", amountMinor: 100_000 }]);
    // Written down as what went back of each, it is off each.
    expect(names({}, { money: { received: [card, transfer], back: [{ on: "2027-04-03", amountMinor: 245_000, ...CARD }, { on: "2027-04-03", amountMinor: 55_000, ...TRANSFER }] } })).toEqual([{ on: "2027-04-02", how: "bank transfer", amountMinor: 190_000 }]);
  });

  it("had come: where more went back than is left of all that is on record, what is missing is said, and is written down or taken back", () => {
    const missing = (sum: string, day = "3 April") => `Of what was given back on ${day}, £${sum} is of no payment that is on record. Write down the payment that is missing, or take that record back.`;
    for (const back of [{}, CARD, { place: "one" }]) {
      expect(refusal(asked({ ...back, amountMinor: 300_000 }, {}, [card]))).toEqual({ code: "PAYMENT_MISSING", on: "2027-04-03", amountMinor: 55_000 });
      expect(said(asked({ ...back, amountMinor: 300_000 }, {}, [card]))).toBe(missing("550.00"));
    }
    // Whatever it was for: there is no second sentence after this one.
    for (const back of [{}, CARD, { place: "one" }, { place: null }]) expect(said(asked({ ...back, amountMinor: 490_001 }))).toBe(missing("0.01"));
    // All of both had gone back at once: what goes back after that is missing to the penny, and no more than that.
    for (const back of [{}, CARD]) expect(said(asked({}, { today: "2027-04-10", money: { received: [card, transfer], back: [{ on: "2027-04-03", amountMinor: 490_000 }, { on: "2027-04-09", amountMinor: 50_000, ...back }] } }))).toBe(missing("500.00", "9 April"));
    // Nothing at all is on record, nothing for that deposit, or not that payment.
    expect(said(asked({}, {}, []))).toBe(missing("2,450.00"));
    expect(said(asked({ place: "two" }))).toBe(missing("2,450.00"));
    expect(said(asked({ id: "pay-009" }))).toBe(missing("2,450.00"));
    // Nothing is left of what it was for, though other money is there: a half of the deposit was never written down, and once it is, the paper is right.
    const day = "2027-04-03", half = { ...card, amountMinor: 122_500 }, gone = { on: day, amountMinor: 122_500 }, cash = { ...half, on: "2027-03-12", how: "cash" };
    expect(said(asked({ place: "one" }, {}, [half, transfer]))).toBe(several("£2,450.00"));
    expect(refusal({ ...asked({}), money: { received: [half, transfer], back: [{ ...gone, ...CARD }, { ...gone, place: "one" }] } })).toEqual({ code: "PAYMENT_MISSING", on: day, amountMinor: 122_500 });
    expect(names({}, { money: { received: [half, transfer, cash], back: [{ ...gone, ...CARD }, { ...gone, place: "one" }] } })).toEqual(held);
    const two = [{ on: "2027-03-30", amountMinor: 200_000, ...CARD }, { on: "2027-04-03", amountMinor: 100_000, ...CARD }];
    for (const back of [two, [...two].reverse()]) expect(refusal({ ...asked({}), money: { received: [card], back } })).toEqual({ code: "PAYMENT_MISSING", on: "2027-04-03", amountMinor: 55_000 });
    expect(names({}, { money: { received: [card, transfer], back: [{ on: "2027-03-30", amountMinor: 200_000, ...CARD }, { on: "2027-04-03", amountMinor: 45_000, ...CARD }] } })).toEqual(held);
  });

  it("is off each payment for which it was written down, where it was of two", () => {
    // Of one day and kind 1,000.00 were for the deposit and 500.00 were not.
    const same = [{ ...card, amountMinor: 100_000 }, { ...card, amountMinor: 50_000, place: null }, { ...transfer, on: "2027-03-15", amountMinor: 80_000, place: "one" }];
    const left = (back: Money["back"]) => paper({ ...theHall, today: "2027-04-04", money: { received: same, back } }).received.map(({ on, amountMinor }) => [on, amountMinor]);
    expect(left([{ on: "2027-04-03", amountMinor: 100_000, ...CARD }, { on: "2027-04-03", amountMinor: 50_000, id: "pay-002" }])).toEqual([["2027-03-15", 30_000], ["2027-03-19", 50_000]]);
    // Written down as gone before it came: it is that payment all the same, as one of the two days is wrong.
    expect(names({ ...TRANSFER, on: "2027-04-01" })).toEqual(other);
  });
});

describe("a paper of which nothing is left to pay", () => {
  it("is due the day it is issued, and nobody is asked for a day", () => {
    const whole = booking(conference, undefined, CONFERENCE_DAY, { money: came(["2027-03-01", 133_000]) });
    expect(paper(whole)).toMatchObject({ totalMinor: 133_000, dueOn: TODAY });
    expect(paper({ ...whole, dueOn: "2027-03-31" }).dueOn).toBe(TODAY);
    expect(refusal({ ...whole, money: came(["2027-03-01", 132_999]) })).toMatchObject({ code: "DUE_DAY_NEEDED", because: "no_payments" });
    // Nor has it the day that was agreed, and nor has one without a day because the event has none.
    const paid = paper({ ...theWedding, earlier: [asEarlier(issued(paper(theWedding), 1, TODAY))], money: came(["2027-03-01", 966_735]) });
    expect(paid).toMatchObject({ about: { part: "Second payment" }, dueOn: TODAY });
    expect(paper({ ...booking(wedding, scheduled(wedding, null, [REST, before(14)]), null), money: came(["2027-03-01", 1_288_980]) }).dueOn).toBe(TODAY);
    // Money that an earlier invoice asks for is not this one's: half of it is still to come, by the day that was agreed.
    const first = asEarlier(issued(paper(theWedding), 1, TODAY));
    const half = paper({ ...theWedding, earlier: [first], money: came(["2027-03-01", 644_490]) });
    expect(half).toMatchObject({ about: { part: "Second payment" }, totalMinor: 644_490, received: [{ on: "2027-03-01", amountMinor: 322_245 }] });
    expect(half.dueOn).toBe(paper({ ...theWedding, earlier: [first] }).dueOn);
    expect(half.dueOn > TODAY).toBe(true);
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
    expect(said({ ...off, money: wentBack(off.money, ["2027-04-11", 50_000]), earlier: [...credited(because), asEarlier(issued(kept, 3, "2027-04-11"), { because: "cancelled", minor: 50_000 })] })).toBe(none);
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
    // The deposit's invoice was wrong, and the other one waits for more than is held: that is in the way, and nothing is above it all.
    const wrong = earlier.map((one, index) => (index === 0 ? { ...one, notes: [{ because: "mistake" as const, on: TODAY, amounts: one.amounts }] } : one));
    expect(refusal({ ...much, earlier: wrong, money: came([TODAY, 150_000]) })).toEqual({ code: "EVENT_OFF", forOnePart: false, version: 2, aboveMinor: 0, unpaid: { label: "VV-0002", inPart: false } });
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

describe("a venue that registers for VAT or leaves", () => {
  // 6,000.00, a quarter first, the event on 10 July. On 1 May the venue registers, or leaves.
  const day = "2027-07-10";
  const at = (basis: "included" | "not_registered" | null, more: Partial<Told> = {}): Told => {
    const stated = quoteOf(basis ?? "not_registered", [["Hall", 1, 600_000]]);
    return booking(basis === null ? { ...stated, vat: undefined } : stated, scheduled(stated, day, [percent(2_500), YES], [REST, before(14)]), day, { today: "2027-05-10", ...more });
  };
  const yes = (on: string) => ({ on, registered: true });
  const no = (on: string) => ({ on, registered: false });
  const joined = { venue: REGISTERED, vatAnswers: [no("2027-01-05"), yes("2027-05-01")] } as const;
  const left = { venue: NOT_REGISTERED, vatAnswers: [yes("2027-01-05"), no("2027-05-01")] } as const;
  const STOPPED = { code: "ACCOUNTANT_DECIDES", because: "registration" };
  const deposit = (basis: "included" | "not_registered", ...notes: readonly Note[]) =>
    asEarlier(issued(paper(at(basis, { today: "2027-03-10", venue: basis === "included" ? REGISTERED : NOT_REGISTERED })), 1, "2027-03-10"), ...notes);

  it.each([
    ["the venue registers, and the version is from before it", "not_registered", joined],
    ["the venue leaves, and the version is from before it", "included", left],
    ["the venue registers, and the version has VAT", "included", joined],
    ["the venue leaves, and the version has none", "not_registered", left],
  ] as const)("asks for no credit and makes no paper once there is money or an invoice from before it: %s", (_what, basis, venue) => {
    expect(refusal(at(basis, { ...venue, money: came(["2027-02-10", 150_000]) }))).toEqual(STOPPED);
    // One pound is enough, also beside money from after it.
    expect(refusal(at(basis, { ...venue, money: came(["2027-04-30", 100], ["2027-05-02", 150_000]) }))).toEqual(STOPPED);
    for (const notes of [[], [{ because: "mistake" }]] as const) expect(refusal(at(basis, { ...venue, earlier: [deposit(basis, ...notes)] }))).toEqual(STOPPED);
    // Money that went back whole is no longer held, also where as much came again since the change.
    for (const since of [[], [["2027-05-05", 150_000]]] as const) {
      expect(refusal(at(basis, { ...venue, money: wentBack(came(["2027-02-10", 150_000], ...since), ["2027-03-10", 150_000]), billTo: null })).code).not.toBe("ACCOUNTANT_DECIDES");
    }
  });

  it("looks at the money that an invoice from after the change has since", () => {
    // Nothing had come when the deposit's was issued on 5 May. Then its money of 20 April is found.
    const unpaid = asEarlier(issued(paper(at("included", { ...joined, today: "2027-05-05" })), 1, "2027-05-05"));
    expect(paper(at("included", { ...joined, earlier: [unpaid] })).totalMinor).toBe(450_000);
    expect(refusal(at("included", { ...joined, earlier: [unpaid], money: came(["2027-04-20", 150_000]) }))).toEqual(STOPPED);
  });

  it("looks at all the money of the booking, also at what is on no paper", () => {
    // The deposit's paper named 3 May and was wrong. The new one has that money again; then 1.00 of 20 April is found.
    const paid = { ...joined, money: came(["2027-05-03", 150_000]) };
    const wrong = asEarlier(issued(paper(at("included", { ...paid, today: "2027-05-05" })), 1, "2027-05-05"), { because: "mistake" });
    expect(paper(at("included", { ...paid, earlier: [wrong] }))).toMatchObject({ totalMinor: 150_000, received: [{ on: "2027-05-03", amountMinor: 150_000 }] });
    expect(refusal(at("included", { ...paid, earlier: [wrong], money: came(["2027-05-03", 150_000], ["2027-04-20", 100]) }))).toEqual(STOPPED);
  });

  it("says that the figures no longer hold while there is neither, and invoices a version that has them right", () => {
    for (const [basis, venue] of [["not_registered", joined], ["included", left]] as const) {
      expect(refusal(at(basis, venue))).toEqual({ code: "VAT_STATUS_CHANGED", version: 2, keptMinor: null });
      expect(refusal(at(basis, { ...venue, money: came(["2027-05-01", 150_000]) })).code).toBe("VAT_STATUS_CHANGED");
      // Where the numbers are taken elsewhere, nobody here knows of an invoice from before it.
      expect(refusal(at(basis, { ...venue, part: 2 })).code).toBe("VAT_STATUS_CHANGED");
    }
    expect(sums(paper(at("included", { ...joined, money: came(["2027-05-01", 150_000]) })))).toEqual([150_000, 25_000]);
    expect(sums(paper(at("not_registered", { ...left, money: came(["2027-05-01", 150_000]) })))).toEqual([150_000, 0]);
  });

  it("takes an invoice on another footing for a change, whatever answers are on record", () => {
    expect(refusal(at("not_registered", { ...joined, vatAnswers: [], earlier: [deposit("not_registered")] }))).toEqual(STOPPED);
  });

  it("stops at an event from before it, whose day has another answer than today", () => {
    const over = { today: "2027-08-01", vatAnswers: [no("2027-01-05"), yes("2027-07-20")] };
    for (const basis of ["not_registered", "included"] as const) expect(refusal(at(basis, { ...joined, ...over }))).toEqual(STOPPED);
    // What came after the event, and an invoice from after it, have the event's day.
    expect(sums(paper(at("included", { ...joined, today: "2027-07-12", vatAnswers: [no("2027-01-05"), yes(day)], money: came(["2027-07-11", 600_000]) })))).toEqual([600_000, 100_000]);
  });

  it("never stops at a first answer", () => {
    const money = came(["2027-02-10", 150_000]);
    expect(sums(paper(at("included", { venue: REGISTERED, vatAnswers: [yes("2027-05-01")], money })))).toEqual([150_000, 25_000]);
    expect(sums(paper(at("not_registered", { venue: NOT_REGISTERED, vatAnswers: [no("2027-05-01")], money })))).toEqual([150_000, 0]);
    expect(refusal(at(null, { venue: REGISTERED, vatAnswers: [yes("2027-05-01")], money })).code).toBe("VAT_NOT_STATED");
    // Put right on its own day it was that answer from the start; and an answer without its day counts as always so.
    expect(sums(paper(at("included", { venue: REGISTERED, vatAnswers: [no("2027-05-01"), yes("2027-05-01")], money })))).toEqual([150_000, 25_000]);
    expect(sums(paper(at("included", { venue: REGISTERED, vatAnswers: [], money })))).toEqual([150_000, 25_000]);
  });

  it("stops nothing for a slip that is put right the same day, and for one that stood until the next only what is of that day", () => {
    const slip = (until: string, ...money: Sums) => at("included", { venue: REGISTERED, vatAnswers: [yes("2027-01-05"), no("2027-05-04"), yes(until)], money: came(...money) });
    expect(sums(paper(slip("2027-05-04", ["2027-02-10", 150_000])))).toEqual([150_000, 25_000]);
    expect(sums(paper(slip("2027-05-04", ["2027-05-04", 150_000])))).toEqual([150_000, 25_000]);
    expect(sums(paper(slip("2027-05-05", ["2027-02-10", 100_000], ["2027-05-03", 20_000], ["2027-05-05", 30_000])))).toEqual([150_000, 25_000]);
    expect(refusal(slip("2027-05-05", ["2027-02-10", 100_000], ["2027-05-04", 100]))).toEqual(STOPPED);
    const [ofBefore, ofThatDay] = ["2027-03-10", "2027-05-04"].map((on) => asEarlier(issued(paper(at("included", { today: on })), 1, on)));
    if (ofBefore === undefined || ofThatDay === undefined) throw new Error("two invoices");
    expect(paper({ ...slip("2027-05-05"), earlier: [ofBefore] })).toMatchObject({ about: { part: "Balance" }, vatMinor: 75_000 });
    expect(refusal({ ...slip("2027-05-05"), earlier: [ofThatDay] })).toEqual(STOPPED);
  });

  it("asks of each day how the venue stood on it, where it registered, left and registered again", () => {
    const vatAnswers = [yes("2027-01-05"), no("2027-03-01"), yes("2027-05-01")];
    const with_ = (on: string) => at("included", { venue: REGISTERED, vatAnswers, money: came([on, 150_000]) });
    for (const on of ["2027-01-01", "2027-02-28", "2027-05-01"]) expect(sums(paper(with_(on)))).toEqual([150_000, 25_000]);
    for (const on of ["2027-03-01", "2027-04-30"]) expect(refusal(with_(on))).toEqual(STOPPED);
    // Before its first answer it stood as that says.
    expect(refusal(at("included", { ...joined, money: came(["2027-01-02", 150_000]) }))).toEqual(STOPPED);
  });

  it("is asked how it stands with VAT before anything is said of the version", () => {
    const from = at(null, { venue: { ...REGISTERED, vat: null }, money: came(["2027-02-10", 150_000]) });
    // A version written before the answer says nothing of VAT either, however often one is accepted.
    const silent = { ...quoteOf("not_registered", [["Hall", 1, 600_000]]), vat: undefined };
    for (const version of [2, 3, 4]) expect(said(newer(from, version, silent, from.accepted?.schedule))).toBe("Nobody has said yet whether the venue is registered for VAT.");
    const answered = { ...from, venue: REGISTERED, vatAnswers: [yes("2027-05-10")] };
    expect(refusal(answered)).toEqual({ code: "VAT_NOT_STATED", version: 2, keptMinor: null });
    expect(sums(paper(newer(answered, 3, quoteOf("included", [["Hall", 1, 600_000]]), from.accepted?.schedule)))).toEqual([150_000, 25_000]);
    expect(sums(paper({ ...from, venue: NOT_REGISTERED, vatAnswers: [no("2027-05-10")] }))).toEqual([150_000, 0]);
  });

  it("invoices a version that says nothing of VAT at a venue that has none, and stops there at a change as well", () => {
    const silent = at(null, { venue: NOT_REGISTERED, money: came(["2027-02-10", 150_000]) });
    expect(paper(silent)).toMatchObject({ totalMinor: 150_000, vatMinor: 0, amounts: [{ rate: null }], from: { vatNumber: null }, taxPoints: [] });
    expect(refusal({ ...silent, ...left })).toEqual(STOPPED);
    expect(refusal({ ...silent, ...joined, vatAnswers: [], earlier: [asEarlier(issued(paper(silent), 1, "2027-05-10"))] })).toEqual(STOPPED);
  });

  it("says nothing of a booking that is wholly invoiced", () => {
    const all = asEarlier(issued(paper(at("included", { today: "2027-07-01" })), 1, "2027-04-20"));
    for (const venue of [joined, left]) expect(said(at("included", { ...venue, earlier: [all] }))).toBe("Everything in version 2 is invoiced.");
  });
});

describe("a change of rate", () => {
  // The one change of rate that the code knows: 17.5% until 3 January 2011, 20% from the 4th.
  const quote = quoteOf("included", [["Dinner", 1, 470_000]], "2010-10-01");
  const parts: Schedule = { parts: [
    { share: { of: "amount", amountMinor: 100_000 }, due: YES, amountMinor: 100_000, dueOn: null },
    { share: REST, due: before(14), amountMinor: 370_000, dueOn: null },
  ] };
  const dinner = (day: string, more: Partial<Told>): Told => {
    const from = booking(quote, parts, day, more);
    if (from.accepted === null) throw new Error("it is accepted");
    return { ...from, accepted: { ...from.accepted, recordedOn: "2010-10-01" } };
  };
  const CHANGED = "A rate of VAT has changed since version 2 was written, and this invoice falls after the change. Make this invoice in your accounts.";
  const deposit = (from: Told) => asEarlier(issued(paper({ ...from, today: "2010-11-01" }), 1, "2010-11-01"));

  it("keeps the rate of an event before the change, whenever its invoice is made", () => {
    const from = dinner("2010-12-11", {});
    for (const today of ["2011-01-03", "2011-01-04", "2011-03-01"]) {
      expect(paper({ ...from, today, earlier: [deposit(from)] })).toMatchObject({ totalMinor: 370_000, vatMinor: 55_106, taxPoints: [{ on: "2010-12-11", amountMinor: 370_000, vatMinor: 55_106 }] });
    }
    // Money that came after the change, and an invoice from after it that was wrong, are for the same event before it.
    const paid = { ...from, today: "2011-01-20", earlier: [deposit(from)], money: came(["2010-11-01", 100_000], ["2011-01-10", 370_000]) };
    expect(paper(paid)).toMatchObject({ totalMinor: 370_000, vatMinor: 55_106, received: [{ on: "2011-01-10", amountMinor: 370_000 }] });
    expect(paper({ ...paid, earlier: [...paid.earlier, asEarlier(issued(paper(paid), 2, "2011-01-20"), { because: "mistake" })] })).toMatchObject({ totalMinor: 370_000, vatMinor: 55_106 });
    // Within the 14 days the day of tax is the invoice's own, and the venue may keep to the event's rate.
    const late = dinner("2010-12-30", { today: "2011-01-05" });
    expect(paper({ ...late, earlier: [deposit(late)] })).toMatchObject({ vatMinor: 55_106, taxPoints: [] });
  });

  const STOPPED = { code: "ACCOUNTANT_DECIDES", because: "rate" };
  const after = (from: Told) => newer(from, 3, quoteOf("included", [["Dinner", 1, 470_000]], "2011-01-05"), parts);

  it("says that the figures no longer hold of an event after it, while there is neither money nor an invoice from before it", () => {
    const from = dinner("2011-02-01", { today: "2011-01-05" });
    expect(said(from)).toBe(CHANGED);
    expect(said({ ...from, today: "2011-01-06", money: came(["2011-01-04", 50_000], ["2011-01-05", 50_000]) })).toBe(CHANGED);
    expect(said({ ...from, event: { day: null, goingAhead: true } })).toBe(CHANGED);
    // The event's own day is after the change, also where it is more than 14 days ago.
    for (const today of ["2011-01-10", "2011-01-20"]) expect(said(dinner("2011-01-04", { today }))).toBe(CHANGED);
    expect(paper({ ...from, today: "2011-01-03" })).toMatchObject({ totalMinor: 100_000, vatMinor: 14_894 });
    expect(paper(after(from))).toMatchObject({ totalMinor: 100_000, vatMinor: 16_667 });
  });

  it("makes no paper once there is money or an invoice from before it, at whichever rate the version is", () => {
    const from = dinner("2011-02-01", { today: "2011-01-06" });
    for (const its of [from, after(from)]) {
      expect(refusal({ ...its, money: came(["2010-12-20", 100_000]) })).toEqual(STOPPED);
      expect(refusal({ ...its, money: came(["2011-01-03", 1], ["2011-01-05", 100_000]) })).toEqual(STOPPED);
    }
    for (const notes of [[], [{ because: "mistake" }]] as const) expect(refusal({ ...from, earlier: [asEarlier(issued(paper({ ...from, today: "2010-11-01" }), 1, "2010-11-01"), ...notes)] })).toEqual(STOPPED);
  });

  it("leaves it to the accountant where figures written today would have the rate of another day than its money or its event", () => {
    const silent = (from: Told) => newer(from, 2, { ...quoteOf("not_registered", [["Dinner", 1, 470_000]]), vat: undefined }, parts);
    const from = silent(dinner("2011-02-01", { today: "2011-01-06" }));
    expect(refusal(from).code).toBe("VAT_NOT_STATED");
    expect(refusal({ ...from, money: came(["2010-12-20", 100_000]) })).toEqual(STOPPED);
    expect(refusal(silent(dinner("2010-12-11", { today: "2011-01-06" })))).toEqual(STOPPED);
    expect(refusal(after(dinner("2010-12-11", { today: "2011-01-06" })))).toEqual(STOPPED);
    // Without VAT there is no rate that could be another.
    expect(paper({ ...from, venue: NOT_REGISTERED, money: came(["2010-12-20", 100_000]) })).toMatchObject({ totalMinor: 100_000, vatMinor: 0 });
  });

  it("goes by the rates of what is still to be invoiced", () => {
    // 1,000.00 at the standard rate, all of it invoiced and then 500.00 of the exempt hall wrong.
    const hall = quoteOf("included", [["Hall", 1, 370_000, "exempt"], ["Dinner", 1, 100_000]], "2010-10-01");
    const from = { ...newer(dinner("2011-02-01", { today: "2010-12-01", dueOn: "2010-12-01" }), 2, hall) };
    const all = asEarlier(issued(paper(from), 1, "2010-12-01"));
    const wrong = { ...all, notes: [{ because: "mistake" as const, on: null, amounts: [{ rate: { treatment: "exempt" as const, basisPoints: 0 }, grossMinor: 50_000, vatMinor: 0 }] }] };
    expect(byRate(paper({ ...from, today: "2011-01-06", dueOn: "2011-01-06", earlier: [wrong] }))).toEqual([["exempt", 50_000, 0]]);
    expect(refusal({ ...from, today: "2011-01-06", earlier: [asEarlier(issued(paper(from), 1, "2010-12-01"), { because: "mistake" })] })).toEqual(STOPPED);
  });

  it("sends what is kept of an event that is off to the accounts, and to the accountant where it came before the change", () => {
    const off = { ...dinner("2011-02-01", { today: "2011-01-06" }), event: { day: "2011-02-01", goingAhead: false } };
    expect(refusal({ ...off, money: came(["2010-12-20", 100_000]) })).toEqual(STOPPED);
    expect(said({ ...off, money: came(["2011-01-05", 100_000]) }))
      .toBe("A rate of VAT has changed since version 2 was written, and this invoice falls after the change. As the event is not going ahead, enter the £1,000.00 that is kept in your accounts instead.");
    // Of an event that is off no day of its own counts: what is kept has the day it came.
    expect(refusal({ ...off, event: { day: "2010-12-28", goingAhead: false }, money: came(["2011-01-05", 100_000]) })).toMatchObject({ code: "RATE_CHANGED", keptMinor: 100_000 });
  });
});

describe("an office that does what each sentence says", () => {
  const [OLD, NEW, NOW] = ["2010-12-10", "2011-01-10", "2011-01-20"] as const;
  const parts: Schedule = { parts: [
    { share: { of: "amount", amountMinor: 100_000 }, due: YES, amountMinor: 100_000, dueOn: null },
    { share: REST, due: before(14), amountMinor: 370_000, dueOn: null },
  ] };
  const [none, before17, after20] = [quoteOf("not_registered", [["Dinner", 1, 470_000]]), quoteOf("included", [["Dinner", 1, 470_000]], OLD), quoteOf("included", [["Dinner", 1, 470_000]], NEW)];
  const quotes: readonly QuoteSnapshot[] = [{ ...none, vat: undefined }, none, before17, after20];
  const says = ({ vat }: Told["venue"]): boolean => vat !== null && vat.basis !== "not_registered";

  /** One return as so many as there are payments in it, the first of them first. */
  const ofEach = (received: Money["received"], { on, amountMinor }: Money["back"][number]): Money["back"] => received.reduce<{ readonly left: number; readonly back: Money["back"] }>(({ left, back }, its, index) => {
    const goes = Math.min(left, its.amountMinor);
    return { left: left - goes, back: goes === 0 ? back : [...back, { on, amountMinor: goes, id: `pay-${String(index).padStart(3, "0")}` }] };
  }, { left: amountMinor, back: [] }).back;

  /** What the office can do for it on a page, or nothing where it is asked for nothing there. No page writes another version of what a client has accepted. */
  function does(from: Told, now: InvoiceRefusal, answer: Told["venue"], writes: boolean): Told | null {
    switch (now.code) {
      case "BILLING_DETAILS_MISSING": return {
        ...from, venue: { ...(now.vat ? answer : from.venue), legalName: REGISTERED.legalName, billingAddress: REGISTERED.billingAddress },
        vatAnswers: now.vat ? [{ on: from.today, registered: says(answer) }] : from.vatAnswers,
      };
      case "BILL_TO_MISSING": return { ...from, billTo: theWedding.billTo };
      case "DUE_DAY_NEEDED": return { ...from, dueOn: from.today };
      case "WHICH_PAYMENT": return { ...from, money: { ...from.money, back: from.money.back.map((its) => ({ ...its, id: "pay-000" })) } };
      case "SEVERAL_PAYMENTS": return { ...from, money: { ...from.money, back: from.money.back.flatMap((its) => ofEach(from.money.received, its)) } };
      // Each of the two ways on that the sentence names.
      case "PAYMENT_MISSING": return { ...from, money: writes ? { ...from.money, received: [...from.money.received, { on: OLD, how: "cash", amountMinor: now.amountMinor }] } : { ...from.money, back: [] } };
      default: return null;
    }
  }
  /** Nothing is left to do, or it is done in the venue's own accounts. */
  const LAST_WORD = /(?:nothing more is invoiced|is invoiced|(?:Make this invoice|enter it) in your accounts|that is kept in your accounts instead)\.$/u;

  it("comes from every state to the paper or to a last word, is told nothing twice, and never waits for a version that no office can write", () => {
    const ends = new Map<string, number>();
    const wrong = new Set<string>();
    const venues = [{ ...REGISTERED, vat: null }, NOT_REGISTERED, REGISTERED];
    const events = [["2010-12-28", true], ["2011-01-15", true], ["2011-03-01", true], [null, true], ["2011-03-01", false]] as const;
    const short = [wentBack(came([OLD, 100_000]), [NEW, 150_000]), wentBack(came([OLD, 100_000]), [NEW, 150_000, OLD])];
    const monies = [came(), came([OLD, 100_000]), came([NEW, 100_000]), came([OLD, 50_000], [NEW, 420_000]),
      wentBack(came([OLD, 100_000], [NEW, 100_000]), [OLD, 100_000, OLD]), wentBack(came([OLD, 100_000], [NEW, 100_000]), [OLD, 100_000]),
      ...[150_000, 200_000].map((minor) => wentBack(came([OLD, 100_000], [NEW, 100_000]), [NEW, minor])), ...short];
    const invoice = (quote: QuoteSnapshot, issuedOn: string, schedule: Schedule | undefined, ...notes: readonly Note[]): Earlier => ({
      ...asEarlier(issued(paper(booking(quote, schedule, null, { today: quote === before17 ? OLD : NEW, dueOn: NEW, venue: quote.vat === undefined ? NOT_REGISTERED : quote === none ? NOT_REGISTERED : REGISTERED })), 1, issuedOn), ...notes),
    });
    for (const quote of quotes) for (const schedule of [undefined, parts]) {
      const invoices = [[], [invoice(quote, OLD, schedule)], [invoice(quote, NEW, schedule, { because: "mistake" })]];
      for (const venue of venues) for (const answer of venue.vat === null ? [NOT_REGISTERED, REGISTERED] : [venue]) for (const changed of venue.vat === null ? [null] : [null, "2010-06-01", "2011-01-04", NOW])
        for (const [day, goingAhead] of events) for (const money of monies) for (const writes of short.includes(money) ? [true, false] : [false]) for (const earlier of invoices) for (const bare of [true, false]) {
          const vatAnswers = changed === null ? [] : [{ on: "2010-01-05", registered: !says(venue) }, { on: changed, registered: says(venue) }];
          let from: Told = {
            ...booking(quote, schedule, day, { today: NOW, venue: bare ? { ...venue, legalName: null } : venue, vatAnswers, event: { day, goingAhead }, money, earlier }), ...(bare ? { billTo: null } : {}),
          };
          const told: string[] = [];
          for (;;) {
            const next = nextOf(from);
            const code = next.ok ? "a paper" : next.refusal.code;
            if (told.includes(code)) wrong.add([...told, code].join(", "));
            told.push(code);
            const then = next.ok || told.length > 9 ? null : does(from, next.refusal, answer, writes);
            if (then === null) {
              if (!next.ok && !LAST_WORD.test(invoiceRefusalWords(next.refusal))) wrong.add(invoiceRefusalWords(next.refusal));
              break;
            }
            from = then;
          }
          const last = told.at(-1) ?? "";
          ends.set(last, (ends.get(last) ?? 0) + 1);
        }
    }
    expect([...wrong]).toEqual([]);
    expect([...ends.keys()].sort()).toEqual(["ACCOUNTANT_DECIDES", "EVENT_OFF", "NOTHING_LEFT", "RATE_CHANGED", "VAT_NOT_STATED", "VAT_STATUS_CHANGED", "a paper"]);
  }, 60_000);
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
      { ...theWedding, money: { received: [{ on: TODAY, how: "card", amountMinor: 1 }], back: [] } },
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
        const one = nextOf({ ...from, today, dueOn: today, earlier: earlier.map((paperBefore) => asEarlier(paperBefore)) });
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
        const each = parts.map((_, index) => nextOf({ ...from, dueOn: TODAY, part: index + 1 }));
        const amounts = each.map((one) => (one.ok ? one.content.totalMinor : 0));
        expect(amounts).toEqual(parts.map(({ amountMinor }) => amountMinor));
        expect(each.reduce((vat, one) => vat + (one.ok ? one.content.vatMinor : 0), 0)).toBe(agreed[1]);
        expect(each.map((one) => (one.ok ? one.content.about.part : null))).toEqual(schedulePartNames(parts));
      }
    }
    expect(papersOff).toBe(0);
    expect(papers).toBeGreaterThan(6_000);
  }, 60_000);
});
