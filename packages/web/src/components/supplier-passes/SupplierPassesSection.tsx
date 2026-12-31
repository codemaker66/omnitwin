import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import { KeyRound, RefreshCw } from "lucide-react";
import { ApiError } from "../../api/client.js";
import {
  getEventSupplierPasses,
  withdrawSupplierPass,
  type SupplierPassBoard,
  type SupplierPassSummary,
} from "../../api/supplier-coordination.js";
import { leavesUnknown } from "../../lib/may-have-landed.js";
import { ActivityIndicator, ActivityStatus } from "../shared/Activity.js";
import { IssuePassSheet, type IssuePassRequest } from "./IssuePassSheet.js";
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
  withdrawQuestion,
} from "./supplier-pass-words.js";
import "./supplier-passes.css";

// ---------------------------------------------------------------------------
// Supplier passes on the event board (A Door for Everyone Outside, stage 1).
//
// The call board for everyone outside the venue who has a part in the event:
// who has a pass, whether they have opened and read it, whether the plan has
// moved on since it was made, and any question they sent. The events team
// issue and withdraw passes here; a hallkeeper reads the same board.
//
// The board is read beside the event board, never in front of it: a slow or
// failed read here never holds the rest of the page.
// ---------------------------------------------------------------------------

/** Passes change when a supplier opens or answers one; a minute is honest. */
const POLL_INTERVAL_MS = 60_000;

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
  if (state === "draft") return "Not sent";
  if (state === "ended") return "Ended";
  if (pass.acknowledgements.some((ack) => ack.status === "acknowledged")) return "Read";
  if (pass.openedAt !== null) return "Opened";
  // Making a link sends nothing, and nobody records that it was sent.
  return "Link ready";
}

