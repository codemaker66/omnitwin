import { describe, it, expect } from "vitest";
import {
  canTransition,
  getAvailableTransitions,
  CONFIGURATION_REVIEW_STATES,
} from "../../state-machines/config-review.js";

// ---------------------------------------------------------------------------
// getAvailableTransitions
// ---------------------------------------------------------------------------

describe("getAvailableTransitions", () => {
  it("returns planner's options from draft", () => {
    expect(getAvailableTransitions("draft", "planner")).toEqual(["submitted"]);
  });

  it("returns planner's options from submitted (withdraw only)", () => {
    expect(getAvailableTransitions("submitted", "planner")).toEqual(["withdrawn"]);
  });

  it("returns planner's options from under_review (withdraw only)", () => {
    expect(getAvailableTransitions("under_review", "planner")).toEqual(["withdrawn"]);
  });

  it("returns planner's options from changes_requested (submit again, draft, withdraw)", () => {
    const result = getAvailableTransitions("changes_requested", "planner");
    expect(result).toEqual(expect.arrayContaining(["submitted", "draft", "withdrawn"]));
    expect(result).toHaveLength(3);
  });

  it("returns planner's only option from withdrawn: submit again", () => {
    expect(getAvailableTransitions("withdrawn", "planner")).toEqual(["submitted"]);
  });

  it("returns staff's full review options from under_review", () => {
    const result = getAvailableTransitions("under_review", "staff");
    expect(result).toEqual(
      expect.arrayContaining(["approved", "rejected", "changes_requested", "withdrawn"]),
    );
    expect(result).toHaveLength(4);
  });

  it("returns staff's archive option from approved", () => {
    expect(getAvailableTransitions("approved", "staff")).toEqual(["archived"]);
  });

  it("returns no options for hallkeeper in any state", () => {
    for (const s of CONFIGURATION_REVIEW_STATES) {
      expect(getAvailableTransitions(s, "hallkeeper")).toEqual([]);
    }
  });

  it("returns no options for archived, any role", () => {
    for (const role of ["planner", "staff", "admin", "hallkeeper"]) {
      expect(getAvailableTransitions("archived", role)).toEqual([]);
    }
  });

  it("returns all structurally-legal outgoing edges for admin from under_review", () => {
    const result = getAvailableTransitions("under_review", "admin");
    expect(result).toEqual(
      expect.arrayContaining(["approved", "rejected", "changes_requested", "withdrawn"]),
    );
    expect(result).toHaveLength(4);
  });

  it("returns [] for unknown starting state", () => {
    expect(getAvailableTransitions("pending", "staff")).toEqual([]);
  });

  it("every returned transition round-trips to canTransition=true", () => {
    const roles = ["planner", "staff", "admin", "hallkeeper"];
    for (const role of roles) {
      for (const from of CONFIGURATION_REVIEW_STATES) {
        const available = getAvailableTransitions(from, role);
        for (const to of available) {
          expect(canTransition(from, to, role)).toBe(true);
        }
      }
    }
  });
});
