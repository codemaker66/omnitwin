import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { z } from "zod";
import { startedWithThisFile } from "../lib/operator-script.js";

// ---------------------------------------------------------------------------
// The PostgreSQL suites CI's API Vitest step must run, and the check that it did.
//
// Each suite below skips itself (describe.skipIf) when its own
// VENVIEWER_*_TEST_DATABASE_URL is unset, so a database CI never made, or a
// variable it never set, leaves `pnpm test` green with the suite unrun. Until
// 11 November 2026 nineteen of them skipped on every run, the /health/ready
// refusal among them (audit api-schema-db-2). The API step writes Vitest's JSON
// report; this reads it and fails unless every file named here is in the
// report and ran every test it has written (an it.todo is not yet a test).
//
// CI runs the API's test files in shards, one job each (Vitest's --shard), so
// no one report holds every suite. Each shard runs this with --shard: a suite
// in that shard's report must have run every test, and a suite that is not in
// it is another shard's. The shard writes what it found as a receipt, and
// .github/scripts/api-required-suites.mjs then requires every suite named here
// to have run in full in exactly one shard. Without --shard the one report
// must hold them all, as it does for a run of the whole package.
//
// The list is explicit on purpose. A suite that needs no database is never
// caught by a file-name pattern, and a new database suite joins by being named
// here, with its database created and its variable set in ci.yml.
//
// The platform and event-access suites are not here: their own gates
// (run-platform-postgres-tests.ts, run-event-access-postgres-tests.ts) run them
// first and refuse a skip, and in the API step they skip by design.
// ---------------------------------------------------------------------------

