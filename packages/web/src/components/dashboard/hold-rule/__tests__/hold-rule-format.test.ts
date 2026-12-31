import { describe, expect, it } from "vitest";
import type { HoldRule } from "@omnitwin/types";
import { draftOf, mistakesOf, placedToday, ruleOf, standingWords, type HoldRuleDraft } from "../hold-rule-format.js";

// ---------------------------------------------------------------------------
// The venue's rule for a new hold as its page reads and says it (T-1157): what
// is wrong with a field, and what a hold placed now would say, with real dates.
// ---------------------------------------------------------------------------

const RULE: HoldRule = { decideDays: 14, decideTime: "12:00", nextStep: "Ring to ask how they are getting on", nextStepDaysBefore: 2, fridayBefore: true };
const TYPED = draftOf(RULE);
const GLASGOW = "Europe/London";

describe("the rule as it is typed", () => {
  it("starts empty where the venue has set nothing, and as it stands where it has", () => {
    expect(draftOf(null)).toEqual({ decideDays: "", decideTime: "", nextStep: "", nextStepDaysBefore: "", fridayBefore: false });
    expect(TYPED).toEqual({ ...RULE, decideDays: "14", nextStepDaysBefore: "2" });
    expect(ruleOf(TYPED)).toEqual(RULE);
    expect(ruleOf({ ...TYPED, decideDays: " 7 ", nextStep: "  Write to them " })).toEqual({ ...RULE, decideDays: 7, nextStep: "Write to them" });
  });

  it("says everything that is missing at once", () => {
    expect(mistakesOf(draftOf(null))).toEqual({
      decideDays: "Write a whole number of days, from 1 to 365.",
      decideTime: "Give a time of day.",
      nextStep: "Write what is done next.",
      nextStepDaysBefore: "Write a whole number of days: 0 is the day of the decision.",
    });
    expect(ruleOf(draftOf(null))).toBeNull();
  });

  it.each<[change: Partial<HoldRuleDraft>, field: keyof HoldRuleDraft, said: RegExp]>([
    [{ decideDays: "0", nextStepDaysBefore: "0" }, "decideDays", /from 1 to 365\.$/u],
    [{ decideDays: "366" }, "decideDays", /from 1 to 365\.$/u],
    [{ decideDays: "two weeks" }, "decideDays", /from 1 to 365\.$/u],
    [{ decideDays: "7.5" }, "decideDays", /from 1 to 365\.$/u],
    [{ decideTime: "" }, "decideTime", /^Give a time of day\.$/u],
    [{ nextStep: "   " }, "nextStep", /^Write what is done next\.$/u],
    [{ nextStep: "Charge 4242 4242 4242 4242" }, "nextStep", /^This looks like a card number/u],
    [{ nextStep: "a".repeat(201) }, "nextStep", /^Keep it to 200 characters\.$/u],
    [{ nextStepDaysBefore: "" }, "nextStepDaysBefore", /^Write a whole number of days/u],
    [{ nextStepDaysBefore: "14" }, "nextStepDaysBefore", /so write fewer than 14 days\.$/u],
    [{ decideDays: "1", nextStepDaysBefore: "1" }, "nextStepDaysBefore", /so write fewer than 1 day\.$/u],
  ])("says what is wrong with %o, and nothing of the rest", (change, field, said) => {
    const draft = { ...TYPED, ...change };
    expect(Object.keys(mistakesOf(draft))).toEqual([field]);
    expect(mistakesOf(draft)[field]).toMatch(said);
    expect(ruleOf(draft)).toBeNull();
  });
});

describe("what a hold placed now would say", () => {
  const at = (iso: string, change: Partial<HoldRuleDraft> = {}, timeZone = GLASGOW): string => placedToday({ ...TYPED, ...change }, Date.parse(iso), timeZone);

  it.each<[what: string, said: string, placed: string, change?: Partial<HoldRuleDraft>, timeZone?: string]>([
    ["a fortnight on", "A hold placed today: decide by Friday 15 January, 12:00. Next: Ring to ask how they are getting on, by Wednesday 13 January.", "2027-01-01T10:00Z"],
    ["with the year where it is another", "A hold placed today: decide by Monday 11 January 2027, 12:00. Next: Ring to ask how they are getting on, by Friday 8 January 2027.", "2026-12-28T10:00Z"],
    ["at the venue's own hour in summer", "A hold placed today: decide by Friday 15 July, 12:00. Next: Ring to ask how they are getting on, by Wednesday 13 July.", "2033-07-01T10:00Z"],
    ["on another venue's calendar", "A hold placed today: decide by Thursday 14 January 2027, 12:00. Next: Ring to ask how they are getting on, by Tuesday 12 January 2027.", "2027-01-01T03:00Z", {}, "America/New_York"],
    ["with a full stop of the venue's own", "A hold placed today: decide by Friday 15 January, 12:00. Next: Ring them, by Wednesday 13 January.", "2027-01-01T10:00Z", { nextStep: "Ring them." }],
    ["where the Friday before has gone", "A hold placed today: no date, for the Friday before has passed. Whoever places it chooses one.", "2027-01-02T10:00Z", { decideDays: "1", nextStepDaysBefore: "0" }],
    ["while something is missing", "With all of it filled in, this says what a hold placed today would get.", "2027-01-01T10:00Z", { decideTime: "" }],
  ])("%s", (_what, said, placed, change, timeZone) => {
    expect(at(placed, change, timeZone)).toBe(said);
  });

  it("says that the next step's day has gone where it has", () => {
    // Placed on a Thursday afternoon: decided on the Friday, and due the noon before it was placed.
    expect(at("2027-01-07T15:00Z", { decideDays: "2", nextStepDaysBefore: "1" }))
      .toBe("A hold placed today: decide by Friday 8 January, 12:00. Next: Ring to ask how they are getting on, on a day that whoever places it chooses, for the rule’s has passed.");
  });
});

describe("what the venue does now", () => {
  const says = (rule: HoldRule | null): string => standingWords({ rule, revision: 1, changedBy: null, changedAt: null, timeZone: GLASGOW });

  it("is said in plain words, for a rule and for none", () => {
    expect(says(null)).toBe("No rule is set. Whoever places a hold fills in its decision date and next action.");
    expect(says(RULE)).toBe("A client has 14 days to decide, until 12:00 on the last. 2 days before: Ring to ask how they are getting on. A date on a Saturday or a Sunday is the Friday before.");
    expect(says({ ...RULE, decideDays: 1, nextStepDaysBefore: 0, nextStep: "Ring them.", fridayBefore: false })).toBe("A client has 1 day to decide, until 12:00 on the last. On that day: Ring them.");
  });
});
