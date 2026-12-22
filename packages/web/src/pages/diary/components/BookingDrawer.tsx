import { Fragment, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ChangeEvent, KeyboardEvent as ReactKeyboardEvent, ReactElement } from "react";
import {
  BOOKING_LOST_REASONS,
  BookingLostReasonSchema,
  type Booking,
  type BookingChangedSinceSeen,
  type BookingKind,
  type BookingLostReason,
  type BookingSeen,
  type BookingState,
  type CalendarBookingEntry,
  type CalendarRoom,
} from "@omnitwin/types";
import { ApiError } from "../../../api/client.js";
import {
  bookViewing,
  changedSinceSeen,
  convertEnquiry,
  createBooking,
  transitionBooking,
  updateBookingAsSeen,
  viewingAlreadyBooked,
} from "../../../api/diary.js";
import { BOARD_COPY } from "../board-copy.js";
import { ActivityStatus } from "../../../components/shared/Activity.js";
import { DIARY_WRITE_ROLES, PLANNER_ROLES, hasRole } from "../../../lib/role-capabilities.js";
import { statedGuestCount } from "../../../lib/stated-guest-count.js";
import { formatInlineDay, formatWallDay, formatWallTime, msToWallInput, wallInputToMs } from "../lib/board-time.js";
import { bookingStateLabel, bookingTimeLabel } from "../lib/board-overview.js";
import { extendedDecisionMs } from "../lib/extend-decision.js";
import { isEndingTransition, ladderAfterExit, type EndingTransition } from "../lib/lifecycle-ending.js";
import type { LadderPlace } from "../lib/ladder-place.js";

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
  type HideableField,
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
  /** The other active holds crossing an edited booking's room and time, as
   *  the board has them, so ending it can say who stands first after. */
  readonly contested?: readonly CalendarBookingEntry[];
  /** False when the board has not read the booking's dates (a booking
   *  opened from the decisions list in another week). */
  readonly ladderRead?: boolean;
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
  /** Called when a change was refused because someone else changed the
   *  booking since, with the booking as the drawer now holds it: the board
   *  reads again and works out the holds around it from this copy. */
  readonly onChangedElsewhere?: (asItStands: CalendarBookingEntry) => void;
}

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
 *  closes: a detail the booking, as it now stands, no longer has, or the
 *  reason typed for a step that no longer applies. */
type NotSavedLine =
  | { readonly field: HideableField; readonly written: string | boolean }
  | { readonly field: "reason"; readonly written: string };

