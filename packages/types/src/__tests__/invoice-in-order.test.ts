import { describe, expect, it } from "vitest";
import { before, booking, diary, percent, quoteOf, REST, scheduled, YES, type Diary, type Line, type Told } from "./invoice-bookings.js";

// ---------------------------------------------------------------------------
// Bookings told day by day, each worked out by hand first. An invoice depends on
// what came before it, so each story is told in the order in which it happened.
// Every paper is [which payment, how much, how much of it VAT, what had come for
// it, the days of tax that are not its own], in pence.
// ---------------------------------------------------------------------------

const NOTHING_MORE = "This event is not going ahead, and no money is on record that has no invoice, so nothing more is invoiced.";
const DEPOSIT = "deposit";

/** 7,800.00: a hall for 1,500.00, exempt, and 90 dinners for 6,300.00 with 1,050.00 of VAT in them. 1,950.00 at the yes, 3,900.00 by 1 July, 1,950.00 by 4 September; the event on 18 September. */
const dinnerLines: readonly Line[] = [["Hall hire", 1, 150_000, "exempt"], ["Dinner", 90, 7_000]];
const dinnerQuote = quoteOf("included", dinnerLines);
const dinner = booking(dinnerQuote, scheduled(dinnerQuote, "2027-09-18", [percent(2_500), YES], [percent(5_000), { on: "date", date: "2027-07-01" }], [REST, { on: "date", date: "2027-09-04" }]), "2027-09-18");
const dinnerWhole = booking(dinnerQuote, undefined, "2027-09-18");

/** 9,800.00, of which 1,800.00 exempt, with 1,333.34 of VAT: 2,450.00 at the yes, 4,900.00 by 29 June, 2,450.00 by 14 August; the event on 28 August. */
const hallQuote = quoteOf("included", [["Hall hire", 1, 180_000, "exempt"], ["Dinner", 110, 6_500], ["Band", 1, 85_000]]);
const hall = booking(hallQuote, scheduled(hallQuote, "2027-08-28", [percent(2_500), YES], [percent(5_000), before(60)], [REST, before(14)]), "2027-08-28");
const hallWhole = booking(hallQuote, undefined, "2027-08-28", { dueOn: "2027-08-14" });

/** 9,000.00 at 20%: 2,250.00, 4,500.00 by 1 June, 2,250.00 by 4 September. */
const plainQuote = quoteOf("included", [["Dinner", 1, 900_000]]);
const plain = booking(plainQuote, scheduled(plainQuote, "2027-09-18", [percent(2_500), YES], [percent(5_000), { on: "date", date: "2027-06-01" }], [REST, { on: "date", date: "2027-09-04" }]), "2027-09-18");

/** 6,000.00: 4,400.00 at 20% and 1,600.00 exempt, as 1,500.00 and 4,500.00. */
const sixQuote = quoteOf("included", [["Dinner", 80, 5_500], ["Hall hire", 1, 160_000, "exempt"]]);
const six = booking(sixQuote, scheduled(sixQuote, "2027-09-18", [percent(2_500), YES], [REST, before(14)]), "2027-09-18");

