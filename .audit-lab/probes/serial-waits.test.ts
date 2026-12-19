import { randomUUID } from "node:crypto";
import { appendFileSync, mkdirSync } from "node:fs";
import { request } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import Fastify from "fastify";
import { Client, type PoolClient } from "pg";
import { describe, expect, it } from "vitest";
import { createDbConnection } from "../db/client.js";
import { registerConnectionBudget } from "../middleware/connection-budget.js";

// Measuring the limit on waiting for a connection, against a real PostgreSQL, with pg's pool as the API's factory
// builds it. Copied as it was written, with one call added (and its import): the app below registers the request's budget for its
// waits as the API registers it, with the same socket timeout and wait (the code before has the hook and never
// reads it). What each case saw is written to notes/serial-waits.jsonl, and each asserts what the change says holds.
//
// 1. A request that takes five connections one after another, as a signed-in save does (sign-in, the lock check,
//    the access read, the placement read, the save), sent over a real socket while every connection is held, with
//    one let go just before each of its waits would pass the limit. The API's own ratio is kept: the socket is
//    dropped after three limits of silence. Asserted: the browser is answered, and nothing of the request reaches
//    the database after that.
// 2. Refusals begin, every connection is given back, and nothing more is asked. Asserted: the line that says
//    requests are answered again has come.
// 3. Health checks asked every half second for twelve seconds while every connection is held. Asserted: the pool's
//    queue never holds more than one of theirs.

const testUrl = process.env["VENVIEWER_DB_CLIENT_TEST_DATABASE_URL"];
const label = process.env["LAB_NOTES"] ?? "unlabelled";
const LIMIT_MS = 2_000;
const SOCKET_MS = 3 * LIMIT_MS;
const LET_GO_EVERY_MS = 1_500;
const STEPS = 5;

interface CountedPool {
  connect(): Promise<PoolClient>;
  readonly waitingCount: number;
}

function poolOf(db: object): CountedPool {
  return Reflect.get(db, "$client") as CountedPool;
}

function note(entry: Record<string, unknown>): void {
  const out = process.env["LAB_OUT"];
  if (out === undefined) return;
  mkdirSync(join(out, "notes"), { recursive: true });
  appendFileSync(join(out, "notes", "serial-waits.jsonl"), `${JSON.stringify({ label, ...entry })}\n`);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => { setTimeout(resolve, ms); });
}

