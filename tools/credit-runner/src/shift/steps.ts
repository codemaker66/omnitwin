import { mkdir, readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { APIConnectionError, APIError } from "@anthropic-ai/sdk";
import { z } from "zod";
import { replaceFile } from "../atomic-file.js";
import type { SandboxApi } from "../sandbox/api.js";
import { sandboxSystemPrompt } from "../sandbox/brief.js";
import { bookedCost, reviewMarkdown } from "../sandbox/launcher.js";
import { masterFacts } from "../sandbox/master.js";
import { BASE_FETCH_FAILED } from "../sandbox/patches.js";
import { reviewRun, type Review } from "../sandbox/review.js";
import { finishSession, followOnce, startSession, stopFollowedSession, type SessionRunResult } from "../sandbox/session.js";
import { ensureSandbox, type SandboxState } from "../sandbox/setup.js";
import { AGENT_MODEL, describeError, parseTask, type Task } from "../task.js";
import { move, saveJob, type JobState } from "./jobs.js";
import { appendLedger, readLedger, type Ledger } from "./ledger.js";
import { choosePot, currentCycle } from "./pots.js";
import type { Pot, ShiftSettings } from "./settings.js";

/**
 * One function per move of a job. Each tick is a fresh process, so a step
 * reads everything it needs from the job's state and leaves everything the
 * next tick needs in it. Money is committed here, and the order of the writes
 * is the safety: a reserve line before the reserved job, `startedAt` saved
 * before any create (so a later tick looks for a session before it ever makes
 * one), the session id saved the moment it exists, a settle line written once
 * per session, and a release line before a reservation is given back. A job
 * that holds a session id is never moved back to waiting.
 */

export interface StepDeps {
  readonly settings: ShiftSettings;
  readonly ledgerFile: string;
  readonly queueDir: string;
  /** Reads that pot's key file and builds the client. */
  apiFor(pot: Pot): Promise<SandboxApi>;
  /** The base, the project's rules and the verifier for a new session; masterFactsFor builds the real one. */
  masterFacts(): Promise<{ readonly baseSha: string; readonly projectRules: string; readonly verifyScript: string }>;
  now(): Date;
  log(line: string): void;
  /** Test seam: the waits while a session is stopped (default: real time). */
  readonly sleep?: (ms: number) => Promise<void>;
}

const PACKAGE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

/**
 * StepDeps.masterFacts for the real tick: the launcher's masterFacts at
 * settings.baseBranch of settings.repoUrl (git ls-remote, then AGENTS.md
 * through a trees-only fetch into a throwaway repository, so nothing is
 * fetched into any checkout), and the package's own verifier read from disk.
 */
export function masterFactsFor(settings: Pick<ShiftSettings, "repoUrl" | "baseBranch">, log: (line: string) => void): StepDeps["masterFacts"] {
  return async () => {
    const facts = await masterFacts(settings.repoUrl, log, settings.baseBranch);
    const verifyScript = await readFile(path.join(PACKAGE_DIR, "sandbox", "verify.mjs"), "utf8");
    return { ...facts, verifyScript };
  };
}

const MINUTE_MS = 60_000;
/** How long a start is given to show in the platform's list before the shift stops looking. */
const LOOK_MS = 10 * MINUTE_MS;
/** How long an interrupted session is given to stop before it is collected anyway. */
const GRACE_MS = 10 * MINUTE_MS;
/**
 * Status reads, 10 s apart, that collect gives a session the platform still
 * reports running, after interrupting it again and before archiving it. Fewer
 * than the launcher's 18, because a tick waits on them and the session has
 * already had its grace period.
 */
const STOP_POLLS_IN_A_TICK = 3;
/** Slack for the platform's clock when the shift lists the sessions created since a job was reserved. */
const CLOCK_SLACK_MS = 10 * MINUTE_MS;
const MAX_ATTEMPTS = 2;
const LOOKING = "looking for a session the last start may have made";
/** The note and reason of a job thrown out because its precondition failed; the daily control is judged on it. */
export const DEFECT_GONE = "the defect is no longer there";
const CREDIT_GONE = /credit balance is too low/iu;
/** A pot mark that cannot be read keeps the pot out until a person fixes or removes it. */
const FAR_FUTURE = "9999-12-31";

const iso = (date: Date): string => date.toISOString();
const ageMs = (since: string, now: Date): number => now.getTime() - Date.parse(since);
const dollars = (cents: number): string => `$${(cents / 100).toFixed(2)}`;
const union = (old: readonly string[], added: readonly string[]): string[] => [...new Set([...old, ...added])];

function newRunDir(settings: ShiftSettings, job: JobState, now: Date): string {
  return path.join(settings.workRoot, "runs", job.id, iso(now).replace(/[:.]/gu, "-"));
}

const isMissing = (error: unknown): boolean => error instanceof Error && "code" in error && error.code === "ENOENT";

/** An API error saying the organisation's prepaid credit is spent. Judged by its text, not its status. */
export function isCreditGone(error: unknown): boolean {
  if (!(error instanceof APIError)) return false;
  return CREDIT_GONE.test(error.message) || CREDIT_GONE.test(JSON.stringify(error.error ?? null));
}

/**
 * The review could not read the patches because the repository (the base, or
 * its blobs) could not be fetched: the network's fault, not the patches'. Its
 * message is the review's fixed-phrase reason, the same on every tick.
 */
export class RepositoryUnreachable extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RepositoryUnreachable";
  }
}

