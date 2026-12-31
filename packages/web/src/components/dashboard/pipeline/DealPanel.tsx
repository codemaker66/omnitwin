import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactElement, type RefObject } from "react";
import { isOpenOpportunityStage, isValidOpportunityStageTransition, occasionLabel, opportunityFieldsChangedSinceSeen, SUPPORTED_CURRENCIES } from "@omnitwin/types";
import { ArrowLeft, ArrowUpRight, ChevronDown, ChevronUp, X } from "lucide-react";
import type { OpportunityLostTo, PriceBasis } from "@omnitwin/types";
import { LEFT_BLANK, closedAlreadyWords, closingPutAwayWords, savedElsewhereWords, stepPutAwayWords, typedStepWords } from "../changed-elsewhere.js";
import type { Activity, DealContact, DealQuote, FollowUpTask, Opportunity, StageMove } from "../../../api/crm.js";
import { getCompetitorNames, type CompetitorNames } from "../../../api/competitor-watch.js";
import type { StaffProposal } from "../../../api/proposals.js";
import { telHref } from "../../hallkeeper/sheet-facts.js";
import { useFigureFault } from "../../../hooks/use-figure-fault.js";
import { noonOf } from "../../../pages/diary/lib/board-time.js";
import { formatMinorAsCurrency, parsePoundsToMinor, poundsRefusal } from "../../../lib/money-input.js";
import { statedGuestCount } from "../../../lib/stated-guest-count.js";
import { ActivityIndicator, ActivityStatus } from "../../shared/Activity.js";
import { GuestNumbers } from "../../shared/guest-numbers/GuestNumbers.js";
import { poundsTyped } from "../pricing/competitor-watch-format.js";
import { proposalStatusWords } from "../clients/clients-desk-format.js";
import { useOpenRecord } from "../notes/note-records.js";
import { eventDateParts, eventLead, eventWeekday, venueCalendarDate, venueDate, venueMoment, venueSince } from "../enquiries/enquiry-desk-format.js";
import {
  CLOSE_REASONS, asStage, dealStageWords, dealTimeline, dueIsPressing, dueWords, isClosingMove, stagePath, stageSince, stageSteps,
  type DealStep,
} from "./pipeline-desk-format.js";
import { DealStageChip } from "./PipelineStages.js";

// ---------------------------------------------------------------------------
// One deal in the forest panel beside the ledger: what the event is, who it
// is with and what it is worth in large type, where it stands on its path,
// and the one next step for its stage in the same place every time. Closing
// a deal as won or lost asks why, in place, before it moves.
// ---------------------------------------------------------------------------

export interface DealDetail {
  readonly opportunity: Opportunity;
  readonly activities: readonly Activity[];
  readonly tasks: readonly FollowUpTask[];
  readonly proposals: readonly StaffProposal[];
  readonly history: readonly StageMove[];
  readonly contact: DealContact | null;
  readonly room: string | null;
  /** The newest live quote, which the value can be filled from. */
  readonly latestQuote: DealQuote | null;
}

/** How a change that says what the person saw ended: saved; not saved (said
 *  where it was made); or refused because a colleague changed one of its
 *  fields since, with the deal as it now stands. A move that was made says
 *  the step the deal has after it. */
export type SeenSave =
  | { readonly kind: "saved"; readonly standing?: SeenStep }
  | { readonly kind: "failed" }
  | { readonly kind: "changed"; readonly standing: Opportunity };

/** What a deal is closed with. */
export interface Closing {
  readonly reason: string;
  readonly lostTo: OpportunityLostTo | null;
  readonly given: readonly string[];
}

/** The next step and its date as the person was shown them. */
export interface SeenStep {
  readonly nextAction: string;
  readonly nextActionDueAt: string | null;
}

/** The next step's fields a change names, and what the person saw of them. */
export interface NextStepChange {
  readonly nextAction?: string;
  readonly nextActionDueAt?: string | null;
}

/** What the panel is saving. That control says so; the desk makes one
 *  change at a time, so every other change waits until it has answered
 *  rather than taking a press it would drop. */
export type DealSaving = "step" | "value" | "next" | "task" | "note" | { readonly task: string } | null;

export interface DealNavigation {
  readonly layout: "wide" | "single";
  readonly canPrevious: boolean;
  readonly canNext: boolean;
  readonly onClose: () => void;
  readonly onStep: (direction: 1 | -1) => void;
}

export interface DealPanelProps {
  readonly detail: DealDetail;
  readonly nowMs: number;
  readonly saving: DealSaving;
  /** The last action's failure, said where it happened. */
  readonly failure: {
    readonly where: "step" | "value" | "next" | "task" | "note";
    readonly message: string;
    /** It speaks of the closing form, and goes with it. */
    readonly ofForm?: boolean;
  } | null;
  readonly announcement: string | null;
  readonly stampKey: number | null;
  readonly navigation: DealNavigation;
  readonly headingRef: RefObject<HTMLHeadingElement>;
  /** A move replaces the deal's step and date, so it says what the person was
   *  shown of both, and answers as a save does. `closing` is what a deal is
   *  marked won or lost with: the reason, who won (said only as it is marked
   *  lost), and all of it in words, for a notice if the person has gone. */
  readonly onMove: (to: string, seen: SeenStep, closing: Closing | null) => Promise<SeenSave>;
  readonly onDraftProposal: (seen: SeenStep) => Promise<SeenSave>;
  /** `seen` is the value the person was shown; `typed` says whether they
   *  wrote it (the editor) or took it (the quote's total). */
  readonly onSaveValue: (minor: number, seen: number, typed: boolean) => Promise<SeenSave>;
  /** Only the fields the person changed, with what they saw of each. */
  readonly onSaveNext: (change: NextStepChange, seen: NextStepChange) => Promise<SeenSave>;
  /** Puts away what the last save or move said where it was made, once its
   *  editor or form is closed: a refusal's "shown beside yours" with nothing
   *  beside it, or its "Your words are still here", would no longer be true. */
  readonly onDismissFailure: (where: "step" | "value" | "next") => void;
  /** The guest numbers of this deal's event were changed, or found changed; `given` is the number the deal took with it, null when it kept its own. */
  readonly onGuestNumbers: (dealId: string, given: number | null) => void;
  /** Each resolves true once saved, so the panel can put its form away. */
  readonly onAddTask: (title: string, dueAt: string | null) => Promise<boolean>;
  readonly onCompleteTask: (task: FollowUpTask) => void;
  readonly onAddNote: (body: string) => Promise<boolean>;
  readonly onOpenProposal: (proposalId: string) => void;
  /** Opens the contact on the Clients desk; absent for those who cannot open
   *  Clients (sales), who are offered no way there rather than a refusal. */
  readonly onOpenClient?: ((contactId: string) => void) | undefined;
}