export const REQUIRED_POSTGRES_TEST_FILES = [
  // VENVIEWER_ROUTE_TEST_DATABASE_URL (venviewer_route_atomicity_test)
  "src/__tests__/activity-notes-migration-postgres.test.ts",
  "src/__tests__/cleanup-orphaned-files-postgres.test.ts",
  "src/__tests__/competitor-watch-postgres.test.ts",
  "src/__tests__/crm-postgres.test.ts",
  "src/__tests__/deal-stage-from-proposal-postgres.test.ts",
  "src/__tests__/enquiries-acknowledgement-postgres.test.ts",
  "src/__tests__/enquiry-files-postgres.test.ts",
  "src/__tests__/enquiry-intake-postgres.test.ts",
  "src/__tests__/enquiry-source-migration-postgres.test.ts",
  "src/__tests__/enquiry-summary-draft-postgres.test.ts",
  "src/__tests__/event-details-concurrent-save-postgres.test.ts",
  "src/__tests__/opportunities-postgres.test.ts",
  "src/__tests__/people-book-migration-postgres.test.ts",
  "src/__tests__/phone-enquiries-migration-postgres.test.ts",
  "src/__tests__/preview-sweep-postgres.test.ts",
  "src/__tests__/pricing-desk-postgres.test.ts",
  "src/__tests__/pricing-rules-restore-postgres.test.ts",
  "src/__tests__/proposal-client-page-postgres.test.ts",
  "src/__tests__/proposal-comment-author-migration-postgres.test.ts",
  "src/__tests__/proposal-message-draft-anthropic-postgres.test.ts",
  "src/__tests__/proposal-message-draft-postgres.test.ts",
  "src/__tests__/proposal-send-records-postgres.test.ts",
  "src/__tests__/proposal-sent-version-migration-postgres.test.ts",
  "src/__tests__/proposal-templates-migration-postgres.test.ts",
  "src/__tests__/proposal-templates-postgres.test.ts",
  "src/__tests__/proposals-announcement-isolation-postgres.test.ts",
  "src/__tests__/proposals-client-response-postgres.test.ts",
  "src/__tests__/proposals-desk-postgres.test.ts",
  // An open evening on one network: each guest's own plan counts apart; the team's email links the enquiry (T-963).
  "src/__tests__/public-enquiry-open-evening-postgres.test.ts",
  "src/__tests__/revenue-analytics-authority-postgres.test.ts",
  "src/__tests__/room-layout-timeline-status-postgres.test.ts",
  "src/__tests__/rota-postgres.test.ts",
  "src/__tests__/route-atomicity-postgres.test.ts",
  "src/__tests__/supplier-pass-scope-postgres.test.ts",
  "src/__tests__/supplier-response-notification-postgres.test.ts",
  "src/__tests__/trigram-search-migration-postgres.test.ts",
  "src/__tests__/turnaround-rules-postgres.test.ts",
  "src/__tests__/venue-location-migration-postgres.test.ts",
  // VENVIEWER_INTERNAL_DEMO_TEST_DATABASE_URL (venviewer_internal_demo_review_test)
  "src/__tests__/internal-demo-review-postgres.test.ts",
  // VENVIEWER_TIMING_TEST_DATABASE_URL (venviewer_timing_test)
  "src/__tests__/hallkeeper-timing-postgres.test.ts",
  // VENVIEWER_REQUESTS_TEST_DATABASE_URL (venviewer_lane9_test)
  "src/__tests__/conversation-commands-postgres.test.ts",
  "src/__tests__/conversation-reply-push-postgres.test.ts",
  "src/__tests__/crowded-day-postgres.test.ts",
  "src/__tests__/guest-flow-replay-postgres.test.ts",
  "src/__tests__/migrate-before-deploy-postgres.test.ts",
  "src/__tests__/observations-postgres.test.ts",
  // What a client writes about a request nobody has in hand is heard (T-1117).
  "src/__tests__/requests-client-words-postgres.test.ts",
  "src/__tests__/requests-living-postgres.test.ts",
  "src/__tests__/requests-offline-replay-postgres.test.ts",
  "src/__tests__/requests-postgres.test.ts",
  "src/__tests__/requests-reach-postgres.test.ts",
  "src/__tests__/requests-reopen-escalation-postgres.test.ts",
  "src/__tests__/room-delete-writers-postgres.test.ts",
  "src/__tests__/rooms-and-venues-postgres.test.ts",
  // VENVIEWER_SHEET_ACCESS_TEST_DATABASE_URL (venviewer_sheet_access_test)
  "src/__tests__/hallkeeper-long-notes-postgres.test.ts",
  "src/__tests__/protected-premises-postgres.test.ts",
  "src/__tests__/sheet-release-identity-postgres.test.ts",
  // VENVIEWER_FORWARD_BOOK_TEST_DATABASE_URL (venviewer_forward_book_test)
  "src/__tests__/forward-book-postgres.test.ts",
  // VENVIEWER_SUPPLIER_RECORDS_TEST_DATABASE_URL (venviewer_supplier_records_test)
  "src/__tests__/preview-sweep-kept-postgres.test.ts",
  "src/__tests__/supplier-records-kept-postgres.test.ts",
  // VENVIEWER_ENQUIRY_FUNNEL_TEST_DATABASE_URL (venviewer_enquiry_funnel_test)
  "src/__tests__/enquiry-funnel-postgres.test.ts",
  // VENVIEWER_ENQUIRY_FUNNEL_MIGRATION_TEST_DATABASE_URL (venviewer_enquiry_funnel_migration_test)
  "src/__tests__/enquiry-funnel-migration-postgres.test.ts",
  // VENVIEWER_PROGRESS_TEST_DATABASE_URL (venviewer_progress_test)
  "src/__tests__/hallkeeper-progress-postgres.test.ts",
  // VENVIEWER_VENUE_TEAM_TEST_DATABASE_URL (venviewer_venue_team_test)
  "src/__tests__/venue-team-postgres.test.ts",
  // VENVIEWER_REFERENCE_LOADOUTS_TEST_DATABASE_URL (venviewer_reference_loadouts_test)
  "src/__tests__/reference-loadouts-private-postgres.test.ts",
  // VENVIEWER_PAYMENTS_TEST_DATABASE_URL (venviewer_payments_test, via helpers/payments-db.ts)
  "src/__tests__/bill-to-postgres.test.ts",
  "src/__tests__/next-invoice-postgres.test.ts",
  "src/__tests__/billing-details-postgres.test.ts",
  "src/__tests__/pay-to-postgres.test.ts",
  "src/__tests__/payment-plan-postgres.test.ts",
  "src/__tests__/quote-vat-postgres.test.ts",
  "src/__tests__/venue-billing-table-postgres.test.ts",
  "src/__tests__/confirm-by-rule-postgres.test.ts",
  "src/__tests__/confirm-rule-postgres.test.ts",
  "src/__tests__/confirm-rule-table-postgres.test.ts",
  "src/__tests__/contract-signatures-postgres.test.ts",
  "src/__tests__/deposits-postgres.test.ts",
  "src/__tests__/hold-rule-postgres.test.ts",
  "src/__tests__/hold-rule-table-postgres.test.ts",
  "src/__tests__/one-event-pain-points-postgres.test.ts",
  "src/__tests__/hand-payments-postgres.test.ts",
  "src/__tests__/money-returned-postgres.test.ts",
  "src/__tests__/payments-table-postgres.test.ts",
  "src/__tests__/agreements-table-postgres.test.ts",
  "src/__tests__/recorded-signatures-postgres.test.ts",
  "src/__tests__/agreements-on-acceptance-postgres.test.ts",
  "src/__tests__/proposal-schedule-postgres.test.ts",
  "src/__tests__/proposal-archive-due-postgres.test.ts",
  "src/__tests__/proposal-close-links-postgres.test.ts",
  "src/__tests__/stripe-test-mode-lock.test.ts",
  "src/__tests__/stripe-webhook-postgres.test.ts",
  // VENVIEWER_PRICING_GUARD_TEST_DATABASE_URL (venviewer_pricing_guard_test)
  "src/__tests__/pricing-public-read-postgres.test.ts",
  // VENVIEWER_WEB_VITALS_TEST_DATABASE_URL (venviewer_web_vitals_test)
  "src/__tests__/web-vitals-postgres.test.ts",
  // VENVIEWER_DB_CLIENT_TEST_DATABASE_URL (venviewer_db_client_test)
  "src/__tests__/db-client-ended-session-postgres.test.ts",
  "src/__tests__/db-client-refused-begin-postgres.test.ts",
  "src/__tests__/db-client-refused-begin-neon-postgres.test.ts",
  "src/__tests__/db-client-connection-wait-postgres.test.ts",
  "src/__tests__/db-client-connection-wait-neon-postgres.test.ts",
  // The nineteen that skipped on every CI run before 11 November 2026.
  // VENVIEWER_READINESS_TEST_DATABASE_URL (venviewer_readiness_test)
  "src/__tests__/health-readiness-postgres.test.ts",
  // VENVIEWER_PHASE_LAYOUT_TEST_DATABASE_URL (omnitwin_timeline_0060_ci)
  "src/__tests__/phase-layout-snapshot-postgres.test.ts",
  // VENVIEWER_ONBOARDING_TEST_DATABASE_URL (venviewer_onboarding_test)
  "src/__tests__/onboarding-postgres.test.ts",
  // VENVIEWER_INVENTORY_TEST_DATABASE_URL (venviewer_inventory_ci)
  "src/__tests__/inventory-managers-postgres.test.ts",
  "src/__tests__/inventory-reservations-postgres.test.ts",
  "src/__tests__/venue-inventory-postgres.test.ts",
  // VENVIEWER_VISITOR_PLAN_TEST_DATABASE_URL (venviewer_visitor_plan_test)
  "src/__tests__/plan-view-links-postgres.test.ts",
  "src/__tests__/visitor-plan-postgres.test.ts",
  // VENVIEWER_OPS_TEST_DATABASE_URL (venviewer_ops_phase_test)
  "src/__tests__/ops-phase-postgres.test.ts",
  // VENVIEWER_PUSH_TEST_DATABASE_URL (venviewer_push_test)
  "src/__tests__/push-postgres.test.ts",
  // VENVIEWER_TURINI_TEST_DATABASE_URL (venviewer_turini_test)
  "src/__tests__/burgess-turini-migration.test.ts",
  "src/__tests__/four-foot-trestle-migration.test.ts",
  "src/__tests__/furniture-batch-migration.test.ts",
  "src/__tests__/seed-canonical-assets-postgres.test.ts",
  // VENVIEWER_PRICING_WINDOWS_TEST_DATABASE_URL (venviewer_pricing_windows_test)
  "src/__tests__/pricing-windows-migration-postgres.test.ts",
  // VENVIEWER_OPERATING_SETTINGS_TEST_DATABASE_URL (venviewer_operating_settings_test)
  "src/__tests__/venue-operating-settings-postgres.test.ts",
  // VENVIEWER_RECONCILE_TEST_DATABASE_URL (venviewer_reconcile_test)
  "src/__tests__/reconcile-guards-postgres.test.ts",
  // VENVIEWER_S6_TEST_DATABASE_URL (venviewer_s6_test)
  "src/__tests__/room-day-postgres.test.ts",
  "src/__tests__/window-proposals-postgres.test.ts",
  // VENVIEWER_JOBS_TEST_DATABASE_URL (venviewer_jobs_test)
  "src/__tests__/jobs-schema-postgres.test.ts",
  "src/__tests__/jobs-enqueue-postgres.test.ts",
  "src/__tests__/jobs-claim-postgres.test.ts",
  "src/__tests__/jobs-worker-postgres.test.ts",
  "src/__tests__/jobs-two-process-postgres.test.ts",
  "src/__tests__/jobs-repeating-postgres.test.ts",
  "src/__tests__/jobs-runtime-postgres.test.ts",
  "src/__tests__/admin-jobs-postgres.test.ts",
  "src/__tests__/jobs-sentry-scope-postgres.test.ts",
] as const;

