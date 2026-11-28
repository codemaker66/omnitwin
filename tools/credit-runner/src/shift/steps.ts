import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { APIConnectionError, APIError } from "@anthropic-ai/sdk";
import { z } from "zod";
import { replaceFile } from "../atomic-file.js";
import { isAmbiguousFailure, type SandboxApi, type SessionTotals } from "../sandbox/api.js";
import { sandboxSystemPrompt } from "../sandbox/brief.js";
import { bookedCost, reviewMarkdown } from "../sandbox/launcher.js";
import { masterFacts } from "../sandbox/master.js";
import { BASE_FETCH_FAILED } from "../sandbox/patches.js";
import { reviewRun, type Review } from "../sandbox/review.js";
import { SHIFT_LANE } from "../sandbox/sandbox-config.js";
import {
  finishSession,
  followOnce,
  listCostUsd,
  LOOKUP_CLOCK_SKEW_MS,
  startSession,
  stopFollowedSession,
  uploadRunFiles,
  type FollowResult,
  type RunFiles,
  type RunTotals,
  type SessionRunResult,
  usdFromCents,
} from "../sandbox/session.js";
import { ensureSandbox, type SandboxState } from "../sandbox/setup.js";
import { AGENT_MODEL, describeError, MAX_BUDGET_USD, parseTask, type Task } from "../task.js";
import { admittedAt, EXTRA_SESSION_SUFFIX, EXTRA_SESSIONS_NOTE, move, replaceFileSynced, saveJob, sensitivePath, type JobState } from "./jobs.js";
import { appendLedger, openReserveOf, readLedger, type Ledger } from "./ledger.js";
import { choosePot, currentCycle } from "./pots.js";
import type { Pot, ShiftSettings } from "./settings.js";

/**
 * One function per move of a job. Each tick is a fresh process, so a step
 * reads everything it needs from the job's state and leaves everything the
 * next tick needs in it. Money is committed here, and the order of the writes
 * is the safety: a reserve line before the reserved job, `startedAt` and the
 * start's run id saved before any create (so a later tick looks for that
 * session, and no other, before it ever makes one), the session id saved the
 * moment it exists, a settle line written once per session, and a release line
 * before a reservation is given back. A job that holds a session id is never
 * moved back to waiting.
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
  /**
   * Whether this tick still holds its lock (the tick passes its lock's refresh).
   * Asked just before a start saves `startedAt`: a tick that lost its lock may
   * be working from a state the tick that took over has already changed (a
   * reservation given back), so it creates nothing. Left out, nothing is asked.
   */
  readonly stillHoldsLock?: () => Promise<boolean>;
  /**
   * What this tick's starts have sent creates for, kept for the rest of the
   * tick (the tick passes one record to its starts and its sweep). Left out,
   * nothing is kept.
   */
  readonly madeThisTick?: MadeThisTick;
}

/**
 * A start's run id, once its start is saved and a create may go out, and the
 * session id once the create returns. The tick's sweep leaves these sessions
 * alone, so a start whose save after the create failed (the tick's pass then
 * still holds the job as it was) is never stopped in its own tick: the next
 * tick's look adopts the session by its run id.
 */
export interface MadeThisTick {
  readonly runIds: Set<string>;
  readonly sessionIds: Set<string>;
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
  await replaceFileSynced(path.join(folder, `${pot.id}.json`), `${JSON.stringify({ emptyUntil })}\n`);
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
  const freed: JobState = { ...job, attempts: job.attempts + (spendsAttempt ? 1 : 0), startedAt: null, runId: null };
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
 * job holding a pot the ledger does not know about. The pot is chosen as if
 * that dead reserve were gone, since this reserve replaces it; a reserve made
 * before the job was admitted is an earlier job's of the same id, and is
 * weighed as any other job's.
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
  const reserving = { id: job.id, admittedAt: admittedAt(job) };
  const choice = choosePot({ pots: settings.pots, ledger, budgetCents: job.budgetCents, running, maxRunningPerPot: settings.maxRunningPerPot, emptyUntil, now, reserving });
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
 * reservation is ten minutes old) is looked up by its metadata and its start's
 * run id, and never created for; only a fresh job creates, after saving
 * `startedAt` and a new run id together. With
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
  let cycle: string;
  try {
    if (job.cycle === null) throw new Error("the job is reserved in no cycle");
    cycle = job.cycle;
    pot = potNamed(deps.settings, job.pot);
  } catch (error) {
    return keep(job, deps, now, `cannot start: ${describeError(error)}`);
  }
  if (job.startedAt !== null || job.reservedAt === null || ageMs(job.reservedAt, now) >= LOOK_MS) return lookForSession(job, pot, cycle, deps, now);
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
 * The earliest time, by the platform's clock, at which a session this job's
 * current reservation made can have been created: when it was reserved or its
 * start began, whichever is earlier (failing both, when it was admitted), less
 * the launcher's slack for the platform's clock. The look lists from here, and
 * the sweep never lets its look-back pass it while the job holds a session.
 */
