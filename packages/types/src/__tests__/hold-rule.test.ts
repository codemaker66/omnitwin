import { describe, expect, it } from "vitest";
import { HoldRuleStandingSchema, SaveHoldRuleSchema, ruledDecision, ruledNextStep, type HoldRule } from "../hold-rule.js";

// ---------------------------------------------------------------------------
// The venue's rule for a new hold (T-1157): what can be a rule, and the dates a
// hold gets from it. The dates are written out by hand from a calendar, in
// universal time, so that a clock change shows in the hour.
// ---------------------------------------------------------------------------

const GLASGOW = "Europe/London";
const FORTNIGHT: HoldRule = {
  decideDays: 14, decideTime: "12:00", nextStep: "Ring to ask how they are getting on", nextStepDaysBefore: 2, fridayBefore: true,
};

/** Both dates as a hold gets them, the next step counted back from the decision. */
function dates(rule: Partial<HoldRule>, placed: string, starts: string | null, timeZone = GLASGOW): readonly [decision: string | null, next: string | null, beforeStart: boolean] {
  const whole = { ...FORTNIGHT, ...rule };
  const nowMs = Date.parse(placed);
  const { ms, beforeStart } = ruledDecision(whole, { nowMs, startMs: starts === null ? null : Date.parse(starts), timeZone });
  const next = ms === null ? null : ruledNextStep(whole, { nowMs, decisionMs: ms, timeZone });
  const iso = (at: number | null): string | null => (at === null ? null : new Date(at).toISOString().replace(":00.000Z", "Z"));
  return [iso(ms), iso(next), beforeStart];
}

