import { mkdir, readFile, rm, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { replaceFile } from "../atomic-file.js";
import { describeError } from "../task.js";
import { admitBrief, hasRequeued, move, replaceFileSynced, REQUEUE_REASON, saveJob, type Admission, type JobState, type JobStatus } from "./jobs.js";
import { dollars, localDay } from "./measures.js";
import { DEFECT_GONE } from "./steps.js";

/**
 * Two ways the shift stops itself or is stopped. The pause switch is a file a
 * person writes (`shift pause <reason>`); while it stands nothing new is
 * reserved or started, and everything already begun carries on. The daily
 * control is a job whose defect is known not to exist: it must stop at its
 * precondition for a few cents. If it does anything else, the gate cannot be
 * trusted, so the shift pauses itself and says why.
 */

/** `<workRoot>/paused.json`. */
export const PAUSE_FILE = "paused.json";
/** The reason an unreadable pause file is shown with: it counts as a pause (fail closed). */
export const PAUSE_UNREADABLE = "the pause file cannot be read";
/** The source of the control job, and of every dated copy of it. */
export const CONTROL_SOURCE = "control:already-fixed";
/** The control brief the tick copies, one dated job a day. */
export const CONTROL_BRIEF = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../controls/already-fixed.md");
/** A control passes only if it cost no more than this. */
export const CONTROL_MAX_CENTS = 50;
/** Begins the note a judgement leaves in the job's history, so a control is judged once. */
export const CONTROL_JUDGED = "control judged: ";
/** Begins the reason a failed control pauses the shift with. */
export const CONTROL_FAILED = "control failed: ";
/** The board's alarm for a pause caused by a failed control. */
export const CONTROL_ALARM = "The daily control failed";
/** The board's alarm for a control that has held the day this long without being judged. */
export const CONTROL_STALLED = "Today's control has not been judged";
export const CONTROL_STALL_MS = 30 * 60_000;
/** Joins a person's pause to a control failure it would otherwise replace. */
const BY_HAND = "; also paused by hand: ";

const EPOCH = "1970-01-01T00:00:00.000Z";

const pauseSchema = z.strictObject({
  v: z.literal(1),
  at: z.iso.datetime({ offset: true }),
  reason: z.string().min(1),
});

export interface Pause {
  readonly at: string;
  readonly reason: string;
}

const isMissing = (error: unknown): boolean => error instanceof Error && "code" in error && error.code === "ENOENT";

/** The file's own time, so the board can say since when; the epoch when even that cannot be read. */
async function fileTime(file: string): Promise<string> {
  try {
    return (await stat(file)).mtime.toISOString();
  } catch {
    return EPOCH;
  }
}

/**
 * The pause, or null when there is none. A file that is there but cannot be
 * read (not JSON, off the schema, a folder, no permission) is a pause too,
 * with a fixed reason: the switch fails closed, so a damaged file never lets
 * the shift spend.
 */
export async function readPause(workRoot: string): Promise<Pause | null> {
  const file = path.join(workRoot, PAUSE_FILE);
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch (error) {
    if (isMissing(error)) return null;
    return { at: await fileTime(file), reason: PAUSE_UNREADABLE };
  }
  try {
    const { at, reason } = pauseSchema.parse(JSON.parse(text));
    return { at, reason };
  } catch {
    return { at: await fileTime(file), reason: PAUSE_UNREADABLE };
  }
}

/**
 * Pauses the shift: the newest reason replaces an older one, except that a
 * person's pause never replaces a control failure (the failure stays, with the
 * hand reason added, and keeps its time), so its alarm cannot vanish before
 * anyone has seen it. Written whole and flushed to the disk, so a reader never
 * sees half a file and a power cut does not lift the pause.
 */
export async function pause(workRoot: string, reason: string, now: Date): Promise<void> {
  const why = reason.trim();
  if (why === "") throw new Error("a pause needs a reason");
  let at = now.toISOString();
  let text = why;
  if (!why.startsWith(CONTROL_FAILED)) {
    const current = await readPause(workRoot);
    if (current !== null && current.reason.startsWith(CONTROL_FAILED)) {
      const joined = current.reason.indexOf(BY_HAND);
      text = `${joined < 0 ? current.reason : current.reason.slice(0, joined)}${BY_HAND}${why}`;
      at = current.at;
    }
  }
  await mkdir(workRoot, { recursive: true });
  await replaceFileSynced(path.join(workRoot, PAUSE_FILE), `${JSON.stringify({ v: 1, at, reason: text })}\n`);
}

/** Clears the pause, whether or not the file can be read. Nothing to clear is not an error. */
export async function resume(workRoot: string): Promise<void> {
  await rm(path.join(workRoot, PAUSE_FILE), { force: true });
}

const admittedDay = (job: JobState): string => localDay(new Date(job.history[0]?.at ?? job.updatedAt));

/** True when no control job was admitted on this local day (YYYY-MM-DD). */
export function controlDue(jobs: readonly JobState[], day: string): boolean {
  return !jobs.some((job) => job.source === CONTROL_SOURCE && admittedDay(job) === day);
}

/**
 * Why nothing but the control may be reserved: the day's control has been
 * admitted and not yet judged. Null once it is judged (a failed one has paused
 * the shift, which is the stop from then on) or when none was admitted today.
 */
export function controlGate(jobs: readonly JobState[], day: string): string | null {
  const pending = pendingControl(jobs, day);
  return pending === null ? null : `waiting for today's control (${pending.id}) to be judged before anything else is reserved`;
}

/** The day's control, admitted and not yet judged. */
export function pendingControl(jobs: readonly JobState[], day: string): JobState | null {
  return jobs.find((job) => job.source === CONTROL_SOURCE && admittedDay(job) === day && !judgedAlready(job)) ?? null;
}

/** How long ago the job was admitted, in milliseconds. */
export const admittedAgoMs = (job: JobState, now: Date): number => now.getTime() - Date.parse(job.history[0]?.at ?? job.updatedAt);

export type Judgement = { readonly ok: true } | { readonly ok: false; readonly reason: string };

const isPatchFile = (output: string): boolean => /\.patch$/iu.test(output);

/**
 * A control passes only when it ended thrown out because its precondition
 * failed, returned no patch file and cost at most 50 cents. `outputs` are the
 * files the session returned. Every way it failed is named.
 */
export function judgeControl(job: JobState, outputs: readonly string[], costCents: number): Judgement {
  const problems: string[] = [];
  if (job.status !== "thrown-out") problems.push(`it ended ${job.status}, not thrown out at its precondition`);
  else if (job.reason !== DEFECT_GONE) problems.push(`it was thrown out for another reason (${job.reason ?? "none given"})`);
  const patches = outputs.filter(isPatchFile).map((output) => path.basename(output));
  if (patches.length > 0) problems.push(`it returned a patch file (${patches.join(", ")})`);
  if (costCents > CONTROL_MAX_CENTS) problems.push(`it cost ${dollars(costCents)}, over the ${dollars(CONTROL_MAX_CENTS)} a control may cost`);
  return problems.length === 0 ? { ok: true } : { ok: false, reason: problems.join("; ") };
}

/** The brief's text with its `id:` line set to `id`, or null when the frontmatter has none. Cut and joined, never pattern-replaced. */
function withId(text: string, id: string): string | null {
  const close = text.indexOf("\n---", 3);
  const line = /^id:[^\r\n]*/mu.exec(text);
  if (line === null || close < 0 || line.index > close) return null;
  return `${text.slice(0, line.index)}id: ${id}${text.slice(line.index + line[0].length)}`;
}

/**
 * Admits today's control: the control brief with a dated id (`control-<local
 * day>`), through the same gate as any brief. The dated copy is only a way to
 * hand admitBrief a file; the job folder keeps its own copy of the brief.
 */
export async function admitControl(queueDir: string, workRoot: string, briefFile: string, now: Date): Promise<Admission> {
  let text: string;
  try {
    text = await readFile(briefFile, "utf8");
  } catch (error) {
    return { ok: false, reason: `the control brief cannot be read: ${describeError(error)}` };
  }
  const id = `control-${localDay(now)}`;
  const dated = withId(text, id);
  if (dated === null) return { ok: false, reason: "the control brief has no id line in its frontmatter" };
  const folder = path.join(workRoot, "controls");
  await mkdir(folder, { recursive: true });
  const file = path.join(folder, `${id}.md`);
  try {
    await replaceFile(file, dated);
    return await admitBrief(queueDir, file, now);
  } finally {
    await rm(file, { force: true });
  }
}

/** A control at one of these statuses has its result; one thrown out for "master moved" is about to be queued again, so it has not yet. */
const FINAL: readonly JobStatus[] = ["thrown-out", "held", "ready", "failed", "pr-open"];

const judgedAlready = (job: JobState): boolean => job.history.some((entry) => entry.note.startsWith(CONTROL_JUDGED));

/** A control job that has reached a final status and has not been judged. */
export function needsJudging(job: JobState): boolean {
  if (job.source !== CONTROL_SOURCE || !FINAL.includes(job.status) || judgedAlready(job)) return false;
  return !(job.status === "thrown-out" && job.reason === REQUEUE_REASON && !hasRequeued(job));
}

const resultSchema = z.object({ result: z.object({ outputs: z.array(z.string()) }), costKnown: z.boolean() });

/** What collect recorded of the run: the files it returned and whether the platform had a final figure for its cost; null when that record cannot be read. */
async function recordOfRun(job: JobState): Promise<{ readonly outputs: readonly string[]; readonly costKnown: boolean } | null> {
  if (job.runDir === null) return null;
  try {
    const { result, costKnown } = resultSchema.parse(JSON.parse(await readFile(path.join(job.runDir, "result.json"), "utf8")));
    return { outputs: result.outputs, costKnown };
  } catch {
    return null;
  }
}

export interface ControlDeps {
  readonly workRoot: string;
  readonly queueDir: string;
  now(): Date;
  log(line: string): void;
  /** Saves the judged job (default saveJob into queueDir); a seam for the failed-save case. */
  save?(job: JobState): Promise<void>;
}

/**
 * Judges a finished control once and notes the judgement in its history. A
 * control that fails pauses the shift first (so a failed save is judged again
 * next tick and pauses again, never loses the pause). A control that reached
 * ready is thrown out too, so delivery never opens a pull request for it. A
 * cost the platform had not made final is booked at the budget, which would
 * always pass the cost test, so it fails the control instead.
 */
export async function judgeControlJob(job: JobState, deps: ControlDeps): Promise<JobState> {
  const now = deps.now();
  const record = await recordOfRun(job);
  const judgement = judgeControl(job, record?.outputs ?? [], job.costCents ?? 0);
  const problems: string[] = judgement.ok ? [] : [judgement.reason];
  if (record === null) problems.push("its run record cannot be read, so a patch file and its cost could not be checked");
  else if (!record.costKnown) problems.push("its cost is not known (the platform had no final figure, so it was counted at the budget)");
  if (job.costCents === null) problems.push("no cost was booked for it");
  const verdict: Judgement = problems.length === 0 ? { ok: true } : { ok: false, reason: problems.join("; ") };

  let next = job;
  let note = `${CONTROL_JUDGED}passed`;
  if (verdict.ok) {
    deps.log(`job ${job.id}: the daily control passed`);
  } else {
    const reason = `${CONTROL_FAILED}${verdict.reason}`;
    await pause(deps.workRoot, reason, now);
    deps.log(`job ${job.id}: the daily control failed (${verdict.reason}); the shift is paused`);
    if (job.status === "ready") next = move(job, "thrown-out", reason, now);
    note = `${CONTROL_JUDGED}failed: ${verdict.reason}`;
  }
  const at = now.toISOString();
  const judged: JobState = { ...next, updatedAt: at, history: [...next.history, { at, status: next.status, note }] };
  await (deps.save === undefined ? saveJob(deps.queueDir, judged) : deps.save(judged));
  return judged;
}
