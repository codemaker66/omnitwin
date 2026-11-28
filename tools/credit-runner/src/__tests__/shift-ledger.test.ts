import { readFileSync } from "node:fs";
import { mkdtemp, open, readFile, rm, writeFile, type FileHandle } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { appendCreditLineSync, checkSpend, readCreditLedger } from "../sandbox/credit-ledger.js";
import { UNBOOKED_LOOKBACK_MS, unbookedSessions } from "../sandbox/launcher.js";
import type { JobState, JobStatus } from "../shift/jobs.js";
import {
  appendLedger,
  committedCents,
  dayCommittedCents,
  readLedger,
  type Ledger,
  type LedgerLine,
} from "../shift/ledger.js";
import { queueView, reserveLimits, roomOf } from "../shift/room.js";
import type { ShiftSettings } from "../shift/settings.js";
import { FakeApi } from "./fake-api.js";

// Midday UTC keeps the local calendar day the same in every runner time zone.
const NOON = "2030-01-21T12:00:00Z";
const NEXT_NOON = "2030-01-22T12:00:00Z";
const CYCLE = "2030-01-01";
/** One pot with room for far more than a day's ceiling of $40, so only the ceiling stops a reserve. */
const CAP_SETTINGS: ShiftSettings = {
  workRoot: "work-root.invalid",
  keyDir: "key-folder.invalid",
  repoUrl: "https://example.com/o/r.git",
  baseBranch: "master",
  publisherRepo: "publisher.invalid",
  gitleaksPath: "gitleaks.invalid",
  githubTokenFile: null,
  pots: [{ id: "pot-1", label: "Pot one", keyFile: "pot-1.key", grantUsd: 1000, cycleStart: CYCLE, cycleEnd: "2030-02-01", reserveUsd: 10, confirmedNoCard: true, hold: null }],
  dayCapUsd: 40,
  maxRunningPerPot: 100,
  maxOpenPrs: 8,
  quietHours: null,
  privateNames: [],
};

const reserve = (pot: string, cycle: string, job: string, amountCents: number, ts = NOON): LedgerLine => ({
  v: 2,
  kind: "reserve",
  ts,
  pot,
  cycle,
  job,
  amountCents,
});
const settle = (pot: string, cycle: string, job: string, costCents: number, ts = NOON): LedgerLine => ({
  v: 2,
  kind: "settle",
  ts,
  pot,
  cycle,
  job,
  sessionId: "sesn_example",
  costCents,
  costKnown: true,
  model: "claude-example",
  requests: 3,
  inputTokens: 1000,
  outputTokens: 200,
});
const release = (pot: string, cycle: string, job: string, ts = NOON): LedgerLine => ({
  v: 2,
  kind: "release",
  ts,
  pot,
  cycle,
  job,
});
const ledgerOf = (...lines: LedgerLine[]): Ledger => ({ lines, badLines: 0 });

/** Before every reservation these tests make, unless a test admits a job later. */
const ADMITTED = new Date(2030, 0, 2, 0, 0, 0).toISOString();

/** A job in the queue, as the day's ceiling weighs it: its id, its status (whether it holds a place), its budget and when it was admitted. */
function queued(id: string, status: JobStatus, budgetCents = 500, admittedAt = ADMITTED): JobState {
  const inHand = status !== "waiting";
  return {
    v: 1,
    id,
    status,
    title: `Title of ${id}`,
    source: `defect:${id}`,
    sensitive: false,
    attempts: 0,
    pot: inHand ? "pot-1" : null,
    cycle: inHand ? CYCLE : null,
    budgetCents,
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
    updatedAt: NOON,
    history: [{ at: admittedAt, status, note: status }],
  };
}
/** A local time in January 2030 (March with `month` 2), so the local day is the same in every time zone. */
const localTime = (day: number, hours: number, month = 0): Date => new Date(2030, month, day, hours, 0, 0);

const oldLine = JSON.stringify({
  ts: "2030-01-15T09:30:00.000Z",
  lane: "sandbox",
  job: "old-job",
  model: "claude-example",
  requests: 4,
  inputTokens: 5000,
  outputTokens: 800,
  costUsd: 0.37,
  batchId: "sesn_legacy_example",
});

