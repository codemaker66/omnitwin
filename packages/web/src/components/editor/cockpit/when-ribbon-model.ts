import {
  addRotaDays,
  bookingHoldsPhase,
  rotaInstant,
  rotaLocalDate,
  type BookingKind,
  type BookingSpan,
  type CalendarBookingEntry,
  type CalendarPhaseEntry,
  type CalendarResponse,
  type RoomDaySpan,
} from "@omnitwin/types";
import { boardRange, formatInlineDay, formatWallTime, snapMs, type BoardRange } from "../../../pages/diary/lib/board-time.js";
import { RIBBON_COPY } from "./when-ribbon-copy.js";
import {
  resolveTurnaroundGuideline,
  type TurnaroundGuideline,
} from "../../../lib/turnaround-guidelines.js";

// The resolver moved to lib/turnaround-guidelines.ts when the Command
// Centre became its second consumer; re-exported so the model's tests (and
// any earlier importer) keep their pin.
export { resolveTurnaroundGuideline, type TurnaroundGuideline };

// ---------------------------------------------------------------------------
// The When ribbon's pure model (Day Board S2) — everything the ribbon
// believes, decided deterministically from one GET /calendar response.
// The DOM shell converts pixels to milliseconds and renders; nothing here
// touches the DOM, so every boundary is unit-testable.
//
// Doctrine (mirrors the Diary board and the server conflict engine):
//  - Ink-vs-ink is DB truth → HARD clamp; the ingot bounces.
//  - Turnaround is guidance → a soft flag and copy, never a clamp.
//  - A pencil under an ink is a warning, never a block.
//  - Buffers exist only where the server engine would measure them: around
//    INK occupancies (booking ∪ its event's room phases), sized by the rule
//    for the INCOMING side's eventType (most-specific wins, ties toward the
//    largest minutes — resolveTurnaroundGuideline mirrors the engine's
//    resolveTurnaroundRule exactly and is pinned by tests).
//
// Phases carry absolute times owned by the event. When a booking moves, the
// API may carry the event's timed phases in its room along (a whole move or a
// change of room does; whether pulling an edge does is the API's rule). The
// ribbon assumes neither: the shell reads the phases again whenever the
// booking's start, end or room changes, and nothing here shifts a phase by
// the bar's change. Ghost occupancies include phases; the dragged
// ingot is the booking span itself.
// ---------------------------------------------------------------------------

const MINUTE_MS = 60_000;

export const RIBBON_SNAP_MINUTES = 15;
export const RIBBON_FINE_SNAP_MINUTES = 1;
export const MIN_INGOT_DURATION_MS = 15 * MINUTE_MS;

export interface RibbonSlot {
  readonly id: string;
  readonly title: string;
  readonly kind: CalendarBookingEntry["kind"];
  readonly eventType: string | null;
  readonly startMs: number;
  readonly endMs: number;
  /** Occupancy edges: booking span stretched over its event's phases here. */
  readonly occStartMs: number;
  readonly occEndMs: number;
}

export type GhostExclusion = "hard" | "warning" | "none";

export interface RibbonGhost extends RibbonSlot {
  readonly exclusion: GhostExclusion;
}

export interface RibbonBuffer {
  readonly ghostId: string;
  readonly side: "before" | "after";
  readonly startMs: number;
  readonly endMs: number;
  readonly minutes: number;
  readonly ruleName: string;
}

export interface RibbonDay {
  readonly range: BoardRange;
  readonly spaceId: string;
  readonly self: RibbonSlot;
  /** The event's other live bookings, in every room: a phase one of them
   *  holds is that booking's, never written from this one. */
  readonly otherBookings: readonly BookingSpan[];
  /** The room's other live bookings in the whole read, in order of start, not
   *  only those on the bar's own day: an evening that runs past midnight is
   *  judged by the next morning's, and a bar pulled back over midnight by the
   *  evening before's. The shell draws those that stand on its strip. */
  readonly ghosts: readonly RibbonGhost[];
  readonly buffers: readonly RibbonBuffer[];
  /** False when the server did not send turnaround rules (older API) — the
   *  ribbon then draws no buffers rather than guessing. */
  readonly guidelinesAvailable: boolean;
  /** The hours after the bar's own that could not be read (the client's next
   *  venue day), or null when all that was asked for was. */
  readonly unread: RibbonUnread | null;
}

/** Hours of the room the ribbon could not read: nothing in them is shown or
 *  judged as free. */
export interface RibbonUnread {
  /** A window that ends after this may meet a booking in those hours, or the
   *  turnaround before one. */
  readonly afterMs: number;
  /** The sentence that says so. */
  readonly text: string;
}

function isBookingEntry(entry: CalendarResponse["entries"][number]): entry is CalendarBookingEntry {
  return entry.entryType === "booking";
}

function isPhaseEntry(entry: CalendarResponse["entries"][number]): entry is CalendarPhaseEntry {
  return entry.entryType === "phase";
}

function overlapsHalfOpen(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  return aStart < bEnd && bStart < aEnd;
}

/** Booking span stretched over its event's phases IN THE SAME ROOM — the
 *  same merge the server's occupancy builder performs. */
function occupancySpan(
  bookingEntry: CalendarBookingEntry,
  phases: readonly CalendarPhaseEntry[],
): { readonly occStartMs: number; readonly occEndMs: number } {
  let occStartMs = Date.parse(bookingEntry.startsAt);
  let occEndMs = Date.parse(bookingEntry.endsAt);
  if (bookingEntry.eventId !== null) {
    for (const phase of phases) {
      if (phase.eventId !== bookingEntry.eventId) continue;
      if (phase.spaceId !== bookingEntry.spaceId) continue;
      occStartMs = Math.min(occStartMs, Date.parse(phase.startsAt));
      occEndMs = Math.max(occEndMs, Date.parse(phase.endsAt));
    }
  }
  return { occStartMs, occEndMs };
}

/** What the ribbon calls a booking (API-9): its title when it has one, else
 *  its event's name as shown everywhere (eventDisplayName: GET /calendar
 *  sends it so, and the client's side names it so from the schedule), else
 *  the side's own word for an untitled booking. Rows written before #350
 *  can carry an empty title, and GET /calendar keeps a blank one as stored,
 *  so a blank title counts as none and a title is shown without the spaces
 *  either side of it. Never blank. */
