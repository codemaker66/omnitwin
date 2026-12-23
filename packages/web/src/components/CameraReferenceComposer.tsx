import { useEffect, useMemo, useRef, useState } from "react";
import type {
  CSSProperties,
  DragEvent as ReactDragEvent,
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
} from "react";
import { createPortal } from "react-dom";
import { Camera, Check, X } from "lucide-react";
import {
  DEFAULT_CUSTOM_EYE_HEIGHT_M,
  MAX_CUSTOM_EYE_HEIGHT_M,
  MIN_CUSTOM_EYE_HEIGHT_M,
  resolveCameraEyeHeight,
  type CameraEyeHeightMode,
} from "../lib/camera-animation.js";
import { useBookmarkStore } from "../stores/bookmark-store.js";
import { useCameraReferenceStore } from "../stores/camera-reference-store.js";
import { currentPieceId } from "../stores/editor-store.js";
import { usePlacementStore } from "../stores/placement-store.js";
import { useEscapeLayer } from "../lib/planner-keys.js";
import "./CameraReferenceComposer.css";

const GOLD = "#c98a5b";
const DIALOG_MARGIN_PX = 16;
const PANEL_WIDTH_PX = 340;
const PANEL_FALLBACK_HEIGHT_PX = 324;

const nonSelectableChromeStyle: CSSProperties = {
  userSelect: "none",
  WebkitUserSelect: "none",
};

export interface CameraReferenceDialogPosition {
  readonly left: number;
  readonly top: number;
}

interface CameraReferenceDialogSize {
  readonly width: number;
  readonly height: number;
}

interface CameraReferenceViewportSize {
  readonly width: number;
  readonly height: number;
}

interface DragState {
  readonly pointerId: number;
  readonly offsetX: number;
  readonly offsetY: number;
  readonly panelSize: CameraReferenceDialogSize;
}

function getViewportSize(): CameraReferenceViewportSize {
  if (typeof window === "undefined") return { width: 1024, height: 768 };
  return {
    width: window.innerWidth,
    height: window.innerHeight,
  };
}

function getDefaultPanelSize(viewportWidth: number): CameraReferenceDialogSize {
  return {
    width: Math.min(PANEL_WIDTH_PX, Math.max(0, viewportWidth - DIALOG_MARGIN_PX * 2)),
    height: PANEL_FALLBACK_HEIGHT_PX,
  };
}

export function clampCameraReferenceDialogPosition(
  position: CameraReferenceDialogPosition,
  viewport: CameraReferenceViewportSize,
  panelSize: CameraReferenceDialogSize = getDefaultPanelSize(viewport.width),
): CameraReferenceDialogPosition {
  const maxLeft = Math.max(DIALOG_MARGIN_PX, viewport.width - panelSize.width - DIALOG_MARGIN_PX);
  const maxTop = Math.max(DIALOG_MARGIN_PX, viewport.height - panelSize.height - DIALOG_MARGIN_PX);
  return {
    left: Math.min(Math.max(position.left, DIALOG_MARGIN_PX), maxLeft),
    top: Math.min(Math.max(position.top, DIALOG_MARGIN_PX), maxTop),
  };
}

export function getInitialCameraReferenceDialogPosition(
  screenX: number,
  screenY: number,
  viewport: CameraReferenceViewportSize = getViewportSize(),
): CameraReferenceDialogPosition {
  return clampCameraReferenceDialogPosition(
    { left: screenX + 12, top: screenY + 12 },
    viewport,
    getDefaultPanelSize(viewport.width),
  );
}

const panelStyle: CSSProperties = {
  position: "fixed",
  width: 340,
  maxWidth: "calc(100vw - 32px)",
  padding: 14,
  borderRadius: 16,
  border: "1px solid rgba(201, 138, 91,0.22)",
  background: "linear-gradient(145deg, rgba(17,17,17,0.96), rgba(28,28,28,0.96))",
  boxShadow: "0 22px 70px rgba(0,0,0,0.5), inset 0 1px 0 rgba(255,255,255,0.06)",
  color: "#f4f0e8",
  fontFamily: "'Inter', system-ui, sans-serif",
  backdropFilter: "blur(18px)",
  WebkitBackdropFilter: "blur(18px)",
  zIndex: 80,
  pointerEvents: "auto",
  ...nonSelectableChromeStyle,
};

