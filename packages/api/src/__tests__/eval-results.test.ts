import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { READINGS_FILE, RESULTS_FILE, openEvalResults } from "../evals/eval-results.js";

// What a live evaluation paid for is on disk as soon as it has it, and no run writes over another's.
describe("an evaluation's results folder", () => {
  let dir = "";
  beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), "eval-results-")); });
  afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

  it("makes the folder, keeps each reading on its own line, and writes the report at the end", async () => {
    const out = join(dir, "deep", "run");
    const kept = await openEvalResults(out);
    await kept.keep({ id: "one", text: "two\nlines" });
    expect(await readFile(join(out, READINGS_FILE), "utf8")).toBe('{"id":"one","text":"two\\nlines"}\n');
    expect(await readdir(out)).toEqual([READINGS_FILE]);
    await kept.keep({ id: "two" });
    await kept.finish({ readings: 2 });
    expect(JSON.parse(await readFile(join(out, RESULTS_FILE), "utf8"))).toEqual({ readings: 2 });
  });

  it.each([READINGS_FILE, RESULTS_FILE])("refuses a folder that already holds an earlier run's %s, and leaves it as it was", async (name) => {
    await writeFile(join(dir, name), "paid for");
    await expect(openEvalResults(dir)).rejects.toThrow(/already holds an earlier run's results/u);
    expect(await readdir(dir)).toEqual([name]);
    expect(await readFile(join(dir, name), "utf8")).toBe("paid for");
  });

  it("gives one folder to one of two runs started at once", async () => {
    const both = await Promise.allSettled([openEvalResults(dir), openEvalResults(dir)]);
    expect(both.map((run) => run.status).sort()).toEqual(["fulfilled", "rejected"]);
  });

  it("says so, before anything is spent, when the folder cannot be made", async () => {
    await writeFile(join(dir, "a-file"), "");
    await expect(openEvalResults(join(dir, "a-file", "run"))).rejects.toThrow(/Results cannot be kept in .*Nothing was sent/u);
  });
});
