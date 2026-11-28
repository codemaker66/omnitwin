import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildBoard, minimalBoard, readBoard, writeBoard, type Board, type BoardInput } from "../shift/board.js";
import type { JobState, JobStatus } from "../shift/jobs.js";
import type { Ledger, LedgerLine } from "../shift/ledger.js";
import type { Pot, ShiftSettings } from "../shift/settings.js";

// Every time here is built from local calendar parts, so "today" means the
// same day whatever time zone the tests run in.
const NOW = new Date(2030, 0, 21, 12, 0, 0);
const CYCLE = "2030-01-01";
const EMPTY: Ledger = { lines: [], badLines: 0 };
const RUN_ID = "3e5a7c9b-0d2f-4b6a-8c1e-5f7a9b2d4c6e";

const minutesBefore = (minutes: number, from: Date = NOW): string => new Date(from.getTime() - minutes * 60_000).toISOString();
const localNoon = (day: number): string => new Date(2030, 0, day, 12, 0, 0).toISOString();

function pot(over: Partial<Pot> = {}): Pot {
  return { id: "pot-1", label: "Pot one", keyFile: "pot-1.key", grantUsd: 100, cycleStart: CYCLE, cycleEnd: "2030-02-01", reserveUsd: 10, confirmedNoCard: true, hold: null, ...over };
}

function settings(pots: readonly Pot[], over: Partial<ShiftSettings> = {}): ShiftSettings {
  return {
    workRoot: "unused",
    keyDir: "unused",
    repoUrl: "https://github.com/o/r.git",
    baseBranch: "master",
    publisherRepo: "unused",
    gitleaksPath: "gitleaks",
    githubTokenFile: null,
    pots,
    dayCapUsd: 40,
    maxRunningPerPot: 2,
    maxOpenPrs: 8,
    quietHours: null,
    privateNames: [],
    ...over,
  };
}

/** A job that went through `steps` (status, minutes before NOW, note), oldest first; it ends in the last status. */
function job(id: string, steps: readonly (readonly [JobStatus, number, string?])[], over: Partial<JobState> = {}): JobState {
  const history = steps.map(([status, minutes, note]) => ({ at: minutesBefore(minutes), status, note: note ?? status }));
  const last = history.at(-1);
  const status = last?.status ?? "waiting";
  return {
    v: 1,
    id,
    status,
    title: `Title of ${id}`,
    source: `defect:${id}`,
    sensitive: false,
    attempts: 0,
    pot: status === "waiting" ? null : "pot-1",
    cycle: status === "waiting" ? null : CYCLE,
    budgetCents: 450,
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
    reason: status === "thrown-out" || status === "held" || status === "failed" ? (last?.note ?? null) : null,
    updatedAt: last?.at ?? minutesBefore(0),
    history,
    ...over,
  };
}

function settle(jobId: string, costCents: number, ts: string, potId = "pot-1", cycle = CYCLE): LedgerLine {
  return { v: 2, kind: "settle", ts, pot: potId, cycle, job: jobId, sessionId: `sesn_${jobId}`, costCents, costKnown: true, model: "m", requests: 1, inputTokens: 1, outputTokens: 1 };
}

function input(over: Partial<BoardInput> = {}): BoardInput {
  return { settings: settings([pot()]), jobs: [], ledger: EMPTY, paused: null, emptyUntil: new Map(), now: NOW, ...over };
}

const twoUsablePots: BoardInput = input({ settings: settings([pot(), pot({ id: "pot-2", label: "Pot two", keyFile: "pot-2.key" })]) });

/** A pot whose cycle ends four days after "now", `left` cents left, having spent `dailyAverageCents` on each of the last seven days. */
function potEndingInFourDaysWith(left: number, options: { readonly dailyAverageCents: number }): BoardInput {
  const now = new Date(2030, 0, 28, 12, 0, 0);
  const lines = [22, 23, 24, 25, 26, 27, 28].map((day) => settle(`spend-${String(day)}`, options.dailyAverageCents, localNoon(day)));
  const grantCents = left + 7 * options.dailyAverageCents;
  return input({ now, settings: settings([pot({ grantUsd: grantCents / 100 })]), ledger: { lines, badLines: 0 } });
}

