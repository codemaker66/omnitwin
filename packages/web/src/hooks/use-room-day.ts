import { useCallback, useEffect, useRef, useState } from "react";
import { addRotaDays, type RoomDay, type RoomDaySpan } from "@omnitwin/types";
import { getRoomDay } from "../api/when-window.js";

// ---------------------------------------------------------------------------
// The room's day for the client's ribbon (goal 19 S6).
//
// The venue counts a day from 04:00 to 04:00, so three venue days bear on the
// day the bar stands on: that date's own, the one before for its small hours,
// and the one after for a time that runs on past 04:00, or up to the
// turnaround of a booking that starts then. All three are asked for and their
// spans merged, deduplicated where a booking crosses 04:00 and appears in two.
// A bar of several days asks for each of them, and for the one after its last.
//
// Should a later day alone not be read, the bar's own day still stands, and
// from when the room is not known is said (unreadFromMs), never taken as free.
// ---------------------------------------------------------------------------

/** The most days after the shown one that are asked for: a bar longer than that
 *  is told from when the room is not known. */
const LATER_DAYS_AT_MOST = 7;

export interface RoomDayData {
  readonly spans: readonly RoomDaySpan[];
  readonly turnaroundMinutes: number;
  /** From when the room's bookings are not known, a day after the one shown
   *  not having been read; null when every day that bears on the bar was. */
  readonly unreadFromMs: number | null;
}

export interface RoomDayResult {
  readonly data: RoomDayData | null;
  readonly status: "loading" | "ready" | "error";
  readonly isRefreshing: boolean;
  readonly refetch: () => void;
}

function spanKey(span: RoomDaySpan): string {
  return span.kind === "yours" ? `yours:${span.bookingId}` : `${span.kind}:${span.startsAt}:${span.endsAt}`;
}

export function mergeRoomDaySpans(...lists: readonly (readonly RoomDaySpan[])[]): readonly RoomDaySpan[] {
  const seen = new Set<string>();
  const merged: RoomDaySpan[] = [];
  for (const list of lists) {
    for (const span of list) {
      const key = spanKey(span);
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(span);
    }
  }
  return merged.sort((a, b) => a.startsAt.localeCompare(b.startsAt));
}

/** The days after `date` up to the one after `lastDate`. */
function laterDays(date: string, lastDate: string | null): readonly string[] {
  const until = addRotaDays(lastDate !== null && lastDate > date ? lastDate : date, 1);
  const days: string[] = [];
  for (let day = addRotaDays(date, 1); day <= until; day = addRotaDays(day, 1)) days.push(day);
  return days;
}

/** `date` is the day the bar starts on, `lastDate` the last venue day it
 *  stands on, when that is another. */
export function useRoomDay(eventId: string | null, spaceId: string | null, date: string | null, lastDate: string | null = date): RoomDayResult {
  const [data, setData] = useState<RoomDayData | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [revision, setRevision] = useState(0);
  const generation = useRef(0);
  const refetch = useCallback(() => { setRevision((value) => value + 1); }, []);

  useEffect(() => {
    const current = ++generation.current;
    if (eventId === null || spaceId === null || date === null) {
      setData(null);
      setStatus("loading");
      return;
    }
    const controller = new AbortController();
    setStatus("loading");
    const read = (day: string): Promise<RoomDay> => getRoomDay(eventId, { spaceId, day }, controller.signal);
    const later = laterDays(date, lastDate);
    void Promise.all([
      read(date),
      read(addRotaDays(date, -1)),
      ...later.slice(0, LATER_DAYS_AT_MOST).map((day) => read(day).catch(() => null)),
    ])
      .then(([shown, before, ...after]) => {
        if (controller.signal.aborted || generation.current !== current) return;
        // Known without a gap up to the first later day that was not read.
        const gap = after.findIndex((day) => day === null);
        const lastKnown = (gap === -1 ? after.at(-1) : after[gap - 1]) ?? shown;
        setData({
          spans: mergeRoomDaySpans(before.spans, shown.spans, ...after.map((day) => day?.spans ?? [])),
          turnaroundMinutes: shown.turnaroundMinutes,
          unreadFromMs: gap === -1 && after.length === later.length ? null : Date.parse(lastKnown.range.endsAt),
        });
        setStatus("ready");
      })
      .catch(() => {
        if (controller.signal.aborted || generation.current !== current) return;
        setStatus("error");
      });
    return () => { controller.abort(); };
  }, [eventId, spaceId, date, lastDate, revision]);

  return { data, status, isRefreshing: data !== null && status === "loading", refetch };
}
