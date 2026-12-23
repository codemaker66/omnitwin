import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  PLATFORM_POSTGRES_TEST_FILES,
  platformFilesInShard,
  platformShardFromArguments,
  requireCompleteTestReport,
} from "../scripts/run-platform-postgres-tests.js";

// ---------------------------------------------------------------------------
// The platform database gate in shards (T-807). CI runs one job for each
// shard, and .github/scripts/record-only-scope.test.mjs holds the workflow to
// one job for each of 1 to the count. What is left to show is here: the shards
// of any count are the whole list with no file twice, a run that misses a file
// of its own shard fails, and a mistyped shard is refused.
// ---------------------------------------------------------------------------

const apiRoot = resolve(import.meta.dirname, "../..");
const all: readonly string[] = PLATFORM_POSTGRES_TEST_FILES;

describe("platformFilesInShard", () => {
  it("gives every file to exactly one shard, whatever the count, and the counts differ by one at most", () => {
    expect(new Set(all).size).toBe(all.length);
    for (const count of [1, 2, 3, 4, 7]) {
      const shards = Array.from({ length: count }, (_, index) => platformFilesInShard({ index: index + 1, count }));
      expect(shards.flat().sort(), String(count)).toEqual([...all].sort());
      const sizes = shards.map((files) => files.length);
      expect(Math.max(...sizes) - Math.min(...sizes), String(count)).toBeLessThanOrEqual(1);
    }
  });

  it("shares out files that stand together, and runs them all without a shard", () => {
    const files = ["a", "b", "c", "d", "e"];
    expect(platformFilesInShard({ index: 1, count: 2 }, files)).toEqual(["a", "c", "e"]);
    expect(platformFilesInShard({ index: 2, count: 2 }, files)).toEqual(["b", "d"]);
    expect(platformFilesInShard(null, files)).toEqual(files);
    expect(platformFilesInShard(null)).toEqual(all);
  });
});

describe("platformShardFromArguments", () => {
  it("reads no arguments as the whole list, and a shard as it is written", () => {
    expect(platformShardFromArguments([])).toBeNull();
    expect(platformShardFromArguments(["--shard", "1/2"])).toEqual({ index: 1, count: 2 });
    expect(platformShardFromArguments(["--shard", "2/2"])).toEqual({ index: 2, count: 2 });
  });

  it("refuses anything else, so a mistyped shard never runs as something else", () => {
    for (const argv of [["--shard"], ["--shard", ""], ["--shard", "0/2"], ["--shard", "3/2"], ["--shard=1/2"], ["1/2"], ["--shard", "1/2", "extra"],
      ["--", "--shard", "1/2"], ["--shard", "/2"]]) {
      expect(() => platformShardFromArguments(argv), argv.join(" ")).toThrow("Usage:");
    }
    expect(() => platformShardFromArguments(["--shard", `1/${String(all.length + 1)}`])).toThrow("more shards than");
  });
});

describe("requireCompleteTestReport", () => {
  let directory: string | undefined;
  afterEach(async () => {
    if (directory !== undefined) await rm(directory, { recursive: true, force: true });
    directory = undefined;
  });

  /** Vitest's JSON report of a run in which these files each passed two tests, or as `status` says. */
  async function reportOf(files: readonly string[], status = "passed"): Promise<string> {
    directory ??= await mkdtemp(join(tmpdir(), "platform-shard-"));
    const path = join(directory, "vitest.json");
    const skipped = status === "passed" ? 0 : files.length;
    const total = files.length * 2;
    await writeFile(path, JSON.stringify({
      success: true, numFailedTests: 0, numFailedTestSuites: 0, numPendingTests: skipped, numPendingTestSuites: 0, numTodoTests: 0,
      numPassedTests: total - skipped, numTotalTests: total,
      testResults: files.map((file) => ({ name: resolve(apiRoot, file).replaceAll("\\", "/"), status: "passed",
        assertionResults: [{ status: "passed" }, { status }] })),
    }));
    return path;
  }

  it("passes a shard's report that holds its files, each run in full", async () => {
    const mine = platformFilesInShard({ index: 2, count: 2 });
    await expect(requireCompleteTestReport(await reportOf(mine), mine)).resolves.toMatchObject({ passed: mine.length * 2, skipped: 0 });
  });

  it("fails one that misses a file of the shard, holds another shard's in its place, or skipped a test", async () => {
    const mine = platformFilesInShard({ index: 1, count: 2 });
    const [other] = platformFilesInShard({ index: 2, count: 2 });
    if (other === undefined) throw new Error("No other shard");
    await expect(requireCompleteTestReport(await reportOf(mine.slice(1)), mine)).rejects.toThrow("did not execute every required file");
    await expect(requireCompleteTestReport(await reportOf([...mine.slice(1), other]), mine)).rejects.toThrow("did not execute every required file");
    await expect(requireCompleteTestReport(await reportOf(mine, "skipped"), mine)).rejects.toThrow("failed, skipped, missing or invalid");
  });
});
