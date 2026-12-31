import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { CalendarResponse } from "@omnitwin/types";
import { ApiError } from "../../../api/client.js";
import { getCalendar } from "../../../api/diary.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import type { BoardRange } from "../lib/board-time.js";

// ---------------------------------------------------------------------------
// useCalendar (T-493) — the shared read model for the visible range.
//
// Only a range's own read is ever shown as that range: another week's
// bookings never stand in for this one's. What carries across a change of
// range is the venue's frame (its rooms, changeover rules and the
// venue-wide decisions list), so the board keeps its rooms while a week
// loads (roadmap N3). A range read in the last few minutes, visited or read
// ahead as a neighbour, shows at once and is read again at the same moment.
// A refresh that fails keeps what is on screen and says when, and the next
// refresh reads the range again. A read answered 401 while the person is
// still signed in is such a failure (see refusalOf). One the server refuses
// (403: no longer allowed at the venue; or 401 with nobody signed in any
// more) keeps nothing read for the venue. Stale requests are aborted on range
// change and unmount.
// ---------------------------------------------------------------------------

export type CalendarStatus = "loading" | "ready" | "error";

/** A range read this recently shows at once when the board comes to it,
 *  while it is read again. An older read waits for the new one. */
export const CALENDAR_REUSE_MS = 5 * 60_000;
/** After a range on screen has been read again, how long the board stays calm
 *  before its neighbours are too. Changes come in bursts, and each would
 *  otherwise cost three reads of the venue's diary for one. */
export const NEIGHBOUR_CALM_MS = 5_000;
/** Reads kept for a return: the range on screen, its neighbours and a few
 *  just left. */
const CALENDAR_KEEP = 8;

interface StoredRead {
  readonly venueId: string;
  readonly response: CalendarResponse;
  readonly readAtMs: number;
  /** The number the read that gave it took as it set out. */
  readonly readNumber: number;
  /** Which read to land it was, counted from the board's opening: whether it
   *  landed since the board came to a range is told by this, never by the
   *  device's clock, which can be set back in between. */
  readonly landed: number;
  /** Something has changed since that may have touched its week. It is not
   *  shown when the board comes to it, and is read ahead again; until then it
   *  is still the best there is for what lies past the shown range's edges. */
  readonly outdated?: true;
}

/** Whether a read is recent enough by the device's clock. One the clock puts
 *  in the future says the clock was set back since: its age is not known, so
 *  it is not recent. */
function readWithin(readAtMs: number, sinceMs: number, atMs: number): boolean {
  return readAtMs <= atMs && readAtMs >= atMs - sinceMs;
}

interface Failure {
  readonly key: string;
  readonly message: string;
  readonly atMs: number;
  /** The server refused the venue's diary (see `refused`). */
  readonly refused: Refusal | null;
}

/** 401: the read was answered "not signed in" and nobody is signed in any
 *  more. 403: the person may no longer read the venue's diary. */
export type Refusal = 401 | 403;

/** Whether a failed read was the server refusing the venue's diary, rather
 *  than a read that failed on its way. A 401 while someone is still signed in
 *  is one that failed on its way: the request went without a token because
 *  the sign-in provider could not be reached for a moment, or with one that
 *  expired on a slow connection or while the laptop slept. A session that has
 *  really ended leaves nobody signed in, and only then is a 401 a refusal
 *  (the rule lib/event-kind-record.ts keeps for its own writes). */
function refusalOf(caught: unknown): Refusal | null {
  if (!(caught instanceof ApiError)) return null;
  if (caught.status === 401) return useAuthStore.getState().user === null ? 401 : null;
  return caught.status === 403 ? 403 : null;
}