// The store keeps which payments a paper named, or only what the paper says of them: every story comes out alike.
describe.each([["with the payments that a paper named", true], ["with the day and kind that a paper prints", false]] as const)("in the order in which it happened, %s", (_how, ids) => {
  const start = (from: Told = dinner): Diary => diary(from, ids);
  /** The deposit comes on 5 March and has its invoice on 8 March. */
  const deposit = (): Diary => {
    const b = start();
    b.came("2027-03-05", 195_000, { place: DEPOSIT });
    expect(b.issue("2027-03-08")).toEqual(["Deposit", 195_000, 26_250, [["2027-03-05", 195_000]], [["2027-03-05", 195_000, 26_250]]]);
    return b;
  };
  /** A room of 375.00, which is exempt, is taken off the deposit and given back: 1,575.00 are left of it, all at 20%. */
  const roomOff = (): Diary => {
    const b = deposit();
    b.credit(1, "reduction", "2027-03-10", 37_500, "exempt");
    b.back("2027-03-12", 37_500, { place: DEPOSIT });
    return b;
  };

  describe("an invoice is made in the place of a wrong one once", () => {
    it("asks for the second payment as unpaid once its money went back, though an older invoice for it had been wrong", () => {
      const b = deposit();
      b.came("2027-07-02", 390_000);
      b.issue("2027-07-05");
      b.credit(2, "mistake", "2027-07-06");
      const second = ["Second payment", 390_000, 52_500, [["2027-07-02", 390_000]], [["2027-07-02", 390_000, 52_500]]];
      expect(b.issue("2027-07-06")).toEqual(second);
      b.came("2027-08-20", 195_000);
      expect(b.issue("2027-08-23")).toEqual(["Balance", 195_000, 26_250, [["2027-08-20", 195_000]], [["2027-08-20", 195_000, 26_250]]]);
      b.goes(false);
      b.credit(3, "cancelled", "2027-09-01");
      b.back("2027-09-02", 390_000, { cameOn: "2027-07-02" });
      expect(b.asks("2027-09-08")).toBe(NOTHING_MORE);
      b.goes(true);
      expect(b.asks("2027-09-08")).toEqual(["Second payment", 390_000, 52_500, [], []]);
      expect(b.holds("2027-09-08")).toEqual({ "VV-0001": [195_000, [["2027-03-05", 195_000]]], "VV-0004": [195_000, [["2027-08-20", 195_000]]] });
    });

    it.each([["names it", { cameOn: "2027-03-05" }], ["is known to be the deposit's", { place: DEPOSIT }]])("asks for the deposit as unpaid once it went back, in a return that %s", (_what, known) => {
      const b = deposit();
      b.credit(1, "mistake", "2027-03-09");
      b.issue("2027-03-09");
      b.came("2027-07-02", 390_000);
      b.issue("2027-07-05");
      b.credit(2, "cancelled", "2027-07-10");
      b.back("2027-07-12", 195_000, known);
      expect(b.asks("2027-07-20")).toEqual(["Deposit", 195_000, 26_250, [], []]);
      expect(b.holds("2027-07-20")).toEqual({ "VV-0003": [390_000, [["2027-07-02", 390_000]]] });
    });

    it.each([[232_500, 157_500, 21_202, 127_212, 30_288], [270_000, 120_000, 16_154, 96_923, 23_077]])("divides what is kept of the second payment as that was, not as a deposit that was made again: %i back", (back, kept, vat, standard, exempt) => {
      const b = roomOff();
      b.credit(1, "mistake", "2027-03-15");
      expect(b.issue("2027-03-15")).toEqual(["Deposit", 157_500, 26_250, [["2027-03-05", 157_500]], [["2027-03-05", 157_500, 26_250]]]);
      b.came("2027-07-02", 390_000);
      b.issue("2027-07-03");
      b.goes(false);
      b.credit(3, "cancelled", "2027-08-01");
      b.back("2027-08-03", back, { cameOn: "2027-07-02" });
      expect(b.asks("2027-08-04")).toEqual([null, kept, vat, [["2027-07-02", kept]], [["2027-07-02", kept, vat]]]);
      expect(b.rates("2027-08-04")).toEqual([["standard", standard, vat], ["exempt", exempt, 0]]);
    });

    it("divides 950.00 that are kept of the second payment as that was, though the deposit had 1,000.00 of its dinner taken off", () => {
      const b = deposit();
      b.credit(1, "reduction", "2027-03-10", 100_000, "standard");
      b.back("2027-03-12", 100_000, { place: DEPOSIT });
      b.credit(1, "mistake", "2027-03-15");
      expect(b.issue("2027-03-15")).toEqual(["Deposit", 95_000, 9_583, [["2027-03-05", 95_000]], [["2027-03-05", 95_000, 9_583]]]);
      b.came("2027-07-02", 390_000);
      b.issue("2027-07-03");
      b.goes(false);
      b.credit(3, "cancelled", "2027-08-01");
      b.back("2027-08-03", 295_000, { cameOn: "2027-07-02" });
      expect(b.asks("2027-08-04")).toEqual([null, 95_000, 12_789, [["2027-07-02", 95_000]], [["2027-07-02", 95_000, 12_789]]]);
    });

    it("asks for the balance as unpaid once its money went back, though its first invoice had been wrong", () => {
      const b = deposit();
      b.came("2027-07-02", 390_000);
      b.issue("2027-07-03");
      b.came("2027-07-20", 195_000);
      b.issue("2027-07-21");
      b.credit(3, "mistake", "2027-07-21");
      b.issue("2027-07-21");
      b.credit(4, "cancelled", "2027-08-01");
      b.back("2027-08-02", 195_000, { cameOn: "2027-07-20" });
      expect(b.asks("2027-08-10")).toEqual(["Balance", 195_000, 26_250, [], []]);
    });

    it("asks for all of it as unpaid once what was kept went back, where no payments were agreed", () => {
      const b = start({ ...dinnerWhole, dueOn: "2027-09-04" });
      b.came("2027-03-05", 100_000);
      b.came("2027-04-05", 200_000);
      b.goes(false);
      const kept = [null, 300_000, 40_385, [["2027-03-05", 100_000], ["2027-04-05", 200_000]], [["2027-03-05", 100_000, 13_462], ["2027-04-05", 200_000, 26_923]]];
      expect(b.issue("2027-05-01")).toEqual(kept);
      b.credit(1, "mistake", "2027-05-01");
      expect(b.issue("2027-05-01")).toEqual(kept);
      b.credit(2, "cancelled", "2027-05-10");
      b.back("2027-05-10", 100_000, { cameOn: "2027-03-05" });
      b.back("2027-05-10", 200_000, { cameOn: "2027-04-05" });
      b.goes(true);
      expect(b.asks("2027-06-01")).toEqual([null, 780_000, 105_000, [], []]);
    });

    it("makes one paper for a part of two wrong ones, from each what was paid on it, and then one for the rest", () => {
      const b = roomOff();
      b.came("2027-07-02", 390_000);
      b.issue("2027-07-03");
      b.credit(1, "mistake", "2027-07-05");
      b.credit(2, "mistake", "2027-07-05");
      // It goes ahead: both are late, and one paper has the lines of both, 1,575.00 at 20% and 3,150.00 with 750.00. Each day has the VAT of the paper that its money was on.
      const both = [["2027-03-05", 157_500], ["2027-07-02", 390_000]];
      expect(b.asks("2027-07-06")).toEqual(["Deposit and second payment", 547_500, 78_750, both, [["2027-03-05", 157_500, 26_250], ["2027-07-02", 390_000, 52_500]]]);
      // It does not, and 2,000.00 of the second payment are kept beside the deposit.
      b.goes(false);
      b.back("2027-07-08", 190_000, { cameOn: "2027-07-02" });
      expect(b.issue("2027-07-09")).toEqual([null, 357_500, 53_173, [["2027-03-05", 157_500], ["2027-07-02", 200_000]], [["2027-03-05", 157_500, 26_250], ["2027-07-02", 200_000, 26_923]]]);
      b.goes(true);
      expect(b.issue("2027-07-10")).toEqual(["Rest of the second payment", 190_000, 25_577, [], []]);
      expect(b.issue("2027-09-05")).toEqual(["Balance", 195_000, 26_250, [], []]);
    });

    it("takes what was credited last first, where kept money has filled a part of the payment", () => {
      const b = start();
      b.issue("2027-03-03");
      b.credit(1, "cancelled", "2027-03-05", 37_500, "exempt");
      b.credit(1, "mistake", "2027-03-06");
      b.goes(false);
      b.came("2027-03-10", 100_000);
      // It is put by with the 1,575.00 that wait to be invoiced again, all at 20%.
      expect(b.issue("2027-03-11")).toEqual([null, 100_000, 16_667, [["2027-03-10", 100_000]], [["2027-03-10", 100_000, 16_667]]]);
      b.goes(true);
      // The other 575.00 of them, and the 375.00 without VAT.
      expect(b.asks("2027-03-12")).toEqual(["Rest of the deposit", 95_000, 9_583, [], []]);
    });

    it("asks first for the part that was cancelled last, where money that was on none has filled some of the payment", () => {
      const b = start();
      b.issue("2027-03-03");
      b.credit(1, "cancelled", "2027-03-05", 37_500, "exempt");
      b.credit(1, "cancelled", "2027-03-06");
      b.goes(false);
      b.came("2027-03-10", 100_000);
      // By the weight of the whole booking: 192.31 of the hall, and 807.69 at 20%.
      expect(b.issue("2027-03-11")).toEqual([null, 100_000, 13_462, [["2027-03-10", 100_000]], [["2027-03-10", 100_000, 13_462]]]);
      b.goes(true);
      // 950.00 of the 1,575.00 at 20%, and nothing yet of the 375.00 without VAT.
      expect(b.asks("2027-03-12")).toEqual(["Rest of the deposit", 95_000, 15_833, [], []]);
    });

    it("divides a deposit as it was, and leaves the second payment's credit note to that, though it stands first in the line", () => {
      const b = roomOff();
      b.came("2027-05-20", 390_000);
      b.issue("2027-05-21");
      b.came("2027-05-22", 195_000);
      expect(b.issue("2027-05-22").slice(0, 2)).toEqual(["Balance", 195_000]);
      b.credit(1, "cancelled", "2027-05-23");
      b.back("2027-05-24", 157_500, { cameOn: "2027-03-05" });
      b.goes(false);
      // All that is open is the deposit's 1,575.00 at 20%, and this money was on none.
      b.came("2027-05-25", 100_000);
      expect(b.issue("2027-05-25")).toEqual([null, 100_000, 16_667, [["2027-05-25", 100_000]], []]);
      b.goes(true);
      b.back("2027-05-26", 390_000, { cameOn: "2027-05-20" });
      b.credit(2, "cancelled", "2027-05-26");
      b.credit(4, "mistake", "2027-05-27");
      // 575.00 are left of the first invoice, and 1,000.00 were on the wrong one. The second payment has 750.00 of the hall in it, and is due by 1 July.
      expect(b.asks("2027-05-28")).toEqual(["Deposit", 157_500, 26_250, [["2027-05-25", 100_000]], [["2027-05-25", 100_000, 16_667]]]);
    });

    it("has the place of the wrong one also where the event is off and it takes all that is open", () => {
      const b = start(six);
      b.issue("2027-03-03");
      b.came("2027-03-05", 600_000);
      b.issue("2027-03-08");
      b.goes(false);
      b.credit(1, "mistake", "2027-03-10");
      expect(b.issue("2027-03-10").slice(0, 2)).toEqual([null, 150_000]);
      b.back("2027-03-12", 100_000, { cameOn: "2027-03-05" });
      // Without the wrong name it would come off the balance too, which is the last in the line.
      expect(b.holds("2027-03-12")).toEqual({ "VV-0003": [150_000, [["2027-03-05", 150_000]]], "VV-0002": [450_000, [["2027-03-05", 350_000]]] });
    });

    it("takes what no payment waits for, and leaves what the second payment waits for to that", () => {
      const b = roomOff();
      b.goes(false);
      b.credit(1, "cancelled", "2027-04-01");
      const kept = [157_500, 26_250, [["2027-03-05", 157_500]], [["2027-03-05", 157_500, 26_250]]];
      expect(b.issue("2027-04-01")).toEqual([null, ...kept]);
      b.goes(true);
      expect(b.issue("2027-06-01")).toEqual(["Second payment", 390_000, 52_500, [], []]);
      b.credit(3, "mistake", "2027-06-02");
      b.credit(2, "mistake", "2027-06-02");
      // The deposit was full with what was kept, all at 20%. The second payment's invoice had 750.00 without VAT in it.
      expect(b.asks("2027-06-02")).toEqual(["Deposit", ...kept]);
    });

    it.each([
      // Both were cancelled: 1,000.00 took 192.31 of the hall. 1,307.69 of its 1,500.00 are left, and the VAT that was accepted less 134.62.
      ["cancelled", 13_462, [["standard", 549_231, 91_538], ["exempt", 130_769, 0]]],
      // The dinner was called wrong: the 1,000.00 are put by for that, all at 20%, and the hall is left whole.
      ["mistake", 16_667, [["standard", 530_000, 88_333], ["exempt", 150_000, 0]]],
    ] as const)("asks for no more at a rate than is open there, though more of it was given back before some was kept: %s", (because, vat, rest) => {
      const b = start({ ...dinnerWhole, dueOn: "2027-09-01" });
      b.issue("2027-03-03");
      b.credit(1, "cancelled", "2027-03-05", 150_000, "exempt");
      b.credit(1, because, "2027-03-05");
      b.goes(false);
      b.came("2027-03-10", 100_000);
      expect(b.issue("2027-03-11")).toEqual([null, 100_000, vat, [["2027-03-10", 100_000]], [["2027-03-10", 100_000, vat]]]);
      b.goes(true);
      expect(b.rates("2027-03-12")).toEqual(rest);
    });

    it("leaves the money of the other wrong invoice to the one that comes in its place", () => {
      const b = start(plain);
      b.issue("2027-03-03");
      b.came("2027-03-10", 100_000);
      b.issue("2027-05-28");
      b.credit(1, "mistake", "2027-05-29");
      b.came("2027-05-30", 500_000);
      b.credit(2, "mistake", "2027-05-31");
      // 1,250.00 of the 5,000.00 had waited for the deposit, and 3,750.00 were on the second payment's invoice.
      expect(b.issue("2027-05-31")).toEqual(["Deposit", 225_000, 37_500, [["2027-03-10", 100_000], ["2027-05-30", 125_000]], [["2027-03-10", 100_000, 16_667], ["2027-05-30", 125_000, 20_833]]]);
      expect(b.asks("2027-05-31")).toEqual(["Second payment", 450_000, 75_000, [["2027-05-30", 375_000]], [["2027-05-30", 375_000, 62_500]]]);
    });
  });

  describe("of an event that is off, the VAT follows the money", () => {
    it("keeps the VAT of the paper that the money was on, also where that is made again after a name was wrong, and asks for the rest once it goes ahead", () => {
      const b = deposit();
      b.came("2027-07-02", 390_000);
      b.issue("2027-07-03");
      b.goes(false);
      b.credit(1, "cancelled", "2027-07-04");
      b.credit(2, "cancelled", "2027-07-04");
      b.back("2027-07-05", 285_000, { cameOn: "2027-07-02" });
      const kept = [null, 300_000, 40_385, [["2027-03-05", 195_000], ["2027-07-02", 105_000]], [["2027-03-05", 195_000, 26_250], ["2027-07-02", 105_000, 14_135]]];
      expect(b.rates("2027-07-06")).toEqual([["standard", 242_308, 40_385], ["exempt", 57_692, 0]]);
      expect(b.issue("2027-07-06")).toEqual(kept);
      b.credit(3, "mistake", "2027-07-07");
      expect(b.issue("2027-07-07")).toEqual(kept);
      b.goes(true);
      expect(b.rates("2027-07-20")).toEqual([["standard", 230_192, 38_365], ["exempt", 54_808, 0]]);
      expect(b.issue("2027-07-20")).toEqual(["Rest of the second payment", 285_000, 38_365, [], []]);
      expect(b.issue("2027-09-05")).toEqual(["Balance", 195_000, 26_250, [], []]);
    });

    it("keeps 262.50 of a deposit from which an exempt room was taken off, whether its invoice is left alone or cancelled", () => {
      const b = roomOff();
      b.goes(false);
      expect(b.asks("2027-04-01")).toBe(NOTHING_MORE);
      b.credit(1, "cancelled", "2027-04-01");
      expect(b.asks("2027-04-01")).toEqual([null, 157_500, 26_250, [["2027-03-05", 157_500]], [["2027-03-05", 157_500, 26_250]]]);
    });

    it("divides 1,200.00 of that deposit all at 20%, though the invoice for the second payment was wrong as well", () => {
      const b = roomOff();
      b.came("2027-07-02", 390_000);
      b.issue("2027-07-03");
      b.credit(1, "mistake", "2027-07-05");
      b.credit(2, "mistake", "2027-07-05");
      b.goes(false);
      b.back("2027-08-03", 390_000, { cameOn: "2027-07-02" });
      expect(b.asks("2027-08-03")).toEqual([null, 157_500, 26_250, [["2027-03-05", 157_500]], [["2027-03-05", 157_500, 26_250]]]);
      b.back("2027-08-05", 37_500, { place: DEPOSIT });
      expect(b.asks("2027-08-05")).toEqual([null, 120_000, 20_000, [["2027-03-05", 120_000]], [["2027-03-05", 120_000, 20_000]]]);
    });

    it("divides them so too where the second payment's wrong invoice was made again long ago, and that one is cancelled", () => {
      const b = roomOff();
      b.came("2027-07-02", 390_000);
      b.issue("2027-07-03");
      b.credit(2, "mistake", "2027-07-03");
      b.issue("2027-07-03");
      b.goes(false);
      b.credit(3, "cancelled", "2027-08-01");
      b.back("2027-08-03", 390_000, { cameOn: "2027-07-02" });
      b.credit(1, "mistake", "2027-08-04");
      b.back("2027-08-05", 37_500, { place: DEPOSIT });
      expect(b.asks("2027-08-05")).toEqual([null, 120_000, 20_000, [["2027-03-05", 120_000]], [["2027-03-05", 120_000, 20_000]]]);
    });

    it("adds up what came on one day for two invoices, each part with its own VAT", () => {
      const b = roomOff();
      b.came("2027-03-05", 390_000);
      b.issue("2027-07-01");
      b.goes(false);
      b.credit(1, "cancelled", "2027-07-05");
      b.credit(2, "cancelled", "2027-07-05");
      expect(b.asks("2027-07-05")).toEqual([null, 547_500, 78_750, [["2027-03-05", 547_500]], [["2027-03-05", 547_500, 78_750]]]);
    });

    it("keeps what is put by of a wrong one until the invoice that stands and is not paid is credited, and then makes one paper of it", () => {
      const b = deposit();
      b.came("2027-07-02", 352_500);
      b.issue("2027-07-03");
      b.credit(1, "mistake", "2027-07-04", 37_500, "exempt");
      b.goes(false);
      b.credit(1, "mistake", "2027-07-05");
      expect(b.asks("2027-07-05")).toBe("Invoice VV-0002 is paid only in part. Credit the rest if it is no longer to be paid.");
      b.credit(2, "cancelled", "2027-07-06", 37_500);
      expect(b.asks("2027-07-06")).toEqual([null, 195_000, 26_250, [["2027-03-05", 195_000]], [["2027-03-05", 195_000, 26_250]]]);
    });

    it("divides by weight only the money that was never on an invoice", () => {
      const b = roomOff();
      b.came("2027-03-20", 100_000);
      b.goes(false);
      b.credit(1, "cancelled", "2027-04-01");
      // 1,000.00 of what is open beside the deposit: 4,725.00 at 20% and 1,125.00.
      expect(b.rates("2027-04-01")).toEqual([["standard", 157_500 + 80_769, 26_250 + 13_462], ["exempt", 19_231, 0]]);
      expect(b.asks("2027-04-01")).toEqual([null, 257_500, 39_712, [["2027-03-05", 157_500], ["2027-03-20", 100_000]], [["2027-03-05", 157_500, 26_250], ["2027-03-20", 100_000, 13_462]]]);
    });
  });

  describe("an invoice that is in the way of an event that is off", () => {
    it("says which one is not paid, and what to do", () => {
      const b = deposit();
      b.issue("2027-07-01");
      b.goes(false);
      expect(b.asks("2027-07-03")).toBe(NOTHING_MORE);
      b.credit(1, "mistake", "2027-07-04");
      expect(b.asks("2027-07-04")).toBe("Invoice VV-0002 is not paid. Credit it if it is no longer to be paid.");
      b.credit(2, "cancelled", "2027-07-05");
      expect(b.asks("2027-07-05")).toEqual([null, 195_000, 26_250, [["2027-03-05", 195_000]], [["2027-03-05", 195_000, 26_250]]]);
    });

    it("names the last of two, as that is the one to be credited first", () => {
      const b = deposit();
      b.issue("2027-07-01");
      b.issue("2027-08-10");
      b.goes(false);
      b.credit(1, "mistake", "2027-08-12");
      expect(b.asks("2027-08-12")).toBe("Invoice VV-0003 is not paid. Credit it if it is no longer to be paid.");
      b.credit(3, "cancelled", "2027-08-13");
      expect(b.asks("2027-08-13")).toBe("Invoice VV-0002 is not paid. Credit it if it is no longer to be paid.");
    });

    it("asks for the credit of the rest where a part of it is paid", () => {
      const b = deposit();
      b.issue("2027-07-01");
      b.came("2027-07-02", 100_000);
      b.goes(false);
      b.credit(1, "mistake", "2027-07-04");
      expect(b.asks("2027-07-04")).toBe("Invoice VV-0002 is paid only in part. Credit the rest if it is no longer to be paid.");
      b.credit(2, "cancelled", "2027-07-05", 290_000);
      expect(b.asks("2027-07-05")).toEqual([null, 195_000, 26_250, [["2027-03-05", 195_000]], [["2027-03-05", 195_000, 26_250]]]);
      expect(b.holds("2027-07-05")).toEqual({ "VV-0002": [100_000, [["2027-07-02", 100_000]]] });
    });
  });

  describe("money that came and went back", () => {
    it("has the transfer of the deposit once the card's money went back, though its first invoice named the card", () => {
      const b = start();
      const card = b.came("2027-03-03", 195_000, { how: "card", place: DEPOSIT });
      b.came("2027-03-04", 195_000, { place: DEPOSIT });
      b.issue("2027-03-05");
      b.back("2027-03-08", 195_000, { id: card });
      b.credit(1, "mistake", "2027-03-10");
      expect(b.issue("2027-03-10")).toEqual(["Deposit", 195_000, 26_250, [["2027-03-04", 195_000]], [["2027-03-04", 195_000, 26_250]]]);
      expect(b.issue("2027-07-05")).toEqual(["Second payment", 390_000, 52_500, [], []]);
    });

    it.each([["the deposit's", true], ["the other", false]])("knows two transfers of one day apart, %s written down first: the deposit's went back, and the second payment is still paid", (_which, depositFirst) => {
      const b = start();
      if (depositFirst) b.came("2027-03-05", 195_000, { place: DEPOSIT });
      b.came("2027-03-05", 390_000);
      if (!depositFirst) b.came("2027-03-05", 195_000, { place: DEPOSIT });
      b.issue("2027-03-08");
      const second = ["Second payment", 390_000, 52_500, [["2027-03-05", 390_000]], [["2027-03-05", 390_000, 52_500]]];
      expect(b.issue("2027-03-08")).toEqual(second);
      b.back("2027-03-10", 195_000, { place: DEPOSIT });
      b.credit(2, "mistake", "2027-03-12");
      expect(b.asks("2027-03-12")).toEqual(second);
      expect(b.holds("2027-03-12")).toEqual({ "VV-0001": [195_000, []] });
      expect(b.holdsLoose("2027-03-12")).toEqual([["2027-03-05", 390_000]]);
    });

    it("asks for that deposit as unpaid where it was wrong once, and then cancelled", () => {
      const b = start();
      b.came("2027-03-05", 195_000, { place: DEPOSIT });
      b.came("2027-03-05", 390_000);
      b.issue("2027-03-08");
      b.credit(1, "mistake", "2027-03-09");
      b.issue("2027-03-09");
      b.issue("2027-03-09");
      b.credit(2, "cancelled", "2027-04-01");
      b.back("2027-04-02", 195_000, { place: DEPOSIT });
      expect(b.asks("2027-04-10")).toEqual(["Deposit", 195_000, 26_250, [], []]);
    });

    it("comes off what is put by for the wrong invoice that it had paid, and off none that stands, also while no invoice has taken its place", () => {
      const b = deposit();
      b.came("2027-07-02", 390_000);
      b.issue("2027-07-05");
      b.came("2027-08-20", 195_000);
      b.issue("2027-08-23");
      b.credit(2, "mistake", "2027-08-25");
      b.goes(false);
      b.back("2027-09-02", 390_000, { cameOn: "2027-07-02" });
      b.goes(true);
      expect(b.asks("2027-09-08")).toEqual(["Second payment", 390_000, 52_500, [], []]);
      expect(b.holds("2027-09-08")).toEqual({ "VV-0001": [195_000, [["2027-03-05", 195_000]]], "VV-0003": [195_000, [["2027-08-20", 195_000]]] });
    });

    it("comes off each place where its payment is: on no invoice, put by, and on one that stands", () => {
      const b = deposit();
      b.came("2027-07-02", 390_000);
      b.issue("2027-07-05");
      b.came("2027-07-06", 195_000);
      b.issue("2027-07-07");
      b.came("2027-07-08", 10_000);
      b.credit(1, "mistake", "2027-07-09");
      b.back("2027-07-10", 10_000, { cameOn: "2027-07-08" });
      expect(b.asks("2027-07-10")).toEqual(["Deposit", 195_000, 26_250, [["2027-03-05", 195_000]], [["2027-03-05", 195_000, 26_250]]]);
      b.back("2027-07-11", 95_000, { cameOn: "2027-03-05" });
      expect(b.asks("2027-07-11")).toEqual(["Deposit", 195_000, 26_250, [["2027-03-05", 100_000]], [["2027-03-05", 100_000, 13_462]]]);
      b.back("2027-07-12", 100_000, { cameOn: "2027-03-05" });
      b.back("2027-07-12", 195_000, { cameOn: "2027-07-06" });
      expect(b.asks("2027-07-12")).toEqual(["Deposit", 195_000, 26_250, [], []]);
      expect(b.holds("2027-07-12")).toEqual({ "VV-0002": [390_000, [["2027-07-02", 390_000]]], "VV-0003": [195_000, []] });
    });

    it("is the payment that it is known to be, also where one of the two days was written down wrongly", () => {
      const b = start();
      const card = b.came("2027-03-05", 195_000, { how: "card", place: DEPOSIT });
      b.came("2027-03-04", 195_000, { place: DEPOSIT });
      b.back("2027-03-02", 195_000, { id: card });
      expect(b.issue("2027-03-08")).toEqual(["Deposit", 195_000, 26_250, [["2027-03-04", 195_000]], [["2027-03-04", 195_000, 26_250]]]);
    });

    it("asks which payment it was where two had come for the deposit, whatever the days say", () => {
      const b = start();
      const card = b.came("2027-03-03", 195_000, { how: "card", place: DEPOSIT });
      b.came("2027-03-10", 195_000, { place: DEPOSIT });
      b.back("2027-03-05", 195_000, { place: DEPOSIT });
      expect(b.asks("2027-03-12")).toBe("£1,950.00 was given back on 5 March. Say which payment it was. If it was of more than one, take that record back and write down how much of each payment went back.");
      b.neverWentBack("2027-03-05");
      b.back("2027-03-05", 195_000, { id: card });
      expect(b.issue("2027-03-12")).toEqual(["Deposit", 195_000, 26_250, [["2027-03-10", 195_000]], [["2027-03-10", 195_000, 26_250]]]);
    });

    it("is of the payment that it names, though that had not come yet by its day", () => {
      const b = start();
      b.came("2027-03-10", 100_000);
      b.came("2027-03-20", 95_000);
      b.back("2027-03-05", 100_000, { cameOn: "2027-03-10" });
      expect(b.issue("2027-03-22")).toEqual(["Deposit", 195_000, 26_250, [["2027-03-20", 95_000]], [["2027-03-20", 95_000, 12_789]]]);
    });

    it("is no more than had come of that payment: what is missing is said, and is written down or taken back", () => {
      const b = start(hall);
      b.came("2027-03-03", 245_000);
      b.back("2027-06-01", 490_000);
      expect(b.asks("2027-06-02")).toBe("Of what was given back on 1 June, £2,450.00 is of no payment that is on record. Write down the payment that is missing, or take that record back.");
      // Cash of 5 March had not been written down: all that came went back, 2,450.00 of each, and nothing is left to ask.
      b.came("2027-03-05", 245_000, { how: "cash" });
      expect(b.asks("2027-06-02")).toEqual(["Deposit", 245_000, 33_333, [], []]);
    });

    it("is each half of a deposit that went back in one transfer, before and after its invoice, and is what both say by themselves", () => {
      const ends = [true, false].map((once) => {
        const b = start();
        b.came("2027-03-05", 100_000, { place: DEPOSIT });
        b.came("2027-03-12", 95_000, { how: "card", place: DEPOSIT });
        b.issue("2027-03-15");
        b.came("2027-03-20", 50_000);
        if (once) b.back("2027-04-03", 195_000, { place: DEPOSIT });
        else for (const [cameOn, minor] of [["2027-03-05", 100_000], ["2027-03-12", 95_000]] as const) b.back("2027-04-03", minor, { cameOn });
        return [b.holds("2027-04-03"), b.asks("2027-04-03")];
      });
      expect(ends[0]).toEqual(ends[1]);
      expect(ends[0]?.[0]).toEqual({ "VV-0001": [195_000, [["2027-03-20", 50_000]]] });
    });

    it("is said to be of more than one where neither half had so much left, and comes to a paper once each has its own", () => {
      const b = start();
      b.came("2027-03-05", 100_000, { place: DEPOSIT });
      b.came("2027-03-12", 95_000, { how: "card", place: DEPOSIT });
      b.back("2027-04-03", 150_000, { place: DEPOSIT });
      expect(b.asks("2027-04-04")).toBe("£1,500.00 was given back on 3 April. No one payment that it could be of had so much left. Take that record back, and write down how much of each payment went back.");
      b.neverWentBack("2027-04-03");
      b.back("2027-04-03", 100_000, { cameOn: "2027-03-05" });
      b.back("2027-04-03", 50_000, { cameOn: "2027-03-12" });
      expect(b.asks("2027-04-04")).toEqual(["Deposit", 195_000, 26_250, [["2027-03-12", 45_000]], [["2027-03-12", 45_000, 6_058]]]);
    });
  });

  describe("the line in which invoices wait for money", () => {
    it("begins with what was kept while the event was off, whose invoice names no payment", () => {
      const b = start(plain);
      b.came("2027-03-10", 80_000);
      b.goes(false);
      b.issue("2027-03-16");
      b.goes(true);
      expect(b.issue("2027-04-01")).toEqual(["Rest of the deposit", 145_000, 24_167, [], []]);
      b.back("2027-04-05", 80_000, { cameOn: "2027-03-10" });
      b.came("2027-04-10", 80_000);
      expect(b.holds("2027-04-10")).toEqual({ "VV-0001": [80_000, [["2027-04-10", 80_000]]], "VV-0002": [145_000, []] });
    });

    it("goes by the agreed payments, whatever was invoiced first", () => {
      const b = start(plain);
      b.issue("2027-03-03");
      b.issue("2027-05-28");
      b.credit(1, "mistake", "2027-05-29");
      expect(b.issue("2027-05-29")).toEqual(["Deposit", 225_000, 37_500, [], []]);
      b.came("2027-06-02", 300_000);
      expect(b.holds("2027-06-02")).toEqual({ "VV-0002": [450_000, [["2027-06-02", 75_000]]], "VV-0003": [225_000, [["2027-06-02", 225_000]]] });
    });

    it("has the invoice that is made in the place of a wrong one where that stood, before another for the same payment", () => {
      const b = start(plain);
      b.issue("2027-03-03");
      b.credit(1, "cancelled", "2027-03-05", 100_000);
      expect(b.issue("2027-03-06")).toEqual(["Rest of the deposit", 100_000, 16_667, [], []]);
      b.credit(1, "mistake", "2027-03-08");
      expect(b.issue("2027-03-08")).toEqual(["Rest of the deposit", 125_000, 20_833, [], []]);
      b.came("2027-03-20", 125_000);
      expect(b.holds("2027-03-20")).toEqual({ "VV-0002": [100_000, []], "VV-0003": [125_000, [["2027-03-20", 125_000]]] });
    });

    it("has it there also where no payments were agreed, and its money went back before it was made again", () => {
      const b = start({ ...dinnerWhole, dueOn: "2027-09-04" });
      b.came("2027-03-05", 100_000);
      b.goes(false);
      b.issue("2027-03-10");
      b.goes(true);
      expect(b.issue("2027-04-01")).toEqual([null, 680_000, 91_538, [], []]);
      b.credit(1, "mistake", "2027-04-02");
      b.back("2027-04-03", 100_000, { cameOn: "2027-03-05" });
      expect(b.issue("2027-04-04")).toEqual([null, 100_000, 13_462, [], []]);
      b.came("2027-04-10", 100_000);
      expect(b.holds("2027-04-10")).toEqual({ "VV-0002": [680_000, []], "VV-0003": [100_000, [["2027-04-10", 100_000]]] });
    });

    it("gives what a reduction sets free to the next that is not paid, at once", () => {
      const b = start(plain);
      b.came("2027-03-10", 225_000);
      b.issue("2027-03-12");
      b.issue("2027-05-28");
      b.credit(1, "reduction", "2027-05-29", 25_000);
      expect(b.holds("2027-05-29")).toEqual({ "VV-0001": [200_000, [["2027-03-10", 200_000]]], "VV-0002": [450_000, [["2027-03-10", 25_000]]] });
    });

    it("has a wrong invoice keep its place until it is made again: what comes meanwhile is put by for it", () => {
      const b = start(plain);
      b.issue("2027-03-03");
      b.issue("2027-05-28");
      b.credit(1, "mistake", "2027-06-02");
      b.came("2027-06-03", 500_000);
      expect(b.issue("2027-06-04")).toEqual(["Deposit", 225_000, 37_500, [["2027-06-03", 225_000]], [["2027-06-03", 225_000, 37_500]]]);
      expect(b.holds("2027-06-04")).toEqual({ "VV-0002": [450_000, [["2027-06-03", 275_000]]], "VV-0003": [225_000, [["2027-06-03", 225_000]]] });
    });
  });

  describe("money that is found and written down later", () => {
    it.each([["pay-a", "pay-b"], ["pay-b", "pay-a"]] as const)("pays the same invoices whichever of two payments of one day was written down first, with an invoice made between: %s, then %s", (...order) => {
      const b = start(plain);
      b.issue("2027-03-03");
      expect(b.issue("2027-03-03")).toEqual(["Second payment", 450_000, 75_000, [], []]);
      const came = (id: "pay-a" | "pay-b"): string => b.came("2027-03-05", id === "pay-a" ? 225_000 : 300_000, { id });
      came(order[0]);
      expect(b.issue("2027-03-05")).toEqual(["Balance", 225_000, 37_500, [], []]);
      came(order[1]);
      expect(b.holds("2027-03-05")).toEqual({ "VV-0001": [225_000, [["2027-03-05", 225_000]]], "VV-0002": [450_000, [["2027-03-05", 300_000]]], "VV-0003": [225_000, []] });
    });

    it("pays the deposit, and the second payment's new invoice has the money of the wrong one", () => {
      const b = start();
      b.issue("2027-03-03");
      b.came("2027-07-02", 390_000);
      // The oldest invoice is paid first, so the second has the half of it.
      expect(b.issue("2027-07-05")).toEqual(["Second payment", 390_000, 52_500, [["2027-07-02", 195_000]], [["2027-07-02", 195_000, 26_250]]]);
      b.came("2027-03-05", 195_000, { how: "cash", place: DEPOSIT });
      expect(b.holds("2027-07-10")).toEqual({ "VV-0001": [195_000, [["2027-03-05", 195_000]]], "VV-0002": [390_000, [["2027-07-02", 390_000]]] });
      b.credit(2, "mistake", "2027-07-12");
      expect(b.issue("2027-07-12")).toEqual(["Second payment", 390_000, 52_500, [["2027-07-02", 390_000]], [["2027-07-02", 390_000, 52_500]]]);
    });

    it("comes before a payment of another kind that came on the day of the one that was named and never was", () => {
      const b = start(plain);
      const slip = b.came("2027-03-05", 225_000, { how: "card" });
      b.came("2027-03-05", 225_000);
      expect(b.issue("2027-03-08")).toEqual(["Deposit", 225_000, 37_500, [["2027-03-05", 225_000]], [["2027-03-05", 225_000, 37_500]]]);
      b.neverCame(slip);
      b.came("2027-03-04", 225_000, { how: "cash" });
      // The paper names card money that nobody had. The transfer was not on it, so it is the next one's.
      expect(b.holds("2027-05-28")).toEqual({ "VV-0001": [225_000, [["2027-03-04", 225_000]]] });
      expect(b.asks("2027-05-28")).toEqual(["Second payment", 450_000, 75_000, [["2027-03-05", 225_000]], [["2027-03-05", 225_000, 37_500]]]);
    });

    it("comes before what is on an invoice since its money went back, also where that is another part of the payment that its paper named", () => {
      const b = start();
      b.came("2027-03-20", 585_000);
      b.issue("2027-03-22");
      b.issue("2027-07-05");
      b.back("2027-07-10", 390_000, { cameOn: "2027-03-20" });
      b.credit(1, "reduction", "2027-07-12", 45_000);
      expect(b.holds("2027-07-12")).toEqual({ "VV-0001": [150_000, [["2027-03-20", 150_000]]], "VV-0002": [390_000, [["2027-03-20", 45_000]]] });
      b.came("2027-03-10", 390_000);
      expect(b.holds("2027-07-15")).toEqual({ "VV-0001": [150_000, [["2027-03-20", 150_000]]], "VV-0002": [390_000, [["2027-03-10", 390_000]]] });
      expect(b.holdsLoose("2027-07-15")).toEqual([["2027-03-20", 45_000]]);
    });

    it("goes to the next invoice by its own day, and takes nothing from a paper that names other money", () => {
      const b = start(plain);
      b.came("2027-04-02", 225_000);
      b.issue("2027-04-05");
      b.came("2027-03-30", 225_000);
      expect(b.issue("2027-05-28")).toEqual(["Second payment", 450_000, 75_000, [["2027-03-30", 225_000]], [["2027-03-30", 225_000, 37_500]]]);
      b.came("2027-05-31", 225_000);
      expect(b.issue("2027-09-01")).toEqual(["Balance", 225_000, 37_500, [], []]);
      const small = start(hall);
      small.came("2027-03-19", 245_000);
      small.issue("2027-03-20");
      small.came("2027-03-10", 50_000);
      expect(small.asks("2027-06-10")).toEqual(["Second payment", 490_000, 66_667, [["2027-03-10", 50_000]], [["2027-03-10", 50_000, 6_803]]]);
    });
  });

  describe("late payments, and an event that is over", () => {
    it("asks again for what was cancelled of a paper for two payments, divided as it was, and then for the balance", () => {
      const b = start();
      b.came("2027-03-05", 195_000, { place: DEPOSIT });
      b.came("2027-07-02", 200_000);
      expect(b.issue("2027-07-10")).toEqual(["Deposit and second payment", 585_000, 78_750, [["2027-03-05", 195_000], ["2027-07-02", 200_000]], [["2027-03-05", 195_000, 26_250], ["2027-07-02", 200_000, 26_923]]]);
      b.credit(1, "cancelled", "2027-07-15", 100_000);
      b.back("2027-07-15", 100_000, { cameOn: "2027-07-02" });
      expect(b.issue("2027-07-20")).toEqual(["Rest of the second payment", 100_000, 13_462, [], []]);
      expect(b.issue("2027-09-05")).toEqual(["Balance", 195_000, 26_250, [], []]);
    });

    it("keeps the days of tax of a paper that was made after the event and is made again", () => {
      const b = start({ ...dinnerWhole, dueOn: "2027-11-01" });
      b.came("2027-09-01", 200_000);
      b.came("2027-09-25", 100_000);
      const money = [["2027-09-01", 200_000], ["2027-09-25", 100_000]];
      expect(b.issue("2027-10-10")).toEqual([null, 780_000, 105_000, money, [["2027-09-01", 200_000, 26_923], ["2027-09-18", 580_000, 78_077]]]);
      b.credit(1, "reduction", "2027-10-12", 35_000, "standard");
      b.credit(1, "mistake", "2027-10-14");
      expect(b.asks("2027-10-14")).toEqual([null, 745_000, 99_167, money, [["2027-09-01", 200_000, 26_622], ["2027-09-18", 545_000, 72_545]]]);
    });

    it("goes back to the event's day where a paper of up to 14 days after it is made again later", () => {
      const b = deposit();
      b.issue("2027-07-01");
      expect(b.issue("2027-10-01")).toEqual(["Balance", 195_000, 26_250, [], []]);
      b.credit(3, "mistake", "2027-10-05");
      expect(b.asks("2027-10-05")).toEqual(["Balance", 195_000, 26_250, [], [["2027-09-18", 195_000, 26_250]]]);
    });
  });

  describe("the everyday bookings of a venue", () => {
    const paid = (on: string, minor: number, vat: number) => [[[on, minor]], [[on, minor, vat]]];

    it("invoices three payments that come after their invoices, and then nothing", () => {
      const b = start(hall);
      expect(b.issue("2027-03-03")).toEqual(["Deposit", 245_000, 33_333, [], []]);
      b.came("2027-03-19", 245_000);
      expect(b.issue("2027-06-10")).toEqual(["Second payment", 490_000, 66_667, [], []]);
      b.came("2027-06-28", 490_000);
      expect(b.issue("2027-08-10")).toEqual(["Balance", 245_000, 33_334, [], []]);
      b.came("2027-08-12", 245_000);
      expect(b.asks("2027-08-13")).toBe("Everything in version 2 is invoiced.");
      expect(b.holds("2027-08-13")).toEqual({ "VV-0001": [245_000, [["2027-03-19", 245_000]]], "VV-0002": [490_000, [["2027-06-28", 490_000]]], "VV-0003": [245_000, [["2027-08-12", 245_000]]] });
    });

    it("invoices three payments that come before them, one that comes in two halves, and all of it at once", () => {
      const early = start(hall);
      early.came("2027-03-02", 245_000);
      expect(early.issue("2027-03-15")).toEqual(["Deposit", 245_000, 33_333, ...paid("2027-03-02", 245_000, 33_333)]);
      early.came("2027-06-01", 490_000);
      expect(early.issue("2027-06-10")).toEqual(["Second payment", 490_000, 66_667, ...paid("2027-06-01", 490_000, 66_667)]);
      early.came("2027-08-01", 245_000);
      expect(early.issue("2027-08-10")).toEqual(["Balance", 245_000, 33_334, ...paid("2027-08-01", 245_000, 33_334)]);
      const halves = start(hall);
      halves.issue("2027-03-03");
      halves.came("2027-03-19", 245_000);
      halves.came("2027-06-05", 245_000);
      expect(halves.issue("2027-06-10")).toEqual(["Second payment", 490_000, 66_667, ...paid("2027-06-05", 245_000, 33_333)]);
      halves.came("2027-06-28", 245_000);
      expect(halves.asks("2027-08-10")).toEqual(["Balance", 245_000, 33_334, [], []]);
      const once = start(hall);
      once.issue("2027-03-03");
      once.came("2027-03-04", 980_000);
      expect(once.issue("2027-03-05")).toEqual(["Second payment", 490_000, 66_667, ...paid("2027-03-04", 490_000, 66_667)]);
      expect(once.issue("2027-03-05")).toEqual(["Balance", 245_000, 33_334, ...paid("2027-03-04", 245_000, 33_334)]);
      const whole = start(hallWhole);
      whole.came("2027-03-04", 100_000);
      expect(whole.issue("2027-03-10")).toEqual([null, 980_000, 133_334, ...paid("2027-03-04", 100_000, 13_606)]);
    });

    it("makes a wrong name good, before and after the next invoice", () => {
      const b = start(hall);
      b.issue("2027-03-03");
      b.came("2027-03-19", 245_000);
      b.credit(1, "mistake", "2027-03-22");
      expect(b.issue("2027-03-22")).toEqual(["Deposit", 245_000, 33_333, ...paid("2027-03-19", 245_000, 33_333)]);
      b.came("2027-06-05", 245_000);
      b.issue("2027-06-10");
      b.came("2027-06-28", 245_000);
      b.credit(2, "mistake", "2027-07-02");
      expect(b.issue("2027-07-02")).toEqual(["Deposit", 245_000, 33_333, ...paid("2027-03-19", 245_000, 33_333)]);
      expect(b.issue("2027-08-10")).toEqual(["Balance", 245_000, 33_334, [], []]);
      // The wrong deposit was never paid; the second was, in full. The oldest is paid first until it is credited, and what that had goes with it.
      const unpaid = start(plain);
      unpaid.issue("2027-03-03");
      unpaid.issue("2027-04-10");
      unpaid.came("2027-04-11", 450_000);
      unpaid.credit(1, "mistake", "2027-04-12");
      expect(unpaid.issue("2027-04-12")).toEqual(["Deposit", 225_000, 37_500, ...paid("2027-04-11", 225_000, 37_500)]);
      expect(unpaid.asks("2027-09-01")).toEqual(["Balance", 225_000, 37_500, [], []]);
    });

    it("takes goodwill off for good, also where the name on that paper was wrong, and holds what was not given back for the next", () => {
      const b = start(hall);
      b.issue("2027-03-03");
      b.came("2027-03-19", 245_000);
      b.credit(1, "reduction", "2027-04-01", 10_000, "standard");
      expect(b.issue("2027-06-10")).toEqual(["Second payment", 490_000, 66_667, ...paid("2027-03-19", 10_000, 1_361)]);
      b.came("2027-06-28", 480_000);
      b.credit(2, "reduction", "2027-07-01", 10_000, "standard");
      b.credit(2, "mistake", "2027-07-05");
      expect(b.issue("2027-07-05")).toEqual(["Second payment", 480_000, 65_000, [["2027-03-19", 10_000], ["2027-06-28", 470_000]], [["2027-03-19", 10_000, 1_354], ["2027-06-28", 470_000, 63_646]]]);
      expect(b.issue("2027-08-10")).toEqual(["Balance", 245_000, 33_334, ...paid("2027-06-28", 10_000, 1_361)]);
      const given = start(hall);
      given.came("2027-03-19", 245_000);
      given.issue("2027-03-20");
      given.credit(1, "reduction", "2027-04-01", 10_000);
      given.back("2027-04-01", 10_000, { cameOn: "2027-03-19" });
      given.came("2027-06-20", 490_000);
      expect(given.asks("2027-06-21")).toEqual(["Second payment", 490_000, 66_667, ...paid("2027-06-20", 490_000, 66_667)]);
    });

    it("moves 180.00 from the first paper to the second, and from the second to the third", () => {
      const b = start(hall);
      b.came("2027-03-19", 245_000);
      b.issue("2027-03-20");
      b.credit(1, "reduction", "2027-07-05", 18_000);
      b.came("2027-07-20", 490_000);
      expect(b.issue("2027-07-21")).toEqual(["Second payment", 490_000, 66_667, [["2027-03-19", 18_000], ["2027-07-20", 472_000]], [["2027-03-19", 18_000, 2_449], ["2027-07-20", 472_000, 64_218]]]);
      expect(b.asks("2027-08-15")).toEqual(["Balance", 245_000, 33_334, ...paid("2027-07-20", 18_000, 2_449)]);
    });

    it("makes the last invoice again after goodwill that was given back when the event was over", () => {
      const b = start(hall);
      b.came("2027-03-19", 245_000);
      b.issue("2027-03-20");
      b.came("2027-06-20", 490_000);
      b.issue("2027-06-21");
      b.came("2027-08-14", 245_000);
      b.issue("2027-08-15");
      b.credit(3, "reduction", "2027-09-05", 100_000);
      b.back("2027-09-05", 100_000, { cameOn: "2027-08-14" });
      expect(b.asks("2027-09-06")).toBe("Everything in version 2 is invoiced.");
      b.credit(3, "mistake", "2027-09-07");
      expect(b.asks("2027-09-07")).toEqual(["Balance", 145_000, 19_728, ...paid("2027-08-14", 145_000, 19_728)]);
    });

    it.each<readonly [string, (b: Diary) => void]>([
      ["the deposit came twice and once went back", (b) => { b.issue("2027-03-03"); b.came("2027-03-19", 245_000); b.came("2027-03-20", 245_000); b.back("2027-03-22", 245_000, { cameOn: "2027-03-20" }); }],
      ["it went back to the card and came again by transfer", (b) => { b.came("2027-03-19", 245_000, { how: "card" }); b.issue("2027-03-20"); b.back("2027-04-10", 245_000, { cameOn: "2027-03-19" }); b.came("2027-04-15", 245_000); }],
      ["1,000.00 of it went back before its invoice and came again", (b) => { b.came("2027-03-19", 245_000); b.back("2027-03-25", 100_000, { cameOn: "2027-03-19" }); expect(b.issue("2027-04-01")).toEqual(["Deposit", 245_000, 33_333, ...paid("2027-03-19", 145_000, 19_728)]); b.came("2027-04-10", 100_000); }],
      ["1,000.00 of it went back after its invoice and came again", (b) => { b.came("2027-03-19", 245_000); b.issue("2027-03-20"); b.back("2027-04-05", 100_000, { cameOn: "2027-03-19" }); b.came("2027-05-10", 100_000); }],
      ["the second payment came too early, went back and came again", (b) => { b.issue("2027-03-03"); b.came("2027-03-19", 245_000); b.came("2027-04-20", 490_000); b.back("2027-04-25", 490_000, { cameOn: "2027-04-20" }); }],
      ["5,000.00 came and 2,550.00 of them went back", (b) => { b.came("2027-03-28", 500_000); b.back("2027-04-02", 255_000, { cameOn: "2027-03-28" }); expect(b.issue("2027-04-03")).toEqual(["Deposit", 245_000, 33_333, ...paid("2027-03-28", 245_000, 33_333)]); }],
    ])("has the second payment whole on the day it came, where %s", (_what, happens) => {
      const b = start(hall);
      happens(b);
      b.came("2027-06-20", 490_000);
      expect(b.asks("2027-06-21")).toEqual(["Second payment", 490_000, 66_667, ...paid("2027-06-20", 490_000, 66_667)]);
    });

    it("has what is left of it where a part of the deposit went back for good, or of the second payment on the day it came", () => {
      const b = start(hall);
      b.came("2027-03-19", 245_000);
      b.issue("2027-03-20");
      b.back("2027-04-05", 100_000, { cameOn: "2027-03-19" });
      b.came("2027-06-20", 490_000);
      expect(b.asks("2027-06-21")).toEqual(["Second payment", 490_000, 66_667, ...paid("2027-06-20", 390_000, 53_061)]);
      const same = start(hall);
      same.came("2027-03-19", 245_000);
      same.issue("2027-03-20");
      same.came("2027-06-20", 490_000);
      same.back("2027-06-20", 50_000, { cameOn: "2027-06-20" });
      expect(same.asks("2027-06-21")).toEqual(["Second payment", 490_000, 66_667, ...paid("2027-06-20", 440_000, 59_864)]);
    });

    it("makes the second, or the first, again where 900.00 went back before", () => {
      const two = (): Diary => {
        const b = start(hall);
        b.came("2027-03-19", 245_000);
        b.issue("2027-03-20");
        b.came("2027-06-20", 490_000);
        b.issue("2027-06-21");
        b.back("2027-06-22", 90_000, { cameOn: "2027-06-20" });
        return b;
      };
      const second = two();
      second.credit(2, "mistake", "2027-06-23");
      expect(second.asks("2027-06-23")).toEqual(["Second payment", 490_000, 66_667, ...paid("2027-06-20", 400_000, 54_422)]);
      const first = two();
      first.credit(1, "mistake", "2027-06-23");
      expect(first.asks("2027-06-23")).toEqual(["Deposit", 245_000, 33_333, ...paid("2027-03-19", 245_000, 33_333)]);
    });

    it("has the day on which the deposit came again, where it had gone back and the event was off for a while", () => {
      const b = start(hall);
      b.came("2027-03-10", 245_000);
      b.issue("2027-03-10");
      b.goes(false);
      b.back("2027-03-15", 245_000, { cameOn: "2027-03-10" });
      b.credit(1, "cancelled", "2027-03-15");
      expect(b.asks("2027-03-15")).toBe(NOTHING_MORE);
      b.goes(true);
      b.came("2027-04-01", 245_000);
      expect(b.issue("2027-04-02")).toEqual(["Deposit", 245_000, 33_333, ...paid("2027-04-01", 245_000, 33_333)]);
    });

    it("counts a payment, and a return, from its own day on", () => {
      const b = start(hall);
      b.came("2027-03-25", 245_000);
      b.back("2027-04-01", 245_000);
      expect(b.asks("2027-03-24")).toEqual(["Deposit", 245_000, 33_333, [], []]);
      expect(b.asks("2027-03-31")).toEqual(["Deposit", 245_000, 33_333, ...paid("2027-03-25", 245_000, 33_333)]);
      expect(b.asks("2027-04-01")).toEqual(["Deposit", 245_000, 33_333, [], []]);
    });
  });

  describe("an event that is called off", () => {
    it("keeps the deposit once, before or after its invoice, and gives the VAT of what goes back of it", () => {
      const none = start(hall);
      none.came("2027-03-19", 245_000);
      none.goes(false);
      expect(none.issue("2027-03-21")).toEqual([null, 245_000, 33_333, [["2027-03-19", 245_000]], [["2027-03-19", 245_000, 33_333]]]);
      expect(none.asks("2027-03-22")).toBe(NOTHING_MORE);
      none.goes(true);
      expect(none.issue("2027-06-10")).toEqual(["Second payment", 490_000, 66_667, [], []]);
      expect(none.issue("2027-08-10")).toEqual(["Balance", 245_000, 33_334, [], []]);
      const part = start(hall);
      part.came("2027-03-19", 245_000);
      part.goes(false);
      part.back("2027-03-25", 100_000);
      expect(part.asks("2027-03-26")).toEqual([null, 145_000, 19_728, [["2027-03-19", 145_000]], [["2027-03-19", 145_000, 19_728]]]);
      const both = start(hall);
      both.issue("2027-03-03");
      both.came("2027-03-19", 245_000);
      both.issue("2027-06-10");
      both.goes(false);
      both.credit(2, "cancelled", "2027-06-20");
      expect(both.asks("2027-06-20")).toBe(NOTHING_MORE);
      both.back("2027-07-01", 100_000);
      both.credit(1, "cancelled", "2027-07-01", 100_000);
      expect(both.asks("2027-07-02")).toBe(NOTHING_MORE);
    });

    it.each([
      ["the deposit", [["2027-06-20", 490_000]], [null, 245_000, 33_333, [["2027-03-10", 245_000]], [["2027-03-10", 245_000, 33_333]]]],
      ["1,000.00", [["2027-06-20", 490_000], ["2027-03-10", 145_000]], [null, 100_000, 13_606, [["2027-03-10", 100_000]], [["2027-03-10", 100_000, 13_606]]]],
      ["half of all that came", [["2027-06-20", 245_000]], [null, 490_000, 66_667, [["2027-03-10", 245_000], ["2027-06-20", 245_000]], [["2027-03-10", 245_000, 33_333], ["2027-06-20", 245_000, 33_334]]]],
    ] as const)("keeps %s once both its invoices are cancelled and the rest went back", (_what, back, kept) => {
      const b = start(hall);
      b.came("2027-03-10", 245_000);
      b.issue("2027-03-11");
      b.came("2027-06-20", 490_000);
      b.issue("2027-06-21");
      b.goes(false);
      b.credit(1, "cancelled", "2027-07-01");
      b.credit(2, "cancelled", "2027-07-01");
      for (const [cameOn, minor] of back) b.back("2027-07-05", minor, { cameOn });
      expect(b.asks("2027-07-06")).toEqual(kept);
    });

    it("keeps 1,500.00 of a booking that was wholly invoiced, and asks for the other 4,500.00 once it goes ahead after all", () => {
      const b = start(six);
      b.issue("2027-03-03");
      b.came("2027-03-10", 150_000);
      b.issue("2027-09-01");
      b.goes(false);
      b.credit(1, "cancelled", "2027-09-10");
      b.credit(2, "cancelled", "2027-09-10");
      expect(b.issue("2027-09-11")).toEqual([null, 150_000, 18_333, [["2027-03-10", 150_000]], [["2027-03-10", 150_000, 18_333]]]);
      expect(b.asks("2027-09-12")).toBe(NOTHING_MORE);
      b.goes(true);
      expect(b.issue("2027-09-12")).toEqual(["Balance", 450_000, 55_000, [], []]);
      expect(b.asks("2027-09-13")).toBe("Everything in version 2 is invoiced.");
    });

    it("has all of the deposit on its new paper, though 800.00 that came while it was off have one of their own", () => {
      const b = start(plain);
      b.issue("2027-03-03");
      b.came("2027-03-10", 225_000);
      b.goes(false);
      b.came("2027-03-15", 80_000);
      expect(b.issue("2027-03-16")).toEqual([null, 80_000, 13_333, [["2027-03-15", 80_000]], [["2027-03-15", 80_000, 13_333]]]);
      b.goes(true);
      b.credit(1, "mistake", "2027-03-20");
      // The 800.00 fill the deposit from the top while it is open: what is asked for is the rest of it, and of the second payment.
      const again = b.issue("2027-03-20");
      expect(again).toEqual(["Rest of the deposit", 145_000, 24_167, [["2027-03-10", 145_000]], [["2027-03-10", 145_000, 24_167]]]);
      expect(b.issue("2027-06-01")).toEqual(["Second payment", 450_000, 75_000, [["2027-03-10", 80_000]], [["2027-03-10", 80_000, 13_333]]]);
      expect(b.issue("2027-09-04")).toEqual(["Balance", 225_000, 37_500, [], []]);
    });
  });
});

