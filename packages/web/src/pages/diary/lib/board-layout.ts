import {
  resolveTurnaroundGuideline,
} from "../../../lib/turnaround-guidelines.js";
import {
  measuredChangeovers, roomOccupancies,
  type CalendarBookingEntry, type CalendarEntry, type CalendarPhaseEntry, type CalendarTurnaroundRule,
  type RoomBookingSpan, type RoomOccupancy, type RoomPhaseSpan, type RoomSpan,
} from "@omnitwin/types";
import { venueTimeZone } from "../../../lib/venue-zone.js";

// ---------------------------------------------------------------------------
// Board lane layout (T-493; Canon §8/§18). Pure functions:
//
// - layoutLane: greedy first-fit interval packing of one room's entries into
//   sub-rows (overlapping holds stack; touching edges share a row — half-open
//   semantics, same as the conflict engine). A phase on the day of a booking of
//   its own event becomes a footprint SEGMENT inside that booking's block
//   (concept A: SETUP/LIVE/TEARDOWN rendered in-block); any other phase
//   stands alone as a slim strip, where it is, and takes part in packing.
// - filterBoardEntries: exited bookings hide by default — a VIEW choice; the
//   read model stays complete truth.
// - needsAction: the holding tray's selection — live pencils with overdue
//   next actions, overdue decisions, or no ladder position.
// ---------------------------------------------------------------------------

export interface FootprintSegment {
  readonly id: string;
  readonly name: string;
  readonly startMs: number;
  readonly endMs: number;
}

export interface PositionedBlock {
  readonly entry: CalendarBookingEntry;
  readonly startMs: number;
  readonly endMs: number;
  readonly subRow: number;
  readonly segments: readonly FootprintSegment[];
}

export interface PositionedPhase {
  readonly phase: CalendarPhaseEntry;
  readonly startMs: number;
  readonly endMs: number;
  readonly subRow: number;
}

export interface LaneLayout {
  readonly spaceId: string;
  readonly subRowCount: number;
  readonly blocks: readonly PositionedBlock[];
  readonly orphanPhases: readonly PositionedPhase[];
  /** Who has the room for certain: the confirmed bookings and every timed
   *  phase, as the server's changeover check sees them. */
  readonly confirmed: readonly RoomOccupancy[];
  /** Everyone who takes the room: those, provisional bookings and closures. */
  readonly taken: readonly RoomOccupancy[];
}

interface Packable {
  readonly id: string;
  readonly startMs: number;
  readonly endMs: number;
}

/** Greedy first-fit packing: returns subRow per packable id. Deterministic
 *  for any input order (sorted by start, then id). */
function pack(items: readonly Packable[]): Map<string, number> {
  const sorted = [...items].sort((a, b) =>
    a.startMs !== b.startMs ? a.startMs - b.startMs : a.id < b.id ? -1 : 1,
  );
  const rowEnds: number[] = [];
  const assignment = new Map<string, number>();
  for (const item of sorted) {
    let row = rowEnds.findIndex((endMs) => endMs <= item.startMs);
    if (row === -1) {
      row = rowEnds.length;
      rowEnds.push(item.endMs);
    } else {
      rowEnds[row] = item.endMs;
    }
    assignment.set(item.id, row);
  }
  return assignment;
}

/**
 * Whether a booking takes the room for a changeover and the booked share.
 * Interest only never blocks and exits are history. A viewing is a show-round
 * (migration 0100), not a set-up: the server's turnaround check measures only
 * confirmed occupancies, and a viewing between two confirmed functions must
 * not split their gap into two unchecked ones and hide a short changeover. It
 * never makes a date look busy either, so it is not booked time.
 */
function takesRoom(entry: CalendarBookingEntry): boolean {
  return entry.status === "active" && entry.kind !== "prospect" && entry.kind !== "viewing";
}

function bookingSpan(entry: CalendarBookingEntry): RoomBookingSpan {
  return {
    id: entry.id, eventId: entry.eventId, title: entry.title, eventType: entry.eventType,
    startMs: Date.parse(entry.startsAt), endMs: Date.parse(entry.endsAt),
  };
}

function phaseSpan(entry: CalendarPhaseEntry): RoomPhaseSpan {
  return {
    id: entry.id, eventId: entry.eventId, eventName: entry.eventName, eventType: entry.eventType ?? null,
    startMs: Date.parse(entry.startsAt), endMs: Date.parse(entry.endsAt),
  };
}

/** How close a phase is to a booking: the time they share, or, when they
 *  share none, the time between them, below nothing. */
