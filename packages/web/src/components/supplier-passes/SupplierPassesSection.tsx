import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import { KeyRound, RefreshCw } from "lucide-react";
import { ApiError } from "../../api/client.js";
import {
  getEventSupplierPasses,
  withdrawSupplierPass,
  type SupplierPassBoard,
  type SupplierPassSummary,
} from "../../api/supplier-coordination.js";
import { saveMayHaveLanded } from "../../lib/may-have-landed.js";
import { focusInSight } from "../../lib/stay-in-sight.js";
import { ActivityStatus } from "../shared/Activity.js";
import { IssuePassSheet, type EmailOnItsWay, type IssuePassRequest } from "./IssuePassSheet.js";
import { emailKicker, emailLine, emailNeedsSomebody, emailSaid, emailedByWords } from "./pass-email-words.js";
import { SUPPLIER_PASSES_PLACE } from "./supplier-passes-link.js";
import { WithdrawQuestion } from "./WithdrawQuestion.js";
import {
  boardSummary,
  dayAndTime,
  lineChangedWords,
  linkWords,
  openQuestion,
  partsSummary,
  passState,
  planChangedWords,
  readWords,
  stopsBeforeTheEvent,
  wentOut,
  withdrawQuestion,
} from "./supplier-pass-words.js";
import "./supplier-passes.css";

// ---------------------------------------------------------------------------
// Supplier passes on the event board (A Door for Everyone Outside, stage 1).
//
// The call board for everyone outside the venue who has a part in the event:
// who has a pass, whether they have opened and read it, whether the plan has
// moved on since it was made, and any question they sent. The events team
// send, issue and withdraw passes here; a hallkeeper reads the same board. How
// each pass went out, and what became of its email, is said on its own line
// (pass-email-words.ts).
//
// The board is read beside the event board, never in front of it: a slow or
// failed read here never holds the rest of the page.
// ---------------------------------------------------------------------------

/** Passes change when a supplier opens or answers one; a minute is honest. */
const POLL_INTERVAL_MS = 60_000;
/** While an email is on its way the board is read this often, and this many times at most: by then the API knows what
 *  became of it. */
const GOING_AGAIN_MS = 10_000;
const GOING_AT_MOST = 9;

type BoardState =
  | { readonly kind: "loading" }
  | { readonly kind: "hidden" }
  | { readonly kind: "error" }
  | { readonly kind: "ready"; readonly board: SupplierPassBoard };

/** What a pass says first: the fact that decides what to do next. */
export function passKicker(pass: SupplierPassSummary): string {
  const state = passState(pass);
  if (state === "withdrawn") return "Withdrawn";
  if (openQuestion(pass) !== null) return "Question waiting";
  if (state === "draft") return pass.emailed === undefined ? "Not sent" : "Not sent yet";
  if (state === "ended") return "Ended";
  const byEmail = emailKicker(pass.emailed);
  // Its newest link did not reach them, whatever they read by an older one.
  if (byEmail !== null && emailNeedsSomebody(pass)) return byEmail;
  if (pass.acknowledgements.some((ack) => ack.status === "acknowledged")) return "Read";
  if (pass.openedAt !== null) return "Opened";
  // Making a link sends nothing, and an older API says nothing of emails.
  return byEmail ?? "Link ready";
}

function passTone(pass: SupplierPassSummary): "attention" | "settled" | "quiet" {
  const state = passState(pass);
  if (state === "withdrawn" || state === "ended") return "quiet";
  if (openQuestion(pass) !== null || emailNeedsSomebody(pass) || pass.planChangedAt !== null || (pass.eventLines?.changed.length ?? 0) > 0 || state === "draft") return "attention";
  if (pass.acknowledgements.some((ack) => ack.status === "acknowledged")) return "settled";
  return "quiet";
}

function madeWords(pass: SupplierPassSummary, timeZone: string): string {
  const when = dayAndTime(pass.createdAt, timeZone) ?? "";
  return pass.madeBy === null ? `Made ${when}.` : `Made ${when} by ${pass.madeBy.name}.`;
}

