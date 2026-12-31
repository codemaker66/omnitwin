import { describe, expect, it } from "vitest";
import type { CalendarResponse } from "@omnitwin/types";
import { buildingDay } from "../building-day.js";
import {
  DAY_BOARD_LEGEND,
  deriveDayBoard,
  deriveSlotAttention,
  deriveSlotRequestSignal,
  formatMinutes,
  resolveTurnaroundMinutes,
  type DayBoardSlot,
  type DayBoardSlotRequest,
} from "../day-board-state.js";

// ---------------------------------------------------------------------------
// The Day Board state machine (Day Board S1; goal 19 S3) — tests written
// FIRST.
//
// One pure function turns GET /calendar + requests + a clock instant into
// per-slot states, verbs, tones, motion, the slab's segments, the gap before
// it, the attention ring, the rooms an event spans, the next boundary, the
// UNOWNED rail and the next action. Everything the board shows is decided
// here, deterministically, so every boundary is unit-testable without a DOM:
// the 60/30/10-minute thresholds, the LIVE window, clear-down from the
// venue's turnaround rules, the priority of exception over everything else,
// and the exact words the slots read aloud (D3).
// ---------------------------------------------------------------------------

const VENUE = "00000000-0000-4000-8000-000000000001";
const GRAND_HALL = "00000000-0000-4000-8000-0000000000a1";
const SALOON = "00000000-0000-4000-8000-0000000000a2";
const BOOKING = "00000000-0000-4000-8000-0000000000b1";
const BOOKING_2 = "00000000-0000-4000-8000-0000000000b2";
const EVENT = "00000000-0000-4000-8000-0000000000e1";

/** A fixed clock: 12:00 UTC on a summer Wednesday (13:00 venue wall time). */
const NOW = Date.parse("2026-09-16T12:00:00.000Z");
const MIN = 60_000;

function baseResponse(): CalendarResponse {
  return {
    venueId: VENUE,
    range: {
      from: "2026-09-15T23:00:00.000Z",
      to: "2026-09-16T23:00:00.000Z",
    },
    rooms: [
      { id: GRAND_HALL, name: "Grand Hall", slug: "grand-hall", sortOrder: 0 },
      { id: SALOON, name: "Saloon", slug: "saloon", sortOrder: 1 },
    ],
    entries: [],
    conflicts: {
      conflicts: [],
      checks: {
        inkDoubleBook: { status: "checked" },
        holdOverlap: { status: "checked" },
        turnaround: { status: "checked", uncoveredPairCount: 0, detail: "All gaps covered." },
      },
    },
  };
}

function booking(
  startOffsetMin: number,
  endOffsetMin: number,
  overrides: Record<string, unknown> = {},
): CalendarResponse["entries"][number] {
  return {
    entryType: "booking",
    id: BOOKING,
    spaceId: GRAND_HALL,
    kind: "ink",
    status: "active",
    state: "ink",
    title: "Chamber dinner",
    eventType: "dinner",
    startsAt: new Date(NOW + startOffsetMin * MIN).toISOString(),
    endsAt: new Date(NOW + endOffsetMin * MIN).toISOString(),
    rank: null,
    jointFlag: false,
    decisionAt: null,
    ownerUserId: null,
    nextAction: null,
    nextActionDueAt: null,
    eventId: EVENT,
    seriesId: null,
    ...overrides,
  } as CalendarResponse["entries"][number];
}

function phase(
  startOffsetMin: number,
  endOffsetMin: number,
  name = "Setup",
): CalendarResponse["entries"][number] {
  return {
    entryType: "phase",
    id: "00000000-0000-4000-8000-0000000000f1",
    spaceId: GRAND_HALL,
    eventId: EVENT,
    eventName: "Chamber dinner",
    name,
    startsAt: new Date(NOW + startOffsetMin * MIN).toISOString(),
    endsAt: new Date(NOW + endOffsetMin * MIN).toISOString(),
    sortOrder: 0,
  } as CalendarResponse["entries"][number];
}

function soleSlot(response: CalendarResponse, nowMs = NOW): DayBoardSlot {
  const board = deriveDayBoard(response, nowMs);
  const lane = board.lanes.find((candidate) => candidate.room.id === GRAND_HALL);
  if (lane === undefined || lane.slots[0] === undefined) throw new Error("no slot derived");
  return lane.slots[0];
}

const RULES = [{ spaceId: null, eventType: null, name: "House", minutes: 90, isActive: true }];

describe("deriveDayBoard — the ramp, in Blake's words", () => {
  it("far out is quiet: scheduled, a wall-clock verb, no motion", () => {
    const response = baseResponse();
    response.entries = [booking(200, 400)];
    const slot = soleSlot(response);
    expect(slot.state).toBe("scheduled");
    expect(slot.tone).toBe("quiet");
    expect(slot.motion).toBe("none");
    expect(slot.icon).toBe("clock");
    expect(slot.countdown).toBe("Scheduled 16:20");
  });

  it("organisers due: inside 60 min of the SETUP opening, green, a four-second breath", () => {
    const response = baseResponse();
    // Doors at +120m, but setup opens at +45m — the state keys off setup.
    response.entries = [booking(120, 300), phase(45, 120)];
    const slot = soleSlot(response);
    expect(slot.state).toBe("organisers-due");
    expect(slot.tone).toBe("green");
    expect(slot.motion).toBe("breath-4s");
    expect(slot.countdown).toBe("Organisers · 45\u00a0min");
  });

  it("once setup has begun the verb says so and names the doors", () => {
    const response = baseResponse();
    response.entries = [booking(50, 300), phase(-10, 50)];
    expect(soleSlot(response).countdown).toBe("Setting up · doors 13:50");
  });

  it("without phases, setup falls back to doors — 59 min out is organisers-due, 61 is not", () => {
    const near = baseResponse();
    near.entries = [booking(59, 200)];
    expect(soleSlot(near).state).toBe("organisers-due");
    const far = baseResponse();
    far.entries = [booking(61, 200)];
    expect(soleSlot(far).state).toBe("scheduled");
  });

  it("guests due: inside 30 min of doors, amber, a three-second breath", () => {
    const response = baseResponse();
    response.entries = [booking(28, 200)];
    const slot = soleSlot(response);
    expect(slot.state).toBe("guests-due");
    expect(slot.tone).toBe("amber");
    expect(slot.motion).toBe("breath-3s");
    expect(slot.countdown).toBe("Guests · 28\u00a0min");
  });

  it("imminent: inside 10 min of doors the amber deepens and the breath quickens", () => {
    const response = baseResponse();
    response.entries = [booking(9, 200)];
    const slot = soleSlot(response);
    expect(slot.state).toBe("imminent");
    expect(slot.tone).toBe("amber-deep");
    expect(slot.motion).toBe("breath-2s");
    expect(slot.countdown).toBe("Doors · 9\u00a0min");
  });

  it("live: the house ink, calm, the room's heartbeat, with time elapsed", () => {
    const response = baseResponse();
    response.entries = [booking(-72, 90)];
    const slot = soleSlot(response);
    expect(slot.state).toBe("live");
    expect(slot.tone).toBe("live");
    expect(slot.motion).toBe("live-breath");
    expect(slot.icon).toBe("radio");
    expect(slot.countdown).toBe("LIVE · 1\u00a0h\u00a012 elapsed");
  });

  it("clear-down: sage and still, for the venue's turnaround after the end", () => {
    const response = baseResponse();
    response.turnaroundRules = RULES;
    response.entries = [booking(-180, -40)];
    const slot = soleSlot(response);
    expect(slot.state).toBe("clear-down");
    expect(slot.tone).toBe("sage");
    expect(slot.motion).toBe("none");
    expect(slot.countdown).toBe("Clear-down · 50\u00a0min");
    expect(slot.segments.turnaroundMinutes).toBe(90);
    expect(slot.segments.clearDownEndsAtMs).toBe(NOW + 50 * MIN);
  });

  it("ended: faded, labelled with the end, once the clear-down has run", () => {
    const response = baseResponse();
    response.turnaroundRules = RULES;
    response.entries = [booking(-300, -100)];
    const slot = soleSlot(response);
    expect(slot.state).toBe("done");
    expect(slot.tone).toBe("faded");
    expect(slot.countdown).toBe("Ended 11:20");
  });

  it("without a turnaround rule there is no clear-down: the end is the end", () => {
    const response = baseResponse();
    response.entries = [booking(-300, -5)];
    const slot = soleSlot(response);
    expect(slot.state).toBe("done");
    expect(slot.segments.clearDownEndsAtMs).toBe(slot.endsAtMs);
  });

  it("the next slot's setup cuts a clear-down short", () => {
    const response = baseResponse();
    response.turnaroundRules = RULES;
    response.entries = [booking(-300, -40), booking(60, 180, { id: BOOKING_2 }), phase(10, 60)];
    // The second booking's setup phase opens at +10; the first's clear-down ends there, not at +50.
    const first = deriveDayBoard(response, NOW).lanes[0]?.slots[0];
    expect(first?.segments.clearDownEndsAtMs).toBe(NOW + 10 * MIN);
    expect(first?.countdown).toBe("Clear-down · 10\u00a0min");
  });
});

