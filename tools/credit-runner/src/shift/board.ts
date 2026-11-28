import { readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { replaceFile } from "../atomic-file.js";
import { CONTROL_JUDGED } from "./controls.js";
import { admittedAt, EXTRA_SESSION_SUFFIX, EXTRA_SESSIONS_NOTE, type JobState, type JobStatus } from "./jobs.js";
import { commitments, committedCents, dayCommittedCents, madeSinceAdmission, UNQUEUED_RESERVATION_MS, type Ledger } from "./ledger.js";
import { dollars, localDay, toCents } from "./measures.js";
import { choosePot, currentCycle, leftCents } from "./pots.js";
import { DEFAULT_BUDGET_CENTS, isEmptyNow, isUsable, queueView, roomOf, runningPerPot, type Heartbeat } from "./room.js";
import type { Pot, ShiftSettings } from "./settings.js";

/**
 * The snapshot the owner's local dashboard reads, `<workRoot>/board.json`.
 * Its shape is a contract with the board plan (R18): the interface below is
 * that contract, and writeBoard refuses anything off it. All times are ISO
 * UTC, all money integer cents.
 */
export interface Board {
  readonly v: 1;
  readonly writtenAt: string;
  readonly heartbeat: { readonly hadWork: boolean; readonly hadCredit: boolean; readonly hadRoom: boolean; readonly lastStartAt: string | null };
  readonly paused: { readonly at: string; readonly reason: string } | null;
  readonly today: { readonly date: string; readonly spentCents: number; readonly capCents: number; readonly landed: number; readonly thrownOut: number };
  readonly month: { readonly spentCents: number; readonly grantCents: number };
  readonly pots: readonly { readonly id: string; readonly label: string; readonly state: "spending" | "next" | "ready" | "held" | "empty" | "unconfirmed"; readonly grantCents: number; readonly leftCents: number; readonly cycleEnds: string; readonly note: string | null }[];
  readonly inHand: readonly { readonly id: string; readonly title: string; readonly source: string; readonly stage: "starting" | "building" | "being-checked" | "opening-pr"; readonly doing: string | null; readonly costCents: number | null; readonly startedAt: string | null }[];
  readonly waiting: { readonly count: number; readonly next: readonly string[] };
  readonly record: readonly { readonly at: string; readonly kind: "pr" | "out" | "held" | "start" | "alarm"; readonly title: string; readonly pr: number | null; readonly prState: "draft" | "ready" | "merged" | "closed" | null; readonly reason: string | null; readonly costCents: number | null }[];
  readonly needsYou: readonly { readonly kind: "look" | "pot" | "key" | "alarm"; readonly title: string; readonly detail: string }[];
}

export type NeedsYou = Board["needsYou"][number];
type PotRow = Board["pots"][number];
type InHand = Board["inHand"][number];
type RecordEntry = Board["record"][number];

export const BOARD_FILE = "board.json";
const RECORD_LIMIT = 60;
const WAITING_SHOWN = 8;
const STUCK_MS = 30 * 60_000;
/** The pot-loss warning looks this many days ahead, and averages the spend of this many days back. */
const LOSS_DAYS = 7;
const LOSS_WARNING_CENTS = 2000;
const DAY_MS = 86_400_000;

/** Every time on the board is UTC, written with a Z: the contract allows no offset. */
const isoTime = z.iso.datetime();
const count = z.number().int().nonnegative();
const cents = z.number().int();
const text = z.string();

const boardSchema = z.strictObject({
  v: z.literal(1),
  writtenAt: isoTime,
  heartbeat: z.strictObject({ hadWork: z.boolean(), hadCredit: z.boolean(), hadRoom: z.boolean(), lastStartAt: isoTime.nullable() }),
  paused: z.strictObject({ at: isoTime, reason: text }).nullable(),
  today: z.strictObject({ date: z.iso.date(), spentCents: count, capCents: count, landed: count, thrownOut: count }),
  month: z.strictObject({ spentCents: count, grantCents: count }),
  pots: z.array(
    z.strictObject({
      id: text,
      label: text,
      state: z.enum(["spending", "next", "ready", "held", "empty", "unconfirmed"]),
      grantCents: count,
      leftCents: cents,
      cycleEnds: z.iso.date(),
      note: text.nullable(),
    }),
  ),
  inHand: z.array(
    z.strictObject({
      id: text,
      title: text,
      source: text,
      stage: z.enum(["starting", "building", "being-checked", "opening-pr"]),
      doing: text.nullable(),
      costCents: count.nullable(),
      startedAt: isoTime.nullable(),
    }),
  ),
  waiting: z.strictObject({ count, next: z.array(text).max(WAITING_SHOWN) }),
  record: z
    .array(
      z.strictObject({
        at: isoTime,
        kind: z.enum(["pr", "out", "held", "start", "alarm"]),
        title: text,
        pr: z.number().int().positive().nullable(),
        prState: z.enum(["draft", "ready", "merged", "closed"]).nullable(),
        reason: text.nullable(),
        costCents: count.nullable(),
      }),
    )
    .max(RECORD_LIMIT),
  needsYou: z.array(z.strictObject({ kind: z.enum(["look", "pot", "key", "alarm"]), title: text, detail: text })),
});

/** The contract's own check: a board off it is refused, never written. Its output keeps the contract's key order. */
function parseBoard(raw: unknown): Board {
  return boardSchema.parse(raw);
}

export interface BoardInput {
  readonly settings: ShiftSettings;
  readonly jobs: readonly JobState[];
  /** The job folders whose state cannot be read (a folder's name is its job's id); left out, none. */
  readonly unreadable?: readonly string[];
  readonly ledger: Ledger;
  readonly paused: { readonly at: string; readonly reason: string } | null;
  readonly emptyUntil: ReadonlyMap<string, string>;
  readonly now: Date;
  /** R32: the tick's heartbeat. Without one (the status command), it is worked out from the files alone. */
  readonly heartbeat?: Heartbeat;
  /** The tick's own alarms (R21, R33, R36), shown first, in the order given. */
  readonly alarms?: readonly NeedsYou[];
  /** Pot id -> whether its key file exists, checked without reading it (R36's "not linked"). */
  readonly keyFiles?: ReadonlyMap<string, boolean>;
}

const STAGES: Partial<Record<JobStatus, InHand["stage"]>> = {
  reserved: "starting",
  building: "building",
  collected: "being-checked",
  ready: "opening-pr",
};
const STAGE_ORDER: readonly InHand["stage"][] = ["starting", "building", "being-checked", "opening-pr"];

const byId = (a: JobState, b: JobState): number => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
/** A job file can carry a time with an offset; the board shows the same instant in UTC. */
const utc = (at: string): string => new Date(at).toISOString();
const utcOrNull = (at: string | null): string | null => (at === null ? null : utc(at));
const lastMoveAt = (job: JobState): string => job.history.at(-1)?.at ?? job.updatedAt;
const dayOf = (at: string): string => localDay(new Date(at));

/** Whole days since 1970 for a YYYY-MM-DD date, free of time zones. */
function dayNumber(ymd: string): number {
  const [year = 1970, month = 1, day = 1] = ymd.split("-").map(Number);
  return Date.UTC(year, month - 1, day) / DAY_MS;
}

const dayText = (day: number): string => new Date(day * DAY_MS).toISOString().slice(0, 10);
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

/** "Fri 1 Feb" for 2030-02-01. */
function dayName(ymd: string): string {
  const date = new Date(dayNumber(ymd) * DAY_MS);
  return `${WEEKDAYS[date.getUTCDay()] ?? ""} ${String(date.getUTCDate())} ${MONTHS[date.getUTCMonth()] ?? ""}`;
}

/** Without the tick's heartbeat: work, credit and room from the files, and no lastStartAt (only the tick knows it). */
function heartbeatFromFiles(input: BoardInput): Heartbeat {
  const room = roomOf({ ...input, openPrs: { kind: "not-asked" }, unreadable: input.unreadable ?? [] });
  return { hadWork: room.hadWork, hadCredit: room.hadCredit, hadRoom: room.hadRoom, lastStartAt: null };
}

/**
 * Pot states, first match wins: unconfirmed (note "not linked" when its key
 * file is absent), held (the hold is the note), empty (until the marked day),
 * spending (the pot choosePot would pick for a default-budget job now, or one
 * running a job), next (the pick once those are set aside), ready.
 */
function potRows(input: BoardInput): PotRow[] {
  const { settings, ledger, emptyUntil, now } = input;
  const running = runningPerPot(input.jobs);
  const pick = (pots: readonly Pot[]): string | null => {
    const choice = choosePot({ pots, ledger, budgetCents: DEFAULT_BUDGET_CENTS, running, maxRunningPerPot: settings.maxRunningPerPot, emptyUntil, now });
    return choice.ok ? choice.pot.id : null;
  };
  const spending = new Set<string>();
  const chosen = pick(settings.pots);
  if (chosen !== null) spending.add(chosen);
  for (const pot of settings.pots) if ((running.get(pot.id) ?? 0) > 0) spending.add(pot.id);
  const next = pick(settings.pots.filter((pot) => !spending.has(pot.id)));

  return settings.pots.map((pot) => {
    let state: PotRow["state"] = "ready";
    let note: string | null = null;
    if (!pot.confirmedNoCard) {
      state = "unconfirmed";
      note = input.keyFiles?.get(pot.id) === false ? "not linked" : null;
    } else if (pot.hold !== null) {
      state = "held";
      note = pot.hold;
    } else if (isEmptyNow(pot, emptyUntil, now)) {
      state = "empty";
      note = `empty until ${(emptyUntil.get(pot.id) ?? "").slice(0, 10)}`;
    } else if (spending.has(pot.id)) {
      state = "spending";
    } else if (pot.id === next) {
      state = "next";
    }
    return { id: pot.id, label: pot.label, state, grantCents: toCents(pot.grantUsd), leftCents: leftCents(pot, ledger, now), cycleEnds: currentCycle(pot, now).end, note };
  });
}

/** Jobs in hand, in the order work flows (starting first), each stage oldest first. */
function inHandOf(jobs: readonly JobState[]): InHand[] {
  const rows: { readonly row: InHand; readonly since: string }[] = [];
  for (const job of jobs) {
    const stage = STAGES[job.status];
    if (stage === undefined) continue;
    rows.push({
      since: lastMoveAt(job),
      row: { id: job.id, title: job.title, source: job.source, stage, doing: job.doing?.text ?? null, costCents: job.costCents, startedAt: utcOrNull(job.startedAt) },
    });
  }
  return rows
    .sort((a, b) => STAGE_ORDER.indexOf(a.row.stage) - STAGE_ORDER.indexOf(b.row.stage) || Date.parse(a.since) - Date.parse(b.since))
    .map(({ row }) => row);
}

function prStateOf(job: JobState): RecordEntry["prState"] {
  if (job.pr === null) return null;
  if (job.status === "merged") return "merged";
  if (job.status === "closed") return "closed";
  return job.pr.draft ? "draft" : "ready";
}

/**
 * The night's record from every job's history, newest first, at most 60. A
 * run's cost is the ledger's settle for it: the n-th collect of a job is its
 * n-th settle, so a requeued job's first run keeps its own figure.
 */
function recordOf(jobs: readonly JobState[], ledger: Ledger): RecordEntry[] {
  const settles = new Map<string, number[]>();
  for (const line of ledger.lines) {
    if (line.kind === "settle") settles.set(line.job, [...(settles.get(line.job) ?? []), line.costCents]);
  }
  const entries: RecordEntry[] = [];
  for (const job of jobs) {
    let runs = 0;
    for (const entry of job.history) {
      // A control's judgement is a note on the job, not a second move to its status.
      if (entry.note.startsWith(CONTROL_JUDGED)) continue;
      if (entry.status === "collected") runs += 1;
      const costCents = runs > 0 ? (settles.get(job.id)?.[runs - 1] ?? null) : null;
      const base = { at: utc(entry.at), title: job.title, pr: null, prState: null, reason: null, costCents: null };
      // Sessions stopped beside the one a start adopted: a note, shown as an alarm, not a second start.
      if (entry.note.startsWith(EXTRA_SESSIONS_NOTE)) entries.push({ ...base, kind: "alarm", reason: entry.note });
      else if (entry.status === "building") entries.push({ ...base, kind: "start" });
      else if (entry.status === "pr-open") entries.push({ ...base, kind: "pr", pr: job.pr?.number ?? null, prState: prStateOf(job), costCents });
      else if (entry.status === "thrown-out") entries.push({ ...base, kind: "out", reason: entry.note, costCents });
      else if (entry.status === "held") entries.push({ ...base, kind: "held", reason: entry.note, costCents });
      else if (entry.status === "failed") entries.push({ ...base, kind: "alarm", reason: entry.note, costCents });
    }
  }
  return entries.sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, RECORD_LIMIT);
}

