import { describe, expect, it } from "vitest";
import { followUpTitle } from "../services/deal-next-action.js";

// A deal's next step holds 500 characters and its first follow-up's title 200.

describe("a next step as its follow-up's title", () => {
  it("is the step itself while it fits, to the last character", () => {
    expect(followUpTitle("Ring Elaine on Monday")).toBe("Ring Elaine on Monday");
    expect(followUpTitle("x".repeat(200))).toBe("x".repeat(200));
  });

  it("is cut at a word and marked as cut when it does not fit", () => {
    const step = `${"word ".repeat(39)}another and more`;
    expect(step.length).toBeGreaterThan(200);
    expect(followUpTitle(step)).toBe(`${"word ".repeat(39).trimEnd()}…`);
  });

  it("is cut where it must be when there is no word to cut at, never through a character", () => {
    expect(followUpTitle("x".repeat(201))).toBe(`${"x".repeat(199)}…`);
    // The 199th place is the first half of a two-part character.
    const title = followUpTitle(`${"x".repeat(198)}\u{1F382}${"x".repeat(50)}`);
    expect(title).toBe(`${"x".repeat(198)}…`);
    expect(title.length).toBeLessThanOrEqual(200);
  });
});
