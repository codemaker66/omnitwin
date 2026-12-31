import {
  NO_LONGER_GOING_AHEAD,
  NO_TIME_TO_SET,
  SET_WHAT_IS_DRAWN,
  addRotaDays,
  approvedWithWords,
  changesWords,
  guestFigures,
  guestsOnSheet,
  paperDay,
  readyByWords,
  rotaInstant,
  setupFromWords,
  sheetHasNotes,
  sheetClock,
  sheetIntervals,
  sheetStoreList,
  sheetTimes,
  venueZoneLabel,
  type HallkeeperSheetV2,
  type SheetEventNumbers,
  type SheetGuests,
  type SheetTimes,
  type Timing,
} from "@omnitwin/types";
import { provisionalStatus } from "./email-templates.js";
import { careFacts, clock, factsOf, layoutWords, type Fact } from "./sheet-pdf/blocks.js";

// ---------------------------------------------------------------------------
// The venue day's facts (T-696 F): what the day's cover says, computed from
// the day's bookings and their assembled sheets. Pure: no database, no
// drawing. The cover draws these words as they are, so each thing is said in
// one set of words:
// - a booking belongs to the day its start falls in, from the hour the venue's
//   day begins (04:00 unless it chose another) to that hour the next day, on
//   the venue's clock, but a hire of a whole day from midnight to its own date
//   (dayMembership); one begun on an earlier day is drawn as continuing, and
//   the lists say which day's sheets have its own;
// - work in a room that no booking holds is on the board, and nowhere else;
// - Setup from, Ready by and Guests in are the sheet's own (sheetTimes); a
//   card's Ready by and Guests in are the very facts its sheet's header prints
//   (factsOf), and every time on the board prints through clockBeside;
// - how many is what each event's room is set for, in the sheets' own words
//   (guestsOnSheet): a number that is the layout's alone is said to be so;
// - nothing is invented: a missing layout, guest count, changeover time,
//   person or door time is named as missing.
// ---------------------------------------------------------------------------

/** A booking's kind on the Diary, or "work": what an event needs a room for with no booking there that day. */
export type DayUseKind = "hold" | "ink" | "internal_block" | "viewing" | "work";

export interface DayBooking {
  readonly bookingId: string;
  /** Its event while that is going ahead; null when it has none. */
  readonly eventId: string | null;
  /** Its event was cancelled or lost, though the booking still holds the room: the board says so, and no sheet prints. */
  readonly eventNotGoingAhead: boolean;
  readonly room: { readonly id: string; readonly name: string; readonly sortOrder: number };
  readonly kind: DayUseKind;
  readonly rank: number | null;
  readonly jointFlag: boolean;
  readonly title: string;
  /** ISO instants. */
  readonly startsAt: string;
  readonly endsAt: string;
}

/** What an event needs the room for while no booking holds it ("Setup", tonight for tomorrow), and whether the event is only held. */
export interface DayWork { readonly name: string; readonly provisional: boolean }

export interface DaySheets {
  /** The booking's layouts' sheets, as the per-event route prints them. */
  readonly printed: readonly HallkeeperSheetV2[];
  /** The names of the booking's layouts whose approved sheet could not be read. */
  readonly unavailable: readonly string[];
}

export interface DayUse {
  readonly booking: DayBooking;
  /** Begun on an earlier day and still running in this one. */
  readonly continues: boolean;
  /** Null for a booking, which every kind but "work" is. */
  readonly work: DayWork | null;
  /** Null when the booking has no event, and for work. A continuing use's sheets are never read: they belong to the day it started. */
  readonly sheets: DaySheets | null;
  /**
   * The booking's own times by the sheet's rule: guests in at its doors when
   * its hire starts with the set-up, and when setup opens. They speak for a
   * booking with no sheet to print. Null as `sheets` is, and for a booking no
   * longer held.
   */
  readonly timing: Timing | null;
  /** How many the booking's own event is for, which every sheet of the booking carries too. Null when it has none going ahead, and for work. */
  readonly numbers: SheetEventNumbers | null;
}

export interface HallkeeperDay {
  readonly venue: { readonly id: string; readonly name: string; readonly timeZone: string };
  /** YYYY-MM-DD on the venue's clock. */
  readonly date: string;
  readonly window: { readonly startMs: number; readonly endMs: number };
  /** The one printed minute, also every printed sheet's generatedAt. */
  readonly printedAt: string;
  readonly uses: readonly DayUse[];
}

export interface DayCounts {
  /** Distinct events among today's confirmed (ink) bookings. */
  readonly events: number;
  readonly rooms: number;
  /** Over confirmed events only: at most one of competing holds happens. */
  readonly guests: number;
  readonly guestsUnset: number;
  /** Hold bookings starting today. */
  readonly provisional: number;
  /** Every use of the day, continuing ones included. */
  readonly bookings: number;
}

export interface BoardNote { readonly text: string; readonly tone: "quiet" | "alert" }

export interface BoardBlock {
  readonly bookingId: string;
  /** Clipped to the board's range. */
  readonly startMs: number;
  readonly endMs: number;
  /**
   * Where its bar begins: its start; or, in a hire that starts with its
   * set-up, once the room is ready (when guests come in, if that is sooner),
   * since the set-up before it is drawn as set-up.
   */
  readonly barFromMs: number;
  readonly tone: "event" | "hold" | "viewing" | "house" | "continuing";
  /** "Title · 130", "Title · layout for 120", "Provisional · 1st option · Title", "Viewing · Title", "From Thu 12 Nov · Title", "Sheet unavailable · Title", "1 of 2 sheets unavailable · Title". */
  readonly label: string;
  /**
   * The label's parts, joined by " · " to make it: the lead (a hold's standing, the kind word, "From <day>", the
   * unavailable words), the booking's title, the tail (the guest count). The cover cuts only the title.
   */
  readonly labelParts: { readonly lead: string | null; readonly title: string; readonly tail: string | null };
  /** "Ready 13:30"; "Ready 18:45, 15 min after guests come in". Clipped to the range. */
  readonly ready: { readonly atMs: number; readonly label: string } | null;
  /** "Setting up from 08:00": Setup from (clipped to the range's start) to Ready by. */
  readonly settingUp: { readonly fromMs: number; readonly toMs: number; readonly label: string } | null;
  /** The named unknowns under the bar. */
  readonly notes: readonly BoardNote[];
}

export interface BoardRow {
  readonly room: DayBooking["room"];
  readonly lanes: readonly (readonly BoardBlock[])[];
}

export interface Board {
  readonly range: { readonly startMs: number; readonly endMs: number };
  readonly ticks: readonly { readonly atMs: number; readonly label: string }[];
  readonly rows: readonly BoardRow[];
}

/**
 * A span a door is open ("Service door", "08:00–18:00"), or a window with one
 * end not set ("Main door", "opens 12:30 · locking not set"); `label` is the
 * door, a space, then the times. It names no booking.
 */