export function ribbonBookingTitle(
  title: string,
  eventName: string | null | undefined,
  untitled: string,
): string {
  const own = title.trim();
  if (own !== "") return own;
  const name = eventName?.trim() ?? "";
  return name !== "" ? name : untitled;
}

function toSlot(
  entry: CalendarBookingEntry,
  phases: readonly CalendarPhaseEntry[],
): RibbonSlot {
  return {
    id: entry.id,
    title: ribbonBookingTitle(entry.title, entry.eventName, RIBBON_COPY.untitledBooking),
    kind: entry.kind,
    eventType: entry.eventType,
    startMs: Date.parse(entry.startsAt),
    endMs: Date.parse(entry.endsAt),
    ...occupancySpan(entry, phases),
  };
}

/** One calendar response + the plan's eventId and room → the ribbon's whole
 *  world, or null when no active booking of that event stands in that room
 *  (the honest "not in the Diary yet" state, or "booked in another room" when
 *  eventBookedInOtherRoom says so). A plan is laid out in one room, and the
 *  bar is that room's booking only: an event's booking in another room, even
 *  one that starts first, is never on it, so a move made on one room's plan
 *  never lands on another room's booking. The bar keeps the booking it shows:
 *  the booking `keep` names while it is live on this event in this room, else
 *  the event's first live booking in this room. */
export function buildRibbonDay(response: CalendarResponse, eventId: string, roomId: string, keep: string | null = null): RibbonDay | null {
  const bookingsInResponse = response.entries.filter(isBookingEntry);
  const phases = response.entries.filter(isPhaseEntry);

  const live = bookingsInResponse.filter((entry) => entry.eventId === eventId && entry.status === "active");
  const here = live.filter((entry) => entry.spaceId === roomId);
  const selfEntry = here.find((entry) => entry.id === keep) ?? here[0];
  if (selfEntry === undefined) return null;

  const self = toSlot(selfEntry, phases);
  const otherBookings: BookingSpan[] = live
    .filter((entry) => entry.id !== selfEntry.id)
    .map((entry) => ({ spaceId: entry.spaceId, startMs: Date.parse(entry.startsAt), endMs: Date.parse(entry.endsAt) }));
  const range = boardRange(self.startMs, "day");
  const selfIsInk = selfEntry.kind === "ink";

  const ghosts: RibbonGhost[] = bookingsInResponse
    .filter(
      (entry) =>
        entry.id !== selfEntry.id &&
        entry.spaceId === selfEntry.spaceId &&
        entry.status === "active",
    )
    .map((entry) => {
      const slot = toSlot(entry, phases);
      const exclusion: GhostExclusion =
        entry.kind === "ink" ? (selfIsInk ? "hard" : "warning") : "none";
      return { ...slot, exclusion };
    })
    .sort((a, b) => a.occStartMs - b.occStartMs || (a.id < b.id ? -1 : 1));

  // Buffers only where the engine would measure a changeover: ink self,
  // ink ghosts. Before a ghost the incoming side is the GHOST; after it,
  // the incoming side is the (dragged) self.
  const rules = response.turnaroundRules;
  const guidelinesAvailable = rules !== undefined && rules.length > 0;
  const buffers: RibbonBuffer[] = [];
  if (selfIsInk && guidelinesAvailable) {
    for (const ghost of ghosts) {
      if (ghost.exclusion !== "hard") continue;
      const before = resolveTurnaroundGuideline(rules, selfEntry.spaceId, ghost.eventType);
      if (before !== null && before.minutes > 0) {
        buffers.push({
          ghostId: ghost.id,
          side: "before",
          startMs: ghost.occStartMs - before.minutes * MINUTE_MS,
          endMs: ghost.occStartMs,
          minutes: before.minutes,
          ruleName: before.name,
        });
      }
      const after = resolveTurnaroundGuideline(rules, selfEntry.spaceId, self.eventType);
      if (after !== null && after.minutes > 0) {
        buffers.push({
          ghostId: ghost.id,
          side: "after",
          startMs: ghost.occEndMs,
          endMs: ghost.occEndMs + after.minutes * MINUTE_MS,
          minutes: after.minutes,
          ruleName: after.name,
        });
      }
    }
  }

  return {
    range,
    spaceId: selfEntry.spaceId,
    self,
    otherBookings,
    ghosts,
    buffers,
    guidelinesAvailable,
    unread: null,
  };
}

/** Whether the event holds a live booking in a room other than the plan's:
 *  with none in the plan's own room, the ribbon then says the event is booked
 *  in another room rather than that it is not in the Diary. */
export function eventBookedInOtherRoom(response: CalendarResponse, eventId: string, roomId: string): boolean {
  return response.entries.some((entry) => isBookingEntry(entry)
    && entry.eventId === eventId && entry.status === "active" && entry.spaceId !== roomId);
}

// --- how far the strip runs ------------------------------------------------

/** Where the venue's day ends on its own clock, 04:00, as the API counts it. */
const NIGHT_END_MINUTE = 4 * 60;

/** The stretch of time the strip shows: the day the bar starts on, and on to
 *  04:00 the next morning, where the venue's day ends, when the bar passes
 *  midnight or something in the room (a booking, or the set-up before one)
 *  begins between midnight and 04:00, so a person sees it before pulling the
 *  bar into it. Never further: a bar that ends later is cut there, and judged
 *  whole. A neighbour that began the same evening does not stretch the strip
 *  by itself. On every other day it is the day, unchanged. */
export function ribbonStrip(day: RibbonDay, barEndMs: number, timeZone: string): BoardRange {
  const midnightMs = day.range.toMs;
  const nextDate = addRotaDays(rotaLocalDate(day.range.fromMs + 12 * 60 * MINUTE_MS, timeZone), 1);
  const nightEndMs = rotaInstant(nextDate, NIGHT_END_MINUTE, timeZone);
  const inSmallHours = (ms: number): boolean => ms >= midnightMs && ms < nightEndMs;
  const runsOn = barEndMs > midnightMs
    || day.ghosts.some((ghost) => inSmallHours(ghost.startMs) || inSmallHours(ghost.occStartMs));
  return runsOn ? { ...day.range, toMs: nightEndMs } : day.range;
}

/** What of the room's other bookings the strip shows: those that stand on it,
 *  and their turnaround where it does. A gap whose booking is not on the strip
 *  is not hatched (an ordinary morning after a party that ended at midnight
 *  looks as it did); a bar put in one is still told of it. */
