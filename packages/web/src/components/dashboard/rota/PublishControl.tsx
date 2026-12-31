import { useEffect, useId, useRef, useState, type ReactElement } from "react";
import type { RotaWeek } from "@omnitwin/types";
import { ActivityIndicator } from "../../shared/Activity.js";
import { carriedDrafts, carriedDraftsWords, publishPlan, rotaWeekTitle, type PublishPlan } from "./rota-format.js";

// ---------------------------------------------------------------------------
// "Publish this week": one clear next step, always in the same place. What it
// will do is said under it before it is pressed, and again in the question
// that confirms it, because publishing tells people. The rota sends it and says
// what became of it: its answer can come when another week, or another desk, is
// on screen, and this control has gone (RotaView.tsx, rota-publish.ts).
// ---------------------------------------------------------------------------

export function PublishControl({ week, busy, onPublish, onEarlierWeek }: {
  readonly week: RotaWeek;
  /** This week is being published, by a press made here or before the week was left and come back to. */
  readonly busy: boolean;
  /** Publishes the plan as it was shown. Ends once its answer, or that none came, has been said. */
  readonly onPublish: (plan: PublishPlan) => Promise<void>;
  /** Show last week, where its overnight drafts are published. */
  readonly onEarlierWeek: () => void;
}): ReactElement {
  const questionId = useId();
  const [confirming, setConfirming] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const questionRef = useRef<HTMLParagraphElement>(null);
  const plan = publishPlan(week);
  // Last week's overnight drafts run into this week but are published from
  // last week, so the line under Publish points there (T-695 review D7).
  const carried = carriedDrafts(week).length;

  // The question takes focus, not the button: a second Enter must not publish.
  // The question replaces the button, so focus goes back to the button once
  // it is there again.
  const wasConfirming = useRef(false);
  useEffect(() => {
    if (confirming) questionRef.current?.focus();
    else if (wasConfirming.current) triggerRef.current?.focus();
    wasConfirming.current = confirming;
  }, [confirming]);
  const nothing = plan.publishable.length === 0;

  const publish = async (): Promise<void> => {
    await onPublish(plan);
    setConfirming(false);
  };

  return (
    <div className="rota-publish">
      {!confirming && (
        <>
          <button type="button" ref={triggerRef} className="rota-button rota-button--primary rota-publish__button"
            disabled={nothing || busy} aria-busy={busy} aria-describedby={`${questionId}-consequence`}
            onClick={() => { setConfirming(true); }}>
            {busy && <ActivityIndicator size={16} />}
            {busy ? "Publishing…" : "Publish this week"}
          </button>
          <p className="rota-publish__consequence" id={`${questionId}-consequence`}>{plan.consequence}</p>
          {plan.heldBack !== null && <p className="rota-publish__held">{plan.heldBack}</p>}
          {carried > 0 && (
            <button type="button" className="rota-link rota-publish__carried" onClick={onEarlierWeek}>
              {carriedDraftsWords(carried)}
            </button>
          )}
        </>
      )}
      {confirming && (
        <div className="rota-confirm" role="group" aria-labelledby={questionId}
          onKeyDown={(event) => { if (event.key === "Escape" && !busy) { event.preventDefault(); setConfirming(false); } }}>
          <p className="rota-confirm__question" id={questionId} ref={questionRef} tabIndex={-1}>Publish the {rotaWeekTitle(week.weekStart).replace(/^Week/u, "week")}?</p>
          <p className="rota-confirm__consequence">{plan.consequence}</p>
          {plan.heldBack !== null && <p className="rota-confirm__consequence rota-publish__held">{plan.heldBack}</p>}
          <div className="rota-actions">
            <button type="button" className="rota-button rota-button--primary" disabled={busy} aria-busy={busy}
              onClick={() => { void publish(); }}>
              {busy && <ActivityIndicator size={16} />}
              {busy ? "Publishing…" : plan.buttonLabel}
            </button>
            <button type="button" className="rota-button" disabled={busy} onClick={() => { setConfirming(false); }}>Not yet</button>
          </div>
        </div>
      )}
    </div>
  );
}
