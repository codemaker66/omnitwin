import type { Pool, PoolClient } from "pg";

// ---------------------------------------------------------------------------
// How long a caller may wait for a database connection (T-888).
//
// The pool holds ten connections. With all ten lent out (ten slow requests, a
// lock, a stalled link), pg's pool queued every further caller with no limit:
// a person's page never finished, the proxy gave up, and the request still ran
// later, for nobody. The limit stands here, outside the pool, around `connect`:
// the pool's own `connectionTimeoutMillis` cannot be used, because in the Neon
// driver's copy of the pool (0.10.4) a timeout during a handshake assigns
// `message` on the WebSocket's read-only ErrorEvent, a TypeError that ends the
// process, and its teardown closes a stalled socket gracefully, which never
// completes.
//
// One limit covers both waits a caller can meet: for a place in a full pool,
// and for a connection being made. It is set above a sleeping database's wake
// (about 3 s, docs/sessions/2026-11-05.md), so a first request of the morning
// is not refused. A caller still waiting when it passes is answered at once
// with ConnectionWaitRefusal and has left the queue in all but name: the pool
// keeps its place until a connection comes for it, and that connection goes
// straight back to the pool, unused, so nothing of the request runs later.
//
// Callers begin to be refused, and are answered again, as one episode: one
// line when it begins and one when it ends, with counts, never one a caller.
// ---------------------------------------------------------------------------

/**
 * A person's request: at most this long for a connection. Three times the slowest measured wake of a sleeping
 * database; a third of the API's own 30 s socket timeout, so a request that waits twice still answers before its
 * socket is dropped; and about as long as a person keeps their attention on a page that has not answered.
 */
export const PERSON_CONNECTION_WAIT_MS = 10_000;

/**
 * Scripts, the nightly clean-up and tests: nobody waits at a screen and a refusal fails a job, so the limit is
 * generous, but not without end: a connection that is never made fails its step by name.
 */
export const UNATTENDED_CONNECTION_WAIT_MS = 60_000;

/** Every connection lent out and none came free (DB_POOL_FULL); or a connection being made did not come (DB_UNREACHABLE). */
export type ConnectionWaitCode = "DB_POOL_FULL" | "DB_UNREACHABLE";

/** The answer a caller gets when no connection came within its limit. */
export class ConnectionWaitRefusal extends Error {
  readonly code: ConnectionWaitCode;
  readonly waitedMs: number;

  constructor(code: ConnectionWaitCode, waitedMs: number) {
    super(code === "DB_POOL_FULL"
      ? `No database connection came free within ${String(waitedMs)} ms`
      : `No database connection was made within ${String(waitedMs)} ms`);
    this.name = "ConnectionWaitRefusal";
    this.code = code;
    this.waitedMs = waitedMs;
  }
}

/**
 * The refusal in an error or among its causes, or null. drizzle wraps a failed one-shot query in an error of its
 * own, with the pool's answer as its cause; a transaction's connect is not wrapped.
 */
export function connectionWaitRefusalIn(error: unknown): ConnectionWaitRefusal | null {
  let current: unknown = error;
  for (let depth = 0; depth < 8; depth += 1) {
    if (current instanceof ConnectionWaitRefusal) return current;
    if (!(current instanceof Error)) return null;
    try {
      current = current.cause;
    } catch {
      return null;
    }
  }
  return null;
}

/** The pool as one episode's lines report it. */
export interface ConnectionWaitCounts {
  /** Connections lent to callers. */
  readonly lent: number;
  /** Connections being made. */
  readonly connecting: number;
  readonly idle: number;
  /** Callers in the pool's queue, refused ones included until a connection comes for them. */
  readonly queued: number;
  readonly size: number;
}

export type ConnectionWaitEvent =
  | { readonly kind: "refusing"; readonly code: ConnectionWaitCode; readonly limitMs: number; readonly counts: ConnectionWaitCounts }
  | { readonly kind: "answering"; readonly refused: number; readonly forMs: number };

/** The two lines of an episode, for a process with no request logger: fixed words and counts. */
export function logConnectionWait(event: ConnectionWaitEvent): void {
  try {
    if (event.kind === "refusing") {
      const { counts } = event;
      // eslint-disable-next-line no-console -- no request logger exists at pool scope
      console.error(`[db pool] callers refused: no connection within ${String(event.limitMs)} ms (${event.code}); `
        + `${String(counts.lent)} of ${String(counts.size)} lent, ${String(counts.connecting)} being made, `
        + `${String(counts.idle)} idle, ${String(counts.queued)} queued`);
    } else {
      // eslint-disable-next-line no-console -- no request logger exists at pool scope
      console.error(`[db pool] callers answered again: ${String(event.refused)} refused over ${String(event.forMs)} ms`);
    }
  } catch {
    // The line is lost; never a caller's answer.
  }
}

/** Starts a timer and returns what cancels it. The model of every order hands its own, to take each limit as a step. */
export type StartTimer = (run: () => void, ms: number) => () => void;