function earliestSessionOf(job: JobState): number {
  const times = [job.reservedAt, job.startedAt].flatMap((at) => (at === null ? [] : [Date.parse(at)]));
  const since = times.length > 0 ? Math.min(...times) : Date.parse(job.history[0]?.at ?? job.updatedAt);
  return since - LOOKUP_CLOCK_SKEW_MS;
}

/** A session whose metadata names this shift job, as the platform lists it. */
interface NamedSession {
  readonly id: string;
  /** Its metadata's `run`: the start that made it. */
  readonly run: string | undefined;
}

/**
 * The sessions in the pot whose metadata names this shift job and that the
 * ledger has not settled, newest first. A settled session belongs to an
 * earlier attempt (a requeued job keeps its id) or was already stopped as an
 * extra: it is never looked at again. Archived sessions are listed too, so one
 * that spent is never left unsettled. Only sessions created since the job was
 * reserved or its start began, whichever is earlier (failing both, since it
 * was admitted), less the launcher's own slack for the platform's clock
 * (LOOKUP_CLOCK_SKEW_MS, ten minutes, which its createOrFind lists back by too),
 * can be this job's.
 */
async function findSessions(job: JobState, api: SandboxApi, deps: StepDeps): Promise<NamedSession[]> {
  const ledger = await readLedger(deps.ledgerFile);
  const settled = new Set(ledger.lines.flatMap((line) => (line.kind === "settle" && line.sessionId !== null ? [line.sessionId] : [])));
  const createdSince = new Date(earliestSessionOf(job)).toISOString();
  const matches: NamedSession[] = [];
  for await (const session of api.listSessions(createdSince)) {
    if (session.metadata.lane === SHIFT_LANE && session.metadata.job === job.id && !settled.has(session.id)) matches.push({ id: session.id, run: session.metadata.run });
  }
  return matches;
}

/**
 * The ledger's job name for a session stopped as an extra. Its settle must not
 * close the job's own reservation, which still covers the session the job
 * follows (a settle closes the open reserve of the job it names).
 */
const extraLedgerJob = (jobId: string): string => `${jobId}${EXTRA_SESSION_SUFFIX}`;

/** What stopping a session the shift does not follow found. */
interface Unfollowed {
  /** "archived", "stopped" or "not confirmed stopped (...)". */
  readonly stopped: string;
  /** The platform's list cost after the stop, 0 when it could not be read. */
  readonly listedCents: number;
  /** The session's own budget, when the platform's reply carries it. */
  readonly budgetCents: number | null;
}

/**
 * The session's own budget in cents, read as the launcher's collect --book
 * reads it (usdFromCents: whole cents in USD), or null when the platform
 * reports none, or one it cannot be read in: the caller then counts the
 * highest a brief may ask.
 */
function reportedBudgetCents(session: SessionTotals): number | null {
  const usd = usdFromCents(session.budget?.max_list_cost);
  return usd === null ? null : Math.round(usd * 100);
}

/** The launcher's stop (interrupted, a few status reads, archived), then the platform's figure; never throws for a figure it cannot read. */
async function stopUnfollowed(api: SandboxApi, sessionId: string, deps: StepDeps, log: (line: string) => void): Promise<Unfollowed> {
  const stop = await stopFollowedSession(api, sessionId, { finished: false, polls: STOP_POLLS_IN_A_TICK, ...(deps.sleep === undefined ? {} : { sleep: deps.sleep }), log });
  let listedCents = 0;
  let budgetCents: number | null = null;
  try {
    const session = await api.retrieveSession(sessionId);
    const usd = listCostUsd(session);
    listedCents = usd === null ? 0 : Math.round(usd * 100);
    budgetCents = reportedBudgetCents(session);
  } catch (error) {
    log(`session ${sessionId}'s figure could not be read (${describeError(error)}); the whole budget stands`);
  }
  const stopped = stop.archived ? "archived" : stop.errors.length === 0 ? "stopped" : `not confirmed stopped (${stop.errors.join("; ")})`;
  return { stopped, listedCents, budgetCents };
}

/**
 * Books a session stopped as an extra: one settle line per session id, whatever
 * job name an earlier line for it carries, as not known, under the extra name
 * of the job it names, so no job's own reservation is closed by it. Returns
 * what the ledger books for the session (an earlier line's figure, if any).
 */
