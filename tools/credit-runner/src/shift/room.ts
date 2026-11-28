import { readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { replaceFile } from "../atomic-file.js";
import { describeError } from "../task.js";
import { controlGate } from "./controls.js";
import { admittedAt, type JobState, type JobStatus } from "./jobs.js";
import { dayCommittedCents, type Ledger, type QueueView } from "./ledger.js";
import { dollars, localDay, toCents } from "./measures.js";
import { choosePot } from "./pots.js";
import type { Pot, ShiftSettings } from "./settings.js";

/**
 * Whether the conveyor may start new work now, and the heartbeat the board
 * shows for it (R32). The tick acts on it; the board can work it out again
 * from the files alone. Quiet hours, the pause switch and anything the
 * conveyor cannot read stop reserve; the last also stops start. Quiet hours and
 * the pause stop only a start that would create a session: a job that already
 * has one, or may have one, is never held back, so a live session is never left
 * unwatched. Reserve also stops at the
 * day's ceiling, at the open pull request limit and when every usable pot is
 * at its running limit. Start does not stop for those three: its money is
 * already reserved, and the jobs it would start are the ones that hold the
 * places.
 */

/** A job's budget when its brief names none: task.ts's default, $5. */
export const DEFAULT_BUDGET_CENTS = 500;

/** Statuses that hold one of a pot's running places; a collected session may still be stopping. */
const HOLDS_A_PLACE: readonly JobStatus[] = ["reserved", "building", "collected"];

const minutesOf = (clock: string): number => {
  const [hours = 0, minutes = 0] = clock.split(":").map(Number);
  return hours * 60 + minutes;
};

/** Local time inside quiet hours: `from` included, `to` not; a span past midnight wraps; equal ends are no quiet hours. */
export function inQuietHours(quiet: ShiftSettings["quietHours"], now: Date): boolean {
  if (quiet === null) return false;
  const at = now.getHours() * 60 + now.getMinutes();
  const from = minutesOf(quiet.from);
  const to = minutesOf(quiet.to);
  if (from === to) return false;
  return from < to ? at >= from && at < to : at >= from || at < to;
}

/** Pot id -> how many jobs hold one of its places (reserved, building or collected). */
export function runningPerPot(jobs: readonly JobState[]): Map<string, number> {
  const running = new Map<string, number>();
  for (const job of jobs) {
    if (job.pot !== null && HOLDS_A_PLACE.includes(job.status)) running.set(job.pot, (running.get(job.pot) ?? 0) + 1);
  }
  return running;
}

/**
 * The queue as the day's ceiling weighs a reservation made on an earlier day
 * (dayCommittedCents): which jobs hold a place, when each was admitted (a
 * reservation of its id made before then is an earlier job's), which folders
 * cannot be read (their reservations count, failing closed), and the job about
 * to be reserved, if any, whose own reservation its new one supersedes.
 */
export function queueView(jobs: readonly JobState[], unreadable: readonly string[], now: Date, reserving?: string): QueueView {
  return {
    holdsPlace: new Map(jobs.map((job) => [job.id, HOLDS_A_PLACE.includes(job.status)])),
    admittedAt: new Map(jobs.map((job) => [job.id, admittedAt(job)])),
    unreadable: new Set(unreadable),
    now,
    ...(reserving === undefined ? {} : { reserving }),
  };
}

/** A job whose own budget passes the day's ceiling can never be reserved; it must not hold up the others. */
export const exceedsDayCap = (settings: Pick<ShiftSettings, "dayCapUsd">, job: Pick<JobState, "budgetCents">): boolean => job.budgetCents > toCents(settings.dayCapUsd);

/** Confirmed as having no card and not held: the only pots the shift spends (the global constraint). */
export const isUsable = (pot: Pot): boolean => pot.confirmedNoCard && pot.hold === null;

/** Marked empty until a day still ahead, compared exactly as choosePot compares it. */
export function isEmptyNow(pot: Pot, emptyUntil: ReadonlyMap<string, string>, now: Date): boolean {
  const until = emptyUntil.get(pot.id);
  return until !== undefined && new Date(until).getTime() > now.getTime();
}

/** What the tick learnt of the open night-shift pull requests. */
export type OpenPrs =
  | { readonly kind: "counted"; readonly count: number }
  | { readonly kind: "no-token" }
  | { readonly kind: "failed"; readonly reason: string }
  | { readonly kind: "not-asked" };

export interface RoomInput {
  readonly settings: ShiftSettings;
  readonly jobs: readonly JobState[];
  readonly ledger: Ledger;
  readonly emptyUntil: ReadonlyMap<string, string>;
  readonly now: Date;
  readonly paused: { readonly at: string; readonly reason: string } | null;
  readonly openPrs: OpenPrs;
  /** The job folders whose state cannot be read this tick (a folder's name is its job's id). */
  readonly unreadable: readonly string[];
}

export interface Room {
  /** Why no start may run at all (an unreadable ledger or job folder); empty when the start pass may run. */
  readonly startStops: readonly string[];
  /** Why no fresh session may be created now (quiet hours, the pause); a job that already has or may have a session is still moved on. */
  readonly freshStops: readonly string[];
  /** Why nothing may be reserved now: the fresh stops, the start stops, the reserve limits and the control gate; empty when the reserve pass may run. */
  readonly reserveStops: readonly string[];
  /**
   * Set while the day's control is admitted and not yet judged: only a control may be reserved,
   * and the text is also the last of reserveStops (so hadRoom is false). Null otherwise.
   */
  readonly controlGate: string | null;
  readonly hadWork: boolean;
  readonly hadCredit: boolean;
  /** R32: false whenever the conveyor deliberately starts nothing new. */
  readonly hadRoom: boolean;
}

/**
 * Why reserving one more job of `budgetCents` would stop: the day's ceiling
 * (what today has committed plus this job's budget passes dayCapUsd) or every
 * usable pot at its running limit. Asked again before every reserve, with the
 * ledger read again and the places counted again. `reserving` is the job
 * weighed, when one is: a reservation it still holds open, made since it was
 * admitted, is left out, since its new one supersedes it (R19); one made
 * before is an earlier job's of the same id and still counts. Without
 * `unreadable`, no job folder is taken as unreadable.
 */
export function reserveLimits(
  input: Pick<RoomInput, "settings" | "jobs" | "ledger" | "emptyUntil" | "now"> & { readonly unreadable?: readonly string[] },
  budgetCents: number,
  reserving?: string,
): string[] {
  const { settings, now } = input;
  const limits: string[] = [];
  const cap = toCents(settings.dayCapUsd);
  const today = dayCommittedCents(input.ledger, localDay(now), queueView(input.jobs, input.unreadable ?? [], now, reserving));
  if (today + budgetCents > cap) {
    limits.push(`the day's ceiling: ${dollars(today)} is committed today, the next job needs ${dollars(budgetCents)}, the ceiling is ${dollars(cap)}`);
  }
  const running = runningPerPot(input.jobs);
  const open = settings.pots.filter((pot) => isUsable(pot) && !isEmptyNow(pot, input.emptyUntil, now));
  if (open.length > 0 && open.every((pot) => (running.get(pot.id) ?? 0) >= settings.maxRunningPerPot)) {
    limits.push(`every usable pot already runs ${String(settings.maxRunningPerPot)} job(s)`);
  }
  return limits;
}

export function roomOf(input: RoomInput): Room {
  const { settings, jobs, ledger, now } = input;
  const freshStops: string[] = [];
  if (inQuietHours(settings.quietHours, now)) freshStops.push(`quiet hours (${settings.quietHours?.from ?? ""} to ${settings.quietHours?.to ?? ""})`);
  if (input.paused !== null) freshStops.push(`paused: ${input.paused.reason}`);
  const startStops: string[] = [];
  if (ledger.badLines > 0) startStops.push(`the ledger has ${String(ledger.badLines)} line(s) that cannot be read`);
  if (input.unreadable.length > 0) startStops.push(`${String(input.unreadable.length)} job folder(s) cannot be read`);

  const waiting = jobs.filter((job) => job.status === "waiting").sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const reservable = waiting.filter((job) => !exceedsDayCap(settings, job));
  const next = reservable[0];
  const nextBudget = next?.budgetCents ?? DEFAULT_BUDGET_CENTS;
  const reserveStops = [...freshStops, ...startStops, ...reserveLimits(input, nextBudget, next?.id)];
  const prs = input.openPrs;
  if (prs.kind === "counted" && prs.count >= settings.maxOpenPrs) {
    reserveStops.push(`${String(prs.count)} night-shift pull requests are open; the limit is ${String(settings.maxOpenPrs)}`);
  }
  if (prs.kind === "failed") reserveStops.push(`the open pull requests could not be counted: ${prs.reason}`);
  const gate = controlGate(jobs, localDay(now));
  if (gate !== null) reserveStops.push(gate);

  // A reserved job's money is already held; otherwise some pot must be able to pay for the next job, places aside.
  const reserved = jobs.some((job) => job.status === "reserved");
  const canPay = choosePot({
    pots: settings.pots,
    ledger,
    budgetCents: nextBudget,
    running: new Map(),
    maxRunningPerPot: Number.POSITIVE_INFINITY,
    emptyUntil: input.emptyUntil,
    now,
    ...(next === undefined ? {} : { reserving: { id: next.id, admittedAt: admittedAt(next) } }),
  }).ok;
  return {
    startStops,
    freshStops,
    reserveStops,
    controlGate: gate,
    hadWork: reservable.length > 0 || reserved,
    hadCredit: reserved || canPay,
    hadRoom: reserveStops.length === 0,
  };
}

export interface Heartbeat {
  readonly hadWork: boolean;
  readonly hadCredit: boolean;
  readonly hadRoom: boolean;
  readonly lastStartAt: string | null;
}

/** `<workRoot>/heartbeat.json`: what the next tick needs to know about this one. */
export const HEARTBEAT_FILE = "heartbeat.json";

const heartbeatStateSchema = z.strictObject({
  v: z.literal(1),
  /** Since when a start has been due (R32). */
  lastStartAt: z.iso.datetime({ offset: true }),
  /** Whether this tick had work, credit and room. */
  due: z.boolean(),
});

async function readHeartbeatState(file: string, log: (line: string) => void): Promise<z.infer<typeof heartbeatStateSchema> | null> {
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return null;
    throw new Error(`${HEARTBEAT_FILE} cannot be read: ${describeError(error)}`, { cause: error });
  }
  try {
    return heartbeatStateSchema.parse(JSON.parse(text));
  } catch (error) {
    log(`${HEARTBEAT_FILE} cannot be read (${describeError(error)}); this tick counts as the first`);
    return null;
  }
}