describe("the clear-down of a booking with another booked over its hours", () => {
  const EXTRA = "00000000-0000-4000-8000-0000000000b3";
  const option = { id: BOOKING_2, kind: "hold", state: "hold", rank: 2, eventId: null, title: "Guild supper" };

  /** The day's slots in the Grand Hall, and what the building's line says of the lock-up. */
  function dayOf(...entries: CalendarResponse["entries"][number][]): {
    readonly slots: readonly DayBoardSlot[]; readonly lockUp: { readonly atMs: number; readonly why: string } | null;
  } {
    const { lanes } = deriveDayBoard({ ...baseResponse(), turnaroundRules: RULES, entries }, NOW, "Europe/London", [], [], 4);
    const day = buildingDay(lanes, [], { date: "2026-09-16", dayBoundaryHour: 4, timeZone: "Europe/London" });
    return { slots: lanes[0]?.slots ?? [], lockUp: day.lockUpAfter };
  }

  it("runs its full length with an option still held inside a confirmed dinner's hours", () => {
    // The dinner ended 40 minutes ago and the house takes 90 to clear it. A
    // supper that was never let go is held for hours inside the dinner's.
    const { slots: [dinner, supper], lockUp } = dayOf(booking(-300, -40), booking(-270, -100, option));
    expect(dinner?.segments.clearDownEndsAtMs).toBe(NOW + 50 * MIN);
    expect([dinner?.state, dinner?.countdown]).toEqual(["clear-down", "Clear-down · 50\u00a0min"]);
    expect(lockUp).toEqual({ atMs: NOW + 50 * MIN, why: "Chamber dinner clears" });
    expect(supper?.segments.clearDownEndsAtMs).toBe(NOW - 10 * MIN);
  });

  it("runs its full length with a room block inside its hours, and with an option that starts late in them and runs on", () => {
    const block = { id: BOOKING_2, kind: "internal_block", state: "internal_block", eventId: null, eventType: null, title: "Piano tuning" };
    expect(dayOf(booking(-300, -40), booking(-200, -180, block)).slots[0]?.state).toBe("clear-down");
    // Two options for one evening: whichever goes ahead has its own clear-down.
    const { slots } = dayOf(booking(-300, -40, { kind: "hold", state: "hold", rank: 1 }), booking(-120, -10, option));
    expect(slots.map((slot) => slot.segments.clearDownEndsAtMs)).toEqual([NOW + 50 * MIN, NOW + 80 * MIN]);
  });

  it("is still cut short by the function that comes after it, past the one inside it", () => {
    // Inside it a talk held as an option, then the evening's reception, due at +20.
    const { slots: [exhibition] } = dayOf(
      booking(-300, -40), booking(-270, -100, option), booking(20, 180, { id: EXTRA, eventId: null, title: "Reception" }),
    );
    expect(exhibition?.segments.clearDownEndsAtMs).toBe(NOW + 20 * MIN);
    // One whose doors open the minute it ends leaves it none.
    const { slots: [tight] } = dayOf(booking(-300, -40), booking(-40, 60, { id: BOOKING_2, eventId: null }));
    expect(tight?.segments.clearDownEndsAtMs).toBe(NOW - 40 * MIN);
  });
});

describe("the venue's turnaround rule, resolved as the engine resolves it", () => {
  it("prefers the most specific active rule and, on a tie, the largest minutes", () => {
    const rules = [
      { spaceId: null, eventType: null, name: "House", minutes: 60, isActive: true },
      { spaceId: GRAND_HALL, eventType: null, name: "Grand Hall", minutes: 90, isActive: true },
      { spaceId: GRAND_HALL, eventType: "dinner", name: "Grand Hall dinner", minutes: 120, isActive: true },
      { spaceId: GRAND_HALL, eventType: "dinner", name: "Grand Hall dinner, retired", minutes: 240, isActive: false },
      { spaceId: null, eventType: "dinner", name: "Dinners", minutes: 150, isActive: true },
    ];
    expect(resolveTurnaroundMinutes(rules, GRAND_HALL, "dinner")).toBe(120);
    expect(resolveTurnaroundMinutes(rules, GRAND_HALL, "ceilidh")).toBe(90);
    expect(resolveTurnaroundMinutes(rules, SALOON, "dinner")).toBe(150);
    expect(resolveTurnaroundMinutes(rules, SALOON, "ceilidh")).toBe(60);
    expect(resolveTurnaroundMinutes(undefined, SALOON, "ceilidh")).toBeNull();
    expect(resolveTurnaroundMinutes([], SALOON, "ceilidh")).toBeNull();
  });
});