async function bookExtra(
  deps: StepDeps,
  entry: { readonly pot: string; readonly cycle: string; readonly jobId: string; readonly sessionId: string; readonly costCents: number },
  now: Date,
): Promise<number> {
  const ledger = await readLedger(deps.ledgerFile);
  const booked = ledger.lines.find((line) => line.kind === "settle" && line.sessionId === entry.sessionId);
  if (booked?.kind === "settle") return booked.costCents;
  await appendLedger(deps.ledgerFile, {
    v: 2,
    kind: "settle",
    ts: iso(now),
    pot: entry.pot,
    cycle: entry.cycle,
    job: extraLedgerJob(entry.jobId),
    sessionId: entry.sessionId,
    costCents: entry.costCents,
    costKnown: false,
    model: AGENT_MODEL,
    requests: 0,
    inputTokens: 0,
    outputTokens: 0,
  });
  return entry.costCents;
}

/**
 * Sessions that name the job but are not the one its start made (an earlier
 * start's, showing up late, or any without this start's run id): each is
 * stopped (the launcher's stop: interrupted, a few status reads, archived) and
 * settled once (R26, by its session id) at the highest of its listed figure,
 * the job's whole budget and the session's own budget where the platform
 * reports one (as the sweep books), as not known. None is ever followed.
 * `followed` is the session the job follows, or null when none carries this
 * start's run id. Returns the history note.
 */
async function stopExtraSessions(
  job: JobState,
  pot: Pot,
  cycle: string,
  api: SandboxApi,
  followed: string | null,
  extras: readonly string[],
  deps: StepDeps,
  now: Date,
): Promise<string> {
  const log = (line: string): void => {
    deps.log(`job ${job.id}: ${line}`);
  };
  const said: string[] = [];
  for (const sessionId of extras) {
    log(`session ${sessionId} also names this job; stopping it and counting it at the whole budget`);
    const { stopped, listedCents, budgetCents } = await stopUnfollowed(api, sessionId, deps, log);
    // An earlier attempt's session may carry a larger budget than the job holds now (the brief admitted again with less).
    const most = Math.max(job.budgetCents, budgetCents ?? 0);
    const settledAt = await bookExtra(deps, { pot: pot.id, cycle, jobId: job.id, sessionId, costCents: Math.max(listedCents, most) }, now);
    said.push(`${sessionId} ${stopped} and counted at ${dollars(settledAt)}, not known`);
  }
  const following = followed === null ? "none carries this start's run id, so none is followed" : `following ${followed}`;
  return `${EXTRA_SESSIONS_NOTE}${following}; ${said.join("; ")}`;
}

/**
 * Looks for the session this job's start may have made (R25 b), by the
 * metadata every start puts on it: lane "shift", this job, and this start's run
 * id. Only that session is adopted. Every other unsettled session that names
 * the job (an earlier start's, showing up late) is stopped and settled, never
 * followed. A look that fails is not "none found": the job keeps its
 * reservation and looks again next tick. Only a look that succeeded and found
 * nothing gives the reservation back: at once, with no attempt spent, for a job
 * whose start never began (no session can carry its run id), and, for one whose
 * start began, once ten minutes have passed since `startedAt`, spending an
 * attempt. A session is adopted only with the job's reservation open.
 */
async function lookForSession(job: JobState, pot: Pot, cycle: string, deps: StepDeps, now: Date): Promise<JobState> {
  let found: string | null = null;
  let extraNote: string | null = null;
  try {
    const api = await deps.apiFor(pot);
    const named = await findSessions(job, api, deps);
    // Only the session that carries this start's run id is the job's; a job with no run id began no start.
    found = job.runId === null ? null : (named.find((session) => session.run === job.runId)?.id ?? null);
    const extras = named.filter((session) => session.id !== found).map((session) => session.id);
    // Every other session is stopped and booked before the job is saved: a crash in between leaves them settled,
    // so the next look finds only the one to follow.
    if (extras.length > 0) extraNote = await stopExtraSessions(job, pot, cycle, api, found, extras, deps, now);
    if (found !== null) await reserveAgainIfReleased(job, pot, cycle, found, deps, now);
  } catch (error) {
    return keep(job, deps, now, `could not look for this job's session in ${pot.id}, tried again next tick: ${why(error)}`);
  }
  const noted = (state: JobState): JobState => (extraNote === null ? state : { ...state, history: [...state.history, { at: iso(now), status: state.status, note: extraNote }] });
  if (found !== null) {
    deps.log(`job ${job.id}: adopted session ${found}, found by its metadata and run id in ${pot.id}`);
    const runDir = job.runDir ?? newRunDir(deps.settings, job, now);
    const adopted: JobState = { ...move(job, "building", `adopted session ${found}, found by its metadata and run id`, now), sessionId: found, startedAt: job.startedAt ?? iso(now), runDir };
    return save(deps, noted(adopted));
  }
  if (job.startedAt !== null && ageMs(job.startedAt, now) < LOOK_MS) {
    return extraNote === null ? keep(job, deps, now, LOOKING) : save(deps, { ...noted(job), reason: LOOKING, updatedAt: iso(now) });
  }
  if (job.startedAt === null) return giveBack(noted(job), deps, now, "reserved over ten minutes ago and no start began", false);
  return giveBack(noted(job), deps, now, "no session carrying this start's run id turned up within ten minutes of the start", true);
}

