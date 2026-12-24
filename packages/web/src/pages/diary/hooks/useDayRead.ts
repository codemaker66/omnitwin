import { useCallback, useEffect, useState } from "react";
import type { CalendarEntry } from "@omnitwin/types";
import { getCalendar } from "../../../api/diary.js";
import { daysAround } from "../lib/board-time.js";

// ---------------------------------------------------------------------------
// The days around one time, read for the booking drawer when the board has
// not read them: a new hold is dated weeks from the week on screen as often
// as not, and the option it takes must come from what stands there (T-1031).
// ---------------------------------------------------------------------------

/** A date is typed part by part; each part is a date of its own for a moment. */
const TYPING_SETTLES_MS = 300;
/** A read nobody answers is said to have failed after this long. */
const READ_LIMIT_MS = 15_000;

export interface DayRead {
  readonly entries: readonly CalendarEntry[];
  readonly fromMs: number;
  readonly toMs: number;
}

export interface DayReading {
  /** The days last read whole; null until there are some. */
  readonly day: DayRead | null;
  /** The days asked for now could not be read. */
  readonly failed: boolean;
  readonly readAgain: () => void;
}

/** Reads the days around `needed`; null when the board has them already. */
export function useDayRead(
  venueId: string,
  needed: { readonly startMs: number; readonly endMs: number } | null,
): DayReading {
  const [day, setDay] = useState<DayRead | null>(null);
  const [failed, setFailed] = useState(false);
  const [asked, setAsked] = useState(0);
  const around = needed === null ? null : daysAround(needed.startMs, needed.endMs);
  const fromMs = around?.fromMs ?? null;
  const toMs = around?.toMs ?? null;

  useEffect(() => {
    setFailed(false);
    if (fromMs === null || toMs === null) return;
    const controller = new AbortController();
    const start = window.setTimeout(() => {
      getCalendar(venueId, new Date(fromMs).toISOString(), new Date(toMs).toISOString(), controller.signal)
        .then((read) => {
          if (!controller.signal.aborted) setDay({ entries: read.entries, fromMs, toMs });
        })
        .catch(() => {
          if (!controller.signal.aborted) setFailed(true);
        })
        // Answered either way: the days it brought are not called unread later.
        .finally(() => { window.clearTimeout(limit); });
    }, TYPING_SETTLES_MS);
    const limit = window.setTimeout(() => {
      controller.abort();
      setFailed(true);
    }, TYPING_SETTLES_MS + READ_LIMIT_MS);
    controller.signal.addEventListener("abort", () => { window.clearTimeout(limit); });
    return () => {
      window.clearTimeout(start);
      window.clearTimeout(limit);
      controller.abort();
    };
  }, [venueId, fromMs, toMs, asked]);

  const readAgain = useCallback(() => { setAsked((count) => count + 1); }, []);
  return { day, failed, readAgain };
}
