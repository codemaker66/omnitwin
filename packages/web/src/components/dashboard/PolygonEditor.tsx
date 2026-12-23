import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactElement } from "react";
import { polygonBoundingBox, type FloorPlanPoint } from "@omnitwin/types";
import "./PolygonEditor.css";

// ---------------------------------------------------------------------------
// PolygonEditor — a room's floor plan, drawn and typed.
//
// The drawing adds a corner where it is clicked or tapped and moves one that
// is dragged, by mouse, pen or finger. Below it every corner is in a list with
// its two distances as numbers, so a measured room is typed as it was
// measured, and all of it can be done from a keyboard. Each corner has its
// number on the drawing, and the one in hand is lit in both places.
//
// The canvas is a fixed 400 units, drawn as wide as there is room for; the
// world viewport is computed from the polygon's bounding box so small and
// large rooms both frame nicely. During an interactive drag the viewport is
// frozen so the target doesn't drift mid-gesture. It re-fits on commit (drop,
// add, remove, a typed distance, reset) only.
//
// Coordinate mapping matches the backend contract: polygon points are 2D
// (x, y) in metres in floor-plan space, said here as "across" and "down". `y`
// is floor depth, which corresponds to `positionZ` on placed objects —
// `positionY` (vertical height) is orthogonal and not represented here.
// ---------------------------------------------------------------------------

const CANVAS_PX = 400;
const CANVAS_MARGIN_PX = 20;
const VERTEX_HIT_RADIUS_PX = 10;
/** A fingertip's reach, in pixels of the screen. */
const TOUCH_HIT_RADIUS_PX = 24;
const VERTEX_DRAW_RADIUS_PX = 6;
/** How far a corner's number stands from it, away from the room's middle. */
const NUMBER_OFFSET_PX = 20;
const MIN_VIEWPORT_M = 12;
const VIEWPORT_PADDING_FACTOR = 1.3;
const MIN_POLYGON_POINTS = 3;
const DEFAULT_RECTANGLE_METRES = 10;

export interface PolygonEditorProps {
  readonly value: readonly FloorPlanPoint[];
  readonly onChange: (next: readonly FloorPlanPoint[]) => void;
  readonly disabled?: boolean;
}

interface Viewport {
  readonly centreX: number;
  readonly centreY: number;
  readonly sizeM: number;
}

function computeViewport(points: readonly FloorPlanPoint[]): Viewport {
  if (points.length === 0) {
    return { centreX: 0, centreY: 0, sizeM: MIN_VIEWPORT_M };
  }
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  const w = maxX - minX;
  const h = maxY - minY;
  const rawSize = Math.max(w, h) * VIEWPORT_PADDING_FACTOR;
  return {
    centreX: (minX + maxX) / 2,
    centreY: (minY + maxY) / 2,
    sizeM: Math.max(MIN_VIEWPORT_M, rawSize),
  };
}

function worldToCanvas(p: FloorPlanPoint, vp: Viewport): { cx: number; cy: number } {
  const drawable = CANVAS_PX - CANVAS_MARGIN_PX * 2;
  const scale = drawable / vp.sizeM;
  return {
    cx: CANVAS_PX / 2 + (p.x - vp.centreX) * scale,
    cy: CANVAS_PX / 2 + (p.y - vp.centreY) * scale,
  };
}

/** To the whole centimetre; never minus nought. */
function toCentimetre(metres: number): number {
  return Math.round(metres * 100) / 100 + 0;
}

function canvasToWorld(cx: number, cy: number, vp: Viewport): FloorPlanPoint {
  const drawable = CANVAS_PX - CANVAS_MARGIN_PX * 2;
  const scale = drawable / vp.sizeM;
  // A pointer is no finer than a centimetre: the rest would be noise in the figures.
  return {
    x: toCentimetre((cx - CANVAS_PX / 2) / scale + vp.centreX),
    y: toCentimetre((cy - CANVAS_PX / 2) / scale + vp.centreY),
  };
}

