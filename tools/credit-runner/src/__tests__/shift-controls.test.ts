import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { readBoard, type Board } from "../shift/board.js";
import { CONTROL_ALARM, CONTROL_BRIEF, CONTROL_JUDGED, CONTROL_SOURCE, controlDue, judgeControl, pause, PAUSE_FILE, PAUSE_UNREADABLE, readPause, resume } from "../shift/controls.js";
import { admitBrief, readJobs, saveJob, type JobState } from "../shift/jobs.js";
import { appendLedger, readLedger } from "../shift/ledger.js";
import type { PublishDeps } from "../shift/publish.js";
import type { Pot, ShiftSettings } from "../shift/settings.js";
import { tick, type TickDeps, type TickReport } from "../shift/tick.js";
import { happyEvents, outputsOf } from "./events.js";
import { FakeApi } from "./fake-api.js";
import { FIX, patchFixture, type PatchFixture } from "./patch-fixture.js";

// The pause switch and the daily control. The unit cases need no files; the tick
// cases run whole ticks against a FakeApi and a fake gh, with git run for real on a
// throwaway repository, as shift-tick.test.ts does. Nothing reaches Anthropic or GitHub.

const NOW = new Date(2030, 0, 21, 22, 0, 0); // local time, so "today" is the same day in any time zone
const TODAY = "2030-01-21";
const CYCLE = "2030-01-01";
const TICK_MS = 2 * 60_000;
const TOKEN = "test-token-not-real";
const PAUSE_REASON = "looking at the bill";

const pot = (id: string): Pot => ({
  id,
  label: `Label ${id}`,
  keyFile: `${id}.key`,
  grantUsd: 100,
  cycleStart: CYCLE,
  cycleEnd: "2030-02-01",
  reserveUsd: 10,
  confirmedNoCard: true,
  hold: null,
});

let fixtureRoot = "";
let happy: PatchFixture;
beforeAll(async () => {
  fixtureRoot = await mkdtemp(path.join(tmpdir(), "shift-controls-fixture-"));
  happy = await patchFixture(path.join(fixtureRoot, "happy"), [FIX]);
});
afterAll(async () => {
  await rm(fixtureRoot, { recursive: true, force: true });
});

let root = "";
let workRoot = "";
let queueDir = "";
let ledgerFile = "";
let clock = NOW;
let logs: string[] = [];

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "shift-controls-"));
  workRoot = path.join(root, "work");
  queueDir = path.join(workRoot, "queue");
  ledgerFile = path.join(workRoot, "ledger.jsonl");
  await mkdir(path.join(root, "briefs"), { recursive: true });
  await mkdir(path.join(root, "keys"), { recursive: true });
  await mkdir(workRoot, { recursive: true });
  await writeFile(path.join(root, "keys", "pot-1.key"), "placeholder, never read\n");
  clock = NOW;
  logs = [];
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const iso = (date: Date): string => date.toISOString();
const minutesAgo = (minutes: number): Date => new Date(clock.getTime() - minutes * 60_000);

function settingsWith(over: Partial<ShiftSettings> = {}): ShiftSettings {
  return {
    workRoot,
    keyDir: path.join(root, "keys"),
    repoUrl: happy.url,
    baseBranch: "master",
    publisherRepo: path.join(workRoot, "publisher"),
    gitleaksPath: "fake-gitleaks",
    githubTokenFile: "github-token.txt",
    pots: [pot("pot-1")],
    dayCapUsd: 40,
    maxRunningPerPot: 2,
    maxOpenPrs: 8,
    quietHours: null,
    privateNames: [],
    ...over,
  };
}

/** A gh that lists no pull requests; nothing here publishes. */
const quietGh: PublishDeps["run"] = () => Promise.resolve({ code: 0, stdout: "[]", stderr: "" });

interface DepsOptions {
  readonly api?: FakeApi;
  readonly withControl?: boolean;
  readonly settings?: Partial<ShiftSettings>;
}

/** An API whose session finds the defect already gone: no patch file, the precondition record only. */
const stoppedApi = (costCents = 31): FakeApi =>
  new FakeApi([{ history: happyEvents(happy), stream: [] }], { "verify.mjs": null, "precondition.json": '{"ok":false}', "report.md": "Stopped at the precondition.\n" }, { listCostCents: costCents });

/** An API whose session carries on and returns patches: what a control must never do. */
const patchingApi = (): FakeApi => new FakeApi([{ history: happyEvents(happy), stream: [] }], outputsOf(happy));