function isEditable(target: EventTarget): boolean {
  return target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement
    || target instanceof HTMLSelectElement || (target instanceof HTMLElement && target.isContentEditable);
}

/** A date input's day as the moment the API stores: midday on the venue's clock, as it writes one itself. */
function dayToDueAt(day: string): string | null {
  const noon = noonOf(day);
  return Number.isNaN(noon) ? null : new Date(noon).toISOString();
}

/** A day with something in it that names none: a date field gives 0026-10-09 for a year of two figures, and calls it a
 *  date. Never kept as "no date": nothing is saved until it is written in full. */
function dayIsUnfinished(day: string): boolean {
  return day !== "" && dayToDueAt(day) === null;
}

const YEAR_IN_FULL = "Write the year in full, as in 2027. Nothing was saved.";

/** A stored due moment as the date input shows it. */
function dueDay(dueAt: string | null): string {
  return dueAt === null ? "" : venueCalendarDate(dueAt) ?? "";
}

/** What a control is described by: the ids of the hints and errors that speak
 *  of it, or nothing. */
function describedBy(...ids: readonly (string | null)[]): string | undefined {
  const named = ids.filter((id): id is string => id !== null);
  return named.length === 0 ? undefined : named.join(" ");
}

/** A value as the panel shows it, without pence when there are none. */
function valueWords(minor: number, currency: string): string | null {
  return minor > 0 ? formatMinorAsCurrency(minor, currency).replace(/\.00$/u, "") : null;
}

