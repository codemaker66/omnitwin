import { useCallback, useEffect, useState } from "react";
import type { UseCalendarResult } from "../../diary/hooks/useCalendar.js";

// ---------------------------------------------------------------------------
// A day that could not be read, as the board says it until one is, and asking
// for it again each minute, as the rota and the changes are: nobody presses
// anything on the wall, and with the line up nothing else would ask until a
// colleague's next change.
//
// The calendar forgets that a read failed as soon as it tries again. The day
// is no fresher for being asked for, and the words would go from under the
// finger that pressed Try again, so they stay until a read lands. The time
// they give is that of the first try that failed: with a new one each minute a
// screen reader would say it all again each minute. A try that somebody
// pressed for is told when it fails, so that no press goes unanswered.
// ---------------------------------------------------------------------------

/** How often a day that could not be read is asked for again. */
export const DAY_AGAIN_MS = 60_000;

export interface FailedRefresh {
  /** When it failed (device clock): the first time, or the last time somebody had pressed for it. */
  readonly atMs: number;
  readonly pressed: boolean;
}

export interface UnreadDay {
  /** Why it could not be read. */
  readonly words: string;
  /** When somebody last pressed for it, if that try has failed too (device clock). */
  readonly triedAtMs: number | null;
}

export interface DayFailure {
  /** The day could not be read at all; null once it has been. */
  readonly unread: UnreadDay | null;
  /** The day on screen could not be read again. */
  readonly refresh: FailedRefresh | null;
  /** Somebody presses for the day: if that try fails, they are told. */
  readonly press: () => void;
}

type DayReads = Pick<UseCalendarResult, "status" | "error" | "refused" | "readAtMs" | "isRefreshing" | "refreshFailedAtMs" | "refetch">;

/** `met`: the failure standing now has been taken in; the next one is another. */
interface Kept {
  readonly shown: string;
  readonly unread: (UnreadDay & { readonly met: boolean }) | null;
  readonly refresh: (FailedRefresh & { readonly met: boolean }) | null;
}

/** `shown`: whose day is on the board, and which. What was said of one is never said of another. */
export function useDayFailure(shown: string, day: DayReads): DayFailure {
  const { status, error, refused, readAtMs, isRefreshing, refreshFailedAtMs, refetch } = day;
  const [kept, setKept] = useState<Kept>({ shown, unread: null, refresh: null });
  // When somebody pressed, and from when the day was then: a read that lands since has answered the press.
  const [pressed, setPressed] = useState<{ readonly atMs: number; readonly shown: string; readonly over: number | null } | null>(null);
  const awaited = pressed !== null && pressed.shown === shown && pressed.over === readAtMs ? pressed : null;

  let { unread, refresh } = kept.shown === shown ? kept : { unread: null, refresh: null };
  if (status === "ready") unread = null;
  else if (status === "loading") {
    if (unread?.met === true) unread = { ...unread, met: false };
  } else if (unread?.met !== true) {
    unread = { words: error ?? "The board could not load.", triedAtMs: awaited?.atMs ?? unread?.triedAtMs ?? null, met: true };
    if (pressed !== null) setPressed(null);
  }
  if (refreshFailedAtMs === null) {
    if (!isRefreshing) refresh = null;
    else if (refresh?.met === true) refresh = { ...refresh, met: false };
  } else if (refresh?.met !== true) {
    refresh = refresh === null || awaited !== null
      ? { atMs: refreshFailedAtMs, pressed: awaited !== null, met: true }
      : { ...refresh, met: true };
    if (pressed !== null) setPressed(null);
  }
  if (kept.shown !== shown || kept.unread !== unread || kept.refresh !== refresh) setKept({ shown, unread, refresh });

  // Not a day the server refuses this account: only a new sign-in, or somebody pressing, can change that.
  const failing = refused === null && (status === "error" || refreshFailedAtMs !== null);
  useEffect(() => {
    if (!failing) return;
    const again = (): void => { if (document.visibilityState === "visible") refetch(); };
    const timer = window.setInterval(again, DAY_AGAIN_MS);
    document.addEventListener("visibilitychange", again);
    window.addEventListener("online", again);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", again);
      window.removeEventListener("online", again);
    };
  }, [failing, refetch]);

  const press = useCallback((): void => { setPressed({ atMs: Date.now(), shown, over: readAtMs }); }, [shown, readAtMs]);
  return { unread, refresh, press };
}
