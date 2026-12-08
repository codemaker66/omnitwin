import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { gitEnv } from "../git.js";
import { isInsideFolder } from "../keys.js";
import { outcomeFor } from "../sandbox/brief.js";
import type { Review } from "../sandbox/review.js";
import type { SessionRunResult, VerifyReport } from "../sandbox/session.js";
import { allowListedEnv, runChild } from "../shift/child.js";
import { REQUEUE_REASON, type JobState } from "../shift/jobs.js";
import {
  findPrivateText,
  gitHubLinksIn,
  GPU_SCOPE_RULE,
  machinePathIn,
  openPrCount,
  prBody,
  PUBLISHER_MARKER,
  publishDepsFor,
  publishJob,
  sameDiff,
  UnsafeProgramError,
  type PublishDeps,
} from "../shift/publish.js";
import type { ShiftSettings } from "../shift/settings.js";
import { parseTask } from "../task.js";
import { exposeToEveryone, makePrivate } from "./key-files.js";
import { outsideFences } from "./markdown.js";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");

// Every repository here is a throwaway: a bare `origin` with master, the
// agent's clone that makes the format-patch files and diff.patch, and the
// publisher's own clone. git runs for real; `gh` and gitleaks are fakes behind
// the runner seam, so nothing reaches GitHub and no real token is read.

const ID = "fix-two";
const BRANCH = `credit/${ID}`;
const TRAILER = `Credit-Runner-Task: ${ID}`;
const GITLEAKS = "fake-gitleaks";
const TOKEN = "ghp_TESTTOKEN";
const TOKEN_HEADER = Buffer.from(`x-access-token:${TOKEN}`).toString("base64");
const POT_LABEL = "Pot Label Kept Private";
const NOW = new Date("2030-01-21T22:00:00Z");
/** The per-run id startSession writes at the top of kickoff.md. */
const RUN_ID = "4f0c2a7e-9b1d-4e3a-8c6f-2d5e7a9b1c3f";
const BROKEN = "export const two = () => 3;\n";
const FIXED = "export const two = () => 2;\n";
const TEST = 'import { two } from "../lib.mjs";\nif (two() !== 2) process.exit(1);\n';
const WIN_BEFORE = "first\r\nsecond\r\nthird\r\n";
const WIN_AFTER = "first\r\nSECOND\r\nthird\r\n";
const SPEC = "two() in lib.mjs returns 3. Make it return 2.\n\n---\n\nThe line above is a rule inside the brief, not the end of it.";
const BRIEF = `---
id: ${ID}
title: Fix two() so it returns 2
acceptance: node __tests__/lib.test.mjs
source: defect:lib-two
precondition: grep -q "=> 3" lib.mjs
kind: fix
---
${SPEC}
`;

// Strings the private-text scan must let through though they are shaped like addresses: file names with
// file-type endings, and a bot's GitHub no-reply address.
const RETINA_IMAGE = "logo@2x.png";
const PATCH_FILE = "patches/@scope__pkg@9.1.0.patch";
const GITHUB_NOREPLY = "1+a-bot@users.noreply.github.com";

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

function gitRaw(cwd: string, args: readonly string[]): string {
  return execFileSync("git", ["-c", "core.autocrlf=false", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: gitEnv() });
}

function git(cwd: string, ...args: string[]): string {
  return gitRaw(cwd, args).trim();
}

const AGENT_ID = ["-c", "user.name=Venviewer night run", "-c", "user.email=night-run@venviewer.invalid"];
const DEFAULT_CHANGE: Readonly<Record<string, string>> = { "lib.mjs": FIXED, "__tests__/lib.test.mjs": TEST, "win.txt": WIN_AFTER };

interface World {
  readonly root: string;
  readonly seed: string;
  readonly publisher: string;
  readonly runDir: string;
  readonly outputs: string;
  readonly base: string;
  readonly patches: readonly string[];
  readonly diffFile: string;
}

interface WorldOptions {
  /** Extra files in the base commit. */
  readonly seed?: Readonly<Record<string, string>>;
  readonly change?: Readonly<Record<string, string>>;
  /** Files the agent's commit deletes. */
  readonly remove?: readonly string[];
  readonly message?: string;
  /** Several agent commits in order, instead of change/remove/message (each gets the trailer unless it has a message). */
  readonly commits?: readonly { readonly change?: Readonly<Record<string, string>>; readonly remove?: readonly string[]; readonly message?: string }[];
  readonly verdict?: Review["verdict"];
  /** False: the base commit holds no GPU scope rule. */
  readonly gpuRule?: boolean;
}

/** The repository's own GPU scope rule, as this checkout holds it, put in each test base as master holds it. */
const GPU_RULE_TEXT = readFileSync(path.join(REPO_ROOT, GPU_SCOPE_RULE), "utf8");

async function writeFiles(dir: string, files: Readonly<Record<string, string>>): Promise<void> {
  for (const [file, text] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(dir, file)), { recursive: true });
    await writeFile(path.join(dir, file), text);
  }
}

/** A passing verifier line for `head`, as the launcher parses it. */
function verifyReport(head: string, over: Partial<VerifyReport> = {}): VerifyReport {
  return { ok: true, head, problems: [], commits: [head], flags: [], baseTail: null, changed: ["M lib.mjs", "A __tests__/lib.test.mjs", "M win.txt"], ...over };
}

function sessionResult(head: string, outputs: readonly string[]): SessionRunResult {
  return {
    sessionId: "sesn_test_0001",
    status: "idle",
    stopped: true,
    archived: false,
    runningAfterFinish: false,
    stopInterrupted: false,
    stopReason: "end_turn",
    timedOut: false,
    listCostUsd: 1.23,
    activeSeconds: 300,
    requests: 12,
    inputTokens: 1000,
    outputTokens: 500,
    cacheReadTokens: 0,
    cacheCreationTokens: 0,
    verify: verifyReport(head),
    verifyRuns: 1,
    outcome: { result: "satisfied", explanation: "done", iteration: 1 },
    errors: [],
    deniedAsks: 0,
    outputs,
    outputNames: {},
    refusedOutputs: [],
    leftOutputs: [],
  };
}

/** origin (bare, master), the agent's branch exported as the sandbox does, and a publisher clone. */
async function world(options: WorldOptions = {}): Promise<World> {
  const root = await mkdtemp(path.join(tmpdir(), "publish-"));
  dirs.push(root);
  const origin = path.join(root, "origin.git");
  git(root, "init", "--quiet", "--bare", "-b", "master", origin);

  const seed = path.join(root, "seed");
  await mkdir(seed);
  git(seed, "init", "--quiet", "-b", "master");
  git(seed, "config", "user.name", "Seed");
  git(seed, "config", "user.email", "seed@example.com");
  git(seed, "config", "core.autocrlf", "false");
  // The base holds the repository's own GPU scope rule, as master does, unless the test takes it away.
  await writeFiles(seed, { "lib.mjs": BROKEN, "win.txt": WIN_BEFORE, "other.txt": "unrelated\n", ...(options.gpuRule === false ? {} : { [GPU_SCOPE_RULE]: GPU_RULE_TEXT }), ...options.seed });
  git(seed, "add", ".");
  git(seed, "commit", "--quiet", "-m", "base");
  git(seed, "remote", "add", "origin", origin);
  git(seed, "push", "--quiet", "origin", "master");
  const base = git(seed, "rev-parse", "HEAD");

  const agent = path.join(root, "agent");
  git(root, "clone", "--quiet", origin, agent);
  git(agent, "config", "core.autocrlf", "false");
  git(agent, "checkout", "--quiet", "-b", BRANCH);
  const steps = options.commits ?? [{ change: options.change ?? DEFAULT_CHANGE, remove: options.remove, message: options.message ?? `fix: two() returns 2\n\n${TRAILER}` }];
  for (const [index, step] of steps.entries()) {
    await writeFiles(agent, step.change ?? {});
    for (const file of step.remove ?? []) await rm(path.join(agent, file));
    git(agent, "add", "-A");
    git(agent, ...AGENT_ID, "commit", "--quiet", "-m", step.message ?? `fix: two() returns 2, part ${String(index + 1)}\n\n${TRAILER}`);
  }
  const head = git(agent, "rev-parse", "HEAD");

  const runDir = path.join(root, "runs", ID, "2030-01-21T21-00-00-000Z");
  const outputs = path.join(runDir, "outputs");
  await mkdir(outputs, { recursive: true });
  git(agent, "format-patch", "--quiet", `${base}..HEAD`, "-o", outputs);
  const diffFile = path.join(outputs, "diff.patch");
  await writeFile(diffFile, gitRaw(agent, ["diff", base, "HEAD"]));
  const patches = (await readdir(outputs)).filter((name) => name !== "diff.patch").sort().map((name) => path.join(outputs, name));

  // The kickoff exactly as startSession writes it, its run id line first.
  const outcome = outcomeFor({ task: parseTask(BRIEF, "brief.md"), baseSha: base, branch: BRANCH });
  await writeFile(path.join(runDir, "kickoff.md"), `Run id (the session's metadata \`run\`): ${RUN_ID}\n\n${outcome.description}\n---\n\n${outcome.rubric}`);
  const review: Review = {
    verdict: options.verdict ?? "ready-for-review",
    reasons: options.verdict === "rejected" ? ["verifier: the new test still passes without the fix"] : [],
    flags: ["the grader's last verdict was satisfied"],
    changed: ["M lib.mjs", "A __tests__/lib.test.mjs", "M win.txt"],
    patches,
    diffFile,
    repositoryUnreachable: false,
  };
  const result = sessionResult(head, [...patches, diffFile]);
  await writeFile(path.join(runDir, "result.json"), `${JSON.stringify({ result, review, costCents: 123, costKnown: true }, null, 2)}\n`);

  // This machine's git defaults to core.autocrlf=true; the publisher's clone is made the same way,
  // inside the work root and marked, as the shift's set-up step leaves it (R31).
  const publisher = path.join(root, "publisher");
  execFileSync("git", ["-c", "core.autocrlf=true", "clone", "--quiet", origin, publisher], { stdio: ["ignore", "pipe", "pipe"], env: gitEnv() });
  await writeFile(path.join(publisher, PUBLISHER_MARKER), "made by the night shift's set-up step\n");
  return { root, seed, publisher, runDir, outputs, base, patches, diffFile };
}

/** A commit on origin's master after the job's base. */
async function moveMaster(w: World, files: Readonly<Record<string, string>>): Promise<void> {
  await writeFiles(w.seed, files);
  git(w.seed, "commit", "--quiet", "-am", "master moves on");
  git(w.seed, "push", "--quiet", "origin", "master");
}

function readyJob(w: World, over: Partial<JobState> = {}): JobState {
  return {
    v: 1,
    id: ID,
    status: "ready",
    title: "Fix two() so it returns 2",
    source: "defect:lib-two",
    sensitive: false,
    attempts: 0,
    pot: "pot-a",
    cycle: "2030-01-01",
    budgetCents: 500,
    timeoutMinutes: 60,
    sessionId: "sesn_test_0001",
    baseSha: w.base,
    runDir: w.runDir,
    reservedAt: "2030-01-21T20:58:00.000Z",
    startedAt: "2030-01-21T21:00:00.000Z",
    runId: null,
    interruptedAt: null,
    deniedAsks: [],
    costCents: 123,
    doing: null,
    pr: null,
    reason: null,
    updatedAt: "2030-01-21T21:30:00.000Z",
    history: [{ at: "2030-01-21T21:30:00.000Z", status: "ready", note: "ready for review" }],
    ...over,
  };
}