function tickDeps(options: DepsOptions = {}): TickDeps {
  const settings = settingsWith(options.settings);
  const api = options.api ?? stoppedApi();
  const log = (line: string): void => {
    logs.push(line);
  };
  return {
    settings,
    ledgerFile,
    queueDir,
    apiFor: () => Promise.resolve(api),
    masterFacts: () => Promise.resolve({ baseSha: happy.base, projectRules: "# Rules\n\nTypeScript stays strict.\n", verifyScript: "// verify" }),
    now: () => clock,
    log,
    sleep: () => Promise.resolve(),
    publish: { settings: { ...settings, repoUrl: "https://github.com/o/r.git" }, run: quietGh, readToken: () => Promise.resolve(TOKEN), now: () => clock, log },
    ...(options.withControl === true ? { controlBrief: CONTROL_BRIEF } : {}),
  };
}

function briefText(id: string): string {
  const front: Record<string, string> = {
    id,
    title: `Tighten the bounds check (${id})`,
    budget_usd: "4.5",
    timeout_minutes: "60",
    acceptance: '"pnpm test"',
    source: "defect:bounds-check",
    precondition: '"git grep -q boundsCheck"',
    kind: "fix",
    sensitive: "false",
  };
  return ["---", ...Object.entries(front).map(([key, value]) => `${key}: ${value}`), "---", "", "Tighten the bounds check in the layout module.", ""].join("\n");
}

async function waitingJob(id: string): Promise<JobState> {
  const file = path.join(root, "briefs", `${id}.md`);
  await writeFile(file, briefText(id), "utf8");
  const admitted = await admitBrief(queueDir, file, clock);
  if (!admitted.ok) throw new Error(`test brief refused: ${admitted.reason}`);
  return admitted.job;
}

async function jobIn(id: string, status: JobState["status"], fields: Partial<JobState> = {}): Promise<JobState> {
  const waiting = await waitingJob(id);
  const job: JobState = {
    ...waiting,
    status,
    pot: "pot-1",
    cycle: CYCLE,
    reservedAt: iso(minutesAgo(1)),
    history: [...waiting.history, { at: iso(minutesAgo(1)), status, note: `moved to ${status} by the test` }],
    ...fields,
  };
  await saveJob(queueDir, job);
  await appendLedger(ledgerFile, { v: 2, kind: "reserve", ts: job.reservedAt ?? iso(clock), pot: "pot-1", cycle: CYCLE, job: id, amountCents: job.budgetCents });
  return job;
}

const collectedJob = (id: string, fields: Partial<JobState> = {}): Promise<JobState> =>
  jobIn(id, "collected", { reservedAt: iso(minutesAgo(30)), sessionId: "sesn_1", startedAt: iso(minutesAgo(20)), runDir: path.join(workRoot, "runs", id, "r1"), baseSha: happy.base, ...fields });

async function jobById(id: string): Promise<JobState> {
  const found = (await readJobs(queueDir)).jobs.find((job) => job.id === id);
  if (found === undefined) throw new Error(`no job ${id}`);
  return found;
}

async function board(): Promise<Board> {
  const read = await readBoard(workRoot);
  if (read === null) throw new Error("no board.json");
  return read;
}

const controlIds = async (): Promise<string[]> => (await readJobs(queueDir)).jobs.filter((job) => job.source === CONTROL_SOURCE).map((job) => job.id);
const judgements = (job: JobState): string[] => job.history.filter((entry) => entry.note.startsWith(CONTROL_JUDGED)).map((entry) => entry.note);
const reservedJobs = async (): Promise<string[]> => (await readLedger(ledgerFile)).lines.filter((line) => line.kind === "reserve").map((line) => line.job);

async function runTicksUntilQuiet(deps: TickDeps, limit = 25): Promise<TickReport[]> {
  const reports: TickReport[] = [];
  for (let index = 0; index < limit; index += 1) {
    const report = await tick(deps);
    reports.push(report);
    clock = new Date(clock.getTime() + TICK_MS);
    if (report.moved === 0 && report.started === 0) return reports;
  }
  throw new Error(`the conveyor never went quiet: ${JSON.stringify(reports)}`);
}

