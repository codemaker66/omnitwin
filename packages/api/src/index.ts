import "dotenv/config";
import Fastify, { type FastifyRequest } from "fastify";
import compress from "@fastify/compress";
import cors from "@fastify/cors";
import rawBody from "fastify-raw-body";
import { constants as zlibConstants } from "node:zlib";
import { getImageDecoderRuntime } from "@omnitwin/reconstruction-foundry";
import { environmentWarnings, validateEnv, type Env } from "./env.js";
import { createDbConnection, HEALTH_PROBE_MS, type ProbeOutcome } from "./db/client.js";
import { unreachableWords } from "./db/unreachable-reason.js";
import { describeFailure } from "./observability/failure-name.js";
import { reportFailureAfterWrite } from "./observability/report-failure.js";
import { readBuildTimestamp } from "./lib/build-stamp.js";
import { loadBundledJournal, readMigrationReadiness } from "./db/migration-readiness.js";
import { clerkTokenVerificationOptions, setAuthDb } from "./middleware/auth.js";
import { registerRateLimits } from "./middleware/rate-limits.js";
import { startSignInReady } from "./middleware/sign-in-ready.js";
import { venueRoutes } from "./routes/venues.js";
import { drizzleVenueLocationStore, venueSkyRoutes } from "./routes/venue-sky.js";
import { createVenueSkyService } from "./services/sky/sky-service.js";
import { SKY_NORMALS } from "./services/sky/normals-data.js";
import { venueInventoryRoutes } from "./routes/venue-inventory.js";
import { inventoryReservationsRoutes } from "./routes/inventory-reservations.js";
import { spaceRoutes } from "./routes/spaces.js";
import { configurationRoutes } from "./routes/configurations.js";
import { placedObjectRoutes } from "./routes/placed-objects.js";
import { actionLogRoutes } from "./routes/action-log.js";
import { enquiryRoutes } from "./routes/enquiries.js";
import { uploadObjectStore, uploadRoutes } from "./routes/uploads.js";
import { pricingRuleRoutes } from "./routes/pricing-rules.js";
import { pricingDeskRoutes } from "./routes/pricing-desk.js";
import { competitorWatchRoutes } from "./routes/competitor-watch.js";
import { turnaroundRuleRoutes } from "./routes/turnaround-rules.js";
import { forwardBookRoutes } from "./routes/forward-book.js";
import { confirmRuleRoutes } from "./routes/confirm-rule.js";
import { billingDetailsRoutes } from "./routes/billing-details.js";
import { paymentPlanRoutes } from "./routes/payment-plan.js";
import { holdRuleRoutes } from "./routes/hold-rule.js";
import { eventNumbersSeenRoutes, numbersToldRoutes } from "./routes/numbers-seen.js";
import { proposalTemplateRoutes } from "./routes/proposal-templates.js";
import { proposalMessageDraftRoutes } from "./routes/proposal-message-draft.js";
import { enquirySummaryDraftRoutes } from "./routes/enquiry-summary-draft.js";
import { enquiryIntakeRoutes } from "./routes/enquiry-intake.js";
import { enquiryRepliesRoutes } from "./routes/enquiry-replies.js";
import { decisionRoutes } from "./routes/decisions.js";
import { rotaRoutes } from "./routes/rota.js";
import { venueTeamRoutes } from "./routes/venue-team.js";
import { referenceLoadoutRoutes } from "./routes/reference-loadouts.js";
import { referencePhotoRoutes } from "./routes/reference-photos.js";
import { publicConfigRoutes } from "./routes/public-configs.js";
import { publicPlanViewRoutes } from "./routes/public-plan-views.js";
import { layoutRoutes, PLAN_CODE_LIMIT } from "./routes/layouts.js";
import { PLAN_MAKING_LIMIT } from "./routes/plan-save-routes.js";
import { planRoutes } from "./routes/plans.js";
import { publicEnquiryRoutes } from "./routes/public-enquiries.js";
import { drizzleQuizRunStore, publicQuizRunRoutes } from "./routes/public-quiz-runs.js";
import { publicSheetCheckRoutes } from "./routes/public-sheet-check.js";
import { resolveSheetPaperCheck } from "./services/sheet-paper-check.js";
import { publicMcpRoutes } from "./routes/public-mcp.js";
import { publicWebVitalsRoutes, type PublicWebVitalsOptions } from "./routes/public-web-vitals.js";
import { claimConfigRoutes } from "./routes/claim-config.js";
import { clientRoutes } from "./routes/clients.js";
import { dietaryMemoryRoutes } from "./routes/dietary-memory.js";
import { authRoutes } from "./routes/auth.js";
import { adminRoutes } from "./routes/admin.js";
import { adminJobsRoutes } from "./routes/admin-jobs.js";
import { webhookRoutes } from "./routes/webhooks.js";
import { stripeWebhookRoutes } from "./routes/stripe-webhook.js";
import { proposalDepositRoutes, proposalShareDepositRoutes } from "./routes/deposits.js";
import { proposalPaymentRoutes, proposalSharePaymentRoutes } from "./routes/payments.js";
import { proposalContractRoutes, proposalShareContractRoutes } from "./routes/contracts.js";
import { proposalAgreementRoutes, proposalShareAgreementRoutes, venueContractTermsRoutes } from "./routes/recorded-agreements.js";
import { depositPaymentsFrom } from "./services/payments/deposit-gateway.js";
import { documentSaving } from "./services/plan-document-write.js";
import { hallkeeperSheetRoutes } from "./routes/hallkeeper-sheet.js";
import { hallkeeperDaySheetRoutes } from "./routes/hallkeeper-day-sheet.js";
import { nextSetupSheetRoutes } from "./routes/next-setup-sheets.js";
import { configurationReviewRoutes } from "./routes/configuration-reviews.js";
import { adminAssetRoutes, assetRoutes } from "./routes/assets.js";
import { runtimePackagePreviewRoutes } from "./routes/runtime-package-previews.js";
import { eventPhaseRoutes, eventRoutes } from "./routes/events.js";
import { clientEventScheduleRoutes } from "./routes/client-event-schedule.js";
import { eventInvitationRoutes, eventParticipationRoutes } from "./routes/event-participation.js";
import { eventPlanningContextRoutes } from "./routes/event-planning-context.js";
import { clientHomeRoutes } from "./routes/client-home.js";
import { windowProposalRoutes } from "./routes/window-proposals.js";
import { roomDayRoutes } from "./routes/room-day.js";
import { eventPlanLifecycleRoutes, notificationRoutes } from "./routes/event-plan-lifecycle.js";
import { requestRoutes, venueRequestRoutes } from "./routes/requests.js";
import { pushRoutes } from "./routes/push.js";
import { venueObservationRoutes } from "./routes/observations.js";
import { supplierArrivalRoutes } from "./routes/supplier-arrivals.js";
import { noteRoutes } from "./routes/notes.js";
import { buildingCheckRoutes } from "./routes/building-checks.js";
import { nightCloseRoutes } from "./routes/night-close.js";
import { clientConversationRoutes, messageRoutes, threadRoutes, venueThreadRoutes } from "./routes/conversations.js";
import { evidenceItemRoutes, evidencePackRoutes, reviewGateRoutes, truthModeRoutes } from "./routes/evidence-runtime.js";
import { eventDayEventRoutes, eventDayOpsTaskRoutes } from "./routes/event-day-ops.js";
import { opsHandoffRoutes } from "./routes/ops-handoff.js";
import { supplierCoordinationRoutes, supplierShareRoutes } from "./routes/supplier-coordination.js";
import { analyticsRoutes, eventRevenueRoutes, revenueScenarioRoutes } from "./routes/revenue-analytics.js";
import { aiAssistantRoutes } from "./routes/ai-assistant.js";
import { missingAccessLists } from "./services/ai-access.js";
import { aiUsageRoutes } from "./routes/ai-usage.js";
import { venueAllowanceMeter } from "./services/ai-usage.js";
import { embedConfigRoutes, integrationRoutes, webhookOutboundRoutes } from "./routes/integrations.js";
import { crmRoutes } from "./routes/crm.js";
import { peopleRoutes } from "./routes/people.js";
import { guestFlowReplayRoutes } from "./routes/guest-flow-replay.js";
import { captureIntakeRoutes } from "./routes/capture-intake.js";
import { eventArchitectRoutes } from "./routes/event-architect.js";
import { eventMissionEventRoutes, eventMissionRoutes } from "./routes/event-mission-control.js";
import { onboardingRoutes } from "./routes/onboarding.js";
import { opportunityRoutes } from "./routes/opportunities.js";
import { bookingRoutes } from "./routes/bookings.js";
import { calendarRoutes } from "./routes/calendar.js";
import { roomLayoutTimelineRoutes } from "./routes/room-layout-timeline.js";
import { phaseLayoutSnapshotRoutes } from "./routes/phase-layout-snapshots.js";
import { proposalRoutes, proposalShareRoutes, publicProposalRoutes } from "./routes/proposals.js";
import { quoteRoutes } from "./routes/quotes.js";
import {
  adminReconstructionFoundryRoutes,
  publicReconstructionReleaseRoutes,
} from "./routes/reconstruction-foundry.js";
import { adminFoundryDerivativeRightsRoutes } from "./routes/foundry-derivative-rights.js";
import { FoundryDerivativeExecutionCandidatesService } from "./services/foundry-derivative-execution-candidates.js";
import { FoundryDerivativeRightsCustodyService } from "./services/foundry-derivative-rights-custody.js";
import { createReconstructionFoundryService } from "./services/reconstruction-foundry-integrations.js";
import { registerLayoutSocket } from "./ws/layout-socket.js";
import { registerDiaryLive } from "./ws/diary-live.js";
import websocket from "@fastify/websocket";
import { captureBackgroundError, initSentry, buildSentryCapture } from "./observability/sentry.js";
import { unhandledRejectionHandler } from "./observability/unhandled-rejection.js";
import { apiLoggerOptions, type LogLineStream } from "./observability/health-redaction.js";
import { registerDefaultSubscribers } from "./observability/subscribers.js";
import { registerSecurityHeaders } from "./middleware/security-headers.js";
import { registerRefusedUpgrades } from "./middleware/refused-upgrades.js";
import { registerRequestId } from "./middleware/request-id.js";
import { registerConnectionBudget } from "./middleware/connection-budget.js";
import { registerErrorNormalizer } from "./middleware/error-normalizer.js";
import { registerMetrics } from "./observability/metrics.js";
import { registerJobWorkerHealth } from "./services/jobs/health.js";
import { jobLoggerFrom, startJobs } from "./services/jobs/runtime.js";

