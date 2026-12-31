import type { ReactElement, RefObject } from "react";
import { GANGWAY_PLATE_H, gangwayPlateWidth, type GangwayMark } from "../../lib/gangway-marks.js";
import type { PlanPoint, ProjectedFrozenPlan } from "../../lib/hallkeeper-frozen-plan.js";
import type { NameOnPlan } from "../../lib/plan-names.js";
import "./PlanThumbnail.css";

// ---------------------------------------------------------------------------
// A submitted version's plan drawn small, for the venue's desk and for the
// planner who sent it, and the marks of its tight gangways, which the setup
// sheet's own plan has too.
// ---------------------------------------------------------------------------

const FOOTPRINT_TONE: Readonly<Record<string, string>> = {
  table: "#264337",
  chair: "#8a8d7c",
  stage: "#9a4a25",
};

const pointsOf = (list: readonly PlanPoint[]): string => list.map((point) => `${String(point.x)},${String(point.y)}`).join(" ");

/** Each tight place by its mark in the words beside the plan: its floor or its gap, and the plate, tied to it where that had to stand aside. */
export function GangwayMarksOnPlan({ marks, square = false }: {
  readonly marks: readonly GangwayMark[];
  /** Plates with corners: on a setup sheet a round mark is a planner's note. */
  readonly square?: boolean;
}): ReactElement {
  return (
    <>
      {marks.map(({ id, accepted, at, plate, points, closed }) => (
        <g key={id} className="rev-plan__gangway" data-accepted={accepted} data-square={square}>
          {closed ? <polygon points={pointsOf(points)} vectorEffect="non-scaling-stroke" /> : <polyline points={pointsOf(points)} vectorEffect="non-scaling-stroke" />}
          {Math.hypot(plate.x - at.x, plate.y - at.y) > GANGWAY_PLATE_H / 2 && <line x1={at.x} y1={at.y} x2={plate.x} y2={plate.y} vectorEffect="non-scaling-stroke" />}
        </g>
      ))}
      {/* After every line, so that none of them crosses a mark. */}
      {marks.map(({ id, mark, accepted, plate }) => (
        <g key={id} className="rev-plan__gangway rev-plan__plate" data-accepted={accepted} data-square={square}>
          <rect x={plate.x - gangwayPlateWidth(mark) / 2} y={plate.y - GANGWAY_PLATE_H / 2} width={gangwayPlateWidth(mark)} height={GANGWAY_PLATE_H}
            rx={square ? GANGWAY_PLATE_H / 8 : GANGWAY_PLATE_H / 2} vectorEffect="non-scaling-stroke" />
          <text x={plate.x} y={plate.y} textAnchor="middle" dominantBaseline="central">{mark}</text>
        </g>
      ))}
    </>
  );
}

const NO_NAMES: readonly NameOnPlan[] = [];

/** The frozen plan drawn small: the room's outline, every footprint, and each place of the tight gangways by its mark. */
export function PlanThumbnail({ plan, name, room, marks, tight, names = NO_NAMES, drawing }: {
  readonly plan: ProjectedFrozenPlan;
  readonly name: string;
  readonly room: string;
  readonly marks: readonly GangwayMark[];
  /** How many gangways they are on. */
  readonly tight: number;
  /** What the planner called its pieces, where a page writes it on them (lib/plan-names.ts). */
  readonly names?: readonly NameOnPlan[];
  /** For the page that measures how large it is drawn. */
  readonly drawing?: RefObject<SVGSVGElement>;
}): ReactElement {
  return (
    <svg ref={drawing} className="rev-plan__thumb" viewBox="0 0 1000 600" preserveAspectRatio="xMidYMid meet" role="img"
      aria-label={`Plan of ${name} as submitted: ${String(plan.objects.length)} ${plan.objects.length === 1 ? "piece" : "pieces"} in the ${room}${tight === 0 ? "" : `, with ${String(tight)} tight ${tight === 1 ? "gangway" : "gangways"} marked`}`}>
      <polygon points={pointsOf(plan.outline)} fill="#fffdf7" stroke="#6f6a5e" strokeWidth={2} vectorEffect="non-scaling-stroke" />
      {plan.objects.map(({ object, center, corners, width, depth }) => {
        const tone = FOOTPRINT_TONE[object.category] ?? "#6f6a5e";
        return object.collisionType === "cylinder" ? (
          <ellipse key={object.objectId} cx={center.x} cy={center.y} rx={width / 2} ry={depth / 2} fill={tone} fillOpacity={0.28}
            stroke={tone} strokeWidth={1} vectorEffect="non-scaling-stroke"
            transform={`rotate(${String(-object.rotationY * 180 / Math.PI)} ${String(center.x)} ${String(center.y)})`} />
        ) : (
          <polygon key={object.objectId} points={pointsOf(corners)} fill={tone} fillOpacity={0.28} stroke={tone} strokeWidth={1}
            vectorEffect="non-scaling-stroke" />
        );
      })}
      {names.map(({ id, text, at, size }) => (
        <text key={id} className="rev-plan__name" x={at.x} y={at.y} fontSize={size} textAnchor="middle" dominantBaseline="central">{text}</text>
      ))}
      <GangwayMarksOnPlan marks={marks} />
    </svg>
  );
}
