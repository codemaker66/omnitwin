import { randomUUID } from "node:crypto";
import { request as httpRequest } from "node:http";
import * as net from "node:net";
import websocket from "@fastify/websocket";
import { Pool as NeonPool } from "@neondatabase/serverless";
import { sql } from "drizzle-orm";
import Fastify, { type LightMyRequestResponse } from "fastify";
import { Client, Pool as PgPool, type PoolClient } from "pg";
import { afterEach, beforeEach, expect, it } from "vitest";
import { createDbConnection, type Database, type DatabaseConnection } from "../../db/client.js";
import { withinConnectionBudget, type ConnectionWaitEvent } from "../../db/connection-wait.js";
import { validateEnv } from "../../env.js";
import { registerConnectionBudget } from "../../middleware/connection-budget.js";
import { registerErrorNormalizer } from "../../middleware/error-normalizer.js";
import { openRefusingListener, type RefusingListener } from "./refusing-listener.js";

// ---------------------------------------------------------------------------
// The cases of a request waiting for a database connection, on the API's own
// pool and through the API's own app, against a real PostgreSQL. Ten
// connections are held the way slow requests hold them: ten transactions whose
// BEGIN the listener of the refused-BEGIN cases (helpers/refusing-listener.ts)
// keeps until an eleventh arrives. One suite runs them with pg's pool, another
// with the Neon driver's.
//
// Before the limit, a request that found all ten lent out waited without end:
// these cases bound every wait they make, and fail on that line. Beyond its
// types they import only the request's budget and its hook, which the code
// before never reads, so they run on the code before it.
// ---------------------------------------------------------------------------

export interface SilentServer {
  /** A TCP port that accepts a connection and never answers: pg's address. */
  readonly port: number;
  /** A WebSocket address that accepts and never answers: the Neon driver's `wsProxy`. */
  readonly wsProxy: string;
  close(): Promise<void>;
}

export interface ConnectionWaitTarget {
  readonly driver: "pg" | "neon";
  /** The suite's own database, checked by the suite's guard when a case starts. */
  readonly testUrl: () => string;
  /** The DATABASE_URL that reaches the database through the listener with this driver. */
  readonly databaseUrl: (listener: RefusingListener) => string;
  /** The DATABASE_URL that reaches a server which takes a connection and never answers. */
  readonly silentUrl: (silent: SilentServer) => string;
}

/** The limit the pool cases give their pools; the app case runs the API's own. */
const LIMIT_MS = 2_000;
/** A person's limit in the API (db/connection-wait.ts PERSON_CONNECTION_WAIT_MS), written here so this file runs on the code before it. */
const PERSON_LIMIT_MS = 10_000;
/** What a request refused for want of a connection is told (lib/errors.ts NO_CONNECTION_REFUSAL). */
const NO_CONNECTION_WORDS = "Venviewer is too busy to do this just now. Try again in a moment.";
/** A health check's whole answer (db/client.ts HEALTH_PROBE_MS), written here so this file runs on the code before it. */
const HEALTH_MS = 5_000;
const POOL_FULL_HEALTH = { status: "degraded", code: "DB_POOL_FULL", message: "Every database connection is in use and none came free within 5 s." };
const UNREACHABLE_HEALTH = { status: "degraded", code: "DB_UNREACHABLE", message: "The database could not be reached within 5 s." };

type Outcome = { readonly ok: true } | { readonly ok: false; readonly error: unknown };

function settled(promise: PromiseLike<unknown>): Promise<Outcome> {
  return new Promise<Outcome>((resolve) => {
    promise.then(() => { resolve({ ok: true }); }, (error: unknown) => { resolve({ ok: false, error }); });
  });
}

async function within<T>(promise: PromiseLike<T>, seconds: number, what: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => { reject(new Error(`${what}: not answered within ${String(seconds)} s`)); }, seconds * 1000);
  });
  try {
    return await Promise.race([Promise.resolve(promise), late]);
  } finally {
    clearTimeout(timer);
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => { setTimeout(resolve, ms); });
}

async function until(check: () => boolean, what: string, looks = 1_200): Promise<void> {
  for (let look = 0; look < looks; look += 1) {
    if (check()) return;
    await sleep(25);
  }
  throw new Error(`${what} never happened`);
}

/** The refusal among an error and its causes, read without importing it: its name and code, or null. */
function refusalOf(outcome: Outcome): { readonly name: string; readonly code: string } | null {
  let current: unknown = outcome.ok ? null : outcome.error;
  for (let depth = 0; depth < 8 && typeof current === "object" && current !== null; depth += 1) {
    if (Reflect.get(current, "name") === "ConnectionWaitRefusal") return { name: "ConnectionWaitRefusal", code: String(Reflect.get(current, "code")) };
    current = Reflect.get(current, "cause");
  }
  return null;
}

/** A server that takes connections and never says a word, over TCP and over a WebSocket. */
export async function openSilentServer(): Promise<SilentServer> {
  const sockets = new Set<net.Socket>();
  const tcp = net.createServer((socket) => {
    sockets.add(socket);
    socket.on("error", () => { socket.destroy(); });
    socket.on("close", () => { sockets.delete(socket); });
  });
  await new Promise<void>((resolve) => { tcp.listen(0, "127.0.0.1", resolve); });
  const ws = Fastify({ logger: false });
  await ws.register(websocket);
  ws.get("/v2", { websocket: true }, () => {
    // Takes the connection and its startup message, and never answers.
  });
  await ws.listen({ host: "127.0.0.1", port: 0 });
  const tcpAddress = tcp.address();
  const wsAddress = ws.server.address();
  if (tcpAddress === null || typeof tcpAddress === "string" || wsAddress === null || typeof wsAddress === "string") {
    throw new Error("The silent server has no port");
  }
  return {
    port: tcpAddress.port,
    wsProxy: `127.0.0.1:${String(wsAddress.port)}/v2`,
    close: async () => {
      for (const socket of sockets) socket.destroy();
      await ws.close();
      await new Promise<void>((resolve) => { tcp.close(() => { resolve(); }); });
    },
  };
}

