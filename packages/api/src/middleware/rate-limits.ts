import rateLimit from "@fastify/rate-limit";
import type { FastifyInstance, onRequestAsyncHookHandler } from "fastify";
import { createRateLimitIdentity, networkAddressKey } from "./rate-limit-identity.js";

/** Lines that may be opened from one address in a minute: fifty computers of
 *  an office with five each are 250. */
export const LIVE_LINES_A_MINUTE = 300;

/** What the live lines (ws/diary-live.ts, ws/layout-socket.ts) are held to. */
export interface LiveLineLimits {
  /** For the options of a line's route: its opening draws on the lines' own number. */
  readonly opening: {
    readonly config: { readonly rateLimit: false };
    readonly onRequest: onRequestAsyncHookHandler;
  };
  /** Whether the sign-in that came with a line's first message may be judged.
   *  To be asked before anything is looked up for it. */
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
 * Global 100/min is the baseline; individual routes tighten or
 * relax via their own `config.rateLimit` option, which inherits this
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
 * message. Openings have a number of their own per address, so that an
 * office's lines and its reads do not push each other out, and the
 * sign-ins, which cost far more, are held to another one.
 *
 * Registered by buildServer (index.ts) before any route, and by the tests
 * that need the whole app's limiter on a route of their own.
 */
export async function registerRateLimits(server: FastifyInstance): Promise<LiveLineLimits> {
  const rateLimitIdentity = createRateLimitIdentity();
  server.addHook("onResponse", (request, _reply, done) => {
    rateLimitIdentity.learn(request);
    done();
  });
  await server.register(rateLimit, {
    max: 100,
    timeWindow: "1 minute",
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
    mayJudgeSignIn: rateLimitIdentity.mayJudgeLineSignIn,
  };
}
