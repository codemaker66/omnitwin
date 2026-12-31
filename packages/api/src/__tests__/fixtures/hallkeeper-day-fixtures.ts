import {
  crowdedTradesHallDay,
  emptyEventInstructions,
  HallkeeperSheetV2Schema,
  type CalendarBookingEntry,
  type CalendarPhaseEntry,
  type EventInstructions,
  type HallkeeperSheetV2,
} from "@omnitwin/types";
import type { DayBooking, DayUse, DayUseKind, HallkeeperDay } from "../../services/hallkeeper-day-facts.js";
import { venueDayWindow } from "../../services/public-discovery.js";
import { boardMeetingSheet, longTextSheet, weddingSheet } from "./hallkeeper-sheet-fixtures.js";

// ---------------------------------------------------------------------------
// Venue days for the day's cover (T-696 F), built from the sheet fixtures as
// the day's assembly hands them over: each printed sheet stamped with the
// day's printed minute (generatedAt: one printed minute for the cover and
// every copy) and set in its booking's room. Every sheet is a deep copy before
// any edit: weddingSheet() returns one shared instructions object and
// longTextSheet() shares its protectedPremises, so an edit in place would
// reach every other sheet built from them.
// ---------------------------------------------------------------------------

export const DAY_TIME_ZONE = "Europe/London";
export const STUDY_DATE = "2026-10-24";
/** 07:42 BST on Saturday 24 October 2026. */
export const STUDY_PRINTED_AT = "2026-10-24T06:42:00.000Z";
export const CROWDED_DATE = "2026-11-14";
/** 07:42 GMT on Saturday 14 November 2026. */
export const CROWDED_PRINTED_AT = "2026-11-14T07:42:00.000Z";

const MINUTE = 60_000;

/** BST on Saturday 24 October 2026, as the sheet fixtures count it (the clocks go back at 02:00 the next morning). */
export function bst(hour: number, minute = 0, dayOffset = 0): string {
  return new Date(Date.UTC(2026, 9, 24 + dayOffset, hour - 1, minute)).toISOString();
}

/** A fixed, valid v4-shaped id: "da" for the day, then a group and a serial. */
export function dayId(group: number, serial: number): string {
  return `da${group.toString(16).padStart(6, "0")}-0000-4000-8000-${serial.toString(16).padStart(12, "0")}`;
}

const GROUP = { room: 2, layout: 3, event: 4, booking: 5 } as const;
export const bookingId = (serial: number): string => dayId(GROUP.booking, serial);
export const eventId = (serial: number): string => dayId(GROUP.event, serial);

const CROWDED = crowdedTradesHallDay(CROWDED_DATE);

type RoomSlug = (typeof CROWDED.rooms)[number]["slug"];

/** One of the crowded day's rooms, with its id and its place in the venue's order. */
export function room(slug: RoomSlug): DayBooking["room"] {
  const found = CROWDED.rooms.find((candidate) => candidate.slug === slug);
  if (found === undefined) throw new Error(`No crowded-day room ${slug}`);
  return { id: found.id, name: found.name, sortOrder: found.sortOrder };
}

export const VENUE: HallkeeperDay["venue"] = { id: CROWDED.venue.id, name: "Trades Hall Glasgow", timeZone: DAY_TIME_ZONE };

/** A fixture sheet as its own deep copy, with its own layout id (the web view url follows it) and, when given, its own layout name. */
export function copyOf(sheet: HallkeeperSheetV2, serial: number, name?: string): HallkeeperSheetV2 {
  const copy = structuredClone(sheet);
  const id = dayId(GROUP.layout, serial);
  copy.webViewUrl = copy.webViewUrl.replace(copy.config.id, id);
  copy.config = { ...copy.config, id, ...(name === undefined ? {} : { name }) };
  return copy;
}

/** A sheet's instructions, never null: the board meeting has none, so its copies start from empty ones. */
export function instructionsOf(sheet: HallkeeperSheetV2): EventInstructions {
  return sheet.instructions ?? emptyEventInstructions();
}