/** Jobs in hand: a reason held this long in one of them means the job is not moving. */
const STUCK_STATUSES: readonly JobStatus[] = ["reserved", "building", "collected", "ready"];

/**
 * A job that has held a reason for 30 minutes since its last move, in
 * reserved, building, collected or ready. A ready job holds a reason only
 * while its delivery keeps failing (a retry, or this PC's set-up), so one
 * that has failed for half an hour is named too.
 */
function stuckJobs(jobs: readonly JobState[], now: Date): NeedsYou[] {
  const stuck: NeedsYou[] = [];
  for (const job of jobs) {
    if (job.reason === null || !STUCK_STATUSES.includes(job.status)) continue;
    const ms = now.getTime() - Date.parse(lastMoveAt(job));
    if (ms < STUCK_MS) continue;
    stuck.push({ kind: "alarm", title: "A job is stuck", detail: `${job.title} (${job.id}) has been ${job.status} for ${String(Math.floor(ms / 60_000))} minutes: ${job.reason}` });
  }
  return stuck;
}

/** How long the board asks about sessions a start stopped beside the one it adopted. */
const EXTRA_SESSIONS_SHOWN_MS = DAY_MS;

/**
 * For a day after a session was stopped as an extra, from the ledger's extra
 * lines: one a start found beside the session it adopted, or one the tick's
 * sweep found that no job held, whether or not its job's folder is still in
 * the queue. Each was counted at the most it could have spent, not known, so a
 * person may want the platform's own figures.
 */
