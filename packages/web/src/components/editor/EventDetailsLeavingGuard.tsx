import { useCallback, useContext, useEffect, useRef, useState, type ReactElement, type ReactNode } from "react";
import { UNSAFE_DataRouterContext, useBlocker, type BlockerFunction } from "react-router-dom";

// ---------------------------------------------------------------------------
// EventDetailsLeavingGuard: leaving the planner while Event details holds
// changes that are not saved asks the sheet's own question first (T-886).
// The browser's Back, a phone's back gesture and a link to another page used
// to take the sheet, and what was typed in it, without a word.
//
// It holds the move, has the sheet ask, and then does what the answer means:
// saved or discarded, the person goes where they were going; back to the
// words, they stay. It stands around the sheet and outlives it, so that a
// move held while the sheet asked is let go on once the sheet has closed.
//
// Only the person's own way out is held. The planner's own moves between a
// layout's addresses replace the history entry, and a change of view changes
// only the query: neither takes the sheet with it. A reload or a closed tab is
// the browser's to ask about (the sheet's own beforeunload).
// ---------------------------------------------------------------------------

export interface EventDetailsLeavingGuardProps {
  /** The sheet is open over changes that are not saved. */
  readonly unsaved: boolean;
  /** The sheet's question stands: asking, or waiting for a save's answer. */
  readonly asking: boolean;
  /** Have the sheet ask its question, about leaving. */
  readonly onAsk: () => void;
  /** The sheet, while it is open. */
  readonly children?: ReactNode;
}

function DataRouterLeavingGuard({ unsaved, asking, onAsk, children }: EventDetailsLeavingGuardProps): ReactElement {
  const leaves = useCallback<BlockerFunction>(({ currentLocation, nextLocation, historyAction }) =>
    unsaved && historyAction !== "REPLACE" && currentLocation.pathname !== nextLocation.pathname, [unsaved]);
  const blocker = useBlocker(leaves);
  // Whether the question has been asked for the move now held, and whether that move has had its answer: the
  // router's own word that it is no longer held arrives a render later.
  const [asked, setAsked] = useState(false);
  const answered = useRef(false);
  useEffect(() => {
    if (blocker.state !== "blocked") {
      answered.current = false;
      if (asked) setAsked(false);
      return;
    }
    if (answered.current) return;
    // Nothing is left to lose (saved, discarded, or the sheet closed): on to where the person was going.
    if (!unsaved) { answered.current = true; blocker.proceed(); return; }
    if (!asked) { onAsk(); setAsked(true); return; }
    // The question has gone with the changes still unsaved: the person went back to the words, and stays.
    if (!asking) { answered.current = true; blocker.reset(); }
  }, [blocker, unsaved, asked, asking, onAsk]);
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
