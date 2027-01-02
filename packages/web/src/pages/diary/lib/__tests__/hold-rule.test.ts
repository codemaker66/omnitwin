import { describe, expect, it } from "vitest";
import type { HoldRule } from "@omnitwin/types";
import { initialDrawerForm, type DrawerForm } from "../drawer-form.js";
import { holdSays, ruledHold, type HoldRuleReading, type RuledField } from "../hold-rule.js";

// ---------------------------------------------------------------------------
// A new hold's details from the venue's rule (T-1157): what is filled in, what
// the one line says of it, and what is left alone. The dates' own arithmetic
// is held in @omnitwin/types (hold-rule.test.ts).
// ---------------------------------------------------------------------------

const RULE: HoldRule = { decideDays: 14, decideTime: "12:00", nextStep: "Ring to ask how they are getting on", nextStepDaysBefore: 2, fridayBefore: true };
const SET: HoldRuleReading = { kind: "set", rule: RULE, timeZone: "Europe/London" };
const NOW = Date.parse("2027-01-01T10:00:00.000Z");
const FORM = initialDrawerForm({ kind: "create", spaceId: "room", dayStartMs: Date.parse("2027-06-18T23:00:00.000Z"), ownerUserId: "owner" });

const hold = (typed: Partial<DrawerForm> = {}, own: readonly RuledField[] = [], reading: HoldRuleReading | null = SET, nowMs = NOW) =>
  ruledHold(reading, { ...FORM, ...typed }, new Set(own), nowMs);
const FILLED = { decisionAt: "2027-01-15T12:00", nextAction: RULE.nextStep, nextActionDueAt: "2027-01-13T12:00" };

describe("a new hold's details, from the venue's rule", () => {
  it("fills in all three, and says where they come from", () => {
    expect(hold()).toEqual({ filled: FILLED, line: "Filled in from the venue's rule for holds. A change here is for this hold only." });
    // One with no start of its own yet, and one whose start is half typed.
    for (const startsAt of ["", "0002-06-19T17:00"]) expect(hold({ startsAt }).filled).toEqual(FILLED);
  });

  it("follows the booking's start, never later than the day before it, and says that it is sooner", () => {
    expect(hold({ startsAt: "2027-01-12T18:00" })).toEqual({
      filled: { ...FILLED, decisionAt: "2027-01-11T12:00", nextActionDueAt: "2027-01-08T12:00" },
      line: "Filled in from the venue's rule for holds, but sooner than it says: this booking is close.",
    });
  });

  it("leaves both dates empty where the booking is too close, and says why", () => {
    expect(hold({ startsAt: "2027-01-01T18:00" })).toEqual({
      filled: { nextAction: RULE.nextStep }, line: "This booking is too close for the venue's rule to give a date. The dates are yours to choose.",
    });
  });

  it("says when the day the rule gives has gone by, for the decision and for the next action", () => {
    const short: HoldRuleReading = { ...SET, rule: { ...RULE, decideDays: 1, nextStepDaysBefore: 0 } };
    // A Saturday: the day after is the Sunday, whose Friday has gone.
    expect(hold({}, [], short, Date.parse("2027-01-02T10:00:00.000Z"))).toEqual({
      filled: { nextAction: RULE.nextStep }, line: "The day the venue's rule gives has passed already. The dates are yours to choose.",
    });
    expect(hold({ startsAt: "2027-01-05T18:00" })).toEqual({
      filled: { decisionAt: "2027-01-04T12:00", nextAction: RULE.nextStep, nextActionDueAt: "2027-01-01T12:00" },
      line: "Filled in from the venue's rule for holds, but sooner than it says: this booking is close.",
    });
    expect(hold({ startsAt: "2027-01-05T18:00" }, [], SET, Date.parse("2027-01-01T14:00:00.000Z"))).toEqual({
      filled: { decisionAt: "2027-01-04T12:00", nextAction: RULE.nextStep },
      line: "From the venue's rule for holds, but its day for the next action has passed: choose one.",
    });
  });

  it("leaves alone what the person has changed, and says which are the rule's", () => {
    // A decision of their own: the next step is counted back from it.
    expect(hold({ decisionAt: "2027-01-21T16:30" }, ["decisionAt"])).toEqual({
      filled: { nextAction: RULE.nextStep, nextActionDueAt: "2027-01-19T12:00" }, line: "From the venue's rule for holds: next action and next action due.",
    });
    expect(hold({ nextAction: "" }, ["nextAction"])).toEqual({
      filled: { decisionAt: FILLED.decisionAt, nextActionDueAt: FILLED.nextActionDueAt }, line: "From the venue's rule for holds: decision date and next action due.",
    });
    expect(hold({ decisionAt: "" }, ["decisionAt"])).toEqual({ filled: { nextAction: RULE.nextStep }, line: "From the venue's rule for holds: next action." });
    expect(hold({ decisionAt: "2027-01-21T16:30", nextActionDueAt: "" }, ["decisionAt", "nextAction", "nextActionDueAt"])).toEqual({ filled: {}, line: null });
  });

  it("fills in nothing where there is no rule or none was read, and says so only of one that could not be", () => {
    for (const reading of [null, { kind: "none" }, { kind: "reading" }] as const) expect(hold({}, [], reading)).toEqual({ filled: {}, line: null });
    expect(hold({}, [], { kind: "unread" })).toEqual({ filled: {}, line: "The venue's rule for holds could not be read. These details are yours to fill in." });
  });

  it("says beside the button what will be kept, for whoever has not scrolled to it", () => {
    expect(holdSays({ ...FORM, ...FILLED }, NOW)).toBe("Decide by Fri 15 Jan, 12:00. Next action by Wed 13 Jan.");
    expect(holdSays({ ...FORM, ...FILLED, nextActionDueAt: "" }, NOW)).toBe("Decide by Fri 15 Jan, 12:00.");
    expect(holdSays({ ...FORM, ...FILLED, decisionAt: "" }, NOW)).toBeNull();
    expect(holdSays({ ...FORM, ...FILLED }, Date.parse("2026-12-28T10:00:00.000Z"))).toBe("Decide by Fri 15 Jan 2027, 12:00. Next action by Wed 13 Jan 2027.");
  });
});
