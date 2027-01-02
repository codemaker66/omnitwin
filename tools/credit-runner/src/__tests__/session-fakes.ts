// Events, specs and folders that several test files share: what a session's
// history holds, and a work folder with a ledger beside it.
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type {
  BetaManagedAgentsAgentToolResultEvent,
  BetaManagedAgentsAgentToolUseEvent,
  BetaManagedAgentsSessionStatusIdleEvent,
  BetaManagedAgentsSessionStatusRunningEvent,
  BetaManagedAgentsSpanModelRequestEndEvent,
} from "@anthropic-ai/sdk/resources/beta/sessions/events";
import type { SandboxApi, SessionEvent } from "../sandbox/api.js";
import { VERIFY_COMMAND } from "../sandbox/brief.js";
import { type JobOptions, type JobRecord, type LauncherConfig, runSandboxJob } from "../sandbox/launcher.js";
import { parseTask, type Task } from "../task.js";
import { PROJECT_RULES } from "./fake-api.js";
import { PAGE_CHECK, PAGE_CHECK_TEST, type PatchFixture } from "./patch-fixture.js";

const AT = "2026-12-05T10:00:00.000Z";

/** The sleep seam: back-off and polls take no time. */
export const instant = (): Promise<void> => Promise.resolve();

export function running(id: string): BetaManagedAgentsSessionStatusRunningEvent {
  return { id, type: "session.status_running", processed_at: AT };
}

export function idle(id: string): BetaManagedAgentsSessionStatusIdleEvent {
  return { id, type: "session.status_idle", processed_at: AT, stop_reason: { type: "end_turn" }, stop_details: null };
}

export function modelEnd(id: string): BetaManagedAgentsSpanModelRequestEndEvent {
  return {
    id,
    type: "span.model_request_end",
    processed_at: AT,
    is_error: false,
    model_request_start_id: `${id}-start`,
    model_usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
  };
}

function bash(id: string, command: string): BetaManagedAgentsAgentToolUseEvent {
  return { id, type: "agent.tool_use", processed_at: AT, name: "bash", input: { command }, evaluated_permission: "allow" };
}

function toolResult(id: string, toolUseId: string, text: string): BetaManagedAgentsAgentToolResultEvent {
  return { id, type: "agent.tool_result", processed_at: AT, tool_use_id: toolUseId, content: [{ type: "text", text }] };
}

/** A spec file's text; `extra` adds or replaces frontmatter keys, and null leaves one out. */
export function specText(extra: Readonly<Record<string, string | null>> = {}): string {
  const keys: Record<string, string | null> = {
    id: "robots-wildcards",
    title: "Match robots.txt wildcards in linear time",
    budget_usd: "4.5",
    timeout_minutes: "60",
    acceptance: '"pnpm test"',
    ...extra,
  };
  const lines = Object.entries(keys).filter((entry): entry is [string, string] => entry[1] !== null);
  return ["---", ...lines.map(([key, value]) => `${key}: ${value}`), "---", "Replace the regex."].join("\n");
}

export function taskOf(extra: Readonly<Record<string, string | null>> = {}): Task {
  return parseTask(specText(extra), "robots.md");
}

/** The history of a session that ran the verifier on `from` and went idle; `verify` changes fields of the verifier's line. */
export function finishedEvents(from: PatchFixture, verify: Readonly<Record<string, unknown>> = {}): SessionEvent[] {
  const line = {
    ok: true,
    taskId: "robots-wildcards",
    baseSha: from.base,
    head: from.head,
    commits: from.commits,
    problems: [],
    flags: [],
    changed: [`M ${PAGE_CHECK}`, `M ${PAGE_CHECK_TEST}`],
    base: { mode: "revert-source", exitCode: 1, timedOut: false, tail: "1 failed" },
    ...verify,
  };
  return [running("e1"), modelEnd("e2"), bash("e3", VERIFY_COMMAND), toolResult("e4", "e3", `VERIFY_RESULT ${JSON.stringify(line)}\n`), idle("e5")];
}

/** A session's outputs for a fixture, as the Files API lists them: the inputs' copies (never served), then what the agent left. */
export function outputsOf(from: PatchFixture): Record<string, string | null> {
  return { "verify.mjs": null, "task.json": null, ...from.patches, "diff.patch": from.diff, "report.md": "## Summary\nFixed.\n" };
}

/** Temporary folders, removed together (in an afterEach). */
export function tempFolders(prefix: string): { readonly make: () => Promise<string>; readonly removeAll: () => Promise<void> } {
  const made: string[] = [];
  return {
    make: async () => {
      const folder = await mkdtemp(path.join(tmpdir(), prefix));
      made.push(folder);
      return folder;
    },
    removeAll: async () => {
      for (const folder of made.splice(0)) await rm(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    },
  };
}

/** A launcher's config with its work folder (not made yet) and its ledger under `root`; `ledger` is the ledger's text, null for no file. */
export async function configIn(root: string, ledger: string | null = null, extra: Partial<LauncherConfig> = {}): Promise<LauncherConfig> {
  const config: LauncherConfig = { workRoot: path.join(root, "work"), ledgerFile: path.join(root, "ledger.jsonl"), lane: "sandbox", laneCapUsd: 110, orgCapUsd: 190, ...extra };
  if (ledger !== null) await writeFile(config.ledgerFile, ledger);
  return config;
}

/** Runs one job against `api`, with no wait taking any time. */
export function runJob(api: SandboxApi, config: LauncherConfig, extra: Partial<JobOptions> = {}): Promise<JobRecord> {
  return runSandboxJob({
    api,
    config,
    task: taskOf(),
    job: "trial-1",
    budgetUsd: 4.5,
    timeoutMinutes: 60,
    baseSha: "b".repeat(40),
    projectRules: PROJECT_RULES,
    verifyScript: "// verify",
    sleep: instant,
    ...extra,
  });
}

/** One ledger line's text. */
export function ledgerLine(fields: Readonly<Record<string, unknown>>): string {
  return `${JSON.stringify({ ts: "2026-12-01T09:00:00.000Z", lane: "sandbox", job: "trial-1:x", model: "m", requests: 3, inputTokens: 10, outputTokens: 5, costUsd: 1, batchId: null, ...fields })}\n`;
}

/** Every ledger line, parsed; none when there is no file. */
export async function ledgerLines(file: string): Promise<Record<string, unknown>[]> {
  const text = await readFile(file, "utf8").catch(() => "");
  return text
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}