/** The pool's size (db/client.ts). */
const POOL_SIZE = 10;

interface CountedPool {
  readonly totalCount: number;
  readonly idleCount: number;
  readonly waitingCount: number;
  /** A connection taken by hand and held, as a slow request holds one. */
  connect(): Promise<PoolClient>;
  /** Told of every connection the pool lends. */
  on(event: "acquire", listener: () => void): unknown;
}

/**
 * Takes connections of a pool by hand into `held`, every one unless told how many. They come by the pool's own `connect`,
 * over which the API puts its limit (db/connection-wait.ts): the limits below are short so that a case is, and a busy
 * machine once took longer than two seconds to make one of the ten, so that the case was refused before it had begun
 * (27 Dec 2026).
 */
async function take(pool: CountedPool, held: PoolClient[], count = POOL_SIZE): Promise<void> {
  const connect = Reflect.get(Object.getPrototypeOf(pool) as object, "connect") as CountedPool["connect"];
  const taken = Array.from({ length: count }, async () => { held.push(await connect.call(pool)); });
  await within(Promise.all(taken), 30, `${String(count)} connections of the pool`);
}

/** The same, made and idle: what a case asks for from here on waits for none to be made. A health check has five seconds
 *  for its connection and its SELECT 1 together, and a machine with three times its work took longer to make one. */
async function makeReady(pool: CountedPool, count = POOL_SIZE): Promise<void> {
  const held: PoolClient[] = [];
  try {
    await take(pool, held, count);
  } finally {
    for (const client of held) client.release();
  }
}

/** The API's own app has a pool of its own, which cannot be made ready: a connection that took longer to make than a
 *  health check has is there for the next one. */
async function firstHealthCheck(ask: () => Promise<{ readonly status: number; readonly body: unknown }>): Promise<void> {
  let answer = await within(ask(), 30, "the first health check");
  for (let again = 0; answer.status !== 200 && again < 3; again += 1) answer = await within(ask(), 30, "the health check asked again");
  expect(answer).toEqual({ status: 200, body: { status: "ok" } });
}

