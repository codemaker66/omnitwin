import { constants } from "node:fs";
import { access, lstat, mkdir, readdir, readFile, realpath, rm, stat } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { replaceFile } from "../atomic-file.js";
import { deletedTests, protectedPathViolations } from "../git.js";
import { isInsideFolder, keyFileExposure, keyFolderProblem, realPathOf } from "../keys.js";
import { inlineCode } from "../sandbox/launcher.js";
import { carefulFlags, type Review } from "../sandbox/review.js";
import type { SessionRunResult } from "../sandbox/session.js";
import { describeError } from "../task.js";
import { allowListedEnv, runChild } from "./child.js";
import { REQUEUE_REASON, type JobState } from "./jobs.js";
import { addedLines, hitsIn, scrubPrivate, type Hit } from "./private-text.js";
import { GITHUB_HTTPS_REPO, type ShiftSettings } from "./settings.js";

export { findPrivateText } from "./private-text.js";

/**
 * Delivery: the only code that holds the GitHub token and the only code that
 * writes to GitHub. A run that passed the sandbox's verifier and the launcher's
 * review is rebuilt here, in the publisher's own clone, from the format-patch
 * files it returned. It is checked again on what will actually be pushed:
 *
 * - the returned diff.patch;
 * - in every pushed commit: protected paths, deleted tests, files that steer git or gitleaks, binary files, private text,
 *   and a message that would link or close an issue or mention someone on GitHub;
 * - gitleaks;
 * - master;
 * - the repository's own GPU scope rule, from the job's base and over the merge
 *   with master as CI asks it: a change that would need the hardware GPU run is
 *   held for a person, never opened.
 *
 * No hook in the clone ever runs, and no program from it either: git and gh are
 * started at the absolute paths PATH's own folders give them, never looked up in
 * the folder a child runs in (Windows looks there first), and every child is
 * told the same for its own children (publishDepsFor).
 *
 * Only then is it pushed as `credit/<job id>` and opened as a draft pull request.
 *
 * Every refusal happens before the push. The job's pull request is looked up
 * before anything is built, so a retry after a crash finds it. The rebuilt
 * commits are the same commits each time (the committer date is the author
 * date), so a retry's plain push is a no-op.
 *
 * The token is read at the moment of use and reaches git and gh only through
 * that child's own environment: never this process's environment, an
 * argument, a URL, a file, a log line or a returned reason. Every child output
 * that can reach a log or a reason is scrubbed of it first.
 */

export interface PublishDeps {
  readonly settings: ShiftSettings;
  run(cmd: string, args: readonly string[], opts: { readonly cwd: string; readonly env?: Readonly<Record<string, string>> }): Promise<{ readonly code: number; readonly stdout: string; readonly stderr: string }>;
  /** The token, read from its file at the moment of use; null when no token file is configured or it is not there yet. */
  readToken(): Promise<string | null>;
  now(): Date;
  log(line: string): void;
}

/**
 * R33: `machine` marks a refusal about this PC's set-up rather than the patch;
 * the job stays ready and a person is asked. Otherwise `retry` true leaves the
 * job ready for the next tick, and retry false is the patch's fault
 * (REQUEUE_REASON: the job is requeued once).
 */
export type PublishResult =
  | { readonly ok: true; readonly pr: { readonly number: number; readonly url: string; readonly draft: true } }
  | { readonly ok: false; readonly reason: string; readonly retry: boolean; readonly machine?: true; readonly held?: true };

type RunOutput = Awaited<ReturnType<PublishDeps["run"]>>;
type Env = Readonly<Record<string, string>>;

export const NO_TOKEN_REASON = "no GitHub token yet";
/** R33: the token file is there but cannot be read; why goes to the log. The tick asks the owner for the key on this exact reason. */
export const TOKEN_UNREADABLE_REASON = "the GitHub token file cannot be read";
/** Every git, gh and gitleaks child of delivery stops by this, well under the tick lock's ten-minute stale age. */
export const PUBLISH_CHILD_TIMEOUT_MS = 4 * 60_000;
export const DIFF_MISMATCH_REASON = "the applied branch differs from the returned diff.patch";
/**
 * R31: the file the shift's own set-up step leaves in the clone it makes.
 * Without it, delivery never runs a git command in the folder, because the
 * forced checkout and `git clean -fdx` would destroy a checkout's work.
 */
export const PUBLISHER_MARKER = ".night-shift-publisher";
/** An empty file under the work root: the publisher's git reads no one's global config. */
const PUBLISHER_GITCONFIG = "publisher.gitconfig";
/** An empty folder under the work root: the publisher's git runs no hooks. */
const PUBLISHER_HOOKS = "publisher-hooks";

const COMMITTER_NAME = "Venviewer night shift";
const COMMITTER_EMAIL = "night-shift@venviewer.invalid";
const GITHUB_HEADER_KEY = "http.https://github.com/.extraheader";
const FULL_SHA = /^[0-9a-f]{40}$/u;
const JOB_ID = /^[a-z0-9][a-z0-9-]{0,62}$/u;
const BRANCH_NAME = /^(?!-)[A-Za-z0-9._/-]+$/u;
/** R28: the only line allowed to differ, because a depth-1 clone abbreviates blob ids differently. */
const INDEX_LINE = /^index [0-9a-f]+\.\.[0-9a-f]+( [0-7]{6})?$/u;
const TOKEN_SHAPES = /gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}/gu;
const PR_URL = /(https:\/\/github\.com\/[^\s/]+\/[^\s/]+\/pull\/(\d+))/u;
const TASK_HEADING = "\n## The task\n\n";
const RUBRIC_START = "\n---\n\n# Rubric for a Venviewer night run";
const ZWJ = "‍";
const SECOND_REVIEW_MISSING =
  "**The second review is missing.** The night shift's own reviewer does not exist yet, so this pull request stays a draft until a chat reviews it.";

class Refusal extends Error {
  constructor(
    readonly reason: string,
    readonly retry: boolean,
    readonly machine = false,
    readonly held = false,
  ) {
    super(reason);
    this.name = "Refusal";
  }
}

/** The patch's fault (retry false), or a passing fault worth another try (retry true). */
function refuse(reason: string, retry: boolean): never {
  throw new Refusal(reason, retry);
}

/** R33: this PC's set-up is at fault; a person must look. */
function refuseMachine(reason: string, retry: boolean): never {
  throw new Refusal(reason, retry, true);
}

/** The patch may well be sound, but a person must open it: the job is held for one, as collect holds a sensitive job. */
function hold(reason: string): never {
  throw new Refusal(reason, false, false, true);
}

function failure(reason: string, retry: boolean, machine: boolean, held = false): PublishResult {
  if (held) return { ok: false, reason, retry: false, held: true };
  return machine ? { ok: false, reason, retry, machine: true } : { ok: false, reason, retry };
}

const isMissing = (error: unknown): boolean => error instanceof Error && "code" in error && error.code === "ENOENT";
const unique = <T>(items: readonly T[]): T[] => [...new Set(items)];

function basicAuth(token: string): string {
  return Buffer.from(`x-access-token:${token}`, "utf8").toString("base64");
}

/** The token, its basic-auth header form and anything else shaped like a GitHub token become [REDACTED]. */
function scrubToken(text: string, token: string): string {
  let out = text;
  for (const secret of [token, basicAuth(token)]) {
    if (secret !== "") out = out.split(secret).join("[REDACTED]");
  }
  return out.replace(TOKEN_SHAPES, "[REDACTED]");
}

/**
 * Text GitHub renders without a live @mention, #issue or GH-issue reference: a
 * zero-width joiner breaks each. An address's `@` follows a word character and
 * is left alone; any other `@` (after a space, `-`, `.`, `+`...) is broken.
 */
