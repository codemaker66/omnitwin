import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { APIConnectionError, APIConnectionTimeoutError, APIError, BadRequestError, InternalServerError, RateLimitError } from "@anthropic-ai/sdk";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { gitEnv } from "../git.js";
import { ANTHROPIC_API_URL, DOWNLOAD_TIMEOUT_MS, isAmbiguousFailure, sdkSandboxApi, type SessionEvent, type SessionListing } from "../sandbox/api.js";
import { OUTPUTS_DIR, outcomeFor, sandboxSystemPrompt } from "../sandbox/brief.js";
import { unbookedSessions } from "../sandbox/launcher.js";
import { OutputTimeoutError } from "../sandbox/outputs.js";
import { buildBoard } from "../shift/board.js";
import { admitBrief, listJobs, saveJob, type JobState, type JobStatus } from "../shift/jobs.js";
import { appendLedger, committedCents, readLedger, type LedgerLine } from "../shift/ledger.js";
import type { Pot, ShiftSettings } from "../shift/settings.js";
import {
  collectStep,
  followStep,
  isCreditGone,
  isOutsideFailure,
  masterFactsFor,
  readEmptyUntil,
  RepositoryUnreachable,
  reserveStep,
  startStep,
  SWEEP_FILE,
  SWEEP_LOOK_BACK_MS,
  sweepUnheldSessions,
  type StepDeps,
  type SweepInput,
} from "../shift/steps.js";
import { parseTask } from "../task.js";
import { bash, happyEvents, modelEnd, outputsOf, running, waitingOn } from "./events.js";
import { FakeApi, type FakeOptions, LAUNCHER_SESSION } from "./fake-api.js";
import { BASE_FILES, FIX, PAGE_CHECK, patchFixture, type PatchFixture } from "./patch-fixture.js";

const NOW = new Date("2030-01-21T22:00:00.000Z");
const at = (minutes: number): Date => new Date(NOW.getTime() + minutes * 60_000);
const iso = (date: Date): string => date.toISOString();
const BASE = "b".repeat(40);
const ID = "fix-bounds";
const CYCLE = "2030-01-01";
const LOOKING = "looking for a session the last start may have made";
const SHIFT_METADATA = { lane: "shift", job: ID, task: ID };
/** A start's run id, as startFresh saves it with startedAt; and one an earlier start of the same job used. */
const RUN_ID = "7d1e2f3a-4b5c-4d6e-8f70-819a2b3c4d5e";
const EARLIER_RUN = "run-of-an-earlier-attempt";
/** The run id of another job's start, which a sweep must leave alone. */
const BUILDING_RUN = "0f1e2d3c-4b5a-4968-8776-655443322110";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

const POT: Pot = {
  id: "pot-1",
  label: "Pot one",
  keyFile: "pot-1.key",
  grantUsd: 100,
  cycleStart: "2030-01-01",
  cycleEnd: "2030-02-01",
  reserveUsd: 10,
  confirmedNoCard: true,
  hold: null,
};

const runningHistory: SessionEvent[] = [running("e1"), modelEnd("e2", 100, 50, 1000, 200), bash("e3", "pnpm test")];
/** The sleep seam: the stop's back-off and polls take no time. */
const instant = (): Promise<void> => Promise.resolve();

// Real format-patch files from a throwaway repository, which also stands in
// for the public one: collect's review fetches the job's base from it.
let fixtureRoot = "";
let happy: PatchFixture;
beforeAll(async () => {
  fixtureRoot = await mkdtemp(path.join(tmpdir(), "shift-steps-fixture-"));
  happy = await patchFixture(path.join(fixtureRoot, "happy"), [FIX]);
});
afterAll(async () => {
  await rm(fixtureRoot, { recursive: true, force: true });
});
/** A session that ran the verifier on the fixture's commits and finished. */
const finished = (): SessionEvent[] => happyEvents(happy);

let root = "";
let workRoot = "";
let queueDir = "";
let ledgerFile = "";
let clock = NOW;
let logs: string[] = [];

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "shift-steps-"));
  workRoot = path.join(root, "work");
  queueDir = path.join(workRoot, "queue");
  ledgerFile = path.join(workRoot, "ledger.jsonl");
  await mkdir(path.join(root, "briefs"), { recursive: true });
  await mkdir(workRoot, { recursive: true });
  clock = NOW;
  logs = [];
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

function settings(pots: readonly Pot[] = [POT]): ShiftSettings {
  return {
    workRoot,
    keyDir: path.join(root, "keys"),
    repoUrl: happy.url,
    baseBranch: "master",
    publisherRepo: path.join(root, "publisher"),
    gitleaksPath: path.join(root, "gitleaks.exe"),
    githubTokenFile: null,
    pots,
    dayCapUsd: 40,
    maxRunningPerPot: 2,
    maxOpenPrs: 8,
    quietHours: null,
    privateNames: [],
  };
}

function depsWith(api: FakeApi, overrides: Partial<StepDeps> = {}): StepDeps {
  return {
    settings: settings(),
    ledgerFile,
    queueDir,
    apiFor: () => Promise.resolve(api),
    masterFacts: () => Promise.resolve({ baseSha: BASE, projectRules: "# Rules\n\nTypeScript stays strict.\n", verifyScript: "// verify" }),
    now: () => clock,
    log: (line) => {
      logs.push(line);
    },
    sleep: instant,
    ...overrides,
  };
}

// The platform's clock is the test's, so a session the fake makes is listed from the time the test says it was made.
const fake = (history: readonly SessionEvent[] = finished(), options: FakeOptions = {}, files: Record<string, string | null> = outputsOf(happy)): FakeApi =>
  new FakeApi([{ history, stream: [] }], files, { clock: () => clock, otherLaneSession: LAUNCHER_SESSION, ...options });
const listing = (id: string, metadata: Readonly<Record<string, string>>): SessionListing => ({ id, status: "idle", metadata });
/** A repository address nothing answers at, as when the network or the repository is away. */
const unreachable = (): string => pathToFileURL(path.join(root, "no-such-repository")).href;
const gitIn = (cwd: string, ...args: string[]): string =>
  execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8", env: gitEnv() }).trim();

function briefText(front: Record<string, string> = {}): string {
  const merged: Record<string, string> = {
    id: ID,
    title: "Tighten the bounds check",
    budget_usd: "4.5",
    timeout_minutes: "60",
    acceptance: '"pnpm --filter @omnitwin/api exec vitest run src/__tests__/bounds.test.ts"',
    source: "defect:bounds-check",
    precondition: '"git grep -q boundsCheck"',
    kind: "fix",
    sensitive: "false",
    ...front,
  };
  const lines = Object.entries(merged).map(([key, value]) => `${key}: ${value}`);
  return ["---", ...lines, "---", "", "Tighten the bounds check in the layout module.", ""].join("\n");
}

async function waitingJob(front: Record<string, string> = {}): Promise<JobState> {
  const file = path.join(root, "briefs", `${ID}.md`);
  await writeFile(file, briefText(front), "utf8");
  const admitted = await admitBrief(queueDir, file, clock);
  if (!admitted.ok) throw new Error(`test brief refused: ${admitted.reason}`);
  return admitted.job;
}

const reserveLine = (job: JobState): LedgerLine => ({
  v: 2,
  kind: "reserve",
  ts: job.reservedAt ?? iso(NOW),
  pot: "pot-1",
  cycle: CYCLE,
  job: job.id,
  amountCents: job.budgetCents,
});

/** A job in `status`, saved to its folder, its budget reserved in the ledger. */
async function jobIn(status: JobStatus, fields: Partial<JobState> = {}, front: Record<string, string> = {}): Promise<JobState> {
  const job: JobState = { ...(await waitingJob(front)), status, pot: "pot-1", cycle: CYCLE, reservedAt: iso(at(-1)), ...fields };
  await saveJob(queueDir, job);
  await appendLedger(ledgerFile, reserveLine(job));
  return job;
}

const runFields = (fields: Partial<JobState> = {}): Partial<JobState> => ({
  reservedAt: iso(at(-30)),
  sessionId: "sesn_1",
  startedAt: iso(at(-20)),
  runDir: path.join(workRoot, "runs", ID, "r1"),
  baseSha: happy.base,
  ...fields,
});

const buildingJob = (fields: Partial<JobState> = {}) => jobIn("building", runFields(fields));
const collectedJob = (fields: Partial<JobState> = {}) => jobIn("collected", runFields(fields));
/** A reserved job whose start saved its time and run id three minutes ago, and then lost track of the create. */
const startedJob = (fields: Partial<JobState> = {}) =>
  jobIn("reserved", { startedAt: iso(at(-3)), runId: RUN_ID, runDir: path.join(workRoot, "runs", ID, "r1"), baseSha: BASE, ...fields });

async function stateOf(id = ID): Promise<JobState | undefined> {
  return (await listJobs(queueDir)).find((job) => job.id === id);
}

async function kinds(): Promise<string[]> {
  return (await readLedger(ledgerFile)).lines.map((line) => line.kind);
}

async function emptyUntilOf(potId: string): Promise<string> {
  return (JSON.parse(await readFile(path.join(workRoot, "pots", `${potId}.json`), "utf8")) as { emptyUntil: string }).emptyUntil;
}

const body = (type: string, message: string) => ({ type: "error", error: { type, message } });
const creditGoneError = () =>
  new BadRequestError(
    400,
    body("invalid_request_error", "Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits."),
    undefined,
    new Headers(),
  );
const rateLimited = () => new RateLimitError(429, body("rate_limit_error", "Number of requests has exceeded your rate limit"), undefined, new Headers());
const overloaded = () => new InternalServerError(529, body("overloaded_error", "Overloaded"), undefined, new Headers());
const connectionLost = () => new APIConnectionError({ message: "Connection error." });
/** The API's own error for an HTTP status, as the SDK builds it from a reply. */
const apiError = (status: number): APIError => APIError.generate(status, body("api_error", `status ${String(status)}`), undefined, new Headers());
const settles = async (): Promise<LedgerLine[]> => (await readLedger(ledgerFile)).lines.filter((line) => line.kind === "settle");

function failingEvents(error: Error): AsyncIterable<SessionEvent> {
  return { [Symbol.asyncIterator]: () => ({ next: () => Promise.reject(error) }) };
}

describe("reserveStep", () => {
  it("reserves the job's budget in a pot that can pay, and records the reservation", async () => {
    const job = await waitingJob();
    const next = await reserveStep(job, depsWith(fake()), await readLedger(ledgerFile), new Map(), new Map());
    expect(next).toMatchObject({ status: "reserved", pot: "pot-1", cycle: CYCLE, reservedAt: iso(NOW), reason: null });
    expect(await stateOf()).toEqual(next);
    expect((await readLedger(ledgerFile)).lines).toEqual([{ v: 2, kind: "reserve", ts: iso(NOW), pot: "pot-1", cycle: CYCLE, job: ID, amountCents: 450 }]);
  });

  it("writes the reserve line before it saves the job", async () => {
    const job = await waitingJob();
    await rm(path.join(queueDir, ID), { recursive: true });
    await expect(reserveStep(job, depsWith(fake()), await readLedger(ledgerFile), new Map(), new Map())).rejects.toThrow();
    expect(await kinds()).toEqual(["reserve"]);
  });

  it("keeps a job waiting with the reason no pot can pay, and saves that reason once", async () => {
    const deps = depsWith(fake(), { settings: settings([{ ...POT, hold: "kept for another use" }]) });
    const job = await waitingJob();
    const next = await reserveStep(job, deps, await readLedger(ledgerFile), new Map(), new Map());
    expect([next.status, next.reason]).toEqual(["waiting", "no pot can pay: pot-1: held (kept for another use)"]);
    expect(await stateOf()).toEqual(next);
    clock = at(2);
    const again = await reserveStep(next, deps, await readLedger(ledgerFile), new Map(), new Map());
    expect(again).toBe(next);
    expect((await stateOf())?.updatedAt).toBe(iso(NOW));
    expect(await kinds()).toEqual([]);
  });

  it("leaves a job that is not waiting alone", async () => {
    const job = await jobIn("reserved");
    expect(await reserveStep(job, depsWith(fake()), await readLedger(ledgerFile), new Map(), new Map())).toBe(job);
    expect(await kinds()).toEqual(["reserve"]);
  });
});

