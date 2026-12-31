import { Fragment, Suspense, lazy, useState, useCallback, useRef, useEffect, useLayoutEffect, useId, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ActivityIndicator, ActivityStatus } from "../shared/Activity.js";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useIsCoarsePointer, useIsNarrowViewport } from "../../hooks/use-media-query.js";
import {
  canRedo as historyCanRedo,
  canUndo as historyCanUndo,
} from "../../lib/editor-history.js";
import {
  MousePointer2, Armchair, RotateCw, Trash2, Undo2, Redo2,
  Camera, Grid3X3, Save, User, Eye, FileText, Check, X, MoreHorizontal,
  PenLine, Eraser, Minus, Plus,
} from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { usePlacementStore } from "../../stores/placement-store.js";
import { useSelectionStore } from "../../stores/selection-store.js";
import { useCatalogueStore } from "../../stores/catalogue-store.js";
import { useEditorStore } from "../../stores/editor-store.js";
import { useAuthStore } from "../../stores/auth-store.js";
import { accountRoute } from "../../lib/role-routing.js";
import { hasRole, VENUE_ROOM_ROLES } from "../../lib/role-capabilities.js";
import { useBookmarkStore } from "../../stores/bookmark-store.js";
import { setWallsFull, useVisibilityStore } from "../../stores/visibility-store.js";
import { useMarkupStore, MARKUP_COLOR_VALUES, type MarkupColor } from "../../stores/markup-store.js";
import { drawingKeptWords } from "../../lib/drawing-kept-words.js";
import { useToolStore } from "../../stores/tool-store.js";
import { useCockpitStore } from "../../stores/cockpit-store.js";
import type { PlannerTool } from "../../lib/planner-tools.js";
import { useEscapeLayer } from "../../lib/planner-keys.js";
import { putDownPieceInHand } from "../../lib/planner-keymap.js";
import { useLensRail, useShownLens } from "../../lib/use-lens-rail.js";
import { ReferenceSceneSettings } from "./cockpit/ReferenceSceneSettings.js";
import { HallViewSheetControls } from "./cockpit/CanvasLayerControls.js";
import { useModelledGrandHall } from "../grand-hall/hall-space.js";
import { FurnitureCataloguePreview } from "../shared/FurnitureCataloguePreview.js";
import type { FurnitureCategory } from "@omnitwin/types";
import {
  copyForEditorSaveStatus,
  copyForRefusedSave,
  deriveEditorSaveStatus,
} from "../../lib/editor-save-status.js";
import { CHOOSE_A_VERSION, goToSaveClash } from "../../lib/save-clash.js";
import { refusedOverHeldNote } from "../../lib/guest-plan-notes.js";
import {
  PLANNER_TOOLBAR_COMMAND_EVENT,
  readPlannerToolbarCommand,
} from "../../lib/planner-toolbar-events.js";
import type { CameraBookmark } from "../../lib/camera-animation.js";
import {
  CATALOGUE_CATEGORIES,
  getCatalogueByCategory,
  getCatalogueItem,
  categoryLabel,
} from "../../lib/catalogue.js";
import type { CatalogueItem } from "../../lib/catalogue.js";
import { isSceneFurniturePlacement } from "../../lib/table-dressing.js";
import { FloatingWidgetFrame, type FloatingWidgetPlacement } from "../shared/FloatingWidgetFrame.js";
import { isLayoutTimelineMutationLocked } from "../../lib/layout-timeline-preview-lock.js";
import { countLabel } from "../../lib/count-label.js";
import { plannerFeatureEnabled } from "../../lib/planner-features.js";
import { focusedByKeyboard } from "../../lib/focused-by-keyboard.js";
import { placeToolCard, toolScrolledOut, type ToolCardPlacement } from "../../lib/tool-card-placement.js";

const LazyAuthModal = lazy(() =>
  import("./AuthModal.js").then((m) => ({ default: m.AuthModal })),
);

const LazyClerkRouteProvider = lazy(() =>
  import("../auth/ClerkRouteProvider.js").then((m) => ({ default: m.ClerkRouteProvider })),
);

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------

const TOOLBAR_W = 68;
const PANEL_W = 336;
const DESKTOP_HEADER_H = 70;
const GOLD = "#c98a5b";
const ICON_SIZE = 22;

const TOOL_WIDGET_AVOID_SELECTORS = [
  "[data-testid='cockpit-topbar']",
  "[data-testid='planner-tool-pill']",
  "[data-floating-widget-id='planner-layer-controls']",
  ".cockpit-layer-controls",
  "[data-testid='planner-toolbar']",
  "[data-floating-widget-id='planner-view-mode']",
  "[data-floating-widget-id='planner-spatial-hud']",
  "[data-floating-widget-id='cockpit-minimap']",
  "[data-floating-widget-id='save-send-panel']",
  "[data-floating-widget-id='truth-mode-indicator']",
  "[data-floating-widget-id='placement-coach']",
  "[data-testid='cockpit-truth-rail']",
  "[data-testid='truth-mode-popover']",
  ".planner-command-deck",
  "[data-testid='cockpit-bottom']",
] as const;

const toolbarStyle: React.CSSProperties = {
  position: "fixed", left: 0, top: DESKTOP_HEADER_H, bottom: 0, width: TOOLBAR_W,
  background: "linear-gradient(180deg, rgba(7,7,7,0.99) 0%, rgba(18,15,12,0.99) 48%, rgba(8,8,8,0.99) 100%)",
  borderRight: "1px solid rgba(201,138,91,0.24)",
  boxShadow: "12px 0 42px rgba(0,0,0,0.56), inset -1px 0 0 rgba(255,236,180,0.08), inset -10px 0 24px rgba(201, 138, 91,0.035)",
  display: "flex", flexDirection: "column", alignItems: "center",
  padding: "14px 0", gap: 6, zIndex: 50,
  boxSizing: "border-box",
  fontFamily: "'Inter', sans-serif",
  overflowY: "auto",
  overflowX: "hidden",
  scrollbarWidth: "none",
};

const btnStyle = (active: boolean, disabled = false, compact = false): React.CSSProperties => ({
  // Compact mode (narrow viewport bottom rail) keeps the original 48x48
  // square. Default desktop mode grows vertically to fit a 9px caption
  // beneath the icon — taller button + tighter rail gap = same rough
  // overall toolbar height even with 12 captions.
  width: compact ? 56 : 58,
  height: compact ? 52 : 58,
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  justifyContent: "center",
  gap: compact ? 2 : 3,
  border: "1px solid transparent",
  borderRadius: 10,
  cursor: disabled ? "default" : "pointer",
  background: active
    ? `linear-gradient(145deg, #dca475 0%, ${GOLD} 44%, #7e4620 100%)`
    : "linear-gradient(145deg, rgba(255,255,255,0.055), rgba(255,255,255,0.018))",
  color: active ? "#0e0e0e" : disabled ? "#555" : "#d8d8d8",
  transition: "background 0.18s, color 0.18s, border-color 0.18s, transform 0.18s, box-shadow 0.18s",
  opacity: disabled ? 0.4 : 1,
  borderColor: active ? "rgba(255,239,177,0.62)" : "rgba(255,255,255,0.045)",
  boxShadow: active
    ? "0 10px 26px rgba(201, 138, 91,0.32), 0 0 0 1px rgba(201, 138, 91,0.24), inset 0 1px 0 rgba(255,255,255,0.36)"
    : "inset 0 1px 0 rgba(255,255,255,0.045), 0 8px 18px rgba(0,0,0,0.16)",
  padding: 0,
});

const dividerStyle: React.CSSProperties = {
  width: 30,
  height: 1,
  background: "linear-gradient(90deg, transparent, rgba(201, 138, 91,0.34), transparent)",
  margin: "5px 0",
};

const panelStyle: React.CSSProperties = {
  position: "fixed", left: TOOLBAR_W, top: DESKTOP_HEADER_H, bottom: 0, width: PANEL_W,
  background: "radial-gradient(circle at 22% 0%, rgba(201, 138, 91,0.13), transparent 31%), linear-gradient(180deg, rgba(8,9,10,0.988) 0%, rgba(16,14,12,0.99) 46%, rgba(8,8,8,0.99) 100%)",
  borderRight: "1px solid rgba(201, 138, 91,0.24)",
  zIndex: 49, overflowY: "auto", padding: "24px 18px",
  fontFamily: "'Inter', sans-serif", color: "#ccc",
  backdropFilter: "blur(24px) saturate(1.05)", WebkitBackdropFilter: "blur(24px) saturate(1.05)",
  boxShadow: "18px 0 64px rgba(0,0,0,0.56), inset -1px 0 0 rgba(255,232,170,0.07), inset -16px 0 42px rgba(201, 138, 91,0.04)",
};

const categoryHeaderStyle: React.CSSProperties = {
  fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: 2,
  color: GOLD, padding: "18px 8px 9px", cursor: "pointer",
  display: "flex", justifyContent: "space-between", alignItems: "center",
  borderBottom: "1px solid rgba(201, 138, 91,0.08)",
};

const catalogueHeroStyle: React.CSSProperties = {
  padding: "15px 16px",
  borderRadius: 18,
  marginBottom: 14,
  background: "linear-gradient(145deg, rgba(255,255,255,0.072), rgba(201, 138, 91,0.055))",
  border: "1px solid rgba(255,255,255,0.08)",
  boxShadow: "inset 0 1px 0 rgba(255,255,255,0.08), 0 18px 42px rgba(0,0,0,0.24)",
};

const workflowGridStyle: React.CSSProperties = {
  display: "grid",
  gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
  gap: 7,
  margin: "0 0 14px",
};

const workflowCardStyle = (active = false): React.CSSProperties => ({
  minHeight: 76,
  borderRadius: 14,
  border: active ? "1px solid rgba(201, 138, 91,0.58)" : "1px solid rgba(255,255,255,0.08)",
  background: active
    ? "linear-gradient(145deg, rgba(201,138,91,0.22), rgba(126,70,32,0.18))"
    : "linear-gradient(145deg, rgba(255,255,255,0.055), rgba(255,255,255,0.022))",
  color: active ? "#fff0c8" : "rgba(255,255,255,0.72)",
  padding: "10px 8px",
  display: "grid",
  alignContent: "space-between",
  gap: 8,
  textAlign: "left",
  cursor: "pointer",
  fontFamily: "'Inter', system-ui, sans-serif",
  boxShadow: active ? "0 12px 28px rgba(201, 138, 91,0.13), inset 0 1px 0 rgba(255,255,255,0.08)" : "none",
});

const catalogueQuickNavStyle: React.CSSProperties = {
  display: "grid",
  gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
  gap: 6,
  margin: "0 0 14px",
  padding: 6,
  borderRadius: 14,
  background: "linear-gradient(145deg, rgba(255,255,255,0.035), rgba(201, 138, 91,0.035))",
  border: "1px solid rgba(255,255,255,0.055)",
};

const catalogueChipStyle = (active: boolean): React.CSSProperties => ({
  minHeight: 42,
  borderRadius: 9,
  border: active ? `1px solid rgba(201, 138, 91,0.5)` : "1px solid rgba(255,255,255,0.08)",
  background: active
    ? "linear-gradient(145deg, rgba(220,164,117,0.28), rgba(126,70,32,0.18))"
    : "linear-gradient(145deg, rgba(255,255,255,0.045), rgba(255,255,255,0.02))",
  color: active ? "#f3ddb0" : "rgba(255,255,255,0.62)",
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 6,
  padding: "0 8px",
  cursor: "pointer",
  fontFamily: "'Inter', system-ui, sans-serif",
  fontSize: 11,
  fontWeight: 600,
  letterSpacing: 1.2,
  textTransform: "uppercase",
  boxShadow: active ? "inset 0 1px 0 rgba(255,255,255,0.08), 0 8px 22px rgba(0,0,0,0.18)" : "none",
});

const assetRowStyle: React.CSSProperties = {
  display: "flex", alignItems: "center", gap: 11, padding: "10px 10px",
  borderRadius: 12, cursor: "pointer", fontSize: 13, color: "#ddd",
  transition: "background 0.15s, border-color 0.15s",
  // A finger moving up or down the list scrolls it, from a row as from anywhere else.
  touchAction: "pan-y",
  userSelect: "none",
  WebkitUserSelect: "none",
};

const CATALOGUE_DRAG_THRESHOLD_PX = 7;

interface CatalogueDragPreview {
  readonly item: CatalogueItem;
  readonly x: number;
  readonly y: number;
  readonly active: boolean;
}

const catalogueDragPreviewStyle = (preview: CatalogueDragPreview): React.CSSProperties => ({
  position: "fixed",
  left: 0,
  top: 0,
  transform: `translate3d(${String(preview.x + 18)}px, ${String(preview.y + 14)}px, 0) scale(${preview.active ? "1.04" : "0.96"}) rotate(-1.5deg)`,
  transformOrigin: "16px 16px",
  width: 238,
  minHeight: 82,
  pointerEvents: "none",
  zIndex: 220,
  display: "grid",
  gridTemplateColumns: "54px minmax(0, 1fr)",
  gap: 12,
  alignItems: "center",
  padding: "12px 14px",
  borderRadius: 18,
  background: "linear-gradient(145deg, rgba(18,18,18,0.94), rgba(31,29,24,0.95))",
  border: "1px solid rgba(201, 138, 91,0.48)",
  boxShadow: preview.active
    ? "0 24px 70px rgba(0,0,0,0.58), 0 0 0 1px rgba(255,255,255,0.08), 0 0 32px rgba(201, 138, 91,0.18)"
    : "0 14px 40px rgba(0,0,0,0.46)",
  color: "#f6efe0",
  fontFamily: "'Inter', system-ui, sans-serif",
  backdropFilter: "blur(18px)",
  WebkitBackdropFilter: "blur(18px)",
  animation: "omni-catalogue-drag-lift 0.18s cubic-bezier(0.16, 1, 0.3, 1) both",
  userSelect: "none",
  WebkitUserSelect: "none",
});

const cameraItemStyle: React.CSSProperties = {
  display: "flex", flexDirection: "column", gap: 3, width: "100%", padding: "10px 14px", fontSize: 14,
  background: "none", border: "none", color: "#ccc", cursor: "pointer",
  textAlign: "left", borderRadius: 8, fontFamily: "'Inter', sans-serif",
};