export interface UseCalendarResult {
  /** This range's read model, or null until it has been read. */
  readonly data: CalendarResponse | null;
  /** When `data` was read. */
  readonly readAtMs: number | null;
  /** The number of the read that gave `data`. Reads are numbered as they set
   *  out, so a read begun before some moment can be told from one begun after
   *  it, whatever the device's clock does. */
  readonly readNumber: number | null;
  /** The number of the latest read to have set out, landed or not. */
  readonly latestReadNumber: () => number;
  /** How many reads of the range on screen have set out. One read ahead for a
   *  neighbour is not among them. */
  readonly readsSetOut: () => number;
  /** The neighbours' own reads the board holds for this venue, read ahead or
   *  visited. Never shown as this range: what lies just past its edges is
   *  judged from them (the next morning, for a booking dragged across
   *  midnight on the Day view). After a change they are the last read of each
   *  until it has been read again. */
  readonly ahead: readonly CalendarResponse[];
  /** The venue's latest read of any range. Its rooms, changeover rules and
   *  decisions due stay on screen while another range loads; its entries
   *  and conflicts belong to that other range and are never shown as this
   *  one's. Null before the venue's first read. */
  readonly frame: CalendarResponse | null;
  readonly status: CalendarStatus;
  /** Why this range could not be read (status "error"). */
  readonly error: string | null;
  /** A refresh of the range on screen failed at this instant; the board
   *  keeps what it last read. */
  readonly refreshFailedAtMs: number | null;
  /** The server refused the venue's diary. Unlike a read that fails on its
   *  way, nothing read before is kept then: not the range on screen, not the
   *  ranges kept for a return, not the frame. Null otherwise. */
  readonly refused: Refusal | null;
  readonly isRefreshing: boolean;
  /** Reads the range again. Anything it prompts can touch any week, so no
   *  other range kept for a return is shown on one. */
  readonly refetch: () => void;
  /** As refetch, and settles once a read set out after it has landed or
   *  failed (or the board has gone), so the live socket says Live only once
   *  the board holds what was committed before it subscribed. Never rejects. */
  readonly refetchAndWait: () => Promise<void>;
}

/** A refetchAndWait waiting for a read of at least its generation to end. */
interface Waiter {
  readonly generation: number;
  readonly settle: () => void;
}

function settleWaiters(waiters: { current: readonly Waiter[] }, upTo: number): void {
  const due = waiters.current.filter((waiter) => waiter.generation <= upTo);
  if (due.length === 0) return;
  waiters.current = waiters.current.filter((waiter) => waiter.generation > upTo);
  for (const waiter of due) waiter.settle();
}

const NO_READS: ReadonlyMap<string, StoredRead> = new Map();
const NO_NEIGHBOURS: readonly BoardRange[] = [];
const NO_AHEAD: readonly CalendarResponse[] = [];

export function calendarKey(venueId: string | null, range: BoardRange): string {
  return `${venueId ?? "none"}:${String(range.fromMs)}:${String(range.toMs)}`;
}

function remember(reads: ReadonlyMap<string, StoredRead>, key: string, read: StoredRead): ReadonlyMap<string, StoredRead> {
  const next = new Map(reads);
  // Re-inserted, so the map's order is oldest read first.
  next.delete(key);
  next.set(key, read);
  for (const oldest of next.keys()) {
    if (next.size <= CALENDAR_KEEP) break;
    next.delete(oldest);
  }
  return next;
}

function read(venueId: string, range: BoardRange, signal: AbortSignal): Promise<CalendarResponse> {
  return getCalendar(venueId, new Date(range.fromMs).toISOString(), new Date(range.toMs).toISOString(), signal);
}