export function DealPanel(props: DealPanelProps): ReactElement {
  const { detail, nowMs, navigation, headingRef } = props;
  const deal = detail.opportunity;
  // "Write down" in the header is about this deal while it is open.
  useOpenRecord({ kind: "deal", id: deal.id });
  const headingId = useId();
  const occasion = occasionLabel(deal.eventType);
  const since = stageSince(deal.stage, detail.history);
  const sinceWords = since === null ? null : venueSince(since, nowMs);

  const step = (event: KeyboardEvent<HTMLElement>): void => {
    if (event.altKey || event.ctrlKey || event.metaKey || isEditable(event.target)) return;
    if (event.key !== "j" && event.key !== "k") return;
    event.preventDefault();
    navigation.onStep(event.key === "j" ? 1 : -1);
  };

  return (
    <section className="enq-panel pl-panel" data-register="forest" aria-labelledby={headingId} onKeyDown={step}>
      <div className="enq-panel__body">
        <div className="enq-panel__bar">
          {navigation.layout === "single" ? (
            <button type="button" className="enq-back" onClick={navigation.onClose}>
              <ArrowLeft size={16} aria-hidden="true" /> Back to the pipeline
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
            <button type="button" className="enq-close" onClick={navigation.onClose} aria-label="Close deal" aria-keyshortcuts="Escape">
              <X size={18} aria-hidden="true" />
            </button>
          )}
        </div>

        <p className="enq-eyebrow">Deal{occasion === null ? "" : ` · ${occasion}`}</p>
        <h2 className="enq-panel__name" id={headingId} ref={headingRef} tabIndex={-1}>{deal.title}</h2>
        <div className="enq-panel__status">
          <DealStageChip key={props.stampKey ?? "still"} stage={deal.stage} stamped={props.stampKey !== null} />
          {sinceWords !== null && <span className="pl-since">since {sinceWords}</span>}
        </div>
        <p className="vv-sr-only" role="status">{props.announcement}</p>

        <DealFacts {...props} />
        <ol className="enq-path pl-path" aria-label="Stages">
          {deal.stage === "lost" || deal.stage === "archived" ? (
            <li data-state="current"><span className="enq-path__mark" aria-hidden="true" />{deal.stage === "lost" ? "Lost" : "Archived"}</li>
          ) : stagePath(deal.stage).map((stop) => (
            <li key={stop.stage} data-state={stop.state} aria-current={stop.state === "current" ? "step" : undefined}>
              <span className="enq-path__mark" aria-hidden="true" />{stop.label}
            </li>
          ))}
        </ol>

        <NextStep {...props} />
        <FollowUps {...props} />
        {detail.contact !== null && <WithWhom contact={detail.contact} onOpenClient={props.onOpenClient} />}
        <Proposals proposals={detail.proposals} onOpenProposal={props.onOpenProposal} />
        <Timeline {...props} />
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Facts, with the value that can be put right in place
// ---------------------------------------------------------------------------

function DealFacts({ detail, nowMs, saving, failure, onSaveValue, onDismissFailure, onGuestNumbers }: DealPanelProps): ReactElement {
  const deal = detail.opportunity;
  const stage = asStage(deal.stage);
  const guests = statedGuestCount(deal.guestCount);
  const date = eventDateParts(deal.preferredDate);
  const weekday = eventWeekday(deal.preferredDate);
  const lead = eventLead(deal.preferredDate, nowMs);
  const [editing, setEditing] = useState(false);
  const [pounds, setPounds] = useState("");
  // A deal kept in another currency (none is opened in one now) is put right
  // in that currency, and the box says which.
  const inPounds = deal.currency === SUPPORTED_CURRENCIES[0];
  const typed = useFigureFault(pounds, parsePoundsToMinor, inPounds ? valueRefusal : otherValueRefusal);
  // The value the editor was opened on, or last shown beside it: what a save
  // says the person saw. A colleague's value saved since stands under theirs.
  const [base, setBase] = useState(deal.estimatedValueMinor);
  const [elsewhere, setElsewhere] = useState<string | null>(null);
  const hintId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const value = valueWords(deal.estimatedValueMinor, deal.currency);
  // The value follows the quote only when the booker says so; a figure they
  // set is theirs. A quote in another currency is not offered.
  const quote = detail.latestQuote !== null && detail.latestQuote.currency === deal.currency ? detail.latestQuote : null;
  const quoted = quote === null ? null : formatMinorAsCurrency(quote.totalMinor, quote.currency).replace(/\.00$/u, "");

  useEffect(() => { if (editing) inputRef.current?.focus(); }, [editing]);

  const open = (): void => {
    setPounds(deal.estimatedValueMinor > 0 ? (deal.estimatedValueMinor / 100).toFixed(2).replace(/\.00$/u, "") : "");
    setBase(deal.estimatedValueMinor);
    setElsewhere(null);
    setEditing(true);
  };
  const close = (): void => {
    setEditing(false);
    setElsewhere(null);
    onDismissFailure("value");
  };
  const save = (): void => {
    if (saving !== null) return;
    const minor = parsePoundsToMinor(pounds);
    if (minor === null) {
      typed.refuse();
      inputRef.current?.focus();
      return;
    }
    // Nothing changed: nothing to send.
    if (minor === base) {
      close();
      return;
    }
    void onSaveValue(minor, base, true).then((outcome) => {
      if (outcome.kind === "saved") close();
      if (outcome.kind !== "changed") return;
      // The person's figure stays in the box; the colleague's stands under it,
      // and is what the next save says it saw.
      setElsewhere(savedElsewhereWords(valueWords(outcome.standing.estimatedValueMinor, outcome.standing.currency) ?? LEFT_BLANK));
      setBase(outcome.standing.estimatedValueMinor);
    });
  };

  return (
    <>
      <dl className="enq-facts pl-facts">
        <div>
          <dt>{date === null ? "Date" : `${weekday ?? ""}${lead === null ? "" : `, ${lead}`}`}</dt>
          <dd className={date === null ? "enq-facts__muted" : undefined}>{date === null ? "To be confirmed" : `${date.day} ${date.month} ${date.year}`}</dd>
        </div>
        <div>
          <dt>guests</dt>
          <dd className={guests === null ? "enq-facts__muted" : undefined}>
            {guests === null ? "To come" : guests.toLocaleString("en-GB")}
          </dd>
        </div>
        <div>
          <dt>room</dt>
          <dd className={detail.room === null ? "enq-facts__muted" : "enq-facts__room"}>{detail.room ?? "Not chosen"}</dd>
        </div>
      </dl>
      {/* A deal that was lost or put away keeps the number it ended with. */}
      <GuestNumbers eventId={stage !== null && isOpenOpportunityStage(stage) ? deal.eventId : null} venueId={deal.venueId} eventName={deal.title}
        guests={guests} onNumbers={(_numbers, followed) => { onGuestNumbers(deal.id, followed); }} />
      <div className="pl-value">
        {editing ? (
          <form className="pl-value__form" onSubmit={(event) => { event.preventDefault(); save(); }}>
            <label>
              <span>Estimated value, in {inPounds ? "pounds" : deal.currency}</span>
              <input ref={inputRef} inputMode="decimal" value={pounds} disabled={saving === "value"}
                aria-invalid={typed.fault !== null} aria-describedby={describedBy(typed.fault === null ? null : typed.faultId, elsewhere === null ? null : hintId)}
                onBlur={typed.leave} onChange={(event) => { setPounds(event.target.value); }}
                onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); close(); } }} />
            </label>
            {elsewhere !== null && <p className="enq-next__hint" id={hintId} data-testid="deal-value-elsewhere">{elsewhere}</p>}
            <div className="enq-actions">
              <button type="submit" className="enq-cta" disabled={saving !== null} aria-busy={saving === "value"}>
                {saving === "value" && <ActivityIndicator size={18} />}
                {saving === "value" ? "Saving…" : "Save the value"}
              </button>
              <button type="button" className="enq-quiet" disabled={saving === "value"} onClick={close}>Cancel</button>
            </div>
            {typed.fault !== null && <p className="enq-confirm__error" id={typed.faultId} role="alert">{typed.fault}</p>}
          </form>
        ) : (
          <>
            <p className="pl-value__figure">
              <span className="vv-sr-only">Estimated value: </span>
              {value ?? <span className="pl-value__none">No value yet</span>}
            </p>
            <button type="button" className="enq-quiet pl-value__edit" onClick={open}>{value === null ? "Add a value" : "Change the value"}</button>
            {quote !== null && quoted !== null && (quote.totalMinor === deal.estimatedValueMinor ? (
              <p className="pl-value__quote">The latest quote's total.</p>
            ) : (
              <p className="pl-value__quote">
                <span>The latest quote comes to {quoted}.</span>
                <button type="button" className="enq-quiet" disabled={saving !== null} aria-busy={saving === "value"}
                  onClick={() => { void onSaveValue(quote.totalMinor, deal.estimatedValueMinor, false); }}>
                  {saving === "value" && <ActivityIndicator size={18} />}
                  {saving === "value" ? "Saving…" : `Use ${quoted}`}
                </button>
              </p>
            ))}
          </>
        )}
        {failure?.where === "value" && <p className="enq-confirm__error" role="alert">{failure.message}</p>}
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------
// The next step: what is owed and when, and the stage's one move
// ---------------------------------------------------------------------------

/** The next step's editor: what is written in it; the step and date it was
 *  opened on, or last shown beside it, which is what a save or a move says the
 *  person saw; and what a colleague saved since, said under each field. */
interface StepEditor {
  readonly text: string;
  readonly day: string;
  readonly base: SeenStep;
  readonly elsewhere: { readonly text: string | null; readonly day: string | null };
}

/** A deal being closed, as far as the person has said why. */
interface ClosingForm {
  readonly to: "won" | "lost";
  readonly reason: string;
  readonly winner: Winner;
  readonly otherName: string;
  readonly figure: string;
  readonly basis: PriceBasis;
}

/** What is open under the next step. One state, so an answer that lands late
 *  is weighed against what is written there by then, not what was written
 *  when the button was pressed. */
interface StepWork {
  /** The deal's stage when all this was last settled. */
  readonly stage: string;
  readonly editor: StepEditor | null;
  readonly closing: ClosingForm | null;
  /** The closing is with the server: its answer says what becomes of the
   *  form, not the stage the deal is found at meanwhile. */
  readonly closingOut: boolean;
  /** Words that left the screen with what they were written in, said in full. */
  readonly putAway: string | null;
}

function editorOn(step: SeenStep): StepEditor {
  return {
    text: step.nextAction, day: dueDay(step.nextActionDueAt),
    base: { nextAction: step.nextAction, nextActionDueAt: step.nextActionDueAt },
    elsewhere: { text: null, day: null },
  };
}

/** What the person changed in the editor; a field left alone is not named. */
function changedIn({ text, day, base }: StepEditor): NextStepChange {
  const words = text.trim();
  return {
    ...(words === base.nextAction ? {} : { nextAction: words }),
    ...(day === dueDay(base.nextActionDueAt) ? {} : { nextActionDueAt: day === "" ? null : dayToDueAt(day) }),
  };
}

