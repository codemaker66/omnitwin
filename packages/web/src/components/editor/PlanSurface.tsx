import { lazy, Suspense, useEffect, useRef, useState, type ReactElement, type PointerEvent } from "react";
import type { EditorObject } from "../../stores/editor-store.js";
import { assetForObject, editorPositionToBlueprintPoint } from "../../lib/blueprint/adapt.js";
import type { BlueprintItem, BlueprintScene, Point } from "../../lib/blueprint/types.js";
import { normalizeFurnitureScale } from "../../lib/furniture-scale.js";
import { useEscapeLayer } from "../../lib/planner-keys.js";
import { markPrivateDocument } from "../../observability/private-document.js";
import { ActivityStatus } from "../shared/Activity.js";
import { PlanArchitecture } from "./PlanArchitecture.js";

const TableFocus = lazy(() => import("./TableFocus.js"));

export interface PieceLabels {
  rectLabel: (item: BlueprintItem, catalogue: boolean) => string;
  bodyLabel: (item: BlueprintItem) => string;
}

interface Props extends PieceLabels {
  scene: BlueprintScene;
  objects: readonly EditorObject[];
  tableNumbers: ReadonlyMap<string, number>;
  selection: ReadonlySet<string>;
  zoom: number;
  setZoom: (zoom: number) => void;
  select: (id: string | null) => void;
  move: (id: string, delta: Point, source: readonly EditorObject[]) => void;
  place: ((point: Point) => void) | null;
  gap: { right: number; to: Point; from: Point } | null;
  nudge: (delta: Point) => void;
}
interface Gesture {
  start: Point;
  origin: Point;
  id: string | null;
  pointer: number;
  travelled: boolean;
  source: readonly EditorObject[];
  pan: Point;
}

const zero = { x: 0, y: 0 };
const pad = 1.48;
const steps: Readonly<Record<string, Point>> = {
  ArrowLeft: { x: -1, y: 0 }, ArrowUp: { x: 0, y: -1 },
  ArrowRight: { x: 1, y: 0 }, ArrowDown: { x: 0, y: 1 },
};

