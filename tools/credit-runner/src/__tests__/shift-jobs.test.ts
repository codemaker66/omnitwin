import { readFileSync } from "node:fs";
import { mkdir, mkdtemp, open, readdir, readFile, rm, writeFile, type FileHandle } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { admitBrief, listJobs, move, NEVER_HINTS, readJobs, saveJob, SENSITIVE_HINTS, type JobState } from "../shift/jobs.js";

const now = new Date("2030-01-21T22:00:00.000Z");
const later = new Date("2030-01-21T23:30:00.000Z");

let root = "";
let queue = "";
let briefs = "";

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "shift-jobs-"));
  queue = path.join(root, "queue");
  briefs = path.join(root, "briefs");
  await mkdir(briefs, { recursive: true });
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

type Front = Record<string, string | number | boolean | undefined>;

/** Writes a synthetic brief; an `undefined` value leaves that key out. */
async function brief(front: Front = {}, body = "Tighten the bounds check in the layout module."): Promise<string> {
  const merged: Front = {
    id: "fix-bounds",
    title: "Tighten the bounds check",
    acceptance: "pnpm test",
    source: "defect:bounds-check",
    precondition: "git grep -q boundsCheck",
    kind: "fix",
    ...front,
  };
  const lines = Object.entries(merged)
    .filter((entry): entry is [string, string | number | boolean] => entry[1] !== undefined)
    .map(([key, value]) => `${key}: ${String(value)}`);
  const file = path.join(briefs, `${String(front["id"] ?? "fix-bounds")}.md`);
  await writeFile(file, ["---", ...lines, "---", "", body, ""].join("\n"), "utf8");
  return file;
}

const briefWithout = (key: string): Promise<string> => brief({ [key]: undefined });

async function admitted(front: Front = {}): Promise<JobState> {
  const result = await admitBrief(queue, await brief(front), now);
  if (!result.ok) throw new Error(`test brief refused: ${result.reason}`);
  return result.job;
}

