import { useCallback, useEffect, useRef, useState } from "react";
import type { BookingReadiness } from "@omnitwin/types";
import { getBookingReadiness } from "../../../api/confirm-rule.js";

// ---------------------------------------------------------------------------
// What is on record for the booking open in the drawer, and what it was
// confirmed on (T-1116). Read as the drawer opens, and again when the booking
// stands otherwise than it did. The server judges a confirmation afresh
// whatever is shown here: this is what a person decides by, not what allows it.
// ---------------------------------------------------------------------------

/** A read nobody answers is said to have failed after this long. */
const READ_LIMIT_MS = 15_000;

export interface ReadinessReading {
  /** What was last read of this booking; null until there is some. */
  readonly readiness: BookingReadiness | null;
  readonly reading: boolean;
  readonly failed: boolean;
  readonly readAgain: () => void;
  /** Takes what a refusal said instead: it is newer than what was read. */
  readonly take: (told: BookingReadiness) => void;
}

/** @param bookingId The booking to read of; null reads nothing.
 *  @param eventId Whose it is: once it is another's, what was read of the first one is shown no longer.
 *  @param standing How it stands (its kind, room and hours): a change of it reads again. */
export function useBookingReadiness(bookingId: string | null, eventId: string | null, standing: string): ReadinessReading {
  const [last, setLast] = useState<{ readonly eventId: string | null; readonly told: BookingReadiness } | null>(null);
  const [state, setState] = useState<"reading" | "read" | "failed">("reading");
  const [asked, setAsked] = useState(0);
  // The read on its way: what a refusal says is newer than its answer.
  const outRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (bookingId === null) return;
    setState("reading");
    const controller = new AbortController();
    outRef.current = controller;
    const settle = (next: "read" | "failed", readiness?: BookingReadiness): void => {
      if (controller.signal.aborted) return;
      if (readiness !== undefined) setLast({ eventId, told: readiness });
      setState(next);
    };
    const limit = window.setTimeout(() => {
      settle("failed");
      controller.abort();
    }, READ_LIMIT_MS);
    getBookingReadiness(bookingId, controller.signal)
      .then((readiness) => { settle("read", readiness); }, () => { settle("failed"); })
      .finally(() => { window.clearTimeout(limit); });
    return () => {
      window.clearTimeout(limit);
      controller.abort();
    };
  }, [bookingId, eventId, standing, asked]);

  const readAgain = useCallback(() => { setAsked((count) => count + 1); }, []);
  const take = useCallback((told: BookingReadiness) => {
    outRef.current?.abort();
    setLast({ eventId, told });
    setState("read");
  }, [eventId]);
  const readiness = last !== null && last.told.bookingId === bookingId && last.eventId === eventId ? last.told : null;
  return { readiness, reading: bookingId !== null && state === "reading", failed: bookingId !== null && state === "failed", readAgain, take };
}