export interface DoorBar {
  readonly door: string;
  readonly times: string;
  readonly label: string;
  readonly fromMs: number | null;
  readonly toMs: number | null;
}

/** "11:30 Team briefing". */
export interface Milestone { readonly atMs: number; readonly time: string; readonly label: string }

export interface DayCardLine { readonly text: string; readonly tone: "approved" | "draft" | "alert" | "quiet" }

export interface DayCard {
  readonly bookingId: string;
  readonly room: string;
  readonly title: string;
  /** A hold's standing, "Provisional · 1st option"; null for an ink. */
  readonly standing: string | null;
  readonly readyBy: Fact;
  readonly guestsIn: Fact;
  /** ISO: the end of the booking, until when the event has the room. */
  readonly endsAt: string;
  /** "earliest of 2 layouts" when the booking's printed layouts' Ready by differ. */
  readonly readyByOf: string | null;
  /** Null when its sheet is unavailable, or no layout is linked and nothing says when its setup opens. */
  readonly setupFrom: { readonly text: string; readonly tone: "plain" | "alert" } | null;
  /** ISO: Setup from alone, for a busy day's rows; null when nothing says when it opens. */
  readonly setupFromAt: string | null;
  /** "Set for", "130", "126 expected"; "Guests", "—", "not set". */
  readonly guests: SheetGuests["figure"];
  /** The same number for a busy day's rows: whose it is, its figures and its words. */
  readonly guestsSaid: Pick<SheetGuests, "source" | "words">;
  /** "This layout was approved with 120.", where the room is set for another number; else null. */
  readonly approvedWith: string | null;
  readonly layout: string;
  /** At most 4 items, the tables and the chairs before the rest, then "and N other kinds on its sheet". */
  readonly store: readonly string[];
  readonly lines: readonly DayCardLine[];
  /** Its state in words, for a busy day's rows, the version left to its sheet: "Approved", "Approved with 120" where the room is set for another number, "Draft", "2 layouts", "1 missing", "No layout", "Unavailable". */
  readonly state: { readonly text: string; readonly tone: "approved" | "draft" | "alert" };
}

export interface DayCareLine {
  readonly prefix: string;
  readonly place: string | null;
  readonly words: string;
  /** An allergy, or a meal made for one; or an event's access needs, all on one line. */
  readonly kind: "allergy" | "access";
}
/** Events a list has nothing from, named so that silence never reads as "none": "No contact entered for Robert Adam Room". */
export interface DayGap { readonly text: string; readonly tone: "quiet" | "alert" }

/** "Name · Role", and the phone apart; `prefix` says where the line comes from when the day has two or more event bookings. */
export interface DayPersonLine { readonly prefix: string | null; readonly text: string; readonly phone: string | null }

// ---------------------------------------------------------------- copy ----

export const NOTHING_BOOKED = "Nothing booked on the Diary for this day";
/** Bookings, but no event or hold starting today: continuing uses, viewings, house blocks. */
export const NO_EVENTS_TODAY = "No events start today";
/** Holds, but no confirmed event starting today. */
export const NO_CONFIRMED_EVENTS = "No confirmed events start today";
/** A hold, in the screens' word, counted as the Day Board counts: "1 provisional booking". */
export const PROVISIONAL_BOOKING = "provisional booking";
/** What the doors row says when doorBarsOf finds no door times. */
export const NO_DOOR_TIMES = "No door times on today's sheets";
export const NOT_ENTERED = "Not entered on today's sheets";
/** Of needs the cover names the two boxes that it read, and nothing wider: one can stand in any other, or in a table's name. */
export const NO_NEED_ENTERED = "Access and allergy boxes left empty";
/** Where every one of two or more events has notes, instead of all their names. */
export const NOTES_ON_ALL = "Read the notes on all of today's setup sheets";
/** The sheet header's words for a booking with no Setup from (factsOf). */
export const NO_CHANGEOVER = "No changeover time for this room";
export const NO_LAYOUT = "No layout linked";
/** Its one sheet is not approved: nobody sets the room from it yet. */
export const DRAFT_SHEET = "Draft";
export const SHEET_UNAVAILABLE = "Sheet unavailable";
export const GUESTS_NOT_SET = "guests not set";
const DRAFT = "Draft · not yet approved. Check with the duty manager before setting up.";
const NOTHING_PLACED = "Nothing placed yet";
const STORE_SHOWN = 4;

const HOUR_MS = 3_600_000;

/** An instant's date on the venue's clock, YYYY-MM-DD. */
const wallDate = (iso: string, timeZone: string): string => new Date(iso).toLocaleDateString("en-CA", { timeZone });
const MIN_BOARD_HOURS = 6;

// --------------------------------------------------------------- helpers --

const msOf = (iso: string): number => Date.parse(iso);
const minuteOf = (ms: number): number => Math.floor(ms / 60_000);
const plural = (count: number, noun: string): string => `${count.toLocaleString("en-GB")} ${noun}${count === 1 ? "" : "s"}`;
const clampTo = (value: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, value));
const byId = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

function byName(a: HallkeeperSheetV2, b: HallkeeperSheetV2): number {
  return a.config.name.localeCompare(b.config.name, "en-GB") || byId(a.config.id, b.config.id);
}

/** An event booking of the day: its sheets in name order, and the one its times are read from. */
interface EventUse {
  readonly use: DayUse;
  readonly printed: readonly HallkeeperSheetV2[];
  readonly unavailable: readonly string[];
  /** The printed sheet with the earliest Ready by (ties in name order), whose times the card, tick and band read. */
  readonly lead: HallkeeperSheetV2 | null;
  /** The lead's times; the booking's own when no layout is linked; null when its sheet is unavailable, so nothing says when the room must be ready. */
  readonly times: SheetTimes | null;
  /** ISO: when guests come in, known even when no sheet prints. */
  readonly guestsIn: string;
  /** How many: the event's own number, else the largest any of its printed layouts was drawn with. */
  readonly guests: SheetGuests;
  /** Its approved layouts drawn for another number than the event's, in name order. */
  readonly drawnForAnother: readonly { readonly name: string; readonly words: string; readonly count: string }[];
}

function readyMsOf(times: SheetTimes): number {
  return times.readyBy === null ? Number.POSITIVE_INFINITY : msOf(times.readyBy);
}

/** A booking's own times, with no sheet to read them from: guests in at its start when nothing says otherwise. */
function bookingTimes(use: DayUse): SheetTimes {
  const timing = use.timing ?? { eventStart: use.booking.startsAt, setupBy: null, bufferMinutes: null };
  return sheetTimes({ timing, instructions: null });
}