/**
 * How long the job worker waits for its running HANDLER when the server stops.
 * Every handler's own limit is at most 15 seconds, so this grace is never what
 * ends one: a handler that does not answer is ended by its limit and recorded
 * as a failed try. Recording a result afterwards can take up to the worker's
 * database-call limit (10 seconds, and once more on its retry), so on a
 * database slower than that the shutdown's hard stop (SHUTDOWN_GRACE_MS, 25
 * seconds) can come first; the job then comes back as a lost claim.
 */
const JOB_WORKER_STOP_GRACE_MS = 18_000;

/** Fastify's connectionTimeout, Node's socket idle timeout: a request that
 *  says nothing this long has its socket dropped, and the person meets the
 *  proxy's error. A request's budget for database waits ends a whole wait
 *  before it (middleware/connection-budget.ts). A pass over every venue and
 *  a draft from the AI provider lift it for their own request
 *  (middleware/long-request.ts). */
const SOCKET_IDLE_TIMEOUT_MS = 30_000;

// ---------------------------------------------------------------------------
// OMNITWIN API — Fastify server entry point
// ---------------------------------------------------------------------------

export interface BuildServerOptions {
  /** Tests only: the production logger, writing its lines here, so a test
   *  reads what the server would log in production (no logger otherwise). */
  readonly logStream?: LogLineStream;
  /** Tests only: the field web vitals route's batch (to write on demand) and
   *  how often it writes. */
  readonly webVitals?: Pick<PublicWebVitalsOptions, "batch" | "flushEveryMs">;
  /** Keep what the sign-in check needs from its provider ready
   *  (middleware/sign-in-ready.ts). Only the server that people use asks for
   *  it: a suite that builds one never asks the provider on a timer. */
  readonly signInReady?: boolean;
}

/** What the server that people use is started with. A value of its own, so that
 *  a test can hold it: without it all would work, and only be slower. */
export const START_OPTIONS: BuildServerOptions = { signInReady: true };

