import { useCallback, useState } from "react";
import type { BoardSignals, Instruction } from "./day-board-signals.js";

// ---------------------------------------------------------------------------
// Which bookings' edges owe a pulse: two soft movements for an instruction
// the floor has not been given yet, then stillness.
//
// An instruction is new when it is on show and did not stand when the board
// last looked. So nothing pulses when a stronger one clears and leaves an
// earlier one on show, when a booking first appears, or when the suppliers or
// the rota are read for the first time. A read that fails and lands again is
// remembered across the gap. A frozen board tells nobody anything: what it
// remembers waits too, so that whatever changed meanwhile pulses once when
// the board is live again.
//
// Kept for the whole board, by booking, so a pulse survives a booking moving
// from Next to the lead in the tick that opens its doors.
// ---------------------------------------------------------------------------

interface Remembered {
  readonly standing: ReadonlySet<Instruction>;
  /** The reads this booking has been worked out from at least once. */
  readonly sources: ReadonlySet<string>;
  /** The new instructions its pulse is for, while it owes one. */
  readonly owed: readonly Instruction[];
}

export interface Told {
  readonly bookings: ReadonlyMap<string, Remembered>;
  /** The pulse each booking owes: a number no earlier pulse had. */
  readonly pulses: ReadonlyMap<string, number>;
  readonly count: number;
}

export const NOTHING_TOLD: Told = { bookings: new Map(), pulses: new Map(), count: 0 };

function sourceOf(instruction: Instruction): string {
  return instruction.slice(0, instruction.indexOf(":"));
}

function sameSet(one: ReadonlySet<string>, other: ReadonlySet<string>): boolean {
  return one.size === other.size && [...one].every((value) => other.has(value));
}

/** What the board has told the floor once `signals` are on show. The same
 *  object comes back when nothing is new, so it can be asked on every render. */
export function tell(told: Told, signals: BoardSignals | null, frozen: boolean): Told {
  // Another day's board: today's starts afresh when it is shown again.
  if (signals === null) return NOTHING_TOLD;
  if (frozen) return told.pulses.size === 0 ? told : { ...told, pulses: new Map() };

  const bookings = new Map<string, Remembered>();
  const pulses = new Map<string, number>();
  let count = told.count;
  let same = told.bookings.size === signals.bookings.length;
  for (const id of signals.bookings) {
    const before = told.bookings.get(id);
    const signal = signals.byBooking.get(id);
    const shown = signal?.shown ?? [];
    const standing = new Set<Instruction>(signal?.standing);
    // What a read that does not stand now last said is kept until it lands again.
    for (const instruction of before?.standing ?? []) {
      if (!signals.sources.some((source) => source === sourceOf(instruction))) standing.add(instruction);
    }
    const sources = new Set<string>([...(before?.sources ?? []), ...signals.sources]);
    const fresh = before === undefined ? [] : shown.filter((one) => !before.standing.has(one) && before.sources.has(sourceOf(one)));
    const pending = told.pulses.get(id);
    const owed = fresh.length > 0 ? fresh : before?.owed ?? [];
    if (fresh.length > 0) {
      count += 1;
      pulses.set(id, count);
    } else if (pending !== undefined && owed.some((one) => shown.includes(one))) {
      pulses.set(id, pending);
    }
    bookings.set(id, { standing, sources, owed });
    same &&= before !== undefined && fresh.length === 0 && pulses.get(id) === pending
      && sameSet(before.standing, standing) && sameSet(before.sources, sources);
  }
  return same ? told : { bookings, pulses, count };
}

/** A booking's pulse has run, or been taken back before it could. */
export function pulseEnded(told: Told, bookingId: string): Told {
  if (!told.pulses.has(bookingId)) return told;
  return { ...told, pulses: new Map([...told.pulses].filter(([id]) => id !== bookingId)) };
}

/** The pulses owed now. Worked out while rendering, so an edge is first
 *  painted already moving and never for a frame at rest. */
export function useCuePulses(signals: BoardSignals | null, frozen: boolean): {
  readonly pulses: ReadonlyMap<string, number>;
  readonly ended: (bookingId: string) => void;
} {
  const [told, setTold] = useState(NOTHING_TOLD);
  const now = tell(told, signals, frozen);
  if (now !== told) setTold(now);
  const ended = useCallback((bookingId: string): void => { setTold((current) => pulseEnded(current, bookingId)); }, []);
  return { pulses: now.pulses, ended };
}