/** The step and date as the editor has them: the person's where they changed
 *  one, else as they saw it. */
function writtenIn(editor: StepEditor): SeenStep {
  const mine = changedIn(editor);
  return {
    nextAction: mine.nextAction ?? editor.base.nextAction,
    nextActionDueAt: mine.nextActionDueAt === undefined ? editor.base.nextActionDueAt : mine.nextActionDueAt,
  };
}

function isWrittenIn(editor: StepEditor): boolean {
  const mine = changedIn(editor);
  return mine.nextAction !== undefined || mine.nextActionDueAt !== undefined;
}

/** The step and date written in the editor, in words, for when it has to go
 *  unsaved; null when nothing was written, or a box was only emptied. */
function unsavedIn(editor: StepEditor): string | null {
  const mine = changedIn(editor);
  if ((mine.nextAction ?? "") === "" && mine.nextActionDueAt === undefined) return null;
  return typedStepWords(writtenIn(editor));
}

/** The editor after a save or a move was refused. What the person wrote stays
 *  as written, with the colleague's beside it; a field they left alone takes
 *  the saved value. What is shown is what the next one says it saw. */
function besideTheirs(editor: StepEditor, standing: Opportunity): StepEditor {
  const mine = changedIn(editor);
  const theirs = opportunityFieldsChangedSinceSeen(standing, editor.base, mine);
  return {
    text: mine.nextAction === undefined ? standing.nextAction : editor.text,
    day: mine.nextActionDueAt === undefined ? dueDay(standing.nextActionDueAt) : editor.day,
    base: { nextAction: standing.nextAction, nextActionDueAt: standing.nextActionDueAt },
    elsewhere: {
      text: theirs.includes("nextAction") ? savedElsewhereWords(standing.nextAction) : null,
      day: theirs.includes("nextActionDueAt")
        ? savedElsewhereWords(standing.nextActionDueAt === null ? LEFT_BLANK : venueDate(standing.nextActionDueAt) ?? LEFT_BLANK)
        : null,
    },
  };
}

/** What the person has given in a closing form, as the form shows it: nothing
 *  until a reason, a venue or a figure is there. */
function givenIn({ reason, winner, otherName, figure, basis }: ClosingForm): readonly string[] {
  const venue = winner.kind === "set" ? winner.name : winner.kind === "other" ? otherName.trim() : "";
  const theirFigure = winner.kind === "unsaid" ? "" : figure.trim();
  return [
    ...(reason.trim() === "" ? [] : [`the reason "${reason.trim()}"`]),
    ...(venue === "" ? [] : [`the venue "${venue}"`]),
    ...(theirFigure === "" ? [] : [`the figure "${theirFigure}" ${basis === "fixed" ? "in total" : "a head"}`]),
  ];
}

/** Whether the deal's newest move is this very closing, its reason and who won
 *  as they were given: then nothing given in it is missing from the record,
 *  whoever's press put it there (often this person's own, whose answer never
 *  came). */
export function closingStands(to: string, { reason, lostTo }: Pick<Closing, "reason" | "lostTo">, newest: StageMove | undefined): boolean {
  if (newest === undefined || newest.toStage !== to || (newest.note ?? "").trim() !== reason.trim()) return false;
  const won = newest.lostTo ?? null;
  if (lostTo === null || won === null) return lostTo === null && won === null;
  return won.competitorId === lostTo.competitorId
    && (lostTo.otherName === null || won.name === lostTo.otherName)
    && won.clientFigureMinor === lostTo.clientFigureMinor
    && won.clientFigureBasis === lostTo.clientFigureBasis;
}

/** The same, of a closing as it stands in the form. */
function isOnRecord(closing: ClosingForm, newest: StageMove | undefined): boolean {
  const read = closing.to === "lost" ? readLostTo(closing.winner, closing.otherName, closing.figure, closing.basis) : { value: null, problem: null };
  return read.problem === null && closingStands(closing.to, { reason: closing.reason, lostTo: read.value }, newest);
}

/** What stays open once the deal is found at another stage. A half-made
 *  decision goes, and so does an editor with nothing written in it. Words
 *  never do: a closing form with anything given in it stays while the deal can
 *  still be closed so, and when it cannot, what was given is said, unless the
 *  deal's own record holds it. */
function settledAt(work: StepWork, stage: string, newest: StageMove | undefined): StepWork {
  const { editor, closing } = work;
  const at = asStage(stage);
  const allowed = closing !== null && at !== null && isValidOpportunityStageTransition(at, closing.to);
  const given = closing === null ? [] : givenIn(closing);
  return {
    ...work,
    stage,
    editor: editor !== null && isWrittenIn(editor) ? editor : null,
    closing: allowed && given.length > 0 ? closing : null,
    putAway: closing === null || allowed || given.length === 0 || isOnRecord(closing, newest) ? work.putAway
      : stage === closing.to ? closedAlreadyWords(dealStageWords(closing.to), given)
        : closingPutAwayWords(dealStageWords(stage), dealStageWords(closing.to), given),
  };
}

/** What a move the person made leaves open. Made, it gives the deal its
 *  stage's own step, so the editor and the form go, and words written in the
 *  editor and not saved are said. Refused for a colleague's change, everything
 *  stays, whatever stage the deal now has, with the colleague's step beside an
 *  open editor. Failed, everything stays as it is. */
function afterMove(work: StepWork, outcome: SeenSave): StepWork {
  const { editor } = work;
  if (outcome.kind === "failed") return { ...work, closingOut: false };
  if (outcome.kind === "changed") {
    return { ...work, stage: outcome.standing.stage, closingOut: false, editor: editor === null ? null : besideTheirs(editor, outcome.standing) };
  }
  const unsaved = editor === null ? null : unsavedIn(editor);
  // A draft made without its move leaves the deal its own step, and so the words written for it.
  if (outcome.standing === undefined) return { ...work, editor: unsaved === null ? null : editor, closing: null, closingOut: false, putAway: null };
  return {
    ...work, editor: null, closing: null, closingOut: false,
    putAway: unsaved === null ? null : stepPutAwayWords(unsaved, outcome.standing),
  };
}

