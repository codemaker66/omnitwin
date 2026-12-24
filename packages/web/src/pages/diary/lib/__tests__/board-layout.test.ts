import { describe, expect, it } from "vitest";
import type { CalendarBookingEntry, CalendarEntry, CalendarPhaseEntry } from "@omnitwin/types";
import {
  filterBoardEntries,
  gapAsItStands,
  gapFit,
  laneGaps,
  laneUtilisation,
  layoutLane,
  needsAction,
} from "../board-layout.js";

// ---------------------------------------------------------------------------
// Board lane layout (T-493; Canon §8/§18) — pure interval packing, footprint
// grouping (phases render inside their booking's block), and the
// needs-action tray selection.
// ---------------------------------------------------------------------------

const SPACE = "00000000-0000-4000-8000-0000000000b1";

let counter = 0;

function bookingEntry(overrides: Partial<CalendarBookingEntry>): CalendarBookingEntry {
  counter += 1;
  return {
    entryType: "booking",
    id: `00000000-0000-4000-8000-0000000000${String(counter).padStart(2, "0")}`,
    spaceId: SPACE,
    kind: "ink",
    status: "active",
    state: "ink",
    title: `Booking ${String(counter)}`,
    eventType: null,
    startsAt: "2026-09-18T18:00:00.000Z",
    endsAt: "2026-09-18T23:00:00.000Z",
    rank: null,
    jointFlag: false,
    decisionAt: null,
    ownerUserId: null,
    nextAction: null,
    nextActionDueAt: null,
    eventId: null,
    seriesId: null,
    ...overrides,
  };
}

function phaseEntry(overrides: Partial<CalendarPhaseEntry>): CalendarPhaseEntry {
  counter += 1;
  return {
    entryType: "phase",
    id: `00000000-0000-4000-8000-0000000001${String(counter).padStart(2, "0")}`,
    spaceId: SPACE,
    eventId: "00000000-0000-4000-8000-0000000000ee",
    eventName: "Mackenzie–Ross wedding",
    name: "Setup",
    startsAt: "2026-09-19T08:00:00.000Z",
    endsAt: "2026-09-19T12:00:00.000Z",
    sortOrder: 0,
    ...overrides,
  };
}

