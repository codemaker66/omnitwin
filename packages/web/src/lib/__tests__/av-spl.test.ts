import { describe, it, expect } from "vitest";
import {
  coverageWidthM,
  splAtDistanceDb,
  splFalloffDb,
} from "../av-spl.js";

describe("splFalloffDb", () => {
  it("drops ~6 dB per distance doubling", () => {
    expect(splFalloffDb(1, 2)).toBeCloseTo(6.02, 2);
    expect(splFalloffDb(1, 4)).toBeCloseTo(12.04, 2);
  });
});

describe("splAtDistanceDb", () => {
  it("subtracts the falloff from the 1 m rating", () => {
    expect(splAtDistanceDb(127, 1)).toBe(127);
    expect(splAtDistanceDb(127, 2)).toBeCloseTo(120.98, 2);
  });
});

describe("coverageWidthM", () => {
  it("is 2·d·tan(angle/2)", () => {
    expect(coverageWidthM(12, 90)).toBeCloseTo(24, 5); // tan45 = 1
    expect(coverageWidthM(10, 60)).toBeCloseTo(11.547, 3);
  });
});
