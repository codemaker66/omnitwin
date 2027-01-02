import { describe, expect, it } from "vitest";
import { NO_TIME_TO_SET, addRotaDays, rotaInstant, sheetClock, type DoorScheduleEntry, type HallkeeperSheetV2 } from "@omnitwin/types";
import {
  NO_LAYOUT,
  boardOf,
  callGapsOf,
  callLinesOf,
  cardsOf,
  careGapsOf,
  careLinesOf,
  countLine,
  dayCounts,
  dayMembership,
  doorBarsOf,
  milestonesOf,
  onDutyGapsOf,
  onDutyLinesOf,
  sheetsInOrder,
  type BoardBlock,
  type DayCard,
  type DaySpan,
  type DayUse,
  type HallkeeperDay,
} from "../services/hallkeeper-day-facts.js";
import { venueDayWindow } from "../services/public-discovery.js";
import { careFacts, factsOf, shortDay, type Fact } from "../services/sheet-pdf/blocks.js";
import {
  CROWDED_BREAKFAST_TITLE,
  CROWDED_EXHIBITION_TITLE,
  LONG_TITLE,
  NO_CHANGEOVER_TITLE,
  NO_LAYOUT_TITLE,
  NO_TIME_TITLE,
  STUDY_BOARD_TITLE,
  STUDY_DATE,
  STUDY_PRINTED_AT,
  STUDY_WEDDING_TITLE,
  UNAVAILABLE_LAYOUT,
  UNAVAILABLE_TITLE,
  bst,
  clockChangeDay,
  copyOf,
  crowdedDay,
  dayOf,
  emptyDay,
  instructionsOf,
  longTextDay,
  room,
  studyBoardUse,
  studyDay,
  studyWeddingUse,
  useOf,
  windowEdgeDay,
  withUnknowns,
} from "./fixtures/hallkeeper-day-fixtures.js";
import { boardMeetingSheet, longTextSheet, oneAllergySheet, weddingSheet } from "./fixtures/hallkeeper-sheet-fixtures.js";

// ---------------------------------------------------------------------------
// The venue day's facts (T-696 F): which bookings a day holds, what it counts,
// the board of rooms against time, the doors, and one card per event booking,
// worded by the rules the sheet's own header prints.
// ---------------------------------------------------------------------------

const LONDON = "Europe/London";
const spanOf = (date: string): DaySpan => ({ ...venueDayWindow(date, LONDON), midnightMs: rotaInstant(date, 0, LONDON), nextMidnightMs: rotaInstant(addRotaDays(date, 1), 0, LONDON) });
/** What the care list says of an event whose details name no need while its setup has notes. */
const readNotes = (where: string): unknown => ({ text: `Read the notes on the setup sheet for ${where}`, tone: "quiet" });
const READ_ALL_NOTES = { text: "Read the notes on all of today's setup sheets", tone: "quiet" };
const study = (uses: readonly DayUse[]): HallkeeperDay => dayOf(STUDY_DATE, STUDY_PRINTED_AT, uses);

function bookingOf(day: HallkeeperDay, title: string): DayUse {
  const found = day.uses.find((use) => use.booking.title === title);
  if (found === undefined) throw new Error(`No use titled ${title}`);
  return found;
}

function blockOf(day: HallkeeperDay, title: string): BoardBlock {
  const id = bookingOf(day, title).booking.bookingId;
  const found = boardOf(day).rows.flatMap((row) => row.lanes.flat()).find((block) => block.bookingId === id);
  if (found === undefined) throw new Error(`No block for ${title}`);
  return found;
}

function cardOf(day: HallkeeperDay, title: string): DayCard {
  const found = cardsOf(day).find((card) => card.title === title);
  if (found === undefined) throw new Error(`No card titled ${title}`);
  return found;
}

function factOf(sheet: HallkeeperSheetV2, label: string): Fact {
  const found = factsOf(sheet).find((fact) => fact.label === label);
  if (found === undefined) throw new Error(`No fact ${label}`);
  return found;
}

function printedOf(use: DayUse): HallkeeperSheetV2 {
  const sheet = use.sheets?.printed[0];
  if (sheet === undefined) throw new Error(`${use.booking.title} prints no sheet`);
  return sheet;
}

/** A copy of the wedding's sheet with its final deadline, guests in, Setup from, name or guest count changed. */
function weddingWith(serial: number, change: { name?: string; final?: string; eventStart?: string; setupBy?: string | null; guestCount?: number }): HallkeeperSheetV2 {
  const sheet = copyOf(weddingSheet(), serial, change.name);
  const instructions = instructionsOf(sheet);
  const { final } = change;
  if (final !== undefined) {
    sheet.instructions = { ...instructions, phaseDeadlines: instructions.phaseDeadlines.map((deadline) => deadline.phase === "final" ? { ...deadline, deadline: final } : deadline) };
  }
  if (sheet.timing !== null && (change.eventStart !== undefined || change.setupBy !== undefined)) {
    const eventStart = change.eventStart ?? sheet.timing.eventStart;
    const setupBy = change.setupBy === undefined ? sheet.timing.setupBy : change.setupBy;
    sheet.timing = { eventStart, setupBy, bufferMinutes: setupBy === null ? null : Math.round((Date.parse(eventStart) - Date.parse(setupBy)) / 60_000) };
  }
  if (change.guestCount !== undefined) sheet.config = { ...sheet.config, guestCount: change.guestCount };
  return sheet;
}

/** A copy of the board meeting's sheet with only these doors on its schedule. */
function withDoors(serial: number, entries: readonly DoorScheduleEntry[]): HallkeeperSheetV2 {
  const sheet = copyOf(boardMeetingSheet(), serial);
  sheet.instructions = { ...instructionsOf(sheet), doorSchedule: { entries: [...entries] } };
  return sheet;
}

const door = (label: string, ...events: readonly (readonly [kind: "open" | "lock", at: string])[]): DoorScheduleEntry =>
  ({ label, events: events.map(([kind, at]) => ({ kind, at, note: "" })) });

/** The day plus a lunch in the South Gallery whose sheet has no guest count. */
function withGuestless(day: HallkeeperDay): HallkeeperDay {
  return dayOf(day.date, day.printedAt, [...day.uses, useOf({
    booking: 51, event: 51, room: room("south-gallery"), title: "Lunch with no guest count",
    startsAt: bst(12), endsAt: bst(14), printed: [weddingWith(51, { guestCount: 0 })],
  })]);
}

/** One wedding in two rooms, set for `setFor`: the ceremony drawn in the Saloon for 80, the breakfast in the Grand Hall for 120. */
function weddingInTwoRooms(setFor: number | null = 120): HallkeeperDay {
  const numbers = { setFor, expected: null };
  return study([
    useOf({ booking: 61, event: 61, numbers, room: room("saloon"), title: "Wedding ceremony", startsAt: bst(13), endsAt: bst(14), printed: [weddingWith(61, { name: "Saloon ceremony layout", guestCount: 80 })] }),
    useOf({ booking: 62, event: 61, numbers, room: room("grand-hall"), title: "Wedding breakfast", startsAt: bst(14, 30), endsAt: bst(0, 30, 1), printed: [weddingWith(62, {})] }),
  ]);
}

/** The study wedding with the numbers its event has, its one layout drawn for `drawn` and approved unless it says otherwise. */
function weddingFor(numbers: DayUse["numbers"], drawn = 120, approved = true): HallkeeperDay {
  const sheet = weddingWith(63, { guestCount: drawn });
  return study([useOf({
    booking: 63, event: 63, numbers, room: room("grand-hall"), title: STUDY_WEDDING_TITLE, startsAt: bst(14, 30), endsAt: bst(0, 30, 1),
    printed: [approved ? sheet : { ...sheet, approval: null }],
  })]);
}

function twoEventsSameServiceDoor(): HallkeeperDay {
  return study([
    useOf({ booking: 71, event: 71, room: room("robert-adam-room"), title: "Morning meeting", startsAt: bst(9), endsAt: bst(12), printed: [withDoors(71, [door("Service door", ["open", bst(9)], ["lock", bst(18)])])] }),
    useOf({ booking: 72, event: 72, room: room("saloon"), title: "Afternoon meeting", startsAt: bst(13), endsAt: bst(15), printed: [withDoors(72, [door("Service door", ["open", bst(9)], ["lock", bst(18)])])] }),
  ]);
}

/** Two meetings whose sheets each give the Service door one window, opening and locking at the times given. */
function serviceDoorWindows(first: readonly [string, string], second: readonly [string, string]): HallkeeperDay {
  return study([
    useOf({ booking: 76, event: 76, room: room("robert-adam-room"), title: "Morning meeting", startsAt: bst(9), endsAt: bst(12), printed: [withDoors(76, [door("Service door", ["open", first[0]], ["lock", first[1]])])] }),
    useOf({ booking: 77, event: 77, room: room("saloon"), title: "Afternoon meeting", startsAt: bst(13), endsAt: bst(15), printed: [withDoors(77, [door("Service door", ["open", second[0]], ["lock", second[1]])])] }),
  ]);
}

/** One wedding booking whose two layouts both print. */
function twoLayoutWedding(): HallkeeperDay {
  return study([useOf({
    booking: 95, event: 95, room: room("grand-hall"), title: "Wedding with two layouts", startsAt: bst(14, 30), endsAt: bst(0, 30, 1),
    printed: [weddingWith(95, { name: "Rounds layout" }), weddingWith(96, { name: "Banquet layout" })],
  })]);
}

function twoEventsDifferentServiceDoor(): HallkeeperDay {
  return study([
    useOf({ booking: 73, event: 73, room: room("robert-adam-room"), title: "Morning meeting", startsAt: bst(9), endsAt: bst(12), printed: [withDoors(73, [door("Service door", ["open", bst(8)], ["lock", bst(12)])])] }),
    // The same door written in another case is the same door.
    useOf({ booking: 74, event: 74, room: room("saloon"), title: "Afternoon meeting", startsAt: bst(13), endsAt: bst(15), printed: [withDoors(74, [door("service door", ["open", bst(9)], ["lock", bst(18)])])] }),
  ]);
}

