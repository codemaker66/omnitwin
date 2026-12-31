import { describe, expect, it } from "vitest";
import {
  VAT_TREATMENTS, carriesVat, linePaysMinor, statesVat, vatAddedTo, vatByRate, vatIncludedIn, vatRateOn, type LineVat, type QuoteVat, type VatTreatment,
} from "../vat.js";

// ---------------------------------------------------------------------------
// The sums and what a page reads from them. Money, so every figure here is
// worked by hand or against whole-number arithmetic done another way, never
// against the module itself.
// ---------------------------------------------------------------------------

/** The nearest penny to `share / whole`, an exact half up, in whole numbers of any size. */
function nearest(share: bigint, whole: bigint): bigint {
  const below = share / whole;
  return 2n * (share % whole) >= whole ? below + 1n : below;
}

/** A conference (made up): a room exempt from VAT, lunch and a technician at 20%. */
const CONFERENCE = [
  { words: "Meeting room", lineTotalMinor: 45_000, rate: 0, inside: 0, on: 0 },
  { words: "Lunch", lineTotalMinor: 74_000, rate: 2000, inside: 12_333, on: 14_800 },
  { words: "Technician", lineTotalMinor: 14_000, rate: 2000, inside: 2_333, on: 2_800 },
];

describe("the VAT inside an amount, and the VAT to add to one", () => {
  it("comes to the penny for each line of a quote at more than one rate, either way it is written", () => {
    for (const line of CONFERENCE) {
      expect([line.words, vatIncludedIn(line.lineTotalMinor, line.rate)]).toEqual([line.words, line.inside]);
      expect([line.words, vatAddedTo(line.lineTotalMinor, line.rate)]).toEqual([line.words, line.on]);
    }
  });

  it("is rounded for each line, not for the total, so the lines add up to it", () => {
    // Three lines of £10.13 before VAT: £2.03 each. Of the £30.39 it would be £6.08.
    expect(vatAddedTo(1_013, 2000) * 3).toBe(609);
    expect(vatAddedTo(3_039, 2000)).toBe(608);
    // The conference's £880.00 at 20%: £146.66 by line, £146.67 from the sum.
    expect(vatIncludedIn(74_000, 2000) + vatIncludedIn(14_000, 2000)).toBe(14_666);
    expect(vatIncludedIn(88_000, 2000)).toBe(14_667);
  });

  it("puts an exact half up, and never to the even penny", () => {
    expect(vatAddedTo(10, 500)).toBe(1);
    expect(vatAddedTo(50, 500)).toBe(3);
    // 3p holds exactly half a penny of VAT at 20%, and 9p a penny and a half.
    expect(vatIncludedIn(3, 2000)).toBe(1);
    expect(vatIncludedIn(9, 2000)).toBe(2);
  });

  it("is the nearest penny for every price up to £2,000, at 20%, 17.5% and 5%", () => {
    const wrong: string[] = [];
    for (const rate of [2000, 1750, 500]) {
      const r = BigInt(rate);
      for (let price = 0; price <= 200_000; price += 1) {
        const p = BigInt(price);
        if (BigInt(vatIncludedIn(price, rate)) !== nearest(p * r, 10_000n + r)) wrong.push(`inside ${String(price)} at ${String(rate)}`);
        if (BigInt(vatAddedTo(price, rate)) !== nearest(p * r, 10_000n)) wrong.push(`on ${String(price)} at ${String(rate)}`);
      }
    }
    expect(wrong).toEqual([]);
  });

  it("is exact at the largest line a quote can hold", () => {
    for (const price of [100_000_000, 99_999_999, 99_999_997]) {
      for (const rate of [2000, 500]) {
        const p = BigInt(price);
        const r = BigInt(rate);
        expect(BigInt(vatIncludedIn(price, rate))).toBe(nearest(p * r, 10_000n + r));
        expect(BigInt(vatAddedTo(price, rate))).toBe(nearest(p * r, 10_000n));
      }
    }
  });

  it("is nothing at no rate", () => {
    expect(vatIncludedIn(45_000, 0)).toBe(0);
    expect(vatAddedTo(45_000, 0)).toBe(0);
  });
});

const at = (treatment: VatTreatment, rateBasisPoints: number, vatMinor: number): LineVat => ({ treatment, rateBasisPoints, vatMinor });

describe("the rate of a day", () => {
  it.each<[VatTreatment, number]>([["standard", 2000], ["reduced", 500], ["zero", 0], ["exempt", 0], ["outside", 0]])("%s is at %i", (treatment, rate) => {
    expect(vatRateOn(treatment, "2026-12-28")).toBe(rate);
  });

  it("turns on the day a new rate begins, and not the day before or after", () => {
    expect(["2011-01-03", "2011-01-04", "2011-01-05"].map((day) => vatRateOn("standard", day))).toEqual([1750, 2000, 2000]);
  });
});

describe("what a page reads from a quote's VAT", () => {
  it("keeps five words apart, three of which come to nothing", () => {
    expect(VAT_TREATMENTS).toEqual(["standard", "reduced", "zero", "exempt", "outside"]);
    expect(VAT_TREATMENTS.filter(carriesVat)).toEqual(["standard", "reduced"]);
  });

  it("states it only where the quote says how its lines stand with it", () => {
    const vat = (basis: QuoteVat["basis"]): { readonly vat: QuoteVat } => ({ vat: { basis, vatMinor: 0 } });
    expect(statesVat({})).toBe(false);
    expect(statesVat(vat("not_registered"))).toBe(false);
    expect(statesVat(vat("included"))).toBe(true);
    expect(statesVat(vat("added"))).toBe(true);
  });

  it("puts a line's VAT on what the client pays only where the lines are written before it", () => {
    const line = { lineTotalMinor: 74_000, vat: at("standard", 2000, 14_800) };
    expect(linePaysMinor({ vat: { basis: "added", vatMinor: 14_800 } }, line)).toBe(88_800);
    expect(linePaysMinor({ vat: { basis: "included", vatMinor: 12_333 } }, { ...line, vat: at("standard", 2000, 12_333) })).toBe(74_000);
    expect(linePaysMinor({}, { lineTotalMinor: 74_000 })).toBe(74_000);
  });

  it("adds a quote's VAT up at each rate, the highest first, and leaves out a rate that comes to nothing", () => {
    expect(vatByRate({ lineItems: [
      { lineTotalMinor: 10_000, vat: at("reduced", 500, 500) },
      { lineTotalMinor: 74_000, vat: at("standard", 2000, 14_800) },
      { lineTotalMinor: 45_000, vat: at("exempt", 0, 0) },
      { lineTotalMinor: 14_000, vat: at("standard", 2000, 2_800) },
    ] })).toEqual([{ rateBasisPoints: 2000, vatMinor: 17_600 }, { rateBasisPoints: 500, vatMinor: 500 }]);
    expect(vatByRate({ lineItems: [{ lineTotalMinor: 0, vat: at("standard", 2000, 0) }, { lineTotalMinor: 45_000 }] })).toEqual([]);
  });
});
