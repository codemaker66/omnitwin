import { useMemo, type ReactElement } from "react";
import { RING_R, PLAN_DIGITS, lineToNumber, planInPoints, planLabel, planNumbers, seatingPlanFor, underSeatingPlan, withPrintedWords, type ChairNote, type HallkeeperFloorPlan, type HallkeeperSheetV2 } from "@omnitwin/types";
import { tableNames } from "../../lib/table-names.js";
import { markerColourFor } from "../../lib/hallkeeper-geometry.js";
import { CHAIR_LISTS, chairsCounted, said } from "./ChairNotes.js";

/** An A4 sheet inside the 12 mm that the page's print leaves free, in points; its height without the heading and the words under the plan. */
const PAPER = { width: 527, height: 680 } as const;
/** Round the room, for the names of its walls. */
const BAND = 13;
const COPPER = "#8a4f32";
const INK = "#264337";
const QUIET = "#5d6455";

/** The words on chairs by their numbers, as they are printed under a plan. */
function Lists({ entries }: { readonly entries: readonly ChairNote[] }): ReactElement {
  return <>{CHAIR_LISTS.map(({ kind, id, heading, care }) => {
    const list = entries.filter((entry) => entry.kind === kind);
    return list.length > 0 && <section key={id} className="hk-chair-notes">
      <h3>{heading}{kind !== undefined && ` \u00B7 ${String(list.length)}`}</h3>
      {care !== null && <p>{care}</p>}
      <ul className={kind === undefined ? undefined : "is-short"}>{list.map((entry) => <li key={entry.note}><strong>{entry.number}</strong>
        <span>{said(entry)}{(kind === undefined || entry.chairs.length > 1) && ` (${chairsCounted(entry.chairs.length)})`}</span></li>)}</ul>
    </section>;
  })}</>;
}

/** The room turned and sized for the paper, with a number on every chair that has words on it: the same places as in the PDF. */
function SeatingPlan({ entries, plan: saved }: { readonly entries: readonly ChairNote[]; readonly plan: HallkeeperFloorPlan }): ReactElement {
  const { drawn, walls, placed, names, unnamed } = useMemo(() => {
    const { plan, walls, scale } = seatingPlanFor(saved, { width: PAPER.width - BAND * 2, height: PAPER.height - BAND * 2 });
    const drawn = planInPoints(plan, scale), placed = planNumbers(drawn, new Map(entries.map(({ note, number }) => [note, number])), true);
    const names = tableNames(drawn, 1, placed.numbers.map((number) => { const [from, to] = number.tied ? lineToNumber(number) : [number.at, number.at]; return { plate: number.rect, line: { from, to } }; }));
    const unnamed = plan.objects.filter(({ objectId, category, label }) => category === "table" && planLabel(label ?? "") !== "" && !names.some(({ id }) => id === objectId)).map(({ label }) => planLabel(label ?? ""));
    return { drawn, walls, placed, names, unnamed };
  }, [entries, saved]);
  const { width, height } = drawn, middle = PAPER.width / 2, left = middle - width / 2, [above, right, below, leftOf] = walls;
  const points = (corners: readonly { readonly x: number; readonly y: number }[]): string => corners.map(({ x, y }) => `${String(x)},${String(y)}`).join(" ");
  return <section className="hk-seating-plan">
    <h3>Seating plan</h3>
    <svg viewBox={`0 0 ${String(PAPER.width)} ${String(height + BAND * 2)}`} data-seating-plan>
      <g fontSize={7} fill={QUIET} textAnchor="middle">
        <text x={middle} y={BAND - 5}>{above}</text>
        <text x={middle} y={height + BAND * 2 - 3}>{below}</text>
        <text transform={`translate(${String(left - 5)} ${String(BAND + height / 2)}) rotate(-90)`}>{leftOf}</text>
        <text transform={`translate(${String(left + width + 5)} ${String(BAND + height / 2)}) rotate(90)`}>{right}</text>
      </g>
      <g transform={`translate(${String(left)} ${String(BAND)})`}>
        <polygon points={points(drawn.outline)} fill="#fff" stroke={QUIET} strokeWidth={1} />
        {drawn.objects.map(({ object, center, corners, width: across, depth }) => object.collisionType === "cylinder"
          ? <ellipse key={object.objectId} cx={center.x} cy={center.y} rx={across / 2} ry={depth / 2} fill={markerColourFor(object.category)} fillOpacity={0.1} stroke={markerColourFor(object.category)} strokeWidth={0.5}
            transform={`rotate(${String(-object.rotationY * 180 / Math.PI)} ${String(center.x)} ${String(center.y)})`} />
          : <polygon key={object.objectId} points={points(corners)} fill={markerColourFor(object.category)} fillOpacity={0.1} stroke={markerColourFor(object.category)} strokeWidth={0.5} />)}
        <g fill={INK} fontWeight={600} textAnchor="middle">{names.map(({ id, says, at, px }) => <text key={id} data-table-name={id} x={at.x} y={at.y} dy="0.36em" fontSize={px}>{says}</text>)}</g>
        <g stroke={COPPER} strokeWidth={0.5}>{placed.numbers.filter(({ tied }) => tied).map((number) => { const [from, to] = lineToNumber(number); return <line key={number.piece.object.objectId} x1={from.x} y1={from.y} x2={to.x} y2={to.y} />; })}</g>
        <g fill={COPPER} fontSize={PLAN_DIGITS} fontWeight={600} textAnchor="middle" style={{ fontVariantNumeric: "lining-nums tabular-nums" }}>
          {placed.numbers.map(({ number, ring, piece, at, tied }) => <g key={piece.object.objectId} data-seat-number={number} data-at={piece.object.objectId}>
            {tied && <circle cx={piece.center.x} cy={piece.center.y} r={0.9} />}
            {ring && <circle cx={at.x} cy={at.y} r={RING_R} fill="#fff" stroke={COPPER} strokeWidth={0.8} />}
            <text x={at.x} y={at.y} dy="0.36em">{number}</text>
          </g>)}
        </g>
      </g>
    </svg>
    <p>{[...underSeatingPlan(entries, placed, walls), ...(unnamed.length === 0 ? [] : [`No room to name on this plan: ${unnamed.join(", ")}.`])].join(" ")}</p>
  </section>;
}

/**
 * What somebody typed on single chairs, on the copy that the page prints: the
 * numbers on the plan above and what each says. Of a hall full of names that
 * plan keeps the notes, and a seating plan on a page of its own has every
 * number, with all of the lists after it.
 */
export function PrintedChairNotes({ entries, sheet }: { readonly entries: readonly ChairNote[]; readonly sheet: HallkeeperSheetV2 }): ReactElement {
  const plan = useMemo(() => withPrintedWords(sheet).floorPlan ?? null, [sheet]);
  if (plan === null || entries.every(({ onPlan }) => onPlan)) return <Lists entries={entries} />;
  return <>
    <Lists entries={entries.filter(({ kind }) => kind === undefined)} />
    <SeatingPlan entries={entries} plan={plan} />
    <Lists entries={entries} />
  </>;
}
