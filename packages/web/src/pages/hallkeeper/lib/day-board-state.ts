import type {
  CalendarBookingEntry,
  CalendarPhaseEntry,
  CalendarResponse,
  CalendarRoom,
  CalendarTurnaroundRule,
  ObservationKind,
  RequestKind,
  RequestState,
  RequestUrgency,
  UnheardWords,
} from "@omnitwin/types";
import {
  describeObservationKind,
  describeRequestKind,
  isUnownedRequest,
  latestObservation,
  observationMeansInUse,
  observationMeansOver,
  requestRoundStart,
  requestWaitingSince,
  sheetClock,
} from "@omnitwin/types";
import { venueTimeZone } from "../../../lib/venue-zone.js";
import { formatWallDay, formatWallTime, msToWallInput } from "../../diary/lib/board-time.js";
import { boardDate } from "./board-day-date.js";
import { boardTitle } from "./board-title.js";
import { bookingStateLabel } from "../../diary/lib/board-overview.js";
import { statedGuestCount } from "../../../lib/stated-guest-count.js";
import { quoteUnheard } from "../../../lib/unheard-words.js";
import { resolveTurnaroundRule } from "../../../lib/turnaround-guidelines.js";
import { besideCertain } from "./pictured-room.js";
import { clearsVisitBefore, setupFrom } from "./setup-from.js";

// ---------------------------------------------------------------------------
// The Day Board state machine (Day Board S1; goal 19 S3 under D1, D3, D9).
//
// One pure derivation: GET /calendar + requests + ONE clock instant → per-slot
// state, the verb the slot reads aloud, its colour token and its motion, the
// phase segments of the slab, the dimensioned gap before it, the attention
// ring from its requests, the rooms an event spans, the next instant at which
// anything changes, the UNOWNED rail and this hallkeeper's next action. The
// page renders what this returns; nothing visual is decided anywhere else,
// which is what makes every boundary unit-testable.
//
// The law of time (D1): times exist only as Diary bookings and their phases.
// Setup is the earliest of the booking's own phases in the room (or doors):
// an event that uses a room twice in a day gives each visit its own phases
// (phasesByBooking), which is what the states run on; the set-up time the words
// give is the setup sheet's, from the venue's changeover time too, or none when
// nothing says (setup-from.ts). Doors is the booking's start; live ends at the
// booking's end; clear-down runs to the end plus the venue's turnaround rule,
// cut short by the next setup in the lane. Nothing here writes a time.
//
// The attention system (D3): green as the organisers are due, amber as the
// guests are, deep amber at the doors, and live in the house's calm ink
// (since 22 November 2026, T-753): red is for trouble only. Severity rides on
// cadence and a copper halo, never on colour alone; every state pairs an
// icon, a verb and a colour. The clock given to deriveDayBoard is the
// corrected one (D9); this module never reads Date.
// ---------------------------------------------------------------------------

const MIN_MS = 60_000;
const ORGANISERS_WINDOW_MIN = 60;
const GUESTS_WINDOW_MIN = 30;
const IMMINENT_WINDOW_MIN = 10;
/** How long after a request arrives the slot pulses. ONE pulse, then a steady
 *  dot for as long as the request is open: a room in use is never strobed. */
export const REQUEST_PULSE_WINDOW_MS = 20_000;

export type DayBoardState =
  | "scheduled"
  | "organisers-due"
  | "guests-due"
  | "imminent"
  | "live"
  | "clear-down"
  | "done"
  | "exception";

/** The colour token a slot wears (`--lt-*` in day-board.css). */
export type DayBoardTone =
  | "quiet"
  | "green"
  | "amber"
  | "amber-deep"
  | "live"
  | "sage"
  | "faded"
  | "red";

/** The one ambient motion per state (D3). Every cadence divides 60 s, so one
 *  epoch phase-locks them all; the CSS owns the keyframes. */
export type DayBoardMotion = "none" | "breath-4s" | "breath-3s" | "breath-2s" | "live-breath";

/** The icon paired with every state, so colour never carries meaning alone. */
export type DayBoardIcon =
  | "clock" | "wrench" | "users" | "door-open" | "radio" | "rotate-ccw" | "check" | "alert-triangle"
  | "bell" | "user-check" | "wifi-off";

export type DayBoardException = "turnaround-at-risk" | "overrun" | "urgent-message";

/** The slab's four segments, as instants. */
export interface SlotSegments {
  readonly setupStartsAtMs: number;
  readonly doorsAtMs: number;
  readonly endsAtMs: number;
  readonly clearDownEndsAtMs: number;
  /** The venue's turnaround for this booking, or null when no rule covers it. */
  readonly turnaroundMinutes: number | null;
}

/** The dimensioned gap between the previous slot's end and this slot's setup. */
export interface LaneGap {
  readonly minutes: number;
  /** The turnaround the function coming in needs; before a viewing, the one
   *  the function before it needs. Null when no rule covers it, or when what
   *  this slot follows is itself a viewing. */
  readonly neededMinutes: number | null;
  readonly short: boolean;
}

export type AttentionLevel = "attention" | "urgent" | "owned";

/** What the copper ring says about a slot's requests. */
export interface SlotAttention {
  readonly level: AttentionLevel;
  /** Everything still open on this slot. */
  readonly count: number;
  /** Of those, the ones nobody owns yet. */
  readonly unownedCount: number;
  /** The owner to name when every open request has one. */
  readonly ownerName: string | null;
  /** Since when the longest-waiting unowned request has waited, for "waiting
   *  3 min": since it was asked, reopened or handed on. */
  readonly waitingSinceMs: number | null;
  /** One 200 ms arrival stamp while the newest request is fresh. */
  readonly arrived: boolean;
}

