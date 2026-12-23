import { EventEmitter } from "node:events";
import { sql } from "drizzle-orm";
import { Client, Pool as PgPool, type PoolClient } from "pg";
import { z } from "zod";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDbConnection, type Database, type DatabaseConnection } from "../db/client.js";

// ---------------------------------------------------------------------------
// A session the server ends while the pool has lent its client out.
//
// pg's pool takes its own `error` listener off a client while the client is
// lent out (a transaction holds it from `connect()` until `release()`), and a
// client whose connection ends emits `error`. With no listener of its own
// that is an unhandled 'error' event, which ends the process: measured with
// `pg_terminate_backend` from a second session, between two statements of a
// held transaction and during one. These cases run the API's own factory,
// `createDbConnection` (its local branch: pg's pool), and check that the
// process lives, the transaction still rejects to its caller, the pool
// discards the dead client and the next query runs on a new backend. No
// operating system's error text or code is pinned: one resets the socket
// where another closes it.
//
// The suite reads and writes no table, so any throwaway loopback database
// named venviewer_..._test will do; CI makes venviewer_db_client_test.
// Opt-in only; never reads DATABASE_URL or .env:
//   VENVIEWER_DB_CLIENT_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:<port>/venviewer_db_client_test
// ---------------------------------------------------------------------------

const testUrl = process.env["VENVIEWER_DB_CLIENT_TEST_DATABASE_URL"];

/** The words the factory logs for a client in use, before its code. */
const IN_USE_WORDS = "[db] in-use client error:";
/** The words the pool's own listener logs for an idle client. */
const IDLE_WORDS = "[db] idle client error:";
// What the listener logs for an ended session depends on the transport, not on the listener. Ended BETWEEN
// statements on a direct connection, the server's message reaches the client before the connection ends, so
// the line carries the server's code (seen on Windows and on Linux). That holds for a direct connection, as
// this suite's is; a proxy or pooler that forwards no message would give none.
const SERVER_CODE = /^[0-9A-Z_]{1,32}$/u;
// Ended DURING a statement, the server's error goes to the statement that was running, and the client's error
// is then the connection ending: a socket's code where the socket is reset, and no code where it is closed,
// for which the listener logs its own word.
const CODE_OR_NONE = /^(?:[0-9A-Z_]{1,32}|none)$/u;
/** A URL the unit cases build a pool from; nothing connects to it. */
const UNUSED_URL = "postgresql://postgres@127.0.0.1:1/venviewer_db_client_test";

function assertTestTarget(raw: string): void {
  const url = new URL(raw);
  if (!["postgres:", "postgresql:"].includes(url.protocol) || url.hostname !== "127.0.0.1"
    || !/^\/venviewer_[a-z0-9_]+_test$/u.test(url.pathname) || url.search !== "" || url.hash !== "") {
    throw new Error("The ended-session tests require an explicit loopback venviewer_..._test database");
  }
}

/** The pool the factory built. A loopback URL gets pg's pool. */
function poolOf(connection: DatabaseConnection): PgPool {
  const pool: unknown = Reflect.get(connection.db, "$client");
  if (!(pool instanceof PgPool)) throw new Error("The factory did not build pg's pool for a loopback URL");
  return pool;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => { setTimeout(resolve, ms); });
}

describe("the ended-session suite's target guard", () => {
  it.each([
    "postgresql://user@production.example/venviewer_db_client_test",
    "postgresql://postgres@127.0.0.1/production",
    "postgresql://postgres@127.0.0.1/venviewer_db_client_test?host=production.example",
  ])("refuses an unsafe target: %s", (url) => {
    expect(() => { assertTestTarget(url); }).toThrow();
  });
});