const heightGridStyle: CSSProperties = {
  display: "grid",
  gridTemplateColumns: "1fr 1fr 1fr",
  gap: 8,
};

function heightButtonStyle(active: boolean): CSSProperties {
  return {
    minHeight: 48,
    borderRadius: 12,
    border: active ? `1px solid ${GOLD}` : "1px solid rgba(255,255,255,0.12)",
    background: active ? "rgba(201, 138, 91,0.2)" : "rgba(255,255,255,0.04)",
    color: active ? "#fff7df" : "rgba(255,255,255,0.72)",
    fontSize: 12,
    fontWeight: 600,
    cursor: "pointer",
    transition: "background 0.16s, border-color 0.16s, color 0.16s",
    ...nonSelectableChromeStyle,
  };
}

function formatHeight(heightM: number): string {
  return `${heightM.toFixed(2)} m`;
}

function sourceCopy(
  sourceLabel: string,
  source: "floor" | "furniture",
  furnitureCategory: "chair" | "table" | "other" | undefined,
): string {
  if (source === "furniture") {
    if (furnitureCategory === "chair") return `${sourceLabel} seat label`;
    if (furnitureCategory === "table") return `${sourceLabel} table label`;
  }
  return source === "furniture"
    ? `${sourceLabel} label`
    : "Floor grid viewpoint";
}

/**
 * The id the right-clicked piece goes by as the name is saved. A piece placed
 * moments before has a local id until its first save lands and gives it the
 * server's, which can happen while the name is typed: the name follows it to
 * that id. Null when the piece is no longer in the room.
 */
function pieceNamedNow(heldId: string): string | null {
  const items = usePlacementStore.getState().placedItems;
  const id = items.some((item) => item.id === heldId) ? heldId : currentPieceId(heldId);
  return items.some((item) => item.id === id) ? id : null;
}

function labelEyebrow(
  source: "floor" | "furniture",
  furnitureCategory: "chair" | "table" | "other" | undefined,
): string {
  if (source === "floor") return "Camera point of reference";
  if (furnitureCategory === "table") return "Table placement label";
  if (furnitureCategory === "chair") return "Seat placement label";
  return "Furniture placement label";
}

function labelTitle(
  source: "floor" | "furniture",
  furnitureCategory: "chair" | "table" | "other" | undefined,
): string {
  if (source === "floor") return "Add POV";
  if (furnitureCategory === "table") return "Name table";
  if (furnitureCategory === "chair") return "Name seat";
  return "Name item";
}