export function ribbonDrawn(day: RibbonDay, strip: BoardRange): Pick<RibbonDay, "ghosts" | "buffers"> {
  const ghosts = day.ghosts.filter((ghost) => overlapsHalfOpen(ghost.occStartMs, ghost.occEndMs, strip.fromMs, strip.toMs));
  const drawn = new Set(ghosts.map((ghost) => ghost.id));
  return {
    ghosts,
    buffers: day.buffers.filter((buffer) => drawn.has(buffer.ghostId) && overlapsHalfOpen(buffer.startMs, buffer.endMs, strip.fromMs, strip.toMs)),
  };
}

// --- the drag reducer ------------------------------------------------------

export type RibbonDragMode = "move" | "resize-start" | "resize-end";

export interface RibbonDrag {
  readonly mode: RibbonDragMode;
  readonly originStartMs: number;
  readonly originEndMs: number;
  readonly proposedStartMs: number;
  readonly proposedEndMs: number;
  /** Signed ms the pointer pushed past a hard clamp — the rubber-band's
   *  input. Zero when nothing clamped. */
  readonly overshootMs: number;
  /** The confirmed booking a whole move stopped at, or null when it did not. */
  readonly wallTitle: string | null;
  /** The first guideline buffer the proposal sits inside, if any. */
  readonly bufferHit: RibbonBuffer | null;
  /** For a pencil self: the title of the ink it would land under. */
  readonly coveredInkTitle: string | null;
  /** The proposal runs into hours of the room that could not be read. */
  readonly intoUnread: boolean;
}

export function beginRibbonDrag(mode: RibbonDragMode, self: RibbonSlot): RibbonDrag {
  return {
    mode,
    originStartMs: self.startMs,
    originEndMs: self.endMs,
    proposedStartMs: self.startMs,
    proposedEndMs: self.endMs,
    overshootMs: 0,
    wallTitle: null,
    bufferHit: null,
    coveredInkTitle: null,
    intoUnread: false,
  };
}

interface HardSpan {
  readonly title: string;
  readonly startMs: number;
  readonly endMs: number;
}

function hardSpans(day: RibbonDay): readonly HardSpan[] {
  return day.ghosts
    .filter((ghost) => ghost.exclusion === "hard")
    .map((ghost) => ({ title: ghost.title, startMs: ghost.occStartMs, endMs: ghost.occEndMs }));
}

/** Slide a proposed span back toward its origin until it clears every hard
 *  span (touching edges are legal — half-open), and say which one it came to
 *  rest against. Every pass clears one span for good (the slide only ever goes
 *  one way), so as many passes as there are spans, and one to find it clear,
 *  always settle it; if the origin itself is somehow inside a hard span (data
 *  raced under us, or a neighbour's set-up), fall back to the origin
 *  unchanged. */
function clampMove(
  originStartMs: number,
  durationMs: number,
  proposedStartMs: number,
  blocks: readonly HardSpan[],
): { readonly startMs: number; readonly wallTitle: string | null } {
  const movingRight = proposedStartMs > originStartMs;
  let start = proposedStartMs;
  let wallTitle: string | null = null;
  for (let pass = 0; pass <= blocks.length; pass += 1) {
    const violating = blocks.find((block) =>
      overlapsHalfOpen(start, start + durationMs, block.startMs, block.endMs),
    );
    if (violating === undefined) return { startMs: start, wallTitle };
    wallTitle = violating.title;
    start = movingRight ? violating.startMs - durationMs : violating.endMs;
    // A clamp can never push past the origin — the origin position was legal.
    if (movingRight ? start < originStartMs : start > originStartMs) break;
  }
  return { startMs: originStartMs, wallTitle };
}

export function moveRibbonDrag(
  drag: RibbonDrag,
  day: RibbonDay,
  rawDeltaMs: number,
  fine: boolean,
): RibbonDrag {
  const step = fine ? RIBBON_FINE_SNAP_MINUTES : RIBBON_SNAP_MINUTES;
  const blocks = hardSpans(day);
  const duration = drag.originEndMs - drag.originStartMs;

  let proposedStartMs = drag.originStartMs;
  let proposedEndMs = drag.originEndMs;
  let overshootMs = 0;
  let wallTitle: string | null = null;

  // An edge pulled meets only what it can clear: a neighbour that already runs
  // in over the bar's other edge (its set-up or clear-down) is no wall to this
  // one, which would otherwise fall in on the edge that stays.
  if (drag.mode === "move") {
    const wanted = snapMs(drag.originStartMs + rawDeltaMs, step);
    const clamped = clampMove(drag.originStartMs, duration, wanted, blocks);
    proposedStartMs = clamped.startMs;
    proposedEndMs = proposedStartMs + duration;
    overshootMs = wanted - proposedStartMs;
    if (overshootMs !== 0) wallTitle = clamped.wallTitle;
  } else if (drag.mode === "resize-end") {
    let wanted = snapMs(drag.originEndMs + rawDeltaMs, step);
    wanted = Math.max(wanted, drag.originStartMs + MIN_INGOT_DURATION_MS);
    let end = wanted;
    for (const block of blocks) {
      if (block.startMs > drag.originStartMs && overlapsHalfOpen(drag.originStartMs, end, block.startMs, block.endMs)) {
        end = Math.max(block.startMs, drag.originStartMs + MIN_INGOT_DURATION_MS);
      }
    }
    proposedEndMs = end;
    overshootMs = wanted - end;
  } else {
    let wanted = snapMs(drag.originStartMs + rawDeltaMs, step);
    wanted = Math.min(wanted, drag.originEndMs - MIN_INGOT_DURATION_MS);
    let start = wanted;
    for (const block of blocks) {
      if (block.endMs < drag.originEndMs && overlapsHalfOpen(start, drag.originEndMs, block.startMs, block.endMs)) {
        start = Math.min(block.endMs, drag.originEndMs - MIN_INGOT_DURATION_MS);
      }
    }
    proposedStartMs = start;
    proposedEndMs = drag.originEndMs;
    overshootMs = wanted - start;
  }

  return {
    ...drag,
    proposedStartMs,
    proposedEndMs,
    overshootMs,
    wallTitle,
    ...annotateProposal(day, proposedStartMs, proposedEndMs),
  };
}
/** What a proposed span sits on: the first guideline buffer it overlaps and,
 *  for a provisional self, the confirmed booking it would land under; and
 *  whether it runs into hours that could not be read. */
