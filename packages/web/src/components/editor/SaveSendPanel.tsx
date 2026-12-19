import { useState } from "react";
import { ActivityIndicator } from "../shared/Activity.js";
import { useEditorStore } from "../../stores/editor-store.js";
import { GuestEnquiryModal } from "./GuestEnquiryModal.js";
import { useIsCoarsePointer, useIsNarrowViewport } from "../../hooks/use-media-query.js";
import { useSendPress } from "./use-send-press.js";
import { FloatingWidgetFrame, type FloatingWidgetPlacement } from "../shared/FloatingWidgetFrame.js";
import { useCockpitStore } from "../../stores/cockpit-store.js";
import { useLayoutTimelinePreviewStore } from "../../stores/layout-timeline-preview-store.js";

const DEFAULT_PANEL_RIGHT_PX = 72;
const COCKPIT_RIGHT_DOCK_WIDTH_PX = 360;
const COCKPIT_DOCK_CLEARANCE_PX = 24;

interface SaveSendPanelProps {
  readonly avoidRightDock?: boolean;
  readonly embedded?: boolean;
}

export function saveSendPanelPlacement(avoidRightDock: boolean): FloatingWidgetPlacement {
  return {
    type: "anchor",
    anchor: "top-right",
    offsetX: avoidRightDock
      ? COCKPIT_RIGHT_DOCK_WIDTH_PX + COCKPIT_DOCK_CLEARANCE_PX
      : DEFAULT_PANEL_RIGHT_PX,
    offsetY: 84,
  };
}

const SAVE_SEND_AVOID_SELECTORS = [
  ".planner-status-header",
  ".cockpit-topbar",
  ".cockpit-layer-controls",
  "[data-testid='planner-toolbar']",
  "[data-floating-widget-id='planner-view-mode']",
  "[data-floating-widget-id='cockpit-minimap']",
  "[data-floating-widget-id='planner-spatial-hud']",
  "[data-testid='truth-mode-indicator']",
  "[data-testid='truth-mode-popover']",
  "[data-testid='cockpit-truth-rail']",
  ".lens-panel",
  "[data-testid='cockpit-bottom']",
  ".planner-command-deck",
] as const;

const sendBtn: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  width: "100%",
  padding: "9px 20px",
  fontSize: 13,
  fontWeight: 600,
  letterSpacing: 0,
  border: "1px solid rgba(201, 138, 91,0.3)",
  borderRadius: 6,
  cursor: "pointer",
  background: "linear-gradient(135deg, #c98a5b 0%, #c98a5b 100%)",
  color: "#1a1a1a",
  boxShadow: "0 2px 12px rgba(201, 138, 91,0.2)",
};

const stoppedStyle: React.CSSProperties = {
  boxSizing: "border-box",
  margin: "8px 0 0",
  padding: "8px 12px",
  border: "1px solid rgba(201, 138, 91,0.5)",
  borderRadius: 8,
  background: "rgba(20,19,17,0.95)",
  color: "#f5f0e8",
  fontSize: 12.5,
  lineHeight: 1.4,
};
/**
 * In the desk's fixed corner the button stays where it was pressed, and the words go in the clear space under it:
 * wider than the button, towards the room, so that the longest of them still ends above the foot of the window.
 */
const underTheButton: React.CSSProperties = { position: "absolute", top: "100%", right: 0, width: "max(100%, 320px)" };
/** In the floating panel the words take the panel's width and never set it: a long sentence would widen the panel and move its button. */
const noWider: React.CSSProperties = { width: 0, minWidth: "100%" };

export function SaveSendPanel({
  avoidRightDock = false,
  embedded = false,
}: SaveSendPanelProps = {}): React.ReactElement | null {
  const hasObjects = useEditorStore((s) => s.objects.length > 0);
  const configId = useEditorStore((s) => s.configId);
  const isPublicPreview = useEditorStore((s) => s.isPublicPreview);
  const isNarrow = useIsNarrowViewport();
  const isTouch = useIsCoarsePointer();
  const cameraInteractionActive = useCockpitStore((state) => state.cameraInteractionActive);
  const timelinePreviewActive = useLayoutTimelinePreviewStore((state) => state.mode !== "inactive");
  const [showEnquiry, setShowEnquiry] = useState(false);
  const { preparing: flushing, stoppedBy, press } = useSendPress(() => { setShowEnquiry(true); });

  if (!hasObjects || configId === null) return null;
  // The guest enquiry (POST /public/enquiries) accepts only a guest's draft. A
  // plan saved to an account, a client's or staff's, goes to the venue through
  // its review (SubmitForReviewPanel) or the share lens, so this button could
  // only fail for it, after the whole form was filled in (QoL E-01).
  if (!isPublicPreview) return null;
  if (isNarrow || isTouch) return null;

  const handleSend = (): void => {
    if (!timelinePreviewActive) press(configId);
  };

  const sendAction = <><button type="button" aria-label="Send to Events Team"
    style={{ ...sendBtn, opacity: flushing || timelinePreviewActive ? 0.6 : 1 }}
    onClick={handleSend} disabled={flushing || timelinePreviewActive} aria-busy={flushing}
    title={timelinePreviewActive ? "Exit the room timeline preview before sending this saved plan." : undefined}>
    {flushing && <ActivityIndicator size={18} />}
    {flushing ? "Preparing layout" : timelinePreviewActive ? "Exit preview to send" : "Send to Events Team"}
  </button>
    {/* One region, there from the start: a notice put into the page already holding its words is not reliably read out. */}
    <p role="alert" className={stoppedBy === null ? "vv-sr-only" : undefined}
      style={stoppedBy === null ? undefined : { ...stoppedStyle, ...(embedded ? underTheButton : noWider) }}>{stoppedBy}</p>
  </>;
  return (
    <>
      {embedded ? <div className="reference-handoff-action" data-testid="save-send-panel">{sendAction}</div> : <FloatingWidgetFrame
        id="save-send-panel"
        title="Client handoff"
        compactLabel="Send"
        className="save-send-widget"
        defaultPlacement={saveSendPanelPlacement(avoidRightDock)}
        avoidSelectors={SAVE_SEND_AVOID_SELECTORS}
        avoidPaddingPx={14}
        strategy="fixed"
        testId="save-send-panel"
        zIndex={avoidRightDock ? 34 : 60}
        storageScope={avoidRightDock ? "cockpit" : "planner"}
        autoCompact={cameraInteractionActive}
      >
        {sendAction}
      </FloatingWidgetFrame>}

      {showEnquiry && (
        <GuestEnquiryModal
          configId={configId}
          onClose={() => { setShowEnquiry(false); }}
        />
      )}
    </>
  );
}
