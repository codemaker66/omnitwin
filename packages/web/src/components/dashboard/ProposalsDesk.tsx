import {
  useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactElement,
  type RefObject,
} from "react";
import {
  ACCEPTED_DUE_CODE, AcceptedDueDetailsSchema, AcceptedDueSchema, findUnsupportedProposalClaim, MAX_PROPOSAL_TITLE_LENGTH, PROPOSAL_VERSION_PAYLOAD_SCHEMA_VERSION, ProposalVersionPayloadSchema,
  type AcceptedDue, type ProposalNextVersion, type ProposalVersionPayload, type RecordAcceptance, type Schedule, type VenuePaymentPlan,
} from "@omnitwin/types";
import { Plus, X } from "lucide-react";
import { getBillingDetails } from "../../api/billing-details.js";
import { getPaymentPlan } from "../../api/payment-plan.js";
import { ApiError } from "../../api/client.js";
import {
  archiveProposalUnsigned, changeProposalLayout, closeProposalLinks, createProposal, createProposalShareToken, createProposalVersion, createQuote, deleteQuote, getDeskProposal,
  getLatestProposalVersion, getProposalComments, getProposalHistory, getProposalNextVersion, listProposalDesk, postProposalComment,
  recordProposalAcceptance, transitionProposal, updateProposalTitle, type DeskProposal, type ProposalCommentRow, type ProposalDeskPage, type ProposalHistoryEntry,
  type StaffProposalVersion, type StaffQuoteWithItems,
} from "../../api/proposals.js";
import { listSpaces, type Space } from "../../api/spaces.js";
import { useMediaQuery } from "../../hooks/use-media-query.js";
import { useLatestRequest } from "../../hooks/use-latest-request.js";
import { READ_AGAIN_LIMIT_MS } from "../../hooks/use-read-on-return.js";
import { answeredWithin } from "../../lib/device-answer.js";
import { UPDATING_WORDS, routeNotThere } from "../../lib/older-api.js";
import { leavesUnknown } from "../../lib/may-have-landed.js";
import { useAuthStore } from "../../stores/auth-store.js";
import { useToastStore } from "../../stores/toast-store.js";
import { useBoardClock } from "../../pages/hallkeeper/lib/use-board-clock.js";
import { ActivityIndicator, ActivityStatus } from "../shared/Activity.js";
import { deskGreeting, venueCalendarDate, venueYear, type SummaryPart } from "./enquiries/enquiry-desk-format.js";
import {
  COMPOSABLE, ProposalPanel, pressedWithin, type DraftMemory, type GivenAnswer, type ReplyMemory, type PartRead, type ProposalFailure, type ProposalPanelProps, type ProposalPending, type Said,
} from "./proposals/ProposalPanel.js";
import {
  acceptanceMemory, closedSinceMade, markReplySending, markStep, openOnDesk, recallDraft, recallEndedAway, recallFailures, recallKept, recallLinks, recallReply, recallSteps, rememberDraft, rememberFailure,
  rememberLink, rememberReply, replyPosted, replySending, showsOnDesk, stepEndedAway, subscribeKept, typedMemory, updateKept,
  type KeptCopies,
} from "./proposals/proposal-memory.js";
import { vatRefusalOf, type ComposedQuote, type ComposerVat, type QuoteReading, type VatRefusal } from "./proposals/composer-vat.js";
import { NO_PLAN, PAYMENTS_CHANGED, PAYMENTS_REFUSED, SAVED_WITHOUT_PAYMENTS, paymentsRefusalOf, type PaymentsRefusal } from "./proposals/payments-draft.js";
import { quoteName, type QuoteLineRead } from "./proposals/quote-lines.js";
import { notReadWords, useAfterLimit, type ReadFailure } from "./proposals/use-after-limit.js";
import { ProposalsLedger } from "./proposals/ProposalsLedger.js";
import { ProposalsStages } from "./proposals/ProposalsStages.js";
import {
  awaitsRecord, awaitsSignature, dueSentences, elsewhereWords, emptyFilterWords, filterQuery, groupRows, isMissingFilter, layoutChoice, proposalsSummary, sameWords, proposalStatusWords, startedAgainWords, versionSays, type ClientAnswer, type ComposerDraft, type KeptVersion,
  type LayoutChoice, type MissingFilter, type OtherAnswer, type ProposalFilter,
} from "./proposals/proposals-desk-format.js";
import "./enquiries/EnquiriesDesk.css";
import "./pipeline/PipelineDesk.css";
import "./proposals/ProposalsDesk.css";

// ---------------------------------------------------------------------------
// ProposalsDesk — proposals as a desk (roadmap X1).
//
// The ledger groups proposals as a booker works them: what the client sent
// back, their own drafts, what is with the client, what was accepted, what is
// closed. Beside it the forest panel holds the one proposal open: who it is
// for and what it comes to, the next step its status allows (sending asks
// first), the next version starting from the last one, the conversation and
// the history. The open proposal is in the address (?proposal=), so the
// Clients desk and the pipeline land on it.
//
// The API answers two hundred questions a minute for each member of staff, and
// an accepted proposal is shown with six besides its own. So one stepped to
// with Previous or Next is asked for alone, and what stands with it only once
// the person has stopped at it (STEP_SETTLE_MS); the rooms are asked for once
// a visit; and a read refused all the same says so, and is made again by
// itself (use-after-limit.ts).
// ---------------------------------------------------------------------------

const WIDE_DESK = "(min-width: 1180px)";
const PAGE = 50;
/** The most rows the API gives in one answer. */
const MOST_AT_ONCE = 100;

/** How long a proposal stepped to is shown before what stands with it is asked
 *  for. Somebody looking for one by its name presses again two or three times
 *  a second, which includes the proposal's own answer coming back. */
export const STEP_SETTLE_MS = 400;

/** What a move says once it is made. */
const MOVED_TO: Readonly<Record<"withdrawn" | "archived" | ClientAnswer, string>> = {
  withdrawn: "The proposal is withdrawn.",
  archived: "The proposal is archived.",
  accepted: "The proposal is marked accepted.",
  declined: "The proposal is marked declined.",
  changes_requested: "The proposal is marked as changes asked for. Write the next version below.",
};

export interface ProposalsDeskProps {
  /** A proposal to open from the address (?proposal=). */
  readonly proposalId?: string | null;
  /** Told which proposal is open, or null when none, so the address follows it. */
  readonly onProposalShown?: (proposalId: string | null) => void;
  /** Opens the proposal's deal in the pipeline. */
  readonly onOpenDeal?: (opportunityId: string) => void;
  /** The address asks for the accepted ones whose deposit is still to come (?deposit=to_come). */
  readonly depositsAsked?: boolean;
  /** Told whether that is the list shown, so the address follows it. */
  readonly onDepositsShown?: (shown: boolean) => void;
  /** The address asks for the accepted ones whose agreement nobody has signed (?agreement=unsigned). */
  readonly agreementsAsked?: boolean;
  /** Told whether that is the list shown. One list is shown at a time, so a
   *  press that goes from one of the two to the other tells only the new one. */
  readonly onAgreementsShown?: (shown: boolean) => void;
}

type ListState =
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly page: ProposalDeskPage; readonly rows: readonly DeskProposal[] }
  | { readonly status: "error"; readonly previous: { readonly page: ProposalDeskPage; readonly rows: readonly DeskProposal[] } | null };

type DetailState =
  | { readonly status: "idle" }
  | { readonly status: "loading"; readonly id: string }
  | { readonly status: "ready"; readonly proposal: DeskProposal }
  | { readonly status: "missing"; readonly id: string }
  | { readonly status: "error"; readonly id: string; readonly failure: ReadFailure };

/** A part of the open proposal, remembered with the proposal it belongs to,
 *  so another proposal's answer is never shown under this one. */
interface Part<T> extends PartRead<T> {
  readonly id: string | null;
}

const NOTHING: Part<never> = { id: null, status: "loading", value: null };

/** "Couldn't save" in words that say what is and is not true afterwards. */
const FAILURE_WORDS: Readonly<Record<ProposalFailure["where"], string>> = {
  step: "That did not go through. The proposal is as it was.",
  version: "The version did not save. Your changes are still here.",
  reply: "The reply was not posted. Your words are still here.",
  layout: "The layout did not change. The proposal is as it was.",
  title: "The name did not change. What you typed is still here.",
  links: "That did not go through. The links are as they were.",
};

/** A request whose answer never came back, came back broken, or was a failure
 *  of the server's own may have been done; a refusal (4xx) did nothing. */
function mayHaveLanded(error: unknown): boolean {
  return !(error instanceof ApiError) || error.status === 0 || error.status >= 500;
}

// Each lost answer is looked for before anything is said of it, and only what
// that shows is said: found, not there, or not to be read either.
const STEP_ABSENT = "We could not confirm whether that went through. The proposal, read again just now, has not moved, so you can press it again.";
const STEP_ELSEWHERE = "We could not confirm whether that went through. The proposal has moved since, and now shows where it stands.";
const STEP_UNREAD = "We could not confirm whether that went through, and the proposal could not be read again. Look at where it stands before pressing it again.";
/** The API from before a yes could be written down has no such step, and says so: nothing was done. */
const ACCEPTANCE_NOT_YET = "It cannot be recorded just yet, because Venviewer is being updated. Nothing was recorded, and what you wrote is still here. Try again in a few minutes.";
const ACCEPTANCE_GONE = "This proposal is not there any more, so nothing was recorded. What you wrote is still here to copy.";
const LINK_ABSENT = "We could not confirm whether the link was made. The proposal, read again just now, has not moved, so you can press it again.";
const LINK_NOT_SHOWN = "The proposal is marked Sent, but its link did not come back and cannot be shown. Issue a new link to send to the client.";
const LINK_LOST = "The new link did not come back, so it cannot be shown. Issue another to send to the client: links they already have keep working.";
const LINK_LOST_AFTER_CLOSING = "The new link did not come back, so it cannot be shown. Issue another to send to the client.";
const LINKS_STILL_OPEN = "We could not confirm whether that went through. The proposal, read again just now, still has a link that opens, so you can press it again.";
const LINKS_UNREAD = "We could not confirm whether the links were closed, and the proposal could not be read again. Press it again once you are connected: closing them twice does no harm.";
const LINKS_SINCE = "A new link has been made since. Nothing was closed.";
const LINKS_SINCE_UNREAD = `${LINKS_SINCE} The proposal could not be read again, so look at where it stands before pressing it again.`;
const LINKS_SINCE_UNKNOWN = "We could not confirm whether that went through. A new link has been made since, and the proposal still has one that opens. Press it again only if that one should be closed too.";
/** What was said of a press nobody could answer for: the next one is that press again. */
const LINKS_NOT_KNOWN: readonly string[] = [LINKS_STILL_OPEN, LINKS_UNREAD, LINKS_SINCE_UNKNOWN];
const LINKS_NOT_YET = "The links cannot be closed just yet, because Venviewer is being updated. They are as they were. Try again in a few minutes.";
const LINKS_GONE = "This proposal is not there any more, so no link opens it.";
const LINK_UNREAD = "We could not confirm whether the link was made, and the proposal could not be read again. Look at where it stands before pressing it again.";
const VERSION_ABSENT = "We could not confirm whether the version saved. The proposal, read again just now, has no newer version, so your changes are still here to save again.";
const VERSION_ELSEWHERE = "We could not confirm whether the version saved. Another has been saved since, and your changes are still here.";
const VERSION_UNREAD = "We could not confirm whether the version saved, and the proposal could not be checked for it. Your changes are still here. If it did save, saving again keeps it once.";
const TITLE_ABSENT = "We could not confirm whether the name changed. The proposal, read again just now, has the name it had, so you can save it again.";
const TITLE_ELSEWHERE = "We could not confirm whether the name changed. The proposal has changed since, and now shows its name and where it stands.";
const TITLE_UNREAD = "We could not confirm whether the name changed, and the proposal could not be read again. What you typed is still here.";
const REPLY_UNCONFIRMED_ABSENT = "We could not confirm whether the reply was posted. The conversation, read again just now, does not show it, so your words are still here to post again.";
const REPLY_UNCONFIRMED_UNREAD = "We could not confirm whether the reply was posted, and the conversation could not be checked for it. Your words are still here: look at the conversation before posting them again.";