describe("startStep", () => {
  it("never starts a second session for a job that has one", async () => {
    // Review Focus 1
    const api = fake();
    const job = await startStep(await jobIn("reserved", { sessionId: "sesn_existing" }), depsWith(api));
    expect([job.status, job.sessionId, job.startedAt, api.created, api.sessions.length]).toEqual(["building", "sesn_existing", iso(NOW), 0, 0]);
  });

  it("saves the start time, run id, run folder and base in one save before it creates the session, then the session id", async () => {
    const api = fake();
    const create = api.createSession;
    const onDiskAtCreate: (JobState | undefined)[] = [];
    api.createSession = async (params) => {
      onDiskAtCreate.push(await stateOf());
      return create(params);
    };
    const job = await startStep(await jobIn("reserved"), depsWith(api));

    const runDir = path.join(workRoot, "runs", ID, "2030-01-21T22-00-00-000Z");
    expect(onDiskAtCreate[0]).toMatchObject({ status: "reserved", sessionId: null, startedAt: iso(NOW), runId: expect.stringMatching(UUID), runDir, baseSha: BASE });
    const runId = onDiskAtCreate[0]?.runId;
    expect(job).toMatchObject({ status: "building", sessionId: "sesn_1", startedAt: iso(NOW), runId, runDir, baseSha: BASE, reason: null });
    expect(await stateOf()).toEqual(job);
    const created = api.sessions[0];
    expect(api.sessions).toHaveLength(1);
    // The session carries the run id the job saved, so a later look finds this session and no other; kickoff.md holds it too.
    expect(created?.metadata).toEqual({ ...SHIFT_METADATA, run: runId });
    expect((await readFile(path.join(runDir, "kickoff.md"), "utf8")).split("\n")[0]).toContain(String(runId));
    expect(created?.title).toBe("shift: Tighten the bounds check");
    expect(created?.budget).toEqual({ type: "limit", max_list_cost: { amount: "450", currency: "USD" } });
    expect(JSON.parse(api.uploads[1]?.data ?? "{}")).toMatchObject({ id: ID, baseSha: BASE });
    await expect(stat(path.join(workRoot, "state", "pot-1.json"))).resolves.toBeDefined();
  });

  it("cuts a long session title at 200 characters", async () => {
    const api = fake();
    await startStep(await jobIn("reserved", {}, { title: "x".repeat(250) }), depsWith(api));
    expect(api.sessions[0]?.title).toBe(`shift: ${"x".repeat(250)}`.slice(0, 200));
  });

  it("adopts an orphan session by its metadata and this attempt's run id, keeping its start time", async () => {
    // A tick died after saving startedAt and runId: the next look finds the session by both and creates nothing.
    const api = fake(finished(), { sessions: [listing("sesn_orphan", { ...SHIFT_METADATA, run: RUN_ID })] });
    const job = await startStep(await startedJob(), depsWith(api));
    expect([job.status, job.sessionId, job.startedAt, job.runId, api.created, api.sessions.length]).toEqual(["building", "sesn_orphan", iso(at(-3)), RUN_ID, 0, 0]);
    expect(job.history.at(-1)?.note).toBe("adopted session sesn_orphan, found by its metadata and run id");
    expect(await stateOf()).toEqual(job);
  });

  it("never adopts an earlier attempt's session: the run id must match; that session is stopped and settled, not followed", async () => {
    const api = fake(finished(), { sessions: [listing("sesn_earlier", { ...SHIFT_METADATA, run: EARLIER_RUN })] });
    // The platform reports it running, so it needs the whole stop: interrupt, polls, archive.
    api.statuses = ["running"];
    const job = await startStep(await startedJob(), depsWith(api));
    expect([job.status, job.sessionId, job.reason, job.runId, api.archived, api.created]).toEqual(["reserved", null, LOOKING, RUN_ID, ["sesn_earlier"], 0]);
    // Settled once, at the whole budget as not known, under a ledger job of its own: the job's reservation stays open.
    expect(await settles()).toEqual([
      expect.objectContaining({ job: `${ID}:extra-session`, sessionId: "sesn_earlier", costCents: 450, costKnown: false }),
    ]);
    expect(committedCents(await readLedger(ledgerFile), "pot-1", CYCLE)).toBe(900);
    expect(job.history.at(-1)?.note).toContain("none carries this start's run id");
    expect(await stateOf()).toEqual(job);
    // The next look settles nothing twice and still looks for this start's own session.
    clock = at(2);
    const again = await startStep(job, depsWith(api));
    expect([again.status, again.reason]).toEqual(["reserved", LOOKING]);
    expect(await settles()).toHaveLength(1);
  });

  it("looks up from no later than startedAt less the ten-minute clock-skew slack, or the reservation if that is earlier", async () => {
    const started = fake();
    // The reservation is later than the start here (a clock set back): the earlier of the two decides.
    const job = await startStep(await startedJob({ reservedAt: iso(at(-2)), startedAt: iso(at(-3)) }), depsWith(started));
    expect(started.listedSince).toEqual([iso(at(-13))]);
    expect(Date.parse(started.listedSince[0] ?? "")).toBeLessThanOrEqual(Date.parse(job.startedAt ?? "") - 10 * 60_000);
    const reserved = fake();
    await rm(path.join(queueDir, ID), { recursive: true });
    await startStep(await startedJob({ reservedAt: iso(at(-5)), startedAt: iso(at(-3)) }), depsWith(reserved));
    expect(reserved.listedSince).toEqual([iso(at(-15))]);
  });

  it("takes that slack from the launcher's LOOKUP_CLOCK_SKEW_MS, so one constant decides both lookups", async () => {
    // steps.ts as it would be built were the launcher's constant seven minutes: the shift's lookup must follow it.
    vi.resetModules();
    vi.doMock("../sandbox/session.js", async (importOriginal) => ({ ...(await importOriginal<typeof import("../sandbox/session.js")>()), LOOKUP_CLOCK_SKEW_MS: 7 * 60_000 }));
    try {
      const steps = await import("../shift/steps.js");
      const api = fake();
      await steps.startStep(await startedJob({ reservedAt: iso(at(-2)), startedAt: iso(at(-3)) }), depsWith(api));
      expect(api.listedSince).toEqual([iso(at(-10))]);
    } finally {
      vi.doUnmock("../sandbox/session.js");
      vi.resetModules();
    }
  });

  it("keeps the reservation when the lookup throws, even past ten minutes, and gives it back only after a look that succeeded", async () => {
    const api = fake();
    api.listFailures = 1;
    const job = await startStep(await startedJob({ startedAt: iso(at(-11)) }), depsWith(api));
    expect([job.status, job.attempts, job.startedAt, job.runId]).toEqual(["reserved", 0, iso(at(-11)), RUN_ID]);
    expect(job.reason).toContain("could not look for this job's session");
    expect(await kinds()).toEqual(["reserve"]);
    // A key file that cannot be read is no answer either.
    const unread = await startStep(job, depsWith(api, { apiFor: () => Promise.reject(new Error("the key file cannot be read")) }));
    expect([unread.status, unread.runId]).toEqual(["reserved", RUN_ID]);
    expect(await kinds()).toEqual(["reserve"]);
    // The next look answers and finds nothing: the reservation goes back, an attempt is spent, and the start's id goes with its time.
    const freed = await startStep(unread, depsWith(api));
    expect([freed.status, freed.attempts, freed.startedAt, freed.runId]).toEqual(["waiting", 1, null, null]);
    expect(await kinds()).toEqual(["reserve", "release"]);
  });

  it("adopts the session a start made before it could save the id, keeping its start time", async () => {
    const api = fake(finished(), { sessions: [listing("sesn_made", { ...SHIFT_METADATA, run: RUN_ID })] });
    const job = await startStep(await startedJob(), depsWith(api));
    expect([job.status, job.sessionId, job.startedAt, api.sessions.length]).toEqual(["building", "sesn_made", iso(at(-3)), 0]);
    expect(await stateOf()).toEqual(job);
    // Its reservation was open, so the ledger gains nothing.
    expect(await kinds()).toEqual(["reserve"]);
  });

  it("opens the job's reservation again before it adopts a session, when a tick died between a give-back's release line and the job's save (the review's PROBE-C)", async () => {
    const job = await startedJob({ startedAt: iso(at(-11)) });
    // The release line of a give-back whose save never happened: on disk the job is still reserved with its run id.
    await appendLedger(ledgerFile, { v: 2, kind: "release", ts: iso(at(-1)), pot: "pot-1", cycle: CYCLE, job: ID });
    expect(committedCents(await readLedger(ledgerFile), "pot-1", CYCLE)).toBe(0);
    const api = fake(finished(), { sessions: [listing("sesn_late", { ...SHIFT_METADATA, run: RUN_ID })] });
    const adopted = await startStep(job, depsWith(api));
    expect([adopted.status, adopted.sessionId]).toEqual(["building", "sesn_late"]);
    // The session runs with its whole budget held again in its pot and cycle, which collect's settle closes.
    expect(await kinds()).toEqual(["reserve", "release", "reserve"]);
    expect(committedCents(await readLedger(ledgerFile), "pot-1", CYCLE)).toBe(450);
    expect(logs).toContain("job fix-bounds: no reservation was open for it in pot-1, so $4.50 is reserved again before session sesn_late is adopted");
  });

  it("books an extra session a look stops at the session's own reported budget when that is above the job's, as the sweep does", async () => {
    // An earlier attempt of a brief since admitted again with a lower budget: the platform reports that session's own $9.
    const api = fake(finished(), { sessions: [listing("sesn_bigger", { ...SHIFT_METADATA, run: EARLIER_RUN })] });
    api.sessionBudget = { type: "limit", max_list_cost: { amount: "900", currency: "USD" } };
    const job = await startStep(await startedJob(), depsWith(api));
    expect([job.status, job.sessionId]).toEqual(["reserved", null]);
    expect(await settles()).toEqual([expect.objectContaining({ job: `${ID}:extra-session`, sessionId: "sesn_bigger", costCents: 900, costKnown: false })]);
  });

  it("never adopts another job's session, another lane's, or one the ledger already settled, whatever run id it carries", async () => {
    const sessions: SessionListing[] = [
      listing("sesn_other_job", { lane: "shift", job: "other-job", task: "other-job", run: RUN_ID }),
      listing("sesn_lane", { lane: "sandbox", job: ID, task: ID, run: RUN_ID }),
      listing("sesn_settled", { ...SHIFT_METADATA, run: RUN_ID }),
    ];
    const api = fake(finished(), { sessions });
    const job = await startedJob();
    await appendLedger(ledgerFile, {
      v: 2,
      kind: "settle",
      ts: iso(at(-60)),
      pot: "pot-1",
      cycle: CYCLE,
      job: ID,
      sessionId: "sesn_settled",
      costCents: 120,
      costKnown: true,
      model: "claude-opus-5-5",
      requests: 1,
      inputTokens: 1,
      outputTokens: 1,
    });
    const next = await startStep(job, depsWith(api));
    expect([next.status, next.sessionId, next.reason]).toEqual(["reserved", null, LOOKING]);
  });

  it("keeps looking, and creates nothing, while the last start is under ten minutes old", async () => {
    const api = fake();
    const job = await startStep(await jobIn("reserved", { startedAt: iso(at(-9)) }), depsWith(api));
    expect([job.status, job.startedAt, job.reason, job.attempts, api.sessions.length]).toEqual(["reserved", iso(at(-9)), LOOKING, 0, 0]);
    expect(await kinds()).toEqual(["reserve"]);
    expect(await stateOf()).toEqual(job);
  });

  it("gives the money back and queues the job again when no session turns up in ten minutes", async () => {
    const api = fake();
    const job = await startStep(await startedJob({ startedAt: iso(at(-10)) }), depsWith(api));
    expect([job.status, job.attempts, job.startedAt, job.runId, job.pot, api.sessions.length]).toEqual(["waiting", 1, null, null, null, 0]);
    expect(await kinds()).toEqual(["reserve", "release"]);
    expect(committedCents(await readLedger(ledgerFile), "pot-1", CYCLE)).toBe(0);
    expect(await stateOf()).toEqual(job);
  });

  it("fails the job the second time a start leaves no session", async () => {
    const job = await startStep(await jobIn("reserved", { startedAt: iso(at(-12)), attempts: 1 }), depsWith(fake()));
    expect([job.status, job.attempts]).toEqual(["failed", 2]);
    expect(job.reason).toContain("no session");
    expect(await kinds()).toEqual(["reserve", "release"]);
  });

  it("frees a job reserved over ten minutes ago that never began a start, without spending an attempt", async () => {
    const api = fake();
    const job = await startStep(await jobIn("reserved", { reservedAt: iso(at(-11)) }), depsWith(api));
    expect([job.status, job.attempts, api.sessions.length]).toEqual(["waiting", 0, 0]);
    expect(await kinds()).toEqual(["reserve", "release"]);
    // It still looked, from its reservation less the slack, for sessions that name it.
    expect(api.listedSince).toEqual([iso(at(-21))]);
  });

  it("never adopts a session for a job whose start never began: no session can carry its run id", async () => {
    // A tick died before it saved startedAt and runId, and a session naming the job (another start's) shows up.
    const api = fake(finished(), { sessions: [listing("sesn_stray", { ...SHIFT_METADATA, run: EARLIER_RUN })] });
    const job = await startStep(await jobIn("reserved", { reservedAt: iso(at(-11)) }), depsWith(api));
    expect([job.status, job.sessionId, job.attempts, api.created]).toEqual(["waiting", null, 0, 0]);
    expect(await settles()).toEqual([expect.objectContaining({ sessionId: "sesn_stray", job: `${ID}:extra-session`, costKnown: false })]);
    expect(await kinds()).toEqual(["reserve", "settle", "release"]);
  });

  it("stays reserved with its start time when the create's connection drops, then adopts what it made", async () => {
    // Review Focus 1: the request may have reached the platform.
    const api = fake(finished(), { createFails: connectionLost() });
    const deps = depsWith(api);
    const first = await startStep(await jobIn("reserved"), deps);
    expect([first.status, first.startedAt, first.attempts]).toEqual(["reserved", iso(NOW), 0]);
    expect(first.reason).toContain("Connection error.");
    expect(await kinds()).toEqual(["reserve"]);
    // The tick never waits on a lookup after an unclear create: the next tick looks (R25 b).
    expect(api.listCalls).toBe(0);

    api.platformSessions.push(listing("sesn_made", { ...SHIFT_METADATA, run: String(first.runId) }));
    clock = at(2);
    const second = await startStep(first, deps);
    expect([second.status, second.sessionId, api.sessions.length]).toEqual(["building", "sesn_made", 1]);
  });

  it("calls a failure unclear exactly when isAmbiguousFailure does: a broken body, a 408, a 5xx or no session id stays reserved; a 400 is refused", async () => {
    const unclear: readonly (readonly [string, () => Error])[] = [
      ["a 2xx whose body broke", () => new TypeError("terminated")],
      ["a 408", () => apiError(408)],
      ["a 503", () => apiError(503)],
      ["an overloaded server", overloaded],
      ["a timeout", () => new APIConnectionTimeoutError()],
      ["a dropped connection", connectionLost],
      ["a reply with no session id", () => new Error("the create response held no session id")],
    ];
    for (const [name, error] of unclear) {
      await rm(path.join(queueDir, ID), { recursive: true, force: true });
      await rm(ledgerFile, { force: true });
      expect(isAmbiguousFailure(error()), name).toBe(true);
      const job = await startStep(await jobIn("reserved"), depsWith(fake(finished(), { createFails: error() })));
      expect([job.status, job.attempts, job.startedAt, job.runId], name).toEqual(["reserved", 0, iso(NOW), expect.stringMatching(UUID)]);
      expect(job.reason, name).toContain("may or may not have reached the platform");
      expect(await kinds(), name).toEqual(["reserve"]);
    }
    for (const status of [400, 401, 403, 404, 409, 422, 429]) {
      await rm(path.join(queueDir, ID), { recursive: true, force: true });
      await rm(ledgerFile, { force: true });
      expect(isAmbiguousFailure(apiError(status)), String(status)).toBe(false);
      const refused = await startStep(await jobIn("reserved"), depsWith(fake(finished(), { createFails: apiError(status) })));
      // Refused: nothing was created, so the reservation goes back at once and the attempt counts.
      expect([refused.status, refused.attempts, refused.startedAt, refused.runId], String(status)).toEqual(["waiting", 1, null, null]);
      expect(await kinds(), String(status)).toEqual(["reserve", "release"]);
    }
  });

  it("gives the money back and spends an attempt on a 429, and fails the job on the second", async () => {
    const api = fake(finished(), { createFails: rateLimited() });
    const first = await startStep(await jobIn("reserved"), depsWith(api));
    expect([first.status, first.attempts, first.startedAt]).toEqual(["waiting", 1, null]);
    expect(await kinds()).toEqual(["reserve", "release"]);

    await rm(path.join(queueDir, ID), { recursive: true });
    const second = await startStep(await jobIn("reserved", { attempts: 1 }), depsWith(api));
    expect([second.status, second.attempts]).toEqual(["failed", 2]);
    expect(second.reason).toContain("429");
  });

  it("marks the pot empty and frees the job when the credit is gone", async () => {
    const job = await startStep(await jobIn("reserved"), depsWith(fake(finished(), { createFails: creditGoneError() })));
    expect([job.status, job.attempts]).toEqual(["waiting", 0]);
    expect(await emptyUntilOf("pot-1")).toBe("2030-02-01");
    expect(await kinds()).toEqual(["reserve", "release"]);
    expect(await readEmptyUntil(workRoot)).toEqual(new Map([["pot-1", "2030-02-01"]]));
  });

  it("makes no second session when the tick dies between the create and saving its id", async () => {
    // Review Focus 1: the next tick reads only what was saved, finds the session and adopts it.
    const api = fake();
    const create = api.createSession;
    const folder = path.join(queueDir, ID);
    api.createSession = async (params) => {
      const made = await create(params);
      await rename(folder, `${folder}-away`);
      return made;
    };
    await expect(startStep(await jobIn("reserved"), depsWith(api))).rejects.toThrow();
    await rename(`${folder}-away`, folder);

    const saved = await stateOf();
    expect([saved?.status, saved?.sessionId, saved?.startedAt, saved?.runId]).toEqual(["reserved", null, iso(NOW), expect.stringMatching(UUID)]);
    // The session the dead tick made carries the run id it had saved.
    expect(api.platformSessions[0]?.metadata.run).toBe(saved?.runId);
    clock = at(2);
    const job = await startStep(saved!, depsWith(api));
    expect([job.status, job.sessionId, api.created, api.sessions.length]).toEqual(["building", "sesn_1", 1, 1]);
  });

  it("never makes two sessions, however a tick dies around a start", async () => {
    // Before the save of startedAt and runId: nothing was saved and nothing created, so the next tick starts afresh, once.
    const beforeSave = fake();
    const folder = path.join(queueDir, ID);
    const reserved = await jobIn("reserved");
    // The lock check runs just before that save; the folder vanishing there makes the save fail, as a dead tick's would.
    const vanish = async (): Promise<boolean> => {
      await rename(folder, `${folder}-away`);
      return true;
    };
    await expect(startStep(reserved, depsWith(beforeSave, { stillHoldsLock: vanish }))).rejects.toThrow();
    await rename(`${folder}-away`, folder);
    expect([beforeSave.created, beforeSave.sessions.length]).toEqual([0, 0]);
    expect(await stateOf()).toEqual(reserved);
    clock = at(1);
    const fresh = await startStep(reserved, depsWith(beforeSave));
    expect([fresh.status, fresh.sessionId, beforeSave.created]).toEqual(["building", "sesn_1", 1]);
    expect(beforeSave.sessions[0]?.metadata).toEqual({ ...SHIFT_METADATA, run: fresh.runId });

    // Between that save and the create: the job holds a start and a run id, the platform holds nothing.
    await rm(folder, { recursive: true });
    await rm(ledgerFile, { force: true });
    clock = NOW;
    const beforeCreate = fake();
    beforeCreate.createSession = async () => {
      await rename(folder, `${folder}-away`);
      throw new Error("the tick died here");
    };
    await expect(startStep(await jobIn("reserved"), depsWith(beforeCreate))).rejects.toThrow();
    await rename(`${folder}-away`, folder);
    const orphaned = await stateOf();
    expect([orphaned?.status, orphaned?.startedAt, orphaned?.runId]).toEqual(["reserved", iso(NOW), expect.stringMatching(UUID)]);
    // Later ticks only look: nothing for ten minutes, then the reservation goes back with an attempt spent.
    clock = at(2);
    const looking = await startStep(orphaned!, depsWith(beforeCreate));
    expect([looking.status, looking.reason]).toEqual(["reserved", LOOKING]);
    clock = at(11);
    const freed = await startStep(looking, depsWith(beforeCreate));
    expect([freed.status, freed.attempts, freed.runId, beforeCreate.created]).toEqual(["waiting", 1, null, 0]);
    expect(await kinds()).toEqual(["reserve", "release"]);

    // After an unclear create that did make the session: the next tick adopts it by its run id and makes no other.
    await rm(folder, { recursive: true });
    await rm(ledgerFile, { force: true });
    clock = NOW;
    const unclear = fake(finished(), { createFails: new TypeError("terminated") });
    unclear.createdAnyway = true;
    const first = await startStep(await jobIn("reserved"), depsWith(unclear));
    expect([first.status, first.sessionId]).toEqual(["reserved", null]);
    clock = at(2);
    const adopted = await startStep(first, depsWith(unclear));
    expect([adopted.status, adopted.sessionId, unclear.created, unclear.sessions.length]).toEqual(["building", "sesn_1", 1, 1]);
    expect(unclear.sessions[0]?.metadata?.run).toBe(first.runId);
  });

  it("keeps a job reserved after an unclear create that made nothing, then releases it once the lookup has found nothing for ten minutes", async () => {
    const api = fake(finished(), { createFails: new TypeError("terminated") });
    const first = await startStep(await jobIn("reserved"), depsWith(api));
    expect([first.status, first.startedAt === null, first.runId === null]).toEqual(["reserved", false, false]);
    clock = at(10);
    const later = await startStep(first, depsWith(api));
    expect([later.status, later.attempts, later.runId]).toEqual(["waiting", 1, null]);
    expect((await readLedger(ledgerFile)).lines.filter((line) => line.kind === "release")).toHaveLength(1);
    expect(api.created).toBe(0);
  });

  it("stops every other unsettled session that names the job, settles it once at the whole budget, and says so on the board", async () => {
    const api = fake(finished(), { sessions: [listing("sesn_newest", { ...SHIFT_METADATA, run: RUN_ID }), listing("sesn_extra", { ...SHIFT_METADATA, run: EARLIER_RUN })] });
    // The platform reports every session running, so the extra one needs the whole stop: interrupt, polls, archive.
    api.statuses = ["running"];
    const reserved = await startedJob();
    const job = await startStep(reserved, depsWith(api));
    expect([job.status, job.sessionId, api.sessions.length]).toEqual(["building", "sesn_newest", 0]);
    expect([api.interrupts, api.archived]).toEqual([1, ["sesn_extra"]]);
    const ledger = await readLedger(ledgerFile);
    expect(ledger.lines.filter((line) => line.kind === "settle")).toEqual([
      expect.objectContaining({ pot: "pot-1", cycle: CYCLE, sessionId: "sesn_extra", costCents: 450, costKnown: false }),
    ]);
    // The job's own reservation stays open for the session it now follows: its budget plus the extra one's.
    expect(committedCents(ledger, "pot-1", CYCLE)).toBe(900);
    expect(job.history.at(-1)?.note).toContain("sesn_extra");
    expect(await stateOf()).toEqual(job);
    const board = buildBoard({ settings: settings(), jobs: [job], ledger, paused: null, emptyUntil: new Map(), now: clock });
    expect(board.needsYou).toContainEqual(expect.objectContaining({ kind: "alarm", detail: expect.stringContaining("sesn_extra") }));
    expect(board.record.filter((entry) => entry.kind === "alarm")).toHaveLength(1);

    // A look that runs again (a crash before the save) settles nothing twice and adopts the same session.
    const again = await startStep(reserved, depsWith(api));
    expect(again.sessionId).toBe("sesn_newest");
    expect((await readLedger(ledgerFile)).lines.filter((line) => line.kind === "settle")).toHaveLength(1);
  });

  it("gives the reservation back before it marks the pot empty, so a mark that cannot be written spends no attempt", async () => {
    // A file where the marks' folder should be: the mark cannot be written.
    await writeFile(path.join(workRoot, "pots"), "not a folder");
    const reserved = await jobIn("reserved");
    await expect(startStep(reserved, depsWith(fake(finished(), { createFails: creditGoneError() })))).rejects.toThrow();
    expect(await stateOf()).toMatchObject({ status: "waiting", attempts: 0, startedAt: null, pot: null });
    expect(await kinds()).toEqual(["reserve", "release"]);
  });

  it("creates nothing, and saves no start, once the tick's lock is gone", async () => {
    const api = fake();
    const reserved = await jobIn("reserved");
    const job = await startStep(reserved, depsWith(api, { stillHoldsLock: () => Promise.resolve(false) }));
    expect([job.status, job.startedAt, api.created, api.sessions.length]).toEqual(["reserved", null, 0, 0]);
    expect(await stateOf()).toEqual(reserved);
    expect(await kinds()).toEqual(["reserve"]);
  });

  it("uploads before it saves the start, so a failed upload leaves nothing to look for and frees the job with no attempt", async () => {
    const api = fake();
    api.uploadFile = () => Promise.reject(new Error("the files API is away"));
    const job = await startStep(await jobIn("reserved"), depsWith(api));
    expect([job.status, job.startedAt, job.attempts, api.sessions.length]).toEqual(["reserved", null, 0, 0]);
    expect(job.reason).toContain("could not prepare the start");
    expect(await kinds()).toEqual(["reserve"]);
    // Ten minutes after the reservation, still no session: given back, no attempt spent.
    clock = at(10);
    const freed = await startStep(job, depsWith(api));
    expect([freed.status, freed.attempts, freed.startedAt]).toEqual(["waiting", 0, null]);
    expect(await kinds()).toEqual(["reserve", "release"]);
  });

  it("releases at once, with its own reason and an attempt, when the run folder cannot be written before any create is sent", async () => {
    const api = fake();
    const job = await jobIn("reserved");
    // The run folder's parent is a file, so startSession's mkdir of <runDir>/outputs fails before the create.
    await mkdir(path.join(workRoot, "runs"), { recursive: true });
    await writeFile(path.join(workRoot, "runs", ID), "not a folder");
    const first = await startStep(job, depsWith(api));
    // Nothing was sent, so nothing is looked for and nothing waits ten minutes.
    expect([first.status, first.attempts, first.startedAt, first.runId, api.sessions.length, api.listCalls]).toEqual(["waiting", 1, null, null, 0, 0]);
    expect(first.reason).toMatch(/^the start failed on this machine before any create was sent: /u);
    expect(first.reason).not.toContain("may or may not");
    expect(await kinds()).toEqual(["reserve", "release"]);
    expect(await stateOf()).toEqual(first);
  });

  it("never releases a start whose create was sent, though something on this machine fails after it", async () => {
    const api = fake();
    const failingLog = (line: string): void => {
      if (line.startsWith("Session sesn_1 is")) throw new Error("the log cannot be written");
      logs.push(line);
    };
    const first = await startStep(await jobIn("reserved"), depsWith(api, { log: failingLog }));
    // The create went out and made sesn_1: the job stays reserved with its run id, and the next look adopts it.
    expect([first.status, first.sessionId, api.created, await kinds()]).toEqual(["reserved", null, 1, ["reserve"]]);
    clock = at(1);
    const next = await startStep(first, depsWith(api));
    expect([next.status, next.sessionId, api.created]).toEqual(["building", "sesn_1", 1]);
  });

  it("gives a reservation back without starting when its pot has since been held", async () => {
    const api = fake();
    const deps = depsWith(api, { settings: settings([{ ...POT, hold: "paused by hand" }]) });
    const job = await startStep(await jobIn("reserved"), deps);
    expect([job.status, job.attempts, api.sessions.length]).toEqual(["waiting", 0, 0]);
    expect(await kinds()).toEqual(["reserve", "release"]);
  });
});

