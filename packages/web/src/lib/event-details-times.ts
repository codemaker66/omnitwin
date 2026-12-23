import { resolveRotaTimeZone } from "@omnitwin/types";
import { msToWallInput, wallInputToMs } from "../pages/diary/lib/board-time.js";

// ---------------------------------------------------------------------------
// The times on the Event details sheet, by the venue's clock (T-1016)
//
// The hallkeeper sets a room for the hour on the venue's wall. The sheet used to
// read and show its times by the clock of whoever had it open, so 16:30 typed in
// New York was stored as half past nine at night in Glasgow. A time is stored as
// an instant, and is written again only when somebody changes it: opening the
// sheet and saving something else moves none.
// ---------------------------------------------------------------------------

const HOUR_MS = 3_600_000;

/** A time nobody has given yet: how a new deadline or door time starts. */
export const NO_TIME_YET = "";

/**
 * Held where somebody has taken a time out, or has given only part of one. No
 * time, so nothing saves it, and not NO_TIME_YET, so it is asked for: what was
 * stored there is not dropped because its field is empty for the moment.
 */
export const NO_WHOLE_TIME = "no whole time";

export function isWholeTime(at: string): boolean {
  return at !== NO_TIME_YET && at !== NO_WHOLE_TIME;
}

/** The venue's zone, or the house's own where the venue's is none that a clock knows. */
export const venueClockOf = (timeZone: string): string => resolveRotaTimeZone(timeZone);

/** A stored time as a date and time field shows it; empty where there is none. */
export function timeOnField(at: string, timeZone: string): string {
  const ms = isWholeTime(at) ? Date.parse(at) : NaN;
  // Four figures of a year, as the field needs them.
  return Number.isNaN(ms) ? "" : msToWallInput(ms, timeZone).padStart(16, "0");
}

/**
 * What a date and time field holds, as it is stored: NO_WHOLE_TIME for anything
 * but a whole date and time. A year is typed a figure at a time, and reads as
 * the year 2 on the way to 2027. An hour that the clocks going back give twice
 * is the one nearer to the time that was there (`before`).
 */
export function timeFromField(typed: string, timeZone: string, before: string): string {
  const ms = /^[1-9]\d{3}-/u.test(typed) ? wallInputToMs(typed, timeZone) : null;
  if (ms === null || Number.isNaN(ms)) return NO_WHOLE_TIME;
  const was = isWholeTime(before) ? Date.parse(before) : ms;
  const [nearest = ms] = [ms, ms - HOUR_MS, ms + HOUR_MS]
    .filter((at) => at === ms || msToWallInput(at, timeZone) === typed)
    .sort((a, b) => Math.abs(a - was) - Math.abs(b - was));
  return new Date(nearest).toISOString();
}
