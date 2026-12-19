import { appendFileSync, mkdirSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { keyFileExposure, keyFolderProblem, readKey } from "../keys.js";
import { sdkSandboxApi, type SandboxApi } from "../sandbox/api.js";
import { describeError, parseTask } from "../task.js";
import { buildBoard, readBoard, type Board } from "./board.js";
import { CONTROL_BRIEF, pause, readPause, resume } from "./controls.js";
import { admitBrief, readJobs } from "./jobs.js";
import { readLedger } from "./ledger.js";
import { machinePathReason, publishDepsFor } from "./publish.js";
import { dollars, localDay } from "./measures.js";
import { loadSettings, type Pot, type ShiftSettings } from "./settings.js";
import { masterFactsFor, readEmptyUntil } from "./steps.js";
import { keyFilesOf, ledgerAlarm, pauseAlarm, tick, unreadableJobAlarm } from "./tick.js";
import { withTickLock } from "./tick-lock.js";
import { runFramesTrial } from "./trials/frames-trial.js";

/** The environment variable that may name the settings file: a path, never a secret. */
export const SETTINGS_ENV = "NIGHT_SHIFT_SETTINGS";

const COMMANDS = ["tick", "status", "add", "trial-frames", "pause", "resume"] as const;
type Command = (typeof COMMANDS)[number];

const USAGE = `shift: the night shift's conveyor. Every command reads the private settings file,
named by --settings <file> or the NIGHT_SHIFT_SETTINGS environment variable (a path, never a secret).

From the repo root:
  pnpm --filter @omnitwin/credit-runner shift tick
      one pass under the lock: pull requests, collect, the control's judgement, publish, follow, start, the sweep, reserve; writes board.json
  pnpm --filter @omnitwin/credit-runner shift status
      the board in words, from the work root's files; calls no API and nothing on the network
  pnpm --filter @omnitwin/credit-runner shift add <brief.md>
      admits a brief into the queue, or prints why it is refused
  pnpm --filter @omnitwin/credit-runner shift trial-frames --pot <id>
      the one-off frames trial: real spend in a confirmed pot, for a person at the keyboard
  pnpm --filter @omnitwin/credit-runner shift pause <reason>
      stops new work: nothing more is reserved or started; what is already under way carries on
  pnpm --filter @omnitwin/credit-runner shift resume
      lifts the pause
`;

export interface ShiftCliDeps {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly out: (line: string) => void;
  readonly now: () => Date;
  /** Builds a pot's client from its key file at the moment of use. status and add never call it. */
  readonly apiFor: (settings: ShiftSettings, pot: Pot) => Promise<SandboxApi>;
  /** Test seam: the wait for a running tick (default: real time). */
  readonly sleep?: (ms: number) => Promise<void>;
}

const isCommand = (value: string | undefined): value is Command => COMMANDS.some((command) => command === value);

/**
 * A path from the command line, read from the folder pnpm was run in: pnpm
 * runs the script in the package's folder and names the caller's in INIT_CWD.
 */
function fromCaller(deps: ShiftCliDeps, file: string): string {
  const base = deps.env.INIT_CWD;
  return path.resolve(base === undefined || base === "" ? process.cwd() : base, file);
}
const ledgerFileOf = (settings: ShiftSettings): string => path.join(settings.workRoot, "ledger.jsonl");
const queueDirOf = (settings: ShiftSettings): string => path.join(settings.workRoot, "queue");

/**
 * The shift's client: a minute per call and one retry, so no call can hold a
 * tick near its lock's ten-minute stale age (the SDK's own defaults are ten
 * minutes and two retries). A session create keeps its own single attempt.
 */
export const SHIFT_CLIENT_LIMITS = { timeout: 60_000, maxRetries: 1 } as const;

/**
 * The shift's client for one key: the launcher's sdkSandboxApi with the shift's
 * limits. Every request goes through the launcher's key guard, which forwards
 * only the header names the SDK itself builds and the key's own value, and
 * refuses an identity header (Authorization, another X-Api-Key, a cookie)
 * whatever the process environment's ANTHROPIC_CUSTOM_HEADERS says.
 * `fetchImpl` and `env` are test seams, as in sdkSandboxApi.
 */
export function shiftClient(key: string, fetchImpl?: Parameters<typeof sdkSandboxApi>[1], env?: NodeJS.ProcessEnv): SandboxApi {
  return sdkSandboxApi(key, fetchImpl, env, SHIFT_CLIENT_LIMITS);
}

const codeOf = (error: unknown): string | null => (error instanceof Error && "code" in error && typeof error.code === "string" ? error.code : null);

/**
 * The real apiFor: the pot's key file read now, trimmed and shape-checked,
 * straight into the SDK client. Never cached, never put in an environment
 * variable; an error names the file's name only, never its folder or content.
 * It refuses first a key folder inside the repository or any other git work
 * tree (keys.ts's keyFolderProblem, the launcher's own rule) and then a key
 * file others can read.
 */
export async function keyFileApi(settings: ShiftSettings, pot: Pot): Promise<SandboxApi> {
  const cannot = (why: string): Error => new Error(`the key file ${pot.keyFile} for pot ${pot.id} cannot be used (${why})`);
  const folderProblem = await keyFolderProblem(settings.keyDir);
  if (folderProblem === "repository") throw cannot("its key folder is inside the repository; keep the folder outside it");
  if (folderProblem === "work-tree") throw cannot("its key folder is inside a git work tree (a .git in it or a folder above it); keep the folder outside every repository");
  const file = path.join(settings.keyDir, pot.keyFile);
  try {
    await stat(file);
  } catch (error) {
    throw cannot(codeOf(error) ?? "it cannot be found");
  }
  let exposure: string[];
  try {
    exposure = await keyFileExposure(file);
  } catch {
    throw cannot("its permissions could not be read");
  }
  if (exposure.length > 0) throw cannot(`it is not private: ${exposure.join("; ")}`);
  let key: string;
  try {
    key = await readKey(file);
  } catch (error) {
    throw cannot(codeOf(error) ?? "it does not hold an Anthropic API key");
  }
  return shiftClient(key);
}

/** Appends one stamped line to `<workRoot>/logs/shift-<local day>.log`. Never throws: a log that cannot be written is lost, not fatal. */
function appendDayLog(settings: ShiftSettings, now: Date, stamped: string): void {
  try {
    const folder = path.join(settings.workRoot, "logs");
    mkdirSync(folder, { recursive: true });
    appendFileSync(path.join(folder, `shift-${localDay(now)}.log`), `${stamped}\n`, "utf8");
  } catch {
    // nowhere left to say it
  }
}

/** The tick's log: printed, and appended to the day's log so an unattended night leaves a trail. Never throws. */
function tickLog(settings: ShiftSettings, deps: ShiftCliDeps): (line: string) => void {
  return (line) => {
    const now = deps.now();
    const stamped = `${now.toISOString()} ${line}`;
    try {
      deps.out(stamped);
    } catch {
      // the day's log below still has it
    }
    appendDayLog(settings, now, stamped);
  };
}

async function runTickCommand(settings: ShiftSettings, deps: ShiftCliDeps): Promise<number> {
  const log = tickLog(settings, deps);
  const report = await tick({
    settings,
    ledgerFile: ledgerFileOf(settings),
    queueDir: queueDirOf(settings),
    apiFor: (pot) => deps.apiFor(settings, pot),
    masterFacts: masterFactsFor(settings, log),
    now: deps.now,
    log,
    publish: publishDepsFor(settings, log, deps.now),
    controlBrief: CONTROL_BRIEF,
  });
  if (report.busy) {
    // Printed only: a busy tick touches nothing under the work root.
    deps.out("Another tick holds the lock; this one did nothing.");
    return 0;
  }
  log(`tick done: moved ${String(report.moved)}, started ${String(report.started)}`);
  return 0;
}

function describeBoard(board: Board, last: Board | null, lastProblem: string | null): string[] {
  const yes = (value: boolean): string => (value ? "yes" : "no");
  const lines = [`Night shift at ${board.writtenAt}. This reads the work root's files; it calls no API and nothing on the network.`];
  if (lastProblem !== null) lines.push(`The last board.json cannot be read: ${lastProblem}`);
  else if (last === null) lines.push("No tick has written board.json yet.");
  else {
    const beat = last.heartbeat;
    lines.push(`Last tick: ${last.writtenAt} (work ${yes(beat.hadWork)}, credit ${yes(beat.hadCredit)}, room ${yes(beat.hadRoom)}; a start due since ${beat.lastStartAt ?? "never"})`);
  }
  if (board.paused !== null) lines.push(`Paused since ${board.paused.at}: ${board.paused.reason}`);
  const { today, month } = board;
  lines.push(`Today ${today.date}: ${dollars(today.spentCents)} committed of ${dollars(today.capCents)}; ${String(today.landed)} landed, ${String(today.thrownOut)} thrown out`);
  lines.push(`This cycle: ${dollars(month.spentCents)} committed of ${dollars(month.grantCents)} granted, across the usable pots`);
  lines.push("Pots:");
  for (const pot of board.pots) {
    lines.push(`  ${pot.label} (${pot.id}): ${pot.state}, ${dollars(pot.leftCents)} of ${dollars(pot.grantCents)} left, cycle ends ${pot.cycleEnds}${pot.note === null ? "" : ` (${pot.note})`}`);
  }
  lines.push(`In hand: ${String(board.inHand.length)}`);
  for (const job of board.inHand) {
    lines.push(`  ${job.title}: ${job.stage}${job.doing === null ? "" : `, ${job.doing}`}${job.costCents === null ? "" : `, ${dollars(job.costCents)}`}`);
  }
  lines.push(`Waiting: ${String(board.waiting.count)}${board.waiting.next.length === 0 ? "" : `. Next: ${board.waiting.next.join("; ")}`}`);
  lines.push(board.needsYou.length === 0 ? "Needs you: nothing" : "Needs you:");
  for (const entry of board.needsYou) lines.push(`  [${entry.kind}] ${entry.title}: ${entry.detail}`);
  if (board.record.length > 0) lines.push("Record, newest first:");
  for (const entry of board.record.slice(0, 15)) {
    const pr = entry.pr === null ? "" : ` #${String(entry.pr)}${entry.prState === null ? "" : ` (${entry.prState})`}`;
    const reason = entry.reason === null ? "" : `: ${entry.reason}`;
    const cost = entry.costCents === null ? "" : `, ${dollars(entry.costCents)}`;
    lines.push(`  ${entry.at} ${entry.kind}${pr} ${entry.title}${reason}${cost}`);
  }
  return lines;
}

/** The board as the files stand now, in words. Reads only: no API client, no gh, no git, no write. */
async function runStatus(settings: ShiftSettings, deps: ShiftCliDeps): Promise<number> {
  const read = await readJobs(queueDirOf(settings));
  const ledger = await readLedger(ledgerFileOf(settings));
  const notes: string[] = [];
  const emptyUntil = await readEmptyUntil(settings.workRoot, (line) => {
    notes.push(line);
  });
  const paused = await readPause(settings.workRoot);
  const pausedAlarm = pauseAlarm(paused);
  const alarms = [...(pausedAlarm === null ? [] : [pausedAlarm]), ...(ledger.badLines > 0 ? [ledgerAlarm(ledger.badLines, ledgerFileOf(settings))] : []), ...read.unreadable.map(unreadableJobAlarm)];
  const board = buildBoard({ settings, jobs: read.jobs, unreadable: read.unreadable.map((entry) => entry.folder), ledger, paused, emptyUntil, now: deps.now(), alarms, keyFiles: await keyFilesOf(settings) });
  let last: Board | null = null;
  let lastProblem: string | null = null;
  try {
    last = await readBoard(settings.workRoot);
  } catch (error) {
    lastProblem = describeError(error);
  }
  for (const line of [...describeBoard(board, last, lastProblem), ...notes]) deps.out(line);
  return 0;
}

/** How long resume waits for a running tick: a few short waits, then it refuses. */
const LOCK_ATTEMPTS = 5;
const LOCK_WAIT_MS = 1000;

/**
 * Runs resume under the tick lock, so it cannot undo the pause a running tick is
 * making for a failed control. A tick that holds the lock for longer than a few
 * seconds makes the command refuse, changing nothing. (Pause does not wait: a
 * person's pause racing a tick ends paused either way.)
 */
async function underTickLock(settings: ShiftSettings, deps: ShiftCliDeps, change: () => Promise<number>): Promise<number> {
  const sleep = deps.sleep ?? ((ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms)));
  for (let attempt = 1; ; attempt += 1) {
    const result = await withTickLock(settings.workRoot, deps.now, change);
    if (result !== "busy") return result;
    if (attempt >= LOCK_ATTEMPTS) {
      deps.out("Nothing was changed: a tick is running; try again in a minute.");
      return 1;
    }
    await sleep(LOCK_WAIT_MS);
  }
}