/**
 * A tick that died between a give-back's release line and the job's save
 * leaves the job reserved on disk, still holding its start's run id, with no
 * reservation open in the ledger. Before such a job adopts a session, its
 * whole budget is reserved again in its own pot and cycle (a reserve
 * supersedes any other the job holds, R19), so the session never runs
 * uncounted against the pot or the day; collect's settle closes it.
 */
async function reserveAgainIfReleased(job: JobState, pot: Pot, cycle: string, sessionId: string, deps: StepDeps, now: Date): Promise<void> {
  const open = openReserveOf(await readLedger(deps.ledgerFile), job.id);
  if (open !== null && open.pot === pot.id && open.cycle === cycle) return;
  await appendLedger(deps.ledgerFile, { v: 2, kind: "reserve", ts: iso(now), pot: pot.id, cycle, job: job.id, amountCents: job.budgetCents });
  deps.log(`job ${job.id}: no reservation was open for it in ${pot.id}, so ${dollars(job.budgetCents)} is reserved again before session ${sessionId} is adopted`);
}

interface Prepared {
  readonly api: SandboxApi;
  readonly task: Task;
  readonly baseSha: string;
  readonly verifyScript: string;
  readonly state: SandboxState;
  readonly files: RunFiles;
}

/** Everything that can fail before a create, the uploads included, so a failure here leaves nothing to look for. */
async function prepare(job: JobState, pot: Pot, deps: StepDeps): Promise<Prepared> {
  const api = await deps.apiFor(pot);
  const task = await readBrief(deps.queueDir, job.id);
  const facts = await deps.masterFacts();
  const stateFile = path.join(deps.settings.workRoot, "state", `${pot.id}.json`);
  const state = await ensureSandbox(api, stateFile, sandboxSystemPrompt(facts.projectRules), (line) => {
    deps.log(line);
  });
  const files = await uploadRunFiles(api, { task, baseSha: facts.baseSha, branch: branchOf(job) }, facts.verifyScript);
  return { api, task, baseSha: facts.baseSha, verifyScript: facts.verifyScript, state, files };
}

const branchOf = (job: JobState): string => `credit/${job.id}`;

async function startFresh(job: JobState, pot: Pot, deps: StepDeps, now: Date): Promise<JobState> {
  let prepared: Prepared;
  try {
    prepared = await prepare(job, pot, deps);
  } catch (error) {
    if (isCreditGone(error)) return creditGone(job, pot, deps, now);
    return keep(job, deps, now, `could not prepare the start, tried again next tick: ${why(error)}`);
  }
  const { api, task, baseSha, verifyScript, state, files } = prepared;
  if (deps.stillHoldsLock !== undefined && !(await deps.stillHoldsLock())) {
    // Another tick has the lock: it may already have moved this job on. Nothing is saved and nothing is created.
    deps.log(`job ${job.id}: this tick no longer holds the lock, so no session is created`);
    return job;
  }
  const runDir = newRunDir(deps.settings, job, now);
  // This start's own id, in the session's metadata: a later look adopts only the session that carries it.
  const runId = randomUUID();
  // From this save on a session may exist: every later tick looks for it, by its run id, before it creates.
  const starting = await save(deps, { ...job, startedAt: iso(now), runId, runDir, baseSha, reason: null, updatedAt: iso(now) });
  // And this tick's sweep leaves it alone, whatever happens to the job's later save.
  deps.madeThisTick?.runIds.add(runId);
  // startSession writes the run folder and kickoff.md before it sends the create. The create is marked as it
  // goes out, so a failure before it (sent: false) is this machine's own, and nothing can have been made.
  const create = { sent: false };
  const marked = new Proxy(api, {
    get(target, property, receiver): unknown {
      if (property !== "createSession") return Reflect.get(target, property, receiver);
      return (params: Parameters<SandboxApi["createSession"]>[0]) => {
        create.sent = true;
        return target.createSession(params);
      };
    },
  });
  let sessionId: string;
  try {
    ({ sessionId } = await startSession({
      api: marked,
      state,
      facts: { task, baseSha, branch: branchOf(job) },
      budgetUsd: job.budgetCents / 100,
      runDir,
      verifyScript,
      files,
      title: `shift: ${task.title}`.slice(0, 200),
      metadata: { lane: SHIFT_LANE, job: job.id, task: job.id },
      runId,
      log: (line) => {
        deps.log(line);
      },
      // An unclear create is looked for on the next tick (R25 b), never waited on here.
      lookUpAfterUnclearCreate: false,
    }));
  } catch (error) {
    // Nothing went out: the reservation is given back at once with this machine's own reason, spending an attempt
    // as a refused create does, so a fault that stays (a full disk, a file where the run folder goes) fails the job.
    if (!create.sent) return giveBack(starting, deps, now, `the start failed on this machine before any create was sent: ${describeError(error)}`, true);
    // Once the create has gone out, whatever failed, the session may exist: createFailed decides.
    return createFailed(starting, pot, deps, now, error);
  }
  deps.madeThisTick?.sessionIds.add(sessionId);
  // Saved before anything else; if this save fails, the next tick finds the session by its metadata.
  const building = await save(deps, { ...move(starting, "building", `session ${sessionId} started in ${pot.id}`, now), sessionId });
  deps.log(`job ${job.id}: session ${sessionId} started in ${pot.id}`);
  return building;
}

