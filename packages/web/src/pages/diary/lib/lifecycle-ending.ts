import type { BookingState, CalendarBookingEntry, CalendarEntry } from "@omnitwin/types";

// ---------------------------------------------------------------------------
// The lifecycle changes that end a booking's claim on its date (roadmap N3).
// Each is confirmed before it runs, and the confirmation says who stands
// first on the date afterwards. The API resequences the ladders when a hold
// leaves and names the holds it promoted (`resequence.promotedToFirst`, by
// api/services/hold-hygiene.ts resequenceLaddersAfterExit); this gives the
// same answer off the board beforehand, by the same rule, and where the
// board cannot know it says that holds move up without naming one.
// ---------------------------------------------------------------------------

export type EndingTransition = "released" | "expired" | "lost" | "cancelled";

export function isEndingTransition(state: BookingState): state is EndingTransition {
  return state === "released" || state === "expired" || state === "lost" || state === "cancelled";
}

/** What the board has read of the room a booking stands in: the other holds
 *  and confirmed bookings live there, and the time that read covers whole.
 *  Null when it has read none of it. */
export interface RoomStanding {
  readonly holds: readonly CalendarBookingEntry[];
  readonly confirmed: readonly CalendarBookingEntry[];
  readonly read: { readonly fromMs: number; readonly toMs: number };
}

/** The room a booking stands in, as this board has read it. */
export function roomStanding(
  entries: readonly CalendarEntry[],
  booking: CalendarBookingEntry,
  read: RoomStanding["read"],
): RoomStanding {
  const others = entries.filter((entry): entry is CalendarBookingEntry =>
    entry.entryType === "booking"
    && entry.id !== booking.id
    && entry.spaceId === booking.spaceId
    && entry.status === "active");
  return {
    holds: others.filter((entry) => entry.kind === "hold"),
    confirmed: others.filter((entry) => entry.kind === "ink"),
    read,
  };
}

export interface LadderAfterExit {
  /** These holds become 1st option. */
  readonly promoted: readonly CalendarBookingEntry[];
  /** Holds may move up that the board cannot name: part of their time lies
   *  outside what it has read, or two of them stand level and the API goes by
   *  which was made first, which the board does not carry. */
  readonly unnamed: boolean;
  /** A confirmed booking leaves: these holds, the first in line for their
   *  own time, then have no confirmed booking standing over them. */
  readonly free: readonly CalendarBookingEntry[];
}

const NOTHING: LadderAfterExit = { promoted: [], unnamed: false, free: [] };

function crosses(a: Pick<CalendarBookingEntry, "startsAt" | "endsAt">, b: Pick<CalendarBookingEntry, "startsAt" | "endsAt">): boolean {
  // Half-open: touching edges contest nothing.
  return Date.parse(a.startsAt) < Date.parse(b.endsAt) && Date.parse(b.startsAt) < Date.parse(a.endsAt);
}

/** The room's holds as the slots they contest: holds joined by crossing one
 *  another, end to end, are one slot (resequenceLaddersAfterExit). */
function contestedSlots(holds: readonly CalendarBookingEntry[]): readonly (readonly CalendarBookingEntry[])[] {
  const slots: CalendarBookingEntry[][] = [];
  let endMs = Number.NEGATIVE_INFINITY;
  for (const hold of [...holds].sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt))) {
    const current = slots.at(-1);
    if (current === undefined || Date.parse(hold.startsAt) >= endMs) slots.push([hold]);
    else current.push(hold);
    endMs = Math.max(endMs, Date.parse(hold.endsAt));
  }
  return slots;
}

/** The holds placed first in a slot: every one at its lowest option, or,
 *  with no option given to any, all of them. */
function firstInLine(slot: readonly CalendarBookingEntry[]): readonly CalendarBookingEntry[] {
  const ranks = slot.flatMap((hold) => (hold.rank === null ? [] : [hold.rank]));
  if (ranks.length === 0) return slot;
  const lowest = Math.min(...ranks);
  return slot.filter((hold) => hold.rank === lowest);
}

/** The titles of the confirmed bookings standing over any of these holds. */
export function confirmedOver(holds: readonly CalendarBookingEntry[], standing: RoomStanding): readonly string[] {
  return standing.confirmed.filter((ink) => holds.some((hold) => crosses(ink, hold))).map((ink) => ink.title);
}

/**
 * Who stands first once this booking goes.
 *
 * A hold that leaves renumbers every slot one of whose holds crossed it, from
 * 1: a hold behind the 2nd option can become 1st, two slots only it joined
 * each gain a 1st, and the end of a chain moves up without having touched it.
 * A confirmed booking that is cancelled moves no option; it only stops
 * standing over the holds that crossed it, and another may still.
 */
export function ladderAfterExit(booking: CalendarBookingEntry, standing: RoomStanding | null): LadderAfterExit {
  if (booking.kind !== "ink" && booking.kind !== "hold") return NOTHING;
  if (standing === null) return { ...NOTHING, unnamed: booking.kind === "hold" };
  const { read } = standing;
  const readWhole = (entry: CalendarBookingEntry): boolean =>
    Date.parse(entry.startsAt) >= read.fromMs && Date.parse(entry.endsAt) <= read.toMs;
  const slots = contestedSlots(standing.holds).filter((slot) => slot.some((hold) => crosses(hold, booking)));

  if (booking.kind === "ink") {
    // Only a hold the board has read all the time of: another confirmed
    // booking may lie over the part it has not.
    const clear = slots.map((slot) => slot.filter((hold) =>
      crosses(hold, booking) && readWhole(hold) && confirmedOver([hold], standing).length === 0));
    return { ...NOTHING, free: clear.flatMap((slot) => (slot.length === 0 ? [] : firstInLine(slot))) };
  }

  const promoted: CalendarBookingEntry[] = [];
  // The booking's own time not read whole: holds behind it may be missing.
  let unnamed = !readWhole(booking);
  for (const slot of slots) {
    if (!slot.every(readWhole)) {
      unnamed = true;
      continue;
    }
    const first = firstInLine(slot);
    // Someone is 1st already, and stays so.
    if (first.some((hold) => hold.rank === 1)) continue;
    if (first.length === 1 || first.every((hold) => hold.rank !== null && hold.jointFlag)) promoted.push(...first);
    else unnamed = true;
  }
  return { ...NOTHING, promoted, unnamed };
}