describe.skipIf(testUrl === undefined)("waiting for a connection, measured", () => {
  it("five waits in one request, each served just inside the limit: the browser is answered and nothing of the request reaches the database afterwards", async () => {
    const url = testUrl ?? "";
    const connection = createDbConnection(url, { connectionWaitMs: LIMIT_MS, onConnectionWait: () => undefined });
    const pool = poolOf(connection.db);
    const channel = `serial_waits_${randomUUID().replaceAll("-", "")}`;
    const heard: { readonly payload: string; readonly at: number }[] = [];
    const watcher = new Client({ connectionString: url });
    const app = Fastify({ logger: false, connectionTimeout: SOCKET_MS });
    registerConnectionBudget(app, { socketTimeoutMs: SOCKET_MS, waitMs: LIMIT_MS });
    app.post("/five", async () => {
      for (let step = 1; step <= STEPS; step += 1) {
        await connection.db.execute(sql.raw(`select pg_notify('${channel}', 'step ${String(step)}')`));
      }
      return { done: true };
    });
    const held: PoolClient[] = [];
    let cycling = true;
    let cycler: Promise<void> = Promise.resolve();
    try {
      await watcher.connect();
      watcher.on("notification", (message) => { heard.push({ payload: message.payload ?? "", at: Date.now() }); });
      await watcher.query(`LISTEN ${channel}`);
      await app.listen({ host: "127.0.0.1", port: 0 });
      const { port } = app.server.address() as AddressInfo;
      for (let n = 0; n < 10; n += 1) held.push(await pool.connect());
      // One connection let go and taken again every LET_GO_EVERY_MS: the one let go goes to the oldest waiter.
      cycler = (async () => {
        while (cycling) {
          await sleep(LET_GO_EVERY_MS);
          const client = held.shift();
          if (client === undefined) return;
          if (!cycling) {
            held.unshift(client);
            return;
          }
          client.release();
          try {
            held.push(await pool.connect());
          } catch {
            return;
          }
        }
      })();
      await sleep(100);
      const startedAt = Date.now();
      const outcome = await new Promise<{ readonly status: number | null; readonly error: string | null }>((resolve) => {
        const sent = request({ host: "127.0.0.1", port, method: "POST", path: "/five", headers: { "content-length": "0" } }, (response) => {
          response.resume();
          response.on("end", () => { resolve({ status: response.statusCode ?? null, error: null }); });
        });
        sent.on("error", (error) => { resolve({ status: null, error: error.message }); });
        sent.end();
      });
      const answeredAt = Date.now();
      // Long enough for every step to have run, had none been refused.
      await sleep(LET_GO_EVERY_MS * (STEPS + 2));
      const afterAnswer = heard.filter((entry) => entry.at > answeredAt).map((entry) => entry.payload);
      note({
        case: "five-waits",
        answeredMs: answeredAt - startedAt,
        ...outcome,
        heard: heard.map((entry) => ({ payload: entry.payload, ms: entry.at - startedAt })),
        afterAnswer,
      });
      expect({ dropped: outcome.status === null, afterAnswer }).toEqual({ dropped: false, afterAnswer: [] });
    } finally {
      cycling = false;
      await cycler.catch(() => undefined);
      for (const client of held.splice(0)) client.release();
      await watcher.end().catch(() => undefined);
      await app.close().catch(() => undefined);
      await connection.close().catch(() => undefined);
    }
  }, 60_000);

  it("refusals begin, every connection comes back, and nothing more is asked: the line that says requests are answered again has come", async () => {
    const url = testUrl ?? "";
    const events: string[] = [];
    const connection = createDbConnection(url, {
      connectionWaitMs: 1_000,
      onConnectionWait: (event: { readonly kind: string }) => { events.push(event.kind); },
    });
    const pool = poolOf(connection.db);
    const held: PoolClient[] = [];
    try {
      await connection.db.execute(sql`select 1`);
      for (let n = 0; n < 10; n += 1) held.push(await pool.connect());
      const refused = await connection.db.execute(sql`select 1`).then(() => "answered", () => "refused");
      for (const client of held.splice(0)) client.release();
      await sleep(2_000);
      note({ case: "quiet-pool", refused, events: [...events], waiting: pool.waitingCount });
      expect(events).toEqual(["refusing", "answering"]);
    } finally {
      for (const client of held.splice(0)) client.release();
      await connection.close().catch(() => undefined);
    }
  }, 30_000);

  it("health checks asked every half second for twelve seconds while every connection is held: the pool's queue never holds more than one of theirs", async () => {
    const url = testUrl ?? "";
    const connection = createDbConnection(url, { connectionWaitMs: 60_000, onConnectionWait: () => undefined });
    const pool = poolOf(connection.db);
    const prober = Reflect.get(connection, "prober") as (read: () => Promise<null>) => () => Promise<unknown>;
    const check = prober(() => Promise.resolve(null));
    const held: PoolClient[] = [];
    const waiting: number[] = [];
    const answers: Promise<unknown>[] = [];
    try {
      for (let n = 0; n < 10; n += 1) held.push(await pool.connect());
      for (let ask = 0; ask < 24; ask += 1) {
        answers.push(check());
        await sleep(500);
        waiting.push(pool.waitingCount);
      }
      note({ case: "health-queue", waiting });
      expect(Math.max(...waiting)).toBeLessThanOrEqual(1);
    } finally {
      for (const client of held.splice(0)) client.release();
      await Promise.allSettled(answers);
      await connection.close().catch(() => undefined);
    }
  }, 60_000);
});
