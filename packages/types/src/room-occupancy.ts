import { rotaLocalDate } from "./staff-rota-checks.js";

// ---------------------------------------------------------------------------
// Who holds a room, and when, and how long lies between two of them: the one
// rule the server's conflict engine and the Diary's timeline both measure by.
// A page that worked it out again could say "Enough time" beside a report that
// finds the changeover short.
//
// Pure: no clock, no zone of its own. All arithmetic runs on instants. The one
// calendar question, which of an event's pieces are one stay in a room, asks
// the venue's own day in the zone passed in.
// ---------------------------------------------------------------------------

/** Somebody's time in a room. */
export interface RoomSpan {
  readonly id: string;
  /** Its event; null for a booking without one, which is its own owner. */
  readonly eventId: string | null;
  readonly startMs: number;
  readonly endMs: number;
}

export interface RoomBookingSpan extends RoomSpan {
  readonly title: string;
  readonly eventType: string | null;
}

export interface RoomPhaseSpan extends RoomSpan {
  readonly eventId: string;
  readonly eventName: string;
  readonly eventType: string | null;
}

/** One claim on a space's time: an event's confirmed bookings and phases on
 *  one venue day, or running into one another, or one booking without an
 *  event. */
export interface RoomOccupancy extends RoomSpan {
  readonly title: string;
  readonly eventType: string | null;
  /** The booking and phase ids merged into it, in the order they come into
   *  the room (by start, then id). */
  readonly members: readonly string[];
}

/** A booking or phase that makes up an occupancy. */
interface OccupancyPiece {
  readonly id: string;
  readonly title: string;
  readonly eventType: string | null;
  readonly startMs: number;
  readonly endMs: number;
  /** A confirmed booking names its occupancy; a phase only where none does. */
  readonly booking: boolean;
}

