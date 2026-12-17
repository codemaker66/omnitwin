import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import type { CalendarResponse, SupplierArrival } from "@omnitwin/types";
import { boardSignals } from "../lib/day-board-signals.js";
import { boardRange } from "../../diary/lib/board-time.js";
import { deriveDayBoard } from "../lib/day-board-state.js";
import { roomDay } from "../lib/day-board-rooms.js";
import { RoomRow } from "../DayBoardRooms.js";

// ---------------------------------------------------------------------------
// The bar under a room's day draws a short turn-round as a red rule from the
// end of the booking it runs from (the one its words measure) to the next
// setup, not from whatever is listed before it: a talk held inside a running
// exhibition, or a first option beside the second, is not where it runs from.
// ---------------------------------------------------------------------------

afterEach(() => { cleanup(); });

const VENUE = "00000000-0000-4000-8000-000000000001";
const GRAND_HALL = "00000000-0000-4000-8000-0000000000a1";
const TZ = "Europe/London";
/** 13:00 on a summer Wednesday in Glasgow. */
const NOW = Date.parse("2026-09-16T12:00:00.000Z");
const HOUR = 3_600_000;
const MIN = 60_000;
const DAY = boardRange(NOW, "day", TZ);
/** 10:00 to 20:00: ten hours, so half an hour is 5% of the bar. */
const VIEW = { fromMs: NOW - 3 * HOUR, toMs: NOW + 7 * HOUR };

function response(entries: CalendarResponse["entries"]): CalendarResponse {
  return {
    venueId: VENUE,
    range: { from: new Date(DAY.fromMs).toISOString(), to: new Date(DAY.toMs).toISOString() },
    rooms: [{ id: GRAND_HALL, name: "Grand Hall", slug: "grand-hall", sortOrder: 0 }],
    entries,
    conflicts: { conflicts: [], checks: { inkDoubleBook: { status: "checked" }, holdOverlap: { status: "checked" }, turnaround: { status: "checked", uncoveredPairCount: 0, detail: "" } } },
    turnaroundRules: [{ spaceId: null, eventType: null, name: "House", minutes: 60, isActive: true }],
  };
}

/** A booking in the Grand Hall, its times in minutes from 13:00; a hold when it has a rank. */
function booking(id: string, title: string, startOffsetMin: number, endOffsetMin: number, rank: number | null = null): CalendarResponse["entries"][number] {
  const kind = rank === null ? "ink" : "hold";
  return {
    entryType: "booking", id, spaceId: GRAND_HALL, kind, status: "active", state: kind, title, eventType: "dinner",
    startsAt: new Date(NOW + startOffsetMin * MIN).toISOString(), endsAt: new Date(NOW + endOffsetMin * MIN).toISOString(),
    rank, jointFlag: false, decisionAt: null, ownerUserId: null, nextAction: null, nextActionDueAt: null, eventId: null, seriesId: null,
  } as CalendarResponse["entries"][number];
}

/** The room's red rules, each as where along the bar it starts and how far it runs. */
function rules(entries: CalendarResponse["entries"]): string[] {
  const lane = deriveDayBoard(response(entries), NOW, TZ).lanes[0];
  if (lane === undefined) throw new Error("no lane");
  const { container } = render(
    <ul>
      <RoomRow day={roomDay(lane)} view={VIEW} plaque={null} nowMs={NOW} venueSlug={null} selectedId={null} onOpen={() => undefined} wall={false} frozen={false} />
    </ul>,
  );
  return [...container.querySelectorAll<HTMLElement>(".dayboard-bar-gap")].map((rule) => `${rule.style.left} for ${rule.style.width}`);
}

