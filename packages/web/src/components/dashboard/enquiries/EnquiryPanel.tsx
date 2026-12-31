import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent, type ReactElement, type ReactNode, type RefObject } from "react";
import { CLOSED_ENQUIRY_STATES, occasionLabel } from "@omnitwin/types";
import { Link } from "react-router-dom";
import { ArrowLeft, ArrowUpRight, ChevronDown, ChevronUp, X } from "lucide-react";
import type { DecisionEmail, EnquiryReplies, EnquiryReply as SentReply, RecordFirstResponseResult } from "@omnitwin/types";
import { getDecisionEmail, getEnquiryReplies, type Enquiry, type StatusHistoryEntry } from "../../../api/enquiries.js";
import { ActivityIndicator, ActivityStatus } from "../../shared/Activity.js";
import { GuestNumbers } from "../../shared/guest-numbers/GuestNumbers.js";
import { AIDraftPanel } from "../../ai/AIDraftPanel.js";
import { telHref } from "../../hallkeeper/sheet-facts.js";
import { draftEnquirySummary } from "../../../api/ai-assistant.js";
import { useAIDraftsAvailable } from "../../../hooks/use-ai-drafts-available.js";
import { invitesToVenue, movesEnquiry } from "../../../lib/role-capabilities.js";
import { statedGuestCount } from "../../../lib/stated-guest-count.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { StageChip } from "./EnquiryStages.js";
import { EnquiryReply } from "./EnquiryReply.js";
import { EnquiryReplyComposer, type ReplyDesk } from "./EnquiryReplyComposer.js";
import { EnquiryDecisionEmail } from "./EnquiryDecisionEmail.js";
import { emailSaid } from "./email-later.js";
import { LongWords } from "./LongWords.js";
import { SentReplyRow } from "./SentReplyRow.js";
import { useWatchedRead } from "./use-watched-read.js";
import { EnquiryNameText, enquiryName } from "./EnquiryLedger.js";
import type { RoomPhoto } from "./enquiry-room-photo.js";
import type { EnquiryStanding } from "./enquiry-standing.js";
import type { VenueRoom } from "./use-venue-rooms.js";
import { theRoom } from "../proposals/template-format.js";
import { useFocusKept } from "../proposals/use-focus-kept.js";
import { useDeskWords, useUnsavedRecords, type KeptRecord } from "../desk-words.js";
import { NotesOn } from "../notes/NotesOn.js";
import { NOTE_WORDS, noteRecord, offersDecision } from "./decision-note.js";
import {
  enquiryAddress, eventDateLong, eventDateParts, eventLead, eventWeekday, isLoggedCall, relativeAge, requestKind, requestNext, requestWords,
  sourceWords, stageLabel, stageTone, venueMoment, type AccessReader, type RequestKind,
} from "./enquiry-desk-format.js";
import { SiteImage } from "../../shared/SiteImage.js";

// ---------------------------------------------------------------------------
// The decision panel: one enquiry, the facts a booker decides on in large
// type, what the client wrote, the reply to them, and the next step.
// Approving or declining emails the client, so both ask once, inline, and say
// what will be sent; starting a review sends nothing and needs no
// confirmation. A caller who gave no email is sent nothing: both say so, and
// that somebody has to ring them.
//
// An enquiry that waits for its first reply opens with what they wrote and the
// letter that answers it, over the next step (T-1025): it is what most of them
// are opened for. The order is settled as the panel opens and stays, so that
// nothing moves under the hand that pressed Send. Any other enquiry has its
// next step first, and its reply after it.
//
// An access request or a Venviewer enquiry asks to book nothing, so it is
// never approved or declined (the API refuses both): it says what it asks
// for, and is marked done, or reopened, without an email.
// ---------------------------------------------------------------------------

/** A change the panel may ask the reader to confirm. */
export type ConfirmTarget = "under_review" | "approved" | "rejected" | "archived";
/** Every change the panel makes; reopening a request is never confirmed. */
export type TransitionTarget = ConfirmTarget | "submitted";

export interface PanelTransition {
  /** The decision being confirmed, or null. */
  readonly confirming: ConfirmTarget | null;
  /** The change being saved, or null. */
  readonly saving: TransitionTarget | null;
  readonly failure: string | null;
}

/** Where the enquiry stands in the Diary, for a reader of the enquiry's own
 *  venue's Diary (docs/design/enquiry-day-answer-2026-10-13). */
export interface PanelDiary {
  /** waiting: before the first read, so the slot is held blank; reading: a
   *  read is out, of the day or of the venue's rooms, and nothing can be said
   *  yet; failed: nothing could be read. */
  readonly status: "waiting" | "reading" | "ready" | "failed";
  /** What is being read: "Reading the Diary…". */
  readonly reads: string;
  readonly standing: EnquiryStanding | null;
  /** The latest read failed: Try again is offered, and a kept answer stays. */
  readonly failed: boolean;
  /** What a failed read says: "The Diary could not be read for that day." */
  readonly failure: string;
  readonly reading: boolean;
  /** "14:02" once the answer on screen is more than two minutes old. */
  readonly readAt: string | null;
  /** What Approve says: null while the Diary is read for it. */
  readonly approve: string | null;
  /** "Hold a date in the Diary", for a Diary writer the drawer would let hold it. */
  readonly holdHref: string | null;
  /** "Open this day in the Diary", when there is a day asked for. */
  readonly dayHref: string | null;
  readonly onRetry: () => void;
}

/** "Write the proposal": the press that makes the enquiry's proposal, or finds the one there is. */
export interface PanelProposal {
  readonly making: boolean;
  /** Why it opened none, said beside it; null when nothing did not go through. */
  readonly failure: string | null;
  /** Nothing while it, or Create opportunity, is on its way: the button keeps the keyboard, so it can still be pressed. */
  readonly onWrite: () => void;
}

/** The enquiry's first reply, for a reader of its venue's reply time. */
export interface PanelReply {
  /** Whether this person records replies for this enquiry's venue. */
  readonly canRecord: boolean;
  /** When the enquiry arrived, if the reply-time alarm flags it. */
  readonly overdueSinceMs: number | null;
  readonly thresholdHours: number | null;
  readonly viewerId: string | null;
  /** What a letter sent from here is written and sent with. */
  readonly desk: ReplyDesk;
  readonly onRecorded: (result: RecordFirstResponseResult) => void;
}

const anyOnItsWay = ({ replies }: EnquiryReplies): boolean => replies.some(({ email }) => email.state === "going");
const decisionOnItsWay = ({ email }: DecisionEmail): boolean => email?.state === "going";

/** What a wait for the email of this enquiry's decision is known by. */
export const decisionOf = ({ id, state }: Pick<Enquiry, "id" | "state">): string => `${id}:${state}`;

function leftUntold(told: DecisionEmail | null): boolean {
  return (told?.email?.state === "not_sent" || told?.email?.state === "unknown") && told.toldSince === null;
}

