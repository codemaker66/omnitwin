import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { __resetClockForTests, observeServerNow } from "../../lib/clock-offset.js";
import { useVenueToday, venueToday } from "../use-venue-today.js";

// ---------------------------------------------------------------------------
// Today at the venue, held by a page: it turns at Glasgow's midnight and at no
// other, however long the page stands open and whatever the clocks do that night.
// ---------------------------------------------------------------------------

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); __resetClockForTests(); });

const at = (moment: string): void => { vi.setSystemTime(moment); };
const pass = (ms: number): void => { act(() => { vi.advanceTimersByTime(ms); }); };
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

describe("today at the venue", () => {
  it("is Glasgow's day, wherever the page is read", () => {
    // Half past midnight there, in summer; still the evening before by the world's clock.
    at("2027-04-06T23:30:00.000Z");
    expect(venueToday()).toBe("2027-04-07");
    at("2027-04-06T22:30:00.000Z");
    expect(venueToday()).toBe("2027-04-06");
  });

  it("turns at its midnight and not a minute before, night after night", () => {
    at("2027-04-06T22:50:00.000Z");
    const { result } = renderHook(() => useVenueToday());
    pass(9 * MINUTE);
    expect(result.current.today).toBe("2027-04-06");
    pass(2 * MINUTE);
    expect(result.current.today).toBe("2027-04-07");
    pass(23 * HOUR);
    expect(result.current.today).toBe("2027-04-07");
    pass(HOUR);
    expect(result.current.today).toBe("2027-04-08");
  });

  it("is the day of the venue whose clock it is given, and turns at that venue's midnight", () => {
    // Ten to midnight in New York, and ten to five the next morning in Glasgow.
    at("2027-04-07T03:50:00.000Z");
    expect(venueToday("America/New_York")).toBe("2027-04-06");
    const { result } = renderHook(() => useVenueToday("America/New_York"));
    pass(9 * MINUTE);
    expect(result.current.today).toBe("2027-04-06");
    pass(2 * MINUTE);
    expect(result.current.today).toBe("2027-04-07");
    expect(result.current.look()).toBe("2027-04-07");
  });

  it.each([
    ["go forward, a day of twenty-three hours", "2027-03-28", "2027-03-28T00:30:00.000Z", 22],
    ["go back, a day of twenty-five", "2027-10-31", "2027-10-30T23:30:00.000Z", 24],
  ])("turns at the midnight there is where the clocks %s", (_night, day, moment, hours) => {
    at(moment);
    const { result } = renderHook(() => useVenueToday());
    pass(hours * HOUR + 29 * MINUTE);
    expect(result.current.today).toBe(day);
    pass(2 * MINUTE);
    expect(result.current.today).not.toBe(day);
  });

  it("is looked at again when the page is shown again, by whatever way it comes back, and when it is asked", () => {
    const back = [
      () => { document.dispatchEvent(new Event("visibilitychange")); },
      () => { window.dispatchEvent(new Event("pageshow")); },
      (look: () => string) => { expect(look()).toBe("2027-04-20"); },
    ];
    for (const shown of back) {
      at("2027-04-06T09:00:00.000Z");
      const { result, unmount } = renderHook(() => useVenueToday());
      // A page asleep: its timers never ran.
      at("2027-04-20T09:00:00.000Z");
      expect(result.current.today).toBe("2027-04-06");
      act(() => { shown(result.current.look); });
      expect(result.current.today).toBe("2027-04-20");
      unmount();
    }
  });

  it("goes by the corrected clock where the page has one, and rings for nobody once the page is gone", () => {
    at("2027-04-06T22:50:00.000Z");
    const { result, unmount } = renderHook(() => useVenueToday());
    act(() => { observeServerNow(Date.parse("2027-04-06T23:05:00.000Z")); });
    expect(result.current.today).toBe("2027-04-07");
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
