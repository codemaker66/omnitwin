import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "../db/client.js";

// The nightly script for plans kept as one document (T-926). Its log is public
// with the repository, so it says counts and no more; a plan that differs from
// its document, or a pass that could not run, fails the job so that somebody
// looks. What the two passes do is tested on PostgreSQL
// (plan-verify-postgres.test.ts).

const { verifyMock, pruneMock, createDbMock } = vi.hoisted(() => ({ verifyMock: vi.fn(), pruneMock: vi.fn(), createDbMock: vi.fn() }));
vi.mock("../services/plan-verify.js", () => ({ verifyPlanProjections: verifyMock, pruneOldSaveRecords: pruneMock }));
vi.mock("../db/client.js", () => ({ createDb: createDbMock }));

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
  verifyMock.mockResolvedValue({ checked: 12, mismatched: 0, unread: 0 });
  pruneMock.mockResolvedValue(5);
});

describe("the nightly script for document plans", () => {
  afterEach(() => { vi.unstubAllEnvs(); });

  it("does not run when it is imported", async () => {
    // With a database named: without one a script that did run would stop at its first line, and nothing here would show it.
    vi.stubEnv("DATABASE_URL", "postgres://nobody.invalid/none");
    vi.resetModules();
    await import("../scripts/run-plan-nightly.js");
    expect(createDbMock).not.toHaveBeenCalled();
    expect(verifyMock).not.toHaveBeenCalled();
    expect(pruneMock).not.toHaveBeenCalled();
  });

  it("compares every plan, removes records older than thirty days, and logs counts only", async () => {
    const { lines, ended } = await run();
    expect(ended).toEqual({ checked: 12, mismatched: 0, unread: 0, saveRecordsRemoved: 5 });
    // Every plan: the night's check has no limit.
    expect(verifyMock.mock.calls).toEqual([[db]]);
    expect(pruneMock.mock.calls).toEqual([[db, 30, now]]);
    expect(lines).toEqual([
      "[plans] Compared 12 document plan(s) with their stored documents; 0 differ(s)",
      "[plans] Removed 5 save record(s) older than 30 days",
    ]);
  });

  it("a plan that differs fails the job after the other pass has run, and the log gives its count and not the plan", async () => {
    verifyMock.mockResolvedValue({ checked: 12, mismatched: 2, unread: 0 });
    const { lines, ended } = await run();
    expect(ended).toBeInstanceOf(Error);
    expect(lines).toEqual([
      "[plans] Compared 12 document plan(s) with their stored documents; 2 differ(s)",
      "[plans] The audit log names each of them; no plan was changed",
      "[plans] Removed 5 save record(s) older than 30 days",
    ]);
  });

  it("a plan that could not be compared fails the job as well, though none that could differs", async () => {
    verifyMock.mockResolvedValue({ checked: 11, mismatched: 0, unread: 1 });
    const { lines, ended } = await run();
    expect(ended).toBeInstanceOf(Error);
    expect(lines).toEqual([
      "[plans] Compared 11 document plan(s) with their stored documents; 0 differ(s)",
      "[plans] 1 more document plan(s) could not be compared",
      "[plans] The audit log names each of them; no plan was changed",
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

describe("the script itself, as a job runs it", () => {
  const [argv1, exitCode] = [process.argv[1], process.exitCode];
  afterEach(() => {
    if (argv1 !== undefined) process.argv[1] = argv1;
    process.exitCode = exitCode;
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  /** Loads the file as the program that was started: the code it ends with first, and everything it printed until then. */
  async function runAsTheScript(databaseUrl: string): Promise<{ readonly code: unknown; readonly printed: readonly string[] }> {
    const printed: string[] = [];
    const print = (...words: unknown[]): void => { printed.push(words.map(String).join(" ")); };
    vi.spyOn(console, "log").mockImplementation(print);
    vi.spyOn(console, "error").mockImplementation(print);
    vi.stubEnv("DATABASE_URL", databaseUrl);
    createDbMock.mockReturnValue(db);
    process.argv[1] = resolve(import.meta.dirname, "../scripts/run-plan-nightly.ts");
    const ended = new Promise<{ readonly code: unknown; readonly printed: readonly string[] }>((done) => {
      vi.spyOn(process, "exit").mockImplementation((code) => {
        done({ code, printed: [...printed] });
        return undefined as never;
      });
    });
    vi.resetModules();
    await import("../scripts/run-plan-nightly.js");
    return ended;
  }

  it("ends with 1 after a failure, and prints no word of the error", async () => {
    verifyMock.mockRejectedValue(new Error("Failed query: params: 0f8fad5b-d9cb-469f-a165-70867728950e, Morag Erasable"));
    expect(await runAsTheScript("postgres://nobody.invalid/none")).toEqual({
      code: 1,
      printed: ["[plans] The comparison pass failed", "[plans] Removed 5 save record(s) older than 30 days", "[plans] Failed: Error"],
    });
  });

  it("ends with 1 when a plan differs, and when no database is named", async () => {
    verifyMock.mockResolvedValue({ checked: 12, mismatched: 2, unread: 0 });
    expect(await runAsTheScript("postgres://nobody.invalid/none")).toMatchObject({ code: 1 });
    // The exit is a stand-in, so what follows it here is held: a real one ends the program.
    verifyMock.mockReturnValue(new Promise(() => undefined));
    expect(await runAsTheScript("")).toEqual({ code: 1, printed: ["[plans] DATABASE_URL is not set"] });
  });

  it("ends with 0 when both passes have run, and stands at 1 until then", async () => {
    let standsAt: unknown;
    pruneMock.mockImplementation(() => { standsAt = process.exitCode; return Promise.resolve(5); });
    const { code, printed } = await runAsTheScript("postgres://nobody.invalid/none");
    expect(code).toBe(0);
    expect(standsAt).toBe(1);
    expect(printed.at(-1)).toBe("[plans] Done");
    expect(createDbMock).toHaveBeenLastCalledWith("postgres://nobody.invalid/none");
  });
});
