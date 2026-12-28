import { useCallback, useEffect, useRef, useState } from "react";
import type { ReadyBooking, ReadyToConfirm } from "@omnitwin/types";
import { getReadyToConfirm } from "../../../api/confirm-rule.js";
import { WAITING_COUNT_FRESH_MS } from "./use-waiting-count.js";

// ---------------------------------------------------------------------------
// The soonest booking that can be confirmed by the venue's rule, for the first
// screen (ReadyToConfirm.tsx, T-1116). Read as the numbers of WhatWaits.tsx are:
// when the desk opens and when it is looked at again after a while, never on a
// timer. A read that fails says nothing: nobody knows then that one is ready.
// ---------------------------------------------------------------------------

/** An answer that names a booking. */
export type ReadyOffer = ReadyToConfirm & { readonly first: ReadyBooking };

export function offerOf(answer: ReadyToConfirm | null): ReadyOffer | null {
  return answer === null || answer.first === null ? null : { ...answer, first: answer.first };
}

/** Tells `onAnswer` each answer as it comes; what it gives back reads again. */
export function useReadyToConfirm(venueId: string, onAnswer: (answer: ReadyToConfirm) => void): () => void {
  const [reads, setReads] = useState(0);
  const lastReadMs = useRef<number | null>(null);
  const tell = useRef(onAnswer);
  useEffect(() => { tell.current = onAnswer; });
  const readAgain = useCallback((): void => { setReads((count) => count + 1); }, []);

  useEffect(() => {
    const controller = new AbortController();
    void getReadyToConfirm(venueId, controller.signal)
      .then((answer) => {
        if (controller.signal.aborted) return;
        lastReadMs.current = Date.now();
        tell.current(answer);
      })
      .catch(() => {
        // What was read before stays; with nothing, the desk stays without it.
      });
    return () => { controller.abort(); };
  }, [venueId, reads]);

  useEffect(() => {
    const onVisible = (): void => {
      if (document.visibilityState !== "visible") return;
      const readAt = lastReadMs.current;
      if (readAt === null || Date.now() - readAt >= WAITING_COUNT_FRESH_MS) readAgain();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => { document.removeEventListener("visibilitychange", onVisible); };
  }, [readAgain]);

  return readAgain;
}
