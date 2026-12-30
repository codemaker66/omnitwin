import { readFileSync } from "node:fs";
import { join } from "node:path";
import { jobTarget, parseTargets, type JobTarget } from "./scoreboard.js";

// ---------------------------------------------------------------------------
// The one committed targets file (../targets.json), read once and checked.
// A journey asks for its job by number and is given the target it must stay
// inside; no journey carries a number of its own.
// ---------------------------------------------------------------------------

/** Where the targets are written. */
export const TARGETS_FILE = join(import.meta.dirname, "..", "targets.json");

let read: readonly JobTarget[] | null = null;

/** All twenty-one jobs' targets, checked as they are read. */
export function targets(): readonly JobTarget[] {
  read ??= parseTargets(JSON.parse(readFileSync(TARGETS_FILE, "utf8")) as unknown);
  return read;
}

/** The target of the job with this number. */
export function targetFor(n: number): JobTarget {
  return jobTarget(targets(), n);
}
