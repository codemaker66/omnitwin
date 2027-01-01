import type { SupplierArrival } from "@omnitwin/types";
import type { DayBoardException, DayBoardLane, DayBoardSlot } from "./day-board-state.js";
import { ARRIVAL_LATE_AFTER_MS, isLateAtDoor, LATE_FOR_MS } from "./supplier-notices.js";
import { isUnstaffed, UNSTAFFED_HORIZON_MS, type TurnRoundCrew } from "./turn-round-crew.js";

// ---------------------------------------------------------------------------
// What each booking asks of the floor now (pure): one edge in the colour of
// the most pressing thing, and one line of words for the booking's own next
// instruction, which keeps its own colour and icon whatever the edge says.
//
// The edge moves only for a new instruction. Every instruction that stands is
// named here, shown or covered by a stronger one, so that falling back to one
// (an activity under way, a supplier marked in) is never taken for a new one.
// Each is named by the read it came from, so that a read landing for the
// first time is not either.
//
// A request is no part of it: the cards draw none, so an edge for one would
// be a colour with no words. The next action and the panel carry requests,
// and the next action's mark has their arrival stamp.
// ---------------------------------------------------------------------------

const MINUTE = 60_000;

interface Desk {
  /** As last read; undefined until the first read lands. */
  readonly suppliers?: ReadonlyMap<string, readonly SupplierArrival[]> | undefined;
  /** They could not be read since: a tap at the door may be missing, so nobody is called late. */
  readonly suppliersOld?: boolean;
  readonly crew?: ReadonlyMap<string, TurnRoundCrew> | undefined;
}

type Source = "board" | "suppliers" | "rota";
/** One instruction, stable across countdown ticks: the read it came from, then what it says. */
export type Instruction = `${Source}:${string}`;

type TaskTone = "finish" | "supplier" | "staffing" | "phase";
type StageTone = "green" | "amber" | "amber-deep" | "live" | "reset";
export type SignalTone = TaskTone | StageTone | "risk" | "changed";

export interface BoardTask {
  readonly tone: TaskTone;
  readonly words: string;
  /** Said in their place once the read behind them has failed, or has landed again: the tag keeps room for the longer. */
  readonly otherwise?: string | undefined;
}

export interface BoardSignal {
  /** The edge: the most pressing thing about the booking. */
  readonly tone: SignalTone;
  /** The booking's own next instruction, in its own tone under a risk. */
  readonly task: BoardTask | null;
  /** The instructions the edge and the words are showing. */
  readonly shown: readonly Instruction[];
  /** Every instruction that stands, shown or covered. */
  readonly standing: readonly Instruction[];
}

export interface BoardSignals {
  readonly byBooking: ReadonlyMap<string, BoardSignal>;
  /** Every booking on the board, whether or not it asks anything yet. */
  readonly bookings: readonly string[];
  /** The reads these were worked out from. */
  readonly sources: readonly Source[];
  /** The next instant any of them changes. */
  readonly next: number;
}

interface Standing extends BoardTask {
  readonly instructions: readonly Instruction[];
}

function stageTone(tone: DayBoardSlot["tone"]): Exclude<StageTone, "reset"> | null {
  return tone === "green" || tone === "amber" || tone === "amber-deep" || tone === "live" ? tone : null;
}

function riskOf(exception: DayBoardException): Instruction {
  return `board:risk/${exception}`;
}

