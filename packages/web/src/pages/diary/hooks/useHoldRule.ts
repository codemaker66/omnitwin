import { useEffect, useRef, useState } from "react";
import { ApiError } from "../../../api/client.js";
import { getHoldRule } from "../../../api/hold-rule.js";
import type { HoldRuleReading } from "../lib/hold-rule.js";

// ---------------------------------------------------------------------------
// The venue's rule for a new hold (T-1157), read as a new booking's form opens,
// or while the enquiry it is for is still being read. The form never waits for
// it. While there is none, or it could not be read, it is asked for again when
// the page is come back to, which is how somebody returns from setting one.
// ---------------------------------------------------------------------------

/** A read nobody answers is said to have failed after this long; an answer that still comes counts. */
const READ_LIMIT_MS = 15_000;

/** The API has no such address: it is older than the rule. */
const NOT_THERE = "not there";
const READING: HoldRuleReading = { kind: "reading" };

/** @param wanted Whether a new booking is being written: otherwise nothing is asked.
 *  @returns null where nothing is asked, or the API is older than the rule. */
export function useHoldRule(venueId: string | null, wanted: boolean): HoldRuleReading | null {
  // Null until there is an answer.
  const [heard, setHeard] = useState<HoldRuleReading | typeof NOT_THERE | null>(null);
  const heardRef = useRef(heard);
  heardRef.current = heard;
  const asked = wanted ? venueId : null;

  useEffect(() => {
    if (asked === null) return;
    let out = new AbortController();
    const read = (): void => {
      // One at a time: the one before may be hanging on a line that has gone.
      out.abort();
      out = new AbortController();
      const { signal } = out;
      const settle = (now: HoldRuleReading | typeof NOT_THERE): void => {
        if (signal.aborted) return;
        window.clearTimeout(limit);
        setHeard(now);
      };
      getHoldRule(asked, signal).then(({ rule, timeZone }) => {
        settle(rule === null ? { kind: "none" } : { kind: "set", rule, timeZone });
      }, (caught: unknown) => {
        if (caught instanceof ApiError && caught.status === 404) settle(NOT_THERE);
        // What was known before a second read failed is known still.
        else settle(heardRef.current ?? { kind: "unread" });
      });
    };
    const readAgain = (): void => {
      const known = heardRef.current;
      if (document.visibilityState !== "visible" || known === null || known === NOT_THERE) return;
      // One that fills the form in stays as it is: its dates may have been said to a client.
      if (known.kind === "none" || known.kind === "unread") read();
    };
    const limit = window.setTimeout(() => {
      setHeard((now) => now ?? { kind: "unread" });
    }, READ_LIMIT_MS);
    read();
    window.addEventListener("online", readAgain);
    document.addEventListener("visibilitychange", readAgain);
    return () => {
      out.abort();
      window.clearTimeout(limit);
      window.removeEventListener("online", readAgain);
      document.removeEventListener("visibilitychange", readAgain);
      setHeard(null);
    };
  }, [asked]);

  if (asked === null || heard === NOT_THERE) return null;
  return heard ?? READING;
}
