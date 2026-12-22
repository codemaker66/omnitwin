import type { CalendarRoom } from "@omnitwin/types";
import { formatWallTime } from "../../diary/lib/board-time.js";
import type { DayBoardLane } from "./day-board-state.js";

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
  /** "Booked from 18:30", "In use now", "Clearing down", "Done for the day",
   *  "Free all day"; "Also booked from 18:30" for a room that stands in. */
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

/** "Booked from", not "doors at": a house block or an option has no doors. */
function wordsFor(lane: DayBoardLane, day: ShownDay, timeZone: string): string {
  const underWay = lane.slots.filter((slot) => slot.underWay);
  if (day.today && underWay.length > 0) {
    return underWay.every((slot) => slot.state === "clear-down") ? "Clearing down" : "In use now";
  }
  const from = firstOpen(lane);
  if (Number.isFinite(from)) return from < day.fromMs ? "In use this day" : `Booked from ${formatWallTime(from, timeZone)}`;
  return lane.slots.length > 0 ? "Done for the day" : "Free all day";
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
): PicturedRoom | null {
  const wanted = lanes.find((lane) => lane.room.id === wantedRoomId) ?? foremost(lanes);
  if (wanted === undefined) return null;
  if (hasView(wanted.room)) return { room: wanted.room, words: wordsFor(wanted, day, timeZone) };
  const standIn = foremost(lanes.filter((lane) => hasView(lane.room)));
  if (standIn === undefined) return null;
  const words = wordsFor(standIn, day, timeZone);
  return { room: standIn.room, words: `Also ${words.slice(0, 1).toLowerCase()}${words.slice(1)}` };
}
