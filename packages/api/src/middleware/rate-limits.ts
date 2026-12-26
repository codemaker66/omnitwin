import rateLimit from "@fastify/rate-limit";
import type { FastifyInstance, onRequestAsyncHookHandler } from "fastify";
import { MinuteCounts } from "./minute-counts.js";
import { createRateLimitIdentity, isTeamBucket, networkAddressKey } from "./rate-limit-identity.js";

/** What one address, or one person, may ask for in a minute. */
export const REQUESTS_A_MINUTE = 100;
/** What somebody on the team may read in a minute, the sign-ins of their live
 *  lines included. An office may share one login: ten computers that come back
 *  after a release, with a change in the same minute, make about 270 of both.
 *  What they change stays at a hundred, together with the few reads that make
 *  the server work hard (DEAR_READS in rate-limit-identity.ts). */
export const TEAM_READS_A_MINUTE = 300;
/** Lines that may be opened from one address in a minute: fifty computers of
 *  an office with five each are 250. */
export const LIVE_LINES_A_MINUTE = 300;

function mostInAMinute(key: string): number {
  return isTeamBucket(key) ? TEAM_READS_A_MINUTE : REQUESTS_A_MINUTE;
}

/** What the live lines (ws/diary-live.ts, ws/layout-socket.ts) are held to. */
export interface LiveLineLimits {
  /** For the options of a line's route: its opening draws on the lines' own number. */
  readonly opening: {
    readonly config: { readonly rateLimit: false };
    readonly onRequest: onRequestAsyncHookHandler;
  };
  /** Counts the sign-in that came with a line's first message, and says whether
   *  it may be judged. To be asked before anything is looked up for it. */
  readonly mayJudgeSignIn: (address: string, token: string) => Promise<boolean>;
}

/** Never rate-limit the health / readiness / liveness probes — they're how
 *  orchestrators (Railway, K8s) decide whether the instance is alive and
 *  ready. Rate-limiting them risks recursive outages. */
const PROBES: ReadonlySet<string> = new Set([
  "/health",
  "/health/live",
  "/health/ready",
  "/health/db",
  "/health/version",
  "/health/observability",
  "/health/worker",
]);

/**
 * Rate limiting — per-user where authenticated, per-IP otherwise.
 * Global 100/min is the baseline, 300 for what somebody on the team
 * reads; individual routes tighten or relax via their own
 * `config.rateLimit` option, which inherits this
 * keyGenerator unless it names its own (POST /public/web-vitals keys by
 * an HMAC of the address, never the address; routes/public-web-vitals.ts).
 *
 * The limiter keys each request at onRequest, before any route's
 * `authenticate` preHandler runs, so it cannot read `request.user`.
 * Somebody on the team is keyed by their user from their first request,
 * anybody else once authenticate() has accepted their token (one budget
 * across IPs; colleagues behind one office IP share no bucket). Every
 * other token and anonymous requests stay per IP. See
 * middleware/rate-limit-identity.ts.
 *
 * A live line is opened without a token and signs in with its first
 * message. The sign-in is what costs, so it is counted, as one request:
 * for somebody on the team with their reads, for anybody else with the
 * requests of their address. Openings have a number of their own, so
 * that neither an office's reads nor the guests on its wifi keep its
 * lines shut.
 *
 * Registered by buildServer (index.ts) before any route, and by the tests
 * that need the whole app's limiter on a route of their own.
 */
export async function registerRateLimits(server: FastifyInstance): Promise<LiveLineLimits> {
  const rateLimitIdentity = createRateLimitIdentity();
  const counts = new MinuteCounts();
  server.addHook("onResponse", (request, _reply, done) => {
    rateLimitIdentity.learn(request);
    done();
  });
  await server.register(rateLimit, {
    max: (_request, key) => mostInAMinute(key),
    timeWindow: "1 minute",
    // The library makes its store from a class. This one passes on to the
    // counts that the lines' sign-ins draw on too.
    store: class {
      incr(...asked: Parameters<MinuteCounts["incr"]>): void { counts.incr(...asked); }
      child(): MinuteCounts { return counts.child(); }
    },
    // Asked before the allow list is: a probe is not counted, so no token that
    // comes with one is looked at.
    keyGenerator: (request) => PROBES.has(request.url) ? networkAddressKey(request) : rateLimitIdentity.keyFor(request),
    allowList: (request) => PROBES.has(request.url),
    // The plugin throws this object; without `statusCode` the error
    // normaliser answered every limited request as a 500 (and reported
    // it as a server error). The body stays `{ error, code }`.
    errorResponseBuilder: (_request, context) => ({
      statusCode: context.statusCode,
      error: "Too many requests — please slow down.",
      code: "RATE_LIMITED",
      retryAfterSeconds: Math.ceil(context.ttl / 1000),
    }),
  });
  // The plugin attaches itself to each route as it is added, and Fastify's
  // not-found handler is not a route, so a path matching no route went
  // unlimited: anyone could send any number. Such requests draw on the same
  // budget as the rest, checked at the same point, before any body is read.
  const limitUnmatched = server.rateLimit();
  server.addHook("onRequest", async function limitUnmatchedPaths(request, reply) {
    if (request.is404) await limitUnmatched.call(this, request, reply);
  });
  // One number for both lines, so the limiter is not to put another on each.
  return {
    opening: {
      config: { rateLimit: false },
      onRequest: server.rateLimit({ max: LIVE_LINES_A_MINUTE, keyGenerator: networkAddressKey }),
    },
    mayJudgeSignIn: async (address, token) => {
      const key = await rateLimitIdentity.keyForLineSignIn(address, token);
      return counts.add(key).current <= mostInAMinute(key);
    },
  };
}