export function CameraReferenceComposer(): React.ReactElement | null {
  const draft = useCameraReferenceStore((s) => s.draft);
  const closeDraft = useCameraReferenceStore((s) => s.closeDraft);
  const [name, setName] = useState("");
  const [includeCameraReference, setIncludeCameraReference] = useState(false);
  const [heightMode, setHeightMode] = useState<CameraEyeHeightMode>("sitting");
  const [customHeightM, setCustomHeightM] = useState(DEFAULT_CUSTOM_EYE_HEIGHT_M);
  const [dialogPosition, setDialogPosition] = useState<CameraReferenceDialogPosition | null>(null);
  const [isDraggingDialog, setIsDraggingDialog] = useState(false);
  /** Save was refused: no piece in the room goes by the id the form holds. */
  const [nameNotSaved, setNameNotSaved] = useState(false);
  const nameInputRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLFormElement>(null);
  const dragStateRef = useRef<DragState | null>(null);

  useEffect(() => {
    if (draft === null) {
      setDialogPosition(null);
      return;
    }
    setName(draft.suggestedName);
    setNameNotSaved(false);
    setIncludeCameraReference(draft.source === "floor");
    setHeightMode(draft.source === "furniture" ? "sitting" : "standing");
    setCustomHeightM(DEFAULT_CUSTOM_EYE_HEIGHT_M);
    setDialogPosition(getInitialCameraReferenceDialogPosition(draft.screenX, draft.screenY));
    const focusTimer = window.setTimeout(() => {
      nameInputRef.current?.focus();
      nameInputRef.current?.select();
    }, 0);
    return () => {
      window.clearTimeout(focusTimer);
    };
  }, [draft]);

  useEffect(() => {
    if (draft === null) return;
    function onResize(): void {
      setDialogPosition((current) => {
        if (current === null) return current;
        const rect = panelRef.current?.getBoundingClientRect();
        const panelSize = rect === undefined
          ? getDefaultPanelSize(getViewportSize().width)
          : { width: rect.width, height: rect.height };
        return clampCameraReferenceDialogPosition(current, getViewportSize(), panelSize);
      });
    }
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
    };
  }, [draft]);

  // A label being drafted is an operation in progress: Escape discards it
  // before it steps back anything else, wherever focus is.
  useEscapeLayer("operation", { open: draft !== null, onEscape: closeDraft });

  const panelPosition = useMemo<CSSProperties>(() => {
    if (draft === null) return {};
    return dialogPosition ?? getInitialCameraReferenceDialogPosition(draft.screenX, draft.screenY);
  }, [dialogPosition, draft]);

  if (draft === null) return null;

  const activeDraft = draft;
  const furnitureCategory = activeDraft.furnitureCategory;
  const isFurnitureLabelMode = activeDraft.source === "furniture" && activeDraft.placedItemId !== null && activeDraft.placedItemId !== undefined;
  const cameraControlsVisible = activeDraft.source === "floor" || includeCameraReference;
  const resolvedHeight = resolveCameraEyeHeight(heightMode, customHeightM);
  const cleanName = name.trim().length > 0 ? name.trim() : activeDraft.suggestedName;

  function commitComposer(): void {
    const heldId = activeDraft.placedItemId ?? null;
    const pieceId = heldId === null ? null : pieceNamedNow(heldId);
    if (isFurnitureLabelMode) {
      // A piece that has gone (or that a first save renamed without saying
      // to what) keeps the form open, with the name in it, and says so.
      if (pieceId === null) {
        setNameNotSaved(true);
        return;
      }
      usePlacementStore.getState().setItemLabel(pieceId, cleanName);
    }
    if (!cameraControlsVisible) {
      closeDraft();
      return;
    }
    const id = useBookmarkStore.getState().addReferenceBookmark({
      name: cleanName,
      source: activeDraft.source,
      sourceLabel: activeDraft.sourceLabel,
      placedItemId: pieceId ?? heldId,
      point: activeDraft.point,
      baseY: activeDraft.baseY,
      yaw: activeDraft.yaw,
      heightMode,
      customEyeHeightM: customHeightM,
    });
    useBookmarkStore.getState().requestNavigation(id);
    closeDraft();
  }

  function beginDialogDrag(event: ReactPointerEvent<HTMLDivElement>): void {
    if (event.button !== 0) return;
    const rect = panelRef.current?.getBoundingClientRect();
    const currentPosition = dialogPosition ?? getInitialCameraReferenceDialogPosition(activeDraft.screenX, activeDraft.screenY);
    dragStateRef.current = {
      pointerId: event.pointerId,
      offsetX: event.clientX - (rect?.left ?? currentPosition.left),
      offsetY: event.clientY - (rect?.top ?? currentPosition.top),
      panelSize: rect === undefined
        ? getDefaultPanelSize(getViewportSize().width)
        : { width: rect.width, height: rect.height },
    };
    setIsDraggingDialog(true);
    event.currentTarget.setPointerCapture(event.pointerId);
    window.getSelection()?.removeAllRanges();
    event.preventDefault();
    event.stopPropagation();
  }

  function moveDialog(event: ReactPointerEvent<HTMLDivElement>): void {
    const dragState = dragStateRef.current;
    if (dragState === null || dragState.pointerId !== event.pointerId) return;
    setDialogPosition(clampCameraReferenceDialogPosition(
      {
        left: event.clientX - dragState.offsetX,
        top: event.clientY - dragState.offsetY,
      },
      getViewportSize(),
      dragState.panelSize,
    ));
    window.getSelection()?.removeAllRanges();
    event.preventDefault();
    event.stopPropagation();
  }

  function endDialogDrag(event: ReactPointerEvent<HTMLDivElement>): void {
    const dragState = dragStateRef.current;
    if (dragState === null || dragState.pointerId !== event.pointerId) return;
    dragStateRef.current = null;
    setIsDraggingDialog(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    window.getSelection()?.removeAllRanges();
    event.preventDefault();
    event.stopPropagation();
  }

  function preventChromeTextSelection(event: ReactMouseEvent<HTMLElement>): void {
    event.preventDefault();
  }

  function preventNativeDialogTextDrag(event: ReactDragEvent<HTMLElement>): void {
    event.preventDefault();
    event.stopPropagation();
  }

  // The stage is transformed and creates a stacking context. Keep this draggable
  // viewport dialog above the sibling inspector wherever the user moves it.
  return createPortal(
    <form
      ref={panelRef}
      className="camera-reference-composer"
      aria-label={isFurnitureLabelMode ? "Label furniture" : "Add camera POV"}
      data-testid="camera-reference-composer"
      data-camera-keyboard-lock="true"
      role="dialog"
      style={{ ...panelStyle, ...panelPosition }}
      onDragStartCapture={preventNativeDialogTextDrag}
      onDropCapture={preventNativeDialogTextDrag}
      onSubmit={(event) => {
        event.preventDefault();
        commitComposer();
      }}
    >
      <div style={{ display: "flex", alignItems: "flex-start", gap: 12 }}>
        <button
          type="button"
          data-testid="camera-reference-toggle"
          aria-label={cameraControlsVisible ? "Camera POV enabled" : "Add camera POV to this label"}
          aria-pressed={cameraControlsVisible}
          onClick={() => {
            if (activeDraft.source === "floor") return;
            setIncludeCameraReference((current) => !current);
          }}
          style={{
            width: 46,
            height: 46,
            borderRadius: 14,
            background: cameraControlsVisible
              ? "radial-gradient(circle at 45% 35%, rgba(255,237,176,0.34), rgba(201, 138, 91,0.18) 55%, rgba(201, 138, 91,0.12))"
              : "rgba(201, 138, 91,0.12)",
            border: cameraControlsVisible
              ? "1px solid rgba(201,138,91,0.78)"
              : "1px solid rgba(201, 138, 91,0.25)",
            display: "grid",
            placeItems: "center",
            color: cameraControlsVisible ? "#ffe8a1" : GOLD,
            flex: "0 0 auto",
            cursor: activeDraft.source === "floor" ? "default" : "pointer",
            boxShadow: cameraControlsVisible
              ? "0 0 0 4px rgba(201, 138, 91,0.12), 0 12px 26px rgba(201, 138, 91,0.22)"
              : "none",
            ...nonSelectableChromeStyle,
          }}
        >
          <Camera size={21} />
        </button>
        <div
          data-testid="camera-reference-drag-handle"
          aria-label={isFurnitureLabelMode ? "Move furniture label dialog" : "Move camera POV dialog"}
          onPointerDown={beginDialogDrag}
          onMouseDown={preventChromeTextSelection}
          onPointerMove={moveDialog}
          onPointerUp={endDialogDrag}
          onPointerCancel={endDialogDrag}
          onLostPointerCapture={() => {
            dragStateRef.current = null;
            setIsDraggingDialog(false);
          }}
          style={{
            display: "flex",
            alignItems: "flex-start",
            gap: 12,
            minWidth: 0,
            flex: 1,
            cursor: isDraggingDialog ? "grabbing" : "grab",
            touchAction: "none",
            ...nonSelectableChromeStyle,
          }}
        >
          <div style={{ minWidth: 0, flex: 1, ...nonSelectableChromeStyle }}>
            <div
              data-testid="camera-reference-eyebrow"
              style={{ color: GOLD, fontSize: 11, fontWeight: 700, letterSpacing: 1.8, textTransform: "uppercase", ...nonSelectableChromeStyle }}
            >
              {labelEyebrow(activeDraft.source, furnitureCategory)}
            </div>
            <div
              data-testid="camera-reference-title"
              style={{ fontSize: 18, lineHeight: 1.15, fontWeight: 700, marginTop: 3, ...nonSelectableChromeStyle }}
            >
              {labelTitle(activeDraft.source, furnitureCategory)}
            </div>
            <div
              data-testid="camera-reference-source"
              style={{ fontSize: 12, color: "rgba(255,255,255,0.58)", marginTop: 5, ...nonSelectableChromeStyle }}
            >
              {sourceCopy(draft.sourceLabel, draft.source, furnitureCategory)}
            </div>
          </div>
        </div>
        <button
          type="button"
          aria-label="Cancel camera POV"
          onClick={closeDraft}
          style={{
            width: 36,
            height: 36,
            borderRadius: 10,
            border: "1px solid rgba(255,255,255,0.1)",
            background: "rgba(255,255,255,0.04)",
            color: "rgba(255,255,255,0.72)",
            cursor: "pointer",
            display: "grid",
            placeItems: "center",
            ...nonSelectableChromeStyle,
          }}
        >
          <X size={16} />
        </button>
      </div>

      <label style={{ display: "block", marginTop: 14 }}>
        <span style={{ display: "block", fontSize: 11, fontWeight: 700, letterSpacing: 1.6, textTransform: "uppercase", color: "rgba(255,255,255,0.5)", marginBottom: 7, ...nonSelectableChromeStyle }}>
          Name
        </span>
        <input
          ref={nameInputRef}
          value={name}
          draggable={false}
          onChange={(event) => {
            setName(event.target.value);
          }}
          style={{
            width: "100%",
            minHeight: 44,
            boxSizing: "border-box",
            borderRadius: 12,
            border: "1px solid rgba(255,255,255,0.13)",
            background: "rgba(255,255,255,0.06)",
            color: "#fff",
            padding: "0 12px",
            fontSize: 14,
            outline: "none",
            userSelect: "text",
            WebkitUserSelect: "text",
          }}
        />
      </label>

      {cameraControlsVisible && (
        <div style={{ marginTop: 14 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 12, marginBottom: 8 }}>
            <span style={{ fontSize: 11, fontWeight: 700, letterSpacing: 1.6, textTransform: "uppercase", color: "rgba(255,255,255,0.5)", ...nonSelectableChromeStyle }}>
              Eye height
            </span>
            <span style={{ fontSize: 12, color: "rgba(255,255,255,0.52)", ...nonSelectableChromeStyle }}>
              {formatHeight(resolvedHeight)}
            </span>
          </div>
          <div style={heightGridStyle}>
            {(["sitting", "standing", "custom"] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                style={heightButtonStyle(heightMode === mode)}
                onClick={() => {
                  setHeightMode(mode);
                }}
              >
                {mode === "sitting" ? "Sitting" : mode === "standing" ? "Standing" : "Custom"}
              </button>
            ))}
          </div>
          {heightMode === "custom" && (
            <input
              aria-label="Custom eye height"
              type="number"
              draggable={false}
              min={MIN_CUSTOM_EYE_HEIGHT_M}
              max={MAX_CUSTOM_EYE_HEIGHT_M}
              step={0.05}
              value={customHeightM}
              onChange={(event) => {
                setCustomHeightM(Number(event.target.value));
              }}
              style={{
                marginTop: 8,
                width: "100%",
                minHeight: 44,
                boxSizing: "border-box",
                borderRadius: 12,
                border: "1px solid rgba(255,255,255,0.13)",
                background: "rgba(255,255,255,0.06)",
                color: "#fff",
                padding: "0 12px",
                fontSize: 14,
                outline: "none",
                userSelect: "text",
                WebkitUserSelect: "text",
              }}
            />
          )}
        </div>
      )}

      <p
        role="status"
        data-testid="camera-reference-not-saved"
        style={{ margin: nameNotSaved ? "12px 0 0" : 0, fontSize: 13, lineHeight: 1.4, color: "#f4f0e8", ...nonSelectableChromeStyle }}
      >
        {nameNotSaved ? "The name was not saved: this piece could not be found." : ""}
      </p>

      <button
        type="submit"
        style={{
          width: "100%",
          minHeight: 48,
          marginTop: 14,
          borderRadius: 12,
          border: "1px solid rgba(201, 138, 91,0.35)",
          background: "linear-gradient(145deg, #c98a5b, #c98a5b)",
          color: "#111",
          fontWeight: 700,
          fontSize: 14,
          cursor: "pointer",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          gap: 8,
          boxShadow: "0 10px 26px rgba(201, 138, 91,0.22)",
          ...nonSelectableChromeStyle,
        }}
      >
        <Check size={16} />
        {activeDraft.source === "floor"
          ? "Add + view"
          : cameraControlsVisible
            ? "Save label + view"
            : "Save label"}
      </button>
    </form>,
    document.body,
  );
}

