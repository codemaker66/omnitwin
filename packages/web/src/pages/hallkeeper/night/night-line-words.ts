import type { Night } from "@omnitwin/types";
import type { NightOnDevice } from "../../../lib/night-kept.js";
import { keptBy } from "../../../lib/kept-work.js";
import { formatWallTime } from "../../diary/lib/board-time.js";
import { isDue, roomCount } from "./night-facts.js";

// ---------------------------------------------------------------------------
// The one line the board's sheet has about a night: what it is called, and
// in few words how it stands. What waits on this device comes before anything
// finer, since the venue does not have it. Pure.
// ---------------------------------------------------------------------------

export interface NightLineWords {
  readonly title: string;
  readonly words: string;
  /** It is the next thing to do, or something in it asks for this person: the board's copper mark, and the word beside it. */
  readonly calls: "next" | "look" | null;
  readonly closed: boolean;
}

export interface NightLineInput {
  readonly day: string;
  /** The night with the board's facts over it; null before it has been read. */
  readonly night: Night | null;
  readonly status: "loading" | "ready" | "failed";
  readonly here: NightOnDevice;
  /** The board has gone on to the next day since. */
  readonly last: boolean;
  /** What it is called then, where it is not last night any more. */
  readonly called?: string;
  readonly nowMs: number;
  readonly timeZone: string;
  /** For the one line that speaks for the nights without one too: the nights that have a line. */
  readonly lined?: readonly string[];
}

function count(number: number, one: string, more: string): string {
  return `${String(number)} ${number === 1 ? one : more}`;
}

/** For the office, how much of a closed night it still has to look through; null where that is nothing, or is not known. */
export function toLookThrough(night: Night | null, here: NightOnDevice): string | null {
  // A night that was opened again from this device is about to be the floor's once more.
  if (night?.standing !== "closed" || here.waiting.reopenedAt !== null) return null;
  const things = night.items.filter((item) => item.kind !== "building" && !item.decided).length;
  return things === 0 ? "To look through" : `${count(things, "thing", "things")} to look through`;
}

/** What this device holds of the night, in the line's few words, or null. */
function onDevice({ here, day, timeZone, lined }: NightLineInput, closedThere: boolean): Pick<NightLineWords, "words" | "calls"> | null {
  const refused = here.refused.filter((row) => row.day === day);
  if (refused.length > 0) return { words: `the venue did not take ${count(refused.length, "thing", "things")} you pressed`, calls: "look" };
  const before = lined === undefined ? [] : here.refused.filter((row) => !lined.includes(row.day));
  if (before.length > 0) return { words: `the venue did not take ${count(before.length, "thing", "things")} you pressed for a night before`, calls: "look" };
  // Where the venue has the night closed already, a close that waits here changes nothing.
  const { closedAt } = here.waiting;
  if (closedAt !== null && !closedThere) return { words: `closed at ${formatWallTime(Date.parse(closedAt), timeZone)}, waiting to send`, calls: null };
  if (here.rows.length > 0) return { words: `${count(here.rows.length, "thing waits", "things wait")} on this device to be sent`, calls: null };
  const [colleague] = here.theirs;
  return colleague === undefined ? null : { words: `what ${keptBy(colleague.by)} pressed waits on this device`, calls: null };
}

/** How far the night has come, and once the day is over, what is left of it. */
function progress(night: Night, last: boolean, timeZone: string): string {
  const rooms = roomCount(night, timeZone);
  const left = night.lockup.of - night.lockup.ticked;
  if (!last) {
    return [
      // Known are the bookings and not the rooms: one that runs on for days is there, and has nothing to be done tonight.
      night.rooms.length === 0 ? "no room booked" : rooms.of === 0 ? "no booking ends tonight" : `${String(rooms.done)} of ${count(rooms.of, "room", "rooms")} done`,
      night.lockup.of === 0 ? null : `lock-up ${String(night.lockup.ticked)} of ${String(night.lockup.of)}`,
    ].filter((part) => part !== null).join(" · ");
  }
  const open = rooms.of - rooms.done;
  const dirty = rooms.done - rooms.cleaned;
  const parts = [
    open === 0 ? null : `${count(open, "room", "rooms")} not done`,
    dirty === 0 ? null : `${count(dirty, "room", "rooms")} not cleaned`,
    night.rooms.length > 0 && night.lastGuest === null ? "the last guest not recorded" : null,
    night.suppliersStillIn === 0 ? null : `${count(night.suppliersStillIn, "supplier", "suppliers")} still marked in`,
    left <= 0 ? null : `${count(left, "lock-up check", "lock-up checks")} not ticked`,
  ].filter((part) => part !== null);
  return parts.length === 0 ? "only the close is left" : parts.join(" · ");
}

export function nightLineWords(input: NightLineInput): NightLineWords {
  const { night, status, here, last, called = "last night", nowMs, timeZone } = input;
  const passed = `${called.charAt(0).toUpperCase()}${called.slice(1)}`;
  const open = last ? passed : "Close the night";
  // As the panel under it will have it: a close that waits here has closed it for whoever pressed, and so has opening it again.
  const { closedAt: closedHere, reopenedAt } = here.waiting;
  const standing = night?.close ?? null;
  const closedThere = standing !== null && reopenedAt === null;
  const closed = closedHere !== null || closedThere;
  const title = !closed ? open : last ? passed : "The night";
  const kept = onDevice(input, closedThere);
  if (kept !== null) return { ...kept, title, closed };
  if (night === null) return { title, words: status === "failed" ? "could not be read" : "", calls: null, closed };
  if (standing !== null) {
    return { title, words: `Closed at ${formatWallTime(Date.parse(standing.closedAt), timeZone)} by ${standing.closedByName}`, calls: null, closed };
  }
  const written = night.items.length > 0 || night.lastGuest !== null;
  if (last && night.rooms.length === 0 && !written) {
    // A night on which nothing happened asks nobody for anything.
    return { title, words: "no room was booked", calls: null, closed };
  }
  return {
    title: last ? `${passed} is not closed` : open,
    words: progress(night, last, timeZone),
    calls: last || isDue(night, nowMs) ? "next" : null,
    closed,
  };
}
