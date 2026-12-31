import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactElement, type RefObject } from "react";
import {
  gangwayNotesLeftOutWords, gangwayNotesToSend, gangwayOlderMarksWords, gangwaysHoldWords, gangwaysOf,
  type ConfigurationReviewStatus, type ConfigurationSheetSnapshot, type GangwayNotesToSend, type GangwayPlace, type ReviewGangways as Gangways,
} from "@omnitwin/types";
import { ArrowLeft, ArrowUpRight, ChevronDown, ChevronUp, X } from "lucide-react";
import type { ActiveReviewer, PendingReviewEntry, ReviewHistoryEntry } from "../../../api/configuration-reviews.js";
import { useReviewViewers } from "../../../hooks/use-review-viewers.js";
import { gangwayMarks } from "../../../lib/gangway-marks.js";
import { prepareFrozenPlan } from "../../../lib/hallkeeper-frozen-plan.js";
import { focusInSight } from "../../../lib/stay-in-sight.js";
import { ActivityIndicator, ActivityStatus } from "../../shared/Activity.js";
import { PlanThumbnail } from "../../shared/PlanThumbnail.js";
import { eventDateParts, eventLead, eventWeekday, relativeAge, venueMoment } from "../enquiries/enquiry-desk-format.js";
import {
  claimLine, eventCalendarDate, hallkeepersEmailed, reviewStage, STATUS_IN_WORDS, timelineSentence, venueShown, waitingSince,
} from "./review-desk-format.js";
import { ReviewGangways, goToWaitingGangway } from "./ReviewGangways.js";
import { ReviewStageChip } from "./ReviewStages.js";
import { NOTHING_GONE, goneChangedWords, goneWords, inDoubtWords, noLongerStanding, stands, withoutLines, type GangwayInDoubt } from "./review-message.js";
import { useReviewGangways, type ReviewGangwaysDesk } from "./use-review-gangways.js";

// ---------------------------------------------------------------------------
// The decision panel: one layout, the facts a reviewer decides on in large
// type, who has it and since when, the plan as it was submitted, and the one
// next step for its stage in the same place every time. Every decision that
// emails someone, or ends the review, asks once, inline, and says what will
// happen before it does; starting a review sends nothing and needs no
// confirmation.
// ---------------------------------------------------------------------------

/** A decision the panel asks the reader to confirm. */
export type ReviewDecision = "approved" | "changes_requested" | "rejected" | "withdrawn";
/** Every move the panel makes. */
export type ReviewMove = ReviewDecision | "under_review";

export interface ReviewGates {
  readonly currentStatus: ConfigurationReviewStatus;
  readonly availableTransitions: readonly ConfigurationReviewStatus[];
  /** A rehearsal plan the server lets be approved without emailing anyone. */
  readonly demoEligible: boolean;
  readonly history: readonly ReviewHistoryEntry[];
}

export interface ReviewContextState {
  readonly status: "loading" | "ready" | "error";
  /** The last gates read for this review; kept while they are read again. */
  readonly value: ReviewGates | null;
  readonly message: string | null;
}

export type SnapshotState =
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly snapshot: ConfigurationSheetSnapshot }
  /** Read, but its plan does not fit the sheet this desk draws (an older or
   *  newer shape): the version is known, and a decision names it. */
  | { readonly status: "unshown"; readonly id: string; readonly version: number }
  | { readonly status: "none" }
  | { readonly status: "error" };

export interface PanelDecision {
  readonly confirming: ReviewDecision | null;
  /** The move being saved for this review, or null. */
  readonly saving: ReviewMove | null;
  readonly failure: string | null;
  /** Said when a decision met a review that had moved on. */
  readonly movedNotice: string | null;
  /** The gangways as the server gave them when it refused to approve while they stand. */
  readonly undecided: Gangways | null;
}

export interface PanelNavigation {
  readonly layout: "wide" | "single";
  readonly canPrevious: boolean;
  readonly canNext: boolean;
  readonly onClose: () => void;
  readonly onStep: (direction: 1 | -1) => void;
}

interface ReviewPanelProps {
  readonly entry: PendingReviewEntry;
  readonly nowMs: number;
  /** The reader's own name, so a review they hold reads "with you". */
  readonly readerName: string | null;
  /** The reader sees every venue's layouts, so the panel says whose this one is. */
  readonly acrossVenues: boolean;
  readonly context: ReviewContextState;
  readonly snapshot: SnapshotState;
  readonly decision: PanelDecision;
  readonly announcement: string | null;
  readonly stampKey: number | null;
  readonly navigation: PanelNavigation;
  readonly headingRef: RefObject<HTMLHeadingElement>;
  readonly onStart: () => void;
  readonly onRequest: (decision: ReviewDecision) => void;
  readonly onConfirm: (input: { readonly note: string; readonly notifyTeam: boolean }) => void;
  readonly onCancel: () => void;
  readonly onRetryContext: () => void;
  readonly onRetrySnapshot: () => void;
}

