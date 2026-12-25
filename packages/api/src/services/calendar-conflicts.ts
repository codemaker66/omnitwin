import {
  isLiveBooking,
  measuredChangeovers,
  roomOccupancies,
  rotaLocalDate,
  type BookingKind,
  type BookingLiveness,
  type CalendarConflict,
  type CalendarPhaseEventBooking,
  type ConflictReport,
  type ConflictSeverity,
} from "@omnitwin/types";

// ---------------------------------------------------------------------------
// Conflict engine v0 (T-490; Canon §4).
//
// A pure, deterministic, side-effect-free function: no database, no clock
// reads, no configuration lookups — callers pass everything. Types this
// slice: ink double-book (blocking; the DB constraint normally prevents it,
// the engine still reports it if present in data), hold overlap (advisory —
// the option ladder is overlap BY DESIGN, so hold-over-hold is info and
// hold-under-ink is a warning), insufficient turnaround gap (warning), and
// viewing overlap (migration 0100: a show-round during a confirmed booking's
// occupancy or a venue block is a warning, two show-rounds at once are info).
// The Diary's own reading adds what else can want one room at one time
// (sharedRoomConflicts): a booking on a closure, and an event's phases on a
// closure, on another client's booking or on another event's phases.
//
// Honesty pattern (Canon §4, house `not_checked` convention): occupancy pairs
// with no applicable turnaround rule are counted and reported not_checked /
// partial — never silently OK. All copy is planning-support language; nothing
// here asserts compliance of any kind.
//
// Time doctrine: all gap math runs on INSTANTS (epoch milliseconds), never on
// wall-clock fields, so Europe/London DST transitions cannot corrupt results.
// The one calendar question, which of an event's pieces in a room are one
// occupancy, asks the venue's own day of an instant in its zone (passed in),
// never an offset.
// ---------------------------------------------------------------------------

export interface ConflictBookingInput {
  readonly id: string;
  readonly spaceId: string;
  readonly kind: BookingKind;
  readonly status: BookingLiveness;
  readonly title: string;
  readonly eventType: string | null;
  readonly startsAt: Date;
  readonly endsAt: Date;
  readonly rank: number | null;
  readonly jointFlag: boolean;
  readonly eventId: string | null;
  readonly deletedAt: Date | null;
}

/** Room-scoped, timed phases only — callers filter out unscoped rows. */
export interface ConflictPhaseInput {
  readonly id: string;
  readonly spaceId: string;
  readonly eventId: string;
  readonly eventName: string;
  readonly name: string;
  readonly eventType: string | null;
  readonly startsAt: Date;
  readonly endsAt: Date;
  /** How firmly its event is booked, as the calendar says it; absent, or null,
   *  when nothing on the Diary holds a room for it. */
  readonly eventBooking?: CalendarPhaseEventBooking | null;
}

export interface ConflictTurnaroundRuleInput {
  readonly spaceId: string | null;
  readonly eventType: string | null;
  readonly name: string;
  readonly minutes: number;
  readonly isActive: boolean;
}

export interface DetectCalendarConflictsInput {
  readonly bookings: readonly ConflictBookingInput[];
  readonly phases: readonly ConflictPhaseInput[];
  readonly turnaroundRules: readonly ConflictTurnaroundRuleInput[];
  /** The venue's IANA zone: an event holds a room on each venue day it uses it. */
  readonly timeZone: string;
  /** For a caller that weighs some of an event's pieces apart from the rest
   *  under keys of its own (a prepared decision weighs the moved booking's
   *  block alone, services/decisions.ts): the event each such key is. Which
   *  pieces make one occupancy still follows the keys; whether an event's set
   *  stayed in the room asks the event (measuredChangeovers). Absent, each
   *  eventId is its own event, as the Diary reads it. */
  readonly eventOfKey?: ReadonlyMap<string, string>;
}

/** A changeover in a room that no turnaround rule covers, with the booking
 *  and phase ids of the occupancy on either side of it. */
export interface UncoveredTurnaroundGap {
  readonly spaceId: string;
  readonly before: readonly string[];
  readonly after: readonly string[];
}

/** A changeover the turnaround check found too short, by its conflict's id,
 *  with the booking and phase ids of the occupancy on either side of it, each
 *  in the order they came into the room. */