describe("admitBrief", () => {
  it("builds a waiting job and its folder from a good brief", async () => {
    const file = await brief({ budget_usd: 2.5, timeout_minutes: 30 });
    const result = await admitBrief(queue, file, now);
    expect(result).toEqual({
      ok: true,
      job: {
        v: 1,
        id: "fix-bounds",
        status: "waiting",
        title: "Tighten the bounds check",
        source: "defect:bounds-check",
        sensitive: true,
        attempts: 0,
        pot: null,
        cycle: null,
        budgetCents: 250,
        timeoutMinutes: 30,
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
        updatedAt: now.toISOString(),
        history: [{ at: now.toISOString(), status: "waiting", note: "admitted from defect:bounds-check" }],
      },
    });
    const folder = path.join(queue, "fix-bounds");
    expect((await readdir(folder)).sort()).toEqual(["brief.md", "state.json"]);
    expect(await readFile(path.join(folder, "brief.md"), "utf8")).toBe(await readFile(file, "utf8"));
    expect(await listJobs(queue)).toEqual([result.ok ? result.job : null]);
  });

  it("uses a five dollar budget when the brief names none", async () => {
    expect((await admitted()).budgetCents).toBe(500);
  });

  it("refuses a brief with no source", async () => {
    expect(await admitBrief(queue, await briefWithout("source"), now)).toEqual({
      ok: false,
      reason: expect.stringContaining("source"),
    });
  });

  it.each(["bug:x", "defectx", "Defect:x", "x:defect:y"])("refuses the source %s", async (source) => {
    expect(await admitBrief(queue, await brief({ source }), now)).toEqual({
      ok: false,
      reason: expect.stringContaining("source"),
    });
  });

  it.each(["defect:a", "test:a", "module:a", "error:a", "feature:a", "control:a"])("accepts the source %s", async (source) => {
    expect((await admitBrief(queue, await brief({ source }), now)).ok).toBe(true);
  });

  it("refuses a brief with no precondition", async () => {
    expect(await admitBrief(queue, await briefWithout("precondition"), now)).toEqual({
      ok: false,
      reason: expect.stringContaining("precondition"),
    });
  });

  it("refuses a brief with no kind", async () => {
    expect(await admitBrief(queue, await briefWithout("kind"), now)).toEqual({
      ok: false,
      reason: expect.stringContaining("kind"),
    });
  });

  it("requires a mutation for a test-only brief", async () => {
    const refused = await admitBrief(queue, await brief({ kind: "test", mutation: undefined }), now);
    expect(refused).toEqual({ ok: false, reason: expect.stringContaining("mutation") });
    expect((await admitBrief(queue, await brief({ kind: "test", mutation: "git apply break.patch" }), now)).ok).toBe(true);
  });

  it("refuses work that is never handed to an unattended agent, and names the hint", async () => {
    const result = await admitBrief(queue, await brief({}, "Add drizzle migration 0102 for the new column."), now);
    expect(result).toEqual({ ok: false, reason: expect.stringContaining("never handed to an unattended agent") });
    expect(result.ok ? "" : result.reason).toContain("migration");
  });

  it("matches the never list anywhere in the file, in any case", async () => {
    const result = await admitBrief(queue, await brief({}, "Edit .GitHub/Workflows/ci.yml to add a step."), now);
    expect(result.ok).toBe(false);
    expect(result.ok ? "" : result.reason).toContain(".github/workflows");
    const inFront = await admitBrief(queue, await brief({ id: "other", title: "Retention rules" }), now);
    expect(inFront.ok ? "" : inFront.reason).toContain("retention");
    expect(NEVER_HINTS).toContain("privacy policy");
  });

  it.each([
    ["enabled", false, "enabled: false"],
    ["read_only", true, "read_only: true"],
    ["model", "claude-other-1", "model: claude-other-1"],
    ["effort", "low", "effort: low"],
    ["base", "origin/a-feature", "base: origin/a-feature"],
    ["install", false, "install: false"],
    ["allowed_tools", "[Bash]", "allowed_tools"],
    ["extra_allowed_tools", "[]", "extra_allowed_tools"],
  ])("refuses a brief that sets %s, which the shift would not honour, and names it", async (key, value, named) => {
    const result = await admitBrief(queue, await brief({ [key]: value }), now);
    expect(result.ok).toBe(false);
    expect(result.ok ? "" : result.reason).toContain(named);
    expect(await readdir(queue).catch(() => [])).toEqual([]);
  });

  it("admits those keys at the values the shift runs", async () => {
    const result = await admitBrief(queue, await brief({ enabled: true, read_only: false, model: "claude-opus-5-5", effort: "high", base: "origin/master", install: true }), now);
    expect(result.ok).toBe(true);
  });

  it("never creates a folder for a refused brief", async () => {
    await admitBrief(queue, await briefWithout("source"), now);
    await admitBrief(queue, await brief({}, "Add a drizzle migration."), now);
    expect(await readJobs(queue)).toEqual({ jobs: [], unreadable: [] });
    expect(await readdir(queue).catch(() => [])).toEqual([]);
  });

  it("refuses a brief that does not parse, without throwing", async () => {
    const file = path.join(briefs, "broken.md");
    await writeFile(file, "no front matter here", "utf8");
    expect((await admitBrief(queue, file, now)).ok).toBe(false);
    expect((await admitBrief(queue, path.join(briefs, "absent.md"), now)).ok).toBe(false);
  });

  it("refuses an id whose folder already exists", async () => {
    await admitted();
    const again = await admitBrief(queue, await brief(), now);
    expect(again).toEqual({ ok: false, reason: expect.stringContaining("already") });
  });

  it("treats an unmarked brief as sensitive", async () => {
    const r = await admitBrief(queue, await briefWithout("sensitive"), now);
    expect(r.ok && r.job.sensitive).toBe(true);
  });

  it("raises a brief marked safe when its text names a sensitive area, and never lowers one", async () => {
    const raised = await admitBrief(queue, await brief({ id: "a", sensitive: false }, "Fix the share token check in the viewer."), now);
    expect(raised.ok && raised.job.sensitive).toBe(true);
    const clean = await admitBrief(queue, await brief({ id: "b", sensitive: false }), now);
    expect(clean.ok && clean.job.sensitive).toBe(false);
    const kept = await admitBrief(queue, await brief({ id: "c", sensitive: true }), now);
    expect(kept.ok && kept.job.sensitive).toBe(true);
    expect(SENSITIVE_HINTS).toContain("tenan");
  });

  it("finds a sensitive hint cited only in the front matter", async () => {
    const r = await admitBrief(queue, await brief({ sensitive: false, precondition: "git grep -q clerkSession" }), now);
    expect(r.ok && r.job.sensitive).toBe(true);
  });

  it("ignores half-built folders", async () => {
    await admitted();
    await mkdir(path.join(queue, ".admit-other-1a2b3c"));
    await writeFile(path.join(queue, ".admit-other-1a2b3c", "brief.md"), "partial", "utf8");
    const read = await readJobs(queue);
    expect(read.unreadable).toEqual([]);
    expect(read.jobs.map((job) => job.id)).toEqual(["fix-bounds"]);
    expect((await listJobs(queue)).length).toBe(1);
  });
});

