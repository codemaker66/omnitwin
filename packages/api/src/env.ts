import { z } from "zod";
import { createPublicKey } from "node:crypto";
import { AIUsageFeatureSchema, UserRoleSchema } from "@omnitwin/types";
import { isStripeTestSecretKey } from "./services/payments/stripe-mode.js";

// ---------------------------------------------------------------------------
// Zod-validated environment variables — fail fast on startup if missing
//
// Production-required variables (including Clerk credentials and the private
// reviewed-runtime and private-upload storage connections)
// are .optional() at the schema level so dev/test environments without
// Clerk configured can still boot. The cross-field check below enforces
// them ONLY when NODE_ENV === "production". This is the "fail fast in
// prod, permissive in dev" pattern.
// ---------------------------------------------------------------------------

/** A comma-separated list of at least one `item`; spaces around each are
 *  ignored and repeats are dropped. An empty list is refused, not read as "none". */
function commaList<T extends z.ZodType<unknown, string>>(item: T) {
  return z.string()
    .transform((text) => text.split(",").map((part) => part.trim()).filter((part) => part !== ""))
    .pipe(z.array(item).min(1, "must list at least one value, separated by commas"))
    // After each value is read, so "A" and "a" are one id once both are lower case.
    .transform((values) => [...new Set(values)]);
}

/** Whether an address names a database at the hosting provider, not one on this machine or in a test's own network. */
function isHostedDatabase(url: string): boolean {
  try {
    return new URL(url).hostname.toLowerCase().endsWith(".neon.tech");
  } catch {
    return false;
  }
}