export interface ShortTurnaround {
  readonly conflictId: string;
  readonly before: readonly string[];
  readonly after: readonly string[];
}

const MS_PER_MINUTE = 60_000;

function ordinal(rank: number): string {
  const mod100 = rank % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${String(rank)}th`;
  switch (rank % 10) {
    case 1:
      return `${String(rank)}st`;
    case 2:
      return `${String(rank)}nd`;
    case 3:
      return `${String(rank)}rd`;
    default:
      return `${String(rank)}th`;
  }
}

/** A hold's standing in Blake's words: "1st option", "Joint 1st", or
 *  "no option yet". Pencil, ink and ladder never reach the screen. */
function rankLabel(hold: { rank: number | null; jointFlag: boolean }): string {
  if (hold.rank === null) return "no option yet";
  return hold.jointFlag ? `Joint ${ordinal(hold.rank)}` : `${ordinal(hold.rank)} option`;
}

function overlaps(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  // Half-open [) semantics: touching edges are not an overlap.
  return aStart < bEnd && bStart < aEnd;
}

/** The Diary's liveness rule, shared with the public availability read
 *  (isLiveBooking in @omnitwin/types), so the two can never disagree about
 *  which holds and bookings still stand. */
function isLive(row: ConflictBookingInput): boolean {
  return isLiveBooking(row);
}

function chronological(
  a: { readonly startMs: number; readonly id: string },
  b: { readonly startMs: number; readonly id: string },
): number {
  if (a.startMs !== b.startMs) return a.startMs - b.startMs;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** Most specific active rule for (spaceId, incoming eventType); ties resolve
 *  toward the LARGEST minutes (fail-safe direction). Null = nothing applies.
 *
 *  Exported because the hallkeeper sheet derives its setup start from the
 *  SAME rule the conflict engine enforces. Two implementations of "how long
 *  this room needs" would eventually disagree, and the sheet is the copy a
 *  hallkeeper acts on. */
export function resolveTurnaroundRule(
  rules: readonly ConflictTurnaroundRuleInput[],
  spaceId: string,
  incomingEventType: string | null,
): ConflictTurnaroundRuleInput | null {
  let best: ConflictTurnaroundRuleInput | null = null;
  let bestScore = -1;
  for (const candidate of rules) {
    if (!candidate.isActive) continue;
    if (candidate.spaceId !== null && candidate.spaceId !== spaceId) continue;
    if (
      candidate.eventType !== null &&
      (incomingEventType === null || candidate.eventType !== incomingEventType)
    ) {
      continue;
    }
    const score =
      (candidate.spaceId !== null ? 2 : 0) + (candidate.eventType !== null ? 1 : 0);
    if (
      score > bestScore ||
      (score === bestScore && best !== null && candidate.minutes > best.minutes)
    ) {
      best = candidate;
      bestScore = score;
    }
  }
  return best;
}

/**
 * Detect calendar conflicts for one venue's data. Deterministic: the same
 * input (in any order) yields the same report, conflicts sorted by id.
 */
export function detectCalendarConflicts(input: DetectCalendarConflictsInput): ConflictReport {
  const { report } = detectCalendarConflictsInDetail(input);
  const conflicts = [...report.conflicts, ...sharedRoomConflicts(input)].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return { ...report, conflicts };
}

/** Something that has or wants a room for a time. */
type RoomClaim = { readonly id: string; readonly eventId: string | null; readonly startMs: number; readonly endMs: number } & (
  | { readonly booking: ConflictBookingInput & { readonly kind: "ink" | "hold" | "internal_block" }; readonly phase: null }
  | { readonly booking: null; readonly phase: ConflictPhaseInput }
);
type BookingClaim = Extract<RoomClaim, { readonly phase: null }>;
type PhaseClaim = Extract<RoomClaim, { readonly booking: null }>;

/** "Set-up", or "Set-up", "Doors" and "Dinner", each named once. */
function listed(phases: readonly PhaseClaim[]): { readonly names: string; readonly many: boolean } {
  const each = [...new Set(phases.map((claim) => `"${claim.phase.name}"`))];
  const last = each.at(-1) ?? "";
  return { names: each.length < 2 ? last : `${each.slice(0, -1).join(", ")} and ${last}`, many: each.length > 1 };
}

function partsOf(phases: readonly [PhaseClaim, ...PhaseClaim[]]): string {
  return `${listed(phases).names} of "${phases[0].phase.eventName}"`;
}

/**
 * What the option ladder, the double booking and the turnaround say nothing
 * of: one room wanted twice at one time by
 *   - a booking and the venue's own closure of the room;
 *   - an event's phases and a closure, another client's booking, or another
 *     event's phases.
 *
 * Each is one line for the two of them, whatever number of phases it names,
 * and nothing is said twice: two events whose bookings cross, or of which one's
 * phases cross the other's booking, are not also told of their phases that day.
 * Two events of which neither is confirmed may want one room, as two options
 * may, so their phases are left alone; so is an event against itself.
 *
 * The lines go under a type every open page knows ("hold_overlap"): a page
 * opened before today refuses a whole calendar with a type it has never read.
 */
function sharedRoomConflicts(input: DetectCalendarConflictsInput): CalendarConflict[] {
  const rooms = new Map<string, RoomClaim[]>();
  const claim = (spaceId: string, one: RoomClaim): void => {
    const there = rooms.get(spaceId);
    if (there === undefined) rooms.set(spaceId, [one]);
    else there.push(one);
  };
  for (const booking of input.bookings) {
    const { kind } = booking;
    if (!isLive(booking) || (kind !== "ink" && kind !== "hold" && kind !== "internal_block")) continue;
    claim(booking.spaceId, {
      id: booking.id, eventId: booking.eventId, startMs: booking.startsAt.getTime(), endMs: booking.endsAt.getTime(), booking: { ...booking, kind }, phase: null,
    });
  }
  for (const phase of input.phases) {
    claim(phase.spaceId, { id: phase.id, eventId: phase.eventId, startMs: phase.startsAt.getTime(), endMs: phase.endsAt.getTime(), booking: null, phase });
  }

  const conflicts: CalendarConflict[] = [];
  for (const [spaceId, claims] of rooms) {
    const say = (one: RoomClaim, other: RoomClaim, explanation: string): void => {
      const [first, second] = chronological(one, other) <= 0 ? [one, other] : [other, one];
      conflicts.push({
        id: `hold_overlap:${first.id}:${second.id}`, type: "hold_overlap", severity: "warning", spaceId, entryIds: [first.id, second.id], explanation,
      });
    };
    const day = (one: RoomClaim, other: RoomClaim): string => rotaLocalDate(Math.max(one.startMs, other.startMs), input.timeZone);
    /** The two events of a line, whichever is named first. */
    const pair = (a: string, b: string, on: string): string => `${a < b ? `${a}|${b}` : `${b}|${a}`}|${on}`;

    // Bookings an event's own booking crosses: its phases add nothing to that.
    const crossedByBookingOf = new Set<string>();
    const spokenOf = new Set<string>();
    const onBookings = new Map<string, { readonly booking: BookingClaim; readonly phases: [PhaseClaim, ...PhaseClaim[]] }>();
    const onPhases = new Map<string, { readonly ones: [PhaseClaim, ...PhaseClaim[]]; readonly others: [PhaseClaim, ...PhaseClaim[]] }>();

    const byStart = [...claims].sort(chronological);
    for (const [index, a] of byStart.entries()) {
      for (const b of byStart.slice(index + 1)) {
        // In order of their start, the first to begin after this one ends is
        // followed only by later ones.
        if (b.startMs >= a.endMs) break;
        if (a.eventId !== null && a.eventId === b.eventId) continue;
        if (a.phase === null && b.phase === null) {
          crossedByBookingOf.add(`${a.id}|${b.eventId ?? ""}`).add(`${b.id}|${a.eventId ?? ""}`);
          if (a.eventId !== null && b.eventId !== null) spokenOf.add(pair(a.eventId, b.eventId, day(a, b)));
          const [closure, booking] = a.booking.kind === "internal_block" ? [a, b] : [b, a];
          if (closure.booking.kind !== "internal_block" || booking.booking.kind === "internal_block") continue;
          const standing = booking.booking.kind === "ink" ? "is confirmed" : `(${rankLabel(booking.booking)}) is provisional`;
          say(closure, booking, `"${booking.booking.title}" ${standing} for a time when the venue has closed this room ("${closure.booking.title}"). Move the booking, or end the closure.`);
        } else if (a.phase !== null && b.phase !== null) {
          if (a.phase.eventBooking !== "ink" && b.phase.eventBooking !== "ink") continue;
          const key = pair(a.phase.eventId, b.phase.eventId, day(a, b));
          const found = onPhases.get(key);
          if (found === undefined) onPhases.set(key, { ones: [a], others: [b] });
          else {
            const [one, other] = found.ones[0].eventId === a.eventId ? [a, b] : [b, a];
            if (!found.ones.includes(one)) found.ones.push(one);
            if (!found.others.includes(other)) found.others.push(other);
          }
        } else {
          const [booking, phase] = a.phase === null ? [a, b] : [b, a];
          if (booking.phase !== null || phase.phase === null) continue;
          // An option under an event that is only an option itself.
          if (booking.booking.kind === "hold" && phase.phase.eventBooking !== "ink") continue;
          const key = `${booking.id}|${phase.phase.eventId}`;
          const found = onBookings.get(key);
          if (found === undefined) onBookings.set(key, { booking, phases: [phase] });
          else found.phases.push(phase);
          if (booking.eventId !== null) spokenOf.add(pair(booking.eventId, phase.phase.eventId, day(a, b)));
        }
      }
    }

    for (const [key, { booking, phases }] of onBookings) {
      if (crossedByBookingOf.has(key)) continue;
      const { title, kind } = booking.booking;
      const fall = listed(phases).many ? "fall" : "falls";
      say(booking, phases[0], kind === "internal_block"
        ? `${partsOf(phases)} ${fall} when the venue has closed this room ("${title}").`
        : kind === "ink"
          ? `${partsOf(phases)} ${fall} while "${title}" has this room. Move one of them, or check that the two can share it.`
          : `"${title}" (${rankLabel(booking.booking)}) is provisional for a time when this room is needed for ${partsOf(phases)}.`);
    }
    for (const [key, { ones, others }] of onPhases) {
      if (spokenOf.has(key)) continue;
      say(ones[0], others[0], `${partsOf(ones)} and ${partsOf(others)} need this room at the same time. Move one of them, or check that the two can share it.`);
    }
  }
  return conflicts;
}

/** The report, which gaps its turnaround check counted as not covered, and
 *  which pieces stand either side of each turnaround it found short, for a
 *  caller that needs to know whose gaps those are. */
export function detectCalendarConflictsInDetail(input: DetectCalendarConflictsInput): {
  readonly report: ConflictReport;
  readonly uncoveredGaps: readonly UncoveredTurnaroundGap[];
  readonly shortTurnarounds: readonly ShortTurnaround[];
} {
  const conflicts: CalendarConflict[] = [];
  const uncoveredGaps: UncoveredTurnaroundGap[] = [];
  const shortTurnarounds: ShortTurnaround[] = [];

  const liveBookings = input.bookings.filter(isLive);
  const inks = liveBookings.filter((row) => row.kind === "ink");
  const holds = liveBookings.filter((row) => row.kind === "hold");
  const viewings = liveBookings.filter((row) => row.kind === "viewing");
  const blocks = liveBookings.filter((row) => row.kind === "internal_block");

  const spaceIds = [
    ...new Set([
      ...liveBookings.map((row) => row.spaceId),
      ...input.phases.map((row) => row.spaceId),
    ]),
  ].sort();

  let turnaroundPairCount = 0;
  let turnaroundUncoveredCount = 0;

  for (const spaceId of spaceIds) {
    const spaceInks = inks
      .filter((row) => row.spaceId === spaceId)
      .map((row) => ({ ...row, startMs: row.startsAt.getTime(), endMs: row.endsAt.getTime() }))
      .sort(chronological);
    const spaceHolds = holds
      .filter((row) => row.spaceId === spaceId)
      .map((row) => ({ ...row, startMs: row.startsAt.getTime(), endMs: row.endsAt.getTime() }))
      .sort(chronological);

    // --- ink double-book (blocking) ----------------------------------------
    for (let i = 0; i < spaceInks.length; i += 1) {
      for (let j = i + 1; j < spaceInks.length; j += 1) {
        const a = spaceInks[i];
        const b = spaceInks[j];
        if (a === undefined || b === undefined) continue;
        if (!overlaps(a.startMs, a.endMs, b.startMs, b.endMs)) continue;
        conflicts.push({
          id: `ink_double_book:${a.id}:${b.id}`,
          type: "ink_double_book",
          severity: "blocking",
          spaceId,
          entryIds: [a.id, b.id],
          explanation: `Two confirmed bookings overlap in this room: "${a.title}" and "${b.title}". The database normally prevents this — treat it as data needing human review.`,
        });
      }
    }

    // --- hold overlap (advisory ladder) -------------------------------------
    for (let i = 0; i < spaceHolds.length; i += 1) {
      for (let j = i + 1; j < spaceHolds.length; j += 1) {
        const a = spaceHolds[i];
        const b = spaceHolds[j];
        if (a === undefined || b === undefined) continue;
        if (!overlaps(a.startMs, a.endMs, b.startMs, b.endMs)) continue;
        conflicts.push({
          id: `hold_overlap:${a.id}:${b.id}`,
          type: "hold_overlap",
          severity: "info",
          spaceId,
          entryIds: [a.id, b.id],
          explanation: `"${a.title}" (${rankLabel(a)}) and "${b.title}" (${rankLabel(b)}) are both provisional for overlapping times in this room — the earlier option decides first.`,
        });
      }
    }
    for (const hold of spaceHolds) {
      for (const ink of spaceInks) {
        if (!overlaps(hold.startMs, hold.endMs, ink.startMs, ink.endMs)) continue;
        const [first, second] = chronological(hold, ink) <= 0 ? [hold, ink] : [ink, hold];
        conflicts.push({
          id: `hold_overlap:${first.id}:${second.id}`,
          type: "hold_overlap",
          severity: "warning",
          spaceId,
          entryIds: [first.id, second.id],
          explanation: `"${hold.title}" (${rankLabel(hold)}) is provisional for a time "${ink.title}" has confirmed. It cannot be confirmed while that booking stands; release it or offer another date.`,
        });
      }
    }

    // --- insufficient turnaround (warning) ----------------------------------
    const spacePhases = input.phases
      .filter((row) => row.spaceId === spaceId)
      .map((row) => ({ ...row, startMs: row.startsAt.getTime(), endMs: row.endsAt.getTime() }));
    const occupancies = roomOccupancies(spaceInks, spacePhases, input.timeZone);

    // Each occupancy is measured from the last of the room's other occupants
    // to leave before it began (measuredChangeovers states the rule), which
    // need not be its neighbour (T-695 review Z2, Z7). One still in the room
    // when it begins overlaps it and is no changeover. Two confirmed bookings
    // that overlap are reported as a double booking above; a phase that
    // overlaps another client's booking or phase is the Diary's to report
    // (sharedRoomConflicts).
    const eventOfKey = input.eventOfKey;
    const eventOf = (eventId: string): string => eventOfKey?.get(eventId) ?? eventId;
    for (const { before: current, after: next } of measuredChangeovers(occupancies, eventOf)) {
      const gapMs = next.startMs - current.endMs;
      turnaroundPairCount += 1;
      const applicable = resolveTurnaroundRule(input.turnaroundRules, spaceId, next.eventType);
      if (applicable === null) {
        turnaroundUncoveredCount += 1;
        uncoveredGaps.push({ spaceId, before: current.members, after: next.members });
        continue;
      }
      const gapMinutes = Math.round(gapMs / MS_PER_MINUTE);
      if (gapMinutes >= applicable.minutes) continue;
      const conflictId = `insufficient_turnaround:${current.id}:${next.id}`;
      shortTurnarounds.push({ conflictId, before: current.members, after: next.members });
      conflicts.push({
        id: conflictId,
        type: "insufficient_turnaround",
        severity: "warning",
        spaceId,
        entryIds: [current.id, next.id],
        explanation: `Only ${String(gapMinutes)} minutes between "${current.title}" and "${next.title}" in this space — the applicable turnaround guideline is ${String(applicable.minutes)} minutes (${applicable.name}). Planning support only; the team judges what is workable.`,
      });
    }

    // --- viewing overlap (migration 0100) ------------------------------------
    // A show-round needs the room to be seen: one during an occupancy (a
    // confirmed booking or an event's timed phases in this room, set-up and
    // clearing included, as the occupancies merge them; the turnaround
    // check's entries, so a phase id where an event has no booking here) or a
    // venue closure is a warning; two at once in one room is worth knowing.
    const spaceViewings = viewings
      .filter((row) => row.spaceId === spaceId)
      .map((row) => ({ ...row, startMs: row.startsAt.getTime(), endMs: row.endsAt.getTime() }))
      .sort(chronological);
    const spaceBlocks = blocks
      .filter((row) => row.spaceId === spaceId)
      .map((row) => ({ ...row, startMs: row.startsAt.getTime(), endMs: row.endsAt.getTime() }));
    const pairId = (a: { readonly id: string; readonly startMs: number }, b: { readonly id: string; readonly startMs: number }): [string, string] =>
      chronological(a, b) <= 0 ? [a.id, b.id] : [b.id, a.id];
    for (const viewing of spaceViewings) {
      for (const occupied of occupancies) {
        if (!overlaps(viewing.startMs, viewing.endMs, occupied.startMs, occupied.endMs)) continue;
        const entryIds = pairId(viewing, occupied);
        conflicts.push({
          id: `viewing_overlap:${entryIds[0]}:${entryIds[1]}`,
          type: "viewing_overlap",
          severity: "warning",
          spaceId,
          entryIds,
          explanation: `The viewing "${viewing.title}" overlaps "${occupied.title}", which has this room at that time, set-up and clearing included. Move the viewing, or let the guest know the room will be in use.`,
        });
      }
      for (const block of spaceBlocks) {
        if (!overlaps(viewing.startMs, viewing.endMs, block.startMs, block.endMs)) continue;
        const entryIds = pairId(viewing, block);
        conflicts.push({
          id: `viewing_overlap:${entryIds[0]}:${entryIds[1]}`,
          type: "viewing_overlap",
          severity: "warning",
          spaceId,
          entryIds,
          explanation: `The viewing "${viewing.title}" falls during "${block.title}", when the venue has closed this room.`,
        });
      }
    }
    for (let i = 0; i < spaceViewings.length; i += 1) {
      for (let j = i + 1; j < spaceViewings.length; j += 1) {
        const a = spaceViewings[i];
        const b = spaceViewings[j];
        if (a === undefined || b === undefined) continue;
        if (!overlaps(a.startMs, a.endMs, b.startMs, b.endMs)) continue;
        conflicts.push({
          id: `viewing_overlap:${a.id}:${b.id}`,
          type: "viewing_overlap",
          severity: "info",
          spaceId,
          entryIds: [a.id, b.id],
          explanation: `Two viewings are booked in this room at overlapping times: "${a.title}" and "${b.title}".`,
        });
      }
    }
  }

  conflicts.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  const turnaroundStatus: "checked" | "partial" | "not_checked" =
    turnaroundPairCount === 0 || turnaroundUncoveredCount === 0
      ? "checked"
      : turnaroundUncoveredCount < turnaroundPairCount
        ? "partial"
        : "not_checked";

  const turnaroundDetail =
    turnaroundPairCount === 0
      ? "No consecutive occupancy pairs in range needed a turnaround check."
      : turnaroundUncoveredCount === 0
        ? `All ${String(turnaroundPairCount)} consecutive occupancy pairs have an applicable turnaround rule.`
        : turnaroundUncoveredCount < turnaroundPairCount
          ? `${String(turnaroundUncoveredCount)} of ${String(turnaroundPairCount)} consecutive occupancy pairs have no applicable turnaround rule — those gaps are not checked.`
          : `No active turnaround rule covers these spaces yet — ${String(turnaroundPairCount)} occupancy gaps are not checked.`;

  const report: ConflictReport = {
    conflicts,
    checks: {
      inkDoubleBook: { status: "checked" },
      holdOverlap: { status: "checked" },
      turnaround: {
        status: turnaroundStatus,
        uncoveredPairCount: turnaroundUncoveredCount,
        detail: turnaroundDetail,
      },
    },
  };
  return { report, uncoveredGaps, shortTurnarounds };
}

export type { ConflictReport, CalendarConflict, ConflictSeverity };
