import { useCallback, useEffect, useRef, useState } from "react";
import { addRotaDays, type RoomDaySpan } from "@omnitwin/types";
import { getRoomDay } from "../api/when-window.js";

// ---------------------------------------------------------------------------
// The room's day for the client's ribbon (goal 19 S6).
//
// The venue counts a day from 04:00 to 04:00, so the ribbon's midnight-to-
// midnight strip straddles two venue days: the one the bar sits on and the
// small hours of the one before. Both are asked for and their spans merged,
// deduplicated where a booking crosses 04:00 and appears in each.
//
// What it gives is always of the event, room and day asked for: another day's
// bookings, held while this one is read or after it could not be, would show
// this one as free. Only the same day read again keeps what it last knew.
// ---------------------------------------------------------------------------

/** How long a read may go unanswered before it counts as failed: a half-open
 *  connection never answers (as the Day Board's rota read). */
export const ROOM_DAY_READ_TIMEOUT_MS = 25_000;

export interface RoomDayData {
  readonly spans: readonly RoomDaySpan[];
  readonly turnaroundMinutes: number;
}

export interface RoomDayResult {
  /** The bookings last read for this very event, room and day, or null while
   *  they are not known. With status "error" they may be out of date. */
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

interface Held {
  readonly key: string;
  readonly data: RoomDayData | null;
  readonly status: RoomDayResult["status"];
}

export function useRoomDay(eventId: string | null, spaceId: string | null, date: string | null): RoomDayResult {
  const key = eventId === null || spaceId === null || date === null ? null : `${eventId}|${spaceId}|${date}`;
  const [held, setHeld] = useState<Held | null>(null);
  const [revision, setRevision] = useState(0);
  const generation = useRef(0);
  const refetch = useCallback(() => { setRevision((value) => value + 1); }, []);

  useEffect(() => {
    const current = ++generation.current;
    if (eventId === null || spaceId === null || date === null || key === null) {
      setHeld(null);
      return;
    }
    const controller = new AbortController();
    const settle = (status: Held["status"]): void => {
      setHeld((last) => ({ key, data: last?.key === key ? last.data : null, status }));
    };
    const bound = setTimeout(() => {
      controller.abort();
      settle("error");
    }, ROOM_DAY_READ_TIMEOUT_MS);
    settle("loading");
    void Promise.all([
      getRoomDay(eventId, { spaceId, day: date }, controller.signal),
      getRoomDay(eventId, { spaceId, day: addRotaDays(date, -1) }, controller.signal),
    ])
      .then(([shown, before]) => {
        if (controller.signal.aborted || generation.current !== current) return;
        clearTimeout(bound);
        setHeld({ key, data: { spans: mergeRoomDaySpans(before.spans, shown.spans), turnaroundMinutes: shown.turnaroundMinutes }, status: "ready" });
      })
      .catch(() => {
        if (controller.signal.aborted || generation.current !== current) return;
        clearTimeout(bound);
        settle("error");
      });
    return () => {
      clearTimeout(bound);
      controller.abort();
    };
  }, [eventId, spaceId, date, key, revision]);

  // Until this day's own read has begun, what is held is another's.
  if (held === null || held.key !== key) return { data: null, status: "loading", isRefreshing: false, refetch };
  return { data: held.data, status: held.status, isRefreshing: held.data !== null && held.status === "loading", refetch };
}