export function useCalendar(
  venueId: string | null,
  range: BoardRange,
  /** Ranges to read ahead once this one is on screen, most likely first. */
  neighbours: readonly BoardRange[] = NO_NEIGHBOURS,
  /** False while it is not certain that this is the range to show: it is read,
   *  and counts as loading until it is. */
  certain = true,
): UseCalendarResult {
  const [reads, setReads] = useState<ReadonlyMap<string, StoredRead>>(NO_READS);
  // The venue's latest read of any range. Kept apart from `reads`, which a
  // refetch empties, so a retry never takes the rooms away.
  const [latest, setLatest] = useState<StoredRead | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [revision, setRevision] = useState(0);
  const requestKey = calendarKey(venueId, range);
  // Known as the board is drawn, so that beginning to read draws nothing anew.
  const [fetchingKey, setFetchingKey] = useState<string | null>(venueId === null ? null : requestKey);
  const keyRef = useRef(requestKey);
  keyRef.current = requestKey;
  const certainRef = useRef(certain);
  certainRef.current = certain;
  const readsRef = useRef(reads);
  readsRef.current = reads;
  // Counts refetches. A read ahead that set out before one may have read a
  // week the change touched, so it is not kept.
  const generationRef = useRef(0);
  // Numbers every read as it sets out (see readNumber).
  const readCountRef = useRef(0);
  // Counts the reads of the range on screen as they set out.
  const ownReadCountRef = useRef(0);
  // Counts every read as it lands (see StoredRead.landed).
  const landedCountRef = useRef(0);
  // refetchAndWait promises, each settled by the first read of the range on
  // screen set out at or after its refetch that lands or fails.
  const waitersRef = useRef<readonly Waiter[]>([]);

  // When the board came to this range. A read from shortly before then can
  // be shown at once; the decision holds for the whole visit, so a board
  // left open for an hour does not blank when its own read ages.
  const [arrival, setArrival] = useState(() => ({ key: requestKey, atMs: Date.now(), landed: 0 }));
  let arrived = arrival;
  if (arrival.key !== requestKey) {
    arrived = { key: requestKey, atMs: Date.now(), landed: landedCountRef.current };
    setArrival(arrived);
    if (venueId !== null) setFetchingKey(requestKey);
    // A failure belongs to the visit it happened in.
    if (failure !== null) setFailure(null);
  }

  // The server refused the venue's diary: everything read for it goes, and
  // the board says why on the range it is on. A read ahead still on its way
  // belongs to the reads let go: it is not kept, even when it lands before
  // the board has rendered the refusal.
  const letGo = useCallback((key: string, message: string, refused: Refusal) => {
    generationRef.current += 1;
    setReads(NO_READS);
    setLatest(null);
    setFailure({ key, message, atMs: Date.now(), refused });
  }, []);

  // Read before the browser draws the board: an answer that was asked for at
  // the press (lib/staff-questions-ahead.ts) and is here already is then
  // mostly in the board's first picture. The empty board would otherwise be
  // laid out and painted first, and the full one after it.
  useLayoutEffect(() => {
    const generation = generationRef.current;
    if (venueId === null) {
      // No venue, no read: nothing is left waiting for one.
      settleWaiters(waitersRef, generation);
      return;
    }
    const controller = new AbortController();
    const key = requestKey;
    setFetchingKey(key);
    // A retry starts clean: while it runs the board says it is reading,
    // not that the last attempt failed.
    setFailure((previous) => (previous?.key === key ? null : previous));
    readCountRef.current += 1;
    ownReadCountRef.current += 1;
    const readNumber = readCountRef.current;
    read(venueId, range, controller.signal)
      .then((response) => {
        if (controller.signal.aborted) return;
        landedCountRef.current += 1;
        const stored: StoredRead = { venueId, response, readAtMs: Date.now(), readNumber, landed: landedCountRef.current };
        const show = (): void => {
          setReads((previous) => remember(previous, key, stored));
          setLatest(stored);
          setFetchingKey((current) => (current === key ? null : current));
        };
        // The board's very first is drawn at once and not a task later, which would be after that picture. Not one
        // that may not be shown yet: that would draw the board for nothing.
        if (stored.landed === 1 && certainRef.current) flushSync(show);
        else show();
        settleWaiters(waitersRef, generation);
      })
      .catch((caught: unknown) => {
        if (controller.signal.aborted) return;
        const message = caught instanceof ApiError ? caught.message : "Unexpected error";
        const refused = refusalOf(caught);
        if (refused === null) setFailure({ key, message, atMs: Date.now(), refused });
        else letGo(key, message, refused);
        setFetchingKey((current) => (current === key ? null : current));
        settleWaiters(waitersRef, generation);
      });
    return () => {
      controller.abort();
    };
    // `range` is identified by `requestKey`.
  }, [venueId, requestKey, revision, letGo]);

  const stored = reads.get(requestKey);
  // Landed since the board came here: this visit's own read, whatever the
  // clock says. One from before is judged by its age.
  const ownRead = stored !== undefined && stored.landed > arrived.landed;
  const data = certain && venueId !== null && stored !== undefined
    && (ownRead || (stored.outdated !== true && readWithin(stored.readAtMs, CALENDAR_REUSE_MS, arrived.atMs)))
    ? stored.response
    : null;
  const fetching = fetchingKey === requestKey;

  // Read the neighbours ahead once this range is on screen and settled, so
  // Earlier and Later open at once. Settled means read during this visit: a
  // range shown from a read ahead is still being read again, and reading on
  // from it would start a read the next render aborts. A read ahead that
  // fails says nothing: the visit reads the range itself. One the server
  // refuses lets go of the venue's diary, as the range's own would. When the
  // range has been read again on the same visit, they wait for some calm.
  const neighbourKey = neighbours.map((neighbour) => calendarKey(venueId, neighbour)).join("|");
  const settled = data !== null && !fetching && stored !== undefined && ownRead ? stored.landed : null;
  const neighboursRef = useRef(neighbours);
  neighboursRef.current = neighbours;
  // The read of the range each visit's neighbours were first read after.
  const firstSettledRef = useRef<{ readonly visit: string; readonly settled: number } | null>(null);
  useEffect(() => {
    if (venueId === null || settled === null) return;
    const controller = new AbortController();
    const generation = generationRef.current;
    const readAhead = (): void => {
      for (const neighbour of neighboursRef.current) {
        const key = calendarKey(venueId, neighbour);
        const known = readsRef.current.get(key);
        if (known !== undefined && known.outdated !== true && readWithin(known.readAtMs, CALENDAR_REUSE_MS / 2, Date.now())) continue;
        readCountRef.current += 1;
        const readNumber = readCountRef.current;
        read(venueId, neighbour, controller.signal)
          .then((response) => {
            if (controller.signal.aborted || generationRef.current !== generation) return;
            landedCountRef.current += 1;
            const stored: StoredRead = { venueId, response, readAtMs: Date.now(), readNumber, landed: landedCountRef.current };
            setReads((previous) => remember(previous, key, stored));
            setLatest(stored);
          })
          .catch((caught: unknown) => {
            const refused = refusalOf(caught);
            if (refused === null || controller.signal.aborted) return;
            letGo(keyRef.current, caught instanceof ApiError ? caught.message : "Unexpected error", refused);
          });
      }
    };
    const visit = `${requestKey}|${neighbourKey}`;
    const first = firstSettledRef.current;
    let calm: number | null = null;
    if (first !== null && first.visit === visit && first.settled !== settled) {
      calm = window.setTimeout(readAhead, NEIGHBOUR_CALM_MS);
    } else {
      firstSettledRef.current = { visit, settled };
      readAhead();
    }
    return () => {
      if (calm !== null) window.clearTimeout(calm);
      controller.abort();
    };
  }, [venueId, requestKey, settled, neighbourKey, letGo]);

  const frame = venueId !== null && latest !== null && latest.venueId === venueId ? latest.response : null;
  // The neighbours' reads, by the keys made for this venue above: another
  // venue's reads never match them.
  const ahead = useMemo(() => (neighbourKey === "" ? NO_AHEAD : neighbourKey.split("|").flatMap((key) => {
    const kept = reads.get(key);
    return kept === undefined ? [] : [kept.response];
  })), [reads, neighbourKey]);

  const refetch = useCallback(() => {
    generationRef.current += 1;
    const current = keyRef.current;
    setReads((previous) => {
      const next = new Map<string, StoredRead>();
      for (const [key, kept] of previous) next.set(key, key === current ? kept : { ...kept, outdated: true });
      return next;
    });
    setRevision((value) => value + 1);
  }, []);

  const latestReadNumber = useCallback((): number => readCountRef.current, []);
  const readsSetOut = useCallback((): number => ownReadCountRef.current, []);

  const refetchAndWait = useCallback((): Promise<void> => {
    refetch();
    const generation = generationRef.current;
    return new Promise<void>((resolve) => {
      waitersRef.current = [...waitersRef.current, { generation, settle: resolve }];
    });
  }, [refetch]);

  // A board that has gone settles whatever still waits on it.
  useEffect(() => () => { settleWaiters(waitersRef, Number.POSITIVE_INFINITY); }, []);

  const currentFailure = failure !== null && failure.key === requestKey ? failure : null;
  return {
    data,
    readAtMs: data === null ? null : stored?.readAtMs ?? null,
    readNumber: data === null ? null : stored?.readNumber ?? null,
    latestReadNumber,
    readsSetOut,
    ahead,
    frame,
    status: data !== null ? "ready" : currentFailure !== null ? "error" : "loading",
    error: data === null && currentFailure !== null ? currentFailure.message : null,
    refreshFailedAtMs: data !== null && currentFailure !== null ? currentFailure.atMs : null,
    refused: currentFailure?.refused ?? null,
    isRefreshing: data !== null && fetching,
    refetch,
    refetchAndWait,
  };
}
