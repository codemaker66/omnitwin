import { randomBytes } from "node:crypto";
import { mkdir, open, readdir, readFile, rm, stat } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { renameWithRetry } from "../atomic-file.js";
import { unhonouredSpecKeys } from "../sandbox/launcher.js";
import { describeError, MAX_BUDGET_USD, MAX_TIMEOUT_MINUTES, parseTask } from "../task.js";

/**
 * A night-shift job is a folder, `<queueDir>/<id>/`, holding the brief that
 * asked for the work (`brief.md`, kept exactly as admitted) and one small
 * state file (`state.json`). A tick reads every folder and advances each job
 * one step. This file owns the folders, the shape of the state, the legal
 * moves between statuses and the gate that admits or refuses a brief.
 */

export type JobStatus =
  | "waiting"
  | "reserved"
  | "building"
  | "collected"
  | "ready"
  | "pr-open"
  | "merged"
  | "closed"
  | "held"
  | "thrown-out"
  | "failed";

export interface JobState {
  readonly v: 1;
  readonly id: string;
  readonly status: JobStatus;
  readonly title: string;
  readonly source: string;
  readonly sensitive: boolean;
  readonly attempts: number;
  readonly pot: string | null;
  readonly cycle: string | null;
  readonly budgetCents: number;
  readonly timeoutMinutes: number;
  readonly sessionId: string | null;
  readonly baseSha: string | null;
  readonly runDir: string | null;
  readonly reservedAt: string | null;
  readonly startedAt: string | null;
  /**
   * The start's own id, saved with `startedAt` before the create and put in the
   * session's metadata as `run`: a later look adopts only the session that
   * carries it. Cleared with `startedAt`; never shown on the board.
   */
  readonly runId: string | null;
  readonly interruptedAt: string | null;
  readonly deniedAsks: readonly string[];
  readonly costCents: number | null;
  readonly doing: { readonly at: string; readonly text: string } | null;
  readonly pr: { readonly number: number; readonly url: string; readonly draft: boolean } | null;
  readonly reason: string | null;
  readonly updatedAt: string;
  readonly history: readonly { readonly at: string; readonly status: JobStatus; readonly note: string }[];
}

/** Text that marks a brief as touching a sensitive area. Matched as lower-case substrings. */
export const SENSITIVE_HINTS: readonly string[] = [
  "auth",
  "session",
  "permission",
  "tenan",
  "share",
  "token",
  "clerk",
  "stripe",
  "payment",
  "deposit",
  "erase",
  "delete",
  "people",
];

/** Text that marks work an unattended agent is never given. Matched as lower-case substrings. */
export const NEVER_HINTS: readonly string[] = [
  "migration",
  "drizzle/",
  "deploy",
  "railway",
  "vercel.json",
  "retention",
  "sweep",
  "privacy policy",
  "terms",
  ".github/workflows",
];

const STATUSES = [
  "waiting",
  "reserved",
  "building",
  "collected",
  "ready",
  "pr-open",
  "merged",
  "closed",
  "held",
  "thrown-out",
  "failed",
] as const;

const SOURCE_PREFIXES: readonly string[] = ["defect:", "test:", "module:", "error:", "feature:", "control:"];

/** The one reason a thrown-out job may go back to waiting (once). Delivery and the tick import it (R24). */
export const REQUEUE_REASON = "master moved under it";

/**
 * Begins the note a start leaves in a job's history when more than one
 * unsettled session named the job: it follows one and stops and settles the
 * others. The board shows the note as an alarm.
 */
export const EXTRA_SESSIONS_NOTE = "more than one session named this job: ";

/**
 * Ends the ledger's job name of a session stopped as an extra (beside the one
 * a start adopted, or by the tick's sweep), so its settle never closes the
 * job's own reservation. The board reads these lines for a day.
 */
export const EXTRA_SESSION_SUFFIX = ":extra-session";

const LEGAL_MOVES: Readonly<Record<JobStatus, readonly JobStatus[]>> = {
  waiting: ["reserved"],
  reserved: ["building", "waiting", "failed"],
  building: ["collected", "waiting", "failed"],
  collected: ["ready", "held", "thrown-out"],
  // A ready job delivery will not open unattended (the hardware GPU run's scope) is held for a person.
  ready: ["pr-open", "thrown-out", "held"],
  "pr-open": ["merged", "closed"],
  merged: [],
  closed: [],
  held: [],
  "thrown-out": ["waiting"],
  failed: [],
};

