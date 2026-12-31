import { Fragment, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ChangeEvent, KeyboardEvent as ReactKeyboardEvent, ReactElement } from "react";
import {
  BOOKING_LOST_REASONS,
  BookingLostReasonSchema,
  type Booking,
  type BookingChangedSinceSeen,
  type BookingClient,
  type BookingKind,
  type BookingLostReason,
  type BookingSeen,
  type BookingState,
  type CalendarBookingEntry,
  type CalendarRoom,
  type ClientToTell,
  CONFIRM_EXCEPTION_REASON_MAX,
  CONFIRM_TELLS_OTHERWISE,
  ConfirmExceptionReasonSchema,
  clientToTell,
} from "@omnitwin/types";
import { ApiError } from "../../../api/client.js";
import { readinessFromRefusal, refusedByVenueRule } from "../../../api/confirm-rule.js";
import {
  bookViewing,
  changedSinceSeen,
  convertEnquiry,
  createBooking,
  getBooking,
  transitionBooking,
  updateBookingAsSeen,
  viewingAlreadyBooked,
} from "../../../api/diary.js";
import { BOARD_COPY } from "../board-copy.js";
import { ActivityIndicator, ActivityStatus } from "../../../components/shared/Activity.js";
import { NotesOn } from "../../../components/dashboard/notes/NotesOn.js";
import { GuestNumbers } from "../../../components/shared/guest-numbers/GuestNumbers.js";
import { useGuestsShown } from "../../../components/shared/guest-numbers/use-guests-shown.js";
import { COMMERCIAL_ROLES, DIARY_WRITE_ROLES, PLANNER_ROLES, hasRole } from "../../../lib/role-capabilities.js";
import { correctedNowMs } from "../../../lib/clock-offset.js";
import { noLongerConfirmed } from "../../../lib/confirm-words.js";
import { leavesUnknown, settlesNothing } from "../../../lib/may-have-landed.js";
import { useBookingReadiness } from "../hooks/useBookingReadiness.js";
import { missingHere } from "../lib/join-words.js";
import { useDayRead } from "../hooks/useDayRead.js";
import { formatInlineDay, formatWallDay, formatWallTime, msToWallInput, wallInputToMs, wallInstant } from "../lib/board-time.js";
import { bookingStateLabel, bookingTimeLabel } from "../lib/board-overview.js";
import { NOBODY_TOLD, TELLS_OTHERWISE, TELLS_READING, confirmedTells } from "../lib/client-told.js";
import { extendedDecisionMs } from "../lib/extend-decision.js";
import {
  RULED_FIELDS, holdSays, isRuledField, noteToldOfHoldRule, ruledHold, toldOfHoldRule, type HoldRuleReading, type RuledField, type RuledHold,
} from "../lib/hold-rule.js";
import {
  confirmedOver, isEndingTransition, ladderAfterExit, roomStanding, type EndingTransition, type RoomStanding,
} from "../lib/lifecycle-ending.js";
import { ladderPlace as ladderPlaceIn, type LadderPlace } from "../lib/ladder-place.js";
import { BookedClient } from "./BookedClient.js";
import { ConfirmFacts } from "./ConfirmFacts.js";

/**
 * The planner link for a booking's event (every provisional and confirmed
 * booking has one since the bind, migration 0090): the event the planner
 * binds from, and the booking's own room, because the planner's bootstrap
 * opens its default room when no `space` is given. A room the board does not
 * know (a space row the calendar lacks) is simply left to the planner's
 * default.
 */
function planHref(eventId: string, spaceId: string, rooms: readonly CalendarRoom[]): string {
  const base = `/plan?eventId=${encodeURIComponent(eventId)}`;
  const slug = rooms.find((room) => room.id === spaceId)?.slug;
  return slug === undefined ? base : `${base}&space=${encodeURIComponent(slug)}`;
}
import {
  allowedTransitionTargets,
  changedHoldDetails,
  draftsNoLongerShown,
  draftsOnEnded,
  entryAsItStands,
  formToConvertPayload,
  formToCreatePayload,
  formToUpdatePayload,
  formToViewingPayload,
  hiddenFieldError,
  initialDrawerForm,
  initialPromotionForm,
  namedFromBoard,
  noteChosen,
  noteRefused,
  noteSaveWaits,
  noteTyped,
  promotionDraft,
  promotionPayload,
  promotionSeen,
  rebaseDrawerForm,
  rebasePromotionForm,
  seenForChange,
  seenForSave,
  standingSeen,
  unsavedFields,
  withConvertKind,
  type ConvertKind,
  type DrawerField,
  type DrawerForm,
  type DrawerMode,
  type EditFormField,
  type FieldErrors,
  type NoteChoice,
  type NoteVersions,
  type PromotionField,
  type PromotionForm,
} from "../lib/drawer-form.js";

// ---------------------------------------------------------------------------
// BookingDrawer (T-495/T-496) — create, edit, and convert in one non-modal
// side panel. Validation is the shared Zod schemas via drawer-form; hygiene
// is therefore enforced in the UI by exactly the rules the API applies.
// The owner is the signed-in coordinator — the §17 law wants a real name
// attached, not a free-text uuid field.
// ---------------------------------------------------------------------------

export interface BookingDrawerProps {
  readonly mode: DrawerMode;
  readonly rooms: readonly CalendarRoom[];
  readonly venueId: string;
  readonly role: string;
  readonly onClose: () => void;
  /** A change made: what to say, and for a change to a booking that was
   *  already there, the booking as the API gave it back. The board holds it
   *  until it has read the booking again, and drops an Undo of a move it
   *  outdates. `staysOpenOver`: the drawer stays open, over the booking as
   *  saved, because a next step is still being asked in it (an ending, the
   *  step to provisional) with what was typed there; absent, the drawer is
   *  done and closes. */
  readonly onSaved: (message: string, saved?: Booking, staysOpenOver?: CalendarBookingEntry) => void;
  /** The room an edited booking stands in, as the board has read it, so
   *  ending the booking can say who stands first after. Null when the board
   *  has not read that date (one opened from the decisions list in another
   *  week). */
  readonly standing?: RoomStanding | null;
  /** Where a new hold in this room and time would stand on its ladder, as
   *  the board has read it (roadmap N3). A new hold's option follows it
   *  until the booker sets one. */
  readonly ladderPlace?: (spaceId: string, startMs: number, endMs: number) => LadderPlace;
  /** The page's clock, for the facts' days and a decision date's standing. */
  readonly nowMs?: number;
  /** The board's own latest read of the booking open here, for the names of
   *  its owner and event once the drawer has had to take the booking as it
   *  stands. The drawer's copy is otherwise the one it opened with. */
  readonly boardCopy?: CalendarBookingEntry;
  /** The venue has a rule for confirming a booking (T-1116), as the board was
   *  told: what an open booking has on record of it is read and shown. */
  readonly confirmRuleSet?: boolean;
  /** The venue's rule for a new hold (T-1157), as the page has read it so far:
   *  what it fills in, a person sees and may change. Null: it has no part here. */
  readonly holdRule?: HoldRuleReading | null;
  /** Who this is, where they may set that rule: told once that there can be one. */
  readonly holdRuleSetter?: string | null;
  /** Called when a change was refused because someone else changed the
   *  booking since, with the booking as the drawer now holds it: the board
   *  reads again and works out the holds around it from this copy. */
  readonly onChangedElsewhere?: (asItStands: CalendarBookingEntry) => void;
  /** A refusal says the board here is behind: the option or the date was
   *  taken, or the enquiry closed, since it was read. The board reads both
   *  again. */
  readonly onBehind?: () => void;
  /** What became of a change once this drawer has gone, or that nobody could
   *  say: it has no other place left to be said. */
  readonly onSaidAfterClosing?: (message: string) => void;
}

/** Where a change was asked for, so what became of it is said there. */
type AskedAt = "form" | "step" | "promotion" | "ending" | "exception";

/** A change the Diary has not said the outcome of: no answer came, or one
 *  that settles nothing. Its form is held as it was sent until the Diary,
 *  asked again for the same change, says what became of it. */
interface Unheard {
  readonly at: AskedAt;
  /** What the change was to, as it is said once the drawer has gone. */
  readonly title: string;
  readonly message: string;
  /** How often it has been asked: the same words are said afresh each time. */
  readonly times: number;
  readonly ask: () => void;
}

/** Refusals over something that changed since the board was read. */
const BOARD_IS_BEHIND: readonly string[] = ["OPTION_TAKEN", "ENQUIRY_CLOSED", "INK_SLOT_TAKEN", "DATE_CONFIRMED", "BOOKING_NOT_ACTIVE"];

/** A change refused because someone else changed the booking since it was
 *  shown here: the fields the person changed that were changed elsewhere too
 *  (shown with their saved value beside the draft), and the note, whose two
 *  versions the person chooses between. */
interface ChangedElsewhere {
  readonly fields: readonly DrawerField[];
  readonly note: NoteVersions | null;
}

const NOTE_CHOICES: readonly NoteChoice[] = ["theirs", "mine", "both"];
const NOTE_CHOICE_WORDS: Readonly<Record<NoteChoice, string>> = {
  theirs: BOARD_COPY.seen.keepTheirs,
  mine: BOARD_COPY.seen.keepMine,
  both: BOARD_COPY.seen.keepBoth,
};

/** When a refused change's booking was last changed, as the sentence says it. */
function changedWhen(updatedAt: string, nowMs: number): string {
  const ms = Date.parse(updatedAt);
  const time = formatWallTime(ms);
  return msToWallInput(ms).slice(0, 10) === msToWallInput(nowMs).slice(0, 10)
    ? BOARD_COPY.seen.atTime(time)
    : BOARD_COPY.seen.onDay(formatInlineDay(ms, nowMs), time);
}

/** Something the person wrote that was never sent, said until the drawer
 *  closes: a detail the booking, as it now stands, no longer has, anything
 *  written for a booking that has ended since, or the reason given for a step
 *  that no longer applies: chosen from a loss's list, or typed. */
type NotSavedLine =
  | { readonly field: EditFormField; readonly written: string | boolean }
  | { readonly field: "lostReason" | "reason"; readonly written: string };

/** A "Not saved" line, in the drawer's own label for what was written. */
function notSavedWords(line: NotSavedLine, rooms: readonly CalendarRoom[], nowMs: number): string {
  if (line.field === "reason") return BOARD_COPY.seen.notSavedDetail(BOARD_COPY.seen.reason, line.written);
  if (line.field === "lostReason") return BOARD_COPY.seen.notSavedDetail(BOARD_COPY.seen.lostReason, line.written);
  const written = line.field === "spaceId"
    ? rooms.find((room) => room.id === line.written)?.name ?? BOARD_COPY.drawer.roomUnknown
    : writtenWords(line.field, line.written, nowMs);
  return BOARD_COPY.seen.notSavedDetail(fieldLabel(line.field), written);
}

/** A field of the edit form, as its label names it. */
function fieldLabel(field: EditFormField): string {
  return field === "spaceId" ? BOARD_COPY.drawer.fields.room : BOARD_COPY.drawer.fields[field];
}

/** What the person wrote in a field, as a "Not saved" line says it. */
function writtenWords(field: DrawerField, value: string | boolean, nowMs: number): string {
  const words = BOARD_COPY.seen;
  if (typeof value === "boolean") return value ? words.ticked : words.notTicked;
  if (value.trim() === "") return words.blank;
  if (field === "decisionAt" || field === "nextActionDueAt" || field === "startsAt" || field === "endsAt") {
    // As written: a time the clocks skip is said as it was typed, never as
    // the later one it would be read as.
    const ms = wallInputToMs(value);
    return ms === null ? value.trim() : `${formatInlineDay(ms, nowMs)} ${value.slice(11, 16)}`;
  }
  return value.trim();
}

/** A saved value as the line under its field says it. */
function savedValueWords(
  field: DrawerField,
  booking: CalendarBookingEntry,
  rooms: readonly CalendarRoom[],
  nowMs: number,
): string {
  const words = BOARD_COPY.seen;
  const text = (value: string | null): string => (value === null || value.trim() === "" ? words.blank : value);
  const instant = (value: string | null): string => {
    if (value === null) return words.blank;
    const ms = Date.parse(value);
    return `${formatInlineDay(ms, nowMs)} ${formatWallTime(ms)}`;
  };
  switch (field) {
    case "spaceId": return rooms.find((room) => room.id === booking.spaceId)?.name ?? BOARD_COPY.drawer.roomUnknown;
    case "title": return text(booking.title);
    case "eventType": return text(booking.eventType);
    case "nextAction": return text(booking.nextAction);
    case "notes": return text(booking.notes ?? null);
    case "startsAt": return instant(booking.startsAt);
    case "endsAt": return instant(booking.endsAt);
    case "decisionAt": return instant(booking.decisionAt);
    case "nextActionDueAt": return instant(booking.nextActionDueAt);
    case "rank": return booking.rank === null ? words.blank : BOARD_COPY.decisions.option(booking.rank, booking.jointFlag);
    case "jointFlag": return booking.jointFlag ? words.ticked : words.notTicked;
    case "ownerUserId": return detailOrNull(booking.ownerName) ?? BOARD_COPY.drawer.ownerUnassigned;
  }
}

