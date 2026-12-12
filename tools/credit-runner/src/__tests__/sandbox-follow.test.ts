import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { InternalServerError } from "@anthropic-ai/sdk";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SessionEvent } from "../sandbox/api.js";
import { VERIFY_COMMAND } from "../sandbox/brief.js";
import { finishSession, followOnce, runSession, SessionMayExistError, startSession } from "../sandbox/session.js";
import { parseTask } from "../task.js";
import { agentMessage, bash, confirmation, happyEvents, idle, modelEnd, running, waitingOn } from "./events.js";
import { FakeApi } from "./fake-api.js";

const BASE = "b".repeat(40);
const CHEAP = "pnpm --filter @omnitwin/api exec vitest run src/__tests__/bookings.test.ts";
const STATE = { environmentId: "env_1", agentId: "agent_1", agentVersion: 1, promptSha: "p" };

const task = parseTask(
  [
    "---",
    "id: follow-split",
    "title: Follow a session across ticks",
    "budget_usd: 4.5",
    'acceptance: "pnpm --filter @omnitwin/api exec vitest run src/__tests__/bookings.test.ts"',
    "precondition: \"grep -q 'x' packages/api/src/x.ts\"",
    "---",
    "Body.",
  ].join("\n"),
  "follow.md",
);

const runningHistory: SessionEvent[] = [running("e1"), modelEnd("e2", 100, 50, 1000, 200), bash("e3", CHEAP)];
const finishedHistory: SessionEvent[] = happyEvents();
const historyWithAsk: SessionEvent[] = [running("e1"), bash("ask1", "rm -rf /", "ask")];

const dirs: string[] = [];
let dir = "";
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "follow-"));
  dirs.push(dir);
});
afterEach(async () => {
  for (const made of dirs.splice(0)) await rm(made, { recursive: true, force: true });
});

function apiWithHistory(history: readonly SessionEvent[]): FakeApi {
  return new FakeApi([{ history, stream: [] }]);
}

async function linesOf(file: string): Promise<string[]> {
  return (await readFile(file, "utf8")).trim().split("\n");
}

const denials = (api: FakeApi) => api.sent.filter((event) => event.type === "user.tool_confirmation");

