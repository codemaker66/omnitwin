import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { readMigrationFiles, type MigrationMeta } from "drizzle-orm/migrator";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { z } from "zod";

// ---------------------------------------------------------------------------
// The API's integration suite as a required gate (T-794). CI's Test job runs
// it the way it runs the platform and event-access gates:
// `pnpm --filter @omnitwin/api test:integration-db`.
//
// The suite (src/__tests__/integration.test.ts) drives the whole app through
// a planner's, a hallkeeper's, a venue manager's and a guest's requests, on a
// database migrated to this checkout and seeded with the Trades Hall venue.
// This gate takes that database only from VENVIEWER_INTEGRATION_TEST_DATABASE_URL,
// accepts only the disposable 127.0.0.1:55477/venviewer_integration_test
// target, never DATABASE_URL or an env file, and then:
//   1. migrates it to this checkout's journal, refusing a drifted one;
//   2. seeds it (src/db/seed.ts) only while it is empty of the seed: the
//      suite deletes what it writes, so a fully seeded database is reused as
//      it is, and a partly seeded one is refused, never run or seeded over;
//   3. runs the suite through vitest.integration.config.ts and fails unless
//      its JSON report shows every one of the suite's tests ran and passed.
//      The suite skips itself without its variable, and a skip is never green.
// Each run leaves its receipts in .test-results/integration-db/<run>/.
// ---------------------------------------------------------------------------

const apiRoot = resolve(import.meta.dirname, "../..");
const migrationsFolder = join(apiRoot, "drizzle");

/** The suite this gate runs; vitest.config.ts excludes it from `pnpm test`. */
export const INTEGRATION_TEST_FILE = "src/__tests__/integration.test.ts";

/** The suite's only input: it never reads DATABASE_URL. */
export const INTEGRATION_TEST_DATABASE_VARIABLE = "VENVIEWER_INTEGRATION_TEST_DATABASE_URL";

/** The database the suite accepts, on the disposable cluster's loopback port. */
export const INTEGRATION_TEST_DATABASE = "venviewer_integration_test";

/** The venue the seed writes first, and the suite plans in. */
const SEEDED_VENUE_SLUG = "trades-hall-glasgow";

/**
 * The fixture mark seed.ts puts on every row it writes (bookings.fixture_source,
 * migration 0073; nothing else sets it). Its last write is the venue's diary
 * week, every booking with its event in one transaction (insertBoundBookings),
 * so those bookings are there only when the whole seed ran.
 */
const SEED_FIXTURE_SOURCE = "seed:trades-hall-demo";

/** How far the seed got: its first write (the venue) and its last (the diary week). */
export interface SeedProgress { readonly venue: boolean; readonly diary: boolean }

/**
 * Whether to seed: an empty database is seeded, a complete seed is reused,
 * and anything between is refused. A seed stopped after its first write (a
 * kill at the time limit, a constraint error) would otherwise be taken for a
 * seeded database on every later run, which then fails on a partial fixture.
 */
export function seedPlan(progress: SeedProgress): "seed" | "reuse" {
  if (!progress.venue && !progress.diary) return "seed";
  if (progress.venue && progress.diary) return "reuse";
  throw new Error(`partial seed: drop and recreate ${INTEGRATION_TEST_DATABASE} (the ${SEEDED_VENUE_SLUG} venue is `
    + `${progress.venue ? "present" : "missing"} and the seed's diary week is ${progress.diary ? "present" : "missing"})`);
}

const REFUSAL = `The integration suite requires its disposable 127.0.0.1:55477/${INTEGRATION_TEST_DATABASE} target without URL parameters`;

/**
 * The integration suite's target. Unset, the suite skips: `undefined`. Set,
 * it must be exactly a `postgresql://` URL for 127.0.0.1:55477/
 * venviewer_integration_test with no query string or fragment, or this
 * throws, so a wrong target fails the run instead of skipping it. An empty
 * value is a wrong target, not an unset one. The error never repeats the URL,
 * which may carry a password. The rule follows the platform gate's: one exact
 * loopback target and no URL parameters, since a PostgreSQL client takes its
 * host and port from the query string over the address's own
 * (postgres-test-target-guards.test.ts).
 */