function isEditable(target: EventTarget): boolean {
  return target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement
    || target instanceof HTMLSelectElement || (target instanceof HTMLElement && target.isContentEditable);
}

export function ReviewPanel(props: ReviewPanelProps): ReactElement {
  const { entry, nowMs, context, navigation, headingRef } = props;
  const headingId = useId();
  const stage = reviewStage(entry.reviewStatus);
  const venue = venueShown(entry, props.acrossVenues);
  const submitted = entry.submittedAt === null ? null : relativeAge(entry.submittedAt, nowMs);
  // Presence: who else has this review open, so two colleagues do not decide it twice.
  const { viewers } = useReviewViewers(entry.id);
  const history = context.value?.history ?? null;
  const claim = claimLine(entry, history, nowMs, props.readerName);
  const gangwaysRef = useRef<HTMLElement>(null), nextRef = useRef<HTMLHeadingElement>(null);
  const gangways = useReviewGangways({
    configId: entry.id, name: entry.name, reviewStatus: entry.reviewStatus,
    onMovedOn: () => { props.onRetryContext(); props.onRetrySnapshot(); },
  });
  const { value: read, again, take } = gangways;

  // Refused for its gangways, the panel shows them as the server has them and takes the keyboard there.
  const { undecided } = props.decision;
  useEffect(() => {
    if (undecided !== null) take(undecided);
  }, [undecided, take]);
  useEffect(() => {
    if (undecided !== null && read === undecided) goToWaitingGangway(gangwaysRef.current, { value: undecided });
  }, [undecided, read]);

  // The plan and the gangways are read apart: when they are of two versions, the older one is read again, once for the two.
  const plan = props.snapshot.status === "ready" ? props.snapshot.snapshot : props.snapshot.status === "unshown" ? props.snapshot : null;
  const planId = plan?.id ?? null, planVersion = plan?.version ?? 0;
  const { onRetrySnapshot } = props;
  const askedFor = useRef("");
  useEffect(() => {
    if (read === null || planId === null || read.snapshotId === planId) return;
    const two = `${planId} ${read.snapshotId}`;
    if (askedFor.current === two) return;
    askedFor.current = two;
    if (read.version > planVersion) onRetrySnapshot();
    else again();
  }, [read, planId, planVersion, onRetrySnapshot, again]);

  const step = (event: KeyboardEvent<HTMLElement>): void => {
    if (event.altKey || event.ctrlKey || event.metaKey || isEditable(event.target)) return;
    if (event.key !== "j" && event.key !== "k") return;
    event.preventDefault();
    navigation.onStep(event.key === "j" ? 1 : -1);
  };

  return (
    <section className="enq-panel rev-panel" data-register="forest" aria-labelledby={headingId} onKeyDown={step}>
      <div className="enq-panel__body">
        <PanelBar navigation={navigation} closeLabel={navigation.layout === "wide" ? "Close review" : "Back to reviews"} />

        <p className="enq-eyebrow">Layout review{venue === null ? "" : ` at ${venue}`}{submitted === null ? "" : ` · submitted ${submitted}`}</p>
        <h2 className="enq-panel__name" id={headingId} ref={headingRef} tabIndex={-1}>{entry.name}</h2>
        <div className="enq-panel__status">
          {stage !== null && <ReviewStageChip key={props.stampKey ?? "still"} stage={stage} stamped={props.stampKey !== null} />}
          {claim !== null && <span className="rev-claim" data-testid="review-claim">{claim}</span>}
        </div>
        <Presence viewers={viewers} />
        <p className="vv-sr-only" role="status">{props.announcement}</p>

        <ReviewFacts entry={entry} nowMs={nowMs} />

        <section className="enq-section">
          <h3 ref={nextRef} tabIndex={-1}>Next step</h3>
          <ReviewPath status={entry.reviewStatus} />
          <NextStep {...props} gangways={gangways} onGangways={() => { goToWaitingGangway(gangwaysRef.current, gangways); }} />
        </section>

        <SubmittedPlan entry={entry} snapshot={props.snapshot} gangways={read !== null && read.snapshotId === planId ? read : null} onRetry={props.onRetrySnapshot} />

        <ReviewGangways configId={entry.id} desk={gangways} nowMs={nowMs} sectionRef={gangwaysRef} onBack={() => {
          const approve = nextRef.current?.parentElement?.querySelector<HTMLElement>("button[data-primary='true']:not(:disabled)");
          const target = approve ?? nextRef.current;
          if (target !== null) focusInSight(target);
        }} />

        <section className="enq-section">
          <h3>Timeline</h3>
          <ReviewTimeline history={history} status={context.status} />
        </section>
      </div>
    </section>
  );
}

