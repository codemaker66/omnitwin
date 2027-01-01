import { CANONICAL_ASSETS } from "./asset-catalogue.js";
import { onlyAPlace, onlyErased, readChairWords, typedList } from "./chair-words.js";
import type { AccessibilityRequirements, DietarySummary } from "./event-requirements.js";
import { PHASE_METADATA, type SetupPhase } from "./hallkeeper-accessories.js";
import type { HallkeeperSheetV2, ManifestRowV2 } from "./hallkeeper-v2.js";
import { PLAN_NOTE_CHANGED, PLAN_NOTE_SOME_CHANGED, approvedNumbers } from "./sheet-line-changes.js";
import { inDressingOrder, type TableDressing } from "./table-dressing.js";
import { turnedCorners } from "./turned-footprint.js";
import type { Zone } from "./zone.js";

// ---------------------------------------------------------------------------
// The hallkeeper's brief, derived from a sheet: the day in order, what to
// bring from the store, the setup steps and the plan markers notes carry.
// Pure, so the printed sheet and the screen word the same facts the same way.
//
// Nothing here invents a fact the planner did not record: a missing time
// yields no line, and a sheet frozen without a plan falls back to its totals.
// ---------------------------------------------------------------------------

/** "Final Touches" → "Final touches": the House writes labels in sentence case. */
function sentenceCase(label: string): string {
  return label.charAt(0).toUpperCase() + label.slice(1).toLowerCase();
}

function phaseLabel(phase: SetupPhase): string {
  return sentenceCase(PHASE_METADATA[phase].label);
}

function venueDay(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));
}

// -------------------------------------------------------------- the times --
//
// Blake, 18 November 2026: "Setup from + Ready by". One rule, read by the
// printed sheet, the phone card and the Day Board's line alike:
//
//   Setup from  the snapshot's timing.setupBy. Its name is historical: it is
//               when the setup window OPENS (hireDoors below, or the API's
//               reading of a booking without doors).
//   Guests in   timing.eventStart: the start of the event's doors phase (its
//               arrival) in the room when it lies inside the booking
//               (hireDoors), otherwise the booking's start, as the sheet read
//               every booking before the owner's ruling of 5 December 2026.
//   Ready by    the planner's typed final-touches time when they gave one,
//               otherwise when guests come in.
//
// Frozen snapshots already hold every field this reads, so no stored shape
// changes. A planner's final time after guests come in is kept, never moved
// or hidden: every surface says it is after guests come in.
//
// The sheet's warnings are worded here once, so every surface says them in
// the same words: facts, never words a crew could take as an instruction.

/** The setup window opens at or after Ready by (setupMinutes <= 0). */
export const NO_TIME_TO_SET = "No time to set the room";
/** No booking holds the room and the planner gave no final time. */
export const NO_BOOKING = "No booking holds this room yet";
/** Ready by is the planner's final time, and no booking holds the room. */
export const PLANNER_TIME_NO_BOOKING = "The planner's time · no booking holds this room yet";
/** The event the sheet was opened for is cancelled or lost. */
export const EVENT_NOT_GOING_AHEAD = "The requested event is no longer going ahead.";
/** The same, where the sheet's times would stand when nothing else holds the room. */
export const NO_LONGER_GOING_AHEAD = "No longer going ahead";

/** For a reader the hours are not given to (HallkeeperSheetV2.hoursWithVenue): never that there are none. */
export const HOURS_WITH_THE_VENUE = "Ask the venue for the hours";

/** What the sheet's three instants say together; sheetIntervals reads them, from a sheet or from the Day Board's summary. */
export interface SheetIntervals {
  /** Whole minutes from Ready by to guests in: positive before, negative after, 0 as they come in. Null without both. */
  readonly readyBeforeGuestsMinutes: number | null;
  /** Whole minutes from Setup from to Ready by; null without both. */
  readonly setupMinutes: number | null;
  /** The window leaves no time to set the room: Setup from at or after Ready by (setupMinutes <= 0). */
  readonly noTimeToSet: boolean;
}

/** The sheet's times on one rule. Instants are ISO strings, printed on the venue's clock. */
export interface SheetTimes extends SheetIntervals {
  /** When the room's setup window opens; null when no room phase or changeover time sets it. */
  readonly setupFrom: string | null;
  /** When the room must be ready: the planner's final-touches time, else guests in. Null only when neither is known. */
  readonly readyBy: string | null;
  /** When guests come in (the doors, else the booking's start: hireDoors); null when no booking holds the room. */
  readonly guestsIn: string | null;
  /** Ready by is the planner's own final-touches time. */
  readonly readyFromPlanner: boolean;
}

const MINUTE_MS = 60_000;

function instantMs(iso: string | null | undefined): number | null {
  if (iso === null || iso === undefined) return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}

/** The minute an instant prints as: the clock drops its seconds, so every comparison here does too. */
const minuteOf = (ms: number): number => Math.floor(ms / MINUTE_MS);
const minutesBetween = (fromMs: number, toMs: number): number => minuteOf(toMs) - minuteOf(fromMs);

type SheetInstructions = HallkeeperSheetV2["instructions"];
type SheetDeadline = NonNullable<SheetInstructions>["phaseDeadlines"][number];

/**
 * A phase's deadline: the earliest one with a readable time. The schema lets
 * a planner give a phase twice, so a list's order never decides which counts;
 * an unreadable time is skipped everywhere, never fatal.
 */
function phaseDeadline(instructions: SheetInstructions, phase: SetupPhase): SheetDeadline | null {
  let earliest: SheetDeadline | null = null;
  let earliestMs = Number.POSITIVE_INFINITY;
  for (const deadline of instructions?.phaseDeadlines ?? []) {
    const ms = deadline.phase === phase ? instantMs(deadline.deadline) : null;
    if (ms === null || ms >= earliestMs) continue;
    earliest = deadline;
    earliestMs = ms;
  }
  return earliest;
}

/** The minutes between the sheet's instants, each read as the clock prints it. */
export function sheetIntervals(instants: { readonly setupFrom: string | null; readonly readyBy: string | null; readonly guestsIn: string | null }): SheetIntervals {
  const setupMs = instantMs(instants.setupFrom);
  const readyMs = instantMs(instants.readyBy);
  const guestsMs = instantMs(instants.guestsIn);
  const setupMinutes = setupMs === null || readyMs === null ? null : minutesBetween(setupMs, readyMs);
  return {
    readyBeforeGuestsMinutes: readyMs === null || guestsMs === null ? null : minutesBetween(readyMs, guestsMs),
    setupMinutes,
    noTimeToSet: setupMinutes !== null && setupMinutes <= 0,
  };
}

export function sheetTimes(sheet: Pick<HallkeeperSheetV2, "timing" | "instructions">): SheetTimes {
  const timing = sheet.timing;
  const guestsIn = instantMs(timing?.eventStart) === null ? null : timing?.eventStart ?? null;
  const setupFrom = guestsIn === null || instantMs(timing?.setupBy) === null ? null : timing?.setupBy ?? null;
  const final = phaseDeadline(sheet.instructions, "final");
  const readyBy = final?.deadline ?? guestsIn;
  return { setupFrom, readyBy, guestsIn, readyFromPlanner: final !== null, ...sheetIntervals({ setupFrom, readyBy, guestsIn }) };
}

// -------------------------------------------------------------- the doors --
//
// The owner's ruling of 5 December 2026: a Diary booking's start is the start
// of the hire window, set-up included; the hallkeeper's sheet takes "Guests
// in" and "Ready by" from the doors phase. The doors are the start of the
// event's own timed doors phase, its arrival, in the booking's room and inside
// the booking, and nothing else. The end of a Setup phase is never read as the
// doors, however long it is: the When ribbon has written a Setup from the
// booking's start to the Doors it draws, and the Doors it draws can be its own
// default an hour after the start: a booking typed as the doors, its start
// then pulled earlier for set-up, got a Setup ending an hour after the guests
// came.
//
// With doors, the setup window opens at the hire's start, or earlier where a
// phase of the event in the room starts within the day before it; never
// earlier because of a changeover rule, which is the gap between two hires.
// Without doors this answers null and the reader keeps its reading of the
// booking's start as guests in: most events have only their untimed default
// phases, and a booking typed before the ruling may have been typed as the
// doors.
//
// A change of a booking's length leaves its arrival where it is (the Diary's
// carriedPhaseAfter in the API's event-binding.ts), so the doors stay, except
// in two cases that take the sheet back to the booking's start: a later start
// that passes the doors (guests in then reads later than the arrival saved),
// and an earlier end at or before them. The arrival then lies outside the
// booking and is not read.
//
// The arrival's start is trusted as a time a person set. The When ribbon
// writes it only from one (Doors moved or set on the ribbon, or the start the
// arrival already holds): moving Live alone where Doors is only drawn, on an
// arrival with no time yet or one its booking has left behind, stores nothing
// and asks for Doors. A writer that stored a drawn default as the arrival
// would print that default as the doors. Two changes still move the arrival
// later than guests come: both edges changed in one save by different amounts
// the same way move it by the smaller amount, and a booking moved whole across
// a clock change keeps it beside the start, which can land it an hour later on
// the clock.

/** A booking's window, start to end. */
export interface HireWindow {
  readonly startsAt: string;
  readonly endsAt: string;
}

/** A timed phase of the booking's event in the booking's room. The Diary's calendar phase entries fit as they are. */
export interface HireRoomPhase {
  /** The phase's template key. Where there is none (a calendar entry from an older server), the name decides, as the ribbon's match does for a key-less phase. */
  readonly templateKey?: string | null;
  readonly name: string;
  readonly startsAt: string;
}

/** The times a booking with doors gives the sheet. */
export interface HireDoors {
  /** When guests come in: the doors, inside the hire. */
  readonly guestsIn: string;
  /** When the setup window opens: the hire's start, or the start of an earlier phase of the event in the room within the day before it. */
  readonly setupFrom: string;
}

/** How long before a hire a phase of its event in its room still opens the hire's setup window: the booking's day, as a Diary move carries phases with it. */
const HIRE_LEAD_MS = 24 * 60 * MINUTE_MS;

type PhaseKind = Pick<HireRoomPhase, "templateKey" | "name">;
const isKeyless = (phase: PhaseKind): boolean => phase.templateKey === null || phase.templateKey === undefined;
const isNamed = (phase: PhaseKind, name: string): boolean => phase.name.trim().toLowerCase() === name;
/** The event's arrival: its "arrival" phase, or a key-less phase named Arrival. */
const isArrival = (phase: PhaseKind): boolean => phase.templateKey === "arrival" || (isKeyless(phase) && isNamed(phase, "arrival"));

