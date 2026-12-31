import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent, ReactElement } from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import {
  addRotaDays,
  eventDisplayName,
  rotaInstant,
  rotaLocalDate,
  type BookingSeen,
  type BookingState,
  type ClientEventSchedule,
  type EventPhase,
  type EventPhaseGraph,
  type EventPhaseMove,
} from "@omnitwin/types";
import { ActivityStatus } from "../../shared/Activity.js";
import { ApiError } from "../../../api/client.js";
import { refusedByVenueRule } from "../../../api/confirm-rule.js";
import { transitionBooking } from "../../../api/diary.js";
import { getEventPhaseGraph } from "../../../api/events.js";
import { estimatePrice } from "../../../api/pricing.js";
import { proposeWindow } from "../../../api/when-window.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { useEditorStore } from "../../../stores/editor-store.js";
import { authRouteWithReturnTo } from "../../../lib/auth-return.js";
import { canReadInternalEventData } from "../../../lib/event-access.js";
import { CLIENT_SIDE_ROLES, DIARY_WRITE_ROLES, hasRole } from "../../../lib/role-capabilities.js";
import { useLinkedEvent } from "../../../hooks/use-linked-event.js";
import { useClientEventSchedule } from "../../../hooks/use-client-event-schedule.js";
import { useRoomDay } from "../../../hooks/use-room-day.js";
import { calendarKey, useCalendar } from "../../../pages/diary/hooks/useCalendar.js";
import { useDiaryLive } from "../../../pages/diary/hooks/useDiaryLive.js";
import {
  VENUE_TIME_ZONE,
  formatWallDay,
  formatWallTime,
  hourTicks,
  msToX,
  widthPx,
} from "../../../pages/diary/lib/board-time.js";
import { prefersReducedMotion } from "../../../lib/reduced-motion.js";
import { lastInputWasKeys, useEscapeLayer } from "../../../lib/planner-keys.js";
import { DRAG_THRESHOLD_PX } from "../../../lib/selection.js";
import { stepSpring, isSpringSettled, type SpringConfig, type SpringState } from "../../../lib/springs.js";
import {
  beginRibbonDrag,
  buildClientRibbonDay,
  buildRibbonDay,
  CLIENT_DRAFT_SLOT_ID,
  deriveRibbonHandles,
  dropRibbonDrag,
  eventBookingElsewhere,
  moveRibbonDrag,
  moveRibbonHandle,
  planRibbonPhases,
  ribbonStampedMarkers,
  typedRibbonDrag,
  type RibbonDay,
  type RibbonDrag,
  type RibbonDragMode,
  type RibbonDrop,
  type RibbonHandle,
  type RibbonHandles,
  type RibbonSlot,
} from "./when-ribbon-model.js";
import { parseWhenEntry } from "./when-ribbon-entry.js";
import {
  changeTakesItAway,
  phaseInputsFor,
  refusedChange,
  ribbonMoveLanded,
  ribbonMoveUnwritten,
  ribbonPhaseMove,
  ribbonSeen,
  bookingMoveLimitMs,
  saveRibbonMove,
  sendBookingMove,
  withinBound,
  type BookingMoveOutcome,
} from "./when-ribbon-phases.js";
import { formatPrice, priceWindowFor } from "./when-ribbon-price.js";
import { createSnapTick, readTickPreference, writeTickPreference } from "../../../lib/sound-registry.js";
import { RIBBON_COPY, type BookingChange } from "./when-ribbon-copy.js";
import "./when-ribbon.css";

// ---------------------------------------------------------------------------
// The When ribbon (Day Board S2; goal 19 S6) — the plan's booking as a
// draggable gilt ingot over its room's day strip.
//
// LAW: times are set through the Diary booking — the ribbon writes ONE
// booking PATCH (idempotent command path) that says what the person saw, and
// re-reads GET /calendar; it never keeps its own time store. The bar is the
// event's booking in the plan's own room, and no other room's. Goal 19 S6
// adds the client's side of the same law: their ribbon is built from the
// anonymised room day and writes ONE proposed-window PUT, which the house
// holds and the office confirms; typed natural entry ("12-4pm", "7 till
// 11") lands on the same drop path as a drag; the office's phase handles
// write event phases; the
// price line is the venue's own estimate, recomputed as the window moves.
//
// Feel: the ingot tracks the pointer 1:1 (never gated behind reduced
// motion); 15-minute snapping lives on a landing shadow, not on the
// grabbed bar (hard mid-drag snapping reads as magnetism); the release
// spring-settles onto the snapped span like a drawer (goal 01 §5). Ink
// ghosts are walls (DB truth) — the bar compresses against them with a
// rubber offset and bounces back. Turnaround buffers are hatched guidance
// you can push through — the team judges. Ink moves keep the confirm step:
// ink resists. Every sound is opt-in: the snap tick is off until asked for.
// ---------------------------------------------------------------------------

const DAY_MS = 24 * 60 * 60_000;
const HOUR_MS = 3_600_000;
const MINUTE_MS = 60_000;
/** Where a client's bar rests before any proposal, when the event has no planned window yet. */
const DEFAULT_WINDOW_MS = 5 * HOUR_MS;
const DEFAULT_EVENING_MINUTE = 18 * 60;
/** How long the window must rest before the venue is asked for a price. */
const PRICE_DEBOUNCE_MS = 350;
/** How long a line that has just opened takes no pointer's press, and how long
 *  at least the line keeps its place after an answer by the pointer: the reach
 *  of a double click's second press. */
const SAY_SETTLE_MS = 500;
/** Release / magnetise (goal 01 §5): mass 2, stiffness 200, damping 24, folded per unit mass. Snaps home like a drawer. */
const INGOT_SETTLE: SpringConfig = { stiffness: 100, damping: 12 };
/** The bounce off a confirmed wall — the same drawer, underdamped so the wall is felt. */
const INGOT_BOUNCE: SpringConfig = { stiffness: 100, damping: 7 };
const EMPTY_PHASES: readonly EventPhase[] = [];
const INNER_HANDLES: readonly RibbonHandle[] = ["doors", "live", "clear-down"];
/** How long a read of the event's phases may take before the markers are let
 *  go with the phases last read (the read itself is not dropped: its answer is
 *  taken when it comes, if no newer read began). */
const PHASE_READ_TIMEOUT_MS = 5_000;
/** How long a write request the ribbon has sent (a phase save; the booking's
 *  own move or Undo once it goes by REST) is waited for before it is aborted
 *  and counted as unanswered. A healthy write answers in well under a second;
 *  one queued behind another writer of the same event (a Diary move, a
 *  colleague's save: transactions of milliseconds under the event's row lock)
 *  or on a slow venue connection, in a few. Ten seconds is past all of those,
 *  twice the read's bound, and short enough that the person is never left
 *  long without controls: the API sets no limit of its own short of a minute.
 *  A booking move sent on the Diary's live channel first waits the channel's
 *  own time for an ack, then gets this whole bound for its REST retry
 *  (bookingMoveLimitMs: 21 seconds at most in all). */
const WRITE_TIMEOUT_MS = 10_000;
/** How long to wait before reading again phases that are not known and could
 *  not be read (a touch of a marker reads them at once). */
const PHASE_REREAD_DELAY_MS = 5_000;
/** How long to wait before reading the calendar again while a booking write
 *  that got no answer is still to be told (no read of the calendar being out). */
const CALENDAR_REREAD_DELAY_MS = 5_000;

/** The one write in hand at a time: a phase save, the read that follows one
 *  that was refused or got no answer, the booking's own move or Undo, or a
 *  read of the phases (after the booking moved, or of phases not known). */
type PhaseWork = "saving" | "checking" | "moving" | "reading" | "confirming";

/** What the first calendar read after a question tells, by the kind of write
 *  it follows:
 *  - a booking move that got no answer: at the time asked, it moved; at the
 *    time before, it did not; anywhere else (someone else moved it) nothing is
 *    said;
 *  - a confirmation refused or not answered: the booking confirmed there, it
 *    is confirmed at the time the read shows; still provisional, the
 *    confirmation did not go through;
 *  - a phase save refused because the booking moved: nothing is said, the
 *    bar goes where the booking is;
 *  - a move, an Undo or a confirmation refused because the booking was changed
 *    since it was read here (`refused`): what it says was said at the refusal;
 *    should the bar then show another of the event's bookings, that is said;
 *  - the ribbon's own answered move: nothing is said; the bar, its notice and
 *    Undo and the phases are judged by that read;
 *  - the ribbon's own answered confirmation: nothing is said; the booking
 *    counts as confirmed until that read. */
type CalendarTell =
  | {
      readonly kind: "move";
      readonly asked: { readonly startMs: number; readonly endMs: number };
      /** Where the bar stood when the move was made. */
      readonly previous: { readonly startMs: number; readonly endMs: number };
      /** What a landed move says, with its Undo; none for an Undo. */
      readonly landed: Notice | null;
      /** The write itself: a read that shows it landed tells it as made. */
      readonly write: OwnWrite;
    }
  /** A confirmation refused or not answered (answered: false), or answered
   *  with no time it can read (answered: true): the read names the time it
   *  shows the booking confirmed at; still provisional, the first says the
   *  confirmation did not go through, the second nothing. */
  | { readonly kind: "confirm"; readonly answered: boolean }
  | { readonly kind: "booking-moved"; readonly refused?: { readonly change: BookingChange; readonly asked: "move" | "confirm" } }
  | { readonly kind: "answered" };

/** A write whose outcome only the calendar can tell, until the first read that
 *  set out after it lands (CalendarTell). A read in which the booking is not
 *  live on this event in this room (released, or moved to another) closes the
 *  question, once the widened search has finished when the room has no live
 *  booking of the event left: the ribbon then shows what it shows for a plan
 *  with no booking. Nothing is said of the write; but after a refusal or an
 *  untold confirmation, a bar that has gone to another of the event's bookings
 *  says so, since the same question could be asked there, word for word, of
 *  the wrong booking. Until such a read lands the question stays open,
 *  "Refreshing event times…" stays up, the calendar is read again, and nothing
 *  is said of the write. */
interface MoveCheck {
  /** The booking the write was about. */
  readonly bookingId: string;
  readonly tell: CalendarTell;
  /** The number of the latest calendar read to have set out when the question
   *  opened: only a read with a higher number tells it (one begun before the
   *  write may land after it, with the booking where it stood). Counted, not
   *  timed, so a device clock set back or forward does not change which read
   *  may tell it. Whether a read is recent enough to be shown at all is still
   *  the calendar hook's own rule, and that one goes by the clock. */
  readonly openedAfterRead: number;
  /** A phase save was refused while this question was open because the
   *  booking has moved: the bar is held, as after that refusal on its own,
   *  until the question is told. */
  readonly bookingMoved?: boolean;
}

/** Rubber compression: asymptotic give, never a hard visual stop. */
function rubberPx(overshootPx: number): number {
  return overshootPx / (1 + Math.abs(overshootPx) / 36);
}

type RibbonVariant =
  | {
      readonly kind: "office";
      readonly eventId: string;
      readonly venueId: string;
      readonly timeZone: string;
      readonly guestCount: number | null;
      readonly phases: readonly EventPhase[];
    }
  | {
      readonly kind: "client";
      readonly eventId: string;
      readonly spaceId: string;
      readonly timeZone: string;
    };

interface PointerSession {
  readonly pointerId: number;
  /** Where a pull of no length would have been pressed: the press, less the
   *  offset the bar was taken at. */
  readonly startClientX: number;
  /** Where the pointer was pressed, from which its travel is measured. */
  readonly pressClientX: number;
  readonly mode: RibbonDragMode;
  /** Where a press that travels no further than a tap leaves the bar: the drop
   *  it was settling onto when it was taken, an end where it was taken at
   *  hours held from the keys (`endFromHold`: it then goes home, and nothing is
   *  sent), or nothing (where the booking is). */
  readonly heading: RibbonDrag | null;
  /** The hour held from the keys at which an end was taken. */
  readonly endFromHold: RibbonDrag | null;
}

interface HandleSession {
  readonly pointerId: number;
  readonly startClientX: number;
  readonly handle: RibbonHandle;
  readonly origin: RibbonHandles;
  /** The markers' draft as it stood at the press (a nudge from the keyboard,
   *  or the markers kept for the line that asks for Doors), or none: a press
   *  that moves nothing leaves it as it was. */
  readonly before: RibbonHandles | null;
}

interface PendingCommit {
  readonly startsAt: string;
  readonly endsAt: string;
  readonly warning: string | null;
  /** What a typed entry had to assume, echoed beside the question. */
  readonly assumptions: readonly string[];
  /** The one of them that says a second time ("7 for 7:30") is left out: the
   *  question says it aloud too. */
  readonly leftOut?: string;
  /** The assumptions as they are true once it is sent, where that differs. */
  readonly onceSent?: readonly string[];
  /** The pointer carried the whole bar there: answered no, it slides home from
   *  there. A time from the keys, a typed one or an Undo is put back at once. */
  readonly carried?: boolean;
}

/** The question about a move, kept two ways and written only together. The
 *  first is the question drawn: the state the render reads. The second is the
 *  question asked: the one the next render draws, which the ribbon may read
 *  and cannot write. So a question counts as asked from the moment it is asked
 *  (a press of the bar in the moment before it is drawn takes nothing), and
 *  for no longer than it stands: closed, drawn or not, it leaves no mark that
 *  could hold the bar. */
function useAskedQuestion(): readonly [
  drawn: PendingCommit | null,
  asked: { readonly current: PendingCommit | null },
  setQuestion: (next: PendingCommit | null) => void,
] {
  const [drawn, setDrawn] = useState<PendingCommit | null>(null);
  const asked = useRef<PendingCommit | null>(null);
  const setQuestion = useCallback((next: PendingCommit | null) => {
    asked.current = next;
    setDrawn(next);
  }, []);
  return [drawn, asked, setQuestion];
}

/** What Undo puts back: the booking that was moved, the room it is in, the
 *  span it was moved to, and where the bar stood before the move. */
interface UndoState {
  readonly bookingId: string;
  readonly spaceId: string;
  readonly movedTo: { readonly startMs: number; readonly endMs: number };
  readonly back: { readonly startsAt: string; readonly endsAt: string };
  /** The booking was provisional when it was moved: an Undo after it has
   *  been confirmed since asks first, as any move of a confirmed time does. */
  readonly provisional: boolean;
}

/** What a sentence about the booking is true of: the booking; where it stood
 *  as the sentence says (its room and span), or null when it is true wherever
 *  the bar shows the booking; and whether it is true only while the booking is
 *  provisional. A sentence that says only that a change was not recorded
 *  speaks of the change, not of where a booking stands: it carries none of
 *  this, and stays until the next sentence, or until a bar returns after
 *  there has been none. */
interface NoticeAbout {
  readonly bookingId: string;
  readonly place: { readonly spaceId: string; readonly startMs: number; readonly endMs: number } | null;
  readonly whileProvisional: boolean;
}

/** A sentence about one booking at one place. */
function noticeAbout(
  bookingId: string,
  spaceId: string,
  span: { readonly startMs: number; readonly endMs: number },
  whileProvisional = false,
): NoticeAbout {
  return { bookingId, place: { spaceId, startMs: span.startMs, endMs: span.endMs }, whileProvisional };
}

/** What a refused move or Undo of the booking says. A slot taken by someone
 *  else says so (for a move). Otherwise the longer sentence, that the booking
 *  keeps its previous time, only where that is known (`previous`, where the
 *  bar stood): not once a calendar read has landed since the write went out
 *  (it may show the booking elsewhere); there the first sentence alone. Only
 *  the longer sentence is tied to the booking: the two short ones stay when
 *  the bar comes to show another (the event's other option). A booking that
 *  has left the Diary is not refused here: that is told as a change made since
 *  the person saw it (refusedChange). */
function refusedNotice(code: string, previous: NoticeAbout | null, slotTakenSays: boolean): Notice {
  if (slotTakenSays && (code === "INK_SLOT_TAKEN" || code === "BOOKING_STATE_CHANGED")) {
    return { kind: "error", text: RIBBON_COPY.slotTaken };
  }
  if (previous === null) return { kind: "error", text: RIBBON_COPY.moveNotRecorded };
  return { kind: "error", text: RIBBON_COPY.moveFailed, about: previous };
}

type Notice =
  | {
    readonly kind: "warning" | "error" | "hint";
    readonly text: string;
    readonly about?: NoticeAbout;
    /** The Diary refused a write because the booking has gone from this room
     *  (to another room, out of the Diary, or onto another event): said, too,
     *  beside the note that takes the bar's place once a read shows it gone,
     *  until a booking stands on the bar again. */
    readonly gone?: boolean;
    /** A refusal's first sentence alone (what happened), said in its place
     *  while a time typed meanwhile is said to have been set aside: that
     *  sentence then gives the one thing to do. */
    readonly said?: string;
  }
  /** A move told as made ("Moved to …", the client's "Proposed …"), with the
   *  warning it carried after it, and the office's Undo. The Undo, and this
   *  notice with it, stand while the booking stands exactly where it was
   *  moved to. */
  | { readonly kind: "moved"; readonly text: string; readonly warned: boolean; readonly undo: UndoState | null; readonly about?: NoticeAbout };

/** The keys the bar and the markers keep whenever they hold the focus. Those
 *  that mean nothing there do nothing; every other key stays the planner's. */
const RIBBON_KEYS: ReadonlySet<string> = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown"]);

function isDisabled(element: HTMLElement): boolean {
  return (element instanceof HTMLButtonElement || element instanceof HTMLInputElement) && element.disabled;
}

/** Where a question opened from the keys puts the focus: "Move it" (a move
 *  has its Undo); "Leave it" for a client's proposal and "Not yet" for a
 *  confirmation (neither has one); "Leave it" for the line that asks for
 *  Doors (it stores nothing). */
const QUESTION_FOCUS: Readonly<Record<"move" | "propose" | "confirm" | "doors", string>> = {
  move: '[data-testid="when-ribbon-confirm"] > button',
  propose: '[data-testid="when-ribbon-confirm"] > button:last-of-type',
  confirm: '[data-testid="when-ribbon-confirm-time"] > button:last-of-type',
  doors: '[data-testid="when-ribbon-doors"] > button:last-of-type',
};

/** A question opened from the keys: the answer it gives them to. That answer
 *  is never disabled while such a question can open: "Move it" waits only
 *  while a write is out or the bar is held, and then nothing on the keys asks;
 *  the other three are never disabled. */
interface QuestionForKeys {
  readonly on: keyof typeof QUESTION_FOCUS;
}

/** The answer of the line's question that takes the keys, if it stands and can. */
function answerTakingKeys(line: HTMLElement | null, asked: QuestionForKeys): HTMLButtonElement | null {
  const answer = line?.querySelector<HTMLButtonElement>(QUESTION_FOCUS[asked.on]) ?? null;
  return answer === null || answer.disabled ? null : answer;
}

/** The words of the question a move asks before it goes: the client's
 *  proposal to the office, or the office's move of a confirmed booking. */
function moveQuestionCopy(kind: RibbonVariant["kind"]): { readonly question: (range: string) => string; readonly yes: string; readonly no: string } {
  return kind === "client"
    ? { question: RIBBON_COPY.proposeConfirm, yes: RIBBON_COPY.proposeYes, no: RIBBON_COPY.proposeNo }
    : { question: RIBBON_COPY.inkConfirm, yes: RIBBON_COPY.inkConfirmYes, no: RIBBON_COPY.inkConfirmNo };
}

/** Whether hours alone tell a time on the day drawn: a client's stands wholly
 *  on it. The office's starts there: its evenings often end after midnight. */
function hoursTell(kind: RibbonVariant["kind"], drawn: RibbonDay["range"], startMs: number, endMs: number): boolean {
  return startMs >= drawn.fromMs && startMs < drawn.toMs && (kind === "office" || endMs <= drawn.toMs);
}

/** A time's hours, with its day where they alone do not tell it. */
function rangeFrom(kind: RibbonVariant["kind"], drawn: RibbonDay["range"], startMs: number, endMs: number, timeZone: string): string {
  const hours = rangeLabel(startMs, endMs, timeZone);
  if (hoursTell(kind, drawn, startMs, endMs)) return hours;
  const [first, last] = [formatWallDay(startMs, timeZone), formatWallDay(endMs - 1, timeZone)];
  return first === last ? `${first}, ${hours}` : `${first}, ${formatWallTime(startMs, timeZone)} – ${last}, ${formatWallTime(endMs, timeZone)}`;
}

/** The question about one move. A client is told too that the other day's
 *  bookings are not on the strip; the office's calendar has them, and warns. */
