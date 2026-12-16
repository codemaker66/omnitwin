import { useState, type CSSProperties, type ReactElement } from "react";
import { useShallow } from "zustand/react/shallow";
import { heldLayoutChange, leftBehindIsAlert, leftBehindWords, restoreReceipt } from "../../lib/editor-save-status.js";
import { usePlannerHeldLeaving, type HeldLeaving } from "../../lib/planner-held-leaving.js";
import { useHeldLeaving } from "../../hooks/use-held-leaving.js";
import { useAuthStore } from "../../stores/auth-store.js";
import { useEditorStore } from "../../stores/editor-store.js";
import { ActivityIndicator } from "../shared/Activity.js";

// ---------------------------------------------------------------------------
// Today's chrome (v1): the receipt for work restored from this device, and the
// note left when another layout opened before the last changes arrived (QoL
// D-01, D-X3). The new chrome says the same words on its slate. Docked where
// the save-error toast docks, which owns the spot while a save has failed or
// a conflict waits. Another layout held for this one's work (by its address,
// lib/planner-held-leaving) is said first, in either, with the slate's words.
// ---------------------------------------------------------------------------

const DOCKED: CSSProperties = {
  position: "fixed", left: "50%", transform: "translateX(-50%)",
  bottom: "calc(var(--toolbox-bottom, 0px) + 16px)",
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

const CHOICE: CSSProperties = {
  padding: "4px 12px", fontSize: 12, fontWeight: 600,
  background: "transparent", color: "#f5f0e8",
  border: "1px solid rgba(245,240,232,0.25)", borderRadius: 4, cursor: "pointer",
};

/** Another layout waits for this one's work, which this device cannot keep: the slate's words and its two ways on. */
export function HeldLayoutNotice({ held }: { readonly held: HeldLeaving }): ReactElement {
  const { goOnSaved, openWithoutThem } = useHeldLeaving();
  const [trying, setTrying] = useState(false);
  const words = heldLayoutChange(held.destination);
  const tryAgain = (): void => {
    if (trying) return;
    setTrying(true);
    void useEditorStore.getState().saveToServer(useAuthStore.getState().isAuthenticated)
      .then((saved) => { if (saved) goOnSaved(); })
      .finally(() => { setTrying(false); });
  };
  const [tryLabel, leaveLabel] = [words.actions[0]?.label ?? "", words.actions[1]?.label ?? ""];
  return (
    <div data-testid="planner-held-layout" role="alert" style={DOCKED}>
      <span style={{ flex: 1, display: "flex", flexDirection: "column", gap: 4 }}>
        <span>{words.heading}</span>
        <span>{words.body}</span>
      </span>
      <button type="button" onClick={tryAgain} aria-busy={trying} style={{ ...CHOICE, background: "#c98a5b", color: "#141311", border: "none", display: "inline-flex", alignItems: "center", gap: 6 }}>
        {trying ? <ActivityIndicator size={14} /> : null}
        {tryLabel}
      </button>
      <button type="button" onClick={openWithoutThem} style={CHOICE}>{leaveLabel}</button>
    </div>
  );
}

export function PlannerLeavingNotes(): ReactElement | null {
  const held = usePlannerHeldLeaving((state) => state.held);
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
  if (held !== null) return <HeldLayoutNotice held={held} />;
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
    <div data-testid="planner-leaving-notes" style={DOCKED}>
      {/* The words alone are live regions: the dismiss key is not news. The
          note and the receipt are two, side by side: the receipt goes from
          Saving to Saved, one polite status as the house says progress, and
          never re-reads an alert's sentence (review of d917b3d0, XB1). */}
      <span style={{ flex: 1, display: "flex", flexDirection: "column", gap: 4 }}>
        {note !== null ? <span role={alert ? "alert" : "status"} aria-live={alert ? "assertive" : "polite"}>{note}</span> : null}
        {receipt !== null ? (
          <span role="status" aria-live="polite" style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
            {receipt.working ? <ActivityIndicator size={16} /> : null}
            <span>{receipt.lead} · {receipt.status}</span>
          </span>
        ) : null}
      </span>
      <button
        type="button"
        onClick={dismiss}
        aria-label="Dismiss"
        style={{
          padding: "4px 10px", fontSize: 14, background: "transparent",
          color: "#f5f0e8", border: "1px solid rgba(245,240,232,0.25)",
          borderRadius: 4, cursor: "pointer",
        }}
      >
        ✕
      </button>
    </div>
  );
}
