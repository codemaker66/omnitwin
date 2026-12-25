import { useCallback, useEffect, useMemo, useRef } from "react";
import { ApiError } from "../api/client.js";

/** The server counts requests over a minute. How much of it is left it says in
 *  a header that a page on another origin cannot read. */
const LIMIT_WINDOW_MS = 60_000;
/** Pages refused together do not all ask again in the same moment. */
const SPREAD_MS = 3_000;

/** The server refused the read for coming too often: waiting mends it, which is
 *  not known of any other failure. */
export function wasTooOften(error: unknown): boolean {
  return error instanceof ApiError && error.status === 429;
}

export interface AskAgain {
  /** The read failed: if it was refused for coming too often, `ask` runs once
   *  a minute later. Not after that second try fails too: the page
   *  says that it could not read, and has its own way to try again. `of` names
   *  what was read, where that changes: something else has a try of its own. */
  readonly failed: (error: unknown, of?: string) => void;
  /** The read landed: the next refusal may ask again. */
  readonly landed: () => void;
  /** Whatever was going to be asked is no longer wanted, or is being asked now. */
  readonly callOff: () => void;
}

/** Asks once more, by itself, for a read that was refused for coming too often. */
export function useAskAgain(ask: () => void): AskAgain {
  const askRef = useRef(ask);
  askRef.current = ask;
  const timerRef = useRef<number | null>(null);
  const askedForRef = useRef<string | null>(null);
  const callOff = useCallback((): void => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = null;
  }, []);
  const landed = useCallback((): void => {
    askedForRef.current = null;
    callOff();
  }, [callOff]);
  const failed = useCallback((error: unknown, of = ""): void => {
    if (!wasTooOften(error) || askedForRef.current === of) return;
    callOff();
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      askedForRef.current = of;
      askRef.current();
    }, LIMIT_WINDOW_MS + Math.random() * SPREAD_MS);
  }, [callOff]);
  useEffect(() => callOff, [callOff]);
  return useMemo(() => ({ failed, landed, callOff }), [failed, landed, callOff]);
}
