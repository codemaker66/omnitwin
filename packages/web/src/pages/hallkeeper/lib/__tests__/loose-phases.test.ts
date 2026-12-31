import { describe, expect, it } from "vitest";
import type { CalendarPhaseEntry, CalendarResponse } from "@omnitwin/types";
import { boardRange } from "../../../diary/lib/board-time.js";
import { boardSummary, nothingBooked, summaryText } from "../day-board-rooms.js";
import { deriveDayBoard, type DayBoardLane } from "../day-board-state.js";
import { loosePhases, roomUses, type RoomUse } from "../loose-phases.js";
import { picturedRoom } from "../pictured-room.js";

// ---------------------------------------------------------------------------
// A phase can stand in a room its event has no booking in that day (T-1041):
// tomorrow's set-up tonight, a breakdown after an event that has ended, drinks
// in a second room. The room is then wanted, and the board says so on its
// card, in the day's sentence and beside its picture, and never calls it free.
// ---------------------------------------------------------------------------

const GRAND_HALL = "00000000-0000-4000-8000-0000000000a1";
const SALOON = "00000000-0000-4000-8000-0000000000a2";
const RECEPTION = "00000000-0000-4000-8000-0000000000a3";
const CONFERENCE = "00000000-0000-4000-8000-0000000000e1";
const WEDDING = "00000000-0000-4000-8000-0000000000e2";
const TZ = "Europe/London";
/** 13:00 on a summer Wednesday in Glasgow. */
const NOW = Date.parse("2026-09-16T12:00:00.000Z");
const DAY_MS = 86_400_000;
const DAY = boardRange(NOW, "day", TZ);
const TODAY = { today: true, fromMs: DAY.fromMs };

/** An instant from the venue's clock on a day of September 2026. */
const ms = (clock: string, day = "16"): number => Date.parse(`2026-09-${day}T${clock}:00.000Z`) - 3_600_000;
const iso = (clock: string, day?: string): string => new Date(ms(clock, day)).toISOString();

function phase(id: string, name: string, spaceId: string, startsAt: string, endsAt: string, overrides: Partial<CalendarPhaseEntry> = {}): CalendarPhaseEntry {
  return {
    entryType: "phase", id, spaceId, eventId: CONFERENCE, eventName: "Trades conference", name, startsAt, endsAt, sortOrder: 0, eventBooking: "ink",
    ...overrides,
  };
}

function booking(id: string, title: string, spaceId: string, startsAt: string, endsAt: string, eventId: string | null = null, kind: "ink" | "hold" = "ink"): CalendarResponse["entries"][number] {
  return {
    entryType: "booking", id, spaceId, kind, status: "active", state: kind, title, eventType: "dinner", startsAt, endsAt,
    rank: kind === "hold" ? 1 : null, jointFlag: false, decisionAt: null, ownerUserId: null, nextAction: null, nextActionDueAt: null, eventId, seriesId: null,
  } as CalendarResponse["entries"][number];
}

function lanesOf(entries: CalendarResponse["entries"], nowMs = NOW): readonly DayBoardLane[] {
  return deriveDayBoard({
    venueId: "00000000-0000-4000-8000-000000000001",
    range: { from: new Date(DAY.fromMs).toISOString(), to: new Date(DAY.toMs).toISOString() },
    rooms: [
      { id: GRAND_HALL, name: "Grand Hall", slug: "grand-hall", sortOrder: 0 },
      { id: SALOON, name: "Saloon", slug: "saloon", sortOrder: 1 },
      { id: RECEPTION, name: "Reception Room", slug: "reception-room", sortOrder: 2 },
    ],
    entries,
    conflicts: { conflicts: [], checks: { inkDoubleBook: { status: "checked" }, holdOverlap: { status: "checked" }, turnaround: { status: "checked", uncoveredPairCount: 0, detail: "" } } },
  }, nowMs, TZ).lanes;
}

function slotsOf(...entries: CalendarResponse["entries"]): readonly DayBoardLane["slots"][number][] {
  return lanesOf(entries).flatMap((lane) => lane.slots);
}