function findNearestVertexIndex(
  canvasX: number,
  canvasY: number,
  points: readonly FloorPlanPoint[],
  vp: Viewport,
  reach: number,
): number | null {
  let best: { index: number; distSq: number } | null = null;
  const hitSq = reach * reach;
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    if (p === undefined) continue;
    const { cx, cy } = worldToCanvas(p, vp);
    const dx = cx - canvasX;
    const dy = cy - canvasY;
    const d2 = dx * dx + dy * dy;
    if (d2 <= hitSq && (best === null || d2 < best.distSq)) {
      best = { index: i, distSq: d2 };
    }
  }
  return best === null ? null : best.index;
}

function defaultRectangle(sideM: number): FloorPlanPoint[] {
  const h = sideM / 2;
  return [
    { x: -h, y: -h },
    { x: h, y: -h },
    { x: h, y: h },
    { x: -h, y: h },
  ];
}

/** A distance as it is shown: every figure that is kept, no tail of noughts. */
function shownMetres(value: number): string {
  return String(Number(value.toFixed(3)));
}

/** A distance as it was typed, or null while it is not a number. */
function readMetres(text: string): number | null {
  return /^-?(\d+(\.\d*)?|\.\d+)$/u.test(text.trim()) ? Number(text.trim()) : null;
}

/** The corner a new one starts as: halfway along the wall it is put into, or
 *  a step along while there is no wall yet. */
function newCornerAfter(points: readonly FloorPlanPoint[], index: number): FloorPlanPoint {
  const from = points[index];
  if (from === undefined) return { x: 0, y: 0 };
  const to = points[(index + 1) % points.length];
  if (to === undefined || points.length < 2) return { x: toCentimetre(from.x + DEFAULT_RECTANGLE_METRES / 2), y: from.y };
  return { x: toCentimetre((from.x + to.x) / 2), y: toCentimetre((from.y + to.y) / 2) };
}

interface DistanceFieldProps {
  readonly label: string;
  readonly corner: number;
  readonly value: number;
  readonly disabled: boolean;
  readonly onChange: (metres: number) => void;
  /** Left with something in it that is no number: the box goes back to the distance kept. */
  readonly onUnreadable: (typed: string) => void;
}

/** One distance of one corner. What is typed stays as typed while the box is
 *  in use ("12." on the way to 12.5); the drawing follows every number. */
function DistanceField({ label, corner, value, disabled, onChange, onUnreadable }: DistanceFieldProps): ReactElement {
  const [typed, setTyped] = useState<string | null>(null);
  const unreadable = typed !== null && readMetres(typed) === null;
  return (
    <label className="polygon-editor__distance">
      <span>{label}</span>
      <input
        type="text"
        inputMode="decimal"
        autoComplete="off"
        value={typed ?? shownMetres(value)}
        disabled={disabled}
        aria-label={`Corner ${String(corner)}, ${label}`}
        aria-invalid={unreadable ? true : undefined}
        onChange={(event) => {
          setTyped(event.target.value);
          const metres = readMetres(event.target.value);
          if (metres !== null) onChange(metres);
        }}
        onBlur={() => {
          if (typed !== null && readMetres(typed) === null) onUnreadable(typed);
          setTyped(null);
        }}
      />
    </label>
  );
}