/** What the first reply's line leaves out: the decision it speaks of was never emailed, or nobody can tell. */
function stampCorrected(enquiry: Enquiry, told: DecisionEmail | null): string | null {
  if (enquiry.firstResponseChannel !== "decision") return null;
  if (told?.email?.state === "not_sent") return "That email did not go, so it never reached them.";
  return told?.email?.state === "unknown" ? "Nobody can tell whether that email went." : null;
}

export interface PanelNavigation {
  readonly layout: "wide" | "single";
  /** "Back to enquiries", or "Back to profile" when a profile opened it. */
  readonly backLabel: string;
  readonly canPrevious: boolean;
  readonly canNext: boolean;
  readonly onClose: () => void;
  readonly onStep: (direction: 1 | -1) => void;
}

interface EnquiryPanelProps {
  readonly enquiry: Enquiry;
  /** Undefined while the venue's rooms are being read; null when unknown. */
  readonly room: VenueRoom | null | undefined;
  /** The venue's own rooms could not be read; the Diary's day may still name the room. */
  readonly venueUnread: boolean;
  readonly nowMs: number;
  readonly history: readonly StatusHistoryEntry[];
  readonly historyStatus: "loading" | "ready" | "error";
  readonly transition: PanelTransition;
  readonly stampKey: number | null;
  readonly announcement: string | null;
  /** Only the commercial team may create an opportunity; for anyone else the
   *  control is not offered at all, rather than offered and refused. */
  readonly canCreateOpportunity: boolean;
  readonly creatingOpportunity: boolean;
  /** Why Create opportunity failed, said beside it; null when it has not. */
  readonly opportunityFailure: string | null;
  /** Write the proposal, for whoever is offered Create opportunity. */
  readonly proposal: PanelProposal;
  /** Where the enquiry stands in the Diary; null when the reader reads no
   *  Diary for it (another venue's enquiry, or a role without the Diary). */
  readonly diary: PanelDiary | null;
  /** Only the venue's own team is offered an AI summary: the general AI
   *  drafts are charged to the venue and refuse anyone else (T-656). */
  readonly canDraftWithAI: boolean;
  /** When and how the venue first replied; null for a reader who does not
   *  see the venue's reply time (the API sends it to the venue's team only). */
  readonly reply: PanelReply | null;
  readonly navigation: PanelNavigation;
  readonly headingRef: RefObject<HTMLHeadingElement>;
  /** What the desk has to say while the list, which would say it, is hidden. */
  readonly news: ReactNode;
  readonly onRequest: (to: TransitionTarget, withNote: boolean) => void;
  readonly onConfirm: (note: string) => void;
  readonly onCancel: () => void;
  readonly onLetNoteGo: (to: ConfirmTarget) => void;
  readonly onCreateOpportunity: () => void;
  /** The guest numbers of this enquiry's event were changed, or found changed: the enquiry is read again. `followed` is the number it took. */
  readonly onGuestNumbers: (enquiry: Enquiry, followed: number | null) => void;
  /** The email of its decision, sent again from here, is on its way. */
  readonly onDecisionGoing: () => void;
}

function isEditable(target: EventTarget): boolean {
  return target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement
    || target instanceof HTMLSelectElement || (target instanceof HTMLElement && target.isContentEditable);
}