function moveQuestion(kind: RibbonVariant["kind"], asked: PendingCommit, drawn: RibbonDay["range"], timeZone: string): string {
  const [startMs, endMs] = [Date.parse(asked.startsAt), Date.parse(asked.endsAt)];
  const question = moveQuestionCopy(kind).question(rangeFrom(kind, drawn, startMs, endMs, timeZone));
  if (kind === "office" || hoursTell(kind, drawn, startMs, endMs)) return question;
  const other = startMs >= drawn.fromMs && startMs < drawn.toMs ? endMs - 1 : startMs;
  return `${question} ${RIBBON_COPY.dayNotShown(formatWallDay(other, timeZone))}`;
}

/** That question as a screen reader is given it: with what a typed time leaves out. */
function moveQuestionSaid(kind: RibbonVariant["kind"], asked: PendingCommit, drawn: RibbonDay["range"], timeZone: string): string {
  const question = moveQuestion(kind, asked, drawn, timeZone);
  return asked.leftOut === undefined ? question : `${question} ${asked.leftOut}.`;
}

/** Whether a button's click came from the keys. A click Enter or Space gives
 *  (or an assistive tool that presses the button) counts no presses of a
 *  pointer, so its `detail` is 0; a screen reader's press in Firefox counts
 *  one but names no kind of pointer; and a press that tells neither way
 *  follows the last input the planner heard. A press of a mouse, a finger or
 *  a pen counts at least one and names its pointer. */
function pressedFromKeys(event: ReactMouseEvent<HTMLButtonElement>): boolean {
  const native = event.nativeEvent;
  return event.detail === 0 || ("pointerType" in native && native.pointerType === "") || lastInputWasKeys();
}

/** One booking at one span in one room: what the holds, the phases' reads and
 *  the Undo offer are keyed by. */
function bookingKeyOf(bookingId: string, span: { readonly startMs: number; readonly endMs: number }, spaceId: string): string {
  return `${bookingId}|${String(span.startMs)}|${String(span.endMs)}|${spaceId}`;
}

/** The room the ribbon's own answered move leaves the booking in, as far as
 *  this planner has read: the room of the latest calendar read that shows the
 *  booking on the bar. The move began with the booking on the bar, so a read
 *  that no longer shows it there has found it gone from the plan's room (a
 *  colleague moved it to another room, or it was released): its room is then
 *  not known (""), and a read that shows it back here reads its phases again,
 *  since they may have moved with it while it was away. */
function roomAsRead(
  latest: { readonly self: { readonly id: string }; readonly spaceId: string } | null,
  bookingId: string,
): string {
  return latest !== null && latest.self.id === bookingId ? latest.spaceId : "";
}

/** For a ribbon with no calendar of its own (the client's): no read has set out. */
const noCalendarRead = (): number => 0;

type PriceLine =
  | { readonly kind: "idle" }
  | { readonly kind: "working" }
  | { readonly kind: "ready"; readonly text: string }
  | { readonly kind: "note"; readonly text: string };

function rangeLabel(startMs: number, endMs: number, timeZone: string = VENUE_TIME_ZONE): string {
  return `${formatWallTime(startMs, timeZone)} – ${formatWallTime(endMs, timeZone)}`;
}

function iso(ms: number): string {
  return new Date(ms).toISOString();
}

/** What a confirmation came to: confirmed, with the booking's span as the
 *  Diary's answer holds it (null when the answer holds no time that can be
 *  read); refused because the booking was changed after it was read here
 *  (what the refusal says changed, and the booking as it stands); refused
 *  because it has not all that the venue asks for first (`why`: the Diary's own
 *  sentence, which says what is missing and where to go); or untold (refused
 *  otherwise, failed, or not answered in time). */
type ConfirmAnswer =
  | { readonly kind: "confirmed"; readonly span: AnsweredSpan | null }
  | { readonly kind: "changed"; readonly change: BookingChange }
  | { readonly kind: "not-ready"; readonly why: string }
  | { readonly kind: "untold" };

interface AnsweredSpan {
  readonly spaceId: string;
  readonly startMs: number;
  readonly endMs: number;
}

/** A booking's hours, as the bar draws them. */
interface BarSpan {
  readonly startMs: number;
  readonly endMs: number;
}

/** One of the bar's own moves or Undos: its booking, where the bar stood when
 *  it was sent (where a refused write, or one that never landed, leaves the
 *  booking) and the place it asked for. Sent while an earlier one of the same
 *  booking was still untold (no answer, and no read yet), it goes from where
 *  the bar fell back to, and the earlier one may have landed: that one's
 *  places are kept with it (`earlier`). */
interface OwnWrite {
  readonly bookingId: string;
  readonly from: BarSpan;
  readonly to: BarSpan;
  readonly earlier: readonly BarSpan[];
}

/** A time typed and pressed while it could not go: the booking on the bar and
 *  its hours as the bar drew them, and what the person knows of where the
 *  booking stands since (knownPlaces). `at` is the bar as drawn at the press,
 *  until one of the person's own writes below is told as made (its answer said
 *  so, or a read showed the booking where it asked): then where that write put
 *  it. `writes` are the bar's own moves and Undos of the booking not told as
 *  made, oldest first: the one no read had yet told at the press (out,
 *  untold, or refused with the read after the refusal owed), and each one sent
 *  since; each counts where it went from and asked for, with the places of an
 *  untold earlier one it was sent after. A write told as made takes the place
 *  of `at` and of every write before it. Found back at one of these places,
 *  the booking stands where the person last saw it drawn, was told it stood,
 *  or sent it, and nothing new is said of where it stands. */
interface TypedPress {
  readonly bookingId: string;
  readonly startMs: number;
  readonly endMs: number;
  readonly at: BarSpan;
  readonly writes: readonly OwnWrite[];
}

/** The same press, knowing too one of the bar's own writes. */
function knowingOwnWrite<T extends TypedPress>(press: T, write: OwnWrite): T {
  return { ...press, writes: [...press.writes, write] };
}

/** The same press once one of its writes is told as made: the booking stood
 *  where that write put it, which the person now knows, and where it and the
 *  writes before it went from no longer counts. A write the press does not
 *  hold (told before the press, or of another booking) changes nothing. */
function knowingMade<T extends TypedPress>(press: T, write: OwnWrite): T {
  const made = press.writes.indexOf(write);
  return made < 0 ? press : { ...press, at: write.to, writes: press.writes.slice(made + 1) };
}

/** Every place the person knows the booking of a press to stand (TypedPress). */
function knownPlaces(press: TypedPress): readonly BarSpan[] {
  return [press.at, ...press.writes.flatMap((write) => [...write.earlier, write.from, write.to])];
}

/** Whether a read finds the booking of a press somewhere the person does not
 *  know it to be, or not on the bar at all (gone from this room, released,
 *  or another of the event's bookings in its place): something happened to it
 *  that they were not shown. */
function foundUnknown(press: TypedPress, read: RibbonSlot | null): boolean {
  if (read === null || read.id !== press.bookingId) return true;
  return !knownPlaces(press).some((place) => place.startMs === read.startMs && place.endMs === read.endMs);
}

/** Where a booking in an answer stands (its room and span), or null when that
 *  cannot be read. */
function answeredSpan(booking: { readonly spaceId: string; readonly startsAt: string; readonly endsAt: string }): AnsweredSpan | null {
  const startMs = Date.parse(booking.startsAt);
  const endMs = Date.parse(booking.endsAt);
  const readable = booking.spaceId !== "" && Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs;
  return readable ? { spaceId: booking.spaceId, startMs, endMs } : null;
}

/** One key per gesture: a retry of the same proposal is the same proposal. */
function newGestureKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const hex = (): string => Math.floor(Math.random() * 0x10000).toString(16).padStart(4, "0");
  return `${hex()}${hex()}-${hex()}-4${hex().slice(1)}-a${hex().slice(1)}-${hex()}${hex()}${hex()}`;
}

