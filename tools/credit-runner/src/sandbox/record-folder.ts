import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, rmdir } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { describeError } from "../task.js";
import { renameHeld } from "./folders.js";

// A run folder that `collect` writes into again: whose run it holds, what only
// the run's own launcher knew, and how a rebuilt record takes the old one's
// place without losing it.

/** What a collect writes, and so what it moves aside first. kickoff.md stays: it is the run's own, and no collect writes one. */
const RECORD_NAMES = ["events.jsonl", "outputs", "result.json", "review.md", "session.json"] as const;

/** What the run's own launcher saw, which the session's history does not tell. */
const factsSchema = z.object({
  timedOut: z.boolean().catch(false),
  archived: z.boolean().catch(false),
  runningAfterFinish: z.boolean().catch(false),
  stopInterrupted: z.boolean().catch(false),
  errors: z.array(z.string()).catch([]),
});
export type EarlierFacts = z.infer<typeof factsSchema>;

const earlierRecordSchema = z.object({ result: factsSchema.extend({ sessionId: z.string() }) });
const sessionSchema = z.object({ id: z.string() });
/** The kickoff's line that names the run (renderKickoff). */
const KICKOFF_RUN = /^Run id \(the session's metadata `run`\): (\S+)\s*$/mu;

async function textOf(file: string): Promise<string | null> {
  return readFile(file, "utf8").catch((error: unknown) => {
    if (error instanceof Error && "code" in error && (error.code === "ENOENT" || error.code === "ENOTDIR")) return null;
    throw error;
  });
}

/** What `file` holds as `schema`; null when it is missing, or was cut off part way. */
async function jsonOf<T>(file: string, schema: z.ZodType<T>): Promise<T | null> {
  const text = await textOf(file);
  if (text === null) return null;
  try {
    return schema.safeParse(JSON.parse(text)).data ?? null;
  } catch {
    return null;
  }
}

/**
 * What an earlier record of this same session says that only its launcher
 * knew; null when there is none. Throws when the folder holds another session's
 * run, by the first of its files that says whose it is.
 */
export async function readEarlierRun(runDir: string, sessionId: string, runId: string | undefined): Promise<EarlierFacts | null> {
  const refuse = (whose: string): never => {
    throw new Error(`${runDir} holds the run of another session (${whose}), not ${sessionId}'s; give --run-dir a folder of its own`);
  };
  const earlier = (await jsonOf(path.join(runDir, "result.json"), earlierRecordSchema))?.result ?? null;
  const owner = earlier?.sessionId ?? (await jsonOf(path.join(runDir, "session.json"), sessionSchema))?.id;
  if (owner !== undefined) return owner === sessionId ? earlier : refuse(owner);
  const run = KICKOFF_RUN.exec((await textOf(path.join(runDir, "kickoff.md"))) ?? "")?.[1];
  return run === undefined || runId === undefined || run === runId ? null : refuse(`run ${run}`);
}

/**
 * A new folder in the run folder to build a record in, and `discard`, which
 * removes it again, and the run folder too if this made it, and passes the
 * error on.
 */
export async function stagingFolder(runDir: string): Promise<{ readonly folder: string; readonly discard: (error: unknown) => Promise<never> }> {
  const existed = existsSync(runDir);
  await mkdir(runDir, { recursive: true });
  const folder = await mkdtemp(path.join(runDir, "collecting-"));
  return {
    folder,
    discard: async (error) => {
      // What went wrong is the error to report, not a leftover that could not be removed.
      await rm(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }).catch(() => undefined);
      if (!existed) await rmdir(runDir).catch(() => undefined);
      throw error;
    },
  };
}

/**
 * Puts the record built in `staging` in the run folder's place for it. What was
 * there goes together into a folder of its own, `earlier-<stamp>`, so no patch
 * of an earlier collection lies among the new ones, and nothing is deleted. If
 * that cannot be finished, both are still there, and the error says where.
 */
export async function putInPlace(staging: string, runDir: string, stamp: string): Promise<void> {
  // An empty outputs folder is no work to keep.
  await rmdir(path.join(runDir, "outputs")).catch(() => undefined);
  const present = RECORD_NAMES.filter((name) => existsSync(path.join(runDir, name)));
  let kept: string | null = null;
  try {
    if (present.length > 0) {
      kept = await newFolder(path.join(runDir, `earlier-${stamp}`));
      for (const name of present) await renameHeld(path.join(runDir, name), path.join(kept, name));
    }
    for (const name of RECORD_NAMES) if (existsSync(path.join(staging, name))) await renameHeld(path.join(staging, name), path.join(runDir, name));
    await rmdir(staging);
  } catch (error) {
    throw new Error(
      `the new record is whole but could not be put in ${runDir} (${describeError(error)}): what is not there yet is in ${staging}${kept === null ? "" : `, and the earlier record is in ${kept}`}. Close what has one of these files open and run the command again`,
      { cause: error },
    );
  }
}

/** Makes `folder`, or `folder-2` and so on when it is there. */
async function newFolder(folder: string): Promise<string> {
  for (let count = 1; ; count += 1) {
    const name = count === 1 ? folder : `${folder}-${String(count)}`;
    try {
      await mkdir(name);
      return name;
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) throw error;
    }
  }
}