export function integrationTestDatabaseUrl(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`${INTEGRATION_TEST_DATABASE_VARIABLE} is not a URL. ${REFUSAL}`);
  }
  if (url.protocol !== "postgresql:" || url.hostname !== "127.0.0.1" || url.port !== "55477"
    || url.pathname !== `/${INTEGRATION_TEST_DATABASE}` || url.search !== "" || url.hash !== "") {
    throw new Error(REFUSAL);
  }
  return raw;
}

/** The gate's target: the suite's, except that unset fails instead of skipping. */
export function requireIntegrationTestDatabaseUrl(raw: string | undefined): string {
  const target = integrationTestDatabaseUrl(raw);
  if (target === undefined) {
    throw new Error(`${INTEGRATION_TEST_DATABASE_VARIABLE} is required; this gate cannot skip the integration suite`);
  }
  return target;
}

interface AppliedMigration { hash: string; created_at: string }

/** Applied migrations must be this checkout's, in order: a prefix before, all of them after. */
export function assertIntegrationMigrationJournal(
  applied: readonly AppliedMigration[], expected: readonly Pick<MigrationMeta, "hash" | "folderMillis">[], complete: boolean,
): void {
  if (expected.length === 0 || applied.length > expected.length || (complete && applied.length !== expected.length)) {
    throw new Error("Applied migration count does not match the checkout journal");
  }
  for (const [index, row] of applied.entries()) {
    const migration = expected[index];
    if (migration === undefined || row.hash !== migration.hash || row.created_at !== String(migration.folderMillis)) {
      throw new Error(`Applied migration ${String(index)} differs from the checkout; refusing a drifting schema`);
    }
  }
}

async function appliedMigrations(pool: Pool): Promise<AppliedMigration[]> {
  const exists = await pool.query<{ present: boolean }>("SELECT to_regclass('drizzle.__drizzle_migrations') IS NOT NULL AS present");
  if (exists.rows[0]?.present !== true) {
    const tables = await pool.query<{ count: number }>("SELECT count(*)::int AS count FROM pg_tables WHERE schemaname = 'public'");
    if (tables.rows[0]?.count !== 0) throw new Error("Non-empty fixture has no migration journal");
    return [];
  }
  return (await pool.query<AppliedMigration>("SELECT hash, created_at::text AS created_at FROM drizzle.__drizzle_migrations ORDER BY created_at, id")).rows;
}

function gatePool(target: string, name: string): Pool {
  return new Pool({ connectionString: target, max: 1, application_name: name,
    connectionTimeoutMillis: 10000, options: "-c statement_timeout=120000 -c lock_timeout=10000" });
}

async function qualifyMigrations(target: string) {
  const url = new URL(target);
  const expected = readMigrationFiles({ migrationsFolder });
  if (expected.length === 0 || expected.some((entry, index) => !Number.isSafeInteger(entry.folderMillis)
    || entry.folderMillis <= 0 || (index > 0 && entry.folderMillis <= (expected[index - 1]?.folderMillis ?? 0)))) {
    throw new Error("Migration journal must be non-empty with increasing timestamps");
  }
  const pool = gatePool(target, "integration-db-migration-gate");
  try {
    const identity = (await pool.query<{ database: string; address: string; port: number; pid: number; version: string }>(
      "SELECT current_database() AS database, host(inet_server_addr()) AS address, inet_server_port() AS port, pg_backend_pid() AS pid, version() AS version",
    )).rows[0];
    // A CI port mapping ends at the container's 5432: the guarded URL names the
    // requested endpoint, and the server's own identity is kept beside it.
    if (identity?.database !== INTEGRATION_TEST_DATABASE || !identity.address
      || !Number.isInteger(identity.port) || identity.port <= 0 || identity.port > 65535
      || !Number.isInteger(identity.pid) || identity.pid <= 0) throw new Error("Unexpected integration database identity");
    const before = await appliedMigrations(pool);
    assertIntegrationMigrationJournal(before, expected, false);
    const started = performance.now();
    await migrate(drizzle(pool), { migrationsFolder });
    const after = await appliedMigrations(pool);
    assertIntegrationMigrationJournal(after, expected, true);
    return { requestedEndpoint: { host: url.hostname, port: Number(url.port), database: INTEGRATION_TEST_DATABASE },
      server: identity, priorMigrationCount: before.length, migrationCount: after.length,
      elapsedMs: performance.now() - started };
  } finally {
    await pool.end();
  }
}

