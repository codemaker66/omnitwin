import { mkdir, open, readFile, rm, stat } from "node:fs/promises";
import path from "node:path";
import type { EnvironmentCreateParams } from "@anthropic-ai/sdk/resources/beta/environments/environments";
import type { SessionCreateParams } from "@anthropic-ai/sdk/resources/beta/sessions/sessions";
import { APIError } from "@anthropic-ai/sdk";
import { z } from "zod";
import { replaceFile } from "../../atomic-file.js";
import type { OutputFile, SandboxApi } from "../../sandbox/api.js";
import { REPO_DIR, REPO_URL, sandboxSystemPrompt } from "../../sandbox/brief.js";
import { MAX_OUTPUTS_TOTAL_BYTES, type OutputCaps, OutputTimeoutError, OutputTooLargeError } from "../../sandbox/outputs.js";
import { type FollowResult, finishSession, followOnce, listCostUsd, stopFollowedSession } from "../../sandbox/session.js";
import { ensureSandbox, environmentParams, readState } from "../../sandbox/setup.js";
import { describeError } from "../../task.js";
import { appendLedger, readLedger } from "../ledger.js";
import { currentCycle } from "../pots.js";
import type { Pot, ShiftSettings } from "../settings.js";
import { costOf, isCreditGone, isOutsideFailure } from "../steps.js";

/**
 * A one-off with real spend: can the cloud sandbox render the web app's
 * screenshots the way CI does? One session, no verifier, no outcome, no
 * credential. Nothing calls runFramesTrial except the operator's own command,
 * and only once the owner has confirmed a pot.
 */

export const FRAMES_ENVIRONMENT_NAME = "venviewer-frames-trial";
export const FRAMES_BUDGET_CENTS = 300;
export const FRAMES_TIME_LIMIT_MINUTES = 30;
export const FRAMES_GRACE_MINUTES = 10;
const POLL_MS = 15_000;

const EXTRA_HOSTS = ["cdn.playwright.dev", "playwright.download.prss.microsoft.com", "archive.ubuntu.com", "security.ubuntu.com"] as const;

/** The launcher's environment with four more hosts: Playwright's browser download and Ubuntu's packages. */
export function framesEnvironmentParams(): EnvironmentCreateParams {
  const base = environmentParams();
  const { config } = base;
  if (config?.type !== "cloud" || config.networking?.type !== "limited") throw new Error("the launcher's environment is no longer limited; the frames trial will not widen it");
  const hosts = config.networking.allowed_hosts ?? [];
  return {
    ...base,
    name: FRAMES_ENVIRONMENT_NAME,
    description: "Venviewer frames trial: public repo only, no credentials, limited egress plus Playwright and Ubuntu mirrors.",
    config: { ...config, networking: { ...config.networking, allowed_hosts: [...hosts, ...EXTRA_HOSTS] } },
    metadata: { lane: "trial" },
  };
}

const SIZES = [
  [1366, 641],
  [1536, 704],
  [1920, 953],
] as const;
const PAGES = ["/pricing", "/privacy"] as const;

/** The six frames the kickoff asks for, one per page and size, by the name it gives each (pricing-1366x641.png...). */
export const FRAME_NAMES: readonly string[] = PAGES.flatMap((page) => SIZES.map(([w, h]) => `${page.slice(1)}-${String(w)}x${String(h)}.png`));
/** The largest one frame may be: a full-viewport PNG of these pages is a few MiB at most. */
export const MAX_FRAME_BYTES = 8 * 1024 * 1024;
/** The trial's caps: one frame, and the six together (within the launcher's own total for a run). */
export const FRAME_CAPS: OutputCaps = { perOutput: MAX_FRAME_BYTES, total: Math.min(FRAME_NAMES.length * MAX_FRAME_BYTES, MAX_OUTPUTS_TOTAL_BYTES) };
/** The folder in the trial's run folder the frames are saved in. */
export const FRAMES_FOLDER = "frames";
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export interface FramePlan {
  /** Each frame found, saved under its name from FRAME_NAMES (never the listing's), in FRAME_NAMES's order. */
  readonly downloads: readonly { readonly file: OutputFile; readonly localName: string }[];
  /** Why a listed frame was not downloaded. */
  readonly refused: readonly string[];
  /** The frames the listing does not hold. */
  readonly missing: readonly string[];
}

