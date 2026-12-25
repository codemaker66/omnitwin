import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import type { Database } from "../db/client.js";
import { authenticate } from "../middleware/auth.js";
import { clearClerkEmailCache } from "../middleware/clerk-email.js";
import { clearSigningKeys } from "../middleware/clerk-keys.js";
import { optionalSignIn } from "../middleware/optional-sign-in.js";
import { PROVIDER_WAIT_MS } from "../middleware/sign-in-provider.js";
import { resolveWsUser } from "../ws/layout-socket.js";
import { standInProvider, until, type StandInProvider } from "./helpers/sign-in-provider-stand-in.js";

// ---------------------------------------------------------------------------
// What a request is told when the sign-in provider cannot be asked who sent
// it. It is refused, as before; but it is not told that the sign-in is invalid
// or that an email address is missing, which nobody knows. The provider is a
// stand-in; the way through authenticate(), optionalSignIn() and the live line
// is the real one, and none of these requests gets as far as the database.
// ---------------------------------------------------------------------------

const UNAVAILABLE = {
  error: "The sign-in service is slow or not answering, so we could not check who is asking. Try again in a moment.",
  code: "SIGN_IN_UNAVAILABLE",
};
const NO_DATABASE = {} as Database;

let provider: StandInProvider;
let server: FastifyInstance;
const asks = (path: string, token = provider.token("user_a")): Promise<{ statusCode: number; json: () => unknown }> =>
  server.inject({ method: "GET", url: path, headers: { authorization: `Bearer ${token}` } });

beforeEach(async () => {
  vi.stubEnv("CLERK_SECRET_KEY", "sk_test_stand_in");
  vi.stubEnv("CLERK_JWT_KEY", "");
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  clearSigningKeys();
  clearClerkEmailCache();
  provider = standInProvider();
  server = Fastify();
  server.get("/signed-in", { preHandler: [authenticate] }, () => ({ ok: true }));
  server.get("/anybody", async (request, reply) => {
    const signIn = await optionalSignIn(request);
    return signIn.kind === "refused" ? reply.status(signIn.refusal.status).send(signIn.refusal.body) : { kind: signIn.kind };
  });
  await server.ready();
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
});

afterEach(async () => {
  vi.useRealTimers();
  await server.close();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("a request whose sender cannot be checked", () => {
  it("is refused with 503 and the cause when the provider refuses its keys", async () => {
    provider.mood = { refuses: 429 };
    for (const path of ["/signed-in", "/anybody"]) {
      const answer = await asks(path);
      expect(answer.statusCode).toBe(503);
      expect(answer.json()).toEqual(UNAVAILABLE);
    }
    expect(await resolveWsUser(NO_DATABASE, provider.token("user_a"), false)).toBeNull();
  });

  it("is refused so when the keys are known but the person cannot be asked for", async () => {
    // The provider names nobody of that id: judged, and refused as before.
    expect((await asks("/signed-in", provider.token("user_unknown"))).statusCode).toBe(403);
    provider.mood = { refuses: 429 };
    const answer = await asks("/signed-in");
    expect(answer.statusCode).toBe(503);
    expect(answer.json()).toEqual(UNAVAILABLE);
    expect(await resolveWsUser(NO_DATABASE, provider.token("user_a"), false)).toBeNull();
  });

  it("is answered after five seconds when the provider is silent, and so is everybody who waits with it", async () => {
    provider.mood = "silent";
    const waiting = Promise.all([asks("/signed-in"), asks("/signed-in"), asks("/anybody", provider.token("user_b"))]);
    await until(() => provider.asked.length > 0, "the provider is asked");
    await vi.advanceTimersByTimeAsync(PROVIDER_WAIT_MS);
    expect((await waiting).map((answer) => answer.statusCode)).toEqual([503, 503, 503]);
    // One question for all three, and put again after five seconds.
    expect(provider.asked).toEqual(["keys", "keys"]);
  });

  it("is still told that its sign-in is invalid when it is, and the provider still answers", async () => {
    const other = await asks("/signed-in", provider.token("user_a", { key: "key_not_published" }));
    expect(other.statusCode).toBe(401);
    expect(other.json()).toEqual({ error: "Invalid or expired token", code: "UNAUTHORIZED" });
    const now = Math.floor(Date.now() / 1000);
    expect((await asks("/signed-in", provider.token("user_a", { claims: { iat: now - 120, nbf: now - 120, exp: now - 60 } }))).statusCode).toBe(401);
  });

  it("names nobody in the log", async () => {
    await asks("/signed-in", provider.token("user_unknown"));
    provider.mood = { refuses: 429 };
    await asks("/signed-in");
    const lines = vi.mocked(console.error).mock.calls.map((line) => line.join(" "));
    expect(lines).toEqual(["[clerk-email] Backend-API fallback unavailable: status 429"]);
  });
});