export interface UseSpec {
  readonly booking: number;
  /** The event's serial; null for a viewing or a house block. */
  readonly event: number | null;
  readonly room: DayBooking["room"];
  readonly kind?: DayUseKind;
  readonly rank?: number | null;
  readonly jointFlag?: boolean;
  readonly title: string;
  readonly startsAt: string;
  readonly endsAt: string;
  readonly continues?: boolean;
  readonly printed?: readonly HallkeeperSheetV2[];
  /** The names of the booking's layouts whose approved sheet could not be read. */
  readonly unavailable?: readonly string[];
  /** The booking's own times; its first printed sheet's when not given. */
  readonly timing?: DayUse["timing"];
  /** What the room is needed for when no booking holds it (kind "work"). */
  readonly work?: DayUse["work"];
  /** How many its event is for; when not given, its room is set for what its first printed layout was drawn with. */
  readonly numbers?: DayUse["numbers"];
}

/** An event whose room is set for what its layout was drawn with, as most are; nobody's number when the layout has none. */
function setForWhatIsDrawn(printed: readonly HallkeeperSheetV2[] | undefined): DayUse["numbers"] {
  const drawn = printed?.[0]?.config.guestCount ?? 0;
  return { setFor: drawn > 0 ? drawn : null, expected: null };
}

/** One room use of the day. An event's sheets are set in its room; a use with no event, or one continuing from an earlier day, carries none. */
export function useOf(spec: UseSpec): DayUse {
  const kind = spec.kind ?? "ink";
  const booking: DayBooking = {
    bookingId: bookingId(spec.booking),
    eventId: spec.event === null ? null : eventId(spec.event),
    eventNotGoingAhead: false,
    room: spec.room,
    kind,
    rank: kind === "hold" ? spec.rank ?? 1 : null,
    jointFlag: spec.jointFlag ?? false,
    title: spec.title,
    startsAt: spec.startsAt,
    endsAt: spec.endsAt,
  };
  const continues = spec.continues ?? false;
  return {
    booking,
    continues,
    work: spec.work ?? null,
    timing: spec.event === null || continues ? null : spec.timing ?? spec.printed?.[0]?.timing ?? null,
    numbers: spec.event === null || kind === "work" ? null : spec.numbers ?? setForWhatIsDrawn(spec.printed),
    // A continuing use is never assembled: its event's sheets belong to the day it started.
    sheets: spec.event === null || continues || kind === "work" ? null : {
      printed: (spec.printed ?? []).map((sheet) => ({ ...sheet, space: { ...sheet.space, name: spec.room.name } })),
      unavailable: spec.unavailable ?? [],
    },
  };
}

/** A venue day: its window, its uses, and its printed minute and the event's numbers stamped on every printed sheet, as readSheet does. */
export function dayOf(date: string, printedAt: string, uses: readonly DayUse[]): HallkeeperDay {
  return {
    venue: VENUE,
    date,
    window: venueDayWindow(date, DAY_TIME_ZONE),
    printedAt,
    uses: uses.map((use) => use.sheets === null ? use : {
      ...use,
      sheets: { ...use.sheets, printed: use.sheets.printed.map((sheet) => HallkeeperSheetV2Schema.parse({ ...sheet, eventNumbers: use.numbers, generatedAt: printedAt })) },
    }),
  };
}

// ----------------------------------------------------------- the study day --

export const STUDY_BOARD_TITLE = "Clyde Partners board meeting";
export const STUDY_WEDDING_TITLE = "Mackenzie–Ross wedding breakfast";

/** The board meeting in the Robert Adam Room, 09:00 to 12:00. */
export function studyBoardUse(): DayUse {
  return useOf({
    booking: 1, event: 1, room: room("robert-adam-room"), title: STUDY_BOARD_TITLE,
    startsAt: bst(9), endsAt: bst(12), printed: [copyOf(boardMeetingSheet(), 1)],
  });
}

/** The wedding breakfast in the Grand Hall, 14:30 to 00:30. */
export function studyWeddingUse(): DayUse {
  return useOf({
    booking: 2, event: 2, room: room("grand-hall"), title: STUDY_WEDDING_TITLE,
    startsAt: bst(14, 30), endsAt: bst(0, 30, 1), printed: [copyOf(weddingSheet(), 2)],
  });
}