/** The pause switch, as a person uses it: the reason is the rest of the command line, so quotes are optional. */
async function runPause(settings: ShiftSettings, words: readonly string[], deps: ShiftCliDeps): Promise<number> {
  const reason = words.join(" ").trim();
  if (reason === "") {
    deps.out("pause needs a reason: shift pause <reason>");
    return 1;
  }
  await pause(settings.workRoot, reason, deps.now());
  deps.out(`Paused: ${reason}. Nothing more is reserved or started; what is already under way carries on. shift resume lifts it.`);
  return 0;
}

async function runResume(settings: ShiftSettings, deps: ShiftCliDeps): Promise<number> {
  const before = await readPause(settings.workRoot);
  await resume(settings.workRoot);
  deps.out(before === null ? "The shift was not paused." : `Resumed. It had been paused since ${before.at}: ${before.reason}`);
  return 0;
}

/**
 * Why a brief may not go into a public pull request (a path on this machine in
 * its title, source or own text), or null. A brief that cannot be read or parsed is left to
 * admitBrief, which says why. Delivery holds such a job too, should one reach it.
 */
async function machinePathsOfBrief(file: string): Promise<string | null> {
  try {
    return machinePathReason(parseTask(await readFile(file, "utf8"), file));
  } catch {
    return null;
  }
}