describe("laneGaps — the dimensioned changeovers", () => {
  const RULES = [
    { spaceId: null, eventType: null, name: "House default", minutes: 90, isActive: true },
  ];

  function laneFor(entries: readonly (CalendarBookingEntry | CalendarPhaseEntry)[]) {
    return layoutLane(entries, SPACE);
  }

  it("dimensions the gap between neighbouring occupancies, tight when under the ink guideline", () => {
    const first = bookingEntry({
      startsAt: "2026-09-18T12:00:00.000Z",
      endsAt: "2026-09-18T16:00:00.000Z",
    });
    const second = bookingEntry({
      startsAt: "2026-09-18T17:00:00.000Z",
      endsAt: "2026-09-18T22:00:00.000Z",
    });
    const gaps = laneGaps(laneFor([first, second]), RULES);
    expect(gaps).toHaveLength(1);
    expect(gaps[0]?.minutes).toBe(60);
    expect(gaps[0]?.guidelineMinutes).toBe(90);
    expect(gaps[0]?.tight).toBe(true);
  });

  it("a wide-enough gap is dimensioned but never tight", () => {
    const first = bookingEntry({
      startsAt: "2026-09-18T10:00:00.000Z",
      endsAt: "2026-09-18T12:00:00.000Z",
    });
    const second = bookingEntry({
      startsAt: "2026-09-18T15:00:00.000Z",
      endsAt: "2026-09-18T20:00:00.000Z",
    });
    const gaps = laneGaps(laneFor([first, second]), RULES);
    expect(gaps[0]?.minutes).toBe(180);
    expect(gaps[0]?.tight).toBe(false);
  });

  it("tightness is measured only where the engine measures it: ink into ink", () => {
    const first = bookingEntry({
      startsAt: "2026-09-18T12:00:00.000Z",
      endsAt: "2026-09-18T16:00:00.000Z",
    });
    const pencil = bookingEntry({
      kind: "hold",
      state: "hold",
      rank: 1,
      startsAt: "2026-09-18T16:30:00.000Z",
      endsAt: "2026-09-18T20:00:00.000Z",
    });
    const gaps = laneGaps(laneFor([first, pencil]), RULES);
    expect(gaps).toHaveLength(1);
    expect(gaps[0]?.guidelineMinutes).toBeNull();
    expect(gaps[0]?.tight).toBe(false);
  });

  it("prospects never take part in a changeover", () => {
    const first = bookingEntry({
      startsAt: "2026-09-18T12:00:00.000Z",
      endsAt: "2026-09-18T16:00:00.000Z",
    });
    const prospect = bookingEntry({
      kind: "prospect",
      state: "prospect",
      startsAt: "2026-09-18T16:15:00.000Z",
      endsAt: "2026-09-18T18:00:00.000Z",
    });
    expect(laneGaps(laneFor([first, prospect]), RULES)).toHaveLength(0);
  });

  it("a gap is measured from occupancy extents — a setup phase eats into it", () => {
    const eventId = "00000000-0000-4000-8000-0000000000ee";
    const first = bookingEntry({
      startsAt: "2026-09-18T10:00:00.000Z",
      endsAt: "2026-09-18T12:00:00.000Z",
    });
    const second = bookingEntry({
      eventId,
      startsAt: "2026-09-18T16:00:00.000Z",
      endsAt: "2026-09-18T20:00:00.000Z",
    });
    const setup = phaseEntry({
      eventId,
      startsAt: "2026-09-18T14:00:00.000Z",
      endsAt: "2026-09-18T16:00:00.000Z",
    });
    const gaps = laneGaps(laneFor([first, second, setup]), RULES);
    expect(gaps[0]?.minutes).toBe(120); // 12:00 → 14:00, not 12:00 → 16:00
  });

  it("without rules on the wire, gaps still dimension — just never tight", () => {
    const first = bookingEntry({
      startsAt: "2026-09-18T12:00:00.000Z",
      endsAt: "2026-09-18T16:00:00.000Z",
    });
    const second = bookingEntry({
      startsAt: "2026-09-18T16:30:00.000Z",
      endsAt: "2026-09-18T20:00:00.000Z",
    });
    const gaps = laneGaps(laneFor([first, second]), undefined);
    expect(gaps[0]?.minutes).toBe(30);
    expect(gaps[0]?.tight).toBe(false);
  });

  it("a viewing between two confirmed functions is no changeover neighbour, so their short gap still shows (migration 0100)", () => {
    const first = bookingEntry({
      startsAt: "2026-09-18T10:00:00.000Z",
      endsAt: "2026-09-18T12:00:00.000Z",
    });
    const viewing = bookingEntry({
      kind: "viewing", state: "viewing",
      startsAt: "2026-09-18T12:15:00.000Z",
      endsAt: "2026-09-18T12:45:00.000Z",
    });
    const second = bookingEntry({
      startsAt: "2026-09-18T13:00:00.000Z",
      endsAt: "2026-09-18T18:00:00.000Z",
    });
    const gaps = laneGaps(laneFor([first, viewing, second]), RULES);
    // One gap, ink into ink, measured and short, as the server's turnaround
    // check measures it; not two unchecked gaps either side of the viewing.
    expect(gaps).toHaveLength(1);
    expect(gaps[0]).toMatchObject({
      id: `${first.id}:${second.id}`, minutes: 60, guidelineMinutes: 90, tight: true, unchecked: null,
    });
  });

  it("a viewing beside one function makes no changeover of its own", () => {
    const first = bookingEntry({
      startsAt: "2026-09-18T10:00:00.000Z",
      endsAt: "2026-09-18T12:00:00.000Z",
    });
    const viewing = bookingEntry({
      kind: "viewing", state: "viewing",
      startsAt: "2026-09-18T12:30:00.000Z",
      endsAt: "2026-09-18T13:30:00.000Z",
    });
    expect(laneGaps(laneFor([first, viewing]), RULES)).toHaveLength(0);
  });

  // -------------------------------------------------------------------------
  // The timeline measures as the server's check does (T-1031): a page that
  // worked it out again said "Enough time" where the check finds it short,
  // and drew gaps over time the room was taken.
  // -------------------------------------------------------------------------
  const EVENT = "00000000-0000-4000-8000-0000000000e1";
  const at = (day: number, time: string): string => `2026-09-${String(day).padStart(2, "0")}T${time}:00.000Z`;

  it("draws no gap inside a function that is still in the room, and measures from it to the next", () => {
    const wedding = bookingEntry({ startsAt: at(18, "09:00"), endsAt: at(18, "16:00") });
    const option = bookingEntry({ kind: "hold", state: "hold", rank: 1, startsAt: at(18, "10:00"), endsAt: at(18, "12:00") });
    const dinner = bookingEntry({ startsAt: at(18, "17:00"), endsAt: at(18, "22:00") });
    const gaps = laneGaps(laneFor([wedding, option, dinner]), RULES);
    expect(gaps).toHaveLength(1);
    expect(gaps[0]).toMatchObject({ id: `${wedding.id}:${dinner.id}`, minutes: 60, tight: true, unchecked: null });
  });

  it("counts a phase with no booking in the room as somebody there, named by its event", () => {
    const lunch = bookingEntry({ startsAt: at(18, "10:00"), endsAt: at(18, "12:00") });
    const setup = phaseEntry({ eventId: EVENT, eventName: "Guild dinner", startsAt: at(18, "12:30"), endsAt: at(18, "14:00") });
    const evening = bookingEntry({ startsAt: at(18, "16:00"), endsAt: at(18, "20:00") });
    const gaps = laneGaps(laneFor([lunch, setup, evening]), RULES);
    expect(gaps.map((gap) => [gap.before.title, gap.after.title, gap.minutes, gap.tight])).toEqual([
      [lunch.title, "Guild dinner", 30, true],
      ["Guild dinner", evening.title, 120, false],
    ]);
  });

  it("takes the changeover time for a phase's own kind of event, as the check does", () => {
    const lunch = bookingEntry({ startsAt: at(18, "10:00"), endsAt: at(18, "12:00") });
    const setup = phaseEntry({ eventId: EVENT, eventType: "wedding", startsAt: at(18, "14:00"), endsAt: at(18, "16:00") });
    const rules = [...RULES, { spaceId: null, eventType: "wedding", name: "Weddings", minutes: 180, isActive: true }];
    expect(laneGaps(laneFor([lunch, setup]), rules)[0]).toMatchObject({ minutes: 120, guidelineMinutes: 180, tight: true });
    // An older server's answer names no kind: only a time for any event applies.
    const unnamed = laneFor([lunch, phaseEntry({ eventId: EVENT, startsAt: at(18, "14:00"), endsAt: at(18, "16:00") })]);
    expect(laneGaps(unnamed, rules)[0]).toMatchObject({ guidelineMinutes: 90, tight: false });
  });

  it("does not stretch Friday's booking over Monday because one event has both", () => {
    const friday = bookingEntry({ eventId: EVENT, startsAt: at(18, "09:00"), endsAt: at(18, "17:00") });
    const between = bookingEntry({ startsAt: at(19, "18:00"), endsAt: at(19, "22:00") });
    const monday = bookingEntry({ eventId: EVENT, startsAt: at(21, "10:00"), endsAt: at(21, "17:00") });
    const mondaySetup = phaseEntry({ eventId: EVENT, startsAt: at(21, "08:00"), endsAt: at(21, "10:00") });
    const lane = laneFor([friday, between, monday, mondaySetup]);
    expect(lane.subRowCount).toBe(1);
    expect(lane.blocks.map((block) => block.segments.length)).toEqual([0, 0, 1]);
    expect(laneGaps(lane, RULES).map((gap) => [gap.before.id, gap.after.id, gap.minutes, gap.unchecked])).toEqual([
      [friday.id, between.id, 25 * 60, null],
      [between.id, monday.id, 34 * 60, null],
    ]);
  });

  it("says why it does not check: a provisional side, a closure, or one event's own days", () => {
    const first = bookingEntry({ eventId: EVENT, startsAt: at(18, "09:00"), endsAt: at(18, "12:00") });
    const second = bookingEntry({ eventId: EVENT, startsAt: at(19, "09:00"), endsAt: at(19, "12:00") });
    const closure = bookingEntry({ kind: "internal_block", state: "internal_block", startsAt: at(19, "13:00"), endsAt: at(19, "14:00") });
    const option = bookingEntry({ kind: "hold", state: "hold", rank: 1, startsAt: at(19, "15:00"), endsAt: at(19, "16:00") });
    const late = bookingEntry({ startsAt: at(19, "17:00"), endsAt: at(19, "18:00") });
    const lane = laneFor([first, second, closure, option, late]);
    // Two functions are four hours apart and every rule here is met.
    const easy = [{ spaceId: null, eventType: null, name: "House default", minutes: 60, isActive: true }];
    expect(laneGaps(lane, easy).map((gap) => gap.unchecked)).toEqual(["same_event", "closure", "closure", "provisional"]);
    const sameEvent = laneGaps(lane, easy)[0];
    if (sameEvent === undefined) throw new Error("no gap");
    expect(gapFit(sameEvent, { minutes: 60 })).toEqual({ kind: "unchecked", because: "same_event" });
  });

  it("does not let a provisional booking in between hide a changeover that is too short even without it", () => {
    const lunch = bookingEntry({ startsAt: at(18, "10:00"), endsAt: at(18, "12:00") });
    const option = bookingEntry({ kind: "hold", state: "hold", rank: 1, startsAt: at(18, "12:15"), endsAt: at(18, "12:30") });
    const dinner = bookingEntry({ startsAt: at(18, "13:00"), endsAt: at(18, "18:00") });
    const gaps = laneGaps(laneFor([lunch, option, dinner]), RULES);
    expect(gaps.map((gap) => [gap.id, gap.minutes, gap.tight])).toEqual([
      [`${lunch.id}:${option.id}`, 15, false],
      // The whole hour between the two is what is short, drawn where the room is free.
      [`${lunch.id}:${dinner.id}`, 60, true],
    ]);
    expect(gaps[1]).toMatchObject({
      startMs: Date.parse(lunch.endsAt), endMs: Date.parse(dinner.startsAt),
      drawnFromMs: Date.parse(option.endsAt), drawnToMs: Date.parse(dinner.startsAt),
    });
  });

  it("draws one that is too short over its own time when a provisional booking stands across the whole of it", () => {
    const breakfast = bookingEntry({ startsAt: at(18, "06:00"), endsAt: at(18, "08:00") });
    const option = bookingEntry({ kind: "hold", state: "hold", rank: 1, startsAt: at(18, "09:00"), endsAt: at(18, "23:30") });
    const lunch = bookingEntry({ startsAt: at(18, "13:00"), endsAt: at(18, "15:00") });
    const dinner = bookingEntry({ startsAt: at(18, "16:00"), endsAt: at(18, "23:00") });
    const late = bookingEntry({ startsAt: at(19, "10:00"), endsAt: at(19, "12:00") });
    const lane = laneFor([breakfast, option, lunch, dinner, late]);
    const gaps = laneGaps(lane, RULES);
    // In the order of the day, among those drawn where the room is free.
    expect(gaps.map((gap) => [gap.id, gap.minutes, gap.tight])).toEqual([
      [`${breakfast.id}:${option.id}`, 60, false],
      [`${lunch.id}:${dinner.id}`, 60, true],
      [`${option.id}:${late.id}`, 630, false],
    ]);
    expect(gaps[1]).toMatchObject({
      guidelineMinutes: 90, unchecked: null,
      drawnFromMs: Date.parse(lunch.endsAt), drawnToMs: Date.parse(dinner.startsAt),
    });
    // With time enough there is nothing to say of it.
    const easy = [{ spaceId: null, eventType: null, name: "House default", minutes: 60, isActive: true }];
    expect(laneGaps(lane, easy).map((gap) => gap.id)).not.toContain(`${lunch.id}:${dinner.id}`);
  });

  it("re-reads the gap between the same two functions, and finds none once another stands between them", () => {
    const lunch = bookingEntry({ startsAt: at(18, "10:00"), endsAt: at(18, "12:00") });
    const dinner = bookingEntry({ startsAt: at(18, "17:00"), endsAt: at(18, "22:00") });
    const id = `${lunch.id}:${dinner.id}`;
    expect(gapAsItStands(laneFor([lunch, dinner]), RULES, id)?.minutes).toBe(300);
    expect(gapAsItStands(laneFor([{ ...lunch, endsAt: at(18, "16:00") }, dinner]), RULES, id)).toMatchObject({ minutes: 60, tight: true });
    const tea = bookingEntry({ startsAt: at(18, "14:00"), endsAt: at(18, "15:00") });
    expect(gapAsItStands(laneFor([lunch, tea, dinner]), RULES, id)).toBeNull();
    // A provisional booking between them does not end their changeover.
    const option = bookingEntry({ kind: "hold", state: "hold", rank: 1, startsAt: at(18, "14:00"), endsAt: at(18, "15:00") });
    expect(gapAsItStands(laneFor([lunch, option, dinner]), RULES, id)?.minutes).toBe(300);
  });
});