let dir = "";
let file = "";
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "shift-ledger-"));
  file = path.join(dir, "ledger.jsonl");
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});
const fileWith = async (text: string): Promise<string> => {
  await writeFile(file, text, "utf8");
  return file;
};

describe("committedCents", () => {
  it("counts an open reserve, then only the settled cost", () => {
    const open = ledgerOf(reserve("pot-1", "2030-01-01", "job-a", 600));
    expect(committedCents(open, "pot-1", "2030-01-01")).toBe(600);
    const done = ledgerOf(reserve("pot-1", "2030-01-01", "job-a", 600), settle("pot-1", "2030-01-01", "job-a", 37));
    expect(committedCents(done, "pot-1", "2030-01-01")).toBe(37);
  });

  it("frees a released reserve", () => {
    const l = ledgerOf(reserve("pot-1", "c", "job-a", 600), release("pot-1", "c", "job-a"));
    expect(committedCents(l, "pot-1", "c")).toBe(0);
  });

  it("settles in the cycle the job was reserved in, leaving the new cycle at zero", () => {
    const l = ledgerOf(reserve("pot-1", "2030-01-01", "job-a", 600), settle("pot-1", "2030-01-01", "job-a", 93));
    expect(committedCents(l, "pot-1", "2030-02-01")).toBe(0);
    expect(committedCents(l, "pot-1", "2030-01-01")).toBe(93);
  });

  it("opens a later reserve anew after a release (a requeued job)", () => {
    const l = ledgerOf(
      reserve("pot-1", "c", "job-a", 600),
      release("pot-1", "c", "job-a"),
      reserve("pot-1", "c", "job-a", 600),
    );
    expect(committedCents(l, "pot-1", "c")).toBe(600);
  });

  it("opens a later reserve anew after a settle, and counts both", () => {
    const l = ledgerOf(
      reserve("pot-1", "c", "job-a", 600),
      settle("pot-1", "c", "job-a", 37),
      reserve("pot-1", "c", "job-a", 600),
    );
    expect(committedCents(l, "pot-1", "c")).toBe(637);
  });

  it("lets a new reserve supersede the job's dead one in the same pot and cycle", () => {
    const l = ledgerOf(reserve("pot-1", "c", "job-a", 600), reserve("pot-1", "c", "job-a", 600));
    expect(committedCents(l, "pot-1", "c")).toBe(600);
  });

  it("lets a new reserve supersede the job's dead one in another pot", () => {
    const l = ledgerOf(reserve("pot-1", "c", "job-a", 600), reserve("pot-2", "c", "job-a", 600));
    expect(committedCents(l, "pot-1", "c")).toBe(0);
    expect(committedCents(l, "pot-2", "c")).toBe(600);
  });

  it("closes the superseding reserve with a settle in its own pot", () => {
    const l = ledgerOf(
      reserve("pot-1", "c", "job-a", 600),
      reserve("pot-2", "c", "job-a", 600),
      settle("pot-2", "c", "job-a", 70),
    );
    expect(committedCents(l, "pot-1", "c")).toBe(0);
    expect(committedCents(l, "pot-2", "c")).toBe(70);
  });

  it("counts a settle with no open reserve", () => {
    expect(committedCents(ledgerOf(settle("pot-1", "c", "job-a", 250)), "pot-1", "c")).toBe(250);
  });

  it("lets only a settle or release in the reserve's own pot and cycle close it", () => {
    // A release in another pot, and a settle in another cycle, must not free job-a's live reserve.
    const l = ledgerOf(
      reserve("pot-1", "c", "job-a", 600),
      release("pot-2", "c", "job-a"),
      settle("pot-1", "c2", "job-a", 70),
    );
    expect(committedCents(l, "pot-1", "c")).toBe(600);
    expect(committedCents(l, "pot-2", "c")).toBe(0);
    expect(committedCents(l, "pot-1", "c2")).toBe(70);
  });

  it("keeps different pots and jobs apart", () => {
    const l = ledgerOf(
      reserve("pot-1", "c", "job-a", 600),
      reserve("pot-1", "c", "job-b", 400),
      reserve("pot-2", "c", "job-c", 500),
      release("pot-2", "c", "job-c"),
      settle("pot-1", "c", "job-b", 50),
    );
    expect(committedCents(l, "pot-1", "c")).toBe(650);
    expect(committedCents(l, "pot-2", "c")).toBe(0);
  });

  it("never lets a settle on one job close another job's reserve", () => {
    const l = ledgerOf(reserve("pot-1", "c", "job-a", 600), settle("pot-1", "c", "job-b", 70));
    expect(committedCents(l, "pot-1", "c")).toBe(670);
  });
});

