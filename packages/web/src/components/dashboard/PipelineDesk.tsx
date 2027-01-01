import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactElement } from "react";
import {
  isValidOpportunityStageTransition, opportunityFieldsChangedSinceSeen, OPPORTUNITY_ID_TAKEN, type OpportunitySeen,
} from "@omnitwin/types";
import { Plus, X } from "lucide-react";
import {
  addFollowUpTask, addOpportunityActivity, createOpportunity, dealChangedSinceSeen, getOpportunity, getPipeline, moveOpportunityAsSeen,
  updateFollowUpTaskStatus, updateOpportunity, type FollowUpTask, type Opportunity, type PipelineOpportunity, type PipelineSummary,
} from "../../api/crm.js";
import {
  CLOSING_OVERTAKEN, draftNotMovedWords, failedAwayWords, moveWords, noAnswerAwayWords, noAnswerChangedWords, noAnswerMovedWords, notChangedWords,
  notDoneAwayWords, notMovedWords, notSavedWords, refusedAwayWords, refusedMoveAwayWords, typedChangeWords, typedStepWords,
} from "./changed-elsewhere.js";
import { answerUnknown } from "./answer-unknown.js";
import { ApiError } from "../../api/client.js";
import { createProposal, type StaffProposal } from "../../api/proposals.js";
import { useMediaQuery } from "../../hooks/use-media-query.js";
import { useLatestRequest } from "../../hooks/use-latest-request.js";
import { useFigureFault } from "../../hooks/use-figure-fault.js";
import { answeredWithin } from "../../lib/device-answer.js";
import { formatMinorAsCurrency, parsePoundsToMinor, poundsRefusal } from "../../lib/money-input.js";
import { useAuthStore } from "../../stores/auth-store.js";
import { useToastStore } from "../../stores/toast-store.js";
import { saveMayHaveLanded } from "../../lib/may-have-landed.js";
import { newOperationId } from "../../lib/operation-id.js";
import { useBoardClock } from "../../pages/hallkeeper/lib/use-board-clock.js";
import { ActivityIndicator, ActivityStatus } from "../shared/Activity.js";
import { deskGreeting, venueCalendarDate, venueYear, type SummaryPart } from "./enquiries/enquiry-desk-format.js";
import {
  DealPanel, closingStands, type Closing, type DealDetail, type DealPanelProps, type DealSaving, type NextStepChange, type SeenSave, type SeenStep,
} from "./pipeline/DealPanel.js";
import { useNoteChanges } from "./notes/note-records.js";
import { PipelineLedger } from "./pipeline/PipelineLedger.js";
import { PipelineOverview } from "./pipeline/PipelineOverview.js";
import { PipelineStages } from "./pipeline/PipelineStages.js";
import {
  LIVE_STAGES, asStage, dealStageWords, groupByDue, pipelineSummary, typedBesideOpened, type PipelineFilter,
} from "./pipeline/pipeline-desk-format.js";
import "./enquiries/EnquiriesDesk.css";
import "./clients/ClientsDesk.css";
import "./pipeline/PipelineDesk.css";

// ---------------------------------------------------------------------------
// PipelineDesk — the sales pipeline as a desk (roadmap X1).
//
// Open deals are listed by when their next step is due, beside a forest panel
// holding the one deal open: its facts, its path, the one next step for its
// stage, what is owed on it and everything said about it. The live stages sit
// on the copper plane with what their deals are worth, each its own filter.
// The open deal is in the address (?opportunity=), so a link from the
// Enquiries desk or the Clients desk lands on it.
// ---------------------------------------------------------------------------

const WIDE_DESK = "(min-width: 1180px)";
const PAGE = 50;

export interface PipelineDeskProps {
  /** A deal to open from the address (?opportunity=). */
  readonly opportunityId?: string | null;
  /** Told which deal is open, or null when none, so the address follows it. */
  readonly onOpportunityShown?: (opportunityId: string | null) => void;
  readonly onOpenProposal?: (proposalId: string) => void;
  /** Opens a contact on the Clients desk. */
  readonly onOpenClient?: (contactId: string) => void;
}

type ListState =
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly summary: PipelineSummary; readonly rows: readonly PipelineOpportunity[] }
  | { readonly status: "error"; readonly previous: { readonly summary: PipelineSummary; readonly rows: readonly PipelineOpportunity[] } | null };

type DetailState =
  | { readonly status: "idle" }
  | { readonly status: "loading"; readonly id: string }
  | { readonly status: "ready"; readonly detail: DealDetail }
  | { readonly status: "missing"; readonly id: string }
  | { readonly status: "error"; readonly id: string };

type Failure = DealPanelProps["failure"];

/** The code of a move refused because the deal left its stage as it landed. */
const STAGE_CHANGED = "OPPORTUNITY_STAGE_CHANGED";

/** A move refused because the deal is no longer where this screen read it. */
const MOVED_ON_CODES: readonly string[] = ["INVALID_TRANSITION", STAGE_CHANGED];

/** "Couldn't save" in words that say what is and is not true afterwards. */
const FAILURE_WORDS: Readonly<Record<NonNullable<Failure>["where"], string>> = {
  step: "That did not save. The deal has not moved.",
  value: "The value did not save. It is as it was.",
  next: "The next step did not save. It is as it was.",
  task: "The follow-up did not save. Nothing was added.",
  note: "The note did not save. Your words are still here.",
};

const UNREAD = "No answer came, and the deal could not be read again.";
/** The same when nobody can tell: the change got no answer, and neither did the read that would have told. */
const CANNOT_TELL_WORDS: typeof FAILURE_WORDS = {
  step: `${UNREAD} It may or may not have moved.`,
  value: `${UNREAD} The value may or may not have saved.`,
  next: `${UNREAD} The next step may or may not have saved.`,
  task: `${UNREAD} The follow-up may or may not have saved.`,
  note: `${UNREAD} The note may or may not have been added. Your words are still here.`,
};

const DRAFT_MADE = "A proposal draft is made. Open it under Proposals to write it.";