describe("laneUtilisation — booked share, pure arithmetic", () => {
  const RANGE = {
    fromMs: Date.parse("2026-09-18T00:00:00.000Z"),
    toMs: Date.parse("2026-09-19T00:00:00.000Z"),
  };

  it("merges overlapping occupancies before measuring", () => {
    const first = bookingEntry({
      kind: "hold", state: "hold", rank: 1,
      startsAt: "2026-09-18T10:00:00.000Z",
      endsAt: "2026-09-18T16:00:00.000Z",
    });
    const second = bookingEntry({
      kind: "hold", state: "hold", rank: 2,
      startsAt: "2026-09-18T14:00:00.000Z",
      endsAt: "2026-09-18T18:00:00.000Z",
    });
    const share = laneUtilisation(layoutLane([first, second], SPACE), RANGE);
    expect(share).toBeCloseTo(8 / 24, 5);
  });

  it("clips to the visible range and ignores prospects", () => {
    const spillsOut = bookingEntry({
      startsAt: "2026-09-17T20:00:00.000Z",
      endsAt: "2026-09-18T04:00:00.000Z",
    });
    const prospect = bookingEntry({
      kind: "prospect", state: "prospect",
      startsAt: "2026-09-18T10:00:00.000Z",
      endsAt: "2026-09-18T22:00:00.000Z",
    });
    const share = laneUtilisation(layoutLane([spillsOut, prospect], SPACE), RANGE);
    expect(share).toBeCloseTo(4 / 24, 5);
  });

  it("an empty lane is 0 percent, never NaN", () => {
    expect(laneUtilisation(layoutLane([], SPACE), RANGE)).toBe(0);
  });

  it("counts a phase with no booking in the room: somebody is setting up there", () => {
    const setup = phaseEntry({ startsAt: "2026-09-18T08:00:00.000Z", endsAt: "2026-09-18T14:00:00.000Z" });
    expect(laneUtilisation(layoutLane([setup], SPACE), RANGE)).toBeCloseTo(6 / 24, 5);
  });

  it("does not count the days between two bookings of one event", () => {
    const eventId = "00000000-0000-4000-8000-0000000000ee";
    const before = bookingEntry({ eventId, startsAt: "2026-09-17T09:00:00.000Z", endsAt: "2026-09-17T17:00:00.000Z" });
    const after = bookingEntry({ eventId, startsAt: "2026-09-19T09:00:00.000Z", endsAt: "2026-09-19T17:00:00.000Z" });
    const setup = phaseEntry({ eventId, startsAt: "2026-09-19T07:00:00.000Z", endsAt: "2026-09-19T09:00:00.000Z" });
    expect(laneUtilisation(layoutLane([before, after, setup], SPACE), RANGE)).toBe(0);
  });

  it("never counts a viewing as booked time: it makes no date look busy (migration 0100)", () => {
    const viewing = bookingEntry({
      kind: "viewing", state: "viewing",
      startsAt: "2026-09-18T10:00:00.000Z",
      endsAt: "2026-09-18T16:00:00.000Z",
    });
    const dinner = bookingEntry({
      startsAt: "2026-09-18T18:00:00.000Z",
      endsAt: "2026-09-18T22:00:00.000Z",
    });
    expect(laneUtilisation(layoutLane([viewing], SPACE), RANGE)).toBe(0);
    expect(laneUtilisation(layoutLane([viewing, dinner], SPACE), RANGE)).toBeCloseTo(4 / 24, 5);
  });
});

