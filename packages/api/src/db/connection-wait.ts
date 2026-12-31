import { AsyncLocalStorage } from "node:async_hooks";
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
// A person's request waits for a connection several times, one after another
// (sign-in, the lock check, the reads, the save), so its limit is one budget
// for all its waits in a full pool, not one per wait. The budget begins once
// the request's body is in (middleware/connection-budget.ts); every wait takes
// a person's wait at most, and a wait that would queue behind a full pool
// takes no more than what the budget leaves. With nothing left, such a wait is
// refused at once and never joins the queue. So no request waits in the queue
// past its deadline, however many times it waits, and what is left of its
// socket's time is for its work and its answer. How long it works is its own
// affair: a wait that would not queue (an idle connection, or room to make
// one) is served whenever it is asked for. A wait outside any request
// (scripts, the nightly clean-up, timers) or after the request has been
// answered takes the pool's own limit, meant for work nobody watches.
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
 * One wait of a person's request: at most this long for a connection. Three times the slowest measured wake of a
 * sleeping database, and about as long as a person keeps their attention on a page that has not answered.
 */
export const PERSON_CONNECTION_WAIT_MS = 10_000;

/**
 * Scripts, the nightly clean-up, timers, and what a request still does once it has been answered: nobody waits at
 * a screen and a refusal loses work, so the limit is generous, but not without end: a connection that is never
 * made fails its step by name.
 */
export const UNATTENDED_CONNECTION_WAIT_MS = 60_000;

/**
 * How long after its body's last byte a person's request may still wait in a full pool (a deadline, which working
 * time spends too), counted as the socket's idle timer counts: the socket's idle timeout less one whole wait, which
 * is left for the work after its last connection and for writing the answer. With the API's 30 s socket timeout that is 20 s: two whole waits, and
 * 10 s for work the slowest whole request sampled does in about half a second.
 */
export function connectionBudgetMs(socketTimeoutMs: number, waitMs: number = PERSON_CONNECTION_WAIT_MS): number {
  return Math.max(0, socketTimeoutMs - waitMs);
}

/** Every connection lent out and none came free (DB_POOL_FULL); or a connection being made did not come (DB_UNREACHABLE). */
export type ConnectionWaitCode = "DB_POOL_FULL" | "DB_UNREACHABLE";

/** The answer a caller gets when no connection came within its limit. */
export class ConnectionWaitRefusal extends Error {
  readonly code: ConnectionWaitCode;
  /** How long it waited: 0 when its request's time for waiting had already run out. */
  readonly waitedMs: number;