export const startRealTimer: StartTimer = (run, ms) => {
  const timer = setTimeout(run, ms);
  return () => { clearTimeout(timer); };
};

export interface ConnectionWaitTerms {
  /** The pool's size, as it was built. */
  readonly size: number;
  /** How long a caller of `connect` waits before it is refused. */
  readonly limitMs: number;
  /** Told when callers begin to be refused and when they are answered again. */
  readonly onEvent: (event: ConnectionWaitEvent) => void;
  readonly startTimer?: StartTimer;
}

type ConnectCallback = (error: Error | undefined, client: PoolClient | undefined, done: (release?: Error | boolean) => void) => void;

/** What the limit leaves its owner: a connect with a limit of its own, for the health checks. */
export interface LimitedPool {
  /**
   * A client within `limitMs`, or the refusal. Its refusals are not a person's: they open no episode and are not
   * counted in one. The client is the caller's to release.
   */
  readonly connectWithin: (limitMs: number) => Promise<PoolClient>;
}

/**
 * Puts the limit on the pool's `connect`. An own property of the pool: pg's pool, and the Neon driver's copy of
 * it, run a one-shot query through `this.connect`, so it governs drizzle's one-shot queries as well as its
 * transactions, and the class is untouched, so drizzle's `instanceof Pool` holds.
 */
export function limitConnectionWait(pool: Pool, terms: ConnectionWaitTerms): LimitedPool {
  const startTimer = terms.startTimer ?? startRealTimer;
  const ownConnect = pool.connect.bind(pool);
  const lentClients = new WeakSet<PoolClient>();
  const state: { lent: number; episode: { refused: number; readonly since: number } | null } = { lent: 0, episode: null };

  pool.on("acquire", (client) => {
    if (lentClients.has(client)) return;
    lentClients.add(client);
    state.lent += 1;
  });
  pool.on("release", (_error, client) => {
    if (lentClients.delete(client)) state.lent -= 1;
  });

  const tell = (event: ConnectionWaitEvent): void => {
    try {
      terms.onEvent(event);
    } catch {
      // The line is lost; never a caller's answer.
    }
  };

  const counts = (): ConnectionWaitCounts => ({
    lent: state.lent,
    connecting: Math.max(0, pool.totalCount - pool.idleCount - state.lent),
    idle: pool.idleCount,
    queued: pool.waitingCount,
    size: terms.size,
  });

  const refused = (refusal: ConnectionWaitRefusal): void => {
    if (state.episode === null) {
      state.episode = { refused: 0, since: Date.now() };
      tell({ kind: "refusing", code: refusal.code, limitMs: refusal.waitedMs, counts: counts() });
    }
    state.episode.refused += 1;
  };

  // A connection handed over with nobody left in the queue ends the episode.
  const served = (): void => {
    const episode = state.episode;
    if (episode === null || pool.waitingCount > 0) return;
    state.episode = null;
    tell({ kind: "answering", refused: episode.refused, forMs: Date.now() - episode.since });
  };

  const wait = (limitMs: number, counted: boolean, callback: ConnectCallback): void => {
    const call: { state: "waiting" | "answered" | "refused" } = { state: "waiting" };
    let cancel: (() => void) | null = null;
    ownConnect((error, client, done) => {
      if (call.state === "waiting") {
        call.state = "answered";
        if (cancel !== null) cancel();
        if (client !== undefined) served();
        callback(error, client, done);
        return;
      }
      // Refused already: the connection that came for it goes straight back to the pool, unused. In a microtask
      // of its own, as the pool can hand it over from inside another release: a run of refused callers must not
      // grow the stack.
      if (client !== undefined) queueMicrotask(() => { client.release(); });
    });
    // A pool already ending answers at once, and no limit is needed.
    if (call.state !== "waiting") return;
    cancel = startTimer(() => {
      if (call.state !== "waiting") return;
      call.state = "refused";
      const refusal = new ConnectionWaitRefusal(state.lent >= terms.size ? "DB_POOL_FULL" : "DB_UNREACHABLE", limitMs);
      if (counted) refused(refusal);
      callback(refusal, undefined, () => undefined);
    }, limitMs);
  };

  const connectPromised = (limitMs: number, counted: boolean): Promise<PoolClient> => new Promise<PoolClient>((resolve, reject) => {
    wait(limitMs, counted, (error, client) => {
      if (error !== undefined) reject(error);
      else if (client !== undefined) resolve(client);
      else reject(new Error("The pool answered with neither a connection nor an error"));
    });
  });

  const connect = (callback?: ConnectCallback): Promise<PoolClient> | undefined => {
    if (callback === undefined) return connectPromised(terms.limitMs, true);
    wait(terms.limitMs, true, callback);
    return undefined;
  };
  Object.defineProperty(pool, "connect", { configurable: true, enumerable: false, writable: true, value: connect });
  return { connectWithin: (limitMs) => connectPromised(limitMs, false) };
}
