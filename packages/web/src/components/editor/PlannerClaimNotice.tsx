import { useState, type ReactElement } from "react";
import { retryPlannerClaim, usePlannerClaimTrouble } from "../../hooks/use-planner-draft-claim.js";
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
// its working state. Put away, it stays away for that plan and person; a
// claim asked again by itself goes on.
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
  const whose = JSON.stringify([trouble.configId, trouble.userId]);
  if (putAwayFor === whose) return null;
  return (
    <div data-testid="planner-claim-notice" style={noticeStyle}>
      {working ? (
        <ActivityStatus>Adding this layout to your account…</ActivityStatus>
      ) : (
        <>
          <p role="alert" style={{ margin: 0, flex: 1 }}>{trouble.problem.message}</p>
          {trouble.problem.retryable && (
            <button type="button" style={actionStyle} onClick={() => { retryPlannerClaim(false); }}>Try again</button>
          )}
          <button type="button" aria-label="Dismiss" style={dismissStyle} onClick={() => { setPutAwayFor(whose); }}>✕</button>
        </>
      )}
    </div>
  );
}