/** When a booking stands, for its facts: "Sat 19 Sept · 14:00–23:30", or
 *  both ends' days when it runs past midnight. */
function bookingWhen(booking: Pick<CalendarBookingEntry, "startsAt" | "endsAt">, nowMs: number): string {
  const startMs = Date.parse(booking.startsAt);
  const sameDay = msToWallInput(startMs).slice(0, 10) === msToWallInput(Date.parse(booking.endsAt)).slice(0, 10);
  return sameDay ? `${formatInlineDay(startMs, nowMs)} · ${bookingTimeLabel(booking)}` : bookingTimeLabel(booking);
}

interface Slot { readonly spaceId: string; readonly startMs: number; readonly endMs: number }

/** The room and time a form places a booking in; null while no room is
 *  chosen or its times do not yet make a span. */
function formSlot(form: DrawerForm): Slot | null {
  if (form.spaceId === "") return null;
  const startMs = wallInstant(form.startsAt);
  const endMs = wallInstant(form.endsAt);
  if (startMs === null || endMs === null || endMs <= startMs) return null;
  return { spaceId: form.spaceId, startMs, endMs };
}

function bookingSlot(booking: Pick<CalendarBookingEntry, "spaceId" | "startsAt" | "endsAt">): Slot {
  return { spaceId: booking.spaceId, startMs: Date.parse(booking.startsAt), endMs: Date.parse(booking.endsAt) };
}

/** What already holds the room and time, in one line. */
function ladderNote(place: Extract<LadderPlace, { readonly kind: "read" }>, room: string): string {
  const sentences: string[] = [];
  if (place.confirmed.length > 0) sentences.push(BOARD_COPY.drawer.ladder.confirmed(place.confirmed.map((booking) => booking.title)));
  if (place.holds.length > 0) {
    sentences.push(BOARD_COPY.drawer.ladder.held(place.holds.map((hold) => ({
      title: hold.title, place: BOARD_COPY.decisions.option(hold.rank, hold.jointFlag),
    }))));
  }
  return sentences.length === 0 ? BOARD_COPY.drawer.ladder.open(room) : sentences.join(" ");
}

/** What ending this booking does, in one plain paragraph: where and when,
 *  what ends, who stands first after, and that the client hears nothing. */
function endingConsequence(
  booking: CalendarBookingEntry,
  rooms: readonly CalendarRoom[],
  standing: RoomStanding | null,
): string {
  const room = rooms.find((candidate) => candidate.id === booking.spaceId)?.name ?? BOARD_COPY.drawer.fields.room;
  const startMs = Date.parse(booking.startsAt);
  const when = `${formatWallDay(startMs)} ${formatWallTime(startMs)}–${formatWallTime(Date.parse(booking.endsAt))}`;
  const sentences = [BOARD_COPY.ending.ends(room, when, BOARD_COPY.ending.what[booking.kind])];
  const after = ladderAfterExit(booking, standing);
  if (after.promoted.length > 0) {
    sentences.push(BOARD_COPY.ending.promoted(after.promoted.map((hold) => hold.title)));
    // First in line for a date already sold is said with what stands on it.
    const over = standing === null ? [] : confirmedOver(after.promoted, standing);
    if (over.length > 0) sentences.push(BOARD_COPY.drawer.ladder.confirmed(over));
  }
  if (after.unnamed) sentences.push(BOARD_COPY.ending.ladderUnread);
  if (after.free.length > 0) sentences.push(BOARD_COPY.ending.free(placed(after.free)));
  if (booking.kind !== "internal_block") sentences.push(BOARD_COPY.ending.nothingSent);
  return sentences.join(" ");
}

/** Holds by name with the option each has, as a sentence says it. */
function placed(holds: readonly CalendarBookingEntry[]): readonly { readonly title: string; readonly place: string }[] {
  return holds.map((hold) => {
    const place = BOARD_COPY.decisions.option(hold.rank, hold.jointFlag);
    return { title: hold.title, place: place.charAt(0).toLowerCase() + place.slice(1) };
  });
}

const KIND_OPTIONS: readonly BookingKind[] = ["hold", "ink", "internal_block", "prospect", "viewing"];

const CONVERT_KINDS: readonly ConvertKind[] = ["hold", "viewing"];

/** A lifecycle move's words on its button. A viewing's one exit is being
 *  called off, said as the viewing, never as "the booking". */
function transitionLabel(target: BookingState, booking: CalendarBookingEntry | null): string {
  if (target === "cancelled" && booking?.kind === "viewing") return BOARD_COPY.ending.cancelViewing;
  return BOARD_COPY.transitions[target];
}

/** Whom a confirmation pressed here was said to tell; "unread" while that was not known here, null for an API that does not say. */
type Tells = BookingClient | "unread" | null;

/** What a press asks for its client: what was said beside it, and nothing where that emails nobody and settles nothing. */
const asksToTell = (tells: Tells): ClientToTell | undefined => tells === null || tells === "unread" ? undefined : clientToTell(tells) ?? undefined;

const tellsOtherwise = (caught: unknown): boolean => caught instanceof ApiError && caught.code === CONFIRM_TELLS_OTHERWISE;

/** What a step did. A confirmation asked for again is answered with the booking as it stands by then. */
function stepTaken(answered: Booking, target: BookingState, was: CalendarBookingEntry, tells: Tells = null): string {
  const since = target === "ink" ? noLongerConfirmed(answered.state)?.why : undefined;
  if (since !== undefined) return since;
  const told = target !== "ink" || tells === null ? null : tells === "unread" ? NOBODY_TOLD : confirmedTells(tells, "Open it again");
  return `${BOARD_COPY.drawer.transitioned(answered.title, target === "ink" ? "Confirmed" : transitionLabel(target, was))}${told === null ? "" : ` ${told}`}`;
}

/** A detail is only worth a line when it carries a value: the calendar marks
 *  these optional AND nullable, and a blank string says no more than either. */
function detailOrNull(value: string | null | undefined): string | null {
  if (value === undefined || value === null) return null;
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
}

function drawerTitle(mode: DrawerMode, kind: BookingKind): string {
  if (mode.kind === "edit") return BOARD_COPY.drawer.editTitle;
  if (mode.kind === "convert") return kind === "viewing" ? BOARD_COPY.drawer.viewingTitle : BOARD_COPY.drawer.convertTitle;
  return BOARD_COPY.drawer.createTitle;
}

