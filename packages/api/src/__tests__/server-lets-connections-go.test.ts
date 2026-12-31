import { randomBytes } from "node:crypto";
import { connect, type AddressInfo, type Socket } from "node:net";
import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { validateEnv } from "../env.js";
import { buildServer, SHUTDOWN_GRACE_MS } from "../index.js";

// ---------------------------------------------------------------------------
// A release waits until every connection has gone, and what waits past
// SHUTDOWN_GRACE_MS is cut off with its last writes undone. Two kinds never
// went by themselves: a WebSocket whose client is asleep, and an upgrade the
// server refused. Real connections to a listening server; no database.
// ---------------------------------------------------------------------------

let server: FastifyInstance;
let opened: Socket[] = [];

beforeEach(async () => {
  server = await buildServer(validateEnv({ NODE_ENV: "test", DATABASE_URL: "postgresql://mock:mock@localhost/mock",
    JWT_SECRET: "test-jwt-secret-that-is-at-least-32-characters-long" }));
  await server.listen({ host: "127.0.0.1", port: 0 });
}, 60_000);
afterEach(async () => {
  for (const socket of opened) socket.destroy();
  opened = [];
  await server.close();
}, 60_000);

/** Asks for a WebSocket at a path over a bare connection, and gives the answer's first line. */
async function askForSocket(path: string): Promise<{ readonly socket: Socket; readonly answer: string }> {
  const socket = connect((server.server.address() as AddressInfo).port, "127.0.0.1");
  opened.push(socket);
  socket.on("error", () => undefined);
  const answer = new Promise<string>((resolve) => {
    socket.once("data", (data: Buffer) => { resolve(data.toString("latin1").split("\r\n")[0] ?? ""); });
  });
  socket.write([`GET ${path} HTTP/1.1`, "Host: 127.0.0.1", "Connection: Upgrade", "Upgrade: websocket",
    "Sec-WebSocket-Version: 13", `Sec-WebSocket-Key: ${randomBytes(16).toString("base64")}`, "", ""].join("\r\n"));
  return { socket, answer: await answer };
}

describe("the server lets connections go", () => {
  it.each(["/ws/diary", `/ws/configurations/${"0".repeat(8)}-0000-4000-8000-${"0".repeat(12)}`])(
    "closes well inside its grace though the client of a socket at %s is asleep and never says goodbye", async (path) => {
      // A bare connection reads the server's goodbye and answers nothing, as a laptop with its lid down does.
      expect((await askForSocket(path)).answer).toBe("HTTP/1.1 101 Switching Protocols");
      const began = Date.now();
      await server.close();
      expect(Date.now() - began).toBeLessThan(SHUTDOWN_GRACE_MS / 2);
    }, 60_000);

  it.each([["/ws/nothing-here", "HTTP/1.1 404 Not Found"], ["/health/live", "HTTP/1.1 200 OK"]])(
    "ends the connection of an upgrade it answered like any other request, at %s", async (path, answer) => {
      const asked = await askForSocket(path);
      expect(asked.answer).toBe(answer);
      const gone = new Promise<string>((resolve) => { asked.socket.once("close", () => { resolve("gone"); }); });
      const still = new Promise<string>((resolve) => { setTimeout(() => { resolve("still open"); }, 5_000).unref(); });
      expect(await Promise.race([gone, still])).toBe("gone");
    }, 60_000);
});
