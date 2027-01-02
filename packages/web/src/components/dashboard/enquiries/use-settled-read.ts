import { useCallback, useEffect, useRef, useState } from "react";

// ---------------------------------------------------------------------------
// A read that follows what somebody is typing: asked once it has settled, let
// go when it changes, and used only for the words it was asked about. One that
// never answers is given up, so that nobody waits on it.
// ---------------------------------------------------------------------------

export interface SettledRead<T> {
  /** off: nothing to ask; waiting: about to ask, or asked and not answered. */
  readonly status: "off" | "waiting" | "ready" | "failed";
  /** The answer for what is asked now; never an earlier one's. */
  readonly value: T | null;
  /** Asks again at once, also for what is already answered. */
  readonly again: () => void;
}

/** How long an answer is waited for. */
export const READ_GIVE_UP_MS = 10_000;

interface Answered<T> {
  readonly key: string;
  readonly value: T | null;
}

/** `key` names what is asked, null for nothing. `read` is asked with the key. */
export function useSettledRead<T>(
  key: string | null, read: (key: string, signal: AbortSignal) => Promise<T>, settleMs: number,
): SettledRead<T> {
  const [answered, setAnswered] = useState<Answered<T> | null>(null);
  const [attempt, setAttempt] = useState(0);
  const readRef = useRef(read);
  useEffect(() => { readRef.current = read; });
  const askedAttempt = useRef(0);

  useEffect(() => {
    if (key === null) return;
    // Asked for again, rather than changed: there is nothing to wait for.
    const wait = askedAttempt.current === attempt ? settleMs : 0;
    askedAttempt.current = attempt;
    const controller = new AbortController();
    let giveUp: number | undefined;
    const timer = window.setTimeout(() => {
      giveUp = window.setTimeout(() => {
        controller.abort();
        setAnswered({ key, value: null });
      }, READ_GIVE_UP_MS);
      readRef.current(key, controller.signal)
        .then((value) => { if (!controller.signal.aborted) setAnswered({ key, value }); })
        .catch(() => { if (!controller.signal.aborted) setAnswered({ key, value: null }); })
        .finally(() => { window.clearTimeout(giveUp); });
    }, wait);
    return () => {
      window.clearTimeout(timer);
      window.clearTimeout(giveUp);
      controller.abort();
      // An answer belongs to the visit it was asked in: the same words typed
      // again are asked again.
      setAnswered(null);
    };
  }, [key, attempt, settleMs]);

  const again = useCallback((): void => { setAttempt((count) => count + 1); }, []);
  if (key === null) return { status: "off", value: null, again };
  if (answered === null || answered.key !== key) return { status: "waiting", value: null, again };
  return { status: answered.value === null ? "failed" : "ready", value: answered.value, again };
}
