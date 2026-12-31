import { describe, expect, it } from "vitest";
import type { CalendarResponse } from "@omnitwin/types";
import { boardRange } from "../../../diary/lib/board-time.js";
import { deriveDayBoard, type DayBoard, type DayBoardSlot } from "../day-board-state.js";

// ---------------------------------------------------------------------------
// The set-up time the Day Board gives is the one the setup sheet gives
// (T-1041): the booking's own doors, else its own earlier phase, else the
// venue's changeover time, else nothing. Read through deriveDayBoard, in the
// words the next action and the slot say.
// ---------------------------------------------------------------------------

const VENUE = "00000000-0000-4000-8000-000000000001";
const GRAND_HALL = "00000000-0000-4000-8000-0000000000a1";
const SALOON = "00000000-0000-4000-8000-0000000000a2";
const EVENT = "00000000-0000-4000-8000-0000000000e1";
const TZ = "Europe/London";
/** 13:00 on a summer Wednesday in Glasgow. */
const NOW = Date.parse("2026-09-16T12:00:00.000Z");
const MIN = 60_000;
const DAY = boardRange(NOW, "day", TZ);

type Entry = CalendarResponse["entries"][number];
type Rule = NonNullable<CalendarResponse["turnaroundRules"]>[number];

/** The house's own changeover time, for every room. */
function house(minutes: number): Rule {
  return { spaceId: null, eventType: null, name: "House", minutes, isActive: true };
}

/** An instant from the venue's clock on 16 September, or the 17th. */
function at(clock: string, day = "16"): string {
  return new Date(Date.parse(`2026-09-${day}T${clock}:00.000Z`) - 60 * MIN).toISOString();
}

function booking(startsAt: string, endsAt: string, overrides: Partial<{ id: string; spaceId: string; title: string; kind: "ink" | "viewing" | "internal_block" }> = {}): Entry {
  const kind = overrides.kind ?? "ink";
  return {
    entryType: "booking", id: overrides.id ?? "dinner", spaceId: overrides.spaceId ?? GRAND_HALL, kind, status: "active", state: kind,
    title: overrides.title ?? "Chamber dinner", eventType: "dinner", startsAt, endsAt,
    rank: null, jointFlag: false, decisionAt: null, ownerUserId: null, nextAction: null, nextActionDueAt: null, eventId: EVENT, seriesId: null,
  } as Entry;
}

function phase(name: string, startsAt: string, endsAt: string, templateKey?: string): Entry {
  return {
    entryType: "phase", id: `phase-${name}`, spaceId: GRAND_HALL, eventId: EVENT, eventName: "Chamber dinner", name, startsAt, endsAt, sortOrder: 0,
    ...(templateKey === undefined ? {} : { templateKey }),
  } as Entry;
}

function response(entries: readonly Entry[], turnaroundRules: readonly Rule[]): CalendarResponse {
  return {
    venueId: VENUE,
    range: { from: new Date(DAY.fromMs).toISOString(), to: new Date(DAY.toMs).toISOString() },
    rooms: [
      { id: GRAND_HALL, name: "Grand Hall", slug: "grand-hall", sortOrder: 0 },
      { id: SALOON, name: "Saloon", slug: "saloon", sortOrder: 1 },
    ],
    entries: [...entries],
    conflicts: { conflicts: [], checks: { inkDoubleBook: { status: "checked" }, holdOverlap: { status: "checked" }, turnaround: { status: "checked", uncoveredPairCount: 0, detail: "" } } },
    turnaroundRules: [...turnaroundRules],
  };
}

function board(entries: readonly Entry[], turnaroundRules: readonly Rule[] = [], nowMs = NOW): DayBoard {
  return deriveDayBoard(response(entries, turnaroundRules), nowMs, TZ);
}

/** The next action's words, each number's no-break space read as a space. */
function next(...given: Parameters<typeof board>): string {
  return board(...given).nextAction.line.replaceAll("\u00a0", " ");
}

function sole(...given: Parameters<typeof board>): DayBoardSlot {
  const slot = board(...given).lanes[0]?.slots[0];
  if (slot === undefined) throw new Error("no slot");
  return slot;
}

