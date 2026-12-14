// ---------------------------------------------------------------------------
// Shared read — one answer for every reader of the same public resource
// within a short window (T-685, after X Engineering's rebuild of x.com).
//
// The planner starts its first reads when its address is recognised, while
// its own code is still downloading, and its bootstrap reads the same things
// once that code has run. A reader joins a read still in flight, and a read
// that arrived within maxAgeMs is given again; after that, the next reader
// loads afresh. A failure is never given again: readers already joined see
// it, the next one loads. clear() forgets everything (something was written),
// and a read it forgot cannot change what is held when it settles.
//
// Wider than a one-shot handoff (one-shot-handoff.ts): any number of readers
// and keys. Narrower than a cache: an age limit counted from the answer, and
// nothing kept that failed.
// ---------------------------------------------------------------------------

export interface SharedRead<T> {
  /** The read for `key` still in flight or arrived within maxAgeMs, else a new load(). */
  readonly read: (key: string, load: () => Promise<T>) => Promise<T>;
  /** Forget every read; callers already holding one keep it. */
  readonly clear: () => void;
}

interface HeldRead<T> {
  readonly answer: Promise<T>;
  /** When the answer arrived; null while it is in flight. */
  arrivedAt: number | null;
}

export function createSharedRead<T>(maxAgeMs: number, now: () => number = () => Date.now()): SharedRead<T> {
  const held = new Map<string, HeldRead<T>>();
  return {
    read: (key, load) => {
      const current = held.get(key);
      if (current !== undefined && (current.arrivedAt === null || now() - current.arrivedAt <= maxAgeMs)) {
        return current.answer;
      }
      let answer: Promise<T>;
      try {
        answer = load();
      } catch (error: unknown) {
        return Promise.reject(error instanceof Error ? error : new Error(String(error)));
      }
      const entry: HeldRead<T> = { answer, arrivedAt: null };
      held.set(key, entry);
      // Only the entry still held may change: a read clear() forgot never comes back.
      void answer.then(
        () => { if (held.get(key) === entry) entry.arrivedAt = now(); },
        () => { if (held.get(key) === entry) held.delete(key); },
      );
      return answer;
    },
    clear: () => { held.clear(); },
  };
}
