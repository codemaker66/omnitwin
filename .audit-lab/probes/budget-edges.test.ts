import { appendFileSync, mkdirSync } from "node:fs";
import { request } from "node:http";
import * as net from "node:net";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import Fastify from "fastify";
import { describe, expect, it } from "vitest";
import { createDbConnection } from "../db/client.js";
import { registerConnectionBudget } from "../middleware/connection-budget.js";
import { registerErrorNormalizer } from "../middleware/error-normalizer.js";

// Measuring a request's budget for database waits, with pg's pool as the API's factory builds it, at the API's own
// ratio scaled down: a 6 s socket idle timeout and a 2 s wait, so a 4 s budget. What each case saw is written to
// notes/budget-edges.jsonl, and each asserts what a person should get.
//
// 1. A request whose body arrives slowly (a chunk a second for five seconds, the socket never idle), then one read
//    with a connection idle in the pool. Asserted: answered 200.
// 2. A request that extends its own socket timeout, as the long release routes do, works five seconds without the
//    database, then one read with a connection idle in the pool. Asserted: answered 200.
// 3. Health checks against a server that accepts connections and never answers, every connection being made:
//    the first is answered unreachable at its limit, and the next, asked at once after it, must say the same.

const testUrl = process.env["VENVIEWER_DB_CLIENT_TEST_DATABASE_URL"];
const SOCKET_MS = 6_000;
const WAIT_MS = 2_000;

function note(entry: Record<string, unknown>): void {
  const out = process.env["LAB_OUT"];
  if (out === undefined) return;
  mkdirSync(join(out, "notes"), { recursive: true });
  appendFileSync(join(out, "notes", "budget-edges.jsonl"), `${JSON.stringify(entry)}\n`);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => { setTimeout(resolve, ms); });
}

interface Answer {
  readonly status: number | null;
  readonly body: unknown;
  readonly error: string | null;
  readonly ms: number;
}

/** Sends one POST over a real socket, its body in the given chunks a second apart. */
function post(port: number, path: string, chunks: readonly string[]): Promise<Answer> {
  const startedAt = Date.now();
  const length = chunks.reduce((sum, chunk) => sum + Buffer.byteLength(chunk), 0);
  return new Promise<Answer>((resolve) => {
    const sent = request({
      host: "127.0.0.1",
      port,
      method: "POST",
      path,
      headers: { "content-type": "application/json", "content-length": String(length) },
    }, (response) => {
      let text = "";
      response.on("data", (chunk: Buffer) => { text += chunk.toString("utf8"); });
      response.on("end", () => {
        let body: unknown = text;
        try {
          body = JSON.parse(text);
        } catch {
          // Kept as text.
        }
        resolve({ status: response.statusCode ?? null, body, error: null, ms: Date.now() - startedAt });
      });
    });
    sent.on("error", (error) => { resolve({ status: null, body: null, error: error.message, ms: Date.now() - startedAt }); });
    void (async () => {
      for (const [at, chunk] of chunks.entries()) {
        if (at > 0) await sleep(1_000);
        sent.write(chunk);
      }
      sent.end();
    })();
  });
}

describe.skipIf(testUrl === undefined)("a request's budget for database waits, measured", () => {
  it("a body that arrives slowly, then one read with a connection idle: answered 200", async () => {
    const connection = createDbConnection(testUrl ?? "", { onConnectionWait: () => undefined });
    const app = Fastify({ logger: false, connectionTimeout: SOCKET_MS });
    registerErrorNormalizer(app);
    registerConnectionBudget(app, { socketTimeoutMs: SOCKET_MS, waitMs: WAIT_MS });
    app.post("/save", async () => {
      await connection.db.execute(sql`select 1`);
      return { saved: true };
    });
    try {
      await app.listen({ host: "127.0.0.1", port: 0 });
      const { port } = app.server.address() as AddressInfo;
      await connection.db.execute(sql`select 1`);
      const chunks = ["{\"note\":\"", "aaaaaaaa", "bbbbbbbb", "cccccccc", "dddddddd", "eeee\"}"];
      const answer = await post(port, "/save", chunks);
      note({ case: "slow-body", ...answer });
      expect({ status: answer.status, body: answer.body }).toEqual({ status: 200, body: { saved: true } });
    } finally {
      await app.close().catch(() => undefined);
      await connection.close().catch(() => undefined);
    }
  }, 30_000);

  it("a request that extends its socket timeout and works five seconds, then one read with a connection idle: answered 200", async () => {
    const connection = createDbConnection(testUrl ?? "", { onConnectionWait: () => undefined });
    const app = Fastify({ logger: false, connectionTimeout: SOCKET_MS });
    registerErrorNormalizer(app);
    registerConnectionBudget(app, { socketTimeoutMs: SOCKET_MS, waitMs: WAIT_MS });
    app.post("/long", async (req) => {
      req.raw.setTimeout(60_000);
      await sleep(5_000);
      await connection.db.execute(sql`select 1`);
      return { done: true };
    });
    try {
      await app.listen({ host: "127.0.0.1", port: 0 });
      const { port } = app.server.address() as AddressInfo;
      await connection.db.execute(sql`select 1`);
      const answer = await post(port, "/long", ["{}"]);
      note({ case: "long-handler", ...answer });
      expect({ status: answer.status, body: answer.body }).toEqual({ status: 200, body: { done: true } });
    } finally {
      await app.close().catch(() => undefined);
      await connection.close().catch(() => undefined);
    }
  }, 30_000);

  it("health checks while every connection is being made to a server that never answers: the check asked again says what the first said", async () => {
    const sockets = new Set<net.Socket>();
    const silent = net.createServer((socket) => {
      sockets.add(socket);
      socket.on("error", () => { socket.destroy(); });
      socket.on("close", () => { sockets.delete(socket); });
    });
    await new Promise<void>((resolve) => { silent.listen(0, "127.0.0.1", resolve); });
    const { port } = silent.address() as AddressInfo;
    const connection = createDbConnection(`postgresql://postgres:postgres@127.0.0.1:${String(port)}/venviewer_db_client_test`, {
      onConnectionWait: () => undefined,
    });
    const making = Array.from({ length: 10 }, () => connection.db.execute(sql`select 1`).then(() => "answered", () => "failed"));
    try {
      await sleep(300);
      const check = connection.prober(() => Promise.resolve(null));
      const first = await check();
      const second = await check();
      note({ case: "health-while-connecting", first, second });
      expect({ first, second }).toEqual({ first: { status: "unreachable" }, second: { status: "unreachable" } });
    } finally {
      // Stop taking connections first, so the pool's next tries are refused at once, then drop the ones taken.
      const closed = new Promise<void>((resolve) => { silent.close(() => { resolve(); }); });
      for (const socket of sockets) socket.destroy();
      await Promise.race([Promise.allSettled(making), sleep(5_000)]);
      await Promise.race([connection.close().catch(() => undefined), sleep(5_000)]);
      await Promise.race([closed, sleep(5_000)]);
    }
  }, 40_000);
});