/** A "Not saved" line, in the drawer's own label for what was written. */
function notSavedWords(line: NotSavedLine, nowMs: number): string {
  if (line.field === "reason") return BOARD_COPY.seen.notSavedDetail(BOARD_COPY.seen.reason, line.written);
  return BOARD_COPY.seen.notSavedDetail(BOARD_COPY.drawer.fields[line.field], writtenWords(line.field, line.written, nowMs));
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
    const ms = wallInputToMs(value);
    return ms === null ? value.trim() : `${formatInlineDay(ms, nowMs)} ${formatWallTime(ms)}`;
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

/** The ladder where the form places a new hold; null while no room is
 *  chosen or its times do not yet make a span. */
function formPlace(
  form: DrawerForm,
  ladderPlace: (spaceId: string, startMs: number, endMs: number) => LadderPlace,
): LadderPlace | null {
  if (form.spaceId === "") return null;
  const startMs = wallInputToMs(form.startsAt);
  const endMs = wallInputToMs(form.endsAt);
  if (startMs === null || endMs === null || endMs <= startMs) return null;
  return ladderPlace(form.spaceId, startMs, endMs);
}

function followLadder(
  form: DrawerForm,
  ladderPlace: (spaceId: string, startMs: number, endMs: number) => LadderPlace,
): DrawerForm {
  const place = formPlace(form, ladderPlace);
  return place === null || place.kind === "unread" ? form : { ...form, rank: String(place.rank) };
}

/** What already holds the room and time, in one line. */
function ladderNote(place: LadderPlace, room: string): string {
  if (place.kind === "unread") return BOARD_COPY.drawer.ladder.unread;
  const sentences: string[] = [];
  if (place.confirmed.length > 0) sentences.push(BOARD_COPY.drawer.ladder.confirmed(place.confirmed.map((booking) => booking.title)));
  if (place.holds.length > 0) {
    sentences.push(BOARD_COPY.drawer.ladder.held(place.holds.map((hold) => ({
      title: hold.title, place: BOARD_COPY.decisions.option(hold.rank, hold.jointFlag),
    }))));
  }
  return sentences.length === 0 ? BOARD_COPY.drawer.ladder.open(room) : sentences.join(" ");
}

const NO_CONTESTED: readonly CalendarBookingEntry[] = [];

/** What ending this booking does, in one plain paragraph: where and when,
 *  what ends, who stands first after, and that the client hears nothing. */
function endingConsequence(
  booking: CalendarBookingEntry,
  rooms: readonly CalendarRoom[],
  contested: readonly CalendarBookingEntry[],
  ladderRead: boolean,
): string {
  const room = rooms.find((candidate) => candidate.id === booking.spaceId)?.name ?? BOARD_COPY.drawer.fields.room;
  const startMs = Date.parse(booking.startsAt);
  const when = `${formatWallDay(startMs)} ${formatWallTime(startMs)}–${formatWallTime(Date.parse(booking.endsAt))}`;
  const sentences = [BOARD_COPY.ending.ends(room, when, BOARD_COPY.ending.what[booking.kind])];
  // Holds are named only from a date the board has read whole: a partial
  // read could miss the 1st option and call the 2nd "1st".
  const ladder = ladderRead ? ladderAfterExit(booking, contested) : null;
  if (ladder?.kind === "promoted") sentences.push(BOARD_COPY.ending.promoted(ladder.titles));
  else if (ladder?.kind === "free") sentences.push(BOARD_COPY.ending.free(ladder.titles));
  else if (ladder === null && booking.kind === "hold" && booking.rank === 1) sentences.push(BOARD_COPY.ending.ladderUnread);
  if (booking.kind !== "internal_block") sentences.push(BOARD_COPY.ending.nothingSent);
  return sentences.join(" ");
}

const KIND_OPTIONS: readonly BookingKind[] = ["hold", "ink", "internal_block", "prospect", "viewing"];

const CONVERT_KINDS: readonly ConvertKind[] = ["hold", "viewing"];

/** A lifecycle move's words on its button. A viewing's one exit is being
 *  called off, said as the viewing, never as "the booking". */
function transitionLabel(target: BookingState, booking: CalendarBookingEntry | null): string {
  if (target === "cancelled" && booking?.kind === "viewing") return BOARD_COPY.ending.cancelViewing;
  return BOARD_COPY.transitions[target];
}

/** A detail is only worth a line when it carries a value: the calendar marks
 *  these optional AND nullable, and a blank string says no more than either. */
function detailOrNull(value: string | null | undefined): string | null {
  if (value === undefined || value === null) return null;
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
}

/** Whether the server answered a failed save with its own refusal: nothing
 *  was written, so asking again is a new request. A failure it never
 *  answered (the network, a 5xx, a reply this client could not read) may
 *  have been written, so pressing Save again on the same booking keeps its
 *  command id and the server's ledger replays the first write instead of
 *  making a second hold (hallkeeper-web-8). */
function refusedOutright(caught: unknown): boolean {
  return caught instanceof ApiError && caught.status >= 400 && caught.status < 500;
}

function drawerTitle(mode: DrawerMode, kind: BookingKind): string {
  if (mode.kind === "edit") return BOARD_COPY.drawer.editTitle;
  if (mode.kind === "convert") return kind === "viewing" ? BOARD_COPY.drawer.viewingTitle : BOARD_COPY.drawer.convertTitle;
  return BOARD_COPY.drawer.createTitle;
}

export function BookingDrawer(props: BookingDrawerProps): ReactElement {
  const {
    mode: opened, rooms, venueId, role, onClose, onSaved, contested = NO_CONTESTED, ladderRead = true, ladderPlace,
    boardCopy, onChangedElsewhere,
  } = props;
  // The booking as it was last shown here: the copy the drawer opened with,
  // until a change refused because someone else changed it since shows it as
  // it stands (the owner's decision of 5 December 2026).
  const [asItStands, setAsItStands] = useState<CalendarBookingEntry | null>(null);
  const mode: DrawerMode = opened.kind === "edit" && asItStands !== null
    ? { kind: "edit", booking: namedFromBoard(asItStands, boardCopy) }
    : opened;
  const nowMs = props.nowMs ?? Date.now();
  // A live hold's decision date, when it has one: a fact of the summary.
  const decisionMs = mode.kind === "edit" && mode.booking.kind === "hold" && mode.booking.status === "active"
    && mode.booking.decisionAt !== null ? Date.parse(mode.booking.decisionAt) : null;
  // A new hold takes the next place on its ladder, and keeps following the
  // room and time it is placed in until the booker sets an option.
  const followsLadder = mode.kind !== "edit" ? ladderPlace : undefined;
  const [form, setForm] = useState<DrawerForm>(() =>
    (followsLadder === undefined ? initialDrawerForm(mode) : followLadder(initialDrawerForm(mode), followsLadder)));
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
  const [optionChosen, setOptionChosen] = useState(false);
  const ladderNoteId = useId();
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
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
    if (before === null || !before.isConnected) return;
    const active = document.activeElement;
    if (active === null || active === document.body || active === before) before.focus();
  }, [busy]);
  // The create this form last sent, as asked, and its command id: kept while
  // its outcome is unknown, so Save again on the same booking is the same
  // command (hallkeeper-web-8).
  const pendingCreateRef = useRef<{ readonly asked: string; readonly commandId: string } | null>(null);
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

  // The same gate the API applies to diary writes (DIARY_WRITE_ROLES): the
  // hallkeeper reads the diary but never edits it, so a read-only role is
  // never offered a control whose every path ends in a 403.
  const canWriteDiary = hasRole(DIARY_WRITE_ROLES, role);
  // Opening the plan writes nothing: whoever the planner admits may follow
  // the link (the dashboard's own rule for the Plan tab).
  const canOpenPlan = hasRole(PLANNER_ROLES, role);
  // Where a live hold's decision can move to (roadmap N3's Extend): a week
  // on, never past the day before its event; null when there is no later day.
  const extendTo = canWriteDiary && mode.kind === "edit" && decisionMs !== null && mode.booking.decisionAt !== null
    ? extendedDecisionMs(mode.booking.decisionAt, mode.booking.startsAt, nowMs) : null;

  useEffect(() => {
    if (canWriteDiary) titleRef.current?.focus();
    else closeRef.current?.focus();
  }, [canWriteDiary]);

  const transitions = useMemo(
    () => (mode.kind === "edit" ? allowedTransitionTargets(mode.booking.state, role) : []),
    [mode, role],
  );

  const isHold = form.kind === "hold";
  // A viewing (migration 0100) is a show-round: no hold's hygiene, no option
  // and no event, so no event type either.
  const isViewing = form.kind === "viewing";
  const place = followsLadder !== undefined && isHold ? formPlace(form, followsLadder) : null;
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

  function set<Key extends keyof DrawerForm>(key: Key, value: DrawerForm[Key]): void {
    setForm((previous) => {
      const next = { ...previous, [key]: value };
      const moved = key === "spaceId" || key === "startsAt" || key === "endsAt";
      return followsLadder !== undefined && !optionChosen && moved ? followLadder(next, followsLadder) : next;
    });
    if (key === "rank") setOptionChosen(true);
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
    // What the person wrote that the booking no longer has (confirmed or
    // ended elsewhere) is never sent: each is said, the latest words kept.
    const unsent = draftsNoLongerShown(draft, was, current.kind).map((field) => ({ field, written: draft[field] }));
    if (unsent.length > 0) {
      setNotSaved((previous) => [...previous.filter((line) => !unsent.some((next) => next.field === line.field)), ...unsent]);
    }
    setAsItStands(current);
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

  /** The refusal a failure is, when it is one over a change made elsewhere.
   *  Null for any other failure, which the caller says as before. */
  async function refusedOverChange(
    caught: unknown,
    seen: BookingSeen,
    setting: Parameters<typeof changedSinceSeen>[3],
  ): Promise<BookingChangedSinceSeen | null> {
    if (mode.kind !== "edit") return null;
    try {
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

  function failureMessage(caught: unknown): string {
    if (caught instanceof ApiError && caught.code === "INK_SLOT_TAKEN") return BOARD_COPY.undo.slotTaken;
    return caught instanceof ApiError ? caught.message : BOARD_COPY.drawer.saveFailed;
  }

  function failure(caught: unknown): void {
    setSubmitError(failureMessage(caught));
  }

  /** A next step that failed says so under its own buttons, not below the
   *  form it now sits above (roadmap N3). */
  function stepFailure(caught: unknown): void {
    setStepError(failureMessage(caught));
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
    if (!canWriteDiary) return;
    if (waitsForNoteChoice()) return;
    setSubmitError(null);
    if (mode.kind === "create") {
      const result = formToCreatePayload(form, venueId);
      if (!result.ok) {
        rejectWithVisibleErrors(result.fieldErrors);
        return;
      }
      setFieldErrors({});
      setBusy(true);
      const asked = JSON.stringify(result.payload);
      const previous = pendingCreateRef.current;
      const attempt = previous !== null && previous.asked === asked ? previous : { asked, commandId: crypto.randomUUID() };
      pendingCreateRef.current = attempt;
      createBooking(result.payload, attempt.commandId)
        .then((booking) => {
          pendingCreateRef.current = null;
          onSaved(BOARD_COPY.drawer.created(booking.title));
        })
        .catch((caught: unknown) => {
          if (refusedOutright(caught)) pendingCreateRef.current = null;
          failure(caught);
        })
        .finally(() => {
          setBusy(false);
        });
      return;
    }
    if (mode.kind === "convert" && isViewing) {
      const result = formToViewingPayload(form, mode.enquiry.id);
      if (!result.ok) {
        rejectWithVisibleErrors(result.fieldErrors);
        return;
      }
      setFieldErrors({});
      setBusy(true);
      bookViewing(result.payload)
        .then((booking) => {
          onSaved(BOARD_COPY.drawer.viewingBooked(booking.title));
        })
        .catch((caught: unknown) => {
          // The enquiry already has a viewing in that room at that start, and
          // this one differs: nothing was booked, what was typed stays.
          const already = viewingAlreadyBooked(caught);
          if (already === null) failure(caught);
          else setSubmitError(BOARD_COPY.drawer.viewingExists(already.stands === null ? null : bookingWhen(already.stands, nowMs)));
        })
        .finally(() => {
          setBusy(false);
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
      setBusy(true);
      convertEnquiry(result.payload)
        .then((booking) => {
          onSaved(BOARD_COPY.drawer.converted(booking.title));
        })
        .catch(failure)
        .finally(() => {
          setBusy(false);
        });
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
    setBusy(true);
    // Each field it changes says what the drawer showed of it, and a change
    // of a hold's details that it saw a hold.
    const seen = seenForSave(result.payload, mode.booking);
    // A next step asked in the drawer and not yet taken (an ending with its
    // reason, the step to provisional with its details) is not closed by the
    // save: the drawer stays open over the booking as saved, the question as
    // it was, so the step can be taken from it.
    const was = mode.booking;
    const stepAsked = ending !== null || promotion !== null;
    updateBookingAsSeen(was.id, { ...result.payload, seen })
      .then((booking) => {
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
      })
      .catch(async (caught: unknown) => {
        const refusal = await refusedOverChange(caught, seen, result.payload);
        const shown = refusal === null ? null : showAsItStands(refusal.booking);
        if (refusal === null || shown === null) {
          failure(caught);
          return;
        }
        // "Shown beside yours" only where something is.
        const said = BOARD_COPY.seen.notSaved(changedWhen(refusal.booking.updatedAt, nowMs));
        setSubmitError(shown.shownBeside ? `${said} ${BOARD_COPY.seen.shownBeside}` : said);
      })
      .finally(() => {
        setBusy(false);
      });
  }

  function runTransition(toState: BookingState): void {
    if (mode.kind !== "edit") return;
    if (waitsForNoteChoice()) return;
    if (waitsForUnsavedChanges()) return;
    if (toState === "hold" && mode.booking.kind === "prospect") {
      const place = ladderPlace?.(mode.booking.spaceId, Date.parse(mode.booking.startsAt), Date.parse(mode.booking.endsAt));
      setSubmitError(null);
      setStepError(null);
      setPromotionErrors({});
      const filled = initialPromotionForm(mode.booking, place?.kind === "read" ? place.rank : null);
      setPromotion(filled);
      setPromotionFilled({ form: filled, from: mode.booking });
      setPromotionElsewhere([]);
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
    setBusy(true);
    const moved = mode.booking;
    // Pressed on the standing, room and hours shown here.
    const seen = standingSeen(moved);
    transitionBooking(moved.id, toState, undefined, undefined, undefined, seen)
      .then(({ booking }) => {
        onSaved(BOARD_COPY.drawer.transitioned(booking.title, transitionLabel(toState, moved)), booking);
      })
      .catch(async (caught: unknown) => {
        const refusal = await refusedOverChange(caught, seen, {});
        if (refusal === null || showAsItStands(refusal.booking) === null) stepFailure(caught);
        else sayStepRefusal(BOARD_COPY.seen.notChanged(changedWhen(refusal.booking.updatedAt, nowMs)));
      })
      .finally(() => {
        setBusy(false);
      });
  }

  function extendDecision(): void {
    if (mode.kind !== "edit" || extendTo === null) return;
    if (waitsForNoteChoice()) return;
    if (waitsForUnsavedChanges()) return;
    const day = formatInlineDay(extendTo, nowMs);
    setStepError(null);
    setBusy(true);
    const change = { decisionAt: new Date(extendTo).toISOString() };
    // The decision date it saw, and the hold it was pressed on: its standing,
    // room, event and hours. A hold confirmed, moved or retimed elsewhere since
    // takes no date worked out from what this drawer showed.
    const seen = { ...seenForChange(change, mode.booking), ...standingSeen(mode.booking) };
    updateBookingAsSeen(mode.booking.id, { ...change, seen })
      .then((saved) => {
        onSaved(BOARD_COPY.drawer.extended(saved.title, day), saved);
      })
      .catch(async (caught: unknown) => {
        const refusal = await refusedOverChange(caught, seen, change);
        if (refusal === null || showAsItStands(refusal.booking) === null) stepFailure(caught);
        else sayStepRefusal(BOARD_COPY.seen.notChanged(changedWhen(refusal.booking.updatedAt, nowMs)));
      })
      .finally(() => {
        setBusy(false);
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
      return;
    }
    setPromotionErrors({});
    setBusy(true);
    // Only the details the person changed from what the question was filled
    // with go, so a colleague's newer words stand; each one says what the
    // drawer shows of it now.
    const filled = promotionFilled ?? { form: promotion, from: mode.booking };
    const hold = changedHoldDetails(result.hold, promotion, filled.form, filled.from);
    const seen = promotionSeen(hold, mode.booking);
    transitionBooking(mode.booking.id, "hold", undefined, hold, undefined, seen)
      .then(({ booking }) => {
        onSaved(BOARD_COPY.promotion.done(booking.title, BOARD_COPY.decisions.option(booking.rank, booking.jointFlag)), booking);
      })
      .catch(async (caught: unknown) => {
        const refusal = await refusedOverChange(caught, seen, hold);
        if (refusal === null) {
          // What was typed stays; the failure is said beside it.
          setPromotionErrors({ form: caught instanceof ApiError ? caught.message : BOARD_COPY.drawer.saveFailed });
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
        const place = ladderPlace?.(shown.current.spaceId, Date.parse(shown.current.startsAt), Date.parse(shown.current.endsAt));
        const newer = initialPromotionForm(shown.current, place?.kind === "read" ? place.rank : null);
        const rebased = rebasePromotionForm(asked, filled.form, newer, shown.current, promotionElsewhereNowRef.current);
        setPromotion(rebased.form);
        setPromotionFilled({ form: newer, from: shown.current });
        setPromotionElsewhere(rebased.contested);
        setPromotionErrors({ form: said });
      })
      .finally(() => {
        setBusy(false);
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
    setBusy(true);
    // Pressed on the standing, room and hours shown here.
    const seen = standingSeen(mode.booking);
    transitionBooking(mode.booking.id, toState, note, undefined, reason ?? undefined, seen)
      .then(({ booking, promotedToFirst }) => {
        // The closing line says who now stands first: from the API's own
        // resequence when a hold left. A confirmed booking leaving moves no
        // hold's rank, so its 1st option is the one the board already had.
        const done = BOARD_COPY.ending.done[toState](booking.title);
        const ladder = ladderRead ? ladderAfterExit(mode.booking, contested) : null;
        if (promotedToFirst.length > 0) onSaved(`${done} ${BOARD_COPY.ending.nowFirst(promotedToFirst.map((hold) => hold.title))}`, booking);
        else if (ladder?.kind === "free") onSaved(`${done} ${BOARD_COPY.ending.nowFree(ladder.titles)}`, booking);
        else onSaved(done, booking);
      })
      .catch(async (caught: unknown) => {
        const refusal = await refusedOverChange(caught, seen, {});
        if (refusal === null || showAsItStands(refusal.booking) === null) {
          // The reason typed so far stays; the failure is said beside it.
          setEndingError(caught instanceof ApiError ? caught.message : BOARD_COPY.drawer.saveFailed);
          return;
        }
        const said = BOARD_COPY.seen.notChanged(changedWhen(refusal.booking.updatedAt, nowMs));
        if (!allowedTransitionTargets(refusal.booking.state, role).includes(toState)) {
          // It can no longer end this way: the question steps back, and the
          // change is said there. The reason typed stays for another, and is
          // said too, as the question that showed it has gone.
          setEnding(null);
          if (note !== undefined) {
            const reason: NotSavedLine = { field: "reason", written: note };
            setNotSaved((previous) => [...previous.filter((line) => line.field !== "reason"), reason]);
          }
          sayStepRefusal(said);
          return;
        }
        // The question stands over the booking as it is now, shown above.
        setEndingError(said);
      })
      .finally(() => {
        setBusy(false);
      });
  }

  function onKeyDown(event: ReactKeyboardEvent<HTMLElement>): void {
    if (event.key === "Escape") {
      event.preventDefault();
      // Same rule as the Cancel button: while a save is in flight the drawer
      // stays put, so its outcome always lands somewhere visible (review P2).
      if (busy) return;
      // A confirmation open inside the drawer steps back first.
      if (ending !== null) keepBooking();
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
          {notSavedWords(line, nowMs)}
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

  function fieldError(key: string): ReactElement | null {
    const message = fieldErrors[key];
    if (message === undefined) return null;
    return (
      <span className="diary-field-error" id={`diary-field-${key}-error`} role="alert">
        {message}
      </span>
    );
  }

  return (
    <aside
      ref={drawerRef}
      className="diary-drawer"
      role="dialog"
      aria-label={drawerTitle(mode, form.kind)}
      aria-busy={busy}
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
          {statedGuestCount(mode.booking.guestCount) === null ? null : <>
            <dt>{BOARD_COPY.drawer.guestsLabel}</dt>
            <dd>{String(statedGuestCount(mode.booking.guestCount))}</dd>
          </>}
        </dl>
      </section> : null}
      {!canWriteDiary ? <p className="diary-drawer-note">Read-only booking details. A venue coordinator can make changes.</p> : null}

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
            {ladderPlace === undefined ? null : (
              <p className="diary-drawer-note">
                {ladderNote(
                  ladderPlace(mode.booking.spaceId, Date.parse(mode.booking.startsAt), Date.parse(mode.booking.endsAt)),
                  rooms.find((room) => room.id === mode.booking.spaceId)?.name ?? BOARD_COPY.drawer.fields.room,
                )}
              </p>
            )}
            <div className="diary-field-row">
              <label className="diary-field">
                {BOARD_COPY.drawer.fields.rank}
                <input
                  ref={promotionFirstRef}
                  type="number"
                  min={1}
                  value={promotion.rank}
                  disabled={busy}
                  aria-invalid={promotionErrors["rank"] !== undefined}
                  onChange={(event) => { const rank = event.target.value; setPromotion((previous) => (previous === null ? previous : { ...previous, rank })); }}
                />
                {promotionErrors["rank"] !== undefined ? <span className="diary-field-error">{promotionErrors["rank"]}</span> : null}
                {promotionSavedElsewhere("rank")}
              </label>
              <label className="diary-field">
                {BOARD_COPY.drawer.fields.decisionAt}
                <input
                  type="datetime-local"
                  value={promotion.decisionAt}
                  disabled={busy}
                  aria-invalid={promotionErrors["decisionAt"] !== undefined}
                  onChange={(event) => { const decisionAt = event.target.value; setPromotion((previous) => (previous === null ? previous : { ...previous, decisionAt })); }}
                />
                {promotionErrors["decisionAt"] !== undefined ? <span className="diary-field-error">{promotionErrors["decisionAt"]}</span> : null}
                {promotionSavedElsewhere("decisionAt")}
              </label>
            </div>
            <label className="diary-field">
              {BOARD_COPY.drawer.fields.nextAction}
              <input
                type="text"
                value={promotion.nextAction}
                disabled={busy}
                aria-invalid={promotionErrors["nextAction"] !== undefined}
                onChange={(event) => { const nextAction = event.target.value; setPromotion((previous) => (previous === null ? previous : { ...previous, nextAction })); }}
              />
              {promotionErrors["nextAction"] !== undefined ? <span className="diary-field-error">{promotionErrors["nextAction"]}</span> : null}
              {promotionSavedElsewhere("nextAction")}
            </label>
            <label className="diary-field">
              {BOARD_COPY.drawer.fields.nextActionDueAt}
              <input
                type="datetime-local"
                value={promotion.nextActionDueAt}
                disabled={busy}
                aria-invalid={promotionErrors["nextActionDueAt"] !== undefined}
                onChange={(event) => { const nextActionDueAt = event.target.value; setPromotion((previous) => (previous === null ? previous : { ...previous, nextActionDueAt })); }}
              />
              {promotionErrors["nextActionDueAt"] !== undefined ? <span className="diary-field-error">{promotionErrors["nextActionDueAt"]}</span> : null}
              {promotionSavedElsewhere("nextActionDueAt")}
            </label>
            <div className="diary-drawer-actions">
              <button type="button" className="diary-button is-primary" onClick={confirmPromotion} disabled={busy} aria-busy={busy}>
                {busy ? BOARD_COPY.promotion.saving : BOARD_COPY.promotion.confirm}
              </button>
              <button type="button" className="diary-button" onClick={keepAsInterest} disabled={busy}>
                {BOARD_COPY.promotion.keep}
              </button>
            </div>
            {promotionErrors["form"] !== undefined ? <p className="diary-drawer-error" role="alert">{promotionErrors["form"]}</p> : null}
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
            <p className="diary-consequence-line">{endingConsequence(mode.booking, rooms, contested, ladderRead)}</p>
            {ending === "lost" ? (
              <label className="diary-field">
                {BOARD_COPY.ending.lostReason.label}
                <select
                  ref={lostReasonRef}
                  value={lostReason ?? ""}
                  disabled={busy}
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
                disabled={busy}
                onChange={(event) => { setEndingNote(event.target.value); }}
              />
            </label>
            <div className="diary-drawer-actions">
              <button type="button" className="diary-button is-primary" onClick={confirmEnding} disabled={busy} aria-busy={busy}>
                {busy ? BOARD_COPY.ending.saving[ending]
                  : ending === "cancelled" && mode.booking.kind === "viewing" ? BOARD_COPY.ending.cancelViewing
                    : BOARD_COPY.ending.confirm[ending]}
              </button>
              <button type="button" className="diary-button" onClick={keepBooking} disabled={busy}>
                {BOARD_COPY.ending.keep}
              </button>
            </div>
            {endingError !== null ? <p className="diary-drawer-error" role="alert">{endingError}</p> : null}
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
                  disabled={busy}
                >
                  {/* "…": this one asks first. */}
                  {transitionLabel(target, mode.kind === "edit" ? mode.booking : null)}{isEndingTransition(target) || (target === "hold" && mode.kind === "edit" && mode.booking.kind === "prospect") ? "…" : ""}
                </button>
                {/* Confirm, Extend, Release: the day it moves to is on the
                    button, so it needs no question of its own. */}
                {extendTo !== null && (target === "ink" || (index === 0 && !transitions.includes("ink"))) ? (
                  <button type="button" className="diary-button" onClick={extendDecision} disabled={busy}>
                    {BOARD_COPY.drawer.extendTo(formatInlineDay(extendTo, nowMs))}
                  </button>
                ) : null}
              </Fragment>
            ))}
          </div>
          {stepRefusal}
          {stepWaitLine}
        </div>
      ) : null}
      {/* A step refused over a booking ended elsewhere leaves it no next step
          to sit under: what was refused, and every line of what was not
          saved, still stand here, where the next step stood. */}
      {mode.kind === "edit" && transitions.length === 0 && stepError !== null ? (
        <div className="diary-drawer-transitions">{stepRefusal}</div>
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
        <fieldset className="diary-form-fields" disabled={!canWriteDiary || busy}>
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
            <div className="diary-field-row">
              <label className="diary-field">
                {BOARD_COPY.drawer.fields.rank}
                <input
                  type="number"
                  min={1}
                  value={form.rank}
                  onChange={onText("rank")}
                  aria-invalid={fieldErrors["rank"] !== undefined}
                  aria-describedby={place === null ? undefined : ladderNoteId}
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
            {place !== null ? (
              <p id={ladderNoteId} className="diary-drawer-note diary-ladder-note">
                {ladderNote(place, rooms.find((room) => room.id === form.spaceId)?.name ?? BOARD_COPY.drawer.fields.room)}
              </p>
            ) : null}
            <label className="diary-field">
              {BOARD_COPY.drawer.fields.decisionAt}
              <input
                type="datetime-local"
                value={form.decisionAt}
                onChange={onText("decisionAt")}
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
        {submitError !== null ? (
          <p className="diary-drawer-error" role="alert">
            {submitError}
          </p>
        ) : null}
        {stepError === null ? notSavedLines : null}

        <div className="diary-drawer-actions">
          {canWriteDiary ? <button type="submit" className="diary-button is-primary" disabled={busy}>
            {mode.kind === "convert" && isViewing ? BOARD_COPY.drawer.submit.viewing : BOARD_COPY.drawer.submit[mode.kind]}
          </button> : null}
          <button type="button" className="diary-button" onClick={onClose} disabled={busy}>
            {BOARD_COPY.drawer.cancel}
          </button>
        </div>
      </form>

      {/* The plan is the booking's event (the bind, migration 0090): a
          provisional or confirmed date always has one, made with it, so the
          link simply opens it. Interest only gets its event once it is made
          provisional or confirmed; a house block never has a plan. */}
      {mode.kind === "edit" && canOpenPlan && (mode.booking.eventId !== null || mode.booking.kind === "prospect") ? (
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

    </aside>
  );
}
