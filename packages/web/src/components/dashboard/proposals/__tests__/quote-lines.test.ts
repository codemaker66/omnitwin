import { describe, expect, it } from "vitest";
import type { QuoteLineDraft } from "../proposals-desk-format.js";
import { quoteName, quoteTotal, readQuoteLine, readQuoteLines } from "../quote-lines.js";

// ---------------------------------------------------------------------------
// The composer's quote lines as the API takes them: exact pence, hours in
// part, the price-list entry a line came from, and each limit said by the
// line it is about before anything is sent.
// ---------------------------------------------------------------------------

const RULE = "44444444-4444-4444-8444-444444444444";

function line(overrides: Partial<QuoteLineDraft> = {}): QuoteLineDraft {
  return { description: "Grand Hall hire", quantity: "1", pounds: "120", ...overrides };
}

/** A line as Add from price list makes one. */
function listed(type: "flat_rate" | "per_hour" | "per_head", overrides: Partial<QuoteLineDraft> = {}): QuoteLineDraft {
  const description = overrides.description ?? "Sound engineer";
  return line({
    description, pounds: "120",
    listed: { pricingRuleId: RULE, ruleType: type, description: "Sound engineer" },
    ...overrides,
  });
}

function problem(draft: QuoteLineDraft): string | null {
  const read = readQuoteLine(draft);
  return read.ok ? null : read.problem;
}

describe("a line of the quote", () => {
  it("is read in whole pence, its words trimmed", () => {
    expect(readQuoteLine(line({ description: "  Piper ", quantity: "2", pounds: "120.50" })))
      .toEqual({ ok: true, line: { description: "Piper", quantity: 2, unitAmountMinor: 12_050 } });
  });

  it("says what is missing or wrong", () => {
    expect(problem(line({ description: " " }))).toBe("needs a description.");
    for (const quantity of ["", "0", "-1", "1.5", "two"]) expect(problem(line({ quantity }))).toBe("needs a whole-number quantity of at least 1.");
    expect(problem(line({ pounds: "a lot" }))).toBe("needs a price like 120 or 120.50.");
    expect(problem(line({ pounds: "42,50" }))).toBe("needs a price like 120 or 120.50. A comma is for thousands, as in 2,800. The pence come after a point, as in 42.50.");
  });

  it("reads a price with its thousands comma", () => {
    expect(readQuoteLine(line({ description: "Hall hire", quantity: "2", pounds: "2,800.50" })))
      .toEqual({ ok: true, line: { description: "Hall hire", quantity: 2, unitAmountMinor: 280_050 } });
  });

  it("says each limit the API holds it to, at the limit and one past it", () => {
    expect(problem(line({ quantity: "10000", pounds: "1" }))).toBeNull();
    expect(problem(line({ quantity: "10001", pounds: "1" }))).toBe("can be for at most 10,000.");
    expect(problem(line({ pounds: "1000000" }))).toBeNull();
    expect(problem(line({ pounds: "1000000.01" }))).toBe("can be priced at most £1,000,000 each.");
    expect(problem(line({ pounds: "12,345,678" }))).toBe("can be priced at most £1,000,000 each.");
    expect(problem(line({ quantity: "2", pounds: "500000" }))).toBeNull();
    expect(problem(line({ quantity: "2", pounds: "500000.01" }))).toBe("comes to more than £1,000,000, the most one line can hold.");
    expect(problem(line({ description: "x".repeat(500) }))).toBeNull();
    expect(problem(line({ description: "x".repeat(501) }))).toBe("has a description of 501 characters; the most is 500.");
  });

  it("tells a line that is more than a quote can hold from one with something missing", () => {
    const over = (one: QuoteLineDraft): boolean => { const read = readQuoteLines([one]); return !read.ok && read.tooMuch === true; };
    for (const much of [{ quantity: "10001", pounds: "1" }, { pounds: "1000000.01" }, { pounds: "12,345,678" }, { quantity: "2", pounds: "500000.01" }, { description: "x".repeat(501) }]) expect(over(line(much))).toBe(true);
    for (const missing of [{ description: " " }, { quantity: "" }, { quantity: "0" }, { pounds: "" }, { pounds: "12.345" }]) {
      expect(readQuoteLines([line(missing)]).ok).toBe(false);
      expect(over(line(missing))).toBe(false);
    }
  });
});