function NextStep({ detail, nowMs, saving, failure, onMove, onDraftProposal, onSaveNext, onDismissFailure }: DealPanelProps): ReactElement {
  const deal = detail.opportunity;
  const headingId = useId();
  const textHintId = useId();
  const dayHintId = useId();
  const dayFaultId = useId();
  const [refusedDay, setRefusedDay] = useState<string | null>(null);
  const drafted = detail.proposals.some((proposal) => proposal.status === "draft");
  const steps = withDraft(stageSteps(deal.stage), deal.stage, drafted);
  const [work, setWork] = useState<StepWork>({ stage: deal.stage, editor: null, closing: null, closingOut: false, putAway: null });
  const { editor, closing, putAway } = work;
  const textRef = useRef<HTMLInputElement>(null);
  const dayRef = useRef<HTMLInputElement>(null);
  const dayRefused = editor !== null && editor.day === refusedDay;
  const busy = saving === "step";
  const held = saving !== null;
  const closed = deal.stage === "won" || deal.stage === "lost" || deal.stage === "archived";
  const due = dueWords(deal, nowMs);
  const pressing = dueIsPressing(deal, nowMs);

  // Settled while rendering rather than in an effect, which would also run
  // once the panel first appears and undo a Change pressed before then.
  if (work.stage !== deal.stage && !work.closingOut) setWork(settledAt(work, deal.stage, detail.history[0]));
  const editing = editor !== null;
  useEffect(() => { if (editing) textRef.current?.focus(); }, [editing]);

  // The editor is drawn in place of the deal's own step, so while it is open
  // the person has been shown its base, not a step read again behind it.
  const seen: SeenStep = editor === null ? { nextAction: deal.nextAction, nextActionDueAt: deal.nextActionDueAt } : editor.base;

  const write = (part: { readonly text: string } | { readonly day: string }): void => {
    setWork((now) => now.editor === null ? now : { ...now, editor: { ...now.editor, ...part } });
  };
  const give = (part: Partial<Omit<ClosingForm, "to">>): void => {
    setWork((now) => now.closing === null ? now : { ...now, closing: { ...now.closing, ...part } });
  };
  const closeEditor = (): void => {
    setWork((now) => ({ ...now, editor: null }));
    onDismissFailure("next");
  };
  const settleMove = (outcome: SeenSave): void => {
    setWork((now) => afterMove(now, outcome));
    if (outcome.kind === "saved") onDismissFailure("next");
  };
  const run = (stepToRun: DealStep): void => {
    if (isClosingMove(stepToRun)) {
      const { to } = stepToRun;
      setWork((now) => ({
        ...now, putAway: null, closing: { to, reason: "", winner: { kind: "unsaid" }, otherName: "", figure: "", basis: "fixed" },
      }));
      // What an earlier press said is about a form that has gone.
      onDismissFailure("step");
      return;
    }
    setWork((now) => ({ ...now, putAway: null }));
    if (stepToRun.kind === "draft-proposal") void onDraftProposal(seen).then(settleMove);
    else void onMove(stepToRun.to, seen, null).then(settleMove);
  };
  const openEditor = (): void => { setWork((now) => ({ ...now, editor: editorOn(deal) })); };
  const saveNext = (): void => {
    if (held || editor === null || editor.text.trim() === "") return;
    if (dayIsUnfinished(editor.day)) {
      setRefusedDay(editor.day);
      dayRef.current?.focus();
      return;
    }
    if (!isWrittenIn(editor)) {
      closeEditor();
      return;
    }
    // A step and its date are one thing: a date means something only beside
    // the step it was set for. Whichever the person changed, the save names
    // both and says what was seen of both, so a colleague's date is never
    // left under words the person rewrote, nor a colleague's words over a
    // date they set. The half left alone is sent as it was seen.
    void onSaveNext(writtenIn(editor), editor.base).then((outcome) => {
      if (outcome.kind === "saved") {
        // Words said to be unsaved have been written again, or left.
        setWork((now) => ({ ...now, putAway: null }));
        closeEditor();
      }
      if (outcome.kind !== "changed") return;
      const { standing } = outcome;
      setWork((now) => now.editor === null ? now : { ...now, editor: besideTheirs(now.editor, standing) });
    });
  };

  return (
    <section className="enq-section pl-next" aria-labelledby={headingId}>
      <h3 id={headingId}>Next step</h3>
      {/* An editor holding words typed stays, even on a deal closed elsewhere
          meanwhile, until the person saves or cancels it. */}
      {(editor !== null || !closed) && (
        editor !== null ? (
          <form className="pl-next__form" onSubmit={(event) => { event.preventDefault(); saveNext(); }}>
            <label>
              <span>What is owed next</span>
              <input ref={textRef} value={editor.text} maxLength={500} required disabled={saving === "next"}
                aria-describedby={describedBy(editor.elsewhere.text === null ? null : textHintId)}
                onChange={(event) => { write({ text: event.target.value }); }} />
            </label>
            {editor.elsewhere.text !== null && <p className="enq-next__hint" id={textHintId} data-testid="deal-next-elsewhere">{editor.elsewhere.text}</p>}
            <label>
              <span>Due on</span>
              <input ref={dayRef} type="date" value={editor.day} disabled={saving === "next"} aria-invalid={dayRefused}
                aria-describedby={describedBy(dayRefused ? dayFaultId : null, editor.elsewhere.day === null ? null : dayHintId)}
                onChange={(event) => { write({ day: event.target.value }); }} />
            </label>
            {dayRefused && <p className="enq-confirm__error" id={dayFaultId} role="alert">{YEAR_IN_FULL}</p>}
            {editor.elsewhere.day !== null && <p className="enq-next__hint" id={dayHintId} data-testid="deal-due-elsewhere">{editor.elsewhere.day}</p>}
            <div className="enq-actions">
              <button type="submit" className="enq-cta" disabled={held || editor.text.trim() === ""} aria-busy={saving === "next"}>
                {saving === "next" && <ActivityIndicator size={18} />}
                {saving === "next" ? "Saving…" : "Save the next step"}
              </button>
              <button type="button" className="enq-quiet" disabled={saving === "next"} onClick={closeEditor}>Cancel</button>
            </div>
          </form>
        ) : (
          <div className="pl-next__owed">
            <p className="pl-next__action">{deal.nextAction}</p>
            <p className={`pl-next__due${pressing ? " pl-next__due--pressing" : ""}`}>{due}</p>
            <button type="button" className="enq-quiet" onClick={openEditor}>Change</button>
          </div>
        )
      )}
      {failure?.where === "next" && <p className="enq-confirm__error" role="alert">{failure.message}</p>}

      {closing !== null ? (
        <ConfirmClose title={deal.title} venueId={deal.venueId} form={closing} saving={busy} held={held} onGive={give}
          onConfirm={(reason, lostTo) => {
            setWork((now) => ({ ...now, closingOut: true }));
            void onMove(closing.to, seen, { reason, lostTo, given: givenIn(closing) }).then(settleMove);
          }}
          onCancel={() => {
            setWork((now) => ({ ...now, closing: null }));
            onDismissFailure("step");
          }} />
      ) : (
        <>
          {(steps.primary !== null || steps.secondary.length > 0) && (
            <div className="enq-actions">
              {steps.primary !== null && (
                <button type="button" className="enq-cta" disabled={held} aria-busy={busy} onClick={() => { if (steps.primary !== null) run(steps.primary); }}>
                  {busy && <ActivityIndicator size={18} />}
                  {steps.primary.label}
                </button>
              )}
              {steps.secondary.map((secondary) => (
                <button key={secondary.label} type="button" className="enq-quiet" disabled={held} onClick={() => { run(secondary); }}>
                  {secondary.label}
                </button>
              ))}
            </div>
          )}
          <p className="enq-next__hint">{steps.hint}</p>
        </>
      )}
      {/* Words that left the screen are said in place of what the press before
          them said, which spoke of the form they were in. */}
      {putAway !== null ? <p className="enq-confirm__error" role="alert" data-testid="deal-words-put-away">{putAway}</p>
        : failure?.where === "step" && (failure.ofForm !== true || closing !== null)
          && <p className="enq-confirm__error" role="alert">{failure.message}</p>}
    </section>
  );
}