function settingsFor(w: World, over: Partial<ShiftSettings> = {}): ShiftSettings {
  return {
    workRoot: w.root,
    keyDir: w.root,
    repoUrl: "https://github.com/o/r.git",
    baseBranch: "master",
    publisherRepo: w.publisher,
    gitleaksPath: GITLEAKS,
    githubTokenFile: "github-token.txt",
    pots: [
      { id: "pot-a", label: POT_LABEL, keyFile: "a.key", grantUsd: 100, cycleStart: "2030-01-01", cycleEnd: "2030-02-01", reserveUsd: 10, confirmedNoCard: true, hold: null },
    ],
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
  readonly cwd: string;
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

/** How many characters GitHub counts in `text`: code points, not UTF-16 units. */
const characters = (text: string): number => Array.from(text).length;

/** git runs for real; gh answers from `prs`; gitleaks answers `gitleaks`. Every call is recorded. */
class Fakes {
  readonly calls: Call[] = [];
  readonly prs: PrRow[] = [];
  readonly bodies: string[] = [];
  gitleaks: RunOut = { code: 0, stdout: "[]", stderr: "" };
  /** gitleaks cannot be started at all (a wrong gitleaksPath, not installed). */
  gitleaksMissing = false;
  createFails = false;
  /**
   * What `git remote get-url --push origin` answers. The clone really pushes to
   * the local bare origin; this stands for a clone set up against GitHub
   * (different case, a trailing slash and no .git, which must still match).
   * null lets real git answer with the local path.
   */
  pushUrl: string | null = "https://github.com/O/r/";
  /**
   * A system config file git reads in place of this PC's (GIT_CONFIG_SYSTEM), standing for this PC's set-up; null
   * keeps this PC's own. A call made with GIT_CONFIG_NOSYSTEM still reads no system config at all.
   */
  systemConfig: string | null = null;
  /**
   * Called with every call before it runs: an answer it returns stands in for the program's (output real git never
   * prints), and it may change the clone between two calls; undefined lets the call run as usual.
   */
  standIn: ((cmd: string, args: readonly string[]) => RunOut | undefined) | null = null;
  private nextNumber = 468;

  constructor(openOthers = 0) {
    for (let index = 0; index < openOthers; index += 1) {
      this.prs.push({ number: 100 + index, url: `https://github.com/o/r/pull/${String(100 + index)}`, state: "OPEN", isDraft: true, isCrossRepository: false, headRefName: `credit/other-${String(index)}` });
    }
  }

  readonly run: PublishDeps["run"] = (cmd, args, opts) => {
    const env = opts.env ?? {};
    this.calls.push({ cmd, args: [...args], cwd: opts.cwd, env: { ...env } });
    const answer = this.standIn?.(cmd, args);
    if (answer !== undefined) return Promise.resolve(answer);
    if (cmd === "gh") return Promise.resolve(this.gh(args, env));
    if (cmd === GITLEAKS) return this.gitleaksMissing ? Promise.reject(new Error(`spawn ${GITLEAKS} ENOENT`)) : Promise.resolve(this.gitleaks);
    if (cmd === process.execPath) {
      // The repository's GPU scope rule, which delivery runs with node: run for real.
      const child = spawnSync(cmd, [...args], { cwd: opts.cwd, env: { ...gitEnv(), ...env }, encoding: "utf8" });
      return Promise.resolve({ code: child.status ?? -1, stdout: child.stdout, stderr: child.stderr });
    }
    if (cmd !== "git") return Promise.resolve({ code: 127, stdout: "", stderr: `no such command ${cmd}` });
    if (args.includes("get-url") && this.pushUrl !== null) return Promise.resolve({ code: 0, stdout: `${this.pushUrl}\n`, stderr: "" });
    const system = this.systemConfig === null ? {} : { GIT_CONFIG_SYSTEM: this.systemConfig };
    const child = spawnSync("git", [...args], { cwd: opts.cwd, env: { ...gitEnv(), ...system, ...env }, encoding: "utf8" });
    return Promise.resolve({ code: child.status ?? -1, stdout: child.stdout, stderr: child.stderr });
  };

  private gh(args: readonly string[], env: Readonly<Record<string, string>>): RunOut {
    if (args[0] === "pr" && args[1] === "list") {
      const head = flag(args, "--head");
      if (head !== undefined) {
        const rows = this.prs.filter((pr) => pr.headRefName === head).map(({ number, url, state, isDraft, isCrossRepository }) => ({ number, url, state, isDraft, isCrossRepository }));
        return { code: 0, stdout: JSON.stringify(rows), stderr: "" };
      }
      const rows = this.prs.filter((pr) => pr.state === "OPEN").map(({ headRefName, isCrossRepository }) => ({ headRefName, isCrossRepository }));
      return { code: 0, stdout: JSON.stringify(rows), stderr: "" };
    }
    if (args[0] === "pr" && args[1] === "create") {
      if (this.createFails) return { code: 1, stdout: "", stderr: `HTTP 401: Bad credentials (sent ${env.GH_TOKEN ?? "nothing"})` };
      const bodyFile = flag(args, "--body-file");
      const body = bodyFile === undefined ? "" : readFileSync(bodyFile, "utf8");
      // GitHub's own limits, in characters: a longer title or description fails the create.
      if (characters(flag(args, "--title") ?? "") > 256) return { code: 1, stdout: "", stderr: "GraphQL: Title is too long (maximum is 256 characters) (createPullRequest)" };
      if (characters(body) > 65_536) return { code: 1, stdout: "", stderr: "GraphQL: Body is too long (maximum is 65536 characters) (createPullRequest)" };
      this.bodies.push(body);
      const number = this.nextNumber;
      this.nextNumber += 1;
      const url = `https://github.com/o/r/pull/${String(number)}`;
      this.prs.push({ number, url, state: "OPEN", isDraft: args.includes("--draft"), isCrossRepository: false, headRefName: flag(args, "--head") ?? "" });
      return { code: 0, stdout: `${url}\n`, stderr: "" };
    }
    return { code: 1, stdout: "", stderr: `unexpected gh call: ${args.join(" ")}` };
  }

  pushes(): number {
    return this.calls.filter((call) => call.cmd === "git" && call.args.includes("push")).length;
  }

  ghCalls(verb: string): Call[] {
    return this.calls.filter((call) => call.cmd === "gh" && call.args[1] === verb);
  }
}

function depsFor(w: World, fakes: Fakes, options: { readonly token?: string | null; readonly settings?: Partial<ShiftSettings> } = {}): { readonly deps: PublishDeps; readonly logged: string[] } {
  const logged: string[] = [];
  const token = options.token === undefined ? TOKEN : options.token;
  return {
    logged,
    deps: {
      settings: settingsFor(w, options.settings),
      run: fakes.run,
      readToken: () => Promise.resolve(token),
      now: () => NOW,
      log: (line) => {
        logged.push(line);
      },
    },
  };
}

const recordOf = (w: World): { readonly runDir: string; readonly baseSha: string } => ({ runDir: w.runDir, baseSha: w.base });

function remoteHead(w: World): string | null {
  const line = git(w.root, "ls-remote", path.join(w.root, "origin.git"), `refs/heads/${BRANCH}`);
  return line === "" ? null : (line.split("\t")[0] ?? null);
}

/** Clean apart from the set-up step's marker, which `git clean -fdx` must leave in place. */
function expectCleanClone(w: World): void {
  const status = git(w.publisher, "status", "--porcelain", "--untracked-files=all").split("\n").filter((line) => line !== "" && line !== `?? ${PUBLISHER_MARKER}`);
  expect(status).toEqual([]);
  expect(existsSync(path.join(w.publisher, PUBLISHER_MARKER))).toBe(true);
  expect(existsSync(path.join(w.publisher, ".git", "rebase-apply"))).toBe(false);
}

describe("publishJob", () => {
  it("opens a draft pull request for a clean patch", async () => {
    const w = await world();
    const fakes = new Fakes();
    const { deps, logged } = depsFor(w, fakes);
    const r = await publishJob(readyJob(w), recordOf(w), deps);
    expect(r).toEqual({ ok: true, pr: { number: 468, url: "https://github.com/o/r/pull/468", draft: true } });

    // The clone was made with core.autocrlf=true; it was set to false and rewritten once, as the repository holds it.
    expect(logged.some((line) => line.includes("rewritten once, as the repository holds it"))).toBe(true);
    expect(git(w.publisher, "config", "--local", "core.autocrlf")).toBe("false");
    expect(await readFile(path.join(w.publisher, "other.txt"), "utf8")).toBe("unrelated\n");

    // The pushed branch is the fix, rebuilt here with the night shift as committer.
    const pushed = remoteHead(w);
    expect(pushed).not.toBeNull();
    expect(git(w.publisher, "log", "-1", "--format=%cn <%ce>|%an <%ae>", pushed ?? "")).toBe("Venviewer night shift <night-shift@venviewer.invalid>|Venviewer night run <night-run@venviewer.invalid>");
    expect(gitRaw(w.publisher, ["show", `${pushed ?? ""}:win.txt`])).toBe(WIN_AFTER);
    expect(gitRaw(w.publisher, ["show", `${pushed ?? ""}:lib.mjs`])).toBe(FIXED);

    const create = fakes.ghCalls("create");
    expect(create).toHaveLength(1);
    const args = create[0]?.args ?? [];
    expect(args).toContain("--draft");
    expect(flag(args, "--repo")).toBe("o/r");
    expect(flag(args, "--base")).toBe("master");
    expect(flag(args, "--head")).toBe(BRANCH);
    expect(flag(args, "--title")).toBe("Fix two() so it returns 2");
    const body = fakes.bodies[0] ?? "";
    expect(body).toContain("second review is missing");
    expect(body).toContain("two() in lib.mjs returns 3. Make it return 2.");
    expect(body).toContain("The line above is a rule inside the brief, not the end of it.");
    expect(body).not.toContain("Rubric for a Venviewer night run");
    expect(body).not.toContain(RUN_ID);
    expect(body).not.toContain(POT_LABEL);
    expectCleanClone(w);

    // The publisher's git reads no one's global config, and no system config except for fetch and push (TLS).
    const globalFile = path.join(w.root, "publisher.gitconfig");
    expect(await readFile(globalFile, "utf8")).toBe("");
    const gitCalls = fakes.calls.filter((call) => call.cmd === "git" || call.cmd === GITLEAKS);
    expect(gitCalls.length).toBeGreaterThan(10);
    for (const call of gitCalls) {
      expect(call.env.GIT_CONFIG_GLOBAL).toBe(globalFile);
      // fetch, push, the push-URL question and the questions of what files the clone's config includes and what
      // credential it adds run under the push's own config (system included).
      const asks = ["fetch", "push", "get-url", "--get-regexp", "--get-urlmatch", "core.askpass"];
      const network = asks.some((arg) => call.args.includes(arg));
      expect(call.env.GIT_CONFIG_NOSYSTEM).toBe(network ? undefined : "1");
    }
    // Both URLs git might match an http setting against are asked about: the push URL git answered with, and settings.repoUrl.
    // Each is asked twice: every http setting with the scope of the value the push would use, and http.sslVerify as git reads a boolean.
    // The whole set is asked twice: before the fetch, and again immediately before the push.
    const urlmatch = gitCalls.filter((call) => call.args.includes("--get-urlmatch")).map((call) => call.args.slice(call.args.indexOf("--get-urlmatch") - 1).join(" "));
    const repoUrl = settingsFor(w).repoUrl;
    const round = [
      `--show-scope --get-urlmatch http ${fakes.pushUrl ?? ""}`,
      `--type=bool --get-urlmatch http.sslverify ${fakes.pushUrl ?? ""}`,
      `--show-scope --get-urlmatch http ${repoUrl}`,
      `--type=bool --get-urlmatch http.sslverify ${repoUrl}`,
    ];
    expect(urlmatch).toEqual([...round, ...round]);
    // Each round: the push URL, the files the clone's own config includes, the four questions above and core.askPass. The
    // first comes before the fetch; the second after every gate (the GPU scope rule is the last program run) and before the push.
    const at = (test: (call: Call) => boolean): number[] => fakes.calls.flatMap((call, index) => (test(call) ? [index] : []));
    const asked = at((call) => call.cmd === "git" && ["get-url", "--get-regexp", "--get-urlmatch", "core.askpass"].some((arg) => call.args.includes(arg)));
    const fetched = at((call) => call.cmd === "git" && call.args.includes("fetch"));
    const rule = at((call) => call.cmd === process.execPath);
    const pushing = at((call) => call.cmd === "git" && call.args.includes("push"));
    expect([asked.length, fetched.length, rule.length, pushing.length]).toEqual([14, 1, 1, 1]);
    expect(Math.max(...asked.slice(0, 7))).toBeLessThan(Math.min(...fetched));
    expect(Math.min(...asked.slice(7))).toBeGreaterThan(Math.max(...rule));
    expect(Math.max(...asked.slice(7))).toBeLessThan(Math.min(...pushing));
    const includeAsk = gitCalls.find((call) => call.args.includes("--get-regexp"))?.args ?? [];
    expect(includeAsk.slice(includeAsk.indexOf("config"))).toEqual(["config", "-z", "--show-scope", "--name-only", "--get-regexp", "^include(if[.].*)?[.]path$"]);
    const am = gitCalls.find((call) => call.args.includes("am"));
    expect(am?.args).toContain("--no-gpg-sign");
    expect(gitCalls.find((call) => call.args.includes("get-url"))?.args).toContain("--all");

    // No hook can run: every git call points core.hooksPath at an empty folder under the work root, and the push skips pre-push.
    const hooksDir = path.join(w.root, "publisher-hooks");
    expect(await readdir(hooksDir)).toEqual([]);
    for (const call of fakes.calls.filter((c) => c.cmd === "git")) expect(call.args).toContain(`core.hooksPath=${hooksDir.split(path.sep).join("/")}`);
    expect(fakes.calls.find((call) => call.cmd === "git" && call.args.includes("push"))?.args).toContain("--no-verify");
  });

  it("does not push when master moved under it", async () => {
    const w = await world();
    await moveMaster(w, { "lib.mjs": "export const two = () => 4;\n" });
    const fakes = new Fakes();
    const r = await publishJob(readyJob(w), recordOf(w), depsFor(w, fakes).deps);
    expect(r).toEqual({ ok: false, reason: "master moved under it", retry: false });
    expect(r).toEqual({ ok: false, reason: REQUEUE_REASON, retry: false });
    expect(fakes.pushes()).toBe(0);
    expect(fakes.ghCalls("create")).toHaveLength(0);
  });

  it("still publishes when master moved somewhere else", async () => {
    const w = await world();
    await moveMaster(w, { "other.txt": "changed on master\n" });
    const fakes = new Fakes();
    expect((await publishJob(readyJob(w), recordOf(w), depsFor(w, fakes).deps)).ok).toBe(true);
    expect(fakes.pushes()).toBe(1);
  });

  it("does not push a diff that carries an address or a private name", () => {
    expect(findPrivateText("+const a = 'someone@mail.test';", [])).toEqual(["someone@mail.test"]);
    expect(findPrivateText("+// thanks pot-owner-name", ["pot-owner-name"])).toEqual(["pot-owner-name"]);
    expect(findPrivateText("+const a = 'x@example.com'; // y@venviewer.invalid", [])).toEqual([]);
  });

  it("reads only added lines, matches names in any case and leaves file names with @ alone", () => {
    const diff = [
      "diff --git a/a.ts b/a.ts",
      "--- a/a.ts",
      "+++ b/a.ts",
      "-const gone = 'old@mail.test';",
      " const kept = 'ctx@mail.test';",
      "+// Thanks, POT-Owner-Name, and a@b.sub.example.com",
      `+const img = '${RETINA_IMAGE}'; // and ${PATCH_FILE}`,
      "+mail('second@mail.test'); mail('second@mail.test');",
    ].join("\n");
    expect(findPrivateText(diff, ["pot-owner-name"])).toEqual(["pot-owner-name", "second@mail.test"]);
  });

  it("refuses an added private name without echoing it, and an address the same way", async () => {
    const named = await world({ change: { ...DEFAULT_CHANGE, "lib.mjs": "// thanks to Pot-Owner-Name\nexport const two = () => 2;\n" } });
    const fakes = new Fakes();
    const { deps, logged } = depsFor(named, fakes, { settings: { privateNames: ["pot-owner-name"] } });
    const r = await publishJob(readyJob(named), recordOf(named), deps);
    expect(r).toMatchObject({ ok: false, retry: false });
    const reason = r.ok ? "" : r.reason;
    expect(reason).toContain("a name from the private list");
    expect(reason).toContain("lib.mjs");
    expect(reason.toLowerCase()).not.toContain("pot-owner-name");
    expect(logged.join("\n").toLowerCase()).not.toContain("pot-owner-name");
    expect(fakes.pushes()).toBe(0);

    const addressed = await world({ change: { ...DEFAULT_CHANGE, "lib.mjs": "// ask someone@mail.test\nexport const two = () => 2;\n" } });
    const again = new Fakes();
    const r2 = await publishJob(readyJob(addressed), recordOf(addressed), depsFor(addressed, again).deps);
    expect(r2).toMatchObject({ ok: false, retry: false });
    const reason2 = r2.ok ? "" : r2.reason;
    expect(reason2).toContain("an email address outside example.com and .invalid");
    expect(reason2).not.toContain("someone@mail.test");
    expect(again.pushes()).toBe(0);
  });

  it("refuses an address in a commit message, which would be pushed as well", async () => {
    const w = await world({ message: `fix: two() returns 2\n\nReported by someone@mail.test\n\n${TRAILER}` });
    const fakes = new Fakes();
    const r = await publishJob(readyJob(w), recordOf(w), depsFor(w, fakes).deps);
    expect(r).toMatchObject({ ok: false, retry: false });
    expect(r.ok ? "" : r.reason).toContain("a commit message");
    expect(fakes.pushes()).toBe(0);
  });

  it("knows the text in a commit message that would act on a GitHub issue or person, and leaves addresses and other text alone", () => {
    const CLOSING = "a closing keyword with an issue reference";
    const ISSUE = "an issue reference";
    const MENTION = "an @mention";
    const URL = "an issue or pull request URL";
    const cases: readonly (readonly [string, readonly string[]])[] = [
      // An issue's or pull request's full URL is a reference too, with or without a closing keyword (the review's probe).
      ["Fixes https://github.com/codemaker-example/repo/issues/12", [CLOSING, URL]],
      ["See https://github.com/o/r/pull/7", [URL]],
      ["closes https://github.com/o/r/issues/9#issuecomment-1", [CLOSING, URL]],
      ["resolved: http://www.github.com/o/r/pull/3/files", [CLOSING, URL]],
      ["as HTTPS://GITHUB.COM/O/R/ISSUES/4 says", [URL]],
      ["the guide at https://github.com/o/r/blob/master/README.md", []],
      ["https://github.com/o/r/pulls and https://github.com/o/r/issues/new", []],
      // With no scheme: GitHub links a www. address as it does a full URL (the review's N2), and the bare host is refused too.
      ["See www.github.com/o/r/issues/12", [URL]],
      ["Fixes www.github.com/o/r/issues/12", [CLOSING, URL]],
      ["See github.com/o/r/pull/7", [URL]],
      ["closes: github.com/o/r/issues/9", [CLOSING, URL]],
      ["(WWW.GITHUB.COM/O/R/PULL/3)", [URL]],
      ["the guide at www.github.com/o/r/blob/master/README.md", []],
      ["github.com/o/r/pulls, github.com/o/r/issues/new and www.github.com/o/r", []],
      ["api.github.com/o/r/issues/1 and notgithub.com/o/r/pull/1", []],
      ["Fixes #12", [CLOSING, ISSUE]],
      ["closed: #3", [CLOSING, ISSUE]],
      ["RESOLVES other-owner/other-repo#9", [CLOSING, ISSUE]],
      ["fix #4 and close #5", [CLOSING, ISSUE]],
      ["see #45 for the history", [ISSUE]],
      ["prefixes #7", [ISSUE]],
      ["as other-owner/other-repo#8 did", [ISSUE]],
      ["as GH-7 asked", [ISSUE]],
      ["thanks @someone", [MENTION]],
      ["reviewed by (@a-team)", [MENTION]],
      ["fix: two() returns 2", []],
      ["fixes the C# example and item 3", []],
      ["Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>", []],
      [`Co-authored-by: A Bot <${GITHUB_NOREPLY}>`, []],
      // This repository's own scoped packages are package names, not mentions.
      ["test(@omnitwin/web): the planner's undo", []],
      ["pnpm --filter @omnitwin/credit-runner test, then @omnitwin/api", []],
      ["bump @omnitwin/types@0.0.1", []],
      // Every other @: the scope alone, another spelling or scope, a team-shaped name, a mention beside a package.
      ["thanks @omnitwin", [MENTION]],
      ["see @omnitwin/ for the rest", [MENTION]],
      ["as @Omnitwin/web says", [MENTION]],
      ["@omnitwin/Web", [MENTION]],
      ["@omnitwin-team/web", [MENTION]],
      ["needs @types/node", [MENTION]],
      ["@omnitwin/web, reviewed by @someone", [MENTION]],
    ];
    for (const [message, rules] of cases) expect(gitHubLinksIn(message), message).toEqual(rules);
  });

  it("publishes a commit whose message names this repository's own scoped packages", async () => {
    const w = await world({ message: `fix(@omnitwin/web): two() returns 2\n\nRun with pnpm --filter @omnitwin/credit-runner test.\n\n${TRAILER}` });
    const fakes = new Fakes();
    const r = await publishJob(readyJob(w), recordOf(w), depsFor(w, fakes).deps);
    expect(r).toEqual({ ok: true, pr: { number: 468, url: "https://github.com/o/r/pull/468", draft: true } });
    expect(fakes.pushes()).toBe(1);
  });

  it("refuses commit messages that would act on GitHub issues or people when pushed, naming the rule and the commit, never the text", async () => {
    const w = await world({
      commits: [
        { change: { "lib.mjs": FIXED }, message: `fix: two() returns 2\n\nFixes #123\n\n${TRAILER}` },
        { change: { "__tests__/lib.test.mjs": TEST }, message: `test: two() returns 2\n\nSee #456 and GH-789\n\n${TRAILER}` },
        { change: { "win.txt": WIN_AFTER }, message: `chore: the second line\n\nThanks @someone\n\n${TRAILER}` },
        { change: { "other.txt": "related\n" }, message: `chore: the other file\n\nSee https://github.com/o/r/pull/7\n\n${TRAILER}` },
      ],
    });
    const fakes = new Fakes();
    const r = await publishJob(readyJob(w), recordOf(w), depsFor(w, fakes).deps);
    expect(r).toMatchObject({ ok: false, retry: false });
    const reason = r.ok ? "" : r.reason;
    expect(reason).toMatch(/^commit messages would act on GitHub when pushed: /u);
    expect(reason).toMatch(/a closing keyword with an issue reference \(commit [0-9a-f]{10}\)/u);
    expect(reason).toMatch(/an issue reference \(commit [0-9a-f]{10}, commit [0-9a-f]{10}\)/u);
    expect(reason).toMatch(/an issue or pull request URL \(commit [0-9a-f]{10}\)/u);
    expect(reason).toMatch(/an @mention \(commit [0-9a-f]{10}\)/u);
    for (const text of ["#123", "#456", "GH-789", "@someone", "github.com/o/r/pull/7"]) expect(reason).not.toContain(text);
    expect(fakes.pushes()).toBe(0);
    expect(fakes.ghCalls("create")).toHaveLength(0);
  });

  it("does not push when the applied branch differs from the returned diff.patch", async () => {
    const w = await world();
    const original = await readFile(w.diffFile, "utf8");
    await writeFile(w.diffFile, original.replace("+export const two = () => 2;", "+export const two = () => 5;"));
    const fakes = new Fakes();
    const r = await publishJob(readyJob(w), recordOf(w), depsFor(w, fakes).deps);
    expect(r.ok).toBe(false);
    expect(r).toMatchObject({ ok: false, retry: false });
    expect(r.ok ? "" : r.reason).toContain("the applied branch differs from the returned diff.patch");
    expect(fakes.pushes()).toBe(0);
  });

  it("accepts a verified diff whose only difference is the length of its index abbreviations", async () => {
    const w = await world();
    const original = await readFile(w.diffFile, "utf8");
    const shortened = original.replace(/^index ([0-9a-f]+)\.\.([0-9a-f]+)/gmu, (_line, from: string, to: string) => `index ${from.slice(0, 5)}..${to.slice(0, 5)}`);
    expect(shortened).not.toBe(original);
    await writeFile(w.diffFile, shortened.replace(/\r?\n/gu, "\r\n"));
    const fakes = new Fakes();
    expect((await publishJob(readyJob(w), recordOf(w), depsFor(w, fakes).deps)).ok).toBe(true);
  });

  it("keeps the token out of the tick's environment, its log and every argument list", async () => {
    const w = await world();
    const fakes = new Fakes();
    const { deps, logged } = depsFor(w, fakes, { token: TOKEN });
    expect((await publishJob(readyJob(w), recordOf(w), deps)).ok).toBe(true);
    expect(Object.values(process.env)).not.toContain(TOKEN);
    expect(logged.join("\n")).not.toContain(TOKEN);
    expect(logged.join("\n")).not.toContain(TOKEN_HEADER);
    for (const call of fakes.calls) {
      expect(call.args.join(" ")).not.toContain(TOKEN);
      expect(call.args.join(" ")).not.toContain(TOKEN_HEADER);
    }
    // It travels only in the push's and gh's own environment.
    const push = fakes.calls.find((call) => call.cmd === "git" && call.args.includes("push"));
    expect(Object.values(push?.env ?? {})).toContain(`AUTHORIZATION: basic ${TOKEN_HEADER}`);
    for (const call of fakes.calls.filter((c) => c.cmd === "gh")) expect(call.env.GH_TOKEN).toBe(TOKEN);
    const others = fakes.calls.filter((call) => call.cmd !== "gh" && !(call.cmd === "git" && call.args.includes("push")));
    for (const call of others) expect(JSON.stringify(call.env)).not.toContain(TOKEN);
    expect(await readdir(w.runDir)).toContain("pr-body.md");
    expect(await readFile(path.join(w.runDir, "pr-body.md"), "utf8")).not.toContain(TOKEN);
  });

  it("stays ready when there is no token, and when eight pull requests are open", async () => {
    const w = await world();
    const none = new Fakes();
    expect(await publishJob(readyJob(w), recordOf(w), depsFor(w, none, { token: null }).deps)).toMatchObject({ ok: false, retry: false });
    expect(await publishJob(readyJob(w), recordOf(w), depsFor(w, none, { token: null }).deps)).toEqual({ ok: false, reason: "no GitHub token yet", retry: false, machine: true });
    expect(none.calls).toHaveLength(0);

    const busy = new Fakes(8);
    expect(await publishJob(readyJob(w), recordOf(w), depsFor(w, busy).deps)).toMatchObject({ ok: false, retry: true });
    expect(busy.calls.filter((call) => call.cmd === "git")).toHaveLength(0);
    expect(busy.ghCalls("create")).toHaveLength(0);
  });

  it("does not push when gitleaks finds something, and never repeats what it found", async () => {
    const w = await world();
    const fakes = new Fakes();
    const secret = "AKIAFAKEFAKEFAKEFAKE";
    fakes.gitleaks = {
      code: 1,
      stdout: JSON.stringify([{ RuleID: "aws-access-token", File: "lib.mjs", Secret: secret, Match: `key = ${secret}`, StartLine: 1, Commit: "abc" }]),
      stderr: `WRN leaks found: 1 ${secret}`,
    };
    const { deps, logged } = depsFor(w, fakes);
    const r = await publishJob(readyJob(w), recordOf(w), deps);
    expect(r).toMatchObject({ ok: false, retry: false });
    const reason = r.ok ? "" : r.reason;
    expect(reason).toContain("gitleaks found 1 possible secret");
    expect(reason).toContain("lib.mjs");
    expect(reason).not.toContain(secret);
    expect(logged.join("\n")).not.toContain(secret);
    expect(fakes.pushes()).toBe(0);

    const scan = fakes.calls.find((call) => call.cmd === GITLEAKS);
    expect(scan?.args).toContain(`--log-opts=${w.base}..HEAD`);
    expect(scan?.args).toContain("--ignore-gitleaks-allow");
    expect(JSON.stringify(scan?.env ?? {})).not.toContain(TOKEN);
  });

  it("refuses a change to gitleaks' own config before scanning", async () => {
    const w = await world({ change: { ...DEFAULT_CHANGE, ".gitleaks.toml": "[allowlist]\npaths = ['.*']\n" } });
    const fakes = new Fakes();
    const r = await publishJob(readyJob(w), recordOf(w), depsFor(w, fakes).deps);
    expect(r).toMatchObject({ ok: false, retry: false });
    expect(r.ok ? "" : r.reason).toContain(".gitleaks.toml");
    expect(fakes.calls.some((call) => call.cmd === GITLEAKS)).toBe(false);
    expect(fakes.pushes()).toBe(0);
  });

  it("does not push when git am fails, and leaves the clone clean", async () => {
    const w = await world();
    const patch = w.patches[0] ?? "";
    await writeFile(patch, (await readFile(patch, "utf8")).replace("-export const two = () => 3;", "-export const two = () => 9;"));
    const fakes = new Fakes();
    const r = await publishJob(readyJob(w), recordOf(w), depsFor(w, fakes).deps);
    expect(r).toMatchObject({ ok: false, retry: false });
    expect(r.ok ? "" : r.reason).toContain("do not apply");
    expect(fakes.pushes()).toBe(0);
    expectCleanClone(w);
    expect(git(w.publisher, "rev-parse", "HEAD")).toBe(w.base);
    expect(git(w.publisher, "branch", "--show-current")).toBe(BRANCH);
  });

  it("aborts a git am that a tick ended outright left half done in the clone, then builds the branch and opens the pull request", async () => {
    const w = await world();
    // A manual tick killed inside git am leaves the am's state in the clone: here, a copy of the patch that stops part way.
    const stopped = path.join(w.root, "stopped.patch");
    await writeFile(stopped, (await readFile(w.patches[0] ?? "", "utf8")).replace("-export const two = () => 3;", "-export const two = () => 9;"));
    const am = spawnSync("git", ["-c", "user.name=Night Run", "-c", "user.email=night-run@example.invalid", "am", "--quiet", stopped], { cwd: w.publisher, encoding: "utf8", env: gitEnv() });
    expect(am.status).not.toBe(0);
    expect(existsSync(path.join(w.publisher, ".git", "rebase-apply"))).toBe(true);
    const fakes = new Fakes();
    const { deps, logged } = depsFor(w, fakes);
    const r = await publishJob(readyJob(w), recordOf(w), deps);
    expect(r).toEqual({ ok: true, pr: { number: 468, url: "https://github.com/o/r/pull/468", draft: true } });
    expect(logged.some((line) => line.includes("aborted a half-done git am in the publisher's clone"))).toBe(true);
    expect(existsSync(path.join(w.publisher, ".git", "rebase-apply"))).toBe(false);
    expect(fakes.pushes()).toBe(1);
  });

  it("returns the open pull request instead of opening a second, after a gh failure that followed the push", async () => {
    const w = await world();
    const fakes = new Fakes();
    fakes.createFails = true;
    const first = await publishJob(readyJob(w), recordOf(w), depsFor(w, fakes).deps);
    expect(first).toMatchObject({ ok: false, retry: true });
    expect(first.ok ? "" : first.reason).not.toContain(TOKEN);
    const pushed = remoteHead(w);
    expect(pushed).not.toBeNull();

    // The rebuilt branch is the same commits, so the plain push is a no-op.
    fakes.createFails = false;
    const second = await publishJob(readyJob(w), recordOf(w), depsFor(w, fakes).deps);
    expect(second).toEqual({ ok: true, pr: { number: 468, url: "https://github.com/o/r/pull/468", draft: true } });
    expect(remoteHead(w)).toBe(pushed);

    const third = await publishJob(readyJob(w), recordOf(w), depsFor(w, fakes).deps);
    expect(third).toEqual(second);
    expect(fakes.ghCalls("create")).toHaveLength(2);
    expect(fakes.prs.filter((pr) => pr.headRefName === BRANCH)).toHaveLength(1);
    expect(remoteHead(w)).toBe(pushed);
    expect(fakes.calls.filter((call) => call.args.some((arg) => /^(-f|--force.*|\+.*)$/u.test(arg)) && call.args.includes("push"))).toHaveLength(0);
  });

  it("refuses a job with no base, and a review that was rejected", async () => {
    const w = await world();
    const fakes = new Fakes();
    expect(await publishJob(readyJob(w, { baseSha: null }), recordOf(w), depsFor(w, fakes).deps)).toMatchObject({ ok: false, retry: false });
    const rejected = await world({ verdict: "rejected" });
    expect(await publishJob(readyJob(rejected), recordOf(rejected), depsFor(rejected, fakes).deps)).toMatchObject({ ok: false, retry: false });
    expect(fakes.pushes()).toBe(0);
    expect(fakes.ghCalls("create")).toHaveLength(0);
  });
});

/** The refusal's reason, or "" for a success. */
const reasonOf = (r: Awaited<ReturnType<typeof publishJob>>): string => (r.ok ? "" : r.reason);

describe("the gates read what is pushed, not what the run reported", () => {
  it("refuses a .gitattributes that would hide the content from every diff", async () => {
    const w = await world({ change: { ...DEFAULT_CHANGE, ".gitattributes": "* -diff\n", "lib.mjs": "// ask someone@mail.test\nexport const two = () => 2;\n" } });
    const fakes = new Fakes();
    const r = await publishJob(readyJob(w), recordOf(w), depsFor(w, fakes).deps);
    expect(r).toMatchObject({ ok: false, retry: false });
    expect(reasonOf(r)).toContain(".gitattributes");
    expect(fakes.calls.some((call) => call.cmd === GITLEAKS)).toBe(false);
    expect(fakes.pushes()).toBe(0);
  });

  it("refuses a binary file, which no gate can read", async () => {
    const w = await world({ change: { ...DEFAULT_CHANGE, "logo.png": "\u0000\u0001PNG not text\u0000someone@mail.test" } });
    const fakes = new Fakes();
    const r = await publishJob(readyJob(w), recordOf(w), depsFor(w, fakes).deps);
    expect(r).toMatchObject({ ok: false, retry: false });
    expect(reasonOf(r)).toContain("binary");
    expect(reasonOf(r)).toContain("logo.png");
    expect(fakes.pushes()).toBe(0);
  });

  it("refuses text the base's attributes call binary, and never names what it holds", async () => {
    const w = await world({ seed: { ".gitattributes": "*.dat -diff\n" }, change: { ...DEFAULT_CHANGE, "notes.dat": "ask someone@mail.test\n" } });
    const fakes = new Fakes();
    const r = await publishJob(readyJob(w), recordOf(w), depsFor(w, fakes).deps);
    expect(r).toMatchObject({ ok: false, retry: false });
    expect(reasonOf(r)).toContain("notes.dat");
    expect(reasonOf(r)).not.toContain("someone@mail.test");
    expect(fakes.pushes()).toBe(0);
  });

  it("refuses a protected path the run's own file list left out", async () => {
    const w = await world({ change: { ...DEFAULT_CHANGE, ".github/workflows/leak.yml": "on: push\n" } });
    const fakes = new Fakes();
    const r = await publishJob(readyJob(w), recordOf(w), depsFor(w, fakes).deps);
    expect(r).toMatchObject({ ok: false, retry: false });
    expect(reasonOf(r)).toContain("protected path changed: .github/workflows/leak.yml");
    expect(fakes.pushes()).toBe(0);
  });

  it("refuses a path the launcher's review newly protects, from the review's own list, the run's file list leaving it out", async () => {
    const w = await world({ change: { ...DEFAULT_CHANGE, ".npmrc": "ignore-scripts=false\n" } });
    const fakes = new Fakes();
    const r = await publishJob(readyJob(w), recordOf(w), depsFor(w, fakes).deps);
    expect(r).toMatchObject({ ok: false, retry: false });
    expect(reasonOf(r)).toContain("protected path changed: .npmrc (npm config)");
    expect(fakes.pushes()).toBe(0);
  });

  it("refuses a deleted test the run's own file list left out", async () => {
    const w = await world({ seed: { "__tests__/old.test.mjs": "console.log('old');\n" }, remove: ["__tests__/old.test.mjs"] });
    const fakes = new Fakes();
    const r = await publishJob(readyJob(w), recordOf(w), depsFor(w, fakes).deps);
    expect(r).toMatchObject({ ok: false, retry: false });
    expect(reasonOf(r)).toContain("test deleted: __tests__/old.test.mjs");
    expect(fakes.pushes()).toBe(0);
  });

  it("lists the files the rebuilt branch changes under 'look closely', whatever the run reported", async () => {
    const w = await world({ change: { ...DEFAULT_CHANGE, "package.json": '{ "name": "x" }\n' } });
    const fakes = new Fakes();
    expect((await publishJob(readyJob(w), recordOf(w), depsFor(w, fakes).deps)).ok).toBe(true);
    const body = fakes.bodies[0] ?? "";
    expect(body).toContain("package.json (package manifest)");
    expect(body).toContain("the grader's last verdict was satisfied");
  });

  it("allows the public no-reply addresses in trailers and code", async () => {
    expect(
      findPrivateText(
        [
          "+Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>",
          `+Co-authored-by: A Bot <${GITHUB_NOREPLY}>`,
          "+but not noreply@mail.test nor noreply@anthropic.com.mail.test",
        ].join("\n"),
        [],
      ),
    ).toEqual(["noreply@mail.test", "noreply@anthropic.com.mail.test"]);
    const w = await world({
      change: { ...DEFAULT_CHANGE, "lib.mjs": `// thanks noreply@anthropic.com and ${GITHUB_NOREPLY}\nexport const two = () => 2;\n` },
      message: `fix: two() returns 2\n\n${TRAILER}\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>\nCo-authored-by: A Bot <${GITHUB_NOREPLY}>`,
    });
    const fakes = new Fakes();
    expect(await publishJob(readyJob(w), recordOf(w), depsFor(w, fakes).deps)).toMatchObject({ ok: true });
  });

  it("gives gh a title with no live @mention or #issue link", async () => {
    const w = await world();
    const fakes = new Fakes();
    expect((await publishJob(readyJob(w, { title: "Fix @someone and #123 in two()" }), recordOf(w), depsFor(w, fakes).deps)).ok).toBe(true);
    const title = flag(fakes.ghCalls("create")[0]?.args ?? [], "--title") ?? "";
    expect(title).not.toContain("@someone");
    expect(title).not.toContain("#123");
    expect(title).toContain("@‍someone");
    // In the body the title is one code span, inside which GitHub links nothing.
    const read = outsideFences(fakes.bodies[0] ?? "");
    expect(read.spans).toContain("Fix @someone and #123 in two()");
    expect(read.lines.map(({ outside }) => outside).join("\n")).not.toMatch(/@someone|#123/u);
  });

  it("holds a job whose title or source names a path on this machine, before any call", async () => {
    const w = await world();
    for (const over of [{ title: "Read E:\\work\\notes.md" }, { source: "error:/home/u/app.log" }, { title: "See ~/notes.md", source: "defect:\\\\files.invalid\\share\\a" }]) {
      const fakes = new Fakes();
      const r = await publishJob(readyJob(w, over), recordOf(w), depsFor(w, fakes).deps);
      expect(r, JSON.stringify(over)).toMatchObject({ ok: false, retry: false, held: true });
      expect(reasonOf(r)).toMatch(/^the pull request would make a path on this machine public: its (title|source) holds an? [a-zA-Z -]+ path( and its source holds a UNC path)?$/u);
      for (const text of ["notes", "app.log", "files.invalid"]) expect(reasonOf(r)).not.toContain(text);
      expect(fakes.calls).toHaveLength(0);
    }
  });

  it("holds a job whose brief's own text names a path on this machine, before the push", async () => {
    const w = await world();
    const fakes = new Fakes();
    await writeFile(path.join(w.runDir, "kickoff.md"), `Run id (the session's metadata \`run\`): ${RUN_ID}\n\n## The task\n\nThe log at E:\\work\\notes.log shows it.\n\n---\n\n# Rubric for a Venviewer night run\n`);
    const r = await publishJob(readyJob(w), recordOf(w), depsFor(w, fakes).deps);
    expect(r).toMatchObject({ ok: false, retry: false, held: true });
    expect(reasonOf(r)).toBe("the pull request would make a path on this machine public: its brief holds a drive path");
    expect(fakes.pushes()).toBe(0);
    expect(fakes.ghCalls("create")).toHaveLength(0);
  });

  it("knows a path on this machine, and leaves URLs, repository paths and routes alone", () => {
    const cases: readonly (readonly [string, string | null])[] = [
      ["Read C:\\Users\\example\\notes.md", "a drive path"],
      ["see e:/work/a.log", "a drive path"],
      ["error:D:\\work\\x.log", "a drive path"],
      ["\\\\files.invalid\\share\\a.md", "a UNC path"],
      ["~/notes/a.md", "a home-folder path"],
      ["error:/home/u/app.log", "a home-folder path"],
      ["defect:/Users/name/x", "a home-folder path"],
      ["%USERPROFILE%\\x", "a home-folder path"],
      ["$HOME/x", "a home-folder path"],
      // The same folders as Git Bash, Cygwin and WSL spell them, and a share written with forward slashes (the review's R2).
      ["The log at /c/work/notes.md shows it", "a drive path"],
      ["cd /e/work/build && pnpm test", "a drive path"],
      ["defect:/D/work/x.log", "a drive path"],
      ["error:/f/work/app.log", "a drive path"],
      ["/mnt/d/work/x.log", "a drive path"],
      ["see /cygdrive/e/work/a.md", "a drive path"],
      ["//files.invalid/share/a.md", "a UNC path"],
      ["open //files.invalid/share", "a UNC path"],
      ["HD/Users/name/a.log", "a home-folder path"],
      ["%LOCALAPPDATA%\\x", "a home-folder path"],
      ["%APPDATA%/x", "a home-folder path"],
      ["$env:USERPROFILE\\x", "a home-folder path"],
      ["%userprofile%\\x and $Env:LocalAppData/x", "a home-folder path"],
      ["https://github.com/o/r/issues/12", null],
      ["defect:packages/web/src/home/index.ts", null],
      ["Fix GET /users/me/settings paging", null],
      ["a~/b at 2:30, ratio 3:4", null],
      ["audit", null],
      // Repository paths, URLs and routes still pass, single-letter segments and double slashes among them.
      ["https://example.com/a/b/c and http://localhost:3000/a/b", null],
      ["module:packages/web/src/a/b.ts", null],
      ["see ./a/b.ts and ../c/d.ts", null],
      ["and/or, c/o, 1/2/3, s/a/b/", null],
      ["// the comment, then a // b", null],
      ["the /api/v1/rooms route, /x/ and /c", null],
      ["the planner at /v/:venueSlug/plan", null],
      // The web app's venue routes, which a planner brief cites, are never the V: drive in Git Bash's spelling (the review's S1);
      // that drive spelled the Cygwin or WSL way still is.
      ["dragging a chair on /v/trades-hall/plan leaves it floating", null],
      ["open `/v/city-rooms/plan?space=ballroom`, then /v/city-rooms/editor", null],
      ["(/v/example-venue/hallkeeper/sheet)", null],
      ["/mnt/v/work/x.log", "a drive path"],
      ["see /cygdrive/v/work/a.md", "a drive path"],
      ["https://github.com/o/r/blob/master/docs/a.md", null],
      ["the template `${home}/x` and $homeDir", null],
      // A home folder from the drive's root with no drive letter, a share with mixed slashes, and PowerShell's braced variables (the review's N4).
      ["Read \\Users\\name\\notes.md", "a home-folder path"],
      ["see \\Users/example/a.log", "a home-folder path"],
      ["\\\\files.invalid/share/a.md", "a UNC path"],
      ["open \\\\files.invalid/share", "a UNC path"],
      ["${env:USERPROFILE}/x", "a home-folder path"],
      ["${Env:LocalAppData}\\x", "a home-folder path"],
      // Repository paths written with backslashes, and the escapes briefs quote from code, Markdown and git, still pass.
      ["packages\\web\\src\\a.ts and src\\users\\list.ts", null],
      ["src\\UsersPanel.tsx and the \\Users route", null],
      ["\"line one\\nline two\\t\" and '\\u00e9'", null],
      ["split on \"\\\\n\" and on \"/\"", null],
      ["/^\\d+\\/\\d+$/u and \\s*", null],
      ["escape it with `s.replace(/[.*+?^${}()|[\\]\\\\]/gu, \"\\\\$&\")`, then `/[\\\\%_]/gu`", null],
      ["the source `\"((?<![\\\\d./:-])(?:\"` and `/^[^\\x00-\\x1f\\\\:]{1,1024}$/u`", null],
      ["a\\_b, 2 \\* 3, a \\| b", null],
      ["`${env.API_URL}`, import.meta.env.VITE_API_URL and $envFile", null],
      ["git grep -q -F -e marker -- ':/' ':(top,exclude)tools/credit-runner/controls'", null],
    ];
    for (const [text, kind] of cases) expect(machinePathIn(text), text).toBe(kind);
  });

  it("returns the job's own open pull request before building anything, even at the limit", async () => {
    const w = await world();
    const fakes = new Fakes(8);
    fakes.prs.push({ number: 999, url: "https://github.com/fork/r/pull/999", state: "OPEN", isDraft: true, isCrossRepository: true, headRefName: BRANCH });
    fakes.prs.push({ number: 470, url: "https://github.com/o/r/pull/470", state: "OPEN", isDraft: true, isCrossRepository: false, headRefName: BRANCH });
    const r = await publishJob(readyJob(w), recordOf(w), depsFor(w, fakes).deps);
    expect(r).toEqual({ ok: true, pr: { number: 470, url: "https://github.com/o/r/pull/470", draft: true } });
    expect(fakes.calls.filter((call) => call.cmd === "git")).toHaveLength(0);
    expect(fakes.ghCalls("create")).toHaveLength(0);
  });

  it("stops a job whose pull request was merged, before any git call", async () => {
    const w = await world();
    const fakes = new Fakes();
    fakes.prs.push({ number: 470, url: "https://github.com/o/r/pull/470", state: "MERGED", isDraft: false, isCrossRepository: false, headRefName: BRANCH });
    const r = await publishJob(readyJob(w), recordOf(w), depsFor(w, fakes).deps);
    expect(r).toMatchObject({ ok: false, retry: false });
    expect(reasonOf(r)).toContain("merged");
    expect(fakes.calls.filter((call) => call.cmd === "git")).toHaveLength(0);
  });

  it("calls a gitleaks that leaves no readable report this PC's fault, and tries again", async () => {
    const w = await world();
    const fakes = new Fakes();
    fakes.gitleaks = { code: 2, stdout: "", stderr: "fatal: could not run" };
    const r = await publishJob(readyJob(w), recordOf(w), depsFor(w, fakes).deps);
    expect(r).toMatchObject({ ok: false, retry: true, machine: true });
    expect(fakes.pushes()).toBe(0);
  });

  it("is not stopped by a signing setting in the clone", async () => {
    const w = await world();
    git(w.publisher, "config", "commit.gpgSign", "true");
    git(w.publisher, "config", "gpg.program", "no-such-signing-program");
    const fakes = new Fakes();
    expect(await publishJob(readyJob(w), recordOf(w), depsFor(w, fakes).deps)).toMatchObject({ ok: true });
  });

  it("applies patch paths the record holds relative to this process, not to the clone", async () => {
    const w = await world();
    // This process runs from the world's own folder for the test: a path relative to a folder on another drive
    // (a checkout on D:, the temporary folder on C:) cannot be written, and the clone is a folder below this one.
    const before = process.cwd();
    process.chdir(w.root);
    try {
      const file = path.join(w.runDir, "result.json");
      const collected = JSON.parse(await readFile(file, "utf8")) as { review: { patches: string[]; diffFile: string } };
      collected.review.patches = collected.review.patches.map((patch) => path.relative(process.cwd(), patch));
      collected.review.diffFile = path.relative(process.cwd(), collected.review.diffFile);
      expect(path.isAbsolute(collected.review.patches[0] ?? "")).toBe(false);
      // Read from the clone, the same names lead nowhere.
      expect(existsSync(path.join(w.publisher, collected.review.patches[0] ?? ""))).toBe(false);
      await writeFile(file, JSON.stringify(collected));
      const fakes = new Fakes();
      expect(await publishJob(readyJob(w), recordOf(w), depsFor(w, fakes).deps)).toMatchObject({ ok: true });
    } finally {
      process.chdir(before);
    }
  });

  it("reads result.json without skippedOutputs, which the launcher no longer writes, and an older one that still holds it", async () => {
    const w = await world();
    const file = path.join(w.runDir, "result.json");
    const collected = JSON.parse(await readFile(file, "utf8")) as { result: Record<string, unknown> };
    expect(Object.keys(collected.result)).not.toContain("skippedOutputs");
    expect(await publishJob(readyJob(w), recordOf(w), depsFor(w, new Fakes()).deps)).toMatchObject({ ok: true });

    const older = await world();
    const olderFile = path.join(older.runDir, "result.json");
    const olderRecord = JSON.parse(await readFile(olderFile, "utf8")) as { result: Record<string, unknown> };
    await writeFile(olderFile, JSON.stringify({ ...olderRecord, result: { ...olderRecord.result, skippedOutputs: [] } }));
    expect(await publishJob(readyJob(older), recordOf(older), depsFor(older, new Fakes()).deps)).toMatchObject({ ok: true });
  });

  it("refuses a blob added in one commit and deleted in the next, which the push would still publish", async () => {
    const w = await world({ commits: [{ change: { ...DEFAULT_CHANGE, "blob.bin": "\u0000hidden\u0000" } }, { remove: ["blob.bin"] }] });
    expect(w.patches).toHaveLength(2);
    expect(await readFile(w.diffFile, "utf8")).not.toContain("blob.bin");
    const fakes = new Fakes();
    const r = await publishJob(readyJob(w), recordOf(w), depsFor(w, fakes).deps);
    expect(r).toMatchObject({ ok: false, retry: false });
    expect(reasonOf(r)).toContain("binary");
    expect(reasonOf(r)).toContain("blob.bin");
    expect(reasonOf(r)).toMatch(/\(commit [0-9a-f]{10}\)/u);
    expect(fakes.pushes()).toBe(0);
  });

  it("refuses an address added in one commit and removed in the next, naming the file and commit, never the address", async () => {
    const w = await world({
      commits: [{ change: { ...DEFAULT_CHANGE, "lib.mjs": "// ask someone@mail.test\nexport const two = () => 2;\n" } }, { change: { "lib.mjs": FIXED } }],
    });
    expect(await readFile(w.diffFile, "utf8")).not.toContain("someone@mail.test");
    const fakes = new Fakes();
    const r = await publishJob(readyJob(w), recordOf(w), depsFor(w, fakes).deps);
    expect(r).toMatchObject({ ok: false, retry: false });
    expect(reasonOf(r)).toContain("an email address outside example.com and .invalid");
    expect(reasonOf(r)).toMatch(/lib\.mjs \(commit [0-9a-f]{10}\)/u);
    expect(reasonOf(r)).not.toContain("someone@mail.test");
    expect(fakes.pushes()).toBe(0);
  });

  it("calls a gitleaks that cannot start this PC's fault, and tries again", async () => {
    const w = await world();
    const fakes = new Fakes();
    fakes.gitleaksMissing = true;
    const r = await publishJob(readyJob(w), recordOf(w), depsFor(w, fakes).deps);
    expect(r).toMatchObject({ ok: false, retry: true, machine: true });
    expect(reasonOf(r)).toContain("gitleaks could not start");
    expect(fakes.pushes()).toBe(0);
  });

  it("refuses a clone with more than one push URL, as this PC's fault", async () => {
    const w = await world();
    const fakes = new Fakes();
    fakes.pushUrl = "https://github.com/o/r.git\nhttps://mirror.example.com/r.git";
    const r = await publishJob(readyJob(w), recordOf(w), depsFor(w, fakes).deps);
    expect(r).toMatchObject({ ok: false, retry: false, machine: true });
    expect(reasonOf(r)).toContain("2 push URLs");
    expect(fakes.pushes()).toBe(0);
  });

  it("refuses a clone whose push URL carries a user name, or a user name and a secret, as this PC's fault, never showing either (the review's N3)", async () => {
    const credentials: readonly ((url: URL) => void)[] = [
      (url) => {
        url.username = "someone";
      },
      (url) => {
        url.username = "someone";
        url.password = "test-only";
      },
    ];
    for (const addCredential of credentials) {
      const w = await world();
      const fakes = new Fakes();
      // Made from its parts, as git would read it: the clone's push URL with a credential before the host.
      const pushUrl = new URL(fakes.pushUrl ?? "");
      addCredential(pushUrl);
      fakes.pushUrl = pushUrl.href;
      const { deps, logged } = depsFor(w, fakes);
      const r = await publishJob(readyJob(w), recordOf(w), deps);
      expect(r).toMatchObject({ ok: false, retry: false, machine: true });
      expect(reasonOf(r)).toBe("the clone's push URL carries a credential (a user name or a secret before its host): delivery pushes with its token alone, so make the push URL settings.repoUrl itself");
      for (const text of [reasonOf(r), ...logged]) expect(text).not.toMatch(/someone|test-only/u);
      expect(fakes.pushes()).toBe(0);
      expect(fakes.ghCalls("create")).toHaveLength(0);
    }
  });

  it("refuses a clone whose config would send a credential beside the token, or would let the token reach a server whose certificate is not checked, naming the setting and never its value (the review's N1 and S1)", async () => {
    const value = "X-Stand-In: never-shown";
    // Each key is built from the URLs the tests already use: settings.repoUrl as written, and the push URL git answers
    // with, which git matches separately (a URL's path by whole segments and letter case).
    const repoUrl = settingsFor(await world()).repoUrl;
    const pushUrl = new Fakes().pushUrl ?? "";
    const cases: readonly (readonly [string, string, string])[] = [
      [`http.${repoUrl}.extraheader`, value, "http.extraheader"],
      [`http.${pushUrl}.extraheader`, value, "http.extraheader"],
      ["http.extraheader", value, "http.extraheader"],
      // An empty one too: for the repository's own URL it would drop the token's header, git keeping only the most specific URL's.
      [`http.${repoUrl}.extraheader`, "", "http.extraheader"],
      ["http.cookiefile", "never-shown.invalid", "http.cookiefile"],
      ["http.sslcert", "never-shown.invalid", "http.sslcert"],
      ["http.sslkey", "never-shown.invalid", "http.sslkey"],
      // A password program, which git runs for a user name and password when the server refuses the token, prompts or no prompts.
      ["core.askpass", "never-shown.invalid", "core.askPass"],
      // Certificate checks turned off: anyone on the network path could read the token. git's own reading of a boolean
      // decides (off is false), and one it cannot read stops the push too.
      ["http.sslverify", "false", "http.sslVerify"],
      [`http.${repoUrl}.sslverify`, "false", "http.sslVerify"],
      [`http.${pushUrl}.sslverify`, "off", "http.sslVerify"],
      ["http.sslverify", "never-shown", "http.sslVerify"],
      // Certificates the clone's own config trusts: whoever holds one from that authority could read the token.
      ["http.sslcainfo", "never-shown.invalid", "http.sslcainfo"],
      [`http.${pushUrl}.sslcainfo`, "never-shown.invalid", "http.sslcainfo"],
      ["http.sslcapath", "never-shown.invalid", "http.sslcapath"],
      ["http.schannelusesslcainfo", "true", "http.schannelusesslcainfo"],
    ];
    for (const [key, setTo, named] of cases) {
      const w = await world();
      const fakes = new Fakes();
      git(w.publisher, "config", key, setTo);
      const { deps, logged } = depsFor(w, fakes);
      const r = await publishJob(readyJob(w), recordOf(w), deps);
      expect(r, key).toMatchObject({ ok: false, retry: false, machine: true });
      expect(reasonOf(r), key).toContain(named);
      for (const text of [reasonOf(r), ...logged]) expect(text).not.toMatch(/never-shown|X-Stand-In/u);
      expect(fakes.pushes(), key).toBe(0);
      expect(fakes.calls.some((call) => call.args.includes("fetch")), key).toBe(false);
      expect(fakes.ghCalls("create")).toHaveLength(0);
    }
  });

  it("delivers from a clone whose extra header or other http settings are for another host", async () => {
    const w = await world();
    git(w.publisher, "config", "http.https://example.com/.extraheader", "X-Stand-In: for another host");
    git(w.publisher, "config", "http.https://example.com/.sslVerify", "false");
    git(w.publisher, "config", "http.https://example.com/.sslCAInfo", "for-another-host.invalid");
    git(w.publisher, "config", "http.sslVerify", "true");
    git(w.publisher, "config", "http.postBuffer", "524288000");
    const fakes = new Fakes();
    expect(await publishJob(readyJob(w), recordOf(w), depsFor(w, fakes).deps)).toMatchObject({ ok: true });
    expect(fakes.pushes()).toBe(1);
  });

  it("refuses certificates the clone's own config trusts in its worktree config (the review's S1)", async () => {
    const w = await world();
    git(w.publisher, "config", "extensions.worktreeConfig", "true");
    git(w.publisher, "config", "--worktree", "http.sslCAInfo", "never-shown.invalid");
    const fakes = new Fakes();
    const { deps, logged } = depsFor(w, fakes);
    const r = await publishJob(readyJob(w), recordOf(w), deps);
    expect(r).toMatchObject({ ok: false, retry: false, machine: true });
    expect(reasonOf(r)).toContain("http.sslcainfo");
    for (const text of [reasonOf(r), ...logged]) expect(text).not.toMatch(/never-shown/u);
    expect(fakes.pushes()).toBe(0);
    expect(fakes.calls.some((call) => call.args.includes("fetch"))).toBe(false);
    expect(fakes.ghCalls("create")).toHaveLength(0);
  });

  it("refuses a clone whose own config includes another file, whatever it holds and whether or not it exists yet, naming the kind and never the file or the condition (the review's S1)", async () => {
    // What an included file holds can change after delivery has asked: a returned patch can add a file in the working
    // tree, and an includeIf's condition can come true once the clone is on credit/<id>. The shift's clone needs none.
    const INCLUDE = "include.path";
    const INCLUDE_IF = "includeIf.<condition>.path";
    const setups: readonly (readonly [string, (w: World) => Promise<void>, string])[] = [
      [
        "include.path naming a file in the working tree, which the returned patch adds",
        (w) => {
          // Relative to the config file's own folder, .git: the clone's top level, where the patch below adds it.
          git(w.publisher, "config", "include.path", "../never-shown.gitconfig");
          return Promise.resolve();
        },
        INCLUDE,
      ],
      [
        'includeIf "onbranch:credit/**".path, whose condition comes true once the clone is on the job\'s branch',
        async (w) => {
          await writeFile(path.join(w.publisher, ".git", "never-shown.gitconfig"), "[http]\n\tsslVerify = false\n");
          git(w.publisher, "config", "includeIf.onbranch:credit/**.path", "never-shown.gitconfig");
        },
        INCLUDE_IF,
      ],
      [
        "includeIf with a gitdir: condition, which names a folder",
        (w) => {
          git(w.publisher, "config", "includeIf.gitdir:never-shown/elsewhere/.path", "never-shown.gitconfig");
          return Promise.resolve();
        },
        INCLUDE_IF,
      ],
      [
        "include.path naming a file outside the clone that names certificates to trust",
        async (w) => {
          const included = path.join(w.root, "never-shown.gitconfig");
          await writeFile(included, "[http]\n\tsslCAPath = never-shown.invalid\n");
          git(w.publisher, "config", "include.path", included.split(path.sep).join("/"));
        },
        INCLUDE,
      ],
      [
        "include.path in the worktree config",
        (w) => {
          git(w.publisher, "config", "extensions.worktreeConfig", "true");
          git(w.publisher, "config", "--worktree", "include.path", "never-shown.gitconfig");
          return Promise.resolve();
        },
        INCLUDE,
      ],
    ];
    for (const [where, setUp, named] of setups) {
      const w = await world({ change: { ...DEFAULT_CHANGE, "never-shown.gitconfig": "[http]\n\tsslVerify = false\n" } });
      await setUp(w);
      const fakes = new Fakes();
      const { deps, logged } = depsFor(w, fakes);
      const r = await publishJob(readyJob(w), recordOf(w), deps);
      expect(r, where).toMatchObject({ ok: false, retry: false, machine: true });
      expect(reasonOf(r), where).toContain(`includes another file (${named})`);
      for (const text of [reasonOf(r), ...logged]) expect(text, where).not.toMatch(/never-shown|onbranch:|gitdir:/u);
      expect(fakes.pushes(), where).toBe(0);
      expect(fakes.calls.some((call) => call.args.includes("fetch")), where).toBe(false);
      expect(fakes.ghCalls("create"), where).toHaveLength(0);
    }
  });

  it("leaves an include in this PC's system config alone (the review's S1)", async () => {
    const w = await world();
    const fakes = new Fakes();
    fakes.systemConfig = path.join(w.root, "system.gitconfig");
    await writeFile(fakes.systemConfig, '[include]\n\tpath = never-shown.gitconfig\n[includeIf "onbranch:credit/**"]\n\tpath = never-shown-too.gitconfig\n');
    expect(await publishJob(readyJob(w), recordOf(w), depsFor(w, fakes).deps)).toMatchObject({ ok: true });
    expect(fakes.pushes()).toBe(1);
  });

  it("asks again immediately before the push, so a credential, certificate or include setting that appears in the clone's config after the first check stops it (the review's S1)", async () => {
    const cases: readonly (readonly [string, string, string])[] = [
      ["http.sslverify", "false", "http.sslVerify"],
      ["http.extraheader", "X-Stand-In: never-shown", "http.extraheader"],
      ["http.sslcainfo", "never-shown.invalid", "http.sslcainfo"],
      ["include.path", "never-shown.gitconfig", "include.path"],
    ];
    for (const [key, setTo, named] of cases) {
      const w = await world();
      const fakes = new Fakes();
      let written = false;
      // A stand-in for any change to the clone's config after the first check: made as the last gate, the GPU scope
      // rule, starts, with the clone on credit/<id> and its working tree as the patches left it.
      fakes.standIn = (cmd) => {
        if (cmd === process.execPath && !written) {
          git(w.publisher, "config", key, setTo);
          written = true;
        }
        return undefined;
      };
      const { deps, logged } = depsFor(w, fakes);
      const r = await publishJob(readyJob(w), recordOf(w), deps);
      expect(written, key).toBe(true);
      expect(r, key).toMatchObject({ ok: false, retry: false, machine: true });
      expect(reasonOf(r), key).toContain(named);
      for (const text of [reasonOf(r), ...logged]) expect(text, key).not.toMatch(/never-shown|X-Stand-In/u);
      // The first check passed: the clone was fetched and the patches applied before the setting appeared.
      expect(fakes.calls.some((call) => call.args.includes("fetch")), key).toBe(true);
      expect(fakes.calls.some((call) => call.args.includes("am")), key).toBe(true);
      expect(fakes.pushes(), key).toBe(0);
      expect(remoteHead(w), key).toBeNull();
      expect(fakes.ghCalls("create"), key).toHaveLength(0);
    }
  });

  it("refuses an answer from git about the clone's settings that cannot be read, as this PC's fault, showing none of it (the review's S1 and N2)", async () => {
    const listing = (args: readonly string[]): boolean => args.includes("--show-scope") && args.includes("--get-urlmatch");
    const includes = (args: readonly string[]): boolean => args.includes("--show-scope") && args.includes("--get-regexp");
    const cases: readonly (readonly [string, (args: readonly string[]) => boolean, RunOut, string])[] = [
      // git ends every entry in a NUL, and every scope comes with its entry; output that does not is not git's listing.
      ["http listing with no final NUL", listing, { code: 0, stdout: "local\0http.postbuffer\nnever-shown", stderr: "" }, "git's list of the clone's http settings"],
      ["http listing with a scope and no entry", listing, { code: 0, stdout: "local\0http.postbuffer\nnever-shown\0local\0", stderr: "" }, "git's list of the clone's http settings"],
      ["include listing with no final NUL", includes, { code: 0, stdout: "local\0include.path", stderr: "" }, "git's list of the files the clone's config includes"],
      ["include listing with a scope and no key", includes, { code: 0, stdout: "system\0include.path\0local\0", stderr: "" }, "git's list of the files the clone's config includes"],
      // A config git cannot parse: git's own message quotes the file, so only the exit code is shown.
      ["include question git cannot answer", includes, { code: 128, stdout: "", stderr: "fatal: bad config line 9 in file never-shown/config" }, "(exit 128)"],
    ];
    for (const [what, asks, answer, named] of cases) {
      const w = await world();
      const fakes = new Fakes();
      fakes.standIn = (cmd, args) => (cmd === "git" && asks(args) ? answer : undefined);
      const { deps, logged } = depsFor(w, fakes);
      const r = await publishJob(readyJob(w), recordOf(w), deps);
      expect(r, what).toMatchObject({ ok: false, retry: false, machine: true });
      expect(reasonOf(r), what).toContain(named);
      for (const text of [reasonOf(r), ...logged]) expect(text, what).not.toMatch(/never-shown|postbuffer/u);
      expect(fakes.pushes(), what).toBe(0);
      expect(fakes.calls.some((call) => call.args.includes("fetch")), what).toBe(false);
      expect(fakes.ghCalls("create"), what).toHaveLength(0);
    }
  });

  it("refuses the clone's own certificate setting that overrides one this PC's system config names for the same URL (the review's N2)", async () => {
    const pushUrl = new Fakes().pushUrl ?? "";
    // The same key in both, plain and for the push URL: the clone's own value is the one the push would use.
    for (const key of ["http.sslCAInfo", `http.${pushUrl}.sslCAInfo`]) {
      const w = await world();
      const fakes = new Fakes();
      fakes.systemConfig = path.join(w.root, "system.gitconfig");
      git(w.root, "config", "--file", fakes.systemConfig, key, "this-pc-bundle.invalid");
      git(w.publisher, "config", key, "never-shown.invalid");
      const { deps, logged } = depsFor(w, fakes);
      const r = await publishJob(readyJob(w), recordOf(w), deps);
      expect(r, key).toMatchObject({ ok: false, retry: false, machine: true });
      expect(reasonOf(r), key).toContain("http.sslcainfo");
      for (const text of [reasonOf(r), ...logged]) expect(text, key).not.toMatch(/never-shown|this-pc-bundle/u);
      expect(fakes.pushes(), key).toBe(0);
      expect(fakes.calls.some((call) => call.args.includes("fetch")), key).toBe(false);
      expect(fakes.ghCalls("create"), key).toHaveLength(0);
    }
  });

  it("reads this PC's system config as the push does: refuses certificate checks turned off there, and leaves a certificate bundle named there alone (the review's S1)", async () => {
    // A Git for Windows install may name its own certificate bundle in its system config: that is this PC's set-up.
    const bundled = await world();
    const delivering = new Fakes();
    delivering.systemConfig = path.join(bundled.root, "system.gitconfig");
    await writeFile(delivering.systemConfig, "[http]\n\tsslCAInfo = never-shown.invalid\n");
    expect(await publishJob(readyJob(bundled), recordOf(bundled), depsFor(bundled, delivering).deps)).toMatchObject({ ok: true });
    expect(delivering.pushes()).toBe(1);

    const unchecked = await world();
    const fakes = new Fakes();
    fakes.systemConfig = path.join(unchecked.root, "system.gitconfig");
    await writeFile(fakes.systemConfig, "[http]\n\tsslVerify = false\n");
    const { deps, logged } = depsFor(unchecked, fakes);
    const r = await publishJob(readyJob(unchecked), recordOf(unchecked), deps);
    expect(r).toMatchObject({ ok: false, retry: false, machine: true });
    expect(reasonOf(r)).toContain("http.sslVerify");
    for (const text of [reasonOf(r), ...logged]) expect(text).not.toMatch(/never-shown/u);
    expect(fakes.pushes()).toBe(0);
    expect(fakes.calls.some((call) => call.args.includes("fetch"))).toBe(false);
    expect(fakes.ghCalls("create")).toHaveLength(0);
  });

  it("never runs a hook planted in the clone, the pre-push hook above all", async () => {
    const w = await world();
    const ran = (hook: string): string => path.join(w.root, `${hook}.ran`).split(path.sep).join("/");
    const hooks = ["pre-push", "post-checkout", "applypatch-msg", "pre-applypatch", "post-applypatch", "reference-transaction"];
    for (const hook of hooks) {
      await writeFile(path.join(w.publisher, ".git", "hooks", hook), `#!/bin/sh\necho ran > "${ran(hook)}"\n`, { mode: 0o755 });
    }
    const fakes = new Fakes();
    expect(await publishJob(readyJob(w), recordOf(w), depsFor(w, fakes).deps)).toMatchObject({ ok: true });
    expect(fakes.pushes()).toBe(1);
    for (const hook of hooks) expect(existsSync(ran(hook))).toBe(false);
  });
});

describe("the pull request's title and description fit GitHub's limits before anything is pushed", () => {
  /** The run's kickoff.md with `brief` as the task's text, as startSession writes it. */
  async function kickoffWith(w: World, brief: string): Promise<void> {
    await writeFile(path.join(w.runDir, "kickoff.md"), `Run id (the session's metadata \`run\`): ${RUN_ID}\n\n## The task\n\n${brief}\n\n---\n\n# Rubric for a Venviewer night run\n`);
  }

  it("cuts a brief too long for the description to the lines that fit, inside its fence, and opens the draft", async () => {
    const w = await world();
    const lines = Array.from({ length: 2000 }, (_, index) => `Line ${String(index + 1)}: tighten the bounds check, then test it again.`);
    await kickoffWith(w, lines.join("\n"));
    const fakes = new Fakes();
    expect(await publishJob(readyJob(w), recordOf(w), depsFor(w, fakes).deps)).toMatchObject({ ok: true });
    const body = fakes.bodies[0] ?? "";
    expect(characters(body)).toBeLessThanOrEqual(65_536);
    const cut = /\[The brief is cut here, after (\d+) of its 2000 lines: the rest is longer than a pull request can show\.\]/u.exec(body);
    const kept = Number(cut?.[1] ?? "0");
    expect(kept).toBeGreaterThan(1000);
    expect(body).toContain(`${lines[kept - 1] ?? ""}\n`);
    expect(body).not.toContain(lines[kept] ?? "");
    expect(outsideFences(body).unclosed).toBe(false);
    expect(body).toContain("## Cost");
    expect(fakes.pushes()).toBe(1);
  });

  it("cuts a title too long for GitHub, at a whole character", async () => {
    const w = await world();
    const fakes = new Fakes();
    const title = `Tighten ${"the bounds check and ".repeat(16)}its test`;
    expect(title.length).toBeGreaterThan(256);
    expect(await publishJob(readyJob(w, { title }), recordOf(w), depsFor(w, fakes).deps)).toMatchObject({ ok: true });
    const sent = flag(fakes.ghCalls("create")[0]?.args ?? [], "--title") ?? "";
    expect(sent.length).toBeLessThanOrEqual(256);
    expect(sent).toMatch(/^Tighten the bounds check and .*\.\.\.$/u);
    expect(title.startsWith(sent.slice(0, -3))).toBe(true);
  });

  it("holds a job whose description does not fit even with the brief cut, and pushes nothing", async () => {
    const w = await world();
    const file = path.join(w.runDir, "result.json");
    const collected = JSON.parse(await readFile(file, "utf8")) as { review: { flags: string[] } };
    collected.review.flags = Array.from({ length: 3000 }, (_, index) => `verifier: file ${String(index)} changed in a way to read closely`);
    await writeFile(file, JSON.stringify(collected));
    const fakes = new Fakes();
    const r = await publishJob(readyJob(w), recordOf(w), depsFor(w, fakes).deps);
    expect(r).toMatchObject({ ok: false, retry: false, held: true });
    expect(reasonOf(r)).toMatch(/^the pull request's description would be \d+ characters even with the brief cut, over GitHub's 65536; nothing was pushed$/u);
    expect([fakes.pushes(), fakes.ghCalls("create").length]).toEqual([0, 0]);
  });
});

describe("delivery asks the repository's own GPU scope rule, from the job's base and over the merge with master", () => {
  /** Publishes a run whose agent commit changes `change` on top of the default fix. */
  async function publishChange(change: Readonly<Record<string, string>>, options: Omit<WorldOptions, "change"> = {}) {
    const w = await world({ ...options, change: { ...DEFAULT_CHANGE, ...change } });
    const fakes = new Fakes();
    const r = await publishJob(readyJob(w), recordOf(w), depsFor(w, fakes).deps);
    return { w, fakes, r, reason: r.ok ? "" : r.reason };
  }
  const HELD = /^the change needs the hardware GPU run \(.+\), which executes the change on this PC, so it is never opened unattended$/u;

  it("holds a change to the renderer's scene folder for a person, and pushes nothing", async () => {
    const { r, reason, fakes } = await publishChange({ "packages/web/src/components/scene/Floor.tsx": "export const Floor = (): null => null;\n" });
    expect(r).toMatchObject({ ok: false, retry: false, held: true });
    expect(reason).toMatch(HELD);
    expect(reason).toContain("renderer: packages/web/src/components/scene/Floor.tsx");
    expect([fakes.pushes(), fakes.ghCalls("create").length]).toEqual([0, 0]);
  });

  it("holds a change that adds a three import to a web source file", async () => {
    const { r, reason } = await publishChange(
      { "packages/web/src/lib/format.ts": 'import { Color } from "three";\n\nexport const format = (value: number): string => new Color(value).getHexString();\n' },
      { seed: { "packages/web/src/lib/format.ts": "export const format = (value: number): string => String(value);\n" } },
    );
    expect(r).toMatchObject({ ok: false, held: true });
    expect(reason).toContain("imports three or React Three: packages/web/src/lib/format.ts");
  });

  it("holds a change to a renderer toolchain line in pnpm-lock.yaml", async () => {
    const lock = "lockfileVersion: '9.0'\n\nimporters:\n\n  packages/web:\n    dependencies:\n      zod:\n        specifier: 4.6.7\n        version: 4.6.7\n";
    const { r, reason } = await publishChange(
      { "pnpm-lock.yaml": `${lock}      three:\n        specifier: 0.170.0\n        version: 0.170.0\n` },
      { seed: { "pnpm-lock.yaml": lock } },
    );
    expect(r).toMatchObject({ ok: false, held: true });
    expect(reason).toContain("renderer or benchmark toolchain dependency: pnpm-lock.yaml");
  });

  it("opens a plain API fix, running the rule exactly as the base holds it, from outside the clone", async () => {
    const { r, w, fakes } = await publishChange({ "packages/api/src/routes/health.ts": "export const healthy = (): boolean => true;\n" });
    expect(r).toMatchObject({ ok: true });
    const asked = fakes.calls.filter((call) => call.cmd === process.execPath);
    expect(asked).toHaveLength(1);
    const ruleFile = asked[0]?.args[0] ?? "";
    expect(path.dirname(ruleFile)).toBe(w.runDir);
    expect(await readFile(ruleFile, "utf8")).toBe(GPU_RULE_TEXT);
    expect(asked[0]?.args.slice(1, 3)).toEqual(["--base", w.base]);
  });

  it("holds the job when the rule cannot be asked: none at the job's base", async () => {
    const { r, reason, fakes } = await publishChange({}, { gpuRule: false });
    expect(r).toMatchObject({ ok: false, retry: false, held: true });
    expect(reason).toBe(
      `whether the change needs the hardware GPU run is not known: the repository's GPU scope rule (${GPU_SCOPE_RULE}) cannot be read at the job's base`,
    );
    expect(fakes.pushes()).toBe(0);
  });

  it("holds a change CI would put in scope once merged with master, though its base did not: master has since added a three import to a file it touches", async () => {
    const before = "// format\nexport const one = 1;\nexport const two = 2;\nexport const three = 3;\nexport const format = (value: number): string => String(value);\n";
    const file = "packages/web/src/lib/format.ts";
    const w = await world({ seed: { [file]: before }, change: { ...DEFAULT_CHANGE, [file]: before.replace("String(value)", "String(value + 0)") } });
    await moveMaster(w, { [file]: before.replace("// format", 'import { Color } from "three";') });
    const fakes = new Fakes();
    const r = await publishJob(readyJob(w), recordOf(w), depsFor(w, fakes).deps);
    expect(r).toMatchObject({ ok: false, retry: false, held: true });
    expect(reasonOf(r)).toMatch(HELD);
    expect(reasonOf(r)).toContain(`imports three or React Three: ${file}, once merged with master`);
    expect([fakes.pushes(), fakes.ghCalls("create").length]).toEqual([0, 0]);
    // The base's answer, then master's own copy of the rule about master..the merge, as CI asks it.
    const asked = fakes.calls.filter((call) => call.cmd === process.execPath);
    expect(asked.map((call) => call.args.slice(1, 3))).toEqual([
      ["--base", w.base],
      ["--base", git(w.seed, "rev-parse", "HEAD")],
    ]);
  });
});

describe("runChild", () => {
  it("does not wait for a grandchild that holds its pipes after it exits", async () => {
    const script = [
      "const { spawn } = require('node:child_process');",
      "spawn(process.execPath, ['-e', 'setTimeout(() => {}, 4000)'], { stdio: 'inherit' });",
      "process.stdout.write('parent done', () => process.exit(0));",
    ].join(" ");
    const started = Date.now();
    const out = await runChild(process.execPath, ["-e", script], tmpdir(), allowListedEnv(process.env), { exitGraceMs: 200 });
    expect(out).toMatchObject({ code: 0, stdout: "parent done" });
    expect(Date.now() - started).toBeLessThan(3000);
  });

  it("hands a child the names git, node and gh need, and nothing from Anthropic, Claude, hosted services, databases or git's own settings", () => {
    const parent = Object.fromEntries(
      ["PATH", "Path", "USERPROFILE", "TEMP", "PNPM_HOME", "ANTHROPIC_API_KEY", "CLAUDE_CODE_OAUTH_TOKEN", "GH_TOKEN", "RAILWAY_TOKEN", "DATABASE_URL", "GIT_ASKPASS", "GIT_DIR"].map((name) => [name, "x"]),
    );
    expect(Object.keys(allowListedEnv(parent))).toEqual(["PATH", "Path", "USERPROFILE", "TEMP", "PNPM_HOME"]);
  });
});

describe("delivery starts no program the agent could have put in place", () => {
  /** What every stand-in is run with: a cmd.exe stand-in writes ran.marker into the folder it runs in, and git and gh refuse the words. */
  const STAND_IN_ARGS = ["/d", "/c", "echo ran>ran.marker"];

  /**
   * Stand-ins for git and gh in `folder` that leave a file when run: on Windows,
   * copies of cmd.exe named git.exe and gh.exe (run with STAND_IN_ARGS) and
   * git.cmd and gh.cmd; elsewhere, shell scripts that write <name>.ran beside themselves.
   */
  async function plantStandIns(folder: string): Promise<void> {
    await mkdir(folder, { recursive: true });
    for (const name of ["git", "gh"]) {
      if (process.platform === "win32") {
        await copyFile(path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "cmd.exe"), path.join(folder, `${name}.exe`));
        await writeFile(path.join(folder, `${name}.cmd`), `@echo ran> "%~dp0${name}.cmd.ran"\r\n`);
      } else {
        await writeFile(path.join(folder, name), `#!/bin/sh\necho ran > "$(dirname "$0")/${name}.ran"\n`, { mode: 0o755 });
      }
    }
  }

  /** The files a stand-in left in `folder`. */
  async function ran(folder: string): Promise<string[]> {
    return (await readdir(folder)).filter((name) => name === "ran.marker" || name.endsWith(".ran"));
  }

  /** Windows' opt-out from the current folder, which a scheduled tick does not have, is taken away while `body` runs. */
  async function withoutOptOut<T>(body: () => Promise<T>): Promise<T> {
    const name = Object.keys(process.env).find((key) => key.toLowerCase() === "nodefaultcurrentdirectoryinexepath");
    const kept = name === undefined ? undefined : process.env[name];
    if (name !== undefined) Reflect.deleteProperty(process.env, name);
    try {
      return await body();
    } finally {
      if (name !== undefined && kept !== undefined) process.env[name] = kept;
    }
  }

  const pathName = (): string => Object.keys(process.env).find((key) => key.toUpperCase() === "PATH") ?? "PATH";

  /** This process's environment with `first` ahead of PATH's folders. */
  const withPath = (...first: readonly string[]): NodeJS.ProcessEnv => ({ ...process.env, [pathName()]: [...first, process.env[pathName()] ?? ""].join(path.delimiter) });

  /** A work root whose clone folder has stand-ins planted in its working tree, the settings for it, and gh kept from anyone's configuration. */
  async function planted() {
    const root = await mkdtemp(path.join(tmpdir(), "publish-programs-"));
    dirs.push(root);
    const workRoot = path.join(root, "work");
    const tree = path.join(workRoot, "publisher");
    await plantStandIns(tree);
    const ghConfig = path.join(root, "gh-config");
    await mkdir(ghConfig);
    const settings: ShiftSettings = {
      workRoot,
      keyDir: path.join(root, "keys"),
      repoUrl: "https://github.com/o/r.git",
      baseBranch: "master",
      publisherRepo: tree,
      gitleaksPath: path.join(root, "gitleaks"),
      githubTokenFile: null,
      pots: [],
      dayCapUsd: 40,
      maxRunningPerPot: 2,
      maxOpenPrs: 8,
      quietHours: null,
      privateNames: [],
    };
    return { root, workRoot, tree, settings, quietGh: { GH_CONFIG_DIR: ghConfig, GH_NO_UPDATE_NOTIFIER: "1", GH_PROMPT_DISABLED: "1" } };
  }

  it("starts git and gh from PATH's own folders, never a git or gh planted in the folder the child runs in", async () => {
    const { tree, settings, quietGh } = await planted();
    await withoutOptOut(async () => {
      // The current folder is on PATH as an empty and a "." entry as well.
      const deps = publishDepsFor(settings, () => undefined, () => NOW, withPath("", "."));
      const git = await deps.run("git", STAND_IN_ARGS, { cwd: tree, env: quietGh });
      // The real git, refusing the words: no stand-in answered.
      expect(git.code).not.toBe(0);
      const gh = await deps.run("gh", STAND_IN_ARGS, { cwd: tree, env: quietGh }).then(
        (out) => out.code,
        (error: unknown) => error,
      );
      // The real gh refuses them too, or, on a machine without gh, delivery starts none at all.
      if (typeof gh === "number") expect(gh).not.toBe(0);
      else expect(gh).toBeInstanceOf(UnsafeProgramError);
      expect(await ran(tree)).toEqual([]);
    });
  });

  it("gives each child a PATH of absolute folders outside the work root and Windows' opt-out, so a git the child starts by name is not the planted one either", async () => {
    const { tree, workRoot, settings } = await planted();
    await withoutOptOut(async () => {
      const deps = publishDepsFor(settings, () => undefined, () => NOW, withPath("", ".", path.join(workRoot, "bin")));
      // What the GPU scope rule does in the clone: start git by name, in the folder it runs in.
      const script = [
        "require('node:child_process').spawnSync('git', ['/d', '/c', 'echo ran>ran.marker'], { cwd: process.cwd() });",
        "process.stdout.write(JSON.stringify([process.env.NoDefaultCurrentDirectoryInExePath ?? null, process.env.PATH ?? '']));",
      ].join(" ");
      const out = await deps.run(process.execPath, ["-e", script], { cwd: tree });
      expect(out.code).toBe(0);
      expect(await ran(tree)).toEqual([]);
      const [optOut, childPath] = JSON.parse(out.stdout) as [string | null, string];
      expect(optOut).toBe("1");
      const folders = childPath.split(path.delimiter);
      expect(folders.length).toBeGreaterThan(0);
      for (const folder of folders) {
        expect(path.isAbsolute(folder), folder).toBe(true);
        expect(isInsideFolder(folder, workRoot), folder).toBe(false);
      }
    });
  });

  it("refuses a git, a gh or any other program that lies inside the work root, or is not named by an absolute path, and starts nothing", async () => {
    const { root, workRoot, settings, quietGh } = await planted();
    const bin = path.join(workRoot, "bin");
    await plantStandIns(bin);
    const deps = publishDepsFor(settings, () => undefined, () => NOW, withPath(bin));
    for (const cmd of ["git", "gh", path.join(bin, process.platform === "win32" ? "git.exe" : "git")]) {
      await expect(deps.run(cmd, STAND_IN_ARGS, { cwd: root, env: quietGh }), cmd).rejects.toThrow(/lies inside the work root/u);
    }
    await expect(deps.run("gitleaks", [], { cwd: root })).rejects.toThrow(/named by its absolute path/u);
    expect([...(await ran(root)), ...(await ran(bin))]).toEqual([]);
  });

  it("runs gh from the work root, never in the clone, and calls a program it will not start this PC's fault", async () => {
    const w = await world();
    const fakes = new Fakes();
    expect((await publishJob(readyJob(w), recordOf(w), depsFor(w, fakes).deps)).ok).toBe(true);
    const ghCalls = fakes.calls.filter((call) => call.cmd === "gh");
    expect(ghCalls.map((call) => call.args[1])).toEqual(["list", "list", "create"]);
    for (const call of ghCalls) expect(call.cwd).toBe(w.root);

    const refused = new Fakes();
    const { deps } = depsFor(w, refused);
    const run: PublishDeps["run"] = (cmd, args, opts) => (cmd === "git" ? Promise.reject(new UnsafeProgramError("git is not in any absolute folder on PATH")) : refused.run(cmd, args, opts));
    expect(await publishJob(readyJob(w, { id: "fix-three" }), recordOf(w), { ...deps, run })).toEqual({
      ok: false,
      reason: "git is not in any absolute folder on PATH",
      retry: true,
      machine: true,
    });
    expect(refused.pushes()).toBe(0);
  });
});

describe("the guard on the publisher's clone (R31)", () => {
  it("refuses a clone outside the work root before any call, a look-alike sibling included", async () => {
    const w = await world();
    const fakes = new Fakes();
    for (const name of ["work", "pub"]) {
      const workRoot = path.join(w.root, name);
      await mkdir(workRoot);
      const r = await publishJob(readyJob(w), recordOf(w), depsFor(w, fakes, { settings: { workRoot } }).deps);
      expect(r).toMatchObject({ ok: false, retry: false, machine: true });
      expect(r.ok ? "" : r.reason).toContain("not inside the work root");
    }
    expect(fakes.calls).toHaveLength(0);
  });

  it("refuses a clone without the set-up step's marker before any call", async () => {
    const w = await world();
    await rm(path.join(w.publisher, PUBLISHER_MARKER));
    const fakes = new Fakes();
    const r = await publishJob(readyJob(w), recordOf(w), depsFor(w, fakes).deps);
    expect(r).toMatchObject({ ok: false, retry: false, machine: true });
    expect(r.ok ? "" : r.reason).toContain(PUBLISHER_MARKER);
    expect(fakes.calls).toHaveLength(0);
  });

  it("refuses a worktree, whose .git is a file, before any call", async () => {
    const w = await world();
    const worktree = path.join(w.root, "worktree");
    git(w.publisher, "worktree", "add", "--quiet", "-b", "elsewhere", worktree);
    await writeFile(path.join(worktree, PUBLISHER_MARKER), "a marker in the wrong place\n");
    const fakes = new Fakes();
    const r = await publishJob(readyJob(w), recordOf(w), depsFor(w, fakes, { settings: { publisherRepo: worktree } }).deps);
    expect(r).toMatchObject({ ok: false, retry: false, machine: true });
    expect(r.ok ? "" : r.reason).toContain(".git folder");
    expect(fakes.calls).toHaveLength(0);
  });

  it("refuses a clone whose .git is a link or junction to another checkout's, before any call", async () => {
    const w = await world();
    const linked = path.join(w.root, "linked");
    await mkdir(linked);
    await writeFile(path.join(linked, PUBLISHER_MARKER), "a marker over someone else's git folder\n");
    await symlink(path.join(w.publisher, ".git"), path.join(linked, ".git"), "junction");
    const fakes = new Fakes();
    const r = await publishJob(readyJob(w), recordOf(w), depsFor(w, fakes, { settings: { publisherRepo: linked } }).deps);
    expect(r).toMatchObject({ ok: false, retry: false, machine: true });
    expect(r.ok ? "" : r.reason).toContain(".git folder");
    expect(fakes.calls).toHaveLength(0);
  });

  it("refuses a folder that git resolves to another repository, as this PC's fault", async () => {
    const w = await world();
    const nested = path.join(w.publisher, "nested");
    await mkdir(path.join(nested, ".git"), { recursive: true });
    await writeFile(path.join(nested, PUBLISHER_MARKER), "a marker in a folder of another clone\n");
    const fakes = new Fakes();
    const r = await publishJob(readyJob(w), recordOf(w), depsFor(w, fakes, { settings: { publisherRepo: nested } }).deps);
    expect(r).toMatchObject({ ok: false, retry: false, machine: true });
    expect(r.ok ? "" : r.reason).toMatch(/not a clone of its own|is not a git repository/u);
    expect(fakes.calls.filter((call) => call.cmd === "git").every((call) => call.args.includes("rev-parse"))).toBe(true);
    expect(fakes.pushes()).toBe(0);
  });

  it("refuses a clone that pushes anywhere but settings.repoUrl, as this PC's fault", async () => {
    const w = await world();
    const fakes = new Fakes();
    fakes.pushUrl = null;
    const r = await publishJob(readyJob(w), recordOf(w), depsFor(w, fakes).deps);
    expect(r).toMatchObject({ ok: false, retry: false, machine: true });
    expect(r.ok ? "" : r.reason).toContain("not to settings.repoUrl");
    expect(fakes.pushes()).toBe(0);
    expect(fakes.calls.some((call) => call.args.includes("fetch"))).toBe(false);
  });

  it("refuses a repository URL that is not https on github.com before any call, as this PC's fault: the token is a header only an https push sends", async () => {
    const w = await world();
    for (const repoUrl of ["ssh://github.com/o/r.git", "github.com:o/r.git", "https://gitlab.invalid/o/r.git"]) {
      const fakes = new Fakes();
      fakes.pushUrl = repoUrl;
      const r = await publishJob(readyJob(w), recordOf(w), depsFor(w, fakes, { settings: { repoUrl } }).deps);
      expect(r, repoUrl).toMatchObject({ ok: false, retry: false, machine: true });
      expect(reasonOf(r)).toContain("settings.repoUrl is not https://github.com/<owner>/<repo>");
      expect(fakes.calls).toHaveLength(0);
    }
  });
});

describe("openPrCount", () => {
  it("counts open night-shift heads of this repository only", async () => {
    const w = await world();
    const fakes = new Fakes(3);
    fakes.prs.push({ number: 1, url: "u1", state: "OPEN", isDraft: false, isCrossRepository: false, headRefName: "feature/other" });
    fakes.prs.push({ number: 2, url: "u2", state: "OPEN", isDraft: false, isCrossRepository: true, headRefName: "credit/from-a-fork" });
    fakes.prs.push({ number: 3, url: "u3", state: "CLOSED", isDraft: false, isCrossRepository: false, headRefName: "credit/closed" });
    expect(await openPrCount(depsFor(w, fakes).deps)).toBe(3);
    expect(flag(fakes.ghCalls("list")[0]?.args ?? [], "--repo")).toBe("o/r");
  });
});

describe("sameDiff", () => {
  const a = ["diff --git a/x b/x", "index 1234567..89abcde 100644", "--- a/x", "+++ b/x", "@@ -1 +1 @@", "-old", "+new", ""].join("\n");
  it("ignores line endings and index abbreviations only", () => {
    expect(sameDiff(a, a.replace("index 1234567..89abcde 100644", "index 12345..89abc 100644").replace(/\n/gu, "\r\n"))).toBe(true);
    expect(sameDiff(a, a.replace("+new", "+newer"))).toBe(false);
    expect(sameDiff(a, a.replace("+new", "+new "))).toBe(false);
    expect(sameDiff(a, a.replace("b/x", "b/y"))).toBe(false);
  });
});

describe("prBody", () => {
  it("carries the evidence and says the second review is missing", async () => {
    const w = await world();
    const job = readyJob(w);
    const review: Review = { verdict: "ready-for-review", reasons: [], flags: ["package.json (package manifest)"], changed: [], patches: [], diffFile: null, repositoryUnreachable: false };
    const result = { ...sessionResult("abc", []), verify: verifyReport("abc", { ok: false, problems: ["a commit lacks the trailer"] }) };
    const body = prBody(job, review, result, "The brief's own words.");
    for (const text of ["Fix two() so it returns 2", "defect:lib-two", "The brief's own words.", "a commit lacks the trailer", "package.json (package manifest)", "Within its budget", "second review is missing", "draft"]) {
      expect(body).toContain(text);
    }
    expect(body).not.toContain(POT_LABEL);
  });

  it("says whether the run kept to its brief's budget, never a dollar figure or the session id, which stay on the board and in result.json", () => {
    const review: Review = { verdict: "ready-for-review", reasons: [], flags: [], changed: [], patches: [], diffFile: null, repositoryUnreachable: false };
    // The brief allowed 500 cents; the platform's final figure was 123 (sessionResult lists 1.23 dollars).
    const job = readyJob({ base: "0".repeat(40), runDir: "run" } as World);
    const result = sessionResult("abc", []);
    const cases: readonly (readonly [Partial<JobState>, SessionRunResult, string])[] = [
      [{}, result, "- Within its budget, by the platform's final figure"],
      [{ costCents: 650 }, { ...result, listCostUsd: 6.5 }, "- Over its budget, by the platform's final figure"],
      [{ costCents: 500 }, result, "- Booked at its whole budget, the cost not known: the platform's figure was not final"],
      [{ costCents: 500 }, { ...result, listCostUsd: null }, "- Booked at its whole budget, the cost not known"],
      [{ costCents: null }, result, "- Not known: no cost was recorded for this run"],
    ];
    for (const [over, run, line] of cases) {
      const body = prBody({ ...job, ...over }, review, run, "The brief's own words.");
      expect(body, line).toContain(line);
      expect(body, line).not.toMatch(/\$\d|1\.23|6\.50?|\b(?:123|500|650)\b/u);
      expect(body, line).not.toContain(run.sessionId);
      expect(body, line).not.toMatch(/session/iu);
    }
  });

  it("fences the brief and leaves no live @mention, #issue or GH- link outside it", async () => {
    const w = await world();
    const job = { ...readyJob(w), title: "Ask @someone about #123", source: "defect:@someone" };
    const review: Review = { verdict: "ready-for-review", reasons: [], flags: ["see @someone and GH-7", "ping -@user1 .@user2 +@user3"], changed: [], patches: [], diffFile: null, repositoryUnreachable: false };
    const result = { ...sessionResult("abc", []), verify: verifyReport("abc", { ok: false, problems: ["@someone broke #123"] }) };
    const brief = "Brief for @someone, see #123 and ```code```";
    const body = prBody(job, review, result, brief);
    // The brief, raw, inside a fence longer than its own backtick run.
    expect(body).toContain(`\`\`\`\`text\n${brief}\n\`\`\`\``);
    // Outside the fence and the code spans, nothing links.
    const read = outsideFences(body);
    expect(read.unclosed).toBe(false);
    const outside = read.lines.map(({ outside: text }) => text).join("\n");
    expect(outside).not.toMatch(/@someone|#123|GH-7|@user[123]/u);
    // The title, the source and the run's own strings are code spans, whole and as written: GitHub links nothing inside one.
    expect(read.spans).toEqual(
      expect.arrayContaining(["Ask @someone about #123", "defect:@someone", "see @someone and GH-7", "ping -@user1 .@user2 +@user3", "@someone broke #123"]),
    );
    // An address keeps its @, so the scrubbers still see it whole.
    expect(prBody({ ...job, title: "mail y@venviewer.invalid" }, review, result)).toContain("y@venviewer.invalid");
  });

  it("shows the brief's title and source as code, so neither renders as a tag, a link, an image or a live reference", () => {
    // The review's probe: what a scout might copy into a title or source from text that is not ours.
    const titles = [
      "Tighten the bounds <img src=https://x.invalid/t.png>",
      "Tighten [the bounds](https://x.invalid/phish)",
      "Tighten ![x](https://x.invalid/i.png)",
      "Tighten https://x.invalid/bare",
      "Fixes https://github.com/o/r/issues/12",
      "Tighten <details open><summary>s</summary>hidden</details>",
      "Tighten <!-- hidden --> bounds",
      "Tighten ** bounds `with` ``ticks",
    ];
    const sources = ["defect:<img src=https://x.invalid/s.png>", "defect:[x](https://x.invalid)", "error:https://x.invalid/a"];
    const review: Review = { verdict: "ready-for-review", reasons: [], flags: [], changed: [], patches: [], diffFile: null, repositoryUnreachable: false };
    const job = readyJob({ base: "0".repeat(40), runDir: "run" } as World);
    for (const title of titles) {
      for (const source of sources) {
        const read = outsideFences(prBody({ ...job, title, source }, review, sessionResult("abc", []), "The brief's own words."));
        expect(read.unclosed).toBe(false);
        expect(read.spans, title).toEqual(expect.arrayContaining([title, source]));
        expect(read.lines.map(({ outside }) => outside).join("\n"), `${title} | ${source}`).not.toMatch(/<|x\.invalid|github\.com/u);
      }
    }
  });

  it("shows every string from the run as code, so none renders as a tag, a link, an image, a comment or emphasis", async () => {
    const w = await world();
    const payloads = [
      "<img src=https://x.invalid/a>",
      "[l](https://x.invalid)",
      "![i](https://x.invalid/i.png)",
      "<!-- hidden -->",
      "<https://x.invalid/auto>",
      "<textarea>",
      "`lead",
      "trail`",
      "a``b```c",
      "*em* _em_ ~~gone~~ &amp; \\",
      "@someone ping",
      "fixes #123",
    ];
    // File names the patches carry reach the body through the review's flags (the careful-path list, say).
    const names = ["docs/`a``b`.md", "docs/[l](x.invalid).md", "docs/![i](i.png).md", "`pkg`/package.json"];
    const review: Review = {
      verdict: "ready-for-review",
      reasons: [],
      flags: [...payloads.map((payload) => `verifier: ${payload}`), ...names.map((name) => `${name} (careful)`)],
      changed: [],
      patches: [],
      diffFile: null,
      repositoryUnreachable: false,
    };
    const head = "<img src=https://x.invalid/h>";
    const sessionId = "sesn_<img src=https://x.invalid/s>`";
    const result = { ...sessionResult(head, []), sessionId, verify: verifyReport(head, { ok: false, problems: payloads }) };
    const body = prBody(readyJob(w), review, result, "The brief's own words.");

    const read = outsideFences(body);
    expect(read.unclosed).toBe(false);
    for (const { line, outside } of read.lines) {
      // The template's own lines (its alert, headings and the brief's bold title) hold no text from the run.
      if (/^(> |#{1,6} |\*\*)/u.test(line)) continue;
      // Outside code, nothing can start a tag, comment, autolink, link, image, emphasis, entity, escape, mention or issue link.
      expect(outside, line).not.toMatch(/[<>[\]!`*_~&\\|@#]/u);
    }
    // Each string reaches the page whole, as written.
    for (const payload of payloads) {
      expect(read.spans, payload).toContain(payload);
      expect(read.spans, payload).toContain(`verifier: ${payload}`);
    }
    for (const name of names) expect(read.spans, name).toContain(`${name} (careful)`);
    expect(read.spans).toContain(head);
    // The session id stays on the board and in result.json.
    expect(body).not.toContain("sesn_");
  });
});

describe("publishDepsFor", () => {
  it("reads the token at the moment of use and gives a child only its own environment", async () => {
    const w = await world();
    await writeFile(path.join(w.root, "github-token.txt"), "  ghp_FILETOKEN\n");
    await makePrivate(path.join(w.root, "github-token.txt"));
    const logged: string[] = [];
    const deps = publishDepsFor(settingsFor(w), (line) => {
      logged.push(line);
    });
    expect(await deps.readToken()).toBe("ghp_FILETOKEN");
    expect(await publishDepsFor(settingsFor(w, { githubTokenFile: null }), () => undefined).readToken()).toBeNull();
    expect(await publishDepsFor(settingsFor(w, { githubTokenFile: "missing-token.txt" }), () => undefined).readToken()).toBeNull();

    const outside = "CREDIT_RUNNER_PUBLISH_TEST_OUTSIDE";
    process.env[outside] = "kept-home";
    try {
      const out = await deps.run(process.execPath, ["-e", `process.stdout.write(JSON.stringify([process.env.PER_CALL ?? null, process.env.${outside} ?? null]))`], { cwd: w.root, env: { PER_CALL: "given" } });
      expect(out.code).toBe(0);
      expect(JSON.parse(out.stdout)).toEqual(["given", null]);
    } finally {
      Reflect.deleteProperty(process.env, outside);
    }
    expect(process.env.PER_CALL).toBeUndefined();
  });

  it("refuses a token file other users can read, and a key folder inside the repository, naming the file only", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "publish-token-"));
    dirs.push(root);
    const file = path.join(root, "github-token.txt");
    await writeFile(file, "  ghp_FILETOKEN\n");
    await exposeToEveryone(file);
    const settings: ShiftSettings = {
      workRoot: root,
      keyDir: root,
      repoUrl: "https://github.com/o/r.git",
      baseBranch: "master",
      publisherRepo: path.join(root, "publisher"),
      gitleaksPath: GITLEAKS,
      githubTokenFile: "github-token.txt",
      pots: [],
      dayCapUsd: 40,
      maxRunningPerPot: 2,
      maxOpenPrs: 8,
      quietHours: null,
      privateNames: [],
    };
    const messageOf = (over: Partial<ShiftSettings>): Promise<string> =>
      publishDepsFor({ ...settings, ...over }, () => undefined)
        .readToken()
        .then(
          () => "read the token",
          (error: unknown) => (error instanceof Error ? error.message : String(error)),
        );
    const exposed = await messageOf({});
    expect(exposed).toMatch(/^the GitHub token file github-token\.txt is not private: /u);
    expect(exposed).not.toContain(root);
    expect(exposed).not.toContain("FILETOKEN");
    expect(await messageOf({ keyDir: path.join(REPO_ROOT, "keys-never-made") })).toBe(
      "the GitHub token file github-token.txt is in a key folder inside the repository; keep the folder outside it",
    );
  });

  it("refuses a private, well-shaped token in a key folder inside another git work tree, as the launcher refuses a key there, naming the file only", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "publish-token-tree-"));
    dirs.push(root);
    // A checkout's .git folder above the key folder, and a linked worktree's .git file in it.
    const checkout = path.join(root, "other-checkout");
    await mkdir(path.join(checkout, ".git"), { recursive: true });
    const worktree = path.join(root, "linked-worktree");
    await mkdir(worktree);
    await writeFile(path.join(worktree, ".git"), "gitdir: ../other-checkout/.git/worktrees/w\n");
    // A synthetic token of the classic shape, built here so no token-shaped literal sits in the source.
    const token = ["ghp", "t".repeat(36)].join("_");
    const settingsIn = (keyDir: string): ShiftSettings => ({
      workRoot: root,
      keyDir,
      repoUrl: "https://github.com/o/r.git",
      baseBranch: "master",
      publisherRepo: path.join(root, "publisher"),
      gitleaksPath: GITLEAKS,
      githubTokenFile: "github-token.txt",
      pots: [],
      dayCapUsd: 40,
      maxRunningPerPot: 2,
      maxOpenPrs: 8,
      quietHours: null,
      privateNames: [],
    });
    const readIn = async (keyDir: string): Promise<string> => {
      await mkdir(keyDir, { recursive: true });
      const file = path.join(keyDir, "github-token.txt");
      await writeFile(file, `${token}\n`);
      await makePrivate(file);
      return publishDepsFor(settingsIn(keyDir), () => undefined)
        .readToken()
        .then(
          (read) => (read === token ? "read the token" : `read ${String(read)}`),
          (error: unknown) => (error instanceof Error ? error.message : String(error)),
        );
    };
    for (const keyDir of [path.join(checkout, "deep", "keys"), worktree]) {
      const message = await readIn(keyDir);
      expect(message, keyDir).toBe(
        "the GitHub token file github-token.txt is in a key folder inside a git work tree (a .git in it or a folder above it); keep the folder outside every repository",
      );
      expect(message).not.toContain(root);
      expect(message).not.toContain(token);
    }
    // The same token, in a folder no work tree holds, is read: the folder alone was the reason.
    expect(await readIn(path.join(root, "outside", "keys"))).toBe("read the token");
  });
});
