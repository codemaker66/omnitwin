import { useCallback, useEffect, useRef, useState } from "react";
import type { BookingKind } from "@omnitwin/types";
import { resolveEventLinkedLayouts, type LinkedLayoutChoice } from "../../../lib/event-linked-layouts.js";
import { describeSlotSheet, type SlotSheetState } from "./day-board-sheet.js";

// ---------------------------------------------------------------------------
// The setup-sheet door of a slot: which layout of its event serves its room.
// The panel reads its own slot's, for the sheet link and the changeover; the
// changeover reads the booking before it as well. Each is read again every
// minute while the panel is open, so a layout linked or relinked meanwhile is
// what the changeover compares, never the one the panel opened on.
// ---------------------------------------------------------------------------

/** As the changeover's own re-read: a relinked layout reaches an open panel within a minute. */
export const SLOT_SHEET_REFRESH_MS = 60_000;

export interface SlotSheetResult {
  readonly status: "loading" | "ready" | "error";
  readonly state: SlotSheetState | null;
  readonly error: string | null;
  /** Read it again, after a failure. */
  readonly retry: () => void;
}

/**
 * Resolve the slot's setup-sheet door, and again each minute while it is
 * shown (never while the board is hidden). The `isCurrent` guard is the same
 * superseded-request discipline the planner bootstrap uses, so a board that
 * rolls over midnight (or a room filter change) can never paint a stale room's
 * layouts onto a slot.
 */
export function useSlotSheet(eventId: string | null, roomSlug: string, roomName: string, bookingKind: BookingKind): SlotSheetResult {
  const [layouts, setLayouts] = useState<readonly LinkedLayoutChoice[] | null>(null);
  const [unavailable, setUnavailable] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [tick, setTick] = useState(0);
  const ranFor = useRef<string | null>(null);
  // Whether a read has put layouts on screen since the event, room or attempt began.
  const shown = useRef(false);
  const retry = useCallback(() => { setAttempt((count) => count + 1); }, []);

  // Each minute, unless the board is hidden.
  useEffect(() => {
    if (eventId === null) return;
    const timer = window.setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      setTick((count) => count + 1);
    }, SLOT_SHEET_REFRESH_MS);
    return () => { window.clearInterval(timer); };
  }, [eventId, roomSlug]);

  useEffect(() => {
    if (eventId === null) {
      setLayouts([]);
      setUnavailable(0);
      setError(null);
      return;
    }
    let current = true;
    // The minute's re-read keeps what is on screen, and a failure of it leaves
    // it there; with nothing on screen yet (the first read never answered), a
    // failure says so rather than leave the panel reading. A new event, room or
    // Try again starts afresh.
    const key = `${eventId}|${roomSlug}|${String(attempt)}`;
    const again = ranFor.current === key;
    ranFor.current = key;
    if (!again) {
      setLayouts(null);
      setError(null);
      shown.current = false;
    }
    void resolveEventLinkedLayouts({ eventId, spaceSlug: roomSlug, isCurrent: () => current })
      .then((resolved) => {
        if (!current) return;
        setLayouts(resolved.layouts);
        setUnavailable(resolved.unavailableCount);
        setError(null);
        shown.current = true;
      })
      .catch(() => {
        if (!current || (again && shown.current)) return;
        setError("The setup sheet link could not be checked.");
      });
    return () => { current = false; };
  }, [eventId, roomSlug, attempt, tick]);

  if (error !== null) return { status: "error", state: null, error, retry };
  if (layouts === null) return { status: "loading", state: null, error: null, retry };
  return {
    status: "ready",
    state: describeSlotSheet({ eventId, bookingKind, roomName, layouts, unavailableCount: unavailable }),
    error: null,
    retry,
  };
}