/**
 * The room's own set-up: a key-less phase named Setup (the phase table admits
 * no "setup" key), as the When ribbon writes it from the booking's start. Its
 * end is never read as the doors (hireDoors). The Diary keeps it opening with
 * the hire when the booking's start moves to a time at or before its end
 * (carriedPhaseAfter in the API's event-binding.ts).
 */
export function isRoomSetupPhase(phase: { readonly templateKey?: string | null; readonly name: string }): boolean {
  return isKeyless(phase) && isNamed(phase, "setup");
}

/**
 * The doors the planner saved for a booking, and the setup start that goes
 * with them; null when no arrival phase of its event starts inside the
 * booking. Doors are the earliest start of an arrival phase in [start, end) of
 * the booking; no other phase is read as them. `roomPhases` are the timed
 * phases of the booking's own event in the booking's room; a phase whose time
 * cannot be read is skipped.
 */
export function hireDoors(hire: HireWindow, roomPhases: readonly HireRoomPhase[]): HireDoors | null {
  const parsedStart = instantMs(hire.startsAt);
  const parsedEnd = instantMs(hire.endsAt);
  if (parsedStart === null || parsedEnd === null || parsedEnd <= parsedStart) return null;
  const startMs: number = parsedStart;
  const endMs: number = parsedEnd;
  const inHire = (ms: number | null): ms is number => ms !== null && ms >= startMs && ms < endMs;

  let doorsMs: number | null = null;
  for (const phase of roomPhases) {
    const at = instantMs(phase.startsAt);
    if (isArrival(phase) && inHire(at) && (doorsMs === null || at < doorsMs)) doorsMs = at;
  }
  if (doorsMs === null) return null;

  let setupMs = startMs;
  for (const phase of roomPhases) {
    const at = instantMs(phase.startsAt);
    if (at !== null && at < setupMs && at >= startMs - HIRE_LEAD_MS) setupMs = at;
  }
  return { guestsIn: new Date(doorsMs).toISOString(), setupFrom: new Date(setupMs).toISOString() };
}

/**
 * A setup or ready-by time as every surface prints it, on the venue's clock:
 * "16:00" on the day guests come in (or with no booking to name that day),
 * led by its weekday on another day ("Fri 16:00"), so a setup start the
 * evening before never reads as the guests' own day.
 */
export function sheetClock(iso: string, guestsIn: string | null, timeZone: string): string {
  const at = new Date(iso);
  const clock = at.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone });
  if (guestsIn === null || instantMs(guestsIn) === null || venueDay(iso, timeZone) === venueDay(guestsIn, timeZone)) return clock;
  return `${at.toLocaleDateString("en-GB", { weekday: "short", timeZone })} ${clock}`;
}

/** How a deadline stands to the sheet's times. */
interface Lateness {
  /** After the room's ready-by time, or after guests come in. */
  readonly late: boolean;
  /** Late because it falls after guests come in, though not after a ready-by time later still. */
  readonly afterGuests: boolean;
}

/**
 * A deadline is late after the room's ready-by minute. When the planner's
 * ready-by time is after guests come in, a deadline between the two is not
 * late against it, but the crew are working with guests in the room: it reads
 * as after guests come in, as Room ready does.
 */
function lateness(ms: number, times: SheetTimes): Lateness {
  const readyMs = instantMs(times.readyBy);
  const guestsMs = instantMs(times.guestsIn);
  if (readyMs !== null && minuteOf(ms) > minuteOf(readyMs)) return { late: true, afterGuests: false };
  if (guestsMs !== null && minuteOf(ms) > minuteOf(guestsMs)) return { late: true, afterGuests: true };
  return { late: false, afterGuests: false };
}

/** "45 min", "2 h", "2 h 30 min": minutes under two hours stay minutes, as the sheet has always said them. */
export function sheetDurationWords(minutes: number): string {
  const whole = Math.abs(Math.round(minutes));
  if (whole < 120) return `${String(whole)} min`;
  const rest = whole % 60;
  return `${String(Math.floor(whole / 60))} h${rest === 0 ? "" : ` ${String(rest)} min`}`;
}

/** How Ready by stands to guests coming in: "when guests come in", "15 min before guests come in" or "15 min after guests come in"; null without both times. */
export function readyByWords(times: Pick<SheetIntervals, "readyBeforeGuestsMinutes">): string | null {
  const minutes = times.readyBeforeGuestsMinutes;
  if (minutes === null) return null;
  if (minutes === 0) return "when guests come in";
  return `${sheetDurationWords(minutes)} ${minutes > 0 ? "before" : "after"} guests come in`;
}

/** The setup window in words: "60 min to set the room", or NO_TIME_TO_SET when it leaves none; null without both times. */
export function setupFromWords(times: Pick<SheetIntervals, "setupMinutes" | "noTimeToSet">): string | null {
  if (times.setupMinutes === null) return null;
  return times.noTimeToSet ? NO_TIME_TO_SET : `${sheetDurationWords(times.setupMinutes)} to set the room`;
}

// ---------------------------------------------------------------- the day --

export interface DayLine {
  /** ISO instant; the renderer prints it on the venue's clock. */
  readonly at: string;
  readonly title: string;
  readonly detail: string | null;
  /** Room ready and Guests in: the two times the day turns on. */
  readonly emphasis: boolean;
  /** Falls after the time it must come before: a phase deadline after the room's ready-by time or after guests come in, or Room ready after guests come in. */
  readonly late: boolean;
  /** Late because it falls after guests come in: Room ready at a planner's final time after the doors, or a deadline between the doors and that time. */
  readonly afterGuests: boolean;
  /** Room ready at or before setup starts: the window leaves no time to set the room (NO_TIME_TO_SET). */
  readonly noTimeToSet: boolean;
  /** Falls on another venue-local day than the event starts (the night before, after midnight), or no booking says which day that is. */
  readonly otherDay: boolean;
}

const BRIEFING_DETAIL = "Evacuation, invacuation, lockdown and communication";

/**
 * Every time on the sheet in one sequence: setup starting, phase deadlines,
 * the room ready, guests coming in, each door's opening and locking, and the
 * team briefing. The planner's final-touches time is the room's ready-by time
 * (sheetTimes), so it folds into "Room ready" and lends it its reason; and a
 * room ready as guests come in is one moment, printed once as "Room ready,
 * guests in". A time that cannot be read prints no line.
 */
export function sheetRunningOrder(sheet: HallkeeperSheetV2): DayLine[] {
  const timeZone = sheet.venue.timezone;
  const ins = sheet.instructions;
  const times = sheetTimes(sheet);
  const final = phaseDeadline(ins, "final");
  const eventDay = times.guestsIn === null ? null : venueDay(times.guestsIn, timeZone);
  const lines: (DayLine & { readonly ms: number })[] = [];
  type Marks = Partial<Pick<DayLine, "emphasis" | "late" | "afterGuests" | "noTimeToSet">>;
  const add = (at: string, title: string, detail: string | null, marks: Marks = {}): void => {
    const ms = instantMs(at);
    if (ms === null) return;
    lines.push({
      at, ms, title, detail,
      emphasis: marks.emphasis ?? false, late: marks.late ?? false, afterGuests: marks.afterGuests ?? false, noTimeToSet: marks.noTimeToSet ?? false,
      otherDay: venueDay(at, timeZone) !== eventDay,
    });
  };
  const text = (value: string): string | null => (value.trim().length > 0 ? value.trim() : null);

  if (times.setupFrom !== null) add(times.setupFrom, "Setup starts", null);
  for (const deadline of ins?.phaseDeadlines ?? []) {
    const ms = instantMs(deadline.deadline);
    if (deadline === final || ms === null) continue;
    add(deadline.deadline, `${phaseLabel(deadline.phase)} done`, text(deadline.reason), lateness(ms, times));
  }
  const together = times.readyBeforeGuestsMinutes === 0;
  const afterGuests = times.readyBeforeGuestsMinutes !== null && times.readyBeforeGuestsMinutes < 0;
  if (times.readyBy !== null) {
    add(times.readyBy, together ? "Room ready, guests in" : "Room ready", final === null ? null : text(final.reason),
      { emphasis: true, late: afterGuests, afterGuests, noTimeToSet: times.noTimeToSet });
  }
  if (times.guestsIn !== null && !together) add(times.guestsIn, "Guests in", null, { emphasis: true });
  for (const door of ins?.doorSchedule?.entries ?? []) {
    for (const event of door.events) add(event.at, `${door.label} ${event.kind === "open" ? "opens" : "locks"}`, text(event.note));
  }
  const briefingAt = ins?.protectedPremises?.briefingAt;
  if (briefingAt !== undefined) add(briefingAt, "Team briefing", BRIEFING_DETAIL);

  return lines
    .sort((a, b) => a.ms - b.ms)
    .map(({ ms: _ms, ...line }) => line);
}

/** The doors that the planner named without a time that can be read, which the day's lines cannot show: a door's name can hold a need. */
export function doorsWithoutTime(sheet: HallkeeperSheetV2): readonly string[] {
  return (sheet.instructions?.doorSchedule?.entries ?? []).filter((door) => door.events.every((event) => instantMs(event.at) === null))
    .map((door) => door.label.trim()).filter((label) => label !== "");
}

// -------------------------------------------------------------- the store --

export interface StoreItem { readonly name: string; readonly qty: number }
export interface StoreGroup { readonly title: string; readonly items: readonly StoreItem[] }

const OTHER_GROUP = "Bar, service and other";
const STORE_GROUP: Readonly<Record<string, string>> = {
  table: "Tables",
  chair: "Chairs",
  stage: "Staging and floor",
  decor: "Linen and dressing",
  av: "Sound and vision",
  lectern: "Sound and vision",
};
const STORE_ORDER = ["Tables", "Chairs", "Staging and floor", "Linen and dressing", "Sound and vision", OTHER_GROUP];

/** The generator's name for a table with the chairs seated at it: "6ft Round
 *  Table with 10 chairs" is the table's name and the chairs at each one. */
export const WITH_CHAIRS = /^(.*) with (\d+) chairs?$/u;
/** Chairs a sheet frozen without a plan knows only by count. */
const SEATED_CHAIRS = "Chairs for the tables";

/**
 * What to bring from the store: every placed piece counted from the frozen
 * plan (grouped chairs included) plus the accessories the manifest implies,
 * whose quantities the generator has already multiplied per parent. A sheet
 * frozen without a plan falls back to the manifest's own totals, where the
 * chairs at a table live in the table's name ("… with 10 chairs").
 *
 * Counted as the plan was approved: a line the venue has changed since
 * (sheet-line-changes.ts) changes nothing here, and whoever prints this list
 * says so.
 */