/** Builds and configures the Fastify instance (exported for testing).
 *  Accepts a pre-validated Env so the direct-run entry point can validate
 *  once and pass the result in, avoiding the double-validation on startup. */
export async function buildServer(env: Env = validateEnv(), options: BuildServerOptions = {}): Promise<ReturnType<typeof Fastify>> {

  // Initialise Sentry BEFORE Fastify so its HTTP instrumentation
  // patches the global fetch/http layer before any request handler
  // registers. No-op when SENTRY_DSN is unset.
  await initSentry(env);

  const isTest = process.env["NODE_ENV"] === "test";
  const isDev = process.env["NODE_ENV"] !== "production" && !isTest;

  // ---------------------------------------------------------------------------
  // Fastify instance — explicit production timings + payload ceiling.
  //
  // Defaults are permissive (0 = infinite). Acquisition reviewers
  // check that we pin them explicitly:
  //
  //   bodyLimit         — 2 MiB. Caps the largest JSON payload any
  //                       client can send. Our biggest known payload
  //                       is a configuration with hundreds of placed
  //                       objects; 2 MiB is comfortably above that
  //                       while still stopping an attacker from
  //                       pumping 1 GiB at us.
  //   connectionTimeout — 30s. A socket silent for longer is dropped,
  //                       also one whose request is still being worked
  //                       on; prevents slow-loris keepalives from
  //                       exhausting sockets. A route that works for
  //                       longer lifts it for its own request
  //                       (middleware/long-request.ts,
  //                       routes/hallkeeper-day-sheet.ts).
  //   requestTimeout    — 60s for a client to send its whole request.
  //                       It is no limit on a handler: nothing here
  //                       ends one that is slow to answer.
  //   keepAliveTimeout  —  5s. Faster LB cycle, lower chance of
  //                       dropped requests mid-roll.
  //
  // trustProxy ON — we sit behind Railway's proxy; `request.ip`
  // must read the X-Forwarded-For header for rate-limiting to key
  // on real client IPs. `true` trusts every hop, which would let a
  // client mint fresh limiter buckets by forging the header IF the
  // edge appended rather than replaced it. Measured 2026-08-18 from
  // outside: three requests with one forged value, one with another,
  // one with none, all counted down a single bucket (99→94) — the
  // edge overwrites the header, so the forgery buys nothing.
  // ---------------------------------------------------------------------------
  const server = Fastify({
    // Every logging mode scrubs guests' allergy notes from the finished line,
    // logs request urls without their query string (a client's name, email or
    // phone on the search routes) and errors without query parameters or pg
    // `detail`/`where` (observability/health-redaction.ts and redact.ts).
    logger: options.logStream === undefined
      ? apiLoggerOptions(isDev ? "development" : isTest ? "test" : "production")
      : apiLoggerOptions("production", options.logStream),
    bodyLimit: 2_000_000,
    connectionTimeout: SOCKET_IDLE_TIMEOUT_MS,
    requestTimeout: 60_000,
    keepAliveTimeout: 5_000,
    trustProxy: true,
  });

  // --- Plugins ---

  // Request-ID first so every subsequent log line carries it.
  registerRequestId(server);
  // A refused WebSocket request leaves no connection behind.
  registerRefusedUpgrades(server);
  // Security headers early so they're on every response, including
  // error responses emitted by CORS preflight rejection.
  registerSecurityHeaders(server);
  // Error-envelope normaliser — owns setErrorHandler + setNotFoundHandler
  // so every 4xx/5xx response shares the `{ error, code, details? }`
  // shape. Sentry side-channel callback feeds the capture on 5xx.
  const sentryCapture = await buildSentryCapture(env);
  registerErrorNormalizer(server, {
    onServerError: sentryCapture,
  });
  // Metrics — request-duration histogram + counter, /metrics endpoint
  // gated by METRICS_TOKEN. Registers BEFORE routes so the
  // onRequest/onResponse hooks see every request.
  registerMetrics(server, env.METRICS_TOKEN);

  const allowedOrigins = env.CORS_ORIGINS.split(",").map((s) => s.trim()).filter(Boolean);
  await server.register(cors, {
    origin: allowedOrigins,
    // Browser preflights must include the write verbs used by application routes.
    methods: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    credentials: true,
    // idempotency-replay: T-538 — lets browser clients see whether a keyed
    // diary mutation was deduped (replayed) rather than freshly executed.
    // content-disposition: the name a download is saved under.
    exposedHeaders: ["x-content-sha256", "idempotency-replay", "content-disposition"],
    // The web app is cross-origin and its authenticated JSON calls all need a
    // preflight. Without Access-Control-Max-Age browsers keep one for only
    // about five seconds, so polls and saves paid an extra round trip first.
    // Two hours is Chromium's cap; actual responses still check the origin.
    maxAge: 7200,
  });

  // Rate limiting: per user where signed in, per address otherwise, with each
  // route's own limits (middleware/rate-limits.ts).
  await registerRateLimits(server);

  // Response compression. Railway's edge forwards an encoded body as-is but
  // does not compress API responses itself, so layouts (130 KB for 300
  // objects) and diary calendars (up to ~600 KB) crossed the network raw.
  // JSON and text only: runtime assets are already-compressed binaries served
  // with byte ranges. Brotli quality 4 costs about a millisecond per 130 KB;
  // Node's default of 11 costs ~190 ms. Clients never send compressed bodies,
  // so request decompression stays off. Registered before any route so its
  // per-route hooks attach everywhere.
  await server.register(compress, {
    customTypes: /^text\/(?!event-stream)|(?:\+|\/)json(?:;|$)/u,
    encodings: ["br", "gzip"],
    threshold: 1024,
    brotliOptions: {
      params: {
        [zlibConstants.BROTLI_PARAM_MODE]: zlibConstants.BROTLI_MODE_TEXT,
        [zlibConstants.BROTLI_PARAM_QUALITY]: 4,
      },
    },
    zlibOptions: { level: 6 },
    globalDecompression: false,
  });

  await server.register(rawBody, {
    field: "rawBody",
    global: false,
    runFirst: true,
    encoding: false, // returns Buffer, not string
  });

  // --- Health check ---
  // Returns 200 even if DB is down — this is a process liveness probe.
  //
  // `/health/ready` is Railway's healthcheck path, declared in
  // `.railway/railway.ts` and applied to Railway's stored settings.
  // The routes below follow the Kubernetes / CNCF liveness-vs-readiness
  // convention so the same container can be deployed without rewiring probes:
  //   - `/health/live`  mirrors `/health` (process-alive, do not restart).
  //   - `/health/ready` mirrors `/health/db` (dependency-check, route
  //                     traffic only when green).
  //
  // All three are unauthenticated and rate-limit-allowlisted.

  const liveHandler = async (): Promise<{ status: "ok"; version: string }> => {
    return {
      status: "ok" as const,
      version: process.env["npm_package_version"] ?? "0.0.0",
    };
  };
  server.get("/health", liveHandler);
  server.get("/health/live", liveHandler);

  // --- Version / provenance probe ---
  //
  // `/health/version` returns the package version + git-SHA + build-
  // time so an on-call engineer correlating a Sentry event to a
  // release doesn't have to guess.
  //
  // Two provenance sources, in order of trust:
  //   1. RAILWAY_GIT_COMMIT_SHA — injected by Railway at runtime for a deploy
  //      triggered from the GitHub integration. It names the commit that was
  //      actually built and cannot go stale.
  //   2. GIT_SHA — baked into the image from the Dockerfile's BUILD_GIT_SHA
  //      arg, fed by a service variable the checklist sets before a manual
  //      `railway up` (a CLI upload carries no git metadata). It is a static
  //      variable, so it CAN go stale: production reported a six-week-old SHA
  //      on 2026-09-01 because an 18 Aug GitHub-triggered deploy shipped an
  //      image stamped by hand in July.
  // builtAt is a third source, and the only one the image owns outright: the
  // Dockerfile writes the build time into a file inside the image (see
  // lib/build-stamp.ts), because the BUILD_TIMESTAMP service variable is set by
  // hand and sat at 24 September beside current commits.
  // NOTHING injects these in CI — an earlier version of this comment claimed
  // that, which is why all three fields read "dev"/"0.0.0" in production for
  // months. `npm_package_version` is unset in production because the start
  // command invokes node directly rather than through a pnpm script, hence
  // the APP_VERSION source.
  //
  // Unauthenticated + unrate-limited — `/health*` routes are ops
  // surfaces. Contents are public-safe (commit SHA is not a secret).
  server.get("/health/version", async () => {
    return {
      version: process.env["APP_VERSION"] ?? process.env["npm_package_version"] ?? "0.0.0",
      gitSha: process.env["RAILWAY_GIT_COMMIT_SHA"] ?? process.env["GIT_SHA"] ?? "dev",
      builtAt: readBuildTimestamp(),
      nodeEnv: env.NODE_ENV,
    };
  });

  // --- Observability configuration probe ---
  //
  // Public-safe operational status only. This endpoint never returns DSNs,
  // tokens, project IDs, or provider account details; it exists so on-call
  // operators can tell whether error capture and metrics are deliberately
  // configured or still waiting on external env setup.
  server.get("/health/observability", async () => {
    const sentryConfigured = env.SENTRY_DSN !== undefined && env.SENTRY_DSN.length > 0;
    const metricsConfigured = env.METRICS_TOKEN !== undefined && env.METRICS_TOKEN.length > 0;

    return {
      status: "ok" as const,
      generatedAt: new Date().toISOString(),
      sentry: {
        configured: sentryConfigured,
        status: sentryConfigured ? "configured" as const : "missing_env" as const,
        environment: env.SENTRY_ENVIRONMENT ?? env.NODE_ENV,
        tracesSampleRate: env.SENTRY_TRACES_SAMPLE_RATE,
      },
      metrics: {
        configured: metricsConfigured,
        status: metricsConfigured ? "configured" as const : "missing_env" as const,
        endpoint: "/metrics",
      },
      uptime: {
        status: "external_monitor_required" as const,
        probes: ["/health/live", "/health/ready", "/health/observability"],
      },
    };
  });

  // --- Database ---
  // A person's request has one budget for all its waits in a full pool, begun
  // once its body is in and ending a whole wait before its socket would be
  // dropped, a person's wait (10 s) at most each time; then it is answered 503
  // (db/connection-wait.ts, middleware/connection-budget.ts). What runs
  // outside a request, or after its answer, takes the pool's own limit, a
  // minute. One line when requests begin to be refused and one when they are
  // answered again.
  registerConnectionBudget(server, { socketTimeoutMs: SOCKET_IDLE_TIMEOUT_MS });
  const connection = createDbConnection(env.DATABASE_URL, {
    onConnectionWait: (event) => {
      if (event.kind === "refusing") {
        server.log.error({ event: "db.connection_wait.refusing", code: event.code, limitMs: event.limitMs, ...event.counts },
          event.limitMs === 0
            ? "Requests are refused: their time for waiting had run out while the pool was full"
            : "Requests are refused: no database connection came within the limit");
      } else {
        server.log.info({ event: "db.connection_wait.answering", refused: event.refused, forMs: event.forMs },
          "Requests are answered again");
      }
    },
  });
  const db = connection.db;
  server.addHook("onClose", async () => { await connection.close(); });

  // --- The job list (T-702) ---
  // Behind JOBS_WORKER, which ships unset (off): then this builds the list of kinds,
  // adds no hook and runs nothing. On, the worker must stop before the pool
  // closes, so that what it writes for the job it is running (done, a failed
  // try, or the job handed back) still reaches the database. Fastify 5.12
  // runs onClose hooks through avvio, last registered first and one at a
  // time, so this hook, added after the pool's, ends before the pool's
  // begins. It runs preClose hooks before it stops listening, so the stop
  // begins there, while requests still drain; a preClose hook on the root
  // runs once (each plugin context starts with its own empty list), and a
  // second call of `stop` is the same stop. `stop` never rejects, so the hook
  // may leave it running. The grace is explained at JOB_WORKER_STOP_GRACE_MS.
  const jobs = await startJobs({ db, env, logger: jobLoggerFrom(server.log) });
  if (jobs.worker !== null) {
    server.addHook("preClose", (done) => {
      void jobs.stop(JOB_WORKER_STOP_GRACE_MS);
      done();
    });
    server.addHook("onClose", async () => { await jobs.stop(JOB_WORKER_STOP_GRACE_MS); });
  }

  const reconstructionFoundryService = createReconstructionFoundryService(db, env);
  const foundryDerivativeRightsCustodyService =
    new FoundryDerivativeRightsCustodyService(db);
  const foundryDerivativeExecutionCandidatesService =
    new FoundryDerivativeExecutionCandidatesService(db);

  // --- DB-probe health check ---
  // Separate from /health so process liveness stays DB-independent.
  // Railway probes `/health/ready`, which points here, so deploy traffic
  // only routes once the API can reach the database. This endpoint is also
  // for ops/monitoring: alarms fire when the API is up but the DB is
  // unreachable (a partial-outage state that /health cannot distinguish from
  // "everything fine"). Returns 200 on success, 503 with a structured error
  // code on failure.
  //
  // Both checks answer within HEALTH_PROBE_MS whatever the pool is doing, a
  // second more when a connection came only at the end (T-889): 503
  // DB_POOL_FULL when every connection is in use and none came free, 503
  // DB_UNREACHABLE when no connection could be made or SELECT 1 did not
  // answer. Asked however often, each path holds one connection at most, and
  // adds at most one waiter to a full pool's queue (db/client.ts, prober).
  // The messages say what kind of failure it was, in fixed words and the
  // driver's code (db/unreachable-reason.ts): a driver's own message can name
  // the database's user or host.
  type Degraded = { status: "degraded"; code: "DB_UNREACHABLE" | "DB_POOL_FULL" | "MIGRATIONS_UNREADABLE"; message: string };
  type Failed = Exclude<ProbeOutcome<unknown>, { status: "ok" }>;
  const degraded = (outcome: Failed): Degraded => {
    if (outcome.status === "pool-full") {
      return { status: "degraded", code: "DB_POOL_FULL", message: `Every database connection is in use and none came free within ${String(HEALTH_PROBE_MS / 1000)} s.` };
    }
    if (outcome.status === "read-failed") {
      return { status: "degraded", code: "MIGRATIONS_UNREADABLE", message: `The database answers, but its record of applied migrations could not be read: ${describeFailure(outcome.error)}.` };
    }
    return { status: "degraded", code: "DB_UNREACHABLE", message: unreachableWords(outcome.error, HEALTH_PROBE_MS / 1000) };
  };
  const reachability = connection.prober(() => Promise.resolve(null));
  const dbProbe = async (_request: unknown, reply: { status: (n: number) => void }): Promise<{ status: "ok" } | Degraded> => {
    const outcome = await reachability();
    if (outcome.status === "ok") return { status: "ok" as const };
    reply.status(503);
    return degraded(outcome);
  };
  server.get("/health/db", dbProbe);

  // --- Readiness: reachable, then migrated (T-653) ---
  // Railway activates a new deployment only once `/health/ready` answers 2xx
  // and keeps the previous container live until then, while the Deploy
  // workflow applies migrations only after master CI, minutes after Railway
  // has built the image. Refusing while the journal this image ships is ahead
  // of drizzle.__drizzle_migrations holds the switch until the migration
  // lands (docs/operations/deploy-flow-current.md). A server that cannot read
  // its own journal never boots, so it can never claim readiness by accident.
  // SELECT 1 and the migrations read share one connection and one limit.
  const bundledJournal = await loadBundledJournal();
  const readiness = connection.prober((session) => readMigrationReadiness(session, bundledJournal));
  const readinessProbe = async (request: FastifyRequest, reply: { status: (n: number) => void }): Promise<
    | { status: "ok"; migrations: { applied: number; local: number } }
    | Degraded
    | { status: "degraded"; code: "MIGRATIONS_PENDING"; message: string; pendingTags: readonly string[]; migrations: { applied: number; local: number } }
  > => {
    const outcome = await readiness();
    // The migrations read failed after SELECT 1 answered. A server that cannot
    // tell whether it is migrated is not ready, and the failure is reported.
    if (outcome.status === "read-failed") {
      reportFailureAfterWrite(request.log, outcome.error, {
        event: "health.migrations_unreadable",
        message: "The record of applied migrations could not be read",
        fields: {},
        tags: { "health.probe": "ready" },
      });
    }
    if (outcome.status !== "ok") {
      reply.status(503);
      return degraded(outcome);
    }
    const migrations = { applied: outcome.value.applied, local: outcome.value.local };
    if (outcome.value.pendingTags.length > 0) {
      reply.status(503);
      return {
        status: "degraded" as const,
        code: "MIGRATIONS_PENDING",
        message: `${String(outcome.value.pendingTags.length)} bundled migration(s) not yet applied; waiting for the Deploy workflow.`,
        pendingTags: outcome.value.pendingTags,
        migrations,
      };
    }
    return { status: "ok" as const, migrations };
  };
  server.get("/health/ready", readinessProbe);

  // --- The job list's worker, from memory (T-702) ---
  // GET /health/worker: 200 { worker: "off" } while JOBS_WORKER is off; with
  // it on, { worker: "on", started, well }, with 503 when it has a fault, has
  // overslept its wake or is stuck in a handler. Nothing else is public: the
  // full status is in Stuck work. Never touches the database.
  registerJobWorkerHealth(server);

  // Inject DB into auth middleware for Clerk user lookups
  setAuthDb(db);
  if (options.signInReady === true && env.CLERK_SECRET_KEY !== undefined) {
    const stop = startSignInReady({ db, log: server.log, ...clerkTokenVerificationOptions(env.CLERK_SECRET_KEY) });
    server.addHook("onClose", (_instance, done) => { stop(); done(); });
  }

  // T-656: every model call is held to its venue's monthly AI allowance and
  // recorded in the AI usage ledger. One meter serves every AI route.
  const aiUsage = venueAllowanceMeter(db, env, server.log);

  // --- Routes ---
  await server.register(venueRoutes, { db, prefix: "/venues" });
  // Goal 19 S7: the devices that ask to be told.
  await server.register(pushRoutes, { db, prefix: "/push" });
  // T-647: the weather over a venue: the Met Office forecast when it can be
  // served, otherwise the committed HadUK-Grid monthly normals for the venue's
  // 1 km cell (a venue in a cell with no file answers 503 SKY_UNAVAILABLE).
  await server.register(venueSkyRoutes, {
    store: drizzleVenueLocationStore(db),
    sky: createVenueSkyService({ apiKey: env.MET_OFFICE_BPF_API_KEY, normals: SKY_NORMALS, logger: server.log }),
    prefix: "/venues",
  });
  await server.register(venueInventoryRoutes, { db, prefix: "/venues" });
  await server.register(inventoryReservationsRoutes, { db, prefix: "/venues" });
  await server.register(spaceRoutes, { db, prefix: "/venues/:venueId/spaces" });
  await server.register(configurationRoutes, { db, prefix: "/configurations" });
  await server.register(placedObjectRoutes, { db, prefix: "/configurations/:configId/objects" });
  await server.register(actionLogRoutes, { db, prefix: "/configurations/:configId/actions" });
  await server.register(enquiryRoutes, { db, prefix: "/enquiries" });
  // Replies the venue's team sends from the Enquiries desk, and what became of a decision's email (T-1025).
  await server.register(enquiryRepliesRoutes, { db, prefix: "/enquiries" });
  // A caller's sentence read into an enquiry's fields for the venue's own team; writes nothing (T-941).
  await server.register(enquiryIntakeRoutes, { db, prefix: "/venues" });
  await server.register(uploadRoutes, { db, env, prefix: "/uploads" });
  await server.register(pricingRuleRoutes, { db, prefix: "/venues/:venueId/pricing" });
  await server.register(pricingDeskRoutes, { db, prefix: "/venues/:venueId/pricing-desk" });
  // The competitor watch (17 Oct 2026): a dated notebook beside the price list;
  // nothing in it is read by the suggestions or sets a price.
  await server.register(competitorWatchRoutes, { db, prefix: "/venues/:venueId/competitor-watch" });
  await server.register(turnaroundRuleRoutes, { db, prefix: "/venues/:venueId/turnaround-rules" });
  // Which rooms' dates the public may read (Blake, 17 October 2026).
  await server.register(forwardBookRoutes, { db, prefix: "/venues/:venueId/forward-book" });
  // The venue's own terms, which every agreement that prepares itself takes (T-1115).
  await server.register(venueContractTermsRoutes, { db, prefix: "/venues" });
  await server.register(billingDetailsRoutes, { db, prefix: "/venues/:venueId/billing-details" });
  await server.register(paymentPlanRoutes, { db, prefix: "/venues/:venueId/payment-plan" });
  await server.register(confirmRuleRoutes, { db, prefix: "/venues/:venueId/confirm-rule" });
  await server.register(holdRuleRoutes, { db, prefix: "/venues/:venueId/hold-rule" });
  // Which departments are told an event's guest numbers (T-NNN).
  await server.register(numbersToldRoutes, { db, prefix: "/venues/:venueId/numbers-told" });
  await server.register(proposalTemplateRoutes, { db, prefix: "/venues/:venueId/proposal-templates" });
  await server.register(rotaRoutes, { db, prefix: "/venues/:venueId/rota" });
  // The venue team: venue administrators invite their own staff (Plan 19 L1).
  await server.register(venueTeamRoutes, { db, prefix: "/venues/:venueId/team" });
  await server.register(referenceLoadoutRoutes, { db, env, prefix: "/venues/:venueId/spaces/:spaceId/loadouts" });
  await server.register(referencePhotoRoutes, { db, prefix: "/loadouts/:loadoutId/photos" });
  // A plan is made here as rows and by POST /plans as a document, and one
  // limiter counts both: each would otherwise have an allowance of its own.
  const makeLimit = server.rateLimit(PLAN_MAKING_LIMIT);
  await server.register(publicConfigRoutes, { db, createLimit: makeLimit, prefix: "/public" });
  // A visitor's view-only links (fix-first item 11): the organiser makes and
  // stops them with the plan's id; a recipient only reads through the token.
  await server.register(publicPlanViewRoutes, { db, prefix: "/public" });
  // A plan's six-character code is tried on either of these, and one limiter
  // counts both: each would otherwise have an allowance of its own.
  const codeLimit = server.rateLimit(PLAN_CODE_LIMIT);
  await server.register(layoutRoutes, { db, codeLimit, prefix: "/layouts" });
  // Opening a plan with one read, with an account or without (T-925), and
  // making and saving one that is kept as a document, when the switches in the
  // database say that saving is open (T-926).
  await server.register(planRoutes, { db, codeLimit, makeLimit, saving: documentSaving(db), prefix: "/plans" });
  await server.register(publicEnquiryRoutes, { db, prefix: "/public" });
  await server.register(publicWebVitalsRoutes, { db, prefix: "/public", ...options.webVitals });
  await server.register(publicQuizRunRoutes, { store: drizzleQuizRunStore(db), prefix: "/public" });
  // One Living Record: a printed sheet's QR asks "is this copy current?" —
  // version state only, no sign-in, no content.
  await server.register(publicSheetCheckRoutes, {
    check: (query) => resolveSheetPaperCheck(db, query),
    prefix: "/public",
  });
  // T-649: the public, read-only MCP endpoint at /mcp (Blake, 8 Oct 2026:
  // "Yes, read-only" — venue facts, published capacities, free/held/busy
  // dates only; a date with only a provisional hold says "held, enquire").
  await server.register(publicMcpRoutes, { db, corsOrigins: allowedOrigins });
  await server.register(claimConfigRoutes, { db, prefix: "/configurations" });
  await server.register(authRoutes, { prefix: "/auth" });
  await server.register(clientRoutes, { db, prefix: "/clients" });
  // A client's remembered allergy notes, for their own account only.
  await server.register(dietaryMemoryRoutes, { db, prefix: "/account/dietary-notes" });
  await server.register(adminRoutes, { db, uploadObjects: uploadObjectStore(env), prefix: "/admin" });
  // Stuck work (T-702): the dead jobs of the job list, for platform administrators.
  await server.register(adminJobsRoutes, { db, registry: jobs.registry, prefix: "/admin/jobs" });
  await server.register(adminAssetRoutes, { db, env, prefix: "/admin/assets" });
  await server.register(runtimePackagePreviewRoutes, { db, env, prefix: "/admin/assets" });
  await server.register(adminReconstructionFoundryRoutes, {
    service: reconstructionFoundryService,
    prefix: "/admin/reconstruction-foundry",
  });
  await server.register(adminFoundryDerivativeRightsRoutes, {
    service: foundryDerivativeRightsCustodyService,
    executionCandidatesService: foundryDerivativeExecutionCandidatesService,
    prefix: "/admin/reconstruction-foundry/derivative-rights",
  });
  await server.register(webhookRoutes, { db, prefix: "/webhooks" });
  // Deposits (Plan 19 L5): off without the Stripe variables; refused, with a
  // logged reason, for any key that is not a test key (env.ts refuses it at
  // startup first).
  const depositPayments = depositPaymentsFrom(env);
  if (depositPayments.status === "refused") server.log.error({ event: "stripe.payments_refused", reason: depositPayments.reason }, "Deposits are refused");
  await server.register(stripeWebhookRoutes, { db, payments: depositPayments, prefix: "/webhooks" });
  await server.register(hallkeeperSheetRoutes, { db, prefix: "/hallkeeper" });
  await server.register(hallkeeperDaySheetRoutes, { db, prefix: "/hallkeeper" });
  await server.register(nextSetupSheetRoutes, { db, prefix: "/hallkeeper" });
  await server.register(configurationReviewRoutes, { db, prefix: "/configurations" });
  await server.register(assetRoutes, { db, env, prefix: "/assets" });
  await server.register(publicReconstructionReleaseRoutes, {
    service: reconstructionFoundryService,
    prefix: "/assets/reconstruction-releases",
  });
  await server.register(integrationRoutes, { db, prefix: "/integrations" });
  await server.register(embedConfigRoutes, { db, prefix: "/embed-configs" });
  await server.register(crmRoutes, { db, prefix: "/crm" });
  await server.register(peopleRoutes, { db, prefix: "/people" });
  await server.register(guestFlowReplayRoutes, { db, prefix: "/guest-flow" });
  await server.register(captureIntakeRoutes, {
    inspectionPath: env.CAPTURE_INTAKE_INSPECTION_PATH,
    stageManifestPath: env.CAPTURE_INTAKE_STAGE_MANIFEST_PATH,
  });
  await server.register(onboardingRoutes, { db, prefix: "/onboarding" });
  await server.register(opportunityRoutes, { db, prefix: "/opportunities" });
  await server.register(bookingRoutes, { db, prefix: "/bookings" });
  await server.register(calendarRoutes, { db, prefix: "/calendar" });
  await server.register(roomLayoutTimelineRoutes, { db, prefix: "/calendar" });
  await server.register(eventRoutes, { db, prefix: "/events" });
  await server.register(clientEventScheduleRoutes, { db, prefix: "/events" });
  await server.register(eventParticipationRoutes, { db, prefix: "/events" });
  await server.register(eventInvitationRoutes, { db, prefix: "/me/event-invitations" });
  await server.register(eventPlanningContextRoutes, { db, prefix: "/events" });
  await server.register(clientHomeRoutes, { db, prefix: "/client-home" });
  await server.register(windowProposalRoutes, { db, prefix: "/events" });
  await server.register(roomDayRoutes, { db, prefix: "/events" });
  await server.register(phaseLayoutSnapshotRoutes, { db, prefix: "/events" });
  await server.register(eventPlanLifecycleRoutes, { db, prefix: "/events" });
  await server.register(eventNumbersSeenRoutes, { db, prefix: "/events" });
  await server.register(notificationRoutes, { db, prefix: "/notifications" });
  await server.register(venueRequestRoutes, { db, prefix: "/venues" });
  await server.register(requestRoutes, { db, prefix: "/requests" });
  await server.register(venueObservationRoutes, { db, prefix: "/venues" });
  // Supplier arrivals on the Day Board: the office enters them, the floor marks the door (T-692).
  await server.register(supplierArrivalRoutes, { db, prefix: "/venues" });
  // A call or a note, kept on whatever it is about (T-1023).
  await server.register(noteRoutes, { db, prefix: "/venues" });
  // Opening and lock-up: the venue's own checks, ticked each day on the Day Board (T-693).
  await server.register(buildingCheckRoutes, { db, prefix: "/venues" });
  await server.register(nightCloseRoutes, { db, env, prefix: "/venues" });
  await server.register(venueThreadRoutes, { db, prefix: "/venues" });
  await server.register(aiUsageRoutes, { db, env, prefix: "/venues" });
  await server.register(threadRoutes, { db, prefix: "/threads" });
  await server.register(messageRoutes, { db, prefix: "/messages" });
  await server.register(clientConversationRoutes, { db, prefix: "/events" });
  await server.register(eventDayEventRoutes, { db, prefix: "/events" });
  await server.register(eventMissionEventRoutes, { db, prefix: "/events" });
  await server.register(eventMissionRoutes, { db, prefix: "/event-missions" });
  await server.register(eventArchitectRoutes, { db, env, aiUsage, prefix: "/event-architect" });
  await server.register(eventRevenueRoutes, { db, prefix: "/events" });
  await server.register(eventPhaseRoutes, { db, prefix: "/event-phases" });
  await server.register(eventDayOpsTaskRoutes, { db, prefix: "/ops-tasks" });
  await server.register(evidencePackRoutes, { db, prefix: "/evidence-packs" });
  await server.register(evidenceItemRoutes, { db, prefix: "/evidence" });
  await server.register(reviewGateRoutes, { db, prefix: "/review-gates" });
  await server.register(truthModeRoutes, { db, prefix: "/truth-mode" });
  await server.register(opsHandoffRoutes, { db, prefix: "/ops" });
  await server.register(supplierCoordinationRoutes, { db, prefix: "/supplier-coordination" });
  await server.register(webhookOutboundRoutes, { db, prefix: "/webhooks" });
  await server.register(revenueScenarioRoutes, { db, prefix: "/revenue-scenarios" });
  await server.register(analyticsRoutes, { db, prefix: "/analytics" });
  // C1: AI on without its allow lists fails closed (on for no venue). Said
  // loudly at boot, not refused, so a forgotten variable never blocks a deploy.
  const missingAiLists = missingAccessLists(env);
  if (missingAiLists.length > 0) {
    server.log.warn({ missing: missingAiLists }, `AI_ASSISTANT_ENABLED is true but ${missingAiLists.join(" and ")} ${missingAiLists.length === 1 ? "is" : "are"} unset: AI drafts are off for every venue until set (docs/operations/ai-pilot-switch-on.md)`);
  }
  // Said at boot, not refused, so a mistyped variable never blocks a deploy.
  for (const warning of environmentWarnings(env)) server.log.warn(warning);
  await server.register(aiAssistantRoutes, { env, db, aiUsage, prefix: "/ai" });
  await server.register(proposalRoutes, { db, prefix: "/proposals" });
  await server.register(proposalMessageDraftRoutes, { db, env, aiUsage, prefix: "/proposals" });
  await server.register(enquirySummaryDraftRoutes, { db, env, aiUsage, prefix: "/enquiries" });
  await server.register(decisionRoutes, { db, prefix: "/decisions" });
  await server.register(quoteRoutes, { db, prefix: "/quotes" });
  await server.register(proposalShareRoutes, { db, prefix: "/proposal-share" });
  // Deposits on an accepted proposal (Plan 19 L5), Stripe test mode only.
  await server.register(proposalDepositRoutes, { db, payments: depositPayments, prefix: "/proposals" });
  await server.register(proposalShareDepositRoutes, { db, payments: depositPayments, prefix: "/proposal-share" });
  await server.register(proposalPaymentRoutes, { db, payments: depositPayments, prefix: "/proposals" });
  await server.register(proposalSharePaymentRoutes, { db, prefix: "/proposal-share" });
  // The contract and its simple electronic signature (Plan 19 L5).
  await server.register(proposalContractRoutes, { db, prefix: "/proposals" });
  await server.register(proposalShareContractRoutes, { db, prefix: "/proposal-share" });
  // Where an accepted proposal's agreement stands, and signatures the venue writes down (T-1115).
  await server.register(proposalAgreementRoutes, { db, prefix: "/proposals" });
  await server.register(proposalShareAgreementRoutes, { db, prefix: "/proposal-share" });
  await server.register(supplierShareRoutes, { db, prefix: "/supplier-share" });
  await server.register(publicProposalRoutes, { db, prefix: "/public" });

  // --- WebSocket ---
  // Keep the websocket plugin and its route in one encapsulated scope. When
  // registered on the root instance, Fastify inherits the plugin's preClose
  // hook into every existing plugin context; one shutdown then calls the same
  // WebSocketServer.close() dozens of times. Scoping retains the plugin-owned
  // upgrade-listener cleanup and gives the websocket server one close hook.
  await server.register(async (websocketScope) => {
    // 1 MiB per message: a live-op frame is capped at 128 KB; ws's own default
    // is 100 MiB.
    await websocketScope.register(websocket, { options: { maxPayload: 1024 * 1024 } });
    // At shutdown the plugin asks every client to close. One that is asleep
    // (a laptop's lid is down) never answers, and ws waits 30 s for it: longer
    // than SHUTDOWN_GRACE_MS, so the last writes (the web vitals batch) were
    // cut off. Whoever has not answered in time is let go.
    websocketScope.addHook("preClose", (done) => {
      setTimeout(() => {
        for (const client of websocketScope.websocketServer.clients) client.terminate();
      }, SOCKET_CLOSE_GRACE_MS).unref();
      done();
    });
    await registerLayoutSocket(websocketScope, db);
    await registerDiaryLive(websocketScope, db);
  });

  // Register default event-bus subscribers (structured-logging /
  // audit observers). Additional subscribers can attach at any time.
  registerDefaultSubscribers(server.log);

  return server;
}