/** The last segment of an output's name, whichever separator the listing uses. */
const baseName = (filename: string): string => filename.replace(/\\/gu, "/").split("/").filter((part) => part !== "").pop() ?? "";

/**
 * The trial's own output plan. The launcher's planOutputs brings back only a
 * run's patches, which the review reads, so it leaves every PNG in the
 * sandbox. Here only the six frames come back: each found by its exact name in
 * whatever folder the listing puts it, saved under that name from FRAME_NAMES,
 * and capped as the patch outputs are. A frame listed twice, or with a size
 * that is invalid, over its cap or past the total, is refused before anything
 * is downloaded; every other output stays in the sandbox.
 */
export function planFrames(files: readonly OutputFile[], caps: OutputCaps = FRAME_CAPS): FramePlan {
  const downloads: { file: OutputFile; localName: string }[] = [];
  const refused: string[] = [];
  const missing: string[] = [];
  let total = 0;
  for (const name of FRAME_NAMES) {
    const found = files.filter((file) => baseName(file.filename) === name);
    const file = found[0];
    if (file === undefined) {
      missing.push(name);
      continue;
    }
    if (found.length > 1) refused.push(`${String(found.length)} files named ${name} came back; none was downloaded`);
    else if (!Number.isSafeInteger(file.sizeBytes) || file.sizeBytes < 0) refused.push(`${name} is listed with an invalid size (${String(file.sizeBytes)}); not downloaded`);
    else if (file.sizeBytes > caps.perOutput) refused.push(`${name} is listed at ${String(file.sizeBytes)} bytes, over the ${String(caps.perOutput)}-byte limit for one frame; not downloaded`);
    else if (total + file.sizeBytes > caps.total) refused.push(`${name} would take the frames past ${String(caps.total)} bytes; not downloaded`);
    else {
      total += file.sizeBytes;
      downloads.push({ file, localName: name });
    }
  }
  return { downloads, refused, missing };
}

/** Whether `file` starts as every PNG image does. */
async function isPng(file: string): Promise<boolean> {
  const handle = await open(file, "r");
  try {
    const head = Buffer.alloc(PNG_SIGNATURE.length);
    const { bytesRead } = await handle.read(head, 0, head.length, 0);
    return bytesRead === head.length && head.equals(PNG_SIGNATURE);
  } finally {
    await handle.close();
  }
}

export interface FramesBack {
  /** The frames saved on this machine, as paths in the run folder. */
  readonly frames: readonly string[];
  readonly refused: readonly string[];
  readonly missing: readonly string[];
}

/**
 * Downloads what planFrames plans into `<runDir>/frames`, each cut off at its
 * cap and at what the total leaves, as finishSession downloads a run's
 * patches. A frame the API will not serve, one that runs past its limit or its
 * deadline, one whose download fails in any other way, and one that is not a
 * PNG image is refused and removed; the others still come back.
 */
async function bringBackFrames(api: SandboxApi, sessionId: string, runDir: string, caps: OutputCaps): Promise<FramesBack> {
  const plan = planFrames(await api.listOutputFiles(sessionId), caps);
  const folder = path.join(runDir, FRAMES_FOLDER);
  await mkdir(folder, { recursive: true });
  const frames: string[] = [];
  const refused = [...plan.refused];
  let room = caps.total;
  for (const { file, localName } of plan.downloads) {
    const local = path.join(folder, localName);
    try {
      if ((await api.downloadFile(file.id, local, Math.min(caps.perOutput, room))) === "not-downloadable") {
        refused.push(`${localName} is listed, but the API would not serve it; not downloaded`);
        continue;
      }
    } catch (error) {
      if (error instanceof OutputTooLargeError) refused.push(`${localName} ran past its size limit while downloading; cut off and removed`);
      else if (error instanceof OutputTimeoutError) refused.push(`${localName} took longer than ${String(error.minutes)} min to download; abandoned`);
      else {
        await rm(local, { force: true });
        refused.push(`${localName} could not be downloaded (${describeError(error)}); not brought back`);
      }
      continue;
    }
    if (!(await isPng(local))) {
      await rm(local, { force: true });
      refused.push(`${localName} came back but is not a PNG image; removed`);
      continue;
    }
    room -= (await stat(local)).size;
    frames.push(local);
  }
  return { frames, refused, missing: plan.missing };
}

