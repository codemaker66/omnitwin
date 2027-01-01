import { randomUUID } from "node:crypto";
import { Pool as NeonPool } from "@neondatabase/serverless";
import { sql } from "drizzle-orm";
import { Pool as PgPool } from "pg";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { z } from "zod";
import { createDbConnection, type DatabaseConnection } from "../../db/client.js";
import { validateEnv } from "../../env.js";
import { expectedShape, shapeOf, type ErrorShape } from "./refused-begin-model.js";
import { openRefusingListener, REFUSALS, type Refusal, type RefusingListener } from "./refusing-listener.js";

// ---------------------------------------------------------------------------
// The cases of a BEGIN the database refuses, on the API's own pool and through
// the API's own app, against a real PostgreSQL behind a listener that refuses
// BEGIN for a while (helpers/refusing-listener.ts). One suite runs them with
// pg's pool (a loopback address), another with the Neon driver's (any other
// address, its WebSocket pointed at the listener).
//
// Before drizzle gave the connection back on a refused BEGIN, each refusal
// kept one of the pool's ten clients for good: after ten, every later query in
// the process waited for a connection that never came, the database back or
// not. These cases refuse forty and then ask for ten connections at once. A
// ROLLBACK the server refused while the connection survived left the client to
// be lent again inside the transaction it had not ended; a case refuses forty of
// those too.
// ---------------------------------------------------------------------------

export interface RefusedBeginTarget {
  readonly driver: "pg" | "neon";
  /** The suite's own database, checked by the suite's guard when a case starts (never while cases are collected). */
  readonly testUrl: () => string;
  /** The DATABASE_URL that reaches the database through the listener with this driver. */
  readonly databaseUrl: (listener: RefusingListener) => string;
}

/** The two ways the API's factory logs a client's error: fixed words, then a code or "none". */
const FACTORY_WORDS = ["[db] in-use client error:", "[db] idle client error:"];

/** What every refused request is answered through the app, today as before. */
const SERVER_ERROR = { error: "Internal server error.", code: "INTERNAL_ERROR" };

/** A statement whose answer says whether it ran outside any transaction the session had left open. */
const FRESH = "select now() = statement_timestamp() as fresh";

const freshRow = z.object({ fresh: z.boolean() });

interface LendingClient {
  query(text: string): Promise<unknown>;
  release(error?: Error | boolean): void;
}

/** What the cases read of the pool the API's factory built. */
interface LendingPool {
  readonly totalCount: number;
  readonly idleCount: number;
  readonly waitingCount: number;
  connect(): Promise<LendingClient>;
}

type Outcome = { readonly ok: true } | { readonly ok: false; readonly error: unknown };

function settled(promise: Promise<unknown>): Promise<Outcome> {
  return promise.then(() => ({ ok: true }), (error: unknown) => ({ ok: false, error }));
}

/**
 * Sends a drizzle query now. drizzle's query is lazy: it is sent when something first calls its `then`, so a
 * query only made, then waited for later, has not reached the server meanwhile.
 */
function sentNow<T>(query: PromiseLike<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => { query.then(resolve, reject); });
}

/** The promise's value, or a failure naming what was not answered in time. */
async function within<T>(promise: Promise<T>, seconds: number, what: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => { reject(new Error(`${what}: not answered within ${String(seconds)} s`)); }, seconds * 1000);
  });
  try {
    return await Promise.race([promise, late]);
  } finally {
    clearTimeout(timer);
  }
}

function failureOf(outcome: Outcome): ErrorShape | "answered" {
  return outcome.ok ? "answered" : shapeOf(outcome.error);
}