export function sheetStoreList(sheet: HallkeeperSheetV2): StoreGroup[] {
  const groups = new Map<string, Map<string, number>>();
  const add = (category: string, name: string, qty: number): void => {
    const title = STORE_GROUP[category] ?? OTHER_GROUP;
    const items = groups.get(title) ?? new Map<string, number>();
    items.set(name, (items.get(name) ?? 0) + qty);
    groups.set(title, items);
  };
  const plan = sheet.floorPlan ?? null;
  const approved = approvedNumbers(sheet.lineChanges);
  if (plan !== null) {
    for (const object of plan.objects) add(object.category, object.name, 1);
    for (const phase of sheet.phases) for (const zone of phase.zones) for (const row of zone.rows) {
      if (row.isAccessory) add(row.category, row.name, approved(row));
    }
  } else {
    for (const entry of sheet.totals.entries) {
      // Only a table's row seats chairs. The generator before T-672 also named
      // other pieces in the group "… with N chairs"; they stay as written, so a
      // group's chairs come once from its table. An old copy that grouped two
      // tables gave each the group's chairs, and without a plan the sheet
      // cannot say whose they were: there the chairs count once per table, as
      // that copy's setup list reads them.
      const seated = entry.category === "table" ? WITH_CHAIRS.exec(entry.name) : null;
      if (seated?.[1] === undefined || seated[2] === undefined) { add(entry.category, entry.name, entry.qty); continue; }
      add(entry.category, seated[1], entry.qty);
      add("chair", SEATED_CHAIRS, entry.qty * Number(seated[2]));
    }
  }
  return STORE_ORDER.flatMap((title) => {
    const items = groups.get(title);
    if (items === undefined) return [];
    return [{
      title,
      items: [...items].map(([name, qty]) => ({ name, qty })).sort((a, b) => b.qty - a.qty || a.name.localeCompare(b.name)),
    }];
  });
}

// ------------------------------------------------------------ setup steps --

/**
 * Chairs set at the tables of one of a step's lines: how many, how many at
 * each table when the place holds more than one table and every one seats the
 * same, and the tables: by the planner's names when they name every table the
 * line counts ("Tables 1–11", "Top table"), else the line's own name with its
 * count ("11 × 6ft Round Table", the count tied to its sign by a no-break space).
 */
export interface SeatsAt {
  readonly qty: number;
  readonly each: number | null;
  readonly tables: string;
}

export interface SetupItem {
  readonly name: string;
  readonly qty: number;
  /**
   * Chairs set at these tables, read from the generator's "with N chairs":
   * what a setup short enough to sit under the brief prints on the table's
   * own line. Null on every line but a table's that seats chairs.
   */
  readonly chairs: { readonly total: number; readonly each: number | null } | null;
  /**
   * On the line of chairs that follows a step's tables: the chairs each table
   * line seats, which the setup's own page prints instead (study D). Null on
   * every other line.
   */
  readonly seats: readonly SeatsAt[] | null;
  /** Where the pieces go, busiest zone first. */
  readonly where: readonly { readonly zone: Zone; readonly qty: number }[];
  /** What the notes of these pieces say, each once. */
  readonly notes: readonly string[];
  /**
   * Those of them that the plan has on these pieces, and that wear its number
   * here. One given to the line since wears none, although a piece somewhere
   * else has the same words: its number would lead there.
   */
  readonly notesOnPlan: readonly string[];
  /**
   * Where one line prints several of the sheet's and the venue has changed the
   * note of one: which of them each note is for, by its words. Empty otherwise.
   */
  readonly notePlaces: ReadonlyMap<string, string>;
  readonly accessory: boolean;
  /** The planner's names for these pieces ("Table 1"); formatTableLabels prints them. */
  readonly labels: readonly string[];
  /**
   * Where the venue has changed the number of any of these pieces since the
   * plan was approved: how many the plan shows. `qty` and `where` hold what
   * stands now; the chairs above stay the plan's. Null where none was changed.
   */
  readonly onPlan: number | null;
  /** Whether the chairs here are those of another number of tables than stands now: the plan's, as it was approved. */
  readonly chairsAsApproved: boolean;
  /** The lines of the sheet this one is made of, by their keys. */
  readonly rowKeys: readonly string[];
  /** What these tables are dressed with, ready to read; empty on every line but a table's (dressingWords). */
  readonly dressing: readonly string[];
}

/** "Table 4" exactly: "Table 04" and "TABLE 4" are other tables' names. */
const TABLE_LABEL = /^Table ([1-9]\d{0,14})$/u;

/**
 * The planner's names for a row's pieces as a crew reads them: numbered
 * tables run together ("Table 4", "Tables 1–3, 5, 7–8"); any other names are
 * listed as they were written. Empty when there are none.
 */
export function formatTableLabels(labels: readonly string[]): string {
  const unique = [...new Set(labels.map((label) => label.trim()).filter((label) => label.length > 0))];
  if (unique.length === 0) return "";
  const numbers = unique.map((label) => TABLE_LABEL.exec(label)?.[1]);
  if (numbers.every((value): value is string => value !== undefined)) {
    const sorted = [...new Set(numbers.map(Number))].sort((a, b) => a - b);
    const runs: string[] = [];
    let start = sorted[0] ?? 0;
    let previous = start;
    for (const value of [...sorted.slice(1), Number.NaN]) {
      if (value === previous + 1) { previous = value; continue; }
      runs.push(start === previous ? String(start) : `${String(start)}–${String(previous)}`);
      start = value;
      previous = value;
    }
    return `${sorted.length === 1 ? "Table" : "Tables"} ${runs.join(", ")}`;
  }
  return [...unique].sort((a, b) => a.localeCompare(b, "en-GB", { numeric: true })).join(", ");
}

/** A table that is named "8" is said as "Table 8" where a bare number would read as how many. */
export const asTable = (name: string): string => /^[1-9]\d{0,14}$/u.test(name.trim()) ? `Table ${name.trim()}` : name;

/** On a plan "Table 5" stands on its table as "5", and any other name as it is written. */
export const planLabel = (label: string): string => /^table\s+(\S+)$/iu.exec(label.trim())?.[1] ?? label.trim();

/** A row as far as its dressing needs it, and the part of the room it stands in where a line can have several. */
export type DressedRow = Pick<ManifestRowV2, "qty" | "labels" | "dressing"> & {
  readonly zone?: Zone;
  /** How many the approved plan has, where the venue has changed the number since. */
  readonly onPlan?: number;
};

/**
 * What the tables of a line are dressed with, ready to read, each thing once:
 * "White linen" where all of them have it. Where only some do, it says which:
 * by the names that no other table of the line has ("Centrepiece: candelabra
 * (Tables 1, 4)", "(Tables 1, 4 and 1 more)"), else how many ("(3 of 8
 * tables)"). It takes every row that the line counts: one for the page and the
 * pack, more where the paper puts the same table in several parts of the room
 * on one line. There it also says where those stand that have no name, in the
 * order the line gives its parts ("(3 of 8 tables: North wall 3)").
 *
 * The plan dressed the tables that it has. Where the venue has changed their
 * number since, nobody said which went or what the new ones wear: of eight in
 * white linen, two more make it "(8 of 10 tables)", and with two fewer the
 * words are still the plan's. Of a line that is not set at all, nothing is said.
 */
export function dressingWords(lines: readonly DressedRow[]): readonly string[] {
  const rows = lines.filter((row) => row.qty > 0);
  const tables = rows.reduce((sum, row) => sum + Math.max(row.qty, row.onPlan ?? row.qty), 0);
  const wearing = new Map<string, number>();
  for (const name of rows.flatMap((row) => row.labels ?? [])) wearing.set(name, (wearing.get(name) ?? 0) + 1);
  const standing = new Map<Zone, number>();
  for (const { zone, qty } of rows) if (zone !== undefined) standing.set(zone, (standing.get(zone) ?? 0) + qty);
  const parts = busiestFirst(standing);
  const said = new Map<string, Pick<TableDressing, "part" | "words"> & { tables: number; readonly names: string[]; readonly unnamed: Map<Zone, number> }>();
  for (const row of rows) for (const { part, words, tables: count, names = [] } of row.dressing ?? []) {
    const entry = said.get(`${part}|${words}`) ?? { part, words, tables: 0, names: [], unnamed: new Map<Zone, number>() };
    const own = names.filter((name) => wearing.get(name) === 1);
    entry.tables += count;
    entry.names.push(...own);
    if (row.zone !== undefined) entry.unnamed.set(row.zone, (entry.unnamed.get(row.zone) ?? 0) + count - own.length);
    said.set(`${part}|${words}`, entry);
  }
  return inDressingOrder(said.values()).map(({ words, tables: count, names, unnamed }) => {
    if (count >= tables) return words;
    const more = count - names.length;
    const which = names.length === 0 ? `${String(count)} of ${String(tables)} tables` : `${formatTableLabels(names.map(asTable))}${more > 0 ? ` and ${String(more)} more` : ""}`;
    const where = parts.length < 2 ? [] : parts.map(({ zone }) => ({ zone, qty: unnamed.get(zone) ?? 0 })).filter(({ qty }) => qty > 0);
    return `${words} (${which}${where.length > 0 ? `: ${where.map(({ zone, qty }) => `${zone} ${String(qty)}`).join(", ")}` : ""})`;
  });
}

/** Where a line's pieces go: the part of the room with most of them first, then as the sheet lists them. */
function busiestFirst(where: ReadonlyMap<Zone, number>): { readonly zone: Zone; readonly qty: number }[] {
  return [...where].map(([zone, qty]) => ({ zone, qty })).sort((a, b) => b.qty - a.qty);
}

export interface SetupStep {
  readonly phase: SetupPhase;
  readonly label: string;
  /** The phase's earliest readable deadline; late and afterGuests read as the day's lines do. */
  readonly deadline: { readonly at: string; readonly reason: string | null; readonly late: boolean; readonly afterGuests: boolean; readonly otherDay: boolean } | null;
  readonly items: readonly SetupItem[];
}

const NOTE_SEPARATOR = " · ";

interface WholeNote {
  readonly note: string;
  readonly pieces: readonly string[];
}

/** The notes that contain the separator themselves, as their pieces, the longest first. */
function wholeNotes(notes: readonly string[]): WholeNote[] {
  return [...new Set(notes)]
    .filter((note) => note.includes(NOTE_SEPARATOR))
    .map((note) => ({ note, pieces: note.split(NOTE_SEPARATOR).map((piece) => piece.trim()) }))
    .sort((a, b) => b.pieces.length - a.pieces.length);
}

