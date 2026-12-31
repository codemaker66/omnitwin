import { createHash } from "node:crypto";
import type { FastifyRequest } from "fastify";
import type { JwtUser } from "./auth.js";
import { dropOldest, MinuteCounts } from "./minute-counts.js";
import { readTeamToken } from "./team-token.js";

// ---------------------------------------------------------------------------
// Rate-limit identity — which bucket a request draws from.
//
// @fastify/rate-limit keys each request in its onRequest hook, before a
// route's `authenticate` preHandler has verified anything, so a keyGenerator
// reading `request.user` always saw undefined and every request shared its
// client IP's bucket: a venue team behind one office address shared 100
// requests a minute.
//
// Keying on an unverified token claim would let a forged token mint a fresh
// bucket. So a request draws from a person's bucket, whichever IP it arrives
// from, only with a token that is known to stand, in one of two ways:
//
//   - `authenticate` has accepted this very token before. The server remembers
//     each one when its response completes, so for a client, say, the first
//     request with a token is charged to the IP and the later ones to them.
//   - It belongs to somebody on the team. That is checked here before the
//     first request is counted, signature included, with what is in hand
//     (team-token.ts): a whole office comes back in the same seconds after a
//     release, with tokens that this server has not seen, and is counted by
//     person even so.
//
// A person has `user:<id>`. Somebody on the team has a second bucket for what
// they read, `team:<id>`, and the sign-ins of their live lines draw on it too:
// several computers of an office may share one login, and it is their reads
// that come back all at once. The few reads that are dear (DEAR_READS) stay on
// the first, with what the person changes.
//
// Anything else — no token, a new token of anybody else's, a forged or expired
// one, or one that failed authentication — draws from `ip:<address>`, and so
// does the sign-in on a live line of anybody who is not on the team.
//
// The check stands in front of the limit, so it is held to numbers itself. Only
// a token that names a key held and somebody on the team has its signature
// checked, a few of one address at the same moment, and none any more for a
// minute once five have failed. It asks nobody and never fails.
//
// Tokens are held only as SHA-256 digests, for no longer than their own `exp`
// claim or ten minutes, and at most 10,000 at once (oldest dropped first).
// ---------------------------------------------------------------------------

const MAX_REMEMBERED_TOKENS = 10_000;
const MAX_REMEMBER_MS = 10 * 60_000;

/** After so many failed checks in a minute an address has no more of its
 *  tokens checked, and is counted as an address. A token that names a colleague
 *  and a key held fails only when somebody has made it up. The sign-in check
 *  judges a hundred of an address's tokens in a minute, and with those under
 *  way (below) this adds eight at the most. */
export const FAILED_CHECKS_A_MINUTE = 5;
/** How many tokens of one address are checked at the same moment; the others
 *  wait their turn. A check takes a fraction of a millisecond. */
export const CHECKS_AT_ONCE = 4;
/** How many new tokens of one person are checked in a minute. Each page of
 *  theirs has a new one a minute, so nobody comes near it by using the app. */
export const NEW_TOKENS_A_MINUTE = 300;
/** A real token is a fraction of this. A longer one is not looked at before its
 *  request is counted, and signs nobody in on a live line (ws/layout-socket.ts). */
export const LONGEST_TOKEN = 8_192;

/** Reads for each of which the server draws a document, or takes a file out of
 *  the store. They stay on the hundred that everybody has. A new one belongs in
 *  here, or gets a number of its own. */
export const DEAR_READS: ReadonlySet<string> = new Set([
  "/hallkeeper/:configId/sheet",
  "/assets/runtime-assets/:assetVersionId",
  "/assets/runtime-assets/:assetVersionId/:fileName",
  "/admin/assets/runtime-package-previews/:runtimePackageId/assets/:assetVersionId/:fileName",
  "/admin/reconstruction-foundry/releases/:releaseId/visual-evidence",
  "/admin/reconstruction-foundry/derivative-rights/evidence-artifacts/:custodyId/content",
]);

interface RememberedToken {
  readonly userId: string;
  readonly expiresAtMs: number;
}

type KeyedRequest = Pick<FastifyRequest, "headers" | "ip" | "method"> & {
  /** `url` is the route's own path, with its parameters by name; none for a path that matches no route. */
  readonly routeOptions: { readonly url: string | undefined };
};
/** `user` is declared on every request, but only authenticate() assigns it. */
type AnsweredRequest = Pick<FastifyRequest, "headers"> & { readonly user?: JwtUser };

export interface RateLimitIdentity {
  /** keyGenerator for @fastify/rate-limit (runs at onRequest). It never fails:
   *  the limiter would answer 500 and count nothing. */
  readonly keyFor: (request: KeyedRequest) => Promise<string>;
  /** onResponse hook body: remember a token that authenticate() accepted. */
  readonly learn: (request: AnsweredRequest) => void;
  /** The bucket that a sign-in on a live line draws from. The token comes with
   *  the line's first message, long after the limiter has seen its opening. It
   *  never fails either. */
  readonly keyForLineSignIn: (address: string, token: string) => Promise<string>;
}

const TEAM_BUCKET = "team:";

/** Whether this bucket is what somebody on the team reads. */
export function isTeamBucket(key: string): boolean {
  return key.startsWith(TEAM_BUCKET);
}