function eventUseOf(use: DayUse, sheets: DaySheets): EventUse {
  const printed = [...sheets.printed].sort(byName);
  let lead: HallkeeperSheetV2 | null = null;
  let times: SheetTimes | null = null;
  for (const sheet of printed) {
    const candidate = sheetTimes(sheet);
    if (times === null || readyMsOf(candidate) < readyMsOf(times)) {
      lead = sheet;
      times = candidate;
    }
  }
  const own = bookingTimes(use);
  if (printed.length === 0 && sheets.unavailable.length === 0) times = own;
  const { numbers } = use;
  return {
    use,
    guestsIn: own.guestsIn ?? use.booking.startsAt,
    printed,
    unavailable: [...sheets.unavailable].sort((a, b) => a.localeCompare(b, "en-GB")),
    lead,
    times,
    guests: guestsOnSheet({ numbers, layout: Math.max(0, ...printed.map((sheet) => sheet.config.guestCount)), approved: false }),
    drawnForAnother: printed.flatMap(({ config, approval }) => {
      const guests = guestsOnSheet({ numbers, layout: config.guestCount, approved: approval !== null });
      const words = approvedWithWords(guests);
      return words === null ? [] : [{ name: config.name, words, count: guestFigures(config.guestCount) }];
    }),
  };
}

/** Today's event bookings in the day's order: each gets a card and prints its sheets. */
function eventUses(day: HallkeeperDay): EventUse[] {
  return sortDayUses(day.uses).flatMap((use) => (use.continues || use.sheets === null ? [] : [eventUseOf(use, use.sheets)]));
}

// ------------------------------------------------------------ membership --

/** A day's window with the midnight its date begins at and the next one: the hours between midnight and the venue's own hour are the night before's. */
export interface DaySpan {
  readonly startMs: number;
  readonly endMs: number;
  readonly midnightMs: number;
  readonly nextMidnightMs: number;
}

type Hours = Pick<DayBooking, "startsAt" | "endsAt">;

/** Whether more of a booking comes after the hour than before it. */
const mostlyAfter = (b: Hours, hourMs: number): boolean => msOf(b.endsAt) - hourMs > hourMs - msOf(b.startsAt);

/**
 * Which day a booking belongs to: the one its start falls in, from the
 * venue's own hour to that hour the next day. One begun between midnight and
 * that hour is the night before's unless most of it comes after: a hire of
 * the whole day, from 00:00, is that day's.
 */
export function dayMembership(b: Hours, w: DaySpan): "today" | "continuing" | "outside" {
  const start = msOf(b.startsAt);
  if (start >= w.midnightMs && start < w.startMs && mostlyAfter(b, w.startMs)) return "today";
  if (start >= w.nextMidnightMs && start < w.endMs && mostlyAfter(b, w.endMs)) return "outside";
  if (start >= w.startMs && start < w.endMs) return "today";
  return start < w.startMs && msOf(b.endsAt) > w.startMs ? "continuing" : "outside";
}

/** The day a booking begun earlier belongs to, which has its sheets: the night before's for one begun in the small hours (dayMembership). Its year is said when it is not the day's own. */
function beganOn(booking: Hours, day: Pick<HallkeeperDay, "venue" | "window">): string {
  const { timeZone } = day.venue;
  const [hour = 0, minute = 0] = clock(new Date(day.window.startMs).toISOString(), timeZone).split(":").map(Number);
  const date = wallDate(booking.startsAt, timeZone);
  const ownHourMs = rotaInstant(date, hour * 60 + minute, timeZone);
  const nightBefore = msOf(booking.startsAt) < ownHourMs && !mostlyAfter(booking, ownHourMs);
  return paperDay(new Date(rotaInstant(nightBefore ? addRotaDays(date, -1) : date, 12 * 60, timeZone)).toISOString(), timeZone, day.window.startMs);
}

/** The day's order: by start, then the venue's room order, the room's name, the booking's id. */
export function sortDayUses(uses: readonly DayUse[]): DayUse[] {
  return [...uses].sort((a, b) =>
    msOf(a.booking.startsAt) - msOf(b.booking.startsAt)
    || a.booking.room.sortOrder - b.booking.room.sortOrder
    || a.booking.room.name.localeCompare(b.booking.room.name, "en-GB")
    || byId(a.booking.bookingId, b.booking.bookingId));
}

// ---------------------------------------------------------------- counts --

/**
 * Events are the distinct events among today's confirmed (ink) bookings (one
 * wedding in two rooms is one); rooms are the board's own rows, the room an
 * event begun earlier still holds included; guests are counted once a confirmed
 * event, at its own number, else the largest count among its printed layouts.
 * An event for which nobody has given one is counted as not set. Holds are counted apart, never summed: at most one of
 * competing holds happens.
 */
export function dayCounts(day: HallkeeperDay): DayCounts {
  const guestsByEvent = new Map<string, number>();
  for (const event of eventUses(day)) {
    if (event.use.booking.kind !== "ink") continue;
    const key = event.use.booking.eventId ?? event.use.booking.bookingId;
    guestsByEvent.set(key, Math.max(guestsByEvent.get(key) ?? 0, event.guests.count ?? 0));
  }
  const counts = [...guestsByEvent.values()];
  const today = day.uses.filter((use) => !use.continues);
  return {
    events: guestsByEvent.size,
    rooms: new Set(day.uses.map((use) => use.booking.room.id)).size,
    guests: counts.reduce((sum, count) => sum + count, 0),
    guestsUnset: counts.filter((count) => count === 0).length,
    provisional: today.filter((use) => use.booking.kind === "hold").length,
    bookings: day.uses.length,
  };
}

/** "2 events · 2 rooms · 130 guests · 1 provisional booking", naming the events whose guests are not set. */
export function countLine(counts: DayCounts): string {
  if (counts.bookings === 0) return NOTHING_BOOKED;
  const provisional = counts.provisional > 0 ? plural(counts.provisional, PROVISIONAL_BOOKING) : null;
  if (counts.events === 0) return provisional === null ? NO_EVENTS_TODAY : `${NO_CONFIRMED_EVENTS} · ${provisional}`;
  const parts = [plural(counts.events, "event"), plural(counts.rooms, "room")];
  if (counts.guestsUnset >= counts.events) {
    parts.push(GUESTS_NOT_SET);
  } else {
    parts.push(plural(counts.guests, "guest"));
    if (counts.guestsUnset > 0) parts.push(`${GUESTS_NOT_SET} for ${plural(counts.guestsUnset, "event")}`);
  }
  if (provisional !== null) parts.push(provisional);
  return parts.join(" · ");
}

/** The room, with its booking's time when the room holds two or more of the day's events: "Grand Hall", "Grand Hall at 14:30". */
function prefixAmong(events: readonly EventUse[], use: DayUse, timeZone: string): string {
  const { room, startsAt, title } = use.booking;
  const inRoom = events.filter((event) => event.use.booking.room.id === room.id);
  if (inRoom.length < 2) return room.name;
  const at = clock(startsAt, timeZone);
  const place = `${room.name} at ${at}`;
  // Two options held for one room and hour are told apart by name, or by which option each is: one's allergies must not read as the other's.
  const sameHour = inRoom.filter((event) => clock(event.use.booking.startsAt, timeZone) === at);
  if (sameHour.length < 2) return place;
  const sameName = sameHour.filter((event) => event.use.booking.title === title).length > 1;
  return `${place} (${labelOf(partsOf([sameName ? standingOf(use.booking) : null], title, null))})`;
}