/**
 * Study F's day: the board meeting (Setup from 08:30, guests in 09:00, no
 * instructions) and the wedding (Setup from 08:00, final deadline 13:30,
 * guests in 14:30) on Saturday 24 October 2026.
 */
export function studyDay(): HallkeeperDay {
  return dayOf(STUDY_DATE, STUDY_PRINTED_AT, [studyBoardUse(), studyWeddingUse()]);
}

/** A day with no uses, on the study day's date and printed minute. */
export function emptyDay(): HallkeeperDay {
  return dayOf(STUDY_DATE, STUDY_PRINTED_AT, []);
}

// --------------------------------------------------------- the clock change --

/**
 * One ink from 22:00 BST on Saturday 24 October to 01:30 GMT on Sunday, past
 * the clocks going back. It carries the board meeting's sheet with no Setup
 * from, so nothing before 22:00 moves the board's first hour.
 */
export function clockChangeDay(): HallkeeperDay {
  const sheet = copyOf(boardMeetingSheet(), 11);
  sheet.timing = { eventStart: "2026-10-24T21:00:00.000Z", setupBy: null, bufferMinutes: null };
  return dayOf(STUDY_DATE, STUDY_PRINTED_AT, [useOf({
    booking: 11, event: 11, room: room("robert-adam-room"), title: "Late board meeting",
    startsAt: "2026-10-24T21:00:00.000Z", endsAt: "2026-10-25T01:30:00.000Z", printed: [sheet],
  })]);
}

// --------------------------------------------------------- the window edge --

/**
 * The board's own clamp: one ink 09:00 to 12:00 on Saturday 14 November 2026
 * (GMT), whose one door opens before the venue day starts (02:30) and locks
 * after it ends (04:30 the next morning).
 */
export function windowEdgeDay(): HallkeeperDay {
  const sheet = copyOf(boardMeetingSheet(), 21);
  sheet.timing = { eventStart: "2026-11-14T09:00:00.000Z", setupBy: "2026-11-14T08:30:00.000Z", bufferMinutes: 30 };
  sheet.instructions = {
    ...emptyEventInstructions(),
    doorSchedule: {
      entries: [{
        label: "Service door",
        events: [
          { at: "2026-11-14T02:30:00.000Z", kind: "open", note: "" },
          { at: "2026-11-15T04:30:00.000Z", kind: "lock", note: "" },
        ],
      }],
    },
  };
  return dayOf(CROWDED_DATE, CROWDED_PRINTED_AT, [useOf({
    booking: 21, event: 21, room: room("robert-adam-room"), title: "Board meeting at the window's edge",
    startsAt: "2026-11-14T09:00:00.000Z", endsAt: "2026-11-14T12:00:00.000Z", printed: [sheet],
  })]);
}

// ------------------------------------------------------------- long text --

/** `words` repeated to exactly `length` characters, ending on a full stop. */
export function exactly(length: number, words: string): string {
  const head = words.repeat(Math.ceil(length / words.length) + 1).slice(0, length - 1);
  return head.endsWith(" ") ? `${head.slice(0, -1)}s.` : `${head}.`;
}

export const LONG_TITLE = exactly(200, "Joint family celebration dinner with ceilidh, late carriages and a piper on the stair for the arrival of the principal guests ");
export const LONG_ROOM_NAME = "Robert Adam Room with the Upper Gallery and the Incorporated Trades' Reading Room";

/** A booking with long words in every place: Setup from 08:00 on Friday 23 October and its one final deadline at 17:46 that Friday, for guests in at 14:30 on Saturday. */
export function longTextUse(): DayUse {
  const sheet = copyOf(longTextSheet(), 31);
  const instructions = instructionsOf(sheet);
  sheet.timing = { eventStart: bst(14, 30), setupBy: "2026-10-23T07:00:00.000Z", bufferMinutes: 1830 };
  const finalReason = instructions.phaseDeadlines.find((deadline) => deadline.phase === "final")?.reason ?? "";
  const doorNote = exactly(200, "Keep the north aisle clear for the photographer between courses and check the candles ");
  sheet.instructions = {
    ...instructions,
    phaseDeadlines: [{ phase: "final", deadline: "2026-10-23T16:46:00.000Z", reason: finalReason }],
    // Twelve doors, the schedule's most, each label the 100 characters it allows.
    doorSchedule: {
      entries: Array.from({ length: 12 }, (_, index) => ({
        label: exactly(100, `Door ${String(index + 1)}: the long passage from the front lobby to the service lift, `),
        events: [
          { at: bst(12, 30 + index), kind: "open" as const, note: doorNote },
          { at: bst(0, 30, 1), kind: "lock" as const, note: doorNote },
        ],
      })),
    },
  };
  return useOf({
    booking: 31, event: 31, room: room("grand-hall"), title: LONG_TITLE,
    startsAt: bst(14, 30), endsAt: bst(0, 30, 1), printed: [sheet],
  });
}

