import * as net from "node:net";
import { Pool } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  ConnectionWaitRefusal,
  connectionWaitRefusalIn,
  limitConnectionWait,
  logConnectionWait,
  PERSON_CONNECTION_WAIT_MS,
  UNATTENDED_CONNECTION_WAIT_MS,
  type StartTimer,
} from "../db/connection-wait.js";

// ---------------------------------------------------------------------------
// The limit on waiting for a connection, in its parts (db/connection-wait.ts).
// Its orders are the model's (db-client-connection-wait-model.test.ts), its
// effect on a real PostgreSQL the client suites' (db-client-connection-wait-*).
// ---------------------------------------------------------------------------

/** drizzle's own wrapping of a failed one-shot query, as it builds it: the pool's answer as its cause. */
class WrappedQueryError extends Error {
  constructor(cause: unknown) {
    super("Failed query: select 1\nparams: ");
    this.cause = cause;
  }
}

describe("the numbers", () => {
  it("a person waits at most 10 s for a connection; a script or the nightly clean-up at most a minute", () => {
    // Over three times a sleeping database's slowest measured wake (about 3 s); a third of the API's own 30 s
    // socket timeout. See db/connection-wait.ts and the task's record.
    expect(PERSON_CONNECTION_WAIT_MS).toBe(10_000);
    expect(UNATTENDED_CONNECTION_WAIT_MS).toBe(60_000);
  });
});

describe("finding a refusal", () => {
  const refusal = new ConnectionWaitRefusal("DB_POOL_FULL", 10_000);

  it("finds it as thrown, as a cause, and as a cause's cause", () => {
    expect(connectionWaitRefusalIn(refusal)).toBe(refusal);
    expect(connectionWaitRefusalIn(new WrappedQueryError(refusal))).toBe(refusal);
    expect(connectionWaitRefusalIn(new Error("outer", { cause: new WrappedQueryError(refusal) }))).toBe(refusal);
  });

  it("finds none in another error, a value that is not an error, or a cycle of causes", () => {
    const cycle = new Error("one");
    cycle.cause = new Error("two", { cause: cycle });
    expect([
      connectionWaitRefusalIn(new Error("deadlock detected")),
      connectionWaitRefusalIn({ code: "DB_POOL_FULL", name: "ConnectionWaitRefusal" }),
      connectionWaitRefusalIn("DB_POOL_FULL"),
      connectionWaitRefusalIn(null),
      connectionWaitRefusalIn(cycle),
    ]).toEqual([null, null, null, null, null]);
  });

  it("says what it is by its code and the limit, never by anything a person typed", () => {
    expect({ name: refusal.name, code: refusal.code, waitedMs: refusal.waitedMs, message: refusal.message })
      .toEqual({ name: "ConnectionWaitRefusal", code: "DB_POOL_FULL", waitedMs: 10_000, message: "No database connection came free within 10000 ms" });
    expect(new ConnectionWaitRefusal("DB_UNREACHABLE", 60_000).message).toBe("No database connection was made within 60000 ms");
  });
});

describe("the episode's lines for a process with no request logger", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("are fixed words and counts", () => {
    const lines: unknown[][] = [];
    vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => { lines.push(args); });
    logConnectionWait({ kind: "refusing", code: "DB_POOL_FULL", limitMs: 60_000, counts: { lent: 10, connecting: 0, idle: 0, queued: 3, size: 10 } });
    logConnectionWait({ kind: "answering", refused: 7, forMs: 61_250 });
    expect(lines).toEqual([
      ["[db pool] callers refused: no connection within 60000 ms (DB_POOL_FULL); 10 of 10 lent, 0 being made, 0 idle, 3 queued"],
      ["[db pool] callers answered again: 7 refused over 61250 ms"],
    ]);
  });

  it("a log that throws ends nothing", () => {
    vi.spyOn(console, "error").mockImplementation(() => { throw new Error("the log itself failed"); });
    expect(() => { logConnectionWait({ kind: "answering", refused: 1, forMs: 1 }); }).not.toThrow();
  });
});

describe("the limit on a pool", () => {
  const sockets = new Set<net.Socket>();
  const silent = net.createServer((socket) => {
    sockets.add(socket);
    socket.on("error", () => { socket.destroy(); });
    socket.on("close", () => { sockets.delete(socket); });
  });
  let silentUrl = "";

  beforeAll(async () => {
    await new Promise<void>((resolve) => { silent.listen(0, "127.0.0.1", resolve); });
    const address = silent.address();
    if (address === null || typeof address === "string") throw new Error("The silent server has no port");
    silentUrl = `postgresql://postgres:postgres@127.0.0.1:${String(address.port)}/venviewer_db_client_test`;
  });

  afterAll(async () => {
    for (const socket of sockets) socket.destroy();
    await new Promise<void>((resolve) => { silent.close(() => { resolve(); }); });
  });

  /** A clock the case turns by hand: each limit started, and what passing it does. */
  function handClock(): { readonly started: (() => void)[]; readonly startTimer: StartTimer } {
    const started: (() => void)[] = [];
    return { started, startTimer: (run) => { started.push(run); return () => undefined; } };
  }

  it("governs a one-shot query too: when its limit passes it is refused, as the database unreachable when the connection was still being made", async () => {
    const pool = new Pool({ connectionString: silentUrl, max: 10 });
    const clock = handClock();
    const events: unknown[] = [];
    limitConnectionWait(pool, { size: 10, limitMs: 1_000, onEvent: (event) => { events.push(event); }, startTimer: clock.startTimer });
    const outcome = pool.query("select 1").then(() => "answered", (error: unknown) => connectionWaitRefusalIn(error)?.code ?? "another error");
    await vi.waitFor(() => { expect(clock.started).toHaveLength(1); });
    clock.started[0]?.();
    expect(await outcome).toBe("DB_UNREACHABLE");
    expect(events).toMatchObject([{ kind: "refusing", code: "DB_UNREACHABLE", limitMs: 1_000, counts: { lent: 0, connecting: 1, idle: 0, size: 10 } }]);
    void pool.end().catch(() => undefined);
  });

  it("a pool already closed answers at once with its own error, and starts no limit", async () => {
    const pool = new Pool({ connectionString: silentUrl, max: 10 });
    const clock = handClock();
    limitConnectionWait(pool, { size: 10, limitMs: 1_000, onEvent: () => undefined, startTimer: clock.startTimer });
    await pool.end();
    await expect(pool.connect()).rejects.toThrow("Cannot use a pool after calling end on the pool");
    expect(clock.started).toHaveLength(0);
  });
});
