import { describe, expect, it } from "vitest";
import type { Happened, InvoiceFrom } from "../invoice.js";
import {
  ProposalInvoicesSchema, heldTwiceNotes, invoicesFor, isWorkedOut, leftToPay, wentBackNotes, workedOut, type NoPaper, type WorkedOut,
} from "../proposal-invoices.js";
import { CONFERENCE_DAY, TODAY, WEDDING_DAY, booking, conference, conferenceParts, inItsOrder, quoteOf, wedding, weddingParts, type Told } from "./invoice-bookings.js";

// ---------------------------------------------------------------------------
// What the office's page is told of an invoice that is worked out and not
// issued (T-NNN): the rows it lists, the paper with what is left to pay of it,
// why there is none, and what such a paper cannot know.
// ---------------------------------------------------------------------------

const NOTHING_BACK = { back: [], twice: [] } as const;
const of = (told: Told, part: number, more: Partial<InvoiceFrom> = {}): WorkedOut | NoPaper => workedOut({ ...inItsOrder(told), part, ...more }, NOTHING_BACK);
function paper(told: Told, part: number, more: Partial<InvoiceFrom> = {}): WorkedOut {
  const next = of(told, part, more);
  if (!isWorkedOut(next)) throw new Error(next.error);
  return next;
}
const theWedding = booking(wedding, weddingParts, WEDDING_DAY), theConference = booking(conference, conferenceParts, CONFERENCE_DAY);
const inAnswer = (next: WorkedOut | NoPaper) => ({ numbers: "not_started", startedOn: null, invoices: [], next });

describe("the invoices that an accepted version can have", () => {
  it("lists one for each agreed payment, by its name and its sum", () => {
    expect(invoicesFor({ quote: wedding, schedule: weddingParts })).toEqual([
      { part: 1, name: "Deposit", amountMinor: 322_245 }, { part: 2, name: "Second payment", amountMinor: 644_490 }, { part: 3, name: "Balance", amountMinor: 322_245 },
    ]);
  });

  it("lists one for the whole of a booking without agreed payments, and none where nothing is asked for", () => {
    expect(invoicesFor({ quote: wedding })).toEqual([{ part: 1, name: null, amountMinor: 1_288_980 }]);
    expect(invoicesFor({ quote: null })).toEqual([]);
    expect(invoicesFor({ quote: quoteOf("included", [["Grand Hall hire", 1, 0]]) })).toEqual([]);
  });
});

describe("a paper, worked out", () => {
  it("has the wedding's three to the penny, and together they are the wedding and its VAT", () => {
    const three = [1, 2, 3].map((part) => paper(theWedding, part).paper);
    expect(three.map(({ totalMinor, vatMinor, netMinor, dueOn }) => [totalMinor, vatMinor, netMinor, dueOn])).toEqual([
      [322_245, 53_708, 268_537, TODAY], [644_490, 107_415, 537_075, "2027-04-06"], [322_245, 53_707, 268_538, "2027-05-22"],
    ]);
    expect(three.reduce((sum, { totalMinor }) => sum + totalMinor, 0)).toBe(1_288_980);
    expect(three.reduce((sum, { vatMinor }) => sum + vatMinor, 0)).toBe(214_830);
  });

  it("says of the conference's last one which VAT it has the rest of, and of no other paper", () => {
    expect([1, 2].map((part) => paper(theConference, part).paper).map(({ totalMinor, vatMinor }) => [totalMinor, vatMinor])).toEqual([[33_250, 3_667], [99_750, 10_999]]);
    expect([paper(theConference, 1).bookingVatMinor, paper(theConference, 2).bookingVatMinor, paper(theWedding, 1).bookingVatMinor, paper(theWedding, 2).bookingVatMinor])
      .toEqual([null, 14_666, null, null]);
  });

  it("is less by what came for it, down to nothing", () => {
    const came = (amountMinor: number): Told => ({ ...theWedding, money: { received: [{ on: TODAY, how: "by bank transfer", amountMinor }], back: [] } });
    expect([0, 100_000, 322_245].map((minor) => paper(minor === 0 ? theWedding : came(minor), 1).leftMinor)).toEqual([322_245, 222_245, 0]);
    expect(leftToPay({ totalMinor: 10, received: [{ on: TODAY, how: "in cash", amountMinor: 3 }, { on: TODAY, how: "by card", amountMinor: 4 }] })).toBe(3);
  });

  it("is read with what is left to pay as it is, and with no number and no day of issue", () => {
    const next = paper(theWedding, 1);
    expect(ProposalInvoicesSchema.parse(inAnswer(next)).next).toEqual(next);
    const reads = (over: Record<string, unknown>, onPaper: Record<string, unknown> = {}): boolean =>
      ProposalInvoicesSchema.safeParse({ ...inAnswer(next), next: { ...next, paper: { ...next.paper, ...onPaper }, ...over } }).success;
    expect([reads({}), reads({ leftMinor: 1 }), reads({}, { number: 1 }), reads({}, { issuedOn: TODAY })]).toEqual([true, false, false, false]);
  });

  it("is another one to whoever read it as soon as anything on it is", () => {
    const seen = paper(theWedding, 1).seen;
    expect(paper(theWedding, 1).seen).toBe(seen);
    expect(paper({ ...theWedding, payTo: null }, 1).seen).not.toBe(seen);
  });
});