describe("which day a booking belongs to", () => {
  it("puts 22:00 Sat 24 Oct to 01:30 Sun on Saturday's day, not Sunday's", () => {
    const b = { startsAt: "2026-10-24T21:00:00.000Z", endsAt: "2026-10-25T01:30:00.000Z" };
    expect(dayMembership(b, spanOf("2026-10-24"))).toBe("today");
    expect(dayMembership(b, spanOf("2026-10-25"))).toBe("outside");
  });
  it("counts Saturday 24 Oct 2026 as 25 hours: 03:30 GMT Sunday is Saturday's, 04:00 is Sunday's", () => {
    const sat = spanOf("2026-10-24");
    expect(sat.endMs - sat.startMs).toBe(25 * 3_600_000);
    expect(dayMembership({ startsAt: "2026-10-25T03:30:00.000Z", endsAt: "2026-10-25T04:15:00.000Z" }, sat)).toBe("today");
    expect(dayMembership({ startsAt: "2026-10-25T04:00:00.000Z", endsAt: "2026-10-25T05:00:00.000Z" }, sat)).toBe("outside");
  });
  it("gives one begun after midnight to the day that holds most of it: a hire of the whole day is that day's, an after-party the night before's", () => {
    const wholeDay = { startsAt: bst(0), endsAt: bst(23, 59) };
    expect(["2026-10-23", "2026-10-24", "2026-10-25"].map((date) => dayMembership(wholeDay, spanOf(date)))).toEqual(["outside", "today", "outside"]);
    const afterParty = { startsAt: bst(1), endsAt: bst(5) };
    expect(["2026-10-23", "2026-10-24", "2026-10-25"].map((date) => dayMembership(afterParty, spanOf(date)))).toEqual(["today", "continuing", "outside"]);
    // What is left of the after-party in the morning is the night's before, whose sheets have its own.
    const left = useOf({ booking: 90, event: 90, room: room("saloon"), title: "After-party", ...afterParty, continues: true });
    expect(blockOf(study([left]), "After-party").label).toBe("From Fri 23 Oct · After-party");
    expect(careGapsOf(study([left]))).toEqual([{ text: "See the sheets of Fri 23 Oct for Saloon", tone: "quiet" }]);
    // The night the clocks go back, 01:30 BST to 07:00 GMT is mostly the night's before: real hours count, not the clock's.
    const slip = { startsAt: bst(1, 30, 1), endsAt: "2026-10-25T07:00:00.000Z" };
    expect(dayMembership(slip, spanOf("2026-10-25"))).toBe("continuing");
    const sunday = dayOf("2026-10-25", STUDY_PRINTED_AT, [useOf({ booking: 94, event: 94, room: room("saloon"), title: "Late party", ...slip, continues: true })]);
    expect(careGapsOf(sunday)).toEqual([{ text: "See the sheets of Sat 24 Oct for Saloon", tone: "quiet" }]);
    // Three whole days, from midnight: its sheets are its first day's.
    const fair = useOf({ booking: 91, event: 91, room: room("saloon"), title: "Fair", startsAt: bst(0, 0, -1), endsAt: bst(23, 59, 1), continues: true });
    expect(blockOf(study([fair]), "Fair").label).toBe("From Fri 23 Oct · Fair");
  });
  it("draws work that no booking holds as a bar with its words, and gives it no card, no sheet and no count", () => {
    const work = (serial: number, provisional: boolean): DayUse => useOf({
      booking: serial, event: serial, room: room("saloon"), kind: "work", title: "Campbell–Rao wedding", work: { name: "Setup", provisional }, startsAt: bst(18), endsAt: bst(20),
    });
    const day = study([studyWeddingUse(), work(92, false)]);
    const block = blockOf(day, "Campbell–Rao wedding");
    expect([block.label, block.tone, block.ready, block.settingUp, block.notes]).toEqual(["Setup · Campbell–Rao wedding", "house", null, null, []]);
    expect(cardsOf(day)).toHaveLength(1);
    expect(sheetsInOrder(day)).toHaveLength(1);
    expect(dayCounts(day)).toMatchObject({ events: 1, provisional: 0 });
    expect(careGapsOf(day)).toEqual(careGapsOf(study([studyWeddingUse()])));
    const held = blockOf(study([work(93, true)]), "Campbell–Rao wedding");
    expect([held.label, held.tone]).toEqual(["Provisional · Setup · Campbell–Rao wedding", "hold"]);
    expect(countLine(dayCounts(study([work(93, true)])))).toBe("No events start today");
  });
  it("shows a booking begun on an earlier day as continuing", () => {
    const day = crowdedDay();
    const exhibition = day.uses.find((use) => use.continues);
    expect(exhibition?.booking.title).toBe(CROWDED_EXHIBITION_TITLE);
    if (exhibition === undefined) return;
    expect(dayMembership(exhibition.booking, spanOf(day.date))).toBe("continuing");
    const block = blockOf(day, CROWDED_EXHIBITION_TITLE);
    expect(block.tone).toBe("continuing");
    expect(block.label).toBe(`From Thu 12 Nov · ${CROWDED_EXHIBITION_TITLE}`);
    expect(block.notes).toEqual([{ text: "until Mon 16 Nov 17:00", tone: "quiet" }]);
    expect(block.startMs).toBe(boardOf(day).range.startMs);
    expect([block.ready, block.settingUp]).toEqual([null, null]);
    // Its event's card and sheet belong to the day it started; the same event's private view is today's.
    expect(cardsOf(day).filter((card) => card.title === CROWDED_EXHIBITION_TITLE)).toEqual([]);
  });
});

it("labels the board's hours by the wall clock across the change", () => {
  expect(boardOf(clockChangeDay()).ticks.map((t) => t.label)).toEqual(["22", "23", "00", "01", "01", "02", "03"]);
});

it("draws an event past midnight to its end and keeps the board at least six hours", () => {
  const board = boardOf(clockChangeDay());
  const [block] = board.rows.flatMap((row) => row.lanes.flat());
  expect(block?.endMs).toBe(Date.parse("2026-10-25T01:30:00.000Z"));
  expect(board.range).toEqual({ startMs: Date.parse("2026-10-24T21:00:00.000Z"), endMs: Date.parse("2026-10-25T03:00:00.000Z") });
  expect(board.ticks.map((tick) => tick.atMs)).toEqual(Array.from({ length: 7 }, (_, hour) => Date.parse("2026-10-24T21:00:00.000Z") + hour * 3_600_000));
});

it("runs the board's hours to the end of a booking that began earlier and ends today, and no further for one that goes on", () => {
  const exhibition = (endsAt: string): HallkeeperDay => study([useOf({
    booking: 114, event: 114, room: room("north-gallery"), title: "Exhibition", startsAt: bst(10, 0, -2), endsAt, continues: true,
  })]);
  const leaves = boardOf(exhibition(bst(17)));
  expect(leaves.range.endMs).toBe(Date.parse(bst(17)));
  expect(leaves.rows.flatMap((row) => row.lanes.flat())[0]?.endMs).toBe(Date.parse(bst(17)));
  const stays = boardOf(exhibition(bst(17, 0, 2)));
  expect(stays.range.endMs - stays.range.startMs).toBe(6 * 3_600_000);
});

describe("counts never invent a value", () => {
  it("reads the study day as 2 events · 2 rooms · 130 guests", () => { expect(countLine(dayCounts(studyDay()))).toBe("2 events · 2 rooms · 130 guests"); });
  it("names an event with no guest count", () => { expect(countLine(dayCounts(withGuestless(studyDay())))).toBe("3 events · 3 rooms · 130 guests · guests not set for 1 event"); });
  it("counts one event in two rooms once, at its larger room", () => {
    expect(countLine(dayCounts(weddingInTwoRooms()))).toBe("1 event · 2 rooms · 120 guests");
    // The crowded day: 16 confirmed bookings are 14 events (the wedding in three rooms counts once; the exhibition by its
    // private view, its own gallery only continuing); the whisky tasting is a hold, named and never summed.
    expect(countLine(dayCounts(crowdedDay()))).toBe("14 events · 6 rooms · 1,130 guests · 1 provisional booking");
  });
  it("counts the rooms its board shows, on every kind of day", () => {
    for (const day of [studyDay(), crowdedDay(), withUnknowns(), weddingInTwoRooms(), emptyDay()]) expect(dayCounts(day).rooms).toBe(boardOf(day).rows.length);
  });
  it("says when no event has a count", () => { expect(countLine({ events: 2, rooms: 2, guests: 0, guestsUnset: 2, provisional: 0, bookings: 2 })).toBe("2 events · 2 rooms · guests not set"); });
  it("says a day with nothing booked is so, and counts in the singular", () => {
    expect(countLine(dayCounts(study([])))).toBe("Nothing booked on the Diary for this day");
    expect(countLine({ events: 1, rooms: 1, guests: 1, guestsUnset: 0, provisional: 0, bookings: 1 })).toBe("1 event · 1 room · 1 guest");
    expect(countLine(dayCounts(withUnknowns()))).toBe("6 events · 6 rooms · 250 guests · guests not set for 3 events");
  });
  it("never sums competing holds: they are provisional bookings", () => {
    const hold = (serial: number, title: string, rank: number, jointFlag: boolean, guestCount: number): DayUse => useOf({
      booking: serial, event: serial, room: room("saloon"), kind: "hold", rank, jointFlag, title,
      startsAt: bst(18), endsAt: bst(22), printed: [weddingWith(serial, { guestCount })],
    });
    const holds = [hold(111, "First enquiry", 1, false, 80), hold(112, "Second enquiry", 2, false, 90), hold(113, "Joint enquiry", 1, true, 100)];
    expect(dayCounts(study(holds))).toEqual({ events: 0, rooms: 1, guests: 0, guestsUnset: 0, provisional: 3, bookings: 3 });
    expect(countLine(dayCounts(study(holds)))).toBe("No confirmed events start today · 3 provisional bookings");
    expect(countLine(dayCounts(study([studyBoardUse(), studyWeddingUse(), holds[0]!])))).toBe("2 events · 3 rooms · 130 guests · 1 provisional booking");
    expect(countLine({ events: 0, rooms: 1, guests: 0, guestsUnset: 0, provisional: 1, bookings: 1 })).toBe("No confirmed events start today · 1 provisional booking");
  });
  it("says no events start today over a board with only continuing uses, viewings or house blocks", () => {
    const exhibition = study([useOf({
      booking: 114, event: 114, room: room("north-gallery"), title: "Exhibition", startsAt: bst(10, 0, -2), endsAt: bst(17, 0, 2), continues: true,
    })]);
    expect(dayCounts(exhibition)).toEqual({ events: 0, rooms: 1, guests: 0, guestsUnset: 0, provisional: 0, bookings: 1 });
    expect(countLine(dayCounts(exhibition))).toBe("No events start today");
    const viewing = study([useOf({ booking: 115, event: null, room: room("saloon"), kind: "viewing", title: "Show-round", startsAt: bst(11), endsAt: bst(12) })]);
    expect(countLine(dayCounts(viewing))).toBe("No events start today");
    expect(countLine({ events: 0, rooms: 1, guests: 0, guestsUnset: 0, provisional: 0, bookings: 1 })).toBe("No events start today");
  });
});

