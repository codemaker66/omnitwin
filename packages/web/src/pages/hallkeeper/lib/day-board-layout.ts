import type { BoardRange } from "../../diary/lib/board-time.js";
import { venueTimeZone } from "../../../lib/venue-zone.js";
import { formatWallTime, msToWallInput, wallInputToMs } from "../../diary/lib/board-time.js";
import { runsForDays, type DayBoardLane, type DayBoardSlot } from "./day-board-state.js";

// ---------------------------------------------------------------------------
// The board's geometry (goal 19 S3, D7): one ruler across the day, a NOW
// plaque on it, slabs placed by time with their setup, live and clear-down
// segments, and dimensioned gaps between them. Every position is a fraction
// of the visible window (0 at its left edge, 1 at its right), so the same
// arithmetic lays out the wall, the office and the phone, and a test can
// check it without a DOM. Nothing here reads a clock or a time zone it was
// not given.
// ---------------------------------------------------------------------------

const HOUR_MS = 3_600_000;
const MIN_MS = 60_000;

export interface BoardWindow {
  readonly fromMs: number;
  readonly toMs: number;
}

/** A tick on the ruler: where, and what it says. Major ticks carry a label. */
export interface RulerTick {
  readonly ms: number;
  readonly x: number;
  readonly label: string;
  readonly major: boolean;
}

export interface Span {
  readonly left: number;
  readonly width: number;
}

export interface SlabGeometry {
  readonly slab: Span;
  readonly setup: Span;
  readonly live: Span;
  readonly clearDown: Span;
}

/** The day's default working window, venue wall time. */
export const WINDOW_OPENS_HOUR = 7;
export const WINDOW_CLOSES_HOUR = 23;
/** Breathing room either side of the earliest setup and the latest clear-down. */
const WINDOW_PADDING_MS = 30 * MIN_MS;

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

/** The instant of a wall-clock hour on the range's day. */
function wallHour(range: BoardRange, hour: number, timeZone: string): number {
  const date = msToWallInput(range.fromMs + 12 * HOUR_MS, timeZone).slice(0, 10);
  const ms = wallInputToMs(`${date}T${String(Math.min(23, hour)).padStart(2, "0")}:00`, timeZone);
  return ms ?? range.fromMs + hour * HOUR_MS;
}

/**
 * The visible window: the venue's working day (07:00 to 23:00), widened to
 * hold each slot's setup and clear-down with half an hour either side, and
 * the present moment while the day is on screen, all clamped to the day.
 *
 * A booking that runs for days (an exhibition in its third day) widens it
 * only by its own moments that fall on the day: its doors on the first day,
 * its end on the last. Otherwise its earlier days would drag the window to
 * the small hours and leave them empty on every room.
 */
export function boardWindow(
  range: BoardRange,
  lanes: readonly DayBoardLane[],
  nowMs: number,
  timeZone: string = venueTimeZone(),
): BoardWindow {
  let fromMs = wallHour(range, WINDOW_OPENS_HOUR, timeZone);
  let toMs = wallHour(range, WINDOW_CLOSES_HOUR, timeZone);
  for (const lane of lanes) {
    for (const slot of lane.slots) {
      const { setupStartsAtMs, doorsAtMs, endsAtMs, clearDownEndsAtMs } = slot.segments;
      const forDays = runsForDays(doorsAtMs, endsAtMs);
      const onTheDay = (ms: number): boolean => ms >= range.fromMs && ms <= range.toMs;
      if (!forDays || onTheDay(setupStartsAtMs)) fromMs = Math.min(fromMs, setupStartsAtMs - WINDOW_PADDING_MS);
      if (!forDays || onTheDay(clearDownEndsAtMs)) toMs = Math.max(toMs, clearDownEndsAtMs + WINDOW_PADDING_MS);
    }
  }
  if (nowMs > range.fromMs && nowMs < range.toMs) {
    fromMs = Math.min(fromMs, nowMs - WINDOW_PADDING_MS);
    toMs = Math.max(toMs, nowMs + WINDOW_PADDING_MS);
  }
  fromMs = Math.max(range.fromMs, fromMs);
  toMs = Math.min(range.toMs, toMs);
  if (toMs - fromMs < 2 * HOUR_MS) toMs = Math.min(range.toMs, fromMs + 2 * HOUR_MS);
  return { fromMs, toMs };
}