/** What the session is asked to do, as one plain message. */
export function framesKickoff(): string {
  const sizes = SIZES.map(([w, h]) => `${String(w)} by ${String(h)}`).join(", ");
  return [
    "This is a one-off trial. Find out whether this sandbox can render the web app's screenshots the way CI does.",
    "",
    "1. Clone the repository and check out origin/master:",
    `   git clone ${REPO_URL} ${REPO_DIR} && cd ${REPO_DIR} && git checkout origin/master`,
    "2. pnpm install --frozen-lockfile",
    "3. pnpm --filter @omnitwin/types build",
    "4. pnpm --filter @omnitwin/web exec playwright install --with-deps chromium",
    "5. Write a throwaway spec under packages/web/e2e/ that runs with the repository's own Playwright config (do not write a config of your own),",
    `   visits ${PAGES.join(" and ")} at each of these viewport sizes (width by height): ${sizes},`,
    "   and saves one full-viewport PNG per page and size into /mnt/session/outputs/, named exactly:",
    `   ${FRAME_NAMES.join(", ")}.`,
    "   That is six files; the trial brings back files of those names only.",
    "This trial overrides your standing rule to commit your work: here, commit nothing and leave the working tree as it is.",
    "6. Do not commit, push or change any other file. Finish by listing the six files and, for any step that failed, the exact command and the last lines of its output.",
  ].join("\n");
}

export interface FramesSessionInput {
  readonly agentId: string;
  readonly agentVersion: number;
  readonly environmentId: string;
  readonly title: string;
}

/** A plain user message and a $3 budget: no verifier upload, no outcome. */
export function framesSessionParams(input: FramesSessionInput): SessionCreateParams {
  return {
    agent: { type: "agent", id: input.agentId, version: input.agentVersion },
    environment_id: input.environmentId,
    title: input.title,
    metadata: { lane: "trial", job: "frames-trial" },
    budget: { type: "limit", max_list_cost: { amount: String(FRAMES_BUDGET_CENTS), currency: "USD" } },
    initial_events: [{ type: "user.message", content: [{ type: "text", text: framesKickoff() }] }],
  };
}

const envStateSchema = z.object({ environmentId: z.string().min(1) });

async function readEnvironmentId(file: string): Promise<string | null> {
  try {
    return envStateSchema.parse(JSON.parse(await readFile(file, "utf8"))).environmentId;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return null;
    throw error;
  }
}

/** The trial's own environment: created once, then reused from its state file. */
async function ensureFramesEnvironment(api: SandboxApi, file: string, log: (line: string) => void): Promise<string> {
  const known = await readEnvironmentId(file);
  if (known !== null) {
    const environment = await api.retrieveEnvironment(known);
    if (environment.archived_at !== null) throw new Error(`environment ${known} is archived; remove ${file} to create a new one`);
    return known;
  }
  const created = await api.createEnvironment(framesEnvironmentParams());
  await mkdir(path.dirname(file), { recursive: true });
  await replaceFile(file, `${JSON.stringify({ environmentId: created.id }, null, 2)}\n`);
  log(`Created environment ${created.id}.`);
  return created.id;
}

export interface FramesTrialDeps {
  readonly settings: ShiftSettings;
  readonly pot: Pot;
  readonly now: () => Date;
  readonly log: (line: string) => void;
  /**
   * Builds the pot's client. The trial has no client of its own: the shift
   * command hands it keyFileApi, so its key is read under the same checks and
   * its client has the same limits as every other shift client.
   */
  readonly apiFor: (pot: Pot) => Promise<SandboxApi>;
  readonly sleep?: (ms: number) => Promise<void>;
}

export interface FramesTrialResult {
  /** The frames brought back, as paths in the trial's run folder (FRAME_NAMES's order). */
  readonly frames: readonly string[];
  /** Why a frame the sandbox listed was not brought back. */
  readonly refusedFrames: readonly string[];
  /** The frames the sandbox did not leave. */
  readonly missingFrames: readonly string[];
  readonly costCents: number;
  readonly minutes: number;
  /** False when the grace period ran out and the session was given up on. */
  readonly finished: boolean;
  /** True when the 30-minute interrupt was sent. */
  readonly timedOut: boolean;
}

