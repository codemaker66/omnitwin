import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Nights, NightSummary } from "@omnitwin/types";
import { listNights } from "../../../api/night-close.js";
import { correctedNowMs } from "../../../lib/clock-offset.js";
import { troubleOf, type Trouble } from "./night-trouble.js";

// ---------------------------------------------------------------------------
// The office's list of nights, the newest first.
//
// Its first page is read on arrival, again every minute while the page is in
// view, when it is shown again and when the device comes back online. Earlier
// nights are read on by a press and stay below it. A read that fails leaves
// the list as it was and says from when it is.
//
// A night just looked through is told to the list at once (`amend`), and the
// first page is read again in place of a read that set out before.
// ---------------------------------------------------------------------------

export const LIST_INTERVAL_MS = 60_000;
/** A read that nobody answers for this long has failed: a half-open connection never answers. */
export const LIST_TIMEOUT_MS = 25_000;

interface Held {
  readonly nights: readonly NightSummary[];
  readonly more: boolean;
  /** Over every night of the venue; null until the list has been read. */
  readonly toLookThrough: number | null;
  readonly status: "loading" | "ready" | "failed";
  readonly trouble: Trouble | null;
  /** When the read of what is shown set out, by the corrected clock. */
  readonly asOfMs: number | null;
  /** The first read, or one that the person asked for, is on its way. */
  readonly reading: boolean;
  readonly earlier: "idle" | "reading" | "failed";
}

export interface NightsList extends Held {
  /** Reads the first page again: `asked` by the person, or quietly. */
  readonly refresh: (asked: boolean) => void;
  readonly readEarlier: () => void;
  readonly amend: (night: NightSummary) => void;
}

const NOT_READ: Held = { nights: [], more: false, toLookThrough: null, status: "loading", trouble: null, asOfMs: null, reading: true, earlier: "idle" };

/** The first page as it is now, over the earlier nights that were read on. Where it is the last page too, there are none: one that was here is gone. */
function withFirstPage(known: Held, page: Nights, asOfMs: number): Held {
  const oldest = page.nights[page.nights.length - 1]?.day;
  const earlier = oldest === undefined || !page.more ? [] : known.nights.filter((night) => night.day < oldest);
  return {
    ...known, nights: [...page.nights, ...earlier], more: earlier.length === 0 ? page.more : known.more, toLookThrough: page.toLookThrough,
    status: "ready", trouble: null, asOfMs, reading: false,
  };
}

function withEarlierPage(known: Held, page: Nights): Held {
  const listed = new Set(known.nights.map((night) => night.day));
  const nights = [...known.nights, ...page.nights.filter((night) => !listed.has(night.day))].sort((a, b) => (a.day < b.day ? 1 : -1));
  return { ...known, nights, more: page.more, toLookThrough: page.toLookThrough, earlier: "idle" };
}

function amended(known: Held, night: NightSummary): Held {
  const was = known.nights.find((one) => one.day === night.day);
  if (was === undefined) return known;
  const change = (night.standing === "closed" ? 1 : 0) - (was.standing === "closed" ? 1 : 0);
  return {
    ...known, nights: known.nights.map((one) => (one.day === night.day ? night : one)),
    toLookThrough: known.toLookThrough === null ? null : Math.max(0, known.toLookThrough + change),
  };
}

interface Reads {
  first: AbortController | null;
  earlier: AbortController | null;
}

export function useNightsList(venueId: string | null): NightsList {
  const [held, setHeld] = useState<Held & { readonly venue: string | null }>({ ...NOT_READ, venue: venueId });
  const reads = useRef<Reads>({ first: null, earlier: null });

  const show = useCallback((next: (known: Held) => Held): void => {
    setHeld((current) => ({ ...next(current.venue === venueId ? current : NOT_READ), venue: venueId }));
  }, [venueId]);

  /** One read, given up on after a while; `ends` says whether its answer is still waited for. */
  const ask = useCallback((which: "first" | "earlier", before: string | undefined, answered: (page: Nights, asOfMs: number) => void, failed: (trouble: Trouble) => void): void => {
    if (venueId === null) return;
    const state = reads.current;
    state[which]?.abort();
    const asking = new AbortController();
    state[which] = asking;
    const askedAtMs = correctedNowMs();
    const ends = (): boolean => {
      clearTimeout(limit);
      if (state[which] !== asking) return false;
      state[which] = null;
      return true;
    };
    const limit = setTimeout(() => { if (ends()) failed("no-answer"); asking.abort(); }, LIST_TIMEOUT_MS);
    listNights(venueId, before, asking.signal).then(
      (page) => { if (ends()) answered(page, askedAtMs); },
      (error: unknown) => { if (ends()) failed(troubleOf(error)); },
    );
  }, [venueId]);

  const refresh = useCallback((asked: boolean): void => {
    if (asked) show((known) => ({ ...known, reading: true }));
    ask("first", undefined,
      (page, asOfMs) => { show((known) => withFirstPage(known, page, asOfMs)); },
      (trouble) => { show((known) => ({ ...known, status: "failed", trouble, reading: false })); });
  }, [ask, show]);

  const now: Held = held.venue === venueId ? held : NOT_READ;
  const oldest = now.nights[now.nights.length - 1]?.day;
  const readEarlier = useCallback((): void => {
    // Pressed twice it is one read.
    if (oldest === undefined || reads.current.earlier !== null) return;
    show((known) => ({ ...known, earlier: "reading" }));
    ask("earlier", oldest,
      (page) => { show((known) => withEarlierPage(known, page)); },
      () => { show((known) => ({ ...known, earlier: "failed" })); });
  }, [ask, oldest, show]);

  const amend = useCallback((night: NightSummary): void => {
    show((known) => amended(known, night));
    // A read from before the write is given up for one from after it, which also has the venue's own count.
    refresh(false);
  }, [refresh, show]);

  useEffect(() => {
    if (venueId === null) return;
    refresh(false);
    const quietly = (): void => { if (document.visibilityState !== "hidden") refresh(false); };
    const online = (): void => { refresh(false); };
    const timer = window.setInterval(quietly, LIST_INTERVAL_MS);
    document.addEventListener("visibilitychange", quietly);
    window.addEventListener("online", online);
    const state = reads.current;
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", quietly);
      window.removeEventListener("online", online);
      for (const which of ["first", "earlier"] as const) {
        state[which]?.abort();
        state[which] = null;
      }
    };
  }, [refresh, venueId]);

  return useMemo(() => ({ ...now, refresh, readEarlier, amend }), [now, refresh, readEarlier, amend]);
}