describe("the dimensioned gap", () => {
  it("measures the gap from the previous end to this setup and says whether it is short", () => {
    const response = baseResponse();
    response.turnaroundRules = RULES;
    response.entries = [booking(-120, 0), booking(60, 180, { id: BOOKING_2 })];
    const [first, second] = deriveDayBoard(response, NOW).lanes[0]?.slots ?? [];
    expect(first?.gapBefore).toBeNull();
    expect(second?.gapBefore).toEqual({ minutes: 60, neededMinutes: 90, short: true });
  });

  it("is never short when no rule covers the pair", () => {
    const response = baseResponse();
    response.entries = [booking(-120, 0), booking(30, 180, { id: BOOKING_2 })];
    const second = deriveDayBoard(response, NOW).lanes[0]?.slots[1];
    expect(second?.gapBefore).toEqual({ minutes: 30, neededMinutes: null, short: false });
  });

  /** A venue that clears longer for a wedding than for a meeting, and says nothing of any other function. */
  const BY_TYPE = [
    { spaceId: null, eventType: "meeting", name: "Meetings", minutes: 15, isActive: true },
    { spaceId: null, eventType: "wedding", name: "Weddings", minutes: 60, isActive: true },
  ];

  it("measures the turn-round by the function coming in", () => {
    const response = baseResponse();
    response.turnaroundRules = BY_TYPE;
    response.entries = [
      booking(-120, 0, { eventType: "meeting" }),
      booking(45, 240, { id: BOOKING_2, eventType: "wedding" }),
    ];
    const [, wedding] = deriveDayBoard(response, NOW).lanes[0]?.slots ?? [];
    // Forty-five minutes is plenty after a meeting, and too short before a wedding.
    expect(wedding?.gapBefore).toEqual({ minutes: 45, neededMinutes: 60, short: true });
  });

  it("does not ask a small meeting for a wedding's changeover", () => {
    const response = baseResponse();
    response.turnaroundRules = BY_TYPE;
    response.entries = [
      booking(-120, 0, { eventType: "wedding" }),
      booking(45, 240, { id: BOOKING_2, eventType: "meeting" }),
    ];
    const [, meeting] = deriveDayBoard(response, NOW).lanes[0]?.slots ?? [];
    expect(meeting?.gapBefore).toEqual({ minutes: 45, neededMinutes: 15, short: false });
  });

  it("shows a viewing the changeover of the function before it", () => {
    const viewing = { kind: "viewing", state: "viewing", eventId: null, eventType: null, title: "Fraser viewing" };
    const response = baseResponse();
    response.turnaroundRules = BY_TYPE;
    response.entries = [
      booking(-120, 0, { eventType: "wedding" }),
      booking(45, 75, { ...viewing, id: BOOKING_2 }),
    ];
    const [, show] = deriveDayBoard(response, NOW).lanes[0]?.slots ?? [];
    // A show-round has no event type to look a rule up by: the room must
    // still be cleared of the wedding before anyone is shown it.
    expect(show?.gapBefore?.neededMinutes).toBe(60);
  });

  it("asks for no changeover between two viewings", () => {
    const viewing = { kind: "viewing", state: "viewing", eventId: null, eventType: null };
    const response = baseResponse();
    response.turnaroundRules = RULES;
    response.entries = [booking(-60, -30, viewing), booking(15, 45, { ...viewing, id: BOOKING_2 })];
    const [, second] = deriveDayBoard(response, NOW).lanes[0]?.slots ?? [];
    expect(second?.gapBefore).toEqual({ minutes: 45, neededMinutes: null, short: false });
  });
});

describe("one event, two visits to a room", () => {
  const SET_BREAKFAST = "00000000-0000-4000-8000-0000000000f2";
  const TALK = "00000000-0000-4000-8000-0000000000f3";
  const SET_DINNER = "00000000-0000-4000-8000-0000000000f4";
  const SPEECHES = "00000000-0000-4000-8000-0000000000f5";
  type Entry = CalendarResponse["entries"][number];

  /** A phase of the event with an id of its own. */
  function phaseOf(id: string, startOffsetMin: number, endOffsetMin: number, name = "Setup"): Entry {
    return { ...phase(startOffsetMin, endOffsetMin, name), id } as Entry;
  }

  /** The breakfast session, 09:00 to 11:00, and the dinner, 18:00 to 21:00. */
  const morning = booking(-180, -60, { title: "Breakfast session" });
  const evening = booking(360, 540, { id: BOOKING_2 });

  function dayOf(...entries: Entry[]): CalendarResponse {
    return { ...baseResponse(), turnaroundRules: RULES, entries };
  }

  function slotsOf(response: CalendarResponse): readonly DayBoardSlot[] {
    return deriveDayBoard(response, NOW).lanes[0]?.slots ?? [];
  }

  function phaseIds(slot: DayBoardSlot | undefined): readonly string[] | undefined {
    return slot?.phases.map((entry) => entry.id);
  }

  const twoVisits = dayOf(
    morning,
    evening,
    phaseOf(SET_BREAKFAST, -240, -180),
    phaseOf(TALK, -120, -90, "Talk"),
    phaseOf(SET_DINNER, 240, 360),
    phaseOf(SPEECHES, 420, 480, "Speeches"),
  );

  it("gives each visit its own set-up time and running order", () => {
    const [breakfast, dinner] = slotsOf(twoVisits);
    expect(phaseIds(breakfast)).toEqual([SET_BREAKFAST, TALK]);
    expect(phaseIds(dinner)).toEqual([SET_DINNER, SPEECHES]);
    // The dinner sets up at 16:00, not with the breakfast at 08:00, so at
    // midday nobody is due yet and the room has five hours.
    expect(dinner?.setupStartsAtMs).toBe(NOW + 240 * MIN);
    expect(dinner?.state).toBe("scheduled");
    expect(dinner?.gapBefore).toEqual({ minutes: 300, neededMinutes: 90, short: false });
    // And the breakfast keeps its clear-down, to 12:30.
    expect(breakfast?.segments.clearDownEndsAtMs).toBe(NOW + 30 * MIN);
    expect(breakfast?.state).toBe("clear-down");
  });

  it("gives a phase between two visits to the next one, from the minute the first ends", () => {
    const lastWords = phaseOf(TALK, -61, -50, "Last words");
    const clearing = phaseOf(SET_DINNER, -60, -30, "Clear-down");
    const [breakfast, dinner] = slotsOf(dayOf(morning, evening, lastWords, clearing));
    expect(phaseIds(breakfast)).toEqual([TALK]);
    // Whatever it is called: the server moves it with the dinner too.
    expect(phaseIds(dinner)).toEqual([SET_DINNER]);
  });

  it("keeps a phase after the last visit on the last visit", () => {
    const [breakfast, dinner] = slotsOf(dayOf(morning, evening, phaseOf(SPEECHES, 555, 600, "Clear-down")));
    expect(phaseIds(breakfast)).toEqual([]);
    expect(phaseIds(dinner)).toEqual([SPEECHES]);
  });

  it("treats two bookings that only touch as two visits", () => {
    const straightAfter = booking(-60, 60, { id: BOOKING_2 });
    const [first, second] = slotsOf(dayOf(morning, straightAfter, phaseOf(TALK, -60, -30, "Talk")));
    expect(phaseIds(first)).toEqual([]);
    expect(phaseIds(second)).toEqual([TALK]);
  });

  it("lets two options at overlapping hours share the evening's phases", () => {
    const option = { kind: "hold", state: "hold" };
    const slots = slotsOf(dayOf(
      booking(360, 540, { ...option, rank: 1 }),
      booking(390, 540, { ...option, rank: 2, id: BOOKING_2 }),
      phaseOf(SET_DINNER, 240, 360),
      phaseOf(SPEECHES, 420, 480, "Dinner"),
    ));
    expect(slots.map(phaseIds)).toEqual([[SET_DINNER, SPEECHES], [SET_DINNER, SPEECHES]]);
    expect(slots.map((slot) => slot.setupStartsAtMs)).toEqual([NOW + 240 * MIN, NOW + 240 * MIN]);
  });

  it("keeps a third option inside a long one in the same visit, whatever ended between them", () => {
    const option = { kind: "hold", state: "hold" };
    const slots = slotsOf(dayOf(
      booking(360, 540, { ...option, rank: 1 }),
      booking(390, 450, { ...option, rank: 2, id: BOOKING_2 }),
      booking(480, 540, { ...option, rank: 3, id: "00000000-0000-4000-8000-0000000000b3" }),
      phaseOf(SET_DINNER, 240, 360),
    ));
    expect(slots.map(phaseIds)).toEqual([[SET_DINNER], [SET_DINNER], [SET_DINNER]]);
  });

  it("puts a visit's phases in order of start, however they were read", () => {
    const [dinner] = slotsOf(dayOf(evening, phaseOf(SPEECHES, 420, 480, "Speeches"), phaseOf(SET_DINNER, 240, 360)));
    expect(phaseIds(dinner)).toEqual([SET_DINNER, SPEECHES]);
  });

  it("keeps every phase on some slot", () => {
    const shown = deriveDayBoard(twoVisits, NOW).lanes.flatMap((lane) => lane.slots.flatMap((slot) => slot.phases.map((entry) => entry.id)));
    const read = twoVisits.entries.filter((entry) => entry.entryType === "phase").map((entry) => entry.id);
    expect(new Set(shown)).toEqual(new Set(read));
  });
});

