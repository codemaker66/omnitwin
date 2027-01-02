import {
  useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore,
  type FormEvent, type KeyboardEvent, type MouseEvent, type ReactElement, type ReactNode, type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { LAYOUT_STYLES, MAX_CLIENT_MESSAGE_LENGTH, MAX_PROPOSAL_TITLE_LENGTH, guestsPricedFor, occasionLabel, type AcceptedDue, type DepositDue, type LayoutStyle, type ProposalFacts, type ProposalNextVersion, type RecordAcceptance, type Schedule, type ScheduleStanding, type VenuePaymentPlan } from "@omnitwin/types";
import { ArrowLeft, ArrowUpRight, ChevronDown, ChevronUp, Sparkles, X } from "lucide-react";
import type { DeskProposal, ProposalCommentRow, ProposalHistoryEntry, StaffProposalVersion } from "../../../api/proposals.js";
import type { Space } from "../../../api/spaces.js";
import { ACCEPTED_BY_MAX, ACCEPTED_WAY_CHOICES, acceptPressWords, acceptanceBody, acceptanceFor, goesWithItWords, type AcceptanceFault, type AcceptanceMemory, type AcceptanceWords } from "./acceptance-format.js";
import type { TypedMemory, WrittenDraft } from "./proposal-memory.js";
import { useAnswerInSight } from "../../../lib/answer-in-sight.js";
import { formatMinorAsCurrency } from "../../../lib/money-input.js";
import { buildProposalCapacityGuidance, CAPACITY_STYLE_LABELS, roomFloorAreaM2 } from "../../../lib/proposal-capacity-note.js";
import { GENERIC_ESTIMATE_LABEL, publishedCapacityFor, publishedCapacityNote, publishedFormatForStyle } from "../../../lib/planner-truth.js";
import { setsContractTerms } from "../../../lib/role-capabilities.js";
import { focusInSight } from "../../../lib/stay-in-sight.js";
import { useTradesHallVenueStatus } from "../../../hooks/use-trades-hall-venue.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { ActivityIndicator, ActivityStatus } from "../../shared/Activity.js";
import { ConfirmModal } from "../../shared/ConfirmModal.js";
import { commentAuthor, guestsWords } from "../../proposal/proposal-document-format.js";
import { lineAmount, lineVatMark, vatSentence } from "../../proposal/quote-vat.js";
import { SchedulePayments } from "../../proposal/SchedulePayments.js";
import { OF_CLIENT } from "../../proposal/schedule-words.js";
import { useVenueToday } from "../../../hooks/use-venue-today.js";
import { useSecondTap } from "../../hallkeeper/second-tap.js";
import { vatDay } from "../billing-details/billing-details-form.js";
import { vatMark } from "../pricing/rate-vat.js";
import { eventDateParts, eventLead, eventWeekday, venueCalendarDate, venueMoment } from "../enquiries/enquiry-desk-format.js";
import {
  CAPACITY_NOTE_LIMIT, CLIENT_ANSWERS, EMPTY_LINE, acceptanceOnRecord, aiWordsWatch, answerConsequence, checkIsFor, closeLinksQuestion, lineHasWords, noteWithGuidance, composerLayoutLine, composerStartWords, draftChanges, draftDiffers, firstVersionWords, draftFromVersion, droppedChanges, dueSentences,
  dueStillStanding, filedUnder, guaranteedSinceWords, historyMoments, issueOneTo, latestTotalWords, latestVersionWords, layoutChoice, layoutFact, linkCanBeMade, linkOpenedSentence, linkVersionWords, linksClosed, linksClosedWords, NO_LINK_OPENS, nameChange, notCarriedWords, paymentsAsOf, putAsideWords, recordsShown, replyReadWords, sameLines, savedLayoutWords,
  sendConsequence, type ClientAnswer, type ComposerDraft, type KeptVersion, type LayoutChoice, type OtherAnswer, type QuoteLineDraft, type SectionDue, type TakenCheck,
} from "./proposals-desk-format.js";
import { ProposalChip } from "./ProposalsStages.js";
import { PriceList, usePriceList, type PriceListRead } from "./PriceList.js";
import { pricedByTheHour } from "./quote-lines.js";
import { LineVat, QuoteTotal, WholeQuote } from "./ComposerVat.js";
import {
  SAVE_THAT, SAVE_WAITS, VAT_TURNED, agreedQuote, composedQuote, lineStands, oldPricesWords, registeredVat, totalLine, turnedSince, vatKey, vatNews, vatRefusalWords, wholeQuoteTick, wholeQuoteWords,
  type ComposerVat, type QuoteReading, type VatRefusal,
} from "./composer-vat.js";
import { ComposerPayments, useUsualPlan } from "./ComposerPayments.js";
import { mark, usePaymentsFocus } from "./PaymentRows.js";
import {
  AMOUNTS_WAIT_FOR_PRICES, AMOUNTS_WAIT_FOR_TOTAL, PAYMENTS_ARE_HERE, SAVE_WAITS_FOR_PAYMENTS, judgedOnLeaving, paymentRowWords, paymentsKey, paymentsOf, problemsToSay, readPayments, refusalProblem,
  usualRows, usualSaid, usualSince, usualUnread,
  type Judged, type PaymentsReading, type PaymentsRefusal,
} from "./payments-draft.js";
import { QuotePrice } from "./QuotePrice.js";
import { listGoesByWords, otherNumbersWords, type PriceListEvent, type PriceListOffer } from "./price-list-format.js";
import { getProposalEvent } from "../../../api/proposal-templates.js";
import { AIMessageDraft } from "./AIMessageDraft.js";
import { ClientPageLine } from "./ClientPageLine.js";
import { DepositPanel, type InvoicesRead } from "./DepositPanel.js";
import { notOnRecordWords } from "./standing-format.js";
import { BillTo } from "./BillTo.js";
import { Invoices } from "./Invoices.js";
import { ContractPanel } from "./ContractPanel.js";
import { notReadWords, type ReadFailure } from "./use-after-limit.js";
import { TemplatePicker, focusIsFree } from "./TemplatePicker.js";
import { TemplateSave } from "./TemplateSave.js";
import { applyTemplate, hasWords, occasionKeyOf, type AppliedTemplate, type ApplyMode, type TemplateEvent } from "./template-format.js";
import type { PricingRule } from "../../../api/pricing.js";
import type { ProposalEvent, ProposalTemplate } from "@omnitwin/types";

// ---------------------------------------------------------------------------
// One proposal in the forest panel beside the ledger: who it is for and what
// it comes to, the one next step its status allows (sending asks first, in
// place), the next version starting from the last one and saying what it
// changes, the conversation with the client and what happened to it.
// ---------------------------------------------------------------------------

/** A read of part of the proposal, kept apart so each can fail and be asked
 *  again on its own. */
export interface PartRead<T> {
  readonly status: "loading" | "ready" | "error";
  /** What was last read for this proposal, kept while it is read again. */
  readonly value: T | null;
  /** How it failed, where it did; without it, in no way worth telling apart. */
  readonly failure?: ReadFailure;
}

export interface PanelNavigation {
  readonly layout: "wide" | "single";
  readonly canPrevious: boolean;
  readonly canNext: boolean;
  readonly onClose: () => void;
  readonly onStep: (direction: 1 | -1) => void;
}

/** What the panel is doing, so only that control waits. */
export type ProposalWork = "link" | "close-links" | "withdraw" | "archive" | "archive-unsigned" | "answer" | "title" | "version" | "reply" | "layout" | null;

/** The client's answer as the booker gave it, for the version it was about.
 *  How they were told is kept as it is typed (proposal-memory.ts). */
export interface GivenAnswer {
  readonly answer: ClientAnswer;
  readonly version: number;
}

/** Work on its way, and the answer given for it: a proposal left and opened
 *  again meanwhile shows its form as it stands. */
export interface ProposalPending {
  readonly work: NonNullable<ProposalWork>;
  readonly given?: GivenAnswer;
}

export interface ProposalFailure {
  readonly where: "step" | "version" | "reply" | "layout" | "title" | "links";
  readonly message: string;
  /** A step refused because a deposit or a signature is still due: what is due. */
  readonly due?: AcceptedDue;
  /** The contract version that refusal named as unsigned: named back, it
   *  archives without the signature when nothing else is due. */
  readonly unsignedVersion?: string;
  /** That version's number. */
  readonly unsignedNumber?: number;
  /** That version's number when it was prepared since the second step was
   *  offered: said before the step is offered again. */
  readonly preparedSince?: number;
  /** For the client's answer: what was given, so it is still there if the
   *  proposal was left before it was recorded and opened again. */
  readonly given?: GivenAnswer;
  /** For a version: the composer whose save failed. */
  readonly composer?: number;
  /** The proposal had moved on, so it is being read again. */
  readonly moved?: boolean;
  /** For a version: refused for its VAT, with how the venue stands and the figures. */
  readonly vat?: VatRefusal;
  /** For a version: refused for its payments, with which and why. */
  readonly payments?: PaymentsRefusal;
  /** For the links: how many had been made when this was said of one made
   *  since, so the next press is about that one too. */
  readonly madeLinks?: number;
}

/** Something said aloud, counted: the same words said again are a new
 *  saying, and are heard again. */
export interface Said {
  readonly text: string;
  readonly n: number;
}

/** The words in this proposal's composer, remembered for the visit
 *  (proposal-memory.ts), so leaving the proposal loses nothing. */
export interface DraftMemory {
  readonly recall: () => WrittenDraft | null;
  readonly remember: (written: WrittenDraft | null) => void;
}

/** Where the open proposal's reply to the client is kept while it is being
 *  written (proposal-memory.ts), so opening another proposal loses none of it. */
export interface ReplyMemory {
  readonly subscribe: (listener: () => void) => () => void;
  readonly recall: () => string;
  readonly remember: (words: string) => void;
  /** The reply posted: forgets its words, unless others were written since. */
  readonly posted: (words: string) => void;
  /** Whether a reply on this proposal is on its way, from this desk or one
   *  that was left while it travelled. */
  readonly sending: () => boolean;
  readonly markSending: (sending: boolean) => void;
}

export interface ProposalPanelProps {
  readonly proposal: DeskProposal;
  /** The proposal itself is being read again, quietly. */
  readonly refreshing: boolean;
  /** Stepped to, and not stopped at yet: nothing that stands with it is asked for. */
  readonly waits: boolean;
  readonly nowMs: number;
  readonly navigation: PanelNavigation;
  readonly headingRef: RefObject<HTMLHeadingElement>;
  readonly announcement: Said | null;
  readonly stampKey: number | null;
  readonly latest: PartRead<StaffProposalVersion>;
  /** What a version saved now would take that the latest does not show its
   *  client; read while the composer is open. */
  readonly next: PartRead<ProposalNextVersion>;
  /** The last check made for the proposal as it now reads, whether or not it
   *  is said: a save is held to it, so it takes nothing unseen. */
  readonly lastCheck: ProposalNextVersion | null;
  /** A check that could not be made is being made again. */
  readonly checkRetrying: boolean;
  readonly onRetryCheck: () => void;
  readonly memory: DraftMemory | null;
  readonly replyMemory: ReplyMemory | null;
  /** How the client gave their answer, and a new name, as they are typed. */
  readonly noteMemory: TypedMemory;
  readonly nameMemory: TypedMemory;
  /** Who accepted it, how and when, while that is being written down. */
  readonly acceptanceMemory: AcceptanceMemory;
  /** Said when words are kept to copy, apart from what a step says. */
  readonly keptNote: Said | null;
  readonly history: PartRead<readonly ProposalHistoryEntry[]>;
  readonly comments: PartRead<readonly ProposalCommentRow[]>;
  readonly spaces: PartRead<readonly Space[]>;
  /** How the venue's prices stand with VAT, read while a version can be written. */
  readonly venueVat: PartRead<ComposerVat>;
  readonly onRetryVat: () => void;
  /** When its clients usually pay, which a first version starts with, as last read for this proposal. */
  readonly usualPayments: PartRead<VenuePaymentPlan>;
  readonly onRetryUsual: () => void;
  /** The client's link, once made in this visit; links are kept hashed, so
   *  one made earlier can never be shown again. */
  readonly shareUrl: string | null;
  /** Versions that did not save, each kept to copy once the composer that
   *  wrote it is gone. */
  readonly keptDrafts: readonly KeptVersion[];
  readonly working: ProposalWork;
  /** What was typed for the work on its way, or null. */
  readonly pending: ProposalPending | null;
  readonly failure: ProposalFailure | null;
  /** Each resolves true once done, so the panel can put its question away. */
  readonly onMakeLink: () => Promise<boolean>;
  /** Closes every link to it that was sent. `seen` is how many had been made
   *  when that was asked, where the API counts them. */
  readonly onCloseLinks: (seen: number | undefined) => Promise<boolean>;
  readonly onTransition: (to: "withdrawn" | "archived") => Promise<boolean>;
  /** Archives without the signature, naming the version a refusal said is unsigned. */
  readonly onArchiveUnsigned: (contractVersionId: string) => Promise<boolean>;
  /** Records the answer a client gave outside their link, with a note of how. */
  readonly onAnswer: (answer: OtherAnswer, note: string) => Promise<boolean>;
  /** Writes down that the client accepted it: who, how and on which day. The note as typed comes with it, to be let go of once it is kept. */
  readonly onAcceptance: (acceptance: RecordAcceptance, note: string) => Promise<boolean>;
  /** Renames the proposal while it is in hand. */
  readonly onRename: (title: string) => Promise<boolean>;
  /** `composer` names the composer saving, which still holds the words
   *  should the version not save. `basedOn` is the version the words started
   *  from (0 for the first), so a version saved meanwhile by someone else is
   *  never replaced unseen. `basis` is the check the composer showed, so the
   *  version takes nothing it did not say. `quote` is the quote with the
   *  total the composer showed: that one is saved, or none. */
  readonly onSaveVersion: (draft: ComposerDraft, composer: number, basedOn: number, basis: string | undefined, quote: QuoteReading, schedule: Schedule | null) => Promise<boolean>;
  /** A composer the proposal moved on from, with its words if they differed
   *  from where it started: kept to copy, saying why. Says whether any were
   *  kept (a composer's own save keeps or saves its words instead). */
  readonly onComposerGone: (composer: number, draft: ComposerDraft | null, why: string) => boolean;
  /** Puts a composer's words aside to copy as it starts again, saying why
   *  when it is not the booker's own Start again (a template replaced them). */
  readonly onStartAgain: (composer: number, draft: ComposerDraft, fromVersion: number | null, reason?: string) => void;
  /** Puts one kept version away once it has been copied. */
  readonly onDiscardKept: (composer: number) => void;
  readonly onReply: (body: string) => Promise<boolean>;
  /** Leaves the client's own layout out of the versions saved from now, or
   *  takes it back (A10). */
  readonly onLayout: (change: LayoutChoice["change"]) => Promise<boolean>;
  readonly onRetryLatest: () => void;
  readonly onRetryHistory: () => void;
  readonly onRetryComments: () => void;
  readonly onOpenDeal: ((opportunityId: string) => void) | null;
  /** Counts each time the contract and the deposit are to be read again: a
   *  step refused for what is due on them, or a move made. */
  readonly recordsRead: number;
  /** Opened to write a payment down: the form opens once the payments are read. */
  readonly recordPayment: boolean;
  /** That form has opened, or cannot. */
  readonly onRecordPaymentOpened: () => void;
  /** A payment was written down or taken back, or may have been. */
  readonly onPaymentsChanged: () => void;
  /** Opened to write a signature down: the form opens once the contract is read. */
  readonly recordSignature: boolean;
  /** That form has opened, or cannot. */
  readonly onRecordSignatureOpened: () => void;
  /** A contract was prepared, or a signature written down or taken back, or may have been. */
  readonly onAgreementChanged: () => void;
}

/** The statuses whose content can change, so a next version can be written. */
export const COMPOSABLE: readonly string[] = ["draft", "changes_requested"];
/** The client holds a version of it, or has agreed to one. */
const WITH_CLIENT: readonly string[] = ["sent", "accepted"];
const WITHDRAWABLE = ["draft", "sent", "changes_requested"];
/** The most a note beside a move holds (api routes/proposals.ts). */
const ANSWER_NOTE_LIMIT = 1000;
const ARCHIVABLE = ["accepted", "declined", "expired", "withdrawn"];

function isEditable(target: EventTarget): boolean {
  return target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement
    || target instanceof HTMLSelectElement || (target instanceof HTMLElement && target.isContentEditable);
}

/** Whether a key was pressed in this very part of the page. React hands a key
 *  pressed in a question that stands over the page to what asked it as well. */
export function pressedWithin(event: KeyboardEvent<HTMLElement>): boolean {
  return event.target instanceof Node && event.currentTarget.contains(event.target);
}

/** The composer form on screen: which composer, starting from which version. */
interface FormOnScreen {
  readonly composer: number;
  readonly start: number;
}

/** A composer form says it is there, and gives its words while they differ
 *  from where it started. */
type ReportForm = (form: FormOnScreen, written: WrittenDraft | null) => void;

/** The version the composer form starts from; "closed" once the proposal is
 *  out of the booker's hands; "reading" while the version to start from is
 *  read. A new form starts whenever this changes. */
type ComposerStart = number | "closed" | "reading";

function composerStart(proposal: DeskProposal, latest: PartRead<StaffProposalVersion>): ComposerStart {
  if (!COMPOSABLE.includes(proposal.status)) return "closed";
  if (proposal.currentVersion > 0 && latest.value === null) return "reading";
  return latest.value?.version ?? 0;
}

export function ProposalPanel(props: ProposalPanelProps): ReactElement {
  const { proposal, navigation, headingRef, memory, onComposerGone } = props;
  const headingId = useId();
  const occasion = occasionLabel(proposal.eventType);
  const context = proposal.dealTitle ?? occasion;
  const sectionRef = useRef<HTMLElement>(null);
  const records = recordsShown(proposal);
  // What the contract and the deposit sections last read is due on them, so a
  // refusal's reason goes once its section reads otherwise.
  const [depositRead, setDepositRead] = useState<SectionDue<DepositDue> | null>(null);
  const [contractRead, setContractRead] = useState<SectionDue<"unsigned"> | null>(null);
  // The agreed payments beside what is held, as the money's own section last had them.
  const [standing, setStanding] = useState<ScheduleStanding | null>(null);
  const [invoices, setInvoices] = useState<InvoicesRead | null>(null);
  const [billToSaves, setBillToSaves] = useState<number | null>(null);
  // An open invoice, read again in sight, was another one: what it is made of is read again too.
  const [anotherInvoice, setAnotherInvoice] = useState(0);
  const accepted = props.latest.value;
  const agrees = accepted !== null && accepted.version === proposal.sentVersion && accepted.payload.schedule !== undefined;
  const onDepositDue = useCallback((due: DepositDue | null, read: number, money: boolean | null): void => {
    setDepositRead((current) => current?.due === due && current.read === read && current.money === money ? current : { due, read, money });
  }, []);
  const onContractDue = useCallback((due: "unsigned" | null, read: number, latest: number | null): void => {
    setContractRead((current) => current?.due === due && current.read === read && current.latest === latest ? current : { due, read, latest });
  }, []);

  // Words written in a composer the proposal then moves on from (a version
  // saved elsewhere, or the proposal sent or closed meanwhile) are kept to
  // copy, with why, unless its own save took them. So are words remembered
  // from an earlier visit that no longer start where the composer does; those
  // that still do carry on in it. Watched from here, where the proposal stays
  // open while its composer changes.
  const composable = COMPOSABLE.includes(proposal.status);
  const start = composerStart(proposal, props.latest);
  const formRef = useRef<FormOnScreen | null>(null);
  const focusKeptRef = useRef(false);
  // A template being priced, saved, removed or brought back holds what would
  // close the composer (Send, Withdraw), so what comes of it is put in or said.
  const [templateWork, setTemplateWork] = useState(false);
  // A composer form says, as it goes, what had focus in it, if anything.
  // Focus went with it only once that has left the page: React's development
  // rehearsal of a form going leaves everything where it was.
  const focusLostRef = useRef<Element | null>(null);
  const onFormGoing = useCallback((focused: Element | null): void => { focusLostRef.current = focused; }, []);
  // Whether the composer holds words no version has yet, so a send says they
  // will not go with it.
  const [unsaved, setUnsaved] = useState(false);
  const report = useCallback<ReportForm>((form, written) => {
    formRef.current = form;
    memory?.remember(written);
    setUnsaved(written !== null);
  }, [memory]);
  // The words of the latest version, open or closed: words it reads the same
  // as (numbers as a version reads them, so "120.5" is £120.50) are not lost,
  // so no copy of them is kept. A late save's answer can land between a
  // composer appearing and it remembering its words, so memory may still hold
  // words a version now holds.
  const latestPayload = props.latest.value?.payload ?? null;
  const stands = props.venueVat.value;
  const today = vatDay(props.nowMs);
  useLayoutEffect(() => {
    // Until the version to start from is read, nothing has yet moved on.
    if (start === "reading") return;
    const why = putAsideWords(proposal.status, composable, typeof start === "number" ? start : proposal.currentVersion);
    const lost = (draft: ComposerDraft | null): ComposerDraft | null =>
      draft !== null && latestPayload !== null
        && draftChanges(latestPayload, draft, stands === null ? null : composedQuote(draft, stands, occasionKeyOf(proposal.eventType), today)).length === 0 ? null : draft;
    let kept = false;
    const form = formRef.current;
    if (form !== null && form.start !== start) {
      formRef.current = null;
      const written = memory?.recall() ?? null;
      const own = written !== null && written.composer === form.composer ? written : null;
      if (own !== null) memory?.remember(null);
      kept = onComposerGone(form.composer, lost(own?.draft ?? null), why);
    }
    const left = memory?.recall() ?? null;
    if (left !== null && left.start !== start) {
      memory?.remember(null);
      kept = onComposerGone(left.composer, lost(left.draft), why) || kept;
    }
    if (kept) focusKeptRef.current = true;
  }, [start, latestPayload, composable, proposal.status, proposal.currentVersion, proposal.eventType, stands, today, memory, onComposerGone]);
  // Focus that was in the composer is lost with it: it goes to the words
  // kept, or else to what the next composer starts from, or, with no
  // composer, to the proposal's name. Never from wherever it has gone since.
  useEffect(() => {
    const lost = (): boolean => document.activeElement === null || document.activeElement === document.body;
    if (focusKeptRef.current) {
      const kept = sectionRef.current?.querySelector<HTMLElement>("[data-kept-heading]") ?? null;
      if (kept === null) return;
      focusKeptRef.current = false;
      focusLostRef.current = null;
      if (lost()) kept.focus();
      return;
    }
    const focused = focusLostRef.current;
    if (focused === null || start === "reading") return;
    focusLostRef.current = null;
    if (focused.isConnected || !lost()) return;
    (sectionRef.current?.querySelector<HTMLElement>("[data-testid='composer-start']") ?? headingRef.current)?.focus();
  });

  const step = (event: KeyboardEvent<HTMLElement>): void => {
    if (event.altKey || event.ctrlKey || event.metaKey || isEditable(event.target) || !pressedWithin(event)) return;
    if (event.key !== "j" && event.key !== "k") return;
    event.preventDefault();
    navigation.onStep(event.key === "j" ? 1 : -1);
  };

  return (
    <section ref={sectionRef} className="enq-panel pr-panel" data-register="forest" aria-labelledby={headingId} onKeyDown={step}>
      <div className="enq-panel__body">
        <div className="enq-panel__bar">
          {navigation.layout === "single" ? (
            <button type="button" className="enq-back" onClick={navigation.onClose}>
              <ArrowLeft size={16} aria-hidden="true" /> Back to proposals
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
            <button type="button" className="enq-close" onClick={navigation.onClose} aria-label="Close proposal" aria-keyshortcuts="Escape">
              <X size={18} aria-hidden="true" />
            </button>
          )}
        </div>

        <p className="enq-eyebrow">Proposal{context === null ? "" : ` · ${context}`}</p>
        <h2 className="enq-panel__name" id={headingId} ref={headingRef} tabIndex={-1}>{proposal.title}</h2>
        <div className="enq-panel__status">
          <ProposalChip key={props.stampKey ?? "still"} status={proposal.status} stamped={props.stampKey !== null} />
          <span className="pr-version">
            {proposal.currentVersion === 0 ? "Nothing written yet" : `Version ${String(proposal.currentVersion)}`}
            {props.latest.value !== null && proposal.currentVersion > 0
              ? `, saved ${venueMoment(props.latest.value.createdAt) ?? ""}` : ""}
            {linkVersionWords(proposal)}
          </span>
        </div>
        {/* Each saying is a fresh node, so the same words said again are heard. */}
        <p className="vv-sr-only" role="status">{props.announcement !== null && <span key={props.announcement.n}>{props.announcement.text}</span>}</p>
        <p className="vv-sr-only" role="status" data-testid="kept-note">
          {props.keptNote !== null && <span key={props.keptNote.n}>{props.keptNote.text}</span>}
        </p>
        {props.refreshing && <ActivityStatus className="enq-panel__activity">Refreshing the proposal…</ActivityStatus>}

        <Facts proposal={proposal} nowMs={props.nowMs} check={props.next.value} working={props.working} failure={props.failure}
          onLayout={props.onLayout} headingRef={headingRef} />
        <Rename {...props} templateWork={templateWork}>
          {proposal.opportunityId !== null && props.onOpenDeal !== null && (
            <button type="button" className="enq-quiet" onClick={() => { if (proposal.opportunityId !== null) props.onOpenDeal?.(proposal.opportunityId); }}>
              Open the deal in the pipeline <ArrowUpRight size={14} aria-hidden="true" />
            </button>
          )}
        </Rename>

        <NextStep {...props} templateWork={templateWork} unsaved={composable && unsaved} depositRead={depositRead} contractRead={contractRead} notOnRecord={notOnRecordWords(standing)} />
        <ClientPageLine proposal={proposal} />
        {/* The contract and the deposit (Plan 19 L5): worked on once accepted,
            and read only once archived from acceptance. */}
        {records !== null && (
          <ContractPanel key={`contract-${proposal.id}`} proposal={proposal} readOnly={records === "read only"} readKey={props.recordsRead} waits={props.waits} onDue={onContractDue}
            acceptance={acceptanceOnRecord(proposal, props.history.value)} recordSignature={props.recordSignature} onRecordSignatureOpened={props.onRecordSignatureOpened} onAgreementChanged={props.onAgreementChanged} />
        )}
        {records !== null && (
          <DepositPanel key={proposal.id} proposal={proposal} readOnly={records === "read only"} readKey={props.recordsRead} waits={props.waits} onDue={onDepositDue} agrees={agrees} onStanding={setStanding} onInvoices={setInvoices}
            recordPayment={props.recordPayment} onRecordPaymentOpened={props.onRecordPaymentOpened} onPaymentsChanged={props.onPaymentsChanged} />
        )}
        {/* The invoices, and at their head whom they are made out to: that stands here by itself where none can be read. */}
        <Invoices key={`invoices-${proposal.id}`} proposal={proposal} invoices={invoices?.rows ?? null} billToKey={billToSaves} onReadAgain={() => { invoices?.readAgain(); }}
          onAnother={() => {
            invoices?.readAgain();
            setAnotherInvoice((count) => count + 1);
          }}>
          <BillTo proposal={proposal} accepted={records !== null} history={props.history.value} readKey={props.recordsRead + anotherInvoice} waits={props.waits} inSection={invoices !== null} onRevision={setBillToSaves} />
        </Invoices>
        {start === "closed" ? <KeptDraft {...props} holder={null} /> : <Composer {...props} start={start} report={report} onGoing={onFormGoing} onTemplateWork={setTemplateWork} />}
        <LatestQuote {...props} />
        <Conversation {...props} />
        <History {...props} />
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Who it is for, when, and what it comes to
// ---------------------------------------------------------------------------

function Facts({ proposal, nowMs, check, working, failure, onLayout, headingRef }: {
  readonly proposal: DeskProposal; readonly nowMs: number; readonly check: ProposalNextVersion | null;
  readonly working: ProposalWork; readonly failure: ProposalFailure | null;
  readonly onLayout: ProposalPanelProps["onLayout"]; readonly headingRef: RefObject<HTMLHeadingElement>;
}): ReactElement {
  const date = eventDateParts(proposal.eventDate);
  const weekday = eventWeekday(proposal.eventDate);
  const lead = eventLead(proposal.eventDate, nowMs);
  const client = filedUnder(proposal);
  const guests = guestsWords(proposal.guestCount, proposal.guestsGuaranteed);
  const inHand = COMPOSABLE.includes(proposal.status);
  const layout = layoutFact(proposal, inHand);
  // Only while it is in hand: a version with the client keeps what it carried.
  const choice = inHand ? layoutChoice(proposal) : null;
  const saved = savedLayoutWords(choice, check, proposal.currentVersion);
  const layoutFailed = failure?.where === "layout" ? failure.message : null;
  // Focus stays on the layout's control through its work and its new words:
  // it is marked unavailable while working, never disabled. If the control
  // goes while it has focus (the proposal moved on, or their layout went),
  // focus goes to what is said in its place, or else to the proposal's name.
  // React lets go of the control before it leaves the page, so whether it had
  // focus is known whatever the browser does with focus as it goes.
  const choiceNodeRef = useRef<HTMLButtonElement | null>(null);
  const focusGoneRef = useRef(false);
  const choiceRef = useCallback((node: HTMLButtonElement | null): void => {
    if (node === null && choiceNodeRef.current !== null && document.activeElement === choiceNodeRef.current) focusGoneRef.current = true;
    choiceNodeRef.current = node;
  }, []);
  const actRef = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (!focusGoneRef.current) return;
    focusGoneRef.current = false;
    const active = document.activeElement;
    if (active === null || active === document.body) (actRef.current ?? headingRef.current)?.focus();
  });
  return (
    <dl className="enq-facts pr-facts">
      <div>
        <dt>{date === null ? "Date" : `${weekday ?? ""}${lead === null ? "" : `, ${lead}`}`}</dt>
        <dd className={date === null ? "enq-facts__muted" : undefined}>{date === null ? "To be confirmed" : `${date.day} ${date.month} ${date.year}`}</dd>
      </div>
      <div>
        <dt>for</dt>
        <dd className={client === null ? "enq-facts__muted" : undefined}>{client ?? "No client named"}</dd>
      </div>
      <div>
        <dt>guests</dt>
        <dd className={guests === null ? "enq-facts__muted" : undefined}>{guests ?? "To come"}</dd>
      </div>
      <div>
        <dt>comes to</dt>
        <dd className={proposal.latestTotalMinor === null ? "enq-facts__muted" : undefined}>
          {latestTotalWords(proposal) ?? "No quote yet"}
          {/* Once out, the figure is the one the client was sent. */}
          {proposal.latestTotalMinor !== null && !COMPOSABLE.includes(proposal.status)
            && (proposal.sentVersion ?? null) !== null && proposal.sentVersion !== proposal.currentVersion
            ? `, as sent in version ${String(proposal.sentVersion)}` : ""}
        </dd>
      </div>
      {layout !== null && (
        <div className="pr-facts__layout">
          <dt>layout</dt>
          <dd className={layout.muted ? "enq-facts__muted" : "enq-facts__room"} data-testid="proposal-layout">{layout.words}</dd>
          {(choice !== null || layoutFailed !== null) && (
            <dd className="pr-facts__act" ref={actRef} tabIndex={-1}>
              {choice !== null && (
                <button type="button" className="enq-quiet" data-testid="layout-choice" ref={choiceRef} aria-disabled={working !== null}
                  aria-busy={working === "layout"} onClick={() => { if (working === null) void onLayout(choice.change); }}>
                  {working === "layout" && <ActivityIndicator size={18} />}
                  {working === "layout" ? (choice.change === "leave_out" ? "Leaving their layout out…" : "Including their layout…") : choice.label}
                </button>
              )}
              {layoutFailed !== null && <span className="enq-confirm__error" role="alert">{layoutFailed}</span>}
              {saved !== null && <span className="pr-facts__saved" data-testid="layout-saved">{saved}</span>}
            </dd>
          )}
        </div>
      )}
    </dl>
  );
}

// ---------------------------------------------------------------------------
// Its name, changed in place, beside the way to its deal
// ---------------------------------------------------------------------------

/** Rename, while the proposal is in hand. A version keeps the name it was
 *  saved under, which is the one its client reads, so the form says when the
 *  new one reaches them. */
function Rename({ proposal, headingRef, working, failure, nameMemory, onRename, templateWork, children }: ProposalPanelProps & {
  readonly templateWork: boolean;
  readonly children: ReactNode;
}): ReactElement | null {
  const formId = useId();
  const hintId = useId();
  // A name typed and not yet saved is there as typed when the proposal is
  // opened again, until it is saved or let go of.
  const [name, setName] = useState<string | null>(() => nameMemory.recall() === "" ? null : nameMemory.recall());
  const unsaved = name !== null && name.trim() !== "" && name.trim() !== proposal.title ? name : "";
  useEffect(() => { nameMemory.remember(unsaved); }, [nameMemory, unsaved]);
  // The form was opened again over a save pressed before the proposal was
  // left: nothing here waits on that press, so the form goes once it is made.
  const resumedRef = useRef(name !== null && working === "title");
  useEffect(() => {
    if (!resumedRef.current || working === "title") return;
    resumedRef.current = false;
    if (failure?.where !== "title") setName(null);
  }, [working, failure]);
  // The failure whose words were let go of with the form, and so are not said to be here.
  const [letGo, setLetGo] = useState<ProposalFailure | null>(null);
  const openerRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const can = COMPOSABLE.includes(proposal.status);
  const open = can && name !== null;
  // Focus goes into the form only for the person who opened it.
  const pressedRef = useRef(false);
  useEffect(() => {
    if (open && pressedRef.current) inputRef.current?.focus();
    pressedRef.current = false;
  }, [open]);
  const failed = failure?.where === "title" && failure !== letGo ? failure.message : null;
  const left = !can && working !== "title" ? unsaved : "";
  if (!can && children === false && failed === null && left === "") return null;
  const busy = working !== null || templateWork;
  const typed = name ?? "";
  const close = (): void => {
    setName(null);
    setLetGo(failure);
    openerRef.current?.focus();
  };
  const save = (event: FormEvent): void => {
    event.preventDefault();
    if (busy || typed.trim() === "" || typed.trim() === proposal.title) return;
    void onRename(typed).then((renamed) => { if (renamed) close(); });
  };
  return (
    <>
      <div className="enq-actions pr-deal">
        {can && (
          <button type="button" className="enq-quiet" ref={openerRef} data-testid="rename-open" aria-expanded={open} aria-controls={open ? formId : undefined}
            onClick={() => {
              if (working === "title") return;
              if (open) { close(); return; }
              pressedRef.current = true;
              setName(proposal.title);
            }}>
            Rename…
          </button>
        )}
        {children}
      </div>
      {open && (
        <form id={formId} className="enq-confirm pr-rename" data-testid="rename-form" onSubmit={save} onKeyDown={(event) => {
          if (event.key !== "Escape" || working === "title") return;
          event.preventDefault();
          event.stopPropagation();
          close();
        }}>
          <label>
            The proposal's name
            <input ref={inputRef} data-testid="rename-input" value={typed} maxLength={MAX_PROPOSAL_TITLE_LENGTH} disabled={working === "title"}
              aria-describedby={hintId} onChange={(event) => { setName(event.target.value); }} />
          </label>
          <p id={hintId} className="enq-next__hint">
            {proposal.currentVersion === 0
              ? "The client reads this name at the top of the proposal."
              : `Version ${String(proposal.currentVersion)} keeps the name it was saved under. The client reads the new one from the next version you save.`}
          </p>
          <div className="enq-actions">
            <button type="submit" className="enq-cta" data-testid="rename-save" aria-busy={working === "title"}
              disabled={busy || typed.trim() === "" || typed.trim() === proposal.title}>
              {working === "title" && <ActivityIndicator size={18} />}
              {working === "title" ? "Saving the name…" : "Save the name"}
            </button>
            <button type="button" className="enq-quiet" disabled={working === "title"} onClick={close}>Keep it as it is</button>
          </div>
        </form>
      )}
      {failed !== null && <p className="enq-confirm__error" role="alert" data-testid="rename-error">{failed}</p>}
      {left !== "" && (
        <WordsLeft testId="name-left" said="The new name you typed is kept here to copy. The proposal has moved on, so its name cannot be changed now."
          words={left} onClear={() => { setName(null); headingRef.current?.focus(); }} />
      )}
    </>
  );
}

/** Words typed for something the proposal, moved on since, no longer offers:
 *  in sight to copy until they are cleared. */
function WordsLeft({ said, words, testId, onClear }: {
  readonly said: string;
  readonly words: string;
  readonly testId: string;
  readonly onClear: () => void;
}): ReactElement {
  return (
    <div className="pr-left" data-testid={testId}>
      <p className="enq-next__hint">{said}</p>
      <p className="pr-kept">{words}</p>
      <div className="enq-actions">
        <button type="button" className="enq-quiet" onClick={onClear}>Clear this copy</button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// The one next step, asked first where it cannot be taken back
// ---------------------------------------------------------------------------

function NextStep({
  proposal, latest, nowMs, headingRef, shareUrl, working, pending, failure, noteMemory, acceptanceMemory, onMakeLink, onCloseLinks, onTransition, onArchiveUnsigned, onAnswer, onAcceptance, templateWork,
  unsaved, recordsRead, depositRead, contractRead, notOnRecord,
}: ProposalPanelProps & {
  readonly templateWork: boolean;
  /** The composer holds words no version has yet. */
  readonly unsaved: boolean;
  readonly depositRead: SectionDue<DepositDue> | null;
  readonly contractRead: SectionDue<"unsigned"> | null;
  /** What of the agreed payments is not on record, said beside Archive. */
  readonly notOnRecord: string | null;
}): ReactElement {
  const headingId = useId();
  const questionId = useId();
  const notOnRecordId = useId();
  // The answer being recorded, or the one that was not, as the booker gave it.
  const given = working === "answer" ? pending?.given ?? null : failure?.where === "step" ? failure.given ?? null : null;
  const sent = proposal.status === "sent";
  // How the client gave their answer, typed and not yet recorded.
  const note = useSyncExternalStore(noteMemory.subscribe, noteMemory.recall);
  // Opened again over a step still on its way, an answer not recorded
  // meanwhile, or a note or an acceptance typed for one, the question it was
  // asked in is there as it stands.
  const [asking, setAsking] = useState<"link" | "close" | "withdraw" | "answer" | null>(() =>
    working === "link" || working === "withdraw" ? working
      : given !== null || (sent && (note.trim() !== "" || acceptanceMemory.recall() !== null)) ? "answer" : null);
  // The answer the question was opened with: "accepted" by Mark it accepted.
  const [opening, setOpening] = useState<"accepted" | null>(null);
  // The client has answered, or it was taken out of their hands: an
  // acceptance half written down is of nothing now.
  useEffect(() => { if (!sent && working !== "answer") acceptanceMemory.remember(null); }, [sent, working, acceptanceMemory]);
  const resumedRef = useRef(working !== null && asking === working);
  useEffect(() => {
    if (!resumedRef.current || working !== null) return;
    resumedRef.current = false;
    if (failure?.where !== "step") setAsking(null);
  }, [working, failure]);
  // Focus goes into the answer's question only for the person who opened it.
  const askedRef = useRef(false);
  const [copied, setCopied] = useState<"copied" | "failed" | null>(null);
  // Answered: a new link opens what the client accepted, and sends nothing.
  const accepted = proposal.status === "accepted";
  // A version saved since the one the client's link shows goes with the link.
  const sendsNewer = sent && proposal.sentVersion !== null && proposal.sentVersion !== proposal.currentVersion;
  const canLink = linkCanBeMade(proposal);
  const busy = working !== null || templateWork;
  // A link made here that no longer opens is not offered to copy.
  const linkGone = shareUrl !== null && !proposal.linkOpen;
  // The reasons a refusal gave that still stand, or null when none is left to say.
  const standingDue = failure?.where === "step" && failure.due !== undefined ? dueStillStanding(failure.due, recordsRead, depositRead, contractRead, failure.unsignedNumber) : null;
  const standing = standingDue !== null && dueSentences(standingDue).length > 0 ? standingDue : null;
  // Refused for the signature alone (a deposit due has no way past): the
  // version to name in archiving without it. The control stays while it works.
  const unsignedVersion = standing !== null && standing.deposit === null && standing.contract === "unsigned" ? failure?.unsignedVersion ?? null : null;
  const archivingUnsigned = working === "archive-unsigned";

  // Once the link is made, focus goes to copying it, the booker's next step,
  // unless they have moved on meanwhile.
  const copyRef = useRef<HTMLButtonElement>(null);
  const focusCopyRef = useRef(false);
  useEffect(() => {
    if (!focusCopyRef.current || shareUrl === null) return;
    focusCopyRef.current = false;
    const active = document.activeElement;
    if (active === null || active === document.body) copyRef.current?.focus();
  });
  const makeLink = (): void => {
    void onMakeLink().then((made) => {
      if (!made) return;
      focusCopyRef.current = true;
      setAsking(null);
    });
  };
  // The question goes once no link opens, by this press or a colleague's, and
  // its button with it: focus goes to what is said in their place.
  const closed = linksClosed(proposal);
  const canClose = proposal.linkOpen && (proposal.openLinks ?? 0) > 0;
  const closing = working === "close-links";
  // How many had been made when the question was asked: one that a colleague
  // makes while it stands is not what the person says yes to, until they are
  // told of it.
  const [seenLinks, setSeenLinks] = useState<number>();
  const closeLinks = (): void => {
    const told = failure?.where === "links" ? failure.madeLinks ?? 0 : 0;
    const seen = seenLinks === undefined ? undefined : Math.max(seenLinks, told);
    setSeenLinks(seen);
    void onCloseLinks(seen);
  };
  // It is held in sight while the proposal is read again behind it: what that says above it comes and goes, and would
  // leave it under the staff header of a phone.
  const closedRef = useAnswerInSight<HTMLParagraphElement>(closing);
  const focusClosedRef = useRef(false);
  useEffect(() => {
    if (asking !== "close" || canClose || closing) return;
    focusClosedRef.current = true;
    setAsking(null);
  }, [asking, canClose, closing]);
  useEffect(() => {
    if (!focusClosedRef.current || closedRef.current === null) return;
    focusClosedRef.current = false;
    const active = document.activeElement;
    if (active === null || active === document.body) focusInSight(closedRef.current);
  });
  const withdraw = (): void => {
    void onTransition("withdrawn").then((done) => { if (done) setAsking(null); });
  };
  const answerRef = useRef<HTMLButtonElement>(null);
  const acceptRef = useRef<HTMLButtonElement>(null);
  /** Opens the question about their answer, or puts it away when it is the one open. */
  const ask = (as: "accepted" | null): void => {
    askedRef.current = true;
    setAsking(asking === "answer" && opening === as ? null : "answer");
    setOpening(as);
  };
  // Whether this proposal is still the one on screen when an answer comes.
  const hereRef = useRef(false);
  useEffect(() => {
    hereRef.current = true;
    return () => { hereRef.current = false; };
  }, []);
  const copy = (): void => {
    if (shareUrl === null) return;
    // A browser that refuses the clipboard says so, rather than nothing.
    const clipboard = typeof navigator === "undefined" ? undefined : navigator.clipboard as Clipboard | undefined;
    if (clipboard === undefined) { setCopied("failed"); return; }
    void clipboard.writeText(shareUrl).then(() => { setCopied("copied"); }, () => { setCopied("failed"); });
  };

  return (
    <section className="enq-section enq-next" aria-labelledby={headingId}>
      <h3 id={headingId}>Next step</h3>

      {linkGone && <p className="enq-next__hint" data-testid="share-link-gone">The client's link no longer opens.</p>}
      {shareUrl !== null && !linkGone && (
        <div className="pr-link">
          <p className="pr-link__label">The client's link</p>
          {/* Shown to copy, not to follow: opening it here would read as the
              client opening it. Preview as the client below reads it safely. */}
          <p className="pr-link__url" data-testid="share-link">{shareUrl}</p>
          <div className="enq-actions">
            <button type="button" className="enq-quiet" ref={copyRef} onClick={copy}>{copied === "copied" ? "Copied" : "Copy the link"}</button>
          </div>
          {copied === "failed" && (
            <p className="enq-confirm__error" role="alert">This browser would not copy it. Select the link above and copy it by hand.</p>
          )}
          <p className="enq-next__hint" data-testid="share-link-note">Not emailed. Copy it into your message to the client.</p>
        </div>
      )}
      {sent && !closed && <p className="enq-next__hint" data-testid="link-opened">{linkOpenedSentence(proposal.linkOpenedAt, proposal.hasLink)}</p>}
      {shareUrl === null && sent && !closed && (
        <p className="enq-next__hint" data-testid="share-link-unavailable">
          It is with the client. Their link cannot be shown again here; issue a new one if they need it.{" "}
          {(proposal.closedLinks ?? 0) > 0 ? "Links made since the others were closed keep working." : "Any link they have keeps working."}
        </p>
      )}
      {closed && proposal.linkOpen && (
        <p className="enq-next__hint pr-links-closed" data-testid="links-closed" ref={closedRef} tabIndex={-1}>
          {linksClosedWords(proposal)}
        </p>
      )}
      {!canLink && COMPOSABLE.includes(proposal.status) && (
        <p className="enq-next__hint">Write the first version below, then send it.</p>
      )}

      <div className="enq-actions">
        {canLink && (
          <button type="button" className={accepted ? "enq-quiet" : "enq-cta"} data-testid="send-open" aria-expanded={asking === "link"} disabled={busy}
            onClick={() => { setAsking((open) => open === "link" ? null : "link"); }}>
            {sent || accepted ? "Issue a new link…" : "Send to the client…"}
          </button>
        )}
        {proposal.currentVersion >= 1 && (
          // A tab of its own, so a version being written here is never lost.
          <a className="enq-quiet pr-preview" href={`/proposal-preview/${encodeURIComponent(proposal.id)}`} target="_blank" rel="noopener noreferrer"
            data-testid="preview-link">
            Preview as the client <ArrowUpRight size={14} aria-hidden="true" />
            <span className="vv-sr-only"> (opens in a new tab)</span>
          </a>
        )}
        {sent && (
          <button type="button" className="enq-quiet" ref={acceptRef} data-testid="accept-open" aria-expanded={asking === "answer" && opening === "accepted"} disabled={busy}
            onClick={() => { ask("accepted"); }}>
            Mark it accepted…
          </button>
        )}
        {sent && (
          <button type="button" className="enq-quiet" ref={answerRef} data-testid="answer-open" aria-expanded={asking === "answer" && opening === null} disabled={busy}
            onClick={() => { ask(null); }}>
            Record their answer…
          </button>
        )}
        {(canClose || closing) && (
          <button type="button" className="enq-quiet" data-testid="close-links-open" aria-haspopup="dialog" disabled={busy} aria-busy={closing}
            onClick={() => { setSeenLinks(proposal.madeLinks); setAsking("close"); }}>
            {closing && <ActivityIndicator size={18} />}
            {closing ? "Closing the links…" : "Close the links sent so far…"}
          </button>
        )}
        {WITHDRAWABLE.includes(proposal.status) && (
          <button type="button" className="enq-quiet" data-testid="withdraw-button" aria-expanded={asking === "withdraw"} disabled={busy}
            onClick={() => { setAsking((open) => open === "withdraw" ? null : "withdraw"); }}>
            Withdraw…
          </button>
        )}
        {ARCHIVABLE.includes(proposal.status) && (
          <button type="button" className="enq-quiet" data-testid="archive-button" disabled={busy} aria-busy={working === "archive"}
            aria-describedby={notOnRecord === null ? undefined : notOnRecordId}
            onClick={() => { void onTransition("archived"); }}>
            {working === "archive" && <ActivityIndicator size={18} />}
            {working === "archive" ? "Archiving…" : "Archive"}
          </button>
        )}
      </div>
      {notOnRecord !== null && <p className="enq-next__hint" id={notOnRecordId} data-testid="archive-not-on-record">{notOnRecord}</p>}

      {asking === "link" && canLink && (
        <div className="enq-confirm" data-tone="review" role="group" aria-labelledby={questionId}>
          <p id={questionId} className="enq-confirm__question">
            {sendsNewer ? `Send version ${String(proposal.currentVersion)} in a new link?`
              : accepted ? "Issue a new link to the accepted proposal?"
              : sent ? "Issue a new link?" : `Send version ${String(proposal.currentVersion)} to ${proposal.clientName ?? "the client"}?`}
          </p>
          <p className="enq-next__hint" data-testid="send-consequence">{sendConsequence(proposal)}</p>
          {unsaved && (
            <p className="enq-next__hint pr-unsaved" data-testid="send-unsaved">
              What you are writing below is not saved, so it does not go with this link. To send it, save it as version {String(proposal.currentVersion + 1)} first.
            </p>
          )}
          <div className="enq-actions">
            <button type="button" className="enq-cta" data-testid="send-button" disabled={busy} aria-busy={working === "link"} onClick={makeLink}>
              {working === "link" && <ActivityIndicator size={18} />}
              {working === "link" ? "Making the link…" : sent || accepted ? "Issue the link" : "Make the link"}
            </button>
            <button type="button" className="enq-quiet" disabled={busy} onClick={() => { setAsking(null); }}>Not yet</button>
          </div>
        </div>
      )}
      {asking === "answer" && sent && (
        <AnswerForm key={opening ?? "asked"} proposal={proposal} latest={latest.value} opening={opening} given={given} note={note} onNote={noteMemory.remember} memory={acceptanceMemory}
          today={venueCalendarDate(new Date(nowMs).toISOString()) ?? ""} takesFocus={askedRef.current} busy={busy} saving={working === "answer"} told={failure?.where === "step"}
          onAnswer={onAnswer} onAcceptance={onAcceptance}
          onClose={() => { setAsking(null); (opening === "accepted" ? acceptRef : answerRef).current?.focus(); }}
          onRecorded={() => {
            // The question has gone with its button, so focus goes to the
            // proposal's name, unless the person has moved on from it.
            if (!hereRef.current) return;
            setAsking(null);
            const active = document.activeElement;
            if (active === null || active === document.body || active.closest("[data-testid='answer-form']") !== null) headingRef.current?.focus();
          }} />
      )}
      {asking === "close" && (canClose || closing) && createPortal(
        <ConfirmModal title="Close the links sent so far?" confirmLabel="Close the links" cancelLabel="Not yet" inFlight={closing}
          message={closeLinksQuestion(proposal, recordsShown(proposal) === null ? null : {
            agreement: contractRead === null ? null : (contractRead.latest ?? null) !== null, payments: depositRead?.money ?? null,
          })}
          errorMessage={failure?.where === "links" ? failure.message : null} onConfirm={closeLinks} onCancel={() => { setAsking(null); }} />,
        document.body,
      )}
      {asking !== "close" && !closed && failure?.where === "links" && <p className="enq-confirm__error" role="alert" data-testid="links-failed">{failure.message}</p>}
      {asking === "withdraw" && WITHDRAWABLE.includes(proposal.status) && (
        <div className="enq-confirm" data-tone="declined" role="group" aria-labelledby={questionId} data-testid="withdraw-confirm">
          <p id={questionId} className="enq-confirm__question">Withdraw this proposal? {closed ? "The links sent so far are closed already." : "The client's link will stop working."}</p>
          <div className="enq-actions">
            <button type="button" className="enq-cta" data-testid="withdraw-confirm-button" disabled={busy} aria-busy={working === "withdraw"} onClick={withdraw}>
              {working === "withdraw" && <ActivityIndicator size={18} />}
              {working === "withdraw" ? "Withdrawing…" : "Withdraw"}
            </button>
            <button type="button" className="enq-quiet" disabled={busy} onClick={() => { setAsking(null); }}>Keep it</button>
          </div>
        </div>
      )}
      {/* Spoken only when the refusal named no reason. Otherwise it comes as the
          last reason goes, often by the person's own withdrawal below, and would
          be heard as that withdrawal having failed. */}
      {failure?.where === "step" && standing === null
        && <p className="enq-confirm__error" role={failure.due === undefined ? "alert" : undefined}>{failure.message}</p>}
      {/* Refused for what is still due: why, one sentence each, and the way
          on that is already there (the deposit's own section, below). A
          reason goes once its section reads otherwise; with none left, the
          plain words above still say the press did not go through. */}
      {standing !== null && (
        <>
          <div role="alert" data-testid="archive-due">
            {unsignedVersion !== null && failure?.preparedSince !== undefined && (
              <p className="enq-confirm__error" data-testid="contract-now-latest">{latestVersionWords(failure.preparedSince)}</p>
            )}
            {dueSentences(standing).map((sentence) => <p key={sentence} className="enq-confirm__error">{sentence}</p>)}
          </div>
          {standing.deposit !== null && (
            <div className="enq-actions">
              <button type="button" className="enq-quiet" data-testid="show-deposit" onClick={showDeposit}>Show the deposit</button>
            </div>
          )}
        </>
      )}
      {(unsignedVersion !== null || archivingUnsigned) && (
        <div className="enq-actions">
          <button type="button" className="enq-quiet" data-testid="archive-unsigned" disabled={busy} aria-busy={archivingUnsigned}
            onClick={() => { if (unsignedVersion !== null) void onArchiveUnsigned(unsignedVersion); }}>
            {archivingUnsigned && <ActivityIndicator size={18} />}
            {archivingUnsigned ? "Archiving…" : "Archive without the signature"}
          </button>
        </div>
      )}
      {!sent && working !== "answer" && note.trim() !== "" && (
        <WordsLeft testId="note-left" said="Your note of how they told you is kept here to copy. The proposal is no longer with the client, so an answer cannot be recorded now."
          words={note} onClear={() => { noteMemory.remember(""); headingRef.current?.focus(); }} />
      )}
    </section>
  );
}

/** The client's answer, given by phone, in a letter or face to face, for the
 *  version they were sent. Each choice says what it does before it is made:
 *  an answer recorded cannot be taken back here. That they accept it asks for
 *  who, how and on which day too (acceptance-format.ts), and its button says
 *  all three. */
function AnswerForm({ proposal, latest, opening, given, note, onNote, memory, today, takesFocus, busy, saving, told, onAnswer, onAcceptance, onClose, onRecorded }: {
  readonly proposal: DeskProposal;
  readonly latest: StaffProposalVersion | null;
  /** The answer it was opened with, already chosen; null when it asks which. */
  readonly opening: "accepted" | null;
  /** What was given already, when the proposal was left before it was recorded. */
  readonly given: GivenAnswer | null;
  /** How they told the venue: kept with the proposal, whatever becomes of this form. */
  readonly note: string;
  readonly onNote: (words: string) => void;
  readonly memory: AcceptanceMemory;
  /** The venue's today, as "2026-12-26". */
  readonly today: string;
  readonly takesFocus: boolean;
  readonly busy: boolean;
  readonly saving: boolean;
  /** Why the last press was not recorded is said beside the form. */
  readonly told: boolean;
  readonly onAnswer: ProposalPanelProps["onAnswer"];
  readonly onAcceptance: ProposalPanelProps["onAcceptance"];
  readonly onClose: () => void;
  readonly onRecorded: () => void;
}): ReactElement {
  const ids = { question: useId(), consequence: useId(), choice: useId(), name: useId(), how: useId(), day: useId(), note: useId(), fault: useId(), goes: useId() };
  const version = proposal.sentVersion ?? proposal.currentVersion;
  // What was typed of an acceptance, null until something is.
  const [typed, setTyped] = useState<AcceptanceWords | null>(memory.recall);
  // An answer is about one version. With another sent since, the note stays
  // and the answer is asked for again, so none is recorded for a version the
  // client has not answered.
  const [chosen, setChosen] = useState<{ readonly answer: ClientAnswer; readonly version: number } | null>(() =>
    opening !== null ? { answer: opening, version } : given ?? (typed === null ? null : { answer: "accepted", version: typed.version }));
  const answer = chosen !== null && chosen.version === version ? chosen.answer : null;
  const accepted = answer === "accepted";
  const goes = accepted ? goesWithItWords(version, latest, proposal.eventDate, today) : null;
  const client = { name: proposal.clientName, recordId: proposal.clientRecordId ?? null };
  const words = acceptanceFor(typed, version, client, today);
  const [fault, setFault] = useState<AcceptanceFault | null>(null);
  const headingRef = useRef<HTMLParagraphElement>(null);
  const takesFocusRef = useRef(takesFocus);
  useEffect(() => { if (takesFocusRef.current) headingRef.current?.focus(); }, []);
  const choose = (to: ClientAnswer): void => {
    setFault(null);
    setChosen({ answer: to, version });
    memory.remember(to === "accepted" ? typed : null);
  };
  const change = (next: Partial<AcceptanceWords>): void => {
    setFault(null);
    const now = { ...words, ...next };
    setTyped(now);
    memory.remember(now);
  };
  const record = (): void => {
    if (answer === null) return;
    const ended = (done: boolean): void => { if (done) onRecorded(); };
    if (answer !== "accepted") {
      void onAnswer(answer, note).then(ended);
      return;
    }
    const made = acceptanceBody(words, note, today);
    if ("fault" in made) {
      setFault(made.fault);
      document.getElementById(ids[made.fault.field])?.focus();
      return;
    }
    void onAcceptance(made.body, note).then(ended);
  };
  const wrong = (field: AcceptanceFault["field"]): ReactElement | null => fault?.field === field
    ? <p className="enq-confirm__error" id={ids.fault} role="alert" data-testid="acceptance-fault">{fault.words}</p> : null;
  const said = (field: AcceptanceFault["field"]): { readonly "aria-invalid": boolean; readonly "aria-describedby": string | undefined } =>
    ({ "aria-invalid": fault?.field === field, "aria-describedby": fault?.field === field ? ids.fault : undefined });
  return (
    <div className="enq-confirm enq-reply__form pr-answer" role="group" aria-labelledby={ids.question} data-testid="answer-form" onKeyDown={(event) => {
      if (event.key !== "Escape" || saving) return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    }}>
      <p id={ids.question} ref={headingRef} tabIndex={-1} className="enq-confirm__question">
        What did {proposal.clientName ?? "the client"} say to version {String(version)}?
      </p>
      <fieldset className="enq-reply__choices" disabled={saving}>
        <legend>For an answer given away from their link</legend>
        {CLIENT_ANSWERS.map(({ to, label }) => (
          <label key={to} className="enq-reply__choice">
            <input type="radio" name={ids.choice} value={to} checked={answer === to} onChange={() => { choose(to); }} />
            {label}
          </label>
        ))}
      </fieldset>
      <p id={ids.consequence} className="enq-confirm__consequence" role="status" data-testid="answer-consequence">
        {answer === null ? "" : answerConsequence(answer, version, proposal.opportunityId !== null, linksClosed(proposal))}
      </p>
      {accepted && !told && typed !== null && typed.clientRecordId !== client.recordId && (
        <p className="enq-next__hint" role="status" data-testid="acceptance-client-changed">Who this proposal is for has changed since this was opened. Look at it again.</p>
      )}
      {accepted && (
        <>
          <label className="pr-field" htmlFor={ids.name}>
            Who accepted it
            <input id={ids.name} autoComplete="off" value={words.acceptedBy} maxLength={ACCEPTED_BY_MAX} disabled={saving} data-testid="acceptance-name"
              onChange={(event) => { change({ acceptedBy: event.target.value }); }} {...said("name")} />
          </label>
          {wrong("name")}
          <fieldset className="enq-reply__choices pr-answer__how" id={ids.how} tabIndex={-1} disabled={saving}
            aria-describedby={fault?.field === "how" ? ids.fault : undefined}>
            <legend>How they told you</legend>
            {ACCEPTED_WAY_CHOICES.map(({ how, label }) => (
              <label key={how} className="enq-reply__choice">
                <input type="radio" name={ids.how} value={how} checked={words.how === how} onChange={() => { change({ how }); }} />
                {label}
              </label>
            ))}
          </fieldset>
          {wrong("how")}
          <label className="pr-field pr-pay__day" htmlFor={ids.day}>
            The day they accepted
            <input id={ids.day} type="date" value={words.acceptedOn} max={today} disabled={saving} data-testid="acceptance-day"
              onChange={(event) => { change({ acceptedOn: event.target.value }); }} {...said("day")} />
          </label>
          {wrong("day")}
        </>
      )}
      <label className={accepted ? "pr-field" : undefined} htmlFor={ids.note}>
        {accepted ? "Note for the team, if one helps" : "How they told you (optional)"}
        <textarea id={ids.note} data-testid="answer-note" rows={2} maxLength={ANSWER_NOTE_LIMIT} value={note} disabled={saving}
          onChange={(event) => {
            if (fault?.field === "note") setFault(null);
            onNote(event.target.value);
          }} {...said("note")} />
      </label>
      {wrong("note")}
      <p className="enq-next__hint">{accepted ? "The note is kept" : "Kept"} in the history here. The client does not see it.</p>
      {goes !== null && <p className="enq-next__hint" id={ids.goes} data-testid="answer-goes-with">{goes}</p>}
      <div className="enq-actions">
        <button type="button" className="enq-cta" data-testid="answer-save" disabled={busy || answer === null} aria-busy={saving}
          aria-describedby={goes === null ? ids.consequence : `${ids.consequence} ${ids.goes}`} onClick={record}>
          {saving && <ActivityIndicator size={18} />}
          {saving ? "Recording…" : accepted ? acceptPressWords(words, today) : "Record it"}
        </button>
        <button type="button" className="enq-quiet" disabled={saving} onClick={onClose}>Not yet</button>
      </div>
    </div>
  );
}

/** Brings the deposit's own section into view, with focus on its Withdraw when it has one. */
function showDeposit(event: MouseEvent<HTMLButtonElement>): void {
  const section = event.currentTarget.closest(".pr-panel")?.querySelector<HTMLElement>("[data-testid='deposit-panel']") ?? null;
  if (section === null) return;
  section.scrollIntoView({ block: "center" });
  (section.querySelector<HTMLElement>("[data-testid='deposit-withdraw']") ?? section).focus();
}

// ---------------------------------------------------------------------------
// The next version, starting from the last one
// ---------------------------------------------------------------------------

interface ComposerProps extends ProposalPanelProps {
  /** The version the form starts from (composerStart). */
  readonly start: Exclude<ComposerStart, "closed">;
  readonly report: ReportForm;
  /** The form is going: what had focus in it, or null. */
  readonly onGoing: (focused: Element | null) => void;
  /** Whether template work is on its way in the form, so the panel holds what would close it. */
  readonly onTemplateWork: (busy: boolean) => void;
}

type EventRead =
  | { readonly status: "idle" | "loading" | "error" }
  | { readonly status: "ready"; readonly event: ProposalEvent };

interface ComposerFormProps extends ComposerProps {
  readonly start: number;
  /** This form began with Start again: its message field takes focus. */
  readonly startedAgain: boolean;
  /** Starts a new composer from where this one started. */
  readonly onFresh: () => void;
  /** Its message field has taken focus, so no later form does. */
  readonly onFocused: () => void;
  /** This form began from a template, or an AI draft, that replaced the
   *  words before it: its words, what to say and where to go. */
  readonly seeded: ComposerSeed | null;
  /** Starts a new composer from a template or an AI draft, the words before it kept to copy. */
  readonly onSeed: (seed: ComposerSeed) => void;
}

/** What starts a new composer in place of the one before, whose words are
 *  kept to copy: a template, or an AI draft used over a message already
 *  written. Focus moves into the new composer only from where it was when
 *  Use was pressed, or from nowhere. */
interface ComposerSeed {
  readonly draft: ComposerDraft;
  /** What a template put in, said once the form is on the page; none for an AI draft. */
  readonly applied: AppliedTemplate | null;
  readonly focus: AppliedTemplate["focus"];
  readonly from: Element | null;
  /** Before any version, the event the lines carried over were begun for; null where nothing is carried over. */
  readonly begun: ProposalFacts | null;
  /** The venue's usual payments that the payments carried over began with; null while none were read. */
  readonly plan: VenuePaymentPlan | null;
}

function Composer(props: ComposerProps): ReactElement {
  const { proposal, latest, start } = props;
  // Starting again is a new composer, so the words put aside are shown to
  // copy beside it; its message field then takes focus to write afresh.
  // A template's seed belongs to the one form it started, for the version it
  // was made from: a form after a save starts from the version saved.
  const [again, setAgain] = useState<{
    readonly count: number; readonly focus: boolean; readonly seed: { readonly seed: ComposerSeed; readonly start: number } | null;
  }>({ count: 0, focus: false, seed: null });
  // Until the version to start from has been read once, the form waits; read
  // again later, the form it started stays.
  if (start === "reading") {
    const headingId = `compose-${proposal.id}`;
    return (
      <>
        <KeptDraft {...props} holder={null} />
        <section className="enq-section" aria-labelledby={headingId}>
          <h3 id={headingId}>Version {String(proposal.currentVersion + 1)}</h3>
          {latest.status === "loading" ? (
            <ActivityStatus>Reading version {String(proposal.currentVersion)} to start from…</ActivityStatus>
          ) : (
            <>
              <p className="enq-confirm__error" role="alert" data-testid="latest-version-error">
                {notReadWords(latest.failure ?? "failed", `Version ${String(proposal.currentVersion)} could not be read, so the next one cannot start from it yet.`,
                  "Try again", `version ${String(proposal.currentVersion)}, which the next one starts from, could not be read`)}
              </p>
              <div className="enq-actions">
                <button type="button" className="enq-quiet" onClick={props.onRetryLatest}>Try again</button>
              </div>
            </>
          )}
        </section>
      </>
    );
  }
  // A new version starts from the latest one, read again whenever that changes.
  return (
    <ComposerForm key={`${proposal.id}:${String(start)}:${String(again.count)}`} {...props} start={start} startedAgain={again.focus}
      seeded={again.seed !== null && again.seed.start === start ? again.seed.seed : null}
      onFresh={() => { setAgain((current) => ({ count: current.count + 1, focus: true, seed: null })); }}
      onSeed={(seed) => { setAgain((current) => ({ count: current.count + 1, focus: false, seed: { seed, start } })); }}
      onFocused={() => { setAgain((current) => current.focus ? { ...current, focus: false } : current); }} />
  );
}

/** Versions that did not save: what was written, to copy, with why it did
 *  not save. While the composer that wrote one is there, that composer is its
 *  copy; once it is gone (the proposal moved on, or the composer started again
 *  from the proposal as it now is) the words are shown here until they are
 *  put away or a version saves. `holder` is the composer beside it, if any. */
function KeptDraft({ proposal, keptDrafts, failure, onDiscardKept, nowMs, holder }: ProposalPanelProps & { readonly holder: number | null }): ReactElement | null {
  const headingId = useId();
  const shown = keptDrafts.filter((kept) => kept.composer !== holder);
  if (shown.length === 0) return null;
  const composing = COMPOSABLE.includes(proposal.status);
  // Words put aside unsaved were never sent to be saved, so they are not
  // called a version that did not save.
  const refused = shown.every((kept) => kept.why === null);
  const title = !refused ? "What you were writing" : shown.length === 1 ? "The version that did not save" : "The versions that did not save";
  return (
    <section className="enq-section" aria-labelledby={headingId} data-testid="kept-version" data-composer-form={holder ?? undefined}>
      <h3 id={headingId} tabIndex={-1} data-kept-heading="">{title}</h3>
      {!composing && failure?.where === "version" && <p className="enq-confirm__error" role="alert">{failure.message}</p>}
      <p className="enq-next__hint">What you wrote is kept here to copy.</p>
      {shown.map(({ draft, composer, why }) => {
        const lines = draft.lines.filter(lineHasWords);
        return (
          <div key={composer} className="pr-kept__one">
            {why !== null && <p className="enq-next__hint" data-testid="kept-version-why">{why}</p>}
            {draft.message.trim() !== "" && <p className="pr-kept">{draft.message}</p>}
            {draft.aiUnread === true && <p className="enq-next__hint" data-testid="kept-ai-unread">It holds AI wording not yet read through.</p>}
            {draft.capacityNote.trim() !== "" && <p className="pr-kept">Capacity: {draft.capacityNote}</p>}
            {lines.length > 0 && (
              <ul className="pr-kept__lines">
                {lines.map((line, index) => (
                  <li key={index}>{line.description.trim() === "" ? "A line with no description" : line.description} · {line.quantity} × £{line.pounds === "" ? "0" : line.pounds}{line.vat === undefined ? "" : ` · ${vatMark(line.vat, vatDay(nowMs))}`}</li>
                ))}
              </ul>
            )}
            {draft.whole === true && <p className="enq-next__hint">{wholeQuoteWords(vatDay(nowMs))}.</p>}
            {draft.payments === null && <p className="enq-next__hint">Payments left out.</p>}
            {draft.payments && <ul className="pr-kept__lines">{paymentRowWords(draft.payments).map((words) => <li key={words}>{words}</li>)}</ul>}
            <div className="enq-actions">
              <button type="button" className="enq-quiet" data-testid="kept-version-clear" onClick={() => { onDiscardKept(composer); }}>
                Clear this copy
              </button>
            </div>
          </div>
        );
      })}
    </section>
  );
}

/** Each composer is told apart, so a version it could not save is shown to
 *  copy only once it is gone. */
let composers = 0;

function ComposerForm(props: ComposerFormProps): ReactElement {
  const {
    proposal, latest, next: checkRead, lastCheck, checkRetrying, spaces, working, failure, memory, startedAgain, seeded, nowMs, keptDrafts,
    onSaveVersion, onRetryCheck, onStartAgain, onFresh, onFocused, onGoing, onSeed, onTemplateWork, report, waits, venueVat, onRetryVat, usualPayments, onRetryUsual,
  } = props;
  const layoutLine = composerLayoutLine(proposal);
  const headingId = useId();
  const from = latest.value?.payload ?? null;
  // The version the words came from names the start and the next number: a
  // re-read still on its way, or one that failed, keeps the words it had.
  const basedOn = latest.value?.version ?? 0;
  // Words left here earlier this visit (another proposal was opened, or
  // another part of the dashboard) carry on where they were, in the composer
  // that wrote them, if they start where this one does.
  const [resumed] = useState(() => {
    const written = startedAgain || seeded !== null ? null : memory?.recall() ?? null;
    return written !== null && written.start === basedOn ? written : null;
  });
  const [composer] = useState(() => {
    if (resumed !== null) return resumed.composer;
    composers += 1;
    return composers;
  });
  const [draft, setDraft] = useState<ComposerDraft>(() => seeded?.draft ?? resumed?.draft ?? draftFromVersion(from));
  const next = basedOn + 1;
  // When it is to be paid, under a quote alone. Before anybody writes there, a
  // first version has the venue's usual payments as they stood when it began.
  const quoted = draft.lines.length > 0;
  const rowsBy = (one: VenuePaymentPlan | null): ReturnType<typeof paymentsOf> => quoted ? paymentsOf(from, draft.payments, usualRows(one)) : null;
  const { plan, now: planNow } = useUsualPlan(usualPayments, seeded?.plan ?? resumed?.plan ?? null, !quoted && draft.payments === undefined, rowsBy);
  const payRows = rowsBy(plan);
  // The panel knows this form, and its words while there is something to
  // lose, so they are kept should the proposal move on or be left.
  const differs = draftDiffers(from, draft, usualRows(plan));
  // Before any version, the event these words were begun for: as it was last
  // read while nothing was written, or as it was when they were left earlier.
  const first = from === null;
  const [begun, setBegun] = useState<ProposalFacts | null>(seeded?.begun ?? resumed?.begun ?? null);
  useEffect(() => {
    report({ composer, start: basedOn }, differs ? { composer, start: basedOn, draft, begun: first ? begun : null, plan } : null);
  }, [report, differs, composer, basedOn, draft, first, begun, plan]);
  // Going (replaced by a version saved elsewhere, a send, or anything else),
  // the form says what had focus in it before its fields leave the page, so
  // the panel can give focus somewhere to go.
  useLayoutEffect(() => () => {
    const focused = document.activeElement;
    const within = focused !== null && focused.closest(`[data-composer-form="${String(composer)}"]`) !== null;
    onGoing(within ? focused : null);
  }, [composer, onGoing]);
  const messageRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!startedAgain) return;
    messageRef.current?.focus();
    onFocused();
  }, [startedAgain, onFocused]);
  const startAgain = (): void => {
    onStartAgain(composer, draft, from === null ? null : basedOn);
    onFresh();
  };
  // What the save would take, once checked against the version the words
  // came from: a check for another is not this one's, and one that could
  // not be made again says only what is typed.
  const check: TakenCheck = checkRead.status === "error" ? { status: "failed" }
    : checkRead.value !== null && checkRead.value.basedOn === basedOn ? { status: "ready", next: checkRead.value }
      : { status: "waiting" };
  const checked = checkIsFor(check, from === null ? null : basedOn);
  // The save is held to the last check made for these words' version, said
  // or not: one refused, or not made again, can only be refused, so a save
  // never takes what it was not shown.
  const heldTo = lastCheck !== null && lastCheck.basedOn === basedOn ? lastCheck.basis : undefined;
  const startId = useId();
  const notCarriedId = useId();
  // AI wording not yet read through: its marker, its button, and what is said
  // when Save is pressed before it has been.
  const aiMarkerId = useId();
  const aiReadRef = useRef<HTMLButtonElement>(null);
  // Keyed, so the same words said again are heard again; gone with the mark.
  const [aiSaid, setAiSaid] = useState<{ readonly n: number; readonly text: string } | null>(null);
  const sayAI = (text: string): void => { setAiSaid((said) => ({ n: (said?.n ?? 0) + 1, text })); };
  useEffect(() => { if (draft.aiUnread !== true) setAiSaid(null); }, [draft.aiUnread]);
  // The AI texts in play here: every draft the card has shown or the booker
  // used (and unread words the composer began with, from memory or a seed),
  // and unread AI words kept to copy; less what the booker has said they read
  // through. AI words brought into the message from any of them (an undo, a
  // paste, a copy, even after the draft is put away) are marked again.
  const [aiSeen, setAiSeen] = useState<readonly string[]>(() => (draft.aiUnread === true ? [draft.message] : []));
  const [aiRead, setAiRead] = useState<readonly string[]>([]);
  const seeAI = useCallback((body: string | null): void => {
    if (body !== null) setAiSeen((seen) => (seen.includes(body) ? seen : [...seen, body]));
  }, []);
  const keptAI = keptDrafts.filter((kept) => kept.draft.aiUnread === true).map((kept) => kept.draft.message).join("\u0000");
  // The version's own message is the venue's saved words, read as surely as
  // any the booker said they read.
  const savedMessage = from?.clientMessage ?? "";
  const aiWatch = useMemo(
    () => aiWordsWatch([...aiSeen, ...(keptAI === "" ? [] : keptAI.split("\u0000"))], [...aiRead, savedMessage]),
    [aiSeen, aiRead, keptAI, savedMessage],
  );
  const saving = working === "version";
  const lineRefs = useRef<(HTMLInputElement | null)[]>([]);
  const [focusLine, setFocusLine] = useState<number | null>(null);
  const quantityRefs = useRef<(HTMLInputElement | null)[]>([]);
  const [focusQuantity, setFocusQuantity] = useState<number | null>(null);
  const priceRefs = useRef<(HTMLInputElement | null)[]>([]);
  // Check again stays where it was pressed while it checks, so focus stays
  // with it. Answered, focus goes to what the start line now says; not
  // answered, it is said, and Check again is there to press again. Only a
  // check the booker asked for is answered like that: one made again on
  // coming back to the page says nothing and moves nothing.
  const startRef = useRef<HTMLParagraphElement>(null);
  const askedRef = useRef<"asked" | "checking" | null>(null);
  const [checkSaid, setCheckSaid] = useState("");
  useEffect(() => {
    if (checkRetrying) {
      if (askedRef.current === "asked") askedRef.current = "checking";
      setCheckSaid("");
      return;
    }
    if (askedRef.current !== "checking") return;
    askedRef.current = null;
    if (check.status === "failed") {
      setCheckSaid("It still could not be checked.");
      return;
    }
    const active = document.activeElement;
    if (active === null || active === document.body) startRef.current?.focus();
  }, [checkRetrying, check.status]);
  const checkAgain = (): void => {
    if (checkRetrying) return;
    askedRef.current = "asked";
    onRetryCheck();
  };

  useEffect(() => {
    if (focusLine === null) return;
    lineRefs.current[focusLine]?.focus();
    setFocusLine(null);
  }, [focusLine]);
  useEffect(() => {
    if (focusQuantity === null) return;
    quantityRefs.current[focusQuantity]?.focus();
    setFocusQuantity(null);
  }, [focusQuantity]);

  // A price picked is a line like any typed one; the booker gives the
  // quantity it cannot know.
  const addFromList = (offer: PriceListOffer): number => {
    const at = draft.lines.length;
    setLines((lines) => [...lines, { ...offer.line }]);
    if (offer.asks !== null) setFocusQuantity(at);
    return at + 1;
  };

  // Templates are matched to the event, read when first wanted: before any
  // version exists, only it names the event's room, so then it is read at
  // once, for the price list and the capacity note to start on that room.
  const [eventRead, setEventRead] = useState<EventRead>({ status: "idle" });
  const eventNumber = useRef(0);
  useEffect(() => () => { eventNumber.current += 1; }, []);
  const needEvent = useCallback(() => {
    eventNumber.current += 1;
    const mine = eventNumber.current;
    setEventRead({ status: "loading" });
    getProposalEvent(proposal.id)
      .then((event) => { if (eventNumber.current === mine) setEventRead({ status: "ready", event }); })
      .catch(() => { if (eventNumber.current === mine) setEventRead({ status: "error" }); });
  }, [proposal.id]);
  useEffect(() => { if (first && !waits) needEvent(); }, [first, waits, needEvent]);
  // The price list is priced for the event as the version would take it: the
  // check's facts once answered, or before any version the event's own, else
  // the proposal's date and guests. The capacity note starts from it too.
  const facts = checkRead.value?.facts.now ?? null;
  const rooms = spaces.value ?? [];
  const event = eventRead.status === "ready" ? eventRead.event : null;
  const known = facts ?? event?.facts ?? null;
  // What the quote comes to, with its VAT: what is read here is what a save
  // sends. Null while nobody can say how the venue's prices stand.
  const day = vatDay(nowMs);
  const occasion = occasionKeyOf(known === null ? proposal.eventType : known.occasion);
  const stands = venueVat.value;
  const venue = registeredVat(stands);
  const refused = failure?.where === "version" && failure.composer === composer ? failure.vat ?? null : null;
  // Said of the lines as they were at the press, and of how the venue stood
  // then: of other lines, or once it stands another way again, it says nothing.
  const refusal = refused !== null && refused.of === vatKey(draft) && stands !== null && !turnedSince(refused.stands, stands, draft, occasion, day) ? refused : null;
  const quote = !quoted ? composedQuote(draft, "absent", null, day) : stands === null ? null : agreedQuote(composedQuote(draft, stands, occasion, day), refusal);
  const tick = venue === null ? null : wholeQuoteTick(draft, venue, occasion);
  const [vatOpen, setVatOpen] = useState<number | null>(null);
  const totalId = useId();
  const settles = useAuthStore((state) => setsContractTerms(state.user, proposal.venueId));
  // How the venue stood when this form opened, so that a turn since is said.
  const [began, setBegan] = useState(stands);
  if (began === null && stands !== null) setBegan(stands);
  const turned = refusal === null && quoted && turnedSince(began, stands, draft, occasion, day);
  // Save pressed before there is a total to save: that it waits is said beside
  // it, and then, once, the total that came. Another total is not said there.
  const [waited, setWaited] = useState<"for a total" | "for payments" | "payments are here" | { readonly total: string } | null>(null);
  const total = !quoted || quote === null || stands === null || stands === "absent" ? null : totalLine(quote, stands);
  // The payments are parts of that total, by the event's day as a save would take it and the venue's own today.
  const { today, look } = useVenueToday();
  // A first version waits for the venue's usual ones: saved in that moment, it would go without them unseen. One that is
  // taken up again has those of the day it was left, and waits as well.
  const usualWaits = quoted && first && draft.payments === undefined && usualPayments.status === "loading" && planNow === null;
  // A version with payments of its own is what the next one starts from: nothing of it is said to come from the venue's.
  const ownPayments = from?.schedule !== undefined;
  const payOrigin = ownPayments ? null : usualSaid(payRows, plan, planNow);
  const payTotal = quote?.ok === true ? quote.totalMinor : null;
  const paysOn = (on: string): PaymentsReading | null => payRows === null ? null : readPayments(payRows, payTotal, known === null ? proposal.eventDate : known.eventDate, on);
  const pays = paysOn(today);
  const [judged, setJudged] = useState<Judged | null>(null);
  const payFocus = usePaymentsFocus();
  const { moved: movedUnder, around } = useSecondTap();
  const own = failure?.where === "version" && failure.composer === composer ? failure : null;
  const payRefused = own?.payments?.of === paymentsKey(pays?.schedule ?? null) ? own.payments : null;
  const refusedAt = payRefused?.refused ?? null;
  const paySaid = payRows === null || pays === null ? [] : refusedAt !== null && payTotal !== null ? [refusalProblem(refusedAt, payRows, payTotal)]
    : problemsToSay(pays.problems, payRows, payTotal, judged, draft.payments === undefined);
  // A press stopped at the payments: what the press before it met is not said any more.
  const [spent, setSpent] = useState<ProposalFailure | null>(null);
  const said = failure === spent || (own?.payments !== undefined && payRefused === null) ? null : failure;
  if (waited === "for a total") {
    if (quote !== null) setWaited(total === null ? null : { total });
  } else if (waited === "for payments") {
    if (!usualWaits) setWaited(payRows === null ? null : "payments are here");
  } else if (waited === "payments are here") {
    if (draft.payments !== undefined || payOrigin !== "now") setWaited(null);
  } else if (waited !== null && waited.total !== total) setWaited(null);
  const changes = [...nameChange(from, proposal.title), ...draftChanges(from, draft, quote)];
  const news = [
    quoted && quote?.ok === true ? vatNews(from, quote, sameLines(from?.quote?.lineItems ?? [], quote.lines)) : null,
    oldPricesWords(from, draft, stands, occasion),
  ].filter((one) => one !== null).join(" ");
  // The new version says nothing of VAT, whatever the one before says of it.
  const vatLeftOut = quoted && stands !== null && venue === null;
  // Once checked, what the new version leaves out is said with the rest of
  // what it changes; until then, on its own line.
  const notCarried = checked ? null : notCarriedWords(from, vatLeftOut);
  useEffect(() => {
    if (first && known !== null && (begun === null || !differs)) setBegun(known);
  }, [first, known, begun, differs]);
  // A first version's room is known from the event before the rooms are read.
  const eventRoom = event !== null && (facts === null || (first && facts.roomSlug === event.facts.roomSlug)) ? event.spaceId : null;
  // A price goes by the guests the client guarantees, once they have said: what
  // they pay for at least. Whether the room holds them goes by those expected.
  const expected = facts?.guestCount ?? event?.facts.guestCount ?? proposal.guestCount;
  const guaranteed = (known === null ? proposal.guestsGuaranteed : known.guestsGuaranteed) ?? null;
  const priceEvent: PriceListEvent = {
    spaceId: eventRoom ?? (facts === null || facts.roomSlug === null ? null : rooms.find((room) => room.slug === facts.roomSlug)?.id ?? null),
    eventDate: facts?.eventDate ?? event?.facts.eventDate ?? proposal.eventDate,
    guestCount: guaranteed ?? expected,
    guaranteed: guaranteed !== null,
    occasion,
  };
  const goesBy = listGoesByWords(expected, guaranteed);
  // Which lines are the price list's, and what it asks for at least, only the
  // list can say: it is read once the client guarantees a number.
  const list = usePriceList(proposal.venueId, stands === null || stands === "absent" ? undefined : stands.vat);
  const asksList = guaranteed !== null && draft.lines.some((line) => line.description.trim() !== "");
  useEffect(() => { if (asksList && list.read.status === "idle") list.load(); }, [asksList, list]);
  // Before any version both take the check's facts, the newer reading and the
  // one the save is held to.
  const templateEvent: TemplateEvent | null = eventRead.status !== "ready" ? null : first && facts !== null ? {
    ...priceEvent, roomName: facts.roomName, occasion: facts.occasion,
  } : {
    spaceId: eventRead.event.spaceId,
    eventDate: eventRead.event.facts.eventDate ?? proposal.eventDate,
    guestCount: guestsPricedFor(eventRead.event.facts) ?? proposal.guestCount,
    guaranteed: eventRead.event.facts.guestsGuaranteed !== undefined,
    roomName: eventRead.event.facts.roomName,
    occasion: eventRead.event.facts.occasion,
  };
  // What a template put in is said, and focus goes where the booker is
  // needed first. A form a template started says it once it is on the page.
  // What is said of particular lines holds only until the lines change.
  const [templateSaid, setTemplateSaid] = useState<AppliedTemplate | null>(null);
  const [lineNotes, setLineNotes] = useState<readonly string[]>([]);
  const [templateFocus, setTemplateFocus] = useState<{ readonly to: AppliedTemplate["focus"]; readonly from: Element | null } | null>(null);
  useEffect(() => {
    if (seeded === null) return;
    if (seeded.applied !== null) {
      setTemplateSaid(seeded.applied);
      setLineNotes(seeded.applied.lineSaid);
    } else if (seeded.draft.aiUnread === true) {
      setAiSaid({ n: 1, text: "The AI draft is now the message, marked until you have read it through. What you had written is kept to copy." });
    }
    setTemplateFocus({ to: seeded.focus, from: seeded.from });
  }, [seeded]);
  // The words as they stand when a template's prices arrive, typed meanwhile or not.
  const draftNow = useRef(draft);
  useEffect(() => { draftNow.current = draft; }, [draft]);
  // Focus goes to what the template needs only from where Use was pressed,
  // or from nowhere (the Use pressed has gone with the list): never away
  // from a field the booker went to while it was priced.
  useEffect(() => {
    if (templateFocus === null) return;
    setTemplateFocus(null);
    if (!focusIsFree(templateFocus.from)) return;
    const to = templateFocus.to;
    if (to === "message") messageRef.current?.focus();
    else (to.field === "quantity" ? quantityRefs : priceRefs).current[to.line]?.focus();
  }, [templateFocus]);
  // While a template is priced, removed or brought back, or one is saved,
  // nothing that would replace this form or its words can be pressed: what
  // comes of it is put in, or said, here.
  const [pickerBusy, setPickerBusy] = useState(false);
  const [templateSaving, setTemplateSaving] = useState(false);
  const held = saving || working !== null || pickerBusy || templateSaving;
  useEffect(() => { onTemplateWork(pickerBusy || templateSaving); }, [onTemplateWork, pickerBusy, templateSaving]);
  useEffect(() => () => { onTemplateWork(false); }, [onTemplateWork]);
  // Work that would replace this form; a reply or a layout choice does not.
  const replacing = working !== null && working !== "reply" && working !== "layout";
  // An AI draft used as the message, marked until it is read through. Over
  // words written here and not saved it starts a new composer, those words
  // kept to copy, as a template's Replace does; a message as the version
  // holds it is replaced where it is, the version keeping it.
  const takeAIDraft = (body: string, focusFrom: Element | null): void => {
    if (held) return;
    const words = draftNow.current;
    const used: ComposerDraft = { ...words, message: body, aiUnread: true };
    const unsaved = words.message.trim() !== "" && words.message.trim() !== (from?.clientMessage ?? "").trim();
    seeAI(body);
    if (unsaved) {
      onStartAgain(composer, words, from === null ? null : basedOn, "Kept when you used the AI draft.");
      onSeed({ draft: used, applied: null, focus: "message", from: focusFrom, begun, plan });
      return;
    }
    setDraft(used);
    sayAI("The AI draft is now the message, marked until you have read it through.");
    setTemplateFocus({ to: "message", from: focusFrom });
  };
  const startFromTemplate = (template: ProposalTemplate, rules: readonly PricingRule[], mode: ApplyMode, focusFrom: Element | null): void => {
    if (templateEvent === null || saving) return;
    const words = draftNow.current;
    const applied = applyTemplate(template, rules, templateEvent, words, mode, (id) => rooms.find((room) => room.id === id)?.name ?? null);
    // Words replaced are kept to copy, beside a new composer the template starts.
    if (mode === "replace" && hasWords(words)) {
      onStartAgain(composer, words, from === null ? null : basedOn, `You started from ${template.name}.`);
      onSeed({ draft: applied.draft, applied, focus: applied.focus, from: focusFrom, begun: null, plan });
      return;
    }
    setDraft(applied.draft);
    setTemplateSaid(applied);
    setLineNotes(applied.lineSaid);
    setTemplateFocus({ to: applied.focus, from: focusFrom });
  };

  const setLines = (change: (lines: readonly QuoteLineDraft[]) => readonly QuoteLineDraft[]): void => {
    setDraft((current) => ({ ...current, lines: change(current.lines) }));
    setLineNotes([]);
    setVatOpen(null);
  };
  const setLine = (index: number, change: Partial<QuoteLineDraft>): void => {
    setLines((lines) => lines.map((line, at) => at === index ? { ...line, ...change } : line));
  };

  return (
    <>
      <KeptDraft {...props} holder={composer} />
      <section className="enq-section pr-compose" aria-labelledby={headingId} data-testid="composer" data-composer-form={composer} {...around}>
        <h3 id={headingId}>Version {String(next)}</h3>
        <p className="enq-next__hint" id={startId} ref={startRef} tabIndex={-1} data-testid="composer-start">
          {first ? firstVersionWords(begun, check) : composerStartWords(basedOn, changes, check, droppedChanges(from, vatLeftOut), news === "" ? null : news)}
        </p>
        {(check.status === "failed" || checkRetrying) && (
          <div className="enq-actions">
            <button type="button" className="enq-quiet" data-testid="composer-check-again" aria-disabled={checkRetrying} aria-busy={checkRetrying}
              onClick={checkAgain}>
              {checkRetrying && <ActivityIndicator size={18} />}
              {checkRetrying ? "Checking…" : "Check again"}
            </button>
          </div>
        )}
        <p className="vv-sr-only" role="status" data-testid="composer-check-said">{checkSaid}</p>
        {notCarried !== null && <p className="enq-next__hint" id={notCarriedId} data-testid="composer-not-carried">{notCarried}</p>}

        <TemplatePicker venueId={proposal.venueId} event={templateEvent} eventStatus={eventRead.status} onNeedEvent={needEvent}
          draft={draft} disabled={replacing || templateSaving} nowMs={nowMs} onUse={startFromTemplate} onBusy={setPickerBusy} />
        <div className="pr-template-said" role="status" data-testid="template-said">
          {templateSaid !== null && (
            <>
              <p>{templateSaid.summary}</p>
              {[...templateSaid.said, ...lineNotes].map((sentence, index) => <p key={`${String(index)}:${sentence}`} className="enq-next__hint">{sentence}</p>)}
            </>
          )}
        </div>

        <label className="pr-field">
          <span>Message to the client</span>
          <textarea ref={messageRef} data-testid="composer-message" rows={4} maxLength={MAX_CLIENT_MESSAGE_LENGTH} value={draft.message} disabled={saving}
            data-ai-unread={draft.aiUnread === true ? "" : undefined} aria-describedby={draft.aiUnread === true ? aiMarkerId : undefined}
            onChange={(event) => {
              // An emptied message holds no AI wording left to read through;
              // AI words brought in are marked again.
              const message = event.target.value;
              let aiUnread = draft.aiUnread === true;
              if (aiUnread && message.trim() === "") aiUnread = false;
              else if (!aiUnread && aiWatch(draft.message, message)) aiUnread = true;
              setDraft((current) => ({ ...current, message, aiUnread }));
            }} />
        </label>
        {draft.aiUnread === true && (
          <p className="pr-ai__marker" data-testid="ai-unread">
            <Sparkles aria-hidden="true" size={14} />
            <span className="pr-ai__chip" aria-hidden="true">Draft</span>
            <span id={aiMarkerId}>AI wording, not yet read through.</span>
            <button type="button" className="enq-quiet" ref={aiReadRef} data-testid="ai-read" disabled={saving}
              onClick={() => { setAiRead((read) => [...read, draft.message]); setDraft((current) => ({ ...current, aiUnread: false })); messageRef.current?.focus(); }}>
              I have read it
            </button>
          </p>
        )}
        <p className="vv-sr-only" role="status" data-testid="ai-said">{aiSaid !== null && <span key={aiSaid.n}>{aiSaid.text}</span>}</p>
        <AIMessageDraft proposalId={proposal.id} canUse={!held} onUse={takeAIDraft} onShown={seeAI} />
        <label className="pr-field">
          <span>Capacity note</span>
          <input data-testid="composer-capacity" maxLength={CAPACITY_NOTE_LIMIT} value={draft.capacityNote} disabled={saving}
            onChange={(event) => { setDraft((current) => ({ ...current, capacityNote: event.target.value })); }} />
        </label>
        <CapacityGuidance spaces={spaces} event={{ spaceId: priceEvent.spaceId, guestCount: expected }} disabled={saving} note={draft.capacityNote}
          onInsert={(note) => { setDraft((current) => ({ ...current, capacityNote: note })); }} />

        <div className="pr-quote">
          <p className="pr-quote__title">Quote</p>
          {goesBy !== null && <p className="enq-next__hint" data-testid="priced-for">{goesBy}</p>}
          {draft.lines.length === 0 && <p className="enq-next__hint">No lines. A version can go without a quote.</p>}
          {draft.lines.map((line, index) => (
            <div className="pr-line" key={index}>
              <input aria-label={`Line ${String(index + 1)} description`} data-testid={`quote-desc-${String(index)}`} placeholder="Grand Hall hire"
                ref={(element) => { lineRefs.current[index] = element; }} value={line.description} disabled={saving}
                onChange={(event) => { setLine(index, { description: event.target.value }); }} />
              <label className="pr-line__part">
                <span aria-hidden="true">{pricedByTheHour(line) ? "Hours" : "Quantity"}</span>
                <input aria-label={`Line ${String(index + 1)} ${pricedByTheHour(line) ? "hours" : "quantity"}`} data-testid={`quote-qty-${String(index)}`}
                  inputMode={pricedByTheHour(line) ? "decimal" : "numeric"}
                  ref={(element) => { quantityRefs.current[index] = element; }}
                  value={line.quantity} disabled={saving} onChange={(event) => { setLine(index, { quantity: event.target.value }); }} />
              </label>
              <QuotePrice number={index + 1} value={line.pounds} disabled={saving} refusal={failure?.where === "version" ? failure : null}
                inputRef={(element) => { priceRefs.current[index] = element; }}
                onChange={(pounds) => { setLine(index, { pounds }); }} />
              <button type="button" className="enq-quiet" aria-label={`Remove quote line ${String(index + 1)}`} disabled={saving}
                onClick={() => { setLines((lines) => lines.filter((_, at) => at !== index)); }}>
                Remove
              </button>
              {venue !== null && tick !== null && (tick.set
                ? <p className="pr-line__vat" data-testid={`quote-vat-${String(index)}`}>{vatMark(lineStands(line, true, venue), day)}</p>
                : <LineVat number={index + 1} stands={lineStands(line, false, venue)} day={day} open={vatOpen === index} disabled={saving}
                    onOpen={(open) => { setVatOpen(open ? index : null); }} onChoose={(vat) => { setLine(index, { vat }); }} />)}
            </div>
          ))}
          {asksList && <OtherNumbers lines={draft.lines} read={list.read} event={priceEvent} />}
          <div className="enq-actions">
            <button type="button" className="enq-quiet" data-testid="add-quote-line" disabled={saving}
              onClick={() => { setLines((lines) => [...lines, { ...EMPTY_LINE }]); setFocusLine(draft.lines.length); }}>
              Add a line
            </button>
            <PriceList list={list} event={priceEvent} whole={tick === null ? null : tick.set} rooms={rooms} disabled={saving} onAdd={addFromList} />
          </div>
          {tick?.shown === true && (
            <WholeQuote tick={tick} day={day} disabled={saving} onChange={(whole) => { setDraft((current) => ({ ...current, whole })); setVatOpen(null); }} />
          )}
          {quoted && <QuoteTotal id={totalId} venue={venueVat} quote={quote} settles={settles} onRetry={onRetryVat} />}
          {turned && <p className="enq-next__hint" data-testid="quote-vat-turned">{VAT_TURNED}</p>}
          {quoted && (
            <ComposerPayments rows={payRows} reading={pays}
              usual={{
                rows: usualRows(planNow), waited: usualWaits, asked: usualPayments.status === "loading", onRetry: onRetryUsual,
                unread: ownPayments ? null : usualUnread(usualPayments, first && payRows === null), written: draft.payments !== undefined,
                said: payOrigin, since: usualSince(plan, planNow),
              }}
              problems={paySaid} today={today} disabled={saving} focus={payFocus} moved={movedUnder}
              unpriced={payTotal !== null ? null : quote === null || (!quote.ok && quote.tooMuch === true) ? AMOUNTS_WAIT_FOR_TOTAL : AMOUNTS_WAIT_FOR_PRICES}
              onChange={(payments) => { setDraft((current) => ({ ...current, payments })); }}
              onLeft={() => { if (payRows !== null) setJudged(judgedOnLeaving(judged, payRows, payTotal)); }} />
          )}
        </div>

        {layoutLine !== null && <p className="enq-next__hint" data-testid="composer-layout">{layoutLine}</p>}
        <p className="enq-next__hint">Sending shares the latest saved version. Figures are planning estimates, without safety or compliance assurance.</p>
        {/* What was said of lines that have changed since gives way to the plain words, which are not read out again. */}
        {said?.where === "version" && (refusal !== null && quote?.ok === true
          ? <p key="vat" className="enq-confirm__error" role="alert" data-testid="composer-error">{vatRefusalWords(refusal, quote, nowMs)}</p>
          : <p key="plain" className="enq-confirm__error" role={refused === null ? "alert" : undefined} data-testid="composer-error">{said.message}</p>)}
        <p className="enq-next__hint pr-waits" role="status" data-testid="composer-waits">
          {waited === null ? "" : waited === "for a total" ? SAVE_WAITS : waited === "for payments" ? SAVE_WAITS_FOR_PAYMENTS : waited === "payments are here" ? PAYMENTS_ARE_HERE : quote?.ok === true ? `${waited.total} ${SAVE_THAT}` : waited.total}
        </p>
        <div className="enq-actions">
          {/* Save is described by what the version starts from and changes, so
              it is heard at the moment of saving, however it came to change. */}
          <button type="button" className="enq-cta" data-testid="composer-save" disabled={held} aria-busy={saving}
            aria-describedby={[startId, ...(quoted ? [totalId] : []), ...(notCarried === null ? [] : [notCarriedId]), ...(draft.aiUnread === true ? [aiMarkerId] : [])].join(" ")}
            onClick={() => {
              // AI wording goes to the client only once the booker has read it through.
              if (draft.aiUnread === true) {
                sayAI("Read the AI wording through first, then press I have read it.");
                aiReadRef.current?.focus();
                return;
              }
              // Nobody has read a total yet, so there is none to save; one that could not be worked out is asked for again.
              if (quote === null) {
                setWaited("for a total");
                if (venueVat.status === "error") onRetryVat();
                return;
              }
              if (usualWaits) {
                setWaited("for payments");
                return;
              }
              setWaited(null);
              // A line or its price is asked for first: it is what the payments are parts of. The day may have turned since the page was drawn.
              const paid = quote.ok ? paysOn(look()) : null;
              const wrong = paid?.problems[0];
              if (payRows !== null && wrong !== undefined) {
                setJudged({ rows: payRows, totalMinor: payTotal, pressed: true });
                setSpent(failure);
                payFocus.to(mark(wrong.at, wrong.field));
                return;
              }
              setJudged(null);
              void onSaveVersion(draft, composer, basedOn, heldTo, quote, paid?.schedule ?? null);
            }}>
            {saving && <ActivityIndicator size={18} />}
            {saving ? "Saving…" : `Save version ${String(next)}`}
          </button>
          {/* Nothing written is thrown away: starting again keeps it to copy. */}
          {differs && (
            <button type="button" className="enq-quiet" data-testid="composer-start-again" disabled={held} onClick={startAgain}>
              {from === null ? "Start again" : `Start again from version ${String(basedOn)}`}
            </button>
          )}
          <TemplateSave venueId={proposal.venueId} event={templateEvent} eventStatus={eventRead.status} onNeedEvent={needEvent}
            rooms={rooms} draft={draft} disabled={replacing || pickerBusy} nowMs={nowMs} onSaving={setTemplateSaving} />
        </div>
      </section>
    </>
  );
}

/** Under the lines, so that nothing moves in the one being typed in: those from
 *  the price list that are not for the number it goes by. */
function OtherNumbers({ lines, read, event }: {
  readonly lines: readonly QuoteLineDraft[];
  readonly read: PriceListRead["read"];
  readonly event: PriceListEvent;
}): ReactElement | null {
  if (read.rules === null && read.status !== "error") return <ActivityStatus>Reading the price list for these lines…</ActivityStatus>;
  const words = read.rules !== null ? otherNumbersWords(lines, read.rules, event)
    : `The price list could not be read, so whether every line from it is for the ${(event.guestCount ?? 0).toLocaleString("en-GB")} guaranteed could not be checked. Add from price list reads it again.`;
  return words === null ? null : <p className="enq-next__hint" data-testid="other-numbers">{words}</p>;
}

/** `disabled` while a save is on its way: a note put in then would not be
 *  in the version, and the composer that saves makes way for the next.
 *
 *  The capacity note is client-facing, so what goes in is the venue's
 *  published figure for the room and layout, with who stated it (planner-truth;
 *  docs/engineering/planner-honest-numbers.md). Floor area ÷ generic spacing
 *  (339 standing in a Grand Hall published at 250) stays on this staff
 *  screen as an estimate and is never put in the note. */
function CapacityGuidance({ spaces, event, disabled, note, onInsert }: {
  readonly spaces: PartRead<readonly Space[]>;
  /** The event the note is for: its room and guests stand until others are chosen here. */
  readonly event: Pick<PriceListEvent, "spaceId" | "guestCount">;
  readonly disabled: boolean;
  /** The note as the booker has it: the guidance goes after their words, never over them. */
  readonly note: string;
  readonly onInsert: (note: string) => void;
}): ReactElement | null {
  const rooms = spaces.value ?? [];
  const [chosenId, setChosenId] = useState<string | null>(null);
  const [typedGuests, setTypedGuests] = useState<string | null>(null);
  const [style, setStyle] = useState<LayoutStyle>("dinner-rounds");
  // Said for the note and the guidance as they stood at the press; once either changes, it no longer stands.
  const [insertProblem, setInsertProblem] = useState<{ readonly note: string; readonly guidance: string; readonly problem: string } | null>(null);
  // The room chosen here, else the event's, else a venue's only one. With
  // several and none named, none is picked for the booker: a note on another
  // room's figures would go to the client.
  const space = rooms.find((room) => room.id === chosenId) ?? rooms.find((room) => room.id === event.spaceId)
    ?? (rooms.length === 1 ? rooms[0] ?? null : null);
  const guests = typedGuests ?? (event.guestCount === null ? "" : String(event.guestCount));
  // Only Trades Hall's own rooms carry its figures, read by venue, not by room name.
  const venueStatus = useTradesHallVenueStatus(rooms[0]?.venueId ?? null);
  if (spaces.status === "loading" && rooms.length === 0) return <ActivityStatus>Reading the rooms for guidance…</ActivityStatus>;
  // Guidance is a help, never a condition: without rooms the note is written by hand.
  if (rooms.length === 0) return null;
  const area = space === null ? 0 : roomFloorAreaM2(space);
  const guestCount = /^\d+$/u.test(guests.trim()) ? Number(guests.trim()) : 0;
  const guidance = area > 0 ? buildProposalCapacityGuidance(area, guestCount, style) : null;
  const published = space === null ? null : publishedCapacityFor({
    slug: space.slug,
    tradesHall: venueStatus === "reading" ? null : venueStatus === "trades-hall",
  });
  const clientNote = space === null || published === null || published.kind === "reading" ? null : publishedCapacityNote({
    published,
    format: publishedFormatForStyle(style),
    roomName: space.name,
    guests: guestCount > 0 ? guestCount : null,
  });
  return (
    <div className="pr-guidance">
      <p className="pr-guidance__title">Capacity note, from the venue's published figures</p>
      <div className="pr-guidance__fields">
        <select aria-label="Guidance room" data-testid="capacity-space" value={space?.id ?? ""} disabled={disabled}
          onChange={(change) => { setChosenId(change.target.value); }}>
          {space === null && <option value="">Choose a room</option>}
          {rooms.map((room) => <option key={room.id} value={room.id}>{room.name}</option>)}
        </select>
        <input aria-label="Guidance guest count" data-testid="capacity-guests" inputMode="numeric" placeholder="Guests" value={guests} disabled={disabled}
          onChange={(change) => { setTypedGuests(change.target.value); }} />
        <select aria-label="Guidance layout style" data-testid="capacity-style" value={style} disabled={disabled}
          onChange={(change) => { setStyle(change.target.value as LayoutStyle); }}>
          {LAYOUT_STYLES.map((option) => <option key={option} value={option}>{CAPACITY_STYLE_LABELS[option]}</option>)}
        </select>
      </div>
      {guidance !== null && (
        <p className="enq-next__hint" data-testid="capacity-result">
          {GENERIC_ESTIMATE_LABEL}: around {guidance.comfortableCapacity} guests
          {guidance.plannedSeats > 0 && `, ${String(guidance.plannedSeats)} asked for (${guidance.band.replace(/-/gu, " ")})`}
          {" · venue staff only · not the venue's published figure, and never put in the note."}
        </p>
      )}
      {space === null && <p className="enq-next__hint" data-testid="capacity-no-room">This proposal names no room yet. Choose one to see its figures.</p>}
      {space !== null && clientNote === null && <ActivityStatus>Reading the venue's published figures…</ActivityStatus>}
      <div className="enq-actions">
        <button type="button" className="enq-quiet" data-testid="capacity-insert" disabled={disabled || clientNote === null}
          onClick={() => {
            if (clientNote === null) return;
            const inserted = noteWithGuidance(note, clientNote);
            setInsertProblem(inserted.ok ? null : { note, guidance: clientNote, problem: inserted.problem });
            if (inserted.ok) onInsert(inserted.note);
          }}>
          Insert into the capacity note
        </button>
      </div>
      {insertProblem !== null && insertProblem.note === note && insertProblem.guidance === clientNote && (
        <p className="enq-confirm__error" role="alert" data-testid="capacity-insert-problem">{insertProblem.problem}</p>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// The latest version's quote, the conversation, and what happened
// ---------------------------------------------------------------------------

function LatestQuote({ proposal, latest, history, nowMs, onRetryLatest }: ProposalPanelProps): ReactElement | null {
  const headingId = useId();
  if (proposal.currentVersion === 0) return null;
  if (latest.status === "error" && COMPOSABLE.includes(proposal.status)) return null;
  if (latest.status === "error") {
    return (
      <section className="enq-section" aria-labelledby={headingId}>
        <h3 id={headingId}>Version {String(proposal.currentVersion)}</h3>
        <p className="enq-confirm__error" role="alert" data-testid="latest-version-error">
          {notReadWords(latest.failure ?? "failed", `Version ${String(proposal.currentVersion)} could not be read.`)}
        </p>
        <div className="enq-actions"><button type="button" className="enq-quiet" onClick={onRetryLatest}>Try again</button></div>
      </section>
    );
  }
  const quote = latest.value?.payload.quote ?? null;
  if (quote === null) return null;
  const schedule = latest.value?.payload.schedule;
  const vat = vatSentence(quote);
  const facts = latest.value?.payload.facts ?? null;
  // While one can still be written, the composer says what it changes.
  const since = WITH_CLIENT.includes(proposal.status) ? guaranteedSinceWords(facts, proposal.guestsGuaranteed) : null;
  return (
    <section className="enq-section" aria-labelledby={headingId}>
      <h3 id={headingId}>Version {String(latest.value?.version ?? proposal.currentVersion)}'s quote</h3>
      <table className="pr-quote-table">
        <tbody>
          {quote.lineItems.map((item, index) => {
            const mark = lineVatMark(quote, item);
            return (
              <tr key={index}>
                <td>{item.description}{mark !== null && <> <span className="pr-vat-mark">{mark}</span></>}</td>
                <td className="pr-num">{item.quantity}×</td>
                <td className="pr-num">{lineAmount(quote, item)}</td>
              </tr>
            );
          })}
          <tr className="pr-quote-table__total">
            <td colSpan={2}>Total</td>
            <td className="pr-num" data-testid="latest-quote-total">{formatMinorAsCurrency(quote.totalMinor, quote.currency)}</td>
          </tr>
        </tbody>
      </table>
      {vat !== null && <p className="enq-next__hint" data-testid="latest-quote-vat">{vat}</p>}
      {schedule !== undefined && (
        <SchedulePayments schedule={schedule} eventDay={proposal.eventDate} currency={quote.currency} voice={OF_CLIENT} heading="h4" className="pr-payments"
          asOf={paymentsAsOf(proposal, latest.value?.version ?? proposal.currentVersion, history.value, nowMs)} />
      )}
      {since !== null && <p className="enq-next__hint" data-testid="guaranteed-since">{since}</p>}
    </section>
  );
}

const NO_SUBSCRIPTION = (): (() => void) => () => undefined;

function Conversation({ proposal, comments, working, failure, onReply, onRetryComments, replyMemory }: ProposalPanelProps): ReactElement {
  const headingId = useId();
  const replyHintId = useId();
  // The reply lives with the proposal it is written for, not with this panel,
  // which another proposal replaces.
  const [unkept, setUnkept] = useState("");
  const kept = useSyncExternalStore(replyMemory?.subscribe ?? NO_SUBSCRIPTION, () => replyMemory?.recall() ?? "");
  const reply = replyMemory === null ? unkept : kept;
  const setReply = (words: string): void => {
    if (replyMemory === null) setUnkept(words);
    else replyMemory.remember(words);
  };
  const rows = comments.value ?? [];
  const sendingKept = useSyncExternalStore(replyMemory?.subscribe ?? NO_SUBSCRIPTION, () => replyMemory?.sending() ?? false);
  // This proposal's own reply on its way, not one posting from another proposal.
  const posting = replyMemory === null ? working === "reply" : sendingKept;
  const post = (): void => {
    const sent = reply;
    // Bound to this proposal: a reply that posts after another was opened, or
    // after the desk was left, is forgotten here, and never offered again.
    const memory = replyMemory;
    memory?.markSending(true);
    void onReply(sent).then((posted) => {
      if (!posted) return;
      if (memory === null) setUnkept((current) => current === sent ? "" : current);
      else memory.posted(sent);
    }).finally(() => { memory?.markSending(false); });
  };
  return (
    <section className="enq-section" aria-labelledby={headingId} data-testid="proposal-conversation">
      <h3 id={headingId}>Conversation</h3>
      {comments.status === "loading" && (
        <ActivityStatus>{rows.length === 0 ? "Reading the conversation…" : "Reading the conversation again…"}</ActivityStatus>
      )}
      {comments.status === "error" ? (
        <div role="alert" data-testid="conversation-load-error">
          <p className="enq-confirm__error">
            {notReadWords(comments.failure ?? "failed", "Couldn't load the client conversation.", "Retry conversation", "the client conversation could not be read")}
          </p>
          <div className="enq-actions"><button type="button" className="enq-quiet" onClick={onRetryComments}>Retry conversation</button></div>
        </div>
      ) : comments.status === "ready" && rows.length === 0 ? (
        <p className="enq-next__hint">
          No messages yet. {!linksClosed(proposal) ? "What the client writes on their link appears here." : linkCanBeMade(proposal) ? issueOneTo("write") : NO_LINK_OPENS}
        </p>
      ) : rows.length > 0 && (
        <ol className="pr-thread" data-testid="conversation-thread">
          {rows.map((comment) => (
            <li key={comment.id} data-testid={`comment-${comment.authorType}`} data-author={comment.authorType}>
              <p className="pr-thread__who">
                <strong>{commentAuthor({ authorName: comment.authorName, from: comment.authorType === "staff" ? "venue" : "client" })}</strong>
                <span>{venueMoment(comment.createdAt) ?? ""}</span>
                {comment.kind === "request_changes" && <span className="pr-thread__asked">asked for changes</span>}
              </p>
              <p className="pr-thread__body">{comment.body}</p>
            </li>
          ))}
        </ol>
      )}
      <label className="pr-field">
        <span>Reply to the client</span>
        <textarea data-testid="reply-input" rows={2} maxLength={4000} value={reply} disabled={posting}
          aria-describedby={replyHintId} onChange={(event) => { setReply(event.target.value); }} />
      </label>
      {/* Where it will be read stands beside it, not only until a letter is typed. */}
      <p id={replyHintId} className="enq-next__hint" data-testid="reply-hint">{replyReadWords(proposal)}</p>
      {failure?.where === "reply" && <p className="enq-confirm__error" role="alert" data-testid="reply-error">{failure.message}</p>}
      <div className="enq-actions">
        <button type="button" className="enq-quiet" data-testid="reply-submit" disabled={working !== null || posting || reply.trim() === ""} aria-busy={posting} onClick={post}>
          {posting && <ActivityIndicator size={18} />}
          {posting ? "Posting…" : "Post the reply"}
        </button>
      </div>
    </section>
  );
}

function History({ proposal, history, onRetryHistory }: ProposalPanelProps): ReactElement {
  const headingId = useId();
  const rows = history.value ?? [];
  const moments = historyMoments(rows, proposal.createdAt);
  return (
    <section className="enq-section" aria-labelledby={headingId}>
      <h3 id={headingId}>History</h3>
      {history.status === "loading" && <ActivityStatus>{rows.length === 0 ? "Reading the history…" : "Reading the history again…"}</ActivityStatus>}
      {history.status === "error" ? (
        <div role="alert" data-testid="history-load-error">
          <p className="enq-confirm__error">
            {notReadWords(history.failure ?? "failed", "Couldn't load this proposal's status history.", "Retry history", "this proposal's history could not be read")}
          </p>
          <div className="enq-actions"><button type="button" className="enq-quiet" onClick={onRetryHistory}>Retry history</button></div>
        </div>
      ) : (history.status === "ready" || rows.length > 0) && (
        <ol className="enq-timeline">
          {moments.map((moment) => (
            <li key={moment.key}>
              <span className="enq-dot" aria-hidden="true" />
              <strong>{moment.sentence}</strong>
              {moment.quote !== null && <q className="pl-quote">{moment.quote}</q>}
              <time dateTime={moment.at}>{venueMoment(moment.at) ?? moment.at}</time>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
