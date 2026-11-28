import { readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { keyFilePresent } from "../keys.js";
import { describeError } from "../task.js";
import { buildBoard, minimalBoard, writeBoard, type NeedsYou } from "./board.js";
import { admitControl, admittedAgoMs, CONTROL_ALARM, CONTROL_FAILED, CONTROL_SOURCE, CONTROL_STALL_MS, CONTROL_STALLED, controlDue, judgeControlJob, needsJudging, pause, PAUSE_UNREADABLE, pendingControl, readPause, type Pause } from "./controls.js";
import { EXTRA_SESSION_SUFFIX, hasRequeued, move, readJobs, replaceFileSynced, REQUEUE_REASON, saveJob, type JobsRead, type JobState, type JobStatus } from "./jobs.js";
import { readLedger, type Ledger } from "./ledger.js";
import { dollars, localDay, toCents } from "./measures.js";
import { NO_TOKEN_REASON, openPrCount, publishJob, TOKEN_UNREADABLE_REASON, viewPullRequest, type PublishDeps } from "./publish.js";
import { exceedsDayCap, nextHeartbeat, reserveLimits, roomOf, runningPerPot, storedLastStartAt, type OpenPrs, type RoomInput } from "./room.js";
import type { ShiftSettings } from "./settings.js";
import { collectStep, followStep, readEmptyUntil, reserveStep, startStep, sweepUnheldSessions, type MadeThisTick, type StepDeps } from "./steps.js";
import { withTickLock, type TickLockHandle } from "./tick-lock.js";

export { TICK_LOCK, TICK_LOCK_STALE_MS, withTickLock, type TickLockHandle } from "./tick-lock.js";

/**
 * One tick: a fresh process takes the lock, reads every job folder, moves each
 * job at most one step, writes board.json and exits. Within a tick the order
 * is pull requests, collect, the control's judgement, publish, follow, start,
 * the sweep of sessions no job holds, the day's count of extra sessions,
 * reserve, so money is freed, and what the starts and the sweep book is
 * counted, before it is committed. The pause switch stops
 * start and reserve only; everything already begun carries on. Each job's step has its own catch: a job that
 * cannot be advanced is named on the board and the others carry on. No step
 * begins once the tick's time is up or another tick has its lock. A tick that
 * fails anywhere else still writes its board, with an alarm, before it throws.
 */

export interface TickDeps extends StepDeps {
  readonly publish: PublishDeps;
  /** How long the tick may keep beginning job steps (default six minutes); the rest wait for the next tick. */
  readonly tickBudgetMs?: number;
  /**
   * The control brief to copy into the queue once a local day, before that day's first reserve.
   * Left out, the tick admits no control (the shift command passes the package's own brief).
   */
  readonly controlBrief?: string;
}

export interface TickReport {
  readonly busy: boolean;
  readonly moved: number;
  readonly started: number;
}

/** Six minutes of beginning steps, so that the last one ends well inside the lock's ten. */
const TICK_BUDGET_MS = 6 * 60_000;

export const LEDGER_ALARM = "The ledger has a line that cannot be read";
export const JOB_FILE_ALARM = "A job's state file cannot be read";
const TICK_FAILED = "The tick could not finish";
const NOT_ADVANCED = "A job could not be advanced";
const COUNT_FAILED = "The open pull requests could not be counted";
const MACHINE_ALARM = "This PC's set-up stops delivery";
const TOKEN_UNUSABLE = "The GitHub token cannot be used";
const NO_RUN_FOLDER = "the job holds no run folder, so there is nothing to publish";
const REQUEUED = "queued once more: master moved under it, so it starts again from a fresh base";
const NO_TOKEN: NeedsYou = {
  kind: "key",
  title: "No GitHub token yet",
  detail: "Nothing can be published, and the open night-shift pull requests cannot be counted, until the token file named in the settings holds a fine-grained token.",
};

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

/** A log that never throws: a log line that cannot be written must not stop the tick. */
function neverThrows(log: (line: string) => void): (line: string) => void {
  return (line) => {
    try {
      log(line);
    } catch {
      // the line is lost; the tick goes on
    }
  };
}

/** The log as a plain function, for helpers that take one. */
const logOf = (deps: StepDeps): ((line: string) => void) => (line) => {
  deps.log(line);
};

/** The same dependencies with every log made safe, so no step, delivery or catch can be stopped by one. */
function guarded(deps: TickDeps): TickDeps {
  const { publish } = deps;
  return {
    settings: deps.settings,
    ledgerFile: deps.ledgerFile,
    queueDir: deps.queueDir,
    apiFor: (pot) => deps.apiFor(pot),
    masterFacts: () => deps.masterFacts(),
    now: () => deps.now(),
    log: neverThrows((line) => {
      deps.log(line);
    }),
    ...(deps.sleep === undefined ? {} : { sleep: deps.sleep }),
    ...(deps.tickBudgetMs === undefined ? {} : { tickBudgetMs: deps.tickBudgetMs }),
    ...(deps.controlBrief === undefined ? {} : { controlBrief: deps.controlBrief }),
    publish: {
      settings: publish.settings,
      run: (cmd, args, opts) => publish.run(cmd, args, opts),
      readToken: () => publish.readToken(),
      now: () => publish.now(),
      log: neverThrows((line) => {
        publish.log(line);
      }),
    },
  };
}

export const PAUSE_FILE_ALARM = "The pause file cannot be read";
export const OVER_CAP_ALARM = "A job can never fit the day's ceiling";
const CONTROL_NOT_ADMITTED = "The daily control could not be admitted";

const ALARM_ORDER: readonly string[] = [CONTROL_ALARM, CONTROL_STALLED, PAUSE_FILE_ALARM, LEDGER_ALARM, JOB_FILE_ALARM, NOT_ADVANCED];

/** What the pause says on the board: a failed control and an unreadable pause file are alarms; a person's own pause is not (the board's `paused` shows it). */
export function pauseAlarm(paused: Pause | null): NeedsYou | null {
  if (paused === null) return null;
  if (paused.reason.startsWith(CONTROL_FAILED)) {
    return { kind: "alarm", title: CONTROL_ALARM, detail: `${paused.reason}; the gate cannot be trusted, so nothing new starts until a person looks and runs shift resume.` };
  }
  if (paused.reason === PAUSE_UNREADABLE) {
    return { kind: "alarm", title: PAUSE_FILE_ALARM, detail: "paused.json is there but cannot be read, so the shift counts as paused; mend it, or run shift resume to remove it." };
  }
  return null;
}

/** One tick's working state: the jobs as they stand, which moved, what the board must say, and whether steps may still begin. */
class Pass {
  readonly jobs: Map<string, JobState>;
  private readonly movedIds = new Set<string>();
  private readonly alarms: NeedsYou[] = [];
  private readonly deadline: number;
  moved = 0;
  started = 0;
  /** Job steps not begun because the tick's time was up or its lock was gone. */
  skipped = 0;

  constructor(
    private readonly deps: TickDeps,
    private readonly lock: TickLockHandle,
    jobs: readonly JobState[],
    /** The job folders whose state could not be read at the tick's start (a folder's name is its job's id). */
    readonly unreadable: readonly string[],
  ) {
    this.jobs = new Map(jobs.map((job) => [job.id, job]));
    this.deadline = deps.now().getTime() + (deps.tickBudgetMs ?? TICK_BUDGET_MS);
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

  /** Why no new step may begin, or null while they may. */
  stopped(): "lock" | "time" | null {
    if (this.lock.isLost()) return "lock";
    return this.deps.now().getTime() >= this.deadline ? "time" : null;
  }

  /** Between passes: a fresh time in the lock, which also learns whether another tick has taken it. */
  async checkpoint(): Promise<void> {
    await this.lock.refresh();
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

  /** One step for one job, in its own catch, begun only while the tick has time and its lock. */
  async advance(job: JobState, step: (job: JobState) => Promise<JobState>): Promise<JobState> {
    if (this.stopped() !== null) {
      this.skipped += 1;
      return job;
    }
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

/** R33: a refusal about this PC's set-up. The token's two reasons ask the owner for the key; anything else is an alarm. */
function machineEntry(job: JobState, reason: string): NeedsYou {
  if (reason === NO_TOKEN_REASON) return NO_TOKEN;
  if (reason === TOKEN_UNREADABLE_REASON) return { kind: "key", title: TOKEN_UNUSABLE, detail: `${reason}; the day's log says why. Job ${job.id} stays ready.` };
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
  // A change a person must open (the hardware GPU run's scope): held, as collect holds a sensitive job.
  if (result.held === true) return save(deps, move(job, "held", result.reason, now));
  if (result.machine === true) {
    pass.raise(machineEntry(job, result.reason));
    return keepWithReason(job, deps, result.reason, now);
  }
  if (result.retry) return keepWithReason(job, deps, result.reason, now);
  const out = await save(deps, move(job, "thrown-out", result.reason, now));
  if (result.reason !== REQUEUE_REASON || hasRequeued(out)) return out;
  deps.log(`job ${job.id}: queued once more, to start again from master as it is now`);
  return save(deps, move(out, "waiting", REQUEUED, now));
}

/** A job thrown out because master moved, whose one requeue was never saved (the second save failed): queued now. */
async function requeueLater(job: JobState, deps: TickDeps): Promise<JobState> {
  deps.log(`job ${job.id}: queued once more; its requeue was not saved last time`);
  return save(deps, move(job, "waiting", REQUEUED, deps.now()));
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
      pass.raise({ kind: "alarm", title: `${String(count)} night-shift pull requests are open`, detail: `Nothing new is reserved until fewer than ${String(maxOpenPrs)} are open.` });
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

/**
 * Admits the day's control, once, when a reserve would run today: not paused,
 * not in quiet hours, nothing unreadable, no day or pot limit. It comes before
 * the open pull request count, so that count is made with the control waiting
 * and the limit still holds it back. A control that cannot be admitted is an
 * alarm, never a stop for the tick.
 */
async function admitDailyControl(deps: TickDeps, pass: Pass, input: RoomInput): Promise<void> {
  if (deps.controlBrief === undefined || pass.stopped() !== null) return;
  if (!controlDue(pass.all(), localDay(input.now)) || roomOf(input).reserveStops.length > 0) return;
  try {
    const admitted = await admitControl(deps.queueDir, deps.settings.workRoot, deps.controlBrief, input.now);
    if (admitted.ok) {
      pass.jobs.set(admitted.job.id, admitted.job);
      deps.log(`job ${admitted.job.id}: today's control admitted`);
    } else if (admitted.reason.endsWith("already exists")) {
      deps.log(`today's control is not admitted again: ${admitted.reason}`);
    } else {
      pass.raise({ kind: "alarm", title: CONTROL_NOT_ADMITTED, detail: `${admitted.reason}; no control runs today until this is mended.` });
    }
  } catch (error) {
    pass.raise({ kind: "alarm", title: CONTROL_NOT_ADMITTED, detail: `${describeError(error)}; no control runs today until this is mended.` });
  }
}

/** Sessions stopped as extras in one local day at which the tick pauses the shift: starts that keep leaving sessions behind need a person. */
export const EXTRAS_TO_PAUSE = 3;

/** `<workRoot>/extras-pause.json`: the local day, and the day's count of extra sessions, at which the tick last paused the shift for them. */
export const EXTRAS_PAUSE_FILE = "extras-pause.json";
const extrasPauseSchema = z.strictObject({ v: z.literal(1), day: z.iso.date(), count: z.number().int().nonnegative() });

/** The last extras pause, or null when there is none. One that cannot be read counts as none, so the tick pauses again rather than not at all. */
async function readExtrasPause(deps: TickDeps): Promise<{ readonly day: string; readonly count: number } | null> {
  const file = path.join(deps.settings.workRoot, EXTRAS_PAUSE_FILE);
  try {
    const { day, count } = extrasPauseSchema.parse(JSON.parse(await readFile(file, "utf8")));
    return { day, count };
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) deps.log(`${EXTRAS_PAUSE_FILE} cannot be read (${describeError(error)}); today's extra sessions are counted from none`);
    return null;
  }
}

/**
 * Every tick, after the start pass and the sweep: once the local day's extra
 * lines (the starts' looks' and the sweep's alike) are EXTRAS_TO_PAUSE more
 * than when the tick last paused for them that day, the shift is paused with
 * that reason and nothing more is reserved in this tick. The count it paused
 * at is kept, so a person's resume holds on that day's later ticks until
 * EXTRAS_TO_PAUSE more are booked. Returns the reason, or null.
 */
async function pauseOnManyExtras(deps: TickDeps, ledger: Ledger, now: Date): Promise<string | null> {
  const day = localDay(now);
  const count = ledger.lines.filter((line) => line.kind === "settle" && line.job.endsWith(EXTRA_SESSION_SUFFIX) && localDay(new Date(line.ts)) === day).length;
  const last = await readExtrasPause(deps);
  const pausedAt = last !== null && last.day === day ? last.count : 0;
  if (count - pausedAt < EXTRAS_TO_PAUSE) return null;
  const reason = `${String(count)} sessions that no job followed were stopped and counted today; look at the shift's starts before resuming`;
  try {
    await pause(deps.settings.workRoot, reason, deps.now());
    deps.log(`paused: ${reason}`);
  } catch (error) {
    deps.log(`the shift could not pause itself (${describeError(error)}); nothing more is reserved in this tick: ${reason}`);
    return reason;
  }
  try {
    await replaceFileSynced(path.join(deps.settings.workRoot, EXTRAS_PAUSE_FILE), `${JSON.stringify({ v: 1, day, count })}\n`);
  } catch (error) {
    deps.log(`${EXTRAS_PAUSE_FILE} could not be written (${describeError(error)}); the next tick pauses again for the same sessions`);
  }
  return reason;
}

async function runPasses(deps: TickDeps, lock: TickLockHandle, started: { pass: Pass | null }): Promise<TickReport> {
  const { settings } = deps;
  const now = deps.now();
  const read = await readJobs(deps.queueDir);
  const unreadable = read.unreadable.map((entry) => entry.folder);
  const pass = new Pass(deps, lock, read.jobs, unreadable);
  started.pass = pass;
  for (const entry of read.unreadable) pass.raise(unreadableJobAlarm(entry));
  // A job whose own budget passes the ceiling is skipped by the reserve pass; a person is told, or it would wait for ever unseen.
  for (const job of read.jobs.filter((candidate) => candidate.status === "waiting" && exceedsDayCap(settings, candidate))) {
    pass.raise({
      kind: "alarm",
      title: OVER_CAP_ALARM,
      detail: `${job.id} needs ${dollars(job.budgetCents)} and the day's ceiling is ${dollars(toCents(settings.dayCapUsd))}, so it is never reserved; lower its budget or raise the ceiling.`,
    });
  }

  for (const job of pass.inStatus("pr-open")) await pass.advance(job, (current) => followPullRequest(current, deps, pass));
  await pass.checkpoint();
  for (const job of pass.inStatus("collected")) await pass.advance(job, (current) => collectStep(current, deps));
  await pass.checkpoint();
  // A finished control is judged before delivery, so one that wrongly went ready is thrown out and never published.
  const controlDeps = { workRoot: settings.workRoot, queueDir: deps.queueDir, now: () => deps.now(), log: logOf(deps) };
  for (const job of pass.all().filter(needsJudging).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
    await pass.advance(job, (current) => judgeControlJob(current, controlDeps));
  }
  // A control is never delivered, whatever state its judgement is in.
  for (const job of pass.inStatus("ready").filter((candidate) => candidate.source !== CONTROL_SOURCE)) await pass.advance(job, (current) => publishStep(current, deps, pass));
  for (const job of pass.inStatus("thrown-out")) {
    if (job.reason === REQUEUE_REASON && !hasRequeued(job)) await pass.advance(job, (current) => requeueLater(current, deps));
  }
  await pass.checkpoint();
  for (const job of pass.inStatus("building")) await pass.advance(job, (current) => followStep(current, deps));
  await pass.checkpoint();

  let ledger = await readLedgerForGates(deps, pass);
  /** The last ledger read in full, for the board when a later read fails. */
  let lastRead = ledger;
  const emptyUntil = await readEmptyUntil(settings.workRoot, logOf(deps));
  // Read after the control's judgement, so a control that failed in this tick has already paused the shift.
  let paused = await readPause(settings.workRoot);
  const pausedAlarm = pauseAlarm(paused);
  if (pausedAlarm !== null) pass.raise(pausedAlarm);
  await admitDailyControl(deps, pass, { settings, jobs: pass.all(), ledger, emptyUntil, now, paused, openPrs: { kind: "not-asked" }, unreadable });
  const openPrs: OpenPrs = pass.inStatus("waiting").length > 0 && pass.stopped() === null ? await countOpenPrs(deps, pass) : { kind: "not-asked" };
  const room = roomOf({ settings, jobs: pass.all(), ledger, emptyUntil, now, paused, openPrs, unreadable });

  // What this tick's starts send creates for, held for this tick's sweep even when a start's last save fails.
  const madeThisTick: MadeThisTick = { runIds: new Set(), sessionIds: new Set() };
  if (room.startStops.length > 0) {
    deps.log(`starts nothing: ${room.startStops.join("; ")}`);
  } else {
    // Quiet hours and the pause hold back only a start that would create a session.
    const holdFresh = room.freshStops.length > 0 ? room.freshStops.join("; ") : undefined;
    // A start asks the lock once more just before it saves its start, so a tick that lost its lock creates nothing.
    const startDeps: TickDeps = { ...deps, stillHoldsLock: () => lock.refresh(), madeThisTick };
    for (const job of pass.inStatus("reserved")) {
      const next = await pass.advance(job, (current) => startStep(current, startDeps, holdFresh));
      if (next.status === "building") pass.started += 1;
    }
  }
  await pass.checkpoint();

  // The sweep, after the start pass (a look that ran this tick has had its say) and before reserve (what it books
  // counts before new money is reserved). It runs while paused or gated too: it only stops and books.
  let reserveHeld: string | null = null;
  if (pass.stopped() === null) {
    const keyFiles = await keyFilesOf(settings);
    await sweepUnheldSessions(
      { jobs: pass.all(), unreadable, pots: settings.pots.filter((pot) => keyFiles.get(pot.id) === true), madeThisTick },
      { ...deps, stillHoldsLock: () => lock.refresh() },
    );
  }
  // The starts' looks may have booked extra sessions (and given reservations back), and the sweep may have booked
  // more: the ledger is read again whatever they did, so the day's extras are counted every tick, however they were
  // booked, and the reserve pass weighs the limits with them.
  if (pass.stopped() !== "lock") {
    ledger = await readLedgerForGates(deps, pass);
    if (ledger.badLines > 0) reserveHeld = "the ledger could not be read again after the start pass and the sweep";
    else lastRead = ledger;
    const stoppedToday = await pauseOnManyExtras(deps, ledger, now);
    if (stoppedToday !== null) {
      reserveHeld = stoppedToday;
      paused = await readPause(settings.workRoot);
    }
  }

  // A control that holds the day for half an hour is shown, or a start that keeps failing to prepare would stall the shift unseen.
  const pending = pendingControl(pass.all(), localDay(now));
  if (room.controlGate !== null && pending !== null && admittedAgoMs(pending, now) >= CONTROL_STALL_MS) {
    const minutes = Math.floor(admittedAgoMs(pending, now) / 60_000);
    pass.raise({
      kind: "alarm",
      title: CONTROL_STALLED,
      detail: `${pending.id} was admitted ${String(minutes)} minutes ago and is still ${pending.status}${pending.reason === null ? "" : ` (${pending.reason})`}; nothing else is reserved until it is judged.`,
    });
  }
  // The control gate holds every job but a control; any other stop holds them all.
  const blocking = [...room.reserveStops.filter((stop) => stop !== room.controlGate), ...(reserveHeld === null ? [] : [reserveHeld])];
  if (blocking.length > 0) {
    if (pass.inStatus("waiting").length > 0) deps.log(`reserves nothing: ${[...room.reserveStops, ...(reserveHeld === null ? [] : [reserveHeld])].join("; ")}`);
  } else {
    const waiting = pass.inStatus("waiting");
    if (room.controlGate !== null && waiting.some((job) => job.source !== CONTROL_SOURCE)) deps.log(`reserves no other job: ${room.controlGate}`);
    // A start may have found a pot's credit gone: read the marks again before anything is reserved.
    const emptyForReserve = await readEmptyUntil(settings.workRoot, logOf(deps));
    const controlsFirst = [...waiting.filter((job) => job.source === CONTROL_SOURCE), ...(room.controlGate === null ? waiting.filter((job) => job.source !== CONTROL_SOURCE) : [])];
    for (const job of controlsFirst) {
      if (exceedsDayCap(settings, job)) continue;
      if (pass.stopped() !== null) {
        pass.skipped += 1;
        break;
      }
      const limits = reserveLimits({ settings, jobs: pass.all(), unreadable, ledger, emptyUntil: emptyForReserve, now }, job.budgetCents, job.id);
      if (limits.length > 0) {
        deps.log(`reserves no more: ${limits.join("; ")}`);
        break;
      }
      await pass.advance(job, (current) => reserveStep(current, deps, ledger, runningPerPot(pass.all()), emptyForReserve));
      // The reserve wrote a line: read the ledger again, as the gates do, before the next job is weighed.
      ledger = await readLedgerForGates(deps, pass);
      if (ledger.badLines > 0) {
        deps.log("reserves no more: the ledger could not be read again after a reserve");
        break;
      }
      lastRead = ledger;
    }
  }

  if (pass.skipped > 0 && pass.stopped() === "time") deps.log(`the tick's time is up: ${String(pass.skipped)} job step(s) are left for the next tick`);
  const report: TickReport = { busy: false, moved: pass.moved, started: pass.started };
  if (!(await lock.refresh())) {
    // Another tick has the lock now: the heartbeat and the board are its to write.
    deps.log("another tick has taken the lock over; this one stops here and writes nothing more");
    return report;
  }
  const heartbeat = await nextHeartbeat(settings.workRoot, room, pass.started, now, logOf(deps));
  const boardNow = deps.now();
  const board = buildBoard({
    settings,
    jobs: pass.all(),
    unreadable,
    ledger: await readLedger(deps.ledgerFile).catch((): Ledger => lastRead),
    paused,
    emptyUntil: await readEmptyUntil(settings.workRoot, logOf(deps)),
    now: boardNow,
    heartbeat,
    alarms: pass.needsYou(),
    keyFiles: await keyFilesOf(settings),
  });
  await writeBoard(settings.workRoot, board);
  return report;
}

/**
 * After a failure outside any job's own catch: the board as far as it can be
 * built, the alarm first and no room claimed, or the minimal board when even
 * that cannot be built.
 */
async function writeFailureBoard(deps: TickDeps, pass: Pass | null, error: unknown): Promise<void> {
  const { settings } = deps;
  const now = deps.now();
  const alarm: NeedsYou = { kind: "alarm", title: TICK_FAILED, detail: `${describeError(error)}; the next tick tries again.` };
  try {
    const read = pass === null ? await readJobs(deps.queueDir) : null;
    const jobs = pass?.all() ?? read?.jobs ?? [];
    const unreadable = pass?.unreadable ?? read?.unreadable.map((entry) => entry.folder) ?? [];
    const ledger = await readLedger(deps.ledgerFile).catch((): Ledger => ({ lines: [], badLines: 0 }));
    const emptyUntil = await readEmptyUntil(settings.workRoot, logOf(deps)).catch((): Map<string, string> => new Map());
    const paused = await readPause(settings.workRoot);
    const room = roomOf({ settings, jobs, ledger, emptyUntil, now, paused, openPrs: { kind: "not-asked" }, unreadable });
    const heartbeat = { hadWork: room.hadWork, hadCredit: room.hadCredit, hadRoom: false, lastStartAt: await storedLastStartAt(settings.workRoot) };
    // The board drops an alarm that appears twice, so the pause's can be added whether or not the pass got as far as raising it.
    const pausedAlarm = pauseAlarm(paused);
    const alarms = [alarm, ...(pass?.needsYou() ?? []), ...(pausedAlarm === null ? [] : [pausedAlarm])];
    await writeBoard(settings.workRoot, buildBoard({ settings, jobs, unreadable, ledger, paused, emptyUntil, now, heartbeat, alarms, keyFiles: await keyFilesOf(settings) }));
  } catch (buildError) {
    deps.log(`the full board could not be written (${describeError(buildError)}); writing the minimal one`);
    await writeBoard(settings.workRoot, minimalBoard(settings, now, alarm));
  }
}

async function runTick(deps: TickDeps, lock: TickLockHandle): Promise<TickReport> {
  const started: { pass: Pass | null } = { pass: null };
  try {
    return await runPasses(deps, lock, started);
  } catch (error) {
    if (lock.isLost()) {
      deps.log(`the tick stopped (${describeError(error)}); another tick holds the lock, so this one writes nothing more`);
      throw error;
    }
    deps.log(`the tick could not finish: ${describeError(error)}`);
    try {
      await writeFailureBoard(deps, started.pass, error);
    } catch (boardError) {
      deps.log(`no board could be written: ${describeError(boardError)}`);
    }
    throw error;
  }
}

/**
 * One tick under the lock; a tick that finds the lock held reports busy and
 * touches nothing. A tick that fails still writes its board, then throws.
 */
export async function tick(deps: TickDeps): Promise<TickReport> {
  const safe = guarded(deps);
  const result = await withTickLock(safe.settings.workRoot, () => safe.now(), (lock) => runTick(safe, lock));
  return result === "busy" ? { busy: true, moved: 0, started: 0 } : result;
}