describe("boundary-exact ticks", () => {
  it("names the next instant at which each slot changes, and the board's earliest", () => {
    const response = baseResponse();
    response.turnaroundRules = RULES;
    response.entries = [
      booking(200, 400),
      booking(25, 100, { id: BOOKING_2, spaceId: SALOON }),
    ];
    const board = deriveDayBoard(response, NOW);
    const grand = board.lanes[0]?.slots[0];
    const saloon = board.lanes[1]?.slots[0];
    // Scheduled → organisers-due at setup − 60 min.
    expect(grand?.nextBoundaryMs).toBe(NOW + 140 * MIN);
    // Guests-due → imminent at doors − 10 min.
    expect(saloon?.nextBoundaryMs).toBe(NOW + 15 * MIN);
    expect(board.nextBoundaryMs).toBe(NOW + 15 * MIN);
  });

  it("has nothing left to tick once everything has ended", () => {
    const response = baseResponse();
    response.entries = [booking(-300, -100)];
    expect(deriveDayBoard(response, NOW).nextBoundaryMs).toBeNull();
  });
});

describe("the legend (D3)", () => {
  it("names each colour exactly as a slot in that state reads, one entry a colour", () => {
    const response = baseResponse();
    response.turnaroundRules = RULES;
    const rooms = ["scheduled", "organisers", "guests", "doors", "live", "clear", "ended", "risk-a", "risk-b"]
      .map((name, index) => ({ id: `00000000-0000-4000-8000-00000000010${String(index)}`, name, slug: name, sortOrder: index }));
    response.rooms = rooms;
    const at = (room: number, start: number, end: number): CalendarResponse["entries"][number] =>
      booking(start, end, { id: `00000000-0000-4000-8000-00000000020${String(room)}`, spaceId: rooms[room]?.id });
    response.entries = [
      at(0, 200, 300), at(1, 59, 200), at(2, 28, 200), at(3, 9, 200), at(4, -30, 90),
      at(5, -200, -40), at(6, -400, -200), at(7, 100, 150), at(8, 150, 200),
    ];
    response.conflicts.conflicts = [{
      id: "risk", type: "insufficient_turnaround", severity: "blocking", spaceId: rooms[7]?.id ?? "",
      entryIds: ["00000000-0000-4000-8000-000000000207", "00000000-0000-4000-8000-000000000208"], explanation: "No time between them.",
    }];
    const emitted = new Map(deriveDayBoard(response, NOW).lanes.flatMap((lane) => lane.slots).map((slot) => [slot.stateLabel, slot.tone]));
    for (const entry of DAY_BOARD_LEGEND) expect(emitted.get(entry.label), entry.label).toBe(entry.tone);
    expect(new Set(DAY_BOARD_LEGEND.map((entry) => entry.tone)).size).toBe(DAY_BOARD_LEGEND.length);
    expect(new Set(DAY_BOARD_LEGEND.map((entry) => entry.icon)).size).toBe(DAY_BOARD_LEGEND.length);
    expect(new Set(emitted.values()).size).toBe(DAY_BOARD_LEGEND.length);
  });
});

describe("deriveDayBoard — the house's words for each booking", () => {
  function labelFor(overrides: Record<string, unknown>): string | undefined {
    const response = baseResponse();
    response.entries = [booking(120, 240, overrides)];
    return deriveDayBoard(response, NOW).lanes[0]?.slots[0]?.bookingLabel;
  }

  it.each([
    [{ kind: "hold", state: "hold", rank: 1 }, "Provisional · 1st option"],
    [{ kind: "hold", state: "hold", rank: 2 }, "Provisional · 2nd option"],
    [{ kind: "hold", state: "hold", rank: 1, jointFlag: true }, "Provisional · Joint 1st"],
    [{ kind: "hold", state: "hold", rank: null }, "Provisional"],
    [{ kind: "ink", state: "ink" }, "Confirmed booking"],
    [{ kind: "internal_block", state: "internal_block" }, "House block"],
    [{ kind: "viewing", state: "viewing", eventId: null }, "Viewing"],
  ])("labels %o as %s", (overrides, expected) => {
    expect(labelFor(overrides)).toBe(expected);
  });
});

