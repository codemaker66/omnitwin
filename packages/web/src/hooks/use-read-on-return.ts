import { useEffect, useRef } from "react";
import { useVenueToday, venueToday } from "./use-venue-today.js";

/** A read that has neither answered nor failed by now is a missed one: the page says so. An answer that comes later is still taken. */
export const READ_AGAIN_LIMIT_MS = 15_000;

/**
 * Reads again when somebody comes back to the page, and when the day turns with
 * the page in sight. What is due is said by the day it was read for, so until
 * the new reading is there the page goes on saying what was true at the last
 * one. One read answers a return over midnight. `on`: whether the page says any
 * such thing.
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
