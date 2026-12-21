import * as net from "node:net";
import { sql } from "drizzle-orm";
import Fastify from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDbConnection } from "../db/client.js";
import { registerErrorNormalizer } from "../middleware/error-normalizer.js";
import { requireEditableConfig } from "../middleware/require-editable-config.js";
import { decisionRoutes } from "../routes/decisions.js";

// ---------------------------------------------------------------------------
// A request that cannot have a database connection, answered at the route.
// The pool is the API's own, pointed at a server that takes a connection and
// never answers, so no connection is ever made: each request must be answered
// 503 at its limit, with a code and the words a screen shows, by the API's
// error handler, which reports nothing for it one request at a time. A save's
// lock check, which fails open on a database error, must not let the request
// wait for a connection a second time in the route.
//
// Nothing here is imported from what the limit added, so this file runs on the
// code before it, where each request waits without end.
// ---------------------------------------------------------------------------

const LIMIT_MS = 1_500;
/** lib/errors.ts NO_CONNECTION_REFUSAL, written here so this file runs on the code before it. */
const NO_CONNECTION_WORDS = "Venviewer is too busy to do this just now. Try again in a moment.";
const CONFIG_ID = "11111111-1111-4111-8111-111111111111";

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

describe("a request that cannot have a database connection, at the route", () => {
  const sockets = new Set<net.Socket>();
  const silent = net.createServer((socket) => {
    sockets.add(socket);
    socket.on("error", () => { socket.destroy(); });
    socket.on("close", () => { sockets.delete(socket); });
  });
  let port = 0;

  beforeAll(async () => {
    await new Promise<void>((resolve) => { silent.listen(0, "127.0.0.1", resolve); });
    const address = silent.address();
    if (address === null || typeof address === "string") throw new Error("The silent server has no port");
    port = address.port;
  });

  afterAll(async () => {
    for (const socket of sockets) socket.destroy();
    await new Promise<void>((resolve) => { silent.close(() => { resolve(); }); });
  });

  it("is answered 503 at its limit with the code and the words a screen shows, reported once by nobody, and a save's lock check does not make it wait a second time", async () => {
    const connection = createDbConnection(`postgresql://postgres:postgres@127.0.0.1:${String(port)}/venviewer_db_client_test`, {
      connectionWaitMs: LIMIT_MS,
      onConnectionWait: () => undefined,
    });
    const app = Fastify({ logger: false });
    let reported = 0;
    registerErrorNormalizer(app, { onServerError: () => { reported += 1; } });
    app.addHook("onRequest", async (request) => {
      Reflect.set(request, "user", { id: "33333333-3333-4333-8333-333333333333", email: "", role: "planner", platformRole: "none", venueId: null });
      await Promise.resolve();
    });
    let saveRan = false;
    app.post("/configurations/:configId/objects/batch", { preHandler: [requireEditableConfig(connection.db, { paramName: "configId" })] }, async () => {
      saveRan = true;
      await connection.db.transaction((tx) => tx.execute(sql`select 1`));
      return { saved: true };
    });
    app.get("/read", async () => {
      await connection.db.execute(sql`select 1`);
      return { read: true };
    });
    app.post("/write", async () => {
      await connection.db.transaction((tx) => tx.execute(sql`select 1`));
      return { written: true };
    });
    try {
      await app.ready();
      const refused = { status: 503, body: { error: NO_CONNECTION_WORDS, code: "DB_UNREACHABLE" } };
      for (const [method, url] of [["GET", "/read"], ["POST", "/write"], ["POST", `/configurations/${CONFIG_ID}/objects/batch`]] as const) {
        const startedAt = Date.now();
        const response = await within(app.inject({ method, url, payload: method === "POST" ? {} : undefined }), (LIMIT_MS * 3) / 1000 + 5, `${method} ${url} with no connection to be had`);
        const waited = Date.now() - startedAt;
        expect({ url, status: response.statusCode, body: response.json() }).toEqual({ url, ...refused });
        expect(waited, url).toBeGreaterThanOrEqual(LIMIT_MS - 50);
        // Once, not twice: the lock check did not fail open into the route's own wait.
        expect(waited, url).toBeLessThan(LIMIT_MS * 1.5);
      }
      expect(saveRan).toBe(false);
      expect(reported).toBe(0);
    } finally {
      await within(app.close(), 5, "closing the app").catch(() => undefined);
      // Bounded: connections still being made keep the pool from finishing.
      await within(connection.close(), 2, "closing the pool").catch(() => undefined);
    }
  }, 60_000);

  it("a prepared decision carried out with no connection to be had is answered 503 with the words a screen shows, not as a change that failed, and nobody is told one request at a time", async () => {
    const connection = createDbConnection(`postgresql://postgres:postgres@127.0.0.1:${String(port)}/venviewer_db_client_test`, {
      connectionWaitMs: LIMIT_MS,
      onConnectionWait: () => undefined,
    });
    const app = Fastify({ logger: false });
    let reported = 0;
    registerErrorNormalizer(app, { onServerError: () => { reported += 1; } });
    await app.register(decisionRoutes, { db: connection.db, prefix: "/decisions" });
    const admin = JSON.stringify({ id: "33333333-3333-4333-8333-333333333333", email: " ", role: "admin", platformRole: "none", venueId: null });
    try {
      await app.ready();
      const response = await within(app.inject({
        method: "POST",
        url: "/decisions/22222222-2222-4222-8222-222222222222/decide",
        payload: { optionId: "move", decisionDigest: "0".repeat(64) },
        headers: { authorization: `Bearer ${admin}` },
      }), (LIMIT_MS * 3) / 1000 + 5, "a decision with no connection to be had");
      expect({ status: response.statusCode, body: response.json() })
        .toEqual({ status: 503, body: { error: NO_CONNECTION_WORDS, code: "DB_UNREACHABLE" } });
      expect(reported).toBe(0);
    } finally {
      await within(app.close(), 5, "closing the app").catch(() => undefined);
      await within(connection.close(), 2, "closing the pool").catch(() => undefined);
    }
  }, 60_000);
});
