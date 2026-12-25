# Production Monitoring Checklist

Date: 2026-06-12
Status: checklist, not proof of completed external monitoring
Owner: Venviewer engineering / operations

This checklist records what production monitoring must show before a release is considered operationally observable. It does not claim that any external monitor, Sentry project, or alert route exists until the item is marked with dated evidence.

## Runtime Probes

| Probe | Purpose | Expected result |
|---|---|---|
| `GET /health/live` | Process liveness. | `200` with `status: ok`. |
| `GET /health/ready` | Database readiness. | `200` when DB is reachable and migrated; `503 DB_UNREACHABLE` when no connection is made within 5 s or `SELECT 1` does not answer (it is given at least 1 s, so the whole answer comes within 6 s), with the kind of failure and the driver's code where there is one ("it refused the sign-in (28P01)"); `503 DB_POOL_FULL` when every connection is in use and none comes free within 5 s; `503 MIGRATIONS_PENDING` while the image is ahead of the database; `503 MIGRATIONS_UNREADABLE` when the database answers but its record of applied migrations cannot be read, which is also reported to the error tracker. |
| `GET /health/db` | Database reachability. | As `/health/ready` without the migrations. Each of the two paths makes one check at a time, and whoever asks meanwhile gets that check's answer, so either holds one database connection at most however often it is asked. While the pool is full it adds at most one waiter to the pool's queue: once one check has been refused, the next are answered at once with what it found (`503 DB_POOL_FULL` or `503 DB_UNREACHABLE`) until a connection comes for it. An outside check on this path notices a full pool or an unreachable database by its code; how often it asks is the owner's to set (a database check asked often keeps the database from sleeping: see disaster-recovery.md). |
| `GET /health/version` | Release provenance. | Version, git SHA, build timestamp, environment. |
| `GET /health/observability` | Monitoring env visibility. | Public-safe Sentry and metrics configured/missing status. |
| `GET /metrics` | Prometheus scrape. | `404` unless `METRICS_TOKEN` is configured and provided. |

## Sentry

- API env: `SENTRY_DSN`, optional `SENTRY_ENVIRONMENT`, `SENTRY_TRACES_SAMPLE_RATE`.
- Web env: `VITE_SENTRY_DSN`, optional source-map upload env from `packages/web/src/lib/production-env.ts`.
- Missing-env status is acceptable in local/dev, but production should show configured status before real client data is handled.
- Events must scrub request bodies, auth headers, cookies, query strings, and planner/client free text.
- API timing records (transactions) go for a sample of requests whether or not anything fails (`SENTRY_TRACES_SAMPLE_RATE`, 0.1 unless set). No record with a parent span is sent (`hasParentSpan`): a request continuing a caller's trace, whose baggage can set the sampling draw, and the late part of a request already sent (work a route started that ended after its reply; and, where the caller went away first, an aborted or timed-out request's route work, so such a request's record arrives without its database and provider calls). Nor is the record of a request no route matched (`isUnroutedRequest`: any record that carries a request's URL with no route pattern, whether the SDK's `http.server` span roots it or, for a GET whose path looks like a static file or a WebSocket upgrade, Fastify's own request span): an unknown path's 429 from the limiter on unmatched paths, or a malformed URL's 400; the SDK itself drops records of 401 to 404. A routed request Fastify answers 503 while closing has no route either and goes with them (Fastify logs it). The API sends trace headers to no service it calls (`tracePropagationTargets: []`). `scrubTransaction` (`packages/api/src/observability/redact.ts`) sends the rest with no browser-supplied header beyond the host and content length (the server's own host name and a body's length stay), so no user agent or language, no breadcrumbs, no user, tags or extra data, no address, query string, fragment, body, capability token or user and password in a URL, and every URL anywhere in the record with the request's own path on its route's pattern and each other segment that looks like a record's id (a push endpoint's device token, colon and all, among them) replaced. Leave Sentry's `dataCollection` option unset: any key in it switches its base to collecting everything (@sentry/core 10.60). The privacy page says so and names "about one request in ten" (Blake chose on 13 November 2026 to strip browser details and say so): change the rate and the page together.
- Alert policy: immediate alert for unhandled production exceptions; warning when sustained error rate exceeds 1 percent for 5 minutes.

Evidence to record:

| Item | Evidence |
|---|---|
| API Sentry project created | Not recorded |
| Web Sentry project created | Not recorded |
| Production DSNs configured | Not recorded |
| Source map upload verified | Not recorded |
| Test error captured and scrubbed | Not recorded |
| Alert route tested | Not recorded |

## Uptime Monitoring

Configure an external monitor, such as Better Stack, Cloudflare, or another provider Blake approves.

Required checks:

- Web home page: `https://omnitwin-web.vercel.app/`
- API liveness: `https://omnitwinapi-production.up.railway.app/health/live`
- API readiness: `https://omnitwinapi-production.up.railway.app/health/ready`
- API observability: `https://omnitwinapi-production.up.railway.app/health/observability`

Policy:

- Interval: 1 minute.
- Alert after 2 consecutive failures.
- Escalation: Blake plus engineering channel until a formal incident channel exists.
- Readiness failure is a degraded API incident even if liveness is still green.

Evidence to record:

| Item | Evidence |
|---|---|
| Monitor provider | Not recorded |
| Monitor IDs | Not recorded |
| Alert destination | Not recorded |
| Test alert received | Not recorded |
| Last green check | Not recorded |

## Production Monitoring Release Gate

A release cannot be marked SS++ operationally green unless:

- `/health/live`, `/health/ready`, `/health/version`, and `/health/observability` are reachable.
- Sentry is either configured or explicitly accepted as missing for a non-production environment.
- Metrics are token-gated.
- External uptime checks exist for web and API.
- Alert routing has been tested.
- Incident owner and rollback path are known.
