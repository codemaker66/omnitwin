import type { CalendarPhaseEntry } from "@omnitwin/types";
import { slotTimeRange, type DayBoardSlot } from "./day-board-state.js";

// ---------------------------------------------------------------------------
// The day's phases that no booking on the board holds, and what a room is
// wanted for by them (pure, T-1041). "The building" counts them as needs of
// their own (building-day.ts); the rooms say them on their cards. One rule
// reads them for both, so a room somebody is setting up is never called free
// beside a building held open for it.
// ---------------------------------------------------------------------------

const DAY_MS = 86_400_000;

/** A phase on the day that no booking on this board holds. */
export interface LoosePhase {
  readonly phase: CalendarPhaseEntry;
  /** Its event's booking on this board, in another room; null when it has none here. */
  readonly slot: DayBoardSlot | null;
  readonly title: string;
  readonly provisional: boolean;
}

/** A booking of a day or more, as the building's day draws the line (holdOf
 *  there); runsForDays draws it earlier, for the words of a slot. */
function lastsDays(slot: DayBoardSlot): boolean {
  return slot.endsAtMs - slot.startsAtMs >= DAY_MS;
}

/**
 * The day's phases that no booking on this board holds: a setup tonight for
 * tomorrow's booking, a breakdown after one that has ended, a phase in a room
 * its event has no booking in. Under the booking's title when its event is on
 * the board in another room; otherwise under the event's own name. Only an
 * event booked on the Diary needs the room, and the building with it: one with
 * neither a confirmed booking nor a provisional option live (interest only, or
 * nothing booked) is the sales pipeline's, so its phases set nothing, and one
 * only held is provisional. A phase from an older server, which does not say,
 * counts as before: provisional when its event's booking on the board is. A
 * phase of an event with a booking on the board that runs for days goes with
 * that booking, and under its title, whichever room comes first.
 */
export function loosePhases(slots: readonly DayBoardSlot[], phases: readonly CalendarPhaseEntry[]): readonly LoosePhase[] {
  const held = new Set(slots.flatMap((slot) => slot.phases.map((phase) => phase.id)));
  // Each event's booking: one running for days (the latest-ending) over any
  // other, else the last read, as before.
  const byEvent = new Map<string, DayBoardSlot>();
  for (const slot of slots) {
    if (slot.eventId === null) continue;
    const kept = byEvent.get(slot.eventId);
    if (kept === undefined || !lastsDays(kept) || (lastsDays(slot) && slot.endsAtMs >= kept.endsAtMs)) byEvent.set(slot.eventId, slot);
  }
  const seen = new Set<string>();
  return phases.flatMap((phase) => {
    if (held.has(phase.id) || seen.has(phase.id)) return [];
    seen.add(phase.id);
    if (phase.eventBooking === null) return [];
    const slot = byEvent.get(phase.eventId) ?? null;
    const provisional = phase.eventBooking === undefined ? slot?.kind === "hold" : phase.eventBooking === "hold";
    return [{ phase, slot, title: slot?.title ?? phase.eventName, provisional }];
  });
}

/** What a room is wanted for by such a phase. */
export interface RoomUse {
  readonly id: string;
  readonly state: "ahead" | "now" | "over";
  readonly startsAtMs: number;
  readonly endsAtMs: number;
  readonly provisional: boolean;
  /** "Campbell–Rao wedding · Setup · 18:00 – 20:00 · Provisional" */
  readonly words: string;
  /** The wall's, which tell the corridor of nobody's event: "In use 18:00 – 20:00". */
  readonly wallWords: string;
}

/** By room id, each room's in order of start. The state is the clock's alone:
 *  nobody records what they saw of a phase no booking here holds. */
export function roomUses(
  slots: readonly DayBoardSlot[],
  phases: readonly CalendarPhaseEntry[],
  nowMs: number,
  timeZone: string,
): ReadonlyMap<string, readonly RoomUse[]> {
  const byRoom = new Map<string, RoomUse[]>();
  for (const { phase, title, provisional } of loosePhases(slots, phases)) {
    const startsAtMs = Date.parse(phase.startsAt);
    const endsAtMs = Date.parse(phase.endsAt);
    const hours = slotTimeRange(startsAtMs, endsAtMs, timeZone);
    const own = byRoom.get(phase.spaceId) ?? [];
    byRoom.set(phase.spaceId, own);
    own.push({
      id: phase.id,
      state: nowMs >= endsAtMs ? "over" : nowMs >= startsAtMs ? "now" : "ahead",
      startsAtMs,
      endsAtMs,
      provisional,
      words: [title, phase.name, hours, provisional ? "Provisional" : ""].filter((part) => part !== "").join(" · "),
      wallWords: provisional ? `Provisional · ${hours}` : `In use ${hours}`,
    });
  }
  for (const own of byRoom.values()) own.sort((a, b) => a.startsAtMs - b.startsAtMs);
  return byRoom;
}
