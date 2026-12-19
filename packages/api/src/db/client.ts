import { Pool as NeonPool } from "@neondatabase/serverless";
import { Pool as PgPool } from "pg";
import { drizzle as neonDrizzle, type NeonDatabase } from "drizzle-orm/neon-serverless";
import { drizzle as pgDrizzle } from "drizzle-orm/node-postgres";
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
  /** Drain owned pooled connections. Repeated calls share the same completion. */
  readonly close: () => Promise<void>;
}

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
export function createDbConnection(databaseUrl: string): DatabaseConnection {
  const local = isLocalDatabaseUrl(databaseUrl);
  // Deliberately no connectionTimeoutMillis on the Neon pool yet. Measured with
  // @neondatabase/serverless 0.10.4 on Node's WebSocket: the timeout cannot tear
  // down a stalled socket (the shim closes it gracefully, so the query stays
  // pending), and when it fires mid-handshake pg-pool assigns `message` on a
  // read-only ErrorEvent — an uncaught TypeError that would end the process.
  // Re-qualify against a stalled endpoint before adding a bound.
  const pool = local
    ? new PgPool({ connectionString: databaseUrl })
    : new NeonPool({ connectionString: databaseUrl, idleTimeoutMillis: NEON_POOL_IDLE_TIMEOUT_MS });
  // An idle pooled client can error at any time (dropped socket, server
  // restart). Without a listener that is an unhandled 'error' event — it
  // kills the whole process (observed live in Slice 4). Log and let the
  // pool replace the client; in-flight queries fail individually.
  pool.on("error", (error) => {
    // eslint-disable-next-line no-console -- no request logger exists at pool scope; this replaces a process crash
    console.error("[db] idle client error:", error.message);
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
  const db: Database = pool instanceof PgPool
    ? pgDrizzle(pool, { schema })
    : neonDrizzle(pool, { schema });
  let closing: Promise<void> | undefined;
  return {
    db,
    close: () => {
      closing ??= pool.end();
      return closing;
    },
  };
}

/** Existing callers can keep the database-only interface. New owners close it. */
export function createDb(databaseUrl: string): Database {
  return createDbConnection(databaseUrl).db;
}