/** A qualified deal that already has a draft moves on without a second one. */
function withDraft(steps: ReturnType<typeof stageSteps>, stage: string, drafted: boolean): ReturnType<typeof stageSteps> {
  if (stage !== "qualified" || !drafted) return steps;
  return { ...steps, primary: { kind: "stage", to: "proposal_drafting", label: "Move to Proposal drafting" },
    hint: "Its proposal is drafted. Move it on to Proposal drafting." };
}

/** Who won, as it is being said: a venue in the set, another by name, or
 *  nothing said (the default; recording it is optional). */
type Winner = { readonly kind: "unsaid" } | { readonly kind: "set"; readonly id: string; readonly name: string } | { readonly kind: "other" };

type NamesRead =
  | { readonly status: "loading" | "error" }
  | { readonly status: "ready"; readonly names: CompetitorNames };

function ConfirmClose({ title, venueId, form, saving, held, onGive, onConfirm, onCancel }: {
  readonly title: string;
  readonly venueId: string;
  /** What has been given so far. The panel holds it, so it outlasts a deal
   *  found at another stage, and can be said if the form has to go. */
  readonly form: ClosingForm;
  readonly saving: boolean;
  /** A change is saving (this one or another): the confirm waits for it. */
  readonly held: boolean;
  readonly onGive: (part: Partial<Omit<ClosingForm, "to">>) => void;
  readonly onConfirm: (reason: string, lostTo: OpportunityLostTo | null) => void;
  readonly onCancel: () => void;
}): ReactElement {
  const questionId = useId();
  const { to, reason, winner, otherName, figure, basis } = form;
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  const questionRef = useRef<HTMLParagraphElement>(null);
  const lostTo = to === "lost" ? readLostTo(winner, otherName, figure, basis) : { value: null, problem: null };
  const ready = !held && reason.trim() !== "" && lostTo.problem === null;

  // A precise pointer goes straight to the reason; on touch the keyboard would
  // cover the question, so focus lands on it instead.
  useEffect(() => {
    const finePointer = typeof window.matchMedia === "function" && window.matchMedia("(pointer: fine)").matches;
    (finePointer ? reasonRef.current : questionRef.current)?.focus();
  }, []);

  const confirm = (): void => { if (ready) onConfirm(reason.trim(), lostTo.value); };

  return (
    <div className="enq-confirm" role="group" aria-labelledby={questionId} data-tone={to === "won" ? "approved" : "declined"}
      data-testid={`deal-confirm-${to}`}>
      <p className="enq-confirm__question" id={questionId} ref={questionRef} tabIndex={-1}>
        {to === "won" ? `Mark ${title} won?` : `Mark ${title} lost?`}
      </p>
      <p className="enq-confirm__consequence">
        {to === "won"
          ? "It leaves the open pipeline and counts as won. Nothing is sent to the client."
          : "It leaves the open pipeline. Nothing is sent to the client."}
      </p>
      <div className="pl-reasons" role="group" aria-label="Common reasons">
        {CLOSE_REASONS[to].map((common) => (
          <button key={common} type="button" className="pl-reason" aria-pressed={reason === common} disabled={saving}
            onClick={() => { onGive({ reason: common }); reasonRef.current?.focus(); }}>
            {common}
          </button>
        ))}
      </div>
      <label>
        <span>{to === "won" ? "Why it was won" : "Why it was lost"}</span>
        <textarea ref={reasonRef} value={reason} maxLength={2000} rows={2} disabled={saving} required aria-required="true"
          onChange={(event) => { onGive({ reason: event.target.value }); }}
          onKeyDown={(event) => {
            if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
              event.preventDefault();
              confirm();
            }
          }} />
      </label>
      {to === "lost" && (
        <WhoWon venueId={venueId} saving={saving} winner={winner} otherName={otherName} figure={figure} basis={basis}
          problem={lostTo.about === "figure" ? null : lostTo.problem} onWinner={(chosen) => { onGive({ winner: chosen }); }} onOtherName={(name) => { onGive({ otherName: name }); }}
          onFigure={(given) => { onGive({ figure: given }); }} onBasis={(chosen) => { onGive({ basis: chosen }); }} />
      )}
      <div className="enq-actions">
        <button type="button" className="enq-cta" onClick={confirm} disabled={!ready} aria-busy={saving}>
          {saving && <ActivityIndicator size={18} />}
          {saving ? "Saving…" : to === "won" ? "Mark won" : "Mark lost"}
        </button>
        <button type="button" className="enq-quiet" onClick={onCancel} disabled={saving}>Keep it open</button>
      </div>
    </div>
  );
}

function valueRefusal(typed: string): string {
  return poundsRefusal(typed, "Enter pounds, like 18,400 or 18,400.50.");
}

/** For a deal kept in another currency, which its label names. */
function otherValueRefusal(typed: string): string {
  return poundsRefusal(typed, "Enter an amount, like 18,400 or 18,400.50.", "1,000,000");
}