function extraSessions(jobs: readonly JobState[], ledger: Ledger, now: Date): NeedsYou[] {
  const titles = new Map(jobs.map((job) => [job.id, job.title]));
  const found: NeedsYou[] = [];
  for (const line of ledger.lines) {
    if (line.kind !== "settle" || !line.job.endsWith(EXTRA_SESSION_SUFFIX) || now.getTime() - Date.parse(line.ts) >= EXTRA_SESSIONS_SHOWN_MS) continue;
    const jobId = line.job.slice(0, -EXTRA_SESSION_SUFFIX.length);
    const title = titles.get(jobId);
    const named = title === undefined ? `job ${jobId}, which is not in the queue` : `${title} (${jobId})`;
    found.push({
      kind: "alarm",
      title: "A session no job followed was stopped",
      detail: `${named}: session ${line.sessionId ?? "(no id)"} in ${line.pot} was stopped and counted at ${dollars(line.costCents)}, not known`,
    });
  }
  return found;
}

/** The alarm for a reservation that today's spend counts though no job holds it. */
export const UNHELD_RESERVATION = "Today's spend counts a reservation no job holds";

/**
 * Each open reservation that today's spend counts though no job in the queue
 * holds a place for it: one made today whose job waits (the save after its
 * reserve line did not land, or the tick was killed between the two), one
 * whose job is no longer in the queue, and one made before its queued job was
 * admitted, an earlier job's of the same id (dayCommittedCents counts those
 * two for a day). It counts against the day's ceiling all the same, so a
 * shift that it stops from reserving says why. A reservation a job holds is
 * not named, nor one that no longer counts, nor an unreadable folder's: that
 * folder has its own alarm.
 */
