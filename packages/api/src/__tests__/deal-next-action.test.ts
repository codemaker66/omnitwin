import { describe, expect, it } from "vitest";
import { followUpTitle, tomorrowAtNoon } from "../services/deal-next-action.js";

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

// A new deal's first step is due at noon on the day after the venue's today.
// The edges are its midnight, the nights its clocks change (a day of 23 or 25
// hours), the end of the year, and a venue whose day is not Greenwich's.

describe("tomorrow at noon, by the venue's clock", () => {
  it.each([
    ["half past midnight on 1 July", "2026-06-30T23:30:00.000Z", "Europe/London", "2026-07-02T11:00:00.000Z"],
    ["a summer morning", "2026-07-01T09:00:00.000Z", "Europe/London", "2026-07-02T11:00:00.000Z"],
    ["a winter morning", "2026-01-14T09:00:00.000Z", "Europe/London", "2026-01-15T12:00:00.000Z"],
    ["the night the clocks go forward", "2026-03-28T23:30:00.000Z", "Europe/London", "2026-03-29T11:00:00.000Z"],
    ["half past midnight, the clocks go back later that night", "2026-10-24T23:30:00.000Z", "Europe/London", "2026-10-26T12:00:00.000Z"],
    ["the last second of the year", "2026-12-31T23:59:59.000Z", "Europe/London", "2027-01-01T12:00:00.000Z"],
    ["still 30 June there", "2026-07-01T02:00:00.000Z", "America/New_York", "2026-07-01T16:00:00.000Z"],
    ["already 2 July there", "2026-07-01T13:00:00.000Z", "Pacific/Auckland", "2026-07-03T00:00:00.000Z"],
  ])("%s (%s, %s) is due %s", (_what, now, timeZone, due) => {
    expect(tomorrowAtNoon(Date.parse(now), timeZone).toISOString()).toBe(due);
  });

  it.each([null, undefined, "", "Nowhere/Nothing"])("goes by Glasgow's clock for a venue whose zone is %j", (timeZone) => {
    // On a summer night, when Glasgow's day is not UTC's.
    expect(tomorrowAtNoon(Date.parse("2026-06-30T23:30:00.000Z"), timeZone).toISOString()).toBe("2026-07-02T11:00:00.000Z");
  });
});
