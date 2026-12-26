import { randomUUID, webcrypto } from "node:crypto";
import { request as httpRequest } from "node:http";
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
// ---------------------------------------------------------------------------

process.env["DATABASE_URL"] = "postgresql://mock:mock@127.0.0.1:1/mock";
process.env["JWT_SECRET"] = "test-jwt-secret-that-is-at-least-32-characters-long";

const { clearClerkEmailCache, peopleHeld, resolveVerifiedClerkEmailWithFallback } = await import("../middleware/clerk-email.js");
const { clearSigningKeys, heldSigningKey } = await import("../middleware/clerk-keys.js");
const { startSignInReady } = await import("../middleware/sign-in-ready.js");
const { CHECKS_AT_ONCE, createRateLimitIdentity, DEAR_READS, FAILED_CHECKS_A_MINUTE, NEW_TOKENS_A_MINUTE } = await import("../middleware/rate-limit-identity.js");
const { LIVE_LINES_A_MINUTE, registerRateLimits, REQUESTS_A_MINUTE, TEAM_READS_A_MINUTE } = await import("../middleware/rate-limits.js");
const { registerLayoutSocket } = await import("../ws/layout-socket.js");
const { registerDiaryLive } = await import("../ws/diary-live.js");
const { buildServer } = await import("../index.js");

const OFFICE = "203.0.113.1";
const ELSEWHERE = "198.51.100.1";

/** Our own id and the provider's are never the same. */
const TEAM = Array.from({ length: 50 }, (_, index) => ({ id: `our-${String(index)}`, clerkId: `user_${String(index)}` }));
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

interface Read {
  readonly ip: string;
  readonly method: string;
  readonly routeOptions: { readonly url: string };
  readonly headers: { readonly authorization: string };
}
const reads = (token: string, ip = OFFICE): Read => ({ ip, method: "GET", routeOptions: { url: "/read" }, headers: bearer(token) });

/** Holds every check of a signature back until `release`. */
function heldChecks(): { readonly begun: () => number; readonly release: () => void } {
  const verify = webcrypto.subtle.verify.bind(webcrypto.subtle);
  let release!: () => void;
  const released = new Promise<void>((resolve) => { release = resolve; });
  const checks = vi.spyOn(webcrypto.subtle, "verify").mockImplementation(async (...asked) => {
    await released;
    return verify(...asked);
  });
  return { begun: () => checks.mock.calls.length, release };
}

