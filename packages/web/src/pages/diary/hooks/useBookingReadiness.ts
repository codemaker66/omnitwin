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
  /** Whom confirming it tells is not known: it was not read yet, or what was read is no longer so. */
  readonly tellsUnread: boolean;
  readonly readAgain: () => void;
  /** Takes what a refusal said instead: it is newer than what was read. It says nothing of the client, so what was read of them stays; of a booking joined to another event since, it says nothing at all. */
  readonly take: (told: BookingReadiness) => void;
  /** What was read of the client is no longer so: said no more, and read again. */
  readonly forgetClient: () => void;
}

interface Known {
  readonly eventId: string | null;
  /** Whether the booking stood confirmed as this was read: whom confirming it will tell is not what became of telling them. */
  readonly confirmed: boolean;
  readonly told: BookingReadiness;
  readonly clientUnread: boolean;
}

/** @param bookingId The booking to read of; null reads nothing.
 *  @param eventId Whose it is: once it is another's, what was read of the first one is shown no longer.
 *  @param standing How it stands (its kind, room and hours): a change of it reads again.
 *  @param confirmed Whether it stands confirmed: what was read of its client before that changed is said no longer. */
export function useBookingReadiness(bookingId: string | null, eventId: string | null, standing: string, confirmed: boolean): ReadinessReading {
  const [last, setLast] = useState<Known | null>(null);
  const [asked, setAsked] = useState(0);
  // Which reading ended, and how: any other is on its way.
  const [ended, setEnded] = useState<{ readonly of: string; readonly as: "read" | "failed" } | null>(null);
  const now = [bookingId, eventId, standing, confirmed, asked].join("|");
  // The read on its way: what a refusal says is newer than its answer.
  const outRef = useRef<{ readonly of: string; readonly bookingId: string; readonly eventId: string | null; readonly confirmed: boolean; readonly controller: AbortController } | null>(null);

  useEffect(() => {
    if (bookingId === null) return;
    const controller = new AbortController();
    outRef.current = { of: now, bookingId, eventId, confirmed, controller };
    const settle = (as: "read" | "failed", readiness?: BookingReadiness): void => {
      if (controller.signal.aborted) return;
      if (readiness !== undefined) setLast({ eventId, confirmed, told: readiness, clientUnread: false });
      setEnded({ of: now, as });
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
  }, [bookingId, eventId, confirmed, now]);

  const readAgain = useCallback(() => { setAsked((count) => count + 1); }, []);
  const take = useCallback((told: BookingReadiness) => {
    const out = outRef.current;
    // Joined to another event since the press, or confirmed by somebody else: what is read of that is newer than this refusal.
    if (out === null || out.bookingId !== told.bookingId || out.eventId !== eventId || out.confirmed !== confirmed) return;
    out.controller.abort();
    setLast((before) => {
      if (told.client !== undefined) return { eventId, confirmed, told, clientUnread: false };
      const known = before?.told.bookingId === told.bookingId && before.eventId === eventId && before.confirmed === confirmed ? before : null;
      return { eventId, confirmed, told: known?.told.client === undefined ? told : { ...told, client: known.told.client }, clientUnread: known === null || known.clientUnread };
    });
    setEnded({ of: out.of, as: "read" });
  }, [eventId, confirmed]);
  const forgetClient = useCallback(() => {
    setLast((before) => before === null ? null : { ...before, clientUnread: true });
    readAgain();
  }, [readAgain]);
  const known = last !== null && last.told.bookingId === bookingId && last.eventId === eventId ? last : null;
  const reading = bookingId !== null && ended?.of !== now;
  const tellsUnread = known === null || known.clientUnread || known.confirmed !== confirmed;
  // A refusal read in place of an answer says nothing of the client: that part is as unread as if no answer had come.
  const failed = bookingId !== null && !reading && (ended?.as === "failed" || (known !== null && tellsUnread));
  return { readiness: known?.told ?? null, reading, failed, tellsUnread, readAgain, take, forgetClient };
}
