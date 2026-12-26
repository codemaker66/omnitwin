import { addRotaDays, NIGHT_FUTURE_TOLERANCE_MS, NIGHT_GRACE_MS, type Night } from "@omnitwin/types";
import { roomWords } from "../../../lib/night-account.js";
import { roomsOfNight } from "../../../lib/night-rooms.js";
import { formatWallTime, msToWallInput, readWallInput, wallInputToMs } from "../../diary/lib/board-time.js";
import type { NightClock } from "./night-facts.js";

// ---------------------------------------------------------------------------
// When the last guest left: the time the field offers, and the moment that a
// typed one is. Pure.
//
// A night runs from the boundary hour of its date to the same hour of the next
// one, and a party can run past that. "05:30" typed for it is the morning
// after, once that has come; no time still to come is ever taken.
// ---------------------------------------------------------------------------

const STEP_MS = 5 * 60_000;
const HOUR_MS = 3_600_000;
const CLOCK = /^\d{2}:\d{2}$/u;

/** When the first booking of the night began. */
function begunMs(night: Night): number {
  return night.rooms.length === 0 ? Number.NEGATIVE_INFINITY : Math.min(...night.rooms.map((room) => Date.parse(room.startsAt)));
}

export interface GuestTimeOffered {
  readonly ms: number;
  /** As the field holds it: "23:45". */
  readonly clock: string;
  /** Where it comes from, to be said beside it. */
  readonly from: string;
}

/**
 * The likeliest time, from what is recorded: when the last room was done, or
 * else was booked to end; never one still to come. Null where nobody can have
 * left yet: no room is in use that night, or none has begun.
 */
export function offeredGuestTime(night: Night, nowMs: number, timeZone: string): GuestTimeOffered | null {
  const uses = roomsOfNight(night, timeZone).filter(({ state }) => state !== "runs-on").map(({ use }) => {
    const doneAt = use.doneAt ?? use.cleanedAt;
    return doneAt === null
      ? { ms: Date.parse(use.endsAt), from: `from when ${use.title} was booked to end` }
      : { ms: Date.parse(doneAt), from: `from when ${roomWords(use.spaceName)} was ${use.doneAt === null ? "cleaned" : "done"}` };
  });
  const [first, ...more] = uses;
  if (first === undefined || nowMs < begunMs(night)) return null;
  const last = more.reduce((latest, use) => (use.ms > latest.ms ? use : latest), first);
  const rounded = Math.round(last.ms / STEP_MS) * STEP_MS;
  const ahead = last.ms > nowMs;
  const ms = ahead || rounded > nowMs ? Math.floor(nowMs / STEP_MS) * STEP_MS : rounded;
  return { ms, clock: formatWallTime(ms, timeZone), from: ahead ? "the time now" : last.from };
}

export type GuestTimeRead = { readonly ok: true; readonly leftAt: string } | { readonly ok: false; readonly words: string };

/** The moment a typed time is on that night, or why it is none. */
export function readGuestTime(typed: string, night: Night, nowMs: number, { timeZone, dayBoundaryHour }: NightClock): GuestTimeRead {
  if (!CLOCK.test(typed)) return { ok: false, words: "Write a time, such as 23:45." };
  const face = `${String(dayBoundaryHour).padStart(2, "0")}:00`;
  const startMs = wallInputToMs(`${night.day}T${face}`, timeZone);
  const endMs = wallInputToMs(`${addRotaDays(night.day, 1)}T${face}`, timeZone);
  if (startMs === null || endMs === null) return { ok: false, words: "That time could not be read. Write it again." };
  const readings = [night.day, addRotaDays(night.day, 1)].map((date) => readWallInput(`${date}T${typed}`, timeZone));
  const times = readings.flatMap((read) => (read.kind === "instant" ? twice(read.ms, timeZone) : []))
    .filter((ms) => ms >= startMs && ms < endMs + NIGHT_GRACE_MS);
  // The hour the clocks jump over: neither date has the time, or only one that the night does not reach.
  if (times.length === 0 && readings.some((read) => read.kind === "skipped")) {
    return { ok: false, words: `The clocks went forward that night, so there was no ${typed}. Write the time the clock showed.` };
  }
  const come = times.filter((ms) => ms <= nowMs + NIGHT_FUTURE_TOLERANCE_MS);
  const latest = come.length === 0 ? null : Math.max(...come);
  if (latest === null || latest < begunMs(night)) {
    return { ok: false, words: times.length > come.length || latest === null ? `${typed} has not come yet.` : `${typed} is before anything began that night.` };
  }
  return { ok: true, leftAt: new Date(latest).toISOString() };
}

/** A time the clock shows twice, on the night it goes back, is both; any other is itself. */
function twice(ms: number, timeZone: string): readonly number[] {
  const wall = msToWallInput(ms, timeZone);
  return [ms - HOUR_MS, ms, ms + HOUR_MS].filter((one) => msToWallInput(one, timeZone) === wall);
}