/** This evening at six on the venue's clock, or tomorrow's if that has passed. */
function eveningStart(nowMs: number, timeZone: string): number {
  const date = rotaLocalDate(nowMs, timeZone);
  const today = rotaInstant(date, DEFAULT_EVENING_MINUTE, timeZone);
  return today > nowMs ? today : rotaInstant(addRotaDays(date, 1), DEFAULT_EVENING_MINUTE, timeZone);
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

function handleLabel(handle: RibbonHandle): string {
  switch (handle) {
    case "setup-start": return RIBBON_COPY.handleSetup;
    case "doors": return RIBBON_COPY.handleDoors;
    case "live": return RIBBON_COPY.handleLive;
    case "clear-down": return RIBBON_COPY.handleClearDown;
    case "end": return RIBBON_COPY.handleEnd;
  }
}

/** "Setup 17:00 · Doors 18:00 · Live 18:30 · Clear-down 22:00 · Ends 23:00" */
function handleLegend(handles: RibbonHandles, timeZone: string): string {
  const all: readonly RibbonHandle[] = ["setup-start", "doors", "live", "clear-down", "end"];
  return all.map((handle) => `${handleLabel(handle)} ${formatWallTime(handleValue(handles, handle), timeZone)}`).join(" · ");
}

/** Whether a marker the person can move (Doors, Live, Clear-down) stands elsewhere than saved. */
function movedInnerMarker(next: RibbonHandles, saved: RibbonHandles): boolean {
  return next.doorsMs !== saved.doorsMs || next.liveMs !== saved.liveMs || next.clearDownMs !== saved.clearDownMs;
}

export function WhenRibbon(): ReactElement | null {
  const auth = useAuthStore();
  if (canReadInternalEventData(auth)) return <VenueWhenRibbon />;
  if (!auth.isLoading && auth.isAuthenticated && hasRole(CLIENT_SIDE_ROLES, auth.user?.role)) return <ClientWhenRibbon key={auth.user?.id} />;
  return null;
}

function VenueWhenRibbon(): ReactElement | null {
  const [searchParams] = useSearchParams();
  const eventId = searchParams.get("eventId");
  // The room the open plan is laid out in: the bar is the event's booking in
  // that room and no other, so a move made here never lands on the event's
  // booking in another room. Nothing is shown until the plan's room is known.
  const roomId = useEditorStore((state) => state.spaceId);
  const linked = useLinkedEvent();
  const user = useAuthStore((state) => state.user);
  // Moving the booking is a Diary write (a booking update), whoever does it.
  const writable = hasRole(DIARY_WRITE_ROLES, user?.role);
  const venueId = linked.graph?.event.venueId ?? null;
  const eventStartsAt = linked.graph?.event.startsAt ?? null;
  const guestCount = linked.graph?.event.guestCount ?? null;
  const phases = linked.graph?.phases ?? EMPTY_PHASES;
  const anchorMs = useMemo(
    () => (eventStartsAt !== null ? Date.parse(eventStartsAt) : Date.now()),
    [eventStartsAt],
  );
  // The booking is found by scanning calendar entries for the plan's
  // eventId (no lookup endpoint exists) — a ±7 day room-agnostic window
  // around the event, widened once to ±90 before concluding "not in the
  // Diary" (the booking may have been moved well away from the event's
  // seeded date). The width belongs to the event it was set for: another
  // event is searched over its own week first.
  const [width, setWidth] = useState<{ readonly eventId: string | null; readonly days: number }>({ eventId, days: 7 });
  const windowDays = width.eventId === eventId ? width.days : 7;
  const range = useMemo(
    () => ({
      // The view tag is descriptive only here — this is a search window, not
      // a board layout; nothing shifts or titles it.
      view: "week" as const,
      fromMs: anchorMs - windowDays * DAY_MS,
      toMs: anchorMs + windowDays * DAY_MS,
    }),
    [anchorMs, windowDays],
  );
  const { data, status, isRefreshing, refetch, readNumber, latestReadNumber, refreshFailedAtMs } = useCalendar(venueId, range);
  useDiaryLive(venueId !== null, refetch);
  // The bar keeps the booking it shows from read to read while that booking
  // is live on the event in this room (an event may hold several here),
  // whoever moved it. Only a new read builds the day: the day's identity is
  // what clears the bar's optimistic span.
  // A range's own read is one that set out after the search came to that
  // range: the hook may show at once a read kept from an earlier visit, from
  // before the booking moved. This is the number of the latest read to have
  // set out when the range last changed.
  const searchKey = calendarKey(venueId, range);
  const [searched, setSearched] = useState({ key: searchKey, afterRead: 0 });
  let searchedAfterRead = searched.afterRead;
  if (searched.key !== searchKey) {
    searchedAfterRead = latestReadNumber();
    setSearched({ key: searchKey, afterRead: searchedAfterRead });
  }
  const ownRead = data !== null && readNumber !== null && readNumber > searchedAfterRead;
  // Whichever way the search changes, a bar on screen stays, held, until the
  // range now searched has its own read. When a narrow read does not hold the
  // booking on the bar (put off past the week, moved to another room, or
  // released), the bar stays as it is, held, and the search widens: only the
  // widened read decides. There the bar follows its booking while it stays in
  // this room; without it, it goes to the event's other booking in this room,
  // as after a release. What is kept belongs to its event and its room.
  const shownRef = useRef<{ readonly eventId: string; readonly roomId: string; readonly bookingId: string | null; readonly day: RibbonDay | null } | null>(null);
  const { day, holdingBar, widen } = useMemo(() => {
    const kept = shownRef.current !== null && shownRef.current.eventId === eventId && shownRef.current.roomId === roomId ? shownRef.current : null;
    const shown = kept?.day ?? null;
    const keep = kept?.bookingId ?? null;
    if (shown !== null && !ownRead) return { day: shown, holdingBar: true, widen: false };
    const built = data === null || eventId === null || roomId === null ? null : buildRibbonDay(data, eventId, roomId, keep);
    const narrow = windowDays === 7 && ownRead;
    if (narrow && shown !== null && built?.self.id !== keep) return { day: shown, holdingBar: true, widen: true };
    if (eventId !== null && roomId !== null) shownRef.current = { eventId, roomId, bookingId: built?.self.id ?? keep, day: built };
    return { day: built, holdingBar: false, widen: narrow && built === null };
  }, [data, eventId, ownRead, roomId, windowDays]);
  // With no booking of the event in this room, where it is booked elsewhere:
  // the room and day, said in the note.
  const elsewhere = day === null && data !== null && eventId !== null && roomId !== null
    ? eventBookingElsewhere(data, eventId, roomId)
    : null;
  const bookedElsewhere = elsewhere === null
    ? null
    : RIBBON_COPY.elsewhere(elsewhere.room, formatWallDay(elsewhere.startMs, VENUE_TIME_ZONE), elsewhere.more);
  useEffect(() => {
    if (widen) setWidth({ eventId, days: 90 });
  }, [eventId, widen]);
  // Once the booking is inside the narrow window again, the search goes back to it.
  useEffect(() => {
    if (windowDays !== 90 || data === null || day === null || holdingBar) return;
    if (day.self.startMs >= anchorMs - 7 * DAY_MS && day.self.endMs <= anchorMs + 7 * DAY_MS) setWidth({ eventId, days: 7 });
  }, [anchorMs, data, day, eventId, holdingBar, windowDays]);
  // useCalendar retains the previous response while a new range starts. An
  // empty narrow response cannot establish that the expanded search is empty,
  // nor can a read kept from an earlier visit to the expanded range.
  const expandedSearchComplete = windowDays === 90 && ownRead &&
    data.venueId === venueId &&
    Date.parse(data.range.from) === range.fromMs &&
    Date.parse(data.range.to) === range.toMs;
  const searching = day === null && status !== "error" && !expandedSearchComplete;
  const variant = useMemo<RibbonVariant | null>(
    () => (eventId === null || venueId === null
      ? null
      : { kind: "office", eventId, venueId, timeZone: VENUE_TIME_ZONE, guestCount, phases }),
    [eventId, venueId, guestCount, phases],
  );
  if (eventId === null || roomId === null || linked.status !== "loaded" || variant === null) return null;
  return (
    <RibbonBody
      key={`${eventId}|${roomId}`}
      day={day}
      bookedElsewhere={bookedElsewhere}
      calendarStatus={status}
      calendarRefreshing={isRefreshing || searching || holdingBar}
      calendarReading={status === "loading" || isRefreshing}
      calendarHeld={holdingBar}
      calendarReadNumber={holdingBar ? null : readNumber}
      latestCalendarReadNumber={latestReadNumber}
      calendarRefreshFailedAtMs={refreshFailedAtMs}
      writable={writable}
      refetch={refetch}
      variant={variant}
    />
  );
}

/** The client's side (goal 19 S6): the room's day, anonymised, around their
 *  own slot or the draft where their event is planned to sit. */
function ClientWhenRibbon(): ReactElement | null {
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const eventId = searchParams.get("eventId");
  const configurationId = useEditorStore((state) => state.configId);
  const expectedVenueId = useEditorStore((state) => state.venueId);
  const schedule = useClientEventSchedule(eventId, { configurationId, expectedVenueId });
  // A refresh after a proposal empties the hook for a moment; the ribbon keeps
  // the last schedule on screen rather than unmounting and losing its notice.
  const lastSchedule = useRef<ClientEventSchedule | null>(null);
  if (schedule.data !== null) lastSchedule.current = schedule.data;
  const last = lastSchedule.current?.event.id === eventId ? lastSchedule.current : null;
  const data = schedule.data ?? (schedule.status === "loading" || schedule.status === "error" ? last : null);
  const timeZone = data?.venue.timezone ?? VENUE_TIME_ZONE;
  const room = useMemo(() => {
    if (data === null) return null;
    return data.layouts.find((layout) => layout.id === configurationId)?.space ?? data.layouts[0]?.space ?? null;
  }, [data, configurationId]);
  const own = useMemo(() => {
    if (data === null || room === null) return null;
    const slot = data.slots.find((candidate) => candidate.space.id === room.id);
    if (slot === undefined) return null;
    return { bookingId: slot.bookingId, kind: slot.kind, title: slot.title, startMs: Date.parse(slot.startsAt), endMs: Date.parse(slot.endsAt) };
  }, [data, room]);
  // The event's name as shown everywhere (eventDisplayName): an event stored
  // without one is called by its occasion and the venue's day. A booking of
  // this event stored without a title (API-9) is named by it
  // (ribbonBookingTitle), and so is the bar before any proposal.
  const eventName = data === null ? "" : eventDisplayName(data.event, timeZone);
  const draft = useMemo(() => {
    if (data === null) return null;
    const planned = data.event.startsAt === null ? null : Date.parse(data.event.startsAt);
    const startMs = planned ?? eveningStart(Date.now(), timeZone);
    const plannedEnd = data.event.endsAt === null ? null : Date.parse(data.event.endsAt);
    const endMs = plannedEnd !== null && plannedEnd > startMs ? plannedEnd : startMs + DEFAULT_WINDOW_MS;
    return { startMs, endMs, title: eventName };
  }, [data, timeZone, eventName]);
  const anchorMs = own?.startMs ?? draft?.startMs ?? null;
  const date = anchorMs === null ? null : rotaLocalDate(anchorMs, timeZone);
  const roomDay = useRoomDay(eventId, room?.id ?? null, date);
  const built = useMemo(
    () => (roomDay.data === null || room === null
      ? null
      : buildClientRibbonDay({ spans: roomDay.data.spans, space: room, timeZone, turnaroundMinutes: roomDay.data.turnaroundMinutes, eventName, own, draft })),
    [roomDay.data, room, timeZone, eventName, own, draft],
  );
  // Until the schedule is read again, the day stays as it was, and with it the
  // bar where the proposal put it: the last schedule has the hours before it.
  const lastDay = useRef<RibbonDay | null>(null);
  if (schedule.data !== null || lastDay.current?.spaceId !== room?.id) lastDay.current = built;
  const day = lastDay.current;
  const refreshBoth = useCallback(() => {
    schedule.refresh();
    roomDay.refetch();
  }, [schedule, roomDay]);
  const variant = useMemo<RibbonVariant | null>(
    () => (eventId === null || room === null ? null : { kind: "client", eventId, spaceId: room.id, timeZone }),
    [eventId, room, timeZone],
  );
  if (eventId === null || schedule.status === "none") return null;
  if (data === null || variant === null) {
    return (
      <aside className="when-ribbon" data-testid="when-ribbon" aria-label="When">
        <div className="when-ribbon__row">
          <span className="when-ribbon__eyebrow">{RIBBON_COPY.heading}</span>
          {schedule.status === "loading" ? (
            <ActivityStatus>{RIBBON_COPY.roomDayLoading}</ActivityStatus>
          ) : schedule.status === "sign-in-required" ? (
            <span className="when-ribbon__note when-ribbon__note--alone" role="alert">
              {RIBBON_COPY.signedOut}{" "}
              <Link className="when-ribbon__link" to={authRouteWithReturnTo("/login", location.pathname + location.search)}>Sign in</Link>
            </span>
          ) : (
            <span className="when-ribbon__note when-ribbon__note--alone" role="alert">
              {RIBBON_COPY.roomDayFailed}{" "}
              <button type="button" className="when-ribbon__link" onClick={schedule.refresh}>
                {RIBBON_COPY.tryAgain}
              </button>
            </span>
          )}
        </div>
      </aside>
    );
  }
  // A confirmed time is the office's to change; a provisional one, or none
  // yet, is the client's to propose.
  const writable = own === null || own.kind !== "ink";
  return (
    <RibbonBody
      key={eventId}
      day={day}
      calendarStatus={schedule.status === "error" ? "error" : roomDay.status}
      calendarRefreshing={roomDay.isRefreshing}
      writable={writable}
      refetch={refreshBoth}
      variant={variant}
    />
  );
}

// The body is split out so hooks that need a loaded day stay unconditional.
function RibbonBody({
  day,
  bookedElsewhere = null,
  calendarStatus,
  calendarRefreshing,
  calendarReading = false,
  calendarReadNumber = null,
  latestCalendarReadNumber = noCalendarRead,
  calendarHeld = false,
  calendarRefreshFailedAtMs = null,
  writable,
  refetch,
  variant,
}: {
  readonly day: RibbonDay | null;
  /** With no booking on the bar: where the plan's event has a live booking
   *  in another room, its room and day (the office's side only). */
  readonly bookedElsewhere?: string | null;
  readonly calendarStatus: "loading" | "ready" | "error";
  readonly calendarRefreshing: boolean;
  /** A read of the range searched is out. */
  readonly calendarReading?: boolean;
  /** The number of the read that gave the calendar on screen (reads are
   *  numbered as they set out). */
  readonly calendarReadNumber?: number | null;
  /** The number of the latest calendar read to have set out, landed or not. */
  readonly latestCalendarReadNumber?: () => number;
  /** The search for the booking on the bar has changed and its own read has
   *  not landed: the bar stands as it was. */
  readonly calendarHeld?: boolean;
  /** When a read of the calendar last failed; each failure gives a new time. */
  readonly calendarRefreshFailedAtMs?: number | null;
  readonly writable: boolean;
  readonly refetch: () => void;
  readonly variant: RibbonVariant;
}): ReactElement | null {
  const timeZone = variant.timeZone;
  const office = variant.kind === "office" ? variant : null;
  const stripRef = useRef<HTMLDivElement | null>(null);
  const ingotRef = useRef<HTMLDivElement | null>(null);
  // A ribbon control that holds the focus and then goes away or is disabled
  // (Undo, "Move it", "Leave it", "Confirm it", the press that opened a
  // question) would leave the focus on the page, where the next arrow nudges
  // the selected furniture. After a key press the bar takes it instead; after
  // a press of the mouse the planner gives the arrows back to the room, and
  // that stays. A control the person left for somewhere else is forgotten.
  // With no bar to take it (the booking has gone to another room, or was
  // released), the note that takes the bar's place does, once it is up: it
  // keeps the arrows as the bar did, and gives the keys back to a bar that
  // returns. It can hold the focus only then, so a press of the pointer on it
  // leaves the arrows with the room.
  const focusedControlRef = useRef<HTMLElement | null>(null);
  const noteRef = useRef<HTMLSpanElement | null>(null);
  // A question opened from the keys, whose button takes them in the render
  // that shows it (the layout effect below the line's own hooks). Every ask is
  // counted, so that render always comes: the same question asked again while
  // it stands changes nothing else, and React would then draw nothing and
  // leave the ask to whatever render came next, when the question may be gone
  // or the keys elsewhere.
  const focusQuestionRef = useRef<QuestionForKeys | null>(null);
  const [, setKeysAsked] = useState(0);
  const askForKeys = useCallback((asked: QuestionForKeys) => {
    focusQuestionRef.current = asked;
    setKeysAsked((count) => count + 1);
  }, []);
  const onRibbonFocus = useCallback((event: React.FocusEvent<HTMLElement>) => {
    if (event.target instanceof HTMLElement) focusedControlRef.current = event.target;
  }, []);
  const onRibbonBlur = useCallback((event: React.FocusEvent<HTMLElement>) => {
    const control = event.target;
    if (!(control instanceof HTMLElement)) return;
    // Focus moving within the ribbon is taken up by onRibbonFocus.
    if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
    queueMicrotask(() => {
      if (focusedControlRef.current === control && control.isConnected && !isDisabled(control)) focusedControlRef.current = null;
    });
  }, []);
  useLayoutEffect(() => {
    const control = focusedControlRef.current;
    if (control === null || control === ingotRef.current || (control.isConnected && !isDisabled(control))) return;
    const active = document.activeElement;
    const keysLost = lastInputWasKeys() && (active === null || active === document.body || active === control);
    const home = ingotRef.current ?? noteRef.current;
    // The bar has gone and its note is not up yet (a read is out): still owed.
    if (keysLost && home === null) return;
    focusedControlRef.current = null;
    // A question opened from the keys takes them in this same commit (Undo
    // goes as it asks, and "Set" is disabled as its field empties): the bar is
    // not given them on the way, whose name would then carry the asked hours
    // as if the booking had already moved.
    const asked = focusQuestionRef.current;
    if (asked !== null && answerTakingKeys(sayRef.current, asked) !== null) return;
    if (!keysLost || home === null) return;
    if (home === noteRef.current) home.tabIndex = -1;
    home.focus({ preventScroll: true });
  });
  const [stripWidth, setStripWidth] = useState(960);
  const hasDay = day !== null;
  useEffect(() => {
    const strip = stripRef.current;
    if (strip === null) return;
    const measure = (): void => {
      const width = strip.clientWidth;
      if (width > 0) setStripWidth(width);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(strip);
    return () => { observer.disconnect(); };
  }, [hasDay]);
  // Optimistic override: the one moved span we are waiting on the server
  // for. Cleared whenever a calendar read lands, judged by the read's number
  // and not by whether it brought a new picture; a write that fails puts the
  // bar back where it stood before it.
  const [override, setOverride] = useState<{ startMs: number; endMs: number } | null>(null);
  // The ribbon's own last answered write, and the number of the latest
  // calendar read to have set out when it was answered: until a read with a
  // higher number lands, the bar stands where that write put it, over the read
  // already on screen (kept, so that a refused or unanswered move falls back
  // to it). Tied to its booking.
  const ownAnswerRef = useRef<{ readonly bookingId: string; readonly afterRead: number } | null>(null);
  // The booking the ribbon's own booking write (a move or Undo) is out for.
  // While it is out, a calendar read that lands is kept underneath (a refused
  // or unanswered write falls back to it) and does not move the bar.
  const movingRef = useRef<string | null>(null);
  useEffect(() => {
    if (day !== null && day.self.id === movingRef.current) return;
    const own = ownAnswerRef.current;
    if (own !== null && day !== null && day.self.id === own.bookingId
      && (calendarReadNumber === null || calendarReadNumber <= own.afterRead)) return;
    setOverride(null);
  }, [calendarReadNumber, day]);
  /** The day on screen, for a write that ends after a calendar read may have landed. */
  const dayRef = useRef(day);
  dayRef.current = day;
  const [drag, setDrag] = useState<RibbonDrag | null>(null);
  const dragRef = useRef<RibbonDrag | null>(null);
  const updateDrag = useCallback((next: RibbonDrag | null) => {
    dragRef.current = next;
    setDrag(next);
  }, []);
  // The question drawn, the question as last asked or closed (the one the next
  // render draws), and the one way to ask or close it (useAskedQuestion).
  const [pending, pendingRef, setQuestion] = useAskedQuestion();
  // The question as the last commit drew it: the one a person can have seen.
  // Kept by the effect that places the bar under it (below).
  const questionDrawnRef = useRef<PendingCommit | null>(null);
  // "Confirm this time" asked of one booking, where it stood (its room and
  // span): its question closes when that booking changes, its answer names it,
  // and the confirmation says that place is what the person saw.
  const [confirming, setConfirming] = useState<{ readonly bookingId: string; readonly spaceId: string; readonly startMs: number; readonly endMs: number } | null>(null);
  const confirmingRef = useRef(confirming);
  useLayoutEffect(() => { confirmingRef.current = confirming; }, [confirming]);
  // A confirmation answered: the booking counts as confirmed until a calendar
  // read that set out after the answer lands.
  const [confirmedAt, setConfirmedAt] = useState<{ readonly bookingId: string; readonly afterRead: number } | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [pendingRequests, setPendingRequests] = useState(0);
  const [keyboardDrag, setKeyboardDrag] = useState<RibbonDrag | null>(null);
  // The keyboard hold as it stands, for the effect that ends it when the
  // booking is replaced.
  const keyboardDragRef = useRef<RibbonDrag | null>(null);
  useLayoutEffect(() => { keyboardDragRef.current = keyboardDrag; }, [keyboardDrag]);
  // A bar let go and still settling onto its landing: the drag let go. A
  // change of the booking while it settles stops it (the effect that ends
  // holds), so it lands only on the booking it was dropped from.
  const landingRef = useRef<RibbonDrag | null>(null);
  const [settling, setSettling] = useState(false);
  const [typed, setTyped] = useState("");
  const [price, setPrice] = useState<PriceLine>({ kind: "idle" });
  const [tickOn, setTickOn] = useState(readTickPreference);
  const tickRef = useRef<(() => void) | null>(null);
  const sessionRef = useRef<PointerSession | null>(null);
  const springRef = useRef<{ state: SpringState; target: number; raf: number | null }>({
    state: { value: 0, velocity: 0 },
    target: 0,
    raf: null,
  });
  // A move has put the booking's hours where the offset had carried the bar:
  // the offset goes in the commit that draws those hours (the effect below).
  const offsetSpentRef = useRef(false);
  // The office's phase handles: the phases as the server holds them, the
  // marker under the hand, and the write in flight.
  const officePhases = office?.phases ?? EMPTY_PHASES;
  const [phases, setPhases] = useState<readonly EventPhase[]>(officePhases);
  useEffect(() => { setPhases(officePhases); }, [officePhases]);
  const [handleDraft, setHandleDraft] = useState<RibbonHandles | null>(null);
  const handleDraftRef = useRef<RibbonHandles | null>(null);
  const handleSessionRef = useRef<HandleSession | null>(null);
  // The markers' draft that a save found asking for Doors (Live moved where
  // Doors is only drawn). Its line stands while that same draft is on the
  // markers: whatever replaces the draft (a nudge or drag of any marker,
  // Escape, "Leave it", a change of the booking or of the phases read) ends
  // it, and a Doors move then answers it.
  const [doorsAsked, setDoorsAsked] = useState<RibbonHandles | null>(null);
  // One write at a time (the office's): a phase save with the read that may
  // follow it, and the booking's own move, Undo and typed times with the read
  // of the phases a move took with it. Taken inside each write, so no gesture,
  // pointer or key starts a second. Every wait in it is bounded: a phase save
  // WRITE_TIMEOUT_MS, a read of the phases PHASE_READ_TIMEOUT_MS, the booking's
  // own write bookingMoveLimitMs (the live channel's wait, then its REST
  // retry's own bound). The calendar is never waited for in it: what a booking
  // write that got no answer did is told when a calendar read lands, with the
  // lock already given back. So it is always given back in bounded time.
  const workRef = useRef<PhaseWork | null>(null);
  const [work, setWork] = useState<PhaseWork | null>(null);
  const beginWork = useCallback((kind: PhaseWork): boolean => {
    if (workRef.current !== null) return false;
    workRef.current = kind;
    setWork(kind);
    return true;
  }, []);
  const shiftWork = useCallback((kind: PhaseWork) => {
    workRef.current = kind;
    setWork(kind);
  }, []);
  const endWork = useCallback(() => {
    workRef.current = null;
    setWork(null);
  }, []);
  // Whether the markers stand on the event's saved phases as last read. Not
  // known after a save that got no answer, after the booking changed (the API
  // may have moved its phases with it) and after a booking write that failed
  // or got no answer, until a read answers: meanwhile a touch of a marker reads first,
  // and a marker let go saves nothing.
  const phasesKnownRef = useRef(true);
  // Phases not known whose last read did not answer: the activity line stays
  // up and they are read again PHASE_REREAD_DELAY_MS on, until a read answers.
  // Counts the reads that have not answered since; 0 when none is owed.
  const [phasesBehind, setPhasesBehind] = useState(0);
  // Counts the changes of the booking the ribbon has learnt of: its own move,
  // or one read from the calendar. The booking's phases move with it, and a
  // shift can make "as asked" read as "as before", so a save's open question
  // belongs to the count it was asked at, and is dropped without a word once
  // the booking changes.
  const bookingChangesRef = useRef(0);
  /** A save that got no answer, until a read tells whether it landed. */
  const checkRef = useRef<{ readonly move: EventPhaseMove; readonly before: readonly EventPhase[]; readonly bookingChanges: number; readonly savedText: string } | null>(null);
  const phaseEventId = office?.eventId ?? null;
  // A read answered: the markers show the saved times again, and the first
  // read to answer a save's open question tells it. The server writes a move
  // whole or not at all, so the phases read exactly as asked when it landed,
  // and exactly as before when it did not; anything else (a colleague's save
  // over it, or a mixture) shows the phases and says nothing of the save.
  const readAnswered = useCallback((read: readonly EventPhase[]) => {
    const check = checkRef.current;
    checkRef.current = null;
    phasesKnownRef.current = true;
    setPhasesBehind(0);
    if (check === null || check.bookingChanges !== bookingChangesRef.current) return;
    if (ribbonMoveLanded(check.move, read, check.before)) setNotice({ kind: "hint", text: check.savedText });
    else if (ribbonMoveUnwritten(check.move, read, check.before)) setNotice({ kind: "error", text: RIBBON_COPY.handleFailed });
  }, []);
  // The event is gone (a read answered 404): its phases are not read again
  // on their own, though a touch of a marker still reads.
  const eventGoneRef = useRef(false);
  // A read that did not answer (it failed, or not within its bound). Phases
  // known stay known (the read after a refused save). Phases not known are
  // read again PHASE_REREAD_DELAY_MS on, unless the event is gone: then nothing
  // is read on its own, and a save's open question closes with the short
  // sentence.
  const notRead = useCallback(() => {
    if (phasesKnownRef.current) return;
    if (!eventGoneRef.current) {
      setPhasesBehind((count) => count + 1);
      return;
    }
    setPhasesBehind(0);
    const check = checkRef.current;
    checkRef.current = null;
    if (check !== null && check.bookingChanges === bookingChangesRef.current) setNotice({ kind: "error", text: RIBBON_COPY.handleNotSaved });
  }, []);
  // Reads answer in order. Each read has a number; a newer read, or a save's
  // answer, takes the number on, and an older read's answer is then dropped.
  // A read that does not answer within its bound lets the markers go (the
  // next touch reads first) but goes on: "Refreshing event times…" stays up
  // while it is out, and its answer is taken when it comes if it is still
  // the newest, so the markers never stand on unread times with no word.
  const readSeqRef = useRef(0);
  const readAbortRef = useRef<AbortController | null>(null);
  const [readingLate, setReadingLate] = useState(false);
  // A ribbon that has gone (the event reloaded, the planner closed) reads
  // nothing more: a write it left out runs on at the server, unwatched.
  const aliveRef = useRef(true);
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      readAbortRef.current?.abort();
    };
  }, []);
  const supersedeReads = useCallback(() => {
    readSeqRef.current += 1;
    readAbortRef.current?.abort();
    readAbortRef.current = null;
    setReadingLate(false);
  }, []);
  const noteFailedRead = useCallback((error: unknown) => {
    if (error instanceof ApiError && error.status === 404) eventGoneRef.current = true;
  }, []);
  const takeRead = useCallback((graph: EventPhaseGraph): readonly EventPhase[] | null => {
    if (graph.event.id !== phaseEventId || graph.phases.some((phase) => phase.eventId !== phaseEventId)) return null;
    eventGoneRef.current = false;
    setPhases(graph.phases);
    return graph.phases;
  }, [phaseEventId]);
  // The event's phases as the server holds them now, or null when the read
  // fails or does not answer within its bound.
  const readPhases = useCallback(async (): Promise<readonly EventPhase[] | null> => {
    if (phaseEventId === null || !aliveRef.current) return null;
    supersedeReads();
    const seq = readSeqRef.current;
    const controller = new AbortController();
    readAbortRef.current = controller;
    const request = getEventPhaseGraph(phaseEventId, controller.signal);
    const answer = await new Promise<EventPhaseGraph | "failed" | "late">((resolve) => {
      const timer = setTimeout(() => { resolve("late"); }, PHASE_READ_TIMEOUT_MS);
      request.then(
        (graph) => { clearTimeout(timer); resolve(graph); },
        (error: unknown) => { clearTimeout(timer); noteFailedRead(error); resolve("failed"); },
      );
    });
    if (seq !== readSeqRef.current) return null;
    if (answer !== "late") {
      readAbortRef.current = null;
      return answer === "failed" ? null : takeRead(answer);
    }
    setReadingLate(true);
    request.then((graph) => {
      if (seq !== readSeqRef.current) return;
      readAbortRef.current = null;
      setReadingLate(false);
      const read = takeRead(graph);
      if (read !== null) readAnswered(read);
    }, (error: unknown) => {
      noteFailedRead(error);
      if (seq !== readSeqRef.current) return;
      readAbortRef.current = null;
      setReadingLate(false);
      if (eventGoneRef.current) notRead();
    });
    return null;
  }, [noteFailedRead, notRead, phaseEventId, readAnswered, supersedeReads, takeRead]);
  // A booking change seen while another write held the lock: its read of the
  // phases is owed once the lock is given back.
  const rereadWantedRef = useRef(false);
  // The booking on the bar (bookingKeyOf) the phases were last read for.
  const lastBookingKeyRef = useRef<string | null>(null);
  // One read of the event's phases, under the lock. It covers every booking
  // change known when it sets out.
  const readAgain = useCallback(async (): Promise<void> => {
    rereadWantedRef.current = false;
    const read = await readPhases();
    if (read === null) notRead();
    else readAnswered(read);
  }, [notRead, readAnswered, readPhases]);
  // The booking changed (the ribbon's own move, or one read from the
  // calendar): the API may have moved its phases with it (a whole move or a
  // change of room does; whether an edge pulled does is the API's rule, and
  // the ribbon assumes neither), so they are not known until a read answers,
  // and a save's open question is dropped.
  const bookingMoved = useCallback(() => {
    bookingChangesRef.current += 1;
    phasesKnownRef.current = false;
  }, []);
  // A booking write that failed or got no answer: the calendar is read again,
  // and the phases count as not known (a move that landed may have moved them), so
  // the next marker touch reads them first. With no answer, what is said is
  // chosen from where the Diary has the booking in the first calendar read
  // that lands after it; that read is not waited for here, so the one write at
  // a time is given back at once. Such a write may have moved the booking, so
  // a save's open question is dropped.
  const [moveCheck, setMoveCheck] = useState<MoveCheck | null>(null);
  /** The question as it stands, for a write that sets out from a callback
   *  made earlier (a drop still settling). */
  const moveCheckRef = useRef(moveCheck);
  moveCheckRef.current = moveCheck;
  const afterFailedMove = useCallback((check: Omit<MoveCheck, "openedAfterRead"> | null): void => {
    if (check === null) phasesKnownRef.current = false;
    // A confirmation leaves the booking where it stands.
    else if (check.tell.kind !== "confirm") bookingMoved();
    setMoveCheck((open) => {
      if (check === null) return null;
      // A refusal because the booking moved never replaces a move's or a
      // confirmation's open question: that question's read tells both. It
      // marks the question, so the bar is held until a read that set out
      // after the refusal tells it: the Diary has just refused the place the
      // bar would send from.
      if (check.tell.kind === "booking-moved" && open !== null && (open.tell.kind === "move" || open.tell.kind === "confirm")) {
        return { ...open, bookingMoved: true, openedAfterRead: latestCalendarReadNumber() };
      }
      return { ...check, openedAfterRead: latestCalendarReadNumber() };
    });
    refetch();
  }, [bookingMoved, latestCalendarReadNumber, refetch]);
  // The ribbon's own move or Undo was answered: the bar, at the span asked
  // since the write went out, stands there until a calendar read that set out
  // after the answer lands, and that read is owed: the calendar is read again
  // until one lands. (A read that put another booking on the bar while the
  // write was out has taken the span away: it is not put on that booking.)
  const ownAnswered = useCallback((bookingId: string): void => {
    const afterRead = latestCalendarReadNumber();
    ownAnswerRef.current = { bookingId, afterRead };
    setMoveCheck({ bookingId, tell: { kind: "answered" }, openedAfterRead: afterRead });
  }, [latestCalendarReadNumber]);
  // A move, an Undo or a confirmation the Diary refused because the booking
  // had been changed after this planner read it (BOOKING_CHANGED_SINCE_SEEN),
  // or had left the Diary (BOOKING_NOT_ACTIVE): nothing was written and nothing
  // of the other person's was replaced. The sentence says what changed and
  // what the person can do. It stays until the next one, while the bar is that
  // booking's (one told gone from this room, to another room, out of the Diary
  // or onto another event, is not looked for on the bar, and stands beside the
  // note that takes its place: `gone`), and "Confirm it where it now stands"
  // only while there is something to confirm. As after a phase save
  // refused because the booking moved, the bar is held and the calendar read
  // until a read that set out after the refusal lands and puts the bar where
  // the booking now stands. The sentence asks nothing, so it takes neither the
  // focus nor Escape. The spoken line lets go of the hour a move from the keys
  // was sent to: the booking never went there. (A question's own words leave
  // the line as the question closes, or were never in it.)
  const afterChangedSince = useCallback((bookingId: string, change: BookingChange, asked: "move" | "confirm"): void => {
    const gone = changeTakesItAway(change);
    const toConfirm = asked === "confirm" && (change === "moved" || change === "changed");
    const about: NoticeAbout | undefined = gone ? undefined : { bookingId, place: null, whileProvisional: toConfirm };
    setNotice({
      kind: change === "confirmed" && asked === "confirm" ? "hint" : "error",
      text: RIBBON_COPY.changedSince(change, asked),
      said: RIBBON_COPY.changedSinceSaid(change, asked),
      about,
      gone,
    });
    setAnnouncement("");
    afterFailedMove({ bookingId, tell: { kind: "booking-moved", refused: { change, asked } } });
  }, [afterFailedMove]);
  // A time typed and pressed while it could not go (submitTyped, below): kept
  // until it can, then sent or set aside; what is said of it, while kept and
  // once set aside; and the bar's own move or Undo sent last. Each of the
  // bar's own writes tells a kept or set-aside time of the booking it is
  // about where it went from and asked for (and, sent while an earlier one
  // was untold, that one's places): the person saw it there or sent it
  // there, so a booking found there is not news to them. Once such a write is
  // told as made, the person knows the booking stood where it put it: where
  // it and the writes before it went from, and the bar at the press, are no
  // longer where they last knew it (TypedPress). A kept time remembers, too,
  // whether a read since the press (or the one on screen at it) has found
  // the booking anywhere else, or not on the bar (`foundElsewhere`): then
  // something happened to it that the person was not shown, and the time is
  // not sent, even once the booking is back where the bar stood at the press.
  const queuedTypedRef = useRef<{ readonly text: string; readonly bar: string; readonly pressed: TypedPress; readonly foundElsewhere: boolean } | null>(null);
  const [keptText, setKeptText] = useState<string | null>(null);
  const [typedAside, setTypedAside] = useState<(TypedPress & { readonly text: string }) | null>(null);
  const ownWriteRef = useRef<OwnWrite | null>(null);
  const ownWriteSent = useCallback((bookingId: string, from: BarSpan, to: BarSpan, afterUntold: boolean): OwnWrite => {
    const before = ownWriteRef.current;
    const earlier = afterUntold && before !== null && before.bookingId === bookingId ? [...before.earlier, before.from, before.to] : [];
    const write: OwnWrite = { bookingId, from, to, earlier };
    ownWriteRef.current = write;
    const queued = queuedTypedRef.current;
    if (queued !== null && queued.pressed.bookingId === write.bookingId) {
      queuedTypedRef.current = { ...queued, pressed: knowingOwnWrite(queued.pressed, write) };
    }
    setTypedAside((aside) => (aside !== null && aside.bookingId === write.bookingId ? knowingOwnWrite(aside, write) : aside));
    return write;
  }, []);
  // One of those writes told as made: by its answer, or by a read that shows
  // the booking where it asked.
  const ownWriteMade = useCallback((write: OwnWrite) => {
    const kept = queuedTypedRef.current;
    if (kept !== null) queuedTypedRef.current = { ...kept, pressed: knowingMade(kept.pressed, write) };
    setTypedAside((aside) => (aside === null ? null : knowingMade(aside, write)));
  }, []);
  // Whether the calendar read on screen finds the booking of a press where
  // the person does not know it to be (foundUnknown). Every read that counts
  // is judged, the one under the bar while its own write is out too: it may
  // hold a colleague's move the bar does not draw. A read under a search's
  // hold (no number) decides nothing, its search's own read does; one begun
  // before the ribbon's own last answered write is older than that answer,
  // and does not count, as for the bar.
  const readFindsElsewhere = useCallback((press: TypedPress): boolean => {
    if (calendarReadNumber === null) return false;
    const own = ownAnswerRef.current;
    if (own !== null && day !== null && day.self.id === own.bookingId && calendarReadNumber <= own.afterRead) return false;
    return foundUnknown(press, day === null ? null : day.self);
  }, [calendarReadNumber, day]);
  // While there is no bar, the only sentence shown (but for the line about a
  // typed time, which has its own state) is the one that says its booking
  // has gone from this room, beside the note that takes the bar's place. A
  // sentence tied to a booking goes with the bar (it is no longer
  // true: below). One that is not, said before the bar went or answered while
  // it was away, is not shown then, and when a bar returns every sentence not
  // tied to a booking goes, that one included: none comes back with a bar, to
  // speak of a moment long past. Once a bar has stood here, a plan with none
  // is not "not in the Diary yet".
  // (The office's rule. What became of a client's proposal stands while its
  // new day is read, or could not be, and stays when the bar is back.)
  const hadDayRef = useRef(hasDay);
  const [hadBar, setHadBar] = useState(hasDay);
  useLayoutEffect(() => {
    const barBack = hasDay && !hadDayRef.current;
    hadDayRef.current = hasDay;
    if (hasDay) setHadBar(true);
    if (barBack && variant.kind === "office") setNotice((current) => (current !== null && current.about === undefined ? null : current));
  }, [hasDay, variant.kind]);
  // While the search for the bar's booking waits for its own read (widened,
  // or back to the week), or the calendar is read after a refusal because the
  // booking moved or was changed since it was read here, the bar, the typed
  // time, "Move it", Undo, "Confirm this time" and the markers are held: a
  // change sent now would be judged on a place the Diary has just refused, so
  // it could only be refused again. The hold ends when that read lands; how a
  // read that never answers is ended is with the calendar's reads again, below.
  const held = calendarHeld
    || (moveCheck !== null && (moveCheck.tell.kind === "booking-moved" || moveCheck.bookingMoved === true));
  const heldRef = useRef(held);
  useLayoutEffect(() => { heldRef.current = held; }, [held]);
  useEffect(() => {
    if (moveCheck === null || calendarReadNumber === null || calendarReadNumber <= moveCheck.openedAfterRead) return;
    // A read with no booking for this event tells only once the widened search
    // has finished and no read of its range is out: the narrow range can miss
    // a booking the move carried past its edge.
    if (day === null && calendarRefreshing) return;
    setMoveCheck(null);
    // The booking is not live on this event in this room in this read
    // (released, or moved to another): the question closes and the reads for
    // it stop.
    if (day === null) return;
    const at = day.self;
    const here = noticeAbout(at.id, day.spaceId, at);
    const tell = moveCheck.tell;
    if (at.id !== moveCheck.bookingId) {
      // The bar now shows another of the event's bookings, which can look just
      // like the one asked about: after a refusal, or a confirmation that may
      // be asked again, it says so, with the day and hours shown.
      const where = `${formatWallDay(at.startMs, timeZone)}, ${rangeLabel(at.startMs, at.endMs, timeZone)}`;
      if (tell.kind === "booking-moved" && tell.refused !== undefined) {
        const { change, asked } = tell.refused;
        setNotice({ kind: "error", text: RIBBON_COPY.changedSinceOther(change, asked, where), said: RIBBON_COPY.changedSinceOtherSaid(change, asked), about: here });
      } else if (tell.kind === "confirm" && !tell.answered) {
        setNotice({ kind: "error", text: RIBBON_COPY.otherBookingShown(where), about: here });
      }
      return;
    }
    if (tell.kind === "confirm") {
      // The time named is the one this read shows the booking confirmed at,
      // wherever a colleague may have moved it since it was asked about.
      if (at.kind !== "hold") setNotice({ kind: "hint", text: RIBBON_COPY.confirmed(rangeLabel(at.startMs, at.endMs, timeZone)), about: here });
      else if (!tell.answered) setNotice({ kind: "error", text: RIBBON_COPY.confirmFailed, about: { ...here, whileProvisional: true } });
    } else if (tell.kind === "booking-moved" || tell.kind === "answered") {
      return;
    } else if (at.startMs === tell.asked.startMs && at.endMs === tell.asked.endMs) {
      setNotice(tell.landed);
      ownWriteMade(tell.write);
    } else if (at.startMs === tell.previous.startMs && at.endMs === tell.previous.endMs) {
      setNotice({ kind: "error", text: RIBBON_COPY.moveFailed, about: here });
    } else {
      setNotice(null);
    }
  }, [calendarReadNumber, calendarRefreshing, day, moveCheck, ownWriteMade, timeZone]);
  // While that question is open, or the bar is held for its search's own
  // read, "Refreshing event times…" stays up and the calendar is read again
  // every CALENDAR_REREAD_DELAY_MS when no read of it is out, until one that
  // set out after the question, or after the search changed, lands. Each turn
  // of the clock is counted, so the next is set whether or not the read it
  // sent was ever seen under way. A read that is out and never answers is not
  // timed out here (an abort would starve a slow connection): the Diary's live
  // channel reads the calendar again on every rejoin after a drop and on every
  // colleague's change, and that read takes the hanging one's place (the
  // calendar hook aborts it). A connection that dies without the browser
  // noticing ends such a wait only once the browser gives its socket up.
  const calendarReadingRef = useRef(calendarReading);
  useLayoutEffect(() => { calendarReadingRef.current = calendarReading; }, [calendarReading]);
  const [calendarTries, setCalendarTries] = useState(0);
  useEffect(() => {
    if ((moveCheck === null && !calendarHeld) || calendarReading) return;
    const timer = setTimeout(() => {
      if (!calendarReadingRef.current) refetch();
      setCalendarTries((count) => count + 1);
    }, CALENDAR_REREAD_DELAY_MS);
    return () => { clearTimeout(timer); };
  }, [calendarHeld, calendarReading, calendarRefreshFailedAtMs, calendarTries, moveCheck, refetch]);
  /** The office's own booking write, bounded in time, saying what the person saw. */
  const moveOwnBooking = useCallback((
    bookingId: string,
    span: { readonly startsAt: string; readonly endsAt: string },
    seen: BookingSeen,
  ): Promise<BookingMoveOutcome> => sendBookingMove(bookingId, span, WRITE_TIMEOUT_MS, seen), []);

  const self: RibbonSlot | null = day === null
    ? null
    : override === null
      ? day.self
      : { ...day.self, startMs: override.startMs, endMs: override.endMs };
  // The booking counts as confirmed after an answered confirmation until a
  // read that set out after it lands, and while a confirmation is untold: no
  // second "Confirm this time", and a move of the bar asks first.
  const countsConfirmed = self !== null && (
    (confirmedAt !== null && confirmedAt.bookingId === self.id
      && (calendarReadNumber === null || calendarReadNumber <= confirmedAt.afterRead))
    || (moveCheck !== null && moveCheck.tell.kind === "confirm" && moveCheck.bookingId === self.id));
  // The standing a write says the person saw the booking at: confirmed once
  // this planner's own confirmation was answered, until the calendar has told
  // it; not said while that confirmation is untold (it may or may not have
  // landed, and a guess either way would refuse the person's own move);
  // otherwise as the calendar has it.
  const confirmUntold = self !== null && moveCheck !== null && moveCheck.tell.kind === "confirm"
    && !moveCheck.tell.answered && moveCheck.bookingId === self.id;
  const shownState: BookingState | null = self === null || confirmUntold ? null : countsConfirmed ? "ink" : self.kind;
  // "Confirm this time" closes when its booking stops being provisional.
  useEffect(() => {
    if (confirming !== null && (self === null || self.kind !== "hold" || countsConfirmed)) setConfirming(null);
  }, [confirming, countsConfirmed, self]);
  // A sentence about the booking goes once it is no longer true: at once when
  // the bar shows another booking; and, while no read is owed for a question,
  // when the booking stands elsewhere than the sentence says, or has been
  // confirmed when the sentence is true only of a provisional time. While a
  // read is owed the sentence stays: the answer it rests on ("Confirmed
  // 19:30") may be ahead of the calendar on screen until that read lands. The
  // Undo beside "Moved to …" goes with its sentence.
  const noticeKey = self === null || day === null ? null : `${self.id}|${day.spaceId}|${String(self.startMs)}|${String(self.endMs)}|${self.kind}`;
  const readOwed = moveCheck !== null;
  useLayoutEffect(() => {
    const about = notice?.about;
    if (notice === null || about === undefined) return;
    const { place } = about;
    const stillTrue = self !== null && day !== null && self.id === about.bookingId && (readOwed || (
      (place === null || (place.spaceId === day.spaceId && place.startMs === self.startMs && place.endMs === self.endMs))
      && (!about.whileProvisional || self.kind === "hold")));
    if (!stillTrue) setNotice((current) => (current === notice ? null : current));
  }, [notice, noticeKey, readOwed]);
  // The strip is as long as its day really is: 25 hours when the clocks go
  // back, 23 when they go forward, 24 on every other day. All that is drawn on
  // it, and all that a drag works out, goes by this one scale.
  const pxPerHour = stripWidth / (day === null ? 24 : (day.range.toMs - day.range.fromMs) / HOUR_MS);
  const msToPx = useCallback(
    (ms: number) => (ms / HOUR_MS) * pxPerHour,
    [pxPerHour],
  );
  const tick = useCallback(() => {
    if (!tickOn) return;
    tickRef.current ??= createSnapTick();
    tickRef.current();
  }, [tickOn]);
  const toggleTick = useCallback(() => {
    const next = !tickOn;
    setTickOn(next);
    writeTickPreference(next);
  }, [tickOn]);
  // The offset is one number, drawn here and held by the spring, so a bar let
  // go moves on from where the hand had it, and not from home.
  const setOffsetPx = useCallback((px: number) => {
    springRef.current.state.value = px;
    const ingot = ingotRef.current;
    if (ingot !== null) ingot.style.transform = px === 0 ? "" : `translateX(${String(px)}px)`;
  }, []);
  const stopSpring = useCallback(() => {
    const spring = springRef.current;
    if (spring.raf !== null && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(spring.raf);
    }
    spring.raf = null;
  }, []);
  const animateOffsetTo = useCallback(
    (targetPx: number, config: SpringConfig, onSettle?: () => void) => {
      const spring = springRef.current;
      stopSpring();
      spring.target = targetPx;
      if (prefersReducedMotion() || typeof requestAnimationFrame !== "function") {
        spring.state.value = targetPx;
        spring.state.velocity = 0;
        setOffsetPx(targetPx);
        onSettle?.();
        return;
      }
      let last = performance.now();
      const step = (now: number): void => {
        const dt = Math.min((now - last) / 1000, 0.25);
        last = now;
        stepSpring(spring.state, spring.target, dt, config);
        setOffsetPx(spring.state.value);
        if (isSpringSettled(spring.state, spring.target, 0.4)) {
          spring.state.value = spring.target;
          spring.state.velocity = 0;
          setOffsetPx(spring.target);
          spring.raf = null;
          onSettle?.();
          return;
        }
        spring.raf = requestAnimationFrame(step);
      };
      spring.raf = requestAnimationFrame(step);
    },
    [setOffsetPx, stopSpring],
  );
  useEffect(() => () => { stopSpring(); }, [stopSpring]);

  // A client's every proposal and the office's every confirmed move pause for
  // the question; a provisional move by the office goes straight through.
  const needsConfirm = useCallback(
    (drop: Extract<RibbonDrop, { effect: "commit" }>) => variant.kind === "client" || drop.needsInkConfirm || countsConfirmed,
    [countsConfirmed, variant.kind],
  );
  /** Opens the question about a move. `opened` says from where. It is never
   *  given twice. From the keys, it takes them (the office's on "Move it", the
   *  client's proposal, which has no Undo, on "Leave it"): the keys go into the
   *  question, whose name is its words, and the live region is given nothing,
   *  so the question is not given a second time over the focus. From the time
   *  field, the keys stay in the field, where nothing names the question, so
   *  the live region gives it, with its choices. By the pointer, it is given
   *  neither the keys nor words. It counts as asked at once: a press of the bar
   *  in the moment before it is drawn takes nothing. */
  const askMove = useCallback((asked: PendingCommit, opened: "pointer" | "keys" | "time field") => {
    if (opened === "keys") {
      askForKeys({ on: variant.kind === "client" ? "propose" : "move" });
      setAnnouncement("");
    } else if (opened === "time field") {
      const ask = moveQuestionCopy(variant.kind);
      if (dayRef.current !== null) setAnnouncement(RIBBON_COPY.askAloud(moveQuestionSaid(variant.kind, asked, dayRef.current.range, timeZone), ask.yes, ask.no));
    }
    setQuestion(asked);
  }, [askForKeys, setQuestion, timeZone, variant.kind]);
  const commitSpan = useCallback(
    (startsAt: string, endsAt: string, warning: string | null, assumptions: readonly string[] = []) => {
      if (day === null || self === null) return;
      // A drop or a "Move it" while the bar is held for a read of the calendar
      // is not taken, and the bar goes back. It says only that nothing was
      // recorded: no read has shown where the booking now is, so where it
      // stands is not said.
      if (variant.kind === "office" && heldRef.current) {
        setQuestion(null);
        animateOffsetTo(0, INGOT_SETTLE);
        setNotice({ kind: "error", text: RIBBON_COPY.moveNotRecorded });
        return;
      }
      // The office's move holds the one write until the phases it moved are
      // read. A drop made while another write is out is not taken: the bar
      // goes back to where it stands, and says so.
      if (variant.kind === "office" && !beginWork("moving")) {
        setQuestion(null);
        animateOffsetTo(0, INGOT_SETTLE);
        setNotice({ kind: "error", text: RIBBON_COPY.moveFailed, about: noticeAbout(self.id, day.spaceId, self) });
        return;
      }
      // A new move asks its own question: one left open by an earlier move that
      // got no answer is not told any more. (That move may have landed: what a
      // typed time is told keeps its places with this one's, ownWriteSent.
      // Read as it stands now: a drop that settled after a read told it does
      // not carry it.)
      const open = moveCheckRef.current;
      const afterUntold = open !== null && open.tell.kind === "move" && open.bookingId === self.id;
      setMoveCheck(null);
      const asked = { startMs: Date.parse(startsAt), endMs: Date.parse(endsAt) };
      const range = rangeFrom(variant.kind, day.range, asked.startMs, asked.endMs, timeZone);
      const echo = assumptions.length === 0 ? "" : ` ${assumptions.join(" · ")}.`;
      if (variant.kind === "client") {
        setOverride(asked);
        setQuestion(null);
        setNotice(warning === null ? null : { kind: "warning", text: warning });
        setPendingRequests((count) => count + 1);
        void proposeWindow(variant.eventId, { spaceId: variant.spaceId, startsAt, endsAt, idempotencyKey: newGestureKey() })
          .then(() => {
            setNotice({ kind: "moved", text: `${RIBBON_COPY.proposed(range)}${echo}${warning === null ? "" : ` ${warning}`}`, warned: warning !== null, undo: null });
            refetch();
          }, (error: unknown) => {
            setOverride(null);
            const code = error instanceof ApiError ? error.code : null;
            if (code === "INK_SLOT_TAKEN" || code === "BOOKING_STATE_CHANGED") {
              setNotice({ kind: "error", text: RIBBON_COPY.proposeSlotTaken });
              refetch();
              return;
            }
            if (code === "WINDOW_DECIDED") {
              setNotice({ kind: "error", text: RIBBON_COPY.proposeDecided });
              refetch();
              return;
            }
            setNotice({ kind: "error", text: error instanceof ApiError && error.status === 401 ? RIBBON_COPY.proposeSignedOut : RIBBON_COPY.proposeFailed });
          })
          .finally(() => { setPendingRequests((count) => count - 1); });
        return;
      }
      // The booking on the bar, and where the bar stands: as the calendar has
      // it, or as an earlier move of the ribbon's own left it before the
      // calendar has told it. Undo goes back there. The move says that is what
      // the person saw, with the room, the event and the standing shown, so
      // the Diary refuses it over a change someone has made since.
      const bookingId = self.id;
      const spaceId = day.spaceId;
      const previous = { startMs: self.startMs, endMs: self.endMs };
      const seen = ribbonSeen(previous, spaceId, variant.eventId, shownState);
      const undo: UndoState = {
        bookingId,
        spaceId,
        movedTo: asked,
        back: { startsAt: iso(previous.startMs), endsAt: iso(previous.endMs) },
        provisional: self.kind === "hold" && !countsConfirmed,
      };
      // A move that lands says so first, then the warning it carried.
      const landed: Notice = {
        kind: "moved",
        text: `${RIBBON_COPY.moved(range)}${echo}${warning === null ? "" : ` ${warning}`}`,
        warned: warning !== null,
        undo,
        about: noticeAbout(bookingId, spaceId, asked),
      };
      const calendarAtMove = day;
      void (async () => {
        try {
          setOverride(asked);
          offsetSpentRef.current = true;
          setQuestion(null);
          setNotice(warning === null ? null : { kind: "warning", text: warning });
          setPendingRequests((count) => count + 1);
          movingRef.current = bookingId;
          const write = ownWriteSent(bookingId, previous, asked, afterUntold);
          let outcome: BookingMoveOutcome;
          try {
            outcome = await moveOwnBooking(bookingId, { startsAt, endsAt }, seen);
          } finally {
            movingRef.current = null;
            setPendingRequests((count) => count - 1);
          }
          if (outcome.kind === "moved") {
            setNotice(landed);
            ownWriteMade(write);
            // The read below covers this change: the calendar landing at the
            // span asked, in the room last read, starts no second one. A
            // booking a colleague took out of the plan's room while the move
            // was out leaves its room unknown (roomAsRead), so a read that
            // shows it back here reads them again.
            lastBookingKeyRef.current = bookingKeyOf(bookingId, asked, roomAsRead(dayRef.current, bookingId));
            bookingMoved();
            ownAnswered(bookingId);
            refetch();
            shiftWork("reading");
            await readAgain();
            return;
          }
          // The bar goes back to where it stood, unless a calendar read has
          // landed since and shows where the booking is.
          const readSince = dayRef.current !== calendarAtMove;
          setOverride(readSince ? null : previous);
          if (outcome.kind === "changed") {
            afterChangedSince(bookingId, outcome.change, "move");
            return;
          }
          if (outcome.kind === "refused") {
            setNotice(refusedNotice(outcome.code, readSince ? null : noticeAbout(bookingId, spaceId, previous), true));
            afterFailedMove(null);
            return;
          }
          setNotice(null);
          afterFailedMove({ bookingId, tell: { kind: "move", asked, previous, landed, write } });
        } finally {
          endWork();
        }
      })();
    },
    [afterChangedSince, afterFailedMove, animateOffsetTo, beginWork, bookingMoved, countsConfirmed, day, endWork, moveOwnBooking, ownWriteMade, ownWriteSent, readAgain, refetch, self, setQuestion, shiftWork, shownState, timeZone, variant],
  );
  // Undo sends the booking back to where this planner's bar stood before the
  // move, saying what the person saw: where the bar stands now, which is where
  // the move put it (Undo is offered only while the booking stands there). A
  // colleague's move since, not yet read here, is refused by the Diary rather
  // than put back over, and said so (afterChangedSince).
  const undoMove = useCallback((undo: UndoState, fromKeys: boolean) => {
    if (day === null || self === null || variant.kind !== "office") return;
    // A time moved while provisional and confirmed since (by a colleague, or
    // here) is a confirmed time now: putting it back asks first, as every
    // move of a confirmed time does, with the old time in the question. The
    // Undo stays offered behind the question.
    if (undo.provisional && (day.self.kind === "ink" || countsConfirmed)) {
      askMove({ startsAt: undo.back.startsAt, endsAt: undo.back.endsAt, warning: null, assumptions: [] }, fromKeys ? "keys" : "pointer");
      return;
    }
    if (!beginWork("moving")) return;
    setMoveCheck(null);
    const asked = { startMs: Date.parse(undo.back.startsAt), endMs: Date.parse(undo.back.endsAt) };
    const previous = { startMs: self.startMs, endMs: self.endMs };
    const seen = ribbonSeen(previous, day.spaceId, variant.eventId, shownState);
    const calendarAtMove = day;
    void (async () => {
      try {
        setNotice(null);
        setOverride(asked);
        setPendingRequests((count) => count + 1);
        movingRef.current = undo.bookingId;
        // Undo is offered only beside a move told as made, so no move of the
        // bar's own is untold when it is sent.
        const write = ownWriteSent(undo.bookingId, previous, asked, false);
        let outcome: BookingMoveOutcome;
        try {
          outcome = await moveOwnBooking(undo.bookingId, undo.back, seen);
        } finally {
          movingRef.current = null;
          setPendingRequests((count) => count - 1);
        }
        if (outcome.kind === "moved") {
          ownWriteMade(write);
          lastBookingKeyRef.current = bookingKeyOf(undo.bookingId, asked, roomAsRead(dayRef.current, undo.bookingId));
          bookingMoved();
          ownAnswered(undo.bookingId);
          refetch();
          shiftWork("reading");
          await readAgain();
          return;
        }
        const readSince = dayRef.current !== calendarAtMove;
        setOverride(readSince ? null : previous);
        if (outcome.kind === "changed") {
          afterChangedSince(undo.bookingId, outcome.change, "move");
          return;
        }
        if (outcome.kind === "refused") {
          setNotice(refusedNotice(outcome.code, readSince ? null : noticeAbout(undo.bookingId, undo.spaceId, previous), false));
          afterFailedMove(null);
          return;
        }
        afterFailedMove({ bookingId: undo.bookingId, tell: { kind: "move", asked, previous, landed: null, write } });
      } finally {
        endWork();
      }
    })();
  }, [afterChangedSince, afterFailedMove, askMove, beginWork, bookingMoved, countsConfirmed, day, endWork, moveOwnBooking, ownWriteMade, ownWriteSent, readAgain, refetch, self, shiftWork, shownState, variant]);
  // The office confirms a provisional time: the hold becomes the booking, the
  // Diary and the client's schedule follow through the live channel. It is
  // offered only while no booking write is out or untold, and the request
  // names the booking the question was asked of. It holds the one lock, bounded
  // as a booking move is. The sentence names the time the booking was
  // confirmed at, which is not the time asked about when a colleague moved it
  // after this planner's last read: the time the Diary's answer holds, or with
  // no answer, the time the first calendar read that set out after it shows
  // (CalendarTell): confirmed there, it says so; still provisional, it did not
  // go through; not there, nothing. A booking without all that the venue asks
  // for first is refused in the Diary's own words, which stand here as they came.
  const confirmHold = useCallback(() => {
    const asked = confirmingRef.current;
    if (asked === null || office === null) return;
    if (!beginWork("confirming")) return;
    setConfirming(null);
    setNotice(null);
    // What the person saw, as every step of the Diary's says it: the standing
    // (the question is asked only of a provisional booking, and closes once it
    // is not), the room, the event and the hours it was asked on. Someone's
    // move, retime or confirmation since is refused by the Diary, not confirmed
    // over, and said so (afterChangedSince).
    const seen = ribbonSeen(asked, asked.spaceId, office.eventId, "hold");
    void withinBound(
      () => transitionBooking(asked.bookingId, "ink", undefined, undefined, undefined, seen).then(
        (answer): ConfirmAnswer => ({ kind: "confirmed", span: answeredSpan(answer.booking) }),
        (error: unknown): ConfirmAnswer => {
          if (refusedByVenueRule(error) && error.message.trim() !== "") return { kind: "not-ready", why: error.message };
          const change = refusedChange(error);
          return change === null ? { kind: "untold" } : { kind: "changed", change };
        },
      ),
      bookingMoveLimitMs(WRITE_TIMEOUT_MS),
      (): ConfirmAnswer => ({ kind: "untold" }),
    ).then((outcome) => {
      if (outcome.kind === "changed") {
        afterChangedSince(asked.bookingId, outcome.change, "confirm");
        return;
      }
      if (outcome.kind === "not-ready") {
        // Told whole, and nothing was written: no read is owed for it.
        setNotice({ kind: "error", text: outcome.why, about: noticeAbout(asked.bookingId, asked.spaceId, asked, true) });
        return;
      }
      if (outcome.kind === "untold") {
        afterFailedMove({ bookingId: asked.bookingId, tell: { kind: "confirm", answered: false } });
        return;
      }
      // The read after it is owed, as after the ribbon's own answered move:
      // until one that set out after the answer lands, the booking counts as
      // confirmed and the calendar is read again. An answer that holds no time
      // it can read leaves the sentence to that read.
      const afterRead = latestCalendarReadNumber();
      setConfirmedAt({ bookingId: asked.bookingId, afterRead });
      const span = outcome.span;
      if (span !== null) setNotice({ kind: "hint", text: RIBBON_COPY.confirmed(rangeLabel(span.startMs, span.endMs, timeZone)), about: noticeAbout(asked.bookingId, span.spaceId, span) });
      setMoveCheck({ bookingId: asked.bookingId, tell: span === null ? { kind: "confirm", answered: true } : { kind: "answered" }, openedAfterRead: afterRead });
      refetch();
    }).finally(endWork);
  }, [afterChangedSince, afterFailedMove, beginWork, endWork, latestCalendarReadNumber, office, refetch, timeZone]);
  const settleDrop = useCallback(
    (finalDrag: RibbonDrag) => {
      if (day === null || self === null) return;
      // An end taken where the bar was drawn may have been pulled from other
      // hours than the booking's (those of the drop it was landing on, or
      // those held from the keys): what it sends is judged against the
      // booking's own hours.
      const fromElsewhere = finalDrag.originStartMs !== self.startMs || finalDrag.originEndMs !== self.endMs;
      const drop = dropRibbonDrag({ ...finalDrag, originStartMs: self.startMs, originEndMs: self.endMs }, day);
      const proposedOffsetPx = msToPx(finalDrag.proposedStartMs - finalDrag.originStartMs);
      const bounced = finalDrag.overshootMs !== 0;
      if (drop.effect === "noop") {
        animateOffsetTo(0, bounced ? INGOT_BOUNCE : INGOT_SETTLE);
        return;
      }
      const land = (): void => {
        if (needsConfirm(drop)) {
          askMove({ startsAt: drop.startsAt, endsAt: drop.endsAt, warning: drop.warning, assumptions: [], carried: finalDrag.mode === "move" || fromElsewhere }, "pointer");
        } else {
          commitSpan(drop.startsAt, drop.endsAt, drop.warning);
        }
      };
      if (finalDrag.mode === "move") {
        // The bar lands when its spring settles, and only on the booking it
        // was let go on: a change of the booking meanwhile stops the spring.
        const droppedOn = finalDrag;
        landingRef.current = droppedOn;
        setSettling(true);
        animateOffsetTo(proposedOffsetPx, bounced ? INGOT_BOUNCE : INGOT_SETTLE, () => {
          if (landingRef.current !== droppedOn) return;
          landingRef.current = null;
          setSettling(false);
          land();
        });
      } else {
        // Resize renders its proposal on the base span directly (width is
        // not springable as a transform without distorting the bar's text).
        land();
      }
    },
    [animateOffsetTo, askMove, commitSpan, day, msToPx, needsConfirm, self],
  );
  /** An end taken at hours held from the keys, and then moved nothing or taken
   *  away by the browser: the press ended the hold, so nothing is sent, and
   *  the bar slides home from the held hours it was drawn at. */
  const endHomeFromHold = useCallback((held: RibbonDrag) => {
    if (self === null) return;
    setOffsetPx(msToPx(held.proposedStartMs - self.startMs));
    animateOffsetTo(0, INGOT_SETTLE);
  }, [animateOffsetTo, msToPx, self, setOffsetPx]);
  const beginPointerDrag = useCallback(
    (mode: RibbonDragMode) =>
      (event: React.PointerEvent<HTMLElement>) => {
        if (!writable || day === null || workRef.current !== null || heldRef.current) return;
        if (sessionRef.current !== null || handleSessionRef.current !== null) return; // first pointer wins
        // A question stands, or has been asked and is not drawn yet (the
        // spring's last frame asks, and the question is drawn a moment later):
        // the bar takes nothing.
        if (pending !== null || pendingRef.current !== null) return;
        event.preventDefault();
        event.stopPropagation();
        // The hand takes the bar where it is drawn, whatever was moving it: a
        // drop settling, the spring taking it home after "Leave it", or an
        // hour held from the keyboard. Taking it sets that movement aside, and
        // ends the hold, with its spoken line. By its middle, it keeps the
        // offset it is drawn at from the booking's hours, the held hour's
        // included, and the pull is measured from there: it neither jumps back
        // nor trails the hand. By an end, which moves the bar's edges and not
        // its offset, the offset goes, and the end is pulled from the hours
        // the bar was drawn at or landing on: those the keys held; those of the
        // drop it was settling onto (within a few pixels of where it stood, or,
        // in a bounce off another booking, within the rubber's give); going
        // home after "Leave it", the booking's own, so it is home at once. A
        // press that then travels no further than a tap sends nothing new: a
        // drop it took lands where it was going, and any other bar goes home.
        const landing = landingRef.current;
        const keysHeld = keyboardDragRef.current;
        const booking = override === null
          ? day.self
          : { ...day.self, startMs: override.startMs, endMs: override.endMs };
        const keptPx = mode !== "move"
          ? 0
          : springRef.current.state.value + (keysHeld === null ? 0 : msToPx(keysHeld.proposedStartMs - booking.startMs));
        stopSpring();
        landingRef.current = null;
        setSettling(false);
        if (keysHeld !== null) {
          keyboardDragRef.current = null;
          setKeyboardDrag(null);
          setAnnouncement("");
        }
        springRef.current.state = { value: keptPx, velocity: 0 };
        setOffsetPx(keptPx);
        const endFromHold = mode === "move" ? null : keysHeld;
        const base = mode === "move"
          ? booking
          : endFromHold !== null
            ? { ...booking, startMs: endFromHold.proposedStartMs, endMs: endFromHold.proposedEndMs }
            : landing !== null
              ? { ...booking, startMs: landing.proposedStartMs, endMs: landing.proposedEndMs }
              : booking;
        const taken = beginRibbonDrag(mode, base);
        const heading: RibbonDrag | null = landing !== null
          ? mode === "move"
            ? { ...landing, overshootMs: 0 }
            : { ...taken, bufferHit: landing.bufferHit, coveredInkTitle: landing.coveredInkTitle }
          : endFromHold !== null ? taken : null;
        sessionRef.current = { pointerId: event.pointerId, startClientX: event.clientX - keptPx, pressClientX: event.clientX, mode, heading, endFromHold };
        const captureTarget = event.currentTarget;
        if (typeof captureTarget.setPointerCapture === "function") {
          captureTarget.setPointerCapture(event.pointerId);
        }
        updateDrag(heading ?? taken);
        setNotice(null);
      },
    [day, msToPx, override, pending, setOffsetPx, stopSpring, updateDrag, writable],
  );
  const onPointerCancel = useCallback(
    (event: React.PointerEvent<HTMLElement>) => {
      const session = sessionRef.current;
      if (session === null || event.pointerId !== session.pointerId) return;
      sessionRef.current = null;
      updateDrag(null);
      // What the press did is undone, and nothing new is sent: an end taken
      // at hours held from the keys goes home, as the press ended the hold; a
      // bar taken while it settled onto a drop lands there still; and any
      // other goes home.
      if (session.endFromHold !== null) endHomeFromHold(session.endFromHold);
      else if (session.heading !== null) settleDrop(session.heading);
      else animateOffsetTo(0, INGOT_SETTLE);
    },
    [animateOffsetTo, endHomeFromHold, settleDrop, updateDrag],
  );
  const onPointerMove = useCallback(
    (event: React.PointerEvent<HTMLElement>) => {
      const session = sessionRef.current;
      const current = dragRef.current;
      if (session === null || current === null || day === null) return;
      if (event.pointerId !== session.pointerId) return;
      // A mouse that moves with no button down let go where no release was
      // heard (some browsers never report the pointer lost then): the drag
      // ends as a cancel. Only a mouse says which buttons are down.
      if (event.pointerType === "mouse" && event.buttons === 0) {
        onPointerCancel(event);
        return;
      }
      const travelledPx = event.clientX - session.pressClientX;
      const rawDeltaPx = event.clientX - session.startClientX;
      const rawDeltaMs = (rawDeltaPx / pxPerHour) * HOUR_MS;
      // A pointer that has not travelled past the planner's drag threshold
      // from where it was pressed moves nothing: a tap is not a move, though a
      // touch screen sends pointer moves with no travel, and a booking off the
      // quarter hour is not snapped onto it. A bar taken while it settled onto
      // a drop still lands there. The bar itself still follows the pointer,
      // from where it stood at the press, so a drag starts with no jump.
      const next: RibbonDrag = Math.abs(travelledPx) <= DRAG_THRESHOLD_PX
        ? session.heading ?? { ...current, proposedStartMs: current.originStartMs, proposedEndMs: current.originEndMs, overshootMs: 0, bufferHit: null, coveredInkTitle: null }
        : moveRibbonDrag(current, day, rawDeltaMs, event.shiftKey);
      if (session.mode === "move") {
        // The bar itself follows the pointer 1:1, compressed against
        // hard walls — the snapped landing lives on the shadow.
        const clampedPx = next.overshootMs === 0
          ? msToPx(rawDeltaMs)
          : msToPx(next.proposedStartMs - next.originStartMs);
        const givePx = next.overshootMs === 0 ? 0 : rubberPx(msToPx(next.overshootMs));
        setOffsetPx(clampedPx + givePx);
      }
      if (next.proposedStartMs !== current.proposedStartMs || next.proposedEndMs !== current.proposedEndMs) tick();
      updateDrag(next);
    },
    [day, msToPx, onPointerCancel, pxPerHour, setOffsetPx, tick, updateDrag],
  );
  const onPointerUp = useCallback(
    (event: React.PointerEvent<HTMLElement>) => {
      const session = sessionRef.current;
      if (session === null || event.pointerId !== session.pointerId) return;
      sessionRef.current = null;
      const finalDrag = dragRef.current;
      updateDrag(null);
      // An end taken at hours held from the keys that goes no further than a
      // tap sends nothing: the press ended the hold, and the bar goes home.
      if (session.endFromHold !== null && finalDrag === session.heading) endHomeFromHold(session.endFromHold);
      else if (finalDrag !== null) settleDrop(finalDrag);
    },
    [endHomeFromHold, settleDrop, updateDrag],
  );
  const onIngotKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLElement>) => {
      if (event.target !== event.currentTarget) return; // a grip's own keys are its own
      const arrow = event.key === "ArrowLeft" || event.key === "ArrowRight";
      // The bar keeps the arrows, Home, End, Page Up and Page Down whenever it
      // has the focus (it takes the focus only when the person may write), held
      // up by another write or a question or not: a key it let pass would reach
      // the planner, which nudges the selected furniture with it.
      if (RIBBON_KEYS.has(event.key)) event.preventDefault();
      if (!writable || day === null || pending !== null || workRef.current !== null || heldRef.current) return;
      // While a drop let go by the hand settles (about three quarters of a
      // second, or a second and a half after a bounce off another booking),
      // the keys wait as they do for a question: an hour held from here would
      // start from where the booking was, not from where the bar is landing.
      if (landingRef.current !== null) return;
      const base = override === null
        ? day.self
        : { ...day.self, startMs: override.startMs, endMs: override.endMs };
      const current = keyboardDrag ?? beginRibbonDrag(event.altKey ? "resize-end" : "move", base);
      if (arrow) {
        const stepMs = (event.shiftKey ? 1 : 15) * MINUTE_MS;
        const direction = event.key === "ArrowRight" ? 1 : -1;
        const already = current.mode === "resize-end"
          ? current.proposedEndMs - current.originEndMs
          : current.proposedStartMs - current.originStartMs;
        const next = moveRibbonDrag(current, day, already + direction * stepMs, event.shiftKey);
        if (next.proposedStartMs !== current.proposedStartMs || next.proposedEndMs !== current.proposedEndMs) tick();
        setKeyboardDrag(next);
        // A ghost's title is never blank (ribbonBookingTitle, the client's span words): only a day with no wall falls back.
        const wall = day.ghosts.find((ghost) => ghost.exclusion === "hard" && (ghost.occStartMs === next.proposedEndMs || ghost.occEndMs === next.proposedStartMs))?.title ?? "a confirmed booking";
        setAnnouncement(
          next.overshootMs !== 0 && next.mode === "move"
            ? RIBBON_COPY.announceBlocked(wall)
            : RIBBON_COPY.announceMove(rangeLabel(next.proposedStartMs, next.proposedEndMs, timeZone)),
        );
        return;
      }
      if (event.key === "Enter" && keyboardDrag !== null) {
        event.preventDefault();
        const drop = dropRibbonDrag(keyboardDrag, day);
        setKeyboardDrag(null);
        if (drop.effect === "commit") {
          // Keyboard commits are never animated — they repeat all day.
          if (needsConfirm(drop)) {
            // This Enter's own press is prevented above, so it answers nothing.
            askMove({ startsAt: drop.startsAt, endsAt: drop.endsAt, warning: drop.warning, assumptions: [] }, "keys");
          } else {
            commitSpan(drop.startsAt, drop.endsAt, drop.warning);
          }
        }
        return;
      }
    },
    [askMove, commitSpan, day, keyboardDrag, needsConfirm, override, pending, tick, timeZone, writable],
  );
  // An hour held from the keyboard is an operation in progress: Escape puts
  // it back where it was before it steps back anything else.
  // While the ribbon is hidden (the planner's chrome cleared, T-680), Esc
  // passes the held hour by, and it is still held when the ribbon comes back.
  useEscapeLayer("operation", {
    element: stripRef,
    open: keyboardDrag !== null && writable && day !== null && pending === null,
    onEscape: () => {
      setKeyboardDrag(null);
      setAnnouncement("");
    },
  });
  // Typed entry lands on the same drop path as a drag: exact, refused on a
  // wall, warned inside a guideline, questioned where a drag would be.
  const fieldRef = useRef<HTMLInputElement | null>(null);
  const setButtonRef = useRef<HTMLButtonElement | null>(null);
  const enterTyped = useCallback(
    (text: string) => {
      if (day === null || self === null || !writable) return;
      const date = rotaLocalDate(day.range.fromMs + 12 * HOUR_MS, timeZone);
      const parsed = parseWhenEntry(text, {
        date,
        timeZone,
        current: { startMs: self.startMs, endMs: self.endMs },
        defaultDurationMs: DEFAULT_WINDOW_MS,
      });
      if (parsed.kind === "unparsed") {
        setNotice({ kind: "hint", text: parsed.hint });
        return;
      }
      const attempt = typedRibbonDrag(day, self, parsed.startMs, parsed.endMs);
      if (!attempt.ok) {
        setNotice({ kind: "error", text: RIBBON_COPY.typedBlocked });
        return;
      }
      const drop = dropRibbonDrag(attempt.drag, day);
      setTyped("");
      setKeyboardDrag(null);
      const second = parsed.liveMs === null ? undefined : formatWallTime(parsed.liveMs, timeZone);
      const toClient = variant.kind === "client";
      const leftOut = second === undefined ? undefined : (toClient ? RIBBON_COPY.secondTimeClient : RIBBON_COPY.secondTimeOffice)(second);
      if (drop.effect === "noop") {
        const unasked = toClient && second !== undefined ? RIBBON_COPY.secondTimeUnasked(second, self.id !== CLIENT_DRAFT_SLOT_ID) : leftOut;
        setNotice(unasked === undefined ? null : { kind: "hint", text: `${unasked}.` });
        return;
      }
      const assumptions = leftOut === undefined ? parsed.assumptions : [leftOut, ...parsed.assumptions];
      const onceSent = toClient && second !== undefined ? [RIBBON_COPY.secondTimeSent(second), ...parsed.assumptions] : undefined;
      if (needsConfirm(drop)) {
        // Sent with "Set" from the keys, the question takes them: the button
        // that has them is disabled as the field empties. Otherwise they stay
        // in the field, or wherever the person went while an Enter was kept.
        const onSet = lastInputWasKeys() && document.activeElement === setButtonRef.current;
        askMove({ startsAt: drop.startsAt, endsAt: drop.endsAt, warning: drop.warning, assumptions, leftOut, onceSent }, onSet ? "keys" : "time field");
      } else {
        commitSpan(drop.startsAt, drop.endsAt, drop.warning, assumptions);
      }
    },
    [askMove, commitSpan, day, needsConfirm, self, timeZone, variant.kind, writable],
  );
  // Enter in the time field, which takes every key whatever is out. While
  // another write holds the lock, the bar is held, or the bar's own move is
  // untold, the entry is kept, and done once that is over if the field still
  // says the same, the bar stands where it stood at the press, and no read
  // since has found the booking where the person did not know it to be (a
  // booking that left and came back is not where they left it); typing on
  // sets it aside. While a move's question is open the new time takes its
  // place, as if "Leave it" had been pressed first. While it is kept, the
  // ribbon says so (`keptText`), so a second Enter is not pressed for want of
  // a sign; set aside because the bar stands elsewhere, the ribbon says that,
  // with what it shows now, while the field still holds the time (`typedAside`).
  // The bar's own move has had no answer: the read that tells it says whether
  // the booking stands where the bar showed it.
  const moveUntold = moveCheck !== null && moveCheck.tell.kind === "move";
  // The bar as it stands: its booking, hours and room. A kept Enter belongs to
  // the bar the person saw when they pressed it, because the write says that is
  // what they saw: sent from where a colleague's move has since put the
  // booking, it would go over a change they never saw.
  const barKey = self === null || day === null ? null : bookingKeyOf(self.id, self, day.spaceId);
  // The question closed by a time typed is the one the person can see, while
  // it is still the one that stands. One asked a moment ago and not yet drawn
  // (the spring's last frame asks it), over an earlier question or over none,
  // is left to be drawn, as a drop still settling is left to land: the typed
  // time takes its place only if it asks about or moves the booking itself.
  const enterTypedNow = useCallback((text: string) => {
    const drawn = questionDrawnRef.current;
    if (drawn !== null && drawn === pendingRef.current) setQuestion(null);
    enterTyped(text);
  }, [enterTyped, pendingRef, setQuestion]);
  const submitTyped = useCallback(
    (event: React.FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (typed.trim() === "" || barKey === null || self === null) return;
      setTypedAside(null);
      if (workRef.current !== null || heldRef.current || moveUntold) {
        // Where the person knows the booking to be: the bar as drawn, and,
        // until a read has shown where the bar's own move or Undo left it (out,
        // untold, or refused with the read after the refusal still owed),
        // where that write went from and asked for, with its untold earlier
        // ones. A write told before the press is in the bar as drawn. Not the
        // calendar under the bar: a read that lands while the bar's own write
        // is out is kept there unseen, and may hold a colleague's move; found
        // elsewhere already, it keeps the time from going.
        const shown: TypedPress = { bookingId: self.id, startMs: self.startMs, endMs: self.endMs, at: { startMs: self.startMs, endMs: self.endMs }, writes: [] };
        const own = ownWriteRef.current;
        const ownUnread = movingRef.current === self.id || (moveCheck !== null && moveCheck.bookingId === self.id
          && (moveCheck.tell.kind === "move" || (moveCheck.tell.kind === "booking-moved" && moveCheck.tell.refused?.asked === "move")));
        const pressed = own !== null && own.bookingId === self.id && ownUnread ? knowingOwnWrite(shown, own) : shown;
        queuedTypedRef.current = { text: typed, bar: barKey, pressed, foundElsewhere: readFindsElsewhere(pressed) };
        setKeptText(typed);
        return;
      }
      queuedTypedRef.current = null;
      setKeptText(null);
      enterTypedNow(typed);
    },
    [barKey, enterTypedNow, moveCheck, moveUntold, readFindsElsewhere, self, typed],
  );
  // (The kept Enter is done by an effect further down, after the reads that a
  // booking change takes the lock for.)
  // --- the office's phase handles -------------------------------------------
  const phaseInputs = useMemo(
    () => (office === null ? [] : phaseInputsFor(phases)),
    [office, phases],
  );
  const savedHandles = useMemo(
    () => (self === null || day === null || office === null
      ? null
      : deriveRibbonHandles({ spaceId: day.spaceId, startMs: self.startMs, endMs: self.endMs }, phaseInputs)),
    [day, office, phaseInputs, self],
  );
  const handles = handleDraft ?? savedHandles;
  const setHandleDraftBoth = useCallback((next: RibbonHandles | null) => {
    handleDraftRef.current = next;
    setHandleDraft(next);
  }, []);
  // The bar is drawn at the hours shown (its `left`) plus the spring's offset
  // from there. When the hours shown become the ones the bar was carried to (a
  // question opens, which shows the hours it asks about, or a move goes out),
  // the offset goes. When a question closes with the booking where it was, a
  // bar the pointer had carried takes its offset back and springs home from
  // where it stands. Each in the commit that changes the hours shown, so no
  // frame is painted with the one and not the other: the bar stands once as
  // far along as it was pulled, not twice, and does not jump as the question
  // opens or closes. A drop still settling when a time typed meanwhile asks
  // or moves is set aside: the last thing the person did stands.
  useLayoutEffect(() => {
    const before = questionDrawnRef.current;
    questionDrawnRef.current = pending;
    // Its words go with it, so the same question asked again from the time field is given again.
    if (pending === null && before !== null) setAnnouncement("");
    const spent = offsetSpentRef.current || pending !== null;
    offsetSpentRef.current = false;
    if (!spent && (before?.carried !== true || self === null)) return;
    const offsetPx = spent || before === null || self === null ? 0 : msToPx(Date.parse(before.startsAt) - self.startMs);
    stopSpring();
    landingRef.current = null;
    setSettling(false);
    springRef.current.state = { value: offsetPx, velocity: 0 };
    setOffsetPx(offsetPx);
    if (offsetPx !== 0) animateOffsetTo(0, INGOT_SETTLE);
  }, [override, pending]);
  // A marker draft dies when the booking on the bar changes (which booking,
  // its start, end or room), whoever changed it: its times were read against
  // the booking as it was. So do the bar's own keyboard hold and pointer drag,
  // which would otherwise send the booking back to a time worked out from
  // where it stood before, the question about a move asked of the booking as
  // it stood, and a drop still settling (the bar goes back to where the
  // booking now is). A keyboard hold or question ended so leaves the spoken
  // line on the booking's present times; a marker's draft, an empty line. (The
  // Undo offer goes with its sentence, by the rule for every sentence about
  // the booking, above.)
  // It is done in the commit that brings the change, so a key pressed just
  // after it lands on the booking as it now stands and keeps its hold.
  useLayoutEffect(() => {
    const barHeld = keyboardDragRef.current !== null || pendingRef.current !== null || confirmingRef.current !== null;
    if (confirmingRef.current !== null) {
      confirmingRef.current = null;
      setConfirming(null);
    }
    const markerHeld = handleDraftRef.current !== null;
    handleSessionRef.current = null;
    setHandleDraftBoth(null);
    setKeyboardDrag(null);
    if (sessionRef.current !== null) {
      sessionRef.current = null;
      updateDrag(null);
      springRef.current.state = { value: 0, velocity: 0 };
      setOffsetPx(0);
    }
    if (pendingRef.current !== null || landingRef.current !== null) {
      questionDrawnRef.current = null;
      landingRef.current = null;
      setQuestion(null);
      setSettling(false);
      stopSpring();
      springRef.current.state = { value: 0, velocity: 0 };
      setOffsetPx(0);
    }
    if (barHeld) setAnnouncement(self === null ? "" : rangeLabel(self.startMs, self.endMs, timeZone));
    else if (markerHeld) setAnnouncement("");
  }, [barKey, setHandleDraftBoth, setOffsetPx, setQuestion, stopSpring, timeZone, updateDrag]);
  // A marker draft, or a marker held by the pointer, dies whenever the phases
  // it was drawn from are replaced by different ones (a read, a save's answer):
  // saved, it would pair what the server now holds with times worked out from
  // what it held before, and could write over a colleague's change. A draft
  // ended so leaves an empty spoken line.
  const phasesKey = useMemo(
    () => phases.map((phase) => [phase.id, phase.templateKey ?? "", phase.name, phase.spaceId ?? "", phase.startsAt ?? "", String(phase.durationMinutes)].join("|")).join(";"),
    [phases],
  );
  useLayoutEffect(() => {
    if (handleDraftRef.current !== null) setAnnouncement("");
    handleSessionRef.current = null;
    setHandleDraftBoth(null);
  }, [phasesKey, setHandleDraftBoth]);
  // Whenever the booking on the bar changes on the server (which booking, its
  // start, end or room; a colleague's change through the live channel, or the
  // ribbon's own move told by the calendar), the API may have moved its phases
  // with it: read them again, holding the markers meanwhile. A lock held by another
  // write owes the read once it is given back. The ribbon's own answered move
  // reads at once and marks the span it moved to, so the calendar landing
  // there starts no second read, whichever comes first.
  const readAfterBookingChange = useCallback(() => {
    if (!beginWork("reading")) {
      rereadWantedRef.current = true;
      return;
    }
    phasesKnownRef.current = false;
    void readAgain().finally(endWork);
  }, [beginWork, endWork, readAgain]);
  const bookingKey = office === null || day === null ? null : bookingKeyOf(day.self.id, day.self, day.spaceId);
  // Judged on every read that counts, not only when the calendar's own picture
  // changes: a read that shows the booking anywhere but where the phases were
  // last read for (a colleague putting it back after this planner's move)
  // reads them again. A read begun before the ribbon's own last answered write
  // does not count.
  useEffect(() => {
    if (calendarReadNumber === null) return;
    // A read that counts shows no booking of the event in the plan's room (it
    // was moved to another room, or released): the phases read for it stand
    // for nothing here any more. Should it come back, even to the very place
    // they were read for, they are read again: they may have moved with it
    // while it was away.
    if (bookingKey === null || day === null) {
      if (office !== null && lastBookingKeyRef.current !== null) lastBookingKeyRef.current = "";
      return;
    }
    const own = ownAnswerRef.current;
    if (own !== null && day.self.id === own.bookingId && calendarReadNumber <= own.afterRead) return;
    const previous = lastBookingKeyRef.current;
    lastBookingKeyRef.current = bookingKey;
    if (previous === null || previous === bookingKey) return;
    bookingMoved();
    readAfterBookingChange();
  }, [bookingKey, bookingMoved, calendarReadNumber, day, office, readAfterBookingChange]);
  useEffect(() => {
    if (work !== null || !rereadWantedRef.current) return;
    readAfterBookingChange();
  }, [readAfterBookingChange, work]);
  // Each read that lands while a time is kept is judged as it lands, before
  // the kept Enter below can be done in the same commit: one that finds the
  // booking where the person does not know it to be, or not on the bar, keeps
  // the time from going for good. The bar's key matching again proves
  // nothing: a colleague who moved the booking may have put it back, and the
  // time would replace their put-back unseen.
  useEffect(() => {
    const queued = queuedTypedRef.current;
    if (queued === null || queued.foundElsewhere || !readFindsElsewhere(queued.pressed)) return;
    queuedTypedRef.current = { ...queued, foundElsewhere: true };
  }, [readFindsElsewhere]);
  // A kept Enter is done once the lock is given back and the bar is held for
  // nothing, and only in the render in which the booking on the bar is the
  // one now standing: when a booking change lands with the lock's release,
  // the reads above take the lock first (in this same commit, so the ref
  // says so), and the Enter waits for them. Done earlier, the typed time and
  // its Undo would start from the bar's span before that change. It waits, too,
  // while the bar's own move is untold: the read that tells it says whether the
  // booking stands where the bar showed it at the press. It is done only if
  // the bar stands where it stood at the press and no read since has found
  // the booking anywhere the person did not know it to be. Set aside
  // otherwise, or because the bar has gone, the time stays typed and a
  // sentence of its own says so (`typedAside`), after whatever is already said.
  useEffect(() => {
    const queued = queuedTypedRef.current;
    if (work !== null || workRef.current !== null || held || moveUntold || queued === null) return;
    queuedTypedRef.current = null;
    setKeptText(null);
    if (queued.text !== typed) return;
    if (self !== null && queued.bar === barKey && !queued.foundElsewhere) {
      enterTypedNow(queued.text);
      return;
    }
    setTypedAside({ text: queued.text, ...queued.pressed });
  }, [barKey, enterTypedNow, held, moveUntold, self, typed, work]);
  // Phases not known whose last read did not answer are read again after a
  // while: not while the bar is in the pointer's hand or still settling (its
  // drop would meet the lock), but once it has landed.
  useEffect(() => {
    // Nor under an hour held from the keyboard, a move's open question or an
    // open confirmation: the read would take the lock from them.
    if (phasesBehind === 0 || work !== null || readingLate || drag !== null || settling
      || keyboardDrag !== null || pending !== null || confirming !== null) return;
    const timer = setTimeout(() => {
      if (beginWork("reading")) void readAgain().finally(endWork);
    }, PHASE_REREAD_DELAY_MS);
    return () => { clearTimeout(timer); };
  }, [beginWork, confirming, drag, endWork, keyboardDrag, pending, phasesBehind, readAgain, readingLate, settling, work]);
  /** A touch of a marker while the saved times are not known reads them; it moves nothing. */
  const touchToSettle = useCallback((): boolean => {
    if (phasesKnownRef.current) return false;
    if (beginWork("checking")) void readAgain().finally(endWork);
    return true;
  }, [beginWork, endWork, readAgain]);
  // The save is planned from the phases as last read, the booking on the bar,
  // the event's other live bookings, and the markers as the person left them:
  // only what moved is written, as ONE request the server writes whole or not
  // at all (POST /events/:id/phase-moves). It names the booking as the bar
  // shows it: where the calendar has it, or where the ribbon's own move put it
  // before the calendar has told it.
  //  - saved: the phases as saved;
  //  - a phase changed under this copy (a colleague's save): nothing was
  //    written; the answer's phases are shown and the full sentence is true in
  //    both its halves;
  //  - the booking moved, changed room or was released since the calendar was
  //    read (a colleague's Diary move, or the ribbon's own move that got no
  //    answer): nothing was written; the answer's phases are shown, the short
  //    sentence, and the calendar is read again;
  //  - a phase it changes is held by another live booking of the event (one
  //    the calendar this planner read may not show): nothing was written; the
  //    answer's phases are shown and the short sentence;
  //  - refused otherwise: nothing was written; the short sentence, then a read;
  //  - no answer (a lost connection, a server error, the time bound): it may
  //    have landed. Nothing is said, "Refreshing event times…" stays up, and
  //    the event is read until a read answers, which tells it (readAnswered).
  // A marker let go that cannot be saved (nothing it moved is this booking's
  // to write, a plan one request cannot carry whole, times not yet read,
  // another write out) sends nothing and says so.
  // Live moved where Doors is only drawn would store the drawn Doors as the
  // time the guests come in, which nothing could tell from a chosen one
  // afterwards (planRibbonPhases): nothing is sent, the markers stay where the
  // person left them, and the line asks for Doors with one control that sets
  // it at the time shown, keeping the Live they asked for (`doorsSet`).
  const saveHandles = useCallback(
    (next: RibbonHandles, doorsSet = false, fromKeys = false) => {
      setHandleDraftBoth(null);
      if (day === null || office === null || self === null || savedHandles === null) return;
      const notSaved = (): void => { setNotice({ kind: "error", text: RIBBON_COPY.handleNotSaved }); };
      const span = { spaceId: day.spaceId, startMs: self.startMs, endMs: self.endMs };
      const plannedOn = self.id;
      const named = { id: plannedOn, startsAt: iso(self.startMs), endsAt: iso(self.endMs), spaceId: day.spaceId };
      const plan = planRibbonPhases(next, phaseInputs, span, day.otherBookings, { doorsSet });
      // Asked only on times known, and only where setting Doors could then be
      // sent whole; otherwise the short sentence, as for any marker that
      // cannot be saved. While another write holds the lock the line waits
      // for it, and its control with it.
      if (plan.doorsUnset !== null && phasesKnownRef.current
        && ribbonPhaseMove(planRibbonPhases(next, phaseInputs, span, day.otherBookings, { doorsSet: true }).writes, phases, named) !== null) {
        setHandleDraftBoth(next);
        // The line takes the place of what a save says; an older sentence
        // goes, and whatever is said after it shows beside it.
        setNotice(null);
        setDoorsAsked(next);
        // Given once: from the keys, by its name as they go into it (asked
        // again while it stands, the keys go into it again); opened by the
        // pointer, by the live region. Unlike a question about a move, the
        // line is given whichever way it opens: it tells that the marker let
        // go was not saved, which the person did not ask for.
        if (fromKeys) {
          askForKeys({ on: "doors" });
          setAnnouncement("");
        } else {
          setAnnouncement(RIBBON_COPY.askAloud(RIBBON_COPY.doorsFirst, RIBBON_COPY.doorsSetAt(formatWallTime(next.doorsMs, timeZone)), RIBBON_COPY.doorsLeave));
        }
        return;
      }
      const writes = plan.writes;
      if (writes.length === 0) {
        // A marker moved over only a phase this booking does not write (in
        // another room, held by another booking of the event, or a Setup
        // outside the booking) is not saved over it.
        if (movedInnerMarker(next, savedHandles)) notSaved();
        return;
      }
      const before = phases;
      const move = ribbonPhaseMove(writes, before, named);
      if (move === null || !phasesKnownRef.current || !beginWork("saving")) {
        notSaved();
        return;
      }
      const eventId = office.eventId;
      const bookingChanges = bookingChangesRef.current;
      // What a save that lands says: the markers it stored at a time the
      // person did not set are named, with that time; otherwise the short
      // sentence.
      const stamped = ribbonStampedMarkers(next, phaseInputs, span, writes);
      const savedText = stamped.length === 0
        ? RIBBON_COPY.handleSaved
        : RIBBON_COPY.handleSavedWith(stamped.map((one) => `${handleLabel(one.marker)} at ${formatWallTime(one.ms, timeZone)}`));
      void (async () => {
        try {
          const outcome = await saveRibbonMove(eventId, move, WRITE_TIMEOUT_MS);
          if (outcome.kind === "saved" || outcome.kind === "changed" || outcome.kind === "booking-moved" || outcome.kind === "other-booking") {
            // An older read's answer never overwrites what the server answered.
            supersedeReads();
            setPhases(outcome.phases);
            phasesKnownRef.current = true;
            if (outcome.kind === "saved") setNotice({ kind: "hint", text: savedText });
            else if (outcome.kind === "changed") setNotice({ kind: "error", text: RIBBON_COPY.handleFailed });
            else notSaved();
            // The booking moved under this copy: the calendar is read until a
            // read that set out after the refusal lands and puts the bar there.
            // The phases the refusal answered stand at the place the booking
            // moved to; should a colleague put it back before that read, the
            // read would find the booking where the phases were last read for,
            // so that mark is wiped: the next read that counts reads them again.
            if (outcome.kind === "booking-moved") {
              lastBookingKeyRef.current = "";
              afterFailedMove({ bookingId: plannedOn, tell: { kind: "booking-moved" } });
            }
            return;
          }
          if (outcome.kind === "refused") {
            notSaved();
            shiftWork("checking");
            await readAgain();
            return;
          }
          checkRef.current = { move, before, bookingChanges, savedText };
          phasesKnownRef.current = false;
          setNotice(null);
          shiftWork("checking");
          await readAgain();
        } finally {
          endWork();
        }
      })();
    },
    [afterFailedMove, beginWork, day, endWork, office, phaseInputs, phases, readAgain, savedHandles, self, setHandleDraftBoth, shiftWork, supersedeReads, timeZone],
  );
  const beginHandleDrag = useCallback(
    (handle: RibbonHandle) =>
      (event: React.PointerEvent<HTMLElement>) => {
        // One write at a time: a second save planned from the phases before
        // the first answered could ask for what the first just made.
        if (!writable || handles === null || pending !== null || workRef.current !== null || heldRef.current) return;
        if (sessionRef.current !== null || handleSessionRef.current !== null) return;
        event.preventDefault();
        event.stopPropagation();
        if (touchToSettle()) return;
        // Nothing changes at the press: the markers move only once the pointer
        // has travelled past the drag threshold.
        const before = handleDraftRef.current;
        handleSessionRef.current = { pointerId: event.pointerId, startClientX: event.clientX, handle, origin: before ?? handles, before };
        const captureTarget = event.currentTarget;
        if (typeof captureTarget.setPointerCapture === "function") {
          captureTarget.setPointerCapture(event.pointerId);
        }
      },
    [handles, pending, touchToSettle, writable],
  );
  const onHandlePointerCancel = useCallback(
    (event: React.PointerEvent<HTMLElement>) => {
      const session = handleSessionRef.current;
      if (session === null || event.pointerId !== session.pointerId) return;
      handleSessionRef.current = null;
      setHandleDraftBoth(session.before);
    },
    [setHandleDraftBoth],
  );
  const onHandlePointerMove = useCallback(
    (event: React.PointerEvent<HTMLElement>) => {
      const session = handleSessionRef.current;
      if (session === null || event.pointerId !== session.pointerId) return;
      // As on the bar: a mouse moving with no button down let go unheard, and
      // the marker goes back unsaved.
      if (event.pointerType === "mouse" && event.buttons === 0) {
        onHandlePointerCancel(event);
        return;
      }
      const travelPx = event.clientX - session.startClientX;
      const previous = handleDraftRef.current ?? session.origin;
      // A pointer that has not travelled past the planner's drag threshold
      // from where it was pressed moves nothing: a tap is not a move, though a
      // touch screen sends pointer moves with no travel, and a marker off the
      // quarter hour stays where it stands. Past it, the marker goes where the
      // travel from the press puts it, as before.
      const next = Math.abs(travelPx) <= DRAG_THRESHOLD_PX
        ? session.before
        : moveRibbonHandle(session.origin, session.handle, handleValue(session.origin, session.handle) + (travelPx / pxPerHour) * HOUR_MS, { fine: event.shiftKey });
      if (handleValue(next ?? session.origin, session.handle) !== handleValue(previous, session.handle)) tick();
      setHandleDraftBoth(next);
    },
    [onHandlePointerCancel, pxPerHour, setHandleDraftBoth, tick],
  );
  const onHandlePointerUp = useCallback(
    (event: React.PointerEvent<HTMLElement>) => {
      const session = handleSessionRef.current;
      if (session === null || event.pointerId !== session.pointerId) return;
      handleSessionRef.current = null;
      // Let go within the threshold, the press moved nothing: nothing is
      // saved, and a draft from before it stays as it was.
      const draft = handleDraftRef.current;
      if (draft !== null && draft !== session.before) saveHandles(draft);
      event.stopPropagation();
    },
    [saveHandles],
  );
  const onHandleKeyDown = useCallback(
    (handle: RibbonHandle) =>
      (event: React.KeyboardEvent<HTMLElement>) => {
        // A marker keeps the bar's keys too, whenever it has the focus.
        if (RIBBON_KEYS.has(event.key)) event.preventDefault();
        if (!writable || handles === null || pending !== null) return;
        const isMarkerKey = event.key === "ArrowLeft" || event.key === "ArrowRight" || event.key === "Enter";
        if (isMarkerKey && (workRef.current !== null || heldRef.current || touchToSettle())) {
          event.preventDefault();
          event.stopPropagation();
          return;
        }
        if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
          event.preventDefault();
          event.stopPropagation();
          const stepMs = (event.shiftKey ? 1 : 15) * MINUTE_MS;
          const direction = event.key === "ArrowRight" ? 1 : -1;
          const next = moveRibbonHandle(handles, handle, handleValue(handles, handle) + direction * stepMs, { fine: event.shiftKey });
          if (handleValue(next, handle) !== handleValue(handles, handle)) tick();
          setHandleDraftBoth(next);
          setAnnouncement(`${handleLabel(handle)} ${formatWallTime(handleValue(next, handle), timeZone)}`);
          return;
        }
        if (event.key === "Enter" && handleDraft !== null) {
          event.preventDefault();
          event.stopPropagation();
          // Should this Enter open the line that asks for Doors, the line takes the keys.
          saveHandles(handleDraft, false, true);
          return;
        }
      },
    [handleDraft, handles, pending, saveHandles, setHandleDraftBoth, tick, timeZone, touchToSettle, writable],
  );
  // The line that asks for Doors: its control sets Doors at the time shown and
  // saves the Live asked for; "Leave it" puts Live back, as Escape does (the
  // layer below), and the spoken line with it.
  const doorsQuestion = doorsAsked !== null && doorsAsked === handleDraft ? doorsAsked : null;
  const doorsLineRef = useRef<HTMLSpanElement | null>(null);
  // The line is about Live: answered from the keys, the keys go back to Live's
  // marker, not to the bar, where the next arrow and Enter would move the
  // booking itself. Answered with the pointer, the arrows stay the room's.
  // Which it was, the click says first (pressedFromKeys): the planner's
  // record of the last input may not know, since a marker's own keys stop at
  // the marker and never reach it, so it decides only where the click cannot.
  const focusLiveMarker = useCallback(() => {
    stripRef.current?.querySelector<HTMLElement>(".when-ribbon__grip--live")?.focus({ preventScroll: true });
  }, []);
  const setDoorsShown = useCallback((draft: RibbonHandles, fromKeys: boolean) => {
    setDoorsAsked(null);
    setAnnouncement("");
    if (fromKeys) focusLiveMarker();
    saveHandles(draft, true);
  }, [focusLiveMarker, saveHandles]);
  const leaveDoors = useCallback((fromKeys: boolean) => {
    setDoorsAsked(null);
    setHandleDraftBoth(null);
    setAnnouncement("");
    if (fromKeys) focusLiveMarker();
  }, [focusLiveMarker, setHandleDraftBoth]);
  // --- the line's place, and a press on it -----------------------------------
  // An answer by the pointer empties the line, and the box would close up under
  // the pointer: the "Booking time" row would come down there (at 1200 px or
  // less, the room behind the ribbon), and the second press of a double click
  // would close the ribbon or land on the room. As a tab strip keeps its tabs'
  // place after one is closed, the line keeps its box, empty, until the pointer
  // has left it and half a second has passed since the answer, whichever is
  // later; a press on the empty line does nothing, and a question or sentence
  // that opens meanwhile takes the place. An answer from the keys closes it at
  // once. A line that has just opened (some open later than the press that
  // asked for them: after the bar settles, a kept Enter, or an answer from the
  // network) lets no pointer's press through for that same half second, so a
  // pointer that happens to rest where it appears cannot answer it unread; the
  // keys answer at once. Whether the pointer is on the line is what its own
  // enter and leave last said, and a mouse that has just pressed there is: a
  // finger or a pen that lifts has already left before its tap's click, so a
  // tap's place goes after the half second.
  const sayRef = useRef<HTMLDivElement | null>(null);
  const [sayHeld, setSayHeld] = useState<number | null>(null);
  const sayHoldRef = useRef<{ pointerIn: boolean; pressedBy: string; timePassed: boolean; timer: ReturnType<typeof setTimeout> | null }>({ pointerIn: false, pressedBy: "", timePassed: true, timer: null });
  const releaseSayHold = useCallback(() => {
    const hold = sayHoldRef.current;
    if (hold.timer !== null) clearTimeout(hold.timer);
    hold.timer = null;
    hold.timePassed = true;
    setSayHeld(null);
  }, []);
  const holdSayPlace = useCallback(() => {
    const hold = sayHoldRef.current;
    if (hold.timer !== null) clearTimeout(hold.timer);
    if (hold.pressedBy === "mouse") hold.pointerIn = true;
    hold.pressedBy = "";
    hold.timePassed = false;
    hold.timer = setTimeout(() => {
      hold.timer = null;
      hold.timePassed = true;
      if (!hold.pointerIn) setSayHeld(null);
    }, SAY_SETTLE_MS);
    setSayHeld(sayRef.current?.getBoundingClientRect().height ?? 0);
  }, []);
  const onSayPointerEnter = useCallback(() => {
    sayHoldRef.current.pointerIn = true;
  }, []);
  const onSayPointerDown = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    sayHoldRef.current.pressedBy = event.pointerType;
  }, []);
  const onSayPointerLeave = useCallback(() => {
    const hold = sayHoldRef.current;
    hold.pointerIn = false;
    if (hold.timePassed) setSayHeld(null);
  }, []);
  useEffect(() => {
    const hold = sayHoldRef.current;
    return () => {
      if (hold.timer !== null) clearTimeout(hold.timer);
    };
  }, []);
  // The client's day on screen could not be read again: it is the last one read.
  const dayStale = office === null && day !== null && calendarStatus === "error";
  // What the line says, part by part: new words, or a new part, are what a
  // pointer has not read yet. The same words set again (a read that tells what
  // was already said) and anything outside the line (a price) leave it as it is.
  const sayWords = [
    pending === null ? "" : `move ${pending.startsAt} ${pending.endsAt} ${pending.warning ?? ""} ${pending.assumptions.join(" ")}`,
    confirming === null || pending !== null ? "" : `confirm ${String(confirming.startMs)} ${String(confirming.endMs)}`,
    doorsQuestion === null || pending !== null ? "" : `doors ${String(doorsQuestion.doorsMs)}`,
    notice === null || pending !== null ? "" : `${notice.kind} ${notice.text}${notice.kind === "moved" && notice.undo !== null ? " undo" : ""}`,
    dayStale ? "stale" : "",
  ].filter((part) => part !== "").join("\n");
  const sayDeafRef = useRef(false);
  useLayoutEffect(() => {
    if (sayWords === "") {
      sayDeafRef.current = false;
      return;
    }
    sayDeafRef.current = true;
    const timer = setTimeout(() => {
      sayDeafRef.current = false;
    }, SAY_SETTLE_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [sayWords]);
  /** A press on one of the line's buttons: true from the keys, which answer at
   *  once (and close a kept place at once); false from a pointer, which keeps
   *  the line's place; null for a pointer's press while the line has only just
   *  opened, which does nothing. */
  const pressOnLine = useCallback((event: ReactMouseEvent<HTMLButtonElement>): boolean | null => {
    if (pressedFromKeys(event)) {
      releaseSayHold();
      return true;
    }
    if (sayDeafRef.current) return null;
    holdSayPlace();
    return false;
  }, [holdSayPlace, releaseSayHold]);
  // A question holds the keyboard while the keyboard is in the ribbon, as an
  // alertdialog does: the planner's own keys wait (none nudges the furniture
  // from one of its buttons), and Escape answers no. For the question about a
  // move and for "Confirm it" the focus then goes back to the bar; for the line
  // that asks for Doors, to Live's marker, as "Leave it" does. Pressed in the
  // time field, Escape answers no and the keys stay in the field, as they do
  // when a time typed there asks: the person is typing, and the next key must
  // neither move the booking nor reach the planner, where Backspace removes
  // the selection. With the keyboard elsewhere (a question opened with the
  // pointer and left for later, the panel closed over it, the chrome cleared
  // away) the planner keeps its keys, and Escape does what it does for the
  // room; a marker's draft still puts Live back on Escape (the layer below)
  // and leaves the focus be.
  const keysInRibbon = useCallback((): boolean => stripRef.current?.closest(".when-ribbon")?.contains(document.activeElement) === true, []);
  const keysInField = useCallback((): boolean => fieldRef.current !== null && document.activeElement === fieldRef.current, []);
  const barUnlessField = useCallback((): HTMLElement | null => (keysInField() ? null : ingotRef.current), [keysInField]);
  useEscapeLayer("modal", {
    element: stripRef,
    open: pending !== null && writable ? keysInRibbon : false,
    onEscape: () => {
      releaseSayHold();
      setQuestion(null);
    },
    returnFocusTo: barUnlessField,
  });
  useEscapeLayer("modal", {
    element: stripRef,
    open: confirming !== null && pending === null ? keysInRibbon : false,
    onEscape: () => {
      releaseSayHold();
      setConfirming(null);
      setAnnouncement("");
    },
    returnFocusTo: barUnlessField,
  });
  useEscapeLayer("modal", {
    element: stripRef,
    open: doorsQuestion !== null && pending === null ? keysInRibbon : false,
    onEscape: () => {
      releaseSayHold();
      leaveDoors(!keysInField());
    },
  });
  // Opened from the keys, a question takes them (focusQuestionRef), on the
  // answer that can be undone, or, where the act cannot be undone or would
  // store what nobody chose, on the answer that stores nothing: "Move it" (a
  // move has its Undo); "Not yet" (a confirmation has none); "Leave it" for
  // the client's proposal (it has none either); "Leave it" for Doors (the
  // line is there so that no Doors time is stored by reflex). The Enter that opened it had its own press prevented, so it
  // answers nothing; a held key's repeats are swallowed on the line (below).
  // The ask is used up in the render it brings (askForKeys), and only there:
  // it never takes the keys, or gives words, in a later one.
  useLayoutEffect(() => {
    const asked = focusQuestionRef.current;
    if (asked === null) return;
    focusQuestionRef.current = null;
    answerTakingKeys(sayRef.current, asked)?.focus({ preventScroll: true });
  });
  /** A held Enter or Space repeats; on the line its repeats press nothing. */
  const onSayKeyDown = useCallback((event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.repeat && (event.key === "Enter" || event.key === " ")) event.preventDefault();
  }, []);
  // So is a phase handle moved from the keyboard and not yet saved, and the
  // markers kept for the line that asks for Doors. A handle held by the
  // pointer is left to its pointer, which saves on release. Escape pressed on
  // one of the line's buttons gives the keys back to Live's marker, as its
  // answers do.
  useEscapeLayer("operation", {
    element: stripRef,
    open: () => handleDraftRef.current !== null && handleSessionRef.current === null && writable && handles !== null && pending === null,
    onEscape: () => {
      const fromLine = doorsLineRef.current?.contains(document.activeElement) === true;
      setHandleDraftBoth(null);
      setAnnouncement("");
      if (fromLine) {
        releaseSayHold();
        focusLiveMarker();
      }
    },
  });
  const shownStartMs = self === null
    ? 0
    : pending !== null
      ? Date.parse(pending.startsAt)
      : keyboardDrag?.proposedStartMs ?? (drag !== null && drag.mode !== "move" ? drag.proposedStartMs : self.startMs);
  const shownEndMs = self === null
    ? 0
    : pending !== null
      ? Date.parse(pending.endsAt)
      : keyboardDrag?.proposedEndMs ?? (drag !== null && drag.mode !== "move" ? drag.proposedEndMs : self.endMs);
  // --- the price line (office): the venue's own estimate, once the window
  //     has rested a moment ---------------------------------------------------
  const hasSelf = self !== null;
  const venueId = office?.venueId ?? null;
  const guestCount = office?.guestCount ?? null;
  const spaceId = day?.spaceId ?? null;
  useEffect(() => {
    if (venueId === null || spaceId === null || !hasSelf) {
      setPrice({ kind: "idle" });
      return;
    }
    const window = priceWindowFor(spaceId, shownStartMs, shownEndMs, timeZone, guestCount);
    if (window.kind === "none") {
      setPrice({ kind: "idle" });
      return;
    }
    if (window.kind === "crosses-midnight") {
      setPrice({ kind: "note", text: RIBBON_COPY.priceSameDayOnly });
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      setPrice({ kind: "working" });
      estimatePrice(venueId, window.input)
        .then((estimate) => {
          if (cancelled) return;
          // No line at all means the venue's sheet has no slot holding this
          // window (0089): say so rather than show a nought.
          setPrice(estimate.lineItems.length === 0
            ? { kind: "note", text: RIBBON_COPY.priceNoSlot }
            : { kind: "ready", text: RIBBON_COPY.priceLine(formatPrice(estimate.total, estimate.currency)) });
        })
        .catch(() => {
          // The ribbon is not the place to debug the price book: no line, no fuss.
          if (!cancelled) setPrice({ kind: "idle" });
        });
    }, PRICE_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [guestCount, hasSelf, shownEndMs, shownStartMs, spaceId, timeZone, venueId]);

  // What is said of a time typed in the field: kept while something is out;
  // set aside, while the field still holds it, with what the bar shows now
  // (the booking elsewhere, another of the event's, or no bar at all). It says
  // the booking has moved only when it stands somewhere other than where the
  // person knows it to be: where the bar showed it at the press, and where
  // their own moves of it not yet told at the press, or sent since, went from
  // or to; once one of those is told as made, where it put the booking in
  // place of the press and of the moves before it. Found where the bar stood
  // before their own move that was refused or never landed, or where a move of
  // theirs put it, it says only that the time was not sent (TypedPress).
  const typedSetAside = typedAside !== null && typed === typedAside.text;
  let typedLine: string | null = null;
  if (keptText !== null && typed === keptText) {
    typedLine = RIBBON_COPY.typedKept;
  } else if (typedAside !== null && typedSetAside) {
    if (self === null || day === null) {
      typedLine = RIBBON_COPY.typedNotSentGone;
    } else if (self.id !== typedAside.bookingId) {
      typedLine = RIBBON_COPY.typedNotSentOther(`${formatWallDay(self.startMs, timeZone)}, ${rangeLabel(self.startMs, self.endMs, timeZone)}`);
    } else if (knownPlaces(typedAside).some((at) => at.startMs === self.startMs && at.endMs === self.endMs)) {
      typedLine = RIBBON_COPY.typedNotSent;
    } else {
      const hours = rangeLabel(self.startMs, self.endMs, timeZone);
      const sameDay = formatWallDay(self.startMs, timeZone) === formatWallDay(typedAside.startMs, timeZone);
      typedLine = RIBBON_COPY.typedNotSentMoved(sameDay ? hours : `${formatWallDay(self.startMs, timeZone)}, ${hours}`);
    }
  }
  // A refusal beside a time set aside says only what happened: the typed
  // time's sentence says what to do.
  const noticeText = notice === null ? "" : notice.kind !== "moved" && notice.said !== undefined && typedSetAside ? notice.said : notice.text;
  const typedSay = typedLine === null ? null : (
    <span className="when-ribbon__notice when-ribbon__notice--hint when-ribbon__aside" data-testid="when-ribbon-typed" role="status">{typedLine}</span>
  );

  const entry = writable ? (
    <form key="entry" className="when-ribbon__entry" onSubmit={submitTyped}>
      <input
        ref={fieldRef}
        className="when-ribbon__input"
        type="text"
        data-testid="when-ribbon-entry"
        aria-label={RIBBON_COPY.typedLabel}
        placeholder={RIBBON_COPY.typedPlaceholder}
        value={typed}
        // Never disabled or read-only for work or a question: it keeps
        // the focus and every key (a disabled field drops the focus, and
        // the keys typed next would reach the planner, where Backspace
        // removes the selection). Typing on sets a kept Enter aside.
        onChange={(event) => {
          queuedTypedRef.current = null;
          setKeptText(null);
          setTyped(event.target.value);
        }}
      />
      <button ref={setButtonRef} type="submit" className="when-ribbon__button" disabled={day === null || typed.trim() === ""}>
        {RIBBON_COPY.typedSet}
      </button>
    </form>
  ) : null;

  if (day === null) {
    const noticeStands = notice !== null && (office === null || (notice.kind !== "moved" && notice.gone === true));
    return (
      <aside className="when-ribbon" data-testid="when-ribbon" data-variant={variant.kind} aria-label="When" onFocus={onRibbonFocus} onBlur={onRibbonBlur}>
        {noticeStands || typedSay !== null ? (
          <div className="when-ribbon__say" data-testid="when-ribbon-say">
            {/* To React the same span as beside the bar (its key, its children), so it is said once: as it comes. */}
            {noticeStands ? <span key="notice" className={`when-ribbon__notice when-ribbon__notice--${notice.kind}`} role={notice.kind === "error" ? "alert" : "status"}>{noticeText}{null}</span> : null}
            {typedSay}
          </div>
        ) : null}
        <div className="when-ribbon__row">
          {/* The client's keys wait here for the bar: on the sentence that comes, they would have it read out twice. */}
          <span key="waits" ref={office === null ? noteRef : undefined} className="when-ribbon__eyebrow" data-keys-own-arrows="true" onBlur={(event) => { event.currentTarget.removeAttribute("tabindex"); }}>{RIBBON_COPY.heading}</span>
          {calendarStatus === "loading" || calendarRefreshing ? (
            <ActivityStatus>{office !== null ? "Loading event times…" : RIBBON_COPY.roomDayLoading}</ActivityStatus>
          ) : calendarStatus === "error" ? (
            <span className={`when-ribbon__note${office !== null ? "" : " when-ribbon__note--alone"}`} role={office !== null ? "note" : "alert"}>
              {office !== null ? RIBBON_COPY.loadFailed : RIBBON_COPY.roomDayFailed}{" "}
              <button type="button" className="when-ribbon__link" onClick={refetch}>
                {RIBBON_COPY.tryAgain}
              </button>
            </span>
          ) : office !== null ? (
            <span
              ref={noteRef}
              className="when-ribbon__note when-ribbon__note--alone"
              role="note"
              data-keys-own-arrows="true"
              onBlur={(event) => { event.currentTarget.removeAttribute("tabindex"); }}
            >
              {bookedElsewhere !== null ? RIBBON_COPY.notInThisRoom(bookedElsewhere) : hadBar ? RIBBON_COPY.noBookingNow : RIBBON_COPY.notInDiary}{" "}
              <a className="when-ribbon__link" href="/diary?view=day">
                {RIBBON_COPY.openDiary}
              </a>
            </span>
          ) : null}
          {/* The client may be typing as their day goes: the same field stays (its key), with its words and the keys. */}
          {office === null && hadBar ? entry : null}
        </div>
      </aside>
    );
  }
  if (self === null) return null;
  const active = drag ?? keyboardDrag;
  // Every third hour of the venue's own clock (a count of ticks would slip by
  // an hour once the clocks have changed).
  const ticks = hourTicks(day.range, timeZone).filter((tick) => Number(tick.label.slice(0, 2)) % 3 === 0);
  const nowMs = Date.now();
  const showNow = nowMs >= day.range.fromMs && nowMs < day.range.toMs;
  const shadowDrag =
    drag !== null &&
    drag.mode === "move" &&
    (drag.proposedStartMs !== drag.originStartMs || drag.proposedEndMs !== drag.originEndMs)
      ? drag
      : null;
  const isDraft = self.id === CLIENT_DRAFT_SLOT_ID;
  const readOnlyText = office !== null ? RIBBON_COPY.readOnly : RIBBON_COPY.clientConfirmedNote;
  const hintText = !writable
    ? readOnlyText
    : office !== null
      ? RIBBON_COPY.dragHint
      : isDraft
        ? RIBBON_COPY.clientDraftNote
        : RIBBON_COPY.clientHint;
  const confirmCopy = moveQuestionCopy(variant.kind);
  // Bookings read for the hours round this day count for a move, but only this day's are drawn.
  const onStrip = (startMs: number, endMs: number): boolean => startMs < day.range.toMs && endMs > day.range.fromMs;
  const showGrips = office !== null && writable && handles !== null && drag === null && keyboardDrag === null && pending === null;
  const canConfirmHold = office !== null && writable && self.kind === "hold" && !isDraft && pending === null && confirming === null && !countsConfirmed;
  // Confirming waits while a write is out, a booking move is untold or the bar
  // is held for a read of the calendar, so it confirms the time it names. The
  // read owed after an answer does not hold it: the answer told the time.
  const confirmWaits = work !== null || (moveCheck !== null && moveCheck.tell.kind !== "answered") || held;
  const offeredUndo = notice?.kind === "moved" ? notice.undo : null;
  // A question or a sentence stands: the line at the ribbon's free edge holds it.
  const saying = pending !== null || confirming !== null || doorsQuestion !== null || notice !== null || typedSay !== null || dayStale;
  const legendText = office !== null && writable && handles !== null ? handleLegend(handles, timeZone) : null;
  return (
    <aside className="when-ribbon" data-testid="when-ribbon" data-variant={variant.kind} aria-label="When" onFocus={onRibbonFocus} onBlur={onRibbonBlur}>
      {/* What must be answered or read (the questions, then the sentence)
          stands on a line of its own at the ribbon's free edge: the top, where
          the planner holds the box by its foot, so a line that opens or closes
          grows or shrinks the box away from the strip, and the bar and the
          markers stay under the pointer that let them go. Where the planner
          holds the box by its top (ReferenceViewer.css), its sheet moves the
          line to the foot. The line wraps rather than run past the ribbon's
          edge, which clips. */}
      {saying || sayHeld !== null ? (
        <div
          ref={sayRef}
          className="when-ribbon__say"
          data-testid="when-ribbon-say"
          data-held={sayHeld !== null ? "true" : undefined}
          style={sayHeld !== null ? { minHeight: `${String(sayHeld)}px` } : undefined}
          onPointerEnter={onSayPointerEnter}
          onPointerLeave={onSayPointerLeave}
          onPointerDown={onSayPointerDown}
          onKeyDown={onSayKeyDown}
        >
          {pending !== null ? (
            <span
              className="when-ribbon__confirm"
              data-testid="when-ribbon-confirm"
              role="alertdialog"
              aria-label={moveQuestionSaid(variant.kind, pending, day.range, timeZone)}
            >
              {moveQuestion(variant.kind, pending, day.range, timeZone)}
              {pending.assumptions.length > 0 ? (
                <span className="when-ribbon__confirm-note" data-testid="when-ribbon-assumptions">{pending.assumptions.join(" · ")}</span>
              ) : null}
              {pending.warning !== null ? (
                <span className="when-ribbon__confirm-warning">{pending.warning}</span>
              ) : null}
              <button
                type="button"
                className="when-ribbon__button when-ribbon__button--primary"
                disabled={work !== null || held}
                onClick={(event) => {
                  if (pressOnLine(event) !== null) commitSpan(pending.startsAt, pending.endsAt, pending.warning, pending.onceSent ?? pending.assumptions);
                }}
              >
                {confirmCopy.yes}
              </button>
              <button
                type="button"
                className="when-ribbon__button"
                onClick={(event) => {
                  if (pressOnLine(event) !== null) setQuestion(null);
                }}
              >
                {confirmCopy.no}
              </button>
            </span>
          ) : null}
          {confirming !== null && pending === null ? (
            <span
              className="when-ribbon__confirm"
              data-testid="when-ribbon-confirm-time"
              role="alertdialog"
              aria-label={RIBBON_COPY.confirmQuestion(rangeLabel(self.startMs, self.endMs, timeZone), self.title)}
            >
              {RIBBON_COPY.confirmQuestion(rangeLabel(self.startMs, self.endMs, timeZone), self.title)}
              <button type="button" className="when-ribbon__button when-ribbon__button--primary" disabled={confirmWaits} onClick={(event) => { if (pressOnLine(event) !== null) confirmHold(); }}>
                {RIBBON_COPY.confirmYes}
              </button>
              <button type="button" className="when-ribbon__button" onClick={(event) => { if (pressOnLine(event) !== null) setConfirming(null); }}>
                {RIBBON_COPY.confirmNo}
              </button>
            </span>
          ) : null}
          {doorsQuestion !== null && pending === null ? (
            <span
              ref={doorsLineRef}
              className="when-ribbon__confirm"
              data-testid="when-ribbon-doors"
              role="alertdialog"
              aria-label={RIBBON_COPY.doorsFirst}
            >
              {RIBBON_COPY.doorsFirst}
              <button
                type="button"
                className="when-ribbon__button when-ribbon__button--primary"
                disabled={work !== null || held}
                onClick={(event) => {
                  const keys = pressOnLine(event);
                  if (keys !== null) setDoorsShown(doorsQuestion, keys);
                }}
              >
                {RIBBON_COPY.doorsSetAt(formatWallTime(doorsQuestion.doorsMs, timeZone))}
              </button>
              <button
                type="button"
                className="when-ribbon__button"
                onClick={(event) => {
                  const keys = pressOnLine(event);
                  if (keys !== null) leaveDoors(keys);
                }}
              >
                {RIBBON_COPY.doorsLeave}
              </button>
            </span>
          ) : null}
          {notice !== null && pending === null ? (
            <span
              key="notice"
              className={`when-ribbon__notice when-ribbon__notice--${notice.kind === "moved" && notice.warned ? "warning" : notice.kind}`}
              role={notice.kind === "error" ? "alert" : "status"}
            >
              {noticeText}
              {offeredUndo !== null ? (
                <button type="button" className="when-ribbon__button" disabled={work !== null || held} onClick={(event) => { const keys = pressOnLine(event); if (keys !== null) undoMove(offeredUndo, keys); }}>
                  {RIBBON_COPY.undo}
                </button>
              ) : null}
            </span>
          ) : null}
          {pending === null ? typedSay : null}
          {dayStale ? (
            <span className="when-ribbon__notice when-ribbon__notice--error when-ribbon__aside" data-testid="when-ribbon-stale" role="alert">
              {RIBBON_COPY.roomDayStale}
              <button type="button" className="when-ribbon__button" onClick={(event) => { if (pressOnLine(event) !== null) refetch(); }}>
                {RIBBON_COPY.tryAgain}
              </button>
            </span>
          ) : null}
        </div>
      ) : null}
      <div className="when-ribbon__row">
        <span className="when-ribbon__eyebrow">{RIBBON_COPY.heading}</span>
        <span className="when-ribbon__day">{formatWallDay(day.range.fromMs, timeZone)}</span>
        {variant.kind === "client" && !isDraft && self.kind === "hold" ? (
          <span className="when-ribbon__state" data-testid="when-ribbon-state">{RIBBON_COPY.clientWaitingNote}</span>
        ) : null}
        {pendingRequests > 0 || work === "confirming"
          ? <ActivityStatus>Saving event times…</ActivityStatus>
          : calendarRefreshing || work === "reading" || work === "checking" || readingLate || phasesBehind > 0 || moveCheck !== null
            ? <ActivityStatus>Refreshing event times…</ActivityStatus>
            : null}
        <span className="when-ribbon__note">{hintText}</span>
        {entry}
      </div>
      <div className="when-ribbon__strip" ref={stripRef} data-testid="when-ribbon-strip">
        {ticks.map((tick) => (
          <span key={tick.ms} className="when-ribbon__tick" style={{ left: `${String(msToX(tick.ms, day.range, pxPerHour))}px` }}>
            {tick.label}
          </span>
        ))}
        {showNow ? (
          <span className="when-ribbon__now" style={{ left: `${String(msToX(nowMs, day.range, pxPerHour))}px` }} aria-hidden="true" />
        ) : null}
        {day.buffers.filter((buffer) => onStrip(buffer.startMs, buffer.endMs)).map((buffer) => (
          <span
            key={`${buffer.ghostId}:${buffer.side}`}
            className="when-ribbon__buffer"
            data-testid="when-ribbon-buffer"
            title={RIBBON_COPY.bufferWarning(buffer.minutes, buffer.ruleName)}
            style={{
              left: `${String(msToX(Math.max(buffer.startMs, day.range.fromMs), day.range, pxPerHour))}px`,
              width: `${String(widthPx(Math.max(buffer.startMs, day.range.fromMs), Math.min(buffer.endMs, day.range.toMs), pxPerHour))}px`,
            }}
          />
        ))}
        {day.ghosts.filter((ghost) => onStrip(ghost.occStartMs, ghost.occEndMs)).map((ghost) => (
          <span
            key={ghost.id}
            className={`when-ribbon__ghost when-ribbon__ghost--${ghost.kind}`}
            data-testid="when-ribbon-ghost"
            title={`${ghost.title} · ${rangeLabel(ghost.startMs, ghost.endMs, timeZone)}`}
            style={{
              left: `${String(msToX(Math.max(ghost.occStartMs, day.range.fromMs), day.range, pxPerHour))}px`,
              width: `${String(widthPx(Math.max(ghost.occStartMs, day.range.fromMs), Math.min(ghost.occEndMs, day.range.toMs), pxPerHour))}px`,
            }}
          >
            {ghost.title}
          </span>
        ))}
        {shadowDrag !== null ? (
          <span
            className="when-ribbon__shadow"
            data-testid="when-ribbon-shadow"
            style={{
              left: `${String(msToX(shadowDrag.proposedStartMs, day.range, pxPerHour))}px`,
              width: `${String(widthPx(shadowDrag.proposedStartMs, shadowDrag.proposedEndMs, pxPerHour))}px`,
            }}
            aria-hidden="true"
          />
        ) : null}
        <div
          ref={ingotRef}
          className={`when-ribbon__ingot${writable ? "" : " is-readonly"}${active !== null ? " is-active" : ""}${isDraft ? " is-draft" : ""}`}
          data-testid="when-ribbon-ingot"
          role={writable ? "button" : undefined}
          tabIndex={writable ? 0 : undefined}
          aria-label={`${self.title}, ${rangeLabel(shownStartMs, shownEndMs, timeZone)}. ${writable ? RIBBON_COPY.keyboardHint : readOnlyText}`}
          style={{
            left: `${String(msToX(shownStartMs, day.range, pxPerHour))}px`,
            width: `${String(widthPx(shownStartMs, shownEndMs, pxPerHour))}px`,
          }}
          onPointerDown={beginPointerDrag("move")}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerCancel}
          onLostPointerCapture={onPointerCancel}
          onKeyDown={onIngotKeyDown}
        >
          {writable ? (
            <span
              className="when-ribbon__handle when-ribbon__handle--start"
              data-testid="when-ribbon-handle-start"
              onPointerDown={beginPointerDrag("resize-start")}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerCancel}
              onLostPointerCapture={onPointerCancel}
              aria-hidden="true"
            />
          ) : null}
          <span className="when-ribbon__ingot-title">{self.title}</span>
          <span className="when-ribbon__ingot-time">
            {rangeLabel(drag?.proposedStartMs ?? shownStartMs, drag?.proposedEndMs ?? shownEndMs, timeZone)}
          </span>
          {writable ? (
            <span
              className="when-ribbon__handle when-ribbon__handle--end"
              data-testid="when-ribbon-handle-end"
              onPointerDown={beginPointerDrag("resize-end")}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerCancel}
              onLostPointerCapture={onPointerCancel}
              aria-hidden="true"
            />
          ) : null}
          {showGrips ? INNER_HANDLES.map((handle) => {
            const ms = handleValue(handles, handle);
            const label = handleLabel(handle);
            return (
              <span
                key={handle}
                role="slider"
                tabIndex={0}
                className={`when-ribbon__grip when-ribbon__grip--${handle}`}
                data-testid={`when-ribbon-grip-${handle}`}
                aria-label={label}
                aria-valuemin={self.startMs}
                aria-valuemax={self.endMs}
                aria-valuenow={ms}
                aria-valuetext={`${label} ${formatWallTime(ms, timeZone)}`}
                title={`${label} · ${formatWallTime(ms, timeZone)}`}
                style={{ left: `${String(widthPx(shownStartMs, ms, pxPerHour))}px` }}
                onPointerDown={beginHandleDrag(handle)}
                onPointerMove={onHandlePointerMove}
                onPointerUp={onHandlePointerUp}
                onPointerCancel={onHandlePointerCancel}
                onLostPointerCapture={onHandlePointerCancel}
                onKeyDown={onHandleKeyDown(handle)}
              />
            );
          }) : null}
        </div>
      </div>
      {/* The foot is one row, at rest and while a question stands. What gives
          way does so in turn (when-ribbon.css): the disclosure first, then the
          price down to its amount, then the work in hand down to its mark and
          first letter, and the legend's end last, so the marker times stay
          whole; the buttons stay whole. Shortened words are in full on hover
          and to a screen reader. */}
      <div className="when-ribbon__foot">
        <span className="when-ribbon__disclosure" title={RIBBON_COPY.disclosure}>{RIBBON_COPY.disclosure}</span>
        {legendText !== null ? (
          <span className="when-ribbon__legend" data-testid="when-ribbon-legend" title={`${legendText}. ${RIBBON_COPY.handleHint}`}>
            {legendText}
          </span>
        ) : null}
        {work === "saving" ? <ActivityStatus>Saving phases…</ActivityStatus> : null}
        {price.kind === "working" ? (
          <ActivityStatus>Working out the price…</ActivityStatus>
        ) : price.kind === "ready" || price.kind === "note" ? (
          <span className={`when-ribbon__price${price.kind === "note" ? " when-ribbon__price--note" : ""}`} data-testid="when-ribbon-price" title={price.text}>
            {price.text}
          </span>
        ) : null}
        {canConfirmHold ? (
          <button
            type="button"
            className="when-ribbon__button when-ribbon__button--primary"
            data-testid="when-ribbon-confirm-hold"
            disabled={confirmWaits}
            onClick={(event) => {
              // Pressed from the keys, the question it opens takes them, and is
              // given once, by its name as the keys go into it.
              if (pressedFromKeys(event)) {
                askForKeys({ on: "confirm" });
                setAnnouncement("");
              }
              setConfirming({ bookingId: self.id, spaceId: day.spaceId, startMs: self.startMs, endMs: self.endMs });
            }}
          >
            {RIBBON_COPY.confirmTime}
          </button>
        ) : null}
        {writable ? (
          <button
            type="button"
            className="when-ribbon__toggle"
            data-testid="when-ribbon-tick"
            aria-pressed={tickOn}
            title={RIBBON_COPY.tickHint}
            onClick={toggleTick}
          >
            {tickOn ? RIBBON_COPY.tickOn : RIBBON_COPY.tickOff}
          </button>
        ) : null}
      </div>
      <span className="when-ribbon__sr" aria-live="polite">{announcement}</span>
    </aside>
  );
}

export default WhenRibbon;