const MARKUP_COLOR_META: Record<MarkupColor, {
  readonly label: string;
  readonly swatch: string;
  readonly halo: string;
}> = {
  gold: { label: "Gold", swatch: "#dca475", halo: "rgba(201, 138, 91,0.32)" },
  ivory: { label: "Ivory", swatch: "#fff2cf", halo: "rgba(255,242,207,0.26)" },
  ruby: { label: "Ruby", swatch: "#ff5d6c", halo: "rgba(169,46,58,0.28)" },
  cyan: { label: "Cyan", swatch: "#7bdcff", halo: "rgba(72,169,207,0.24)" },
};

function markupPanelContentStyle(open: boolean, mobileChrome: boolean): React.CSSProperties {
  return {
    width: mobileChrome ? "min(314px, calc(100vw - 40px))" : 192,
    maxWidth: "100%",
    padding: mobileChrome ? 6 : 4,
    color: "#f2ead9",
    fontFamily: "'Inter', system-ui, sans-serif",
    animation: open
      ? "omni-dropdown-pop 0.28s cubic-bezier(0.16, 1, 0.3, 1) forwards"
      : "omni-dropdown-pop-out 0.2s cubic-bezier(0.55, 0, 1, 0.45) forwards",
  };
}

function toolPanelPlacement(mobileChrome: boolean, desktopOffsetY: number): FloatingWidgetPlacement {
  if (mobileChrome) {
    return {
      type: "anchor",
      anchor: "bottom-left",
      offsetX: 12,
      offsetY: 126,
    };
  }

  return {
    type: "anchor",
    anchor: "top-right",
    offsetX: 28,
    offsetY: desktopOffsetY,
  };
}

function ToolWidgetPortal({ children }: { readonly children: ReactNode }): React.ReactElement | null {
  const [portalRoot, setPortalRoot] = useState<HTMLElement | null>(null);

  useEffect(() => {
    setPortalRoot(document.body);
  }, []);

  return portalRoot === null ? null : createPortal(children, portalRoot);
}

/** A mobile catalogue must escape the stage stacking context above the schedule. */
function CatalogueLayer({ mobile, children }: { readonly mobile: boolean; readonly children: ReactNode }): React.ReactElement {
  return mobile ? <ToolWidgetPortal>{children}</ToolWidgetPortal> : <>{children}</>;
}

const markupPanelEyebrowStyle: React.CSSProperties = {
  fontSize: 11,
  fontWeight: 700,
  letterSpacing: 2,
  textTransform: "uppercase",
  color: GOLD,
};

const markupPanelTitleStyle: React.CSSProperties = {
  marginTop: 4,
  fontSize: 17,
  lineHeight: 1.05,
  fontWeight: 700,
  color: "#fff6df",
};

const markupPanelDetailStyle: React.CSSProperties = {
  marginTop: 5,
  fontSize: 11,
  lineHeight: 1.35,
  color: "rgba(246,238,220,0.65)",
};

function markupActionButtonStyle(primary = false, disabled = false): React.CSSProperties {
  return {
    minHeight: 34,
    borderRadius: 10,
    border: primary ? "1px solid rgba(201, 138, 91,0.55)" : "1px solid rgba(255,255,255,0.1)",
    background: primary
      ? "linear-gradient(145deg, #c98a5b, #c98a5b)"
      : "rgba(255,255,255,0.05)",
    color: primary ? "#15120c" : "#f4ead7",
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    fontSize: 11,
    fontWeight: 600,
    cursor: disabled ? "default" : "pointer",
    opacity: disabled ? 0.42 : 1,
    padding: "0 9px",
  };
}

function MarkupToolPanel({
  open,
  mobileChrome,
}: {
  readonly open: boolean;
  readonly mobileChrome: boolean;
}): React.ReactElement {
  const selectedColor = useMarkupStore((state) => state.selectedColor);
  const selectedWidth = useMarkupStore((state) => state.selectedWidth);
  const strokes = useMarkupStore((state) => state.strokes);
  const draftStroke = useMarkupStore((state) => state.draftStroke);
  const hasClearedDrawing = useMarkupStore((state) => state.clearedStrokes !== null);
  const drawingKeptOnDevice = useMarkupStore((state) => state.keptOnDevice);
  const cameraInteractionActive = useCockpitStore((state) => state.cameraInteractionActive);
  const canUndoMarkup = draftStroke !== null || strokes.length > 0 || hasClearedDrawing;
  const widthLabel = selectedWidth < 0.024 ? "Fine" : selectedWidth > 0.052 ? "Bold" : "Signature";

  return (
    <ToolWidgetPortal>
      <FloatingWidgetFrame
        id="planner-markup-panel"
        title="Draw tools"
        compactLabel={MARKUP_COLOR_META[selectedColor].label}
        strategy="fixed"
        testId="markup-panel"
        defaultPlacement={toolPanelPlacement(mobileChrome, 216)}
        avoidSelectors={TOOL_WIDGET_AVOID_SELECTORS}
        avoidPaddingPx={12}
        storageScope={mobileChrome ? "mobile-v2" : "desktop-v2"}
        zIndex={53}
        autoCompact={cameraInteractionActive}
      >
        <div data-testid="markup-panel-body" style={markupPanelContentStyle(open, mobileChrome)}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
        <div>
          <div style={markupPanelEyebrowStyle}>Draw</div>
          <div style={markupPanelTitleStyle}>{mobileChrome ? "Draw on the floor" : "Draw notes"}</div>
        </div>
        <div style={{
          width: mobileChrome ? 44 : 36,
          height: mobileChrome ? 44 : 36,
          borderRadius: mobileChrome ? 14 : 11,
          display: "grid",
          placeItems: "center",
          background: MARKUP_COLOR_META[selectedColor].halo,
          border: "1px solid rgba(201, 138, 91,0.28)",
          color: MARKUP_COLOR_META[selectedColor].swatch,
          boxShadow: `0 0 28px ${MARKUP_COLOR_META[selectedColor].halo}`,
        }}>
          <PenLine size={mobileChrome ? 22 : 18} />
        </div>
      </div>

      <div style={markupPanelDetailStyle}>
        {mobileChrome ? "Sketch service routes, staging notes, photo angles, or quick diagrams directly in the scene." : "Routes, staging notes, and camera marks."}
      </div>
      {/* Where the drawing is kept, only as the device does it; said again as it changes. */}
      <div role="status" data-testid="markup-kept-words" style={markupPanelDetailStyle}>
        {drawingKeptWords(drawingKeptOnDevice)}
      </div>

      <div style={{ marginTop: mobileChrome ? 15 : 10, display: "grid", gap: mobileChrome ? 9 : 6 }}>
        <div style={markupPanelEyebrowStyle}>Colour</div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: mobileChrome ? 7 : 5 }}>
          {MARKUP_COLOR_VALUES.map((color) => {
            const active = color === selectedColor;
            return (
              <button
                key={color}
                type="button"
                aria-label={`Use ${MARKUP_COLOR_META[color].label} ink`}
                aria-pressed={active}
                onClick={() => { useMarkupStore.getState().setColor(color); }}
                style={{
                  minHeight: mobileChrome ? 48 : 34,
                  borderRadius: mobileChrome ? 13 : 9,
                  border: active ? "1px solid rgba(255,255,255,0.34)" : "1px solid rgba(255,255,255,0.08)",
                  background: active ? MARKUP_COLOR_META[color].halo : "rgba(255,255,255,0.035)",
                  color: "#f7ecd4",
                  cursor: "pointer",
                  display: "grid",
                  placeItems: "center",
                  boxShadow: active ? `0 0 24px ${MARKUP_COLOR_META[color].halo}` : "none",
                }}
              >
                <span style={{
                  width: mobileChrome ? 21 : 16,
                  height: mobileChrome ? 21 : 16,
                  borderRadius: "50%",
                  background: MARKUP_COLOR_META[color].swatch,
                  boxShadow: `0 0 18px ${MARKUP_COLOR_META[color].halo}`,
                }} />
              </button>
            );
          })}
        </div>
      </div>

      <div style={{ marginTop: mobileChrome ? 15 : 10, display: "grid", gap: mobileChrome ? 9 : 6 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div style={markupPanelEyebrowStyle}>Stroke</div>
          <div style={{ fontSize: 12, color: "rgba(246,238,220,0.64)", fontWeight: 700 }}>{widthLabel}</div>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: mobileChrome ? "42px 1fr 42px" : "34px 1fr 34px", gap: mobileChrome ? 8 : 6, alignItems: "center" }}>
          <button
            type="button"
            aria-label="Make the line thinner"
            onClick={() => { useMarkupStore.getState().setWidth(selectedWidth - 0.008); }}
            style={markupActionButtonStyle()}
          >
            <Minus size={16} />
          </button>
          <div style={{
            height: mobileChrome ? 42 : 34,
            borderRadius: mobileChrome ? 13 : 10,
            border: "1px solid rgba(255,255,255,0.09)",
            background: "rgba(255,255,255,0.04)",
            display: "grid",
            placeItems: "center",
            overflow: "hidden",
          }}>
            <div style={{
              width: "72%",
              height: Math.max(3, selectedWidth * 120),
              borderRadius: 999,
              background: MARKUP_COLOR_META[selectedColor].swatch,
              boxShadow: `0 0 18px ${MARKUP_COLOR_META[selectedColor].halo}`,
            }} />
          </div>
          <button
            type="button"
            aria-label="Make the line thicker"
            onClick={() => { useMarkupStore.getState().setWidth(selectedWidth + 0.008); }}
            style={markupActionButtonStyle()}
          >
            <Plus size={16} />
          </button>
        </div>
      </div>

      <div style={{ marginTop: mobileChrome ? 15 : 10, display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
        <button
          type="button"
          disabled={!canUndoMarkup}
          onClick={() => { useMarkupStore.getState().undoStroke(); }}
          style={markupActionButtonStyle(false, !canUndoMarkup)}
        >
          <Undo2 size={16} /> Undo
        </button>
        <button
          type="button"
          disabled={strokes.length === 0 && draftStroke === null}
          onClick={() => { useMarkupStore.getState().clearStrokes(); }}
          style={markupActionButtonStyle(false, strokes.length === 0 && draftStroke === null)}
        >
          <Eraser size={16} /> Clear
        </button>
      </div>

      {mobileChrome ? (
        <div style={{
          marginTop: 12,
          padding: "10px 11px",
          borderRadius: 13,
          border: "1px solid rgba(201, 138, 91,0.13)",
          background: "rgba(201, 138, 91,0.07)",
          color: "rgba(246,238,220,0.66)",
          fontSize: 11,
          lineHeight: 1.35,
        }}>
          Local planning markups only. They do not change evidence or submitted checks.
        </div>
      ) : null}
        </div>
      </FloatingWidgetFrame>
    </ToolWidgetPortal>
  );
}

function CameraViewsPanel({
  bookmarks,
  mobileChrome,
  hallControls,
  open,
  onSelect,
  onHallView,
}: {
  readonly bookmarks: readonly CameraBookmark[];
  readonly mobileChrome: boolean;
  /** The Grand Hall's views and light, first in a phone's sheet. */
  readonly hallControls: boolean;
  readonly open: boolean;
  readonly onSelect: (presetIndex: number) => void;
  /** A Grand Hall view was chosen: close, as a saved view does. */
  readonly onHallView: () => void;
}): React.ReactElement {
  const cameraInteractionActive = useCockpitStore((state) => state.cameraInteractionActive);
  return (
    <ToolWidgetPortal>
      <FloatingWidgetFrame
        id="planner-camera-views"
        title={hallControls ? "View and light" : "Camera views"}
        compactLabel={hallControls ? "View" : String(bookmarks.length)}
        strategy="fixed"
        testId="camera-views-panel"
        defaultPlacement={toolPanelPlacement(mobileChrome, 280)}
        avoidSelectors={TOOL_WIDGET_AVOID_SELECTORS}
        avoidPaddingPx={12}
        storageScope={mobileChrome ? "mobile-v2" : "desktop-v2"}
        zIndex={53}
        autoCompact={cameraInteractionActive}
      >
        <div
          style={{
            width: mobileChrome ? "min(280px, calc(100vw - 40px))" : 216,
            maxWidth: "100%",
            display: "grid",
            gap: 2,
            padding: 4,
            animation: open
              ? "omni-dropdown-pop 0.25s cubic-bezier(0.16, 1, 0.3, 1) forwards"
              : "omni-dropdown-pop-out 0.2s cubic-bezier(0.55, 0, 1, 0.45) forwards",
          }}
        >
          {hallControls ? <HallViewSheetControls onViewChosen={onHallView} /> : null}
          {bookmarks.map((bm, i) => (
            <button
              key={bm.id}
              type="button"
              className="omni-cam-item"
              style={{
                ...cameraItemStyle,
                animation: `omni-panel-item 0.25s cubic-bezier(0.16, 1, 0.3, 1) ${String(i * 0.05)}s both`,
              }}
              onClick={() => { onSelect(i); }}
            >
              <span style={{ color: "#f2f2f2", fontWeight: 600, lineHeight: 1.2 }}>
                {bm.name}
              </span>
              <span style={{ color: "rgba(255,255,255,0.44)", fontSize: 11, lineHeight: 1.2 }}>
                {bm.kind === "reference" && bm.reference !== undefined
                  ? `${bm.reference.heightMode === "custom" ? "Custom" : bm.reference.heightMode === "sitting" ? "Sitting" : "Standing"} POV - ${bm.reference.sourceLabel}`
                  : "Preset view"}
              </span>
            </button>
          ))}
        </div>
      </FloatingWidgetFrame>
    </ToolWidgetPortal>
  );
}


// ---------------------------------------------------------------------------
// Tooltip — rich animated popout labels
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Delayed unmount hook — keeps element mounted during exit animation
// ---------------------------------------------------------------------------

