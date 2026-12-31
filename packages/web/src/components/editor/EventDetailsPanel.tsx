import { type MouseEvent, useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { ActivityIndicator, ActivityStatus } from "../shared/Activity.js";
import { useEscapeToClose, useFocusTrap } from "../../lib/use-focus-trap.js";
import type {
  AccessibilityRequirements,
  DietarySummary,
  DoorEvent,
  DoorEventType,
  DoorSchedule,
  DoorScheduleEntry,
  EventInstructions,
  PhaseDeadline,
  ProcedureBriefing,
  ProtectedPremises,
  ProtectionProcedure,
  ReadInstructions,
  SetupPhase,
  UnreadInstruction,
  Zone,
} from "@omnitwin/types";
import {
  DOOR_EVENT_TYPES,
  PHASE_METADATA,
  PROCEDURE_NOTE_MAX,
  PROTECTION_PROCEDURES,
  PROTECTION_PROCEDURE_COPY,
  SETUP_PHASES,
  ZONES,
  emptyAccessibilityRequirements,
  emptyDietarySummary,
  emptyDoorSchedule,
  emptyEventInstructions,
  isClientSideRole,
  normalizeProtectedPremises,
  redactAllergyNote,
} from "@omnitwin/types";
import { useEditorStore } from "../../stores/editor-store.js";
import { useAuthStore } from "../../stores/auth-store.js";
import { useLayoutTimelinePreviewStore } from "../../stores/layout-timeline-preview-store.js";
import { isLayoutTimelineMutationLocked } from "../../lib/layout-timeline-preview-lock.js";
import { cutToLength } from "../../lib/whole-characters.js";
import { useVenueClock } from "../../pages/hallkeeper/lib/use-venue-timezone.js";
import { deviceZone, zoneNote } from "../hallkeeper/sheet-facts.js";
import { logPlannerAction } from "../../stores/planner-action-log.js";
import { patchConfigMetadata, getConfig } from "../../api/configurations.js";
import { ApiError, plainFailureWords, reachedButUnread, withoutAnotherGo } from "../../api/client.js";
import {
  listRememberedDietaryNotes,
  rememberDietaryNote,
  removeRememberedDietaryNote,
} from "../../api/dietary-memory.js";
import {
  MEMORY_OFF,
  memoryChoiceChanged,
  memoryStepOnSave,
  rememberedForVenue,
  shouldPrefill,
  startsTicked,
  type DietaryMemoryState,
  type MemoryStatus,
  type MemoryStep,
} from "../../lib/dietary-memory.js";
import {
  allergyNoteIn,
  detailsIn,
  detailsSaved,
  instructionsConflictOf,
  instructionsConflictWords,
  putBackWords,
  savedValuesTakenWords,
  type InstructionsCollision,
  type InstructionsConflict,
} from "../../lib/event-details-conflict.js";
import { saveFailureWords } from "../../lib/event-details-save-failure.js";
import {
  SECTION_TITLES,
  draftWithSaved,
  openedWithSaved,
  savedFields,
  sectionTitlesOf,
  stillCollides,
  type SectionKey,
} from "../../lib/event-details-saved-values.js";
import { layoutReading, putBackSince, type LayoutReading } from "../../lib/event-details-put-back.js";
import { forgetDetails, keepDetails, keptDetails, settleKeptDetails, useDetailsWaiting, type DetailsOf, type KeptDetails } from "../../lib/event-details-kept.js";
import { KEPT_AFTER_THE_EVENT, keptForALaterDate, keptWithoutAnEvent } from "../../lib/allergy-note-kept.js";
import { NEW_DEADLINE, NEW_DOOR, NEW_DOOR_EVENT, draftNotes, whySaveWaits, withoutWhatIsBlank } from "../../lib/event-details-draft.js";
import { NO_WHOLE_TIME, isWholeTime, venueClockOf } from "../../lib/event-details-times.js";
import { deadlineName, doorName, doorTimeName } from "../../lib/event-details-names.js";
import { DIETARY_FIELDS } from "../../lib/event-details-dietary-total.js";
import { MOST_DEADLINES, MOST_DOORS, MOST_DOOR_TIMES, isPartOf, lastRemoved, removalMark, sectionOf, takeOff, type Removal, type Removed } from "../../lib/event-details-undo.js";
import { useRowKeys } from "../../lib/row-keys.js";
import { hidesWhatWasSent, unreadOutcome, unreadToReplace, unreadWords } from "../../lib/event-details-unread.js";
import {
  UNANSWERED_SAVE_MAY_LAND_MS,
  openedAfterUnanswered,
  openedFor,
  saveMayBeStored,
  unsettledApartFrom,
  type CheckedSave,
  type UnansweredSave,
  type Unsettled,
} from "../../lib/event-details-unanswered-save.js";
import { RememberDietaryNote } from "./RememberDietaryNote.js";
import { EventDetailsCloseQuestion } from "./EventDetailsCloseQuestion.js";
import { EventDetailsLeavingGuard } from "./EventDetailsLeavingGuard.js";
import { EventDetailsConflictNotice } from "./EventDetailsConflictNotice.js";
import { EventDetailsSignedOut } from "./EventDetailsSignedOut.js";
import { ERROR_INK, fieldNotes, goldNoteStyle, type FieldNote, type FieldNotes } from "./EventDetailsFieldNotes.js";
import { EventDetailsDietaryTotal } from "./EventDetailsDietaryTotal.js";
import { EventDetailsTakenOff } from "./EventDetailsTakenOff.js";
import { EventDetailsTimeField } from "./EventDetailsTimeField.js";
import { INK, sheetLook, SIZE } from "./event-details-look.js";
import { BACK_TO_THE_PLAN, DetailsPageHeader, FieldsOfTheSheet, NothingRecorded, READING_THE_DETAILS, ToChange, useOnlyToRead, useSheetIsFor, type SheetIsFor } from "./EventDetailsOnItsPage.js";
import "./EventDetailsPanel.css";

// ---------------------------------------------------------------------------
// EventDetailsPanel — modal-style drawer for event-level instructions.
//
// The planner fills this out once per configuration:
//   - Special instructions (free-form block, prominently surfaced)
//   - Day-of contact (name, role, phone, email)
//   - Access / load-in notes
//   - Optional per-phase deadlines
//
// Persists to configurations.metadata.instructions via the auth PATCH
// endpoint. Passing null clears all instructions.
//
// The panel is only usable for claimed configs (isPublicPreview=false).
// Unclaimed public-preview configs cannot authenticate against the PATCH
// endpoint, so the panel renders a "Sign in to save" hint instead of
// opening the form — this avoids a silent 401 after the planner writes
// a long special-instructions block.
// ---------------------------------------------------------------------------

/** A close that has not happened yet, and the draft it was asked for over. */
interface CloseAsked {
  /** Asking whether to save first, or waiting for a save's answer. */
  readonly how: "asking" | "saving";
  readonly draft: EventInstructions;
  /** Asked because the person is leaving the planner (EventDetailsLeavingGuard), not closing the sheet. */
  readonly leaving: boolean;
}

/**
 * A save refused over a change made since the sheet opened (T-935), or not
 * sent, since the layout shows that a colleague may have put a field back after
 * a save with no answer (`putBack`, T-1016).
 */
interface RefusedSave {
  readonly refusal: InstructionsConflict;
  readonly putBack?: boolean;
  /** The instructions that save sent. */
  readonly sent: EventInstructions;
  /** It was sent over an earlier refusal, and the layout had changed again by then. */
  readonly again: boolean;
}

/** The layout the sheet is for, where it is a page of its own (pages/PlanDetailsPage.tsx) and not over the planner's open one. */
export interface DetailsPageLayout {
  readonly configId: string;
  readonly venueId: string;
  /** Null where nobody has named it. */
  readonly name: string | null;
  /** The guests its plan is for; null where the plan does not say. */
  readonly guests: number | null;
  /** Why its details can only be read now, in words; null where they can be changed. */
  readonly onlyToRead: string | null;
  /** This sheet stands in the place of another that the page had up. */
  readonly isInAnothersPlace: boolean;
  /** When the words of that other one were saved, where it went as they were. */
  readonly savedAt: Date | null;
  /** The plan has taken a save. Told before the sheet calls the words saved: what they were waiting for is over by then. */
  readonly onSaved: (at: Date) => void;
}

export interface EventDetailsPanelProps {
  readonly open: boolean;
  /** The sheet has closed. `held`: over a move of the person's own that waited for it (EventDetailsLeavingGuard), and goes on now. */
  readonly onClose: (held: boolean) => void;
  readonly page?: DetailsPageLayout;
}

export function EventDetailsPanel({ open, onClose, page }: EventDetailsPanelProps): React.ReactElement | null {
  // T-615: the sheet declared aria-modal but had neither a focus trap nor an
  // Escape key — Tab walked out into the planner behind it and the only way
  // out for a keyboard user was to Tab all the way round to the close button.
  // The trap is gated on `open` so the hook is inert while the sheet is not
  // mounted-and-visible, and its cleanup returns focus to the control that
  // opened it. Escape closes as Close does (requestClose, below).
  const openInPlanner = useEditorStore((s) => s.configId);
  const configId = page?.configId ?? openInPlanner;
  const isPreviewInPlanner = useEditorStore((s) => s.isPublicPreview);
  const isPublicPreview = page === undefined && isPreviewInPlanner;
  // A page of its own is one layout's as long as it stands; the planner under the sheet can open another.
  const isStillFor = (id: string): boolean => page !== undefined || useEditorStore.getState().configId === id;
  const isFor: SheetIsFor = page === undefined ? "layout" : "plan";
  // Every time on the sheet is by the venue's clock, whoever has it open and wherever they are (T-1016).
  const venueInPlanner = useEditorStore((s) => s.venueId);
  const venueId = page?.venueId ?? venueInPlanner;
  const timeZone = venueClockOf(useVenueClock(open ? venueId : null).timeZone);
  // The planner's preview of a day, and its log of what was done to its open plan, are no business of a page of its own.
  const isPreviewing = useLayoutTimelinePreviewStore((state) => state.mode !== "inactive");
  const timelinePreviewActive = page === undefined && isPreviewing;
  const isHeldByPreview = (): boolean => page === undefined && isLayoutTimelineMutationLocked();
  const logSave = (sent: EventInstructions, over: EventInstructions): void => {
    if (page !== undefined) return;
    logPlannerAction({
      intent: "event.details.update",
      tool: "event-details",
      // The guests' allergy note is never logged, only that the
      // details changed (people-privacy-3). The PATCH carried it.
      payload: redactAllergyNote({ instructions: sent }),
      inverse: redactAllergyNote({ instructions: over }),
    });
  };
  // `state === null` means "not hydrated yet" — distinct from
  // `emptyEventInstructions()` which represents a real saved-empty blob.
  // Holding null until the GET resolves prevents a mid-load Save from
  // wiping real data on the server (the form is hidden while null).
  const [state, setState] = useState<EventInstructions | null>(null);
  // The draft as last shown, for a save that lands to tell whether anything
  // was typed while it was on its way.
  const shownRef = useRef<EventInstructions | null>(null);
  useLayoutEffect(() => { shownRef.current = state; }, [state]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A save refused because a field it changed was changed elsewhere since the
  // sheet opened (T-935): nothing was saved, and the person chooses what next.
  const [conflict, setConflict] = useState<RefusedSave | null>(null);
  // A save that ended without an answer, until the layout has been read to see
  // whether it was stored (T-935). Meanwhile nothing on the sheet can be called
  // saved. `checking`: the next save waits for the time in which it could still
  // land to pass, and reads the layout again then.
  const [unanswered, setUnanswered] = useState<UnansweredSave | null>(null);
  const [checking, setChecking] = useState(false);
  // A save on its way, as it would stand if its answer never came: what is kept of the sheet (below) says so.
  const [sending, setSending] = useState<UnansweredSave | null>(null);
  // The draft the saved values were just put into, and the sections they are in: said until something is typed or saved.
  const [taken, setTaken] = useState<{ readonly draft: EventInstructions; readonly titles: readonly string[] } | null>(null);
  // A load that failed keeps `state` null, so the form stays hidden and Save
  // stays blocked: there is no opening copy to save from, and a blank form
  // would pass for what the layout holds. The
  // failure is kept, for its layout, until a load succeeds, so the alert and
  // its Try again button stay where the focus is while a retry runs.
  const [loadError, setLoadError] = useState<{ readonly configId: string; readonly reason: string } | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  // Closing over changes that are not saved asks first, in the footer, and a
  // close asked for while a save is on its way waits for its answer (T-881).
  // `closing`, below, says whether it still stands.
  const [closeAsked, setCloseAsked] = useState<CloseAsked | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const saveButtonRef = useRef<HTMLButtonElement>(null);
  const formRef = useRef<HTMLDivElement>(null);
  const noticeRef = useRef<HTMLDivElement>(null);
  const firstAnswerRef = useRef<HTMLButtonElement>(null);
  // Whether the sheet is still in the page: a save's time limit is for someone waiting at it.
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);
  // The draft as this sheet filled it in from the remembered allergy note;
  // null when it filled in nothing.
  const [filledIn, setFilledIn] = useState<EventInstructions | null>(null);
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  // The draft on show when a save landed: that it did is said once, until something more is typed or saved.
  const [landed, setLanded] = useState<EventInstructions | null>(null);
  // What was taken off this sheet since its last save, each to be put back as it was (T-1029).
  const [removals, setRemovals] = useState<readonly Removal[]>([]);
  // When something was last taken off, or put back, and what. The second press of a double press lands on what stands there
  // now, and is not taken for a press of its own: after a removal on an Undo, and after an Undo on the thing that came
  // back, or a part of it. A press on anything else is meant, however soon it comes.
  const pressedRef = useRef<{ readonly takenOff: boolean; readonly what: Removed; readonly at: number } | null>(null);
  const pressedJustNow = (): typeof pressedRef.current => (pressedRef.current !== null && performance.now() - pressedRef.current.at < DOUBLE_PRESS_MS ? pressedRef.current : null);
  // Where the keyboard goes when what it was on has just gone from the page: the first of these that is in the form.
  const goToRef = useRef<readonly string[]>([]);
  useLayoutEffect(() => {
    const to = goToRef.current;
    goToRef.current = [];
    to.map((one) => formRef.current?.querySelector<HTMLElement>(one)).find((one) => one instanceof HTMLElement)?.focus();
  }, [state, removals]);
  // What the sheet's edits are made from: the layout as it was read at
  // hydration, then each copy this sheet saved or took from a save's answer. A
  // save sends it, and the API takes only what differs from it for this
  // person's change (T-935), so a refused or failed save never moves it. It is
  // also the action log's inverse (G4): what the sheet stood on before the save.
  const serverStateRef = useRef<EventInstructions | null>(null);
  // Fields a save with no answer changed that it cannot be known to have settled (T-935):
  // a save is merged from serverStateRef with each of these holding whichever of
  // the person's two values the draft does not show (openedFor). Emptied when a
  // save lands or the sheet is filled afresh.
  const unsettledRef = useRef<readonly Unsettled[]>([]);
  // The fields of that copy that are stored but can't be shown (T-1016): blank here, named in their section, and left as they
  // are stored by a save that puts nothing in their place.
  const [unread, setUnread] = useState<readonly UnreadInstruction[]>([]);
  // The layout as it was last read, or as a save's answer gave it: what a reading after a save with no answer is held
  // against, to tell a field a colleague has put back from one that save never reached (T-1016).
  const readingRef = useRef<LayoutReading | null>(null);
  // The client's remembered allergy note ("ask once, then remember"). Off
  // unless the signed-in account is a client's and this is their own layout.
  const [memory, setMemory] = useState<DietaryMemoryState>(MEMORY_OFF);
  const userId = useAuthStore((s) => s.user?.id ?? null);
  const userRole = useAuthStore((s) => s.user?.role ?? null);
  // What is typed is kept under its person and its layout while the page lives, for a sheet that goes without having asked
  // (event-details-kept.ts). Whose the draft on the sheet is: null while there is none, so that nothing is ever kept under,
  // or forgotten for, anybody else.
  const heldForRef = useRef<DetailsOf | null>(null);
  const waiting = useDetailsWaiting(configId, userId);
  // Nobody is signed in, and something typed here waits for whoever typed it.
  const signedOutWith = userId === null ? waiting : null;
  const waitsSignedOut = signedOutWith !== null;
  // The draft came back from there, and has not been saved since.
  const [cameBack, setCameBack] = useState(false);

  // On a page that can only be read, what stands is what the venue was told: no remembered note is filled in or offered.
  const isOnlyReadRef = useRef(false);
  useLayoutEffect(() => { isOnlyReadRef.current = page !== undefined && page.onlyToRead !== null; }, [page]);

  // Load current metadata once when the panel opens. We hit the auth
  // GET endpoint rather than reading from the editor store because the
  // editor store deliberately only tracks placed-object state — config
  // metadata is a separate concern, independently versioned.
  useEffect(() => {
    if (!open || configId === null) return;
    heldForRef.current = null;
    setCameBack(false);
    setFilledIn(null);
    setMemory(MEMORY_OFF);
    if (isPublicPreview) {
      // Public-preview configs aren't reachable via the auth endpoints.
      // Render the sign-in affordance instead of attempting a load.
      setState(null);
      setLoading(false);
      return;
    }
    // Use a mutable property on a captured object so TS doesn't narrow
    // the cancellation flag to `false` inside the async closure.
    const guard = { cancelled: false };
    setLoading(true);
    setError(null);
    setConflict(null);
    setUnanswered(null);
    setTaken(null);
    setSavedAt(null);
    setLanded(null);
    setRemovals([]);
    setState(null);
    if (waitsSignedOut) {
      // Said in the sheet's place (EventDetailsSignedOut), and nothing is read: nobody here may read it. A save still on
      // its way is no longer this sheet's.
      serverStateRef.current = null;
      setLoading(false);
      setLoadError(null);
      return;
    }
    // A client's remembered notes load beside the layout. Failing to load
    // them never stops the layout opening: the box then starts unticked.
    const isCancelled = (): boolean => guard.cancelled;
    const clientSide = userId !== null && userRole !== null && isClientSideRole(userRole) && !isOnlyReadRef.current;
    const rememberedNotes = clientSide
      ? listRememberedDietaryNotes().then((notes) => notes, () => null)
      : Promise.resolve(null);
    void (async () => {
      try {
        const config = await getConfig(configId);
        if (guard.cancelled) return;
        // Narrow the unknown metadata blob at the point we actually
        // consume it. The response-schema uses z.unknown() so the
        // JSONB survives Zod strip-mode; here is where its event details
        // are read, field by field: one that does not read costs nobody the
        // rest (T-1016). Anything else in the metadata is not this sheet's.
        const details = detailsIn(config.metadata) ?? null;
        const loaded = details?.instructions;

        readingRef.current = layoutReading(config, details ?? { instructions: emptyEventInstructions(), unread: [] });

        // Only the client's own layout offers the box: nobody agrees on
        // someone else's behalf.
        const eligible = clientSide && config.userId === userId;
        const notes = eligible ? await rememberedNotes : null;
        // Read through a call: the check above narrowed the property, and
        // the sheet may have closed while the notes were loading.
        if (isCancelled()) return;
        const memoryStatus: MemoryStatus = !eligible ? "off" : notes === null ? "error" : "ready";
        const remembered = notes === null ? null : rememberedForVenue(notes, config.venueId);
        // A layout with no event details saved yet is the next event: its
        // allergy note is filled in from the remembered one, unsaved until
        // the client saves.
        const prefilling = eligible && shouldPrefill(remembered, loaded !== undefined);

        const whose = userId === null ? null : { person: userId, identity: useAuthStore.getState().accessIdentity, configId };
        const kept = whose === null ? null : keptDetails(whose);
        const back = kept !== null && !isOnTheLayout(kept, loaded ?? emptyEventInstructions()) ? kept : null;
        heldForRef.current = whose;
        setUnread(details?.unread ?? []);
        if (back !== null) {
          // As if the sheet had stayed open: a save is merged from the copy this was typed over, so what a colleague has
          // saved since is kept, or asked about (T-935).
          serverStateRef.current = back.opened;
          unsettledRef.current = back.unsettled;
          readingRef.current = back.reading;
          setUnread(back.unread);
          setUnanswered(back.unanswered);
          setState(back.draft);
          setCameBack(true);
        } else if (loaded !== undefined) {
          serverStateRef.current = loaded;
          unsettledRef.current = [];
          setState(loaded);
        } else {
          serverStateRef.current = emptyEventInstructions();
          unsettledRef.current = [];
          const filled = prefilling && remembered !== null
            ? { ...emptyEventInstructions(), dietary: { ...emptyDietarySummary(), otherAllergies: remembered.otherAllergies } }
            : null;
          setFilledIn(filled);
          setState(filled ?? emptyEventInstructions());
        }
        if (memoryStatus !== "off") {
          const ticked = startsTicked(remembered, loaded?.dietary?.otherAllergies ?? "", prefilling);
          setMemory({
            status: memoryStatus, remembered, initiallyTicked: ticked,
            ticked: back?.ticked ?? ticked, prefilled: back?.prefilled ?? prefilling,
          });
        }
        setLoadError(null);
      } catch (err) {
        if (guard.cancelled) return;
        // Server truth is unknown here, so there is nothing safe to edit:
        // `state` stays null until a load succeeds.
        setLoadError({ configId, reason: err instanceof Error ? err.message : "" });
      } finally {
        if (!guard.cancelled) setLoading(false);
      }
    })();
    return () => { guard.cancelled = true; };
  }, [open, configId, isPublicPreview, userId, userRole, waitsSignedOut, loadAttempt]);

  // A close belongs to the draft it was asked for over. Going on with the
  // sheet calls it off, whether it was asking or waiting: a question that came
  // up mid-word would take the keyboard, and the next space would answer it.
  // So does another layout's sheet taking this one's place. (The "remember"
  // box is not part of the draft: setRememberTicked calls the close off.)
  const closing = closeAsked !== null && closeAsked.draft === state ? closeAsked.how : null;
  const askToClose = (how: CloseAsked["how"], leaving = false): void => { if (state !== null) setCloseAsked({ how, draft: state, leaving }); };
  // The question, or the wait for a save, is about leaving the planner (EventDetailsLeavingGuard).
  const leavingAsked = closing !== null && closeAsked?.leaving === true;
  // A timeline preview puts the sheet out of sight, with its words kept. A leaving that must be asked about brings it
  // back for the question: going without one would lose the words.
  const hidden = !open || (timelinePreviewActive && !leavingAsked);
  // Nothing is saved while the room's timeline is previewed (handleSave returns): the question then offers no saving,
  // and says why, instead of a Save and leave that does nothing.
  const savingLocked = timelinePreviewActive || isHeldByPreview();
  // Tab is held inside the sheet only while it is on the page: a trap that outlived it (kept for a preview) would hold
  // Tab for a sheet that is gone, and could not reach the answers of the question that brings it back.
  const dialogRef = useFocusTrap<HTMLDivElement>(!hidden && page === undefined);

  const notesId = useId();
  // Said once the field is left: under somebody still typing their first letters it would only be in the way.
  const [emailInHand, setEmailInHand] = useState(false);
  const allergyNote = state?.dietary?.otherAllergies ?? "";

  // Edits not yet saved: the draft, as it would be sent, differs from what
  // the server holds (both keep emptyEventInstructions()'s key order), or the
  // client changed the "remember" box so that saving would do something about
  // it, or a day-of contact has something in it but no name yet, which the
  // draft as sent leaves out. A click beside the sheet then leaves it open;
  // Close, × and Escape ask first (T-881). Every one of them used to discard
  // the edits silently.
  const draftAsSent = state === null ? null : normalizeForSave(state, serverStateRef.current);
  const opened = serverStateRef.current === null || draftAsSent === null
    ? serverStateRef.current
    : openedFor(serverStateRef.current, unsettledRef.current, draftAsSent);
  const unsaved = state !== null && opened !== null
    && (JSON.stringify(draftAsSent) !== JSON.stringify(opened)
      || (memoryChoiceChanged(memory, allergyNote) && configId !== null && memoryStepOnSave(memory, allergyNote, configId) !== "none")
      || contactWaitsForName(state.dayOfContact));
  // What the sheet's own Close, a click beside it and its footer go by: edits not
  // yet saved, or a save that had no answer and so may not be stored (T-935).
  // Kept apart from `unsaved`, which keeps its own meaning.
  const unsavedOrUnknown = unsaved || unanswered !== null;

  // What a save of the draft as it stands would still collide over. A field
  // the person has put back, or typed the saved words into, is settled; with
  // none left the notice goes, and Save is the way on again. `opened` is what
  // that save is merged from, which a field a lost save left unsettled keeps
  // asked about, whatever the person types there (T-935).
  const collisions = conflict === null || draftAsSent === null || opened === null
    ? []
    : conflict.refusal.collisions.filter((one) => stillCollides(one, opened, draftAsSent));
  const collided = conflict === null || state === null || opened === null ? [] : savedFields(collisions, opened, conflict.sent, withoutWhatIsBlank(state, serverStateRef.current), timeZone);
  // While a save of the person's answer has had no answer itself, what the layout holds there is not known: the notice gives
  // way to that failure, and to Save, which reads the layout first.
  const choosing = open && collided.length > 0 && unanswered === null;

  // Close, × and Escape. A save on its way is waited for, so its refusal is
  // seen. Asked again while the question stands, the keyboard goes back to it.
  // With nothing loaded there is nothing to lose, and a save still out is an
  // earlier opening's.
  const requestClose = (): void => {
    if (state === null) onClose(false);
    else if (closing === "asking") firstAnswerRef.current?.focus();
    else if (saving) askToClose("saving", leavingAsked);
    else if (unsavedOrUnknown) askToClose("asking");
    else onClose(false);
  };
  // Escape answers the question too: back to the words. Over a leaving that waits for a save it means the same: the
  // person stays, and the save goes on.
  useEscapeToClose(() => {
    if (closing === "asking" || leavingAsked) setCloseAsked(null);
    else if (page === undefined) requestClose();
  }, !hidden);

  // The footer scrolls as a whole in a short window while the notice stands: whether more of it is below what shows.
  const footerRef = useRef<HTMLElement>(null);
  const [moreBelow, setMoreBelow] = useState(false);
  const lookBelow = useCallback((): void => {
    const footer = footerRef.current;
    setMoreBelow(footer !== null && footer.scrollTop + footer.clientHeight < footer.scrollHeight - 2);
  }, []);
  useLayoutEffect(() => {
    const footer = footerRef.current;
    if (!choosing || footer === null) return;
    lookBelow();
    if (typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(lookBelow);
    watch.observe(footer);
    for (const part of Array.from(footer.children)) watch.observe(part);
    return () => { watch.disconnect(); };
  }, [choosing, error, closing, lookBelow]);

  // A failure of one of the notice's answers is said under them. In a footer scrolled down to reach them, it would land out
  // of sight below, or under "More below", and a press would seem to do nothing: the footer is brought down to it, as far as
  // the answer the keyboard is on stays in sight.
  const failureRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const footer = footerRef.current;
    const failure = failureRef.current;
    if (!choosing || error === null || footer === null || failure === null) return;
    const view = footer.getBoundingClientRect();
    const below = failure.getBoundingClientRect().bottom + ROOM_FOR_MORE_BELOW - view.bottom;
    if (below <= 0) return;
    const at = document.activeElement;
    const room = at instanceof HTMLElement && footer.contains(at) ? at.getBoundingClientRect().top - view.top - FOOTER_PADDING : below;
    footer.scrollTop += Math.max(0, Math.min(below, room));
  }, [choosing, error]);

  // A save was refused over a change made since the sheet opened: the keyboard
  // goes to the notice, which is read from there, and the first field it is
  // about comes into view above it, with the person's own words. Someone who
  // has gone back to the fields while the save was on its way is left where
  // they are, and is told (`noticeSaid`). Before the effect that calls off a
  // close asked for over that save, which is someone waiting at the footer.
  const [noticeSaid, setNoticeSaid] = useState(false);
  const toldRef = useRef<RefusedSave | null>(null);
  const firstCollided = collided[0]?.section ?? null;
  useLayoutEffect(() => {
    if (toldRef.current === conflict) return;
    toldRef.current = conflict;
    if (conflict === null) return;
    // The footer is brought to the notice's sentence, wherever it stood. Told again after "Replace with mine", a short
    // window's footer was at its foot, where the person had scrolled to press: the sentence and the newer values would sit
    // above what shows, with the answers in view below them. From the sentence, every value is passed again on the way
    // down to the answers. Done for someone typing too: the footer scrolls apart from the fields.
    const footer = footerRef.current;
    const notice = noticeRef.current;
    if (footer !== null && notice !== null) footer.scrollTop += notice.getBoundingClientRect().top - footer.getBoundingClientRect().top - FOOTER_PADDING;
    const form = formRef.current;
    const inTheFields = closing !== "saving" && form !== null && form.contains(document.activeElement);
    setNoticeSaid(inTheFields);
    if (inTheFields) return;
    const part = firstCollided === null ? null : form?.querySelector(`[data-part="${firstCollided}"]`) ?? null;
    if (form !== null && part !== null) form.scrollTop += part.getBoundingClientRect().top - form.getBoundingClientRect().top - FORM_PADDING;
    // Not with the browser's own scroll: for a notice taller than the footer it brings the notice's foot into view, and
    // takes the sentence back out of it.
    notice?.focus({ preventScroll: true });
  }, [conflict, closing, firstCollided]);

  // A press of one of the notice's answers that did not settle it (a failure, or the layout changed again) gives the keyboard
  // back to the notice if it has dropped to the page meanwhile. The answer itself never lets it drop: it waits with
  // aria-disabled, and is not switched off. Not with the browser's own scroll here either: the footer has just been brought
  // down to the failure, which stands below the notice.
  useEffect(() => {
    const at = document.activeElement;
    if (choosing && !saving && (at === null || at === document.body)) noticeRef.current?.focus({ preventScroll: true });
  }, [choosing, saving]);

  // Answered, or settled in the fields: the notice has gone, and the keyboard
  // with it if it was there. It goes to the next thing to press.
  const choseRef = useRef(false);
  useEffect(() => {
    const at = document.activeElement;
    if (choseRef.current && !choosing && (at === null || at === document.body)) (unsavedOrUnknown ? saveButtonRef : closeButtonRef).current?.focus();
    choseRef.current = choosing;
  }, [choosing, unsavedOrUnknown]);

  // A save that had no answer may not be stored, though the sheet reads as it opened: a reload or a closed tab asks then too
  // (T-935), as Close does. While something is unsaved, the effect further down asks.
  useEffect(() => {
    if (!open || unsaved || !unsavedOrUnknown) return;
    const ask = (event: BeforeUnloadEvent): void => { event.preventDefault(); };
    window.addEventListener("beforeunload", ask);
    return () => { window.removeEventListener("beforeunload", ask); };
  }, [open, unsaved, unsavedOrUnknown]);

  // The save that a close was waiting for has its answer. Refused: the sheet
  // stays, and says why. Landed: it closes, unless more was typed meanwhile,
  // which is asked about like any other change. Settled in the same step that
  // shows the answer: settled a moment later, it would take away a question
  // that a press in between had just asked.
  useLayoutEffect(() => {
    if (closing !== "saving" || saving) return;
    // A save that collided with a change made elsewhere was refused too (T-935).
    const refused = error !== null || conflict !== null;
    setCloseAsked((asked) => (asked !== null && !refused && unsaved ? { ...asked, how: "asking" } : null));
    if (!refused && !unsaved) onClose(leavingAsked);
  }, [closing, saving, error, conflict, unsaved, leavingAsked, onClose]);

  // The question has the keyboard while it stands, and gives it back to where
  // it was, unless the person has taken it somewhere else.
  useEffect(() => {
    if (closing !== "asking") return;
    const from = document.activeElement;
    firstAnswerRef.current?.focus();
    return () => {
      const at = document.activeElement;
      if (at !== null && at !== document.body) return;
      // The Close button that asked has made way for the question, and is a new one now.
      if (from instanceof HTMLElement && from !== document.body && from.isConnected) from.focus();
      else closeButtonRef.current?.focus();
    };
  }, [closing]);

  // A reload or a closed tab would take the typing with it, and nothing keeps
  // it on this device: the browser asks first. A remembered note this sheet
  // filled in by itself is filled in again, so it is not asked about.
  const onlyFilledIn = state !== null && state === filledIn && !memoryChoiceChanged(memory, allergyNote);
  useEffect(() => {
    if (!open || !unsaved || onlyFilledIn) return;
    const ask = (event: BeforeUnloadEvent): void => { event.preventDefault(); };
    window.addEventListener("beforeunload", ask);
    return () => { window.removeEventListener("beforeunload", ask); };
  }, [open, unsaved, onlyFilledIn]);

  // Kept as it stands, for a sheet that goes without an answer: the sign-in ends, or the page is put up afresh. Closed with
  // one, or with nothing left to save, there is nothing to keep. After every render: some of it is not in the state.
  useEffect(() => {
    const whose = heldForRef.current;
    if (whose === null) return;
    if (!open) {
      heldForRef.current = null;
      forgetDetails(whose);
      return;
    }
    const standing = serverStateRef.current;
    if (state === null || standing === null) return;
    if ((!unsavedOrUnknown || onlyFilledIn) && sending === null) {
      forgetDetails(whose);
      return;
    }
    keepDetails(whose, {
      draft: state, opened: standing, unsettled: unsettledRef.current, reading: readingRef.current, unread,
      unanswered: unanswered ?? sending,
      ticked: memoryChoiceChanged(memory, allergyNote) ? memory.ticked : null, prefilled: memory.prefilled,
    });
  });

  // Back, a back gesture or a link asks the same question, about leaving, while something could be lost: changes not
  // saved, or a save of them not finished (its last step may yet be refused). A move held meanwhile goes on once the
  // sheet has closed, and not before.
  const guard = {
    holds: open && state !== null && ((unsavedOrUnknown && !onlyFilledIn) || saving),
    closed: !open,
    asking: closing !== null,
    onAsk: (): void => { askToClose(saving ? "saving" : "asking", true); },
    onHoldGone: (): void => { setCloseAsked((asked) => (asked !== null && asked.leaving ? { ...asked, leaving: false } : asked)); },
  };
  if (hidden) return <EventDetailsLeavingGuard {...guard} />;

  // After the layout is saved: remember its allergy note, or remove the
  // remembered one, as the box says. A failure here says what was not done,
  // with what to do next.
  //
  // The API remembers the note the layout holds when it is asked: it copies
  // it from the layout. A save that wrote the layout has just put the sheet's
  // note there, unless its answer says the layout holds another: the API keeps
  // a field the sheet left alone as it is stored (T-935), and a colleague may
  // have changed the note since the sheet opened. Such a save, and one that
  // wrote nothing (only the box changed, or a retry), passes the sheet's note
  // as `unwrittenNote`, and the layout is read again first: if its note is no
  // longer that one, the client never saw those words, and nothing is remembered.
  // Each request is waited for as long as the save as a whole (`inTime`).
  const applyMemoryStep = async (step: MemoryStep, savedConfigId: string, unwrittenNote: string | null, inTime: InTime): Promise<string | null> => {
    if (step === "none") return null;
    const remembered = memory.remembered;
    const stillHere = (): boolean => isStillFor(savedConfigId);
    // Whether the note's own change had been asked for when a failure came: the reading before it changes nothing.
    let asked = false;
    try {
      if (step === "remember") {
        if (unwrittenNote !== null && await inTime(layoutAllergyNoteNow(savedConfigId)) !== unwrittenNote) {
          return noteChangedSinceOpened(isFor);
        }
        asked = true;
        const note = await inTime(rememberDietaryNote(savedConfigId));
        if (stillHere()) setMemory((m) => ({ ...m, status: "ready", remembered: note, initiallyTicked: true, ticked: true }));
      } else if (remembered !== null) {
        asked = true;
        await inTime(removeRememberedDietaryNote(remembered.id));
        if (stillHere()) setMemory((m) => ({ ...m, remembered: null, initiallyTicked: false, ticked: false }));
      }
      return null;
    } catch (err) {
      // The API's own answer that the note is not on the account: what the
      // client asked for is so, whether a removal before this one went through
      // unanswered or it was taken off elsewhere. The notes page says the same.
      if (step === "forget" && err instanceof ApiError && err.status === 404 && err.code === "NOT_FOUND") {
        if (stillHere()) setMemory((m) => ({ ...m, remembered: null, initiallyTicked: false, ticked: false }));
        return null;
      }
      // Answered 2xx, so the note's change went through, though its answer
      // could not be read: never "was not", nor "Save again" before a look.
      if (reachedButUnread(err)) {
        const reached = step === "remember"
          ? "The note reached us, but the answer could not be read. Reload to see whether it is remembered before you save again."
          : "The removal reached us, but the answer could not be read. Reload to see whether the note is still remembered before you save again.";
        return unwrittenNote !== null ? reached : `Your ${isFor} is saved. ${reached}`;
      }
      // The API's catch-alls are said in plain words. Where the client's own
      // words ask for another go ("Try again in a moment."), "Save again" below
      // says it instead, once.
      const plain = plainFailureWords(err);
      const reason = withoutAnotherGo(plain);
      const retry = reason !== plain || !(err instanceof ApiError) || err.status === 0 || err.status >= 500;
      const next = retry ? " Save again to try once more." : "";
      // With no answer to it, or a server's failure, it may have gone through all the same.
      const was = asked && saveMayBeStored(err) ? "may not have been" : "was not";
      const undone = step === "remember" ? `note ${was} remembered` : `remembered note ${was} removed`;
      // A save that wrote nothing to the layout (it passed `unwrittenNote`)
      // must not say the layout is saved: it may not even have been read.
      return unwrittenNote !== null
        ? `The ${undone}. ${reason}${next}`
        : `Your ${isFor} is saved, but the ${undone}. ${reason}${next}`;
    }
  };

  // `over` is the refusal the person chose to save theirs over (T-935).
  const handleSave = async (over: InstructionsConflict | null = null): Promise<void> => {
    // What the server held when this save began: the action log's inverse,
    // and the copy the API merges this save from (T-935). Read now, not after
    // the PATCH, because closing and reopening the sheet while the PATCH is in
    // flight starts a fresh load.
    // A save before this one that had no answer can put it right, below.
    const opened = serverStateRef.current;
    if (configId === null || state === null || opened === null || isHeldByPreview()) return;
    // `before` is what the sheet stands on, by which this save's answer knows whether the sheet is still the one it was
    // sent from. `base` is what the API merges it from: `before`, with each field that a save with no answer left
    // unsettled holding whichever of the person's two values the draft does not show (T-935).
    let before = opened;
    // Scrub a dangling empty-name contact before the PATCH: the server
    // schema requires dayOfContact.name to be non-empty (min(1)). An
    // empty draft should be treated as "no contact" rather than a 400.
    const payload = normalizeForSave(state, opened);
    let base = openedFor(before, unsettledRef.current, payload);
    const memoryStep = memoryStepOnSave(memory, payload.dietary?.otherAllergies ?? "", configId);
    // Only what the person changed is written. The API merges the sheet onto
    // what it holds from the copy the sheet opened with, and refuses a change
    // that collides with one made since. An unchanged sheet writes nothing,
    // and a change to the "remember" box alone writes only that. Both blobs
    // share emptyEventInstructions()'s key order, so string comparison is a
    // faithful deep-equal here.
    let changed = JSON.stringify(base) !== JSON.stringify(payload);
    if (!changed && memoryStep === "none" && unanswered === null) return;
    // The layout as this save left it, when the sheet shows that in place of
    // what it sent (below).
    let adopted: EventInstructions | null = null;
    // Whether the sheet still stands on what this save began from, or on what
    // it wrote. Filled afresh meanwhile (opened again, or for another layout),
    // it is not this save's to call saved, nor to put its failure on.
    const stillThisSheet = (): boolean => serverStateRef.current === before || serverStateRef.current === payload
      || (adopted !== null && serverStateRef.current === adopted);
    const whose = heldForRef.current;
    // What this save carries off for good once it lands. Taken off while it is on its way, a thing can still be put back.
    const carriedOff = removals;
    const hasLanded = (): void => {
      setSavedAt(new Date());
      setCameBack(false);
      setUnanswered(null);
      setLanded(adopted ?? shownRef.current);
      const undo = document.activeElement?.closest("[data-puts-back]");
      const part = undo?.closest<HTMLElement>("[data-part]")?.dataset["part"];
      if (part !== undefined) goToRef.current = [`[data-part="${part}"] [data-puts-back]`, `[data-part="${part}"] [data-title]`];
      setRemovals((all) => all.filter((one) => !carriedOff.includes(one)));
    };
    setSaving(true);
    setError(null);
    setTaken(null);
    setLanded(null);
    // The sheet does not close over a save that has no answer, and no request
    // has a time limit of its own: every save from this sheet has one. It is
    // begun again after a wait for an earlier save (below), which is not the
    // server's to answer.
    const limit = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let late: Promise<never> = Promise.race([]);
    const startTheClock = (): void => {
      clearTimeout(timer);
      late = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          // Given up on only for someone still at the sheet, who is told. Once the
          // page has taken it down (Back, a link, another layout) nobody could
          // be: the request is left to land, as it was before it had a limit.
          if (!mountedRef.current) return;
          limit.abort();
          reject(new Error(NO_ANSWER));
        }, SAVE_ANSWER_MS);
      });
      // Run out while nothing waits on it, it is answered here: everything this save waits for is raced with it.
      void late.catch(() => undefined);
    };
    startTheClock();
    const inTime: InTime = (request) => Promise.race([late, request]);
    const sheetNote = payload.dietary?.otherAllergies ?? "";
    // Whether the layout holds the sheet's note once this save is done: not
    // when it wrote nothing, nor when its answer names another note.
    let noteWritten = false;
    // Whether an earlier save, unanswered, is found on the layout.
    let foundStored = false;
    const unreadThen = (read: ReadInstructions | null): readonly UnreadInstruction[] =>
      read?.unread ?? unread.filter((one) => unreadOutcome(one, before, payload) === "kept");
    // Shows the layout as it is now, once the sheet's own words are on it. Only
    // while the sheet still stands on what this save began from: filled afresh
    // meanwhile, it holds an older copy, which would then pass for an edit of
    // the person's and be offered for saving.
    const standOn = (read: ReadInstructions | null): void => {
      if (serverStateRef.current !== before) return;
      const held = read?.instructions ?? null;
      setUnread(unreadThen(read));
      // The API keeps changes made elsewhere to fields this sheet left
      // alone (T-935): what the layout holds then is shown in place of
      // what was sent, unless something was typed while the save was on its way.
      if (held !== null && shownRef.current === state && JSON.stringify(held) !== JSON.stringify(payload)) adopted = held;
      serverStateRef.current = adopted ?? payload;
      // What the layout holds is known now, field by field.
      unsettledRef.current = [];
      if (adopted !== null) {
        const next = adopted;
        setState(next);
        // A close asked for over the draft just saved goes on over what it shows now.
        setCloseAsked((asked) => (asked !== null && asked.draft === state ? { ...asked, draft: next } : asked));
      }
    };
    try {
      if (unanswered !== null) {
        // The last save had no answer. What the layout really holds decides what
        // is still to be saved; nothing is sent, or called saved, on a guess.
        const read = (): Promise<CheckedLayout | null> => checkUnansweredSave(inTime(getConfig(configId)), unanswered.base, unanswered.sent, payload, unread);
        // What sending the draft would write over although a colleague may have put it back to how this sheet opened it
        // (T-1016). Held against the reading the sheet stood on when that save was sent.
        const putBack = ({ opened: copy, reading }: CheckedLayout): readonly InstructionsCollision[] =>
          putBackSince(opened, unanswered.sent, readingRef.current, reading).filter((one) => stillCollides(one, copy, payload));
        const readFrom = Date.now();
        let checked = await read();
        if (!stillThisSheet()) return;
        if (checked !== null && (checked.mayStillLand || putBack(checked).length > 0) && readFrom < unanswered.until) {
          // It could still land, over something the person no longer wants. A reading proves it is not there only once it
          // can no longer land, and one begun before then may be older than its landing, however late it answers. Part of
          // it found there proves no more: a colleague may have saved the same words. So the layout is read again once it
          // can no longer land; till then nothing is sent, or called saved.
          const wait = unanswered.until - Date.now();
          clearTimeout(timer);
          setChecking(true);
          if (wait > 0) await new Promise<void>((resolve) => { setTimeout(resolve, wait); });
          if (!mountedRef.current || !stillThisSheet()) return;
          startTheClock();
          checked = await read();
          if (!stillThisSheet()) return;
        }
        if (checked === null) {
          setError(lastSaveNotChecked(isFor));
          return;
        }
        const asked = putBack(checked);
        // Asked about, a field is settled: that save can no longer land, and what the layout holds there is known.
        const unsettled = unsettledApartFrom(checked.unsettled, asked.map(({ at }) => at));
        before = checked.opened;
        serverStateRef.current = before;
        unsettledRef.current = unsettled;
        setUnread(checked.held.unread);
        readingRef.current = checked.reading;
        base = openedFor(before, unsettled, payload);
        changed = JSON.stringify(base) !== JSON.stringify(payload);
        foundStored = checked.stored;
        setUnanswered(null);
        // A refusal kept from before that save was told against values this reading has overtaken: shown again, it would
        // say a colleague's words are saved where the layout may hold others. The save that follows is refused afresh,
        // with the layout's values as they are now, if it still collides.
        setConflict(null);
        if (foundStored && isStillFor(configId)) {
          logSave(unanswered.sent, unanswered.base);
          setMemory((m) => (m.prefilled ? { ...m, prefilled: false } : m));
        }
        if (asked.length > 0) {
          // Nothing is sent: the API would take these fields as nobody's and write over them.
          setConflict({ refusal: { sections: [...new Set(asked.map(({ at }) => at.split(".")[0] ?? at))], collisions: asked }, sent: payload, again: false, putBack: true });
          return;
        }
        if (!changed) standOn(checked.held);
      }
      if (changed) {
        if (isHeldByPreview()) return;
        // What this save knowingly writes over: what a refusal told the person of, and what the sheet told them it can't show.
        const toReplace = [...(over?.collisions ?? []), ...unreadToReplace(unread, before, payload)];
        setSending({ sent: payload, base, until: Date.now() + SAVE_ANSWER_MS + UNANSWERED_SAVE_MAY_LAND_MS });
        const answer = await inTime(patchConfigMetadata(configId, { instructions: payload }, limit.signal, {
          instructionsBase: base,
          ...(toReplace.length === 0 ? {} : { instructionsToReplace: toReplace }),
        }));
        setSending(null);
        const told = detailsSaved(answer);
        // A field this save changed is on the layout as it was sent: an answer in which it does not read is not read at all.
        const saved = told === null || told === undefined || !hidesWhatWasSent(told.unread, [], base, payload) ? told : null;
        page?.onSaved(new Date());
        // Answered: also for what is kept of a sheet that has gone since it was sent.
        const reading = layoutReading(answer, saved);
        if (whose !== null) settleKeptDetails(whose, { draft: state, as: payload }, { reading, unread: unreadThen(saved ?? null) });
        noteWritten = saved === undefined || (saved !== null && (saved.instructions.dietary?.otherAllergies ?? "") === sheetNote);
        // G4: one Action per changed save.
        //
        // Guarded: a PATCH for layout A can answer after layout B has taken the
        // store and its log. The planner's page takes this sheet down while a
        // layout loads (EditorPage shows its loading screen in the planner's
        // place), but the request outlives the sheet, and a host that kept the
        // sheet mounted would hold B's read in serverStateRef by then. That
        // continuation must not append to B's log (the record would be
        // fabricated from B's data) nor clobber B's baseline.
        if (isStillFor(configId)) {
          logSave(payload, base);
          // Nor is a copy read since what was saved.
          if (serverStateRef.current === before) {
            readingRef.current = reading;
            standOn(saved ?? null);
            hasLanded();
          }
          // The note is on this layout now, whether or not it came from memory.
          setMemory((m) => (m.prefilled ? { ...m, prefilled: false } : m));
        }
      }
      // A collision this sheet was told of is settled once a save goes through.
      if (stillThisSheet()) setConflict(null);
      const memoryError = await applyMemoryStep(memoryStep, configId, noteWritten ? null : sheetNote, inTime);
      if (memoryError !== null) {
        if (stillThisSheet()) setError(memoryError);
      // With the layout unwritten, the save was the remembered note alone:
      // saved once that step is done, never when it was refused, and only on
      // the sheet it was saved from.
      // So is an earlier save found on the layout with nothing left to add to it.
      } else if (!changed && (memoryStep !== "none" || foundStored) && stillThisSheet()) hasLanded();
    } catch (err) {
      const refusal = instructionsConflictOf(err);
      const reason = err instanceof Error ? err.message : "Failed to save";
      if (whose !== null && !saveMayBeStored(err)) settleKeptDetails(whose, { draft: state, as: payload }, null);
      if (!stillThisSheet()) return;
      // Remembered with when it was given up on: it may land until a little after the API's own limit has passed since.
      setUnanswered(saveMayBeStored(err) ? { sent: payload, base, until: Date.now() + UNANSWERED_SAVE_MAY_LAND_MS } : null);
      // Any other failure leaves a collision the person was told of, and its choice, standing.
      if (refusal !== null) setConflict({ refusal, sent: payload, again: over !== null });
      // In the sheet's own words, from the route's code: the API's messages are for whoever reads its logs.
      else setError(reason === NO_ANSWER ? `${NO_ANSWER} This may not be saved: check your connection, then save again.` : err instanceof ApiError ? saveFailureWords(err, isFor) : reason);
    } finally {
      clearTimeout(timer);
      setChecking(false);
      setSending(null);
      setSaving(false);
    }
  };

  // The two answers to a save that collided (T-935). Replacing sends the same
  // save with the collisions the person was told of: the sheet's values go
  // there, and every other change made elsewhere stays.
  const replaceWithMine = (): void => {
    if (conflict !== null) void handleSave(conflict.refusal);
  };
  // Using what is saved sends nothing. Each collided field takes the saved
  // value, in the draft and in the copy the sheet opened with, so the next save
  // leaves that field as the layout holds it, and everything else typed stays
  // to be saved. Where a saved value cannot go into its field alone, the sheet
  // is loaded again, and the answer says what that drops.
  const savedCopy = conflict === null || opened === null ? null : openedWithSaved(collisions, opened, conflict.sent);
  const takeWhatIsSaved = (): void => {
    if (state === null) return;
    setConflict(null);
    setError(null);
    if (savedCopy === null) {
      if (heldForRef.current !== null) forgetDetails(heldForRef.current);
      setLoadAttempt((n) => n + 1);
      return;
    }
    const draft = draftWithSaved(collisions, state, savedCopy);
    serverStateRef.current = savedCopy;
    // A refusal says what the layout holds there now, and not when it was written: the reading before it is older than
    // the copy the sheet stands on, and a later one held against it would show the colleague's own save as a put-back.
    if (conflict?.putBack !== true) readingRef.current = null;
    // Those fields stand on what is saved now, whatever a save with no answer left unsettled there (T-935).
    const settled = collisions.map(({ at }) => at);
    unsettledRef.current = unsettledApartFrom(unsettledRef.current, settled);
    setUnread(unsettledApartFrom(unread, settled));
    setState(draft);
    setTaken({ draft, titles: sectionTitlesOf(collided) });
    // The saved values stand there now: what was taken off before them has no place among them.
    setRemovals((all) => all.filter((one) => !collided.some(({ section }) => section === one.section)));
    // The note is the layout's own now, not one filled in from memory, and the box stands as it would had the sheet opened on it.
    if (collided.some(({ at }) => at === "dietary" || at === "dietary.otherAllergies")) {
      setMemory((m) => {
        const ticked = startsTicked(m.remembered, draft.dietary?.otherAllergies ?? "", false);
        return { ...m, prefilled: false, initiallyTicked: ticked, ticked };
      });
    }
  };

  const updateContact = (patch: Partial<NonNullable<EventInstructions["dayOfContact"]>>): void => {
    setState((prev) => {
      if (prev === null) return prev;
      return {
        ...prev,
        dayOfContact: {
          ...(prev.dayOfContact ?? { name: "", role: "", phone: "", email: "" }),
          ...patch,
        },
      };
    });
  };

  // Taken off in one press, and put back in one (T-1029). The button pressed goes with what it takes off, so the keyboard
  // goes to the way back: Undo, or the Add button of a section that had nothing in it.
  const remove = (what: Removed): void => {
    const last = pressedJustNow();
    const isASecondPress = last !== null && !last.takenOff && isPartOf(what, last.what);
    const after = state === null || isASecondPress ? null : takeOff(state, what);
    if (after === null) return;
    pressedRef.current = { takenOff: true, what, at: performance.now() };
    const { draft, removal } = after;
    setState(draft);
    if (removal !== null) setRemovals((all) => [...all, removal]);
    goToRef.current = [`[data-part="${sectionOf(what)}"] ${removal === null ? "[data-adds]" : "[data-puts-back]"}`];
  };
  const putBack = (removal: Removal): void => {
    const isASecondPress = pressedJustNow()?.takenOff === true;
    const draft = state === null || isASecondPress ? null : removal.putBack(state);
    if (draft === null) return;
    pressedRef.current = { takenOff: false, what: removal.what, at: performance.now() };
    setState(draft);
    setRemovals((all) => all.filter((one) => one !== removal));
    goToRef.current = [removal.what.kind === "section" ? `[data-part="${removal.section}"] [data-title]` : `[data-takes-off="${removalMark(removal.what)}"]`];
  };
  // The second press of a double press on a section's Undo falls on whatever of the section came back there, a box to tick
  // as well as a button: nothing of it takes that press.
  const holdTheSecondPress = (event: MouseEvent): void => {
    const last = pressedJustNow();
    if (last === null || last.takenOff || last.what.kind !== "section") return;
    if (!(event.target instanceof Element) || event.target.closest(`[data-part="${last.what.section}"]`) === null) return;
    event.preventDefault();
    event.stopPropagation();
  };

  const updateDeadline = (index: number, patch: Partial<PhaseDeadline>): void => {
    setState((prev) => {
      if (prev === null) return prev;
      return {
        ...prev,
        phaseDeadlines: prev.phaseDeadlines.map((d, i) => i === index ? { ...d, ...patch } : d),
      };
    });
  };

  const addDeadline = (): void => {
    setState((prev) => {
      if (prev === null) return prev;
      if (prev.phaseDeadlines.length >= MOST_DEADLINES) return prev;
      return {
        ...prev,
        phaseDeadlines: [...prev.phaseDeadlines, NEW_DEADLINE],
      };
    });
  };

  // -------------------------------------------------------------------------
  // Accessibility — hearing loop, wheelchair spaces, interpreter, notes.
  //
  // The block is nullable: null means "planner hasn't touched this".
  // Users opt in via "+ Add accessibility requirements" which creates an
  // `emptyAccessibilityRequirements()` object; "Remove" sets it back to
  // null so a previously-filled-then-cleared block doesn't ship an
  // all-default object downstream.
  // -------------------------------------------------------------------------

  const addAccessibility = (): void => {
    setState((prev) => (prev === null ? prev : { ...prev, accessibility: emptyAccessibilityRequirements() }));
  };
  const updateAccessibility = (patch: Partial<AccessibilityRequirements>): void => {
    setState((prev) => {
      if (prev === null || prev.accessibility === null) return prev;
      return { ...prev, accessibility: { ...prev.accessibility, ...patch } };
    });
  };

  // -------------------------------------------------------------------------
  // Dietary — per-diet guest counts + free-text allergy notes.
  // -------------------------------------------------------------------------

  const addDietary = (): void => {
    setState((prev) => (prev === null ? prev : { ...prev, dietary: emptyDietarySummary() }));
  };
  const updateDietary = (patch: Partial<DietarySummary>): void => {
    setState((prev) => {
      if (prev === null || prev.dietary === null) return prev;
      return { ...prev, dietary: { ...prev.dietary, ...patch } };
    });
  };
  // The remembered note: filled in by hand on a layout already worked on,
  // taken back out of this event, or the box changed.
  const fillInRememberedNote = (): void => {
    const remembered = memory.remembered;
    if (remembered === null) return;
    setState((prev) => (prev === null ? prev : {
      ...prev,
      dietary: { ...(prev.dietary ?? emptyDietarySummary()), otherAllergies: remembered.otherAllergies },
    }));
    setMemory((m) => ({ ...m, prefilled: true, ticked: true }));
  };
  const leaveRememberedNoteOut = (): void => {
    updateDietary({ otherAllergies: "" });
    setMemory((m) => ({ ...m, prefilled: false }));
  };
  const setRememberTicked = (ticked: boolean): void => {
    setCloseAsked(null);
    setLanded(null);
    setMemory((m) => ({ ...m, ticked }));
  };
  const memoryControl = (
    <RememberDietaryNote
      memory={memory}
      note={allergyNote}
      onTickedChange={setRememberTicked}
      onFillIn={fillInRememberedNote}
      onLeaveOut={leaveRememberedNoteOut}
    />
  );

  // -------------------------------------------------------------------------
  // Door schedule — per-door timeline of open/lock events.
  //
  // Door entries hold `label` + ordered `events`. Renderer sorts events
  // chronologically on output (see event-sheet-extractor.ts). The editor
  // keeps the author's input order so an accidental reorder during edit
  // doesn't trip muscle memory.
  // -------------------------------------------------------------------------

  const addDoorSchedule = (): void => {
    setState((prev) => (prev === null ? prev : { ...prev, doorSchedule: emptyDoorSchedule() }));
  };
  const addDoor = (): void => {
    setState((prev) => {
      if (prev === null || prev.doorSchedule === null) return prev;
      if (prev.doorSchedule.entries.length >= MOST_DOORS) return prev;
      return {
        ...prev,
        doorSchedule: { entries: [...prev.doorSchedule.entries, NEW_DOOR] },
      };
    });
  };
  const updateDoorLabel = (doorIdx: number, label: string): void => {
    setState((prev) => {
      if (prev === null || prev.doorSchedule === null) return prev;
      return {
        ...prev,
        doorSchedule: {
          entries: prev.doorSchedule.entries.map((e, i) =>
            i === doorIdx ? { ...e, label: cutToLength(label, 100) } : e,
          ),
        },
      };
    });
  };
  const addDoorEvent = (doorIdx: number): void => {
    setState((prev) => {
      if (prev === null || prev.doorSchedule === null) return prev;
      return {
        ...prev,
        doorSchedule: {
          entries: prev.doorSchedule.entries.map((e, i) =>
            i === doorIdx && e.events.length < MOST_DOOR_TIMES
              ? { ...e, events: [...e.events, NEW_DOOR_EVENT] }
              : e,
          ),
        },
      };
    });
  };
  const updateDoorEvent = (
    doorIdx: number,
    eventIdx: number,
    patch: Partial<DoorEvent>,
  ): void => {
    setState((prev) => {
      if (prev === null || prev.doorSchedule === null) return prev;
      return {
        ...prev,
        doorSchedule: {
          entries: prev.doorSchedule.entries.map((e, i) =>
            i === doorIdx
              ? {
                  ...e,
                  events: e.events.map((ev, j) =>
                    j === eventIdx ? { ...ev, ...patch } : ev,
                  ),
                }
              : e,
          ),
        },
      };
    });
  };

  // -------------------------------------------------------------------------
  // Martyn's Law readiness (T-648) — operator-entered prompts for the
  // hallkeeper sheet. Nothing is pre-filled: "+ Add" opens an empty record,
  // every choice starts unset, and "Remove" drops the key entirely. Saving
  // an empty record writes nothing (normalizeForSave).
  // -------------------------------------------------------------------------

  const addProtectedPremises = (): void => {
    setState((prev) => (prev === null ? prev : { ...prev, protectedPremises: {} }));
  };
  const updateProtectedPremises = (change: (current: ProtectedPremises) => ProtectedPremises): void => {
    setState((prev) => {
      if (prev === null || prev.protectedPremises === undefined || prev.protectedPremises === null) return prev;
      return { ...prev, protectedPremises: change(prev.protectedPremises) };
    });
  };

  const standsOn = serverStateRef.current;
  const notShown: readonly FieldNote[] = standsOn === null || draftAsSent === null
    ? []
    : unread.map((one) => ({ at: one.at, kind: "notShown", words: unreadWords(one, unreadOutcome(one, standsOn, draftAsSent)) }));
  const onDraft = state === null ? [] : draftNotes(state, standsOn);
  const notes = fieldNotes(notesId, [...notShown, ...onDraft.filter(({ at }) => !(emailInHand && at === "dayOfContact.email"))]);
  const signInRequired = isPublicPreview;
  // What the draft still needs before any of it can be saved, said beside the field and again by Save, which may be a long
  // way from it (T-1016).
  const waitsFor = state !== null && contactHasNoName(state.dayOfContact) ? CONTACT_NEEDS_A_NAME : whySaveWaits(onDraft);
  const saveBlocked = computeSaveBlocked({ saving, loading, configId, state }) || waitsFor !== null;
  const heldWords = waitsFor !== null && unsavedOrUnknown ? waitsFor : null;
  const otherClock = zoneNote(timeZone, deviceZone());
  const byTheVenuesClock = otherClock === null ? undefined : `Times here are ${otherClock}, by the venue's clock.`;
  const noticeWords = conflict?.putBack === true ? putBackWords() : instructionsConflictWords(conflict?.again === true);
  const takenWords = taken !== null && taken.draft === state ? savedValuesTakenWords(taken.titles, unsaved) : null;
  // Only this layout's failure: another layout's is not this one's to show.
  const failedLoad = loadError !== null && loadError.configId === configId ? loadError : null;
  // Closing a page of its own is leaving it.
  const leaves = leavingAsked || page !== undefined;
  // Something of the person's own would be lost with the sheet. A remembered note that it filled in by itself is not: the page
  // builds the sheet anew, without it, as soon as the plan can only be read.
  const isOnlyToRead = page !== undefined && page.onlyToRead !== null && !unsavedOrUnknown;
  const lastSaved = savedAt ?? page?.savedAt ?? null;
  const unsavedWords = page !== undefined && page.onlyToRead !== null ? "Unsaved changes. They can’t be saved as things stand." : "Unsaved changes";
  const onceSaved = leaves ? LEAVING_ONCE_SAVED : CLOSING_ONCE_SAVED;
  // For somebody who can't see the footer turn to "Saved at": once, and not beside a failure, which is said by itself.
  const landedWords = landed === null || landed !== state || saving || error !== null ? null : unsavedOrUnknown ? SAVED_BUT_NOT_SINCE : page === undefined ? "Event details saved." : "Details saved.";
  const backWords = !cameBack || !unsavedOrUnknown ? null
    : `What you typed here before is back. ${unanswered === null ? "It is not saved yet." : lastSaveUnknown(isFor)}`;
  const takenOff = (part: SectionKey): Removal | null => (state === null ? null : lastRemoved(removals, part, state));
  /** What was taken off a section as a whole, or off a door schedule that has gone since: said where the section begins. */
  const wayBack = (part: SectionKey): React.ReactElement | null => {
    const removal = takenOff(part);
    return removal === null || (removal.what.kind !== "section" && state?.[part] !== null) ? null : <EventDetailsTakenOff removal={removal} onPutBack={putBack} />;
  };

  // A page of its own is the page's main part, with nothing behind it to click on or to keep the keyboard from.
  const Around = page === undefined ? "div" : "main";
  const sheet = (
    <Around
      className={page === undefined ? undefined : "event-details__around"}
      {...(page === undefined ? { role: "dialog", "aria-modal": true, "aria-label": "Event details" } : {})}
      style={{
        ...sheetLook(page === undefined ? "over the planner" : "paper"),
        background: INK.behind,
        ...(page === undefined ? {
          position: "fixed", inset: 0, zIndex: 100,
          display: "flex", alignItems: "flex-start", justifyContent: "center",
          overflowY: "auto",
        } : {}),
      }}
      // A close waits for a save, from beside the sheet too: its answer may be a refusal.
      onClick={() => { if (page === undefined && !unsavedOrUnknown && !saving) onClose(false); }}
    >
      <div
        ref={dialogRef}
        className={page === undefined ? "event-details" : "event-details event-details--page"}
        onClick={(e) => { e.stopPropagation(); }}
        style={{
          // The middle scrolls, between a header and a footer that stay in view and cover nothing. In a window too
          // short for that (a phone on its side, or zoomed far in), the sheet keeps its height and scrolls whole.
          // While the notice of a collision stands, the sheet reaches nearly to the foot of the window, and the footer takes
          // what it needs of it, the fields above giving way first. In a short window the footer scrolls as a whole: the
          // saved values are never cut short, and the answers come after them.
          display: "flex", flexDirection: "column",
          background: INK.ground,
          color: INK.words,
          // A page of its own has its measures from the stylesheet: a phone's whole screen, or a sheet of paper on a larger one.
          ...(page === undefined ? {
            fontFamily: "Inter, ui-sans-serif, system-ui, sans-serif",
            width: 640, maxWidth: "calc(100% - 32px)",
            marginTop: 40, marginBottom: 40,
            maxHeight: choosing ? "max(calc(100dvh - 48px), 320px)" : "max(calc(100dvh - 80px), 420px)",
            border: `1px solid ${INK.edge}`, borderRadius: 12,
          } : {}),
        }}
      >
        {page === undefined ? (
          <header style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: 18, borderBottom: `1px solid ${INK.edge}` }}>
            <div>
              <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: "0.12em", color: INK.accent, textTransform: "uppercase" }}>
                Event Details
              </div>
              <h2 style={{ fontSize: 18, margin: "4px 0 0", color: INK.title }}>Instructions for the hallkeeper</h2>
              <p style={{ fontSize: 12, color: INK.quiet, margin: "4px 0 0" }}>
                Included on the setup sheet.
              </p>
            </div>
            <button
              type="button"
              onClick={requestClose}
              aria-label="Close"
              className="event-details__close"
              style={{ background: "transparent", color: INK.quiet, border: "none", cursor: "pointer" }}
            >
              ×
            </button>
          </header>
        ) : <DetailsPageHeader name={page.name} isInAnothersPlace={page.isInAnothersPlace} />}

        <div ref={formRef} onClickCapture={holdTheSecondPress}
          // Fields that are switched off take no keyboard. Then the part that scrolls does, or its end could not be read with one.
          {...(isOnlyToRead ? { role: "group", "aria-label": "Details for the venue", tabIndex: 0 } : {})}
          style={{
          // It gives way before the footer does. What is hidden for the eye alone (vv-sr-only) is placed absolutely: without a
          // position of its own here it would reach past the sheet, and the whole sheet, its heading too, would scroll away.
          position: "relative", flex: "1 1000 auto", minHeight: 0, overflowY: "auto", overscrollBehavior: "contain",
          padding: `${String(FORM_PADDING)}px ${INSET}`, display: "flex", flexDirection: "column", gap: 18,
        }}>
          {signInRequired && (
            <div role="status" style={goldNoteStyle}>
              Event details persist to your saved layout. Sign in and claim this
              layout to add instructions for the hallkeeper — that way only you
              can edit them later.
            </div>
          )}
          {signedOutWith !== null && <EventDetailsSignedOut waiting={signedOutWith} />}
          {!signInRequired && loading && failedLoad === null && (page === undefined
            ? <ActivityStatus style={{ fontSize: 12, color: INK.quiet }}>Loading…</ActivityStatus>
            : <ActivityStatus>{READING_THE_DETAILS}</ActivityStatus>)}
          {!signInRequired && failedLoad !== null && (
            <div role="alert" style={{ fontSize: SIZE.line, color: ERROR_INK, background: INK.refusalGround, padding: 10, borderRadius: 6, display: "flex", flexDirection: "column", gap: 8, alignItems: "flex-start" }}>
              <span>
                {page === undefined ? "This layout's event details couldn't be loaded, so they can't be edited" : "This plan's details couldn't be loaded, so they can't be changed"} or saved here until they load. Nothing here can overwrite them.
                {failedLoad.reason === "" ? "" : ` (${failedLoad.reason})`}
                {waiting !== null && ` What you typed here before ${waiting === "not saved" ? "is not saved" : "may not be saved"}. It is kept on this page, and comes back once they load.`}
              </span>
              <button
                type="button"
                onClick={() => { setLoadAttempt((n) => n + 1); }}
                disabled={loading}
                aria-busy={loading}
                className="event-details__quiet"
                style={{ ...quietButton.style, display: "inline-flex", alignItems: "center", gap: 6 }}
              >
                {loading && <ActivityIndicator size={16} />}
                {loading ? "Trying again…" : "Try again"}
              </button>
            </div>
          )}
          {!signInRequired && !waitsSignedOut && state !== null && (
            <FieldsOfTheSheet page={page} holdsWords={unsavedOrUnknown}>
              {backWords !== null && <div style={goldNoteStyle}>{backWords}</div>}
              <Section part="specialInstructions" notes={notes}>
                <textarea
                  value={state.specialInstructions}
                  onChange={(e) => { setState((s) => s === null ? s : ({ ...s, specialInstructions: e.target.value })); }}
                  rows={5}
                  placeholder="e.g. Fire exits must remain clear. Board arriving at 6:45pm. Bride's family seated at table 3."
                  aria-label={SECTION_TITLES.specialInstructions}
                  {...field}
                  {...notes.ties("specialInstructions")}
                />
                {notes.under("specialInstructions")}
              </Section>

              <Section part="dayOfContact" notes={notes} wayBack={wayBack("dayOfContact")}>
                {state.dayOfContact !== null ? (
                  <div className="event-details__pair">
                    <Field label="Name" error={state.dayOfContact.name.trim().length === 0 ? "Required" : null}>
                      <input
                        type="text" value={state.dayOfContact.name}
                        onChange={(e) => { updateContact({ name: cutToLength(e.target.value, 120) }); }}
                        {...field}
                        aria-invalid={state.dayOfContact.name.trim().length === 0}
                      />
                    </Field>
                    <Field label="Role">
                      <input
                        type="text" value={state.dayOfContact.role}
                        onChange={(e) => { updateContact({ role: cutToLength(e.target.value, 120) }); }}
                        placeholder="Planner, MOH, best man…"
                        {...field}
                        {...notes.ties("dayOfContact.role")}
                      />
                    </Field>
                    <Field label="Phone">
                      <input
                        type="tel" value={state.dayOfContact.phone}
                        onChange={(e) => { updateContact({ phone: cutToLength(e.target.value, 40) }); }}
                        placeholder="+44 …"
                        {...field}
                        {...notes.ties("dayOfContact.phone")}
                      />
                    </Field>
                    <Field label="Email" under={notes.under("dayOfContact.email")}>
                      <input
                        type="email" value={state.dayOfContact.email}
                        onChange={(e) => { updateContact({ email: cutToLength(e.target.value, 255) }); }}
                        onFocus={() => { setEmailInHand(true); }}
                        onBlur={() => { setEmailInHand(false); }}
                        {...field}
                        {...notes.ties("dayOfContact.email")}
                      />
                    </Field>
                    <ToChange>
                      <button type="button" onClick={() => { remove({ kind: "section", section: "dayOfContact" }); }} {...quietButton}>Remove contact</button>
                    </ToChange>
                  </div>
                ) : (
                  <Adds onAdd={() => { updateContact({ name: "", role: "", phone: "", email: "" }); }}>+ Add day-of contact</Adds>
                )}
              </Section>

              <Section part="accessNotes" notes={notes}>
                <textarea
                  value={state.accessNotes}
                  onChange={(e) => { setState((s) => s === null ? s : ({ ...s, accessNotes: e.target.value })); }}
                  rows={3}
                  placeholder="Service entrance at south door. Parking in cobbled yard. No vehicles after 15:00."
                  aria-label={SECTION_TITLES.accessNotes}
                  {...field}
                  {...notes.ties("accessNotes")}
                />
                {notes.under("accessNotes")}
              </Section>

              <Section part="phaseDeadlines" notes={notes} hint={["Overrides the default setup deadline.", byTheVenuesClock].filter((line) => line !== undefined).join(" ")}>
                <PhaseDeadlineEditor
                  value={state.phaseDeadlines}
                  timeZone={timeZone}
                  notes={notes}
                  takenOff={takenOff("phaseDeadlines")}
                  onPutBack={putBack}
                  onAdd={addDeadline}
                  onUpdate={updateDeadline}
                  onRemove={remove}
                />
              </Section>

              <Section part="accessibility" notes={notes} wayBack={wayBack("accessibility")}>
                {state.accessibility === null ? (
                  <Adds onAdd={addAccessibility}>+ Add accessibility requirements</Adds>
                ) : (
                  <AccessibilityEditor
                    value={state.accessibility}
                    notes={notes}
                    onChange={updateAccessibility}
                    onClear={() => { remove({ kind: "section", section: "accessibility" }); }}
                  />
                )}
              </Section>

              <Section part="dietary" notes={notes} wayBack={wayBack("dietary")}>
                {state.dietary === null ? (
                  <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 8 }}>
                    <Adds onAdd={addDietary}>+ Add dietary counts</Adds>
                    {memoryControl}
                  </div>
                ) : (
                  <DietaryEditor
                    value={state.dietary}
                    guests={page?.guests}
                    notes={notes}
                    onChange={updateDietary}
                    onClear={() => { remove({ kind: "section", section: "dietary" }); }}
                    memoryControl={memory.status === "off" ? undefined : memoryControl}
                  />
                )}
              </Section>

              <Section part="doorSchedule" notes={notes} wayBack={wayBack("doorSchedule")} hint={state.doorSchedule === null ? undefined : byTheVenuesClock}>
                {state.doorSchedule === null ? (
                  <Adds onAdd={addDoorSchedule}>+ Add door schedule</Adds>
                ) : (
                  <DoorScheduleEditor
                    value={state.doorSchedule}
                    timeZone={timeZone}
                    notes={notes}
                    onAddDoor={addDoor}
                    takenOff={takenOff("doorSchedule")}
                    onPutBack={putBack}
                    onRemove={remove}
                    onUpdateDoorLabel={updateDoorLabel}
                    onAddEvent={addDoorEvent}
                    onUpdateEvent={updateDoorEvent}
                  />
                )}
              </Section>

              <Section
                part="protectedPremises"
                notes={notes}
                wayBack={wayBack("protectedPremises")}
                hint={`Prompts for the ${page === undefined ? "hallkeeper" : "setup"} sheet, from what you enter here. Not a legal assessment: the venue's responsible person decides what the Act requires.`}
              >
                {state.protectedPremises === undefined || state.protectedPremises === null ? (
                  <Adds onAdd={addProtectedPremises}>+ Add Martyn's Law readiness</Adds>
                ) : (
                  <ProtectedPremisesEditor
                    value={state.protectedPremises}
                    timeZone={timeZone}
                    byTheVenuesClock={byTheVenuesClock}
                    notes={notes}
                    onChange={updateProtectedPremises}
                    onClear={() => { remove({ kind: "section", section: "protectedPremises" }); }}
                  />
                )}
              </Section>
            </FieldsOfTheSheet>
          )}
        </div>

        {/* What the footer asks, and why a save was refused, are said where the person is, and Save is always in reach. */}
        <footer ref={footerRef} onScroll={lookBelow} style={{
          position: "relative", display: "flex", flexDirection: "column", gap: 12,
          padding: `${String(FOOTER_PADDING)}px ${INSET}`, borderTop: `1px solid ${INK.edge}`, borderRadius: "0 0 var(--ed-corner, 12px) var(--ed-corner, 12px)", background: INK.foot,
          ...(choosing ? { flex: "0 1 auto", minHeight: 0, overflowY: "auto", overscrollBehavior: "contain" } : {}),
        }}>
          {/* In the page before it has anything to say: a region that arrives already holding its words is not reliably announced. */}
          <p className="vv-sr-only" role="status">{closing === "saving" ? onceSaved : checking ? CHECKING_LAST_SAVE : choosing && noticeSaid ? noticeWords : takenWords ?? heldWords ?? landedWords ?? backWords ?? ""}</p>
          {choosing && (
            <EventDetailsConflictNotice
              noticeRef={noticeRef}
              words={noticeWords}
              fields={collided}
              hidden={closing === "asking"}
              saving={saving}
              // Nothing goes over a saved value the person cannot see: where one cannot be shown, only reloading the
              // sheet shows it.
              canReplace={!saveBlocked && savedCopy !== null}
              replaceWaitsFor={state !== null && contactHasNoName(state.dayOfContact)
                ? "The day-of contact needs a name first."
                : savedCopy === null ? "A saved value can't be shown here, so yours can't replace it." : waitsFor}
              onReplace={replaceWithMine}
              fieldsOnly={savedCopy !== null}
              onUseSaved={takeWhatIsSaved}
            />
          )}
          {/* While the notice stands, under its answers: where the person pressed (T-935). */}
          {error !== null && (
            <div ref={failureRef} role="alert" style={{ flexShrink: 0, fontSize: SIZE.line, color: ERROR_INK, background: INK.refusalGround, padding: 10, borderRadius: 6 }}>
              {error}
            </div>
          )}
          {closing === "asking" ? (
            <EventDetailsCloseQuestion
              firstAnswerRef={firstAnswerRef}
              blockedBy={choosing ? CHOICE_STILL_TO_MAKE : waitsFor !== null ? waitsFor : savingLocked ? NO_SAVING_IN_A_PREVIEW : null}
              leaving={leaves}
              words={unanswered !== null ? lastSaveUnknown(isFor) : undefined}
              onSave={() => { askToClose("saving", leavingAsked); void handleSave(); }}
              onDiscard={() => { setCloseAsked(null); onClose(leavingAsked); }}
              onKeep={() => { setCloseAsked(null); }}
            />
          ) : (
            <div style={{ flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
              <div style={{ fontSize: SIZE.tag, color: INK.quiet }} aria-hidden={closing === "saving" || checking || takenWords !== null || heldWords !== null}>
                {closing === "saving"
                  ? onceSaved
                  : checking ? CHECKING_LAST_SAVE : takenWords ?? heldWords ?? (unsavedOrUnknown || (state === null && waiting !== null)
                    ? unsavedWords
                    : lastSaved !== null ? `Saved at ${lastSaved.toLocaleTimeString()}` : isOnlyToRead ? "" : "No unsaved changes")}
              </div>
              <div style={{ display: "flex", gap: 8 }}>
                <button
                  ref={closeButtonRef}
                  type="button"
                  onClick={requestClose}
                  aria-disabled={closing === "saving"}
                  className="event-details__quiet"
                  style={{ ...quietButton.style, ...footerButtonSize, ...(closing === "saving" ? { opacity: 0.6, cursor: "default" } : {}) }}
                >
                  {page === undefined ? "Close" : BACK_TO_THE_PLAN}
                </button>
                {/* Not while the notice stands: it could only meet the same change again. The notice has the two ways on.
                    While it works it says so (aria-busy) and takes no press (aria-disabled), and is not switched off: a
                    switched-off button that has the keyboard drops it to the page, for as long as the save and any check
                    before it take. */}
                {!signInRequired && !waitsSignedOut && !choosing && !isOnlyToRead && (
                  <button
                    ref={saveButtonRef}
                    type="button"
                    onClick={() => { if (!saveBlocked) void handleSave(); }}
                    disabled={saveBlocked && !saving}
                    aria-disabled={saving || undefined}
                    aria-busy={saving}
                    style={{
                      ...primaryBtnStyle,
                      ...footerButtonSize,
                      opacity: saveBlocked ? 0.6 : 1,
                      cursor: saveBlocked ? "default" : "pointer",
                    }}
                  >
                    {saving && <ActivityIndicator size={18} />}
                    {saving ? "Saving…" : "Save"}
                  </button>
                )}
              </div>
            </div>
          )}
          {/* Only for the eye: a short window scrolls the footer, and what comes next is below it. */}
          {choosing && moreBelow && (
            <div aria-hidden="true" style={{ position: "sticky", bottom: 0, height: 0, marginTop: -12, flexShrink: 0, pointerEvents: "none" }}>
              <div style={{
                position: "absolute", left: `calc(-1 * ${INSET})`, right: `calc(-1 * ${INSET})`, bottom: 0, padding: "28px 18px 6px", textAlign: "center",
                fontSize: SIZE.line, color: INK.quiet, background: `linear-gradient(to bottom, ${INK.footClear}, ${INK.foot} 60%)`,
              }}>
                More below
              </div>
            </div>
          )}
        </footer>
      </div>
    </Around>
  );
  return (
    <EventDetailsLeavingGuard {...guard}>{sheet}</EventDetailsLeavingGuard>
  );
}

