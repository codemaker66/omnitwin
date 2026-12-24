import { type ReactElement } from "react";
import { useShallow } from "zustand/react/shallow";
import { leftBehindIsAlert, leftBehindWords, restoreReceipt } from "../../lib/editor-save-status.js";
import { useEditorStore } from "../../stores/editor-store.js";
import { ActivityIndicator } from "../shared/Activity.js";
import "./PlannerLeavingNotes.css";

// ---------------------------------------------------------------------------
// Today's chrome (v1): the receipt for work restored from this device, and the
// note left when another layout opened before the last changes arrived (QoL
// D-01, D-X3). The new chrome says the same words on its slate. Docked where
// the save-error toast docks, which owns the spot while a save has failed or
// a conflict waits.
// ---------------------------------------------------------------------------

export function PlannerLeavingNotes(): ReactElement | null {
  const facts = useEditorStore(useShallow((state) => ({
    restored: state.restoredFromDevice,
    leftBehind: state.leftBehind,
    isSaving: state.isSaving,
    isDirty: state.isDirty,
    isOnline: state.isOnline,
    keptOnDevice: state.keptOnDevice,
    lastSavedAt: state.lastSavedAt,
    saveError: state.saveError,
    saveConflict: state.saveConflict,
  })));
  if (facts.saveError !== null || facts.saveConflict !== null) return null;
  const receipt = facts.restored === null ? null : restoreReceipt({
    restored: facts.restored,
    isSaving: facts.isSaving,
    isDirty: facts.isDirty,
    isOnline: facts.isOnline,
    keptOnDevice: facts.keptOnDevice,
    lastSavedAt: facts.lastSavedAt,
  });
  const note = facts.leftBehind === null ? null : leftBehindWords(facts.leftBehind);
  if (receipt === null && note === null) return null;
  // Lost work, or a refused clear's sentence carried from the layout left
  // behind: an alert, as the slate says it (delta review of #388 at 7a51b6e4, X2).
  const alert = facts.leftBehind !== null && leftBehindIsAlert(facts.leftBehind);
  const dismiss = (): void => { useEditorStore.setState({ restoredFromDevice: null, leftBehind: null }); };
  return (
    <div data-testid="planner-leaving-notes" className="planner-note">
      {/* The words alone are live regions: the dismiss key is not news. The
          note and the receipt are two, side by side: the receipt goes from
          Saving to Saved, one polite status as the house says progress, and
          never re-reads an alert's sentence (review of d917b3d0, XB1). */}
      <span className="planner-note__words">
        {note !== null ? <span role={alert ? "alert" : "status"} aria-live={alert ? "assertive" : "polite"}>{note}</span> : null}
        {receipt !== null ? (
          <span role="status" aria-live="polite" className="planner-note__receipt">
            {receipt.working ? <ActivityIndicator size={16} /> : null}
            <span>{receipt.lead} · {receipt.status}</span>
          </span>
        ) : null}
      </span>
      <button
        type="button"
        onClick={dismiss}
        aria-label="Dismiss"
        className="planner-note__dismiss"
      >
        ✕
      </button>
    </div>
  );
}