describe("dayCommittedCents", () => {
  it("sums the day's settles and every reserve still open, over every pot", () => {
    const l = ledgerOf(
      reserve("pot-1", "c", "job-a", 600, NOON),
      settle("pot-2", "c2", "job-b", 125, NOON),
      reserve("pot-2", "c2", "job-c", 300, NOON),
      release("pot-2", "c2", "job-c", NOON),
    );
    expect(dayCommittedCents(l, "2030-01-21")).toBe(725);
    // job-a's reservation is still open: it may yet land on the next day, so that day counts it too.
    expect(dayCommittedCents(l, "2030-01-22")).toBe(600);
  });

  it("puts a settle on its own day, and counts a reserve still open on whatever day is asked about", () => {
    const l = ledgerOf(
      reserve("pot-1", "c", "job-a", 600, NOON),
      settle("pot-1", "c", "job-a", 90, NEXT_NOON),
      reserve("pot-1", "c", "job-b", 400, NEXT_NOON),
    );
    expect(dayCommittedCents(l, "2030-01-21")).toBe(400);
    expect(dayCommittedCents(l, "2030-01-22")).toBe(490);
  });

  it("agrees: a superseded reserve counts nothing on any day", () => {
    const same = ledgerOf(reserve("pot-1", "c", "job-a", 600, NOON), reserve("pot-1", "c", "job-a", 600, NEXT_NOON));
    expect(dayCommittedCents(same, "2030-01-21")).toBe(600);
    expect(dayCommittedCents(same, "2030-01-22")).toBe(600);
    const other = ledgerOf(reserve("pot-1", "c", "job-a", 600, NOON), reserve("pot-2", "c", "job-a", 600, NOON));
    expect(dayCommittedCents(other, "2030-01-21")).toBe(600);
  });

  it("keeps the day's ceiling across local midnight: a reservation still open counts against the new day (the review's PROBE-B)", () => {
    const local = (day: number, hours: number, minutes: number): string => new Date(2030, 0, day, hours, minutes, 0).toISOString();
    const lines: LedgerLine[] = [reserve("pot-1", CYCLE, "late-a", 500, local(21, 23, 55)), reserve("pot-1", CYCLE, "late-b", 500, local(21, 23, 56))];
    // Both are still building: their sessions may spend after midnight.
    const jobs = [queued("late-a", "building"), queued("late-b", "building")];
    const cap = 4000;
    let admitted = 0;
    for (let index = 0; index < 20; index += 1) {
      const now = new Date(2030, 0, 22, 0, 1 + index, 0);
      if (reserveLimits({ settings: CAP_SETTINGS, jobs, ledger: ledgerOf(...lines), emptyUntil: new Map(), now }, 500, `new-${String(index)}`).length > 0) break;
      lines.push(reserve("pot-1", CYCLE, `new-${String(index)}`, 500, now.toISOString()));
      admitted += 1;
      expect(dayCommittedCents(ledgerOf(...lines), "2030-01-22")).toBeLessThanOrEqual(cap);
    }
    // The two jobs still in flight from the 21st hold $10 of the 22nd's $40, so six more of $5 fit, not eight.
    expect(admitted).toBe(6);
    lines.push(settle("pot-1", CYCLE, "late-a", 500, local(22, 0, 30)), settle("pot-1", CYCLE, "late-b", 500, local(22, 0, 31)));
    expect(dayCommittedCents(ledgerOf(...lines), "2030-01-22")).toBe(cap);
    // Before midnight the 21st counted them as well.
    expect(dayCommittedCents(ledgerOf(...lines.slice(0, 2)), "2030-01-21")).toBe(1000);
  });

  it("counts a reservation made on an earlier day only while its job holds a place, while its folder cannot be read, or for a day when its job is not in the queue (the review's R1)", () => {
    const ledger = ledgerOf(
      // Building: its session may be spending now.
      reserve("pot-1", CYCLE, "live", 450, localTime(20, 10).toISOString()),
      // Still waiting: the save after its reserve line failed, so no start began and no session can exist.
      reserve("pot-1", CYCLE, "dead", 2500, localTime(20, 10).toISOString()),
      // Its folder cannot be read: what it holds is not known.
      reserve("pot-1", CYCLE, "unread", 300, localTime(20, 10).toISOString()),
      // Not in the queue: made 26 hours and 16 hours before noon on the 21st.
      reserve("pot-1", CYCLE, "gone", 700, localTime(20, 10).toISOString()),
      reserve("pot-1", CYCLE, "gone-late", 600, localTime(20, 20).toISOString()),
      // Still waiting, but made today: it counts today, as every reservation made today does.
      reserve("pot-1", CYCLE, "fresh", 200, localTime(21, 9).toISOString()),
    );
    const queue = {
      holdsPlace: new Map([["live", true], ["dead", false], ["fresh", false]]),
      admittedAt: new Map([["live", ADMITTED], ["dead", ADMITTED], ["fresh", ADMITTED]]),
      unreadable: new Set(["unread"]),
      now: localTime(21, 12),
    };
    expect(dayCommittedCents(ledger, "2030-01-21", queue)).toBe(450 + 300 + 600 + 200);
    // The job about to be reserved is weighed without its own reservation, which its new one supersedes (R19).
    expect(dayCommittedCents(ledger, "2030-01-21", { ...queue, reserving: "fresh" })).toBe(450 + 300 + 600);
    // Left out, every reservation still open counts, whatever day it was made on: the strictest reading.
    expect(dayCommittedCents(ledger, "2030-01-21")).toBe(450 + 2500 + 300 + 700 + 600 + 200);
  });

  it("never lets a reservation no job holds stop the reserves of every later day, nor weighs a job against its own (the review's R1 probe)", () => {
    // job-a's reserve line was written, then its save failed (or the tick was killed): job-a is still waiting.
    const ledger = ledgerOf(reserve("pot-1", CYCLE, "job-a", 2500, localTime(20, 10).toISOString()));
    const jobs = [queued("job-a", "waiting", 2500), queued("job-b", "waiting", 2500)];
    const limitsFor = (id: string, now: Date): string[] => reserveLimits({ settings: CAP_SETTINGS, jobs, ledger, emptyUntil: new Map(), now }, 2500, id);
    const laterDays = [localTime(21, 12), localTime(25, 12), localTime(1, 12, 2)];
    // job-a's next reserve supersedes the dead one, so the dead one never stands in its way, that day or later.
    for (const now of [localTime(20, 12), ...laterDays]) expect(limitsFor("job-a", now), now.toString()).toEqual([]);
    // Another job: on the day it was written it counts, as every reservation made that day does; on later days, never.
    expect(limitsFor("job-b", localTime(20, 12))).toEqual([expect.stringContaining("the day's ceiling")]);
    for (const now of laterDays) expect(limitsFor("job-b", now), now.toString()).toEqual([]);
  });

  it("counts a reservation whose job is not in the queue for a day after it was made, one whose folder cannot be read until it can be, and one a job holds for as long as it does (the review's R1)", () => {
    const ledger = ledgerOf(reserve("pot-1", CYCLE, "gone", 2500, localTime(20, 10).toISOString()));
    const limits = (now: Date, jobs: readonly JobState[] = [], unreadable: readonly string[] = []): string[] =>
      reserveLimits({ settings: CAP_SETTINGS, jobs, unreadable, ledger, emptyUntil: new Map(), now }, 2500, "job-b");
    // Its folder was removed while it held a place: the sweep books any session it left, and it counts for a day.
    expect(limits(localTime(21, 8))).toEqual([expect.stringContaining("the day's ceiling")]);
    expect(limits(localTime(21, 12))).toEqual([]);
    // A folder that cannot be read could be one that holds a place: its reservation counts until the folder can be read (fail closed).
    expect(limits(localTime(1, 12, 2), [], ["gone"])).toEqual([expect.stringContaining("the day's ceiling")]);
    // A job that still holds a place: its reservation counts against every day until it is settled or released (S3).
    expect(limits(localTime(1, 12, 2), [queued("gone", "building", 2500)])).toEqual([expect.stringContaining("the day's ceiling")]);
  });

  it("weighs a reservation made before its job was admitted as an earlier job's of the same id, never as that job's own (the review's N3)", () => {
    // Job j has been building since 22:00 on the 20th on a $25 reservation. A person removes its folder and adds the
    // same brief again at 09:00 on the 21st, so j waits; the old session may still be spending.
    const ledger = ledgerOf(reserve("pot-1", CYCLE, "j", 2500, localTime(20, 22).toISOString()));
    const jobs = [queued("j", "waiting", 2500, localTime(21, 9).toISOString())];
    const now = new Date(2030, 0, 21, 9, 5, 0);
    const limitsAt = (at: Date, lines: Ledger = ledger): string[] => reserveLimits({ settings: CAP_SETTINGS, jobs, ledger: lines, emptyUntil: new Map(), now: at }, 2500, "j");
    // The board's figure and the ceiling count it as a reservation whose job is not in the queue: for a day after it was made.
    expect(dayCommittedCents(ledger, "2030-01-21", queueView(jobs, [], now))).toBe(2500);
    expect(dayCommittedCents(ledger, "2030-01-21", queueView(jobs, [], now, "j"))).toBe(2500);
    expect(limitsAt(now)).toEqual([expect.stringContaining("the day's ceiling")]);
    // Its pot keeps its room for j as for any other job: $40 granted and $10 kept leave no room for j beside it.
    const smallPot: ShiftSettings = { ...CAP_SETTINGS, pots: CAP_SETTINGS.pots.map((pot) => ({ ...pot, grantUsd: 40 })) };
    const room = roomOf({ settings: smallPot, jobs, ledger, emptyUntil: new Map(), now, paused: null, openPrs: { kind: "not-asked" }, unreadable: [] });
    expect(room.hadCredit).toBe(false);
    // A day after it was made it no longer holds the ceiling, so it cannot hold it for good.
    expect(limitsAt(localTime(21, 23))).toEqual([]);
    // j's own reservation, made after it was admitted (a reserve line whose save failed), is still weighed out (R19).
    expect(limitsAt(localTime(21, 12), ledgerOf(reserve("pot-1", CYCLE, "j", 2500, localTime(21, 10).toISOString())))).toEqual([]);
  });

  it("counts legacy lines: spend is spend", async () => {
    const l = await readLedger(await fileWith(`${oldLine}\n`));
    expect(dayCommittedCents(l, "2030-01-15")).toBe(37);
  });
});

