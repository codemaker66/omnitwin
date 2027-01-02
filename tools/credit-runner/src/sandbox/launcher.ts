import { writeSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { AGENT_EFFORT, AGENT_MODEL, describeError, type Task } from "../task.js";
import type { SandboxApi } from "./api.js";
import { sandboxSystemPrompt } from "./brief.js";
import {
  appendCreditLine,
  appendCreditLineSync,
  bookingsIn,
  charges,
  checkSpend,
  type CreditLine,
  laneStart,
  ledgerHasSession,
  ledgerProblem,
  makeLedgerFolder,
  readCreditLedger,
  readLedgerBookingsSync,
  readLedgerText,
} from "./credit-ledger.js";
import { boundedApi } from "./deadline.js";
import { earlierLanes, rememberLane } from "./lanes.js";
import { AT_ONCE_LOCK_WAIT_MS, COLLECT_LOCK_WAIT_MS, lockFileOf, lockRefusal, RUN_LOCK_WAIT_MS, underLedgerLock } from "./ledger-lock.js";
import type { OutputCaps } from "./outputs.js";
import { type EarlierFacts, putInPlace, readEarlierRun, stagingFolder } from "./record-folder.js";
import { reviewRun, type Review } from "./review.js";
import { checkRunBounds, isStopped, listCostUsd, recollectSession, RunStoppedError, type RunTotals, runSession, SessionMayExistError, type SessionRunResult, usdFromCents } from "./session.js";
import { ensureSandbox } from "./setup.js";

export interface LauncherConfig {
  /** Run records, state and specs live here (outside the repository). */
  readonly workRoot: string;
  /** The credit lanes' shared ledger. */
  readonly ledgerFile: string;
  readonly lane: string;
  readonly laneCapUsd: number;
  readonly orgCapUsd: number;
  /** The config file's whole path when the operator named it (--config): every command the launcher prints then names it too. */
  readonly configFile?: string | undefined;
}

export interface JobOptions {
  readonly api: SandboxApi;
  readonly config: LauncherConfig;
  readonly task: Task;
  /** Groups runs in the ledger, e.g. "trial-1". */
  readonly job: string;
  readonly budgetUsd: number;
  readonly timeoutMinutes: number;
  /** The --job label's own cap: its spend so far in the ledger plus this budget must fit (--job-cap). */
  readonly jobCapUsd?: number | undefined;
  readonly baseSha: string;
  /** AGENTS.md at the base commit, already filtered by nightRulesFromAgentsMd. */
  readonly projectRules: string;
  readonly verifyScript: string;
  /** Where the review fetches the base from to read the patches (default: the public repository). */
  readonly repoUrl?: string | undefined;
  readonly now?: () => Date;
  readonly log?: (line: string) => void;
  /** Test seams, passed to runSession: every wait, the time allowed after the interrupt and for one call, and the byte caps on what comes back. */
  readonly sleep?: (ms: number) => Promise<void>;
  readonly graceMs?: number;
  readonly callTimeoutMs?: number;
  readonly outputCaps?: OutputCaps;
  /** Stops the run as its deadline does (runSession's signal). With stopOnSignals, the first stop signal stops it the same way. */
  readonly signal?: AbortSignal | undefined;
  /**
   * Handles STOP_SIGNALS while the run lasts, as the CLI's `run` does: the
   * first stops the run as its deadline does, and a repeat of it within
   * SAME_PRESS_MS is the same press; a second press (that signal again later,
   * or another one), or a SIGHUP at any point, books it at once, sends the
   * session one interrupt and ends the process (see runSandboxJob).
   */
  readonly stopOnSignals?: StopOnSignals | undefined;
}

/** The base a spec may name: every run starts from master. */
const MASTER_REFS = new Set(["master", "origin/master", "refs/heads/master", "refs/remotes/origin/master"]);

/**
 * Spec keys this lane would otherwise ignore: it runs every spec it is given,
 * from master, on one agent with one model and effort and its full toolset, and
 * the agent always installs. A spec asking for anything else is refused, never
 * run as something it did not ask for.
 */
export function unhonouredSpecKeys(task: Task): string[] {
  const keys: string[] = [];
  if (!task.enabled) keys.push("enabled: false (this lane runs every spec it is given)");
  if (task.readOnly) keys.push("read_only: true (the sandbox agent always has its full toolset)");
  if (task.model !== AGENT_MODEL) keys.push(`model: ${task.model} (the sandbox agent runs ${AGENT_MODEL})`);
  if (task.effort !== AGENT_EFFORT) keys.push(`effort: ${task.effort} (the sandbox agent runs at ${AGENT_EFFORT})`);
  if (task.base !== undefined && !MASTER_REFS.has(task.base)) keys.push(`base: ${task.base} (every run starts from master)`);
  if (!task.install) keys.push("install: false (the sandbox agent always installs)");
  if (task.allowedTools !== undefined) keys.push("allowed_tools (the sandbox agent has one fixed toolset)");
  if (task.extraAllowedTools !== undefined) keys.push("extra_allowed_tools (the sandbox agent has one fixed toolset)");
  return keys;
}

function refuseUnhonouredSpec(task: Task): void {
  const keys = unhonouredSpecKeys(task);
  if (keys.length > 0) {
    throw new Error(`the spec sets ${keys.join("; ")}; remove these keys or set them to what the sandbox lane runs`);
  }
}

/**
 * What a session is booked at. The platform's figure, once the platform says
 * the session has stopped; otherwise the largest of that snapshot, the whole
 * budget and `seenUsd` (the highest cost any earlier read reported), marked
 * unknown. The platform checks its cap before each model request, so one
 * request already in flight can still take a session that may be spending past
 * that: the booking is the bound the cap gives, not a strict upper bound.
 */
export function bookedCost(stopped: boolean, snapshotUsd: number | null, budgetUsd: number, seenUsd = 0): { readonly costUsd: number; readonly costKnown: boolean } {
  if (stopped && snapshotUsd !== null) return { costUsd: snapshotUsd, costKnown: true };
  return { costUsd: Math.max(snapshotUsd ?? 0, budgetUsd, seenUsd), costKnown: false };
}

export type JobRecord =
  | { readonly kind: "skipped"; readonly taskId: string; readonly reason: string }
  | {
      readonly kind: "ran";
      readonly taskId: string;
      readonly runDir: string;
      readonly branch: string;
      readonly baseSha: string;
      readonly costUsd: number;
      readonly costKnown: boolean;
      readonly result: SessionRunResult;
      readonly review: Review;
    };

function stamp(date: Date): string {
  return date.toISOString().replace(/[:.]/gu, "-");
}

export function reviewMarkdown(task: Task, record: Extract<JobRecord, { kind: "ran" }>): string {
  const { result, review } = record;
  const lines = [
    `# ${review.verdict === "ready-for-review" ? "READY FOR REVIEW" : "REJECTED"} · ${task.id} — ${inlineCode(task.title)}`,
    "",
    `- Session: ${inlineCode(result.sessionId)} (${inlineCode(result.status)}, stopped: ${result.stopReason === null ? "unknown" : inlineCode(result.stopReason)})`,
    `- Base: ${record.baseSha}; branch name: ${inlineCode(record.branch)}, which does not exist yet: build it from the patches as below`,
    `- Cost: $${record.costUsd.toFixed(2)}${record.costKnown ? " (platform list cost, includes the session-hour fee)" : " (unknown: counted at the whole budget, or the last figure if higher)"}; ${String(result.requests)} model requests; ${String(result.activeSeconds ?? "?")} active seconds`,
    `- Tokens: ${String(result.inputTokens)} uncached in, ${String(result.cacheReadTokens)} cache read, ${String(result.cacheCreationTokens)} cache written, ${String(result.outputTokens)} out`,
    `- Verifier (advisory): ${result.verify === null ? "no readable result" : result.verify.ok ? "ok" : "failed"} (${String(result.verifyRuns)} run(s))`,
    `- Grader: ${result.outcome === null ? "no verdict" : `${inlineCode(result.outcome.result)} after iteration ${String(result.outcome.iteration)}`}`,
    "",
    "This verdict is this machine's reading of the returned patches. The verifier ran, and precondition.json was written, inside the agent's own container, so both are advisory: a failing or unreadable result rejects the run, a passing one proves nothing. CI on the pull request is the acceptance authority.",
    // Fixed words: the review reads only the format-patch files, and never compares diff.patch with them.
    "",
    "## Building the branch",
    "",
    "The format-patch files (`patch-*.patch` in the `outputs` folder beside this file) are the reviewed form: this review read the change from them. Build the branch only with `git am` on them, in their numbered order, on a new branch made at the base commit. `diff.patch` is not verified: nothing checks that it holds the same change as the patches (this review only checks that it is present and not empty, and searches it for secret-shaped text), so it must not be applied.",
  ];
  // Reasons, flags and changed entries can carry text the agent wrote (the
  // verifier's problems, file names, output names): each is one code span on
  // its own bullet line, so none renders as a tag, link, image or heading.
  if (review.reasons.length > 0) lines.push("", "## Why it is rejected", ...review.reasons.map((reason) => `- ${inlineCode(reason)}`));
  if (review.flags.length > 0) lines.push("", "## Look closely", ...review.flags.map((flag) => `- ${inlineCode(flag)}`));
  lines.push(
    "",
    "## Changed files, read from the patches (A added or a rename's target, M modified, D deleted, R renamed or copied from)",
    ...(review.changed.length === 0 ? ["- (none read)"] : review.changed.map((entry) => `- ${inlineCode(entry)}`)),
  );
  const baseTail = result.verify?.baseTail ?? null;
  if (baseTail !== null && baseTail.trim() !== "") {
    lines.push("", "## The acceptance command without the fix (verifier's output, last lines)", "", ...fenced(baseTail));
  }
  if (result.outcome !== null) lines.push("", "## Grader's explanation", "", ...fenced(result.outcome.explanation));
  return `${lines.join("\n")}\n`;
}

/**
 * Characters that can break or reorder a line: C0 and C1 controls, DEL, the
 * line and paragraph separators, and the bidirectional embeddings, overrides,
 * isolates and marks (LRM, RLM, ALM).
 */
function isLineBreaking(char: string): boolean {
  const code = char.codePointAt(0) ?? 0;
  return (
    code < 0x20 ||
    (code >= 0x7f && code <= 0x9f) ||
    code === 0x061c ||
    code === 0x200e ||
    code === 0x200f ||
    code === 0x2028 ||
    code === 0x2029 ||
    (code >= 0x202a && code <= 0x202e) ||
    (code >= 0x2066 && code <= 0x2069)
  );
}

/** Text that may come from the agent, on one line: newlines and other line-breaking or reordering characters become spaces. */
function oneLine(text: string): string {
  return Array.from(text, (char) => (isLineBreaking(char) ? " " : char))
    .join("")
    .replace(/ {2,}/gu, " ")
    .trim();
}

/** The longest run of backticks in `text`, counted in a loop (a long text spread into Math.max would overflow the stack). */
function longestBacktickRun(text: string): number {
  let longest = 0;
  for (const run of text.matchAll(/`+/gu)) longest = Math.max(longest, run[0].length);
  return longest;
}

/**
 * Text that may come from the agent or the session, as one inline code span:
 * on one line (oneLine), fenced with one backtick more than its longest run of
 * backticks, so no run inside can close it, and padded with a space where it
 * starts or ends with a backtick or a space (CommonMark then drops one space
 * from each end). CommonMark and GitHub show a code span's content as written:
 * never a tag, link, image, comment, emphasis or mention.
 */
export function inlineCode(text: string): string {
  const line = oneLine(text);
  if (line === "") return "` `";
  const fence = "`".repeat(longestBacktickRun(line) + 1);
  const pad = /^[` ]|[` ]$/u.test(line) ? " " : "";
  return `${fence}${pad}${line}${pad}${fence}`;
}

/**
 * What fenced() makes a space, the set patches.ts refuses in a path: controls
 * (C0, DEL and C1), the line and paragraph separators, format characters
 * (Unicode category Cf: the bidirectional marks, embeddings, overrides and
 * isolates, zero-width and tag characters), every other default-ignorable code
 * point (the Hangul fillers, the combining grapheme joiner, the variation
 * selectors) and the blank Braille pattern. These are isLineBreaking's
 * characters and the invisible ones.
 */
const HIDDEN_IN_BLOCK = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800]/gu;

/**
 * Text that may come from the agent, quoted as a block: line by line, with each
 * HIDDEN_IN_BLOCK character made a space (the newlines between lines kept, a
 * carriage return dropped at a line's end), so nothing in the block is
 * invisible or reorders the text around it; fenced with more backticks than
 * it holds, so it cannot close the fence.
 */
function fenced(text: string): string[] {
  const body = text
    .split("\n")
    .map((line) => line.replace(HIDDEN_IN_BLOCK, " ").trimEnd())
    .join("\n")
    .trimEnd();
  const fence = "`".repeat(Math.max(3, longestBacktickRun(body) + 1));
  return [fence, body, fence];
}

/**
 * The signals that stop a run (stopOnSignals): Ctrl-C (SIGINT), a kill on
 * Linux and macOS (SIGTERM; Windows has no kill a console process can catch),
 * a closed console window (SIGHUP, which Windows follows with a forced end
 * about five seconds later) and Ctrl-Break (SIGBREAK).
 */
export const STOP_SIGNALS: readonly NodeJS.Signals[] = ["SIGINT", "SIGTERM", "SIGHUP", "SIGBREAK"];

/**
 * How soon a repeat of the first stop signal counts as the same press. On Linux
 * and macOS one Ctrl-C reaches the launcher twice: the terminal sends it to the
 * whole process group, and pnpm passes on the one it gets.
 */
export const SAME_PRESS_MS = 2000;

/**
 * How long the at-once path waits for its one interrupt to be answered before
 * the process ends: well inside the five seconds or so Windows allows a process
 * after its console window is closed.
 */
export const AT_ONCE_INTERRUPT_MS = 2000;

/** What the at-once booking does with the process (stopOnSignals): the CLI takes the defaults; tests pass seams. */
export interface StopOnSignals {
  /** Ends the process once a second signal, or a SIGHUP, has been handled and its one interrupt answered or given up on (default process.exit). */
  readonly exit?: (code: number) => void;
  /** Says what that signal did (default: written to stderr at once, synchronously). */
  readonly print?: (line: string) => void;
  /** A monotonic clock in milliseconds, read once per signal to tell a repeat within SAME_PRESS_MS (default performance.now). */
  readonly now?: () => number;
}

/**
 * The command that books a session the ledger has no line for, as the launcher
 * prints it: with the config the operator chose, so a copied command never
 * books in the default one's ledger, and with the lane when it is an earlier one.
 */
export function bookCommand(sessionId: string, options: { readonly lane?: string | undefined; readonly configFile?: string | undefined } = {}): string {
  const lane = options.lane === undefined ? "" : ` --lane ${/^[\w.-]+$/u.test(options.lane) ? options.lane : `"${options.lane}"`}`;
  const config = options.configFile === undefined ? "" : ` --config "${options.configFile}"`;
  return `pnpm --filter @omnitwin/credit-runner sandbox collect ${sessionId} --book${lane}${config}`;
}

/** Writes a line to stderr synchronously: the process ends right after, so a buffered write could be lost. */
function printNow(line: string): void {
  try {
    writeSync(2, `${line}\n`);
  } catch {
    // The console is gone (a closed window): the ledger line, written first, is what matters.
  }
}

/**
 * Installs a handler for each of STOP_SIGNALS and returns what removes them
 * all. The first signal goes to `first`, unless it is a SIGHUP; the same
 * signal again less than SAME_PRESS_MS after it (by `now`) goes to `repeat`;
 * every other later one, and a SIGHUP at any point, goes to `atOnce`.
 */
function handleStopSignals(
  first: (name: NodeJS.Signals) => void,
  repeat: (name: NodeJS.Signals) => void,
  atOnce: (name: NodeJS.Signals) => void,
  now: () => number,
): () => void {
  // An object, so the compiler does not narrow it to its first values inside the handlers.
  const pressed: { received: number; first: { readonly name: NodeJS.Signals; readonly at: number } | null } = { received: 0, first: null };
  const installed = STOP_SIGNALS.map((name) => {
    const handler = (): void => {
      const at = now();
      pressed.received += 1;
      if (pressed.received === 1 && name !== "SIGHUP") {
        pressed.first = { name, at };
        first(name);
      } else if (pressed.first !== null && pressed.first.name === name && at - pressed.first.at < SAME_PRESS_MS) repeat(name);
      else atOnce(name);
    };
    process.on(name, handler);
    return { name, handler };
  });
  return () => {
    for (const { name, handler } of installed) process.off(name, handler);
  };
}

/**
 * One task, one session: check the bounds, the ledger and the spend, run,
 * record the spend, review. The budget, time limit, grace period and output caps are
 * checked first (checkRunBounds, as runSession checks them), before the ledger
 * is read or the sandbox set up. The spend is recorded once, as soon as the
 * platform's final figure is read and before any output is downloaded, and
 * even when the run fails after its session started.
 *
 * Stopping (`signal`, or with stopOnSignals the first stop signal) takes the
 * deadline's path: runSession interrupts the session, waits for it or archives
 * it, and its cost is booked here as at any other end; the run then fails with
 * a RunStoppedError (one that came during the review once that is written).
 * Before the create, nothing is created. A repeat of the
 * first signal within SAME_PRESS_MS is the same press and changes nothing. A
 * second press (that signal later, or another one), or a SIGHUP, has no time
 * for the stop: once a create has been sent, the run is booked at once at its
 * whole budget as unknown, unless it is booked already; then the session, once
 * its id is known, is sent one interrupt, and the process ends when that is
 * answered or after AT_ONCE_INTERRUPT_MS (see bookAtOnce). The handlers are
 * removed when the run ends.
 */
export async function runSandboxJob(options: JobOptions): Promise<JobRecord> {
  const { api, config, task } = options;
  const now = options.now ?? (() => new Date());
  const log = options.log ?? (() => undefined);
  checkRunBounds(options);
  refuseUnhonouredSpec(task);

  // Set from runSession's callbacks and read by the signal handlers; an object so the compiler does not narrow it to its first values.
  const started: { runId: string | null; creating: boolean; sessionId: string | null; booked: boolean } = { runId: null, creating: false, sessionId: null, booked: false };
  /** The highest cost the platform was seen to report for the session: no booking at an unknown cost is below it. */
  const seen = { costUsd: 0 };
  // Every line names the run beside the session, so a line booked before the session's id was known still finds it.
  const emptyLine = (sessionId: string | null): Omit<CreditLine, "costUsd"> => ({
    ts: now().toISOString(),
    lane: config.lane,
    job: `${options.job}:${task.id}`,
    model: AGENT_MODEL,
    requests: 0,
    inputTokens: 0,
    outputTokens: 0,
    batchId: sessionId,
    ...(started.runId === null ? {} : { runId: started.runId }),
  });
  /**
   * The run's one ledger line, unless the ledger already has a line for its
   * session or run (collect --book, run in another window while this launcher
   * followed the session): then nothing is written, so the session is charged
   * once. Both are done while holding the ledger's lock (underLedgerLock), so
   * that other window cannot book between them; a lock that will not come free
   * does not stop this booking, since the money is spent: a line too many can
   * be taken out, a missing one is spend nobody counts. `booked` is set before
   * the ledger is read and cleared if the read or the write fails; all of it is
   * synchronous (underLedgerLock, readLedgerBookingsSync, appendCreditLine), so
   * a signal handler never meets a write under way: it sees the line written,
   * or no line and no write.
   */
  const bookOnce = async (line: CreditLine): Promise<void> => {
    if (started.booked) return;
    started.booked = true;
    try {
      await underLedgerLock(config.ledgerFile, RUN_LOCK_WAIT_MS, (held) => {
        if (!held) log(`The ledger's lock ${lockFileOf(config.ledgerFile)} did not come free; booking without it. Check the ledger for a second line for this session.`);
        if (charges(readLedgerBookingsSync(config.ledgerFile), line.batchId, line.runId)) {
          log(`The ledger already has a line for ${line.batchId === null ? `run ${line.runId ?? "unknown"}` : `session ${line.batchId}`}; nothing more was written, so it is charged once.`);
          return Promise.resolve();
        }
        return appendCreditLine(config.ledgerFile, line);
      });
    } catch (error) {
      started.booked = false;
      throw error;
    }
  };

  const stop = new AbortController();
  const signal = options.signal === undefined ? stop.signal : AbortSignal.any([options.signal, stop.signal]);
  const seams = options.stopOnSignals;
  // Read through a function: a signal handler changes it between reads.
  const stopped = (): boolean => signal.aborted;
  // Set by the at-once path: `begun` once it starts ending the process, `done` once it has called exit.
  const ending: { begun: boolean; done: boolean } = { begun: false, done: false };
  /**
   * A second stop signal, or a SIGHUP: no time to wait for the session to
   * stop. Once a create has been sent, a run not yet booked is booked now,
   * synchronously, at its whole budget as unknown, unless the ledger already
   * has a line for its session or run. Then, once the session's id is known,
   * it is sent one interrupt (the call the deadline's path makes), and the
   * process ends when that is answered or after AT_ONCE_INTERRUPT_MS,
   * whichever is first; the line is written first, so the booking never waits
   * on the interrupt. With no id yet, or no session, the process ends at once.
   * A further signal while the interrupt is awaited ends it at once, writing
   * nothing more.
   */
  const bookAtOnce = (by: NodeJS.Signals): void => {
    const exit = seams?.exit ?? ((code: number) => process.exit(code));
    const print = seams?.print ?? printNow;
    const leave = (): void => {
      if (ending.done) return;
      ending.done = true;
      exit(1);
    };
    if (ending.begun) {
      leave();
      return;
    }
    ending.begun = true;
    stop.abort(by);
    if (!started.creating) {
      print(`${by}: no session was created, so nothing was spent or booked`);
      leave();
      return;
    }
    const sessionId = started.sessionId;
    const session = sessionId ?? `with run id ${started.runId ?? "unknown"}`;
    const then = sessionId === null ? "collect it when it has stopped" : `sending it one interrupt before exiting (at most ${String(AT_ONCE_INTERRUPT_MS / 1000)} s)`;
    let wrote = false;
    let failed = false;
    if (!started.booked) {
      started.booked = true;
      try {
        // Without the lock too, if it does not come free: see bookOnce.
        wrote = underLedgerLock(config.ledgerFile, AT_ONCE_LOCK_WAIT_MS, () => {
          if (charges(readLedgerBookingsSync(config.ledgerFile), sessionId, started.runId)) return false;
          appendCreditLineSync(config.ledgerFile, { ...emptyLine(sessionId), ...ledgerCost(bookedCost(false, null, options.budgetUsd, seen.costUsd)) });
          return true;
        });
      } catch (error) {
        started.booked = false;
        failed = true;
        const how = sessionId === null ? "book it with collect --book once its id is known" : `book it with ${bookCommand(sessionId, { configFile: config.configFile })}`;
        print(`session ${session} may still be running, and booking it failed (${describeError(error)}); ${how}`);
      }
    }
    if (!failed) {
      print(
        wrote
          ? `session ${session} may still be running; booked at its whole budget as unknown; ${then}`
          : `session ${session} may still be running; it is booked already, so nothing more was written; ${then}`,
      );
    }
    if (sessionId === null) {
      leave();
      return;
    }
    const runsOn = "it may run on until it stops or reaches its budget; collect it when it has stopped";
    const cap = setTimeout(() => {
      if (!ending.done) print(`session ${sessionId}: the interrupt had no answer within ${String(AT_ONCE_INTERRUPT_MS / 1000)} s; ${runsOn}`);
      leave();
    }, AT_ONCE_INTERRUPT_MS);
    void Promise.resolve()
      .then(() => api.sendEvents(sessionId, [{ type: "user.interrupt" }]))
      .then(
        () => {
          if (!ending.done) print(`session ${sessionId}: the interrupt was sent; collect it when it has stopped`);
        },
        (error: unknown) => {
          if (!ending.done) print(`session ${sessionId}: the interrupt failed (${describeError(error)}); ${runsOn}`);
        },
      )
      .finally(() => {
        clearTimeout(cap);
        leave();
      });
  };
  const removeHandlers =
    seams === undefined
      ? () => undefined
      : handleStopSignals(
          (name) => {
            log(
              `${name}: stopping the run as at its deadline (interrupt, wait, archive if need be, book); a second press (${name} again 2 s or more from now, or another stop signal) books it at once and exits.`,
            );
            stop.abort(name);
          },
          (name) => {
            log(`${name} again within 2 s of the first: the same press, so the run goes on stopping; press it again 2 s or more after the first to book the session at once and exit.`);
          },
          bookAtOnce,
          seams.now ?? (() => performance.now()),
        );

  try {
    // First of all: a run whose charge could not be written must not spend.
    const unwritable = await ledgerProblem(config.ledgerFile, config.workRoot);
    if (unwritable !== null) return { kind: "skipped", taskId: task.id, reason: unwritable };

    // Before the sandbox is read or anything created: a session this lane made that no line charges is spend the check below cannot count.
    const earlier = await earlierLanes(config.workRoot, config.lane, config.configFile);
    const unbooked = await unbookedSessions(api, config.ledgerFile, config.lane, now(), earlier, options.callTimeoutMs).catch((error: unknown) => {
      throw new Error(`could not list this lane's sessions to check that each has a ledger line (${error instanceof Error ? error.message : String(error)}); nothing was run`, {
        cause: error,
      });
    });
    if (unbooked.sessions.length > 0) {
      const reason = `${unbooked.sessions.map((session) => unbookedText(session, config.configFile)).join("; ")}. The spend check cannot count a session the ledger lacks, so nothing runs until each is booked`;
      return { kind: "skipped", taskId: task.id, reason };
    }

    const ledger = await readCreditLedger(config.ledgerFile);
    const check = checkSpend(
      ledger,
      config.lane,
      options.budgetUsd,
      { laneCapUsd: config.laneCapUsd, orgCapUsd: config.orgCapUsd, jobCapUsd: options.jobCapUsd },
      `${options.job}:`,
    );
    if (!check.ok) return { kind: "skipped", taskId: task.id, reason: check.reason };
    log(`Spend check passed: ${check.reason}.`);
    if (stopped()) throw new RunStoppedError(signal, null);

    const state = await ensureSandbox(api, path.join(config.workRoot, "state.json"), sandboxSystemPrompt(options.projectRules), log);
    const branch = `credit/${task.id}`;
    const runDir = path.join(config.workRoot, "runs", task.id, stamp(now()));
    await mkdir(runDir, { recursive: true });
    await makeLedgerFolder(config.ledgerFile, config.workRoot);
    // Should the lane be renamed in the config later, the sessions made under this name are still looked for.
    await rememberLane(config.workRoot, config.lane, config.configFile);

    // The session's one ledger line, from the platform's figure. runSession
    // hands the totals over (onCostKnown) as soon as the final status is read,
    // before any output is downloaded, so a download that stalls or fails cannot
    // hold the line back; every later path sees `booked` and writes no second one.
    const bookTotals = (totals: RunTotals): Promise<void> =>
      bookOnce({
        ...emptyLine(totals.sessionId),
        requests: totals.requests,
        inputTokens: totals.inputTokens + totals.cacheReadTokens + totals.cacheCreationTokens,
        outputTokens: totals.outputTokens,
        ...ledgerCost(bookedCost(totals.stopped, totals.listCostUsd, options.budgetUsd, seen.costUsd)),
      });

    let result: SessionRunResult;
    try {
      result = await runSession({
        api,
        state,
        facts: { task, baseSha: options.baseSha, branch },
        budgetUsd: options.budgetUsd,
        timeoutMinutes: options.timeoutMinutes,
        runDir,
        verifyScript: options.verifyScript,
        title: `${options.job}: ${task.title}`.slice(0, 200),
        // `task` and `base` say what the session ran, so collect can refuse a spec or a base that is not its own.
        metadata: { lane: config.lane, job: options.job, task: task.id, base: options.baseSha },
        log,
        signal,
        // Synchronously before the create is sent: from here a second signal books the run.
        beforeCreate: (runId) => {
          started.runId = runId;
          started.creating = true;
        },
        onSessionCreated: (id) => {
          started.sessionId = id;
        },
        onCostKnown: bookTotals,
        onCostSeen: (usd) => {
          seen.costUsd = Math.max(seen.costUsd, usd);
        },
        ...(options.sleep === undefined ? {} : { sleep: options.sleep }),
        ...(options.graceMs === undefined ? {} : { graceMs: options.graceMs }),
        ...(options.callTimeoutMs === undefined ? {} : { callTimeoutMs: options.callTimeoutMs }),
        ...(options.outputCaps === undefined ? {} : { outputCaps: options.outputCaps }),
      });
    } catch (error) {
      // Nothing is spent before a session exists. Once one does (or may), it is
      // charged once: already, when the failure came after the platform's figure
      // was read (a download, say, or a stop); otherwise the platform's figure if
      // the session has stopped, or else the whole budget, marked unknown.
      // runSession has already tried to stop it. A booking that fails here never
      // hides the run's own error: both are reported, that one first.
      const sessionId = started.sessionId;
      try {
        if (started.booked) {
          // Booked from the platform's figure before the failure, or at once by a second signal.
        } else if (sessionId !== null) {
          const snapshot = await boundedApi(api, options.callTimeoutMs)
            .retrieveSession(sessionId)
            .catch(() => null);
          const cost = bookedCost(snapshot !== null && isStopped(snapshot.status), snapshot === null ? null : listCostUsd(snapshot), options.budgetUsd, seen.costUsd);
          await bookOnce({ ...emptyLine(sessionId), ...ledgerCost(cost) });
        } else if (error instanceof SessionMayExistError) {
          // Booked under the run id it carries, so the session, should it turn up, is found by its metadata `run`.
          await bookOnce({ ...emptyLine(null), runId: error.runId, ...ledgerCost(bookedCost(false, null, options.budgetUsd)) });
        }
      } catch (bookingError) {
        throw new BookingFailedError(error, bookingError);
      }
      throw error;
    }

    // runSession booked it before the downloads; this covers only a runSession that did not call back.
    if (!started.booked) await bookTotals(result);
    // A stop that came during the last download: the run is booked, and is not reviewed.
    if (stopped()) throw new RunStoppedError(signal, result);
    const { costUsd, costKnown } = bookedCost(result.stopped, result.listCostUsd, options.budgetUsd, seen.costUsd);
    const record = await reviewedRecord(task, { runDir, branch, baseSha: options.baseSha, costUsd, costKnown, result }, options.repoUrl, log);
    await writeRecord(runDir, task, record);
    // A stop that came during the review: the record is whole and stays, and the command ends as a stop does.
    if (stopped()) throw new RunStoppedError(signal, result, path.join(runDir, "review.md"));
    return record;
  } finally {
    removeHandlers();
  }
}

/**
 * How far before the ledger's earliest line the startup check lists sessions.
 * The launcher books a session within MAX_TIMEOUT_MINUTES, MAX_GRACE_MS and
 * its stop polls of creating it (under five and a half hours), so a day
 * reaches every session the ledger's first lines could charge; a session older
 * than that predates the ledger and never blocks a run.
 */
export const UNBOOKED_LOOKBACK_MS = 24 * 60 * 60_000;

/**
 * Where the startup check lists from when the ledger has no dated line: the day
 * the check landed, before which no launcher that runs it made a session.
 */
export const UNBOOKED_CHECK_FROM = "2026-11-24T00:00:00.000Z";

export interface UnbookedSession {
  readonly id: string;
  readonly status: string;
  /** The lane that made it, when that is an earlier name of this one. */
  readonly lane?: string;
}

/**
 * Where a lane's sessions are listed from: its earliest dated ledger line (or
 * now, if that is earlier) less UNBOOKED_LOOKBACK_MS. From UNBOOKED_CHECK_FROM
 * when it has no dated line (a missing or empty ledger, or one only other lanes
 * wrote: a launcher killed on this lane's very first run is still found days
 * later, whenever another lane began), and from then at the latest when that
 * line was booked after the fact (laneStart): the ledger was lost or emptied
 * then, and the sessions not booked yet are older than the line.
 */
function listedSince(ledgerText: string, lane: string, now: Date): string {
  const start = laneStart(ledgerText, lane);
  if (start === null) return UNBOOKED_CHECK_FROM;
  const dayBefore = Math.min(start.at, now.getTime()) - UNBOOKED_LOOKBACK_MS;
  return new Date(start.recovered ? Math.min(dayBefore, Date.parse(UNBOOKED_CHECK_FROM)) : dayBefore).toISOString();
}

/**
 * The sessions this lane made (metadata `lane` equal to `lane`, so another
 * lane's, such as the shift's, are passed by) that no ledger line charges, by
 * id or by run id (charges), archived ones included; and those of `earlier`,
 * the names its config had before (earlierLanes), each of which is
 * named with its lane. `since` is where this lane's were listed from
 * (listedSince).
 */
export async function unbookedSessions(
  api: SandboxApi,
  ledgerFile: string,
  lane: string,
  now: Date,
  earlier: readonly string[] = [],
  callTimeoutMs?: number,
): Promise<{ readonly since: string; readonly sessions: readonly UnbookedSession[] }> {
  const ledgerText = await readLedgerText(ledgerFile);
  const bookings = bookingsIn(ledgerText);
  const sessions: UnbookedSession[] = [];
  for (const name of [lane, ...earlier]) {
    for await (const session of boundedApi(api, callTimeoutMs).listSessions(listedSince(ledgerText, name, now))) {
      if (session.metadata.lane !== name || charges(bookings, session.id, session.metadata.run)) continue;
      sessions.push({ id: session.id, status: session.status, ...(name === lane ? {} : { lane: name }) });
    }
  }
  return { since: listedSince(ledgerText, lane, now), sessions };
}

/**
 * One unbooked session, as the startup check refuses on it and `status` warns
 * of it: the session, its status, and the command that books it. A session the
 * platform does not report stopped may still have a launcher following it,
 * which books it when it stops: the advice says to let that launcher finish
 * first (booking it meanwhile is still charged once: bookOnce then writes
 * nothing).
 */
export function unbookedText(session: UnbookedSession, configFile?: string): string {
  const command = bookCommand(session.id, { lane: session.lane, configFile });
  const how = isStopped(session.status)
    ? `book it with ${command}`
    : `if a launcher is still following it, let that launcher finish (it books the session when it stops); otherwise book it with ${command}`;
  const by = session.lane === undefined ? "this lane" : `lane '${session.lane}', this launcher's earlier name,`;
  return `session ${session.id} (${session.status}) was made by ${by} and has no ledger line; ${how}`;
}

/** Whether a ledger line charges the session, by its id or by the run id in its metadata (ledgerHasSession). */
export async function sessionIsBooked(api: SandboxApi, ledgerFile: string, sessionId: string): Promise<boolean> {
  const session = await boundedApi(api).retrieveSession(sessionId);
  return ledgerHasSession(ledgerFile, session.id, session.metadata.run);
}

/**
 * collect --book: books a session this lane made that no ledger line charges
 * (by its id, or by the run id in its metadata), and adds nothing when one
 * does, so it can be run again safely. A session the platform reports stopped
 * is booked at the platform's figure; one it does not (still running), or
 * whose figure cannot be read, at its whole budget as unknown: the budget the
 * platform reports for it, or `budgetUsd` when it reports none. The ledger is
 * read and written while holding its lock; when that does not come free,
 * nothing is booked and the error says what to do. The line is marked
 * `recovered`, as it is dated today and not when the session ran (laneStart).
 */
export async function bookSession(options: {
  readonly api: SandboxApi;
  readonly ledgerFile: string;
  readonly lane: string;
  readonly sessionId: string;
  readonly budgetUsd?: number | undefined;
  readonly now?: () => Date;
}): Promise<{ readonly added: boolean; readonly text: string }> {
  const session = await boundedApi(options.api).retrieveSession(options.sessionId);
  const { metadata, usage } = session;
  if (metadata.lane !== options.lane) {
    throw new Error(
      `session ${session.id} was not made by lane '${options.lane}' (its metadata lane is ${metadata.lane === undefined ? "missing" : JSON.stringify(metadata.lane)}); collect --book books only this lane's sessions; if the lane was renamed, add --lane with its old name`,
    );
  }
  const runId = metadata.run;
  const already = { added: false, text: `the ledger already has a line for session ${session.id}; nothing was added` };
  if (await ledgerHasSession(options.ledgerFile, session.id, runId)) return already;
  const stopped = isStopped(session.status);
  const figure = listCostUsd(session);
  const wholeBudget = usdFromCents(session.budget?.max_list_cost) ?? options.budgetUsd ?? null;
  if (!(stopped && figure !== null) && wholeBudget === null) {
    throw new Error(`session ${session.id} ${stopped ? "has no cost the platform reports" : "has not stopped"}, and the platform reports no budget for it; pass --budget <usd> to book it at that`);
  }
  const cost = bookedCost(stopped, figure, wholeBudget ?? 0);
  const cacheCreation = (usage.cache_creation?.ephemeral_5m_input_tokens ?? 0) + (usage.cache_creation?.ephemeral_1h_input_tokens ?? 0);
  const line: CreditLine = {
    ts: (options.now ?? (() => new Date()))().toISOString(),
    lane: options.lane,
    job: `${metadata.job ?? "unknown"}:${metadata.task ?? "unknown"}`,
    model: AGENT_MODEL,
    // Requests are counted from the session's events, which booking does not read.
    requests: 0,
    inputTokens: (usage.input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0) + cacheCreation,
    outputTokens: usage.output_tokens ?? 0,
    batchId: session.id,
    ...(runId === undefined ? {} : { runId }),
    ...ledgerCost(cost),
    recovered: true,
  };
  const added = await underLedgerLock(options.ledgerFile, COLLECT_LOCK_WAIT_MS, async (held) => {
    if (!held) throw new Error(lockRefusal(options.ledgerFile));
    // Read again: another window may have booked it since.
    if (charges(readLedgerBookingsSync(options.ledgerFile), session.id, runId)) return false;
    await appendCreditLine(options.ledgerFile, line);
    return true;
  });
  if (!added) return already;
  const how = cost.costKnown
    ? "the platform's figure: it has stopped"
    : `unknown, as ${stopped ? "the platform reports no figure it can read" : "it has not stopped"}: counted at its whole budget, or the last figure if higher`;
  return { added: true, text: `booked session ${session.id} at $${cost.costUsd.toFixed(2)} (${how})` };
}

/**
 * A run failed, and booking it on the failure path failed too: the message
 * holds both, the run's own error first, and `errors` keeps both errors.
 */
export class BookingFailedError extends AggregateError {
  constructor(original: unknown, bookingError: unknown) {
    const messageOf = (value: unknown): string => (value instanceof Error ? value.message : String(value));
    super([original, bookingError], `${messageOf(original)}; booking it in the credit ledger failed too: ${messageOf(bookingError)}`);
    this.name = "BookingFailedError";
  }
}

/** A known cost is a plain figure; an unknown one says so, for whoever reads the ledger. */
function ledgerCost(cost: { readonly costUsd: number; readonly costKnown: boolean }): { costUsd: number; costKnown?: false } {
  return cost.costKnown ? { costUsd: cost.costUsd } : { costUsd: cost.costUsd, costKnown: false };
}

type RanRecord = Extract<JobRecord, { kind: "ran" }>;

/** The record of a run, with the review of what it left. */
async function reviewedRecord(
  task: Task,
  run: Omit<RanRecord, "kind" | "taskId" | "review">,
  repoUrl: string | undefined,
  log: ((line: string) => void) | undefined,
): Promise<RanRecord> {
  const review = await reviewRun(run.result, { baseSha: run.baseSha, repoUrl, log, preconditionExpected: task.precondition !== undefined });
  return { kind: "ran", taskId: task.id, ...run, review };
}

async function writeRecord(folder: string, task: Task, record: RanRecord): Promise<void> {
  await writeFile(path.join(folder, "result.json"), `${JSON.stringify(record, null, 2)}\n`, "utf8");
  await writeFile(path.join(folder, "review.md"), reviewMarkdown(task, record), "utf8");
}

/** A record whose files have moved from `from` to `to`. */
function movedRecord(record: RanRecord, from: string, to: string): RanRecord {
  const moved = (file: string): string => path.join(to, path.relative(from, file));
  const { result, review } = record;
  return {
    ...record,
    result: {
      ...result,
      outputs: result.outputs.map(moved),
      outputNames: Object.fromEntries(Object.entries(result.outputNames).map(([file, name]) => [moved(file), name])),
    },
    review: { ...review, patches: review.patches.map(moved), diffFile: review.diffFile === null ? null : moved(review.diffFile) },
  };
}

/** Throws when the session ran another spec, or from another base, than collect was given; what it does not say is not held against it. */
function refuseMismatch(sessionId: string, ran: { readonly task: unknown; readonly base: unknown }, task: Task, baseSha: string): void {
  if (typeof ran.task === "string" && ran.task !== task.id) {
    throw new Error(`session ${sessionId} ran the spec '${ran.task}', not '${task.id}'; collect it with that spec`);
  }
  if (typeof ran.base === "string" && ran.base !== baseSha) {
    throw new Error(`session ${sessionId} started from ${ran.base}, not ${baseSha}; collect it with --base ${ran.base}`);
  }
}

/** What the rebuilt result cannot know, from the record the run's own launcher wrote: how the run ended, and the errors on the way. */
function withEarlierFacts(result: SessionRunResult, earlier: EarlierFacts | null): SessionRunResult {
  if (earlier === null) return result;
  return {
    ...result,
    timedOut: result.timedOut || earlier.timedOut,
    archived: result.archived || earlier.archived,
    runningAfterFinish: result.runningAfterFinish || earlier.runningAfterFinish,
    stopInterrupted: result.stopInterrupted || earlier.stopInterrupted,
    errors: [...new Set([...earlier.errors, ...result.errors])],
  };
}

/**
 * Rebuilds the record and review of a session that already ran, from its
 * history and outputs. It starts nothing and writes no ledger line. Whether the
 * session was charged is not assumed: a launcher that died may have left no
 * line, so the CLI looks the session up in the ledger (ledgerHasSession) and
 * says which.
 *
 * A spec or a base that is not the session's is refused, and so is a run folder
 * that holds another session's run. The new record is built in a folder of its
 * own inside the run folder and put in place only once it is whole; what was
 * there before is kept beside it (putInPlace). A collect that fails leaves the
 * run folder as it was.
 */
export async function collectSandboxJob(options: {
  readonly api: SandboxApi;
  readonly task: Task;
  readonly sessionId: string;
  readonly runDir: string;
  readonly baseSha: string;
  /** What the run is counted at when its cost cannot be read and the platform reports no budget for it (default: the spec's budget). */
  readonly budgetUsd?: number | undefined;
  readonly repoUrl?: string | undefined;
  readonly log?: (line: string) => void;
  readonly now?: () => Date;
  /** Test seam: the waits between two looks at the session's files. */
  readonly sleep?: (ms: number) => Promise<void>;
}): Promise<RanRecord> {
  const { api, task, sessionId, runDir, baseSha } = options;
  refuseUnhonouredSpec(task);
  const { metadata } = await boundedApi(api).retrieveSession(sessionId);
  refuseMismatch(sessionId, { task: metadata.task, base: metadata.base }, task, baseSha);
  const earlier = await readEarlierRun(runDir, sessionId, metadata.run);

  const staging = await stagingFolder(runDir);
  const result = withEarlierFacts(
    await recollectSession({
      api,
      sessionId,
      folder: staging.folder,
      preconditionExpected: task.precondition !== undefined,
      // A session made before its metadata named the base: its verifier says both.
      beforeDownload: (verify) => {
        refuseMismatch(sessionId, { task: verify?.taskId, base: verify?.baseSha }, task, baseSha);
      },
      log: options.log,
      sleep: options.sleep,
    }).catch(staging.discard),
    earlier,
  );
  // An unknown cost is counted at the whole budget, in the order bookSession takes it from, so the review and the ledger agree; never shown as $0.
  const { costUsd, costKnown } = bookedCost(result.stopped, result.listCostUsd, result.budgetUsd ?? options.budgetUsd ?? task.budgetUsd);
  const built = await reviewedRecord(task, { runDir, branch: `credit/${task.id}`, baseSha, costUsd, costKnown, result }, options.repoUrl, options.log).catch(staging.discard);
  const record = movedRecord(built, staging.folder, runDir);
  await writeRecord(staging.folder, task, record).catch(staging.discard);
  await putInPlace(staging.folder, runDir, stamp((options.now ?? (() => new Date()))()));
  return record;
}
