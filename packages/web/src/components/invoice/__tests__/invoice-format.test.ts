import { describe, expect, it } from "vitest";
import { CONFERENCE, NOT_REGISTERED, WEDDING, paperOf } from "../../../test/invoices.js";
import { addressToCopy, amountLines, linesToCopy, longDay, priceOfOne, rateWords, taxPointLines } from "../invoice-format.js";

// ---------------------------------------------------------------------------
// The words and the figures of an invoice's paper, and what is copied from it
// into a spreadsheet or the venue's accounts.
// ---------------------------------------------------------------------------

const [deposit, last, plainOne] = [paperOf(WEDDING).paper, paperOf(CONFERENCE, { part: 2 }).paper, paperOf(NOT_REGISTERED).paper];

describe("what is copied", () => {
  it("is a line for each row, with a tab between its figures, and no pound sign or comma in one", () => {
    expect(linesToCopy(deposit)).toBe("Deposit for: Grand Hall hire; Dinner; Sound engineer\t2685.37\t20%\t537.08\t3222.45");
    expect(linesToCopy(last).split("\n")).toEqual([
      "Meeting room\t1\t450.00\t450.00\tExempt\t0.00\t450.00", "Lunch\t40\t15.4167\t616.67\t20%\t123.33\t740.00", "Technician\t4\t29.1667\t116.67\t20%\t23.33\t140.00",
      "Less the deposit\t\t\t-183.33\t20%\t-36.67\t-220.00", "Less the deposit\t\t\t-112.50\tExempt\t0.00\t-112.50",
    ]);
  });

  it("says first that it is a test, where it is one", () => {
    expect(linesToCopy({ ...deposit, test: true })).toBe(`Test, not an invoice\n${linesToCopy(deposit)}`);
  });

  it("is the words and the amount where there is no word of VAT", () => {
    expect(linesToCopy(plainOne)).toMatch(/^Deposit for: Grand Hall hire; Dinner; Sound engineer\t\d+\.\d\d$/u);
  });

  it("is no formula in a spreadsheet, and one line whatever was typed into a quote", () => {
    const [row] = deposit.rows;
    if (row === undefined) throw new Error("no row");
    expect(linesToCopy({ test: false, rows: [{ ...row, words: "=1+1" }, { ...row, words: "-5% for members" }, { ...row, words: "Two\tcourses\nand wine" }], less: [] }).split("\n").map((line) => line.split("\t")[0]))
      .toEqual(["'=1+1", "'-5% for members", "Two courses and wine"]);
  });

  it("is the name over the address, line by line", () => {
    expect(addressToCopy(deposit)).toBe("Anna Example and Tom Example\n2 Sample Road\nExampletown\nEX2 2BB");
  });
});

describe("the words of a paper", () => {
  it("say what it comes to at each rate, and nothing where there is no word of VAT", () => {
    expect(amountLines(deposit)).toEqual(["Before VAT £2,685.37 · VAT at 20% £537.08"]);
    expect(amountLines(last)).toEqual(["At 20%: £550.01 and £109.99 VAT", "Exempt from VAT: £337.50"]);
    expect(amountLines(plainOne)).toEqual([]);
    expect(rateWords({ treatment: "zero", basisPoints: 0 })).toBe("0%");
    expect(rateWords({ treatment: "outside", basisPoints: 0 })).toBe("outside VAT");
    expect(rateWords({ treatment: "standard", basisPoints: 1_750 })).toBe("17.5%");
  });

  it("say the day of tax once where all of it has it, and how much has which where not", () => {
    expect(taxPointLines({ totalMinor: 322_245, taxPoints: [{ on: "2027-03-03", amountMinor: 322_245, vatMinor: 53_708 }] })).toEqual(["Tax point: 3 March 2027"]);
    expect(taxPointLines({ totalMinor: 322_245, taxPoints: [{ on: "2027-03-03", amountMinor: 120_000, vatMinor: 20_000 }] })).toEqual(["Tax point of £1,200.00, with £200.00 VAT in it: 3 March 2027"]);
    expect(taxPointLines({ totalMinor: 1, taxPoints: [] })).toEqual([]);
  });

  it("have four decimals in the price of one where pence are not enough, and a comma in a thousand", () => {
    expect([priceOfOne("15.4167"), priceOfOne("450.00"), priceOfOne("1800.00")]).toEqual(["£15.4167", "£450.00", "£1,800.00"]);
    expect(longDay("2027-03-28")).toBe("28 March 2027");
  });
});