export interface DayBoardSlot {
  readonly bookingId: string;
  readonly roomId: string;
  readonly eventId: string | null;
  /** The event's guest count as stated, or null while nobody has given one. */
  readonly guestCount: number | null;
  readonly clientName: string | null;
  /** This booking's own phases in its room, by start (phasesByBooking): not
   *  every phase of its event there, when the event is in the room twice. */
  readonly phases: readonly CalendarPhaseEntry[];
  readonly title: string;
  readonly eventType: string | null;
  readonly kind: CalendarBookingEntry["kind"];
  /** What kind of booking this is, in the house's words. A hold reads as the
   *  Diary reads it ("Provisional · 1st option"), through the Diary's own
   *  bookingStateLabel, so the two boards cannot word one hold two ways. */
  readonly bookingLabel: string;
  readonly startsAtMs: number;
  readonly endsAtMs: number;
  /** The earliest of this booking's own `phases`, falling back to booking
   * start: never an earlier visit's, when its event is in the room twice.
   * This does not establish actual arrival or physical setup readiness. */
  readonly setupStartsAtMs: number;
  /** When its set-up begins as the setup sheet says it (setup-from.ts), for
   *  the words alone, or null when nothing says. `setupStartsAtMs` drives the
   *  states and is always a time: with no phase of its own it is the doors,
   *  which is no set-up time to tell anyone. Optional, since a slot made by
   *  hand may leave it out, which reads as null. */
  readonly setupFromMs?: number | null;
  readonly segments: SlotSegments;
  readonly state: DayBoardState;
  /** Under way by the clock: past its doors and not finished (live or
   *  clearing down), or seen in use past its end. Decided before an
   *  exception lays its state over the slot's, so a live function held at
   *  risk is still happening now. */
  readonly underWay: boolean;
  readonly stateLabel: string;
  readonly tone: DayBoardTone;
  readonly motion: DayBoardMotion;
  readonly icon: DayBoardIcon;
  /** The verb the slot reads aloud: "Organisers · 48 min", "LIVE · 1 h 12 elapsed". */
  readonly countdown: string;
  /** Wall-clock range, venue-local: "13:00 – 17:00"; a booking that runs
   *  for days names them ("Thu 12 Nov, 10:00 – Mon 16 Nov, 17:00"). */
  readonly timeRange: string;
  readonly exception: DayBoardException | null;
  readonly exceptionDetail: string | null;
  /** A warning-grade turnaround note that does not escalate the state. */
  readonly turnaroundWarning: string | null;
  readonly gapBefore: LaneGap | null;
  /** The booking the turn-round runs from, which `gapBefore` measures: what
   *  the room holds when this setup starts. Null when nothing comes before
   *  this slot in its room, or the two run at once. */
  readonly previousBookingId: string | null;
  /** The other rooms this slot's event occupies on the same board. */
  readonly linkedRooms: readonly string[];
  /** The next instant at which this slot's state changes; null when nothing will. */
  readonly nextBoundaryMs: number | null;
  /** Open requests made against THIS booking (Ship Friday slice 10). Empty
   *  when the board was derived without a requests input. */
  readonly requests: readonly DayBoardSlotRequest[];
  /** What the slot shows about those requests, or null when there are none —
   *  an empty slot carries no chrome at all. */
  readonly requestSignal: DayBoardRequestSignal | null;
  /** The copper ring, or null when nothing is open. */
  readonly attention: SlotAttention | null;
  /** What the room was last seen doing (goal 19 S5), or null when nobody
   *  has recorded anything: a fact beside the schedule, never a time. */
  readonly observed: SlotObserved | null;
}

// ---------------------------------------------------------------------------
// Requests on the slot (Ship Friday slice 10, widened by goal 19).
// ---------------------------------------------------------------------------

export interface DayBoardSlotRequest {
  readonly id: string;
  readonly bookingId: string | null;
  readonly roomId?: string;
  readonly kind: RequestKind;
  readonly quantity: number | null;
  readonly urgency: RequestUrgency;
  readonly state: RequestState;
  readonly ownerUserId?: string | null;
  readonly ownerName?: string | null;
  /** ISO-8601 instant, as the API serialises it. */
  readonly createdAt: string;
  /** When it was last opened again, and last handed on: it has waited since. */
  readonly reopenedAt?: string | null;
  readonly handedOverAt?: string | null;
  /** While it is handed on and not taken yet: who it was handed to. */
  readonly handoverToUserId?: string | null;
  readonly handoverToName?: string | null;
  /** What its client wrote that nobody here has opened, while nobody here has
   *  it in hand: it may be finished. */
  readonly clientWrote?: UnheardWords | null;
}

export interface DayBoardRequestSignal {
  /** Everything not yet finished. */
  readonly openCount: number;
  /** Of those, the ones nobody has taken: seen is not taken, and one handed
   *  on waits until its relief takes it. */
  readonly waitingCount: number;
  /** At least one urgent request is still waiting. */
  readonly urgent: boolean;
  /** One pulse while the newest arrival is fresh, then nothing. */
  readonly motion: "pulse-once" | "none";
  /** The steady dot the slot holds while anything is open. */
  readonly dot: "copper" | "none";
  /** The reduced-motion experience: the words carry the whole meaning. */
  readonly label: string;
  readonly newestId: string | null;
  readonly newestAtMs: number | null;
}

function isOpenRequest(request: DayBoardSlotRequest): boolean {
  return request.state !== "resolved";
}

function unowned(request: DayBoardSlotRequest): boolean {
  return isUnownedRequest({ state: request.state, ownerUserId: request.ownerUserId ?? null });
}

/** When this round of a request began: it arrives again when it is reopened. */
function arrivedAtMs(request: DayBoardSlotRequest): number {
  return Date.parse(requestRoundStart({ createdAt: request.createdAt, reopenedAt: request.reopenedAt ?? null }));
}

/** Since when it has waited for somebody to take it. */
function waitingSinceMs(request: DayBoardSlotRequest): number {
  return Date.parse(requestWaitingSince({
    state: request.state,
    createdAt: request.createdAt,
    reopenedAt: request.reopenedAt ?? null,
    handedOverAt: request.handedOverAt ?? null,
  }));
}

/**
 * What a slot says about its open requests at a given instant. Pure, so the
 * slab, the board and the tests all agree — and so "one pulse, then steady"
 * is a fact about time rather than a hope about a CSS class.
 */
export function deriveSlotRequestSignal(
  requests: readonly DayBoardSlotRequest[],
  nowMs: number,
): DayBoardRequestSignal | null {
  const open = requests.filter(isOpenRequest);
  if (open.length === 0) return null;

  const waiting = open.filter(unowned);
  const newest = open.reduce<DayBoardSlotRequest | null>((latest, request) => {
    if (latest === null) return request;
    return arrivedAtMs(request) > arrivedAtMs(latest) ? request : latest;
  }, null);
  const newestAtMs = newest === null ? null : arrivedAtMs(newest);
  const fresh = newestAtMs !== null
    && nowMs - newestAtMs >= 0
    && nowMs - newestAtMs < REQUEST_PULSE_WINDOW_MS;

  const head = open.length === 1 ? "One request" : `${String(open.length)} requests`;
  const label = waiting.length === open.length
    ? `${head} waiting`
    : waiting.length === 0
      ? `${head} in hand`
      : `${head} · ${String(waiting.length)} waiting`;

  return {
    openCount: open.length,
    waitingCount: waiting.length,
    urgent: waiting.some((request) => request.urgency === "now"),
    motion: fresh ? "pulse-once" : "none",
    dot: "copper",
    label,
    newestId: newest?.id ?? null,
    newestAtMs,
  };
}

/** The copper ring (D3): attention while a request is unowned, urgent while
 *  an urgent one is, owned once every open request has a person. */
export function deriveSlotAttention(
  requests: readonly DayBoardSlotRequest[],
  nowMs: number,
): SlotAttention | null {
  const open = requests.filter(isOpenRequest);
  if (open.length === 0) return null;
  const nobodyHas = open.filter(unowned);
  const urgent = nobodyHas.some((request) => request.urgency === "now");
  const newestAtMs = Math.max(...open.map(arrivedAtMs));
  const arrived = nowMs - newestAtMs >= 0 && nowMs - newestAtMs < REQUEST_PULSE_WINDOW_MS;
  const owned = open.filter((request) => !unowned(request));
  const ownerName = owned.length === 0
    ? null
    : owned.reduce((latest, request) => Date.parse(request.createdAt) > Date.parse(latest.createdAt) ? request : latest).ownerName ?? null;
  return {
    level: urgent ? "urgent" : nobodyHas.length > 0 ? "attention" : "owned",
    count: open.length,
    unownedCount: nobodyHas.length,
    ownerName,
    waitingSinceMs: nobodyHas.length === 0 ? null : Math.min(...nobodyHas.map(waitingSinceMs)),
    arrived,
  };
}