describe("doors", () => {
  it("merges identical windows from two events into one bar with no event named", () => { expect(doorBarsOf(twoEventsSameServiceDoor()).map((d) => d.label)).toEqual(["Service door 09:00–18:00"]); });
  it("merges a door's overlapping or touching windows into the spans it is open, and keeps the gaps", () => {
    // 08:00–12:00 and 09:00–18:00, the second written in another case: one door, open 08:00 to 18:00.
    const merged = doorBarsOf(twoEventsDifferentServiceDoor());
    expect(merged.map((d) => [d.door, d.times, d.label])).toEqual([["Service door", "08:00–18:00", "Service door 08:00–18:00"]]);
    expect(merged.map((d) => [d.fromMs, d.toMs])).toEqual([[Date.parse(bst(8)), Date.parse(bst(18))]]);
    const apart = doorBarsOf(serviceDoorWindows([bst(8), bst(10)], [bst(14), bst(18)]));
    expect(apart.map((d) => [d.door, d.times, d.label])).toEqual([
      ["Service door", "08:00–10:00", "Service door 08:00–10:00"],
      ["Service door", "14:00–18:00", "Service door 14:00–18:00"],
    ]);
    expect(doorBarsOf(serviceDoorWindows([bst(8), bst(12)], [bst(12), bst(14)])).map((d) => d.label)).toEqual(["Service door 08:00–14:00"]);
  });
  it("names no booking on any door, and gives each of the crowded day's doors one name", () => {
    const day = crowdedDay();
    const bars = doorBarsOf(day);
    for (const bar of bars) for (const use of day.uses) expect(bar.label).not.toContain(use.booking.title);
    // Counted by hand from the fixtures: the wedding sheets' two doors and the long-text sheet's two; the
    // board meeting's sheets have none. Each door's windows overlap from first to last, so one span each.
    const doors = [...new Set(bars.map((bar) => bar.door))];
    expect(doors).toHaveLength(4);
    const labels = (sheet: HallkeeperSheetV2): string[] => instructionsOf(sheet).doorSchedule?.entries.map((entry) => entry.label) ?? [];
    expect([...doors].sort()).toEqual([...labels(weddingSheet()), ...labels(longTextSheet())].sort());
    expect(bars.map((bar) => bar.times)).toEqual(["06:30–Sun 00:00", "06:30–23:00", "17:00–Sun 01:30", "17:00–22:00"]);
    for (const bar of bars) expect(bar.label).toBe(`${bar.door} ${bar.times}`);
  });
  it("names a missing lock or opening", () => {
    const day = study([useOf({
      booking: 75, event: 75, room: room("robert-adam-room"), title: "Meeting", startsAt: bst(9), endsAt: bst(12),
      printed: [withDoors(75, [
        door("Main door", ["open", bst(12, 30)]),
        door("Side door", ["lock", bst(18)]),
        // An open and a lock of one door written in two cases make one window.
        door("Stair door", ["open", bst(9)]),
        door("STAIR DOOR", ["lock", bst(11)]),
      ])],
    })]);
    const bars = doorBarsOf(day);
    expect(bars.map((d) => d.label)).toEqual(["Stair door 09:00–11:00", "Main door opens 12:30 · locking not set", "Side door locks 18:00 · opening not set"]);
    expect(bars.map((d) => [d.door, d.times])).toEqual([["Stair door", "09:00–11:00"], ["Main door", "opens 12:30 · locking not set"], ["Side door", "locks 18:00 · opening not set"]]);
    expect(bars.map((d) => [d.fromMs, d.toMs])).toEqual([[Date.parse(bst(9)), Date.parse(bst(11))], [Date.parse(bst(12, 30)), null], [null, Date.parse(bst(18))]]);
    expect(doorBarsOf(clockChangeDay())).toEqual([]);
  });
  it("lists team briefings as milestones, merged when equal", () => {
    expect(milestonesOf(studyDay()).map((m) => m.label)).toEqual(["11:30 Team briefing"]);
    expect(milestonesOf(weddingInTwoRooms()).map((m) => m.label)).toEqual(["11:30 Team briefing"]);
    expect(milestonesOf(studyDay()).map((m) => m.atMs)).toEqual([Date.parse(bst(11, 30))]);
  });
});