function chronological(
  a: { readonly startMs: number; readonly id: string },
  b: { readonly startMs: number; readonly id: string },
): number {
  if (a.startMs !== b.startMs) return a.startMs - b.startMs;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** One occupancy from its pieces: named by its last confirmed booking (or,
 *  with none, its first phase), typed by its first booking with a type, then
 *  its first phase with one. */
function occupancyOf(eventId: string | null, pieces: readonly OccupancyPiece[]): RoomOccupancy | null {
  const bookingPieces = pieces.filter((piece) => piece.booking);
  const phasePieces = pieces.filter((piece) => !piece.booking);
  const named = bookingPieces[bookingPieces.length - 1] ?? phasePieces[0];
  if (named === undefined) return null;
  const typed = [...bookingPieces, ...phasePieces].find((piece) => piece.eventType !== null);
  return {
    id: named.id,
    title: named.title,
    eventType: typed?.eventType ?? null,
    eventId,
    startMs: Math.min(...pieces.map((piece) => piece.startMs)),
    endMs: Math.max(...pieces.map((piece) => piece.endMs)),
    members: pieces.map((piece) => piece.id),
  };
}

/**
 * Each event's confirmed bookings and phases in one space, as the room is
 * held: pieces that overlap or touch, or fall on the same venue day, are one
 * occupancy, so a set-up phase on the morning of an evening booking is that
 * booking's. An event's pieces on another day are another occupancy, so a
 * two-day event never swallows what sits between its days. Pieces that do
 * not touch join only while no other booking or phase is in the room between
 * them, so neither an evening past midnight nor a morning set-up swallows
 * another client's booking. Bookings without an event stand alone (T-695).
 *
 * `inTheRoom` says who counts as another in the room, for a caller that groups
 * more than the confirmed (the timeline places a provisional booking's phases,
 * and two options on one evening are not in each other's way). Absent, it is
 * the bookings and phases themselves.
 */
export function roomOccupancies(
  bookings: readonly RoomBookingSpan[],
  phases: readonly RoomPhaseSpan[],
  timeZone: string,
  inTheRoom?: readonly RoomSpan[],
): RoomOccupancy[] {
  const occupancies: RoomOccupancy[] = [];
  const byEvent = new Map<string, OccupancyPiece[]>();
  const add = (eventId: string, piece: OccupancyPiece): void => {
    const pieces = byEvent.get(eventId);
    if (pieces === undefined) byEvent.set(eventId, [piece]);
    else pieces.push(piece);
  };
  for (const booking of bookings) {
    const piece: OccupancyPiece = {
      id: booking.id, title: booking.title, eventType: booking.eventType, startMs: booking.startMs, endMs: booking.endMs, booking: true,
    };
    if (booking.eventId === null) {
      const alone = occupancyOf(null, [piece]);
      if (alone !== null) occupancies.push(alone);
    } else {
      add(booking.eventId, piece);
    }
  }
  for (const row of phases) {
    add(row.eventId, {
      id: row.id, title: row.eventName, eventType: row.eventType,
      startMs: row.startMs, endMs: row.endMs, booking: false,
    });
  }
  // The venue's calendar day of an instant; a span's day is that of its last
  // occupied instant, as spans are half-open.
  const venueDay = (ms: number): string => rotaLocalDate(ms, timeZone);
  // Whose each piece in the room is, and when: an event's two pieces are one
  // occupancy only while nobody else's is in the room for any of the gap
  // between them, or the event would swallow that booking whatever the day.
  // A piece that began before the gap and runs on into it counts as much as
  // one that starts there.
  const spans = (inTheRoom ?? [...bookings, ...phases]).map((span) => ({ owner: ownerOf(span), startMs: span.startMs, endMs: span.endMs }));
  const someoneElseBetween = (eventId: string, fromMs: number, toMs: number): boolean =>
    spans.some((span) => span.owner !== `event:${eventId}` && span.startMs < toMs && span.endMs > fromMs);
  for (const [eventId, pieces] of byEvent) {
    let run: OccupancyPiece[] = [];
    let runEndMs = Number.NEGATIVE_INFINITY;
    for (const piece of [...pieces].sort(chronological)) {
      const joins = run.length > 0
        && (piece.startMs <= runEndMs
          || (venueDay(piece.startMs) === venueDay(runEndMs - 1) && !someoneElseBetween(eventId, runEndMs, piece.startMs)));
      if (!joins && run.length > 0) {
        const held = occupancyOf(eventId, run);
        if (held !== null) occupancies.push(held);
        run = [];
      }
      runEndMs = run.length === 0 ? piece.endMs : Math.max(runEndMs, piece.endMs);
      run.push(piece);
    }
    const held = occupancyOf(eventId, run);
    if (held !== null) occupancies.push(held);
  }
  return occupancies;
}

/** One changeover the turnaround check measures: `after` from `before`. */
export interface MeasuredChangeover<T extends RoomSpan> {
  readonly before: T;
  readonly after: T;
}

/** Whose an occupancy is: its event's, or a booking's own without one. */
function ownerOf(span: RoomSpan): string {
  return span.eventId === null ? `booking:${span.id}` : `event:${span.eventId}`;
}

/** Whether `a` comes ahead of `b` to name a changeover: it left later, or,
 *  leaving together, began later, or, beginning together too, has the
 *  greater id. */
function namesBefore(a: RoomSpan, b: RoomSpan): boolean {
  if (a.endMs !== b.endMs) return a.endMs > b.endMs;
  if (a.startMs !== b.startMs) return a.startMs > b.startMs;
  return a.id > b.id;
}

/**
 * The changeovers the turnaround check measures in one room (T-695). The
 * rule: each occupancy is measured from the latest end among
 * other owners' occupancies that had left by its start (ended at or before
 * it), unless an occupancy of its own event began at or after that end, and
 * before it did, as the event's set has then stayed in the room since.
 * Whoever is still in the room when it begins overlaps it and is passed over,
 * so a booking inside another event's long phase is measured from whoever
 * left before it. Of several that left at that latest instant, the one that
 * began last names the changeover, and of those that also began together the
 * greatest id, so the same occupancies in any order give the same changeovers.
 *
 * `eventOf` says which event an occupancy's eventId is, for a caller that
 * keeps one event's pieces apart under keys of its own. Each key is still an owner of its own to measure from, while the
 * event's set is in the room through a piece under any of its keys that began
 * before it did: one that came in at or after that end, or one still in the
 * room as it begins, which one event's occupancies under one key never are.
 * One that began with it came in with it, and does not count.
 *
 * Cost: two sorts and one pass, O(n log n) for n occupancies. Of those that
 * have left, keeping the one that names first and the first of another owner
 * than its is enough: whoever comes next, one of the two is the latest of the
 * others. Of an event's occupancies that began before it, the latest start
 * and the latest end tell whether its set is in the room; each is kept apart
 * for those that began at the latest start so far, as pieces of one event
 * under different keys may begin together.
 */
export function measuredChangeovers<T extends RoomSpan>(
  occupancies: readonly T[],
  eventOf: (eventId: string) => string = (eventId) => eventId,
): MeasuredChangeover<T>[] {
  const byStart = [...occupancies].sort(chronological);
  const byEnd = [...occupancies].sort((a, b) => a.endMs - b.endMs);
  const changeovers: MeasuredChangeover<T>[] = [];
  let first: T | undefined;
  let firstOfAnotherOwner: T | undefined;
  let leftCount = 0;
  /** Per event, of its occupancies so far: the latest start, the latest end
   *  of those that began then, and the latest start and end of the rest. */
  interface EventSoFar {
    readonly latestStartMs: number;
    readonly endOfLatestMs: number;
    readonly earlierStartMs: number | undefined;
    readonly endOfEarlierMs: number;
  }
  const eventsSoFar = new Map<string, EventSoFar>();
  for (const next of byStart) {
    let left = byEnd[leftCount];
    while (left !== undefined && left.endMs <= next.startMs) {
      if (first === undefined || namesBefore(left, first)) {
        if (first !== undefined && ownerOf(first) !== ownerOf(left)) firstOfAnotherOwner = first;
        first = left;
      } else if (ownerOf(left) !== ownerOf(first)
        && (firstOfAnotherOwner === undefined || namesBefore(left, firstOfAnotherOwner))) {
        firstOfAnotherOwner = left;
      }
      leftCount += 1;
      left = byEnd[leftCount];
    }
    const before = first !== undefined && ownerOf(first) !== ownerOf(next) ? first : firstOfAnotherOwner;
    const event = next.eventId === null ? undefined : eventOf(next.eventId);
    const own = event === undefined ? undefined : eventsSoFar.get(event);
    // Its own event's occupancies that began before it: not those that began with it.
    const beganBefore = own !== undefined && own.latestStartMs < next.startMs;
    const ownLastStartMs = own === undefined ? undefined : beganBefore ? own.latestStartMs : own.earlierStartMs;
    const ownLastEndMs = own === undefined ? Number.NEGATIVE_INFINITY
      : beganBefore ? Math.max(own.endOfLatestMs, own.endOfEarlierMs) : own.endOfEarlierMs;
    if (event !== undefined) {
      eventsSoFar.set(event, own === undefined
        ? { latestStartMs: next.startMs, endOfLatestMs: next.endMs, earlierStartMs: undefined, endOfEarlierMs: Number.NEGATIVE_INFINITY }
        : beganBefore
          ? { latestStartMs: next.startMs, endOfLatestMs: next.endMs, earlierStartMs: own.latestStartMs, endOfEarlierMs: Math.max(own.endOfLatestMs, own.endOfEarlierMs) }
          : { ...own, endOfLatestMs: Math.max(own.endOfLatestMs, next.endMs) });
    }
    if (before === undefined) continue;
    if (ownLastStartMs !== undefined && ownLastStartMs >= before.endMs) continue;
    if (ownLastEndMs >= next.startMs) continue;
    changeovers.push({ before, after: next });
  }
  return changeovers;
}