/** Group requests by the booking they were made against. A request with no
 *  booking belongs to no slot and is simply not on the board. */
export function groupRequestsByBooking(
  requests: readonly DayBoardSlotRequest[],
): ReadonlyMap<string, readonly DayBoardSlotRequest[]> {
  const byBooking = new Map<string, DayBoardSlotRequest[]>();
  for (const request of requests) {
    if (request.bookingId === null) continue;
    const list = byBooking.get(request.bookingId) ?? [];
    list.push(request);
    byBooking.set(request.bookingId, list);
  }
  return byBooking;
}

// ---------------------------------------------------------------------------
// Observations on the slot (goal 19 S5; D1): what a hallkeeper saw, as facts
// beside the schedule. The latest fact by the hallkeeper's own time is the
// room's observed state; nothing here moves a time.
// ---------------------------------------------------------------------------

/** How long past its end a room seen in use may run before the board calls
 *  it an overrun: a speech running over is not yet an exception. */
const OVERRUN_GRACE_MIN = 5;

export interface DayBoardSlotObservation {
  readonly bookingId: string;
  /** The room the fact was seen in, or null when it applies to the booking. */
  readonly spaceId?: string | null;
  readonly kind: ObservationKind;
  /** ISO-8601 instant: the corrected clock at the tap. */
  readonly observedAt: string;
  /** ISO-8601 instant: when the server wrote it. */
  readonly recordedAt?: string;
  readonly actorName?: string | null;
}

/** What a slot was last seen doing. */
export interface SlotObserved {
  readonly kind: ObservationKind;
  readonly atMs: number;
  /** "Doors open 18:52" */
  readonly line: string;
  readonly actorName: string | null;
}

export function groupObservationsByBooking(
  observations: readonly DayBoardSlotObservation[],
): ReadonlyMap<string, readonly DayBoardSlotObservation[]> {
  const byBooking = new Map<string, DayBoardSlotObservation[]>();
  for (const observation of observations) {
    const list = byBooking.get(observation.bookingId) ?? [];
    list.push(observation);
    byBooking.set(observation.bookingId, list);
  }
  return byBooking;
}

/** The facts about one booking in one room: a fact seen in another room of
 *  the same event belongs to that room's slot. */
function factsFor(
  byBooking: ReadonlyMap<string, readonly DayBoardSlotObservation[]>,
  bookingId: string,
  roomId: string,
): readonly DayBoardSlotObservation[] {
  return (byBooking.get(bookingId) ?? []).filter(
    (fact) => fact.spaceId === undefined || fact.spaceId === null || fact.spaceId === roomId,
  );
}

function describeObserved(latest: DayBoardSlotObservation | null, timeZone: string): SlotObserved | null {
  if (latest === null) return null;
  const atMs = Date.parse(latest.observedAt);
  return {
    kind: latest.kind,
    atMs,
    line: `${describeObservationKind(latest.kind)} ${formatWallTime(atMs, timeZone)}`,
    actorName: latest.actorName ?? null,
  };
}

/** The earliest instant after now among the candidates, or null. */
function earliestBoundary(nowMs: number, ...candidates: readonly (number | null)[]): number | null {
  let earliest: number | null = null;
  for (const candidate of candidates) {
    if (candidate === null || candidate <= nowMs) continue;
    if (earliest === null || candidate < earliest) earliest = candidate;
  }
  return earliest;
}

/** The board's legend: one entry per colour, each worded exactly as a slot in
 *  that state reads (D3), in the order a day runs. */
export const DAY_BOARD_LEGEND: readonly { readonly tone: DayBoardTone; readonly label: string; readonly icon: DayBoardIcon }[] = [
  { tone: "quiet", label: "Scheduled", icon: "clock" },
  { tone: "green", label: "Organisers due", icon: "wrench" },
  { tone: "amber", label: "Guests due", icon: "users" },
  { tone: "amber-deep", label: "Doors soon", icon: "door-open" },
  { tone: "live", label: "Live", icon: "radio" },
  { tone: "sage", label: "Clear-down", icon: "rotate-ccw" },
  { tone: "faded", label: "Ended", icon: "check" },
  { tone: "red", label: "Changeover at risk", icon: "alert-triangle" },
];

/** The legend's second channel: the next action's mark for a request nobody
 *  has, and the band that outranks everything (D3). Only marks the board
 *  draws: who has a request is said on the open slot, in words. */
export const DAY_BOARD_RING_LEGEND: readonly { readonly key: "attention" | "urgent" | "stale"; readonly label: string; readonly icon: DayBoardIcon }[] = [
  { key: "attention", label: "Request · nobody has this", icon: "bell" },
  { key: "urgent", label: "Urgent · nobody has this", icon: "bell" },
  { key: "stale", label: "Offline or stale", icon: "wifi-off" },
];

export interface DayBoardLane {
  readonly room: CalendarRoom;
  readonly slots: readonly DayBoardSlot[];
}

/** A request nobody owns, on the UNOWNED rail at the board's edge. */
export interface UnownedRequest {
  readonly id: string;
  readonly bookingId: string | null;
  readonly roomName: string | null;
  readonly kind: RequestKind;
  readonly quantity: number | null;
  readonly urgency: RequestUrgency;
  readonly state: RequestState;
  /** Since when it has waited: asked, reopened or handed on. */
  readonly waitingSinceMs: number;
  /** Whether the reader of the board may be told to take it. One handed to a
   *  colleague is that colleague's to take, and nobody else's to be sent to. */
  readonly forReader: boolean;
  /** "Chairs × 10 · Grand Hall · waiting 3 min", or "… · handed to Callum,
   *  waiting 3 min" while his taking it is waited for. */
  readonly line: string;
  /** It is here for what its client wrote, and the line quotes that: the same
   *  line without a name or a word of theirs, for the wall. */
  readonly wrote?: { readonly onWall: string } | null;
}

export type NextActionKind = "request" | "slot" | "quiet";

/** This hallkeeper's next action, one line at the top, always. */
export interface NextAction {
  readonly kind: NextActionKind;
  /** Before the words of a request: "URGENT" for an urgent one, "Take now"
   *  for any other, "Not taken yet" for one a colleague was handed, "A client
   *  wrote" for words nobody has opened. Null for a slot or a quiet day. */
  readonly label: string | null;
  /** What to take or where to look: "Chairs × 10 · Saloon · waiting 3 min". */
  readonly words: string;
  /** An urgent request nobody has. */
  readonly urgent: boolean;
  /** The label and the words as one line, as the announcer says it. */
  readonly line: string;
  readonly bookingId: string | null;
  readonly requestId: string | null;
  /** The words for the wall, where they quote a client. */
  readonly onWall?: string;
}

