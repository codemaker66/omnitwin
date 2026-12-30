import { useEffect, useState } from "react";
import type { CalendarResponse } from "@omnitwin/types";
import { getCalendar } from "../../../api/diary.js";
import { NEIGHBOUR_CALM_MS, calendarKey } from "../../diary/hooks/useCalendar.js";
import { formatWallTime, type BoardRange } from "../../diary/lib/board-time.js";
import { nextBoardRolloverMs } from "./board-day.js";
import { countWord, listed } from "./day-board-rooms.js";
import { isBoardWorthy } from "./day-board-state.js";
import { loosePhases } from "./loose-phases.js";

// ---------------------------------------------------------------------------
// Tomorrow, in one line under today's rooms, on the eve: what the next day's
// board will hold and when its first event begins, so that nobody goes home
// without having heard of it. It counts what that board shows, by the board's
// own rule (isBoardWorthy), an event once however many rooms it has.
//
// "Nothing in the Diary" is said only of a day that was read and is empty. A
// read that fails says nothing at all, and is tried again.
// ---------------------------------------------------------------------------

/** After a read of tomorrow fails, how long until the next try. */
export const TOMORROW_RETRY_MS = 60_000;

/**
 * Tomorrow as the Diary has it, or null while that is not known. Read when
 * `range` is given (null: nobody asks), and again, once the changes have
 * calmed, whenever the board has read its own day anew (`boardReadAtMs`).
 */
export function useTomorrow(venueId: string | null, range: BoardRange | null, boardReadAtMs: number | null): CalendarResponse | null {
  const [known, setKnown] = useState<{ readonly key: string; readonly response: CalendarResponse } | null>(null);
  const key = range === null || venueId === null || boardReadAtMs === null ? null : calendarKey(venueId, range);
  const isKnown = known !== null && known.key === key;
  useEffect(() => {
    if (key === null || range === null || venueId === null) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const read = (): void => {
      getCalendar(venueId, new Date(range.fromMs).toISOString(), new Date(range.toMs).toISOString(), controller.signal)
        .then((response) => { if (!controller.signal.aborted) setKnown({ key, response }); })
        .catch(() => {
          if (controller.signal.aborted) return;
          setKnown(null);
          timer = setTimeout(read, TOMORROW_RETRY_MS);
        });
    };
    if (isKnown) timer = setTimeout(read, NEIGHBOUR_CALM_MS);
    else read();
    return () => {
      controller.abort();
      if (timer !== null) clearTimeout(timer);
    };
    // `range` is identified by `key`; a read that lands does not start another.
  }, [key, boardReadAtMs]);
  return known !== null && isKnown ? known.response : null;
}

/** The rest of "Tomorrow: ", from the Diary's own reading of that board's day (`range`). */
export function tomorrowWords(response: CalendarResponse, range: BoardRange, dayBoundaryHour: number, timeZone: string): string {
  // Tonight's late function is still today's until the board's day turns.
  const turnsAtMs = dayBoundaryHour <= 0 ? range.fromMs : nextBoardRolloverMs(range.fromMs, dayBoundaryHour, timeZone);
  const rooms = new Set(response.rooms.map((room) => room.id));
  const entries = response.entries.filter((entry) => rooms.has(entry.spaceId) && Date.parse(entry.endsAt) > turnsAtMs);
  const live = entries.flatMap((entry) => (entry.entryType === "booking" && entry.status === "active" ? [entry] : []));
  const booked = live.filter(isBoardWorthy);
  if (booked.length === 0) {
    // A room wanted for another day's event (its setup the day before) is no booking, and is not nothing.
    const wanted = new Set(loosePhases([], entries.flatMap((entry) => (entry.entryType === "phase" ? [entry] : []))).map(({ phase }) => phase.spaceId)).size;
    if (wanted > 0) return `nothing booked. ${countWord(wanted)} ${wanted === 1 ? "room is" : "rooms are"} needed for another day’s event.`;
    // An enquiry that has asked for the day is in the Diary, and is no work yet.
    return live.length > 0 ? "nothing booked." : "nothing in the Diary.";
  }
  const functions = (among: readonly (typeof booked)[number][]): ReadonlySet<string> => new Set(among.map((entry) => entry.eventId ?? entry.id));
  const of = (kind: (typeof booked)[number]["kind"]): ReadonlySet<string> => functions(booked.filter((entry) => entry.kind === kind));
  const confirmed = of("ink");
  const said = ([
    [confirmed.size, "event", "events"],
    [[...of("hold")].filter((id) => !confirmed.has(id)).length, "provisional", "provisional"],
    [of("viewing").size, "viewing", "viewings"],
    [of("internal_block").size, "house block", "house blocks"],
  ] as const).flatMap(([many, one, more]) => (many === 0 ? [] : [`${String(many)} ${many === 1 ? one : more}`]));
  const beginning = booked.filter((entry) => Date.parse(entry.startsAt) >= turnsAtMs);
  const runningOn = functions(booked.filter((entry) => Date.parse(entry.startsAt) < turnsAtMs)).size;
  if (beginning.length === 0) return `${listed(said)}, running on from an earlier day.`;
  const first = formatWallTime(Math.min(...beginning.map((entry) => Date.parse(entry.startsAt))), timeZone);
  if (runningOn > 0) return `${listed(said)}. ${countWord(runningOn)} ${runningOn === 1 ? "runs" : "run"} on from an earlier day; the next begins at ${first}.`;
  return `${listed(said)}, ${functions(booked).size === 1 ? "at" : "the first at"} ${first}.`;
}