/**
 * A row's notes, one per piece of advice. The generator joins notes with
 * " · ", which a planner may also type inside one note; a note the plan holds
 * whole stays in one piece, so its plan marker still matches.
 */
function splitNotes(text: string, whole: readonly WholeNote[]): string[] {
  const parts = text.split(NOTE_SEPARATOR).map((part) => part.trim());
  const notes: string[] = [];
  for (let i = 0; i < parts.length;) {
    const match = whole.find(({ pieces }) => pieces.every((piece, offset) => parts[i + offset] === piece));
    notes.push(match?.note ?? parts[i] ?? "");
    i += match?.pieces.length ?? 1;
  }
  return notes;
}

interface ItemDraft {
  name: string;
  qty: number;
  /** The same, as the plan was approved: what its chairs and its tables' names are counted by. */
  onPlan: number;
  rowKeys: string[];
  chairTotal: number;
  chairEach: Set<number>;
  /** A merged row carried no chairs, so "N chairs each" would overstate. */
  someBare: boolean;
  where: Map<Zone, number>;
  /** The sheet's lines it is made of, and what each prints of its notes. */
  rows: { readonly row: ManifestRowV2; readonly zone: Zone; readonly notes: readonly string[] }[];
  accessory: boolean;
  labels: string[];
  /** The plan pieces its rows list, by id. */
  pieces: string[];
  /** What has to lie before it, as the sheet's rows have it: a cloth 0, a runner on it 1. */
  afterDepth: number;
}

/** The chairs at each of an item's tables, when every one seats the same; null when they differ or some seat none. */
function chairsEach(draft: ItemDraft): number | null {
  return draft.chairEach.size === 1 && !draft.someBare ? [...draft.chairEach][0] ?? null : null;
}

/** The plan's pieces that a line of the sheet lists as its own. */
function piecesWithLine(sheet: HallkeeperSheetV2): ReadonlySet<string> {
  return new Set(sheet.phases.flatMap(({ zones }) => zones.flatMap(({ rows }) => rows.flatMap((row) => (row.isAccessory ? [] : row.positions.map(({ objectId }) => objectId))))));
}

/**
 * The chairs the plan seats at its tables, which have no line of their own:
 * the generator folds each into its table's "… with N chairs". They are the
 * plan's chairs that no line lists (an accessory's line may list the chairs
 * it dresses).
 */
function seatedChairs(sheet: HallkeeperSheetV2): readonly PlanPiece[] {
  const listed = piecesWithLine(sheet);
  return (sheet.floorPlan?.objects ?? []).filter((object) => object.category === "chair" && !listed.has(object.objectId));
}

/** What the catalogue calls its pieces, by their kind, but for its high chairs: "White Highchair", typed on another chair, asks for one. */
const MODEL_NAMES: ReadonlyMap<string, ReadonlySet<string>> = new Map([...new Set(CANONICAL_ASSETS.map(({ category }) => category))]
  .map((category) => [category, new Set(CANONICAL_ASSETS.filter((asset) => asset.category === category && !/high ?chair/iu.test(asset.name)).map(({ name }) => name.toLowerCase()))]));

/**
 * Whether a name typed on a piece only says what kind of piece it is, which is
 * nobody's words: the planner offers a piece its model's name, and a piece that
 * is swapped for another model keeps the name it had.
 */
function namesModel(label: string, piece: { readonly name: string; readonly category: string }): boolean {
  const called = label.trim().toLowerCase();
  return called === piece.name.trim().toLowerCase() || MODEL_NAMES.get(piece.category)?.has(called) === true;
}

/**
 * The names of a line's pieces as its places say them: those that somebody
 * gave. "Perimeter · 6ft Round Table" would read as if it told that table from
 * the others.
 */
function givenLabels(row: Pick<ManifestRowV2, "name" | "category" | "labels">): readonly string[] {
  const kind = { name: tableWithChairs(row)?.name ?? row.name, category: row.category };
  return (row.labels ?? []).filter((label) => !namesModel(label, kind) && !(row.category === "chair" && onlyErased(label)));
}

/**
 * What somebody typed on a chair: its name, its note or both. A model's name
 * and what stands for a name since removed ("Erased", "Mrs Erased") are
 * nobody's words, and a seat's place says nothing of a guest.
 */
function wordsOnChair(chair: PlanPiece, atTable: boolean): string | undefined {
  const { label, note } = chair;
  const called = label?.trim() ?? "";
  if (called === "" || called === note || onlyErased(called) || namesModel(called, chair)) return note;
  if (note === undefined) return onlyAPlace(called, atTable) ? undefined : called;
  return note.startsWith(`${called}: `) ? note : `${called}: ${note}`;
}

/**
 * The sheet with the names that a planner typed read for what they say. All
 * that show its names and its chairs' notes take it so: the PDF, the page
 * and the copy that a browser prints. Read twice, it is the same sheet.
 *
 * A name that only says what kind of piece it is goes, from the plan and from
 * the places of its line (givenLabels).
 *
 * A chair's name goes before its note, on the plan and at its line. A table's
 * name stands on the plan and tells which table it is. A chair at a table has
 * no line, and of forty chairs in rows a name among their places says nothing
 * of which one it is: so "Mrs Brown, wheelchair", typed as a chair's name, is
 * read as its note is, with a number that leads to it. Where the venue has
 * given that line a note of its own since, the venue's note stands, and the
 * names that had none beside it.
 */
export function withPlannerNames(sheet: HallkeeperSheetV2): HallkeeperSheetV2 {
  const plan = sheet.floorPlan ?? null;
  if (plan === null) return sheet;
  const named = new Map<string, { readonly called: string; readonly note: string | undefined; readonly words: string }>(), listed = piecesWithLine(sheet);
  const objects = plan.objects.map((piece): PlanPiece => {
    const called = piece.label?.trim() ?? "", words = piece.category === "chair" ? wordsOnChair(piece, !listed.has(piece.objectId)) : piece.note;
    if (called !== "" && namesModel(called, piece)) return { ...piece, label: undefined };
    if (words === undefined || words === piece.note) return piece;
    named.set(piece.objectId, { called, note: piece.note?.trim(), words });
    // The name stays beside the words: one that stands alone is known by being the same (wordsAlone), and one with a note stands when that is changed (nameWithNote).
    return { ...piece, label: called === "" ? undefined : called, note: words };
  });
  const planNotes = planNotesOf(sheet), notesOf = notesByRow(planNotes);
  const renoted = new Set((sheet.lineChanges?.lines ?? []).filter((line) => line.noteChanged).map((line) => line.rowKey));
  /** The notes that no piece has but chairs with a name: they are said with it, and not again by what lies on the chair. */
  const saidWithName = new Set([...named.values()].flatMap(({ note }) => (note === undefined ? [] : [note])));
  for (const [piece, note] of planNotes) if (!named.has(piece)) saidWithName.delete(note.trim());
  const readRow = (row: ManifestRowV2): ManifestRowV2 => {
    const labels = givenLabels(row);
    const chairs = row.isAccessory ? [] : row.positions.flatMap(({ objectId }) => { const chair = named.get(objectId); return chair === undefined ? [] : [chair]; });
    if (chairs.length === 0 && (!row.isAccessory || renoted.has(row.key))) return labels.length === (row.labels ?? []).length ? row : withLabels(row, labels);
    const says = notesOf(row);
    if (row.isAccessory) return says.some((note) => saidWithName.has(note)) ? { ...row, notes: says.filter((note) => !saidWithName.has(note)).join(NOTE_SEPARATOR) } : row;
    // A chair's note that the venue has changed since is not said again with its name: the name stays among the places.
    const told = chairs.filter(({ note }) => note === undefined || says.includes(note));
    const untold = new Set(chairs.filter((chair) => !told.includes(chair)).map(({ called }) => called));
    const others = new Set(row.positions.flatMap(({ objectId }) => (named.has(objectId) ? [] : [planNotes.get(objectId)?.trim()])));
    const withName = new Set(told.map(({ note }) => note)), inWords = new Set(told.map(({ called }) => called));
    const notes = [...says.filter((note) => !withName.has(note) || others.has(note)), ...told.map(({ words }) => words)];
    return withLabels({ ...row, notes: [...new Set(notes)].join(NOTE_SEPARATOR) }, labels.filter((label) => !inWords.has(label.trim()) || untold.has(label.trim())));
  };
  return {
    ...sheet, floorPlan: { ...plan, objects },
    phases: sheet.phases.map((phase) => ({ ...phase, zones: phase.zones.map((zone) => ({ ...zone, rows: zone.rows.map(readRow) })) })),
  };
}

/** A row with these names of its pieces: without the field where there are none, as the generator leaves it out. */
function withLabels({ labels: _before, ...row }: ManifestRowV2, labels: readonly string[]): ManifestRowV2 {
  return labels.length === 0 ? row : { ...row, labels: [...labels] };
}

/** What is typed on a chair by itself and holds no need that is known: a name, or words that may be more than one. */
export type WordsAloneKind = "unsure" | "name";

/**
 * The words that stand alone on chairs, as their names, of a sheet that
 * withPlannerNames has read: which are a name and no more ("Gregor Murray"),
 * and which may be more. In a hall with a name on every seat both come after
 * the notes, so that the one allergy among them is found, and what is not
 * surely a name comes before the names. Words with a need that is known
 * (readChairWords) are a note, and so are words that a chair has as its note.
 */
export function wordsAlone(plan: { readonly objects: readonly Pick<PlanPiece, "category" | "label" | "note">[] } | null | undefined): ReadonlyMap<string, WordsAloneKind> {
  const alone = new Set<string>(), notes = new Set<string>(), typed: string[] = [];
  for (const { category, label, note } of plan?.objects ?? []) {
    if (category === "chair" && label !== undefined) typed.push(label);
    if (note !== undefined) (category === "chair" && label === note ? alone : notes).add(note);
  }
  const list = typedList(typed);
  return new Map([...alone].filter((words) => !notes.has(words)).flatMap((words) => {
    const kind = readChairWords(words, list);
    return kind === "need" ? [] : [[words, kind] as const];
  }));
}

/** The name on a chair that has a note as well, by the words of both: the name stands whatever becomes of the note. */
export function nameWithNote(plan: { readonly objects: readonly Pick<PlanPiece, "category" | "label" | "note">[] } | null | undefined): ReadonlyMap<string, string> {
  return new Map((plan?.objects ?? []).flatMap(({ category, label, note }) => (category === "chair" && label !== undefined && note?.startsWith(`${label}: `) === true ? [[note, label] as const] : [])));
}

