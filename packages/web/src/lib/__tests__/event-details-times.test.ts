import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NO_TIME_YET, NO_WHOLE_TIME, isWholeTime, timeFromField, timeOnField, venueClockOf } from "../event-details-times.js";

// T-1016: every time on the Event details sheet is by the venue's clock. Each
// case runs with this device in three zones: the sheet used to go by those.

const GLASGOW = "Europe/London";

describe.each(["Pacific/Auckland", "Europe/London", "America/New_York"])("a time on the sheet, on a device in %s (T-1016)", (device) => {
  const before = process.env["TZ"];
  beforeEach(() => { process.env["TZ"] = device; });
  afterEach(() => { process.env["TZ"] = before; });

  it("is run on that device's clock", () => {
    expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(device);
    expect(new Date(Date.UTC(2026, 11, 12, 12)).getHours()).toBe({ "Pacific/Auckland": 1, "Europe/London": 12, "America/New_York": 7 }[device]);
  });

  it.each([
    ["in winter", "2026-12-12T16:30", "2026-12-12T16:30:00.000Z"],
    ["in summer", "2026-06-15T16:30", "2026-06-15T15:30:00.000Z"],
    ["on the day the clocks go forward, before", "2027-03-28T00:30", "2027-03-28T00:30:00.000Z"],
    ["on the day the clocks go forward, after", "2027-03-28T16:30", "2027-03-28T15:30:00.000Z"],
    ["on the day the clocks go back, before", "2026-10-25T00:30", "2026-10-24T23:30:00.000Z"],
    ["on the day the clocks go back, after", "2026-10-25T16:30", "2026-10-25T16:30:00.000Z"],
  ])("is stored as the venue's hour, and shown as it: %s", (_when, typed, stored) => {
    expect(timeFromField(typed, GLASGOW, NO_TIME_YET)).toBe(stored);
    expect(timeOnField(stored, GLASGOW)).toBe(typed);
  });

  it("is by another venue's clock at another venue", () => {
    expect(timeFromField("2026-12-12T16:30", "America/New_York", NO_TIME_YET)).toBe("2026-12-12T21:30:00.000Z");
    expect(timeOnField("2026-12-12T21:30:00.000Z", "America/New_York")).toBe("2026-12-12T16:30");
  });

  it("stays in the hour it was in, where the clocks going back give that hour twice", () => {
    // Half past one is 00:30Z by summer time, and 01:30Z an hour later.
    expect(timeOnField("2026-10-25T00:30:00.000Z", GLASGOW)).toBe("2026-10-25T01:30");
    expect(timeFromField("2026-10-25T01:45", GLASGOW, "2026-10-25T00:30:00.000Z")).toBe("2026-10-25T00:45:00.000Z");
    expect(timeFromField("2026-10-25T01:45", GLASGOW, "2026-10-25T01:30:00.000Z")).toBe("2026-10-25T01:45:00.000Z");
  });

  it("that the clocks going forward leave out is a time next to it, shown as what is stored", () => {
    const stored = timeFromField("2027-03-28T01:30", GLASGOW, NO_TIME_YET);
    expect(timeOnField(stored, GLASGOW)).toBe("2027-03-28T02:30");
    expect(stored).toBe("2027-03-28T01:30:00.000Z");
  });
});

describe("no time (T-1016)", () => {
  it.each(["", "2026-12-12", "0002-12-12T16:30", "0202-12-12T16:30", "12027-12-12T16:30", "soon"])("is what a field with %j in it holds, whatever was there, and never now", (typed) => {
    expect(timeFromField(typed, GLASGOW, "2026-12-12T16:30:00.000Z")).toBe(NO_WHOLE_TIME);
    expect(timeFromField(typed, GLASGOW, NO_TIME_YET)).toBe(NO_WHOLE_TIME);
  });

  it("is shown as an empty field, and is told from one nobody has touched", () => {
    for (const none of [NO_TIME_YET, NO_WHOLE_TIME]) {
      expect(isWholeTime(none)).toBe(false);
      expect(timeOnField(none, GLASGOW)).toBe("");
    }
    expect(NO_WHOLE_TIME).not.toBe(NO_TIME_YET);
    expect(isWholeTime("2026-12-12T16:30:00.000Z")).toBe(true);
  });

  it("is not made of a zone no clock knows: the house's own stands in", () => {
    expect(venueClockOf("Mars/Olympus")).toBe(GLASGOW);
    expect(venueClockOf("America/New_York")).toBe("America/New_York");
  });
});
