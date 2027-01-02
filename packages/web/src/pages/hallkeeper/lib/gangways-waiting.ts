import { useEffect, useRef, useState } from "react";
import type { GangwaysWaiting, GangwaysWaitingLayout } from "@omnitwin/types";
import { ApiError } from "../../../api/client.js";
import { getGangwaysWaiting } from "../../../api/gangways-on-the-floor.js";
import { formatLongDay } from "../../diary/lib/board-time.js";

// ---------------------------------------------------------------------------
// The tight gangways that wait for a decision, for one line on the Day Board.
//
// A planner sends a layout at any hour, and its gangways wait until somebody
// decides on them. The board asks which layouts have one: in the same moment as
// it asks for the day, then every minute while it is in view, when it is shown
// again, when the device comes back online and whenever the day is read again.
// A read that fails keeps what was last known. Refused, or asked of a server
// from before this, there is nothing to say and nothing is said.
// ---------------------------------------------------------------------------

export const GANGWAYS_WAITING_INTERVAL_MS = 60_000;

export interface GangwaysWaitingRead {
  /** The first answer is there, whatever it was; so it is where nothing is asked. */
  readonly answered: boolean;
  /** What waits as last read; null while it is not known, and where nothing waits. */
  readonly waiting: GangwaysWaiting | null;
}
const NOT_ASKED: GangwaysWaitingRead = { answered: true, waiting: null };
const NOT_YET: GangwaysWaitingRead = { answered: false, waiting: null };

interface Known { readonly by: string; readonly read: GangwaysWaitingRead }

/**
 * `by` names who asks and of which venue, null for nobody: what one person was
 * told is not shown to the next. `day` is anything that changes when the day has
 * been read anew.
 */
export function useGangwaysWaiting(by: string | null, day: unknown): GangwaysWaitingRead {
  const [known, setKnown] = useState<Known | null>(null);
  const readAgain = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (by === null) return undefined;
    let controller = new AbortController();
    const take = (next: (before: GangwaysWaiting | null) => GangwaysWaiting | null): void => {
      setKnown((before) => {
        const was = before?.by === by ? before : null, waiting = next(was?.read.waiting ?? null);
        // The same news is the same value: a press on the board holds back only what differs (useNotUnderAPress).
        return was !== null && JSON.stringify(was.read.waiting) === JSON.stringify(waiting) ? was : { by, read: { answered: true, waiting } };
      });
    };
    const read = (): void => {
      // A newer read always wins.
      controller.abort();
      controller = new AbortController();
      const { signal } = controller;
      getGangwaysWaiting(signal).then(
        (waiting) => { if (!signal.aborted) take(() => waiting.layouts.length === 0 ? null : waiting); },
        (failure: unknown) => {
          if (signal.aborted) return;
          const notTold = failure instanceof ApiError && (failure.status === 403 || failure.status === 404);
          take((before) => notTold ? null : before);
        },
      );
    };
    const readInView = (): void => { if (document.visibilityState === "visible") read(); };
    readAgain.current = read;
    read();
    const timer = window.setInterval(readInView, GANGWAYS_WAITING_INTERVAL_MS);
    document.addEventListener("visibilitychange", readInView);
    window.addEventListener("online", read);
    return () => {
      controller.abort();
      readAgain.current = null;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", readInView);
      window.removeEventListener("online", read);
    };
  }, [by]);

  // The day's first answer was asked for together with the first of these, which is not asked for twice.
  const dayWas = useRef(day);
  useEffect(() => {
    const before = dayWas.current;
    dayWas.current = day;
    if (before !== null && before !== day) readAgain.current?.();
  }, [day]);

  if (by === null) return NOT_ASKED;
  return known?.by === by ? known.read : NOT_YET;
}

/** "2 gangways wait for your decision". */
export function gangwaysWaitWords(count: number): string {
  return count === 1 ? "1 gangway waits for your decision" : `${String(count)} gangways wait for your decision`;
}

/** Whose they are: "Anderson wedding, Saturday 9 January, Grand Hall". */
export function gangwaysWhoseWords(layout: GangwaysWaitingLayout, nowMs: number, timeZone: string): string {
  return [
    layout.name,
    layout.startsAt === null ? "no day recorded" : formatLongDay(Date.parse(layout.startsAt), nowMs, timeZone),
    ...(layout.roomName === null ? [] : [layout.roomName]),
  ].join(", ");
}

/** Where they are decided. */
export function gangwaysAddress(configurationId: string): string {
  return `/hallkeeper/gangways/${configurationId}`;
}