export interface DayBoard {
  readonly lanes: readonly DayBoardLane[];
  /** The next instant at which any slot's state changes; null when none will. */
  readonly nextBoundaryMs: number | null;
  readonly unowned: readonly UnownedRequest[];
  readonly nextAction: NextAction;
}

function minutesUntil(ms: number, nowMs: number): number {
  return Math.ceil((ms - nowMs) / MIN_MS);
}

/** Holds a number to its unit so no line ends between them. Without it the
 *  phone's large type and the wall's narrow chips left "min" alone on the
 *  next line ("waiting 8" above "min"). U+00A0 is in the slim fonts' core. */
const NO_BREAK_SPACE = "\u00a0";

/** "48 min", "1 h 12", "2 h": the house's duration words, each number held
 *  to its unit by a no-break space. */
export function formatMinutes(totalMinutes: number): string {
  const minutes = Math.max(0, Math.round(totalMinutes));
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${String(rest)}${NO_BREAK_SPACE}min`;
  if (rest === 0) return `${String(hours)}${NO_BREAK_SPACE}h`;
  return `${String(hours)}${NO_BREAK_SPACE}h${NO_BREAK_SPACE}${String(rest).padStart(2, "0")}`;
}

/** The minutes of the venue's turnaround rule for a room and an event type,
 *  or null when none covers them: the one resolution the Diary and the planner
 *  read too, which mirrors the server's (turnaround-guidelines.ts). A changeover
 *  is looked up by the function coming in, a slot's own clear-down by its own. */
export function resolveTurnaroundMinutes(
  rules: readonly CalendarTurnaroundRule[] | undefined,
  spaceId: string,
  eventType: string | null,
): number | null {
  return resolveTurnaroundRule(rules, spaceId, eventType)?.minutes ?? null;
}

/** A booking runs for days once it lasts most of one or more: an
 *  exhibition, or ten o'clock to ten o'clock the next day whether the clocks
 *  change between (23 or 25 hours) or not; never a dinner that carries on
 *  past midnight. */
const MULTI_DAY_MS = 20 * 60 * MIN_MS;
const DAY_MS = 24 * 60 * MIN_MS;

/** Whether a booking from doors to end runs for days. */
export function runsForDays(doorsAtMs: number, endsAtMs: number): boolean {
  return endsAtMs - doorsAtMs >= MULTI_DAY_MS;
}

/** The venue's calendar date of an instant, as YYYY-MM-DD. */
function wallDate(ms: number, timeZone: string): string {
  return msToWallInput(ms, timeZone).slice(0, 10);
}

/** Whole calendar days from one YYYY-MM-DD to another. */
function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T12:00:00.000Z`) - Date.parse(`${from}T12:00:00.000Z`)) / DAY_MS);
}

/** Which day of a multi-day booking `nowMs` falls on, venue-local: "day 3
 *  of 5". Null for a booking of a day or less. Days are the board's own,
 *  rolling at the venue's boundary hour (04:00 at Trades Hall) as the board's
 *  heading does: at 01:00 on Sunday the board still shows Saturday, and so
 *  does the count. An end at the boundary belongs to the day before it. */
export function runningDays(
  doorsAtMs: number,
  endsAtMs: number,
  nowMs: number,
  timeZone: string = venueTimeZone(),
  dayBoundaryHour = 0,
): { readonly day: number; readonly of: number } | null {
  if (!runsForDays(doorsAtMs, endsAtMs)) return null;
  const first = boardDate(doorsAtMs, dayBoundaryHour, timeZone);
  const of = daysBetween(first, boardDate(endsAtMs - 1, dayBoundaryHour, timeZone)) + 1;
  // A long booking inside one of the board's days is counted in hours, not days.
  if (of < 2) return null;
  const day = Math.min(of, Math.max(1, daysBetween(first, boardDate(nowMs, dayBoundaryHour, timeZone)) + 1));
  return { day, of };
}

/** "13:00 – 17:00"; a booking that runs for days names them: "Thu 12 Nov,
 *  10:00 – Mon 16 Nov, 17:00". */
export function slotTimeRange(startsAtMs: number, endsAtMs: number, timeZone: string): string {
  const days = runsForDays(startsAtMs, endsAtMs) && wallDate(startsAtMs, timeZone) !== wallDate(endsAtMs - 1, timeZone);
  if (!days) return `${formatWallTime(startsAtMs, timeZone)} – ${formatWallTime(endsAtMs, timeZone)}`;
  return `${formatWallDay(startsAtMs, timeZone)}, ${formatWallTime(startsAtMs, timeZone)} – ${formatWallDay(endsAtMs, timeZone)}, ${formatWallTime(endsAtMs, timeZone)}`;
}

interface TimedState {
  readonly state: DayBoardState;
  readonly stateLabel: string;
  readonly tone: DayBoardTone;
  readonly motion: DayBoardMotion;
  readonly icon: DayBoardIcon;
  readonly countdown: string;
  readonly nextBoundaryMs: number | null;
}

function deriveTimedState(
  segments: SlotSegments,
  nowMs: number,
  timeZone: string,
  dayBoundaryHour: number,
  /** When the set-up begins as the sheet says it, for the words, or null. */
  setupFromMs: number | null,
): TimedState {
  const { setupStartsAtMs, doorsAtMs, endsAtMs, clearDownEndsAtMs } = segments;
  const organisersAtMs = setupStartsAtMs - ORGANISERS_WINDOW_MIN * MIN_MS;
  const guestsAtMs = doorsAtMs - GUESTS_WINDOW_MIN * MIN_MS;
  const imminentAtMs = doorsAtMs - IMMINENT_WINDOW_MIN * MIN_MS;

  if (nowMs >= clearDownEndsAtMs) {
    return {
      state: "done", stateLabel: "Ended", tone: "faded", motion: "none", icon: "check",
      countdown: `Ended ${formatWallTime(endsAtMs, timeZone)}`, nextBoundaryMs: null,
    };
  }
  if (nowMs >= endsAtMs) {
    return {
      state: "clear-down", stateLabel: "Clear-down", tone: "sage", motion: "none", icon: "rotate-ccw",
      countdown: `Clear-down · ${formatMinutes(minutesUntil(clearDownEndsAtMs, nowMs))}`, nextBoundaryMs: clearDownEndsAtMs,
    };
  }
  if (nowMs >= doorsAtMs) {
    // A booking that runs for days (an exhibition) is counted in its days:
    // "52 h 20 elapsed" says nothing a hallkeeper can use.
    const days = runningDays(doorsAtMs, endsAtMs, nowMs, timeZone, dayBoundaryHour);
    const elapsed = Math.floor((nowMs - doorsAtMs) / MIN_MS);
    return {
      state: "live", stateLabel: "Live", tone: "live", motion: "live-breath", icon: "radio",
      countdown: days === null ? `LIVE · ${formatMinutes(elapsed)} elapsed` : `LIVE · day ${String(days.day)} of ${String(days.of)}`,
      nextBoundaryMs: endsAtMs,
    };
  }
  if (nowMs >= imminentAtMs) {
    const minutes = minutesUntil(doorsAtMs, nowMs);
    return {
      state: "imminent", stateLabel: "Doors soon", tone: "amber-deep", motion: "breath-2s", icon: "door-open",
      countdown: minutes <= 0 ? "Doors · now" : `Doors · ${String(minutes)}${NO_BREAK_SPACE}min`, nextBoundaryMs: doorsAtMs,
    };
  }
  if (nowMs >= guestsAtMs) {
    return {
      state: "guests-due", stateLabel: "Guests due", tone: "amber", motion: "breath-3s", icon: "users",
      countdown: `Guests · ${String(minutesUntil(doorsAtMs, nowMs))}${NO_BREAK_SPACE}min`, nextBoundaryMs: imminentAtMs,
    };
  }
  if (nowMs >= organisersAtMs) {
    const setupAhead = setupFromMs !== null && setupFromMs > nowMs;
    return {
      state: "organisers-due", stateLabel: "Organisers due", tone: "green", motion: "breath-4s", icon: "wrench",
      countdown: setupFromMs === null
        ? `Doors · ${formatMinutes(minutesUntil(doorsAtMs, nowMs))}`
        : setupAhead
          ? `Organisers · ${formatMinutes(minutesUntil(setupFromMs, nowMs))}`
          : `Setting up · doors ${formatWallTime(doorsAtMs, timeZone)}`,
      nextBoundaryMs: setupAhead ? Math.min(guestsAtMs, setupFromMs) : guestsAtMs,
    };
  }
  return {
    state: "scheduled", stateLabel: "Scheduled", tone: "quiet", motion: "none", icon: "clock",
    countdown: `Scheduled ${formatWallTime(doorsAtMs, timeZone)}`, nextBoundaryMs: organisersAtMs,
  };
}

