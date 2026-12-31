import { VENUE_TIME_ZONE, venueTimeZone } from "../../../lib/venue-zone.js";

// ---------------------------------------------------------------------------
// Board time math (T-493; Canon §2.10/§8).
//
// Pure functions mapping venue-local wall-clock windows onto UTC instants.
// All arithmetic runs on epoch milliseconds; wall-clock reads go through Intl
// with an explicit time zone, so Europe/London DST transitions produce
// honest 23/25-hour days instead of silent drift.
//
// Without a zone each function reads by the clock of the venue whose staff is
// signed in (lib/venue-zone.ts); a page about another venue names its zone.
// ---------------------------------------------------------------------------

export { VENUE_TIME_ZONE };

/** The board's three zooms. The month board was retired in T-619: it was
 *  never in the toolbar, reachable only by `?view=month` or an undocumented
 *  `m` key, and at 3px an hour it drew a smear. `?view=month` is resolved to
 *  "week" at the page boundary, so old deep links still land. */
export type BoardView = "day" | "week" | "2w";

export interface BoardRange {
  readonly view: BoardView;
  readonly fromMs: number;
  readonly toMs: number;
}

export interface DayColumn {
  readonly startMs: number;
  readonly endMs: number;
  readonly label: string;
  readonly isWeekend: boolean;
}

export interface HourTick {
  readonly ms: number;
  readonly label: string;
}

const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;

interface WallParts {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly hour: number;
  readonly minute: number;
  readonly second: number;
  readonly weekday: string;
}

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function partsFormatter(timeZone: string): Intl.DateTimeFormat {
  let formatter = formatterCache.get(timeZone);
  if (formatter === undefined) {
    formatter = new Intl.DateTimeFormat("en-GB", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
      weekday: "short",
    });
    formatterCache.set(timeZone, formatter);
  }
  return formatter;
}

function wallParts(ms: number, timeZone: string): WallParts {
  const parts = partsFormatter(timeZone).formatToParts(new Date(ms));
  const read = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((part) => part.type === type)?.value ?? "0";
  return {
    year: Number(read("year")),
    month: Number(read("month")),
    day: Number(read("day")),
    hour: Number(read("hour")),
    minute: Number(read("minute")),
    second: Number(read("second")),
    weekday: read("weekday"),
  };
}

function zoneOffsetMs(ms: number, timeZone: string): number {
  const wall = wallParts(ms, timeZone);
  const wallAsUtc = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute, wall.second);
  return wallAsUtc - ms;
}

/** The instant at which the given wall-clock time occurs in the zone.
 *  Converges in two steps. DST-fold times resolve deterministically (in
 *  London to the second of the two, in New York to the first). A time the clocks jump over in spring does not occur: it comes
 *  back as a real instant an hour or so on, so a form that saves what was
 *  typed asks readWallInput first. */
function instantForWall(
  year: number,
  month: number,
  day: number,
  timeZone: string,
  hour = 0,
  minute = 0,
): number {
  const wallAsUtc = Date.UTC(year, month - 1, day, hour, minute);
  const firstGuess = wallAsUtc - zoneOffsetMs(wallAsUtc, timeZone);
  return wallAsUtc - zoneOffsetMs(firstGuess, timeZone);
}

const WALL_INPUT_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;

/** Parse a `datetime-local` value as venue wall time → instant ms.
 *  Returns null for malformed input. A time that does not occur comes back
 *  as a nearby one that does (readWallInput tells the two apart). */
export function wallInputToMs(input: string, timeZone: string = venueTimeZone()): number | null {
  const match = WALL_INPUT_PATTERN.exec(input);
  if (match === null) return null;
  const [, year, month, day, hour, minute] = match;
  return instantForWall(
    Number(year),
    Number(month),
    Number(day),
    timeZone,
    Number(hour),
    Number(minute),
  );
}

/** What a typed `datetime-local` value is on the venue's clock. */
export type WallReading =
  | { readonly kind: "instant"; readonly ms: number }
  /** A real day, at a time its clocks jump over as they go forward: 01:30 on
   *  the last Sunday of March in Glasgow. */
  | { readonly kind: "skipped" }
  /** Not a date and time at all: malformed, 31 February, 25:00. */
  | { readonly kind: "unreadable" };

/** Read a typed time, telling one the venue's clocks skip from one that
 *  happens. What is saved is what was typed, or nothing is: the hour the
 *  clocks skip was booked an hour later than the field said. */
