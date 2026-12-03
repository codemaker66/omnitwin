import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  INTEGRATION_TEST_FILE,
  assertIntegrationMigrationJournal,
  requireCompleteIntegrationReport,
  requireIntegrationTestDatabaseUrl,
} from "../scripts/run-integration-postgres-tests.js";

// ---------------------------------------------------------------------------
// The integration suite's CI gate (T-794), its pure checks: no database.
// The target guard's refusals are integration-database-target.test.ts's;
// here, only that the gate never skips. Every URL here is synthetic.
// ---------------------------------------------------------------------------

const apiRoot = resolve(import.meta.dirname, "../..");
const ci = "postgresql://postgres:postgres@127.0.0.1:55477/venviewer_integration_test";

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
    const passed = { status: "passed" };
    const skipped = { status: "skipped" };
    const file = { name: join(apiRoot, INTEGRATION_TEST_FILE), status: "passed", assertionResults: [passed, passed, passed] };
    const report = {
      success: true, numFailedTests: 0, numFailedTestSuites: 0,
      numPendingTests: 0, numPendingTestSuites: 0, numTodoTests: 0,
      numPassedTests: 3, numTotalTests: 3, testResults: [file],
    };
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
});