/** What the Saloon is wanted for by these phases, beside these bookings. */
function saloon(phases: readonly CalendarPhaseEntry[], entries: CalendarResponse["entries"] = [], nowMs = NOW): readonly RoomUse[] {
  return roomUses(lanesOf([...entries, ...phases], nowMs).flatMap((lane) => lane.slots), phases, nowMs, TZ).get(SALOON) ?? [];
}

const TOMORROWS_SETUP = phase("setup", "Setup", SALOON, iso("18:00"), iso("21:00"));

describe("the phases no booking on the board holds", () => {
  it("leaves out a phase its event's booking holds in the room", () => {
    const setup = phase("setup", "Setup", SALOON, iso("16:00"), iso("18:00"));
    expect(loosePhases(slotsOf(booking("b", "Trades conference", SALOON, iso("18:00"), iso("22:00"), CONFERENCE), setup), [setup])).toEqual([]);
  });

  it("counts tomorrow's set-up tonight, under its event's name", () => {
    expect(loosePhases(slotsOf(), [TOMORROWS_SETUP])).toEqual([{ phase: TOMORROWS_SETUP, slot: null, title: "Trades conference", provisional: false }]);
  });

  it("gives a phase in a second room the title of its event's booking, one that runs for days before any other", () => {
    const drinks = phase("drinks", "Drinks", SALOON, iso("17:00"), iso("18:00"), { eventId: WEDDING, eventName: "Wedding" });
    const dinner = booking("dinner", "Campbell–Rao wedding", GRAND_HALL, iso("18:00"), iso("23:00"), WEDDING);
    const [found] = loosePhases(slotsOf(dinner, drinks), [drinks]);
    expect([found?.title, found?.slot?.bookingId]).toEqual(["Campbell–Rao wedding", "dinner"]);
    const weekend = booking("weekend", "Campbell–Rao weekend", RECEPTION, iso("09:00", "15"), iso("12:00", "18"), WEDDING);
    // Whichever of the two the board reads last.
    const both = slotsOf(dinner, weekend, drinks);
    for (const slots of [both, [...both].reverse()]) {
      const [long] = loosePhases(slots, [drinks]);
      expect([long?.title, long?.slot?.bookingId]).toEqual(["Campbell–Rao weekend", "weekend"]);
    }
  });

  it("asks the Diary how firmly the event is booked", () => {
    const booked = (eventBooking: CalendarPhaseEntry["eventBooking"]): readonly boolean[] =>
      loosePhases(slotsOf(), [{ ...TOMORROWS_SETUP, eventBooking }]).map((one) => one.provisional);
    // Only an enquiry: nobody needs the room for it.
    expect(booked(null)).toEqual([]);
    expect(booked("hold")).toEqual([true]);
    expect(booked("ink")).toEqual([false]);
    // A server too old to say: it counts, as firmly as its event's booking here.
    expect(booked(undefined)).toEqual([false]);
    const { eventBooking: _unsaid, ...older } = TOMORROWS_SETUP;
    expect(loosePhases(slotsOf(), [older])).toHaveLength(1);
    expect(loosePhases(slotsOf(booking("b", "Conference option", GRAND_HALL, iso("18:00"), iso("22:00"), CONFERENCE, "hold")), [older])[0]?.provisional).toBe(true);
  });

  it("counts a phase listed twice once", () => {
    expect(loosePhases(slotsOf(), [TOMORROWS_SETUP, { ...TOMORROWS_SETUP }])).toHaveLength(1);
  });
});

