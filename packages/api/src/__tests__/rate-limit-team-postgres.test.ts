import { randomUUID } from "node:crypto";
import Fastify, { type FastifyInstance } from "fastify";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "../db/client.js";
import * as schema from "../db/schema.js";
import { authenticate, setAuthDb } from "../middleware/auth.js";
import { clearClerkEmailCache, peopleHeld } from "../middleware/clerk-email.js";
import { clearSigningKeys, heldSigningKey } from "../middleware/clerk-keys.js";
import { registerRateLimits, TEAM_READS_A_MINUTE } from "../middleware/rate-limits.js";
import { startSignInReady } from "../middleware/sign-in-ready.js";
import { standInProvider, until, type StandInProvider } from "./helpers/sign-in-provider-stand-in.js";

// ---------------------------------------------------------------------------
// The limiter names somebody on the team before the sign-in check does, from
// the team as the database gave it. Here both read the real accounts, on the
// migrated disposable platform database: they must name a person alike, or one
// person would have two counts. The provider is a stand-in, the tokens are
// really signed. The other rules are in rate-limit-team.test.ts.
//
// The accounts live in a temporary table of this suite's one connection, laid
// over the shared one. Never reads DATABASE_URL or an env file.
// ---------------------------------------------------------------------------

process.env["NODE_ENV"] = "test";
const target = process.env["VENVIEWER_PLATFORM_TEST_DATABASE_URL"];
if (target !== undefined) {
  const parsed = new URL(target);
  if (parsed.protocol !== "postgresql:" || parsed.hostname !== "127.0.0.1" || parsed.port !== "55477"
    || parsed.pathname !== "/venviewer_platform_test" || parsed.search || parsed.hash) {
    throw new Error("The limiter's team tests require the explicit disposable platform database");
  }
}

describe.skipIf(target === undefined)("a request's count, for the team and for everybody else", () => {
  let pool: Pool;
  let db: Database;
  let server: FastifyInstance;
  let provider: StandInProvider;
  let stop: () => void = () => undefined;

  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    // One connection, kept: a temporary table is seen by the connection that made it.
    pool = new Pool({ connectionString: target, max: 1, idleTimeoutMillis: 0, application_name: `rate_limit_team_${randomUUID()}`,
      options: "-c statement_timeout=15000 -c lock_timeout=12000" });
    expect((await pool.query<{ name: string }>("SELECT current_database() AS name")).rows[0]?.name)
      .toBe("venviewer_platform_test");
    await pool.query("CREATE TEMPORARY TABLE users (LIKE public.users INCLUDING ALL)");
    db = drizzle(pool, { schema });
  }, 60_000);

  afterAll(async () => { await pool?.end(); });

  beforeEach(async () => {
    vi.stubEnv("CLERK_SECRET_KEY", "sk_test_stand_in");
    vi.stubEnv("CLERK_JWT_KEY", "");
    await pool.query("TRUNCATE pg_temp.users");
    clearSigningKeys();
    clearClerkEmailCache();
    provider = standInProvider();
    setAuthDb(db);
    server = Fastify({ trustProxy: true });
    await registerRateLimits(server);
    server.get("/me", { preHandler: [authenticate] }, (request) => request.user);
    server.post("/me", { preHandler: [authenticate] }, (request) => request.user);
    await server.ready();
  });

  afterEach(async () => {
    await server.close();
    stop();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  async function person(role: string, platformRole = "none"): Promise<string> {
    const clerkId = `user_${randomUUID()}`;
    const { email } = provider.person(clerkId);
    await db.insert(schema.users).values({ name: `TEST ONLY ${role}`, email, role, platformRole, clerkId });
    return clerkId;
  }

  /** The answer, and what its count has left after it. */
  async function asks(token?: string, method: "GET" | "POST" = "GET"): Promise<[number, number]> {
    const headers = { "x-forwarded-for": "203.0.113.1", ...(token === undefined ? {} : { authorization: `Bearer ${token}` }) };
    const answer = await server.inject({ method, url: "/me", headers });
    return [answer.statusCode, Number(answer.headers["x-ratelimit-remaining"])];
  }

  it("is one and the same for a colleague before and after their token is accepted, and the address's for a client until it is", async () => {
    const team = await Promise.all([person("staff"), person("hallkeeper"), person("admin"), person("planner", "admin")]);
    const clients = await Promise.all([person("client"), person("planner")]);
    stop = startSignInReady({ db, secretKey: "sk_test_stand_in", log: { info: vi.fn(), warn: vi.fn() } });
    await until(() => peopleHeld().length === team.length && heldSigningKey("key_1") !== undefined, "the team and the key are held");

    for (const clerkId of team) {
      const token = provider.token(clerkId);
      expect([await asks(token), await asks(token)]).toEqual([[200, TEAM_READS_A_MINUTE - 1], [200, TEAM_READS_A_MINUTE - 2]]);
    }
    // Nothing of that was the address's.
    expect(await asks()).toEqual([401, 99]);
    for (const [index, clerkId] of clients.entries()) {
      const token = provider.token(clerkId);
      expect([await asks(token), await asks(token)]).toEqual([[200, 98 - index], [200, 99]]);
    }
    // What a colleague changes is named by the list first and, once the list is let go of, by the sign-in check's own id.
    const token = provider.token(team[0] ?? "");
    expect(await asks(token, "POST")).toEqual([200, 99]);
    stop();
    expect(await asks(token, "POST")).toEqual([200, 98]);
  });
});
