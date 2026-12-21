import { describe, expect, it } from "vitest";
import { assessmentWindows } from "../services/event-planning-context.js";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const base = Date.UTC(2027, 2, 6);
const at = (hours: number) => base + hours * HOUR;
const iso = (hours: number) => new Date(at(hours)).toISOString();
const span = (from: number, to: number) => ({ start: at(from), end: at(to) });

describe("the windows an event's stock is assessed over", () => {
  it("merges the event's booked rooms and phases where they touch or overlap", () => {
    expect(assessmentWindows([span(14, 17), span(9, 12), span(17, 22), span(18, 23)], at(-1))).toEqual([
      { startsAt: iso(9), endsAt: iso(12) },
      { startsAt: iso(14), endsAt: iso(23) },
    ]);
  });

  it("leaves a window wholly ahead or wholly past as it is", () => {
    expect(assessmentWindows([span(14, 23)], at(13))).toEqual([{ startsAt: iso(14), endsAt: iso(23) }]);
    expect(assessmentWindows([span(14, 23)], at(23))).toEqual([{ startsAt: iso(14), endsAt: iso(23) }]);
  });

  it("cuts a window under way at the next start or end of the event's own times still ahead, not at the clock", () => {
    const spans = [span(14, 23), span(14, 17), span(18, 22)];
    const at15 = assessmentWindows(spans, at(15));
    expect(at15).toEqual([{ startsAt: iso(14), endsAt: iso(17) }, { startsAt: iso(17), endsAt: iso(23) }]);
    // Any moment before 17:00 gives the same cut; the cut moves only when 17:00 passes.
    expect(assessmentWindows(spans, at(16.99))).toEqual(at15);
    expect(assessmentWindows(spans, at(17))).toEqual(at15);
    expect(assessmentWindows(spans, at(17.01))).toEqual([{ startsAt: iso(14), endsAt: iso(18) }, { startsAt: iso(18), endsAt: iso(23) }]);
    // Past the last boundary inside the window, the whole window has begun.
    expect(assessmentWindows(spans, at(22.5))).toEqual([{ startsAt: iso(14), endsAt: iso(23) }]);
  });

  it("cuts a long window into stretches of at most 31 days from its own start", () => {
    const windows = assessmentWindows([{ start: base, end: base + 70 * DAY }], base - DAY);
    expect(windows).toEqual([
      { startsAt: new Date(base).toISOString(), endsAt: new Date(base + 31 * DAY).toISOString() },
      { startsAt: new Date(base + 31 * DAY).toISOString(), endsAt: new Date(base + 62 * DAY).toISOString() },
      { startsAt: new Date(base + 62 * DAY).toISOString(), endsAt: new Date(base + 70 * DAY).toISOString() },
    ]);
  });

  it("has nothing to assess for an event with no timed occupation", () => {
    expect(assessmentWindows([], at(0))).toEqual([]);
  });
});