/** What a page says at a line of the sheet: its notes, and what its pieces are called. */
export interface LineWords { readonly notes: string; readonly labels: readonly string[] }

/**
 * The words of every line for a page that shows the sheet's lines one by one,
 * by the line's key, as withPlannerNames reads them. What stands on a chair by
 * itself and is no note is left to the lists of such words, where each has its
 * number (chairNotesOnPlan): forty under one line would hide its notes.
 */
export function lineWords(sheet: HallkeeperSheetV2): ReadonlyMap<string, LineWords> {
  const read = withPlannerNames(sheet), alone = wordsAlone(read.floorPlan), notesOf = notesByRow(planNotesOf(read));
  return new Map(read.phases.flatMap((phase) => phase.zones.flatMap((zone) => zone.rows.map((row) => {
    const says = notesOf(row), notes = says.some((note) => alone.has(note)) ? says.filter((note) => !alone.has(note)).join(NOTE_SEPARATOR) : row.notes;
    return [row.key, { notes, labels: givenLabels(row) }] as const;
  }))));
}

/** The notes on the chairs at the tables, each once. A sheet does not hold which table such a chair stands at. */
export function seatedChairNotes(sheet: HallkeeperSheetV2): ReadonlySet<string> {
  return new Set(seatedChairs(withPlannerNames(sheet)).flatMap((chair) => (chair.note === undefined ? [] : [chair.note])));
}

/** What somebody typed on chairs, in the words and under the number that the printed sheet has, and the plan's chairs that have it. */
export interface ChairNote {
  readonly number: number;
  /** Whether the sheet's own plan has the number. Of a hall full of names it has none, and a seating plan drawn large has them all. */
  readonly onPlan: boolean;
  readonly note: string;
  readonly chairs: readonly string[];
  /** What stands on the chair by itself: a name and no more, or words that may be more than one (wordsAlone). Not set for a note. */
  readonly kind?: WordsAloneKind;
  /** The name on the chair, where the note was typed beside one (nameWithNote). */
  readonly called?: string;
  /** Whether the venue has changed it since, on the line of every chair that had it or of some (planNotesSince). */
  readonly since?: "changed" | "some";
}

/** Names on more chairs than this have their numbers on the seating plan, and not among the notes on the sheet's own plan: on the page, its print and the PDF. */
export const NAMES_ON_PLAN = 12;
/** So it is with words that may be more than a name, but only where they are so many that their numbers would lie over each other: each has to be read, and found. */
export const WORDS_ON_PLAN = 20;

/** Said over the names on chairs, on the page, on paper and in the pack: nothing can surely tell a need from a name. */
export const NAMES_CAN_BE_NEEDS = "A need can be typed as a name.";
/** What the words on chairs are called that are not surely a name, on the page and on paper. */
export const MORE_THAN_A_NAME = "Words on chairs that may be more than a name";
/** Said over them wherever they are shown. */
export const READ_THE_WORDS = "Read each one: it can ask for something.";

/** What is read under a number of the plan: the note, or that its line has changed it since. The name beside it stands as it was. */
export function planNoteSays(note: string, since: "changed" | "some" | undefined, called?: string): string {
  if (since === undefined) return note;
  return since === "changed" ? `${called === undefined ? "" : `${called}: `}${PLAN_NOTE_CHANGED}` : `${/[.!?…]$/u.test(note) ? note : `${note}.`} ${PLAN_NOTE_SOME_CHANGED}`;
}

/**
 * The sheet with its plan's words as they are printed: every run of spaces as
 * one, and what was typed on a chair, as its name or its note, as its words.
 * Whatever gives a chair the number of its words reads the plan from here.
 */
export function withPrintedWords(sheet: HallkeeperSheetV2): HallkeeperSheetV2 {
  const plan = sheet.floorPlan ?? null;
  if (plan === null) return sheet;
  const asPrinted = (words: string | undefined): string | undefined => (words === undefined ? undefined : wordsAsPrinted(words));
  return withPlannerNames({ ...sheet, floorPlan: { ...plan, objects: plan.objects.map((object) => ({ ...object, label: asPrinted(object.label), note: asPrinted(object.note) })) } });
}

/**
 * Everything typed on a chair with where it stands, in the order of the
 * numbers: the notes, what may be more than a name, and the names. It is for a
 * page that lists the sheet's lines as they are. A chair at a table has none there, and of a row of chairs
 * the line cannot say which one it is about. The PDF reads every note as it
 * prints before it numbers them, so two that differ only by their spaces share
 * a number, a table's among them; the notes are read the same way here.
 */
export function chairNotesOnPlan(sheet: HallkeeperSheetV2): readonly ChairNote[] {
  const printed = withPrintedWords(sheet);
  if ((printed.floorPlan ?? null) === null) return [];
  const alone = wordsAlone(printed.floorPlan), beside = nameWithNote(printed.floorPlan), changed = planNotesSince(printed);
  const noted = (printed.floorPlan?.objects ?? []).filter(({ category }) => category === "chair");
  const { numbers, offPlan } = numberedNotes(printed);
  return [...numbers].flatMap(([note, number]) => {
    const chairs = noted.filter((chair) => chair.note === note).map((chair) => chair.objectId);
    const kind = alone.get(note), called = beside.get(note), since = changed.get(note);
    return chairs.length === 0 ? [] : [{ number, onPlan: !offPlan.has(note), note, chairs, ...(kind === undefined ? {} : { kind }), ...(called === undefined ? {} : { called }), ...(since === undefined ? {} : { since }) }];
  });
}

/** Whether anything that the sheet sets out has a note: a line of it, or a chair, whose name can be one. */
function setupHasNotes(sheet: HallkeeperSheetV2): boolean {
  return sheet.phases.some((phase) => phase.zones.some((zone) => zone.rows.some((row) => row.notes.trim() !== ""))) || chairNotesOnPlan(sheet).length > 0;
}

/** Whether the planner wrote notes of their own in the event's details, in any box but those for access needs and allergies. A name or a role is none. */
export function plannerHasNotes(instructions: HallkeeperSheetV2["instructions"]): boolean {
  if (instructions === null) return false;
  const { procedures, doorSupervision, notes } = instructions.protectedPremises ?? {};
  return [
    instructions.specialInstructions, instructions.accessNotes, ...instructions.phaseDeadlines.map((deadline) => deadline.reason),
    ...(instructions.doorSchedule?.entries ?? []).flatMap((door) => door.events.map((event) => event.note)),
    ...Object.values(procedures ?? {}).map((procedure) => procedure.note), doorSupervision?.note, notes,
  ].some((words) => words !== undefined && words.trim() !== "");
}

/** Whose notes stand on the sheet outside the access needs and the allergies. Any of them can be one, and nothing here can tell which is. */
function notesOnSheet(sheet: HallkeeperSheetV2): readonly string[] {
  return [...(plannerHasNotes(sheet.instructions) ? ["the planner's notes"] : []), ...(setupHasNotes(sheet) ? ["the setup's notes"] : [])];
}

/** Whether somebody has to read the sheet itself to know what its notes ask for. */
export function sheetHasNotes(sheet: HallkeeperSheetV2): boolean {
  return notesOnSheet(sheet).length > 0;
}

/** Said under the access needs and the allergies that are named: one that is named says nothing of another in a note. Null where nobody wrote a note. */
export function readNotesToo(sheet: HallkeeperSheetV2): string | null {
  const notes = notesOnSheet(sheet);
  return notes.length === 0 ? null : `Read ${notes.join(" and ")} too.`;
}

/**
 * What stands for the access needs and the allergies where nobody entered one
 * as such, with the notes to read where there are any. Never that none is
 * recorded: one can have been typed as a table's name or in a contact's role,
 * and nothing here can tell.
 */
export function noCareNamed(sheet: HallkeeperSheetV2): string {
  const notes = readNotesToo(sheet);
  return notes === null ? "None entered here." : `None entered here. ${notes}`;
}

/** Their model names them when they are all one model and as many as the tables' lines count, so their line agrees with the store. */
function seatedChairsName(sheet: HallkeeperSheetV2, seatedTotal: number): string {
  const seated = seatedChairs(sheet);
  const models = new Set(seated.map((chair) => chair.name));
  const [model] = models;
  return models.size === 1 && model !== undefined && seated.length === seatedTotal ? model : SEATED_CHAIRS;
}

/** A table's line as the generator writes it, "… with N chairs": the table, and the chairs seated at each. Only a table's line seats chairs. */
function tableWithChairs(row: { readonly name: string; readonly category: string }): { readonly name: string; readonly each: number } | null {
  const seated = row.category === "table" ? WITH_CHAIRS.exec(row.name) : null;
  return seated?.[1] === undefined || seated[2] === undefined ? null : { name: seated[1], each: Number(seated[2]) };
}

type PlanPiece = NonNullable<HallkeeperSheetV2["floorPlan"]>["objects"][number];

/** A point or a direction on the floor, in metres: x across the room, z down it. */
interface FloorPoint { readonly x: number; readonly z: number }

/** How far two pieces in one line may stand apart, and still set end to end, in metres. */
const END_TO_END_M = 0.15;
/** How far their sides may differ and still stand in one line, in metres. */
const IN_LINE_M = 0.05;
/** The float error every edge forgives, so each holds inclusively wherever the pieces stand (a 0.15 m gap joins at any x), in metres. */
const EDGE_M = 1e-6;

/**
 * The ways a piece's own long side runs, whichever way it is turned: a unit
 * direction on the floor, with the piece's half-length that way and its
 * half-width across it. Its width's way when it is longer than deep, its
 * depth's when deeper; both for a square piece.
 */
function longSides(piece: PlanPiece): readonly { readonly way: FloorPoint; readonly halfLength: number; readonly halfWidth: number }[] {
  const halfW = piece.widthM * piece.scale / 2;
  const halfD = piece.depthM * piece.scale / 2;
  const c = Math.cos(piece.rotationY);
  const s = Math.sin(piece.rotationY);
  const widthWay = { way: { x: c, z: -s }, halfLength: halfW, halfWidth: halfD };
  const depthWay = { way: { x: s, z: c }, halfLength: halfD, halfWidth: halfW };
  if (Math.abs(halfW - halfD) <= EDGE_M) return [widthWay, depthWay];
  return halfW > halfD ? [widthWay] : [depthWay];
}

