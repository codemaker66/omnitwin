import { describe, expect, it } from "vitest";
import type { OpenUrgentIssue } from "@omnitwin/types";
import { cardWords, eventsByRoom, urgentByRoom } from "../urgent-issues.js";

// ---------------------------------------------------------------------------
// Which room's card an urgent issue goes on: the room of the part of the day it
// was logged on, and every room of its event where it names none.
// ---------------------------------------------------------------------------

const [HALL, SALOON, LIBRARY, DINNER, LUNCH] = ["hall", "saloon", "library", "dinner", "lunch"];

function lane(id: string, ...eventIds: readonly (string | null)[]): Parameters<typeof eventsByRoom>[0][number] {
  return { room: { id }, slots: eventIds.map((eventId) => ({ eventId })) };
}

function part(eventId: string, spaceId: string, booked = true): Parameters<typeof eventsByRoom>[1][number] {
  return { eventId, spaceId, eventBooking: booked ? "ink" : null };
}

function issue(id: string, eventId: string, spaceId: string | null): OpenUrgentIssue {
  return { id, eventId, spaceId, words: `${id}: written`, loggedAt: "2026-11-14T18:40:00.000Z" };
}

function shown(issues: readonly OpenUrgentIssue[], rooms: ReturnType<typeof eventsByRoom>): Record<string, readonly string[]> {
  return Object.fromEntries([...urgentByRoom(issues, rooms)].map(([room, theirs]) => [room, theirs.map((one) => one.id)]));
}

describe("what a card has room for of what was written", () => {
  it("is all of a short one, in one line and without the full stop that ends it", () => {
    expect(cardWords("Lift is stuck: Nobody inside.\n Engineer called.")).toBe("Lift is stuck: Nobody inside. Engineer called");
    expect(cardWords("Lift is stuck: Engineer called...")).toBe("Lift is stuck: Engineer called...");
  });

  it("is the start of a long one, cut between two words", () => {
    const cut = cardWords(`Water through the ceiling: ${"it is coming faster now, ".repeat(20)}`);
    expect(cut.length).toBeLessThanOrEqual(161);
    expect(cut).toMatch(/^Water through the ceiling: it is coming faster now, .*(?:it|is|coming|faster|now)…$/u);
    expect(cardWords("a".repeat(400))).toBe(`${"a".repeat(160)}…`);
    // Never half a letter.
    expect(cardWords("\u{1F525}".repeat(400))).toBe(`${"\u{1F525}".repeat(160)}…`);
  });
});

describe("which events a room's card is about", () => {
  it("counts those booked in it and those with a part of their day in it, not a slot of no event", () => {
    const rooms = eventsByRoom([lane(HALL, DINNER, null), lane(SALOON), lane(LIBRARY, LUNCH)], [part(DINNER, SALOON)]);
    expect([...rooms].map(([room, events]) => [room, [...events]])).toEqual([[HALL, [DINNER]], [SALOON, [DINNER]], [LIBRARY, [LUNCH]]]);
  });

  it("gives no room to an event that nobody has booked, nor a card to a room that has none", () => {
    const rooms = eventsByRoom([lane(HALL, DINNER)], [part(LUNCH, HALL, false), part(DINNER, SALOON)]);
    expect([...rooms].map(([room, events]) => [room, [...events]])).toEqual([[HALL, [DINNER]]]);
  });
});

describe("which card an urgent issue goes on", () => {
  const rooms = eventsByRoom([lane(HALL, DINNER), lane(SALOON, DINNER, LUNCH), lane(LIBRARY, LUNCH)], []);

  it("is the room of its part of the day", () => {
    expect(shown([issue("lift", DINNER, SALOON)], rooms)).toEqual({ [SALOON]: ["lift"] });
  });

  it("is every room of its event where it names none, or one its event is not in that day", () => {
    expect(shown([issue("lift", DINNER, null), issue("door", LUNCH, HALL)], rooms))
      .toEqual({ [HALL]: ["lift"], [SALOON]: ["lift", "door"], [LIBRARY]: ["door"] });
  });

  it("keeps the order they came in, and leaves out one whose event is on no card", () => {
    expect(shown([issue("second", DINNER, HALL), issue("first", DINNER, null), issue("elsewhere", "another", HALL)], rooms))
      .toEqual({ [HALL]: ["second", "first"], [SALOON]: ["first"] });
  });
});
