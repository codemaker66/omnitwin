import * as net from "node:net";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createDbConnection } from "../db/client.js";
import {
  besideTheRequest,
  connectionBudgetMs,
  ConnectionWaitRefusal,
  connectionWaitRefusalIn,
  keptUntilClosed,
  limitConnectionWait,
  logConnectionWait,
  PERSON_CONNECTION_WAIT_MS,
  unattended,
  UNATTENDED_CONNECTION_WAIT_MS,
  withinConnectionBudget,
  workBesideSettled,
  type ConnectionBudget,
  type ConnectionWaitEvent,
  type StartTimer,
  type TimerPurpose,
} from "../db/connection-wait.js";
import * as schema from "../db/schema.js";
import { sendEmailAsync } from "../services/email.js";
import { pushForReply } from "../services/push-triggers.js";

// ---------------------------------------------------------------------------
// The limit on waiting for a connection, in its parts (db/connection-wait.ts):
// what a request's budget leaves each wait, and what work beside a request,
// e-mails and pushes wait as. Its orders are the model's
// (db-client-connection-wait-model.test.ts), its effect on a real PostgreSQL
// the client suites' (db-client-connection-wait-*).
// ---------------------------------------------------------------------------

/** drizzle's own wrapping of a failed one-shot query, as it builds it: the pool's answer as its cause. */
class WrappedQueryError extends Error {
  constructor(cause: unknown) {
    super("Failed query: select 1\nparams: ");
    this.cause = cause;
  }
}

