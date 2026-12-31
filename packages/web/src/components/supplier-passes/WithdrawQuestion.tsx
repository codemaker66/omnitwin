import { useEffect, useId, useRef, type ReactElement } from "react";
import { ActivityIndicator } from "../shared/Activity.js";

// ---------------------------------------------------------------------------
// The question before a pass is withdrawn, in the place of its buttons as the
// dashboard's desks ask theirs (rota/PublishControl.tsx). A withdrawn pass
// never opens again, and its supplier may be standing at the door with it: one
// press never does it. The question takes the keyboard, not "Withdraw it", so
// a second Enter withdraws nothing.
// ---------------------------------------------------------------------------

export function WithdrawQuestion({ question, busy, onWithdraw, onKeep }: {
  readonly question: string;
  readonly busy: boolean;
  readonly onWithdraw: () => void;
  /** "Keep it", and Escape: whoever renders this gives the keyboard back to the button. */
  readonly onKeep: () => void;
}): ReactElement {
  const questionId = useId();
  const questionRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => { questionRef.current?.focus(); }, []);
  return (
    <div className="supplier-passes-ask" role="group" aria-labelledby={questionId}
      onKeyDown={(event) => { if (event.key === "Escape" && !busy) { event.preventDefault(); onKeep(); } }}>
      <p id={questionId} ref={questionRef} tabIndex={-1}>{question}</p>
      <div className="supplier-passes-actions">
        <button type="button" className="supplier-passes-action is-withdraw" disabled={busy} aria-busy={busy} onClick={onWithdraw}>
          {busy && <ActivityIndicator size={18} />}
          {busy ? "Withdrawing…" : "Withdraw it"}
        </button>
        <button type="button" className="supplier-passes-action" disabled={busy} onClick={onKeep}>Keep it</button>
      </div>
    </div>
  );
}