const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  PORT: z.coerce.number().int().positive().default(3001),
  // Clerk — auth provider. The publishable key is the web app's setting.
  CLERK_SECRET_KEY: z.string().min(1).optional(),
  CLERK_WEBHOOK_SECRET: z.string().min(1).optional(),
  // T-1041: a wrong value of this, TWIN_PUBLIC_VENUE_SLUGS, EMAIL_REPLY_TO or
  // LEGACY_PROPOSAL_SHARE_CODE_SUNSET is never refused, so none of them stops a
  // server that starts today. Where one of the last three cannot be read, or
  // names no venue at all, the log says so at start-up (environmentWarnings,
  // below).
  //
  // The public key that checks a sign-in here, without asking Clerk for it. A
  // wrong one shows itself at the first sign-in.
  CLERK_JWT_KEY: z.string().optional(),
  // Optional auth domain policy. Empty by default: invitation/pre-provisioned
  // users remain the primary access path.
  VENVIEWER_APPROVED_AUTH_DOMAINS: z.string().min(1).optional(),
  VENVIEWER_APPROVED_AUTH_DOMAIN_ROLE: UserRoleSchema.default("planner"),
  VENVIEWER_APPROVED_AUTH_DOMAIN_VENUE_ID: z.uuid().optional(),
  // Email — Resend (optional — logs to console if not set)
  RESEND_API_KEY: z.string().min(1).optional(),
  // Web push — VAPID (goal 19 S7). All three or push is off, the way email
  // is off without a Resend key. The subject must be a real mailto: address:
  // Apple's push service refuses a placeholder.
  VAPID_PUBLIC_KEY: z.string().min(1).optional(),
  VAPID_PRIVATE_KEY: z.string().min(1).optional(),
  VAPID_SUBJECT: z.string().regex(/^(mailto:[^@\s]+@[^@\s]+|https:\/\/\S+)$/u).optional(),
  // Who is told when an enquiry comes in at a venue where nobody is emailed
  // about one (no sales, manager or hallkeeper account). One address serves
  // every venue, so it learns which venue and nothing of the guest. Without it
  // nobody is emailed about such an enquiry; the venue's team has its notice in
  // the app either way.
  ENQUIRY_FALLBACK_EMAIL: z.email().optional(),
  // The venues whose public enquiry form is open, as slugs separated by commas.
  // Unset: Trades Hall only. Set but blank: no venue.
  TWIN_PUBLIC_VENUE_SLUGS: z.string().optional(),
  EMAIL_FROM: z.string().min(1).default("VenViewer <notifications@venviewer.com>"),
  // The inbox a reply to one of our emails lands in. Unset or blank: the
  // EMAIL_FROM address.
  EMAIL_REPLY_TO: z.string().optional(),
  // CORS — comma-separated allowed origins (defaults to localhost for dev)
  CORS_ORIGINS: z.string().default("http://localhost:5173,http://localhost:5174"),
  // R2/S3 — optional (uploads disabled if not set)
  R2_ACCOUNT_ID: z.string().min(1).optional(),
  R2_ACCESS_KEY_ID: z.string().min(1).optional(),
  R2_SECRET_ACCESS_KEY: z.string().min(1).optional(),
  R2_BUCKET_NAME: z.string().min(1).optional(),
  R2_PUBLIC_URL: z.url().optional(),
  // Reviewed runtime profiles — private, API-mediated storage only. These
  // credentials must be scoped to this one private bucket. Deliberately no
  // public URL exists: anonymous bytes are released only through API gates.
  RUNTIME_PROFILE_R2_ACCOUNT_ID: z.string().min(1).optional(),
  RUNTIME_PROFILE_R2_ACCESS_KEY_ID: z.string().min(1).optional(),
  RUNTIME_PROFILE_R2_SECRET_ACCESS_KEY: z.string().min(1).optional(),
  RUNTIME_PROFILE_R2_PRIVATE_BUCKET: z.string().regex(/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/u).optional(),
  // Private uploads (venue files, spaces, loadouts, enquiry attachments,
  // competitor-watch captures, the asset catalogue). The R2_* bucket above is served to anyone through its
  // r2.dev URL, so private keys must never land in it. This bucket has no
  // public URL and no custom domain: its objects are readable only through a
  // signed URL, and its credentials must be scoped to this one bucket.
  PRIVATE_UPLOADS_R2_ACCOUNT_ID: z.string().min(1).optional(),
  PRIVATE_UPLOADS_R2_ACCESS_KEY_ID: z.string().min(1).optional(),
  PRIVATE_UPLOADS_R2_SECRET_ACCESS_KEY: z.string().min(1).optional(),
  PRIVATE_UPLOADS_R2_BUCKET: z.string().regex(/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/u).optional(),
  // Reconstruction Foundry — candidates MUST remain in a private bucket;
  // verified releases are copied to a distinct, immutable public bucket.
  FOUNDRY_R2_ACCOUNT_ID: z.string().min(1).optional(),
  FOUNDRY_R2_ACCESS_KEY_ID: z.string().min(1).optional(),
  FOUNDRY_R2_SECRET_ACCESS_KEY: z.string().min(1).optional(),
  FOUNDRY_R2_CANDIDATE_BUCKET: z.string().regex(/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/u).optional(),
  FOUNDRY_R2_RELEASE_BUCKET: z.string().regex(/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/u).optional(),
  FOUNDRY_R2_PUBLIC_URL: z.url().optional(),
  // JSON object mapping a stable key id to an Ed25519 SPKI public key encoded
  // as base64 DER. The API verifies DSSE; it never holds a signing private key.
  FOUNDRY_ED25519_PUBLIC_KEYS_JSON: z.string().min(1).optional(),
  // Frontend URL for email links (defaults to localhost)
  FRONTEND_URL: z.url().optional(),
  // Canonical public API origin used to construct anonymous reviewed-profile
  // member URLs. Never derive public content URLs from Host/forwarded headers.
  PUBLIC_API_ORIGIN: z.url().optional(),
  // When old proposal links (by share code) stop opening. Unset, blank or not a
  // date: the built-in date (legacyShareCodeSunset in routes/proposals.ts).
  LEGACY_PROPOSAL_SHARE_CODE_SUNSET: z.string().optional(),
  // Sentry — error tracking. DSN is optional (disabled if unset); the
  // SDK import itself is lazy so dev/test environments without Sentry
  // configured don't pay the cold-start cost.
  SENTRY_DSN: z.url().optional(),
  SENTRY_ENVIRONMENT: z.string().optional(),
  // The share of requests sent to Sentry as timing records (transactions,
  // with no internet address, identifier or browser details: observability/redact.ts
  // scrubTransaction). The privacy page says "about one request in ten"
  // (LegalPage.tsx, Error diagnostics and Sentry): change both together.
  SENTRY_TRACES_SAMPLE_RATE: z.coerce.number().min(0).max(1).default(0.1),
  // AI assistant — disabled unless explicitly enabled and fully configured.
  // Product code talks to an adapter abstraction; these vars configure the
  // provider behind it, and its key is never returned to a client. The only
  // provider is `anthropic`: with any other name the API starts and drafts are
  // off, saying why (services/ai-assistant.ts).
  AI_ASSISTANT_ENABLED: z.enum(["true", "false"]).default("false"),
  AI_ASSISTANT_PROVIDER: z.string().min(1).max(80).optional(),
  AI_ASSISTANT_MODEL: z.string().min(1).max(120).optional(),
  AI_ASSISTANT_BASE_URL: z.url().optional(),
  AI_ASSISTANT_API_KEY: z.string().min(1).optional(),
  // Anthropic only: the Console workspace for a key not scoped to one.
  AI_ASSISTANT_WORKSPACE_ID: z.string().regex(/^wrkspc_[A-Za-z0-9]+$/u).optional(),
  // T-656: each venue's AI allowance for a UTC calendar month, in US dollars.
  // Every model call reserves its worst-case cost against it before it is
  // made, and is refused with AI_BUDGET_REACHED when the month's recorded
  // spend, the calls in flight and that reservation would pass it. Unset, it
  // is $50 (DEFAULT_AI_VENUE_MONTHLY_BUDGET_USD in services/ai-usage.ts):
  // over a thousand drafts or briefs a venue a month at today's prices, and a
  // hard ceiling on what one venue can cost. AI_ASSISTANT_ENABLED stays the
  // global switch. A value that is not a number from 0.01 to 100,000 stops the
  // API at boot rather than run unbounded.
  AI_VENUE_MONTHLY_BUDGET_USD: z.coerce.number()
    .min(0.01, "AI_VENUE_MONTHLY_BUDGET_USD must be at least 0.01 (US dollars)")
    .max(100_000, "AI_VENUE_MONTHLY_BUDGET_USD must be at most 100000 (US dollars)")
    .optional(),
  // C1, the Trades Hall pilot: which venues have AI drafts, and which drafts.
  // Comma-separated venue ids and draft names (proposal_draft,
  // enquiry_summary, event_brief, ...). With AI_ASSISTANT_ENABLED=true and
  // either list unset, AI is on for no venue and no draft: the API starts,
  // warns at boot and says why in /ai/status (services/ai-access.ts), so a
  // forgotten variable never blocks a deploy and turning AI on can never give
  // drafts to every venue. A list that is set but malformed stops the boot.
  // There is no "every venue" value.
  AI_ASSISTANT_VENUE_IDS: commaList(z.guid("AI_ASSISTANT_VENUE_IDS must hold venue ids separated by commas")
    .transform((id) => id.toLowerCase())).optional(),
  AI_ASSISTANT_FEATURES: commaList(AIUsageFeatureSchema).optional(),
  // Venue sky (T-647) — Met Office Weather DataHub key for the Site-Specific
  // Blended Probabilistic Forecast v2 API, sent as the `apikey` header. A
  // DataHub key belongs to one product subscription, so a key for another
  // product (Global Spot, map images, atmospheric models) is refused. Optional:
  // without it the sky route serves normals marked forecast_not_configured. Never
  // returned to clients or logged.
  MET_OFFICE_BPF_API_KEY: z.string().trim().min(1).optional(),
  // Local/operator-only capture ledgers produced by tools/capture-factory.
  // When absent the protected status route returns an explicit unavailable
  // state; production does not assume a developer workstation path.
  CAPTURE_INTAKE_INSPECTION_PATH: z.string().min(1).optional(),
  CAPTURE_INTAKE_STAGE_MANIFEST_PATH: z.string().min(1).optional(),
  // Prometheus scrape token. When unset, /metrics returns 404 — the
  // endpoint is not even discoverable. Production deployments set
  // this + configure the scraper's Authorization header. Minimum 16
  // chars so a weak token that slips through review is caught here.
  METRICS_TOKEN: z.string().min(16).optional(),
  // Service token for the unattended hold-reminder workflow (T-619). When
  // unset, POST /admin/diary/hold-reminders accepts ONLY a signed-in platform
  // administrator — the scheduled path simply does not exist, never open.
  // 32 characters minimum: the token can trigger a real delivery pass, so a
  // weak value that slips through review is caught here at startup. It must
  // be byte-identical to the GitHub Actions secret of the same name.
  DIARY_CRON_TOKEN: z.string().min(32).optional(),
  // Service token for the competitor watch's page-check workflow, its own
  // secret so the reminder token cannot run it. Unset: only a signed-in
  // platform administrator reaches POST /admin/competitor-watch/page-checks.
  COMPETITOR_WATCH_CRON_TOKEN: z.string().min(32).optional(),
  // Deposits through Stripe Checkout (Plan 19 L5). All three or deposits are
  // off, the way uploads are off without R2. TEST MODE ONLY: the API refuses
  // to start with a secret key that is not a test key (sk_test_…) unless
  // STRIPE_LIVE_PAYMENTS_ALLOWED is "true", which nothing in this lane sets,
  // and every payment route refuses it again (services/payments). The webhook
  // secret is the signing secret of the endpoint at /webhooks/stripe. The
  // slug names the one venue whose Stripe account the key belongs to: another
  // venue's proposals offer no deposit, so no client pays into another
  // venue's account. Never logged and never returned to a client.
  STRIPE_SECRET_KEY: z.string().trim().min(1).optional(),
  STRIPE_WEBHOOK_SECRET: z.string().trim().min(1).optional(),
  STRIPE_DEPOSIT_VENUE_SLUG: z.string().trim().max(100).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/u, "must be a venue slug").optional(),
  STRIPE_LIVE_PAYMENTS_ALLOWED: z.enum(["true", "false"]).optional(),
  // The job list's worker (T-702, services/jobs/runtime.ts). Unset or "off":
  // the API builds the list of kinds and runs nothing. "on": each API process
  // runs one worker, which wakes when work is due, when poked, and at least
  // every JOBS_MAX_SLEEP_MINUTES (on whole multiples of it since the epoch, so
  // every server wakes the database together); unset, the worker's own
  // default of 60. GET /health/worker says which.
  JOBS_WORKER: z.enum(["on", "off"]).optional(),
  JOBS_MAX_SLEEP_MINUTES: z.coerce.number().int().min(1).max(360).optional(),
}).superRefine((env, ctx) => {
  // In test mode the API believes whatever person a caller says they are
  // (middleware/auth.ts). It must never run so beside real people's data: not
  // where the platform deploys it, nor with live sign-in keys, nor on the
  // hosted database.
  if (env.NODE_ENV === "test") {
    const refuse = (path: string, why: string): void => {
      ctx.addIssue({ code: "custom", path: [path], message: `NODE_ENV must not be "test" ${why}: in test mode the API believes whoever a caller says they are` });
    };
    if (env.CLERK_SECRET_KEY?.startsWith("sk_live_") === true) refuse("CLERK_SECRET_KEY", "beside live sign-in keys");
    if ((process.env["RAILWAY_ENVIRONMENT_NAME"] ?? process.env["RAILWAY_ENVIRONMENT"] ?? "") !== "") refuse("NODE_ENV", "on a deployed server");
    if (isHostedDatabase(env.DATABASE_URL)) refuse("DATABASE_URL", "beside the hosted database");
  }
  // Punch list #5: in production, CLERK_WEBHOOK_SECRET MUST be set so
  // the webhook route can verify signatures. The route itself also fails
  // closed without the secret, but production should catch that at startup.
  if (env.NODE_ENV === "production") {
    if (process.env["VITEST"] !== undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["NODE_ENV"],
        message: "VITEST must not be set in production (test auth bypasses must stay disabled)",
      });
    }
    if (env.CLERK_WEBHOOK_SECRET === undefined || env.CLERK_WEBHOOK_SECRET === "") {
      ctx.addIssue({
        code: "custom",
        path: ["CLERK_WEBHOOK_SECRET"],
        message: "CLERK_WEBHOOK_SECRET is required in production (webhook signature verification cannot be skipped)",
      });
    }
    if (env.CLERK_SECRET_KEY === undefined || env.CLERK_SECRET_KEY === "") {
      ctx.addIssue({
        code: "custom",
        path: ["CLERK_SECRET_KEY"],
        message: "CLERK_SECRET_KEY is required in production (auth tokens cannot be verified without it)",
      });
    }
    if (env.FRONTEND_URL === undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["FRONTEND_URL"],
        message: "FRONTEND_URL is required in production (email links will point to localhost without it)",
      });
    }
    if (env.PUBLIC_API_ORIGIN === undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["PUBLIC_API_ORIGIN"],
        message: "PUBLIC_API_ORIGIN is required in production (public runtime URLs must not trust request Host headers)",
      });
    }
    for (const field of [
      "RUNTIME_PROFILE_R2_ACCOUNT_ID",
      "RUNTIME_PROFILE_R2_ACCESS_KEY_ID",
      "RUNTIME_PROFILE_R2_SECRET_ACCESS_KEY",
      "RUNTIME_PROFILE_R2_PRIVATE_BUCKET",
    ] as const) {
      if (env[field] === undefined) {
        ctx.addIssue({
          code: "custom",
          path: [field],
          message: `${field} is required in production (reviewed runtime bytes require dedicated private storage)`,
        });
      }
    }
    for (const field of [
      "PRIVATE_UPLOADS_R2_ACCOUNT_ID",
      "PRIVATE_UPLOADS_R2_ACCESS_KEY_ID",
      "PRIVATE_UPLOADS_R2_SECRET_ACCESS_KEY",
      "PRIVATE_UPLOADS_R2_BUCKET",
    ] as const) {
      if (env[field] === undefined) {
        ctx.addIssue({
          code: "custom",
          path: [field],
          message: `${field} is required in production (private uploads must never share the publicly served bucket)`,
        });
      }
    }
  }

  if (env.PUBLIC_API_ORIGIN !== undefined) {
    const url = new URL(env.PUBLIC_API_ORIGIN);
    if (
      url.protocol !== "https:" ||
      url.username !== "" ||
      url.password !== "" ||
      url.pathname !== "/" ||
      url.search !== "" ||
      url.hash !== ""
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["PUBLIC_API_ORIGIN"],
        message: "PUBLIC_API_ORIGIN must be a clean HTTPS origin without credentials, path, query, or fragment",
      });
    }
  }

  // R2 credential cohesion: if any R2 config is set, all required fields must be set.
  // R2_PUBLIC_URL is included because missing it causes upload failures at request time
  // rather than at startup — see F29 in audit findings.
  const r2Fields = [env.R2_ACCOUNT_ID, env.R2_ACCESS_KEY_ID, env.R2_SECRET_ACCESS_KEY, env.R2_BUCKET_NAME, env.R2_PUBLIC_URL];
  const r2Set = r2Fields.filter((f) => f !== undefined).length;
  if (r2Set > 0 && r2Set < 5) {
    ctx.addIssue({
      code: "custom",
      path: ["R2_ACCOUNT_ID"],
      message: "R2 configuration is incomplete — set all of R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET_NAME, R2_PUBLIC_URL or none",
    });
  }

  const runtimeProfileR2Fields = [
    env.RUNTIME_PROFILE_R2_ACCOUNT_ID,
    env.RUNTIME_PROFILE_R2_ACCESS_KEY_ID,
    env.RUNTIME_PROFILE_R2_SECRET_ACCESS_KEY,
    env.RUNTIME_PROFILE_R2_PRIVATE_BUCKET,
  ];
  const runtimeProfileR2Set = runtimeProfileR2Fields.filter((field) => field !== undefined).length;
  if (runtimeProfileR2Set > 0 && runtimeProfileR2Set < runtimeProfileR2Fields.length) {
    ctx.addIssue({
      code: "custom",
      path: ["RUNTIME_PROFILE_R2_PRIVATE_BUCKET"],
      message: "Runtime-profile R2 configuration is incomplete — set RUNTIME_PROFILE_R2_ACCOUNT_ID, RUNTIME_PROFILE_R2_ACCESS_KEY_ID, RUNTIME_PROFILE_R2_SECRET_ACCESS_KEY, and RUNTIME_PROFILE_R2_PRIVATE_BUCKET together or none",
    });
  }

  if (
    env.RUNTIME_PROFILE_R2_PRIVATE_BUCKET !== undefined &&
    [
      env.R2_BUCKET_NAME,
      env.FOUNDRY_R2_CANDIDATE_BUCKET,
      env.FOUNDRY_R2_RELEASE_BUCKET,
    ].includes(env.RUNTIME_PROFILE_R2_PRIVATE_BUCKET)
  ) {
    ctx.addIssue({
      code: "custom",
      path: ["RUNTIME_PROFILE_R2_PRIVATE_BUCKET"],
      message: "Reviewed runtime profiles require a dedicated private bucket distinct from the legacy upload and Foundry buckets",
    });
  }

  const privateUploadsR2Fields = [
    env.PRIVATE_UPLOADS_R2_ACCOUNT_ID,
    env.PRIVATE_UPLOADS_R2_ACCESS_KEY_ID,
    env.PRIVATE_UPLOADS_R2_SECRET_ACCESS_KEY,
    env.PRIVATE_UPLOADS_R2_BUCKET,
  ];
  const privateUploadsR2Set = privateUploadsR2Fields.filter((field) => field !== undefined).length;
  if (privateUploadsR2Set > 0 && privateUploadsR2Set < privateUploadsR2Fields.length) {
    ctx.addIssue({
      code: "custom",
      path: ["PRIVATE_UPLOADS_R2_BUCKET"],
      message: "Private-upload R2 configuration is incomplete — set PRIVATE_UPLOADS_R2_ACCOUNT_ID, PRIVATE_UPLOADS_R2_ACCESS_KEY_ID, PRIVATE_UPLOADS_R2_SECRET_ACCESS_KEY, and PRIVATE_UPLOADS_R2_BUCKET together or none",
    });
  }
  if (
    env.PRIVATE_UPLOADS_R2_BUCKET !== undefined &&
    [
      env.R2_BUCKET_NAME,
      env.RUNTIME_PROFILE_R2_PRIVATE_BUCKET,
      env.FOUNDRY_R2_CANDIDATE_BUCKET,
      env.FOUNDRY_R2_RELEASE_BUCKET,
    ].includes(env.PRIVATE_UPLOADS_R2_BUCKET)
  ) {
    ctx.addIssue({
      code: "custom",
      path: ["PRIVATE_UPLOADS_R2_BUCKET"],
      message: "Private uploads require a dedicated private bucket distinct from the public upload, runtime-profile and Foundry buckets",
    });
  }
  // The other R2 tokens also live in developer .env files and tile-publishing
  // tools; reusing any of them here would let that token read customer files.
  if (
    env.PRIVATE_UPLOADS_R2_ACCESS_KEY_ID !== undefined &&
    [
      env.R2_ACCESS_KEY_ID,
      env.RUNTIME_PROFILE_R2_ACCESS_KEY_ID,
      env.FOUNDRY_R2_ACCESS_KEY_ID,
    ].includes(env.PRIVATE_UPLOADS_R2_ACCESS_KEY_ID)
  ) {
    ctx.addIssue({
      code: "custom",
      path: ["PRIVATE_UPLOADS_R2_ACCESS_KEY_ID"],
      message: "Private uploads require their own R2 token, scoped to the private bucket, not another bucket's token",
    });
  }

  const foundryFields = [
    env.FOUNDRY_R2_ACCOUNT_ID,
    env.FOUNDRY_R2_ACCESS_KEY_ID,
    env.FOUNDRY_R2_SECRET_ACCESS_KEY,
    env.FOUNDRY_R2_CANDIDATE_BUCKET,
    env.FOUNDRY_R2_RELEASE_BUCKET,
    env.FOUNDRY_R2_PUBLIC_URL,
  ];
  const foundrySet = foundryFields.filter((field) => field !== undefined).length;
  if (foundrySet > 0 && foundrySet < foundryFields.length) {
    ctx.addIssue({
      code: "custom",
      path: ["FOUNDRY_R2_CANDIDATE_BUCKET"],
      message: "Foundry R2 configuration is incomplete — set the three FOUNDRY_R2 credential fields, candidate/release buckets, and public URL together or none",
    });
  }
  if (
    env.FOUNDRY_R2_CANDIDATE_BUCKET !== undefined &&
    (
      env.FOUNDRY_R2_CANDIDATE_BUCKET === env.FOUNDRY_R2_RELEASE_BUCKET ||
      env.FOUNDRY_R2_CANDIDATE_BUCKET === env.R2_BUCKET_NAME
    )
  ) {
    ctx.addIssue({
      code: "custom",
      path: ["FOUNDRY_R2_CANDIDATE_BUCKET"],
      message: "Foundry candidates require a dedicated private bucket distinct from every public release bucket",
    });
  }
  if (
    env.FOUNDRY_R2_RELEASE_BUCKET !== undefined &&
    env.FOUNDRY_R2_RELEASE_BUCKET === env.R2_BUCKET_NAME
  ) {
    ctx.addIssue({
      code: "custom",
      path: ["FOUNDRY_R2_RELEASE_BUCKET"],
      message: "Foundry releases require a dedicated immutable public bucket distinct from the legacy upload bucket",
    });
  }
  if (env.FOUNDRY_R2_PUBLIC_URL !== undefined) {
    const url = new URL(env.FOUNDRY_R2_PUBLIC_URL);
    if (
      url.protocol !== "https:" ||
      url.username !== "" ||
      url.password !== "" ||
      url.search !== "" ||
      url.hash !== ""
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["FOUNDRY_R2_PUBLIC_URL"],
        message: "FOUNDRY_R2_PUBLIC_URL must be a clean HTTPS base URL without credentials, query, or fragment",
      });
    }
  }
  if (env.FOUNDRY_ED25519_PUBLIC_KEYS_JSON !== undefined) {
    try {
      const parsed: unknown = JSON.parse(env.FOUNDRY_ED25519_PUBLIC_KEYS_JSON);
      const keys = z.record(
        z.string().min(1).max(160),
        z.string().regex(/^[A-Za-z0-9+/]+={0,2}$/u, "must be base64-encoded SPKI DER"),
      ).safeParse(parsed);
      if (!keys.success || Object.keys(keys.data).length === 0) {
        ctx.addIssue({
          code: "custom",
          path: ["FOUNDRY_ED25519_PUBLIC_KEYS_JSON"],
          message: "FOUNDRY_ED25519_PUBLIC_KEYS_JSON must be a non-empty JSON object mapping key ids to base64 SPKI public keys",
        });
      } else {
        for (const [keyId, encoded] of Object.entries(keys.data)) {
          try {
            const der = Buffer.from(encoded, "base64");
            if (der.toString("base64") !== encoded) throw new Error("non-canonical base64");
            const publicKey = createPublicKey({ key: der, format: "der", type: "spki" });
            if (publicKey.asymmetricKeyType !== "ed25519") throw new Error("not Ed25519");
            const canonicalDer = Buffer.from(publicKey.export({ format: "der", type: "spki" }));
            if (!canonicalDer.equals(der)) throw new Error("non-canonical SPKI DER");
          } catch {
            ctx.addIssue({
              code: "custom",
              path: ["FOUNDRY_ED25519_PUBLIC_KEYS_JSON", keyId],
              message: "Foundry verification keys must be canonical base64 Ed25519 SPKI DER public keys",
            });
          }
        }
      }
    } catch {
      ctx.addIssue({
        code: "custom",
        path: ["FOUNDRY_ED25519_PUBLIC_KEYS_JSON"],
        message: "FOUNDRY_ED25519_PUBLIC_KEYS_JSON must contain valid JSON",
      });
    }
  }

  const stripeFields = [env.STRIPE_SECRET_KEY, env.STRIPE_WEBHOOK_SECRET, env.STRIPE_DEPOSIT_VENUE_SLUG];
  const stripeSet = stripeFields.filter((field) => field !== undefined).length;
  if (stripeSet > 0 && stripeSet < stripeFields.length) {
    ctx.addIssue({
      code: "custom",
      path: ["STRIPE_SECRET_KEY"],
      message: "Stripe deposit configuration is incomplete — set STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET and STRIPE_DEPOSIT_VENUE_SLUG together or none",
    });
  }
  // The key itself is never echoed: only whether it is a test key.
  if (env.STRIPE_SECRET_KEY !== undefined && !isStripeTestSecretKey(env.STRIPE_SECRET_KEY)
    && env.STRIPE_LIVE_PAYMENTS_ALLOWED !== "true") {
    ctx.addIssue({
      code: "custom",
      path: ["STRIPE_SECRET_KEY"],
      message: "STRIPE_SECRET_KEY is not a Stripe test-mode secret key (sk_test_…). Deposits take no real money, so the API will not start with any other key",
    });
  }
  if (env.STRIPE_WEBHOOK_SECRET !== undefined && !env.STRIPE_WEBHOOK_SECRET.startsWith("whsec_")) {
    ctx.addIssue({
      code: "custom",
      path: ["STRIPE_WEBHOOK_SECRET"],
      message: "STRIPE_WEBHOOK_SECRET must be the endpoint's signing secret (whsec_…)",
    });
  }

  if (env.AI_ASSISTANT_ENABLED === "true") {
    const missingAiFields: string[] = [];
    if (env.AI_ASSISTANT_PROVIDER === undefined) missingAiFields.push("AI_ASSISTANT_PROVIDER");
    if (env.AI_ASSISTANT_MODEL === undefined) missingAiFields.push("AI_ASSISTANT_MODEL");
    if (env.AI_ASSISTANT_API_KEY === undefined) missingAiFields.push("AI_ASSISTANT_API_KEY");
    if (missingAiFields.length > 0) {
      ctx.addIssue({
        code: "custom",
        path: ["AI_ASSISTANT_ENABLED"],
        message: `AI assistant is enabled but missing required provider configuration: ${missingAiFields.join(", ")}`,
      });
    }
  }
});

