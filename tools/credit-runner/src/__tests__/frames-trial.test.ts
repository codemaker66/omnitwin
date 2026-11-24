import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { APIConnectionError, RateLimitError } from "@anthropic-ai/sdk";
import { afterEach, describe, expect, it } from "vitest";
import type { SessionEvent } from "../sandbox/api.js";
import { readLedger } from "../shift/ledger.js";
import type { Pot, ShiftSettings } from "../shift/settings.js";
import { framesEnvironmentParams, framesSessionParams, FRAMES_ENVIRONMENT_NAME, runFramesTrial, type FramesTrialDeps } from "../shift/trials/frames-trial.js";
import { idle, running } from "./events.js";
import { DEFAULT_FILES, FakeApi } from "./fake-api.js";

const HOSTS = [
  "github.com",
  "nodejs.org",
  "cdn.playwright.dev",
  "playwright.download.prss.microsoft.com",
  "archive.ubuntu.com",
  "security.ubuntu.com",
];

describe("the frames trial's parameters", () => {
  it("keeps egress limited and allows exactly six hosts, in a separate environment", () => {
    const params = framesEnvironmentParams();
    expect(params.name).toBe(FRAMES_ENVIRONMENT_NAME);
    expect(params.name).toBe("venviewer-frames-trial");
    const networking = params.config?.type === "cloud" ? params.config.networking : undefined;
    expect(networking?.type).toBe("limited");
    const hosts = networking !== undefined && networking !== null && "allowed_hosts" in networking ? (networking.allowed_hosts ?? []) : [];
    expect([...hosts].sort()).toEqual([...HOSTS].sort());
  });

  it("creates a $3 session whose only event is a plain kickoff naming both pages and all three sizes", () => {
    const params = framesSessionParams({ agentId: "agent_x", agentVersion: 4, environmentId: "env_x", title: "Frames trial" });
    expect(params.budget).toEqual({ type: "limit", max_list_cost: { amount: "300", currency: "USD" } });
    expect(params.metadata).toEqual({ lane: "trial", job: "frames-trial" });
    expect(params.resources).toBeUndefined();
    const events = params.initial_events ?? [];
    expect(events).toHaveLength(1);
    expect(events.some((event) => event.type === "user.define_outcome")).toBe(false);
    const [first] = events;
    expect(first?.type).toBe("user.message");
    const text = first !== undefined && first.type === "user.message" ? first.content.map((block) => ("text" in block ? block.text : "")).join("\n") : "";
    for (const needle of ["/pricing", "/privacy", "1366", "641", "1536", "704", "1920", "953", "/mnt/session/outputs/"]) {
      expect(text).toContain(needle);
    }
  });
});

