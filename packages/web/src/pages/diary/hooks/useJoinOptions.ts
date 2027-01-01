import { useCallback, useEffect, useState } from "react";
import { JOIN_SEARCH_MIN, type JoinOptions } from "@omnitwin/types";
import { getJoinOptions } from "../../../api/join-booking.js";

// ---------------------------------------------------------------------------
// Whose a booking could be, read while the drawer asks (T-1116): those of the
// booking's own days, and those a search finds once somebody has stopped
// typing. An answer to an older question is never shown.
// ---------------------------------------------------------------------------

/** A read nobody answers is said to have failed after this long. */
const READ_LIMIT_MS = 15_000;
const TYPED_MS = 300;

export interface JoinReading {
  /** What was read, and what it was asked for; null until there is some. */
  readonly found: { readonly search: string | null; readonly answer: JoinOptions } | null;
  readonly state: "idle" | "reading" | "read" | "failed";
  readonly readAgain: () => void;
}

/** @param search What was typed; null reads those of the booking's own days. Too short a search asks nothing. */
export function useJoinOptions(bookingId: string, search: string | null): JoinReading {
  const [found, setFound] = useState<JoinReading["found"]>(null);
  const [state, setState] = useState<JoinReading["state"]>("idle");
  const [asked, setAsked] = useState(0);
  const words = search === null ? null : search.trim();

  useEffect(() => {
    if (words !== null && words.length < JOIN_SEARCH_MIN) {
      setFound(null);
      setState("idle");
      return;
    }
    setState("reading");
    const controller = new AbortController();
    const settle = (next: "read" | "failed", answer?: JoinOptions): void => {
      if (controller.signal.aborted) return;
      setFound(answer === undefined ? null : { search: words, answer });
      setState(next);
    };
    let limit = 0;
    const start = window.setTimeout(() => {
      limit = window.setTimeout(() => { settle("failed"); controller.abort(); }, READ_LIMIT_MS);
      getJoinOptions(bookingId, words, controller.signal)
        .then((answer) => { settle("read", answer); }, () => { settle("failed"); })
        .finally(() => { window.clearTimeout(limit); });
    }, words === null ? 0 : TYPED_MS);
    return () => {
      window.clearTimeout(start);
      window.clearTimeout(limit);
      controller.abort();
    };
  }, [bookingId, words, asked]);

  const readAgain = useCallback(() => { setAsked((count) => count + 1); }, []);
  return { found, state, readAgain };
}
