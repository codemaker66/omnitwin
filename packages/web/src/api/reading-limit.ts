import { API_URL } from "../config/env.js";

// ---------------------------------------------------------------------------
// A reading that nobody answers comes to an end.
//
// A line can go dead without a word: a lift, a train, a router that starts
// again. Chrome and Edge then wait for good, and a page that only wants to
// read says "Loading…" with nothing to press.
//
// They look whether a line still lives only when something new is asked of it
// more than ten seconds after its last byte. Ten seconds later they drop it,
// and ask everything that was open on it again by themselves. So a reading
// that has been silent for LOOK_AFTER_MS asks something tiny, and the page
// opens after some twenty seconds with nothing pressed.
//
// Where that does not help, a reading gives up when nothing has come for
// READING_LIMIT_MS, be it the start of an answer or more of one that has
// begun. Each piece that arrives starts the time again, so an answer on a slow
// line is never cut off. The reading then fails as one without a connection
// does (api/client.ts), and the page says so with a way to try again.
//
// Only a reading. A change may have been made although no answer came: how
// long to wait for it, and what to say then, is for the screen that sent it.
//
// Every reading through api/client.ts has this limit.
// ---------------------------------------------------------------------------

/**
 * Past the server's own limit: it drops a request on which it has written
 * nothing for 30 seconds (SOCKET_IDLE_TIMEOUT_MS in packages/api src/index.ts),
 * so nothing more can be coming.
 */
export const READING_LIMIT_MS = 35_000;

/** A timer this late means that the page was asleep: a locked phone, a closed laptop. */
const ASLEEP_MS = 5_000;

/** Not ten seconds: just then the browser does not look yet. */
export const LOOK_AFTER_MS = 11_000;
/** And again while the silence lasts: a byte of another answer may have come later than a reading knows. */
export const LOOK_AGAIN_MS = 5_000;

/** The readings that wait, the longest first: that one asks for all of them. */
const waiting = new Set<symbol>();

/** Changes on their way that carry no Idempotency-Key. */
let changesWithoutKey = 0;

/**
 * Says that a change without an Idempotency-Key is on its way, until the
 * function handed back is called. With everything else on a dead line the
 * browser asks a change again too, and without a key the API may make it
 * twice. So for as long no reading has the line looked at.
 */
export function changeWithoutKey(): () => void {
  changesWithoutKey += 1;
  return () => { changesWithoutKey -= 1; };
}

/** Asks the API what costs it nothing; the answer is of no interest. */
async function askSomethingTiny(): Promise<void> {
  const answer = await fetch(`${API_URL}/health/live`, { cache: "no-store" });
  await answer.arrayBuffer();
}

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
  const me = Symbol("reading");
  let timer: ReturnType<typeof setTimeout> | undefined;
  let looking: ReturnType<typeof setTimeout> | undefined;
  let ranOut = false;
  const byCaller = (): void => { stop.abort(caller?.reason); };
  const lookIn = (ms: number): void => {
    clearTimeout(looking);
    looking = setTimeout(() => {
      const [longest] = waiting;
      if (longest === me && changesWithoutKey === 0) askSomethingTiny().catch(() => undefined);
      lookIn(LOOK_AGAIN_MS);
    }, ms);
  };
  const heard = (): void => {
    lookIn(LOOK_AFTER_MS);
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
  waiting.add(me);
  heard();
  return {
    signal: stop.signal,
    heard,
    ranOut: () => ranOut,
    end: () => {
      waiting.delete(me);
      clearTimeout(looking);
      clearTimeout(timer);
      caller?.removeEventListener("abort", byCaller);
    },
  };
}

/** Settles as `work` does, or fails as a stopped request does: for a wait that does not end with the signal by itself. */
export function untilStopped<T>(work: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (signal === undefined) return work;
  return new Promise((resolve, reject) => {
    const stop = (): void => { reject(signal.reason instanceof Error ? signal.reason : new DOMException("Stopped", "AbortError")); };
    signal.addEventListener("abort", stop, { once: true });
    void work.then(resolve, reject).finally(() => { signal.removeEventListener("abort", stop); });
    if (signal.aborted) stop();
  });
}

/** An answer's JSON, taken in piece by piece: `heard` is told of each. */
export async function readJson(res: Response, signal: AbortSignal | undefined, heard: () => void): Promise<unknown> {
  const pieces = res.body?.getReader();
  if (pieces === undefined) return res.json();
  const words = new TextDecoder();
  let said = "";
  try {
    for (;;) {
      const { done, value } = await untilStopped(pieces.read(), signal);
      if (done) return JSON.parse(said + words.decode());
      heard();
      said += words.decode(value, { stream: true });
    }
  } catch (cause) {
    // An answer that was asked for ahead does not end with this signal.
    void pieces.cancel().catch(() => undefined);
    throw cause;
  }
}
