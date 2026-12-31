import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactElement } from "react";
import { Phone } from "lucide-react";
import { dayBoardRequestPath, type LoggedCall, type RecordFirstResponseResult, type SentEnquiryReply } from "@omnitwin/types";
import * as enquiriesApi from "../../api/enquiries.js";
import type {
  Enquiry, EnquiryListOrder, EnquiryListQuery, EnquiryStageCounts, StatusHistoryEntry,
} from "../../api/enquiries.js";
import { ApiError } from "../../api/client.js";
import { createOpportunityFromEnquiry, writeProposalFromEnquiry } from "../../api/crm.js";
import { useMediaQuery } from "../../hooks/use-media-query.js";
import { useAuthStore } from "../../stores/auth-store.js";
import { useToastStore } from "../../stores/toast-store.js";
import { saveMayHaveLanded } from "../../lib/may-have-landed.js";
import { ActivityIndicator, ActivityStatus } from "../shared/Activity.js";
import { answerUnknown } from "./answer-unknown.js";
import { amendWords, keepWords, recallWords, useUnsavedRecords } from "./desk-words.js";
import {
  appendEnquiryPage, describeEnquiryCount, ENQUIRY_PAGE_SIZE, firstPageWindow, hasMoreEnquiries,
  nextPageWindow, withoutListedEnquiry, type ListedEnquiries,
} from "./enquiry-list-paging.js";
import { NotSavedYet } from "./NotSavedYet.js";
import { asAnotherCall, callTitle, keptCallsSaid, loggedSaid } from "./enquiries/call-draft.js";
import { CallIntake } from "./enquiries/CallIntake.js";
import { EnquiryStages } from "./enquiries/EnquiryStages.js";
import { EnquiryLedger, enquiryName, type LedgerStamp } from "./enquiries/EnquiryLedger.js";
import { decisionOf, EnquiryPanel, isOver, type ConfirmTarget, type PanelDiary, type PanelReply, type TransitionTarget } from "./enquiries/EnquiryPanel.js";
import { EnquiryOverview } from "./enquiries/EnquiryOverview.js";
import { approveUnread, enquiryStanding } from "./enquiries/enquiry-standing.js";
import { letterDayState, readLetterDay } from "./enquiries/letter-day.js";
import { waitForEmail } from "./enquiries/email-later.js";
import { decidedSaid, decisionLeftSaid, replyLeftSaid } from "./enquiries/letters-said.js";
import { useEnquiryDay } from "./enquiries/use-enquiry-day.js";
import { useVenueRooms } from "./enquiries/use-venue-rooms.js";
import { formatWallTime } from "../../pages/diary/lib/board-time.js";
import { dayAnswer } from "../../pages/diary/lib/day-answer.js";
import { canHoldDateFor, diaryHoldHref, holdRefusal } from "../../pages/diary/lib/enquiry-link.js";
import {
  agreementsNotSigned, clientWrote, depositsNotOnRecord, deskGreeting, deskSummary, enquiryAddress, numbersToPassOn, requestKind, requestsWaiting, stageLabel, type DeskFilter,
} from "./enquiries/enquiry-desk-format.js";
import { noteRecord } from "./enquiries/decision-note.js";
import { pendingFocusReady, type PendingFocus } from "./enquiries/desk-focus.js";
import { fresher, landPage, REREAD_LIMIT, rereadLimit, rereadList } from "./enquiries/enquiry-landing.js";
import { keyboardInUse } from "./enquiries/keyboard-in-use.js";
import { arrivalOf, enquiryMovedOn, markUnanswered, notWrittenElsewhere, notWrittenSaid, proposalReadySaid } from "./enquiries/write-proposal.js";
import type { ProposalArrival } from "./proposals/start-from-enquiry.js";
import { replyAlarmSummary, untoldSummary } from "./enquiries/reply-format.js";
import { useAgreementsUnsigned } from "./enquiries/use-agreements-unsigned.js";
import { useDepositsToCome } from "./enquiries/use-deposits-to-come.js";
import { useNextSheets } from "./enquiries/use-next-sheets.js";
import { ReadyToConfirm } from "./enquiries/ReadyToConfirm.js";
import { useNumbersToPassOn } from "./enquiries/use-numbers-to-pass-on.js";
import { useRequestsWaiting } from "./enquiries/use-requests-waiting.js";
import { guestNumbersHref } from "../shared/guest-numbers/guest-numbers-link.js";
import { WhatWaits, type WaitingItem } from "./enquiries/WhatWaits.js";
import { useReplyAlarm } from "./enquiries/use-reply-alarm.js";
import "./enquiries/EnquiriesDesk.css";

// ---------------------------------------------------------------------------
// EnquiriesView — the staff enquiries desk.
//
// The sheet lists enquiries newest first under the pipeline counts, which are
// also the filters; the decision panel beside it holds the open enquiry, so
// the list keeps its place while staff work through it. Below 1180px the two
// take turns, as the list and detail always did.
//
// Newest first by creation date. Whether staff would rather see the most
// recently active enquiries first is Blake's call; that order would need an
// `updated_desc` option (and index) in the API, which offers only
// `created_desc` and the default least-recently-updated order.
// ---------------------------------------------------------------------------

const LIST_ORDER: EnquiryListOrder = "created_desc";
const WIDE_DESK = "(min-width: 1180px)";
/** A Diary answer older than this says when it was read. */
const DIARY_STALE_MS = 2 * 60_000;
/** Coming back to the desk reads its list and counts again once they are older
 *  than this: never on a short timer, for the reason use-reply-alarm.ts gives. */
const DESK_FRESH_MS = 5 * 60_000;

/** The list for one load of one stage filter. */
interface EnquiryListState extends ListedEnquiries {
  /** Identifies the load; a response for an older one is discarded. */
  readonly generation: number;
  readonly filter: DeskFilter;
  readonly status: "loading" | "ready" | "error";
  /** The order the server confirmed; null when an older API did not say. */
  readonly order: EnquiryListOrder | null;
  readonly loadingMore: boolean;
  readonly moreFailed: boolean;
  /** A later page could not be joined to the listed rows, or the finished
   *  list no longer matches the server's total. */
  readonly interrupted: boolean;
}

const UNLOADED_LIST: EnquiryListState = {
  generation: 0, filter: "all", status: "loading", rows: [], nextOffset: 0, total: 0,
  order: null, loadingMore: false, moreFailed: false, interrupted: false,
};

interface CountsState {
  readonly status: "loading" | "ready" | "error";
  /** The latest counts; kept while they are refreshed. */
  readonly value: EnquiryStageCounts | null;
  /** When they were read. */
  readonly readAtMs: number | null;
}

interface HistoryState {
  readonly id: string | null;
  readonly entries: readonly StatusHistoryEntry[];
  readonly status: "loading" | "ready" | "error";
}

function listQuery(filter: DeskFilter): EnquiryListQuery {
  return filter === "all" ? { order: LIST_ORDER } : { status: filter, order: LIST_ORDER };
}

type CountedState = (typeof enquiriesApi.COUNTED_ENQUIRY_STATES)[number];

function isCountedState(state: string): state is CountedState {
  return (enquiriesApi.COUNTED_ENQUIRY_STATES as readonly string[]).includes(state);
}

/** A change on its way for one enquiry. */
interface Move {
  readonly to: TransitionTarget;
  /** The status it was decided from. */
  readonly from: string;
  /** It was confirmed first, so its question is what the panel shows. */
  readonly asked: boolean;
}

/** A deal made for an enquiry the person had already moved on from. */
interface ReadyDeal {
  readonly enquiryId: string;
  readonly name: string;
  readonly opportunityId: string;
}

/** A proposal made, or found, in the same way. */
interface ReadyProposal {
  readonly enquiryId: string;
  readonly name: string;
  readonly arrival: ProposalArrival;
}

/** "in review", "approved", "done": where an enquiry is, said in a sentence. */
function stateWords(enquiry: Enquiry): string {
  return stageLabel(enquiry.state, requestKind(enquiry.eventType) !== null).toLowerCase();
}

/** What each move is called where nobody can tell whether it was made. */
const MOVED_WORDS: Readonly<Record<TransitionTarget, string>> = {
  under_review: "put in review", approved: "approved", rejected: "declined", archived: "marked done", submitted: "reopened",
};

/** The counts once one enquiry has moved between stages here, until the
 *  server's own counts replace them. */
function countsAfterMove(counts: EnquiryStageCounts, enquiryId: string, from: string, to: string): EnquiryStageCounts {
  const byState = { ...counts.byState };
  if (isCountedState(from)) byState[from] = Math.max(0, byState[from] - 1);
  if (isCountedState(to)) byState[to] += 1;
  return { ...counts, byState, longestWaiting: counts.longestWaiting?.id === enquiryId ? null : counts.longestWaiting };
}

const ANNOUNCEMENTS: Readonly<Record<string, string>> = {
  under_review: "Now in review.",
  // The desk files only requests: they are marked done, and reopened.
  archived: "Marked done.",
  submitted: "Reopened.",
};

/** Empty-list words for each stage: an empty "New" is a finished job. */
const EMPTY_WORDS: Readonly<Record<DeskFilter, readonly [heading: string, detail: string]>> = {
  submitted: ["Nothing new to answer", "Every new enquiry has had a first look."],
  under_review: ["No decisions waiting", "Nothing is in review."],
  approved: ["No approved enquiries", "Approved enquiries appear here."],
  rejected: ["No declined enquiries", "Declined enquiries appear here."],
  withdrawn: ["No withdrawn enquiries", "Enquiries a client withdraws appear here."],
  all: ["No enquiries yet", "Enquiries from the venue’s website and planner arrive here."],
};