describe("followStep", () => {
  it("re-attaches after a restart from the saved id alone", async () => {
    // Review Focus 1
    const saved = JSON.parse(JSON.stringify(await buildingJob())) as JobState;
    const api = fake(finished());
    const job = await followStep(saved, depsWith(api));
    expect([job.status, api.sessions.length]).toEqual(["collected", 0]);
    expect(await stateOf()).toEqual(job);
  });

  it("saves what the agent is doing and the asks it denied, denying each once", async () => {
    const api = fake([running("e1"), bash("ask1", "rm -rf /", "ask"), waitingOn("e3", ["ask1"])]);
    const first = await followStep(await buildingJob(), depsWith(api));
    expect([first.status, first.deniedAsks, first.doing?.text]).toEqual(["building", ["ask1"], "rm -rf /"]);
    expect(await stateOf()).toEqual(first);
    const second = await followStep(first, depsWith(api));
    expect(second.deniedAsks).toEqual(["ask1"]);
    expect(api.sent.filter((event) => event.type === "user.tool_confirmation")).toHaveLength(1);
  });

  it("interrupts once at the time limit", async () => {
    const api = fake(runningHistory);
    const early = await followStep(await buildingJob({ startedAt: iso(at(-59)) }), depsWith(api));
    expect([early.interruptedAt, api.interrupts]).toEqual([null, 0]);

    await rm(path.join(queueDir, ID), { recursive: true });
    const once = await followStep(await buildingJob({ startedAt: iso(at(-60)) }), depsWith(api));
    expect([once.status, once.interruptedAt]).toEqual(["building", iso(NOW)]);
    clock = at(2);
    const twice = await followStep(once, depsWith(api));
    expect([twice.status, api.interrupts]).toEqual(["building", 1]);
  });

  it("answers no ask once the time-limit interrupt is sent, as the launcher does, so a denial cannot wake the interrupted agent", async () => {
    const api = fake([running("e1"), bash("ask1", "rm -rf /", "ask"), waitingOn("e3", ["ask1"])]);
    const job = await followStep(await buildingJob({ startedAt: iso(at(-61)), interruptedAt: iso(at(-1)) }), depsWith(api));
    expect([job.status, job.deniedAsks]).toEqual(["building", []]);
    expect(api.sendAttempts.filter((event) => event.type === "user.tool_confirmation")).toEqual([]);
  });

  it("gives up ten minutes after the interrupt, and collects the run as timed out at its whole budget", async () => {
    const api = fake(runningHistory);
    const stillGoing = await followStep(await buildingJob({ startedAt: iso(at(-70)), interruptedAt: iso(at(-9)) }), depsWith(api));
    expect(stillGoing.status).toBe("building");

    await rm(path.join(queueDir, ID), { recursive: true });
    const job = await followStep(await buildingJob({ startedAt: iso(at(-70)), interruptedAt: iso(at(-10)) }), depsWith(api));
    expect(job.status).toBe("collected");
    const collected = await collectStep(job, depsWith(api));
    expect(collected.costCents).toBe(450);
    const record = JSON.parse(await readFile(path.join(job.runDir!, "result.json"), "utf8")) as { result: { timedOut: boolean }; costCents: number; costKnown: boolean };
    expect([record.result.timedOut, record.costCents, record.costKnown]).toEqual([true, 450, false]);
  });

  it("interrupts at the time limit and collects after the grace even when the history can never be read, then counts the run at its whole budget", async () => {
    const api = fake(runningHistory);
    api.listEvents = () => failingEvents(new Error("an event this client cannot read"));
    api.statuses = ["running"];
    const deps = depsWith(api);
    const first = await followStep(await buildingJob({ startedAt: iso(at(-60)) }), deps);
    expect([first.status, first.interruptedAt, api.interrupts]).toEqual(["building", iso(NOW), 1]);
    expect(first.reason).toContain("an event this client cannot read");
    expect(await stateOf()).toEqual(first);

    clock = at(9);
    expect((await followStep(first, deps)).status).toBe("building");
    clock = at(10);
    const collected = await followStep(first, deps);
    expect(collected.status).toBe("collected");

    clock = at(12);
    const done = await collectStep(collected, deps);
    expect([done.status, done.costCents]).toEqual(["thrown-out", 450]);
    expect(done.reason).toContain("history");
    // Collect stopped it: interrupted again, given its polls, archived.
    expect([api.interrupts, api.archived]).toEqual([2, ["sesn_1"]]);
    expect((await readLedger(ledgerFile)).lines.filter((line) => line.kind === "settle")).toEqual([
      expect.objectContaining({ sessionId: "sesn_1", costCents: 450, costKnown: false }),
    ]);
    expect(await stateOf()).toEqual(done);
    // A collect run again (a crash before the save) settles once.
    await collectStep(collected, deps);
    expect(await kinds()).toEqual(["reserve", "settle"]);
  });

  it("keeps a collected job, and settles nothing, while its history fails on an outside failure, even past the grace", async () => {
    const api = fake(runningHistory);
    api.listEvents = () => failingEvents(connectionLost());
    const job = await collectStep(await collectedJob({ startedAt: iso(at(-90)), interruptedAt: iso(at(-30)) }), depsWith(api));
    expect([job.status, job.costCents]).toEqual(["collected", null]);
    expect(job.reason).toContain("Connection error.");
    expect(await kinds()).toEqual(["reserve"]);
  });

  it.each([
    ["a dropped connection", connectionLost],
    ["an overloaded server", overloaded],
    ["any other error", () => new Error("disk full")],
  ])("keeps a building job where it is through %s, recording it", async (_name, error) => {
    const api = fake();
    const thrown = error();
    api.listEvents = () => failingEvents(thrown);
    const job = await followStep(await buildingJob(), depsWith(api));
    expect([job.status, job.sessionId, job.attempts]).toEqual(["building", "sesn_1", 0]);
    expect(job.reason).toContain(thrown.message);
    expect(await stateOf()).toEqual(job);
    expect(logs.join("\n")).toContain(thrown.message);
  });
});