/** A hallkeeper preps rooms for things that are happening: ink, live holds,
 *  house blocks, and viewings, for which the room must be presentable. The
 *  sales pipeline (prospects) and departed bookings
 *  (released/expired/cancelled/lost) never reach the board.
 *
 *  Exported because the event-day board asks the same question of the same
 *  calendar and must get the same answer. */
export function isBoardWorthy(entry: CalendarBookingEntry): boolean {
  return entry.status === "active" && entry.kind !== "prospect";
}

/** "Chairs × 10 · Grand Hall". */
function askedWhere(request: DayBoardSlotRequest, roomName: string | null): string {
  const what = request.quantity === null
    ? describeRequestKind(request.kind)
    : `${describeRequestKind(request.kind)} × ${String(request.quantity)}`;
  return roomName === null ? what : `${what} · ${roomName}`;
}

/** "Chairs × 10 · Grand Hall · Morag wrote after this was finished, 3 min ago:
 *  “Two are broken.”": who, under what and why nobody was told in person, then
 *  the words. */
function unheardLine(request: DayBoardSlotRequest, wrote: UnheardWords, roomName: string | null, nowMs: number, onWall: boolean): string {
  const minutes = Math.floor((nowMs - Date.parse(wrote.at)) / MIN_MS);
  const ago = minutes < 1 ? "just now" : `${formatMinutes(minutes)} ago`;
  const by = onWall ? "a client" : wrote.by;
  const how = isOpenRequest(request)
    ? `${by} wrote ${ago}, and ${request.ownerName ?? "whoever had this"} is no longer on the team`
    : `${by} wrote after this was finished, ${ago}`;
  return `${askedWhere(request, roomName)} · ${how}${onWall ? "" : `: ${quoteUnheard(wrote.words)}`}`;
}

function unownedLine(request: DayBoardSlotRequest, roomName: string | null, nowMs: number, readerId: string | null): string {
  const waiting = Math.max(0, Math.floor((nowMs - waitingSinceMs(request)) / MIN_MS));
  const where = askedWhere(request, roomName);
  // Handed on, it is somebody's to take: who, before for how long.
  const to = request.state !== "handed-over" ? ""
    : handedTo(request, readerId) ? "handed to you, "
      : `handed to ${request.handoverToName ?? "a colleague"}, `;
  return `${where} · ${to}waiting ${formatMinutes(waiting)}`;
}

function handedTo(request: DayBoardSlotRequest, readerId: string | null): boolean {
  return readerId !== null && request.handoverToUserId === readerId;
}

/** What comes next for a slot still to come: "setup 17:00 (4 h)", "setup from
 *  12:00, doors 18:00" once set-up has begun, or "doors 18:00 (5 h)" when
 *  nothing says when it begins. The set-up time is on the sheet's own clock,
 *  which names the weekday when it is not the doors' day. */
function nextMoment(slot: DayBoardSlot, nowMs: number, timeZone: string): string {
  const from = slot.setupFromMs ?? null;
  const doors = `doors ${formatWallTime(slot.startsAtMs, timeZone)}`;
  if (from === null) return `${doors} (${formatMinutes(minutesUntil(slot.startsAtMs, nowMs))})`;
  const setup = sheetClock(new Date(from).toISOString(), new Date(slot.startsAtMs).toISOString(), timeZone);
  return from > nowMs ? `setup ${setup} (${formatMinutes(minutesUntil(from, nowMs))})` : `setup from ${setup}, ${doors}`;
}

/** This hallkeeper's next action: an urgent request nobody owns first, then
 *  any unowned request or what a client wrote that nobody has opened, whichever
 *  has waited longer, then the slot nearest its next moment, then quiet.
 *  One that waits for the colleague it was handed to comes after those of the
 *  same urgency that the reader could take themselves, and never tells them
 *  to take it: an urgent one stands first on everybody's board as "URGENT",
 *  with whose it is to take.
 *  A request carries its label ("URGENT", "Take now", "Not taken yet" or "A
 *  client wrote") apart from its words, so the board can set the label in
 *  capitals of its own. */
