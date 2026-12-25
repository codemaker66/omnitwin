import { Pool as NeonPool } from "@neondatabase/serverless";
import { Pool as PgPool, type PoolClient } from "pg";
import type { SQL } from "drizzle-orm";
import { drizzle as neonDrizzle, type NeonDatabase } from "drizzle-orm/neon-serverless";
import { drizzle as pgDrizzle } from "drizzle-orm/node-postgres";
import { PgDialect } from "drizzle-orm/pg-core";
import {
  connectionWaitRefusalIn,
  limitConnectionWait,
  logConnectionWait,
  startRealTimer,
  UNATTENDED_CONNECTION_WAIT_MS,
  WORK_BESIDE_CLOSE_MS,
  workBesideSettled,
  type ConnectionWaitEvent,
  type LimitedPool,
} from "./connection-wait.js";
import { errorLogSerializer } from "../observability/redact.js";
import * as schema from "./schema.js";

// ---------------------------------------------------------------------------
// Database client — local PostgreSQL TCP or production Neon WebSocket.
//
// Both pool drivers support real multi-statement transactions. Local URLs use
// their own port directly; neither branch changes the Neon driver's globals.
// ---------------------------------------------------------------------------

/** Shared structural query/transaction contract supported by both drivers. */
export type Database = NeonDatabase<typeof schema>;

export interface DatabaseConnection {
  readonly db: Database;
  /**
   * Drain owned pooled connections, once the work beside requests still running has settled (WORK_BESIDE_CLOSE_MS at
   * most): an ended pool never answers a caller still queued. Repeated calls share the same completion.
   */
  readonly close: () => Promise<void>;
  /**
   * A health check of the pool (T-889): `SELECT 1`, then `read`, on one connection, within HEALTH_PROBE_MS whatever
   * the pool is doing (HEALTH_STATEMENT_FLOOR_MS more when the connection came only at the end). Anybody may ask it,
   * as often as they like, so a check asked while another is under way is given that one's answer: the checks of one
   * path never hold more than one connection between them. While every connection is in use that one check has one
   * place in the pool's queue, and while a refused check's place is still there the next are answered at once with
   * what it found, so asking them however often never adds more than one waiter.
   */
  readonly prober: <T>(read: (session: ProbeSession) => Promise<T>) => () => Promise<ProbeOutcome<T>>;
}

/**
 * A health check's whole answer. Over a waking database's 3 s, so a database that is only waking is not reported
 * unreachable; under a person's 10 s, so it answers before people are refused, and well inside the time an
 * outside check waits for an answer.
 */
export const HEALTH_PROBE_MS = 5_000;

/**
 * What `SELECT 1` and the read are given once the connection is lent, however late it came: a round trip on an
 * open connection takes milliseconds, so one that has not answered in a second is not answering. So a check
 * served at the end of its wait is asked, not reported unreachable unasked with its healthy connection closed; the
 * whole answer stays within 6 s, under a person's 10 s.
 */
export const HEALTH_STATEMENT_FLOOR_MS = 1_000;

/** What a health check may run after its SELECT 1, on the same connection: the migrations read. */
export interface ProbeSession {
  execute(query: SQL): Promise<{ readonly rows: readonly Record<string, unknown>[] }>;
}

/**
 * ok; every connection in use and none came free (pool-full); no connection made, or SELECT 1 failed or did not
 * answer, in time (unreachable, with the driver's error when it gave one); SELECT 1 answered and `read` threw
 * (read-failed, the caller's to report).
 */
export type ProbeOutcome<T> =
  | { readonly status: "ok"; readonly value: T }
  | { readonly status: "pool-full" }
  | { readonly status: "unreachable"; readonly error?: unknown }
  | { readonly status: "read-failed"; readonly error: unknown };

/** A URL is local when it targets the developer's own machine. */
export function isLocalDatabaseUrl(databaseUrl: string): boolean {
  try {
    const url = new URL(databaseUrl);
    return (url.protocol === "postgres:" || url.protocol === "postgresql:")
      && (url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]");
  } catch {
    return false;
  }
}

// A Neon connection costs a WebSocket, TLS and PostgreSQL start-up handshake
// across regions, per connection a handler fans out to. pg-pool closes idle
// clients after 10 s by default, so sporadic venue traffic reconnected on most
// requests. Idle clients do not keep a Neon compute awake, and one minute stays
// well inside its five-minute scale-to-zero window, so sockets closed by a
// suspension are never handed out.
export const NEON_POOL_IDLE_TIMEOUT_MS = 60_000;

/** Connections in either pool: the pools' own default, written out because the wait limit counts against it. */
export const POOL_SIZE = 10;

