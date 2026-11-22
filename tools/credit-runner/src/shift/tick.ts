import { randomBytes } from "node:crypto";
import { mkdir, open, readFile, rm, stat } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { renameWithRetry } from "../atomic-file.js";
import { keyFilePresent } from "../keys.js";
import { describeError } from "../task.js";
import { buildBoard, writeBoard, type NeedsYou } from "./board.js";
import { hasRequeued, move, readJobs, REQUEUE_REASON, saveJob, type JobsRead, type JobState, type JobStatus } from "./jobs.js";
import { readLedger, type Ledger } from "./ledger.js";
import { NO_TOKEN_REASON, openPrCount, publishJob, viewPullRequest, type PublishDeps } from "./publish.js";
import { nextHeartbeat, reserveLimits, roomOf, runningPerPot, type OpenPrs } from "./room.js";
import type { ShiftSettings } from "./settings.js";
import { collectStep, followStep, readEmptyUntil, reserveStep, startStep, type StepDeps } from "./steps.js";

/**
 * One tick: a fresh process takes the lock, reads every job folder, moves each
 * job at most one step, writes board.json and exits. Within a tick the order
 * is pull requests, collect, publish, follow, start, reserve, so money is
 * freed before it is committed. Each job's step has its own catch: a job that
 * cannot be advanced is named on the board and the others carry on.
 */

export interface TickDeps extends StepDeps {
  readonly publish: PublishDeps;
}

export interface TickReport {
  readonly busy: boolean;
  readonly moved: number;
  readonly started: number;
}

/** `<workRoot>/tick.lock`: held by one tick at a time. */
export const TICK_LOCK = "tick.lock";
const STALE_MS = 10 * 60_000;

export const LEDGER_ALARM = "The ledger has a line that cannot be read";
export const JOB_FILE_ALARM = "A job's state file cannot be read";
const NOT_ADVANCED = "A job could not be advanced";
const COUNT_FAILED = "The open pull requests could not be counted";
const MACHINE_ALARM = "This PC's set-up stops delivery";
const TOKEN_UNUSABLE = "The GitHub token cannot be used";
const NO_RUN_FOLDER = "the job holds no run folder, so there is nothing to publish";
const NO_TOKEN: NeedsYou = {
  kind: "key",
  title: "No GitHub token yet",
  detail: "Nothing can be published, and the open night-shift pull requests cannot be counted, until the token file named in the settings holds a fine-grained token.",
};

const lockSchema = z.object({ pid: z.number(), at: z.iso.datetime({ offset: true }), token: z.string() });

const codeOf = (error: unknown): unknown => (error instanceof Error && "code" in error ? error.code : undefined);