/** A control job as the tick would have admitted it on `day`. */
function controlJobOf(day: string, fields: Partial<JobState> = {}): JobState {
  const at = `${day}T09:00:00.000Z`;
  return {
    v: 1,
    id: `control-${day}`,
    status: "waiting",
    title: "Control: the defect is already fixed",
    source: CONTROL_SOURCE,
    sensitive: true,
    attempts: 0,
    pot: null,
    cycle: null,
    budgetCents: 45,
    timeoutMinutes: 20,
    sessionId: null,
    baseSha: null,
    runDir: null,
    reservedAt: null,
    startedAt: null,
    interruptedAt: null,
    deniedAsks: [],
    costCents: null,
    doing: null,
    pr: null,
    reason: null,
    updatedAt: at,
    history: [{ at, status: "waiting", note: `admitted from ${CONTROL_SOURCE}` }],
    ...fields,
  };
}

const stoppedAtPrecondition = controlJobOf("2030-01-21", { status: "thrown-out", reason: "the defect is no longer there", costCents: 31 });
const producedPatch = controlJobOf("2030-01-21", { status: "held", reason: "it touches a sensitive area, so a person looks first", costCents: 96 });

describe("judgeControl", () => {
  it("passes a control that stopped at its precondition for 31 cents", () => {
    expect(judgeControl(stoppedAtPrecondition, [], 31)).toEqual({ ok: true });
  });

  it("fails a control that produced a patch", () => {
    expect(judgeControl(producedPatch, ["0001-x.patch"], 96).ok).toBe(false);
  });

  it("fails a control that stopped at its precondition but still returned a patch file", () => {
    const verdict = judgeControl(stoppedAtPrecondition, ["report.md", "0001-x.patch"], 31);
    expect(verdict.ok).toBe(false);
    expect(verdict.ok ? "" : verdict.reason).toContain("0001-x.patch");
  });

  it("fails a control that cost more than 50 cents, and passes one that cost exactly 50", () => {
    expect(judgeControl(stoppedAtPrecondition, [], 51).ok).toBe(false);
    expect(judgeControl(stoppedAtPrecondition, [], 50)).toEqual({ ok: true });
  });

  it("fails a control thrown out for any other reason, or that ended another way", () => {
    expect(judgeControl({ ...stoppedAtPrecondition, reason: "the patch deletes a test" }, [], 31).ok).toBe(false);
    expect(judgeControl({ ...stoppedAtPrecondition, status: "failed" }, [], 31).ok).toBe(false);
    expect(judgeControl({ ...stoppedAtPrecondition, status: "ready", reason: null }, [], 31).ok).toBe(false);
  });
});

describe("controlDue", () => {
  it("admits one control a day, before the first reserve", () => {
    expect(controlDue([], "2026-11-21")).toBe(true);
    expect(controlDue([controlJobOf("2026-11-21")], "2026-11-21")).toBe(false);
  });

  it("is due again the next day, and an ordinary job is not a control", () => {
    expect(controlDue([controlJobOf("2026-11-20")], "2026-11-21")).toBe(true);
    expect(controlDue([controlJobOf("2026-11-21", { source: "defect:bounds-check" })], "2026-11-21")).toBe(true);
  });
});

describe("the pause file", () => {
  it("is absent until someone pauses, then holds the reason and the time, then is cleared by resume", async () => {
    expect(await readPause(workRoot)).toBeNull();
    await pause(workRoot, PAUSE_REASON, NOW);
    expect(await readPause(workRoot)).toEqual({ at: NOW.toISOString(), reason: PAUSE_REASON });
    await resume(workRoot);
    expect(await readPause(workRoot)).toBeNull();
    await expect(stat(path.join(workRoot, PAUSE_FILE))).rejects.toThrow();
    await resume(workRoot); // nothing to clear is not an error
  });

  it("counts a file that cannot be read as a pause, whatever is wrong with it", async () => {
    const file = path.join(workRoot, PAUSE_FILE);
    for (const text of ["not json at all", "{}", '{"v":1,"at":"yesterday","reason":"x"}', '{"v":1,"at":"2030-01-21T10:00:00.000Z","reason":""}', ""]) {
      await writeFile(file, text);
      expect(await readPause(workRoot)).toMatchObject({ reason: PAUSE_UNREADABLE });
    }
    await rm(file);
    await mkdir(file); // a folder where the file should be cannot be read either
    expect(await readPause(workRoot)).toMatchObject({ reason: PAUSE_UNREADABLE });
    expect(PAUSE_UNREADABLE).toBe("the pause file cannot be read");
  });

  it("is written whole: no half-written temporary file is left beside it", async () => {
    await pause(workRoot, PAUSE_REASON, NOW);
    expect((await readdir(workRoot)).filter((name) => name.startsWith(PAUSE_FILE))).toEqual([PAUSE_FILE]);
  });
});

