import type {
  BetaManagedAgentsAgentMessageEvent,
  BetaManagedAgentsAgentToolResultEvent,
  BetaManagedAgentsAgentToolUseEvent,
  BetaManagedAgentsSessionStatusIdleEvent,
  BetaManagedAgentsSessionStatusRunningEvent,
  BetaManagedAgentsSessionStatusTerminatedEvent,
  BetaManagedAgentsSpanModelRequestEndEvent,
  BetaManagedAgentsSpanOutcomeEvaluationEndEvent,
  BetaManagedAgentsUserToolConfirmationEvent,
} from "@anthropic-ai/sdk/resources/beta/sessions/events";
import type { SessionEvent } from "../sandbox/api.js";
import { VERIFY_COMMAND } from "../sandbox/brief.js";
import { HEAD } from "./fake-api.js";
import { PAGE_CHECK, PAGE_CHECK_TEST, type PatchFixture } from "./patch-fixture.js";

/** Session events as the platform sends them, shared by the launcher's and the night shift's tests. */
export const AT = "2030-01-01T10:00:00.000Z";

export function running(id: string): BetaManagedAgentsSessionStatusRunningEvent {
  return { id, type: "session.status_running", processed_at: AT };
}

export function modelEnd(id: string, input: number, output: number, cacheRead: number, cacheWrite: number): BetaManagedAgentsSpanModelRequestEndEvent {
  return {
    id,
    type: "span.model_request_end",
    processed_at: AT,
    is_error: false,
    model_request_start_id: `${id}-start`,
    model_usage: { input_tokens: input, output_tokens: output, cache_read_input_tokens: cacheRead, cache_creation_input_tokens: cacheWrite },
  };
}

export function bash(id: string, command: string, permission: "allow" | "ask" = "allow", at: string = AT): BetaManagedAgentsAgentToolUseEvent {
  return { id, type: "agent.tool_use", processed_at: at, name: "bash", input: { command }, evaluated_permission: permission };
}

export function toolResult(id: string, toolUseId: string, text: string): BetaManagedAgentsAgentToolResultEvent {
  return { id, type: "agent.tool_result", processed_at: AT, tool_use_id: toolUseId, content: [{ type: "text", text }] };
}

export function agentMessage(id: string, text: string, at: string = AT): BetaManagedAgentsAgentMessageEvent {
  return { id, type: "agent.message", processed_at: at, content: [{ type: "text", text }] };
}

/** An answer to an approval ask, as the history holds it once it arrived. */
export function confirmation(id: string, toolUseId: string, result: "allow" | "deny" = "deny"): BetaManagedAgentsUserToolConfirmationEvent {
  return { id, type: "user.tool_confirmation", processed_at: AT, tool_use_id: toolUseId, result };
}

export function graded(id: string, result: string): BetaManagedAgentsSpanOutcomeEvaluationEndEvent {
  return {
    id,
    type: "span.outcome_evaluation_end",
    processed_at: AT,
    result,
    explanation: "All criteria met.",
    iteration: 0,
    outcome_evaluation_start_id: `${id}-start`,
    outcome_id: "outc_1",
    usage: { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
  };
}

type IdleStop = BetaManagedAgentsSessionStatusIdleEvent["stop_reason"];

/** The session went idle: a stop reason by name ("end_turn", "retries_exhausted", ...) or whole, as for requires_action. */
export function idle(id: string, stopReason: IdleStop | Exclude<IdleStop["type"], "requires_action"> = "end_turn"): BetaManagedAgentsSessionStatusIdleEvent {
  return { id, type: "session.status_idle", processed_at: AT, stop_reason: typeof stopReason === "string" ? { type: stopReason } : stopReason, stop_details: null };
}

export function terminated(id: string): BetaManagedAgentsSessionStatusTerminatedEvent {
  return { id, type: "session.status_terminated", processed_at: AT };
}

/** The agent is blocked on these tool_use events until someone answers. */
export function waitingOn(id: string, eventIds: string[]): BetaManagedAgentsSessionStatusIdleEvent {
  return idle(id, { type: "requires_action", event_ids: eventIds });
}

/** A passing verifier line with no fixture behind it: enough for tests that only follow a session. */
export const verifyOk = JSON.stringify({
  ok: true,
  head: HEAD,
  problems: [],
  changed: ["M packages/api/src/services/page-check.ts", "M packages/api/src/__tests__/page-check.test.ts"],
});

/** The verifier's line for a fixture: what the real verify.mjs prints for that branch. */
export function verifyLine(fixture: PatchFixture, overrides: Record<string, unknown> = {}): string {
  return `VERIFY_RESULT ${JSON.stringify({
    ok: true,
    head: fixture.head,
    commits: fixture.commits,
    problems: [],
    flags: [],
    changed: [`M ${PAGE_CHECK}`, `M ${PAGE_CHECK_TEST}`],
    base: { mode: "revert-source", exitCode: 1, timedOut: false, tail: "expected true to be false\n1 failed" },
    ...overrides,
  })}`;
}

/**
 * A session that runs the verifier as a call of its own, is graded satisfied
 * and goes idle. With a fixture, the verifier's line names that fixture's
 * commits, so the review can hold its patches against it; without one, the
 * line is verifyOk.
 */
export function happyEvents(fixture: PatchFixture | null = null, options: { command?: string; output?: string; end?: SessionEvent } = {}): SessionEvent[] {
  const line = fixture === null ? `noise\nVERIFY_RESULT ${verifyOk}\n` : `${verifyLine(fixture)}\n`;
  return [
    running("e1"),
    modelEnd("e2", 100, 50, 1000, 200),
    bash("e3", options.command ?? VERIFY_COMMAND),
    toolResult("e4", "e3", options.output ?? line),
    modelEnd("e5", 10, 5, 2000, 0),
    graded("e6", "satisfied"),
    options.end ?? idle("e7"),
  ];
}

/** A session's outputs for a fixture, as the Files API lists them. An override of null is listed but not served; undefined leaves it out. */
export function outputsOf(fixture: PatchFixture, overrides: Record<string, string | null | undefined> = {}): Record<string, string | null> {
  const all = { "verify.mjs": null, ...fixture.patches, "diff.patch": fixture.diff, "report.md": "## Summary\nFixed.\n", "precondition.json": '{"ok":true}\n', ...overrides };
  return Object.fromEntries(Object.entries(all).filter((entry): entry is [string, string | null] => entry[1] !== undefined));
}
