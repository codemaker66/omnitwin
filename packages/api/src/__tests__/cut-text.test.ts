import { describe, expect, it } from "vitest";
import { cutToCharacters } from "../lib/cut-text.js";

describe("cutToCharacters", () => {
  it("keeps every character the column holds, and never half of one", () => {
    const name = `${"a".repeat(150)}${"\u{1F339}".repeat(50)}`;
    expect(name.length).toBe(250);
    expect(cutToCharacters(name, 200)).toBe(name);
    expect(cutToCharacters(`${name}b`, 200)).toBe(name);
    expect(cutToCharacters("Ann", 200)).toBe("Ann");
    expect(cutToCharacters("abcdef", 3)).toBe("abc");
  });
});