const defaultSleep = (ms: number): Promise<void> => new Promise<void>((resolve) => setTimeout(resolve, ms));

const stampOf = (when: Date): string => when.toISOString().replace(/[-:]/gu, "").replace(/\.\d+Z$/u, "Z");

/**
 * Reserves $3 in the shift's ledger, makes one session, follows it by polling
 * (interrupt at 30 minutes, give up 10 minutes later), settles at the
 * platform's figure, then brings back the six frames under the trial's own
 * output plan (planFrames) and returns them, with any refused or missing. If the create
 * certainly made no session the reservation is released; any failure after
 * the create and before the settle stops the session and settles it at the
 * whole budget or more. Once the session is booked, frames that cannot be
 * brought back are named among the refused, and the trial still returns the
 * booked figure; an error names the figure the ledger holds for the session.
 */
export async function runFramesTrial(deps: FramesTrialDeps): Promise<FramesTrialResult> {
  const { settings, pot, log } = deps;
  const sleep = deps.sleep ?? defaultSleep;
  const started = deps.now(); // names the run only; the time limit starts at the create
  const stamp = stampOf(started);
  const job = `frames-trial-${stamp}`;
  const runDir = path.join(settings.workRoot, "trials", "frames", stamp);
  const ledgerFile = path.join(settings.workRoot, "ledger.jsonl");
  const cycle = currentCycle(pot, started).start;
  await mkdir(runDir, { recursive: true });

  const api = await deps.apiFor(pot);

  // The pot's agent is reused as it is: its state file, if present, is read and left alone.
  const stateFile = path.join(settings.workRoot, "state", `${pot.id}.json`);
  const known = await readState(stateFile);
  const state = known ?? (await ensureSandbox(api, stateFile, sandboxSystemPrompt(""), log));
  const environmentId = await ensureFramesEnvironment(api, path.join(settings.workRoot, "state", `${pot.id}-frames-env.json`), log);

  const base = { v: 2 as const, pot: pot.id, cycle, job };
  await appendLedger(ledgerFile, { ...base, kind: "reserve", ts: deps.now().toISOString(), amountCents: FRAMES_BUDGET_CENTS });
  let sessionId: string;
  try {
    const session = await api.createSession(
      framesSessionParams({ agentId: state.agentId, agentVersion: state.agentVersion, environmentId, title: `Frames trial ${stamp}` }),
    );
    sessionId = session.id;
  } catch (error) {
    // Only a 429 and a spent-credit error certainly made no session; any other failure may have.
    if (isCreditGone(error) || (error instanceof APIError && error.status === 429)) {
      await appendLedger(ledgerFile, { ...base, kind: "release", ts: deps.now().toISOString() });
    } else {
      log(`The create failed in a way that may have made a session; the reserve for ${job} stays open.`);
    }
    throw new Error(`frames trial: creating the session for pot ${pot.id} failed: ${describeError(error)}`, { cause: error });
  }
  const sessionStarted = deps.now();
  log(`Session ${sessionId} started (agent version ${String(state.agentVersion)}).`);

  /** Books the session once, and returns what the ledger holds for it: an earlier line's figure, if one is there. */
  const settle = async (costCents: number, costKnown: boolean, result: { requests: number; inputTokens: number; outputTokens: number } | null): Promise<number> => {
    const ledger = await readLedger(ledgerFile);
    const booked = ledger.lines.find((line) => line.kind === "settle" && line.job === job && line.sessionId === sessionId);
    if (booked?.kind === "settle") return booked.costCents;
    await appendLedger(ledgerFile, {
      ...base,
      kind: "settle",
      ts: deps.now().toISOString(),
      sessionId,
      costCents,
      costKnown,
      model: "unknown",
      requests: result?.requests ?? 0,
      inputTokens: result?.inputTokens ?? 0,
      outputTokens: result?.outputTokens ?? 0,
    });
    return costCents;
  };

  try {
    const interruptAt = sessionStarted.getTime() + FRAMES_TIME_LIMIT_MINUTES * 60_000;
    const giveUpAt = interruptAt + FRAMES_GRACE_MINUTES * 60_000;
    let interrupted = false;
    const denied: string[] = [];
    let follow: FollowResult | null = null;
    for (;;) {
      try {
        follow = await followOnce(api, sessionId, runDir, denied);
        denied.push(...follow.newlyDenied);
      } catch (error) {
        if (!isOutsideFailure(error)) throw error;
        log(`Following ${sessionId} failed, trying again at the next poll: ${describeError(error)}`);
      }
      if (follow?.finished === true || deps.now().getTime() >= giveUpAt) break;
      if (!interrupted && deps.now().getTime() >= interruptAt) {
        try {
          await api.sendEvents(sessionId, [{ type: "user.interrupt" }]);
          interrupted = true;
          log("Time limit reached; interrupted.");
        } catch (error) {
          if (!isOutsideFailure(error)) throw error;
          log(`The interrupt failed, trying again at the next poll: ${describeError(error)}`);
        }
      }
      await sleep(POLL_MS);
    }
    if (follow === null) throw new Error("the session could never be followed");

    // The launcher's stop: a session the platform still reports running is interrupted again, waited for and
    // archived. Its history is then read once more, answering no ask (a confirmation could wake it).
    const stop = await stopFollowedSession(api, sessionId, { finished: follow.finished, sleep, log });
    const last = await followOnce(api, sessionId, runDir, denied, { answering: false });
    const result = await finishSession(api, sessionId, runDir, { ...last, errors: [...last.errors, ...stop.errors] }, interrupted, sleep, stop);
    const { costCents, costKnown } = costOf({ budgetCents: FRAMES_BUDGET_CENTS }, result, last.finished);
    const bookedCents = await settle(costCents, costKnown, result);
    const minutes = Math.round(((deps.now().getTime() - sessionStarted.getTime()) / 60_000) * 10) / 10;
    // Booked first: the frames come back after, under the trial's own plan (finishSession brings back only patches).
    // The session is booked and stopped by now: frames that cannot come back are named, and the run is not failed for them.
    let back: FramesBack;
    try {
      back = await bringBackFrames(api, sessionId, runDir, FRAME_CAPS);
    } catch (error) {
      back = { frames: [], refused: [`the frames could not be brought back after the session was booked at ${String(bookedCents)} cents: ${describeError(error)}`], missing: [] };
    }
    log(`Frames trial: ${String(back.frames.length)} of ${String(FRAME_NAMES.length)} frame(s), booked at ${String(bookedCents)} cents, ${String(minutes)} minutes.`);
    return { frames: back.frames, refusedFrames: back.refused, missingFrames: back.missing, costCents: bookedCents, minutes, finished: last.finished, timedOut: interrupted };
  } catch (error) {
    // Stop it first (the launcher's stop: interrupt, status reads, archive; it never throws), so a session the trial
    // can no longer follow does not run on to its budget.
    const stop = await stopFollowedSession(api, sessionId, { finished: false, sleep, log });
    if (stop.errors.length > 0) log(`Stopping ${sessionId} reported: ${stop.errors.join("; ")}`);
    // Never leave the reserve open or the session unaccounted for: count at least the whole budget.
    let settledAt = FRAMES_BUDGET_CENTS;
    try {
      const usd = listCostUsd(await api.retrieveSession(sessionId));
      settledAt = Math.max(FRAMES_BUDGET_CENTS, usd === null ? 0 : Math.round(usd * 100));
    } catch {
      // the platform's figure is unavailable; the whole budget stands
    }
    // What the ledger holds for the session: this figure, or the one a settle before the failure wrote.
    let booked: string;
    try {
      booked = `it is booked at ${String(await settle(settledAt, false, null))} cents`;
    } catch (settleError) {
      log(`Could not settle ${job}: ${describeError(settleError)}`);
      booked = `it could not be booked (${describeError(settleError)}), so its reserve of ${String(FRAMES_BUDGET_CENTS)} cents stays open`;
    }
    log(`Frames trial stopped after creating ${sessionId}: ${describeError(error)}`);
    throw new Error(`frames trial: session ${sessionId} was created, then ${describeError(error)}; ${booked}; the trial reports no frames`, { cause: error });
  }
}