/** How many dates either way a weekday alone still names: further off it would name the wrong week. */
export const WEEKDAY_REACH = 5;

/** How many dates apart two instants are on the venue's clock. */
function datesApart(a: string, b: string, timeZone: string): number {
  return Math.abs(Date.parse(wallDate(a, timeZone)) - Date.parse(wallDate(b, timeZone))) / (24 * HOUR_MS);
}

/** A time as sheetClock prints it beside `guestsIn`, but led by its date when it is out of a weekday's reach: an event may have moved since its sheet was approved ("17 Oct 13:30"). */
function clockBeside(iso: string, guestsIn: string | null, timeZone: string): string {
  if (guestsIn === null || datesApart(iso, guestsIn, timeZone) <= WEEKDAY_REACH) return sheetClock(iso, guestsIn, timeZone);
  return `${paperDay(iso, timeZone, guestsIn).replace(/^\S+ /u, "")} ${clock(iso, timeZone)}`;
}

// ----------------------------------------------------------------- doors --

interface DoorWindow {
  readonly key: string;
  readonly label: string;
  readonly from: string | null;
  readonly to: string | null;
  readonly guestsIn: string | null;
}

const doorKey = (label: string): string => label.trim().toLocaleLowerCase("en-GB");

/** A sheet's door windows: each opening paired with the next lock of the same door, its label compared without case; an event with no partner stands alone. */
function doorWindowsOf(sheet: HallkeeperSheetV2): DoorWindow[] {
  const guestsIn = sheetTimes(sheet).guestsIn;
  const doors = new Map<string, { label: string; events: { kind: "open" | "lock"; at: string; ms: number }[] }>();
  for (const entry of sheet.instructions?.doorSchedule?.entries ?? []) {
    const key = doorKey(entry.label);
    const door = doors.get(key) ?? { label: entry.label.trim(), events: [] };
    for (const event of entry.events) {
      const ms = msOf(event.at);
      if (Number.isFinite(ms)) door.events.push({ kind: event.kind, at: event.at, ms });
    }
    doors.set(key, door);
  }
  const windows: DoorWindow[] = [];
  for (const [key, door] of doors) {
    const events = door.events.sort((a, b) => a.ms - b.ms);
    const used = new Set<number>();
    events.forEach((event, index) => {
      if (used.has(index)) return;
      used.add(index);
      const lockAt = event.kind === "open" ? events.findIndex((candidate, at) => at > index && !used.has(at) && candidate.kind === "lock") : -1;
      const lock = events[lockAt];
      if (lock !== undefined) used.add(lockAt);
      windows.push({
        key, label: door.label, guestsIn,
        from: event.kind === "open" ? event.at : null,
        to: event.kind === "lock" ? event.at : lock?.at ?? null,
      });
    });
  }
  return windows;
}

const windowStart = (window: Pick<DoorWindow, "from" | "to">): number => msOf(window.from ?? window.to ?? "");

/** A door's segment while it is gathered: where it starts and ends, and its times in words. */
interface DoorSegment { readonly fromMs: number | null; readonly toMs: number | null; readonly order: number; readonly times: string }

/**
 * One door's segments: its complete windows that overlap or touch merged
 * into the spans it is open, sorted by start, the gaps between kept; a
 * window with no lock or no opening its own segment, saying which end is not
 * set (identical ones once). Each time prints through clockBeside with the
 * guests-in time of the window it comes from.
 */
function doorSegments(windows: readonly DoorWindow[], timeZone: string): DoorSegment[] {
  const at = (iso: string, guestsIn: string | null): string => clockBeside(iso, guestsIn, timeZone);
  const spans: { fromMs: number; toMs: number; fromAt: string; toAt: string }[] = [];
  const loose = new Map<string, DoorSegment>();
  for (const window of [...windows].sort((a, b) => windowStart(a) - windowStart(b))) {
    if (window.from !== null && window.to !== null) {
      const fromMs = msOf(window.from);
      const toMs = msOf(window.to);
      const last = spans.at(-1);
      if (last !== undefined && fromMs <= last.toMs) {
        if (toMs > last.toMs) { last.toMs = toMs; last.toAt = at(window.to, window.guestsIn); }
      } else {
        spans.push({ fromMs, toMs, fromAt: at(window.from, window.guestsIn), toAt: at(window.to, window.guestsIn) });
      }
      continue;
    }
    const fromMs = window.from === null ? null : msOf(window.from);
    const toMs = window.to === null ? null : msOf(window.to);
    const times = window.from !== null
      ? `opens ${at(window.from, window.guestsIn)} · locking not set`
      : `locks ${at(window.to ?? "", window.guestsIn)} · opening not set`;
    loose.set(`${String(fromMs)}/${String(toMs)}`, { fromMs, toMs, order: windowStart(window), times });
  }
  return [
    ...spans.map((span) => ({ fromMs: span.fromMs, toMs: span.toMs, order: span.fromMs, times: `${span.fromAt}–${span.toAt}` })),
    ...loose.values(),
  ].sort((a, b) => a.order - b.order || a.times.localeCompare(b.times, "en-GB"));
}

/**
 * The day's doors, from every printed sheet, doors matched without case and
 * named as first written: for each door, the spans it is open and any window
 * with one end not set (doorSegments). No booking is named: which event asked
 * for which time stays on each event's sheet. Doors in order of their
 * first time, then by name; a door's segments together, by start.
 */
export function doorBarsOf(day: HallkeeperDay): DoorBar[] {
  const windows = eventUses(day)
    .flatMap((event) => event.printed.flatMap((sheet) => doorWindowsOf(sheet)))
    .sort((a, b) => windowStart(a) - windowStart(b));
  const doors = new Map<string, { readonly door: string; readonly windows: DoorWindow[] }>();
  for (const window of windows) {
    const door = doors.get(window.key) ?? { door: window.label, windows: [] };
    door.windows.push(window);
    doors.set(window.key, door);
  }
  return [...doors.values()]
    .map(({ door, windows: own }) => ({ door, segments: doorSegments(own, day.venue.timeZone) }))
    .sort((a, b) => (a.segments[0]?.order ?? 0) - (b.segments[0]?.order ?? 0) || a.door.localeCompare(b.door, "en-GB"))
    .flatMap(({ door, segments }) => segments.map((segment) => ({
      door, times: segment.times, label: `${door} ${segment.times}`, fromMs: segment.fromMs, toMs: segment.toMs,
    })));
}

/** The team briefings, one milestone a time: "11:30 Team briefing". */
export function milestonesOf(day: HallkeeperDay): Milestone[] {
  const timeZone = day.venue.timeZone;
  const byTime = new Map<number, Milestone>();
  for (const event of eventUses(day)) {
    for (const sheet of event.printed) {
      const briefingAt = sheet.instructions?.protectedPremises?.briefingAt;
      if (briefingAt === undefined) continue;
      const atMs = msOf(briefingAt);
      if (!Number.isFinite(atMs) || byTime.has(atMs)) continue;
      const time = clockBeside(briefingAt, sheetTimes(sheet).guestsIn, timeZone);
      byTime.set(atMs, { atMs, time, label: `${time} Team briefing` });
    }
  }
  return [...byTime.values()].sort((a, b) => a.atMs - b.atMs);
}

