import { connect } from "node:net";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import Fastify, { type FastifyInstance, type LightMyRequestResponse } from "fastify";
import { createRateLimitIdentity, REFUSED_PASSES_ALLOWED } from "../middleware/rate-limit-identity.js";
import { NEW_PASS_READS_A_MINUTE, registerRateLimits } from "../middleware/rate-limits.js";
import { authenticate, type JwtUser } from "../middleware/auth.js";
import { LIVE_LINES_LIMIT } from "../ws/diary-live.js";

// ---------------------------------------------------------------------------
// Rate-limit identity. The limiter runs at onRequest, before authenticate(),
// so the old keyGenerator never saw request.user and every request shared its
// IP's bucket. These tests pin per-verified-user keys without opening a bypass.
// trustProxy is on, so x-forwarded-for supplies request.ip under inject().
// ---------------------------------------------------------------------------

process.env["DATABASE_URL"] = "postgresql://mock:mock@localhost/mock";
process.env["JWT_SECRET"] = "test-jwt-secret-that-is-at-least-32-characters-long";
delete process.env["CLERK_SECRET_KEY"];

const { buildServer } = await import("../index.js");

const GLOBAL_MAX = 100;

function user(id: string): JwtUser {
  return { id, email: `${id}@example.test`, name: "Fixture", role: "planner", platformRole: "none", venueId: null };
}

function bearer(id: string): string {
  return `Bearer ${JSON.stringify(user(id))}`;
}

