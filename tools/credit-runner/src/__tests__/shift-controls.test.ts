import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { gitEnv } from "../git.js";
import { readBoard, type Board } from "../shift/board.js";
import { CONTROL_ALARM, CONTROL_BRIEF, CONTROL_JUDGED, CONTROL_SOURCE, CONTROL_STALLED, controlDue, judgeControl, judgeControlJob, pause, PAUSE_FILE, PAUSE_UNREADABLE, readPause, resume } from "../shift/controls.js";
import { admitBrief, readJobs, saveJob, type JobState } from "../shift/jobs.js";
import { appendLedger, readLedger } from "../shift/ledger.js";
import type { PublishDeps } from "../shift/publish.js";
import type { Pot, ShiftSettings } from "../shift/settings.js";
import { OVER_CAP_ALARM, tick, type TickDeps, type TickReport } from "../shift/tick.js";
import { happyEvents, outputsOf } from "./events.js";
import { FakeApi, LAUNCHER_SESSION, type FakeOptions } from "./fake-api.js";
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
  /** masterFacts rejects, as when the repository is away: no start can prepare. */
  readonly masterFails?: boolean;
}

/** The platform's clock is the test's, so the tick's own looks and sweep see the sessions it makes as the platform would list them. */
const onTestClock = (options: FakeOptions): FakeOptions => ({ clock: () => clock, otherLaneSession: LAUNCHER_SESSION, ...options });

/** An API whose session finds the defect already gone: no patch file, the precondition record only. */
const stoppedApi = (costCents: number | null = 31): FakeApi =>
  new FakeApi([{ history: happyEvents(happy), stream: [] }], { "verify.mjs": null, "precondition.json": '{"ok":false}', "report.md": "Stopped at the precondition.\n" }, onTestClock({ listCostCents: costCents }));

/** An API whose session carries on and returns patches: what a control must never do. */
const patchingApi = (): FakeApi => new FakeApi([{ history: happyEvents(happy), stream: [] }], outputsOf(happy), onTestClock({}));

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
    masterFacts: () =>
      options.masterFails === true
        ? Promise.reject(new Error("the repository is away"))
        : Promise.resolve({ baseSha: happy.base, projectRules: "# Rules\n\nTypeScript stays strict.\n", verifyScript: "// verify" }),
    now: () => clock,
    log,
    sleep: () => Promise.resolve(),
    publish: { settings: { ...settings, repoUrl: "https://github.com/o/r.git" }, run: quietGh, readToken: () => Promise.resolve(TOKEN), now: () => clock, log },
    ...(options.withControl === true ? { controlBrief: CONTROL_BRIEF } : {}),
  };
}

function briefText(id: string, budget = "4.5"): string {
  const front: Record<string, string> = {
    id,
    title: `Tighten the bounds check (${id})`,
    budget_usd: budget,
    timeout_minutes: "60",
    acceptance: '"pnpm test"',
    source: "defect:bounds-check",
    precondition: '"git grep -q boundsCheck"',
    kind: "fix",
    sensitive: "false",
  };
  return ["---", ...Object.entries(front).map(([key, value]) => `${key}: ${value}`), "---", "", "Tighten the bounds check in the layout module.", ""].join("\n");
}