describe("the hallkeeper's colour cues", () => {
  const at = (minutes: number): string => new Date(NOW + minutes * MIN).toISOString();
  const id = "dinner";
  const meals = response([booking(id, "Dinner", -30, 30)]);
  const noChanges = new Map<string, number>();
  const emptyDesk = {};
  const deskSignals = (minutes: number) => {
    const now = NOW + minutes * MIN;
    return boardSignals(deriveDayBoard(meals, now, TZ).lanes, now, noChanges, emptyDesk);
  };

  it("uses the same corrected clock through doors, the closing warnings and both clear-down cues", () => {
    const cue = (offset: number) => deskSignals(offset).byBooking.get(id);
    expect(cue(-91)).toBeUndefined();
    expect(cue(-90)?.tone).toBe("green");
    expect(cue(-60)?.tone).toBe("amber");
    expect(cue(-40)?.tone).toBe("amber-deep");
    expect(cue(-30)?.tone).toBe("live");
    expect(deskSignals(0).next).toBe(NOW + 15 * MIN);
    expect(cue(15)?.words).toBe("Ends in 15 min");
    expect(cue(24)?.key).toBe(cue(15)?.key);
    expect(cue(25)?.key).not.toBe(cue(24)?.key);
    expect(cue(30)?.tone).toBe("reset");
    expect(cue(85)?.key).not.toBe(cue(84)?.key);
    expect(cue(90)).toBeUndefined();
    const hold = deriveDayBoard(response([booking(id, "Provisional", -30, 10, 1)]), NOW, TZ);
    expect(boardSignals(hold.lanes, NOW, noChanges, null).byBooking.size).toBe(0);
  });

  it("limits a phase to this visit and keeps running-order free text off the wall", () => {
    const eventId = "visit";
    const phase = { entryType: "phase", eventName: "Visit", eventId, spaceId: GRAND_HALL, sortOrder: 0 } as const;
    const day = response([
      { ...booking(id, "Dinner", -30, 30), eventId },
      { ...phase, id: "later", name: "Next visit", startsAt: at(60), endsAt: at(90) },
      { ...phase, id: "talk", name: "Guest speaker", startsAt: at(10), endsAt: at(20) },
    ]);
    const signals = (minutes: number, wall: boolean) => {
      const now = NOW + minutes * MIN;
      return boardSignals(deriveDayBoard(day, now, TZ).lanes, now, noChanges, wall ? null : {}).byBooking.get(id);
    };
    expect(signals(-1, false)?.tone).toBe("live");
    expect(signals(0, false)?.words).toBe("Guest speaker in 10 min");
    expect(signals(0, true)?.words).toBe("Phase in 10 min");
    expect(signals(10, false)?.words).toBe("Guest speaker due now");
    expect(signals(12, false)?.tone).toBe("live");
  });

  it("keeps the deadline while a request takes priority, and stops when the room is cleared", () => {
    const now = NOW + 25 * MIN;
    const request = { id: "tea", kind: "refreshments", bookingId: id, state: "sent", urgency: "now", quantity: 5, createdAt: at(24) } as const;
    const urgent = deriveDayBoard(meals, now, TZ, [request]);
    expect(boardSignals(urgent.lanes, now, noChanges, null).byBooking.get(id)).toMatchObject({ tone: "urgent", words: "Ends in 5 min" });
    const taken = deriveDayBoard(meals, now, TZ, [{ ...request, state: "accepted", ownerUserId: "keeper" }]);
    expect(boardSignals(taken.lanes, now, noChanges, null).byBooking.get(id)?.tone).toBe("finish");
    const past = NOW + 36 * MIN;
    const seen = { bookingId: id, kind: "live", observedAt: at(10) } as const;
    const overrun = deriveDayBoard(meals, past, TZ, [], [seen]);
    expect(boardSignals(overrun.lanes, past, noChanges, null).byBooking.get(id)?.tone).toBe("risk");
    const cleared = deriveDayBoard(meals, past, TZ, [], [seen, { ...seen, observedAt: at(35), kind: "done" }]);
    expect(boardSignals(cleared.lanes, past, noChanges, null).byBooking.size).toBe(0);
  });

  it("uses only waiting suppliers and the published cover for an imminent turn-round", () => {
    const lanes = deriveDayBoard(response([booking(id, "Dinner", 60, 120)]), NOW, TZ).lanes;
    const arrival: SupplierArrival = {
      id: "arrival", venueId: VENUE, bookingId: id, supplierName: "Supplier", category: null,
      arrivesAt: at(10), leavesBy: null, entrance: null, contact: null, note: null, arrivedAt: null,
      arrivedByName: null, leftAt: null, leftByName: null, revision: 1, updatedAt: at(-60),
    };
    const supplier = (minutes: number, arrivedAt: string | null) => {
      const suppliers = new Map([[id, [{ ...arrival, arrivedAt }]]]);
      return boardSignals(lanes, NOW + minutes * MIN, noChanges, { suppliers }).byBooking.get(id);
    };
    expect(supplier(0, null)?.words).toBe("Supplier in 10 min");
    expect(supplier(10, null)?.words).toBe("Supplier due");
    expect(supplier(20, null)?.words).toBe("Supplier late");
    expect(supplier(20, at(18))?.tone).toBe("green");
    const missing = { suppliers: new Map([[id, [arrival]]]) };
    for (const minutes of [20, 25, 30]) {
      const now = NOW + minutes * MIN;
      const closing = deriveDayBoard(meals, now, TZ);
      expect(boardSignals(closing.lanes, now, noChanges, missing).byBooking.get(id)?.tone).toBe(minutes < 30 ? "finish" : "reset");
    }
    const crew = new Map([[id, { hands: [], unfilled: 1, startMs: NOW, endMs: NOW + HOUR, over: false }]]);
    expect(boardSignals(lanes, NOW, noChanges, { crew }).byBooking.get(id)?.tone).toBe("staffing");
    expect(boardSignals(lanes, NOW, new Map([[id, 1]]), null).byBooking.get(id)?.tone).toBe("changed");
  });

  it("keeps the pulse when the next booking becomes the lead at doors", () => {
    const day = response([booking("first", "Lunch", -60, 0), booking("next", "Dinner", 0, 60)]);
    function row(now: number) {
      const { lanes } = deriveDayBoard(day, now, TZ);
      if (!lanes[0]) throw new Error("missing lane");
      return <ol><RoomRow day={roomDay(lanes[0])} view={VIEW} plaque={null} nowMs={now} venueSlug={null}
        selectedId={null} onOpen={() => undefined} wall frozen={false} signals={boardSignals(lanes, now, noChanges, null).byBooking} /></ol>;
    }
    const { container, rerender } = render(row(NOW - MIN));
    expect(container.querySelector('.is-next[data-booking="next"]')).toBeTruthy();
    rerender(row(NOW));
    expect(container.querySelector('.is-lead[data-booking="next"] .dayboard-signal[data-pulse]')).toBeTruthy();
  });

  it("only pulses when the instruction changes and keeps the new words in the accessible name", () => {
    function row(offset: number, frozen = false) {
      const now = NOW + offset * MIN;
      const lane = deriveDayBoard(meals, now, TZ).lanes[0];
      if (!lane) throw new Error("missing lane");
      return <ol><RoomRow day={roomDay(lane)} view={VIEW} plaque={null} nowMs={now} venueSlug={null}
        selectedId={null} onOpen={() => undefined} wall frozen={frozen} signals={frozen ? undefined : deskSignals(offset).byBooking} /></ol>;
    }
    const { container, rerender } = render(row(14));
    const edge = () => container.querySelector(".dayboard-signal");
    expect(edge()?.hasAttribute("data-pulse")).toBe(false);
    rerender(row(15));
    expect(screen.getByRole("group", { name: /Ends in 15 min/u })).toBeTruthy();
    const first = edge();
    expect(first?.getAttribute("data-pulse")).toBe("true");
    rerender(row(16));
    expect(edge()).toBe(first);
    rerender(row(25));
    expect(edge()).not.toBe(first);
    rerender(row(26, true));
    expect(edge()).toBeNull();
    rerender(row(27));
    expect(edge()?.hasAttribute("data-pulse")).toBe(false);
  });
});

describe("the day bar's short turn-round", () => {
  it("runs from the exhibition's end to the dinner's setup, not from a talk held inside the exhibition", () => {
    // Exhibition 10:00–18:00 with a talk 10:30–11:00 inside it; dinner at
    // 18:30, half an hour after the exhibition where the house needs an hour.
    expect(rules([
      booking("exhibition", "Exhibition", -180, 300),
      booking("talk", "Talk", -150, -120),
      booking("dinner", "Dinner", 330, 570),
    ])).toEqual(["80% for 5%"]);
    // The rule draws what the dinner's words say.
    expect(screen.getByRole("button", { name: /^Dinner,/u }).textContent).toContain("Turn-round 30 min · needs 1 h");
  });

  it("runs a second option's from the lunch before both options, not from the first option beside it", () => {
    // Lunch 12:00–14:00, then a 1st and a 2nd option from 14:30.
    expect(rules([
      booking("lunch", "Lunch", -60, 60),
      booking("first", "Awards dinner", 90, 390, 1),
      booking("second", "Charity dinner", 90, 390, 2),
    ])).toEqual(["40% for 5%", "40% for 5%"]);
  });
});
