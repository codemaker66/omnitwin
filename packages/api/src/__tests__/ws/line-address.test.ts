import Fastify, { type FastifyInstance } from "fastify";
import websocket from "@fastify/websocket";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "../../db/client.js";
import { __resetRegistryForTests } from "../../observability/event-bus.js";
import { EscalationScheduler } from "../../services/escalation-scheduler.js";
import { registerDiaryLive } from "../../ws/diary-live.js";
import { registerLayoutSocket } from "../../ws/layout-socket.js";

// The address of a live line opens the line and nothing else: every plain request to it is "not found". No database is asked.

let server: FastifyInstance;

beforeEach(async () => {
  vi.spyOn(EscalationScheduler.prototype, "start").mockImplementation(() => undefined);
  server = Fastify();
  await server.register(websocket);
  await registerDiaryLive(server, {} as Database);
  await registerLayoutSocket(server, {} as Database);
  await server.ready();
});
afterEach(async () => {
  await server.close();
  vi.restoreAllMocks();
  __resetRegistryForTests();
});

describe("the address of a live line", () => {
  it.each(["/ws/diary", "/ws/configurations/00000000-0000-4000-8000-000000000001"])("answers a plain request with not found, at %s", async (url) => {
    for (const method of ["GET", "HEAD"] as const) expect((await server.inject({ method, url })).statusCode, method).toBe(404);
  });
});