// --- Start server (only when run directly, not imported) ---

/** The API's hard stop after SIGTERM or SIGINT: past it the process exits 1,
 *  whatever is still closing (Railway's own kill waits 30 s, #420). Exported
 *  so a test can hold the web vitals batch's closing write, and the time it
 *  leaves requests in flight, inside it (web-vitals-postgres.test.ts). */
export const SHUTDOWN_GRACE_MS = 25_000;

/** How long a WebSocket client has to answer the server's goodbye. */
const SOCKET_CLOSE_GRACE_MS = 3_000;

const isDirectRun = process.argv[1]?.endsWith("index.ts") === true ||
                    process.argv[1]?.endsWith("index.js") === true;

if (isDirectRun) {
  const env = validateEnv();
  const server = await buildServer(env, START_OPTIONS);

  try {
    await server.listen({ port: env.PORT, host: "0.0.0.0" });
    server.log.info({ event: "native-image-runtime", source: process.env["RAILWAY_GIT_COMMIT_SHA"] ?? process.env["GIT_SHA"] ?? "dev",
      runtime: getImageDecoderRuntime() }, "Loaded image decoder runtime");
    server.log.info(`VenViewer API listening on port ${String(env.PORT)}`);
  } catch (err) {
    server.log.error({ err }, "the server could not start");
    process.exit(1);
  }

  // ---------------------------------------------------------------------------
  // Graceful shutdown
  //
  // Orchestrators (Railway, Kubernetes) deliver SIGTERM before SIGKILL to
  // give the app a chance to finish in-flight work. Without an explicit
  // handler, Node terminates abruptly — requests are dropped, DB
  // connections are left dangling, and clients see sporadic 502s during
  // rollouts.
  //
  // Steps:
  //   1. Log the signal so operators can correlate shutdown with
  //      deployment events.
  //   2. Call `server.close()` — stops accepting new connections and
  //      drains in-flight requests using Fastify's internal tracking.
  //   3. Hard-abort after SHUTDOWN_GRACE_MS (25 s) so a stuck request
  //      doesn't block the platform's KILL timer (orchestrators typically
  //      give 30s).
  //   4. Re-raise the exit code so container runtimes see the expected
  //      signal exit.
  // ---------------------------------------------------------------------------
  let shuttingDown = false;
  const shutdown = (signal: NodeJS.Signals): void => {
    if (shuttingDown) return;
    shuttingDown = true;
    server.log.info({ signal }, "shutdown signal received — draining");

    const hardStopTimer = setTimeout(() => {
      server.log.error({ signal, graceMs: SHUTDOWN_GRACE_MS }, "shutdown grace exceeded — exiting forcefully");
      process.exit(1);
    }, SHUTDOWN_GRACE_MS);
    // Allow Node to exit if everything else is done, without waiting
    // for this timer to fire.
    hardStopTimer.unref();

    server
      .close()
      .then(() => {
        server.log.info({ signal }, "drain complete — exiting");
        clearTimeout(hardStopTimer);
        // Convention: SIGTERM → 143, SIGINT → 130.
        process.exit(signal === "SIGINT" ? 130 : 143);
      })
      .catch((err: unknown) => {
        server.log.error({ err, signal }, "error during drain");
        clearTimeout(hardStopTimer);
        process.exit(1);
      });
  };

  process.on("SIGTERM", () => { shutdown("SIGTERM"); });
  process.on("SIGINT", () => { shutdown("SIGINT"); });
  process.on("unhandledRejection", unhandledRejectionHandler({
    log: (fields, message) => { server.log.error(fields, message); },
    report: captureBackgroundError,
  }));
}