/** The lastStartAt the last tick stored, or null when there is none or it cannot be read. Never throws: a failing tick's board uses it. */
export async function storedLastStartAt(workRoot: string): Promise<string | null> {
  try {
    return (await readHeartbeatState(path.join(workRoot, HEARTBEAT_FILE), () => undefined))?.lastStartAt ?? null;
  } catch {
    return null;
  }
}

/**
 * R32. lastStartAt is "since when a start has been due": the later of the last
 * real start and the moment work, credit and room most recently all became
 * true. The first tick uses its own time, so it is never null once the shift
 * has ticked; work that arrives after hours of nothing gives the tick it
 * arrived in, never a time hours back. Written for the next tick with replaceFile.
 */
export async function nextHeartbeat(workRoot: string, room: Room, started: number, now: Date, log: (line: string) => void): Promise<Heartbeat> {
  const file = path.join(workRoot, HEARTBEAT_FILE);
  const previous = await readHeartbeatState(file, log);
  const due = room.hadWork && room.hadCredit && room.hadRoom;
  const at = now.toISOString();
  const lastStartAt = started > 0 || previous === null || (due && !previous.due) ? at : previous.lastStartAt;
  try {
    await replaceFile(file, `${JSON.stringify({ v: 1, lastStartAt, due })}\n`);
  } catch (error) {
    throw new Error(`${HEARTBEAT_FILE} cannot be written: ${describeError(error)}`, { cause: error });
  }
  return { hadWork: room.hadWork, hadCredit: room.hadCredit, hadRoom: room.hadRoom, lastStartAt };
}