function jsonOrNull(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

interface HeldLock {
  readonly file: string;
  readonly token: string;
}

/** Creates the lock file only if there is none ("wx"), holding this process's id, the time and a token of its own. */
async function tryCreate(file: string, now: Date): Promise<HeldLock | null> {
  const token = randomBytes(8).toString("hex");
  let handle;
  try {
    handle = await open(file, "wx");
  } catch (error) {
    if (codeOf(error) === "EEXIST") return null;
    throw error;
  }
  try {
    await handle.writeFile(`${JSON.stringify({ pid: process.pid, at: now.toISOString(), token })}\n`, "utf8");
  } catch (error) {
    await handle.close();
    await rm(file, { force: true });
    throw error;
  }
  await handle.close();
  return { file, token };
}

/** The lock's text and when it was taken: its own time, or the file's time when the text cannot be read (a crash mid-write). Null once it is gone. */
async function lockTaken(file: string): Promise<{ readonly text: string; readonly at: number } | null> {
  try {
    const text = await readFile(file, "utf8");
    const parsed = lockSchema.safeParse(jsonOrNull(text));
    return { text, at: parsed.success ? Date.parse(parsed.data.at) : (await stat(file)).mtimeMs };
  } catch (error) {
    if (codeOf(error) === "ENOENT") return null;
    throw error;
  }
}

/**
 * The lock, or null when another tick holds it. A lock ten minutes old is
 * stale (the scheduler stops a tick long before that): it is renamed to a
 * name of this tick's own, checked to be the lock that was judged stale, and
 * only then replaced. Nothing is ever deleted and re-created in its place, so
 * two ticks that both find it stale cannot both win.
 */
async function acquire(file: string, now: Date): Promise<HeldLock | null> {
  const fresh = await tryCreate(file, now);
  if (fresh !== null) return fresh;
  const held = await lockTaken(file);
  if (held === null) return tryCreate(file, now);
  if (now.getTime() - held.at < STALE_MS) return null;
  const aside = `${file}.stale-${randomBytes(6).toString("hex")}`;
  try {
    await renameWithRetry(file, aside);
  } catch (error) {
    if (codeOf(error) === "ENOENT") return tryCreate(file, now);
    throw error;
  }
  const moved = await readFile(aside, "utf8").catch(() => null);
  if (moved !== held.text) {
    // Another tick took the stale lock over between the look and the rename: give its lock back and stand aside.
    await renameWithRetry(aside, file).catch(() => undefined);
    return null;
  }
  await rm(aside, { force: true });
  return tryCreate(file, now);
}

/** Removes the lock only while it is still this tick's own. A failure here leaves it to go stale. */
async function release(lock: HeldLock): Promise<void> {
  try {
    const parsed = lockSchema.safeParse(jsonOrNull(await readFile(lock.file, "utf8")));
    if (parsed.success && parsed.data.token === lock.token) await rm(lock.file, { force: true });
  } catch {
    // Gone already, or unreadable: nothing of this tick's to remove.
  }
}

/** Runs `fn` holding `<workRoot>/tick.lock`, or returns "busy" having touched nothing when another tick holds it. */
export async function withTickLock<T>(workRoot: string, now: () => Date, fn: () => Promise<T>): Promise<T | "busy"> {
  await mkdir(workRoot, { recursive: true });
  const lock = await acquire(path.join(workRoot, TICK_LOCK), now());
  if (lock === null) return "busy";
  try {
    return await fn();
  } finally {
    await release(lock);
  }
}

/** The alarm for a job folder whose state cannot be read (R21); `status` shows the same. */
export const unreadableJobAlarm = (entry: JobsRead["unreadable"][number]): NeedsYou => ({ kind: "alarm", title: JOB_FILE_ALARM, detail: `${entry.folder}: ${entry.error}` });

/** The alarm for a ledger with lines that cannot be read (Review Focus 3); `status` shows the same. */
export const ledgerAlarm = (badLines: number, ledgerFile: string): NeedsYou => ({
  kind: "alarm",
  title: LEDGER_ALARM,
  detail: `${String(badLines)} line(s) of ${path.basename(ledgerFile)} cannot be read; nothing is reserved or started until the line is mended or removed.`,
});

/** Pot id -> whether its key file exists. Checked with fs.access; never read. */
export async function keyFilesOf(settings: ShiftSettings): Promise<Map<string, boolean>> {
  const present = new Map<string, boolean>();
  for (const pot of settings.pots) present.set(pot.id, await keyFilePresent(path.join(settings.keyDir, pot.keyFile)));
  return present;
}

const ALARM_ORDER: readonly string[] = [LEDGER_ALARM, JOB_FILE_ALARM, NOT_ADVANCED];

/** One tick's working state: the jobs as they stand, which moved, and what the board must say. */
class Pass {
  readonly jobs: Map<string, JobState>;
  private readonly movedIds = new Set<string>();
  private readonly alarms: NeedsYou[] = [];
  moved = 0;
  started = 0;

  constructor(
    private readonly deps: TickDeps,
    jobs: readonly JobState[],
  ) {
    this.jobs = new Map(jobs.map((job) => [job.id, job]));
  }

  all(): JobState[] {
    return [...this.jobs.values()];
  }

  /** Jobs in `status` that have not moved this tick, in id order (the queue's own order). */
  inStatus(status: JobStatus): JobState[] {
    return this.all()
      .filter((job) => job.status === status && !this.movedIds.has(job.id))
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }

  raise(entry: NeedsYou): void {
    this.alarms.push(entry);
  }

  /** Alarms that stop spending first, then jobs that could not be advanced, then the rest as raised. */
  needsYou(): NeedsYou[] {
    const rank = (entry: NeedsYou): number => {
      const index = ALARM_ORDER.indexOf(entry.title);
      return index < 0 ? ALARM_ORDER.length : index;
    };
    return [...this.alarms].sort((a, b) => rank(a) - rank(b));
  }

  /** One step for one job, in its own catch: a failure is logged and named on the board, and the tick goes on. */
  async advance(job: JobState, step: (job: JobState) => Promise<JobState>): Promise<JobState> {
    try {
      const next = await step(job);
      this.jobs.set(job.id, next);
      if (next.status !== job.status) {
        this.moved += 1;
        this.movedIds.add(job.id);
      }
      return next;
    } catch (error) {
      const why = describeError(error);
      this.deps.log(`job ${job.id}: could not be advanced: ${why}`);
      this.raise({ kind: "alarm", title: NOT_ADVANCED, detail: `${job.id}: ${why}` });
      return job;
    }
  }
}

async function save(deps: StepDeps, job: JobState): Promise<JobState> {
  await saveJob(deps.queueDir, job);
  return job;
}

/** The job stays where it is; only its reason changes, saved when it is new. */
async function keepWithReason(job: JobState, deps: StepDeps, reason: string, now: Date): Promise<JobState> {
  if (job.reason === reason) return job;
  return save(deps, { ...job, reason, updatedAt: now.toISOString() });
}

/**
 * The pull request pass: what GitHub says of a pr-open job's pull request.
 * Merged or closed moves the job; a draft someone marked ready is recorded.
 * It only reads: it never marks a draft ready.
 */
async function followPullRequest(job: JobState, deps: TickDeps, pass: Pass): Promise<JobState> {
  if (job.pr === null) throw new Error("the job is pr-open but holds no pull request");
  let view;
  try {
    view = await viewPullRequest(deps.publish, job.pr.number);
  } catch (error) {
    if (describeError(error) !== NO_TOKEN_REASON) throw error;
    pass.raise(NO_TOKEN);
    return job;
  }
  const now = deps.now();
  const shown = `#${String(job.pr.number)}`;
  if (view.state === "MERGED") return save(deps, move(job, "merged", `pull request ${shown} merged`, now));
  if (view.state === "CLOSED") return save(deps, move(job, "closed", `pull request ${shown} closed without merging`, now));
  if (view.isDraft !== job.pr.draft) return save(deps, { ...job, pr: { ...job.pr, draft: view.isDraft }, updatedAt: now.toISOString() });
  return job;
}

/** R33: a refusal about this PC's set-up. The token or a key file is a key for the owner to fix; anything else is an alarm. */
function machineEntry(job: JobState, reason: string): NeedsYou {
  if (reason === NO_TOKEN_REASON) return NO_TOKEN;
  if (/token|key file/iu.test(reason)) return { kind: "key", title: TOKEN_UNUSABLE, detail: `${reason} (job ${job.id} stays ready)` };
  return { kind: "alarm", title: MACHINE_ALARM, detail: `${job.id} stays ready: ${reason}` };
}

/**
 * The publish pass, per R33: a pull request moves the job to pr-open; this
 * PC's set-up keeps it ready and asks the owner; a passing fault keeps it
 * ready for the next tick; the patch's fault throws it out, and "master moved
 * under it" then queues it once more, from a fresh base.
 */
async function publishStep(job: JobState, deps: TickDeps, pass: Pass): Promise<JobState> {
  const now = deps.now();
  if (job.runDir === null) return save(deps, move(job, "thrown-out", NO_RUN_FOLDER, now));
  // A job with no base is refused by publishJob itself, before it reads the record's base.
  const result = await publishJob(job, { runDir: job.runDir, baseSha: job.baseSha ?? "" }, deps.publish);
  if (result.ok) return save(deps, { ...move(job, "pr-open", `draft pull request #${String(result.pr.number)} opened`, now), pr: result.pr });
  if (result.machine === true) {
    pass.raise(machineEntry(job, result.reason));
    return keepWithReason(job, deps, result.reason, now);
  }
  if (result.retry) return keepWithReason(job, deps, result.reason, now);
  const out = await save(deps, move(job, "thrown-out", result.reason, now));
  if (result.reason !== REQUEUE_REASON || hasRequeued(out)) return out;
  deps.log(`job ${job.id}: queued once more, to start again from master as it is now`);
  return save(deps, move(out, "waiting", "queued once more: master moved under it, so it starts again from a fresh base", now));
}

/** The ledger as the gates read it. A line that cannot be read, or a file that cannot, stops spending and says so. */
async function readLedgerForGates(deps: TickDeps, pass: Pass): Promise<Ledger> {
  try {
    const ledger = await readLedger(deps.ledgerFile);
    if (ledger.badLines > 0) pass.raise(ledgerAlarm(ledger.badLines, deps.ledgerFile));
    return ledger;
  } catch (error) {
    pass.raise({ kind: "alarm", title: LEDGER_ALARM, detail: `${path.basename(deps.ledgerFile)} cannot be read (${describeError(error)}); nothing is reserved or started.` });
    return { lines: [], badLines: 1 };
  }
}

/** R15 via publish.ts's count. No token: unknown, which does not block reserve, and the board says so. Any other failure blocks reserve. */
async function countOpenPrs(deps: TickDeps, pass: Pass): Promise<OpenPrs> {
  const { maxOpenPrs } = deps.settings;
  try {
    const count = await openPrCount(deps.publish);
    if (count >= maxOpenPrs) {
      pass.raise({ kind: "look", title: `${String(count)} night-shift pull requests are open`, detail: `Nothing new is reserved until fewer than ${String(maxOpenPrs)} are open.` });
    }
    return { kind: "counted", count };
  } catch (error) {
    const reason = describeError(error);
    if (reason === NO_TOKEN_REASON) {
      pass.raise(NO_TOKEN);
      return { kind: "no-token" };
    }
    pass.raise({ kind: "alarm", title: COUNT_FAILED, detail: `${reason}; nothing new is reserved until they can be counted.` });
    return { kind: "failed", reason };
  }
}

async function runTick(deps: TickDeps): Promise<TickReport> {
  const { settings } = deps;
  const now = deps.now();
  const log = (line: string): void => {
    deps.log(line);
  };
  const read = await readJobs(deps.queueDir);
  const pass = new Pass(deps, read.jobs);
  for (const entry of read.unreadable) pass.raise(unreadableJobAlarm(entry));

  for (const job of pass.inStatus("pr-open")) await pass.advance(job, (current) => followPullRequest(current, deps, pass));
  for (const job of pass.inStatus("collected")) await pass.advance(job, (current) => collectStep(current, deps));
  for (const job of pass.inStatus("ready")) await pass.advance(job, (current) => publishStep(current, deps, pass));
  for (const job of pass.inStatus("building")) await pass.advance(job, (current) => followStep(current, deps));

  let ledger = await readLedgerForGates(deps, pass);
  const emptyUntil = await readEmptyUntil(settings.workRoot, log);
  const openPrs: OpenPrs = pass.inStatus("waiting").length > 0 ? await countOpenPrs(deps, pass) : { kind: "not-asked" };
  // The pause switch (Task 11) plugs in here, as readPause(settings.workRoot); until then the shift is never paused.
  const paused: { readonly at: string; readonly reason: string } | null = null;
  const room = roomOf({ settings, jobs: pass.all(), ledger, emptyUntil, now, paused, openPrs, unreadableJobs: read.unreadable.length });

  if (room.startStops.length > 0) {
    deps.log(`starts nothing: ${room.startStops.join("; ")}`);
  } else {
    for (const job of pass.inStatus("reserved")) {
      const next = await pass.advance(job, (current) => startStep(current, deps));
      if (next.status === "building") pass.started += 1;
    }
  }

  if (room.reserveStops.length > 0) {
    if (pass.inStatus("waiting").length > 0) deps.log(`reserves nothing: ${room.reserveStops.join("; ")}`);
  } else {
    for (const job of pass.inStatus("waiting")) {
      const limits = reserveLimits({ settings, jobs: pass.all(), ledger, emptyUntil, now }, job.budgetCents);
      if (limits.length > 0) {
        deps.log(`reserves no more: ${limits.join("; ")}`);
        break;
      }
      await pass.advance(job, (current) => reserveStep(current, deps, ledger, runningPerPot(pass.all()), emptyUntil));
      // The reserve wrote a line: read the ledger again before the next job is weighed.
      ledger = await readLedger(deps.ledgerFile);
    }
  }

  const heartbeat = await nextHeartbeat(settings.workRoot, room, pass.started, now, log);
  const board = buildBoard({
    settings,
    jobs: pass.all(),
    ledger: await readLedger(deps.ledgerFile).catch((): Ledger => ledger),
    paused,
    emptyUntil: await readEmptyUntil(settings.workRoot, log),
    now,
    heartbeat,
    alarms: pass.needsYou(),
    keyFiles: await keyFilesOf(settings),
  });
  await writeBoard(settings.workRoot, board);
  return { busy: false, moved: pass.moved, started: pass.started };
}

/** One tick under the lock; a tick that finds the lock held reports busy and touches nothing. */
export async function tick(deps: TickDeps): Promise<TickReport> {
  const result = await withTickLock(deps.settings.workRoot, () => deps.now(), () => runTick(deps));
  return result === "busy" ? { busy: true, moved: 0, started: 0 } : result;
}