export function readWallInput(input: string, timeZone: string = venueTimeZone()): WallReading {
  const match = WALL_INPUT_PATTERN.exec(input);
  // A year still being typed reads as 0002, 0020, 0202: no date yet.
  if (match === null || input.startsWith("0")) return { kind: "unreadable" };
  // A day or an hour that rolls over into the next is no date and time.
  const onCalendar = new Date(Date.UTC(
    Number(match[1]), Number(match[2]) - 1, Number(match[3]), Number(match[4]), Number(match[5]),
  ));
  if (onCalendar.toISOString().slice(0, 16) !== input) return { kind: "unreadable" };
  const ms = wallInputToMs(input, timeZone);
  if (ms === null) return { kind: "unreadable" };
  return msToWallInput(ms, timeZone) === input ? { kind: "instant", ms } : { kind: "skipped" };
}

/** The instant a typed time is, or null when it is not one. */
export function wallInstant(input: string, timeZone: string = venueTimeZone()): number | null {
  const read = readWallInput(input, timeZone);
  return read.kind === "instant" ? read.ms : null;
}

/** Render an instant as a `datetime-local` value in venue wall time. */
export function msToWallInput(ms: number, timeZone: string = venueTimeZone()): string {
  const wall = wallParts(ms, timeZone);
  const pad = (value: number): string => String(value).padStart(2, "0");
  return `${String(wall.year)}-${pad(wall.month)}-${pad(wall.day)}T${pad(wall.hour)}:${pad(wall.minute)}`;
}

function localMidnight(ms: number, timeZone: string): number {
  const wall = wallParts(ms, timeZone);
  return instantForWall(wall.year, wall.month, wall.day, timeZone);
}

function nextLocalMidnight(midnightMs: number, timeZone: string): number {
  // A local day is 23–25 hours; +26h always lands inside the following day.
  return localMidnight(midnightMs + 26 * HOUR_MS, timeZone);
}

function previousLocalMidnight(midnightMs: number, timeZone: string): number {
  return localMidnight(midnightMs - 12 * HOUR_MS, timeZone);
}

function mondayOf(anchorMs: number, timeZone: string): number {
  let monday = localMidnight(anchorMs, timeZone);
  for (let i = 0; i < 6 && wallParts(monday, timeZone).weekday !== "Mon"; i += 1) {
    monday = previousLocalMidnight(monday, timeZone);
  }
  return monday;
}

function addLocalDays(midnightMs: number, days: number, timeZone: string): number {
  let ms = midnightMs;
  for (let i = 0; i < days; i += 1) ms = nextLocalMidnight(ms, timeZone);
  return ms;
}

/** The local days a time crosses, with one more each side: what is read to
 *  say who already holds a room then. */
export function daysAround(
  startMs: number,
  endMs: number,
  timeZone: string = venueTimeZone(),
): { readonly fromMs: number; readonly toMs: number } {
  return {
    fromMs: previousLocalMidnight(localMidnight(startMs, timeZone), timeZone),
    toMs: addLocalDays(localMidnight(endMs, timeZone), 2, timeZone),
  };
}

// Exhaustive by construction: an unhandled view is a compile error, never a
// silent fallback to some other board.
/** Noon of a calendar day ("2026-11-14") on the venue's clock: the moment that a range of the day is asked for by. Noon by
 *  another clock can be the day before or the day after. NaN for what names no day. */
export function noonOf(day: string, timeZone: string = venueTimeZone()): number {
  return wallInstant(`${day}T12:00`, timeZone) ?? Number.NaN;
}

export function boardRange(
  anchorMs: number,
  view: BoardView,
  timeZone: string = venueTimeZone(),
): BoardRange {
  switch (view) {
    case "day": {
      const fromMs = localMidnight(anchorMs, timeZone);
      return { view, fromMs, toMs: nextLocalMidnight(fromMs, timeZone) };
    }
    case "week": {
      const monday = mondayOf(anchorMs, timeZone);
      return { view, fromMs: monday, toMs: addLocalDays(monday, 7, timeZone) };
    }
    case "2w": {
      const monday = mondayOf(anchorMs, timeZone);
      return { view, fromMs: monday, toMs: addLocalDays(monday, 14, timeZone) };
    }
    default: {
      const exhausted: never = view;
      throw new Error(`Unhandled board view: ${String(exhausted)}`);
    }
  }
}

export function shiftRange(
  range: BoardRange,
  direction: 1 | -1,
  timeZone: string = venueTimeZone(),
): BoardRange {
  // Forward: the first minute after the range. Back: midday a whole range
  // earlier. A minute before the range landed in its previous WEEK, so a
  // fortnight went back seven days while it went forward fourteen. Midday
  // keeps a daylight-saving hour from tipping it into another day.
  const anchor = direction === 1
    ? range.toMs + MINUTE_MS
    : range.fromMs - (range.toMs - range.fromMs) + 12 * HOUR_MS;
  return boardRange(anchor, range.view, timeZone);
}