describe("whom a request is counted for", () => {
  it("is the person themselves, for somebody on the team, from the first request on and on the same count once they are let in", async () => {
    const identity = createRateLimitIdentity();
    const first = fresh("user_1");
    for (let time = 0; time < 2; time += 1) {
      expect(await identity.keyFor(reads(first))).toBe("team:our-1");
      expect(await identity.keyFor({ ...reads(first), method: "HEAD" })).toBe("team:our-1");
      expect(await identity.keyForLineSignIn(OFFICE, first)).toBe("team:our-1");
      // What they change is counted apart from it, on the count that everybody has, and so is what makes the server work hard.
      for (const method of ["POST", "PUT", "PATCH", "DELETE"]) expect(await identity.keyFor({ ...reads(first), method })).toBe("user:our-1");
      for (const url of DEAR_READS) for (const method of ["GET", "HEAD"]) {
        expect(await identity.keyFor({ ...reads(first), method, routeOptions: { url } })).toBe("user:our-1");
      }
      identity.learn({ headers: bearer(first), user: accepted("our-1") });
    }
    // One person on two addresses is one; two on one address are two.
    expect(await identity.keyFor(reads(fresh("user_1"), ELSEWHERE))).toBe("team:our-1");
    expect(await identity.keyFor(reads(fresh("user_2")))).toBe("team:our-2");
    expect(await identity.keyForLineSignIn(OFFICE, fresh("user_2"))).toBe("team:our-2");
    expect(provider.asked).toEqual([]);
  });

  it("is the person themselves too where the key is given in the settings, and none is held", async () => {
    const keys = sessionKeys();
    vi.stubEnv("CLERK_JWT_KEY", keys.publicPem);
    clearSigningKeys();
    const identity = createRateLimitIdentity();
    const signedWith = (privatePem: string): string => sessionToken(privatePem, currentClaims({ sub: "user_1" }));
    expect(await identity.keyFor(reads(signedWith(sessionKeys().privatePem)))).toBe(`ip:${OFFICE}`);
    expect(await identity.keyFor(reads(signedWith(keys.privatePem)))).toBe("team:our-1");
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
    ["one far longer than any real one", () => fresh("user_1", { more: "x".repeat(8_192) })],
    ["words that are no token", () => "a.b.c"],
    ["one word", () => "word"],
  ])("is the address, with nobody asked, for the token of %s", async (_whose, token) => {
    const identity = createRateLimitIdentity();
    const sent = token();
    for (let time = 0; time < 2; time += 1) {
      expect(await identity.keyFor(reads(sent))).toBe(`ip:${OFFICE}`);
      expect(await identity.keyForLineSignIn(OFFICE, sent)).toBe(`ip:${OFFICE}`);
    }
    expect(provider.asked).toEqual([]);
  });

  it("is the address for a client whose sign-in has just been judged and is held, and for their lines also afterwards", async () => {
    provider.person("user_client");
    await resolveVerifiedClerkEmailWithFallback({ sub: "user_client" }, "user_client");
    expect(peopleHeld()).toContain("user_client");
    const identity = createRateLimitIdentity();
    const token = fresh("user_client");
    expect(await identity.keyFor(reads(token))).toBe(`ip:${OFFICE}`);
    identity.learn({ headers: bearer(token), user: accepted("our-client") });
    expect(await identity.keyFor(reads(token))).toBe("user:our-client");
    expect(await identity.keyForLineSignIn(OFFICE, token)).toBe(`ip:${OFFICE}`);
  });

  it("is as it was before there was a team while the provider's keys or the team are not held, with nobody asked", async () => {
    const identity = createRateLimitIdentity();
    const known = fresh("user_1");
    expect(await identity.keyFor(reads(known))).toBe("team:our-1");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 5 * 60_000);
    expect(await identity.keyFor(reads(fresh("user_1")))).toBe(`ip:${OFFICE}`);
    expect(await identity.keyFor(reads(known))).toBe("user:our-1");
    vi.useRealTimers();
    expect(await identity.keyFor(reads(fresh("user_1")))).toBe("team:our-1");
    stop();
    expect(await identity.keyFor(reads(fresh("user_1")))).toBe(`ip:${OFFICE}`);
    expect(await identity.keyFor(reads(known))).toBe("user:our-1");
    expect(provider.asked).toEqual([]);
  });
});