describe("layoutLane packing", () => {
  it("keeps non-overlapping blocks on one sub-row (touching edges share)", () => {
    const entries: CalendarEntry[] = [
      bookingEntry({ id: "a".repeat(36), startsAt: "2026-09-18T08:00:00.000Z", endsAt: "2026-09-18T12:00:00.000Z" }),
      bookingEntry({ id: "b".repeat(36), startsAt: "2026-09-18T12:00:00.000Z", endsAt: "2026-09-18T17:00:00.000Z" }),
    ];
    const lane = layoutLane(entries, SPACE);
    expect(lane.subRowCount).toBe(1);
    expect(lane.blocks.map((block) => block.subRow)).toEqual([0, 0]);
  });

  it("stacks overlapping holds onto separate sub-rows deterministically", () => {
    const first = bookingEntry({
      id: "c".repeat(36),
      kind: "hold",
      state: "hold",
      rank: 1,
      startsAt: "2026-09-18T17:00:00.000Z",
      endsAt: "2026-09-18T23:30:00.000Z",
    });
    const second = bookingEntry({
      id: "d".repeat(36),
      kind: "hold",
      state: "hold",
      rank: 2,
      startsAt: "2026-09-18T18:00:00.000Z",
      endsAt: "2026-09-18T23:00:00.000Z",
    });
    const forward = layoutLane([first, second], SPACE);
    const reversed = layoutLane([second, first], SPACE);
    expect(forward.subRowCount).toBe(2);
    expect(forward).toEqual(reversed);
    expect(forward.blocks[0]?.entry.id).toBe("c".repeat(36));
    expect(forward.blocks[0]?.subRow).toBe(0);
    expect(forward.blocks[1]?.subRow).toBe(1);
  });

  it("ignores entries from other lanes", () => {
    const other = bookingEntry({ spaceId: "00000000-0000-4000-8000-0000000000b2" });
    const lane = layoutLane([other], SPACE);
    expect(lane.blocks).toHaveLength(0);
    expect(lane.subRowCount).toBe(1);
  });

  it("attaches phases to their booking as footprint segments", () => {
    const eventId = "00000000-0000-4000-8000-0000000000ee";
    const wedding = bookingEntry({
      id: "e".repeat(36),
      eventId,
      startsAt: "2026-09-19T08:00:00.000Z",
      endsAt: "2026-09-20T01:00:00.000Z",
    });
    const setup = phaseEntry({ eventId, name: "Setup", startsAt: "2026-09-19T08:00:00.000Z", endsAt: "2026-09-19T12:00:00.000Z", sortOrder: 0 });
    const live = phaseEntry({ eventId, name: "Ceremony", startsAt: "2026-09-19T12:00:00.000Z", endsAt: "2026-09-19T22:30:00.000Z", sortOrder: 1 });
    const lane = layoutLane([wedding, setup, live], SPACE);
    expect(lane.blocks).toHaveLength(1);
    expect(lane.blocks[0]?.segments.map((segment) => segment.name)).toEqual(["Setup", "Ceremony"]);
    expect(lane.orphanPhases).toHaveLength(0);
  });

  it("draws each phase in the booking it shares its time with, not in a later one it only touches", () => {
    const eventId = "00000000-0000-4000-8000-0000000000ee";
    const ceremony = bookingEntry({ eventId, startsAt: "2026-09-19T10:00:00.000Z", endsAt: "2026-09-19T14:00:00.000Z" });
    const dinner = bookingEntry({ eventId, startsAt: "2026-09-19T14:00:00.000Z", endsAt: "2026-09-19T22:00:00.000Z" });
    const vows = phaseEntry({ eventId, name: "Vows", startsAt: "2026-09-19T10:00:00.000Z", endsAt: "2026-09-19T14:00:00.000Z" });
    const lane = layoutLane([ceremony, dinner, vows], SPACE);
    expect(lane.blocks.map((block) => block.segments.map((segment) => segment.name))).toEqual([["Vows"], []]);
    expect(lane.subRowCount).toBe(1);
  });

  it("leaves a phase on another day where it is, on a strip of its own", () => {
    const eventId = "00000000-0000-4000-8000-0000000000ee";
    const wedding = bookingEntry({ eventId, startsAt: "2026-09-19T10:00:00.000Z", endsAt: "2026-09-19T22:00:00.000Z" });
    const dayBefore = phaseEntry({ eventId, name: "Early set-up", startsAt: "2026-09-18T15:00:00.000Z", endsAt: "2026-09-18T17:00:00.000Z" });
    const lane = layoutLane([wedding, dayBefore], SPACE);
    expect(lane.blocks[0]?.segments).toEqual([]);
    expect(lane.orphanPhases.map((phase) => phase.phase.id)).toEqual([dayBefore.id]);
  });

  it("renders phases with no booking in the lane as standalone footprint strips", () => {
    const orphan = phaseEntry({ eventId: "00000000-0000-4000-8000-0000000000ff" });
    const lane = layoutLane([orphan], SPACE);
    expect(lane.blocks).toHaveLength(0);
    expect(lane.orphanPhases).toHaveLength(1);
  });
});