function annotateProposal(
  day: RibbonDay,
  startMs: number,
  endMs: number,
): Pick<RibbonDrag, "bufferHit" | "coveredInkTitle" | "intoUnread"> {
  const bufferHit =
    day.buffers.find((buffer) => overlapsHalfOpen(startMs, endMs, buffer.startMs, buffer.endMs)) ?? null;
  const coveredInk = day.ghosts.find(
    (ghost) => ghost.exclusion === "warning" && overlapsHalfOpen(startMs, endMs, ghost.occStartMs, ghost.occEndMs),
  );
  return { bufferHit, coveredInkTitle: coveredInk?.title ?? null, intoUnread: day.unread !== null && endMs > day.unread.afterMs };
}

export type TypedRibbonDrag =
  | { readonly ok: true; readonly drag: RibbonDrag }
  | { readonly ok: false; readonly blockedBy: string };

/** A typed window as a drag (goal 19 S6): exact, never snapped, and refused
 *  outright when it lands on a hard span. Typing is explicit, so a silent
 *  clamp would lie; the pointer's rubber band is for hands, not words. */
export function typedRibbonDrag(day: RibbonDay, self: RibbonSlot, startMs: number, endMs: number): TypedRibbonDrag {
  const block = day.ghosts.find(
    (ghost) => ghost.exclusion === "hard" && overlapsHalfOpen(startMs, endMs, ghost.occStartMs, ghost.occEndMs),
  );
  if (block !== undefined) return { ok: false, blockedBy: block.title };
  return {
    ok: true,
    drag: {
      ...beginRibbonDrag("move", self),
      proposedStartMs: startMs,
      proposedEndMs: endMs,
      ...annotateProposal(day, startMs, endMs),
    },
  };
}

export type RibbonDrop =
  | { readonly effect: "noop" }
  | {
      readonly effect: "commit";
      readonly startsAt: string;
      readonly endsAt: string;
      readonly needsInkConfirm: boolean;
      readonly warning: string | null;
    };

export function dropRibbonDrag(drag: RibbonDrag, day: RibbonDay): RibbonDrop {
  if (
    drag.proposedStartMs === drag.originStartMs &&
    drag.proposedEndMs === drag.originEndMs
  ) {
    return { effect: "noop" };
  }
  const warnings: string[] = [];
  if (drag.coveredInkTitle !== null) warnings.push(RIBBON_COPY.pencilUnderInk(drag.coveredInkTitle));
  else if (drag.bufferHit !== null) warnings.push(RIBBON_COPY.bufferWarning(drag.bufferHit.minutes, drag.bufferHit.ruleName));
  if (drag.intoUnread && day.unread !== null) warnings.push(day.unread.text);
  const warning = warnings.length === 0 ? null : warnings.join(" ");
  return {
    effect: "commit",
    startsAt: new Date(drag.proposedStartMs).toISOString(),
    endsAt: new Date(drag.proposedEndMs).toISOString(),
    needsInkConfirm: day.self.kind === "ink",
    warning,
  };
}

// --- the phase handles (goal 19 S6) -----------------------------------------
//
// The booking (the Diary slot) is the hire window: it begins with setup and
// ends when clear-down finishes. Nothing but the ribbon writes a time (goal
// 19 D1): the two outer handles move the booking itself; the inner boundaries
// are written as event PHASES the ribbon owns by template key.
//
//   setup       [setupStartMs, doorsMs)   no key: a phase named "Setup" (the
//                                         table pins template_key by CHECK)
//   doors       [doorsMs, liveMs)         key "arrival": the guests' arrival,
//                                         from doors opening to going live
//   live        no phase of its own: where arrival ends and the office's
//               detailed phases begin
//   clear-down  [clearDownMs, endMs)      key "breakdown", shown as Clear-down
//
// Every event the product makes (POST /events, the booking bind) already has
// an "arrival" and a "breakdown" phase among its eight default phases, with
// no time and no room, and the API holds one phase per template key per
// event. So the ribbon reads every phase of the event, timed or not and in
// whichever room, and changes the one it finds; on an event the product made,
// the only phase it makes is the key-less Setup of a booking that has none.
// Which booking a timed phase belongs to is the shared rule bookingHoldsPhase
// (@omnitwin/types), the one the move route also decides by.
//
// Source-agnostic: the shell adapts GET /events/:id/phase-graph or the client
// schedule into RibbonPhaseInput. Nothing here reads the clock or the DOM.

/** The template keys the ribbon owns. */
export type RibbonHandleKey = "setup" | "arrival" | "breakdown";

/** One phase of the event, as the ribbon reads it. */
export interface RibbonPhaseInput {
  readonly id: string;
  readonly templateKey: string | null;
  readonly name: string;
  /** The room it is placed in; null for none, as every new event's default phases. */
  readonly spaceId: string | null;
  /** Null while the phase has no time, as every new event's default phases. */
  readonly startsAt: string | null;
  readonly endsAt: string | null;
}

/** Invariant: setupStartMs <= doorsMs <= liveMs <= clearDownMs <= endMs, and
 *  liveMs + MIN_INGOT_DURATION_MS <= clearDownMs: the live stretch is never
 *  shorter than the smallest ingot. It holds wherever the defaults decide;
 *  saved phases that overlap each other are shown as saved, and a marker
 *  whose neighbours leave it no room then does not move. setupStartMs is the
 *  booking's start, or a later start a Setup phase was saved with. */
export interface RibbonHandles {
  readonly setupStartMs: number;
  readonly doorsMs: number;
  readonly liveMs: number;
  readonly clearDownMs: number;
  readonly endMs: number;
}

export type RibbonHandle = "setup-start" | "doors" | "live" | "clear-down" | "end";

export interface RibbonHandleDefaults {
  readonly setupMinutes: number;
  readonly arrivalMinutes: number;
  readonly clearDownMinutes: number;
}

export const RIBBON_HANDLE_DEFAULTS: RibbonHandleDefaults = {
  setupMinutes: 60,
  arrivalMinutes: 30,
  clearDownMinutes: 60,
};

export interface RibbonPhaseWrite {
  readonly op: "create" | "update" | "delete";
  readonly phaseId: string | null;
  readonly templateKey: RibbonHandleKey;
  /** The name a new phase is given; a phase that is changed keeps its own. */
  readonly name: "Setup" | "Arrival" | "Clear-down";
  readonly startsAt: string;
  readonly durationMinutes: number;
}

interface MsSpan {
  readonly startMs: number;
  readonly endMs: number;
}