/** A failure outside this machine that may pass by itself: a lost connection or timeout, a 429, a 5xx, an unreachable repository. */
export function isOutsideFailure(error: unknown): boolean {
  if (error instanceof APIConnectionError) return true; // a timeout is one too
  if (error instanceof RepositoryUnreachable) return true;
  if (!(error instanceof APIError)) return false;
  const status: unknown = error.status;
  return typeof status === "number" && (status === 429 || status >= 500);
}

const why = (error: unknown): string => `${isOutsideFailure(error) ? "outside failure" : "error"}: ${describeError(error)}`;

async function save(deps: StepDeps, job: JobState): Promise<JobState> {
  await saveJob(deps.queueDir, job);
  return job;
}

/** The job stays where it is, holding what it holds; only its reason changes, saved when it is new. */
async function keep(job: JobState, deps: StepDeps, now: Date, reason: string): Promise<JobState> {
  deps.log(`job ${job.id}: ${reason}`);
  if (job.reason === reason) return job;
  return save(deps, { ...job, reason, updatedAt: iso(now) });
}

function potNamed(settings: ShiftSettings, id: string | null): Pot {
  const pot = settings.pots.find((candidate) => candidate.id === id);
  if (pot === undefined) throw new Error(`pot ${id ?? "(none)"} is not in the settings`);
  return pot;
}

const potMarkSchema = z.strictObject({ emptyUntil: z.iso.date() });

/** `<workRoot>/pots/<id>.json` says the pot is empty until its current cycle ends. */
async function markPotEmpty(deps: StepDeps, pot: Pot, now: Date): Promise<void> {
  const emptyUntil = currentCycle(pot, now).end;
  const folder = path.join(deps.settings.workRoot, "pots");
  await mkdir(folder, { recursive: true });
  await replaceFile(path.join(folder, `${pot.id}.json`), `${JSON.stringify({ emptyUntil })}\n`);
  deps.log(`pot ${pot.id}: the credit is gone; kept out until ${emptyUntil}`);
}

/**
 * Pot id -> the day (YYYY-MM-DD) its emptiness ends, for choosePot. A mark that
 * fails validation keeps its pot out for good and says why: failing closed.
 */
export async function readEmptyUntil(
  workRoot: string,
  log: (line: string) => void = (line) => {
    process.stderr.write(`${line}\n`);
  },
): Promise<Map<string, string>> {
  const folder = path.join(workRoot, "pots");
  let names: string[];
  try {
    names = await readdir(folder);
  } catch (error) {
    if (isMissing(error)) return new Map();
    throw error;
  }
  const marks = new Map<string, string>();
  for (const name of names.filter((entry) => entry.endsWith(".json")).sort()) {
    const id = name.slice(0, -".json".length);
    try {
      marks.set(id, potMarkSchema.parse(JSON.parse(await readFile(path.join(folder, name), "utf8"))).emptyUntil);
    } catch (error) {
      marks.set(id, FAR_FUTURE);
      log(`pot ${id}: ${name} cannot be read (${describeError(error)}); the pot is kept out until the file is fixed or removed`);
    }
  }
  return marks;
}