/**
 * A create that failed. It is unclear exactly when the launcher's
 * isAmbiguousFailure says so: anything but a 4xx other than 408 (a broken or
 * timed-out connection, a 408 or 5xx, a 2xx whose body broke or held no
 * session id) may have made the session, so the job stays reserved with its
 * start time and run id, and the next tick looks for that session. A refusal
 * (a 4xx other than 408) made nothing: a spent credit gives the reservation
 * back and marks the pot empty, spending no attempt; any other refusal gives
 * it back at once and spends one.
 */
async function createFailed(starting: JobState, pot: Pot, deps: StepDeps, now: Date, error: unknown): Promise<JobState> {
  if (isAmbiguousFailure(error)) return keep(starting, deps, now, `the session create may or may not have reached the platform: ${why(error)}`);
  if (isCreditGone(error)) return creditGone(starting, pot, deps, now);
  return giveBack(starting, deps, now, `the platform refused the session: ${describeError(error)}`, true);
}

/**
 * The reservation is given back first (release line, then the job, attempts
 * unchanged), then the pot is marked empty. A mark that cannot be written then
 * costs the job nothing: it throws, so the tick names it, and the job waits.
 */
async function creditGone(job: JobState, pot: Pot, deps: StepDeps, now: Date): Promise<JobState> {
  const freed = await giveBack(job, deps, now, `the credit in ${pot.id} is gone`, false);
  try {
    await markPotEmpty(deps, pot, now);
  } catch (error) {
    throw new Error(`the credit in ${pot.id} is gone and the job is back to waiting, but the pot could not be marked empty: ${describeError(error)}`, { cause: error });
  }
  return freed;
}

interface Run { readonly pot: Pot; readonly cycle: string; readonly sessionId: string; readonly runDir: string }

function runOf(job: JobState, settings: ShiftSettings): Run {
  const { cycle, sessionId, runDir } = job;
  if (cycle === null || sessionId === null || runDir === null) throw new Error("the job's state has no cycle, session id or run folder");
  return { pot: potNamed(settings, job.pot), cycle, sessionId, runDir };
}

/**
 * Building: looks at the session once. At its time limit the session gets one
 * interrupt (one a tick, until one is sent); ten minutes later it is collected
 * as timed out whether or not it stopped. Both are decided from the job's own
 * times, so a history that cannot be read never holds them up: the reason
 * records why it could not be read. From the interrupt on no ask is answered,
 * as the launcher stops answering at its own deadline: a denial would wake the
 * interrupted agent. Any other failure leaves the job and its session where
 * they are.
 */
export async function followStep(job: JobState, deps: StepDeps): Promise<JobState> {
  if (job.status !== "building") return job;
  const now = deps.now();
  try {
    const run = runOf(job, deps.settings);
    const api = await deps.apiFor(run.pot);
    let follow: FollowResult | null = null;
    let unread: string | null = null;
    try {
      follow = await followOnce(api, run.sessionId, run.runDir, job.deniedAsks, { answering: job.interruptedAt === null });
    } catch (error) {
      unread = `following session ${run.sessionId} failed, tried again next tick: ${why(error)}`;
      deps.log(`job ${job.id}: ${unread}`);
    }
    let next: JobState = follow === null ? { ...job, reason: unread } : { ...job, doing: follow.doing, deniedAsks: union(job.deniedAsks, follow.newlyDenied), reason: null };
    if (follow?.finished === true) {
      next = move(next, "collected", `session stopped (${follow.stopReason ?? "unknown"})`, now);
    } else if (job.interruptedAt !== null) {
      if (ageMs(job.interruptedAt, now) >= GRACE_MS) {
        const note = follow === null ? "its history could not be read ten minutes after the interrupt; collected as timed out" : "still going ten minutes after the interrupt; collected as timed out";
        next = move(next, "collected", note, now);
      }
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
  usage: Usage,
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
    ...usage,
  });
  return cost;
}

