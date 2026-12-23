import { access, appendFile, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

// ---------------------------------------------------------------------------
// Where a live AI evaluation keeps what it paid for. The folder is claimed
// before the first call, so a run whose results could not be kept spends
// nothing; each reading is written as it finishes, so a run that dies halfway
// keeps every one it paid for; and nothing is ever written over an earlier
// run's files, which hold answers that cannot be had again for free.
// ---------------------------------------------------------------------------

/** The whole report, written once at the end. */
export const RESULTS_FILE = "results.json";
/** One JSON line for each reading, in order, written as it finishes. */
export const READINGS_FILE = "readings.jsonl";

export interface EvalResultsFolder {
  /** Keeps one finished reading. */
  readonly keep: (reading: unknown) => Promise<void>;
  /** Writes the run's report. */
  readonly finish: (report: unknown) => Promise<void>;
}

function codeOf(error: unknown): string | undefined {
  return error instanceof Error && "code" in error && typeof error.code === "string" ? error.code : undefined;
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

/** Claims `folder` for one run, or says in plain words why it cannot be used. */
export async function openEvalResults(folder: string): Promise<EvalResultsFolder> {
  const readings = join(folder, READINGS_FILE);
  const results = join(folder, RESULTS_FILE);
  const taken = `${folder} already holds an earlier run's results. Name another folder with --out. Nothing was sent.`;
  try {
    await mkdir(folder, { recursive: true });
    if (await exists(results)) throw new Error(taken);
    // "wx" makes the file or fails: two runs started at once cannot share it.
    await writeFile(readings, "", { flag: "wx" });
  } catch (error) {
    if (error instanceof Error && error.message === taken) throw error;
    if (codeOf(error) === "EEXIST" && await exists(readings)) throw new Error(taken);
    throw new Error(`Results cannot be kept in ${folder} (${codeOf(error) ?? "unknown error"}). Nothing was sent.`);
  }
  return {
    keep: (reading) => appendFile(readings, `${JSON.stringify(reading)}\n`),
    finish: (report) => writeFile(results, `${JSON.stringify(report, null, 2)}\n`, { flag: "wx" }),
  };
}