describe("saveJob", () => {
  it("never leaves a partial state file", async () => {
    const job = await admitted();
    const big: JobState = {
      ...job,
      deniedAsks: Array.from({ length: 500 }, (_unused, index) => `ask number ${String(index)} ${"x".repeat(200)}`),
      history: Array.from({ length: 300 }, (_unused, index) => ({ at: now.toISOString(), status: "waiting" as const, note: `note ${String(index)}` })),
    };
    await saveJob(queue, big);
    expect((await readdir(path.join(queue, big.id))).sort()).toEqual(["brief.md", "state.json"]);
    expect(await listJobs(queue)).toEqual([big]);
  });

  it("replaces the state file in place", async () => {
    const job = await admitted();
    await saveJob(queue, move(job, "reserved", "a pot has room", later));
    expect((await listJobs(queue))[0]?.status).toBe("reserved");
  });

  it("refuses a state the reader would refuse, and leaves the old file", async () => {
    const job = await admitted();
    await expect(saveJob(queue, { ...job, updatedAt: "yesterday" })).rejects.toThrow();
    expect((await readdir(path.join(queue, job.id))).sort()).toEqual(["brief.md", "state.json"]);
    expect(await listJobs(queue)).toEqual([job]);
  });

  it("flushes the new state to the disk before it renames it into place, so a power cut leaves the old state or the new one", async () => {
    const job = await admitted();
    const file = path.join(queue, job.id, "state.json");
    const before = await readFile(file, "utf8");
    const probe = await open(path.join(root, "probe"), "w");
    const prototype = Object.getPrototypeOf(probe) as FileHandle;
    await probe.close();
    // Each flush is recorded with what state.json held at that moment; the test needs no real flush.
    const seenAtSync: string[] = [];
    const sync = vi.spyOn(prototype, "sync").mockImplementation(() => {
      seenAtSync.push(readFileSync(file, "utf8"));
      return Promise.resolve();
    });
    try {
      await saveJob(queue, move(job, "reserved", "a pot has room", later));
    } finally {
      sync.mockRestore();
    }
    // The new text was flushed while state.json still held the old one: before the rename.
    expect(seenAtSync).toEqual([before]);
    expect((await listJobs(queue))[0]?.status).toBe("reserved");
  });
});

