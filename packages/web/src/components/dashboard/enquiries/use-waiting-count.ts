import { useEffect, useRef, useState } from "react";

// ---------------------------------------------------------------------------
// One number of what waits elsewhere, or a number and the words that go with
// it, for the first screen after signing in (WhatWaits.tsx).
//
// Read when the desk opens, so that coming back from the work finds it right,
// and when the desk is looked at again after a while (a colleague may have
// done some of it). Never on a timer, for the reason use-reply-alarm.ts gives.
// ---------------------------------------------------------------------------

/** Looking at the desk again reads the number only when it is older than this. */
export const WAITING_COUNT_FRESH_MS = 5 * 60_000;

/** The number last read; null while none has been, for a venue nobody asks
 *  for, and from an API that does not say. A read that fails says nothing: the
 *  desk that the number belongs to says it, where something can be done about
 *  it. `read` is a function of the module, the same one at every render. */
export function useWaitingCount<Count = number>(venueId: string | null, read: (signal: AbortSignal) => Promise<Count | null>): Count | null {
  const [last, setLast] = useState<{ readonly venueId: string; readonly count: Count | null } | null>(null);
  // Counts the times the desk was looked at again.
  const [looks, setLooks] = useState(0);
  const lastReadMs = useRef<number | null>(null);

  useEffect(() => {
    if (venueId === null) return;
    const controller = new AbortController();
    void read(controller.signal)
      .then((count) => {
        if (controller.signal.aborted) return;
        lastReadMs.current = Date.now();
        setLast({ venueId, count });
      })
      .catch(() => {
        // The number last read stays; with none, the desk stays without the line.
      });
    return () => { controller.abort(); };
  }, [venueId, looks, read]);

  useEffect(() => {
    if (venueId === null) return;
    lastReadMs.current = null;
    const onVisible = (): void => {
      if (document.visibilityState !== "visible") return;
      const readAt = lastReadMs.current;
      if (readAt === null || Date.now() - readAt >= WAITING_COUNT_FRESH_MS) setLooks((count) => count + 1);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => { document.removeEventListener("visibilitychange", onVisible); };
  }, [venueId]);

  return last !== null && last.venueId === venueId ? last.count : null;
}