describe("why there is none", () => {
  it("is the reason and its sentence, with what it is about", () => {
    expect(of({ ...theWedding, billTo: null }, 1)).toEqual({ refusal: "BILL_TO_MISSING", error: "Nobody has said yet whom the invoice is made out to.", details: {} });
    expect(of(booking(wedding, undefined, WEDDING_DAY), 1)).toMatchObject({ refusal: "DUE_DAY_NEEDED", details: { because: "no_payments" } });
    expect(of(booking(wedding, undefined, WEDDING_DAY), 1, { dueOn: "2027-03-02" })).toMatchObject({ refusal: "DUE_DAY_NEEDED", details: { because: "day_passed" } });
  });

  it("is read by a page that does not know the reason", () => {
    const later = { refusal: "A_LATER_REASON", error: "Something a later release says.", details: { of: 3 } };
    expect(ProposalInvoicesSchema.parse(inAnswer(later)).next).toEqual(later);
    expect(isWorkedOut(later)).toBe(false);
  });
});

describe("what a paper cannot know", () => {
  const back = (on: string, amountMinor: number, reported = false) => ({ on, amountMinor, reported });
  it("is whether the accounts have a credit note for money that went back", () => {
    expect(wentBackNotes([], "2027-07-20")).toEqual([]);
    expect(wentBackNotes([back("2027-07-05", 10_000)], "2027-07-20")).toEqual(["£100.00 was given back on 5 July. If your accounts have a credit note for it, this paper does not know of it."]);
    expect(wentBackNotes([back("2026-12-30", 10_000), back("2027-07-05", 2_550)], "2027-07-20"))
      .toEqual(["£100.00 was given back on 30 December 2026 and £25.50 was given back on 5 July. If your accounts have credit notes for these, this paper does not know of them."]);
  });

  it("is the day of each of several refunds by card: the last one reported is all there is", () => {
    expect(wentBackNotes([back("2027-07-05", 10_000, true)], "2027-07-20").slice(1))
      .toEqual(["What was refunded by card is reported as one sum: 5 July is the day last reported, and some of it can have gone back before."]);
  });

  it("is where money above the whole booking belongs: said beside the last paper, and of what is on record twice only what is more still", () => {
    const came = (amountMinor: number): Happened => ({ what: "money came", id: `came ${String(amountMinor)}`, on: TODAY, how: "by bank transfer", amountMinor, place: null });
    const all = came(wedding.totalMinor), more = came(100_000), moreBack: Happened = { what: "money went back", on: TODAY, amountMinor: 100_000, id: "came 100000", place: null };
    const beside = (told: Told, part: number, happened: readonly Happened[] = [all, more], twice: readonly number[] = []): readonly string[] => {
      const next = workedOut({ ...inItsOrder(told), happened, part }, { back: [], twice });
      return isWorkedOut(next) ? next.notes : [next.error];
    };
    const said = ["£1,000.00 more has come than the whole booking comes to. None of that is on a paper here."];
    expect([beside(theWedding, 1), beside(theWedding, 2), beside(theWedding, 3)]).toEqual([[], [], said]);
    expect([beside(theWedding, 3, [all, more, moreBack]), beside(theWedding, 3, [all])]).toEqual([[], []]);
    expect(beside(theWedding, 3, [all, more], [100_000])).toEqual(heldTwiceNotes([100_000]));
    // With no agreed payments the one paper is the last.
    expect(beside(booking(wedding, undefined, WEDDING_DAY), 1)).toEqual(said);
  });

  it("is whether a payment by card and the venue's own record are the same money", () => {
    expect(heldTwiceNotes([50_000])).toEqual(["£500.00 of the deposit is on record twice, by card and by the venue itself, and this paper counts both. If it is the same money, take the venue's own record back."]);
    const next = workedOut({ ...inItsOrder(theWedding), part: 1 }, { back: [back("2027-03-01", 500)], twice: [50_000] });
    expect(isWorkedOut(next) ? next.notes.length : 0).toBe(2);
  });
});