describe("the factory's listener on a client in use", () => {
  let connection: DatabaseConnection;
  let pool: PgPool;
  let logged: unknown[][];

  beforeEach(() => {
    logged = [];
    vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => { logged.push(args); });
    connection = createDbConnection(UNUSED_URL);
    pool = poolOf(connection);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await connection.close();
  });

  /** A stand-in client, connected and lent out as the pool does it: `connect`, then `acquire`. */
  function lentClient(): EventEmitter {
    const client = new EventEmitter();
    pool.emit("connect", client);
    pool.emit("acquire", client);
    return client;
  }

  it("logs fixed words and the code, never the message, and once for a client", () => {
    const client = lentClient();
    const ended = Object.assign(new Error("terminating connection for guest@example.org"), { code: "57P01" });
    expect(() => {
      client.emit("error", ended);
      client.emit("error", new Error("Connection terminated unexpectedly"));
    }).not.toThrow();
    expect(logged).toEqual([[IN_USE_WORDS, "57P01"]]);
  });

  it("reads the code without trusting it", () => {
    const throwingGetter: unknown = Object.defineProperty({}, "code", {
      get: (): never => { throw new Error("a getter that throws"); },
    });
    const throwingProxy: unknown = new Proxy({}, { get: (): never => { throw new Error("a proxy that throws"); } });
    const errors: readonly unknown[] = [
      null,
      "a plain string",
      42,
      { code: 57 },
      { code: "a value: 'guest@example.org'" },
      Object.freeze(Object.assign(new Error("read-only"), { code: "ECONNRESET" })),
      throwingGetter,
      throwingProxy,
    ];
    for (const error of errors) {
      const client = lentClient();
      expect(() => { client.emit("error", error); }).not.toThrow();
    }
    expect(logged).toEqual([
      [IN_USE_WORDS, "none"],
      [IN_USE_WORDS, "none"],
      [IN_USE_WORDS, "none"],
      [IN_USE_WORDS, "none"],
      [IN_USE_WORDS, "none"],
      [IN_USE_WORDS, "ECONNRESET"],
      [IN_USE_WORDS, "none"],
      [IN_USE_WORDS, "none"],
    ]);
  });

  it("never changes the error it is given", () => {
    const client = lentClient();
    const error = Object.assign(new Error("terminating connection"), { code: "57P01" });
    const before = Object.getOwnPropertyDescriptors(error);
    client.emit("error", error);
    expect(Object.getOwnPropertyDescriptors(error)).toEqual(before);
  });

  it("a log that throws ends nothing", () => {
    vi.spyOn(console, "error").mockImplementation(() => { throw new Error("the log itself failed"); });
    const client = lentClient();
    expect(() => { client.emit("error", Object.assign(new Error("ended"), { code: "57P01" })); }).not.toThrow();
  });

  it("leaves a client the pool has taken back to the pool's own listener", () => {
    const client = new EventEmitter();
    pool.emit("connect", client);
    pool.emit("acquire", client);
    pool.emit("release", undefined, client);
    expect(() => { client.emit("error", Object.assign(new Error("ended"), { code: "57P01" })); }).not.toThrow();
    expect(logged).toEqual([]);
  });
});

