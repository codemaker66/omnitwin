import { createHash } from "node:crypto";
import type { FastifyRequest } from "fastify";
import type { JwtUser } from "./auth.js";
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
// bucket. So a request draws from `user:<id>`, whichever IP it arrives from,
// only with a token that is known to stand, in one of two ways:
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
// Anything else — no token, a new token of anybody else's, a forged or expired
// one, or one that failed authentication — draws from `ip:<address>`.
//
// The check stands in front of the flood gate, so it is held to a number: only
// a token that names a key held and somebody on the team has its signature
// checked, and an address with 300 checks in a minute that have failed or are
// still under way gets no more. It asks nobody, and one request never waits
// for another: requests let go together would all read the last count, and the
// limiter would refuse every one of them instead of the surplus.
//
// Tokens are held only as SHA-256 digests, for no longer than their own `exp`
// claim or ten minutes, and at most 10,000 at once (oldest dropped first).
// ---------------------------------------------------------------------------

const MAX_REMEMBERED_TOKENS = 10_000;
const MAX_REMEMBER_MS = 10 * 60_000;

const MINUTE_MS = 60_000;
/** As many addresses as the limiter's own store counts at once. */
const MAX_COUNTED_ADDRESSES = 5_000;
/** The most checks of one address in a minute that have not come out well. Its
 *  checks under way count too, or a thousand forged tokens sent at once would
 *  all be checked; fifty computers of an office have 250 under way at once. */
export const TOKEN_CHECKS_A_MINUTE = 300;
/** The most sign-ins on live lines that are judged for one address in a minute,
 *  whoever is on the team not counted. As many as it has requests. */
export const LINE_SIGN_INS_A_MINUTE = 100;

interface RememberedToken {
  readonly userId: string;
  readonly expiresAtMs: number;
}

type KeyedRequest = Pick<FastifyRequest, "headers" | "ip">;
/** `user` is declared on every request, but only authenticate() assigns it. */
type AnsweredRequest = Pick<FastifyRequest, "headers"> & { readonly user?: JwtUser };

export interface RateLimitIdentity {
  /** keyGenerator for @fastify/rate-limit (runs at onRequest). It never fails:
   *  the limiter would answer 500 and count nothing. */
  readonly keyFor: (request: KeyedRequest) => Promise<string>;
  /** onResponse hook body: remember a token that authenticate() accepted. */
  readonly learn: (request: AnsweredRequest) => void;
  /** Whether a sign-in on a live line may be judged. The token comes with the
   *  line's first message, long after the limiter has seen its opening. */
  readonly mayJudgeLineSignIn: (address: string, token: string) => Promise<boolean>;
}

/** What one address has done in the minute that is running. */
interface Minute {
  count: number;
  readonly endsAtMs: number;
}

function dropOldest(entries: Map<string, unknown>, most: number): void {
  while (entries.size > most) {
    const oldest = entries.keys().next();
    if (oldest.done === true) break;
    entries.delete(oldest.value);
  }
}

function minuteOf(address: string, minutes: Map<string, Minute>, nowMs: number): Minute {
  const running = minutes.get(address);
  if (running !== undefined && running.endsAtMs > nowMs) return running;
  const minute: Minute = { count: 0, endsAtMs: nowMs + MINUTE_MS };
  minutes.delete(address);
  minutes.set(address, minute);
  dropOldest(minutes, MAX_COUNTED_ADDRESSES);
  return minute;
}

/** The bucket of the network address a request came from, whoever is signed in. */
export function networkAddressKey(request: Pick<FastifyRequest, "ip">): string {
  return `ip:${request.ip}`;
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

export function createRateLimitIdentity(now: () => number = Date.now): RateLimitIdentity {
  const verified = new Map<string, RememberedToken>();
  const tokenChecks = new Map<string, Minute>();
  const lineSignIns = new Map<string, Minute>();

  function remember(key: string, userId: string, token: string): void {
    const nowMs = now();
    const expiresAtMs = rememberUntil(token, nowMs);
    if (expiresAtMs <= nowMs) return;
    verified.delete(key);
    verified.set(key, { userId, expiresAtMs });
    dropOldest(verified, MAX_REMEMBERED_TOKENS);
  }

  /** Our id of the person on the team whose token this is; null for anybody
   *  else's, for one that does not stand and for one that is not checked. */
  async function colleague(address: string, token: string): Promise<string | null> {
    try {
      const named = readTeamToken(token, now());
      if (named === null) return null;
      const minute = minuteOf(address, tokenChecks, now());
      if (minute.count >= TOKEN_CHECKS_A_MINUTE) return null;
      minute.count += 1;
      if (!await named.stands()) return null;
      minute.count -= 1;
      return named.userId;
    } catch {
      // Words that are no token, or whatever else goes wrong: nobody known.
      return null;
    }
  }

  return {
    async keyFor(request) {
      const token = bearerToken(request);
      if (token === null) return networkAddressKey(request);
      const key = digest(token);
      const remembered = verified.get(key);
      if (remembered !== undefined) {
        if (remembered.expiresAtMs > now()) return `user:${remembered.userId}`;
        verified.delete(key);
      }
      const userId = await colleague(request.ip, token);
      if (userId === null) return networkAddressKey(request);
      remember(key, userId, token);
      return `user:${userId}`;
    },

    learn(request) {
      const user = request.user;
      if (user === undefined || user.id.length === 0) return;
      const token = bearerToken(request);
      if (token === null) return;
      const key = digest(token);
      const remembered = verified.get(key);
      if (remembered?.userId === user.id && remembered.expiresAtMs > now()) return;
      remember(key, user.id, token);
    },

    async mayJudgeLineSignIn(address, token) {
      if (await colleague(address, token) !== null) return true;
      const minute = minuteOf(address, lineSignIns, now());
      if (minute.count >= LINE_SIGN_INS_A_MINUTE) return false;
      minute.count += 1;
      return true;
    },
  };
}