export interface DatabaseConnectionOptions {
  /**
   * The pool's own limit: how long a caller waits for a connection before it is refused, outside a person's
   * request or after its answer (db/connection-wait.ts). UNATTENDED_CONNECTION_WAIT_MS unless given: the API, its
   * scripts and the nightly clean-up all take it. A person's request takes what its budget leaves
   * (middleware/connection-budget.ts), never more than this.
   */
  readonly connectionWaitMs?: number;
  /** Told when callers begin to be refused and when they are answered again; fixed words on stderr otherwise. */
  readonly onConnectionWait?: (event: ConnectionWaitEvent) => void;
}

/** A code safe to log: a SQLSTATE or a socket's errno code, never text that could hold a value. */
const LOGGABLE_ERROR_CODE = /^[0-9A-Z_]{1,32}$/u;

/** The code on an error, read without trusting the error: "none" when there is no such code. Never throws. */
function errorCodeOf(error: unknown): string {
  try {
    if (typeof error !== "object" || error === null) return "none";
    const code: unknown = Reflect.get(error, "code");
    return typeof code === "string" && LOGGABLE_ERROR_CODE.test(code) ? code : "none";
  } catch {
    return "none";
  }
}

/**
 * Owns the pool alongside the database, for API shutdown hooks and short-lived
 * scripts. Construction is lazy: queries establish the connection.
 */
export function createDbConnection(databaseUrl: string, options: DatabaseConnectionOptions = {}): DatabaseConnection {
  const local = isLocalDatabaseUrl(databaseUrl);
  // Deliberately no connectionTimeoutMillis on either pool. Measured with
  // @neondatabase/serverless 0.10.4 on Node's WebSocket: the timeout cannot tear
  // down a stalled socket (the shim closes it gracefully, so the query stays
  // pending), and when it fires mid-handshake pg-pool assigns `message` on a
  // read-only ErrorEvent — an uncaught TypeError that would end the process.
  // The limit on waiting for a connection stands outside the pool instead
  // (limitConnectionWait below, db/connection-wait.ts).
  const pool = local
    ? new PgPool({ connectionString: databaseUrl, max: POOL_SIZE })
    : new NeonPool({ connectionString: databaseUrl, max: POOL_SIZE, idleTimeoutMillis: NEON_POOL_IDLE_TIMEOUT_MS });
  // An idle pooled client can error at any time (dropped socket, server
  // restart). Without a listener that is an unhandled 'error' event — it
  // kills the whole process (observed live in Slice 4). Log and let the
  // pool replace the client; in-flight queries fail individually. The
  // serializer takes anything: the Neon driver may hand over an event with no
  // message, and a throw here would itself be uncaught.
  pool.on("error", (error) => {
    // eslint-disable-next-line no-console -- no request logger exists at pool scope; this replaces a process crash
    console.error("[db] idle client error:", errorLogSerializer(error).message);
  });
  // A client lent out needs a listener of its own. The pool takes the one
  // above off a client while it is lent out (from connect() until release(),
  // so for every transaction) and puts it back on release; the Neon driver
  // bundles its own copy of that pool (with pg 8.8.0), which emits the same
  // connect, acquire and release events. A session the server ends in that
  // time (a restart, a proxy or pooler closing it, a terminated backend)
  // makes the client emit 'error', and with no listener that too ended the
  // process, between two statements of a transaction and during one
  // (measured on pg against PostgreSQL 16). So every client gets this
  // listener when it first connects, for its whole life. It logs fixed words
  // and the error's code, or "none" when the error carries no code: the
  // server's own code arrives only when its message reaches the client
  // between statements; a session ended during a statement, or a connection
  // closed without a message, gives none. It never logs the message, because
  // a driver's message can carry a query's values (the listener above may:
  // no query runs on an idle client). It logs once per client and only while
  // the client is lent out: an idle client's error is the listener above's.
  // The query that was waiting still rejects to its caller, and the pool
  // discards the client when it is released, as it no longer takes queries.
  // A transaction releases its client even when its BEGIN fails, and closes it
  // when its ROLLBACK fails, only because drizzle is patched in this repository
  // (patches/README.md): unpatched, each refused or cut BEGIN kept its client
  // lent out for good, and ten of them left every later query waiting; and a
  // client whose ROLLBACK was refused was lent again inside its transaction.
  // The listener never throws: a throw from an 'error' listener is itself
  // uncaught. One side effect on the Neon pool: while listeners are attached
  // to acquire, release and connect, its one-shot `query` always uses the
  // WebSocket pool, so `poolQueryViaFetch` would be ignored (nothing sets it
  // today).
  const lentOut = new WeakSet();
  pool.on("acquire", (client) => { lentOut.add(client); });
  pool.on("release", (_error, client) => { lentOut.delete(client); });
  pool.on("connect", (client) => {
    let logged = false;
    client.on("error", (error: unknown) => {
      if (logged || !lentOut.has(client)) return;
      logged = true;
      try {
        // eslint-disable-next-line no-console -- no request logger exists at pool scope; this replaces a process crash
        console.error("[db] in-use client error:", errorCodeOf(error));
      } catch {
        // The log itself failed: nothing is left to tell.
      }
    });
  });
  // No caller waits for a connection without end: refused at the limit, it is
  // answered at once, and the connection that comes for it later goes straight
  // back to the pool. Its listeners are on acquire and release too.
  const limited = limitConnectionWait(pool, {
    size: POOL_SIZE,
    limitMs: options.connectionWaitMs ?? UNATTENDED_CONNECTION_WAIT_MS,
    onEvent: options.onConnectionWait ?? logConnectionWait,
  });
  const db: Database = pool instanceof PgPool
    ? pgDrizzle(pool, { schema })
    : neonDrizzle(pool, { schema });
  let closing: Promise<void> | undefined;
  return {
    db,
    close: () => {
      closing ??= workBesideSettled(WORK_BESIDE_CLOSE_MS).then(() => pool.end());
      return closing;
    },
    prober: (read) => healthProber(pool, limited, read),
  };
}