function clientFigureRefusal(typed: string): string {
  return poundsRefusal(typed, "Give the client's figure in pounds, such as 9,500, or leave it blank.");
}

/** Who won as the API takes it, or what is missing and where. Saying who won
 *  is optional; a figure only counts with a venue named. */
function readLostTo(winner: Winner, otherName: string, figure: string, basis: PriceBasis): { readonly value: OpportunityLostTo | null; readonly problem: string | null; readonly about?: "figure" } {
  if (winner.kind === "unsaid") return { value: null, problem: null };
  if (winner.kind === "other" && otherName.trim() === "") return { value: null, problem: "Give the other venue's name, or choose Not said." };
  const typed = figure.trim();
  const minor = typed === "" ? null : poundsTyped(typed);
  if (typed !== "" && minor === null) return { value: null, problem: clientFigureRefusal(typed), about: "figure" };
  return {
    value: {
      competitorId: winner.kind === "set" ? winner.id : null,
      otherName: winner.kind === "other" ? otherName.trim() : null,
      clientFigureMinor: minor,
      clientFigureBasis: minor === null ? null : basis,
    },
    problem: null,
  };
}

/** "Who did they choose?": the venue's own competitor set, another venue by
 *  name, or not said; and a figure the client gave, kept as theirs. */
function WhoWon({ venueId, saving, winner, otherName, figure, basis, problem, onWinner, onOtherName, onFigure, onBasis }: {
  readonly venueId: string;
  readonly saving: boolean;
  readonly winner: Winner;
  readonly otherName: string;
  readonly figure: string;
  readonly basis: PriceBasis;
  readonly problem: string | null;
  readonly onWinner: (winner: Winner) => void;
  readonly onOtherName: (name: string) => void;
  readonly onFigure: (figure: string) => void;
  readonly onBasis: (basis: PriceBasis) => void;
}): ReactElement {
  const [read, setRead] = useState<NamesRead>({ status: "loading" });
  useEffect(() => {
    const controller = new AbortController();
    getCompetitorNames(venueId, controller.signal)
      .then((names) => { setRead({ status: "ready", names }); })
      .catch(() => { if (!controller.signal.aborted) setRead({ status: "error" }); });
    return () => { controller.abort(); };
  }, [venueId]);
  const theirs = useFigureFault(figure, poundsTyped, clientFigureRefusal);
  const names = read.status === "ready" ? read.names : [];
  const pressed = (candidate: Winner): boolean => candidate.kind === winner.kind && (candidate.kind !== "set" || (winner.kind === "set" && winner.id === candidate.id));

  return (
    <fieldset className="pl-lost-to">
      <legend>Who did they choose? (optional)</legend>
      {read.status === "loading" && <ActivityStatus>Reading the competitor set…</ActivityStatus>}
      {read.status === "error" && <p className="enq-next__hint">The competitor set could not be read. Name the venue instead.</p>}
      <div className="pl-reasons" role="group" aria-label="The venue they chose">
        {names.map((entry) => (
          <button key={entry.id} type="button" className="pl-reason" aria-pressed={pressed({ kind: "set", id: entry.id, name: entry.name })} disabled={saving}
            onClick={() => { onWinner({ kind: "set", id: entry.id, name: entry.name }); }}>
            {entry.name}
          </button>
        ))}
        <button type="button" className="pl-reason" aria-pressed={pressed({ kind: "other" })} disabled={saving} onClick={() => { onWinner({ kind: "other" }); }}>
          Another venue
        </button>
        <button type="button" className="pl-reason" aria-pressed={pressed({ kind: "unsaid" })} disabled={saving} onClick={() => { onWinner({ kind: "unsaid" }); }}>
          Not said
        </button>
      </div>
      {winner.kind === "other" && (
        <label>
          <span>The venue's name</span>
          <input value={otherName} maxLength={160} disabled={saving} onChange={(event) => { onOtherName(event.target.value); }} />
        </label>
      )}
      {winner.kind !== "unsaid" && (
        <div className="pl-client-figure">
          <label>
            <span>Their figure in pounds, if the client gave one (optional)</span>
            <input inputMode="decimal" value={figure} disabled={saving} placeholder="£"
              aria-invalid={theirs.fault !== null} aria-describedby={theirs.fault === null ? undefined : theirs.faultId}
              onBlur={theirs.leave} onChange={(event) => { onFigure(event.target.value); }} />
          </label>
          {theirs.fault !== null && <p className="enq-confirm__error" id={theirs.faultId} role="alert">{theirs.fault}</p>}
          <div className="pl-reasons" role="radiogroup" aria-label="The figure is">
            <label className="pl-basis"><input type="radio" name="pl-client-basis" checked={basis === "fixed"} disabled={saving} onChange={() => { onBasis("fixed"); }} />In total</label>
            <label className="pl-basis"><input type="radio" name="pl-client-basis" checked={basis === "per_head"} disabled={saving} onChange={() => { onBasis("per_head"); }} />A head</label>
          </div>
          <p className="enq-next__hint">Kept on this deal as the client's figure, unverified. It is never added to that venue's prices.</p>
        </div>
      )}
      {problem !== null && <p className="enq-confirm__error" role="alert">{problem}</p>}
    </fieldset>
  );
}

// ---------------------------------------------------------------------------
// Follow-ups, who it is with, proposals and the timeline
// ---------------------------------------------------------------------------

