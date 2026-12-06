import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  INTEGRATION_TEST_FILE,
  assertIntegrationMigrationJournal,
  failed,
  requireCompleteIntegrationReport,
  requireIntegrationTestDatabaseUrl,
  requireSuitePassed,
  seedPlan,
} from "../scripts/run-integration-postgres-tests.js";

// ---------------------------------------------------------------------------
// The integration suite's CI gate (T-794), its pure checks: no database.
// The target guard's refusals are integration-database-target.test.ts's;
// here, only that the gate never skips. Every URL here is synthetic. The
// seed decision's queries run on a real database in the gate itself.
// ---------------------------------------------------------------------------

const apiRoot = resolve(import.meta.dirname, "../..");
const ci = "postgresql://postgres:postgres@127.0.0.1:55477/venviewer_integration_test";

/** A clean report of a three-test run of the suite, in Vitest's JSON shape. */
const passed = { status: "passed" };
const file = { name: join(apiRoot, INTEGRATION_TEST_FILE), status: "passed", assertionResults: [passed, passed, passed] };
const report = {
  success: true, numFailedTests: 0, numFailedTestSuites: 0,
  numPendingTests: 0, numPendingTestSuites: 0, numTodoTests: 0,
  numPassedTests: 3, numTotalTests: 3, testResults: [file],
};

describe("the integration suite's required PostgreSQL gate", () => {
  it("takes the disposable target and refuses to run without one, where the suite alone would skip", () => {
    expect(requireIntegrationTestDatabaseUrl(ci)).toBe(ci);
    expect(() => requireIntegrationTestDatabaseUrl(undefined)).toThrow("cannot skip");
    for (const target of ["", "not-a-url", ci.replace("venviewer_integration_test", "venviewer_platform_test"),
      ci.replace("55477", "55476"), `${ci}?sslmode=require`]) {
      expect(() => requireIntegrationTestDatabaseUrl(target)).toThrow();
    }
  });

  it("requires this checkout's migrations, in order and unchanged", () => {
    const expected = [{ hash: "hash-1", folderMillis: 1 }, { hash: "hash-2", folderMillis: 2 }];
    const first = { hash: "hash-1", created_at: "1" };
    const second = { hash: "hash-2", created_at: "2" };
    expect(() => { assertIntegrationMigrationJournal([], expected, false); }).not.toThrow();
    expect(() => { assertIntegrationMigrationJournal([first], expected, false); }).not.toThrow();
    expect(() => { assertIntegrationMigrationJournal([first, second], expected, true); }).not.toThrow();
    for (const rows of [[], [first], [first, second, first], [second, first],
      [{ hash: "modified", created_at: "1" }, second], [{ hash: "hash-1", created_at: "9" }, second]]) {
      expect(() => { assertIntegrationMigrationJournal(rows, expected, true); }).toThrow();
    }
    expect(() => { assertIntegrationMigrationJournal([], [], true); }).toThrow();
  });

  it("passes only a report in which the suite's one file ran every test and passed", () => {
    const skipped = { status: "skipped" };
    expect(requireCompleteIntegrationReport(report, apiRoot)).toMatchObject({ passed: 3, skipped: 0 });
    // Vitest writes forward slashes on Windows too.
    expect(requireCompleteIntegrationReport({ ...report, testResults: [{ ...file, name: file.name.replaceAll("\\", "/") }] },
      apiRoot)).toMatchObject({ passed: 3 });

    for (const invalid of [
      {}, { ...report, success: false }, { ...report, numFailedTests: 1 }, { ...report, numPendingTests: 1 },
      { ...report, numTodoTests: 1 }, { ...report, numPassedTests: 0 }, { ...report, numPassedTests: 2 },
      { ...report, numTotalTests: 4 }, { ...report, testResults: [] }, { ...report, testResults: [file, file] },
      // Unset, the suite skips every test and the run exits 0: this refuses it.
      { ...report, numPassedTests: 0, numPendingTests: 3,
        testResults: [{ ...file, status: "skipped", assertionResults: [skipped, skipped, skipped] }] },
      { ...report, testResults: [{ ...file, assertionResults: [passed, passed, skipped] }] },
      { ...report, testResults: [{ ...file, assertionResults: [] }] },
      { ...report, testResults: [{ ...file, name: join(apiRoot, "src/__tests__/auth.test.ts") }] },
    ]) expect(() => requireCompleteIntegrationReport(invalid, apiRoot)).toThrow();
  });

  it("refuses a run that did not exit cleanly before it reads the report, however clean the report", async () => {
    const clean = { code: 0, signal: null, timedOut: false };
    expect(failed(clean)).toBe(false);
    await expect(requireSuitePassed(clean, () => Promise.resolve(report), apiRoot)).resolves.toMatchObject({ passed: 3 });

    // An unhandled error after the last test: Vitest exits 1 and its report still says every test passed.
    for (const execution of [{ ...clean, code: 1 }, { ...clean, code: null, signal: "SIGTERM" as const }, { ...clean, timedOut: true }]) {
      expect(failed(execution)).toBe(true);
      let read = false;
      await expect(requireSuitePassed(execution, () => { read = true; return Promise.resolve(report); }, apiRoot))
        .rejects.toThrow("Integration suite failed");
      expect(read).toBe(false);
    }
  });

  it("seeds an empty database, reuses a complete seed and refuses a partial one", () => {
    expect(seedPlan({ venue: false, diary: false })).toBe("seed");
    expect(seedPlan({ venue: true, diary: true })).toBe("reuse");
    // A seed stopped after its first write (the venue) and before its last (the diary week).
    expect(() => seedPlan({ venue: true, diary: false }))
      .toThrow("partial seed: drop and recreate venviewer_integration_test");
    expect(() => seedPlan({ venue: false, diary: true })).toThrow("partial seed");
  });
});