export function BookingDrawer(props: BookingDrawerProps): ReactElement {
  const {
    mode: opened, rooms, venueId, role, onClose, onSaved, standing = null, ladderPlace,
    boardCopy, confirmRuleSet = false, holdRule = null, holdRuleSetter = null, onChangedElsewhere, onBehind, onSaidAfterClosing,
  } = props;
  // The booking as it was last shown here: the copy the drawer opened with,
  // until a change refused because someone else changed it since shows it as
  // it stands (the owner's decision of 5 December 2026).
  const [asItStands, setAsItStands] = useState<CalendarBookingEntry | null>(null);
  const mode: DrawerMode = opened.kind === "edit" && asItStands !== null
    ? { kind: "edit", booking: namedFromBoard(asItStands, boardCopy) }
    : opened;
  // The event's guests as the board last read them. While it shows other dates
  // it has no copy of this booking, and the last one it had still stands.
  const [lastOnBoard, setLastOnBoard] = useState(boardCopy);
  if (boardCopy !== undefined && boardCopy !== lastOnBoard) setLastOnBoard(boardCopy);
  const onBoard = boardCopy ?? lastOnBoard;
  const [guests, giveGuests] = useGuestsShown(mode.kind === "edit" ? (onBoard ?? mode.booking).guestCount : null, onBoard);
  const nowMs = props.nowMs ?? correctedNowMs();
  // A live hold's decision date, when it has one: a fact of the summary.
  const decisionMs = mode.kind === "edit" && mode.booking.kind === "hold" && mode.booking.status === "active"
    && mode.booking.decisionAt !== null ? Date.parse(mode.booking.decisionAt) : null;
  const [typed, setForm] = useState<DrawerForm>(() => initialDrawerForm(mode));
  const [optionChosen, setOptionChosen] = useState(false);
  // The details of a new hold that the person has changed: the venue's rule
  // fills in the others, and lets these be.
  const [ownDetails, setOwnDetails] = useState<ReadonlySet<RuledField>>(new Set());
  const [untold, setUntold] = useState(() => holdRuleSetter !== null && !toldOfHoldRule(holdRuleSetter));
  // Who holds a room and time: as the board has read it, else from the days
  // around it read here. A date neither has read suggests nothing.
  const slot = mode.kind === "edit"
    ? (mode.booking.status === "active" ? bookingSlot(mode.booking) : null)
    : (typed.kind === "hold" ? formSlot(typed) : null);
  const boardUnread = ladderPlace !== undefined && slot !== null
    && ladderPlace(slot.spaceId, slot.startMs, slot.endMs).kind === "unread";
  const reading = useDayRead(venueId, boardUnread ? slot : null);
  const placeOf = (asked: Slot): LadderPlace | null => {
    if (ladderPlace === undefined) return null;
    const onBoard = ladderPlace(asked.spaceId, asked.startMs, asked.endMs);
    return onBoard.kind === "read" ? onBoard
      : ladderPlaceIn(reading.day?.entries ?? [], reading.day, asked.spaceId, asked.startMs, asked.endMs);
  };
  // A new booking whose outcome nobody knows stands as it was sent: were its
  // option to follow the board, a save that did go through would be named
  // there as somebody else's hold, ahead of the very booking it is.
  const [asSent, setAsSent] = useState<{ readonly form: DrawerForm; readonly place: LadderPlace | null; readonly ruled: RuledHold | null } | null>(null);
  const place = asSent !== null ? asSent.place : slot === null ? null : placeOf(slot);
  const ruled = asSent !== null ? asSent.ruled
    : mode.kind === "edit" || typed.kind !== "hold" ? null : ruledHold(holdRule, typed, ownDetails, nowMs);
  // A new hold takes the next place on its ladder, and keeps following the
  // ladder, as others join and leave it, until the booker sets an option.
  const form: DrawerForm = asSent !== null ? asSent.form
    : mode.kind === "edit" || typed.kind !== "hold" ? typed : {
      ...typed,
      ...(optionChosen || place === null ? {} : { rank: place.kind === "read" ? String(place.rank) : "" }),
      ...ruled?.filled,
    };
  const standingNow = standing ?? (mode.kind !== "edit" || reading.day === null || place?.kind !== "read"
    ? null : roomStanding(reading.day.entries, mode.booking, reading.day));
  // The form as last rendered, for a refusal that arrives after more typing.
  const formNowRef = useRef(form);
  useEffect(() => {
    formNowRef.current = form;
  }, [form]);
  // A change refused because someone else changed the booking since: what
  // was saved, shown beside the draft, and the person's choice of note.
  const [changedElsewhere, setChangedElsewhere] = useState<ChangedElsewhere | null>(null);
  const [noteChoice, setNoteChoice] = useState<NoteChoice | null>(null);
  const noteChoiceRef = useRef<HTMLDivElement | null>(null);
  // Save pressed with both notes shown and neither kept: said in the group.
  const [noteWaitSaid, setNoteWaitSaid] = useState(false);
  const noteWaitId = useId();
  // The question's details the person changed that were changed elsewhere too.
  const [promotionElsewhere, setPromotionElsewhere] = useState<readonly PromotionField[]>([]);
  // Both as last rendered, for a refusal that arrives later: what is already
  // beside the draft stays there while the draft still differs from it.
  const changedElsewhereNowRef = useRef(changedElsewhere);
  useEffect(() => {
    changedElsewhereNowRef.current = changedElsewhere;
  }, [changedElsewhere]);
  const noteChoiceNowRef = useRef(noteChoice);
  useEffect(() => {
    noteChoiceNowRef.current = noteChoice;
  }, [noteChoice]);
  const promotionElsewhereNowRef = useRef(promotionElsewhere);
  useEffect(() => {
    promotionElsewhereNowRef.current = promotionElsewhere;
  }, [promotionElsewhere]);
  // What the person wrote that was never sent: said until the drawer closes.
  const [notSaved, setNotSaved] = useState<readonly NotSavedLine[]>([]);
  const ladderNoteId = useId();
  const detailsFromId = useId();
  const holdLineId = useId();
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  // "Another hold has this option" is of the option it was said of.
  useEffect(() => {
    setFieldErrors((previous) => {
      if (previous["rank"] !== BOARD_COPY.drawer.problems.optionTaken) return previous;
      const { rank: _said, ...rest } = previous;
      return rest;
    });
  }, [form.rank]);
  // What a detail still needed is no longer said once the rule has filled it in.
  const filledIn = Object.keys(ruled?.filled ?? {}).join(" ");
  useEffect(() => {
    if (filledIn === "") return;
    setFieldErrors((previous) => {
      const left = Object.entries(previous).filter(([field]) => !filledIn.split(" ").includes(field));
      return left.length === Object.keys(previous).length ? previous : Object.fromEntries(left);
    });
  }, [filledIn]);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [stepError, setStepError] = useState<string | null>(null);
  // A step refused because someone else changed the booking since: focus
  // goes to what is said, as the button pressed has gone, or the whole next
  // step has, the booking having ended elsewhere.
  const stepRefusalRef = useRef<HTMLDivElement | null>(null);
  const [stepRefusalFocus, setStepRefusalFocus] = useState(0);
  useEffect(() => {
    if (stepRefusalFocus === 0) return;
    stepRefusalRef.current?.focus();
  }, [stepRefusalFocus]);
  // A next step pressed while the form held changes nobody saved: the form it
  // was pressed over, and which press it was. Its line shows only while the
  // form is still that one, so any change to the form withdraws it, and it is
  // said afresh on each press.
  const [stepWait, setStepWait] = useState<{ readonly over: DrawerForm; readonly press: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [unheard, setUnheard] = useState<Unheard | null>(null);
  // What was sent stands as it was sent until its outcome is known.
  const held = busy || unheard !== null;
  const unheardNowRef = useRef<Unheard | null>(null);
  const askAgainRef = useRef<HTMLButtonElement | null>(null);
  // With the words, not a moment after them: somebody may press or type at once.
  useLayoutEffect(() => { if (unheard !== null) askAgainRef.current?.focus(); }, [unheard]);
  // The drawer can go while a change is on its way or its outcome unknown:
  // another booking is opened over it, or the page is left.
  const goneRef = useRef(false);
  const saidAfterRef = useRef(onSaidAfterClosing);
  useEffect(() => { saidAfterRef.current = onSaidAfterClosing; }, [onSaidAfterClosing]);
  useEffect(() => {
    goneRef.current = false;
    return () => {
      goneRef.current = true;
      const left = unheardNowRef.current;
      if (left !== null) saidAfterRef.current?.(BOARD_COPY.drawer.unheard.left(left.title));
    };
  }, []);
  // While a save or a step is on its way the form is held, and a browser
  // takes focus from a field that is held. What had focus when the wait
  // began gets it back when the wait ends with the drawer still open, unless
  // focus has since been put somewhere else (a refusal's own line, the board).
  const drawerRef = useRef<HTMLElement | null>(null);
  const focusBeforeWaitRef = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (busy) {
      const active = document.activeElement;
      focusBeforeWaitRef.current = active instanceof HTMLElement && drawerRef.current?.contains(active) === true ? active : null;
      return;
    }
    const before = focusBeforeWaitRef.current;
    focusBeforeWaitRef.current = null;
    if (before === null) return;
    const active = document.activeElement;
    if (active !== null && active !== document.body && active !== before) return;
    // "Ask again" goes once it has its answer: the drawer itself takes focus.
    if (before.isConnected) before.focus();
    else drawerRef.current?.focus();
  }, [busy]);
  // a11y-9: each refused save moves focus to the first field in error, as
  // the team and proposal forms do; the count asks for it after the render
  // that marks the fields.
  const formRef = useRef<HTMLFormElement | null>(null);
  const [errorFocus, setErrorFocus] = useState(0);
  useEffect(() => {
    if (errorFocus === 0) return;
    formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [errorFocus]);
  const titleRef = useRef<HTMLInputElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);
  // Ending a booking's claim on its date is confirmed first (roadmap N3);
  // its failure is said beside it, not above the form's Save.
  const [ending, setEnding] = useState<EndingTransition | null>(null);
  const [endingNote, setEndingNote] = useState("");
  // Why a booking marked lost was lost (migration 0100): optional, so a loss
  // with no reason chosen is still marked lost.
  const [lostReason, setLostReason] = useState<BookingLostReason | null>(null);
  const [endingError, setEndingError] = useState<string | null>(null);
  const endingQuestionId = useId();
  const endingQuestionRef = useRef<HTMLParagraphElement | null>(null);
  const endingNoteRef = useRef<HTMLTextAreaElement | null>(null);
  const lostReasonRef = useRef<HTMLSelectElement | null>(null);
  const transitionsRef = useRef<HTMLDivElement | null>(null);
  /** The change whose button opened the confirmation "Keep it" closed. */
  const endingReturnRef = useRef<EndingTransition | null>(null);
  // Making an interest-only booking provisional asks for the hold's details
  // first (roadmap N3); a live hold carries them, and the API now refuses one
  // without.
  const [promotion, setPromotion] = useState<PromotionForm | null>(null);
  // What the question was filled with, and the booking it was filled from:
  // what the person changed is what differs from it.
  const [promotionFilled, setPromotionFilled] = useState<{ readonly form: PromotionForm; readonly from: CalendarBookingEntry } | null>(null);
  const promotionNowRef = useRef(promotion);
  useEffect(() => {
    promotionNowRef.current = promotion;
  }, [promotion]);
  const [promotionErrors, setPromotionErrors] = useState<FieldErrors>({});
  const promotionQuestionId = useId();
  const promotionFirstRef = useRef<HTMLInputElement | null>(null);
  const promotionReturnRef = useRef(false);
  useEffect(() => {
    if (promotion !== null) return;
    if (promotionReturnRef.current) {
      promotionReturnRef.current = false;
      transitionsRef.current?.querySelector<HTMLButtonElement>('[data-transition="hold"]')?.focus();
    }
  }, [promotion]);
  const promotionOpen = promotion !== null;
  useEffect(() => {
    if (promotionOpen) promotionFirstRef.current?.focus();
  }, [promotionOpen]);
  // As the form's: a refused step puts focus on the first field in error.
  const [promotionErrorFocus, setPromotionErrorFocus] = useState(0);
  useEffect(() => {
    if (promotionErrorFocus === 0) return;
    drawerRef.current?.querySelector<HTMLElement>('.diary-consequence [aria-invalid="true"]')?.focus();
  }, [promotionErrorFocus]);
  // Asked before its date had been read, the step takes the option once it
  // has been, while the person has written none.
  const placeNow = place?.kind === "read" ? place.rank : null;
  const promotionUnplaced = promotion?.rank === "" && promotionFilled?.form.rank === "";
  useEffect(() => {
    if (!promotionUnplaced || placeNow === null) return;
    const rank = String(placeNow);
    setPromotion((previous) => (previous === null ? previous : { ...previous, rank }));
    setPromotionFilled((previous) => (previous === null ? previous : { ...previous, form: { ...previous.form, rank } }));
  }, [promotionUnplaced, placeNow]);
  function keepBooking(): void {
    endingReturnRef.current = ending;
    setEnding(null);
    setEndingError(null);
  }
  useEffect(() => {
    if (ending === null) {
      // Back on the button that asked, which the confirmation had replaced.
      const target = endingReturnRef.current;
      endingReturnRef.current = null;
      if (target !== null) transitionsRef.current?.querySelector<HTMLButtonElement>(`[data-transition="${target}"]`)?.focus();
      return;
    }
    // A precise pointer goes straight to the reason (a loss's own, from its
    // list, first); on touch the keyboard would cover the question, so focus
    // lands on the question instead.
    const finePointer = typeof window.matchMedia === "function" && window.matchMedia("(pointer: fine)").matches;
    const reasonField = ending === "lost" ? lostReasonRef.current : endingNoteRef.current;
    (finePointer ? reasonField : endingQuestionRef.current)?.focus();
  }, [ending]);

  // What the booking has on record of what its venue asks for before it is
  // confirmed (T-1116), what a confirmed one was confirmed on, and, for
  // whoever may confirm it, whom that tells.
  const recordedOf = mode.kind !== "edit" ? null
    : mode.booking.kind === "ink"
      || ((confirmRuleSet || hasRole(DIARY_WRITE_ROLES, role)) && mode.booking.status === "active" && (mode.booking.kind === "hold" || mode.booking.kind === "prospect"))
      ? mode.booking : null;
  const recorded = useBookingReadiness(recordedOf?.id ?? null, recordedOf?.eventId ?? null, recordedOf === null ? ""
    : [recordedOf.kind, recordedOf.status, recordedOf.spaceId, recordedOf.startsAt, recordedOf.endsAt].join("|"), recordedOf?.kind === "ink");
  const confirmStandingId = useId();
  const clientLineId = useId();
  // The rule asks for something this booking has not: known, never guessed.
  const lacking = recorded.readiness === null || recorded.readiness.ready || recorded.readiness.rule === null || recordedOf?.kind === "ink"
    ? null : { rule: recorded.readiness.rule, missing: missingHere(recorded.readiness.rule, recorded.readiness) };
  // Confirm pressed on such a booking at a venue that allows no exception:
  // which press it was. The line is worked out from what is on record now, so
  // it goes once that is there.
  const [refusedPress, setRefusedPress] = useState(0);
  // Where the venue allows one with a reason, the reason is asked for here.
  const [exceptionAsked, setExceptionAsked] = useState(false);
  const [exceptionReason, setExceptionReason] = useState("");
  const [exceptionError, setExceptionError] = useState<string | null>(null);
  const [exceptionErrorFocus, setExceptionErrorFocus] = useState(0);
  const exceptionQuestionId = useId();
  const exceptionHintId = useId();
  const exceptionQuestionRef = useRef<HTMLParagraphElement | null>(null);
  const exceptionReasonRef = useRef<HTMLTextAreaElement | null>(null);
  const exceptionReturnRef = useRef(false);
  useEffect(() => {
    if (!exceptionAsked) {
      if (exceptionReturnRef.current) {
        exceptionReturnRef.current = false;
        transitionsRef.current?.querySelector<HTMLButtonElement>('[data-transition="ink"]')?.focus();
      }
      return;
    }
    // As an ending's own question: a precise pointer goes to the reason, a
    // finger to the question, which the keyboard would otherwise cover.
    const finePointer = typeof window.matchMedia === "function" && window.matchMedia("(pointer: fine)").matches;
    (finePointer ? exceptionReasonRef.current : exceptionQuestionRef.current)?.focus();
  }, [exceptionAsked]);
  useEffect(() => {
    if (exceptionErrorFocus > 0) exceptionReasonRef.current?.focus();
  }, [exceptionErrorFocus]);

  // The same gate the API applies to diary writes (DIARY_WRITE_ROLES): the
  // hallkeeper reads the diary but never edits it, so a read-only role is
  // never offered a control whose every path ends in a 403.
  const canWriteDiary = hasRole(DIARY_WRITE_ROLES, role);
  // A booking that has left the Diary is a record: the API takes no change to
  // it, so none is offered (BOOKING_NOT_ACTIVE).
  const ended = mode.kind === "edit" && mode.booking.status !== "active";
  const canEdit = canWriteDiary && !ended;
  // What is said of the Confirm button elsewhere: how the booking stands by the venue's rule, and whom confirming it tells.
  const confirmSaid = [
    ...(recorded.readiness !== null && recorded.readiness.rule !== null ? [confirmStandingId] : []),
    ...(recordedOf !== null && recordedOf.kind !== "ink" && (recorded.tellsUnread ? recorded.failed || recorded.readiness !== null || !confirmRuleSet : recorded.readiness?.client !== undefined) ? [clientLineId] : []),
  ].join(" ");
  // Opening the plan writes nothing: whoever the planner admits may follow
  // the link (the dashboard's own rule for the Plan tab).
  const canOpenPlan = hasRole(PLANNER_ROLES, role);
  // Where a live hold's decision can move to (roadmap N3's Extend): a week
  // on, never past the day before its event; null when there is no later day.
  const extendTo = canEdit && mode.kind === "edit" && decisionMs !== null && mode.booking.decisionAt !== null
    ? extendedDecisionMs(mode.booking.decisionAt, mode.booking.startsAt, nowMs) : null;

  // As the drawer opens only: a booking that ends elsewhere while it is open
  // leaves focus on what is said about it. A form from an enquiry has its title
  // already: under a finger it takes focus itself, for a field would raise a
  // phone's keyboard over the button it is there for (T-1157).
  const editsAtOpenRef = useRef(canEdit);
  const titledAtOpenRef = useRef(mode.kind === "convert");
  useEffect(() => {
    if (!canWriteDiary || !editsAtOpenRef.current) closeRef.current?.focus();
    else if (titledAtOpenRef.current && typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches) drawerRef.current?.focus();
    else titleRef.current?.focus();
  }, [canWriteDiary]);

  const transitions = useMemo(
    () => (mode.kind === "edit" ? allowedTransitionTargets(mode.booking.state, role) : []),
    [mode, role],
  );
  // The reason is asked for only while the booking can still be confirmed.
  const exceptionOpen = exceptionAsked && transitions.includes("ink");

  const isHold = form.kind === "hold";
  // A viewing (migration 0100) is a show-round: no hold's hygiene, no option
  // and no event, so no event type either.
  const isViewing = form.kind === "viewing";
  // COUPLED to drawer-form.ts ERROR_SLOTTED_HOLD: the hygiene fieldset is
  // exactly the set of hold-only inline error slots.
  const showHygiene = isHold;

  /** The enquiry's drawer books a hold or a viewing. The form keeps what was
   *  typed; a field the other choice hides no longer says it is wrong. */
  function chooseConvertKind(kind: ConvertKind): void {
    setForm((previous) => withConvertKind(previous, kind));
    setFieldErrors({});
    setSubmitError(null);
  }

  function makeOwn(detail: RuledField): void {
    setOwnDetails((previous) => (previous.has(detail) ? previous : new Set([...previous, detail])));
  }

  /** A date half typed has no value to hand on yet. It is the person's from
   *  its first key all the same, or a rule that came late would write over it. */
  function ownFromFirstKey(detail: RuledField): (event: ReactKeyboardEvent) => void {
    return (event) => {
      if (form[detail] !== "" || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key.length === 1 || event.key === "ArrowUp" || event.key === "ArrowDown") makeOwn(detail);
    };
  }

  function set<Key extends keyof DrawerForm>(key: Key, value: DrawerForm[Key]): void {
    setForm((previous) => ({ ...previous, [key]: value }));
    if (key === "rank") setOptionChosen(true);
    if (isRuledField(key)) makeOwn(key);
    // Writing in the note box with both versions in view is not a choice (the
    // owner's words: "let them choose"); while the box holds the person's own,
    // what they write is what Keep mine keeps (noteTyped).
    if (key === "notes" && typeof value === "string") {
      setChangedElsewhere((previous) => (previous === null || previous.note === null
        ? previous : { ...previous, note: noteTyped({ box: value, versions: previous.note, choice: noteChoice }, value).versions }));
    }
  }

  /** The note as the person chose it, from the two versions shown: either,
   *  or theirs with what they added. The versions stay shown until a save
   *  lands, so pressing one never loses the other. */
  function chooseNote(choice: NoteChoice): void {
    const note = changedElsewhere?.note;
    if (note === undefined || note === null) return;
    // Nothing written in the box is lost by a press (noteChosen).
    const chosen = noteChosen({ box: form.notes, versions: note, choice: noteChoice }, choice);
    setChangedElsewhere((previous) => (previous === null || previous.note === null
      ? previous : { ...previous, note: chosen.versions }));
    setForm((previous) => ({ ...previous, notes: chosen.box }));
    setNoteChoice(choice);
  }

  /**
   * A change refused because someone else changed the booking since it was
   * shown here: the drawer takes the booking as it stands, every field the
   * person left alone takes the saved value, and every field they changed
   * keeps their draft, with what was saved shown beside it where that was
   * changed too. Nothing of either is lost. The board reads again.
   *
   * One that has ended has no next step either: a question still open over it
   * (the form's own save was refused) closes, and what was written in it is
   * said with the rest.
   */
  function showAsItStands(
    now: Booking,
    carried: Partial<Record<PromotionField, string>> = {},
  ): { readonly current: CalendarBookingEntry; readonly shownBeside: boolean } | null {
    if (mode.kind !== "edit") return null;
    const was = mode.booking;
    const current = entryAsItStands(was, now);
    const draft: DrawerForm = { ...formNowRef.current, ...carried };
    // What is already beside the draft (the two notes, a value saved
    // elsewhere, in the form or the question) stays there while the draft
    // still differs from the booking as it stands: a refusal that brings
    // nothing new for it never withdraws the choice still to be made.
    const before = changedElsewhereNowRef.current;
    const beside: DrawerField[] = [...(before?.fields ?? []), ...promotionElsewhereNowRef.current];
    const rebased = rebaseDrawerForm(draft, was, current, beside);
    // The note by its own rule (noteRefused): the two versions, once shown,
    // stay until the person's own and the booking's agree, and the box never
    // holds someone else's words while nothing is pressed.
    const noteNow = noteRefused({ box: draft.notes, versions: before?.note ?? null, choice: noteChoiceNowRef.current },
      was.notes ?? "", current.notes ?? "");
    const note = noteNow.versions;
    const fields = rebased.contested.filter((field) => field !== "notes");
    // What the person wrote that the booking no longer has (confirmed
    // elsewhere), or can no longer take (ended elsewhere), is never sent: each
    // is said, the latest words kept.
    const hasEnded = current.status !== "active";
    const asked = hasEnded && promotion !== null && promotionFilled !== null ? promotionDraft(promotion, promotionFilled.form) : {};
    const own: DrawerForm = { ...draft, ...asked, notes: noteNow.versions?.mine ?? noteNow.box };
    sayNotSaved([
      ...(hasEnded ? draftsOnEnded(own, was, current) : draftsNoLongerShown(draft, was, current.kind))
        .map((field) => ({ field, written: own[field] })),
      ...(hasEnded ? [...endingGiven(), ...exceptionGiven()] : []),
    ]);
    setAsItStands(current);
    if (hasEnded) {
      // A record: the form shows it as it ended, with nothing left to choose.
      setForm(initialDrawerForm({ kind: "edit", booking: namedFromBoard(current, boardCopy) }));
      setChangedElsewhere(null);
      setNoteChoice(null);
      setNoteWaitSaid(false);
      setSubmitError(null);
      setEnding(null);
      setEndingError(null);
      setExceptionAsked(false);
      setExceptionError(null);
      setPromotion(null);
      setPromotionFilled(null);
      setPromotionErrors({});
      setPromotionElsewhere([]);
      onChangedElsewhere?.(current);
      return { current, shownBeside: false };
    }
    setForm({ ...rebased.form, notes: noteNow.box });
    setChangedElsewhere({ fields, note });
    setNoteWaitSaid(false);
    // With nothing beside the draft any more, an earlier refusal's "shown
    // beside yours" would be untrue; a save's own refusal says its own.
    if (note === null && fields.length === 0) setSubmitError(null);
    setNoteChoice(noteNow.choice);
    onChangedElsewhere?.(current);
    return { current, shownBeside: note !== null || fields.length > 0 };
  }

  /** What was written and never sent, the latest words for each field. */
  function sayNotSaved(lines: readonly NotSavedLine[]): void {
    if (lines.length === 0) return;
    setNotSaved((previous) => [...previous.filter((line) => !lines.some((next) => next.field === line.field)), ...lines]);
  }

  /** The reasons given in the open question about ending the booking: the one
   *  chosen for a loss, and the one typed. */
  function endingGiven(): readonly NotSavedLine[] {
    if (ending === null) return [];
    const typedReason = endingNote.trim();
    return [
      ...(ending === "lost" && lostReason !== null ? [{ field: "lostReason", written: BOARD_COPY.ending.lostReason.words[lostReason] } as const] : []),
      ...(typedReason === "" ? [] : [{ field: "reason", written: typedReason } as const]),
    ];
  }

  /** The reason written for confirming without all that the venue asks for. */
  function exceptionGiven(): readonly NotSavedLine[] {
    const written = exceptionReason.trim();
    return !exceptionOpen || written === "" ? [] : [{ field: "reason", written }];
  }

  /** The refusal a failure is, when it is one over a change made elsewhere.
   *  Null for any other failure, which the caller says as before. */
  async function refusedOverChange(
    caught: unknown,
    seen: BookingSeen,
    setting: Parameters<typeof changedSinceSeen>[3],
  ): Promise<BookingChangedSinceSeen | null> {
    if (mode.kind !== "edit") return null;
    try {
      // Ended since: the API says so before it judges what was seen, and
      // sends no booking with it.
      if (caught instanceof ApiError && caught.code === "BOOKING_NOT_ACTIVE") {
        return { fields: [], booking: await getBooking(mode.booking.id) };
      }
      return await changedSinceSeen(caught, mode.booking.id, seen, setting);
    } catch {
      return null;
    }
  }

  function onText(key: keyof DrawerForm) {
    return (event: ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
      set(key, event.target.value as DrawerForm[typeof key]);
    };
  }

  /** What a refusal says, `at` being where the change was asked for: the
   *  form's own room and time, or those of the booking a step was pressed on. */
  function failureMessage(caught: unknown, at: AskedAt): string {
    if (caught instanceof ApiError && caught.code === "INK_SLOT_TAKEN") return slotTakenWords(at);
    if (caught instanceof ApiError && caught.code === "BOOKING_NOT_ACTIVE") return BOARD_COPY.drawer.endedSince;
    return caught instanceof ApiError ? caught.message : BOARD_COPY.drawer.saveFailed;
  }

  /** Which confirmed bookings have the room then, by name where the board
   *  has read them. */
  function slotTakenWords(at: AskedAt): string {
    const asked = at === "form" ? formSlot(form) : mode.kind === "edit" ? bookingSlot(mode.booking) : null;
    const found = asked === null ? null : placeOf(asked);
    const own = mode.kind === "edit" ? mode.booking.id : null;
    const standing = found?.kind === "read" ? found.confirmed.filter((booking) => booking.id !== own) : [];
    return BOARD_COPY.drawer.slotTaken(standing.map((booking) => booking.title),
      asked === null ? null : rooms.find((room) => room.id === asked.spaceId)?.name ?? null);
  }

  /** The board here is behind what a refusal says stands. */
  function sayBehind(caught: unknown): void {
    if (caught instanceof ApiError && BOARD_IS_BEHIND.includes(caught.code)) onBehind?.();
  }

  function failure(caught: unknown): void {
    const said = failureMessage(caught, "form");
    setSubmitError(said);
    if (!(caught instanceof ApiError)) return;
    // Another hold took the option while this one was written: said at the
    // option too, where focus goes, and the ladder is read again.
    if (caught.code === "OPTION_TAKEN") {
      setFieldErrors({ rank: BOARD_COPY.drawer.problems.optionTaken });
      setErrorFocus((count) => count + 1);
      reading.readAgain();
    }
    sayBehind(caught);
  }

  /**
   * Sends one change and says what became of it. A refusal is said where the
   * change was asked for. When nobody can say whether it was written, the
   * form is held as sent and the same change can be asked for again: it keeps
   * the id it first went with, so the Diary answers with what it did, or does
   * it now, and never does it twice.
   */
  function send<Answer>(
    at: AskedAt,
    title: string,
    request: (commandId: string) => Promise<Answer>,
    landed: (answer: Answer) => void,
    refused: (caught: unknown) => void | Promise<void>,
  ): void {
    const commandId = crypto.randomUUID();
    if (mode.kind !== "edit") setAsSent({ form, place: place?.kind === "read" ? place : null, ruled });
    const ask = (again: boolean): void => {
      setBusy(true);
      request(commandId).then((answer) => {
        unheardNowRef.current = null;
        setUnheard(null);
        setAsSent(null);
        landed(answer);
      }, async (caught: unknown) => {
        if (leavesUnknown(caught, again)) {
          if (goneRef.current) {
            saidAfterRef.current?.(BOARD_COPY.drawer.unheard.left(title));
            return;
          }
          const words = mode.kind === "edit" ? BOARD_COPY.drawer.unheard.saved : BOARD_COPY.drawer.unheard.added(title);
          const next: Unheard = {
            at,
            title,
            // Signed out, or stopped by a limit: what to put right first.
            message: settlesNothing(caught) ? `${caught.message.replace(/\.$/u, "")}. ${words}` : words,
            times: (unheardNowRef.current?.times ?? 0) + 1,
            ask: () => { ask(true); },
          };
          unheardNowRef.current = next;
          setUnheard(next);
          return;
        }
        unheardNowRef.current = null;
        setUnheard(null);
        setAsSent(null);
        if (goneRef.current) {
          saidAfterRef.current?.(BOARD_COPY.drawer.unheard.refusedAfter(title, failureMessage(caught, at)));
          return;
        }
        await refused(caught);
      }).finally(() => {
        setBusy(false);
      });
    };
    ask(false);
  }

  /** A next step that failed says so under its own buttons, not below the
   *  form it now sits above (roadmap N3). */
  function stepFailure(caught: unknown): void {
    setStepError(failureMessage(caught, "step"));
    sayBehind(caught);
  }

  /** A step refused because someone else changed the booking since: said
   *  under the next step, or where it stood when the booking has none left,
   *  and focused there. */
  function sayStepRefusal(said: string): void {
    setStepError(said);
    setStepRefusalFocus((count) => count + 1);
  }

  function rejectWithVisibleErrors(errors: FieldErrors): void {
    setFieldErrors(errors);
    // An error keyed to a field with no inline slot (e.g. hidden hygiene
    // fields) must still be seen — a silent return is a dead submit button.
    setSubmitError(hiddenFieldError(errors, isHold));
    // ...and heard: each inline error is an alert, and focus goes to the
    // first field in error (a11y-9).
    setErrorFocus((count) => count + 1);
  }

  /** Two notes are shown and none is chosen: nothing is saved and no step is
   *  taken until the person presses one of the three, since a save or a step
   *  that lands closes the drawer and the note with it. Said in the group,
   *  where focus goes. Writing in the box is not a choice. */
  function waitsForNoteChoice(): boolean {
    if (changedElsewhere === null || !noteSaveWaits({ versions: changedElsewhere.note, choice: noteChoice })) return false;
    noteChoiceRef.current?.focus();
    setNoteWaitSaid(true);
    return true;
  }

  /** No step is taken while the form holds changes nobody saved. A step that
   *  lands closes the drawer, and the changes with it; a booking that has
   *  ended takes no change afterwards, and a confirmed one none of a hold's
   *  details. The step says which fields, and the person saves or discards
   *  them first. */
  function waitsForUnsavedChanges(): boolean {
    if (mode.kind !== "edit" || unsavedFields(form, mode.booking).length === 0) return false;
    setStepWait((previous) => ({ over: form, press: (previous?.press ?? 0) + 1 }));
    return true;
  }

  function submit(): void {
    if (!canEdit) return;
    if (waitsForNoteChoice()) return;
    setSubmitError(null);
    if (mode.kind === "create") {
      const result = formToCreatePayload(form, venueId);
      if (!result.ok) {
        rejectWithVisibleErrors(result.fieldErrors);
        return;
      }
      setFieldErrors({});
      send("form", result.payload.title, (commandId) => createBooking(result.payload, commandId), (booking) => {
        onSaved(BOARD_COPY.drawer.created(booking.title));
      }, failure);
      return;
    }
    if (mode.kind === "convert" && isViewing) {
      const result = formToViewingPayload(form, mode.enquiry.id);
      if (!result.ok) {
        rejectWithVisibleErrors(result.fieldErrors);
        return;
      }
      setFieldErrors({});
      send("form", form.title.trim(), () => bookViewing(result.payload), (booking) => {
        onSaved(BOARD_COPY.drawer.viewingBooked(booking.title));
      }, (caught) => {
        // The enquiry already has a viewing in that room at that start, and
        // this one differs: nothing was booked, what was typed stays.
        const already = viewingAlreadyBooked(caught);
        if (already === null) failure(caught);
        else setSubmitError(BOARD_COPY.drawer.viewingExists(already.stands === null ? null : bookingWhen(already.stands, nowMs)));
      });
      return;
    }
    if (mode.kind === "convert") {
      const result = formToConvertPayload(form, mode.enquiry.id);
      if (!result.ok) {
        rejectWithVisibleErrors(result.fieldErrors);
        return;
      }
      setFieldErrors({});
      send("form", form.title.trim(), (commandId) => convertEnquiry(result.payload, commandId), (booking) => {
        onSaved(BOARD_COPY.drawer.converted(booking.title));
      }, failure);
      return;
    }
    const result = formToUpdatePayload(form, mode.booking);
    if (!result.ok) {
      rejectWithVisibleErrors(result.fieldErrors);
      return;
    }
    if (!result.changed) {
      onClose();
      return;
    }
    setFieldErrors({});
    // Each field it changes says what the drawer showed of it, and a change
    // of a hold's details that it saw a hold.
    const seen = seenForSave(result.payload, mode.booking);
    // A next step asked in the drawer and not yet taken (an ending with its
    // reason, the step to provisional with its details) is not closed by the
    // save: the drawer stays open over the booking as saved, the question as
    // it was, so the step can be taken from it.
    const was = mode.booking;
    const stepAsked = ending !== null || promotion !== null || exceptionOpen;
    send("form", was.title, (commandId) => updateBookingAsSeen(was.id, { ...result.payload, seen }, undefined, commandId),
      (booking) => {
        const said = BOARD_COPY.drawer.saved(booking.title);
        if (!stepAsked) {
          onSaved(said, booking);
          return;
        }
        const current = entryAsItStands(was, booking);
        setAsItStands(current);
        setForm(initialDrawerForm({ kind: "edit", booking: namedFromBoard(current, boardCopy) }));
        setChangedElsewhere(null);
        setNoteChoice(null);
        setNoteWaitSaid(false);
        onSaved(said, booking, current);
      }, async (caught) => {
        const refusal = await refusedOverChange(caught, seen, result.payload);
        const shown = refusal === null ? null : showAsItStands(refusal.booking);
        if (refusal === null || shown === null) {
          failure(caught);
          return;
        }
        // "Shown beside yours" only where something is.
        const said = BOARD_COPY.seen.notSaved(changedWhen(refusal.booking.updatedAt, nowMs));
        setSubmitError(shown.shownBeside ? `${said} ${BOARD_COPY.seen.shownBeside}` : said);
      });
  }

  // Whom confirming it tells is still being read: a press waits for it, since nobody is emailed whom it was not said of.
  const tellsReading = recorded.reading && recorded.tellsUnread;
  useEffect(() => {
    if (tellsReading) return;
    setStepError((said) => said === TELLS_READING ? null : said);
    setExceptionError((said) => said === TELLS_READING ? null : said);
  }, [tellsReading]);

  /** Whom confirming it tells, as it is said beside the button now. */
  function clientTells(): Tells {
    return recorded.tellsUnread ? "unread" : recorded.readiness?.client ?? null;
  }

  function runTransition(toState: BookingState): void {
    if (mode.kind !== "edit") return;
    if (waitsForNoteChoice()) return;
    if (waitsForUnsavedChanges()) return;
    if (toState === "hold" && mode.booking.kind === "prospect") {
      setSubmitError(null);
      setStepError(null);
      setPromotionErrors({});
      const filled = initialPromotionForm(mode.booking, place?.kind === "read" ? place.rank : null);
      setPromotion(filled);
      setPromotionFilled({ form: filled, from: mode.booking });
      setPromotionElsewhere([]);
      return;
    }
    if (toState === "ink" && tellsReading) {
      setSubmitError(null);
      setStepError(TELLS_READING);
      return;
    }
    if (toState === "ink" && lacking !== null) {
      setSubmitError(null);
      setStepError(null);
      if (lacking.rule.allowsException) {
        setExceptionError(null);
        setExceptionAsked(true);
        return;
      }
      // Known not to be allowed: nothing is sent. It is read again, as what
      // is missing may have come since.
      setRefusedPress((count) => count + 1);
      recorded.readAgain();
      return;
    }
    if (isEndingTransition(toState)) {
      setSubmitError(null);
      setStepError(null);
      setEndingError(null);
      setEnding(toState);
      return;
    }
    setStepError(null);
    const moved = mode.booking;
    // Pressed on the standing, room and hours shown here.
    const seen = standingSeen(moved);
    const tells = clientTells();
    send("step", moved.title, (commandId) => transitionBooking(moved.id, toState, undefined, undefined, undefined, seen, commandId,
      undefined, toState === "ink" ? asksToTell(tells) : undefined),
      ({ booking }) => {
        onSaved(stepTaken(booking, toState, moved, tells), booking);
      }, async (caught) => {
        if (refusedByVenueRule(caught)) {
          ruleRefused(caught);
          return;
        }
        if (tellsOtherwise(caught)) {
          recorded.forgetClient();
          sayStepRefusal(TELLS_OTHERWISE);
          return;
        }
        const refusal = await refusedOverChange(caught, seen, {});
        if (refusal === null || showAsItStands(refusal.booking) === null) stepFailure(caught);
        else sayStepRefusal(BOARD_COPY.seen.notChanged(changedWhen(refusal.booking.updatedAt, nowMs)));
      });
  }

  /** The venue's rule refused the confirmation, whatever was shown here: what
   *  the refusal says is on record is shown, and the next thing to do. */
  function ruleRefused(caught: ApiError): void {
    const told = readinessFromRefusal(caught);
    if (told === null || told.rule === null || told.ready) {
      setExceptionAsked(false);
      stepFailure(caught);
      recorded.readAgain();
      return;
    }
    recorded.take(told);
    if (told.rule.allowsException) {
      setExceptionError(BOARD_COPY.confirming.since);
      setExceptionAsked(true);
      return;
    }
    // A reason is taken no longer: what was written is said, never lost.
    sayNotSaved(exceptionGiven());
    setExceptionAsked(false);
    sayStepRefusal(BOARD_COPY.confirming.refused(missingHere(told.rule, told)));
  }

  function leaveUnconfirmed(): void {
    exceptionReturnRef.current = true;
    setExceptionAsked(false);
    setExceptionError(null);
  }

  /** Confirms with the reason written, for a booking without all that the
   *  venue asks for. */
  function confirmWithReason(): void {
    if (mode.kind !== "edit" || !exceptionOpen) return;
    if (waitsForNoteChoice()) return;
    if (waitsForUnsavedChanges()) return;
    const reason = ConfirmExceptionReasonSchema.safeParse(exceptionReason);
    if (!reason.success) {
      setExceptionError(exceptionReason.trim() === "" ? BOARD_COPY.confirming.reasonMissing
        : reason.error.issues[0]?.message ?? BOARD_COPY.drawer.saveFailed);
      setExceptionErrorFocus((count) => count + 1);
      return;
    }
    if (tellsReading) {
      setExceptionError(TELLS_READING);
      return;
    }
    setExceptionError(null);
    const confirmed = mode.booking;
    const seen = standingSeen(confirmed);
    const tells = clientTells();
    send("exception", confirmed.title,
      (commandId) => transitionBooking(confirmed.id, "ink", undefined, undefined, undefined, seen, commandId, reason.data, asksToTell(tells)),
      ({ booking }) => {
        onSaved(stepTaken(booking, "ink", confirmed, tells), booking);
      }, async (caught) => {
        if (refusedByVenueRule(caught)) {
          ruleRefused(caught);
          return;
        }
        if (tellsOtherwise(caught)) {
          // The reason written stays; whom it tells now is read below it.
          recorded.forgetClient();
          setExceptionError(TELLS_OTHERWISE);
          return;
        }
        const refusal = await refusedOverChange(caught, seen, {});
        if (refusal === null || showAsItStands(refusal.booking) === null) {
          // The reason written stays; the failure is said beside it.
          setExceptionError(failureMessage(caught, "exception"));
          sayBehind(caught);
          return;
        }
        const said = BOARD_COPY.seen.notChanged(changedWhen(refusal.booking.updatedAt, nowMs));
        if (!allowedTransitionTargets(refusal.booking.state, role).includes("ink")) {
          setExceptionAsked(false);
          sayNotSaved(exceptionGiven());
          sayStepRefusal(said);
          return;
        }
        setExceptionError(said);
      });
  }

  function extendDecision(): void {
    if (mode.kind !== "edit" || extendTo === null) return;
    if (waitsForNoteChoice()) return;
    if (waitsForUnsavedChanges()) return;
    const day = formatInlineDay(extendTo, nowMs);
    const extended = mode.booking;
    setStepError(null);
    const change = { decisionAt: new Date(extendTo).toISOString() };
    // The decision date it saw, and the hold it was pressed on: its standing,
    // room, event and hours. A hold confirmed, moved or retimed elsewhere since
    // takes no date worked out from what this drawer showed.
    const seen = { ...seenForChange(change, mode.booking), ...standingSeen(mode.booking) };
    send("step", extended.title, (commandId) => updateBookingAsSeen(extended.id, { ...change, seen }, undefined, commandId),
      (saved) => {
        onSaved(BOARD_COPY.drawer.extended(saved.title, day), saved);
      }, async (caught) => {
        const refusal = await refusedOverChange(caught, seen, change);
        if (refusal === null || showAsItStands(refusal.booking) === null) stepFailure(caught);
        else sayStepRefusal(BOARD_COPY.seen.notChanged(changedWhen(refusal.booking.updatedAt, nowMs)));
      });
  }

  function keepAsInterest(): void {
    promotionReturnRef.current = true;
    setPromotion(null);
    setPromotionFilled(null);
    setPromotionErrors({});
    setPromotionElsewhere([]);
  }

  function confirmPromotion(): void {
    if (mode.kind !== "edit" || promotion === null) return;
    if (waitsForNoteChoice()) return;
    if (waitsForUnsavedChanges()) return;
    const result = promotionPayload(promotion);
    if (!result.ok) {
      setPromotionErrors(result.fieldErrors);
      setPromotionErrorFocus((count) => count + 1);
      return;
    }
    setPromotionErrors({});
    const promoted = mode.booking;
    // Only the details the person changed from what the question was filled
    // with go, so a colleague's newer words stand; each one says what the
    // drawer shows of it now.
    const filled = promotionFilled ?? { form: promotion, from: mode.booking };
    const hold = changedHoldDetails(result.hold, promotion, filled.form, filled.from);
    const seen = promotionSeen(hold, mode.booking);
    send("promotion", promoted.title, (commandId) => transitionBooking(promoted.id, "hold", undefined, hold, undefined, seen, commandId),
      ({ booking }) => {
        onSaved(BOARD_COPY.promotion.done(booking.title, BOARD_COPY.decisions.option(booking.rank, booking.jointFlag)), booking);
      }, async (caught) => {
        const refusal = await refusedOverChange(caught, seen, hold);
        if (refusal === null) {
          // What was typed stays; the failure is said beside it.
          const taken = caught instanceof ApiError && caught.code === "OPTION_TAKEN";
          setPromotionErrors({
            form: failureMessage(caught, "promotion"),
            ...(taken ? { rank: BOARD_COPY.drawer.problems.optionTaken } : {}),
          });
          if (taken) {
            setPromotionErrorFocus((count) => count + 1);
            reading.readAgain();
          }
          sayBehind(caught);
          return;
        }
        const said = BOARD_COPY.seen.notChanged(changedWhen(refusal.booking.updatedAt, nowMs));
        const asked = promotionNowRef.current ?? promotion;
        if (refusal.booking.state !== "prospect") {
          // Made provisional or ended elsewhere: this step no longer stands.
          // What the person wrote in it goes into the form below as their
          // draft, beside what was saved where both changed it.
          showAsItStands(refusal.booking, promotionDraft(asked, filled.form));
          setPromotion(null);
          setPromotionFilled(null);
          setPromotionElsewhere([]);
          sayStepRefusal(said);
          return;
        }
        // Still interest only: the question is brought up to date by the
        // form's own rule. A detail left as filled shows what is saved now; one
        // the person changed keeps their words, with what was saved beside it
        // where both changed it.
        const shown = showAsItStands(refusal.booking);
        if (shown === null) return;
        const stands = placeOf(bookingSlot(shown.current));
        const newer = initialPromotionForm(shown.current, stands?.kind === "read" ? stands.rank : null);
        const rebased = rebasePromotionForm(asked, filled.form, newer, shown.current, promotionElsewhereNowRef.current);
        setPromotion(rebased.form);
        setPromotionFilled({ form: newer, from: shown.current });
        setPromotionElsewhere(rebased.contested);
        setPromotionErrors({ form: said });
      });
  }

  function confirmEnding(): void {
    if (mode.kind !== "edit" || ending === null) return;
    if (waitsForNoteChoice()) return;
    if (waitsForUnsavedChanges()) return;
    const toState = ending;
    const trimmed = endingNote.trim();
    const note = trimmed.length === 0 ? undefined : trimmed;
    // Only a loss carries its reason, and only when one was chosen.
    const reason = toState === "lost" ? lostReason : null;
    setEndingError(null);
    const ended = mode.booking;
    // Pressed on the standing, room and hours shown here.
    const seen = standingSeen(ended);
    send("ending", ended.title, (commandId) => transitionBooking(ended.id, toState, note, undefined, reason ?? undefined, seen, commandId),
      ({ booking, promotedToFirst }) => {
        // The closing line says who now stands first: from the API's own
        // resequence when a hold left. A confirmed booking leaving moves no
        // hold's option, so what it frees is what the board already had.
        const done = BOARD_COPY.ending.done[toState](booking.title);
        const { free } = ladderAfterExit(ended, standingNow);
        if (promotedToFirst.length > 0) onSaved(`${done} ${BOARD_COPY.ending.nowFirst(promotedToFirst.map((hold) => hold.title))}`, booking);
        else if (free.length > 0) onSaved(`${done} ${BOARD_COPY.ending.nowFree(placed(free))}`, booking);
        else onSaved(done, booking);
      }, async (caught) => {
        const refusal = await refusedOverChange(caught, seen, {});
        if (refusal === null || showAsItStands(refusal.booking) === null) {
          // The reason typed so far stays; the failure is said beside it.
          setEndingError(failureMessage(caught, "ending"));
          sayBehind(caught);
          return;
        }
        const said = BOARD_COPY.seen.notChanged(changedWhen(refusal.booking.updatedAt, nowMs));
        if (!allowedTransitionTargets(refusal.booking.state, role).includes(toState)) {
          // It can no longer end this way: the question steps back, and the
          // change is said there. The reasons given stay for another, and are
          // said too, as the question that showed them has gone.
          setEnding(null);
          sayNotSaved(endingGiven());
          sayStepRefusal(said);
          return;
        }
        // The question stands over the booking as it is now, shown above.
        setEndingError(said);
      });
  }

  function onKeyDown(event: ReactKeyboardEvent<HTMLElement>): void {
    if (event.key === "Escape") {
      event.preventDefault();
      // Same rule as the Cancel button: while a save is in flight the drawer
      // stays put, so its outcome always lands somewhere visible (review P2).
      if (busy) return;
      // Nothing to step back to while a change's outcome is unknown: the
      // drawer goes, and the page says what is not known.
      if (unheard !== null) {
        onClose();
        return;
      }
      // A confirmation open inside the drawer steps back first.
      if (ending !== null) keepBooking();
      else if (exceptionOpen) leaveUnconfirmed();
      else if (promotion !== null) keepAsInterest();
      else onClose();
    }
  }

  /** What was saved elsewhere of a field the person changed too, under
   *  their draft, which it leaves as it is. */
  function savedElsewhere(field: DrawerField): ReactElement | null {
    if (changedElsewhere === null || !changedElsewhere.fields.includes(field) || mode.kind !== "edit") return null;
    return <span className="diary-field-saved">{BOARD_COPY.seen.savedElsewhere(savedValueWords(field, mode.booking, rooms, nowMs))}</span>;
  }

  /** The same, under a hold detail of the step to provisional. */
  function promotionSavedElsewhere(field: PromotionField): ReactElement | null {
    if (!promotionElsewhere.includes(field) || mode.kind !== "edit") return null;
    return <span className="diary-field-saved">{BOARD_COPY.seen.savedElsewhere(savedValueWords(field, mode.booking, rooms, nowMs))}</span>;
  }

  // Under the refusal that left them: the step's line when a step was refused,
  // otherwise the form's. They are spoken as it is, and stay until the drawer
  // closes.
  const notSavedLines = notSaved.length === 0 ? null : (
    <div role="alert">
      {notSaved.map((line) => (
        <p key={line.field} className="diary-drawer-note">
          {notSavedWords(line, rooms, nowMs)}
        </p>
      ))}
    </div>
  );
  // A step refused over a change made elsewhere, with what was not saved,
  // where focus goes.
  const stepRefusal = stepError === null ? null : (
    <div ref={stepRefusalRef} tabIndex={-1}>
      <p className="diary-drawer-error" role="alert">{stepError}</p>
      {notSavedLines}
    </div>
  );

  // A step that waits for unsaved changes says so where the step is: under the
  // next step's buttons, or in the question it was pressed in. Worked out from
  // the form as it is, so it never names a field that is no longer changed.
  const waitsOver = stepWait !== null && stepWait.over === form && mode.kind === "edit" ? unsavedFields(form, mode.booking) : [];
  const stepWaitLine = stepWait === null || waitsOver.length === 0 ? null : (
    <p key={stepWait.press} className="diary-drawer-error" role="alert">
      {BOARD_COPY.drawer.stepWaits(waitsOver.map(fieldLabel))}
    </p>
  );

  // Confirm pressed while the rule does not allow it: said under the button.
  const ruleLine = refusedPress === 0 || lacking === null || lacking.rule.allowsException || stepError !== null ? null : (
    <p key={refusedPress} className="diary-drawer-error" role="alert">{BOARD_COPY.confirming.refused(lacking.missing)}</p>
  );

  /** Under the button pressed: nobody can say yet whether it was written,
   *  and the way to find out. */
  function unheardLine(at: AskedAt): ReactElement | null {
    if (unheard === null || unheard.at !== at) return null;
    return (
      <div className="diary-unheard">
        <p key={unheard.times} className="diary-drawer-error" role="alert">{unheard.message}</p>
        <button ref={askAgainRef} type="button" className="diary-button is-primary" aria-disabled={busy}
          onClick={() => { if (!busy) unheard.ask(); }}>
          {BOARD_COPY.drawer.unheard.ask}
        </button>
      </div>
    );
  }

  /** What stands in the room and time, or that it is being found out. */
  function ladderLine(found: LadderPlace, spaceId: string, id?: string): ReactElement {
    if (found.kind === "read") {
      return (
        <p id={id} className="diary-drawer-note diary-ladder-note">
          {ladderNote(found, rooms.find((room) => room.id === spaceId)?.name ?? BOARD_COPY.drawer.fields.room)}
        </p>
      );
    }
    if (!reading.failed) {
      return <p id={id} className="diary-drawer-note diary-ladder-note"><ActivityStatus>{BOARD_COPY.drawer.ladder.reading}</ActivityStatus></p>;
    }
    return (
      <div className="diary-ladder-unread">
        <p id={id} className="diary-drawer-note diary-ladder-note" role="status">{BOARD_COPY.drawer.ladder.unread}</p>
        <button type="button" className="diary-button" disabled={held} onClick={reading.readAgain}>
          {BOARD_COPY.drawer.ladder.readAgain}
        </button>
      </div>
    );
  }

  function promotionError(field: PromotionField): ReactElement | null {
    const message = promotionErrors[field];
    return message === undefined ? null : <span className="diary-field-error" role="alert">{message}</span>;
  }

  function fieldError(key: string): ReactElement | null {
    const message = fieldErrors[key];
    if (message === undefined) return null;
    return (
      <span className="diary-field-error" id={`diary-field-${key}-error`} role="alert">
        {message}
      </span>
    );
  }

  // The venue's rule is offered once, to whoever may set it: with the next hold
  // where they are writing the note by now, which the offer would push away.
  const tellsOfRule = untold && holdRule?.kind === "none" && showHygiene && mode.kind !== "edit";
  useLayoutEffect(() => {
    if (!tellsOfRule || holdRuleSetter === null) return;
    if (document.activeElement instanceof HTMLTextAreaElement) setUntold(false);
    else noteToldOfHoldRule(holdRuleSetter);
  }, [holdRuleSetter, tellsOfRule]);
  // What the form ends with: what became of a press, and the presses.
  const holdLine = holdRule?.kind === "set" && isHold && mode.kind !== "edit" ? holdSays(form, nowMs) : null;
  const formEnd = (
    <>
      {submitError !== null ? (
        <p className="diary-drawer-error" role="alert">
          {submitError}
        </p>
      ) : null}
      {stepError === null ? notSavedLines : null}
      {unheardLine("form")}

      {/* Read only, there is nothing to save and nothing to discard: the
          way out is Close. */}
      {canEdit ? <div className="diary-drawer-actions">
        <button type="submit" className="diary-button is-primary" disabled={held} aria-describedby={holdLine === null ? undefined : holdLineId}>
          {mode.kind === "convert" && isViewing ? BOARD_COPY.drawer.submit.viewing : BOARD_COPY.drawer.submit[mode.kind]}
        </button>
        <button type="button" className="diary-button" onClick={onClose} disabled={busy}>
          {BOARD_COPY.drawer.cancel}
        </button>
      </div> : null}
    </>
  );

  return (
    <aside
      ref={drawerRef}
      className={`diary-drawer${mode.kind === "edit" ? "" : " is-new"}`}
      role="dialog"
      aria-label={drawerTitle(mode, form.kind)}
      aria-busy={busy}
      tabIndex={-1}
      onKeyDown={onKeyDown}
    >
      <header className="diary-drawer-header">
        <h2 className="diary-drawer-title">{drawerTitle(mode, form.kind)}</h2>
        <button ref={closeRef} type="button" className="diary-button" onClick={onClose} disabled={busy}>
          {BOARD_COPY.drawer.close}
        </button>
      </header>

      {busy ? <ActivityStatus>Updating this booking…</ActivityStatus> : null}

      {mode.kind === "convert" ? (
        <p className="diary-drawer-note">
          {isViewing ? BOARD_COPY.drawer.viewingNote(mode.enquiry.name) : BOARD_COPY.drawer.convertNote(mode.enquiry.name)}
        </p>
      ) : null}

      {/* "Booking summary", not "Booking details": the drawer itself answers
          to "Booking details", and two landmarks with one name are a maze for
          anyone navigating by label (T-619). */}
      {mode.kind === "edit" ? <section className="diary-booking-detail" aria-label={BOARD_COPY.drawer.summaryLabel}>
        <h3>{mode.booking.title}</h3>
        {/* Facts first (roadmap N3): what the booking is, in the board's own
            words, then when and where it stands and when it must be
            decided, before who owns it. */}
        <p className="diary-booking-standing" data-kind={mode.booking.status === "active" ? mode.booking.kind : "exited"}>
          {bookingStateLabel(mode.booking)}
        </p>
        {/* Who owns it and whose event it is, by name, with each absence
            said out loud rather than left as a gap (T-619). */}
        <dl className="diary-booking-facts">
          <dt>{BOARD_COPY.drawer.whenLabel}</dt>
          <dd>{bookingWhen(mode.booking, nowMs)}</dd>
          <dt>{BOARD_COPY.drawer.roomLabel}</dt>
          <dd>{rooms.find((room) => room.id === mode.booking.spaceId)?.name ?? BOARD_COPY.drawer.roomUnknown}</dd>
          {decisionMs === null ? null : <>
            <dt>{decisionMs < nowMs ? BOARD_COPY.drawer.decisionWasDueLabel : BOARD_COPY.drawer.decideByLabel}</dt>
            <dd className={decisionMs < nowMs ? "is-overdue" : undefined}>{formatInlineDay(decisionMs, nowMs)}</dd>
          </>}
          <dt>{BOARD_COPY.drawer.ownerLabel}</dt>
          <dd>{detailOrNull(mode.booking.ownerName) ?? BOARD_COPY.drawer.ownerUnassigned}</dd>
          <dt>{BOARD_COPY.drawer.clientLabel}</dt>
          <dd>{detailOrNull(mode.booking.clientName) ?? BOARD_COPY.drawer.clientNone}</dd>
          {detailOrNull(mode.booking.eventName) === null ? null : <>
            <dt>{BOARD_COPY.drawer.eventLabel}</dt>
            <dd>{detailOrNull(mode.booking.eventName)}</dd>
          </>}
          {guests === null ? null : <>
            <dt>{BOARD_COPY.drawer.guestsLabel}</dt>
            <dd>{String(guests)}</dd>
          </>}
        </dl>
        <GuestNumbers eventId={ended ? null : mode.booking.eventId} venueId={venueId}
          eventName={detailOrNull(mode.booking.eventName) ?? mode.booking.title}
          guests={guests} onNumbers={(numbers) => {
            giveGuests(numbers.headcountExpected);
            onBehind?.();
          }} />
      </section> : null}
      {ended ? <p className="diary-drawer-note">{BOARD_COPY.drawer.ended}</p>
        : canWriteDiary ? null : <p className="diary-drawer-note">{BOARD_COPY.drawer.readOnly}</p>}

      {/* The next step sits in one place, under the facts and above the
          form (roadmap N3), so confirming or releasing never means
          scrolling past every field first. */}
      {transitions.length > 0 && promotion !== null && mode.kind === "edit" ? (
        <div className="diary-drawer-transitions">
          <h3 className="diary-checks-title">{BOARD_COPY.drawer.transitionsTitle}</h3>
          <div className="diary-consequence" role="group" aria-labelledby={promotionQuestionId} data-tone="sage">
            <p className="diary-consequence-question" id={promotionQuestionId}>
              {BOARD_COPY.promotion.question(mode.booking.title)}
            </p>
            <p className="diary-consequence-line">
              {BOARD_COPY.promotion.needs}{mode.booking.ownerUserId === null ? ` ${BOARD_COPY.drawer.ownerNote}` : ""}
            </p>
            {place === null ? null : ladderLine(place, mode.booking.spaceId)}
            <div className="diary-field-row">
              <label className="diary-field">
                {BOARD_COPY.drawer.fields.rank}
                <input
                  ref={promotionFirstRef}
                  type="number"
                  min={1}
                  value={promotion.rank}
                  disabled={held}
                  aria-invalid={promotionErrors["rank"] !== undefined}
                  onChange={(event) => { const rank = event.target.value; setPromotion((previous) => (previous === null ? previous : { ...previous, rank })); }}
                />
                {promotionError("rank")}
                {promotionSavedElsewhere("rank")}
              </label>
              <label className="diary-field">
                {BOARD_COPY.drawer.fields.decisionAt}
                <input
                  type="datetime-local"
                  value={promotion.decisionAt}
                  disabled={held}
                  aria-invalid={promotionErrors["decisionAt"] !== undefined}
                  onChange={(event) => { const decisionAt = event.target.value; setPromotion((previous) => (previous === null ? previous : { ...previous, decisionAt })); }}
                />
                {promotionError("decisionAt")}
                {promotionSavedElsewhere("decisionAt")}
              </label>
            </div>
            <label className="diary-field">
              {BOARD_COPY.drawer.fields.nextAction}
              <input
                type="text"
                value={promotion.nextAction}
                disabled={held}
                aria-invalid={promotionErrors["nextAction"] !== undefined}
                onChange={(event) => { const nextAction = event.target.value; setPromotion((previous) => (previous === null ? previous : { ...previous, nextAction })); }}
              />
              {promotionError("nextAction")}
              {promotionSavedElsewhere("nextAction")}
            </label>
            <label className="diary-field">
              {BOARD_COPY.drawer.fields.nextActionDueAt}
              <input
                type="datetime-local"
                value={promotion.nextActionDueAt}
                disabled={held}
                aria-invalid={promotionErrors["nextActionDueAt"] !== undefined}
                onChange={(event) => { const nextActionDueAt = event.target.value; setPromotion((previous) => (previous === null ? previous : { ...previous, nextActionDueAt })); }}
              />
              {promotionError("nextActionDueAt")}
              {promotionSavedElsewhere("nextActionDueAt")}
            </label>
            <div className="diary-drawer-actions">
              <button type="button" className="diary-button is-primary" onClick={confirmPromotion} disabled={held} aria-busy={busy}>
                {busy ? BOARD_COPY.promotion.saving : BOARD_COPY.promotion.confirm}
              </button>
              <button type="button" className="diary-button" onClick={keepAsInterest} disabled={held}>
                {BOARD_COPY.promotion.keep}
              </button>
            </div>
            {promotionErrors["form"] !== undefined ? <p className="diary-drawer-error" role="alert">{promotionErrors["form"]}</p> : null}
            {unheardLine("promotion")}
            {stepWaitLine}
          </div>
        </div>
      ) : transitions.length > 0 && ending !== null && mode.kind === "edit" ? (
        <div className="diary-drawer-transitions">
          <h3 className="diary-checks-title">{BOARD_COPY.drawer.transitionsTitle}</h3>
          {/* Brick for cancelling a confirmed booking; a viewing called off
              is the lighter copper, as a hold's end is. */}
          <div className="diary-consequence" role="group" aria-labelledby={endingQuestionId}
            data-tone={ending === "cancelled" && mode.booking.kind !== "viewing" ? "brick" : "amber"}>
            <p className="diary-consequence-question" id={endingQuestionId} ref={endingQuestionRef} tabIndex={-1}>
              {BOARD_COPY.ending.question[ending](mode.booking.title)}
            </p>
            <p className="diary-consequence-line">{endingConsequence(mode.booking, rooms, standingNow)}</p>
            {ending === "lost" ? (
              <label className="diary-field">
                {BOARD_COPY.ending.lostReason.label}
                <select
                  ref={lostReasonRef}
                  value={lostReason ?? ""}
                  disabled={held}
                  onChange={(event) => {
                    const parsed = BookingLostReasonSchema.safeParse(event.target.value);
                    setLostReason(parsed.success ? parsed.data : null);
                  }}
                >
                  <option value="">{BOARD_COPY.ending.lostReason.none}</option>
                  {BOOKING_LOST_REASONS.map((reason) => (
                    <option key={reason} value={reason}>{BOARD_COPY.ending.lostReason.words[reason]}</option>
                  ))}
                </select>
              </label>
            ) : null}
            <label className="diary-field">
              {BOARD_COPY.ending.noteLabel}
              <textarea
                ref={endingNoteRef}
                value={endingNote}
                maxLength={500}
                rows={2}
                disabled={held}
                onChange={(event) => { setEndingNote(event.target.value); }}
              />
            </label>
            <div className="diary-drawer-actions">
              <button type="button" className="diary-button is-primary" onClick={confirmEnding} disabled={held} aria-busy={busy}>
                {busy ? BOARD_COPY.ending.saving[ending]
                  : ending === "cancelled" && mode.booking.kind === "viewing" ? BOARD_COPY.ending.cancelViewing
                    : BOARD_COPY.ending.confirm[ending]}
              </button>
              <button type="button" className="diary-button" onClick={keepBooking} disabled={held}>
                {BOARD_COPY.ending.keep}
              </button>
            </div>
            {endingError !== null ? <p className="diary-drawer-error" role="alert">{endingError}</p> : null}
            {unheardLine("ending")}
            {stepWaitLine}
          </div>
        </div>
      ) : exceptionOpen && mode.kind === "edit" ? (
        <div className="diary-drawer-transitions">
          <h3 className="diary-checks-title">{BOARD_COPY.drawer.transitionsTitle}</h3>
          <div className="diary-consequence" role="group" aria-labelledby={exceptionQuestionId} data-tone="amber">
            <p className="diary-consequence-question" id={exceptionQuestionId} ref={exceptionQuestionRef} tabIndex={-1}>
              {BOARD_COPY.confirming.question(mode.booking.title)}
            </p>
            {lacking === null ? null : <p className="diary-consequence-line">{BOARD_COPY.confirming.consequence(lacking.missing)}</p>}
            <label className="diary-field">
              {BOARD_COPY.confirming.reasonLabel}
              <textarea
                ref={exceptionReasonRef}
                value={exceptionReason}
                maxLength={CONFIRM_EXCEPTION_REASON_MAX}
                rows={2}
                disabled={held}
                aria-describedby={exceptionHintId}
                aria-invalid={exceptionError !== null && !ConfirmExceptionReasonSchema.safeParse(exceptionReason).success}
                onChange={(event) => { setExceptionReason(event.target.value); }}
              />
            </label>
            <p className="diary-drawer-note" id={exceptionHintId}>{BOARD_COPY.confirming.reasonHint}</p>
            <div className="diary-drawer-actions">
              <button type="button" className="diary-button is-primary" onClick={confirmWithReason} disabled={held} aria-busy={busy}
                aria-disabled={tellsReading ? true : undefined} aria-describedby={confirmSaid !== "" ? confirmSaid : undefined}>
                {busy ? BOARD_COPY.confirming.saving : BOARD_COPY.confirming.confirm}
              </button>
              <button type="button" className="diary-button" onClick={leaveUnconfirmed} disabled={held}>
                {BOARD_COPY.confirming.keep}
              </button>
            </div>
            {exceptionError !== null ? <p className="diary-drawer-error" role="alert">{exceptionError}</p> : null}
            {unheardLine("exception")}
            {stepWaitLine}
          </div>
        </div>
      ) : transitions.length > 0 ? (
        <div className="diary-drawer-transitions" ref={transitionsRef}>
          <h3 className="diary-checks-title">{BOARD_COPY.drawer.transitionsTitle}</h3>
          <div className="diary-drawer-actions">
            {transitions.map((target, index) => (
              <Fragment key={target}>
                <button
                  type="button"
                  data-transition={target}
                  className={`diary-button${target === "ink" ? " is-primary" : ""}`}
                  onClick={() => {
                    runTransition(target);
                  }}
                  disabled={held}
                  aria-disabled={target === "ink" && (tellsReading || (lacking !== null && !lacking.rule.allowsException)) ? true : undefined}
                  aria-describedby={target === "ink" && confirmSaid !== "" ? confirmSaid : undefined}
                >
                  {/* "…": this one asks first. */}
                  {transitionLabel(target, mode.kind === "edit" ? mode.booking : null)}{isEndingTransition(target) || (target === "hold" && mode.kind === "edit" && mode.booking.kind === "prospect")
                    || (target === "ink" && lacking?.rule.allowsException === true) ? "…" : ""}
                </button>
                {/* Confirm, Extend, Release: the day it moves to is on the
                    button, so it needs no question of its own. */}
                {extendTo !== null && (target === "ink" || (index === 0 && !transitions.includes("ink"))) ? (
                  <button type="button" className="diary-button" onClick={extendDecision} disabled={held}>
                    {BOARD_COPY.drawer.extendTo(formatInlineDay(extendTo, nowMs))}
                  </button>
                ) : null}
              </Fragment>
            ))}
          </div>
          {stepRefusal}
          {ruleLine}
          {unheardLine("step")}
          {stepWaitLine}
        </div>
      ) : null}
      {/* A step refused over a booking ended elsewhere leaves it no next step
          to sit under: what was refused, and every line of what was not
          saved, still stand here, where the next step stood. */}
      {mode.kind === "edit" && transitions.length === 0 && stepError !== null ? (
        <div className="diary-drawer-transitions">{stepRefusal}</div>
      ) : null}
      {mode.kind === "edit" ? (
        <BookedClient booking={mode.booking} recorded={recorded} ruleSays={confirmRuleSet} offered={canEdit && transitions.includes("ink")} confirms={canEdit}
          nowMs={nowMs} lineId={clientLineId} />
      ) : null}
      {mode.kind === "edit" ? (
        <ConfirmFacts booking={mode.booking} recorded={recorded} ruleSet={confirmRuleSet} confirms={canEdit}
          opensProposals={hasRole(COMMERCIAL_ROLES, role)} nowMs={nowMs} standingId={confirmStandingId}
          onStands={(now) => { showAsItStands(now); }} onSaidAfterClosing={(message) => { onSaidAfterClosing?.(message); }} />
      ) : null}

      <form
        ref={formRef}
        className="diary-drawer-form"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        {/* Held while a save or a step is on its way: what is typed then is
            not in what was sent, and a landing closes the drawer over it. */}
        <fieldset className="diary-form-fields" disabled={!canEdit || held}>
        {/* From an enquiry: hold its date, as always, or book it a viewing
            (migration 0100). One choice, above everything it changes. */}
        {mode.kind === "convert" ? (
          <fieldset className="diary-choice">
            <legend>{BOARD_COPY.drawer.convertChoice.legend}</legend>
            <div className="diary-choice-options">
              {CONVERT_KINDS.map((kind) => (
                <label key={kind} className="diary-choice-option">
                  <input
                    type="radio"
                    name="diary-convert-kind"
                    value={kind}
                    checked={form.kind === kind}
                    onChange={() => { chooseConvertKind(kind); }}
                  />
                  <span>{BOARD_COPY.drawer.convertChoice[kind]}</span>
                </label>
              ))}
            </div>
          </fieldset>
        ) : null}

        {mode.kind === "create" ? (
          <label className="diary-field">
            {BOARD_COPY.drawer.fields.kind}
            <select value={form.kind} onChange={onText("kind")}>
              {KIND_OPTIONS.map((kind) => (
                <option key={kind} value={kind}>
                  {BOARD_COPY.legend[kind]}
                </option>
              ))}
            </select>
          </label>
        ) : null}

        {/* A room change is a cross-lane move, which the board has always
            allowed by dragging. Withholding it here left a coordinator on a
            phone, where dragging is hardest, unable to move a booking at all
            (T-619). The server applies the same exclusion constraint. */}
        <label className="diary-field">
          {BOARD_COPY.drawer.fields.room}
          <select
            value={form.spaceId}
            onChange={onText("spaceId")}
            aria-invalid={fieldErrors["spaceId"] !== undefined}
          >
            {form.spaceId === "" && <option value="" disabled>{BOARD_COPY.drawer.chooseRoom}</option>}
            {rooms.map((room) => (
              <option key={room.id} value={room.id}>
                {room.name}
              </option>
            ))}
          </select>
          {fieldError("spaceId")}
          {savedElsewhere("spaceId")}
        </label>

        <label className="diary-field">
          {BOARD_COPY.drawer.fields.title}
          <input
            ref={titleRef}
            type="text"
            value={form.title}
            onChange={onText("title")}
            aria-invalid={fieldErrors["title"] !== undefined}
          />
          {fieldError("title")}
          {savedElsewhere("title")}
        </label>

        {isViewing ? null : (
          <label className="diary-field">
            {BOARD_COPY.drawer.fields.eventType}
            <input type="text" value={form.eventType} onChange={onText("eventType")} />
            {savedElsewhere("eventType")}
          </label>
        )}

        <div className="diary-field-row is-times">
          <label className="diary-field">
            {BOARD_COPY.drawer.fields.startsAt}
            <input
              type="datetime-local"
              value={form.startsAt}
              onChange={onText("startsAt")}
              aria-invalid={fieldErrors["startsAt"] !== undefined}
            />
            {fieldError("startsAt")}
            {savedElsewhere("startsAt")}
          </label>
          <label className="diary-field">
            {BOARD_COPY.drawer.fields.endsAt}
            <input
              type="datetime-local"
              value={form.endsAt}
              onChange={onText("endsAt")}
              aria-invalid={fieldErrors["endsAt"] !== undefined}
            />
            {fieldError("endsAt")}
            {savedElsewhere("endsAt")}
          </label>
        </div>

        {/* Whoever books a viewing hosts it; an existing one names its
            owner in the summary above. */}
        {isViewing && mode.kind !== "edit" ? (
          <p className="diary-drawer-note">{BOARD_COPY.drawer.viewingOwnerNote}</p>
        ) : null}

        {showHygiene ? (
          <fieldset className="diary-hygiene">
            <legend>{BOARD_COPY.drawer.hygieneLegend}</legend>
            {!canEdit ? null : mode.kind === "edit" || holdRule === null
              ? <p className="diary-drawer-note">{BOARD_COPY.drawer.hygieneNeeds}</p>
              : (
                <p id={detailsFromId} className="diary-drawer-note diary-hold-from" role="status">
                  {holdRule.kind === "reading" && ownDetails.size < RULED_FIELDS.length
                    ? <><ActivityIndicator size={16} /> {BOARD_COPY.drawer.holdRule.reading}</>
                    : ruled?.line ?? BOARD_COPY.drawer.hygieneNeeds}
                </p>
              )}
            <div className="diary-field-row">
              <label className="diary-field">
                {BOARD_COPY.drawer.fields.rank}
                <input
                  type="number"
                  min={1}
                  value={form.rank}
                  onChange={onText("rank")}
                  aria-invalid={fieldErrors["rank"] !== undefined}
                  aria-describedby={place === null || mode.kind === "edit" ? undefined : ladderNoteId}
                />
                {fieldError("rank")}
                {savedElsewhere("rank")}
              </label>
              <label className="diary-field diary-field-checkbox">
                <input
                  type="checkbox"
                  checked={form.jointFlag}
                  onChange={(event) => {
                    set("jointFlag", event.target.checked);
                  }}
                />
                {BOARD_COPY.drawer.fields.jointFlag}
                {savedElsewhere("jointFlag")}
              </label>
            </div>
            {place === null || mode.kind === "edit" ? null : ladderLine(place, form.spaceId, ladderNoteId)}
            <label className="diary-field">
              {BOARD_COPY.drawer.fields.decisionAt}
              <input
                type="datetime-local"
                value={form.decisionAt}
                onChange={onText("decisionAt")}
                onKeyDown={ownFromFirstKey("decisionAt")}
                aria-required="true"
                aria-describedby={mode.kind === "edit" || holdRule === null ? undefined : detailsFromId}
                aria-invalid={fieldErrors["decisionAt"] !== undefined}
              />
              {fieldError("decisionAt")}
              {savedElsewhere("decisionAt")}
            </label>
            <label className="diary-field">
              {BOARD_COPY.drawer.fields.nextAction}
              <input
                type="text"
                value={form.nextAction}
                onChange={onText("nextAction")}
                aria-required="true"
                aria-invalid={fieldErrors["nextAction"] !== undefined}
              />
              {fieldError("nextAction")}
              {savedElsewhere("nextAction")}
            </label>
            <label className="diary-field">
              {BOARD_COPY.drawer.fields.nextActionDueAt}
              <input
                type="datetime-local"
                value={form.nextActionDueAt}
                onChange={onText("nextActionDueAt")}
                onKeyDown={ownFromFirstKey("nextActionDueAt")}
                aria-required="true"
                aria-invalid={fieldErrors["nextActionDueAt"] !== undefined}
              />
              {fieldError("nextActionDueAt")}
              {savedElsewhere("nextActionDueAt")}
            </label>
            {/* True when making one; an existing booking already has its
                owner, named in the summary above (T-619). */}
            {mode.kind === "edit" ? null : (
              <p className="diary-drawer-note">{BOARD_COPY.drawer.ownerNote}</p>
            )}
            {/* In a new tab: what is written here stays. */}
            {tellsOfRule ? (
              <p className="diary-drawer-note diary-hold-rule-offer">
                {BOARD_COPY.drawer.holdRule.canKeep}{" "}
                <a href="/dashboard?view=settings#holds" target="_blank" rel="noopener noreferrer">
                  {BOARD_COPY.drawer.holdRule.set}<span className="vv-sr-only">{BOARD_COPY.drawer.holdRule.newTab}</span>
                </a>
              </p>
            ) : null}
            {fieldError("ownerUserId")}
          </fieldset>
        ) : null}

        {/* Notes in every mode. On edit they were rendered nowhere and never
            saved, so a note written at creation vanished for the rest of the
            booking's life (T-619). */}
        <label className="diary-field">
          {BOARD_COPY.drawer.fields.notes}
          <textarea
            value={form.notes}
            onChange={onText("notes")}
            rows={3}
            aria-invalid={fieldErrors["notes"] !== undefined}
          />
          {fieldError("notes")}
        </label>
        {/* A note changed elsewhere since this drawer opened, beside the
            person's own: either, or both, is theirs to keep (the owner's
            decision of 5 December 2026). Both stay shown until a save
            lands, so nothing is lost whichever is pressed. */}
        {changedElsewhere === null || changedElsewhere.note === null ? null : (
          <div className="diary-note-choice" role="group" aria-label={BOARD_COPY.seen.noteVersions} ref={noteChoiceRef} tabIndex={-1}
            aria-describedby={noteWaitSaid && noteChoice === null ? noteWaitId : undefined}>
            <div className="diary-note-version">
              <p className="diary-note-version-label">{BOARD_COPY.seen.theirs}</p>
              <p className="diary-note-version-text">{changedElsewhere.note.theirs.trim() === "" ? BOARD_COPY.seen.blank : changedElsewhere.note.theirs}</p>
            </div>
            <div className="diary-note-version">
              <p className="diary-note-version-label">{BOARD_COPY.seen.mine}</p>
              <p className="diary-note-version-text">{changedElsewhere.note.mine.trim() === "" ? BOARD_COPY.seen.blank : changedElsewhere.note.mine}</p>
            </div>
            <div className="diary-drawer-actions">
              {NOTE_CHOICES.map((choice) => (
                <button key={choice} type="button" className="diary-button" aria-pressed={noteChoice === choice}
                  onClick={() => { chooseNote(choice); }}>
                  {NOTE_CHOICE_WORDS[choice]}
                </button>
              ))}
            </div>
            {/* Save pressed before one of the three: what it waits for. */}
            {noteWaitSaid && noteChoice === null ? (
              <p id={noteWaitId} className="diary-drawer-error" role="alert">{BOARD_COPY.seen.chooseNote}</p>
            ) : null}
          </div>
        )}

        </fieldset>
        {/* Always in view for a new booking: its button never has to be hunted
            for under what is filled in already. */}
        {mode.kind === "edit" ? formEnd : (
          <div className="diary-drawer-foot">
            {holdLine === null ? null : <p id={holdLineId} className="diary-hold-says">{holdLine}</p>}
            {formEnd}
          </div>
        )}
      </form>

      {/* The plan is the booking's event (the bind, migration 0090): a
          provisional or confirmed date always has one, made with it, so the
          link simply opens it. Interest only gets its event once it is made
          provisional or confirmed, which it never is once it has ended; a
          house block never has a plan. */}
      {mode.kind === "edit" && canOpenPlan && (mode.booking.eventId !== null || (mode.booking.kind === "prospect" && !ended)) ? (
        <div className="diary-drawer-plan">
          <h3 className="diary-checks-title">{BOARD_COPY.drawer.planTitle}</h3>
          {mode.booking.eventId === null ? (
            <p className="diary-drawer-note">{BOARD_COPY.drawer.planWhenHeld}</p>
          ) : (
            <div className="diary-drawer-actions">
              {/* A real link, not a router push: the planner is a heavy 3D
                  route and a deliberate context switch, and an anchor keeps
                  this drawer testable without a router. */}
              <a
                className="diary-button is-primary"
                href={planHref(mode.booking.eventId, mode.booking.spaceId, rooms)}
              >
                {BOARD_COPY.drawer.planOpen}
              </a>
            </div>
          )}
        </div>
      ) : null}

      {mode.kind === "edit" ? <NotesOn venueId={venueId} thing={{ kind: "booking", id: mode.booking.id }} headingClass="diary-checks-title" /> : null}
    </aside>
  );
}