const potWarnings = (board: Board): Board["needsYou"] => board.needsYou.filter((entry) => entry.kind === "pot");

describe("buildBoard", () => {
  it("names the pot that is spending and the one that is next", () => {
    expect(buildBoard(twoUsablePots).pots.map((p) => p.state)).toEqual(["spending", "next"]);
  });

  it("keeps unconfirmed, held and empty pots out, and says a pot with a running job is spending", () => {
    const pots = [
      pot({ id: "pot-a", label: "A", keyFile: "a.key", confirmedNoCard: false }),
      pot({ id: "pot-b", label: "B", keyFile: "b.key", confirmedNoCard: false }),
      pot({ id: "pot-c", label: "C", keyFile: "c.key", hold: "kept for another use" }),
      pot({ id: "pot-d", label: "D", keyFile: "d.key" }),
      pot({ id: "pot-e", label: "E", keyFile: "e.key" }),
      pot({ id: "pot-f", label: "F", keyFile: "f.key" }),
      pot({ id: "pot-g", label: "G", keyFile: "g.key" }),
    ];
    const running = job("runs-in-e", [["waiting", 30], ["reserved", 20], ["building", 10]], { pot: "pot-e" });
    const b = buildBoard(
      input({
        settings: settings(pots),
        jobs: [running],
        emptyUntil: new Map([["pot-d", "2030-02-01"]]),
        keyFiles: new Map([["pot-a", false], ["pot-b", true]]),
      }),
    );
    // pot-e runs a job and, still under its limit with the same cycle, is also choosePot's pick; the next free one is pot-f.
    expect(b.pots.map((p) => [p.id, p.state, p.note])).toEqual([
      ["pot-a", "unconfirmed", "not linked"],
      ["pot-b", "unconfirmed", null],
      ["pot-c", "held", "kept for another use"],
      ["pot-d", "empty", "empty until 2030-02-01"],
      ["pot-e", "spending", null],
      ["pot-f", "next", null],
      ["pot-g", "ready", null],
    ]);
    expect(b.pots[4]).toMatchObject({ label: "E", grantCents: 10000, leftCents: 10000, cycleEnds: "2030-02-01" });
  });

  it("warns four days ahead that a pot will lose about $120", () => {
    const b = buildBoard(potEndingInFourDaysWith(16000, { dailyAverageCents: 1000 }));
    expect(b.needsYou).toContainEqual(expect.objectContaining({ kind: "pot", title: expect.stringContaining("will lose about $120") }));
    expect(potWarnings(b)[0]?.title).toBe("Pot one will lose about $120 on Fri 1 Feb");
  });

  it("does not warn when the projected loss is $20 or less, the cycle ends more than seven days away, or the pot is held", () => {
    // 16000 left, 3500 a day for four days: exactly $20 would be lost.
    expect(potWarnings(buildBoard(potEndingInFourDaysWith(16000, { dailyAverageCents: 3500 })))).toEqual([]);
    // On the 21st the cycle ends eleven days away.
    expect(potWarnings(buildBoard(input({ settings: settings([pot({ grantUsd: 500 })]) })))).toEqual([]);
    const held = potEndingInFourDaysWith(16000, { dailyAverageCents: 1000 });
    const heldPots = held.settings.pots.map((p) => ({ ...p, hold: "kept for another use" }));
    expect(potWarnings(buildBoard({ ...held, settings: settings(heldPots) }))).toEqual([]);
  });

  it("puts reserved, building, collected and ready jobs in hand, and held ones only in the record", () => {
    const jobs = [
      job("a-reserved", [["waiting", 50], ["reserved", 40]], { reservedAt: minutesBefore(40) }),
      job("b-building", [["waiting", 50], ["reserved", 40], ["building", 30]], {
        startedAt: minutesBefore(30),
        doing: { at: minutesBefore(1), text: "running pnpm test" },
      }),
      job("c-collected", [["waiting", 50], ["reserved", 40], ["building", 30], ["collected", 5]], { startedAt: minutesBefore(31), costCents: 120 }),
      job("d-ready", [["waiting", 50], ["reserved", 40], ["building", 30], ["collected", 5], ["ready", 4]], { startedAt: minutesBefore(32), costCents: 287 }),
      job("e-held", [["waiting", 50], ["reserved", 40], ["building", 30], ["collected", 5], ["held", 3, "it touches a sensitive area, so a person looks first"]], { costCents: 99 }),
      job("f-waiting", [["waiting", 50]]),
      job("g-waiting", [["waiting", 49]]),
    ];
    const b = buildBoard(input({ jobs }));
    expect(b.inHand.map((h) => [h.id, h.stage])).toEqual([
      ["a-reserved", "starting"],
      ["b-building", "building"],
      ["c-collected", "being-checked"],
      ["d-ready", "opening-pr"],
    ]);
    expect(b.inHand[1]).toEqual({ id: "b-building", title: "Title of b-building", source: "defect:b-building", stage: "building", doing: "running pnpm test", costCents: null, startedAt: minutesBefore(30) });
    expect(b.inHand[3]).toMatchObject({ costCents: 287 });
    expect(b.waiting).toEqual({ count: 2, next: ["Title of f-waiting", "Title of g-waiting"] });
    expect(b.record.filter((r) => r.kind === "held")).toEqual([
      { at: minutesBefore(3), kind: "held", title: "Title of e-held", pr: null, prState: null, reason: "it touches a sensitive area, so a person looks first", costCents: null },
    ]);
  });

  it("keeps the record newest first, from every job's history, at most 60 entries", () => {
    const landed = job("landed", [["waiting", 90], ["reserved", 80], ["building", 70], ["collected", 30], ["ready", 20], ["pr-open", 10, "draft pull request #468 opened"]], {
      costCents: 287,
      pr: { number: 468, url: "https://github.com/o/r/pull/468", draft: true },
    });
    const merged = job("merged", [["waiting", 95], ["reserved", 85], ["building", 75], ["collected", 35], ["ready", 25], ["pr-open", 15], ["merged", 5]], {
      pr: { number: 470, url: "https://github.com/o/r/pull/470", draft: false },
    });
    const out = job("out", [["waiting", 60], ["reserved", 50], ["building", 40], ["collected", 12], ["thrown-out", 11, "the defect is no longer there"]], { costCents: 31 });
    const failed = job("failed", [["waiting", 66], ["reserved", 64], ["failed", 62, "no session turned up within ten minutes of the last start"]]);
    const ledger: Ledger = { lines: [settle("landed", 287, minutesBefore(30)), settle("merged", 140, minutesBefore(35)), settle("out", 31, minutesBefore(12))], badLines: 0 };
    const b = buildBoard(input({ jobs: [failed, landed, merged, out], ledger }));
    expect(b.record.map((r) => [r.kind, r.title, r.pr, r.prState, r.reason, r.costCents])).toEqual([
      ["pr", "Title of landed", 468, "draft", null, 287],
      ["out", "Title of out", null, null, "the defect is no longer there", 31],
      ["pr", "Title of merged", 470, "merged", null, 140],
      ["start", "Title of out", null, null, null, null],
      ["alarm", "Title of failed", null, null, "no session turned up within ten minutes of the last start", null],
      ["start", "Title of landed", null, null, null, null],
      ["start", "Title of merged", null, null, null, null],
    ]);
    const many = Array.from({ length: 70 }, (_, index) => job(`job-${String(index).padStart(2, "0")}`, [["waiting", 200], ["reserved", 150], ["building", 100 - index]]));
    const record = buildBoard(input({ jobs: many })).record;
    expect(record).toHaveLength(60);
    expect(record[0]?.title).toBe("Title of job-69");
  });

  it("gives each run's cost from the ledger, so a requeued job's first run keeps its figure", () => {
    const requeued = job(
      "twice",
      [["waiting", 100], ["reserved", 95], ["building", 90], ["collected", 80], ["ready", 70], ["thrown-out", 60, "master moved under it"], ["waiting", 60, "requeued"], ["reserved", 50], ["building", 40], ["collected", 30], ["ready", 20], ["pr-open", 10]],
      { attempts: 1, costCents: 250, pr: { number: 9, url: "https://github.com/o/r/pull/9", draft: true } },
    );
    const ledger: Ledger = { lines: [settle("twice", 180, minutesBefore(80)), settle("twice", 250, minutesBefore(30))], badLines: 0 };
    const b = buildBoard(input({ jobs: [requeued], ledger }));
    expect(b.record.filter((r) => r.kind !== "start").map((r) => [r.kind, r.costCents])).toEqual([
      ["pr", 250],
      ["out", 180],
    ]);
  });

  it("counts today's landings and throw-outs on the local date, and the day's spend against the ceiling", () => {
    const today = job("today", [["waiting", 300], ["ready", 200], ["pr-open", 100]], { pr: { number: 1, url: "https://github.com/o/r/pull/1", draft: true } });
    const yesterday = job("yesterday", [["waiting", 3000], ["ready", 2000], ["pr-open", 24 * 60 + 10]], { pr: { number: 2, url: "https://github.com/o/r/pull/2", draft: true } });
    const outToday = job("out-today", [["waiting", 300], ["collected", 200], ["thrown-out", 100, "verifier: FAILED"]]);
    const requeued = job("requeued", [["waiting", 300], ["ready", 200], ["thrown-out", 100, "master moved under it"], ["waiting", 99, "requeued"]]);
    const ledger: Ledger = { lines: [settle("today", 1200, minutesBefore(100)), settle("yesterday", 900, minutesBefore(24 * 60 + 10))], badLines: 0 };
    const b = buildBoard(input({ jobs: [today, yesterday, outToday, requeued], ledger }));
    expect(b.today).toEqual({ date: "2030-01-21", spentCents: 1200, capCents: 4000, landed: 1, thrownOut: 1 });
  });

  it("counts on today's spend a reservation made on an earlier day only while a job holds it, while its folder cannot be read, or for a day when its job is not in the queue (the review's R1)", () => {
    const reserve = (jobId: string, amountCents: number, ts: string): LedgerLine => ({ v: 2, kind: "reserve", ts, pot: "pot-1", cycle: CYCLE, job: jobId, amountCents });
    const yesterdayAt = (hours: number): string => new Date(2030, 0, 20, hours, 0, 0).toISOString();
    const ledger: Ledger = {
      lines: [
        reserve("held", 450, yesterdayAt(10)),
        reserve("dead", 2500, yesterdayAt(10)),
        reserve("unread", 300, yesterdayAt(10)),
        reserve("gone", 700, yesterdayAt(10)),
        reserve("gone-late", 600, yesterdayAt(20)),
        reserve("fresh", 200, minutesBefore(60)),
      ],
      badLines: 0,
    };
    const jobs = [job("held", [["waiting", 27 * 60], ["reserved", 26 * 60], ["building", 25 * 60]]), job("dead", [["waiting", 30 * 60]]), job("fresh", [["waiting", 120]])];
    const b = buildBoard(input({ jobs, ledger, unreadable: ["unread"] }));
    expect(b.today.spentCents).toBe(450 + 300 + 600 + 200);
    // What today counts though no job holds it is named, so a shift it stops from reserving says why. A reservation
    // a job holds is not, nor one that no longer counts, nor an unreadable folder's, which has an alarm of its own.
    expect(b.needsYou.filter((entry) => entry.title === "Today's spend counts a reservation no job holds")).toEqual([
      {
        kind: "alarm",
        title: "Today's spend counts a reservation no job holds",
        detail: `gone-late is not in the queue, but its reservation of $6.00 in pot-1, made at ${yesterdayAt(20)}, is still open: its folder was removed while it held a place, or it is a frames trial's (running, or unsure whether its session was made). It counts against the day's ceiling until ${new Date(2030, 0, 21, 20, 0, 0).toISOString()}.`,
      },
      {
        kind: "alarm",
        title: "Today's spend counts a reservation no job holds",
        detail: `Title of fresh (fresh) is waiting, but its reservation of $2.00 in pot-1, made at ${minutesBefore(60)}, is still open: the save after it was written did not land. It counts against today's ceiling until the job is reserved again or the day ends.`,
      },
    ]);
  });

  it("counts and names a reservation made before its job was admitted as an earlier job's of the same id, for a day after it was made (the review's N3)", () => {
    // Job again was building on a $25 reservation made at 22:00 yesterday. A person removed its folder and added the
    // same brief again three hours ago, so the job in the queue waits, and the old session may still be spending.
    const made = new Date(2030, 0, 20, 22, 0, 0).toISOString();
    const ledger: Ledger = { lines: [{ v: 2, kind: "reserve", ts: made, pot: "pot-1", cycle: CYCLE, job: "again", amountCents: 2500 }], badLines: 0 };
    const again = job("again", [["waiting", 180]]);
    const b = buildBoard(input({ jobs: [again], ledger }));
    expect(b.today.spentCents).toBe(2500);
    expect(b.needsYou.filter((entry) => entry.title === "Today's spend counts a reservation no job holds")).toEqual([
      {
        kind: "alarm",
        title: "Today's spend counts a reservation no job holds",
        detail: `Title of again (again) was added at ${minutesBefore(180)}, after the reservation of $25.00 in pot-1, made at ${made}, for its id: that reservation is an earlier job's, whose folder was removed while it held a place. It counts against the day's ceiling until ${new Date(2030, 0, 21, 22, 0, 0).toISOString()}.`,
      },
    ]);
    // A day after it was made it counts and is named no more.
    const later = buildBoard(input({ jobs: [again], ledger, now: new Date(2030, 0, 21, 22, 30, 0) }));
    expect(later.today.spentCents).toBe(0);
    expect(later.needsYou.filter((entry) => entry.title === "Today's spend counts a reservation no job holds")).toEqual([]);
  });

  it("sums the month over usable pots' current cycles only", () => {
    const pots = [pot(), pot({ id: "pot-2", label: "Pot two", keyFile: "pot-2.key", hold: "kept for another use", grantUsd: 50 })];
    const lastCycle = settle("old", 999, new Date(2029, 11, 20, 12).toISOString(), "pot-1", "2029-12-01");
    const ledger: Ledger = { lines: [settle("a", 450, minutesBefore(60)), settle("b", 300, minutesBefore(60), "pot-2"), lastCycle], badLines: 0 };
    expect(buildBoard(input({ settings: settings(pots), ledger })).month).toEqual({ spentCents: 450, grantCents: 10000 });
  });

  it("asks for a person when a job has been stuck with a reason for thirty minutes since its last move", () => {
    const reason = "following session sesn_1 failed, tried again next tick: outside failure: Connection error.";
    // The reason was saved a minute ago, but the job last moved 31 minutes ago.
    const stuck = job("stuck", [["waiting", 60], ["reserved", 50], ["building", 31]], { reason, updatedAt: minutesBefore(1) });
    const fresh = job("fresh", [["waiting", 60], ["reserved", 50], ["building", 29]], { reason, updatedAt: minutesBefore(1) });
    const quiet = job("quiet", [["waiting", 60], ["reserved", 50], ["building", 45]]);
    const waiting = job("waiting", [["waiting", 120]], { reason: "no pot can pay: pot-1: 2 already running" });
    const b = buildBoard(input({ jobs: [stuck, fresh, quiet, waiting] }));
    expect(b.needsYou.filter((entry) => entry.title === "A job is stuck")).toEqual([
      { kind: "alarm", title: "A job is stuck", detail: `Title of stuck (stuck) has been building for 31 minutes: ${reason}` },
    ]);
  });

  it("asks for a person when a ready job's delivery has kept failing for thirty minutes", () => {
    const reason = "gh could not open the pull request (the branch is pushed; the next try looks for one first): HTTP 502";
    const through = [["waiting", 120], ["reserved", 110], ["building", 100], ["collected", 60]] as const;
    // Ready for fifty minutes, the same retry reason saved since its first failed try.
    const stuck = job("ready-stuck", [...through, ["ready", 50]], { reason, updatedAt: minutesBefore(48) });
    const fresh = job("ready-fresh", [...through, ["ready", 20]], { reason, updatedAt: minutesBefore(18) });
    const quiet = job("ready-quiet", [...through, ["ready", 50]]);
    const b = buildBoard(input({ jobs: [stuck, fresh, quiet] }));
    expect(b.needsYou.filter((entry) => entry.title === "A job is stuck")).toEqual([
      { kind: "alarm", title: "A job is stuck", detail: `Title of ready-stuck (ready-stuck) has been ready for 50 minutes: ${reason}` },
    ]);
  });

  it("asks for a key file a usable pot is missing", () => {
    const b = buildBoard(input({ keyFiles: new Map([["pot-1", false]]) }));
    expect(b.needsYou).toContainEqual({ kind: "key", title: "Pot one has no key file", detail: "pot-1.key is not in the key folder, so a job reserved in this pot cannot start." });
  });

  it("puts the tick's heartbeat and alarms on the board as given, alarms first and once each", () => {
    const heartbeat = { hadWork: true, hadCredit: true, hadRoom: false, lastStartAt: minutesBefore(5) };
    const alarm = { kind: "alarm" as const, title: "The ledger has a line that cannot be read", detail: "1 line" };
    const b = buildBoard({ ...potEndingInFourDaysWith(16000, { dailyAverageCents: 1000 }), heartbeat, alarms: [alarm, alarm] });
    expect(b.heartbeat).toEqual(heartbeat);
    expect(b.needsYou[0]).toEqual(alarm);
    expect(b.needsYou.filter((entry) => entry.title === alarm.title)).toHaveLength(1);
    expect(b.paused).toBeNull();
    expect(b.writtenAt).toBe(new Date(2030, 0, 28, 12, 0, 0).toISOString());
  });

  it("works out a heartbeat from the files alone when the tick gives none, never inventing lastStartAt", () => {
    const waiting = job("w", [["waiting", 10]]);
    const started = job("s", [["waiting", 50], ["reserved", 45], ["building", 40]], { startedAt: minutesBefore(40) });
    expect(buildBoard(input({ jobs: [waiting, started] })).heartbeat).toEqual({ hadWork: true, hadCredit: true, hadRoom: true, lastStartAt: null });
    expect(buildBoard(input({ jobs: [waiting], ledger: { lines: [], badLines: 1 } })).heartbeat.hadRoom).toBe(false);
    expect(buildBoard(input()).heartbeat).toMatchObject({ hadWork: false });
  });
});

