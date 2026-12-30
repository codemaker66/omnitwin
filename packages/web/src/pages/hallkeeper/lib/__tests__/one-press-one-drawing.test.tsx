import { startTransition, useLayoutEffect, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { OPERATING_SETTINGS_DEFAULTS, type CalendarResponse } from "@omnitwin/types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { forgetAnswersAhead } from "../../../../api/answers-ahead.js";
import { askStaffPageAhead } from "../../../../lib/staff-questions-ahead.js";
import { useAuthStore } from "../../../../stores/auth-store.js";
import { useCalendar } from "../../../diary/hooks/useCalendar.js";
import { boardDayAnchorMs, boardDayRange, useDayBoundary } from "../board-day.js";
import { useVenueClock } from "../use-venue-timezone.js";

// ---------------------------------------------------------------------------
// The Day Board opens with three questions: its venue, the hours of the venue's
// day, and the day itself. Their answers are mostly here together, and React
// draws the board, a thousand lines in one piece, once for all of them. But a
// day that came was drawn at once, though the board may not show it before it
// knows the hours: a drawing in vain, and then the one with the rooms.
// ---------------------------------------------------------------------------

const VENUE = "20000000-0000-4000-8000-000000000002";
const NOW = Date.parse("2026-09-07T12:00:00Z");
const range = (hour: number): ReturnType<typeof boardDayRange> => boardDayRange(boardDayAnchorMs(NOW, hour), hour);
const day = range(OPERATING_SETTINGS_DEFAULTS.dayBoundaryHour);
const checked = { status: "checked" } as const;
const CALENDAR: CalendarResponse = {
  venueId: VENUE, range: { from: new Date(day.fromMs).toISOString(), to: new Date(day.toMs).toISOString() }, rooms: [], entries: [],
  conflicts: { conflicts: [], checks: { inkDoubleBook: checked, holdOverlap: checked, turnaround: { ...checked, uncoveredPairCount: 0, detail: "All gaps covered." } } },
};
const ANSWERS = {
  venue: { id: VENUE, name: "Trades Hall", slug: "trades-hall", address: "85 Glassford Street", timezone: "Europe/London", logoUrl: null, brandColour: null, spaces: [] },
  hours: OPERATING_SETTINGS_DEFAULTS,
  day: CALENDAR,
};
type Question = keyof typeof ANSWERS;

const asked = new Map<Question, () => void>();
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", false);
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  asked.clear();
  vi.stubGlobal("fetch", vi.fn<typeof fetch>((input) => new Promise((resolve) => {
    const { pathname } = new URL(input instanceof Request ? input.url : String(input));
    const question: Question = pathname === "/calendar" ? "day" : pathname.endsWith("/operating-settings") ? "hours" : "venue";
    asked.set(question, () => { resolve(new Response(JSON.stringify({ data: ANSWERS[question] }))); });
  })));
  useAuthStore.setState({
    user: { id: "10000000-0000-4000-8000-000000000001", email: "staff@venue.example.test", role: "staff", platformRole: "none", venueId: VENUE, name: "Test Staff" },
    isAuthenticated: true, isLoading: false, error: null,
  });
});
afterEach(() => {
  forgetAnswersAhead();
  // The hours that the device keeps: a board that knows them shows the day as soon as it comes.
  window.localStorage.clear();
  useAuthStore.setState({ user: null, isAuthenticated: false, isLoading: false, error: null });
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("a Day Board opened by a press", () => {
  it.each([[["venue", "hours", "day"]], [["day", "venue", "hours"]], [["hours", "day", "venue"]]] as const)(
    "is drawn once more for answers that are here together, in whichever order they came (%s)", async (order) => {
      const drawn: string[] = [];
      function Board(): ReactElement {
        const { slug } = useVenueClock(VENUE);
        const { hour, state, placesTheDay } = useDayBoundary(VENUE);
        const { status } = useCalendar(VENUE, range(hour), undefined, placesTheDay);
        useLayoutEffect(() => { drawn.push(`venue ${slug ?? "not known"}, hours ${state}, day ${status}`); });
        return <p>{status}</p>;
      }
      askStaffPageAhead(new URL("/hallkeeper/today", window.location.href));
      await vi.waitFor(() => { expect(asked.size).toBe(3); });
      const root = createRoot(document.createElement("div"));
      startTransition(() => { root.render(<Board />); });
      await vi.waitFor(() => { expect(drawn).toHaveLength(1); });
      // The board has asked its questions by now.
      await new Promise((resolve) => { setTimeout(resolve, 20); });
      for (const question of order) asked.get(question)?.();
      await vi.waitFor(() => { expect(drawn.at(-1)).toBe("venue trades-hall, hours known, day ready"); });
      expect(drawn).toEqual(["venue not known, hours reading, day loading", "venue trades-hall, hours known, day ready"]);
      root.unmount();
    });
});