describe("the board", () => {
  it("draws booked room uses only: a ceremony in the wedding's notes gets no row", () => {
    const board = boardOf(studyDay());
    expect(board.rows.map((row) => row.room.name)).toEqual(["Grand Hall", "Robert Adam Room"]);
    // The wedding's Setup from at 08:00 opens the board; its main door locking at 00:30 closes it, on the hour after.
    expect(board.range).toEqual({ startMs: Date.parse(bst(8)), endMs: Date.parse(bst(1, 0, 1)) });
  });
  it("ticks Ready at the sheet's Ready by and bands Setting up from its Setup from", () => {
    const day = studyDay();
    const wedding = blockOf(day, STUDY_WEDDING_TITLE);
    expect(wedding.ready).toEqual({ atMs: Date.parse(bst(13, 30)), label: "Ready 13:30" });
    expect(wedding.settingUp).toEqual({ fromMs: Date.parse(bst(8)), toMs: Date.parse(bst(13, 30)), label: "Setting up from 08:00" });
    expect([wedding.label, wedding.tone]).toEqual([`${STUDY_WEDDING_TITLE} · 120`, "event"]);
    const board = blockOf(day, STUDY_BOARD_TITLE);
    expect(board.ready).toEqual({ atMs: Date.parse(bst(9)), label: "Ready 09:00" });
    expect(board.settingUp).toEqual({ fromMs: Date.parse(bst(8, 30)), toMs: Date.parse(bst(9)), label: "Setting up from 08:30" });
    const late = study([useOf({
      booking: 81, event: 81, room: room("grand-hall"), title: "Late-ready wedding", startsAt: bst(18, 30), endsAt: bst(23),
      printed: [weddingWith(81, { eventStart: bst(18, 30), final: bst(18, 45) })],
    })]);
    expect(blockOf(late, "Late-ready wedding").ready?.label).toBe("Ready 18:45, 15 min after guests come in");
  });
  it("names no time to set, no changeover time and a missing layout on the board", () => {
    const day = withUnknowns();
    const noTime = blockOf(day, NO_TIME_TITLE);
    expect(noTime.settingUp).toBeNull();
    expect(noTime.notes).toEqual([{ text: NO_TIME_TO_SET, tone: "alert" }]);
    const noChangeover = blockOf(day, NO_CHANGEOVER_TITLE);
    expect(noChangeover.settingUp).toBeNull();
    expect(noChangeover.notes).toEqual([{ text: "Draft", tone: "alert" }, { text: "No changeover time for this room", tone: "alert" }, { text: "guests not set", tone: "quiet" }]);
    const noLayout = blockOf(day, NO_LAYOUT_TITLE);
    expect([noLayout.label, noLayout.notes]).toEqual([NO_LAYOUT_TITLE, [{ text: "No layout linked", tone: "quiet" }]]);
    expect(noLayout.ready).toEqual({ atMs: Date.parse(bst(13)), label: "Ready 13:00" });
  });
  it("says on the board that a room is still held for an event that is not going ahead, and gives it no card", () => {
    const [use] = studyDay().uses;
    if (use === undefined) throw new Error("the study day has no uses");
    const held: DayUse = { ...use, sheets: null, timing: null, booking: { ...use.booking, bookingId: "held", eventId: null, eventNotGoingAhead: true, title: "Cancelled supper" } };
    const day = { ...studyDay(), uses: [...studyDay().uses, held] };
    expect(blockOf(day, "Cancelled supper").notes).toEqual([{ text: "No longer going ahead", tone: "alert" }]);
    expect(cardsOf(day)).toHaveLength(2);
  });
  it("marks a draft on the board, and says nothing of an approved sheet", () => {
    expect(blockOf(studyDay(), STUDY_BOARD_TITLE).notes).toEqual([{ text: "Draft", tone: "alert" }]);
    expect(blockOf(studyDay(), STUDY_WEDDING_TITLE).notes).toEqual([]);
  });
  it("labels a booking whose every sheet is unavailable Sheet unavailable, with no tick", () => {
    const block = blockOf(withUnknowns(), UNAVAILABLE_TITLE);
    expect(block.label).toBe(`Sheet unavailable · ${UNAVAILABLE_TITLE}`);
    expect([block.ready, block.settingUp]).toEqual([null, null]);
    expect(block.notes.filter((note) => /unavailable/iu.test(note.text))).toEqual([]);
  });
  it("labels a booking with 1 of 2 sheets unavailable in words and keeps the printed sheet's tick", () => {
    const day = study([useOf({
      booking: 82, event: 82, room: room("grand-hall"), title: "Wedding with one sheet missing", startsAt: bst(14, 30), endsAt: bst(0, 30, 1),
      printed: [weddingWith(82, { name: "Rounds layout" })], unavailable: ["Banquet layout"],
    })]);
    const block = blockOf(day, "Wedding with one sheet missing");
    expect(block.label).toBe("1 of 2 sheets unavailable · Wedding with one sheet missing · 120");
    expect(block.ready?.label).toBe("Ready 13:30");
    expect(cardOf(day, "Wedding with one sheet missing").lines).toContainEqual({
      text: "Banquet layout: the approved sheet is unavailable. Contact venue staff before using a replacement.", tone: "alert",
    });
  });
  it("clamps the board to the venue day: a door opening before 04:00 and a lock after the next 04:00", () => {
    expect(boardOf(windowEdgeDay()).range).toEqual(venueDayWindow("2026-11-14", "Europe/London"));
  });
  it("names a setup start before the board starts with its day", () => {
    const evening = (setupBy: string | null): HallkeeperDay => {
      const sheet = copyOf(boardMeetingSheet(), 83);
      sheet.timing = { eventStart: bst(18, 30), setupBy, bufferMinutes: setupBy === null ? null : Math.round((Date.parse(bst(18, 30)) - Date.parse(setupBy)) / 60_000) };
      return study([useOf({ booking: 83, event: 83, room: room("saloon"), title: "Evening reception", startsAt: bst(18, 30), endsAt: bst(23), printed: [sheet] })]);
    };
    const day = evening(bst(16, 0, -1));
    const board = boardOf(day);
    expect(blockOf(day, "Evening reception").settingUp).toEqual({ fromMs: board.range.startMs, toMs: Date.parse(bst(18, 30)), label: "Setting up from Fri 16:00" });
    expect(board.range.startMs).toBe(boardOf(evening(null)).range.startMs);
    expect(board.range.startMs).toBe(Date.parse(bst(18)));
  });
  it("never widens the board for a Ready by before the day: its tick is clipped at the edge", () => {
    const sheet = copyOf(boardMeetingSheet(), 84);
    sheet.timing = { eventStart: bst(18, 30), setupBy: bst(16, 0, -1), bufferMinutes: 1590 };
    sheet.instructions = { ...instructionsOf(sheet), phaseDeadlines: [{ phase: "final", deadline: bst(20, 0, -1), reason: "" }] };
    const day = study([useOf({ booking: 84, event: 84, room: room("saloon"), title: "Evening reception", startsAt: bst(18, 30), endsAt: bst(23), printed: [sheet] })]);
    const board = boardOf(day);
    expect(board.range.startMs).toBe(Date.parse("2026-10-24T17:00:00.000Z"));
    const block = blockOf(day, "Evening reception");
    expect(block.ready).toEqual({ atMs: board.range.startMs, label: `Ready ${sheetClock(bst(20, 0, -1), bst(18, 30), "Europe/London")}` });
    expect(block.ready?.label).toBe("Ready Fri 20:00");
    // Setup from Friday 16:00 to Ready by Friday 20:00 lies wholly before the board.
    expect(block.settingUp).toBeNull();
  });
  it("gives overlapping holds their own lanes, each with its option in words", () => {
    const hold = (serial: number, title: string, startsAt: string, endsAt: string, rank: number, jointFlag: boolean): DayUse =>
      useOf({ booking: serial, event: serial, room: room("saloon"), kind: "hold", rank, jointFlag, title, startsAt, endsAt });
    const day = study([
      hold(91, "First enquiry", bst(18), bst(22), 1, false),
      hold(92, "Second enquiry", bst(19), bst(23), 2, false),
      hold(93, "Joint enquiry", bst(18, 30), bst(21), 1, true),
    ]);
    const [saloon] = boardOf(day).rows;
    expect(saloon?.lanes.map((lane) => lane.map((block) => block.label))).toEqual([
      ["Provisional · 1st option · First enquiry"],
      ["Provisional · Joint 1st · Joint enquiry"],
      ["Provisional · 2nd option · Second enquiry"],
    ]);
    expect(saloon?.lanes.flat().map((block) => block.tone)).toEqual(["hold", "hold", "hold"]);
    expect(cardOf(day, "Joint enquiry").standing).toBe("Provisional · Joint 1st");
    expect(cardOf(day, "Second enquiry").standing).toBe("Provisional · 2nd option");
    expect(cardOf(studyDay(), STUDY_WEDDING_TITLE).standing).toBeNull();
    // Back-to-back bookings share a lane: the crowded Grand Hall's four functions fill one.
    expect(boardOf(crowdedDay()).rows.find((row) => row.room.name === "Grand Hall")?.lanes.length).toBe(1);
  });
  it("words a viewing and a house block as the Day Board does", () => {
    const day = crowdedDay();
    const viewing = blockOf(day, "Show-round · June 2027 wedding enquiry");
    expect([viewing.label, viewing.tone]).toEqual(["Viewing · Show-round · June 2027 wedding enquiry", "viewing"]);
    // The crowded day's house block says so in its own title, so its bar does not say it twice.
    const house = blockOf(day, "House block · deep clean");
    expect([house.label, house.tone]).toEqual(["House block · deep clean", "house"]);
    for (const block of [viewing, house]) expect([block.ready, block.settingUp, block.notes]).toEqual([null, null, []]);
    const plain = study([useOf({ booking: 94, event: null, room: room("saloon"), kind: "internal_block", title: "Deep clean", startsAt: bst(9), endsAt: bst(10) })]);
    expect(blockOf(plain, "Deep clean").label).toBe("House block · Deep clean");
    expect(cardsOf(plain)).toEqual([]);
    // A house block that carries an event says so on its bar too, not by colour alone.
    const withEvent = study([useOf({
      booking: 116, event: 116, room: room("saloon"), kind: "internal_block", title: "Kitchen deep clean", startsAt: bst(9), endsAt: bst(10),
      printed: [copyOf(boardMeetingSheet(), 116)],
    })]);
    const block = blockOf(withEvent, "Kitchen deep clean");
    expect([block.label, block.tone]).toEqual(["House block · Kitchen deep clean · 10", "house"]);
    expect(block.labelParts).toEqual({ lead: "House block", title: "Kitchen deep clean", tail: "10" });
  });
  it("gives each bar its label's parts, whose join is the label", () => {
    const crowded = crowdedDay();
    const blocks = boardOf(crowded).rows.flatMap((row) => row.lanes.flat());
    expect(blocks.length).toBe(21);
    for (const block of blocks) {
      const { lead, title, tail } = block.labelParts;
      expect(block.label).toBe([lead, title, tail].filter((part): part is string => part !== null).join(" · "));
    }
    expect(blockOf(crowded, CROWDED_EXHIBITION_TITLE).labelParts).toEqual({ lead: "From Thu 12 Nov", title: CROWDED_EXHIBITION_TITLE, tail: null });
    expect(blockOf(crowded, "House block · deep clean").labelParts).toEqual({ lead: null, title: "House block · deep clean", tail: null });
    const hold = study([useOf({
      booking: 117, event: 117, room: room("saloon"), kind: "hold", rank: 1, title: "First enquiry", startsAt: bst(18), endsAt: bst(22),
      printed: [copyOf(boardMeetingSheet(), 117)],
    })]);
    expect(blockOf(hold, "First enquiry").labelParts).toEqual({ lead: "Provisional · 1st option", title: "First enquiry", tail: "10" });
    const missing = study([useOf({
      booking: 118, event: 118, room: room("grand-hall"), title: "Wedding with one sheet missing", startsAt: bst(14, 30), endsAt: bst(0, 30, 1),
      printed: [weddingWith(118, { name: "Rounds layout" })], unavailable: ["Banquet layout"],
    })]);
    expect(blockOf(missing, "Wedding with one sheet missing").labelParts).toEqual({ lead: "1 of 2 sheets unavailable", title: "Wedding with one sheet missing", tail: "120" });
  });
});

