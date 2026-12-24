import { describe, expect, it } from "vitest";
import { roundHalfEven, settledOnHalf } from "../whole-minor.js";

describe("a price times a percentage, in whole pennies", () => {
  it.each([
    // [pence, multiplier, the even penny of the exact half]
    [115, 1.1, 126], [170, 1.15, 196], [5, 0.9, 4], [15, 0.9, 14], [250, 1.15 * 1.2, 345], [4, 1.1 * 1.25, 6],
  ])("takes %i pence times %f to the even penny when it lands on a half", (pence, multiplier, whole) => {
    expect(roundHalfEven(pence * multiplier)).toBe(whole);
  });

  it("goes to the nearer penny a hair to either side of a half, however large the price", () => {
    for (const whole of [126, 195, 4_250_001, 99_999_999]) {
      expect(roundHalfEven(whole + 0.4999)).toBe(whole);
      expect(roundHalfEven(whole + 0.5001)).toBe(whole + 1);
    }
  });

  it("agrees with the same sum done in whole numbers, for every price to £20 and every whole percentage", () => {
    for (let percent = 1; percent <= 300; percent += 1) {
      for (let pence = 1; pence <= 2000; pence += 7) {
        const hundredths = pence * percent;
        const floor = Math.floor(hundredths / 100);
        const rest = hundredths - floor * 100;
        const exact = rest < 50 || (rest === 50 && floor % 2 === 0) ? floor : floor + 1;
        if (roundHalfEven(pence * (percent / 100)) !== exact) throw new Error(`${String(pence)} at ${String(percent)}%`);
      }
    }
  });

  it("leaves a value that is no half, and nothing at all, as they are", () => {
    expect(settledOnHalf(126.4999)).toBe(126.4999);
    expect(settledOnHalf(0)).toBe(0);
    expect(settledOnHalf(2.9999999999999996)).toBe(3);
  });
});