function closeness(phase: RoomSpan, booking: RoomSpan): number {
  return Math.min(phase.endMs, booking.endMs) - Math.max(phase.startMs, booking.startMs);
}

/** The board's own order, so that one reading is drawn one way. */
function byStart(a: CalendarEntry, b: CalendarEntry): number {
  if (a.startsAt !== b.startsAt) return Date.parse(a.startsAt) - Date.parse(b.startsAt);
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export function layoutLane(
  entries: readonly CalendarEntry[],
  spaceId: string,
  timeZone: string = venueTimeZone(),
): LaneLayout {
  const bookings: CalendarBookingEntry[] = [];
  const phases: CalendarPhaseEntry[] = [];
  for (const entry of [...entries].sort(byStart)) {
    if (entry.spaceId !== spaceId) continue;
    if (entry.entryType === "booking") bookings.push(entry);
    else phases.push(entry);
  }

  const phaseSpans = phases.map(phaseSpan);
  const takers = bookings.filter(takesRoom);
  const inks = takers.filter((entry) => entry.kind === "ink");
  const confirmed = roomOccupancies(inks.map(bookingSpan), phaseSpans, timeZone);
  // Two options for one evening are not in each other's way, so only what is
  // confirmed, or a phase with no booking of its own here, comes between a
  // provisional booking and its set-up.
  const inkEvents = new Set(inks.map((entry) => entry.eventId));
  const eventsHere = new Set(bookings.map((entry) => entry.eventId));
  const certain: readonly RoomSpan[] = [
    ...inks.map(bookingSpan),
    ...phaseSpans.filter((phase) => inkEvents.has(phase.eventId) || !eventsHere.has(phase.eventId)),
  ];
  const others = takers.filter((entry) => entry.kind !== "ink");
  const otherEvents = new Set(others.map((entry) => entry.eventId));
  const taken = [
    ...confirmed,
    ...roomOccupancies(
      others.map(bookingSpan),
      phaseSpans.filter((phase) => otherEvents.has(phase.eventId) && !inkEvents.has(phase.eventId)),
      timeZone, certain,
    ),
  ];

  // A phase is drawn in the booking of its event it belongs to: the one it
  // shares most time with, else the nearest, on its own day. A two-day event's
  // Friday set-up is not Monday's.
  const liveEvents = new Set(bookings.filter((entry) => entry.status === "active" && entry.kind !== "viewing").map((entry) => entry.eventId));
  const hosts = new Map(bookings
    .filter((entry) => entry.eventId !== null && entry.kind !== "viewing" && (entry.status === "active" || !liveEvents.has(entry.eventId)))
    .map((entry) => [entry.id, bookingSpan(entry)]));
  const phaseById = new Map(phaseSpans.map((phase) => [phase.id, phase]));
  const attached = new Map<string, FootprintSegment[]>();
  const orphanIds = new Set(phaseById.keys());
  for (const group of roomOccupancies([...hosts.values()], phaseSpans, timeZone, certain)) {
    const near = group.members.flatMap((id) => { const host = hosts.get(id); return host === undefined ? [] : [host]; });
    for (const id of group.members) {
      const phase = phaseById.get(id);
      if (phase === undefined) continue;
      // Of two as near, the later: a phase between them sets it up.
      const host = near.reduce<RoomBookingSpan | null>(
        (best, candidate) => best === null || closeness(phase, candidate) >= closeness(phase, best) ? candidate : best, null);
      if (host === null) continue;
      const name = phases.find((entry) => entry.id === id)?.name ?? "";
      attached.set(host.id, [...(attached.get(host.id) ?? []), { id, name, startMs: phase.startMs, endMs: phase.endMs }]);
      orphanIds.delete(id);
    }
  }
  const orphans = phases.filter((phase) => orphanIds.has(phase.id));
  for (const segments of attached.values()) {
    segments.sort((a, b) => (a.startMs !== b.startMs ? a.startMs - b.startMs : a.id < b.id ? -1 : 1));
  }

  const packables: Packable[] = [
    ...bookings.map((booking) => ({
      id: booking.id,
      startMs: Date.parse(booking.startsAt),
      endMs: Date.parse(booking.endsAt),
    })),
    ...orphans.map((phase) => ({
      id: phase.id,
      startMs: Date.parse(phase.startsAt),
      endMs: Date.parse(phase.endsAt),
    })),
  ];
  const rows = pack(packables);

  const blocks: PositionedBlock[] = bookings
    .map((booking) => ({
      entry: booking,
      startMs: Date.parse(booking.startsAt),
      endMs: Date.parse(booking.endsAt),
      subRow: rows.get(booking.id) ?? 0,
      segments: attached.get(booking.id) ?? [],
    }))
    .sort((a, b) => (a.startMs !== b.startMs ? a.startMs - b.startMs : a.entry.id < b.entry.id ? -1 : 1));

  const orphanPhases: PositionedPhase[] = orphans
    .map((phase) => ({
      phase,
      startMs: Date.parse(phase.startsAt),
      endMs: Date.parse(phase.endsAt),
      subRow: rows.get(phase.id) ?? 0,
    }))
    .sort((a, b) => (a.startMs !== b.startMs ? a.startMs - b.startMs : a.phase.id < b.phase.id ? -1 : 1));

  const maxRow = [...rows.values()].reduce((max, row) => Math.max(max, row), 0);
  return {
    spaceId,
    subRowCount: rows.size === 0 ? 1 : maxRow + 1,
    blocks,
    orphanPhases,
    confirmed,
    taken,
  };
}


// ---------------------------------------------------------------------------
// Changeover gaps (C1) — the dimensioned spans between occupancies on a lane,
// drawn like an architect's dimension line, over time the room is free; one
// too short is drawn even where a provisional booking stands across the whole
// of it. A gap is CHECKED only where the server's engine measures it, by the
// same rule (measuredChangeovers), and TIGHT where it falls short of the
// guideline resolved for the INCOMING side's event type. Guidance, never a
// ruling.
// ---------------------------------------------------------------------------

/** A function either side of a gap, as the changeover sheet names it. */
export interface GapNeighbour {
  readonly id: string;
  readonly title: string;
  readonly eventType: string | null;
}

/** Why the Diary checks no changeover time in a gap: one side is not
 *  confirmed, is a closure, or both are one event's own days. */
export type UncheckedGap = "provisional" | "closure" | "same_event";

export interface LaneGap {
  readonly id: string;
  /** From when the function before it ends to when the one after starts. */
  readonly startMs: number;
  readonly endMs: number;
  readonly minutes: number;
  /** Where the lane draws it: the same span, or the widest part of it that
   *  no provisional booking stands in, where there is one. */
  readonly drawnFromMs: number;
  readonly drawnToMs: number;
  /** Set only when the gap is checked and a guideline resolves. */
  readonly guidelineMinutes: number | null;
  readonly guidelineName: string | null;
  readonly tight: boolean;
  /** Null for a gap the server's check measures too. */
  readonly unchecked: UncheckedGap | null;
  /** The function that ends, and the one that follows; the incoming side's
   *  event type chooses the rule. */
  readonly before: GapNeighbour;
  readonly after: GapNeighbour;
}

function neighbour(occupancy: RoomOccupancy): GapNeighbour {
  return { id: occupancy.id, title: occupancy.title, eventType: occupancy.eventType };
}

function gapBetween(before: RoomOccupancy, after: RoomOccupancy): Omit<LaneGap, "unchecked"> {
  const startMs = before.endMs;
  const endMs = after.startMs;
  return {
    id: `${before.id}:${after.id}`,
    startMs, endMs, drawnFromMs: startMs, drawnToMs: endMs,
    minutes: Math.round((endMs - startMs) / 60_000),
    guidelineMinutes: null, guidelineName: null, tight: false,
    before: neighbour(before), after: neighbour(after),
  };
}

/** The changeovers the server's check measures in this room, by its rule. */
function checkedGaps(lane: LaneLayout, rules: readonly CalendarTurnaroundRule[] | undefined): readonly LaneGap[] {
  return measuredChangeovers(lane.confirmed).map(({ before, after }) => {
    const gap = gapBetween(before, after);
    const guideline = resolveTurnaroundGuideline(rules, lane.spaceId, after.eventType);
    return {
      ...gap, unchecked: null,
      guidelineMinutes: guideline?.minutes ?? null,
      guidelineName: guideline?.name ?? null,
      tight: guideline !== null && gap.minutes < guideline.minutes,
    };
  });
}

interface FreeTime {
  readonly fromMs: number;
  readonly toMs: number;
}

/** The time nobody has the room, between the first to come and the last to go. */
function freeTimes(taken: readonly RoomOccupancy[]): readonly FreeTime[] {
  const free: FreeTime[] = [];
  let leftMs: number | null = null;
  for (const { startMs, endMs } of [...taken].sort((a, b) => a.startMs - b.startMs)) {
    if (leftMs !== null && startMs > leftMs) free.push({ fromMs: leftMs, toMs: startMs });
    leftMs = leftMs === null ? endMs : Math.max(leftMs, endMs);
  }
  return free;
}

/** What a gap falls short of its guideline by; nothing for one that does not. */
function shortBy(gap: LaneGap): number {
  return gap.guidelineMinutes === null ? 0 : Math.max(0, gap.guidelineMinutes - gap.minutes);
}

export function laneGaps(
  lane: LaneLayout,
  rules: readonly CalendarTurnaroundRule[] | undefined,
): readonly LaneGap[] {
  const free = freeTimes(lane.taken);
  const checked = checkedGaps(lane, rules);
  const drawn = new Map<FreeTime, LaneGap>();
  const nowhereFree: LaneGap[] = [];
  // A provisional booking standing between two confirmed functions splits the
  // time between them. A changeover too short even with it gone is said once,
  // in the widest part that is free, never hidden by the split; and over its
  // own time when a provisional booking stands across the whole of it.
  for (const gap of [...checked].filter((candidate) => candidate.tight).sort((a, b) => shortBy(b) - shortBy(a) || (a.id < b.id ? -1 : 1))) {
    const within = free.filter((time) => time.fromMs >= gap.startMs && time.toMs <= gap.endMs);
    if (within.length === 0 && gap.endMs > gap.startMs) nowhereFree.push(gap);
    const widest = within
      .filter((time) => !drawn.has(time))
      .reduce<FreeTime | null>((best, time) => best === null || time.toMs - time.fromMs > best.toMs - best.fromMs ? time : best, null);
    if (widest !== null) drawn.set(widest, { ...gap, drawnFromMs: widest.fromMs, drawnToMs: widest.toMs });
  }
  for (const time of free) {
    if (drawn.has(time)) continue;
    const measured = checked
      .filter((gap) => gap.startMs === time.fromMs && gap.endMs === time.toMs)
      .reduce<LaneGap | null>((most, gap) => most === null || (gap.guidelineMinutes ?? 0) > (most.guidelineMinutes ?? 0) ? gap : most, null);
    if (measured !== null) {
      drawn.set(time, measured);
      continue;
    }
    // Whoever left last and began last, and of those who come in then, whoever stays longest.
    const before = lane.taken.filter((occupancy) => occupancy.endMs === time.fromMs)
      .reduce<RoomOccupancy | null>((best, one) => best === null || one.startMs > best.startMs || (one.startMs === best.startMs && one.id > best.id) ? one : best, null);
    const after = lane.taken.filter((occupancy) => occupancy.startMs === time.toMs)
      .reduce<RoomOccupancy | null>((best, one) => best === null || one.endMs > best.endMs || (one.endMs === best.endMs && one.id < best.id) ? one : best, null);
    if (before === null || after === null) continue;
    const closures = new Set(lane.blocks.filter((block) => block.entry.kind === "internal_block").map((block) => block.entry.id));
    drawn.set(time, {
      ...gapBetween(before, after),
      unchecked: closures.has(before.id) || closures.has(after.id) ? "closure"
        : before.eventId !== null && before.eventId === after.eventId ? "same_event" : "provisional",
    });
  }
  return [...free.flatMap((time) => { const gap = drawn.get(time); return gap === undefined ? [] : [gap]; }), ...nowhereFree]
    .sort((a, b) => a.drawnFromMs - b.drawnFromMs);
}

/** Whether two readings of one gap say the same. */
export function sameGap(a: LaneGap, b: LaneGap): boolean {
  return a.id === b.id && a.startMs === b.startMs && a.endMs === b.endMs && a.tight === b.tight && a.unchecked === b.unchecked
    && a.guidelineMinutes === b.guidelineMinutes
    && a.before.title === b.before.title && a.after.title === b.after.title && a.after.eventType === b.after.eventType;
}

/** The gap between the same two functions as the board now has it, drawn or
 *  only measured; null once they no longer follow one another. */
export function gapAsItStands(
  lane: LaneLayout,
  rules: readonly CalendarTurnaroundRule[] | undefined,
  id: string,
): LaneGap | null {
  return laneGaps(lane, rules).find((gap) => gap.id === id) ?? checkedGaps(lane, rules).find((gap) => gap.id === id) ?? null;
}


/** How a gap measures against the changeover time that applies to it: the
 *  changeover sheet's one line of judgement (T-637). Only a gap between two
 *  confirmed functions is checked, as the lane's copper note is. */
export type GapFit =
  | { readonly kind: "enough" }
  | { readonly kind: "short"; readonly byMinutes: number }
  | { readonly kind: "unchecked"; readonly because: UncheckedGap }
  | { readonly kind: "none" };

export function gapFit(
  gap: Pick<LaneGap, "minutes" | "unchecked">,
  rule: { readonly minutes: number } | null,
): GapFit {
  if (rule === null) return { kind: "none" };
  if (gap.unchecked !== null) return { kind: "unchecked", because: gap.unchecked };
  return gap.minutes >= rule.minutes
    ? { kind: "enough" }
    : { kind: "short", byMinutes: rule.minutes - gap.minutes };
}

/** Booked share of a range on one lane: the time somebody takes the room
 *  (LaneLayout.taken) clipped to the range, over the range's length. Pure
 *  arithmetic from the diary — never advice. */
export function laneUtilisation(
  lane: Pick<LaneLayout, "taken">,
  range: { readonly fromMs: number; readonly toMs: number },
): number {
  const spans = lane.taken
    .map((extent) => ({
      startMs: Math.max(extent.startMs, range.fromMs),
      endMs: Math.min(extent.endMs, range.toMs),
    }))
    .filter((extent) => extent.endMs > extent.startMs)
    .sort((a, b) => a.startMs - b.startMs);
  let occupied = 0;
  let cursor = -Infinity;
  for (const span of spans) {
    const from = Math.max(span.startMs, cursor);
    if (span.endMs > from) {
      occupied += span.endMs - from;
      cursor = span.endMs;
    }
  }
  const total = range.toMs - range.fromMs;
  return total <= 0 ? 0 : occupied / total;
}

export interface BoardFilter {
  readonly showExited: boolean;
}

export function filterBoardEntries(
  entries: readonly CalendarEntry[],
  filter: BoardFilter,
): readonly CalendarEntry[] {
  return entries.filter((entry) => {
    if (entry.entryType === "phase") return true;
    return filter.showExited || entry.status === "active";
  });
}

export interface NeedsActionItem {
  readonly entry: CalendarBookingEntry;
  readonly reasons: readonly string[];
  /** Earliest overdue instant, for urgency ordering; null when only unranked. */
  readonly overdueSinceMs: number | null;
}

export interface NeedsActionOptions {
  /** Whether a passed decision date is a reason here. False when the
   *  venue-wide decisions list is on the board (T-619) — it already carries
   *  every overdue decision, whatever the booking's date, and saying it twice
   *  is noise. True for an older server that sends no such list. */
  readonly decisions: boolean;
  /** Whether an overdue next action is a reason here. False when the
   *  venue-wide next actions list is on the board (roadmap N3), which carries
   *  them whatever the booking's date. Absent means true. */
  readonly nextActions?: boolean;
}

/** The holding tray (Canon §3 "Open Tentatives" aging): live pencils whose
 *  hygiene has gone stale — overdue next action, overdue decision date, or
 *  no ladder position. Most overdue first. */
export function needsAction(
  entries: readonly CalendarEntry[],
  nowMs: number,
  options: NeedsActionOptions = { decisions: true },
): readonly NeedsActionItem[] {
  const items: NeedsActionItem[] = [];
  for (const entry of entries) {
    if (entry.entryType !== "booking") continue;
    if (entry.kind !== "hold" || entry.status !== "active") continue;

    const reasons: string[] = [];
    let earliestOverdue = Number.POSITIVE_INFINITY;

    if (options.nextActions !== false && entry.nextActionDueAt !== null) {
      const dueMs = Date.parse(entry.nextActionDueAt);
      if (dueMs < nowMs) {
        reasons.push(
          entry.nextAction === null
            ? "Overdue next action."
            : `Overdue next action: ${entry.nextAction}`,
        );
        earliestOverdue = Math.min(earliestOverdue, dueMs);
      }
    }
    if (options.decisions && entry.decisionAt !== null) {
      const decisionMs = Date.parse(entry.decisionAt);
      if (decisionMs < nowMs) {
        reasons.push("The decision date has passed — release it, extend it or confirm it.");
        earliestOverdue = Math.min(earliestOverdue, decisionMs);
      }
    }
    if (entry.rank === null) {
      reasons.push("This provisional hold has no option yet — give it one.");
    }

    if (reasons.length > 0) {
      items.push({
        entry,
        reasons,
        overdueSinceMs: Number.isFinite(earliestOverdue) ? earliestOverdue : null,
      });
    }
  }

  return items.sort((a, b) => {
    const aMs = a.overdueSinceMs ?? Number.POSITIVE_INFINITY;
    const bMs = b.overdueSinceMs ?? Number.POSITIVE_INFINITY;
    if (aMs !== bMs) return aMs - bMs;
    return a.entry.id < b.entry.id ? -1 : 1;
  });
}