describe("cards, care and people", () => {
  it("makes one card per event booking in time order, titled by the booking", () => {
    const crowded = cardsOf(crowdedDay());
    expect(crowded.length).toBe(17);
    expect([crowded[0]?.room, crowded[0]?.title, crowded[0]?.readyBy.value]).toEqual(["Grand Hall", CROWDED_BREAKFAST_TITLE, "07:45"]);
    // Two bookings at 14:30 go in the venue's room order.
    expect(cardsOf(withUnknowns()).map((card) => card.title)).toEqual([STUDY_BOARD_TITLE, NO_CHANGEOVER_TITLE, NO_LAYOUT_TITLE, STUDY_WEDDING_TITLE, NO_TIME_TITLE, UNAVAILABLE_TITLE]);
  });
  it("says a draft, an approval, several layouts and a missing sheet in words", () => {
    const day = studyDay();
    const approved = `Approved by ${weddingSheet().approval?.approverName ?? "?"} · v3`;
    expect(cardOf(day, STUDY_BOARD_TITLE).lines).toEqual([
      { text: "Draft · not yet approved. Check with the duty manager before setting up.", tone: "draft" },
    ]);
    expect(cardOf(day, STUDY_WEDDING_TITLE).lines).toEqual([{ text: approved, tone: "approved" }]);
    // One sheet needs pointing to only when it goes by another name than its event.
    expect([boardMeetingSheet().config.name, weddingSheet().config.name]).toEqual([STUDY_BOARD_TITLE, STUDY_WEDDING_TITLE]);
    const renamed = study([useOf({ booking: 72, event: 72, room: room("saloon"), title: "Renamed since", startsAt: bst(14, 30), endsAt: bst(20), printed: [weddingWith(72, { name: "Banquet layout" })] })]);
    expect(cardOf(renamed, "Renamed since").lines).toEqual([{ text: approved, tone: "approved" }, { text: "Its sheet: Banquet layout", tone: "quiet" }]);
    expect(cardOf(twoLayoutWedding(), "Wedding with two layouts").lines).toEqual([
      { text: "2 layouts are linked for this room. Each sheet follows; check which with the duty manager.", tone: "alert" },
      { text: approved, tone: "approved" },
      { text: "Its sheet: Banquet layout", tone: "quiet" },
      { text: approved, tone: "approved" },
      { text: "Its sheet: Rounds layout", tone: "quiet" },
    ]);
    expect(cardOf(withUnknowns(), NO_LAYOUT_TITLE).lines).toEqual([{ text: "No setup sheet: no layout is linked to this event for Saloon.", tone: "alert" }]);
    expect(cardOf(withUnknowns(), UNAVAILABLE_TITLE).lines).toEqual([
      { text: `${UNAVAILABLE_LAYOUT}: the approved sheet is unavailable. Contact venue staff before using a replacement.`, tone: "alert" },
    ]);
  });
  it("states a card with no layout linked", () => {
    expect(cardOf(withUnknowns(), NO_LAYOUT_TITLE).state).toEqual({ text: "No layout", tone: "alert" });
  });
  it("states a card whose every sheet is unavailable", () => {
    expect(cardOf(withUnknowns(), UNAVAILABLE_TITLE).state).toEqual({ text: "Unavailable", tone: "alert" });
  });
  it("states a card with two layouts linked", () => {
    expect(cardOf(twoLayoutWedding(), "Wedding with two layouts").state).toEqual({ text: "2 layouts", tone: "alert" });
  });
  it("states an approved card with its version", () => {
    expect(cardOf(studyDay(), STUDY_WEDDING_TITLE).state).toEqual({ text: "Approved", tone: "approved" });
  });
  it("states a draft", () => {
    expect(cardOf(studyDay(), STUDY_BOARD_TITLE).state).toEqual({ text: "Draft", tone: "draft" });
  });
  it("states a card with some of its sheets unavailable in the board label's words, above its approval", () => {
    // Its one printed sheet is approved, yet the missing one is what the row must say.
    const day = study([useOf({
      booking: 119, event: 119, room: room("grand-hall"), title: "Wedding with one sheet missing", startsAt: bst(14, 30), endsAt: bst(0, 30, 1),
      printed: [weddingWith(119, { name: "Rounds layout" })], unavailable: ["Banquet layout"],
    })]);
    expect(cardOf(day, "Wedding with one sheet missing").state).toEqual({ text: "1 missing", tone: "alert" });
    expect(blockOf(day, "Wedding with one sheet missing").labelParts.lead).toBe("1 of 2 sheets unavailable");
  });
  const NOT_SET = { label: "Guests", value: "—", caption: "not set" };
  it("takes Ready by and Guests in from the sheet's header, else from the booking", () => {
    const day = studyDay();
    const wedding = cardOf(day, STUDY_WEDDING_TITLE);
    const sheet = printedOf(bookingOf(day, STUDY_WEDDING_TITLE));
    expect(wedding.readyBy).toEqual(factOf(sheet, "Ready by"));
    expect(wedding.readyBy).toEqual({ label: "Ready by", value: "13:30", caption: "60 min before guests come in", tone: "accent" });
    expect(wedding.guestsIn).toEqual(factOf(sheet, "Guests in"));
    expect([wedding.guests, wedding.layout, wedding.readyByOf]).toEqual([{ label: "Set for", value: "120", caption: "" }, "Dinner rounds", null]);
    const unknowns = withUnknowns();
    const noLayout = cardOf(unknowns, NO_LAYOUT_TITLE);
    expect(noLayout.readyBy).toEqual({ label: "Ready by", value: "13:00", caption: "when guests come in", tone: "accent" });
    expect(noLayout.guestsIn).toEqual({ label: "Guests in", value: "13:00", caption: "Sat 24 Oct · UK time", tone: "plain" });
    expect([noLayout.guests, noLayout.layout, noLayout.store]).toEqual([NOT_SET, "No layout linked", []]);
    const unavailable = cardOf(unknowns, UNAVAILABLE_TITLE);
    expect(unavailable.readyBy).toEqual({ label: "Ready by", value: "—", caption: "Sheet unavailable", tone: "alert" });
    expect(unavailable.guestsIn).toEqual({ label: "Guests in", value: "15:00", caption: "Sat 24 Oct · UK time", tone: "plain" });
    expect([unavailable.guests, unavailable.layout]).toEqual([NOT_SET, "Sheet unavailable"]);
    expect(cardOf(unknowns, NO_CHANGEOVER_TITLE).guests).toEqual(NOT_SET);
  });
  it("reads the doors of a booking with no sheet to print, whose hire starts with its set-up", () => {
    // Hired from 13:00, guests in at 15:30: with no layout linked, and with its one layout's sheet unavailable.
    const hire = { startsAt: bst(13), endsAt: bst(18), timing: { eventStart: bst(15, 30), setupBy: bst(13), bufferMinutes: 150 } };
    const day = dayOf(STUDY_DATE, STUDY_PRINTED_AT, [
      useOf({ booking: 51, event: 51, room: room("saloon"), title: NO_LAYOUT_TITLE, ...hire }),
      useOf({ booking: 52, event: 52, room: room("reception-room"), title: UNAVAILABLE_TITLE, unavailable: [UNAVAILABLE_LAYOUT], ...hire }),
    ]);
    const cards = cardsOf(day);
    const noLayout = cards.find((card) => card.title === NO_LAYOUT_TITLE);
    expect(noLayout?.guestsIn).toEqual({ label: "Guests in", value: "15:30", caption: "Sat 24 Oct · UK time", tone: "plain" });
    expect(noLayout?.readyBy).toEqual({ label: "Ready by", value: "15:30", caption: "when guests come in", tone: "accent" });
    expect(noLayout?.setupFrom).toEqual({ text: "Setup from 13:00 · 2 h 30 min to set the room", tone: "plain" });
    const unavailable = cards.find((card) => card.title === UNAVAILABLE_TITLE);
    expect(unavailable?.guestsIn.value).toBe("15:30");
    expect(unavailable?.readyBy.value).toBe("—");
    expect(unavailable?.setupFrom).toBeNull();

    const blocks = boardOf(day).rows.flatMap((row) => row.lanes.flat());
    const bare = blocks.find((block) => block.labelParts.title === NO_LAYOUT_TITLE);
    expect(bare?.ready).toEqual({ atMs: Date.parse(bst(15, 30)), label: "Ready 15:30" });
    expect(bare?.settingUp).toEqual({ fromMs: Date.parse(bst(13)), toMs: Date.parse(bst(15, 30)), label: "Setting up from 13:00" });
    expect(bare?.notes).toEqual([{ text: NO_LAYOUT, tone: "quiet" }]);
    // Set-up inside the hire is drawn as set-up, so the bar itself begins once the room is ready.
    expect(bare?.barFromMs).toBe(Date.parse(bst(15, 30)));
    const dark = blocks.find((block) => block.labelParts.title === UNAVAILABLE_TITLE);
    expect([dark?.ready, dark?.settingUp, dark?.barFromMs]).toEqual([null, null, Date.parse(bst(13))]);
  });

  it("begins a bar when guests come in, if the planner's final time is later, and at the booking's start without a hire's set-up", () => {
    const wedding = copyOf(weddingSheet(), 53);
    // The planner's final time is 13:30; the doors open at 13:00, two hours into the hire.
    wedding.timing = { eventStart: bst(13), setupBy: bst(11), bufferMinutes: 120 };
    const late = useOf({ booking: 53, event: 53, room: room("saloon"), title: "Late final touches", startsAt: bst(11), endsAt: bst(18), printed: [wedding] });
    expect(blockOf(dayOf(STUDY_DATE, STUDY_PRINTED_AT, [late]), "Late final touches").barFromMs).toBe(Date.parse(bst(13)));
    // The study day's wedding is booked from 14:30, when its guests come in: ready at 13:30, before its bar.
    expect(blockOf(studyDay(), STUDY_WEDDING_TITLE).barFromMs).toBe(Date.parse(bst(14, 30)));
  });

  it("takes the earliest Ready by of a booking's layouts and says so when they differ", () => {
    const twoLayouts = (finals: readonly [string, string]): HallkeeperDay => study([useOf({
      booking: 97, event: 97, room: room("grand-hall"), title: "Wedding with two ready times", startsAt: bst(14, 30), endsAt: bst(0, 30, 1),
      printed: [weddingWith(97, { name: "Alpha layout", final: finals[0] }), weddingWith(98, { name: "Beta layout", final: finals[1] })],
    })]);
    const differ = twoLayouts([bst(13, 30), bst(13)]);
    const card = cardOf(differ, "Wedding with two ready times");
    expect([card.readyBy.value, card.readyBy.caption, card.readyByOf]).toEqual(["13:00", "90 min before guests come in", "earliest of 2 layouts"]);
    expect(card.setupFrom).toEqual({ text: "Setup from 08:00 · 5 h to set the room", tone: "plain" });
    const block = blockOf(differ, "Wedding with two ready times");
    expect(block.ready?.label).toBe("Ready 13:00");
    expect(block.settingUp?.toMs).toBe(Date.parse(bst(13)));
    expect(sheetsInOrder(differ).map(({ sheet }) => sheet.config.name)).toEqual(["Alpha layout", "Beta layout"]);
    const same = cardOf(twoLayouts([bst(13, 30), bst(13, 30)]), "Wedding with two ready times");
    expect([same.readyBy.value, same.readyByOf]).toEqual(["13:30", null]);
  });
  it("gives each card its Setup from in words, in brick when there is no time to set the room", () => {
    const day = withUnknowns();
    expect(cardOf(day, STUDY_WEDDING_TITLE).setupFrom).toEqual({ text: "Setup from 08:00 · 5 h 30 min to set the room", tone: "plain" });
    expect(cardOf(day, STUDY_BOARD_TITLE).setupFrom).toEqual({ text: "Setup from 08:30 · 30 min to set the room", tone: "plain" });
    expect(cardOf(day, NO_TIME_TITLE).setupFrom).toEqual({ text: "Setup from 13:30 · No time to set the room", tone: "alert" });
    expect(cardOf(day, NO_CHANGEOVER_TITLE).setupFrom).toEqual({ text: "No changeover time for this room", tone: "alert" });
    expect(cardOf(day, NO_LAYOUT_TITLE).setupFrom).toBeNull();
    expect(cardOf(day, UNAVAILABLE_TITLE).setupFrom).toBeNull();
  });
  it("lists 4 of the store's items, a group's first before any group's second so the chairs are named, then how many other kinds are on its sheet", () => {
    const day = studyDay();
    expect(cardOf(day, STUDY_WEDDING_TITLE).store).toEqual(WEDDING_STORE);
    expect(cardOf(day, STUDY_BOARD_TITLE).store).toEqual(BOARD_STORE);
    const bare = copyOf(boardMeetingSheet(), 99);
    bare.floorPlan = null;
    bare.phases = [];
    bare.totals = { entries: [], totalRows: 0, totalItems: 0 };
    const nothing = study([useOf({ booking: 99, event: 99, room: room("saloon"), title: "Nothing placed", startsAt: bst(9), endsAt: bst(10), printed: [bare] })]);
    expect(cardOf(nothing, "Nothing placed").store).toEqual(["Nothing placed yet"]);
  });
  it("prefixes each care line with its room, and the time when the room has two events: each allergy, the meals made for allergens, then the access needs on one line", () => {
    const { allergies, access, counts } = careFacts(printedOf(studyWeddingUse()));
    expect([allergies.length, access.length]).toEqual([2, 5]);
    // A count nobody carries over is a plate that is missed.
    expect(counts).toBe("2 nut-free and 6 gluten-free meals");
    const needs = "Hearing loop in Centre · 1 wheelchair space · Step-free route to seating · 4 large-print programmes · Large-print orders of service go on table 3";
    const inHall = (prefix: string): unknown[] => [
      ...allergies.map((line) => ({ prefix, place: line.place, words: line.words, kind: "allergy" })),
      { prefix, place: null, words: counts, kind: "allergy" },
      { prefix, place: null, words: needs, kind: "access" },
    ];
    expect(careLinesOf(studyDay())).toEqual(inHall("Grand Hall"));
    const morning = useOf({ booking: 100, event: 100, room: room("grand-hall"), title: "Morning in the Grand Hall", startsAt: bst(9, 30), endsAt: bst(11), printed: [copyOf(boardMeetingSheet(), 100)] });
    const twice = study([morning, studyWeddingUse(), studyBoardUse()]);
    expect(careLinesOf(twice)).toEqual(inHall("Grand Hall at 14:30"));
    expect(careGapsOf(twice)).toEqual([{ text: "Access and allergy boxes left empty for Robert Adam Room, Grand Hall at 09:30", tone: "quiet" }, READ_ALL_NOTES]);
    // With two events that need care, every allergy of the day stands before any access need.
    const kinds = careLinesOf(withUnknowns()).map((line) => line.kind);
    expect(kinds.filter((kind) => kind === "access")).toHaveLength(2);
    expect(kinds).toEqual([...kinds].sort((a, b) => (a === b ? 0 : a === "allergy" ? -1 : 1)));
  });
  it("keeps every sentence of an allergy note, said twice or typed on lines of its own, and says a layout's repeated note once", () => {
    const noted = (serial: number, otherAllergies: string, access: string | null = null): HallkeeperSheetV2 => {
      const sheet = weddingWith(serial, { name: `Layout ${String(serial)}` });
      sheet.instructions = {
        ...instructionsOf(sheet),
        dietary: { vegetarian: 0, vegan: 0, glutenFree: 0, nutFree: 0, halal: 0, kosher: 0, otherAllergies },
        accessibility: access === null ? null : { hearingLoopRequired: false, hearingLoopZone: null, wheelchairSpaces: 0, stepFreeRouteRequired: false, signLanguageInterpreter: false, largePrintProgrammes: 0, notes: access },
      };
      return sheet;
    };
    const said = (...printed: HallkeeperSheetV2[]): string[] => careLinesOf(study([useOf({ booking: 81, event: 81, room: room("saloon"), title: "Dinner", startsAt: bst(18), endsAt: bst(23), printed })]))
      .map((line) => `${line.place ?? "-"} | ${line.words}`);
    // The same words after two tables are two facts: neither table loses its own.
    const pens = "Table 2: peanut allergy. Carries an EpiPen. Table 9: sesame allergy. Carries an EpiPen.";
    const pensSaid = ["Table 2 | peanut allergy.", "- | Carries an EpiPen.", "Table 9 | sesame allergy.", "- | Carries an EpiPen."];
    expect(said(noted(1, pens))).toEqual(pensSaid);
    // Each typed line is a line, its place set apart, and no two lines run together.
    expect(said(noted(2, "Table 2: nut allergy\nTable 6: dairy allergy\r\n\n1 guest coeliac"))).toEqual(["Table 2 | nut allergy", "Table 6 | dairy allergy", "- | 1 guest coeliac"]);
    expect(said(noted(3, "Nuts\nTable 6: dairy"))).toEqual(["- | Nuts", "Table 6 | dairy"]);
    expect(said(noted(4, "", "BSL interpreter stage-left\nAssistance dog at table 4"))).toEqual(["- | BSL interpreter stage-left · Assistance dog at table 4"]);
    // One event's two layouts with the same note say it once; what only one of them says stays whole.
    expect(said(noted(5, pens), noted(6, pens))).toEqual(pensSaid);
    expect(said(noted(7, "Table 2: peanut allergy. Carries an EpiPen."), noted(8, pens))).toEqual(pensSaid);
  });
  it("tells two options for one room and hour apart by name, so that one's allergies never read as the other's", () => {
    const option = (serial: number, title: string, at: string): DayUse => {
      const sheet = weddingWith(serial, { name: title });
      sheet.instructions = serial === 84 ? null : sheet.instructions;
      return useOf({ booking: serial, event: serial, room: room("grand-hall"), title, startsAt: at, endsAt: bst(23), printed: [sheet] });
    };
    const rivals = study([option(83, "Smith dinner", bst(18)), option(84, "Jones dinner", bst(18))]);
    expect(new Set(careLinesOf(rivals).map((line) => line.prefix))).toEqual(new Set(["Grand Hall at 18:00 (Smith dinner)"]));
    expect(careGapsOf(rivals)).toEqual([{ text: "Access and allergy boxes left empty for Grand Hall at 18:00 (Jones dinner)", tone: "quiet" }, READ_ALL_NOTES]);
    expect(callLinesOf(rivals).map((line) => line.prefix)).toEqual(["Grand Hall at 18:00 (Smith dinner)"]);
    // Two of one name, by which option each is.
    const named = (serial: number, rank: number): DayUse => {
      const use = option(serial, "Wedding", bst(18));
      return { ...use, booking: { ...use.booking, kind: "hold", rank } };
    };
    const wedding = study([named(83, 1), named(84, 2)]);
    expect(new Set(careLinesOf(wedding).map((line) => line.prefix))).toEqual(new Set(["Grand Hall at 18:00 (Provisional · 1st option · Wedding)"]));
    expect(careGapsOf(wedding)).toEqual([{ text: "Access and allergy boxes left empty for Grand Hall at 18:00 (Provisional · 2nd option · Wedding)", tone: "quiet" }, READ_ALL_NOTES]);
    // Different hours tell them apart already.
    expect(careGapsOf(study([option(83, "Smith dinner", bst(18)), option(84, "Jones dinner", bst(20))]))).toEqual([{ text: "Access and allergy boxes left empty for Grand Hall at 20:00", tone: "quiet" }, READ_ALL_NOTES]);
  });
  it("says whose sheets are an earlier day's, for an event on its second day, whether or not others start today", () => {
    const exhibition = useOf({ booking: 85, event: 85, room: room("south-gallery"), title: "Exhibition", startsAt: bst(9, 0, -1), endsAt: bst(17), printed: [weddingWith(85, {})] });
    const second: DayUse = { ...exhibition, continues: true, sheets: null };
    const went = shortDay(second.booking.startsAt, LONDON);
    const elsewhere = { text: `See the sheets of ${went} for South Gallery`, tone: "quiet" };
    for (const gapsOf of [careGapsOf, callGapsOf, onDutyGapsOf]) {
      expect(gapsOf(study([second]))).toEqual([elsewhere]);
      expect(gapsOf(study([studyWeddingUse(), second]))).toEqual([elsewhere, ...(gapsOf === careGapsOf ? [readNotes("Grand Hall")] : [])]);
      expect(gapsOf({ ...clockChangeDay(), uses: [...clockChangeDay().uses, second] })).toEqual([{ text: gapsOf === careGapsOf ? "Access and allergy boxes left empty" : "Not entered on today's sheets", tone: "quiet" }, elsewhere, ...(gapsOf === careGapsOf ? [readNotes("Robert Adam Room")] : [])]);
      // One not going ahead, or no event at all, has no sheets anywhere.
      expect(gapsOf(study([{ ...second, booking: { ...second.booking, eventId: null } }]))).toEqual([]);
      expect(gapsOf(study([{ ...second, booking: { ...second.booking, eventId: null, eventNotGoingAhead: true } }]))).toEqual([]);
    }
  });
  it("leads a time from another week with its date, where a weekday alone would name this week's", () => {
    // Moved by a week after its sheet was approved: the deadline still stands on the Saturday before.
    const late = weddingWith(86, { final: bst(13, 30, -7), eventStart: bst(14, 30), setupBy: bst(8, 0, -7) });
    const day = study([useOf({ booking: 86, event: 86, room: room("grand-hall"), title: "Moved by a week", startsAt: bst(14, 30), endsAt: bst(23), printed: [late] })]);
    const on = shortDay(bst(13, 30, -7), LONDON).replace(/^\S+ /u, "");
    expect(blockOf(day, "Moved by a week").ready?.label).toBe(`Ready ${on} 13:30`);
    expect(cardOf(day, "Moved by a week").setupFrom?.text).toMatch(new RegExp(`^Setup from ${on} 08:00`, "u"));
    // Its doors and its team briefing too.
    const doors = study([useOf({ booking: 89, event: 89, room: room("grand-hall"), title: "Doors", startsAt: bst(14, 30), endsAt: bst(23), printed: [weddingWith(89, {})] })]);
    const nextWeek = dayOf("2026-10-31", STUDY_PRINTED_AT, [useOf({ booking: 89, event: 89, room: room("grand-hall"), title: "Doors", startsAt: "2026-10-31T14:30:00.000Z", endsAt: "2026-10-31T23:00:00.000Z", printed: [weddingWith(89, { eventStart: "2026-10-31T14:30:00.000Z", setupBy: null })] })]);
    expect(doorBarsOf(doors).map((bar) => bar.times)).toEqual(["09:00–18:00", "12:30–Sun 00:30"]);
    expect(doorBarsOf(nextWeek).map((bar) => bar.times)).toEqual(["24 Oct 09:00–24 Oct 18:00", "24 Oct 12:30–25 Oct 00:30"]);
    expect(milestonesOf(nextWeek).map((milestone) => milestone.label)).toEqual(["24 Oct 11:30 Team briefing"]);
    // Last week's hours never widen today's board, which begins with the booking.
    expect(boardOf(nextWeek).ticks[0]?.label).toBe("14");
    // Six dates off is out of a weekday's reach, though less than six times 24 hours; five is within it.
    for (const [back, label] of [[-6, "Ready 18 Oct 13:30"], [-5, "Ready Mon 13:30"]] as const) {
      const sheet = weddingWith(88, { final: bst(13, 30, back), eventStart: bst(12) });
      const noon = study([useOf({ booking: 88, event: 88, room: room("grand-hall"), title: "Moved by days", startsAt: bst(12), endsAt: bst(23), printed: [sheet] })]);
      expect(blockOf(noon, "Moved by days").ready?.label).toBe(label);
    }
    // The evening before keeps its weekday.
    const eve = weddingWith(87, { final: bst(20, 0, -1), eventStart: bst(14, 30) });
    expect(blockOf(study([useOf({ booking: 87, event: 87, room: room("grand-hall"), title: "Set the evening before", startsAt: bst(14, 30), endsAt: bst(23), printed: [eve] })]), "Set the evening before").ready?.label)
      .toBe(`Ready ${shortDay(bst(20, 0, -1), LONDON).slice(0, 3)} 20:00`);
  });
  it("sets a name typed over two lines on one", () => {
    const typed = weddingWith(82, {});
    const given = instructionsOf(typed);
    typed.instructions = { ...given, dayOfContact: { name: "Isla\nMackenzie", role: "Wedding  planner", phone: "0141 555 0100", email: "" } };
    expect(callLinesOf(study([useOf({ booking: 82, event: 82, room: room("saloon"), title: "Dinner", startsAt: bst(18), endsAt: bst(23), printed: [typed] })])))
      .toEqual([{ prefix: null, text: "Isla Mackenzie · Wedding planner", phone: "0141 555 0100" }]);
  });
  it("merges identical duty leads and contacts, and names who is on duty without a phone", () => {
    const contact = weddingSheet().instructions?.dayOfContact;
    const text = [contact?.name, contact?.role].join(" · ");
    const phone = contact?.phone ?? null;
    expect(phone).not.toBeNull();
    const onDuty = careFacts(weddingSheet()).onDuty;
    expect(onDuty).not.toBeNull();
    // One event booking: no place named; the phone is its own field, and no duty lead has one.
    expect(callLinesOf(study([studyWeddingUse()]))).toEqual([{ prefix: null, text, phone }]);
    expect(onDutyLinesOf(study([studyWeddingUse()]))).toEqual([{ prefix: null, text: onDuty, phone: null }]);
    // Two or more event bookings: each line names where it comes from, and the same people in two rooms are one line.
    expect(callLinesOf(weddingInTwoRooms())).toEqual([{ prefix: "Saloon, Grand Hall", text, phone }]);
    expect(onDutyLinesOf(weddingInTwoRooms())).toEqual([{ prefix: "Saloon, Grand Hall", text: onDuty, phone: null }]);
    expect(callLinesOf(studyDay())).toEqual([{ prefix: "Grand Hall", text, phone }]);
    expect(callLinesOf(withUnknowns())).toEqual([{ prefix: "Grand Hall, South Gallery", text, phone }]);
    expect(onDutyLinesOf(withUnknowns())).toEqual([{ prefix: "Grand Hall, South Gallery", text: onDuty, phone: null }]);
    expect([...callLinesOf(clockChangeDay()), ...onDutyLinesOf(clockChangeDay()), ...careLinesOf(clockChangeDay())]).toEqual([]);
  });
  it("names the events a list has nothing from, and why, so silence never reads as none", () => {
    const quiet = (text: string): unknown => ({ text, tone: "quiet" });
    for (const [gapsOf, nothing] of [[careGapsOf, "Access and allergy boxes left empty"], [callGapsOf, "No contact entered"], [onDutyGapsOf, "Nobody entered"]] as const) {
      // Their sheets have notes, which may hold a need: the care list alone says where to read them, also for the wedding, which names some.
      const notes = (...said: unknown[]): unknown[] => (gapsOf === careGapsOf ? said : []);
      // Nothing on any sheet; nothing on one of two; nothing missing.
      expect(gapsOf(clockChangeDay())).toEqual([quiet(gapsOf === careGapsOf ? nothing : "Not entered on today's sheets"), ...notes(readNotes("Robert Adam Room"))]);
      expect(gapsOf(studyDay())).toEqual([quiet(`${nothing} for Robert Adam Room`), ...notes(READ_ALL_NOTES)]);
      expect(gapsOf(study([studyWeddingUse()]))).toEqual(notes(readNotes("Grand Hall")));
      expect(gapsOf(withUnknowns())).toEqual([
        { text: "Sheet unavailable for Reception Room", tone: "alert" },
        quiet("No setup sheet for Saloon"),
        quiet(`${nothing} for Robert Adam Room, North Gallery`),
        ...notes(readNotes("Robert Adam Room, North Gallery, Grand Hall, South Gallery")),
      ]);
      // One of its two sheets cannot be read: what that one held is unknown, though the other gave something.
      const [wedding] = study([studyWeddingUse()]).uses;
      if (wedding === undefined || wedding.sheets === null) throw new Error("the study's wedding has no sheets");
      expect(gapsOf(study([{ ...wedding, sheets: { ...wedding.sheets, unavailable: ["Second layout"] } }]))).toEqual([{ text: "Sheet unavailable for Grand Hall", tone: "alert" }, ...notes(readNotes("Grand Hall"))]);
    }
    // A sheet that gives only its allergen meals has given something to keep in view.
    const meals = weddingWith(71, { name: "Meals only" });
    const given = instructionsOf(meals);
    meals.instructions = { ...given, accessibility: null, dietary: given.dietary === null ? null : { ...given.dietary, otherAllergies: "" } };
    const only = study([useOf({ booking: 71, event: 71, room: room("saloon"), title: "Meals only", startsAt: bst(14, 30), endsAt: bst(20), printed: [meals] })]);
    expect(careLinesOf(only)).toEqual([{ prefix: "Saloon", place: null, words: "2 nut-free and 6 gluten-free meals", kind: "allergy" }]);
    expect(careGapsOf(only)).toEqual([readNotes("Saloon")]);
  });
  it("names the boxes that it read, and nothing wider: a need can stand in a table's name, which the cover does not read", () => {
    const named = copyOf(oneAllergySheet("supper"), 74);
    const sheet = { ...named, instructions: null, floorPlan: null, phases: named.phases.map((phase) => ({ ...phase, zones: phase.zones.map((zone) => ({ ...zone, rows: zone.rows.map((row) => ({ ...row, notes: "", name: `${row.name}, Table 1: nut allergy` })) })) })) };
    const day = study([useOf({ booking: 74, event: 74, room: room("saloon"), title: "Supper", startsAt: bst(18), endsAt: bst(22), printed: [sheet] })]);
    expect(careGapsOf(day)).toEqual([{ text: "Access and allergy boxes left empty", tone: "quiet" }]);
    for (const { text } of careGapsOf(day)) expect(text).not.toMatch(/sheet|event details/iu);
  });
  it("sends the reader to every sheet that has notes, whether its details name a need or not, and to no other", () => {
    const supper = (instructions: HallkeeperSheetV2["instructions"]): HallkeeperDay => study([
      useOf({ booking: 72, event: 72, room: room("saloon"), title: "Supper", startsAt: bst(18), endsAt: bst(22), printed: [{ ...copyOf(oneAllergySheet("guest at a supper"), 72), instructions }] }),
      studyWeddingUse(),
    ]);
    expect(careGapsOf(supper(null))).toEqual([
      { text: "Access and allergy boxes left empty for Saloon", tone: "quiet" },
      READ_ALL_NOTES,
    ]);
    // Needs that are named say nothing of another in a note: nobody passes over that sheet.
    expect(careGapsOf(supper(weddingSheet().instructions))).toEqual([READ_ALL_NOTES]);
    // Nobody is sent to a sheet that has none.
    const plain = copyOf(oneAllergySheet("supper"), 73);
    const without = { ...plain, floorPlan: null, phases: plain.phases.map((phase) => ({ ...phase, zones: phase.zones.map((zone) => ({ ...zone, rows: zone.rows.map((row) => ({ ...row, notes: "" })) })) })) };
    expect(careGapsOf(study([
      useOf({ booking: 73, event: 73, room: room("saloon"), title: "Supper", startsAt: bst(18), endsAt: bst(22), printed: [without] }),
      studyWeddingUse(),
    ]))).toEqual([{ text: "Access and allergy boxes left empty for Saloon", tone: "quiet" }, readNotes("Grand Hall")]);
    // The planner's own words count like a line's, on a sheet whose setup has none.
    const instructions = { ...instructionsOf(copyOf(weddingSheet(), 73)), accessibility: null, dietary: null, specialInstructions: "The bride's grandmother uses a wheelchair." };
    expect(careGapsOf(study([
      useOf({ booking: 73, event: 73, room: room("saloon"), title: "Supper", startsAt: bst(18), endsAt: bst(22), printed: [{ ...without, instructions }] }),
    ]))).toEqual([{ text: "Access and allergy boxes left empty", tone: "quiet" }, readNotes("Saloon")]);
  });

  it("names each contact's room when one event's rooms have different people", () => {
    const ceremony = weddingWith(63, { name: "Saloon ceremony layout" });
    ceremony.instructions = { ...instructionsOf(ceremony), dayOfContact: { name: "Ceremony lead", role: "Celebrant", phone: "", email: "" } };
    const day = study([
      useOf({ booking: 63, event: 63, room: room("saloon"), title: "Wedding ceremony", startsAt: bst(13), endsAt: bst(14), printed: [ceremony] }),
      useOf({ booking: 64, event: 63, room: room("grand-hall"), title: "Wedding breakfast", startsAt: bst(14, 30), endsAt: bst(0, 30, 1), printed: [weddingWith(64, {})] }),
    ]);
    const contact = weddingSheet().instructions?.dayOfContact;
    expect(callLinesOf(day)).toEqual([
      { prefix: "Saloon", text: "Ceremony lead · Celebrant", phone: null },
      { prefix: "Grand Hall", text: [contact?.name, contact?.role].join(" · "), phone: contact?.phone ?? null },
    ]);
  });
  it("builds the long-text and empty days: the widest captions, and nothing booked", () => {
    const day = longTextDay();
    const sheet = printedOf(bookingOf(day, LONG_TITLE));
    expect(factOf(sheet, "Setup from").caption).toBe("Fri 23 Oct · 9 h 46 min to set the room");
    expect(factOf(sheet, "Ready by").caption).toBe("Fri 23 Oct · 20 h 44 min before guests come in");
    expect(countLine(dayCounts(emptyDay()))).toBe("Nothing booked on the Diary for this day");
    expect(boardOf(emptyDay()).rows).toEqual([]);
  });
  it("puts the sheets in time order, a booking's layouts by name", () => {
    const day = crowdedDay();
    const sheets = sheetsInOrder(day);
    expect(sheets.length).toBe(17);
    expect(sheets.map(({ use }) => use.booking.title)).toEqual(cardsOf(day).map((card) => card.title));
    expect(sheets.map(({ use, sheet }) => sheet === use.sheets?.printed[0])).toEqual(sheets.map(() => true));
    expect(sheetsInOrder(withUnknowns()).map(({ use }) => use.booking.title)).toEqual([STUDY_BOARD_TITLE, NO_CHANGEOVER_TITLE, STUDY_WEDDING_TITLE, NO_TIME_TITLE]);
  });
});