/** Where an instant sits in the window, 0 to 1, clamped. */
export function fraction(ms: number, window: BoardWindow): number {
  const span = window.toMs - window.fromMs;
  if (span <= 0) return 0;
  return clamp01((ms - window.fromMs) / span);
}

/** A span between two instants, clamped to the window; empty spans are 0 wide. */
export function span(fromMs: number, toMs: number, window: BoardWindow): Span {
  const left = fraction(fromMs, window);
  const right = fraction(Math.max(fromMs, toMs), window);
  return { left, width: Math.max(0, right - left) };
}

/**
 * Hour ticks across the window. On a wide board every hour is labelled; on a
 * narrower one every second, third or fourth hour, so labels never collide.
 * The first tick is the first whole hour at or after the window opens.
 */
export function rulerTicks(
  window: BoardWindow,
  timeZone: string = venueTimeZone(),
  labelEvery: 1 | 2 | 3 | 4 = 1,
): readonly RulerTick[] {
  const ticks: RulerTick[] = [];
  const first = Math.ceil(window.fromMs / HOUR_MS) * HOUR_MS;
  for (let ms = first; ms <= window.toMs; ms += HOUR_MS) {
    const hour = Math.round((ms - first) / HOUR_MS);
    const major = hour % labelEvery === 0;
    ticks.push({ ms, x: fraction(ms, window), label: major ? formatWallTime(ms, timeZone) : "", major });
  }
  return ticks;
}

/** Where the NOW plaque sits, or null when the present is outside the window. */
export function nowPlaque(nowMs: number, window: BoardWindow): number | null {
  if (nowMs < window.fromMs || nowMs > window.toMs) return null;
  return fraction(nowMs, window);
}

/** The slab and its three segments, as fractions of the window. */
export function slabGeometry(slot: DayBoardSlot, window: BoardWindow): SlabGeometry {
  const { setupStartsAtMs, doorsAtMs, endsAtMs, clearDownEndsAtMs } = slot.segments;
  return {
    slab: span(setupStartsAtMs, clearDownEndsAtMs, window),
    setup: span(setupStartsAtMs, doorsAtMs, window),
    live: span(doorsAtMs, endsAtMs, window),
    clearDown: span(endsAtMs, clearDownEndsAtMs, window),
  };
}

/** The dimensioned gap drawn before a slot, from the end of the booking its
 *  turn-round runs from (`previousBookingId`); null when it has none. */
export function gapGeometry(previous: DayBoardSlot | undefined, slot: DayBoardSlot, window: BoardWindow): Span | null {
  if (previous === undefined) return null;
  return span(previous.endsAtMs, slot.segments.setupStartsAtMs, window);
}

/** Where the gap's words sit along the gap, 0 to 1: the middle of the open
 *  lane after the previous slab's clear-down, so a long clear-down never
 *  hides them. When the clear-down reaches the next setup (the short gaps
 *  that matter most) there is no open lane: the words take the middle and
 *  are drawn over the slab instead (`covered`). */
export function gapWordsOffset(
  previous: DayBoardSlot,
  slot: DayBoardSlot,
  window: BoardWindow,
): { readonly at: number; readonly covered: boolean } {
  const gap = span(previous.endsAtMs, slot.segments.setupStartsAtMs, window);
  const open = span(
    Math.max(previous.endsAtMs, previous.segments.clearDownEndsAtMs),
    slot.segments.setupStartsAtMs,
    window,
  );
  if (gap.width <= 0 || open.width <= 0) return { at: 0.5, covered: true };
  const openMiddle = open.left + open.width / 2;
  return { at: clamp01((openMiddle - gap.left) / gap.width), covered: false };
}

/** How many minutes a span of the window is, for the gap's dimension. */
export function minutesOf(fromMs: number, toMs: number): number {
  return Math.max(0, Math.round((toMs - fromMs) / MIN_MS));
}