/** Snap to the nearest absolute step. London's offsets are whole hours, so
 *  epoch-relative rounding equals wall-clock quarter alignment. */
export function snapMs(ms: number, stepMinutes: number): number {
  const step = stepMinutes * MINUTE_MS;
  return Math.round(ms / step) * step;
}

export function msToX(ms: number, range: BoardRange, pxPerHour: number): number {
  return ((ms - range.fromMs) / HOUR_MS) * pxPerHour;
}

export function widthPx(startMs: number, endMs: number, pxPerHour: number): number {
  return ((endMs - startMs) / HOUR_MS) * pxPerHour;
}

const displayFormatterCache = new Map<string, Intl.DateTimeFormat>();

function cachedFormatter(key: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  let formatter = displayFormatterCache.get(key);
  if (formatter === undefined) {
    formatter = new Intl.DateTimeFormat("en-GB", options);
    displayFormatterCache.set(key, formatter);
  }
  return formatter;
}

export function formatWallTime(ms: number, timeZone: string = venueTimeZone()): string {
  return cachedFormatter(`time:${timeZone}`, {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(ms));
}

export function formatWallDay(ms: number, timeZone: string = venueTimeZone()): string {
  return cachedFormatter(`day:${timeZone}`, {
    timeZone,
    weekday: "short",
    day: "numeric",
    month: "short",
  }).format(new Date(ms));
}

/** "14 Nov". */
export function formatShortDay(ms: number, timeZone: string = venueTimeZone()): string {
  return cachedFormatter(`short:${timeZone}`, { timeZone, day: "numeric", month: "short" }).format(new Date(ms));
}

/** What the venue's clock is called at that moment ("GMT", "BST"), for a booking the clocks change under. */
export function offsetName(ms: number, timeZone: string = venueTimeZone()): string {
  return cachedFormatter(`offset:${timeZone}`, { timeZone, timeZoneName: "short" })
    .formatToParts(new Date(ms)).find((part) => part.type === "timeZoneName")?.value ?? "";
}

/** The house inline date: "Sat 14 Nov", with the year only when it is not
 *  the year of `nowMs` ("Sat 20 Mar 2027"). Built from parts because ICU's
 *  en-GB pattern puts a comma after the weekday once a year is present. */
export function formatInlineDay(ms: number, nowMs: number, timeZone: string = venueTimeZone()): string {
  const parts = cachedFormatter(`inline:${timeZone}`, {
    timeZone,
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  }).formatToParts(new Date(ms));
  const part = (type: Intl.DateTimeFormatPartTypes): string => parts.find((entry) => entry.type === type)?.value ?? "";
  const sameYear = wallParts(ms, timeZone).year === wallParts(nowMs, timeZone).year;
  const day = `${part("weekday")} ${part("day")} ${part("month")}`;
  return sameYear ? day : `${day} ${part("year")}`;
}

function formatWallDayFull(ms: number, timeZone: string): string {
  return cachedFormatter(`dayfull:${timeZone}`, {
    timeZone,
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(new Date(ms));
}

export function dayColumns(
  range: BoardRange,
  timeZone: string = venueTimeZone(),
): readonly DayColumn[] {
  const columns: DayColumn[] = [];
  let cursor = range.fromMs;
  while (cursor < range.toMs) {
    const end = Math.min(nextLocalMidnight(cursor, timeZone), range.toMs);
    const weekday = wallParts(cursor, timeZone).weekday;
    columns.push({
      startMs: cursor,
      endMs: end,
      label: formatWallDay(cursor, timeZone),
      isWeekend: weekday === "Sat" || weekday === "Sun",
    });
    cursor = end;
  }
  return columns;
}

export function hourTicks(
  range: BoardRange,
  timeZone: string = venueTimeZone(),
): readonly HourTick[] {
  const ticks: HourTick[] = [];
  for (let ms = range.fromMs; ms < range.toMs; ms += HOUR_MS) {
    ticks.push({ ms, label: formatWallTime(ms, timeZone) });
  }
  return ticks;
}

export function rangeTitle(range: BoardRange, timeZone: string = venueTimeZone()): string {
  switch (range.view) {
    case "day":
      return formatWallDayFull(range.fromMs, timeZone);
    case "week":
      return `Week of ${formatWallDayFull(range.fromMs, timeZone)}`;
    case "2w":
      return `Fortnight of ${formatWallDayFull(range.fromMs, timeZone)}`;
    default: {
      const exhausted: never = range.view;
      throw new Error(`Unhandled board view: ${String(exhausted)}`);
    }
  }
}
