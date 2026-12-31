import { describe, expect, it } from "vitest";
import type { CalendarResponse } from "@omnitwin/types";
import { boardRange } from "../../../diary/lib/board-time.js";
import { deriveDayBoard, type DayBoardSlotObservation } from "../day-board-state.js";
import { picturedRoom } from "../pictured-room.js";

// Which room the forest panel pictures under the requests, and the few words
// beside its name. The words are about that room alone, whatever the rest of
// the venue is doing, and never name an event.

const GRAND_HALL = "00000000-0000-4000-8000-0000000000a1";
const SALOON = "00000000-0000-4000-8000-0000000000a2";
const TZ = "Europe/London";
/** 13:00 on a summer Wednesday in Glasgow. */
const NOW = Date.parse("2026-09-16T12:00:00.000Z");
const HOUR = 3_600_000;
const DAY = boardRange(NOW, "day", TZ);
const TODAY = { today: true, fromMs: DAY.fromMs };

function booking(id: string, spaceId: string, startHours: number, endHours: number, kind = "ink"): CalendarResponse["entries"][number] {
  return {
    entryType: "booking", id, spaceId, kind, status: "active", state: kind, title: "Lindqvist wedding",
    eventType: "wedding", startsAt: new Date(NOW + startHours * HOUR).toISOString(), endsAt: new Date(NOW + endHours * HOUR).toISOString(),
    rank: kind === "hold" ? 1 : null, jointFlag: false, decisionAt: null, ownerUserId: null, nextAction: null, nextActionDueAt: null, eventId: null, seriesId: null,
  } as CalendarResponse["entries"][number];
}

function lanesOf(entries: CalendarResponse["entries"], observations: readonly DayBoardSlotObservation[] = []): ReturnType<typeof deriveDayBoard>["lanes"] {
  return deriveDayBoard({
    venueId: "00000000-0000-4000-8000-000000000001",
    range: { from: new Date(DAY.fromMs).toISOString(), to: new Date(DAY.toMs).toISOString() },
    rooms: [
      { id: GRAND_HALL, name: "Grand Hall", slug: "grand-hall", sortOrder: 0 },
      { id: SALOON, name: "Saloon", slug: "saloon", sortOrder: 1 },
    ],
    entries,
    conflicts: { conflicts: [], checks: { inkDoubleBook: { status: "checked" }, holdOverlap: { status: "checked" }, turnaround: { status: "checked", uncoveredPairCount: 0, detail: "" } } },
    turnaroundRules: [{ spaceId: null, eventType: null, name: "House", minutes: 60, isActive: true }],
  }, NOW, TZ, [], observations).lanes;
}

function pictured(day: typeof TODAY, entries: CalendarResponse["entries"], wanted: string | null = null, views: readonly string[] = ["grand-hall", "saloon"]): string | null {
  const found = picturedRoom(lanesOf(entries), wanted, (room) => views.includes(room.slug), day, TZ);
  return found === null ? null : `${found.room.name}: ${found.words}`;
}

