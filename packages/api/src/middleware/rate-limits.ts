import rateLimit from "@fastify/rate-limit";
import type { FastifyInstance } from "fastify";
import { createRateLimitIdentity, isTeamKey } from "./rate-limit-identity.js";

/** What one person, or one network address, may ask in a minute. */
export const REQUESTS_A_MINUTE = 100;
/** What somebody who works at a venue may, over all their screens: a board asks nine things as it opens and goes on asking,
 *  so a desk, a wall and a phone opened from one account in one minute came near the hundred. */
export const TEAM_REQUESTS_A_MINUTE = 200;

/**
 * Rate limiting — per-user where authenticated, per-IP otherwise.
 * Global 100/min is the baseline, 200 for a venue's own people; individual routes
 * tighten or relax via their own `config.rateLimit` option, which inherits this
 * keyGenerator unless it names its own (POST /public/web-vitals keys by
 * an HMAC of the address, never the address; routes/public-web-vitals.ts).
 *
 * The limiter keys each request at onRequest, before any route's
 * `authenticate` preHandler runs, so it cannot read `request.user`.
 * A bearer token that authenticate() has already accepted is keyed by
 * its user (one budget across IPs; colleagues behind one office IP no
 * longer share a bucket). New, forged, expired or rejected tokens and
 * anonymous requests stay per IP and are limited before any token
 * verification work. See middleware/rate-limit-identity.ts.
 *
 * Registered by buildServer (index.ts) before any route, and by the tests
 * that need the whole app's limiter on a route of their own.
 */
export async function registerRateLimits(server: FastifyInstance): Promise<void> {
  const rateLimitIdentity = createRateLimitIdentity();
  server.addHook("onResponse", (request, _reply, done) => {
    rateLimitIdentity.learn(request);
    done();
  });
  await server.register(rateLimit, {
    max: (_request, key) => isTeamKey(key) ? TEAM_REQUESTS_A_MINUTE : REQUESTS_A_MINUTE,
    timeWindow: "1 minute",
    keyGenerator: rateLimitIdentity.keyFor,
    // Never rate-limit the health / readiness / liveness probes —
    // they're how orchestrators (Railway, K8s) decide whether the
    // instance is alive and ready. Rate-limiting them risks
    // recursive outages.
    allowList: (request) => {
      const u = request.url;
      return (
        u === "/health" ||
        u === "/health/live" ||
        u === "/health/ready" ||
        u === "/health/db" ||
        u === "/health/version" ||
        u === "/health/observability" ||
        u === "/health/worker"
      );
    },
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
}