const apiRoot = resolve(import.meta.dirname, "../..");

/** The part of Vitest's JSON report (Jest's shape) this check reads. */
const VitestJsonReportSchema = z.object({
  testResults: z.array(z.object({
    name: z.string().min(1),
    message: z.string().optional(),
    assertionResults: z.array(z.object({
      status: z.string(),
      fullName: z.string().optional(),
    })),
  })),
});

/** A required suite that did not run every one of its tests, and why. */
export interface SuiteShortfall {
  readonly file: string;
  readonly reason: string;
}

/** A failed test still ran; its verdict belongs to the Vitest step itself. */
const RAN = new Set(["passed", "failed"]);
/**
 * An it.todo is a test not yet written, not one skipped: no database makes it
 * run, and a suite may keep a ledger of them beside the tests it runs
 * (one-event-pain-points-postgres does). A missing database shows instead as
 * skipped tests, through describe.skipIf.
 */
const NOT_YET_WRITTEN = "todo";

function normalizedPath(path: string): string {
  const absolute = resolve(path);
  return process.platform === "win32" ? absolute.toLowerCase() : absolute;
}

type ReportedFile = z.infer<typeof VitestJsonReportSchema>["testResults"][number];

/** Why a suite that is in the report did not run every test it has written; null when it did. */
function reportedShortfall(file: string, result: ReportedFile): SuiteShortfall | null {
  if (result.assertionResults.length === 0) {
    const message = result.message?.trim() ?? "";
    return { file, reason: message === "" ? "ran no tests" : `ran no tests: ${message}` };
  }
  const unrun = result.assertionResults.filter((assertion) =>
    !RAN.has(assertion.status) && assertion.status !== NOT_YET_WRITTEN);
  const first = unrun[0];
  if (first !== undefined) {
    const statuses = [...new Set(unrun.map((assertion) => assertion.status))].join(", ");
    return { file, reason: `did not run ${String(unrun.length)} of ${String(result.assertionResults.length)} tests `
      + `(${statuses}), the first being "${first.fullName ?? "an unnamed test"}"` };
  }
  if (!result.assertionResults.some((assertion) => RAN.has(assertion.status))) {
    return { file, reason: "ran no tests: every test in it is a todo" };
  }
  return null;
}