/** Registers the cases in the caller's describe block. */
export function refusedBeginCases(target: RefusedBeginTarget): void {
  let listener: RefusingListener;
  const uncaught: unknown[] = [];
  const logged: unknown[][] = [];
  // Records what would otherwise end the test process: a measurement, never a cure.
  const recordUncaught = (error: unknown): void => { uncaught.push(error); };

  beforeEach(async () => {
    uncaught.length = 0;
    logged.length = 0;
    process.on("uncaughtException", recordUncaught);
    process.on("unhandledRejection", recordUncaught);
    vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => { logged.push(args); });
    listener = await openRefusingListener(target.testUrl());
  });

  afterEach(async () => {
    process.off("uncaughtException", recordUncaught);
    process.off("unhandledRejection", recordUncaught);
    vi.restoreAllMocks();
    await listener.close();
  });

  function poolOf(connection: DatabaseConnection): LendingPool {
    const pool: unknown = Reflect.get(connection.db, "$client");
    if (target.driver === "pg" && pool instanceof PgPool) return pool;
    if (target.driver === "neon" && pool instanceof NeonPool) return pool;
    throw new Error(`The factory did not build the ${target.driver} pool for this address`);
  }

  /** What the driver itself gives a BEGIN this refusal meets, on a client held by hand. */
  async function driversOwn(pool: LendingPool, refusal: Refusal): Promise<ErrorShape> {
    const client = await within(pool.connect(), 30, "a client held by hand");
    listener.refuse([refusal]);
    const outcome = await within(settled(client.query("begin")), 30, "a BEGIN on a client held by hand");
    listener.refuse(null);
    client.release(true);
    if (outcome.ok) throw new Error("The listener did not refuse the BEGIN");
    return shapeOf(outcome.error);
  }

  /** No process-ending error, and the pool's lines are the factory's fixed words, never a driver's message. */
  function expectQuietProcess(): void {
    expect(uncaught).toEqual([]);
    const poolLines = logged.filter(([first]) => typeof first === "string" && first.startsWith("[db]"));
    for (const [words, detail] of poolLines) {
      expect(FACTORY_WORDS).toContain(words);
      // A client in use is logged by its code alone; an idle one by the driver's message (no query runs on it).
      if (words === FACTORY_WORDS[0]) expect(detail).toMatch(/^[0-9A-Z_]{1,32}$|^none$/u);
    }
  }

  /** What the driver itself gives a ROLLBACK the listener refuses, on a client held by hand inside a transaction. */
  async function driversOwnRollback(pool: LendingPool): Promise<ErrorShape> {
    const client = await within(pool.connect(), 30, "a client held by hand");
    await within(client.query("begin"), 30, "a BEGIN on a client held by hand");
    listener.refuseRollbacks(true);
    const outcome = await within(settled(client.query("rollback")), 30, "a ROLLBACK on a client held by hand");
    listener.refuseRollbacks(false);
    client.release(true);
    if (outcome.ok) throw new Error("The listener did not refuse the ROLLBACK");
    return shapeOf(outcome.error);
  }

  /** Ten statements on ten connections at once, the database back: each must run outside any transaction. */
  async function expectTenFreshAtOnce(db: DatabaseConnection["db"]): Promise<void> {
    const letThrough = listener.holdUntil(10, FRESH);
    const ten = Array.from({ length: 10 }, () => sentNow(db.execute(sql.raw(FRESH))));
    await within(letThrough, 60, "ten connections lent at once, the database back");
    const rows = (await within(Promise.all(ten), 30, "ten statements, the database back")).map((result) => freshRow.parse(result.rows[0]));
    expect(rows).toEqual(Array.from({ length: 10 }, () => ({ fresh: true })));
  }

  /** Every connection whose BEGIN or ROLLBACK was refused was closed and carried nothing more. */
  function expectRefusedLinksClosed(refusals: number): void {
    const refused = listener.links.filter((link) => link.refusals.length > 0);
    expect(refused.flatMap((link) => link.refusals)).toHaveLength(refusals);
    expect(refused.map((link) => ({ id: link.id, open: link.open, after: link.statementsAfterRefusal })))
      .toEqual(refused.map((link) => ({ id: link.id, open: false, after: 0 })));
    // A refusal the connection survived: the client closed it itself, rather than keep it for another caller.
    const survived = refused.filter((link) => link.refusals.some((refusal) => refusal === "refused" || refusal === "begun-but-refused" || refusal === "rollback-refused"));
    expect(survived.map((link) => ({ id: link.id, closedBy: link.closedBy }))).toEqual(survived.map((link) => ({ id: link.id, closedBy: "client" })));
  }

  it.each(REFUSALS)("BEGINs %s: twenty one after another and twenty at once, with queries beside; each caller gets the driver's own error, no refused client is lent again, and once the database is back the pool lends ten at once, none inside a transaction", async (refusal) => {
    const connection = createDbConnection(target.databaseUrl(listener));
    try {
      const { db } = connection;
      const pool = poolOf(connection);
      await within(db.execute(sql`select 1`), 30, "the first query");
      const own = await driversOwn(pool, refusal);
      // The listener refuses as the model says a server or pooler does; drizzle names the statement.
      expect({ ...own, query: "begin" }).toEqual(expectedShape(refusal));
      const expected: ErrorShape = { ...own, query: "begin" };

      listener.refuse([refusal]);
      const oneAfterAnother: (ErrorShape | "answered")[] = [];
      for (let n = 1; n <= 20; n += 1) {
        const outcome = await within(settled(db.transaction((tx) => tx.execute(sql`select 1`))), 30, `refused transaction ${String(n)} of 20`);
        oneAfterAnother.push(failureOf(outcome));
      }
      expect(oneAfterAnother).toEqual(Array.from({ length: 20 }, () => expected));

      const atOnce = Array.from({ length: 20 }, () => settled(db.transaction((tx) => tx.execute(sql`select 1`))));
      const beside = Array.from({ length: 10 }, () => settled(db.execute(sql`select 1`)));
      const refused = await within(Promise.all(atOnce), 60, "twenty refused transactions at once");
      const answeredBeside = await within(Promise.all(beside), 60, "ten queries beside them");
      expect(refused.map(failureOf)).toEqual(Array.from({ length: 20 }, () => expected));
      expect(answeredBeside.map(failureOf)).toEqual(Array.from({ length: 10 }, () => "answered"));

      // The database is back: ten connections at once, each outside any transaction a refusal left open.
      listener.refuse(null);
      await expectTenFreshAtOnce(db);
      await within(db.transaction((tx) => tx.execute(sql`select 1`)), 30, "a transaction, the database back");

      expect(pool.totalCount).toBeLessThanOrEqual(10);
      expect(pool.waitingCount).toBe(0);
      expectRefusedLinksClosed(41);
      expectQuietProcess();
    } finally {
      // Bounded: a pool that lost clients never finishes closing.
      await within(connection.close(), 15, "closing the pool").catch(() => undefined);
    }
  }, 300_000);

  it("a ROLLBACK refused by an error the connection survives: twenty transactions that fail in their own code, one after another and twenty at once with queries beside; each caller gets the ROLLBACK's error as before, and none of their clients is lent again inside the transaction it left open", async () => {
    const connection = createDbConnection(target.databaseUrl(listener));
    try {
      const { db } = connection;
      const pool = poolOf(connection);
      await within(db.execute(sql`select 1`), 30, "the first query");
      const own = await driversOwnRollback(pool);
      // The listener refuses as the model says a pooler that keeps its client does; drizzle names the statement.
      expect({ ...own, query: "rollback" }).toEqual(expectedShape("rollback-refused"));
      const expected: ErrorShape = { ...own, query: "rollback" };
      // A transaction whose own code fails after a statement, so drizzle sends ROLLBACK.
      const failing = (): Promise<unknown> => db.transaction(async (tx) => {
        await tx.execute(sql`select 1`);
        throw new Error("the caller's own failure");
      });

      listener.refuseRollbacks(true);
      const oneAfterAnother: (ErrorShape | "answered")[] = [];
      for (let n = 1; n <= 20; n += 1) {
        oneAfterAnother.push(failureOf(await within(settled(failing()), 30, `transaction ${String(n)} of 20 whose ROLLBACK is refused`)));
      }
      expect(oneAfterAnother).toEqual(Array.from({ length: 20 }, () => expected));

      const atOnce = Array.from({ length: 20 }, () => settled(failing()));
      const beside = Array.from({ length: 10 }, () => settled(db.execute(sql`select 1`)));
      const refused = await within(Promise.all(atOnce), 60, "twenty transactions at once whose ROLLBACK is refused");
      const answeredBeside = await within(Promise.all(beside), 60, "ten queries beside them");
      expect(refused.map(failureOf)).toEqual(Array.from({ length: 20 }, () => expected));
      expect(answeredBeside.map(failureOf)).toEqual(Array.from({ length: 10 }, () => "answered"));

      listener.refuseRollbacks(false);
      await expectTenFreshAtOnce(db);
      await within(db.transaction((tx) => tx.execute(sql`select 1`)), 30, "a transaction, the database back");

      expect(pool.totalCount).toBeLessThanOrEqual(10);
      expect(pool.waitingCount).toBe(0);
      expectRefusedLinksClosed(41);
      expectQuietProcess();
    } finally {
      await within(connection.close(), 15, "closing the pool").catch(() => undefined);
    }
  }, 300_000);

  it("through the API's own app: forty requests whose BEGIN is refused, one after another and then at once beside health checks, are each answered as before, and once the database is back the app answers ten at once", async () => {
    const JWT_SECRET = "test-jwt-secret-that-is-at-least-32-characters-long";
    process.env["JWT_SECRET"] = JWT_SECRET;
    const { buildServer } = await import("../../index.js");
    const app = await buildServer(validateEnv({ NODE_ENV: "test", DATABASE_URL: target.databaseUrl(listener), JWT_SECRET }));
    try {
      await app.ready();
      const platformAdmin = JSON.stringify({ id: randomUUID(), email: " ", role: "admin", platformRole: "admin", venueId: null });
      const selfTest = async (): Promise<{ readonly status: number; readonly body: unknown }> => {
        const response = await app.inject({ method: "POST", url: "/admin/jobs/selftest", headers: { authorization: `Bearer ${platformAdmin}` } });
        return { status: response.statusCode, body: response.json() };
      };
      const healthDb = async (): Promise<{ readonly status: number; readonly body: unknown }> => {
        const response = await app.inject({ method: "GET", url: "/health/db" });
        return { status: response.statusCode, body: response.json() };
      };
      expect(await within(healthDb(), 30, "the first health check")).toEqual({ status: 200, body: { status: "ok" } });

      listener.refuse(REFUSALS);
      const oneAfterAnother: unknown[] = [];
      for (let n = 1; n <= 20; n += 1) oneAfterAnother.push(await within(selfTest(), 30, `refused request ${String(n)} of 20`));
      expect(oneAfterAnother).toEqual(Array.from({ length: 20 }, () => ({ status: 500, body: SERVER_ERROR })));

      const atOnce = Array.from({ length: 20 }, () => selfTest());
      const beside = Array.from({ length: 10 }, () => healthDb());
      expect(await within(Promise.all(atOnce), 60, "twenty refused requests at once"))
        .toEqual(Array.from({ length: 20 }, () => ({ status: 500, body: SERVER_ERROR })));
      expect(await within(Promise.all(beside), 60, "ten health checks beside them"))
        .toEqual(Array.from({ length: 10 }, () => ({ status: 200, body: { status: "ok" } })));

      listener.refuse(null);
      // Ten self-tests hold a BEGIN each: ten connections at once. (This empty database has no job list to write
      // to, so each is then answered with a server error of its own.)
      const letThrough = listener.holdUntil(10, "begin");
      const ten = Array.from({ length: 10 }, () => selfTest());
      await within(letThrough, 60, "ten connections lent at once through the app, the database back");
      expect(await within(Promise.all(ten), 30, "ten self-tests, the database back"))
        .toEqual(Array.from({ length: 10 }, () => ({ status: 500, body: SERVER_ERROR })));
      expect(await within(healthDb(), 30, "a health check, the database back")).toEqual({ status: 200, body: { status: "ok" } });

      expectRefusedLinksClosed(40);
      expectQuietProcess();
    } finally {
      await within(app.close(), 15, "closing the app").catch(() => undefined);
    }
  }, 300_000);
}
