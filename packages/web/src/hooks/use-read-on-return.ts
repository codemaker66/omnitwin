import { useEffect, useRef } from "react";
import { useVenueToday, venueToday } from "./use-venue-today.js";

/** A read that has neither answered nor failed by now is a missed one: the page says so. An answer that comes later is still taken. */
export const READ_AGAIN_LIMIT_MS = 15_000;

/** How long an answer holds where money goes by it: one that is older is read again before anybody acts on it. */
const READING_HOLDS_MS = 60_000;
/** Whether an answer that was asked for then is too old to go by; so is one from a clock that has been set back since. */
export function readingIsOld(askedAtMs: number, nowMs = Date.now()): boolean {
  return nowMs < askedAtMs || nowMs - askedAtMs > READING_HOLDS_MS;
}

/** Less than a reading holds: what stays in sight is read again before it is too old to go by. */
export const IN_SIGHT_EVERY_MS = 45_000;
/** So long after the last touch, key or move of the pointer nobody is taken to be at the page: a page left open would keep the database awake for nobody (docs/engineering/neon.md). */
export const NOBODY_THERE_MS = 10 * 60_000;
const SIGNS_OF_SOMEBODY = ["pointerdown", "pointermove", "keydown", "scroll"] as const;

/**
 * Reads again by itself for as long as the page is in sight and somebody is at
 * it. `on`: whether the page says what somebody would act on. `left`: told each
 * time a reading was due and nobody was there (as the day turns the page may have
 * been read for another reason meanwhile); the next sign of somebody reads.
 * `everyMs`: how often, where that is not as everywhere.
 */
export function useReadInSight(read: () => void, on: boolean, left: () => void, everyMs = IN_SIGHT_EVERY_MS): void {
  const calls = useRef({ read, left });
  useEffect(() => { calls.current = { read, left }; }, [read, left]);
  useEffect(() => {
    if (!on) return undefined;
    let [seenAtMs, alone] = [Date.now(), false];
    const somebody = (): void => {
      seenAtMs = Date.now();
      if (!alone) return;
      alone = false;
      calls.current.read();
    };
    // Whoever comes back to the page has it read by useReadOnReturn, or by what is read there on a return.
    const back = (): void => { if (document.visibilityState === "visible") [seenAtMs, alone] = [Date.now(), false]; };
    const every = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      alone = Date.now() - seenAtMs >= NOBODY_THERE_MS;
      if (alone) calls.current.left();
      else calls.current.read();
    }, everyMs);
    for (const sign of SIGNS_OF_SOMEBODY) document.addEventListener(sign, somebody, { capture: true, passive: true });
    document.addEventListener("visibilitychange", back);
    return () => {
      clearInterval(every);
      for (const sign of SIGNS_OF_SOMEBODY) document.removeEventListener(sign, somebody, { capture: true });
      document.removeEventListener("visibilitychange", back);
    };
  }, [on, everyMs]);
}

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