function unheldReservations(input: BoardInput): NeedsYou[] {
  const { jobs, ledger, now } = input;
  const today = localDay(now);
  const queue = queueView(jobs, input.unreadable ?? [], now);
  const queued = new Map(jobs.map((job) => [job.id, job]));
  const found: NeedsYou[] = [];
  for (const item of commitments(ledger)) {
    if (!item.open || queue.unreadable.has(item.job)) continue;
    const made = `${dollars(item.cents)} in ${item.pot}, made at ${utc(item.ts)}`;
    const job = queued.get(item.job);
    if (job !== undefined && queue.holdsPlace.get(job.id) === true) continue;
    if (job !== undefined && madeSinceAdmission(item, admittedAt(job))) {
      if (dayOf(item.ts) !== today) continue;
      found.push({
        kind: "alarm",
        title: UNHELD_RESERVATION,
        detail: `${job.title} (${job.id}) is ${job.status}, but its reservation of ${made}, is still open: the save after it was written did not land. It counts against today's ceiling until the job is reserved again or the day ends.`,
      });
      continue;
    }
    const until = Date.parse(item.ts) + UNQUEUED_RESERVATION_MS;
    if (dayOf(item.ts) !== today && until <= now.getTime()) continue;
    const ends = new Date(until).toISOString();
    found.push({
      kind: "alarm",
      title: UNHELD_RESERVATION,
      detail:
        job === undefined
          ? `${item.job} is not in the queue, but its reservation of ${made}, is still open: its folder was removed while it held a place, or it is a frames trial's (running, or unsure whether its session was made). It counts against the day's ceiling until ${ends}.`
          : `${job.title} (${job.id}) was added at ${utc(admittedAt(job))}, after the reservation of ${made}, for its id: that reservation is an earlier job's, whose folder was removed while it held a place. It counts against the day's ceiling until ${ends}.`,
    });
  }
  return found;
}

