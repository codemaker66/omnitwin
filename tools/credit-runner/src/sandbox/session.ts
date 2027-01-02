import { randomUUID } from "node:crypto";
import { appendFile, mkdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type { SessionCreateParams } from "@anthropic-ai/sdk/resources/beta/sessions/sessions";
import { describeError, MAX_BUDGET_USD, MAX_TIMEOUT_MINUTES } from "../task.js";
import { isAmbiguousFailure, type OutputFile, type SandboxApi, type SessionEvent, type SessionRef } from "./api.js";
import { outcomeFor, type RunFacts, VERIFY_COMMAND, verifyTaskJson } from "./brief.js";
import { boundedApi, CALL_TIMEOUT_MS } from "./deadline.js";
import { type ExpectedOutputs, holdsExpected, OUTPUT_CAPS, type OutputCaps, OutputTimeoutError, OutputTooLargeError, planOutputs } from "./outputs.js";
import type { SandboxState } from "./setup.js";

export interface SessionRunOptions {
  readonly api: SandboxApi;
  readonly state: SandboxState;
  readonly facts: RunFacts;
  /** Hard cap on the session's list-priced spend, enforced by the platform. */
  readonly budgetUsd: number;
  /** This long after the create is sent the launcher interrupts the agent; a grace period later it stops waiting. */
  readonly timeoutMinutes: number;
  /** Local folder for this run's event log, outputs and result. */
  readonly runDir: string;
  readonly verifyScript: string;
  readonly title: string;
  readonly metadata: Readonly<Record<string, string>>;
  readonly maxIterations?: number;
  readonly log?: (line: string) => void;
  /** Called with the run id (the session's metadata `run`) just before the create is sent: from then on a session may exist. */
  readonly beforeCreate?: (runId: string) => void;
  /** Called as soon as the session exists, so a later failure can still be charged to it. */
  readonly onSessionCreated?: (sessionId: string) => void;
  /**
   * Called once, as soon as the platform's final status and cost are read and
   * before any output is downloaded, so the run can be booked even if a
   * download then stalls or fails. A throw from it fails the run.
   */
  readonly onCostKnown?: (totals: RunTotals) => Promise<void>;
  /**
   * Called with every list cost the platform reports for the session, also
   * while it is being stopped: a later read can fail or hold no price, and the
   * session must then not be booked below a figure already seen.
   */
  readonly onCostSeen?: (listCostUsd: number) => void;
  /** Test seams: every wait (back-off, polls, lookups) goes through `sleep`. */
  readonly sleep?: (ms: number) => Promise<void>;
  /** How long after the deadline's interrupt the launcher keeps following (default DEFAULT_GRACE_MS, at most MAX_GRACE_MS). */
  readonly graceMs?: number;
  /** Test seam: the byte caps on what comes back (default OUTPUT_CAPS). */
  readonly outputCaps?: OutputCaps;
  /** Test seam: how long one call to the platform may take (default CALL_TIMEOUT_MS). */
  readonly callTimeoutMs?: number;
  /**
   * Stops the run as its deadline does (stopFollowing, in runSession): the
   * launcher stops following and stopSession interrupts the session, waits for
   * it and archives it if it will not stop; its cost is read and handed to
   * onCostKnown; then nothing is downloaded and the run fails with a
   * RunStoppedError. Aborted before the create, nothing is created. The
   * reason, when a string (a signal's name), says what stopped it.
   */
  readonly signal?: AbortSignal;
}

/**
 * The verifier's own line, as printed in the container. The agent controls
 * that container, so this is evidence, not proof: the review decides from the
 * returned patches, and CI is the acceptance authority.
 */
export interface VerifyReport {
  readonly ok: boolean;
  readonly head: string;
  readonly problems: readonly string[];
  /** The branch's commits, oldest first (the order format-patch numbers them); null if not reported. */
  readonly commits: readonly string[] | null;
  /** Things to look at that do not fail the check, such as a change that only adds lines. */
  readonly flags: readonly string[];
  /** The end of the acceptance command's output with the fix taken away. */
  readonly baseTail: string | null;
  readonly [key: string]: unknown;
}

export interface SessionRunResult {
  readonly sessionId: string;
  /** The platform's status when the launcher read its totals. */
  readonly status: string;
  /** The platform said idle or terminated: the cost figure is final. Otherwise it is a snapshot of a session that may still spend. */
  readonly stopped: boolean;
  /** The session would not stop, so the launcher archived it. */
  readonly archived: boolean;
  /** The stream said the session had finished, but the platform's first status read said it was still running. */
  readonly runningAfterFinish: boolean;
  /** When the launcher had to stop the session itself, whether its interrupt reached the session. */
  readonly stopInterrupted: boolean;
  readonly stopReason: string | null;
  readonly timedOut: boolean;
  readonly listCostUsd: number | null;
  /** The whole budget, as the platform holds it for the session; null when it reports none. What a cost that cannot be read is counted at. */
  readonly budgetUsd: number | null;
  readonly activeSeconds: number | null;
  readonly requests: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens: number;
  readonly cacheCreationTokens: number;
  /** The last verifier run, parsed from that bash call's own tool result. */
  readonly verify: VerifyReport | null;
  readonly verifyRuns: number;
  readonly outcome: { readonly result: string; readonly explanation: string; readonly iteration: number } | null;
  readonly errors: readonly string[];
  readonly deniedAsks: number;
  /** The outputs downloaded, as local paths under launcher-chosen names (outputs.ts). */
  readonly outputs: readonly string[];
  /** Each downloaded output's local path, and the name it had in the sandbox. */
  readonly outputNames: Readonly<Record<string, string>>;
  /** Why outputs the review would read were not downloaded (a name it cannot account for, a size over the cap, a deadline passed, the API would not serve it); each rejects the run. */
  readonly refusedOutputs: readonly string[];
  /** Outputs the review does not read, left in the sandbox and never requested (the report, logs, the session's copies of its inputs). */
  readonly leftOutputs: readonly string[];
}

/**
 * Everything in a run's result that is known once the platform's final status
 * is read, before any output is downloaded: the status, the cost (final when
 * `stopped`) and the token counts, which is all a ledger line needs.
 */
export type RunTotals = Omit<SessionRunResult, "outputs" | "outputNames" | "refusedOutputs" | "leftOutputs">;

/**
 * Any line that claims to be the verifier's: only one may appear in its call's
 * result. Lines end at CR LF, a lone CR or LF only (JSON escapes both, so the
 * verifier's own line holds neither): U+2028 and U+2029, which JSON leaves
 * unescaped, can sit inside that line (in a test's output tail).
 */
const VERIFY_CLAIM = /^\s*VERIFY_RESULT\b/u;
const VERIFY_LINE = /^VERIFY_RESULT (\{.*\})\s*$/su;

/**
 * A bash call whose whole command is exactly VERIFY_COMMAND. This rejects a
 * command with anything appended or wrapped around it (a `cd`, a redirection,
 * an `echo` after it, a function defined on the same line). It cannot rule out
 * a function or alias named node defined in an earlier call of a persistent
 * shell, or a replaced node binary: the agent controls the container. That is
 * why the verifier's result stays advisory and the review reads the patches.
 * Only the spaces, tabs and newlines bash itself skips around a command are
 * trimmed: a command wrapped in any other space (a no-break space, say) names
 * another program, which the agent could have put on the path.
 */
export function invokesVerifier(command: string): boolean {
  return command.replace(/^[ \t\n]+|[ \t\n]+$/gu, "") === VERIFY_COMMAND;
}

/** Cents as an integer string, as session budgets take them. */
export function centsString(usd: number): string {
  const cents = Math.floor(usd * 100 + 1e-9);
  if (cents < 1) throw new Error(`a budget must be at least one cent, not $${String(usd)}`);
  return String(cents);
}

/**
 * Dollars from a monetary amount as the platform reports it (SDK 0.131's
 * BetaMonetaryAmount): a string of whole cents in USD. Anything else (no
 * amount, an empty or decimal or signed one, a number, another currency) is
 * null, never 0, so a figure that cannot be read is booked at the whole
 * budget, as unknown.
 */
export function usdFromCents(money: unknown): number | null {
  if (typeof money !== "object" || money === null || !("amount" in money) || !("currency" in money)) return null;
  const { amount, currency } = money;
  return currency === "USD" && typeof amount === "string" && /^\d+$/u.test(amount) ? Number(amount) / 100 : null;
}

/** The session's list cost so far (usdFromCents), or null when the platform reports none it can read. */
export function listCostUsd(session: { readonly usage: { readonly list_cost?: unknown } }): number | null {
  return usdFromCents(session.usage.list_cost);
}

function textOf(content: readonly { readonly type: string }[] | undefined): string {
  return (content ?? [])
    .map((block) => ("text" in block && typeof block.text === "string" ? block.text : ""))
    .join("\n");
}

function stringList(value: unknown): string[] | null {
  return Array.isArray(value) && value.every((entry) => typeof entry === "string") ? [...value] : null;
}

/**
 * The verifier call's VERIFY_RESULT line, if it is the only line in the result
 * that claims to be one and it reads as one. A second claim (a forged line
 * echoed beside the real one) makes the whole result unreadable.
 */
export function parseVerifyOutput(text: string): VerifyReport | null {
  const claims = text.split(/\r\n?|\n/u).filter((line) => VERIFY_CLAIM.test(line));
  if (claims.length !== 1) return null;
  const json = VERIFY_LINE.exec(claims[0] ?? "")?.[1];
  if (json === undefined) return null;
  try {
    const parsed: unknown = JSON.parse(json);
    if (typeof parsed !== "object" || parsed === null) return null;
    const record = parsed as Record<string, unknown>;
    if (typeof record.ok !== "boolean" || typeof record.head !== "string" || !Array.isArray(record.problems)) return null;
    const base: unknown = record.base;
    const baseTail = typeof base === "object" && base !== null && "tail" in base && typeof base.tail === "string" ? base.tail : null;
    return {
      ...record,
      ok: record.ok,
      head: record.head,
      problems: record.problems.map(String),
      commits: stringList(record.commits),
      flags: stringList(record.flags) ?? [],
      baseTail,
    };
  } catch {
    return null;
  }
}

/**
 * Everything the launcher learns from a session's events. The live stream and
 * a replay of the session's history feed the same tally; each event counts
 * once, however often it arrives, and only once its handler has succeeded: a
 * deny that could not be sent leaves its ask unseen, so the next connection's
 * replay sends it again.
 */
class EventTally {
  readonly errors: string[] = [];
  requests = 0;
  inputTokens = 0;
  outputTokens = 0;
  cacheReadTokens = 0;
  cacheCreationTokens = 0;
  verify: VerifyReport | null = null;
  verifyRuns = 0;
  outcome: SessionRunResult["outcome"] = null;
  deniedAsks = 0;
  stopReason: string | null = null;
  finished = false;
  /** Events counted so far: a connection that raised this delivered something. */
  handled = 0;
  private readonly seen = new Set<string>();
  private readonly logged = new Set<string>();
  /** Asks that already have a user.tool_confirmation in the history. */
  private readonly answered = new Set<string>();
  private readonly bashCommands = new Map<string, string>();
  /** Off from the deadline's interrupt on, and while the launcher stops a session: a confirmation then could wake an idle session waiting on it. */
  answering = true;

  constructor(
    private readonly eventsFile: string,
    private readonly onAsk: (toolUseEventId: string) => Promise<void>,
    private readonly log: (line: string) => void,
  ) {}

  /** The session's history: its confirmations are read first, so an ask that was answered is not answered twice. */
  async replay(events: AsyncIterable<SessionEvent>): Promise<void> {
    const history: SessionEvent[] = [];
    for await (const event of events) history.push(event);
    for (const event of history) {
      if (event.type === "user.tool_confirmation") this.answered.add(event.tool_use_id);
    }
    for (const event of history) await this.handle(event);
  }

  async handle(event: SessionEvent): Promise<void> {
    if (!("id" in event) || typeof event.id !== "string" || event.id === "") return; // live previews carry no id of their own
    if (this.seen.has(event.id)) return;
    if (!this.logged.has(event.id)) {
      await appendFile(this.eventsFile, `${JSON.stringify(event)}\n`, "utf8");
      this.logged.add(event.id);
    }
    switch (event.type) {
      case "span.model_request_end":
        this.requests += 1;
        this.inputTokens += event.model_usage.input_tokens;
        this.outputTokens += event.model_usage.output_tokens;
        this.cacheReadTokens += event.model_usage.cache_read_input_tokens;
        this.cacheCreationTokens += event.model_usage.cache_creation_input_tokens;
        break;
      case "user.tool_confirmation":
        this.answered.add(event.tool_use_id);
        break;
      case "agent.tool_use": {
        const command = event.input.command;
        if (event.name === "bash" && typeof command === "string") this.bashCommands.set(event.id, command);
        if (event.evaluated_permission === "ask" && (this.answering || this.answered.has(event.id))) {
          // May throw: the event then stays unseen and the deny is sent again on reconnect.
          if (!this.answered.has(event.id)) await this.onAsk(event.id);
          this.answered.add(event.id);
          this.deniedAsks += 1;
        }
        break;
      }
      case "agent.tool_result": {
        const command = this.bashCommands.get(event.tool_use_id);
        if (command !== undefined && invokesVerifier(command)) {
          this.verifyRuns += 1;
          this.verify = parseVerifyOutput(textOf(event.content));
        }
        break;
      }
      case "span.outcome_evaluation_end":
        this.outcome = { result: event.result, explanation: event.explanation, iteration: event.iteration };
        this.log(`Grader, iteration ${String(event.iteration)}: ${event.result}.`);
        break;
      case "session.error":
        this.errors.push(JSON.stringify(event.error));
        break;
      case "session.status_idle":
        if (event.stop_reason.type !== "requires_action") {
          this.stopReason = event.stop_reason.type;
          this.finished = true;
        }
        break;
      case "session.status_terminated":
        this.stopReason = this.stopReason ?? "terminated";
        this.finished = true;
        break;
      default:
        break;
    }
    this.seen.add(event.id);
    this.handled += 1;
  }
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * The platform's totals and the files the agent left, once the launcher has
 * stopped following the session. The totals come first: `onCostKnown` hears
 * them before any output is downloaded, so a download that stalls (up to
 * DOWNLOAD_TIMEOUT_MS each) or fails cannot hold back the booking.
 */
async function finishRun(
  api: SandboxApi,
  sessionId: string,
  runDir: string,
  tally: EventTally,
  timedOut: boolean,
  stopping: Stopping,
  sleep: (ms: number) => Promise<void>,
  preconditionExpected: boolean,
  caps: OutputCaps = OUTPUT_CAPS,
  onCostKnown?: (totals: RunTotals) => Promise<void>,
  onCostSeen?: (listCostUsd: number) => void,
  signal?: AbortSignal,
): Promise<SessionRunResult> {
  // The platform's own totals: the cost includes the session-hour fee. It is
  // final only if the session has stopped.
  const final = await api.retrieveSession(sessionId);
  reportCost(final, onCostSeen);
  const totals: RunTotals = {
    sessionId,
    status: final.status,
    stopped: isStopped(final.status),
    archived: stopping.archived,
    runningAfterFinish: stopping.runningAfterFinish,
    stopInterrupted: stopping.interrupted,
    stopReason: tally.stopReason,
    timedOut,
    listCostUsd: listCostUsd(final),
    budgetUsd: usdFromCents(final.budget?.max_list_cost),
    activeSeconds: final.usage.active_seconds ?? null,
    requests: tally.requests,
    inputTokens: final.usage.input_tokens ?? tally.inputTokens,
    outputTokens: final.usage.output_tokens ?? tally.outputTokens,
    cacheReadTokens: final.usage.cache_read_input_tokens ?? tally.cacheReadTokens,
    cacheCreationTokens:
      final.usage.cache_creation === undefined
        ? tally.cacheCreationTokens
        : (final.usage.cache_creation.ephemeral_5m_input_tokens ?? 0) + (final.usage.cache_creation.ephemeral_1h_input_tokens ?? 0),
    verify: tally.verify,
    verifyRuns: tally.verifyRuns,
    outcome: tally.outcome,
    errors: tally.errors,
    deniedAsks: tally.deniedAsks,
  };
  await onCostKnown?.(totals);
  await writeFile(path.join(runDir, "session.json"), `${JSON.stringify(final, null, 2)}\n`, "utf8");
  // Stopped (the deadline's path, through the abort): booked above, and nothing more is fetched.
  const stopIfAborted = (): void => {
    if (signal !== undefined && isAborted(signal)) throw new RunStoppedError(signal, totals);
  };
  stopIfAborted();
  // Indexing lags the idle event by a second or two, and need not bring every file at once: a list still short of what
  // the review will ask for is looked at again, and after the last look the review says what is missing.
  const expected: ExpectedOutputs = { patches: tally.verify?.commits?.length ?? null, precondition: preconditionExpected };
  let files: OutputFile[] = [];
  for (let look = 1; look <= LISTING_LOOKS; look += 1) {
    stopIfAborted();
    files = await api.listOutputFiles(sessionId);
    if (holdsExpected(files, expected)) break;
    if (look < LISTING_LOOKS) await sleep(LISTING_WAIT_MS);
  }
  // Only what the review reads comes to this machine, under the launcher's names (outputs.ts).
  const plan = planOutputs(files, caps);
  const outputs: string[] = [];
  const outputNames: Record<string, string> = {};
  const refusedOutputs = [...plan.refused];
  // What the run may still bring back, counted on the bytes actually saved, whatever the listing said.
  let room = caps.total;
  for (const { file, localName } of plan.downloads) {
    stopIfAborted();
    const local = path.join(runDir, "outputs", localName);
    try {
      const saved = await api.downloadFile(file.id, local, Math.min(caps.perOutput, room));
      if (saved === "not-downloadable") {
        // The review would read it, so a missing one is a reason, never a quiet gap in the series.
        refusedOutputs.push(`${JSON.stringify(file.filename)} is listed, but the API would not serve it; not downloaded`);
        continue;
      }
    } catch (error) {
      // Past its cap or its deadline: a reason the review rejects on, not a failed run.
      if (error instanceof OutputTooLargeError) refusedOutputs.push(`${JSON.stringify(file.filename)} ran past its size limit while downloading; cut off and removed`);
      else if (error instanceof OutputTimeoutError) refusedOutputs.push(`${JSON.stringify(file.filename)} took longer than ${String(error.minutes)} min to download; abandoned`);
      else throw error;
      continue;
    }
    room -= (await stat(local)).size;
    outputs.push(local);
    outputNames[local] = file.filename;
  }
  return { ...totals, outputs, outputNames, refusedOutputs, leftOutputs: plan.left };
}

/** Idle (waiting for input, spending nothing) or terminated: the platform's cost figure is then final. */
export function isStopped(status: string): boolean {
  return status === "idle" || status === "terminated";
}

/** Hands a readable list cost to `onCostSeen`. */
function reportCost(session: { readonly usage: { readonly list_cost?: unknown } }, onCostSeen: ((listCostUsd: number) => void) | undefined): void {
  const cost = listCostUsd(session);
  if (cost !== null) onCostSeen?.(cost);
}

/** How often, and how far apart, a finished session's files are listed until every one the review needs is there. */
const LISTING_LOOKS = 6;
const LISTING_WAIT_MS = 2000;

const defaultSleep = (ms: number): Promise<void> => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Connections in a row that deliver nothing new before the launcher stops following. */
const MAX_IDLE_CONNECTIONS = 30;
const INTERRUPT_ATTEMPTS = 5;
/** How long an interrupted session gets to stop before it is archived: 18 polls 10 s apart. */
const STOP_POLLS = 18;
const STOP_POLL_MS = 10_000;
const ARCHIVE_ATTEMPTS = 3;
/**
 * The most that stopping a session may take when the platform does not answer,
 * in time limits of one call (CALL_TIMEOUT_MS each, so ten minutes): a quarter
 * of it for the interrupts, half for waiting, and the rest for the archive. When
 * it does answer, the counts above end each step long before.
 */
const STOP_CALL_LIMITS = 10;
/** Waits before each metadata lookup after an unclear create: the API may still be making the session. */
const LOOKUP_WAITS_MS = [0, 5_000, 15_000, 30_000] as const;
/**
 * How long before its create the lookup after an unclear create starts
 * listing sessions: slack for a clock on this machine that runs ahead of the
 * API's, so the session's own created_at still falls inside the listing.
 */
export const LOOKUP_CLOCK_SKEW_MS = 10 * 60_000;
/** How long after the deadline's interrupt the launcher keeps following a session: by default, and at most. */
export const DEFAULT_GRACE_MS = 10 * 60_000;
export const MAX_GRACE_MS = 60 * 60_000;

/**
 * Sends the interrupt, retrying with back-off until `enough` says to stop;
 * false if every attempt failed. One given up because `cut` aborted is no
 * failure to report: the launcher has stopped following, and stopSession sends
 * another if the session still runs.
 */
async function sendInterrupt(
  api: SandboxApi,
  sessionId: string,
  tally: EventTally,
  sleep: (ms: number) => Promise<void>,
  enough: () => boolean,
  cut?: AbortSignal,
): Promise<boolean> {
  for (let attempt = 0; attempt < INTERRUPT_ATTEMPTS; attempt += 1) {
    if (attempt > 0) await sleep(1000 * 2 ** (attempt - 1));
    if (attempt > 0 && enough()) break;
    try {
      await api.sendEvents(sessionId, [{ type: "user.interrupt" }]);
      return true;
    } catch (error) {
      if (cut?.aborted === true) return false;
      tally.errors.push(`interrupt failed: ${describe(error)}`);
    }
  }
  return false;
}

/** What stopping a session took. */
interface Stopping {
  readonly archived: boolean;
  /** The stream had said the session finished, and the platform's first status read said it was still running. */
  readonly runningAfterFinish: boolean;
  /** The launcher's own interrupt, when stopping needed one, reached the session. */
  readonly interrupted: boolean;
}

/**
 * The launcher has stopped following a session (it saw it stop, gave up at the
 * deadline plus the grace period, ran out of reconnects, or hit an error).
 * Before anything is booked, the platform's own status decides: a session it
 * does not report idle or terminated is interrupted again, waited for and, if
 * it still runs, archived. A session that stops without the launcher having
 * seen it stop has its history replayed, so the tally is complete; that replay
 * answers no ask, since a confirmation could wake a session waiting on one.
 * `api` gives up each call after `callMs`, and the whole takes at most
 * STOP_CALL_LIMITS of them and the call under way, so a platform that does not
 * answer cannot hold back the booking. Never throws.
 */
async function stopSession(
  api: SandboxApi,
  sessionId: string,
  tally: EventTally,
  sleep: (ms: number) => Promise<void>,
  log: (line: string) => void,
  callMs: number,
  onCostSeen?: (listCostUsd: number) => void,
): Promise<Stopping> {
  const started = performance.now();
  /** Whether this share of the whole time is used up. */
  const past = (share: number): boolean => performance.now() - started > share * STOP_CALL_LIMITS * callMs;
  /** The platform's status: stopped (and the tally then completed), running, or unknown when the read failed. */
  const read = async (): Promise<"stopped" | "running" | "unknown"> => {
    const status = await api.retrieveSession(sessionId).then(
      (session) => {
        reportCost(session, onCostSeen);
        return session.status;
      },
      (error: unknown) => {
        tally.errors.push(`status check failed: ${describe(error)}`);
        return null;
      },
    );
    if (status === null) return "unknown";
    if (!isStopped(status)) return "running";
    if (!tally.finished) {
      tally.answering = false;
      try {
        await tally.replay(api.listEvents(sessionId));
      } catch (error) {
        tally.errors.push(`history after the stop: ${describe(error)}`);
      }
    }
    return "stopped";
  };
  const first = await read();
  if (first === "stopped") return { archived: false, runningAfterFinish: false, interrupted: false };
  // Only a read that said running counts: a failed read says nothing about the session.
  const runningAfterFinish = tally.finished && first === "running";
  log(`Session ${sessionId} has not been seen to stop; interrupting it again.`);
  const interrupted = await sendInterrupt(api, sessionId, tally, sleep, () => past(0.25));
  for (let poll = 0; poll < STOP_POLLS && (poll === 0 || !past(0.75)); poll += 1) {
    if (poll > 0) await sleep(STOP_POLL_MS);
    if ((await read()) === "stopped") return { archived: false, runningAfterFinish, interrupted };
  }
  for (let attempt = 0; attempt < ARCHIVE_ATTEMPTS && (attempt === 0 || !past(1)); attempt += 1) {
    if (attempt > 0) await sleep(2000 * attempt);
    try {
      await api.archiveSession(sessionId);
      log(`Session ${sessionId} would not stop; archived it.`);
      return { archived: true, runningAfterFinish, interrupted };
    } catch (error) {
      tally.errors.push(`archive failed: ${describe(error)}`);
    }
  }
  return { archived: false, runningAfterFinish, interrupted };
}

/**
 * Creation failed in a way that does not say whether the session exists, and
 * the lookup did not find it: the lookup failed, or a create still in flight
 * may start the session later. One may be running and spending. The message
 * and `runId` give the per-run id its metadata carries (kickoff.md in the run
 * folder holds it too), so the session can be found later.
 */
export class SessionMayExistError extends Error {
  readonly runId: string;
  constructor(message: string, options: { readonly cause: unknown; readonly runId: string }) {
    super(message, { cause: options.cause });
    this.name = "SessionMayExistError";
    this.runId = options.runId;
  }
}

/** Whether the run has been stopped; a function, so the compiler does not keep a first reading of `aborted`, which a signal changes. */
function isAborted(signal: AbortSignal): boolean {
  return signal.aborted;
}

/** What stopped a run, from its abort signal's reason: a signal's name, or "an abort". */
function stoppedBy(signal: AbortSignal): string {
  const reason: unknown = signal.reason;
  return typeof reason === "string" && reason !== "" ? reason : "an abort";
}

/**
 * The run was stopped through its abort signal (a signal to the launcher):
 * before the create, so nothing was created or spent, or after it, once the
 * session was stopped as at the deadline and its cost read and handed to
 * onCostKnown; nothing more is downloaded, and the run is not reviewed. One
 * that came during the review finds nothing left to stop: the review is then
 * finished and kept, and `reviewFile` names it.
 */
export class RunStoppedError extends Error {
  readonly sessionId: string | null;
  constructor(signal: AbortSignal, session: Pick<RunTotals, "sessionId" | "stopped" | "archived"> | null, reviewFile?: string) {
    const by = stoppedBy(signal);
    super(
      session === null
        ? `stopped by ${by} before a session was created; nothing was spent`
        : reviewFile !== undefined
          ? `stopped by ${by} during its review: session ${session.sessionId} is booked, and its record is complete in ${reviewFile}`
          : `stopped by ${by}: session ${session.sessionId} ${
            session.stopped ? "has stopped" : session.archived ? "would not stop, so it was archived" : "had not stopped when its cost was read"
          }; its cost was read, and the run stopped before its review; collect it to review what it left`,
    );
    this.name = "RunStoppedError";
    this.sessionId = session?.sessionId ?? null;
  }
}

async function findSession(api: SandboxApi, metadata: Readonly<Record<string, string>>, createdSince: string): Promise<SessionRef | null> {
  for await (const session of api.listSessions(createdSince)) {
    if (Object.entries(metadata).every(([key, value]) => session.metadata[key] === value)) return { id: session.id, status: session.status };
  }
  return null;
}

/**
 * One create, never retried. Unless the server refused it (isAmbiguousFailure:
 * a 4xx other than 408), a failed create may have made the session anyway (the
 * connection broke or timed out, the server failed, or a 2xx body broke or
 * stalled): it is looked up by its metadata, which carries a per-run id, and
 * followed if found. If it is not found, the failure is a SessionMayExistError,
 * which the launcher charges at the whole budget.
 */
async function createOrFind(
  api: SandboxApi,
  params: SessionCreateParams & { readonly metadata: Readonly<Record<string, string>> & { readonly run: string } },
  sleep: (ms: number) => Promise<void>,
  log: (line: string) => void,
): Promise<SessionRef> {
  const createdSince = new Date(Date.now() - LOOKUP_CLOCK_SKEW_MS).toISOString();
  try {
    return await api.createSession(params);
  } catch (error) {
    if (!isAmbiguousFailure(error)) throw error;
    // describeError: the line is printed as it is, and the error's text came from the network.
    log(`Creating the session failed (${describeError(error)}); looking for it by its metadata before giving up.`);
    let lastLookup: unknown = null;
    for (const wait of LOOKUP_WAITS_MS) {
      if (wait > 0) await sleep(wait);
      try {
        const found = await findSession(api, params.metadata, createdSince);
        if (found !== null) {
          log(`Found session ${found.id}, which the failed create had started.`);
          return found;
        }
        lastLookup = null;
      } catch (lookupError) {
        lastLookup = lookupError;
      }
    }
    const lookup = lastLookup === null ? "no session carries its metadata yet" : `the lookup failed too (${describe(lastLookup)})`;
    const runId = params.metadata.run;
    throw new SessionMayExistError(
      `creating the session failed (${describe(error)}) and ${lookup}; a session may still be running, with run ${runId} in its metadata (kickoff.md in the run folder holds it too)`,
      { cause: error, runId },
    );
  }
}

/** A run's spend, time and download bounds, as a caller passes them to runSession or runSandboxJob. */
export interface RunBounds {
  readonly budgetUsd: number;
  readonly timeoutMinutes: number;
  readonly graceMs?: number | undefined;
  readonly outputCaps?: OutputCaps | undefined;
}

/**
 * Throws a RangeError unless every bound is one the launcher can honour, so a
 * caller's mistake stops the run before anything is read, set up, uploaded or
 * created. The budget is from one cent (the least a session budget takes) to
 * the spec's ceiling (MAX_BUDGET_USD): a NaN would otherwise reach the create
 * as "NaN" cents and leave a ledger line that cannot be written. The time
 * limit is above 0 and at most the spec's ceiling, fractional allowed here,
 * and the grace period from 0 to MAX_GRACE_MS: a NaN, negative or
 * out-of-range delay would make setTimeout fire at once. Output caps, a test
 * seam, are whole numbers of bytes from 1 to OUTPUT_CAPS's, so they can only
 * lower the real caps: a NaN or an infinite cap would switch one off.
 */
export function checkRunBounds(bounds: RunBounds): void {
  const { budgetUsd, timeoutMinutes } = bounds;
  if (!Number.isFinite(budgetUsd) || budgetUsd < 0.01 || budgetUsd > MAX_BUDGET_USD) {
    throw new RangeError(`budgetUsd must be from 0.01 to ${String(MAX_BUDGET_USD)}, not ${String(budgetUsd)}`);
  }
  if (!Number.isFinite(timeoutMinutes) || timeoutMinutes <= 0 || timeoutMinutes > MAX_TIMEOUT_MINUTES) {
    throw new RangeError(`timeoutMinutes must be more than 0 and at most ${String(MAX_TIMEOUT_MINUTES)}, not ${String(timeoutMinutes)}`);
  }
  const graceMs = bounds.graceMs ?? DEFAULT_GRACE_MS;
  if (!Number.isFinite(graceMs) || graceMs < 0 || graceMs > MAX_GRACE_MS) {
    throw new RangeError(`graceMs must be from 0 to ${String(MAX_GRACE_MS)}, not ${String(graceMs)}`);
  }
  const caps = bounds.outputCaps;
  const within = (bytes: number, most: number): boolean => Number.isSafeInteger(bytes) && bytes >= 1 && bytes <= most;
  if (caps !== undefined && !(within(caps.perOutput, OUTPUT_CAPS.perOutput) && within(caps.total, OUTPUT_CAPS.total))) {
    throw new RangeError(
      `outputCaps must be whole numbers of bytes from 1 to ${String(OUTPUT_CAPS.perOutput)} per output and ${String(OUTPUT_CAPS.total)} in all, not ${String(caps.perOutput)} and ${String(caps.total)}`,
    );
  }
}

/**
 * Runs one task in one Managed Agents session and collects what it left. The
 * session is created with its kickoff in `initial_events`, so it is running
 * before the stream opens; every (re)connection therefore reads the history
 * first and drops events it has already seen. However the following ends, a
 * session that has not reported a stop is interrupted, waited for and, if it
 * still runs, archived before the result is read.
 */
export async function runSession(options: SessionRunOptions): Promise<SessionRunResult> {
  const { state, facts, runDir, timeoutMinutes } = options;
  checkRunBounds(options);
  const callMs = options.callTimeoutMs ?? CALL_TIMEOUT_MS;
  // Every call has an end: one that stalls must not hold the run past its limit, or its booking back.
  const api = boundedApi(options.api, callMs);
  const graceMs = options.graceMs ?? DEFAULT_GRACE_MS;
  const log = options.log ?? (() => undefined);
  const sleep = options.sleep ?? defaultSleep;
  const { signal } = options;
  if (signal !== undefined && isAborted(signal)) throw new RunStoppedError(signal, null);
  await mkdir(path.join(runDir, "outputs"), { recursive: true });

  const verifyFileId = await api.uploadFile("verify.mjs", options.verifyScript);
  const taskFileId = await api.uploadFile("task.json", verifyTaskJson(facts));
  const outcome = outcomeFor(facts);
  // `run` makes the metadata unique, so a lookup after an unclear create finds
  // this session and no other; kickoff.md keeps it, so a session that may have
  // started can be found by it later.
  const runId = randomUUID();
  await writeFile(path.join(runDir, "kickoff.md"), `Run id (the session's metadata \`run\`): ${runId}\n\n${outcome.description}\n---\n\n${outcome.rubric}`, "utf8");

  // A stop that came while the inputs uploaded: nothing is created. From the create on, it takes the deadline's path below.
  if (signal !== undefined && isAborted(signal)) throw new RunStoppedError(signal, null);
  options.beforeCreate?.(runId);
  // The time limit counts from here: the session may start with the create, whenever its answer comes.
  const sentAt = performance.now();
  const session = await createOrFind(
    api,
    {
      agent: { type: "agent", id: state.agentId, version: state.agentVersion },
      environment_id: state.environmentId,
      title: options.title,
      metadata: { ...options.metadata, run: runId },
      resources: [
        { type: "file", file_id: verifyFileId, mount_path: "/verify.mjs" },
        { type: "file", file_id: taskFileId, mount_path: "/task.json" },
      ],
      // SDK 0.131's create takes a spend cap but no time limit: a session whose launcher is killed runs until it stops or reaches this budget.
      budget: { type: "limit", max_list_cost: { amount: centsString(options.budgetUsd), currency: "USD" } },
      initial_events: [
        {
          type: "user.define_outcome",
          description: outcome.description,
          rubric: { type: "text", content: outcome.rubric },
          max_iterations: options.maxIterations ?? 2,
        },
      ],
    },
    sleep,
    log,
  );
  const sessionId = session.id;
  options.onSessionCreated?.(sessionId);
  log(`Session ${sessionId} is ${session.status}.`);

  // Aborted when the launcher stops following: what it then waits for (a stream's opening, a page of the history) is cut too.
  const following = new AbortController();
  const followed = boundedApi(options.api, callMs, following.signal);
  const tally = new EventTally(
    path.join(runDir, "events.jsonl"),
    // Nobody is watching: a call that needs a person is denied, with the reason.
    (toolUseEventId) =>
      followed.sendEvents(sessionId, [
        {
          type: "user.tool_confirmation",
          tool_use_id: toolUseEventId,
          result: "deny",
          deny_message: "This run is unattended, so calls that need approval are denied. Find another way or report the blocker.",
        },
      ]),
    log,
  );

  // Set by the timers, read by the loop: kept in one object so the compiler
  // does not narrow them to their first values.
  const run: { timedOut: boolean; giveUp: boolean; current: { close(): void } | null } = { timedOut: false, giveUp: false, current: null };
  /** The deadline's last step: stop following, so stopSession, below, interrupts the session, waits for it and archives it if need be. */
  const stopFollowing = (): void => {
    run.giveUp = true;
    following.abort();
    run.current?.close();
  };
  const left = (ms: number): number => Math.max(0, ms - (performance.now() - sentAt));
  // Interrupt at the deadline (retried); stop waiting a grace period later, whatever happens.
  const interruptTimer = setTimeout(() => {
    run.timedOut = true;
    // From the interrupt on, an ask is left unanswered: a confirmation would wake the interrupted agent.
    tally.answering = false;
    log(`Time limit reached; interrupting ${sessionId}.`);
    void sendInterrupt(followed, sessionId, tally, sleep, () => following.signal.aborted, following.signal);
  }, left(timeoutMinutes * 60_000));
  const giveUpTimer = setTimeout(stopFollowing, left(timeoutMinutes * 60_000 + graceMs));
  // A stop (a signal to the launcher) takes that path at once: no ask is answered from here on, and stopSession does the rest.
  const onAbort = (): void => {
    tally.answering = false;
    log(`Stopped by ${signal === undefined ? "an abort" : stoppedBy(signal)}; stopping ${sessionId} as at the deadline.`);
    stopFollowing();
  };
  signal?.addEventListener("abort", onAbort, { once: true });
  if (signal !== undefined && isAborted(signal)) onAbort();
  // Read through functions: the handler and the timers change these between reads.
  const done = (): boolean => tally.finished || run.giveUp;
  const givenUp = (): boolean => run.giveUp;

  let stopping: Stopping = { archived: false, runningAfterFinish: false, interrupted: false };
  try {
    // Only connections that deliver nothing new count towards the limit; one
    // that delivered events resets it.
    let idleConnections = 0;
    for (let first = true; !done() && idleConnections < MAX_IDLE_CONNECTIONS; first = false) {
      if (!first) await sleep(Math.min(30_000, 1000 * 2 ** Math.min(idleConnections, 5)));
      if (done()) break;
      const before = tally.handled;
      try {
        const stream = await followed.openStream(sessionId);
        run.current = stream;
        try {
          await tally.replay(followed.listEvents(sessionId));
          if (!done()) {
            for await (const event of stream.events) {
              await tally.handle(event);
              if (done()) break;
            }
          }
        } finally {
          stream.close();
        }
      } catch (error) {
        if (!givenUp()) tally.errors.push(`stream: ${describe(error)}`);
      } finally {
        run.current = null;
      }
      idleConnections = tally.handled > before ? 0 : idleConnections + 1;
    }
  } finally {
    signal?.removeEventListener("abort", onAbort);
    clearTimeout(interruptTimer);
    clearTimeout(giveUpTimer);
    following.abort();
    // Even a session the stream said had stopped is checked: one the platform still reports running is stopped too.
    stopping = await stopSession(api, sessionId, tally, sleep, log, callMs, options.onCostSeen);
  }

  const preconditionExpected = facts.task.precondition !== undefined;
  return finishRun(api, sessionId, runDir, tally, run.timedOut, stopping, sleep, preconditionExpected, options.outputCaps, options.onCostKnown, options.onCostSeen, signal);
}

/**
 * Rebuilds a finished session's result from its history and fetches its
 * outputs again, without starting anything: for a run whose launcher stopped
 * after the session did (as the A4 trial's did, on an output it could not
 * download). `folder` is an empty one of the caller's: everything is written
 * there, and nothing of an earlier record is touched. `beforeDownload` hears
 * what the verifier reported before any output is fetched, and may refuse.
 */
export async function recollectSession(options: {
  readonly api: SandboxApi;
  readonly sessionId: string;
  readonly folder: string;
  readonly preconditionExpected: boolean;
  readonly beforeDownload: (verify: VerifyReport | null) => void;
  readonly log?: ((line: string) => void) | undefined;
  readonly sleep?: ((ms: number) => Promise<void>) | undefined;
}): Promise<SessionRunResult> {
  const { sessionId, folder } = options;
  const api = boundedApi(options.api);
  await mkdir(path.join(folder, "outputs"), { recursive: true });
  const tally = new EventTally(path.join(folder, "events.jsonl"), () => Promise.resolve(), options.log ?? (() => undefined));
  await tally.replay(api.listEvents(sessionId));
  if (!tally.finished) throw new Error(`session ${sessionId} has not stopped; nothing to collect yet`);
  options.beforeDownload(tally.verify);
  const stopping: Stopping = { archived: false, runningAfterFinish: false, interrupted: false };
  return finishRun(api, sessionId, folder, tally, false, stopping, options.sleep ?? defaultSleep, options.preconditionExpected);
}