describe("collectStep", () => {
  it("makes a finished, reviewed job ready, settling at the platform's figure and keeping the record", async () => {
    const job = await collectStep(await collectedJob(), depsWith(fake()));
    expect([job.status, job.costCents, job.reason]).toEqual(["ready", 287, null]);
    expect(await stateOf()).toEqual(job);
    const settle = (await readLedger(ledgerFile)).lines[1];
    expect(settle).toMatchObject({
      kind: "settle",
      pot: "pot-1",
      cycle: CYCLE,
      job: ID,
      sessionId: "sesn_1",
      costCents: 287,
      costKnown: true,
      model: "claude-opus-5-5",
      requests: 2,
      inputTokens: 110 + 3000 + 200,
      outputTokens: 55,
    });
    const record = JSON.parse(await readFile(path.join(job.runDir!, "result.json"), "utf8")) as Record<string, unknown>;
    expect(Object.keys(record).sort()).toEqual(["costCents", "costKnown", "result", "review"]);
    expect(record).toMatchObject({ costCents: 287, costKnown: true, review: { verdict: "ready-for-review" }, result: { sessionId: "sesn_1" } });
    expect(await readFile(path.join(job.runDir!, "review.md"), "utf8")).toContain("READY FOR REVIEW");
  });

  it("settles at the platform's figure and clears the reserve", async () => {
    await collectStep(await collectedJob(), depsWith(fake(finished(), { listCostCents: 37 })));
    expect(committedCents(await readLedger(ledgerFile), "pot-1", "2030-01-01")).toBe(37);
  });

  it("settles at the whole budget when the platform gives no figure", async () => {
    const job = await collectStep(await collectedJob(), depsWith(fake(finished(), { listCostCents: null })));
    expect((await readLedger(ledgerFile)).lines[1]).toMatchObject({ kind: "settle", costCents: 450, costKnown: false });
    expect(job.costCents).toBe(450);
  });

  it("books the run as soon as the platform's figure is read, before any download, whether a download then stalls, fails or finishes", async () => {
    for (const ending of ["stalls past its deadline", "fails", "finishes"] as const) {
      await rm(path.join(queueDir, ID), { recursive: true, force: true });
      await rm(ledgerFile, { force: true });
      const api = fake();
      let entered: () => void = () => undefined;
      const atDownload = new Promise<void>((resolve) => {
        entered = resolve;
      });
      let finish: (error: Error | null) => void = () => undefined;
      // diff.patch's download stays open until the test has read the ledger.
      api.downloadGate = (name) =>
        name !== "diff.patch"
          ? Promise.resolve()
          : new Promise<void>((resolve, reject) => {
              finish = (error) => {
                if (error === null) resolve();
                else reject(error);
              };
              entered();
            });
      const collecting = collectStep(await collectedJob(), depsWith(api));
      await atDownload;
      // The download is still open, and the settle is already in the ledger, at the platform's figure, with the run's use.
      expect(await settles(), ending).toEqual([
        expect.objectContaining({ job: ID, sessionId: "sesn_1", costCents: 287, costKnown: true, requests: 2, inputTokens: 110 + 3000 + 200, outputTokens: 55 }),
      ]);
      finish(ending === "stalls past its deadline" ? new OutputTimeoutError(DOWNLOAD_TIMEOUT_MS) : ending === "fails" ? new Error("connection reset while downloading") : null);
      const job = await collecting;
      if (ending === "fails") {
        // The job stays collected and is tried again; its booking stands.
        expect([job.status, job.reason], ending).toEqual(["collected", expect.stringContaining("connection reset while downloading")]);
      } else {
        expect([job.status, job.costCents], ending).toEqual([ending === "finishes" ? "ready" : "thrown-out", 287]);
      }
      expect(await settles(), ending).toHaveLength(1);
    }
  });

  it("books nothing twice when a tick dies between the booking and the downloads", async () => {
    const collected = await collectedJob();
    const folder = path.join(queueDir, ID);
    const dies = fake();
    // The tick dies while it downloads, after the booking: the job's folder goes, so not even its reason is saved.
    dies.downloadGate = async () => {
      await rename(folder, `${folder}-away`);
      throw new Error("the tick died while downloading");
    };
    await expect(collectStep(collected, depsWith(dies))).rejects.toThrow();
    await rename(`${folder}-away`, folder);
    expect(await kinds()).toEqual(["reserve", "settle"]);
    expect(await stateOf()).toEqual(collected);
    // The next tick collects again from what was saved. The platform's figure now reads differently; the booking stands.
    clock = at(2);
    const done = await collectStep(collected, depsWith(fake(finished(), { listCostCents: 300 })));
    expect([done.status, done.costCents]).toEqual(["ready", 287]);
    expect(await kinds()).toEqual(["reserve", "settle"]);
    const record = JSON.parse(await readFile(path.join(done.runDir!, "result.json"), "utf8")) as { costCents: number; costKnown: boolean };
    expect([record.costCents, record.costKnown]).toEqual([287, true]);
  });

  it("settles nothing, and keeps the reservation, when the platform's totals cannot be read; the next tick books them", async () => {
    const api = fake();
    // The stop's own reads answer; the totals read after it does not.
    const retrieve = api.retrieveSession;
    let reads = 0;
    api.retrieveSession = () => {
      reads += 1;
      return reads === 2 ? Promise.reject(new Error("status unavailable")) : retrieve();
    };
    const kept = await collectStep(await collectedJob(), depsWith(api));
    expect([kept.status, kept.reason]).toEqual(["collected", expect.stringContaining("status unavailable")]);
    expect(await kinds()).toEqual(["reserve"]);
    expect(committedCents(await readLedger(ledgerFile), "pot-1", CYCLE)).toBe(450);
    expect(api.downloads).toEqual([]);
    const done = await collectStep(kept, depsWith(api));
    expect([done.status, done.costCents]).toEqual(["ready", 287]);
    expect(await kinds()).toEqual(["reserve", "settle"]);
  });

  it("settles once when a crash makes the collect run twice", async () => {
    const job = await collectedJob();
    await collectStep(job, depsWith(fake()));
    await collectStep(job, depsWith(fake()));
    expect(await kinds()).toEqual(["reserve", "settle"]);
    expect(committedCents(await readLedger(ledgerFile), "pot-1", CYCLE)).toBe(287);
  });

  it("holds a sensitive job instead of making it ready", async () => {
    expect((await collectStep(await collectedJob({ sensitive: true }), depsWith(fake()))).status).toBe("held");
  });

  it("raises a job marked safe to sensitive, and holds it, when its patches touch a sensitive path", async () => {
    const limits = "packages/api/src/services/session-limits.ts";
    const touching = await patchFixture(path.join(root, "touching"), [{ ...FIX, write: { ...FIX.write, [limits]: "export const MAX_OPEN = 4;\n" } }]);
    const deps = depsWith(fake(happyEvents(touching), {}, outputsOf(touching)), { settings: { ...settings(), repoUrl: touching.url } });
    const job = await collectStep(await collectedJob({ baseSha: touching.base, sensitive: false }), deps);
    expect([job.status, job.sensitive]).toEqual(["held", true]);
    expect(job.reason).toContain(limits);
    expect(await stateOf()).toEqual(job);
  });

  it("throws out, through the launcher's own review, a run that changes a path the review newly protects or adds a package.json install script", async () => {
    const manifest = (scripts: Readonly<Record<string, string>>): string => `${JSON.stringify({ name: "fixture", private: true, scripts }, null, 2)}\n`;
    const cases: readonly { readonly name: string; readonly write: Readonly<Record<string, string>>; readonly base: Readonly<Record<string, string>>; readonly reason: string }[] = [
      { name: "npmrc", write: { ".npmrc": "ignore-scripts=false\n" }, base: BASE_FILES, reason: "protected path changed: .npmrc (npm config)" },
      {
        name: "install",
        write: { "package.json": manifest({ test: "vitest run", postinstall: "node ./x.mjs" }) },
        base: { ...BASE_FILES, "package.json": manifest({ test: "vitest run" }) },
        reason: "package.json: adds scripts.postinstall, which pnpm runs on install",
      },
    ];
    for (const { name, write, base, reason } of cases) {
      const fixture = await patchFixture(path.join(root, name), [{ ...FIX, write: { ...FIX.write, ...write } }], { baseFiles: base });
      const deps = depsWith(fake(happyEvents(fixture), {}, outputsOf(fixture)), { settings: { ...settings(), repoUrl: fixture.url } });
      const job = await collectStep(await collectedJob({ baseSha: fixture.base }), deps);
      expect([job.status, job.reason], name).toEqual(["thrown-out", expect.stringContaining(reason)]);
      await rm(path.join(queueDir, ID), { recursive: true });
    }
  });

  it("throws out, through the launcher's own review, a series that adds a package.json install script in one commit and takes it out in the next", async () => {
    // Every commit stays in the branch's history, where a checkout of it installs what it holds.
    const manifest = (scripts: Readonly<Record<string, string>>): string => `${JSON.stringify({ name: "fixture", private: true, scripts }, null, 2)}\n`;
    const fixture = await patchFixture(
      path.join(root, "added-then-removed"),
      [
        { ...FIX, write: { ...FIX.write, "package.json": manifest({ test: "vitest run", postinstall: "node ./x.mjs" }) } },
        { subject: "Tidy the manifest", write: { "package.json": manifest({ test: "vitest run" }) } },
      ],
      { baseFiles: { ...BASE_FILES, "package.json": manifest({ test: "vitest run" }) } },
    );
    const deps = depsWith(fake(happyEvents(fixture), {}, outputsOf(fixture)), { settings: { ...settings(), repoUrl: fixture.url } });
    const job = await collectStep(await collectedJob({ baseSha: fixture.base }), deps);
    expect([job.status, job.reason]).toEqual(["thrown-out", expect.stringContaining("package.json: adds scripts.postinstall, which pnpm runs on install, after ")]);
  });

  it("throws out a job whose defect is no longer there", async () => {
    const job = await collectStep(await collectedJob(), depsWith(fake(finished(), { outputs: { "precondition.json": '{"ok":false}' } })));
    expect([job.status, job.reason]).toEqual(["thrown-out", "the defect is no longer there"]);
  });

  it("does not throw out a job whose precondition held", async () => {
    const job = await collectStep(await collectedJob(), depsWith(fake(finished(), { outputs: { "precondition.json": '{"ok":true}' } })));
    expect(job.status).toBe("ready");
  });

  it("throws out a job whose review rejects it, giving the review's reasons", async () => {
    const files = { "diff.patch": "", "report.md": "## Summary\nNothing.\n", "precondition.json": '{"ok":true}' };
    const job = await collectStep(await collectedJob(), depsWith(fake(finished(), {}, files)));
    expect([job.status, job.reason]).toEqual(["thrown-out", "no format-patch files came back; diff.patch is empty"]);
  });

  it("throws out a job whose run left no precondition.json, as the launcher's review does for a brief with a precondition", async () => {
    const { "precondition.json": _left, ...files } = outputsOf(happy);
    const job = await collectStep(await collectedJob(), depsWith(fake(finished(), {}, files)));
    expect(job.status).toBe("thrown-out");
    expect(job.reason).toContain("left no precondition.json");
  });

  it.each([
    ["a dropped connection", connectionLost],
    ["an overloaded server", overloaded],
  ])("keeps a collected job where it is through %s, and settles nothing", async (_name, error) => {
    const api = fake();
    api.retrieveSession = () => Promise.reject(error());
    const job = await collectStep(await collectedJob(), depsWith(api));
    expect([job.status, job.attempts, job.costCents]).toEqual(["collected", 0, null]);
    expect(job.reason).not.toBeNull();
    expect(await stateOf()).toEqual(job);
    expect(await kinds()).toEqual(["reserve"]);
  });

  it("stops a session the platform still reports running, archives it, and counts it at its whole budget", async () => {
    // The launcher's stop, run by collect: interrupted again, a few status reads, then archived.
    const api = fake();
    api.statuses = ["running"];
    const job = await collectStep(await collectedJob(), depsWith(api));
    expect([api.interrupts, api.archived]).toEqual([1, ["sesn_1"]]);
    // The stop's first read and its three polls (a tick waits on them), then finishSession's totals.
    expect(api.statusReads).toBe(1 + 3 + 1);
    expect([job.status, job.costCents]).toEqual(["thrown-out", 450]);
    expect(job.reason).toContain("so it was archived; its cost is counted at the whole budget");
    expect((await readLedger(ledgerFile)).lines[1]).toMatchObject({ kind: "settle", costCents: 450, costKnown: false });
    const record = JSON.parse(await readFile(path.join(job.runDir!, "result.json"), "utf8")) as { result: Record<string, unknown> };
    expect(record.result).toMatchObject({ status: "running", stopped: false, archived: true, runningAfterFinish: true, stopInterrupted: true });
  });

  it("counts a session the platform will not archive while it runs at its whole budget, never as stopped, and throws the job out", async () => {
    // The platform refuses to archive a running session (#462 found it): the stop's archive fails every time.
    const api = fake();
    api.statuses = ["running"];
    api.failArchive = true;
    const job = await collectStep(await collectedJob(), depsWith(api));
    expect([api.interrupts, api.archived]).toEqual([1, []]);
    expect([job.status, job.costCents]).toEqual(["thrown-out", 450]);
    expect(job.reason).toContain("the session had not stopped when the launcher stopped following it; its cost is counted at the whole budget");
    expect(await settles()).toEqual([expect.objectContaining({ job: ID, sessionId: "sesn_1", costCents: 450, costKnown: false })]);
    const record = JSON.parse(await readFile(path.join(job.runDir!, "result.json"), "utf8")) as { result: Record<string, unknown> };
    expect(record.result).toMatchObject({ status: "running", stopped: false, archived: false, stopInterrupted: true });
  });

  it("answers no ask while it collects, so a confirmation cannot wake a session waiting on one", async () => {
    const api = fake([running("e1"), bash("ask1", "rm -rf /", "ask"), waitingOn("e3", ["ask1"])]);
    const job = await collectStep(await collectedJob({ interruptedAt: iso(at(-11)) }), depsWith(api));
    expect(api.sent.filter((event) => event.type === "user.tool_confirmation")).toHaveLength(0);
    expect([api.interrupts, job.status, job.costCents]).toEqual([0, "thrown-out", 450]);
  });

  it("still settles a job that holds no base, and throws it out because its patches cannot be read", async () => {
    const job = await collectStep(await collectedJob({ baseSha: null }), depsWith(fake()));
    expect([job.status, job.reason, job.costCents]).toEqual(["thrown-out", "the job holds no base commit, so its patches cannot be read", 287]);
    expect(await kinds()).toEqual(["reserve", "settle"]);
  });

  it("books the session before the review, and keeps the job, with the same reason every tick, while the base cannot be fetched", async () => {
    const away = depsWith(fake(), { settings: { ...settings(), repoUrl: unreachable() } });
    const job = await collectStep(await collectedJob(), away);
    expect([job.status, job.attempts, job.costCents]).toEqual(["collected", 0, null]);
    expect(job.reason).toMatch(/tried again next tick: outside failure: the base could not be fetched to read the patches: fatal: /u);
    expect(job.reason).not.toMatch(/credit-runner-base-/u);
    expect(await kinds()).toEqual(["reserve", "settle"]);
    // A tick later, still away: the reason reads the same, so the state file is not written again.
    clock = at(2);
    const still = await collectStep(job, away);
    expect(still.reason).toBe(job.reason);
    expect((await stateOf())?.updatedAt).toBe(job.updatedAt);
    const again = await collectStep(job, depsWith(fake()));
    expect([again.status, again.costCents]).toEqual(["ready", 287]);
    expect(await kinds()).toEqual(["reserve", "settle"]);
  });

  it("keeps the job when git cannot fetch the base's blobs while it checks the patches, rather than calling them unappliable", async () => {
    // A base blob missing from the repository: the trees arrive, the lazy blob fetch under `git apply --check` fails.
    const blip = await patchFixture(path.join(root, "blip"), [FIX]);
    const origin = fileURLToPath(blip.url);
    const blob = gitIn(origin, "rev-parse", `${blip.base}:${PAGE_CHECK}`);
    const object = path.join(origin, ".git", "objects", blob.slice(0, 2), blob.slice(2));
    await rename(object, `${object}.away`);
    const deps = depsWith(fake(happyEvents(blip), {}, outputsOf(blip)), { settings: { ...settings(), repoUrl: blip.url } });
    const job = await collectStep(await collectedJob({ baseSha: blip.base }), deps);
    expect([job.status, job.costCents]).toEqual(["collected", null]);
    expect(job.reason).toContain("outside failure: the base could not be fetched to read the patches");
    expect(job.reason).not.toContain("do not apply");
    expect(await kinds()).toEqual(["reserve", "settle"]);

    await rename(`${object}.away`, object);
    const again = await collectStep(job, deps);
    expect([again.status, again.costCents]).toEqual(["ready", 287]);
  });

  it("needs no base when the verdict does not rest on the review: a gone defect, or no patches at all", async () => {
    const gone = depsWith(fake(finished(), { outputs: { "precondition.json": '{"ok":false}' } }), { settings: { ...settings(), repoUrl: unreachable() } });
    const defect = await collectStep(await collectedJob(), gone);
    expect([defect.status, defect.reason]).toEqual(["thrown-out", "the defect is no longer there"]);

    await rm(path.join(queueDir, ID), { recursive: true });
    const empty = depsWith(fake(finished(), {}, { "diff.patch": "", "report.md": "## Summary\nNothing.\n", "precondition.json": '{"ok":true}' }), {
      settings: { ...settings(), repoUrl: unreachable() },
    });
    const nothing = await collectStep(await collectedJob(), empty);
    expect([nothing.status, nothing.reason]).toEqual(["thrown-out", "no format-patch files came back; diff.patch is empty"]);
  });

  it("carries the ledger's figure when a collect is retried after its settle", async () => {
    const first = await collectStep(await collectedJob(), depsWith(fake(), { settings: { ...settings(), repoUrl: unreachable() } }));
    expect(first.status).toBe("collected");
    // The platform's figure reads differently on the retry; the session was booked at the first one.
    const second = await collectStep(first, depsWith(fake(finished(), { listCostCents: 300 })));
    expect([second.status, second.costCents]).toEqual(["ready", 287]);
    const record = JSON.parse(await readFile(path.join(second.runDir!, "result.json"), "utf8")) as { costCents: number; costKnown: boolean };
    expect([record.costCents, record.costKnown]).toEqual([287, true]);
    expect(await readFile(path.join(second.runDir!, "review.md"), "utf8")).toContain("$2.87");
    expect(await kinds()).toEqual(["reserve", "settle"]);
  });
});