/** Two presses this close together are one double press, and the second is not meant for what the first brought there. */
const DOUBLE_PRESS_MS = 500;
const CONTACT_NEEDS_A_NAME = "The day-of contact needs a name before this can be saved.";
const NO_SAVING_IN_A_PREVIEW = "A room timeline preview is showing, and nothing can be saved until it ends.";
const CHOICE_STILL_TO_MAKE = "What you typed is not saved. Keep editing to choose between yours and what is saved now.";
const lastSaveUnknown = (isFor: SheetIsFor): string => `Your last save had no answer, so it may or may not be on the ${isFor}. Saving now checks that first.`;
const CHECKING_LAST_SAVE = "Checking your last save first…";
const SAVED_BUT_NOT_SINCE = "Saved. What you have typed since is not saved yet.";
/** The footer's own buttons are pressed by thumb too. */
const footerButtonSize: React.CSSProperties = { minHeight: 44, minWidth: 64 };
const CLOSING_ONCE_SAVED = "Closing once this is saved.";
const LEAVING_ONCE_SAVED = "Leaving once this is saved.";
const FORM_PADDING = 18;
/** Where the text begins, from either side: over the planner everywhere the same, on a page of its own the stylesheet's to say. */
const INSET = "var(--ed-inset, 18px)";
/** The footer's own padding. */
const FOOTER_PADDING = 18;
/** The height "More below" covers at the foot of the footer, kept clear below a failure brought into view. */
const ROOM_FOR_MORE_BELOW = 56;