export function EnquiryPanel(props: EnquiryPanelProps): ReactElement {
  const { enquiry, room, nowMs, transition, navigation, headingRef } = props;
  const headingId = useId();
  const received = relativeAge(enquiry.createdAt, nowMs);
  const request = requestKind(enquiry.eventType);
  const kindLabel = request !== null ? requestWords(request).label : occasionLabel(enquiry.eventType) ?? "Enquiry";
  const eyebrow = `${kindLabel}${received === null ? "" : ` · received ${received}`}`;
  const source = sourceWords(enquiry.source);
  const address = enquiryAddress(enquiry);
  const roomUnread = props.venueUnread && room === null && enquiry.roomChosen !== false;
  // The room as the approval email names it, said also while its name is not read.
  const emailedRoom = enquiry.roomChosen === false ? null
    : room === undefined || roomUnread ? "their chosen room"
      : room === null ? null : theRoom(room.name);
  const photo = useOpeningPhoto(room?.photo ?? null, props.venueUnread);
  // Every move offered below is the venue's (review, decide, mark done,
  // reopen): a customer reading their own enquiry is offered none of them.
  const canMove = useAuthStore((state) => movesEnquiry(state.user, enquiry.venueId));

  const answers = request === null && enquiry.state !== "draft" ? props.reply : null;
  const replies = useWatchedRead(answers === null ? null : enquiry.id, (signal) => getEnquiryReplies(enquiry.id, signal), anyOnItsWay);
  const decided = request === null && canMove && (enquiry.state === "approved" || enquiry.state === "rejected");
  const told = useWatchedRead(decided ? decisionOf(enquiry) : null, (signal) => getDecisionEmail(enquiry.id, signal), decisionOnItsWay);
  // Answered, recorded or decided from here: the next letter goes by what stands now.
  const standsAt = `${enquiry.state} ${enquiry.firstResponseAt ?? ""}`;
  const stoodAt = useRef(standsAt);
  const { again: readRepliesAgain } = replies;
  useEffect(() => {
    if (stoodAt.current === standsAt) return;
    stoodAt.current = standsAt;
    readRepliesAgain();
  }, [standsAt, readRepliesAgain]);
  // A letter that has gone since tells them of the decision too: what is said under it is read again.
  const { again: readToldAgain } = told;
  const untold = leftUntold(told.value);
  const gone = replies.value === null ? null : replies.value.replies.filter(({ email }) => email.state === "sent").length;
  const goneBefore = useRef(gone);
  useEffect(() => {
    const before = goneBefore.current;
    goneBefore.current = gone;
    if (untold && gone !== null && before !== null && gone > before) readToldAgain();
  }, [gone, untold, readToldAgain]);
  // The email of their decision is a first reply once it has gone: the desk reads the enquiry that it has answered, once.
  const toldFirst = told.value?.email?.state === "sent" && (enquiry.firstResponseAt ?? null) === null;
  const onAnswered = answers?.desk.onAnswered;
  const answeredRef = useRef(onAnswered);
  useEffect(() => { answeredRef.current = onAnswered; });
  useEffect(() => { if (toldFirst) answeredRef.current?.(); }, [toldFirst]);
  // Said here, an email needs no notice later (email-later.ts).
  useEffect(() => {
    for (const { id, email } of replies.value?.replies ?? []) if (email.state !== "going") emailSaid(id);
  }, [replies.value]);
  useEffect(() => {
    if (told.value !== null && !decisionOnItsWay(told.value)) emailSaid(decisionOf(enquiry));
  }, [told.value, enquiry]);
  const [letterAsked, setLetterAsked] = useState(0);
  const [replyLeads] = useState(() => answers !== null && address !== null && (enquiry.firstResponseAt ?? null) === null
    && (enquiry.state === "submitted" || enquiry.state === "under_review"));

  const step = (event: KeyboardEvent<HTMLElement>): void => {
    if (event.altKey || event.ctrlKey || event.metaKey || isEditable(event.target)) return;
    if (event.key !== "j" && event.key !== "k") return;
    event.preventDefault();
    navigation.onStep(event.key === "j" ? 1 : -1);
  };

  // An event asked for, sent and still open: the API makes a proposal of no other.
  const writes = props.canCreateOpportunity && request === null && enquiry.state !== "draft" && !isOver(enquiry);

  const message = enquiry.message?.trim() ?? "";
  const theirWords = message !== "" && (
    <section className="enq-section">
      <h3>{isLoggedCall(enquiry) ? "Note of the call" : "Their message"}</h3>
      {replyLeads
        ? <LongWords words={message} className="enq-quote" whose={isLoggedCall(enquiry) ? "the note of the call" : "their message"} />
        : <blockquote className="enq-quote">{message}</blockquote>}
    </section>
  );
  const { diary } = props;
  const diarySays = diary === null ? undefined
    : diary.standing !== null ? `In the Diary: ${diary.standing.fact}` : diary.status === "failed" ? diary.failure : null;
  // What of theirs is confirmed: an approval tells them that they are booked, and there is nothing more to take on.
  const standing = props.diary?.standing ?? null;
  const booked = standing?.booked ?? null;
  const composer = answers !== null && (
    <EnquiryReplyComposer enquiry={enquiry} roomName={room === undefined ? undefined : room?.name ?? null} nowMs={nowMs}
      desk={answers.desk} replies={replies} diarySays={diarySays} asked={letterAsked} />
  );

  return (
    <section className="enq-panel" data-register="forest" aria-labelledby={headingId} onKeyDown={step}>
      <div className="enq-panel__body">
        <div className="enq-panel__bar">
          {navigation.layout === "single" ? (
            <button type="button" className="enq-back" onClick={navigation.onClose}>
              <ArrowLeft size={16} aria-hidden="true" /> {navigation.backLabel}
            </button>
          ) : (
            <div className="enq-steps">
              <button type="button" className="enq-back" onClick={() => { navigation.onStep(-1); }}
                disabled={!navigation.canPrevious} aria-keyshortcuts="k">
                <ChevronUp size={16} aria-hidden="true" /> Previous
              </button>
              <button type="button" className="enq-back" onClick={() => { navigation.onStep(1); }}
                disabled={!navigation.canNext} aria-keyshortcuts="j">
                <ChevronDown size={16} aria-hidden="true" /> Next
              </button>
            </div>
          )}
          {navigation.layout === "wide" && (
            <button type="button" className="enq-close" onClick={navigation.onClose} aria-label={navigation.backLabel}
              aria-keyshortcuts="Escape">
              <X size={18} aria-hidden="true" />
            </button>
          )}
        </div>
        {props.news}

        {request === null && photo !== null && <RoomPhotoBand photo={photo} />}
        <p className="enq-eyebrow">{eyebrow}</p>
        <h2 className="enq-panel__name" id={headingId} ref={headingRef} tabIndex={-1}><EnquiryNameText enquiry={enquiry} /></h2>
        <div className="enq-panel__status">
          <StageChip key={props.stampKey ?? "still"} state={enquiry.state} stamped={props.stampKey !== null}
            request={request !== null} />
          {request === null && source !== null && <span className="enq-source">{source}</span>}
        </div>
        <p className="vv-sr-only" role="status">{props.announcement}</p>
        {/* Up here until it is approved, above the letter that leads: the step
            below stays the state's own. Approved, it is that step. */}
        {enquiry.state !== "approved" && (writes || props.proposal.failure !== null) && (
          <WriteProposal proposal={props.proposal} offered={writes} held={props.creatingOpportunity} headingRef={headingRef} />
        )}

        {request === null
          ? <EnquiryFacts enquiry={enquiry} roomName={room === undefined ? undefined : room?.name ?? null}
              venueUnread={props.venueUnread} nowMs={nowMs} diary={props.diary} />
          : <p className="enq-request">{requestWords(request).ask}</p>}
        {/* An enquiry that is over keeps the number it ended with. */}
        {request === null && (
          <GuestNumbers eventId={isOver(enquiry) ? null : enquiry.eventId} venueId={enquiry.venueId} eventName={enquiryName(enquiry)}
            guests={enquiry.estimatedGuests} onNumbers={(_numbers, followed) => { props.onGuestNumbers(enquiry, followed); }} />
        )}

        {replyLeads && <>{theirWords}{composer}</>}

        <section className="enq-section">
          <h3>Next step</h3>
          <StagePath state={enquiry.state} request={request !== null} />
          {transition.confirming === null && <KeptNotes enquiry={enquiry} request={request !== null} onLetGo={props.onLetNoteGo} />}
          {transition.confirming !== null ? (
            <ConfirmStep enquiry={enquiry} to={transition.confirming} room={emailedRoom}
              diary={transition.confirming === "approved" ? props.diary : null} booked={booked}
              saving={transition.saving !== null} failure={transition.failure} onConfirm={props.onConfirm} onCancel={props.onCancel} />
          ) : request === null ? (
            <NextStep enquiry={enquiry} transition={transition} canMove={canMove} canCreateOpportunity={props.canCreateOpportunity} proposal={props.proposal} headingRef={headingRef}
              creatingOpportunity={props.creatingOpportunity} opportunityFailure={props.opportunityFailure}
              untold={untold} booked={standing !== null ? booked : told.value?.bookedNow === true ? "" : null} onRequest={props.onRequest} onCreateOpportunity={props.onCreateOpportunity} />
          ) : (
            <RequestNextStep enquiry={enquiry} kind={request} transition={transition} canMove={canMove} onRequest={props.onRequest} />
          )}
          <EnquiryDecisionEmail enquiry={enquiry} read={told} nowMs={nowMs} onGoing={props.onDecisionGoing}
            recorder={answers !== null && answers.canRecord ? answers : null}
            onWrite={answers === null || (replies.value?.sending.refusal ?? null) !== null ? null : () => { setLetterAsked((count) => count + 1); }} />
        </section>

        {!replyLeads && composer}
        {answers !== null && (
          <EnquiryReply enquiry={enquiry} canRecord={answers.canRecord} overdueSinceMs={answers.overdueSinceMs}
            thresholdHours={answers.thresholdHours} viewerId={answers.viewerId} nowMs={nowMs}
            correction={stampCorrected(enquiry, told.value)}
            // A call that is recorded, or put right to another time, can change how they were told of the decision.
            onRecorded={(result) => { answers.onRecorded(result); readToldAgain(); }} />
        )}

        {request === null && props.diary !== null && <EnquiryDiary diary={props.diary} />}

        <section className="enq-section">
          <h3>Contact</h3>
          <div className="enq-contact">
            {address !== null && <a href={`mailto:${address}`}>{address}</a>}
            {enquiry.guestPhone !== null && enquiry.guestPhone.trim() !== "" && (
              <a href={telHref(enquiry.guestPhone)}>{enquiry.guestPhone}</a>
            )}
            {/* An access request comes from someone signed in but not invited, so
                requests leave the note off. */}
            {enquiry.userId === null && request === null && !isLoggedCall(enquiry)
              && <span className="enq-contact__note">Sent without a Venviewer account</span>}
            {address === null && <span className="enq-contact__note">No email address given</span>}
          </div>
        </section>

        {!replyLeads && theirWords}

        {/* An opportunity, a layout and proposal wording belong to bookings. */}
        {request === null && (
          <>
            <EnquiryTools enquiry={enquiry} canCreateOpportunity={props.canCreateOpportunity} held={props.proposal.making}
              creatingOpportunity={props.creatingOpportunity} opportunityFailure={props.opportunityFailure}
              onCreateOpportunity={props.onCreateOpportunity} />
            {props.canDraftWithAI && <EnquiryDrafts enquiry={enquiry} />}
          </>
        )}

        <NotesOn venueId={enquiry.venueId} thing={{ kind: "enquiry", id: enquiry.id }} className="enq-section" />

        <section className="enq-section">
          <h3>Timeline</h3>
          <EnquiryTimeline enquiry={enquiry} history={props.history} status={props.historyStatus} request={request !== null}
            replies={replies.value?.replies ?? []} viewerId={answers?.viewerId ?? null} testVenue={replies.value?.sending.testVenue === true} />
          {replies.status === "failed" && <p className="enq-next__hint">The replies sent from here could not be read.</p>}
        </section>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// The room, pictured
// ---------------------------------------------------------------------------

/** How long after it opened a panel may still be given its photograph. */
const PHOTO_OPENING_MS = 1_000;

/** The photograph a panel opens with. It stands above everything that can be
 *  pressed: one that came later, or once the venue had been given up, would
 *  push the buttons down under somebody's hand, so it waits until an enquiry
 *  is opened again. */
function useOpeningPhoto(photo: RoomPhoto | null, venueUnread: boolean): RoomPhoto | null {
  const [over, setOver] = useState(false);
  const here = photo !== null;
  useEffect(() => {
    if (here) return undefined;
    if (venueUnread) {
      setOver(true);
      return undefined;
    }
    const timer = window.setTimeout(() => { setOver(true); }, PHOTO_OPENING_MS);
    return () => { window.clearTimeout(timer); };
  }, [here, venueUnread]);
  return over ? null : photo;
}

/** The requested room's photograph, fading into the panel. It illustrates a
 *  room already named in text, so it is not announced. */
export function RoomPhotoBand({ photo }: { readonly photo: RoomPhoto }): ReactElement {
  return (
    <div className="enq-room-photo" aria-hidden="true">
      <SiteImage src={photo.src} srcSet={photo.srcSet} sizes="(min-width: 1180px) 540px, 100vw" alt="" decoding="async"
        style={{ objectPosition: photo.objectPosition }} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Facts
// ---------------------------------------------------------------------------

/** Declined, withdrawn or put away: nothing of it changes any more. */
export function isOver(enquiry: Enquiry): boolean {
  return (CLOSED_ENQUIRY_STATES as readonly string[]).includes(enquiry.state);
}

/** Work under way inside a slot that is held for its answer. */
function Reading({ children }: { readonly children: string }): ReactElement {
  return <span className="enq-facts__reading"><ActivityIndicator size={16} />{children}</span>;
}

function EnquiryFacts({ enquiry, roomName, venueUnread, nowMs, diary }: {
  readonly enquiry: Enquiry;
  readonly roomName: string | null | undefined;
  readonly venueUnread: boolean;
  readonly nowMs: number;
  readonly diary: PanelDiary | null;
}): ReactElement {
  const date = eventDateParts(enquiry.preferredDate);
  const weekday = eventWeekday(enquiry.preferredDate);
  const lead = eventLead(enquiry.preferredDate, nowMs);
  const guests = statedGuestCount(enquiry.estimatedGuests);
  return (
    <dl className="enq-facts">
      <div>
        <dt>{date === null ? "Event date" : [weekday, lead].filter((part) => part !== null).join(", ")}</dt>
        {date === null
          ? <dd className="enq-facts__muted">To be confirmed</dd>
          : <dd>{`${date.day} ${date.month} ${date.year}`}</dd>}
      </div>
      <div>
        <dt>{guests === 1 ? "guest" : "guests"}</dt>
        {guests === null
          ? <dd className="enq-facts__muted">Not given</dd>
          : <dd>{guests.toLocaleString("en-GB")}</dd>}
      </div>
      <div>
        <dt>room</dt>
        {/* The room a roomless enquiry is filed under is not the guest's choice. */}
        {enquiry.roomChosen === false ? <dd className="enq-facts__muted">Not chosen</dd>
          : roomName === undefined
            // Blank for the first moments; given up, its name may still come with the Diary's day.
            ? venueUnread ? <dd className="enq-facts__muted"><Reading>Reading…</Reading></dd> : <dd aria-hidden="true" />
            : roomName === null ? <dd className="enq-facts__muted">{venueUnread ? "Could not be read" : "Not known"}</dd>
              : <dd className="enq-facts__room">{roomName}</dd>}
      </div>
      {diary !== null && (
        // Its label above its answer, held at two lines from the first paint,
        // so nothing below moves when the Diary answers; the whole answer is
        // in the list below and in what is read out.
        <div className="enq-facts__diary">
          <dt>In the Diary</dt>
          <dd>
            {diary.standing !== null ? diary.standing.fact
              : diary.status === "reading" ? <Reading>{diary.reads}</Reading>
                : diary.status === "failed" ? diary.failure
                  : null}
          </dd>
        </div>
      )}
    </dl>
  );
}

// ---------------------------------------------------------------------------
// In the Diary: its actions first, so nothing below them moves when the Diary
// answers; then the enquiry's own bookings elsewhere, then the day asked for,
// room by room.
// ---------------------------------------------------------------------------

function EnquiryDiary({ diary }: { readonly diary: PanelDiary }): ReactElement {
  const headingId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  // Try again keeps its place, and focus, while it reads; when the read
  // lands and it goes, focus it held moves to the section, not the page.
  const retryHadFocus = useRef(false);
  useEffect(() => {
    if (diary.failed || !retryHadFocus.current) return;
    retryHadFocus.current = false;
    headingRef.current?.focus();
  }, [diary.failed]);
  const { standing } = diary;
  // A list first shown without its rooms' figures keeps that order, and the
  // line above it, when they come: they are added where they belong, and
  // nothing changes places under the reader's eye.
  const [firstOrder, setFirstOrder] = useState<readonly string[] | null>(null);
  if (firstOrder === null && standing?.figuresUnread === true) setFirstOrder(standing.rooms.map((room) => room.id));
  const place = (id: string): number => {
    const at = firstOrder?.indexOf(id) ?? -1;
    return at < 0 ? Number.MAX_SAFE_INTEGER : at;
  };
  const rooms = [...standing?.rooms ?? []].sort((a, b) => place(a.id) - place(b.id));
  const hasActions = diary.failed || diary.holdHref !== null || diary.dayHref !== null;
  return (
    <section className="enq-section enq-diary" aria-labelledby={headingId}>
      <h3 id={headingId} ref={headingRef} tabIndex={-1}>In the Diary</h3>
      {hasActions && (
        <div className="enq-actions">
          {diary.failed && (
            <button type="button" className="enq-quiet" aria-disabled={diary.reading}
              onFocus={() => { retryHadFocus.current = true; }} onBlur={() => { retryHadFocus.current = false; }}
              onClick={() => { if (!diary.reading) diary.onRetry(); }}>
              {diary.reading && <ActivityIndicator size={16} />}
              Try again
            </button>
          )}
          {diary.holdHref !== null && <Link className="enq-quiet" to={diary.holdHref}>Hold a date in the Diary</Link>}
          {diary.dayHref !== null && <Link className="enq-quiet" to={diary.dayHref}>Open this day in the Diary</Link>}
        </div>
      )}
      {diary.failed && <p className="enq-diary__note">{diary.failure}</p>}
      {diary.readAt !== null && <p className="enq-diary__note">As read at {diary.readAt}.</p>}
      {standing !== null && standing.elsewhere.length > 0 && (
        <ul className="enq-diary__own">
          {standing.elsewhere.map((line) => <li key={line.key}>{line.text}</li>)}
        </ul>
      )}
      {firstOrder !== null && rooms.length > 0 && (
        <p className="enq-diary__note enq-diary__note--held">
          {standing?.figuresUnread === true ? "How many each room holds could not be read yet. This page asks again by itself."
            : rooms.some((room) => room.figure !== null) && "How many each room holds has been read now."}
        </p>
      )}
      {rooms.length > 0 && (
        <dl className="enq-diary__rooms">
          {rooms.map((room) => (
            <div key={room.id} className="enq-diary__room">
              <dt>
                <span>{room.name}</span>
                {room.asked && <span className="enq-diary__tag">asked for</span>}
                {room.figure !== null && <span className="enq-diary__figure">{room.figure}</span>}
              </dt>
              {room.lines.map((line) => (
                <dd key={line.key} data-kind={line.kind}>
                  {line.text}
                  {line.own && <span className="enq-diary__tag">For this enquiry</span>}
                </dd>
              ))}
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Where the enquiry is, and what can happen next
// ---------------------------------------------------------------------------

type Path = Readonly<Record<string, readonly (readonly [label: string, state: "done" | "current" | "todo"])[]>>;

const PATH: Path = {
  submitted: [["New", "current"], ["In review", "todo"], ["Decision", "todo"]],
  under_review: [["New", "done"], ["In review", "current"], ["Decision", "todo"]],
  approved: [["New", "done"], ["In review", "done"], ["Approved", "current"]],
  rejected: [["New", "done"], ["In review", "done"], ["Declined", "current"]],
  withdrawn: [["New", "done"], ["Withdrawn", "current"]],
};

/** A request is read and marked done; one moved into review before requests
 *  had their own path shows that step. */
const REQUEST_PATH: Path = {
  submitted: [["New", "current"], ["Done", "todo"]],
  under_review: [["New", "done"], ["In review", "current"], ["Done", "todo"]],
  archived: [["New", "done"], ["Done", "current"]],
  withdrawn: [["New", "done"], ["Withdrawn", "current"]],
};

function StagePath({ state, request }: { readonly state: string; readonly request: boolean }): ReactElement | null {
  const path = (request ? REQUEST_PATH : PATH)[state];
  if (path === undefined) return null;
  return (
    <ol className="enq-path" aria-label="Progress">
      {path.map(([label, step]) => (
        <li key={label} data-state={step} aria-current={step === "current" ? "step" : undefined}>
          <span className="enq-path__mark" aria-hidden="true" />
          {label}
        </li>
      ))}
    </ol>
  );
}

/** The way straight to the enquiry's proposal, with why it did not go through under it. It keeps the keyboard while it works. */
function WriteProposal({ proposal: { making, failure, onWrite }, offered = true, held, leads = false, beside, headingRef }: {
  readonly proposal: PanelProposal;
  /** False once the enquiry has closed, found out by the press itself: only why is left to say. */
  readonly offered?: boolean;
  /** Create opportunity is on its way: both make the enquiry's deal, so one is waited for. */
  readonly held: boolean;
  /** It is the step to take from here. */
  readonly leads?: boolean;
  readonly beside?: ReactNode;
  readonly headingRef: RefObject<HTMLHeadingElement>;
}): ReactElement {
  const rootRef = useRef<HTMLDivElement>(null);
  useFocusKept(rootRef, () => { rootRef.current?.focus({ preventScroll: true }); }, () => { headingRef.current?.focus({ preventScroll: true }); });
  return (
    <div className="enq-write" ref={rootRef} tabIndex={-1}>
      {offered && (
        <div className="enq-actions">
          <button type="button" className={leads ? "enq-cta" : "enq-quiet"} data-testid="write-proposal" aria-disabled={making || held} aria-busy={making}
            onClick={onWrite}>
            {making && <ActivityIndicator size={18} />}
            {making ? "Making the proposal…" : "Write the proposal"}
          </button>
          {beside}
        </div>
      )}
      <p className="vv-sr-only" role="status">{making && "Making the proposal…"}</p>
      {failure !== null && <p className="enq-confirm__error" role="alert" data-testid="write-proposal-failure">{failure}</p>}
    </div>
  );
}

function NextStep({
  enquiry, transition, canMove, canCreateOpportunity, proposal, headingRef, creatingOpportunity, opportunityFailure, untold, booked, onRequest, onCreateOpportunity,
}: {
  readonly enquiry: Enquiry;
  readonly transition: PanelTransition;
  /** Whether the reader makes the venue's moves (movesEnquiry). */
  readonly canMove: boolean;
  readonly canCreateOpportunity: boolean;
  readonly proposal: PanelProposal;
  readonly headingRef: RefObject<HTMLHeadingElement>;
  readonly creatingOpportunity: boolean;
  readonly opportunityFailure: string | null;
  /** The email telling them of the decision did not go, or nobody can tell: there is something to do yet. */
  readonly untold: boolean;
  /** What of theirs is confirmed; empty where they were told that they are booked and the Diary has not said of what, null where nothing is. */
  readonly booked: string | null;
  readonly onRequest: (to: TransitionTarget, withNote: boolean) => void;
  readonly onCreateOpportunity: () => void;
}): ReactElement {
  const busy = transition.saving !== null;
  const failure = transition.failure === null ? null
    : <p className="enq-confirm__error" role="alert">{transition.failure}</p>;

  switch (enquiry.state) {
    case "submitted":
      if (!canMove) return <>{failure}</>;
      return (
        <>
          <div className="enq-actions">
            <button type="button" className="enq-cta" onClick={() => { onRequest("under_review", false); }}
              disabled={busy} aria-busy={transition.saving === "under_review"}>
              {transition.saving === "under_review" && <ActivityIndicator size={18} />}
              {transition.saving === "under_review" ? "Starting review…" : "Start review"}
            </button>
            <button type="button" className="enq-quiet" data-transition="under_review"
              onClick={() => { onRequest("under_review", true); }} disabled={busy}>
              Start review with a note
            </button>
          </div>
          <p className="enq-next__hint">{reviewSeenBy(enquiry, false)}</p>
          {failure}
        </>
      );
    case "under_review":
      if (!canMove) return <>{failure}</>;
      return (
        <>
          <div className="enq-actions">
            <button type="button" className="enq-cta" data-transition="approved"
              onClick={() => { onRequest("approved", true); }} disabled={busy}>
              Approve…
            </button>
            <button type="button" className="enq-quiet" data-transition="rejected"
              onClick={() => { onRequest("rejected", true); }} disabled={busy}>
              Decline…
            </button>
          </div>
          <p className="enq-next__hint">{enquiryAddress(enquiry) === null
            ? "They gave no email address, so neither decision sends them anything. Ring them to say which it is."
            : "Either decision emails the client. You will see what is sent before it goes."}</p>
          {failure}
        </>
      );
    case "approved":
      return (
        <>
          {canCreateOpportunity && (
            <WriteProposal proposal={proposal} held={creatingOpportunity} leads={booked === null} headingRef={headingRef} beside={(
              <button type="button" className="enq-quiet" data-testid="create-opportunity-from-enquiry"
                onClick={onCreateOpportunity} disabled={creatingOpportunity || proposal.making} aria-busy={creatingOpportunity}>
                {creatingOpportunity && <ActivityIndicator size={18} />}
                Create opportunity
              </button>
            )} />
          )}
          {opportunityFailure !== null && <p className="enq-confirm__error" role="alert">{opportunityFailure}</p>}
          <p className="enq-next__hint">{booked === null ? canCreateOpportunity ? "Approved. Write its proposal now, or make the opportunity alone and write it later."
            : "Approved. An opportunity carries it on to a proposal."
            : `Approved, and booked${booked === "" ? "" : `: ${booked}`}.`}</p>
          {failure}
        </>
      );
    case "rejected":
      return <><p className="enq-next__hint">Declined.{untold ? "" : " There is nothing more to do here."}</p>{failure}</>;
    case "withdrawn":
      return <><p className="enq-next__hint">Withdrawn. There is nothing more to do here.</p>{failure}</>;
    default:
      return <><p className="enq-next__hint">{stageLabel(enquiry.state)}. There is no next step from here.</p>{failure}</>;
  }
}

/** A request's next step: marked done without an email, or reopened. */
function RequestNextStep({ enquiry, kind, transition, canMove, onRequest }: {
  readonly enquiry: Enquiry;
  readonly kind: RequestKind;
  readonly transition: PanelTransition;
  /** Whether the reader makes the venue's moves (movesEnquiry). */
  readonly canMove: boolean;
  readonly onRequest: (to: TransitionTarget, withNote: boolean) => void;
}): ReactElement {
  const reader = useAuthStore((state): AccessReader => invitesToVenue(state.user, enquiry.venueId) ? "inviter"
    : state.user?.platformRole === "admin" ? "venviewer" : "colleague");
  const busy = transition.saving !== null;
  const failure = transition.failure === null ? null
    : <p className="enq-confirm__error" role="alert">{transition.failure}</p>;

  switch (enquiry.state) {
    case "submitted":
    case "under_review":
      if (!canMove) return <>{failure}</>;
      return (
        <>
          <div className="enq-actions">
            <button type="button" className="enq-cta" onClick={() => { onRequest("archived", false); }}
              disabled={busy} aria-busy={transition.saving === "archived"}>
              {transition.saving === "archived" && <ActivityIndicator size={18} />}
              {transition.saving === "archived" ? "Marking done…" : "Mark done"}
            </button>
            <button type="button" className="enq-quiet" data-transition="archived"
              onClick={() => { onRequest("archived", true); }} disabled={busy}>
              Mark done with a note
            </button>
            {kind === "access" && reader === "inviter" && <Link className="enq-quiet" to="/dashboard?view=team">Open Team</Link>}
          </div>
          <p className="enq-next__hint">{requestNext(kind, reader)}</p>
          {failure}
        </>
      );
    case "archived":
      if (!canMove) return <>{failure}</>;
      return (
        <>
          <div className="enq-actions">
            <button type="button" className="enq-quiet" data-transition="submitted"
              onClick={() => { onRequest("submitted", false); }} disabled={busy} aria-busy={transition.saving === "submitted"}>
              {transition.saving === "submitted" && <ActivityIndicator size={16} />}
              {transition.saving === "submitted" ? "Reopening…" : "Reopen"}
            </button>
          </div>
          <p className="enq-next__hint">Done. Reopening returns it to New.</p>
          {failure}
        </>
      );
    case "withdrawn":
      return <><p className="enq-next__hint">Withdrawn. There is nothing more to do here.</p>{failure}</>;
    default:
      return <><p className="enq-next__hint">{stageLabel(enquiry.state, true)}. There is no next step from here.</p>{failure}</>;
  }
}

interface ConfirmWords {
  readonly question: (name: string) => string;
  /** `room`: "the Grand Hall", the room the guest chose, as the approval email names it. */
  /** `booked`: what of theirs the Diary has confirmed; undefined while that is not known here. */
  readonly consequence: (enquiry: Enquiry, room: string | null, booked: string | null | undefined) => string;
  readonly noteLabel: string;
  readonly confirm: string;
  readonly saving: string;
}

/** "the enquiry for the Grand Hall on Saturday 14 June 2027", as the approval email names it. */
function whatIsTakenOn(enquiry: Enquiry, room: string | null): string {
  const date = eventDateLong(enquiry.preferredDate);
  return `the enquiry${room === null ? "" : ` for ${room}`}${date === null ? "" : ` on ${date}`}`;
}

/** What a decision says of a caller who gave no email address: nothing is
 *  sent, so somebody has to ring them. */
function ringThem(enquiry: Enquiry, toSay: string): string {
  const number = enquiry.guestPhone?.trim() ?? "";
  return `No email is sent: they gave no address. Ring ${number === "" ? "them" : number} to say ${toSay}.`;
}

/** Who learns that a review has started. An enquiry sent from an account shows
 *  its stage there, and never the team's note (GET /enquiries/:id/history). */
function reviewSeenBy(enquiry: Pick<Enquiry, "userId">, withNote: boolean): string {
  if (enquiry.userId === null) return `Only your team sees this stage${withNote ? " and the note" : ""}. Nothing is sent to the client.`;
  return `${withNote ? "Only your team sees the note. " : ""}The account that sent this enquiry sees that its review has started. Nothing is emailed to the client.`;
}

const CONFIRM_WORDS: Readonly<Record<ConfirmTarget, ConfirmWords>> = {
  under_review: {
    question: (name) => `Start reviewing ${name}’s enquiry?`,
    consequence: (enquiry) => reviewSeenBy(enquiry, true),
    noteLabel: "Note for the timeline (optional)",
    confirm: "Start review",
    saving: "Starting review…",
  },
  approved: {
    question: (name) => `Approve ${name}’s enquiry?`,
    // The room and the date as the email names them.
    consequence: (enquiry, room, booked) => {
      const address = enquiryAddress(enquiry);
      const layout = enquiry.configurationId === null ? "" : ", with a link to their layout";
      if (booked !== null && booked !== undefined) {
        return address === null ? ringThem(enquiry, `they are booked: ${booked}`) : `Approving emails ${address} that they are booked: ${booked}${layout}.`;
      }
      // What the email says (enquiryApproved): taken further, never booked.
      const further = `you would like to take ${whatIsTakenOn(enquiry, room)} further`;
      return `${address === null ? ringThem(enquiry, further)
        : `Approving emails ${address} to say ${further}${layout}${booked === undefined ? ", or, if the Diary has a booking of theirs confirmed, that they are booked" : ""}.`
      } It does not book or hold a date.`;
    },
    noteLabel: "Note for the timeline (optional, not in the email)",
    confirm: "Approve and email",
    saving: "Approving…",
  },
  rejected: {
    question: (name) => `Decline ${name}’s enquiry?`,
    consequence: (enquiry) => {
      const address = enquiryAddress(enquiry);
      return address === null ? ringThem(enquiry, "the venue cannot take this request")
        : `Declining emails ${address} to say the venue cannot take this request, and invites them to try other dates or rooms.`;
    },
    noteLabel: "Note to the client (optional, shown in the email as “Note from the events team”)",
    confirm: "Decline and email",
    saving: "Declining…",
  },
  archived: {
    question: (name) => `Mark ${name}’s request done?`,
    consequence: () => "Only your team sees the note. Nothing is emailed.",
    noteLabel: "Note for the timeline (optional)",
    confirm: "Mark done",
    saving: "Marking done…",
  },
};

/** What differs when the decision emails nobody: no note goes to the client,
 *  and no button says that one does. */
const UNSENT_WORDS: Partial<Readonly<Record<ConfirmTarget, Pick<ConfirmWords, "noteLabel" | "confirm">>>> = {
  approved: { noteLabel: "Note for the timeline (optional)", confirm: "Approve" },
  rejected: { noteLabel: "Note for the timeline (optional)", confirm: "Decline" },
};

/** Notes written for a decision that has not been made: where to go on with
 *  each, or, once the enquiry has moved past it, the words themselves. */
function KeptNotes({ enquiry, request, onLetGo }: {
  readonly enquiry: Enquiry;
  readonly request: boolean;
  readonly onLetGo: (to: ConfirmTarget) => void;
}): ReactElement | null {
  const notes = useUnsavedRecords("decision").filter(({ words }) => words.enquiryId === enquiry.id && !words.sending);
  if (notes.length === 0) return null;
  const state = stageLabel(enquiry.state, request).toLowerCase();
  const line = ({ words }: KeptRecord<"decision">): ReactElement => {
    const said = enquiryAddress(enquiry) === null ? { ...NOTE_WORDS[words.to], not: "saved" } : NOTE_WORDS[words.to];
    const offered = offersDecision(enquiry.state, request, words.to);
    return (
      <div key={words.to} className="enq-kept">
        <p>{offered
          ? `Your note for ${said.doing} is kept, and not ${said.not} yet. Press “${said.button}” to go on with it.`
          : `What you wrote for ${said.doing} was not ${said.not}: this ${request ? "request" : "enquiry"} is ${state} now.`}</p>
        {!offered && <blockquote className="enq-quote">{words.note}</blockquote>}
        <button type="button" className="enq-quiet" onClick={() => { onLetGo(words.to); }}>Let the note go</button>
      </div>
    );
  };
  return <>{notes.map(line)}</>;
}

function ConfirmStep({ enquiry, to, room, diary, booked, saving, failure, onConfirm, onCancel }: {
  readonly enquiry: Enquiry;
  readonly to: ConfirmTarget;
  readonly room: string | null;
  /** Its `approve` is said before the client is emailed; null when this
   *  confirmation says nothing of the Diary. */
  readonly diary: PanelDiary | null;
  /** What of theirs is confirmed, which an approval then tells them. */
  readonly booked: string | null;
  readonly saving: boolean;
  readonly failure: string | null;
  readonly onConfirm: (note: string) => void;
  readonly onCancel: () => void;
}): ReactElement {
  const questionId = useId();
  const consequenceId = useId();
  const diaryId = useId();
  const [kept, keep] = useDeskWords("decision", noteRecord(enquiry.id, to));
  const note = kept?.note ?? "";
  const write = (next: string): void => {
    keep(next.trim() === "" ? null
      : { enquiryId: enquiry.id, title: enquiryName(enquiry), to, note: next, sending: false, setAside: false });
  };
  // Asked again, a note set aside is being written again.
  const setAside = kept?.setAside === true;
  useEffect(() => {
    if (kept !== null && setAside) keep({ ...kept, setAside: false });
  }, [kept, setAside, keep]);
  const noteRef = useRef<HTMLTextAreaElement>(null);
  const questionRef = useRef<HTMLParagraphElement>(null);
  const words = { ...CONFIRM_WORDS[to], ...(enquiryAddress(enquiry) === null ? UNSENT_WORDS[to] : undefined) };
  // Said as the question was opened: a room's name that comes later may take
  // another line, and move the button under somebody's hand.
  const [roomAsOpened] = useState(room);

  // A precise pointer goes straight to the note; on touch the keyboard would
  // cover the confirmation, so focus lands on the question instead.
  useEffect(() => {
    const finePointer = typeof window.matchMedia === "function" && window.matchMedia("(pointer: fine)").matches;
    (finePointer ? noteRef.current : questionRef.current)?.focus();
  }, []);

  return (
    <div className="enq-confirm" role="group" aria-labelledby={questionId} data-tone={stageTone(to)}>
      <p className="enq-confirm__question" id={questionId} ref={questionRef} tabIndex={-1}>{words.question(enquiryName(enquiry))}</p>
      <p className="enq-confirm__consequence" id={consequenceId}>{words.consequence(enquiry, roomAsOpened, (diary?.standing ?? null) === null && booked === null ? undefined : booked)}</p>
      {diary !== null && (
        // A slot held for the sentence, which goes from what was kept, or
        // "Reading", to what the Diary says now, and to what the venue's rooms
        // add when they come late.
        <p className="enq-confirm__diary" id={diaryId}>{diary.approve ?? <Reading>{diary.reads}</Reading>}</p>
      )}
      <label>
        <span>{words.noteLabel}</span>
        <textarea ref={noteRef} value={note} maxLength={1000} rows={3} disabled={saving}
          onChange={(event) => { write(event.target.value); }}
          onKeyDown={(event) => {
            if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
              event.preventDefault();
              onConfirm(note);
            }
          }} />
      </label>
      <div className="enq-actions">
        <button type="button" className="enq-cta" onClick={() => { onConfirm(note); }} disabled={saving} aria-busy={saving}
          aria-describedby={diary === null ? consequenceId : `${consequenceId} ${diaryId}`}>
          {saving && <ActivityIndicator size={18} />}
          {saving ? words.saving : words.confirm}
        </button>
        <button type="button" className="enq-quiet" onClick={onCancel} disabled={saving}>Cancel</button>
      </div>
      {failure !== null && <p className="enq-confirm__error" role="alert">{failure}</p>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Tools, drafts, timeline
// ---------------------------------------------------------------------------

function EnquiryTools({ enquiry, canCreateOpportunity, held, creatingOpportunity, opportunityFailure, onCreateOpportunity }: {
  readonly enquiry: Enquiry;
  readonly canCreateOpportunity: boolean;
  /** Its proposal is being made, and its deal with it. */
  readonly held: boolean;
  readonly creatingOpportunity: boolean;
  readonly opportunityFailure: string | null;
  readonly onCreateOpportunity: () => void;
}): ReactElement | null {
  // An approved enquiry offers the opportunity as its next step instead; a
  // draft has not been sent, and the server makes no opportunity of it; and
  // only the commercial team is offered it at all. Holding a date lives with
  // the Diary's answer, In the Diary.
  const offersOpportunity = canCreateOpportunity && enquiry.state !== "approved" && enquiry.state !== "draft";
  if (!offersOpportunity && enquiry.configurationId === null) return null;
  return (
    <section className="enq-section">
      <h3>Tools</h3>
      <div className="enq-actions">
        {enquiry.configurationId !== null && (
          <a className="enq-quiet" href={`/plan/${enquiry.configurationId}`} target="_blank" rel="noreferrer">
            Open their layout <ArrowUpRight size={16} aria-hidden="true" />
            <span className="vv-sr-only"> (opens in a new tab)</span>
          </a>
        )}
        {offersOpportunity && (
          <button type="button" className="enq-quiet" data-testid="create-opportunity-from-enquiry"
            onClick={onCreateOpportunity} disabled={creatingOpportunity || held} aria-busy={creatingOpportunity}>
            {creatingOpportunity && <ActivityIndicator size={16} />}
            Create opportunity
          </button>
        )}
      </div>
      {offersOpportunity && opportunityFailure !== null && <p className="enq-confirm__error" role="alert">{opportunityFailure}</p>}
    </section>
  );
}

function EnquiryDrafts({ enquiry }: { readonly enquiry: Enquiry }): ReactElement | null {
  // AI drafting is offered only where a provider is configured: the panel
  // renders nothing without one, so the section would open onto an empty body.
  // The panel still mounts only once someone opens the section, and stays from
  // then on: a summary that was asked for is there when the section is opened
  // again, for as long as the enquiry is. A proposal's
  // message is drafted in the proposal itself, where it can be used.
  const available = useAIDraftsAvailable("enquiry_summary");
  // A summary is drafted for the venue the person works at, and charged to
  // it: an enquiry at another venue (a platform admin reads every venue's) is
  // not offered one, as the server would not find it there.
  const workVenueId = useAuthStore((state) => state.user?.venueId ?? null);
  const [opened, setOpened] = useState(false);
  // The server builds the summary from the enquiry it holds, so only the id
  // goes: never the guest's name, email address or message (ai-1). A
  // colleague's note of a call it leaves out, and that is said here.
  const enquiryId = enquiry.id;
  // A summary stays while its enquiry goes on. Once what it was drawn from is no
  // longer so (its stage is a part of that), it is said to be the older one.
  const facts = JSON.stringify([enquiry.state, enquiry.eventType, enquiry.preferredDate, enquiry.estimatedGuests, enquiry.spaceId, enquiry.roomChosen, enquiry.message]);
  const [drawnFrom, setDrawnFrom] = useState<string | null>(null);
  const summarise = useCallback(async () => {
    setDrawnFrom(null);
    const draft = await draftEnquirySummary(enquiryId);
    setDrawnFrom(facts);
    return draft;
  }, [enquiryId, facts]);
  if (available !== true || workVenueId !== enquiry.venueId) return null;
  return (
    <section className="enq-section">
      <details className="enq-drafts" onToggle={(event) => { if (event.currentTarget.open) setOpened(true); }}>
        <summary>Draft with AI</summary>
        {opened && (
          <div className="enq-drafts__body">
            {isLoggedCall(enquiry) && <p className="enq-next__hint">The note of the call is not sent to AI. The summary is drawn from the event details alone.</p>}
            <AIDraftPanel
              title="Enquiry summary"
              useCase="enquiry_summary"
              actionLabel="Draft summary"
              request={summarise}
            />
            {drawnFrom !== null && drawnFrom !== facts && (
              <p className="enq-next__hint" role="status">This enquiry has changed since the summary was drawn. Draft summary makes a new one.</p>
            )}
          </div>
        )}
      </details>
    </section>
  );
}

const TIMELINE_WORDS: Readonly<Record<string, string>> = {
  submitted: "Submitted",
  under_review: "Review started",
  approved: "Approved",
  rejected: "Declined",
  withdrawn: "Withdrawn",
  archived: "Archived",
};

function timelineWords(entry: StatusHistoryEntry, request: boolean): string {
  if (entry.fromStatus === "archived" && entry.toStatus === "submitted") return "Reopened";
  if (request && entry.toStatus === "archived") return "Marked done";
  return TIMELINE_WORDS[entry.toStatus] ?? stageLabel(entry.toStatus);
}

function EnquiryTimeline({ enquiry, history, status, request, replies, viewerId, testVenue }: {
  readonly enquiry: Enquiry;
  readonly history: readonly StatusHistoryEntry[];
  readonly status: "loading" | "ready" | "error";
  readonly request: boolean;
  /** The letters sent from the desk, each in its place among the moves. */
  readonly replies: readonly SentReply[];
  readonly viewerId: string | null;
  readonly testVenue: boolean;
}): ReactElement {
  const moves = history.map((entry) => ({
    at: Date.parse(entry.createdAt),
    row: (
      <li key={entry.id}>
        <span className="enq-dot" data-tone={stageTone(entry.toStatus)} aria-hidden="true" />
        <strong>{timelineWords(entry, request)}</strong>
        <time dateTime={entry.createdAt}>{venueMoment(entry.createdAt) ?? entry.createdAt}</time>
        {entry.note !== null && entry.note.trim() !== "" && <q>{entry.note.trim()}</q>}
      </li>
    ),
  }));
  const letters = replies.map((reply) => ({
    at: Date.parse(reply.email.sentAt ?? reply.writtenAt), row: <SentReplyRow key={reply.id} reply={reply} viewerId={viewerId} testVenue={testVenue} />,
  }));
  return (
    <>
      <ol className="enq-timeline">
        <li>
          <span className="enq-dot" data-tone="new" aria-hidden="true" />
          <strong>{request ? "Request received" : "Enquiry received"}</strong>
          <time dateTime={enquiry.createdAt}>{venueMoment(enquiry.createdAt) ?? enquiry.createdAt}</time>
        </li>
        {[...moves, ...letters].sort((a, b) => a.at - b.at).map(({ row }) => row)}
      </ol>
      {status === "loading" && <ActivityStatus className="enq-panel__activity">Loading the timeline…</ActivityStatus>}
      {status === "error" && <p className="enq-next__hint">The rest of the timeline could not be loaded.</p>}
    </>
  );
}