/** A sheet with no Setup from (no room phase, no changeover time), in a room whose name takes two lines. */
export function noChangeoverUse(): DayUse {
  const sheet = copyOf(boardMeetingSheet(), 32);
  sheet.timing = { eventStart: bst(9), setupBy: null, bufferMinutes: null };
  return useOf({
    booking: 32, event: 32, room: { id: dayId(GROUP.room, 1), name: LONG_ROOM_NAME, sortOrder: 6 }, title: "Board meeting with no changeover time",
    startsAt: bst(9), endsAt: bst(12), printed: [sheet],
  });
}

/** Long words in every place, with the widest timing captions there are. */
export function longTextDay(): HallkeeperDay {
  return dayOf(STUDY_DATE, STUDY_PRINTED_AT, [longTextUse(), noChangeoverUse()]);
}

// -------------------------------------------------------------- unknowns --

export const NO_LAYOUT_TITLE = "Ceremony with no layout yet";
export const UNAVAILABLE_TITLE = "Drinks reception with its sheet unavailable";
export const UNAVAILABLE_LAYOUT = "Reception drinks layout";
export const NO_TIME_TITLE = "Wedding breakfast with no time to set";
export const NO_CHANGEOVER_TITLE = "Panel with no changeover time";

/**
 * The study day plus four bookings: one with no layout (the Saloon), one whose
 * only layout's approved sheet is unavailable (the Reception Room), one whose
 * Setup from is its Ready by (the South Gallery), and one with no Setup from
 * whose sheet has no guest count (the North Gallery).
 */
export function withUnknowns(): HallkeeperDay {
  const noTime = copyOf(weddingSheet(), 43, "South Gallery wedding layout");
  noTime.timing = { eventStart: bst(14, 30), setupBy: bst(13, 30), bufferMinutes: 60 };
  const noChangeover = copyOf(boardMeetingSheet(), 44, "North Gallery panel layout");
  noChangeover.timing = { eventStart: bst(10), setupBy: null, bufferMinutes: null };
  noChangeover.config = { ...noChangeover.config, guestCount: 0 };
  return dayOf(STUDY_DATE, STUDY_PRINTED_AT, [
    studyBoardUse(),
    studyWeddingUse(),
    useOf({ booking: 41, event: 41, room: room("saloon"), title: NO_LAYOUT_TITLE, startsAt: bst(13), endsAt: bst(14) }),
    useOf({ booking: 42, event: 42, room: room("reception-room"), title: UNAVAILABLE_TITLE, startsAt: bst(15), endsAt: bst(17, 30), unavailable: [UNAVAILABLE_LAYOUT] }),
    useOf({ booking: 43, event: 43, room: room("south-gallery"), title: NO_TIME_TITLE, startsAt: bst(14, 30), endsAt: bst(18), printed: [noTime] }),
    useOf({ booking: 44, event: 44, room: room("north-gallery"), title: NO_CHANGEOVER_TITLE, startsAt: bst(10), endsAt: bst(12), printed: [noChangeover] }),
  ]);
}