describe("the tick's sweep of sessions no job holds", () => {
  const POT2: Pot = { ...POT, id: "pot-2", label: "Pot two", keyFile: "pot-2.key" };
  const sweep = (api: FakeApi, jobs: readonly JobState[], over: Partial<SweepInput> = {}, deps: Partial<StepDeps> = {}) =>
    sweepUnheldSessions({ jobs, unreadable: [], pots: [POT], ...over }, depsWith(api, deps));

  it("stops and books an earlier attempt's session listed too late for its look, once a later create has succeeded (the review's probe P1)", async () => {
    const api = fake(finished(), { createFails: new TypeError("terminated") });
    api.createdAnyway = true;
    const first = await startStep(await jobIn("reserved"), depsWith(api));
    // The platform made sesn_1 at NOW, but does not list it for the next ten minutes.
    const hidden = api.platformSessions.splice(0, api.platformSessions.length);
    clock = at(10);
    const freed = await startStep(first, depsWith(api));
    expect([freed.status, freed.attempts]).toEqual(["waiting", 1]);
    api.platformSessions.push(...hidden);
    clock = at(12);
    const reserved = await reserveStep(freed, depsWith(api), await readLedger(ledgerFile), new Map(), new Map());
    api.createError = null;
    const building = await startStep(reserved, depsWith(api));
    expect([building.status, building.sessionId]).toEqual(["building", "sesn_2"]);
    // The tick's sweep after its start pass: sesn_1 carries attempt one's run id, and no job holds it.
    api.statuses = ["running"];
    expect(await sweep(api, [building])).toEqual([{ sessionId: "sesn_1", pot: "pot-1", job: ID, costCents: 450 }]);
    expect([api.archived, api.interrupts]).toEqual([["sesn_1"], 1]);
    expect(await settles()).toEqual([expect.objectContaining({ pot: "pot-1", cycle: CYCLE, job: `${ID}:extra-session`, sessionId: "sesn_1", costCents: 450, costKnown: false })]);
    // The live reservation stays open beside the booking.
    expect(committedCents(await readLedger(ledgerFile), "pot-1", CYCLE)).toBe(900);

    // Collect books sesn_2 under the job; a later sweep books nothing twice.
    api.statuses = ["idle"];
    const collected = { ...building, status: "collected" as const, baseSha: happy.base };
    await saveJob(queueDir, collected);
    clock = at(80);
    await collectStep(collected, depsWith(api));
    expect(await sweep(api, [await stateOf() ?? collected])).toEqual([]);
    expect((await settles()).map((line) => [line.job, line.kind === "settle" ? line.sessionId : null])).toEqual([
      [`${ID}:extra-session`, "sesn_1"],
      [ID, "sesn_2"],
    ]);
  });

  it("stops and books it while a later unclear create's look lists from too late to see it (the review's probe P1b)", async () => {
    const api = fake(finished(), { createFails: new TypeError("terminated") });
    api.createdAnyway = true;
    const first = await startStep(await jobIn("reserved"), depsWith(api));
    const hidden = api.platformSessions.splice(0, api.platformSessions.length);
    clock = at(10);
    const freed = await startStep(first, depsWith(api));
    api.platformSessions.push(...hidden);
    clock = at(12);
    const reserved = await reserveStep(freed, depsWith(api), await readLedger(ledgerFile), new Map(), new Map());
    api.createdAnyway = false;
    const second = await startStep(reserved, depsWith(api));
    expect(second.status).toBe("reserved");
    clock = at(14);
    const looking = await startStep(second, depsWith(api));
    // The look listed from two minutes in, after sesn_1 was made; the sweep lists from a day before the oldest job.
    expect(api.listedSince.at(-1)).toBe(iso(at(2)));
    expect(await sweep(api, [looking])).toEqual([{ sessionId: "sesn_1", pot: "pot-1", job: ID, costCents: 450 }]);
    expect(api.listedSince.at(-1)).toBe(iso(new Date(NOW.getTime() - SWEEP_LOOK_BACK_MS)));
    clock = at(23);
    const failed = await startStep(looking, depsWith(api));
    expect([failed.status, failed.attempts]).toEqual(["failed", 2]);
    expect(await settles()).toEqual([expect.objectContaining({ job: `${ID}:extra-session`, sessionId: "sesn_1", costCents: 450, costKnown: false })]);
  });

  it("books a requeued job's earlier session as an extra, so the live reservation stays whole beside it", async () => {
    // The first attempt was collected and booked, then thrown out because master moved, requeued, reserved again and started.
    const job = await jobIn("building", {
      ...runFields({ sessionId: "sesn_live", runId: RUN_ID }),
      attempts: 1,
      history: [
        { at: iso(at(-90)), status: "waiting", note: "admitted" },
        { at: iso(at(-40)), status: "thrown-out", note: "master moved under it" },
        { at: iso(at(-40)), status: "waiting", note: "queued once more: master moved under it, so it starts again from a fresh base" },
        { at: iso(at(-20)), status: "building", note: "session sesn_live started in pot-1" },
      ],
    });
    const api = fake(finished(), {
      sessions: [listing("sesn_live", { ...SHIFT_METADATA, run: RUN_ID }), listing("sesn_late", { ...SHIFT_METADATA, run: EARLIER_RUN })],
      listCostCents: 150,
    });
    expect(await sweep(api, [job])).toEqual([{ sessionId: "sesn_late", pot: "pot-1", job: ID, costCents: 450 }]);
    expect(api.archived).not.toContain("sesn_live");
    // The whole live budget (its reserve, still open) plus the swept booking at the most it could have spent.
    expect(committedCents(await readLedger(ledgerFile), "pot-1", CYCLE)).toBe(450 + 450);
  });

  it("sweeps a session in another pot than the one its job now holds, booked in that pot's current cycle", async () => {
    const job = await jobIn("reserved", { pot: "pot-2" });
    const near = fake();
    const far = fake(finished(), { sessions: [listing("sesn_far", { ...SHIFT_METADATA, run: EARLIER_RUN })] });
    const apiFor = (pot: Pot): Promise<FakeApi> => Promise.resolve(pot.id === "pot-1" ? far : near);
    const swept = await sweepUnheldSessions({ jobs: [job], unreadable: [], pots: [POT, POT2] }, depsWith(near, { apiFor, settings: settings([POT, POT2]) }));
    expect(swept).toEqual([{ sessionId: "sesn_far", pot: "pot-1", job: ID, costCents: 450 }]);
    expect(await settles()).toEqual([expect.objectContaining({ pot: "pot-1", cycle: CYCLE, job: `${ID}:extra-session`, sessionId: "sesn_far" })]);
    expect(near.archived).toEqual([]);
  });

  it("keeps to its own lane, as the launcher's startup check keeps to the launcher's: each passes the other's sessions by", async () => {
    // One platform listing both lanes' sessions, none booked in either ledger. LAUNCHER_SESSION is listed first too.
    const launcher = listing("sesn_launcher", { lane: "sandbox", job: "trial-1", task: "x", run: "run-launcher" });
    const night = listing("sesn_night", { lane: "shift", job: "gone-job", task: "gone-job", run: EARLIER_RUN });
    const api = fake(finished(), { sessions: [launcher, night] });
    api.statuses = ["running"];
    const unbooked = await unbookedSessions(api, path.join(root, "launcher-ledger.jsonl"), "sandbox", NOW);
    expect(unbooked.sessions.map((session) => session.id)).toEqual(["sesn_other", "sesn_launcher"]);
    expect((await sweep(api, [])).map((swept) => swept.sessionId)).toEqual(["sesn_night"]);
    // Only the shift's own session was interrupted, archived and booked.
    expect([api.interrupts, api.archived]).toEqual([1, ["sesn_night"]]);
    expect((await settles()).map((line) => (line.kind === "settle" ? line.sessionId : null))).toEqual(["sesn_night"]);
  });

  it("leaves alone a held session, a looking start's own, one naming an unreadable job folder, and every other lane's", async () => {
    const building = await jobIn("building", runFields({ sessionId: "sesn_held", runId: BUILDING_RUN }));
    const looking: JobState = { ...building, id: "fix-looking", status: "reserved", sessionId: null, runId: RUN_ID, startedAt: iso(at(-3)) };
    const api = fake(finished(), {
      sessions: [
        listing("sesn_held", { ...SHIFT_METADATA, run: BUILDING_RUN }),
        listing("sesn_looking", { lane: "shift", job: "fix-looking", task: "fix-looking", run: RUN_ID }),
        listing("sesn_unread", { lane: "shift", job: "fix-unread", task: "fix-unread", run: EARLIER_RUN }),
        listing("sesn_trial", { lane: "trial", job: "frames-trial" }),
      ],
    });
    api.statuses = ["running"];
    expect(await sweep(api, [building, looking], { unreadable: ["fix-unread"] })).toEqual([]);
    expect([api.interrupts, api.archived, await settles()]).toEqual([0, [], []]);
    expect(logs).toContain("sweep: session sesn_unread in pot-1 names job fix-unread, whose state cannot be read; left alone");
  });

  it("books a session whose job is not in the queue at its own budget when the platform reports one, else at the highest a brief may ask", async () => {
    const api = fake(finished(), { sessions: [listing("sesn_gone", { lane: "shift", job: "gone-job", task: "gone-job", run: EARLIER_RUN })] });
    expect(await sweep(api, [])).toEqual([{ sessionId: "sesn_gone", pot: "pot-1", job: "gone-job", costCents: 5000 }]);
    const reporting = fake(finished(), { sessions: [listing("sesn_budgeted", { lane: "shift", job: "gone-job", task: "gone-job", run: EARLIER_RUN })] });
    reporting.sessionBudget = { type: "limit", max_list_cost: { amount: "700", currency: "USD" } };
    expect(await sweep(reporting, [])).toEqual([{ sessionId: "sesn_budgeted", pot: "pot-1", job: "gone-job", costCents: 700 }]);
    // A budget the platform reports in a form it cannot be read in (not whole cents in USD) counts as none: the highest a brief may ask.
    const odd = fake(finished(), { sessions: [listing("sesn_odd", { lane: "shift", job: "gone-job", task: "gone-job", run: EARLIER_RUN })] });
    odd.sessionBudget = { type: "limit", max_list_cost: { amount: "700.5", currency: "USD" } };
    expect(await sweep(odd, [])).toEqual([{ sessionId: "sesn_odd", pot: "pot-1", job: "gone-job", costCents: 5000 }]);
  });

  it("counts a session the platform will not archive while it runs at the most it could have spent, says it was not confirmed stopped, and books it once", async () => {
    // The platform refuses to archive a running session (#462 found it): the stop's archive fails every time.
    const api = fake(finished(), { sessions: [listing("sesn_running", { lane: "shift", job: "gone-job", task: "gone-job", run: EARLIER_RUN })] });
    api.statuses = ["running"];
    api.failArchive = true;
    expect(await sweep(api, [])).toEqual([{ sessionId: "sesn_running", pot: "pot-1", job: "gone-job", costCents: 5000 }]);
    expect([api.interrupts, api.archived]).toEqual([1, []]);
    expect(logs.some((line) => line.includes("session sesn_running not confirmed stopped (") && line.includes("archive failed"))).toBe(true);
    expect(await settles()).toEqual([expect.objectContaining({ job: "gone-job:extra-session", sessionId: "sesn_running", costCents: 5000, costKnown: false })]);
    expect(await sweep(api, [])).toEqual([]);
    expect(await settles()).toHaveLength(1);
  });

  it("lists from a day before the last full sweep, so a shift that was off longer reaches back to where it left off", async () => {
    const job = await waitingJob();
    const api = fake();
    await sweep(api, [job]);
    // Before the first, from a day before the oldest job in the queue.
    expect(api.listedSince.at(-1)).toBe(iso(new Date(NOW.getTime() - SWEEP_LOOK_BACK_MS)));
    expect(JSON.parse(await readFile(path.join(workRoot, SWEEP_FILE), "utf8"))).toEqual({ "pot-1": iso(NOW) });
    // Three days off: the next sweep reaches a day before the last one that succeeded.
    clock = at(3 * 24 * 60);
    await sweep(api, [job]);
    expect(api.listedSince.at(-1)).toBe(iso(new Date(NOW.getTime() - SWEEP_LOOK_BACK_MS)));
    expect(JSON.parse(await readFile(path.join(workRoot, SWEEP_FILE), "utf8"))).toEqual({ "pot-1": iso(clock) });
  });

  it("changes nothing when its listing or its client fails, and stops nothing once the tick has lost its lock", async () => {
    const job = await jobIn("building", runFields({ sessionId: "sesn_live", runId: RUN_ID }));
    const unheld = (): FakeApi => fake(finished(), { sessions: [listing("sesn_late", { ...SHIFT_METADATA, run: EARLIER_RUN })] });
    const before = await readFile(ledgerFile, "utf8");
    const failing = unheld();
    failing.listFailures = 1;
    expect(await sweep(failing, [job])).toEqual([]);
    expect(await sweep(unheld(), [job], {}, { apiFor: () => Promise.reject(new Error("the key file cannot be used")) })).toEqual([]);
    const lockLost = unheld();
    expect(await sweep(lockLost, [job], {}, { stillHoldsLock: () => Promise.resolve(false) })).toEqual([]);
    expect([failing.interrupts, failing.archived, lockLost.interrupts, lockLost.archived]).toEqual([0, [], 0, []]);
    expect(await readFile(ledgerFile, "utf8")).toBe(before);
    expect(await stateOf()).toEqual(job);
    await expect(readFile(path.join(workRoot, SWEEP_FILE), "utf8")).rejects.toThrow();
    expect(logs.filter((line) => line.startsWith("sweep: could not sweep pot-1"))).toHaveLength(2);
    expect(logs).toContain("sweep: this tick no longer holds the lock, so it stops nothing more");
  });

  it("never moves its look-back past a session it left alone for an unreadable job folder, so a day later it still books that session (the review's PROBE-A)", async () => {
    const api = fake();
    api.earlierSessions.push({ id: "sesn_orphan", status: "running", metadata: { lane: "shift", job: "fix-unread", task: "fix-unread", run: EARLIER_RUN }, createdAt: iso(NOW) });
    api.statuses = ["running"];
    expect(await sweep(api, [], { unreadable: ["fix-unread"] })).toEqual([]);
    clock = at(25 * 60);
    expect(await sweep(api, [], { unreadable: ["fix-unread"] })).toEqual([]);
    clock = at(26 * 60);
    // The folder is mended or removed: no job in the queue holds the session now.
    expect(await sweep(api, [])).toEqual([{ sessionId: "sesn_orphan", pot: "pot-1", job: "fix-unread", costCents: 5000 }]);
    expect(api.listedSince.at(-1)).toBe(iso(new Date(NOW.getTime() - SWEEP_LOOK_BACK_MS)));
    expect([api.interrupts, api.archived]).toEqual([1, ["sesn_orphan"]]);
    expect(await settles()).toEqual([expect.objectContaining({ job: "fix-unread:extra-session", sessionId: "sesn_orphan", costCents: 5000, costKnown: false })]);
    // With nothing left alone, the look-back moves on.
    expect(JSON.parse(await readFile(path.join(workRoot, SWEEP_FILE), "utf8"))).toEqual({ "pot-1": iso(clock) });
  });

  it("keeps its look-back at the start of a job that holds its session unsettled for over a day, so the session is booked once the job leaves the queue", async () => {
    // A collected job whose platform totals could not be read for a day: its session is held, unsettled.
    const job = await jobIn("collected", runFields({ sessionId: "sesn_held", runId: RUN_ID }));
    const api = fake();
    api.earlierSessions.push({ id: "sesn_held", status: "idle", metadata: { ...SHIFT_METADATA, run: RUN_ID }, createdAt: job.startedAt ?? iso(NOW) });
    expect(await sweep(api, [job])).toEqual([]);
    clock = at(25 * 60);
    expect(await sweep(api, [job])).toEqual([]);
    clock = at(26 * 60);
    // A person removes the job's folder.
    expect(await sweep(api, [])).toEqual([{ sessionId: "sesn_held", pot: "pot-1", job: ID, costCents: 5000 }]);
    // It listed from no later than the job's earliest time less the platform's clock slack.
    expect(api.listedSince.at(-1)).toBe(iso(at(-40)));
  });

  it("leaves alone, for the rest of the tick, a session a start made in it, though the job's save after the create failed, so the next look adopts it (the review's PROBE-F)", async () => {
    const api = fake();
    const create = api.createSession;
    const folder = path.join(queueDir, ID);
    api.createSession = async (params) => {
      const made = await create(params);
      await rename(folder, `${folder}-away`);
      return made;
    };
    const reserved = await jobIn("reserved");
    const madeThisTick = { runIds: new Set<string>(), sessionIds: new Set<string>() };
    await expect(startStep(reserved, depsWith(api, { madeThisTick }))).rejects.toThrow();
    await rename(`${folder}-away`, folder);
    // The tick's pass still holds the job as it was before the step, and the sweep runs after the start pass.
    api.statuses = ["running"];
    expect(await sweep(api, [reserved], { madeThisTick })).toEqual([]);
    expect([api.interrupts, api.archived, await settles()]).toEqual([0, [], []]);
    clock = at(2);
    const adopted = await startStep((await stateOf())!, depsWith(api));
    expect([adopted.status, adopted.sessionId, api.created]).toEqual(["building", "sesn_1", 1]);
  });

  it("books a session once though its listing yields it twice in one sweep", async () => {
    const twice = listing("sesn_twice", { lane: "shift", job: "gone-job", task: "gone-job", run: EARLIER_RUN });
    const api = fake(finished(), { sessions: [twice, twice] });
    await sweep(api, []);
    expect(await settles()).toEqual([expect.objectContaining({ job: "gone-job:extra-session", sessionId: "sesn_twice", costCents: 5000, costKnown: false })]);
  });
});