describe("the numbers", () => {
  it("a person waits at most 10 s at a time and 20 s in all inside the API's 30 s socket; a script, the nightly clean-up or work nobody waits for at most a minute", () => {
    // Over three times a sleeping database's slowest measured wake (about 3 s); the budget ends a whole wait before
    // the API's own 30 s socket timeout. See db/connection-wait.ts and the task's record.
    expect(PERSON_CONNECTION_WAIT_MS).toBe(10_000);
    expect(UNATTENDED_CONNECTION_WAIT_MS).toBe(60_000);
    expect(connectionBudgetMs(30_000)).toBe(20_000);
    expect(connectionBudgetMs(6_000, 2_000)).toBe(4_000);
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

  it("say so when callers were refused at once, their requests' time for waiting having run out with the pool full", () => {
    const lines: unknown[][] = [];
    vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => { lines.push(args); });
    logConnectionWait({ kind: "refusing", code: "DB_POOL_FULL", limitMs: 0, counts: { lent: 10, connecting: 0, idle: 0, queued: 4, size: 10 } });
    expect(lines).toEqual([
      ["[db pool] callers refused: their requests' time for waiting had run out (DB_POOL_FULL); 10 of 10 lent, 0 being made, 0 idle, 4 queued"],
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

  /** A clock that only notes each timer asked of it, and never turns. */
  function notingClock(): { readonly asked: { readonly ms: number; readonly purpose: TimerPurpose }[]; readonly startTimer: StartTimer } {
    const asked: { readonly ms: number; readonly purpose: TimerPurpose }[] = [];
    return { asked, startTimer: (_run, ms, purpose) => { asked.push({ ms, purpose }); return () => undefined; } };
  }

  /** The limits asked so far, without the episodes' quiet times. */
  function limitsOf(clock: ReturnType<typeof notingClock>): number[] {
    return clock.asked.filter((timer) => timer.purpose === "limit").map((timer) => timer.ms);
  }

  const budget = (leftMs: number, answered = false): ConnectionBudget => ({ deadline: Date.now() + leftMs, waitMs: PERSON_CONNECTION_WAIT_MS, answered: () => answered });

  it("a request's waits take what its budget leaves, a person's wait at most; with nothing left it is refused at once and never queued; outside a request, once answered, or as unattended work, the pool's own limit", async () => {
    // Nothing answers at that address, and the clock never turns: every caller waits, and each limit is only noted.
    const pool = new Pool({ connectionString: silentUrl, max: 1 });
    pool.on("error", () => undefined);
    const clock = notingClock();
    const events: ConnectionWaitEvent[] = [];
    limitConnectionWait(pool, { size: 1, limitMs: UNATTENDED_CONNECTION_WAIT_MS, onEvent: (event) => { events.push(event); }, startTimer: clock.startTimer });
    const waiting: Promise<unknown>[] = [];
    const wait = (): void => { waiting.push(pool.connect().catch(() => undefined)); };
    try {
      withinConnectionBudget(budget(20_000), wait);
      withinConnectionBudget(budget(1_200), wait);
      withinConnectionBudget(budget(20_000, true), wait);
      wait();
      withinConnectionBudget(budget(20_000), () => { unattended(wait); });
      const [personsWait, whatIsLeft, ...poolsOwn] = limitsOf(clock);
      expect(personsWait).toBe(PERSON_CONNECTION_WAIT_MS);
      expect(whatIsLeft).toBeGreaterThan(1_000);
      expect(whatIsLeft).toBeLessThanOrEqual(1_200);
      expect(poolsOwn).toEqual([UNATTENDED_CONNECTION_WAIT_MS, UNATTENDED_CONNECTION_WAIT_MS, UNATTENDED_CONNECTION_WAIT_MS]);
      expect(events).toEqual([]);

      // Nothing left: refused at once, no limit started, nothing added to the pool's queue, and counted.
      const queued = pool.waitingCount;
      let answer: unknown = "still waiting in the pool's queue";
      withinConnectionBudget(budget(-1), () => {
        void pool.connect().then(() => { answer = "a connection"; }, (error: unknown) => { answer = error; });
      });
      await new Promise<void>((resolve) => { setTimeout(resolve, 50); });
      const refusal = connectionWaitRefusalIn(answer);
      expect(refusal === null ? answer : { name: refusal.name, waitedMs: refusal.waitedMs }).toEqual({ name: "ConnectionWaitRefusal", waitedMs: 0 });
      expect(limitsOf(clock)).toHaveLength(5);
      expect(pool.waitingCount).toBe(queued);
      expect(events).toMatchObject([{ kind: "refusing", limitMs: 0 }]);
    } finally {
      void pool.end().catch(() => undefined);
    }
  });

  it("work beside a request waits for its connections as unattended work does, and the request waits for it only until its own time runs out", async () => {
    const pool = new Pool({ connectionString: silentUrl, max: 1 });
    pool.on("error", () => undefined);
    const clock = notingClock();
    limitConnectionWait(pool, { size: 1, limitMs: UNATTENDED_CONNECTION_WAIT_MS, onEvent: () => undefined, startTimer: clock.startTimer });
    let finish: () => void = () => undefined;
    const unfinished = new Promise<void>((resolve) => { finish = resolve; });
    try {
      const startedAt = Date.now();
      const beside = withinConnectionBudget(budget(300), () => besideTheRequest(async () => {
        void pool.connect().catch(() => undefined);
        await unfinished;
      }));
      const outcome = await Promise.race([
        beside.then(() => "answered"),
        new Promise<string>((resolve) => { setTimeout(() => { resolve("still waiting for the work"); }, 2_000); }),
      ]);
      expect(outcome).toBe("answered");
      expect(Date.now() - startedAt).toBeGreaterThanOrEqual(250);
      expect(limitsOf(clock)).toEqual([UNATTENDED_CONNECTION_WAIT_MS]);
    } finally {
      finish();
      void pool.end().catch(() => undefined);
    }
  });

  it("a request whose time for waiting has run out is still served when it would not queue: with room to make a connection, it takes a person's wait and nothing is refused", () => {
    const pool = new Pool({ connectionString: silentUrl, max: 2 });
    pool.on("error", () => undefined);
    const clock = notingClock();
    const events: ConnectionWaitEvent[] = [];
    limitConnectionWait(pool, { size: 2, limitMs: UNATTENDED_CONNECTION_WAIT_MS, onEvent: (event) => { events.push(event); }, startTimer: clock.startTimer });
    try {
      withinConnectionBudget(budget(-1), () => { void pool.connect().catch(() => undefined); });
      expect(limitsOf(clock)).toEqual([PERSON_CONNECTION_WAIT_MS]);
      expect(events).toEqual([]);
    } finally {
      void pool.end().catch(() => undefined);
    }
  });

  it("two pieces of work beside one request keep their order after its time runs out: the second waits for the first", async () => {
    const order: string[] = [];
    let letFirstFinish: () => void = () => undefined;
    const firstMayFinish = new Promise<void>((resolve) => { letFirstFinish = resolve; });
    const answered = await withinConnectionBudget(budget(100), async () => {
      await besideTheRequest(async () => {
        await firstMayFinish;
        order.push("the deal moved");
      });
      await besideTheRequest(async () => {
        await Promise.resolve();
        order.push("the change announced");
      });
      return "answered";
    });
    expect({ answered, order }).toEqual({ answered: "answered", order: [] });
    letFirstFinish();
    await vi.waitFor(() => { expect(order).toHaveLength(2); });
    expect(order).toEqual(["the deal moved", "the change announced"]);
  });

  it("a closing pool waits for the work beside a request still running before it ends", async () => {
    const connection = createDbConnection(silentUrl, { onConnectionWait: () => undefined });
    const order: string[] = [];
    let letWorkFinish: () => void = () => undefined;
    const workMayFinish = new Promise<void>((resolve) => { letWorkFinish = resolve; });
    const work = besideTheRequest(async () => {
      await workMayFinish;
      order.push("the work beside a request finished");
    });
    const closing = connection.close().then(() => { order.push("the pool ended"); });
    await new Promise<void>((resolve) => { setTimeout(resolve, 200); });
    expect(order).toEqual([]);
    letWorkFinish();
    await work;
    await closing;
    expect(order).toEqual(["the work beside a request finished", "the pool ended"]);
  }, 10_000);

  it("a closing pool waits for an e-mail handed on just before it closes", async () => {
    const connection = createDbConnection(silentUrl, { onConnectionWait: () => undefined });
    const order: string[] = [];
    let letRecordFinish: () => void = () => undefined;
    const recordMayFinish = new Promise<void>((resolve) => { letRecordFinish = resolve; });
    let emailDone: () => void = () => undefined;
    const emailFinished = new Promise<void>((resolve) => { emailDone = resolve; });
    // The e-mail's record waits until let go; with no provider key it is then marked as not sent for real.
    const db = {
      insert: () => ({ values: () => recordMayFinish.then(() => { order.push("the e-mail recorded"); }) }),
      update: () => ({ set: () => ({ where: () => Promise.resolve().then(() => { emailDone(); }) }) }),
    };
    const key = process.env["RESEND_API_KEY"];
    delete process.env["RESEND_API_KEY"];
    try {
      sendEmailAsync({ to: "", subject: "A notice", html: "<p>A notice</p>" }, { db: db as never, idempotencyKey: "connection-wait:email-at-close" });
      const closing = connection.close().then(() => { order.push("the pool ended"); });
      await new Promise<void>((resolve) => { setTimeout(resolve, 200); });
      expect(order).toEqual([]);
      const letGoAt = Date.now();
      letRecordFinish();
      await closing;
      // Ended for the e-mail, not at the 5 s limit a close waits for other work.
      expect({ order, endedSoonAfter: Date.now() - letGoAt < 1_000 }).toEqual({ order: ["the e-mail recorded", "the pool ended"], endedSoonAfter: true });
    } finally {
      // The e-mail is let go and finished whatever happens, so it is not left behind to hold a later case's close.
      letRecordFinish();
      await emailFinished;
      if (key !== undefined) process.env["RESEND_API_KEY"] = key;
    }
  }, 10_000);

  it("a closing pool waits for work that starts while it waits, not only the work in hand when it began", async () => {
    const connection = createDbConnection(silentUrl, { onConnectionWait: () => undefined });
    const order: string[] = [];
    let letLaterFinish: () => void = () => undefined;
    const laterMayFinish = new Promise<void>((resolve) => { letLaterFinish = resolve; });
    // Work beside a request that, once running, sets off work nobody waits for, as a notice sends an e-mail.
    void besideTheRequest(async () => {
      await new Promise<void>((resolve) => { setTimeout(resolve, 50); });
      void keptUntilClosed(laterMayFinish.then(() => { order.push("the later work finished"); }));
    });
    const closing = connection.close().then(() => { order.push("the pool ended"); });
    let letGoAt = Number.POSITIVE_INFINITY;
    try {
      await new Promise<void>((resolve) => { setTimeout(resolve, 300); });
      expect(order).toEqual([]);
      letGoAt = Date.now();
    } finally {
      // Let go whatever happens, so no work is left behind for the cases after this one.
      letLaterFinish();
      await laterMayFinish;
    }
    await closing;
    // Ended for the later work, not at the 5 s limit a close waits for other work.
    expect({ order, endedSoonAfter: Date.now() - letGoAt < 1_000 }).toEqual({ order: ["the later work finished", "the pool ended"], endedSoonAfter: true });
  }, 10_000);

  it("says whether any work nobody waits for is left", async () => {
    let letWorkFinish: () => void = () => undefined;
    const work = keptUntilClosed(new Promise<void>((resolve) => { letWorkFinish = resolve; }));
    try {
      expect(await workBesideSettled(20)).toBe(false);
    } finally {
      letWorkFinish();
      await work;
    }
    expect(await workBesideSettled(20)).toBe(true);
  });

  it("an e-mail sent from a request, and a push it sets off, wait for their connections as unattended work does, not as the person's request", async () => {
    const pool = new Pool({ connectionString: silentUrl, max: 1 });
    pool.on("error", () => undefined);
    const clock = notingClock();
    limitConnectionWait(pool, { size: 1, limitMs: UNATTENDED_CONNECTION_WAIT_MS, onEvent: () => undefined, startTimer: clock.startTimer });
    const db = drizzle(pool, { schema });
    try {
      withinConnectionBudget(budget(20_000), () => {
        sendEmailAsync({ to: "", subject: "A notice", html: "<p>A notice</p>" }, { db, idempotencyKey: "connection-wait:unattended-email" });
      });
      await vi.waitFor(() => { expect(limitsOf(clock)).toHaveLength(1); });
      withinConnectionBudget(budget(20_000), () => {
        void pushForReply(db, {
          requestId: "44444444-4444-4444-8444-444444444444",
          messageId: "connection-wait-unattended-push",
          authorUserId: null,
          authorName: "",
          body: "",
          thread: { venueId: "55555555-5555-4555-8555-555555555555", audience: "staff-private", subject: "request", eventId: null },
        }).catch(() => undefined);
      });
      await vi.waitFor(() => { expect(limitsOf(clock)).toHaveLength(2); });
      expect(limitsOf(clock)).toEqual([UNATTENDED_CONNECTION_WAIT_MS, UNATTENDED_CONNECTION_WAIT_MS]);
    } finally {
      void pool.end().catch(() => undefined);
    }
  });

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
