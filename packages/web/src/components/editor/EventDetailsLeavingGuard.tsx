import { useCallback, useContext, useEffect, useRef, useState, type ReactElement, type ReactNode } from "react";
import { NavigationType, UNSAFE_DataRouterContext, useBlocker, type Blocker, type BlockerFunction } from "react-router-dom";

// ---------------------------------------------------------------------------
// EventDetailsLeavingGuard: leaving the planner while Event details holds
// changes that are not saved asks the sheet's own question first (T-886).
// The browser's Back, a phone's back gesture and a link to another page used
// to take the sheet, and what was typed in it, without a word.
//
// It holds the move and has the sheet ask. It does not judge for itself when
// it is safe to go: the sheet's own closing does (a save is waited for to its
// end, and a refusal keeps the sheet open with the reason). So a held move
// goes on only once the sheet has closed, and a question that ends with the
// sheet still open means the person stays. It stands around the sheet and
// outlives it, which is how it sees the sheet close.
//
// Only the person's own way out is held. The planner's own moves replace the
// history entry, and a move that keeps the path changes only the query: the
// sheet stays for both. A reload, a closed tab and a Back that leaves the site
// are the browser's to ask about (the sheet's own beforeunload). The router
// can hold a Back only onto an entry it wrote itself.
// ---------------------------------------------------------------------------

export interface EventDetailsLeavingGuardProps {
  /** Leaving now could lose something: changes are not saved, or a save of them has not finished. */
  readonly holds: boolean;
  /** The sheet is closed: nothing is left to ask about. */
  readonly closed: boolean;
  /** The sheet's question stands: asking, or waiting for a save's answer. */
  readonly asking: boolean;
  /** Have the sheet ask its question, about leaving. */
  readonly onAsk: () => void;
  /** The move the question was about is held no more, and not by an answer: the question is about closing now. */
  readonly onHoldGone: () => void;
  /** The sheet, while it is drawn. */
  readonly children?: ReactNode;
}

function DataRouterLeavingGuard({ holds, closed, asking, onAsk, onHoldGone, children }: EventDetailsLeavingGuardProps): ReactElement {
  const leaves = useCallback<BlockerFunction>(({ currentLocation, nextLocation, historyAction }) =>
    holds && historyAction !== NavigationType.Replace && currentLocation.pathname !== nextLocation.pathname, [holds]);
  const blocker = useBlocker(leaves);
  // Which held move the question was asked for, and which has had its answer. Each is known by the hold itself (the
  // router makes a new one for every move it holds), not by having seen the last one let go: the router's word of
  // that arrives a render later, and a second Back can come before it.
  const askedFor = useRef<Blocker | null>(null);
  const answeredFor = useRef<Blocker | null>(null);
  const [, lookAgain] = useState(0);
  useEffect(() => {
    if (blocker.state !== "blocked") {
      // Asked about, and let go by something else (another move finished meanwhile).
      if (askedFor.current !== null && answeredFor.current !== askedFor.current) onHoldGone();
      askedFor.current = null;
      return;
    }
    if (answeredFor.current === blocker) return;
    // The router refuses an answer to a move it holds no more; that move has gone its own way already.
    const letGo = (): void => { answeredFor.current = blocker; try { blocker.proceed(); } catch { /* held no more */ } };
    const callOff = (): void => { answeredFor.current = blocker; try { blocker.reset(); } catch { /* held no more */ } };
    // The sheet has closed over the move: saved and closed, or discarded.
    if (closed) { letGo(); return; }
    if (askedFor.current !== blocker) {
      // Nothing was left to lose by the time the move was held.
      if (!holds) { letGo(); return; }
      askedFor.current = blocker;
      onAsk();
      // Look again once the sheet has had the chance to ask: a question that could not be asked holds nobody.
      lookAgain((count) => count + 1);
      return;
    }
    // The question has gone with the sheet still open: back to the words, a save refused, or more typed. They stay.
    if (!asking) callOff();
  }, [blocker, holds, closed, asking, onAsk, onHoldGone]);
  return <>{children}</>;
}

/**
 * The application owns a data router. A sheet rendered without one (its own tests, a plain router) has no moves to
 * hold: it is rendered as it is.
 */
export function EventDetailsLeavingGuard(props: EventDetailsLeavingGuardProps): ReactElement {
  const dataRouter = useContext(UNSAFE_DataRouterContext);
  return dataRouter === null ? <>{props.children}</> : <DataRouterLeavingGuard {...props} />;
}