describe("filterBoardEntries", () => {
  it("hides exited bookings by default and shows them on request", () => {
    const active = bookingEntry({ id: "f".repeat(36) });
    const released = bookingEntry({
      id: "0".repeat(36),
      kind: "hold",
      status: "released",
      state: "released",
    });
    expect(filterBoardEntries([active, released], { showExited: false })).toHaveLength(1);
    expect(filterBoardEntries([active, released], { showExited: true })).toHaveLength(2);
  });

  it("phases always pass through (the footprint is operational truth)", () => {
    const phase = phaseEntry({});
    expect(filterBoardEntries([phase], { showExited: false })).toHaveLength(1);
  });
});

describe("needsAction (the tray)", () => {
  const NOW = Date.parse("2026-09-01T09:00:00.000Z");

  it("selects overdue next actions and overdue decisions, most overdue first", () => {
    const overdueAction = bookingEntry({
      id: "1".repeat(36),
      kind: "hold",
      state: "hold",
      rank: 1,
      title: "MacLeod wedding",
      nextAction: "Call Fiona.",
      nextActionDueAt: "2026-08-25T09:00:00.000Z",
      decisionAt: "2026-09-20T09:00:00.000Z",
    });
    const overdueDecision = bookingEntry({
      id: "2".repeat(36),
      kind: "hold",
      state: "hold",
      rank: 2,
      title: "Robertson ceilidh",
      nextAction: "Chase band.",
      nextActionDueAt: "2026-09-03T09:00:00.000Z",
      decisionAt: "2026-08-30T09:00:00.000Z",
    });
    const fine = bookingEntry({
      id: "3".repeat(36),
      kind: "hold",
      state: "hold",
      rank: 1,
      nextActionDueAt: "2026-09-10T09:00:00.000Z",
      decisionAt: "2026-09-12T09:00:00.000Z",
    });
    const items = needsAction([overdueAction, overdueDecision, fine], NOW);
    expect(items.map((item) => item.entry.id)).toEqual(["1".repeat(36), "2".repeat(36)]);
    expect(items[0]?.reasons[0]).toContain("next action");
    expect(items[1]?.reasons[0]).toContain("decision");
  });

  it("flags a provisional hold with no option yet as work to do", () => {
    const unranked = bookingEntry({
      id: "4".repeat(36),
      kind: "hold",
      state: "hold",
      rank: null,
      nextActionDueAt: "2026-09-10T09:00:00.000Z",
      decisionAt: "2026-09-12T09:00:00.000Z",
    });
    const items = needsAction([unranked], NOW);
    expect(items).toHaveLength(1);
    expect(items[0]?.reasons.join(" ")).toContain("no option yet");
  });

  it("ignores inks, prospects, blocks, and exited holds", () => {
    const ink = bookingEntry({ id: "5".repeat(36) });
    const prospect = bookingEntry({ id: "6".repeat(36), kind: "prospect", state: "prospect" });
    const released = bookingEntry({
      id: "7".repeat(36),
      kind: "hold",
      status: "released",
      state: "released",
      nextActionDueAt: "2026-08-01T09:00:00.000Z",
    });
    expect(needsAction([ink, prospect, released], NOW)).toHaveLength(0);
  });

  it("leaves passed decision dates to the venue-wide list when the board has one (T-619)", () => {
    const overdueDecision = bookingEntry({
      id: "8".repeat(36),
      kind: "hold",
      state: "hold",
      rank: 1,
      nextActionDueAt: "2026-09-10T09:00:00.000Z",
      decisionAt: "2026-08-30T09:00:00.000Z",
    });
    expect(needsAction([overdueDecision], NOW)).toHaveLength(1);
    expect(needsAction([overdueDecision], NOW, { decisions: true })).toHaveLength(1);
    expect(needsAction([overdueDecision], NOW, { decisions: false })).toHaveLength(0);
  });
});
