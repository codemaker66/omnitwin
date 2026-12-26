import { useEffect, useRef, useState } from "react";
import { countDepositsToCome } from "../../../api/proposals.js";

// ---------------------------------------------------------------------------
// How many accepted proposals have no whole deposit on record, for the quiet
// line at the top of the Enquiries desk (T-943): the first screen after
// signing in, three presses from the payment written down.
//
// The number is the Proposals desk's own ("Deposit not on record"), from the
// same route, so the two never disagree about the rule. Read when the desk
// opens, so coming back from recording one finds it right, and when the desk
// is looked at again after a while (a colleague may have recorded one). Never
// on a timer, for the reason use-reply-alarm.ts gives.
// ---------------------------------------------------------------------------

/** Looking at the desk again reads the number only when it is older than this. */
export const DEPOSITS_TO_COME_FRESH_MS = 5 * 60_000;

/** The number last read; null while none has been, for a venue nobody asks
 *  for, and from an API that does not say. A read that fails says nothing: the
 *  Proposals desk says it, where something can be done about it. */
export function useDepositsToCome(venueId: string | null): number | null {
  const [read, setRead] = useState<{ readonly venueId: string; readonly count: number | null } | null>(null);
  // Counts the times the desk was looked at again.
  const [looks, setLooks] = useState(0);
  const lastReadMs = useRef<number | null>(null);

  useEffect(() => {
    if (venueId === null) return;
    const controller = new AbortController();
    void countDepositsToCome(controller.signal)
      .then((count) => {
        if (controller.signal.aborted) return;
        lastReadMs.current = Date.now();
        setRead({ venueId, count });
      })
      .catch(() => {
        // The number last read stays; with none, the desk stays without the line.
      });
    return () => { controller.abort(); };
  }, [venueId, looks]);

  useEffect(() => {
    if (venueId === null) return;
    lastReadMs.current = null;
    const onVisible = (): void => {
      if (document.visibilityState !== "visible") return;
      const last = lastReadMs.current;
      if (last === null || Date.now() - last >= DEPOSITS_TO_COME_FRESH_MS) setLooks((count) => count + 1);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => { document.removeEventListener("visibilitychange", onVisible); };
  }, [venueId]);

  return read !== null && read.venueId === venueId ? read.count : null;
}