describe("the check in front of the limit", () => {
  it("is held to the numbers that the notes give", () => {
    expect([FAILED_CHECKS_A_MINUTE, CHECKS_AT_ONCE, NEW_TOKENS_A_MINUTE]).toEqual([5, 4, 300]);
    expect([REQUESTS_A_MINUTE, TEAM_READS_A_MINUTE, LIVE_LINES_A_MINUTE]).toEqual([100, 300, 300]);
  });

  it("ends for an address in a minute in which a few have failed, however many forged tokens come at once", async () => {
    let ahead = 0;
    const identity = createRateLimitIdentity(() => Date.now() + ahead);
    const known = fresh("user_2");
    expect(await identity.keyFor(reads(known))).toBe("team:our-2");
    const checks = vi.spyOn(webcrypto.subtle, "verify");
    const forged = Array.from({ length: 1_000 }, () => altered("user_1"));
    expect(new Set(await Promise.all(forged.map((token) => identity.keyFor(reads(token)))))).toEqual(new Set([`ip:${OFFICE}`]));
    expect(checks).toHaveBeenCalledTimes(FAILED_CHECKS_A_MINUTE + CHECKS_AT_ONCE - 1);

    // Until the minute is over a new token counts for the address, as before there was a check; one known to stand
    // does not, and nobody elsewhere feels it.
    expect(await identity.keyFor(reads(fresh("user_2")))).toBe(`ip:${OFFICE}`);
    expect(await identity.keyFor(reads(known))).toBe("team:our-2");
    expect(await identity.keyFor(reads(fresh("user_2"), ELSEWHERE))).toBe("team:our-2");
    ahead = 60_000;
    expect(await identity.keyFor(reads(fresh("user_2")))).toBe("team:our-2");
  });

  it("takes nothing from the colleague whom made-up tokens name, from however many addresses they come", async () => {
    const identity = createRateLimitIdentity();
    const checks = vi.spyOn(webcrypto.subtle, "verify");
    // More of them are checked than a person may have new ones in a minute.
    const addresses = NEW_TOKENS_A_MINUTE / FAILED_CHECKS_A_MINUTE + 1;
    for (let index = 0; index < addresses * FAILED_CHECKS_A_MINUTE; index += 1) {
      const from = `198.18.1.${String(index % addresses)}`;
      expect(await identity.keyFor(reads(altered("user_1"), from))).toBe(`ip:${from}`);
    }
    expect(checks).toHaveBeenCalledTimes(addresses * FAILED_CHECKS_A_MINUTE);
    expect(await identity.keyFor(reads(fresh("user_1")))).toBe("team:our-1");
  });

  it("is made only for a token that names a colleague and a key that is held", async () => {
    const identity = createRateLimitIdentity();
    const checks = vi.spyOn(webcrypto.subtle, "verify");
    const cheap = [
      () => fresh("user_stranger"), () => fresh("user_1", { exp: inSeconds(-1) }),
      () => provider.token("user_1", { key: "key_of_another" }), () => "a.b.c",
    ];
    for (let index = 0; index < 10 * FAILED_CHECKS_A_MINUTE; index += 1) await identity.keyFor(reads(cheap[index % cheap.length]?.() ?? ""));
    expect(checks).not.toHaveBeenCalled();
    // So none of that takes the address's colleagues anything.
    expect(await identity.keyFor(reads(fresh("user_1")))).toBe("team:our-1");
  });

  it("is made for a few of an address at the same moment, and in the end for every one of fifty computers", async () => {
    const identity = createRateLimitIdentity();
    const { begun, release } = heldChecks();
    const all = (count: number, from: string): Promise<string[]> =>
      Promise.all(Array.from({ length: count }, (_, index) => identity.keyFor(reads(fresh(`user_${String(index % TEAM.length)}`), from))));
    const office = all(250, OFFICE);
    await until(() => begun() >= CHECKS_AT_ONCE, "the first are under way");
    await new Promise((resolve) => { setTimeout(resolve, 100); });
    expect(begun()).toBe(CHECKS_AT_ONCE);
    // Another address has turns of its own.
    const elsewhere = all(1, ELSEWHERE);
    await until(() => begun() === CHECKS_AT_ONCE + 1, "somebody elsewhere waits for none of them");
    release();
    expect(await office).toEqual(Array.from({ length: 250 }, (_, index) => `team:our-${String(index % TEAM.length)}`));
    expect(await elsewhere).toEqual(["team:our-0"]);
    expect(begun()).toBe(251);
  });

  it("is made once for a token that has come out well, and for a page's first requests that come together a few times", async () => {
    const identity = createRateLimitIdentity();
    const checks = vi.spyOn(webcrypto.subtle, "verify");
    const token = fresh("user_1");
    expect(new Set(await Promise.all(Array.from({ length: 12 }, () => identity.keyFor(reads(token)))))).toEqual(new Set(["team:our-1"]));
    expect(checks).toHaveBeenCalledTimes(CHECKS_AT_ONCE);
    await identity.keyFor(reads(token));
    await identity.keyForLineSignIn(OFFICE, token);
    expect(checks).toHaveBeenCalledTimes(CHECKS_AT_ONCE);
  });

  it("is made for so many new tokens of one person in a minute and no more", async () => {
    let ahead = 0;
    const identity = createRateLimitIdentity(() => Date.now() + ahead);
    for (let index = 0; index < NEW_TOKENS_A_MINUTE; index += 1) {
      // Two requests that come together have it checked twice. It is one new token.
      const both = reads(fresh("user_1"), index % 2 === 0 ? OFFICE : ELSEWHERE);
      expect(await Promise.all([identity.keyFor(both), identity.keyFor(both)])).toEqual(["team:our-1", "team:our-1"]);
    }
    const checks = vi.spyOn(webcrypto.subtle, "verify");
    expect(await identity.keyFor(reads(fresh("user_1")))).toBe(`ip:${OFFICE}`);
    expect(checks).not.toHaveBeenCalled();
    expect(await identity.keyFor(reads(fresh("user_2")))).toBe("team:our-2");
    ahead = 60_000;
    expect(await identity.keyFor(reads(fresh("user_1")))).toBe("team:our-1");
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
    server.post("/change", () => ({ data: "changed" }));
    server.get("/health", () => ({ status: "ok" }));
    await server.listen({ port: 0, host: "127.0.0.1" });
    const address = server.server.address();
    if (address === null || typeof address === "string") throw new Error("no port");
    ({ port } = address);
  });

  afterEach(async () => { await server.close(); });

  /** One request on a connection of its own. */
  const send = (path: string, token?: string, method = "GET"): Promise<Answer> => new Promise((resolve, reject) => {
    const headers = { "x-forwarded-for": OFFICE, ...(token === undefined ? {} : bearer(token)) };
    httpRequest({ host: "127.0.0.1", port, path, method, headers, agent: false }, (answer) => {
      answer.resume();
      answer.once("end", () => {
        resolve({ status: answer.statusCode ?? 0, limit: answer.headers["x-ratelimit-limit"], left: Number(answer.headers["x-ratelimit-remaining"]) });
      });
    }).once("error", reject).end();
  });
  /** Lets that many wait in the limiter until every one of them is there, and tells how many were answered and how many refused. */
  async function atOnce(count: number, one: (index: number) => Promise<Answer>): Promise<number[]> {
    const { release } = heldChecks();
    const all: Promise<Answer>[] = [];
    // Fifty connections at a time: some systems refuse more in one moment.
    while (all.length < count) {
      all.push(...Array.from({ length: Math.min(50, count - all.length) }, (_, index) => one(all.length + index)));
      await until(() => arrived === all.length, "all of them have arrived");
    }
    release();
    const answers = await Promise.all(all);
    return [200, 429].map((status) => answers.filter((answer) => answer.status === status).length);
  }

  it("answers an office of twenty that comes back all at once, and leaves the address's own count to its guests", async () => {
    const tokens = Array.from({ length: 20 }, (_, index) => fresh(`user_${String(index)}`));
    expect(await atOnce(280, (index) => send("/read", tokens[index % 20]))).toEqual([280, 0]);
    expect(await send("/read")).toEqual({ status: 200, limit: String(REQUESTS_A_MINUTE), left: REQUESTS_A_MINUTE - 1 });
  });

  it.each([
    ["somebody on the team, whose token it has never seen, three hundred reads", "GET", "/read", TEAM_READS_A_MINUTE, () => fresh("user_1")],
    ["somebody on the team a hundred changes", "POST", "/change", REQUESTS_A_MINUTE, () => fresh("user_1")],
    ["an address a hundred requests", "GET", "/read", REQUESTS_A_MINUTE, () => fresh("user_stranger")],
  ])("gives %s a minute, not one more and not one less, all at once", async (_whom, method, path, most, token) => {
    const sent = token();
    expect(await atOnce(most + 50, () => send(path, sent, method))).toEqual([most, 50]);
  });

  it("counts what a colleague changes apart from what they read", async () => {
    const token = fresh("user_1");
    expect(await send("/read", token)).toEqual({ status: 200, limit: String(TEAM_READS_A_MINUTE), left: TEAM_READS_A_MINUTE - 1 });
    expect(await send("/change", token, "POST")).toEqual({ status: 200, limit: String(REQUESTS_A_MINUTE), left: REQUESTS_A_MINUTE - 1 });
    expect((await send("/read", token)).left).toBe(TEAM_READS_A_MINUTE - 2);
  });

  it("looks at no token that comes with a health probe, which is never counted", async () => {
    const checks = vi.spyOn(webcrypto.subtle, "verify");
    for (let index = 0; index < REQUESTS_A_MINUTE + 1; index += 1) expect((await send("/health", altered("user_1"))).status).toBe(200);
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
    server.post("/change", () => ({ data: "changed" }));
    await server.ready();
    provider.person("user_stranger");
  });

  afterEach(async () => { await server.close(); });

  const ask = async (url: string, token?: string, method: "GET" | "POST" = "GET"): Promise<Answer> => {
    const headers = { "x-forwarded-for": OFFICE, ...(token === undefined ? {} : bearer(token)) };
    const answer = await server.inject({ method, url, headers });
    return { status: answer.statusCode, limit: answer.headers["x-ratelimit-limit"], left: Number(answer.headers["x-ratelimit-remaining"]) };
  };

  /** Opens a line, signs in there, waits until the server closes it and says the code it was told. */
  async function signIn(path: string, token: string, from = OFFICE): Promise<unknown> {
    const line = await server.injectWS(path, { socket: { remoteAddress: "127.0.0.1" } as Socket, headers: { "x-forwarded-for": from } });
    let code: unknown;
    line.on("message", (raw: Buffer) => { code = (JSON.parse(raw.toString("utf-8")) as Record<string, unknown>)["code"]; });
    const closed = new Promise<void>((resolve) => { line.once("close", () => { resolve(); }); });
    line.send(JSON.stringify({ type: "auth", token }));
    await closed;
    return code;
  }

  it("draw on its one hundred with their sign-ins, together with its requests, whoever is not on the team", async () => {
    for (let used = 0; used < REQUESTS_A_MINUTE; used += 2) {
      expect(await signIn(LINES[(used / 2) % 2] ?? "", fresh("user_stranger"))).not.toBe("RATE_LIMITED");
      expect((await ask("/read")).left).toBe(REQUESTS_A_MINUTE - used - 2);
    }
    expect(lookedUp).toBeGreaterThan(0);

    const [asked, before] = [provider.asked.length, lookedUp];
    expect((await ask("/read")).status).toBe(429);
    for (const line of LINES) {
      for (const token of [fresh("user_stranger"), altered("user_1"), "a.b.c"]) expect(await signIn(line, token)).toBe("RATE_LIMITED");
    }
    expect([provider.asked.length, lookedUp]).toEqual([asked, before]);
    // Nobody elsewhere feels it.
    expect(await signIn(LINES[0], fresh("user_stranger"), ELSEWHERE)).not.toBe("RATE_LIMITED");
  }, 30_000);

  it("open and sign in for a colleague also when the guests on the same address have used up its hundred", async () => {
    for (let index = 0; index < REQUESTS_A_MINUTE; index += 1) expect((await ask("/read")).status).toBe(200);
    expect((await ask("/read")).status).toBe(429);
    for (const line of LINES) {
      const judged = lookedUp;
      expect(await signIn(line, fresh("user_1"))).not.toBe("RATE_LIMITED");
      expect(lookedUp).toBeGreaterThan(judged);
    }
    expect((await ask("/read", fresh("user_1"))).left).toBe(TEAM_READS_A_MINUTE - 1 - LINES.length);
  });

  it("draw on a colleague's own three hundred with that colleague's sign-ins, together with what they read, and leave the address its hundred", async () => {
    const lines = 40;
    for (let index = 0; index < lines; index += 1) {
      const judged = lookedUp;
      expect(await signIn(LINES[index % 2] ?? "", fresh("user_1"))).not.toBe("RATE_LIMITED");
      expect(lookedUp).toBeGreaterThan(judged);
    }
    const token = fresh("user_1");
    for (let index = lines; index < TEAM_READS_A_MINUTE; index += 1) expect((await ask("/read", token)).left).toBe(TEAM_READS_A_MINUTE - 1 - index);

    const before = lookedUp;
    expect((await ask("/read", token)).status).toBe(429);
    for (const line of LINES) expect(await signIn(line, fresh("user_1"))).toBe("RATE_LIMITED");
    expect(lookedUp).toBe(before);
    expect((await ask("/change", token, "POST")).left).toBe(REQUESTS_A_MINUTE - 1);
    expect(await signIn(LINES[0], fresh("user_2"))).not.toBe("RATE_LIMITED");
    expect((await ask("/read")).left).toBe(REQUESTS_A_MINUTE - 1);
  }, 30_000);

  it("open on one number of their own, which their address's requests do not feel", async () => {
    for (let index = 0; index < LIVE_LINES_A_MINUTE; index += 1) {
      // Asked for without opening a line there is nothing at either address, and it counts all the same.
      expect(await ask(LINES[index % 2] ?? "")).toEqual({ status: 404, limit: String(LIVE_LINES_A_MINUTE), left: LIVE_LINES_A_MINUTE - 1 - index });
    }
    for (const line of LINES) expect((await ask(line)).status).toBe(429);
    expect(await ask("/read")).toEqual({ status: 200, limit: String(REQUESTS_A_MINUTE), left: REQUESTS_A_MINUTE - 1 });
  });
});