describe("what a room is wanted for by such a phase", () => {
  it("goes by the clock alone: ahead until the minute it starts, over from the minute it ends", () => {
    const at = (clock: string): string | undefined => saloon([TOMORROWS_SETUP], [], ms(clock))[0]?.state;
    expect([at("17:59"), at("18:00"), at("20:59"), at("21:00")]).toEqual(["ahead", "now", "now", "over"]);
  });

  it("says whose, what and when on the office's card, and only when on the wall's", () => {
    const [firm] = saloon([TOMORROWS_SETUP]);
    expect(firm).toMatchObject({
      id: "setup", startsAtMs: ms("18:00"), endsAtMs: ms("21:00"), provisional: false,
      words: "Trades conference · Setup · 18:00 – 21:00", wallWords: "In use 18:00 – 21:00",
    });
    const [held] = saloon([{ ...TOMORROWS_SETUP, eventBooking: "hold" }]);
    expect([held?.words, held?.wallWords]).toEqual(["Trades conference · Setup · 18:00 – 21:00 · Provisional", "Provisional · 18:00 – 21:00"]);
    // An event stored without a name is not given one.
    const [nameless] = saloon([{ ...TOMORROWS_SETUP, eventName: "" }]);
    expect(nameless?.words).toBe("Setup · 18:00 – 21:00");
  });

  it("gives a set-up through the night the same hours on tonight's board and on tomorrow's", () => {
    const night = phase("night", "Setup", SALOON, iso("22:00"), iso("06:00", "17"));
    const said = (nowMs: number): readonly (string | undefined)[] => saloon([night], [], nowMs).map((use) => `${use.state}: ${use.words}`);
    expect(said(NOW)).toEqual(["ahead: Trades conference · Setup · 22:00 – 06:00"]);
    expect(said(ms("05:00", "17"))).toEqual(["now: Trades conference · Setup · 22:00 – 06:00"]);
    expect(said(NOW + DAY_MS)).toEqual(["over: Trades conference · Setup · 22:00 – 06:00"]);
  });

  it("keeps each room's own, in order of start", () => {
    const strike = phase("strike", "Breakdown", SALOON, iso("08:00"), iso("10:00"), { eventId: WEDDING, eventName: "Wedding" });
    const hall = phase("hall", "Setup", GRAND_HALL, iso("15:00"), iso("16:00"));
    const uses = roomUses([], [TOMORROWS_SETUP, hall, strike], NOW, TZ);
    expect([...uses].map(([room, own]) => [room, own.map((use) => use.id)])).toEqual([[SALOON, ["strike", "setup"]], [GRAND_HALL, ["hall"]]]);
  });
});

describe("the day's sentence with a room wanted and not booked", () => {
  it("says that nothing is booked, and how many rooms are in use", () => {
    expect(nothingBooked(true, { rooms: 0, open: 0 })).toBe("Nothing scheduled today.");
    expect(nothingBooked(false, { rooms: 0, open: 0 })).toBe("Nothing scheduled on this day.");
    expect(nothingBooked(true, { rooms: 1, open: 1 })).toBe("Nothing is booked today. One room in use.");
    expect(nothingBooked(true, { rooms: 2, open: 1 })).toBe("Nothing is booked today. Two rooms in use.");
    expect(nothingBooked(false, { rooms: 2, open: 2 })).toBe("Nothing is booked on this day. Two rooms in use.");
    expect(nothingBooked(true, { rooms: 2, open: 0 })).toBe("Nothing is booked today, and no room is needed any more.");
    // Another day's rooms are not done by today's clock.
    expect(nothingBooked(false, { rooms: 1, open: 0 })).toBe("Nothing is booked on this day. One room in use.");
  });

  it("never says that nothing more is to come while a room is still wanted", () => {
    const breakfast = lanesOf([booking("b", "Breakfast", GRAND_HALL, iso("08:00"), iso("10:00"))]);
    const said = (loose?: { rooms: number; open: number }): string =>
      summaryText(boardSummary({ lanes: breakfast, unowned: [], today: true, nowMs: NOW, ...(loose === undefined ? {} : { loose }) }) ?? []);
    expect(said({ rooms: 1, open: 1 })).toBe("Every booking is over for today; one room is still needed.");
    expect(said({ rooms: 3, open: 2 })).toBe("Every booking is over for today; two rooms are still needed.");
    expect(said({ rooms: 1, open: 0 })).toBe("Nothing more is booked today.");
    expect(said()).toBe("Nothing more is booked today.");
  });

  it("says a request first on a day with nothing booked, then the room in use", () => {
    const waiting = deriveDayBoard({
      venueId: "00000000-0000-4000-8000-000000000001", range: { from: iso("00:00"), to: iso("00:00", "17") }, rooms: [], entries: [],
      conflicts: { conflicts: [], checks: { inkDoubleBook: { status: "checked" }, holdOverlap: { status: "checked" }, turnaround: { status: "checked", uncoveredPairCount: 0, detail: "" } } },
    }, NOW, TZ, [{ id: "r", bookingId: null, kind: "chairs", quantity: 4, urgency: "soon", state: "sent", createdAt: iso("12:56") }]);
    expect(summaryText(boardSummary({ lanes: [], unowned: waiting.unowned, today: true, nowMs: NOW, loose: { rooms: 1, open: 1 } }) ?? []))
      .toBe("One request has no one on it, waiting 4\u00a0min. Nothing is booked today. One room in use.");
  });
});