/** The report's files by path, or null when it is not a Vitest JSON report. */
function reportedFiles(report: unknown): Map<string, ReportedFile> | null {
  const parsed = VitestJsonReportSchema.safeParse(report);
  if (!parsed.success) return null;
  return new Map(parsed.data.testResults.map((result) => [normalizedPath(result.name), result]));
}

const NOT_A_REPORT: SuiteShortfall = { file: "(report)", reason: "is not a Vitest JSON report" };

/**
 * Every required suite that is absent from the report, ran none of its tests,
 * or left any test skipped or pending. Empty when all of them ran in full.
 */
export function requiredSuiteShortfalls(
  report: unknown,
  root: string = apiRoot,
  required: readonly string[] = REQUIRED_POSTGRES_TEST_FILES,
): SuiteShortfall[] {
  const byFile = reportedFiles(report);
  if (byFile === null) return [NOT_A_REPORT];
  const shortfalls: SuiteShortfall[] = [];
  for (const file of required) {
    const result = byFile.get(normalizedPath(resolve(root, file)));
    if (result === undefined) {
      shortfalls.push({ file, reason: "is not in the report: renamed, deleted or left out of the run" });
      continue;
    }
    const shortfall = reportedShortfall(file, result);
    if (shortfall !== null) shortfalls.push(shortfall);
  }
  return shortfalls;
}