describe("readJobs and listJobs", () => {
  it("reads a queue that does not exist yet as no jobs", async () => {
    expect(await readJobs(path.join(root, "nowhere"))).toEqual({ jobs: [], unreadable: [] });
    expect(await listJobs(path.join(root, "nowhere"))).toEqual([]);
  });

  it("returns jobs sorted by id", async () => {
    await admitted({ id: "zeta" });
    await admitted({ id: "alpha" });
    await admitted({ id: "mid" });
    expect((await listJobs(queue)).map((job) => job.id)).toEqual(["alpha", "mid", "zeta"]);
  });

  it("reports a folder with a missing, broken or wrong state file, and keeps the good jobs", async () => {
    await admitted({ id: "good" });
    await mkdir(path.join(queue, "no-state"));
    await writeFile(path.join(queue, "no-state", "brief.md"), "x", "utf8");
    await mkdir(path.join(queue, "bad-json"));
    await writeFile(path.join(queue, "bad-json", "state.json"), "{ not json", "utf8");
    const shaped = await admitted({ id: "bad-shape" });
    await writeFile(path.join(queue, "bad-shape", "state.json"), JSON.stringify({ ...shaped, status: "sleeping" }), "utf8");
    const read = await readJobs(queue);
    expect(read.jobs.map((job) => job.id)).toEqual(["good"]);
    expect(read.unreadable.map((entry) => entry.folder)).toEqual(["bad-json", "bad-shape", "no-state"]);
    expect(read.unreadable.every((entry) => entry.error.length > 0)).toBe(true);
  });

  it("throws from listJobs, naming the unreadable folder", async () => {
    await admitted({ id: "good" });
    await mkdir(path.join(queue, "no-state"));
    await expect(listJobs(queue)).rejects.toThrow(/no-state/u);
  });

  it("treats a state whose id is not its folder name as unreadable", async () => {
    const job = await admitted({ id: "one" });
    await mkdir(path.join(queue, "two"));
    await writeFile(path.join(queue, "two", "state.json"), JSON.stringify(job), "utf8");
    expect((await readJobs(queue)).unreadable.map((entry) => entry.folder)).toEqual(["two"]);
  });

  it("holds a state to a brief's ceilings: a budget over $50 or a time limit over 240 minutes cannot be read or saved", async () => {
    const job = await admitted();
    const stateFile = path.join(queue, job.id, "state.json");
    await writeFile(stateFile, JSON.stringify({ ...job, budgetCents: 5000, timeoutMinutes: 240 }), "utf8");
    expect((await readJobs(queue)).unreadable).toEqual([]);
    await writeFile(stateFile, JSON.stringify({ ...job, budgetCents: 5001 }), "utf8");
    expect((await readJobs(queue)).unreadable.map((entry) => entry.folder)).toEqual([job.id]);
    await writeFile(stateFile, JSON.stringify({ ...job, timeoutMinutes: 241 }), "utf8");
    expect((await readJobs(queue)).unreadable.map((entry) => entry.folder)).toEqual([job.id]);
    await expect(saveJob(queue, { ...job, budgetCents: 5001 })).rejects.toThrow();
  });
});

