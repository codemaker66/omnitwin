import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactElement } from "react";
import { floorPlanOutlineFault, floorPlanOutlineFaultWords, polygonBoundingBox, type FloorPlanPoint } from "@omnitwin/types";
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
/** How far a press goes before it moves the corner, in pixels of the screen: a
 *  hand, and a fingertip most of all, never rests quite still. */
const DRAG_START_PX = 3;
const TOUCH_DRAG_START_PX = 8;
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
  /** Whether a distance's box stands empty, or with something in it that is no
   *  distance: `value` does not say so, and a save has to wait for it. Told
   *  at the start and whenever it changes. */
  readonly onPartial?: (partial: boolean) => void;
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

/** A distance as it was typed, with a point or a comma, with or without its
 *  "m"; null while it is not a number. */
function readMetres(text: string): number | null {
  const read = /^([-\u2212]?)(\d+(?:[.,]\d*)?|[.,]\d+)\s*m?$/iu.exec(text.trim());
  if (read === null) return null;
  return Number(`${read[1] === "" ? "" : "-"}${(read[2] ?? "").replace(",", ".")}`) + 0;
}

/** Where a corner is while what was typed for it cannot be read. */
function staysAt({ corner, axis, kept }: TypedDistance): string {
  return `corner ${String(corner + 1)} stays at ${shownMetres(kept)} m ${AXIS_WORDS[axis]}`;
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

type Axis = "x" | "y";
const AXIS_WORDS: Readonly<Record<Axis, string>> = { x: "across", y: "down" };

/** What was typed into a distance's box. It stands there as typed while the
 *  box is in use ("12." on the way to 12.5), and after that for as long as it
 *  is no distance. */
interface TypedDistance {
  readonly corner: number;
  readonly axis: Axis;
  readonly text: string;
  /** The distance before the typing began. */
  readonly before: number;
  /** The distance the typing left. A corner that stands elsewhere has been
   *  moved since by other means, and what was typed is past. */
  readonly kept: number;
  /** The box has been left: only then is it said that it cannot be read. */
  readonly left: boolean;
}

interface DistanceFieldProps {
  readonly axis: Axis;
  readonly corner: number;
  readonly text: string;
  readonly unreadable: boolean;
  /** Where it is said what is wrong with it. */
  readonly noteId: string;
  readonly disabled: boolean;
  readonly onType: (text: string) => void;
  readonly onLeave: () => void;
}

/** One distance of one corner. */
function DistanceField({ axis, corner, text, unreadable, noteId, disabled, onType, onLeave }: DistanceFieldProps): ReactElement {
  const label = AXIS_WORDS[axis];
  return (
    <label className="polygon-editor__distance">
      <span>{label}</span>
      <input
        // No keypad of digits is asked for: an iPhone's has no minus, and about
        // half of a room's corners lie before its zero.
        type="text"
        autoComplete="off"
        value={text}
        disabled={disabled}
        aria-label={`Corner ${String(corner)}, ${label}`}
        aria-invalid={unreadable ? true : undefined}
        aria-describedby={unreadable ? noteId : undefined}
        onChange={(event) => { onType(event.target.value); }}
        onBlur={onLeave}
      />
    </label>
  );
}

export function PolygonEditor({ value, onChange, onPartial, disabled = false }: PolygonEditorProps): ReactElement {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const editorRef = useRef<HTMLDivElement | null>(null);
  const helpId = useId();
  const noteId = useId();
  const [draggingIndex, setDraggingIndex] = useState<number | null>(null);
  const [dragViewport, setDragViewport] = useState<Viewport | null>(null);
  /** The corner in hand: lit on the drawing and in the list. */
  const [selected, setSelected] = useState<number | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [typed, setTyped] = useState<readonly TypedDistance[]>([]);
  /** What was typed and still speaks for its corner. The rest is past, and does
   *  not come back if the corner later stands where it stood then. */
  const standing = useMemo(() => typed.filter((one) => value[one.corner]?.[one.axis] === one.kept), [typed, value]);
  if (standing.length < typed.length) setTyped(standing);
  const unreadable = standing.filter((one) => readMetres(one.text) === null);
  const partial = unreadable.length > 0;
  // With the render, not after it: a press on Save may come in between.
  useLayoutEffect(() => { onPartial?.(partial); }, [onPartial, partial]);
  /** A press that took hold of a corner is not also a click on the drawing. */
  const tookCorner = useRef(false);
  /** The press that holds the corner: whose it is, where it began, how far from
   *  the corner it took hold, and whether it has begun to move it. */
  const grip = useRef({ pointerId: 0, clientX: 0, clientY: 0, start: 0, dx: 0, dy: 0, moving: false });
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

  // With the render, not after it: a press that came in between would look for
  // a corner that is not there yet, and the focus would go nowhere.
  useLayoutEffect(() => {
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
    const corner = hit === null ? undefined : value[hit];
    if (hit === null || corner === undefined) return;
    const { x, y } = onCanvas(e.clientX, e.clientY);
    const { cx, cy } = worldToCanvas(corner, viewport);
    grip.current = {
      pointerId: e.pointerId, clientX: e.clientX, clientY: e.clientY,
      start: e.pointerType === "touch" ? TOUCH_DRAG_START_PX : DRAG_START_PX, dx: cx - x, dy: cy - y, moving: false,
    };
    tookCorner.current = true;
    setSelected(hit);
    setDraggingIndex(hit);
    setDragViewport(viewport);
  }, [cornerAt, disabled, onCanvas, value, viewport]);

  const handlePointerMove = useCallback((e: PointerEvent<SVGSVGElement>) => {
    const held = grip.current;
    if (disabled || draggingIndex === null || e.pointerId !== held.pointerId) return;
    if (!held.moving) {
      if (Math.hypot(e.clientX - held.clientX, e.clientY - held.clientY) < held.start) return;
      held.moving = true;
      // Placed by hand from here on: what was typed for this corner is past.
      setTyped(standing.filter((one) => one.corner !== draggingIndex));
    }
    const { x, y } = onCanvas(e.clientX, e.clientY);
    // The corner keeps its distance from the finger that took it: it never jumps under it.
    const world = canvasToWorld(x + held.dx, y + held.dy, viewport);
    onChange(value.map((p, i) => (i === draggingIndex ? world : p)));
  }, [disabled, draggingIndex, onCanvas, standing, viewport, value, onChange]);

  const endDrag = useCallback((e: PointerEvent<SVGSVGElement>) => {
    if (draggingIndex === null || e.pointerId !== grip.current.pointerId) return;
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
    // What was typed for it goes with it; a later corner's moves up with that corner.
    setTyped(standing.filter((one) => one.corner !== index).map((one) => one.corner > index ? { ...one, corner: one.corner - 1 } : one));
    setNote(null);
    setSelected(null);
  }, [onChange, standing, value]);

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
    setTyped([]);
    onChange(defaultRectangle(DEFAULT_RECTANGLE_METRES));
  }, [disabled, onChange]);

  const handleClear = useCallback(() => {
    if (disabled) return;
    setSelected(null);
    setNote(null);
    setTyped([]);
    onChange([]);
  }, [disabled, onChange]);

  const addCorner = (): void => {
    const after = selected !== null && selected < value.length ? selected : value.length - 1;
    const next = [...value];
    next.splice(after + 1, 0, newCornerAfter(value, after));
    setTyped(standing.map((one) => one.corner > after ? { ...one, corner: one.corner + 1 } : one));
    setNote(null);
    setSelected(after + 1);
    focusNext.current = after + 1;
    onChange(next);
  };

  /** The drawing follows every number as it is typed, and goes back to where
   *  the corner stood before the typing began as soon as what is typed is no
   *  number: half of "3'6" is not a distance anyone meant. */
  const typeDistance = (corner: number, axis: Axis, text: string): void => {
    const point = value[corner];
    if (point === undefined) return;
    const over = standing.find((one) => one.corner === corner && one.axis === axis);
    const before = over?.before ?? point[axis];
    const kept = readMetres(text) ?? before;
    setNote(null);
    setTyped([...standing.filter((one) => one !== over), { corner, axis, text, before, kept, left: false }]);
    onChange(value.map((p, i) => (i === corner ? { ...p, [axis]: kept } : p)));
  };

  /** Left with a distance in it, or with nothing, a box shows the distance
   *  kept. What cannot be read stays in it, to be put right. */
  const leaveDistance = (corner: number, axis: Axis): void => {
    const over = standing.find((one) => one.corner === corner && one.axis === axis);
    if (over === undefined) return;
    const empty = over.text.trim() === "";
    if (empty) setNote(`Nothing was typed, so ${staysAt(over)}.`);
    setTyped([...standing.filter((one) => one !== over), ...(empty || readMetres(over.text) !== null ? [] : [{ ...over, left: true }])]);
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
  const zero = worldToCanvas({ x: 0, y: 0 }, viewport);
  const zeroDrawn = zero.cx >= 0 && zero.cx <= CANVAS_PX && zero.cy >= 0 && zero.cy <= CANVAS_PX;
  // Said once a corner is let go, or its box is left: on its way to its place
  // it may cross a wall.
  const onItsWay = draggingIndex !== null || standing.some((one) => !one.left);
  const fault = value.length < MIN_POLYGON_POINTS || onItsWay ? null : floorPlanOutlineFault(value);
  const said = [
    ...unreadable.filter((one) => one.left).map((one) =>
      `“${one.text.trim()}” is not a distance in metres, so ${staysAt(one)}. Type it in metres, or empty the box, and then save.`),
    ...(note === null ? [] : [note]),
    ...(fault === null ? [] : [floorPlanOutlineFaultWords(fault)]),
  ].join(" ");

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
        {/* The room's own zero, where the typed distances are measured from. */}
        <line className="polygon-editor__axis" x1={zero.cx} y1={0} x2={zero.cx} y2={CANVAS_PX} />
        <line className="polygon-editor__axis" x1={0} y1={zero.cy} x2={CANVAS_PX} y2={zero.cy} />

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
        Drag a corner to move it, or type its distances in metres. Across and down are measured from {zeroDrawn
          ? "the crossed lines."
          : "the room's zero point, which lies outside this drawing."}
      </p>

      {value.length > 0 && (
        <ol className="polygon-editor__corners" aria-label="Corners">
          {value.map((point, i) => {
            const next = value[(i + 1) % value.length];
            const wall = value.length > 1 && next !== undefined && !(value.length === 2 && i === 1)
              ? `${Math.hypot(next.x - point.x, next.y - point.y).toFixed(2)} m to corner ${String(((i + 1) % value.length) + 1)}` : "";
            const box = (axis: Axis): ReactElement => {
              const over = standing.find((one) => one.corner === i && one.axis === axis);
              return (
                <DistanceField axis={axis} corner={i + 1} text={over?.text ?? shownMetres(point[axis])}
                  unreadable={over !== undefined && readMetres(over.text) === null} noteId={noteId} disabled={disabled}
                  onType={(text) => { typeDistance(i, axis, text); }} onLeave={() => { leaveDistance(i, axis); }} />
              );
            };
            return (
              <li key={i} data-corner={i} data-lit={i === selected} onFocus={() => { setSelected(i); }}>
                <span className="polygon-editor__badge" aria-hidden="true">{String(i + 1)}</span>
                {box("x")}
                {box("y")}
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
      <p id={noteId} className="polygon-editor__note" role="status">{said}</p>
    </div>
  );
}