export function deriveNextAction(
  lanes: readonly DayBoardLane[],
  unownedRail: readonly UnownedRequest[],
  nowMs: number,
  timeZone: string = venueTimeZone(),
): NextAction {
  const pressing = unownedRail.filter((item) => item.urgency === "now");
  const first = pressing.find((item) => item.forReader) ?? pressing[0]
    ?? unownedRail.find((item) => item.forReader) ?? unownedRail[0];
  if (first !== undefined) {
    const urgent = first.urgency === "now";
    const wrote = first.wrote ?? null;
    const label = urgent ? "URGENT" : wrote !== null ? "A client wrote" : first.forReader ? "Take now" : "Not taken yet";
    return {
      kind: "request", label, words: first.line, urgent, line: `${label}: ${first.line}`,
      bookingId: first.bookingId, requestId: first.id,
      ...(wrote === null ? {} : { onWall: wrote.onWall }),
    };
  }
  const order: Readonly<Record<DayBoardState, number>> = {
    exception: 0, imminent: 1, "guests-due": 2, "organisers-due": 3, live: 4, "clear-down": 5, scheduled: 6, done: 7,
  };
  const ranked = lanes
    // Of one room it speaks as the room's card does, except of a risk, which
    // is said whatever has it.
    .flatMap((lane) => lane.slots
      .filter((slot) => slot.state === "exception" || !besideCertain(slot, lane.slots))
      .map((slot) => ({ slot, room: lane.room.name })))
    .filter(({ slot }) => slot.state !== "done")
    .sort((a, b) => {
      const byState = order[a.slot.state] - order[b.slot.state];
      if (byState !== 0) return byState;
      // Of what is only scheduled, the one whose given time comes first: its
      // set-up, or its doors when nothing says when set-up begins.
      if (a.slot.state === "scheduled") return (a.slot.setupFromMs ?? a.slot.startsAtMs) - (b.slot.setupFromMs ?? b.slot.startsAtMs);
      return a.slot.setupStartsAtMs - b.slot.setupStartsAtMs;
    });
  const next = ranked[0];
  const quietly = (kind: NextActionKind, words: string, bookingId: string | null): NextAction => ({
    kind, label: null, words, urgent: false, line: words, bookingId, requestId: null,
  });
  if (next === undefined) return quietly("quiet", "Nothing scheduled.", null);
  const { slot, room } = next;
  if (slot.state === "scheduled") {
    return quietly("slot", `Next: ${room} · ${slot.title} · ${nextMoment(slot, nowMs, timeZone)}`, slot.bookingId);
  }
  return quietly("slot", `${room} · ${slot.countdown}`, slot.bookingId);
}

/** One visit of an event to a room: a booking, or bookings that overlap. */
interface Visit {
  readonly bookingIds: string[];
  /** When the last of its bookings ends. */
  endsAtMs: number;
  readonly phases: CalendarPhaseEntry[];
}

/**
 * Each booking's own phases, by booking id and sorted by start, from one
 * room's bookings (in order of start) and that room's phases.
 *
 * An event can use a room more than once in a day (a breakfast session and an
 * evening dinner), and each visit has a set-up and a running order of its own.
 * Bookings of one event that overlap (two options for one evening) are one
 * visit and share its phases; bookings that only touch are two. A phase is the
 * visit's it starts in, start included and end not. One that starts in none is
 * the next visit's to start, whatever it is called, and one after the last
 * visit stays with the last. So an event booked here once keeps every phase,
 * and no phase of an event booked here is left off every slot, which the
 * building's day would then count as a loose one (building-day.ts).
 *
 * This is the server's own reading: a booking moved in the Diary takes the
 * phases that start before it ends and in no other booking of its event in the
 * room (phaseMovesWithBooking, packages/api event-binding.ts), so a phase
 * between two visits goes with the later one.
 */
function phasesByBooking(
  bookings: readonly CalendarBookingEntry[],
  phases: readonly CalendarPhaseEntry[],
): ReadonlyMap<string, readonly CalendarPhaseEntry[]> {
  const visitsByEvent = new Map<string, Visit[]>();
  for (const booking of bookings) {
    if (booking.eventId === null) continue;
    const visits = visitsByEvent.get(booking.eventId) ?? [];
    visitsByEvent.set(booking.eventId, visits);
    const endsAtMs = Date.parse(booking.endsAt);
    const last = visits[visits.length - 1];
    if (last !== undefined && Date.parse(booking.startsAt) < last.endsAtMs) {
      last.bookingIds.push(booking.id);
      last.endsAtMs = Math.max(last.endsAtMs, endsAtMs);
    } else {
      visits.push({ bookingIds: [booking.id], endsAtMs, phases: [] });
    }
  }
  for (const phase of [...phases].sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt))) {
    const visits = visitsByEvent.get(phase.eventId) ?? [];
    const startsAtMs = Date.parse(phase.startsAt);
    // The first visit not over by then is the one it starts in, or the next to start.
    const visit = visits.find((candidate) => startsAtMs < candidate.endsAtMs) ?? visits[visits.length - 1];
    visit?.phases.push(phase);
  }
  return new Map([...visitsByEvent.values()].flat()
    .flatMap((visit) => visit.bookingIds.map((id) => [id, visit.phases] as const)));
}