describe("pot marks", () => {
  it("reads each pot's empty-until day, and counts a file it cannot read as empty for good", async () => {
    expect(await readEmptyUntil(workRoot)).toEqual(new Map());
    const pots = path.join(workRoot, "pots");
    await mkdir(pots, { recursive: true });
    await writeFile(path.join(pots, "pot-1.json"), '{"emptyUntil":"2030-02-01"}\n');
    await writeFile(path.join(pots, "pot-2.json"), "{not json");
    await writeFile(path.join(pots, "pot-3.json"), '{"emptyUntil":"soon"}');
    const seen: string[] = [];
    const marks = await readEmptyUntil(workRoot, (line) => seen.push(line));
    expect(marks).toEqual(
      new Map([
        ["pot-1", "2030-02-01"],
        ["pot-2", "9999-12-31"],
        ["pot-3", "9999-12-31"],
      ]),
    );
    expect(seen).toHaveLength(2);
    expect(seen.join("\n")).toContain("pot-2");
    expect(seen.join("\n")).toContain("pot-3");
  });
});

describe("telling failures apart", () => {
  it("knows the credit is gone only from an API error that says so", () => {
    expect(isCreditGone(creditGoneError())).toBe(true);
    expect(isCreditGone(rateLimited())).toBe(false);
    expect(isCreditGone(new Error("Your credit balance is too low"))).toBe(false);
  });

  it("counts a lost connection, a timeout, a 429, a 5xx and an unreachable repository as outside failures, and nothing else", () => {
    expect([connectionLost(), new APIConnectionTimeoutError(), rateLimited(), overloaded(), new RepositoryUnreachable("x")].map(isOutsideFailure)).toEqual([true, true, true, true, true]);
    expect([creditGoneError(), new Error("disk full"), "text"].map(isOutsideFailure)).toEqual([false, false, false]);
  });
});