/** The proposal moved before the request arrived (a client's answer, or a
 *  colleague), so nothing was done; the panel is read again to show it. */
/** A version refused because its deal, enquiry or layout changed meanwhile is one of them. */
const MOVED_CODES: readonly string[] = ["PROPOSAL_STATUS_CHANGED", "PROPOSAL_VERSION_CHANGED", "INVALID_TRANSITION", "NOT_EDITABLE", "REVISION_CONFLICT", "PROPOSAL_CLIENT_CHANGED"];
const MOVED_WORDS: Readonly<Record<ProposalFailure["where"], string>> = {
  step: "It changed before that arrived, so nothing was done. It now shows where it stands.",
  version: "It changed before the version arrived, so it did not save. Your changes are still here, and it now shows where it stands.",
  reply: "It changed before the reply arrived, so it was not posted. Your words are still here.",
  layout: "It changed before that arrived, so the layout did not change. It now shows where it stands.",
  title: "It changed before that arrived, so its name did not. It now shows where it stands.",
  links: "It changed before that arrived, so its links are as they were. It now shows where it stands.",
};
/** A change to the layout whose answer never came back, or came back broken:
 *  it may have been made, so it is not said to be as it was. The proposal is
 *  read again, which may fail too, so only what is known is said. */
const LAYOUT_UNCONFIRMED_WORDS = "The change could not be confirmed. The layout shown is as last read.";
/** A version refused because what it would take changed after its check, or
 *  its links changed as it arrived. The start line above says what is known
 *  of it now, checked again or not, so this claims nothing more. */
const TAKEN_CHANGED_WORDS = "The layout or the event's details changed before the version arrived, so it did not save. Your changes are still here.";

/** An acceptance refused because the proposal is another client's than the form was opened on. */
const CLIENT_CHANGED_WORDS = "Who this proposal is for has changed since this was opened, so nothing was recorded. Look at it again.";

/** What the API says is still due when it keeps a proposal accepted, or null
 *  for any other refusal (or details from an API this page cannot read). */
function dueIn(error: unknown): AcceptedDue | null {
  if (!(error instanceof ApiError) || error.code !== ACCEPTED_DUE_CODE) return null;
  const due = AcceptedDueSchema.safeParse(error.details);
  return due.success && dueSentences(due.data).length > 0 ? due.data : null;
}

/** The contract version a refusal names as unsigned (its id and number),
 *  which the step to archive without the signature names back; null when it
 *  names none. */
function unsignedIn(error: unknown): { readonly id: string; readonly version: number } | null {
  if (!(error instanceof ApiError) || error.code !== ACCEPTED_DUE_CODE) return null;
  const details = AcceptedDueDetailsSchema.safeParse(error.details);
  if (!details.success || details.data.contractVersionId === null || details.data.contractVersion === null) return null;
  return { id: details.data.contractVersionId, version: details.data.contractVersion };
}

function isEditable(target: EventTarget | null): boolean {
  return target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement
    || target instanceof HTMLSelectElement || (target instanceof HTMLElement && target.isContentEditable);
}

function SummarySentence({ parts }: { readonly parts: readonly SummaryPart[] }): ReactElement {
  return (
    <p className="enq-summary" data-testid="proposals-summary">
      {parts.map((part, index) => typeof part === "string"
        ? <span key={index}>{part}</span>
        : <strong key={index} data-tone={part.tone}>{part.strong}</strong>)}
    </p>
  );
}

/** Reads a part of the open proposal whenever it opens or `read` changes,
 *  and lets a value the desk already holds (a version just saved) stand in
 *  for a read. Each change of `quietly` reads it again without a word:
 *  what is on screen stays until the answer, and stays if there is none.
 *  With no `id` nothing is asked. */
function usePart<T>(id: string | null, read: string, load: (id: string) => Promise<T>, quietly = 0): readonly [Part<T>, (id: string, value: T) => void] {
  const [part, setPart] = useState<Part<T>>(NOTHING);
  // Reads are numbered as they start, so one that started before the last
  // answered is dropped, whichever of the two kinds each was: a quiet read on
  // its way as a reply posts never puts back the conversation without it.
  const startedRef = useRef(0);
  const shownRef = useRef(0);
  const [again, setAgain] = useState(0);
  const limit = useAfterLimit(() => { setAgain((count) => count + 1); });
  useEffect(() => { if (part.status !== "error") limit.letGo(); }, [part.status, limit]);
  useEffect(() => {
    if (id === null) {
      limit.letGo();
      return;
    }
    limit.setsOut();
    let current = true;
    startedRef.current += 1;
    const mine = startedRef.current;
    const stands = (): boolean => current && mine > shownRef.current;
    // Asked again for the same proposal, what was read stays until the answer.
    setPart((previous) => ({ id, status: "loading", value: previous.id === id ? previous.value : null }));
    load(id)
      .then((value) => {
        if (!stands()) return;
        shownRef.current = mine;
        setPart({ id, status: "ready", value });
      })
      .catch((error: unknown) => {
        if (!stands()) return;
        const failure = limit.failed(error);
        setPart((previous) => ({ id, status: "error", value: previous.id === id ? previous.value : null, failure }));
      });
    return () => { current = false; };
  }, [id, read, load, again, limit]);
  const askedRef = useRef(quietly);
  useEffect(() => {
    if (askedRef.current === quietly) return;
    askedRef.current = quietly;
    if (id === null) return;
    startedRef.current += 1;
    const mine = startedRef.current;
    load(id)
      .then((value) => {
        if (mine <= shownRef.current) return;
        // Of a proposal opened since, it says nothing.
        setPart((previous) => {
          if (previous.id !== id) return previous;
          shownRef.current = Math.max(shownRef.current, mine);
          return { id, status: "ready", value };
        });
      })
      .catch(() => undefined);
  }, [id, quietly, load]);
  const seed = useCallback((seedId: string, value: T): void => { setPart({ id: seedId, status: "ready", value }); }, []);
  return [part.id === id ? part : { id, status: "loading", value: null }, seed];
}

/** The composer's check, as read and as it may be said. */
interface CheckRead extends PartRead<ProposalNextVersion> {
  /** The last answer for the proposal as it reads could not be made: what was
   *  checked before is not said as current until a check answers (a save is
   *  still held to it), and a check made again says it is checking. */
  readonly failed: boolean;
}

/** The composer's check: read while `id` is set, and again at each `again`.
 *  What was read stays while it is read again for the same proposal, version
 *  and links; once any of those change, or the composer closes, it is of
 *  something else and is dropped. */
function useCheck(id: string | null, identity: string, again: number, load: (id: string) => Promise<ProposalNextVersion>): CheckRead {
  const key = id === null ? null : `${id}:${identity}`;
  const [check, setCheck] = useState<{ readonly key: string | null } & CheckRead>({ key: null, status: "loading", value: null, failed: false });
  const [byItself, setByItself] = useState(0);
  const limit = useAfterLimit(() => { setByItself((count) => count + 1); });
  useEffect(() => {
    if (id === null || key === null) {
      limit.letGo();
      setCheck({ key: null, status: "loading", value: null, failed: false });
      return;
    }
    limit.setsOut();
    let current = true;
    setCheck((previous) => previous.key === key ? { ...previous, status: "loading" } : { key, status: "loading", value: null, failed: false });
    load(id)
      .then((value) => { if (current) setCheck({ key, status: "ready", value, failed: false }); })
      .catch((error: unknown) => {
        if (!current) return;
        limit.failed(error);
        setCheck((previous) => previous.key === key
          ? { ...previous, status: "error", failed: true }
          : { key, status: "error", value: null, failed: true });
      });
    return () => { current = false; };
  }, [id, key, again, byItself, load, limit]);
  return key !== null && check.key === key
    ? { status: check.status, value: check.value, failed: check.failed }
    : { status: "loading", value: null, failed: false };
}

/** Holds the strip that says `lines` in sight just under the dashboard's own
 *  header, which stays at the top of the screen and takes more rows the
 *  narrower the screen is, and tells the desk where the strip ends, so that
 *  the open proposal beside the list stands under it. */
function useUnderHeader(lines: readonly unknown[]): RefObject<HTMLDivElement> {
  const stripRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const strip = stripRef.current;
    const desk = strip?.parentElement ?? null;
    const header = document.querySelector<HTMLElement>(".dashboard-layout-header");
    if (strip === null || desk === null || header === null) return;
    const place = (): void => {
      const top = header.offsetHeight + 8;
      strip.style.setProperty("top", `${String(top)}px`);
      desk.style.setProperty("--pr-elsewhere-end", `${String(top + strip.offsetHeight)}px`);
    };
    place();
    window.addEventListener("resize", place);
    return () => { window.removeEventListener("resize", place); };
  }, [lines]);
  return stripRef;
}

/** Everything on the desk belongs to the person signed in: another account
 *  signed in on this page is given a desk of its own, so nothing of the last
 *  one's shows there (what they wrote, a link they made, their venue's rows). */
export function ProposalsDesk(props: ProposalsDeskProps = {}): ReactElement {
  const person = useAuthStore((state) => state.user?.id ?? "");
  return <PersonalDesk key={person} {...props} person={person} />;
}

