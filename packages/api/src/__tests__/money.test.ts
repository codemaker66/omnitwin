import { describe, it, expect } from "vitest";
import {
  roundToInt,
  poundsToMinor,
  minorToMajor,
  multiplyMinor,
  scaleMinor,
  sumMinor,
} from "../services/money.js";

// Deterministic PRNG (mulberry32) so the randomized property tests are
// reproducible — same seed, same cases, every run.
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe("roundToInt", () => {
  it("half-even rounds ties to the nearest even integer", () => {
    expect(roundToInt(0.5, "half-even")).toBe(0);
    expect(roundToInt(1.5, "half-even")).toBe(2);
    expect(roundToInt(2.5, "half-even")).toBe(2);
    expect(roundToInt(3.5, "half-even")).toBe(4);
  });
  it("supports the other modes", () => {
    expect(roundToInt(2.5, "half-up")).toBe(3);
    expect(roundToInt(2.5, "half-down")).toBe(2);
    expect(roundToInt(2.4, "half-up")).toBe(2);
    expect(roundToInt(2.1, "ceil")).toBe(3);
    expect(roundToInt(2.9, "floor")).toBe(2);
  });
  it("sees an exact half penny that the computer's own fractions hide", () => {
    // 126.50000000000001 and 195.49999999999997 as computed; both are ties.
    expect(roundToInt(115 * 1.1)).toBe(126);
    expect(roundToInt(170 * 1.15)).toBe(196);
    expect(roundToInt(170 * 1.15, "half-up")).toBe(196);
    expect(roundToInt(115 * 1.1, "half-down")).toBe(126);
    // A whole penny is not lifted or dropped by them either.
    expect(roundToInt(110 * 1.1, "ceil")).toBe(121);
    expect(roundToInt(115 * 1.2, "floor")).toBe(138);
  });
  it("passes through exact integers and non-finite input", () => {
    expect(roundToInt(7)).toBe(7);
    expect(roundToInt(Number.NaN)).toBe(0);
  });
});

describe("poundsToMinor / minorToMajor", () => {
  it("converts pounds to exact pence", () => {
    expect(poundsToMinor(12.5)).toBe(1250);
    expect(poundsToMinor(12.55)).toBe(1255);
    expect(poundsToMinor(0.1)).toBe(10);
    expect(poundsToMinor(999.99)).toBe(99999);
    expect(poundsToMinor(0)).toBe(0);
  });
  it("round-trips integer pence back through major units", () => {
    const rng = mulberry32(1);
    for (let n = 0; n < 3000; n += 1) {
      const pence = Math.trunc(rng() * 5_000_00);
      expect(poundsToMinor(minorToMajor(pence))).toBe(pence);
    }
  });
});

describe("multiplyMinor / scaleMinor / sumMinor", () => {
  it("multiplies by an integer quantity exactly", () => {
    expect(multiplyMinor(1250, 17)).toBe(21250);
    expect(multiplyMinor(999, 0)).toBe(0);
  });
  it("rejects a fractional quantity (use scaleMinor)", () => {
    expect(() => multiplyMinor(1250, 4.5)).toThrow(RangeError);
  });
  it("scales by a real factor with one rounding step", () => {
    expect(scaleMinor(1000, 1)).toBe(1000);
    expect(scaleMinor(1000, 1.15)).toBe(1150);
    expect(scaleMinor(100, 0.5)).toBe(50);
    // Exact half-penny ties resolve to the nearest even pence (0.5 is exactly
    // representable, so these products are true ties — unlike 1.15 rates).
    expect(scaleMinor(5, 0.5)).toBe(2); // 2.5 → even → 2
    expect(scaleMinor(15, 0.5)).toBe(8); // 7.5 → even → 8
  });
  it("sums exactly", () => {
    expect(sumMinor([10, 20, 30])).toBe(60);
    expect(sumMinor([])).toBe(0);
  });
});