async function readBrief(queueDir: string, id: string): Promise<Task> {
  const file = path.join(queueDir, id, "brief.md");
  return parseTask(await readFile(file, "utf8"), file);
}

/** Frees a reservation (release line first, R7): back to waiting, or to failed when this spends the last attempt. */
async function giveBack(job: JobState, deps: StepDeps, now: Date, note: string, spendsAttempt: boolean): Promise<JobState> {
  if (job.pot === null || job.cycle === null) throw new Error(`job ${job.id} holds no reservation to give back`);
  await appendLedger(deps.ledgerFile, { v: 2, kind: "release", ts: iso(now), pot: job.pot, cycle: job.cycle, job: job.id });
  const freed: JobState = { ...job, attempts: job.attempts + (spendsAttempt ? 1 : 0), startedAt: null };
  if (spendsAttempt && freed.attempts >= MAX_ATTEMPTS) {
    deps.log(`job ${job.id}: failed: ${note}`);
    return save(deps, move(freed, "failed", note, now));
  }
  deps.log(`job ${job.id}: back to waiting: ${note}`);
  return save(deps, { ...move(freed, "waiting", note, now), pot: null, cycle: null, reservedAt: null, reason: note });
}

/**
 * Waiting to reserved. The reserve line is written first: a crash before the
 * save leaves a reserve that the job's next reserve supersedes (R19), never a
 * job holding a pot the ledger does not know about.
 */
export async function reserveStep(
  job: JobState,
  deps: StepDeps,
  ledger: Ledger,
  running: ReadonlyMap<string, number>,
  emptyUntil: ReadonlyMap<string, string>,
): Promise<JobState> {
  if (job.status !== "waiting" || job.sessionId !== null) return job;
  const now = deps.now();
  const { settings } = deps;
  const choice = choosePot({ pots: settings.pots, ledger, budgetCents: job.budgetCents, running, maxRunningPerPot: settings.maxRunningPerPot, emptyUntil, now });
  if (!choice.ok) {
    if (job.reason === choice.reason) return job;
    return save(deps, { ...job, reason: choice.reason, updatedAt: iso(now) });
  }
  await appendLedger(deps.ledgerFile, { v: 2, kind: "reserve", ts: iso(now), pot: choice.pot.id, cycle: choice.cycle, job: job.id, amountCents: job.budgetCents });
  const note = `reserved ${dollars(job.budgetCents)} in ${choice.pot.id}`;
  deps.log(`job ${job.id}: ${note}`);
  return save(deps, { ...move(job, "reserved", note, now), pot: choice.pot.id, cycle: choice.cycle, reservedAt: iso(now), reason: null });
}

/**
 * Reserved to building, never making a second session (R25): a job with a
 * session id moves on; a job that may already have one (a start began, or the
 * reservation is ten minutes old) is looked up by its metadata and never
 * created for; only a fresh job creates, after saving `startedAt`. With
 * `holdFresh` (why no session may be created now: quiet hours, the pause) a
 * job that would create is left as it is, and nothing else changes: a live
 * session is always moved on or looked for, never stranded.
 */
