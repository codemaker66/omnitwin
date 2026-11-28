import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { APIConnectionError, RateLimitError } from "@anthropic-ai/sdk";
import { afterEach, describe, expect, it } from "vitest";
import type { SessionEvent } from "../sandbox/api.js";
import { readLedger } from "../shift/ledger.js";
import type { Pot, ShiftSettings } from "../shift/settings.js";
import {
  framesEnvironmentParams,
  framesSessionParams,
  FRAMES_ENVIRONMENT_NAME,
  MAX_FRAME_BYTES,
  planFrames,
  runFramesTrial,
  type FramesTrialDeps,
} from "../shift/trials/frames-trial.js";
import { idle, running } from "./events.js";
import { DEFAULT_FILES, FakeApi } from "./fake-api.js";

/** The six frames the kickoff asks for, by name: one per page and size. */
const FRAMES = ["pricing-1366x641.png", "pricing-1536x704.png", "pricing-1920x953.png", "privacy-1366x641.png", "privacy-1536x704.png", "privacy-1920x953.png"];
/** A PNG image's first bytes, then some text: what a frame looks like to the trial. */
const png = (name: string): Buffer => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from(`frame ${name}`)]);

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
    // Each frame by the exact name the trial brings back.
    for (const name of FRAMES) expect(text).toContain(name);
  });

  it("plans the frames under their own caps: one frame, and the six together", () => {
    const listed = FRAMES.map((filename, index) => ({ id: `out_${String(index)}`, filename: `shots/${filename}`, sizeBytes: 10 }));
    const plan = planFrames([...listed, { id: "out_x", filename: "notes.txt", sizeBytes: 5 }], { perOutput: 10, total: 25 });
    expect(plan.downloads.map(({ localName }) => localName)).toEqual(FRAMES.slice(0, 2));
    expect(plan.refused).toEqual(FRAMES.slice(2).map((name) => `${name} would take the frames past 25 bytes; not downloaded`));
    expect(plan.missing).toEqual([]);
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

  it("brings back the six PNG frames the sandbox lists, under the trial's own names, and nothing else it left", async () => {
    const outputs: Record<string, string | Buffer> = { "notes.txt": "the agent's notes", "run.log": "a log" };
    for (const name of FRAMES) outputs[`shots/${name}`] = png(name);
    const api = new FakeApi([{ history: [running("e1"), idle("e2")], stream: [] }], outputs, { listCostCents: 120 });
    const { deps } = await setup(api);
    const result = await runFramesTrial(deps);
    expect(result).toMatchObject({ finished: true, costCents: 120, refusedFrames: [], missingFrames: [] });
    expect(result.frames.map((frame) => path.basename(frame))).toEqual(FRAMES);
    for (const frame of result.frames) {
      expect(path.basename(path.dirname(frame))).toBe("frames");
      expect(await readFile(frame)).toEqual(png(path.basename(frame)));
    }
    // Only the frames were fetched: the notes and the log stayed in the sandbox.
    expect([...api.downloads].sort()).toEqual(FRAMES.map((name) => `shots/${name}`).sort());
  });

  it("refuses a frame listed over its cap, listed twice, cut off past its cap or not a PNG, and names the frames the sandbox did not leave", async () => {
    const [overCap, twice, cutOff, notPng, good, absent] = FRAMES;
    if (absent === undefined || overCap === undefined || twice === undefined || cutOff === undefined || notPng === undefined || good === undefined) throw new Error("six frames");
    const outputs: Record<string, string | Buffer> = {
      [overCap]: png(overCap),
      [`a/${twice}`]: png(twice),
      [`b/${twice}`]: png(twice),
      // Listed small, but longer than a frame may be.
      [cutOff]: Buffer.concat([png(cutOff), Buffer.alloc(MAX_FRAME_BYTES)]),
      [notPng]: "<html>not an image</html>",
      [good]: png(good),
    };
    const api = new FakeApi([{ history: [running("e1"), idle("e2")], stream: [] }], outputs, { listCostCents: 120 });
    api.listedSizes = { [overCap]: MAX_FRAME_BYTES + 1, [cutOff]: 100 };
    const { deps } = await setup(api);
    const result = await runFramesTrial(deps);
    expect(result.frames.map((frame) => path.basename(frame))).toEqual([good]);
    expect(result.missingFrames).toEqual([absent]);
    expect(result.refusedFrames).toEqual([
      `${overCap} is listed at ${String(MAX_FRAME_BYTES + 1)} bytes, over the ${String(MAX_FRAME_BYTES)}-byte limit for one frame; not downloaded`,
      `2 files named ${twice} came back; none was downloaded`,
      `${cutOff} ran past its size limit while downloading; cut off and removed`,
      `${notPng} came back but is not a PNG image; removed`,
    ]);
    expect(api.downloads).not.toContain(overCap);
    expect(api.downloads.filter((name) => name.endsWith(twice))).toEqual([]);
    const frameFolder = path.dirname(result.frames[0] ?? "");
    expect(await readdir(frameFolder)).toEqual([good]);
  });

  it("keeps the session booked at the platform's figure when the frames cannot be listed after the settle, and says the frames were not brought back (the review's N5)", async () => {
    const outputs: Record<string, string | Buffer> = {};
    for (const name of FRAMES) outputs[`shots/${name}`] = png(name);
    const api = new FakeApi([{ history: [running("e1"), idle("e2")], stream: [] }], outputs, { listCostCents: 120 });
    const list = api.listOutputFiles;
    let listings = 0;
    // finishSession's own listing answers; the trial's listing of its frames, after the settle, fails.
    api.listOutputFiles = () => {
      listings += 1;
      return listings === 1 ? list() : Promise.reject(new Error("files API down"));
    };
    const { deps, ledger } = await setup(api);
    const result = await runFramesTrial(deps);
    expect(result).toMatchObject({ finished: true, timedOut: false, costCents: 120, frames: [], missingFrames: [] });
    expect(result.refusedFrames).toEqual(["the frames could not be brought back after the session was booked at 120 cents: files API down"]);
    const lines = await ledger();
    expect(lines.map((line) => line.kind)).toEqual(["reserve", "settle"]);
    expect(lines[1]).toMatchObject({ kind: "settle", sessionId: "sesn_1", costCents: 120, costKnown: true });
    // A booked, finished session is not stopped again as if the run had failed.
    expect([api.interrupts, api.archived]).toEqual([0, []]);
  });

  it("brings back every frame it can when one download fails after the settle, naming that one (the review's N5)", async () => {
    const outputs: Record<string, string | Buffer> = {};
    for (const name of FRAMES) outputs[`shots/${name}`] = png(name);
    const api = new FakeApi([{ history: [running("e1"), idle("e2")], stream: [] }], outputs, { listCostCents: 120 });
    const download = api.downloadFile;
    // The second frame's download breaks off: not a cap, not a deadline.
    api.downloadFile = (id, destination, maxBytes) => (id === "out_1" ? Promise.reject(new Error("connection reset")) : download(id, destination, maxBytes));
    const { deps } = await setup(api);
    const result = await runFramesTrial(deps);
    const [, broken] = FRAMES;
    expect(result).toMatchObject({ finished: true, costCents: 120, missingFrames: [] });
    expect(result.frames.map((frame) => path.basename(frame))).toEqual(FRAMES.filter((name) => name !== broken));
    expect(result.refusedFrames).toEqual([`${broken ?? ""} could not be downloaded (connection reset); not brought back`]);
    expect((await readdir(path.dirname(result.frames[0] ?? ""))).sort()).toEqual(FRAMES.filter((name) => name !== broken).sort());
  });

  it("names, when it fails, the figure the ledger holds for the session (the review's N5)", async () => {
    class Breaking extends FakeApi {
      override listEvents = (): AsyncIterable<SessionEvent> => ({ [Symbol.asyncIterator]: () => ({ next: () => Promise.reject(new Error("boom")) }) });
    }
    // Before the settle: booked in the catch, at the whole budget or more.
    const before = await setup(new Breaking([{ history: [], stream: [] }], DEFAULT_FILES, { listCostCents: 120 }));
    await expect(runFramesTrial(before.deps)).rejects.toThrow("frames trial: session sesn_1 was created, then boom; it is booked at 300 cents; the trial reports no frames");

    // After the settle at the platform's 120 cents: the catch books nothing more, and names the 120 the ledger holds.
    const after = await setup(new FakeApi([{ history: [running("e1"), idle("e2")], stream: [] }], DEFAULT_FILES, { listCostCents: 120 }));
    const failingLog: FramesTrialDeps = {
      ...after.deps,
      log: (line) => {
        if (line.startsWith("Frames trial:")) throw new Error("the log cannot be written");
      },
    };
    await expect(runFramesTrial(failingLog)).rejects.toThrow("frames trial: session sesn_1 was created, then the log cannot be written; it is booked at 120 cents; the trial reports no frames");
    const lines = await after.ledger();
    expect(lines.map((line) => [line.kind, line.kind === "settle" ? line.costCents : null])).toEqual([
      ["reserve", null],
      ["settle", 120],
    ]);
  });

  it("settles a finished session at the platform's figure, known", async () => {
    const api = new FakeApi([{ history: [running("e1"), idle("e2")], stream: [] }], DEFAULT_FILES, { listCostCents: 120 });
    const { deps } = await setup(api);
    const result = await runFramesTrial(deps);
    expect(result).toMatchObject({ finished: true, timedOut: false, costCents: 120 });
  });
});
