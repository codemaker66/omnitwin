import { CONFIGURATION_REVIEW_STATUSES, type ConfigurationReviewStatus } from "@omnitwin/types";
import { describe, expect, it } from "vitest";
import { sentAtOf, venueNoteOf } from "../services/plan-review-facts.js";

// ---------------------------------------------------------------------------
// What a review has left on a plan, as its planner is told it (T-1052): of all
// eight states a review can stand in, written down one by one. No database:
// plan-load-postgres.test.ts and plan-state-postgres.test.ts hold the two
// answers to it.
// ---------------------------------------------------------------------------

const SENT = new Date("2026-12-24T09:30:00.123Z");
const WORDS = "Please move the bar off the fire exit";

/** What `tell` says in each state, in the states' own order. */
const inEveryState = <T>(tell: (status: ConfigurationReviewStatus) => T): readonly (readonly [ConfigurationReviewStatus, T])[] =>
  CONFIGURATION_REVIEW_STATUSES.map((status) => [status, tell(status)] as const);

describe("what a review has left on a plan", () => {
  it("a note is the venue's only after it asked for changes or said no", () => {
    // The plan's row keeps one note for every move of its review: what an organiser writes when they send the plan
    // or take it back stands where the venue's answer does.
    expect(inEveryState((status) => venueNoteOf(status, WORDS))).toEqual([
      ["draft", null], ["submitted", null], ["under_review", null], ["approved", null],
      ["rejected", WORDS], ["changes_requested", WORDS], ["withdrawn", null], ["archived", null],
    ]);
    expect(inEveryState((status) => venueNoteOf(status, null)).filter(([, note]) => note !== null)).toEqual([]);
  });

  it("a plan taken back or sent back has no time of sending", () => {
    // The time of a send is never taken off the plan's row, so it is still there when the plan is its planner's again.
    const sent = SENT.toISOString();
    expect(inEveryState((status) => sentAtOf(status, SENT))).toEqual([
      ["draft", null], ["submitted", sent], ["under_review", sent], ["approved", sent],
      ["rejected", null], ["changes_requested", null], ["withdrawn", null], ["archived", sent],
    ]);
    // A plan whose sending nobody recorded is not said to have been sent at some other time.
    expect(inEveryState((status) => sentAtOf(status, null)).filter(([, at]) => at !== null)).toEqual([]);
  });
});