async function runAdd(settings: ShiftSettings, briefFile: string | undefined, deps: ShiftCliDeps): Promise<number> {
  if (briefFile === undefined) {
    deps.out("add needs a brief: shift add <brief.md>");
    return 1;
  }
  const file = fromCaller(deps, briefFile);
  const exposed = await machinePathsOfBrief(file);
  if (exposed !== null) {
    deps.out(`Refused: ${exposed}; write the brief without them`);
    return 1;
  }
  const admitted = await admitBrief(queueDirOf(settings), file, deps.now());
  if (!admitted.ok) {
    deps.out(`Refused: ${admitted.reason}`);
    return 1;
  }
  const { job } = admitted;
  deps.out(`Admitted ${job.id}: ${job.title}${job.sensitive ? " (sensitive: held for a person before anything is published)" : ""}`);
  return 0;
}

/** Wired, attended only: the trial spends real credit in the named pot, which must be confirmed and not held. */
async function runTrialFrames(settings: ShiftSettings, potId: string | undefined, deps: ShiftCliDeps): Promise<number> {
  if (potId === undefined) {
    deps.out("trial-frames needs --pot <id>");
    return 1;
  }
  const pot = settings.pots.find((candidate) => candidate.id === potId);
  if (pot === undefined) {
    deps.out(`There is no pot ${potId} in the settings.`);
    return 1;
  }
  if (!pot.confirmedNoCard) {
    deps.out(`${pot.id} is not confirmed as having no card; the trial spends real credit, so it runs only in a confirmed pot.`);
    return 1;
  }
  if (pot.hold !== null) {
    deps.out(`${pot.id} is held (${pot.hold}).`);
    return 1;
  }
  const result = await runFramesTrial({ settings, pot, now: deps.now, log: deps.out, apiFor: (chosen) => deps.apiFor(settings, chosen) });
  deps.out(`Frames trial: ${String(result.frames.length)} frame(s), booked at ${dollars(result.costCents)}, ${String(result.minutes)} minutes${result.finished ? "" : ", given up on after the grace period"}.`);
  for (const frame of result.frames) deps.out(`  ${frame}`);
  if (result.missingFrames.length > 0) deps.out(`Not left by the sandbox: ${result.missingFrames.join(", ")}`);
  for (const refused of result.refusedFrames) deps.out(`Not brought back: ${refused}`);
  return result.finished ? 0 : 2;
}