describe("deriveDayBoard — a viewing is a show-round, not a set-up (migration 0100)", () => {
  const viewing = { kind: "viewing", state: "viewing", eventId: null, eventType: null, title: "Fraser viewing" };

  it("shows the viewing, so the room is presentable, with no clear-down after it", () => {
    const response = baseResponse();
    response.turnaroundRules = RULES;
    response.entries = [booking(-60, -30, viewing)];
    const slot = soleSlot(response);
    expect(slot.bookingLabel).toBe("Viewing");
    expect(slot.segments.turnaroundMinutes).toBeNull();
    expect(slot.segments.clearDownEndsAtMs).toBe(slot.endsAtMs);
    expect(slot.state).toBe("done");
  });

  it("keeps the changeover before a viewing, and measures the next function's from the last function", () => {
    const response = baseResponse();
    response.turnaroundRules = RULES;
    response.entries = [
      booking(-240, -120),
      booking(-90, -60, { ...viewing, id: BOOKING_2 }),
      booking(-30, 120, { id: "00000000-0000-4000-8000-0000000000b3" }),
    ];
    const [dinner, show, next] = deriveDayBoard(response, NOW).lanes[0]?.slots ?? [];
    expect(dinner?.bookingId).toBe(BOOKING);
    // The room must be cleared of the dinner before it is shown.
    expect(show?.gapBefore).toEqual({ minutes: 30, neededMinutes: 90, short: true });
    // The viewing leaves nothing to clear, and does not hide the dinner's
    // changeover: the next function measures from the dinner, past it.
    expect(next?.gapBefore).toEqual({ minutes: 90, neededMinutes: 90, short: false });
    // Both turn-rounds run from the dinner: the room as it leaves it.
    expect([show?.previousBookingId, next?.previousBookingId]).toEqual([BOOKING, BOOKING]);
    expect(dinner?.previousBookingId).toBeNull();
  });

  it("does not cut a function's clear-down short at a viewing", () => {
    const response = baseResponse();
    response.turnaroundRules = RULES;
    response.entries = [
      booking(-240, -120),
      booking(-100, -70, { ...viewing, id: BOOKING_2 }),
    ];
    const [dinner] = deriveDayBoard(response, NOW).lanes[0]?.slots ?? [];
    // Ninety minutes of clearing after a -120 end, not cut at the -100 viewing.
    expect(dinner?.segments.clearDownEndsAtMs).toBe((dinner?.endsAtMs ?? 0) + 90 * 60_000);
  });
});

describe("deriveDayBoard — exceptions own the alert red", () => {
  it("a turnaround-at-risk pair turns red, stops breathing, and says why", () => {
    const response = baseResponse();
    response.entries = [booking(-30, 90), booking(100, 200, { id: BOOKING_2 })];
    response.conflicts.conflicts = [{
      id: "conflict-1", type: "insufficient_turnaround", severity: "blocking", spaceId: GRAND_HALL,
      entryIds: [BOOKING, BOOKING_2], explanation: "45 minutes between events; this changeover needs 90.",
    }];
    const lane = deriveDayBoard(response, NOW).lanes.find((candidate) => candidate.room.id === GRAND_HALL);
    const flagged = (lane?.slots ?? []).filter((slot) => slot.state === "exception");
    expect(flagged).toHaveLength(2);
    for (const slot of flagged) {
      expect(slot.tone).toBe("red");
      expect(slot.motion).toBe("none");
      expect(slot.icon).toBe("alert-triangle");
      expect(slot.exception).toBe("turnaround-at-risk");
      expect(slot.exceptionDetail).toContain("changeover");
    }
  });

  it("warning-grade turnaround conflicts mark the slot without stealing the red", () => {
    const response = baseResponse();
    response.entries = [booking(-30, 90), booking(100, 200, { id: BOOKING_2 })];
    response.conflicts.conflicts = [{
      id: "conflict-2", type: "insufficient_turnaround", severity: "warning", spaceId: GRAND_HALL,
      entryIds: [BOOKING, BOOKING_2], explanation: "Tight but possible.",
    }];
    const lane = deriveDayBoard(response, NOW).lanes.find((candidate) => candidate.room.id === GRAND_HALL);
    expect(lane?.slots[0]?.state).toBe("live");
    expect(lane?.slots[0]?.turnaroundWarning).toContain("Tight");
  });
});

describe("an event across rooms", () => {
  it("renders one slot per lane, each naming the others", () => {
    const response = baseResponse();
    response.entries = [booking(60, 240), booking(60, 240, { id: BOOKING_2, spaceId: SALOON })];
    const board = deriveDayBoard(response, NOW);
    expect(board.lanes[0]?.slots[0]?.linkedRooms).toEqual(["Saloon"]);
    expect(board.lanes[1]?.slots[0]?.linkedRooms).toEqual(["Grand Hall"]);
  });

  it("links nothing when the event is in one room, or there is no event", () => {
    const response = baseResponse();
    response.entries = [booking(60, 240), booking(60, 240, { id: BOOKING_2, spaceId: SALOON, eventId: null })];
    const board = deriveDayBoard(response, NOW);
    expect(board.lanes[0]?.slots[0]?.linkedRooms).toEqual([]);
    expect(board.lanes[1]?.slots[0]?.linkedRooms).toEqual([]);
  });
});

describe("deriveDayBoard — shape and hygiene", () => {
  it("slots are grouped per room lane and ordered by start time", () => {
    const response = baseResponse();
    response.entries = [
      booking(100, 200, { id: BOOKING_2 }),
      booking(-30, 90),
      booking(50, 80, { id: "00000000-0000-4000-8000-0000000000b3", spaceId: SALOON }),
    ];
    const board = deriveDayBoard(response, NOW);
    expect(board.lanes.map((lane) => lane.room.id)).toEqual([GRAND_HALL, SALOON]);
    expect((board.lanes[0]?.slots ?? []).map((slot) => slot.bookingId)).toEqual([BOOKING, BOOKING_2]);
  });

  it("prospects and released bookings do not reach the hallkeeper board", () => {
    const response = baseResponse();
    response.entries = [
      booking(30, 90, { kind: "prospect", state: "prospect" }),
      booking(100, 200, { id: BOOKING_2, status: "released", state: "released" }),
    ];
    const lane = deriveDayBoard(response, NOW).lanes.find((candidate) => candidate.room.id === GRAND_HALL);
    expect(lane?.slots ?? []).toHaveLength(0);
  });

  it("phases attach to their booking; a lone phase never fabricates a slot", () => {
    const response = baseResponse();
    response.entries = [phase(45, 120)];
    const lane = deriveDayBoard(response, NOW).lanes.find((candidate) => candidate.room.id === GRAND_HALL);
    expect(lane?.slots ?? []).toHaveLength(0);
  });

  it("every state is legible without colour: icon, verb and time text always present", () => {
    const response = baseResponse();
    response.entries = [booking(-30, 90)];
    const slot = soleSlot(response);
    expect(slot.stateLabel.length).toBeGreaterThan(0);
    expect(slot.icon.length).toBeGreaterThan(0);
    expect(slot.countdown.length).toBeGreaterThan(0);
    expect(slot.timeRange).toMatch(/\d{1,2}:\d{2}/u);
  });

  it("says durations the way the house does", () => {
    expect(formatMinutes(0)).toBe("0\u00a0min");
    expect(formatMinutes(48)).toBe("48\u00a0min");
    expect(formatMinutes(60)).toBe("1\u00a0h");
    expect(formatMinutes(72)).toBe("1\u00a0h\u00a012");
    expect(formatMinutes(125)).toBe("2\u00a0h\u00a005");
  });

  it("holds across the clocks going back: a booking over the October fold keeps its real length", () => {
    // 25 October 2026, Europe/London: 01:00–02:00 BST happens, then 01:00–02:00 GMT again.
    const response = baseResponse();
    const starts = Date.parse("2026-10-25T00:30:00.000Z"); // 01:30 BST
    const ends = starts + 3 * 60 * MIN;                      // 02:30 GMT, three real hours later
    response.range = { from: "2026-10-23T23:00:00.000Z", to: "2026-10-25T00:00:00.000Z" };
    response.entries = [booking(0, 0, { startsAt: new Date(starts).toISOString(), endsAt: new Date(ends).toISOString() })];
    const slot = soleSlot(response, starts + 72 * MIN);
    expect(slot.countdown).toBe("LIVE · 1\u00a0h\u00a012 elapsed");
    // The wall shows two hours between the ends; three passed. The verb
    // counts the real ones; the range reads the wall, as the sheet does.
    expect(slot.timeRange).toBe("01:30 – 03:30");
  });
});