/** The order the handles sit in, and the order writes come out in. */
const RIBBON_HANDLE_KEYS: readonly RibbonHandleKey[] = ["setup", "arrival", "breakdown"];

const RIBBON_HANDLE_PHASE_LABELS: Readonly<Record<RibbonHandleKey, RibbonPhaseWrite["name"]>> = {
  setup: "Setup",
  arrival: "Arrival",
  breakdown: "Clear-down",
};

/** Names a key-less stored phase may carry and still be the ribbon's own
 *  (compared trimmed, case-insensitively). A phase update cannot set the
 *  template key, so a phase found this way stays found this way. */
const RIBBON_HANDLE_PHASE_NAMES: Readonly<Record<RibbonHandleKey, readonly string[]>> = {
  setup: ["setup"],
  arrival: ["arrival"],
  breakdown: ["breakdown", "clear-down"],
};

/** How the event's phase for one of the ribbon's keys stands on this booking:
 *  - "missing": the event has none the ribbon may take, so a move makes one;
 *  - "untimed": one with no time yet (the default phases), which a move times;
 *  - "shown": held by this booking (bookingHoldsPhase: in its room or in none,
 *    sharing time with it; a booking made shorter can leave a saved phase
 *    sticking out): the markers show its edges that lie inside the booking,
 *    and a move of its own marker writes it to the span the markers then show;
 *  - "left": a keyed phase (one per event, so it can never be made again)
 *    that no live booking of the event holds: timed in this room or in none,
 *    left behind when its booking was cut short or moved away; or in a room
 *    where the event has no live booking left. The markers stand on the
 *    defaults, and a move of its own marker writes it, into this room;
 *  - "kept": a keyed phase in another room where the event has a live
 *    booking, or a key-less one in another room; or unreadable; or timed where this
 *    booking does not hold it and it is key-less (a Setup is a room's own) or
 *    another live booking of the event holds it. Never written from here: the
 *    person cannot have meant to change a time the markers do not show. */
type OwnedState = "missing" | "untimed" | "shown" | "left" | "kept";

interface OwnedPhase {
  readonly phase: RibbonPhaseInput | null;
  readonly state: OwnedState;
  /** The span the markers show, when the state is "shown". */
  readonly span: MsSpan | null;
}

const MISSING_PHASE: OwnedPhase = { phase: null, state: "missing", span: null };

/** A phase's span in ms, or null when it has no time or its times cannot be read. */
function storedSpan(phase: RibbonPhaseInput): MsSpan | null {
  if (phase.startsAt === null || phase.endsAt === null) return null;
  const startMs = Date.parse(phase.startsAt);
  const endMs = Date.parse(phase.endsAt);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) return null;
  return { startMs, endMs };
}

function elsewhere(phase: RibbonPhaseInput, booking: BookingSpan): boolean {
  return phase.spaceId !== null && phase.spaceId !== booking.spaceId;
}

function standing(phase: RibbonPhaseInput, booking: BookingSpan, others: readonly BookingSpan[], keyed: boolean): OwnedPhase {
  // A phase in another room is that room's while the event has a live booking
  // there, at whatever hours, and a key-less Setup always is. A keyed phase in
  // a room the event no longer holds (an option given up) was left there: its
  // own marker writes it, into this booking's room.
  if (elsewhere(phase, booking) && (!keyed || others.some((other) => other.spaceId === phase.spaceId))) {
    return { phase, state: "kept", span: null };
  }
  if (phase.startsAt === null) return { phase, state: "untimed", span: null };
  const span = storedSpan(phase);
  if (span === null) return { phase, state: "kept", span: null };
  const placed = { spaceId: phase.spaceId, startMs: span.startMs, endMs: span.endMs };
  if (bookingHoldsPhase(booking, placed)) return { phase, state: "shown", span };
  if (keyed && !others.some((other) => bookingHoldsPhase(other, placed))) return { phase, state: "left", span: null };
  return { phase, state: "kept", span: null };
}

/** The event's phase for a key: the one carrying the key, in whichever room
 *  (the API holds one phase per template key per event, so the ribbon never
 *  asks for a second); else a key-less phase of this room, or of none, named
 *  for the key, the shown one first. A key-less phase in another room is that
 *  room's own, and a phase carrying another key is the office's: neither is
 *  ever claimed. `others` are the event's other live bookings. */
function ownedPhase(
  phases: readonly RibbonPhaseInput[],
  key: RibbonHandleKey,
  booking: BookingSpan,
  others: readonly BookingSpan[],
): OwnedPhase {
  const keyed = phases.find((phase) => phase.templateKey === key);
  if (keyed !== undefined) return standing(keyed, booking, others, true);
  const names = RIBBON_HANDLE_PHASE_NAMES[key];
  const named = phases
    .filter((phase) => phase.templateKey === null && !elsewhere(phase, booking) && names.includes(phase.name.trim().toLowerCase()))
    .map((phase) => standing(phase, booking, others, false));
  return named.find((owned) => owned.state === "shown")
    ?? named.find((owned) => owned.state === "untimed")
    ?? named[0]
    ?? MISSING_PHASE;
}

function clampNumber(value: number, lo: number, hi: number): number {
  return Math.min(Math.max(value, lo), hi);
}

interface DefaultLengths {
  readonly setup: number;
  readonly arrival: number;
  readonly clearDown: number;
}

/** Lengths for the default segments of one stretch between saved markers.
 *  When the stretch is too short for them all, shrink setup first, then
 *  clear-down, then arrival, down to no length; the live stretch keeps the
 *  smallest ingot (or the whole stretch when even that is shorter, which the
 *  Diary never produces). A segment the stretch does not hold is wanted at 0. */
function fitDefaults(available: number, wanted: DefaultLengths): DefaultLengths {
  const room = Math.max(0, available);
  const liveMinimum = Math.min(MIN_INGOT_DURATION_MS, room);
  let setup = clampNumber(wanted.setup, 0, room);
  let arrival = clampNumber(wanted.arrival, 0, room);
  let clearDown = clampNumber(wanted.clearDown, 0, room);
  let excess = setup + arrival + liveMinimum + clearDown - room;
  if (excess > 0) {
    const cut = Math.min(excess, setup);
    setup -= cut;
    excess -= cut;
  }
  if (excess > 0) {
    const cut = Math.min(excess, clearDown);
    clearDown -= cut;
    excess -= cut;
  }
  if (excess > 0) {
    arrival -= Math.min(excess, arrival);
  }
  return { setup, arrival, clearDown };
}