/** 4,700.00: a room for 1,250.00, exempt, and food and drink for 3,450.00 with 575.00 of VAT in them. 1,410.00 at the yes (VAT 172.50), 1,880.00 by 1 July (230.00), 1,410.00 by 25 September (172.50); the event on 9 October. */
const partyQuote = quoteOf("included", [["Room", 1, 125_000, "exempt"], ["Buffet", 75, 3_640], ["Drinks", 75, 960]]);
const party = booking(partyQuote, scheduled(partyQuote, "2027-10-09", [percent(3_000), YES], [percent(4_000), { on: "date", date: "2027-07-01" }], [REST, before(14)]), "2027-10-09");
/** 3,393.99 with no payments agreed, prices before VAT: a hire for 995.00, exempt, and 2,398.99 at 20% with 399.83. */
const gala = booking(quoteOf("added", [["Dinner", 33, 4_117], ["Hire", 1, 99_500, "exempt"], ["Band", 1, 64_055]]), undefined, "2027-05-15", { dueOn: "2027-12-31" });
/** 1,934.57 at three rates: 500.00 at the yes (VAT 34.10), 677.10 by 1 June (46.18), 757.47 by 25 September (51.67). */
const reunionQuote = quoteOf("included", [["Hall", 1, 99_999, "exempt"], ["Dinner", 17, 4_321], ["Heating", 3, 6_667, "reduced"]]);
const reunion = booking(reunionQuote, scheduled(reunionQuote, "2027-10-09", [{ of: "amount", amountMinor: 50_000 }, YES], [percent(3_500), { on: "date", date: "2027-06-01" }], [REST, before(14)]), "2027-10-09");