// ---------------------------------------------------------------------------
// Requests on the slot (Ship Friday slice 10, widened by goal 19). The rules
// under test: ONE pulse when something arrives, then a steady dot for as long
// as it is open; the copper ring says attention, urgent or owned; nothing at
// all on a slot with nothing waiting.
// ---------------------------------------------------------------------------

function request(overrides: Partial<DayBoardSlotRequest> = {}): DayBoardSlotRequest {
  return {
    id: "req-1",
    bookingId: BOOKING,
    kind: "refreshments",
    quantity: 6,
    urgency: "now",
    state: "sent",
    ownerUserId: null,
    ownerName: null,
    createdAt: new Date(NOW).toISOString(),
    ...overrides,
  };
}

describe("the request signal on a slot", () => {
  it("is nothing at all when nothing is open", () => {
    expect(deriveSlotRequestSignal([], NOW)).toBeNull();
    expect(deriveSlotRequestSignal([request({ state: "resolved" })], NOW)).toBeNull();
  });

  it("pulses once for a request that has just arrived, then holds a steady dot", () => {
    expect(deriveSlotRequestSignal([request()], NOW)?.motion).toBe("pulse-once");
    const later = deriveSlotRequestSignal([request()], NOW + 21_000);
    expect(later?.motion).toBe("none");
    expect(later?.dot).toBe("copper");
  });

  it("counts what is waiting and says so in words", () => {
    const taken = { state: "accepted", ownerUserId: "u1", ownerName: "Elaine" } as const;
    const signal = deriveSlotRequestSignal([request({ id: "a" }), request({ id: "b", ...taken })], NOW + 60_000);
    expect(signal?.openCount).toBe(2);
    expect(signal?.waitingCount).toBe(1);
    expect(signal?.label).toBe("2 requests · 1 waiting");
    expect(deriveSlotRequestSignal([request()], NOW)?.label).toBe("One request waiting");
    expect(deriveSlotRequestSignal([request(taken)], NOW)?.label).toBe("One request in hand");
  });

  it("is urgent only while an urgent request is still unanswered", () => {
    expect(deriveSlotRequestSignal([request({ urgency: "now" })], NOW)?.urgent).toBe(true);
    expect(deriveSlotRequestSignal([request({ urgency: "routine" })], NOW)?.urgent).toBe(false);
    expect(deriveSlotRequestSignal([request({ urgency: "now", state: "accepted", ownerUserId: "u1", ownerName: "Elaine" })], NOW)?.urgent).toBe(false);
  });

  it("goes on waiting once it is seen, and while it is handed on: neither is taken", () => {
    const seen = deriveSlotRequestSignal([request({ state: "acknowledged" })], NOW);
    expect([seen?.waitingCount, seen?.urgent, seen?.label]).toEqual([1, true, "One request waiting"]);
    const handed = deriveSlotRequestSignal([request({ state: "handed-over", ownerUserId: "u1", ownerName: "Fiona" })], NOW);
    expect([handed?.waitingCount, handed?.label]).toEqual([1, "One request waiting"]);
  });

  it("arrives again, with its one pulse, when it is opened again", () => {
    const old = request({ id: "old", createdAt: new Date(NOW - 180 * MIN).toISOString(), reopenedAt: new Date(NOW - 5_000).toISOString(), state: "reopened" });
    const signal = deriveSlotRequestSignal([old, request({ id: "newer", createdAt: new Date(NOW - 60 * MIN).toISOString() })], NOW);
    expect(signal).toMatchObject({ newestId: "old", newestAtMs: NOW - 5_000, motion: "pulse-once" });
    expect(deriveSlotAttention([old], NOW)).toMatchObject({ arrived: true, waitingSinceMs: NOW - 5_000 });
  });
});

describe("the copper ring", () => {
  it("is nothing when nothing is open", () => {
    expect(deriveSlotAttention([], NOW)).toBeNull();
    expect(deriveSlotAttention([request({ state: "resolved" })], NOW)).toBeNull();
  });

  it("says attention while a request has no owner, urgent while an urgent one has none", () => {
    expect(deriveSlotAttention([request({ urgency: "routine" })], NOW)?.level).toBe("attention");
    expect(deriveSlotAttention([request({ urgency: "now" })], NOW)?.level).toBe("urgent");
    // Seen is not owned.
    expect(deriveSlotAttention([request({ urgency: "now", state: "acknowledged" })], NOW)?.level).toBe("urgent");
  });

  it("says owned, by name, once every open request has a person", () => {
    const ring = deriveSlotAttention([
      request({ id: "a", state: "accepted", ownerUserId: "u1", ownerName: "Elaine", urgency: "now" }),
    ], NOW);
    expect(ring?.level).toBe("owned");
    expect(ring?.ownerName).toBe("Elaine");
    expect(ring?.unownedCount).toBe(0);
  });

  it("treats a handover in flight and a reopened request as unowned again", () => {
    expect(deriveSlotAttention([request({ state: "handed-over", ownerUserId: "u1", ownerName: "Fiona", urgency: "soon" })], NOW)?.level).toBe("attention");
    // …and an urgent one in flight is urgent again until the next person takes it.
    expect(deriveSlotAttention([request({ state: "handed-over", ownerUserId: "u1", ownerName: "Fiona", urgency: "now" })], NOW)?.level).toBe("urgent");
    expect(deriveSlotAttention([request({ state: "reopened", urgency: "routine" })], NOW)?.level).toBe("attention");
  });

  it("stamps once on arrival and knows how long the oldest has waited", () => {
    const ring = deriveSlotAttention([
      request({ id: "old", createdAt: new Date(NOW - 3 * MIN).toISOString() }),
      request({ id: "new", createdAt: new Date(NOW - 5_000).toISOString() }),
    ], NOW);
    expect(ring?.arrived).toBe(true);
    expect(ring?.waitingSinceMs).toBe(NOW - 3 * MIN);
    expect(deriveSlotAttention([request({ createdAt: new Date(NOW - 60_000).toISOString() })], NOW)?.arrived).toBe(false);
  });
});