function PersonalDesk({
  proposalId = null, onProposalShown, onOpenDeal, depositsAsked = false, onDepositsShown, agreementsAsked = false, onAgreementsShown, person,
}: ProposalsDeskProps & { readonly person: string }): ReactElement {
  const wide = useMediaQuery(WIDE_DESK);
  const titleId = useId();
  const user = useAuthStore((state) => state.user);
  // The product's one clock, redrawn each whole minute, so "sent 2 days ago"
  // and the date above stay true on a desk left open overnight.
  const nowMs = useBoardClock(null);
  const asked: MissingFilter | null = agreementsAsked ? "agreement_unsigned" : depositsAsked ? "deposit_to_come" : null;
  const [filter, setFilter] = useState<ProposalFilter>(asked ?? "all");
  useEffect(() => {
    setFilter((current) => asked ?? (isMissingFilter(current) ? "all" : current));
  }, [asked]);
  const showOnly = (next: ProposalFilter): void => {
    setFilter(next);
    const told = isMissingFilter(next) ? next : filter;
    if (told === "agreement_unsigned") onAgreementsShown?.(next === "agreement_unsigned");
    else onDepositsShown?.(next === "deposit_to_come");
  };
  // Opened from the agreements not signed, or the deposits still to come: the
  // form to record the one missing is what the row was pressed for, so it
  // opens with the proposal.
  const [recordOn, setRecordOn] = useState<{ readonly id: string; readonly what: MissingFilter } | null>(null);
  const [list, setList] = useState<ListState>({ status: "loading" });
  // "quietly": over what is on screen, and said only where it fails.
  const [listReading, setListReading] = useState<"said" | "quietly" | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreFailed, setMoreFailed] = useState(false);
  const [detail, setDetail] = useState<DetailState>({ status: "idle" });
  // What is on its way, and what did not go through, are each proposal's
  // own: work on one never holds another, and never speaks under its name.
  // A step and a failure live for the page (proposal-memory.ts), so a desk
  // left and opened again shows both as they stand. A version's words and a
  // reply's have memories of their own, so their work is this desk's alone.
  const steps = useSyncExternalStore(subscribeKept, () => recallSteps(person));
  const failures = useSyncExternalStore(subscribeKept, () => recallFailures(person));
  const [workingOn, setWorkingOn] = useState<Readonly<Record<string, ProposalPending>>>({});
  const addToast = useToastStore((state) => state.addToast);
  // Proposals whose work failed after another was opened, said until each is
  // opened again, where its failure is in its place.
  const [elsewhere, setElsewhere] = useState<readonly { readonly id: string; readonly words: string }[]>([]);
  const elsewhereRef = useUnderHeader(elsewhere);
  // What a step says, and apart from it, so neither is lost, that words were
  // kept to copy. Each saying is counted, so the same words said again are
  // heard again.
  const saidRef = useRef(0);
  const [announcement, setAnnouncement] = useState<Said | null>(null);
  const [keptNote, setKeptNote] = useState<Said | null>(null);
  const say = (text: string): Said => { saidRef.current += 1; return { text, n: saidRef.current }; };
  const [stampKey, setStampKey] = useState<number | null>(null);
  // The links made this visit: the API can never show one again, so they
  // live for the page too, and moving about the dashboard loses none.
  const links = useSyncExternalStore(subscribeKept, () => recallLinks(person));
  // Versions that did not save, and words put aside, kept per proposal and
  // per composer so each can be copied once the composer that wrote it is
  // gone. They live for the page (proposal-memory.ts), so moving to another
  // part of the dashboard and back loses none of them, and a save that
  // answers after the desk was left still keeps or puts away its copy.
  const keptDrafts = useSyncExternalStore(subscribeKept, () => recallKept(person));
  const setKeptDrafts = useCallback((update: (current: KeptCopies) => KeptCopies): void => { updateKept(person, update); }, [person]);
  const [creating, setCreating] = useState(false);
  const [reads, setReads] = useState({ latest: 0, history: 0, comments: 0, next: 0, records: 0, back: 0, vat: 0, vatBack: 0, usual: 0 });
  const listRequest = useLatestRequest();
  // The proposal that should be open, and each time it should be read again.
  // The read is an effect keyed on it, so a read cut short (a newer proposal,
  // React's development double run) is simply made again, and a late answer
  // for a proposal no longer open is never shown.
  // A quiet read keeps the proposal on screen while it is read; a silent one
  // (someone coming back to the page) does not say it is reading either.
  const [target, setTarget] = useState<{ readonly id: string; readonly read: number; readonly quietly: boolean; readonly silent?: boolean } | null>(null);
  // Stepped to, and not stopped at yet: only the proposal itself is asked for.
  const [passing, setPassing] = useState<string | null>(null);
  /** The proposal open now, for work that answers later. */
  const openIdRef = useRef<string | null>(null);
  useEffect(() => {
    openIdRef.current = target?.id ?? null;
    showsOnDesk(openIdRef.current);
  }, [target]);
  // Whether this desk is the one on screen when an answer comes. What failed
  // on the proposal open as it goes has been read there.
  const hereRef = useRef(true);
  useEffect(() => {
    hereRef.current = true;
    return () => {
      hereRef.current = false;
      showsOnDesk(null);
      if (openIdRef.current !== null) rememberFailure(person, openIdRef.current, null);
    };
  }, [person]);
  const panelHeadingRef = useRef<HTMLHeadingElement>(null);
  const deskHeadingRef = useRef<HTMLHeadingElement>(null);
  // The proposal the reader pressed, until its page has taken the focus. By
  // name: what is still on screen from the one before must not use it up.
  const focusPanelRef = useRef<string | null>(null);
  const returnFocusRef = useRef<string | null>(null);
  const reportedRef = useRef<string | null>(null);
  const onShownRef = useRef(onProposalShown);
  useEffect(() => { onShownRef.current = onProposalShown; });
  // A step of the booker's own that took the proposal out of their hands (a
  // send, a withdrawal): words it puts aside are said without its reason,
  // which the step has just said itself.
  const stepClosedRef = useRef<{ readonly id: string; readonly status: string } | null>(null);

  const rows = list.status === "ready" ? list.rows : list.status === "error" ? list.previous?.rows ?? [] : [];
  const page = list.status === "ready" ? list.page : list.status === "error" ? list.previous?.page ?? null : null;
  const openId = target?.id ?? null;
  const pending = openId === null ? null : steps[openId] ?? workingOn[openId] ?? null;
  const working = pending?.work ?? null;
  const failure = openId === null ? null : failures[openId] ?? null;
  const setFailure = useCallback((id: string, next: ProposalFailure | null): void => { rememberFailure(person, id, next); }, [person]);
  // The words in the open proposal's composer, remembered for this person.
  const memory = useMemo((): DraftMemory | null => openId === null ? null : {
    recall: () => recallDraft(person, openId),
    remember: (written) => { rememberDraft(person, openId, written); },
  }, [person, openId]);
  // The reply to the client being written on the open proposal, kept the same way.
  const replyMemory = useMemo((): ReplyMemory | null => openId === null ? null : {
    subscribe: subscribeKept,
    recall: () => recallReply(person, openId),
    remember: (words) => { rememberReply(person, openId, words); },
    posted: (words) => { replyPosted(person, openId, words); },
    sending: () => replySending(person, openId),
    markSending: (sending) => { markReplySending(person, openId, sending); },
  }, [person, openId]);

  // How the client gave their answer, and a new name, while they are typed.
  const noteMemory = useMemo(() => typedMemory("answer-note", person, openId ?? ""), [person, openId]);
  const nameMemory = useMemo(() => typedMemory("name", person, openId ?? ""), [person, openId]);
  const acceptanceKept = useMemo(() => acceptanceMemory(person, openId ?? ""), [person, openId]);

  /** Reads the list from its start; `keep` rows keeps as many as are shown.
   *  A read started later wins, and drops a next page still on its way. One
   *  that has not come within fifteen seconds is a missed one until it does. */
  const readList = useCallback((keep = PAGE, quietly = false): void => {
    const owns = listRequest.begin();
    setListReading(quietly ? "quietly" : "said");
    setLoadingMore(false);
    setMoreFailed(false);
    const missed = (): void => {
      if (!owns()) return;
      setList((current) => ({
        status: "error",
        previous: current.status === "ready" ? { page: current.page, rows: current.rows } : current.status === "error" ? current.previous : null,
      }));
    };
    const asked = readRows(filterQuery(filter), keep, owns).then((read) => { if (owns()) setList({ status: "ready", ...read }); }, missed);
    void answeredWithin(asked, READ_AGAIN_LIMIT_MS).then(({ answered }) => {
      if (!answered) missed();
      if (owns()) setListReading(null);
    });
  }, [filter, listRequest]);

  useEffect(() => {
    setList({ status: "loading" });
    readList();
  }, [readList]);

  const loadMore = (): void => {
    if (list.status !== "ready" || loadingMore || listReading === "said") return;
    const current = list;
    const owns = listRequest.begin();
    setListReading(null);
    setLoadingMore(true);
    setMoreFailed(false);
    listProposalDesk({ limit: PAGE, offset: current.rows.length, ...filterQuery(filter) })
      .then((next) => {
        if (!owns()) return;
        setList({ status: "ready", page: next, rows: [...current.rows, ...next.rows.filter((row) => !current.rows.some((shown) => shown.id === row.id))] });
      })
      .catch(() => { if (owns()) setMoreFailed(true); })
      .finally(() => { if (owns()) setLoadingMore(false); });
  };

  // ---------------------------------------------------------------------------
  // The open proposal and its parts
  // ---------------------------------------------------------------------------

  // The read of the open proposal last answered, or given up on. A proposal
  // read again while it stays on screen is then known to be on its way in the
  // very render that asks for it, so nothing waiting on that read slips in
  // first; said ("Refreshing the proposal…") unless it is silent.
  const [answered, setAnswered] = useState<{ readonly id: string; readonly read: number } | null>(null);
  const shownRef = useRef<DeskProposal | null>(null);
  const rereading = target !== null && target.quietly && (answered?.id !== target.id || answered.read !== target.read);
  const refreshing = rereading && target.silent !== true;
  const openLimit = useAfterLimit(() => {
    // Whoever has gone on to something else meanwhile keeps the keyboard.
    const active = document.activeElement;
    const waits = active === null || active === document.body || active.closest(".pr-panel") !== null || active.getAttribute("data-proposal-id") === openIdRef.current;
    if (!waits) focusPanelRef.current = null;
    setTarget((current) => current === null ? null : { ...current, read: current.read + 1, quietly: false });
  });
  useEffect(() => {
    openLimit.setsOut();
    if (target === null) {
      setDetail({ status: "idle" });
      return;
    }
    let current = true;
    const { id, read, quietly } = target;
    if (!quietly) setDetail({ status: "loading", id });
    getDeskProposal(id)
      .then((next) => {
        if (!current) return;
        // Moved on by someone else (the client accepted, a colleague sent
        // it) while it stood open: said, for its new place is only seen.
        const before = shownRef.current;
        if (quietly && before !== null && before.id === id && before.status !== next.status) {
          setAnnouncement(say(`This proposal now reads “${proposalStatusWords(next.status)}”.`));
        }
        setDetail({ status: "ready", proposal: next });
        setAnswered({ id, read });
      })
      .catch((error: unknown) => {
        if (!current) return;
        setAnswered({ id, read });
        // A quiet re-read that fails keeps the proposal as it was last read.
        if (quietly) return;
        setDetail(error instanceof ApiError && error.status === 404 ? { status: "missing", id } : { status: "error", id, failure: openLimit.failed(error) });
      });
    return () => { current = false; };
  }, [target, openLimit]);

  const proposal = detail.status === "ready" && detail.proposal.id === openId ? detail.proposal : null;
  useLayoutEffect(() => { shownRef.current = proposal; }, [proposal]);
  const openVersion = proposal?.currentVersion ?? null;
  // One stepped to has been stopped at once it has been on screen a moment.
  const shownId = proposal?.id ?? null;
  useEffect(() => {
    if (passing === null || shownId !== passing) return;
    const timer = window.setTimeout(() => { setPassing(null); }, STEP_SETTLE_MS);
    return () => { window.clearTimeout(timer); };
  }, [passing, shownId]);
  const waits = passing !== null && passing === openId;
  const partsId = waits ? null : openId;
  const loadLatest = useCallback((id: string): Promise<StaffProposalVersion> => getLatestProposalVersion(id), []);
  const loadHistory = useCallback((id: string): Promise<readonly ProposalHistoryEntry[]> => getProposalHistory(id), []);
  const loadComments = useCallback((id: string): Promise<readonly ProposalCommentRow[]> => getProposalComments(id), []);
  // The latest version is read once the proposal says there is one, and again
  // whenever its number changes.
  const [latest, seedLatest] = usePart(openVersion !== null && openVersion > 0 ? partsId : null,
    `${String(openVersion)}:${String(reads.latest)}`, loadLatest);
  const [history] = usePart(partsId, String(reads.history), loadHistory, reads.back);
  const [comments] = usePart(partsId, String(reads.comments), loadComments, reads.back);

  // The rooms of the venue whose proposal is open power the capacity
  // guidance (not the signed-in person's own venue, which a platform
  // administrator's may not be); without them the note is written by hand.
  // Each venue's are asked for once a visit, by the first proposal whose next
  // version can be written; where they could not be read, by the next one opened.
  const venueId = proposal?.venueId ?? null;
  const roomsVenueId = proposal !== null && !waits && COMPOSABLE.includes(proposal.status) ? venueId : null;
  const [roomsRead, setRoomsRead] = useState<Readonly<Record<string, PartRead<readonly Space[]>>>>({});
  const roomsAskedRef = useRef(new Set<string>());
  const [roomsAgain, setRoomsAgain] = useState(0);
  const roomsLimit = useAfterLimit(() => { setRoomsAgain((count) => count + 1); });
  useEffect(() => {
    const asked = roomsAskedRef.current;
    if (roomsVenueId === null || asked.has(roomsVenueId)) return;
    asked.add(roomsVenueId);
    roomsLimit.setsOut();
    const keep = (read: PartRead<readonly Space[]>): void => { setRoomsRead((known) => ({ ...known, [roomsVenueId]: read })); };
    listSpaces(roomsVenueId)
      .then((rows) => { keep({ status: "ready", value: rows }); })
      .catch((error: unknown) => {
        asked.delete(roomsVenueId);
        roomsLimit.failed(error);
        keep({ status: "error", value: [] });
      });
  }, [roomsVenueId, roomsAgain, roomsLimit]);
  const spaces = useMemo((): PartRead<readonly Space[]> => (venueId === null ? undefined : roomsRead[venueId]) ?? { status: "loading", value: null }, [roomsRead, venueId]);

  // How that venue's prices stand with VAT, which every total in the composer
  // rests on: asked for once a visit too, and again without a word when
  // somebody comes back to a composer.
  const composing = roomsVenueId !== null;
  const [vatVenueId, setVatVenueId] = useState<string | null>(null);
  const vatVenueRef = useRef<string | null>(null);
  useEffect(() => {
    if (roomsVenueId === null) return;
    vatVenueRef.current = roomsVenueId;
    setVatVenueId(roomsVenueId);
  }, [roomsVenueId]);
  const loadVat = useCallback((id: string): Promise<ComposerVat> => getBillingDetails(id).then(({ vat }): ComposerVat => ({ vat, since: null })).catch((error: unknown): ComposerVat => {
    if (routeNotThere(error)) return "absent";
    throw error;
  }), []);
  const [vatRead, seedVat] = usePart(vatVenueId, String(reads.vat), loadVat, reads.vatBack);
  const venueVat: PartRead<ComposerVat> = vatVenueId === venueId ? vatRead : { status: "loading", value: null };
  // When its clients usually pay, which a first version starts with: asked for
  // with each proposal that is opened, and again without a word when somebody
  // comes back to a composer. What that makes of payments that somebody has
  // read by then is the composer's to say.
  const loadUsual = useCallback((): Promise<VenuePaymentPlan> => getPaymentPlan(String(roomsVenueId)).catch((error: unknown): VenuePaymentPlan => {
    if (routeNotThere(error)) return NO_PLAN;
    throw error;
  }), [roomsVenueId]);
  // Each opening asks for itself: what an earlier one read, also of the same
  // proposal, says nothing of how they stand now.
  const usualFor = composing ? partsId : null;
  const [opening, setOpening] = useState({ of: usualFor, count: 0 });
  if (opening.of !== usualFor) setOpening({ of: usualFor, count: opening.count + 1 });
  const [usualPayments] = usePart(usualFor === null ? null : `${usualFor}:${String(opening.count)}`, String(reads.usual), loadUsual, reads.vatBack);

  // The address follows the proposal that is open.
  const targetId = target?.id ?? null;
  useEffect(() => {
    if (reportedRef.current === targetId) return;
    reportedRef.current = targetId;
    onShownRef.current?.(targetId);
  }, [targetId]);

  const openProposal = useCallback((id: string, byReader: boolean): void => {
    if (byReader) focusPanelRef.current = id;
    // What failed on the proposal being left has been read there; what failed
    // on this one while it was away is said in its place, now it is back.
    const leaving = openIdRef.current;
    if (leaving !== null && leaving !== id) setFailure(leaving, null);
    setElsewhere((current) => current.some((one) => one.id === id) ? current.filter((one) => one.id !== id) : current);
    // The address only follows the one stepped to: it opens nothing of its own.
    setPassing((current) => byReader || current !== id ? null : current);
    setAnnouncement(null);
    setKeptNote(null);
    setStampKey(null);
    stepClosedRef.current = null;
    setTarget((current) => {
      if (current?.id === id) {
        if (byReader) panelHeadingRef.current?.focus();
        return current;
      }
      return { id, read: 0, quietly: false };
    });
  }, [setFailure]);

  const readAgain = useCallback((id: string, silent = false): void => {
    setTarget((current) => current?.id === id ? { id, read: current.read + 1, quietly: true, silent } : current);
  }, []);

  // What a version saved now would take that the latest does not show its
  // client (the layout's drawing, the event's facts), for a proposal the
  // composer is open on. Checked again when its version or links change, when
  // someone comes back to the page (a layout changed in another tab, say; the
  // proposal is read again with it, so its facts agree), and after a save is
  // refused. A proposal sent meanwhile is read again, to say where it stands.
  // The first version is checked too: it is held to the event its quote was
  // written for.
  const nextFor = proposal !== null && openVersion !== null && COMPOSABLE.includes(proposal.status) ? partsId : null;
  const loadNext = useCallback((id: string): Promise<ProposalNextVersion> => getProposalNextVersion(id).catch((error: unknown) => {
    if (error instanceof ApiError && error.code === "NOT_EDITABLE") readAgain(id, true);
    throw error;
  }), [readAgain]);
  const next = useCheck(nextFor, [openVersion, proposal?.configurationId, proposal?.opportunityId, proposal?.enquiryId].map(String).join(":"),
    reads.next, loadNext);
  // A check is not said as current while it is made again after a save was
  // refused for it, or after it could not be made; a save is still held to it.
  const [refusedBasis, setRefusedBasis] = useState<string | null>(null);
  const nextShown: PartRead<ProposalNextVersion> = next.status === "loading" && next.value !== null && (next.failed || next.value.basis === refusedBasis)
    ? { status: "loading", value: null } : { status: next.status, value: next.value };
  // Coming back to the page reads the open proposal again, whatever its
  // status, with its conversation, its history and what is asked for on it: a
  // client may have answered, written, signed or paid meanwhile. Once it has
  // a version in hand its check is made again too (a layout changed in
  // another tab). All of it over what is on screen, and said only where
  // something has changed or can no longer be read.
  useEffect(() => {
    if (shownId === null) return;
    let last = -Infinity;
    const checkAgain = (): void => {
      // Coming back fires both; one read answers both.
      if (document.visibilityState !== "visible" || performance.now() - last < 1000) return;
      last = performance.now();
      setReads((current) => ({ ...current, next: current.next + 1, records: current.records + 1, back: current.back + 1, vatBack: current.vatBack + Number(composing) }));
      readAgain(shownId, true);
    };
    window.addEventListener("focus", checkAgain);
    document.addEventListener("visibilitychange", checkAgain);
    return () => {
      window.removeEventListener("focus", checkAgain);
      document.removeEventListener("visibilitychange", checkAgain);
    };
  }, [shownId, composing, readAgain]);

  // A row says what is due of the agreed payments, and since when, as of the
  // list's own read: the list is read again too as somebody comes back while a
  // row says so, or that its deposit is still to come, and as the day turns,
  // when another payment may have come due; then so is the open proposal's
  // money. More rows on their way are let come.
  const readBackRef = useRef<((dayTurned: boolean) => void) | null>(null);
  useEffect(() => {
    readBackRef.current = (dayTurned) => {
      if (!loadingMore && (dayTurned || rows.some(({ deposit }) => deposit?.dueSince !== undefined || deposit?.toCome === true))) readList(Math.max(PAGE, rows.length), true);
    };
  });
  useEffect(() => {
    let last = -Infinity;
    const back = (): void => {
      if (document.visibilityState !== "visible" || performance.now() - last < 1000) return;
      last = performance.now();
      readBackRef.current?.(false);
    };
    window.addEventListener("focus", back);
    document.addEventListener("visibilitychange", back);
    return () => {
      window.removeEventListener("focus", back);
      document.removeEventListener("visibilitychange", back);
    };
  }, []);
  const day = venueCalendarDate(new Date(nowMs).toISOString());
  const readOnDayRef = useRef(day);
  useEffect(() => {
    if (readOnDayRef.current === day) return;
    readOnDayRef.current = day;
    readBackRef.current?.(true);
    setReads((current) => ({ ...current, records: current.records + 1 }));
  }, [day]);

  // The open proposal and its ledger row are made to agree when either has
  // moved on without the other (a proposal read again on coming back, a list
  // read while a colleague changed it): whichever is behind is read again,
  // once for each pair of states, and never while a read that would settle it
  // is on its way or more rows are coming.
  const ledgerSyncedRef = useRef<string | null>(null);
  useEffect(() => {
    if (proposal === null || listReading !== null || loadingMore || rereading) return;
    const row = rows.find((candidate) => candidate.id === proposal.id);
    if (row === undefined || (row.status === proposal.status && row.currentVersion === proposal.currentVersion)) return;
    const pair = [proposal.id, proposal.status, proposal.currentVersion, row.status, row.currentVersion].map(String).join(":");
    if (ledgerSyncedRef.current === pair) return;
    ledgerSyncedRef.current = pair;
    if (Date.parse(row.updatedAt) > Date.parse(proposal.updatedAt)) readAgain(proposal.id, true);
    else readList(Math.max(PAGE, rows.length));
  }, [proposal, rows, listReading, loadingMore, rereading, readList, readAgain]);

  const closeProposal = useCallback((): void => {
    setTarget((current) => {
      returnFocusRef.current = current?.id ?? null;
      return null;
    });
    const leaving = openIdRef.current;
    if (leaving !== null) setFailure(leaving, null);
  }, [setFailure]);

  // A proposal linked from the address opens beside the ledger; the browser's
  // Back closes it, and a reader who was in it returns to its row.
  useEffect(() => {
    if (proposalId !== null) {
      openProposal(proposalId, false);
      return;
    }
    const leaving = openIdRef.current;
    if (leaving !== null) setFailure(leaving, null);
    setTarget((current) => {
      if (current === null) return current;
      const active = document.activeElement;
      if (active === null || active === document.body || active.closest(".pr-panel") !== null) returnFocusRef.current = current.id;
      return null;
    });
  }, [proposalId, openProposal, setFailure]);

  // Focus follows the reader into a proposal they opened, and back to its row
  // once it is closed and the ledger is on screen again.
  useEffect(() => {
    if (detail.status === "ready" && focusPanelRef.current === detail.proposal.id) {
      focusPanelRef.current = null;
      panelHeadingRef.current?.focus();
    }
    if (detail.status === "idle" && returnFocusRef.current !== null) {
      const id = returnFocusRef.current;
      returnFocusRef.current = null;
      // Its row may have left the list shown (a deposit recorded, a step made).
      (document.querySelector<HTMLElement>(`button[data-proposal-id="${CSS.escape(id)}"]`) ?? deskHeadingRef.current)?.focus();
    }
  }, [detail]);

  const ordered = groupRows(rows).flatMap((group) => group.rows);
  const openIndex = ordered.findIndex((row) => row.id === openId);
  const stepTo = (direction: 1 | -1): void => {
    const next = ordered[openIndex + direction];
    if (openIndex < 0 || next === undefined) return;
    openProposal(next.id, true);
    setPassing(next.id);
  };

  // ---------------------------------------------------------------------------
  // What the panel changes. Each is made for the proposal it was started on,
  // whatever is open when it answers, and says so only there.
  // ---------------------------------------------------------------------------

  /** A proposal the API has just answered with, over the one open. */
  const applyProposal = (next: Partial<DeskProposal> & { readonly id: string }): void => {
    setDetail((state) => state.status === "ready" && state.proposal.id === next.id
      ? { status: "ready", proposal: { ...state.proposal, ...next } } : state);
  };

  /** `composer` names the composer a version's failure belongs to, `unsigned`
   *  the contract version a press to archive without it named, `given` the
   *  answer recorded, there again should the proposal have been left, and
   *  `vatOf` and `paymentsOf` read from a refusal what is wrong with those. */
  const attempt = async (where: ProposalFailure["where"], work: ProposalPending["work"], action: (id: string) => Promise<string | null>,
    about: { readonly composer?: number; readonly unsigned?: string; readonly given?: GivenAnswer; readonly vatOf?: (error: unknown) => VatRefusal | null; readonly paymentsOf?: (error: unknown) => PaymentsRefusal | null } = {}): Promise<boolean> => {
    if (proposal === null || working !== null || recallSteps(person)[proposal.id] !== undefined) return false;
    const { id, title } = proposal;
    const { composer } = about;
    const given = about.given === undefined ? {} : { given: about.given };
    const own = where === "version" || where === "reply";
    if (own) setWorkingOn((current) => ({ ...current, [id]: { work } }));
    else markStep(person, id, { work, ...given });
    setFailure(id, null);
    stepClosedRef.current = null;
    try {
      const said = await action(id);
      if (openIdRef.current === id && said !== null) setAnnouncement(say(said));
      return true;
    } catch (error: unknown) {
      const here = error instanceof RefusedHere ? error : null;
      const moved = here === null ? error instanceof ApiError && MOVED_CODES.includes(error.code) : here.known === "moved";
      const taken = where === "version" && error instanceof ApiError && error.code === "REVISION_CONFLICT";
      const another = error instanceof ApiError && error.code === "PROPOSAL_CLIENT_CHANGED";
      // Kept accepted for what is still due: said beside the step, and the
      // contract and the deposit read again so they show what the API saw.
      // Its plain words stand once each reason has gone with a change below.
      const due = dueIn(error);
      const unsigned = due === null ? null : unsignedIn(error);
      const vat = about.vatOf?.(error) ?? null;
      const payments = about.paymentsOf?.(error) ?? null;
      if (vat !== null && vatVenueRef.current === proposal.venueId) seedVat(proposal.venueId, vat.stands);
      // The second step refused for a version prepared since it was
      // offered: said, with its number, before it is offered again.
      const preparedSince = work === "archive-unsigned" && unsigned !== null && unsigned.id !== about.unsigned ? unsigned.version : null;
      const next: ProposalFailure = {
        where,
        message: here !== null ? here.message : payments !== null ? (payments.refused === null ? PAYMENTS_CHANGED : PAYMENTS_REFUSED) : taken ? TAKEN_CHANGED_WORDS : another ? CLIENT_CHANGED_WORDS : moved ? MOVED_WORDS[where] : FAILURE_WORDS[where],
        ...(composer === undefined ? {} : { composer }), moved,
        ...(here?.madeLinks === undefined ? {} : { madeLinks: here.madeLinks }),
        ...given,
        ...(due === null ? {} : { due }),
        ...(unsigned === null ? {} : { unsignedVersion: unsigned.id, unsignedNumber: unsigned.version }),
        ...(preparedSince === null ? {} : { preparedSince }),
        ...(vat === null ? {} : { vat }),
        ...(payments === null ? {} : { payments }),
      };
      setFailure(id, next);
      if (!hereRef.current) {
        // The desk itself was left. A desk opened again with this proposal
        // open says it in its place; anywhere else in the dashboard, a notice
        // of this person's own does, and stays until they put it away.
        if (openOnDesk() !== id) addToast(elsewhereWords(title, where, here !== null && here.known !== "refused"), "error", { stay: true, person });
      } else if (openIdRef.current === id) {
        if (due !== null) setReads((current) => ({ ...current, records: current.records + 1 }));
        if (moved) {
          readAgain(id);
          // The latest version too, even when the proposal's number has not
          // changed since it was last read: a composer left starting from an
          // older version would otherwise be refused at every save.
          setReads((current) => ({ ...current, history: current.history + 1, latest: current.latest + 1, next: current.next + 1 }));
          readList(Math.max(PAGE, rows.length));
        }
      } else {
        // Another proposal is open, or none: said where the person is, by
        // name, with a way back to it.
        const words = elsewhereWords(title, where, here !== null && here.known !== "refused");
        setElsewhere((current) => [...current.filter((one) => one.id !== id), { id, words }]);
      }
      return false;
    } finally {
      if (own) setWorkingOn((current) => without(current, id));
      else markStep(person, id, null);
      if (!hereRef.current) stepEndedAway(person, id);
    }
  };

  // A step pressed before the desk was left has ended since this one opened:
  // what it did is read again, on the ledger and on the proposal if it is open.
  const endedAway = useSyncExternalStore(subscribeKept, () => recallEndedAway(person));
  const endedSeenRef = useRef(endedAway);
  useEffect(() => {
    if (endedAway === null || endedSeenRef.current === endedAway) return;
    endedSeenRef.current = endedAway;
    if (openIdRef.current === endedAway.id) {
      readAgain(endedAway.id);
      setReads((current) => ({
        ...current, latest: current.latest + 1, history: current.history + 1, comments: current.comments + 1, next: current.next + 1, records: current.records + 1,
      }));
    }
    readList(Math.max(PAGE, rows.length));
  }, [endedAway, readAgain, readList, rows.length]);

  /** Puts away what was said of a proposal since left. Its button goes with
   *  it, so focus goes to what is open, or to the desk's own heading. */
  const putAway = (id: string): void => {
    setElsewhere((current) => current.filter((one) => one.id !== id));
    (panelHeadingRef.current ?? deskHeadingRef.current)?.focus();
  };

  /** A move of the proposal, looked for when its answer is lost: the
   *  proposal is read again and, where it stands at the move's end, the move
   *  is made. Otherwise what is known is said. `whose` asks whether it was
   *  this press that moved it, for a move that somebody else can make too. */
  const settled = async (id: string, to: string, move: () => Promise<DeskProposal>, whose?: () => Promise<DeskProposal>): Promise<DeskProposal> => {
    const from = proposal?.status;
    try {
      return await move();
    } catch (error: unknown) {
      if (error instanceof RefusedHere || !mayHaveLanded(error)) throw error;
      const now = await getDeskProposal(id).catch(() => null);
      if (now === null) throw new RefusedHere(STEP_UNREAD, "unread");
      if (now.status === to) return whose === undefined ? now : await whose();
      if (now.status !== from) throw new RefusedHere(STEP_ELSEWHERE, "moved");
      throw new RefusedHere(STEP_ABSENT, "absent");
    }
  };

  const onMakeLink = (): Promise<boolean> => attempt("step", "link", async (id) => {
    // The version the booker was asked about is the one sent; a newer one
    // saved meanwhile is refused rather than sent unseen.
    const before = proposal;
    const made = await createProposalShareToken(id, before?.currentVersion).catch(async (error: unknown) => {
      if (!mayHaveLanded(error)) throw error;
      // A link comes back once and never again. Whether the send was made can
      // still be read, and that is what the person needs to know.
      const now = await getDeskProposal(id).catch(() => null);
      if (now === null) throw new RefusedHere(LINK_UNREAD, "unread");
      const inHand = before !== null && COMPOSABLE.includes(before.status);
      // One they asked to have changed was sent before, so a send is known by its own time.
      if (inHand && now.status === before.status && now.lastSentAt === before.lastSentAt) throw new RefusedHere(LINK_ABSENT, "absent");
      if (inHand && now.status === "sent") stepClosedRef.current = { id, status: now.status };
      applyProposal(now);
      setReads((current) => ({ ...current, history: current.history + 1 }));
      readList(Math.max(PAGE, rows.length));
      if (now.status !== "sent" && (inHand || now.status !== before?.status)) throw new RefusedHere(STEP_ELSEWHERE, "moved");
      throw new RefusedHere(inHand ? LINK_NOT_SHOWN : (now.closedLinks ?? 0) > 0 ? LINK_LOST_AFTER_CLOSING : LINK_LOST, "absent");
    });
    rememberLink(person, id, `${window.location.origin}${made.shareUrl}`, made.proposal.closedLinks);
    if (made.proposal.status !== before?.status) setStampKey(Date.now());
    // The API answers with its row as the desk now reads it: the version the
    // link shows, the send's stamp and that it has not been opened since.
    applyProposal(made.proposal);
    if (!COMPOSABLE.includes(made.proposal.status)) stepClosedRef.current = { id, status: made.proposal.status };
    readAgain(id);
    setReads((current) => ({ ...current, history: current.history + 1 }));
    readList(Math.max(PAGE, rows.length));
    return "The client's link is made. Copy it into your message to them.";
  });

  // Every link sent so far, closed. Its answer lost, the proposal is read
  // again: with none that opens it is done, whoever pressed. One made since
  // the question was asked is not closed unseen: the person is told of it, and
  // the next press is about that one too.
  const onCloseLinks = (seen: number | undefined): Promise<boolean> => attempt("links", "close-links", async (id) => {
    const askedAgain = failure !== null && LINKS_NOT_KNOWN.includes(failure.message);
    const closed = await closeProposalLinks(id, seen).then(({ proposal: now }) => now, async (error: unknown) => {
      if (routeNotThere(error)) throw new RefusedHere(LINKS_NOT_YET);
      if (error instanceof ApiError && error.code === "PROPOSAL_NOT_FOUND") throw new RefusedHere(LINKS_GONE);
      const since = error instanceof ApiError && error.code === "LINK_MADE_SINCE";
      if (!since && !leavesUnknown(error, askedAgain)) throw error;
      // A press refused for a newer link closed nothing, but one before it that nobody answered for may have.
      const refused = since && !askedAgain;
      const now = await getDeskProposal(id).catch(() => null);
      if (now === null || now.openLinks === undefined) throw refused ? new RefusedHere(LINKS_SINCE_UNREAD) : new RefusedHere(LINKS_UNREAD, "unread");
      if (now.openLinks === 0) return now;
      if (!since && (seen === undefined || (now.madeLinks ?? 0) <= seen)) throw new RefusedHere(LINKS_STILL_OPEN, "absent");
      applyProposal(now);
      throw refused ? new RefusedHere(`${LINKS_SINCE} ${now.openLinks === 1 ? "One link opens" : `${String(now.openLinks)} links open`} this proposal now.`, "refused", now.madeLinks)
        : new RefusedHere(LINKS_SINCE_UNKNOWN, "absent", now.madeLinks);
    });
    applyProposal(closed);
    readAgain(id);
    readList(Math.max(PAGE, rows.length));
    // Said by the line that takes the button's place, and the keyboard with it.
    return null;
  });

  /** A move the API made: shown, and what it changes read again. */
  const madeMove = (id: string, moved: DeskProposal, to: "withdrawn" | "archived" | ClientAnswer): string => {
    applyProposal(moved);
    if (!COMPOSABLE.includes(moved.status)) stepClosedRef.current = { id, status: moved.status };
    setStampKey(Date.now());
    readAgain(id);
    // The contract and the deposit too: archived, they show what was on record as it went.
    setReads((current) => ({ ...current, history: current.history + 1, records: current.records + 1 }));
    readList(Math.max(PAGE, rows.length));
    return MOVED_TO[to];
  };

  const onTransition = (to: "withdrawn" | "archived"): Promise<boolean> => attempt("step", to === "withdrawn" ? "withdraw" : "archive", async (id) => {
    if (proposal === null) return null;
    const moved = await settled(id, to, () => transitionProposal(id, to, { expectedStatus: proposal.status }));
    return madeMove(id, moved, to);
  });

  // The client's answer, given by phone or in a message, recorded against the
  // version they were sent: refused if another has gone to them since.
  const onAnswer = (answer: OtherAnswer, note: string): Promise<boolean> => attempt("step", "answer", async (id) => {
    if (proposal === null) return null;
    const version = proposal.sentVersion ?? proposal.currentVersion;
    const words = note.trim();
    const moved = await settled(id, answer, () => transitionProposal(id, answer, { ...(words === "" ? {} : { note: words }), version }));
    noteMemory.saved(note);
    return madeMove(id, moved, answer);
  }, proposal === null ? {} : { given: { answer, version: proposal.sentVersion ?? proposal.currentVersion } });

  // A yes given away from their link, written down with who, how and when.
  const onAcceptance = (acceptance: RecordAcceptance, note: string): Promise<boolean> => attempt("step", "answer", async (id) => {
    const press = (): Promise<DeskProposal> => recordProposalAcceptance(id, acceptance).catch((error: unknown) => {
      if (!(error instanceof ApiError)) throw error;
      if (error.code === "ACCEPTED_ON_AHEAD") throw new RefusedHere(error.message);
      throw error;
    });
    const gone = (error: unknown): boolean => error instanceof ApiError && error.code === "PROPOSAL_NOT_FOUND";
    // Only of the first press do these say that nothing was recorded.
    const first = (): Promise<DeskProposal> => press().catch((error: unknown) => {
      throw routeNotThere(error) ? new RefusedHere(ACCEPTANCE_NOT_YET) : gone(error) ? new RefusedHere(ACCEPTANCE_GONE) : error;
    });
    // Its answer lost, and the proposal now accepted: by this press, or by
    // the client on their link in the same moment. Pressed again it writes
    // nothing more: the API answers its own press as it did the first time,
    // and refuses when another acceptance stands. No answer again, an API that
    // has no such step and a proposal gone since cannot say whose it is.
    const mine = (): Promise<DeskProposal> => press().catch((error: unknown) => {
      if (error instanceof RefusedHere || !(mayHaveLanded(error) || routeNotThere(error) || gone(error))) throw error;
      throw new RefusedHere(STEP_ELSEWHERE, "moved");
    });
    const moved = await settled(id, "accepted", first, mine);
    noteMemory.saved(note);
    acceptanceKept.remember(null);
    return madeMove(id, moved, "accepted");
  }, { given: { answer: "accepted", version: acceptance.version } });

  // Its name, while it is in hand: the desk's, and the client's page from the
  // next version saved.
  const onRename = (name: string): Promise<boolean> => attempt("title", "title", async (id) => {
    if (proposal === null) return null;
    const title = name.trim();
    const claim = findUnsupportedProposalClaim(title);
    if (claim !== null) throw new RefusedHere(`The name says "${claim}", a certainty the venue cannot show a client. Reword it and save again.`);
    const { status, title: named } = proposal;
    const renamed = await updateProposalTitle(id, title, status).catch(async (error: unknown) => {
      if (!mayHaveLanded(error)) throw error;
      const now = await getDeskProposal(id).catch(() => null);
      if (now === null) throw new RefusedHere(TITLE_UNREAD, "unread");
      if (now.title === title) return now;
      // A colleague's name, or a proposal no longer in hand, is not the one it had.
      if (now.title !== named || now.status !== status) throw new RefusedHere(TITLE_ELSEWHERE, "moved");
      throw new RefusedHere(TITLE_ABSENT, "absent");
    });
    nameMemory.saved(name);
    applyProposal({ id, title: renamed.title, updatedAt: renamed.updatedAt });
    readAgain(id);
    readList(Math.max(PAGE, rows.length));
    return "The name is changed.";
  });

  // The second step after a refusal for the signature alone: the API archives
  // it only while the version named is still the one unsigned and no money is
  // due, and records on its history that it went with the contract unsigned.
  const onArchiveUnsigned = (contractVersionId: string): Promise<boolean> => attempt("step", "archive-unsigned", async (id) => {
    const moved = await settled(id, "archived", () => archiveProposalUnsigned(id, contractVersionId));
    return madeMove(id, moved, "archived");
  }, { unsigned: contractVersionId });

  const saveVersion = (draft: ComposerDraft, composer: number, basedOn: number, basis: string | undefined, read: QuoteReading, schedule: Schedule | null): Promise<boolean> => attempt("version", "version", async (id) => {
    if (proposal === null) return null;
    if (!read.ok) throw new RefusedHere(read.problem);
    const { lines } = read;
    const candidate = {
      schemaVersion: PROPOSAL_VERSION_PAYLOAD_SCHEMA_VERSION,
      title: proposal.title,
      clientMessage: draft.message.trim() === "" ? null : draft.message.trim(),
      configurationId: proposal.configurationId,
      layoutRevision: null,
      capacityNote: draft.capacityNote.trim() === "" ? null : draft.capacityNote.trim(),
      quote: null,
    };
    // The claim guard runs before anything is kept, so unsupported certainty
    // wording is explained here rather than refused by the API.
    const checked = ProposalVersionPayloadSchema.safeParse(candidate);
    if (!checked.success) throw new RefusedHere(checked.error.issues[0]?.message ?? "The proposal's words are not valid.");
    for (const [index, line] of lines.entries()) {
      const claim = findUnsupportedProposalClaim(line.description);
      if (claim !== null) {
        throw new RefusedHere(`Quote line ${String(index + 1)} says "${claim}", a certainty the venue cannot show a client. Reword it and save again.`);
      }
    }
    let quote: ProposalVersionPayload["quote"] = null;
    let madeQuoteId: string | null = null;
    if (lines.length > 0) {
      // Totals come back from the server's exact money engine; the snapshot
      // uses them as they are, never adding them up here.
      const made = await quoteFor(proposal, read);
      madeQuoteId = made.id;
      const vatBasis = made.vatBasis ?? null;
      if (read.vat !== undefined && vatBasis === null) {
        // An API from before a quote could say its VAT has made one without it: not the one that was read.
        await deleteQuote(made.id).catch(() => undefined);
        throw new RefusedHere(`${UPDATING_WORDS} Your changes are still here.`);
      }
      quote = {
        quoteId: made.id,
        currency: "GBP",
        lineItems: made.lineItems.map(({ description, quantity, unitAmountMinor, lineTotalMinor, vatTreatment, vatRateBp, vatMinor }) => ({
          description, quantity, unitAmountMinor, lineTotalMinor,
          ...(vatTreatment === undefined || vatTreatment === null ? {} : { vat: { treatment: vatTreatment, rateBasisPoints: vatRateBp ?? 0, vatMinor: vatMinor ?? 0 } }),
        })),
        subtotalMinor: made.subtotalMinor,
        totalMinor: made.totalMinor,
        ...(vatBasis === null ? {} : { vat: { basis: vatBasis, vatMinor: made.vatMinor ?? 0 } }),
      };
    }
    const sent: ProposalVersionPayload = { ...checked.data, quote, ...(schedule === null ? {} : { schedule }) };
    let saved: StaffProposalVersion;
    try {
      saved = await createProposalVersion(id, sent, basedOn, basis);
    } catch (error) {
      if (basis !== undefined && error instanceof ApiError && MOVED_CODES.includes(error.code)) setRefusedBasis(basis);
      const lost = mayHaveLanded(error);
      // A version refused outright leaves no draft quote for the deal to offer
      // as its latest figure. One that may have saved (no answer, or the
      // server's own failure) keeps it: the version would point at it.
      if (madeQuoteId !== null && !lost) await deleteQuote(madeQuoteId).catch(() => undefined);
      // With no answer, the latest version is looked at for these very words.
      // So it is when a save is refused for a version saved since: that may
      // be this one, saved by a press whose answer was lost.
      const since = error instanceof ApiError && error.code === "PROPOSAL_VERSION_CHANGED";
      // An API from before a version could keep its payments refuses it whole.
      if (error instanceof ApiError && error.code === "SCHEDULE_NOT_TAKEN") throw new RefusedHere(`${UPDATING_WORDS} Your changes are still here.`);
      if (!lost && !since) throw error;
      const last = await getLatestProposalVersion(id).catch((unread: unknown) => unread instanceof ApiError && unread.status === 404 ? "none" as const : null);
      if (last !== null && last !== "none" && last.version > basedOn && versionSays(last.payload, sent)) {
        saved = last;
        quote = last.payload.quote;
      } else if (!lost) throw error;
      else if (last === null) throw new RefusedHere(VERSION_UNREAD, "unread");
      else if (last !== "none" && last.version > basedOn) throw new RefusedHere(VERSION_ELSEWHERE, "moved");
      else throw new RefusedHere(VERSION_ABSENT, "absent");
    }
    // The words are the version now: nothing of them is left to remember,
    // unless other words have taken their place (the desk was left and
    // opened again while this save was on its way, and more was written, or
    // the same written over a version saved since).
    const written = recallDraft(person, id);
    if (written !== null && written.start === basedOn && sameWords(written.draft, draft)) rememberDraft(person, id, null);
    // The next version starts from this one at once, if it is still open; the
    // proposal is then read again for what the server made of it.
    if (openIdRef.current === id) seedLatest(id, saved);
    applyProposal({ id, currentVersion: saved.version, latestTotalMinor: quote?.totalMinor ?? null, latestCurrency: quote === null ? null : "GBP", latestVatUnstated: null });
    readAgain(id);
    readList(Math.max(PAGE, rows.length));
    return schedule !== null && saved.payload.schedule === undefined ? SAVED_WITHOUT_PAYMENTS : `Version ${String(saved.version)} is saved.`;
  }, { composer, vatOf: (error) => read.ok ? vatRefusalOf(error, read, draft) : null, paymentsOf: (error) => schedule === null ? null : paymentsRefusalOf(error, schedule) });

  /** Forgets those of the proposal's kept versions that `which` picks. */
  const forgetKept = (id: string, which: (entry: KeptVersion) => boolean): void => {
    setKeptDrafts((current) => {
      const kept = current[id];
      if (kept === undefined) return current;
      const left = kept.filter((entry) => !which(entry));
      if (left.length === kept.length) return current;
      const { [id]: _done, ...rest } = current;
      return left.length === 0 ? rest : { ...rest, [id]: left };
    });
  };

  // The composers whose save is under way or has saved: its own save keeps or
  // saves its words, so they are never put aside as though the proposal had
  // moved on without them.
  const savingRef = useRef(new Set<number>());
  // Composers that went, words and all, while their save was on its way.
  const goneWhileSavingRef = useRef(new Set<number>());

  // A version that did not save is kept to copy when the composer that wrote
  // it went while the save was on its way (a colleague's version or a send
  // found meanwhile), taking the words with it; a composer still there holds
  // them itself. A version that saves puts away the copies there were when
  // it began, and any since of the very words it saved (a desk opened while
  // it was on its way kept them), but no other words written since.
  const onSaveVersion = async (draft: ComposerDraft, composer: number, basedOn: number, basis: string | undefined, quote: QuoteReading, schedule: Schedule | null): Promise<boolean> => {
    const id = proposal?.id ?? null;
    const before = id === null ? [] : recallKept(person)[id] ?? [];
    savingRef.current.add(composer);
    const saved = await saveVersion(draft, composer, basedOn, basis, quote, schedule);
    const gone = goneWhileSavingRef.current.delete(composer);
    if (!saved) savingRef.current.delete(composer);
    if (id !== null) {
      if (saved) forgetKept(id, (entry) => before.includes(entry) || sameWords(entry.draft, draft));
      else if (gone) {
        setKeptDrafts((current) => ({
          ...current,
          [id]: [...(current[id] ?? []).filter((entry) => entry.composer !== composer), { draft, composer, why: null }],
        }));
      }
    }
    return saved;
  };

  // A composer the proposal moved on from (a version saved elsewhere, a send
  // or a withdrawal, words left when another proposal was opened): its words,
  // if any, are kept to copy with why, and said. Its own save keeps or saves
  // them instead. Replaced as its own refused save said it would be, its words
  // are kept as that refusal left them, which the refusal explains; any other
  // failure on screen belongs to a composer now gone and is put away.
  const onComposerGone = (composer: number, draft: ComposerDraft | null, why: string): boolean => {
    const id = proposal?.id ?? null;
    if (id === null) return false;
    const step = stepClosedRef.current;
    const byStep = step !== null && step.id === id && step.status === proposal?.status;
    if (byStep) stepClosedRef.current = null;
    if (savingRef.current.has(composer)) {
      // Should that save be refused, the words it sent are kept then.
      if (draft !== null) goneWhileSavingRef.current.add(composer);
      return false;
    }
    const ownRefusal = failure?.where === "version" && failure.composer === composer && failure.moved === true;
    if (failure?.where === "version" && !ownRefusal) setFailure(id, null);
    if (draft === null) return false;
    // Its own refusal explains itself, so the words it kept need no reason.
    const entry = { draft, composer, why: ownRefusal ? null : why };
    setKeptDrafts((current) => ({ ...current, [id]: [...(current[id] ?? []).filter((other) => other.composer !== composer), entry] }));
    if (!ownRefusal) setKeptNote(say(byStep ? "What you wrote is kept here to copy." : `${why} What you wrote is kept here to copy.`));
    return true;
  };

  // Starting again puts the words aside to copy, rather than throwing them
  // away: one more step clears them for good. Starting from a template does
  // the same, and says so.
  const onStartAgain = (composer: number, draft: ComposerDraft, fromVersion: number | null, reason?: string): void => {
    const id = proposal?.id ?? null;
    if (id === null) return;
    const why = reason ?? startedAgainWords(fromVersion);
    setKeptDrafts((current) => ({
      ...current,
      [id]: [...(current[id] ?? []).filter((entry) => entry.composer !== composer), { draft, composer, why }],
    }));
    if (failure?.where === "version") setFailure(id, null);
    rememberDraft(person, id, null);
    setKeptNote(say(`${why} What you wrote is kept here to copy.`));
  };

  const onDiscardKept = (composer: number): void => {
    if (openId === null) return;
    forgetKept(openId, (entry) => entry.composer === composer);
    panelHeadingRef.current?.focus({ preventScroll: true });
  };

  const onReply = (body: string): Promise<boolean> => attempt("reply", "reply", async (id) => {
    const claim = findUnsupportedProposalClaim(body);
    if (claim !== null) {
      throw new RefusedHere(`The reply says "${claim}", a certainty the venue cannot show a client. Reword it and post again.`);
    }
    const words = body.trim();
    // The conversation as it stood at the press, so a reply read back can be
    // told from one posted before; trusted only if it was read.
    const known = comments.status === "ready" ? new Set((comments.value ?? []).map((row) => row.id)) : null;
    try {
      await postProposalComment(id, words);
    } catch (error: unknown) {
      if (!mayHaveLanded(error)) throw error;
      // The answer was lost, so it is not known whether the reply posted, and
      // the API takes no key to answer a repeat with: the conversation is read
      // again, with the reply held, before anything is offered again.
      const rows = await getProposalComments(id).catch(() => null);
      setReads((current) => ({ ...current, comments: current.comments + 1 }));
      if (rows === null) throw new RefusedHere(REPLY_UNCONFIRMED_UNREAD, "unread");
      const arrived = known !== null && rows.some((row) => !known.has(row.id) && row.authorType === "staff" && row.body === words);
      if (arrived) return "The reply is posted.";
      throw known === null ? new RefusedHere(REPLY_UNCONFIRMED_UNREAD, "unread") : new RefusedHere(REPLY_UNCONFIRMED_ABSENT, "absent");
    }
    setReads((current) => ({ ...current, comments: current.comments + 1 }));
    return "The reply is posted.";
  });

  // Leaves the client's own layout out of the versions saved from now, or puts
  // it back (A10), only while the proposal stands where this screen shows it.
  // Its answer is shown at once; the proposal and the ledger are read again,
  // and with its layout the check of what the next version takes is made again.
  const onLayout = (change: LayoutChoice["change"]): Promise<boolean> => attempt("layout", "layout", async (id) => {
    const choice = proposal === null ? null : layoutChoice(proposal);
    if (proposal === null || choice?.change !== change) return null;
    const changed = await changeProposalLayout(id, choice.configurationId, proposal.status).catch((error: unknown) => {
      // Whatever the answer, the panel is read again to show the proposal as
      // it is. A refusal changed nothing; with no answer, or a broken one,
      // the change may have been made, so that is not said.
      readAgain(id);
      if (!mayHaveLanded(error)) throw error;
      throw new RefusedHere(LAYOUT_UNCONFIRMED_WORDS, "absent");
    });
    const carried = changed.configurationId !== null;
    applyProposal({ id, configurationId: changed.configurationId, updatedAt: changed.updatedAt,
      layoutRoomName: carried ? choice.room : null, layoutFromEnquiry: carried });
    readAgain(id);
    readList(Math.max(PAGE, rows.length));
    return change === "leave_out"
      ? `Their ${choice.room} layout is left out of the versions you save from now.`
      : `Their ${choice.room} layout goes with the versions you save from now.`;
  });

  // ---------------------------------------------------------------------------
  // The desk
  // ---------------------------------------------------------------------------

  const onDeskKey = (event: KeyboardEvent<HTMLDivElement>): void => {
    // One pressed in a question that stands over the page is the question's own.
    if (event.key !== "Escape" || event.defaultPrevented || openId === null || isEditable(event.target) || !pressedWithin(event)) return;
    event.preventDefault();
    closeProposal();
  };

  const greeting = deskGreeting(nowMs, user?.name ?? null);
  const year = venueYear(nowMs);
  const sentence = proposalsSummary(page?.statusCounts ?? null);
  const total = page?.total ?? null;
  const showSheet = wide || openId === null;

  const panelProps: Omit<ProposalPanelProps, "proposal"> = {
    refreshing,
    waits,
    nowMs,
    navigation: {
      layout: wide ? "wide" : "single",
      canPrevious: openIndex > 0,
      canNext: openIndex >= 0 && openIndex < ordered.length - 1,
      onClose: closeProposal,
      onStep: stepTo,
    },
    headingRef: panelHeadingRef,
    announcement,
    stampKey,
    latest,
    next: nextShown,
    lastCheck: next.value,
    checkRetrying: next.status === "loading" && next.failed,
    // The proposal is read again with it, so the facts agree with what it says.
    onRetryCheck: () => {
      setReads((current) => ({ ...current, next: current.next + 1 }));
      if (openId !== null) readAgain(openId, true);
    },
    memory,
    replyMemory,
    noteMemory,
    nameMemory,
    acceptanceMemory: acceptanceKept,
    keptNote,
    history,
    comments,
    spaces,
    venueVat,
    onRetryVat: () => { setReads((current) => ({ ...current, vat: current.vat + 1 })); },
    usualPayments,
    onRetryUsual: () => { setReads((current) => ({ ...current, usual: current.usual + 1 })); },
    shareUrl: openId === null || proposal === null || closedSinceMade(person, openId, proposal.closedLinks ?? 0) ? null : links[openId] ?? null,
    keptDrafts: openId === null ? [] : keptDrafts[openId] ?? [],
    working,
    pending,
    failure,
    onMakeLink,
    onCloseLinks,
    onTransition,
    onArchiveUnsigned,
    onAnswer,
    onAcceptance,
    onRename,
    onSaveVersion,
    onComposerGone,
    onStartAgain,
    onDiscardKept,
    onReply,
    onLayout,
    onRetryLatest: () => { setReads((current) => ({ ...current, latest: current.latest + 1 })); },
    onRetryHistory: () => { setReads((current) => ({ ...current, history: current.history + 1 })); },
    onRetryComments: () => { setReads((current) => ({ ...current, comments: current.comments + 1 })); },
    onOpenDeal: onOpenDeal ?? null,
    recordsRead: reads.records,
    recordPayment: recordOn !== null && recordOn.id === openId && recordOn.what === "deposit_to_come",
    onRecordPaymentOpened: () => { setRecordOn(null); },
    // Its row says where the deposit stands, and the count above how many are still to come.
    onPaymentsChanged: () => { readList(Math.max(PAGE, rows.length)); },
    recordSignature: recordOn !== null && recordOn.id === openId && recordOn.what === "agreement_unsigned",
    onRecordSignatureOpened: () => { setRecordOn(null); },
    // Its row says where the agreement stands, and the count above how many nobody has signed.
    onAgreementChanged: () => { readList(Math.max(PAGE, rows.length)); },
  };

  return (
    <div className={`enq-desk pr-desk${wide ? "" : " enq-desk--single"}`} data-register="ivory" onKeyDown={onDeskKey}>
      {/* What failed on a proposal since left, where the person is now. */}
      {elsewhere.length > 0 && (
        <div ref={elsewhereRef} className="pr-elsewhere" role="alert" data-testid="failed-elsewhere">
          {elsewhere.map(({ id, words }) => (
            <div key={id} className="enq-notice enq-notice--alert">
              <p>{words}</p>
              <div className="enq-actions">
                <button type="button" className="enq-button" onClick={() => { openProposal(id, true); }}>Open it</button>
                <button type="button" className="enq-button" onClick={() => { putAway(id); }}>Close</button>
              </div>
            </div>
          ))}
        </div>
      )}
      <div className="pr-spread">
        {showSheet && (
          <section className="enq-sheet" aria-labelledby={titleId}>
            <header className="enq-head pl-head">
              <p className="enq-greeting">
                <span>{greeting.date}</span>
                <span aria-hidden="true">·</span>
                <span>{greeting.greeting}</span>
              </p>
              <div className="pl-title">
                <h1 id={titleId} ref={deskHeadingRef} tabIndex={-1}>Proposals</h1>
                <button type="button" className="enq-quiet pl-new" aria-expanded={creating} onClick={() => { setCreating((open) => !open); }}>
                  <Plus size={16} aria-hidden="true" /> New proposal
                </button>
              </div>
              {sentence !== null && <SummarySentence parts={sentence} />}
            </header>

            {creating && (
              <NewProposal venueId={user?.venueId ?? null} person={person} onCancel={() => { setCreating(false); }}
                onCreated={(id) => { setCreating(false); readList(Math.max(PAGE, rows.length + 1)); openProposal(id, true); }} />
            )}

            <ProposalsStages filter={filter} counts={page?.statusCounts ?? null} depositsToCome={page?.depositsToCome ?? null}
              agreementsUnsigned={page?.agreementsUnsigned ?? null} onFilter={showOnly} />

            {list.status === "loading" && <ActivityStatus className="enq-sheet__activity">Reading the proposals…</ActivityStatus>}
            {list.status === "ready" && listReading === "said" && <ActivityStatus className="enq-sheet__activity">Reading the proposals again…</ActivityStatus>}
            {list.status === "error" && (
              <div className="enq-notice enq-notice--alert" role="alert" data-testid="proposal-list-error">
                <p>{list.previous === null ? "The proposals could not be read." : "The proposals could not be read again. This is how they last stood."}</p>
                <button type="button" className="enq-button" disabled={listReading === "said"} onClick={() => { readList(Math.max(PAGE, rows.length)); }}>Try again</button>
              </div>
            )}
            {list.status === "ready" && rows.length === 0 && (
              <div className="enq-empty">
                <h2>{emptyFilterWords(filter).title}</h2>
                <p>{emptyFilterWords(filter).hint}</p>
              </div>
            )}

            <ProposalsLedger rows={rows} selectedId={openId} nowMs={nowMs} year={year} onOpen={(row) => {
              const opens = filter === "agreement_unsigned" ? awaitsSignature(row) : filter === "deposit_to_come" && awaitsRecord(row);
              setRecordOn(opens && isMissingFilter(filter) ? { id: row.id, what: filter } : null);
              openProposal(row.id, true);
            }} />

            {total !== null && total > rows.length && list.status === "ready" && (
              <div className="enq-more" data-testid="proposals-more">
                <p className="enq-next__hint">Showing {rows.length.toLocaleString("en-GB")} of {total.toLocaleString("en-GB")}.</p>
                <button type="button" className="enq-button" onClick={loadMore} disabled={loadingMore || listReading === "said"} aria-busy={loadingMore}>
                  {loadingMore && <ActivityIndicator size={18} />}
                  {loadingMore ? "Reading more…" : `Show more (${(total - rows.length).toLocaleString("en-GB")} more)`}
                </button>
                {moreFailed && <p className="enq-confirm__error" role="alert">The next proposals could not be read. Those shown are as they were.</p>}
              </div>
            )}
          </section>
        )}

        {proposal !== null ? (
          <ProposalPanel key={proposal.id} proposal={proposal} {...panelProps} />
        ) : detail.status !== "idle" ? (
          <section className="enq-panel pr-panel" data-register="forest" aria-label="Proposal" aria-busy={detail.status === "loading"}>
            <div className="enq-panel__body">
              <div className="enq-panel__bar">
                <span />
                <button type="button" className="enq-close" onClick={closeProposal} aria-label="Close proposal"><X size={18} aria-hidden="true" /></button>
              </div>
              {detail.status === "loading" && <ActivityStatus variant="panel">Opening the proposal…</ActivityStatus>}
              {detail.status === "missing" && (
                <p className="enq-next__hint" role="alert" data-testid="proposal-link-failure">This proposal is not here any more. It may have been removed.</p>
              )}
              {detail.status === "error" && (
                <>
                  <p className="enq-next__hint" role="alert" data-testid="proposal-link-failure">{notReadWords(detail.failure, "The proposal could not be opened.")}</p>
                  <div className="enq-actions">
                    <button type="button" className="enq-quiet" onClick={() => { setTarget((current) => current === null ? null : { ...current, read: current.read + 1, quietly: false }); }}>
                      Try again
                    </button>
                  </div>
                </>
              )}
            </div>
          </section>
        ) : wide ? (
          <section className="enq-panel enq-panel--rest pr-panel" data-register="forest" aria-label="No proposal open">
            <div className="enq-panel__body">
              <p className="enq-eyebrow">Proposals</p>
              <p className="pr-rest">Open a proposal to write its next version, send it, and read what the client said.</p>
            </div>
          </section>
        ) : null}
      </div>
    </div>
  );
}