// Reuse the board's corrected clock. No timers on individual bookings.
// A null desk is the wall. Never send it rota or supplier details or free
// text from the running order.
export function boardSignals(
  lanes: readonly DayBoardLane[],
  now: number,
  changes: ReadonlyMap<string, number>,
  desk: Desk | null,
): BoardSignals {
  const byBooking = new Map<string, BoardSignal>();
  let next = Infinity;
  function boundary(ms: number): void {
    if (ms > now && ms < next) next = ms;
  }

  /** The booking's own instructions with words, the most pressing first. */
  function tasksOf(slot: DayBoardSlot): readonly Standing[] {
    // A delivery still waiting at the door remains in the day's summary.
    // It must not mask the final handover or the end of clear-down.
    if (slot.state === "done" || slot.state === "clear-down") return [];
    const id = slot.bookingId;
    const left = Math.ceil((slot.endsAtMs - now) / MINUTE);
    const underWay = now >= slot.startsAtMs && now < slot.endsAtMs;
    const beforeTheLast15 = now < slot.startsAtMs || left > 15;

    const arrivals = desk?.suppliers?.get(id) ?? [];
    for (const arrival of arrivals) {
      if (arrival.arrivedAt !== null) continue;
      const due = Date.parse(arrival.arrivesAt);
      boundary(due - 15 * MINUTE);
      boundary(due);
      boundary(due + ARRIVAL_LATE_AFTER_MS);
      boundary(arrival.leavesBy === null ? due + LATE_FOR_MS : Date.parse(arrival.leavesBy));
    }
    const late = beforeTheLast15 ? arrivals.filter((arrival) => isLateAtDoor(arrival, now)) : [];
    const old = desk?.suppliersOld === true;
    const lateWords = (word: string): string => (late.length === 1 ? `Supplier ${word}` : `${String(late.length)} suppliers ${word}`);
    const lateness: readonly Standing[] = late.length === 0 ? [] : [{
      tone: "supplier",
      words: lateWords(old ? "due" : "late"),
      otherwise: lateWords(old ? "late" : "due"),
      instructions: late.map((arrival): Instruction => `suppliers:late/${arrival.id}`),
    }];
    // A provisional booking may not happen, so the floor is asked nothing for
    // it but the one thing the day's sentence says of it too.
    if (slot.kind !== "ink") return lateness;

    const tasks: Standing[] = [];
    if (underWay) {
      boundary(slot.endsAtMs - 15 * MINUTE);
      boundary(slot.endsAtMs - 5 * MINUTE);
      if (left <= 5) tasks.push({ tone: "finish", words: `Ends in ${String(left)} min`, instructions: ["board:ending/5", "board:ending/15"] });
    }
    tasks.push(...lateness);

    const crew = desk?.crew?.get(id);
    if (crew !== undefined) {
      boundary(crew.startMs - UNSTAFFED_HORIZON_MS);
      boundary(slot.setupStartsAtMs);
      if (isUnstaffed(slot, crew, now, UNSTAFFED_HORIZON_MS)) {
        tasks.push({ tone: "staffing", words: "Nobody on setup rota", instructions: ["rota:unstaffed"] });
      }
    }

    if (beforeTheLast15) {
      for (const arrival of arrivals) {
        const due = Date.parse(arrival.arrivesAt);
        const until = Math.min(due + ARRIVAL_LATE_AFTER_MS, arrival.leavesBy === null ? Infinity : Date.parse(arrival.leavesBy));
        if (arrival.arrivedAt !== null || now < due - 15 * MINUTE || now >= until) continue;
        const minutes = Math.ceil((due - now) / MINUTE);
        tasks.push(minutes > 0
          ? { tone: "supplier", words: `Supplier in ${String(minutes)} min`, instructions: [`suppliers:soon/${arrival.id}`] }
          : { tone: "supplier", words: "Supplier due", instructions: [`suppliers:due/${arrival.id}`] });
      }
    }

    if (!underWay) return tasks;
    // A running order holds its booking's phases before and after it too (a
    // set-up, a clear-down). Keep only starts inside this booking and never
    // treat the schedule as a sighting.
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
      tasks.push(minutes > 0
        ? { tone: "phase", words: `${name} in ${String(minutes)} min`, instructions: [`board:phase-soon/${phase.id}`] }
        : { tone: "phase", words: `${name} due now`, instructions: [`board:phase-due/${phase.id}`] });
    }
    if (left <= 15 && left > 5) tasks.push({ tone: "finish", words: `Ends in ${String(left)} min`, instructions: ["board:ending/15"] });
    return tasks;
  }

  /** Where the booking is in its day, which its verb says in words. */
  function stageOf(slot: DayBoardSlot): { readonly tone: StageTone; readonly instruction: Instruction } | null {
    if (slot.kind !== "ink" || slot.state === "done") return null;
    if (slot.state === "clear-down") {
      const lastFive = slot.segments.clearDownEndsAtMs - 5 * MINUTE;
      boundary(lastFive);
      return { tone: "reset", instruction: now >= lastFive ? "board:clear/5" : "board:clear" };
    }
    const tone = stageTone(slot.tone);
    return tone === null ? null : { tone, instruction: `board:stage/${tone}/${now >= slot.setupStartsAtMs ? "setup" : "soon"}` };
  }

  for (const lane of lanes) for (const slot of lane.slots) {
    const tasks = tasksOf(slot);
    const task = tasks[0] ?? null;
    const stage = stageOf(slot);
    const risk = slot.exception === null ? null : riskOf(slot.exception);
    // Numbered, so one more is new and one fewer is not.
    const changed = Array.from({ length: changes.get(slot.bookingId) ?? 0 }, (_, index): Instruction => `board:change/${String(index + 1)}`);

    // One moving edge. Even when a risk wins it, the other instruction and
    // the booking's own clock remain legible.
    const edge: { readonly tone: SignalTone; readonly shown: readonly Instruction[] } | null =
      risk !== null ? { tone: "risk", shown: [risk] }
        : task !== null ? { tone: task.tone, shown: task.instructions }
          : changed.length > 0 && stage?.tone !== "reset" ? { tone: "changed", shown: changed }
            : stage !== null ? { tone: stage.tone, shown: [stage.instruction] }
              : null;
    if (edge === null) continue;
    byBooking.set(slot.bookingId, {
      tone: edge.tone,
      task: task === null ? null : { tone: task.tone, words: task.words, otherwise: task.otherwise },
      shown: task === null ? edge.shown : [...new Set([...edge.shown, ...task.instructions])],
      standing: [
        ...tasks.flatMap((one) => one.instructions),
        ...(risk === null ? [] : [risk]),
        ...changed,
        ...(stage === null ? [] : [stage.instruction]),
      ],
    });
  }
  const sources: Source[] = ["board"];
  if (desk?.suppliers !== undefined) sources.push("suppliers");
  if (desk?.crew !== undefined) sources.push("rota");
  return { byBooking, bookings: lanes.flatMap((lane) => lane.slots.map((slot) => slot.bookingId)), sources, next };
}