const statusSchema = z.enum(STATUSES);
const timestamp = z.iso.datetime({ offset: true });
const nullableText = z.string().min(1).nullable();

const jobSchema = z.strictObject({
  v: z.literal(1),
  id: z.string().min(1),
  status: statusSchema,
  title: z.string().min(1),
  source: z.string().min(1),
  sensitive: z.boolean(),
  attempts: z.number().int().nonnegative(),
  pot: nullableText,
  cycle: nullableText,
  // A brief's own ceilings, held at the file too: a hand-edited state never runs past them.
  budgetCents: z
    .number()
    .int()
    .positive()
    .max(Math.round(MAX_BUDGET_USD * 100)),
  timeoutMinutes: z.number().int().positive().max(MAX_TIMEOUT_MINUTES),
  sessionId: nullableText,
  baseSha: nullableText,
  runDir: nullableText,
  reservedAt: timestamp.nullable(),
  startedAt: timestamp.nullable(),
  runId: z.uuid().nullable(),
  interruptedAt: timestamp.nullable(),
  deniedAsks: z.array(z.string()),
  costCents: z.number().int().nonnegative().nullable(),
  doing: z.strictObject({ at: timestamp, text: z.string() }).nullable(),
  pr: z.strictObject({ number: z.number().int().positive(), url: z.string().min(1), draft: z.boolean() }).nullable(),
  reason: z.string().nullable(),
  updatedAt: timestamp,
  history: z.array(z.strictObject({ at: timestamp, status: statusSchema, note: z.string() })),
});

const BRIEF_FILE = "brief.md";
const STATE_FILE = "state.json";

function randomSuffix(): string {
  return randomBytes(6).toString("hex");
}

function errorCode(error: unknown): unknown {
  return error instanceof Error && "code" in error ? error.code : undefined;
}

const isMissing = (error: unknown): boolean => errorCode(error) === "ENOENT";

/**
 * True once a requeue (thrown-out straight to waiting) is already in the
 * history. A waiting entry that directly follows a thrown-out one is the mark.
 * The tick asks before it requeues, so a second conflict leaves the job thrown out.
 */
export function hasRequeued(job: JobState): boolean {
  return job.history.some((entry, index) => entry.status === "waiting" && job.history[index - 1]?.status === "thrown-out");
}

/**
 * When the job was admitted to the queue: its first history entry, which no
 * move replaces (its last update, should the history be empty). A job whose
 * folder was removed and whose brief was added again starts again here.
 */
export const admittedAt = (job: Pick<JobState, "history" | "updatedAt">): string => job.history[0]?.at ?? job.updatedAt;

/**
 * The next state after a move. Pure: the old state is untouched. Throws on a
 * move the plan does not allow, naming both statuses. `reason` carries the
 * note for the moves that need a person's eye (thrown-out, failed, held) and is
 * cleared by every other move. The one requeue after "master moved under it"
 * wipes the run's fields and spends an attempt.
 */
export function move(job: JobState, status: JobStatus, note: string, now: Date): JobState {
  if (!LEGAL_MOVES[job.status].includes(status)) {
    throw new Error(`job ${job.id}: cannot move from ${job.status} to ${status}`);
  }
  const requeue = job.status === "thrown-out" && status === "waiting";
  if (requeue && (job.reason !== REQUEUE_REASON || hasRequeued(job))) {
    throw new Error(
      `job ${job.id}: cannot move from ${job.status} to ${status}: it is requeued once, and only when master moved under it`,
    );
  }
  const at = now.toISOString();
  const next: JobState = {
    ...job,
    status,
    reason: status === "thrown-out" || status === "failed" || status === "held" ? note : null,
    updatedAt: at,
    history: [...job.history, { at, status, note }],
  };
  if (!requeue) return next;
  return {
    ...next,
    attempts: job.attempts + 1,
    sessionId: null,
    pot: null,
    cycle: null,
    runDir: null,
    baseSha: null,
    costCents: null,
    reservedAt: null,
    startedAt: null,
    runId: null,
    interruptedAt: null,
    deniedAsks: [],
    doing: null,
  };
}