/** What the desk puts in words of its own: a refusal made before anything was
 *  sent, or, once an answer was lost, what looking for it showed: that it is
 *  not there, that it could not be read either, or that the proposal has
 *  moved on since. `madeLinks`: said of a link made since, with how many had
 *  been made by then. */
class RefusedHere extends Error {
  constructor(message: string, readonly known: "refused" | "absent" | "unread" | "moved" = "refused", readonly madeLinks?: number) {
    super(message);
  }
}

/** The record without one of its entries, and the same record if it had none. */
function without<T>(record: Readonly<Record<string, T>>, id: string): Readonly<Record<string, T>> {
  if (!(id in record)) return record;
  return Object.fromEntries(Object.entries(record).filter(([key]) => key !== id));
}

/** The list from its start, with as many rows as were on screen: the API
 *  gives a hundred at a time, so a longer list is read a hundred at a time. */
async function readRows(about: ReturnType<typeof filterQuery>, keep: number, wanted: () => boolean):
  Promise<{ readonly page: ProposalDeskPage; readonly rows: readonly DeskProposal[] }> {
  const page = await listProposalDesk({ limit: Math.min(MOST_AT_ONCE, Math.max(PAGE, keep)), offset: 0, ...about });
  // An API that does not count the agreements does not list them by themselves
  // either: every proposal it answers with is not a list of those unsigned.
  if (about.agreement !== undefined && page.agreementsUnsigned === null) throw new Error("the agreements not signed are not listed by this API");
  const rows = [...page.rows];
  let last = page;
  let read = page.rows.length;
  while (wanted() && last.rows.length > 0 && read < keep && read < last.total) {
    last = await listProposalDesk({ limit: Math.min(MOST_AT_ONCE, keep - read), offset: read, ...about });
    read += last.rows.length;
    // One that moved up the list between two reads is listed once.
    for (const row of last.rows) if (!rows.some((listed) => listed.id === row.id)) rows.push(row);
  }
  return { page: last, rows };
}

