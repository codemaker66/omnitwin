import { useId, useLayoutEffect, useRef, type FocusEvent, type ReactElement } from "react";
import { X } from "lucide-react";
import { Link } from "react-router-dom";
import { ActivityIndicator } from "../../../components/shared/Activity.js";
import { bringWords, bringingWords, offerOf, outOfDateWords, showingWords, stillOnWords } from "../../../components/dashboard/moved-date-words.js";
import { BOARD_COPY } from "../board-copy.js";
import { noticeHeading, type LeftBehindNotice as Notice } from "../hooks/useLeftBehind.js";

// ---------------------------------------------------------------------------
// The notice after a move that left something behind (T-948): where the
// booking stands now, with Undo; what still says the day it left; one press
// for the enquiry and the deal; and, for a proposal its client has, that it is
// out of date and where a new version is written. It stays until it is closed.
// It is no live region: the page says it once and whole (noticeSpoken), or a
// screen reader would hear its buttons with it.
// ---------------------------------------------------------------------------

export interface LeftBehindNoticeProps {
  readonly notice: Notice;
  readonly waiting: number;
  /** Undo is offered while this is the board's last move. */
  readonly canUndo: boolean;
  /** A move is being saved: nothing is pressed on a booking that is on its way elsewhere. */
  readonly moving: boolean;
  /** It waits, unseen, while something else has the place it stands in. */
  readonly hidden: boolean;
  readonly onUndo: () => void;
  readonly onBring: () => void;
  readonly onClose: () => void;
}

/** Whether focus is in the notice, so that it can be put somewhere when the notice goes. */
export function noticeHoldsFocus(): boolean {
  return document.activeElement?.closest(".diary-left") instanceof HTMLElement;
}

export function LeftBehindNotice({ notice, waiting, canUndo, moving, hidden, onUndo, onBring, onClose }: LeftBehindNoticeProps): ReactElement {
  const copy = BOARD_COPY.leftBehind;
  const headingId = useId();
  const { left, working } = notice;
  const offer = left === null ? null : offerOf(left);
  const busy = working || moving;

  // A button that has done its work leaves, and focus with it: it stays in the
  // notice, on the whole of it, and is never dropped on the page.
  const root = useRef<HTMLElement | null>(null);
  const held = useRef(false);
  const leaves = (event: FocusEvent<HTMLElement>): void => {
    if (event.target.isConnected && !event.currentTarget.contains(event.relatedTarget)) held.current = false;
  };
  useLayoutEffect(() => {
    const active = document.activeElement;
    if (held.current && !hidden && (active === null || active === document.body)) root.current?.focus({ preventScroll: true });
  });

  return (
    <section
      ref={root} className="diary-left" aria-labelledby={headingId} tabIndex={-1} hidden={hidden} data-testid="diary-left-behind"
      onFocus={() => { held.current = true; }} onBlur={leaves}
    >
      <div className="diary-left-head">
        <div>
          <p className="diary-left-title">{copy.about(notice.title)}</p>
          <h2 className="diary-left-heading" id={headingId}>{noticeHeading(notice)}</h2>
        </div>
        <div className="diary-left-tools">
          {canUndo ? (
            <button type="button" className="diary-button" aria-disabled={busy} onClick={() => { if (!busy) onUndo(); }}>{BOARD_COPY.undo.action}</button>
          ) : null}
          <button type="button" className="diary-button is-icon" aria-label={copy.close} onClick={onClose}><X size={18} aria-hidden="true" /></button>
        </div>
      </div>
      {notice.failure === null ? null : <p className="diary-left-failure">{notice.failure}</p>}
      {notice.said.map((line, index) => <p key={index} className="diary-left-said">{line}</p>)}
      {left === null ? null : <p>{stillOnWords(left)}</p>}
      {left === null || offer === null ? null : (
        <>
          {showingWords(left, offer).map((line, index) => <p key={index} className="diary-left-before">{line}</p>)}
          <button type="button" className="diary-button is-primary" aria-disabled={busy} aria-busy={working} onClick={() => { if (!busy) onBring(); }}>
            {working ? <ActivityIndicator size={18} /> : null}
            {working ? bringingWords(offer) : bringWords(offer)}
          </button>
        </>
      )}
      {left === null || left.proposals.length === 0 ? null : (
        <ul className="diary-left-proposals">
          {left.proposals.map((proposal) => (
            <li key={proposal.id}>
              {left.proposals.length > 1 ? <strong>{proposal.title}</strong> : null}
              <span>{outOfDateWords({ madeFor: left.from, heldOn: [left.to] })}</span>
              <Link to={`/dashboard?view=proposals&proposal=${encodeURIComponent(proposal.id)}`}>
                {proposal.status === "accepted" ? copy.open : copy.write}
                {left.proposals.length > 1 ? <span className="vv-sr-only">{copy.of(proposal.title)}</span> : null}
              </Link>
            </li>
          ))}
        </ul>
      )}
      {waiting === 0 ? null : <p className="diary-left-waiting">{copy.waiting(waiting)}</p>}
    </section>
  );
}