/** What a settle line records of a session's use. */
interface Usage {
  readonly requests: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
}

const usageOf = (result: RunTotals): Usage => ({
  requests: result.requests,
  inputTokens: result.inputTokens + result.cacheReadTokens + result.cacheCreationTokens,
  outputTokens: result.outputTokens,
});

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

/** `touchedSensitive`: the sensitive path the patches change, when that alone made the job sensitive. */
function verdictOf(
  job: JobState,
  defectGone: boolean,
  review: Review,
  touchedSensitive: string | undefined,
): { readonly status: "ready" | "held" | "thrown-out"; readonly note: string } {
  if (defectGone) return { status: "thrown-out", note: DEFECT_GONE };
  if (review.verdict === "rejected") return { status: "thrown-out", note: review.reasons.join("; ") };
  if (touchedSensitive !== undefined) return { status: "held", note: `its patches touch a sensitive area (${touchedSensitive}), so a person looks first` };
  if (job.sensitive) return { status: "held", note: "it touches a sensitive area, so a person looks first" };
  return { status: "ready", note: "ready for review" };
}

/** The paths of the review's changed-file list (`A`, `M`, `D` or `R`, a space, the path). */
const changedPaths = (review: Review): string[] => review.changed.map((entry) => entry.replace(/^[AMDR] /u, ""));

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
 * history rebuilt answering no ask, the platform's totals read and the settle
 * line written at once (once per session; a retried collect uses the ledger's
 * figure), then the agent's files fetched, the review, result.json and
 * review.md, and the job's verdict. The settle comes before any download and
 * before the review, which fetches the base from the repository: a download
 * that stalls or fails, a tick that dies during one, or a review that cannot
 * run yet never holds up the booking. When the totals cannot be read nothing
 * is settled: the job stays collected, its reservation (the whole budget)
 * stays open, and the next tick collects again. The session is stopped even
 * when its history cannot be read; a history that
 * still cannot be read ten minutes after the interrupt, for any reason but an
 * outside failure (R6), is booked at the whole budget and thrown out.
 * Patches that change a path in a sensitive area raise the job to sensitive
 * (held), never the other way.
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
    let seen: FollowResult | null = null;
    try {
      seen = await followOnce(api, run.sessionId, run.runDir, job.deniedAsks, { answering: false });
    } catch (error) {
      log(`session ${run.sessionId}'s history could not be read before it was stopped: ${why(error)}`);
    }
    const stop = await stopFollowedSession(api, run.sessionId, { finished: seen?.finished ?? false, polls: STOP_POLLS_IN_A_TICK, ...(deps.sleep === undefined ? {} : { sleep: deps.sleep }), log });
    let follow: FollowResult;
    try {
      follow = await followOnce(api, run.sessionId, run.runDir, job.deniedAsks, { answering: false });
    } catch (error) {
      const pastGrace = job.interruptedAt !== null && ageMs(job.interruptedAt, now) >= GRACE_MS;
      if (isOutsideFailure(error) || !pastGrace) throw error;
      return await historyUnreadable(job, run, api, deps, now, error);
    }
    // Booked from the totals alone, before finishSession lists or downloads any output.
    const booked: { cost: ReturnType<typeof costOf> | null } = { cost: null };
    const bookTotals = async (totals: RunTotals): Promise<void> => {
      booked.cost = await settleOnce(job, run, usageOf(totals), costOf(job, totals, follow.finished), deps, now);
    };
    const result = await finishSession(
      api,
      run.sessionId,
      run.runDir,
      { ...follow, errors: [...follow.errors, ...stop.errors] },
      job.interruptedAt !== null,
      deps.sleep,
      stop,
      undefined,
      bookTotals,
    );
    const cost = booked.cost;
    if (cost === null) throw new Error(`session ${run.sessionId}'s totals were never booked`);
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

    // Raised, never lowered: a job already sensitive keeps its own note.
    const touchedSensitive = job.sensitive ? undefined : sensitivePath(changedPaths(review));
    const sensitive = job.sensitive || touchedSensitive !== undefined;
    const verdict = verdictOf(job, defectGone, review, touchedSensitive);
    deps.log(`job ${job.id}: ${verdict.status} (${verdict.note}); ${dollars(cost.costCents)}${cost.costKnown ? "" : ", counted at the budget"}`);
    return await save(deps, move({ ...job, sensitive, costCents: cost.costCents, doing: follow.doing ?? job.doing }, verdict.status, verdict.note, now));
  } catch (error) {
    return keep(job, deps, now, `collecting session ${job.sessionId ?? "(none)"} failed, tried again next tick: ${why(error)}`);
  }
}

/**
 * A session whose history still cannot be read ten minutes after its
 * interrupt, and which collect has stopped: booked once (R26) at its listed
 * figure or the whole budget, whichever is higher, as not known, and thrown
 * out, since nothing it returned can be checked against its history.
 */
