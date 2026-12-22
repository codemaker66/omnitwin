import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "../db/client.js";

// The nightly script for plans kept as one document (T-926). Its log is public
// with the repository, so it says counts and no more; a plan that differs from
// its document, or a pass that could not run, fails the job so that somebody
// looks. What the two passes do is tested on PostgreSQL
// (plan-verify-postgres.test.ts).

const { verifyMock, pruneMock } = vi.hoisted(() => ({ verifyMock: vi.fn(), pruneMock: vi.fn() }));
vi.mock("../services/plan-verify.js", () => ({ verifyPlanProjections: verifyMock, pruneOldSaveRecords: pruneMock }));

const { runPlanNightly } = await import("../scripts/run-plan-nightly.js");

const db = {} as Database;
const now = new Date("2026-12-22T03:00:00.000Z");

/** What a run logged, and what it ended with. */
async function run(): Promise<{ readonly lines: readonly string[]; readonly ended: unknown }> {
  const lines: string[] = [];
  const ended = await runPlanNightly(db, now, (line) => { lines.push(line); }).catch((error: unknown) => error);
  return { lines, ended };
}

beforeEach(() => {
  vi.clearAllMocks();
  verifyMock.mockResolvedValue({ checked: 12, mismatched: 0 });
  pruneMock.mockResolvedValue(5);
});

describe("the nightly script for document plans", () => {
  it("does not run when it is imported", async () => {
    vi.resetModules();
    await import("../scripts/run-plan-nightly.js");
    expect(verifyMock).not.toHaveBeenCalled();
    expect(pruneMock).not.toHaveBeenCalled();
  });

  it("compares every plan, removes records older than thirty days, and logs counts only", async () => {
    const { lines, ended } = await run();
    expect(ended).toEqual({ checked: 12, mismatched: 0, saveRecordsRemoved: 5 });
    // Every plan: the night's check has no limit.
    expect(verifyMock.mock.calls).toEqual([[db]]);
    expect(pruneMock.mock.calls).toEqual([[db, 30, now]]);
    expect(lines).toEqual([
      "[plans] Compared 12 document plan(s) with their stored documents; 0 differ(s)",
      "[plans] Removed 5 save record(s) older than 30 days",
    ]);
  });

  it("a plan that differs fails the job after the other pass has run, and the log gives its count and not the plan", async () => {
    verifyMock.mockResolvedValue({ checked: 12, mismatched: 2 });
    const { lines, ended } = await run();
    expect(ended).toBeInstanceOf(Error);
    expect(lines).toEqual([
      "[plans] Compared 12 document plan(s) with their stored documents; 2 differ(s)",
      "[plans] The audit log names each plan that differs; no plan was changed",
      "[plans] Removed 5 save record(s) older than 30 days",
    ]);
  });

  it("a pass that fails holds back neither the other nor the failure, and its error is not logged", async () => {
    const said = "Failed query: params: 0f8fad5b-d9cb-469f-a165-70867728950e, Morag Erasable";
    verifyMock.mockRejectedValue(new Error(said));
    const one = await run();
    expect(one.ended).toEqual(new Error(said));
    expect(one.lines).toEqual(["[plans] The comparison pass failed", "[plans] Removed 5 save record(s) older than 30 days"]);
    pruneMock.mockRejectedValue(new Error(said));
    const both = await run();
    expect(both.ended).toBeInstanceOf(AggregateError);
    expect(both.lines).toEqual(["[plans] The comparison pass failed", "[plans] The save record pass failed"]);
  });
});