/** Every order in which these can be done. */
const orders = <One>(of: readonly One[]): readonly (readonly One[])[] => (of.length < 2 ? [of] : of.flatMap((one, at) => orders(of.filter((_, other) => other !== at)).map((rest) => [one, ...rest])));
const nameOf = (day: string, sum: string): string => `${sum} was given back on ${day}. Say which payment it was. If it was of more than one, take that record back and write down how much of each payment went back.`;

describe.each([["with the payments that a paper named", true], ["with the day and kind that a paper prints", false]] as const)("the order of two presses decides nothing, %s", (_how, ids) => {
  const start = (from: Told = party): Diary => diary(from, ids);
  const [SECOND, BALANCE] = [["Second payment", 188_000, 23_000, [], []], ["Balance", 141_000, 17_250, [], []]];
  /** Three invoices, each made once its money had come. */
  const allPaid = (): Diary => {
    const b = start();
    b.came("2027-03-05", 141_000, { place: DEPOSIT });
    expect(b.issue("2027-03-08")).toEqual(["Deposit", 141_000, 17_250, [["2027-03-05", 141_000]], [["2027-03-05", 141_000, 17_250]]]);
    b.came("2027-07-02", 188_000);
    expect(b.issue("2027-07-05")).toEqual(["Second payment", 188_000, 23_000, [["2027-07-02", 188_000]], [["2027-07-02", 188_000, 23_000]]]);
    b.came("2027-08-20", 141_000);
    expect(b.issue("2027-08-23")).toEqual(["Balance", 141_000, 17_250, [["2027-08-20", 141_000]], [["2027-08-20", 141_000, 17_250]]]);
    return b;
  };
  /** The deposit's invoice and the second payment's, with nothing paid. */
  const twoUnpaid = (): Diary => {
    const b = start();
    b.issue("2027-03-03");
    b.issue("2027-03-04");
    return b;
  };
  const first = { "VV-0001": [141_000, [["2027-03-05", 141_000]]] }, third = { "VV-0003": [141_000, [["2027-08-20", 141_000]]] };

  describe("a payment that went back, and the credit note for it", () => {
    it.each([["on one day", "2027-09-02"], ["the credit note on a later day", "2027-09-04"], ["the credit note on an earlier day", "2027-08-30"]])("leaves the other two invoices paid, %s, whichever was written down first", (_what, day) => {
      for (const presses of orders([(b: Diary) => { b.back("2027-09-02", 188_000, { cameOn: "2027-07-02" }); }, (b: Diary) => { b.credit(2, "cancelled", day); }])) {
        const b = allPaid();
        b.goes(false);
        for (const press of presses) press(b);
        expect(b.holds("2027-09-04")).toEqual({ ...first, ...third });
        expect(b.holdsLoose("2027-09-04")).toEqual([]);
        expect(b.asks("2027-09-04")).toBe(NOTHING_MORE);
        // It goes ahead after all: of the 2,820.00 that are held none is on the new paper.
        b.goes(true);
        expect(b.issue("2027-09-08")).toEqual(SECOND);
      }
    });

    it("has nothing received on the invoice that is made again for a firm, which pays it itself", () => {
      for (const presses of orders([(b: Diary) => { b.back("2027-09-02", 188_000, { cameOn: "2027-07-02" }); }, (b: Diary) => { b.credit(2, "mistake", "2027-09-02"); }])) {
        const b = allPaid();
        for (const press of presses) press(b);
        expect(b.asks("2027-09-02")).toEqual(SECOND);
        b.issue("2027-09-08");
        expect(b.holds("2027-09-08")).toEqual({ ...first, "VV-0004": [188_000, []], ...third });
      }
    });

    it("asks which payment it was where that is not known, and then says the same", () => {
      for (const known of [{}, { place: null }]) {
        const b = allPaid();
        b.back("2027-09-02", 188_000, known);
        b.credit(2, "mistake", "2027-09-02");
        expect(b.asks("2027-09-02")).toBe(nameOf("2 September", "£1,880.00"));
        expect(() => b.holds("2027-09-02")).toThrow(nameOf("2 September", "£1,880.00"));
        b.neverWentBack("2027-09-02");
        b.back("2027-09-02", 188_000, { cameOn: "2027-07-02" });
        expect(b.asks("2027-09-02")).toEqual(SECOND);
      }
    });

    it("leaves 345.00 of VAT, where 500.00 of the room had been taken off the second payment before", () => {
      for (const presses of orders([(b: Diary) => { b.back("2027-09-02", 138_000, { cameOn: "2027-07-02" }); }, (b: Diary) => { b.credit(2, "cancelled", "2027-09-02"); }])) {
        const b = allPaid();
        b.credit(2, "reduction", "2027-08-25", 50_000, "exempt");
        b.back("2027-08-25", 50_000, { cameOn: "2027-07-02" });
        expect(b.holds("2027-08-25")).toEqual({ ...first, "VV-0002": [138_000, [["2027-07-02", 138_000]]], ...third });
        b.goes(false);
        for (const press of presses) press(b);
        // The deposit's 172.50 and the balance's.
        expect(b.holds("2027-09-02")).toEqual({ ...first, ...third });
        expect(b.asks("2027-09-02")).toBe(NOTHING_MORE);
      }
    });

    it("leaves the deposit paid by a payment that came twice over, where that went back but for the deposit's sum and the balance was cancelled", () => {
      const twice = (b: Diary, on: string): void => { b.back(on, 141_000, { cameOn: "2027-08-20" }); }, deposits = (b: Diary, on: string): void => { b.back(on, 141_000, { cameOn: "2027-03-05" }); };
      for (const order of orders([twice, deposits, (b: Diary, on: string) => { b.credit(3, "cancelled", on); }])) for (const days of [["2027-09-02", "2027-09-02", "2027-09-02"], ["2027-09-02", "2027-09-03", "2027-09-04"]]) {
        const b = start();
        b.came("2027-03-05", 141_000, { place: DEPOSIT });
        b.issue("2027-03-08");
        b.came("2027-07-02", 188_000);
        b.issue("2027-07-05");
        b.came("2027-08-20", 282_000);
        b.issue("2027-08-23");
        b.goes(false);
        for (const [at, press] of order.entries()) press(b, days[at] ?? "");
        // 3,290.00 are held, and two invoices for that much stand.
        expect(b.holds("2027-09-04")).toEqual({ "VV-0001": [141_000, [["2027-08-20", 141_000]]], "VV-0002": [188_000, [["2027-07-02", 188_000]]] });
        expect(b.asks("2027-09-04")).toBe(NOTHING_MORE);
        b.goes(true);
        expect(b.issue("2027-09-08")).toEqual(["Balance", 141_000, 17_250, [], []]);
      }
    });

    it("has what was cancelled of an invoice on that invoice again, and there once, where the rest of it went back", () => {
      const b = start();
      b.came("2027-03-05", 100_000);
      b.came("2027-03-06", 50_000);
      b.issue("2027-03-08");
      b.back("2027-03-10", 9_000, { cameOn: "2027-03-06" });
      b.credit(1, "cancelled", "2027-03-12", 41_000);
      expect(b.holds("2027-03-12")).toEqual({ "VV-0001": [100_000, [["2027-03-05", 100_000]]] });
      b.back("2027-03-14", 100_000, { cameOn: "2027-03-05" });
      // 410.00 are held.
      expect(b.holds("2027-03-14")).toEqual({ "VV-0001": [100_000, [["2027-03-06", 41_000]]] });
      expect(b.holdsLoose("2027-03-14")).toEqual([]);
    });

    it("has a return off what was cancelled the day after, and not off what was called wrong that day, whichever of the two credit notes stands first", () => {
      for (const again of [false, true]) {
        for (const wrongFirst of [false, true]) {
          const b = start();
          b.issue("2027-03-01");
          b.issue("2027-03-01");
          // The same with a deposit invoice that had a wrong name before anything came: its number is behind the second payment's then.
          if (again) { b.credit(1, "mistake", "2027-03-01"); b.issue("2027-03-01"); }
          const deposit = again ? 3 : 1;
          b.came("2027-03-05", 188_000);
          b.back("2027-04-01", 20_000);
          if (wrongFirst) b.credit(2, "mistake", "2027-04-02");
          b.credit(deposit, "cancelled", "2027-04-02", 20_000);
          if (!wrongFirst) b.credit(2, "mistake", "2027-04-02");
          expect(b.holds("2027-04-02")).toEqual({ [`VV-000${String(deposit)}`]: [121_000, [["2027-03-05", 121_000]]] });
          // The 470.00 that are left over are for the second payment, whose invoice is to be made again.
          expect(b.holdsLoose("2027-04-02")).toEqual([["2027-03-05", 47_000]]);
          expect(b.asks("2027-04-02")).toEqual(["Rest of the deposit", 20_000, 2_447, [], []]);
        }
      }
    });

    it("has the same for the part of it that is to be made again, so that later money is not for that", () => {
      for (const wrongFirst of [false, true]) {
        const b = start();
        b.issue("2027-03-01");
        b.issue("2027-03-01");
        b.came("2027-03-05", 100_000);
        b.came("2027-03-06", 41_000);
        if (wrongFirst) b.credit(1, "mistake", "2027-04-01", 100_000);
        b.credit(1, "cancelled", "2027-04-01", 41_000);
        if (!wrongFirst) b.credit(1, "mistake", "2027-04-01", 100_000);
        b.back("2027-04-01", 41_000, { cameOn: "2027-03-05" });
        b.came("2027-05-01", 60_000);
        expect(b.holds("2027-05-01")).toEqual({ "VV-0002": [188_000, [["2027-05-01", 60_000]]] });
        const [rest, days] = [[["2027-03-05", 59_000], ["2027-03-06", 41_000]], [["2027-03-05", 59_000, 7_218], ["2027-03-06", 41_000, 5_016]]];
        expect(b.asks("2027-05-01")).toEqual(["Deposit", 141_000, 17_250, rest, days]);
      }
    });

    it("leaves loose what had paid the cancelled deposit for a few days, and it was never paid for that", () => {
      for (const [returned, cancelled] of [["2027-08-01", "2027-08-05"], ["2027-08-05", "2027-08-01"], ["2027-08-05", "2027-08-05"]] as const) {
        const b = start();
        b.came("2027-03-05", 141_000, { place: DEPOSIT });
        b.issue("2027-03-05");
        b.credit(1, "reduction", "2027-03-10", 37_500, "exempt");
        b.back("2027-03-10", 37_500, { place: DEPOSIT });
        // All the rest at once: 1,880.00 for the second payment, and 1,410.00 for a balance that has no invoice yet.
        b.came("2027-07-02", 329_000);
        b.issue("2027-07-03");
        b.back(returned, 103_500, { place: DEPOSIT });
        b.credit(1, "cancelled", cancelled);
        b.goes(false);
        expect(b.holds("2027-08-05")).toEqual({ "VV-0002": [188_000, [["2027-07-02", 188_000]]] });
        // By the weight of what is open: 2,070.00 at 20% and 375.00 without VAT. By the deposit's own rate for a part of it 218.38 would be VAT.
        expect(b.asks("2027-08-05")).toEqual([null, 141_000, 19_896, [["2027-07-02", 141_000]], [["2027-07-02", 141_000, 19_896]]]);
      }
    });

    it("has the same money on a deposit invoice that is made again for a wrong name, though what had filled its gap was loose once", () => {
      const b = start();
      b.came("2027-03-05", 141_000, { place: DEPOSIT });
      b.issue("2027-03-05");
      b.came("2027-06-20", 150_000);
      b.back("2027-07-01", 141_000, { place: DEPOSIT });
      expect(b.issue("2027-07-03")).toEqual(["Second payment", 188_000, 23_000, [["2027-06-20", 9_000]], [["2027-06-20", 9_000, 1_101]]]);
      expect(b.holds("2027-07-03")).toEqual({ "VV-0001": [141_000, [["2027-06-20", 141_000]]], "VV-0002": [188_000, [["2027-06-20", 9_000]]] });
      b.credit(1, "mistake", "2027-07-05");
      expect(b.issue("2027-07-05")).toEqual(["Deposit", 141_000, 17_250, [["2027-06-20", 141_000]], [["2027-06-20", 141_000, 17_250]]]);
      expect(b.holds("2027-07-05")).toEqual({ "VV-0003": [141_000, [["2027-06-20", 141_000]]], "VV-0002": [188_000, [["2027-06-20", 9_000]]] });
    });

    it("sets that money free for the invoice that waits once the deposit is cancelled, whether or not its name was wrong before", () => {
      for (const wrongName of [false, true]) {
        const b = start();
        b.came("2027-03-05", 141_000, { place: DEPOSIT });
        b.issue("2027-03-05");
        b.came("2027-06-20", 150_000);
        b.back("2027-07-01", 141_000, { place: DEPOSIT });
        b.issue("2027-07-03");
        if (wrongName) { b.credit(1, "mistake", "2027-07-05"); b.issue("2027-07-05"); }
        b.credit(wrongName ? 3 : 1, "cancelled", "2027-08-01");
        expect(b.holds("2027-08-01")).toEqual({ "VV-0002": [188_000, [["2027-06-20", 150_000]]] });
        expect(b.asks("2027-08-01")).toEqual(["Deposit", 141_000, 17_250, [], []]);
      }
    });

    it("finds the money of a cancelled one again also where later money made good a part of what went back", () => {
      const b = start();
      b.came("2027-03-05", 300_000);
      b.issue("2027-03-05");
      b.issue("2027-07-03");
      b.back("2027-07-10", 141_000, { cameOn: "2027-03-05" });
      b.came("2027-07-12", 150_000);
      b.credit(1, "cancelled", "2027-07-14");
      expect(b.holds("2027-07-14")).toEqual({ "VV-0002": [188_000, [["2027-03-05", 38_000], ["2027-07-12", 150_000]]] });
      expect(b.holdsLoose("2027-07-14")).toEqual([["2027-03-05", 121_000]]);
    });

    it("is taken again as one, though it was off two invoices: the deposit that was made again is paid once the second payment is cancelled", () => {
      const b = start(plain);
      for (let n = 0; n < 3; n += 1) b.issue("2027-03-03");
      b.came("2027-03-04", 800_000);
      b.back("2027-04-01", 300_000);
      expect(b.holds("2027-04-01")).toEqual({ "VV-0001": [225_000, [["2027-03-04", 225_000]]], "VV-0002": [450_000, [["2027-03-04", 275_000]]], "VV-0003": [225_000, []] });
      b.credit(1, "mistake", "2027-04-05");
      expect(b.issue("2027-04-05")).toEqual(["Deposit", 225_000, 37_500, [], []]);
      b.credit(2, "cancelled", "2027-04-09");
      expect(b.holds("2027-04-09")).toEqual({ "VV-0004": [225_000, [["2027-03-04", 225_000]]], "VV-0003": [225_000, [["2027-03-04", 125_000]]] });
      expect(b.asks("2027-04-09")).toEqual(["Second payment", 450_000, 75_000, [["2027-03-04", 150_000]], [["2027-03-04", 150_000, 25_000]]]);
    });

    it("is made good first with what a credit note took off the same invoice, and then with loose money", () => {
      const b = start(plain);
      b.came("2027-03-05", 100_000);
      b.came("2027-03-06", 125_000);
      b.issue("2027-03-08");
      b.credit(1, "cancelled", "2027-03-10", 50_000);
      b.came("2027-04-07", 80_000);
      b.back("2027-04-20", 100_000, { cameOn: "2027-03-05" });
      expect(b.holds("2027-04-20")).toEqual({ "VV-0001": [175_000, [["2027-03-06", 125_000], ["2027-04-07", 50_000]]] });
      expect(b.asks("2027-04-20")).toEqual(["Rest of the deposit", 50_000, 8_333, [["2027-04-07", 30_000]], [["2027-04-07", 30_000, 5_000]]]);
    });

    it("is not made good with the money of a wrong invoice, though some of that payment had gone back as well", () => {
      const b = start(plain);
      b.issue("2027-03-03");
      b.issue("2027-03-03");
      b.came("2027-03-05", 250_000);
      b.back("2027-03-06", 25_000, { cameOn: "2027-03-05" });
      b.came("2027-03-08", 450_000);
      b.credit(1, "mistake", "2027-03-09");
      b.back("2027-03-10", 100_000, { cameOn: "2027-03-08" });
      expect(b.holds("2027-03-10")).toEqual({ "VV-0002": [450_000, [["2027-03-08", 350_000]]] });
      expect(b.asks("2027-03-10")).toEqual(["Deposit", 225_000, 37_500, [["2027-03-05", 225_000]], [["2027-03-05", 225_000, 37_500]]]);
    });

    it("is open until its own credit note, though loose money had made it good and more came since: then all of that is for the second payment", () => {
      const b = start(plain);
      b.came("2027-03-05", 225_000);
      b.issue("2027-03-08");
      b.came("2027-05-20", 450_000);
      b.back("2027-05-25", 225_000, { cameOn: "2027-03-05" });
      b.came("2027-05-28", 50_000);
      expect(b.issue("2027-06-03").slice(0, 4)).toEqual(["Second payment", 450_000, 75_000, [["2027-05-20", 225_000], ["2027-05-28", 50_000]]]);
      b.credit(1, "cancelled", "2027-06-05");
      expect(b.holds("2027-06-05")).toEqual({ "VV-0002": [450_000, [["2027-05-20", 400_000], ["2027-05-28", 50_000]]] });
      expect(b.asks("2027-06-05")).toEqual(["Deposit", 225_000, 37_500, [["2027-05-20", 50_000]], [["2027-05-20", 50_000, 8_333]]]);
    });

    it("sets free what had made it good, and not what is left of the deposit's own money", () => {
      const b = start(plain);
      b.came("2027-03-05", 225_000);
      b.issue("2027-03-08");
      b.came("2027-05-20", 450_000);
      b.back("2027-05-25", 100_000, { cameOn: "2027-03-05" });
      expect(b.issue("2027-06-03").slice(0, 4)).toEqual(["Second payment", 450_000, 75_000, [["2027-05-20", 350_000]]]);
      b.credit(1, "cancelled", "2027-06-05");
      expect(b.holds("2027-06-05")).toEqual({ "VV-0002": [450_000, [["2027-05-20", 450_000]]] });
      expect(b.asks("2027-06-05")).toEqual(["Deposit", 225_000, 37_500, [["2027-03-05", 125_000]], [["2027-03-05", 125_000, 20_833]]]);
    });

    it("leaves the invoice the first of two payments that had made it good, once a part of it is cancelled", () => {
      const b = start(plain);
      b.came("2027-03-05", 225_000);
      b.issue("2027-03-08");
      b.came("2027-04-01", 125_000);
      b.came("2027-04-06", 100_000);
      b.back("2027-04-20", 225_000, { cameOn: "2027-03-05" });
      b.credit(1, "cancelled", "2027-04-22", 50_000);
      expect(b.holds("2027-04-22")).toEqual({ "VV-0001": [175_000, [["2027-04-01", 125_000], ["2027-04-06", 50_000]]] });
      expect(b.asks("2027-04-22")).toEqual(["Rest of the deposit", 50_000, 8_333, [["2027-04-06", 50_000]], [["2027-04-06", 50_000, 8_333]]]);
    });

    it("is made good with money that is on none before what is put by for a cancelled invoice", () => {
      const b = start(plain);
      b.issue("2027-03-03");
      b.issue("2027-03-03");
      b.came("2027-03-04", 225_000);
      b.came("2027-03-05", 450_000);
      b.back("2027-03-06", 90_000, { cameOn: "2027-03-05" });
      b.credit(2, "cancelled", "2027-03-08");
      b.came("2027-03-10", 120_000);
      b.back("2027-03-12", 60_000, { cameOn: "2027-03-04" });
      expect(b.holds("2027-03-12")).toEqual({ "VV-0001": [225_000, [["2027-03-04", 165_000], ["2027-03-10", 60_000]]] });
      expect(b.asks("2027-03-12")).toEqual(["Second payment", 450_000, 75_000, [["2027-03-05", 360_000], ["2027-03-10", 60_000]], [["2027-03-05", 360_000, 60_000], ["2027-03-10", 60_000, 10_000]]]);
    });

    it("is taken again before an older one, where loose money had made good the most of both", () => {
      const b = start(plain);
      b.issue("2027-03-03");
      b.issue("2027-03-03");
      b.came("2027-03-05", 325_000);
      b.came("2027-03-06", 350_000);
      b.came("2027-03-07", 150_000);
      b.back("2027-04-01", 100_000, { cameOn: "2027-03-06" });
      b.back("2027-04-02", 100_000, { cameOn: "2027-03-05" });
      expect(b.holds("2027-04-02")).toEqual({ "VV-0001": [225_000, [["2027-03-05", 225_000]]], "VV-0002": [450_000, [["2027-03-06", 250_000], ["2027-03-07", 150_000]]] });
      b.credit(1, "mistake", "2027-04-05");
      // The 500.00 that VV-0002 lacks are of the later return, whose payment is put by for the wrong one as well: they come off that.
      expect(b.holds("2027-04-05")).toEqual({ "VV-0002": [450_000, [["2027-03-05", 50_000], ["2027-03-06", 250_000], ["2027-03-07", 150_000]]] });
      expect(b.asks("2027-04-05")).toEqual(["Deposit", 225_000, 37_500, [["2027-03-05", 175_000]], [["2027-03-05", 175_000, 29_167]]]);
    });

    it("is taken again once: the next credit note leaves what is kept of the dinners and of the hall as it is", () => {
      const b = start({ ...dinnerWhole, dueOn: "2027-09-01" });
      b.came("2027-03-13", 100_000);
      expect(b.issue("2027-03-13").slice(0, 2)).toEqual([null, 780_000]);
      b.came("2027-03-14", 650_000);
      b.back("2027-03-25", 20_000, { cameOn: "2027-03-13" });
      b.credit(1, "cancelled", "2027-04-02", 150_000, "exempt");
      expect(b.holds("2027-04-02")).toEqual({ "VV-0001": [630_000, [["2027-03-13", 80_000], ["2027-03-14", 550_000]]] });
      b.credit(1, "cancelled", "2027-04-14");
      b.goes(false);
      // All of the dinners, 6,300.00, and 1,000.00 of the hall.
      expect(b.asks("2027-04-15")).toEqual([null, 730_000, 105_000, [["2027-03-13", 80_000], ["2027-03-14", 650_000]], [["2027-03-13", 80_000, 13_333], ["2027-03-14", 650_000, 91_667]]]);
    });

    it("has two reductions of one day leave each invoice its own first money, whichever has the lower number", () => {
      for (const wrongName of [false, true]) {
        const b = start();
        b.came("2027-03-05", 150_000);
        b.issue("2027-03-05");
        b.issue("2027-07-03");
        b.came("2027-07-05", 170_000);
        if (wrongName) { b.credit(1, "mistake", "2027-07-20"); b.issue("2027-07-20"); }
        b.credit(wrongName ? 3 : 1, "reduction", "2027-08-01", 37_500);
        b.credit(2, "reduction", "2027-08-01", 60_000);
        expect(b.holds("2027-08-01")["VV-0002"]).toEqual([128_000, [["2027-03-05", 9_000], ["2027-07-05", 119_000]]]);
        expect(b.holdsLoose("2027-08-01")).toEqual([["2027-03-05", 37_500], ["2027-07-05", 51_000]]);
      }
    });

    it("gives what was paid anew for a deposit that had gone back the deposit's rates, once that is cancelled", () => {
      const b = start();
      b.came("2027-03-05", 141_000, { place: DEPOSIT });
      b.issue("2027-03-05");
      b.credit(1, "reduction", "2027-03-06", 37_500, "exempt");
      b.back("2027-03-06", 37_500, { cameOn: "2027-03-05" });
      b.back("2027-03-10", 103_500, { cameOn: "2027-03-05" });
      b.came("2027-03-12", 103_500, { place: DEPOSIT });
      b.credit(1, "cancelled", "2027-04-01");
      b.goes(false);
      expect(b.asks("2027-04-01")).toEqual([null, 103_500, 17_250, [["2027-03-12", 103_500]], [["2027-03-12", 103_500, 17_250]]]);
    });

    it("does not pay an invoice that was never paid out of what is put by for a cancelled one", () => {
      const b = start();
      b.came("2027-03-05", 200_000);
      b.issue("2027-03-08");
      b.issue("2027-03-08");
      b.goes(false);
      b.credit(1, "cancelled", "2027-04-01");
      b.back("2027-04-01", 30_000, { cameOn: "2027-03-05" });
      const same = (day: string): void => {
        expect(b.holds(day)).toEqual({ "VV-0002": [188_000, [["2027-03-05", 59_000]]] });
        expect(b.holdsLoose(day)).toEqual([["2027-03-05", 111_000]]);
        expect(b.asks(day)).toBe("Invoice VV-0002 is paid only in part. Credit the rest if it is no longer to be paid.");
      };
      same("2027-04-01");
      // Nor where a little came for it and went back.
      b.came("2027-04-02", 10_000);
      b.back("2027-04-03", 10_000, { cameOn: "2027-04-02" });
      same("2027-04-03");
    });

    it("asks for the credit of the invoice whose money went back, where the newest was credited for it, and then has a paper for what is kept", () => {
      const b = allPaid();
      b.goes(false);
      b.back("2027-09-02", 188_000, { cameOn: "2027-07-02" });
      b.credit(3, "cancelled", "2027-09-02");
      b.credit(2, "cancelled", "2027-09-02", 47_000);
      expect(b.asks("2027-09-02")).toBe("Invoice VV-0002 is not paid. Credit it if it is no longer to be paid.");
      b.credit(2, "cancelled", "2027-09-02");
      expect(b.issue("2027-09-02")).toEqual([null, 141_000, 17_250, [["2027-08-20", 141_000]], [["2027-08-20", 141_000, 17_250]]]);
      expect(b.asks("2027-09-02")).toBe(NOTHING_MORE);
    });

    it("leaves two invoices paid by one transfer as they are paid, where one of them is cancelled and its money went back", () => {
      const back = (b: Diary): void => { b.back("2027-09-02", 188_000, { cameOn: "2027-07-02" }); };
      for (const day of ["2027-09-01", "2027-09-02", "2027-09-03"]) for (const presses of orders([back, (b: Diary) => { b.credit(2, "cancelled", day); }])) {
        const b = start();
        b.came("2027-03-05", 141_000, { place: DEPOSIT });
        b.issue("2027-03-08");
        b.came("2027-07-02", 329_000);
        b.issue("2027-07-05");
        expect(b.issue("2027-07-05")).toEqual(["Balance", 141_000, 17_250, [["2027-07-02", 141_000]], [["2027-07-02", 141_000, 17_250]]]);
        b.goes(false);
        for (const press of presses) press(b);
        expect(b.holds("2027-09-03")).toEqual({ ...first, "VV-0003": [141_000, [["2027-07-02", 141_000]]] });
        expect(b.asks("2027-09-03")).toBe(NOTHING_MORE);
      }
    });

    it("leaves the same invoice paid whether two payments went back in one transfer or in two", () => {
      // The two that had paid the deposit and the second payment go back. One for the deposit, on no invoice so far, is left: it pays the first in the line.
      const first = (b: Diary): void => { b.back("2027-08-20", 141_000, { cameOn: "2027-03-05" }); }, second = (b: Diary): void => { b.back("2027-08-20", 188_000, { cameOn: "2027-07-02" }); };
      const transfers: readonly ((b: Diary) => void)[] = [(b) => { b.back("2027-08-20", 329_000, { place: null }); }, ...orders([first, second]).map((rows) => (b: Diary) => { for (const row of rows) row(b); })];
      for (const back of transfers) {
        const b = start();
        b.came("2027-03-05", 141_000);
        b.issue("2027-03-08");
        b.came("2027-07-02", 188_000);
        b.issue("2027-07-05");
        b.came("2027-08-02", 141_000, { place: DEPOSIT });
        back(b);
        expect(b.holds("2027-08-21")).toEqual({ "VV-0001": [141_000, [["2027-08-02", 141_000]]], "VV-0002": [188_000, []] });
      }
    });

    it("leaves the second payment paid, where one transfer had paid two and the deposit's part went back for a new invoice", () => {
      for (const day of ["2027-04-01", "2027-04-02", "2027-04-03"]) {
        const b = start();
        b.came("2027-03-05", 329_000);
        b.issue("2027-03-08");
        b.issue("2027-03-08");
        b.back("2027-04-02", 141_000, { cameOn: "2027-03-05" });
        b.credit(1, "mistake", day);
        // 1,880.00 are held, and that is what the second payment's paper says it has.
        expect(b.issue("2027-04-03")).toEqual(["Deposit", 141_000, 17_250, [], []]);
        expect(b.holds("2027-04-03")).toEqual({ "VV-0003": [141_000, []], "VV-0002": [188_000, [["2027-03-05", 188_000]]] });
      }
    });

    it("leaves the second payment paid also where another payment had gone back before, and was made again", () => {
      const b = start();
      b.came("2027-03-05", 329_000);
      b.issue("2027-03-08");
      b.issue("2027-03-08");
      b.back("2027-03-10", 329_000, { cameOn: "2027-03-05" });
      b.came("2027-03-12", 329_000);
      b.goes(false);
      b.back("2027-04-01", 141_000, { cameOn: "2027-03-12" });
      b.credit(1, "cancelled", "2027-04-02");
      expect(b.holds("2027-04-02")).toEqual({ "VV-0002": [188_000, [["2027-03-12", 188_000]]] });
      expect(b.asks("2027-04-02")).toBe(NOTHING_MORE);
    });

    it("leaves for the second payment what came off the deposit's price, where the rest of the deposit was cancelled and given back, whichever day that was", () => {
      for (const day of ["2027-04-01", "2027-04-05", "2027-04-06"]) {
        const b = start();
        b.came("2027-03-05", 200_000);
        b.issue("2027-03-08");
        b.issue("2027-03-08");
        b.back(day, 100_000, { cameOn: "2027-03-05" });
        b.credit(1, "reduction", "2027-04-05", 41_000);
        b.credit(1, "cancelled", "2027-04-05");
        expect(b.holds("2027-04-06")).toEqual({ "VV-0002": [188_000, [["2027-03-05", 100_000]]] });
        expect(b.holdsLoose("2027-04-06")).toEqual([]);
      }
    });

    it("comes off the invoice that was credited for it, and not off another that the same payment is on", () => {
      const keptTwice = (): Diary => {
        const b = start();
        b.goes(false);
        b.came("2027-03-05", 100_000);
        expect(b.issue("2027-03-08")[1]).toBe(100_000);
        b.credit(1, "cancelled", "2027-04-01", 10_000);
        b.came("2027-04-02", 50_000);
        expect(b.issue("2027-04-02")[3]).toEqual([["2027-03-05", 10_000], ["2027-04-02", 50_000]]);
        b.credit(1, "mistake", "2027-04-05");
        b.came("2027-04-08", 30_000);
        expect(b.issue("2027-04-08")[3]).toEqual([["2027-03-05", 90_000], ["2027-04-08", 30_000]]);
        return b;
      };
      for (const because of ["cancelled", "mistake"] as const) for (const presses of orders([(b: Diary) => { b.back("2027-04-10", 90_000, { cameOn: "2027-03-05" }); }, (b: Diary) => { b.credit(3, because, "2027-04-10", 90_000); }])) {
        const b = keptTwice();
        for (const press of presses) press(b);
        expect(b.holds("2027-04-10")).toEqual({ "VV-0003": [30_000, [["2027-04-08", 30_000]]], "VV-0002": [60_000, [["2027-03-05", 10_000], ["2027-04-02", 50_000]]] });
        expect(b.asks("2027-04-10")).toBe(NOTHING_MORE);
      }
    });

    it("is settled once its credit note has covered it: another return and another credit note leave it where it was", () => {
      for (const [note, back] of [["2027-04-01", "2027-04-01"], ["2027-04-01", "2027-04-02"], ["2027-04-02", "2027-04-01"]] as const) for (const because of ["cancelled", "mistake"] as const) {
        const b = start();
        b.came("2027-03-05", 300_000);
        b.issue("2027-03-08");
        b.came("2027-03-03", 29_000);
        b.issue("2027-03-08");
        b.back(back, 10_000, { cameOn: "2027-03-05" });
        b.credit(1, "mistake", note, 10_000);
        b.back("2027-04-05", 29_000, { cameOn: "2027-03-03" });
        b.credit(2, because, "2027-04-05", 29_000);
        expect(b.holds("2027-04-05")).toEqual({ "VV-0001": [131_000, [["2027-03-05", 131_000]]], "VV-0002": [159_000, [["2027-03-05", 159_000]]] });
        expect(b.holdsLoose("2027-04-05")).toEqual([]);
      }
    });

    it("says of no invoice that it is unpaid where three, four or five were paid and one of them was credited with its money", () => {
      for (const parts of [3, 4, 5]) for (let which = 1; which <= parts; which += 1) for (const because of ["cancelled", "mistake"] as const) for (const backFirst of [true, false]) {
        const terms = Array.from({ length: parts }, (_, at) => [at === parts - 1 ? REST : percent(1_300 + 170 * at), at === 0 ? YES : before(200 - 40 * at)] as const);
        const b = start(booking(partyQuote, scheduled(partyQuote, "2027-11-20", ...terms), "2027-11-20"));
        const asked: number[] = [];
        for (let at = 0; at < parts; at += 1) {
          const its = b.asks(`2027-0${String(3 + at)}-10`);
          if (typeof its === "string") throw new Error(its);
          asked.push(its[1]);
          b.came(`2027-0${String(3 + at)}-10`, its[1], at === 0 ? { place: DEPOSIT } : {});
          b.issue(`2027-0${String(3 + at)}-12`);
        }
        if (because === "cancelled") b.goes(false);
        const presses = [(): void => { b.back("2027-08-10", asked[which - 1] ?? 0, { cameOn: `2027-0${String(2 + which)}-10` }); }, (): void => { b.credit(which, because, "2027-08-10"); }];
        for (const press of backFirst ? presses : presses.reverse()) press();
        expect(Object.values(b.holds("2027-08-10")).map(([toPay, money]) => toPay - money.reduce((sum, [, minor]) => sum + minor, 0))).toEqual(Array.from({ length: parts - 1 }, () => 0));
        expect(b.holdsLoose("2027-08-10")).toEqual([]);
        if (because === "cancelled") expect(b.asks("2027-08-10")).toBe(NOTHING_MORE);
        else expect(b.asks("2027-08-10")).toMatchObject([expect.any(String), asked[which - 1], expect.any(Number), [], []]);
      }
    });
  });

  describe("money that comes for an invoice while that is made again", () => {
    const [credit, pays, again] = [(b: Diary) => { b.credit(1, "mistake", "2027-03-06"); }, (b: Diary) => { b.came("2027-03-06", 141_000, { place: DEPOSIT }); }, (b: Diary) => { b.issue("2027-03-06"); }];

    it("is on the new one, whether it came before, between or after", () => {
      for (const presses of [[pays, credit, again], [credit, pays, again], [credit, again, pays]]) {
        const b = twoUnpaid();
        for (const press of presses) press(b);
        expect(b.holds("2027-03-06")).toEqual({ "VV-0003": [141_000, [["2027-03-06", 141_000]]], "VV-0002": [188_000, []] });
      }
      const b = twoUnpaid();
      credit(b);
      b.came("2027-03-07", 141_000, { place: DEPOSIT });
      expect(b.issue("2027-03-08")).toEqual(["Deposit", 141_000, 17_250, [["2027-03-07", 141_000]], [["2027-03-07", 141_000, 17_250]]]);
      // Off, and the second payment's is cancelled: the deposit is paid and stands.
      b.goes(false);
      b.credit(2, "cancelled", "2027-04-01");
      expect(b.holds("2027-04-01")).toEqual({ "VV-0003": [141_000, [["2027-03-07", 141_000]]] });
      expect(b.asks("2027-04-01")).toBe(NOTHING_MORE);
    });

    it("is on the deposit's new one also where the second payment's was wrong too", () => {
      for (const presses of orders([credit, pays, (b: Diary) => { b.credit(2, "mistake", "2027-03-06"); }])) {
        const b = twoUnpaid();
        for (const press of presses) press(b);
        expect(b.holdsLoose("2027-03-06")).toEqual([["2027-03-06", 141_000]]);
        expect(b.issue("2027-03-06")).toEqual(["Deposit", 141_000, 17_250, [["2027-03-06", 141_000]], []]);
        expect(b.asks("2027-03-06")).toEqual(SECOND);
      }
    });

    it("keeps the deposit's 172.50 of VAT, where 500.00 of the room had been taken off the second payment", () => {
      for (const presses of orders([credit, pays])) {
        const b = twoUnpaid();
        b.credit(2, "reduction", "2027-03-05", 50_000, "exempt");
        for (const press of presses) press(b);
        expect(b.issue("2027-03-06")).toEqual(["Deposit", 141_000, 17_250, [["2027-03-06", 141_000]], []]);
        b.goes(false);
        b.credit(2, "cancelled", "2027-04-01");
        expect(b.asks("2027-04-01")).toBe(NOTHING_MORE);
      }
    });

    it("waits for a wrong invoice before it pays the one that was made after it for the same payment", () => {
      const b = start(plain);
      b.issue("2027-03-03");
      b.credit(1, "cancelled", "2027-03-10", 100_000);
      expect(b.issue("2027-03-10")).toEqual(["Rest of the deposit", 100_000, 16_667, [], []]);
      b.credit(1, "mistake", "2027-03-12");
      b.came("2027-03-15", 125_000);
      expect(b.holds("2027-03-15")).toEqual({ "VV-0002": [100_000, []] });
      expect(b.asks("2027-03-16")).toEqual(["Rest of the deposit", 125_000, 20_833, [["2027-03-15", 125_000]], [["2027-03-15", 125_000, 20_833]]]);
    });

    it("waits for the wrong part of an invoice for two payments as well, which is the last of them", () => {
      const b = start(plain);
      expect(b.issue("2027-06-03")).toEqual(["Deposit and second payment", 675_000, 112_500, [], []]);
      b.credit(1, "cancelled", "2027-06-04", 100_000);
      expect(b.issue("2027-06-04")).toEqual(["Rest of the second payment", 100_000, 16_667, [], []]);
      b.credit(1, "mistake", "2027-06-05", 100_000);
      b.came("2027-06-06", 600_000);
      expect(b.holds("2027-06-06")).toEqual({ "VV-0001": [475_000, [["2027-06-06", 475_000]]], "VV-0002": [100_000, [["2027-06-06", 25_000]]] });
      expect(b.asks("2027-06-07")).toEqual(["Rest of the second payment", 100_000, 16_667, [["2027-06-06", 100_000]], [["2027-06-06", 100_000, 16_667]]]);
    });

    it.each([
      ["leaves a cancelled invoice what was put by for it", "cancelled", [["2027-03-10", 450_000, 75_000]]],
      ["is the first money of a wrong one, as it would be if that stood", "mistake", [["2027-03-05", 50_000, 8_333], ["2027-03-10", 400_000, 66_667]]],
    ] as const)("%s, where it is found late and is older", (_what, because, days) => {
      const b = start(plain);
      b.issue("2027-03-03");
      b.issue("2027-03-03");
      b.came("2027-03-08", 225_000);
      b.came("2027-03-10", 450_000);
      b.credit(1, "cancelled", "2027-03-12");
      b.credit(2, because, "2027-03-12");
      expect(b.issue("2027-03-13").slice(0, 4)).toEqual(["Deposit", 225_000, 37_500, [["2027-03-08", 225_000]]]);
      b.came("2027-03-05", 50_000);
      expect(b.asks("2027-03-15")).toEqual(["Second payment", 450_000, 75_000, days.map(([on, minor]) => [on, minor]), days]);
    });

    it("waits for nobody once the invoice was cancelled: it pays the next one that stands", () => {
      const b = twoUnpaid();
      b.credit(1, "cancelled", "2027-03-06");
      b.came("2027-03-06", 141_000, { place: DEPOSIT });
      expect(b.holds("2027-03-06")).toEqual({ "VV-0002": [188_000, [["2027-03-06", 141_000]]] });
    });
  });

  describe("two credit notes and what is kept", () => {
    /** One transfer pays the deposit and the second payment. The deposit's room, 375.00 without VAT, is taken off and given back. */
    const oneTransfer = (): Diary => {
      const b = start();
      b.came("2027-03-05", 329_000, { place: DEPOSIT });
      b.issue("2027-03-05");
      b.issue("2027-03-05");
      b.credit(1, "reduction", "2027-03-10", 37_500, "exempt");
      b.back("2027-03-10", 37_500, { place: DEPOSIT });
      expect(b.holds("2027-03-10")).toEqual({ "VV-0001": [103_500, [["2027-03-05", 103_500]]], "VV-0002": [188_000, [["2027-03-05", 188_000]]] });
      b.goes(false);
      return b;
    };

    it("keeps the deposit and its 172.50, whichever was credited first, and wherever the return stands between them", () => {
      const presses = [(b: Diary) => { b.credit(1, "cancelled", "2027-04-02"); }, (b: Diary) => { b.credit(2, "cancelled", "2027-04-02"); }, (b: Diary) => { b.back("2027-04-02", 188_000, { place: DEPOSIT }); }];
      for (const order of orders(presses)) {
        const b = oneTransfer();
        for (const press of order) press(b);
        expect(b.asks("2027-04-03")).toEqual([null, 103_500, 17_250, [["2027-03-05", 103_500]], [["2027-03-05", 103_500, 17_250]]]);
      }
      const b = oneTransfer();
      b.back("2027-04-01", 188_000, { place: DEPOSIT });
      b.credit(2, "cancelled", "2027-04-02");
      expect(b.holds("2027-04-02")).toEqual({ "VV-0001": [103_500, [["2027-03-05", 103_500]]] });
      expect(b.asks("2027-04-02")).toBe(NOTHING_MORE);
      b.credit(1, "cancelled", "2027-04-03");
      expect(b.asks("2027-04-03")).toEqual([null, 103_500, 17_250, [["2027-03-05", 103_500]], [["2027-03-05", 103_500, 17_250]]]);
    });

    it("keeps the deposit and its 172.50 also where the money went back between the two credit notes, each on a day of its own", () => {
      for (const because of ["cancelled", "mistake"] as const) for (const [first, second] of [[1, 2], [2, 1]] as const) {
        const b = oneTransfer();
        b.credit(first, because, "2027-04-01");
        b.back("2027-04-02", 188_000, { place: DEPOSIT });
        b.credit(second, because, "2027-04-03");
        expect(b.asks("2027-04-03")).toEqual([null, 103_500, 17_250, [["2027-03-05", 103_500]], [["2027-03-05", 103_500, 17_250]]]);
      }
    });

    it("keeps the deposit and the second payment, 402.50 of VAT, where the balance went back and all three were cancelled that day", () => {
      const allThree = (): Diary => {
        const b = start();
        b.came("2027-03-05", 470_000, { place: DEPOSIT });
        for (let nth = 0; nth < 3; nth += 1) b.issue("2027-03-05");
        b.credit(3, "reduction", "2027-03-10", 37_500, "exempt");
        b.back("2027-03-10", 37_500, { place: DEPOSIT });
        b.goes(false);
        return b;
      };
      const cancelled = (number: number, on: string) => (b: Diary): void => { b.credit(number, "cancelled", on); };
      for (const order of orders([cancelled(1, "2027-04-01"), cancelled(2, "2027-04-01"), cancelled(3, "2027-04-01"), (b: Diary) => { b.back("2027-04-01", 103_500, { place: DEPOSIT }); }])) {
        const b = allThree();
        for (const press of order) press(b);
        expect(b.asks("2027-04-01")).toEqual([null, 329_000, 40_250, [["2027-03-05", 329_000]], [["2027-03-05", 329_000, 40_250]]]);
      }
      // Only the second payment's was cancelled when the money went, so it was that: 845.00 are left of it, with 103.38.
      const b = allThree();
      cancelled(2, "2027-04-01")(b);
      b.back("2027-04-02", 103_500, { place: DEPOSIT });
      cancelled(1, "2027-04-03")(b);
      cancelled(3, "2027-04-04")(b);
      expect(b.asks("2027-04-04")).toEqual([null, 329_000, 44_838, [["2027-03-05", 329_000]], [["2027-03-05", 329_000, 44_838]]]);
    });

    it("keeps the second payment and its 230.00, where the deposit was cancelled and went back and the second payment's name was wrong", () => {
      const presses = [(b: Diary) => { b.credit(1, "cancelled", "2027-04-02"); }, (b: Diary) => { b.credit(2, "mistake", "2027-04-02"); }, (b: Diary) => { b.back("2027-04-02", 103_500, { place: DEPOSIT }); }];
      const second = [188_000, 23_000, [["2027-03-05", 188_000]], [["2027-03-05", 188_000, 23_000]]];
      for (const order of orders(presses)) {
        const b = oneTransfer();
        for (const press of order) press(b);
        expect(b.asks("2027-04-02")).toEqual([null, ...second]);
      }
    });

    it("keeps 172.50 of a deposit whose room was cancelled and given back, also where its name is found wrong afterwards", () => {
      for (const day of ["2027-04-01", "2027-04-05"]) for (const presses of orders([(b: Diary) => { b.credit(1, "cancelled", "2027-04-01", 37_500, "exempt"); }, (b: Diary) => { b.back("2027-04-01", 37_500, { place: DEPOSIT }); }])) {
        const b = start();
        b.came("2027-03-05", 141_000, { place: DEPOSIT });
        b.issue("2027-03-08");
        b.goes(false);
        for (const press of presses) press(b);
        b.credit(1, "mistake", day);
        expect(b.asks("2027-04-05")).toEqual([null, 103_500, 17_250, [["2027-03-05", 103_500]], [["2027-03-05", 103_500, 17_250]]]);
        b.goes(true);
        // The room is asked for with it again, as it is no part of what was taken off the booking.
        expect(b.asks("2027-04-05")).toEqual(["Deposit", 141_000, 17_250, [["2027-03-05", 103_500]], [["2027-03-05", 103_500, 17_250]]]);
      }
    });

    it("has the first 1,000.00 on a deposit that is made again, where 410.00 of its price came off on the same day or the day before", () => {
      for (const day of ["2027-04-01", "2027-04-02"]) for (const presses of orders([(b: Diary) => { b.credit(1, "reduction", day, 41_000, "standard"); }, (b: Diary) => { b.credit(1, "mistake", "2027-04-02", 37_500, "exempt"); }, (b: Diary) => { b.credit(1, "mistake", "2027-04-02", 62_500, "standard"); }])) {
        const b = start();
        b.came("2027-03-05", 100_000, { place: DEPOSIT });
        b.came("2027-03-10", 41_000);
        b.issue("2027-03-12");
        for (const press of presses) press(b);
        expect(b.asks("2027-04-02")).toEqual(["Deposit", 100_000, 10_417, [["2027-03-05", 100_000]], [["2027-03-05", 100_000, 10_417]]]);
      }
    });

    it("fills the first 1,000.00 of a deposit before the 410.00 that were called wrong before them, and takes a return off those 410.00", () => {
      /** The deposit's 410.00 at 20%, and a day later its other 1,000.00, of which 375.00 are the room. */
      const inTwoParts = (cameMinor: number): Diary => {
        const b = start();
        b.came("2027-03-05", cameMinor, { place: DEPOSIT });
        b.issue("2027-03-08");
        b.credit(1, "mistake", "2027-04-01", 41_000, "standard");
        b.credit(1, "mistake", "2027-04-02");
        return b;
      };
      const paidInPart = inTwoParts(60_000);
      paidInPart.came("2027-04-03", 50_000);
      expect(paidInPart.asks("2027-04-05")).toEqual(["Deposit", 141_000, 17_250, [["2027-03-05", 60_000], ["2027-04-03", 50_000]], [["2027-03-05", 60_000, 6_250], ["2027-04-03", 50_000, 5_834]]]);
      const paid = inTwoParts(141_000);
      paid.back("2027-04-03", 30_000, { place: DEPOSIT });
      expect(paid.asks("2027-04-05")).toEqual(["Deposit", 141_000, 17_250, [["2027-03-05", 111_000]], [["2027-03-05", 111_000, 12_250]]]);
    });

    it("gives each day of one new paper the VAT that it had on the two wrong ones, and the same where the event is off", () => {
      for (const order of [[1, 2], [2, 1]]) {
        const b = start();
        b.came("2027-03-05", 141_000, { place: DEPOSIT });
        b.issue("2027-03-05");
        b.credit(1, "reduction", "2027-03-10", 37_500, "exempt");
        b.back("2027-03-10", 37_500, { place: DEPOSIT });
        b.came("2027-07-02", 188_000);
        b.issue("2027-07-03");
        for (const number of order) b.credit(number, "mistake", "2027-07-05");
        const rest = [291_500, 40_250, [["2027-03-05", 103_500], ["2027-07-02", 188_000]], [["2027-03-05", 103_500, 17_250], ["2027-07-02", 188_000, 23_000]]];
        expect(b.asks("2027-07-05")).toEqual(["Deposit and second payment", ...rest]);
        b.goes(false);
        expect(b.asks("2027-07-05")).toEqual([null, ...rest]);
      }
    });

    it("gives a part whose own money went back the days of what is left over", () => {
      const b = start();
      b.came("2027-03-05", 141_000, { place: DEPOSIT });
      b.issue("2027-03-05");
      b.credit(1, "reduction", "2027-03-10", 37_500, "exempt");
      b.back("2027-03-10", 37_500, { place: DEPOSIT });
      b.came("2027-07-02", 188_000);
      b.issue("2027-07-03");
      b.credit(1, "mistake", "2027-07-05");
      b.credit(2, "mistake", "2027-07-05");
      // The deposit goes back, and 1,000.00 come: they are for the deposit, all at 20%. 35.00 of it are not paid.
      b.back("2027-07-06", 103_500, { place: DEPOSIT });
      b.came("2027-07-07", 100_000);
      expect(b.asks("2027-07-08")).toEqual(["Deposit and second payment", 291_500, 40_250, [["2027-07-02", 188_000], ["2027-07-07", 100_000]], [["2027-07-02", 188_000, 23_000], ["2027-07-07", 100_000, 16_667]]]);
    });
  });

  describe("an event that is off while an invoice waits for money that is there", () => {
    it("has the sentence first, and then one paper for the deposit", () => {
      const b = start();
      b.came("2027-03-05", 141_000, { place: DEPOSIT });
      b.issue("2027-03-05");
      b.issue("2027-06-20");
      b.came("2027-07-01", 100_000);
      b.goes(false);
      b.credit(1, "mistake", "2027-07-05");
      expect(b.asks("2027-07-05")).toBe("Invoice VV-0002 is paid only in part. Credit the rest if it is no longer to be paid.");
      b.credit(2, "cancelled", "2027-07-05", 88_000);
      expect(b.issue("2027-07-05")).toEqual([null, 141_000, 17_250, [["2027-03-05", 141_000]], [["2027-03-05", 141_000, 17_250]]]);
      expect(b.holds("2027-07-05")).toEqual({ "VV-0003": [141_000, [["2027-03-05", 141_000]]], "VV-0002": [100_000, [["2027-07-01", 100_000]]] });
      expect(b.asks("2027-07-05")).toBe(NOTHING_MORE);
    });

    it("comes to the paper by doing what each sentence says, one invoice at a time", () => {
      const b = start();
      b.came("2027-03-05", 141_000, { place: DEPOSIT });
      for (const day of ["2027-03-05", "2027-06-20", "2027-06-21"]) b.issue(day);
      b.came("2027-07-01", 100_000);
      b.goes(false);
      b.credit(1, "mistake", "2027-07-05");
      expect(b.asks("2027-07-05")).toBe("Invoice VV-0003 is not paid. Credit it if it is no longer to be paid.");
      b.credit(3, "cancelled", "2027-07-05");
      expect(b.asks("2027-07-05")).toBe("Invoice VV-0002 is paid only in part. Credit the rest if it is no longer to be paid.");
      b.credit(2, "cancelled", "2027-07-05", 88_000);
      expect(b.issue("2027-07-05")).toEqual([null, 141_000, 17_250, [["2027-03-05", 141_000]], [["2027-03-05", 141_000, 17_250]]]);
      expect(b.asks("2027-07-05")).toBe(NOTHING_MORE);
      // With no money that lies by there is nothing to settle: an invoice that nobody paid is in nobody's way.
      const none = twoUnpaid();
      none.goes(false);
      expect(none.asks("2027-07-05")).toBe(NOTHING_MORE);
    });
  });

  describe("money that the card company gave back", () => {
    it("is a return like any other, of the card's payment: the transfer still pays the second payment", () => {
      for (const presses of orders([(b: Diary) => { b.back("2027-07-10", 50_000, { cameOn: "2027-03-04" }); }, (b: Diary) => { b.credit(1, "cancelled", "2027-07-10", 50_000); }])) {
        const b = start();
        b.issue("2027-03-03");
        b.came("2027-03-04", 141_000, { how: "card", place: DEPOSIT });
        b.issue("2027-06-20");
        b.came("2027-07-01", 188_000);
        b.goes(false);
        for (const press of presses) press(b);
        expect(b.holds("2027-07-10")).toEqual({ "VV-0001": [91_000, [["2027-03-04", 91_000]]], "VV-0002": [188_000, [["2027-07-01", 188_000]]] });
        expect(b.asks("2027-07-10")).toBe(NOTHING_MORE);
      }
    });

    it("leaves the second payment's 230.00 of VAT where all of the deposit went back in two parts", () => {
      const b = start();
      b.issue("2027-03-03");
      b.came("2027-03-04", 141_000, { how: "card", place: DEPOSIT });
      b.credit(1, "reduction", "2027-03-10", 37_500, "exempt");
      b.back("2027-03-10", 37_500, { cameOn: "2027-03-04" });
      b.issue("2027-06-20");
      b.came("2027-07-01", 188_000);
      b.goes(false);
      b.back("2027-07-10", 103_500, { cameOn: "2027-03-04" });
      b.credit(1, "cancelled", "2027-07-10");
      expect(b.holds("2027-07-10")).toEqual({ "VV-0002": [188_000, [["2027-07-01", 188_000]]] });
      expect(b.asks("2027-07-10")).toBe(NOTHING_MORE);
    });

    it("is off what is held where each payment has one paper that is made elsewhere: what is left fills them from the top", () => {
      const [one, two] = [1, 2].map((part) => {
        const b = start({ ...party, part });
        b.came("2027-03-04", 141_000, { how: "card", place: DEPOSIT });
        b.came("2027-07-01", 188_000);
        b.back("2027-07-10", 141_000, { cameOn: "2027-03-04" });
        return b.asks("2027-07-12");
      });
      expect(one).toEqual(["Deposit", 141_000, 17_250, [["2027-07-01", 141_000]], [["2027-07-01", 141_000, 17_250]]]);
      expect(two).toEqual(["Second payment", 188_000, 23_000, [["2027-07-01", 47_000]], [["2027-07-01", 47_000, 5_750]]]);
    });
  });

  describe("more that went back than is on record", () => {
    it("is said, and both ways on lead to the same paper", () => {
      const lost = (): Diary => {
        const b = start();
        b.back("2027-06-01", 141_000, { place: DEPOSIT });
        b.came("2027-07-01", 188_000);
        expect(b.asks("2027-07-02")).toBe("Of what was given back on 1 June, £1,410.00 is of no payment that is on record. Write down the payment that is missing, or take that record back.");
        return b;
      };
      const [written, taken] = [lost(), lost()];
      written.came("2027-03-05", 141_000, { how: "cash", place: DEPOSIT });
      taken.neverWentBack("2027-06-01");
      for (const b of [written, taken]) expect(b.asks("2027-07-02")).toEqual(["Deposit and second payment", 329_000, 40_250, [["2027-07-01", 188_000]], [["2027-07-01", 188_000, 23_000]]]);
    });
  });

  describe("what the new paper is called, and what is kept", () => {
    it("has the money that came once in its days of tax, though it is made again in two parts", () => {
      const b = start(plain);
      b.issue("2027-03-03");
      b.credit(1, "cancelled", "2027-03-10", 105_000);
      b.credit(1, "cancelled", "2027-03-12");
      b.came("2027-03-15", 150_000);
      expect(b.asks("2027-03-16")).toEqual(["Deposit", 225_000, 37_500, [["2027-03-15", 150_000]], [["2027-03-15", 150_000, 25_000]]]);
    });

    it("is for the second payment and not for the rest of it, where 300.00 were taken off and the name was wrong", () => {
      const b = start();
      b.came("2027-03-05", 141_000, { place: DEPOSIT });
      b.issue("2027-03-08");
      b.issue("2027-06-01");
      b.credit(2, "reduction", "2027-06-03", 30_000, "exempt");
      b.came("2027-06-10", 188_000);
      expect(b.holds("2027-06-10")).toEqual({ ...first, "VV-0002": [158_000, [["2027-06-10", 158_000]]] });
      expect(b.holdsLoose("2027-06-10")).toEqual([["2027-06-10", 30_000]]);
      b.credit(2, "mistake", "2027-06-12");
      expect(b.issue("2027-06-12")).toEqual(["Second payment", 158_000, 23_000, [["2027-06-10", 158_000]], [["2027-06-10", 158_000, 23_000]]]);
      expect(b.issue("2027-06-20")).toEqual(["Balance", 141_000, 17_250, [["2027-06-10", 30_000]], [["2027-06-10", 30_000, 3_670]]]);
      b.goes(false);
      b.credit(4, "cancelled", "2027-08-01", 111_000);
      expect(b.holds("2027-08-01")).toEqual({ ...first, "VV-0003": [158_000, [["2027-06-10", 158_000]]], "VV-0004": [30_000, [["2027-06-10", 30_000]]] });
      expect(b.asks("2027-08-01")).toBe(NOTHING_MORE);
    });

    it.each([["the room, 375.00 without VAT", "exempt", 37_500, 4_588], ["600.00 of the dinner", "standard", 60_000, 7_341]] as const)("divides by weight what is kept of %s, though it was taken off a paid invoice and that is no part of the booking any more", (_what, treatment, minor, vatMinor) => {
      const b = start();
      b.came("2027-03-05", 141_000, { place: DEPOSIT });
      b.issue("2027-03-08");
      b.credit(1, "reduction", "2027-03-10", minor, treatment);
      b.goes(false);
      expect(b.asks("2027-04-01")).toEqual([null, minor, vatMinor, [["2027-03-05", minor]], [["2027-03-05", minor, vatMinor]]]);
    });

    it("keeps 910.00 of a deposit whose paid invoice was cancelled whole and of which 500.00 went back, and asks for the 500.00 once it goes ahead", () => {
      for (const presses of orders([(b: Diary) => { b.credit(1, "cancelled", "2027-04-01"); }, (b: Diary) => { b.back("2027-04-01", 50_000, { place: DEPOSIT }); }])) {
        const b = start();
        b.came("2027-03-05", 141_000, { place: DEPOSIT });
        b.issue("2027-03-08");
        b.goes(false);
        for (const press of presses) press(b);
        expect(b.issue("2027-04-02")).toEqual([null, 91_000, 11_133, [["2027-03-05", 91_000]], [["2027-03-05", 91_000, 11_133]]]);
        b.goes(true);
        expect(b.issue("2027-04-05")).toEqual(["Rest of the deposit", 50_000, 6_117, [], []]);
      }
    });

    it("has the cash that is found late on the invoice that had said nothing came, and its day on the one that is made again", () => {
      const b = start();
      expect(b.issue("2027-04-02")).toEqual(["Deposit", 141_000, 17_250, [], []]);
      b.came("2027-03-30", 141_000, { how: "cash", place: DEPOSIT });
      expect(b.holds("2027-04-09")).toEqual({ "VV-0001": [141_000, [["2027-03-30", 141_000]]] });
      b.credit(1, "mistake", "2027-04-12");
      expect(b.issue("2027-04-12")).toEqual(["Deposit", 141_000, 17_250, [["2027-03-30", 141_000]], [["2027-03-30", 141_000, 17_250]]]);
    });
  });

  describe("longer bookings", () => {
    it("has the second payment paid by card and once more by transfer, which goes back when the balance was made on it, and is on again after 1,000.00 more went back", () => {
      const b = start();
      b.came("2027-03-05", 141_000, { place: DEPOSIT });
      b.issue("2027-03-08");
      b.issue("2027-06-20");
      b.came("2027-06-28", 188_000, { how: "card" });
      b.came("2027-06-29", 188_000);
      expect(b.issue("2027-06-30")).toEqual(["Balance", 141_000, 17_250, [["2027-06-29", 141_000]], [["2027-06-29", 141_000, 17_250]]]);
      expect(b.holdsLoose("2027-06-30")).toEqual([["2027-06-29", 47_000]]);
      b.back("2027-07-02", 188_000, { cameOn: "2027-06-29" });
      expect(b.holds("2027-07-02")).toEqual({ ...first, "VV-0002": [188_000, [["2027-06-28", 188_000]]], "VV-0003": [141_000, []] });
      expect(b.holdsLoose("2027-07-02")).toEqual([]);
      b.goes(false);
      b.credit(3, "cancelled", "2027-07-10");
      expect(b.asks("2027-07-10")).toBe(NOTHING_MORE);
      b.back("2027-07-12", 100_000, { cameOn: "2027-06-28" });
      b.credit(2, "cancelled", "2027-07-12", 100_000);
      expect(b.holds("2027-07-12")).toEqual({ ...first, "VV-0002": [88_000, [["2027-06-28", 88_000]]] });
      expect(b.asks("2027-07-12")).toBe(NOTHING_MORE);
      b.goes(true);
      expect(b.issue("2027-07-20")).toEqual(["Rest of the second payment", 100_000, 12_234, [], []]);
      expect(b.issue("2027-09-26")).toEqual(BALANCE);
    });

    it("has a card's payment and a transfer of one day, of which a part goes back, a wrong name, and all of the transfer back while it is off", () => {
      const b = start();
      b.came("2027-04-02", 141_000, { how: "card", place: DEPOSIT });
      const transfer = b.came("2027-04-02", 141_000);
      expect(b.issue("2027-04-02")).toEqual(["Deposit", 141_000, 17_250, [["2027-04-02", 141_000]], []]);
      b.back("2027-04-05", 70_000, { id: transfer });
      b.credit(1, "mistake", "2027-04-06");
      const deposit = [["2027-04-02", 141_000]];
      expect(b.issue("2027-04-07")).toEqual(["Deposit", 141_000, 17_250, deposit, [["2027-04-02", 141_000, 17_250]]]);
      expect(b.issue("2027-06-20")).toEqual(["Second payment", 188_000, 23_000, [["2027-04-02", 71_000]], [["2027-04-02", 71_000, 8_686]]]);
      b.goes(false);
      b.credit(3, "cancelled", "2027-06-25");
      expect(b.asks("2027-06-25")).toEqual([null, 71_000, 8_686, [["2027-04-02", 71_000]], [["2027-04-02", 71_000, 8_686]]]);
      b.back("2027-06-26", 71_000, { id: transfer });
      expect(b.asks("2027-06-26")).toBe(NOTHING_MORE);
      b.goes(true);
      expect(b.asks("2027-07-01")).toEqual(SECOND);
      expect(b.holds("2027-07-01")).toEqual({ "VV-0002": [141_000, deposit] });
    });

    it("has 1,200.00 kept where no payments were agreed, and cash that is found once it goes ahead", () => {
      const b = start(gala);
      b.came("2027-03-10", 100_000);
      b.came("2027-04-02", 50_000, { how: "cash" });
      b.goes(false);
      b.back("2027-04-21", 30_000, { cameOn: "2027-04-02" });
      expect(b.issue("2027-04-22")).toEqual([null, 120_000, 14_137, [["2027-03-10", 100_000], ["2027-04-02", 20_000]], [["2027-03-10", 100_000, 11_781], ["2027-04-02", 20_000, 2_356]]]);
      b.goes(true);
      b.came("2027-03-15", 25_000, { how: "cash" });
      expect(b.issue("2027-05-06")).toEqual([null, 219_399, 25_846, [["2027-03-15", 25_000]], [["2027-03-15", 25_000, 2_945]]]);
    });

    it("has the balance invoiced three weeks after the event, 200.00 taken off it, and then a wrong name", () => {
      const b = start();
      b.came("2027-03-05", 141_000, { place: DEPOSIT });
      b.issue("2027-03-05");
      b.issue("2027-06-01");
      b.came("2027-06-25", 188_000);
      b.came("2027-10-01", 60_000);
      b.came("2027-10-12", 30_000);
      expect(b.issue("2027-10-30")).toEqual(["Balance", 141_000, 17_250, [["2027-10-01", 60_000], ["2027-10-12", 30_000]], [["2027-10-01", 60_000, 7_341], ["2027-10-09", 81_000, 9_909]]]);
      b.credit(3, "reduction", "2027-11-02", 20_000, "standard");
      b.came("2027-11-05", 31_000);
      b.credit(3, "mistake", "2027-11-08");
      expect(b.issue("2027-11-08")).toEqual(["Balance", 121_000, 13_917, [["2027-10-01", 60_000], ["2027-10-12", 30_000], ["2027-11-05", 31_000]], [["2027-10-01", 60_000, 6_901], ["2027-10-09", 61_000, 7_016]]]);
      expect(b.asks("2027-11-09")).toBe("Everything in version 2 is invoiced.");
    });

    it("has three rates, two payments of one day, both invoices cancelled, 150.00 back, and the rest once it goes ahead", () => {
      const b = start(reunion);
      b.came("2027-03-04", 50_000, { place: DEPOSIT });
      expect(b.issue("2027-03-05")).toEqual(["Deposit", 50_000, 3_410, [["2027-03-04", 50_000]], [["2027-03-04", 50_000, 3_410]]]);
      b.came("2027-06-10", 40_000);
      const cash = b.came("2027-06-10", 27_710, { how: "cash" });
      expect(b.issue("2027-06-12")).toEqual(["Second payment", 67_710, 4_618, [["2027-06-10", 40_000], ["2027-06-10", 27_710]], [["2027-06-10", 67_710, 4_618]]]);
      b.goes(false);
      b.credit(1, "cancelled", "2027-06-20");
      b.credit(2, "cancelled", "2027-06-20");
      b.back("2027-06-21", 15_000, { id: cash });
      expect(b.issue("2027-06-22")).toEqual([null, 102_710, 7_006, [["2027-03-04", 50_000], ["2027-06-10", 40_000], ["2027-06-10", 12_710]], [["2027-03-04", 50_000, 3_410], ["2027-06-10", 52_710, 3_596]]]);
      b.goes(true);
      expect(b.issue("2027-06-25")).toEqual(["Rest of the second payment", 15_000, 1_022, [], []]);
      expect(b.issue("2027-09-26")).toEqual(["Balance", 75_747, 5_167, [], []]);
    });

    it("has the first invoice made while it is off and its name wrong, 400.00 back in between, and cash that is found late", () => {
      const b = start();
      b.came("2027-03-05", 141_000, { place: DEPOSIT });
      b.goes(false);
      expect(b.issue("2027-04-12")).toEqual([null, 141_000, 17_250, [["2027-03-05", 141_000]], [["2027-03-05", 141_000, 17_250]]]);
      b.credit(1, "mistake", "2027-04-14");
      b.back("2027-04-15", 40_000, { place: DEPOSIT });
      expect(b.issue("2027-04-16")).toEqual([null, 101_000, 12_356, [["2027-03-05", 101_000]], [["2027-03-05", 101_000, 12_356]]]);
      b.goes(true);
      expect(b.issue("2027-05-01")).toEqual(["Rest of the deposit", 40_000, 4_894, [], []]);
      b.came("2027-07-03", 200_000);
      expect(b.issue("2027-07-05")).toEqual(["Second payment", 188_000, 23_000, [["2027-07-03", 160_000]], [["2027-07-03", 160_000, 19_575]]]);
      b.came("2027-06-20", 50_000, { how: "cash" });
      expect(b.holds("2027-07-10")).toEqual({
        "VV-0002": [101_000, [["2027-03-05", 101_000]]], "VV-0003": [40_000, [["2027-06-20", 40_000]]], "VV-0004": [188_000, [["2027-06-20", 10_000], ["2027-07-03", 178_000]]],
      });
      expect(b.issue("2027-09-26")).toEqual(["Balance", 141_000, 17_250, [["2027-07-03", 22_000]], [["2027-07-03", 22_000, 2_692]]]);
    });

    it("has two late payments on one paper, too much paid, 240.00 taken off, 1,000.00 back, and the rest once it goes ahead", () => {
      const b = start();
      expect(b.issue("2027-07-05")).toEqual(["Deposit and second payment", 329_000, 40_250, [], []]);
      b.came("2027-07-08", 141_000, { place: DEPOSIT });
      b.came("2027-07-09", 200_000, { how: "card" });
      b.credit(1, "reduction", "2027-07-12", 24_000, "standard");
      expect(b.holds("2027-07-12")).toEqual({ "VV-0001": [305_000, [["2027-07-08", 141_000], ["2027-07-09", 164_000]]] });
      expect(b.holdsLoose("2027-07-12")).toEqual([["2027-07-09", 36_000]]);
      b.goes(false);
      expect(b.asks("2027-07-15")).toEqual([null, 36_000, 4_404, [["2027-07-09", 36_000]], [["2027-07-09", 36_000, 4_404]]]);
      b.back("2027-07-16", 36_000, { cameOn: "2027-07-09" });
      expect(b.asks("2027-07-16")).toBe(NOTHING_MORE);
      b.credit(1, "cancelled", "2027-07-17", 100_000);
      b.back("2027-07-17", 100_000, { cameOn: "2027-07-09" });
      expect(b.asks("2027-07-17")).toBe(NOTHING_MORE);
      expect(b.holds("2027-07-17")).toEqual({ "VV-0001": [205_000, [["2027-07-08", 141_000], ["2027-07-09", 64_000]]] });
      b.goes(true);
      expect(b.issue("2027-08-01")).toEqual(["Rest of the second payment", 100_000, 11_885, [], []]);
      expect(b.issue("2027-09-26")).toEqual(BALANCE);
    });

    it("has a card's payment and a transfer of one day on two invoices, the first cancelled though it is paid, and its money back", () => {
      const b = start();
      const card = b.came("2027-03-04", 141_000, { how: "card", place: DEPOSIT });
      b.issue("2027-03-05");
      b.came("2027-03-04", 141_000, { place: DEPOSIT });
      const paid = [["2027-03-04", 141_000]], taxed = [["2027-03-04", 141_000, 17_250]];
      expect(b.issue("2027-06-10")).toEqual(["Second payment", 188_000, 23_000, paid, taxed]);
      b.goes(false);
      expect(b.asks("2027-07-01")).toBe(NOTHING_MORE);
      b.credit(2, "cancelled", "2027-07-01", 47_000);
      expect(b.asks("2027-07-01")).toBe(NOTHING_MORE);
      b.credit(1, "cancelled", "2027-07-02");
      expect(b.asks("2027-07-02")).toEqual([null, 141_000, 17_250, paid, taxed]);
      b.back("2027-07-03", 141_000, { id: card });
      expect(b.asks("2027-07-03")).toBe(NOTHING_MORE);
      expect(b.holds("2027-07-03")).toEqual({ "VV-0002": [141_000, paid] });
      b.goes(true);
      expect(b.issue("2027-07-10")).toEqual(["Deposit and rest of the second payment", 188_000, 23_000, [], []]);
      expect(b.issue("2027-09-26")).toEqual(BALANCE);
    });
  });

  it("says the same in whatever order the presses of one day are written down: two payments, a return, a reduction, a wrong name and a cancellation", () => {
    const presses = [
      (b: Diary) => { b.back("2027-07-05", 60_000, { cameOn: "2027-03-05" }); }, (b: Diary) => { b.credit(1, "mistake", "2027-07-05"); },
      (b: Diary) => { b.credit(2, "cancelled", "2027-07-05", 40_000); }, (b: Diary) => { b.credit(3, "reduction", "2027-07-05", 21_000, "exempt"); },
    ];
    const answers = orders([...presses, null]).map((order) => {
      const b = start();
      b.came("2027-03-05", 200_000);
      for (const day of ["2027-03-08", "2027-06-10", "2027-06-11"]) b.issue(day);
      const id = "pay-002";
      for (const press of order) if (press === null) expect(b.came("2027-07-05", 90_000)).toBe(id); else press(b);
      const answer = [b.holds("2027-07-06"), b.holdsLoose("2027-07-06"), b.asks("2027-07-06")];
      b.issue("2027-07-06");
      return [...answer, b.holds("2027-07-06"), b.asks("2027-07-06")];
    });
    expect(answers).toHaveLength(120);
    for (const answer of answers) expect(answer).toEqual(answers[0]);
    // The 2,000.00 of March are the deposit's 1,410.00 and 590.00 of the second payment, of which 1,480.00 still stand. The 900.00 pay
    // the other 890.00 of that, and 10.00 of the balance. Then 600.00 of March go back, first of what is put by for the wrong deposit.
    expect(answers[0]?.[0]).toEqual({ "VV-0002": [148_000, [["2027-03-05", 59_000], ["2027-07-05", 89_000]]], "VV-0003": [120_000, [["2027-07-05", 1_000]]] });
    expect(answers[0]?.[2]).toEqual(["Deposit and rest of the second payment", 181_000, 22_144, [["2027-03-05", 81_000]], [["2027-03-05", 81_000, 9_910]]]);
  });
});