export function CameraReferenceHeightSwitch(): React.ReactElement | null {
  const activeReferenceId = useBookmarkStore((s) => s.activeReferenceId);
  const bookmark = useBookmarkStore((s) =>
    activeReferenceId === null
      ? undefined
      : s.bookmarks.find((b) => b.id === activeReferenceId),
  );

  if (activeReferenceId === null || bookmark?.kind !== "reference" || bookmark.reference === undefined) {
    return null;
  }

  const activeMode = bookmark.reference.heightMode;

  return (
    <div
      aria-label="POV height"
      style={{
        position: "fixed",
        left: "calc(var(--toolbox-offset, 68px) + 18px)",
        top: 18,
        zIndex: 56,
        pointerEvents: "auto",
        display: "flex",
        alignItems: "center",
        gap: 8,
        padding: 8,
        borderRadius: 16,
        border: "1px solid rgba(201, 138, 91,0.22)",
        background: "linear-gradient(145deg, rgba(17,17,17,0.92), rgba(28,28,28,0.92))",
        color: "#f5f0e8",
        fontFamily: "'Inter', system-ui, sans-serif",
        boxShadow: "0 16px 48px rgba(0,0,0,0.38), inset 0 1px 0 rgba(255,255,255,0.06)",
        backdropFilter: "blur(16px)",
        WebkitBackdropFilter: "blur(16px)",
        ...nonSelectableChromeStyle,
      }}
    >
      <div style={{ padding: "0 6px", minWidth: 0 }}>
        <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: 1.5, color: GOLD, textTransform: "uppercase", ...nonSelectableChromeStyle }}>
          POV height
        </div>
        <div style={{ fontSize: 12, color: "rgba(255,255,255,0.58)", maxWidth: 150, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", ...nonSelectableChromeStyle }}>
          {bookmark.name}
        </div>
      </div>
      {(["sitting", "standing"] as const).map((mode) => (
        <button
          key={mode}
          type="button"
          onClick={() => {
            useBookmarkStore.getState().updateReferenceHeight(activeReferenceId, mode);
          }}
          style={{
            minWidth: 76,
            minHeight: 44,
            borderRadius: 12,
            border: activeMode === mode ? `1px solid ${GOLD}` : "1px solid rgba(255,255,255,0.12)",
            background: activeMode === mode ? "rgba(201, 138, 91,0.2)" : "rgba(255,255,255,0.04)",
            color: activeMode === mode ? "#fff7df" : "rgba(255,255,255,0.72)",
            fontSize: 12,
            fontWeight: 700,
            cursor: "pointer",
            ...nonSelectableChromeStyle,
          }}
        >
          {mode === "sitting" ? "Sitting" : "Standing"}
        </button>
      ))}
    </div>
  );
}