describe("readLedger", () => {
  it("reports an unreadable line instead of dropping it", async () => {
    expect((await readLedger(await fileWith('{"v":2,"kind":"reserve"\n'))).badLines).toBe(1);
  });

  it("reads an old-format line as legacy", async () => {
    const l = await readLedger(await fileWith(`${oldLine}\n`));
    expect(l.badLines).toBe(0);
    expect(l.lines[0]).toMatchObject({
      v: 2,
      kind: "settle",
      pot: "legacy",
      cycle: "legacy",
      job: "old-job",
      costCents: 37,
      costKnown: true,
      sessionId: "sesn_legacy_example",
      model: "claude-example",
      requests: 4,
      inputTokens: 5000,
      outputTokens: 800,
      ts: "2030-01-15T09:30:00.000Z",
    });
  });

  it("reads another lane's minimal spend line as a legacy settle", async () => {
    const minimal = JSON.stringify({ ts: "2030-01-16T10:00:00.000Z", lane: "other", job: "j", costUsd: 1.006 });
    const l = await readLedger(await fileWith(`${minimal}\n`));
    expect(l.lines[0]).toMatchObject({ pot: "legacy", cycle: "legacy", sessionId: null, model: "unknown", requests: 0, costCents: 101 });
  });

  it("keeps an old line whose cost the launcher could not read marked unknown", async () => {
    // The launcher writes costKnown false with the whole budget (or a higher figure) when the session may still have been spending.
    const unknown = JSON.stringify({ ts: "2030-01-16T10:00:00.000Z", lane: "sandbox", job: "j", costUsd: 4.5, costKnown: false, batchId: null });
    const l = await readLedger(await fileWith([unknown, oldLine, ""].join("\n")));
    expect(l.badLines).toBe(0);
    expect(l.lines.map((line) => (line.kind === "settle" ? [line.pot, line.costCents, line.costKnown] : null))).toEqual([
      ["legacy", 450, false],
      ["legacy", 37, true],
    ]);
  });

  it("treats a missing file as an empty ledger", async () => {
    expect(await readLedger(path.join(dir, "absent.jsonl"))).toEqual({ lines: [], badLines: 0 });
  });

  it("counts a v2 line missing a field, an unknown key, a fractional cent and a bad time as bad", async () => {
    const good = reserve("pot-1", "c", "job-a", 600);
    const lines = [
      JSON.stringify({ v: 2, kind: "reserve", ts: NOON, pot: "pot-1", cycle: "c", job: "job-a" }),
      JSON.stringify({ ...good, extra: 1 }),
      JSON.stringify({ ...good, amountCents: 6.5 }),
      JSON.stringify({ ...good, amountCents: -1 }),
      JSON.stringify({ ...good, ts: "yesterday" }),
      JSON.stringify({ ...good, pot: "" }),
      JSON.stringify(good),
    ];
    const l = await readLedger(await fileWith(`${lines.join("\n")}\n`));
    expect(l.badLines).toBe(6);
    expect(l.lines).toEqual([good]);
  });

  it("skips blank lines without counting them", async () => {
    const l = await readLedger(await fileWith(`\n${JSON.stringify(reserve("pot-1", "c", "job-a", 1))}\n\n`));
    expect(l.badLines).toBe(0);
    expect(l.lines).toHaveLength(1);
  });
});

