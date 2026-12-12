import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ActivityIndicator } from "../shared/Activity.js";
import { captureEditorSession, isCurrentEditorSession, useEditorStore } from "../../stores/editor-store.js";
import { GuestEnquiryModal } from "./GuestEnquiryModal.js";
import { useIsCoarsePointer, useIsNarrowViewport } from "../../hooks/use-media-query.js";
import { prepareLayoutForGuestEnquiry } from "./send-layout-flow.js";
import { FloatingWidgetFrame, type FloatingWidgetPlacement } from "../shared/FloatingWidgetFrame.js";
import { useCockpitStore } from "../../stores/cockpit-store.js";
import { useLayoutTimelinePreviewStore } from "../../stores/layout-timeline-preview-store.js";

const DEFAULT_PANEL_RIGHT_PX = 72;
const COCKPIT_RIGHT_DOCK_WIDTH_PX = 360;
const COCKPIT_DOCK_CLEARANCE_PX = 24;

interface SaveSendPanelProps {
  readonly avoidRightDock?: boolean;
  readonly embedded?: boolean;
  readonly inDrawing?: boolean;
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

export function SaveSendPanel({
  avoidRightDock = false,
  embedded = false,
  inDrawing = false,
}: SaveSendPanelProps = {}): React.ReactElement | null {
  const hasObjects = useEditorStore((s) => s.objects.length > 0);
  const configId = useEditorStore((s) => s.configId);
  const isPublicPreview = useEditorStore((s) => s.isPublicPreview);
  const isNarrow = useIsNarrowViewport();
  const isTouch = useIsCoarsePointer();
  const cameraInteractionActive = useCockpitStore((state) => state.cameraInteractionActive);
  const timelinePreviewActive = useLayoutTimelinePreviewStore((state) => state.mode !== "inactive");
  const [showEnquiry, setShowEnquiry] = useState(false);
  const [flushing, setFlushing] = useState(false);
  const mountedRef = useRef(true);
  const [drawingHost, setDrawingHost] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    setDrawingHost(inDrawing ? document.getElementById("plan-desk-send") : null);
  }, [inDrawing, configId]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  if (!hasObjects || configId === null) return null;
  // The guest enquiry (POST /public/enquiries) accepts only a guest's draft. A
  // plan saved to an account, a client's or staff's, goes to the venue through
  // its review (SubmitForReviewPanel) or the share lens, so this button could
  // only fail for it, after the whole form was filled in (QoL E-01).
  if (!isPublicPreview) return null;
  if (isNarrow || isTouch) return null;

  const handleSend = (): void => {
    if (timelinePreviewActive) return;
    const session = captureEditorSession();
    setFlushing(true);
    void prepareLayoutForGuestEnquiry(configId)
      .then((readyToSend) => {
        if (!mountedRef.current) return;
        setFlushing(false);
        if (readyToSend && isCurrentEditorSession(session)) {
          setShowEnquiry(true);
        }
      })
      .catch(() => {
        if (mountedRef.current) {
          setFlushing(false);
        }
      });
  };

  const sendAction = <button type="button" aria-label="Send to Events Team"
    style={inDrawing ? undefined : { ...sendBtn, opacity: flushing || timelinePreviewActive ? 0.6 : 1 }}
    onClick={handleSend} disabled={flushing || timelinePreviewActive} aria-busy={flushing}
    title={timelinePreviewActive ? "Exit the room timeline preview before sending this saved plan." : undefined}>
    {flushing && <ActivityIndicator size={18} />}
    {flushing ? "Preparing layout" : timelinePreviewActive ? "Exit preview to send" : "Send to Events Team"}
  </button>;
  return (
    <>
      {inDrawing ? drawingHost !== null && createPortal(sendAction, drawingHost)
        : embedded ? <div className="reference-handoff-action" data-testid="save-send-panel">{sendAction}</div> : <FloatingWidgetFrame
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