// ----------------------------------------------------------------- board --

/** The minute of the hour on the venue's clock. */
function wallMinute(ms: number, timeZone: string): number {
  return Number(new Intl.DateTimeFormat("en-GB", { timeZone, minute: "2-digit" }).format(new Date(ms)));
}

/** The last whole hour on the venue's clock at or before `ms`. */
function floorHour(ms: number, timeZone: string): number {
  return ms - (ms % 60_000) - wallMinute(ms, timeZone) * 60_000;
}

function ceilHour(ms: number, timeZone: string): number {
  const floor = floorHour(ms, timeZone);
  return floor === ms ? ms : floor + HOUR_MS;
}

function hourLabel(ms: number, timeZone: string): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", hourCycle: "h23" }).format(new Date(ms));
}

/** A block before the board's range is known: its marks at their own times. */
interface Plan {
  readonly use: DayUse;
  readonly guestsInMs: number;
  readonly tone: BoardBlock["tone"];
  readonly labelParts: BoardBlock["labelParts"];
  readonly ready: { readonly atMs: number; readonly label: string } | null;
  readonly settingUp: { readonly fromMs: number; readonly toMs: number; readonly label: string } | null;
  readonly notes: readonly BoardNote[];
}

const KIND_TONE: Readonly<Record<DayUseKind, BoardBlock["tone"]>> = { ink: "event", hold: "hold", viewing: "viewing", internal_block: "house", work: "house" };

const KIND_WORD: Readonly<Partial<Record<DayUseKind, string>>> = { viewing: "Viewing", internal_block: "House block" };

/** "Viewing" or "House block", as the Day Board names the kind, unless the title already says it ("House block · deep clean"). */
function kindWord(booking: DayBooking): string | null {
  const word = KIND_WORD[booking.kind];
  if (word === undefined) return null;
  return booking.title.toLocaleLowerCase("en-GB").startsWith(word.toLocaleLowerCase("en-GB")) ? null : word;
}

/** A label's parts, its lead the words given joined, or null when there are none. */
function partsOf(lead: readonly (string | null)[], title: string, tail: string | null): BoardBlock["labelParts"] {
  const words = lead.filter((part): part is string => part !== null);
  return { lead: words.length === 0 ? null : words.join(" · "), title, tail };
}

/** The label, always made from its parts, so the two cannot differ. */
function labelOf(parts: BoardBlock["labelParts"]): string {
  return [parts.lead, parts.title, parts.tail].filter((part): part is string => part !== null).join(" · ");
}

/** A hold's standing, in the words the hold emails use. */
const standingOf = (booking: DayBooking): string | null => (booking.kind === "hold" ? provisionalStatus(booking.rank, booking.jointFlag) : null);

/** The words for a booking's sheets that cannot be read, said before its title. */
function unavailableWords(event: EventUse): string | null {
  if (event.unavailable.length === 0) return null;
  if (event.printed.length === 0) return SHEET_UNAVAILABLE;
  return `${String(event.unavailable.length)} of ${String(event.unavailable.length + event.printed.length)} sheets unavailable`;
}

function eventPlan(event: EventUse, timeZone: string): Plan {
  const { use, times } = event;
  const booking = use.booking;
  // A bar has room for the figure alone; one that is only the layout's says so, since no other number on the board is.
  const { source, count, words } = event.guests;
  const guests = count === null ? null : source === "layout" ? words.toLocaleLowerCase("en-GB") : guestFigures(count);
  const labelParts = partsOf([standingOf(booking), kindWord(booking), unavailableWords(event)], booking.title, guests);
  const notes: BoardNote[] = [];
  let ready: Plan["ready"] = null;
  let settingUp: Plan["settingUp"] = null;
  if (times !== null) {
    // With no layout linked, the room must be ready when guests come in.
    if (times.readyBy !== null) {
      const after = (times.readyBeforeGuestsMinutes ?? 0) < 0 ? `, ${readyByWords(times) ?? ""}` : "";
      ready = { atMs: msOf(times.readyBy), label: `Ready ${clockBeside(times.readyBy, times.guestsIn, timeZone)}${after}` };
    }
    if (times.setupFrom !== null && times.readyBy !== null && (times.setupMinutes ?? 0) > 0) {
      settingUp = { fromMs: msOf(times.setupFrom), toMs: msOf(times.readyBy), label: `Setting up from ${clockBeside(times.setupFrom, times.guestsIn, timeZone)}` };
    }
    if (event.lead === null) {
      notes.push({ text: NO_LAYOUT, tone: "quiet" });
    } else {
      if (stateOf(event).tone === "draft") notes.push({ text: DRAFT_SHEET, tone: "alert" });
      if (times.noTimeToSet) notes.push({ text: NO_TIME_TO_SET, tone: "alert" });
      if (times.setupFrom === null) notes.push({ text: NO_CHANGEOVER, tone: "alert" });
      if (event.guests.count === null) notes.push({ text: GUESTS_NOT_SET, tone: "quiet" });
    }
  }
  return { use, guestsInMs: msOf(event.guestsIn), tone: KIND_TONE[booking.kind], labelParts, ready, settingUp, notes };
}

/** A block with no event going ahead, one continuing from an earlier day, or work that no booking holds: its words, and no marks. */
function plainPlan(use: DayUse, day: HallkeeperDay): Plan {
  const booking = use.booking;
  if (use.work !== null) {
    const { name, provisional } = use.work;
    return { use, guestsInMs: msOf(booking.startsAt), tone: provisional ? "hold" : KIND_TONE.work, labelParts: partsOf([provisional ? "Provisional" : null, name], booking.title, null), ready: null, settingUp: null, notes: [] };
  }
  const lead = use.continues ? [`From ${beganOn(booking, day)}`] : [standingOf(booking), kindWord(booking)];
  return { use, guestsInMs: msOf(booking.startsAt), tone: use.continues ? "continuing" : KIND_TONE[booking.kind], labelParts: partsOf(lead, booking.title, null), ready: null, settingUp: null, notes: booking.eventNotGoingAhead ? [{ text: NO_LONGER_GOING_AHEAD, tone: "alert" }] : [] };
}

/**
 * The board's hours: whole hours from the earliest of today's block starts,
 * ready ticks and setup starts inside the venue day, door openings and
 * milestones, to the latest of today's block ends and door locks; clamped to
 * the venue day and at least six hours long, widened at the end first. A
 * booking begun earlier counts only by its end, when that is today. A
 * ready tick or setup start outside the day is clipped at the board's edge and
 * never widens it, nor does a door or a briefing wholly on another day; a
 * door's times are clamped to the day instead.
 */
