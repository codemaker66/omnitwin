import { useCallback, useEffect, useRef, useState } from "react";

// ---------------------------------------------------------------------------
// A read of something that may still be on its way: an enquiry's letters, the
// email of its decision (T-1025).
//
// Read a quarter of a second after the enquiry is shown, so that stepping
// through with J and K reads only where the person stops; again when the page
// is looked at again after a while, when the connection is back, and when it is
// asked for. While an email is on its way it is read every ten seconds, for a
// minute and a half at most: by then the API knows what became of it. A read
// that fails takes nothing away.
// ---------------------------------------------------------------------------

export const WATCH_SETTLE_MS = 250;
/** Looked at again, it is read only when what is known is older than this. */
export const WATCH_FRESH_MS = 30_000;
export const WATCH_AGAIN_MS = 10_000;
export const WATCH_AT_MOST = 9;

export interface WatchedRead<T> {
  /** off: nothing to read; waiting: the quarter second before the first read; reading: the first read is out;
   *  ready: something is known; failed: nothing could be read, also while it is tried again. */
  readonly status: "off" | "waiting" | "reading" | "ready" | "failed";
  readonly value: T | null;
  /** A read is out. */
  readonly reading: boolean;
  /** Reads again at once. */
  readonly again: () => void;
  /** What an answer to something else says of it. A read that set out before knew less, and is let go. */
  readonly take: (change: (known: T) => T) => void;
  /** A whole reading made elsewhere on the page. It stands for one of its own, and one that is out is let go. */
  readonly put: (value: T) => void;
}

interface Known<T> {
  readonly key: string;
  readonly value: T;
}

/** `key` names what is read, null for nothing. `onItsWay` is one function for the life of the page. `settleMs`: how long a
 *  new key waits, none for a page that waits itself until the person has stopped. */
export function useWatchedRead<T>(
  key: string | null, read: (signal: AbortSignal) => Promise<T>, onItsWay: (value: T) => boolean, settleMs = WATCH_SETTLE_MS,
): WatchedRead<T> {
  const [known, setKnown] = useState<Known<T> | null>(null);
  const [asks, setAsks] = useState(0);
  // The read that is out; and the last that ended, well or not, with how many have.
  const [out, setOut] = useState<string | null>(null);
  const [ended, setEnded] = useState<{ readonly key: string | null; readonly count: number }>({ key: null, count: 0 });
  const readRef = useRef(read);
  useEffect(() => { readRef.current = read; });
  const knownRef = useRef(known);
  useEffect(() => { knownRef.current = known; });
  const letGo = useRef<(() => void) | null>(null);
  const endedAtMs = useRef(0);
  const shownKey = useRef<string | null>(null);

  useEffect(() => {
    if (key === null) return;
    const settle = shownKey.current === key ? 0 : settleMs;
    shownKey.current = key;
    const controller = new AbortController();
    const end = (): void => {
      endedAtMs.current = Date.now();
      setOut(null);
      setEnded(({ count }) => ({ key, count: count + 1 }));
    };
    // Asked for, it is out at once; as the enquiry is shown, once the person has stopped at it.
    if (settle === 0) setOut(key);
    const timer = window.setTimeout(() => {
      setOut(key);
      readRef.current(controller.signal)
        .then((value) => {
          if (controller.signal.aborted) return;
          setKnown({ key, value });
          end();
        })
        .catch(() => { if (!controller.signal.aborted) end(); });
    }, settle);
    const stop = (): void => {
      window.clearTimeout(timer);
      controller.abort();
    };
    letGo.current = () => { stop(); end(); };
    return () => {
      stop();
      letGo.current = null;
      setOut(null);
    };
  }, [key, asks, settleMs]);

  const again = useCallback((): void => { setAsks((count) => count + 1); }, []);

  const take = useCallback((change: (value: T) => T): void => {
    if (key === null) return;
    // Nothing is known that it could change: the read says it.
    if (knownRef.current?.key !== key) { again(); return; }
    setKnown((before) => before === null || before.key !== key ? before : { key, value: change(before.value) });
    letGo.current?.();
  }, [key, again]);

  const put = useCallback((value: T): void => {
    if (key === null) return;
    setKnown({ key, value });
    letGo.current?.();
  }, [key]);

  useEffect(() => {
    if (key === null) return;
    const onVisible = (): void => {
      if (document.visibilityState === "visible" && Date.now() - endedAtMs.current > WATCH_FRESH_MS) again();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", again);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", again);
    };
  }, [key, again]);

  const value = known !== null && known.key === key ? known.value : null;
  const waiting = value !== null && onItsWay(value);
  const watched = useRef(0);
  useEffect(() => {
    if (!waiting) { watched.current = 0; return; }
    if (watched.current >= WATCH_AT_MOST) return;
    const timer = window.setTimeout(() => {
      watched.current += 1;
      again();
    }, WATCH_AGAIN_MS);
    return () => { window.clearTimeout(timer); };
  }, [waiting, ended, again]);

  const reading = key !== null && out === key;
  const status = key === null ? "off" : value !== null ? "ready" : ended.key === key ? "failed" : reading ? "reading" : "waiting";
  return { status, value, reading, again, take, put };
}