describe.skipIf(testUrl === undefined)("a session the server ends while the pool has lent its client out", () => {
  let connection: DatabaseConnection;
  let pool: PgPool;
  let watcher: Client;
  const uncaught: unknown[] = [];
  const logged: unknown[][] = [];
  // Records an uncaught exception instead of letting it end the test process: a measurement, never a cure. It is
  // attached to the process, not to any client or pool.
  const recordUncaught = (error: unknown): void => { uncaught.push(error); };

  beforeEach(async () => {
    if (testUrl === undefined) throw new Error("VENVIEWER_DB_CLIENT_TEST_DATABASE_URL is required");
    assertTestTarget(testUrl);
    uncaught.length = 0;
    logged.length = 0;
    process.on("uncaughtException", recordUncaught);
    vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => { logged.push(args); });
    connection = createDbConnection(testUrl);
    pool = poolOf(connection);
    watcher = new Client({ connectionString: testUrl, application_name: "db_client_ended_session_watcher" });
    await watcher.connect();
  });

  afterEach(async () => {
    process.off("uncaughtException", recordUncaught);
    vi.restoreAllMocks();
    await watcher.end();
    await connection.close();
  });

  const pidRow = z.object({ pid: z.number().int() });

  async function backendPid(executor: Pick<Database, "execute">): Promise<number> {
    const result = await executor.execute(sql`SELECT pg_backend_pid() AS pid`);
    return pidRow.parse(result.rows[0]).pid;
  }

  /** The backend's state and statement in pg_stat_activity, or null once it has gone. */
  async function stateOf(pid: number): Promise<string | null> {
    const result = await watcher.query<{ state: string | null; query: string }>(
      "SELECT state, query FROM pg_stat_activity WHERE pid = $1",
      [pid],
    );
    const [row] = result.rows;
    if (row === undefined) return null;
    return `${row.state ?? "unknown"}: ${row.query}`;
  }

  async function until(check: () => Promise<boolean>, what: string): Promise<void> {
    for (let look = 0; look < 400; look += 1) {
      if (await check()) return;
      await sleep(25);
    }
    throw new Error(`${what} never happened`);
  }

  /** Whether a promise rejected, without leaving its rejection unhandled meanwhile. */
  function settled(promise: Promise<unknown>): Promise<{ readonly rejected: boolean }> {
    return promise.then(() => ({ rejected: false }), () => ({ rejected: true }));
  }

  function counts(): { readonly total: number; readonly idle: number } {
    return { total: pool.totalCount, idle: pool.idleCount };
  }

  /** Every client the pool lends out, in order. An `acquire` listener, not an `error` one. */
  function lentClients(): PoolClient[] {
    const lent: PoolClient[] = [];
    pool.on("acquire", (client) => { lent.push(client); });
    return lent;
  }

  it("between two statements of a held transaction: the process lives, the transaction rejects, the dead client is discarded and the next query has a new backend", async () => {
    const lent = lentClients();
    let openGate: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => { openGate = resolve; });
    let heldPid = 0;
    const outcome = settled(connection.db.transaction(async (tx) => {
      heldPid = await backendPid(tx);
      await gate; // the caller stops here, between two statements
    }));
    await until(async () => heldPid !== 0 && (await stateOf(heldPid))?.startsWith("idle in transaction") === true, "the transaction waiting");
    const [client] = lent;
    if (client === undefined) throw new Error("The pool lent out no client");
    // Not events.once: it would add an `error` listener to the client, which is what is being tested.
    const ended = new Promise<void>((resolve) => { client.once("end", () => { resolve(); }); });
    await watcher.query("SELECT pg_terminate_backend($1)", [heldPid]);
    await until(async () => (await stateOf(heldPid)) === null, "the ended backend leaving pg_stat_activity");
    await Promise.race([ended, sleep(2_000)]);
    openGate();

    expect(await outcome).toEqual({ rejected: true });
    expect(uncaught).toEqual([]);
    expect(counts()).toEqual({ total: 0, idle: 0 });
    const nextPid = await backendPid(connection.db);
    expect(nextPid).not.toBe(heldPid);
    expect(counts()).toEqual({ total: 1, idle: 1 });
    expect(logged).toEqual([[IN_USE_WORDS, expect.stringMatching(SERVER_CODE)]]);
  }, 30_000);

  it("during a statement of a held transaction: the process lives, the statement and its transaction reject, the dead client is discarded and the next query has a new backend", async () => {
    let heldPid = 0;
    const outcome = settled(connection.db.transaction(async (tx) => {
      heldPid = await backendPid(tx);
      await tx.execute(sql`SELECT pg_sleep(30)`);
    }));
    await until(async () => heldPid !== 0 && (await stateOf(heldPid)) === "active: SELECT pg_sleep(30)", "the statement running");
    await watcher.query("SELECT pg_terminate_backend($1)", [heldPid]);

    expect(await outcome).toEqual({ rejected: true });
    await until(async () => (await stateOf(heldPid)) === null, "the ended backend leaving pg_stat_activity");
    expect(uncaught).toEqual([]);
    expect(counts()).toEqual({ total: 0, idle: 0 });
    const nextPid = await backendPid(connection.db);
    expect(nextPid).not.toBe(heldPid);
    expect(counts()).toEqual({ total: 1, idle: 1 });
    expect(logged).toEqual([[IN_USE_WORDS, expect.stringMatching(CODE_OR_NONE)]]);
  }, 30_000);

  it("gives a pooled client its listener once for its whole life: the same backend across uses, and a fixed listener count when idle", async () => {
    const lent = lentClients();
    const pids: number[] = [];
    const listenersWhenIdle: number[] = [];
    // A transaction, a one-shot query and a transaction again: both ways the pool lends a client out.
    const uses: readonly (() => Promise<number>)[] = [
      () => connection.db.transaction((tx) => backendPid(tx)),
      () => backendPid(connection.db),
      () => connection.db.transaction((tx) => backendPid(tx)),
    ];
    for (const use of uses) {
      pids.push(await use());
      await until(() => Promise.resolve(pool.idleCount === 1), "the client going back to the pool");
      const client = lent[lent.length - 1];
      if (client === undefined) throw new Error("The pool lent out no client");
      listenersWhenIdle.push(client.listenerCount("error"));
    }

    expect(new Set(pids).size).toBe(1);
    expect(new Set(lent).size).toBe(1);
    // The pool's own listener for an idle client, and the factory's: two, however often the client is lent out.
    expect(listenersWhenIdle).toEqual([2, 2, 2]);
    expect(counts()).toEqual({ total: 1, idle: 1 });
    expect(logged).toEqual([]);
    expect(uncaught).toEqual([]);
  }, 30_000);

  it("an idle client's ended session is logged once, by the pool's own listener, and the pool replaces the client", async () => {
    const idlePid = await backendPid(connection.db);
    expect(counts()).toEqual({ total: 1, idle: 1 });
    await watcher.query("SELECT pg_terminate_backend($1)", [idlePid]);
    await until(() => Promise.resolve(pool.totalCount === 0), "the pool discarding the idle client");
    await sleep(200); // the connection's end, which emits once more, has come too

    expect(uncaught).toEqual([]);
    expect(logged.map(([words]) => words)).toEqual([IDLE_WORDS]);
    const nextPid = await backendPid(connection.db);
    expect(nextPid).not.toBe(idlePid);
    expect(counts()).toEqual({ total: 1, idle: 1 });
  }, 30_000);
});
