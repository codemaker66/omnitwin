import {
  latestObservation, type BuildingChecksDay, type Night, type NightRoom, type ObservationKind, type SlotObservation, type SupplierArrival,
} from "@omnitwin/types";
import { nightName } from "../../../lib/night-kept.js";
import { roomsOfNight } from "../../../lib/night-rooms.js";
import { boardDate, shiftWallDate } from "../lib/board-day-date.js";
import { boardDayOf } from "../lib/supplier-times.js";
import { isQueuedObservation } from "../lib/use-slot-observations.js";

// ---------------------------------------------------------------------------
// night-facts: a night with what the board knows of it laid over it
//
// The night's own read says how its rooms, its lock-up and its suppliers
// stood when it was asked. The board reads the same three by themselves, hears
// a tap at another door at once, and holds this person's own taps that still
// wait for a connection. Here the two become one, so that the account and
// the board beside it never say two things. Pure.
// ---------------------------------------------------------------------------

/** The venue's clock, as a night is told by it. */
export interface NightClock {
  readonly timeZone: string;
  readonly dayBoundaryHour: number;
}

/** What a night is called that the board has gone on from: last night, and from the day after that by its date. */
export function passedNight(day: string, nowMs: number, { timeZone, dayBoundaryHour }: NightClock): string {
  return day < shiftWallDate(boardDate(nowMs, dayBoundaryHour, timeZone), -1) ? nightName(day) : "last night";
}

/** What the board has read for that night by itself. Null, or nothing, where it has not. */
export interface BoardFacts {
  readonly observations: readonly SlotObservation[];
  readonly checks: BuildingChecksDay | null;
  readonly suppliers: readonly SupplierArrival[] | null;
}

/** The suppliers the board knows of, that day's and those before it, or null before it has read any. */
export function arrivalsKnown(suppliers: { readonly status: "idle" | "loading" | "ready" | "failed"; readonly earlier: readonly SupplierArrival[]; readonly arrivals: readonly SupplierArrival[] } | null): readonly SupplierArrival[] | null {
  if (suppliers === null) return null;
  const known = [...suppliers.earlier, ...suppliers.arrivals];
  // A read that failed leaves the ones before it standing, where there were any.
  return suppliers.status === "ready" || (suppliers.status === "failed" && known.length > 0) ? known : null;
}

export interface NightSeen {
  readonly night: Night;
  /** The bookings whose Done or Cleaned is on this device only. */
  readonly roomsWaiting: ReadonlySet<string>;
  /** Marked in and not out again. Null where only the night's own count is known. */
  readonly stillIn: readonly { readonly id: string; readonly name: string }[] | null;
}

interface Fact {
  readonly kind: ObservationKind;
  readonly observedAt: string;
  readonly recordedAt: string;
  readonly queued: boolean;
}

/** One use of a room by the latest fact about it, whichever read has it: set going again after Done, it is not done. */
function roomSeen(room: NightRoom, observations: readonly SlotObservation[]): { readonly room: NightRoom; readonly waits: boolean } {
  const read = (kind: ObservationKind, at: string | null): readonly Fact[] => (at === null ? [] : [{ kind, observedAt: at, recordedAt: at, queued: false }]);
  const facts: readonly Fact[] = [
    ...read("done", room.doneAt),
    ...read("cleaned", room.cleanedAt),
    ...observations.filter((fact) => fact.bookingId === room.bookingId)
      .map((fact) => ({ kind: fact.kind, observedAt: fact.observedAt, recordedAt: fact.recordedAt, queued: isQueuedObservation(fact) })),
  ];
  const latest = latestObservation(facts);
  const over = latest !== null && (latest.kind === "done" || latest.kind === "cleaned");
  const done = over ? latestObservation(facts.filter((fact) => fact.kind === "done")) : null;
  const cleaned = latest?.kind === "cleaned" ? latest : null;
  return {
    room: { ...room, doneAt: done?.observedAt ?? null, cleanedAt: cleaned?.observedAt ?? null },
    waits: over && latest.queued,
  };
}

export function seeNight(night: Night, facts: BoardFacts, clock: NightClock): NightSeen {
  const rooms = night.rooms.map((room) => roomSeen(room, facts.observations));
  const { checks, suppliers } = facts;
  const lockup = checks === null || checks.day !== night.day ? night.lockup
    : { ticked: checks.lockup.filter((check) => check.mark !== null).length, of: checks.lockup.length };
  const stillIn = suppliers === null ? null : suppliers
    .filter((arrival) => arrival.arrivedAt !== null && arrival.leftAt === null
      && boardDayOf(Date.parse(arrival.arrivesAt), clock.dayBoundaryHour, clock.timeZone) === night.day)
    .map((arrival) => ({ id: arrival.id, name: arrival.supplierName }));
  return {
    night: { ...night, rooms: rooms.map(({ room }) => room), lockup, suppliersStillIn: stillIn?.length ?? night.suppliersStillIn },
    roomsWaiting: new Set(rooms.flatMap(({ room, waits }) => (waits ? [room.bookingId] : []))),
    stillIn,
  };
}

/** A night that could not be read yet, for what waits here to be told by. */
export function unreadNight(day: string): Night {
  return {
    day, standing: "open", rooms: [], lockup: { ticked: 0, of: 0 }, suppliersStillIn: 0, lastGuest: null, items: [], close: null, review: null,
    figuresShown: false, currency: "GBP",
  };
}

/** Whether the night is ready to be closed: a room was used, and every booking has ended or its room is done. */
export function isDue(night: Night, nowMs: number): boolean {
  return night.rooms.length > 0
    && night.rooms.every((room) => room.doneAt !== null || room.cleanedAt !== null || Date.parse(room.endsAt) <= nowMs);
}

/** The rooms that are to be done that night, and how many are. One booked on into the day after is nobody's to finish. */
export function roomCount(night: Night, timeZone: string): { readonly of: number; readonly done: number; readonly cleaned: number } {
  const rooms = roomsOfNight(night, timeZone).filter(({ state }) => state !== "runs-on");
  return {
    of: rooms.length,
    done: rooms.filter(({ state }) => state === "done" || state === "cleaned").length,
    cleaned: rooms.filter(({ state }) => state === "cleaned").length,
  };
}
