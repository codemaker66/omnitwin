import { useCallback, useMemo, useState } from "react";
import { nightOnDevice } from "../../../lib/night-kept.js";
import type { DayBoardLane } from "../lib/day-board-state.js";
import type { BuildingChecksApi } from "../lib/use-building-checks.js";
import type { ToCome } from "../lib/use-rooms-in-place.js";
import type { SlotObservationsApi } from "../lib/use-slot-observations.js";
import type { SupplierArrivalsApi } from "../lib/use-supplier-arrivals.js";
import type { NightCloseProps } from "./NightClose.js";
import { arrivalsKnown, passedNight, seeNight, unreadNight, type NightClock } from "./night-facts.js";
import { nightLineWords, toLookThrough, type NightLineWords } from "./night-line-words.js";
import { useNightCloseAhead } from "./night-panel-code.js";
import { closeOf } from "./night-work.js";
import { useKeptNights, useNightWorkLeft } from "./use-kept-nights.js";
import { useNights } from "./use-nights.js";

// ---------------------------------------------------------------------------
// The nights on the Day Board: tonight's line, last night's for as long as it
// may still be written, and the one that is open.
//
// An open night is kept by its date. The board may roll over to the next day,
// or be turned to another, with somebody halfway through a sentence: the
// night they opened stays the one on the panel until they put it away.
// ---------------------------------------------------------------------------

export interface BoardNight extends NightLineWords {
  readonly day: string;
  /** The board has gone on to the next day since. */
  readonly last: boolean;
  /** It is closed by a press that is only on this device yet. */
  readonly closeWaits: boolean;
  /** What waits for the office in it, for the line's way to the office's own page; null for everybody else. */
  readonly toLookThrough: string | null;
}

export interface BoardNights {
  /** Which night it is cannot be told yet, and the venue's hours could not be read: no night has a line until they are. */
  readonly unplaced: boolean;
  /** Something that this person pressed on a night is still here, and they are not on this venue's floor. */
  readonly left: boolean;
  /** What the day that is shown still waits for: its night's line, what a line says, or nothing. */
  readonly toCome: Exclude<ToCome, "requests"> | null;
  /** The nights with a line on the day that is shown, last night's first. */
  readonly lines: readonly BoardNight[];
  readonly open: BoardNight | null;
  /** What the open night's panel is drawn from. */
  readonly panel: NightCloseProps | null;
  /** Opens a night, or puts away the one that is open. */
  readonly press: (day: string) => void;
  readonly close: () => void;
}

export interface BoardNightsInput {
  readonly venueId: string | null;
  /** Nobody on the wall. */
  readonly person: { readonly id: string; readonly name: string } | null;
  /** The person works on this venue's floor, and this is not the wall. */
  readonly onFloor: boolean;
  readonly office: boolean;
  /** The board's day is known to be the venue's own. */
  readonly placed: boolean;
  /** The last read of the venue's hours failed. */
  readonly hoursUnread: boolean;
  /** The board's own first read of the day has ended, one way or the other: nothing here goes before it. */
  readonly boardRead: boolean;
  readonly shownDate: string;
  /** The board's own day, and the nights that may be written now, last night's first. */
  readonly today: string;
  readonly openDays: readonly string[];
  /** Last night, where the board reads its lock-up beside today's; "" where it does not. */
  readonly lastNightDate: string;
  readonly clock: NightClock;
  readonly nowMs: number;
  readonly lanes: readonly DayBoardLane[];
  readonly observations: SlotObservationsApi;
  readonly checks: BuildingChecksApi;
  readonly lastNightChecks: BuildingChecksApi;
  readonly suppliers: SupplierArrivalsApi;
}

const NO_DAYS: readonly string[] = [];

export function useBoardNights({
  venueId, person, onFloor, office, placed, hoursUnread, boardRead, shownDate, today, openDays, lastNightDate, clock, nowMs, lanes, observations, checks, lastNightChecks, suppliers,
}: BoardNightsInput): BoardNights {
  const enabled = onFloor && venueId !== null && person !== null;
  const [opened, setOpened] = useState<{ readonly venueId: string; readonly day: string } | null>(null);
  const openDay = enabled && opened?.venueId === venueId ? opened.day : null;

  const shown = !placed ? NO_DAYS : shownDate === today ? openDays : openDays.filter((day) => day === shownDate);
  const days = !enabled ? "" : [...(openDay === null || shown.includes(openDay) ? [] : [openDay]), ...shown].join(" ");
  const listed = useMemo(() => (days === "" ? [] : days.split(" ")), [days]);
  const nights = useNights(venueId, listed, enabled);
  const rows = useKeptNights(venueId, nights, enabled, openDay !== null);
  const left = useNightWorkLeft(venueId, person?.id ?? null, !onFloor);

  const factsOf = useCallback((day: string): Pick<NightCloseProps["board"], "observations" | "checks" | "suppliers"> => ({
    observations: day === shownDate ? observations : null,
    checks: day === shownDate ? checks : day === lastNightDate ? lastNightChecks : null,
    // The board looks back far enough to know who of last night is still in.
    suppliers: day === shownDate || day === lastNightDate ? suppliers : null,
  }), [shownDate, lastNightDate, observations, checks, lastNightChecks, suppliers]);

  const lines = useMemo(() => (venueId === null || person === null ? [] : listed.map((day): BoardNight => {
    const { night, status } = nights.of(day);
    const board = factsOf(day);
    const facts = { observations: board.observations?.observations ?? [], checks: board.checks?.day ?? null, suppliers: arrivalsKnown(board.suppliers) };
    const last = day < today;
    const here = nightOnDevice(rows, { venueId, day }, person.id);
    return {
      day, last, closeWaits: closeOf({ night: night ?? unreadNight(day), here })?.here === true, toLookThrough: office && last ? toLookThrough(night, here) : null,
      ...nightLineWords({
        day, status, last, called: passedNight(day, nowMs, clock), nowMs, timeZone: clock.timeZone,
        night: night === null ? null : seeNight(night, facts, clock).night,
        here,
        ...(day === today ? { lined: listed } : {}),
      }),
    };
  })), [venueId, person, office, listed, nights, factsOf, today, nowMs, clock, rows]);

  // Whoever closes up may do it where there is no signal: the panel is fetched while there is one, however long before the night is due.
  useNightCloseAhead(boardRead && lines.length > 0);

  const roomNames = useMemo(() => new Map(lanes.map((lane) => [lane.room.id, lane.room.name])), [lanes]);
  const open = lines.find((line) => line.day === openDay) ?? null;
  const press = useCallback((day: string): void => {
    if (venueId === null) return;
    setOpened((current) => (current?.venueId === venueId && current.day === day ? null : { venueId, day }));
  }, [venueId]);
  const close = useCallback((): void => { setOpened(null); }, []);

  const toCome = !enabled ? null
    : placed ? (shown.some((day) => nights.of(day).status === "loading") ? "nightWords" : null)
      : !hoursUnread && shownDate === today ? "night" : null;

  return {
    lines, toCome, left, unplaced: enabled && !placed && hoursUnread, open, press, close,
    panel: open === null || venueId === null || person === null ? null
      : { venueId, day: open.day, last: open.last, nights, person, office, clock, nowMs, board: { ...factsOf(open.day), roomNames } },
  };
}
