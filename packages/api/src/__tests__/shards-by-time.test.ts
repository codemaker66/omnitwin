import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import type { TestSpecification, Vitest } from "vitest/node";
import { dealByTime, ShardsByTime, START_OF_A_FILE } from "./helpers/shards-by-time.js";

const root = resolve(import.meta.dirname, "../..");
const times = JSON.parse(readFileSync(join(import.meta.dirname, "helpers/shard-times.json"), "utf8")) as Record<string, number>;
const files = readdirSync(join(root, "src"), { recursive: true, encoding: "utf8" })
  .filter((file) => file.endsWith(".test.ts")).map((file) => `src/${file.replaceAll("\\", "/")}`);

describe("how CI's shards share the API's test files", () => {
  it.each([1, 2, 7, 10])("runs every file exactly once in %i shards", (count) => {
    const dealt = dealByTime(files, times, count);
    expect(dealt).toHaveLength(count);
    expect(dealt.flat().sort()).toEqual([...files].sort());
  });

  it("deals the same way whatever order the files were found in", () => {
    const sorted = (shards: string[][]): string[][] => shards.map((shard) => [...shard].sort());
    expect(sorted(dealByTime([...files].reverse(), times, 10))).toEqual(sorted(dealByTime(files, times, 10)));
  });

  it("leaves no shard with far more to do than the rest", () => {
    const totals = dealByTime(files, times, 10).map((shard) => shard.reduce((sum, file) => sum + START_OF_A_FILE + (times[file] ?? 0), 0));
    expect(Math.max(...totals)).toBeLessThan(1.25 * (totals.reduce((sum, one) => sum + one, 0) / totals.length));
  });

  it("gives a slow file a shard with little else in it", () => {
    expect(dealByTime(["a", "b", "c", "d"], { c: 60 }, 2)).toEqual([["c"], ["a", "b", "d"]]);
  });

  it("keeps a time only for a file there is", () => {
    // A renamed file loses its time and is dealt as a quick one, which makes the shards uneven.
    for (const file of Object.keys(times)) expect(existsSync(join(root, file)), file).toBe(true);
  });

  it("has Vitest run each shard's own files: the twelve lanes together, every file there is", async () => {
    const found = files.map((file) => ({ moduleId: join(root, file) }) as TestSpecification);
    const shardOf = (shard: { index: number; count: number } | undefined): Promise<TestSpecification[]> =>
      new ShardsByTime({ config: { root, shard } } as unknown as Vitest).shard(found);
    const lanes = await Promise.all(Array.from({ length: 12 }, (_, lane) => shardOf({ index: lane + 1, count: 12 })));
    expect(Math.min(...lanes.map((lane) => lane.length))).toBeGreaterThan(0);
    expect(lanes.flat().map((file) => file.moduleId).sort()).toEqual(found.map((file) => file.moduleId).sort());
    expect(await shardOf(undefined)).toEqual(found);
  });

  it("refuses a list with a file in it twice, and no shards at all", () => {
    expect(() => dealByTime(["a", "a"], {}, 2)).toThrow("twice");
    expect(() => dealByTime(["a"], {}, 0)).toThrow("one or more");
  });
});