/**
 * Whether `other` stands end to end with `piece` along one of `piece`'s own
 * long sides, measured in that frame: its two long sides at most IN_LINE_M
 * from `piece`'s, and its nearer end at most END_TO_END_M beyond `piece`'s
 * end, each edge inclusive.
 */
function inLineWith(piece: PlanPiece, other: PlanPiece): boolean {
  const corners = turnedCorners(other);
  return longSides(piece).some(({ way, halfLength, halfWidth }) => {
    const along = corners.map((corner) => (corner.x - piece.x) * way.x + (corner.z - piece.z) * way.z);
    const across = corners.map((corner) => (corner.z - piece.z) * way.x - (corner.x - piece.x) * way.z);
    const sides = Math.abs(Math.min(...across) + halfWidth) <= IN_LINE_M + EDGE_M
      && Math.abs(Math.max(...across) - halfWidth) <= IN_LINE_M + EDGE_M;
    const gap = Math.max(Math.min(...along) - halfLength, -halfLength - Math.max(...along));
    return sides && gap <= END_TO_END_M + EDGE_M;
  });
}

/**
 * Two box pieces set end to end along their own long sides, whichever way
 * they are turned (a top table's trestles across the room, down it or on the
 * slant): each in line with the other, measured in its own frame. Rows set
 * back to back, and a chevron's tables side by side, stand side to side, not
 * end to end.
 */
function endToEnd(a: PlanPiece, b: PlanPiece): boolean {
  return a.collisionType === "box" && b.collisionType === "box" && inLineWith(a, b) && inLineWith(b, a);
}

/**
 * Whether the planner's names cover every one of an item's tables, each name
 * one run of pieces: a name covers the pieces it is typed on and the unnamed
 * pieces of the item set end to end with one of them (endToEnd), and all the
 * pieces it is typed on must be in that one run, so "Table 5" typed on two
 * tables apart names neither. This is the seat note's own rule, in metres. It
 * is not the plan's, which joins on the page, across it only, by category, and
 * only when a name does not fit its piece. Without a plan that lists every
 * piece, the names cover the tables only when there is one for each.
 */
function namesCover(draft: ItemDraft, names: readonly string[], plan: ReadonlyMap<string, PlanPiece> | null): boolean {
  const pieces = plan === null ? [] : draft.pieces.flatMap((id) => { const piece = plan.get(id); return piece === undefined ? [] : [piece]; });
  if (pieces.length !== draft.onPlan) return names.length === draft.onPlan;
  const nameOf = (piece: PlanPiece): string => piece.label?.trim() ?? "";
  const covered = new Set<PlanPiece>();
  for (const name of new Set(pieces.map(nameOf).filter((label) => label.length > 0))) {
    const typedOn = pieces.filter((piece) => nameOf(piece) === name);
    const [first] = typedOn;
    if (first === undefined) continue;
    // Its run: from the first piece it is typed on, through pieces of that name or of none, each end to end with one in it.
    const run = new Set([first]);
    for (let grown = true; grown;) {
      grown = false;
      for (const piece of pieces) {
        const own = nameOf(piece);
        if (run.has(piece) || (own.length > 0 && own !== name) || ![...run].some((member) => endToEnd(piece, member))) continue;
        run.add(piece);
        grown = true;
      }
    }
    if (typedOn.some((piece) => !run.has(piece))) return false;
    for (const piece of run) covered.add(piece);
  }
  return covered.size === draft.onPlan;
}

/**
 * Where one item's tables seat their chairs: the tables by the planner's
 * names only when they cover every table the line counts, each name one run
 * of pieces, so a line of eleven with Table 5 named reads "11 × 6ft Round
 * Table", never "Table 5". The count at each table only where the place holds
 * more than one table, each its own piece: one table's chairs are all at it,
 * and four at each trestle of a top table is not four at the table.
 */
function seatsAt(draft: ItemDraft, plan: ReadonlyMap<string, PlanPiece> | null): SeatsAt {
  const names = [...new Set(draft.labels.map((label) => label.trim()).filter((label) => label.length > 0))];
  const named = names.length > 0 && namesCover(draft, names, plan);
  const tables = named ? formatTableLabels(names.map(asTable)) : draft.onPlan > 1 ? `${String(draft.onPlan)}\u00A0× ${draft.name}` : draft.name;
  const several = named ? names.length > 1 && names.length === draft.onPlan : draft.onPlan > 1;
  return { qty: draft.chairTotal, each: several ? chairsEach(draft) : null, tables };
}

export interface SetupStepsOptions {
  /**
   * Whether the chairs at a step's tables get a line of their own (the
   * setup's own page), which prints their chairs' notes. False for a setup
   * short enough to sit under the brief on page 1, which keeps each table's
   * chairs on its own line: there the chairs' notes (seatedChairNotes) go to
   * an accessory's line that carries them, or among the plan's notes.
   */
  readonly chairsLine?: boolean;
}

/** How a line's notes are read: one entry a note. */
function notesByRow(planNotes: ReadonlyMap<string, string>): (row: Pick<ManifestRowV2, "notes" | "positions">) => readonly string[] {
  const anyWhole = wholeNotes([...planNotes.values()]);
  // A row's notes are its own pieces' notes, so only those can stand whole in
  // it; two notes that happen to read as a third piece's note stay two. A row
  // with no pieces of its own (an accessory's, which carries its parent's
  // note) may hold any of the plan's.
  return ({ notes, positions }) => splitNotes(notes, positions.length === 0
    ? anyWhole
    : wholeNotes(positions.flatMap((position) => { const note = planNotes.get(position.objectId); return note === undefined ? [] : [note]; })))
    .filter((note) => note.length > 0);
}

/** The planner's notes, by the piece on the plan that has each. */
function planNotesOf(sheet: HallkeeperSheetV2): ReadonlyMap<string, string> {
  return new Map((sheet.floorPlan?.objects ?? []).flatMap((object) => (object.note === undefined ? [] : [[object.objectId, object.note] as const])));
}

/**
 * The phases a room is built in, each item merged across the zones it is
 * set in (one dance floor is one line, not three), with the planner's
 * deadline for the phase. The tables that seat chairs lead their step, and
 * (unless `chairsLine` is false) a line of their own follows them with the
 * chairs: how many go to which tables, with the seated chairs' notes.
 *
 * Every line prints its own notes, whoever else's have the same words: a line
 * without one reads as a line that has none, and the note can be an allergy.
 * An accessory's line repeats those of the pieces it goes on
 * (services/manifest-generator-v2.ts in the API), so it leaves out what a
 * line of the same part of the room says for it: an allergy on a table does
 * not repeat on its linen.
 *
 * A line the venue has changed since the plan was approved prints the number
 * that holds; the chairs at the tables stay the plan's, counted from the
 * approved number (sheet-line-changes.ts).
 */
