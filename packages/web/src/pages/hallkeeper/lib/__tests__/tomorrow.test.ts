import { describe, expect, it } from "vitest";
import type { CalendarResponse } from "@omnitwin/types";
import { wallInputToMs } from "../../../diary/lib/board-time.js";
import { boardDayRange } from "../board-day.js";
import { tomorrowWords } from "../tomorrow.js";

// ---------------------------------------------------------------------------
// The words for tomorrow: what the board of Sunday 15 November 2026 will show,
// counted by that board's own rule, and never "nothing in the Diary" for a day
// that has something.
// ---------------------------------------------------------------------------

const ZONE = "Europe/London";
const HALL = "00000000-0000-4000-8000-0000000000a1";
const SALOON = "00000000-0000-4000-8000-0000000000a2";
const EVENT = "00000000-0000-4000-8000-0000000000e1";
type Entry = CalendarResponse["entries"][number];

function ms(clock: string): number {
  const instant = wallInputToMs(clock, ZONE);
  if (instant === null) throw new Error(`No ${clock}`);
  return instant;
}

function booking(id: string, from: string, to: string, overrides: Record<string, unknown> = {}): Entry {
  return {
    entryType: "booking", id: `00000000-0000-4000-8000-0000000000${id}`, spaceId: HALL, kind: "ink", status: "active", state: "ink", title: "Dinner", eventType: "dinner",
    startsAt: new Date(ms(from)).toISOString(), endsAt: new Date(ms(to)).toISOString(), rank: null, jointFlag: false, decisionAt: null, ownerUserId: null,
    nextAction: null, nextActionDueAt: null, eventId: null, seriesId: null, ...overrides,
  } as Entry;
}

function setup(overrides: Record<string, unknown> = {}): Entry {
  return {
    entryType: "phase", id: "00000000-0000-4000-8000-0000000000f1", spaceId: SALOON, eventId: EVENT, eventName: "Trades conference", name: "Setup",
    startsAt: new Date(ms("2026-11-15T18:00")).toISOString(), endsAt: new Date(ms("2026-11-15T21:00")).toISOString(), sortOrder: 0, eventBooking: "ink", ...overrides,
  } as Entry;
}

function words(entries: readonly Entry[], boundaryHour = 4): string {
  const range = boardDayRange(ms("2026-11-15T12:00"), boundaryHour, ZONE);
  return tomorrowWords({
    venueId: "00000000-0000-4000-8000-000000000001",
    range: { from: new Date(range.fromMs).toISOString(), to: new Date(range.toMs).toISOString() },
    rooms: [{ id: HALL, name: "Grand Hall", slug: "grand-hall", sortOrder: 0 }, { id: SALOON, name: "Saloon", slug: "saloon", sortOrder: 1 }],
    entries: [...entries],
    conflicts: { conflicts: [], checks: { inkDoubleBook: { status: "checked" }, holdOverlap: { status: "checked" }, turnaround: { status: "checked", uncoveredPairCount: 0, detail: "" } } },
  } as CalendarResponse, range, boundaryHour, ZONE);
}

describe("tomorrowWords", () => {
  it("counts the events and gives the first one's hour, in whatever order they were read", () => {
    expect(words([booking("b2", "2026-11-15T18:00", "2026-11-15T23:00"), booking("b1", "2026-11-15T08:00", "2026-11-15T12:00")])).toBe("2 events, the first at 08:00.");
    expect(words([booking("b1", "2026-11-15T08:00", "2026-11-15T12:00")])).toBe("1 event, at 08:00.");
  });

  it("counts an event once, however many rooms and times it has", () => {
    expect(words([
      booking("b1", "2026-11-15T09:00", "2026-11-15T17:00", { eventId: EVENT }),
      booking("b2", "2026-11-15T10:00", "2026-11-15T16:00", { eventId: EVENT, spaceId: SALOON }),
    ])).toBe("1 event, at 09:00.");
  });

  it("names what is not a confirmed event for what it is", () => {
    expect(words([
      booking("b1", "2026-11-15T10:00", "2026-11-15T12:00"),
      booking("b2", "2026-11-15T18:00", "2026-11-15T23:00", { kind: "hold", rank: 1 }),
      booking("b3", "2026-11-15T09:30", "2026-11-15T10:00", { kind: "viewing", spaceId: SALOON }),
      booking("b4", "2026-11-15T13:00", "2026-11-15T15:00", { kind: "internal_block" }),
    ])).toBe("1 event, 1 provisional, 1 viewing and 1 house block, the first at 09:30.");
    expect(words([booking("b2", "2026-11-15T18:00", "2026-11-15T23:00", { kind: "hold", rank: 1 })])).toBe("1 provisional, at 18:00.");
  });

  it("leaves tonight's late function to today until the board's day turns", () => {
    const late = booking("b1", "2026-11-14T19:00", "2026-11-15T02:00");
    expect(words([late])).toBe("nothing in the Diary.");
    expect(words([late, booking("b2", "2026-11-15T11:00", "2026-11-15T15:00")])).toBe("1 event, at 11:00.");
  });

  it("says what runs on from an earlier day, and when the next begins", () => {
    const exhibition = booking("b1", "2026-11-12T09:00", "2026-11-16T17:00");
    expect(words([exhibition])).toBe("1 event, running on from an earlier day.");
    expect(words([exhibition, booking("b2", "2026-11-15T14:00", "2026-11-15T17:00", { spaceId: SALOON })])).toBe("2 events. One runs on from an earlier day; the next begins at 14:00.");
  });

  it("does not call a day empty that has an enquiry, a set-up or a room in use, nor count a booking that has gone", () => {
    expect(words([])).toBe("nothing in the Diary.");
    expect(words([booking("b1", "2026-11-15T18:00", "2026-11-15T23:00", { status: "cancelled", state: "cancelled" })])).toBe("nothing in the Diary.");
    expect(words([booking("b1", "2026-11-15T18:00", "2026-11-15T23:00", { kind: "prospect" })])).toBe("nothing booked.");
    expect(words([setup()])).toBe("nothing booked. One room is needed for another day’s event.");
    // A phase of something nobody has booked needs no room.
    expect(words([setup({ eventBooking: null })])).toBe("nothing in the Diary.");
  });
});