describe("the kickoff's precondition rule", () => {
  it("tells the agent to record the precondition's result and stop when it is false", () => {
    const task = parseTask(briefText(), "brief.md");
    const { description } = outcomeFor({ task, baseSha: BASE, branch: `credit/${ID}` });
    expect(description).toContain(`${OUTPUTS_DIR}/precondition.json`);
    // The launcher's system prompt, which every shift session runs under, says what to write and when to stop.
    const system = sandboxSystemPrompt("");
    expect(system).toContain(`${OUTPUTS_DIR}/precondition.json`);
    expect(system).toContain('{"ok":true}');
    expect(system).toContain('{"ok":false}');
    expect(system).toContain("stop there");
  });
});

describe("sdkSandboxApi against a stand-in server", () => {
  // Synthetic, in the workspace-key shape keyGuard requires before it builds a client.
  const KEY = ["sk", "ant", "api03", "n".repeat(40)].join("-");
  type Handler = (request: IncomingMessage, response: ServerResponse) => void;

  async function serve(handler: Handler): Promise<{ readonly url: string; readonly close: () => Promise<void> }> {
    const server = createServer(handler);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    return {
      url: `http://127.0.0.1:${String(port)}`,
      close: () =>
        new Promise<void>((resolve) => {
          server.close(() => {
            resolve();
          });
        }),
    };
  }

  /**
   * The client sends only to api.anthropic.com (keyGuard); this fetch seam carries each of its requests,
   * unchanged but for the origin, to the stand-in. An empty environment keeps the shell's ANTHROPIC_* out of it.
   */
  function viaStandIn(serverUrl: string): typeof fetch {
    return (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (!url.startsWith(`${ANTHROPIC_API_URL}/`)) throw new Error(`the client asked for ${url}`);
      return fetch(`${serverUrl}${url.slice(ANTHROPIC_API_URL.length)}`, init);
    };
  }

  function reply(response: ServerResponse, status: number, value: unknown): void {
    response.writeHead(status, { "content-type": "application/json" });
    response.end(JSON.stringify(value));
  }

  it("lists every page of the sessions created since a time, archived ones included, newest first", async () => {
    const since = iso(at(-21));
    const seen: { readonly path: string; readonly query: URLSearchParams; readonly beta: string }[] = [];
    const server = await serve((request, response) => {
      const url = new URL(request.url ?? "/", "http://stand-in.invalid");
      seen.push({ path: url.pathname, query: url.searchParams, beta: String(request.headers["anthropic-beta"]) });
      if (url.searchParams.get("page") === null) {
        reply(response, 200, { data: [{ id: "sesn_b", status: "running", metadata: SHIFT_METADATA }, { id: "sesn_a", status: "idle", metadata: {} }], next_page: "page_2", prev_page: null });
      } else reply(response, 200, { data: [{ id: "sesn_old", status: "terminated", metadata: { lane: "sandbox" } }], next_page: null, prev_page: "page_1" });
    });
    try {
      const listed: SessionListing[] = [];
      for await (const session of sdkSandboxApi(KEY, viaStandIn(server.url), {}).listSessions(since)) listed.push(session);
      expect(listed).toEqual([
        { id: "sesn_b", status: "running", metadata: SHIFT_METADATA },
        { id: "sesn_a", status: "idle", metadata: {} },
        { id: "sesn_old", status: "terminated", metadata: { lane: "sandbox" } },
      ]);
      expect(seen).toHaveLength(2);
      const first = seen[0];
      expect([first?.path, first?.query.get("created_at[gte]"), first?.query.get("include_archived"), first?.query.get("order")]).toEqual(["/v1/sessions", since, "true", "desc"]);
      expect(first?.beta).toBe("managed-agents-2026-04-01");
      expect(seen[1]?.query.get("page")).toBe("page_2");
    } finally {
      await server.close();
    }
  });

  it("sends a session create once, even when the server fails it", async () => {
    let posts = 0;
    const server = await serve((request, response) => {
      if (request.method === "POST") posts += 1;
      reply(response, 503, body("api_error", "down for a moment"));
    });
    try {
      const api = sdkSandboxApi(KEY, viaStandIn(server.url), {});
      await expect(
        api.createSession({ agent: { type: "agent", id: "agent_1", version: 1 }, environment_id: "env_1", title: "t", metadata: SHIFT_METADATA }),
      ).rejects.toBeInstanceOf(InternalServerError);
      expect(posts).toBe(1);
    } finally {
      await server.close();
    }
  });
});