// ---------------------------------------------------------- the crowded day --
//
// crowdedTradesHallDay() with the day benchmark's mapping, so the
// cover is judged on a day a hallkeeper could meet:
// - the 17 event bookings (inks and holds with an event type) that start on
//   the day, each with a sheet fixture by its event type; the Grand Hall's
//   dinner and ceilidh is the long-text worst case;
// - times from the booking: guests in at its doors, Setup from at its room's
//   setup phase, the buffer between;
// - each door event and the team briefing moved by the booking's offset from
//   the fixture's own start, then each door window and the briefing clamped to
//   the booking's span, 30 minutes before Setup from (90 before the doors
//   without one) to 60 minutes after its end; a window the clamp leaves empty
//   is dropped;
// - deadlines cleared, except the breakfast's one final deadline 15 minutes
//   before its doors, and the long text's, re-timed in order at equal steps to
//   the midpoint of its setup window, rounded down to 5 minutes;
// plus its two viewings, its house block and the North Gallery's exhibition,
// begun two days earlier.

const WEDDING_TYPES = new Set(["wedding", "reception", "ceremony", "conference", "breakfast", "social", "lunch", "tasting", "exhibition"]);
const BOARD_TYPES = new Set(["meeting", "training", "photography"]);
export const CROWDED_BREAKFAST_TITLE = "Merchants' Breakfast Briefing";
export const CROWDED_LONG_TEXT_TITLE = "Morrison–Adeyemi wedding · dinner and ceilidh";
export const CROWDED_EXHIBITION_TITLE = "Exhibition: Glasgow Trades in Print";

type DoorEntry = NonNullable<EventInstructions["doorSchedule"]>["entries"][number];
type DoorEvent = DoorEntry["events"][number];

const clampTo = (value: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, value));
const isoOf = (ms: number): string => new Date(ms).toISOString();

/** Each door's events moved by `offsetMs`, an open paired with the next lock, each clamped to [lo, hi]; a window left empty is dropped. */
function clampDoors(entries: readonly DoorEntry[], offsetMs: number, lo: number, hi: number): DoorEntry[] {
  const out: DoorEntry[] = [];
  for (const entry of entries) {
    const events = entry.events.map((event) => ({ ...event, ms: Date.parse(event.at) + offsetMs })).sort((a, b) => a.ms - b.ms);
    const used = new Set<number>();
    const kept: DoorEvent[] = [];
    events.forEach((event, index) => {
      if (used.has(index)) return;
      used.add(index);
      const lockIndex = event.kind === "open" ? events.findIndex((candidate, at) => at > index && !used.has(at) && candidate.kind === "lock") : -1;
      const lock = events[lockIndex];
      if (lock === undefined) {
        kept.push({ at: isoOf(clampTo(event.ms, lo, hi)), kind: event.kind, note: event.note });
        return;
      }
      used.add(lockIndex);
      const openMs = clampTo(event.ms, lo, hi);
      const lockMs = clampTo(lock.ms, lo, hi);
      if (openMs >= lockMs) return;
      kept.push({ at: isoOf(openMs), kind: "open", note: event.note }, { at: isoOf(lockMs), kind: "lock", note: lock.note });
    });
    if (kept.length > 0) out.push({ label: entry.label, events: kept.sort((a, b) => Date.parse(a.at) - Date.parse(b.at)) });
  }
  return out;
}

const isBooking = (entry: CalendarBookingEntry | CalendarPhaseEntry): entry is CalendarBookingEntry => entry.entryType === "booking";
const isPhase = (entry: CalendarBookingEntry | CalendarPhaseEntry): entry is CalendarPhaseEntry => entry.entryType === "phase";
const isDayKind = (kind: CalendarBookingEntry["kind"]): kind is Exclude<DayUseKind, "work"> => kind !== "prospect";