describe("move", () => {
  const waiting = (): JobState => ({
    v: 1,
    id: "fix-bounds",
    status: "waiting",
    title: "Tighten the bounds check",
    source: "defect:bounds-check",
    sensitive: true,
    attempts: 0,
    pot: null,
    cycle: null,
    budgetCents: 500,
    timeoutMinutes: 60,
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
    updatedAt: now.toISOString(),
    history: [{ at: now.toISOString(), status: "waiting", note: "admitted from defect:bounds-check" }],
  });

  const withStatus = (status: JobState["status"], extra: Partial<JobState> = {}): JobState => ({ ...waiting(), status, ...extra });

  it("refuses an illegal move, naming both statuses", () => {
    expect(() => move(waiting(), "pr-open", "x", now)).toThrow(/waiting.*pr-open/u);
  });

  it.each([
    ["waiting", "reserved"],
    ["reserved", "building"],
    ["reserved", "waiting"],
    ["reserved", "failed"],
    ["building", "collected"],
    ["building", "waiting"],
    ["building", "failed"],
    ["collected", "ready"],
    ["collected", "held"],
    ["collected", "thrown-out"],
    ["ready", "pr-open"],
    ["ready", "thrown-out"],
    ["ready", "held"],
    ["pr-open", "merged"],
    ["pr-open", "closed"],
  ] as const)("allows %s to %s", (from, to) => {
    expect(move(withStatus(from), to, "because", later).status).toBe(to);
  });

  it.each([
    ["waiting", "building"],
    ["waiting", "failed"],
    ["reserved", "collected"],
    ["building", "ready"],
    ["collected", "pr-open"],
    ["pr-open", "ready"],
    ["merged", "waiting"],
    ["closed", "waiting"],
    ["held", "waiting"],
    ["failed", "waiting"],
  ] as const)("refuses %s to %s", (from, to) => {
    expect(() => move(withStatus(from), to, "because", later)).toThrow(new RegExp(`${from}.*${to}`, "u"));
  });

  it("returns a new job and leaves the old one untouched", () => {
    const before = waiting();
    const after = move(before, "reserved", "a pot has room", later);
    expect(after).not.toBe(before);
    expect(before).toEqual(waiting());
    expect(after.updatedAt).toBe(later.toISOString());
    expect(after.history).toEqual([...before.history, { at: later.toISOString(), status: "reserved", note: "a pot has room" }]);
  });

  it("records the note as the reason for held, failed and thrown-out, and clears it on any other move", () => {
    expect(move(withStatus("collected"), "held", "needs a person", later).reason).toBe("needs a person");
    expect(move(withStatus("building"), "failed", "the session errored", later).reason).toBe("the session errored");
    expect(move(withStatus("ready"), "thrown-out", "master moved under it", later).reason).toBe("master moved under it");
    expect(move(withStatus("building", { reason: "connection reset" }), "collected", "done", later).reason).toBeNull();
    expect(move(withStatus("reserved", { reason: "old" }), "waiting", "released", later).reason).toBeNull();
  });

  describe("requeue after master moved", () => {
    const admittedEntry = { at: now.toISOString(), status: "waiting", note: "admitted from defect:bounds-check" } as const;
    const thrownEntry = { at: now.toISOString(), status: "thrown-out", note: "master moved under it" } as const;
    const thrown = (extra: Partial<JobState> = {}): JobState =>
      withStatus("thrown-out", {
        pot: "pot-a",
        cycle: "2030-01-01",
        sessionId: "sesn_example",
        runDir: "C:/example/runs/fix-bounds",
        baseSha: "abc123",
        costCents: 120,
        reservedAt: now.toISOString(),
        startedAt: now.toISOString(),
        runId: "5c0b7a9e-1d2f-4a3b-9c4d-6e7f8a9b0c1d",
        interruptedAt: now.toISOString(),
        deniedAsks: ["Bash(rm x)"],
        doing: { at: now.toISOString(), text: "editing" },
        reason: "master moved under it",
        history: [admittedEntry, thrownEntry],
        ...extra,
      });

    it("is legal once, adds an attempt and clears the run's fields", () => {
      const requeued = move(thrown(), "waiting", "requeued on the new master", later);
      expect(requeued).toMatchObject({
        status: "waiting",
        attempts: 1,
        sessionId: null,
        pot: null,
        cycle: null,
        runDir: null,
        baseSha: null,
        costCents: null,
        reservedAt: null,
        startedAt: null,
        runId: null,
        interruptedAt: null,
        deniedAsks: [],
        doing: null,
        reason: null,
      });
      expect(requeued.history.at(-1)).toEqual({ at: later.toISOString(), status: "waiting", note: "requeued on the new master" });
      expect(requeued.id).toBe("fix-bounds");
      expect(requeued.budgetCents).toBe(500);
    });

    it("is refused a second time", () => {
      const once = move(thrown(), "waiting", "requeued", later);
      const reserved = move(once, "reserved", "a pot has room", later);
      const building = move(reserved, "building", "started", later);
      const collected = move(building, "collected", "done", later);
      const again = move(collected, "thrown-out", "master moved under it", later);
      expect(again.reason).toBe("master moved under it");
      expect(() => move(again, "waiting", "requeue again", later)).toThrow(/thrown-out.*waiting/u);
    });

    it("is refused for any other reason", () => {
      expect(() => move(thrown({ reason: "the files changed" }), "waiting", "requeue", later)).toThrow(/thrown-out.*waiting/u);
      expect(() => move(thrown({ reason: null }), "waiting", "requeue", later)).toThrow(/thrown-out.*waiting/u);
    });
  });
});