function firstHint(text: string, hints: readonly string[]): string | undefined {
  const lower = text.toLowerCase();
  return hints.find((hint) => lower.includes(hint));
}

/**
 * The first of `paths` (the files a run's patches change) that names a
 * sensitive area, with the hint it matched, as `<path> ("<hint>")`; undefined
 * when none does. The same hints admission reads in a brief's text.
 */
export function sensitivePath(paths: readonly string[]): string | undefined {
  for (const file of paths) {
    const hint = firstHint(file, SENSITIVE_HINTS);
    if (hint !== undefined) return `${file} ("${hint}")`;
  }
  return undefined;
}

async function exists(target: string): Promise<boolean> {
  try {
    await stat(target);
    return true;
  } catch (error) {
    if (isMissing(error)) return false;
    throw error;
  }
}

function serialise(job: JobState): string {
  return `${JSON.stringify(jobSchema.parse(job), null, 2)}\n`;
}

/** Writes `text` to a new file and flushes it to the disk before closing it. */
async function writeFileSynced(file: string, text: string): Promise<void> {
  const handle = await open(file, "w");
  try {
    await handle.writeFile(text, "utf8");
    await handle.sync();
  } finally {
    await handle.close();
  }
}

/**
 * atomic-file's replaceFile, with the new text flushed to the disk before the
 * rename, so a power cut leaves the old file or the new one whole, never a
 * renamed file whose text never reached the disk. For the small files the
 * shift's money and its stops rest on: a job's state, the sweep's record, a
 * pot's empty mark, the pause and the extras-pause record. The folder is not
 * flushed after the rename (Node cannot open a folder to flush it on Windows);
 * NTFS journals the rename itself, so the folder shows the old file or the new.
 * The temporary file never survives a failure.
 */
export async function replaceFileSynced(target: string, text: string): Promise<void> {
  const temp = `${target}.tmp-${randomSuffix()}`;
  try {
    await writeFileSynced(temp, text);
    await renameWithRetry(temp, target);
  } catch (error) {
    await rm(temp, { force: true });
    throw error;
  }
}

export type Admission = { readonly ok: true; readonly job: JobState } | { readonly ok: false; readonly reason: string };

/**
 * The gate. Reads a brief, and either builds its job folder or says why not.
 * A bad brief is a refusal, never a throw. The folder is built under a
 * temporary name inside the queue and renamed into place, so a crash never
 * leaves `<id>/` holding a brief with no state.
 */
