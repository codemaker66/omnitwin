import { useEffect, useState } from "react";
import { getOperatingSettings } from "../../../api/operating-settings.js";
import { venueTimeZone } from "../../../lib/venue-zone.js";
import { boardRange, msToWallInput, wallInputToMs, type BoardRange } from "../../diary/lib/board-time.js";
import { boardDate, shiftWallDate } from "./board-day-date.js";
import { boundaryHourNoted, firstBoundaryHour, noteBoundaryHour } from "./boundary-hours.js";
import { keepBoundaryHour, keptBoundaryHour } from "./kept-boundary-hour.js";

// ---------------------------------------------------------------------------
// The board's day (goal 19 S8 item 14; people matrix §6 `day_boundary_hour`).
//
// A venue's day does not end at midnight: an event that runs to 02:00 is
// still today's, and the wall tablet left on all night should go on showing
// it until the house's own boundary hour (04:00 by default), then roll once.
// Everything here is wall-clock arithmetic through board-time.ts, so a DST
// Sunday lands on the clock's 04:00 and never on 04:00 UTC plus an offset.
// A venue without an operating-settings row keeps midnight, as before S8.
// ---------------------------------------------------------------------------

const DAY_MS = 86_400_000;

/** An instant at 12:00 wall time on the day the board shows for `nowMs`:
 *  before the boundary hour that is still yesterday. */
export function boardDayAnchorMs(nowMs: number, dayBoundaryHour: number, timeZone: string = venueTimeZone()): number {
  return wallInputToMs(`${boardDate(nowMs, dayBoundaryHour, timeZone)}T12:00`, timeZone) ?? nowMs;
}

/** The next instant the wall clock reads the boundary hour, strictly after
 *  `nowMs`: today's reading if still ahead, else tomorrow's. */
export function nextBoardRolloverMs(nowMs: number, dayBoundaryHour: number, timeZone: string = venueTimeZone()): number {
  const date = msToWallInput(nowMs, timeZone).slice(0, 10);
  const face = `${String(dayBoundaryHour).padStart(2, "0")}:00`;
  const today = wallInputToMs(`${date}T${face}`, timeZone);
  if (today !== null && today > nowMs) return today;
  return wallInputToMs(`${shiftWallDate(date, 1)}T${face}`, timeZone) ?? nowMs + DAY_MS;
}

/** The board's day as a range: from the shown day's midnight to the next
 *  day's boundary hour, so an event running to 02:00 is on today's board and
 *  the hours after midnight are drawn. Boundary 0 is the plain calendar day. */
export function boardDayRange(anchorMs: number, dayBoundaryHour: number, timeZone: string = venueTimeZone()): BoardRange {
  const plain = boardRange(anchorMs, "day", timeZone);
  if (dayBoundaryHour <= 0) return plain;
  const date = msToWallInput(anchorMs, timeZone).slice(0, 10);
  const face = `${String(dayBoundaryHour).padStart(2, "0")}:00`;
  const toMs = wallInputToMs(`${shiftWallDate(date, 1)}T${face}`, timeZone);
  return toMs === null ? plain : { ...plain, toMs };
}

/** The earlier of a slot boundary (null when no slot has one) and the rollover. */
export function soonerOf(slotBoundaryMs: number | null, rolloverMs: number): number {
  return slotBoundaryMs === null ? rolloverMs : Math.min(slotBoundaryMs, rolloverMs);
}

/** A read that failed (the wall booted before its network, an API deploy)
 *  is tried again this often until it settles; the hour the board opened with
 *  stands meanwhile. */
export const BOUNDARY_RETRY_MS = 30_000;
/** A read that nobody answers for this long has failed: a half-open connection never answers. */
export const BOUNDARY_ANSWER_MS = 25_000;
/** How long a board that began with a guess keeps the day back for the venue's
 *  own hour. An answer that never comes must not keep the rooms from anybody. */
export const BOUNDARY_WAIT_MS = 3_000;

/** The venue's day boundary hour, and whether it stands yet: "reading" until
 *  the venue's first answer, "retrying" after a read failed (the hour the board
 *  opened with stands meanwhile, and the read is tried again), "known" once
 *  read. Whatever places a typed time on the board's night waits for "known". */
export interface DayBoundary {
  readonly hour: number;
  readonly state: "reading" | "retrying" | "known";
  /** False while the hour is a guess and the venue's own is on its way: the day
   *  may be another then, so it is asked for and not shown yet. A board drew
   *  one day, took it away and drew the next (T-1080). */
  readonly placesTheDay: boolean;
}

/** The venue's day boundary hour from its operating settings, and whether it
 *  is read yet. Until it arrives the board goes by the hour that
 *  boundary-hours.ts gives; it is 0 (midnight) for a venue that has none. */
export function useDayBoundary(venueId: string | null): DayBoundary {
  const [hour, setHour] = useState(() => firstBoundaryHour(venueId));
  const [guessed, setGuessed] = useState(() => !boundaryHourNoted(venueId));
  const [settled, setSettled] = useState<{ readonly venueId: string; readonly state: "retrying" | "known" } | null>(null);
  useEffect(() => {
    if (venueId === null) return;
    let disposed = false;
    let retry: ReturnType<typeof setTimeout> | null = null;
    let limit: ReturnType<typeof setTimeout> | null = null;
    setHour(firstBoundaryHour(venueId));
    setGuessed(!boundaryHourNoted(venueId));
    const patience = setTimeout(() => { setGuessed(false); }, BOUNDARY_WAIT_MS);
    const read = (): void => {
      const asking = new AbortController();
      const bound = setTimeout(() => { asking.abort(); }, BOUNDARY_ANSWER_MS);
      limit = bound;
      getOperatingSettings(venueId, asking.signal)
        .then((settings) => {
          clearTimeout(bound);
          if (disposed) return;
          const own = settings === null ? 0 : settings.dayBoundaryHour;
          noteBoundaryHour(venueId, own);
          keepBoundaryHour(venueId, own);
          setHour(own);
          setSettled({ venueId, state: "known" });
        })
        .catch(() => {
          clearTimeout(bound);
          if (disposed) return;
          setSettled({ venueId, state: "retrying" });
          retry = setTimeout(read, BOUNDARY_RETRY_MS);
        })
        .finally(() => { clearTimeout(patience); });
    };
    read();
    return () => {
      disposed = true;
      clearTimeout(patience);
      if (retry !== null) clearTimeout(retry);
      if (limit !== null) clearTimeout(limit);
    };
  }, [venueId]);
  const state = settled !== null && settled.venueId === venueId ? settled.state : "reading";
  return { hour, state, placesTheDay: !guessed || state !== "reading" };
}

/**
 * Whether the board's day is the venue's own by that hour. While it is not
 * read, and this device never read it before, the standard hour stands in for
 * it: from noon on that is the same day at every venue, but after midnight it
 * could be the one before.
 */
export function boardDayStands(venueId: string | null, boundary: DayBoundary, nowMs: number, timeZone: string): boolean {
  if (boundary.state !== "retrying") return boundary.state === "known";
  return boundaryHourNoted(venueId) || keptBoundaryHour(venueId) !== null || Number(msToWallInput(nowMs, timeZone).slice(11, 13)) >= 12;
}

/** The venue's day boundary hour alone. */
export function useDayBoundaryHour(venueId: string | null): number {
  return useDayBoundary(venueId).hour;
}
