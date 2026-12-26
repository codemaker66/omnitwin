import { useEffect, useState } from "react";
import { getOperatingSettings } from "../../../api/operating-settings.js";
import { VENUE_TIME_ZONE, boardRange, msToWallInput, wallInputToMs, type BoardRange } from "../../diary/lib/board-time.js";
import { boardDate, shiftWallDate } from "./board-day-date.js";
import { notedBoundaryHour } from "./boundary-hours.js";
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
export function boardDayAnchorMs(nowMs: number, dayBoundaryHour: number, timeZone: string = VENUE_TIME_ZONE): number {
  return wallInputToMs(`${boardDate(nowMs, dayBoundaryHour, timeZone)}T12:00`, timeZone) ?? nowMs;
}

/** The next instant the wall clock reads the boundary hour, strictly after
 *  `nowMs`: today's reading if still ahead, else tomorrow's. */
export function nextBoardRolloverMs(nowMs: number, dayBoundaryHour: number, timeZone: string = VENUE_TIME_ZONE): number {
  const date = msToWallInput(nowMs, timeZone).slice(0, 10);
  const face = `${String(dayBoundaryHour).padStart(2, "0")}:00`;
  const today = wallInputToMs(`${date}T${face}`, timeZone);
  if (today !== null && today > nowMs) return today;
  return wallInputToMs(`${shiftWallDate(date, 1)}T${face}`, timeZone) ?? nowMs + DAY_MS;
}

/** The board's day as a range: from the shown day's midnight to the next
 *  day's boundary hour, so an event running to 02:00 is on today's board and
 *  the hours after midnight are drawn. Boundary 0 is the plain calendar day. */
export function boardDayRange(anchorMs: number, dayBoundaryHour: number, timeZone: string = VENUE_TIME_ZONE): BoardRange {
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
 *  is tried again this often until it settles; meanwhile the hour this device
 *  last read stands, or midnight where it never read one. */
export const BOUNDARY_RETRY_MS = 30_000;
/** A read that nobody answers for this long has failed: a half-open connection never answers. */
export const BOUNDARY_ANSWER_MS = 25_000;

/** The venue's day boundary hour, and whether it stands yet: "reading" until
 *  the venue's first answer, "retrying" after a read failed (the hour this
 *  device last read stands meanwhile, or else midnight, and the read is tried
 *  again), "known" once read. Whatever places a typed time on the board's
 *  night waits for "known". */
export interface DayBoundary {
  readonly hour: number;
  readonly state: "reading" | "retrying" | "known";
}

/** The venue's day boundary hour from its operating settings, and whether it
 *  is read yet. Until it arrives the hour is what the press that opened the
 *  board has just read, or 0 (midnight); it is 0 for a venue that has none. */
export function useDayBoundary(venueId: string | null): DayBoundary {
  const [hour, setHour] = useState(() => notedBoundaryHour(venueId) ?? 0);
  const [settled, setSettled] = useState<{ readonly venueId: string; readonly state: "retrying" | "known" } | null>(null);
  useEffect(() => {
    if (venueId === null) return;
    let disposed = false;
    let retry: ReturnType<typeof setTimeout> | null = null;
    let limit: ReturnType<typeof setTimeout> | null = null;
    const read = (): void => {
      const asking = new AbortController();
      const bound = setTimeout(() => { asking.abort(); }, BOUNDARY_ANSWER_MS);
      limit = bound;
      getOperatingSettings(venueId, asking.signal)
        .then((settings) => {
          clearTimeout(bound);
          if (disposed) return;
          const known = settings === null ? 0 : settings.dayBoundaryHour;
          keepBoundaryHour(venueId, known);
          setHour(known);
          setSettled({ venueId, state: "known" });
        })
        .catch(() => {
          clearTimeout(bound);
          if (disposed) return;
          const kept = keptBoundaryHour(venueId);
          if (kept !== null) setHour(kept);
          setSettled({ venueId, state: "retrying" });
          retry = setTimeout(read, BOUNDARY_RETRY_MS);
        });
    };
    read();
    return () => {
      disposed = true;
      if (retry !== null) clearTimeout(retry);
      if (limit !== null) clearTimeout(limit);
    };
  }, [venueId]);
  return { hour, state: settled !== null && settled.venueId === venueId ? settled.state : "reading" };
}

/**
 * Whether the board's day is the venue's own by that hour. While it is not
 * read, and this device never read it before, midnight stands in for it: from
 * noon on that is the same day at every venue, but after midnight it could be
 * the one before.
 */
export function boardDayStands(venueId: string | null, boundary: DayBoundary, nowMs: number, timeZone: string): boolean {
  if (boundary.state !== "retrying") return boundary.state === "known";
  return keptBoundaryHour(venueId) !== null || Number(msToWallInput(nowMs, timeZone).slice(11, 13)) >= 12;
}

/** The venue's day boundary hour alone. */
export function useDayBoundaryHour(venueId: string | null): number {
  return useDayBoundary(venueId).hour;
}