/**
 * For each usable pot whose cycle ends within seven days: the spend to the end
 * of the cycle, projected at the last seven days' daily average. When what is
 * left less that projection is over $20, the pot will lose about that much.
 */
function potLosses(input: BoardInput): NeedsYou[] {
  const { settings, ledger, now } = input;
  const today = dayNumber(localDay(now));
  const window = new Set(Array.from({ length: LOSS_DAYS }, (_, back) => dayText(today - back)));
  const losses: NeedsYou[] = [];
  for (const pot of settings.pots) {
    if (!isUsable(pot) || isEmptyNow(pot, input.emptyUntil, now)) continue;
    const cycle = currentCycle(pot, now);
    const daysLeft = dayNumber(cycle.end) - today;
    if (daysLeft < 1 || daysLeft > LOSS_DAYS) continue;
    const recent = commitments(ledger)
      .filter((item) => item.pot === pot.id && item.cycle === cycle.start && window.has(dayOf(item.ts)))
      .reduce((sum, item) => sum + item.cents, 0);
    const projected = Math.round((recent / LOSS_DAYS) * daysLeft);
    const left = leftCents(pot, ledger, now);
    const loss = left - projected;
    if (loss <= LOSS_WARNING_CENTS) continue;
    losses.push({
      kind: "pot",
      title: `${pot.label} will lose about $${String(Math.round(loss / 100))} on ${dayName(cycle.end)}`,
      detail: `${dollars(left)} is left in a cycle that ends ${cycle.end}; at the last ${String(LOSS_DAYS)} days' average of ${dollars(Math.round(recent / LOSS_DAYS))} a day, about ${dollars(projected)} more will be spent.`,
    });
  }
  return losses;
}