describe("the dates a hold gets from the venue's rule", () => {
  it.each<[what: string, rule: Partial<HoldRule>, placed: string, starts: string | null, decision: string | null, next: string | null]>([
    ["a fortnight on, and the Wednesday before", {}, "2027-01-01T10:00Z", "2027-06-19T17:00Z", "2027-01-15T12:00Z", "2027-01-13T12:00Z"],
    ["one with no day of its own yet", {}, "2027-01-01T10:00Z", null, "2027-01-15T12:00Z", "2027-01-13T12:00Z"],
    // The clocks go forward on Sunday 28 March 2027 and back on Sunday 31 October 2027.
    ["across the clocks going forward: still 12:00", {}, "2027-03-15T09:00Z", null, "2027-03-29T11:00Z", "2027-03-26T12:00Z"],
    ["across the clocks going back: still 12:00", {}, "2027-10-18T08:00Z", null, "2027-11-01T12:00Z", "2027-10-29T11:00Z"],
    ["on a time the clocks skip: the first one there is", { decideTime: "01:30", fridayBefore: false }, "2027-03-14T09:00Z", null, "2027-03-28T01:30Z", "2027-03-26T01:30Z"],
    ["on a time that comes twice: the second", { decideTime: "01:30", fridayBefore: false }, "2027-10-17T09:00Z", null, "2027-10-31T01:30Z", "2027-10-29T00:30Z"],
    ["in a leap year, on its 29th", {}, "2028-02-15T10:00Z", null, "2028-02-29T12:00Z", "2028-02-25T12:00Z"],
    ["in a year without one", {}, "2027-02-15T10:00Z", null, "2027-03-01T12:00Z", "2027-02-26T12:00Z"],
    ["over the turn of the year", {}, "2026-12-21T10:00Z", null, "2027-01-04T12:00Z", "2027-01-01T12:00Z"],
    ["from a Saturday: the Friday before", {}, "2027-01-02T10:00Z", null, "2027-01-15T12:00Z", "2027-01-13T12:00Z"],
    ["from a Sunday: the same Friday", {}, "2027-01-03T10:00Z", null, "2027-01-15T12:00Z", "2027-01-13T12:00Z"],
    ["from a Saturday, at a venue that works weekends", { fridayBefore: false }, "2027-01-02T10:00Z", null, "2027-01-16T12:00Z", "2027-01-14T12:00Z"],
    // In summer the venue's day begins an hour before the universal one.
    ["late on the last evening of June", {}, "2027-06-30T22:30Z", null, "2027-07-14T11:00Z", "2027-07-12T11:00Z"],
    ["an hour later, on the first of July", {}, "2027-06-30T23:30Z", null, "2027-07-15T11:00Z", "2027-07-13T11:00Z"],
    ["with the next step on the day of the decision", { nextStepDaysBefore: 0 }, "2027-01-01T10:00Z", null, "2027-01-15T12:00Z", "2027-01-15T12:00Z"],
  ])("%s", (_what, rule, placed, starts, decision, next) => {
    expect(dates(rule, placed, starts)).toEqual([decision, next, false]);
  });

  it.each<[what: string, rule: Partial<HoldRule>, placed: string, starts: string, decision: string | null, next: string | null, beforeStart: boolean]>([
    ["a day after the rule's: nothing is brought forward", {}, "2027-01-01T10:00Z", "2027-01-16T17:00Z", "2027-01-15T12:00Z", "2027-01-13T12:00Z", false],
    ["on the rule's own day: the day before it", {}, "2027-01-01T10:00Z", "2027-01-15T17:00Z", "2027-01-14T12:00Z", "2027-01-12T12:00Z", true],
    ["on a Tuesday sooner than that: the Monday, and the Friday before", {}, "2027-01-01T10:00Z", "2027-01-12T18:00Z", "2027-01-11T12:00Z", "2027-01-08T12:00Z", true],
    ["on a Monday: not its Sunday, the Friday", {}, "2027-01-01T10:00Z", "2027-01-11T18:00Z", "2027-01-08T12:00Z", "2027-01-06T12:00Z", true],
    ["half an hour into a day: the day before all the same", {}, "2027-01-01T10:00Z", "2027-01-12T00:30Z", "2027-01-11T12:00Z", "2027-01-08T12:00Z", true],
    ["tomorrow, before noon: noon today, and no time for the step before it", {}, "2027-01-01T11:00Z", "2027-01-02T18:00Z", "2027-01-01T12:00Z", null, true],
    ["tomorrow, after noon: nothing", {}, "2027-01-01T13:00Z", "2027-01-02T18:00Z", null, null, true],
    ["at noon itself: nothing, for that moment is not still to come", {}, "2027-01-01T12:00Z", "2027-01-02T18:00Z", null, null, true],
    ["today: nothing", {}, "2027-01-01T10:00Z", "2027-01-01T18:00Z", null, null, true],
    ["last week, put in late: nothing", {}, "2027-01-01T10:00Z", "2026-12-24T18:00Z", null, null, true],
    ["on Monday, from a Saturday: its Friday has passed", {}, "2027-01-02T10:00Z", "2027-01-04T18:00Z", null, null, true],
    // The day before it and the rule's own day are that one Friday, so nothing comes sooner.
    ["on the Saturday that the rule's days end on: the Friday, as without a booking", {}, "2027-01-02T10:00Z", "2027-01-16T17:00Z", "2027-01-15T12:00Z", "2027-01-13T12:00Z", false],
    ["on that Saturday, at a venue that works weekends", { fridayBefore: false }, "2027-01-02T10:00Z", "2027-01-16T17:00Z", "2027-01-15T12:00Z", "2027-01-13T12:00Z", true],
  ])("starting %s", (_what, rule, placed, starts, decision, next, beforeStart) => {
    expect(dates(rule, placed, starts)).toEqual([decision, next, beforeStart]);
  });

  it("gives none where a short rule falls on a weekend whose Friday has passed", () => {
    const nextDay = { decideDays: 1, nextStepDaysBefore: 0 };
    expect(dates(nextDay, "2027-01-01T15:00Z", null)).toEqual([null, null, false]);
    expect(dates({ ...nextDay, fridayBefore: false }, "2027-01-01T15:00Z", null)).toEqual(["2027-01-02T12:00Z", "2027-01-02T12:00Z", false]);
  });

  it("counts by the venue's own clock, wherever the venue is", () => {
    // Ten in the evening of 31 December in New York is three in the morning of 1 January in Glasgow.
    expect(dates({}, "2027-01-01T03:00Z", null, "America/New_York")).toEqual(["2027-01-14T17:00Z", "2027-01-12T17:00Z", false]);
    expect(dates({}, "2027-01-01T03:00Z", null)).toEqual(["2027-01-15T12:00Z", "2027-01-13T12:00Z", false]);
  });

  it("counts the next step back from a decision somebody chose, and never puts it after that", () => {
    const next = (decision: string, rule: Partial<HoldRule> = {}, placed = "2027-01-01T10:00Z"): string | null => {
      const ms = ruledNextStep({ ...FORTNIGHT, ...rule }, { nowMs: Date.parse(placed), decisionMs: Date.parse(decision), timeZone: GLASGOW });
      return ms === null ? null : new Date(ms).toISOString();
    };
    expect(next("2027-01-21T16:30Z")).toBe("2027-01-19T12:00:00.000Z");
    // Decided at nine that morning, a step due the same day at noon would come too late.
    expect(next("2027-01-21T09:00Z", { nextStepDaysBefore: 0 })).toBe("2027-01-21T09:00:00.000Z");
    expect(next("2027-01-02T16:30Z")).toBeNull();
  });

  it("keeps to its promises on every day of three years, for every hour a hold is placed", () => {
    const wall = new Intl.DateTimeFormat("sv-SE", { timeZone: GLASGOW, dateStyle: "short", timeStyle: "short" });
    const rules: readonly HoldRule[] = [FORTNIGHT, { ...FORTNIGHT, decideDays: 3, fridayBefore: false }, { ...FORTNIGHT, decideDays: 7, decideTime: "17:30", nextStepDaysBefore: 6 }];
    const DAY = 86_400_000;
    for (let day = 0; day < 1_096; day += 1) {
      const nowMs = Date.parse("2026-12-28T00:00Z") + day * DAY + (day % 24) * 3_600_000 + 17 * 60_000;
      const startMs = nowMs + (day % 40) * DAY + 5 * 3_600_000;
      for (const rule of rules) {
        const { ms } = ruledDecision(rule, { nowMs, startMs, timeZone: GLASGOW });
        if (ms === null) continue;
        const said = `placed ${new Date(nowMs).toISOString()}, starting ${new Date(startMs).toISOString()}`;
        expect(ms, said).toBeGreaterThan(nowMs);
        expect(wall.format(ms).slice(0, 10) < wall.format(startMs).slice(0, 10), said).toBe(true);
        expect(wall.format(ms).slice(11), said).toBe(rule.decideTime);
        if (rule.fridayBefore) expect(["Sat", "Sun"], said).not.toContain(new Intl.DateTimeFormat("en-GB", { timeZone: GLASGOW, weekday: "short" }).format(ms));
        const next = ruledNextStep(rule, { nowMs, decisionMs: ms, timeZone: GLASGOW });
        if (next === null) continue;
        expect(next, said).toBeGreaterThan(nowMs);
        expect(next, said).toBeLessThanOrEqual(ms);
      }
    }
  });
});