export function sheetSetupSteps(sheet: HallkeeperSheetV2, { chairsLine = true }: SetupStepsOptions = {}): SetupStep[] {
  // Late means after the room's ready-by time (sheetTimes), or after guests
  // come in, never after the setup window merely opens: a step due at 07:30
  // for 08:00 doors is on time.
  const times = sheetTimes(sheet);
  const timeZone = sheet.venue.timezone;
  const eventDay = times.guestsIn === null ? null : venueDay(times.guestsIn, timeZone);
  const planNotes = planNotesOf(sheet);
  const notesOf = notesByRow(planNotes);
  const plan = sheet.floorPlan === null || sheet.floorPlan === undefined ? null : new Map(sheet.floorPlan.objects.map((object) => [object.objectId, object]));
  const approved = approvedNumbers(sheet.lineChanges);
  let seatedTotal = 0;
  let chairsLinePrints = false;
  /** What the lines of a part of the room say themselves, and not for another piece. */
  const saidIn = new Map<Zone, Set<string>>();
  for (const phase of sheet.phases) for (const zone of phase.zones) for (const row of zone.rows) {
    const table = tableWithChairs(row);
    seatedTotal += approved(row) * (table?.each ?? 0);
    chairsLinePrints ||= chairsLine && table !== null;
    if (!row.isAccessory) saidIn.set(zone.zone, new Set([...saidIn.get(zone.zone) ?? [], ...notesOf(row)]));
  }
  const renumbered = new Set(sheet.phases.flatMap((phase) => phase.zones.flatMap((zone) => zone.rows)).filter((row) => approved(row) !== row.qty).map((row) => row.key));
  const anyChanged = (draft: ItemDraft): boolean => draft.rowKeys.some((key) => renumbered.has(key));
  const chairsName = seatedChairsName(sheet, seatedTotal);
  const chairsSay = chairsLinePrints ? seatedChairNotes(sheet) : new Set<string>();
  const alone = wordsAlone(sheet.floorPlan);
  /** What is said at a line but for the names and other words on its chairs, which have a list of their own (chairNotesOnPlan). */
  const notesAmong = (said: Iterable<string>): readonly string[] => [...new Set(said)].filter((words) => !alone.has(words));
  let chairsSaid = false;
  /** The lines whose note is another than the approved one. What they said then, and whose note they repeat, is not told to every reader. */
  const renoted = new Map((sheet.lineChanges?.lines ?? []).filter((line) => line.noteChanged).map((line) => [line.rowKey, line]));
  /** What an accessory's line has said already for the piece that it goes on with others. */
  const repeatedIn = new Map<Zone, Set<string>>();
  const printedOf = (row: ManifestRowV2, zone: Zone): readonly string[] => {
    const given = renoted.get(row.key);
    // An accessory's too, once the venue has given it a note of its own: nobody can say that a table's same words are about the same thing.
    if (!row.isAccessory || (given !== undefined && given.noteBy === undefined)) return notesOf(row);
    const before = repeatedIn.get(zone) ?? new Set<string>();
    const says = notesOf(row).filter((note) => saidIn.get(zone)?.has(note) !== true && !chairsSay.has(note) && !before.has(note));
    repeatedIn.set(zone, new Set([...before, ...says]));
    return says;
  };
  const since = planNotesSince(sheet);
  /** Whether the plan has this note on the line's own pieces, and still means it. */
  const givenByPlan = (row: ManifestRowV2, note: string): boolean => since.get(note) !== "changed" && (!renoted.has(row.key)
    || row.positions.some((position) => planNotes.get(position.objectId) === note)
    || notesOf({ notes: renoted.get(row.key)?.approvedNote ?? "", positions: row.positions }).includes(note));
  /** A draft's notes, each once: which of them the plan gave, and, once the venue has changed one, whose each is. */
  const notesAt = ({ rows }: ItemDraft): Pick<SetupItem, "notes" | "notesOnPlan" | "notePlaces"> => {
    const notes = notesAmong(rows.flatMap((line) => line.notes));
    const placeOf = ({ row, zone }: ItemDraft["rows"][number]): string => (rows.filter((other) => other.zone === zone).length === 1 ? zone : `${zone}, ${row.name}`);
    const named = rows.length > 1 && rows.some(({ row }) => renoted.has(row.key));
    return {
      notes,
      notesOnPlan: notes.filter((note) => rows.some((line) => line.notes.includes(note) && givenByPlan(line.row, note))),
      notePlaces: new Map(named ? notes.map((note) => [note, rows.filter((line) => line.notes.includes(note)).map(placeOf).join(" · ")]) : []),
    };
  };
  // Where cloths are chosen, one part of the room can have another cloth than the next: all of them are laid before what lies
  // on any. A sheet that says nothing of its tables keeps the order it was printed in.
  const dressed = sheet.phases.some((phase) => phase.zones.some((zone) => zone.rows.some((row) => (row.dressing?.length ?? 0) > 0)));
  return sheet.phases.filter((phase) => phase.zones.some((zone) => zone.rows.length > 0)).map((phase) => {
    const drafts = new Map<string, ItemDraft>();
    for (const zone of phase.zones) for (const row of zone.rows) {
      const table = tableWithChairs(row);
      const name = table?.name ?? row.name;
      const key = `${name}|${String(row.afterDepth)}|${String(row.isAccessory)}`;
      const draft = drafts.get(key) ?? { name, qty: 0, onPlan: 0, rowKeys: [], chairTotal: 0, chairEach: new Set<number>(), someBare: false, where: new Map<Zone, number>(), rows: [], accessory: row.isAccessory, labels: [], pieces: [], afterDepth: row.afterDepth };
      draft.qty += row.qty;
      draft.onPlan += approved(row);
      draft.rowKeys.push(row.key);
      draft.labels.push(...(row.labels ?? []));
      draft.pieces.push(...row.positions.map((position) => position.objectId));
      if (table === null) {
        draft.someBare = true;
      } else {
        draft.chairTotal += approved(row) * table.each;
        draft.chairEach.add(table.each);
      }
      draft.where.set(zone.zone, (draft.where.get(zone.zone) ?? 0) + row.qty);
      draft.rows.push({ row, zone: zone.zone, notes: printedOf(row, zone.zone) });
      drafts.set(key, draft);
    }
    // The tables that seat chairs lead the step, as a crew sets a room: then the chairs at them, then the rest in order.
    const seatingTables = [...drafts.values()].filter((draft) => draft.chairEach.size > 0);
    const rest = [...drafts.values()].filter((draft) => draft.chairEach.size === 0);
    if (dressed) rest.sort((a, b) => a.afterDepth - b.afterDepth);
    const drafted = [...seatingTables, ...rest];
    const items: SetupItem[] = drafted.map((draft) => ({
      name: draft.name,
      qty: draft.qty,
      chairs: draft.chairEach.size === 0 ? null : { total: draft.chairTotal, each: chairsEach(draft) },
      seats: null,
      // A part of the room that needs none any more is named only where no other is.
      where: busiestFirst(draft.where).filter((place, index) => index === 0 || place.qty > 0),
      ...notesAt(draft),
      accessory: draft.accessory,
      labels: draft.labels,
      onPlan: anyChanged(draft) ? draft.onPlan : null,
      chairsAsApproved: draft.chairEach.size > 0 && anyChanged(draft),
      rowKeys: draft.rowKeys,
      dressing: dressingWords(draft.rows.map((line) => ({ ...line.row, zone: line.zone, onPlan: approved(line.row) }))),
    }));
    if (chairsLine && seatingTables.length > 0) {
      // The chairs are not told apart by their step: the first line of them has what they say.
      const notes = chairsSaid ? [] : notesAmong(chairsSay);
      chairsSaid = true;
      items.splice(seatingTables.length, 0, {
        name: chairsName,
        qty: seatingTables.reduce((sum, draft) => sum + draft.chairTotal, 0),
        chairs: null,
        seats: seatingTables.map((draft) => seatsAt(draft, plan)),
        where: [],
        notes,
        notesOnPlan: notes,
        notePlaces: new Map(),
        accessory: false,
        labels: [],
        onPlan: null,
        chairsAsApproved: seatingTables.some(anyChanged),
        rowKeys: [],
        dressing: [],
      });
    }
    const deadline = phaseDeadline(sheet.instructions, phase.phase);
    return {
      phase: phase.phase,
      label: phaseLabel(phase.phase),
      deadline: deadline === null ? null : {
        at: deadline.deadline,
        reason: deadline.reason.trim().length > 0 ? deadline.reason.trim() : null,
        ...lateness(Date.parse(deadline.deadline), times),
        otherDay: venueDay(deadline.deadline, timeZone) !== eventDay,
      },
      items,
    };
  });
}

// ------------------------------------------------------- words as printed --

/** A run of spaces of any kind (a tab, a no-break, figure or narrow no-break space, a doubled space), short of a line break. */
const SPACE_RUN = /[^\S\r\n]+/gu;
/** The wheelchair as a sign, plain or in colour. The sheet's faces have none, and paper would show an empty box. */
const WHEELCHAIR_SIGN = /([\p{L}\p{N}])?\u267F[\uFE0E\uFE0F]?(?=([\p{L}\p{N}\u267F])?)/gu;

/**
 * Words as the printed sheet has them: every run of spaces one plain space,
 * the writer's line breaks kept, and the sign for a wheelchair as a word. The
 * PDF reads all of a sheet's data so (`spacesAsPrinted` in the API's
 * services/sheet-pdf/style.ts), and whatever has to agree with the paper reads
 * its words with this.
 */
export function wordsAsPrinted(text: string): string {
  // A word of its own, also where it is typed right against another.
  return text.replace(WHEELCHAIR_SIGN, (_sign, before?: string, after?: string) => `${before === undefined ? "" : `${before} `}wheelchair${after === undefined ? "" : " "}`).replace(SPACE_RUN, " ");
}

// ------------------------------------------------------------ plan markers --

/**
 * The number each noted piece wears on the sheet's own plan, keyed by its
 * note. Names on more than NAMES_ON_PLAN chairs are left out, so that what has
 * to be found stands out there; the seating plan has their numbers
 * (chairNotesOnPlan).
 */
export function sheetNoteMarkers(sheet: HallkeeperSheetV2): Map<string, number> {
  const { numbers, offPlan } = numberedNotes(sheet);
  return new Map([...numbers].filter(([note]) => !offPlan.has(note)));
}

/**
 * One number for all that is said in the same words, and one series for the
 * whole plan. All that have a note come first, so that an allergy has a low
 * number in any hall: reading order, top row first (rows half a metre deep),
 * then left to right. Then come the chairs whose words may be more than a
 * name, then the names, both in the order of seatsInTurn. Words carried by two
 * pieces keep the first number.
 */
function numberedNotes({ floorPlan }: HallkeeperSheetV2): { readonly numbers: ReadonlyMap<string, number>; readonly offPlan: ReadonlySet<string> } {
  const objects = floorPlan?.objects ?? [], alone = wordsAlone(floorPlan);
  const notes = objects.filter(({ note }) => note !== undefined && !alone.has(note)).sort(asRead).map(({ note }) => note);
  const ofKind = (kind: WordsAloneKind): (string | undefined)[] => seatsInTurn(objects).map(({ note }) => note).filter((note) => note !== undefined && alone.get(note) === kind);
  const unsure = ofKind("unsure"), names = ofKind("name");
  const inOrder = [...new Set([...notes, ...unsure, ...names])].filter((note) => note !== undefined);
  return {
    numbers: new Map(inOrder.map((note, n) => [note, n + 1])),
    offPlan: new Set([...(unsure.length > WORDS_ON_PLAN ? unsure : []), ...(names.length > NAMES_ON_PLAN ? names : [])].filter((note) => note !== undefined)),
  };
}

/** Top row first, rows half a metre deep, then from left to right. */
const asRead = (a: PlanPiece, b: PlanPiece): number => Math.round(a.z * 2) - Math.round(b.z * 2) || a.x - b.x;

/** As far from a table's edge as this, in metres, a chair is counted with it: one that somebody has drawn back is still beside its neighbour in the list. */
const WITH_TABLE_M = 1;
const BY_NUMBER = new Intl.Collator("en", { numeric: true });

/**
 * The chairs in the order in which whoever lays the place cards comes to them:
 * table by table, clockwise round each, then all others as they are read. It
 * is an order and no more. Nobody is told that a chair belongs to a table, and
 * a chair that is put elsewhere takes its number with it.
 */
function seatsInTurn(objects: readonly PlanPiece[]): readonly PlanPiece[] {
  const tables = objects.filter(({ category }) => category === "table").sort((a, b) =>
    Number(a.label === undefined) - Number(b.label === undefined) || BY_NUMBER.compare(a.label ?? "", b.label ?? "") || asRead(a, b));
  const fromEdge = (chair: PlanPiece, table: PlanPiece): number => {
    const x = chair.x - table.x, z = chair.z - table.z, wide = table.widthM * table.scale / 2, deep = table.depthM * table.scale / 2;
    if (table.collisionType === "cylinder") return Math.max(0, Math.hypot(x, z) - Math.max(wide, deep));
    const c = Math.cos(table.rotationY), s = Math.sin(table.rotationY);
    return Math.hypot(Math.max(0, Math.abs(c * x - s * z) - wide), Math.max(0, Math.abs(s * x + c * z) - deep));
  };
  return objects.filter(({ category }) => category === "chair").map((chair) => {
    const far = tables.map((table) => fromEdge(chair, table)), least = Math.min(...far), turn = far.indexOf(least), table = least <= WITH_TABLE_M ? tables[turn] : undefined;
    // From straight above the table, clockwise. A hair's breadth to the left of that is there too.
    const round = table === undefined ? 0 : (Math.atan2(chair.x - table.x, table.z - chair.z) + 2 * Math.PI + 0.01) % (2 * Math.PI);
    return { chair, turn: table === undefined ? Infinity : turn, round };
  }).sort((a, b) => (a.turn === b.turn ? a.round - b.round || asRead(a.chair, b.chair) : a.turn - b.turn)).map(({ chair }) => chair);
}

/**
 * The notes on the plan that a line of the sheet does not say any more of a
 * piece that has them. The plan keeps their numbers, as it was approved, and
 * several pieces with the same words wear one: "changed" where that is so of
 * all of them, and "some" where one still has the note, a guest's chair at the
 * table as well. Whoever lists the plan's notes says which.
 */