/** The version's quote, made on the API for its exact totals. A price-list
 *  entry removed since a line was added from it is no reason to refuse the
 *  line: it goes as typed. */
async function quoteFor(proposal: DeskProposal, { lines, vat }: Pick<ComposedQuote, "lines" | "vat">): Promise<StaffQuoteWithItems> {
  const make = (lineItems: readonly QuoteLineRead[]): Promise<StaffQuoteWithItems> => createQuote({
    venueId: proposal.venueId, opportunityId: proposal.opportunityId, proposalId: proposal.id,
    name: quoteName(proposal.title), currency: "GBP", lineItems: [...lineItems], ...(vat === undefined ? {} : { vat }),
  });
  return make(lines).catch((error: unknown) => {
    const listed = lines.some((line) => line.pricingRuleId !== undefined);
    if (!listed || !(error instanceof ApiError) || error.status !== 404) throw error;
    return make(lines.map(({ pricingRuleId: _gone, ...line }) => line));
  });
}

// ---------------------------------------------------------------------------
// A new proposal, started in the sheet
// ---------------------------------------------------------------------------

const START_ABSENT = "We could not confirm whether the proposal was started. Your drafts, read again just now, do not show it, so you can press it again.";
const START_UNREAD = "We could not confirm whether the proposal was started, and your drafts could not be read. Look under Drafts before starting it again.";