describe("writeBoard", () => {
  let root = "";
  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), "shift-board-"));
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("writes board.json in the contract's shape, leaving no temporary file", async () => {
    const heartbeat = { hadWork: true, hadCredit: true, hadRoom: true, lastStartAt: minutesBefore(5) };
    const jobs = [
      job("landed", [["waiting", 90], ["reserved", 80], ["building", 70], ["collected", 30], ["ready", 20], ["pr-open", 10]], { pr: { number: 468, url: "https://github.com/o/r/pull/468", draft: true } }),
      job("in-hand", [["waiting", 90], ["reserved", 80], ["building", 70]], { startedAt: minutesBefore(70), runId: RUN_ID }),
      job("w", [["waiting", 10]]),
    ];
    const board = buildBoard({ ...potEndingInFourDaysWith(16000, { dailyAverageCents: 1000 }), jobs, heartbeat });
    await writeBoard(root, board);
    expect(await readdir(root)).toEqual(["board.json"]);
    const text = await readFile(path.join(root, "board.json"), "utf8");
    // A start's run id is the shift's own bookkeeping: it never reaches the board.
    expect(text).not.toContain(RUN_ID);
    expect(text).not.toContain("runId");
    const raw = JSON.parse(text) as Board;
    // R18: the shape is a contract with another session; these are its keys, in its order.
    expect(Object.keys(raw)).toEqual(["v", "writtenAt", "heartbeat", "paused", "today", "month", "pots", "inHand", "waiting", "record", "needsYou"]);
    expect(Object.keys(raw.heartbeat)).toEqual(["hadWork", "hadCredit", "hadRoom", "lastStartAt"]);
    expect(Object.keys(raw.today)).toEqual(["date", "spentCents", "capCents", "landed", "thrownOut"]);
    expect(Object.keys(raw.month)).toEqual(["spentCents", "grantCents"]);
    expect(Object.keys(raw.pots[0] ?? {})).toEqual(["id", "label", "state", "grantCents", "leftCents", "cycleEnds", "note"]);
    expect(Object.keys(raw.inHand[0] ?? {})).toEqual(["id", "title", "source", "stage", "doing", "costCents", "startedAt"]);
    expect(Object.keys(raw.waiting)).toEqual(["count", "next"]);
    expect(Object.keys(raw.record[0] ?? {})).toEqual(["at", "kind", "title", "pr", "prState", "reason", "costCents"]);
    expect(Object.keys(raw.needsYou[0] ?? {})).toEqual(["kind", "title", "detail"]);
    expect(raw.v).toBe(1);
    expect(await readBoard(root)).toEqual(board);
  });

  it("refuses a board off the contract and leaves the old file alone", async () => {
    const board = buildBoard(input());
    await writeBoard(root, board);
    const before = await readFile(path.join(root, "board.json"), "utf8");
    await expect(writeBoard(root, { ...board, extra: true } as Board)).rejects.toThrow();
    await expect(writeBoard(root, { ...board, today: { ...board.today, spentCents: 1.5 } })).rejects.toThrow();
    expect(await readFile(path.join(root, "board.json"), "utf8")).toBe(before);
    expect(await readdir(root)).toEqual(["board.json"]);
  });

  it("reads no board when none was written", async () => {
    expect(await readBoard(root)).toBeNull();
  });

  it("holds every time in UTC with a Z, whatever offset a job file used", async () => {
    const offset = job("offset", [["waiting", 50], ["reserved", 45], ["building", 40]], {
      startedAt: "2030-01-21T12:20:00+01:00",
      history: [
        { at: "2030-01-21T12:10:00+01:00", status: "waiting", note: "admitted" },
        { at: "2030-01-21T12:20:00+01:00", status: "building", note: "started" },
      ],
    });
    const board = buildBoard(input({ jobs: [offset], heartbeat: { hadWork: true, hadCredit: true, hadRoom: true, lastStartAt: "2030-01-21T12:20:00+01:00" } }));
    expect(board.record[0]?.at).toBe("2030-01-21T11:20:00.000Z");
    expect(board.inHand[0]?.startedAt).toBe("2030-01-21T11:20:00.000Z");
    expect(board.heartbeat.lastStartAt).toBe("2030-01-21T11:20:00.000Z");
    await writeBoard(root, board);
    // The contract's own check refuses an offset that slipped past the build.
    await expect(writeBoard(root, { ...board, writtenAt: "2030-01-21T13:00:00+01:00" })).rejects.toThrow();
  });

  it("keeps the minimal board, the tick's last resort, inside the contract", async () => {
    const alarm = { kind: "alarm" as const, title: "The tick could not finish", detail: "the queue cannot be listed" };
    const board = minimalBoard(settings([pot()]), NOW, alarm);
    await writeBoard(root, board);
    expect(await readBoard(root)).toEqual(board);
    expect(board).toMatchObject({ writtenAt: NOW.toISOString(), needsYou: [alarm], pots: [], today: { date: "2030-01-21", capCents: 4000 } });
  });
});