export async function admitBrief(queueDir: string, briefFile: string, now: Date): Promise<Admission> {
  let text: string;
  try {
    text = await readFile(briefFile, "utf8");
  } catch (error) {
    return { ok: false, reason: `the brief cannot be read: ${describeError(error)}` };
  }
  let task;
  try {
    task = parseTask(text, briefFile);
  } catch (error) {
    return { ok: false, reason: describeError(error) };
  }

  // The shift runs every brief it admits as the sandbox lane runs a spec; a key asking for anything else is refused, never ignored.
  const unhonoured = unhonouredSpecKeys(task);
  if (unhonoured.length > 0) {
    return { ok: false, reason: `the brief sets ${unhonoured.join("; ")}; remove these keys or set them to what the shift runs` };
  }
  const { source, precondition, kind, mutation } = task;
  if (source === undefined) return { ok: false, reason: "the brief has no source" };
  if (!SOURCE_PREFIXES.some((prefix) => source.startsWith(prefix))) {
    return { ok: false, reason: `the brief's source must start with one of ${SOURCE_PREFIXES.join(" ")}` };
  }
  if (precondition === undefined) return { ok: false, reason: "the brief has no precondition" };
  if (kind === undefined) return { ok: false, reason: "the brief has no kind" };
  if (kind === "test" && mutation === undefined) {
    return { ok: false, reason: "a test-only brief needs a mutation" };
  }
  const never = firstHint(text, NEVER_HINTS);
  if (never !== undefined) {
    return { ok: false, reason: `work like this is never handed to an unattended agent (the brief mentions "${never}")` };
  }
  const budgetCents = Math.round(task.budgetUsd * 100);
  if (budgetCents < 1) return { ok: false, reason: "the brief's budget is under one cent" };

  const finalDir = path.join(queueDir, task.id);
  if (await exists(finalDir)) return { ok: false, reason: `a job for ${task.id} already exists` };

  const at = now.toISOString();
  const job: JobState = {
    v: 1,
    id: task.id,
    status: "waiting",
    title: task.title,
    source,
    sensitive: task.sensitive !== false || firstHint(text, SENSITIVE_HINTS) !== undefined,
    attempts: 0,
    pot: null,
    cycle: null,
    budgetCents,
    timeoutMinutes: task.timeoutMinutes,
    sessionId: null,
    baseSha: null,
    runDir: null,
    reservedAt: null,
    startedAt: null,
    runId: null,
    interruptedAt: null,
    deniedAsks: [],
    costCents: null,
    doing: null,
    pr: null,
    reason: null,
    updatedAt: at,
    history: [{ at, status: "waiting", note: `admitted from ${source}` }],
  };
  const state = serialise(job);

  await mkdir(queueDir, { recursive: true });
  const building = path.join(queueDir, `.admit-${task.id}-${randomSuffix()}`);
  await mkdir(building);
  try {
    await writeFileSynced(path.join(building, BRIEF_FILE), text);
    await writeFileSynced(path.join(building, STATE_FILE), state);
    try {
      await renameWithRetry(building, finalDir);
    } catch (error) {
      // Another admission can take the same id between the check and the rename.
      if (await exists(finalDir)) {
        await rm(building, { recursive: true, force: true });
        return { ok: false, reason: `a job for ${task.id} already exists` };
      }
      throw error;
    }
  } catch (error) {
    await rm(building, { recursive: true, force: true });
    throw error;
  }
  return { ok: true, job };
}

/**
 * Writes the job's state next to the old one, flushed to the disk, and renames
 * it into place, so a reader sees the old file or the new one, never half of
 * either, after a crash or a power cut alike. The job's folder must already
 * exist (admitBrief makes it). The temporary file never survives a failure.
 */
export async function saveJob(queueDir: string, job: JobState): Promise<void> {
  const folder = path.join(queueDir, job.id);
  await replaceFileSynced(path.join(folder, STATE_FILE), serialise(job));
}

export interface JobsRead {
  readonly jobs: JobState[];
  readonly unreadable: readonly { readonly folder: string; readonly error: string }[];
}

async function readJob(queueDir: string, folder: string): Promise<JobState> {
  const raw = await readFile(path.join(queueDir, folder, STATE_FILE), "utf8");
  const job = jobSchema.parse(JSON.parse(raw));
  if (job.id !== folder) throw new Error(`the state belongs to ${job.id}, not to this folder`);
  return job;
}

/**
 * Every job folder in the queue. A folder whose state file is missing, not
 * JSON or off the schema is listed in `unreadable`, never skipped silently.
 * Names starting with a dot (half-built admissions) and plain files are not jobs.
 */
export async function readJobs(queueDir: string): Promise<JobsRead> {
  let entries;
  try {
    entries = await readdir(queueDir, { withFileTypes: true });
  } catch (error) {
    if (isMissing(error)) return { jobs: [], unreadable: [] };
    throw error;
  }
  const folders = entries
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
    .map((entry) => entry.name)
    .sort();
  const jobs: JobState[] = [];
  const unreadable: { folder: string; error: string }[] = [];
  for (const folder of folders) {
    try {
      jobs.push(await readJob(queueDir, folder));
    } catch (error) {
      unreadable.push({ folder, error: isMissing(error) ? `${STATE_FILE} is missing` : describeError(error) });
    }
  }
  return { jobs: jobs.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)), unreadable };
}

/** Every job, or a throw naming each unreadable folder. The tick uses readJobs instead. */
export async function listJobs(queueDir: string): Promise<JobState[]> {
  const { jobs, unreadable } = await readJobs(queueDir);
  if (unreadable.length > 0) {
    throw new Error(`unreadable job state: ${unreadable.map((entry) => `${entry.folder} (${entry.error})`).join("; ")}`);
  }
  return jobs;
}
