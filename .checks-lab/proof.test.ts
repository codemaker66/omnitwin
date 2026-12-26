import Fastify from "fastify";
import { Client, Pool } from "pg";
import { createRequire } from "node:module";
import { afterAll, expect, it } from "vitest";

interface Line { on: (event: string, run: () => void) => void; once: (event: string, run: () => void) => void; send: (text: string) => void; close: () => void }
interface Server { readonly clients: Set<Line>; once: (event: string, run: () => void) => void; address: () => unknown; close: () => void }
const { WebSocket, WebSocketServer } = createRequire(createRequire(import.meta.url).resolve("@fastify/websocket"))("ws") as {
  WebSocket: new (address: string) => Line; WebSocketServer: new (options: { port: number; host: string }) => Server;
};

const url = process.env["VENVIEWER_JOBS_TEST_DATABASE_URL"] ?? "";
const pool = new Pool({ connectionString: url });
afterAll(async () => { await pool.end(); });

it("makes the word come later than the deed on all three roads", async () => {
  await pool.query("CREATE TABLE IF NOT EXISTS late_proof (n int)"); await pool.query("TRUNCATE late_proof");
  const looker = new Client({ connectionString: url }); await looker.connect();
  const rows = async (): Promise<number> => (await looker.query<{ n: number }>("SELECT count(*)::int AS n FROM late_proof")).rows[0]?.n ?? -1;
  // 1. The row is there, the writer does not know it yet.
  let told = false; const writing = pool.query("INSERT INTO late_proof VALUES (1)").then(() => { told = true; });
  while ((await rows()) === 0) await new Promise((done) => { setTimeout(done, 5); });
  const rowFirst = !told; await writing;
  // 2. What a request does after its answer, and without waiting for it, comes later than the test's look.
  const app = Fastify();
  app.get("/after", async (_request, reply) => { reply.raw.once("finish", () => { void pool.query("INSERT INTO late_proof VALUES (2)"); }); return { ok: true }; });
  app.get("/beside", () => { void pool.query("INSERT INTO late_proof VALUES (3)"); return { ok: true }; });
  await app.inject({ method: "GET", url: "/after" }); const afterAnswer = await rows();
  await app.inject({ method: "GET", url: "/beside" }); const beside = await rows();
  await new Promise((done) => { setTimeout(done, 700); }); const inTheEnd = await rows(); await app.close(); await looker.end();
  // 3. Two screens hear the same word at different times.
  const server = new WebSocketServer({ port: 0, host: "127.0.0.1" }); await new Promise((done) => { server.once("listening", () => { done(undefined); }); });
  const port = (server.address() as { port: number }).port; const heard: number[] = [];
  const screens = [0, 1, 2].map((n) => { const line = new WebSocket(`ws://127.0.0.1:${String(port)}`); line.on("message", () => { heard.push(n); }); return line; });
  const began = performance.now();
  await Promise.all(screens.map((line) => new Promise((done) => { line.once("open", () => { done(undefined); }); })));
  const said = performance.now(); for (const line of server.clients) line.send("word");
  while (heard.length < 3) await new Promise((done) => { setTimeout(done, 2); });
  const spread = performance.now() - said; for (const line of screens) line.close(); server.close();
  console.log(`LAB-PROOF row before word: ${String(rowFirst)}; rows right after an answer: ${String(afterAnswer)} (1), beside it: ${String(beside)} (1), in the end: ${String(inTheEnd)} (3); three screens within ${spread.toFixed(0)} ms (80 or more); ${String(said - began > 0)}`);
  expect([rowFirst, afterAnswer, beside, inTheEnd]).toEqual([true, 1, 1, 3]); expect(spread).toBeGreaterThan(70);
});