export async function runShift(argv: readonly string[], deps: ShiftCliDeps): Promise<number> {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv.filter((arg) => arg !== "--"),
      allowPositionals: true,
      options: { settings: { type: "string" }, pot: { type: "string" }, help: { type: "boolean", short: "h" } },
    });
  } catch (error) {
    deps.out(describeError(error));
    deps.out(USAGE);
    return 1;
  }
  const { values, positionals } = parsed;
  const command = positionals[0];
  if (values.help === true || !isCommand(command)) {
    deps.out(USAGE);
    return values.help === true ? 0 : 1;
  }
  const settingsFile = values.settings ?? deps.env[SETTINGS_ENV];
  if (settingsFile === undefined || settingsFile === "") {
    deps.out(`The settings file is required: --settings <file> or ${SETTINGS_ENV} (a path, never a secret). There is no default.`);
    return 1;
  }
  let settings: ShiftSettings | null = null;
  try {
    settings = await loadSettings(fromCaller(deps, settingsFile));
    if (command === "tick") return await runTickCommand(settings, deps);
    if (command === "status") return await runStatus(settings, deps);
    if (command === "add") return await runAdd(settings, positionals[1], deps);
    const loaded = settings;
    // Pause writes at once, lock or no lock: a person's pause racing a tick ends paused either way. Resume takes the lock, so it cannot undo a pause a running tick is making for a failed control.
    if (command === "pause") return await runPause(loaded, positionals.slice(1), deps);
    if (command === "resume") return await underTickLock(loaded, deps, () => runResume(loaded, deps));
    return await runTrialFrames(settings, values.pot, deps);
  } catch (error) {
    const line = `shift ${command}: ${describeError(error)}`;
    deps.out(line);
    // An unattended tick's printed output goes nowhere; the day's log keeps the reason. status writes nothing, even here.
    if (settings !== null && command !== "status") appendDayLog(settings, deps.now(), `${deps.now().toISOString()} ${line}`);
    return 1;
  }
}

/** The real dependencies, for cli-entry.ts: this process's environment and output, real time, the pots' key files. */
export function processDeps(): ShiftCliDeps {
  return {
    env: process.env,
    out: (line) => {
      process.stdout.write(`${line}\n`);
    },
    now: () => new Date(),
    apiFor: keyFileApi,
  };
}
