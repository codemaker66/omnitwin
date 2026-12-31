// ---------------------------------------------------------------------------
// How often each key has been counted in the minute that runs for it.
//
// The request limiter (@fastify/rate-limit) keeps its counts in a store of its
// own, out of reach of anything that is not a request. A sign-in on a live line
// is a message, and draws on the same count as the requests of whoever sends
// it, so the limiter is given this store and the lines count in it too
// (rate-limits.ts). A key's minute begins with the first that is counted and
// is not made longer by what comes after, as in the library's.
//
// Each call is told its own place in the count. The library's store hands out
// one record that goes on counting: requests that have waited together and are
// let go in the same moment would all read the last number, and all would be
// refused instead of the surplus.
// ---------------------------------------------------------------------------

const MINUTE_MS = 60_000;
/** As many as the library's own store holds; the one longest unused goes first. */
const MAX_KEYS = 5_000;

interface Running {
  count: number;
  readonly endsAtMs: number;
}

export interface Counted {
  /** Which one in the running minute this was. */
  readonly current: number;
  /** How long that minute still has, in milliseconds. */
  readonly ttl: number;
}

export function dropOldest(entries: Map<string, unknown>, most: number): void {
  while (entries.size > most) {
    const oldest = entries.keys().next();
    if (oldest.done === true) break;
    entries.delete(oldest.value);
  }
}

export class MinuteCounts {
  private readonly running = new Map<string, Running>();

  constructor(private readonly now: () => number = () => Date.now()) {}

  /** Counts one more. */
  add(key: string, windowMs: number = MINUTE_MS): Counted {
    const nowMs = this.now();
    const known = this.running.get(key);
    const minute = known !== undefined && known.endsAtMs > nowMs ? known : { count: 0, endsAtMs: nowMs + windowMs };
    minute.count += 1;
    this.running.delete(key);
    this.running.set(key, minute);
    dropOldest(this.running, MAX_KEYS);
    return { current: minute.count, ttl: minute.endsAtMs - nowMs };
  }

  /** Whether that many have been counted already. Counts nothing. */
  reached(key: string, most: number): boolean {
    const minute = this.running.get(key);
    return minute !== undefined && minute.endsAtMs > this.now() && minute.count >= most;
  }

  /** `add` in the words of the library, which gives the window's length. */
  incr(key: string, told: (error: Error | null, counted?: Counted) => void, windowMs?: number): void {
    told(null, this.add(key, windowMs));
  }

  /** The counts of a route, or of a limiter, that has a number of its own. */
  child(): MinuteCounts {
    return new MinuteCounts(this.now);
  }
}