  constructor(code: ConnectionWaitCode, waitedMs: number) {
    super(waitedMs === 0
      ? "No database connection was waited for: the request's time for waiting had run out"
      : code === "DB_POOL_FULL"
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

// --- A person's request: one budget for all its waits ----------------------

/** What a person's request may still spend waiting for connections. */
export interface ConnectionBudget {
  /** When its time for waiting runs out, on Date.now()'s scale. */
  readonly deadline: number;
  /** The longest any one of its waits may be. */
  readonly waitMs: number;
  /** It has been answered: what it still does is nobody's wait. */
  readonly answered: () => boolean;
}

// Null: work begun outside any request's budget on purpose (unattended).
const budgets = new AsyncLocalStorage<ConnectionBudget | null>();

/** Runs `run`, and everything it starts, under a request's budget. */
export function withinConnectionBudget<T>(budget: ConnectionBudget, run: () => T): T {
  return budgets.run(budget, run);
}

/** Runs `run`, and everything it starts, as work nobody waits for: its waits take the pool's own limit. */
export function unattended<T>(run: () => T): T {
  return budgets.run(null, run);
}

/** The budget the caller runs under; null outside any request, in unattended work, or once its request is answered. */
function currentBudget(): ConnectionBudget | null {
  const budget = budgets.getStore() ?? null;
  return budget === null || budget.answered() ? null : budget;
}

// Work beside requests still running: a closing pool waits for it before it ends (WORK_BESIDE_CLOSE_MS at most).
const workBeside = new Set<Promise<unknown>>();
// The last work beside each request: the next waits for it, so that after the request's deadline, when both carry
// on alone, they still land in the order the request began them.
const lastBeside = new WeakMap<ConnectionBudget, Promise<void>>();

/**
 * How long a closing pool waits for work beside requests before it ends: the API's 25 s shutdown grace less the
 * 20 s a request still in flight may spend waiting before it is answered.
 */
export const WORK_BESIDE_CLOSE_MS = 5_000;

/** Work nobody waits for, kept until it settles, so that a closing pool waits for it before it ends. */
export function keptUntilClosed<T>(work: Promise<T>): Promise<T> {
  workBeside.add(work);
  const forget = (): void => { workBeside.delete(work); };
  work.then(forget, forget);
  return work;
}

/**
 * Waits for the work beside requests still running, `withinMs` at most: until none is left, so work that starts
 * while it waits (a notice that sends an e-mail) is waited for too, not only the work in hand when it began.
 * True when none is left, false when the time ran out first.
 */
export async function workBesideSettled(withinMs: number): Promise<boolean> {
  const until = Date.now() + withinMs;
  while (workBeside.size > 0) {
    const left = until - Date.now();
    if (left <= 0) return false;
    let timer: NodeJS.Timeout | undefined;
    const timedOut = await Promise.race([
      Promise.allSettled([...workBeside]).then(() => false),
      new Promise<boolean>((resolve) => { timer = setTimeout(() => { resolve(true); }, left); }),
    ]);
    clearTimeout(timer);
    if (timedOut) return false;
  }
  return true;
}

/**
 * Work a request does once what it is for is done, such as a notice after its commit. Its waits take the pool's
 * own limit, as unattended work does, so a busy minute delays it instead of dropping it; and the request waits for
 * it only until its own time for waiting runs out, then is answered while the work carries on, after the request's
 * earlier work beside it and before a closing pool ends. The work reports its own failures: one that comes after
 * that point is dropped here, never left unhandled.
 */
export function besideTheRequest(work: () => Promise<void>): Promise<void> {
  const budget = currentBudget();
  if (budget === null) return keptUntilClosed(unattended(work));
  const before = lastBeside.get(budget);
  const running = keptUntilClosed(unattended(before === undefined ? work : () => before.then(() => work(), () => work())));
  lastBeside.set(budget, running.then(() => undefined, () => undefined));
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => { resolve(); }, Math.max(0, budget.deadline - Date.now()));
    running.then(
      () => {
        clearTimeout(timer);
        resolve();
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error("The work beside the request failed"));
      },
    );
  });
}