/** How long a save is waited for before the sheet says it has had no answer. */
const SAVE_ANSWER_MS = 15_000;
const NO_ANSWER = "The server did not answer in time.";
const lastSaveNotChecked = (isFor: SheetIsFor): string =>
  `Your last save had no answer, and the ${isFor} couldn't be read to check it. What you typed is still here and may not be saved: check your connection, then save again.`;
/** A request of a save, waited for no longer than the save itself. */
type InTime = <T>(request: Promise<T>) => Promise<T>;

/** The remembered-note step found the layout's note changed since the sheet opened. */
const noteChangedSinceOpened = (isFor: SheetIsFor): string => `This ${isFor}'s allergy note has changed since you opened it. ${isFor === "plan" ? "Reload the page" : "Reopen the details"} to see it.`;

/**
 * The allergy note the layout holds now, read as the sheet reads it when it
 * opens. Null when the layout's details no longer read: the note on the sheet
 * then cannot be shown to be the one the layout holds.
 */
async function layoutAllergyNoteNow(configId: string): Promise<string | null> {
  const config = await getConfig(configId);
  return allergyNoteIn(config.metadata);
}

/** Nothing kept from the sheet is left to save: it is on the layout as it stands, and no save of it can still change that. */
function isOnTheLayout(kept: KeptDetails, held: EventInstructions): boolean {
  return kept.ticked === null && !contactWaitsForName(kept.draft.dayOfContact)
    && (kept.unanswered === null || Date.now() >= kept.unanswered.until)
    && JSON.stringify(normalizeForSave(kept.draft, held)) === JSON.stringify(held);
}