describe("appendLedger", () => {
  it("writes one line ending in a newline and reads it back", async () => {
    const line = settle("pot-1", "c", "job-a", 37);
    await appendLedger(file, line);
    const written = await readFile(file, "utf8");
    expect(written.split("\n")).toHaveLength(2);
    expect(written.endsWith("\n")).toBe(true);
    expect(JSON.parse(written)).toEqual(line);
    expect(await readLedger(file)).toEqual({ lines: [line], badLines: 0 });
  });

  it("refuses an invalid line and writes nothing", async () => {
    await expect(appendLedger(file, reserve("pot-1", "c", "job-a", 6.5))).rejects.toThrow();
    await expect(appendLedger(file, reserve("", "c", "job-a", 600))).rejects.toThrow();
    await expect(readFile(file, "utf8")).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("does not glue a new line onto a half-written one", async () => {
    await writeFile(file, `${JSON.stringify(reserve("pot-1", "c", "job-a", 600))}\n{"v":2,"kind":"settle","ts"`, "utf8");
    const next = release("pot-1", "c", "job-a");
    await appendLedger(file, next);
    const l = await readLedger(file);
    expect(l.badLines).toBe(1);
    expect(l.lines).toEqual([reserve("pot-1", "c", "job-a", 600), next]);
  });

  it("flushes the line to the disk before it returns, so a power cut cannot lose a line the shift then acted on", async () => {
    const probe = await open(path.join(dir, "probe"), "w");
    const prototype = Object.getPrototypeOf(probe) as FileHandle;
    await probe.close();
    // Each flush is recorded with what the file held at that moment; the test needs no real flush.
    const seenAtSync: string[] = [];
    const sync = vi.spyOn(prototype, "sync").mockImplementation(() => {
      seenAtSync.push(readFileSync(file, "utf8"));
      return Promise.resolve();
    });
    try {
      const line = reserve("pot-1", "c", "job-a", 600);
      await appendLedger(file, line);
      // Flushed once, after the whole line was written, and before appendLedger returned.
      expect(seenAtSync.map((text) => [text.endsWith("\n"), JSON.parse(text) as unknown])).toEqual([[true, line]]);
    } finally {
      sync.mockRestore();
    }
  });

  it("adds no blank line to an empty file or after a complete line", async () => {
    await writeFile(file, "", "utf8");
    await appendLedger(file, reserve("pot-1", "c", "job-a", 600));
    await appendLedger(file, release("pot-1", "c", "job-a"));
    const text = await readFile(file, "utf8");
    expect(text.split("\n")).toHaveLength(3);
    expect(text.endsWith("\n")).toBe(true);
    expect((await readLedger(file)).badLines).toBe(0);
  });
});

describe("one file holding the launcher's lines and the shift's", () => {
  // They never share a file by default: the shift writes <workRoot>/ledger.jsonl, the launcher its config's
  // ledgerFile. This is a launcher config pointed at the shift's ledger, each side writing with its own writer.
  it("keeps each side's checks right: the launcher refuses to spend rather than under-count, its startup check finds its own unbooked session only, and the shift's pots count only their own lines", async () => {
    appendCreditLineSync(file, {
      ts: NOON,
      lane: "sandbox",
      job: "trial-1:x",
      model: "claude-example",
      requests: 1,
      inputTokens: 10,
      outputTokens: 5,
      costUsd: 2.5,
      batchId: "sesn_launcher",
      runId: "run-launcher",
    });
    await appendLedger(file, reserve("pot-1", "c", "job-a", 450));
    const shiftSettle: LedgerLine = { v: 2, kind: "settle", ts: NOON, pot: "pot-1", cycle: "c", job: "job-a", sessionId: "sesn_shift", costCents: 287, costKnown: true, model: "claude-example", requests: 3, inputTokens: 1000, outputTokens: 200 };
    await appendLedger(file, shiftSettle);

    // The launcher: the shift's lines are lines it cannot read, so it spends nothing until they are gone.
    const launcher = await readCreditLedger(file);
    expect([launcher.lines.length, launcher.badLines]).toEqual([1, 2]);
    expect(checkSpend(launcher, "sandbox", 1, { laneCapUsd: 100, orgCapUsd: 100 })).toEqual({ ok: false, reason: "the credit ledger has 2 unreadable line(s); fix it before spending" });
    // Its startup check still lists from its own earliest line and names only its own lane's unbooked session.
    const api = new FakeApi([], undefined, {
      sessions: [
        { id: "sesn_launcher", status: "idle", metadata: { lane: "sandbox", job: "trial-1", task: "x", run: "run-launcher" } },
        { id: "sesn_unbooked", status: "idle", metadata: { lane: "sandbox", job: "trial-2", task: "y", run: "run-unbooked" } },
        { id: "sesn_shift", status: "idle", metadata: { lane: "shift", job: "job-a", task: "job-a", run: "run-shift" } },
      ],
    });
    const unbooked = await unbookedSessions(api, file, "sandbox", new Date(NEXT_NOON));
    expect(unbooked).toEqual({ since: new Date(Date.parse(NOON) - UNBOOKED_LOOKBACK_MS).toISOString(), sessions: [{ id: "sesn_unbooked", status: "idle" }] });

    // The shift: the launcher's line is spend in the pot "legacy", never in a live cycle, and counts on its day.
    const shift = await readLedger(file);
    expect(shift.badLines).toBe(0);
    expect(shift.lines[0]).toMatchObject({ kind: "settle", pot: "legacy", cycle: "legacy", sessionId: "sesn_launcher", costCents: 250 });
    expect(committedCents(shift, "pot-1", "c")).toBe(287);
    expect(dayCommittedCents(shift, "2030-01-21")).toBe(250 + 287);
  });

  it("never glues one side's next line onto a line the other side left torn", async () => {
    const launcherLine = { ts: NOON, lane: "sandbox", job: "trial-1:x", model: "claude-example", requests: 1, inputTokens: 10, outputTokens: 5, costUsd: 2.5, batchId: "sesn_launcher", runId: "run-launcher" };
    // A hard kill tore the shift's last line; the launcher's booking still starts a line of its own.
    await writeFile(file, `${JSON.stringify(reserve("pot-1", "c", "job-a", 450))}\n{"v":2,"kind":"settle","ts"`, "utf8");
    appendCreditLineSync(file, launcherLine);
    expect((await readCreditLedger(file)).lines.map((line) => line.job)).toEqual(["trial-1:x"]);
    // A torn launcher line: the shift's next line starts a line of its own too.
    await writeFile(file, `${JSON.stringify(launcherLine)}\n{"ts":"${NOON}","lane":"sandbox","job"`, "utf8");
    await appendLedger(file, release("pot-1", "c", "job-a"));
    const shift = await readLedger(file);
    expect([shift.badLines, shift.lines.map((line) => line.kind)]).toEqual([1, ["settle", "release"]]);
  });
});