describe("the set-up time the Day Board gives", () => {
  it("gives the set-up the house rule asks for", () => {
    expect(next([booking(at("18:00"), at("23:00"))], [house(60)])).toBe("Next: Grand Hall · Chamber dinner · setup 17:00 (4 h)");
  });

  it("says doors when nothing says when set-up begins", () => {
    expect(next([booking(at("18:00"), at("23:00"))])).toBe("Next: Grand Hall · Chamber dinner · doors 18:00 (5 h)");
  });

  it("takes the booking's own phase before the rule", () => {
    expect(next([booking(at("18:00"), at("23:00")), phase("Setup", at("15:00"), at("18:00"))], [house(60)]))
      .toBe("Next: Grand Hall · Chamber dinner · setup 15:00 (2 h)");
  });

  it("does not take a phase inside the booking for its set-up", () => {
    expect(next([booking(at("18:00"), at("23:00")), phase("Dinner", at("19:00"), at("21:00"))], [house(60)]))
      .toBe("Next: Grand Hall · Chamber dinner · setup 17:00 (4 h)");
  });

  it("takes the booking's start where guests arrive later inside it", () => {
    // The hire holds its own set-up: no rule moves it to 15:00.
    expect(next([booking(at("16:00"), at("23:00")), phase("Arrival", at("18:00"), at("18:30"))], [house(60)]))
      .toBe("Next: Grand Hall · Chamber dinner · setup 16:00 (3 h)");
  });

  it("says that set-up has begun", () => {
    expect(next([booking(at("18:00"), at("23:00"))], [house(360)])).toBe("Next: Grand Hall · Chamber dinner · setup from 12:00, doors 18:00");
    // At its very minute it has begun.
    expect(next([booking(at("18:00"), at("23:00"))], [house(300)])).toBe("Next: Grand Hall · Chamber dinner · setup from 13:00, doors 18:00");
  });

  it("names the day of a set-up before midnight for doors after it", () => {
    expect(next([booking(at("00:30", "17"), at("03:00", "17"))], [house(60)])).toBe("Next: Grand Hall · Chamber dinner · setup Wed 23:30 (10 h 30)");
  });

  it("gives a show-round no set-up", () => {
    expect(next([booking(at("18:00"), at("18:30"), { kind: "viewing" })], [house(60)])).toBe("Next: Grand Hall · Chamber dinner · doors 18:00 (5 h)");
    // Nor a room the house has taken out of use, whatever phase is its own.
    expect(next([booking(at("18:00"), at("20:00"), { kind: "internal_block" }), phase("Setup", at("16:00"), at("18:00"))], [house(60)]))
      .toBe("Next: Grand Hall · Chamber dinner · doors 18:00 (5 h)");
  });

  it("names first the room whose set-up comes first", () => {
    expect(next([
      booking(at("17:00"), at("20:00"), { id: "hall", title: "Lecture" }),
      booking(at("18:00"), at("23:00"), { id: "saloon", spaceId: SALOON, title: "Supper" }),
    ], [{ spaceId: SALOON, eventType: null, name: "Saloon", minutes: 180, isActive: true }]))
      .toBe("Next: Saloon · Supper · setup 15:00 (2 h)");
  });

  it("in the hour before doors", () => {
    const soon = [booking(at("13:45"), at("17:00"))];
    const ruled = sole(soon, [house(60)]);
    expect([ruled.state, ruled.countdown]).toEqual(["organisers-due", "Setting up · doors 13:45"]);
    const unruled = sole(soon);
    expect([unruled.state, unruled.countdown]).toEqual(["organisers-due", "Doors · 45\u00a0min"]);
    // A rule shorter than the wait: the set-up is still ahead, and the words
    // change at its minute, so the board's clock ticks then.
    const short = sole(soon, [house(35)]);
    expect([short.state, short.countdown, short.nextBoundaryMs]).toEqual(["organisers-due", "Organisers · 10\u00a0min", NOW + 10 * MIN]);
    expect([ruled.nextBoundaryMs, unruled.nextBoundaryMs]).toEqual([NOW + 15 * MIN, NOW + 15 * MIN]);
    // Due by its own phase hours ahead: a long wait is said in hours.
    const blocked = sole([booking(at("16:00"), at("20:00"), { kind: "internal_block" }), phase("Setup", at("13:30"), at("16:00"))]);
    expect([blocked.state, blocked.countdown]).toEqual(["organisers-due", "Doors · 3\u00a0h"]);
  });

  it("counts to the doors, not to a set-up, when a room is not cleared and no set-up of its own is planned", () => {
    // By the house's hour the set-up began at 17:00: "45 min until setup"
    // would stand under "Setting up".
    const lunch = { ...booking(at("13:00"), at("16:30"), { id: "lunch", title: "Lunch" }), eventId: null } as Entry;
    const nowMs = Date.parse(at("17:15"));
    const seen = [{ bookingId: "lunch", spaceId: GRAND_HALL, kind: "done" as const, observedAt: at("16:30") }];
    const dinner = deriveDayBoard(response([lunch, booking(at("18:00"), at("23:00"))], [house(60)]), nowMs, TZ, [], seen).lanes[0]?.slots[1];
    expect([dinner?.countdown, dinner?.exceptionDetail]).toEqual([
      "Changeover at risk · Setting up · doors 18:00", "Lunch not yet cleared · 45\u00a0min until doors, 1\u00a0h needed",
    ]);
    // With a set-up of its own planned, it is that which the time runs to.
    const planned = deriveDayBoard(
      response([lunch, booking(at("18:00"), at("23:00")), phase("Setup", at("17:30"), at("18:00"))], [house(60)]), nowMs, TZ, [], seen,
    ).lanes[0]?.slots[1];
    expect(planned?.exceptionDetail).toBe("Lunch not yet cleared · 15\u00a0min until setup, 1\u00a0h needed");
  });

  it("looks no further back than a day before the booking", () => {
    const after = (getIn: string): DayBoardSlot =>
      sole([booking(at("18:00"), at("23:00")), phase("Get-in", at(getIn, "15"), at("20:00", "15"))], [house(60)]);
    // A day before to the minute, it is this booking's set-up.
    expect([after("18:00").setupFromMs, after("18:00").countdown]).toEqual([Date.parse(at("18:00", "15")), "Setting up · doors 18:00"]);
    // An hour more and it is another day's work: the rule speaks.
    expect(after("17:00").setupFromMs).toBe(Date.parse(at("17:00")));
  });

  // One event with two visits to a room on one day: a breakfast, and the
  // dinner that evening. The clear-down planned between them clears the
  // breakfast; the sheet opens no set-up with it, and neither does the board.
  describe("when one event visits a room twice", () => {
    const breakfast = booking(at("09:00"), at("11:00"), { id: "breakfast", title: "Chamber breakfast" });
    const dinner = booking(at("18:00"), at("23:00"));
    const slots = (entries: readonly Entry[], nowMs = NOW): readonly DayBoardSlot[] => board(entries, [house(60)], nowMs).lanes[0]?.slots ?? [];

    it.each([
      ["of an hour", at("12:00")],
      ["with no length yet", at("11:00")],
    ])("does not take the clear-down after the first, %s, for the set-up of the second", (_, until) => {
      const day = [breakfast, dinner, phase("Breakdown", at("11:00"), until, "breakdown")];
      expect(next(day, [house(60)])).toBe("Next: Grand Hall · Chamber dinner · setup 17:00 (4 h)");
      const [first, second] = slots(day, Date.parse(at("11:15")));
      // The breakfast has the room to clear, and the dinner's turn-round is the day between them.
      expect([first?.state, first?.segments.clearDownEndsAtMs]).toEqual(["clear-down", Date.parse(at("12:00"))]);
      expect([second?.state, second?.setupStartsAtMs, second?.setupFromMs]).toEqual(["scheduled", Date.parse(at("18:00")), Date.parse(at("17:00"))]);
      expect(second?.gapBefore).toEqual({ minutes: 420, neededMinutes: 60, short: false });
    });

    it("takes the second's own set-up, planned after that clear-down", () => {
      const day = [breakfast, dinner, phase("Breakdown", at("11:00"), at("12:00"), "breakdown"), phase("Setup", at("15:00"), at("17:30"))];
      expect(next(day, [house(60)])).toBe("Next: Grand Hall · Chamber dinner · setup 15:00 (2 h)");
      expect(slots(day)[1]?.setupStartsAtMs).toBe(Date.parse(at("15:00")));
    });

    it("begins the second's set-up with its booking where its guests arrive later inside it", () => {
      const day = [breakfast, booking(at("16:00"), at("23:00")), phase("Breakdown", at("11:00"), at("12:00"), "breakdown"), phase("Guests in", at("18:00"), at("18:30"), "arrival")];
      expect(next(day, [house(60)])).toBe("Next: Grand Hall · Chamber dinner · setup 16:00 (3 h)");
    });

    it("nor the clear-down of the night before, whose booking this day's board does not hold", () => {
      const lunch = booking(at("12:30"), at("16:00"), { title: "Chamber lunch" });
      const night = phase("Breakdown", at("23:00", "15"), at("00:30"), "breakdown");
      const [slot] = slots([lunch, night], Date.parse(at("10:00")));
      expect([slot?.state, slot?.setupFromMs]).toEqual(["scheduled", Date.parse(at("11:30"))]);
    });

    it("reads a phase that does not say its kind, as an older server sends it, as it did", () => {
      expect(slots([dinner, phase("Get-in", at("11:00"), at("12:00"))])[0]?.setupFromMs).toBe(Date.parse(at("11:00")));
    });
  });
});
