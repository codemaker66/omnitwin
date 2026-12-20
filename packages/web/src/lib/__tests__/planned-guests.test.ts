import { describe, expect, it } from "vitest";
import { GUEST_ENQUIRY_LIMITS } from "@omnitwin/types";
import { MAX_GUEST_FLOW_AGENTS, buildGuestFlowReplayInputFromLayout } from "../guest-flow-layout-input.js";
import { MAX_PLANNED_GUESTS } from "../planned-guests.js";

// The planner takes as many guests as an enquiry may name; the guest-flow
// simulation keeps its own, smaller limit where its input is built.

describe("how many guests the planner takes", () => {
  it("takes as many as an enquiry may name", () => {
    expect(MAX_PLANNED_GUESTS).toBe(GUEST_ENQUIRY_LIMITS.guestCount);
    expect(MAX_PLANNED_GUESTS).toBeGreaterThan(MAX_GUEST_FLOW_AGENTS);
  });

  it.each([501, 600, MAX_PLANNED_GUESTS])("leaves the simulation its own limit of 500 for %i guests", (guests) => {
    const input = buildGuestFlowReplayInputFromLayout({ roomWidthM: 21, roomLengthM: 10.5, placedItems: [], plannedGuestCount: guests });
    expect(MAX_GUEST_FLOW_AGENTS).toBe(500);
    expect(input.agentCount).toBe(500);
  });

  it.each([501, 600, MAX_PLANNED_GUESTS])("records the event's own %i guests among the simulation's assumptions, and the 500 it walks", (guests) => {
    const input = buildGuestFlowReplayInputFromLayout({ roomWidthM: 21, roomLengthM: 10.5, placedItems: [], plannedGuestCount: guests });
    expect(input.assumptions.find((assumption) => assumption.key === "guest_count")).toEqual({
      key: "guest_count", label: "Guest count", value: `${guests.toLocaleString("en-GB")} (500 simulated, the simulation's limit)`, source: "event guest count",
    });
  });

  it.each([1, 250, 500])("records %i guests the simulation walks every one of as the plain count", (guests) => {
    const input = buildGuestFlowReplayInputFromLayout({ roomWidthM: 21, roomLengthM: 10.5, placedItems: [], plannedGuestCount: guests });
    expect(input.assumptions.find((assumption) => assumption.key === "guest_count")).toMatchObject({ value: guests, source: "event guest count" });
  });
});