export function planNotesSince(sheet: HallkeeperSheetV2): ReadonlyMap<string, "changed" | "some"> {
  const changed = new Set((sheet.lineChanges?.lines ?? []).filter((line) => line.noteChanged).map((line) => line.rowKey));
  if (changed.size === 0) return new Map();
  const planNotes = planNotesOf(sheet);
  const notesOf = notesByRow(planNotes);
  // An accessory's line may list the pieces it goes on: they are not its own.
  const saysNow = new Map(sheet.phases.flatMap((phase) => phase.zones.flatMap((zone) => zone.rows))
    .filter((row) => !row.isAccessory && changed.has(row.key))
    .flatMap((row) => row.positions.map((position) => [position.objectId, notesOf(row)] as const)));
  const gone = new Set<string>();
  const stands = new Set<string>();
  for (const [piece, note] of planNotes) (saysNow.get(piece)?.includes(note) === false ? gone : stands).add(note);
  return new Map([...gone].map((note) => [note, stands.has(note) ? "some" : "changed"]));
}

// ----------------------------------------------------------- keep in view --

/** The venue's zone in words, never its IANA name: "UK time", "Eastern time". */
export function venueZoneLabel(timeZone: string): string {
  try {
    const name = new Intl.DateTimeFormat("en-GB", { timeZone, timeZoneName: "longGeneric" })
      .formatToParts(0).find((part) => part.type === "timeZoneName")?.value ?? timeZone;
    return name.replace(/^United Kingdom\b/u, "UK").replace(/ Time$/u, " time");
  } catch {
    return timeZone;
  }
}

/** A guest's access needs as short phrases, in the order the brief ranks
 *  them: what must be in place before guests arrive first, then routes and
 *  print, then the planner's own words as written. */
export function accessNeeds(access: AccessibilityRequirements | null): readonly string[] {
  if (access === null) return [];
  const needs: string[] = [];
  if (access.hearingLoopRequired) needs.push(access.hearingLoopZone === null ? "Hearing loop, zone not set" : `Hearing loop in ${access.hearingLoopZone}`);
  if (access.wheelchairSpaces > 0) needs.push(`${String(access.wheelchairSpaces)} wheelchair ${access.wheelchairSpaces === 1 ? "space" : "spaces"}`);
  if (access.signLanguageInterpreter) needs.push("Sign-language interpreter attending");
  if (access.stepFreeRouteRequired) needs.push("Step-free route to seating");
  if (access.largePrintProgrammes > 0) needs.push(`${String(access.largePrintProgrammes)} large-print ${access.largePrintProgrammes === 1 ? "programme" : "programmes"}`);
  const notes = access.notes.trim();
  if (notes.length > 0) needs.push(notes);
  return needs;
}

export interface AllergyFacts {
  /** Meals made for an allergen, from the planner's counts, each a phrase a
   *  line should not break inside: ["3 nut-free", "2 gluten-free"]. */
  readonly counts: readonly string[];
  /** The noun the counts share: "meal" for one in all, else "meals". */
  readonly noun: "meal" | "meals";
  /** The planner's own words about allergies, as written. */
  readonly notes: string | null;
}

/** The allergies the planner recorded, or null when they recorded none.
 *  Nut-free and gluten-free meals are the counts that answer to allergens;
 *  vegetarian, vegan, halal and kosher stay with the brief. */
export function allergyFacts(dietary: DietarySummary | null): AllergyFacts | null {
  if (dietary === null) return null;
  const counts = [
    dietary.nutFree > 0 ? `${String(dietary.nutFree)} nut-free` : null,
    dietary.glutenFree > 0 ? `${String(dietary.glutenFree)} gluten-free` : null,
  ].filter((part): part is string => part !== null);
  const notes = dietary.otherAllergies.trim();
  if (counts.length === 0 && notes.length === 0) return null;
  return { counts, noun: dietary.nutFree + dietary.glutenFree === 1 ? "meal" : "meals", notes: notes.length > 0 ? notes : null };
}

/** The special meals that are not allergens: "14 vegetarian · 4 vegan". */
export function otherMeals(dietary: DietarySummary | null): string | null {
  if (dietary === null) return null;
  const parts = ([
    [dietary.vegetarian, "vegetarian"], [dietary.vegan, "vegan"], [dietary.halal, "halal"], [dietary.kosher, "kosher"],
  ] as const).filter(([count]) => count > 0).map(([count, word]) => `${String(count)} ${word}`);
  return parts.length === 0 ? null : parts.join(" · ");
}

/** "Table 5": the number (or letter) a planner's label gives a table, as care words call it. */
const NUMBERED_LABEL = /^table\s+(\S+)$/iu;

/** A label of digits or of one letter ("12", "A"): a table only where the words call it one. A sign alone says something. */
function bareLabel(label: string): boolean {
  return /^(?:\p{N}+|\p{L}?)$/u.test(label);
}

/**
 * A label as a pattern that matches it only as a whole phrase, in any case,
 * and never as the hours of a clock time or the whole part of a decimal ("the
 * buffet table 2:30pm" does not name Table 2, nor "a table 1.2 m from the exit"
 * Table 1), as the runs below read a name.
 */
function wholePhrase(label: string): RegExp {
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  return new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}]|:[0-5]\\d(?!\\d)|\\.\\d)`, "iu");
}

// A run of tables' names after "table" or "tables", as the setup's own lines
// write one ("Tables 1–3, 5, 7–8") or as people do ("tables 4 and 5", "table
// A & B"). A name is a range of numbers, a number or a code with one ("12",
// "4b", "A1"), or one letter, never a clock time or a decimal: a number with
// two-digit minutes after a colon ("10:30"), or with any digit after a point
// ("12.30", "a table 1.2 m from the exit"). Shorthand with no space after a
// table's colon still names it when no clock's minutes follow ("Table 5:2
// coeliacs"). The names after the
// first are joined by a comma, "and", "or" or "&", and are of the first one's
// kind. Each joins only where the run goes on or its clause ends after it: a
// word after it makes it a count ("Table 7, 1 coeliac", "table 4 and 2 guests").
// After "tables" and an "and", "or" or "&" the run is meant ("Tables 4 and 5
// are nut-free"); a comma never carries one into a number a word follows.
const TABLE_WORD = /(?<![\p{L}\p{N}])(tables?)\s+/giu;
const FIRST_NAME = /(?:(\d+)[–—-](\d+)|(\p{L}?\p{N}+\p{L}?)|(\p{L}))(?![\p{L}\p{N}]|:[0-5]\d(?!\d)|\.\d)/yu;
/** What joins a further name to a run: a comma, "and", "or" or "&", alone or after a comma. */
const JOINER = /\s*,\s*(?:(?:and|or|AND|OR)\s+|&\s*)?|\s*&\s*|\s+(?:and|or|AND|OR)\s+/yu;
/** A further name in the run; a letter only as a capital, so "and a guest" adds no table A. */
const NEXT_NAME = /(?:(\d+)[–—-](\d+)|(\p{L}?\p{N}+\p{L}?)|(\p{Lu}))(?![\p{L}\p{N}]|:[0-5]\d(?!\d)|\.\d)/yu;
/** What may follow a name that joins a run: another joiner, or the end of its clause. */
const RUN_GOES_ON = /[ \t]*(?:[,&:;.)!?–—\n]|-[ \t]|(?:and|or|AND|OR)(?![\p{L}\p{N}])|$)/yu;

/** Every name such runs give, in lower case, each range spelled out. */
function namesInRuns(words: string): ReadonlySet<string> {
  const names = new Set<string>();
  const add = ([, from, to, code, letter]: RegExpExecArray): void => {
    if (from !== undefined && to !== undefined) {
      const start = Number(from);
      const end = Number(to);
      if (Number.isSafeInteger(start) && Number.isSafeInteger(end) && end >= start && end - start <= 200) {
        for (let n = start; n <= end; n++) names.add(String(n));
      } else {
        names.add(from);
        names.add(to);
      }
      return;
    }
    names.add((code ?? letter ?? "").toLowerCase());
  };
  for (const head of words.matchAll(TABLE_WORD)) {
    FIRST_NAME.lastIndex = head.index + head[0].length;
    const first = FIRST_NAME.exec(words);
    if (first === null) continue;
    add(first);
    const letters = first[4] !== undefined;
    const plural = (head[1] ?? "").toLowerCase() === "tables";
    for (let at = FIRST_NAME.lastIndex; ;) {
      JOINER.lastIndex = at;
      const joiner = JOINER.exec(words);
      if (joiner === null) break;
      NEXT_NAME.lastIndex = JOINER.lastIndex;
      const next = NEXT_NAME.exec(words);
      if (next === null || (next[4] !== undefined) !== letters) break;
      RUN_GOES_ON.lastIndex = NEXT_NAME.lastIndex;
      const closes = RUN_GOES_ON.test(words);
      const announced = plural && !/^\s*,\s*$/u.test(joiner[0]);
      if (!closes && !announced) break;
      add(next);
      at = NEXT_NAME.lastIndex;
    }
  }
  return names;
}

/** The plan's tables the care words name ("Table 5, seat 4: …", "go on table
 *  3", "Tables 4 and 5 are nut-free"), by the planner's own labels, so the plan
 *  can ring where care is needed. The care words are the planner's own access
 *  and allergy notes, not the counts Keep in view adds to them. A table counts
 *  when the words give its number or letter after "table" or "tables", alone or
 *  in a run ("Tables 1–3, 5 and 7"), or name it in full as a whole phrase in
 *  any case ("the top table"). So "Table 1" never rings because of "Table 10",
 *  and "2 guests" or "a wheelchair" names no table; only tables are ringed. */
export function careTables(sheet: HallkeeperSheetV2): ReadonlySet<string> {
  const ringed = new Set<string>();
  const plan = sheet.floorPlan ?? null;
  const instructions = sheet.instructions;
  // The planner's own words only: "1 wheelchair space" is the sheet's count, not a table.
  const words = [instructions?.accessibility?.notes ?? "", allergyFacts(instructions?.dietary ?? null)?.notes ?? ""].join("\n");
  if (plan === null || words.trim().length === 0) return ringed;
  const named = namesInRuns(words);
  for (const object of plan.objects) {
    const label = object.label?.trim() ?? "";
    if (object.category !== "table" || label.length === 0) continue;
    const bare = bareLabel(label);
    const name = bare ? label : NUMBERED_LABEL.exec(label)?.[1];
    if ((name !== undefined && named.has(name.toLowerCase())) || (!bare && wholePhrase(label).test(words))) ringed.add(label);
  }
  return ringed;
}