export async function startStep(job: JobState, deps: StepDeps, holdFresh?: string): Promise<JobState> {
  if (job.status !== "reserved") return job;
  const now = deps.now();
  if (job.sessionId !== null) {
    const runDir = job.runDir ?? newRunDir(deps.settings, job, now);
    return save(deps, { ...move(job, "building", `following session ${job.sessionId}`, now), startedAt: job.startedAt ?? iso(now), runDir });
  }
  let pot: Pot;
  try {
    if (job.cycle === null) throw new Error("the job is reserved in no cycle");
    pot = potNamed(deps.settings, job.pot);
  } catch (error) {
    return keep(job, deps, now, `cannot start: ${describeError(error)}`);
  }
  if (job.startedAt !== null || job.reservedAt === null || ageMs(job.reservedAt, now) >= LOOK_MS) return lookForSession(job, pot, deps, now);
  if (!pot.confirmedNoCard || pot.hold !== null) {
    return giveBack(job, deps, now, `${pot.id} may not be used now (${pot.hold ?? "not confirmed as having no card"})`, false);
  }
  if (holdFresh !== undefined) {
    deps.log(`job ${job.id}: no session is created now (${holdFresh}); it stays reserved`);
    return job;
  }
  return startFresh(job, pot, deps, now);
}

/**
 * The newest session in the pot whose metadata names this shift job and that
 * the ledger has not settled. A settled session belongs to an earlier attempt
 * (a requeued job keeps its id): it is never adopted. Archived sessions are
 * listed too, so one that spent is never left unsettled. Only sessions
 * created since the job was reserved (or, failing that, admitted), less some
 * slack for the platform's clock, can be this job's.
 */
async function findSession(job: JobState, pot: Pot, deps: StepDeps): Promise<string | null> {
  const api = await deps.apiFor(pot);
  const ledger = await readLedger(deps.ledgerFile);
  const settled = new Set(ledger.lines.flatMap((line) => (line.kind === "settle" && line.job === job.id && line.sessionId !== null ? [line.sessionId] : [])));
  const since = job.reservedAt ?? job.history[0]?.at ?? job.updatedAt;
  const createdSince = new Date(Date.parse(since) - CLOCK_SLACK_MS).toISOString();
  const matches: string[] = [];
  for await (const session of api.listSessions(createdSince)) {
    if (session.metadata.lane === "shift" && session.metadata.job === job.id && !settled.has(session.id)) matches.push(session.id);
  }
  if (matches.length > 1) {
    deps.log(`job ${job.id}: ${String(matches.length)} unsettled sessions name it (${matches.join(", ")}); adopting ${matches[0] ?? ""}, the others need a person`);
  }
  return matches[0] ?? null;
}

async function lookForSession(job: JobState, pot: Pot, deps: StepDeps, now: Date): Promise<JobState> {
  let found: string | null;
  try {
    found = await findSession(job, pot, deps);
  } catch (error) {
    return keep(job, deps, now, `could not look for this job's session in ${pot.id}, tried again next tick: ${why(error)}`);
  }
  if (found !== null) {
    deps.log(`job ${job.id}: adopted session ${found}, found by its metadata in ${pot.id}`);
    const runDir = job.runDir ?? newRunDir(deps.settings, job, now);
    return save(deps, { ...move(job, "building", `adopted session ${found}, found by its metadata`, now), sessionId: found, startedAt: job.startedAt ?? iso(now), runDir });
  }
  if (job.startedAt !== null && ageMs(job.startedAt, now) < LOOK_MS) return keep(job, deps, now, LOOKING);
  if (job.startedAt === null) return giveBack(job, deps, now, "reserved over ten minutes ago and no session names it", false);
  return giveBack(job, deps, now, "no session turned up within ten minutes of the last start", true);
}

interface Prepared { readonly api: SandboxApi; readonly task: Task; readonly baseSha: string; readonly verifyScript: string; readonly state: SandboxState }

/** Everything that can fail before a create, so a failure here leaves nothing to look for. */
async function prepare(job: JobState, pot: Pot, deps: StepDeps): Promise<Prepared> {
  const api = await deps.apiFor(pot);
  const task = await readBrief(deps.queueDir, job.id);
  const facts = await deps.masterFacts();
  const stateFile = path.join(deps.settings.workRoot, "state", `${pot.id}.json`);
  const state = await ensureSandbox(api, stateFile, sandboxSystemPrompt(facts.projectRules), (line) => {
    deps.log(line);
  });
  return { api, task, baseSha: facts.baseSha, verifyScript: facts.verifyScript, state };
}