describe("the room the panel pictures", () => {
  it("is the room the next action is about, whatever another room is doing", () => {
    const evening = booking("a", SALOON, 5.5, 9);
    // An urgent request for the Grand Hall while the Saloon is the next booked.
    expect(pictured(TODAY, [evening], GRAND_HALL)).toBe("Grand Hall: Free all day");
    expect(pictured(TODAY, [evening], SALOON)).toBe("Saloon: Booked from 18:30");
    // A room the board does not draw leaves the choice to the day.
    expect(pictured(TODAY, [evening], "elsewhere")).toBe("Saloon: Booked from 18:30");
  });

  it("is the room first wanted, or the last done with, or the venue's first, when no action names one", () => {
    expect(pictured(TODAY, [booking("a", GRAND_HALL, 8, 9), booking("b", SALOON, 5.5, 7)])).toBe("Saloon: Booked from 18:30");
    // The same minute keeps the venue's order of rooms.
    expect(pictured(TODAY, [booking("a", SALOON, 5.5, 7), booking("b", GRAND_HALL, 5.5, 7)])).toBe("Grand Hall: Booked from 18:30");
    expect(pictured(TODAY, [booking("a", GRAND_HALL, -5, -4), booking("b", SALOON, -4, -3)])).toBe("Saloon: Nothing more booked");
    expect(pictured(TODAY, [])).toBe("Grand Hall: Free all day");
  });

  it("says what the room is doing before what it is booked for", () => {
    expect(pictured(TODAY, [booking("a", GRAND_HALL, -1, 2), booking("b", GRAND_HALL, 6, 8)])).toBe("Grand Hall: In use now");
    // Ended ten minutes ago, inside the house's hour of turn-round.
    expect(pictured(TODAY, [booking("a", GRAND_HALL, -3, -1 / 6)])).toBe("Grand Hall: Clearing down");
  });

  it("calls only a confirmed booking booked or in use, and gives the rest their card's own words", () => {
    const said = (kind: string, from: number, to: number, day = TODAY): string | null => pictured(day, [booking("a", GRAND_HALL, from, to, kind)]);
    expect(said("hold", 5.5, 9)).toBe("Grand Hall: Provisional · 1st option · from 18:30");
    expect(said("hold", -1, 2)).toBe("Grand Hall: Provisional · 1st option · now");
    expect(said("viewing", 1, 1.5)).toBe("Grand Hall: Viewing · from 14:00");
    expect(said("viewing", -0.25, 0.25)).toBe("Grand Hall: Viewing · now");
    expect(said("internal_block", 1, 3)).toBe("Grand Hall: House block · from 14:00");
    expect(said("internal_block", -1, 3)).toBe("Grand Hall: House block · now");
    expect(said("hold", -3, 48, { today: false, fromMs: DAY.toMs })).toBe("Grand Hall: Provisional · 1st option · this day");
    // Nobody was there to clear up after.
    expect(said("hold", -3, -1 / 6)).toBe("Grand Hall: Nothing more booked");
    // Two at one minute: the confirmed one is said, whichever is listed first.
    expect(pictured(TODAY, [booking("a", GRAND_HALL, 5.5, 9, "hold"), booking("b", GRAND_HALL, 5.5, 9)])).toBe("Grand Hall: Booked from 18:30");
    // An option by the clock with a confirmed booking running beside it.
    expect(pictured(TODAY, [booking("a", GRAND_HALL, -2, 2, "hold"), booking("b", GRAND_HALL, -1, 1)])).toBe("Grand Hall: In use now");
    // And with one that has ended, which the room is being cleared of.
    expect(pictured(TODAY, [booking("a", GRAND_HALL, -2, 2, "hold"), booking("b", GRAND_HALL, -3, -1 / 6)])).toBe("Grand Hall: Clearing down");
  });

  it("takes a hallkeeper's word that a room is in use over how it was booked", () => {
    const seen = { bookingId: "a", spaceId: GRAND_HALL, kind: "doors-open", observedAt: new Date(NOW - HOUR / 2).toISOString() } as const;
    const lanes = lanesOf([booking("a", GRAND_HALL, -1, 2, "hold")], [seen]);
    expect(picturedRoom(lanes, null, () => true, TODAY, TZ)?.words).toBe("In use now");
  });

  it("stands another room in for one without a view, and never as the one that matters", () => {
    const lunch = booking("a", GRAND_HALL, 1, 3);
    expect(pictured(TODAY, [lunch, booking("b", SALOON, 5.5, 9)], GRAND_HALL, ["saloon"])).toBe("Saloon: Also booked from 18:30");
    expect(pictured(TODAY, [lunch], null, ["saloon"])).toBe("Saloon: Also free all day");
    expect(pictured(TODAY, [lunch], GRAND_HALL, [])).toBeNull();
  });

  it("gives no time that belongs to another day", () => {
    // Tomorrow's board, and a booking that began this morning and runs on.
    const tomorrow = { today: false, fromMs: DAY.toMs };
    expect(pictured(tomorrow, [booking("a", GRAND_HALL, -3, 48)])).toBe("Grand Hall: In use this day");
    expect(pictured(tomorrow, [booking("a", GRAND_HALL, 2, 48)])).toBe("Grand Hall: In use this day");
    expect(pictured(tomorrow, [booking("a", SALOON, 24, 26)])).toBe("Saloon: Booked from 13:00");
  });

  it("never names an event, and is nothing without rooms", () => {
    for (const hours of [-5, -1, 3]) expect(pictured(TODAY, [booking("a", SALOON, hours, hours + 2)])).not.toContain("Lindqvist");
    expect(picturedRoom([], null, () => true, TODAY, TZ)).toBeNull();
  });
});