/** The handles for a booking from the event's phases. A saved phase the
 *  booking shares time with puts its markers at its saved edges, clipped to
 *  the booking; a saved marker is never moved to make room for a default.
 *  Where a phase has no time, its markers take the defaults, fitted into what
 *  the saved markers leave (down to no length). A phase wholly outside the
 *  booking (a setup before the hire, a clear-down after it) or in another room
 *  is not drawn, and the markers stay on the bar. Saved phases that overlap
 *  each other are shown as saved, so their markers may cross. */
export function deriveRibbonHandles(
  booking: BookingSpan,
  phases: readonly RibbonPhaseInput[],
  defaults: RibbonHandleDefaults = RIBBON_HANDLE_DEFAULTS,
): RibbonHandles {
  const { startMs, endMs } = booking;
  const clip = (ms: number): number => clampNumber(ms, startMs, endMs);
  const shown = (key: RibbonHandleKey): MsSpan | null => ownedPhase(phases, key, booking, []).span;
  const setup = shown("setup");
  const arrival = shown("arrival");
  const breakdown = shown("breakdown");
  const wanted: DefaultLengths = {
    setup: defaults.setupMinutes * MINUTE_MS,
    arrival: defaults.arrivalMinutes * MINUTE_MS,
    clearDown: defaults.clearDownMinutes * MINUTE_MS,
  };

  const setupStartMs = setup === null ? startMs : clip(setup.startMs);
  // The saved markers: an arrival outranks a disagreeing setup end for doors.
  const savedDoorsMs = arrival !== null ? clip(arrival.startMs) : setup !== null ? clip(setup.endMs) : null;
  const savedLiveMs = arrival === null ? null : clip(arrival.endMs);
  const savedClearDownMs = breakdown === null ? null : clip(breakdown.startMs);
  // The defaults fill the stretch from the last saved marker on the left to
  // the next one on the right.
  const right = savedClearDownMs ?? endMs;
  const clearDownWanted = savedClearDownMs === null ? wanted.clearDown : 0;
  if (savedDoorsMs === null) {
    const fit = fitDefaults(right - setupStartMs, { ...wanted, clearDown: clearDownWanted });
    const doorsMs = setupStartMs + fit.setup;
    return { setupStartMs, doorsMs, liveMs: doorsMs + fit.arrival, clearDownMs: savedClearDownMs ?? endMs - fit.clearDown, endMs };
  }
  if (savedLiveMs === null) {
    const fit = fitDefaults(right - savedDoorsMs, { setup: 0, arrival: wanted.arrival, clearDown: clearDownWanted });
    return { setupStartMs, doorsMs: savedDoorsMs, liveMs: savedDoorsMs + fit.arrival, clearDownMs: savedClearDownMs ?? endMs - fit.clearDown, endMs };
  }
  if (savedClearDownMs !== null) {
    return { setupStartMs, doorsMs: savedDoorsMs, liveMs: savedLiveMs, clearDownMs: savedClearDownMs, endMs };
  }
  const fit = fitDefaults(endMs - savedLiveMs, { setup: 0, arrival: 0, clearDown: wanted.clearDown });
  return { setupStartMs, doorsMs: savedDoorsMs, liveMs: savedLiveMs, clearDownMs: endMs - fit.clearDown, endMs };
}

/** Where a handle may sit without pushing its neighbours. */
function handleBounds(handles: RibbonHandles, handle: RibbonHandle): { readonly lo: number; readonly hi: number } {
  switch (handle) {
    case "setup-start":
      return { lo: Number.NEGATIVE_INFINITY, hi: handles.doorsMs };
    case "doors":
      return { lo: handles.setupStartMs, hi: handles.liveMs };
    case "live":
      return { lo: handles.doorsMs, hi: handles.clearDownMs - MIN_INGOT_DURATION_MS };
    case "clear-down":
      return { lo: handles.liveMs + MIN_INGOT_DURATION_MS, hi: handles.endMs };
    case "end":
      return { lo: handles.clearDownMs, hi: Number.POSITIVE_INFINITY };
  }
}

function withHandle(handles: RibbonHandles, handle: RibbonHandle, ms: number): RibbonHandles {
  switch (handle) {
    case "setup-start":
      return { ...handles, setupStartMs: ms };
    case "doors":
      return { ...handles, doorsMs: ms };
    case "live":
      return { ...handles, liveMs: ms };
    case "clear-down":
      return { ...handles, clearDownMs: ms };
    case "end":
      return { ...handles, endMs: ms };
  }
}

/** Snap a handle to the grid (quarter hours, or minutes when fine) and clamp
 *  it so the invariant holds without pushing any other handle: inner handles
 *  stop at their neighbours, the start at doors, the end at clear-down. A
 *  handle standing outside its own bounds (saved phases that overlap, a
 *  booking cut inside a saved phase) moves only toward them, never across
 *  them the other way: a later step never lands it earlier, nor an earlier
 *  one later. Pure; always a new object; a non-finite proposal is no move. */
export function moveRibbonHandle(
  handles: RibbonHandles,
  handle: RibbonHandle,
  proposedMs: number,
  options: { readonly fine?: boolean } = {},
): RibbonHandles {
  if (!Number.isFinite(proposedMs)) return { ...handles };
  const { lo, hi } = handleBounds(handles, handle);
  const step = options.fine === true ? RIBBON_FINE_SNAP_MINUTES : RIBBON_SNAP_MINUTES;
  const snapped = snapMs(proposedMs, step);
  const current = handleValue(handles, handle);
  if (current < lo) return withHandle(handles, handle, clampNumber(snapped, current, Math.max(hi, current)));
  if (current > hi) return withHandle(handles, handle, clampNumber(snapped, Math.min(lo, current), current));
  return withHandle(handles, handle, clampNumber(snapped, lo, hi));
}

function handleValue(handles: RibbonHandles, handle: RibbonHandle): number {
  switch (handle) {
    case "setup-start": return handles.setupStartMs;
    case "doors": return handles.doorsMs;
    case "live": return handles.liveMs;
    case "clear-down": return handles.clearDownMs;
    case "end": return handles.endMs;
  }
}

function handleSpan(handles: RibbonHandles, key: RibbonHandleKey): MsSpan {
  switch (key) {
    case "setup":
      return { startMs: handles.setupStartMs, endMs: handles.doorsMs };
    case "arrival":
      return { startMs: handles.doorsMs, endMs: handles.liveMs };
    case "breakdown":
      return { startMs: handles.clearDownMs, endMs: handles.endMs };
  }
}

