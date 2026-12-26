import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Night } from "@omnitwin/types";
import { getNight } from "../../../api/night-close.js";
import { correctedNowMs } from "../../../lib/clock-offset.js";

// ---------------------------------------------------------------------------
// The nights the board speaks of: tonight's, and last night's while it may
// still be written.
//
// Each is read when it comes onto the board, again every minute while the
// page is in view, when it is shown again and when the device comes back
// online, as the building's checks are, and after each of its own writes. A
// night is known by its date and not by its place: when the board's day
// rolls over, tonight's becomes last night's and is not read as a new one.
//
// What was read stays on screen while it is read again and when that fails;
// how old it is, is said. The answer to a write is the night as it stands: a
// read that set out before it is made again and never painted over it.
// ---------------------------------------------------------------------------

export const NIGHTS_INTERVAL_MS = 60_000;
/** A read that nobody answers for this long has failed: a half-open connection never answers. */
export const NIGHT_READ_TIMEOUT_MS = 25_000;

export interface NightRead {
  readonly night: Night | null;
  /** How its last read ended: "loading" until the first has. */
  readonly status: "loading" | "ready" | "failed";
  readonly reading: boolean;
  /** The moment `night` is from, by the corrected clock: when its read set out, or its write was answered. */
  readonly asOfMs: number | null;
}

export interface NightsApi {
  readonly of: (day: string) => NightRead;
  /** Reads that night again now. */
  readonly refresh: (day: string) => void;
  /** Shows the night a write was answered with. */
  readonly put: (day: string, night: Night) => void;
}

const NOT_READ: NightRead = { night: null, status: "loading", reading: false, asOfMs: null };

interface Reads {
  /** The nights on the board, and the read of each that is on its way. */
  readonly wanted: Map<string, AbortController | null>;
  /** How many writes of each night have been answered, so that a read from before one is not painted. */
  readonly written: Map<string, number>;
}

export function useNights(venueId: string | null, days: readonly string[], enabled: boolean): NightsApi {
  const venue = enabled ? venueId : null;
  const [held, setHeld] = useState<{ readonly venue: string | null; readonly nights: ReadonlyMap<string, NightRead> }>({ venue, nights: new Map() });
  const reads = useRef<Reads>({ wanted: new Map(), written: new Map() });

  const show = useCallback((forVenue: string, day: string, next: (read: NightRead) => NightRead): void => {
    setHeld((current) => {
      const nights = new Map(current.venue === forVenue ? current.nights : []);
      nights.set(day, next(nights.get(day) ?? NOT_READ));
      return { venue: forVenue, nights };
    });
  }, []);

  const read = useCallback((day: string): void => {
    const { wanted, written } = reads.current;
    if (venue === null || !wanted.has(day)) return;
    const ask = (): void => {
      wanted.get(day)?.abort();
      const asking = new AbortController();
      wanted.set(day, asking);
      const askedAtMs = correctedNowMs();
      const writtenBefore = written.get(day) ?? 0;
      /** Whether this read is still the one that is waited for; it is over once it has been asked. */
      const ends = (): boolean => {
        clearTimeout(limit);
        if (wanted.get(day) !== asking) return false;
        wanted.set(day, null);
        return true;
      };
      const failed = (): void => { if (ends()) show(venue, day, (known) => ({ ...known, status: "failed", reading: false })); };
      const limit = setTimeout(() => { failed(); asking.abort(); }, NIGHT_READ_TIMEOUT_MS);
      show(venue, day, (known) => ({ ...known, reading: true }));
      getNight(venue, day, asking.signal).then((night) => {
        if (!ends()) return;
        if ((written.get(day) ?? 0) !== writtenBefore) ask();
        else show(venue, day, () => ({ night, status: "ready", reading: false, asOfMs: askedAtMs }));
      }, failed);
    };
    ask();
  }, [venue, show]);

  // The nights that have come onto the board are read; those that have left it are let go.
  const shown = [...new Set(days)].filter((day) => day !== "").join(" ");
  useEffect(() => {
    const { wanted, written } = reads.current;
    const now = shown === "" ? [] : shown.split(" ");
    for (const [day, asking] of [...wanted]) {
      if (now.includes(day)) continue;
      asking?.abort();
      wanted.delete(day);
      written.delete(day);
    }
    for (const day of now) {
      if (wanted.has(day)) continue;
      wanted.set(day, null);
      read(day);
    }
  }, [shown, read]);
  // Another venue's nights, or none: nothing asked before is waited for.
  useEffect(() => {
    const { wanted, written } = reads.current;
    return () => {
      for (const asking of wanted.values()) asking?.abort();
      wanted.clear();
      written.clear();
    };
  }, [read]);

  useEffect(() => {
    if (venue === null || shown === "") return;
    const all = (): void => { for (const day of shown.split(" ")) read(day); };
    const timer = window.setInterval(() => { if (document.visibilityState !== "hidden") all(); }, NIGHTS_INTERVAL_MS);
    const seen = (): void => { if (document.visibilityState === "visible") all(); };
    document.addEventListener("visibilitychange", seen);
    window.addEventListener("online", all);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", seen);
      window.removeEventListener("online", all);
    };
  }, [venue, shown, read]);

  const put = useCallback((day: string, night: Night): void => {
    const { wanted, written } = reads.current;
    if (venue === null || !wanted.has(day)) return;
    written.set(day, (written.get(day) ?? 0) + 1);
    show(venue, day, (known) => ({ night, status: "ready", reading: known.reading, asOfMs: correctedNowMs() }));
  }, [venue, show]);

  const nights = held.venue === venue ? held.nights : null;
  const of = useCallback((day: string): NightRead => nights?.get(day) ?? NOT_READ, [nights]);
  return useMemo(() => ({ of, refresh: read, put }), [of, read, put]);
}