function useDelayedUnmount(isOpen: boolean, delayMs: number): boolean {
  const [mounted, setMounted] = useState(isOpen);
  // The previous `alive` ref guard (`if (alive.current) setMounted(false)`)
  // was intended to prevent state updates on unmounted components — but React
  // StrictMode double-invokes the mount/unmount cycle, leaving the ref stuck
  // at `false` after the simulated unmount. The timeout callback then skips
  // `setMounted(false)`, so the element is never removed from the DOM.
  // React 18 silently discards state updates on truly unmounted components,
  // making the guard unnecessary. The cleanup return already handles the
  // timeout lifecycle correctly via clearTimeout.
  // Only a panel that is still mounted waits out its exit. A panel that was
  // never open starts no timer, so nothing is left running when the planner
  // mounts with every panel closed.
  useEffect(() => {
    if (isOpen) {
      setMounted(true);
    } else if (mounted) {
      const t = setTimeout(() => { setMounted(false); }, delayMs);
      return () => { clearTimeout(t); };
    }
  }, [isOpen, delayMs, mounted]);
  return mounted;
}

// Panel entrance animations
const PANEL_ANIM_ID = "omni-panel-anims";
if (typeof document !== "undefined" && document.getElementById(PANEL_ANIM_ID) === null) {
  const ps = document.createElement("style");
  ps.id = PANEL_ANIM_ID;
  ps.textContent = `
    @keyframes omni-panel-slide {
      0% { transform: translateX(-100%); opacity: 0; filter: blur(8px); }
      60% { transform: translateX(8px); filter: blur(0); }
      100% { transform: translateX(0); opacity: 1; }
    }
    @keyframes omni-panel-slide-out {
      0% { transform: translateX(0); opacity: 1; filter: blur(0); }
      100% { transform: translateX(-100%); opacity: 0; filter: blur(8px); }
    }
    @keyframes omni-panel-item {
      0% { opacity: 0; transform: translateX(-16px); }
      100% { opacity: 1; transform: translateX(0); }
    }
    @keyframes omni-catalogue-drag-lift {
      0% { opacity: 0; filter: blur(3px); }
      100% { opacity: 1; filter: blur(0); }
    }
    @keyframes omni-catalogue-drag-pulse {
      0%, 100% { opacity: 0.48; transform: scaleX(0.82); }
      50% { opacity: 1; transform: scaleX(1); }
    }
    @keyframes omni-dropdown-pop {
      0% { opacity: 0; transform: scale(0.9) translateY(-8px); filter: blur(4px); }
      60% { transform: scale(1.02) translateY(2px); }
      100% { opacity: 1; transform: scale(1) translateY(0); filter: blur(0); }
    }
    @keyframes omni-dropdown-pop-out {
      0% { opacity: 1; transform: scale(1) translateY(0); filter: blur(0); }
      100% { opacity: 0; transform: scale(0.9) translateY(-8px); filter: blur(4px); }
    }
    .omni-asset-row {
      transition: background 0.2s cubic-bezier(0.16, 1, 0.3, 1), border-color 0.2s cubic-bezier(0.16, 1, 0.3, 1), box-shadow 0.2s cubic-bezier(0.16, 1, 0.3, 1), transform 0.2s cubic-bezier(0.16, 1, 0.3, 1) !important;
      user-select: none;
      -webkit-user-select: none;
      -webkit-user-drag: none;
      touch-action: pan-y;
    }
    .omni-asset-row * {
      user-select: none;
      -webkit-user-select: none;
      -webkit-user-drag: none;
    }
    @media (hover: hover) and (pointer: fine) {
      .omni-asset-row:hover {
        background: linear-gradient(90deg, rgba(201, 138, 91,0.14), rgba(255,255,255,0.035)) !important;
        transform: translateX(6px) !important;
        border-left: 2px solid rgba(220,164,117,0.72) !important;
        box-shadow: inset 0 1px 0 rgba(255,255,255,0.045), 0 12px 24px rgba(0,0,0,0.18);
      }
    }
    .omni-asset-row:active {
      transform: scale(0.97);
      background: rgba(201, 138, 91,0.15) !important;
    }
    @media (hover: hover) and (pointer: fine) {
      [data-testid="planner-toolbar"] button:hover:not(:disabled) {
        transform: translateY(-1px);
        box-shadow: 0 12px 26px rgba(0,0,0,0.28), inset 0 1px 0 rgba(255,255,255,0.08);
      }
    }
    [data-testid="planner-toolbar"] button:focus-visible {
      outline: 2px solid rgba(220,164,117,0.72);
      outline-offset: 2px;
    }
    [data-testid="planner-toolbar"] button:active:not(:disabled) {
      transform: scale(0.96);
    }
    .omni-catalogue-dragging .omni-asset-row {
      cursor: grabbing !important;
    }
    @media (prefers-reduced-motion: reduce) {
      @keyframes omni-panel-slide {
        0% { opacity: 0; }
        100% { opacity: 1; }
      }
      @keyframes omni-panel-slide-out {
        0% { opacity: 1; }
        100% { opacity: 0; }
      }
      @keyframes omni-dropdown-pop {
        0% { opacity: 0; }
        100% { opacity: 1; }
      }
      @keyframes omni-dropdown-pop-out {
        0% { opacity: 1; }
        100% { opacity: 0; }
      }
      @keyframes omni-panel-item {
        0% { opacity: 0; }
        100% { opacity: 1; }
      }
    }
    .omni-cam-item {
      transition: background 0.2s cubic-bezier(0.16, 1, 0.3, 1), color 0.2s cubic-bezier(0.16, 1, 0.3, 1), transform 0.2s cubic-bezier(0.16, 1, 0.3, 1) !important;
    }
    @media (hover: hover) and (pointer: fine) {
      .omni-cam-item:hover {
        background: rgba(201, 138, 91,0.1) !important;
        transform: translateX(6px) !important;
        color: #dca475 !important;
      }
    }
  `;
  document.head.appendChild(ps);
}

// Onboarding arrow + callout animations. Added outside the tooltip sheet
// so they stay mounted on first visit regardless of hover state.
const ONBOARDING_ANIM_ID = "omni-onboarding-anims";
if (typeof document !== "undefined" && document.getElementById(ONBOARDING_ANIM_ID) === null) {
  const s = document.createElement("style");
  s.id = ONBOARDING_ANIM_ID;
  s.textContent = `
    @keyframes omni-onboard-arrow {
      0%, 100% { transform: translateX(0) rotate(0deg) scale(1); }
      45%      { transform: translateX(-14px) rotate(-3deg) scale(1.06); }
      55%      { transform: translateX(-14px) rotate(-3deg) scale(1.06); }
    }
    @keyframes omni-onboard-card-in {
      0%   { opacity: 0; transform: translateX(12px) scale(0.94); }
      100% { opacity: 1; transform: translateX(0) scale(1); }
    }
    @keyframes omni-onboard-pulse-ring {
      0%   { transform: translateY(-50%) scale(0.6); opacity: 0.9; }
      100% { transform: translateY(-50%) scale(2.2); opacity: 0; }
    }
    @keyframes omni-onboard-tip-flash {
      0%, 100% { opacity: 0.4; }
      50%      { opacity: 1; }
    }
  `;
  document.head.appendChild(s);
}

const ONBOARDING_KEY = "omni-onboarding-dismissed";

/**
 * One tool's card at a time, as the planner chrome's tooltips (one host). The
 * cards share a place beside the toolbar, so a card that opens takes the last
 * one down at once, rather than over its fading exit (Tab runs through tools).
 */
let closeShownToolCard: (() => void) | null = null;

// v3 adds the -left keyframes, for a card that opens to the left of its toolbar.
const TOOLTIP_ANIM_ID = "omni-tooltip-anims-v3";
if (typeof document !== "undefined" && document.getElementById(TOOLTIP_ANIM_ID) === null) {
  const s = document.createElement("style");
  s.id = TOOLTIP_ANIM_ID;
  s.textContent = `
    @keyframes omni-tt-enter {
      0% { opacity: 0; transform: translateX(-16px) scale(0.85); filter: blur(6px); }
      60% { transform: translateX(6px) scale(1.03); filter: blur(0); }
      100% { opacity: 1; transform: translateX(0) scale(1); }
    }
    @keyframes omni-tt-pop-out {
      0% { opacity: 1; transform: translateX(0) scale(1); filter: blur(0); }
      40% { transform: translateX(4px) scale(1.08); }
      100% { opacity: 0; transform: translateX(-12px) scale(0.7); filter: blur(6px); }
    }
    @keyframes omni-tt-glow {
      0%, 100% { box-shadow: 0 12px 48px rgba(0,0,0,0.6), 0 0 0 1px rgba(201, 138, 91,0.15), inset 0 1px 0 rgba(255,255,255,0.04); }
      50% { box-shadow: 0 16px 64px rgba(0,0,0,0.7), 0 0 0 1px rgba(201, 138, 91,0.3), inset 0 1px 0 rgba(255,255,255,0.06), 0 0 24px rgba(201, 138, 91,0.08); }
    }
    @keyframes omni-tt-shimmer {
      0% { background-position: -200% 0; }
      100% { background-position: 200% 0; }
    }
    @keyframes omni-tt-arrow {
      0% { opacity: 0; transform: translateY(-50%) translateX(-4px); }
      100% { opacity: 1; transform: translateY(-50%) translateX(0); }
    }
    @keyframes omni-tt-enter-left {
      0% { opacity: 0; transform: translateX(16px) scale(0.85); filter: blur(6px); }
      60% { transform: translateX(-6px) scale(1.03); filter: blur(0); }
      100% { opacity: 1; transform: translateX(0) scale(1); }
    }
    @keyframes omni-tt-pop-out-left {
      0% { opacity: 1; transform: translateX(0) scale(1); filter: blur(0); }
      40% { transform: translateX(-4px) scale(1.08); }
      100% { opacity: 0; transform: translateX(12px) scale(0.7); filter: blur(6px); }
    }
    @keyframes omni-tt-arrow-left {
      0% { opacity: 0; transform: translateY(-50%) translateX(4px); }
      100% { opacity: 1; transform: translateY(-50%) translateX(0); }
    }
    @keyframes omni-tt-badge {
      0% { opacity: 0; transform: scale(0.8); }
      100% { opacity: 1; transform: scale(1); }
    }
  `;
  document.head.appendChild(s);
}

interface ToolBtnProps {
  readonly active: boolean;
  /** For a mode or a switch (Select, Furniture, Rotate, Draw, Snap, Walls):
   *  exposed as pressed, so the active one is announced. One-off actions such
   *  as Undo leave it out. */
  readonly pressed?: boolean;
  readonly disabled?: boolean;
  readonly label: string;
  readonly description: string;
  readonly shortcut?: string;
  /** Short caption shown under the icon (e.g. "Furniture", "Snap"). Hidden in compact mode. */
  readonly subLabel?: string;
  /** Compact mode (narrow viewport bottom rail): hide the caption, keep button square. */
  readonly compact?: boolean;
  readonly showShortcut?: boolean;
  readonly tooltipEnabled?: boolean;
  readonly onClick: () => void;
  readonly children: React.ReactNode;
}

/**
 * The Walls button's hint, as a click on a wall behaves: with `wallClickAlt`
 * (decision 4) only an Alt-click hides one, Option-click on a Mac, whose
 * browser says "Macintosh"; without it any click does. It follows the
 * button's name, "Show All Walls", so it does not say it again.
 */
function wallsHint(): string {
  if (!plannerFeatureEnabled("wallClickAlt")) return "Click a wall to toggle it.";
  const agent = typeof navigator === "undefined" ? "" : navigator.userAgent;
  return `${/Macintosh|Mac OS X/u.test(agent) ? "Option" : "Alt"}-click a wall to hide it.`;
}