describe("the UNOWNED rail and the next action", () => {
  it("lists every request nobody owns, urgent first then oldest, with its room", () => {
    const response = baseResponse();
    response.entries = [booking(60, 240), booking(60, 240, { id: BOOKING_2, spaceId: SALOON })];
    const board = deriveDayBoard(response, NOW, "Europe/London", [
      request({ id: "routine-old", urgency: "routine", createdAt: new Date(NOW - 10 * MIN).toISOString() }),
      request({ id: "now-new", urgency: "now", bookingId: BOOKING_2, kind: "chairs", quantity: 10, createdAt: new Date(NOW - 3 * MIN).toISOString() }),
      request({ id: "owned", state: "accepted", ownerUserId: "u1", ownerName: "Elaine" }),
    ]);
    expect(board.unowned.map((item) => item.id)).toEqual(["now-new", "routine-old"]);
    expect(board.unowned[0]?.line).toBe("Chairs × 10 · Saloon · waiting 3\u00a0min");
    // Urgent says so in capitals before the words; the line says both, once.
    expect(board.nextAction).toEqual({
      kind: "request", label: "URGENT", words: "Chairs × 10 · Saloon · waiting 3\u00a0min", urgent: true,
      line: "URGENT: Chairs × 10 · Saloon · waiting 3\u00a0min", bookingId: BOOKING_2, requestId: "now-new",
    });
    // Without the urgent one, the oldest is taken now.
    const routine = deriveDayBoard(response, NOW, "Europe/London", [
      request({ id: "routine-old", urgency: "routine", createdAt: new Date(NOW - 10 * MIN).toISOString() }),
    ]).nextAction;
    expect(routine).toMatchObject({ kind: "request", label: "Take now", urgent: false, requestId: "routine-old" });
    expect(routine.line).toBe(`Take now: ${routine.words}`);
  });

  it("counts the wait since a request was opened again or handed on, not since it was first asked", () => {
    const response = baseResponse();
    response.entries = [booking(60, 240)];
    const board = deriveDayBoard(response, NOW, "Europe/London", [
      request({ id: "again", urgency: "soon", state: "reopened", createdAt: new Date(NOW - 200 * MIN).toISOString(), reopenedAt: new Date(NOW - 4 * MIN).toISOString() }),
      request({ id: "first-ask", urgency: "soon", createdAt: new Date(NOW - 30 * MIN).toISOString() }),
      request({
        id: "handed", urgency: "soon", state: "handed-over", ownerUserId: "u-fiona", ownerName: "Fiona", handoverToUserId: "u-callum", handoverToName: "Callum",
        createdAt: new Date(NOW - 150 * MIN).toISOString(), handedOverAt: new Date(NOW - 12 * MIN).toISOString(),
      }),
    ]);
    expect(board.unowned.map((item) => [item.id, item.waitingSinceMs, item.line])).toEqual([
      ["first-ask", NOW - 30 * MIN, "Refreshments × 6 · Grand Hall · waiting 30\u00a0min"],
      ["handed", NOW - 12 * MIN, "Refreshments × 6 · Grand Hall · handed to Callum, waiting 12\u00a0min"],
      ["again", NOW - 4 * MIN, "Refreshments × 6 · Grand Hall · waiting 4\u00a0min"],
    ]);
  });

  it("tells nobody but the colleague it was handed to to take a request, and names it to the others after what they could take", () => {
    const response = baseResponse();
    response.entries = [booking(60, 240)];
    const handed = request({
      id: "handed", urgency: "soon", state: "handed-over", ownerUserId: "u-fiona", ownerName: "Fiona", handoverToUserId: "u-callum", handoverToName: "Callum",
      createdAt: new Date(NOW - 90 * MIN).toISOString(), handedOverAt: new Date(NOW - 40 * MIN).toISOString(),
    });
    const free = request({ id: "free", urgency: "routine", createdAt: new Date(NOW - 3 * MIN).toISOString() });
    const next = (requests: readonly DayBoardSlotRequest[], reader: string | null): readonly [string | null, string, string | null] => {
      const { nextAction } = deriveDayBoard(response, NOW, "Europe/London", requests, [], 0, reader);
      return [nextAction.label, nextAction.words, nextAction.requestId];
    };
    const line = (to: string): string => `Refreshments × 6 · Grand Hall · handed to ${to}, waiting 40\u00a0min`;
    // Callum is told to take it; Morag, Fiona who handed it on, and the wall are told whose it is to take.
    expect(next([handed], "u-callum")).toEqual(["Take now", line("you"), "handed"]);
    for (const reader of ["u-morag", "u-fiona", null]) expect(next([handed], reader)).toEqual(["Not taken yet", line("Callum"), "handed"]);
    // What a reader can take comes first, though it has waited less; for Callum his own has waited longest.
    expect(next([handed, free], "u-morag")[2]).toBe("free");
    expect(next([handed, free], "u-callum")[2]).toBe("handed");
    // An urgent one nobody has taken is everybody's to know of, before anything else.
    const urgent: DayBoardSlotRequest = { ...handed, urgency: "now" };
    expect(next([urgent, free], "u-morag")).toEqual(["URGENT", line("Callum"), "handed"]);
    expect(next([urgent, { ...free, urgency: "now" }], "u-morag")[2]).toBe("free");
  });

  it("names what a client wrote under a finished request, in its turn, and quotes nobody on the wall", () => {
    const response = baseResponse();
    response.entries = [booking(60, 240)];
    const wrote = (words: string, minutesAgo: number): DayBoardSlotRequest["clientWrote"] => ({
      messageId: "00000000-0000-4000-8000-0000000000e1", by: "Morag", words, count: 1, at: new Date(NOW - minutesAgo * MIN).toISOString(),
    });
    // Asked for hours ago and urgent then: finished, it presses nobody now.
    const finished = request({
      id: "finished", kind: "chairs", quantity: 10, urgency: "now", state: "resolved", ownerUserId: "u-callum", ownerName: "Callum",
      createdAt: new Date(NOW - 300 * MIN).toISOString(), clientWrote: wrote("Two are\nbroken.", 5),
    });
    const board = deriveDayBoard(response, NOW, "Europe/London", [
      request({ id: "older", urgency: "soon", createdAt: new Date(NOW - 9 * MIN).toISOString() }),
      finished,
      request({ id: "newer", urgency: "soon", createdAt: new Date(NOW - 2 * MIN).toISOString() }),
      { ...finished, id: "read-already", clientWrote: null },
    ]);
    expect(board.unowned.map((item) => item.id)).toEqual(["older", "finished", "newer"]);
    const line = "Chairs × 10 · Grand Hall · Morag wrote after this was finished, 5\u00a0min ago: “Two are broken.”";
    expect(board.unowned[1]).toMatchObject({ line, urgency: "routine", forReader: true, waitingSinceMs: NOW - 5 * MIN });
    const alone = deriveDayBoard(response, NOW, "Europe/London", [finished]).nextAction;
    expect(alone).toEqual({
      kind: "request", label: "A client wrote", words: line, urgent: false, line: `A client wrote: ${line}`, bookingId: BOOKING, requestId: "finished",
      onWall: "Chairs × 10 · Grand Hall · a client wrote after this was finished, 5\u00a0min ago",
    });
    // A slot has nothing to answer for a finished request, and wears no ring for it.
    expect(deriveDayBoard(response, NOW, "Europe/London", [finished]).lanes[0]?.slots[0]?.attention).toBeNull();
  });

  it("says who has left, where a client wrote about a request that nobody on the team has any more", () => {
    const response = baseResponse();
    response.entries = [booking(60, 240)];
    const left = request({
      id: "left", kind: "chairs", quantity: 10, urgency: "now", state: "accepted", ownerUserId: "u-callum", ownerName: "Callum",
      clientWrote: { messageId: "00000000-0000-4000-8000-0000000000e1", by: "Morag", words: "x".repeat(200), count: 2, at: new Date(NOW).toISOString() },
    });
    const { nextAction } = deriveDayBoard(response, NOW, "Europe/London", [left]);
    expect(nextAction.label).toBe("URGENT");
    expect(nextAction.words).toBe(`Chairs × 10 · Grand Hall · Morag wrote just now, and Callum is no longer on the team: “${"x".repeat(119)}…”`);
  });

  it("keeps no tier for a request asked for soon: after the urgent, the longest wait leads, as the day's sentence counts it", () => {
    const response = baseResponse();
    response.entries = [booking(60, 240)];
    const asked = [
      request({ id: "soon-new", urgency: "soon", createdAt: new Date(NOW - 20 * MIN).toISOString() }),
      request({ id: "routine-old", urgency: "routine", createdAt: new Date(NOW - 50 * MIN).toISOString() }),
    ];
    const board = deriveDayBoard(response, NOW, "Europe/London", [
      ...asked,
      request({ id: "urgent", urgency: "now", createdAt: new Date(NOW - 2 * MIN).toISOString() }),
    ]);
    expect(board.unowned.map((item) => item.id)).toEqual(["urgent", "routine-old", "soon-new"]);
    // With nothing urgent, the one to take now is the one that has waited longest.
    expect(deriveDayBoard(response, NOW, "Europe/London", asked).nextAction)
      .toMatchObject({ kind: "request", label: "Take now", requestId: "routine-old" });
  });

  it("names the nearest moment when nothing is waiting, and quiet when nothing is on", () => {
    const response = baseResponse();
    response.entries = [booking(200, 400), booking(9, 100, { id: BOOKING_2, spaceId: SALOON })];
    expect(deriveDayBoard(response, NOW).nextAction).toEqual({
      kind: "slot", label: null, words: "Saloon · Doors · 9\u00a0min", urgent: false, line: "Saloon · Doors · 9\u00a0min", bookingId: BOOKING_2, requestId: null,
    });
    const onlyLater = baseResponse();
    onlyLater.entries = [booking(200, 400)];
    expect(deriveDayBoard(onlyLater, NOW).nextAction.line).toBe("Next: Grand Hall · Chamber dinner · doors 16:20 (3\u00a0h\u00a020)");
    expect(deriveDayBoard(baseResponse(), NOW).nextAction).toEqual({ kind: "quiet", label: null, words: "Nothing scheduled.", urgent: false, line: "Nothing scheduled.", bookingId: null, requestId: null });
  });
});