// The first four items the wedding's and the board meeting's stores list (sheetStoreList, group by group), then the rest as a count.
const WEDDING_STORE: readonly string[] = ["11 × 6ft Round Table", "120 Chiavari Wedding Chair", "30 Parquet Dance Floor Panel", "11 Black Round Table Linen", "and 12 other kinds on its sheet"];
const BOARD_STORE: readonly string[] = ["6 × 6ft Trestle Table", "10 Banquet Chair", "1 Laser Projector", "1 Projector Screen", "and 1 other kind on its sheet"];

describe("how many each room is set for", () => {
  const card = (day: HallkeeperDay): DayCard => cardOf(day, STUDY_WEDDING_TITLE);

  it("gives the event's number under its own name, with those expected beside it where they differ", () => {
    expect(card(weddingFor({ setFor: 130, expected: 126 })).guests).toEqual({ label: "Set for", value: "130", caption: "126 expected" });
    expect(card(weddingFor({ setFor: 130, expected: 130 })).guests).toEqual({ label: "Set for", value: "130", caption: "" });
    expect(card(weddingFor({ setFor: null, expected: 1250 })).guests).toEqual({ label: "Guests", value: "1,250", caption: "expected" });
  });

  it("says a number that is only the layout's is the layout's, on the card and on the board", () => {
    const day = weddingFor({ setFor: null, expected: null });
    expect(card(day).guests).toEqual({ label: "Layout for", value: "120", caption: "" });
    expect(blockOf(day, STUDY_WEDDING_TITLE).label).toBe(`${STUDY_WEDDING_TITLE} · layout for 120`);
    expect(blockOf(weddingFor({ setFor: 130, expected: 126 }), STUDY_WEDDING_TITLE).label).toBe(`${STUDY_WEDDING_TITLE} · 130`);
    expect(blockOf(weddingFor({ setFor: null, expected: null }, 0), STUDY_WEDDING_TITLE)).toMatchObject({ label: STUDY_WEDDING_TITLE, notes: [{ text: "guests not set" }] });
  });

  it("says what an approved layout was approved with where the room is set for another number, and to set what is drawn", () => {
    const another = card(weddingFor({ setFor: 130, expected: 126 }));
    expect(another.approvedWith).toBe("This layout was approved with 120. Set what is drawn, and ask the duty manager.");
    expect(another.state).toEqual({ text: "Approved with 120", tone: "alert" });
    // Nobody has set the number, but more are expected than were drawn.
    expect(card(weddingFor({ setFor: null, expected: 126 })).approvedWith).toContain("approved with 120.");
    // The same number, fewer expected than were drawn, no number of the event's, none of the layout's, and a layout nobody has approved yet: nothing to say.
    for (const day of [weddingFor({ setFor: 120, expected: 126 }), weddingFor({ setFor: null, expected: 110 }), weddingFor({ setFor: null, expected: null }), weddingFor({ setFor: 130, expected: null }, 0)]) {
      expect(card(day)).toMatchObject({ approvedWith: null, state: { text: "Approved", tone: "approved" } });
    }
    expect(card(weddingFor({ setFor: 130, expected: null }, 120, false))).toMatchObject({ approvedWith: null, state: { text: "Draft", tone: "draft" } });
  });

  it("names each of two layouts that was approved with another number, and gives the largest where only the layouts have one", () => {
    const two = (numbers: DayUse["numbers"]): DayCard => card(study([useOf({
      booking: 64, event: 64, numbers, room: room("grand-hall"), title: STUDY_WEDDING_TITLE, startsAt: bst(14, 30), endsAt: bst(0, 30, 1),
      printed: [weddingWith(64, { name: "Rounds" }), weddingWith(65, { name: "Banquet", guestCount: 140 }), weddingWith(66, { name: "Cabaret", guestCount: 130 })],
    })]));
    expect(two({ setFor: 130, expected: null }).approvedWith).toBe("The layout Banquet was approved with 140. The layout Rounds was approved with 120. Set what is drawn, and ask the duty manager.");
    expect(two({ setFor: null, expected: null })).toMatchObject({ approvedWith: null, guests: { label: "Layout for", value: "140", caption: "largest of 3 layouts" } });
  });

  it("gives a booking with no layout, and one whose sheet is unavailable, its event's number", () => {
    const use = { event: 67, room: room("saloon"), startsAt: bst(13), endsAt: bst(14), numbers: { setFor: 90, expected: null } };
    const day = study([useOf({ ...use, booking: 67, title: "No layout yet" }), useOf({ ...use, booking: 68, title: "Unavailable", unavailable: ["A layout"] })]);
    for (const title of ["No layout yet", "Unavailable"]) expect(cardOf(day, title)).toMatchObject({ guests: { label: "Set for", value: "90" }, approvedWith: null });
    expect(countLine(dayCounts(day))).toBe("1 event · 1 room · 90 guests");
  });

  it("counts an event once at its own number, however many rooms and layouts it has, and never at the layouts' sum", () => {
    expect(countLine(dayCounts(weddingInTwoRooms(130)))).toBe("1 event · 2 rooms · 130 guests");
    // Nobody gave the event's: the largest that is drawn, once.
    expect(countLine(dayCounts(weddingInTwoRooms(null)))).toBe("1 event · 2 rooms · 120 guests");
  });

  it("takes the number of each printed sheet from the same event as the card", () => {
    const day = weddingFor({ setFor: 130, expected: 126 });
    expect(printedOf(bookingOf(day, STUDY_WEDDING_TITLE)).eventNumbers).toEqual({ setFor: 130, expected: 126 });
    expect(factsOf(printedOf(bookingOf(day, STUDY_WEDDING_TITLE)))[3]).toMatchObject({ label: "Set for", value: "130", caption: "126 expected · Dinner rounds" });
  });
});

