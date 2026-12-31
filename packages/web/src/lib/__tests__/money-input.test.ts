import { describe, expect, it } from "vitest";
import { budgetRefusal, COMMA_RULE, formatMinorAsCurrency, parsePoundsToMinor, poundsRefusal } from "../money-input.js";

describe("parsePoundsToMinor", () => {
  it("parses whole pounds, one decimal, and two decimals exactly", () => {
    expect(parsePoundsToMinor("12")).toBe(1200);
    expect(parsePoundsToMinor("12.5")).toBe(1250);
    expect(parsePoundsToMinor("12.50")).toBe(1250);
    expect(parsePoundsToMinor("0.01")).toBe(1);
    expect(parsePoundsToMinor("0")).toBe(0);
  });

  it("never goes through floating point — the 0.29 trap parses exactly", () => {
    // parseFloat("0.29") * 100 === 28.999999999999996 — the precise failure
    // mode this parser exists to prevent.
    expect(parsePoundsToMinor("0.29")).toBe(29);
    expect(parsePoundsToMinor("1.13")).toBe(113);
    expect(parsePoundsToMinor("19.99")).toBe(1999);
  });

  it("accepts a £ prefix and surrounding whitespace", () => {
    expect(parsePoundsToMinor("£120.50")).toBe(12050);
    expect(parsePoundsToMinor("  45 ")).toBe(4500);
    expect(parsePoundsToMinor("£ 2,800")).toBe(280000);
  });

  it("reads a comma that groups thousands", () => {
    expect(parsePoundsToMinor("2,800")).toBe(280000);
    expect(parsePoundsToMinor("11,000.50")).toBe(1100050);
    expect(parsePoundsToMinor("1,234,567.89")).toBe(123456789);
  });

  it("reads no other comma, and never as thousands", () => {
    for (const bad of ["42,50", "42,5", "2,80", "1,2345", "28,00,000", "1234,567", "0,500", "012,500", ",500", "2,800,", "2,,800", "2,800,50", "2.800,50", "1,000.5.0"]) {
      expect(parsePoundsToMinor(bad), bad).toBeNull();
    }
  });

  it("rejects ambiguous or malformed input", () => {
    for (const bad of ["", "abc", "12.345", "-5", "12.", ".50", "£", "12 50", "2 800", "1e3", "££5", "2,800 a head"]) {
      expect(parsePoundsToMinor(bad), bad).toBeNull();
    }
  });

  it("caps at seven pound digits and parses the ceiling exactly", () => {
    expect(parsePoundsToMinor("9999999.99")).toBe(999999999);
    expect(parsePoundsToMinor("9,999,999.99")).toBe(999999999);
    expect(parsePoundsToMinor("12345678")).toBeNull();
    expect(parsePoundsToMinor("12,345,678")).toBeNull();
  });
});

describe("what is said of an amount that is not read", () => {
  it("gives the field's own words, and the comma's rule only where a comma is what is wrong", () => {
    expect(poundsRefusal("ten", "Enter pounds.")).toBe("Enter pounds.");
    expect(poundsRefusal("", "Enter pounds.")).toBe("Enter pounds.");
    expect(poundsRefusal("42,50", "Enter pounds.")).toBe(`Enter pounds. ${COMMA_RULE}`);
    expect(budgetRefusal("12,50")).toBe(`Enter the budget in pounds, like 12,500 or 12,500.50. ${COMMA_RULE}`);
  });

  it("says the most a field can hold of an amount that is only too large", () => {
    expect(poundsRefusal("12345678", "Enter pounds.")).toBe("The most that can be entered is £1,000,000.");
    expect(poundsRefusal("12,345,678", "Enter pounds.", "1,000,000")).toBe("The most that can be entered is 1,000,000.");
    expect(budgetRefusal("12,345,678")).toBe("The most that can be entered is £9,999,999.99.");
  });

  it("calls nought neither too large nor wrongly written, where a field takes none", () => {
    for (const nought of ["0", "0.00", "£0"]) expect(poundsRefusal(nought, "Enter pounds."), nought).toBe("Enter pounds.");
  });
});

describe("formatMinorAsCurrency", () => {
  it("formats integer minor units for display", () => {
    expect(formatMinorAsCurrency(1250)).toBe("£12.50");
    expect(formatMinorAsCurrency(0)).toBe("£0.00");
    expect(formatMinorAsCurrency(265000)).toBe("£2,650.00");
  });
});
