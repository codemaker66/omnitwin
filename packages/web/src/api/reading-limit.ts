// ---------------------------------------------------------------------------
// A reading that nobody answers comes to an end.
//
// A line can go dead without a word: a lift, a train, a router that starts
// again. Chrome and Edge then wait for good, and a page that only wants to
// read says "Loading…" with nothing to press.
//
// So a reading gives up when nothing has come for READING_LIMIT_MS, be it the
// start of an answer or more of one that has begun. Each piece that arrives
// starts the time again, so an answer on a slow line is never cut off. The
// reading then fails as one without a connection does (api/client.ts), and
// the page says so with a way to try again.
//
// Only a reading. A change may have been made although no answer came: how
// long to wait for it, and what to say then, is for the screen that sent it.
// ---------------------------------------------------------------------------

/**
 * Past the server's own limit: it drops a request on which it has written
 * nothing for 30 seconds (SOCKET_IDLE_TIMEOUT_MS in packages/api src/index.ts),
 * so nothing more can be coming.
 */
export const READING_LIMIT_MS = 35_000;

/** A timer this late means that the page was asleep: a locked phone, a closed laptop. */
const ASLEEP_MS = 5_000;

export interface ReadingLimit {
  /** For the request: it stops when the caller stops it, and when the time is over. */
  readonly signal: AbortSignal;
  /** Something has come: the time starts again. */
  readonly heard: () => void;
  /** Whether the time ended the reading, and not its caller. */
  readonly ranOut: () => boolean;
  /** The reading is over: no timer and no listener is left. */
  readonly end: () => void;
}

export function limitReading(caller: AbortSignal | undefined): ReadingLimit {
  const stop = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let ranOut = false;
  const byCaller = (): void => { stop.abort(caller?.reason); };
  const heard = (): void => {
    clearTimeout(timer);
    const due = Date.now() + READING_LIMIT_MS;
    timer = setTimeout(() => {
      // The answer may have come while the page slept, and it is handed over
      // only now that the page is awake: this is not the moment to give up.
      if (Date.now() - due > ASLEEP_MS) { heard(); return; }
      ranOut = true;
      stop.abort();
    }, READING_LIMIT_MS);
  };
  if (caller?.aborted === true) byCaller();
  else caller?.addEventListener("abort", byCaller, { once: true });
  heard();
  return {
    signal: stop.signal,
    heard,
    ranOut: () => ranOut,
    end: () => {
      clearTimeout(timer);
      caller?.removeEventListener("abort", byCaller);
    },
  };
}
