import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, renameSync } from "node:fs";
import { appendFile, mkdir, mkdtemp, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { BadRequestError } from "@anthropic-ai/sdk";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { gitEnv } from "../git.js";
import type { SessionListing } from "../sandbox/api.js";
import { readBoard, type Board } from "../shift/board.js";
import { pause, readPause, resume } from "../shift/controls.js";
import { admitBrief, readJobs, saveJob, type JobState } from "../shift/jobs.js";
import { appendLedger, readLedger } from "../shift/ledger.js";
import { GPU_SCOPE_RULE, NO_TOKEN_REASON, PUBLISH_CHILD_TIMEOUT_MS, PUBLISHER_MARKER, type PublishDeps } from "../shift/publish.js";
import type { Pot, ShiftSettings } from "../shift/settings.js";
import { TICK_LOCK, TICK_LOCK_STALE_MS, tick, withTickLock, type TickDeps, type TickReport } from "../shift/tick.js";
import { happyEvents, outputsOf } from "./events.js";
import { FakeApi, LAUNCHER_SESSION, type FakeOptions } from "./fake-api.js";
import { BASE_FILES, FIX, patchFixture, type PatchFixture } from "./patch-fixture.js";

// The tick against a FakeApi per pot and a fake gh and gitleaks. git runs for
// real on throwaway repositories: collect's review fetches the base from the
// patch fixture's repository, and delivery rebuilds the branch in a publisher
// clone of it. Nothing reaches Anthropic or GitHub, and no real token exists.

const NOW = new Date(2030, 0, 21, 22, 0, 0); // local time, so "today" is the same day in any time zone
const GITHUB_URL = "https://github.com/o/r.git";
const GITLEAKS = "fake-gitleaks";
const TOKEN = "test-token-not-real";
const CYCLE = "2030-01-01";
const TICK_MS = 2 * 60_000;
const LEDGER_ALARM = "The ledger has a line that cannot be read";
const JOB_FILE_ALARM = "A job's state file cannot be read";
const NOT_ADVANCED = "A job could not be advanced";
const POT_IDS = ["pot-1", "pot-2", "pot-3"] as const;

const pot = (id: string, over: Partial<Pot> = {}): Pot => ({
  id,
  label: `Label ${id}`,
  keyFile: `${id}.key`,
  grantUsd: 100,
  cycleStart: CYCLE,
  cycleEnd: "2030-02-01",
  reserveUsd: 10,
  confirmedNoCard: true,
  hold: null,
  ...over,
});

let fixtureRoot = "";
let happy: PatchFixture;
beforeAll(async () => {
  fixtureRoot = await mkdtemp(path.join(tmpdir(), "shift-tick-fixture-"));
  // The base holds the repository's own GPU scope rule, as master does: delivery asks it before every push.
  const gpuRule = readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..", GPU_SCOPE_RULE), "utf8");
  happy = await patchFixture(path.join(fixtureRoot, "happy"), [FIX], { baseFiles: { ...BASE_FILES, [GPU_SCOPE_RULE]: gpuRule } });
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
  root = await mkdtemp(path.join(tmpdir(), "shift-tick-"));
  workRoot = path.join(root, "work");
  queueDir = path.join(workRoot, "queue");
  ledgerFile = path.join(workRoot, "ledger.jsonl");
  await mkdir(path.join(root, "briefs"), { recursive: true });
  await mkdir(workRoot, { recursive: true });
  // The tick only checks that each pot's key file exists; these are placeholders nothing reads.
  await mkdir(path.join(root, "keys"), { recursive: true });
  for (const id of POT_IDS) await writeFile(path.join(root, "keys", `${id}.key`), "placeholder, never read\n");
  clock = NOW;
  logs = [];
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const iso = (date: Date): string => date.toISOString();
const minutesAgo = (minutes: number): Date => new Date(clock.getTime() - minutes * 60_000);
const localAt = (hhmm: string): Date => {
  const [hours = 0, minutes = 0] = hhmm.split(":").map(Number);
  return new Date(2030, 0, 21, hours, minutes, 0);
};

function settingsWith(over: Partial<ShiftSettings> = {}): ShiftSettings {
  return {
    workRoot,
    keyDir: path.join(root, "keys"),
    repoUrl: happy.url,
    baseBranch: "master",
    publisherRepo: path.join(workRoot, "publisher"),
    gitleaksPath: GITLEAKS,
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

interface Call {
  readonly cmd: string;
  readonly args: readonly string[];
  readonly env: Readonly<Record<string, string>>;
}

interface PrRow {
  readonly number: number;
  readonly url: string;
  readonly state: "OPEN" | "CLOSED" | "MERGED";
  readonly isDraft: boolean;
  readonly isCrossRepository: boolean;
  readonly headRefName: string;
}

type RunOut = Awaited<ReturnType<PublishDeps["run"]>>;

/** "--name=value" or "--name value". */
function flag(args: readonly string[], name: string): string | undefined {
  const index = args.findIndex((arg) => arg === name || arg.startsWith(`${name}=`));
  if (index < 0) return undefined;
  const arg = args[index] ?? "";
  return arg.includes("=") ? arg.slice(arg.indexOf("=") + 1) : args[index + 1];
}

/** gh answers from `prs`; gitleaks finds nothing; git runs for real, except the push-URL question and any merge conflicts asked for. */
class FakeGitHub {
  readonly calls: Call[] = [];
  readonly prs: PrRow[] = [];
  /** How many `git merge-tree` calls report a conflict with master (Infinity: every one). */
  mergeConflicts = 0;
  /** `gh pr list --head` fails, as when GitHub is away. */
  headListFails = false;
  /** `gh pr view` fails for these numbers. */
  readonly viewFails = new Set<number>();
  /** The GPU scope rule, which delivery runs with node, stops with an error. */
  scopeRuleFails = false;
  private nextNumber = 468;

  constructor(openOthers = 0) {
    for (let index = 0; index < openOthers; index += 1) {
      this.prs.push({ number: 100 + index, url: `https://github.com/o/r/pull/${String(100 + index)}`, state: "OPEN", isDraft: true, isCrossRepository: false, headRefName: `credit/other-${String(index)}` });
    }
  }

  readonly run: PublishDeps["run"] = (cmd, args, opts) => {
    const env = opts.env ?? {};
    this.calls.push({ cmd, args: [...args], env: { ...env } });
    if (cmd === "gh") return Promise.resolve(this.gh(args));
    if (cmd === GITLEAKS) return Promise.resolve({ code: 0, stdout: "[]", stderr: "" });
    if (cmd === process.execPath) {
      if (this.scopeRuleFails) return Promise.resolve({ code: 1, stdout: "", stderr: "GPU scope rejected: unexpected git diff output" });
      const child = spawnSync(cmd, [...args], { cwd: opts.cwd, env: { ...gitEnv(), ...env }, encoding: "utf8" });
      return Promise.resolve({ code: child.status ?? -1, stdout: child.stdout, stderr: child.stderr });
    }
    if (cmd !== "git") return Promise.resolve({ code: 127, stdout: "", stderr: `no such command ${cmd}` });
    // The clone really pushes to a local bare origin; this stands for one set up against GitHub.
    if (args.includes("get-url")) return Promise.resolve({ code: 0, stdout: `${GITHUB_URL}\n`, stderr: "" });
    if (args.includes("merge-tree") && this.mergeConflicts > 0) {
      this.mergeConflicts -= 1;
      return Promise.resolve({ code: 1, stdout: "", stderr: "" });
    }
    const child = spawnSync("git", [...args], { cwd: opts.cwd, env: { ...gitEnv(), ...env }, encoding: "utf8" });
    return Promise.resolve({ code: child.status ?? -1, stdout: child.stdout, stderr: child.stderr });
  };

  private gh(args: readonly string[]): RunOut {
    const ok = (value: unknown): RunOut => ({ code: 0, stdout: JSON.stringify(value), stderr: "" });
    if (args[0] === "pr" && args[1] === "list") {
      const head = flag(args, "--head");
      if (head !== undefined) {
        if (this.headListFails) return { code: 1, stdout: "", stderr: "HTTP 502: Bad Gateway" };
        return ok(this.prs.filter((pr) => pr.headRefName === head).map(({ number, url, state, isDraft, isCrossRepository }) => ({ number, url, state, isDraft, isCrossRepository })));
      }
      return ok(this.prs.filter((pr) => pr.state === "OPEN").map(({ headRefName, isCrossRepository }) => ({ headRefName, isCrossRepository })));
    }
    if (args[0] === "pr" && args[1] === "create") {
      const number = this.nextNumber;
      this.nextNumber += 1;
      const url = `https://github.com/o/r/pull/${String(number)}`;
      this.prs.push({ number, url, state: "OPEN", isDraft: args.includes("--draft"), isCrossRepository: false, headRefName: flag(args, "--head") ?? "" });
      return { code: 0, stdout: `${url}\n`, stderr: "" };
    }
    if (args[0] === "pr" && args[1] === "view") {
      const number = Number(args[2]);
      const row = this.prs.find((pr) => pr.number === number);
      if (row === undefined || this.viewFails.has(number)) return { code: 1, stdout: "", stderr: `GraphQL: Could not resolve to a PullRequest with the number of ${String(number)}.` };
      return ok({ state: row.state, isDraft: row.isDraft });
    }
    return { code: 1, stdout: "", stderr: `unexpected gh call: ${args.join(" ")}` };
  }

  ghCalls(): string[] {
    return this.calls.filter((call) => call.cmd === "gh").map((call) => call.args.join(" "));
  }

  creates(): number {
    return this.calls.filter((call) => call.cmd === "gh" && call.args[1] === "create").length;
  }
}

// The platform's clock is the test's, so a session a tick makes is listed from the time the test says it was made,
// and the tick's own looks and sweep see it as the platform would show it to them.
const finishedApi = (overrides: Record<string, string | null> = {}, options: FakeOptions = {}): FakeApi =>
  new FakeApi([{ history: happyEvents(happy), stream: [] }], outputsOf(happy, overrides), { clock: () => clock, otherLaneSession: LAUNCHER_SESSION, ...options });

interface DepsOptions {
  readonly settings?: Partial<ShiftSettings>;
  readonly gh?: FakeGitHub;
  readonly token?: string | null;
  readonly apis?: ReadonlyMap<string, FakeApi>;
}

function tickDeps(options: DepsOptions = {}): TickDeps {
  const settings = settingsWith(options.settings);
  const gh = options.gh ?? new FakeGitHub();
  const token = options.token === undefined ? TOKEN : options.token;
  const apis = options.apis ?? new Map(settings.pots.map((p) => [p.id, finishedApi()]));
  const log = (line: string): void => {
    logs.push(line);
  };
  return {
    settings,
    ledgerFile,
    queueDir,
    apiFor: (p) => {
      const api = apis.get(p.id);
      return api === undefined ? Promise.reject(new Error(`no fake API for ${p.id}`)) : Promise.resolve(api);
    },
    masterFacts: () => Promise.resolve({ baseSha: happy.base, projectRules: "# Rules\n\nTypeScript stays strict.\n", verifyScript: "// verify" }),
    now: () => clock,
    log,
    sleep: () => Promise.resolve(),
    // The review fetches the base from the fixture's repository; gh is asked about the GitHub repository it stands for.
    publish: { settings: { ...settings, repoUrl: GITHUB_URL }, run: gh.run, readToken: () => Promise.resolve(token), now: () => clock, log },
  };
}

function briefText(id: string): string {
  const front: Record<string, string> = {
    id,
    title: `Tighten the bounds check (${id})`,
    budget_usd: "4.5",
    timeout_minutes: "60",
    acceptance: '"pnpm --filter @omnitwin/api exec vitest run src/__tests__/bounds.test.ts"',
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

/** A job moved straight into `status` with these fields, saved, its budget reserved in its pot. */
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
  await appendLedger(ledgerFile, { v: 2, kind: "reserve", ts: job.reservedAt ?? iso(clock), pot: job.pot ?? "pot-1", cycle: CYCLE, job: id, amountCents: job.budgetCents });
  return job;
}

/** A job whose session finished in the cloud and is ready to collect. */
const collectedJob = (id: string): Promise<JobState> =>
  jobIn(id, "collected", { reservedAt: iso(minutesAgo(30)), sessionId: "sesn_1", startedAt: iso(minutesAgo(20)), runDir: path.join(workRoot, "runs", id, "r1"), baseSha: happy.base });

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

const kinds = async (): Promise<string[]> => (await readLedger(ledgerFile)).lines.map((line) => line.kind);

/** Ticks two minutes apart until one moves and starts nothing. */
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

/** A bare copy of the fixture's repository as origin, and the publisher's own clone of it inside the work root. */
async function makePublisher(): Promise<string> {
  const origin = path.join(root, "origin.git");
  execFileSync("git", ["clone", "--quiet", "--bare", fileURLToPath(happy.url), origin], { stdio: ["ignore", "pipe", "pipe"], env: gitEnv() });
  const publisher = path.join(workRoot, "publisher");
  execFileSync("git", ["-c", "core.autocrlf=false", "clone", "--quiet", origin, publisher], { stdio: ["ignore", "pipe", "pipe"], env: gitEnv() });
  await writeFile(path.join(publisher, PUBLISHER_MARKER), "made by the night shift's set-up step\n");
  return origin;
}

const branchesIn = (origin: string): string[] =>
  execFileSync("git", ["-C", origin, "for-each-ref", "--format=%(refname:short)", "refs/heads/credit/"], { encoding: "utf8", env: gitEnv() })
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");

/** Every file under `dir`, with its contents. */
async function snapshotOf(dir: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const entry of await readdir(dir, { withFileTypes: true, recursive: true })) {
    if (!entry.isFile()) continue;
    const file = path.join(entry.parentPath, entry.name);
    out[path.relative(dir, file)] = await readFile(file, "utf8");
  }
  return out;
}

async function writeStaleLock(at: Date): Promise<void> {
  await writeFile(path.join(workRoot, TICK_LOCK), `${JSON.stringify({ pid: 999999, at: iso(at), token: "an-older-tick" })}\n`);
}

describe("withTickLock and the tick's lock", () => {
  it("does nothing when another tick holds the lock", async () => {
    // Review Focus 2
    await waitingJob("job-a");
    await collectedJob("job-b");
    const deps = tickDeps();
    const before = await snapshotOf(workRoot);
    await withTickLock(workRoot, () => clock, async () => {
      expect(await tick(deps)).toMatchObject({ busy: true, moved: 0 });
    });
    expect(await snapshotOf(workRoot)).toEqual(before);
  });

  it("takes over a lock older than ten minutes", async () => {
    await writeStaleLock(minutesAgo(11));
    expect((await tick(tickDeps())).busy).toBe(false);
    await expect(stat(path.join(workRoot, TICK_LOCK))).rejects.toThrow();
    expect((await readdir(workRoot)).filter((name) => name.startsWith(TICK_LOCK))).toEqual([]);
  });

  it("leaves a lock younger than ten minutes in place and reports busy", async () => {
    await writeStaleLock(minutesAgo(9));
    expect(await tick(tickDeps())).toEqual({ busy: true, moved: 0, started: 0 });
    expect(JSON.parse(await readFile(path.join(workRoot, TICK_LOCK), "utf8"))).toMatchObject({ token: "an-older-tick" });
  });

  it("judges an unreadable lock by its file time, and takes it over once that is old", async () => {
    await writeFile(path.join(workRoot, TICK_LOCK), '{"pid": 12');
    // The file was written just now in real time; the test's clock is years later, so it is old.
    expect((await tick(tickDeps())).busy).toBe(false);
  });

  it("releases the lock when the work throws, and lets one holder in at a time", async () => {
    await expect(withTickLock(workRoot, () => clock, () => Promise.reject(new Error("boom")))).rejects.toThrow("boom");
    await expect(stat(path.join(workRoot, TICK_LOCK))).rejects.toThrow();
    const order: string[] = [];
    const outer = await withTickLock(workRoot, () => clock, async () => {
      order.push("outer");
      const inner = await withTickLock(workRoot, () => clock, () => Promise.resolve("inner ran"));
      order.push(inner);
      return "outer done";
    });
    expect([outer, ...order]).toEqual(["outer done", "outer", "busy"]);
  });
});

describe("tick", () => {
  it("starts nothing while the ledger has an unreadable line, and says so", async () => {
    // Review Focus 3
    await jobIn("job-r", "reserved", { reservedAt: iso(minutesAgo(1)) });
    await waitingJob("job-w");
    await appendFile(ledgerFile, '{"v":2,"kind":"reserve"\n');
    const report = await tick(tickDeps());
    expect(report.started).toBe(0);
    expect((await board()).needsYou[0]).toMatchObject({ kind: "alarm", title: LEDGER_ALARM });
    expect([(await jobById("job-r")).status, (await jobById("job-w")).status]).toEqual(["reserved", "waiting"]);
    expect(await kinds()).toEqual(["reserve"]);
    expect((await board()).heartbeat.hadRoom).toBe(false);
  });

  it("runs three jobs to two pull requests and one thrown out", async () => {
    const origin = await makePublisher();
    // One job per pot (a running limit of one); the third pot's session finds the defect already gone.
    const apis = new Map([
      ["pot-1", finishedApi()],
      ["pot-2", finishedApi()],
      ["pot-3", finishedApi({ "precondition.json": '{"ok":false}' })],
    ]);
    const gh = new FakeGitHub();
    const deps = tickDeps({ settings: { pots: [pot("pot-1"), pot("pot-2"), pot("pot-3")], maxRunningPerPot: 1 }, gh, apis });
    for (const id of ["job-a", "job-b", "job-c"]) await waitingJob(id);

    const reports = await runTicksUntilQuiet(deps);
    const b = await board();
    expect([b.today.landed, b.today.thrownOut, b.inHand.length, b.waiting.count]).toEqual([2, 1, 0, 0]);
    expect(b.record.filter((r) => r.kind === "pr")).toHaveLength(2);

    // One step per job per tick: reserve, start, follow, collect, publish.
    expect(reports.map((r) => [r.moved, r.started])).toEqual([[3, 0], [3, 3], [3, 0], [3, 0], [2, 0], [0, 0]]);
    expect(await jobById("job-c")).toMatchObject({ status: "thrown-out", reason: "the defect is no longer there" });
    expect((await jobById("job-a")).pr).toEqual({ number: 468, url: "https://github.com/o/r/pull/468", draft: true });
    // The fixture's own branch came with the copy; the shift pushed the other two.
    expect(branchesIn(origin)).toEqual(["credit/fixture", "credit/job-a", "credit/job-b"]);
    expect(gh.creates()).toBe(2);
    // Each pot paid for one session and settled it.
    expect(POT_IDS.map((id) => apis.get(id)?.created)).toEqual([1, 1, 1]);
    expect((await readLedger(ledgerFile)).lines.filter((line) => line.kind === "settle").map((line) => [line.job, line.pot])).toEqual([
      ["job-a", "pot-1"],
      ["job-b", "pot-2"],
      ["job-c", "pot-3"],
    ]);
    expect(b.heartbeat).toMatchObject({ hadWork: false });
    expect(b.writtenAt).toBe(iso(new Date(clock.getTime() - TICK_MS)));
  }, 180_000);

  it("starts nothing in quiet hours but still collects", async () => {
    clock = localAt("03:00");
    await collectedJob("finished-in-cloud");
    await jobIn("job-r", "reserved", { reservedAt: iso(minutesAgo(1)) });
    await waitingJob("job-w");
    const report = await tick(tickDeps({ settings: { quietHours: { from: "01:00", to: "07:00" } } }));
    expect(report.started).toBe(0);
    expect((await jobById("finished-in-cloud")).status).toBe("ready");
    expect([(await jobById("job-r")).status, (await jobById("job-w")).status]).toEqual(["reserved", "waiting"]);
    expect((await board()).heartbeat).toMatchObject({ hadWork: true, hadCredit: true, hadRoom: false });
  }, 120_000);

  it("treats quiet hours that run past midnight as one span", async () => {
    clock = localAt("23:30");
    await waitingJob("job-w");
    await tick(tickDeps({ settings: { quietHours: { from: "22:00", to: "06:00" } } }));
    expect((await jobById("job-w")).status).toBe("waiting");
    clock = localAt("06:00");
    await tick(tickDeps({ settings: { quietHours: { from: "22:00", to: "06:00" } } }));
    expect((await jobById("job-w")).status).toBe("reserved");
  });

  it("stops reserving at the day ceiling and at eight open pull requests", async () => {
    await waitingJob("job-w");
    // $40 already committed today: one more job of $4.50 would pass the ceiling.
    await appendLedger(ledgerFile, { v: 2, kind: "settle", ts: iso(minutesAgo(60)), pot: "pot-1", cycle: CYCLE, job: "earlier", sessionId: "sesn_x", costCents: 4000, costKnown: true, model: "m", requests: 1, inputTokens: 1, outputTokens: 1 });
    expect((await tick(tickDeps({ settings: { pots: [pot("pot-1", { grantUsd: 200 })] } }))).started).toBe(0);
    expect((await jobById("job-w")).status).toBe("waiting");
    expect((await board()).heartbeat.hadRoom).toBe(false);

    await rm(ledgerFile);
    expect((await tick(tickDeps({ gh: new FakeGitHub(8) }))).started).toBe(0);
    expect((await jobById("job-w")).status).toBe("waiting");
    expect(await kinds()).toEqual([]);
    expect((await board()).needsYou).toContainEqual(expect.objectContaining({ kind: "alarm", title: "8 night-shift pull requests are open" }));
    expect((await board()).heartbeat.hadRoom).toBe(false);

    await tick(tickDeps({ gh: new FakeGitHub(7) }));
    expect((await jobById("job-w")).status).toBe("reserved");
  });

  it("reserves without a GitHub token, since the count is unknown, and says so", async () => {
    await waitingJob("job-w");
    const gh = new FakeGitHub();
    await tick(tickDeps({ gh, token: null }));
    expect((await jobById("job-w")).status).toBe("reserved");
    expect(gh.calls).toEqual([]);
    expect((await board()).needsYou).toContainEqual(expect.objectContaining({ kind: "key", title: "No GitHub token yet" }));
  });

  it("stops reserving while the open pull requests cannot be counted", async () => {
    await waitingJob("job-w");
    const gh = new FakeGitHub();
    const deps = tickDeps({ gh });
    const failing: PublishDeps = { ...deps.publish, run: (cmd, args, opts) => (cmd === "gh" ? Promise.resolve({ code: 1, stdout: "", stderr: "HTTP 502" }) : gh.run(cmd, args, opts)) };
    await tick({ ...deps, publish: failing });
    expect((await jobById("job-w")).status).toBe("waiting");
    expect((await board()).needsYou).toContainEqual(expect.objectContaining({ kind: "alarm", title: "The open pull requests could not be counted" }));
  });

  it("reserves one job per free place, recounting after every reserve", async () => {
    for (const id of ["job-a", "job-b", "job-c"]) await waitingJob(id);
    const report = await tick(tickDeps({ settings: { pots: [pot("pot-1"), pot("pot-2")], maxRunningPerPot: 1 } }));
    expect(report.moved).toBe(2);
    expect((await readJobs(queueDir)).jobs.map((job) => [job.id, job.status, job.pot])).toEqual([
      ["job-a", "reserved", "pot-1"],
      ["job-b", "reserved", "pot-2"],
      ["job-c", "waiting", null],
    ]);
    expect(await kinds()).toEqual(["reserve", "reserve"]);
  });

  it("reads the ledger again after every reserve, so the day's ceiling holds within one tick", async () => {
    for (const id of ["job-a", "job-b", "job-c"]) await waitingJob(id);
    // Room for two jobs of $4.50 under a $9 ceiling, and a free place in every pot.
    await tick(tickDeps({ settings: { pots: [pot("pot-1"), pot("pot-2"), pot("pot-3")], dayCapUsd: 9 } }));
    expect((await readJobs(queueDir)).jobs.map((job) => job.status)).toEqual(["reserved", "reserved", "waiting"]);
  });

  it("follows a pull request to merged and never marks a draft ready", async () => {
    const gh = new FakeGitHub();
    gh.prs.push({ number: 470, url: "https://github.com/o/r/pull/470", state: "MERGED", isDraft: false, isCrossRepository: false, headRefName: "credit/opened-yesterday" });
    gh.prs.push({ number: 471, url: "https://github.com/o/r/pull/471", state: "CLOSED", isDraft: true, isCrossRepository: false, headRefName: "credit/closed-one" });
    gh.prs.push({ number: 472, url: "https://github.com/o/r/pull/472", state: "OPEN", isDraft: false, isCrossRepository: false, headRefName: "credit/marked-ready" });
    await jobIn("opened-yesterday", "pr-open", { pr: { number: 470, url: "https://github.com/o/r/pull/470", draft: true } });
    await jobIn("closed-one", "pr-open", { pr: { number: 471, url: "https://github.com/o/r/pull/471", draft: true } });
    await jobIn("marked-ready", "pr-open", { pr: { number: 472, url: "https://github.com/o/r/pull/472", draft: true } });
    await tick(tickDeps({ gh }));
    expect((await jobById("opened-yesterday")).status).toBe("merged");
    expect((await jobById("closed-one")).status).toBe("closed");
    // A person marked it ready on GitHub; the job only records what GitHub says.
    expect(await jobById("marked-ready")).toMatchObject({ status: "pr-open", pr: { number: 472, draft: false } });
    expect(gh.ghCalls().some((c) => c.includes("ready"))).toBe(false);
    expect(gh.ghCalls()).toContain("pr view 470 --repo o/r --json state,isDraft");
    // The token reaches gh only in that child's environment.
    expect(gh.calls.filter((call) => call.args[1] === "view").every((call) => call.env.GH_TOKEN === TOKEN)).toBe(true);
    expect(process.env.GH_TOKEN).not.toBe(TOKEN);
    expect(logs.join("\n")).not.toContain(TOKEN);
    expect((await board()).record.find((r) => r.title.includes("opened-yesterday"))).toMatchObject({ kind: "pr", pr: 470, prState: "merged" });
  });

  it("names the job it could not advance and carries on with the others", async () => {
    const gh = new FakeGitHub();
    gh.prs.push({ number: 470, url: "https://github.com/o/r/pull/470", state: "OPEN", isDraft: true, isCrossRepository: false, headRefName: "credit/broken-view" });
    gh.prs.push({ number: 471, url: "https://github.com/o/r/pull/471", state: "MERGED", isDraft: false, isCrossRepository: false, headRefName: "credit/fine-view" });
    gh.viewFails.add(470);
    await jobIn("broken-view", "pr-open", { pr: { number: 470, url: "https://github.com/o/r/pull/470", draft: true } });
    await jobIn("fine-view", "pr-open", { pr: { number: 471, url: "https://github.com/o/r/pull/471", draft: true } });
    await waitingJob("job-w");
    await tick(tickDeps({ gh }));
    expect((await jobById("fine-view")).status).toBe("merged");
    expect((await jobById("job-w")).status).toBe("reserved");
    const alarms = (await board()).needsYou.filter((entry) => entry.title === NOT_ADVANCED);
    expect(alarms).toHaveLength(1);
    expect(alarms[0]).toMatchObject({ kind: "alarm", detail: expect.stringContaining("broken-view") });
    expect(alarms[0]?.detail).toContain("pull request #470");
  });

  it("follows and collects readable jobs but starts and reserves nothing while a job folder cannot be read", async () => {
    // An unreadable job folder stops starts and reserves, while jobs already in hand are still followed and collected.
    await collectedJob("finished-in-cloud");
    await jobIn("job-r", "reserved", { reservedAt: iso(minutesAgo(1)) });
    await waitingJob("job-w");
    await mkdir(path.join(queueDir, "broken"), { recursive: true });
    await writeFile(path.join(queueDir, "broken", "state.json"), "{ not json");
    clock = new Date(NOW.getTime() + 7 * 60_000);
    await tick(tickDeps());
    expect((await jobById("finished-in-cloud")).status).toBe("ready");
    expect([(await jobById("job-r")).status, (await jobById("job-w")).status]).toEqual(["reserved", "waiting"]);
    const b = await board();
    expect(b.writtenAt).toBe(iso(clock));
    expect(b.needsYou).toContainEqual(expect.objectContaining({ kind: "alarm", title: JOB_FILE_ALARM, detail: expect.stringContaining("broken") }));
    expect(b.heartbeat.hadRoom).toBe(false);
  }, 120_000);

  it("writes lastStartAt at the first tick with work, credit and room, and at each real start", async () => {
    await waitingJob("job-a");
    await tick(tickDeps());
    expect((await board()).heartbeat).toEqual({ hadWork: true, hadCredit: true, hadRoom: true, lastStartAt: iso(NOW) });
    clock = new Date(NOW.getTime() + TICK_MS);
    const report = await tick(tickDeps());
    expect(report.started).toBe(1);
    expect((await board()).heartbeat.lastStartAt).toBe(iso(clock));
    clock = new Date(clock.getTime() + 40 * 60_000);
    await tick(tickDeps());
    expect((await board()).heartbeat.lastStartAt).toBe(iso(new Date(NOW.getTime() + TICK_MS)));
  });

  it("gives the arrival tick, not six hours back, for work that arrives after a quiet spell", async () => {
    await tick(tickDeps());
    expect((await board()).heartbeat).toEqual({ hadWork: false, hadCredit: true, hadRoom: true, lastStartAt: iso(NOW) });
    clock = new Date(NOW.getTime() + 3 * 60 * 60_000);
    await tick(tickDeps());
    expect((await board()).heartbeat.lastStartAt).toBe(iso(NOW));
    clock = new Date(NOW.getTime() + 6 * 60 * 60_000);
    await waitingJob("job-late");
    await tick(tickDeps());
    expect((await board()).heartbeat).toEqual({ hadWork: true, hadCredit: true, hadRoom: true, lastStartAt: iso(clock) });
  });

  it("queues a job once more when master moved under it, and only once", async () => {
    // Review Focus 5
    await makePublisher();
    const once = new FakeGitHub();
    once.mergeConflicts = 1;
    await waitingJob("conflicted");
    await runTicksUntilQuiet(tickDeps({ gh: once }));
    expect((await jobById("conflicted")).attempts).toBe(1);
    expect(await jobById("conflicted")).toMatchObject({ status: "pr-open", pr: { number: 468 } });
    expect((await jobById("conflicted")).history.map((entry) => entry.status)).toContain("thrown-out");

    const always = new FakeGitHub();
    always.mergeConflicts = Number.POSITIVE_INFINITY;
    await waitingJob("conflicted-twice");
    await runTicksUntilQuiet(tickDeps({ gh: always }));
    expect((await jobById("conflicted-twice")).status).toBe("thrown-out");
    expect(await jobById("conflicted-twice")).toMatchObject({ attempts: 1, reason: "master moved under it" });
    expect(always.creates()).toBe(0);
  }, 240_000);
});

/** A ready job whose run folder holds a collected record that passes publishJob's own reading of it, its session settled as collect settles it. */
async function readyJobWithRecord(id: string): Promise<JobState> {
  const runDir = path.join(workRoot, "runs", id, "r1");
  const outputs = path.join(runDir, "outputs");
  await mkdir(outputs, { recursive: true });
  const patch = path.join(outputs, "0001-fix.patch");
  const diffFile = path.join(outputs, "diff.patch");
  await writeFile(patch, "From 0 Mon Sep 17 00:00:00 2001\n");
  await writeFile(diffFile, "diff --git a/x b/x\n");
  const result = {
    sessionId: "sesn_1",
    status: "idle",
    stopped: true,
    archived: false,
    runningAfterFinish: false,
    stopInterrupted: false,
    stopReason: "end_turn",
    timedOut: false,
    listCostUsd: 2.87,
    activeSeconds: 600,
    requests: 2,
    inputTokens: 10,
    outputTokens: 5,
    cacheReadTokens: 0,
    cacheCreationTokens: 0,
    verify: null,
    verifyRuns: 1,
    outcome: null,
    errors: [],
    deniedAsks: 0,
    outputs: [patch, diffFile],
    outputNames: { [patch]: "0001-fix.patch", [diffFile]: "diff.patch" },
    refusedOutputs: [],
    leftOutputs: [],
  };
  const review = { verdict: "ready-for-review", reasons: [], flags: [], changed: ["M x"], patches: [patch], diffFile, repositoryUnreachable: false };
  await writeFile(path.join(runDir, "result.json"), JSON.stringify({ result, review, costCents: 287, costKnown: true }));
  const job = await jobIn(id, "ready", { sessionId: "sesn_1", runDir, baseSha: "c".repeat(40), costCents: 287 });
  // Collect's settle closed the reservation before the job went ready: no reservation stays open for it.
  await appendLedger(ledgerFile, { v: 2, kind: "settle", ts: iso(clock), pot: "pot-1", cycle: CYCLE, job: id, sessionId: "sesn_1", costCents: 287, costKnown: true, model: "m", requests: 2, inputTokens: 10, outputTokens: 5 });
  return job;
}

/** A folder that passes delivery's guard without being a clone of anything. */
async function guardOnlyPublisher(): Promise<void> {
  const publisher = path.join(workRoot, "publisher");
  await mkdir(publisher, { recursive: true });
  execFileSync("git", ["init", "--quiet", publisher], { stdio: ["ignore", "pipe", "pipe"], env: gitEnv() });
  await writeFile(path.join(publisher, PUBLISHER_MARKER), "made by the night shift's set-up step\n");
}

describe("tick: what delivery says", () => {
  it("keeps a job ready and asks for the key when there is no GitHub token", async () => {
    await readyJobWithRecord("needs-token");
    const report = await tick(tickDeps({ token: null }));
    expect(report.moved).toBe(0);
    expect(await jobById("needs-token")).toMatchObject({ status: "ready", reason: NO_TOKEN_REASON });
    expect((await board()).needsYou).toContainEqual(expect.objectContaining({ kind: "key", title: "No GitHub token yet" }));
  });

  it("keeps a job ready and raises an alarm when this PC's set-up refuses delivery", async () => {
    await readyJobWithRecord("bad-setup");
    const gh = new FakeGitHub();
    await tick(tickDeps({ gh }));
    expect((await jobById("bad-setup")).status).toBe("ready");
    expect(gh.calls).toEqual([]);
    const alarm = (await board()).needsYou.find((entry) => entry.title === "This PC's set-up stops delivery");
    expect(alarm).toMatchObject({ kind: "alarm", detail: expect.stringContaining("bad-setup") });
    expect(alarm?.detail).toContain("cannot be resolved");
  });

  it("keeps a job ready with the reason when delivery should be tried again", async () => {
    await guardOnlyPublisher();
    await readyJobWithRecord("try-again");
    const gh = new FakeGitHub();
    gh.headListFails = true;
    await tick(tickDeps({ gh }));
    expect(await jobById("try-again")).toMatchObject({ status: "ready", reason: expect.stringContaining("HTTP 502") });
    expect((await board()).needsYou).toEqual([]);
  });

  it("throws out a job whose patch is at fault, with the reason", async () => {
    await guardOnlyPublisher();
    const job = await readyJobWithRecord("bad-record");
    await rm(path.join(job.runDir ?? "", "result.json"));
    await tick(tickDeps());
    expect(await jobById("bad-record")).toMatchObject({ status: "thrown-out", reason: expect.stringContaining("result.json") });
    expect((await board()).record[0]).toMatchObject({ kind: "out", reason: expect.stringContaining("result.json"), costCents: null });
  });

  it("holds a job for a person, pushing nothing, when the GPU scope rule cannot be asked", async () => {
    const origin = await makePublisher();
    const gh = new FakeGitHub();
    gh.scopeRuleFails = true;
    await waitingJob("job-gpu");
    await runTicksUntilQuiet(tickDeps({ gh }));
    expect(await jobById("job-gpu")).toMatchObject({
      status: "held",
      reason: expect.stringMatching(/^whether the change needs the hardware GPU run is not known: the repository's GPU scope rule stopped with exit code 1/u),
    });
    // Only the fixture's own branch, which the bare copy of its repository carries: nothing was pushed.
    expect([gh.creates(), branchesIn(origin)]).toEqual([0, ["credit/fixture"]]);
    expect((await board()).record[0]).toMatchObject({ kind: "held", reason: expect.stringContaining("hardware GPU run") });
  });

  it("throws out a ready job that holds no run folder", async () => {
    await jobIn("no-run", "ready", { sessionId: "sesn_1", runDir: null, baseSha: "c".repeat(40) });
    await tick(tickDeps());
    expect(await jobById("no-run")).toMatchObject({ status: "thrown-out", reason: "the job holds no run folder, so there is nothing to publish" });
  });

  it("keeps a job ready and asks for the key when the token file cannot be read", async () => {
    await readyJobWithRecord("token-unreadable");
    const deps = tickDeps();
    await tick({ ...deps, publish: { ...deps.publish, readToken: () => Promise.reject(new Error("the GitHub token file github-token.txt cannot be read (EACCES)")) } });
    expect(await jobById("token-unreadable")).toMatchObject({ status: "ready", reason: "the GitHub token file cannot be read" });
    expect((await board()).needsYou).toContainEqual(expect.objectContaining({ kind: "key", title: "The GitHub token cannot be used" }));
  });
});

describe("tick: a tick that cannot finish", () => {
  const TICK_FAILED = "The tick could not finish";

  it("still writes its board, with an alarm, when the tick fails outside any job", async () => {
    await waitingJob("job-w");
    // The heartbeat file is a folder: the tick cannot read it after the passes.
    await mkdir(path.join(workRoot, "heartbeat.json"));
    clock = new Date(NOW.getTime() + 5 * 60_000);
    await expect(tick(tickDeps())).rejects.toThrow();
    const b = await board();
    expect(b.writtenAt).toBe(iso(clock));
    expect(b.needsYou[0]).toMatchObject({ kind: "alarm", title: TICK_FAILED, detail: expect.stringContaining("heartbeat.json") });
    // The full board: the pot, and the job reserved before the failure.
    expect(b.pots.map((p) => p.id)).toEqual(["pot-1"]);
    expect(b.inHand.map((h) => [h.id, h.stage])).toEqual([["job-w", "starting"]]);
    expect(b.heartbeat.hadRoom).toBe(false);
    await expect(stat(path.join(workRoot, TICK_LOCK))).rejects.toThrow();
  });

  it("falls back to the minimal board when even the full one cannot be built", async () => {
    // The queue is a file, so no job can be listed, then or after.
    await writeFile(queueDir, "not a folder");
    await expect(tick(tickDeps())).rejects.toThrow();
    const b = await board();
    expect(b.writtenAt).toBe(iso(clock));
    expect(b.needsYou).toEqual([expect.objectContaining({ kind: "alarm", title: TICK_FAILED })]);
    expect([b.pots, b.inHand, b.record]).toEqual([[], [], []]);
  });

  it("stops reserving, and still finishes, when the ledger cannot be read again after a reserve", async () => {
    for (const id of ["job-a", "job-b"]) await waitingJob(id);
    await appendLedger(ledgerFile, { v: 2, kind: "settle", ts: iso(minutesAgo(60)), pot: "pot-1", cycle: CYCLE, job: "earlier", sessionId: "sesn_x", costCents: 300, costKnown: true, model: "m", requests: 1, inputTokens: 1, outputTokens: 1 });
    const deps = tickDeps({ settings: { pots: [pot("pot-1"), pot("pot-2")] } });
    let broken = false;
    const report = await tick({
      ...deps,
      log: (line) => {
        logs.push(line);
        if (!broken && line.includes("reserved $")) {
          // Right after the first reserve line: the ledger becomes something no read can take.
          broken = true;
          renameSync(ledgerFile, `${ledgerFile}.aside`);
          mkdirSync(ledgerFile);
        }
      },
    });
    expect(report.moved).toBe(1);
    expect((await readJobs(queueDir)).jobs.map((job) => job.status)).toEqual(["reserved", "waiting"]);
    const b = await board();
    expect(b.needsYou[0]).toMatchObject({ kind: "alarm", title: LEDGER_ALARM });
    // The board counts from the last ledger read in full (the earlier settle), not from nothing.
    expect(b.today.spentCents).toBe(300);
    expect(b.inHand.map((h) => h.id)).toEqual(["job-a"]);
  });

  it("carries on when its log cannot be written", async () => {
    await waitingJob("job-w");
    const deps = tickDeps();
    const failing = (): void => {
      throw new Error("log down");
    };
    await tick({ ...deps, log: failing, publish: { ...deps.publish, log: failing } });
    expect((await jobById("job-w")).status).toBe("reserved");
    expect((await board()).writtenAt).toBe(iso(clock));
  });
});

describe("tick: its time and its lock", () => {
  const lockFile = (): string => path.join(workRoot, TICK_LOCK);
  const otherTicksLock = (): string => JSON.stringify({ pid: 1, at: iso(clock), token: "another-tick" });

  it("begins no job step once its time is up, and leaves the rest to the next tick", async () => {
    await jobIn("job-a", "reserved", { reservedAt: iso(minutesAgo(1)) });
    await jobIn("job-b", "reserved", { reservedAt: iso(minutesAgo(1)) });
    await waitingJob("job-w");
    const deps = tickDeps();
    // Each start takes two minutes of the tick's one-minute allowance.
    const slow: TickDeps = {
      ...deps,
      tickBudgetMs: 60_000,
      masterFacts: () => {
        clock = new Date(clock.getTime() + 2 * 60_000);
        return deps.masterFacts();
      },
    };
    expect((await tick(slow)).started).toBe(1);
    expect((await readJobs(queueDir)).jobs.map((job) => [job.id, job.status])).toEqual([
      ["job-a", "building"],
      ["job-b", "reserved"],
      ["job-w", "waiting"],
    ]);
    expect(logs.some((line) => line.includes("left for the next tick"))).toBe(true);
    expect((await board()).writtenAt).toBe(iso(clock));
    expect((await tick(slow)).started).toBe(1);
    expect((await jobById("job-b")).status).toBe("building");
  });

  it("writes a fresh time into its lock between passes, keeping its own token", async () => {
    await jobIn("job-a", "reserved", { reservedAt: iso(minutesAgo(1)) });
    await waitingJob("job-w");
    const deps = tickDeps();
    const seen: { readonly at: unknown; readonly token: unknown }[] = [];
    const readLock = (): void => {
      const lock = JSON.parse(readFileSync(lockFile(), "utf8")) as { at: unknown; token: unknown };
      seen.push({ at: lock.at, token: lock.token });
    };
    await tick({
      ...deps,
      masterFacts: () => {
        readLock();
        clock = new Date(clock.getTime() + 3 * 60_000);
        return deps.masterFacts();
      },
      log: (line) => {
        logs.push(line);
        if (line.includes("reserved $")) readLock();
      },
    });
    expect(seen.map((entry) => entry.at)).toEqual([iso(NOW), iso(new Date(NOW.getTime() + 3 * 60_000))]);
    expect(seen[1]?.token).toBe(seen[0]?.token);
  });

  it("keeps its lock fresh on a timer while the work runs", async () => {
    await withTickLock(
      workRoot,
      () => clock,
      async () => {
        clock = new Date(NOW.getTime() + 7 * 60_000);
        await new Promise((resolve) => setTimeout(resolve, 250));
        expect(JSON.parse(await readFile(lockFile(), "utf8"))).toMatchObject({ at: iso(clock) });
      },
      { refreshMs: 20 },
    );
    await expect(stat(lockFile())).rejects.toThrow();
  });

  it("knows when another tick has taken its lock, and leaves that lock alone", async () => {
    await withTickLock(workRoot, () => clock, async (lock) => {
      expect(await lock.refresh()).toBe(true);
      await writeFile(lockFile(), otherTicksLock());
      expect(await lock.refresh()).toBe(false);
    });
    expect(JSON.parse(await readFile(lockFile(), "utf8"))).toMatchObject({ token: "another-tick" });
  });

  it("stops, and writes nothing more, once another tick has taken its lock", async () => {
    await jobIn("job-a", "reserved", { reservedAt: iso(minutesAgo(1)) });
    await waitingJob("job-w");
    const apis = new Map([["pot-1", finishedApi()]]);
    const deps = tickDeps({ apis });
    await tick({
      ...deps,
      masterFacts: async () => {
        await writeFile(lockFile(), otherTicksLock());
        return deps.masterFacts();
      },
    });
    // The start it had begun looks at the lock just before it would save its start, and creates nothing: the
    // tick that holds the lock now may already have given the reservation back. Nothing after it begins, and
    // the board is left to the tick that holds the lock.
    expect(await jobById("job-a")).toMatchObject({ status: "reserved", startedAt: null, sessionId: null });
    expect(apis.get("pot-1")?.created).toBe(0);
    expect((await jobById("job-w")).status).toBe("waiting");
    expect(await readBoard(workRoot)).toBeNull();
    expect(JSON.parse(await readFile(lockFile(), "utf8"))).toMatchObject({ token: "another-tick" });
  });

  it("takes over a lock dated in the future beyond a small clock skew, and respects one within it", async () => {
    await writeStaleLock(new Date(clock.getTime() + 60_000));
    expect((await tick(tickDeps())).busy).toBe(true);
    await writeStaleLock(new Date(clock.getTime() + 30 * 60_000));
    expect((await tick(tickDeps())).busy).toBe(false);
  });

  it("bounds every delivery child well under the lock's stale age", () => {
    expect(PUBLISH_CHILD_TIMEOUT_MS).toBeLessThan(TICK_LOCK_STALE_MS / 2);
  });
});

describe("tick: other fixes", () => {
  it("reserves nothing in a pot that a start found empty in the same tick", async () => {
    const creditGone = new BadRequestError(
      400,
      { type: "error", error: { type: "invalid_request_error", message: "Your credit balance is too low to access the Anthropic API." } },
      undefined,
      new Headers(),
    );
    const apis = new Map([["pot-1", finishedApi({}, { createFails: creditGone })]]);
    await jobIn("job-a", "reserved", { reservedAt: iso(minutesAgo(1)) });
    await waitingJob("job-w");
    await tick(tickDeps({ apis }));
    expect((await jobById("job-a")).status).toBe("waiting");
    expect(await jobById("job-w")).toMatchObject({ status: "waiting", pot: null });
    expect((await readLedger(ledgerFile)).lines.map((line) => [line.kind, line.job])).toEqual([
      ["reserve", "job-a"],
      ["release", "job-a"],
    ]);
  });

  it("queues once more, on a later tick, a job whose requeue was never saved", async () => {
    const reason = "master moved under it";
    await jobIn("half-requeued", "thrown-out", { reason });
    const at = iso(minutesAgo(5));
    await jobIn("requeued-before", "thrown-out", {
      reason,
      attempts: 1,
      history: [
        { at, status: "waiting", note: "admitted" },
        { at, status: "thrown-out", note: reason },
        { at, status: "waiting", note: "queued once more" },
        { at, status: "thrown-out", note: reason },
      ],
    });
    await tick(tickDeps());
    expect(await jobById("half-requeued")).toMatchObject({ status: "waiting", attempts: 1, reason: null, pot: null });
    expect(await jobById("requeued-before")).toMatchObject({ status: "thrown-out", attempts: 1, reason });
  });

  it("has no room while every usable pot is at its running limit", async () => {
    await jobIn("job-b", "building", { reservedAt: iso(minutesAgo(30)), sessionId: "sesn_1", startedAt: iso(minutesAgo(20)), runDir: path.join(workRoot, "runs", "job-b", "r1"), baseSha: happy.base });
    await waitingJob("job-w");
    await tick(tickDeps({ settings: { maxRunningPerPot: 1 } }));
    expect((await jobById("job-w")).status).toBe("waiting");
    expect((await board()).heartbeat).toMatchObject({ hadWork: true, hadCredit: true, hadRoom: false });
  });

  it("reserves, the next day, a job whose reserve line was written but whose save failed: its own dead reservation never stands in its way", async () => {
    await waitingJob("job-a");
    await waitingJob("job-b");
    const api = finishedApi();
    const list = api.listSessions;
    const folder = path.join(queueDir, "job-a");
    // The sweep lists the pot just before the reserve pass: job-a's folder goes away then, so job-a's reserve line is
    // written and the save of the reserved job that follows it fails.
    api.listSessions = (createdSince) => {
      renameSync(folder, `${folder}-away`);
      api.listSessions = list;
      return list(createdSince);
    };
    // An $8 ceiling: one job of $4.50 a day.
    const deps = (): TickDeps => tickDeps({ apis: new Map([["pot-1", api]]), settings: { dayCapUsd: 8 } });
    await tick(deps());
    renameSync(`${folder}-away`, folder);
    expect(await kinds()).toEqual(["reserve"]);
    expect([(await jobById("job-a")).status, (await jobById("job-b")).status]).toEqual(["waiting", "waiting"]);
    expect((await board()).needsYou).toContainEqual(expect.objectContaining({ title: NOT_ADVANCED, detail: expect.stringContaining("job-a") }));
    // The reservation no job holds is named: it counts against today's ceiling, and it is what kept job-b out today.
    expect((await board()).needsYou).toContainEqual(
      expect.objectContaining({ kind: "alarm", title: "Today's spend counts a reservation no job holds", detail: expect.stringContaining("(job-a) is waiting, but its reservation of $4.50 in pot-1") }),
    );

    clock = new Date(2030, 0, 22, 10, 0, 0);
    await tick(deps());
    // job-a's new reserve supersedes the dead one; job-b then meets the ceiling, which job-a's live reservation fills.
    expect([(await jobById("job-a")).status, (await jobById("job-b")).status]).toEqual(["reserved", "waiting"]);
    expect((await readLedger(ledgerFile)).lines.map((line) => [line.kind, line.job])).toEqual([
      ["reserve", "job-a"],
      ["reserve", "job-a"],
    ]);
    expect((await board()).today.spentCents).toBe(450);
    expect((await board()).needsYou.map((entry) => entry.title)).not.toContain("Today's spend counts a reservation no job holds");
  });
});

describe("tick: the sweep of sessions no job holds", () => {
  const shiftSession = (id: string, job: string, run: string, status: SessionListing["status"] = "idle"): SessionListing => ({ id, status, metadata: { lane: "shift", job, task: job, run } });
  const apiListing = (sessions: readonly SessionListing[]): FakeApi => finishedApi({}, { sessions });
  const SWEPT_TITLE = "A session no job followed was stopped";

  it("stops and books a session no job holds before the reserve pass, so its booking counts first, and the board shows it for a day", async () => {
    await waitingJob("job-w");
    const api = apiListing([shiftSession("sesn_gone", "gone-job", "run-of-a-gone-start", "running")]);
    api.statuses = ["running"];
    const deps = tickDeps({ apis: new Map([["pot-1", api]]) });
    await tick(deps);
    expect([api.interrupts, api.archived]).toEqual([1, ["sesn_gone"]]);
    // Its job is not in the queue, and the platform reports no budget: the highest a brief may ask.
    expect((await readLedger(ledgerFile)).lines).toEqual([
      expect.objectContaining({ kind: "settle", pot: "pot-1", cycle: CYCLE, job: "gone-job:extra-session", sessionId: "sesn_gone", costCents: 5000, costKnown: false }),
    ]);
    // Booked before the reserve pass: the day's $40 ceiling is passed, so nothing is reserved.
    expect((await jobById("job-w")).status).toBe("waiting");
    expect(logs.some((line) => line.startsWith("reserves no more: the day's ceiling"))).toBe(true);
    const shown = (await board()).needsYou.filter((entry) => entry.title === SWEPT_TITLE);
    expect(shown).toEqual([{ kind: "alarm", title: SWEPT_TITLE, detail: "job gone-job, which is not in the queue: session sesn_gone in pot-1 was stopped and counted at $50.00, not known" }]);

    // A day later it is booked once and no longer shown.
    clock = new Date(clock.getTime() + 24 * 60 * 60_000 + 60_000);
    await tick(deps);
    expect((await readLedger(ledgerFile)).lines.filter((line) => line.kind === "settle")).toHaveLength(1);
    expect((await board()).needsYou.filter((entry) => entry.title === SWEPT_TITLE)).toEqual([]);
  });

  it("leaves a looking start's own session to its look, in a tick where the look failed and the sweep's listing worked", async () => {
    const run = "5b6c7d8e-9f0a-4b1c-8d2e-3f4a5b6c7d8e";
    await jobIn("job-r", "reserved", { reservedAt: iso(minutesAgo(5)), startedAt: iso(minutesAgo(3)), runId: run });
    const api = apiListing([shiftSession("sesn_mine", "job-r", run, "running")]);
    // The start pass's look lists first, and fails; the sweep's listing then works.
    api.listFailures = 1;
    const deps = tickDeps({ apis: new Map([["pot-1", api]]) });
    await tick(deps);
    expect(api.listCalls).toBe(2);
    expect(await jobById("job-r")).toMatchObject({ status: "reserved", sessionId: null, reason: expect.stringMatching(/^could not look for this job's session in pot-1/u) });
    expect([api.interrupts, api.archived]).toEqual([0, []]);
    expect((await readLedger(ledgerFile)).lines.filter((line) => line.kind === "settle")).toEqual([]);
    // The next tick's look adopts it.
    clock = new Date(clock.getTime() + TICK_MS);
    await tick(deps);
    expect(await jobById("job-r")).toMatchObject({ status: "building", sessionId: "sesn_mine" });
  });

  it("sweeps while the shift is paused: it only stops and books", async () => {
    await pause(workRoot, "looking at the bill", new Date(clock));
    const api = apiListing([shiftSession("sesn_gone", "gone-job", "run-of-a-gone-start", "running")]);
    api.statuses = ["running"];
    await tick(tickDeps({ apis: new Map([["pot-1", api]]) }));
    expect(api.archived).toEqual(["sesn_gone"]);
    expect((await readLedger(ledgerFile)).lines).toEqual([expect.objectContaining({ kind: "settle", job: "gone-job:extra-session", sessionId: "sesn_gone" })]);
    expect(await readPause(workRoot)).toMatchObject({ reason: "looking at the bill" });
  });

  it("does not hold up the tick when its listing fails: it stops and books nothing, and the reserve pass still runs", async () => {
    await waitingJob("job-w");
    const api = apiListing([shiftSession("sesn_gone", "gone-job", "run-of-a-gone-start", "running")]);
    // No job is reserved, so the sweep's listing is the tick's first, and it fails.
    api.listFailures = 1;
    await tick(tickDeps({ apis: new Map([["pot-1", api]]) }));
    expect([api.interrupts, api.archived]).toEqual([0, []]);
    expect((await jobById("job-w")).status).toBe("reserved");
    expect(await kinds()).toEqual(["reserve"]);
    expect(logs.some((line) => line.startsWith("sweep: could not sweep pot-1 for sessions no job holds; nothing was released"))).toBe(true);
  });

  it("pauses the shift once three sessions no job followed are booked in one local day, and reserves nothing more in that tick", async () => {
    await waitingJob("job-w");
    const api = apiListing(["sesn_a", "sesn_b", "sesn_c"].map((id) => shiftSession(id, "gone-job", `run-of-${id}`)));
    // Room enough in the day and the pot, so only the pause holds the reserve back.
    await tick(tickDeps({ apis: new Map([["pot-1", api]]), settings: { dayCapUsd: 1000, pots: [pot("pot-1", { grantUsd: 1000 })] } }));
    const reason = "3 sessions that no job followed were stopped and counted today; look at the shift's starts before resuming";
    expect(await readPause(workRoot)).toMatchObject({ reason });
    expect((await board()).paused?.reason).toBe(reason);
    expect((await jobById("job-w")).status).toBe("waiting");
    expect((await readLedger(ledgerFile)).lines.map((line) => line.kind)).toEqual(["settle", "settle", "settle"]);
  });

  it("leaves alone the session a start made in this tick: the sweep weighs the jobs as the start pass left them", async () => {
    await jobIn("job-s", "reserved", { reservedAt: iso(minutesAgo(1)) });
    const api = finishedApi();
    await tick(tickDeps({ apis: new Map([["pot-1", api]]) }));
    expect(await jobById("job-s")).toMatchObject({ status: "building", sessionId: "sesn_1" });
    // The sweep listed after the create, from a time before it, so it saw the new session and passed it by.
    expect(api.listCalls).toBe(1);
    expect(Date.parse(api.listedSince[0] ?? "")).toBeLessThanOrEqual(Date.parse(api.createTimes[0] ?? ""));
    expect([api.interrupts, api.archived]).toEqual([0, []]);
    expect((await readLedger(ledgerFile)).lines.filter((line) => line.kind === "settle")).toEqual([]);
  });

  it("pauses the shift once three extras are booked in a local day, though a start's look booked them all and the sweep booked none", async () => {
    const run = "5b6c7d8e-9f0a-4b1c-8d2e-3f4a5b6c7d8e";
    await jobIn("job-r", "reserved", { reservedAt: iso(minutesAgo(5)), startedAt: iso(minutesAgo(3)), runId: run });
    await waitingJob("job-w");
    const api = apiListing(["sesn_a", "sesn_b", "sesn_c"].map((id) => shiftSession(id, "job-r", `run-of-${id}`, "running")));
    await tick(tickDeps({ apis: new Map([["pot-1", api]]), settings: { dayCapUsd: 1000, pots: [pot("pot-1", { grantUsd: 1000 })] } }));
    const booked = (await readLedger(ledgerFile)).lines.filter((line) => line.kind === "settle");
    expect(booked.map((line) => line.job)).toEqual(["job-r:extra-session", "job-r:extra-session", "job-r:extra-session"]);
    expect(await readPause(workRoot)).toMatchObject({ reason: "3 sessions that no job followed were stopped and counted today; look at the shift's starts before resuming" });
    expect((await jobById("job-w")).status).toBe("waiting");
  });

  it("pauses once for three extras, so a person's resume holds on that day's later ticks, and pauses again only after three more", async () => {
    await waitingJob("job-w");
    const api = apiListing(["sesn_a", "sesn_b", "sesn_c"].map((id) => shiftSession(id, "gone-job", `run-of-${id}`)));
    const deps = tickDeps({ apis: new Map([["pot-1", api]]), settings: { dayCapUsd: 1000, pots: [pot("pot-1", { grantUsd: 1000 })] } });
    await tick(deps);
    expect(await readPause(workRoot)).toMatchObject({ reason: expect.stringMatching(/^3 sessions that no job followed/u) });
    await resume(workRoot);
    clock = new Date(clock.getTime() + TICK_MS);
    await tick(deps);
    expect(await readPause(workRoot)).toBeNull();
    expect((await jobById("job-w")).status).toBe("reserved");
    api.platformSessions.push(...["sesn_d", "sesn_e", "sesn_f"].map((id) => shiftSession(id, "gone-job", `run-of-${id}`)));
    clock = new Date(clock.getTime() + TICK_MS);
    await tick(deps);
    expect(await readPause(workRoot)).toMatchObject({ reason: expect.stringMatching(/^6 sessions that no job followed/u) });
  });

  it("weighs the day's ceiling with the extras a start's look booked in this tick, though the sweep booked none", async () => {
    const run = "5b6c7d8e-9f0a-4b1c-8d2e-3f4a5b6c7d8e";
    await jobIn("job-r", "reserved", { reservedAt: iso(minutesAgo(5)), startedAt: iso(minutesAgo(3)), runId: run });
    await waitingJob("job-w");
    const api = apiListing([shiftSession("sesn_a", "job-r", "run-of-sesn_a", "running")]);
    // A $9 ceiling: job-r's $4.50 and the extra session's $4.50 fill it, so job-w's $4.50 cannot be reserved today.
    await tick(tickDeps({ apis: new Map([["pot-1", api]]), settings: { dayCapUsd: 9 } }));
    expect((await readLedger(ledgerFile)).lines.map((line) => [line.kind, line.job])).toEqual([
      ["reserve", "job-r"],
      ["settle", "job-r:extra-session"],
    ]);
    expect((await jobById("job-w")).status).toBe("waiting");
    expect(logs.some((line) => line.startsWith("reserves no more: the day's ceiling"))).toBe(true);
  });

  it("leaves alone, in the same tick, the session a start made though saving the job after the create failed, and the next tick adopts it", async () => {
    await jobIn("job-s", "reserved", { reservedAt: iso(minutesAgo(1)) });
    const api = finishedApi();
    const create = api.createSession;
    const folder = path.join(queueDir, "job-s");
    // The create succeeds; the save of its session id that follows cannot be written.
    api.createSession = async (params) => {
      const made = await create(params);
      await rename(folder, `${folder}-away`);
      return made;
    };
    await tick(tickDeps({ apis: new Map([["pot-1", api]]) }));
    await rename(`${folder}-away`, folder);
    expect([api.created, api.interrupts, api.archived]).toEqual([1, 0, []]);
    expect(await kinds()).toEqual(["reserve"]);
    expect(await jobById("job-s")).toMatchObject({ status: "reserved", sessionId: null, runId: expect.stringMatching(/^[0-9a-f-]{36}$/u) });
    api.createSession = create;
    clock = new Date(clock.getTime() + TICK_MS);
    await tick(tickDeps({ apis: new Map([["pot-1", api]]) }));
    expect(await jobById("job-s")).toMatchObject({ status: "building", sessionId: "sesn_1" });
    expect([api.created, await kinds()]).toEqual([1, ["reserve"]]);
  });
});
