import type { SupplierArrival } from "@omnitwin/types";
import type { DayBoardLane, DayBoardSlot } from "./day-board-state.js";
import { ARRIVAL_LATE_AFTER_MS, isLateAtDoor, LATE_FOR_MS } from "./supplier-notices.js";
import { UNSTAFFED_HORIZON_MS, type TurnRoundCrew } from "./turn-round-crew.js";

const MINUTE = 60_000;

interface Desk {
  readonly suppliers?: ReadonlyMap<string, readonly SupplierArrival[]> | undefined;
  readonly crew?: ReadonlyMap<string, TurnRoundCrew> | undefined;
}

type Signal = "risk" | "request" | "urgent" | "changed" | "supplier" | "staffing"
  | "finish" | "phase" | "reset" | "green" | "amber" | "amber-deep" | "live";

export interface BoardSignal {
  readonly tone: Signal;
  /** Stable across countdown ticks. Only a change of instruction gets a fresh pulse. */
  readonly key: string;
  readonly words: string | null;
}

function signal(tone: Signal, words: string | null = null, key: string = tone): BoardSignal {
  return { tone, words, key };
}

// Reuse the board's corrected clock. No timers on individual bookings.
// A null desk is the corridor display. Never send it rota or supplier
// details or free text from the running order.
export function boardSignals(
  lanes: readonly DayBoardLane[],
  now: number,
  changes: ReadonlyMap<string, number>,
  desk: Desk | null,
): { byBooking: ReadonlyMap<string, BoardSignal>; next: number } {
  const byBooking = new Map<string, BoardSignal>();
  let next = Infinity;
  function boundary(ms: number): void {
    if (ms > now && ms < next) next = ms;
  }
  function duty(slot: DayBoardSlot): BoardSignal | null {
    const id = slot.bookingId;
    if (slot.state === "done" || slot.kind !== "ink") return null;
    // A delivery still waiting at the door remains in the day's summary.
    // It must not mask the final handover or the end of clear-down.
    if (slot.state === "clear-down") {
      const left = slot.segments.clearDownEndsAtMs - now;
      boundary(slot.segments.clearDownEndsAtMs - 5 * MINUTE);
      return signal("reset", null, left <= 5 * MINUTE ? "last-five" : "clear");
    }
    const left = Math.ceil((slot.endsAtMs - now) / MINUTE);
    if (now >= slot.startsAtMs && now < slot.endsAtMs) {
      boundary(slot.endsAtMs - 15 * MINUTE);
      boundary(slot.endsAtMs - 5 * MINUTE);
      if (left <= 5) return signal("finish", `Ends in ${String(left)} min`, "last-five");
    }
    const arrivals = desk?.suppliers?.get(id) ?? [];
    for (const arrival of arrivals) {
      if (arrival.arrivedAt !== null) continue;
      const due = Date.parse(arrival.arrivesAt);
      boundary(due - 15 * MINUTE);
      boundary(due);
      boundary(due + ARRIVAL_LATE_AFTER_MS);
      boundary(arrival.leavesBy === null ? due + LATE_FOR_MS : Date.parse(arrival.leavesBy));
    }
    const late = arrivals.filter((a) => isLateAtDoor(a, now));
    if (late.length > 0 && left > 15) return signal("supplier", late.length === 1 ? "Supplier late" : `${String(late.length)} suppliers late`, "late");
    const crew = desk?.crew?.get(id);
    if (crew && crew.hands.length === 0 && slot.exception === null && now < slot.setupStartsAtMs) {
      boundary(crew.startMs - UNSTAFFED_HORIZON_MS);
      boundary(slot.setupStartsAtMs);
      if (crew.startMs <= now + UNSTAFFED_HORIZON_MS) return signal("staffing", "Nobody on setup rota");
    }
    const due = arrivals.find((a) => a.arrivedAt === null && Date.parse(a.arrivesAt) <= now + 15 * MINUTE
      && now < Date.parse(a.arrivesAt) + ARRIVAL_LATE_AFTER_MS && (a.leavesBy === null || now < Date.parse(a.leavesBy)));
    if (due && left > 15) {
      const minutes = Math.ceil((Date.parse(due.arrivesAt) - now) / MINUTE);
      return minutes > 0 ? signal("supplier", `Supplier in ${String(minutes)} min`) : signal("supplier", "Supplier due", "due");
    }
    if (now < slot.startsAtMs || now >= slot.endsAtMs) return null;
    // A running order is shared by repeat visits to the room. Keep only
    // starts inside this booking and never treat the schedule as a sighting.
    for (const phase of slot.phases) {
      const start = Date.parse(phase.startsAt);
      if (start <= slot.startsAtMs || start >= slot.endsAtMs) continue;
      const until = Math.min(start + 2 * MINUTE, Date.parse(phase.endsAt));
      boundary(start - 10 * MINUTE);
      boundary(start);
      boundary(until);
      if (now < start - 10 * MINUTE || now >= until) continue;
      const minutes = Math.ceil((start - now) / MINUTE);
      const name = desk === null ? "Phase" : phase.name.trim() || "Phase";
      const when = minutes > 0 ? `in ${String(minutes)} min` : "due now";
      return signal("phase", `${name} ${when}`, phase.id + (minutes > 0 ? "-soon" : "-due"));
    }
    return left <= 15 ? signal("finish", `Ends in ${String(left)} min`) : null;
  }
  for (const lane of lanes) for (const slot of lane.slots) {
    const id = slot.bookingId;
    const task = duty(slot);
    const ring = slot.attention?.level;
    // One moving edge. Even when a request wins it, the other instruction,
    // the booking's own clock and the request ring remain legible.
    let cue = task;
    if (ring === "urgent") cue = signal("urgent", task?.words, String(slot.attention?.unownedCount));
    else if (slot.exception !== null) cue = signal("risk", task?.words, slot.exception);
    else if (ring === "attention") cue = signal("request", task?.words, String(slot.attention?.unownedCount));
    else if (!task && changes.has(id)) cue = signal("changed", null, String(changes.get(id)));
    else if (!task && slot.kind === "ink" && (slot.tone === "green" || slot.tone === "amber" || slot.tone === "amber-deep" || slot.tone === "live")) {
      cue = signal(slot.tone, null, now >= slot.setupStartsAtMs ? "setup" : "soon");
    }
    if (cue) byBooking.set(id, cue);
  }
  return { byBooking, next };
}
