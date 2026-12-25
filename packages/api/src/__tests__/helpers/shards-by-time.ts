import { readFileSync } from "node:fs";
import { relative } from "node:path";
import { BaseSequencer, type TestSpecification } from "vitest/node";

// ---------------------------------------------------------------------------
// How --shard deals this package's test files out.
//
// Vitest's own way cuts the list into runs of equal length, by a hash of each
// file's path. Here three files take as long as two hundred others, so the
// longest of ten such shards took nearly twice as long as the shortest. This
// deals the files out by measured time instead: the slowest first, each to the
// shard with the least to do so far.
//
// The times are shard-times.json, beside this file: the files that take more than three
// seconds. Every other file counts as the start of a file, which is most of
// what it costs. A time that is out of date, or missing for a new file, makes
// the shards less even and nothing else: which shard a file falls in depends on
// the list and the times alone, so shards that see the same checkout still run
// every file once between them. Renew them from any run's reports:
//
//   node .github/scripts/api-shard-times.mjs <folder with the reports of one run>
// ---------------------------------------------------------------------------

/** What a file costs before and around its tests, in seconds: its worker, its imports, its set-up. */
export const START_OF_A_FILE = 2.1;

/** Deals `files` out to `count` shards; answers each shard's files, in the order of the list. */
export function dealByTime(files: readonly string[], seconds: Readonly<Record<string, number>>, count: number): string[][] {
  if (!Number.isInteger(count) || count < 1) throw new Error("The number of shards must be a whole number, one or more");
  if (new Set(files).size !== files.length) throw new Error("A test file is in the list twice");
  const cost = (file: string): number => START_OF_A_FILE + (seconds[file] ?? 0);
  // By time, then by name, so that every shard deals the same way whatever order it found the files in.
  const slowestFirst = [...files].sort((one, other) => cost(other) - cost(one) || (one < other ? -1 : 1));
  const shards = Array.from({ length: count }, () => ({ total: 0, files: new Set<string>() }));
  for (const file of slowestFirst) {
    const lightest = shards.reduce((least, shard) => (shard.total < least.total ? shard : least));
    lightest.total += cost(file);
    lightest.files.add(file);
  }
  return shards.map((shard) => files.filter((file) => shard.files.has(file)));
}

function measuredSeconds(): Record<string, number> {
  const times: unknown = JSON.parse(readFileSync(new URL("shard-times.json", import.meta.url), "utf8"));
  if (typeof times !== "object" || times === null) throw new Error("shard-times.json must hold seconds by file");
  return Object.fromEntries(Object.entries(times).map(([file, seconds]) => {
    if (typeof seconds !== "number" || !(seconds > 0)) throw new Error(`shard-times.json: ${file} needs a number of seconds above zero`);
    return [file, seconds];
  }));
}

interface Run {
  readonly root: string;
  readonly shard?: { readonly index: number; readonly count: number } | undefined;
}

/** The files that this run's shard has to do: every one of them when the run has no shards. */
export function filesOfShard<File extends { readonly moduleId: string }>(files: readonly File[], { root, shard }: Run): File[] {
  if (shard === undefined) return [...files];
  const byPath = new Map(files.map((file) => [relative(root, file.moduleId).replaceAll("\\", "/"), file]));
  if (byPath.size !== files.length) throw new Error("Two test files have one path");
  const mine = new Set(dealByTime([...byPath.keys()], measuredSeconds(), shard.count)[shard.index - 1]);
  return [...byPath].filter(([path]) => mine.has(path)).map(([, file]) => file);
}

export class ShardsByTime extends BaseSequencer {
  override shard(files: TestSpecification[]): Promise<TestSpecification[]> {
    return Promise.resolve(filesOfShard(files, this.ctx.config));
  }
}
