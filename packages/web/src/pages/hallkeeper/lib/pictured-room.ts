import { observationMeansInUse, type CalendarRoom } from "@omnitwin/types";
import { formatWallTime } from "../../diary/lib/board-time.js";
import type { DayBoardLane, DayBoardSlot } from "./day-board-state.js";
import type { RoomUse } from "./loose-phases.js";

// ---------------------------------------------------------------------------
// The room the forest panel pictures under the requests (T-1019). Few
// requests, or none, left most of the panel bare; the space they do not need
// holds a room, and the picture gives it back as the list grows.
//
// It is the room the board's next action is about, so the largest name on the
// panel never sends anyone to another. The words are about that room alone.
// They say when it is wanted and never what for: on the Day Board a photograph
// names its room and never implies an event.
// ---------------------------------------------------------------------------

export interface PicturedRoom {
  readonly room: CalendarRoom;
  /** "Booked from 18:30", "In use now", "Clearing down", "Nothing more booked",
   *  "Free all day", or "Provisional · 1st option · from 18:30" for what is
   *  not confirmed; "In use from 18:00", or "Provisional · from 18:00", for one
   *  wanted by a phase of an event booked elsewhere; "Also booked from 18:30"
   *  for a room that stands in. */
  readonly words: string;
}

interface ShownDay {
  readonly today: boolean;
  /** Where the day shown begins: a booking of several days may start before. */
  readonly fromMs: number;
}

function firstOpen(lane: DayBoardLane): number {
  return Math.min(...lane.slots.filter((slot) => slot.state !== "done").map((slot) => slot.startsAtMs));
}

/** The room first wanted on the day, or else the last to be done with, or, on a
 *  day with nothing booked, the venue's first. Ties keep the venue's order. */
function foremost(lanes: readonly DayBoardLane[]): DayBoardLane | undefined {
  const [open] = lanes.filter((lane) => Number.isFinite(firstOpen(lane))).sort((a, b) => firstOpen(a) - firstOpen(b));
  if (open !== undefined) return open;
  const end = (lane: DayBoardLane): number => Math.max(...lane.slots.map((slot) => slot.endsAtMs));
  const [last] = lanes.filter((lane) => lane.slots.length > 0).sort((a, b) => end(b) - end(a));
  return last ?? lanes[0];
}

/** A confirmed booking, or a room a hallkeeper has seen in use: these alone are
 *  said to be booked or in use. An option may never be taken up, so it, a
 *  viewing and the house's own block keep the words their card gives them. */
export function certain(slot: DayBoardSlot): boolean {
  return slot.kind === "ink" || (slot.observed !== null && observationMeansInUse(slot.observed.kind));
}

/** Under way beside something certain that is under way in the same room, and
 *  not certain itself: an option nobody let go, a viewing, a house block. The
 *  room is then the certain one's, while it runs and while it is cleared away:
 *  the card, the next action and the picture all name that one. */
export function besideCertain(slot: DayBoardSlot, inRoom: readonly DayBoardSlot[]): boolean {
  return slot.underWay && !certain(slot) && inRoom.some((other) => other.underWay && certain(other));
}

/** The earliest, and of those that start together a confirmed one. */
function earliest(slots: readonly DayBoardSlot[]): DayBoardSlot | undefined {
  return [...slots].sort((a, b) => a.startsAtMs - b.startsAtMs || Number(certain(b)) - Number(certain(a)))[0];
}

const NO_USES: readonly RoomUse[] = [];

function wordsFor(lane: DayBoardLane, day: ShownDay, timeZone: string, uses: readonly RoomUse[]): string {
  const open = lane.slots.filter((slot) => slot.state !== "done");
  if (day.today) {
    const running = open.filter((slot) => slot.underWay && slot.state !== "clear-down" && !besideCertain(slot, open));
    if (running.some(certain)) return "In use now";
    const other = earliest(running);
    if (other !== undefined) return `${other.bookingLabel} · now`;
    if (open.some((slot) => slot.state === "clear-down" && certain(slot))) return "Clearing down";
    if (uses.some((use) => use.state === "now" && !use.provisional)) return "In use now";
  }
  const next = earliest(day.today ? open.filter((slot) => !slot.underWay) : open);
  if (next !== undefined) {
    const from = next.startsAtMs < day.fromMs ? null : formatWallTime(next.startsAtMs, timeZone);
    // "Booked from", not "doors at": what is booked may have no doors.
    if (certain(next)) return from === null ? "In use this day" : `Booked from ${from}`;
    return `${next.bookingLabel} · ${from === null ? "this day" : `from ${from}`}`;
  }
  // Nothing booked is left: what an event booked elsewhere wants the room for.
  if (day.today && uses.some((use) => use.state === "now")) return "Provisional · now";
  const wanted = day.today ? uses.find((use) => use.state === "ahead") : uses[0];
  if (wanted !== undefined) {
    const from = wanted.startsAtMs < day.fromMs ? null : formatWallTime(wanted.startsAtMs, timeZone);
    if (wanted.provisional) return `Provisional · ${from === null ? "this day" : `from ${from}`}`;
    return from === null ? "In use this day" : `In use from ${from}`;
  }
  return lane.slots.length > 0 || uses.length > 0 ? "Nothing more booked" : "Free all day";
}

/**
 * The room to picture: the one the next action is about, or, where there is
 * none, the foremost of the day. Where that room has no view another stands in
 * for it, and its words begin "Also", so it is not taken for the one that
 * matters. Null when no room has a view.
 */
export function picturedRoom(
  lanes: readonly DayBoardLane[],
  wantedRoomId: string | null,
  hasView: (room: CalendarRoom) => boolean,
  day: ShownDay,
  timeZone: string,
  /** What each room is wanted for by a phase no booking on the board holds. */
  uses: ReadonlyMap<string, readonly RoomUse[]> = new Map(),
): PicturedRoom | null {
  const said = (lane: DayBoardLane): string => wordsFor(lane, day, timeZone, uses.get(lane.room.id) ?? NO_USES);
  const wanted = lanes.find((lane) => lane.room.id === wantedRoomId) ?? foremost(lanes);
  if (wanted === undefined) return null;
  if (hasView(wanted.room)) return { room: wanted.room, words: said(wanted) };
  const standIn = foremost(lanes.filter((lane) => hasView(lane.room)));
  if (standIn === undefined) return null;
  const words = said(standIn);
  return { room: standIn.room, words: `Also ${words.slice(0, 1).toLowerCase()}${words.slice(1)}` };
}
