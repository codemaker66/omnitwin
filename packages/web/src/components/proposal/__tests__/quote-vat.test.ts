import { describe, expect, it } from "vitest";
import { QuoteSnapshotSchema, type QuoteSnapshot, type QuoteSnapshotLineItem } from "@omnitwin/types";
import { NONE_CARRIED, NOTHING_SAID, NOT_REGISTERED, ONE_RATE, TWO_RATES_ADDED, VAT_ADDED, VAT_INCLUDED } from "../../../test/quote-with-vat.js";
import { beforeVatWords, comesToWords, contractLineWords, lineAmount, lineEach, lineVatMark, priceWords, vatSentence } from "../quote-vat.js";

// ---------------------------------------------------------------------------
// What a quote says of its VAT, in words. Each table is what a client reads
// down the page, so it can be added up here as it can there.
// ---------------------------------------------------------------------------

const rows = (quote: QuoteSnapshot): readonly string[] =>
  quote.lineItems.map((line) => [line.description, lineVatMark(quote, line) ?? "-", lineEach(quote, line), lineAmount(quote, line)].join(" | "));

/** A column of printed amounts, added up in pence. */
function addedUp(quote: QuoteSnapshot): number {
  return quote.lineItems.reduce((sum, line) => sum + Number(lineAmount(quote, line).replace(/[£,.]/gu, "")), 0);
}

describe("a quote that says nothing of VAT", () => {
  it("gets not one word of it, and neither does one of a venue that is not registered", () => {
    for (const quote of [NOTHING_SAID, NOT_REGISTERED]) {
      expect(vatSentence(quote)).toBeNull();
      expect(comesToWords(quote)).toBe("£9,650.00");
      expect(priceWords(quote)).toBe("£9,650.00");
      expect(rows(quote)).toEqual(["Grand Hall hire | - | £2,500.00 | £2,500.00", "Dinner | - | £65.00 | £7,150.00"]);
      expect(quote.lineItems.map((line) => contractLineWords(quote, line))).toEqual(["Grand Hall hire: £2,500.00", "Dinner × 110: £7,150.00"]);
    }
  });
});

describe("a quote with its VAT in the prices", () => {
  it("says how much of the total it is, and marks no line where all are at one rate", () => {
    expect(vatSentence(ONE_RATE)).toBe("VAT is included: £315.00 at 20%.");
    expect(comesToWords(ONE_RATE)).toBe("£1,890.00, VAT included");
    expect(priceWords(ONE_RATE)).toBe("£1,890.00, including £315.00 VAT");
    expect(rows(ONE_RATE)).toEqual(["Drinks reception | - | £9.00 | £540.00", "Buffet supper | - | £22.50 | £1,350.00"]);
  });

  it("marks the line that carries none, and says what the mark means", () => {
    expect(vatSentence(VAT_INCLUDED)).toBe("VAT is included: £146.66 at 20%. Items marked “no\u00a0VAT” carry none.");
    expect(rows(VAT_INCLUDED)).toEqual(["Meeting room | no VAT | £450.00 | £450.00", "Lunch | - | £18.50 | £740.00", "Technician | - | £35.00 | £140.00"]);
    expect(contractLineWords(VAT_INCLUDED, VAT_INCLUDED.lineItems[0] as QuoteSnapshotLineItem)).toBe("Meeting room: £450.00 (no\u00a0VAT)");
  });
});

describe("a quote written before VAT", () => {
  it("shows every line as the client pays it, so that the column adds up to the total", () => {
    expect(rows(VAT_ADDED)).toEqual(["Meeting room | no VAT | £450.00 | £450.00", "Lunch | - | £22.20 | £888.00", "Technician | - | £42.00 | £168.00"]);
    expect(vatSentence(VAT_ADDED)).toBe("VAT is included: £176.00 at 20%. Items marked “no\u00a0VAT” carry none.");
    expect(comesToWords(VAT_ADDED)).toBe("£1,506.00, VAT included");
    expect(priceWords(VAT_ADDED)).toBe("£1,506.00, including £176.00 VAT");
    for (const quote of [VAT_ADDED, TWO_RATES_ADDED, VAT_INCLUDED, ONE_RATE]) expect(addedUp(quote)).toBe(quote.totalMinor);
  });

  it("says for an organisation what the total is without it, whichever way the quote is written", () => {
    expect([VAT_ADDED, VAT_INCLUDED, ONE_RATE].map(beforeVatWords)).toEqual(["Before VAT: £1,330.00.", "Before VAT: £1,183.34.", "Before VAT: £1,575.00."]);
  });

  it("names each rate, marks the lower one, marks a free line with nothing, and says about where a share is not whole pence", () => {
    expect(vatSentence(TWO_RATES_ADDED)).toBe("VAT is included: £148.00 at 20% and £1.42 at 5%. Items marked “no\u00a0VAT” carry none.");
    // £28.49 and £1.42 of VAT come to £29.91: £4.27 and two sevenths each.
    expect(rows(TWO_RATES_ADDED)).toEqual([
      "Meeting room | no VAT | £450.00 | £450.00", "Lunch | - | £22.20 | £888.00", "Child seats, hired | 5% VAT | about £4.27 | £29.91", "Lectern | - | £0.00 | £0.00",
    ]);
  });

  it("marks a free line with nothing when it is exempt too, and says of no mark what it means where only that one is", () => {
    const free: QuoteSnapshotLineItem = { description: "Side room", quantity: 1, unitAmountMinor: 0, lineTotalMinor: 0, vat: { treatment: "exempt", rateBasisPoints: 0, vatMinor: 0 } };
    const quote = QuoteSnapshotSchema.parse({ ...ONE_RATE, lineItems: [...ONE_RATE.lineItems, free] });
    expect(rows(quote).at(-1)).toBe("Side room | - | £0.00 | £0.00");
    expect(vatSentence(quote)).toBe("VAT is included: £315.00 at 20%.");
  });
});

describe("a quote whose every line carries no VAT", () => {
  it("says so once, and never as nought pounds or nought per cent", () => {
    expect(vatSentence(NONE_CARRIED)).toBe("There is no VAT in this total.");
    expect(comesToWords(NONE_CARRIED)).toBe("£900.00, with no VAT");
    expect(priceWords(NONE_CARRIED)).toBe("£900.00, with no VAT");
    expect(rows(NONE_CARRIED)).toEqual(["Meeting room | - | £450.00 | £900.00"]);
  });
});

describe("a line of a contract's price", () => {
  it("says the number it is counted for, whichever that is, and none for one that is counted once", () => {
    const line = (description: string, quantity: number, unitAmountMinor: number): QuoteSnapshotLineItem => ({ description, quantity, unitAmountMinor, lineTotalMinor: quantity * unitAmountMinor });
    expect(contractLineWords(NOTHING_SAID, line("Wedding dinner", 1100, 6_500))).toBe("Wedding dinner × 1,100: £71,500.00");
    expect(contractLineWords(NOTHING_SAID, line("Children's menu", 26, 2_250))).toBe("Children's menu × 26: £585.00");
    expect(contractLineWords(NOTHING_SAID, line("Grand Hall hire", 1, 240_000))).toBe("Grand Hall hire: £2,400.00");
  });
});

describe("the made-up quotes these are read from", () => {
  it("are ones a version can hold", () => {
    for (const quote of [NOTHING_SAID, NOT_REGISTERED, ONE_RATE, VAT_INCLUDED, VAT_ADDED, TWO_RATES_ADDED, NONE_CARRIED]) expect(QuoteSnapshotSchema.parse(quote)).toEqual(quote);
  });
});