function rangeOf(day: HallkeeperDay, plans: readonly Plan[], everyDoor: readonly DoorBar[], everyMilestone: readonly Milestone[]): Board["range"] {
  const { window } = day;
  const timeZone = day.venue.timeZone;
  const today = plans.filter((plan) => !plan.use.continues);
  const inDay = (ms: number): boolean => ms >= window.startMs && ms < window.endMs;
  const doors = everyDoor.filter((door) => (door.toMs ?? door.fromMs ?? 0) > window.startMs && (door.fromMs ?? door.toMs ?? 0) < window.endMs);
  const milestones = everyMilestone.filter((milestone) => inDay(milestone.atMs));
  const starts = [
    ...today.map((plan) => msOf(plan.use.booking.startsAt)),
    ...today.flatMap((plan) => (plan.ready === null || !inDay(plan.ready.atMs) ? [] : [plan.ready.atMs])),
    ...today.flatMap((plan) => (plan.settingUp === null || !inDay(plan.settingUp.fromMs) ? [] : [plan.settingUp.fromMs])),
    ...doors.flatMap((door) => (door.fromMs === null ? [] : [door.fromMs])),
    ...milestones.map((milestone) => milestone.atMs),
  ];
  const ends = [
    ...plans.map((plan) => msOf(plan.use.booking.endsAt)).filter((endMs, index) => plans[index]?.use.continues !== true || endMs < window.endMs),
    ...doors.flatMap((door) => (door.toMs === null ? [] : [door.toMs])),
  ];
  const least = MIN_BOARD_HOURS * HOUR_MS;
  let startMs = starts.length === 0 ? window.startMs : Math.max(window.startMs, floorHour(Math.min(...starts), timeZone));
  let endMs = ends.length === 0 ? startMs : Math.min(window.endMs, ceilHour(Math.max(...ends), timeZone));
  if (endMs - startMs < least) endMs = Math.min(window.endMs, startMs + least);
  if (endMs - startMs < least) startMs = Math.max(window.startMs, endMs - least);
  return { startMs, endMs };
}

function placed(plan: Plan, range: Board["range"], timeZone: string): BoardBlock {
  const booking = plan.use.booking;
  const startMs = msOf(booking.startsAt);
  const endMs = msOf(booking.endsAt);
  const clip = (ms: number): number => clampTo(ms, range.startMs, range.endMs);
  const band = plan.settingUp === null ? null : { ...plan.settingUp, fromMs: clip(plan.settingUp.fromMs), toMs: clip(plan.settingUp.toMs) };
  return {
    bookingId: booking.bookingId,
    startMs: clip(startMs),
    endMs: clip(endMs),
    barFromMs: clip(band === null ? startMs : Math.min(endMs, Math.max(startMs, Math.min(band.toMs, plan.guestsInMs)))),
    tone: plan.tone,
    label: labelOf(plan.labelParts),
    labelParts: plan.labelParts,
    ready: plan.ready === null ? null : { atMs: clip(plan.ready.atMs), label: plan.ready.label },
    settingUp: band === null || band.toMs <= band.fromMs ? null : band,
    // A booking that runs past the board is drawn to its edge and says when it ends.
    notes: endMs > range.endMs
      ? [...plan.notes, { text: `until ${paperDay(booking.endsAt, timeZone, range.startMs)} ${clock(booking.endsAt, timeZone)}`, tone: "quiet" }]
      : plan.notes,
  };
}

/** The board of rooms against time: one row per room in use, in the venue's order, each block in the first lane it does not overlap. */
export function boardOf(day: HallkeeperDay): Board {
  const timeZone = day.venue.timeZone;
  const events = new Map(eventUses(day).map((event) => [event.use.booking.bookingId, event]));
  const plans = sortDayUses(day.uses).map((use) => {
    const event = events.get(use.booking.bookingId);
    return event === undefined ? plainPlan(use, day) : eventPlan(event, timeZone);
  });
  const range = rangeOf(day, plans, doorBarsOf(day), milestonesOf(day));
  const ticks: { atMs: number; label: string }[] = [];
  for (let atMs = range.startMs; atMs <= range.endMs; atMs += HOUR_MS) ticks.push({ atMs, label: hourLabel(atMs, timeZone) });
  const rows = new Map<string, { room: DayBooking["room"]; lanes: BoardBlock[][] }>();
  for (const plan of plans) {
    const block = placed(plan, range, timeZone);
    const room = plan.use.booking.room;
    const row = rows.get(room.id) ?? { room, lanes: [] };
    const lane = row.lanes.find((blocks) => blocks.every((other) => block.startMs >= other.endMs || other.startMs >= block.endMs));
    if (lane === undefined) row.lanes.push([block]);
    else lane.push(block);
    rows.set(room.id, row);
  }
  return {
    range,
    ticks,
    rows: [...rows.values()].sort((a, b) => a.room.sortOrder - b.room.sortOrder || a.room.name.localeCompare(b.room.name, "en-GB")),
  };
}

// ----------------------------------------------------------------- cards --

function factNamed(sheet: HallkeeperSheetV2, label: string): Fact {
  const found = factsOf(sheet).find((fact) => fact.label === label);
  if (found === undefined) throw new Error(`The sheet's header has no ${label} fact`);
  return found;
}

/** "6 × 6ft Trestle Table" when the name starts with a digit, else "120 Chiavari Wedding Chair". */
function storeItem(item: { readonly name: string; readonly qty: number }): string {
  return /^\d/u.test(item.name) ? `${String(item.qty)} × ${item.name}` : `${String(item.qty)} ${item.name}`;
}

/** The first of each group (tables, chairs, then the rest) before any group's second: a room's chairs never hide behind its fourth kind of table. */
function storeLines(sheet: HallkeeperSheetV2): string[] {
  const groups = sheetStoreList(sheet).map((group) => group.items);
  const items = [...groups.flatMap((group) => group.slice(0, 1)), ...groups.flatMap((group) => group.slice(1))];
  if (items.length === 0) return [NOTHING_PLACED];
  const shown = items.slice(0, STORE_SHOWN).map(storeItem);
  return items.length > STORE_SHOWN ? [...shown, `and ${plural(items.length - STORE_SHOWN, "other kind")} on its sheet`] : shown;
}

/** Ready by when no sheet prints: guests in when no layout is linked; a dash, named, when the approved sheet cannot be read. */
function readyWithoutSheet(event: EventUse, timeZone: string): Fact {
  const { guestsIn } = event;
  if (event.unavailable.length > 0) return { label: "Ready by", value: "—", caption: SHEET_UNAVAILABLE, tone: "alert" };
  return {
    label: "Ready by",
    value: clock(guestsIn, timeZone),
    caption: readyByWords(sheetIntervals({ setupFrom: null, readyBy: guestsIn, guestsIn })) ?? "",
    tone: "accent",
  };
}

