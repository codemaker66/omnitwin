import { randomUUID, webcrypto } from "node:crypto";
import { get } from "node:http";
import type { Socket } from "node:net";
import websocket from "@fastify/websocket";
import Fastify, { type FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "../db/client.js";
import type { JwtUser } from "../middleware/auth.js";
import { EscalationScheduler } from "../services/escalation-scheduler.js";
import { currentClaims, sessionKeys, sessionToken, tokenPart } from "./helpers/clerk-session-token.js";
import { standInProvider, until, type StandInProvider } from "./helpers/sign-in-provider-stand-in.js";

// ---------------------------------------------------------------------------
// Somebody on the team is counted as themselves from their first request, on a
// server that has never seen their token; everybody else on their address. The
// provider is a counting stand-in, the tokens are really signed and the real
// library judges them. That the team list and the sign-in check name a person
// by one id is shown on a real database in rate-limit-team-postgres.test.ts.
//
// What is sent "at once" goes over real connections: inject() starts all of
// them in one turn, and the limiter then reads the same last count for each.
// ---------------------------------------------------------------------------

process.env["DATABASE_URL"] = "postgresql://mock:mock@127.0.0.1:1/mock";
process.env["JWT_SECRET"] = "test-jwt-secret-that-is-at-least-32-characters-long";

const { clearClerkEmailCache, peopleHeld, resolveVerifiedClerkEmailWithFallback } = await import("../middleware/clerk-email.js");
const { clearSigningKeys, heldSigningKey } = await import("../middleware/clerk-keys.js");
const { startSignInReady } = await import("../middleware/sign-in-ready.js");
const { createRateLimitIdentity, LINE_SIGN_INS_A_MINUTE, TOKEN_CHECKS_A_MINUTE } = await import("../middleware/rate-limit-identity.js");
const { LIVE_LINES_A_MINUTE, registerRateLimits } = await import("../middleware/rate-limits.js");
const { registerLayoutSocket } = await import("../ws/layout-socket.js");
const { registerDiaryLive } = await import("../ws/diary-live.js");
const { buildServer } = await import("../index.js");

const GLOBAL_MAX = 100;
const OFFICE = "203.0.113.1";
const ELSEWHERE = "198.51.100.1";

/** Our own id and the provider's are never the same. */
const TEAM = Array.from({ length: 40 }, (_, index) => ({ id: `our-${String(index)}`, clerkId: `user_${String(index)}` }));
interface TeamQuery {
  readonly from: () => TeamQuery;
  readonly where: () => TeamQuery;
  readonly orderBy: () => TeamQuery;
  readonly limit: () => Promise<typeof TEAM>;
}
const teamQuery: TeamQuery = {
  from: () => teamQuery,
  where: () => teamQuery,
  orderBy: () => teamQuery,
  limit: () => Promise.resolve(TEAM),
};
const teamDb = Object.assign({} as Database, { select: () => teamQuery });

let provider: StandInProvider;
let stop: () => void;

beforeEach(async () => {
  vi.stubEnv("CLERK_SECRET_KEY", "sk_test_stand_in");
  vi.stubEnv("CLERK_JWT_KEY", "");
  clearSigningKeys();
  clearClerkEmailCache();
  provider = standInProvider();
  for (const { clerkId } of TEAM) provider.person(clerkId);
  stop = startSignInReady({ db: teamDb, secretKey: "sk_test_stand_in", log: { info: vi.fn(), warn: vi.fn() } });
  await until(() => peopleHeld().length === TEAM.length && heldSigningKey("key_1") !== undefined, "the team and the key are held");
  provider.asked.length = 0;
});

afterEach(() => {
  stop();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const inSeconds = (seconds: number): number => Math.floor(Date.now() / 1000) + seconds;
let made = 0;
/** A token of this person's that nothing here has seen. */
function fresh(clerkId: string, claims: Readonly<Record<string, unknown>> = {}): string {
  made += 1;
  return provider.token(clerkId, { claims: { jti: String(made), exp: inSeconds(600), ...claims } });
}
/** A stranger's own good token, altered to name somebody on the team. */
function altered(clerkId: string): string {
  const [header, , signature] = fresh("user_stranger").split(".");
  return [header, tokenPart(currentClaims({ sub: clerkId, exp: inSeconds(600) })), signature].join(".");
}
const bearer = (token: string): { authorization: string } => ({ authorization: `Bearer ${token}` });
const accepted = (id: string): JwtUser =>
  ({ id, email: `${id}@stand-in.test`, name: "TEST ONLY", role: "staff", platformRole: "none", venueId: null });

describe("whom a request is counted for", () => {
  it("is the person themselves, for somebody on the team, from the first request on and on the same count once they are let in", async () => {
    const identity = createRateLimitIdentity();
    const first = fresh("user_1");
    expect(await identity.keyFor({ ip: OFFICE, headers: bearer(first) })).toBe("user:our-1");
    identity.learn({ headers: bearer(first), user: accepted("our-1") });
    expect(await identity.keyFor({ ip: OFFICE, headers: bearer(first) })).toBe("user:our-1");
    // One person on two addresses is one; two on one address are two.
    expect(await identity.keyFor({ ip: ELSEWHERE, headers: bearer(fresh("user_1")) })).toBe("user:our-1");
    expect(await identity.keyFor({ ip: OFFICE, headers: bearer(fresh("user_2")) })).toBe("user:our-2");
    expect(provider.asked).toEqual([]);
  });

  it("is the person themselves too where the key is given in the settings, and none is held", async () => {
    const keys = sessionKeys();
    vi.stubEnv("CLERK_JWT_KEY", keys.publicPem);
    clearSigningKeys();
    const identity = createRateLimitIdentity();
    const signedWith = (privatePem: string): string => sessionToken(privatePem, currentClaims({ sub: "user_1" }));
    expect(await identity.keyFor({ ip: OFFICE, headers: bearer(signedWith(sessionKeys().privatePem)) })).toBe(`ip:${OFFICE}`);
    expect(await identity.keyFor({ ip: OFFICE, headers: bearer(signedWith(keys.privatePem)) })).toBe("user:our-1");
    expect(provider.asked).toEqual([]);
  });

  const nothing = Buffer.from("null").toString("base64url");
  it.each([
    ["somebody who is not on the team", () => fresh("user_stranger")],
    ["one whose time is over", () => fresh("user_1", { exp: inSeconds(-1) })],
    ["one whose end is no time", () => fresh("user_1", { exp: "never" })],
    ["one that is not good yet", () => fresh("user_1", { nbf: inSeconds(600) })],
    ["one altered to name a colleague", () => altered("user_1")],
    ["one of another sign-in service, whose key is not held", () => provider.token("user_1", { key: "key_of_another" })],
    ["one that says nothing", () => `${nothing}.${nothing}.${nothing}`],
    ["one that says something else", () => `${tokenPart({ kid: 7 })}.${tokenPart({ sub: ["user_1"] })}.x`],
    ["words that are no token", () => "a.b.c"],
    ["one word", () => "word"],
  ])("is the address, with nobody asked, for the token of %s", async (_whose, token) => {
    const identity = createRateLimitIdentity();
    const sent = token();
    for (let time = 0; time < 2; time += 1) {
      expect(await identity.keyFor({ ip: OFFICE, headers: bearer(sent) })).toBe(`ip:${OFFICE}`);
    }
    expect(provider.asked).toEqual([]);
  });

  it("is the address for a client whose sign-in has just been judged and is held", async () => {
    provider.person("user_client");
    await resolveVerifiedClerkEmailWithFallback({ sub: "user_client" }, "user_client");
    expect(peopleHeld()).toContain("user_client");
    expect(await createRateLimitIdentity().keyFor({ ip: OFFICE, headers: bearer(fresh("user_client")) })).toBe(`ip:${OFFICE}`);
  });

  it("is the address while the provider's keys or the team are not held, with nobody asked", async () => {
    const identity = createRateLimitIdentity();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 5 * 60_000);
    expect(await identity.keyFor({ ip: OFFICE, headers: bearer(fresh("user_1")) })).toBe(`ip:${OFFICE}`);
    vi.useRealTimers();
    expect(await identity.keyFor({ ip: OFFICE, headers: bearer(fresh("user_1")) })).toBe("user:our-1");
    stop();
    expect(await identity.keyFor({ ip: OFFICE, headers: bearer(fresh("user_1")) })).toBe(`ip:${OFFICE}`);
    expect(provider.asked).toEqual([]);
  });
});

describe("the check in front of the limit", () => {
  it("is made for so many forged tokens of an address in a minute and no more, all sent at once", async () => {
    let ahead = 0;
    const identity = createRateLimitIdentity(() => Date.now() + ahead);
    const keyOf = (token: string, ip = OFFICE): Promise<string> => identity.keyFor({ ip, headers: bearer(token) });
    const checks = vi.spyOn(webcrypto.subtle, "verify");
    const forged = Array.from({ length: 1_000 }, () => altered("user_1"));
    expect(new Set(await Promise.all(forged.map((token) => keyOf(token))))).toEqual(new Set([`ip:${OFFICE}`]));
    expect(checks).toHaveBeenCalledTimes(TOKEN_CHECKS_A_MINUTE);

    // Until the minute is over the address is as it was before there was a check; nobody elsewhere is.
    expect(await keyOf(fresh("user_2"))).toBe(`ip:${OFFICE}`);
    expect(await keyOf(fresh("user_2"), ELSEWHERE)).toBe("user:our-2");
    ahead = 60_000;
    expect(await keyOf(fresh("user_2"))).toBe("user:our-2");
  });

  it("is made only for a token that names a colleague and a key that is held", async () => {
    const identity = createRateLimitIdentity();
    const checks = vi.spyOn(webcrypto.subtle, "verify");
    const cheap = [
      () => fresh("user_stranger"), () => fresh("user_1", { exp: inSeconds(-1) }),
      () => provider.token("user_1", { key: "key_of_another" }), () => "a.b.c",
    ];
    for (let index = 0; index < 2 * TOKEN_CHECKS_A_MINUTE; index += 1) {
      await identity.keyFor({ ip: OFFICE, headers: bearer(cheap[index % cheap.length]?.() ?? "") });
    }
    expect(checks).not.toHaveBeenCalled();
    // So none of that takes the address's colleagues anything.
    expect(await identity.keyFor({ ip: OFFICE, headers: bearer(fresh("user_1")) })).toBe("user:our-1");
  });

  it("holds nobody of an office of fifty computers back, however often they all come back within a minute", async () => {
    const identity = createRateLimitIdentity();
    for (let time = 0; time < 3; time += 1) {
      const keys = await Promise.all(Array.from({ length: 250 }, (_, index) =>
        identity.keyFor({ ip: OFFICE, headers: bearer(fresh(`user_${String(index % TEAM.length)}`)) })));
      expect(keys).toEqual(keys.map((_, index) => `user:our-${String(index % TEAM.length)}`));
    }
  });
});

interface Answer {
  readonly status: number;
  readonly limit: unknown;
  readonly left: number;
}

describe("a server that has only just started", () => {
  let server: FastifyInstance;
  let port: number;
  let arrived: number;

  beforeEach(async () => {
    arrived = 0;
    server = Fastify({ trustProxy: true });
    server.addHook("onRequest", (_request, _reply, done) => { arrived += 1; done(); });
    await registerRateLimits(server);
    server.get("/read", () => ({ data: "read" }));
    server.get("/health", () => ({ status: "ok" }));
    await server.listen({ port: 0, host: "127.0.0.1" });
    const address = server.server.address();
    if (address === null || typeof address === "string") throw new Error("no port");
    ({ port } = address);
  });

  afterEach(async () => { await server.close(); });

  /** One request on a connection of its own. */
  const send = (path: string, token?: string, from = OFFICE): Promise<Answer> => new Promise((resolve, reject) => {
    const headers = { "x-forwarded-for": from, ...(token === undefined ? {} : bearer(token)) };
    get({ host: "127.0.0.1", port, path, headers, agent: false }, (answer) => {
      answer.resume();
      answer.once("end", () => {
        resolve({ status: answer.statusCode ?? 0, limit: answer.headers["x-ratelimit-limit"], left: Number(answer.headers["x-ratelimit-remaining"]) });
      });
    }).once("error", reject);
  });

  it("answers an office of twenty that comes back all at once, and leaves the address's own count to its guests", async () => {
    const tokens = Array.from({ length: 20 }, (_, index) => fresh(`user_${String(index)}`));
    const back = await Promise.all(Array.from({ length: 280 }, (_, index) => send("/read", tokens[index % 20])));
    expect(back.filter((answer) => answer.status !== 200)).toEqual([]);
    expect(await send("/read")).toEqual({ status: 200, limit: String(GLOBAL_MAX), left: GLOBAL_MAX - 1 });
  });

  it("gives one person a hundred a minute, not one more and not one less, with a token it has never seen and all at once", async () => {
    const verify = webcrypto.subtle.verify.bind(webcrypto.subtle);
    let begin!: () => void;
    const begun = new Promise<void>((resolve) => { begin = resolve; });
    vi.spyOn(webcrypto.subtle, "verify").mockImplementation(async (...asked) => {
      await begun;
      return verify(...asked);
    });
    const token = fresh("user_1");
    const sent = Array.from({ length: 150 }, () => send("/read", token));
    // Every one of them is here, and none has been counted yet.
    await until(() => arrived === sent.length, "all of them have arrived");
    begin();
    const answers = await Promise.all(sent);
    expect([200, 429].map((status) => answers.filter((answer) => answer.status === status).length)).toEqual([GLOBAL_MAX, 50]);
  });

  it("looks at no token that comes with a health probe, which is never counted", async () => {
    const checks = vi.spyOn(webcrypto.subtle, "verify");
    for (let index = 0; index < GLOBAL_MAX + 1; index += 1) expect((await send("/health", altered("user_1"))).status).toBe(200);
    expect(checks).not.toHaveBeenCalled();
  });
});

describe("the live lines of an address", () => {
  const LINES = ["/ws/diary", `/ws/configurations/${randomUUID()}`] as const;
  let server: FastifyInstance;
  /** How often the database was asked for anything. */
  let lookedUp: number;

  beforeEach(async () => {
    // The sweep of waiting requests starts with the Diary's line; it has its own cases.
    vi.spyOn(EscalationScheduler.prototype, "start").mockImplementation(() => undefined);
    lookedUp = 0;
    const none = (): never => {
      lookedUp += 1;
      throw new Error("TEST ONLY: no database");
    };
    const db = Object.assign({} as Database, { select: none, transaction: none });
    server = Fastify({ trustProxy: true });
    const limits = await registerRateLimits(server);
    await server.register(websocket);
    await registerLayoutSocket(server, db, { limits });
    await registerDiaryLive(server, db, { limits });
    server.get("/read", () => ({ data: "read" }));
    await server.ready();
  });

  afterEach(async () => { await server.close(); });

  /** Opens a line, signs in and waits until the server closes it: with the code it was told. */
  async function signIn(path: string, token: string, from = OFFICE): Promise<unknown> {
    const line = await server.injectWS(path, { socket: { remoteAddress: "127.0.0.1" } as Socket, headers: { "x-forwarded-for": from } });
    let code: unknown;
    line.on("message", (raw: Buffer) => { code = (JSON.parse(raw.toString("utf-8")) as Record<string, unknown>)["code"]; });
    const closed = new Promise<void>((resolve) => { line.once("close", () => { resolve(); }); });
    line.send(JSON.stringify({ type: "auth", token }));
    await closed;
    return code;
  }

  it("have a hundred sign-ins a minute judged, and the next refused before anybody is asked, but every one of the team's", async () => {
    provider.person("user_stranger");
    for (let index = 0; index < LINE_SIGN_INS_A_MINUTE; index += 1) {
      expect(await signIn(LINES[index % 2] ?? "", fresh("user_stranger"))).not.toBe("RATE_LIMITED");
    }
    const [asked, before] = [provider.asked.length, lookedUp];
    expect(before).toBeGreaterThan(0);
    for (const line of LINES) {
      expect(await signIn(line, fresh("user_stranger"))).toBe("RATE_LIMITED");
      expect(await signIn(line, altered("user_1"))).toBe("RATE_LIMITED");
      expect(await signIn(line, "a.b.c")).toBe("RATE_LIMITED");
    }
    expect([provider.asked.length, lookedUp]).toEqual([asked, before]);

    expect(await signIn(LINES[0], fresh("user_stranger"), ELSEWHERE)).not.toBe("RATE_LIMITED");
    for (let index = 0; index < LINE_SIGN_INS_A_MINUTE + 1; index += 1) {
      const judged = lookedUp;
      expect(await signIn(LINES[index % 2] ?? "", fresh("user_1"))).not.toBe("RATE_LIMITED");
      expect(lookedUp).toBeGreaterThan(judged);
    }
  }, 30_000);

  it("open on one number of their own, which their address's requests neither use nor feel", async () => {
    const ask = async (url: string): Promise<Answer> => {
      const { statusCode, headers } = await server.inject({ method: "GET", url, headers: { "x-forwarded-for": OFFICE } });
      return { status: statusCode, limit: headers["x-ratelimit-limit"], left: Number(headers["x-ratelimit-remaining"]) };
    };
    for (let index = 0; index < LIVE_LINES_A_MINUTE; index += 1) {
      // Asked for without opening a line there is nothing at either address, and it counts all the same.
      expect(await ask(LINES[index % 2] ?? "")).toEqual({ status: 404, limit: String(LIVE_LINES_A_MINUTE), left: LIVE_LINES_A_MINUTE - 1 - index });
    }
    for (const line of LINES) expect((await ask(line)).status).toBe(429);
    expect(await ask("/read")).toEqual({ status: 200, limit: String(GLOBAL_MAX), left: GLOBAL_MAX - 1 });
  });
});

describe("every route's own number", () => {
  // Every route that sets a limit of its own, then four that share the ordinary one, then the two lines.
  const ROUTES = [
    ["POST", "/configurations/not-a-plan/actions", 100],
    ["GET", "/assets/runtime-profiles/none/members/0/none", 24],
    ["GET", "/configurations/not-a-plan", 180],
    ["POST", "/configurations/not-a-plan/objects/batch", 120],
    ["POST", "/decisions/booking-time-moves", 30],
    ["POST", "/event-architect/brief-drafts", 12],
    ["POST", "/plans", 60],
    ["PUT", "/plans/not-a-plan/document", 60],
    ["GET", "/plans/ABC234", 30],
    ["GET", "/hallkeeper/venues/not-a-venue/days/2026-12-24/sheet", 7],
    ["GET", "/layouts/resolve", 30],
    ["POST", "/proposal-share/none/contract/sign", 20],
    ["POST", "/proposal-share/none/deposit/checkout", 20],
    ["POST", "/proposal-share/none/engagement", 30],
    ["POST", "/proposal-share/none/comment", 60],
    ["POST", "/proposal-share/none/approve", 30],
    ["POST", "/public/configurations", 60],
    ["POST", "/public/configurations/not-a-plan/objects/batch", 60],
    ["POST", "/public/configurations/not-a-plan/thumbnail", 20],
    ["GET", "/public/configurations/not-a-plan/plan.pdf", 30],
    ["POST", "/public/configurations/not-a-plan/view-tokens", 10],
    ["GET", "/public/configurations/not-a-plan/view-tokens", 120],
    ["POST", "/public/configurations/not-a-plan/view-tokens/none/revoke", 30],
    ["GET", "/public/plan-views/not-a-link", 120],
    ["GET", "/public/plan-views/not-a-link/plan.pdf", 30],
    ["POST", "/public/enquiries", 100, "the address"],
    ["POST", "/public/web-vitals", 60, "the address"],
    ["POST", "/public/quiz-runs", 300],
    ["GET", "/public/sheet-check", 30],
    ["POST", "/mcp", 120],
    ["POST", "/supplier-share/none/acknowledge", 20],
    ["POST", "/venues/not-a-venue/team/invitations", 30],
    ["POST", "/webhooks/stripe", 600],
    ["POST", "/bookings", GLOBAL_MAX],
    ["GET", "/venues", GLOBAL_MAX],
    ["GET", "/plans/11111111-1111-4111-8111-111111111111", GLOBAL_MAX],
    ["GET", "/no-such-path", GLOBAL_MAX],
    ["GET", "/ws/diary", LIVE_LINES_A_MINUTE, "the address"],
    ["GET", "/ws/configurations/11111111-1111-4111-8111-111111111111", LIVE_LINES_A_MINUTE, "the address"],
  ] as const;

  it("stays as it is for everybody, and is counted by person for the team alone", async () => {
    // There is no database here, so most of them fail once they have been counted.
    const server = await buildServer();
    try {
      for (const [index, [method, url, max, counted]] of ROUTES.entries()) {
        const ask = async (token?: string): Promise<unknown[]> => {
          const { headers } = await server.inject({
            method, url, headers: { "x-forwarded-for": `198.18.0.${String(index)}`, ...(token === undefined ? {} : bearer(token)) },
            ...(method === "GET" ? {} : { payload: {} }),
          });
          return [headers["x-ratelimit-limit"], Number(headers["x-ratelimit-remaining"])];
        };
        const colleague = `user_${String(index)}`;
        const own = await ask(fresh(colleague));
        const others = [await ask(), await ask(altered(colleague)), await ask(fresh("user_stranger"))];
        const taken = counted === "the address" ? 1 : 0;
        expect([own, ...others], `${method} ${url}`).toEqual(
          [max - 1, max - 1 - taken, max - 2 - taken, max - 3 - taken].map((left) => [String(max), left]));
      }
    } finally {
      await server.close();
    }
  }, 60_000);
});