function passTone(pass: SupplierPassSummary): "attention" | "settled" | "quiet" {
  const state = passState(pass);
  if (state === "withdrawn" || state === "ended") return "quiet";
  if (openQuestion(pass) !== null || pass.planChangedAt !== null || (pass.eventLines?.changed.length ?? 0) > 0 || state === "draft") return "attention";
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

/** Whether the board offers to withdraw this pass: one that has ended or was withdrawn has nothing left to stop. */
function offersWithdraw(board: SupplierPassBoard | null, pass: SupplierPassSummary): boolean {
  if (board?.canIssue !== true) return false;
  const state = passState(pass);
  return state === "live" || state === "draft";
}

/** What came of the last press to withdraw a pass, when it was not said to have gone through. */
interface NotWithdrawn {
  readonly message: string;
  /** No answer came, so the pass may be withdrawn all the same. */
  readonly unheard: boolean;
}

/** Where the focus goes once the question about a pass has closed. */
interface FocusAfter {
  readonly passId: string;
  readonly to: "heading" | "withdraw";
}

function rowId(passId: string): string {
  return `supplier-pass-${passId}`;
}

function withdrawButtonId(passId: string): string {
  return `supplier-pass-withdraw-${passId}`;
}

export function SupplierPassesSection({ eventId }: { readonly eventId: string }): ReactElement | null {
  const [state, setState] = useState<BoardState>({ kind: "loading" });
  const [sheet, setSheet] = useState<IssuePassRequest | null>(null);
  // The pass whose question is open. Withdrawing cannot be undone, so it is asked first.
  const [askingId, setAskingId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // By the pass's id: what nobody knows of one pass is not settled by a press for another.
  const [notWithdrawn, setNotWithdrawn] = useState<ReadonlyMap<string, NotWithdrawn>>(() => new Map());
  const [focusAfter, setFocusAfter] = useState<FocusAfter | null>(null);
  const issueButtonRef = useRef<HTMLButtonElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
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
  const read = useCallback((mode: "first" | "changed" | "poll"): void => {
    if (inFlight.current !== null) {
      if (mode === "poll") return;
      inFlight.current.abort();
    }
    const controller = new AbortController();
    inFlight.current = controller;
    readsIssued.current += 1;
    const seq = readsIssued.current;
    const forEvent = eventId;
    if (mode === "first") setState({ kind: "loading" });
    void getEventSupplierPasses(forEvent, controller.signal)
      .then((board) => {
        if (currentEvent.current !== forEvent || seq < readsLanded.current) return;
        readsLanded.current = seq;
        setState({ kind: "ready", board });
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted || currentEvent.current !== forEvent || seq < readsLanded.current) return;
        // Not this person's board to see: the section stays out of the way.
        if (err instanceof ApiError && (err.status === 403 || err.status === 404)) {
          setState({ kind: "hidden" });
          return;
        }
        // A failed refresh keeps the last good board on screen.
        setState((previous) => previous.kind === "ready" ? previous : { kind: "error" });
      })
      .finally(() => {
        if (inFlight.current === controller) inFlight.current = null;
      });
  }, [eventId]);

  useEffect(() => {
    read("first");
    return () => {
      inFlight.current?.abort();
      inFlight.current = null;
    };
  }, [read]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      read("poll");
    }, POLL_INTERVAL_MS);
    return () => { window.clearInterval(timer); };
  }, [read]);

  const withdraw = useCallback((pass: SupplierPassSummary) => {
    if (busyId !== null) return;
    const askedAgain = notWithdrawn.get(pass.id)?.unheard === true;
    const hadLink = passState(pass) !== "draft";
    setBusyId(pass.id);
    setNotWithdrawn((current) => new Map([...current].filter(([passId]) => passId !== pass.id)));
    setNotice(null);
    // The question closes with the answer, so the buttons can be pressed again by the time one is given the focus.
    const close = (to: FocusAfter["to"]): void => {
      setBusyId(null);
      setAskingId(null);
      setFocusAfter({ passId: pass.id, to });
    };
    void withdrawSupplierPass(pass.id)
      .then(({ revokedAt }) => {
        setNotice(hadLink
          ? `${pass.title}: pass withdrawn. The link no longer opens; what they confirmed stays on record.`
          : `${pass.title}: pass withdrawn. No link to it opens.`);
        // Known now, so the row says it too, even when the read that follows does not come.
        setState((previous) => previous.kind !== "ready" ? previous : {
          kind: "ready",
          board: {
            ...previous.board,
            passes: previous.board.passes.map((held) => held.id === pass.id ? { ...held, status: "revoked", revokedAt, live: false } : held),
          },
        });
        read("changed");
        close("heading");
      })
      .catch((err: unknown) => {
        const unheard = leavesUnknown(err, askedAgain);
        const message = failureWords(err, unheard
          ? "No answer came, so this page cannot tell whether the pass was withdrawn. If it still stands here as open, withdraw it again."
          : hadLink
            ? "The pass could not be withdrawn, so its link still opens. Try again."
            : "The pass could not be withdrawn. Try again.");
        setNotWithdrawn((current) => new Map(current).set(pass.id, { message, unheard }));
        // The board can tell. Withdrawing twice is safe: the API answers the second as the first.
        if (unheard) read("changed");
        close(unheard ? "heading" : "withdraw");
      });
  }, [busyId, notWithdrawn, read]);

  // The sheet covers the board, so no question stays open behind it, unless its answer is still out.
  const openSheet = (request: IssuePassRequest): void => {
    if (busyId === null) setAskingId(null);
    setSheet(request);
  };

  const keep = useCallback((pass: SupplierPassSummary) => {
    setAskingId(null);
    setFocusAfter({ passId: pass.id, to: "withdraw" });
  }, []);

  useEffect(() => {
    if (focusAfter === null) return;
    setFocusAfter(null);
    // Never taken from somewhere else that the person has gone meanwhile, the sheet above all. Nobody goes to the
    // heading: it is only given.
    if (sheet !== null) return;
    const held = document.activeElement;
    const inRow = document.getElementById(rowId(focusAfter.passId))?.contains(held) === true;
    if (held !== null && held !== document.body && held !== headingRef.current && !inRow) return;
    const button = focusAfter.to === "withdraw" ? document.getElementById(withdrawButtonId(focusAfter.passId)) : null;
    (button ?? headingRef.current)?.focus();
  }, [focusAfter, sheet]);

  const closeSheet = useCallback((changed: boolean) => {
    setSheet(null);
    if (changed) read("changed");
    window.requestAnimationFrame(() => { issueButtonRef.current?.focus({ preventScroll: true }); });
  }, [read]);

  const board = state.kind === "ready" ? state.board : null;
  const [current, withdrawn] = useMemo(() => {
    const passes = board?.passes ?? [];
    return [
      passes.filter((pass) => passState(pass) !== "withdrawn"),
      passes.filter((pass) => passState(pass) === "withdrawn"),
    ] as const;
  }, [board]);

  // A pass that a colleague withdraws takes its question with it, and the focus if that was in it.
  const askingGone = board?.passes.some((pass) => pass.id === askingId && !offersWithdraw(board, pass)) === true;
  useEffect(() => {
    // Nobody here pressed anything, so the page stays where it is.
    if (askingGone && sheet === null && document.activeElement === document.body) headingRef.current?.focus({ preventScroll: true });
  }, [askingGone, sheet]);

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
    const busy = busyId === pass.id;
    // A pass that was withdrawn or has ended says so itself, and there is nothing left to try again.
    const failure = offersWithdraw(board, pass) ? notWithdrawn.get(pass.id) : undefined;
    const asking = askingId === pass.id && offersWithdraw(board, pass);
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
        if (changed !== null || lines.length > 0) actions.push(fresh);
        actions.push(
          <button
            key="link"
            type="button"
            className="supplier-passes-action"
            disabled={busyId !== null}
            onClick={() => { openSheet({ mode: "link", pass }); }}
          >
            {kind === "draft" ? "Make the link" : "New link"}
          </button>,
          <button
            key="withdraw"
            id={withdrawButtonId(pass.id)}
            type="button"
            className="supplier-passes-action is-withdraw"
            aria-label={`Withdraw ${pass.title}'s pass`}
            aria-expanded={asking}
            disabled={busyId !== null}
            onClick={() => { setAskingId(asking ? null : pass.id); }}
          >
            Withdraw
          </button>,
        );
      } else {
        actions.push(fresh);
      }
    }
    return (
      <li key={pass.id} id={rowId(pass.id)} className="supplier-passes-item" data-tone={passTone(pass)} data-state={kind}>
        <div className="supplier-passes-body">
          <span className="supplier-passes-kicker">{passKicker(pass)}</span>
          <h3>{pass.title}</h3>
          <p>{partsSummary(pass)}</p>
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
          {changed !== null && <p className="supplier-passes-changed">{changed} Make a fresh pass so they see it.</p>}
          {lines.length > 0 && (
            <div className="supplier-passes-changed">
              <p>The event has changed since this pass was made. {kind === "live" ? "Their page tells them to ask which to go by; a fresh pass says what stands now." : "A fresh pass says what stands now."}</p>
              <ul>{lines.map((line) => <li key={line.kind}>{lineChangedWords(line)}</li>)}</ul>
            </div>
          )}
          <small>{madeWords(pass, timeZone)} {linkWords(pass, timeZone)}</small>
          {failure !== undefined && <p className="supplier-passes-error" role="alert">{failure.message}</p>}
        </div>
        {actions.length > 0 && (
          <div className="supplier-passes-actions" aria-label={`${pass.title} pass actions`}>{actions}</div>
        )}
        {asking && (
          <div
            className="supplier-passes-ask"
            role="group"
            aria-labelledby={`${rowId(pass.id)}-question`}
            onKeyDown={(event) => {
              if (event.key !== "Escape" || busy) return;
              event.preventDefault();
              keep(pass);
            }}
          >
            <p id={`${rowId(pass.id)}-question`} className="supplier-passes-changed">{withdrawQuestion(pass)}</p>
            <div className="supplier-passes-actions">
              <button type="button" className="supplier-passes-action" disabled={busy} onClick={() => { keep(pass); }}>
                Keep
              </button>
              <button
                type="button"
                className="supplier-passes-action is-withdraw"
                disabled={busy}
                aria-busy={busy}
                onClick={() => { withdraw(pass); }}
              >
                {busy && <ActivityIndicator size={18} />}
                {busy ? "Withdrawing…" : "Withdraw"}
              </button>
            </div>
          </div>
        )}
      </li>
    );
  };

  return (
    <section className="event-day-section supplier-passes" aria-labelledby="supplier-passes-heading">
      <div className="event-day-section-head supplier-passes-head">
        <KeyRound aria-hidden="true" />
        <div>
          <h2 ref={headingRef} id="supplier-passes-heading" tabIndex={-1}>Supplier passes</h2>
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
            <button type="button" className="event-day-button secondary" onClick={() => { read("first"); }}>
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
            {notice !== null && <p className="supplier-passes-notice" role="status">{notice}</p>}
            {current.length > 0 && <ul className="supplier-passes-list">{current.map(passItem)}</ul>}
            {withdrawn.length > 0 && (
              <>
                <h3 className="supplier-passes-group">No longer open</h3>
                <ul className="supplier-passes-list is-withdrawn">{withdrawn.map(passItem)}</ul>
              </>
            )}
            {board.canIssue && board.passes.length > 0 && (
              <p className="supplier-passes-legend">
                Withdraw stops a pass's link at once. New link makes a fresh link to the same pass and stops the earlier one. What a supplier confirmed always stays on record.
              </p>
            )}
          </>
        )}
      </div>

      {board !== null && sheet !== null && (
        <IssuePassSheet board={board} request={sheet} onClose={closeSheet} />
      )}
    </section>
  );
}
