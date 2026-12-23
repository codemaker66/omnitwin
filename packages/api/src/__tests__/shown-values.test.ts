import { describe, expect, it } from "vitest";
import { changedSinceShown, type ShownValue } from "../utils/shown-values.js";
import { bookedAheadWords } from "../services/booked-ahead.js";

const value = (overrides: Partial<ShownValue>): ShownValue => ({ field: "name", told: true, storedAsShown: false, storedAsSent: false, ...overrides });

describe("a save over what the form was showing", () => {
  it("finds a field that holds neither what was shown nor what is sent", () => {
    expect(changedSinceShown([value({}), value({ field: "address", storedAsShown: true })])).toEqual(["name"]);
  });
  it("finds nothing when the field already holds what is sent: the save made again after a lost answer", () => {
    expect(changedSinceShown([value({ storedAsSent: true })])).toEqual([]);
  });
  it("finds nothing for a page that did not say what it was showing", () => {
    expect(changedSinceShown([value({ told: false })])).toEqual([]);
  });
});

describe("what is still to come, in words", () => {
  it("names bookings and phases, one or many, and says nothing of what there is none of", () => {
    expect(bookedAheadWords({ bookings: 1, phases: 0 })).toBe("1 booking");
    expect(bookedAheadWords({ bookings: 0, phases: 3 })).toBe("3 event phases");
    expect(bookedAheadWords({ bookings: 2, phases: 1 })).toBe("2 bookings and 1 event phase");
    expect(bookedAheadWords({ bookings: 0, phases: 0 })).toBe("");
  });
});