describe("a booking titled by whoever asked", () => {
  it("is called by what it is, in its own slot and in the words of the one after it", () => {
    const response = baseResponse();
    response.turnaroundRules = RULES;
    response.entries = [
      booking(-240, -30, { title: "0141 552 2418 — Wedding", eventType: "wedding" }),
      booking(60, 240, { id: BOOKING_2 }),
    ];
    const board = deriveDayBoard(response, NOW, "Europe/London", []);
    const slots = board.lanes.find((lane) => lane.room.id === GRAND_HALL)?.slots ?? [];
    expect(slots.map((slot) => slot.title)).toEqual(["Wedding", "Chamber dinner"]);
    expect(JSON.stringify(board)).not.toContain("552");
  });

  it.each([["warning", "turnaroundWarning"], ["blocking", "exceptionDetail"]] as const)(
    "is called so in the words on a short changeover too, on both its cards: %s", (severity, said) => {
      const words = (one: string, other: string): string =>
        `Only 10 minutes between "${one}" and "${other}" in this space — the applicable turnaround guideline is 60 minutes (Dinner).`;
      const response = baseResponse();
      response.entries = [
        booking(-30, 90, { title: "0141 552 2418 — Wedding", eventType: "wedding" }),
        booking(100, 200, { id: BOOKING_2, title: "0141 552 2419 ext 4 — $& party", eventType: null }),
      ];
      response.conflicts.conflicts = [{
        id: "conflict-1", type: "insufficient_turnaround", severity, spaceId: GRAND_HALL,
        entryIds: [BOOKING, BOOKING_2], explanation: words("0141 552 2418 — Wedding", "0141 552 2419 ext 4 — $& party"),
      }];
      const slots = deriveDayBoard(response, NOW, "Europe/London", []).lanes.find((lane) => lane.room.id === GRAND_HALL)?.slots ?? [];
      expect(slots.map((slot) => slot.title)).toEqual(["Wedding", "$& party"]);
      expect(slots.map((slot) => slot[said])).toEqual([words("Wedding", "$& party"), words("Wedding", "$& party")]);
    },
  );
});

describe("requests reaching the board", () => {
  it("attaches a booking's own requests to its slot and nobody else's", () => {
    const response = baseResponse();
    response.entries = [booking(60, 240), booking(60, 240, { id: BOOKING_2, spaceId: SALOON, title: "Saloon drinks" })];
    const board = deriveDayBoard(response, NOW, "Europe/London", [
      request({ id: "a", bookingId: BOOKING }),
      request({ id: "b", bookingId: BOOKING_2 }),
      request({ id: "c", bookingId: BOOKING }),
    ]);
    const grand = board.lanes.find((lane) => lane.room.id === GRAND_HALL)?.slots[0];
    const saloon = board.lanes.find((lane) => lane.room.id === SALOON)?.slots[0];
    expect(grand?.requests.map((item) => item.id)).toEqual(["a", "c"]);
    expect(grand?.requestSignal?.openCount).toBe(2);
    expect(grand?.attention?.count).toBe(2);
    expect(saloon?.requests.map((item) => item.id)).toEqual(["b"]);
  });

  it("drops finished requests before they reach a slot, and ignores a request with no booking", () => {
    const response = baseResponse();
    response.entries = [booking(60, 240)];
    const board = deriveDayBoard(response, NOW, "Europe/London", [request({ id: "done", state: "resolved" }), request({ id: "loose", bookingId: null })]);
    const slot = board.lanes.find((lane) => lane.room.id === GRAND_HALL)?.slots[0];
    expect(slot?.requests).toEqual([]);
    expect(slot?.requestSignal).toBeNull();
    expect(slot?.attention).toBeNull();
    // A loose request still waits on the rail, with no room to name.
    expect(board.unowned.map((item) => item.id)).toEqual(["loose"]);
    expect(board.unowned[0]?.roomName).toBeNull();
  });

  it("still carries requests on a slot flagged as an exception", () => {
    const response = baseResponse();
    response.entries = [booking(60, 240), booking(255, 330, { id: BOOKING_2 })];
    response.conflicts.conflicts = [{
      id: "conflict-3", type: "insufficient_turnaround", severity: "blocking", spaceId: GRAND_HALL,
      entryIds: [BOOKING, BOOKING_2], explanation: "15 minutes between events; this changeover needs 90.",
    }];
    const slot = deriveDayBoard(response, NOW, "Europe/London", [request()]).lanes[0]?.slots[0];
    expect(slot?.state).toBe("exception");
    expect(slot?.requests).toHaveLength(1);
    expect(slot?.attention?.level).toBe("urgent");
  });
});