/** What one shard's report shows of the required suites. */
export interface ShardRequiredSuites {
  /** The required suites in this shard's report that ran every test. */
  readonly ranInFull: readonly string[];
  /** The required suites in this shard's report that did not. */
  readonly shortfalls: readonly SuiteShortfall[];
}

/**
 * One shard's share of the required suites. A suite that is not in this
 * shard's report is another shard's to run, so it is neither counted nor a
 * shortfall here: the union check requires it of the shards together.
 */
export function requiredSuitesInShard(
  report: unknown,
  root: string = apiRoot,
  required: readonly string[] = REQUIRED_POSTGRES_TEST_FILES,
): ShardRequiredSuites {
  const byFile = reportedFiles(report);
  if (byFile === null) return { ranInFull: [], shortfalls: [NOT_A_REPORT] };
  const ranInFull: string[] = [];
  const shortfalls: SuiteShortfall[] = [];
  for (const file of required) {
    const result = byFile.get(normalizedPath(resolve(root, file)));
    if (result === undefined) continue;
    const shortfall = reportedShortfall(file, result);
    if (shortfall === null) ranInFull.push(file);
    else shortfalls.push(shortfall);
  }
  return { ranInFull, shortfalls };
}

/** A shard's place among the jobs that share the API's test files, as Vitest's --shard counts it. */
export interface Shard {
  readonly index: number;
  readonly count: number;
}

/** Reads `2/4` as shard 2 of 4; null for anything else. */
export function parseShard(text: string): Shard | null {
  const match = /^([1-9]\d{0,2})\/([1-9]\d{0,2})$/u.exec(text);
  if (match === null) return null;
  const index = Number(match[1]);
  const count = Number(match[2]);
  return index <= count ? { index, count } : null;
}

/**
 * What a shard hands to the union check. `required` is the whole list, so the
 * union check can require that the shards agree on it and that between them
 * they ran every suite on it.
 */
export interface ShardReceipt extends ShardRequiredSuites {
  readonly schemaVersion: 1;
  readonly shard: Shard;
  /** The hosted run this shard ran in, so a receipt from another run or commit is refused. */
  readonly runId: string | null;
  readonly runAttempt: string | null;
  readonly commitSha: string | null;
  readonly required: readonly string[];
}

async function readReport(reportPath: string): Promise<{ report: unknown } | null> {
  try {
    return { report: JSON.parse(await readFile(reportPath, "utf8")) };
  } catch (error) {
    const why = error instanceof Error ? error.message : "unreadable";
    process.stderr.write(`No readable Vitest JSON report at ${reportPath} (${why}); nothing shows the required PostgreSQL suites ran.\n`);
    return null;
  }
}