function inert(text: string): string {
  return text
    .replace(/(?<!\w)@(?=[A-Za-z0-9-])/gu, `@${ZWJ}`)
    .replace(/#(?=\d)/gu, `#${ZWJ}`)
    .replace(/\b(GH)-(?=\d)/giu, (_whole: string, prefix: string) => `${prefix}${ZWJ}-`);
}

/** A fenced block GitHub shows as text (no mention, no link), with a fence longer than any backtick run inside. */
function fenced(text: string): string {
  const longest = Math.max(0, ...[...text.matchAll(/`+/gu)].map((match) => match[0].length));
  const fence = "`".repeat(Math.max(3, longest + 1));
  return `${fence}text\n${text}\n${fence}`;
}

function normaliseDiff(text: string): string[] {
  return text
    .replace(/\r\n/gu, "\n")
    .split("\n")
    .filter((line) => !INDEX_LINE.test(line));
}

/** R28: equal after CRLF -> LF and dropping `index` lines; everything else byte for byte. */
export function sameDiff(a: string, b: string): boolean {
  const left = normaliseDiff(a);
  const right = normaliseDiff(b);
  return left.length === right.length && left.every((line, index) => line === right[index]);
}

function firstDifference(a: string, b: string): number {
  const left = normaliseDiff(a);
  const right = normaliseDiff(b);
  const index = left.findIndex((line, at) => line !== right[at]);
  return (index < 0 ? Math.min(left.length, right.length) : index) + 1;
}

/**
 * What the public pull request says of the run's cost: whether it stayed
 * within its brief's budget, and whether that is the platform's final figure.
 * Never a dollar figure, since the drafts together would publish the account's
 * spend, and never the session id; both stay on the board and in result.json.
 * This is the design's rule (its Delivery section). To put the figure back,
 * change this function's text; to put the session id back, add it in prBody as
 * one more inlineCode span, as every string from the run is. Either way, change
 * the two prBody tests in shift-publish.test.ts that pin that neither appears
 * ("says whether the run kept to its brief's budget..." and "shows every string
 * from the run as code..."), and the sentences in the README, the plan and the
 * design that say the pull request holds neither.
 */
function budgetLine(job: JobState, result: SessionRunResult): string {
  if (job.costCents === null) return "Not known: no cost was recorded for this run";
  const listed = result.listCostUsd === null ? null : Math.round(result.listCostUsd * 100);
  if (listed !== job.costCents) return "Booked at its whole budget, the cost not known: the platform's figure was not final";
  return job.costCents <= job.budgetCents ? "Within its budget, by the platform's final figure" : "Over its budget, by the platform's final figure";
}

/**
 * The pull request's description: the brief, the verifier's result, the
 * launcher's review, whether the run kept to its budget, and that the second
 * review is missing. It never holds a pot label, a dollar figure or the
 * session id. The brief is fenced. Every string from the run (the
 * verifier's head and problems, the review's flags with the file names they
 * carry) is one inline code span, fenced longer than any
 * backtick run in it (the launcher's inlineCode, as review.md does), so none
 * renders as a tag, a link, an image, a comment, a mention or an issue link.
 * So are the brief's title and source, which a scout may have copied from text
 * that is not ours. `brief` is the brief's own text when the run kept it.
 */
export function prBody(job: JobState, review: Review, result: SessionRunResult, brief?: string): string {
  const verify = result.verify;
  const lines = [
    "> [!IMPORTANT]",
    `> ${SECOND_REVIEW_MISSING}`,
    "",
    `Opened by the night shift from a cloud sandbox run: job \`${job.id}\`, source ${inlineCode(job.source)}.`,
    "",
    "## The brief",
    "",
    `**${inlineCode(job.title)}**`,
    "",
    brief === undefined || brief.trim() === "" ? "_The run did not keep the brief's text; its title and source are above._" : fenced(brief.trim()),
    "",
    "## The verifier (advisory)",
    "",
    "It ran inside the agent's own container, so its result is evidence, not proof. CI on this pull request is the acceptance authority.",
    "",
  ];
  if (verify === null) {
    lines.push("- Result: the sandbox's verifier left no readable result");
  } else {
    lines.push(`- Result: ${verify.ok ? "passed" : "FAILED"} at commit ${inlineCode(verify.head)}`);
    lines.push(verify.problems.length === 0 ? "- Problems: none" : "- Problems:", ...verify.problems.map((problem) => `  - ${inlineCode(problem)}`));
  }
  lines.push(
    "",
    "## The launcher's review",
    "",
    `- Verdict: ${review.verdict === "ready-for-review" ? "ready for review" : "rejected"}`,
    review.flags.length === 0 ? "- Look closely at: nothing flagged" : "- Look closely at:",
    ...review.flags.map((flag) => `  - ${inlineCode(flag)}`),
    "",
    "## Cost",
    "",
    `- ${budgetLine(job, result)}`,
    "",
    `Credit-Runner-Task: ${job.id}`,
  );
  return `${lines.join("\n")}\n`;
}

/**
 * Paths that name this machine, by kind, in Windows' spelling and in the
 * spellings of the shells that run on it:
 * - a drive path: `C:\`, `d:/`, and the same drive as Git Bash (`/c/...`),
 *   Cygwin (`/cygdrive/c/...`) and WSL (`/mnt/c/...`) write it. The slash
 *   before the letter must not follow a word character, a dot, a slash or a
 *   dash, so a repository path (`src/a/b.ts`, `./a/b`) or a URL's own path
 *   (`https://example.com/a/b`) is not one, nor is a route whose next segment
 *   is a parameter (`/v/:venueSlug`). Git Bash's `/v/` is never taken for the
 *   V: drive: it begins the web app's venue routes (`/v/<venue>/plan`,
 *   `/v/<venue>/editor`), which planner briefs cite; `/mnt/v/` and
 *   `/cygdrive/v/` still are. Another route of one letter between slashes is
 *   taken for a drive, which only refuses more.
 * - a UNC share: `\\host\share\`; `\\host/share` (Windows takes either slash
 *   after the host), whose host and share's first letter must be ones a
 *   host or share name can hold, so a regex's escaped backslash before its
 *   closing slash (`/[.*+?^${}()|[\]\\]/gu`) is not one; or with forward
 *   slashes `//host/share`, those two slashes following neither a word
 *   character, a colon nor a slash, so a URL's `scheme://` is not one.
 * - a home folder: `~/`, `/home/name` (not after a word character, so
 *   `src/home/x` passes), `/Users/name` or `\Users\name` (from the drive's
 *   root, with no drive letter), either slash, wherever it stands (no
 *   repository path holds that segment; a route's lower-case users segment
 *   passes), `$HOME`, and, in any letter case as Windows and PowerShell read
 *   them, `%USERPROFILE%`, `%APPDATA%`, `%LOCALAPPDATA%`, `$env:USERPROFILE`,
 *   `${env:USERPROFILE}` and the like.
 */
const MACHINE_PATHS: readonly (readonly [string, readonly RegExp[]])[] = [
  ["a drive path", [/(?<![A-Za-z0-9])[A-Za-z]:[\\/]/u, /(?<![\w./-])\/(?:(?:mnt|cygdrive)\/[A-Za-z]|(?!v\/)[A-Za-z])\/(?=[^/\s:])/u]],
  ["a UNC path", [/\\\\[^\\\s]+\\/u, /\\\\[\w.$?-]+\/[\w$.-]/u, /(?<![\w:/])\/\/[^/\s]+\/[^/\s]/u]],
  [
    "a home-folder path",
    [
      /(?<![\w.~-])~[\\/]|(?<![\w.-])\/home\/[^/\s]|[\\/]Users[\\/][^\\/\s]|\$(?:HOME\b|\{HOME\})/u,
      /%(?:USERPROFILE|HOMEPATH|HOMEDRIVE|APPDATA|LOCALAPPDATA)%|\$\{?env:(?:USERPROFILE|HOMEPATH|HOMEDRIVE|APPDATA|LOCALAPPDATA|HOME)\b/iu,
    ],
  ],
];

/** The kind of machine path `text` holds (MACHINE_PATHS), or null. */
export function machinePathIn(text: string): string | null {
  return MACHINE_PATHS.find(([, patterns]) => patterns.some((pattern) => pattern.test(text)))?.[0] ?? null;
}

/**
 * Why a brief may not be made public, or null: the kind of machine path its
 * title, source or own text (`spec`, where it is known) holds, never the path.
 * All three reach the pull request whole.
 */
export function machinePathReason(brief: { readonly title: string; readonly source?: string | undefined; readonly spec?: string | undefined }): string | null {
  const fields = [
    ["title", brief.title],
    ["source", brief.source],
    ["brief", brief.spec],
  ] as const;
  const found = fields.flatMap(([name, text]) => {
    const kind = machinePathIn(text ?? "");
    return kind === null ? [] : [`its ${name} holds ${kind}`];
  });
  return found.length === 0 ? null : `the pull request would make a path on this machine public: ${found.join(" and ")}`;
}

/** owner/name from the settings' repository URL, for gh's --repo. Only the https form on github.com is one delivery pushes to (GITHUB_HTTPS_REPO). */
function repoSlug(url: string): string {
  const match = GITHUB_HTTPS_REPO.exec(url);
  if (match === null) throw new Error("settings.repoUrl is not https://github.com/<owner>/<repo>: delivery pushes with its token over https only, never with this PC's SSH identity");
  return `${match[1] ?? ""}/${match[2] ?? ""}`;
}

/** A remote URL without credentials, for showing. */
const shownUrl = (url: string): string => url.trim().replace(/\/\/[^@/]*@/u, "//");

/** A URL with a user name, or a user name and a secret, before its host (`scheme://name[:secret]@host/...`). */
const CREDENTIAL_IN_URL = /^\s*[a-z][a-z0-9+.-]*:\/\/[^/?#\s]*@/iu;

/**
 * The http settings with which a push would send a credential beside the
 * token, when the clone's config, or this PC's system config, sets one for
 * the URL it pushes to (a bare `http.<key>` counts for every URL):
 * - `http.extraHeader` goes with every request; one set for the repository's
 *   own URL replaces the token's header, since git keeps only the most
 *   specific URL's, and so does an empty one there;
 * - `http.cookieFile`: its cookies for the host go with every request;
 * - `http.sslCert` and `http.sslKey`: a client certificate, which git offers
 *   any server that asks for one.
 * A proxy's own settings are not among them: a proxy's credential goes to
 * the proxy, and the push still authenticates to GitHub with the token alone.
 */
const CREDENTIAL_HTTP_SETTINGS = new Set(["http.extraheader", "http.cookiefile", "http.sslcert", "http.sslkey"]);

/**
 * The http settings that name the certificates a push trusts. Set in the
 * clone's own config (its local or worktree file, or a file either includes)
 * for the URL it pushes to, one would let whoever holds a certificate from an
 * authority it names stand in for GitHub and read the token. This PC's system
 * config is left alone: a Git for Windows install may name its own bundle
 * there (`http.sslCAInfo`).
 */
const TRUST_HTTP_SETTINGS = new Set(["http.sslcainfo", "http.sslcapath", "http.schannelusesslcainfo"]);

/** Two remote URLs name the same repository: credentials, a trailing slash or `.git`, and case aside. */
function sameRemote(a: string, b: string): boolean {
  const normal = (url: string): string =>
    shownUrl(url)
      .replace(/\/+$/u, "")
      .replace(/\.git$/iu, "")
      .toLowerCase();
  return normal(a) === normal(b);
}

function ghEnv(token: string): Env {
  return { GH_TOKEN: token, GH_PROMPT_DISABLED: "1", GH_NO_UPDATE_NOTIFIER: "1", GH_SPINNER_DISABLED: "1", NO_COLOR: "1" };
}

/** The last few meaningful lines of a child's output, one line, short. Scrub before calling. */
function lastLines(text: string): string {
  const lines = text
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((line) => line !== "" && !line.startsWith("hint:"));
  const joined = lines.slice(-3).join(" / ");
  if (joined === "") return "(no output)";
  return joined.length > 300 ? `...${joined.slice(-300)}` : joined;
}

/** Parsed JSON, or null for text that is not JSON (a parse error's message would quote the text). */
function jsonOrNull(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

const openRowsSchema = z.array(z.object({ headRefName: z.string(), isCrossRepository: z.boolean() }));

/** Open pull requests from `credit/` branches of this repository, except `exceptHead` (a fork's branch of that name never counts). */
async function countOpen(deps: PublishDeps, token: string, repo: string, exceptHead: string | null): Promise<number> {
  const out = await deps.run("gh", ["pr", "list", `--repo=${repo}`, "--state=open", "--json=headRefName,isCrossRepository", "--limit=200"], {
    cwd: deps.settings.workRoot,
    env: ghEnv(token),
  });
  if (out.code !== 0) throw new Error(`gh could not list the open pull requests: ${lastLines(scrubToken(out.stderr || out.stdout, token))}`);
  const rows = openRowsSchema.safeParse(jsonOrNull(out.stdout));
  if (!rows.success) throw new Error("gh's list of open pull requests could not be read");
  return rows.data.filter((row) => !row.isCrossRepository && row.headRefName.startsWith("credit/") && row.headRefName !== exceptHead).length;
}

/** Open pull requests whose head is a `credit/` branch of this repository. */
export async function openPrCount(deps: PublishDeps): Promise<number> {
  const token = await deps.readToken();
  if (token === null || token === "") throw new Error(NO_TOKEN_REASON);
  return countOpen(deps, token, repoSlug(deps.settings.repoUrl), null);
}

const viewSchema = z.object({ state: z.enum(["OPEN", "CLOSED", "MERGED"]), isDraft: z.boolean() });

export interface PullRequestView {
  readonly state: "OPEN" | "CLOSED" | "MERGED";
  readonly isDraft: boolean;
}

/**
 * What GitHub says of one pull request: `gh pr view <n> --repo <owner/name>
 * --json state,isDraft`, the token in that child's environment only. It only
 * reads: marking a draft ready arrives with the reviewer's plan.
 */
export async function viewPullRequest(deps: PublishDeps, number: number): Promise<PullRequestView> {
  const token = await deps.readToken();
  if (token === null || token === "") throw new Error(NO_TOKEN_REASON);
  const shown = `#${String(number)}`;
  const out = await deps.run("gh", ["pr", "view", String(number), "--repo", repoSlug(deps.settings.repoUrl), "--json", "state,isDraft"], {
    cwd: deps.settings.workRoot,
    env: ghEnv(token),
  });
  if (out.code !== 0) throw new Error(`gh could not read pull request ${shown}: ${lastLines(scrubToken(out.stderr || out.stdout, token))}`);
  const parsed = viewSchema.safeParse(jsonOrNull(out.stdout));
  if (!parsed.success) throw new Error(`gh's answer about pull request ${shown} could not be read`);
  return parsed.data;
}

const verifySchema = z.looseObject({
  ok: z.boolean(),
  head: z.string(),
  problems: z.array(z.string()),
  commits: z.array(z.string()).nullable(),
  flags: z.array(z.string()),
  baseTail: z.string().nullable(),
});

const resultSchema = z.object({
  sessionId: z.string().min(1),
  status: z.string(),
  stopped: z.boolean(),
  archived: z.boolean(),
  runningAfterFinish: z.boolean(),
  stopInterrupted: z.boolean(),
  stopReason: z.string().nullable(),
  timedOut: z.boolean(),
  listCostUsd: z.number().nullable(),
  activeSeconds: z.number().nullable(),
  requests: z.number(),
  inputTokens: z.number(),
  outputTokens: z.number(),
  cacheReadTokens: z.number(),
  cacheCreationTokens: z.number(),
  verify: verifySchema.nullable(),
  verifyRuns: z.number(),
  outcome: z.object({ result: z.string(), explanation: z.string(), iteration: z.number() }).nullable(),
  errors: z.array(z.string()),
  deniedAsks: z.number(),
  outputs: z.array(z.string()),
  outputNames: z.record(z.string(), z.string()),
  refusedOutputs: z.array(z.string()),
  leftOutputs: z.array(z.string()),
});

const reviewSchema = z.object({
  verdict: z.enum(["ready-for-review", "rejected"]),
  reasons: z.array(z.string()),
  flags: z.array(z.string()),
  changed: z.array(z.string()),
  patches: z.array(z.string()),
  diffFile: z.string().nullable(),
  // Absent from a result.json written before the flag existed.
  repositoryUnreachable: z.boolean().default(false),
});

/** R12: what collectStep wrote to <runDir>/result.json. */
const collectedSchema = z.object({
  result: resultSchema,
  review: reviewSchema,
  costCents: z.number().int().nonnegative(),
  costKnown: z.boolean(),
});

interface Evidence {
  readonly result: SessionRunResult;
  readonly review: Review;
  readonly patches: readonly string[];
  readonly diffFile: string;
  readonly brief: string | undefined;
}

/** The publisher's git children: `local` reads no system or global config; `network` keeps the system's (its TLS settings) but no global. */
interface GitEnvs {
  readonly globalFile: string;
  readonly local: Env;
  readonly network: Env;
}

function gitEnvs(globalFile: string): GitEnvs {
  // No prompt, and no credential helper, so nothing but the token can authenticate a push. An empty credential.helper
  // here is the command's own setting, read after every config file, and it clears every helper they name, for any
  // URL: git applies credential settings in order, for every URL that matches. What could still add a credential (an
  // http setting, a password program), or let someone on the network path read the token (certificate checks turned
  // off, or certificates the clone's own config trusts), or change what the push reads after delivery has asked (a file
  // the clone's own config includes), is refused before any git network call and again immediately before the push
  // (refusePushSettings).
  const base = {
    GIT_TERMINAL_PROMPT: "0",
    GCM_INTERACTIVE: "never",
    GIT_CONFIG_GLOBAL: globalFile,
    GIT_CONFIG_COUNT: "1",
    GIT_CONFIG_KEY_0: "credential.helper",
    GIT_CONFIG_VALUE_0: "",
  };
  return { globalFile, local: { ...base, GIT_CONFIG_NOSYSTEM: "1" }, network: base };
}

interface Publishing {
  readonly job: JobState;
  readonly deps: PublishDeps;
  readonly token: string;
  readonly repo: string;
  readonly branch: string;
  readonly runDir: string;
  readonly envs: GitEnvs;
  /** An empty folder under the work root, given to every git call as core.hooksPath. */
  readonly hooksDir: string;
}

/** Text fit for a log line or a reason: no token, no private name, no private address. */
function safe(ctx: Publishing, text: string): string {
  return scrubPrivate(scrubToken(text, ctx.token), ctx.deps.settings.privateNames);
}

function say(ctx: Publishing, line: string): void {
  ctx.deps.log(safe(ctx, `job ${ctx.job.id}: ${line}`));
}

function outputOf(ctx: Publishing, out: RunOutput): string {
  return lastLines(safe(ctx, out.stderr.trim() === "" ? out.stdout : out.stderr));
}

/**
 * Every git call in the clone:
 * - no line-ending conversion (R29);
 * - the night shift as committer (R29), which `git am` records and `git am --abort` needs now that no global config supplies an identity;
 * - an empty hooks folder, so no hook in the clone runs: checkout, am and push hooks would otherwise run as code, and a pre-push hook would inherit the push's environment and the token's header in it.
 */
function git(ctx: Publishing, args: readonly string[], env: Env = ctx.envs.local): Promise<RunOutput> {
  return ctx.deps.run(
    "git",
    [
      "-c",
      "core.autocrlf=false",
      "-c",
      `core.hooksPath=${ctx.hooksDir.split(path.sep).join("/")}`,
      "-c",
      `user.name=${COMMITTER_NAME}`,
      "-c",
      `user.email=${COMMITTER_EMAIL}`,
      ...args,
    ],
    { cwd: ctx.repo, env },
  );
}

interface MustOptions {
  readonly env?: Env;
  readonly machine?: boolean;
}

/** A git call that must succeed; otherwise a refusal naming `what` and git's own words. */
async function gitMust(ctx: Publishing, args: readonly string[], what: string, retry: boolean, options: MustOptions = {}): Promise<string> {
  const out = await git(ctx, args, options.env);
  if (out.code !== 0) {
    const reason = `${what}: ${outputOf(ctx, out)}`;
    if (options.machine === true) refuseMachine(reason, retry);
    refuse(reason, retry);
  }
  return out.stdout;
}

/** gh, from the work root: never inside the clone, whose working tree holds the agent's files, so gh's own git calls never run there. */
function gh(ctx: Publishing, args: readonly string[]): Promise<RunOutput> {
  return ctx.deps.run("gh", args, { cwd: ctx.deps.settings.workRoot, env: ghEnv(ctx.token) });
}

/** `target` lies strictly inside `folder` (both already resolved the same way). */
function within(folder: string, target: string): boolean {
  const relative = path.relative(folder, target);
  return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);
}

async function exists(target: string): Promise<boolean> {
  try {
    await stat(target);
    return true;
  } catch (error) {
    if (isMissing(error)) return false;
    throw error;
  }
}

const caseFold = (target: string): string => (process.platform === "win32" ? target.toLowerCase() : target);

/** The real path (fs/promises' realpath has native semantics), case-folded on Windows; throws when the path does not exist. */
async function canonicalStrict(target: string): Promise<string> {
  return caseFold(await realpath(target));
}

/** As canonicalStrict, but a path that cannot be resolved is compared as written. */
async function canonical(target: string): Promise<string> {
  try {
    return await canonicalStrict(target);
  } catch {
    return caseFold(path.resolve(target));
  }
}

/**
 * R31 and the review's junction case, before any git or gh call (filesystem
 * only): the clone lies inside the work root, carries the set-up step's
 * marker, and has a real .git folder of its own (not a worktree's .git file,
 * not a link or junction), whose real path is inside the clone.
 */
async function guardClone(settings: ShiftSettings): Promise<void> {
  const repo = settings.publisherRepo;
  let root: string;
  let real: string;
  try {
    root = await canonicalStrict(settings.workRoot);
    real = await canonicalStrict(repo);
  } catch (error) {
    refuseMachine(`the publisher's clone ${repo} or the work root cannot be resolved (${describeError(error)}); delivery runs no git command there`, false);
  }
  if (!within(root, real)) refuseMachine(`the publisher's clone ${repo} is not inside the work root ${settings.workRoot}; delivery runs no git command there`, false);
  if (!(await exists(path.join(repo, PUBLISHER_MARKER)))) {
    refuseMachine(`${repo} has no ${PUBLISHER_MARKER} file, so it is not a clone the shift made; delivery runs no git command there`, false);
  }
  const dotGit = path.join(repo, ".git");
  let ownFolder = false;
  try {
    const info = await lstat(dotGit);
    ownFolder = info.isDirectory() && !info.isSymbolicLink() && within(real, await canonicalStrict(dotGit));
  } catch {
    ownFolder = false;
  }
  if (!ownFolder) refuseMachine(`${repo} has no .git folder of its own (a worktree's .git file, a link or a junction); delivery runs no git command there`, false);
}

/** The empty hooks folder under the work root. A file in it would run as a hook near the token, so it is this PC's fault, never deleted here. */
async function ensureEmptyDir(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true });
  const entries = await readdir(dir);
  if (entries.length > 0) refuseMachine(`${dir} must stay empty: git runs anything in it as a hook, next to the token`, false);
}

/** The publisher's empty global config file, (re)made empty under the work root. */
async function ensureEmptyFile(file: string): Promise<void> {
  let text: string | null = null;
  try {
    text = await readFile(file, "utf8");
  } catch (error) {
    if (!isMissing(error)) throw error;
  }
  if (text !== "") await replaceFile(file, "");
}

/** The brief's own text from the run's kickoff.md (startSession writes it; the task section ends where the rubric starts). */
async function briefOf(runDir: string): Promise<string | undefined> {
  let text: string;
  try {
    text = await readFile(path.join(runDir, "kickoff.md"), "utf8");
  } catch (error) {
    if (isMissing(error)) return undefined;
    throw error;
  }
  const start = text.indexOf(TASK_HEADING);
  const end = text.lastIndexOf(RUBRIC_START);
  if (start < 0 || end < start) return undefined;
  return text.slice(start + TASK_HEADING.length, end).trim();
}

/** R30 and R12: the job's base, and the collected record's review, patches and diff, as absolute paths. No network. */
async function readEvidence(job: JobState, record: { readonly runDir: string; readonly baseSha: string }): Promise<{ readonly base: string; readonly evidence: Evidence }> {
  if (!JOB_ID.test(job.id)) refuse(`the job id ${job.id} cannot name a branch`, false);
  if (job.baseSha === null) refuse("the job has no base commit, so its patches cannot be rebuilt", false);
  if (!FULL_SHA.test(record.baseSha)) refuse("the run's record has no full base commit", false);
  if (record.baseSha !== job.baseSha) refuse(`the run's base ${record.baseSha} is not the job's base ${job.baseSha}`, false);

  const runDir = path.resolve(record.runDir);
  let collected: z.infer<typeof collectedSchema>;
  try {
    collected = collectedSchema.parse(JSON.parse(await readFile(path.join(runDir, "result.json"), "utf8")));
  } catch (error) {
    refuse(`result.json in the run folder cannot be read: ${describeError(error)}`, false);
  }
  const { result, review } = collected;
  if (review.verdict !== "ready-for-review") refuse(`the launcher's review rejected this run: ${review.reasons.join("; ")}`, false);
  if (review.patches.length === 0) refuse("the run returned no format-patch files", false);
  if (review.diffFile === null) refuse("the run returned no diff.patch", false);
  // Resolved here, once: the check below and git am (which runs in the clone) see the same files.
  const diffFile = path.resolve(review.diffFile);
  const patches = review.patches.map((file) => path.resolve(file));
  if (![...patches, diffFile].every((file) => within(runDir, file))) refuse("a returned patch lies outside the run folder", false);
  patches.sort((a, b) => {
    const left = path.basename(a);
    const right = path.basename(b);
    return left < right ? -1 : left > right ? 1 : 0;
  });
  return { base: record.baseSha, evidence: { result, review, patches, diffFile, brief: await briefOf(runDir) } };
}

const headRowsSchema = z.array(z.object({ number: z.number().int().positive(), url: z.string().min(1), state: z.string(), isDraft: z.boolean(), isCrossRepository: z.boolean() }));
type HeadRow = z.infer<typeof headRowsSchema>[number];

/**
 * The job's own pull request, looked up before anything is built or pushed: an
 * open one is the answer (a crash after the create, or a create gh reported as
 * failed); a merged or closed one stops the job.
 */
async function ownPullRequest(ctx: Publishing, repo: string): Promise<HeadRow | null> {
  const listed = await gh(ctx, ["pr", "list", `--repo=${repo}`, `--head=${ctx.branch}`, "--state=all", "--json=number,url,state,isDraft,isCrossRepository"]);
  if (listed.code !== 0) refuse(`gh could not look for a pull request from ${ctx.branch}: ${outputOf(ctx, listed)}`, true);
  const parsed = headRowsSchema.safeParse(jsonOrNull(listed.stdout));
  if (!parsed.success) refuse(`gh's list of pull requests from ${ctx.branch} could not be read`, true);
  const ours = parsed.data.filter((row) => !row.isCrossRepository);
  const open = ours.find((row) => row.state === "OPEN");
  if (open !== undefined) return open;
  const done = ours[0];
  if (done !== undefined) refuse(`pull request #${String(done.number)} from ${ctx.branch} is already ${done.state.toLowerCase()}`, false);
  return null;
}

/**
 * Refuses, as this PC's set-up, a clone whose git config would make a push send
 * a credential beside the token, or let someone on the network path read it
 * (refusePushSettings asks before any git network call and again immediately
 * before the push). For the URL it pushes to, and for settings.repoUrl as
 * written (git matches a URL's path by whole segments and letter case), each
 * as the push reads them, system config and the files it includes included:
 * - one of CREDENTIAL_HTTP_SETTINGS, with any value, an empty one too;
 * - `http.sslVerify` false, as git reads a boolean: certificate checks off;
 * - one of TRUST_HTTP_SETTINGS, with any value, when the value the push would
 *   use comes from the clone's own config and not this PC's system config.
 * Also a password program (`core.askPass`), which git runs for a user name and
 * password when the server refuses the token, prompts or no prompts. Names the
 * setting, never its value.
 */
async function refuseOtherCredentials(ctx: Publishing, urls: readonly string[]): Promise<void> {
  for (const url of new Set(urls)) {
    // Every http setting that applies to the URL, with the value the push would use and the scope that value comes
    // from, as `scope\0key\nvalue\0` entries; exit 1 when none does.
    const listed = await git(ctx, ["config", "-z", "--show-scope", "--get-urlmatch", "http", url], ctx.envs.network);
    if (listed.code !== 0 && listed.code !== 1) refuseMachine(`git could not read the clone's http settings for its push URL (exit ${String(listed.code)})`, false);
    const fields = listed.stdout.split("\0");
    // The last entry ends in a NUL, which leaves one empty field; every scope comes with its entry.
    if (fields.pop() !== "" || fields.length % 2 !== 0) refuseMachine("git's list of the clone's http settings for its push URL could not be read", false);
    const settings = Array.from({ length: fields.length / 2 }, (_, index) => ({
      scope: fields[2 * index] ?? "",
      key: ((fields[2 * index + 1] ?? "").split("\n")[0] ?? "").trim().toLowerCase(),
    }));
    const found = new Set(settings.filter(({ key }) => CREDENTIAL_HTTP_SETTINGS.has(key)).map(({ key }) => key));
    if (found.size > 0) {
      refuseMachine(`the clone's git config, or this PC's, sets ${[...found].join(" and ")} for the URL it pushes to: a push would send it beside the token, so remove it there`, false);
    }
    // Every scope the push reads besides the system's is the clone's own or delivery's (an empty global file and its own
    // command-line settings, which name no certificates), so any but the system's is refused.
    const trusted = new Set(settings.filter(({ scope, key }) => TRUST_HTTP_SETTINGS.has(key) && scope !== "system").map(({ key }) => key));
    if (trusted.size > 0) {
      refuseMachine(`the clone's own git config sets ${[...trusted].join(" and ")} for the URL it pushes to: a push would trust the certificates it names, and whoever holds one could read the token, so remove it there`, false);
    }
    // git's own reading of the boolean the push will use: `true` or `false`; exit 1 when it is not set, and an exit
    // above 1 for a value git cannot read (its message quotes the value, so it is never shown).
    const verify = await git(ctx, ["config", "--type=bool", "--get-urlmatch", "http.sslverify", url], ctx.envs.network);
    if (verify.code === 0 && verify.stdout.trim() !== "true") {
      refuseMachine("the clone's git config, or this PC's, turns certificate checks off (http.sslVerify) for the URL it pushes to: anyone on the network path could read the token, so remove it there", false);
    }
    if (verify.code !== 0 && verify.code !== 1) refuseMachine(`git could not read the clone's http.sslVerify setting (exit ${String(verify.code)})`, false);
  }
  const askPass = await git(ctx, ["config", "--get", "core.askpass"], ctx.envs.network);
  if (askPass.code === 0) {
    refuseMachine("the clone's git config, or this PC's, names a password program (core.askPass), which git would run for a user name and password if GitHub refused the token: remove it there", false);
  }
  if (askPass.code !== 1) refuseMachine(`git could not read the clone's core.askPass setting (exit ${String(askPass.code)})`, false);
}

/**
 * The keys with which a config file reads another, as git names them (section
 * and variable lower-cased): `include.path`, and `includeIf.<condition>.path`,
 * whose condition can name a folder on this machine. A regular expression for
 * git, with brackets so no backslash needs quoting.
 */
const INCLUDE_KEYS = "^include(if[.].*)?[.]path$";

/**
 * Refuses, as this PC's set-up, a clone whose own config (its local or
 * worktree file) includes another file, with any value: what an included file
 * holds can change after delivery has asked. An `includeIf "onbranch:..."`
 * comes true once the clone is on credit/<id>, and a file an include names in
 * the working tree can be added by a returned patch, which no gate reads as
 * config. The shift's clone, made by `git clone`, needs none. An include in
 * this PC's system config is left alone. Names the kind of key, never its
 * value or its condition.
 */
async function refuseIncludes(ctx: Publishing): Promise<void> {
  // Every include key in the files the push reads, with the scope of the file that holds it (a key in an included file
  // takes the scope of the file that includes it), as `scope\0key\0` entries and never a value; exit 1 when there is
  // none. The key is listed whether or not its file exists and whether or not its condition holds now.
  const listed = await git(ctx, ["config", "-z", "--show-scope", "--name-only", "--get-regexp", INCLUDE_KEYS], ctx.envs.network);
  if (listed.code !== 0 && listed.code !== 1) refuseMachine(`git could not read which files the clone's config includes (exit ${String(listed.code)})`, false);
  const fields = listed.stdout.split("\0");
  // As for the http settings: the last entry ends in a NUL, and every scope comes with its key.
  if (fields.pop() !== "" || fields.length % 2 !== 0) refuseMachine("git's list of the files the clone's config includes could not be read", false);
  const kinds = new Set<string>();
  for (let index = 0; index < fields.length; index += 2) {
    // Every scope besides the system's is the clone's own or delivery's, which includes nothing (as for the certificates).
    if (fields[index] !== "system") kinds.add((fields[index + 1] ?? "").startsWith("includeif.") ? "includeIf.<condition>.path" : "include.path");
  }
  if (kinds.size > 0) {
    refuseMachine(
      `the clone's own git config includes another file (${[...kinds].join(" and ")}): what a push reads from it can change after delivery has asked, with the branch the clone is on or a file a patch adds, so remove it there`,
      false,
    );
  }
}

/**
 * Everything the push will read that could send it elsewhere or with more than
 * the token, asked under the push's own config (system included): the clone's
 * one push URL, which must be settings.repoUrl with no credential in it; no
 * file included by the clone's own config (refuseIncludes); and
 * refuseOtherCredentials, for that URL and settings.repoUrl. Asked in
 * prepareClone, before any git network call, and again immediately before the
 * push, after every gate, with the clone on credit/<id> and its working tree
 * as the patches left it, so a setting that appears in between is refused
 * before anything is sent.
 */
async function refusePushSettings(ctx: Publishing): Promise<void> {
  const { repoUrl } = ctx.deps.settings;
  // Every push URL, not the first.
  const pushUrls = (await gitMust(ctx, ["remote", "get-url", "--push", "--all", "origin"], "the clone has no origin to push to", false, { env: ctx.envs.network, machine: true }))
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((line) => line !== "");
  if (pushUrls.length !== 1) refuseMachine(`the clone pushes to ${String(pushUrls.length)} push URLs; it must push to settings.repoUrl alone`, false);
  const pushUrl = pushUrls[0] ?? "";
  // A credential in the URL would go with the push beside the token: the token must be the only one a push sends.
  if (CREDENTIAL_IN_URL.test(pushUrl)) {
    refuseMachine("the clone's push URL carries a credential (a user name or a secret before its host): delivery pushes with its token alone, so make the push URL settings.repoUrl itself", false);
  }
  if (!sameRemote(pushUrl, repoUrl)) refuseMachine(`the clone pushes to ${shownUrl(pushUrl)}, not to settings.repoUrl ${shownUrl(repoUrl)}`, false);
  await refuseIncludes(ctx);
  await refuseOtherCredentials(ctx, [pushUrl, repoUrl]);
}

/**
 * R29: the publisher's own clone, clean, on a fresh `credit/<id>` at the base.
 * Refuses a folder that is not a repository of its own, that pushes anywhere
 * but settings.repoUrl, whose own config includes another file, or whose push
 * URL or git config carries a credential, which the push would send beside the
 * token, or turns off or replaces its certificate checks (refusePushSettings,
 * asked before the fetch). A clone made with git's Windows default
 * (core.autocrlf=true) holds converted copies of its files; it is set to false
 * and its working tree rewritten once, so the files are the repository's
 * bytes.
 */
async function prepareClone(ctx: Publishing, base: string): Promise<void> {
  const { baseBranch } = ctx.deps.settings;
  if (!BRANCH_NAME.test(baseBranch)) refuseMachine(`settings.baseBranch ${baseBranch} is not a branch name`, false);
  const where = await gitMust(ctx, ["rev-parse", "--show-toplevel", "--absolute-git-dir", "--git-common-dir"], `${ctx.repo} is not a git repository`, false, { machine: true });
  const [top = "", gitDir = "", common = ""] = where.split(/\r?\n/u).map((line) => line.trim());
  const own = (await canonical(top)) === (await canonical(ctx.repo)) && (await canonical(gitDir)) === (await canonical(path.resolve(ctx.repo, common)));
  if (!own) refuseMachine(`${ctx.repo} is not a clone of its own (it is inside, or a worktree of, another checkout)`, false);
  await refusePushSettings(ctx);

  if (await exists(path.join(gitDir, "rebase-apply"))) {
    await gitMust(ctx, ["am", "--abort"], "a half-done git am in the clone could not be aborted", true);
    say(ctx, "aborted a half-done git am in the publisher's clone");
  }
  const autocrlf = await git(ctx, ["config", "--local", "--get", "core.autocrlf"]);
  if (autocrlf.stdout.trim() !== "false") {
    await gitMust(ctx, ["config", "--local", "core.autocrlf", "false"], "could not set core.autocrlf in the clone", true);
    // Forget the stat cache, so the checkout below writes every file again as the repository holds it.
    await gitMust(ctx, ["read-tree", "--empty"], "could not reset the clone's index", true);
    say(ctx, "set the publisher's clone to core.autocrlf=false; its working tree is rewritten once, as the repository holds it");
  }
  await gitMust(ctx, ["fetch", "--quiet", "--no-tags", "origin", `+refs/heads/${baseBranch}:refs/remotes/origin/${baseBranch}`], `could not fetch ${baseBranch} from origin`, true, {
    env: ctx.envs.network,
  });
  if ((await git(ctx, ["cat-file", "-e", `${base}^{commit}`])).code !== 0) refuse(`the job's base ${base} is not in the publisher's clone after a fetch of ${baseBranch}`, false);
  await resetClone(ctx, base);
}

async function resetClone(ctx: Publishing, base: string): Promise<void> {
  await gitMust(ctx, ["checkout", "--quiet", "--force", "-B", ctx.branch, base], `could not check out ${ctx.branch} at the base`, true);
  // -x ignores the standard ignore rules but still honours -e, so the marker survives.
  await gitMust(ctx, ["clean", "--quiet", "-f", "-d", "-x", "-e", `/${PUBLISHER_MARKER}`], "could not clean the clone", true);
}

/**
 * The returned commits, applied in file-name order with the night shift as
 * committer (git() passes it). `--keep-cr` keeps the carriage returns of files
 * stored with CRLF; `--committer-date-is-author-date` makes a rebuild produce
 * the same commits; `--no-gpg-sign` keeps any signing setting from changing
 * them or prompting.
 */
async function applyPatches(ctx: Publishing, base: string, patches: readonly string[]): Promise<void> {
  const am = await git(ctx, [
    "am",
    "--quiet",
    "--keep-cr",
    "--no-3way",
    "--no-scissors",
    "--no-message-id",
    "--no-gpg-sign",
    "--whitespace=nowarn",
    "--committer-date-is-author-date",
    "--",
    ...patches,
  ]);
  if (am.code === 0) return;
  const why = outputOf(ctx, am);
  await git(ctx, ["am", "--abort"]);
  try {
    await resetClone(ctx, base);
  } catch (error) {
    say(ctx, `the clone could not be reset after the failed git am; the next try resets it: ${error instanceof Refusal ? error.reason : describeError(error)}`);
  }
  refuse(`the returned patches do not apply to the base: ${why}`, false);
}

/** Diff options spelt out, so no config on this machine can change the text. */
const DIFF_OPTIONS = ["--no-color", "--no-ext-diff", "--no-textconv", "--no-relative", "--src-prefix=a/", "--dst-prefix=b/"] as const;

/**
 * R28/R13: the branch as rebuilt here must be the diff the verifier passed.
 * Written to a file and compared as bytes.
 */
async function checkDiff(ctx: Publishing, base: string, diffFile: string): Promise<void> {
  const appliedFile = path.join(ctx.runDir, "applied.diff");
  await gitMust(
    ctx,
    [
      "-c",
      "core.quotePath=true",
      "diff",
      ...DIFF_OPTIONS,
      "--find-renames",
      "--diff-algorithm=myers",
      "--indent-heuristic",
      "--unified=3",
      "--inter-hunk-context=0",
      `--output=${appliedFile}`,
      base,
      "HEAD",
    ],
    "git diff of the rebuilt branch failed",
    true,
  );
  const applied = (await readFile(appliedFile)).toString("latin1");
  const verified = (await readFile(diffFile)).toString("latin1");
  if (!sameDiff(applied, verified)) refuse(`${DIFF_MISMATCH_REASON} (first difference at line ${String(firstDifference(applied, verified))})`, false);
}

interface Touched {
  readonly status: string;
  readonly file: string;
}

/** What `to` changes against `from`, as git sees it here (renames as a delete and an add). */
async function touchedBetween(ctx: Publishing, from: string, to: string): Promise<Touched[]> {
  const fields = (await gitMust(ctx, ["diff", "--name-status", "--no-renames", "-z", from, to], "could not list the changed files", true)).split("\0").filter((field) => field !== "");
  const touched: Touched[] = [];
  for (let index = 0; index + 1 < fields.length; index += 2) touched.push({ status: fields[index] ?? "", file: fields[index + 1] ?? "" });
  return touched;
}

const deletedFiles = (touched: readonly Touched[]): string[] => touched.filter(({ status }) => status.startsWith("D")).map(({ file }) => file);

interface Commit {
  readonly sha: string;
  /** For reasons: enough to find it, and only ours (the rebuilt commit, not the sandbox's). */
  readonly short: string;
}

/** The commits the push publishes, oldest first. git am made each patch its own commit, and every one of them is pushed. */
async function newCommits(ctx: Publishing, base: string): Promise<Commit[]> {
  const shas = (await gitMust(ctx, ["rev-list", "--reverse", `${base}..HEAD`], "could not list the new commits", true))
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((line) => line !== "");
  if (shas.length === 0 || !shas.every((sha) => FULL_SHA.test(sha))) refuse("the rebuilt branch has no new commits that can be read", true);
  return shas.map((sha) => ({ sha, short: sha.slice(0, 10) }));
}

/**
 * The review's own rules, run again on what one pushed commit changes rather
 * than on the file list the sandbox reported: files that steer git or
 * gitleaks (they could hide content from every other check), protected paths,
 * deleted tests.
 */
function checkTouched(touched: readonly Touched[], commit: Commit): void {
  const files = touched.map(({ file }) => file);
  const steering = files.filter((file) => {
    const name = path.posix.basename(file).toLowerCase();
    return name.startsWith(".gitleaks") || name === ".gitattributes";
  });
  if (steering.length > 0) refuse(`the change touches files that steer how git or gitleaks read it (${unique(steering).join(", ")}) (commit ${commit.short})`, false);
  const guarded = protectedPathViolations(files);
  if (guarded.length > 0) refuse(`protected path changed: ${guarded.join(", ")} (commit ${commit.short})`, false);
  const deleted = deletedTests(deletedFiles(touched));
  if (deleted.length > 0) refuse(`test deleted: ${deleted.join(", ")} (commit ${commit.short})`, false);
}

/** A file git calls binary is read by no gate (gitleaks, the private-text scan, the review's shapes), so no commit may add or change one. */
async function refuseBinaries(ctx: Publishing, commit: Commit, touched: readonly Touched[]): Promise<void> {
  const deleted = new Set(deletedFiles(touched));
  const records = (await gitMust(ctx, ["diff", "--numstat", "--no-renames", "-z", `${commit.sha}^`, commit.sha], "could not count the changed lines", true))
    .split("\0")
    .filter((record) => record !== "");
  const binary: string[] = [];
  for (const record of records) {
    const [added, removed, ...rest] = record.split("\t");
    const file = rest.join("\t");
    if (added === "-" && removed === "-" && !deleted.has(file)) binary.push(file);
  }
  if (binary.length > 0) refuse(`the change adds or changes binary files, which no gate can read: ${binary.join(", ")} (commit ${commit.short})`, false);
}

const findingsSchema = z.array(z.object({ File: z.string(), RuleID: z.string() }));

/**
 * gitleaks over the new commits only, with inline `gitleaks:allow` comments
 * ignored. What it found is never repeated: only how many, in which files,
 * under which rules. A gitleaks that cannot start, or leaves no readable
 * report, is this PC's fault.
 */
async function scanForSecrets(ctx: Publishing, base: string): Promise<void> {
  const { gitleaksPath } = ctx.deps.settings;
  let out: RunOutput;
  try {
    out = await ctx.deps.run(
      gitleaksPath,
      [
        "git",
        "--no-banner",
        "--no-color",
        "--log-level=error",
        "--redact=100",
        "--ignore-gitleaks-allow",
        "--report-format=json",
        "--report-path=-",
        "--exit-code=1",
        `--log-opts=${base}..HEAD`,
        ctx.repo,
      ],
      { cwd: ctx.repo, env: ctx.envs.local },
    );
  } catch (error) {
    refuseMachine(`gitleaks could not start from settings.gitleaksPath ${gitleaksPath}: ${describeError(error)}`, true);
  }
  if (out.code === 0) return;
  const report = findingsSchema.safeParse(jsonOrNull(out.stdout));
  if (!report.success || report.data.length === 0) refuseMachine(`gitleaks exited with code ${String(out.code)} and left no report that could be read`, true);
  const findings = report.data;
  const files = unique(findings.map((finding) => finding.File));
  const rules = unique(findings.map((finding) => finding.RuleID));
  refuse(`gitleaks found ${String(findings.length)} possible secret(s) in ${files.join(", ")} (rules: ${rules.join(", ")})`, false);
}

const KIND_TEXT: Readonly<Record<Hit["kind"], string>> = {
  address: "an email address outside example.com and .invalid",
  name: "a name from the private list",
};

interface Found {
  readonly kind: Hit["kind"];
  readonly where: string;
}

/**
 * Private text one pushed commit would make public: the lines it adds (read
 * with `--text`, so no attribute or binary guess can hide one), the names of
 * the files it adds or changes, and its message and author.
 */
async function privateTextIn(ctx: Publishing, commit: Commit, touched: readonly Touched[]): Promise<Found[]> {
  const names = ctx.deps.settings.privateNames;
  const at = `commit ${commit.short}`;
  const diff = await gitMust(ctx, ["-c", "core.quotePath=true", "diff", "--text", ...DIFF_OPTIONS, "--unified=0", `${commit.sha}^`, commit.sha], "git diff --text of a rebuilt commit failed", true);
  const found: Found[] = [];
  for (const { file, text } of addedLines(diff)) found.push(...hitsIn(text, names).map((hit) => ({ kind: hit.kind, where: `${file} (${at})` })));
  for (const { status, file } of touched) {
    if (!status.startsWith("D")) found.push(...hitsIn(file, names).map((hit) => ({ kind: hit.kind, where: `a file name (${at})` })));
  }
  const message = await gitMust(ctx, ["show", "--no-patch", "--format=%an <%ae>%n%B", commit.sha], "could not read a new commit's message", true);
  found.push(...hitsIn(message, names).map((hit) => ({ kind: hit.kind, where: `a commit message (${at})` })));
  return found;
}

/** The reason says what kind was found and where (file and commit), never the text itself. */
function refusePrivate(found: readonly Found[]): void {
  if (found.length === 0) return;
  const parts = (["name", "address"] as const).flatMap((kind) => {
    const wheres = unique(found.filter((hit) => hit.kind === kind).map((hit) => hit.where));
    if (wheres.length === 0) return [];
    const more = wheres.length > 5 ? ` and ${String(wheres.length - 5)} more` : "";
    return [`${KIND_TEXT[kind]} (in ${wheres.slice(0, 5).join(", ")}${more})`];
  });
  refuse(`the change would make private text public: ${parts.join("; ")}`, false);
}

/**
 * What a pushed commit's message must not hold, by the rule each breaks: on
 * push GitHub links an issue a message names (and adds a "referenced" event
 * to it), a closing keyword closes the issue once the commit reaches master,
 * and an @mention names a person or team. An issue's or pull request's full
 * URL is a reference as `#N` is (GitHub's autolinked references), with or
 * without a closing keyword before it, and with or without its scheme: GitHub
 * links a `www.github.com/...` address as it does a full URL, and the bare
 * `github.com/...` is refused as well. The host must not follow a word
 * character, a dot or a dash, so `api.github.com` and the like pass. The
 * patterns are inert()'s: an `@` after a word character (an address) is left
 * alone. So is this repository's
 * own package scope followed by a slash and a package name (`@omnitwin/web`),
 * which agents write in their messages as a matter of course; the scope alone,
 * any other spelling of it and every other scope are still mentions.
 */
const ISSUE_URL = String.raw`(?<![\w.-])(?:https?://)?(?:www\.)?github\.com/[^/\s]+/[^/\s]+/(?:issues|pull)/\d`;
const GITHUB_LINK_RULES: readonly (readonly [string, RegExp])[] = [
  ["a closing keyword with an issue reference", new RegExp(String.raw`\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\b:?[ \t]*(?:(?:[\w.-]+/[\w.-]+)?#\d|${ISSUE_URL})`, "iu")],
  ["an issue reference", /#\d|\bGH-\d/iu],
  ["an issue or pull request URL", new RegExp(ISSUE_URL, "iu")],
  ["an @mention", /(?<!\w)@(?!omnitwin\/[a-z0-9])[A-Za-z0-9-]/u],
];

/** The rules a commit message breaks, in GITHUB_LINK_RULES's order; empty when it acts on nothing on GitHub. */
export function gitHubLinksIn(message: string): string[] {
  return GITHUB_LINK_RULES.filter(([, pattern]) => pattern.test(message)).map(([rule]) => rule);
}

interface Link {
  readonly rule: string;
  readonly commit: Commit;
}

/** The reason names each rule and the commits that break it (ours, short), never the message's text. */
function refuseLinks(links: readonly Link[]): void {
  if (links.length === 0) return;
  const parts = GITHUB_LINK_RULES.flatMap(([rule]) => {
    const commits = unique(links.filter((link) => link.rule === rule).map((link) => `commit ${link.commit.short}`));
    return commits.length === 0 ? [] : [`${rule} (${commits.join(", ")})`];
  });
  refuse(`commit messages would act on GitHub when pushed: ${parts.join("; ")}`, false);
}

/**
 * Every gate that reads content, run over each pushed commit on its own. The
 * plain push publishes every commit, so a blob, a line or a file name added in
 * one commit and removed in the next is published even though the net diff
 * never shows it. Each commit's message goes to GitHub as it is written, so a
 * message that would link or close an issue or mention someone is refused too.
 */
async function checkEveryCommit(ctx: Publishing, base: string): Promise<void> {
  const found: Found[] = [];
  const links: Link[] = [];
  for (const commit of await newCommits(ctx, base)) {
    const touched = await touchedBetween(ctx, `${commit.sha}^`, commit.sha);
    checkTouched(touched, commit);
    await refuseBinaries(ctx, commit, touched);
    found.push(...(await privateTextIn(ctx, commit, touched)));
    const message = await gitMust(ctx, ["show", "--no-patch", "--format=%B", commit.sha], "could not read a new commit's message", true);
    links.push(...gitHubLinksIn(message).map((rule) => ({ rule, commit })));
  }
  refusePrivate(found);
  refuseLinks(links);
}

/** The repository's own rule for which changes the hardware GPU run must check, run as the job's base and master hold it. */
export const GPU_SCOPE_RULE = ".github/gpu/gpu-scope.mjs";

const gpuDecisionSchema = z.object({
  required: z.boolean(),
  reasons: z.array(z.object({ path: z.string().nullable(), rule: z.string() })),
});

function cannotAskGpuRule(why: string): never {
  hold(`whether the change needs the hardware GPU run is not known: the repository's GPU scope rule ${why}`);
}

/**
 * The repository's GPU scope rule, as commit `ruleAt` holds it (`where` names
 * that commit in a reason), asked about from..to in the publisher's clone.
 * `name` keeps each ask's copy of the rule and its decision apart in the run
 * folder. A rule that cannot be read, run or understood holds the job.
 */
async function askGpuScope(ctx: Publishing, ask: { readonly ruleAt: string; readonly where: string; readonly from: string; readonly to: string; readonly name: string }): Promise<z.infer<typeof gpuDecisionSchema>> {
  const rule = await git(ctx, ["show", `${ask.ruleAt}:${GPU_SCOPE_RULE}`]);
  if (rule.code !== 0) cannotAskGpuRule(`(${GPU_SCOPE_RULE}) cannot be read at ${ask.where}`);
  const ruleFile = path.join(ctx.runDir, `gpu-scope-at-${ask.name}.mjs`);
  const decisionFile = path.join(ctx.runDir, ask.name === "base" ? "gpu-scope.json" : `gpu-scope-${ask.name}.json`);
  await replaceFile(ruleFile, rule.stdout);
  await rm(decisionFile, { force: true });
  let out: RunOutput;
  try {
    out = await ctx.deps.run(process.execPath, [ruleFile, "--base", ask.from, "--head", ask.to, "--output", decisionFile], { cwd: ctx.repo, env: ctx.envs.local });
  } catch (error) {
    cannotAskGpuRule(`could not be run (${describeError(error)})`);
  }
  if (out.code !== 0) cannotAskGpuRule(`stopped with exit code ${String(out.code)}: ${outputOf(ctx, out)}`);
  try {
    return gpuDecisionSchema.parse(JSON.parse(await readFile(decisionFile, "utf8")));
  } catch (error) {
    cannotAskGpuRule(`left no decision that can be read (${describeError(error)})`);
  }
}

const reasonText = (reason: z.infer<typeof gpuDecisionSchema>["reasons"][number]): string => (reason.path === null ? reason.rule : `${reason.rule}: ${reason.path}`);

/**
 * A change that would need the hardware GPU run is never opened unattended,
 * because that run executes the change on this PC. The repository's own scope
 * rule is asked twice, its patterns never copied here and the branch's copy
 * never run:
 * - as the job's base holds it, about base..HEAD;
 * - as master holds it now, about master..the merge of HEAD into master, which
 *   is what CI asks on the pull request (the merge commit against its first
 *   parent), so a file master has since changed is judged as CI will judge it.
 * The second is skipped while master is still the job's base, when both are
 * the same question. Either answer that puts the change in scope, or a rule
 * that cannot be asked, holds the job for a person. CI asks again on every
 * merge GitHub makes later; a master that moves after delivery is not seen here.
 */
async function checkGpuScope(ctx: Publishing, base: string, mergeTree: string): Promise<void> {
  const head = (await gitMust(ctx, ["rev-parse", "HEAD"], "could not read the rebuilt branch's head", true)).trim();
  const master = (await gitMust(ctx, ["rev-parse", `refs/remotes/origin/${ctx.deps.settings.baseBranch}^{commit}`], "could not read master's commit in the clone", true)).trim();
  const based = await askGpuScope(ctx, { ruleAt: base, where: "the job's base", from: base, to: head, name: "base" });
  let required = based.required;
  const reasons = based.reasons.map(reasonText);
  if (master !== base) {
    // The merge as a commit (never pushed, never referenced), so the rule can compare it with master as CI does.
    const merge = (
      await gitMust(ctx, ["commit-tree", "--no-gpg-sign", mergeTree, "-p", master, "-p", head, "-m", "The merge CI will test"], "could not make the merge with master for the GPU scope rule", true)
    ).trim();
    const merged = await askGpuScope(ctx, { ruleAt: master, where: "master", from: master, to: merge, name: "master" });
    if (merged.required) required = true;
    reasons.push(...merged.reasons.map(reasonText).filter((reason) => !reasons.includes(reason)).map((reason) => `${reason}, once merged with master`));
  }
  if (!required) return;
  hold(`the change needs the hardware GPU run (${unique(reasons).join("; ")}), which executes the change on this PC, so it is never opened unattended`);
}

/** A clean merge with master as it is now, or the job goes back to waiting once (R30). Returns the merge's tree. */
async function checkMerge(ctx: Publishing): Promise<string> {
  const out = await git(ctx, ["merge-tree", "--write-tree", `refs/remotes/origin/${ctx.deps.settings.baseBranch}`, "HEAD"]);
  if (out.code === 1) refuse(REQUEUE_REASON, false);
  if (out.code !== 0) refuse(`git merge-tree failed: ${outputOf(ctx, out)}`, true);
  const tree = (out.stdout.split(/\r?\n/u)[0] ?? "").trim();
  if (!FULL_SHA.test(tree)) refuse("git merge-tree printed no tree for the merge with master", true);
  return tree;
}

/**
 * A plain push (never forced, no pre-push hook: `--no-verify` on top of the
 * empty hooks folder). The token is a header in this child's environment only (R14).
 */
async function push(ctx: Publishing): Promise<void> {
  const env = {
    ...ctx.envs.network,
    GIT_CONFIG_COUNT: "2",
    GIT_CONFIG_KEY_1: GITHUB_HEADER_KEY,
    GIT_CONFIG_VALUE_1: `AUTHORIZATION: basic ${basicAuth(ctx.token)}`,
  };
  const out = await git(ctx, ["push", "--porcelain", "--no-verify", "origin", `refs/heads/${ctx.branch}:refs/heads/${ctx.branch}`], env);
  if (out.code === 0) return;
  if (out.stdout.split(/\r?\n/u).some((line) => line.startsWith("!"))) {
    refuse(`origin already holds ${ctx.branch} with other commits; nothing was forced`, false);
  }
  refuse(`the push failed: ${outputOf(ctx, out)}`, true);
}

/**
 * GitHub's limits on a pull request's title and description, in characters.
 * Lengths here are UTF-16 units, never fewer than GitHub's count.
 */
export const MAX_PR_TITLE = 256;
export const MAX_PR_BODY = 65_536;

/** A title cut to MAX_PR_TITLE, whole characters only, ending "..." when cut. */
function fitTitle(title: string): string {
  if (title.length <= MAX_PR_TITLE) return title;
  let kept = "";
  for (const char of title) {
    if (kept.length + char.length > MAX_PR_TITLE - 3) break;
    kept += char;
  }
  return `${kept.trimEnd()}...`;
}

/** The brief's first `lines` lines, and a line that says it is cut there (inside its fence, so inert). */
function cutBrief(brief: string, lines: number): string {
  const all = brief.split("\n");
  return [...all.slice(0, lines), "", `[The brief is cut here, after ${String(lines)} of its ${String(all.length)} lines: the rest is longer than a pull request can show.]`].join("\n");
}

interface Draft {
  readonly title: string;
  readonly body: string;
}

/**
 * The new draft's title and description, made before anything is pushed. Every
 * text in it is scrubbed of the token, private names, private addresses and
 * pot labels before prBody sets it in a code span or makes it inert, and its
 * "look closely" list also covers the files the rebuilt branch really changes.
 * Neither may pass GitHub's limits, or gh would fail after the push and every
 * tick would push again: the title is cut, the brief is cut to the lines that
 * fit, and a description that still does not fit holds the job for a person.
 */
function draftPullRequest(ctx: Publishing, evidence: Evidence, touched: readonly Touched[]): Draft {
  const { settings } = ctx.deps;
  const labels = settings.pots.map((pot) => pot.label);
  const clean = (text: string): string => scrubPrivate(scrubToken(text, ctx.token), settings.privateNames, labels);
  const { job } = ctx;
  const { review, result } = evidence;
  const flags = unique([...review.flags, ...carefulFlags(touched.map(({ file }) => file))]).map(clean);
  const verify = result.verify === null ? null : { ...result.verify, problems: result.verify.problems.map(clean) };
  const bodyWith = (brief: string | undefined): string =>
    clean(prBody({ ...job, title: clean(job.title), source: clean(job.source) }, { ...review, flags }, { ...result, verify }, brief));
  const brief = evidence.brief === undefined ? undefined : clean(evidence.brief).trim();
  let body = bodyWith(brief);
  if (body.length > MAX_PR_BODY && brief !== undefined) {
    // The most lines of the brief that fit, found by halving.
    let low = 0;
    let high = brief.split("\n").length;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (bodyWith(cutBrief(brief, middle)).length <= MAX_PR_BODY) low = middle;
      else high = middle - 1;
    }
    body = bodyWith(cutBrief(brief, low));
  }
  if (body.length > MAX_PR_BODY) {
    hold(`the pull request's description would be ${String(body.length)} characters even with the brief cut, over GitHub's ${String(MAX_PR_BODY)}; nothing was pushed`);
  }
  return { title: fitTitle(inert(clean(job.title))), body };
}

/** A new draft for the pushed branch, from the title and description made before the push. */
async function openPullRequest(ctx: Publishing, repo: string, draft: Draft): Promise<PublishResult> {
  const { settings } = ctx.deps;
  const bodyFile = path.join(ctx.runDir, "pr-body.md");
  await replaceFile(bodyFile, draft.body);
  const created = await gh(ctx, ["pr", "create", `--repo=${repo}`, "--draft", `--base=${settings.baseBranch}`, `--head=${ctx.branch}`, `--title=${draft.title}`, `--body-file=${bodyFile}`]);
  if (created.code !== 0) refuse(`gh could not open the pull request (the branch is pushed; the next try looks for one first): ${outputOf(ctx, created)}`, true);
  const match = PR_URL.exec(created.stdout);
  if (match === null) refuse(`gh printed no pull request link (the next try looks for one first): ${outputOf(ctx, created)}`, true);
  return { ok: true, pr: { number: Number(match[2]), url: match[1] ?? "", draft: true } };
}

/**
 * Delivers one ready job as a draft pull request, or says why not (R33):
 * `machine` for this PC's set-up, `retry` true for a passing fault, otherwise
 * the patch's fault (REQUEUE_REASON: the tick requeues the job once).
 */
export async function publishJob(job: JobState, record: { readonly runDir: string; readonly baseSha: string }, deps: PublishDeps): Promise<PublishResult> {
  let token: string | null;
  try {
    token = await deps.readToken();
  } catch (error) {
    deps.log(`job ${job.id}: not published: ${TOKEN_UNREADABLE_REASON}: ${describeError(error)}`.replace(TOKEN_SHAPES, "[REDACTED]"));
    return failure(TOKEN_UNREADABLE_REASON, true, true);
  }
  if (token === null || token === "") return failure(NO_TOKEN_REASON, false, true);

  const { settings } = deps;
  const ctx: Publishing = {
    job,
    deps,
    token,
    repo: settings.publisherRepo,
    branch: `credit/${job.id}`,
    runDir: path.resolve(record.runDir),
    envs: gitEnvs(path.join(settings.workRoot, PUBLISHER_GITCONFIG)),
    hooksDir: path.resolve(settings.workRoot, PUBLISHER_HOOKS),
  };
  try {
    // A brief admitted before `shift add` refused machine paths, or changed after it, is held here, before any call.
    const exposed = machinePathReason(job);
    if (exposed !== null) hold(exposed);
    await guardClone(settings);
    await ensureEmptyFile(ctx.envs.globalFile);
    await ensureEmptyDir(ctx.hooksDir);
    const { base, evidence } = await readEvidence(job, record);
    // The brief's own text reaches the pull request too (prBody), however it was admitted.
    const exposedInBrief = machinePathReason({ title: "", spec: evidence.brief });
    if (exposedInBrief !== null) hold(exposedInBrief);
    let repo: string;
    try {
      repo = repoSlug(settings.repoUrl);
    } catch (error) {
      refuseMachine(describeError(error), false);
    }

    const existing = await ownPullRequest(ctx, repo);
    if (existing !== null) {
      say(ctx, `pull request #${String(existing.number)} is already open for ${ctx.branch}${existing.isDraft ? "" : " (no longer a draft)"}; nothing to build`);
      return { ok: true, pr: { number: existing.number, url: existing.url, draft: true } };
    }
    let open: number;
    try {
      open = await countOpen(deps, token, repo, ctx.branch);
    } catch (error) {
      refuse(`could not count the open pull requests: ${describeError(error)}`, true);
    }
    if (open >= settings.maxOpenPrs) refuse(`${String(open)} night-shift pull requests are open; the limit is ${String(settings.maxOpenPrs)}`, true);

    say(ctx, `rebuilding ${ctx.branch} from ${String(evidence.patches.length)} patch file(s) on ${base}`);
    await prepareClone(ctx, base);
    await applyPatches(ctx, base, evidence.patches);
    await checkDiff(ctx, base, evidence.diffFile);
    await checkEveryCommit(ctx, base);
    await scanForSecrets(ctx, base);
    const mergeTree = await checkMerge(ctx);
    await checkGpuScope(ctx, base, mergeTree);
    // The net change, for the pull request's "look closely" list.
    const touched = await touchedBetween(ctx, base, "HEAD");
    const draft = draftPullRequest(ctx, evidence, touched);
    // Asked again now, after every gate, with the clone on credit/<id> and its working tree as the patches left it, so
    // what the push reads is what delivery asked about.
    await refusePushSettings(ctx);
    // Every refusal above happens before this line; nothing has been written to GitHub yet.
    await push(ctx);
    say(ctx, `pushed ${ctx.branch}`);
    const result = await openPullRequest(ctx, repo, draft);
    if (result.ok) say(ctx, `draft pull request #${String(result.pr.number)} is open: ${result.pr.url}`);
    return result;
  } catch (error) {
    const refusal =
      error instanceof Refusal
        ? error
        : error instanceof UnsafeProgramError
          ? new Refusal(error.message, true, true)
          : new Refusal(`delivery stopped on an unexpected error: ${describeError(error)}`, true);
    const reason = safe(ctx, refusal.reason);
    say(ctx, `not published${refusal.held ? ", held for a person" : refusal.machine ? " (this PC's set-up)" : refusal.retry ? ", tried again next tick" : ""}: ${reason}`);
    return failure(reason, refusal.retry, refusal.machine, refusal.held);
  }
}

/**
 * The token from `<keyDir>/<githubTokenFile>`, or null when none is set up yet.
 * As the launcher does for a key, it refuses a key folder inside the
 * repository or any other git work tree (keys.ts's keyFolderProblem) and a
 * token file others can read. An error names the file's name only, never its
 * folder or content.
 */
async function readTokenFile(settings: ShiftSettings): Promise<string | null> {
  if (settings.githubTokenFile === null) return null;
  const name = settings.githubTokenFile;
  const folderProblem = await keyFolderProblem(settings.keyDir);
  if (folderProblem === "repository") throw new Error(`the GitHub token file ${name} is in a key folder inside the repository; keep the folder outside it`);
  if (folderProblem === "work-tree") {
    throw new Error(`the GitHub token file ${name} is in a key folder inside a git work tree (a .git in it or a folder above it); keep the folder outside every repository`);
  }
  const file = path.join(settings.keyDir, name);
  let exposure: string[];
  try {
    await stat(file);
    exposure = await keyFileExposure(file);
  } catch (error) {
    if (isMissing(error)) return null;
    throw new Error(`the permissions of the GitHub token file ${name} could not be read`);
  }
  if (exposure.length > 0) throw new Error(`the GitHub token file ${name} is not private: ${exposure.join("; ")}`);
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch (error) {
    if (isMissing(error)) return null;
    const code = error instanceof Error && "code" in error ? String(error.code) : "unknown error";
    throw new Error(`the GitHub token file ${name} cannot be read (${code})`);
  }
  const token = text.trim();
  return token === "" ? null : token;
}

/**
 * A program delivery will not start: git or gh not found in PATH's absolute
 * folders, a program named by a relative path, or one that lies inside the
 * work root (where the clone holds the agent's files). This PC's set-up is at
 * fault; publishJob says so as a machine refusal.
 */
export class UnsafeProgramError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnsafeProgramError";
  }
}

/** The programs delivery looks up by name; anything else must be named by an absolute path. */
const LOOKED_UP = new Set(["git", "gh"]);

/** The PATH variable's names in `env`: one on POSIX, any spelling on Windows (whose names ignore case). */
const pathNames = (env: Readonly<Record<string, string>>): string[] => Object.keys(env).filter((name) => (process.platform === "win32" ? name.toUpperCase() === "PATH" : name === "PATH"));

/**
 * PATH's folders that name a place on their own: absolute, and on Windows
 * starting with a drive or a UNC share. An empty, `.` or relative entry names a
 * folder relative to wherever a child runs, which for git is the agent's tree.
 */
function absolutePathEntries(value: string): string[] {
  return value
    .split(path.delimiter)
    .map((entry) => (process.platform === "win32" ? entry.trim().replace(/^"(.*)"$/u, "$1") : entry))
    .filter((entry) => (process.platform === "win32" ? /^(?:[A-Za-z]:[\\/]|\\\\[^\\])/u.test(entry) : path.isAbsolute(entry)));
}

/** `target`, or its real path when it exists, lies in `folder` or is it. */
async function liesIn(target: string, folder: string): Promise<boolean> {
  if (isInsideFolder(path.resolve(target), path.resolve(folder))) return true;
  try {
    return isInsideFolder(await realpath(target), await realPathOf(folder));
  } catch {
    return false;
  }
}

/** The first `name` (name.exe on Windows; an executable file elsewhere) in `folders`, in order; null when there is none. */
async function firstOnPath(name: string, folders: readonly string[]): Promise<string | null> {
  for (const folder of folders) {
    const candidate = path.join(folder, process.platform === "win32" ? `${name}.exe` : name);
    try {
      if (!(await stat(candidate)).isFile()) continue;
      if (process.platform !== "win32") await access(candidate, constants.X_OK);
      return candidate;
    } catch {
      // not here, or not a program; the next folder
    }
  }
  return null;
}

/**
 * The absolute path delivery starts `cmd` from. git and gh are found once, in
 * PATH's absolute folders only, so a git.exe or gh.exe in the folder a child
 * runs in (the clone, whose working tree holds the agent's files) is never the
 * one started; any other program must already be absolute. None may lie
 * inside the work root.
 */
async function programPath(cmd: string, parentEnv: Readonly<Record<string, string>>, workRoot: string): Promise<string> {
  let program: string;
  if (LOOKED_UP.has(cmd)) {
    const value = pathNames(parentEnv).map((name) => parentEnv[name] ?? "")[0] ?? "";
    const found = await firstOnPath(cmd, absolutePathEntries(value));
    if (found === null) throw new UnsafeProgramError(`${cmd} is not in any absolute folder on PATH; delivery starts ${cmd} only from one`);
    program = found;
  } else if (path.isAbsolute(cmd)) {
    program = cmd;
  } else {
    throw new UnsafeProgramError(`delivery starts git, gh or a program named by its absolute path, not ${cmd}`);
  }
  if (await liesIn(program, workRoot)) throw new UnsafeProgramError(`${program} lies inside the work root ${workRoot}, where the agent's files are; delivery starts no program from there`);
  return program;
}

/**
 * A child's environment: the allow-listed one, its PATH cut to the absolute
 * folders outside the work root, and NoDefaultCurrentDirectoryInExePath set,
 * which tells Windows not to look in the current folder first when the child
 * starts programs of its own (the GPU scope rule's git, gh's git).
 */
function childEnvironment(parentEnv: Readonly<Record<string, string>>, workRoot: string): Record<string, string> {
  const env = { ...parentEnv };
  const names = pathNames(env);
  const value = names.map((name) => env[name] ?? "")[0] ?? "";
  for (const name of names) Reflect.deleteProperty(env, name);
  env.PATH = absolutePathEntries(value)
    .filter((folder) => !isInsideFolder(path.resolve(folder), path.resolve(workRoot)))
    .join(path.delimiter);
  env.NoDefaultCurrentDirectoryInExePath = "1";
  return env;
}

/**
 * The real dependencies for the tick: children get the allow-listed
 * environment (childEnvironment) plus the call's own variables, and this
 * process's environment is never written; git and gh are started at the
 * absolute paths programPath finds, once per tick. The token is read from
 * `<keyDir>/<githubTokenFile>` each time it is needed (null when none is
 * configured or the file is not there yet). `parentEnv` is a test seam.
 */
export function publishDepsFor(settings: ShiftSettings, log: (line: string) => void, now: () => Date = () => new Date(), parentEnv: NodeJS.ProcessEnv = process.env): PublishDeps {
  const allowed = allowListedEnv(parentEnv);
  const base = childEnvironment(allowed, settings.workRoot);
  const programs = new Map<string, Promise<string>>();
  const programFor = (cmd: string): Promise<string> => {
    let found = programs.get(cmd);
    if (found === undefined) {
      found = programPath(cmd, allowed, settings.workRoot);
      programs.set(cmd, found);
    }
    return found;
  };
  return {
    settings,
    run: async (cmd, args, opts) => runChild(await programFor(cmd), args, opts.cwd, { ...base, ...opts.env }, { timeoutMs: PUBLISH_CHILD_TIMEOUT_MS }),
    readToken: () => readTokenFile(settings),
    now,
    log,
  };
}