async function historyUnreadable(job: JobState, run: Run, api: SandboxApi, deps: StepDeps, now: Date, error: unknown): Promise<JobState> {
  let listedUsd: number | null = null;
  try {
    listedUsd = listCostUsd(await api.retrieveSession(run.sessionId));
  } catch (readError) {
    deps.log(`job ${job.id}: session ${run.sessionId}'s figure could not be read (${describeError(readError)}); the whole budget stands`);
  }
  const booked = bookedCost(false, listedUsd, job.budgetCents / 100);
  const cost = await settleOnce(job, run, { requests: 0, inputTokens: 0, outputTokens: 0 }, { costCents: Math.round(booked.costUsd * 100), costKnown: false }, deps, now);
  const note = `the session's history could not be read ten minutes after its interrupt (${describeError(error)}); it was stopped and counted at ${dollars(cost.costCents)}, the whole budget or more`;
  deps.log(`job ${job.id}: thrown-out (${note})`);
  return save(deps, move({ ...job, costCents: cost.costCents }, "thrown-out", note, now));
}

/**
 * How far before the last sweep that succeeded in a pot the next one lists: a
 * day, many times the platform's listing lag. The ten-minute release in a
 * start's look is a bet that a session shows in the list within ten minutes;
 * this sweep is the backstop when the bet loses.
 */
export const SWEEP_LOOK_BACK_MS = 24 * 60 * MINUTE_MS;
/** `<workRoot>/sweep.json`: pot id -> when a sweep last listed and settled everything in it. */
export const SWEEP_FILE = "sweep.json";
const sweepFileSchema = z.record(z.string(), z.iso.datetime());

/** When each pot was last swept in full. A file that cannot be read counts as none, so the next sweep reaches back further. */
async function readLastSwept(workRoot: string, log: (line: string) => void): Promise<Map<string, string>> {
  try {
    return new Map(Object.entries(sweepFileSchema.parse(JSON.parse(await readFile(path.join(workRoot, SWEEP_FILE), "utf8")))));
  } catch (error) {
    if (!isMissing(error)) log(`${SWEEP_FILE} cannot be read (${describeError(error)}); this sweep reaches back from the oldest job in the queue`);
    return new Map();
  }
}

export interface SweepInput {
  readonly jobs: readonly JobState[];
  /** The job folders whose state could not be read this tick (a folder's name is its job's id). */
  readonly unreadable: readonly string[];
  /** The pots to sweep: every pot whose key file is there. */
  readonly pots: readonly Pot[];
  /** What this tick's starts sent creates for (StepDeps.madeThisTick): left alone. */
  readonly madeThisTick?: MadeThisTick;
}

/** A session the sweep stopped and booked. */
export interface SweptSession {
  readonly sessionId: string;
  readonly pot: string;
  /** The job its metadata names. */
  readonly job: string;
  readonly costCents: number;
}

/**
 * The tick's sweep: in each pot, every unsettled session of lane "shift" that
 * no job holds is stopped and booked, so a session listed too late for its
 * start's look (or made by a job since gone) never runs unbooked.
 *
 * - Held, and left alone: a session a job has as its session id, or one that
 *   carries the run id of its job's current start (that start's look adopts
 *   it, even in a tick where the look failed), or one a start in this tick
 *   sent a create for (madeThisTick), though the job's save after it failed.
 *   A session naming a job whose folder could not be read this tick is left
 *   alone too: who holds it is not known. Another lane's sessions are never
 *   touched, so a pot's key must serve one shift work root only.
 * - Unsettled: no settle line has its session id, whatever job it names.
 * - Each is stopped (the launcher's stop) and booked as an extra (one line per
 *   session id, its job's extra name, not known) in the pot's current cycle,
 *   at the larger of its listed figure and the most it could have spent: its
 *   job's budget, or, where the job is not in the queue, the session's own
 *   budget if the platform reports it, else the highest budget a brief may ask.
 * - The lock is asked before each stop; a tick that has lost it stops nothing more.
 * - It lists sessions created since a day before the pot's last full sweep
 *   (sweep.json), or, before the first, a day before the oldest job in the
 *   queue: a shift that was off for longer reaches back to where it left off.
 * - It never lets that look-back pass a session it left alone unsettled, so a
 *   session held a day or more and then given up (its job folder removed or
 *   mended) is still listed and booked. The time a pot is recorded at is
 *   then earlier than now: a day after the earliest such a session can have
 *   been made, which for a job's own session is its earliestSessionOf, and
 *   for one naming an unreadable job folder is where this sweep listed from.
 *   A session made in this tick needs no such care: every later look-back
 *   reaches it.
 * - A pot whose sweep fails (no client, a listing or a booking that throws) is
 *   logged and tried again next tick; nothing is released and the tick goes on.
 */