describe("a line added from the price list", () => {
  it("names the entry while its words are the entry's, whatever its price or quantity now", () => {
    expect(readQuoteLine(listed("flat_rate", { quantity: "3", pounds: "99" })))
      .toEqual({ ok: true, line: { description: "Sound engineer", quantity: 3, unitAmountMinor: 9_900, pricingRuleId: RULE } });
  });

  it("names none once its words are another's", () => {
    expect(readQuoteLine(listed("flat_rate", { description: "Lighting engineer" })))
      .toEqual({ ok: true, line: { description: "Lighting engineer", quantity: 1, unitAmountMinor: 12_000 } });
  });

  it("takes whole hours as so many hours", () => {
    for (const quantity of ["4", "4.0", "4.00"]) {
      expect(readQuoteLine(listed("per_hour", { quantity })))
        .toEqual({ ok: true, line: { description: "Sound engineer", quantity: 4, unitAmountMinor: 12_000, pricingRuleId: RULE } });
    }
  });

  // Its unit price is the whole charge, so it names no entry of the price
  // list: the Pricing desk would read it as the entry's price an hour.
  it("takes part hours as one charge for the exact time, says how it is made up, and names no entry", () => {
    expect(readQuoteLine(listed("per_hour", { quantity: "2.5" }))).toEqual({
      ok: true, line: { description: "Sound engineer (2.5 hours at £120 an hour)", quantity: 1, unitAmountMinor: 30_000 },
    });
    expect(readQuoteLine(listed("per_hour", { quantity: "0.25", pounds: "18.50" }))).toEqual({
      ok: true, line: { description: "Sound engineer (0.25 hours at £18.50 an hour)", quantity: 1, unitAmountMinor: 462 },
    });
  });

  it("rounds a half penny to the even penny, as the venue's money engine does", () => {
    const pence = (quantity: string, pounds: string): number | null => {
      const read = readQuoteLine(listed("per_hour", { quantity, pounds }));
      return read.ok ? read.line.unitAmountMinor : null;
    };
    expect(pence("1.5", "0.01")).toBe(2);
    expect(pence("2.5", "0.01")).toBe(2);
    expect(pence("3.5", "0.01")).toBe(4);
    // 1.15 hours is 115 hundredths exactly, never 114.99999.
    expect(pence("1.15", "100")).toBe(11_500);
  });

  it("stays by the hour when its words are changed, and asks for hours it can read", () => {
    expect(readQuoteLine(listed("per_hour", { description: "Engineer, evening", quantity: "1.5" }))).toEqual({
      ok: true, line: { description: "Engineer, evening (1.5 hours at £120 an hour)", quantity: 1, unitAmountMinor: 18_000 },
    });
    for (const quantity of ["", "0", "0.00", "2.555", "1:30", "two", "-1"]) {
      expect(problem(listed("per_hour", { quantity }))).toBe("needs its hours, like 4 or 2.5.");
    }
    expect(problem(listed("per_hour", { quantity: "10000.5", pounds: "1" }))).toBe("can be for at most 10,000 hours.");
  });

  it("counts the hours it adds to the words against what a description holds", () => {
    // " (2.5 hours at £120 an hour)" is 28 characters.
    const description = "x".repeat(480);
    expect(problem(listed("per_hour", { description, quantity: "2" }))).toBeNull();
    expect(problem(listed("per_hour", { description, quantity: "2.5" })))
      .toBe("has a description of 508 characters, its hours with it; the most is 500.");
  });
});

describe("the lines together", () => {
  it("come to an exact total", () => {
    const read = readQuoteLines([line({ pounds: "0.10" }), line({ quantity: "2", pounds: "0.10" })]);
    expect(read.ok && quoteTotal(read.lines)).toBe(30);
  });

  it("names the first line that is wrong", () => {
    expect(readQuoteLines([line(), line({ quantity: "0" }), line({ description: "" })]))
      .toEqual({ ok: false, problem: "Quote line 2 needs a whole-number quantity of at least 1." });
  });

  it("says when there are too many, or they come to more than a quote can hold", () => {
    expect(readQuoteLines(Array.from({ length: 200 }, () => line({ pounds: "1" }))).ok).toBe(true);
    expect(readQuoteLines(Array.from({ length: 201 }, () => line({ pounds: "1" }))))
      .toEqual({ ok: false, tooMuch: true, problem: "A quote holds at most 200 lines, and this one has 201." });
    expect(readQuoteLines([line({ pounds: "600000" }), line({ pounds: "600000" })]))
      .toEqual({ ok: false, tooMuch: true, problem: "The quote comes to more than £1,000,000, the most one can hold." });
  });
});

describe("the quote's name", () => {
  it("is the proposal's, cut only when it would not fit", () => {
    expect(quoteName("Autumn gala")).toBe("Autumn gala quote");
    expect(quoteName("x".repeat(194))).toBe(`${"x".repeat(194)} quote`);
    const cut = quoteName("x".repeat(195));
    expect(cut).toBe(`${"x".repeat(193)}… quote`);
    expect(cut.length).toBe(200);
  });
});
