import { randomUUID } from "node:crypto";
import { appendFileSync, mkdirSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { Client } from "pg";
import { describe, expect, it } from "vitest";
import { validateEnv } from "../env.js";
import { openRefusingListener } from "./helpers/refusing-listener.js";

// What a person's browser meets while ten requests hold every connection: the API listening on a real socket, one
// request sent over it, and what comes back and when, written to notes/socket.jsonl. Measuring only.

const testUrl = process.env["VENVIEWER_DB_CLIENT_TEST_DATABASE_URL"];
const label = process.env["LAB_NOTES"] ?? "unlabelled";

function note(entry: Record<string, unknown>): void {
  const out = process.env["LAB_OUT"];
  if (out === undefined) return;
  mkdirSync(join(out, "notes"), { recursive: true });
  appendFileSync(join(out, "notes", "socket.jsonl"), `${JSON.stringify({ label, ...entry })}\n`);
}

describe.skipIf(testUrl === undefined)("what a person's browser meets while every connection is held", () => {
  it("one request over a real socket", async () => {
    const listener = await openRefusingListener(testUrl ?? "");
    const JWT_SECRET = "test-jwt-secret-that-is-at-least-32-characters-long";
    process.env["JWT_SECRET"] = JWT_SECRET;
    const { buildServer } = await import("../index.js");
    const app = await buildServer(validateEnv({ NODE_ENV: "test", DATABASE_URL: listener.url, JWT_SECRET }));
    const admin = JSON.stringify({ id: randomUUID(), email: " ", role: "admin", platformRole: "admin", venueId: null });
    try {
      await app.listen({ host: "127.0.0.1", port: 0 });
      const address = app.server.address();
      if (address === null || typeof address === "string") throw new Error("no port");
      const released = listener.holdUntil(11, "begin");
      const holders = Array.from({ length: 10 }, () => app.inject({ method: "POST", url: "/admin/jobs/selftest", headers: { authorization: `Bearer ${admin}` } }));
      for (let look = 0; look < 1_200 && listener.links.reduce((sum, link) => sum + link.begins, 0) < 10; look += 1) {
        await new Promise((resolve) => { setTimeout(resolve, 25); });
      }
      const startedAt = Date.now();
      const outcome = await new Promise<{ readonly status: number | null; readonly error: string | null; readonly body: string }>((resolve) => {
        const sent = request({ host: "127.0.0.1", port: address.port, method: "POST", path: "/admin/jobs/selftest", headers: { authorization: `Bearer ${admin}`, "content-length": "0" } }, (response) => {
          let body = "";
          response.on("data", (chunk: Buffer) => { body += chunk.toString("utf8"); });
          response.on("end", () => { resolve({ status: response.statusCode ?? null, error: null, body }); });
        });
        sent.on("error", (error) => { resolve({ status: null, error: error.message, body: "" }); });
        sent.setTimeout(120_000, () => { sent.destroy(new Error("no answer within 120 s")); });
        sent.end();
      });
      const ms = Date.now() - startedAt;
      note({ ms, ...outcome });
      const opener = new Client({ connectionString: listener.url });
      await opener.connect();
      await opener.query("begin");
      await opener.query("rollback");
      await opener.end();
      await released;
      await Promise.all(holders);
      // Whether the request answered (or dropped) above still reached the database afterwards: today it waits on in
      // the queue and runs for nobody once a connection is free.
      await new Promise((resolve) => { setTimeout(resolve, 2_000); });
      note({ beginsCarried: listener.links.reduce((sum, link) => sum + link.begins, 0), heldAndTheOneThatLetThemGo: 11 });
      expect(ms).toBeGreaterThan(0);
    } finally {
      await app.close().catch(() => undefined);
      await listener.close();
    }
  }, 180_000);
});
