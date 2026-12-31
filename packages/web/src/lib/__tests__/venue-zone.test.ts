import { afterEach, describe, expect, it } from "vitest";
import { VENUE_TIME_ZONE, readByTheClockOf, venueTimeZone } from "../venue-zone.js";

afterEach(() => { readByTheClockOf(null); });

describe("the clock that the staff's pages read by", () => {
  it("is the first venue's until a sign-in says another, and again once nobody is signed in", () => {
    expect(venueTimeZone()).toBe(VENUE_TIME_ZONE);
    readByTheClockOf("America/New_York");
    expect(venueTimeZone()).toBe("America/New_York");
    readByTheClockOf(undefined);
    expect(venueTimeZone()).toBe("Europe/London");
  });

  it.each(["", "Mars/Olympus", "GMT+25"])("does not take %j, which no browser can tell the time by", (unknown) => {
    readByTheClockOf("America/New_York");
    readByTheClockOf(unknown);
    expect(venueTimeZone()).toBe("Europe/London");
  });
});