// ---------------------------------------------------------------------------
// Props — punch list #34
//
// `initialSelectedId` is set when the user navigates here from a different
// view (e.g. opening an enquiry from a client on the Clients desk). The component pre-selects
// that enquiry on mount AND fetches it independently via `getEnquiry`, so
// the decision panel renders even when the loaded pages of the current stage
// filter don't include it.
//
// `onDetailClose` is called when the user closes the open enquiry. When
// provided, the parent decides where that goes (e.g. restoring the
// client they came from). When omitted, closing returns to the desk.
// ---------------------------------------------------------------------------

interface EnquiriesViewProps {
  readonly initialSelectedId?: string | null;
  readonly onDetailClose?: () => void;
  /** Whether this actor may turn an enquiry into an opportunity. The API
   *  grants that to the venue's commercial team only, so offering the button
   *  to anyone else was an invitation to a 403. Passed down from the dashboard
   *  rather than re-derived here, so the client keeps ONE definition of who
   *  may reach the commercial surface.
   *
   *  Defaults to FALSE. It is a permission flag, and a permission flag that
   *  defaults to "allowed" fails open: a future mount that forgets to pass it
   *  would silently offer the control to every role. The cost of the safe
   *  default is a missing button on a surface that forgot to ask — a visible
   *  bug. The cost of the unsafe one is a role seeing a control it must not,
   *  which is invisible until someone presses it. */
  readonly canCreateOpportunity?: boolean;
  /** Opens the pipeline on the deal Create opportunity made or found, so the
   *  press lands on it rather than on a notice that it exists. */
  readonly onOpenOpportunity?: (opportunityId: string) => void;
  /** Opens the Proposals desk on the proposal that Write the proposal made
   *  or found, saying which of the two it was. */
  readonly onOpenProposal?: (arrival: ProposalArrival) => void;
  /** Whether this actor works at the venue and so is offered an AI summary
   *  of an enquiry: the general AI drafts are the venue team's, charged to
   *  its AI allowance, and refuse anyone else (T-656). A permission flag, so
   *  it defaults to false for the reason canCreateOpportunity does. */
  readonly canDraftWithAI?: boolean;
  /** Whether this actor writes the Diary, and so may hold a date there for
   *  an enquiry. A permission flag, so it defaults to false for the reason
   *  canCreateOpportunity does. */
  readonly canHoldDate?: boolean;
  /** The venue whose Diary this actor reads (Find's rule, diaryVenueOf):
   *  only that venue's enquiries say where they stand in the Diary. Null,
   *  the default, reads none, for the reason canCreateOpportunity defaults
   *  to false. */
  readonly diaryVenueId?: string | null;
  /** The venue whose enquiries this actor records replies to and reads the
   *  reply-time alarm for (replyVenueOf): the venue's commercial team only.
   *  The same people write down a call there ("Log a call", T-1024). Null,
   *  the default, offers none of it, for the reason canCreateOpportunity
   *  defaults to false. */
  readonly replyVenueId?: string | null;
  /** Where the accepted proposals with no whole deposit on record are listed.
   *  The same commercial team reads them, so it goes with `replyVenueId`; null,
   *  the default, asks for no number and shows no line. */
  readonly depositsHref?: string | null;
  /** Where the accepted proposals whose agreement nobody has signed are
   *  listed: for the same people, and in the same way. */
  readonly agreementsHref?: string | null;
  /** The Day Board, open on the request to answer first: for whoever may answer
   *  one, a part of the same commercial team. Null, the default, asks for no
   *  number and shows no line. */
  readonly requestsHref?: string | null;
  /** The venue whose next approved setup sheets the panel names while nothing
   *  is open (setupSheetsVenueOf): for its own floor. Null, the default, asks
   *  for none and shows none. */
  readonly setupSheetsVenueId?: string | null;
  /** Whether this person passes an event's guest numbers on: whoever works the
   *  venue's floor. False, the default, asks for no number and shows no line. */
  readonly passesNumbersOn?: boolean;
  /** The address asks for a new call (Find's "Log a call"); opened once, then
   *  `onLogCallShown` lets the address forget it. */
  readonly logCallAsked?: boolean | string;
  readonly onLogCallShown?: () => void;
}