describe("followOnce", () => {
  it("reports an unfinished session with what the agent is doing", async () => {
    const r = await followOnce(apiWithHistory(runningHistory), "sesn_1", dir, []);
    expect(r.finished).toBe(false);
    expect(r.doing?.text).toBe(CHEAP);
    expect(r.requests).toBe(1);
  });

  it("reports a finished session with its verifier result", async () => {
    const r = await followOnce(apiWithHistory(finishedHistory), "sesn_1", dir, []);
    expect([r.finished, r.stopReason, r.verify?.ok]).toEqual([true, "end_turn", true]);
    expect([r.requests, r.verifyRuns, r.outcome?.result, r.deniedAsks]).toEqual([2, 1, "satisfied", 0]);
  });

  it("denies an approval ask once, not on every call", async () => {
    const api = apiWithHistory(historyWithAsk);
    const first = await followOnce(api, "sesn_1", dir, []);
    expect(first.newlyDenied).toEqual(["ask1"]);
    expect(first.deniedAsks).toBe(1);
    const second = await followOnce(api, "sesn_1", dir, first.newlyDenied);
    expect(second.newlyDenied).toEqual([]);
    expect(second.deniedAsks).toBe(1);
    expect(denials(api)).toHaveLength(1);
    expect(denials(api)[0]).toMatchObject({ tool_use_id: "ask1", result: "deny" });
  });

  it("does not deny again an ask the history shows already answered, even with nothing remembered", async () => {
    const api = apiWithHistory([...historyWithAsk, confirmation("c1", "ask1")]);
    const r = await followOnce(api, "sesn_1", dir, []);
    expect(r.newlyDenied).toEqual([]);
    expect(r.deniedAsks).toBe(1);
    expect(api.sent).toHaveLength(0);
  });

  it("leaves each event once in events.jsonl after two calls, with no temporary file left", async () => {
    const api = apiWithHistory(runningHistory);
    await followOnce(api, "sesn_1", dir, []);
    await followOnce(api, "sesn_1", dir, []);
    expect(await linesOf(path.join(dir, "events.jsonl"))).toHaveLength(runningHistory.length);
    expect(await readdir(dir)).toEqual(["events.jsonl"]);
  });

  it("shows the newer of the latest message's first line and the latest bash command, cut at 120", async () => {
    const message = agentMessage("m1", "\n\nRunning the booking tests now\nand a second line", "2030-01-01T10:05:00.000Z");
    const older = bash("b1", CHEAP, "allow", "2030-01-01T10:01:00.000Z");
    const messageWins = await followOnce(apiWithHistory([running("e1"), older, message]), "sesn_1", dir, []);
    expect(messageWins.doing).toEqual({ at: "2030-01-01T10:05:00.000Z", text: "Running the booking tests now" });

    const newer = bash("b2", `echo ${"x".repeat(200)}`, "allow", "2030-01-01T10:09:00.000Z");
    const bashWins = await followOnce(apiWithHistory([running("e1"), message, newer]), "sesn_1", dir, []);
    expect(bashWins.doing?.at).toBe("2030-01-01T10:09:00.000Z");
    expect(bashWins.doing?.text).toHaveLength(120);
    expect(bashWins.doing?.text.startsWith("echo xxx")).toBe(true);

    const long = await followOnce(apiWithHistory([agentMessage("m2", "y".repeat(300))]), "sesn_1", dir, []);
    expect(long.doing?.text).toHaveLength(120);

    expect((await followOnce(apiWithHistory([running("e1")]), "sesn_1", dir, [])).doing).toBeNull();
  });

  it("keeps the latest message that has text when a later message has none", async () => {
    const history = [agentMessage("m1", "Reading the schema", "2030-01-01T10:01:00.000Z"), agentMessage("m2", "  \n ", "2030-01-01T10:02:00.000Z")];
    expect((await followOnce(apiWithHistory(history), "sesn_1", dir, [])).doing).toEqual({ at: "2030-01-01T10:01:00.000Z", text: "Reading the schema" });
  });

  it("shows a multi-line command and a spaced message on one line", async () => {
    const command = bash("b1", "cd /workspace/omnitwin\n\tpnpm   install\n&& pnpm test", "allow", "2030-01-01T10:02:00.000Z");
    const viaBash = await followOnce(apiWithHistory([command]), "sesn_1", dir, []);
    expect(viaBash.doing?.text).toBe("cd /workspace/omnitwin pnpm install && pnpm test");
    const spaced = agentMessage("m1", "Fixing\tthe   matcher now\nsecond line", "2030-01-01T10:03:00.000Z");
    expect((await followOnce(apiWithHistory([spaced]), "sesn_1", dir, [])).doing?.text).toBe("Fixing the matcher now");
  });

  it("denies the ask of a session that is waiting for approval, and the session is not finished", async () => {
    const api = apiWithHistory([running("e1"), bash("ask1", "rm -rf /", "ask"), waitingOn("e3", ["ask1"])]);
    const r = await followOnce(api, "sesn_1", dir, []);
    expect([r.finished, r.stopReason, r.newlyDenied]).toEqual([false, null, ["ask1"]]);
    expect(denials(api)).toHaveLength(1);
  });

  it("sends no denial to a session that has finished, even for an ask nobody answered", async () => {
    const api = apiWithHistory([running("e1"), bash("ask1", "rm -rf /", "ask"), idle("e3")]);
    const r = await followOnce(api, "sesn_1", dir, []);
    expect([r.finished, r.newlyDenied, r.deniedAsks]).toEqual([true, [], 1]);
    expect(api.sent).toHaveLength(0);
  });

  it("denies only the events the latest requires_action names", async () => {
    const api = apiWithHistory([running("e1"), bash("ask1", "a", "ask"), bash("ask2", "b", "ask"), waitingOn("e4", ["ask2"])]);
    const r = await followOnce(api, "sesn_1", dir, []);
    expect(r.newlyDenied).toEqual(["ask2"]);
    expect(denials(api)).toHaveLength(1);
  });

  it("sends its denials before it rewrites the log, so a failed send leaves the old log whole", async () => {
    const api = apiWithHistory(historyWithAsk);
    await followOnce(apiWithHistory([running("e1")]), "sesn_1", dir, []);
    api.sendEvents = () => Promise.reject(new Error("platform said no"));
    await expect(followOnce(api, "sesn_1", dir, [])).rejects.toThrow("platform said no");
    expect(await linesOf(path.join(dir, "events.jsonl"))).toHaveLength(1);
  });
});

