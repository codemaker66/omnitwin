import { type ReactElement } from "react";
import { TWIN_QUICK_GROUP_LABEL, TWIN_QUICK_PLAN_LABEL } from "./quick-actions-copy.js";
import "./quick-actions.css";

// -----------------------------------------------------------------------------
// QuickActions — the rail that stands where the mockup's concierge stood.
//
// The mockup offered four suggestions and had nothing behind them. A suggestion
// that cannot be carried out is worse than no suggestion: it teaches the visitor
// that the interface is decorative, and once they have learned that, the
// controls that DO work stop being trusted too. So the rail holds only what the
// viewer can do and no other panel offers, and that is one thing: the plan view.
// The rooms are in the Rooms panel; share and enquire are in the utility rail.
// -----------------------------------------------------------------------------

export interface QuickActionsProps {
  /** Switch to the overhead view. Omitted when there is no mesh to switch to. */
  readonly onSeeThePlan?: () => void;
}

export function QuickActions({ onSeeThePlan }: QuickActionsProps): ReactElement | null {
  // An empty group is still a group: a screen reader would announce "Quick
  // actions" and then find nothing inside it. Render no rail at all.
  if (onSeeThePlan === undefined) {
    return null;
  }

  return (
    <div
      className="vv-twin-quick"
      role="group"
      aria-label={TWIN_QUICK_GROUP_LABEL}
      data-testid="twin-quick-actions"
    >
      <button
        type="button"
        className="vv-twin-quick-chip"
        onClick={onSeeThePlan}
        data-testid="twin-quick-plan"
      >
        {/* The overhead read: a room outline with one dividing wall. 14px sits
          * level with the 0.72rem uppercase label, the pairing the Enquire pill
          * in the utility rail already uses. */}
        <svg
          className="vv-twin-quick-icon"
          viewBox="0 0 24 24"
          width={14}
          height={14}
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          aria-hidden
        >
          <path d="M3 3h18v18H3z" />
          <path d="M3 10h11M14 10v11" />
        </svg>
        <span className="vv-twin-quick-label">{TWIN_QUICK_PLAN_LABEL}</span>
      </button>
    </div>
  );
}
