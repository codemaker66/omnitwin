import { committedCents, madeSinceAdmission, openReserveOf, type Ledger } from "./ledger.js";
import { dollars, localDay, toCents } from "./measures.js";
import type { Pot } from "./settings.js";

/** A calendar date as integers, so a time-zone or DST shift can never move a day. */
interface Ymd {
  readonly year: number;
  readonly month: number; // 1-12
  readonly day: number;
}

const pad = (n: number, width: number): string => String(n).padStart(width, "0");

function parseYmd(text: string): Ymd {
  const [year = 0, month = 1, day = 1] = text.split("-").map(Number);
  return { year, month, day };
}

function formatYmd(date: Ymd): string {
  return `${pad(date.year, 4)}-${pad(date.month, 2)}-${pad(date.day, 2)}`;
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** `anchor` moved by `months` whole months, the day clamped to the target month but always taken from the anchor. */
function addMonths(anchor: Ymd, months: number): string {
  const index = anchor.year * 12 + (anchor.month - 1) + months;
  const year = Math.floor(index / 12);
  const month = index - year * 12 + 1;
  return formatYmd({ year, month, day: Math.min(anchor.day, daysInMonth(year, month)) });
}

/**
 * The cycle containing `now`, found by stepping the pot's known cycle forward or back by whole months.
 * Cycle k is (cycleStart + k months, cycleEnd + k months), each clamped from the original day of month,
 * so a 31st anchor gives Feb 28/29 and then Mar 31 again. A cycle covers its start day up to, not
 * including, its end day, judged on the local calendar day of `now`.
 */
export function currentCycle(pot: Pot, now: Date): { readonly start: string; readonly end: string } {
  const start = parseYmd(pot.cycleStart);
  const end = parseYmd(pot.cycleEnd);
  const today = localDay(now);
  const todayYmd = parseYmd(today);
  // Starts never go backwards as k grows, so the cycle of today is the last one that has begun.
  let k = todayYmd.year * 12 + todayYmd.month - (start.year * 12 + start.month);
  while (addMonths(start, k) > today) k -= 1;
  while (addMonths(start, k + 1) <= today) k += 1;
  return { start: addMonths(start, k), end: addMonths(end, k) };
}

/** Grant minus what the current cycle has committed, in integer cents. */
export function leftCents(pot: Pot, ledger: Ledger, now: Date): number {
  return toCents(pot.grantUsd) - committedCents(ledger, pot.id, currentCycle(pot, now).start);
}

export type PotChoice =
  | { readonly ok: true; readonly pot: Pot; readonly cycle: string }
  | { readonly ok: false; readonly reason: string };

/**
 * The pot that pays for the next job: among pots that are confirmed, not held, not marked empty, under the
 * running limit and with room for the job above their reserve, the one whose cycle ends soonest (its
 * credit is the next to expire), ties by id. Otherwise says why each pot was refused.
 *
 * A reservation still open in a pot's cycle keeps its room for the rest of that cycle, whether or not a
 * job holds it: the cycle's sum guards the pot's real credit, and a reservation no job holds (a job
 * folder removed while it ran, the frames trial's unclear create) may be all that records a session's
 * spend. Only the job being reserved is weighed without its own open reservation, since its new one
 * supersedes it (R19), and only when that reservation was made since the job was admitted: one made
 * before is an earlier job's of the same id (madeSinceAdmission), whose session may still be spending.
 */
export function choosePot(input: {
  readonly pots: readonly Pot[];
  readonly ledger: Ledger;
  readonly budgetCents: number;
  readonly running: ReadonlyMap<string, number>;
  readonly maxRunningPerPot: number;
  /** Pot id -> ISO time; set when the API says the credit is gone. */
  readonly emptyUntil: ReadonlyMap<string, string>;
  readonly now: Date;
  /** The job the pot is chosen for, when there is one, and when it was admitted: its own open reservation is set aside. */
  readonly reserving?: { readonly id: string; readonly admittedAt: string };
}): PotChoice {
  const eligible: { readonly pot: Pot; readonly start: string; readonly end: string }[] = [];
  const reasons: string[] = [];
  const { reserving } = input;
  const open = reserving === undefined ? null : openReserveOf(input.ledger, reserving.id);
  const own = open !== null && madeSinceAdmission(open, reserving?.admittedAt) ? open : null;

  for (const pot of input.pots) {
    const cycle = currentCycle(pot, input.now);
    const emptyUntil = input.emptyUntil.get(pot.id);
    const running = input.running.get(pot.id) ?? 0;
    const superseded = own !== null && own.pot === pot.id && own.cycle === cycle.start ? own.cents : 0;
    const left = toCents(pot.grantUsd) - committedCents(input.ledger, pot.id, cycle.start) + superseded;
    const reserve = toCents(pot.reserveUsd);

    if (!pot.confirmedNoCard) {
      reasons.push(`${pot.id}: not confirmed (no card)`);
    } else if (pot.hold !== null) {
      reasons.push(`${pot.id}: held (${pot.hold})`);
    } else if (emptyUntil !== undefined && new Date(emptyUntil).getTime() > input.now.getTime()) {
      reasons.push(`${pot.id}: empty until ${emptyUntil.slice(0, 10)}`);
    } else if (running >= input.maxRunningPerPot) {
      reasons.push(`${pot.id}: ${String(running)} already running`);
    } else if (left - reserve < input.budgetCents) {
      reasons.push(`${pot.id}: ${dollars(left)} left, keeps ${dollars(reserve)}, job needs ${dollars(input.budgetCents)}`);
    } else {
      eligible.push({ pot, ...cycle });
    }
  }

  const [first, ...rest] = eligible;
  if (first === undefined) {
    return { ok: false, reason: `no pot can pay: ${reasons.length === 0 ? "no pots" : reasons.join("; ")}` };
  }
  const best = rest.reduce(
    (soonest, item) =>
      item.end < soonest.end || (item.end === soonest.end && item.pot.id < soonest.pot.id) ? item : soonest,
    first,
  );
  return { ok: true, pot: best.pot, cycle: best.start };
}