function FollowUps({ detail, nowMs, saving, failure, onAddTask, onCompleteTask }: DealPanelProps): ReactElement {
  const headingId = useId();
  const [title, setTitle] = useState("");
  const [day, setDay] = useState("");
  const dayFaultId = useId();
  const dayRef = useRef<HTMLInputElement>(null);
  const [refusedDay, setRefusedDay] = useState<string | null>(null);
  const dayRefused = day === refusedDay;
  const open = detail.tasks.filter((task) => task.status === "open");
  const done = detail.tasks.filter((task) => task.status === "done").length;

  const add = (): void => {
    if (saving !== null || title.trim() === "") return;
    if (dayIsUnfinished(day)) {
      setRefusedDay(day);
      dayRef.current?.focus();
      return;
    }
    void onAddTask(title.trim(), day === "" ? null : dayToDueAt(day)).then((saved) => {
      if (saved) { setTitle(""); setDay(""); }
    });
  };

  return (
    <section className="enq-section" aria-labelledby={headingId}>
      <h3 id={headingId}>Follow-ups</h3>
      {open.length === 0 ? (
        <p className="enq-next__hint">{done === 0 ? "None yet." : "All done."}</p>
      ) : (
        <ul className="pl-tasks">
          {open.map((task) => {
            const due = dueWords({ stage: "new", nextActionDueAt: task.dueAt, closedAt: null, updatedAt: task.updatedAt }, nowMs);
            const pressing = dueIsPressing({ stage: "new", nextActionDueAt: task.dueAt }, nowMs);
            const completing = typeof saving === "object" && saving !== null && saving.task === task.id;
            return (
              <li key={task.id}>
                <span className="pl-task__title">{task.title}</span>
                <span className={`pl-task__due${pressing ? " pl-next__due--pressing" : ""}`}>{due}</span>
                <button type="button" className="enq-quiet" disabled={saving !== null} aria-busy={completing}
                  aria-label={`Mark “${task.title}” done`} onClick={() => { onCompleteTask(task); }}>
                  {completing && <ActivityIndicator size={18} />}
                  {completing ? "Saving…" : "Done"}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <form className="pl-task-form" onSubmit={(event) => { event.preventDefault(); add(); }}>
        <label>
          <span>A follow-up</span>
          <input value={title} maxLength={200} placeholder="Call about the menu" disabled={saving === "task"}
            onChange={(event) => { setTitle(event.target.value); }} />
        </label>
        <label>
          <span>Due on</span>
          <input ref={dayRef} type="date" value={day} disabled={saving === "task"} aria-invalid={dayRefused} aria-describedby={dayRefused ? dayFaultId : undefined}
            onChange={(event) => { setDay(event.target.value); }} />
        </label>
        <button type="submit" className="enq-quiet" disabled={saving !== null || title.trim() === ""} aria-busy={saving === "task"}>
          {saving === "task" && <ActivityIndicator size={18} />}
          {saving === "task" ? "Adding…" : "Add"}
        </button>
      </form>
      {dayRefused && <p className="enq-confirm__error" id={dayFaultId} role="alert">{YEAR_IN_FULL}</p>}
      {failure?.where === "task" && <p className="enq-confirm__error" role="alert">{failure.message}</p>}
    </section>
  );
}

function WithWhom({ contact, onOpenClient }: {
  readonly contact: DealContact;
  readonly onOpenClient: ((contactId: string) => void) | undefined;
}): ReactElement {
  const headingId = useId();
  return (
    <section className="enq-section" aria-labelledby={headingId}>
      <h3 id={headingId}>With</h3>
      <p className="pl-contact__name">{contact.name}</p>
      {contact.accountName !== null && <p className="pl-contact__account">{contact.accountName}</p>}
      <div className="enq-contact">
        {contact.email !== null && <a href={`mailto:${contact.email}`}>{contact.email}</a>}
        {contact.phone !== null && contact.phone.trim() !== "" && <a href={telHref(contact.phone)}>{contact.phone}</a>}
      </div>
      {onOpenClient !== undefined && (
        <div className="enq-actions">
          <button type="button" className="enq-quiet" onClick={() => { onOpenClient(contact.id); }}>Open in Clients</button>
        </div>
      )}
    </section>
  );
}

/** " · version 3", and the version the client was last sent where that is
 *  another: a newer one may have been saved since. */
function proposalVersionWords({ currentVersion, sentVersion }: Pick<StaffProposal, "currentVersion" | "sentVersion">): string {
  if (currentVersion <= 0) return "";
  const last = sentVersion ?? null;
  const sent = last === null || last === currentVersion ? "" : `, the client was sent version ${last.toLocaleString("en-GB")}`;
  return ` · version ${currentVersion.toLocaleString("en-GB")}${sent}`;
}

function Proposals({ proposals, onOpenProposal }: {
  readonly proposals: readonly StaffProposal[];
  readonly onOpenProposal: (proposalId: string) => void;
}): ReactElement | null {
  const headingId = useId();
  if (proposals.length === 0) return null;
  return (
    <section className="enq-section" aria-labelledby={headingId}>
      <h3 id={headingId}>Proposals</h3>
      <ul className="cl-list">
        {proposals.map((proposal) => (
          <li key={proposal.id}>
            <button type="button" className="cl-item" onClick={() => { onOpenProposal(proposal.id); }}>
              <span className="cl-item__title">{proposal.title}</span>
              <span className="cl-item__detail">
                {proposalStatusWords(proposal.status)}{proposalVersionWords(proposal)}
              </span>
              <ArrowUpRight size={16} aria-hidden="true" className="cl-item__go" />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Timeline({ detail, saving, failure, onAddNote }: DealPanelProps): ReactElement {
  const headingId = useId();
  const [note, setNote] = useState("");
  const moments = dealTimeline(detail.opportunity, detail.history, detail.activities);
  const add = (): void => {
    if (saving !== null || note.trim() === "") return;
    void onAddNote(note.trim()).then((saved) => { if (saved) setNote(""); });
  };
  return (
    <section className="enq-section" aria-labelledby={headingId}>
      <h3 id={headingId}>Timeline</h3>
      <form className="pl-note-form" onSubmit={(event) => { event.preventDefault(); add(); }}>
        <label>
          <span>Add a note</span>
          <textarea value={note} rows={2} maxLength={4000} disabled={saving === "note"}
            onChange={(event) => { setNote(event.target.value); }}
            onKeyDown={(event) => {
              if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                event.preventDefault();
                add();
              }
            }} />
        </label>
        <div className="enq-actions">
          <button type="submit" className="enq-quiet" disabled={saving !== null || note.trim() === ""} aria-busy={saving === "note"}>
            {saving === "note" && <ActivityIndicator size={18} />}
            {saving === "note" ? "Adding…" : "Add the note"}
          </button>
        </div>
      </form>
      {failure?.where === "note" && <p className="enq-confirm__error" role="alert">{failure.message}</p>}
      <ol className="enq-timeline">
        {moments.map((moment) => (
          <li key={moment.key}>
            <span className="enq-dot" aria-hidden="true" />
            <strong>{moment.sentence}</strong>
            {moment.quote !== null && <q className="pl-quote">{moment.quote}</q>}
            {moment.detail !== undefined && <span className="pl-lost-detail">{moment.detail}</span>}
            <time dateTime={moment.at}>{venueMoment(moment.at) ?? moment.at}</time>
          </li>
        ))}
      </ol>
    </section>
  );
}