describe("the words beside a pictured room that is wanted and not booked", () => {
  function pictured(phases: readonly CalendarPhaseEntry[], entries: CalendarResponse["entries"] = [], day = TODAY, nowMs = NOW): string | undefined {
    const lanes = lanesOf([...entries, ...phases], nowMs);
    const uses = roomUses(lanes.flatMap((lane) => lane.slots), phases, nowMs, TZ);
    return picturedRoom(lanes, SALOON, () => true, day, TZ, uses)?.words;
  }
  const from = (start: string, end: string, overrides: Partial<CalendarPhaseEntry> = {}): CalendarPhaseEntry =>
    phase("p", "Setup", SALOON, iso(start), iso(end), overrides);

  it("says when it is in use", () => {
    expect(pictured([from("12:00", "14:00")])).toBe("In use now");
    expect(pictured([from("18:00", "21:00")])).toBe("In use from 18:00");
    expect(pictured([from("08:00", "10:00")])).toBe("Nothing more booked");
    // The next that is ahead, past one that is over.
    expect(pictured([from("08:00", "10:00"), { ...from("18:00", "21:00"), id: "q" }])).toBe("In use from 18:00");
    expect(pictured([])).toBe("Free all day");
  });

  it("says provisional of what is only held", () => {
    const held = { eventBooking: "hold" } as const;
    expect(pictured([from("12:00", "14:00", held)])).toBe("Provisional · now");
    expect(pictured([from("18:00", "21:00", held)])).toBe("Provisional · from 18:00");
  });

  it("gives no time that belongs to another day", () => {
    const night = (overrides: Partial<CalendarPhaseEntry> = {}): CalendarPhaseEntry => phase("p", "Setup", SALOON, iso("22:00"), iso("06:00", "17"), overrides);
    const tomorrow = { today: false, fromMs: DAY.toMs };
    expect(pictured([night()], [], tomorrow)).toBe("In use this day");
    expect(pictured([night({ eventBooking: "hold" })], [], tomorrow)).toBe("Provisional · this day");
    expect(pictured([phase("p", "Setup", SALOON, iso("18:00", "17"), iso("21:00", "17"))], [], tomorrow)).toBe("In use from 18:00");
  });

  it("keeps what is booked before what is not", () => {
    const supper = booking("s", "Supper", SALOON, iso("19:00"), iso("22:00"));
    // A room being set up is in use, whatever it is booked for later.
    expect(pictured([from("12:00", "14:00")], [supper])).toBe("In use now");
    expect(pictured([from("15:00", "16:00")], [supper])).toBe("Booked from 19:00");
    expect(pictured([from("12:00", "14:00", { eventBooking: "hold" })], [supper])).toBe("Booked from 19:00");
    // Its booking over, the room is not done while it is still wanted.
    const breakfast = booking("b", "Breakfast", SALOON, iso("08:00"), iso("10:00"));
    expect(pictured([from("18:00", "21:00")], [breakfast])).toBe("In use from 18:00");
  });

  it("begins with Also for a room that stands in", () => {
    const setup = from("18:00", "21:00");
    const lanes = lanesOf([setup]);
    expect(picturedRoom(lanes, GRAND_HALL, (room) => room.id === SALOON, TODAY, TZ, roomUses([], [setup], NOW, TZ))?.words).toBe("Also in use from 18:00");
  });
});