describe("runFramesTrial's exits (no key, no network)", () => {
  const dirs: string[] = [];
  afterEach(async () => {
    await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
  });

  const body = (type: string, message: string) => ({ type: "error", error: { type, message } });
  const rateLimited = () => new RateLimitError(429, body("rate_limit_error", "slow down"), undefined, new Headers());
  const connectionLost = () => new APIConnectionError({ message: "Connection error." });
  const pot: Pot = {
    id: "pot-a",
    label: "Pot A",
    keyFile: "pot-a.key.invalid",
    grantUsd: 100,
    cycleStart: "2030-01-01",
    cycleEnd: "2030-02-01",
    reserveUsd: 10,
    confirmedNoCard: true,
    hold: null,
  };

  async function setup(api: FakeApi) {
    const workRoot = await mkdtemp(path.join(tmpdir(), "frames-trial-"));
    dirs.push(workRoot);
    await mkdir(path.join(workRoot, "state"), { recursive: true });
    await writeFile(
      path.join(workRoot, "state", "pot-a.json"),
      JSON.stringify({ environmentId: "env_1", agentId: "agent_1", agentVersion: 1, promptSha: "x" }),
    );
    const settings = {
      workRoot,
      keyDir: path.join(workRoot, "keys.invalid"),
      repoUrl: "https://example.com/repo.git",
      baseBranch: "master",
      publisherRepo: workRoot,
      gitleaksPath: "gitleaks",
      githubTokenFile: null,
      pots: [pot],
      dayCapUsd: 40,
      maxRunningPerPot: 2,
      maxOpenPrs: 8,
      quietHours: null,
      privateNames: [],
    } satisfies ShiftSettings;
    let clock = Date.parse("2030-01-21T10:00:00.000Z");
    const deps = {
      settings,
      pot,
      now: () => new Date(clock),
      log: () => undefined,
      apiFor: () => Promise.resolve(api),
      sleep: (ms: number) => {
        clock += ms;
        return Promise.resolve();
      },
    };
    const ledger = async () => (await readLedger(path.join(workRoot, "ledger.jsonl"))).lines;
    return { deps, ledger };
  }

  it("releases the reserve when the create is a 429", async () => {
    const { deps, ledger } = await setup(new FakeApi([{ history: [], stream: [] }], DEFAULT_FILES, { createFails: rateLimited() }));
    await expect(runFramesTrial(deps)).rejects.toThrow(/pot-a/u);
    expect((await ledger()).map((line) => line.kind)).toEqual(["reserve", "release"]);
  });

  it("leaves the reserve open when the create fails in a way that may have made a session", async () => {
    const { deps, ledger } = await setup(new FakeApi([{ history: [], stream: [] }], DEFAULT_FILES, { createFails: connectionLost() }));
    await expect(runFramesTrial(deps)).rejects.toThrow(/pot-a/u);
    expect((await ledger()).map((line) => line.kind)).toEqual(["reserve"]);
  });

  it("settles at the whole budget, unknown, and names the session when a follow throws a non-outside error", async () => {
    class Breaking extends FakeApi {
      override listEvents = (): AsyncIterable<SessionEvent> => ({ [Symbol.asyncIterator]: () => ({ next: () => Promise.reject(new Error("boom")) }) });
    }
    const { deps, ledger } = await setup(new Breaking([{ history: [], stream: [] }]));
    await expect(runFramesTrial(deps)).rejects.toThrow(/sesn_1/u);
    const lines = await ledger();
    expect(lines.map((line) => line.kind)).toEqual(["reserve", "settle"]);
    const settle = lines[1];
    expect(settle?.kind === "settle" && settle.costCents === 300 && !settle.costKnown && settle.sessionId === "sesn_1").toBe(true);
  });

  it("stops the session it made (interrupt, status reads, archive) when a follow throws, then settles it at the whole budget", async () => {
    class Breaking extends FakeApi {
      override listEvents = (): AsyncIterable<SessionEvent> => ({ [Symbol.asyncIterator]: () => ({ next: () => Promise.reject(new Error("boom")) }) });
    }
    const api = new Breaking([{ history: [], stream: [] }]);
    // The platform still reports it running, so nothing but the stop would end it before its budget.
    api.statuses = ["running"];
    const { deps, ledger } = await setup(api);
    await expect(runFramesTrial(deps)).rejects.toThrow(/sesn_1/u);
    expect([api.interrupts, api.archived]).toEqual([1, ["sesn_1"]]);
    const lines = await ledger();
    expect(lines.map((line) => line.kind)).toEqual(["reserve", "settle"]);
    expect(lines[1]).toMatchObject({ kind: "settle", sessionId: "sesn_1", costCents: 300, costKnown: false });
  });

  it("gives up after the grace period: settles at max(300, listed), unknown, and reports timedOut", async () => {
    const api = new FakeApi([{ history: [running("e1")], stream: [] }], DEFAULT_FILES, { listCostCents: 120 });
    const { deps, ledger } = await setup(api);
    const result = await runFramesTrial(deps);
    expect(result.timedOut).toBe(true);
    expect(result.finished).toBe(false);
    expect(result.costCents).toBe(300);
    expect(api.interrupts).toBe(1);
    const settle = (await ledger()).find((line) => line.kind === "settle");
    expect(settle?.kind === "settle" && settle.costCents === 300 && !settle.costKnown).toBe(true);
  });

  it("has no client of its own: apiFor is required, so the trial's client is built only where the shift command builds every client", async () => {
    const { deps } = await setup(new FakeApi([{ history: [], stream: [] }]));
    const { apiFor: _given, ...withoutApiFor } = deps;
    // @ts-expect-error The trial builds no client by itself; the shift command hands it keyFileApi.
    const missing: FramesTrialDeps = withoutApiFor;
    expect(Object.keys(missing)).not.toContain("apiFor");
  });

  it("settles a finished session at the platform's figure, known", async () => {
    const api = new FakeApi([{ history: [running("e1"), idle("e2")], stream: [] }], DEFAULT_FILES, { listCostCents: 120 });
    const { deps } = await setup(api);
    const result = await runFramesTrial(deps);
    expect(result).toMatchObject({ finished: true, timedOut: false, costCents: 120 });
  });
});
