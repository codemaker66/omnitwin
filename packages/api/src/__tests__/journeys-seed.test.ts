import { decisionAfterStart, rotaInstant, rotaLocalDate, rotaWeekStartOf } from "@omnitwin/types";
import { describe, expect, it } from "vitest";
import { dayOfTheMovedHold, decidedBy } from "../scripts/journeys-seed.js";

const ZONE = "Europe/London";
const QUARTER_HOUR_MS = 15 * 60_000;
const HOUR_MS = 60 * 60_000;

/** Every quarter of an hour for a fortnight from an instant. */
function fortnightFrom(start: string): readonly number[] {
  const from = Date.parse(start);
  return Array.from({ length: 14 * 24 * 4 }, (_, step) => from + step * QUARTER_HOUR_MS);
}

describe("the hold the journey of job 5 moves", () => {
  it.each([
    ["in winter", "2026-12-21T00:00:00Z"],
    ["over the night the clocks go forward", "2027-03-22T00:00:00Z"],
    ["over the night the clocks go back", "2026-10-19T00:00:00Z"],
  ])("is on another day of the week the stack is started in, %s", (_when, start) => {
    for (const now of fortnightFrom(start)) {
      const day = dayOfTheMovedHold(now);
      const noon = rotaInstant(day, 12 * 60, ZONE);
      expect(rotaWeekStartOf(noon, ZONE), new Date(now).toISOString()).toBe(rotaWeekStartOf(now, ZONE));
      expect(day, new Date(now).toISOString()).not.toBe(rotaLocalDate(now, ZONE));
    }
  });

  it("never meets today's records, from an hour before the present to five hours after, before or after its move", () => {
    for (const now of fortnightFrom("2026-12-21T00:00:00Z")) {
      const day = dayOfTheMovedHold(now);
      const from = rotaInstant(day, 12 * 60, ZONE);
      const until = rotaInstant(day, 19 * 60, ZONE);
      expect(until <= now - 2 * HOUR_MS || from >= now + 6 * HOUR_MS, new Date(now).toISOString()).toBe(true);
    }
  });

  it("is decided no later than it starts, as every hold is, and on the day asked for when that is sooner", () => {
    for (const now of fortnightFrom("2026-12-21T00:00:00Z")) {
      const startsAt = new Date(rotaInstant(dayOfTheMovedHold(now), 12 * 60, ZONE));
      expect(decisionAfterStart(decidedBy(startsAt, now + 5 * 24 * HOUR_MS), startsAt), new Date(now).toISOString()).toBe(false);
    }
    const startsAt = new Date("2026-12-24T12:00:00Z");
    expect(decidedBy(startsAt, Date.parse("2026-12-20T12:00:00Z")).toISOString()).toBe("2026-12-20T12:00:00.000Z");
  });

  it.each([
    ["Monday", "2026-12-21T10:00:00Z", "2026-12-22"],
    ["Saturday", "2026-12-26T10:00:00Z", "2026-12-27"],
    ["Sunday", "2026-12-27T10:00:00Z", "2026-12-26"],
    ["the last minute of a Sunday", "2026-12-27T23:59:00Z", "2026-12-26"],
    ["the first minute of a Monday in summer time", "2027-06-13T23:01:00Z", "2027-06-15"],
  ])("on %s is on the day next to it in that week", (_day, now, expected) => {
    expect(dayOfTheMovedHold(Date.parse(now))).toBe(expected);
  });
});