describe("every route's own number", () => {
  // Every route that sets a limit of its own, the dear reads, four more that share the ordinary one, and the two lines.
  const ROUTES = [
    ["POST", "/configurations/not-a-plan/actions", 100],
    ["GET", "/assets/runtime-profiles/none/members/0/none", 24],
    ["GET", "/configurations/not-a-plan", 180],
    ["POST", "/configurations/not-a-plan/objects/batch", 120],
    ["POST", "/decisions/booking-time-moves", 30],
    ["POST", "/event-architect/brief-drafts", 12],
    ["POST", "/plans", 60],
    ["PUT", "/plans/not-a-plan/document", 60],
    ["GET", "/plans/abc234", 30],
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
    ["GET", "/mcp", 120],
    ["POST", "/mcp", 120],
    ["DELETE", "/mcp", 120],
    ["POST", "/supplier-share/none/acknowledge", 20],
    ["POST", "/venues/not-a-venue/team/invitations", 30],
    ["POST", "/webhooks/stripe", 600],
    ["GET", "/hallkeeper/not-a-plan/sheet", REQUESTS_A_MINUTE, "a dear read"],
    ["GET", "/assets/runtime-assets/none", REQUESTS_A_MINUTE, "a dear read"],
    ["GET", "/assets/runtime-assets/none/none", REQUESTS_A_MINUTE, "a dear read"],
    ["GET", "/admin/assets/runtime-package-previews/none/assets/none/none", REQUESTS_A_MINUTE, "a dear read"],
    ["GET", "/admin/reconstruction-foundry/releases/none/visual-evidence", REQUESTS_A_MINUTE, "a dear read"],
    ["GET", "/admin/reconstruction-foundry/derivative-rights/evidence-artifacts/none/content", REQUESTS_A_MINUTE, "a dear read"],
    ["POST", "/bookings", REQUESTS_A_MINUTE],
    ["GET", "/venues", REQUESTS_A_MINUTE, "the team's reads"],
    ["GET", "/plans/11111111-1111-4111-8111-111111111111", REQUESTS_A_MINUTE, "the team's reads"],
    ["GET", "/no-such-path", REQUESTS_A_MINUTE, "the team's reads"],
    ["GET", "/ws/diary", LIVE_LINES_A_MINUTE, "the address"],
    ["GET", "/ws/configurations/11111111-1111-4111-8111-111111111111", LIVE_LINES_A_MINUTE, "the address"],
  ] as const;

  it("stays as it is for everybody, but for what the team reads where there is none, and is counted by person for the team alone", async () => {
    expect(ROUTES.filter(([, , , counted]) => counted === "a dear read")).toHaveLength(DEAR_READS.size);
    // There is no database here, so most of them fail once they have been counted.
    const server = await buildServer();
    try {
      for (const [index, [method, url, max, counted]] of ROUTES.entries()) {
        const ask = async (token?: string): Promise<unknown[]> => {
          const { headers } = await server.inject({
            method, url, headers: { "x-forwarded-for": `198.18.0.${String(index)}`, ...(token === undefined ? {} : bearer(token)) },
            ...(method === "GET" ? {} : { payload: {} }),
          });
          const limit: unknown = headers["x-ratelimit-limit"];
          return [limit, Number(headers["x-ratelimit-remaining"])];
        };
        const colleague = `user_${String(index)}`;
        const own = await ask(fresh(colleague));
        const others = [await ask(), await ask(altered(colleague)), await ask(fresh("user_stranger"))];
        const most = counted === "the team's reads" ? TEAM_READS_A_MINUTE : max;
        const taken = counted === "the address" ? 1 : 0;
        expect([own, ...others], `${method} ${url}`).toEqual(
          [[String(most), most - 1], ...[1, 2, 3].map((one) => [String(max), max - one - taken])]);
      }
    } finally {
      await server.close();
    }
  }, 60_000);
});