async function startFresh(job: JobState, pot: Pot, deps: StepDeps, now: Date): Promise<JobState> {
  let prepared: Prepared;
  try {
    prepared = await prepare(job, pot, deps);
  } catch (error) {
    if (isCreditGone(error)) return creditGone(job, pot, deps, now);
    return keep(job, deps, now, `could not prepare the start, tried again next tick: ${why(error)}`);
  }
  const { api, task, baseSha, verifyScript, state } = prepared;
  const runDir = newRunDir(deps.settings, job, now);
  // From this save on a session may exist: every later tick looks before it creates.
  const starting = await save(deps, { ...job, startedAt: iso(now), runDir, baseSha, reason: null, updatedAt: iso(now) });
  let sessionId: string;
  try {
    ({ sessionId } = await startSession({
      api,
      state,
      facts: { task, baseSha, branch: `credit/${job.id}` },
      budgetUsd: job.budgetCents / 100,
      runDir,
      verifyScript,
      title: `shift: ${task.title}`.slice(0, 200),
      metadata: { lane: "shift", job: job.id, task: job.id },
      log: (line) => {
        deps.log(line);
      },
      // An unclear create is looked for on the next tick (R25 b), never waited on here.
      lookUpAfterUnclearCreate: false,
    }));
  } catch (error) {
    return createFailed(starting, pot, deps, now, error);
  }
  // Saved before anything else; if this save fails, the next tick finds the session by its metadata.
  const building = await save(deps, { ...move(starting, "building", `session ${sessionId} started in ${pot.id}`, now), sessionId });
  deps.log(`job ${job.id}: session ${sessionId} started in ${pot.id}`);
  return building;
}

async function createFailed(starting: JobState, pot: Pot, deps: StepDeps, now: Date, error: unknown): Promise<JobState> {
  if (isCreditGone(error)) return creditGone(starting, pot, deps, now);
  if (error instanceof APIError && error.status === 429) {
    return giveBack(starting, deps, now, `the platform refused the session: ${describeError(error)}`, true);
  }
  // A lost connection, a timeout, a 5xx or anything unknown may have reached the
  // platform: stay reserved with startedAt set, so the next tick looks first.
  return keep(starting, deps, now, `the session create may or may not have reached the platform: ${why(error)}`);
}

async function creditGone(job: JobState, pot: Pot, deps: StepDeps, now: Date): Promise<JobState> {
  await markPotEmpty(deps, pot, now);
  return giveBack(job, deps, now, `the credit in ${pot.id} is gone`, false);
}

interface Run { readonly pot: Pot; readonly cycle: string; readonly sessionId: string; readonly runDir: string }

function runOf(job: JobState, settings: ShiftSettings): Run {
  const { cycle, sessionId, runDir } = job;
  if (cycle === null || sessionId === null || runDir === null) throw new Error("the job's state has no cycle, session id or run folder");
  return { pot: potNamed(settings, job.pot), cycle, sessionId, runDir };
}

/**
 * Building: looks at the session once. At its time limit the session gets one
 * interrupt; ten minutes later it is collected as timed out whether or not it
 * stopped. Any failure leaves the job and its session where they are.
 */
export async function followStep(job: JobState, deps: StepDeps): Promise<JobState> {
  if (job.status !== "building") return job;
  const now = deps.now();
  try {
    const run = runOf(job, deps.settings);
    const api = await deps.apiFor(run.pot);
    const follow = await followOnce(api, run.sessionId, run.runDir, job.deniedAsks);
    let next: JobState = { ...job, doing: follow.doing, deniedAsks: union(job.deniedAsks, follow.newlyDenied), reason: null };
    if (follow.finished) {
      next = move(next, "collected", `session stopped (${follow.stopReason ?? "unknown"})`, now);
    } else if (job.interruptedAt !== null) {
      if (ageMs(job.interruptedAt, now) >= GRACE_MS) next = move(next, "collected", "still going ten minutes after the interrupt; collected as timed out", now);
    } else if (ageMs(job.startedAt ?? job.updatedAt, now) >= job.timeoutMinutes * MINUTE_MS) {
      // Sent before it is saved: a crash between the two sends a second, harmless interrupt.
      await api.sendEvents(run.sessionId, [{ type: "user.interrupt" }]);
      deps.log(`job ${job.id}: time limit reached; interrupted session ${run.sessionId}`);
      next = { ...next, interruptedAt: iso(now) };
    }
    if (JSON.stringify(next) === JSON.stringify(job)) return job;
    return await save(deps, next.status === job.status ? { ...next, updatedAt: iso(now) } : next);
  } catch (error) {
    return keep(job, deps, now, `following session ${job.sessionId ?? "(none)"} failed, tried again next tick: ${why(error)}`);
  }
}