describe("a day in another year", () => {
  it("says the year on a card whose event is on another day than the one printed, and none in the day's own year", () => {
    const wedding = weddingWith(69, {});
    const use = useOf({ booking: 69, event: 69, room: room("saloon"), title: "Late sheet", startsAt: bst(13), endsAt: bst(14) });
    expect(cardsOf(dayOf(STUDY_DATE, "2025-12-30T09:00:00.000Z", [use]))[0]?.guestsIn.caption).toBe("Sat 24 Oct 2026 · UK time");
    expect(cardsOf(dayOf(STUDY_DATE, STUDY_PRINTED_AT, [use]))[0]?.guestsIn.caption).toBe("Sat 24 Oct · UK time");
    const printed = dayOf(STUDY_DATE, "2025-12-30T09:00:00.000Z", [useOf({ booking: 70, event: 70, room: room("saloon"), title: "Late sheet", startsAt: bst(14, 30), endsAt: bst(18), printed: [wedding] })]);
    expect(cardsOf(printed)[0]?.guestsIn.caption).toBe("Sat 24 Oct 2026 · UK time");
  });

  it("says the year of an exhibition begun before the turn of the year, and of one that ends after it", () => {
    const newYear = "2027-01-02";
    const begun = useOf({ booking: 71, event: 71, continues: true, room: room("north-gallery"), title: "Exhibition", startsAt: "2026-12-30T09:00:00.000Z", endsAt: "2027-01-03T18:00:00.000Z" });
    const day = dayOf(newYear, "2027-01-02T08:00:00.000Z", [begun]);
    expect(blockOf(day, "Exhibition").labelParts.lead).toBe("From Wed 30 Dec 2026");
    const ends = useOf({ booking: 72, event: 72, room: room("saloon"), title: "Late party", startsAt: "2026-12-31T20:00:00.000Z", endsAt: "2027-01-01T06:00:00.000Z" });
    expect(blockOf(dayOf("2026-12-31", "2026-12-31T08:00:00.000Z", [ends]), "Late party").notes.at(-1)?.text).toBe("until Fri 1 Jan 2027 06:00");
  });

  it("says the year of a setup and a ready-by time still before the turn of the year, for an event moved to January", () => {
    const moved = weddingWith(73, { final: "2026-12-28T13:30:00.000Z", eventStart: "2027-01-09T14:30:00.000Z", setupBy: "2026-12-28T08:00:00.000Z" });
    const day = dayOf("2027-01-09", "2027-01-09T07:42:00.000Z", [useOf({
      booking: 73, event: 73, room: room("grand-hall"), title: "Moved over new year", startsAt: "2027-01-09T14:30:00.000Z", endsAt: "2027-01-09T23:30:00.000Z", printed: [moved],
    })]);
    expect(cardOf(day, "Moved over new year").setupFrom?.text).toMatch(/^Setup from 28 Dec 2026 08:00/u);
    expect(blockOf(day, "Moved over new year").ready?.label).toBe("Ready 28 Dec 2026 13:30");
  });
});
