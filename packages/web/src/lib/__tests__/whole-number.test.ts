import { describe, expect, it } from "vitest";
import { wholeNumber } from "../whole-number.js";

describe("wholeNumber", () => {
  it.each([["1e2", 100], ["3e2", 300], [" 40 ", 40], ["1.0", 1]] as const)("reads %j as the number a number field holds", (text, value) => {
    expect(wholeNumber(text)).toBe(value);
  });

  it.each(["", "  ", "1.5", "abc", "1e400"])("reads no whole number in %j", (text) => {
    expect(wholeNumber(text)).toBeNull();
  });
});