/**
 * The launcher's booking (bookedCost) in cents: the platform's figure once its
 * events show the session finished and the platform reports it stopped. A
 * session given up on after its interrupt, or one the platform still reports
 * running, may be spending up to its budget, so it counts at the whole budget
 * (or its figure, if already higher): never less (ledger.ts).
 */
export function costOf(
  job: Pick<JobState, "budgetCents">,
  result: Pick<SessionRunResult, "listCostUsd" | "stopped">,
  finished: boolean,
): { readonly costCents: number; readonly costKnown: boolean } {
  const { costUsd, costKnown } = bookedCost(finished && result.stopped, result.listCostUsd, job.budgetCents / 100);
  return { costCents: Math.round(costUsd * 100), costKnown };
}

/**
 * R26: one settle per session, so a crash after the settle and before the
 * job's save cannot settle twice. Returns what the ledger books for the
 * session: the existing settle's figure on a retried collect, so the job and
 * result.json never disagree with the ledger.
 */
async function settleOnce(
  job: JobState,
  run: Run,
  result: SessionRunResult,
  cost: ReturnType<typeof costOf>,
  deps: StepDeps,
  now: Date,
): Promise<ReturnType<typeof costOf>> {
  const ledger = await readLedger(deps.ledgerFile);
  for (const line of ledger.lines) {
    if (line.kind === "settle" && line.job === job.id && line.sessionId === run.sessionId) {
      deps.log(`job ${job.id}: session ${run.sessionId} is already settled at ${dollars(line.costCents)}`);
      return { costCents: line.costCents, costKnown: line.costKnown };
    }
  }
  await appendLedger(deps.ledgerFile, {
    v: 2,
    kind: "settle",
    ts: iso(now),
    pot: run.pot.id,
    cycle: run.cycle,
    job: job.id,
    sessionId: run.sessionId,
    costCents: cost.costCents,
    costKnown: cost.costKnown,
    model: AGENT_MODEL,
    requests: result.requests,
    inputTokens: result.inputTokens + result.cacheReadTokens + result.cacheCreationTokens,
    outputTokens: result.outputTokens,
  });
  return cost;
}

const preconditionSchema = z.object({ ok: z.boolean() });

/** True only for an output named precondition.json that reads as `{"ok":false}`. */
async function preconditionFailed(outputs: readonly string[]): Promise<boolean> {
  const file = outputs.find((output) => path.basename(output) === "precondition.json");
  if (file === undefined) return false;
  try {
    const parsed = preconditionSchema.safeParse(JSON.parse(await readFile(file, "utf8")));
    return parsed.success && !parsed.data.ok;
  } catch {
    return false;
  }
}

function verdictOf(job: JobState, defectGone: boolean, review: Review): { readonly status: "ready" | "held" | "thrown-out"; readonly note: string } {
  if (defectGone) return { status: "thrown-out", note: DEFECT_GONE };
  if (review.verdict === "rejected") return { status: "thrown-out", note: review.reasons.join("; ") };
  if (job.sensitive) return { status: "held", note: "it touches a sensitive area, so a person looks first" };
  return { status: "ready", note: "ready for review" };
}

const NO_BASE_REVIEW = "the job holds no base commit, so its patches cannot be read";

/**
 * The launcher's review of the returned patches, against the job's base as
 * the repository holds it. A job with no base cannot have its patches read,
 * so it is rejected without one. The review fetches the base (trees, then the
 * blobs `git apply --check` reads) only when patches came back, and rejects a
 * run it could not read because a fetch failed. Unless the verdict is already
 * decided without the review (the defect is gone), such a rejection throws an
 * outside failure instead: the job stays collected and the next tick tries
 * again (R6), so a passing network fault never throws a paid run out.
 */