export function PolygonEditor({ value, onChange, disabled = false }: PolygonEditorProps): ReactElement {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const editorRef = useRef<HTMLDivElement | null>(null);
  const helpId = useId();
  const [draggingIndex, setDraggingIndex] = useState<number | null>(null);
  const [dragViewport, setDragViewport] = useState<Viewport | null>(null);
  /** The corner in hand: lit on the drawing and in the list. */
  const [selected, setSelected] = useState<number | null>(null);
  const [note, setNote] = useState<string | null>(null);
  /** A press that took hold of a corner is not also a click on the drawing. */
  const tookCorner = useRef(false);
  /** Where the focus goes once the next render has it. */
  const focusNext = useRef<number | "add" | null>(null);

  // Freeze the viewport during drag so the mouse doesn't chase a moving target.
  const viewport = useMemo(
    () => dragViewport ?? computeViewport(value),
    [dragViewport, value],
  );

  const bbox = useMemo(
    () => (value.length >= MIN_POLYGON_POINTS ? polygonBoundingBox(value) : null),
    [value],
  );

  useEffect(() => {
    const next = focusNext.current;
    if (next === null) return;
    focusNext.current = null;
    editorRef.current?.querySelector<HTMLElement>(next === "add" ? "[data-add-corner]" : `[data-corner="${String(next)}"] input`)?.focus();
  });

  /** A point of the screen on the canvas's own 400 units, and how many
   *  pixels of the screen one unit is now. */
  const onCanvas = useCallback((clientX: number, clientY: number): { x: number; y: number; ratio: number } => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (rect === undefined) return { x: 0, y: 0, ratio: 1 };
    const ratio = rect.width > 0 ? rect.width / CANVAS_PX : 1;
    return { x: (clientX - rect.left) / ratio, y: (clientY - rect.top) / ratio, ratio };
  }, []);

  const cornerAt = useCallback((clientX: number, clientY: number, touch: boolean): number | null => {
    const { x, y, ratio } = onCanvas(clientX, clientY);
    return findNearestVertexIndex(x, y, value, viewport, touch ? TOUCH_HIT_RADIUS_PX / ratio : VERTEX_HIT_RADIUS_PX);
  }, [onCanvas, value, viewport]);

  // A finger on a corner moves the corner; anywhere else it scrolls the page.
  // Only a listener that is not passive may say so, and React's are.
  useEffect(() => {
    const svg = svgRef.current;
    if (svg === null || disabled) return;
    const hold = (event: TouchEvent): void => {
      const touch = event.touches.item(0);
      if (touch !== null && event.touches.length === 1 && cornerAt(touch.clientX, touch.clientY, true) !== null) event.preventDefault();
    };
    svg.addEventListener("touchstart", hold, { passive: false });
    return () => { svg.removeEventListener("touchstart", hold); };
  }, [cornerAt, disabled]);

  const handlePointerDown = useCallback((e: PointerEvent<SVGSVGElement>) => {
    tookCorner.current = false;
    // Right-click is handled by onContextMenu (remove).
    if (disabled || e.button !== 0) return;
    const hit = cornerAt(e.clientX, e.clientY, e.pointerType === "touch");
    if (hit === null) return;
    tookCorner.current = true;
    setSelected(hit);
    setDraggingIndex(hit);
    setDragViewport(viewport);
  }, [cornerAt, disabled, viewport]);

  const handlePointerMove = useCallback((e: PointerEvent<SVGSVGElement>) => {
    if (disabled || draggingIndex === null) return;
    const { x, y } = onCanvas(e.clientX, e.clientY);
    const world = canvasToWorld(x, y, viewport);
    onChange(value.map((p, i) => (i === draggingIndex ? world : p)));
  }, [disabled, draggingIndex, onCanvas, viewport, value, onChange]);

  const endDrag = useCallback(() => {
    if (draggingIndex === null) return;
    setDraggingIndex(null);
    setDragViewport(null);
  }, [draggingIndex]);

  // A click on the empty drawing puts a corner there, after the last one. A
  // click, not a press: a finger that scrolls past adds nothing.
  const handleClick = useCallback((e: MouseEvent<SVGSVGElement>) => {
    if (disabled || tookCorner.current) return;
    const { x, y } = onCanvas(e.clientX, e.clientY);
    setSelected(value.length);
    setNote(null);
    onChange([...value, canvasToWorld(x, y, viewport)]);
  }, [disabled, onCanvas, value, viewport, onChange]);

  const removeCorner = useCallback((index: number): void => {
    onChange(value.filter((_, i) => i !== index));
    setNote(null);
    setSelected(null);
  }, [onChange, value]);

  const handleContextMenu = useCallback((e: MouseEvent<SVGSVGElement>) => {
    e.preventDefault();
    if (disabled) return;
    // A finger held on a corner to drag it raises this too, and removes nothing.
    if ("pointerType" in e.nativeEvent && e.nativeEvent.pointerType === "touch") return;
    const hit = cornerAt(e.clientX, e.clientY, false);
    if (hit === null || value.length <= MIN_POLYGON_POINTS) return; // Guard: never drop below 3.
    removeCorner(hit);
  }, [cornerAt, disabled, removeCorner, value.length]);

  const handleKeyDown = useCallback((e: KeyboardEvent<SVGSVGElement>) => {
    if (disabled || (e.key !== "Delete" && e.key !== "Backspace")) return;
    if (selected === null || selected >= value.length || value.length <= MIN_POLYGON_POINTS) return;
    e.preventDefault();
    setDraggingIndex(null);
    setDragViewport(null);
    removeCorner(selected);
  }, [disabled, removeCorner, selected, value.length]);

  const handleReset = useCallback(() => {
    if (disabled) return;
    setSelected(null);
    setNote(null);
    onChange(defaultRectangle(DEFAULT_RECTANGLE_METRES));
  }, [disabled, onChange]);

  const handleClear = useCallback(() => {
    if (disabled) return;
    setSelected(null);
    setNote(null);
    onChange([]);
  }, [disabled, onChange]);

  const addCorner = (): void => {
    const after = selected !== null && selected < value.length ? selected : value.length - 1;
    const next = [...value];
    next.splice(after + 1, 0, newCornerAfter(value, after));
    setNote(null);
    setSelected(after + 1);
    focusNext.current = after + 1;
    onChange(next);
  };

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------

  const drawn = value.map((p) => worldToCanvas(p, viewport));
  const polylinePoints = drawn.map(({ cx, cy }) => `${cx.toString()},${cy.toString()}`).join(" ");
  const middle = {
    cx: drawn.reduce((sum, p) => sum + p.cx, 0) / Math.max(1, drawn.length),
    cy: drawn.reduce((sum, p) => sum + p.cy, 0) / Math.max(1, drawn.length),
  };

  return (
    <div ref={editorRef} data-testid="polygon-editor" className="polygon-editor">
      <svg
        ref={svgRef}
        className="polygon-editor__drawing"
        viewBox={`0 0 ${String(CANVAS_PX)} ${String(CANVAS_PX)}`}
        role="application"
        aria-label="Floor plan drawing"
        aria-describedby={helpId}
        tabIndex={0}
        data-state={disabled ? "held" : draggingIndex !== null ? "dragging" : "ready"}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onPointerLeave={endDrag}
        onClick={handleClick}
        onContextMenu={handleContextMenu}
        onKeyDown={handleKeyDown}
      >
        {/* Origin crosshair */}
        <line className="polygon-editor__axis" x1={CANVAS_PX / 2} y1={0} x2={CANVAS_PX / 2} y2={CANVAS_PX} />
        <line className="polygon-editor__axis" x1={0} y1={CANVAS_PX / 2} x2={CANVAS_PX} y2={CANVAS_PX / 2} />

        {/* Filled polygon (closed shape when ≥ 3 points) */}
        {value.length >= MIN_POLYGON_POINTS && (
          <polygon data-testid="polygon-shape" className="polygon-editor__shape" points={polylinePoints} />
        )}

        {/* Open polyline (when < 3 points so the user sees edges being built) */}
        {value.length > 0 && value.length < MIN_POLYGON_POINTS && (
          <polyline className="polygon-editor__edges" points={polylinePoints} />
        )}

        {/* Vertex handles.
            Why index-as-key: vertices have no stable identity in the data model
            (just {x, y} pairs). The previous key included canvas coords, which
            changed every mousemove during a drag — React was unmounting and
            remounting the circle on every tick. Index is the one stable
            identifier across drag, and a delete-and-re-add WANTS a remount,
            so this is the correct semantic. */}
        {drawn.map(({ cx, cy }, i) => (
          <circle
            key={i}
            data-testid={`polygon-vertex-${String(i)}`}
            className="polygon-editor__corner"
            data-lit={i === selected}
            cx={cx}
            cy={cy}
            r={i === selected ? VERTEX_DRAW_RADIUS_PX + 3 : VERTEX_DRAW_RADIUS_PX}
          />
        ))}
        {drawn.map(({ cx, cy }, i) => {
          const away = Math.hypot(cx - middle.cx, cy - middle.cy);
          const [dx, dy] = away === 0 ? [0, -1] : [(cx - middle.cx) / away, (cy - middle.cy) / away];
          return (
            <text key={i} className="polygon-editor__number" data-lit={i === selected} aria-hidden="true"
              x={Math.min(CANVAS_PX - 12, Math.max(12, cx + dx * NUMBER_OFFSET_PX))}
              y={Math.min(CANVAS_PX - 12, Math.max(12, cy + dy * NUMBER_OFFSET_PX))}>
              {String(i + 1)}
            </text>
          );
        })}
      </svg>

      <div className="polygon-editor__readout">
        <p data-testid="polygon-readout">
          {value.length < MIN_POLYGON_POINTS ? (
            <>Click or tap the drawing to add corners, or add them below. Need <strong>{String(MIN_POLYGON_POINTS - value.length)}</strong> more.</>
          ) : (
            <>
              <strong>{String(value.length)}</strong> corners, <strong>{bbox !== null ? bbox.widthM.toFixed(2) : "—"} m</strong> ×{" "}
              <strong>{bbox !== null ? bbox.lengthM.toFixed(2) : "—"} m</strong> overall.
            </>
          )}
        </p>
        <div className="polygon-editor__buttons">
          <button type="button" data-testid="polygon-reset-rectangle" onClick={handleReset} disabled={disabled}>
            Reset to rectangle
          </button>
          <button type="button" data-testid="polygon-clear" onClick={handleClear} disabled={disabled || value.length === 0}>
            Clear
          </button>
        </div>
      </div>

      <p id={helpId} className="polygon-editor__help">
        Drag a corner to move it, or type its distances in metres. Across and down are measured from the crossed lines.
      </p>

      {value.length > 0 && (
        <ol className="polygon-editor__corners" aria-label="Corners">
          {value.map((point, i) => {
            const next = value[(i + 1) % value.length];
            const wall = value.length > 1 && next !== undefined && !(value.length === 2 && i === 1)
              ? `${Math.hypot(next.x - point.x, next.y - point.y).toFixed(2)} m to corner ${String(((i + 1) % value.length) + 1)}` : "";
            const change = (moved: FloorPlanPoint): void => { setNote(null); onChange(value.map((p, index) => index === i ? moved : p)); };
            const unreadable = (typed: string): void => { setNote(`“${typed.trim()}” is not a distance in metres, so corner ${String(i + 1)} stays where it was.`); };
            return (
              <li key={i} data-corner={i} data-lit={i === selected} onFocus={() => { setSelected(i); }}>
                <span className="polygon-editor__badge" aria-hidden="true">{String(i + 1)}</span>
                <DistanceField label="across" corner={i + 1} value={point.x} disabled={disabled} onUnreadable={unreadable}
                  onChange={(x) => { change({ x, y: point.y }); }} />
                <DistanceField label="down" corner={i + 1} value={point.y} disabled={disabled} onUnreadable={unreadable}
                  onChange={(y) => { change({ x: point.x, y }); }} />
                <span className="polygon-editor__wall">{wall}</span>
                <button type="button" disabled={disabled} aria-label={`Remove corner ${String(i + 1)}`}
                  onClick={() => {
                    focusNext.current = value.length === 1 ? "add" : Math.min(i, value.length - 2);
                    removeCorner(i);
                  }}>
                  Remove
                </button>
              </li>
            );
          })}
        </ol>
      )}

      <div className="polygon-editor__buttons">
        <button type="button" data-add-corner disabled={disabled} onClick={addCorner}>Add a corner</button>
      </div>
      <p className="polygon-editor__note" role="status">{note}</p>
    </div>
  );
}