const probeDialect = new PgDialect();

/** A caller now would wait for a connection to be given back: the queue is at least as long as what is free. */
function saturated(pool: PgPool): boolean {
  return pool.waitingCount >= pool.idleCount + (POOL_SIZE - pool.totalCount);
}

function healthProber<T>(pool: PgPool, limited: LimitedPool, read: (session: ProbeSession) => Promise<T>): () => Promise<ProbeOutcome<T>> {
  let shared: Promise<ProbeOutcome<T>> | null = null;
  // The shared check's place in the pool's queue, until the pool answers it. A check refused at its limit keeps
  // that place until a connection comes for it: every connection freed since has gone to someone queued before it.
  let queued = false;
  // What that refused check found: every connection in use, or every one still being made to a database that does
  // not answer.
  let refusedAs: ProbeOutcome<T> | null = null;
  return () => {
    if (shared !== null) return shared;
    const waits = saturated(pool);
    // Nothing has changed since the last check was refused, and its place is still taken: its answer, at once.
    if (waits && queued && refusedAs !== null) return Promise.resolve(refusedAs);
    if (waits) {
      queued = true;
      refusedAs = null;
    }
    const check = probeOnce(limited, read, () => { if (waits) queued = false; });
    shared = check;
    void check.then((outcome) => {
      if (waits && (outcome.status === "pool-full" || outcome.status === "unreachable")) refusedAs = outcome;
      if (shared === check) shared = null;
    });
    return check;
  };
}

type ProbeStep<T> =
  | { readonly kind: "answered"; readonly value: T }
  | { readonly kind: "unreachable"; readonly error: unknown }
  | { readonly kind: "read-failed"; readonly error: unknown };

async function probeOnce<T>(limited: LimitedPool, read: (session: ProbeSession) => Promise<T>, left: () => void): Promise<ProbeOutcome<T>> {
  const startedAt = Date.now();
  let lent: PoolClient;
  try {
    lent = await limited.connectWithin(HEALTH_PROBE_MS, left);
  } catch (error) {
    const refusal = connectionWaitRefusalIn(error);
    if (refusal?.code === "DB_POOL_FULL") return { status: "pool-full" };
    // Our own refusal at the limit says only that nothing answered in time; the driver's error says why.
    return refusal === null ? { status: "unreachable", error } : { status: "unreachable" };
  }
  const client = lent;
  const session: ProbeSession = {
    execute: async (query) => {
      const rendered = probeDialect.sqlToQuery(query);
      const result = await client.query<Record<string, unknown>>(rendered.sql, rendered.params);
      return { rows: result.rows };
    },
  };
  // The driver's own errors, unwrapped: the migrations read tells a missing table by its SQLSTATE.
  const work: Promise<ProbeStep<T>> = client.query("SELECT 1").then(
    () => read(session).then(
      (value): ProbeStep<T> => ({ kind: "answered", value }),
      (error: unknown): ProbeStep<T> => ({ kind: "read-failed", error }),
    ),
    (error: unknown): ProbeStep<T> => ({ kind: "unreachable", error }),
  );
  let cancel: () => void = () => undefined;
  const late = new Promise<"late">((resolve) => {
    cancel = startRealTimer(() => { resolve("late"); }, Math.max(HEALTH_STATEMENT_FLOOR_MS, HEALTH_PROBE_MS - (Date.now() - startedAt)), "limit");
  });
  const step = await Promise.race([work, late]);
  cancel();
  if (step === "late") {
    // A statement is still out on it: the pool closes the client, which frees its place; a late answer is ignored.
    client.release(new Error("The health check's statement did not answer in time"));
    return { status: "unreachable" };
  }
  if (step.kind === "answered") {
    client.release();
    return { status: "ok", value: step.value };
  }
  client.release(true);
  return { status: step.kind, error: step.error };
}

/** Existing callers can keep the database-only interface. New owners close it. */
export function createDb(databaseUrl: string): Database {
  return createDbConnection(databaseUrl).db;
}
