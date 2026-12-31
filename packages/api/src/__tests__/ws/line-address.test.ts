import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

process.env["DATABASE_URL"] = "postgresql://mock:mock@localhost/mock";
process.env["JWT_SECRET"] = "test-jwt-secret-that-is-at-least-32-characters-long";

const { buildServer } = await import("../../index.js");

// The address of a live line opens the line and nothing else: every plain request to it is "not found". The real
// server is asked, and no database.

let server: FastifyInstance;

beforeAll(async () => {
  server = await buildServer();
  await server.ready();
});
afterAll(async () => { await server.close(); });

describe("the address of a live line", () => {
  it.each(["/ws/diary", "/ws/configurations/00000000-0000-4000-8000-000000000001"])("answers a plain request with not found, at %s", async (url) => {
    for (const method of ["GET", "HEAD"] as const) expect((await server.inject({ method, url })).statusCode, method).toBe(404);
  });
});