function spanMinutes(startMs: number, endMs: number): number {
  return Math.max(0, Math.round((endMs - startMs) / MINUTE_MS));
}

/** How a save is planned. */
export interface RibbonPlanOptions {
  readonly defaults?: RibbonHandleDefaults;
  /** The person has set Doors at the time the markers show, though the
   *  marker did not move: the line's "Set Doors at …". */
  readonly doorsSet?: boolean;
}

/** What one save sends, and why it sends nothing when Doors is not set. */
export interface RibbonPhasePlan {
  readonly writes: readonly RibbonPhaseWrite[];
  /** The Doors time the save would have stored as the start of the guests'
   *  arrival though nobody set it; null when there is none. When it is set,
   *  `writes` is empty. */
  readonly doorsUnset: number | null;
}

/** The start of the event's arrival as stored, in whichever room; null when
 *  it has none, no time, or a time that cannot be read. */
function heldArrivalStart(phases: readonly RibbonPhaseInput[], arrival: RibbonPhaseWrite): number | null {
  const stored = arrival.phaseId === null ? undefined : phases.find((phase) => phase.id === arrival.phaseId);
  return stored === undefined ? null : storedSpan(stored)?.startMs ?? null;
}

/** The writes one save sends: a plan from the event's phases as the API
 *  holds them, the booking, the event's other live bookings, and the markers
 *  as the person left them. Only the inner markers count: the outer edges are
 *  the booking's own, never taken from the markers handed in (they may be from
 *  before the booking moved). Only a phase whose span on the markers moved is
 *  written (a click with no movement writes nothing), to the span the markers
 *  now show. A phase the event has is changed, never asked for again; a
 *  "kept" one is never written, and a keyed one left behind by the booking is
 *  written by its own marker. A Doors move whose arrival is kept writes
 *  nothing at all. A zero-length span collapses the phase rather
 *  than taking it away (no door deletes a phase). Changes come first, in the
 *  order setup, arrival, breakdown, and new phases last; the server writes a
 *  request whole or not at all. Applying the writes and deriving again shows
 *  the moved markers where the person left them, and every saved one where it
 *  was.
 *
 *  The start of the arrival is the time the guests come in, and once stored
 *  nothing can tell a drawn time from a chosen one. So the arrival is written
 *  from a start only a person set: Doors moved in this save, Doors set at the
 *  time shown (`doorsSet`), or the start the event's arrival already holds.
 *  Moving Live alone where Doors is only drawn writes nothing, and the plan
 *  names the Doors time to set: where the arrival has no time yet, where the
 *  booking has left it behind (its start or end moved past it, or a move to
 *  another day or room), Doors stands on the default an hour after the start
 *  or on a saved Setup's end; where a saved arrival crosses the booking's
 *  start, Doors stands on the booking's start, not the arrival's. So
 *  on an event with no arrival phase at all (seeded or hand-made rows), Live
 *  alone no longer makes one: Doors set at the time shown does, and a Doors
 *  move does where the event already has its Setup (a request makes one
 *  phase). */
export function planRibbonPhases(
  next: RibbonHandles,
  phases: readonly RibbonPhaseInput[],
  booking: BookingSpan,
  others: readonly BookingSpan[] = [],
  options: RibbonPlanOptions = {},
): RibbonPhasePlan {
  const shown = deriveRibbonHandles(booking, phases, options.defaults ?? RIBBON_HANDLE_DEFAULTS);
  const moved: RibbonHandles = { ...shown, doorsMs: next.doorsMs, liveMs: next.liveMs, clearDownMs: next.clearDownMs };
  const nothing: RibbonPhasePlan = { writes: [], doorsUnset: null };
  // Doors is the time guests arrive: a Doors move that cannot write the
  // event's arrival (held by another booking of the event, or in another
  // room) writes nothing, not a Setup on its own.
  if (moved.doorsMs !== shown.doorsMs && ownedPhase(phases, "arrival", booking, others).state === "kept") return nothing;
  const changes: RibbonPhaseWrite[] = [];
  const creates: RibbonPhaseWrite[] = [];
  for (const templateKey of RIBBON_HANDLE_KEYS) {
    const was = handleSpan(shown, templateKey);
    const { startMs, endMs } = handleSpan(moved, templateKey);
    if (was.startMs === startMs && was.endMs === endMs) continue;
    // A pair of markers standing crossed (saved phases that overlap) describes
    // no span: its phase is not written, never cut to no length for it.
    if (endMs < startMs) continue;
    const owned = ownedPhase(phases, templateKey, booking, others);
    if (owned.state === "kept") continue;
    const durationMinutes = spanMinutes(startMs, endMs);
    const write = {
      phaseId: owned.phase?.id ?? null,
      templateKey,
      name: RIBBON_HANDLE_PHASE_LABELS[templateKey],
      startsAt: new Date(startMs).toISOString(),
      durationMinutes,
    };
    if (owned.phase === null) {
      if (durationMinutes > 0) creates.push({ op: "create", ...write });
      continue;
    }
    changes.push({ op: durationMinutes === 0 ? "delete" : "update", ...write });
  }
  const writes = [...changes, ...creates];
  // A collapsed arrival is written too (to no length, at its start), so the
  // rule holds for every write of it.
  const arrival = writes.find((write) => write.templateKey === "arrival");
  const doorsSet = options.doorsSet === true || moved.doorsMs !== shown.doorsMs;
  if (arrival !== undefined && !doorsSet) {
    const startMs = Date.parse(arrival.startsAt);
    if (startMs !== heldArrivalStart(phases, arrival)) return { writes: [], doorsUnset: startMs };
  }
  return { writes, doorsUnset: null };
}

/** The writes one save sends (planRibbonPhases): none when Doors is only
 *  drawn and the save would store it as the guests' arrival. */
export function ribbonPhaseWrites(
  next: RibbonHandles,
  phases: readonly RibbonPhaseInput[],
  booking: BookingSpan,
  others: readonly BookingSpan[] = [],
  defaults: RibbonHandleDefaults = RIBBON_HANDLE_DEFAULTS,
): readonly RibbonPhaseWrite[] {
  return planRibbonPhases(next, phases, booking, others, { defaults }).writes;
}

/** A marker a save stores at a time the person did not set. */
export interface RibbonStampedMarker {
  readonly marker: "live";
  readonly ms: number;
}

