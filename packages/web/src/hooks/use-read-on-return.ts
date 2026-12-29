import { useEffect, useRef } from "react";
import { useVenueToday, venueToday } from "./use-venue-today.js";

/**
 * Reads again when somebody comes back to the page, and when the venue's day
 * turns with the page in sight. Words about a day turn by themselves
 * (useVenueToday); what is on record can have changed by then as well, and a
 * page must not say "due since" of a reading from the day before. One read
 * answers a return over midnight. `on`: whether the page says any such thing.
 */
export function useReadOnReturn(read: () => void, on: boolean): void {
  const { today } = useVenueToday();
  const readRef = useRef(read);
  const readOnDay = useRef(today);
  useEffect(() => { readRef.current = read; }, [read]);
  useEffect(() => {
    if (!on) return;
    const seen = (): void => {
      if (document.visibilityState !== "visible") return;
      readOnDay.current = venueToday();
      readRef.current();
    };
    document.addEventListener("visibilitychange", seen);
    return () => { document.removeEventListener("visibilitychange", seen); };
  }, [on]);
  useEffect(() => {
    // Out of sight it can wait: it is read as it is shown again.
    if (!on || readOnDay.current === today || document.visibilityState !== "visible") return;
    readOnDay.current = today;
    readRef.current();
  }, [on, today]);
}