export type Env = z.infer<typeof EnvSchema>;

/**
 * Validates environment variables and returns a typed object.
 * Throws with a descriptive error if any required variable is missing.
 */
export function validateEnv(raw: Record<string, string | undefined> = process.env): Env {
  const result = EnvSchema.safeParse(raw);
  if (!result.success) {
    const errors = result.error.issues
      .map((issue) => `  ${issue.path.join(".")}: ${issue.message}`)
      .join("\n");
    throw new Error(`Environment validation failed:\n${errors}`);
  }
  return result.data;
}

/** Whether a Reply-To is an address on its own, or `Name <address>`. */
function isReplyAddress(replyTo: string): boolean {
  const named = /^[^<>]+<([^<>]+)>$/u.exec(replyTo)?.[1];
  return z.email().safeParse(named ?? replyTo).success;
}

/** What is set but will not do what it looks like, one sentence each, for the log at start-up. A sentence names the
 *  variable and what happens, and never holds its value. Nothing here stops the API. */
export function environmentWarnings(
  env: Pick<Env, "EMAIL_REPLY_TO" | "TWIN_PUBLIC_VENUE_SLUGS" | "LEGACY_PROPOSAL_SHARE_CODE_SUNSET" | "AI_ASSISTANT_ENABLED" | "AI_ASSISTANT_PROVIDER">,
): readonly string[] {
  const warnings: string[] = [];
  // Each is read as its reader reads it: resolveEmailReplyTo (services/email.ts),
  // twinPublicVenueSlugs (routes/public-enquiries.ts), where blank is not the
  // same as unset, legacyShareCodeSunset (routes/proposals.ts), and
  // createAIGenerationAdapterFromEnv (services/ai-assistant.ts), which does not trim.
  const replyTo = (env.EMAIL_REPLY_TO ?? "").trim();
  if (replyTo !== "" && !isReplyAddress(replyTo)) {
    warnings.push("EMAIL_REPLY_TO is set but is not an email address: the mail provider may refuse every email this server sends.");
  }
  if (env.TWIN_PUBLIC_VENUE_SLUGS?.split(",").every((slug) => slug.trim() === "") === true) {
    warnings.push("TWIN_PUBLIC_VENUE_SLUGS is set but names no venue: the public enquiry form is closed for every venue.");
  }
  const sunset = (env.LEGACY_PROPOSAL_SHARE_CODE_SUNSET ?? "").trim();
  if (sunset !== "" && Number.isNaN(new Date(sunset).getTime())) {
    warnings.push("LEGACY_PROPOSAL_SHARE_CODE_SUNSET is not a date: old proposal links retire on the built-in date instead.");
  }
  if (env.AI_ASSISTANT_ENABLED === "true" && env.AI_ASSISTANT_PROVIDER !== "anthropic") {
    warnings.push("AI_ASSISTANT_PROVIDER is not exactly \"anthropic\", the only provider this service can call: AI drafts are off for every venue.");
  }
  return warnings;
}

/** The EnvSchema exported for testing. */
export { EnvSchema };
