import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Fastify, { type FastifyInstance, type LightMyRequestResponse } from "fastify";
import { authenticate } from "../middleware/auth.js";
import { clearClerkEmailCache } from "../middleware/clerk-email.js";
import { clearSigningKeys } from "../middleware/clerk-keys.js";
import { NEW_PASS_READS_A_MINUTE, registerRateLimits } from "../middleware/rate-limits.js";
import { standInProvider, type StandInProvider } from "./helpers/sign-in-provider-stand-in.js";

// ---------------------------------------------------------------------------
// What the limiter makes of a minute in which the sign-in provider is away.
// Its token was not refused, so an office must find its allowance for new
// tokens as it was when the provider is back. The check is the real one.
// ---------------------------------------------------------------------------

const OFFICE = "203.0.113.40";

let provider: StandInProvider;
let server: FastifyInstance;
let arrived = 0;
const read = (token: string): Promise<LightMyRequestResponse> =>
  server.inject({ method: "GET", url: "/read", headers: { "x-forwarded-for": OFFICE, authorization: `Bearer ${token}` } });
/** The allowance that the office's next new token is counted on. */
const allowance = async (): Promise<number> => Number((await read("one-more")).headers["x-ratelimit-limit"]);

beforeEach(async () => {
  vi.stubEnv("CLERK_SECRET_KEY", "sk_test_stand_in");
  vi.stubEnv("CLERK_JWT_KEY", "");
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  clearSigningKeys();
  clearClerkEmailCache();
  provider = standInProvider();
  server = Fastify({ trustProxy: true });
  await registerRateLimits(server);
  arrived = 0;
  server.addHook("preHandler", (_request, _reply, done) => { arrived += 1; done(); });
  server.get("/read", { preHandler: [authenticate] }, () => ({ data: "read" }));
});

afterEach(async () => {
  await server.close();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("an office's new tokens while the sign-in provider is away", () => {
  it.each([
    ["its keys cannot be read", false],
    ["the person cannot be asked for", true],
  ])("are answered 503 and lose the office nothing when %s", async (_what, keysKnown) => {
    // Somebody the provider does not know: judged, with its keys, and refused once.
    if (keysKnown) expect((await read(provider.token("user_unknown"))).statusCode).toBe(403);
    provider.mood = { refuses: 429 };
    const answers: number[] = [];
    for (let index = 0; index < 30; index += 1) answers.push((await read(provider.token(`user_${String(index)}`))).statusCode);
    expect(answers).toEqual(Array(30).fill(503));
    provider.mood = "well";
    expect(await allowance()).toBe(NEW_PASS_READS_A_MINUTE);
  });

  it("ask the provider one question between them, however many name a key it does not have", async () => {
    const open = provider.hold("keys");
    const tokens = Array.from({ length: 200 }, (_, index) => provider.token(`user_${String(index)}`, { key: "key_not_published" }));
    const answers = tokens.map((token) => read(token));
    await vi.waitFor(() => { expect(arrived).toBe(tokens.length); }, { timeout: 10_000 });
    open();
    expect((await Promise.all(answers)).map((answer) => answer.statusCode)).toEqual(Array(200).fill(401));
    expect(provider.asked).toEqual(["keys"]);
  });
});