function setupLine(times: SheetTimes, timeZone: string): NonNullable<DayCard["setupFrom"]> {
  if (times.setupFrom === null) return { text: NO_CHANGEOVER, tone: "alert" };
  const words = setupFromWords(times);
  const from = `Setup from ${clockBeside(times.setupFrom, times.guestsIn, timeZone)}`;
  return { text: words === null ? from : `${from} · ${words}`, tone: times.noTimeToSet ? "alert" : "plain" };
}

function cardLines(event: EventUse): DayCardLine[] {
  const lines: DayCardLine[] = [];
  if (event.printed.length >= 2) {
    lines.push({ text: `${String(event.printed.length)} layouts are linked for this room. Each sheet follows; check which with the duty manager.`, tone: "alert" });
  }
  for (const sheet of event.printed) {
    lines.push(sheet.approval === null
      ? { text: DRAFT, tone: "draft" }
      : { text: `Approved by ${sheet.approval.approverName} · v${String(sheet.approval.version)}`, tone: "approved" });
    const changes = sheet.lineChanges?.made.length ?? 0;
    if (changes > 0) lines.push({ text: `With ${changesWords(changes)} since. What to fetch is as approved.`, tone: "alert" });
    // One sheet under the event's own name needs no pointing to.
    if (event.printed.length >= 2 || sheet.config.name !== event.use.booking.title) lines.push({ text: `Its sheet: ${sheet.config.name}`, tone: "quiet" });
  }
  for (const name of event.unavailable) {
    lines.push({ text: `${name}: the approved sheet is unavailable. Contact venue staff before using a replacement.`, tone: "alert" });
  }
  if (event.printed.length === 0 && event.unavailable.length === 0) {
    lines.push({ text: `No setup sheet: no layout is linked to this event for ${event.use.booking.room.name}.`, tone: "alert" });
  }
  return lines;
}

/**
 * A card's state, the first that holds: no sheet prints (no layout linked, or
 * its sheet unavailable); some of its sheets unavailable; two or more layouts
 * print; its sheet not approved; its sheet approved, with its number where the
 * room is set for another. It stands under the head "Sheet", so it says no more
 * than what is so of the sheet: a wide state would take the room that the
 * events' names need.
 */
function stateOf(event: EventUse): DayCard["state"] {
  if (event.printed.length === 0) return { text: event.unavailable.length > 0 ? "Unavailable" : "No layout", tone: "alert" };
  if (event.unavailable.length > 0) return { text: `${String(event.unavailable.length)} missing`, tone: "alert" };
  if (event.printed.length >= 2) return { text: `${String(event.printed.length)} layouts`, tone: "alert" };
  if ((event.lead?.approval ?? null) === null) return { text: DRAFT_SHEET, tone: "draft" };
  const [another] = event.drawnForAnother;
  return another === undefined ? { text: "Approved", tone: "approved" } : { text: `Approved with ${another.count}`, tone: "alert" };
}

/** Whose number a card gives, over its layout's or layouts': "largest of 2 layouts" where theirs differ and nobody has given the event's own. */
function guestsFigure({ guests, printed }: EventUse): DayCard["guests"] {
  const drawn = new Set(printed.map((sheet) => sheet.config.guestCount));
  return guests.source === "layout" && drawn.size > 1 ? { ...guests.figure, caption: `largest of ${String(printed.length)} layouts` } : guests.figure;
}

/** What a card says of a layout approved with another number (guestsOnSheet): named where the booking has more than one. */
function approvedWithOf({ drawnForAnother, printed }: EventUse): string | null {
  if (drawnForAnother.length === 0) return null;
  const words = printed.length < 2
    ? drawnForAnother.map((layout) => layout.words)
    : drawnForAnother.map(({ name, count }) => `The layout ${name} was approved with ${count}.`);
  return [...words, SET_WHAT_IS_DRAWN].join(" ");
}

function cardOf(event: EventUse, { venue: { timeZone }, printedAt }: Pick<HallkeeperDay, "venue" | "printedAt">): DayCard {
  const { lead, times } = event;
  const booking = event.use.booking;
  const readyMinutes = new Set(event.printed.map((sheet) => {
    const readyBy = sheetTimes(sheet).readyBy;
    return readyBy === null ? null : minuteOf(msOf(readyBy));
  }));
  return {
    bookingId: booking.bookingId,
    room: booking.room.name,
    title: booking.title,
    standing: standingOf(booking),
    readyBy: lead === null ? readyWithoutSheet(event, timeZone) : factNamed(lead, "Ready by"),
    guestsIn: lead === null
      ? { label: "Guests in", value: clock(event.guestsIn, timeZone), caption: `${paperDay(event.guestsIn, timeZone, printedAt)} · ${venueZoneLabel(timeZone)}`, tone: "plain" }
      : factNamed(lead, "Guests in"),
    endsAt: booking.endsAt,
    readyByOf: readyMinutes.size > 1 ? `earliest of ${String(event.printed.length)} layouts` : null,
    // A missing changeover time is the sheet's to say; with no layout linked, only a known Setup from is.
    setupFrom: times === null || (lead === null && times.setupFrom === null) ? null : setupLine(times, timeZone),
    setupFromAt: times?.setupFrom ?? null,
    guests: guestsFigure(event),
    guestsSaid: event.guests,
    approvedWith: approvedWithOf(event),
    layout: lead !== null ? layoutWords(lead.config.layoutStyle) : event.unavailable.length > 0 ? SHEET_UNAVAILABLE : NO_LAYOUT,
    store: lead === null ? [] : storeLines(lead),
    lines: cardLines(event),
    state: stateOf(event),
  };
}

/** One card per event booking, in the day's order, titled by the booking. */
export function cardsOf(day: HallkeeperDay): DayCard[] {
  return eventUses(day).map((event) => cardOf(event, day));
}

// ------------------------------------------------------- care and people --

/** Events going ahead that began on an earlier day and hold their rooms still: their sheets are that day's, so what they ask is not on this cover. */
export function beganEarlier(day: HallkeeperDay): DayUse[] {
  return sortDayUses(day.uses).filter(({ continues, booking }) => continues && booking.eventId !== null && !booking.eventNotGoingAhead);
}

/**
 * The events a list has nothing from, by why: nothing was entered on the
 * sheet, there is no sheet, or a sheet cannot be read (said even when another
 * of its sheets gave something, since what the missing one held is unknown);
 * then those whose sheets are an earlier day's, by that day. `none` is said
 * where no event of the day gave anything.
 */