export function EnquiriesView({
  initialSelectedId = null,
  onDetailClose,
  canCreateOpportunity = false,
  onOpenOpportunity,
  onOpenProposal,
  canDraftWithAI = false,
  canHoldDate = false,
  diaryVenueId = null,
  replyVenueId = null,
  depositsHref = null,
  agreementsHref = null,
  requestsHref = null,
  setupSheetsVenueId = null,
  passesNumbersOn = false,
  logCallAsked = false,
  onLogCallShown,
}: EnquiriesViewProps = {}): ReactElement {
  const wide = useMediaQuery(WIDE_DESK);
  const titleId = useId();
  const [list, setList] = useState<EnquiryListState>(UNLOADED_LIST);
  const [statusFilter, setStatusFilter] = useState<DeskFilter>("all");
  const [reloadCount, setReloadCount] = useState(0);
  const generationRef = useRef(0);
  const loadMoreRef = useRef<AbortController | null>(null);
  const [counts, setCounts] = useState<CountsState>({ status: "loading", value: null, readAtMs: null });
  const [countsVersion, setCountsVersion] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(initialSelectedId);
  // The enquiry the panel shows: the opened row, or the independent fetch
  // for the cross-view pre-selection case. It survives the list dropping the
  // row after a status change.
  const [openedEnquiry, setOpenedEnquiry] = useState<Enquiry | null>(null);
  const [preselectionLoading, setPreselectionLoading] = useState(initialSelectedId !== null);
  const [history, setHistory] = useState<HistoryState>({ id: null, entries: [], status: "ready" });
  const [historyVersion, setHistoryVersion] = useState(0);
  const [confirming, setConfirming] = useState<ConfirmTarget | null>(null);
  // The status the enquiry showed when its confirmation was opened: the one
  // the person decided from, whatever a read landing meanwhile shows.
  const confirmFromRef = useRef<string | null>(null);
  // Changes on their way, each for its own enquiry: one that is slow never
  // stands in the way of the next enquiry opened.
  const [moves, setMoves] = useState<ReadonlyMap<string, Move>>(new Map());
  const saving = selectedId === null ? null : moves.get(selectedId)?.to ?? null;
  const [failure, setFailure] = useState<string | null>(null);
  const [stamp, setStamp] = useState<LedgerStamp | null>(null);
  const [announcement, setAnnouncement] = useState<string | null>(null);
  const [moved, setMoved] = useState(0);
  // The enquiries whose deal is being made, and deals made since for an
  // enquiry the person had moved on from: said here, never opened over them.
  const [creating, setCreating] = useState<ReadonlySet<string>>(new Set());
  const [ready, setReady] = useState<readonly ReadyDeal[]>([]);
  // Said beside the button that failed, for the enquiry it failed on.
  const [opportunityFailure, setOpportunityFailure] = useState<{ readonly enquiryId: string; readonly message: string } | null>(null);
  // The same three, for the proposals: being made, made since, and not made.
  const [writing, setWriting] = useState<ReadonlySet<string>>(new Set());
  const [readyProposals, setReadyProposals] = useState<readonly ReadyProposal[]>([]);
  const [proposalFailure, setProposalFailure] = useState<{ readonly enquiryId: string; readonly message: string } | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const deskRef = useRef<HTMLDivElement>(null);
  const sheetHeadingRef = useRef<HTMLHeadingElement>(null);
  const panelHeadingRef = useRef<HTMLHeadingElement>(null);
  const logCallRef = useRef<HTMLButtonElement>(null);
  const selectedIdRef = useRef(selectedId);
  // Where the open enquiry sat in the list, so "next" still means the row
  // after it once a status change has taken it out of the filter.
  const [openedIndex, setOpenedIndex] = useState(-1);
  const pendingFocusRef = useRef<PendingFocus | null>(initialSelectedId === null ? null : { kind: "panel", id: initialSelectedId });
  const addToast = useToastStore((s) => s.addToast);
  const userName = useAuthStore((s) => s.user?.name ?? null);
  const viewerId = useAuthStore((s) => s.user?.id ?? null);
  // The reply-time alarm, read again after every change made here.
  const [alarmVersion, setAlarmVersion] = useState(0);
  const replyAlarm = useReplyAlarm(replyVenueId, alarmVersion);
  const depositsToCome = useDepositsToCome(depositsHref === null ? null : replyVenueId);
  const agreementsUnsigned = useAgreementsUnsigned(agreementsHref === null ? null : replyVenueId);
  const requestsToAnswer = useRequestsWaiting(requestsHref === null ? null : replyVenueId);
  // The panel stands beside the list on a wide screen only; without it they are not asked for.
  const nextSheets = useNextSheets(wide ? setupSheetsVenueId : null);
  const numbersAhead = useNumbersToPassOn(passesNumbersOn ? replyVenueId : null);
  const requestsCount = requestsToAnswer?.count ?? 0;
  const clientSaid = requestsToAnswer?.wrote ?? null;
  // What waits on other desks, in the order the first screen says it.
  const waiting: readonly (WaitingItem | null)[] = [
    // What a client wrote with nobody to hear it is one of those counted: alone,
    // it says so itself.
    requestsHref === null || clientSaid === null ? null
      : { key: "client-wrote", words: clientWrote(clientSaid), leads: "open it on the Day Board", href: dayBoardRequestPath(clientSaid.requestId), quotes: true },
    requestsHref === null || requestsCount === 0 || (requestsCount === 1 && clientSaid !== null) ? null
      : { key: "requests-waiting", words: requestsWaiting(requestsCount), leads: requestsCount === 1 ? "open it on the Day Board" : "open the first on the Day Board", href: requestsHref },
    agreementsHref === null || agreementsUnsigned === null || agreementsUnsigned === 0 ? null
      : { key: "agreements-not-signed", words: agreementsNotSigned(agreementsUnsigned), leads: "show them on the Proposals desk", href: agreementsHref },
    depositsHref === null || depositsToCome === null || depositsToCome === 0 ? null
      : { key: "deposits-not-on-record", words: depositsNotOnRecord(depositsToCome), leads: "show them on the Proposals desk", href: depositsHref },
    // Last: nobody outside the house waits for it, and it has until the event's day.
    !passesNumbersOn || numbersAhead === null || numbersAhead.soonest === null ? null
      : { key: "numbers-to-pass-on", words: numbersToPassOn(numbersAhead.events), leads: numbersAhead.events === 1 ? "open it at its guest numbers" : "open the soonest at its guest numbers", href: guestNumbersHref(numbersAhead.soonest) },
  ];
  const [openingId, setOpeningId] = useState<string | null>(null);
  // The read an enquiry named outside the list waits on ("Open the longest
  // unanswered", a note not saved); opening anything else, or leaving the
  // desk, cancels it, so a late answer never takes the panel.
  const flaggedReadRef = useRef<AbortController | null>(null);
  useEffect(() => () => { flaggedReadRef.current?.abort(); }, []);

  useEffect(() => { selectedIdRef.current = selectedId; }, [selectedId]);
  // Whether the desk is still on screen: an answer that lands after the person
  // has left it is told by a notice, and never brings them back.
  const shownRef = useRef(true);
  useEffect(() => {
    shownRef.current = true;
    return () => { shownRef.current = false; };
  }, []);
  // What an answer landing later must see as it is then, not as it was when asked.
  const openedRef = useRef(openedEnquiry);
  const confirmingRef = useRef(confirming);
  const movesRef = useRef(moves);
  const openOpportunityRef = useRef(onOpenOpportunity);
  const openProposalRef = useRef(onOpenProposal);
  useEffect(() => {
    openedRef.current = openedEnquiry;
    confirmingRef.current = confirming;
    movesRef.current = moves;
    openOpportunityRef.current = onOpenOpportunity;
    openProposalRef.current = onOpenProposal;
  });
  // The newest copy of every enquiry changed or read by itself here.
  const knownRef = useRef(new Map<string, Enquiry>());
  const listReadMsRef = useRef(Date.now());
  const notes = useUnsavedRecords("decision").filter(({ words }) => !words.sending && words.enquiryId !== selectedId);
  const notSaved = [...new Map(notes.map(({ words }) => [words.enquiryId, words.title]))];
  const repliesNotSent = useUnsavedRecords("reply").filter(({ words }) => words.step === null && words.enquiryId !== selectedId);
  // The call being written down in the panel's place, by its key (T-1024), and
  // the others written and not logged yet.
  const [callId, setCallId] = useState<string | null>(null);
  const callsKept = useUnsavedRecords("call");
  const callsNotLogged = callsKept.filter(({ record, words }) => !words.sending && record !== callId && words.venueId === replyVenueId);
  // Calls that were on their way when the desk was come back to. Each is
  // answered at the desk it was sent from, which has gone, so what is listed
  // here is read again once it has been.
  const [sentBefore, setSentBefore] = useState(() => callsKept.filter(({ words }) => words.sending).map(({ record }) => record));
  useEffect(() => {
    const onTheirWay = sentBefore.filter((sent) => callsKept.some(({ record, words }) => record === sent && words.sending));
    if (onTheirWay.length === sentBefore.length) return;
    setSentBefore(onTheirWay);
    setReloadCount((count) => count + 1);
    setAlarmVersion((version) => version + 1);
  }, [callsKept, sentBefore]);

  // A page of the list holds the open enquiry too: when a colleague has moved
  // it on, the panel and what it offers follow, and a question no longer worth
  // asking is put away with the reason.
  const landRows = useCallback((page: enquiriesApi.EnquiryPage, filter: DeskFilter): enquiriesApi.EnquiryPage => {
    const landed = landPage(page, filter, knownRef.current);
    const held = openedRef.current;
    const row = held === null ? undefined : page.rows.find((one) => one.id === held.id);
    if (held === null || row === undefined) return landed;
    // Read before a change made here: no news. The refs above follow a moment after the page is drawn, so a list landing
    // in between would find the enquiry as it was, and put it back.
    const known = knownRef.current.get(row.id);
    if (known !== undefined && Date.parse(row.updatedAt) < Date.parse(known.updatedAt)) return landed;
    const next = fresher(held, row);
    if (next === held) return landed;
    setOpenedEnquiry(next);
    if (next.state === held.state) return landed;
    setHistoryVersion((version) => version + 1);
    if (movesRef.current.has(next.id) || selectedIdRef.current !== next.id) return landed;
    if (confirmingRef.current === null) setAnnouncement(`It is ${stateWords(next)} now.`);
    else {
      setConfirming(null);
      setFailure(`This ${requestKind(next.eventType) === null ? "enquiry" : "request"} was moved on while you were deciding. It is ${stateWords(next)} now.`);
      if (!keyboardInUse(deskRef.current)) pendingFocusRef.current = { kind: "panel", id: next.id };
    }
    return landed;
  }, []);

  // "2 hours ago" stays true while the desk is open all day.
  useEffect(() => {
    const timer = window.setInterval(() => { setNowMs(Date.now()); }, 60_000);
    return () => { window.clearInterval(timer); };
  }, []);

  // A filter change or reload starts a new list: its first page, and any
  // in-flight first page or "show more" of the previous list, is aborted
  // and could not land anyway because its generation no longer matches.
  useEffect(() => {
    generationRef.current += 1;
    const generation = generationRef.current;
    const controller = new AbortController();
    setList((previous) => ({
      ...UNLOADED_LIST,
      generation,
      filter: statusFilter,
      // A reload keeps the filter's rows visible until the new page lands.
      rows: previous.filter === statusFilter ? previous.rows : [],
    }));
    void enquiriesApi.listEnquiryPage({ ...listQuery(statusFilter), ...firstPageWindow() }, controller.signal)
      .then((read) => {
        if (controller.signal.aborted) return;
        listReadMsRef.current = Date.now();
        const page = landRows(read, statusFilter);
        setList((previous) => previous.generation !== generation ? previous : {
          ...previous, status: "ready", rows: page.rows, nextOffset: page.offset + page.rows.length,
          total: page.total, order: page.order,
        });
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setList((previous) => previous.generation !== generation ? previous : { ...previous, status: "error" });
        addToast("Failed to load enquiries", "error");
      });
    return () => {
      controller.abort();
      loadMoreRef.current?.abort();
      loadMoreRef.current = null;
    };
  }, [statusFilter, reloadCount, addToast, landRows]);

  // The pipeline counts, refreshed after every change made here.
  useEffect(() => {
    const controller = new AbortController();
    setCounts((previous) => ({ ...previous, status: "loading" }));
    void enquiriesApi.countEnquiryStages(controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setCounts({ status: "ready", value, readAtMs: Date.now() });
      })
      .catch(() => {
        if (!controller.signal.aborted) setCounts((previous) => ({ ...previous, status: "error" }));
      });
    return () => { controller.abort(); };
  }, [countsVersion, reloadCount]);

  const showMore = useCallback((): void => {
    if (list.status !== "ready" || list.loadingMore || !hasMoreEnquiries(list)) return;
    const { generation, filter } = list;
    loadMoreRef.current?.abort();
    const controller = new AbortController();
    loadMoreRef.current = controller;
    setList((previous) => previous.generation !== generation ? previous
      : { ...previous, loadingMore: true, moreFailed: false });
    void enquiriesApi.listEnquiryPage({ ...listQuery(filter), ...nextPageWindow(list) }, controller.signal)
      .then((read) => {
        if (controller.signal.aborted) return;
        const page = landRows(read, filter);
        setList((previous) => {
          if (previous.generation !== generation) return previous;
          const appended = appendEnquiryPage(previous, page);
          // A page in another order (an API redeployed mid-list) cannot be
          // joined either, and a finished list must hold what the total says.
          const finishedAdrift = !hasMoreEnquiries(appended) && appended.rows.length !== appended.total;
          return {
            ...previous, rows: appended.rows, nextOffset: appended.nextOffset, total: appended.total,
            loadingMore: false,
            interrupted: previous.interrupted || !appended.continuous || page.order !== previous.order || finishedAdrift,
          };
        });
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setList((previous) => previous.generation !== generation ? previous
          : { ...previous, loadingMore: false, moreFailed: true });
      })
      .finally(() => {
        if (loadMoreRef.current === controller) loadMoreRef.current = null;
      });
  }, [list, landRows]);

  // Working through a stage empties its listed rows; when more wait on the
  // server, they follow without another click.
  const listRanDry = list.status === "ready" && list.rows.length === 0 && hasMoreEnquiries(list)
    && !list.loadingMore && !list.moreFailed;
  useEffect(() => {
    if (listRanDry) showMore();
  }, [listRanDry, showMore]);

  const reloadList = (): void => {
    setReloadCount((count) => count + 1);
    setAlarmVersion((version) => version + 1);
  };

  // Read again without a word when the desk is looked at after a while, and
  // along with the reply alarm's own reads: the rows stay on screen until the
  // new ones land, and stay if none do.
  const listRef = useRef(list);
  useEffect(() => { listRef.current = list; });
  const quietRef = useRef<AbortController | null>(null);
  useEffect(() => () => { quietRef.current?.abort(); }, [statusFilter, reloadCount]);
  const readNow = useCallback((): void => {
    const held = listRef.current;
    if (held.status === "loading" || held.loadingMore) return;
    listReadMsRef.current = Date.now();
    if (held.status === "error") {
      // Reads the counts again too.
      setReloadCount((count) => count + 1);
      return;
    }
    setCountsVersion((version) => version + 1);
    quietRef.current?.abort();
    const controller = new AbortController();
    quietRef.current = controller;
    void enquiriesApi.listEnquiryPage({ ...listQuery(held.filter), offset: 0, limit: rereadLimit(held, ENQUIRY_PAGE_SIZE) }, controller.signal)
      .then((read) => {
        if (controller.signal.aborted) return;
        const page = landRows(read, held.filter);
        setList((previous) => {
          if (previous.generation !== held.generation || previous.loadingMore) return previous;
          const { changedBelow, ...reread } = rereadList(previous, page);
          return { ...previous, ...reread, interrupted: changedBelow || (previous.interrupted && previous.nextOffset > REREAD_LIMIT) };
        });
      })
      // The rows on screen stay; coming back again reads again.
      .catch(() => { if (!controller.signal.aborted) listReadMsRef.current = 0; });
  }, [landRows]);
  const readAgain = useCallback((): void => {
    if (Date.now() - listReadMsRef.current >= DESK_FRESH_MS) readNow();
  }, [readNow]);
  useEffect(() => {
    const onVisible = (): void => { if (document.visibilityState === "visible") readAgain(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { document.removeEventListener("visibilitychange", onVisible); };
  }, [readAgain]);
  const { wakes } = replyAlarm;
  useEffect(() => { if (wakes > 0) readAgain(); }, [wakes, readAgain]);

  // When pre-selected via initialSelectedId, fetch the enquiry directly so
  // the panel can render regardless of the active stage filter.
  useEffect(() => {
    if (initialSelectedId === null) {
      setPreselectionLoading(false);
      return;
    }
    const controller = new AbortController();
    setPreselectionLoading(true);
    setSelectedId(initialSelectedId);
    void enquiriesApi.getEnquiry(initialSelectedId, controller.signal)
      .then((enquiry) => {
        if (!controller.signal.aborted) setOpenedEnquiry(fresher(knownRef.current.get(enquiry.id), enquiry));
      })
      .catch(() => {
        if (!controller.signal.aborted) addToast("Failed to load enquiry", "error");
      })
      .finally(() => {
        if (!controller.signal.aborted) setPreselectionLoading(false);
      });
    return () => { controller.abort(); };
  }, [initialSelectedId, addToast]);

  // Prefer the opened enquiry if it matches the selected id; otherwise fall
  // back to the list lookup.
  const selected = (openedEnquiry !== null && openedEnquiry.id === selectedId)
    ? openedEnquiry
    : list.rows.find((e) => e.id === selectedId);

  useEffect(() => {
    if (selectedId === null) {
      setHistory({ id: null, entries: [], status: "ready" });
      return;
    }
    const controller = new AbortController();
    // A refresh after a status change keeps the timeline it is extending.
    setHistory((previous) => previous.id === selectedId
      ? { ...previous, status: "loading" }
      : { id: selectedId, entries: [], status: "loading" });
    void enquiriesApi.getEnquiryHistory(selectedId, controller.signal)
      .then((entries) => {
        if (!controller.signal.aborted) setHistory({ id: selectedId, entries, status: "ready" });
      })
      .catch(() => {
        // An absent timeline does not block enquiry review.
        if (!controller.signal.aborted) setHistory((previous) => ({ ...previous, status: "error" }));
      });
    return () => { controller.abort(); };
  }, [selectedId, historyVersion]);

  // Keyboard focus follows the reader: into the panel when an enquiry opens,
  // back to its row when it closes. A request waits for the render that shows
  // its target (desk-focus.ts explains why).
  useEffect(() => {
    const pending = pendingFocusRef.current;
    if (pending === null || !pendingFocusReady(pending, { shownId: selected?.id ?? null, confirming, calling: callId !== null })) return;
    if (pending.kind === "panel") {
      if (panelHeadingRef.current === null) return;
      pendingFocusRef.current = null;
      // An enquiry that took its time to open leaves the keyboard with what the
      // person has turned to since: Find, or a field.
      if (!keyboardInUse(deskRef.current)) panelHeadingRef.current.focus();
      return;
    }
    pendingFocusRef.current = null;
    if (pending.kind === "log") {
      (logCallRef.current ?? sheetHeadingRef.current)?.focus();
      return;
    }
    if (pending.kind === "action") {
      const action = deskRef.current?.querySelector<HTMLButtonElement>(`button[data-transition="${pending.to}"]`);
      (action ?? panelHeadingRef.current)?.focus();
      return;
    }
    const rows = deskRef.current?.querySelectorAll<HTMLButtonElement>("button[data-enquiry-id]") ?? [];
    const row = [...rows].find((button) => button.dataset.enquiryId === pending.id);
    (row ?? sheetHeadingRef.current)?.focus();
  });

  const { roomOf, venueOf } = useVenueRooms([
    ...list.rows.map((row) => row.venueId),
    ...(selected === undefined ? [] : [selected.venueId]),
    ...(callId === null || replyVenueId === null ? [] : [replyVenueId]),
    ...(counts.value?.longestWaiting === undefined || counts.value.longestWaiting === null ? [] : [counts.value.longestWaiting.venueId]),
  ]);

  // Where the open enquiry stands in the Diary (T-635): read only at the
  // venue whose Diary this person reads, and worded for the panel.
  const day = useEnquiryDay(selected, diaryVenueId);
  const venue = selected === undefined ? undefined : venueOf(selected.venueId);
  const roomsUnread = venue === null;
  // While the venue's own rooms cannot be read, the day's still name the room:
  // nobody is told that it could not be read while that answer is on its way.
  // A day that failed is no longer on its way, however often it is tried again.
  const dayNamesRoom = roomsUnread && selected?.roomChosen !== false;
  const dayRoom = dayNamesRoom ? day.answer?.day?.rooms.find((candidate) => candidate.id === selected?.spaceId) : undefined;
  const dayComing = dayNamesRoom && (day.plan?.day ?? null) !== null && day.answer === null && !day.failed;
  const askedRoom = dayRoom !== undefined ? { name: dayRoom.name, photo: null }
    : selected === undefined || dayComing ? undefined : roomOf(selected);
  const askedName = askedRoom?.name ?? null;
  // Worded from the day and the venue's rooms together.
  const worded = useMemo(() => {
    if (selected === undefined || day.answer === null) return null;
    const { answer } = day;
    const rooms = new Map(venue?.rooms ?? []);
    for (const room of answer.day?.rooms ?? []) rooms.set(room.id, { name: room.name, slug: room.slug });
    return enquiryStanding({
      enquiry: selected,
      day: answer.day === null ? null : {
        rooms: dayAnswer(answer.day.entries, answer.day.rooms, { startMs: answer.day.startMs, endMs: answer.day.endMs }, nowMs),
        startMs: answer.day.startMs,
        endMs: answer.day.endMs,
      },
      own: answer.own,
      rooms,
      published: venue?.published ?? null,
      nowMs,
    });
  }, [selected, day.answer, venue, nowMs]);
  // The rooms' own first moments: words that they would change wait for them,
  // and so does the list, whose order and figures are theirs. An answer that
  // they can add nothing to is shown at once.
  const waitsForRooms = venue === undefined && worded !== null && worded.waitsForRooms;
  const standing = useMemo(() => {
    if (worded === null || waitsForRooms) return null;
    return venue === undefined && worded.figuresUnread ? { ...worded, rooms: [], figuresUnread: false } : worded;
  }, [worded, waitsForRooms, venue]);
  // The same answer, as a letter to them speaks of it.
  const letterDay = useMemo(() => letterDayState(day, standing), [day.status, day.answer, day.plan?.day?.iso, standing]);

  // The panel's polite region says the answer once when a read lands after
  // the enquiry is opened, and again only when a later read, of the day or of
  // the venue's rooms, changes it. An answer kept from before is on screen as
  // the enquiry opens, and is not said until it changes.
  const [diarySaid, setDiarySaid] = useState<string | null>(null);
  const saidRef = useRef<{ readonly id: string; readonly words: string; readonly spoken: boolean; readonly landedAtMs: number; readonly roomsUnread: boolean } | null>(null);
  const openedAtRef = useRef(Date.now());
  const landedAtMs = day.answer?.readAtMs ?? null;
  const standingSaid = standing?.said ?? null;
  useEffect(() => {
    if (selectedId === null || standingSaid === null || landedAtMs === null) return;
    const previous = saidRef.current?.id === selectedId ? saidRef.current : null;
    const landed = previous === null ? landedAtMs >= openedAtRef.current : previous.landedAtMs !== landedAtMs;
    if (previous !== null && !landed && previous.roomsUnread === roomsUnread) return;
    const changed = previous !== null && previous.words !== standingSaid;
    const speaks = changed || (landed && previous?.spoken !== true);
    saidRef.current = { id: selectedId, words: standingSaid, spoken: speaks || previous?.spoken === true, landedAtMs, roomsUnread };
    if (speaks) setDiarySaid(standingSaid);
  }, [selectedId, standingSaid, landedAtMs, roomsUnread]);

  // What Approve says is settled by the first good read of the day after it was
  // pressed, and then changes no more. Until then: what was kept, "Reading", or
  // that the read has failed, which a later one mends. Words that wait for the
  // venue's rooms are settled when those come, and no failure undoes the read.
  const [approveRead, setApproveRead] = useState<{
    readonly enquiryId: string; readonly after: number; readonly read: boolean; readonly said: string | null;
  } | null>(null);
  useEffect(() => {
    if (confirming !== "approved") setApproveRead(null);
  }, [confirming]);
  useEffect(() => {
    if (approveRead === null || approveRead.said !== null || worded === null || selected?.id !== approveRead.enquiryId) return;
    if (!approveRead.read && (day.settled <= approveRead.after || day.failed)) return;
    if (!worded.waitsForRooms) setApproveRead({ ...approveRead, read: true, said: worded.approve });
    else if (!approveRead.read) setApproveRead({ ...approveRead, read: true });
  }, [approveRead, day.settled, day.failed, selected, worded]);

  const panelDiary = ((): PanelDiary | null => {
    if (selected === undefined || day.status === "off") return null;
    const approving = approveRead !== null && approveRead.enquiryId === selected.id ? approveRead : null;
    const approveFailed = approving !== null && !approving.read && day.failed && day.settled > approving.after;
    const unread = day.status === "failed" || approveFailed ? approveUnread(selected, askedName) : null;
    const asked = day.plan?.day ?? null;
    return {
      status: waitsForRooms ? "reading" : day.status,
      reads: waitsForRooms ? "Reading the venue’s rooms…" : "Reading the Diary…",
      standing,
      failed: day.failed,
      failure: asked === null ? "The Diary could not be read." : "The Diary could not be read for that day.",
      reading: day.reading,
      readAt: day.answer !== null && nowMs - day.answer.readAtMs > DIARY_STALE_MS ? formatWallTime(day.answer.readAtMs) : null,
      approve: approving?.said ?? (approveFailed ? unread : standing?.approve ?? unread),
      // The drawer's own rule, so the link never opens onto a refusal.
      holdHref: canHoldDate && diaryVenueId !== null && canHoldDateFor(selected) && holdRefusal(selected, diaryVenueId) === null
        ? diaryHoldHref(selected) : null,
      dayHref: asked === null ? null : `/diary?${new URLSearchParams({ date: asked.iso, goto: asked.iso }).toString()}`,
      onRetry: day.readNow,
    };
  })();

  const open = (enquiry: Enquiry): void => {
    flaggedReadRef.current?.abort();
    setCallId(null);
    setOpenedIndex(list.rows.findIndex((row) => row.id === enquiry.id));
    setSelectedId(enquiry.id);
    // The overview's copy is as old as the counts it came with.
    setOpenedEnquiry(fresher(knownRef.current.get(enquiry.id), enquiry));
    // Come back to while its decision is on its way: the question, as it was left.
    const move = moves.get(enquiry.id);
    if (move !== undefined) confirmFromRef.current = move.from;
    setConfirming(move !== undefined && move.asked && move.to !== "submitted" ? move.to : null);
    setFailure(null);
    setAnnouncement(null);
    openedAtRef.current = Date.now();
    saidRef.current = null;
    setDiarySaid(null);
    pendingFocusRef.current = { kind: "panel", id: enquiry.id };
  };

  const close = (): void => {
    const closing = selectedId;
    setSelectedId(null);
    setOpenedEnquiry(null);
    setConfirming(null);
    setFailure(null);
    setAnnouncement(null);
    saidRef.current = null;
    setDiarySaid(null);
    if (onDetailClose !== undefined) {
      onDetailClose();
      return;
    }
    if (closing !== null) pendingFocusRef.current = { kind: "row", id: closing };
  };

  /** Puts a call in the panel's place: the one named, or a new one. */
  const openCall = useCallback((record: string): void => {
    flaggedReadRef.current?.abort();
    setSelectedId(null);
    setOpenedEnquiry(null);
    setConfirming(null);
    setFailure(null);
    setAnnouncement(null);
    setCallId(record);
  }, []);
  const callIdRef = useRef(callId);
  useEffect(() => { callIdRef.current = callId; });
  const startCall = useCallback((): void => {
    const open = callIdRef.current;
    // Nothing is written in the one that is open: it is the new one.
    if (open !== null && recallWords(viewerId ?? "", "call", open) === null) {
      deskRef.current?.querySelector<HTMLTextAreaElement>(".call-note textarea")?.focus();
      return;
    }
    openCall(crypto.randomUUID());
  }, [openCall, viewerId]);
  const closeCall = (): void => {
    setCallId(null);
    pendingFocusRef.current = { kind: "log" };
  };
  // Asked for from Find: opened once, and the address forgets it.
  useEffect(() => {
    if (logCallAsked === false || replyVenueId === null) return;
    // One begun in Write down has its words already; an address come back to later finds none, and starts afresh.
    if (typeof logCallAsked === "string" && recallWords(viewerId ?? "", "call", logCallAsked) !== null) openCall(logCallAsked);
    else startCall();
    onLogCallShown?.();
  }, [logCallAsked, onLogCallShown, openCall, replyVenueId, startCall, viewerId]);

  /** A call was kept: the list and the counts take it, and it opens for
   *  whoever is still looking at it. */
  const callLogged = (logged: LoggedCall, whom: string, here: boolean): void => {
    const said = `The call from ${whom} is logged. ${loggedSaid(logged)}`;
    addToast(here ? `Logged. ${loggedSaid(logged)}` : said, "success", { person: viewerId });
    if (!shownRef.current) return;
    setCountsVersion((version) => version + 1);
    setAlarmVersion((version) => version + 1);
    if (here) {
      setCallId(null);
      setSelectedId(logged.enquiryId);
      setPreselectionLoading(true);
    }
    void enquiriesApi.getEnquiry(logged.enquiryId)
      .then((enquiry) => {
        knownRef.current.set(enquiry.id, enquiry);
        // Newest first, and newer than everything listed.
        setList((previous) => previous.status !== "ready" || previous.rows.some((row) => row.id === enquiry.id)
          || (previous.filter !== "all" && previous.filter !== enquiry.state) ? previous
          : { ...previous, rows: [enquiry, ...previous.rows], nextOffset: previous.nextOffset + 1, total: previous.total + 1 });
        if (here && selectedIdRef.current === enquiry.id) open(enquiry);
      })
      .catch(() => {
        // It is kept all the same: the list, read again, shows it.
        if (here && selectedIdRef.current === logged.enquiryId) setSelectedId(null);
        setReloadCount((count) => count + 1);
      })
      .finally(() => { if (here) setPreselectionLoading(false); });
  };

  /** What was written, as a call of its own beside the one already logged. */
  const keepAsAnother = (record: string): void => {
    const words = recallWords(viewerId ?? "", "call", record);
    const next = crypto.randomUUID();
    keepWords(viewerId ?? "", "call", next, words === null ? null : asAnotherCall(words));
    keepWords(viewerId ?? "", "call", record, null);
    setCallId(next);
  };

  const listedIndex = selectedId === null ? -1 : list.rows.findIndex((row) => row.id === selectedId);
  const stepTarget = (direction: 1 | -1): Enquiry | undefined => {
    if (listedIndex >= 0) return list.rows[listedIndex + direction];
    if (openedIndex < 0) return undefined;
    // The open enquiry left this filter: the row that took its place is next.
    return list.rows[direction === 1 ? openedIndex : openedIndex - 1];
  };
  const step = (direction: 1 | -1): void => {
    const target = stepTarget(direction);
    if (target !== undefined) open(target);
  };

  const applyUpdated = (updated: Enquiry): void => {
    knownRef.current.set(updated.id, updated);
    // A stage-filtered list drops an enquiry that no longer matches, and its
    // later pages shift up one; "all" keeps it with its new status.
    setList((previous) => previous.filter === "all" || updated.state === previous.filter
      ? { ...previous, rows: previous.rows.map((e) => e.id === updated.id ? updated : e) }
      : { ...previous, ...withoutListedEnquiry(previous, updated.id) });
    setOpenedEnquiry((opened) => opened !== null && opened.id === updated.id ? updated : opened);
  };

  /** The guest numbers of an enquiry's event changed: the number it took is shown at once, in the overview's copy too and on the event's other open enquiries, and the enquiry as it stands when it has been read. */
  const onGuestNumbers = ({ id, eventId = null }: Enquiry, followed: number | null): void => {
    if (followed !== null) {
      const took = (one: Enquiry): Enquiry =>
        one.id === id || (eventId !== null && one.eventId === eventId && !isOver(one)) ? { ...one, estimatedGuests: followed } : one;
      setList((previous) => ({ ...previous, rows: previous.rows.map(took) }));
      setOpenedEnquiry((opened) => opened === null ? null : took(opened));
      for (const known of [...knownRef.current.values()]) knownRef.current.set(known.id, took(known));
      setCounts((previous) => previous.value === null || previous.value.longestWaiting === null ? previous
        : { ...previous, value: { ...previous.value, longestWaiting: took(previous.value.longestWaiting) } });
    }
    // Read again from now on: a reading already out may hold the number as it was.
    setCountsVersion((version) => version + 1);
    void enquiriesApi.getEnquiry(id).then((read) => { applyUpdated(fresher(knownRef.current.get(id), read)); }, () => undefined);
  };

  /** The enquiry has moved: every part of the desk that counts or lists it follows. */
  const moveLanded = (updated: Enquiry, from: string): void => {
    applyUpdated(updated);
    setCounts((previous) => previous.value === null ? previous
      : { ...previous, value: countsAfterMove(previous.value, updated.id, from, updated.state) });
    setCountsVersion((version) => version + 1);
    setHistoryVersion((version) => version + 1);
    setAlarmVersion((version) => version + 1);
  };

  const runTransition = async (enquiry: Enquiry, to: TransitionTarget, note: string | undefined, from: string, asked: boolean): Promise<void> => {
    // The person making the move, taken now: a notice naming the enquiry, said if
    // they have moved on by the time it fails, is shown to them alone.
    const person = viewerId;
    const keeper = viewerId ?? "";
    // Pressed plain, it sends no note: one kept for this step stays the person's.
    const record = to === "submitted" || !asked ? null : noteRecord(enquiry.id, to);
    const name = enquiryName(enquiry);
    setMoves((previous) => new Map(previous).set(enquiry.id, { to, from, asked }));
    setFailure(null);
    if (record !== null) amendWords(keeper, "decision", record, (words) => ({ ...words, sending: true, setAside: false }));
    const stillOpen = (): boolean => shownRef.current && selectedIdRef.current === enquiry.id;
    /** The move was made: its note went with it. */
    const made = (updated: Enquiry, said: string): void => {
      // Only the note that was sent: one written since, on the desk come back to, stays.
      if (record !== null && recallWords(keeper, "decision", record)?.note.trim() === note) keepWords(keeper, "decision", record, null);
      moveLanded(updated, from);
      setStamp((previous) => ({ id: updated.id, key: (previous?.key ?? 0) + 1 }));
      setMoved((count) => count + 1);
      if (!stillOpen()) return;
      setConfirming(null);
      setAnnouncement(said);
      if (!keyboardInUse(deskRef.current)) panelHeadingRef.current?.focus();
    };
    /** It was not, or nobody can tell: said beside the enquiry, or by a notice
     *  that stays when the person is no longer there to read it. */
    const refused = (here: string, away: string, ask = asked): void => {
      const kept = record !== null && recallWords(keeper, "decision", record) !== null;
      if (stillOpen()) {
        if (!ask) setConfirming(null);
        setFailure(here);
      } else addToast(`${away}${kept ? " Your note is kept with it." : ""}`, "error", { person, stay: true });
    };
    try {
      // Decided from what this screen showed: if the enquiry has moved on
      // since, nothing is done and it is read again.
      // A note written while the enquiry had no address is for the team, and never goes to one it has by now.
      const updated = await (note !== undefined && to === "rejected" && enquiryAddress(enquiry) === null
        ? enquiriesApi.transitionEnquiry(enquiry.id, to, note, from, "team") : enquiriesApi.transitionEnquiry(enquiry.id, to, note, from));
      const { state, decisionEmail } = updated;
      const said = state === "approved" || state === "rejected" ? decidedSaid(state, decisionEmail) : ANNOUNCEMENTS[state] ?? `${stageLabel(state)}.`;
      made(updated, said);
      // Nobody is left believing that the client was told.
      if (!stillOpen() && (decisionEmail?.state === "not_sent" || decisionEmail?.state === "unknown")) {
        addToast(`For ${name}: ${said} Their enquiry says what to do.`, "error", { person, stay: true });
      }
      if (decisionEmail?.state === "going") waitForDecision(updated);
    } catch (error) {
      const unknown = answerUnknown(error);
      const elsewhere = error instanceof ApiError && (error.code === "INVALID_TRANSITION" || error.code === "ENQUIRY_STATUS_CHANGED"
        || error.code === "NOT_A_BOOKING");
      if (!unknown && !elsewhere) {
        refused("The status could not be changed. Try again.", `${name}’s status could not be changed.`);
        return;
      }
      // Someone else moved it on first (before this was sent, or while it was
      // on its way), it turned out to be a request, or no answer came: show
      // where it really is, and the steps it really has.
      let current: Enquiry;
      try {
        current = await enquiriesApi.getEnquiry(enquiry.id);
      } catch {
        if (unknown) {
          // The server moves an enquiry only from the status it was decided
          // from, so a second press can neither move nor email twice.
          refused(`No answer came, so nobody can tell yet whether it was ${MOVED_WORDS[to]}. Press again when the connection is back: nothing is sent twice.`,
            `No answer came for ${name}, so nobody can tell yet whether it was ${MOVED_WORDS[to]}. Open it again to see.`);
        } else {
          refused("The status could not be changed. Reload the list to see where this enquiry is.", `${name}’s status could not be changed.`, false);
        }
        return;
      }
      if (unknown && current.state === to) {
        made(current, `The answer was lost, but it is ${stateWords(current)} now.`);
        if (stillOpen()) setFailure(null);
        // What it said of the email was lost with it: that is asked for.
        waitForDecision(current);
        return;
      }
      if (unknown && current.state === from) {
        // Still where it was when read: what was sent may yet arrive, so no more is said.
        applyUpdated(current);
        refused(`No answer came, and it is still ${stateWords(current)}. Press again: nothing is sent twice.`,
          `No answer came for ${name}, and it is still ${stateWords(current)}.`);
        return;
      }
      moveLanded(current, from);
      refused(error instanceof ApiError && error.code === "NOT_A_BOOKING"
        ? "This is a request, not a booking, so it is marked done rather than approved or declined."
        : current.state === from ? `This enquiry was changed after you opened it, so it was not ${MOVED_WORDS[to]}. Read it again before you decide.`
          : `This enquiry had already moved on. It is ${stateWords(current)} now.`,
      `${name}’s status could not be changed: it is ${stateWords(current)} now.`, false);
    } finally {
      if (record !== null) amendWords(keeper, "decision", record, (words) => ({ ...words, sending: false }));
      setMoves((previous) => {
        const left = new Map(previous);
        left.delete(enquiry.id);
        return left;
      });
    }
  };

  // A reply recorded here: the enquiry holds the reply that stands (this one,
  // or an earlier one it already had), and the alarm is read again.
  const applyReply = (result: RecordFirstResponseResult): void => {
    const reply = {
      firstResponseAt: result.firstResponse.at,
      firstResponseBy: result.firstResponse.byUserId,
      firstResponseChannel: result.firstResponse.channel,
    };
    setList((previous) => ({ ...previous, rows: previous.rows.map((row) => row.id === result.enquiryId ? { ...row, ...reply } : row) }));
    setOpenedEnquiry((opened) => opened !== null && opened.id === result.enquiryId ? { ...opened, ...reply } : opened);
    const known = knownRef.current.get(result.enquiryId);
    if (known !== undefined) knownRef.current.set(result.enquiryId, { ...known, ...reply });
    setAlarmVersion((version) => version + 1);
    // Who has waited longest is somebody else now.
    setCountsVersion((version) => version + 1);
  };

  // A letter the API has kept from here. The first reply it made is the moment it went.
  const letterSent = (enquiry: Enquiry, { reply, firstResponse, replay }: SentEnquiryReply): void => {
    if (firstResponse !== null) applyReply({ enquiryId: enquiry.id, firstResponse, changed: !replay });
    else setAlarmVersion((version) => version + 1);
    if (reply.email.state === "going") waitForLetter(enquiry, reply.id);
  };

  /** An enquiry that was answered or moved somewhere else: the desk follows what the API says of it now. */
  const readEnquiryAgain = (enquiry: Enquiry): void => {
    void enquiriesApi.getEnquiry(enquiry.id)
      .then((current) => {
        if (!shownRef.current) return;
        const from = knownRef.current.get(enquiry.id)?.state ?? enquiry.state;
        if (current.state !== from) moveLanded(current, from);
        else {
          applyUpdated(current);
          setAlarmVersion((version) => version + 1);
        }
      })
      // What was learnt is said beside the letter already.
      .catch(() => undefined);
  };

  const isOpen = (enquiry: Enquiry): boolean => shownRef.current && selectedIdRef.current === enquiry.id;

  /** A letter that was still on its way when its press was answered: whoever has gone on by then is told what became of it. */
  const waitForLetter = (enquiry: Enquiry, replyId: string): void => {
    // Taken now: a notice that names the enquiry is shown to who pressed alone.
    const person = viewerId;
    void waitForEmail({
      of: replyId,
      isOpen: () => isOpen(enquiry),
      read: async () => (await enquiriesApi.getEnquiryReplies(enquiry.id)).replies.find(({ id }) => id === replyId)?.email ?? null,
      tell: (email) => {
        const says = replyLeftSaid(enquiryName(enquiry), email);
        // Its words are the person's to finish again, and the desk's list of replies names it.
        if (email !== null && says !== null) {
          amendWords(person ?? "", "reply", enquiry.id, (words) => (
            typeof words.earlier === "object" && words.earlier?.replyId === replyId ? { ...words, earlier: { replyId, email } } : words
          ));
        }
        if (says !== null) addToast(says, "error", { person, stay: true });
        if (shownRef.current) readEnquiryAgain(enquiry);
      },
    });
  };

  /** The same for the email that tells them of a decision. */
  const waitForDecision = (enquiry: Enquiry): void => {
    const person = viewerId;
    const { state } = enquiry;
    if (state !== "approved" && state !== "rejected") return;
    void waitForEmail({
      of: decisionOf(enquiry),
      isOpen: () => isOpen(enquiry),
      read: async () => {
        const { decision, email, toldSince } = await enquiriesApi.getDecisionEmail(enquiry.id);
        return decision === state && toldSince === null ? email : null;
      },
      tell: (email) => {
        const says = decisionLeftSaid(enquiryName(enquiry), state, email);
        if (says !== null) addToast(says, "error", { person, stay: true });
        if (shownRef.current) readEnquiryAgain(enquiry);
      },
    });
  };

  // An enquiry named outside the list (the alarm's longest-waiting one, one
  // with a note or a reply not saved), opened whether or not the list holds it.
  const openById = async (id: string): Promise<void> => {
    if (openingId === id) return;
    const listed = list.rows.find((row) => row.id === id);
    if (listed !== undefined) {
      open(listed);
      return;
    }
    flaggedReadRef.current?.abort();
    const controller = new AbortController();
    flaggedReadRef.current = controller;
    setOpeningId(id);
    try {
      const enquiry = await enquiriesApi.getEnquiry(id, controller.signal);
      if (!controller.signal.aborted) open(fresher(knownRef.current.get(id), enquiry));
    } catch {
      if (!controller.signal.aborted) addToast("Failed to load enquiry", "error");
    } finally {
      if (flaggedReadRef.current === controller) {
        flaggedReadRef.current = null;
        setOpeningId(null);
      }
    }
  };

  const requestTransition = (to: TransitionTarget, withNote: boolean): void => {
    if (selected === undefined || saving !== null) return;
    setFailure(null);
    setAnnouncement(null);
    // A decision emails the client and is confirmed first. Anything else sends
    // nothing and happens at once, unless a note is wanted; reopening a
    // request takes none.
    if (to === "submitted" || (!withNote && to !== "approved" && to !== "rejected")) {
      void runTransition(selected, to, undefined, selected.state, false);
      return;
    }
    confirmFromRef.current = selected.state;
    if (to === "approved") {
      // Approve says what the Diary says now, before the client is emailed.
      setApproveRead({ enquiryId: selected.id, after: day.settled, read: false, said: null });
      day.readNow();
    }
    setConfirming(to);
  };

  const confirmTransition = (note: string): void => {
    if (selected === undefined || confirming === null || saving !== null) return;
    const trimmed = note.trim();
    void runTransition(selected, confirming, trimmed === "" ? undefined : trimmed, confirmFromRef.current ?? selected.state, true);
  };

  const cancelTransition = (): void => {
    if (saving !== null || confirming === null) return;
    pendingFocusRef.current = { kind: "action", to: confirming };
    // Cancelled, not lost: the note is there if the question is asked again.
    if (selectedId !== null) {
      amendWords(viewerId ?? "", "decision", noteRecord(selectedId, confirming), (words) => ({ ...words, setAside: true }));
    }
    setConfirming(null);
    setFailure(null);
  };

  const letNoteGo = (to: ConfirmTarget): void => {
    if (selectedId === null) return;
    keepWords(viewerId ?? "", "decision", noteRecord(selectedId, to), null);
    panelHeadingRef.current?.focus();
  };

  const handleCreateOpportunity = async (enquiry: Enquiry): Promise<void> => {
    if (creating.has(enquiry.id)) return;
    const person = viewerId;
    const name = enquiryName(enquiry);
    setCreating((previous) => new Set(previous).add(enquiry.id));
    setOpportunityFailure(null);
    setReady((previous) => previous.filter((deal) => deal.enquiryId !== enquiry.id));
    try {
      const result = await createOpportunityFromEnquiry(enquiry.id);
      // A second press finds the deal the first made; either way the press
      // lands on it, selected in the pipeline, while the person is waiting
      // for it. Once they have turned to something else it is said instead.
      if (!shownRef.current) {
        addToast(`The opportunity for ${name} is in the pipeline.`, "success", { person });
      } else if (openOpportunityRef.current === undefined) {
        addToast(result.created ? "Opportunity created. It is in the pipeline." : "This enquiry's opportunity is already in the pipeline.", "success", { person });
      } else if (selectedIdRef.current === enquiry.id && confirmingRef.current === null && !keyboardInUse(deskRef.current)) {
        openOpportunityRef.current(result.opportunity.id);
      } else {
        setReady((previous) => [...previous, { enquiryId: enquiry.id, name, opportunityId: result.opportunity.id }]);
      }
    } catch (error) {
      // Asking again is safe either way: the server keeps one deal an enquiry.
      const unknown = answerUnknown(error);
      // Its event already has an open deal: trying again never works, and the
      // server's words say what does.
      const openDeal = error instanceof ApiError && error.code === "EVENT_HAS_OPEN_DEAL" ? error.message : null;
      if (shownRef.current && selectedIdRef.current === enquiry.id) {
        setOpportunityFailure({ enquiryId: enquiry.id, message: unknown
          ? "No answer came, so the opportunity may have been made. Press again: it opens the one there is, or makes it."
          : openDeal ?? "The opportunity could not be created. Nothing was changed; try again." });
      } else {
        addToast(unknown ? `No answer came, so the opportunity for ${name} may have been made. The pipeline shows it if it was.`
          : `The opportunity for ${name} could not be created.${openDeal === null ? "" : ` ${openDeal}`}`, "error", { person, stay: true });
      }
    } finally {
      setCreating((previous) => {
        const left = new Set(previous);
        left.delete(enquiry.id);
        return left;
      });
    }
  };

  // "Write the proposal": as the press above lands on a deal, this one lands
  // on the proposal, and only over the enquiry it was made on.
  const handleWriteProposal = async (enquiry: Enquiry): Promise<void> => {
    if (writing.has(enquiry.id) || creating.has(enquiry.id)) return;
    const person = viewerId;
    const name = enquiryName(enquiry);
    setWriting((previous) => new Set(previous).add(enquiry.id));
    setProposalFailure(null);
    setReadyProposals((previous) => previous.filter((one) => one.enquiryId !== enquiry.id));
    try {
      const arrival = arrivalOf(await writeProposalFromEnquiry(enquiry.id), person ?? "", enquiry.id);
      const open = openProposalRef.current;
      if (!shownRef.current || open === undefined) {
        addToast(`${proposalReadySaid(name, arrival.made)} It is on the Proposals desk.`, "success", { person });
      } else if (selectedIdRef.current === enquiry.id && confirmingRef.current === null && !keyboardInUse(deskRef.current)) {
        open(arrival);
      } else {
        setReadyProposals((previous) => [...previous, { enquiryId: enquiry.id, name, arrival }]);
      }
    } catch (error) {
      if (saveMayHaveLanded(error)) markUnanswered(person ?? "", enquiry.id);
      if (shownRef.current && selectedIdRef.current === enquiry.id) setProposalFailure({ enquiryId: enquiry.id, message: notWrittenSaid(error) });
      else addToast(notWrittenElsewhere(error, name), "error", { person, stay: true });
      if (enquiryMovedOn(error)) readEnquiryAgain(enquiry);
    } finally {
      setWriting((previous) => {
        const left = new Set(previous);
        left.delete(enquiry.id);
        return left;
      });
    }
  };

  const onDeskKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== "Escape" || event.defaultPrevented) return;
    if (confirming !== null) {
      event.preventDefault();
      cancelTransition();
      return;
    }
    if (callId !== null) {
      event.preventDefault();
      closeCall();
      return;
    }
    if (selectedId !== null) {
      event.preventDefault();
      close();
    }
  };

  const chooseFilter = (filter: DeskFilter): void => {
    // "Next" follows the open enquiry's place in the new list, if it has one.
    setOpenedIndex(-1);
    setStatusFilter(filter);
  };

  const opening = selectedId !== null && selected === undefined && preselectionLoading;
  const panelOpen = selectedId !== null && (selected !== undefined || preselectionLoading);
  const calling = callId !== null && replyVenueId !== null;
  const showSheet = wide || !(panelOpen || calling);
  const showPanel = wide || panelOpen || calling;
  const backLabel = onDetailClose !== undefined ? "Back to profile" : wide ? "Close enquiry" : "Back to enquiries";

  const countNote = list.status === "ready"
    ? describeEnquiryCount({ shown: list.rows.length, total: list.total, filter: list.filter, newestFirst: list.order === "created_desc" })
    : null;
  const moreAvailable = list.status === "ready" && hasMoreEnquiries(list);
  const nextBatch = Math.min(ENQUIRY_PAGE_SIZE, list.total - list.nextOffset);
  const summary = deskSummary({
    newCount: counts.value?.byState.submitted ?? null,
    reviewCount: counts.value?.byState.under_review ?? null,
    longestWaitingCreatedAt: counts.value?.longestWaiting?.createdAt ?? null,
    nowMs,
  });
  const alarm = replyAlarm.alarm;
  const untold = alarm?.untold ?? 0;
  const untoldLine = untoldSummary(untold);
  // The one that has waited longest for a reply; and, of those who may not know what was decided, the oldest named.
  const longestFlagged = alarm === null || alarm.longest?.untold === true ? null : alarm.longest;
  const firstUntold = alarm === null ? undefined : alarm.longest?.untold === true ? alarm.longest.id : [...replyAlarm.untold].at(-1);
  const alarmSummary = alarm === null ? null : replyAlarmSummary({
    overdue: alarm.overdue - untold,
    thresholdHours: alarm.thresholdHours,
    longestArrivedAtMs: longestFlagged === null ? null : Date.parse(longestFlagged.arrivedAt),
    nowMs,
  });
  const panelReply = (enquiry: Enquiry): PanelReply | null => replyVenueId === null || enquiry.venueId !== replyVenueId ? null : {
    canRecord: true,
    overdueSinceMs: replyAlarm.overdueSince.get(enquiry.id) ?? null,
    thresholdHours: alarm?.thresholdHours ?? null,
    viewerId,
    desk: {
      venueName: venue === undefined ? undefined : venue?.name ?? null,
      senderName: userName,
      viewerId,
      day: letterDay,
      readDay: (iso) => readLetterDay(enquiry, iso, venue ?? null),
      onDayMoved: day.readNow,
      onSent: (sent) => { letterSent(enquiry, sent); },
      onAnswered: () => { readEnquiryAgain(enquiry); },
    },
    onRecorded: applyReply,
  };
  const [emptyHeading, emptyDetail] = EMPTY_WORDS[list.filter];
  const greeting = deskGreeting(nowMs, userName);
  // What the desk has to say of enquiries other than the open one. The region
  // stays mounted, wherever it shows, so what appears in it is read out.
  const news = (
    <div className="enq-news" role="status">
      {ready.map((deal) => (
        <div key={deal.enquiryId} className="enq-notice">
          <p>The opportunity for {deal.name} is in the pipeline.</p>
          <button type="button" className="enq-button" onClick={() => { onOpenOpportunity?.(deal.opportunityId); }}>Open the opportunity</button>
          <button type="button" className="enq-link" aria-label={`Dismiss: the opportunity for ${deal.name}`}
            onClick={() => { setReady((previous) => previous.filter((one) => one !== deal)); }}>Dismiss</button>
        </div>
      ))}
      {readyProposals.map((one) => (
        <div key={`proposal:${one.enquiryId}`} className="enq-notice">
          <p>{proposalReadySaid(one.name, one.arrival.made)}</p>
          <button type="button" className="enq-button" onClick={() => { onOpenProposal?.(one.arrival); }}>Open the proposal</button>
          <button type="button" className="enq-link" aria-label={`Dismiss: the proposal for ${one.name}`}
            onClick={() => { setReadyProposals((previous) => previous.filter((other) => other !== one)); }}>Dismiss</button>
        </div>
      ))}
      {showSheet && (
        <NotSavedYet intro="You have a note not saved yet for:" items={notSaved.map(([id, title]) => ({
          key: id, title, opening: openingId === id, onOpen: () => { void openById(id); },
        }))} />
      )}
      {showSheet && (
        <NotSavedYet intro={keptCallsSaid(callsNotLogged.map(({ words }) => words))}
          items={callsNotLogged.map(({ record, words }) => ({ key: record, title: callTitle(words), onOpen: () => { openCall(record); } }))} />
      )}
      {showSheet && (
        <NotSavedYet intro="You have a reply to finish for:" items={repliesNotSent.map(({ record, words }) => ({
          key: record, title: words.title, opening: openingId === record, onOpen: () => { void openById(record); },
        }))} />
      )}
    </div>
  );

  return (
    <div ref={deskRef} className={`enq-desk${wide ? "" : " enq-desk--single"}`} data-register="ivory" onKeyDown={onDeskKeyDown}>
      {showSheet && (
        <section className="enq-sheet" aria-labelledby={titleId}>
          <header className="enq-head">
            <p className="enq-greeting">
              <span>{greeting.date}</span>
              <span aria-hidden="true">·</span>
              <span>{greeting.greeting}</span>
            </p>
            <div className="enq-head__title">
              <h1 id={titleId} ref={sheetHeadingRef} tabIndex={-1}>Enquiries</h1>
              {replyVenueId !== null && (
                <button ref={logCallRef} type="button" className="enq-button enq-head__log" onClick={startCall}>
                  <Phone size={16} aria-hidden="true" /> Log a call
                </button>
              )}
            </div>
            {/* For whoever does the work it names; nobody else has a place kept for it. */}
            {(requestsHref !== null || agreementsHref !== null || depositsHref !== null || passesNumbersOn) && replyVenueId !== null && <WhatWaits items={waiting} />}
          </header>
          <div className="enq-summary">
            {summary !== null && (
              <p>
                {summary.map((part, index) => typeof part === "string" ? part
                  : <strong key={index} data-tone={part.tone}>{part.strong}</strong>)}
              </p>
            )}
            {alarmSummary !== null && longestFlagged !== null && (
              <div className="enq-summary__alarm" data-testid="reply-alarm">
                <p>
                  {alarmSummary.map((part, index) => typeof part === "string" ? part
                    : <strong key={index} data-tone={part.tone}>{part.strong}</strong>)}
                </p>
                <button type="button" className="enq-button" onClick={() => { void openById(longestFlagged.id); }}
                  aria-disabled={openingId === longestFlagged.id} aria-busy={openingId === longestFlagged.id}>
                  {openingId === longestFlagged.id && <ActivityIndicator size={16} />}
                  Open the longest unanswered
                </button>
              </div>
            )}
            {untoldLine !== null && (
              <div className="enq-summary__alarm" data-testid="untold-alarm">
                <p>
                  {untoldLine.map((part, index) => typeof part === "string" ? part
                    : <strong key={index} data-tone={part.tone}>{part.strong}</strong>)}
                </p>
                {firstUntold !== undefined && (
                  <button type="button" className="enq-button" onClick={() => { void openById(firstUntold); }}
                    aria-disabled={openingId === firstUntold} aria-busy={openingId === firstUntold}>
                    {openingId === firstUntold && <ActivityIndicator size={16} />}
                    {untold === 1 ? "Open their enquiry" : "Open the first of them"}
                  </button>
                )}
              </div>
            )}
            {summary === null && counts.status === "loading" && <ActivityStatus>Counting enquiries…</ActivityStatus>}
            {summary === null && counts.status === "error" && (
              <div className="enq-summary__retry">
                <p>The stage counts could not be loaded.</p>
                <button type="button" className="enq-button" onClick={() => { setCountsVersion((version) => version + 1); }}>
                  Count again
                </button>
              </div>
            )}
          </div>

          {news}

          <ReadyToConfirm venueId={canHoldDate ? diaryVenueId : null} drawn={list.status !== "loading"} onConfirmed={() => { readNow(); day.readNow(); }} />
          <EnquiryStages filter={statusFilter} counts={counts.value} onFilter={chooseFilter} />

          {/* Stays mounted so a new count is announced when a page lands. */}
          <p className="enq-count" data-testid="enquiry-list-count" aria-live="polite">{countNote}</p>
          {list.status === "loading" && <ActivityStatus className="enq-sheet__activity">Loading enquiries…</ActivityStatus>}

          {list.status === "error" && (
            <div className="enq-notice enq-notice--alert" role="alert">
              <p>Enquiries could not be loaded.</p>
              <button type="button" className="enq-button" onClick={reloadList}>Try again</button>
            </div>
          )}

          {list.status === "ready" && list.rows.length === 0 && !moreAvailable && (
            <div className="enq-empty">
              <h2>{emptyHeading}</h2>
              <p>{emptyDetail}{list.filter === "all" && replyVenueId !== null ? " So does each call you log." : ""}</p>
            </div>
          )}

          <EnquiryLedger
            rows={list.rows}
            selectedId={selectedId}
            nowMs={nowMs}
            room={roomOf}
            complete={list.status === "ready" && !moreAvailable}
            stamp={stamp}
            overdueSince={replyAlarm.overdueSince}
            untold={replyAlarm.untold}
            onOpen={open}
          />

          {list.interrupted && (
            <div className="enq-notice">
              <p role="status">Enquiries changed while this list was open, so it may be incomplete or out of date.</p>
              <button type="button" className="enq-button" onClick={reloadList}>Reload list</button>
            </div>
          )}

          {moreAvailable && (
            <div className="enq-more">
              <button type="button" className="enq-button" data-testid="enquiry-list-more"
                onClick={showMore} disabled={list.loadingMore} aria-busy={list.loadingMore}>
                {list.loadingMore && <ActivityIndicator size={16} />}
                {list.loadingMore ? "Loading more…" : `Show ${String(nextBatch)} more`}
              </button>
              {list.moreFailed && <p role="alert">More enquiries could not be loaded. Try again.</p>}
            </div>
          )}
        </section>
      )}

      {showPanel && (calling ? (
        <CallIntake
          key={callId}
          record={callId}
          venueId={replyVenueId}
          diaryVenueId={diaryVenueId}
          rooms={((): ReadonlyMap<string, { readonly name: string }> | null | undefined => {
            const directory = venueOf(replyVenueId);
            return directory === null || directory === undefined ? directory : directory.rooms;
          })()}
          nowMs={nowMs}
          layout={wide ? "wide" : "single"}
          headingRef={panelHeadingRef}
          onClose={closeCall}
          onLogged={callLogged}
          onOpenEnquiry={(id) => { void openById(id); }}
          onAnother={() => { keepAsAnother(callId); }}
        />
      ) : selected !== undefined ? (
        <EnquiryPanel
          key={selected.id}
          enquiry={selected}
          room={askedRoom}
          venueUnread={roomsUnread}
          nowMs={nowMs}
          history={history.id === selected.id ? history.entries : []}
          historyStatus={history.id === selected.id ? history.status : "loading"}
          transition={{ confirming, saving, failure }}
          stampKey={stamp !== null && stamp.id === selected.id ? stamp.key : null}
          announcement={announcement ?? diarySaid}
          canCreateOpportunity={canCreateOpportunity}
          creatingOpportunity={creating.has(selected.id)}
          opportunityFailure={opportunityFailure !== null && opportunityFailure.enquiryId === selected.id ? opportunityFailure.message : null}
          proposal={{
            making: writing.has(selected.id),
            failure: proposalFailure !== null && proposalFailure.enquiryId === selected.id ? proposalFailure.message : null,
            onWrite: () => { void handleWriteProposal(selected); },
          }}
          diary={panelDiary}
          canDraftWithAI={canDraftWithAI}
          reply={panelReply(selected)}
          navigation={{
            layout: wide ? "wide" : "single",
            backLabel,
            canPrevious: stepTarget(-1) !== undefined,
            canNext: stepTarget(1) !== undefined,
            onClose: close,
            onStep: step,
          }}
          headingRef={panelHeadingRef}
          news={showSheet ? null : news}
          onRequest={requestTransition}
          onConfirm={confirmTransition}
          onCancel={cancelTransition}
          onLetNoteGo={letNoteGo}
          onCreateOpportunity={() => { void handleCreateOpportunity(selected); }}
          onGuestNumbers={onGuestNumbers}
          onDecisionGoing={() => { waitForDecision(selected); }}
        />
      ) : opening ? (
        <section className="enq-panel enq-panel--opening" data-register="forest" aria-label="Opening enquiry">
          <div className="enq-panel__body">
            <ActivityStatus variant="panel">Opening enquiry…</ActivityStatus>
          </div>
        </section>
      ) : wide ? (
        <EnquiryOverview
          counts={counts.value}
          uncounted={counts.status === "error"}
          countedAtMs={counts.readAtMs}
          nowMs={nowMs}
          moved={moved}
          room={roomOf}
          sheets={nextSheets}
          onOpen={open}
          onFilter={chooseFilter}
        />
      ) : null)}
    </div>
  );
}
