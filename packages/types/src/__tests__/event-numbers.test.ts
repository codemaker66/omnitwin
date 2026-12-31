import { describe, expect, it } from "vitest";
import { CreateEventSchema, EventSchema, UpdateEventSchema } from "../event-phase-graph.js";
import {
  EventNumbersChangedSinceSeenSchema,
  EventNumbersSeenSchema,
  MOST_EVENT_GUESTS,
  eventNumbersChangedSinceSeen,
  eventNumbersOf,
  type EventNumbers,
} from "../event-numbers.js";

const VENUE_ID = "00000000-0000-4000-8000-000000000002";
const NOW = "2026-06-11T10:00:00.000Z";
const none: EventNumbers = { headcountGuaranteed: null, headcountExpected: null, headcountSetFor: null };
const stored = (row: Partial<Parameters<typeof eventNumbersOf>[0]>) =>
  eventNumbersOf({ guestCount: 0, headcountGuaranteed: null, headcountExpected: null, headcountSetFor: null, ...row });

describe("the three numbers of a stored event", () => {
  it("reads the guest count as the expected number, on an event from before that was written too", () => {
    expect(stored({ guestCount: 120 })).toEqual({ ...none, headcountExpected: 120 });
    expect(stored({ guestCount: 120, headcountExpected: 120, headcountGuaranteed: 110, headcountSetFor: 126 }))
      .toEqual({ headcountGuaranteed: 110, headcountExpected: 120, headcountSetFor: 126 });
  });

  it("keeps to the count every desk has been showing where the two differ, and to the other where that one is not set", () => {
    expect(stored({ guestCount: 140, headcountExpected: 120 }).headcountExpected).toBe(140);
    expect(stored({ guestCount: 0, headcountExpected: 120 }).headcountExpected).toBe(120);
  });

  it("reads 0 as a number nobody has given, and works none out from another", () => {
    expect(stored({})).toEqual(none);
    expect(stored({ headcountGuaranteed: 0, headcountSetFor: 0 })).toEqual(none);
    expect(stored({ headcountGuaranteed: 90 })).toEqual({ ...none, headcountGuaranteed: 90 });
  });
});

describe("a change to the numbers", () => {
  const says = (body: Record<string, unknown>) => UpdateEventSchema.safeParse(body).success;

  it("takes each number alone, or none for one that is no longer known, and holds them to no order among themselves", () => {
    expect(says({ headcountGuaranteed: 130, headcountExpected: 120, headcountSetFor: 110 })).toBe(true);
    expect(says({ headcountSetFor: null })).toBe(true);
    expect(says({ headcountExpected: 1 })).toBe(true);
    expect(says({ headcountExpected: MOST_EVENT_GUESTS, guestCount: MOST_EVENT_GUESTS })).toBe(true);
  });

  it("refuses 0, a part of a guest and more than an enquiry may ask for", () => {
    for (const field of ["headcountGuaranteed", "headcountExpected", "headcountSetFor"]) {
      for (const count of [0, -1, 12.5, MOST_EVENT_GUESTS + 1, "120"]) expect(says({ [field]: count }), `${field} ${String(count)}`).toBe(false);
    }
    expect(says({ guestCount: MOST_EVENT_GUESTS + 1 })).toBe(false);
    expect(CreateEventSchema.safeParse({ venueId: VENUE_ID, name: "Dinner", guestCount: MOST_EVENT_GUESTS + 1 }).success).toBe(false);
    expect(says({ guestCount: 0 })).toBe(true);
  });

  it("refuses a guest count and an expected number that differ, since they are one", () => {
    expect(says({ guestCount: 120, headcountExpected: 120 })).toBe(true);
    expect(says({ guestCount: 0, headcountExpected: null })).toBe(true);
    expect(says({ guestCount: 120, headcountExpected: 130 })).toBe(false);
    expect(says({ guestCount: 120, headcountExpected: null })).toBe(false);
  });

  it("says what was seen of exactly the numbers it changes, or nothing", () => {
    expect(says({ headcountExpected: 130, seen: { headcountExpected: 120 } })).toBe(true);
    expect(says({ headcountExpected: null, seen: { headcountExpected: null } })).toBe(true);
    expect(says({ guestCount: 130, seen: { headcountExpected: 120 } })).toBe(true);
    expect(says({ guestCount: 130, headcountSetFor: 140, seen: { headcountExpected: 120 } })).toBe(false);
    expect(says({ headcountExpected: 130, headcountSetFor: 140, seen: { headcountExpected: 120 } })).toBe(false);
    expect(says({ headcountExpected: 130, seen: { headcountExpected: 120, headcountSetFor: 126 } })).toBe(false);
    expect(says({ headcountExpected: 130, seen: { headcountExpected: 120, guestCount: 120 } })).toBe(false);
  });
});

describe("a number changed since it was seen", () => {
  const now: EventNumbers = { headcountGuaranteed: 110, headcountExpected: 130, headcountSetFor: null };

  it("names what a colleague has set to something else, and nothing the change does not touch", () => {
    expect(eventNumbersChangedSinceSeen(now, { headcountExpected: 120 }, { headcountExpected: 150 })).toEqual(["headcountExpected"]);
    expect(eventNumbersChangedSinceSeen(now, { headcountSetFor: 126 }, { headcountSetFor: 140 })).toEqual(["headcountSetFor"]);
    expect(eventNumbersChangedSinceSeen(now, { headcountGuaranteed: 110 }, { headcountGuaranteed: 100 })).toEqual([]);
    expect(eventNumbersChangedSinceSeen(now, {}, { headcountExpected: 150 })).toEqual([]);
  });

  it("is no quarrel when both set the same", () => {
    expect(eventNumbersChangedSinceSeen(now, { headcountExpected: 120, headcountSetFor: 126 }, { headcountExpected: 130, headcountSetFor: null })).toEqual([]);
  });

  it("carries the numbers as they stand", () => {
    expect(EventNumbersChangedSinceSeenSchema.parse({ fields: ["headcountExpected"], numbers: now })).toEqual({ fields: ["headcountExpected"], numbers: now });
    expect(EventNumbersSeenSchema.safeParse({ guests: 5 }).success).toBe(false);
  });
});

describe("the event as it is read", () => {
  const event = { id: VENUE_ID, venueId: VENUE_ID, createdBy: null, name: "Dinner", eventType: null, status: "draft", startsAt: null, endsAt: null,
    guestCount: 120, clientName: null, notes: null, createdAt: NOW, updatedAt: NOW };

  it("holds the three numbers, and is still an event without them", () => {
    expect(EventSchema.parse(event)).toEqual(event);
    const whole = { ...event, headcountGuaranteed: 110, headcountExpected: 120, headcountSetFor: null };
    expect(EventSchema.parse(whole)).toEqual(whole);
  });
});