function gapsOf(day: HallkeeperDay, nothing: string, given: (sheet: HallkeeperSheetV2) => boolean, none = NOT_ENTERED): DayGap[] {
  const events = eventUses(day);
  const unread = events.filter((event) => event.unavailable.length > 0);
  const without = events.filter((event) => event.unavailable.length === 0 && event.printed.length === 0);
  const silent = events.filter((event) => event.unavailable.length === 0 && event.printed.length > 0 && !event.printed.some(given));
  const gap = (words: string, tone: DayGap["tone"], from: readonly EventUse[]): DayGap[] =>
    (from.length === 0 ? [] : [{ text: `${words} ${from.map((event) => prefixAmong(events, event.use, day.venue.timeZone)).join(", ")}`, tone }]);
  const earlier = new Map<string, Set<string>>();
  for (const { booking } of beganEarlier(day)) {
    const began = beganOn(booking, day);
    earlier.set(began, (earlier.get(began) ?? new Set<string>()).add(booking.room.name));
  }
  const elsewhere = [...earlier].map(([began, rooms]): DayGap => ({ text: `See the sheets of ${began} for ${[...rooms].join(", ")}`, tone: "quiet" }));
  if (events.length === 0) return elsewhere;
  if (silent.length === events.length) return [{ text: none, tone: "quiet" }, ...elsewhere];
  return [...gap(`${SHEET_UNAVAILABLE} for`, "alert", unread), ...gap("No setup sheet for", "quiet", without), ...gap(`${nothing} for`, "quiet", silent), ...elsewhere];
}

/**
 * What a sheet asks to keep in view: each allergy note, the meals made for
 * allergens, then its access needs on one line, so that a wheelchair space
 * and the large print never dilute a severe allergy.
 */
function careOf(sheet: HallkeeperSheetV2): Omit<DayCareLine, "prefix">[] {
  const { allergies, access, counts } = careFacts(sheet);
  const needs = access.map((line) => (line.place === null ? line.words : `${line.place}: ${line.words}`).replace(/\.$/u, ""));
  return [
    ...allergies.map((line) => ({ ...line, kind: "allergy" as const })),
    ...(counts === null ? [] : [{ place: null, words: counts, kind: "allergy" as const }]),
    ...(needs.length === 0 ? [] : [{ place: null, words: needs.join(" · "), kind: "access" as const }]),
  ];
}

/**
 * Also every event with notes on its sheet, whether or not it names a need: a
 * note can be one, none of them is on this cover, and a list of some would
 * pass over the others.
 */
export function careGapsOf(day: HallkeeperDay): DayGap[] {
  const events = eventUses(day);
  const noted = events.filter(({ printed }) => printed.some(sheetHasNotes));
  const where = noted.length > 1 && noted.length === events.length ? NOTES_ON_ALL
    : `Read the notes on the setup sheet for ${noted.map((event) => prefixAmong(events, event.use, day.venue.timeZone)).join(", ")}`;
  return [...gapsOf(day, NO_NEED_ENTERED, (sheet) => careOf(sheet).length > 0, NO_NEED_ENTERED), ...(noted.length === 0 ? [] : [{ text: where, tone: "quiet" as const }])];
}
export const callGapsOf = (day: HallkeeperDay): DayGap[] => gapsOf(day, "No contact entered", (sheet) => contactOf(sheet) !== null);
export const onDutyGapsOf = (day: HallkeeperDay): DayGap[] => gapsOf(day, "Nobody entered", (sheet) => careFacts(sheet).onDuty !== null);

type SheetCareLine = Omit<DayCareLine, "prefix">;

/**
 * A sheet's care lines in the groups that must stay whole: a place and what
 * follows it ("Table 9: sesame allergy." "Carries an EpiPen."), the allergen
 * meals, the access needs. The same words after two tables are two facts.
 */
function careGroupsOf(sheet: HallkeeperSheetV2): SheetCareLine[][] {
  const { counts } = careFacts(sheet);
  const groups: SheetCareLine[][] = [];
  for (const line of careOf(sheet)) {
    const last = groups.at(-1);
    if (last === undefined || line.place !== null || line.kind !== "allergy" || line.words === counts) groups.push([line]);
    else last.push(line);
  }
  return groups;
}

/** Keep in view for the whole day: the allergies of every event, then the access needs, each prefixed by where it applies; what an event's second layout says again is said once. */
export function careLinesOf(day: HallkeeperDay): DayCareLine[] {
  const events = eventUses(day);
  const seen = new Set<string>();
  const lines: DayCareLine[] = [];
  for (const event of events) {
    const prefix = prefixAmong(events, event.use, day.venue.timeZone);
    for (const sheet of event.printed) {
      for (const group of careGroupsOf(sheet)) {
        const key = JSON.stringify([prefix, group]);
        if (seen.has(key)) continue;
        seen.add(key);
        lines.push(...group.map((line) => ({ prefix, ...line })));
      }
    }
  }
  return [...lines.filter((line) => line.kind === "allergy"), ...lines.filter((line) => line.kind === "access")];
}

type Person = Pick<DayPersonLine, "text" | "phone">;

/** A name or a number typed over two lines, as the one line it is set on. */
const onOneLine = (words: string): string => words.replace(/\s+/gu, " ").trim();

/**
 * Lines naming people, the same person (words and phone) merged, each saying
 * where it comes from when the day has two or more event bookings: one
 * event in two rooms with different people says which room each covers.
 */
function personLines(day: HallkeeperDay, read: (sheet: HallkeeperSheetV2) => Person | null): DayPersonLine[] {
  const events = eventUses(day);
  const named = events.length >= 2;
  const people = new Map<string, { person: Person; prefixes: string[] }>();
  for (const event of events) {
    const prefix = prefixAmong(events, event.use, day.venue.timeZone);
    for (const sheet of event.printed) {
      const person = read(sheet);
      if (person === null) continue;
      const key = JSON.stringify([person.text, person.phone]);
      const entry = people.get(key) ?? { person, prefixes: [] };
      if (!entry.prefixes.includes(prefix)) entry.prefixes.push(prefix);
      people.set(key, entry);
    }
  }
  return [...people.values()].map(({ person, prefixes }) => ({ prefix: named ? prefixes.join(", ") : null, ...person }));
}

function contactOf(sheet: HallkeeperSheetV2): Person | null {
  const contact = careFacts(sheet).contact;
  if (contact === null) return null;
  const text = [contact.name, contact.role].map(onOneLine).filter((part) => part.length > 0).join(" · ");
  const phone = onOneLine(contact.phone);
  return text.length === 0 && phone.length === 0 ? null : { text, phone: phone.length === 0 ? null : phone };
}

/** Call on the day: each sheet's day-of contact, "Name · Role", with the phone apart. */
export const callLinesOf = (day: HallkeeperDay): DayPersonLine[] => personLines(day, contactOf);

/** On duty: each sheet's Martyn's Law lead, "Name · Role". No phone is stored for a duty lead. */
export function onDutyLinesOf(day: HallkeeperDay): DayPersonLine[] {
  return personLines(day, (sheet) => {
    const onDuty = careFacts(sheet).onDuty;
    return onDuty === null ? null : { text: onOneLine(onDuty), phone: null };
  });
}

/** What follows the cover: every printed sheet, in the day's order, a booking's layouts by name. */
export function sheetsInOrder(day: HallkeeperDay): readonly { readonly use: DayUse; readonly sheet: HallkeeperSheetV2 }[] {
  return eventUses(day).flatMap((event) => event.printed.map((sheet) => ({ use: event.use, sheet })));
}