/** A proposal started without an answer coming back, looked for among the
 *  newest drafts: this person's, of this name, with nothing written in it and
 *  no deal behind it. Null when it is not there. */
async function startedDraft(person: string, title: string): Promise<string | null> {
  const drafts = await listProposalDesk({ limit: MOST_AT_ONCE, offset: 0, group: "drafts" });
  return drafts.rows.find((row) => row.title === title && row.currentVersion === 0 && row.createdBy === person
    && row.opportunityId === null && row.enquiryId === null)?.id ?? null;
}

interface NewProposalProps {
  readonly venueId: string | null;
  readonly person: string;
  readonly onCancel: () => void;
  readonly onCreated: (id: string) => void;
}

function NewProposal({ venueId, person, onCancel, onCreated }: NewProposalProps): ReactElement {
  const headingId = useId();
  const [title, setTitle] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = (): void => {
    const name = title.trim();
    if (venueId === null || name === "" || saving) return;
    setSaving(true);
    setError(null);
    createProposal({ venueId, title: name })
      .then((created) => { onCreated(created.id); })
      .catch(async (refused: unknown) => {
        if (!mayHaveLanded(refused)) {
          setError("The proposal was not started. Check the title and try again.");
          return;
        }
        const found = await startedDraft(person, name).catch(() => undefined);
        if (typeof found === "string") onCreated(found);
        else setError(found === null ? START_ABSENT : START_UNREAD);
      })
      .finally(() => { setSaving(false); });
  };

  if (venueId === null) {
    return (
      <div className="pl-new-deal" role="group" aria-labelledby={headingId}>
        <h2 id={headingId}>New proposal</h2>
        <p className="enq-next__hint">Your account is not linked to a venue, so a proposal cannot be started here.</p>
      </div>
    );
  }

  return (
    <form className="pl-new-deal" aria-labelledby={headingId} onSubmit={(event) => { event.preventDefault(); submit(); }}>
      <h2 id={headingId}>New proposal</h2>
      <p className="enq-next__hint">A proposal made from a deal in the pipeline brings its client, date and guests with it, and their layout when their enquiry has one.</p>
      <label className="pr-field">
        <span>What it is</span>
        <input data-testid="create-title" value={title} maxLength={MAX_PROPOSAL_TITLE_LENGTH} placeholder="Autumn gala in the Grand Hall" disabled={saving}
          onChange={(event) => { setTitle(event.target.value); }} />
      </label>
      {error !== null && <p className="enq-confirm__error" role="alert" data-testid="create-error">{error}</p>}
      <div className="enq-actions">
        <button type="submit" className="enq-cta" data-testid="create-submit" disabled={saving || title.trim() === ""} aria-busy={saving}>
          {saving && <ActivityIndicator size={18} />}
          {saving ? "Starting…" : "Start the proposal"}
        </button>
        <button type="button" className="enq-quiet" disabled={saving} onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}