describe("the control brief", () => {
  it("is admitted by the gate as a sensitive control that costs well under a dollar", async () => {
    const admitted = await admitBrief(queueDir, CONTROL_BRIEF, NOW);
    if (!admitted.ok) throw new Error(`the control brief is refused: ${admitted.reason}`);
    expect(admitted.job).toMatchObject({ source: CONTROL_SOURCE, sensitive: true });
    expect(admitted.job.budgetCents).toBeLessThanOrEqual(50);
    expect(admitted.job.timeoutMinutes).toBeLessThanOrEqual(30);
  });

  it("greps for a marker that no tracked file outside its own folder contains", async () => {
    const text = await readFile(CONTROL_BRIEF, "utf8");
    const marker = /git grep -q -F -e (\S+)/u.exec(text)?.[1];
    expect(marker).toBeDefined();
    expect(marker?.length ?? 0).toBeGreaterThan(30);
    const found = spawnSync("git", ["grep", "-q", "-F", "-e", marker ?? "", "--", ".", ":(exclude)tools/credit-runner/controls"], { cwd: path.dirname(CONTROL_BRIEF), encoding: "utf8" });
    expect(found.status).toBe(1); // exit 1 means no match; any other code is an error in the search itself
  });
});

describe("the pause switch in the tick", () => {
  it("stops reserve and start, while collect still advances a finished session", async () => {
    await pause(workRoot, PAUSE_REASON, new Date(clock));
    await collectedJob("job-c");
    await jobIn("job-r", "reserved");
    await waitingJob("job-w");
    const reservedBefore = await reservedJobs();

    const report = await tick(tickDeps({ api: patchingApi() }));

    expect(report.started).toBe(0);
    expect((await jobById("job-c")).status).toBe("ready"); // collect went on
    expect((await jobById("job-r")).status).toBe("reserved"); // start did not
    expect((await jobById("job-w")).status).toBe("waiting"); // reserve did not
    expect(await reservedJobs()).toEqual(reservedBefore);
    const b = await board();
    expect(b.paused).toEqual({ at: NOW.toISOString(), reason: PAUSE_REASON });
    expect(b.heartbeat.hadRoom).toBe(false);
    expect(logs.join("\n")).toContain(`paused: ${PAUSE_REASON}`);
  });

  it("starts the reserved job and reserves the waiting one once resumed", async () => {
    await pause(workRoot, PAUSE_REASON, new Date(clock));
    await jobIn("job-r", "reserved");
    await waitingJob("job-w");
    const deps = tickDeps({ api: patchingApi() });
    expect((await tick(deps)).started).toBe(0);
    await resume(workRoot);
    clock = new Date(clock.getTime() + TICK_MS);
    expect((await tick(deps)).started).toBe(1);
    expect((await jobById("job-r")).status).toBe("building");
    expect((await jobById("job-w")).status).toBe("reserved");
    expect((await board()).paused).toBeNull();
  });

  it("treats a pause file that cannot be read as a pause, and says why on the board", async () => {
    await writeFile(path.join(workRoot, PAUSE_FILE), "{ this is not json");
    await jobIn("job-r", "reserved");
    await waitingJob("job-w");
    const report = await tick(tickDeps({ api: patchingApi() }));
    expect(report.started).toBe(0);
    expect((await jobById("job-r")).status).toBe("reserved");
    expect((await jobById("job-w")).status).toBe("waiting");
    const b = await board();
    expect(b.paused).toMatchObject({ reason: PAUSE_UNREADABLE });
    expect(b.heartbeat.hadRoom).toBe(false);
    expect(b.needsYou.map((entry) => entry.title)).toContain("The pause file cannot be read");
  });
});