export async function sweepUnheldSessions(input: SweepInput, deps: StepDeps): Promise<SweptSession[]> {
  const now = deps.now();
  const log = (line: string): void => {
    deps.log(`sweep: ${line}`);
  };
  const byId = new Map(input.jobs.map((job) => [job.id, job]));
  const holderOf = new Map(input.jobs.flatMap((job) => (job.sessionId === null ? [] : [[job.sessionId, job] as const])));
  const made = input.madeThisTick;
  const unreadable = new Set(input.unreadable);
  const lastSwept = await readLastSwept(deps.settings.workRoot, log);
  const oldestJob = Math.min(now.getTime(), ...input.jobs.map((job) => Date.parse(job.history[0]?.at ?? job.updatedAt)));
  const swept: SweptSession[] = [];
  const done = new Map(lastSwept);
  for (const pot of input.pots) {
    const last = lastSwept.get(pot.id);
    const listedFrom = Math.min(now.getTime(), last === undefined ? oldestJob : Date.parse(last)) - SWEEP_LOOK_BACK_MS;
    const createdSince = new Date(listedFrom).toISOString();
    try {
      const api = await deps.apiFor(pot);
      const ledger = await readLedger(deps.ledgerFile);
      const settled = new Set(ledger.lines.flatMap((line) => (line.kind === "settle" && line.sessionId !== null ? [line.sessionId] : [])));
      const unheld: { readonly id: string; readonly jobId: string }[] = [];
      /** The earliest a session this sweep passed by unsettled can have been made: the next sweep lists from no later. */
      let keepFrom = Number.POSITIVE_INFINITY;
      for await (const session of api.listSessions(createdSince)) {
        if (session.metadata.lane !== SHIFT_LANE || settled.has(session.id)) continue;
        const { run } = session.metadata;
        if (made !== undefined && (made.sessionIds.has(session.id) || (run !== undefined && made.runIds.has(run)))) continue;
        const holder = holderOf.get(session.id);
        if (holder !== undefined) {
          keepFrom = Math.min(keepFrom, earliestSessionOf(holder));
          continue;
        }
        const named = session.metadata.job;
        const jobId = named === undefined || named === "" ? "unnamed-job" : named;
        const job = byId.get(jobId);
        if (job !== undefined && job.runId !== null && run === job.runId) {
          keepFrom = Math.min(keepFrom, earliestSessionOf(job));
          continue;
        }
        if (unreadable.has(jobId)) {
          log(`session ${session.id} in ${pot.id} names job ${jobId}, whose state cannot be read; left alone`);
          // Who holds it is not known, nor when it was made: the look-back stays where this sweep listed from.
          keepFrom = Math.min(keepFrom, listedFrom);
          continue;
        }
        unheld.push({ id: session.id, jobId });
      }
      for (const { id, jobId } of unheld) {
        if (deps.stillHoldsLock !== undefined && !(await deps.stillHoldsLock())) {
          log("this tick no longer holds the lock, so it stops nothing more");
          return swept;
        }
        const job = byId.get(jobId);
        log(`session ${id} in ${pot.id} names job ${jobId}, ${job === undefined ? "which is not in the queue" : "which does not hold it"}; stopping it and counting it at the most it could have spent`);
        const { stopped, listedCents, budgetCents } = await stopUnfollowed(api, id, deps, log);
        const most = job === undefined ? (budgetCents ?? MAX_BUDGET_USD * 100) : Math.max(job.budgetCents, budgetCents ?? 0);
        const costCents = await bookExtra(deps, { pot: pot.id, cycle: currentCycle(pot, now).start, jobId, sessionId: id, costCents: Math.max(listedCents, most) }, now);
        log(`session ${id} ${stopped} and counted at ${dollars(costCents)}, not known`);
        swept.push({ sessionId: id, pot: pot.id, job: jobId, costCents });
      }
      // The next sweep lists from a day before this: now, or early enough to list again what this one passed by.
      done.set(pot.id, iso(new Date(Math.min(now.getTime(), keepFrom + SWEEP_LOOK_BACK_MS))));
    } catch (error) {
      log(`could not sweep ${pot.id} for sessions no job holds; nothing was released, and the next tick tries again: ${why(error)}`);
    }
  }
  if (done.size === lastSwept.size && [...done].every(([pot, at]) => lastSwept.get(pot) === at)) return swept;
  try {
    await replaceFileSynced(path.join(deps.settings.workRoot, SWEEP_FILE), `${JSON.stringify(Object.fromEntries(done), null, 2)}\n`);
  } catch (error) {
    log(`${SWEEP_FILE} could not be written (${describeError(error)}); the next sweep reaches back further`);
  }
  return swept;
}