// --- The pool's two lines ---------------------------------------------------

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
      console.error(`[db pool] callers refused: ${event.limitMs === 0 ? "their requests' time for waiting had run out" : `no connection within ${String(event.limitMs)} ms`} (${event.code}); `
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

/** A caller's limit, or the quiet an episode needs before it ends. */
export type TimerPurpose = "limit" | "quiet";

/** Starts a timer and returns what cancels it. The model of every order hands its own, to take each as a step. */
export type StartTimer = (run: () => void, ms: number, purpose: TimerPurpose) => () => void;

/** A caller's limit keeps the process alive, as its caller waits for the answer; an episode's quiet does not. */
export const startRealTimer: StartTimer = (run, ms, purpose) => {
  const timer = setTimeout(run, ms);
  if (purpose === "quiet") timer.unref();
  return () => { clearTimeout(timer); };
};

export interface ConnectionWaitTerms {
  /** The pool's size, as it was built. */
  readonly size: number;
  /** The pool's own limit: how long a caller outside a person's request waits before it is refused. */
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
   * counted in one. The client is the caller's to release. `left` is told when the pool answers this caller,
   * before its refusal or after it: its place in the pool's queue is gone then.
   */
  readonly connectWithin: (limitMs: number, left?: () => void) => Promise<PoolClient>;
}

interface Episode {
  refused: number;
  readonly since: number;
  /** Nobody has been refused for the quiet time. */
  quietPassed: boolean;
  /** A caller was handed a connection since the last refusal. */
  servedSince: boolean;
  cancelQuiet: () => void;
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
  const state: { lent: number; episode: Episode | null } = { lent: 0, episode: null };
  // An episode ends once nobody has been refused for a person's wait (the pool's own limit when that is shorter):
  // every person waiting at the last refusal has had a connection by then. So a pool hovering at capacity writes
  // one pair of lines for a run of refusals, never a pair a refusal.
  const quietMs = Math.min(terms.limitMs, PERSON_CONNECTION_WAIT_MS);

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

  // The episode ends once the quiet time has passed and the pool has answered since the last refusal: it handed a
  // caller a connection, or its queue is empty. A pool still full, its queue holding refused callers, has not.
  const settle = (): void => {
    const episode = state.episode;
    if (episode === null || !episode.quietPassed) return;
    if (!episode.servedSince && pool.waitingCount > 0) return;
    state.episode = null;
    tell({ kind: "answering", refused: episode.refused, forMs: Date.now() - episode.since });
  };

  const refused = (refusal: ConnectionWaitRefusal): void => {
    let episode = state.episode;
    if (episode === null) {
      episode = { refused: 0, since: Date.now(), quietPassed: false, servedSince: false, cancelQuiet: () => undefined };
      state.episode = episode;
      tell({ kind: "refusing", code: refusal.code, limitMs: refusal.waitedMs, counts: counts() });
    }
    const current = episode;
    current.refused += 1;
    current.quietPassed = false;
    current.servedSince = false;
    current.cancelQuiet();
    current.cancelQuiet = startTimer(() => {
      current.quietPassed = true;
      settle();
    }, quietMs, "quiet");
  };

  const served = (): void => {
    if (state.episode === null) return;
    state.episode.servedSince = true;
    settle();
  };

  const refusalNow = (limitMs: number): ConnectionWaitRefusal =>
    new ConnectionWaitRefusal(state.lent >= terms.size ? "DB_POOL_FULL" : "DB_UNREACHABLE", limitMs);

  const wait = (limitMs: number, counted: boolean, callback: ConnectCallback, left: () => void): void => {
    if (limitMs <= 0) {
      // The request's time for waiting has run out and the pool is full: refused at once, and it never joins the
      // pool's queue.
      left();
      const refusal = refusalNow(0);
      if (counted) refused(refusal);
      callback(refusal, undefined, () => undefined);
      return;
    }
    const call: { state: "waiting" | "answered" | "refused" } = { state: "waiting" };
    let cancel: (() => void) | null = null;
    ownConnect((error, client, done) => {
      left();
      if (call.state === "waiting") {
        call.state = "answered";
        if (cancel !== null) cancel();
        if (client !== undefined) served();
        callback(error, client, done);
        return;
      }
      // Refused already: the connection that came for it goes straight back to the pool, unused. In a microtask
      // of its own, as the pool can hand it over from inside another release: a run of refused callers must not
      // grow the stack. The queue may be empty then, which can end the episode.
      if (client !== undefined) {
        queueMicrotask(() => {
          client.release();
          settle();
        });
      }
    });
    // A pool already ending answers at once, and no limit is needed.
    if (call.state !== "waiting") return;
    cancel = startTimer(() => {
      if (call.state !== "waiting") return;
      call.state = "refused";
      const refusal = refusalNow(limitMs);
      if (counted) refused(refusal);
      callback(refusal, undefined, () => undefined);
    }, limitMs, "limit");
  };

  const connectPromised = (limitMs: number, counted: boolean, left: () => void): Promise<PoolClient> => new Promise<PoolClient>((resolve, reject) => {
    wait(limitMs, counted, (error, client) => {
      if (error !== undefined) reject(error);
      else if (client !== undefined) resolve(client);
      else reject(new Error("The pool answered with neither a connection nor an error"));
    }, left);
  });

  // A caller now would wait for a connection to be given back: every connection lent or being made, and as many
  // callers already queued as there are idle connections.
  const wouldQueue = (): boolean => pool.waitingCount >= pool.idleCount + (terms.size - pool.totalCount);

  // Outside a person's request, the pool's own limit. Inside one, a person's wait at most; and a wait that would
  // queue behind a full pool, no more than what the request's budget leaves: nothing once it is spent, and then it
  // is refused at once. A wait that would not queue is no wait for a place, and is served whenever it is asked for.
  const limitNow = (): number => {
    const budget = currentBudget();
    if (budget === null) return terms.limitMs;
    const own = Math.min(terms.limitMs, budget.waitMs);
    return wouldQueue() ? Math.min(own, budget.deadline - Date.now()) : own;
  };

  const nobody = (): void => undefined;
  const connect = (callback?: ConnectCallback): Promise<PoolClient> | undefined => {
    const limitMs = limitNow();
    if (callback === undefined) return connectPromised(limitMs, true, nobody);
    wait(limitMs, true, callback, nobody);
    return undefined;
  };
  Object.defineProperty(pool, "connect", { configurable: true, enumerable: false, writable: true, value: connect });
  return { connectWithin: (limitMs, left) => connectPromised(limitMs, false, left ?? nobody) };
}