/** Unsigned JWT-shaped token; learn() trusts that authenticate() verified it. */
function jwtExpiringAt(expSeconds: number, subject = "user_fixture"): string {
  const part = (value: object): string => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "RS256", typ: "JWT" })}.${part({ sub: subject, exp: expSeconds })}.signature`;
}

describe("createRateLimitIdentity", () => {
  it("keys requests by IP until authenticate() has accepted their exact token", () => {
    const identity = createRateLimitIdentity();
    const request = { ip: "203.0.113.1", headers: { authorization: bearer("u1") } };
    expect(identity.keyFor({ ip: "203.0.113.1", headers: {} }, false)).toBe("ip:203.0.113.1");
    expect(identity.keyFor(request, false)).toBe("ip:203.0.113.1");
    identity.learn({ headers: request.headers });
    expect(identity.keyFor(request, false)).toBe("ip:203.0.113.1");
    identity.learn({ headers: request.headers, user: user("u1") });
    expect(identity.keyFor(request, false)).toBe("user:u1");
    expect(identity.keyFor({ ...request, ip: "198.51.100.9" }, false)).toBe("user:u1");
    expect(identity.keyFor({ ip: "203.0.113.1", headers: { authorization: bearer("u2") } }, false)).toBe("ip:203.0.113.1");
    expect(identity.keyFor({ ip: "203.0.113.1", headers: { authorization: "Basic dTE6cGFzcw==" } }, false)).toBe("ip:203.0.113.1");
  });

  it("keys a read that checks its token first by one bucket per address until the token is accepted", () => {
    const identity = createRateLimitIdentity();
    const ip = "203.0.113.2";
    const from = (id: string): { ip: string; headers: { authorization: string } } => ({ ip, headers: { authorization: bearer(id) } });
    expect(identity.keyFor(from("u1"), true)).toBe(`new-pass:${ip}`);
    expect(identity.keyFor(from("u2"), true)).toBe(`new-pass:${ip}`);
    expect(identity.keyFor({ ip, headers: {} }, true)).toBe(`ip:${ip}`);
    identity.learn({ headers: from("u1").headers, user: user("u1") });
    expect(identity.keyFor(from("u1"), true)).toBe("user:u1");
  });

  it("puts an address back on its own bucket for ten minutes once some of its new tokens were refused", () => {
    let nowMs = Date.parse("2026-12-25T09:00:00.000Z");
    const identity = createRateLimitIdentity(() => nowMs);
    const send = (index: number, ip = "203.0.113.3"): string => {
      const request = { ip, headers: { authorization: `Bearer made-up-${String(index)}` } };
      const key = identity.keyFor(request, true);
      identity.refused(request);
      return key;
    };
    for (let index = 0; index < REFUSED_PASSES_ALLOWED; index += 1) expect(send(index)).toBe("new-pass:203.0.113.3");
    expect(send(REFUSED_PASSES_ALLOWED)).toBe("ip:203.0.113.3");
    // Nobody else's address is touched, and a refusal on the address's own bucket adds no time.
    expect(send(0, "203.0.113.4")).toBe("new-pass:203.0.113.4");
    nowMs += 10 * 60_000 - 1;
    expect(send(900)).toBe("ip:203.0.113.3");
    nowMs += 1;
    expect(send(901)).toBe("new-pass:203.0.113.3");
  });

  it("forgets a token when its exp passes and never remembers one longer than ten minutes", () => {
    let nowMs = Date.parse("2026-09-24T12:00:00.000Z");
    const identity = createRateLimitIdentity(() => nowMs);
    const shortLived = `Bearer ${jwtExpiringAt(nowMs / 1000 + 60)}`;
    const longLived = `Bearer ${jwtExpiringAt(nowMs / 1000 + 86_400, "user_long")}`;
    const expired = `Bearer ${jwtExpiringAt(nowMs / 1000 - 1, "user_old")}`;
    for (const [authorization, id] of [[shortLived, "short"], [longLived, "long"], [expired, "old"]] as const) {
      identity.learn({ headers: { authorization }, user: user(id) });
    }
    const key = (authorization: string): string => identity.keyFor({ ip: "192.0.2.1", headers: { authorization } }, false);
    expect([key(shortLived), key(longLived), key(expired)]).toEqual(["user:short", "user:long", "ip:192.0.2.1"]);
    nowMs += 60_000;
    expect(key(shortLived)).toBe("ip:192.0.2.1");
    expect(key(longLived)).toBe("user:long");
    nowMs += 9 * 60_000;
    expect(key(longLived)).toBe("ip:192.0.2.1");
  });

  it("bounds remembered tokens, dropping the oldest first", () => {
    const identity = createRateLimitIdentity();
    const key = (index: number): string =>
      identity.keyFor({ ip: "192.0.2.2", headers: { authorization: `Bearer token-${String(index)}` } }, false);
    for (let index = 0; index <= 10_000; index += 1) {
      identity.learn({ headers: { authorization: `Bearer token-${String(index)}` }, user: user(`u${String(index)}`) });
    }
    expect(key(0)).toBe("ip:192.0.2.2");
    expect(key(1)).toBe("user:u1");
    expect(key(10_000)).toBe("user:u10000");
  });
});

describe("API rate limiting by verified identity", () => {
  let server: FastifyInstance;

  beforeAll(async () => {
    server = await buildServer();
  });

  afterAll(async () => {
    await server.close();
  });

  function me(ip: string, authorization?: string): Promise<LightMyRequestResponse> {
    const headers: Record<string, string> = { "x-forwarded-for": ip };
    if (authorization !== undefined) headers["authorization"] = authorization;
    return server.inject({ method: "GET", url: "/auth/me", headers });
  }

  async function statuses(count: number, send: (index: number) => Promise<LightMyRequestResponse>): Promise<number[]> {
    const result: number[] = [];
    for (let index = 0; index < count; index += 1) result.push((await send(index)).statusCode);
    return result;
  }

  it("gives two verified users behind one office IP independent budgets", async () => {
    const office = "203.0.113.10";
    // A token's first read is charged to its IP's new tokens; authenticate() then vouches for it.
    expect((await me(office, bearer("office-a"))).statusCode).toBe(200);
    expect(await statuses(GLOBAL_MAX, () => me(office, bearer("office-a")))).toEqual(Array(GLOBAL_MAX).fill(200));
    expect((await me(office, bearer("office-a"))).statusCode).toBe(429);

    expect((await me(office, bearer("office-b"))).statusCode).toBe(200);
    expect(await statuses(GLOBAL_MAX, () => me(office, bearer("office-b")))).toEqual(Array(GLOBAL_MAX).fill(200));
    expect((await me(office, bearer("office-b"))).statusCode).toBe(429);

    // The office address's own budget was charged for none of it.
    expect((await me(office)).statusCode).toBe(401);
    expect((await me(office)).headers["x-ratelimit-remaining"]).toBe(String(GLOBAL_MAX - 2));
  });

  it("lets a whole office back in after a restart, beside the guests on the same address", async () => {
    const office = "203.0.113.20";
    // A fresh server knows nobody: twenty computers with three pages each read together.
    const back = await Promise.all(Array.from({ length: 440 }, (_, index) => me(office, bearer(`back-${String(index)}`))));
    expect(back.filter((answer) => answer.statusCode !== 200)).toHaveLength(0);
    // Guests on the venue's wifi use up the address's own budget; a colleague still comes in.
    await statuses(GLOBAL_MAX + 1, () => me(office));
    expect((await me(office)).statusCode).toBe(429);
    expect((await me(office, bearer("late-colleague"))).statusCode).toBe(200);
  });

  it("opens an office's live lines on a budget of their own", async () => {
    const office = "203.0.113.21";
    const line = (): Promise<LightMyRequestResponse> => server.inject({ method: "GET", url: "/ws/diary", headers: { "x-forwarded-for": office } });
    const lines = await Promise.all(Array.from({ length: 250 }, line));
    expect(lines.filter((answer) => answer.statusCode === 429)).toHaveLength(0);
    expect(lines[0]?.headers["x-ratelimit-limit"]).toBe(String(LIVE_LINES_LIMIT.max));
    expect((await me(office)).headers["x-ratelimit-remaining"]).toBe(String(GLOBAL_MAX - 1));
  });

  it("gives a token never accepted nothing on a write, an open read, an unknown path or a route with a limit of its own", async () => {
    // Two requests each, one with a made-up token and one with none: both draw on the one budget the route always had.
    const routes = [
      ["POST", "/bookings", GLOBAL_MAX],
      ["GET", "/venues", GLOBAL_MAX],
      ["GET", "/no-such-path", GLOBAL_MAX],
      ["POST", "/public/enquiries", 100],
      ["POST", "/public/web-vitals", 60],
      ["GET", "/public/sheet-check", 30],
      ["POST", "/public/quiz-runs", 300],
      ["GET", "/public/plan-views/not-a-link", 120],
      ["POST", "/public/configurations/not-a-plan/view-tokens", 10],
      ["POST", "/public/configurations/not-a-plan/thumbnail", 20],
      ["GET", "/configurations/not-a-plan", 180],
    ] as const;
    for (const [index, [method, url, max]] of routes.entries()) {
      const ip = `192.0.2.${String(100 + index)}`;
      const send = (authorization?: string): Promise<LightMyRequestResponse> => server.inject({
        method, url, headers: { "x-forwarded-for": ip, ...(authorization === undefined ? {} : { authorization }) },
        ...(method === "POST" ? { payload: {} } : {}),
      });
      const [withToken, without] = [await send("Bearer made-up"), await send()];
      expect([withToken.headers["x-ratelimit-limit"], withToken.headers["x-ratelimit-remaining"]], `${method} ${url}`).toEqual([String(max), String(max - 1)]);
      expect([without.headers["x-ratelimit-limit"], without.headers["x-ratelimit-remaining"]], `${method} ${url}`).toEqual([String(max), String(max - 2)]);
    }
  });

  it("holds everything a forger can send at once to one budget, and the next to the address's own", async () => {
    const attacker = "192.0.2.90";
    const burst = (count: number, name: string): Promise<LightMyRequestResponse[]> =>
      Promise.all(Array.from({ length: count }, (_, index) => me(attacker, `Bearer ${name}-${String(index)}`)));
    const sent = [...await burst(NEW_PASS_READS_A_MINUTE + 50, "burst"), ...await burst(GLOBAL_MAX + 25, "after")];
    expect(sent.filter((answer) => answer.statusCode !== 429).length).toBeLessThanOrEqual(NEW_PASS_READS_A_MINUTE + GLOBAL_MAX);
    expect((await me(attacker, "Bearer one-more")).statusCode).toBe(429);
  });

  it("keeps one budget for a user whose requests arrive from many IPs", async () => {
    expect((await me("198.51.100.1", bearer("roamer"))).statusCode).toBe(200);
    const spread = await statuses(GLOBAL_MAX, (index) => me(`198.51.100.${String(index + 2)}`, bearer("roamer")));
    expect(spread).toEqual(Array(GLOBAL_MAX).fill(200));
    expect((await me("198.51.100.250", bearer("roamer"))).statusCode).toBe(429);
  });

  it("charges forged and failed tokens to the client IP, never to a fresh or verified bucket", async () => {
    const victim = "verified-victim";
    expect((await me("192.0.2.40", bearer(victim))).statusCode).toBe(200);

    const attacker = "192.0.2.41";
    const forged = [
      (index: number) => `Bearer {"id":"${victim}","n":${String(index)}}`,
      (index: number) => `Bearer ${jwtExpiringAt(Math.floor(Date.now() / 1000) + 600, `${victim}-${String(index)}`)}`,
      (index: number) => `Bearer not-a-token-${String(index)}`,
    ];
    // The first few refusals are on the address's new tokens; from then on all is on its own budget.
    const send = (index: number): Promise<LightMyRequestResponse> => me(attacker, forged[(index % 2) * 2]?.(index));
    const attempts = await statuses(REFUSED_PASSES_ALLOWED + GLOBAL_MAX, send);
    expect(attempts.every((status) => status === 401)).toBe(true);
    expect((await me(attacker, forged[1]?.(0))).statusCode).toBe(429);
    expect((await me(attacker, forged[2]?.(GLOBAL_MAX))).statusCode).toBe(429);
    expect((await me(attacker)).statusCode).toBe(429);

    // Another address is a separate bucket; the victim's own budget is untouched,
    // even when the victim shares the exhausted address.
    expect((await me("192.0.2.42", "Bearer not-a-token")).statusCode).not.toBe(429);
    expect(await statuses(GLOBAL_MAX, () => me(attacker, bearer(victim)))).toEqual(Array(GLOBAL_MAX).fill(200));
    expect((await me(attacker, bearer(victim))).statusCode).toBe(429);
  });

  it("limits unauthenticated requests per IP", async () => {
    expect(await statuses(GLOBAL_MAX, () => me("192.0.2.60"))).toEqual(Array(GLOBAL_MAX).fill(401));
    expect((await me("192.0.2.60")).statusCode).toBe(429);
    expect((await me("192.0.2.61")).statusCode).toBe(401);
  });

  it("answers a limited request with 429, Retry-After and the RATE_LIMITED envelope", async () => {
    await statuses(GLOBAL_MAX, () => me("192.0.2.65"));
    const limited = await me("192.0.2.65");
    expect(limited.statusCode).toBe(429);
    // The wait is in the body too: a page on another origin cannot read the header.
    const retryAfterSeconds = Number(limited.headers["retry-after"]);
    expect(retryAfterSeconds).toBeGreaterThan(0);
    expect(limited.json()).toEqual({ error: "Too many requests — please slow down.", code: "RATE_LIMITED", details: { retryAfterSeconds } });
    expect(limited.headers["x-ratelimit-remaining"]).toBe("0");
  });

  it("keeps route-level limits per IP for anonymous callers", async () => {
    const submit = (ip: string): Promise<LightMyRequestResponse> => server.inject({
      method: "POST", url: "/public/enquiries", headers: { "x-forwarded-for": ip }, payload: {},
    });
    // The enquiry route's posts a minute from one network, read or not (T-963).
    expect(await statuses(100, () => submit("192.0.2.70"))).toEqual(Array(100).fill(400));
    expect((await submit("192.0.2.70")).statusCode).toBe(429);
    expect((await submit("192.0.2.71")).statusCode).toBe(400);
  });

  it("never rate-limits the health probes", async () => {
    // /health/db and /health/ready answer 503 here: the mock database is unreachable.
    for (const url of ["/health", "/health/live", "/health/version", "/health/observability", "/health/db", "/health/ready"]) {
      const results = await statuses(GLOBAL_MAX + 20, () => server.inject({
        method: "GET", url, headers: { "x-forwarded-for": "192.0.2.80", authorization: bearer("prober") },
      }));
      expect(results.every((status) => status === (url.endsWith("/db") || url.endsWith("/ready") ? 503 : 200)), url).toBe(true);
    }
  });
});

describe("a minute in which nobody can judge a token", () => {
  it.each([500, 503])("leaves an office its new tokens however many are answered %i", async (status) => {
    const server = Fastify({ trustProxy: true });
    await registerRateLimits(server);
    let away = true;
    server.addHook("preHandler", async (_request, reply) => {
      if (away) await reply.status(status).send({ error: "Sign-in cannot be checked just now.", code: "SIGN_IN_UNAVAILABLE" });
    });
    server.get("/read", { preHandler: [authenticate] }, () => ({ data: "read" }));
    const read = (id: string): Promise<LightMyRequestResponse> => server.inject({
      method: "GET", url: "/read", headers: { "x-forwarded-for": "203.0.113.30", authorization: bearer(id) },
    });
    try {
      const unjudged: number[] = [];
      for (let index = 0; index < GLOBAL_MAX + 20; index += 1) unjudged.push((await read(`away-${String(index)}`)).statusCode);
      expect(unjudged).toEqual(Array(GLOBAL_MAX + 20).fill(status));
      away = false;
      const back = await read("back");
      expect(back.statusCode).toBe(200);
      expect(back.headers["x-ratelimit-limit"]).toBe(String(NEW_PASS_READS_A_MINUTE));
    } finally {
      await server.close();
    }
  });
});

describe("a forger who hangs up before the answer", () => {
  it("is counted all the same", async () => {
    const server = Fastify({ trustProxy: true });
    await registerRateLimits(server);
    let refused = 0;
    server.addHook("onSend", (_request, _reply, payload, done) => { refused += 1; done(null, payload); });
    server.get("/read", { preHandler: [authenticate] }, () => ({ data: "read" }));
    try {
      await server.listen({ port: 0, host: "127.0.0.1" });
      const address = server.server.address();
      if (address === null || typeof address === "string") throw new Error("no port");
      for (let index = 0; index < REFUSED_PASSES_ALLOWED; index += 1) {
        const line = connect(address.port, "127.0.0.1");
        await new Promise<void>((resolve, reject) => {
          line.once("error", reject);
          line.write(`GET /read HTTP/1.1\r\nHost: api\r\nX-Forwarded-For: 192.0.2.95\r\nAuthorization: Bearer gone-${String(index)}\r\n\r\n`, () => { resolve(); });
        });
        line.destroy();
      }
      await vi.waitFor(() => { expect(refused).toBe(REFUSED_PASSES_ALLOWED); });
      const next = await server.inject({ method: "GET", url: "/read", headers: { "x-forwarded-for": "192.0.2.95", authorization: "Bearer still-here" } });
      expect(next.headers["x-ratelimit-limit"]).toBe(String(GLOBAL_MAX));
    } finally {
      await server.close();
    }
  });
});
