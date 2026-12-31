import Fastify, { type FastifyInstance } from "fastify";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "../db/client.js";
import { users } from "../db/schema.js";
import { authenticate, setAuthDb, type JwtUser } from "../middleware/auth.js";
import { currentClaims, sessionKeys, sessionToken, tokenPart } from "./helpers/clerk-session-token.js";

// Sign-ins that are really signed, judged by the real @clerk/backend: nothing
// here replaces the verifier. A sign-in that is refused must be refused before
// anybody's record is read, so the stand-in database would admit whoever got
// as far as asking it, and counts how often it was asked.

const PERSON: JwtUser = {
  id: "11111111-1111-4111-8111-111111111111",
  email: "person@example.test",
  name: "Person on record",
  role: "staff",
  platformRole: "none",
  venueId: "22222222-2222-4222-8222-222222222222",
};
const REFUSED = { error: "Invalid or expired token", code: "UNAUTHORIZED" };

const venviewer = sessionKeys();
const somebodyElse = sessionKeys();

let readsOfUsers = 0;
/** The parts of the one read that look for an invitation and for an event. */
interface LookedFor { readonly where: () => readonly unknown[]; readonly innerJoin: () => LookedFor }
const lookedFor: LookedFor = { where: () => [], innerJoin: () => lookedFor };
const standInDb = {
  select: () => ({
    from: () => ({
      ...lookedFor,
      leftJoin: (table: unknown) => {
        if (table === users) readsOfUsers += 1;
        return Promise.resolve(["user_session_fixture", "user_somebody_else"].map((clerkId) => (
          { invited: false, letIn: false, user: { ...PERSON, clerkId } })));
      },
    }),
  }),
};

function secondsFromNow(seconds: number): number {
  return Math.floor(Date.now() / 1000) + seconds;
}

/** A good token whose claims were changed after it was signed. */
function alteredAfterSigning(): string {
  const [header, , signature] = sessionToken(venviewer.privatePem, currentClaims()).split(".");
  return [header, tokenPart(currentClaims({ sub: "user_somebody_else" })), signature].join(".");
}

describe("a sign-in is judged before anybody's record is read", () => {
  let server: FastifyInstance;

  beforeAll(async () => {
    setAuthDb(standInDb as never as Database);
    server = Fastify();
    server.get("/who", { preHandler: [authenticate] }, (request) => request.user);
    await server.ready();
  });

  beforeEach(() => {
    readsOfUsers = 0;
    vi.stubEnv("CLERK_SECRET_KEY", "sk_test_dummy");
    vi.stubEnv("CLERK_JWT_KEY", venviewer.publicPem);
  });

  afterEach(() => { vi.unstubAllEnvs(); });

  afterAll(async () => { await server.close(); });

  async function whoIs(authorization: string): Promise<{ status: number; body: unknown }> {
    const response = await server.inject({ method: "GET", url: "/who", headers: { authorization } });
    return { status: response.statusCode, body: response.json() };
  }

  it("admits a properly signed, current sign-in as the person on record", async () => {
    expect(await whoIs(`Bearer ${sessionToken(venviewer.privatePem, currentClaims())}`)).toEqual({ status: 200, body: PERSON });
    expect(readsOfUsers).toBe(1);
  });

  it.each([
    { mode: "production" },
    { mode: "development" },
    { mode: undefined },
  ])("refuses a made-up JSON sign-in anywhere but in test mode (NODE_ENV $mode)", async ({ mode }) => {
    vi.stubEnv("NODE_ENV", mode);
    const madeUp = JSON.stringify({ ...PERSON, role: "admin", platformRole: "admin" });
    expect(await whoIs(`Bearer ${madeUp}`)).toEqual({ status: 401, body: REFUSED });
    expect(readsOfUsers).toBe(0);
  });

  it.each([
    {
      label: "expired a minute ago",
      token: () => sessionToken(venviewer.privatePem,
        currentClaims({ iat: secondsFromNow(-600), nbf: secondsFromNow(-600), exp: secondsFromNow(-60) })),
    },
    {
      label: "not valid until a minute from now",
      token: () => sessionToken(venviewer.privatePem, currentClaims({ nbf: secondsFromNow(60), exp: secondsFromNow(120) })),
    },
    { label: "signed by somebody else's key", token: () => sessionToken(somebodyElse.privatePem, currentClaims()) },
    { label: "altered after it was signed", token: alteredAfterSigning },
    {
      label: "unsigned",
      token: () => `${tokenPart({ alg: "none", typ: "JWT", kid: "ins_test" })}.${tokenPart(currentClaims())}.`,
    },
    { label: "without an end", token: () => sessionToken(venviewer.privatePem, currentClaims({ exp: undefined })) },
    { label: "without a person", token: () => sessionToken(venviewer.privatePem, currentClaims({ sub: undefined })) },
  ])("refuses a sign-in that is $label", async ({ token }) => {
    expect(await whoIs(`Bearer ${token()}`)).toEqual({ status: 401, body: REFUSED });
    expect(readsOfUsers).toBe(0);
  });

  // "Digest " is as long as "Bearer ": code that only cut off seven characters
  // would let that one in.
  it.each([
    { sent: "under Digest", scheme: "Digest " },
    { sent: "alone", scheme: "" },
  ])("refuses a good token sent without the Bearer scheme ($sent)", async ({ scheme }) => {
    expect(await whoIs(`${scheme}${sessionToken(venviewer.privatePem, currentClaims())}`))
      .toEqual({ status: 401, body: { error: "Authentication required", code: "UNAUTHORIZED" } });
    expect(readsOfUsers).toBe(0);
  });
});