/** The crowded day's event booking as its sheet, by the benchmark's mapping. */
function mappedSheet(booking: CalendarBookingEntry, setup: CalendarPhaseEntry | undefined, serial: number): HallkeeperSheetV2 {
  const type = booking.eventType ?? "";
  const fixture = booking.title === CROWDED_LONG_TEXT_TITLE ? longTextSheet
    : WEDDING_TYPES.has(type) ? weddingSheet
      : BOARD_TYPES.has(type) ? boardMeetingSheet : null;
  if (fixture === null) throw new Error(`No sheet fixture for event type ${type}`);
  const sheet = copyOf(fixture(), 100 + serial);
  const fixtureStartMs = Date.parse(sheet.timing?.eventStart ?? "");
  const doorsMs = Date.parse(booking.startsAt);
  const setupMs = setup === undefined ? null : Date.parse(setup.startsAt);
  const offsetMs = doorsMs - fixtureStartMs;
  const spanFrom = setupMs === null ? doorsMs - 90 * MINUTE : setupMs - 30 * MINUTE;
  const spanTo = Date.parse(booking.endsAt) + 60 * MINUTE;
  sheet.timing = {
    eventStart: booking.startsAt,
    setupBy: setup?.startsAt ?? isoOf(doorsMs - 90 * MINUTE),
    bufferMinutes: setupMs === null ? 90 : (doorsMs - setupMs) / MINUTE,
  };
  const instructions = sheet.instructions;
  if (instructions !== null) {
    if (instructions.doorSchedule !== null) {
      const entries = clampDoors(instructions.doorSchedule.entries, offsetMs, spanFrom, spanTo);
      instructions.doorSchedule = entries.length > 0 ? { entries } : null;
    }
    const premises = instructions.protectedPremises;
    if (premises?.briefingAt !== undefined) premises.briefingAt = isoOf(clampTo(Date.parse(premises.briefingAt) + offsetMs, spanFrom, spanTo));
    if (booking.title === CROWDED_BREAKFAST_TITLE) {
      instructions.phaseDeadlines = [{ phase: "final", deadline: isoOf(doorsMs - 15 * MINUTE), reason: "" }];
    } else if (booking.title === CROWDED_LONG_TEXT_TITLE) {
      if (setupMs === null) throw new Error("The long-text booking needs a Setup from");
      const mid = Math.floor((setupMs + (doorsMs - setupMs) / 2) / (5 * MINUTE)) * 5 * MINUTE;
      const n = instructions.phaseDeadlines.length;
      instructions.phaseDeadlines = instructions.phaseDeadlines.map((deadline, k) => ({ ...deadline, deadline: isoOf(setupMs + ((k + 1) * (mid - setupMs)) / n) }));
    } else {
      instructions.phaseDeadlines = [];
    }
  }
  return sheet;
}

/** The crowded Trades Hall day of Saturday 14 November 2026, every event booking with its sheet. */
export function crowdedDay(): HallkeeperDay {
  const { calendar } = CROWDED;
  const window = venueDayWindow(CROWDED_DATE, DAY_TIME_ZONE);
  const rooms = new Map(CROWDED.rooms.map((candidate) => [candidate.id, { id: candidate.id, name: candidate.name, sortOrder: candidate.sortOrder }]));
  const setups = calendar.entries.filter(isPhase).filter((phase) => phase.name === "Setup");
  const uses: DayUse[] = [];
  calendar.entries.filter(isBooking).forEach((booking, index) => {
    const kind = booking.kind;
    const bookingRoom = rooms.get(booking.spaceId);
    const startMs = Date.parse(booking.startsAt);
    if (!isDayKind(kind) || bookingRoom === undefined || startMs >= window.endMs || Date.parse(booking.endsAt) <= window.startMs) return;
    const continues = startMs < window.startMs;
    const isEvent = !continues && (kind === "ink" || kind === "hold") && booking.eventType !== null && booking.eventId !== null;
    const setup = setups.find((phase) => phase.spaceId === booking.spaceId && phase.eventId === booking.eventId);
    const sheet = isEvent ? mappedSheet(booking, setup, index) : null;
    uses.push({
      booking: {
        bookingId: booking.id, eventId: booking.eventId, eventNotGoingAhead: false, room: bookingRoom, kind,
        rank: booking.rank, jointFlag: booking.jointFlag, title: booking.title, startsAt: booking.startsAt, endsAt: booking.endsAt,
      },
      continues,
      work: null,
      timing: null,
      numbers: booking.eventId === null ? null : setForWhatIsDrawn(sheet === null ? undefined : [sheet]),
      // A continuing use is never assembled: its event's sheets belong to the day it started.
      sheets: sheet === null ? null : { printed: [{ ...sheet, space: { ...sheet.space, name: bookingRoom.name } }], unavailable: [] },
    });
  });
  return dayOf(CROWDED_DATE, CROWDED_PRINTED_AT, uses);
}