/** The bucket of the network address a request came from, whoever is signed in. */
export function networkAddressKey(request: Pick<FastifyRequest, "ip">): string {
  return `ip:${request.ip}`;
}

/** Whether it only asks, and for nothing dear. */
function readsLightly({ method, routeOptions: { url } }: KeyedRequest): boolean {
  return (method === "GET" || method === "HEAD") && (url === undefined || !DEAR_READS.has(url));
}

/** Same header parsing as authenticate(). */
function bearerToken(request: Pick<FastifyRequest, "headers">): string | null {
  const header = request.headers.authorization;
  if (header === undefined || !header.startsWith("Bearer ")) return null;
  const token = header.slice(7);
  return token.length > 0 ? token : null;
}

function digest(token: string): string {
  return createHash("sha256").update(token).digest("base64url");
}

/** Read `exp` from a token that has just been verified; test-mode JSON tokens
 *  and anything unparseable fall back to the ten-minute ceiling. */
function rememberUntil(token: string, nowMs: number): number {
  const ceiling = nowMs + MAX_REMEMBER_MS;
  const payload = token.split(".")[1];
  if (payload === undefined) return ceiling;
  try {
    const claims: unknown = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    const exp: unknown = typeof claims === "object" && claims !== null ? Reflect.get(claims, "exp") : undefined;
    return typeof exp === "number" && Number.isFinite(exp) ? Math.min(exp * 1000, ceiling) : ceiling;
  } catch {
    return ceiling;
  }
}

/** Lets a few pieces of work of one address run at the same moment and the others wait, in the order they came. */
function inTurns(): <T>(address: string, work: () => Promise<T>) => Promise<T> {
  const lanes = new Map<string, { underWay: number; readonly waiting: (() => void)[] }>();
  return async (address, work) => {
    const lane = lanes.get(address) ?? { underWay: 0, waiting: [] };
    lanes.set(address, lane);
    if (lane.underWay < CHECKS_AT_ONCE) lane.underWay += 1;
    else await new Promise<void>((begin) => { lane.waiting.push(begin); });
    try {
      return await work();
    } finally {
      const next = lane.waiting.shift();
      // The next one takes over the place, so nobody who comes meanwhile gets ahead of it.
      if (next !== undefined) next();
      else if (lane.underWay > 1) lane.underWay -= 1;
      else lanes.delete(address);
    }
  };
}

export function createRateLimitIdentity(now: () => number = () => Date.now()): RateLimitIdentity {
  const verified = new Map<string, RememberedToken>();
  const failedChecks = new MinuteCounts(now);
  const newTokens = new MinuteCounts(now);
  const inTurn = inTurns();

  function remember(key: string, userId: string, token: string): void {
    const nowMs = now();
    const expiresAtMs = rememberUntil(token, nowMs);
    if (expiresAtMs <= nowMs) return;
    verified.delete(key);
    verified.set(key, { userId, expiresAtMs });
    dropOldest(verified, MAX_REMEMBERED_TOKENS);
  }

  /** Whose token this is, if it is remembered. */
  function rememberedAs(key: string): string | undefined {
    const remembered = verified.get(key);
    if (remembered === undefined || remembered.expiresAtMs > now()) return remembered?.userId;
    verified.delete(key);
    return undefined;
  }

  /** Our id of the person on the team whose token this is; undefined for
   *  anybody else's, for one that does not stand and for one not checked. */
  async function colleague(address: string, token: string): Promise<string | undefined> {
    try {
      if (token.length > LONGEST_TOKEN) return undefined;
      const named = readTeamToken(token, now());
      if (named === null) return undefined;
      const { userId } = named;
      const key = digest(token);
      if (rememberedAs(key) === userId) return userId;
      return await inTurn(address, async () => {
        // A page asks for several things at once with one token, and the first of them may have been here meanwhile.
        if (rememberedAs(key) === userId) return userId;
        if (failedChecks.reached(address, FAILED_CHECKS_A_MINUTE) || newTokens.reached(userId, NEW_TOKENS_A_MINUTE)) return undefined;
        if (!await named.stands()) {
          failedChecks.add(address);
          return undefined;
        }
        // Requests of one page that came together may each have had it checked: it is one new token all the same.
        if (rememberedAs(key) !== userId) newTokens.add(userId);
        remember(key, userId, token);
        return userId;
      });
    } catch {
      // Words that are no token, or whatever else goes wrong: nobody known.
      return undefined;
    }
  }

  return {
    async keyFor(request) {
      const token = bearerToken(request);
      if (token === null) return networkAddressKey(request);
      const onTheTeam = await colleague(request.ip, token);
      if (onTheTeam !== undefined && readsLightly(request)) return `${TEAM_BUCKET}${onTheTeam}`;
      const userId = onTheTeam ?? rememberedAs(digest(token));
      return userId === undefined ? networkAddressKey(request) : `user:${userId}`;
    },

    learn(request) {
      const user = request.user;
      if (user === undefined || user.id.length === 0) return;
      const token = bearerToken(request);
      if (token === null) return;
      const key = digest(token);
      if (rememberedAs(key) === user.id) return;
      remember(key, user.id, token);
    },

    async keyForLineSignIn(address, token) {
      const onTheTeam = await colleague(address, token);
      return onTheTeam === undefined ? networkAddressKey({ ip: address }) : `${TEAM_BUCKET}${onTheTeam}`;
    },
  };
}