export function deriveDayBoard(
  response: CalendarResponse,
  nowMs: number,
  timeZone: string = venueTimeZone(),
  /** Requests made against this venue's bookings. Optional: a board derived
   *  without them is exactly the board that existed before requests did. */
  requests: readonly DayBoardSlotRequest[] = [],
  /** What hallkeepers have seen in the rooms (S5). Optional for the same
   *  reason: without facts the board is the schedule alone. */
  observations: readonly DayBoardSlotObservation[] = [],
  /** The venue's day boundary hour (S8): a booking that runs for days counts
   *  its days on the board's day, as the heading does. Midnight by default. */
  dayBoundaryHour = 0,
  /** Who reads the board, so a request handed to them says so. Null where it
   *  is nobody in particular, as on the wall. */
  readerId: string | null = null,
): DayBoard {
  const requestsByBooking = groupRequestsByBooking(requests);
  const observationsByBooking = groupObservationsByBooking(observations);
  const bookings: CalendarBookingEntry[] = [];
  const phases: CalendarPhaseEntry[] = [];
  const titles = new Map<string, { readonly written: string; readonly shown: string }>();
  for (const entry of response.entries) {
    if (entry.entryType === "booking") {
      const shown = boardTitle(entry, timeZone);
      titles.set(entry.id, { written: entry.title, shown });
      if (isBoardWorthy(entry)) bookings.push({ ...entry, title: shown });
    } else {
      phases.push(entry);
    }
  }

  // Blocking turnaround conflicts flag BOTH slots of the pair; warnings ride
  // along as detail without escalating the state.
  const blockingByBooking = new Map<string, string>();
  const warningByBooking = new Map<string, string>();
  for (const conflict of response.conflicts.conflicts) {
    if (conflict.type !== "insufficient_turnaround") continue;
    const target = conflict.severity === "blocking" ? blockingByBooking : warningByBooking;
    // The server's words quote each booking by the title it was written under.
    const explanation = conflict.entryIds.reduce((words, entryId) => {
      const title = titles.get(entryId);
      return title === undefined ? words : words.replace(`"${title.written}"`, () => `"${title.shown}"`);
    }, conflict.explanation);
    for (const entryId of conflict.entryIds) {
      target.set(entryId, explanation);
    }
  }

  // An event spanning rooms: one slot per lane, each naming the others.
  const roomNameById = new Map(response.rooms.map((room) => [room.id, room.name]));
  const roomsByEvent = new Map<string, Set<string>>();
  for (const entry of bookings) {
    if (entry.eventId === null) continue;
    const set = roomsByEvent.get(entry.eventId) ?? new Set<string>();
    set.add(entry.spaceId);
    roomsByEvent.set(entry.eventId, set);
  }

  const sortedRooms = [...response.rooms].sort((a, b) => a.sortOrder - b.sortOrder);
  const lanes: DayBoardLane[] = sortedRooms.map((room) => {
    const entries = bookings
      .filter((entry) => entry.spaceId === room.id)
      .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));

    // Each booking's own phases, worked out once, so its setup start and its
    // running order can never differ.
    const ownPhases = phasesByBooking(entries, phases.filter((phase) => phase.spaceId === room.id));

    // Setup starts, per slot, so a clear-down can be cut short by the next.
    // The clear-down of the event's visit before is not this one's setup.
    const setupStarts = entries.map((entry) => {
      const startsAtMs = Date.parse(entry.startsAt);
      return (ownPhases.get(entry.id) ?? []).reduce(
        (earliest, candidate) => (clearsVisitBefore(candidate, startsAtMs) ? earliest : Math.min(earliest, Date.parse(candidate.startsAt))),
        startsAtMs,
      );
    });

    const slots = entries.map((entry, index) => {
      const startsAtMs = Date.parse(entry.startsAt);
      const endsAtMs = Date.parse(entry.endsAt);
      const setupStartsAtMs = setupStarts[index] ?? startsAtMs;
      // A viewing is a show-round (migration 0100): it leaves nothing to
      // clear, so it has no clear-down of its own.
      const turnaroundMinutes = entry.kind === "viewing"
        ? null
        : resolveTurnaroundMinutes(response.turnaroundRules, room.id, entry.eventType);
      // A clear-down runs until the setup of the next function: the first
      // whose doors open once this one has ended. A booking that opens while
      // this one still runs (another option for the evening, a talk or a room
      // block inside it) does not come after it: it has no turn-round from it
      // (below), and takes none of its clear-down. Nor does a viewing in
      // between (the conflict check says if it clashes).
      const nextSetup = setupStarts[entries.findIndex((later) => later.kind !== "viewing" && Date.parse(later.startsAt) >= endsAtMs)];
      const clearDownEndsAtMs = Math.max(
        endsAtMs,
        Math.min(
          endsAtMs + (turnaroundMinutes ?? 0) * MIN_MS,
          nextSetup === undefined ? Number.POSITIVE_INFINITY : nextSetup,
        ),
      );
      const segments: SlotSegments = { setupStartsAtMs, doorsAtMs: startsAtMs, endsAtMs, clearDownEndsAtMs, turnaroundMinutes };

      const setupFromMs = setupFrom(entry, ownPhases.get(entry.id) ?? [], turnaroundMinutes);

      const timed = deriveTimedState(segments, nowMs, timeZone, dayBoundaryHour, setupFromMs);
      const slotRequests = (requestsByBooking.get(entry.id) ?? []).filter(isOpenRequest);
      const requestSignal = deriveSlotRequestSignal(slotRequests, nowMs);
      const attention = deriveSlotAttention(slotRequests, nowMs);
      const blocking = blockingByBooking.get(entry.id);
      const timeRange = slotTimeRange(startsAtMs, endsAtMs, timeZone);
      const bookingLabel = entry.kind === "hold" || entry.kind === "viewing"
        ? bookingStateLabel(entry)
        : entry.kind === "internal_block" ? "House block" : "Confirmed booking";

      // What the room was last seen doing (S5): the latest fact by the
      // hallkeeper's own time, for this booking in this room.
      const observed = describeObserved(
        latestObservation(factsFor(observationsByBooking, entry.id, room.id)),
        timeZone,
      );

      // What this slot follows: of the bookings before it that have left the
      // room by the time its doors open, the one that left last, which leaves
      // the room as this setup finds it. A function follows the last
      // function, past any viewing in between, so a show-round never hides
      // the changeover between two functions; a viewing follows whatever
      // came before it. A booking still running when this one opens (a first
      // and second option on the same evening; an exhibition a talk sits
      // inside) has no changeover with it: neither a turn-round to dimension
      // nor a room to clear. So a talk inside a running exhibition has none,
      // the private view after that talk runs from the talk, and the dinner
      // after the exhibition from the exhibition. The doors, not the setup,
      // mark the cut: a setup that starts before the booking ahead of it has
      // ended is the short turn-round the board exists to show.
      let previous: (typeof entries)[number] | undefined;
      const earlier = entries.slice(0, index).filter((candidate) => entry.kind === "viewing" || candidate.kind !== "viewing");
      // On equal ends the earlier-starting booking holds the room: a closing
      // talk that ends with its exhibition leaves the exhibition's room.
      for (const candidate of earlier) {
        if (Date.parse(candidate.endsAt) > startsAtMs) continue;
        if (previous === undefined || Date.parse(candidate.endsAt) > Date.parse(previous.endsAt)) previous = candidate;
      }
      // A booking that took the room after that one left and runs on past this
      // one (an exhibition that opened after the breakfast, with a talk inside
      // it) is what this slot finds: it sits inside that booking, with no
      // changeover of its own. Only a booking that will happen holds another
      // inside it: a hold may not, so a hold is never one. Options are
      // alternatives at any hours, neither inside the other, and a confirmed
      // dinner under a longer option still has its own turn-round: each runs
      // from the booking before them.
      // Every booking under way by this one's doors counts, not only those the
      // read happens to list before it.
      if (previous !== undefined) {
        const left = Date.parse(previous.endsAt);
        const endsMs = Date.parse(entry.endsAt);
        const holds = entries.some((candidate) => candidate !== entry
          && candidate.kind !== "hold"
          && (entry.kind === "viewing" || candidate.kind !== "viewing")
          && Date.parse(candidate.startsAt) >= left && Date.parse(candidate.startsAt) <= startsAtMs
          && Date.parse(candidate.endsAt) > endsMs);
        if (holds) previous = undefined;
      }
      let gapBefore: LaneGap | null = null;
      let changeover: string | null = null;
      let changeoverFromMs: number | null = null;
      if (previous !== undefined) {
        const previousEnd = Date.parse(previous.endsAt);
        // The changeover is the one the function coming in needs, as the
        // venue's rules, the Diary and the server's check measure it. After a
        // viewing there is nothing to clear. Before one, which has no event
        // type and no changeover of its own, the room still needs the
        // previous function's changeover to be shown.
        const needed = previous.kind === "viewing"
          ? null
          : resolveTurnaroundMinutes(
            response.turnaroundRules,
            room.id,
            entry.kind === "viewing" ? previous.eventType : entry.eventType,
          );
        const minutes = Math.max(0, Math.round((setupStartsAtMs - previousEnd) / MIN_MS));
        gapBefore = { minutes, neededMinutes: needed, short: needed !== null && minutes < needed };
        // The booking before this one was seen and its room has not been
        // cleared: once that changeover no longer fits before this setup,
        // this slot is at risk. An unseen room raises nothing: no signal,
        // no exception.
        const previousSeen = latestObservation(factsFor(observationsByBooking, previous.id, room.id));
        if (needed !== null && previousSeen !== null && previousSeen.kind !== "cleaned" && nowMs < startsAtMs) {
          const riskFromMs = Math.max(previousEnd, setupStartsAtMs - needed * MIN_MS);
          if (nowMs >= riskFromMs) {
            // Once setup was due, "0 min until setup" says nothing: the
            // words name when it was due and when the doors open. With no
            // set-up of its own planned, the time counted is that to the doors.
            const untilSetup = minutesUntil(setupStartsAtMs, nowMs);
            changeover = untilSetup > 0
              ? `${previous.title} not yet cleared · ${formatMinutes(untilSetup)} until ${setupStartsAtMs < startsAtMs ? "setup" : "doors"}, ${formatMinutes(needed)} needed`
              : `${previous.title} not yet cleared · setup was due ${formatWallTime(setupStartsAtMs, timeZone)}, doors ${formatWallTime(startsAtMs, timeZone)}`;
          } else {
            changeoverFromMs = riskFromMs;
          }
        }
      }

      const linkedRooms = entry.eventId === null
        ? []
        : [...(roomsByEvent.get(entry.eventId) ?? [])]
          .filter((spaceId) => spaceId !== room.id)
          .map((spaceId) => roomNameById.get(spaceId) ?? "another room");

      const base = {
        bookingId: entry.id,
        roomId: room.id,
        eventId: entry.eventId,
        guestCount: statedGuestCount(entry.guestCount),
        clientName: entry.clientName ?? null,
        phases: ownPhases.get(entry.id) ?? [],
        title: entry.title,
        eventType: entry.eventType,
        kind: entry.kind,
        bookingLabel,
        startsAtMs,
        endsAtMs,
        setupStartsAtMs,
        setupFromMs,
        segments,
        timeRange,
        gapBefore,
        previousBookingId: gapBefore === null ? null : previous?.id ?? null,
        linkedRooms,
        requests: slotRequests,
        requestSignal,
        attention,
        observed,
      };

      const overrunFromMs = endsAtMs + OVERRUN_GRACE_MIN * MIN_MS;
      const seenInUse = observed !== null && observationMeansInUse(observed.kind);
      const underWay = timed.state === "live" || timed.state === "clear-down";

      let slot: DayBoardSlot;
      if (observed !== null && observationMeansOver(observed.kind)) {
        // Marked done by a hallkeeper (D3): faded ink, nothing left to tick.
        slot = {
          ...base,
          state: "done",
          underWay: false,
          stateLabel: observed.kind === "cleaned" ? "Cleaned" : "Done",
          tone: "faded",
          motion: "none",
          icon: "check",
          countdown: observed.line,
          exception: null,
          exceptionDetail: null,
          turnaroundWarning: null,
          nextBoundaryMs: null,
        };
      } else if (observed !== null && seenInUse && nowMs >= overrunFromMs) {
        // Seen in use, past its end, and nobody has marked it done: an
        // overrun (D3 urgent). Without a done signal there is no end; only a
        // done or cleaned tap resolves it.
        slot = {
          ...base,
          state: "exception",
          underWay: true,
          stateLabel: "Overrun",
          tone: "red",
          motion: "none",
          icon: "alert-triangle",
          countdown: `Overrun · ${formatMinutes(Math.floor((nowMs - endsAtMs) / MIN_MS))} past ${formatWallTime(endsAtMs, timeZone)}`,
          exception: "overrun",
          exceptionDetail: `${observed.line} · not marked done`,
          turnaroundWarning: null,
          nextBoundaryMs: null,
        };
      } else if (blocking !== undefined && timed.state !== "done") {
        slot = {
          ...base,
          state: "exception",
          underWay,
          stateLabel: "Changeover at risk",
          tone: "red",
          motion: "none",
          icon: "alert-triangle",
          // The verb says why, then where the room is in its day: a slab
          // that only read "Scheduled 14:20" under a red edge made the
          // reader open it to learn what was wrong.
          countdown: `Changeover at risk · ${timed.countdown}`,
          exception: "turnaround-at-risk",
          exceptionDetail: blocking,
          turnaroundWarning: null,
          nextBoundaryMs: timed.nextBoundaryMs,
        };
      } else if (changeover !== null && timed.state !== "done") {
        slot = {
          ...base,
          state: "exception",
          underWay,
          stateLabel: "Changeover at risk",
          tone: "red",
          motion: "none",
          icon: "alert-triangle",
          countdown: `Changeover at risk · ${timed.countdown}`,
          exception: "turnaround-at-risk",
          exceptionDetail: changeover,
          turnaroundWarning: null,
          nextBoundaryMs: timed.nextBoundaryMs,
        };
      } else {
        slot = {
          ...base,
          state: timed.state,
          underWay,
          stateLabel: timed.stateLabel,
          tone: timed.tone,
          motion: timed.motion,
          icon: timed.icon,
          countdown: timed.countdown,
          exception: null,
          exceptionDetail: null,
          turnaroundWarning: warningByBooking.get(entry.id) ?? null,
          // The next instant anything changes: the schedule's own boundary,
          // the overrun threshold while the room is seen in use, or the
          // moment a changeover becomes at risk.
          nextBoundaryMs: earliestBoundary(
            nowMs,
            timed.nextBoundaryMs,
            seenInUse ? overrunFromMs : null,
            changeoverFromMs,
          ),
        };
      }
      return slot;
    });
    return { room, slots };
  });

  const boundaries = lanes
    .flatMap((lane) => lane.slots.map((slot) => slot.nextBoundaryMs))
    .filter((ms): ms is number => ms !== null && ms > nowMs);
  const nextBoundaryMs = boundaries.length === 0 ? null : Math.min(...boundaries);

  const rail: UnownedRequest[] = requests
    .filter((request) => (request.clientWrote ?? null) !== null || (isOpenRequest(request) && unowned(request)))
    .map((request) => {
      const wrote = request.clientWrote ?? null;
      const roomName = request.roomId !== undefined
        ? roomNameById.get(request.roomId) ?? null
        : request.bookingId === null
          ? null
          : roomNameById.get(bookings.find((entry) => entry.id === request.bookingId)?.spaceId ?? "") ?? null;
      return {
        id: request.id,
        bookingId: request.bookingId,
        roomName,
        kind: request.kind,
        quantity: request.quantity,
        // What was urgent and is finished presses nobody now.
        urgency: isOpenRequest(request) ? request.urgency : "routine",
        state: request.state,
        ...(wrote === null
          ? {
            waitingSinceMs: waitingSinceMs(request),
            forReader: request.state !== "handed-over" || handedTo(request, readerId),
            line: unownedLine(request, roomName, nowMs, readerId),
          }
          // What a client wrote is anybody's to open, whoever had the request.
          : {
            waitingSinceMs: Date.parse(wrote.at),
            forReader: true,
            line: unheardLine(request, wrote, roomName, nowMs, false),
            wrote: { onWall: unheardLine(request, wrote, roomName, nowMs, true) },
          }),
      };
    })
    // Urgent first, then the longest wait: the order the panel says it keeps
    // and the one the day's sentence counts its longest wait by. "Soon" is not
    // a tier of its own, or a routine request asked for at 12:30 would sit
    // under one asked for "soon" at 13:40 while the sentence names its wait.
    .sort((a, b) => {
      const byUrgency = (a.urgency === "now" ? 0 : 1) - (b.urgency === "now" ? 0 : 1);
      return byUrgency !== 0 ? byUrgency : a.waitingSinceMs - b.waitingSinceMs;
    });

  return { lanes, nextBoundaryMs, unowned: rail, nextAction: deriveNextAction(lanes, rail, nowMs, timeZone) };
}
