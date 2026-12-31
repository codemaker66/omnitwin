import { useCallback, useEffect, useState } from "react";
import { correctedNowMs, subscribeClock } from "../lib/clock-offset.js";
import { venueTimeZone } from "../lib/venue-zone.js";
import { boardRange, msToWallInput } from "../pages/diary/lib/board-time.js";

// ---------------------------------------------------------------------------
// Today on the venue's calendar, held as the page has shown it, so that every
// word a page says of a day is said of the same one. A page can stay open for
// weeks: the day is looked at again at the venue's midnight, when the page is
// shown again, and when somebody is about to press something that it decides.
// ---------------------------------------------------------------------------

/** "2027-04-06" at the venue, wherever the page is read. A page that knows its venue's time zone gives it. */
export function venueToday(timeZone: string = venueTimeZone()): string {
  return msToWallInput(correctedNowMs(), timeZone).slice(0, 10);
}

export interface VenueToday {
  /** The day the page's words are drawn for. */
  readonly today: string;
  /** Looks at the calendar now, draws the words anew if it has turned, and answers what day it is. */
  readonly look: () => string;
}

export function useVenueToday(timeZone: string = venueTimeZone()): VenueToday {
  const [today, setToday] = useState(() => venueToday(timeZone));
  const look = useCallback((): string => {
    const now = venueToday(timeZone);
    setToday(now);
    return now;
  }, [timeZone]);
  useEffect(() => {
    let midnight: ReturnType<typeof setTimeout> | undefined;
    const again = (): void => {
      clearTimeout(midnight);
      look();
      const now = correctedNowMs();
      // A moment past it: a timer may ring a hair early.
      midnight = setTimeout(again, boardRange(now, "day", timeZone).toMs - now + 50);
    };
    again();
    const unsubscribe = subscribeClock(again);
    document.addEventListener("visibilitychange", again);
    window.addEventListener("pageshow", again);
    return () => {
      clearTimeout(midnight);
      unsubscribe();
      document.removeEventListener("visibilitychange", again);
      window.removeEventListener("pageshow", again);
    };
  }, [look, timeZone]);
  return { today, look };
}