async function reviewOf(job: JobState, task: Task, result: SessionRunResult, deps: StepDeps, defectGone: boolean): Promise<Review> {
  if (job.baseSha === null) return { verdict: "rejected", reasons: [NO_BASE_REVIEW], flags: [], changed: [], patches: [], diffFile: null, repositoryUnreachable: false };
  const review = await reviewRun(result, {
    baseSha: job.baseSha,
    repoUrl: deps.settings.repoUrl,
    log: (line) => {
      deps.log(line);
    },
    // As the launcher's run: a brief with a precondition must leave precondition.json, or nobody checked the cited code.
    preconditionExpected: task.precondition !== undefined,
  });
  if (review.repositoryUnreachable && !defectGone) {
    // The flag decides; the reason's text is only shown, so a lookalike reason can at worst change the words.
    throw new RepositoryUnreachable(review.reasons.find((reason) => reason.startsWith(BASE_FETCH_FAILED)) ?? BASE_FETCH_FAILED);
  }
  return review;
}

/**
 * Collected: the session is stopped if the platform still reports it running
 * (the launcher's stop: interrupted again, a short wait, then archived), its
 * history rebuilt answering no ask, the platform's totals and the agent's
 * files fetched, the settle line written (once; a retried collect uses the
 * ledger's figure), the review, then result.json and review.md, then the job's
 * verdict. The settle comes before the review, which fetches the base from the
 * repository: a review that cannot run yet never holds up the booking.
 */
export async function collectStep(job: JobState, deps: StepDeps): Promise<JobState> {
  if (job.status !== "collected") return job;
  const now = deps.now();
  try {
    const run = runOf(job, deps.settings);
    const api = await deps.apiFor(run.pot);
    const log = (line: string): void => {
      deps.log(`job ${job.id}: ${line}`);
    };
    // No ask is answered from here on: a confirmation could wake a session that is waiting on one.
    const seen = await followOnce(api, run.sessionId, run.runDir, job.deniedAsks, { answering: false });
    const stop = await stopFollowedSession(api, run.sessionId, { finished: seen.finished, polls: STOP_POLLS_IN_A_TICK, ...(deps.sleep === undefined ? {} : { sleep: deps.sleep }), log });
    const follow = await followOnce(api, run.sessionId, run.runDir, job.deniedAsks, { answering: false });
    const result = await finishSession(api, run.sessionId, run.runDir, { ...follow, errors: [...follow.errors, ...stop.errors] }, job.interruptedAt !== null, deps.sleep, stop);
    const cost = await settleOnce(job, run, result, costOf(job, result, follow.finished), deps, now);
    const defectGone = await preconditionFailed(result.outputs);
    const task = await readBrief(deps.queueDir, job.id);
    const review = await reviewOf(job, task, result, deps, defectGone);

    await replaceFile(path.join(run.runDir, "result.json"), `${JSON.stringify({ result, review, ...cost }, null, 2)}\n`);
    const record = {
      kind: "ran",
      taskId: job.id,
      runDir: run.runDir,
      branch: `credit/${job.id}`,
      baseSha: job.baseSha ?? "(unknown)",
      costUsd: cost.costCents / 100,
      costKnown: cost.costKnown,
      result,
      review,
    } as const;
    await replaceFile(path.join(run.runDir, "review.md"), reviewMarkdown(task, record));

    const verdict = verdictOf(job, defectGone, review);
    deps.log(`job ${job.id}: ${verdict.status} (${verdict.note}); ${dollars(cost.costCents)}${cost.costKnown ? "" : ", counted at the budget"}`);
    return await save(deps, move({ ...job, costCents: cost.costCents, doing: follow.doing ?? job.doing }, verdict.status, verdict.note, now));
  } catch (error) {
    return keep(job, deps, now, `collecting session ${job.sessionId ?? "(none)"} failed, tried again next tick: ${why(error)}`);
  }
}
