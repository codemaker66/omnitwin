import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearSigningKeys, readSigningKeys, verifySessionToken } from "../../middleware/clerk-keys.js";
import { PROVIDER_ANSWER_HELD_MS, PROVIDER_LIMIT_MS, SignInProviderUnreachable } from "../../middleware/sign-in-provider.js";
import { sessionKeys, sessionToken, currentClaims } from "../helpers/clerk-session-token.js";
import { settled, standInProvider, type StandInProvider } from "../helpers/sign-in-provider-stand-in.js";

// ---------------------------------------------------------------------------
// The sign-in provider's signing keys. The provider is a counting stand-in and
// the clock is moved by hand; the tokens are really signed, and judged by the
// real library.
// ---------------------------------------------------------------------------

const SECRET = { secretKey: "sk_test_stand_in" };
let provider: StandInProvider;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  clearSigningKeys();
  provider = standInProvider();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the provider's signing keys", () => {
  it("are not asked for by anybody whose token names a key that is held", async () => {
    await readSigningKeys(SECRET.secretKey);
    for (const who of ["user_a", "user_b", "user_c"]) {
      expect((await verifySessionToken(provider.token(who), SECRET)).sub).toBe(who);
    }
    expect(provider.asked).toEqual(["keys"]);
  });

  it("are asked for once when twenty people come together and none are held", async () => {
    const claims = await Promise.all(Array.from({ length: 20 }, (_, n) => verifySessionToken(provider.token(`user_${String(n)}`), SECRET)));
    expect(claims.map((one) => one.sub)).toEqual(Array.from({ length: 20 }, (_, n) => `user_${String(n)}`));
    expect(provider.asked).toEqual(["keys"]);
  });

  it("replace the ones before them whole: a key that is no longer published counts no more", async () => {
    await readSigningKeys(SECRET.secretKey);
    await verifySessionToken(provider.token("user_a"), SECRET);

    provider.keysPublished.clear();
    provider.keysPublished.add("key_2");
    await readSigningKeys(SECRET.secretKey);

    await expect(verifySessionToken(provider.token("user_a"), SECRET)).rejects.toThrow("names no signing key");
    expect((await verifySessionToken(provider.token("user_a", { key: "key_2" }), SECRET)).sub).toBe("user_a");
  });

  it("are used for five minutes from the moment they were asked for, however slowly they came", async () => {
    const letIn = provider.hold("keys");
    const reading = readSigningKeys(SECRET.secretKey);
    await vi.advanceTimersByTimeAsync(3_000);
    letIn();
    await reading;
    provider.mood = { refuses: 503 };

    await vi.advanceTimersByTimeAsync(PROVIDER_ANSWER_HELD_MS - 3_000 - 1);
    expect((await verifySessionToken(provider.token("user_a"), SECRET)).sub).toBe("user_a");
    await vi.advanceTimersByTimeAsync(1);
    await expect(verifySessionToken(provider.token("user_a"), SECRET)).rejects.toBeInstanceOf(SignInProviderUnreachable);
  });

  it("are asked for again when a token names one not heard of yet, and only once for many such tokens", async () => {
    await readSigningKeys(SECRET.secretKey);
    provider.keysPublished.add("key_2");
    const newcomers = await Promise.all(["user_a", "user_b"].map((who) => verifySessionToken(provider.token(who, { key: "key_2" }), SECRET)));
    expect(newcomers.map((one) => one.sub)).toEqual(["user_a", "user_b"]);
    expect(provider.asked).toEqual(["keys", "keys"]);

    // A name that the provider does not know is refused, and what is held is as it was.
    const strangers = await Promise.allSettled(["user_a", "user_b"].map((who) => verifySessionToken(provider.token(who, { key: "key_unknown" }), SECRET)));
    expect(strangers.map((one) => one.status)).toEqual(["rejected", "rejected"]);
    expect(strangers.some((one) => one.status === "rejected" && one.reason instanceof SignInProviderUnreachable)).toBe(false);
    expect(provider.asked).toEqual(["keys", "keys", "keys"]);
    await verifySessionToken(provider.token("user_a"), SECRET);
    expect(provider.asked).toHaveLength(3);
  });

  it("stay as they were when a reading fails or answers with something else", async () => {
    await readSigningKeys(SECRET.secretKey);
    provider.mood = { refuses: 429 };
    await expect(readSigningKeys(SECRET.secretKey)).rejects.toMatchObject({ status: 429 });
    provider.mood = "well";
    provider.keysPublished.clear();
    await expect(readSigningKeys(SECRET.secretKey)).rejects.toThrow();
    expect((await verifySessionToken(provider.token("user_a"), SECRET)).sub).toBe("user_a");
  });

  it("end in a refusal after five seconds when the provider is silent, and in a sign-in once it is well", async () => {
    provider.mood = "silent";
    const waiting = Promise.allSettled([verifySessionToken(provider.token("user_a"), SECRET), verifySessionToken(provider.token("user_b"), SECRET)]);
    let over = false;
    void waiting.then(() => { over = true; });
    await vi.advanceTimersByTimeAsync(PROVIDER_LIMIT_MS - 1);
    await settled();
    expect(over).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    for (const one of await waiting) {
      expect(one.status === "rejected" && one.reason instanceof SignInProviderUnreachable).toBe(true);
    }
    expect(provider.asked).toEqual(["keys"]);

    provider.mood = "well";
    expect((await verifySessionToken(provider.token("user_a"), SECRET)).sub).toBe("user_a");
  });
});

describe("a token judged with the keys held", () => {
  it("is refused as the library refuses it: another's signature, run out, not begun, no key named, no token at all", async () => {
    await readSigningKeys(SECRET.secretKey);
    const now = Math.floor(Date.now() / 1000);
    const forged = sessionToken(sessionKeys().privatePem, currentClaims({ sub: "user_a" }), { alg: "RS256", typ: "JWT", kid: "key_1" });
    const [head, , signature] = provider.token("user_a").split(".");
    const altered = [head, Buffer.from(JSON.stringify(currentClaims({ sub: "user_b" }))).toString("base64url"), signature].join(".");
    for (const token of [
      forged,
      altered,
      provider.token("user_a", { claims: { iat: now - 120, nbf: now - 120, exp: now - 60 } }),
      provider.token("user_a", { claims: { iat: now + 600, nbf: now + 600, exp: now + 900 } }),
      sessionToken(sessionKeys().privatePem, currentClaims(), { alg: "RS256", typ: "JWT" }),
      sessionToken(sessionKeys().privatePem, currentClaims(), { alg: "none", typ: "JWT", kid: "key_1" }),
      "not-a-token",
      "",
    ]) {
      const refusal: unknown = await verifySessionToken(token, SECRET).then(() => "let in", (error: unknown) => error);
      expect(refusal).toBeInstanceOf(Error);
      expect(refusal).not.toBeInstanceOf(SignInProviderUnreachable);
    }
    // Not one of them was a reason to ask the provider.
    expect(provider.asked).toEqual(["keys"]);
  });

  it("is judged with the key given in the settings, when there is one, and the provider is never asked", async () => {
    const keys = sessionKeys();
    const options = { ...SECRET, jwtKey: keys.publicPem };
    const header = { alg: "RS256", typ: "JWT", kid: "key_of_the_settings" };
    expect((await verifySessionToken(sessionToken(keys.privatePem, currentClaims({ sub: "user_a" }), header), options)).sub).toBe("user_a");
    await expect(verifySessionToken(provider.token("user_a", { key: "key_of_the_settings" }), options)).rejects.toThrow();
    expect(provider.asked).toEqual([]);
  });
});