function ToolBtn({
  active,
  pressed,
  disabled = false,
  label,
  description,
  shortcut,
  subLabel,
  compact = false,
  showShortcut = true,
  tooltipEnabled = true,
  onClick,
  children,
}: ToolBtnProps): React.ReactElement {
  const [showTooltip, setShowTooltip] = useState(false);
  const [exiting, setExiting] = useState(false);
  const enterTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const exitTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The card's words, its shortcut with them, are the button's description for
  // a screen reader. Their span is hidden, so a reader's browse mode or swipe
  // never lands on it: the words are said once, with the button.
  const descriptionId = useId();
  const spoken = shortcut !== undefined && showShortcut ? `${description} Shortcut: ${shortcut}.` : description;

  const cancelExit = (): void => {
    if (exitTimer.current !== null) { clearTimeout(exitTimer.current); exitTimer.current = null; }
    setExiting(false);
  };
  const onEnter = (): void => {
    cancelExit();
    enterTimer.current = setTimeout(() => { setShowTooltip(true); }, 200);
  };
  const onFocus = (event: React.FocusEvent<HTMLButtonElement>): void => {
    // Keyboard focus shows the card at once; a click's focus does not.
    if (!focusedByKeyboard(event.currentTarget)) return;
    cancelExit();
    setShowTooltip(true);
  };
  const dismiss = (): void => {
    if (enterTimer.current !== null) { clearTimeout(enterTimer.current); enterTimer.current = null; }
    if (!showTooltip) { setShowTooltip(false); return; }
    // Already leaving: one exit, one timer, however often it is asked.
    if (exitTimer.current !== null) return;
    setExiting(true);
    exitTimer.current = setTimeout(() => { exitTimer.current = null; setShowTooltip(false); setExiting(false); }, 250);
  };
  const onLeave = (): void => { dismiss(); };
  const buttonRef = useRef<HTMLButtonElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const dismissRef = useRef(dismiss);
  dismissRef.current = dismiss;
  const closeNow = (): void => {
    if (enterTimer.current !== null) { clearTimeout(enterTimer.current); enterTimer.current = null; }
    if (exitTimer.current !== null) { clearTimeout(exitTimer.current); exitTimer.current = null; }
    setShowTooltip(false);
    setExiting(false);
  };
  const closeNowRef = useRef(closeNow);
  closeNowRef.current = closeNow;
  // A disabled tool, or one whose hints are off, draws no card, so it holds no
  // place in the Escape order either.
  const cardOpen = showTooltip && !disabled && tooltipEnabled;
  // The card is the first layer of the planner's one Escape order: Escape takes
  // it down and does nothing else (WCAG 1.4.13).
  useEscapeLayer("tooltip", { open: cardOpen && !exiting, onEscape: dismiss, element: cardRef });

  // The card is drawn in a portal, fixed to the viewport, so the toolbar's own
  // scrolling never clips it (it did, in the More planner tools panel). It is
  // placed beside the toolbar before it paints, follows its tool while the
  // toolbar scrolls or the window resizes, and goes when its tool scrolls out.
  const [placement, setPlacement] = useState<ToolCardPlacement | null>(null);
  /** The card's own width, measured once while it is unplaced (its words make it 240-300 px). */
  const naturalWidth = useRef<number | null>(null);
  const placed = useRef(false);
  const place = (): void => {
    const button = buttonRef.current;
    const card = cardRef.current;
    if (button === null || card === null) return;
    const toolbarElement = button.closest<HTMLElement>("[data-testid='planner-toolbar']");
    const tool = button.getBoundingClientRect();
    const toolbar = (toolbarElement ?? button).getBoundingClientRect();
    if (toolScrolledOut(tool, toolbar)) {
      // A card already on screen goes when the toolbar scrolls its tool away. An
      // unplaced one waits, unseen, for its tool to come into view. Chromium
      // scrolls a Tabbed-to tool in before its focus event (measured at 683 x 320,
      // 17 Nov); the wait keeps the card through either order, so an engine or
      // path that focuses first and scrolls after is covered too.
      if (placed.current) dismissRef.current();
      return;
    }
    naturalWidth.current ??= card.offsetWidth;
    // The layout that sets the toolbar where it is says which way its cards
    // open (ReferenceViewer.css: the More panel, by the dock, opens left).
    const toward = toolbarElement !== null && getComputedStyle(toolbarElement).getPropertyValue("--tool-cards").trim() === "left" ? "left" : "right";
    const next = placeToolCard(tool, toolbar, { width: naturalWidth.current, height: card.offsetHeight }, { width: window.innerWidth, height: window.innerHeight }, toward);
    placed.current = true;
    setPlacement((was) => (
      was?.left === next.left && was.top === next.top && was.side === next.side && was.width === next.width && was.arrowTop === next.arrowTop ? was : next
    ));
  };
  const placeRef = useRef(place);
  placeRef.current = place;
  useLayoutEffect(() => {
    if (!cardOpen) return;
    const closeMine = (): void => { closeNowRef.current(); };
    closeShownToolCard?.();
    closeShownToolCard = closeMine;
    naturalWidth.current = null;
    placed.current = false;
    placeRef.current();
    let frame = 0;
    const follow = (): void => {
      if (frame !== 0) return;
      frame = window.requestAnimationFrame(() => { frame = 0; placeRef.current(); });
    };
    window.addEventListener("scroll", follow, { capture: true, passive: true });
    window.addEventListener("resize", follow);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("scroll", follow, { capture: true });
      window.removeEventListener("resize", follow);
      if (closeShownToolCard === closeMine) closeShownToolCard = null;
      setPlacement(null);
    };
  }, [cardOpen]);
  // A card narrowed to the room beside its toolbar wraps taller: place it again
  // at the height it is drawn now, still before it paints.
  const placedWidth = placement?.width;
  useLayoutEffect(() => {
    if (cardOpen && placedWidth !== undefined) placeRef.current();
  }, [cardOpen, placedWidth]);
  const handleClick = (): void => {
    dismiss();
    onClick();
  };
  const captionTestId = subLabel !== undefined
    ? `tool-caption-${label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}`
    : undefined;

  return (
    <div
      style={{ position: "relative", flex: "0 0 auto" }}
      onMouseEnter={tooltipEnabled ? onEnter : undefined}
      onMouseLeave={tooltipEnabled ? onLeave : undefined}
    >
      <button
        ref={buttonRef}
        type="button"
        aria-label={label}
        aria-pressed={pressed}
        aria-describedby={descriptionId}
        style={btnStyle(active, disabled, compact)}
        onClick={handleClick}
        onFocus={tooltipEnabled ? onFocus : undefined}
        onBlur={tooltipEnabled ? onLeave : undefined}
        disabled={disabled}
      >
        {children}
        {subLabel !== undefined && (
          <span data-testid={captionTestId} style={{
            // Subtle, professional caption — Inter at the 11px floor, weight
            // 600, in title case as the deck's are: uppercase at 11px ran
            // "FURNITURE" to 64.6px in a 56px button, where "Furniture" is
            // 50.7px. Active button flips to dark text on the gold gradient;
            // inactive uses a low-contrast neutral so the icon stays the
            // dominant visual element.
            display: "block",
            maxWidth: "100%",
            fontSize: 11,
            fontWeight: 600,
            letterSpacing: 0.2,
            lineHeight: 1,
            color: active
              ? "rgba(14,14,14,0.78)"
              : disabled
                ? "rgba(255,255,255,0.18)"
                : "rgba(255,255,255,0.42)",
            whiteSpace: "nowrap",
            fontFamily: "'Inter', system-ui, sans-serif",
            userSelect: "none",
            pointerEvents: "none",
          }}>
            {subLabel}
          </span>
        )}
      </button>
      <span id={descriptionId} hidden>{spoken}</span>
      {cardOpen && createPortal(
        <div ref={cardRef} data-testid="toolbox-tooltip" data-side={placement?.side} aria-hidden="true" style={{
          position: "fixed",
          left: placement?.left ?? 0,
          top: placement?.top ?? 0,
          // Its own width, or narrowed to the room beside the toolbar.
          width: placement?.width,
          // With the planner chrome's tooltips (.pc-tooltip), over the toolbar's 50.
          zIndex: 60,
          pointerEvents: "none",
          // Measured unseen, then placed before the first paint.
          visibility: placement === null ? "hidden" : "visible",
          animation: placement === null
            ? "none"
            : `${exiting ? "omni-tt-pop-out" : "omni-tt-enter"}${placement.side === "left" ? "-left" : ""} ${exiting
              ? "0.18s cubic-bezier(0.55, 0, 1, 0.45)"
              : "0.2s cubic-bezier(0.16, 1, 0.3, 1)"} forwards`,
        }}>
          {/* Arrow — large, gold-tinted, level with the tool, pointing at the toolbar */}
          <div style={{
            position: "absolute",
            ...(placement?.side === "left"
              ? { right: -10, borderLeft: "11px solid #141414" }
              : { left: -10, borderRight: "11px solid #141414" }),
            top: placement?.arrowTop ?? "50%",
            width: 0, height: 0,
            borderTop: "11px solid transparent",
            borderBottom: "11px solid transparent",
            animation: `omni-tt-arrow${placement?.side === "left" ? "-left" : ""} 0.35s cubic-bezier(0.16, 1, 0.3, 1) forwards`,
          }} />
          {/* Card */}
          <div style={{
            background: "linear-gradient(145deg, #141414 0%, #1c1c1c 50%, #181818 100%)",
            border: "1px solid rgba(201, 138, 91,0.2)",
            borderRadius: 16,
            // A card narrowed under its 240 px keeps more of its width for words.
            padding: placement !== null && placement.width < 240 ? "16px 18px 14px" : "18px 24px 16px",
            // Its words set its own width while it is measured, unplaced; placed,
            // it fills the width the placement gives it.
            minWidth: placement === null ? 240 : undefined,
            maxWidth: placement === null ? 300 : undefined,
            boxShadow: "0 12px 48px rgba(0,0,0,0.6), 0 0 0 1px rgba(201, 138, 91,0.15), inset 0 1px 0 rgba(255,255,255,0.04)",
          }}>
            {/* Gold accent bar at top */}
            <div style={{
              width: 36,
              height: 3,
              borderRadius: 2,
              background: `linear-gradient(90deg, ${GOLD}, rgba(201, 138, 91,0.3))`,
              marginBottom: 12,
            }} />
            {/* Label */}
            <div style={{
              fontSize: 20,
              fontWeight: 700,
              color: "#fff",
              letterSpacing: -0.4,
              fontFamily: "'Playfair Display', serif",
              lineHeight: 1.1,
            }}>
              {label}
            </div>
            {/* Description */}
            <div style={{
              fontSize: 14,
              color: "#999",
              marginTop: 8,
              lineHeight: 1.5,
              fontFamily: "'Inter', system-ui, sans-serif",
              fontWeight: 400,
            }}>
              {description}
            </div>
            {/* Shortcut badge */}
            {shortcut !== undefined && showShortcut && (
              <div style={{
                marginTop: 12,
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                padding: "5px 12px",
                borderRadius: 8,
                background: "linear-gradient(135deg, rgba(201, 138, 91,0.15), rgba(201, 138, 91,0.08))",
                border: "1px solid rgba(201, 138, 91,0.2)",
                color: GOLD,
                fontSize: 12,
                fontWeight: 700,
                fontFamily: "'Inter', system-ui, sans-serif",
                letterSpacing: 0.8,
                animation: "omni-tt-badge 0.4s cubic-bezier(0.16, 1, 0.3, 1) 0.15s both",
              }}>
                <span style={{ fontSize: 11, color: "rgba(201, 138, 91,0.6)", fontWeight: 500 }}>SHORTCUT</span>
                <span>{shortcut}</span>
              </div>
            )}
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Onboarding hint — first-visit arrow + callout pointing at the Furniture
// button. Dismissed permanently via localStorage["omni-onboarding-dismissed"].
// Rendered only when: (a) user hasn't dismissed, (b) no furniture placed yet
// (empty-scene heuristic — if they've already put something down, they've
// clearly found the button).
// ---------------------------------------------------------------------------

interface OnboardingHintProps {
  readonly onDismiss: () => void;
  readonly onOpenFurniture: () => void;
}

const ONBOARDING_DEFAULT_PLACEMENT: FloatingWidgetPlacement = {
  type: "anchor",
  anchor: "top-left",
  offsetX: 160,
  offsetY: 268,
};

const ONBOARDING_AVOID_SELECTORS = [
  ".planner-status-header",
  "[data-testid='cockpit-topbar']",
  "[data-testid='planner-tool-pill']",
  "[data-floating-widget-id='planner-layer-controls']",
  ".cockpit-layer-controls",
  "[data-testid='planner-toolbar']",
  "[data-floating-widget-id='planner-view-mode']",
  "[data-floating-widget-id='cockpit-minimap']",
  "[data-floating-widget-id='planner-spatial-hud']",
  "[data-floating-widget-id='placement-coach']",
  "[data-testid='cockpit-truth-rail']",
  "[data-testid='truth-mode-popover']",
  ".planner-command-deck",
  ".planner-section-slider-dock",
  "[data-testid='cockpit-bottom']",
] as const;

function OnboardingHint({ onDismiss, onOpenFurniture }: OnboardingHintProps): React.ReactElement {
  const cameraInteractionActive = useCockpitStore((state) => state.cameraInteractionActive);
  const handleOpenFurniture = (): void => {
    onOpenFurniture();
  };

  return (
    <FloatingWidgetFrame
      id="planner-onboarding"
      title="Planner start"
      compactLabel="Start"
      strategy="fixed"
      testId="planner-onboarding-widget"
      defaultPlacement={ONBOARDING_DEFAULT_PLACEMENT}
      avoidSelectors={ONBOARDING_AVOID_SELECTORS}
      avoidPaddingPx={14}
      storageScope="desktop-v1"
      zIndex={52}
      autoCompact={cameraInteractionActive}
    >
      <div
        style={{
          display: "grid",
          gap: 10,
          width: 226,
          padding: "7px 9px 10px",
          fontFamily: "'Inter', system-ui, sans-serif",
        }}
      >
        <div style={{ color: "rgba(246,239,227,0.68)", fontSize: 11.8, fontWeight: 620, lineHeight: 1.36 }}>
          Place furniture, then review Flow and Evidence.
        </div>

        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button
            type="button"
            onClick={handleOpenFurniture}
            style={{
              minHeight: 34,
              border: "1px solid rgba(255,236,180,0.42)",
              borderRadius: 7,
              background: `linear-gradient(145deg, #dca475 0%, ${GOLD} 52%, #7e4620 100%)`,
              color: "#12100c",
              cursor: "pointer",
              font: "820 12px/1 'Inter', system-ui, sans-serif",
              padding: "0 13px",
            }}
          >
            Open furniture
          </button>
          <button
            type="button"
            onClick={onDismiss}
            style={{
              minHeight: 34,
              border: "1px solid rgba(255,255,255,0.1)",
              borderRadius: 7,
              background: "rgba(255,255,255,0.045)",
              color: "rgba(246,239,227,0.68)",
              cursor: "pointer",
              font: "760 12px/1 'Inter', system-ui, sans-serif",
              padding: "0 12px",
            }}
          >
            Hide tip
          </button>
        </div>
      </div>
    </FloatingWidgetFrame>
  );
}

// ---------------------------------------------------------------------------
// Mobile interaction dock
// ---------------------------------------------------------------------------

type MobileShellMode = "idle" | "placing" | "selected";

interface MobileDockAction {
  readonly buttonRef?: React.RefObject<HTMLButtonElement>;
  readonly expanded?: boolean;
  readonly controls?: string;
  readonly label: string;
  readonly ariaLabel?: string;
  readonly active?: boolean;
  /** For a mode or a switch (Select, Draw, Snap, Walls), as on the toolbar's
   *  ToolBtn: announced pressed or not pressed, so the off state is heard too. */
  readonly pressed?: boolean;
  readonly disabled?: boolean;
  readonly tone?: "default" | "primary" | "danger" | "quiet";
  readonly onClick: () => void;
  readonly icon: React.ReactNode;
}

interface MobilePlannerDockProps {
  readonly mode: MobileShellMode;
  readonly activeTool: PlannerTool;
  readonly panelOpen: boolean;
  readonly cameraOpen: boolean;
  readonly moreOpen: boolean;
  readonly snapEnabled: boolean;
  readonly allWallsUp: boolean;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly isAuthenticated: boolean;
  readonly selectedName: string | null;
  readonly selectedDetail: string | null;
  readonly placingName: string | null;
  readonly onSelect: () => void;
  readonly onAdd: () => void;
  readonly onMarkup: () => void;
  readonly onCamera: () => void;
  readonly onMore: () => void;
  readonly onDismissMore: () => void;
  readonly onSnap: () => void;
  readonly onWalls: () => void;
  readonly onUndo: () => void;
  readonly onRedo: () => void;
  readonly onGenerateSheet: () => void;
  readonly onAuth: () => void;
  readonly onRotatePlacement: () => void;
  readonly onCancelPlacement: () => void;
  readonly onDoneSelected: () => void;
  readonly onRotateSelected: () => void;
  readonly onDeleteSelected: () => void;
}

/** The foot of a phone's or a tablet's screen: the bar, and the notices standing on it (`phoneNotices`). */
const mobileFootStyle: React.CSSProperties = {
  position: "fixed",
  left: "max(12px, env(safe-area-inset-left))",
  right: "max(12px, env(safe-area-inset-right))",
  bottom: "calc(var(--client-event-dock-height, var(--cockpit-bottom-height, 0px)) + env(safe-area-inset-bottom) + 10px)",
  zIndex: 64,
  display: "flex",
  flexDirection: "column",
  // No gap here: each notice keeps its own distance from what stands under it
  // (its stylesheet), and none while it says nothing. A gap would be kept on
  // both sides of a notice that is mounted and empty.
  pointerEvents: "none",
};

/** The bar, under whatever card it carries: the piece in hand, the one chosen, or More. */
const mobileDockWrapperStyle: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 10,
  pointerEvents: "none",
  fontFamily: "'Inter', system-ui, sans-serif",
};

const mobileDockSurfaceStyle: React.CSSProperties = {
  minHeight: 74,
  display: "grid",
  gridAutoFlow: "column",
  gridAutoColumns: "minmax(0, 1fr)",
  alignItems: "stretch",
  gap: 6,
  padding: 8,
  borderRadius: 28,
  background: "linear-gradient(145deg, rgba(11, 10, 9, 0.94), rgba(27, 22, 15, 0.92))",
  border: "1px solid rgba(246, 232, 201, 0.16)",
  boxShadow: "0 22px 60px rgba(0, 0, 0, 0.44), inset 0 1px 0 rgba(255,255,255,0.08)",
  backdropFilter: "blur(22px) saturate(1.08)",
  WebkitBackdropFilter: "blur(22px) saturate(1.08)",
  pointerEvents: "auto",
};

const mobileSheetStyle: React.CSSProperties = {
  borderRadius: 24,
  padding: 14,
  background: "rgba(248, 242, 230, 0.95)",
  border: "1px solid rgba(74,44,28,0.12)",
  boxShadow: "0 18px 48px rgba(30, 20, 10, 0.2)",
  backdropFilter: "blur(18px)",
  WebkitBackdropFilter: "blur(18px)",
  pointerEvents: "auto",
};

const mobileSheetTitleStyle: React.CSSProperties = {
  color: "#241913",
  fontSize: 15,
  fontWeight: 600,
  lineHeight: 1.2,
  marginBottom: 3,
};

const mobileSheetDetailStyle: React.CSSProperties = {
  color: "rgba(36,25,19,0.62)",
  fontSize: 12,
  fontWeight: 570,
  lineHeight: 1.35,
};

function mobileActionStyle(action: MobileDockAction): React.CSSProperties {
  const active = action.active === true;
  const primary = action.tone === "primary";
  const danger = action.tone === "danger";
  const quiet = action.tone === "quiet";
  return {
    minWidth: 0,
    minHeight: 56,
    borderRadius: 22,
    border: "1px solid transparent",
    background: primary
      ? "linear-gradient(145deg, #dca475, #c98a5b)"
      : danger
        ? "rgba(145, 34, 45, 0.18)"
        : active
          ? "linear-gradient(145deg, rgba(201, 138, 91,0.26), rgba(201, 138, 91,0.12))"
          : quiet
            ? "rgba(255,255,255,0.03)"
            : "linear-gradient(145deg, rgba(255,255,255,0.075), rgba(255,255,255,0.035))",
    borderColor: active || primary ? "rgba(255,231,166,0.28)" : "rgba(255,255,255,0.04)",
    color: primary ? "#16120c" : danger ? "#ffc1c8" : "#f6ead0",
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    fontSize: 11,
    fontWeight: 600,
    lineHeight: 1,
    cursor: action.disabled === true ? "default" : "pointer",
    opacity: action.disabled === true ? 0.36 : 1,
    padding: 6,
    transition: "background 160ms ease, transform 160ms ease, opacity 160ms ease",
  };
}

function MobileDockButton(action: MobileDockAction): React.ReactElement {
  // A mode or a switch says both states; a panel opener (Add, View, More) marks only its open one.
  return (
    <button
      type="button"
      ref={action.buttonRef}
      aria-label={action.ariaLabel ?? action.label}
      aria-expanded={action.expanded}
      aria-controls={action.controls}
      aria-pressed={action.pressed ?? (action.active === true ? true : undefined)}
      disabled={action.disabled}
      onClick={action.onClick}
      style={mobileActionStyle(action)}
    >
      {action.icon}
      <span style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", maxWidth: "100%" }}>
        {action.label}
      </span>
    </button>
  );
}

/** A finger that moves at once looks round the room, so the hold has to be said (lib/touch-arbiter). A mouse just drags. */
function HowAFingerMovesIt(): React.ReactElement | null {
  return useIsCoarsePointer() ? <div style={mobileSheetDetailStyle}>To move: hold for a moment, then drag.</div> : null;
}

function MobilePlannerDock({
  mode,
  activeTool,
  panelOpen,
  cameraOpen,
  moreOpen,
  snapEnabled,
  allWallsUp,
  canUndo,
  canRedo,
  isAuthenticated,
  selectedName,
  selectedDetail,
  placingName,
  onSelect,
  onAdd,
  onMarkup,
  onCamera,
  onMore,
  onDismissMore,
  onSnap,
  onWalls,
  onUndo,
  onRedo,
  onGenerateSheet,
  onAuth,
  onRotatePlacement,
  onCancelPlacement,
  onDoneSelected,
  onRotateSelected,
  onDeleteSelected,
}: MobilePlannerDockProps): React.ReactElement {
  // What a sentence says of a gesture follows the pointer, not the width of the window: a mouse in a narrow window has no hold.
  const finger = useIsCoarsePointer();
  const lensRail = useLensRail();
  const offersSheet = useOffersSetupSheet();
  const shownLens = useShownLens();
  const moreButtonRef = useRef<HTMLButtonElement>(null);
  const moreSheetId = useId();
  const dismissMore = (): void => {
    onDismissMore();
    moreButtonRef.current?.focus();
  };
  // Esc closes the More sheet and gives focus back to More (the planner's one Escape order).
  useEscapeLayer("panel", { open: moreOpen, onEscape: onDismissMore, returnFocusTo: moreButtonRef });
  const idleActions: readonly MobileDockAction[] = [
    { label: "Select", active: activeTool === "select", pressed: activeTool === "select", onClick: onSelect, icon: <MousePointer2 size={20} /> },
    { label: "Add", active: panelOpen, onClick: onAdd, icon: <Armchair size={20} /> },
    { label: "Draw", active: activeTool === "draw", pressed: activeTool === "draw", onClick: onMarkup, icon: <PenLine size={20} /> },
    { label: "View", active: cameraOpen, onClick: onCamera, icon: <Camera size={20} /> },
    { label: "More", active: moreOpen, expanded: moreOpen, controls: moreOpen ? moreSheetId : undefined, buttonRef: moreButtonRef, onClick: onMore, icon: <MoreHorizontal size={20} /> },
  ];
  const placingActions: readonly MobileDockAction[] = [
    { label: "Rotate", tone: "primary", onClick: onRotatePlacement, icon: <RotateCw size={20} /> },
    { label: "Cancel", tone: "quiet", onClick: onCancelPlacement, icon: <X size={20} /> },
    { label: "View", active: cameraOpen, onClick: onCamera, icon: <Camera size={20} /> },
  ];
  const selectedActions: readonly MobileDockAction[] = [
    { label: "Done", tone: "primary", onClick: onDoneSelected, icon: <Check size={20} /> },
    { label: "Rotate", onClick: onRotateSelected, icon: <RotateCw size={20} /> },
    { label: "Delete", tone: "danger", onClick: onDeleteSelected, icon: <Trash2 size={20} /> },
    { label: "View", active: cameraOpen, onClick: onCamera, icon: <Camera size={20} /> },
  ];
  const actions =
    mode === "placing" ? placingActions
      : mode === "selected" ? selectedActions
        : idleActions;

  return (
    <div data-testid="planner-toolbar" className="mobile-planner-dock" style={mobileDockWrapperStyle}>
      {mode === "placing" ? (
        <div data-testid="mobile-planner-sheet" style={mobileSheetStyle}>
          <div style={mobileSheetTitleStyle}>Tap to place {placingName ?? "item"}</div>
          <div style={mobileSheetDetailStyle}>
            {finger ? "Tap a clear spot in the hall, or hold and drag to choose one." : "Tap a clear spot in the hall."}
          </div>
        </div>
      ) : null}

      {mode === "selected" ? (
        <div data-testid="mobile-object-sheet" style={mobileSheetStyle}>
          <div style={mobileSheetTitleStyle}>{selectedName ?? "Selected item"}</div>
          {selectedDetail !== null && <div style={mobileSheetDetailStyle}>{selectedDetail}</div>}
          <HowAFingerMovesIt />
          <div id="mobile-object-notes" />
        </div>
      ) : null}

      {moreOpen ? (
        <div id={moreSheetId} data-testid="mobile-more-sheet" role="region" aria-label="More planner tools"
          style={{ ...mobileSheetStyle, display: "grid", gap: 8 }}>
          <div style={mobileSheetTitleStyle}>Planner lenses</div>
          {/* This viewer's lenses (lib/cockpit-lenses.ts): a titled section is the "Venue tools" group. */}
          {lensRail.sections.map((section) => (
            <Fragment key={section.label ?? "lenses"}>
              {section.label !== null && <div style={mobileSheetTitleStyle}>{section.label}</div>}
              <div className="mobile-planner-lenses" role="group" aria-label={section.label ?? "Planner lenses"}>
                {section.lenses.map((lens) => (
                  <button key={lens.id} type="button" className="mobile-planner-lenses__button"
                    aria-pressed={shownLens === lens.id}
                    onClick={() => {
                      useCockpitStore.getState().setMode(lens.id);
                      dismissMore();
                    }}>
                    <span>{lens.label}</span>
                    {shownLens === lens.id && <Check size={18} aria-hidden="true" />}
                  </button>
                ))}
              </div>
            </Fragment>
          ))}
          <div style={mobileSheetTitleStyle}>Tools</div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 8 }}>
            <MobileDockButton label="Snap" active={snapEnabled} pressed={snapEnabled} onClick={onSnap} icon={<Grid3X3 size={20} />} />
            <MobileDockButton label="Walls" active={allWallsUp} pressed={allWallsUp} onClick={onWalls} icon={<Eye size={20} />} />
            <MobileDockButton label="Undo" disabled={!canUndo} onClick={onUndo} icon={<Undo2 size={20} />} />
            <MobileDockButton label="Redo" disabled={!canRedo} onClick={onRedo} icon={<Redo2 size={20} />} />
            {offersSheet && <MobileDockButton label="Sheet" onClick={onGenerateSheet} icon={<FileText size={20} />} />}
            <MobileDockButton label={isAuthenticated ? "Account" : "Sign In"} onClick={onAuth} icon={<User size={20} />} />
          </div>
        </div>
      ) : null}

      <div style={mobileDockSurfaceStyle}>
        {actions.map((action) => (
          <MobileDockButton key={action.label} {...action} />
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

function shouldRenderDesktopToolbar(mobileChrome: boolean): boolean {
  return !mobileChrome;
}

/**
 * Whether the planner offers the setup sheet (Events Sheet, and Sheet in the
 * phone's More): to a guest, who may be the venue's staff not yet signed in
 * and is asked to sign in on the way, and to a signed-in person the sheet's
 * route admits, by the route's own list (router.tsx, /hallkeeper/:configId).
 * Anyone else would only meet "Access needed".
 */
function useOffersSetupSheet(): boolean {
  return useAuthStore((state) => !state.isAuthenticated || state.user === null || hasRole(VENUE_ROOM_ROLES, state.user.role));
}

interface VerticalToolboxProps {
  readonly compactDesktop?: boolean;
  /**
   * The planner's one-line notices on a phone or a tablet, where this draws
   * the bottom bar. They stand on the bar and on any card it carries. Each used
   * to keep its own distance from the foot of the window, by a height the stage
   * they are drawn in sets to zero (PlannerCockpit.css): the bar hid the line
   * that says why a tap set nothing down.
   */
  readonly phoneNotices?: React.ReactNode;
}

export function VerticalToolbox({ compactDesktop = false, phoneNotices }: VerticalToolboxProps): React.ReactElement {
  const [desktopMoreOpen, setDesktopMoreOpen] = useState(false);
  const navigate = useNavigate();
  // Narrow-viewport flag: ≤640 CSS px. Drives the bottom-rail layout AND
  // publishes CSS vars that App.tsx consumes to pad the Canvas correctly.
  const isNarrow = useIsNarrowViewport();
  const isTouch = useIsCoarsePointer();
  const mobileChrome = isNarrow || isTouch;

  // Publish toolbox dimensions as CSS vars on <html> so other fixed-
  // position chrome can align with us without importing TOOLBAR_W.
  // useLayoutEffect (not useEffect) so the Canvas wrapper reads correct
  // values on the first paint — no one-frame jump as the layout settles.
  useLayoutEffect(() => {
    if (typeof document === "undefined") return;
    const root = document.documentElement;
    if (mobileChrome) {
      root.style.setProperty("--toolbox-offset", "0px");
      root.style.setProperty("--toolbox-bottom", "calc(104px + env(safe-area-inset-bottom))");
    } else {
      root.style.setProperty("--toolbox-offset", `${String(TOOLBAR_W)}px`);
      root.style.setProperty("--toolbox-bottom", "0px");
    }
    return () => {
      root.style.removeProperty("--toolbox-offset");
      root.style.removeProperty("--toolbox-bottom");
    };
  }, [mobileChrome]);

  // The tool is the tool store's (T-671 slice 5): the furniture panel is open
  // exactly while Add is held, so A, the deck and this toolbox always agree.
  const activeTool = useToolStore((s) => s.activeTool);
  const setTool = useToolStore((s) => s.setTool);
  const panelOpen = activeTool === "add";
  const cataloguePanelRef = useRef<HTMLDivElement>(null);
  const catalogueOpenerRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!panelOpen) return;
    const opener = document.activeElement;
    catalogueOpenerRef.current = opener instanceof HTMLElement ? opener : null;
    if (!mobileChrome) return;
    return () => {
      if (opener instanceof HTMLElement && document.contains(opener)
        && cataloguePanelRef.current?.contains(document.activeElement) === true) opener.focus();
    };
  }, [mobileChrome, panelOpen]);
  const closeCatalogue = (): void => { setTool("select"); };
  // Esc closes the furniture panel and gives focus back to what opened it.
  useEscapeLayer("panel", { open: panelOpen, onEscape: closeCatalogue, returnFocusTo: () => catalogueOpenerRef.current });
  const [cameraOpen, setCameraOpen] = useState(false);
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const [collapsedCategories, setCollapsedCategories] = useState<Set<string>>(new Set());
  const [focusedCategory, setFocusedCategory] = useState<FurnitureCategory>(CATALOGUE_CATEGORIES[0] ?? "table");
  const [showAuth, setShowAuth] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [catalogueDragPreview, setCatalogueDragPreview] = useState<CatalogueDragPreview | null>(null);
  const categoryRefs = useRef<Map<FurnitureCategory, HTMLDivElement>>(new Map());
  // The drag whose own click is still to be swallowed, or null.
  const suppressNextAssetClickRef = useRef<object | null>(null);
  const catalogueDragRafRef = useRef<number | null>(null);
  const catalogueDragCleanupRef = useRef<(() => void) | null>(null);
  const [onboardingDismissed, setOnboardingDismissed] = useState<boolean>(() => {
    if (typeof window === "undefined") return true;
    try { return window.localStorage.getItem(ONBOARDING_KEY) === "1"; }
    catch { return false; }
  });
  const placedCount = usePlacementStore((s) => s.placedItems.reduce(
    (count, placed) => count + (isSceneFurniturePlacement(placed) ? 1 : 0),
    0,
  ));

  // Flags, not the history object: every drag frame records a new history.
  const canUndo = useEditorStore((s) => historyCanUndo(s.history));
  const canRedo = useEditorStore((s) => historyCanRedo(s.history));
  const snapEnabled = usePlacementStore((s) => s.snapEnabled);
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const isSaving = useEditorStore((s) => s.isSaving);
  const isDirty = useEditorStore((s) => s.isDirty);
  const saveError = useEditorStore((s) => s.saveError);
  const saveConflict = useEditorStore((s) => s.saveConflict);
  const lastSavedAt = useEditorStore((s) => s.lastSavedAt);
  const savedConfigId = useEditorStore((s) => s.configId);
  const wallMode = useVisibilityStore((s) => s.mode);
  const allWallsUp = wallMode === "manual";
  // A save refused over a note this browser is not shown (409 NOTE_HELD): the API's own sentence, and nothing that says retry.
  const refusedForHeldNote = useEditorStore((s) => refusedOverHeldNote(s.saveErrorCode));
  const saveStatus = deriveEditorSaveStatus({ configId: savedConfigId, isDirty, isSaving, saveError, lastSavedAt, refusedForHeldNote });
  const refusalStands = refusedForHeldNote && saveError !== null && !isSaving;
  const baseSaveCopy = refusalStands ? copyForRefusedSave(saveError) : copyForEditorSaveStatus(saveStatus);
  const saveCopy = saveConflict === null || isSaving
    ? baseSaveCopy
    : {
      label: CHOOSE_A_VERSION,
      shortLabel: "Choose",
      description: saveConflict.savedInStudio === true
        ? "This plan was last saved in the new planner and can only be changed there now."
        : "This layout was changed elsewhere. Nothing more is saved until you choose which version to keep.",
    };
  const selectedIds = useSelectionStore((s) => s.selectedIds);
  // Catalogue ids of the selected furniture only: dragging replaces placedItems
  // every frame, and positions never reach the toolbox.
  const selectedFurniture = usePlacementStore(useShallow((s) => s.placedItems
    .filter((item) => selectedIds.has(item.id) && isSceneFurniturePlacement(item))
    .map((item) => item.catalogueItemId)));
  const selectedTables = selectedFurniture.filter((catalogueItemId) => getCatalogueItem(catalogueItemId)?.category === "table");
  const selectedChairs = selectedFurniture.filter((catalogueItemId) => getCatalogueItem(catalogueItemId)?.category === "chair");
  const selectedItem = selectedTables[0] ?? selectedFurniture[0];
  const selectedCatalogueItem = selectedItem !== undefined
    ? getCatalogueItem(selectedItem)
    : undefined;
  const selectedName = selectedTables.length > 1 ? `${String(selectedTables.length)} tables selected` : selectedCatalogueItem?.name ?? null;
  const selectedDetail = selectedFurniture.length > 1
    ? `${countLabel(selectedChairs.length, "chair")} placed · ${countLabel(selectedFurniture.length, "object")} selected`
    : selectedCatalogueItem !== undefined
    ? `${selectedCatalogueItem.subtitle} · ${selectedCatalogueItem.width.toFixed(1)}m × ${selectedCatalogueItem.depth.toFixed(1)}m`
    : null;
  const placingItemId = useCatalogueStore((s) => s.selectedItemId);
  const placingCatalogueItem = placingItemId !== null ? getCatalogueItem(placingItemId) : undefined;
  const mobileMode: MobileShellMode =
    placingItemId !== null ? "placing"
      : selectedItem !== undefined ? "selected"
        : "idle";

  const dismissOnboarding = useCallback(() => {
    setOnboardingDismissed(true);
    try { window.localStorage.setItem(ONBOARDING_KEY, "1"); } catch { /* storage unavailable */ }
  }, []);

  const openFurniturePanel = useCallback(() => {
    if (isLayoutTimelineMutationLocked()) return;
    setTool("add");
  }, [setTool]);

  // However Add was taken up (this toolbox, A, the deck), the panel shows alone
  // and the first-visit hint has done its job.
  useEffect(() => {
    if (!panelOpen) return;
    setCameraOpen(false);
    setMobileMoreOpen(false);
    setOnboardingDismissed(true);
    try { window.localStorage.setItem(ONBOARDING_KEY, "1"); } catch { /* storage unavailable */ }
  }, [panelOpen]);

  const handleToolClick = useCallback((tool: "select" | "add" | "rotate" | "draw") => {
    if (isLayoutTimelineMutationLocked()) return;
    if (tool === "add") {
      if (panelOpen) setTool("select");
      else openFurniturePanel();
    } else {
      // The store puts down the piece in hand, the selection and the tapes for Draw.
      setTool(tool);
    }
    setCameraOpen(false);
    setMobileMoreOpen(false);
  }, [openFurniturePanel, panelOpen, setTool]);

  useEffect(() => {
    function onPlannerToolbarCommand(event: Event): void {
      const command = readPlannerToolbarCommand(event);
      if (command === "open-furniture") {
        openFurniturePanel();
      } else if (command === "open-markup") {
        handleToolClick("draw");
      } else if (command === "select") {
        handleToolClick("select");
      }
    }

    window.addEventListener(PLANNER_TOOLBAR_COMMAND_EVENT, onPlannerToolbarCommand);
    return () => {
      window.removeEventListener(PLANNER_TOOLBAR_COMMAND_EVENT, onPlannerToolbarCommand);
    };
  }, [handleToolClick, openFurniturePanel]);

  // Leaving the toolbox (a phase preview, another view) puts the pen down.
  useEffect(() => () => {
    if (useToolStore.getState().activeTool === "draw") useToolStore.getState().setTool("select");
  }, []);

  // Undo/redo restore the selection the history captured (the store re-selects
  // step.selection, and its HistoryIdAdapter remaps ids so nothing dead is
  // restored). This matches the keyboard shortcut and the command deck — every
  // "Undo" surface now leaves the same selection state.
  const handleUndo = useCallback(() => {
    useEditorStore.getState().undo();
  }, []);

  const handleRedo = useCallback(() => {
    useEditorStore.getState().redo();
  }, []);

  const handleCameraToggle = useCallback(() => {
    setCameraOpen((p) => !p);
    setTool("select");
    setMobileMoreOpen(false);
  }, [setTool]);

  const handleMobileMoreToggle = useCallback(() => {
    setMobileMoreOpen((p) => !p);
    if (useToolStore.getState().activeTool === "add") setTool("select");
    setCameraOpen(false);
  }, [setTool]);

  const handleSnapToggle = useCallback(() => {
    usePlacementStore.getState().toggleSnap();
  }, []);

  // Full stands every wall up; Cut hands them back to the camera.
  const handleToggleAllWalls = useCallback(() => {
    setWallsFull(useVisibilityStore.getState().mode !== "manual");
  }, []);

  // The sheet is for the event the planner was opened from (?eventId=, as the
  // Diary opens it): without it a layout serving two events printed the
  // earlier one's hours and its ticks counted for neither. The sheet and its
  // API ignore an event the layout does not serve, and say so.
  const [plannerSearch] = useSearchParams();
  const offersSheet = useOffersSetupSheet();
  const sheetEventId = plannerSearch.get("eventId")?.trim() ?? "";
  const handleGenerateSheet = useCallback(() => {
    const configId = useEditorStore.getState().configId;
    if (configId === null) return;
    const eventQuery = sheetEventId === "" ? "" : `?eventId=${encodeURIComponent(sheetEventId)}`;
    window.open(`/hallkeeper/${configId}${eventQuery}`, "_blank");
  }, [sheetEventId]);

  // Your Account (desktop) and Account (the phone's More sheet): the person's
  // own place, never a route that refuses their role (lib/role-routing.ts).
  // This toolbox is the planner's own, so a person whose own place is the
  // planner (a caterer) is there already: the control stays put rather than
  // drop the plan's code and ?eventId from the address (#418 C2).
  const handleAuth = useCallback(() => {
    const { isAuthenticated: signedIn, user } = useAuthStore.getState();
    if (signedIn && user !== null) {
      const destination = accountRoute(user.role, user.platformRole);
      if (destination !== "/plan") void navigate(destination);
    } else {
      setShowAuth(true);
    }
  }, [navigate]);

  const handleCancelPlacement = useCallback(() => {
    putDownPieceInHand();
    setTool("select");
  }, [setTool]);

  const handleRotatePlacement = useCallback(() => {
    usePlacementStore.getState().rotateGhost(Math.PI / 12);
  }, []);

  const handleDoneSelected = useCallback(() => {
    useSelectionStore.getState().clearSelection();
    setTool("select");
  }, [setTool]);

  // A turn of 15°, as Q gives; it is an action, not a tool to hold.
  const handleRotateSelected = useCallback(() => {
    const ids = Array.from(useSelectionStore.getState().selectedIds);
    const state = usePlacementStore.getState();
    for (const id of ids) {
      const item = state.placedItems.find((candidate) => candidate.id === id);
      if (item !== undefined && isSceneFurniturePlacement(item)) {
        state.rotateItem(id, item.rotationY + Math.PI / 12);
      }
    }
  }, []);

  const handleDeleteSelected = useCallback(() => {
    const ids = useSelectionStore.getState().selectedIds;
    usePlacementStore.getState().removeItems(ids);
    useSelectionStore.getState().clearSelection();
    setTool("select");
  }, [setTool]);

  const handleSave = useCallback(() => {
    // Punch list #10: previously called saveToServer(true) unconditionally,
    // forcing the authenticated endpoint even for guests. Guest sessions
    // would 401 silently. Now reads the live auth state at click time so
    // guests hit the public-preview endpoint and authenticated users hit
    // the auth endpoint. The store action's internal isPublicPreview check
    // still applies — if a config is already claimed, the auth path is used
    // regardless of the flag.
    const authed = useAuthStore.getState().isAuthenticated;
    if (useEditorStore.getState().saveConflict !== null) {
      goToSaveClash();
      return;
    }
    void useEditorStore.getState().saveToServer(authed);
  }, []);

  const queueCatalogueDragPreview = useCallback((item: CatalogueItem, x: number, y: number, active: boolean): void => {
    if (catalogueDragRafRef.current !== null) {
      window.cancelAnimationFrame(catalogueDragRafRef.current);
    }
    catalogueDragRafRef.current = window.requestAnimationFrame(() => {
      catalogueDragRafRef.current = null;
      setCatalogueDragPreview({ item, x, y, active });
    });
  }, []);

  const settleCatalogueDragPreview = useCallback((item: CatalogueItem, x: number, y: number): void => {
    if (catalogueDragRafRef.current !== null) {
      window.cancelAnimationFrame(catalogueDragRafRef.current);
      catalogueDragRafRef.current = null;
    }
    setCatalogueDragPreview({ item, x, y, active: false });
    window.setTimeout(() => {
      setCatalogueDragPreview((current) => current?.item.id === item.id ? null : current);
    }, 120);
  }, []);

  const handleAssetPointerDown = useCallback((item: CatalogueItem, event: React.PointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0) return;

    catalogueDragCleanupRef.current?.();

    const pointerId = event.pointerId;
    const startX = event.clientX;
    const startY = event.clientY;
    // Under a finger or a pen the list scrolls (touch-action: pan-y), and a
    // move that is mostly up or down is that, though its first few pixels still
    // arrive here. Only a sideways one picks the piece up. A mouse has a wheel
    // to scroll with, so whichever way it drags, it has the piece.
    const scrollsTheList = event.pointerType !== "mouse";
    let dragging = false;
    const thisDrag = {};

    const clearDragChrome = (): void => {
      document.body.classList.remove("omni-catalogue-dragging");
      document.body.style.cursor = "";
    };

    const finishSession = (): void => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerCancel);
      clearDragChrome();
      catalogueDragCleanupRef.current = null;
      // A mouse's release over the list brings its click at once, and by the
      // time this runs the mark has swallowed it. Most releases bring none,
      // since a drag ends somewhere else, and a mark left standing would
      // swallow the next click, meant for a piece. A finger's click may come
      // after this, so a wobble that began a drag can still take its piece by
      // its tap: the same piece, so nothing is lost. A drag begun since has a
      // mark of its own, which is not this one's to clear.
      window.setTimeout(() => {
        if (suppressNextAssetClickRef.current === thisDrag) suppressNextAssetClickRef.current = null;
      }, 0);
    };

    function beginDrag(clientX: number, clientY: number): void {
      if (dragging) return;
      dragging = true;
      suppressNextAssetClickRef.current = thisDrag;
      document.body.classList.add("omni-catalogue-dragging");
      document.body.style.cursor = "grabbing";
      useCatalogueStore.getState().startDrag(item.id);
      queueCatalogueDragPreview(item, clientX, clientY, true);
    }

    function onPointerMove(moveEvent: PointerEvent): void {
      if (moveEvent.pointerId !== pointerId) return;
      const across = Math.abs(moveEvent.clientX - startX);
      const along = Math.abs(moveEvent.clientY - startY);
      if (!dragging && Math.hypot(across, along) >= CATALOGUE_DRAG_THRESHOLD_PX && (!scrollsTheList || across > along)) {
        beginDrag(moveEvent.clientX, moveEvent.clientY);
      }
      if (dragging) {
        moveEvent.preventDefault();
        queueCatalogueDragPreview(item, moveEvent.clientX, moveEvent.clientY, true);
      }
    }

    function onPointerUp(upEvent: PointerEvent): void {
      if (upEvent.pointerId !== pointerId) return;
      finishSession();
      if (!dragging) return;
      upEvent.preventDefault();
      settleCatalogueDragPreview(item, upEvent.clientX, upEvent.clientY);
      window.setTimeout(() => {
        const catState = useCatalogueStore.getState();
        if (catState.dragActive && catState.selectedItemId === item.id) {
          catState.endDrag();
          usePlacementStore.getState().clearGhost();
          useSelectionStore.getState().setActiveGuides([]);
        }
      }, 0);
    }

    function onPointerCancel(cancelEvent: PointerEvent): void {
      if (cancelEvent.pointerId !== pointerId) return;
      finishSession();
      if (dragging) {
        useCatalogueStore.getState().endDrag();
        usePlacementStore.getState().clearGhost();
        useSelectionStore.getState().setActiveGuides([]);
      }
      // A frame already asked for would put the preview back after this clears it.
      if (catalogueDragRafRef.current !== null) {
        window.cancelAnimationFrame(catalogueDragRafRef.current);
        catalogueDragRafRef.current = null;
      }
      setCatalogueDragPreview(null);
    }

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerCancel);
    catalogueDragCleanupRef.current = finishSession;
  }, [queueCatalogueDragPreview, settleCatalogueDragPreview]);

  const handleAssetClick = useCallback((item: CatalogueItem) => {
    if (suppressNextAssetClickRef.current !== null) {
      suppressNextAssetClickRef.current = null;
      return;
    }
    useCatalogueStore.getState().selectItem(item.id);
    setTool("select");
    setMobileMoreOpen(false);
  }, [setTool]);

  const toggleCategory = useCallback((cat: string) => {
    setCollapsedCategories((prev) => {
      const next = new Set(prev);
      if (next.has(cat)) { next.delete(cat); } else { next.add(cat); }
      return next;
    });
  }, []);

  const handleCatalogueCategoryJump = useCallback((cat: FurnitureCategory) => {
    setFocusedCategory(cat);
    setCollapsedCategories((prev) => {
      const next = new Set(prev);
      next.delete(cat);
      return next;
    });
    window.requestAnimationFrame(() => {
      categoryRefs.current.get(cat)?.scrollIntoView({ block: "start", behavior: "smooth" });
    });
  }, []);

  const setCategoryRef = useCallback((cat: FurnitureCategory, node: HTMLDivElement | null) => {
    if (node === null) {
      categoryRefs.current.delete(cat);
    } else {
      categoryRefs.current.set(cat, node);
    }
  }, []);

  const handleCameraPreset = useCallback((presetIndex: number) => {
    const bookmarks = useBookmarkStore.getState().bookmarks;
    const bookmark = bookmarks[presetIndex];
    if (bookmark !== undefined) {
      useBookmarkStore.getState().requestNavigation(bookmark.id);
    }
    setCameraOpen(false);
    setMobileMoreOpen(false);
  }, []);
  const handleHallView = useCallback(() => {
    setCameraOpen(false);
    setMobileMoreOpen(false);
  }, []);

  const bookmarks = useBookmarkStore((s) => s.bookmarks);
  // A phone's stage docks no hall controls; its View sheet carries them.
  const modelledHall = useModelledGrandHall();
  const hallViewSheet = mobileChrome && modelledHall;

  // Delayed unmount for exit animations
  const panelMounted = useDelayedUnmount(panelOpen, 300);
  const cameraMounted = useDelayedUnmount(cameraOpen, 250);
  const markupMounted = useDelayedUnmount(activeTool === "draw", 220);

  // A (F for one release) opens the furniture panel, D the drawing tools, and
  // V returns to Select: the planner's tool keys (lib/planner-keymap.ts), which
  // reach this toolbox through the tool store.

  useEffect(() => {
    return () => {
      catalogueDragCleanupRef.current?.();
      if (catalogueDragRafRef.current !== null) {
        window.cancelAnimationFrame(catalogueDragRafRef.current);
        catalogueDragRafRef.current = null;
      }
      document.body.classList.remove("omni-catalogue-dragging");
      document.body.style.cursor = "";
    };
  }, []);

  // First-visit planner coach is a shared floating widget, so it can be
  // moved/minimized/reset instead of competing with the toolbar chrome.
  const showOnboarding = !onboardingDismissed
    && placedCount === 0
    && activeTool === "select"
    && !panelOpen
    && !isNarrow
    && !isTouch;

  const showDesktopHints = !isTouch && !isNarrow;
  const selectDescription = isTouch
    ? "Tap to select; drag to move."
    : "Drag to move. Shift+click to select more.";
  const addDescription = "Choose furniture to place.";
  const rotateDescription = isTouch
    ? "Rotate selected furniture."
    : "Rotate selected furniture in 15° steps.";

  const desktopToolbarVisible = shouldRenderDesktopToolbar(mobileChrome) && (!compactDesktop || desktopMoreOpen);

  return (
    <>
      {showOnboarding && !compactDesktop && (
        <OnboardingHint onDismiss={dismissOnboarding} onOpenFurniture={openFurniturePanel} />
      )}

      {mobileChrome ? (
        <div className="mobile-planner-foot" style={mobileFootStyle}>
          {phoneNotices}
          <MobilePlannerDock
            mode={mobileMode}
            activeTool={activeTool}
            panelOpen={panelOpen}
            cameraOpen={cameraOpen}
            moreOpen={mobileMoreOpen}
            snapEnabled={snapEnabled}
            allWallsUp={allWallsUp}
            canUndo={canUndo}
            canRedo={canRedo}
            isAuthenticated={isAuthenticated}
            selectedName={selectedName}
            selectedDetail={selectedDetail}
            placingName={placingCatalogueItem?.name ?? null}
            onSelect={() => { handleToolClick("select"); }}
            onAdd={() => { handleToolClick("add"); }}
            onMarkup={() => { handleToolClick("draw"); }}
            onCamera={handleCameraToggle}
            onMore={handleMobileMoreToggle}
            onDismissMore={() => { setMobileMoreOpen(false); }}
            onSnap={handleSnapToggle}
            onWalls={handleToggleAllWalls}
            onUndo={handleUndo}
            onRedo={handleRedo}
            onGenerateSheet={handleGenerateSheet}
            onAuth={handleAuth}
            onRotatePlacement={handleRotatePlacement}
            onCancelPlacement={handleCancelPlacement}
            onDoneSelected={handleDoneSelected}
            onRotateSelected={handleRotateSelected}
            onDeleteSelected={handleDeleteSelected}
          />
        </div>
      ) : null}

      {compactDesktop && !mobileChrome && <button type="button" className="reference-more-tools"
        aria-label="More planner tools" aria-expanded={desktopMoreOpen} aria-controls="reference-extra-tools"
        onClick={() => { setDesktopMoreOpen((open) => !open); }}><MoreHorizontal size={19} aria-hidden /></button>}
      {desktopToolbarVisible && (
      <div id={compactDesktop ? "reference-extra-tools" : undefined} data-testid="planner-toolbar" className={compactDesktop ? "reference-extra-tools" : undefined} style={isNarrow ? {
        // Bottom rail on phone portrait: fixed bottom, horizontal flex,
        // horizontal scroll if the tool set doesn't fit. The same buttons
        // as desktop — no progressive disclosure needed; we have ~8 primary
        // tools and each is ~48px, fitting inside a 390px screen with a
        // little scroll headroom.
        position: "fixed" as const,
        left: 0, right: 0, bottom: 0,
        height: "calc(64px + env(safe-area-inset-bottom))",
        boxSizing: "border-box" as const,
        background: "linear-gradient(180deg, rgba(8,8,8,0.98) 0%, rgba(21,17,12,0.98) 100%)",
        borderTop: "1px solid rgba(201, 138, 91,0.22)",
        boxShadow: "0 -10px 42px rgba(0,0,0,0.46), inset 0 1px 0 rgba(255,236,180,0.08)",
        display: "flex", flexDirection: "row" as const, alignItems: "center",
        padding: "6px 10px calc(6px + env(safe-area-inset-bottom))", gap: 6, zIndex: 50,
        overflowX: "auto" as const,
        scrollbarWidth: "none" as const,
        fontFamily: "'Inter', sans-serif",
      } : toolbarStyle}>
        <ToolBtn active={activeTool === "select"} pressed={activeTool === "select"} compact={isNarrow} subLabel="Select" label="Select & Move" description={selectDescription} shortcut="V" showShortcut={showDesktopHints} tooltipEnabled={showDesktopHints} onClick={() => { handleToolClick("select"); }}>
          <MousePointer2 size={ICON_SIZE} />
        </ToolBtn>

        <ToolBtn active={activeTool === "add"} pressed={activeTool === "add"} compact={isNarrow} subLabel={isNarrow ? "Place" : "Furniture"} label="Add Furniture" description={addDescription} shortcut="A" showShortcut={showDesktopHints} tooltipEnabled={showDesktopHints} onClick={() => { handleToolClick("add"); }}>
          <Armchair size={ICON_SIZE} />
        </ToolBtn>

        <ToolBtn active={activeTool === "rotate"} pressed={activeTool === "rotate"} compact={isNarrow} subLabel="Rotate" label="Rotate" description={rotateDescription} shortcut="Q / E" showShortcut={showDesktopHints} tooltipEnabled={showDesktopHints} onClick={() => { handleToolClick("rotate"); }}>
          <RotateCw size={ICON_SIZE} />
        </ToolBtn>

        <ToolBtn active={saveStatus === "saved"} compact={isNarrow} subLabel={saveCopy.shortLabel} disabled={isSaving} label={saveCopy.label} description={saveCopy.description} tooltipEnabled={showDesktopHints} onClick={handleSave}>
          {isSaving ? <ActivityIndicator size={ICON_SIZE} /> : <Save size={ICON_SIZE} />}
        </ToolBtn>

        {/* Deletes the selection, as Del does. It used to switch to a
            "delete" tool nothing read, so the press did nothing. */}
        <ToolBtn active={false} compact={isNarrow} subLabel="Delete" label="Delete" disabled={selectedIds.size === 0} description={selectedIds.size === 0 ? "Select furniture to delete it and its attached chairs." : "Delete selected furniture and attached chairs."} shortcut="Del" showShortcut={showDesktopHints} tooltipEnabled={showDesktopHints} onClick={handleDeleteSelected}>
          <Trash2 size={ICON_SIZE} />
        </ToolBtn>

        <div style={dividerStyle} />

        <ToolBtn active={false} compact={isNarrow} subLabel="Undo" disabled={!canUndo} label="Undo" description="Undo the last change." shortcut="Ctrl+Z" showShortcut={showDesktopHints} tooltipEnabled={showDesktopHints} onClick={handleUndo}>
          <Undo2 size={ICON_SIZE} />
        </ToolBtn>

        <ToolBtn active={false} compact={isNarrow} subLabel="Redo" disabled={!canRedo} label="Redo" description="Redo the last change." shortcut="Ctrl+Y" showShortcut={showDesktopHints} tooltipEnabled={showDesktopHints} onClick={handleRedo}>
          <Redo2 size={ICON_SIZE} />
        </ToolBtn>

        <div style={dividerStyle} />

        <ToolBtn active={cameraOpen} compact={isNarrow} subLabel="Camera" label="Camera Views" description="Choose a room viewpoint." tooltipEnabled={showDesktopHints} onClick={handleCameraToggle}>
          <Camera size={ICON_SIZE} />
        </ToolBtn>

        <ToolBtn active={activeTool === "draw"} pressed={activeTool === "draw"} compact={isNarrow} subLabel="Draw" label="Draw" description="Draw routes, zones and setup notes." shortcut="D" showShortcut={showDesktopHints} tooltipEnabled={showDesktopHints} onClick={() => { handleToolClick("draw"); }}>
          <PenLine size={ICON_SIZE} />
        </ToolBtn>

        <ToolBtn active={snapEnabled} pressed={snapEnabled} compact={isNarrow} subLabel="Snap" label="Grid Snap" description="Snap furniture to a 1-metre grid." shortcut="G" showShortcut={showDesktopHints} tooltipEnabled={showDesktopHints} onClick={handleSnapToggle}>
          <Grid3X3 size={ICON_SIZE} />
        </ToolBtn>

        <ToolBtn active={allWallsUp} pressed={allWallsUp} compact={isNarrow} subLabel="Walls" label="Show All Walls" description={isTouch ? "Toggle room walls." : wallsHint()} tooltipEnabled={showDesktopHints} onClick={handleToggleAllWalls}>
          <Eye size={ICON_SIZE} />
        </ToolBtn>

        {offersSheet && (
          <ToolBtn active={false} compact={isNarrow} subLabel="Sheet" label="Events Sheet" description="Print the crew setup sheet." tooltipEnabled={showDesktopHints} onClick={handleGenerateSheet}>
            <FileText size={ICON_SIZE} />
          </ToolBtn>
        )}

        <div style={{ flex: 1 }} />

        <ToolBtn active={false} compact={isNarrow} subLabel={isAuthenticated ? "Account" : "Sign In"} label={isAuthenticated ? "Your Account" : "Sign In"} description={isAuthenticated ? "Saved layouts and enquiries." : "Sign in to save and share layouts."} tooltipEnabled={showDesktopHints} onClick={handleAuth}>
          <User size={ICON_SIZE} />
        </ToolBtn>
        {compactDesktop && <ReferenceSceneSettings />}
      </div>
      )}

      {markupMounted ? (
        <MarkupToolPanel open={activeTool === "draw"} mobileChrome={mobileChrome} />
      ) : null}

      {/* === Slide-out asset panel === */}
      {panelMounted && (
        <CatalogueLayer mobile={mobileChrome}>
        <div
          ref={cataloguePanelRef}
          role="region"
          aria-label="Furniture catalogue"
          data-testid="furniture-panel"
          style={{
            ...panelStyle,
            ...(mobileChrome ? {
              left: 10,
              right: 10,
              top: "auto",
              bottom: "max(10px, env(safe-area-inset-bottom))",
              width: "auto",
              maxHeight: "min(70dvh, calc(100dvh - 108px))",
              overflowY: "hidden",
              padding: 0,
              zIndex: 100,
              backdropFilter: "none",
              WebkitBackdropFilter: "none",
              borderRadius: 18,
              boxSizing: "border-box" as const,
              boxShadow: "0 -18px 50px rgba(0,0,0,0.45), 0 0 0 1px rgba(201, 138, 91,0.12)",
            } : {}),
            animation: panelOpen
              ? "omni-panel-slide 0.45s cubic-bezier(0.16, 1, 0.3, 1) forwards"
              : "omni-panel-slide-out 0.3s cubic-bezier(0.55, 0, 1, 0.45) forwards",
          }}
        >
          {mobileChrome && <button type="button" aria-label="Close furniture catalogue"
            onClick={closeCatalogue} style={{ position: "absolute", top: 10, right: 10, zIndex: 1,
              width: 44, height: 44, display: "grid", placeItems: "center", borderRadius: 12,
              color: "#f4e5c7", background: "#27221b", border: "1px solid #756346", cursor: "pointer" }}>
            <X size={20} aria-hidden />
          </button>}
          <div style={mobileChrome ? { maxHeight: "inherit", overflowY: "auto", overscrollBehavior: "contain", padding: "24px 18px", boxSizing: "border-box" } : { display: "contents" }}>
          <div style={{ ...catalogueHeroStyle, ...(mobileChrome ? { paddingRight: 44 } : {}) }}>
            <div style={{ width: 40, height: 3, borderRadius: 2, background: `linear-gradient(90deg, ${GOLD}, rgba(201, 138, 91,0.12))`, marginBottom: 12 }} />
            <div style={{ fontSize: 11, fontWeight: 700, textTransform: "uppercase" as const, letterSpacing: 2.4, color: GOLD, marginBottom: 4 }}>
              Event kit
            </div>
            <div style={{ fontSize: 28, lineHeight: 1, fontWeight: 700, color: "#fff8e7", fontFamily: "'Playfair Display', serif", letterSpacing: -0.4 }}>
              Build the room
            </div>
            <div style={{ marginTop: 8, color: "rgba(255,246,224,0.58)", fontSize: 12, lineHeight: 1.45 }}>
              {isTouch
                ? "Tap a piece, then tap the floor to set it down."
                : "Drag chairs into rows or blocks. Drop cloths and place settings straight onto selected tables."}
            </div>
          </div>

          <div data-testid="catalogue-workflow-cards" style={workflowGridStyle}>
            <button
              type="button"
              style={workflowCardStyle(focusedCategory === "chair")}
              onClick={() => { handleCatalogueCategoryJump("chair"); }}
            >
              <Armchair size={18} />
              {/* A row is painted by a press held across the floor, and a finger there looks round the room
                  (lib/touch-arbiter). Under a finger the card says what a tap sets down, and promises no row. */}
              <span>
                <span style={{ display: "block", fontSize: 11, fontWeight: 700 }}>{isTouch ? "Chairs" : "Rows"}</span>
                <span style={{ display: "block", marginTop: 2, fontSize: 11, color: "rgba(255,255,255,0.48)" }}>{isTouch ? "one per tap" : "drag chair"}</span>
              </span>
            </button>
            <button
              type="button"
              style={workflowCardStyle(focusedCategory === "table")}
              onClick={() => { handleCatalogueCategoryJump("table"); }}
            >
              <Grid3X3 size={18} />
              <span>
                <span style={{ display: "block", fontSize: 11, fontWeight: 700 }}>Tables</span>
                <span style={{ display: "block", marginTop: 2, fontSize: 11, color: "rgba(255,255,255,0.48)" }}>rounds + rows</span>
              </span>
            </button>
            <button
              type="button"
              style={workflowCardStyle(focusedCategory === "decor")}
              onClick={() => { handleCatalogueCategoryJump("decor"); }}
            >
              <PenLine size={18} />
              <span>
                <span style={{ display: "block", fontSize: 11, fontWeight: 700 }}>Dress</span>
                <span style={{ display: "block", marginTop: 2, fontSize: 11, color: "rgba(255,255,255,0.48)" }}>cloth + plates</span>
              </span>
            </button>
          </div>

          {/* Search */}
          <div style={{ position: "relative", marginBottom: 16 }}>
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => { setSearchQuery(e.target.value); }}
              placeholder="Search furniture…"
              aria-label="Search furniture"
              style={{
                width: "100%", padding: "9px 12px 9px 32px", fontSize: 13,
                fontFamily: "'Inter', system-ui, sans-serif",
                background: "rgba(255,255,255,0.04)", border: "1px solid rgba(255,255,255,0.08)",
                borderRadius: 8, color: "#f0f0f0", outline: "none",
                boxSizing: "border-box",
                transition: "border-color 0.2s, box-shadow 0.2s",
              }}
              onFocus={(e) => { e.currentTarget.style.borderColor = "rgba(201, 138, 91,0.3)"; e.currentTarget.style.boxShadow = "0 0 0 3px rgba(201, 138, 91,0.06)"; }}
              onBlur={(e) => { e.currentTarget.style.borderColor = "rgba(255,255,255,0.08)"; e.currentTarget.style.boxShadow = "none"; }}
            />
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="rgba(255,255,255,0.3)" strokeWidth="2" strokeLinecap="round" style={{ position: "absolute", left: 10, top: "50%", transform: "translateY(-50%)", pointerEvents: "none" }}>
              <circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" />
            </svg>
          </div>

          <div style={catalogueQuickNavStyle} role="tablist" aria-label="Furniture sections">
            {CATALOGUE_CATEGORIES.map((cat) => {
              const allItems = getCatalogueByCategory(cat);
              const q = searchQuery.trim().toLowerCase();
              const visibleCount = q.length > 0
                ? allItems.filter((item) => item.name.toLowerCase().includes(q) || item.subtitle.toLowerCase().includes(q) || categoryLabel(cat).toLowerCase().includes(q)).length
                : allItems.length;
              const active = focusedCategory === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  aria-controls={`catalogue-section-${cat}`}
                  data-testid={`catalogue-section-jump-${cat}`}
                  style={catalogueChipStyle(active)}
                  onClick={() => { handleCatalogueCategoryJump(cat); }}
                >
                  <span>{categoryLabel(cat)}</span>
                  <span style={{ color: active ? "#f7e7bd" : "rgba(255,255,255,0.34)", fontVariantNumeric: "tabular-nums" }}>
                    {visibleCount}
                  </span>
                </button>
              );
            })}
          </div>

          {CATALOGUE_CATEGORIES.map((cat) => {
            const allItems = getCatalogueByCategory(cat);
            const q = searchQuery.trim().toLowerCase();
            const items = q.length > 0 ? allItems.filter((item) => item.name.toLowerCase().includes(q) || item.subtitle.toLowerCase().includes(q) || categoryLabel(cat).toLowerCase().includes(q)) : allItems;
            if (items.length === 0) return null;
            const collapsed = collapsedCategories.has(cat) && q.length === 0;
            return (
              <div
                key={cat}
                id={`catalogue-section-${cat}`}
                ref={(node) => { setCategoryRef(cat, node); }}
              >
                <div
                  data-testid={`category-header-${cat}`}
                  style={categoryHeaderStyle}
                  onClick={() => {
                    setFocusedCategory(cat);
                    toggleCategory(cat);
                  }}
                >
                  <span>{categoryLabel(cat)} <span style={{ fontSize: 11, fontWeight: 400, color: "rgba(255,255,255,0.3)" }}>{items.length}</span></span>
                  <span style={{ fontSize: 14 }}>{collapsed ? "+" : "\u2212"}</span>
                </div>
                {/* The brush is a press held across the floor, which a finger does not have there: it is not told of it. */}
                {cat === "chair" && !collapsed && q.length === 0 && !isTouch && (
                  <div
                    data-testid="chair-brush-hint"
                    style={{
                      margin: "10px 0 8px",
                      padding: "10px 11px",
                      borderRadius: 13,
                      background: "linear-gradient(145deg, rgba(201, 138, 91,0.12), rgba(255,255,255,0.045))",
                      border: "1px solid rgba(201, 138, 91,0.18)",
                      color: "rgba(255,245,220,0.72)",
                      fontSize: 11,
                      lineHeight: 1.45,
                    }}
                  >
                    <span style={{ color: GOLD, fontWeight: 700, letterSpacing: 1.4, textTransform: "uppercase" }}>Chair brush</span>
                    <span style={{ display: "block", marginTop: 3 }}>
                      Drag straight for a row; diagonally for a block.
                    </span>
                  </div>
                )}
                {!collapsed && items.map((item, idx) => (
                  <div
                    key={item.id}
                    className="omni-asset-row"
                    data-testid={`catalogue-item-${item.slug}`}
                    style={{
                      ...assetRowStyle,
                      animation: `omni-panel-item 0.3s cubic-bezier(0.16, 1, 0.3, 1) ${String(idx * 0.04)}s both`,
                      borderLeft: "2px solid transparent",
                    }}
                    draggable={false}
                    onPointerDown={(e) => { handleAssetPointerDown(item, e); }}
                    onClick={() => { handleAssetClick(item); }}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => { if (e.key === "Enter") handleAssetClick(item); }}
                  >
                    {/* Supplied-model preview, with a silhouette fallback. */}
                    <div
                      style={{
                        width: 36, height: 36, borderRadius: 8, flexShrink: 0,
                        background: "rgba(201, 138, 91,0.04)",
                        border: "1px solid rgba(201, 138, 91,0.08)",
                        display: "flex", alignItems: "center", justifyContent: "center",
                        padding: 2,
                        userSelect: "none",
                        WebkitUserSelect: "none",
                      }}
                      draggable={false}
                    >
                      <FurnitureCataloguePreview item={item} />
                    </div>
                    {/* Name + subtitle */}
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ fontSize: 13, fontWeight: 600, color: "#eee", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                        {item.name}
                      </div>
                      <div style={{ fontSize: 11, color: "rgba(255,255,255,0.35)", marginTop: 1, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                        {item.subtitle}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            );
          })}

          {/* Empty search state */}
          {searchQuery.trim().length > 0 && CATALOGUE_CATEGORIES.every((cat) => {
            const q = searchQuery.trim().toLowerCase();
            return getCatalogueByCategory(cat).filter((item) => item.name.toLowerCase().includes(q) || item.subtitle.toLowerCase().includes(q) || categoryLabel(cat).toLowerCase().includes(q)).length === 0;
          }) && (
            <div style={{ textAlign: "center", padding: "24px 8px", color: "rgba(255,255,255,0.3)", fontSize: 13 }}>
              No items match &ldquo;{searchQuery.trim()}&rdquo;
            </div>
          )}
          </div>
        </div>
        </CatalogueLayer>
      )}

      {catalogueDragPreview !== null && (
        <div
          data-testid="catalogue-drag-preview"
          style={catalogueDragPreviewStyle(catalogueDragPreview)}
          aria-hidden="true"
        >
          <div
            style={{
              width: 52,
              height: 52,
              borderRadius: 15,
              background: "linear-gradient(145deg, rgba(201, 138, 91,0.18), rgba(201, 138, 91,0.06))",
              border: "1px solid rgba(201, 138, 91,0.34)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              boxShadow: "inset 0 1px 0 rgba(255,255,255,0.08)",
            }}
          >
            <FurnitureCataloguePreview item={catalogueDragPreview.item} size={44} />
          </div>
          <div style={{ minWidth: 0 }}>
            <div style={{
              width: 34,
              height: 3,
              borderRadius: 99,
              marginBottom: 7,
              background: `linear-gradient(90deg, ${GOLD}, rgba(201, 138, 91,0.18))`,
              animation: "omni-catalogue-drag-pulse 1.1s ease-in-out infinite",
            }} />
            <div style={{
              fontSize: 14,
              fontWeight: 700,
              letterSpacing: -0.1,
              whiteSpace: "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis",
            }}>
              {catalogueDragPreview.item.name}
            </div>
            <div style={{
              marginTop: 2,
              fontSize: 11,
              color: "rgba(246,239,224,0.54)",
              whiteSpace: "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis",
            }}>
              {catalogueDragPreview.item.subtitle}
            </div>
            <div style={{
              marginTop: 8,
              fontSize: 11,
              fontWeight: 700,
              letterSpacing: 1.5,
              textTransform: "uppercase",
              color: GOLD,
            }}>
              Drop to place
            </div>
          </div>
        </div>
      )}

      {/* === Camera dropdown === */}
      {cameraMounted && (bookmarks.length > 0 || hallViewSheet) && (
        <CameraViewsPanel
          bookmarks={bookmarks}
          mobileChrome={mobileChrome}
          hallControls={hallViewSheet}
          open={cameraOpen}
          onSelect={handleCameraPreset}
          onHallView={handleHallView}
        />
      )}
      {showAuth ? (
        <Suspense fallback={<ActivityStatus variant="panel">Loading account…</ActivityStatus>}>
          <LazyClerkRouteProvider>
            <LazyAuthModal onClose={() => { setShowAuth(false); }} />
          </LazyClerkRouteProvider>
        </Suspense>
      ) : null}
    </>
  );
}