export function PanelBar({ navigation, closeLabel }: { readonly navigation: PanelNavigation; readonly closeLabel: string }): ReactElement {
  return (
    <div className="enq-panel__bar">
      {navigation.layout === "single" ? (
        <button type="button" className="enq-back" onClick={navigation.onClose}>
          <ArrowLeft size={16} aria-hidden="true" /> Back to reviews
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
        <button type="button" className="enq-close" onClick={navigation.onClose} aria-label={closeLabel} aria-keyshortcuts="Escape">
          <X size={18} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Presence and facts
// ---------------------------------------------------------------------------

function presenceWords(viewers: readonly ActiveReviewer[]): string | null {
  const names = viewers.map((viewer) => viewer.displayName);
  const [first, second] = names;
  if (first === undefined) return null;
  if (second === undefined) return `${first} is looking at this too.`;
  if (names.length === 2) return `${first} and ${second} are looking at this too.`;
  return `${first} and ${String(names.length - 1)} others are looking at this too.`;
}

/** Another colleague with this review open. Said in the panel's own ink,
 *  never a tinted badge, so it reads at full contrast. */
function Presence({ viewers }: { readonly viewers: readonly ActiveReviewer[] }): ReactElement {
  const words = presenceWords(viewers);
  return (
    <p className="rev-presence" role="status" data-testid="review-presence" hidden={words === null}>
      {words !== null && <span className="rev-presence__dot" aria-hidden="true" />}
      {words}
    </p>
  );
}

function ReviewFacts({ entry, nowMs }: { readonly entry: PendingReviewEntry; readonly nowMs: number }): ReactElement {
  const calendarDate = eventCalendarDate(entry);
  const date = eventDateParts(calendarDate);
  const weekday = eventWeekday(calendarDate);
  const lead = eventLead(calendarDate, nowMs);
  return (
    <dl className="enq-facts">
      <div>
        <dt>{date === null ? "Event date" : [weekday, lead].filter((part) => part !== null).join(", ")}</dt>
        {date === null
          ? <dd className="enq-facts__muted">Not in the Diary</dd>
          : <dd>{`${date.day} ${date.month} ${date.year}`}</dd>}
      </div>
      <div>
        <dt>{entry.guestCount === 1 ? "guest" : "guests"}</dt>
        <dd>{entry.guestCount.toLocaleString("en-GB")}</dd>
      </div>
      <div>
        <dt>room</dt>
        {entry.spaceName === null
          ? <dd className="enq-facts__muted">Not known</dd>
          : <dd className="enq-facts__room">{entry.spaceName}</dd>}
      </div>
    </dl>
  );
}

// ---------------------------------------------------------------------------
// Where the review is, and its next step
// ---------------------------------------------------------------------------

const PATH: Readonly<Partial<Record<ConfigurationReviewStatus, readonly (readonly [label: string, state: "done" | "current" | "todo"])[]>>> = {
  submitted: [["To start", "current"], ["In review", "todo"], ["Decision", "todo"]],
  under_review: [["To start", "done"], ["In review", "current"], ["Decision", "todo"]],
  changes_requested: [["To start", "done"], ["In review", "done"], ["With planner", "current"]],
};

function ReviewPath({ status }: { readonly status: ConfigurationReviewStatus }): ReactElement | null {
  const path = PATH[status];
  if (path === undefined) return null;
  return (
    <ol className="enq-path" aria-label="Progress">
      {path.map(([label, state]) => (
        <li key={label} data-state={state} aria-current={state === "current" ? "step" : undefined}>
          <span className="enq-path__mark" aria-hidden="true" />
          {label}
        </li>
      ))}
    </ol>
  );
}

// Who a decision emails (routes/configuration-reviews.ts): approval emails the
// layout's planner and every hallkeeper account at the venue; a rejection or
// change request emails the planner. A layout with no planner account has
// nobody to email on that side. `hallkeepers` names the venue's for somebody
// who sees every venue; null for a venue's own reviewer (hallkeepersEmailed).
export function approvalConsequence(hasPlanner: boolean, emails: boolean, hallkeepers: string | null): string {
  if (!emails) return "Approving records the decision. Nobody is emailed.";
  const atTheVenue = hallkeepers ?? "your venue's hallkeepers";
  return hasPlanner
    ? `Approving emails the planner and ${atTheVenue}.`
    : `Approving emails ${atTheVenue}. This layout has no planner account to email.`;
}

function noteConsequence(hasPlanner: boolean): string {
  return hasPlanner
    ? "Your note is emailed to the planner and kept in this review's timeline."
    : "This layout has no planner account, so nobody is emailed. Your note is kept in this review's timeline.";
}

interface NextStepProps extends ReviewPanelProps {
  readonly gangways: ReviewGangwaysDesk;
  /** Takes the keyboard to the first gangway that the approval waits for. */
  readonly onGangways: () => void;
}

function NextStep(props: NextStepProps): ReactElement {
  const holdId = useId();
  const { entry, context, decision, gangways } = props;
  const gates = context.value;
  // The gates read for the status the review is in now; after a move they are
  // read again, and until then the panel says so in the actions' place.
  const fresh = gates !== null && gates.currentStatus === entry.reviewStatus;
  const notices = (
    <>
      {decision.movedNotice !== null && (
        <p className="enq-confirm__error rev-moved" role="alert" data-testid="review-moved-on">{decision.movedNotice}</p>
      )}
      {decision.failure !== null && (
        <p className="enq-confirm__error" role="alert" data-testid="review-action-error">{decision.failure}</p>
      )}
    </>
  );

  if (context.status === "error") {
    return (
      <div className="rev-next">
        <div className="enq-confirm" role="alert" data-testid="review-context-error" data-tone="declined">
          <p className="enq-confirm__consequence">
            What can happen next could not be read{context.message === null ? "." : `: ${context.message}`}
          </p>
          <div className="enq-actions">
            <button type="button" className="enq-quiet" onClick={props.onRetryContext}>Try again</button>
          </div>
        </div>
        {notices}
      </div>
    );
  }

  if (!fresh) {
    return (
      <div className="rev-next">
        <ActivityStatus className="enq-panel__activity">Reading what can happen next…</ActivityStatus>
        {notices}
      </div>
    );
  }

  // A decision names the version shown, so it waits while that version is
  // read or could not be read: the reviewer decides only on a version they
  // know, and the API never decides on one they did not. A version read whose
  // plan cannot be drawn here is known, and named. A layout with no submitted
  // version on record is decided as before, naming none.
  const planUnknown = props.snapshot.status === "loading" || props.snapshot.status === "error";
  const planHold = planUnknown && (
    props.snapshot.status === "loading"
      ? <ActivityStatus className="enq-panel__activity">Reading the submitted plan…</ActivityStatus>
      : (
        <div className="rev-plan__retry" data-testid="review-plan-hold">
          <p className="enq-next__hint">The submitted plan could not be read.</p>
          <button type="button" className="enq-quiet" onClick={props.onRetrySnapshot}>Try again</button>
        </div>
      )
  );

  // Every answer to the planner waits for a decision on a gangway that is on its way: after the approval a refusal is of no
  // use to anybody, and the message that sends a layout back would lack it.
  const saving = gangways.work.length > 0 ? "A decision on a gangway is still being saved." : null;
  // The approval waits for every tight gangway too. Until they are read nothing is said of them: the server holds to the same rule.
  // What is counted there does not have the decision that is on its way, so that is said in its place.
  const gangwayHold = saving ?? (gangways.hold === null ? null : gangwaysHoldWords(gangways.hold));

  if (decision.confirming !== null) {
    // What was refused or is to be changed goes to the planner with either answer that sends the layout back.
    const sendsBack = decision.confirming === "changes_requested" || decision.confirming === "rejected";
    const versioned = decision.confirming !== "withdrawn";
    const gangwaysStand = decision.confirming === "approved" && gangwayHold !== null;
    const places = sendsBack ? gangways.value?.places ?? [] : [];
    return (
      <div className="rev-next">
        <ConfirmDecision entry={entry} acrossVenues={props.acrossVenues} decision={decision.confirming} demoEligible={gates.demoEligible}
          saving={decision.saving !== null} held={(versioned && planUnknown) || gangwaysStand || (sendsBack && saving !== null)}
          notes={gangwayNotesToSend(places, MESSAGE_MAX)} places={places} doubts={gangways.doubts} onConfirm={props.onConfirm} onCancel={props.onCancel} />
        {versioned && planHold}
        {gangwaysStand && <p className="enq-confirm__error" role="alert">{`It cannot be approved yet. ${gangwayHold}`}</p>}
        {sendsBack && saving !== null && <p className="enq-next__hint" role="status">{saving}</p>}
        {notices}
      </div>
    );
  }

  const can = (status: ConfigurationReviewStatus): boolean => gates.availableTransitions.includes(status);
  // Actions stay where they are while the gates are read again, and wait.
  const busy = decision.saving !== null || context.status === "loading";
  const decisionHeld = busy || planUnknown;
  const withdraw = can("withdrawn") && (
    <button type="button" className="enq-quiet" data-decision="withdrawn" onClick={() => { props.onRequest("withdrawn"); }} disabled={busy}>
      Withdraw…
    </button>
  );
  const hasPlanner = entry.userId !== null;
  const hallkeepers = hallkeepersEmailed(entry, props.acrossVenues) ?? "your hallkeepers";

  switch (entry.reviewStatus) {
    case "submitted":
      return (
        <div className="rev-next" aria-busy={context.status === "loading"}>
          {(can("under_review") || withdraw !== false) && (
            <div className="enq-actions">
              {can("under_review") && (
                <button type="button" className="enq-cta" data-primary="true" onClick={props.onStart}
                  disabled={busy} aria-busy={decision.saving === "under_review"}>
                  {decision.saving === "under_review" && <ActivityIndicator size={18} />}
                  {decision.saving === "under_review" ? "Starting review…" : "Start review"}
                </button>
              )}
              {withdraw}
            </div>
          )}
          <p className="enq-next__hint">
            {can("under_review")
              ? "Starting puts it in review with you, so colleagues see it is taken. Nothing is emailed."
              : noDecisionWords(entry.reviewStatus)}
          </p>
          {notices}
        </div>
      );
    case "under_review":
      return (
        <div className="rev-next" aria-busy={context.status === "loading"}>
          {(can("approved") || can("changes_requested") || can("rejected") || withdraw !== false) && (
            <div className="enq-actions">
              {can("approved") && (
                <button type="button" className="enq-cta" data-primary="true" data-decision="approved"
                  aria-disabled={(gangways.hold === null && saving !== null) || undefined} aria-describedby={gangwayHold === null ? undefined : holdId}
                  onClick={() => { if (gangwayHold === null) props.onRequest("approved"); else if (gangways.hold !== null) props.onGangways(); }} disabled={decisionHeld}>
                  Approve…
                </button>
              )}
              {can("changes_requested") && (
                <button type="button" className="enq-quiet" data-decision="changes_requested"
                  aria-disabled={saving !== null || undefined} aria-describedby={saving === null ? undefined : holdId}
                  onClick={() => { if (saving === null) props.onRequest("changes_requested"); }} disabled={decisionHeld}>
                  Ask for changes…
                </button>
              )}
              {can("rejected") && (
                <button type="button" className="enq-quiet" data-decision="rejected"
                  aria-disabled={saving !== null || undefined} aria-describedby={saving === null ? undefined : holdId}
                  onClick={() => { if (saving === null) props.onRequest("rejected"); }} disabled={decisionHeld}>
                  Reject…
                </button>
              )}
              {withdraw}
            </div>
          )}
          {planHold !== false && (can("approved") || can("changes_requested") || can("rejected")) ? planHold : (
            <p className="enq-next__hint" id={holdId}>
              {can("approved") && gangwayHold !== null ? `It can be approved once every tight gangway is accepted. ${gangwayHold}` : saving ?? (can("approved")
                ? `${hasPlanner ? "Each decision emails the planner" : `Approving emails ${hallkeepers}`}. You will see who hears before anything is sent.`
                : noDecisionWords(entry.reviewStatus))}
            </p>
          )}
          {notices}
        </div>
      );
    case "changes_requested":
      return (
        <div className="rev-next" aria-busy={context.status === "loading"}>
          {withdraw !== false && <div className="enq-actions">{withdraw}</div>}
          <p className="enq-next__hint">
            {`Back with ${entry.plannerName ?? "the planner"} for changes. It returns to To start when it is submitted again.`}
          </p>
          {notices}
        </div>
      );
    default:
      return <div className="rev-next"><p className="enq-next__hint">{noDecisionWords(entry.reviewStatus)}</p>{notices}</div>;
  }
}

function noDecisionWords(status: ConfigurationReviewStatus): string {
  return `Your role has no decision to make while this review is ${STATUS_IN_WORDS[status]}.`;
}

interface ConfirmWords {
  readonly question: (name: string) => string;
  /** `hallkeepers`: whom an approval emails at the venue, as approvalConsequence takes it. */
  readonly consequence: (hasPlanner: boolean, emails: boolean, hallkeepers: string | null) => string;
  /** The note's label, or null when the decision takes none. */
  readonly noteLabel: string | null;
  readonly confirm: (hasPlanner: boolean, emails: boolean) => string;
  readonly saving: string;
  readonly cancel: string;
}

const CONFIRM_WORDS: Readonly<Record<ReviewDecision, ConfirmWords>> = {
  approved: {
    question: (name) => `Approve ${name}?`,
    consequence: approvalConsequence,
    noteLabel: null,
    confirm: (_, emails) => (emails ? "Approve and email" : "Approve"),
    saving: "Approving…",
    cancel: "Cancel",
  },
  changes_requested: {
    question: (name) => `Ask for changes on ${name}?`,
    consequence: (hasPlanner) => noteConsequence(hasPlanner),
    noteLabel: "What needs to change",
    confirm: (hasPlanner) => (hasPlanner ? "Send to the planner" : "Record the request"),
    saving: "Sending…",
    cancel: "Cancel",
  },
  rejected: {
    question: (name) => `Reject ${name}?`,
    consequence: (hasPlanner) => noteConsequence(hasPlanner),
    noteLabel: "Why it cannot be approved",
    confirm: (hasPlanner) => (hasPlanner ? "Reject and email" : "Reject"),
    saving: "Rejecting…",
    cancel: "Cancel",
  },
  withdrawn: {
    question: (name) => `Withdraw ${name} from review?`,
    consequence: () => "The review ends here. The planner can change the layout and send it again. Nobody is emailed.",
    noteLabel: null,
    confirm: () => "Withdraw",
    saving: "Withdrawing…",
    cancel: "Keep it in review",
  },
};

const DECISION_TONE: Readonly<Record<ReviewDecision, "approved" | "declined" | "review">> = {
  approved: "approved",
  changes_requested: "review",
  rejected: "declined",
  withdrawn: "declined",
};

/** The longest message that the review takes with a decision. */
const MESSAGE_MAX = 2000;

function ConfirmDecision({ entry, acrossVenues, decision, demoEligible, saving, held, notes, places, doubts, onConfirm, onCancel }: {
  readonly entry: PendingReviewEntry;
  readonly acrossVenues: boolean;
  readonly decision: ReviewDecision;
  readonly demoEligible: boolean;
  readonly saving: boolean;
  /** The decision waits: the version it would name is being read, or could
   *  not be. The note stays as typed. */
  readonly held: boolean;
  /** The gangways' own notes as they stand, which the message begins with; the person can change all of it. */
  readonly notes: GangwayNotesToSend;
  /** The places that a message which sends the layout back is about; none with any other decision. */
  readonly places: readonly GangwayPlace[];
  /** What nobody can tell yet of a press on them: said beside the message, and it holds nothing back. */
  readonly doubts: readonly GangwayInDoubt[];
  readonly onConfirm: (input: { readonly note: string; readonly notifyTeam: boolean }) => void;
  readonly onCancel: () => void;
}): ReactElement {
  const questionId = useId();
  const rehearsalHintId = useId();
  // The notes that the message has. It follows a decision that is made while the form is open for as long as nobody has
  // changed a word of it; after that the person is told what it lacks, and what of it no longer stands, each with a press.
  const [has, setHas] = useState(notes);
  const [note, setNote] = useState(notes.words);
  const follows = !saving && note === has.words;
  useEffect(() => { if (follows && notes.words !== has.words) { setHas(notes); setNote(notes.words); } }, [follows, notes, has.words]);
  const lacks = follows ? [] : notes.lines.filter(({ line }) => !has.lines.some((had) => had.line === line));
  const withThem = [note.trimEnd(), ...lacks.map(({ line }) => line)].filter((part) => part !== "").join("\n");
  const gone = follows ? NOTHING_GONE : noLongerStanding(note, has.lines, notes.standing);
  const goneSaid = goneWords(gone), changedSaid = goneChangedWords(gone);
  const takeOut = (): void => {
    if (saving) return;
    const lines = has.lines.filter((one) => !gone.asWritten.includes(one));
    // With nothing of the person's own left in it, it follows the gangways again.
    setHas({ ...has, lines, words: lines.map(({ line }) => line).join("\n") });
    setNote(withoutLines(note, gone.asWritten.map(({ line }) => line)));
    noteRef.current?.focus();
  };
  const add = (): void => {
    if (saving) return;
    // What no longer stands and is still in it stays known, so that it is still said.
    setHas({ ...notes, lines: [...has.lines.filter(({ line }) => !notes.lines.some((one) => one.line === line)), ...notes.lines] });
    setNote(withThem);
    noteRef.current?.focus();
  };
  const inDoubt = inDoubtWords(doubts, places, has.lines.filter(({ line }) => stands(line, note)));
  const inDoubtId = useId();
  const without = gangwayNotesLeftOutWords(notes.leftOut);
  const withoutId = useId();
  const describedBy = [...(inDoubt.length === 0 ? [] : [inDoubtId]), ...(without === null ? [] : [withoutId])].join(" ");
  const [notifyTeam, setNotifyTeam] = useState(true);
  const noteRef = useRef<HTMLTextAreaElement>(null);
  const questionRef = useRef<HTMLParagraphElement>(null);
  const words = CONFIRM_WORDS[decision];
  const hasPlanner = entry.userId !== null;
  const hallkeepers = hallkeepersEmailed(entry, acrossVenues);
  const emails = decision !== "approved" || !demoEligible || notifyTeam;
  const needsNote = words.noteLabel !== null;
  const ready = !saving && !held && (!needsNote || note.trim() !== "");

  // A precise pointer goes straight to the note; on touch the keyboard would
  // cover the confirmation, so focus lands on the question instead.
  useEffect(() => {
    const finePointer = typeof window.matchMedia === "function" && window.matchMedia("(pointer: fine)").matches;
    (finePointer && noteRef.current !== null ? noteRef.current : questionRef.current)?.focus();
  }, []);

  const confirm = (): void => {
    if (ready) onConfirm({ note: note.trim(), notifyTeam });
  };

  return (
    <div className="enq-confirm" role="group" aria-labelledby={questionId} data-tone={DECISION_TONE[decision]}
      data-testid={`review-confirm-${decision}`}>
      <p className="enq-confirm__question" id={questionId} ref={questionRef} tabIndex={-1}>{words.question(entry.name)}</p>
      <p className="enq-confirm__consequence" data-testid={decision === "approved" ? "approve-consequence" : undefined}>
        {words.consequence(hasPlanner, emails, hallkeepers)}
      </p>
      {decision === "approved" && demoEligible && (
        <div className="rev-rehearsal">
          <label>
            <input type="checkbox" checked={notifyTeam} disabled={saving} aria-describedby={rehearsalHintId}
              onChange={(event) => { setNotifyTeam(event.target.checked); }} />
            <span>{hasPlanner ? "Email the planner and hallkeepers" : `Email ${hallkeepers ?? "your venue's hallkeepers"}`}</span>
          </label>
          <p id={rehearsalHintId}>This is a rehearsal plan, so it can be approved without emailing anyone.</p>
        </div>
      )}
      {needsNote && (
        <label>
          <span>{words.noteLabel}</span>
          <textarea ref={noteRef} value={note} maxLength={MESSAGE_MAX} rows={3} disabled={saving} required aria-required="true"
            aria-describedby={describedBy === "" ? undefined : describedBy}
            onChange={(event) => { setNote(event.target.value); }}
            onKeyDown={(event) => {
              if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                event.preventDefault();
                confirm();
              }
            }} />
        </label>
      )}
      {without !== null && <p className="enq-next__hint" id={withoutId}>{without}</p>}
      {needsNote && (
        // On the page before there is a word in it, so that what comes while the message is written is heard, each by itself.
        <div className="rev-message" role="status" aria-atomic="false">
          {inDoubt.length > 0 && <div id={inDoubtId}>{inDoubt.map((words) => <p className="enq-next__hint" key={words}>{words}</p>)}</div>}
          {goneSaid !== null && (
            <div className="rev-plan__retry">
              <p className="enq-next__hint">{goneSaid}</p>
              <button type="button" className="enq-quiet" aria-disabled={saving} onClick={takeOut}>{gone.asWritten.length === 1 ? "Take it out" : "Take them out"}</button>
            </div>
          )}
          {changedSaid !== null && <p className="enq-next__hint">{changedSaid}</p>}
          {lacks.length > 0 && (
            <div className="rev-plan__retry">
              <p className="enq-next__hint">{`Decided since you began this message, and not in it: ${lacks.map(({ where }) => where).join("; ")}.`}</p>
              {withThem.length <= MESSAGE_MAX && <button type="button" className="enq-quiet" aria-disabled={saving} onClick={add}>Add to the message</button>}
            </div>
          )}
        </div>
      )}
      <div className="enq-actions">
        <button type="button" className="enq-cta" onClick={confirm} disabled={!ready} aria-busy={saving}>
          {saving && <ActivityIndicator size={18} />}
          {saving ? words.saving : words.confirm(hasPlanner, emails)}
        </button>
        <button type="button" className="enq-quiet" onClick={onCancel} disabled={saving}>{words.cancel}</button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// The plan as it was submitted
// ---------------------------------------------------------------------------

function SubmittedPlan({ entry, snapshot, gangways, onRetry }: {
  readonly entry: PendingReviewEntry;
  readonly snapshot: SnapshotState;
  /** The tight gangways of this very version, to be marked on it. */
  readonly gangways: Gangways | null;
  readonly onRetry: () => void;
}): ReactElement {
  return (
    <section className="enq-section">
      <h3>The plan submitted</h3>
      {snapshot.status === "loading" && <ActivityStatus className="enq-panel__activity">Reading the submitted plan…</ActivityStatus>}
      {snapshot.status === "none" && <p className="enq-next__hint">No submitted plan is on record for this layout.</p>}
      {snapshot.status === "error" && (
        <div className="rev-plan__retry">
          <p className="enq-next__hint">The submitted plan could not be read.</p>
          <button type="button" className="enq-quiet" onClick={onRetry}>Try again</button>
        </div>
      )}
      {snapshot.status === "ready" && <PlanFacts entry={entry} snapshot={snapshot.snapshot} gangways={gangways} />}
      {snapshot.status === "unshown" && (
        <p className="enq-next__hint" data-testid="review-plan-unshown">
          {`Version ${snapshot.version.toLocaleString("en-GB")} cannot be shown here: open the layout to look it over as it stands now.`}
        </p>
      )}
      <div className="enq-actions rev-tools">
        <a className="enq-quiet" href={`/plan/${entry.id}`} target="_blank" rel="noreferrer">
          Open the layout <ArrowUpRight size={16} aria-hidden="true" />
          <span className="vv-sr-only"> (opens in a new tab)</span>
        </a>
        <a className="enq-quiet" href={`/hallkeeper/${entry.id}`} target="_blank" rel="noreferrer">
          Preview the setup sheet <ArrowUpRight size={16} aria-hidden="true" />
          <span className="vv-sr-only"> (opens in a new tab)</span>
        </a>
      </div>
    </section>
  );
}

const PLAN_ITEMS_SHOWN = 5;

function PlanFacts({ entry, snapshot, gangways }: { readonly entry: PendingReviewEntry; readonly snapshot: ConfigurationSheetSnapshot; readonly gangways: Gangways | null }): ReactElement {
  const frozen = prepareFrozenPlan(snapshot.payload.floorPlan);
  const items = [...snapshot.payload.totals.entries].sort((a, b) => b.qty - a.qty);
  const shown = items.slice(0, PLAN_ITEMS_SHOWN);
  const more = items.length - shown.length;
  const frozenAt = venueMoment(snapshot.createdAt);
  return (
    <div className="rev-plan" data-marked={(gangways?.places.length ?? 0) > 0}>
      {frozen.kind === "saved" && (
        <PlanThumbnail plan={frozen.plan} name={entry.name} room={snapshot.payload.space.name}
          marks={gangwayMarks(gangways?.places ?? [], frozen.plan)} tight={gangwaysOf(gangways?.places ?? []).length} />
      )}
      <div className="rev-plan__facts">
        <p className="rev-plan__version">
          Version {snapshot.version.toLocaleString("en-GB")}{frozenAt === null ? "" : `, frozen ${frozenAt}`}
        </p>
        {shown.length === 0 ? (
          <p className="enq-next__hint">The plan has no furniture on it.</p>
        ) : (
          <dl className="rev-plan__items">
            {shown.map((item) => (
              <div key={`${item.category}:${item.name}`}>
                <dt>{item.name}</dt>
                <dd>{item.qty.toLocaleString("en-GB")}</dd>
              </div>
            ))}
          </dl>
        )}
        {more > 0 && <p className="enq-next__hint">and {more.toLocaleString("en-GB")} more {more === 1 ? "kind" : "kinds"} of item</p>}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Timeline
// ---------------------------------------------------------------------------

const TIMELINE_TONE: Readonly<Partial<Record<ConfigurationReviewStatus, string>>> = {
  submitted: "new",
  under_review: "review",
  approved: "approved",
  rejected: "declined",
  changes_requested: "review",
};

function ReviewTimeline({ history, status }: {
  readonly history: readonly ReviewHistoryEntry[] | null;
  readonly status: ReviewContextState["status"];
}): ReactElement {
  return (
    <>
      {history !== null && history.length > 0 && (
        <ol className="enq-timeline">
          {history.map((entry, index) => {
            // The plan on this page is the newest version's, and the marks in an older answer are not of that one.
            const marks = gangwayOlderMarksWords(history, index);
            return (
              <li key={entry.id}>
                <span className="enq-dot" data-tone={TIMELINE_TONE[entry.toStatus] ?? "other"} aria-hidden="true" />
                <strong>{timelineSentence(entry)}</strong>
                <time dateTime={entry.createdAt}>{venueMoment(entry.createdAt) ?? entry.createdAt}</time>
                {entry.note !== null && entry.note.trim() !== "" && <q>{entry.note.trim()}</q>}
                {marks !== null && <span>{marks}</span>}
              </li>
            );
          })}
        </ol>
      )}
      {history !== null && history.length === 0 && <p className="enq-next__hint">Nothing is recorded yet.</p>}
      {history === null && status === "loading" && <ActivityStatus className="enq-panel__activity">Reading the timeline…</ActivityStatus>}
      {history === null && status === "error" && <p className="enq-next__hint">The timeline could not be read.</p>}
    </>
  );
}

/** Since when this review has waited, for the overview. */
export function waitedWords(entry: PendingReviewEntry, nowMs: number): string | null {
  return relativeAge(waitingSince(entry), nowMs);
}