function missingKeys(input: BoardInput): NeedsYou[] {
  return input.settings.pots
    .filter((pot) => isUsable(pot) && input.keyFiles?.get(pot.id) === false)
    .map((pot) => ({ kind: "key" as const, title: `${pot.label} has no key file`, detail: `${pot.keyFile} is not in the key folder, so a job reserved in this pot cannot start.` }));
}

function once(entries: readonly NeedsYou[]): NeedsYou[] {
  const seen = new Set<string>();
  return entries.filter((entry) => {
    const key = JSON.stringify([entry.kind, entry.title, entry.detail]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function buildBoard(input: BoardInput): Board {
  const { settings, jobs, ledger, now } = input;
  const today = localDay(now);
  const usable = settings.pots.filter(isUsable);
  const waiting = jobs.filter((job) => job.status === "waiting").sort(byId);
  const heartbeat = input.heartbeat ?? heartbeatFromFiles(input);
  return {
    v: 1,
    writtenAt: now.toISOString(),
    heartbeat: { ...heartbeat, lastStartAt: utcOrNull(heartbeat.lastStartAt) },
    paused: input.paused === null ? null : { at: utc(input.paused.at), reason: input.paused.reason },
    today: {
      date: today,
      spentCents: dayCommittedCents(ledger, today, queueView(jobs, input.unreadable ?? [], now)),
      capCents: toCents(settings.dayCapUsd),
      landed: jobs.filter((job) => job.history.some((entry) => entry.status === "pr-open" && dayOf(entry.at) === today)).length,
      thrownOut: jobs.filter((job) => job.status === "thrown-out" && dayOf(lastMoveAt(job)) === today).length,
    },
    month: {
      spentCents: usable.reduce((sum, pot) => sum + committedCents(ledger, pot.id, currentCycle(pot, now).start), 0),
      grantCents: usable.reduce((sum, pot) => sum + toCents(pot.grantUsd), 0),
    },
    pots: potRows(input),
    inHand: inHandOf(jobs),
    waiting: { count: waiting.length, next: waiting.slice(0, WAITING_SHOWN).map((job) => job.title) },
    record: recordOf(jobs, ledger),
    needsYou: once([...(input.alarms ?? []), ...stuckJobs(jobs, now), ...extraSessions(jobs, ledger, now), ...unheldReservations(input), ...potLosses(input), ...missingKeys(input)]),
  };
}

/**
 * The last resort when even the full board cannot be built: the contract's
 * shape around one alarm, nothing else claimed. A fresh writtenAt still says
 * the tick ran; the alarm says it did not finish.
 */
export function minimalBoard(settings: ShiftSettings, now: Date, alarm: NeedsYou): Board {
  return {
    v: 1,
    writtenAt: now.toISOString(),
    heartbeat: { hadWork: false, hadCredit: false, hadRoom: false, lastStartAt: null },
    paused: null,
    today: { date: localDay(now), spentCents: 0, capCents: toCents(settings.dayCapUsd), landed: 0, thrownOut: 0 },
    month: { spentCents: 0, grantCents: 0 },
    pots: [],
    inHand: [],
    waiting: { count: 0, next: [] },
    record: [],
    needsYou: [alarm],
  };
}

/** `<workRoot>/board.json`, checked against the contract first and written atomically. */
export async function writeBoard(workRoot: string, board: Board): Promise<void> {
  const checked = parseBoard(board);
  await replaceFile(path.join(workRoot, BOARD_FILE), `${JSON.stringify(checked, null, 2)}\n`);
}

/** The last board a tick wrote, or null when none has been. A file off the contract throws. */
export async function readBoard(workRoot: string): Promise<Board | null> {
  let raw: string;
  try {
    raw = await readFile(path.join(workRoot, BOARD_FILE), "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return null;
    throw error;
  }
  return parseBoard(JSON.parse(raw));
}