/** How long the desk waits for the read that tells what became of a change. */
const READ_LIMIT_MS = 15_000;

/** Whether a change went through, for a form that only wants to know that. */
function wentThrough(outcome: SeenSave): boolean {
  return outcome.kind === "saved";
}

/** Whether two moments, as the server and this page write them, are one; or neither is set. */
function sameMoment(left: string | null, right: string | null): boolean {
  return left === null || right === null ? left === right : Date.parse(left) === Date.parse(right);
}

function isEditable(target: EventTarget | null): boolean {
  return target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement
    || target instanceof HTMLSelectElement || (target instanceof HTMLElement && target.isContentEditable);
}

function SummarySentence({ parts }: { readonly parts: readonly SummaryPart[] }): ReactElement {
  return (
    <p className="enq-summary" data-testid="pipeline-summary">
      {parts.map((part, index) => typeof part === "string"
        ? <span key={index}>{part}</span>
        : <strong key={index} data-tone={part.tone}>{part.strong}</strong>)}
    </p>
  );
}

export function PipelineDesk({ opportunityId = null, onOpportunityShown, onOpenProposal, onOpenClient }: PipelineDeskProps = {}): ReactElement {
  const wide = useMediaQuery(WIDE_DESK);
  const titleId = useId();
  const user = useAuthStore((state) => state.user);
  // The product's one clock, redrawn each whole minute, so a desk left open
  // overnight groups its deals by the venue's today, not the day it opened.
  const nowMs = useBoardClock(null);
  const [filter, setFilter] = useState<PipelineFilter>("all");
  const [list, setList] = useState<ListState>({ status: "loading" });
  // The rows "Show more" was pressed on, while more of them is read: another
  // stage's rows, or these read again, are not the ones it is busy for.
  const [loadingMore, setLoadingMore] = useState<readonly PipelineOpportunity[] | null>(null);
  const [detail, setDetail] = useState<DetailState>({ status: "idle" });
  const [saving, setSaving] = useState<DealSaving>(null);
  const [failure, setFailure] = useState<Failure>(null);
  const [announcement, setAnnouncement] = useState<string | null>(null);
  const [stampKey, setStampKey] = useState<number | null>(null);
  const [creating, setCreating] = useState(false);
  const listRequest = useLatestRequest();
  // The deal that should be open, and each time it should be read again. The
  // read is an effect keyed on it, so a read cut short (a newer deal, React's
  // development double run) is simply made again, and a late answer for a
  // deal no longer open is never shown.
  const [target, setTarget] = useState<{ readonly id: string; readonly read: number; readonly quietly: boolean } | null>(null);
  const panelHeadingRef = useRef<HTMLHeadingElement>(null);
  const focusPanelRef = useRef(false);
  const returnFocusRef = useRef<string | null>(null);
  const reportedRef = useRef<string | null>(null);
  const onShownRef = useRef(onOpportunityShown);
  useEffect(() => { onShownRef.current = onOpportunityShown; });
  // The deal open now, for an answer that lands after the person has moved
  // to another: what it says belongs to the deal it was for.
  const openIdRef = useRef<string | null>(null);
  // Each opening of a panel (see below): the panel a save was made in is gone
  // once another has been opened, even if it was this deal that was opened.
  const openingRef = useRef(0);
  // The desk leaves the page when the person moves to another view: an answer
  // that lands after that finds no deal open here, and is said in a notice.
  useEffect(() => () => { openIdRef.current = null; }, []);
  // The changes out, by deal: one deal takes one change at a time, in whichever
  // panel it is open, and the spinner of the deal open is its own change's.
  const outRef = useRef(new Map<string, DealSaving>());
  const addToast = useToastStore((state) => state.addToast);

  const rows = list.status === "ready" ? list.rows : list.status === "error" ? list.previous?.rows ?? [] : [];
  const summary = list.status === "ready" ? list.summary : list.status === "error" ? list.previous?.summary ?? null : null;
  const openId = target?.id ?? null;
  useEffect(() => { openIdRef.current = openId; });

  /** Reads the pipeline from its start; `keep` rows keeps as many as are shown. */
  const readList = useCallback((keep = PAGE): void => {
    const owns = listRequest.begin();
    const stage = filter === "all" ? undefined : filter;
    getPipeline({ order: "due", limit: Math.min(200, Math.max(PAGE, keep)), ...(stage === undefined ? {} : { stage }) })
      .then((next) => { if (owns()) setList({ status: "ready", summary: next, rows: next.opportunities }); })
      .catch(() => {
        if (!owns()) return;
        setList((current) => ({
          status: "error",
          previous: current.status === "ready" ? { summary: current.summary, rows: current.rows } : current.status === "error" ? current.previous : null,
        }));
      });
  }, [filter, listRequest]);

  // Reads the ledger as it is on screen now, for an answer that lands after the
  // person has pressed another stage or closed the new deal's form; `extra`
  // keeps room for a deal just opened. Nothing is read once the desk is left.
  // Kept with the drawing itself: on a slow device an answer can land between
  // the drawing and an effect after it, and would count the rows from before.
  const readShownRef = useRef<((extra: number) => void) | null>(null);
  const shownCount = rows.length;
  useLayoutEffect(() => {
    readShownRef.current = (extra) => { readList(Math.max(PAGE, shownCount + extra)); };
    return () => { readShownRef.current = null; };
  }, [readList, shownCount]);

  useEffect(() => {
    setList({ status: "loading" });
    readList();
  }, [readList]);

  // The server counts what is due by the venue's calendar day. When that day
  // turns while the desk is open, the pipeline is read again, quietly, so the
  // sentence's counts and the ledger's groups are of the same day.
  const venueToday = venueCalendarDate(new Date(nowMs).toISOString());
  const readOnDayRef = useRef(venueToday);
  useEffect(() => {
    if (readOnDayRef.current === venueToday) return;
    readOnDayRef.current = venueToday;
    readList(Math.max(PAGE, shownCount));
  }, [venueToday, readList, shownCount]);

  const readingMore = loadingMore === rows;
  const loadMore = (): void => {
    if (list.status !== "ready" || readingMore) return;
    const current = list;
    const stage = filter === "all" ? undefined : filter;
    setLoadingMore(current.rows);
    getPipeline({ order: "due", limit: PAGE, offset: current.rows.length, ...(stage === undefined ? {} : { stage }) })
      .then((next) => {
        setList((latest) => latest.status !== "ready" || latest.rows !== current.rows ? latest : {
          status: "ready", summary: next,
          rows: [...current.rows, ...next.opportunities.filter((row) => !current.rows.some((shown) => shown.id === row.id))],
        });
      })
      .catch(() => {
        setList((latest) => latest.status !== "ready" || latest.rows !== current.rows ? latest : { status: "error", previous: latest });
      })
      .finally(() => { setLoadingMore((pressed) => pressed === current.rows ? null : pressed); });
  };

  // ---------------------------------------------------------------------------
  // The open deal
  // ---------------------------------------------------------------------------

  useEffect(() => {
    if (target === null) {
      setDetail({ status: "idle" });
      return;
    }
    let current = true;
    const { id, quietly } = target;
    if (!quietly) setDetail({ status: "loading", id });
    getOpportunity(id)
      .then((next) => { if (current) setDetail({ status: "ready", detail: next }); })
      .catch((error: unknown) => {
        if (!current) return;
        const failed: DetailState = error instanceof ApiError && error.status === 404 ? { status: "missing", id } : { status: "error", id };
        // A quiet re-read that fails keeps a deal already shown as it was last read. But one that cut short the
        // first read of a deal opened anew has nothing to keep: the panel says the deal could not be opened,
        // with Try again, and never stays on "Opening the deal…".
        setDetail((state) => !quietly || (state.status === "loading" && state.id === id) ? failed : state);
      });
    return () => { current = false; };
  }, [target]);

  // The address follows the deal that is open.
  const targetId = target?.id ?? null;
  // Each opening of a panel, counted: a deal left and opened again is a new
  // panel with its editors closed and what was typed gone, so a save made in
  // the first is away from it though the same deal is open.
  useEffect(() => {
    openingRef.current += 1;
    return () => { openingRef.current += 1; };
  }, [targetId]);
  useEffect(() => {
    if (reportedRef.current === targetId) return;
    reportedRef.current = targetId;
    onShownRef.current?.(targetId);
  }, [targetId]);

  const openDeal = useCallback((id: string, byReader: boolean): void => {
    if (byReader) focusPanelRef.current = true;
    setFailure(null);
    setAnnouncement(null);
    setStampKey(null);
    // A deal with a change still out is shown saving, wherever it was left.
    setSaving(outRef.current.get(id) ?? null);
    setTarget((current) => {
      if (current?.id === id) {
        if (byReader) panelHeadingRef.current?.focus();
        return current;
      }
      return { id, read: 0, quietly: false };
    });
  }, []);

  const readAgain = useCallback((id: string, quietly: boolean): void => {
    setTarget((current) => current?.id === id ? { id, read: current.read + 1, quietly } : current);
  }, []);

  // A note kept from the header, or taken back there, may be on the deal that is open.
  const noteChanges = useNoteChanges();
  const readAtChangeRef = useRef(noteChanges);
  useEffect(() => {
    if (readAtChangeRef.current === noteChanges) return;
    readAtChangeRef.current = noteChanges;
    if (openIdRef.current !== null) readAgain(openIdRef.current, true);
  }, [noteChanges, readAgain]);

  const closeDeal = useCallback((): void => {
    setTarget((current) => {
      returnFocusRef.current = current?.id ?? null;
      return null;
    });
    setFailure(null);
  }, []);

  // A deal linked from the address opens beside the ledger; the browser's
  // Back closes it, and a reader who was in it returns to its row.
  useEffect(() => {
    if (opportunityId !== null) {
      openDeal(opportunityId, false);
      return;
    }
    setTarget((current) => {
      if (current === null) return current;
      const active = document.activeElement;
      if (active === null || active === document.body || active.closest(".pl-panel") !== null) returnFocusRef.current = current.id;
      return null;
    });
  }, [opportunityId, openDeal]);

  // Focus follows the reader into a deal they opened, and back to its row
  // once the deal is closed and the ledger is on screen again.
  useEffect(() => {
    if (detail.status === "ready" && focusPanelRef.current) {
      focusPanelRef.current = false;
      panelHeadingRef.current?.focus();
    }
    if (detail.status === "idle" && returnFocusRef.current !== null) {
      const id = returnFocusRef.current;
      returnFocusRef.current = null;
      document.querySelector<HTMLElement>(`button[data-deal-id="${CSS.escape(id)}"]`)?.focus();
    }
  }, [detail]);

  const stepTo = (direction: 1 | -1): void => {
    const ordered = groupByDue(rows, nowMs).flatMap((group) => group.rows);
    const index = ordered.findIndex((row) => row.id === openId);
    const next = ordered[index + direction];
    if (index >= 0 && next !== undefined) openDeal(next.id, true);
  };

  // ---------------------------------------------------------------------------
  // What the panel changes; each re-reads the deal and the ledger quietly.
  // ---------------------------------------------------------------------------

  const current = detail.status === "ready" ? detail.detail : null;

  const afterChange = (id: string): void => {
    readAgain(id, true);
    readShownRef.current?.(0);
  };

  /** The guests just given: at once on the deal and in its row, whatever becomes of the readings that follow. */
  const onGuestNumbers = (id: string, given: number | null): void => {
    if (given !== null) {
      const withThem = (row: PipelineOpportunity): PipelineOpportunity => (row.id === id ? { ...row, guestCount: given } : row);
      setDetail((state) => state.status === "ready" && state.detail.opportunity.id === id
        ? { status: "ready", detail: { ...state.detail, opportunity: { ...state.detail.opportunity, guestCount: given } } } : state);
      setList((state) => state.status === "ready" ? { ...state, rows: state.rows.map(withThem) }
        : state.status === "error" && state.previous !== null ? { ...state, previous: { ...state.previous, rows: state.previous.rows.map(withThem) } } : state);
    }
    afterChange(id);
  };

  /** Reads the deal to tell what became of a change that got no answer, and shows it as it stands; null when it cannot be read either. */
  const readToTell = async (id: string): Promise<DealDetail | null> => {
    const read = await answeredWithin(getOpportunity(id).catch(() => null), READ_LIMIT_MS);
    const now = read.answered ? read.value : null;
    if (now !== null) setDetail((state) => state.status === "ready" && state.detail.opportunity.id === id ? { status: "ready", detail: now } : state);
    return now;
  };

  const attempt = async (
    where: NonNullable<Failure>["where"],
    busy: DealSaving,
    /** Makes the change, and answers what to say of it. */
    work: () => Promise<string | null>,
    /** What the person is doing, in words that begin a sentence's middle: for
     *  a notice if it fails once they have gone to another deal. */
    doing: string,
    more: {
      /** Says a failure that is a colleague's change refused, and answers how
       *  the change ended; null for any other failure. */
      readonly saidRefused?: (error: unknown) => Promise<SeenSave | null>;
      /** The change is a closing: what fails is said with its form, and goes with it. */
      readonly closing?: boolean;
      /** By the deal read again when no answer came: what to say if the change is there, or null if it is not. */
      readonly landed?: (now: DealDetail) => string | null;
      /** By the same reading, when it is not there: what to say if a colleague has changed that very thing since, so
       *  that nobody can tell whether this came first; or null if it stands as it did. */
      readonly overtaken?: (now: DealDetail) => string | null;
      /** What to say when it did not save, if not the place's own words. */
      readonly failed?: string;
    } = {},
  ): Promise<SeenSave> => {
    if (current === null || saving !== null) return { kind: "failed" };
    const { id, title } = current.opportunity;
    if (outRef.current.has(id)) return { kind: "failed" };
    // Taken now: the person may have gone to another deal, or signed out, when
    // it answers. What became of this one is then not said on the panel open
    // now, as if it were that deal's, but in a notice that names this one.
    const opening = openingRef.current;
    const person = user?.id ?? null;
    outRef.current.set(id, busy);
    setSaving(busy);
    setFailure(null);
    const saved = (said: string | null): SeenSave => {
      if (said !== null) {
        if (openingRef.current === opening) setAnnouncement(said);
        else addToast(said.startsWith(title) ? said : `${title}: ${said}`, "success", { person });
      }
      afterChange(id);
      return { kind: "saved" };
    };
    try {
      return saved(await work());
    } catch (error: unknown) {
      // A colleague changed the deal's next step or its date since this screen
      // read it: said, with the deal shown as it stands, and read again.
      const refused = more.saidRefused === undefined ? null : await more.saidRefused(error);
      if (refused !== null) {
        afterChange(id);
        return refused;
      }
      const silent = answerUnknown(error);
      const now = silent ? await readToTell(id) : null;
      const said = now === null ? null : more.landed?.(now) ?? null;
      if (said !== null) return saved(said);
      const overtaken = now === null ? null : more.overtaken?.(now) ?? null;
      const cannotTell = silent && now === null;
      if (openingRef.current !== opening) {
        addToast((cannotTell || overtaken !== null ? noAnswerAwayWords : notDoneAwayWords)(title, doing), "error", { stay: true, person });
        afterChange(id);
        return { kind: "failed" };
      }
      // The deal moved on since this screen read it: a move it no longer
      // allows, or a colleague's move that landed first.
      const movedOn = error instanceof ApiError && MOVED_ON_CODES.includes(error.code);
      const reason = movedOn
        ? "That move is not open from this stage any more. The deal has been read again."
        : overtaken ?? (cannotTell ? CANNOT_TELL_WORDS[where] : more.failed ?? FAILURE_WORDS[where]);
      setFailure({ where, message: reason, ofForm: more.closing === true });
      if (movedOn) afterChange(id);
      return { kind: "failed" };
    } finally {
      outRef.current.delete(id);
      if (openIdRef.current === id) setSaving(null);
    }
  };

  const applyDeal = (next: Opportunity): void => {
    setDetail((state) => state.status === "ready" && state.detail.opportunity.id === next.id
      ? { status: "ready", detail: { ...state.detail, opportunity: next } } : state);
  };

  /** Lists a proposal just drafted under its deal, newest first as the API
   *  answers them, without waiting for the deal to be read again: the deal
   *  then offers the move alone, never a second draft. */
  const showDraft = (dealId: string, draft: StaffProposal): void => {
    setDetail((state) => state.status === "ready" && state.detail.opportunity.id === dealId
      ? { status: "ready", detail: { ...state.detail, proposals: [draft, ...state.detail.proposals.filter((shown) => shown.id !== draft.id)] } }
      : state);
  };

  /**
   * A move replaces the deal's next step with its stage's own and clears its
   * date, so it says what the person saw of both. Refused because a colleague
   * changed either since, nothing is moved: the refusal is said where the move
   * was made, with the deal shown as it stands, or, if the person has gone to
   * another deal by then, in a notice that stays for them, naming the deal.
   * Answers how the move ended once it has said so, and null for any other
   * failure. `overtaken` is said when the deal left its stage as the move
   * landed, for a move whose words stay on the panel.
   */
  const refusedMoveSaid = (
    deal: Opportunity,
    seen: OpportunitySeen,
    words: { readonly here: (at: string) => string; readonly away: string; readonly overtaken?: string },
  ): ((error: unknown) => Promise<SeenSave | null>) => {
    // Taken now: the person may have gone, or signed out, when it answers.
    const opening = openingRef.current;
    const person = user?.id ?? null;
    return async (error: unknown): Promise<SeenSave | null> => {
      if (words.overtaken !== undefined && error instanceof ApiError && error.code === STAGE_CHANGED) {
        if (openingRef.current !== opening) addToast(words.away, "error", { stay: true, person });
        else setFailure({ where: "step", message: words.overtaken, ofForm: true });
        return { kind: "failed" };
      }
      const changed = await dealChangedSinceSeen(error, deal.id, seen, {}, getOpportunity).catch(() => null);
      if (changed === null) return null;
      if (openingRef.current !== opening) {
        addToast(words.away, "error", { stay: true, person });
        return { kind: "failed" };
      }
      applyDeal(changed.opportunity);
      setFailure({ where: "step", message: words.here(changed.opportunity.updatedAt), ofForm: words.overtaken !== undefined });
      return { kind: "changed", standing: changed.opportunity };
    };
  };

  const onMove = (to: string, seen: SeenStep, closing: Closing | null): Promise<SeenSave> => {
    if (current === null) return Promise.resolve<SeenSave>({ kind: "failed" });
    const deal = current.opportunity;
    const given = closing?.given ?? [];
    const saidRefused = refusedMoveSaid(deal, seen, {
      here: (at) => notMovedWords(at, nowMs, closing !== null),
      away: refusedMoveAwayWords(deal.title, { to: dealStageWords(to), given, drafted: false }),
      ...(closing === null ? {} : { overtaken: CLOSING_OVERTAKEN }),
    });
    const opening = openingRef.current;
    // The deal as the move left it, for what the panel then says of its step.
    let standing: SeenStep | null = null;
    const madeWords = `${deal.title} is now ${dealStageWords(to).toLowerCase()}.`;
    return attempt("step", "step", async () => {
      // Who won rides the move to lost, with its reason, when it was said.
      const lostTo = closing?.lostTo ?? null;
      const input = { stage: to, note: closing?.reason ?? null, ...(lostTo === null ? {} : { lostTo }), seen };
      const updated = await moveOpportunityAsSeen(deal.id, input, updateOpportunity);
      standing = updated;
      applyDeal(updated);
      if (openingRef.current === opening) setStampKey(Date.now());
      return madeWords;
    }, moveWords(dealStageWords(to), given), {
      saidRefused, closing: closing !== null,
      // A deal found closed may be a colleague's closing: it is this one only when the record holds all that was given.
      landed: (now) => {
        if (now.opportunity.stage !== to || (closing !== null && !closingStands(to, closing, now.history[0]))) return null;
        standing = now.opportunity;
        return madeWords;
      },
      overtaken: (now) => now.opportunity.stage === deal.stage ? null
        : `${noAnswerMovedWords("that move", dealStageWords(now.opportunity.stage))}${closing === null ? "" : " Your words are still here."}`,
    })
      .then((outcome) => outcome.kind === "saved" && standing !== null ? { kind: "saved", standing } : outcome);
  };

  const onDraftProposal = (seen: SeenStep): Promise<SeenSave> => {
    if (current === null) return Promise.resolve<SeenSave>({ kind: "failed" });
    const deal = current.opportunity;
    const refused = refusedMoveSaid(deal, seen, {
      here: (at) => draftNotMovedWords(at, nowMs),
      away: refusedMoveAwayWords(deal.title, { to: dealStageWords("proposal_drafting"), given: [], drafted: true }),
    });
    const opening = openingRef.current;
    const person = user?.id ?? null;
    // How the move ended, once the draft is made.
    let moved: SeenSave = { kind: "saved" };
    return attempt("step", "step", async () => {
      const draft = await createProposal({
        // The server brings the deal's enquiry and that enquiry's layout.
        venueId: deal.venueId, opportunityId: deal.id, title: `${deal.title} proposal`,
      });
      showDraft(deal.id, draft);
      const from = asStage(deal.stage);
      if (from !== null && isValidOpportunityStageTransition(from, "proposal_drafting")) {
        try {
          const updated = await moveOpportunityAsSeen(deal.id, { stage: "proposal_drafting", note: "Proposal draft created", seen }, updateOpportunity);
          applyDeal(updated);
          moved = { kind: "saved", standing: updated };
          if (openingRef.current === opening) setStampKey(Date.now());
        } catch (caught: unknown) {
          // The proposal exists; what became of the move alone is said.
          const said = await refused(caught);
          const silent = said === null && answerUnknown(caught);
          const now = silent ? await readToTell(deal.id) : null;
          if (now?.opportunity.stage === "proposal_drafting") {
            moved = { kind: "saved", standing: now.opportunity };
            showDraft(deal.id, draft);
            return DRAFT_MADE;
          }
          moved = said ?? { kind: "failed" };
          // Listed once more: a re-read begun before the draft was made may
          // have landed over it while its move was out.
          showDraft(deal.id, draft);
          if (said === null) {
            const words = silent && now === null
              ? "The proposal draft is made. No answer came about the deal's move to Proposal drafting, and the deal could not be read again."
              : now !== null && now.opportunity.stage !== deal.stage
                ? `The proposal draft is made. ${noAnswerMovedWords("the deal's move to Proposal drafting", dealStageWords(now.opportunity.stage))}`
                : "The proposal draft is made, but the deal did not move to Proposal drafting.";
            if (openingRef.current === opening) setFailure({ where: "step", message: words });
            else addToast(`${deal.title}: ${words}`, "error", { stay: true, person });
          }
          return null;
        }
      }
      return DRAFT_MADE;
    }, "the proposal draft", {
      landed: (now) => now.proposals.some((made) => made.createdBy === person && !current.proposals.some((shown) => shown.id === made.id)) ? DRAFT_MADE : null,
    }).then((outcome) => outcome.kind === "saved" ? moved : outcome);
  };

  /**
   * A value or a next step, saved as the person saw it. Refused because a
   * colleague changed one of its fields since, nothing is written: the panel
   * takes the deal as it stands, says so where the save was made, and the
   * editor keeps what was typed beside what was saved.
   */
  const saveAsSeen = async (
    where: "value" | "next",
    change: { readonly estimatedValueMinor?: number; readonly nextAction?: string; readonly nextActionDueAt?: string | null },
    seen: OpportunitySeen,
    typed: boolean,
    said: string,
    /** What the person typed, for a notice if they have moved on by then. */
    typedWords: string,
  ): Promise<SeenSave> => {
    if (current === null || saving !== null) return { kind: "failed" };
    const id = current.opportunity.id;
    // A second save waits for the first, though the person left the deal and
    // came back while it was out.
    if (outRef.current.has(id)) return { kind: "failed" };
    // Taken now: the person may have moved to another deal when it answers.
    const title = current.opportunity.title;
    // The person it is made for, taken now: a notice that holds their words is
    // shown to them alone, though they may have signed out when it answers.
    const person = user?.id ?? null;
    const opening = openingRef.current;
    outRef.current.set(id, where);
    setSaving(where);
    setFailure(null);
    const saved = (): SeenSave => {
      if (openIdRef.current === id) setAnnouncement(said);
      afterChange(id);
      return { kind: "saved" };
    };
    try {
      applyDeal(await updateOpportunity(id, { ...change, seen }));
      return saved();
    } catch (error: unknown) {
      const refused = await dealChangedSinceSeen(error, id, seen, change, getOpportunity).catch(() => null);
      const silent = refused === null && answerUnknown(error);
      const now = silent ? await readToTell(id) : null;
      if (now !== null && opportunityFieldsChangedSinceSeen(now.opportunity, change, {}).length === 0) return saved();
      // No answer came, and a colleague's newer value stands there: it is shown beside what was typed, as when the
      // server refuses, but nobody can tell whether this save came before theirs.
      const overtaken = now !== null && opportunityFieldsChangedSinceSeen(now.opportunity, seen, change).length > 0;
      const changed = overtaken ? now : refused;
      const cannotTell = silent && now === null;
      // The panel it was made in has gone: the person moved to another deal,
      // or left the desk, or came back to this deal in a panel opened anew,
      // where nothing is typed. Nothing is said on the panel open now beside
      // words it does not hold; a notice naming the deal says its save did
      // not land, and the deal is read afresh if it is open.
      if (openingRef.current !== opening) {
        // It stays until it is dismissed: their words went with the panel.
        const away = { what: where === "value" ? "value" as const : "next step" as const, typed: typedWords };
        addToast(cannotTell || overtaken ? noAnswerAwayWords(title, typedChangeWords(away)) : changed === null ? failedAwayWords(title, away) : refusedAwayWords(title, away),
          "error", { stay: true, person });
        if (changed !== null && openIdRef.current === id) readAgain(id, true);
        return { kind: "failed" };
      }
      if (changed === null) {
        setFailure({ where, message: (cannotTell ? CANNOT_TELL_WORDS : FAILURE_WORDS)[where] });
        return { kind: "failed" };
      }
      applyDeal(changed.opportunity);
      const at = changed.opportunity.updatedAt;
      setFailure({
        where, message: overtaken ? noAnswerChangedWords(at, nowMs, typed) : typed ? notSavedWords("deal", at, nowMs) : notChangedWords("deal", at, nowMs),
      });
      afterChange(id);
      return { kind: "changed", standing: changed.opportunity };
    } finally {
      outRef.current.delete(id);
      if (openIdRef.current === id) setSaving(null);
    }
  };

  const onSaveValue = (minor: number, seen: number, typed: boolean): Promise<SeenSave> =>
    saveAsSeen("value", { estimatedValueMinor: minor }, { estimatedValueMinor: seen }, typed, "The value is saved.",
      formatMinorAsCurrency(minor, current?.opportunity.currency ?? "GBP").replace(/\.00$/u, ""));

  const onSaveNext = (change: NextStepChange, seen: NextStepChange): Promise<SeenSave> =>
    saveAsSeen("next", change, seen, true, "The next step is saved.", typedStepWords(change));

  const onAddTask = (title: string, dueAt: string | null): Promise<boolean> => attempt("task", "task", async () => {
    if (current === null) return null;
    await addFollowUpTask(current.opportunity.id, title, dueAt);
    return `Follow-up added: ${title}.`;
  }, `the follow-up "${title}"`, {
    // One added here is given to the person who added it.
    landed: (now) => now.tasks.some((task) => task.title === title.trim() && sameMoment(task.dueAt, dueAt) && task.assignedTo === user?.id
      && !(current?.tasks.some((shown) => shown.id === task.id) ?? false))
      ? `Follow-up added: ${title}.` : null,
  }).then(wentThrough);

  const onCompleteTask = (task: FollowUpTask): void => {
    void attempt("task", { task: task.id }, async () => {
      if (current === null) return null;
      await updateFollowUpTaskStatus(current.opportunity.id, task.id, "done");
      return `${task.title}: done.`;
    }, `marking "${task.title}" done`, {
      landed: (now) => now.tasks.some((shown) => shown.id === task.id && shown.status === "done") ? `${task.title}: done.` : null,
      failed: "The follow-up did not save. It is as it was.",
    });
  };

  const onAddNote = (body: string): Promise<boolean> => attempt("note", "note", async () => {
    if (current === null) return null;
    await addOpportunityActivity(current.opportunity.id, body);
    return "The note is added.";
  }, `the note "${body}"`, {
    landed: (now) => now.activities.some((note) => note.body === body.trim() && note.createdBy === user?.id && !(current?.activities.some((shown) => shown.id === note.id) ?? false))
      ? "The note is added." : null,
  }).then(wentThrough);

  // ---------------------------------------------------------------------------
  // The desk
  // ---------------------------------------------------------------------------

  const onDeskKey = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== "Escape" || event.defaultPrevented || openId === null || isEditable(event.target)) return;
    event.preventDefault();
    closeDeal();
  };

  const greeting = deskGreeting(nowMs, user?.name ?? null);
  const year = venueYear(nowMs);
  const counts = summary?.stageCounts ?? null;
  const openCount = counts === null ? 0 : LIVE_STAGES.reduce((sum, stage) => sum + (counts[stage] ?? 0), 0);
  const sentence = summary === null ? null : pipelineSummary({
    due: summary.due ?? null, openCount, openValueMinor: summary.pipelineValueMinor ?? null, currency: summary.currency ?? "GBP",
  });
  const total = summary?.page?.total ?? null;
  const showSheet = wide || openId === null;
  const openIndex = rows.findIndex((row) => row.id === openId);

  return (
    <div className={`enq-desk pl-desk${wide ? "" : " enq-desk--single"}`} data-register="ivory" onKeyDown={onDeskKey}>
      {showSheet && (
        <section className="enq-sheet" aria-labelledby={titleId}>
          <header className="enq-head pl-head">
            <p className="enq-greeting">
              <span>{greeting.date}</span>
              <span aria-hidden="true">·</span>
              <span>{greeting.greeting}</span>
            </p>
            <div className="pl-title">
              <h1 id={titleId}>Pipeline</h1>
              <button type="button" className="enq-quiet pl-new" aria-expanded={creating} onClick={() => { setCreating((open) => !open); }}>
                <Plus size={16} aria-hidden="true" /> New deal
              </button>
            </div>
            {sentence !== null && <SummarySentence parts={sentence} />}
          </header>

          {creating && (
            <NewDeal venueId={user?.venueId ?? null} onCancel={() => { setCreating(false); }}
              onListChanged={() => { readShownRef.current?.(1); }}
              onCreated={(id) => { setCreating(false); openDeal(id, true); }} />
          )}

          <PipelineStages filter={filter} counts={counts} values={summary?.stageValues ?? null} currency={summary?.currency ?? "GBP"}
            onFilter={(next) => { setFilter(next); }} />

          {list.status === "loading" && <ActivityStatus className="enq-sheet__activity">Reading the pipeline…</ActivityStatus>}
          {list.status === "error" && (
            <div className="enq-notice enq-notice--alert" role="alert">
              <p>{list.previous === null ? "The pipeline could not be read." : "The pipeline could not be read again. This is how it last stood."}</p>
              <button type="button" className="enq-button" onClick={() => { readList(Math.max(PAGE, rows.length)); }}>Try again</button>
            </div>
          )}
          {list.status === "ready" && rows.length === 0 && (
            <div className="enq-empty">
              <h2>{filter === "all" ? "No deals yet" : `Nothing at ${dealStageWords(filter)}`}</h2>
              <p>{filter === "all" ? "A deal is opened from an enquiry on the Enquiries desk, or with New deal." : "Choose All open to see every deal."}</p>
            </div>
          )}

          <PipelineLedger rows={rows} selectedId={openId} nowMs={nowMs} year={year} onOpen={(deal) => { openDeal(deal.id, true); }} />

          {total !== null && total > rows.length && list.status === "ready" && (
            <div className="enq-more">
              <button type="button" className="enq-button" onClick={loadMore} disabled={readingMore} aria-busy={readingMore}>
                {readingMore && <ActivityIndicator size={18} />}
                {readingMore ? "Reading more…" : `Show more (${(total - rows.length).toLocaleString("en-GB")} more)`}
              </button>
            </div>
          )}
        </section>
      )}

      {detail.status === "ready" ? (
        <DealPanel
          key={detail.detail.opportunity.id}
          detail={detail.detail}
          nowMs={nowMs}
          saving={saving}
          failure={failure}
          announcement={announcement}
          stampKey={stampKey}
          headingRef={panelHeadingRef}
          navigation={{
            layout: wide ? "wide" : "single",
            canPrevious: openIndex > 0,
            canNext: openIndex >= 0 && openIndex < rows.length - 1,
            onClose: closeDeal,
            onStep: stepTo,
          }}
          onMove={onMove}
          onDraftProposal={onDraftProposal}
          onSaveValue={onSaveValue}
          onSaveNext={onSaveNext}
          onAddTask={onAddTask}
          onCompleteTask={onCompleteTask}
          onAddNote={onAddNote}
          onDismissFailure={(where) => { setFailure((shown) => shown?.where === where ? null : shown); }}
          onGuestNumbers={onGuestNumbers}
          onOpenProposal={(id) => { onOpenProposal?.(id); }}
          onOpenClient={onOpenClient}
        />
      ) : detail.status !== "idle" ? (
        <section className="enq-panel pl-panel" data-register="forest" aria-label="Deal" aria-busy={detail.status === "loading"}>
          <div className="enq-panel__body">
            <div className="enq-panel__bar">
              <span />
              <button type="button" className="enq-close" onClick={closeDeal} aria-label="Close deal"><X size={18} aria-hidden="true" /></button>
            </div>
            {detail.status === "loading" && <ActivityStatus variant="panel">Opening the deal…</ActivityStatus>}
            {detail.status === "missing" && (
              <p className="enq-next__hint" role="alert" data-testid="opportunity-detail-error">This deal is not on the pipeline any more.</p>
            )}
            {detail.status === "error" && (
              <>
                <p className="enq-next__hint" role="alert" data-testid="opportunity-detail-error">The deal could not be opened.</p>
                <div className="enq-actions">
                  <button type="button" className="enq-quiet" onClick={() => { readAgain(detail.id, false); }}>Try again</button>
                </div>
              </>
            )}
          </div>
        </section>
      ) : wide ? (
        <PipelineOverview tasks={summary?.todayTasks ?? null} total={summary?.page?.taskTotal ?? null} nowMs={nowMs}
          onOpenDeal={(id) => { openDeal(id, true); }} />
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// A new deal, for one that did not start as an enquiry
// ---------------------------------------------------------------------------

function dealValueRefusal(typed: string): string {
  return poundsRefusal(typed, "Enter the value in pounds, like 18,400 or 18,400.50.");
}

const DEAL_UNHEARD = "No answer came, so the deal may have been opened. Press again: if it was, you are taken to it, and no second one is opened.";
const DEAL_UNHEARD_AWAY = "No answer came, so the deal may have been opened. Look for it in the pipeline before you open it again.";
const DEAL_REFUSED = "The deal was not opened. Nothing was saved; try again.";
const DEAL_REFUSED_AWAY = "The deal was not opened. Nothing was saved.";
/** Refused, but only this press: the one before it was never answered. */
const DEAL_REFUSED_AFTER_UNHEARD = "This press was refused, and no answer came to the one before it, so the deal may be open already. Look for it in the pipeline before you open it again.";

function NewDeal({ venueId, onCancel, onListChanged, onCreated }: {
  readonly venueId: string | null;
  readonly onCancel: () => void;
  /** The deal stands in the list by now, or may: no answer came to a press. */
  readonly onListChanged: () => void;
  /** Only while the form stands: a second one may be open by then. */
  readonly onCreated: (opportunityId: string) => void;
}): ReactElement {
  const headingId = useId();
  const [title, setTitle] = useState("");
  const [day, setDay] = useState("");
  const [guests, setGuests] = useState("");
  const [pounds, setPounds] = useState("");
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const valueRef = useRef<HTMLInputElement>(null);
  const worth = useFigureFault(pounds, parsePoundsToMinor, dealValueRefusal);
  const person = useAuthStore((state) => state.user?.id ?? null);
  const addToast = useToastStore((state) => state.addToast);
  // Chosen once for this form, so that the same deal asked for again is the same deal.
  const dealIdRef = useRef<string | null>(null);
  const unheardRef = useRef(false);
  const standingRef = useRef(false);

  useEffect(() => { titleRef.current?.focus(); }, []);
  useEffect(() => {
    standingRef.current = true;
    return () => { standingRef.current = false; };
  }, []);

  // Nothing is read, or opened, with the next person's sign-in.
  const stillThem = (): boolean => (useAuthStore.getState().user?.id ?? null) === person;
  const listMayHaveChanged = (): void => { if (stillThem()) onListChanged(); };

  /** Beside the form while it stands; after it, in a notice that names the deal. */
  const sayFailed = (name: string, error: unknown): void => {
    if (error instanceof ApiError && error.code === OPPORTUNITY_ID_TAKEN) dealIdRef.current = null;
    const lost = saveMayHaveLanded(error);
    const here = lost ? DEAL_UNHEARD : unheardRef.current ? DEAL_REFUSED_AFTER_UNHEARD : DEAL_REFUSED;
    const away = lost ? DEAL_UNHEARD_AWAY : unheardRef.current ? DEAL_REFUSED_AFTER_UNHEARD : DEAL_REFUSED_AWAY;
    if (lost) {
      unheardRef.current = true;
      listMayHaveChanged();
    }
    if (standingRef.current) setProblem(here);
    else addToast(`${name}: ${away}`, "error", { stay: true, person });
  };

  const create = (): void => {
    if (saving || title.trim() === "") return;
    if (venueId === null) {
      setProblem("Your account is not linked to a venue, so a deal cannot be opened here.");
      return;
    }
    const value = pounds.trim() === "" ? 0 : parsePoundsToMinor(pounds);
    if (value === null) {
      setProblem(null);
      worth.refuse();
      valueRef.current?.focus();
      return;
    }
    const guestCount = guests.trim() === "" ? null : Number(guests);
    if (guestCount !== null && (!Number.isInteger(guestCount) || guestCount < 0)) {
      setProblem("Enter the guests as a whole number.");
      return;
    }
    setSaving(true);
    setProblem(null);
    dealIdRef.current ??= newOperationId();
    const typed = {
      title: title.trim(), estimatedValueMinor: value, guestCount,
      preferredDate: /^\d{4}-\d{2}-\d{2}$/u.test(day) ? day : null,
    };
    createOpportunity({ id: dealIdRef.current, venueId, ...typed })
      .then(({ opportunity, alreadyOpened }) => {
        const beside = alreadyOpened ? typedBesideOpened(typed, opportunity) : [];
        if (beside.length > 0) {
          addToast(`${opportunity.title}: an earlier press had opened this deal, and it ${standingRef.current ? "is shown as it stands" : "stands in the pipeline"}. What you typed since is not in it: ${beside.join(", ")}.`,
            "info", { stay: true, person });
        }
        listMayHaveChanged();
        if (standingRef.current && stillThem()) onCreated(opportunity.id);
        else if (beside.length === 0) addToast(`${opportunity.title}: the deal is open, in the pipeline.`, "info", { person });
      }, (error: unknown) => { sayFailed(typed.title, error); })
      .finally(() => { setSaving(false); });
  };

  return (
    <form className="pl-new-deal" aria-labelledby={headingId} onSubmit={(event) => { event.preventDefault(); create(); }}
      onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); if (!saving) onCancel(); } }}>
      <h2 id={headingId}>A new deal</h2>
      <label className="pl-new-deal__title">
        <span>What it is</span>
        <input ref={titleRef} value={title} maxLength={200} required placeholder="Merchants' winter dinner" disabled={saving}
          data-testid="manual-opportunity-title" onChange={(event) => { setTitle(event.target.value); }} />
      </label>
      <label>
        <span>Event date</span>
        <input type="date" max="9999-12-31" value={day} disabled={saving} onChange={(event) => { setDay(event.target.value); }} />
      </label>
      <label>
        <span>Guests</span>
        <input inputMode="numeric" value={guests} disabled={saving} onChange={(event) => { setGuests(event.target.value); }} />
      </label>
      <label>
        <span>Estimated value, £</span>
        <input ref={valueRef} inputMode="decimal" value={pounds} disabled={saving} data-testid="manual-opportunity-value"
          aria-invalid={worth.fault !== null} aria-describedby={worth.fault === null ? undefined : worth.faultId}
          onBlur={worth.leave} onChange={(event) => { setPounds(event.target.value); }} />
      </label>
      <div className="enq-actions">
        <button type="submit" className="enq-cta" disabled={saving || title.trim() === ""} aria-busy={saving}>
          {saving && <ActivityIndicator size={18} />}
          {saving ? "Opening…" : "Open the deal"}
        </button>
        <button type="button" className="enq-quiet" disabled={saving} onClick={onCancel}>Cancel</button>
      </div>
      {(worth.fault ?? problem) !== null
        && <p className="enq-confirm__error" id={worth.faultId} role="alert" data-testid="manual-opportunity-error">{worth.fault ?? problem}</p>}
    </form>
  );
}