describe("masterFactsFor", () => {
  it("reads the settings' base branch and its AGENTS.md through the launcher's masterFacts, and the package's own verifier", async () => {
    const origin = path.join(root, "origin");
    gitIn(root, "init", "--quiet", "-b", "trunk", origin);
    gitIn(origin, "config", "user.email", "night-run@example.invalid");
    gitIn(origin, "config", "user.name", "Night Run");
    gitIn(origin, "config", "core.autocrlf", "false");
    gitIn(origin, "config", "uploadpack.allowFilter", "true");
    await writeFile(path.join(origin, "AGENTS.md"), "# Rules\n\nKeep tests green.\n");
    gitIn(origin, "add", ".");
    gitIn(origin, "commit", "--quiet", "-m", "base");
    const sha = gitIn(origin, "rev-parse", "HEAD");

    const facts = await masterFactsFor({ repoUrl: pathToFileURL(origin).href, baseBranch: "trunk" }, () => undefined)();
    const packageDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
    expect(facts.baseSha).toBe(sha);
    expect(facts.projectRules).toContain("Keep tests green.");
    expect(facts.verifyScript).toBe(await readFile(path.join(packageDir, "sandbox", "verify.mjs"), "utf8"));
    await expect(masterFactsFor({ repoUrl: pathToFileURL(origin).href, baseBranch: "master" }, () => undefined)()).rejects.toThrow(/could not read master's commit/u);
  });
});