/** The markers a save stores that the person did not move, at the time they
 *  were drawn, where the event did not already hold that time: a first Doors
 *  move writes the arrival to Live as drawn. Doors is never one of them: a
 *  save that would store Doors as drawn sends nothing (planRibbonPhases).
 *  Clear-down stamps nothing (it writes its own start and the booking's own
 *  end), nor does a Setup (the booking's own start and Doors, which then
 *  moved). `writes` is what planRibbonPhases planned from the same markers,
 *  phases and booking. */
export function ribbonStampedMarkers(
  next: RibbonHandles,
  phases: readonly RibbonPhaseInput[],
  booking: BookingSpan,
  writes: readonly RibbonPhaseWrite[],
  defaults: RibbonHandleDefaults = RIBBON_HANDLE_DEFAULTS,
): readonly RibbonStampedMarker[] {
  const arrival = writes.find((write) => write.templateKey === "arrival");
  if (arrival === undefined) return [];
  const shown = deriveRibbonHandles(booking, phases, defaults);
  const endMs = Date.parse(arrival.startsAt) + arrival.durationMinutes * MINUTE_MS;
  const stored = arrival.phaseId === null ? undefined : phases.find((phase) => phase.id === arrival.phaseId);
  const held = stored === undefined ? null : storedSpan(stored);
  return next.liveMs === shown.liveMs && held?.endMs !== endMs ? [{ marker: "live", ms: endMs }] : [];
}

// --- the client's day (goal 19 S6) ------------------------------------------
//
// The client's side never sees the venue calendar. Their ribbon is built from
// the room-day projection (GET /events/:id/room-day): their own slot by name,
// every other booking in the room as an anonymous span, "busy" (confirmed, or
// the house has the room) or "held" (another event's provisional time), and
// the venue's turnaround for this room and event type. A busy span is a wall
// for a proposal: the office could never confirm a time on top of it, so the
// ribbon does not let the client propose one. A held span is not a wall: the
// office decides between provisional times.

export interface ClientOwnSlot {
  readonly bookingId: string;
  readonly kind: BookingKind;
  readonly title: string;
  readonly startMs: number;
  readonly endMs: number;
}

export interface ClientRibbonDayInput {
  readonly spans: readonly RoomDaySpan[];
  readonly space: { readonly id: string; readonly name: string };
  readonly timeZone: string;
  readonly turnaroundMinutes: number;
  /** The event's name as shown (eventDisplayName: its occasion and day when
   *  it was stored without one): what the bar calls a booking of this event
   *  stored without a title (see ribbonBookingTitle). */
  readonly eventName: string;
  /** The client's own booking in this room, when the house holds one. */
  readonly own: ClientOwnSlot | null;
  /** Where the bar rests before any proposal: the event's planned window. */
  readonly draft: { readonly startMs: number; readonly endMs: number; readonly title: string } | null;
  /** From when the room could not be read (the venue day after the bar's),
   *  or null when every day asked for was. */
  readonly unreadFromMs: number | null;
}

/** The id the ribbon gives a window that is not yet proposed. */
export const CLIENT_DRAFT_SLOT_ID = "draft";

function slotOf(id: string, title: string, kind: BookingKind, startMs: number, endMs: number): RibbonSlot {
  return { id, title, kind, eventType: null, startMs, endMs, occStartMs: startMs, occEndMs: endMs };
}

/** The room-day spans + the client's own slot (or the draft) → the ribbon's
 *  world, or null when there is nothing to place yet. Every span read judges
 *  a proposal, as on the office's side; each is a busy or held time and no
 *  more, whichever day it is on. */
export function buildClientRibbonDay(input: ClientRibbonDayInput): RibbonDay | null {
  const own = input.own;
  const named = (title: string): string =>
    ribbonBookingTitle(title, input.eventName, RIBBON_COPY.clientUntitledBooking);
  const self = own !== null
    ? slotOf(own.bookingId, named(own.title), own.kind, own.startMs, own.endMs)
    : input.draft !== null
      ? slotOf(CLIENT_DRAFT_SLOT_ID, named(input.draft.title), "hold", input.draft.startMs, input.draft.endMs)
      : null;
  if (self === null) return null;
  const range = boardRange(self.startMs, "day", input.timeZone);
  const ghosts: RibbonGhost[] = [];
  input.spans.forEach((span, index) => {
    const startMs = Date.parse(span.startsAt);
    const endMs = Date.parse(span.endsAt);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return;
    if (span.kind === "yours") {
      if (own !== null && span.bookingId === own.bookingId) return;
      ghosts.push({ ...slotOf(span.bookingId, named(span.title), "hold", startMs, endMs), exclusion: "none" });
      return;
    }
    ghosts.push(
      span.kind === "busy"
        ? { ...slotOf(`busy:${String(index)}`, RIBBON_COPY.busySpan, "ink", startMs, endMs), exclusion: "hard" }
        : { ...slotOf(`held:${String(index)}`, RIBBON_COPY.heldSpan, "hold", startMs, endMs), exclusion: "none" },
    );
  });
  ghosts.sort((a, b) => a.occStartMs - b.occStartMs || (a.id < b.id ? -1 : 1));
  const minutes = input.turnaroundMinutes;
  const buffers: RibbonBuffer[] = [];
  if (minutes > 0) {
    for (const ghost of ghosts) {
      if (ghost.exclusion !== "hard") continue;
      buffers.push(
        { ghostId: ghost.id, side: "before", startMs: ghost.occStartMs - minutes * MINUTE_MS, endMs: ghost.occStartMs, minutes, ruleName: RIBBON_COPY.venueRuleName },
        { ghostId: ghost.id, side: "after", startMs: ghost.occEndMs, endMs: ghost.occEndMs + minutes * MINUTE_MS, minutes, ruleName: RIBBON_COPY.venueRuleName },
      );
    }
  }
  // A window that ends before the unread hours can still fall inside the
  // turnaround of a booking that starts in them.
  const unreadFromMs = input.unreadFromMs;
  const unread: RibbonUnread | null = unreadFromMs === null ? null : {
    afterMs: unreadFromMs - minutes * MINUTE_MS,
    text: RIBBON_COPY.laterUnread(`${formatWallTime(unreadFromMs, input.timeZone)} on ${formatInlineDay(unreadFromMs, self.startMs, input.timeZone)}`),
  };
  return { range, spaceId: input.space.id, self, otherBookings: [], ghosts, buffers, guidelinesAvailable: minutes > 0, unread };
}