function failureWords(err: unknown, fallback: string): string {
  if (err instanceof ApiError && err.status === 403) return "Only the events team can change passes. Ask them to do it.";
  if (err instanceof ApiError && err.status === 409) return err.message;
  return fallback;
}

export function SupplierPassesSection({ eventId, came = false }: {
  readonly eventId: string;
  /** Somebody was sent here by a link, and finds this place, not the top of the page. */
  readonly came?: boolean;
}): ReactElement | null {
  const [state, setState] = useState<BoardState>({ kind: "loading" });
  /** `turn`: counted up each time the sheet is opened anew on a board that has just been read. */
  const [sheet, setSheet] = useState<{ readonly request: IssuePassRequest; readonly turn: number } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  /** The email of the last press, while it was on its way when that was answered: what became of it is said once it is known. */
  const [awaited, setAwaited] = useState<EmailOnItsWay | null>(null);
  const goingReads = useRef(0);
  const [rowError, setRowError] = useState<{ readonly passId: string; readonly message: string } | null>(null);
  // The pass whose withdrawal is being asked about.
  const [askingId, setAskingId] = useState<string | null>(null);
  const issueButtonRef = useRef<HTMLButtonElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  // Where the keyboard goes once the question has gone: back to its button after "Keep it", else to the heading.
  const withdrawButtons = useRef(new Map<string, HTMLButtonElement>());
  const askedBefore = useRef<string | null>(null);
  // Reads are numbered as they set out, so an older answer never overrides a
  // newer one, and one background read is out at a time.
  const readsIssued = useRef(0);
  const readsLanded = useRef(0);
  const inFlight = useRef<AbortController | null>(null);
  const currentEvent = useRef(eventId);
  currentEvent.current = eventId;

  // "first" shows the loading state; "changed" follows something this page
  // did, so it replaces any read already out (that read set out before the
  // change); "poll" is the quiet minute tick and never doubles up.
  // Answers whether the board was read.
  const read = useCallback((mode: "first" | "changed" | "poll"): Promise<boolean> => {
    if (inFlight.current !== null) {
      if (mode === "poll") return Promise.resolve(false);
      inFlight.current.abort();
    }
    const controller = new AbortController();
    inFlight.current = controller;
    readsIssued.current += 1;
    const seq = readsIssued.current;
    const forEvent = eventId;
    if (mode === "first") setState({ kind: "loading" });
    return getEventSupplierPasses(forEvent, controller.signal)
      .then((board) => {
        if (currentEvent.current !== forEvent || seq < readsLanded.current) return false;
        readsLanded.current = seq;
        setState({ kind: "ready", board });
        return true;
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted || currentEvent.current !== forEvent || seq < readsLanded.current) return false;
        // Not this person's board to see: the section stays out of the way.
        if (err instanceof ApiError && (err.status === 403 || err.status === 404)) {
          setState({ kind: "hidden" });
          return false;
        }
        // A failed refresh keeps the last good board on screen.
        setState((previous) => previous.kind === "ready" ? previous : { kind: "error" });
        return false;
      })
      .finally(() => {
        if (inFlight.current === controller) inFlight.current = null;
      });
  }, [eventId]);

  useEffect(() => {
    void read("first");
    return () => {
      inFlight.current?.abort();
      inFlight.current = null;
    };
  }, [read]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      void read("poll");
    }, POLL_INTERVAL_MS);
    return () => { window.clearInterval(timer); };
  }, [read]);

  // An email on its way is over in seconds, and nobody waits a minute to be told how it went.
  useEffect(() => {
    if (state.kind !== "ready" || !state.board.passes.some((pass) => pass.emailed?.email.state === "going")) {
      goingReads.current = 0;
      return;
    }
    if (goingReads.current >= GOING_AT_MOST) return;
    const timer = window.setTimeout(() => {
      goingReads.current += 1;
      void read("poll");
    }, GOING_AGAIN_MS);
    return () => { window.clearTimeout(timer); };
  }, [read, state]);

  useEffect(() => {
    if (awaited === null || state.kind !== "ready") return;
    const known = state.board.passes.find((pass) => pass.emailed?.id === awaited.emailId)?.emailed;
    if (known === undefined || known === null || known.email.state === "going") return;
    setNotice(emailSaid(known, awaited.holder, state.board.venueTimeZone, state.board.emailing?.testVenue === true));
    setAwaited(null);
  }, [awaited, state]);

  // At once, and again when the board has been read: what stands above it has come in meanwhile and moved it.
  const boardRead = state.kind === "ready";
  useEffect(() => {
    const heading = headingRef.current;
    if (!came || heading === null) return;
    const active = document.activeElement;
    if (!boardRead || active === null || active === document.body || active === heading) focusInSight(heading);
  }, [came, boardRead]);

  useEffect(() => {
    const before = askedBefore.current;
    askedBefore.current = askingId;
    if (before === null || askingId !== null) return;
    (withdrawButtons.current.get(before) ?? headingRef.current)?.focus({ preventScroll: true });
  }, [askingId]);

  const withdraw = useCallback((pass: SupplierPassSummary) => {
    if (busyId !== null) return;
    setBusyId(pass.id);
    setRowError(null);
    setNotice(null);
    void withdrawSupplierPass(pass.id)
      .then(() => {
        setNotice(pass.link === null
          ? `${pass.title}: pass withdrawn. It had no link, so nobody has it.`
          : wentOut(pass)
            ? `${pass.title}: pass withdrawn. Nobody is emailed: whoever has the link sees that it was withdrawn. What they confirmed stays on record.`
            : `${pass.title}: pass withdrawn. Whoever opens the link is told that it no longer opens; what they confirmed stays on record.`);
        setAwaited(null);
        withdrawButtons.current.delete(pass.id);
        setAskingId(null);
        void read("changed");
      })
      .catch((err: unknown) => {
        if (saveMayHaveLanded(err)) {
          setRowError({ passId: pass.id, message: "No answer came, so the pass may or may not be withdrawn. Press “Withdraw it” again: withdrawn twice is withdrawn once." });
          void read("changed");
          return;
        }
        setRowError({ passId: pass.id, message: failureWords(err, "The pass could not be withdrawn, so its link still opens. Try again.") });
      })
      .finally(() => { setBusyId(null); });
  }, [busyId, read]);

  const openSheet = useCallback((request: IssuePassRequest) => {
    setRowError(null);
    setSheet({ request, turn: 0 });
  }, []);
  const closeSheet = useCallback((changed: boolean, said?: string, going?: EmailOnItsWay) => {
    setSheet(null);
    if (said !== undefined) {
      setNotice(said);
      setAwaited(going ?? null);
    }
    if (changed) void read("changed");
    // The sheet gives the keyboard back to the button that opened it. Where that has gone, it goes to the one that is always here.
    window.requestAnimationFrame(() => {
      const active = document.activeElement;
      if (active === null || active === document.body) issueButtonRef.current?.focus({ preventScroll: true });
    });
  }, [read]);
  const boardIsOld = useCallback(() => { void read("changed"); }, [read]);
  const startAgain = useCallback(async (request: IssuePassRequest): Promise<boolean> => {
    const landed = await read("changed");
    if (landed) setSheet((open) => open === null ? null : { request, turn: open.turn + 1 });
    return landed;
  }, [read]);

  const board = state.kind === "ready" ? state.board : null;
  const [current, withdrawn] = useMemo(() => {
    const passes = board?.passes ?? [];
    return [
      passes.filter((pass) => passState(pass) !== "withdrawn"),
      passes.filter((pass) => passState(pass) === "withdrawn"),
    ] as const;
  }, [board]);

  if (state.kind === "hidden") return null;

  const subtitle = board === null
    ? "Who outside the venue has their part of this event, and whether they have read it."
    : board.handoff === null
      ? "Passes open once the layout is approved and compiled for this event."
      : boardSummary(board.passes);
  const canMakePasses = board !== null && board.canIssue && board.handoff !== null && board.scope.length > 0;

  const passItem = (pass: SupplierPassSummary): ReactElement => {
    const timeZone = board?.venueTimeZone ?? "Europe/London";
    const kind = passState(pass);
    const question = openQuestion(pass);
    const changed = kind === "withdrawn" ? null : planChangedWords(pass.planChangedAt, timeZone);
    const lines = kind === "withdrawn" ? [] : pass.eventLines?.changed ?? [];
    const stopsEarly = stopsBeforeTheEvent(pass, board?.eventLastMomentAt ?? null, timeZone, board?.canIssue === true);
    const asking = askingId === pass.id && (kind === "live" || kind === "draft");
    const mailed = kind === "withdrawn" || kind === "draft" ? null : emailLine(pass, timeZone, board?.emailing?.testVenue === true);
    const mailedBy = mailed === null || pass.emailed === undefined || pass.emailed === null ? null : emailedByWords(pass.emailed);
    // Where the board emails passes, one press sends this one, and its sheet has the message to copy too.
    const sends = board?.emailing !== undefined && board.emailing.refusal === null;
    const again = pass.emailed !== undefined && pass.emailed !== null;
    // Its email is on its way, and in a moment it is known what became of it: until then nobody sends it twice.
    const going = sends && pass.emailed?.email.state === "going";
    const actions: ReactElement[] = [];
    if (board?.canIssue === true) {
      const fresh = (
        <button
          key="fresh"
          type="button"
          className="supplier-passes-action"
          disabled={!canMakePasses || busyId !== null}
          onClick={() => { openSheet({ mode: "issue", replace: pass }); }}
        >
          Make a fresh pass
        </button>
      );
      if (kind === "live" || kind === "draft") {
        if (changed !== null || lines.length > 0 || stopsEarly !== null) actions.push(fresh);
        actions.push(
          <button
            key="link"
            type="button"
            className="supplier-passes-action"
            aria-label={!sends ? undefined : again ? `Send again: ${pass.title}'s pass` : `Send ${pass.title}'s pass`}
            disabled={busyId !== null}
            aria-disabled={going}
            onClick={() => { if (!going) openSheet({ mode: sends ? "send" : "link", pass }); }}
          >
            {sends ? again ? "Send again" : "Send" : kind === "draft" ? "Make the link" : "New link"}
          </button>,
          <button
            key="withdraw"
            ref={(button) => { if (button === null) withdrawButtons.current.delete(pass.id); else withdrawButtons.current.set(pass.id, button); }}
            type="button"
            className="supplier-passes-action is-withdraw"
            aria-label={`Withdraw ${pass.title}'s pass`}
            disabled={busyId !== null}
            onClick={() => { setRowError(null); setAskingId(pass.id); }}
          >
            Withdraw
          </button>,
        );
      } else {
        actions.push(fresh);
      }
    }
    return (
      <li key={pass.id} className="supplier-passes-item" data-tone={stopsEarly === null ? passTone(pass) : "attention"} data-state={kind}>
        <div className="supplier-passes-body">
          <span className="supplier-passes-kicker">{passKicker(pass)}</span>
          <h3>{pass.title}</h3>
          <p>{partsSummary(pass)}</p>
          {mailed !== null && <p className={emailNeedsSomebody(pass) ? "supplier-passes-changed" : undefined}>{mailed}</p>}
          <p>{readWords(pass, timeZone)}</p>
          {question !== null && (
            <blockquote className="supplier-passes-question">
              <p>{question.note ?? "They marked a question without a note."}</p>
              <footer>
                {question.acknowledgedByName === null ? "" : `Name given on the link: ${question.acknowledgedByName}. `}
                Sent {dayAndTime(question.createdAt, timeZone) ?? ""}.
              </footer>
            </blockquote>
          )}
          {stopsEarly !== null && <p className="supplier-passes-changed">{stopsEarly}</p>}
          {changed !== null && <p className="supplier-passes-changed">{changed} Make a fresh pass so they see it.</p>}
          {lines.length > 0 && (
            <div className="supplier-passes-changed">
              <p>The event has changed since this pass was made. {kind === "live" ? "Their page tells them to ask which to go by; a fresh pass says what stands now." : "A fresh pass says what stands now."}</p>
              <ul>{lines.map((line) => <li key={line.kind}>{lineChangedWords(line)}</li>)}</ul>
            </div>
          )}
          <small>{[madeWords(pass, timeZone), mailedBy, linkWords(pass, timeZone)].filter((words) => words !== null).join(" ")}</small>
          {rowError?.passId === pass.id && kind !== "withdrawn" && <p className="supplier-passes-error" role="alert">{rowError.message}</p>}
        </div>
        {asking && (
          <WithdrawQuestion
            question={withdrawQuestion(pass)}
            busy={busyId === pass.id}
            onWithdraw={() => { withdraw(pass); }}
            onKeep={() => { setRowError(null); setAskingId(null); }}
          />
        )}
        {!asking && actions.length > 0 && (
          <div className="supplier-passes-actions" aria-label={`${pass.title} pass actions`}>{actions}</div>
        )}
      </li>
    );
  };

  return (
    <section id={SUPPLIER_PASSES_PLACE} className="event-day-section supplier-passes" aria-labelledby="supplier-passes-heading">
      <div className="event-day-section-head supplier-passes-head">
        <KeyRound aria-hidden="true" />
        <div>
          <h2 id="supplier-passes-heading" ref={headingRef} tabIndex={-1}>Supplier passes</h2>
          <p>{subtitle}</p>
          {/* The one next step, always in the same place under the count. */}
          {board !== null && board.canIssue && (
            <button
              ref={issueButtonRef}
              type="button"
              className="event-day-button primary supplier-passes-issue"
              disabled={!canMakePasses}
              aria-describedby={canMakePasses ? undefined : "supplier-passes-why"}
              onClick={() => { openSheet({ mode: "issue", replace: null }); }}
            >
              Issue pass
            </button>
          )}
        </div>
      </div>

      <div className="supplier-passes-content">
        {state.kind === "loading" && <ActivityStatus>Reading the supplier passes…</ActivityStatus>}

        {state.kind === "error" && (
          <div className="supplier-passes-failed">
            <p>Couldn't read the supplier passes. Nothing about them has changed.</p>
            <button type="button" className="event-day-button secondary" onClick={() => { void read("first"); }}>
              <RefreshCw aria-hidden="true" />
              Read the passes again
            </button>
          </div>
        )}

        {board !== null && (
          <>
            {board.canIssue && !canMakePasses && (
              <p id="supplier-passes-why" className="event-day-muted">
                {board.handoff === null
                  ? "A pass shows a supplier their part of the approved layout, so there is nothing to send until it is approved and compiled."
                  : "The approved layout names no supplier parts yet. Add arrivals or notes for suppliers to the plan and compile it again."}
              </p>
            )}
            {!board.canIssue && board.passes.length > 0 && (
              <p className="event-day-muted">The events team issue and withdraw passes. Ask them for a change.</p>
            )}
            {/* Always here, so that a screen reader hears the words as they come. */}
            <p className="supplier-passes-notice" role="status">{notice}</p>
            {current.length > 0 && <ul className="supplier-passes-list">{current.map(passItem)}</ul>}
            {withdrawn.length > 0 && (
              <>
                <h3 className="supplier-passes-group">No longer open</h3>
                <ul className="supplier-passes-list is-withdrawn">{withdrawn.map(passItem)}</ul>
              </>
            )}
            {board.canIssue && board.passes.length > 0 && (
              <p className="supplier-passes-legend">
                {board.emailing === undefined || board.emailing.refusal !== null
                  ? "Withdraw stops a pass's link at once. New link makes a fresh link to the same pass and stops the earlier one. What a supplier confirmed always stays on record."
                  : "“Sent” means that the email service took it, not that it arrived. Sending a pass again gives it a new link and stops the one before. Withdraw stops a pass's link at once and emails nobody. What a supplier confirmed always stays on record."}
              </p>
            )}
          </>
        )}
      </div>

      {board !== null && sheet !== null && (
        <IssuePassSheet key={sheet.turn} board={board} request={sheet.request} onClose={closeSheet} onBoardIsOld={boardIsOld} onStartAgain={startAgain} />
      )}
    </section>
  );
}