function writeShortfalls(shortfalls: readonly SuiteShortfall[]): void {
  process.stderr.write(`${String(shortfalls.length)} required PostgreSQL suite(s) did not run in full:\n`);
  for (const shortfall of shortfalls) process.stderr.write(`  ${shortfall.file} ${shortfall.reason}\n`);
  process.stderr.write("Each skips itself when its VENVIEWER_*_TEST_DATABASE_URL is unset: create its database "
    + "and set its variable in the API step of .github/workflows/ci.yml (the list names both).\n");
}

/** Reads the report at `reportPath` and answers the exit code: 0 when every required suite ran. */
export async function checkRequiredPostgresSuites(reportPath: string): Promise<number> {
  const read = await readReport(reportPath);
  if (read === null) return 1;
  const shortfalls = requiredSuiteShortfalls(read.report);
  if (shortfalls.length === 0) {
    process.stdout.write(`All ${String(REQUIRED_POSTGRES_TEST_FILES.length)} required PostgreSQL suites ran every test.\n`);
    return 0;
  }
  writeShortfalls(shortfalls);
  return 1;
}

/**
 * One shard's check. Writes the receipt at `receiptPath` whenever the report
 * can be read, shortfalls included, and answers the exit code: 0 when every
 * required suite in this shard's report ran every test.
 */
export async function checkRequiredPostgresSuitesInShard(
  reportPath: string,
  shard: Shard,
  receiptPath: string,
  environment: Readonly<Record<string, string | undefined>> = process.env,
): Promise<number> {
  const read = await readReport(reportPath);
  if (read === null) return 1;
  const found = requiredSuitesInShard(read.report);
  const receipt: ShardReceipt = {
    schemaVersion: 1,
    shard,
    runId: environment["GITHUB_RUN_ID"] ?? null,
    runAttempt: environment["GITHUB_RUN_ATTEMPT"] ?? null,
    commitSha: environment["GITHUB_SHA"] ?? null,
    required: REQUIRED_POSTGRES_TEST_FILES,
    ranInFull: found.ranInFull,
    shortfalls: found.shortfalls,
  };
  await writeFile(receiptPath, `${JSON.stringify(receipt, null, 2)}\n`);
  if (found.shortfalls.length === 0) {
    process.stdout.write(`Shard ${String(shard.index)} of ${String(shard.count)}: ${String(found.ranInFull.length)} of the `
      + `${String(REQUIRED_POSTGRES_TEST_FILES.length)} required PostgreSQL suites are in this shard's report, and each ran every test.\n`);
    return 0;
  }
  writeShortfalls(found.shortfalls);
  return 1;
}

const USAGE = "Usage: tsx src/scripts/check-required-postgres-suites.ts [--shard <index>/<count> --receipt <file>] <vitest-json-report>\n";

/** Runs the check the command line asks for; 2 when the command line is not one of the two forms. */
export async function runFromArguments(argv: readonly string[]): Promise<number> {
  if (argv.length === 1 && argv[0] !== undefined && !argv[0].startsWith("--")) {
    return checkRequiredPostgresSuites(resolve(argv[0]));
  }
  const [shardFlag, shardText, receiptFlag, receiptPath, reportPath] = argv;
  const shard = shardFlag === "--shard" && shardText !== undefined ? parseShard(shardText) : null;
  if (argv.length !== 5 || shard === null || receiptFlag !== "--receipt" || receiptPath === undefined
    || reportPath === undefined || reportPath.startsWith("--")) {
    process.stderr.write(USAGE);
    return 2;
  }
  return checkRequiredPostgresSuitesInShard(resolve(reportPath), shard, resolve(receiptPath));
}

if (startedWithThisFile(process.argv[1], import.meta.url)) {
  void runFromArguments(process.argv.slice(2)).then(
    (code) => { process.exitCode = code; },
    (error: unknown) => {
      process.stderr.write(`${error instanceof Error ? error.message : "The required PostgreSQL suite check failed"}\n`);
      process.exitCode = 1;
    },
  );
}
