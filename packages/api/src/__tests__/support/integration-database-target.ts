// ---------------------------------------------------------------------------
// The one database the API's integration suite (integration.test.ts) may use.
//
// The suite creates and deletes users, layouts, placed pieces and enquiries,
// and needs the seeded Trades Hall venue, so it has a database of its own on
// the disposable test cluster: never the migrated platform database the
// required gate runs over, and never DATABASE_URL or an env file. The rule
// follows the platform gate's (run-platform-postgres-tests.ts): one exact
// loopback target and no URL parameters, since a PostgreSQL client takes its
// host and port from the query string over the address's own
// (postgres-test-target-guards.test.ts).
// ---------------------------------------------------------------------------

// The target guard lives with the suite's CI gate, which checks it before it
// migrates or seeds (scripts/run-integration-postgres-tests.ts, T-794); the
// suite and its refusal tests read it from here.
export {
  INTEGRATION_TEST_DATABASE,
  INTEGRATION_TEST_DATABASE_VARIABLE,
  integrationTestDatabaseUrl,
} from "../../scripts/run-integration-postgres-tests.js";

/**
 * The keys that let the app reach a service or a person outside this machine,
 * and that it, or an SDK on its request path, reads from `process.env` itself
 * rather than from the environment object the suite hands `buildServer`:
 * - RESEND_API_KEY: email.ts sends mail through Resend (the Resend SDK also
 *   falls back to it).
 * - EMAIL_FROM, EMAIL_REPLY_TO: email.ts's sender identity on that mail.
 * - ENQUIRY_FALLBACK_EMAIL: public-enquiries.ts mails a new enquiry there.
 * - CLERK_SECRET_KEY: auth.ts verifies tokens with Clerk, and clerk-email.ts
 *   calls Clerk's users API.
 * - CLERK_WEBHOOK_SECRET: webhooks.ts accepts Clerk's signed webhooks with it.
 * - VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY: push.ts sends Web Push
 *   through the browsers' push services.
 * - ANTHROPIC_API_KEY, ANTHROPIC_AUTH_TOKEN: the Anthropic SDK falls back to
 *   them when no key is given.
 * - SENTRY_DSN: the Sentry SDK falls back to it when no DSN is given.
 * Payments, storage and the AI assistant take their keys only from that
 * environment object, which names the database and nothing else.
 */
export const OUTBOUND_KEYS = [
  "RESEND_API_KEY",
  "EMAIL_FROM",
  "EMAIL_REPLY_TO",
  "ENQUIRY_FALLBACK_EMAIL",
  "CLERK_SECRET_KEY",
  "CLERK_WEBHOOK_SECRET",
  "VAPID_SUBJECT",
  "VAPID_PUBLIC_KEY",
  "VAPID_PRIVATE_KEY",
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_AUTH_TOKEN",
  "SENTRY_DSN",
] as const;

/**
 * Cuts the suite off from env files and outside services before it imports
 * the app. index.ts imports "dotenv/config", which reads DOTENV_CONFIG_PATH
 * when it loads and skips a file it cannot read: `unreadablePath` must be one
 * that can never be a file (a path beneath a regular file). An empty
 * DOTENV_KEY keeps dotenv's encrypted-vault mode off. Each outbound key is set
 * to "", and dotenv never replaces a variable already set, so neither an env
 * file nor a key exported in the shell can bring one back.
 */
export function isolateFromOutsideServices(env: NodeJS.ProcessEnv, unreadablePath: string): void {
  env["DOTENV_CONFIG_PATH"] = unreadablePath;
  env["DOTENV_KEY"] = "";
  env["DOTENV_CONFIG_DOTENV_KEY"] = "";
  for (const key of OUTBOUND_KEYS) env[key] = "";
}

/** The outbound keys that are not empty: none, after `isolateFromOutsideServices`. */
export function outboundKeysSet(env: NodeJS.ProcessEnv): readonly string[] {
  return OUTBOUND_KEYS.filter((key) => env[key] !== "");
}
