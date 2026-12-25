/* eslint-disable no-console */
// ---------------------------------------------------------------------------
// The nightly work on plans kept as one document (T-926), as a script.
//
// Usage, from the repository's root:
//   DATABASE_URL=<connection-string> pnpm --filter @omnitwin/api exec tsx src/scripts/run-plan-nightly.ts
//
//   1. Every document plan's rows are compared with what its stored document
//      says (verifyPlanProjections). It changes no plan: the audit log names
//      each plan that differs, or that could not be compared, for a person to
//      look at.
//   2. The records of accepted saves older than 30 days are deleted
//      (pruneOldSaveRecords), as the contract says they are kept.
//
// Until the save route has been opened (services/plan-switches.ts) both find
// nothing. No schedule runs this yet; the one that will comes before it opens.
//
// The log of a scheduled job is public with the repository, so each line
// carries counts only: never a plan, a value or a database's message. A plan
// that differs or could not be compared fails the job, so that somebody looks,
// and so does a pass that failed; each pass runs whatever became of the other.
//
// Exit codes: 0 = every plan is as its document says, 1 = one is not or was not compared, or an error
// ---------------------------------------------------------------------------

import { createDb, type Database } from "../db/client.js";
import { startedWithThisFile } from "../lib/operator-script.js";
import { describeFailure } from "../observability/failure-name.js";
import { pruneOldSaveRecords, verifyPlanProjections } from "../services/plan-verify.js";

/** How long the record of an accepted save is kept (docs/engineering/studio-bridge.md 8.1). */
const SAVE_RECORDS_KEPT_DAYS = 30;

export interface PlanNightlyResult {
  readonly checked: number;
  readonly mismatched: number;
  readonly unread: number;
  readonly saveRecordsRemoved: number;
}

/** Both passes, in order, each logging counts only. Throws after the last one when a plan differed or a pass failed. */
export async function runPlanNightly(
  db: Database,
  now: Date = new Date(),
  log: (line: string) => void = (line) => { console.log(line); },
): Promise<PlanNightlyResult> {
  const failures: unknown[] = [];
  async function pass<T>(name: string, run: () => Promise<T>): Promise<T | undefined> {
    try {
      return await run();
    } catch (error) {
      failures.push(error);
      // The pass's name only: an error may hold what it was reading.
      log(`[plans] The ${name} pass failed`);
      return undefined;
    }
  }

  const verified = await pass("comparison", async () => {
    const result = await verifyPlanProjections(db);
    log(`[plans] Compared ${String(result.checked)} document plan(s) with their stored documents; ${String(result.mismatched)} differ(s)`);
    if (result.unread > 0) log(`[plans] ${String(result.unread)} more document plan(s) could not be compared`);
    if (result.mismatched > 0 || result.unread > 0) {
      log("[plans] The audit log names each of them; no plan was changed");
      failures.push(new Error(`${String(result.mismatched)} document plan(s) differ from their stored documents, ${String(result.unread)} could not be compared`));
    }
    return result;
  });

  const saveRecordsRemoved = await pass("save record", async () => {
    const count = await pruneOldSaveRecords(db, SAVE_RECORDS_KEPT_DAYS, now);
    log(`[plans] Removed ${String(count)} save record(s) older than ${String(SAVE_RECORDS_KEPT_DAYS)} days`);
    return count;
  });

  if (failures.length === 1) throw failures[0];
  if (failures.length > 1) throw new AggregateError(failures, `${String(failures.length)} failures in the nightly work on plans`);
  return { checked: verified?.checked ?? 0, mismatched: verified?.mismatched ?? 0, unread: verified?.unread ?? 0, saveRecordsRemoved: saveRecordsRemoved ?? 0 };
}

async function main(): Promise<void> {
  const databaseUrl = process.env["DATABASE_URL"];
  if (databaseUrl === undefined || databaseUrl === "") {
    console.error("[plans] DATABASE_URL is not set");
    process.exit(1);
  }

  const db = createDb(databaseUrl);

  // Red until both passes have run, as run-cleanup.ts: a pass that waits for a
  // connection that never comes leaves Node nothing to wait for, and it would
  // end with 0, having done nothing and said nothing.
  process.exitCode = 1;
  await runPlanNightly(db);
  console.log("[plans] Done");
  process.exit(0);
}

// Runs only as the script itself, so tests can import runPlanNightly.
if (startedWithThisFile(process.argv[1], import.meta.url)) {
  main().catch((err: unknown) => {
    // Never the error itself: a database's message can quote what it was given.
    console.error(`[plans] Failed: ${describeFailure(err)}`);
    process.exit(1);
  });
}
