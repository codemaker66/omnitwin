import { useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { flushSync } from "react-dom";
import { planNoteSays, type GangwayReviewItem, type Phase, type PlateBox, type ChairNote } from "@omnitwin/types";
const GOLD = "#986246";
import { GangwayMarksOnPlan } from "../shared/PlanThumbnail.js";
import { NOTE_DIGITS_PX, ON_PAPER, chairNoteMarks, namesOnTheirChairs } from "../../lib/chair-note-marks.js";
import { gangwayMarks } from "../../lib/gangway-marks.js";
import type { PlanPoint, ProjectedFrozenPlan } from "../../lib/hallkeeper-frozen-plan.js";
import { collectFloorPlanMarkers, markerColourFor } from "../../lib/hallkeeper-geometry.js";

const pointsAttribute = (points: readonly PlanPoint[]): string => points.map((point) => `${String(point.x)},${String(point.y)}`).join(" ");

/** The outline of the chair that somebody looks for. */
const DEEP_GOLD = "#4f2f1c";
const IVORY = "#fffdf7";

const WIDTH = 1000;
const HEIGHT = 648;
/** How many pixels a unit of the plan is wide on a screen until the plan is first drawn there: a phone's, which shows the checklist first. */
const UNMEASURED = 0.35;

/** How many pixels a unit of the plan is wide where it stands. */
function useDrawnScale(onPaper: boolean): readonly [RefObject<SVGSVGElement>, number] {
  const drawing = useRef<SVGSVGElement>(null);
  const [scale, setScale] = useState(onPaper ? ON_PAPER : UNMEASURED);
  useLayoutEffect(() => {
    const svg = drawing.current;
    if (onPaper || svg === null) return;
    const measure = (): void => {
      const { width, height } = svg.getBoundingClientRect();
      const drawn = Math.round(Math.min(width / WIDTH, height / HEIGHT) * 1000) / 1000;
      // While the plan is put away it has no size, and keeps the last one.
      if (drawn > 0) setScale(drawn);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    // At once, before the plan is painted at its new size: no number is seen to jump.
    const watch = new ResizeObserver(() => { flushSync(measure); });
    watch.observe(svg);
    return () => { watch.disconnect(); };
  }, [onPaper]);
  return [drawing, scale];
}

/** The ground of the picture that a piece takes up. */
const boxAround = (corners: readonly PlanPoint[]): PlateBox => ({
  left: Math.min(...corners.map(({ x }) => x)), top: Math.min(...corners.map(({ y }) => y)),
  right: Math.max(...corners.map(({ x }) => x)), bottom: Math.max(...corners.map(({ y }) => y)),
});

const NO_NOTES: readonly ChairNote[] = [];
/** On the paper a table's own number stands on the table, and a hallkeeper knows it from there. */
const numbersAre = (notes: readonly ChairNote[], drawn: number, onPaper: boolean): string => {
  const names = notes.filter(({ name }) => name === true).length;
  if (namesOnTheirChairs(notes)) {
    const leftOut = drawn < notes.reduce((sum, { chairs }) => sum + chairs.length, 0);
    return `${names === notes.length ? "The numbers are names on chairs" : "Numbers in a filled circle are notes on chairs, and the others names on chairs"}, not table numbers.${
      leftOut ? ` Where a name's number has no room, ${onPaper ? "its place is said beside the name" : "the pin beside the name shows its chair"}.` : ""}`;
  }
  return `Numbers in circles are ${names === 0 ? "notes" : names === notes.length ? "names" : "notes and names"} on chairs, not table numbers.`;
};

export function SavedFloorPlan({ plan, gangways, phases, highlightedRowKey, onMarkerClick, chairNotes = NO_NOTES, shownNote = null, onNoteClick }: {
  readonly plan: ProjectedFrozenPlan;
  readonly gangways: readonly GangwayReviewItem[];
  readonly phases: readonly Phase[];
  readonly highlightedRowKey: string | null;
  readonly onMarkerClick: (rowKey: string) => void;
  /** The words on single chairs, each drawn as its number beside each of its chairs: a note's filled, a name's only outlined. */
  readonly chairNotes?: readonly ChairNote[];
  /** The one of them that somebody looks for. */
  readonly shownNote?: string | null;
  /** Left out where nobody can press: on paper. */
  readonly onNoteClick?: (note: string) => void;
}): React.ReactElement {
  const links = useMemo(() => {
    // Only IDs explicitly present in manifest positions establish a row link.
    // An unlinked chair remains visible; proximity does not prove bundle membership.
    const byId = new Map<string, { key: string; name: string }[]>();
    for (const marker of collectFloorPlanMarkers(phases, { widthM: 1, lengthM: 1 })) {
      const rows = byId.get(marker.objectId) ?? [];
      if (!rows.some((row) => row.key === marker.rowKey)) rows.push({ key: marker.rowKey, name: marker.rowName });
      byId.set(marker.objectId, rows);
    }
    return byId;
  }, [phases]);
  const [drawing, scale] = useDrawnScale(onNoteClick === undefined);
  // Where they stand does not depend on the note that is looked for: a press moves none of them.
  const marks = useMemo(() => chairNoteMarks(chairNotes, plan, scale), [chairNotes, plan, scale]);
  // Only where the names stand on their chairs has the one that is looked for a place of its own, beside its chair.
  const soughtAmongMany = namesOnTheirChairs(chairNotes) && chairNotes.some(({ note, name }) => name === true && note === shownNote) ? shownNote : null;
  const noteMarks = useMemo(() => (soughtAmongMany === null ? marks : chairNoteMarks(chairNotes, plan, scale, soughtAmongMany)), [chairNotes, marks, plan, scale, soughtAmongMany]);
  const soughtChairs = new Set(chairNotes.find(({ note }) => note === shownNote)?.chairs);
  const looksForNote = soughtChairs.size > 0;
  const names = new Set(chairNotes.filter(({ name }) => name === true).map(({ note }) => note));
  /** A note's words as they hold now. */
  const says = new Map(chairNotes.map(({ note, since }) => [note, planNoteSays(note, since)] as const));
  /** What lies on top where a full plan has no ground free: the one that is looked for, over the notes, over the names. */
  const onTop = (note: string): number => (looksForNote && note === shownNote ? 2 : names.has(note) ? 0 : 1);
  const inOrder = [0, 1, 2].flatMap((level) => noteMarks.filter(({ note }) => onTop(note) === level));
  // The plates of the tight places give way to them, and to the chairs that they lead to: each of those is looked for.
  const gangwayPlates = useMemo(() => gangwayMarks(gangways, plan, marks.flatMap(({ plate, chair, onChair }) => (onChair ? [plate] : [plate, boxAround(chair.corners)]))), [gangways, plan, marks]);
  // Choose a labelled scale length that fits even a very small saved room.
  const scaleMetres = Math.min(1, 10 ** Math.floor(Math.log10(200 / plan.pointsPerMetre)));
  // On paper it goes to the next page whole, and not its frame alone on the first.
  return <div style={{ background: "#f8f5ee", border: "1px solid #e4dcd0", borderRadius: 10, overflow: "hidden", breakInside: "avoid" }}>
    <p style={{ margin: "16px 20px 0", color: "#686e5f", fontSize: 13 }}>
      Saved layout · {plan.objects.length} footprints
      {marks.length > 0 && <span style={{ display: "block" }}>{numbersAre(chairNotes, marks.length, onNoteClick === undefined)}</span>}
    </p>
    <svg ref={drawing} viewBox={`0 0 ${String(WIDTH)} ${String(HEIGHT)}`} preserveAspectRatio="xMidYMid meet" role="group" aria-label="Interactive saved floor plan"
      style={{ display: "block", width: "100%", height: "auto" }}>
      <polygon data-room-outline points={pointsAttribute(plan.outline)} fill="#fffdf7" stroke="#8a8d7c" strokeWidth={2} vectorEffect="non-scaling-stroke" />
      {plan.objects.map(({ object, center, corners, width, depth }) => {
        const rows = links.get(object.objectId) ?? [];
        const current = rows.find((row) => row.key === highlightedRowKey);
        const row = current ?? rows[0];
        const sought = soughtChairs.has(object.objectId);
        const highlighted = current !== undefined || sought;
        const dimmed = (highlightedRowKey !== null || looksForNote) && !highlighted;
        const colour = highlighted ? GOLD : markerColourFor(object.category);
        const shape = { "data-footprint-shape": true, fill: colour, fillOpacity: sought ? 1 : highlighted ? 0.4 : 0.16,
          stroke: sought ? DEEP_GOLD : colour, strokeWidth: highlighted ? 2 : 1, vectorEffect: "non-scaling-stroke" } as const;
        return <g key={object.objectId} data-footprint-id={object.objectId} data-highlighted={highlighted}
          opacity={dimmed ? 0.35 : 1} role={row === undefined ? undefined : "button"} tabIndex={row === undefined ? undefined : 0}
          aria-label={row === undefined ? undefined : `Find ${row.name} in the manifest`}
          aria-pressed={row === undefined ? undefined : highlighted}
          style={{ cursor: row === undefined ? "default" : "pointer" }}
          onClick={row === undefined ? undefined : (event) => { event.stopPropagation(); onMarkerClick(row.key); }}
          onKeyDown={row === undefined ? undefined : (event) => {
            if (event.key === "Enter" || event.key === " ") { event.preventDefault(); event.stopPropagation(); onMarkerClick(row.key); }
          }}>
          <title>{object.name}{row === undefined ? " · saved footprint" : ` · ${row.name}`}</title>
          {object.collisionType === "cylinder"
            ? <ellipse {...shape} cx={center.x} cy={center.y} rx={width / 2} ry={depth / 2}
              transform={`rotate(${String(-object.rotationY * 180 / Math.PI)} ${String(center.x)} ${String(center.y)})`} />
            : <polygon {...shape} points={pointsAttribute(corners)} />}
        </g>;
      })}
      {/* The sheet's list says what each of them is; the pieces under them stay the buttons. */}
      <g aria-hidden="true"><GangwayMarksOnPlan marks={gangwayPlates} square /></g>
      {/* The numbers, each with a line to its chair: all the lines first, so that none runs through a number. */}
      <g aria-hidden="true" pointerEvents="none">{inOrder.filter(({ onChair }) => !onChair).map(({ note, chair, line }) => <line key={chair.object.objectId} data-line-to={chair.object.objectId}
        x1={line.from.x} y1={line.from.y} x2={line.to.x} y2={line.to.y} stroke={GOLD} strokeWidth={onTop(note) === 2 ? 2 : 1} vectorEffect="non-scaling-stroke" />)}</g>
      <g aria-hidden="true" pointerEvents="none">{inOrder.map(({ number, note, chair, plate, line, onChair }) => {
        const quiet = onTop(note) < (looksForNote ? 2 : 1), height = plate.bottom - plate.top;
        return <g key={chair.object.objectId} data-note-number={number} data-leads-to={chair.object.objectId}>
          {!onChair && <rect x={plate.left} y={plate.top} width={plate.right - plate.left} height={height} rx={height / 2} fill={quiet ? IVORY : GOLD} stroke={quiet ? GOLD : IVORY} strokeWidth={1} vectorEffect="non-scaling-stroke" />}
          <text x={line.from.x} y={line.from.y} dy="0.36em" textAnchor="middle" fill={quiet ? GOLD : IVORY} {...(onChair ? { stroke: IVORY, strokeWidth: 3 / scale, strokeLinejoin: "round", paintOrder: "stroke" } : {})} fontSize={NOTE_DIGITS_PX / scale} fontWeight={600} style={{ fontVariantNumeric: "lining-nums tabular-nums" }}>{number}</text>
        </g>;
      })}</g>
      {/* What is pressed, and what the keyboard goes through: always in the order of the numbers. */}
      {onNoteClick !== undefined && noteMarks.map(({ number, note, chair, press }) => <rect key={chair.object.objectId} data-chair-note={number} data-leads-to={chair.object.objectId}
        x={press.left} y={press.top} width={press.right - press.left} height={press.bottom - press.top} rx={(press.bottom - press.top) / 2} fill="transparent"
        role="button" tabIndex={0} aria-label={`${names.has(note) ? "Name" : "Note"} ${String(number)}: ${says.get(note) ?? note}`} aria-pressed={note === shownNote} style={{ cursor: "pointer" }}
        onClick={(event) => { event.stopPropagation(); onNoteClick(note); }}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") { event.preventDefault(); event.stopPropagation(); onNoteClick(note); }
        }}><title>{says.get(note) ?? note}</title></rect>)}
      {plan.objects.length === 0 && <text x={500} y={300} textAnchor="middle" fill="#686e5f" fontSize={22}>No furniture in this saved layout</text>}
      <g aria-label={`${String(scaleMetres)} metre scale`} fill="#686e5f" stroke="#686e5f">
        <path d={`M32 616v8h${String(plan.pointsPerMetre * scaleMetres)}v-8`} fill="none" strokeWidth={1.5} />
        <text x={40 + plan.pointsPerMetre * scaleMetres} y={629} stroke="none" fontSize={16}>{scaleMetres} m</text>
      </g>
    </svg>
  </div>;
}