/** Registers the cases in the caller's describe block. */
export function connectionWaitCases(target: ConnectionWaitTarget): void {
  let listener: RefusingListener;
  const uncaught: unknown[] = [];
  // Records what would otherwise end the test process: a measurement, never a cure.
  const recordUncaught = (error: unknown): void => { uncaught.push(error); };

  beforeEach(async () => {
    uncaught.length = 0;
    process.on("uncaughtException", recordUncaught);
    process.on("unhandledRejection", recordUncaught);
    listener = await openRefusingListener(target.testUrl());
  });

  afterEach(async () => {
    process.off("uncaughtException", recordUncaught);
    process.off("unhandledRejection", recordUncaught);
    await listener.close();
  });

  function poolOf(connection: DatabaseConnection): CountedPool {
    const pool: unknown = Reflect.get(connection.db, "$client");
    if (target.driver === "pg" && pool instanceof PgPool) return pool;
    if (target.driver === "neon" && pool instanceof NeonPool) return pool;
    throw new Error(`The factory did not build the ${target.driver} pool for this address`);
  }

  /** BEGINs the listener has carried to the database, held ones included. */
  function beginsCarried(): number {
    return listener.links.reduce((sum, link) => sum + link.begins, 0);
  }

  /** Lets the held BEGINs through: the eleventh BEGIN, on a connection of its own. */
  async function letGo(released: Promise<void>): Promise<void> {
    const opener = new Client({ connectionString: listener.url });
    await within(opener.connect(), 30, "the connection that lets the ten go");
    try {
      await within(opener.query("begin"), 30, "the BEGIN that lets the ten go");
      await opener.query("rollback");
    } finally {
      await opener.end();
    }
    await within(released, 30, "the ten let go");
  }

  /** Ten transactions, each holding a connection at its BEGIN until `letGo`. */
  async function holdTen(db: Database): Promise<{ readonly holders: readonly Promise<Outcome>[]; readonly released: Promise<void> }> {
    const released = listener.holdUntil(11, "begin");
    const holders = Array.from({ length: 10 }, () => settled(db.transaction((tx) => tx.execute(sql`select 1`))));
    await until(() => beginsCarried() === 10, "ten transactions holding a connection each");
    return { holders, released };
  }

  it("ten connections held: one request and then a hundred are each refused at the limit with the pool's code, none of their statements reaches the database, and once the ten let go the pool lends ten at once", async () => {
    const events: ConnectionWaitEvent[] = [];
    const connection = createDbConnection(target.databaseUrl(listener), { connectionWaitMs: LIMIT_MS, onConnectionWait: (event) => { events.push(event); } });
    const channel = `connection_wait_${randomUUID().replaceAll("-", "")}`;
    const notify = (payload: string): string => `select pg_notify('${channel}', '${payload}')`;
    const heard: string[] = [];
    const watcher = new Client({ connectionString: target.testUrl() });
    try {
      const { db } = connection;
      const pool = poolOf(connection);
      await watcher.connect();
      watcher.on("notification", (message) => { heard.push(message.payload ?? ""); });
      await watcher.query(`LISTEN ${channel}`);
      await makeReady(pool);
      await within(db.execute(sql`select 1`), 30, "the first query");
      const ten = await holdTen(db);

      const oneStartedAt = Date.now();
      const one = await within(settled(db.execute(sql.raw(notify("refused one")))), LIMIT_MS / 1000 + 8, "one request while ten connections are held");
      const oneWaited = Date.now() - oneStartedAt;
      expect(refusalOf(one)).toEqual({ name: "ConnectionWaitRefusal", code: "DB_POOL_FULL" });
      expect(oneWaited).toBeGreaterThanOrEqual(LIMIT_MS - 50);
      expect(oneWaited).toBeLessThan(LIMIT_MS + 2_000);

      const hundredStartedAt = Date.now();
      const hundred = Array.from({ length: 100 }, (_unused, n) => (n % 2 === 0
        ? settled(db.execute(sql.raw(notify(`refused ${String(n)}`))))
        : settled(db.transaction((tx) => tx.execute(sql.raw(notify(`refused ${String(n)}`)))))));
      const refused = await within(Promise.all(hundred), LIMIT_MS / 1000 + 8, "a hundred requests while ten connections are held");
      expect(Date.now() - hundredStartedAt).toBeLessThan(LIMIT_MS + 2_000);
      expect(refused.map(refusalOf)).toEqual(Array.from({ length: 100 }, () => ({ name: "ConnectionWaitRefusal", code: "DB_POOL_FULL" })));

      await letGo(ten.released);
      expect((await within(Promise.all(ten.holders), 30, "the ten that held")).map((outcome) => outcome.ok)).toEqual(Array.from({ length: 10 }, () => true));
      // The connections that came for the refused went straight back: the pool lends ten at once.
      const afterwards = await within(Promise.all(Array.from({ length: 10 }, () => settled(db.execute(sql`select 1`)))), 30, "ten statements at once, the ten let go");
      expect(afterwards.map((outcome) => outcome.ok)).toEqual(Array.from({ length: 10 }, () => true));
      await within(db.transaction((tx) => tx.execute(sql`select 1`)), 30, "a transaction, the ten let go");
      // A statement answered after the refusals notifies; no refused one ever does, then or later.
      await within(db.execute(sql.raw(notify("answered"))), 30, "a statement after the ten let go");
      await until(() => heard.includes("answered"), "the answered statement heard");
      await sleep(500);
      expect(heard).toEqual(["answered"]);
      expect({ waiting: pool.waitingCount, idle: pool.idleCount === pool.totalCount, withinSize: pool.totalCount <= 10 })
        .toEqual({ waiting: 0, idle: true, withinSize: true });
      // One line when refusals began, and one once nobody had been refused for the quiet time and the pool had
      // answered since, with counts.
      await until(() => events.length >= 2, "the line that says callers are answered again");
      expect(events.map((event) => event.kind)).toEqual(["refusing", "answering"]);
      expect(events[0]).toMatchObject({ kind: "refusing", code: "DB_POOL_FULL", limitMs: LIMIT_MS, counts: { lent: 10, connecting: 0, idle: 0, size: 10 } });
      expect(events[1]).toMatchObject({ kind: "answering", refused: 101 });
      expect(uncaught).toEqual([]);
    } finally {
      await watcher.end().catch(() => undefined);
      // Bounded: a pool that lost clients never finishes closing.
      await within(connection.close(), 15, "closing the pool").catch(() => undefined);
    }
  }, 120_000);

  it("a connection being made that never comes: every request is refused at the limit as the database unreachable, and the process lives", async () => {
    const silent = await openSilentServer();
    const events: ConnectionWaitEvent[] = [];
    const connection = createDbConnection(target.silentUrl(silent), { connectionWaitMs: LIMIT_MS, onConnectionWait: (event) => { events.push(event); } });
    try {
      const { db } = connection;
      const startedAt = Date.now();
      const five = [
        ...Array.from({ length: 3 }, () => settled(db.execute(sql`select 1`))),
        ...Array.from({ length: 2 }, () => settled(db.transaction((tx) => tx.execute(sql`select 1`)))),
      ];
      const refused = await within(Promise.all(five), LIMIT_MS / 1000 + 8, "five requests to a database that never answers");
      expect(Date.now() - startedAt).toBeLessThan(LIMIT_MS + 2_000);
      expect(refused.map(refusalOf)).toEqual(Array.from({ length: 5 }, () => ({ name: "ConnectionWaitRefusal", code: "DB_UNREACHABLE" })));
      expect(events).toMatchObject([{ kind: "refusing", code: "DB_UNREACHABLE", counts: { lent: 0, connecting: 5, size: 10 } }]);
      expect(uncaught).toEqual([]);
    } finally {
      // Bounded: connections still being made keep the pool from finishing.
      await within(connection.close(), 5, "closing the pool").catch(() => undefined);
      await silent.close();
    }
  }, 60_000);

  it("the pool closing with requests queued: each is refused at the limit, never left waiting, and the close finishes once the ten let go", async () => {
    const connection = createDbConnection(target.databaseUrl(listener), { connectionWaitMs: LIMIT_MS, onConnectionWait: () => undefined });
    try {
      const { db } = connection;
      await makeReady(poolOf(connection));
      await within(db.execute(sql`select 1`), 30, "the first query");
      const ten = await holdTen(db);
      const queued = Array.from({ length: 3 }, () => settled(db.execute(sql`select 1`)));
      const closing = connection.close();
      const refused = await within(Promise.all(queued), LIMIT_MS / 1000 + 8, "three requests queued while the pool closes");
      expect(refused.map(refusalOf)).toEqual(Array.from({ length: 3 }, () => ({ name: "ConnectionWaitRefusal", code: "DB_POOL_FULL" })));
      await letGo(ten.released);
      await within(Promise.all(ten.holders), 30, "the ten that held");
      await within(closing, 30, "the pool closing once the ten let go");
      expect(uncaught).toEqual([]);
    } finally {
      await within(connection.close(), 15, "closing the pool").catch(() => undefined);
    }
  }, 60_000);

  // --- One budget for the whole request ---------------------------------------

  it("one request over a real socket that waits for a connection five times, while one held connection is let go every 1.5 s, is answered 503 within its budget, before its socket's timeout, and nothing of it reaches the database after the answer", async () => {
    // The API's own proportions, scaled down: a 6 s socket timeout, a 2 s wait, so a 4 s budget.
    const WAIT_MS = 2_000;
    const SOCKET_MS = 3 * WAIT_MS;
    const LET_GO_EVERY_MS = 1_500;
    const connection = createDbConnection(target.databaseUrl(listener), { connectionWaitMs: WAIT_MS, onConnectionWait: () => undefined });
    const channel = `connection_budget_${randomUUID().replaceAll("-", "")}`;
    const heard: { readonly payload: string; readonly at: number }[] = [];
    const watcher = new Client({ connectionString: target.testUrl() });
    const app = Fastify({ logger: false, connectionTimeout: SOCKET_MS });
    registerErrorNormalizer(app);
    registerConnectionBudget(app, { socketTimeoutMs: SOCKET_MS, waitMs: WAIT_MS });
    // Five statements one after another, as a signed-in save makes five waits; the body is JSON, read on the
    // socket's own events, so the budget must still hold after it.
    app.post<{ Body: { readonly steps: number } }>("/steps", async (request) => {
      for (let step = 1; step <= request.body.steps; step += 1) {
        await connection.db.execute(sql.raw(`select pg_notify('${channel}', 'step ${String(step)}')`));
      }
      return { done: true };
    });
    const held: PoolClient[] = [];
    let cycling = true;
    let cycler: Promise<void> = Promise.resolve();
    try {
      const pool = poolOf(connection);
      await watcher.connect();
      watcher.on("notification", (message) => { heard.push({ payload: message.payload ?? "", at: Date.now() }); });
      await watcher.query(`LISTEN ${channel}`);
      await app.listen({ host: "127.0.0.1", port: 0 });
      const address = app.server.address();
      if (address === null || typeof address === "string") throw new Error("The app has no port");
      await take(pool, held);
      // One held connection let go and taken back every LET_GO_EVERY_MS: the one let go goes to the oldest waiter.
      cycler = (async () => {
        while (cycling) {
          await sleep(LET_GO_EVERY_MS);
          const client = held.shift();
          if (client === undefined) return;
          client.release();
          if (!cycling) return;
          try {
            held.push(await pool.connect());
          } catch {
            return;
          }
        }
      })();
      await sleep(100);
      const startedAt = Date.now();
      const body = JSON.stringify({ steps: 5 });
      const outcome = await new Promise<{ readonly status: number | null; readonly text: string; readonly error: string | null }>((resolve) => {
        const sent = httpRequest({
          host: "127.0.0.1",
          port: address.port,
          method: "POST",
          path: "/steps",
          headers: { "content-type": "application/json", "content-length": String(Buffer.byteLength(body)) },
        }, (response) => {
          let text = "";
          response.on("data", (chunk: Buffer) => { text += chunk.toString("utf8"); });
          response.on("end", () => { resolve({ status: response.statusCode ?? null, text, error: null }); });
        });
        sent.on("error", (error) => { resolve({ status: null, text: "", error: error.message }); });
        sent.end(body);
      });
      const answeredAt = Date.now();
      // Long enough for every step to have run, had none been refused.
      await sleep(LET_GO_EVERY_MS * 7);
      const afterAnswer = heard.filter((entry) => entry.at > answeredAt).map((entry) => entry.payload);
      expect({ status: outcome.status, error: outcome.error, afterAnswer }).toEqual({ status: 503, error: null, afterAnswer: [] });
      const answered: unknown = outcome.text === "" ? null : JSON.parse(outcome.text);
      expect(answered).toEqual({ error: NO_CONNECTION_WORDS, code: "DB_POOL_FULL" });
      // Within its budget, a wait before its socket would have been dropped.
      expect(answeredAt - startedAt).toBeLessThan(SOCKET_MS - WAIT_MS + 1_000);
      expect(uncaught).toEqual([]);
    } finally {
      cycling = false;
      await cycler.catch(() => undefined);
      for (const client of held.splice(0)) client.release();
      await watcher.end().catch(() => undefined);
      await within(app.close(), 15, "closing the app").catch(() => undefined);
      await within(connection.close(), 15, "closing the pool").catch(() => undefined);
    }
  }, 60_000);

  it("one request over a real socket whose body takes longer to arrive than its whole budget, while every connection is held, still has its whole wait: a connection given back a second after the body is in serves it", async () => {
    // The API's own proportions, scaled down: a 6 s socket timeout, a 2 s wait, so a 4 s budget; five seconds of body.
    const WAIT_MS = 2_000;
    const SOCKET_MS = 3 * WAIT_MS;
    const connection = createDbConnection(target.databaseUrl(listener), { connectionWaitMs: 60_000, onConnectionWait: () => undefined });
    const app = Fastify({ logger: false, connectionTimeout: SOCKET_MS });
    registerErrorNormalizer(app);
    registerConnectionBudget(app, { socketTimeoutMs: SOCKET_MS, waitMs: WAIT_MS });
    app.post("/save", async () => {
      await connection.db.execute(sql`select 1`);
      return { saved: true };
    });
    const held: PoolClient[] = [];
    try {
      const pool = poolOf(connection);
      await app.listen({ host: "127.0.0.1", port: 0 });
      const address = app.server.address();
      if (address === null || typeof address === "string") throw new Error("The app has no port");
      await take(pool, held);
      // A piece a second: the socket is never silent, and the body is in a second after the budget would have run
      // out had it begun when the request arrived.
      const pieces = ["{\"note\":\"", "aaaa", "bbbb", "cccc", "dddd", "eeee\"}"];
      const length = pieces.reduce((sum, piece) => sum + Buffer.byteLength(piece), 0);
      const outcome = await new Promise<{ readonly status: number | null; readonly text: string; readonly error: string | null }>((resolve) => {
        const sent = httpRequest({
          host: "127.0.0.1",
          port: address.port,
          method: "POST",
          path: "/save",
          headers: { "content-type": "application/json", "content-length": String(length) },
        }, (response) => {
          let text = "";
          response.on("data", (chunk: Buffer) => { text += chunk.toString("utf8"); });
          response.on("end", () => { resolve({ status: response.statusCode ?? null, text, error: null }); });
        });
        sent.on("error", (error) => { resolve({ status: null, text: "", error: error.message }); });
        void (async () => {
          for (const [at, piece] of pieces.entries()) {
            if (at > 0) await sleep(1_000);
            sent.write(piece);
          }
          sent.end();
          // A second later, with the request waiting in the full pool, one held connection is given back.
          await sleep(1_000);
          held.shift()?.release();
        })();
      });
      const answered: unknown = outcome.text === "" ? null : JSON.parse(outcome.text);
      expect({ status: outcome.status, error: outcome.error, answered }).toEqual({ status: 200, error: null, answered: { saved: true } });
      expect(uncaught).toEqual([]);
    } finally {
      for (const client of held.splice(0)) client.release();
      await within(app.close(), 15, "closing the app").catch(() => undefined);
      await within(connection.close(), 15, "closing the pool").catch(() => undefined);
    }
  }, 60_000);

  // --- The pool's two lines -----------------------------------------------------

  it("the pool's two lines on a pool that goes quiet: one caller refused, every connection given back, nothing more asked, and the line that says callers are answered again comes after the quiet time", async () => {
    // The pool's own limit, 3 s, is shorter than a person's wait, so it is the quiet time too.
    const LIMIT = 3_000;
    const events: ConnectionWaitEvent[] = [];
    const connection = createDbConnection(target.databaseUrl(listener), { connectionWaitMs: LIMIT, onConnectionWait: (event) => { events.push(event); } });
    const held: PoolClient[] = [];
    try {
      const { db } = connection;
      const pool = poolOf(connection);
      await take(pool, held);
      expect(refusalOf(await within(settled(db.execute(sql`select 1`)), 10, "one request while every connection is held")))
        .toEqual({ name: "ConnectionWaitRefusal", code: "DB_POOL_FULL" });
      const refusedAt = Date.now();
      for (const client of held.splice(0)) client.release();
      await until(() => events.length >= 2, "the line that says callers are answered again");
      expect(events.map((event) => event.kind)).toEqual(["refusing", "answering"]);
      expect(events[1]).toMatchObject({ kind: "answering", refused: 1 });
      expect(Date.now() - refusedAt).toBeGreaterThanOrEqual(LIMIT - 50);
      expect(pool.waitingCount).toBe(0);
      expect(uncaught).toEqual([]);
    } finally {
      for (const client of held.splice(0)) client.release();
      await within(connection.close(), 15, "closing the pool").catch(() => undefined);
    }
  }, 60_000);

  it("the pool's two lines on a pool hovering at capacity: two refusals with a connection given back between them, closer together than the quiet time, make one pair of lines, not two", async () => {
    // The pool's own limit is 10 s, so the quiet time is a person's wait (10 s); each request waits 1 s at most.
    const events: ConnectionWaitEvent[] = [];
    const connection = createDbConnection(target.databaseUrl(listener), { connectionWaitMs: 10_000, onConnectionWait: (event) => { events.push(event); } });
    const held: PoolClient[] = [];
    const asPerson = (run: () => Promise<Outcome>): Promise<Outcome> => withinConnectionBudget({ deadline: Date.now() + 60_000, waitMs: 1_000, answered: () => false }, run);
    try {
      const { db } = connection;
      const pool = poolOf(connection);
      await take(pool, held);
      const first = await within(asPerson(() => settled(db.execute(sql`select 1`))), 10, "the first request while every connection is held");
      expect(refusalOf(first)).toEqual({ name: "ConnectionWaitRefusal", code: "DB_POOL_FULL" });
      // One connection given back and taken again: the refused request's place takes it and gives it straight
      // back, and the queue is empty for a moment.
      held.shift()?.release();
      held.push(await within(pool.connect(), 10, "the connection taken again"));
      expect(pool.waitingCount).toBe(0);
      const second = await within(asPerson(() => settled(db.execute(sql`select 1`))), 10, "the second request while every connection is held");
      expect(refusalOf(second)).toEqual({ name: "ConnectionWaitRefusal", code: "DB_POOL_FULL" });
      for (const client of held.splice(0)) client.release();
      await until(() => events.length >= 2, "the line that says callers are answered again");
      await sleep(500);
      expect(events.map((event) => event.kind)).toEqual(["refusing", "answering"]);
      expect(events[0]).toMatchObject({ kind: "refusing", code: "DB_POOL_FULL", limitMs: 1_000 });
      expect(events[1]).toMatchObject({ kind: "answering", refused: 2 });
      expect(uncaught).toEqual([]);
    } finally {
      for (const client of held.splice(0)) client.release();
      await within(connection.close(), 15, "closing the pool").catch(() => undefined);
    }
  }, 60_000);

  it("through the API's own app at the limit it runs with: ten requests hold a connection each, one more is answered 503 with the pool's code and the words a screen shows, its BEGIN never reaches the database, and the log says once that refusals began and once that requests are answered again", async () => {
    const JWT_SECRET = "test-jwt-secret-that-is-at-least-32-characters-long";
    process.env["JWT_SECRET"] = JWT_SECRET;
    const lines: string[] = [];
    const { buildServer } = await import("../../index.js");
    const app = await buildServer(validateEnv({ NODE_ENV: "test", DATABASE_URL: target.databaseUrl(listener), JWT_SECRET }), {
      logStream: { write: (line) => { lines.push(line); } },
    });
    try {
      await app.ready();
      const platformAdmin = JSON.stringify({ id: randomUUID(), email: " ", role: "admin", platformRole: "admin", venueId: null });
      const selfTest = async (): Promise<{ readonly status: number; readonly body: unknown }> => {
        const response: LightMyRequestResponse = await app.inject({ method: "POST", url: "/admin/jobs/selftest", headers: { authorization: `Bearer ${platformAdmin}` } });
        return { status: response.statusCode, body: response.json() };
      };
      const healthDb = async (): Promise<{ readonly status: number; readonly body: unknown }> => {
        const response: LightMyRequestResponse = await app.inject({ method: "GET", url: "/health/db" });
        return { status: response.statusCode, body: response.json() };
      };
      await firstHealthCheck(healthDb);

      const released = listener.holdUntil(11, "begin");
      const holders = Array.from({ length: 10 }, () => selfTest());
      await until(() => beginsCarried() === 10, "ten requests holding a connection each, through the app");

      const startedAt = Date.now();
      const refused = await within(selfTest(), PERSON_LIMIT_MS / 1000 + 10, "one request while ten hold a connection each, through the app");
      const waited = Date.now() - startedAt;
      expect(refused).toEqual({ status: 503, body: { error: NO_CONNECTION_WORDS, code: "DB_POOL_FULL" } });
      expect(waited).toBeGreaterThanOrEqual(PERSON_LIMIT_MS - 50);
      expect(waited).toBeLessThan(PERSON_LIMIT_MS + 2_000);

      await letGo(released);
      await within(Promise.all(holders), 30, "the ten that held, through the app");
      expect(await within(healthDb(), 30, "a health check once the ten let go")).toEqual({ status: 200, body: { status: "ok" } });
      // Ten held BEGINs and the one that let them go; the refused request's never came.
      expect(beginsCarried()).toBe(11);

      const connectionWaitLines = (): unknown[] => lines.flatMap((line) => {
        try {
          const parsed: unknown = JSON.parse(line);
          return typeof parsed === "object" && parsed !== null && String(Reflect.get(parsed, "event")).startsWith("db.connection_wait.") ? [parsed] : [];
        } catch {
          return [];
        }
      });
      // The second line comes once nobody has been refused for a person's wait and the pool has answered since.
      await until(() => connectionWaitLines().length >= 2, "the line that says requests are answered again");
      const logged = connectionWaitLines();
      expect(logged).toMatchObject([
        { event: "db.connection_wait.refusing", code: "DB_POOL_FULL", limitMs: PERSON_LIMIT_MS, lent: 10, connecting: 0, size: 10 },
        { event: "db.connection_wait.answering", refused: 1 },
      ]);
      // Not a line for the refused request itself.
      expect(lines.filter((line) => line.includes("ConnectionWaitRefusal"))).toEqual([]);
      expect(uncaught).toEqual([]);
    } finally {
      await within(app.close(), 15, "closing the app").catch(() => undefined);
    }
  }, 120_000);

  // --- The health checks (T-889) --------------------------------------------

  it("a health check while ten connections are held answers pool-full within its limit however often it is asked, adds one waiter to the pool's queue at most, and is no person's refusal; once the ten let go, ten checks at once take one connection between them", async () => {
    const events: ConnectionWaitEvent[] = [];
    const connection = createDbConnection(target.databaseUrl(listener), { connectionWaitMs: LIMIT_MS, onConnectionWait: (event) => { events.push(event); } });
    try {
      const { db } = connection;
      const pool = poolOf(connection);
      const check = connection.prober(() => Promise.resolve("read"));
      await makeReady(pool);
      expect(await within(check(), 10, "the first health check")).toEqual({ status: "ok", value: "read" });
      const ten = await holdTen(db);

      const startedAt = Date.now();
      const hundred = Array.from({ length: 100 }, () => check());
      expect(pool.waitingCount).toBe(1);
      const answers = await within(Promise.all(hundred), HEALTH_MS / 1000 + 5, "a hundred health checks while ten connections are held");
      expect(Date.now() - startedAt).toBeLessThan(HEALTH_MS + 1_500);
      expect(answers).toEqual(Array.from({ length: 100 }, () => ({ status: "pool-full" })));
      expect(events).toEqual([]);

      await letGo(ten.released);
      await within(Promise.all(ten.holders), 30, "the ten that held");
      // With room too, checks asked at once are one check: anybody may ask, and they must not take the pool from people.
      let lent = 0;
      pool.on("acquire", () => { lent += 1; });
      const tenChecks = Array.from({ length: 10 }, () => check());
      expect(await within(Promise.all(tenChecks), 10, "ten health checks at once")).toEqual(Array.from({ length: 10 }, () => ({ status: "ok", value: "read" })));
      expect(lent).toBe(1);
      // One asked after that asks the database itself.
      expect(await within(check(), 10, "one more health check")).toEqual({ status: "ok", value: "read" });
      expect(lent).toBe(2);
      expect(uncaught).toEqual([]);
    } finally {
      await within(connection.close(), 15, "closing the pool").catch(() => undefined);
    }
  }, 120_000);

  it("a health check whose SELECT 1 does not answer is unreachable within its limit, and its connection is closed, not lent again", async () => {
    const connection = createDbConnection(target.databaseUrl(listener), { connectionWaitMs: LIMIT_MS, onConnectionWait: () => undefined });
    try {
      const pool = poolOf(connection);
      const check = connection.prober(() => Promise.resolve(null));
      await makeReady(pool, 1);
      expect(await within(check(), 10, "the first health check")).toEqual({ status: "ok", value: null });
      const letThrough = listener.holdUntil(2, "SELECT 1");
      const startedAt = Date.now();
      expect(await within(check(), HEALTH_MS / 1000 + 5, "a health check whose SELECT 1 is held")).toEqual({ status: "unreachable" });
      const waited = Date.now() - startedAt;
      expect(waited).toBeGreaterThanOrEqual(HEALTH_MS - 50);
      expect(waited).toBeLessThan(HEALTH_MS + 1_500);
      // Closed at once, never given back: the pool holds no client, and the connection is closed within two seconds,
      // long before a pool closes an idle client of its own accord (pg's after 10 s).
      expect({ total: pool.totalCount, idle: pool.idleCount }).toEqual({ total: 0, idle: 0 });
      const silenced = listener.links[0];
      await until(() => silenced?.open === false, "the silenced connection closed within two seconds", 80);
      expect(silenced?.closedBy).toBe("client");
      // The next check takes another connection; its SELECT 1 lets both held statements through.
      await makeReady(pool, 1);
      expect(await within(check(), 10, "the next health check")).toEqual({ status: "ok", value: null });
      await within(letThrough, 10, "the held statements let through");
      expect(uncaught).toEqual([]);
    } finally {
      await within(connection.close(), 15, "closing the pool").catch(() => undefined);
    }
  }, 60_000);

  it("a health check while every connection is held, asked every half second for twelve seconds, never puts more than one waiter in the pool's queue, and once one has been refused the next are answered pool-full at once", async () => {
    const connection = createDbConnection(target.databaseUrl(listener), { connectionWaitMs: 60_000, onConnectionWait: () => undefined });
    const held: PoolClient[] = [];
    const answers: Promise<unknown>[] = [];
    try {
      const pool = poolOf(connection);
      const check = connection.prober(() => Promise.resolve(null));
      await makeReady(pool);
      expect(await within(check(), 10, "the first health check")).toEqual({ status: "ok", value: null });
      await take(pool, held);
      const startedAt = Date.now();
      const waiting: number[] = [];
      const late: number[] = [];
      for (let ask = 0; ask < 24; ask += 1) {
        const askedAt = Date.now();
        const answer = check().then((outcome) => {
          // Asked after the first check was refused (at 5 s), with its place still in the queue: answered at once.
          if (askedAt - startedAt >= HEALTH_MS + 500 && Date.now() - askedAt > 250) late.push(askedAt - startedAt);
          return outcome;
        });
        answers.push(answer);
        await sleep(500);
        waiting.push(pool.waitingCount);
      }
      expect(Math.max(...waiting)).toBeLessThanOrEqual(1);
      expect(await within(Promise.all(answers), 10, "every health check asked")).toEqual(Array.from({ length: 24 }, () => ({ status: "pool-full" })));
      expect(late).toEqual([]);
      expect(uncaught).toEqual([]);
    } finally {
      for (const client of held.splice(0)) client.release();
      await Promise.allSettled(answers);
      await within(connection.close(), 15, "closing the pool").catch(() => undefined);
    }
  }, 60_000);

  it("a health check whose connection comes only at the end of its wait still gives SELECT 1 a second: it answers ok past its 5 s, and its connection is given back, not closed", async () => {
    const connection = createDbConnection(target.databaseUrl(listener), { connectionWaitMs: 60_000, onConnectionWait: () => undefined });
    const held: PoolClient[] = [];
    const other = new Client({ connectionString: listener.url });
    try {
      const pool = poolOf(connection);
      const check = connection.prober(() => Promise.resolve("read"));
      await makeReady(pool);
      expect(await within(check(), 10, "the first health check")).toEqual({ status: "ok", value: "read" });
      await within(other.connect(), 10, "a connection of the test's own");
      await take(pool, held);
      // The check's SELECT 1 is held until the test's own arrives.
      const letThrough = listener.holdUntil(2, "SELECT 1");
      const startedAt = Date.now();
      const answer = check();
      await sleep(HEALTH_MS - 400);
      // A connection given back 0.4 s before the check's limit: the check is lent it, and its SELECT 1 is held.
      held.shift()?.release();
      await sleep(700);
      // 0.3 s past the check's 5 s, inside its second: the held SELECT 1 is let through.
      const otherAnswer = other.query("SELECT 1");
      await within(letThrough, 10, "the held statements let through");
      await within(otherAnswer, 10, "the test's own SELECT 1");
      expect(await within(answer, 10, "a health check served at the end of its wait")).toEqual({ status: "ok", value: "read" });
      const waited = Date.now() - startedAt;
      expect(waited).toBeGreaterThanOrEqual(HEALTH_MS);
      expect(waited).toBeLessThan(HEALTH_MS + 1_500);
      // Its connection went back to the pool: nine held and that one.
      expect({ total: pool.totalCount, idle: pool.idleCount }).toEqual({ total: 10, idle: 1 });
      expect(uncaught).toEqual([]);
    } finally {
      for (const client of held.splice(0)) client.release();
      await other.end().catch(() => undefined);
      await within(connection.close(), 15, "closing the pool").catch(() => undefined);
    }
  }, 60_000);

  it("a health check whose connection is being made to a database that never answers, asked again while the refused check's place is still queued, says what that check found: unreachable, not pool-full", async () => {
    const silent = await openSilentServer();
    const connection = createDbConnection(target.silentUrl(silent), { onConnectionWait: () => undefined });
    // Every connection being made, and none ever comes.
    const making = Array.from({ length: 10 }, () => settled(connection.db.execute(sql`select 1`)));
    try {
      await sleep(300);
      const check = connection.prober(() => Promise.resolve(null));
      const first = await within(check(), HEALTH_MS / 1000 + 5, "the first health check");
      const askedAgainAt = Date.now();
      const second = await within(check(), 5, "the health check asked again");
      expect({ first, second }).toEqual({ first: { status: "unreachable" }, second: { status: "unreachable" } });
      expect(Date.now() - askedAgainAt).toBeLessThan(500);
      expect(uncaught).toEqual([]);
    } finally {
      // The server first, so the connections being made fail; then the pool, bounded.
      await silent.close();
      await Promise.race([Promise.all(making), sleep(5_000)]);
      await within(connection.close(), 8, "closing the pool").catch(() => undefined);
    }
  }, 60_000);

  it("health checks through the API's own app, ten requests holding a connection each: /health/db and /health/ready answer 503 DB_POOL_FULL within 5 s, a hundred asked at once too; afterwards they answer as before, and a database never migrated is MIGRATIONS_PENDING", async () => {
    const JWT_SECRET = "test-jwt-secret-that-is-at-least-32-characters-long";
    process.env["JWT_SECRET"] = JWT_SECRET;
    const { buildServer } = await import("../../index.js");
    const app = await buildServer(validateEnv({ NODE_ENV: "test", DATABASE_URL: target.databaseUrl(listener), JWT_SECRET }));
    try {
      await app.ready();
      const platformAdmin = JSON.stringify({ id: randomUUID(), email: " ", role: "admin", platformRole: "admin", venueId: null });
      const selfTest = async (): Promise<number> => {
        const response: LightMyRequestResponse = await app.inject({ method: "POST", url: "/admin/jobs/selftest", headers: { authorization: `Bearer ${platformAdmin}` } });
        return response.statusCode;
      };
      const health = async (url: string): Promise<{ readonly status: number; readonly body: unknown }> => {
        const response: LightMyRequestResponse = await app.inject({ method: "GET", url });
        return { status: response.statusCode, body: response.json() };
      };
      await firstHealthCheck(() => health("/health/db"));

      const released = listener.holdUntil(11, "begin");
      const holders = Array.from({ length: 10 }, () => selfTest());
      await until(() => beginsCarried() === 10, "ten requests holding a connection each, through the app");
      for (const url of ["/health/db", "/health/ready"]) {
        const startedAt = Date.now();
        expect(await within(health(url), HEALTH_MS / 1000 + 3, `${url} while ten requests hold a connection each`)).toEqual({ status: 503, body: POOL_FULL_HEALTH });
        expect(Date.now() - startedAt, url).toBeLessThan(HEALTH_MS + 1_500);
      }
      const startedAt = Date.now();
      const hundred = await within(Promise.all(Array.from({ length: 100 }, () => health("/health/db"))), HEALTH_MS / 1000 + 5, "a hundred health checks at once while the pool is full");
      expect(Date.now() - startedAt).toBeLessThan(HEALTH_MS + 2_000);
      expect(hundred).toEqual(Array.from({ length: 100 }, () => ({ status: 503, body: POOL_FULL_HEALTH })));
      expect(await within(health("/health/live"), 5, "the liveness check")).toMatchObject({ status: 200, body: { status: "ok" } });

      await letGo(released);
      await within(Promise.all(holders), 30, "the ten that held, through the app");
      expect(await within(health("/health/db"), 10, "a health check once the ten let go")).toEqual({ status: 200, body: { status: "ok" } });
      // This database has no migrations table: never migrated, not unreachable.
      expect(await within(health("/health/ready"), 10, "readiness on a database never migrated")).toMatchObject({
        status: 503,
        body: { status: "degraded", code: "MIGRATIONS_PENDING", migrations: { applied: 0 } },
      });
      expect(uncaught).toEqual([]);
    } finally {
      await within(app.close(), 15, "closing the app").catch(() => undefined);
    }
  }, 120_000);

  it("health checks through the API's own app on a database that never answers: /health/db and /health/ready answer 503 DB_UNREACHABLE within 5 s, and /health/live stays 200", async () => {
    const silent = await openSilentServer();
    const JWT_SECRET = "test-jwt-secret-that-is-at-least-32-characters-long";
    process.env["JWT_SECRET"] = JWT_SECRET;
    const { buildServer } = await import("../../index.js");
    const app = await buildServer(validateEnv({ NODE_ENV: "test", DATABASE_URL: target.silentUrl(silent), JWT_SECRET }));
    try {
      await app.ready();
      const health = async (url: string): Promise<{ readonly status: number; readonly body: unknown }> => {
        const response: LightMyRequestResponse = await app.inject({ method: "GET", url });
        return { status: response.statusCode, body: response.json() };
      };
      for (const url of ["/health/db", "/health/ready"]) {
        const startedAt = Date.now();
        expect(await within(health(url), HEALTH_MS / 1000 + 3, `${url} on a database that never answers`)).toEqual({ status: 503, body: UNREACHABLE_HEALTH });
        expect(Date.now() - startedAt, url).toBeLessThan(HEALTH_MS + 1_500);
      }
      expect((await within(health("/health/live"), 5, "the liveness check")).status).toBe(200);
      expect(uncaught).toEqual([]);
    } finally {
      await within(app.close(), 15, "closing the app").catch(() => undefined);
      await silent.close();
    }
  }, 60_000);
}
