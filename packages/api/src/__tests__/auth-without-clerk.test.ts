import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";
import { validateEnv } from "../env.js";
import { isolateFromOutsideServices } from "./support/integration-database-target.js";

// ---------------------------------------------------------------------------
// A server with no Clerk secret: development, the test runner and the
// integration suite (production refuses to start without one, env.ts).
//
// A credential that cannot be decoded as a token is no credential under any
// key, so it is refused 401 like a missing one. Only a token that decodes,
// which only a configured server could verify, answers 500 "Clerk not
// configured". Before T-794 such a server answered every bearer token 500
// before looking at it, a malformed one too (the integration suite's
// test 21).
// ---------------------------------------------------------------------------

// No env file (index.ts loads one, and dotenv never replaces a variable
// already set), so a developer's file cannot bring a Clerk secret back:
// CLERK_SECRET_KEY is "" among the outbound keys, and no JWT key is set.
isolateFromOutsideServices(process.env, join(fileURLToPath(import.meta.url), "no-env-file"));
process.env["CLERK_JWT_KEY"] = "";
process.env["NODE_ENV"] = "test";
const MOCK_DATABASE_URL = "postgresql://mock:mock@localhost/mock";
process.env["DATABASE_URL"] = MOCK_DATABASE_URL;

const { buildServer } = await import("../index.js");

let server: FastifyInstance;

// The server's own environment names a database and nothing else, as the
// integration suite's does; no request here reaches it.
beforeAll(async () => {
  server = await buildServer(validateEnv({ NODE_ENV: "test", DATABASE_URL: MOCK_DATABASE_URL }));
});
afterAll(async () => { await server.close(); });

function base64url(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

/** Tokens in a session token's form, signed by no one: each decodes, and
 *  only a configured server could judge it, so each is refused here. */
const DECODABLE_TOKENS: Readonly<Record<string, string>> = {
  "an RS256 session token": [
    base64url({ alg: "RS256", typ: "JWT", kid: "ins_test" }),
    base64url({ sub: "user_test", iat: 1_700_000_000, exp: 4_000_000_000 }),
    "c2lnbmF0dXJl",
  ].join("."),
  "an unsigned token (alg none, empty signature)": [
    base64url({ alg: "none", typ: "JWT" }),
    base64url({ sub: "user_test", iat: 1_700_000_000, exp: 4_000_000_000 }),
    "",
  ].join("."),
  "an expired token": [
    base64url({ alg: "RS256", typ: "JWT", kid: "ins_test" }),
    base64url({ sub: "user_test", iat: 1_000_000_000, exp: 1_000_000_060 }),
    "c2lnbmF0dXJl",
  ].join("."),
};

async function getConfigurations(authorization?: string) {
  const res = await server.inject({
    method: "GET",
    url: "/configurations",
    ...(authorization === undefined ? {} : { headers: { authorization } }),
  });
  return { status: res.statusCode, body: JSON.parse(res.body) as { code?: string; error?: string } };
}

describe("authenticate on a server with no Clerk secret", () => {
  it("refuses a bearer token that cannot be decoded with 401, as without one", async () => {
    for (const token of ["invalid.token.here", "invalid-garbage-token", "a.b", "{\"id\":\"\"}"]) {
      const res = await getConfigurations(`Bearer ${token}`);
      expect(res.status, token).toBe(401);
      expect(res.body.code, token).toBe("UNAUTHORIZED");
    }
  });

  it("refuses a missing credential with 401", async () => {
    const res = await getConfigurations();
    expect(res.status).toBe(401);
    expect(res.body.code).toBe("UNAUTHORIZED");
  });

  it("refuses a token it could verify only with Clerk configured with 500 \"Clerk not configured\", not 401", async () => {
    // The message, not only the code, shows the refusal came from authenticate
    // itself: a token let through would reach the route's own failure.
    for (const [form, token] of Object.entries(DECODABLE_TOKENS)) {
      const res = await getConfigurations(`Bearer ${token}`);
      expect(res.status, form).toBe(500);
      expect(res.body, form).toEqual({ error: "Clerk not configured", code: "SERVER_ERROR" });
    }
  });
});
