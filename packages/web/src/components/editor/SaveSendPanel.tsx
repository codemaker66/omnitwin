import { useLayoutEffect, useRef, useState } from "react";
import { ActivityIndicator } from "../shared/Activity.js";
import { useEditorStore } from "../../stores/editor-store.js";
import { GuestEnquiryModal } from "./GuestEnquiryModal.js";
import { useIsCoarsePointer, useIsNarrowViewport } from "../../hooks/use-media-query.js";
import { IN_THE_PLANNER, useSendPress } from "./use-send-press.js";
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
  padding: "8px 12px",
  border: "1px solid rgba(201, 138, 91,0.5)",
  borderRadius: 8,
  background: "rgba(20,19,17,0.95)",
  color: "#f5f0e8",
  fontSize: 12.5,
  lineHeight: 1.4,
};
/** Between the words and the button under them, and the switch over them, in px. */
const WORDS_GAP = 8;
/**
 * In the desk's fixed corner the words stand over the button, at its width, and the button stays where it was
 * pressed. Under it is the foot of the window, which is not Send's to take: the planner's own notices stand there
 * (a failed save's, with its Retry), and so does the schedule card of a visitor who came by an event link.
 */
const overTheButton: React.CSSProperties = { margin: `${String(WORDS_GAP)}px 0` };
/** In the floating panel the words go under the button, at the panel's width, and never set it: a long sentence would widen the panel and move its button. */
const underNoWider: React.CSSProperties = { margin: `${String(WORDS_GAP)}px 0 0`, width: 0, minWidth: "100%" };
/** The room the words take over the desk's button: the switch and the panel above it step up by this much (cockpit/ReferenceViewer.css). */
const SEND_WORDS_RISE = "--send-words-rise";

/**
 * What Send says in the desk's corner. One region, there from the start: a notice put into the page already holding
 * its words is not reliably read out.
 *
 * `holding`: a press is under way. The words go at a press, and the room made for them is kept until its answer.
 * The sentence for a failed save says to send again, and without this that very press would drop the switch and the
 * panel by the words' height and lift them again a moment later.
 */
function SaidOverTheButton({ words, holding }: { readonly words: string | null; readonly holding: boolean }): React.ReactElement {
  const said = useRef<HTMLParagraphElement>(null);
  // Told before the paint, as the planner's other measured heights are: the switch is never seen under the words.
  useLayoutEffect(() => {
    const node = said.current;
    const root = document.documentElement;
    if (words === null || node === null) {
      if (!holding) root.style.removeProperty(SEND_WORDS_RISE);
      return undefined;
    }
    // Their height as laid out: a folded column is drawn a little smaller, and that is not the room they take.
    const tell = (): void => {
      root.style.setProperty(SEND_WORDS_RISE, `${String(node.offsetHeight + 2 * WORDS_GAP)}px`);
    };
    tell();
    // The words wrap again when the window changes the column's width.
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(tell);
    observer?.observe(node);
    return () => { observer?.disconnect(); };
  }, [words, holding]);
  // The room goes with the panel, whatever it was holding.
  useLayoutEffect(() => () => { document.documentElement.style.removeProperty(SEND_WORDS_RISE); }, []);
  return <p ref={said} role="alert" className={words === null ? "vv-sr-only" : undefined}
    style={words === null ? undefined : { ...stoppedStyle, ...overTheButton }}>{words}</p>;
}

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
  const { preparing: flushing, stoppedBy, press } = useSendPress(() => { setShowEnquiry(true); }, IN_THE_PLANNER);

  if (!hasObjects || configId === null) return null;
  // The guest enquiry (POST /public/enquiries) accepts only a guest's draft. A
  // plan saved to an account, a client's or staff's, goes to the venue through
  // its review (SubmitForReviewPanel) or the share lens, so this button could
  // only fail for it, after the whole form was filled in (QoL E-01).
  if (!isPublicPreview) return null;
  if (isNarrow || isTouch) return null;

  // While a send is being prepared the button is not disabled, only said to be (aria-disabled): a disabled button
  // that has the keyboard drops it, and a person who pressed Enter on it would find the keyboard on the page. The
  // hook lets one press through at a time, whatever its button shows.
  const handleSend = (): void => {
    if (!timelinePreviewActive) press(configId);
  };

  // The button's name stays "Send to Events Team", so the working words are said beside it, in a region that is there
  // from the start: the keyboard stays on the button, and what it hears is that the layout is being prepared.
  const sendButton = <>
    <button type="button" aria-label="Send to Events Team"
      style={{ ...sendBtn, opacity: flushing || timelinePreviewActive ? 0.6 : 1 }}
      onClick={handleSend} disabled={timelinePreviewActive} aria-disabled={flushing || undefined} aria-busy={flushing}
      title={timelinePreviewActive ? "Exit the room timeline preview before sending this saved plan." : undefined}>
      {flushing && <ActivityIndicator size={18} />}
      {flushing ? "Preparing layout" : timelinePreviewActive ? "Exit preview to send" : "Send to Events Team"}
    </button>
    <span className="vv-sr-only" aria-live="polite" aria-atomic="true" data-testid="send-working">{flushing ? "Preparing layout" : ""}</span>
  </>;
  return (
    <>
      {embedded ? <div className="reference-handoff-action" data-testid="save-send-panel"><SaidOverTheButton words={stoppedBy} holding={flushing} />{sendButton}</div> : <FloatingWidgetFrame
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
        {sendButton}
        {/* One region, there from the start: a notice put into the page already holding its words is not reliably read out. */}
        <p role="alert" className={stoppedBy === null ? "vv-sr-only" : undefined}
          style={stoppedBy === null ? undefined : { ...stoppedStyle, ...underNoWider }}>{stoppedBy}</p>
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
