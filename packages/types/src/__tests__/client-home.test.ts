import { describe, expect, it } from "vitest";
import { CONFIGURATION_REVIEW_STATUSES } from "../configuration-review.js";
import { CLIENT_HOME_PLAN_LIMIT, CLIENT_PLAN_STANDINGS, ClientHomeSchema, clientPlanStanding } from "../client-home.js";

// The client's own home is strict: nothing the venue keeps for itself may
// ride along, and a plan may name only an event the same answer lists.

const VENUE = { id: "00000000-0000-4000-8000-0000000000f1", name: "Trades Hall Glasgow" };
const EVENT = {
  id: "00000000-0000-4000-8000-0000000000e1", name: "Winter dinner", eventType: "dinner",
  startsAt: "2026-12-05T18:00:00.000Z", endsAt: "2026-12-05T23:00:00.000Z", guestCount: 120,
  venue: { ...VENUE, timezone: "Europe/London" }, layoutCount: 1,
};
const PLAN = {
  id: "00000000-0000-4000-8000-0000000000c1", name: "Rounds of ten", updatedAt: "2026-10-15T10:00:00.000Z",
  space: { id: "00000000-0000-4000-8000-0000000000a1", name: "Grand Hall" }, venue: VENUE, eventId: EVENT.id,
};

describe("ClientHomeSchema", () => {
  it("accepts a person's own events and plans, and an empty home", () => {
    expect(ClientHomeSchema.safeParse({ events: [EVENT], plans: [PLAN], planTotal: 1 }).success).toBe(true);
    expect(ClientHomeSchema.safeParse({ events: [], plans: [], planTotal: 0 }).success).toBe(true);
  });

  it("refuses the venue's internal fields", () => {
    expect(ClientHomeSchema.safeParse({ events: [{ ...EVENT, notes: "internal" }], plans: [], planTotal: 0 }).success).toBe(false);
    expect(ClientHomeSchema.safeParse({ events: [{ ...EVENT, clientName: "someone" }], plans: [], planTotal: 0 }).success).toBe(false);
    expect(ClientHomeSchema.safeParse({ events: [EVENT], plans: [{ ...PLAN, metadata: {} }], planTotal: 1 }).success).toBe(false);
  });

  it("refuses a plan that names an event the answer does not list", () => {
    expect(ClientHomeSchema.safeParse({ events: [], plans: [PLAN], planTotal: 1 }).success).toBe(false);
  });

  it("refuses repeated rows, a short total and more plans than the limit", () => {
    expect(ClientHomeSchema.safeParse({ events: [EVENT, EVENT], plans: [], planTotal: 0 }).success).toBe(false);
    expect(ClientHomeSchema.safeParse({ events: [EVENT], plans: [PLAN], planTotal: 0 }).success).toBe(false);
    const many = Array.from({ length: CLIENT_HOME_PLAN_LIMIT + 1 }, (_, index) => ({
      ...PLAN, eventId: null, id: `00000000-0000-4000-8000-${index.toString().padStart(12, "0")}`,
    }));
    expect(ClientHomeSchema.safeParse({ events: [], plans: many, planTotal: many.length }).success).toBe(false);
  });

  it("reads an event stored with no name, so one never fails the person's whole home (the event-name ruling)", () => {
    const untitled = { ...EVENT, id: "00000000-0000-4000-8000-0000000000e2", name: "" };
    expect(ClientHomeSchema.parse({ events: [EVENT, untitled], plans: [PLAN], planTotal: 1 }).events.map((event) => event.name))
      .toEqual(["Winter dinner", ""]);
    expect(ClientHomeSchema.parse({ events: [{ ...EVENT, name: "   " }], plans: [PLAN], planTotal: 1 }).events[0]?.name).toBe("");
    expect(ClientHomeSchema.safeParse({ events: [{ ...EVENT, name: "x".repeat(201) }], plans: [], planTotal: 0 }).success).toBe(false);
  });

  it("reads how a plan stands with the venue, one that was never sent, and an answer that says nothing of it", () => {
    const home = (review: unknown): unknown => ({ events: [EVENT], plans: [{ ...PLAN, review }], planTotal: 1 });
    for (const good of [null, { stands: "approved", since: "2026-12-24T11:00:00.000Z" }, { stands: "with-the-venue", since: null }]) {
      expect(ClientHomeSchema.safeParse(home(good)).success, JSON.stringify(good)).toBe(true);
    }
    expect(ClientHomeSchema.parse({ events: [EVENT], plans: [PLAN], planTotal: 1 }).plans[0]).not.toHaveProperty("review");
    // The review's own words, and what the venue wrote or who wrote it, are not the home's.
    for (const bad of [{ stands: "under_review", since: null }, { stands: "changes-asked", since: null, note: "Too many tables" }, { stands: "approved" }]) {
      expect(ClientHomeSchema.safeParse(home(bad)).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it("tells every state of a review, and does not tell a sent plan from one the venue is looking at", () => {
    const told = CONFIGURATION_REVIEW_STATUSES.map((status) => [status, clientPlanStanding(status)]);
    expect(Object.fromEntries(told)).toEqual({
      draft: null, submitted: "with-the-venue", under_review: "with-the-venue", approved: "approved", rejected: "declined",
      changes_requested: "changes-asked", withdrawn: "taken-back", archived: "put-away",
    });
    expect(new Set(told.map(([, stands]) => stands).filter((stands) => stands !== null))).toEqual(new Set(CLIENT_PLAN_STANDINGS));
  });

  it("requires at least one linked layout on an event", () => {
    expect(ClientHomeSchema.safeParse({ events: [{ ...EVENT, layoutCount: 0 }], plans: [], planTotal: 0 }).success).toBe(false);
  });
});