describe("what can be a venue's rule for a new hold", () => {
  const saved = (change: Record<string, unknown>): boolean => SaveHoldRuleSchema.safeParse({ rule: { ...FORTNIGHT, ...change }, seen: 0 }).success;

  it("takes a whole rule or none, and says what it was made over", () => {
    expect(saved({})).toBe(true);
    expect(SaveHoldRuleSchema.safeParse({ rule: null, seen: 4 }).success).toBe(true);
    expect(SaveHoldRuleSchema.safeParse({ rule: FORTNIGHT }).success).toBe(false);
    expect(SaveHoldRuleSchema.safeParse({ rule: FORTNIGHT, seen: -1 }).success).toBe(false);
    for (const left of Object.keys(FORTNIGHT)) expect([left, saved({ [left]: undefined }), saved({ [left]: null })]).toEqual([left, false, false]);
    expect(saved({ lapsesByItself: true })).toBe(false);
  });

  it.each<[what: string, change: Record<string, unknown>, taken: boolean]>([
    ["one day to decide", { decideDays: 1, nextStepDaysBefore: 0 }, true],
    ["no day to decide", { decideDays: 0, nextStepDaysBefore: 0 }, false],
    ["a year to decide", { decideDays: 365 }, true],
    ["longer than a year", { decideDays: 366 }, false],
    ["half a day", { decideDays: 1.5 }, false],
    ["the first minute of a day", { decideTime: "00:00" }, true],
    ["the last minute of a day", { decideTime: "23:59" }, true],
    ["a time that is none", { decideTime: "24:00" }, false],
    ["a time with seconds", { decideTime: "12:00:00" }, false],
    ["no time", { decideTime: "" }, false],
    ["a next step of nothing but spaces", { nextStep: "   " }, false],
    ["the longest next step", { nextStep: "a".repeat(200) }, true],
    ["a longer one", { nextStep: "a".repeat(201) }, false],
    ["a next step that cannot be stored", { nextStep: "Ring\u0000" }, false],
    ["a card number for a next step", { nextStep: "Charge 4242 4242 4242 4242" }, false],
    ["a next step the day after it is placed", { nextStepDaysBefore: 13 }, true],
    ["a next step on the day it is placed", { nextStepDaysBefore: 14 }, false],
    ["a next step after the decision", { nextStepDaysBefore: -1 }, false],
  ])("%s", (_what, change, taken) => {
    expect(saved(change)).toBe(taken);
  });

  it("is read with the venue's clock, and with a word of a newer server left out", () => {
    const standing = { rule: { ...FORTNIGHT, newer: 1 }, revision: 2, changedBy: "Moira Brown", changedAt: "2026-12-12T09:30:00.000Z", timeZone: GLASGOW };
    expect(HoldRuleStandingSchema.parse(standing)).toEqual({ ...standing, rule: FORTNIGHT });
    expect(HoldRuleStandingSchema.safeParse({ ...standing, timeZone: undefined }).success).toBe(false);
  });
});