/** The layout as it is read after a save that had no answer. */
interface CheckedLayout extends CheckedSave {
  readonly held: ReadInstructions;
  readonly reading: LayoutReading | null;
}

/**
 * What became of a save that had no answer, from the layout as it is read now
 * (T-935); null when that cannot be told, because it was not read, or what
 * that save changed does not read there. `known`: the fields the sheet already
 * knew it can't show.
 */
async function checkUnansweredSave(
  layout: Promise<{ readonly metadata?: unknown }>, opened: EventInstructions, sent: EventInstructions, draft: EventInstructions,
  known: readonly UnreadInstruction[],
): Promise<CheckedLayout | null> {
  try {
    const read = await layout;
    const held = detailsSaved({ metadata: read.metadata }) ?? null;
    const checked = held === null || hidesWhatWasSent(held.unread, known, opened, sent) ? null : openedAfterUnanswered(opened, sent, held.instructions, draft);
    return held === null || checked === null ? null : { ...checked, held, reading: layoutReading(read, held) };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Pure helpers — exported for unit tests
// ---------------------------------------------------------------------------

export interface SaveBlockedInput {
  readonly saving: boolean;
  readonly loading: boolean;
  readonly configId: string | null;
  readonly state: EventInstructions | null;
}

/**
 * True when the Save button must be disabled. Blocks on: in-flight save,
 * hydration still running, no config to save against, form not yet
 * materialised, or an incomplete day-of contact (server schema requires
 * a non-empty name).
 */
export function computeSaveBlocked(input: SaveBlockedInput): boolean {
  if (input.saving) return true;
  if (input.loading) return true;
  if (input.configId === null) return true;
  if (input.state === null) return true;
  if (contactHasNoName(input.state.dayOfContact)) return true;
  return false;
}

/** A day-of contact was added and has no name: nothing can be saved until it has one (the API needs it). */
function contactHasNoName(contact: EventInstructions["dayOfContact"]): boolean {
  return contact !== null && contact.name.trim().length === 0;
}

/**
 * That contact has something else typed in it. normalizeForSave leaves such a
 * contact out, so nothing but this says there is work here that is not saved.
 */
export function contactWaitsForName(contact: EventInstructions["dayOfContact"]): boolean {
  return contact !== null && contactHasNoName(contact) && [contact.role, contact.phone, contact.email].some((field) => field.trim() !== "");
}

/**
 * Collapse a day-of contact with an empty name to `null` before we
 * PATCH the server. The server schema has `name: z.string().min(1)`,
 * which would otherwise turn an empty-name draft into a silent 400
 * that discards every other edit in the same payload.
 */
export function normalizeForSave(state: EventInstructions, opened: EventInstructions | null = null): EventInstructions {
  const dayOfContact = state.dayOfContact !== null && state.dayOfContact.name.trim().length === 0
    ? null
    : state.dayOfContact;
  // T-648: Martyn's Law entries are trimmed and an empty record is dropped
  // (undefined is omitted from the PATCH body), so opening the block without
  // entering anything never writes a key or moves the sheet's sourceHash.
  // An entered record always travels with the save: the sheet sends its whole
  // set, so one left out would be saved as removed.
  // What was added and never touched is left out (T-1016).
  return { ...withoutWhatIsBlank(state, opened), dayOfContact, protectedPremises: normalizeProtectedPremises(state.protectedPremises) };
}

// ---------------------------------------------------------------------------
// Section / Field wrappers
// ---------------------------------------------------------------------------

function Section({ part, hint, notes, wayBack, children }: {
  part: SectionKey; hint?: string; notes: FieldNotes; children: React.ReactNode;
  /** What was just taken off it, with its Undo. */
  wayBack?: React.ReactElement | null;
}): React.ReactElement {
  const titleId = useId();
  return (
    <section data-part={part} aria-labelledby={titleId}>
      <h3 id={titleId} data-title="" tabIndex={-1} className="event-details__title" style={{ color: INK.title }}>
        {SECTION_TITLES[part]}
      </h3>
      {hint !== undefined && <div className="event-details__label" style={{ color: INK.quiet, margin: "2px 0 6px" }}>{hint}</div>}
      {notes.atHead(part)}
      {wayBack}
      {children}
    </section>
  );
}

function Field({ label, children, error, under }: {
  label: string; children: React.ReactNode; error?: string | null;
  /** What the sheet says about the field, outside its label: in it, that would be part of the field's name. */
  under?: readonly React.ReactElement[];
}): React.ReactElement {
  const labelled = (
    <label style={{ display: "flex", flexDirection: "column", gap: 3 }}>
      <span className="event-details__label event-details__label--name" style={{ color: INK.quiet }}>{label}</span>
      {children}
      {error !== undefined && error !== null && (
        <span className="event-details__label" style={{ color: ERROR_INK }}>{error}</span>
      )}
    </label>
  );
  return under === undefined ? labelled : <div>{labelled}{under}</div>;
}

/** The edge that shows where a field is: 3 to 1 on the card and on the field. */
const FIELD_EDGE = INK.fieldEdge;

/** What every field on the sheet carries. Its sizes, which touch changes, are in EventDetailsPanel.css. */
const field = {
  className: "event-details__field",
  style: { borderRadius: 4, background: INK.field, color: INK.text, border: `1px solid ${FIELD_EDGE}`, fontFamily: "inherit" },
} as const;

const primaryBtnStyle: React.CSSProperties = {
  padding: "8px 16px", fontSize: SIZE.said, fontWeight: 600,
  background: INK.primary, color: INK.onPrimary,
  border: "none", borderRadius: 6, cursor: "pointer",
  fontFamily: "inherit",
};

const quietButton = {
  className: "event-details__quiet",
  style: { background: "transparent", color: INK.quiet, border: `1px solid ${INK.edge}`, borderRadius: 6, cursor: "pointer", fontFamily: "inherit" },
} as const;

const removeButton = {
  className: "event-details__remove",
  style: { background: "transparent", color: INK.quiet, border: `1px solid ${INK.edge}`, borderRadius: 4, cursor: "pointer", fontFamily: "inherit" },
} as const;

/** What adds a part of the sheet, or another line to it. `hasNone`: there is nothing of its kind yet. */
function Adds({ onAdd, hasNone = true, children }: { readonly onAdd: () => void; readonly hasNone?: boolean; readonly children: string }): React.ReactElement | null {
  if (useOnlyToRead()) return hasNone ? <NothingRecorded /> : null;
  return <button type="button" onClick={onAdd} data-adds="" {...quietButton}>{children}</button>;
}

// ---------------------------------------------------------------------------
// Accessibility editor — flags, hearing-loop zone, wheelchair spaces,
// large-print programmes, free-text notes. The "hearing loop requires a
// zone" cross-field invariant is not enforced client-side here because
// the extractor handles a null-zone case explicitly (it surfaces a
// "planner action required" note in the callout rather than failing the
// submit). Surfacing both states is more honest than client-side gating.
// ---------------------------------------------------------------------------

interface AccessibilityEditorProps {
  readonly value: AccessibilityRequirements;
  readonly notes: FieldNotes;
  readonly onChange: (patch: Partial<AccessibilityRequirements>) => void;
  readonly onClear: () => void;
}

function AccessibilityEditor({ value, notes, onChange, onClear }: AccessibilityEditorProps): React.ReactElement {
  const clampInt = (raw: string, max: number): number => {
    const n = Number.parseInt(raw, 10);
    if (Number.isNaN(n) || n < 0) return 0;
    return Math.min(n, max);
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        <CheckboxField
          label="Hearing loop required"
          checked={value.hearingLoopRequired}
          onChange={(next) => { onChange({ hearingLoopRequired: next }); }}
        />
        {value.hearingLoopRequired && (
          <div style={{ marginLeft: 22 }}>
            <Field label="Zone the loop should cover">
              <select
                value={value.hearingLoopZone ?? ""}
                onChange={(e) => {
                  const raw = e.target.value;
                  const zone: Zone | null = raw === "" ? null : (raw as Zone);
                  onChange({ hearingLoopZone: zone });
                }}
                {...field}
              >
                <option value="">Not set — planner action required</option>
                {ZONES.map((z) => <option key={z} value={z}>{z}</option>)}
              </select>
            </Field>
          </div>
        )}
        <CheckboxField
          label="Sign-language interpreter"
          checked={value.signLanguageInterpreter}
          onChange={(next) => { onChange({ signLanguageInterpreter: next }); }}
        />
        <CheckboxField
          label="Step-free access required"
          checked={value.stepFreeRouteRequired}
          onChange={(next) => { onChange({ stepFreeRouteRequired: next }); }}
        />
      </div>

      <div className="event-details__pair">
        <Field label="Wheelchair spaces (0–50)">
          <input
            type="number" inputMode="numeric" min={0} max={50}
            value={value.wheelchairSpaces}
            onChange={(e) => { onChange({ wheelchairSpaces: clampInt(e.target.value, 50) }); }}
            {...field}
          />
        </Field>
        <Field label="Large-print programmes (0–500)">
          <input
            type="number" inputMode="numeric" min={0} max={500}
            value={value.largePrintProgrammes}
            onChange={(e) => { onChange({ largePrintProgrammes: clampInt(e.target.value, 500) }); }}
            {...field}
          />
        </Field>
      </div>

      <Field label="Notes">
        <textarea
          value={value.notes}
          onChange={(e) => { onChange({ notes: e.target.value }); }}
          rows={3}
          placeholder="BSL interpreter stage-left. Assistance dogs welcome."
          {...field}
          {...notes.ties("accessibility.notes")}
        />
      </Field>
      {notes.under("accessibility.notes")}

      <ToChange>
        <button type="button" onClick={onClear} {...quietButton}>
          Remove accessibility block
        </button>
      </ToChange>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Dietary editor — six per-diet counts + free-text allergy note.
// Lays the six counts out in two rows of three so the form is scannable
// without scrolling on a typical desktop panel.
// ---------------------------------------------------------------------------

interface DietaryEditorProps {
  readonly value: DietarySummary;
  /** The guests expected, where the sheet is told of them (DetailsPageLayout); undefined where the planner knows. */
  readonly guests: number | null | undefined;
  readonly notes: FieldNotes;
  readonly onChange: (patch: Partial<DietarySummary>) => void;
  readonly onClear: () => void;
  /** The "remember these" opt-in, offered on a client's own layout. Its
   *  words say how long the note is kept after an event either way. */
  readonly memoryControl?: React.ReactNode;
}

function DietaryEditor({ value, guests, notes, onChange, onClear, memoryControl }: DietaryEditorProps): React.ReactElement {
  const allergyHintId = useId();
  const totalId = useId();
  const isFor = useSheetIsFor();
  const sheet = isFor === "plan" ? "setup sheet" : "event sheet";
  const clampInt = (raw: string): number => {
    const n = Number.parseInt(raw, 10);
    if (Number.isNaN(n) || n < 0) return 0;
    return Math.min(n, 10000);
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <div role="group" aria-label="Dietary counts" aria-describedby={totalId} className="event-details__counts">
        {DIETARY_FIELDS.map(({ key, label }) => (
          <Field key={key} label={label}>
            <input
              type="number" inputMode="numeric" min={0} max={10000}
              value={value[key]}
              onChange={(e) => { onChange({ [key]: clampInt(e.target.value) } as Partial<DietarySummary>); }}
              {...field}
              {...notes.ties(`dietary.${key}`)}
            />
          </Field>
        ))}
      </div>
      <EventDetailsDietaryTotal id={totalId} counts={value} guests={guests} />

      <Field label="Other allergies / notes">
        <textarea
          value={value.otherAllergies}
          onChange={(e) => { onChange({ otherAllergies: e.target.value }); }}
          rows={2}
          placeholder="One guest: shellfish, severe. Two guests: sesame intolerance."
          {...field}
          {...notes.ties("dietary.otherAllergies", allergyHintId)}
        />
      </Field>
      {notes.under("dietary.otherAllergies")}
      {/* What happens to the note, said where it is written (fix-first 18).
          On a client's own layout the opt-in beneath, whose words are the
          consent that is recorded, says how long it is kept after an event,
          so the line gives only what that leaves out. */}
      <p id={allergyHintId} style={{ margin: 0, fontSize: SIZE.line, lineHeight: 1.45, color: INK.quiet }}>
        {memoryControl === undefined ? (
          <>
            Allergens and numbers, not guests&apos; names. The note is printed on the {sheet} and removed{" "}
            {KEPT_AFTER_THE_EVENT}. With no dated event, it is removed {keptWithoutAnEvent(isFor)}. {keptForALaterDate(isFor)}
          </>
        ) : (
          <>
            Allergens and numbers, not guests&apos; names. The note is printed on the {sheet}. With no dated event, this{" "}
            {isFor}&apos;s note is removed {keptWithoutAnEvent(isFor)}. {keptForALaterDate(isFor)}
          </>
        )}
      </p>
      {memoryControl}

      <ToChange>
        <button type="button" onClick={onClear} {...quietButton}>
          Remove dietary block
        </button>
      </ToChange>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Phase deadline editor: one row for each deadline, named by its number.
// ---------------------------------------------------------------------------

/** What a list on the sheet needs to say what was just taken off it, and to put it back. */
interface TakesOff {
  /** What was last taken off this section, while there is a place for it. */
  readonly takenOff: Removal | null;
  readonly onPutBack: (removal: Removal) => void;
  readonly onRemove: (what: Removed) => void;
}

/** The rows of a list, with what was taken off it said where it stood. */
function withWayBack(rows: readonly React.ReactElement[], at: number | null, removal: Removal | null, onPutBack: (removal: Removal) => void): readonly React.ReactElement[] {
  if (at === null || removal === null) return rows;
  return [...rows.slice(0, at), <EventDetailsTakenOff key="taken-off" removal={removal} onPutBack={onPutBack} />, ...rows.slice(at)];
}

interface PhaseDeadlineEditorProps extends TakesOff {
  readonly value: readonly PhaseDeadline[];
  /** The venue's. */
  readonly timeZone: string;
  readonly notes: FieldNotes;
  readonly onAdd: () => void;
  readonly onUpdate: (index: number, patch: Partial<PhaseDeadline>) => void;
}

function PhaseDeadlineEditor({ value, timeZone, notes, takenOff, onPutBack, onAdd, onUpdate, onRemove }: PhaseDeadlineEditorProps): React.ReactElement {
  const keys = useRowKeys(value);
  const rows = value.map((d, i) => (
    <div key={keys[i]} className="event-details__item">
      <div className="event-details__row event-details__row--deadline">
        <select
          value={d.phase} aria-label={`${deadlineName(i)}, phase`} data-cell="kind"
          onChange={(e) => { onUpdate(i, { phase: e.target.value as SetupPhase }); }}
          {...field}
        >
          {SETUP_PHASES.map((p) => <option key={p} value={p}>{PHASE_METADATA[p].label}</option>)}
        </select>
        <EventDetailsTimeField
          value={d.deadline} aria-label={`${deadlineName(i)}, date and time`} data-cell="at"
          timeZone={timeZone}
          onChange={(deadline) => { onUpdate(i, { deadline }); }}
          {...field}
          {...notes.ties(`phaseDeadlines.${String(i)}.deadline`)}
        />
        <input
          type="text" value={d.reason} aria-label={`${deadlineName(i)}, reason`} data-cell="words"
          onChange={(e) => { onUpdate(i, { reason: cutToLength(e.target.value, 200) }); }}
          placeholder="Reason (optional)"
          {...field}
        />
        <ToChange>
          <button
            type="button" aria-label={`Remove ${deadlineName(i)}`} data-cell="remove" data-takes-off={removalMark({ kind: "deadline", index: i })}
            onClick={() => { onRemove({ kind: "deadline", index: i }); }}
            {...removeButton}
          >
            ×
          </button>
        </ToChange>
      </div>
      {notes.under(`phaseDeadlines.${String(i)}.deadline`)}
    </div>
  ));
  return (
    <>
      {withWayBack(rows, takenOff?.what.kind === "deadline" ? takenOff.what.index : null, takenOff, onPutBack)}
      {value.length < MOST_DEADLINES && <Adds onAdd={onAdd} hasNone={value.length === 0}>+ Add deadline</Adds>}
    </>
  );
}

// ---------------------------------------------------------------------------
// Door schedule editor — add doors, add events per door, tune labels/kinds.
// ---------------------------------------------------------------------------

interface DoorScheduleEditorProps extends TakesOff {
  readonly value: DoorSchedule;
  /** The venue's. */
  readonly timeZone: string;
  readonly notes: FieldNotes;
  readonly onAddDoor: () => void;
  readonly onUpdateDoorLabel: (doorIdx: number, label: string) => void;
  readonly onAddEvent: (doorIdx: number) => void;
  readonly onUpdateEvent: (
    doorIdx: number,
    eventIdx: number,
    patch: Partial<DoorEvent>,
  ) => void;
}

function DoorScheduleEditor(props: DoorScheduleEditorProps): React.ReactElement {
  const { value, takenOff } = props;
  const keys = useRowKeys(value.entries);
  const doors = value.entries.map((door, doorIdx) => <DoorEditor key={keys[doorIdx]} {...props} door={door} doorIdx={doorIdx} />);
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      {withWayBack(doors, takenOff?.what.kind === "door" ? takenOff.what.index : null, takenOff, props.onPutBack)}

      <ToChange>
        {value.entries.length < MOST_DOORS && (
          <button type="button" onClick={props.onAddDoor} {...quietButton}>
            + Add door
          </button>
        )}

        <button type="button" onClick={() => { props.onRemove({ kind: "section", section: "doorSchedule" }); }} {...quietButton}>
          Remove door schedule
        </button>
      </ToChange>
    </div>
  );
}

function DoorEditor({ door, doorIdx, timeZone, notes, takenOff, onPutBack, onRemove, onUpdateDoorLabel, onAddEvent, onUpdateEvent }: DoorScheduleEditorProps & {
  readonly door: DoorScheduleEntry;
  readonly doorIdx: number;
}): React.ReactElement {
  const keys = useRowKeys(door.events);
  const name = doorName(door, doorIdx);
  const labelAt = `doorSchedule.entries.${String(doorIdx)}.label`;
  const times = door.events.map((ev, eventIdx) => {
    const called = doorTimeName(door, doorIdx, eventIdx);
    const heldAt = `doorSchedule.entries.${String(doorIdx)}.events.${String(eventIdx)}.at`;
    return (
      <div key={keys[eventIdx]} className="event-details__item">
        <div className="event-details__row event-details__row--time">
          <select
            value={ev.kind} aria-label={`${called}, open or lock`} data-cell="kind"
            onChange={(e) => { onUpdateEvent(doorIdx, eventIdx, { kind: e.target.value as DoorEventType }); }}
            {...field}
          >
            {DOOR_EVENT_TYPES.map((k) => (
              <option key={k} value={k}>{k === "open" ? "Open" : "Lock"}</option>
            ))}
          </select>
          <EventDetailsTimeField
            value={ev.at} aria-label={`${called}, date and time`} data-cell="at"
            timeZone={timeZone}
            onChange={(at) => { onUpdateEvent(doorIdx, eventIdx, { at }); }}
            {...field}
            {...notes.ties(heldAt)}
          />
          <input
            type="text" value={ev.note} aria-label={`${called}, note`} data-cell="words"
            onChange={(e) => { onUpdateEvent(doorIdx, eventIdx, { note: cutToLength(e.target.value, 200) }); }}
            placeholder="Note (optional) — e.g. after VIP arrival"
            {...field}
          />
          <ToChange>
            <button
              type="button" aria-label={`Remove ${called}`} data-cell="remove" data-takes-off={removalMark({ kind: "doorTime", door: doorIdx, index: eventIdx })}
              onClick={() => { onRemove({ kind: "doorTime", door: doorIdx, index: eventIdx }); }}
              {...removeButton}
            >
              ×
            </button>
          </ToChange>
        </div>
        {notes.under(heldAt)}
      </div>
    );
  });
  return (
    <div style={{ padding: 10, border: `1px solid ${INK.edge}`, borderRadius: 6, background: INK.part }}>
      <div style={{ marginBottom: 8 }}>
        <div className="event-details__row event-details__row--door">
          <input
            type="text" value={door.label} aria-label={`Door ${String(doorIdx + 1)}, label`}
            onChange={(e) => { onUpdateDoorLabel(doorIdx, e.target.value); }}
            placeholder="Door label — e.g. Front door, Side door (Garthamlock St)"
            {...field}
            {...notes.ties(labelAt)}
          />
          <ToChange>
            <button
              type="button" aria-label={`Remove ${name}`} data-takes-off={removalMark({ kind: "door", index: doorIdx })}
              onClick={() => { onRemove({ kind: "door", index: doorIdx }); }}
              {...removeButton}
            >
              ×
            </button>
          </ToChange>
        </div>
        {notes.under(labelAt)}
      </div>

      {withWayBack(times, takenOff?.what.kind === "doorTime" && takenOff.what.door === doorIdx ? takenOff.what.index : null, takenOff, onPutBack)}

      {door.events.length < MOST_DOOR_TIMES && (
        <ToChange>
          <button type="button" onClick={() => { onAddEvent(doorIdx); }} className={quietButton.className} style={{ ...quietButton.style, marginTop: 4 }}>
            + Add open / lock event<span className="vv-sr-only"> to {name}</span>
          </button>
        </ToChange>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Martyn's Law readiness editor (T-648). Every control starts unset and
// says so ("Not checked", "Not set"); the operator chooses each value. The
// briefing time clears back to unset rather than to a guessed hour.
// ---------------------------------------------------------------------------

type TriState = "unset" | "yes" | "no";

function toTriState(value: boolean | undefined): TriState {
  return value === undefined ? "unset" : value ? "yes" : "no";
}

function fromTriState(value: TriState): boolean | undefined {
  return value === "unset" ? undefined : value === "yes";
}

interface ProtectedPremisesEditorProps {
  readonly value: ProtectedPremises;
  /** The venue's, and a line that says so where this device's clock says another time. */
  readonly timeZone: string;
  readonly byTheVenuesClock: string | undefined;
  readonly notes: FieldNotes;
  readonly onChange: (change: (current: ProtectedPremises) => ProtectedPremises) => void;
  readonly onClear: () => void;
}

function ProtectedPremisesEditor({ value, timeZone, byTheVenuesClock, notes, onChange, onClear }: ProtectedPremisesEditorProps): React.ReactElement {
  const briefingLineId = useId();
  const [briefingUnfinished, setBriefingUnfinished] = useState(false);
  const briefingLine = briefingUnfinished && value.briefingAt === undefined ? "Left out until it has a date and a time." : byTheVenuesClock;
  const updateProcedure = (procedure: ProtectionProcedure, patch: Partial<ProcedureBriefing>): void => {
    onChange((current) => ({
      ...current,
      procedures: { ...current.procedures, [procedure]: { ...current.procedures?.[procedure], ...patch } },
    }));
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <Field label="Responsible person">
        <input
          type="text" value={value.responsiblePerson ?? ""}
          onChange={(e) => { const next = cutToLength(e.target.value, 200); onChange((current) => ({ ...current, responsiblePerson: next })); }}
          placeholder="Person or organisation in control of the premises for this event"
          {...field}
          {...notes.ties("protectedPremises.responsiblePerson")}
        />
      </Field>

      <div className="event-details__pair">
        <Field label="Lead on duty">
          <input
            type="text" value={value.dutyLead?.name ?? ""}
            onChange={(e) => { const name = cutToLength(e.target.value, 120); onChange((current) => ({ ...current, dutyLead: { ...current.dutyLead, name } })); }}
            placeholder="Who leads the procedures"
            {...field}
            {...notes.ties("protectedPremises.dutyLead.name")}
          />
        </Field>
        <Field label="Their role">
          <input
            type="text" value={value.dutyLead?.role ?? ""}
            onChange={(e) => { const role = cutToLength(e.target.value, 120); onChange((current) => ({ ...current, dutyLead: { ...current.dutyLead, role } })); }}
            placeholder="Duty manager, head of security…"
            {...field}
            {...notes.ties("protectedPremises.dutyLead.role")}
          />
        </Field>
      </div>

      <div>
        <div className="event-details__label event-details__label--name" style={{ color: INK.quiet }}>Staff briefed on</div>
        <div style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 6 }}>
          {PROTECTION_PROCEDURES.map((procedure) => {
            const briefing = value.procedures?.[procedure];
            const copy = PROTECTION_PROCEDURE_COPY[procedure];
            return (
              <div key={procedure} style={{ padding: 10, border: `1px solid ${INK.edge}`, borderRadius: 6, background: INK.part }}>
                <ChoiceGroup
                  legend={copy.label}
                  description={copy.description}
                  value={toTriState(briefing?.briefed)}
                  options={[
                    { value: "unset", label: "Not checked" },
                    { value: "yes", label: "Briefed" },
                    { value: "no", label: "Not briefed" },
                  ]}
                  onChange={(next) => { updateProcedure(procedure, { briefed: fromTriState(next) }); }}
                />
                <input
                  type="text" value={briefing?.note ?? ""}
                  aria-label={`${copy.label} note or document reference`}
                  onChange={(e) => { updateProcedure(procedure, { note: cutToLength(e.target.value, PROCEDURE_NOTE_MAX) }); }}
                  placeholder="Note or document reference (optional)"
                  className={field.className}
                  style={{ ...field.style, marginTop: 8 }}
                  {...notes.ties(`protectedPremises.procedures.${procedure}.note`)}
                />
              </div>
            );
          })}
        </div>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "1fr auto", gap: 6, alignItems: "end" }}>
        <Field label="Team briefing time">
          <EventDetailsTimeField
            value={value.briefingAt ?? NO_WHOLE_TIME}
            timeZone={timeZone}
            onChange={(at) => { onChange((current) => ({ ...current, briefingAt: isWholeTime(at) ? at : undefined })); }}
            onLeft={setBriefingUnfinished}
            {...field}
            aria-describedby={briefingLine === undefined ? undefined : briefingLineId}
          />
        </Field>
        {value.briefingAt !== undefined && (
          <ToChange>
            <button type="button" onClick={() => { onChange((current) => ({ ...current, briefingAt: undefined })); }} {...quietButton}>
              Clear time
            </button>
          </ToChange>
        )}
      </div>
      {briefingLine !== undefined && <p id={briefingLineId} style={{ margin: "-8px 0 0", fontSize: SIZE.line, color: INK.quiet }}>{briefingLine}</p>}

      <div style={{ padding: 10, border: `1px solid ${INK.edge}`, borderRadius: 6, background: INK.part }}>
        <ChoiceGroup
          legend="Door supervision"
          value={toTriState(value.doorSupervision?.arranged)}
          options={[
            { value: "unset", label: "Not set" },
            { value: "yes", label: "Arranged" },
            { value: "no", label: "Not arranged" },
          ]}
          onChange={(next) => { onChange((current) => ({ ...current, doorSupervision: { ...current.doorSupervision, arranged: fromTriState(next) } })); }}
        />
        <input
          type="text" value={value.doorSupervision?.note ?? ""}
          aria-label="Door supervision note"
          onChange={(e) => { const note = cutToLength(e.target.value, PROCEDURE_NOTE_MAX); onChange((current) => ({ ...current, doorSupervision: { ...current.doorSupervision, note } })); }}
          placeholder="Note (optional)"
          className={field.className}
                  style={{ ...field.style, marginTop: 8 }}
          {...notes.ties("protectedPremises.doorSupervision.note")}
        />
      </div>

      <Field label="Notes">
        <textarea
          value={value.notes ?? ""}
          onChange={(e) => { const typed = e.target.value; onChange((current) => ({ ...current, notes: typed })); }}
          rows={3}
          {...field}
          {...notes.ties("protectedPremises.notes")}
        />
      </Field>
      {notes.under("protectedPremises.notes")}

      <ToChange>
        <button type="button" onClick={onClear} {...quietButton}>
          Remove Martyn's Law block
        </button>
      </ToChange>
    </div>
  );
}

// ---------------------------------------------------------------------------
// ChoiceGroup — a labelled set of native radios (arrow keys move between
// them; the focus ring is the browser's own).
// ---------------------------------------------------------------------------

interface ChoiceGroupProps<T extends string> {
  readonly legend: string;
  readonly description?: string;
  readonly value: T;
  readonly options: readonly { readonly value: T; readonly label: string }[];
  readonly onChange: (next: T) => void;
}

function ChoiceGroup<T extends string>({ legend, description, value, options, onChange }: ChoiceGroupProps<T>): React.ReactElement {
  const name = useId();
  const descriptionId = `${name}-description`;
  return (
    <fieldset
      aria-describedby={description === undefined ? undefined : descriptionId}
      style={{ border: "none", margin: 0, padding: 0, minWidth: 0 }}
    >
      <legend style={{ padding: 0, fontSize: SIZE.said, fontWeight: 600, color: INK.text }}>{legend}</legend>
      {description !== undefined && (
        <div id={descriptionId} className="event-details__label" style={{ color: INK.quiet, marginTop: 1 }}>{description}</div>
      )}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 6 }}>
        {options.map((option) => {
          const checked = option.value === value;
          return (
            <label
              key={option.value}
              className="event-details__choice"
              style={{
                borderRadius: 999, cursor: "pointer",
                border: `1px solid ${checked ? INK.accent : INK.edge}`,
                background: checked ? INK.picked : "transparent",
                color: checked ? INK.title : INK.quiet,
              }}
            >
              <input
                type="radio" name={name} value={option.value} checked={checked}
                onChange={() => { onChange(option.value); }}
                style={{ accentColor: INK.primary, margin: 0, cursor: "pointer" }}
              />
              {option.label}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

// ---------------------------------------------------------------------------
// Checkbox field — labeled checkbox used by the accessibility editor.
// ---------------------------------------------------------------------------

interface CheckboxFieldProps {
  readonly label: string;
  readonly checked: boolean;
  readonly onChange: (next: boolean) => void;
}

function CheckboxField({ label, checked, onChange }: CheckboxFieldProps): React.ReactElement {
  return (
    <label className="event-details__check" style={{ color: INK.text, cursor: "pointer" }}>
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => { onChange(e.target.checked); }}
        style={{ accentColor: INK.primary, cursor: "pointer" }}
      />
      {label}
    </label>
  );
}