describe("finishSession", () => {
  it("gives the result runSession gives for the same finished session", async () => {
    const viaRun = await runSession({
      api: new FakeApi([{ history: [], stream: happyEvents() }]),
      state: STATE,
      facts: { task, baseSha: BASE, branch: "credit/follow-split" },
      budgetUsd: 4.5,
      timeoutMinutes: 60,
      runDir: path.join(dir, "run"),
      verifyScript: "// verify",
      title: "t",
      metadata: {},
    });
    const api = apiWithHistory(finishedHistory);
    const followDir = path.join(dir, "follow");
    const follow = await followOnce(api, "sesn_1", followDir, []);
    const viaFinish = await finishSession(api, "sesn_1", followDir, follow, false, () => Promise.resolve());
    const names = (result: typeof viaRun) => ({
      ...result,
      outputs: result.outputs.map((file) => path.basename(file)),
      outputNames: Object.fromEntries(Object.entries(result.outputNames).map(([file, name]) => [path.basename(file), name])),
    });
    expect(names(viaFinish)).toEqual(names(viaRun));
    expect(viaFinish).toMatchObject({ sessionId: "sesn_1", listCostUsd: 2.87, stopReason: "end_turn", deniedAsks: 0, timedOut: false });
  });

  it("carries the number of approval asks into the result", async () => {
    const api = apiWithHistory([...historyWithAsk, idle("e9")]);
    const follow = await followOnce(api, "sesn_1", dir, []);
    const result = await finishSession(api, "sesn_1", dir, follow, true, () => Promise.resolve());
    expect([result.deniedAsks, result.timedOut]).toEqual([1, true]);
  });
});

describe("startSession", () => {
  it("uploads the two files and creates exactly one session with the budget, metadata and outcome", async () => {
    const api = new FakeApi([]);
    const created: string[] = [];
    const started = await startSession({
      api,
      state: STATE,
      facts: { task, baseSha: BASE, branch: "credit/follow-split" },
      budgetUsd: 4.5,
      runDir: dir,
      verifyScript: "// verify",
      title: "Night: follow",
      metadata: { job: "follow-split" },
      onSessionCreated: (id) => created.push(id),
    });
    expect(started).toEqual({ sessionId: "sesn_1", status: "running" });
    expect(created).toEqual(["sesn_1"]);
    expect(api.uploads.map((upload) => upload.name)).toEqual(["verify.mjs", "task.json"]);
    expect(api.sessions).toHaveLength(1);
    const session = api.sessions[0];
    expect(session?.budget).toEqual({ type: "limit", max_list_cost: { amount: "450", currency: "USD" } });
    expect(session?.title).toBe("Night: follow");
    // A per-run id makes the metadata unique, so a lookup after an unclear create finds this session and no other.
    expect(session?.metadata).toEqual({ job: "follow-split", run: expect.stringMatching(/^[0-9a-f-]{36}$/u) });
    expect(session?.agent).toEqual({ type: "agent", id: "agent_1", version: 1 });
    expect(session?.initial_events?.[0]?.type).toBe("user.define_outcome");
    expect(session?.resources?.map((resource) => ("mount_path" in resource ? resource.mount_path : null))).toEqual(["/verify.mjs", "/task.json"]);
    expect(await readFile(path.join(dir, "kickoff.md"), "utf8")).toContain(VERIFY_COMMAND);
  });

  it("hands the night shift an unclear create's own error at once, and leaves the looking to its next tick", async () => {
    const unclear = new InternalServerError(500, { type: "error", error: { type: "api_error", message: "server failed" } }, undefined, new Headers());
    const base = { state: STATE, facts: { task, baseSha: BASE, branch: "credit/follow-split" }, budgetUsd: 4.5, runDir: dir, verifyScript: "// verify", title: "t", metadata: { job: "follow-split" } };
    const shift = new FakeApi([]);
    shift.createError = unclear;
    await expect(startSession({ ...base, api: shift, lookUpAfterUnclearCreate: false })).rejects.toBe(unclear);
    expect([shift.sessions.length, shift.listCalls]).toEqual([1, 0]);

    // The launcher's default: the same failure is looked up by its metadata before it gives up.
    const launcher = new FakeApi([]);
    launcher.createError = unclear;
    await expect(startSession({ ...base, api: launcher, sleep: () => Promise.resolve() })).rejects.toBeInstanceOf(SessionMayExistError);
    expect([launcher.sessions.length, launcher.listCalls]).toEqual([1, 4]);
  });
});
