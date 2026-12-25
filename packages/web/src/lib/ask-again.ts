import { useCallback, useEffect, useMemo, useRef } from "react";
import { z } from "zod";
import { ApiError } from "../api/client.js";

/** The longest the server's limit of requests a minute can last. */
const LONGEST_WAIT_SECONDS = 60;
/** Pages refused together are told the same moment; they do not all ask in it. */
const SPREAD_MS = 3_000;

const WaitSchema = z.object({ retryAfterSeconds: z.number().int().positive().max(LONGEST_WAIT_SECONDS) });

/** How long until the server answers a read it refused for coming too often:
 *  what it said, or its whole minute where it said nothing. Null for any other
 *  failure, which waiting is not known to mend. */
export function mayAskAgainInMs(error: unknown): number | null {
  if (!(error instanceof ApiError) || error.status !== 429) return null;
  const told = WaitSchema.safeParse(error.details);
  return (told.success ? told.data.retryAfterSeconds : LONGEST_WAIT_SECONDS) * 1_000;
}

export interface AskAgain {
  /** The read failed: if it was refused for coming too often, `ask` runs once
   *  when the server allows it. Not after that second try fails too: the page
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
    const waitMs = mayAskAgainInMs(error);
    if (waitMs === null || askedForRef.current === of) return;
    callOff();
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      askedForRef.current = of;
      askRef.current();
    }, waitMs + Math.random() * SPREAD_MS);
  }, [callOff]);
  useEffect(() => callOff, [callOff]);
  return useMemo(() => ({ failed, landed, callOff }), [failed, landed, callOff]);
}