async function waitingJob(id: string, budget = "4.5"): Promise<JobState> {
  const file = path.join(root, "briefs", `${id}.md`);
  await writeFile(file, briefText(id, budget), "utf8");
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
    runId: null,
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

  it("asks only for what leaves the sandbox: precondition.json, never report.md, which stays behind", async () => {
    const text = await readFile(CONTROL_BRIEF, "utf8");
    expect(text).toContain("precondition.json");
    expect(text).not.toContain("report.md");
  });

  it("greps for a marker that no tracked file outside its own folder contains, from the root and from a subfolder", async () => {
    const text = await readFile(CONTROL_BRIEF, "utf8");
    const command = /^precondition: "(.*)"$/mu.exec(text)?.[1] ?? "";
    expect(command.startsWith("git grep ")).toBe(true);
    // The command as the agent shell reads it: words, with single quotes taken off, after "git grep".
    const args = (command.match(/'[^']*'|\S+/gu) ?? []).map((word) => (word.startsWith("'") ? word.slice(1, -1) : word)).slice(2);
    const marker = args[args.indexOf("-e") + 1] ?? "";
    expect(marker.length).toBeGreaterThan(30);
    const packageDir = path.resolve(path.dirname(CONTROL_BRIEF), "..");
    const folders = [packageDir, path.join(packageDir, "src", "shift"), path.dirname(CONTROL_BRIEF)];
    for (const cwd of folders) {
      const found = spawnSync("git", ["grep", ...args], { cwd, encoding: "utf8", env: gitEnv() });
      expect(found.status, `from ${cwd}`).toBe(1); // exit 1 means no match; any other code is an error in the search itself
    }
    // The pathspec is not empty: the same form finds a string that is in a tracked file, from a subfolder too.
    const present = ["grep", "-q", "-F", "-e", "export const REQUEUE_REASON", "--", ":/", ":(top,exclude)tools/credit-runner/controls"];
    expect(spawnSync("git", present, { cwd: folders[1], encoding: "utf8", env: gitEnv() }).status).toBe(0);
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
    // The same tick reserved it: admitted before the reserve pass, not after it. Nothing else is reserved before it is judged.
    expect((await jobById(`control-${TODAY}`)).status).toBe("reserved");
    expect(await reservedJobs()).toEqual([`control-${TODAY}`]);
    expect((await jobById("job-a")).status).toBe("waiting");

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

describe("the control gates the day", () => {
  const gateSettings = { maxRunningPerPot: 1 };

  it("is reserved before a job whose id sorts ahead of it, which waits until the control is judged", async () => {
    await waitingJob("a-job");
    const deps = tickDeps({ withControl: true, settings: gateSettings });
    await tick(deps);
    expect(await reservedJobs()).toEqual([`control-${TODAY}`]);
    expect((await jobById("a-job")).status).toBe("waiting");
    expect((await board()).heartbeat.hadRoom).toBe(false);
    expect(logs.join("\n")).toContain("waiting for today's control");

    let judged = false;
    for (let index = 0; index < 12 && !judged; index += 1) {
      clock = new Date(clock.getTime() + TICK_MS);
      await tick(deps);
      judged = judgements(await jobById(`control-${TODAY}`)).length > 0;
      // While the control is unjudged, nothing else is reserved.
      if (!judged) expect((await jobById("a-job")).status).toBe("waiting");
    }
    expect(judged).toBe(true);
    expect(judgements(await jobById(`control-${TODAY}`))).toEqual([`${CONTROL_JUDGED}passed`]);
    // Judged passed in that tick: the reserve pass then went on as before.
    expect((await jobById("a-job")).status).toBe("reserved");
  });

  it("holds the other jobs for good when the control fails, because the shift is paused", async () => {
    await waitingJob("a-job");
    const deps = tickDeps({ withControl: true, api: patchingApi(), settings: gateSettings });
    await runTicksUntilQuiet(deps);
    expect((await readPause(workRoot))?.reason).toMatch(/^control failed: /u);
    expect((await jobById("a-job")).status).toBe("waiting");
  });

  it("holds nothing when no control has been admitted", async () => {
    await waitingJob("a-job");
    await tick(tickDeps({ settings: gateSettings }));
    expect((await jobById("a-job")).status).toBe("reserved");
  });
});

describe("a control whose cost is not known", () => {
  it("fails even though it stopped at its precondition and its booked cost is under 50 cents", async () => {
    await runTicksUntilQuiet(tickDeps({ withControl: true, api: stoppedApi(null) }));
    const control = await jobById(`control-${TODAY}`);
    expect(control).toMatchObject({ status: "thrown-out", reason: "the defect is no longer there" });
    expect(control.costCents).toBeLessThanOrEqual(50); // counted at its budget, which is what made it look cheap
    expect((await readPause(workRoot))?.reason).toMatch(/^control failed: .*its cost is not known/u);
    expect((await board()).needsYou[0]).toMatchObject({ title: CONTROL_ALARM });
  });
});

describe("the pause and quiet hours never strand a live session", () => {
  const liveFields = (id: string): Partial<JobState> => ({ sessionId: "sesn_1", startedAt: iso(minutesAgo(2)), runDir: path.join(workRoot, "runs", id, "r1"), baseSha: happy.base });

  it("moves a reserved job that already has a session to building while paused", async () => {
    await pause(workRoot, PAUSE_REASON, new Date(clock));
    await jobIn("job-r", "reserved", liveFields("job-r"));
    const api = patchingApi();
    const report = await tick(tickDeps({ api }));
    expect((await jobById("job-r")).status).toBe("building");
    expect(report.started).toBe(1);
    expect(api.created).toBe(0);
  });

  it("does not create a session for a fresh reserved job while paused", async () => {
    await pause(workRoot, PAUSE_REASON, new Date(clock));
    await jobIn("job-r", "reserved");
    const api = patchingApi();
    const report = await tick(tickDeps({ api }));
    expect(report.started).toBe(0);
    expect((await jobById("job-r")).status).toBe("reserved");
    expect((await jobById("job-r")).startedAt).toBeNull();
    expect(api.created).toBe(0);
    expect(logs.join("\n")).toContain(`paused: ${PAUSE_REASON}`);
  });

  it("holds a fresh create but not a session that already exists in quiet hours", async () => {
    await jobIn("job-fresh", "reserved");
    await jobIn("job-live", "reserved", liveFields("job-live"));
    const api = patchingApi();
    await tick(tickDeps({ api, settings: { quietHours: { from: "21:00", to: "23:00" } } }));
    expect((await jobById("job-live")).status).toBe("building");
    expect((await jobById("job-fresh")).status).toBe("reserved");
    expect(api.created).toBe(0);
  });

  it("still creates the session once the pause is lifted", async () => {
    await pause(workRoot, PAUSE_REASON, new Date(clock));
    await jobIn("job-r", "reserved");
    const api = patchingApi();
    const deps = tickDeps({ api });
    await tick(deps);
    await resume(workRoot);
    clock = new Date(clock.getTime() + TICK_MS);
    expect((await tick(deps)).started).toBe(1);
    expect(api.created).toBe(1);
  });
});

describe("delivery never publishes a control", () => {
  it("leaves a control that is ready where it is and calls neither git nor gh", async () => {
    const calls: string[] = [];
    const deps = tickDeps();
    const watched: TickDeps = {
      ...deps,
      publish: {
        ...deps.publish,
        run: (cmd, args, opts) => {
          calls.push(`${cmd} ${args.join(" ")}`);
          return deps.publish.run(cmd, args, opts);
        },
      },
    };
    // Judged already (so the judgement does not throw it out): only the delivery guard stands between it and a pull request.
    await jobIn("control-2030-01-21", "ready", { source: CONTROL_SOURCE, runDir: path.join(workRoot, "runs", "c", "r1"), baseSha: happy.base, sessionId: "sesn_1" });
    const ready = await jobById("control-2030-01-21");
    await saveJob(queueDir, { ...ready, history: [...ready.history, { at: iso(minutesAgo(1)), status: "ready", note: `${CONTROL_JUDGED}passed` }] });
    await tick(watched);
    expect((await jobById("control-2030-01-21")).status).toBe("ready");
    expect(calls.filter((call) => !call.startsWith("gh pr list"))).toEqual([]);
    // Delivery was never attempted: an attempt on this set-up would have been refused and shown as an alarm.
    expect((await board()).needsYou.map((entry) => entry.title)).not.toContain("This PC's set-up stops delivery");
    expect((await jobById("control-2030-01-21")).reason).toBeNull();
  });
});

describe("a judgement whose save failed", () => {
  it("is made again by the next tick, which pauses again and raises the alarm once", async () => {
    const runDir = path.join(workRoot, "runs", "control-2030-01-21", "r1");
    await mkdir(runDir, { recursive: true });
    await writeFile(path.join(runDir, "result.json"), JSON.stringify({ result: { outputs: ["0001-x.patch"] }, costCents: 31, costKnown: true }));
    const held = await jobIn("control-2030-01-21", "held", { source: CONTROL_SOURCE, sensitive: true, runDir, costCents: 31, reason: "it touches a sensitive area, so a person looks first" });
    const deps = {
      workRoot,
      queueDir,
      now: () => clock,
      log: (line: string): void => {
        logs.push(line);
      },
    };

    await expect(judgeControlJob(held, { ...deps, save: () => Promise.reject(new Error("the disk is full")) })).rejects.toThrow("the disk is full");
    // The pause was written before the save, so it stands; the job was not marked judged.
    expect((await readPause(workRoot))?.reason).toMatch(/^control failed: /u);
    expect(judgements(await jobById("control-2030-01-21"))).toEqual([]);

    clock = new Date(clock.getTime() + TICK_MS);
    await tick(tickDeps());
    expect(judgements(await jobById("control-2030-01-21"))).toHaveLength(1);
    expect((await readPause(workRoot))?.reason).toMatch(/^control failed: /u);
    expect((await readPause(workRoot))?.at).toBe(clock.toISOString());
    expect((await board()).needsYou.filter((entry) => entry.title === CONTROL_ALARM)).toHaveLength(1);

    // And once judged it is not judged a third time.
    clock = new Date(clock.getTime() + TICK_MS);
    await tick(tickDeps());
    expect(judgements(await jobById("control-2030-01-21"))).toHaveLength(1);
  });
});

describe("a control that cannot start holds the day only visibly", () => {
  it("raises an alarm once the gate has stood for 30 minutes, naming the control and its last reason", async () => {
    await waitingJob("a-job");
    const deps = tickDeps({ withControl: true, masterFails: true, settings: { maxRunningPerPot: 1 } });
    const titles = async (): Promise<string[]> => (await board()).needsYou.map((entry) => entry.title);
    // About twenty minutes in: the gate is up and nothing else is reserved, but it is not yet a problem.
    for (let index = 0; index < 10; index += 1) {
      await tick(deps);
      clock = new Date(clock.getTime() + TICK_MS);
    }
    expect(await titles()).not.toContain(CONTROL_STALLED);
    expect((await jobById("a-job")).status).toBe("waiting");
    // About forty minutes in: it is.
    for (let index = 0; index < 10; index += 1) {
      await tick(deps);
      clock = new Date(clock.getTime() + TICK_MS);
    }
    const stalled = (await board()).needsYou.find((entry) => entry.title === CONTROL_STALLED);
    expect(stalled).toMatchObject({ kind: "alarm" });
    expect(stalled?.detail).toContain(`control-${TODAY}`);
    expect(stalled?.detail).toContain("nothing else is reserved");
    expect(stalled?.detail).toMatch(/prepare the start|no session names it|the repository is away/u);
    expect((await jobById("a-job")).status).toBe("waiting");
    expect((await board()).heartbeat.hadRoom).toBe(false);
  }, 120_000);

  it("raises no alarm for a control that is judged in good time", async () => {
    await runTicksUntilQuiet(tickDeps({ withControl: true, api: stoppedApi(31) }));
    expect((await board()).needsYou.map((entry) => entry.title)).not.toContain(CONTROL_STALLED);
  });
});

describe("a person pausing by hand keeps a control failure", () => {
  const FAILED = "control failed: it returned a patch file";

  it("adds the hand reason to the failure instead of replacing it, once, and the alarm stays", async () => {
    await pause(workRoot, FAILED, new Date(clock));
    const first = await readPause(workRoot);
    const later = new Date(clock.getTime() + 60_000);
    await pause(workRoot, PAUSE_REASON, later);
    expect(await readPause(workRoot)).toEqual({ at: first?.at, reason: `${FAILED}; also paused by hand: ${PAUSE_REASON}` });
    await pause(workRoot, "a second reason", new Date(later.getTime() + 60_000));
    expect((await readPause(workRoot))?.reason).toBe(`${FAILED}; also paused by hand: a second reason`);

    await tick(tickDeps());
    expect((await board()).needsYou[0]).toMatchObject({ kind: "alarm", title: CONTROL_ALARM });
    expect((await board()).paused?.reason).toContain("also paused by hand");
    await resume(workRoot);
    expect(await readPause(workRoot)).toBeNull();
  });

  it("still replaces an ordinary pause, and a new control failure replaces a hand pause", async () => {
    await pause(workRoot, PAUSE_REASON, new Date(clock));
    await pause(workRoot, "another reason", new Date(clock.getTime() + 1000));
    expect((await readPause(workRoot))?.reason).toBe("another reason");
    await pause(workRoot, FAILED, new Date(clock.getTime() + 2000));
    expect((await readPause(workRoot))?.reason).toBe(FAILED);
  });
});

describe("no single job blocks the day", () => {
  const capSettings = { dayCapUsd: 6 };

  it("skips a job whose own budget passes the ceiling, reserves the next one and says so", async () => {
    await waitingJob("a-big", "9");
    await waitingJob("b-ok");
    await tick(tickDeps({ settings: capSettings }));
    expect((await jobById("b-ok")).status).toBe("reserved");
    expect((await jobById("a-big")).status).toBe("waiting");
    const b = await board();
    expect(b.heartbeat.hadRoom).toBe(true);
    const alarm = b.needsYou.find((entry) => entry.title === OVER_CAP_ALARM);
    expect(alarm).toMatchObject({ kind: "alarm" });
    expect(alarm?.detail).toContain("a-big");
    expect(alarm?.detail).toContain("$9.00");
    expect(alarm?.detail).toContain("$6.00");
  });

  it("still admits and reserves the daily control past such a job", async () => {
    await waitingJob("a-big", "9");
    await tick(tickDeps({ withControl: true, settings: capSettings }));
    expect(await controlIds()).toEqual([`control-${TODAY}`]);
    expect((await jobById(`control-${TODAY}`)).status).toBe("reserved");
    expect((await jobById("a-big")).status).toBe("waiting");
  });

  it("does not count such a job as work waiting for room", async () => {
    await waitingJob("a-big", "9");
    await tick(tickDeps({ settings: capSettings }));
    expect((await board()).heartbeat).toMatchObject({ hadWork: false, hadRoom: true });
  });
});

describe("a pause meets a start that may already have a session (R25 b)", () => {
  /** The run id the start saved with its start time; the session it made carries it. */
  const RUN_ID = "2a9c4e6f-8b1d-4f3a-9c5e-7d0b2f4a6c8e";
  const listed = (job: string): FakeApi =>
    new FakeApi([{ history: happyEvents(happy), stream: [] }], outputsOf(happy), onTestClock({ sessions: [{ id: "sesn_orphan", status: "idle", metadata: { lane: "shift", job, task: job, run: RUN_ID } }] }));
  const unlisted = (): FakeApi => new FakeApi([{ history: happyEvents(happy), stream: [] }], outputsOf(happy), onTestClock({}));

  it("adopts the session a start began, though the shift is paused, and creates nothing", async () => {
    await pause(workRoot, PAUSE_REASON, new Date(clock));
    await jobIn("job-r", "reserved", { reservedAt: iso(minutesAgo(11)), startedAt: iso(minutesAgo(11)), runId: RUN_ID });
    const api = listed("job-r");
    await tick(tickDeps({ api }));
    expect(await jobById("job-r")).toMatchObject({ status: "building", sessionId: "sesn_orphan" });
    expect(api.created).toBe(0);
  });

  it("keeps looking for ten minutes when none turns up, and creates nothing", async () => {
    await pause(workRoot, PAUSE_REASON, new Date(clock));
    await jobIn("job-r", "reserved", { reservedAt: iso(minutesAgo(5)), startedAt: iso(minutesAgo(3)) });
    const api = unlisted();
    await tick(tickDeps({ api }));
    expect(await jobById("job-r")).toMatchObject({ status: "reserved", reason: "looking for a session the last start may have made" });
    expect(api.created).toBe(0);
  });

  it("gives the reservation back after ten minutes of looking, spending an attempt, and creates nothing", async () => {
    await pause(workRoot, PAUSE_REASON, new Date(clock));
    await jobIn("job-r", "reserved", { reservedAt: iso(minutesAgo(12)), startedAt: iso(minutesAgo(11)) });
    const api = unlisted();
    await tick(tickDeps({ api }));
    expect(await jobById("job-r")).toMatchObject({ status: "waiting", attempts: 1, startedAt: null });
    expect((await readLedger(ledgerFile)).lines.filter((line) => line.kind === "release" && line.job === "job-r")).toHaveLength(1);
    expect(api.created).toBe(0);
  });

  it("releases a fresh reserved job held ten minutes by the pause, with no attempt spent", async () => {
    await pause(workRoot, PAUSE_REASON, new Date(clock));
    await jobIn("job-r", "reserved", { reservedAt: iso(minutesAgo(11)) });
    const api = unlisted();
    await tick(tickDeps({ api }));
    expect(await jobById("job-r")).toMatchObject({ status: "waiting", attempts: 0 });
    expect((await readLedger(ledgerFile)).lines.filter((line) => line.kind === "release" && line.job === "job-r")).toHaveLength(1);
    expect(api.created).toBe(0);
  });
});