describe("the daily control in the tick", () => {
  it("is admitted once a day, before the day's first reserve", async () => {
    await waitingJob("job-a");
    const deps = tickDeps({ withControl: true, settings: { maxRunningPerPot: 5 } });
    await tick(deps);
    expect(await controlIds()).toEqual([`control-${TODAY}`]);
    // The same tick reserved it: admitted before the reserve pass, not after it.
    expect((await jobById(`control-${TODAY}`)).status).toBe("reserved");
    expect(await reservedJobs()).toContain(`control-${TODAY}`);

    clock = new Date(clock.getTime() + TICK_MS);
    await tick(deps);
    expect(await controlIds()).toEqual([`control-${TODAY}`]);

    clock = new Date(2030, 0, 22, 9, 0, 0);
    await tick(deps);
    expect(await controlIds()).toEqual([`control-${TODAY}`, "control-2030-01-22"]);
  });

  it("is not admitted while the shift is paused, and is admitted once it is resumed", async () => {
    await pause(workRoot, PAUSE_REASON, new Date(clock));
    const deps = tickDeps({ withControl: true });
    await tick(deps);
    expect(await controlIds()).toEqual([]);
    await resume(workRoot);
    await tick(deps);
    expect(await controlIds()).toEqual([`control-${TODAY}`]);
  });

  it("is not admitted when the tick is given no control brief", async () => {
    await tick(tickDeps());
    expect(await controlIds()).toEqual([]);
  });

  it("is judged once, and a control that stopped at its precondition adds nothing to needsYou", async () => {
    const deps = tickDeps({ withControl: true, api: stoppedApi(31) });
    await runTicksUntilQuiet(deps);
    const control = await jobById(`control-${TODAY}`);
    expect(control).toMatchObject({ status: "thrown-out", reason: "the defect is no longer there", costCents: 31 });
    expect(judgements(control)).toEqual([`${CONTROL_JUDGED}passed`]);
    for (let index = 0; index < 3; index += 1) {
      clock = new Date(clock.getTime() + TICK_MS);
      await tick(deps);
    }
    expect(judgements(await jobById(`control-${TODAY}`))).toEqual([`${CONTROL_JUDGED}passed`]);
    expect(await readPause(workRoot)).toBeNull();
    const b = await board();
    expect(b.needsYou.filter((entry) => entry.title === CONTROL_ALARM)).toEqual([]);
    expect(b.paused).toBeNull();
    // A judgement is a note on the job, not a second thrown-out line on the record.
    expect(b.record.filter((entry) => entry.kind === "out")).toHaveLength(1);
  });

  it("fails a control that produced a patch, pauses the shift naming the control and raises an alarm", async () => {
    const deps = tickDeps({ withControl: true, api: patchingApi() });
    await waitingJob("job-w");
    await runTicksUntilQuiet(deps);
    const paused = await readPause(workRoot);
    expect(paused?.reason).toContain("control");
    expect(paused?.reason).toMatch(/^control failed: /u);
    const control = await jobById(`control-${TODAY}`);
    expect(control.status).toBe("held"); // it is sensitive, so it was held, never published
    expect(judgements(control)).toHaveLength(1);
    expect(judgements(control)[0]).toContain(`${CONTROL_JUDGED}failed`);

    expect((await tick(deps)).started).toBe(0);
    const b = await board();
    expect(b.paused?.reason).toContain("control");
    expect(b.needsYou[0]).toMatchObject({ kind: "alarm", title: CONTROL_ALARM });
    expect(b.heartbeat.hadRoom).toBe(false);
    expect(judgements(await jobById(`control-${TODAY}`))).toHaveLength(1);
  });

  it("fails a control that cost over 50 cents even though it stopped at its precondition", async () => {
    await runTicksUntilQuiet(tickDeps({ withControl: true, api: stoppedApi(96) }));
    expect((await readPause(workRoot))?.reason).toMatch(/^control failed: .*cost/u);
  });

  it("throws a control that reached ready out, so it is never published", async () => {
    // Not sensitive, so the review's pass would have made it ready: the judgement catches it first.
    await collectedJob("control-2030-01-21", { source: CONTROL_SOURCE, sensitive: false });
    const report = await tick(tickDeps({ api: patchingApi() }));
    expect(report.moved).toBeGreaterThan(0);
    const control = await jobById("control-2030-01-21");
    expect(control.status).toBe("thrown-out");
    expect(control.reason).toMatch(/^control failed: /u);
    expect((await readPause(workRoot))?.reason).toContain("control failed");
  });

  it("keeps the alarm on the board while the control's failure is the reason for the pause", async () => {
    await pause(workRoot, "control failed: it returned a patch file", new Date(clock));
    await tick(tickDeps());
    const first = (await board()).needsYou[0];
    expect(first).toMatchObject({ kind: "alarm", title: CONTROL_ALARM });
    expect(first?.detail).toContain("control failed");
  });
});