export function PlanSurface({ scene, objects, tableNumbers, selection, zoom, setZoom, select,
  move, place, gap, nudge, bodyLabel, rectLabel }: Props): ReactElement {
  const svg = useRef<SVGSVGElement>(null);
  const [opened, setOpened] = useState<{ number: number; source: readonly EditorObject[] } | null>(null);
  function openTable(id: string): void {
    const number = tableNumbers.get(id);
    if (number === undefined || place !== null) return;
    markPrivateDocument();
    setOpened({ number, source: objects });
  }
  const drag = useRef<Gesture | null>(null);
  const fingers = useRef(new Map<number, Point>());
  const pinch = useRef<{ distance: number; zoom: number } | null>(null);
  const [delta, setDelta] = useState(zero);
  const [pan, setPan] = useState(zero);
  const [drawingScale, setDrawingScale] = useState(0);
  const { widthM: width, lengthM: height } = scene.room;
  const vbW = width + 2 * pad, vbH = height + 2 * pad;
  const panX = Math.sign(pan.x) * Math.min(Math.abs(pan.x), Math.max(0, (zoom - 1) * vbW / 2));
  const panY = Math.sign(pan.y) * Math.min(Math.abs(pan.y), Math.max(0, (zoom - 1) * vbH / 2));
  // Distances are drawn in metres. Keep the annotation at the same readable
  // screen size through zoom and resize, including on a narrow phone.
  useEffect(() => {
    const el = svg.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      setDrawingScale(Math.min(entry.contentRect.width / vbW, entry.contentRect.height / vbH));
    });
    observer.observe(el);
    return () => { observer.disconnect(); };
  }, [vbW, vbH]);
  const pixelsPerMetre = drawingScale * zoom;
  const live = delta !== zero && drag.current?.source === objects;
  function cancel(): void {
    drag.current = null;
    fingers.current.clear();
    pinch.current = null;
    setDelta(zero);
  }
  useEscapeLayer("operation", {
    open: () => drag.current !== null || pinch.current !== null,
    onEscape: cancel,
  });
  useEffect(() => {
    window.addEventListener("blur", cancel);
    return () => { window.removeEventListener("blur", cancel); };
  }, []);
  useEffect(() => { if (zoom <= 1) setPan(zero); }, [zoom]);

  function local(e: PointerEvent<SVGSVGElement>): Point | null {
    const matrix = e.currentTarget.getScreenCTM();
    if (!matrix) return null;
    const xy = new DOMPoint(e.clientX, e.clientY).matrixTransform(matrix.inverse());
    return { x: (xy.x - panX - width / 2) / zoom + width / 2, y: (xy.y - panY - height / 2) / zoom + height / 2 };
  }
  function separation(): number {
    const [a, b] = Array.from(fingers.current.values());
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  }
  function down(e: PointerEvent<SVGSVGElement>): void {
    const origin = local(e);
    if (e.button !== 0 || origin === null) return;
    const start = { x: e.clientX, y: e.clientY };
    fingers.current.set(e.pointerId, start);
    e.currentTarget.setPointerCapture(e.pointerId);
    if (fingers.current.size > 1) {
      pinch.current = { distance: Math.max(1, separation()), zoom };
      drag.current = null;
      setDelta(zero);
      return;
    }
    const target = e.target instanceof Element ? e.target.closest("[data-piece]") : null;
    const id = place === null ? target?.getAttribute("data-piece") ?? null : null;
    if (id !== null) select(id);
    drag.current = { start, origin, id, travelled: false, pointer: e.pointerId, source: objects, pan: { x: panX, y: panY } };
    svg.current?.focus({ preventScroll: true });
  }
  function dragDelta(e: PointerEvent<SVGSVGElement>, gesture: Gesture): Point | null {
    const p = local(e);
    if (!p || Math.hypot(e.clientX - gesture.start.x, e.clientY - gesture.start.y) < 3) return null;
    return { x: p.x - gesture.origin.x, y: p.y - gesture.origin.y };
  }
  function travel(e: PointerEvent<SVGSVGElement>): void {
    if (!fingers.current.has(e.pointerId)) return;
    fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch.current && fingers.current.size === 2) {
      setZoom(Math.max(.5, Math.min(4, pinch.current.zoom * separation() / pinch.current.distance)));
      return;
    }
    const gesture = drag.current;
    if (!gesture || gesture.pointer !== e.pointerId || gesture.source !== objects) return;
    const offset = dragDelta(e, gesture);
    if (offset) gesture.travelled = true;
    if (gesture.id !== null) setDelta(offset ?? zero);
    else if (zoom > 1 && offset) {
      const scale = e.currentTarget.getScreenCTM()?.a;
      if (scale !== undefined && scale > 0) setPan({
        x: gesture.pan.x + (e.clientX - gesture.start.x) / scale,
        y: gesture.pan.y + (e.clientY - gesture.start.y) / scale,
      });
    }
  }
  function up(e: PointerEvent<SVGSVGElement>): void {
    fingers.current.delete(e.pointerId);
    if (fingers.current.size < 2) pinch.current = null;
    const gesture = drag.current;
    if (!gesture || gesture.pointer !== e.pointerId) return;
    drag.current = null;
    setDelta(zero);
    if (gesture.source !== objects) return;
    const offset = dragDelta(e, gesture);
    if (offset && gesture.id !== null) move(gesture.id, offset, gesture.source);
    if (offset || gesture.travelled || Math.hypot(e.clientX - gesture.start.x, e.clientY - gesture.start.y) >= 3) return;
    if (gesture.id !== null) openTable(gesture.id);
    else {
      if (place) place(gesture.origin);
      else select(null);
    }
  }
  const part = (id: string): string => live && selection.has(id) ? `translate(${String(delta.x)} ${String(delta.y)})` : "";
  const chairs = objects.map(o => {
    const asset = assetForObject(o);
    if (asset?.category !== "chair") return null;
    const { x, y } = editorPositionToBlueprintPoint(o.positionX, o.positionZ, scene.room);
    const scale = normalizeFurnitureScale(o.scale);
    const w = asset.widthM * scale, h = asset.depthM * scale;
    return <g key={o.id} data-piece={o.id} transform={`${part(o.id)} translate(${String(x)} ${String(y)}) rotate(${String(-o.rotationY * 180 / Math.PI)})`}
      className={selection.has(o.id) ? "pd-seat pd-selected" : "pd-seat"}>
      <title>{asset.name}</title>
      <circle r={Math.min(w,h) * .47} cy=".042" fill="#67492c38" opacity={.9}/>
      <rect width={w} height={h} x={-w / 2} y={-h / 2} rx={w * .17} />
      <path d={`M${String(-w*.46)} ${String(-h*.27)} Q0 ${String(-h*.42)} ${String(w*.46)} ${String(-h*.27)}`} />
    </g>;
  });
  const tables = scene.items.map(item => {
    const picked = selection.has(item.id), number = tableNumbers.get(item.id);
    const code = number === undefined ? "" : String(number).padStart(2, "0");
    const common = {
      "data-piece": item.id, className: picked ? "pd-piece pd-selected" : "pd-piece",
      "aria-haspopup": number === undefined ? undefined : "dialog" as const,
      role: "button", tabIndex: 0, "aria-pressed": picked,
      "aria-label": number !== undefined ? "Table " + code : item.shape !== "round" ? bodyLabel(item) : "Poseur table",
    };
    if (item.shape === "round") {
      const r = item.diameterM / 2;
      // Reduced-motion resets transforms on buttons. Keep the coordinate
      // system on a separate group from the interactive surface.
      return <g key={item.id} transform={`${part(item.id)} translate(${String(item.center.x)} ${String(item.center.y)})`}><g {...common}>
        <title>{item.kind === "poseur-table" ? "Poseur" : item.seats === undefined ? "Round" : String(item.seats) + " cap."}</title>
        <circle className="pd-shadow" cy=".052" r={r+.018} />
        <circle r={r}/>
        <circle className="pd-edge" r={r*.91} />
        {picked && <circle className="pd-halo" r={r+.1}/>}
        <text y={r*.285} fontSize={r * (code.length > 2 ? .65 : .86)}>{code || "P"}</text>
      </g></g>;
    }
    const w = item.widthM, h = item.lengthM;
    return <g key={item.id}
      transform={`${part(item.id)} translate(${String(item.topLeft.x+w/2)} ${String(item.topLeft.y+h/2)}) rotate(${String(-(item.rotationDeg ?? 0))})`}><g {...common}>
      <title>{rectLabel(item, true).toUpperCase()}</title>
      <rect width={w} height={h} x={-w/2} y={-h/2} rx={Math.min(w,h)*.055}/>
      <text y={Math.min(h*.1,.1)} fontSize={Math.min(h*.47, w/(code ? 2.3 : bodyLabel(item).length*.6),.43)}>{code || bodyLabel(item)}</text>
    </g></g>;
  });
  return <><svg ref={svg} className="pd-drawing" data-placing={place !== null} data-moving={live}
    viewBox={`${String(-pad)} ${String(-pad)} ${String(vbW)} ${String(vbH)}`} role="group" aria-label="Room plan" tabIndex={0}
    onPointerDown={down} onPointerUp={up} onPointerMove={travel} onPointerCancel={cancel}
    onLostPointerCapture={e => { if (drag.current?.pointer === e.pointerId) cancel(); }}
    onClick={e => {
      // Pointer activation is handled on release after checking for drags.
      if (e.detail !== 0 || place || !(e.target instanceof Element)) return;
      const key = e.target.closest("[data-piece]")?.getAttribute("data-piece");
      if (key !== undefined && key !== null) { select(key); openTable(key); }
    }}
    onKeyDown={e => {
      if (e.key === " " || e.key === "Enter") {
        const id = e.target instanceof Element ? e.target.closest("[data-piece]")?.getAttribute("data-piece") ?? null : null;
        if (id !== null && !place) { e.preventDefault(); select(id); if (e.key === "Enter") openTable(id); }
        return;
      }
      const direction = steps[e.key];
      if (direction && !e.ctrlKey && !e.altKey && !e.metaKey && drag.current === null) {
        e.preventDefault();
        const step = e.shiftKey ? .1 : .01;
        nudge({ x: step * direction.x, y: step * direction.y });
      }
    }}>
    <g transform={`translate(${String(panX+width/2)} ${String(panY+height/2)}) scale(${String(zoom)}) translate(${String(-width/2)} ${String(-height/2)})`}>
      <PlanArchitecture scene={scene} pxPerM={1} />
      {tables.filter((_, i) => scene.items[i]?.kind === "dancefloor" || scene.items[i]?.kind === "stage")}
      {chairs}
      {tables.filter((_, i) => scene.items[i]?.kind !== "dancefloor" && scene.items[i]?.kind !== "stage")}
      {gap && !live && gap.right >= 0 && <g className="pd-gap" pointerEvents="none">
        <path d={`M${String(gap.to.x)} ${String(gap.from.y)}V-1.06H${String(width)}V-.15`} />
        <path d={`M${String(gap.to.x)} -1.17v.22M${String(width)} -1.17v.22`} />
        {pixelsPerMetre >= 12 && width * pixelsPerMetre >= 80 && (
          <text transform={`translate(${String(Math.min(width - 31 / pixelsPerMetre, (gap.to.x + width) / 2))} ${String(Math.max(-1.2, -pad + 13 / pixelsPerMetre))}) scale(${String(1 / pixelsPerMetre)})`}>
            {gap.right.toFixed(3)} m
          </text>
        )}
      </g>}
    </g>
  </svg>
    {opened && <Suspense fallback={<ActivityStatus>Opening table…</ActivityStatus>}>
      <TableFocus scene={scene} objects={opened.source} tableNumbers={tableNumbers} number={opened.number}
        onClose={() => { setOpened(null); svg.current?.focus({ preventScroll: true }); }} />
    </Suspense>}
  </>;
}
