import { useEffect, useLayoutEffect, useRef, useState, type ReactElement } from "react";
import { retryPlannerClaim, usePlannerClaimTrouble, type ClaimProblem } from "../../hooks/use-planner-draft-claim.js";
import { isThresholdCovering, usePlannerArrivalStore } from "../../stores/planner-arrival-store.js";
import { ActivityStatus } from "../shared/Activity.js";

// ---------------------------------------------------------------------------
// Says, on the planner, that a signed-in person's own plan did not reach
// their account (hooks/use-planner-draft-claim.ts): the sign-in dialog is
// usually gone by the time the page asks, so a failed claim was said nowhere,
// the plan stayed an unclaimed preview, and the nightly sweep could delete it.
// In the dialog's own words, with its "Try again" where trying again can
// help, said as an alert so a screen reader hears it as it arrives. While a
// claim is on its way, or waits for the page to allow it (a save under way),
// its working state. Put away, it stays away for that plan, person and
// problem; a claim asked again by itself goes on, and a different problem it
// meets (the plan now on another account) is said.
//
// Focus stays with it: Try again gives way to the working line, whether it was
// pressed or the claim was asked again by itself, so the notice itself holds
// focus meanwhile, and hands it to Try again if the claim fails again. When it
// goes, the plan added or the notice put away, focus goes back to where the
// person was before they came into it.
//
// The planner page mounts it beside the arrival's curtain, not behind it: the
// planner is inert while the curtain covers, and an alert put there is not
// heard, nor heard later, since its words do not change. It stays off the
// page until the curtain goes, so it is put there, and heard, then, and
// offers no control under the cover.
// ---------------------------------------------------------------------------

const noticeStyle: React.CSSProperties = {
  position: "fixed", left: "50%", transform: "translateX(-50%)",
  top: "calc(env(safe-area-inset-top) + 72px)",
  zIndex: 40,
  background: "rgba(20,19,17,0.95)",
  border: "1px solid rgba(201, 138, 91,0.5)",
  borderRadius: 8,
  padding: "12px 16px",
  display: "flex", alignItems: "center", gap: 12,
  fontFamily: "'Inter', system-ui, sans-serif",
  color: "#f5f0e8", fontSize: 13,
  maxWidth: "90vw",
  boxShadow: "0 8px 24px -8px rgba(0,0,0,0.6)",
};

// Both controls are at least 44 px square, a finger's width on a phone.
const actionStyle: React.CSSProperties = {
  minHeight: 44,
  padding: "4px 12px", fontSize: 12, fontWeight: 600,
  background: "#c98a5b", color: "#141311", border: "none",
  borderRadius: 4, cursor: "pointer",
};

const dismissStyle: React.CSSProperties = {
  minWidth: 44, minHeight: 44,
  padding: "4px 10px", fontSize: 14, background: "transparent",
  color: "#f5f0e8", border: "1px solid rgba(245,240,232,0.25)",
  borderRadius: 4, cursor: "pointer",
};

export function PlannerClaimNotice(): ReactElement | null {
  const trouble = usePlannerClaimTrouble((state) => state.trouble);
  const working = usePlannerClaimTrouble((state) => state.trying || state.waiting);
  const [putAwayFor, setPutAwayFor] = useState<string | null>(null);
  const covered = usePlannerArrivalStore((state) => isThresholdCovering(state.phase));
  if (trouble === null || covered) return null;
  // The problem put away, for its plan and person: a different one is said.
  const which = JSON.stringify([trouble.configId, trouble.userId, trouble.problem.message]);
  if (putAwayFor === which) return null;
  return <ClaimNoticeBox problem={trouble.problem} working={working} onPutAway={() => { setPutAwayFor(which); }} />;
}

function ClaimNoticeBox({ problem, working, onPutAway }: {
  readonly problem: ClaimProblem;
  readonly working: boolean;
  readonly onPutAway: () => void;
}): ReactElement {
  const box = useRef<HTMLDivElement>(null);
  // Where focus was before it came into the notice, to give it back there.
  const cameFrom = useRef<HTMLElement | null>(null);

  // The buttons give way to the working line whenever a claim starts or waits,
  // whether Try again was pressed or the page asked again by itself (the
  // connection came back, the page was shown again). Focus on one of them goes
  // to the notice first, before they leave the page, or it falls to the
  // document. The store says so as it is set, before anything is redrawn.
  useLayoutEffect(() => usePlannerClaimTrouble.subscribe((state, before) => {
    const node = box.current;
    const starting = (state.trying || state.waiting) && !(before.trying || before.waiting);
    if (starting && node !== null && node.contains(document.activeElement)) node.focus();
  }), []);

  // A claim that failed again while the notice held focus: on to its first
  // control, Try again where there is one, else Dismiss.
  useEffect(() => {
    const node = box.current;
    if (!working && node !== null && document.activeElement === node) node.querySelector("button")?.focus();
  }, [working]);

  // The notice going (the plan added, or the notice put away) with focus in
  // it: focus goes back to where the person was. A layout effect's clean-up
  // runs while the notice is still on the page, before focus could fall to it.
  useLayoutEffect(() => {
    const node = box.current;
    return () => {
      const back = cameFrom.current;
      if (node !== null && node.contains(document.activeElement) && back !== null && back.isConnected) back.focus();
    };
  }, []);

  return (
    <div
      ref={box}
      data-testid="planner-claim-notice"
      style={noticeStyle}
      tabIndex={-1}
      onFocus={(event) => {
        const from = event.relatedTarget;
        if (from instanceof HTMLElement && !event.currentTarget.contains(from)) cameFrom.current = from;
      }}
    >
      {working ? (
        <ActivityStatus>Adding this layout to your account…</ActivityStatus>
      ) : (
        <>
          <p role="alert" style={{ margin: 0, flex: 1 }}>{problem.message}</p>
          {problem.retryable && (
            <button type="button" style={actionStyle} onClick={() => { retryPlannerClaim(false); }}>Try again</button>
          )}
          <button type="button" aria-label="Dismiss" style={dismissStyle} onClick={onPutAway}>✕</button>
        </>
      )}
    </div>
  );
}