async function seedProgress(target: string): Promise<SeedProgress> {
  const pool = gatePool(target, "integration-db-seed-check");
  try {
    const row = (await pool.query<{ venue: boolean; diary: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM venues WHERE slug = $1) AS venue,
        EXISTS (SELECT 1 FROM bookings JOIN venues ON venues.id = bookings.venue_id
          WHERE venues.slug = $1 AND bookings.fixture_source = $2) AS diary`,
      [SEEDED_VENUE_SLUG, SEED_FIXTURE_SOURCE],
    )).rows[0];
    return { venue: row?.venue === true, diary: row?.diary === true };
  } finally {
    await pool.end();
  }
}

export interface Execution { code: number | null; signal: NodeJS.Signals | null; timedOut: boolean }

/** No shell, and no inherited generic database target: each child gets only what is named here. */
function childEnv(): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(process.env).filter(([name]) => name.toUpperCase() !== "DATABASE_URL"));
}

function runChild(args: readonly string[], env: NodeJS.ProcessEnv, timeoutMs: number): Promise<Execution> {
  return new Promise((resolveExit, reject) => {
    const child = spawn(process.execPath, args, {
      cwd: apiRoot, env, shell: false, windowsHide: true, stdio: ["ignore", "inherit", "inherit"],
    });
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill(); }, timeoutMs);
    const interrupt = () => { child.kill("SIGINT"); };
    const terminate = () => { child.kill("SIGTERM"); };
    process.once("SIGINT", interrupt);
    process.once("SIGTERM", terminate);
    const cleanup = () => {
      clearTimeout(timer);
      process.removeListener("SIGINT", interrupt);
      process.removeListener("SIGTERM", terminate);
    };
    child.once("error", (error) => { cleanup(); reject(error); });
    child.once("close", (code, signal) => { cleanup(); resolveExit({ code, signal, timedOut }); });
  });
}

export function failed(execution: Execution): boolean {
  return execution.code !== 0 || execution.signal !== null || execution.timedOut;
}

function describeExecution(execution: Execution): string {
  return `exit ${String(execution.code)}, signal ${String(execution.signal)}, timeout ${String(execution.timedOut)}`;
}

/**
 * The seed, on the guarded target. seed.ts loads an env file through
 * "dotenv/config", which reads DOTENV_CONFIG_PATH and never replaces a
 * variable already set: DATABASE_URL is the target, and the path lies beneath
 * this script's own file, so it can never be a file and nothing is read.
 */
function runSeed(target: string): Promise<Execution> {
  const env = childEnv();
  env["DATABASE_URL"] = target;
  env["NODE_ENV"] = "test";
  env["DOTENV_CONFIG_PATH"] = join(fileURLToPath(import.meta.url), "no-env-file");
  env["DOTENV_KEY"] = "";
  env["DOTENV_CONFIG_DOTENV_KEY"] = "";
  return runChild(["--import", "tsx", "src/db/seed.ts"], env, 2 * 60 * 1000);
}

function runSuite(target: string, outputFile: string): Promise<Execution> {
  const require = createRequire(import.meta.url);
  const cli = join(dirname(require.resolve("vitest/package.json")), "vitest.mjs");
  const env = childEnv();
  env["NODE_ENV"] = "test";
  env[INTEGRATION_TEST_DATABASE_VARIABLE] = target;
  return runChild([cli, "run", "--config", "vitest.integration.config.ts", INTEGRATION_TEST_FILE,
    "--reporter=default", "--reporter=json", `--outputFile=${outputFile}`], env, 5 * 60 * 1000);
}

const ReportSchema = z.object({
  success: z.literal(true),
  numFailedTests: z.literal(0), numFailedTestSuites: z.literal(0),
  numPendingTests: z.literal(0), numPendingTestSuites: z.literal(0), numTodoTests: z.literal(0),
  numPassedTests: z.number().int().positive(), numTotalTests: z.number().int().positive(),
  testResults: z.array(z.object({ name: z.string(), status: z.literal("passed"),
    assertionResults: z.array(z.object({ status: z.literal("passed") })).min(1) })).length(1),
});

function normalizedPath(path: string): string {
  const absolute = resolve(path);
  return process.platform === "win32" ? absolute.toLowerCase() : absolute;
}

/** The suite's report: its one file, every test in it run and passed, none skipped, pending or todo. */
export function requireCompleteIntegrationReport(input: unknown, root: string = apiRoot) {
  const parsed = ReportSchema.safeParse(input);
  if (!parsed.success) throw new Error("Integration suite report contains failed, skipped, missing or invalid results");
  const report = parsed.data;
  const [file] = report.testResults;
  if (file === undefined || normalizedPath(file.name) !== normalizedPath(join(root, INTEGRATION_TEST_FILE))
    || report.numPassedTests !== report.numTotalTests || file.assertionResults.length !== report.numTotalTests) {
    throw new Error("Integration gate did not run every test of the integration suite");
  }
  return { file: file.name, passed: report.numPassedTests, skipped: 0 };
}

/**
 * The suite's verdict: its exit first, then its report, which is read only
 * after a clean exit. A run can exit 1 with a report that says every test
 * passed (an unhandled error after the last test), so the report alone never
 * passes a run.
 */
export async function requireSuitePassed(execution: Execution, readReport: () => Promise<unknown>, root: string = apiRoot) {
  if (failed(execution)) throw new Error(`Integration suite failed (${describeExecution(execution)})`);
  return requireCompleteIntegrationReport(await readReport(), root);
}

export async function runIntegrationPostgresTests(): Promise<void> {
  // A missing or unsafe target fails before any pool, DDL or output.
  const target = requireIntegrationTestDatabaseUrl(process.env[INTEGRATION_TEST_DATABASE_VARIABLE]);
  const outputDirectory = join(apiRoot, ".test-results/integration-db", `${String(Date.now())}-${randomUUID()}`);
  await mkdir(outputDirectory, { recursive: true });
  const receipt: Record<string, unknown> = { startedAt: new Date().toISOString(), status: "running", stage: "migration",
    requiredFile: INTEGRATION_TEST_FILE };
  try {
    await access(join(apiRoot, INTEGRATION_TEST_FILE));
    receipt["migration"] = await qualifyMigrations(target);
    receipt["stage"] = "seed";
    const before = await seedProgress(target);
    if (seedPlan(before) === "reuse") {
      receipt["seed"] = { ran: false, reason: "the seed is complete: its venue and its diary week are present" };
    } else {
      const seed = await runSeed(target);
      receipt["seed"] = { ran: true, execution: seed };
      if (failed(seed)) throw new Error(`Seeding the integration database failed (${describeExecution(seed)})`);
      if (seedPlan(await seedProgress(target)) !== "reuse") throw new Error("The seed exited 0 but left its diary week unwritten");
    }
    receipt["stage"] = "tests";
    const reportPath = join(outputDirectory, "vitest.json");
    const execution = await runSuite(target, reportPath);
    receipt["execution"] = execution;
    receipt["tests"] = await requireSuitePassed(execution, async () => JSON.parse(await readFile(reportPath, "utf8")) as unknown);
    receipt["status"] = "passed";
  } catch (error) {
    receipt["status"] = "failed";
    receipt["error"] = error instanceof Error ? { message: error.message,
      cause: error.cause instanceof Error ? error.cause.message : undefined } : { message: "Unknown gate failure" };
    throw error;
  } finally {
    receipt["completedAt"] = new Date().toISOString();
    await writeFile(join(outputDirectory, "receipt.json"), `${JSON.stringify(receipt, null, 2)}\n`);
    // eslint-disable-next-line no-console -- operator-facing location of reproducible test evidence
    console.info(`Integration suite receipt: ${join(outputDirectory, "receipt.json")}`);
  }
}

const entry = process.argv[1];
if (entry !== undefined && import.meta.url === pathToFileURL(resolve(entry)).href) {
  void runIntegrationPostgresTests().catch((error: unknown) => {
    // eslint-disable-next-line no-console -- deliberate failure output for the required CI command
    console.error(error instanceof Error ? error.message : "Integration suite gate failed");
    process.exitCode = 1;
  });
}
