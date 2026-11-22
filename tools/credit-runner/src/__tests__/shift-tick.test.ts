import { execFileSync, spawnSync } from "node:child_process";
import { appendFile, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { readBoard, type Board } from "../shift/board.js";
import { admitBrief, readJobs, saveJob, type JobState } from "../shift/jobs.js";
import { appendLedger, readLedger } from "../shift/ledger.js";
import { NO_TOKEN_REASON, PUBLISHER_MARKER, type PublishDeps } from "../shift/publish.js";
import type { Pot, ShiftSettings } from "../shift/settings.js";
import { TICK_LOCK, tick, withTickLock, type TickDeps, type TickReport } from "../shift/tick.js";
import { happyEvents, outputsOf } from "./events.js";
import { FakeApi } from "./fake-api.js";
import { FIX, patchFixture, type PatchFixture } from "./patch-fixture.js";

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
    if (cmd !== "git") return Promise.resolve({ code: 127, stdout: "", stderr: `no such command ${cmd}` });
    // The clone really pushes to a local bare origin; this stands for one set up against GitHub.
    if (args.includes("get-url")) return Promise.resolve({ code: 0, stdout: `${GITHUB_URL}\n`, stderr: "" });
    if (args.includes("merge-tree") && this.mergeConflicts > 0) {
      this.mergeConflicts -= 1;
      return Promise.resolve({ code: 1, stdout: "", stderr: "" });
    }
    const child = spawnSync("git", [...args], { cwd: opts.cwd, env: { ...process.env, ...env }, encoding: "utf8" });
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

const finishedApi = (overrides: Record<string, string | null> = {}): FakeApi => new FakeApi([{ history: happyEvents(happy), stream: [] }], outputsOf(happy, overrides));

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

/** A bare copy of the fixture's repository as origin, and the publisher's own clone of it inside the work root (R31). */
async function makePublisher(): Promise<string> {
  const origin = path.join(root, "origin.git");
  execFileSync("git", ["clone", "--quiet", "--bare", fileURLToPath(happy.url), origin], { stdio: ["ignore", "pipe", "pipe"] });
  const publisher = path.join(workRoot, "publisher");
  execFileSync("git", ["-c", "core.autocrlf=false", "clone", "--quiet", origin, publisher], { stdio: ["ignore", "pipe", "pipe"] });
  await writeFile(path.join(publisher, PUBLISHER_MARKER), "made by the night shift's set-up step\n");
  return origin;
}

const branchesIn = (origin: string): string[] =>
  execFileSync("git", ["-C", origin, "for-each-ref", "--format=%(refname:short)", "refs/heads/credit/"], { encoding: "utf8" })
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
    expect((await board()).needsYou).toContainEqual(expect.objectContaining({ kind: "look", title: "8 night-shift pull requests are open" }));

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
    // R21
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

/** A ready job whose run folder holds a collected record that passes publishJob's own reading of it. */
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
    skippedOutputs: [],
  };
  const review = { verdict: "ready-for-review", reasons: [], flags: [], changed: ["M x"], patches: [patch], diffFile, repositoryUnreachable: false };
  await writeFile(path.join(runDir, "result.json"), JSON.stringify({ result, review, costCents: 287, costKnown: true }));
  return jobIn(id, "ready", { sessionId: "sesn_1", runDir, baseSha: "c".repeat(40), costCents: 287 });
}

/** A folder that passes delivery's guard (R31) without being a clone of anything. */
async function guardOnlyPublisher(): Promise<void> {
  const publisher = path.join(workRoot, "publisher");
  await mkdir(publisher, { recursive: true });
  execFileSync("git", ["init", "--quiet", publisher], { stdio: ["ignore", "pipe", "pipe"] });
  await writeFile(path.join(publisher, PUBLISHER_MARKER), "made by the night shift's set-up step\n");
}

describe("tick: what delivery says (R33)", () => {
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

  it("throws out a ready job that holds no run folder", async () => {
    await jobIn("no-run", "ready", { sessionId: "sesn_1", runDir: null, baseSha: "c".repeat(40) });
    await tick(tickDeps());
    expect(await jobById("no-run")).toMatchObject({ status: "thrown-out", reason: "the job holds no run folder, so there is nothing to publish" });
  });
});
