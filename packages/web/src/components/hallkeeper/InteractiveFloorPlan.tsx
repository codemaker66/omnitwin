import { useMemo } from "react";
import type { GangwayReview, Phase, ChairNote } from "@omnitwin/types";
import { GOLD } from "../../constants/ui-palette.js";
import { prepareFrozenPlan } from "../../lib/hallkeeper-frozen-plan.js";
import { SavedFloorPlan } from "./SavedFloorPlan.js";
import {
  collectFloorPlanMarkers,
  markerColourFor,
  svgAspectRatio,
  type RoomDims,
} from "../../lib/hallkeeper-geometry.js";

// ---------------------------------------------------------------------------
// InteractiveFloorPlan — top-down SVG plan with clickable markers
//
// The hallkeeper's tablet view on the morning of an event: tapping
// a manifest row highlights its positions on this plan; tapping a
// marker on this plan scrolls the corresponding row into view. That
// bidirectional link is what kills the "where does this go" cognitive
// load.
//
// SVG over PNG deliberately: the PNG thumbnail from the editor is a
// 3D perspective shot and can't be trusted to align with room
// coordinates. An orthographic SVG we draw ourselves is always
// pixel-perfect aligned with the placement data.
// ---------------------------------------------------------------------------

const BG = "#f8f5ee";
const GRID = "#dedfd2";
const WALL = "#8a8d7c";
const DIM_INK = "rgba(73,87,62,0.2)";

// SVG coordinate space uses 1000 units wide; height derived from room
// aspect ratio. This keeps markers pixel-crisp at any render size.
const SVG_W = 1000;

export interface InteractiveFloorPlanProps {
  /** Runtime-validated saved geometry. Only older sheets omit this field. */
  readonly floorPlan?: unknown;
  /** The tight gangways that the sheet lists: the plan has their marks. */
  readonly gangways?: GangwayReview | null;
  readonly room: RoomDims;
  readonly phases: readonly Phase[];
  readonly highlightedRowKey: string | null;
  readonly onMarkerClick: (rowKey: string) => void;
  /** What stands on single chairs, at the tables and in rows, with its number. Only a saved plan has them: a sheet without one does not list such chairs. */
  readonly chairNotes?: readonly ChairNote[];
  readonly shownNote?: string | null;
  readonly onNoteClick?: (note: string) => void;
}

export function InteractiveFloorPlan({
  floorPlan, gangways, room, phases, highlightedRowKey, onMarkerClick, chairNotes, shownNote, onNoteClick,
}: InteractiveFloorPlanProps): React.ReactElement {
  const saved = useMemo(() => prepareFrozenPlan(floorPlan), [floorPlan]);
  if (saved.kind === "invalid") return <div role="alert" style={{ padding: 20, border: "1px solid #675841", borderRadius: 10 }}>
    <strong>Saved floor plan unavailable</strong><p>The setup checklist remains available.</p>
  </div>;
  if (saved.kind === "saved") return <SavedFloorPlan plan={saved.plan} gangways={gangways?.items ?? []} phases={phases} highlightedRowKey={highlightedRowKey} onMarkerClick={onMarkerClick}
    chairNotes={chairNotes} shownNote={shownNote} onNoteClick={onNoteClick} />;
  return <LegacyFloorPlan room={room} phases={phases} highlightedRowKey={highlightedRowKey} onMarkerClick={onMarkerClick} />;
}

function LegacyFloorPlan({ room, phases, highlightedRowKey, onMarkerClick }: InteractiveFloorPlanProps): React.ReactElement {
  const markers = useMemo(() => collectFloorPlanMarkers(phases, room), [phases, room]);
  const aspect = svgAspectRatio(room);
  const svgH = SVG_W / aspect;

  const dimOthers = highlightedRowKey !== null;

  return (
    <div
      style={{
        position: "relative",
        width: "100%",
        borderRadius: 10,
        overflow: "hidden",
        background: BG,
        border: `1px solid ${GRID}`,
      }}
    >
      <svg
        viewBox={`0 0 ${String(SVG_W)} ${String(svgH)}`}
        preserveAspectRatio="xMidYMid meet"
        style={{ display: "block", width: "100%", height: "auto" }}
        role="img"
        aria-label="Interactive floor plan"
      >
        {/* Grid — subtle metre spacing for scale reference */}
        <GridLines room={room} svgW={SVG_W} svgH={svgH} />

        {/* Room outline */}
        <rect
          x={0} y={0} width={SVG_W} height={svgH}
          fill="none" stroke={WALL} strokeWidth={4}
        />

        {/* Scale bar: 1m reference in the bottom-left corner */}
        <ScaleBar room={room} svgH={svgH} />

        {/* Markers */}
        {markers.map((m, i) => {
          const cx = m.nx * SVG_W;
          const cy = m.nz * svgH;
          const highlighted = m.rowKey === highlightedRowKey;
          const dimmed = dimOthers && !highlighted;
          const baseColour = markerColourFor(m.category);
          const colour = dimmed ? DIM_INK : baseColour;
          const r = highlighted ? 14 : 9;
          return (
            <g
              key={`${m.rowKey}|${String(i)}|${m.objectId}`}
              role="button" tabIndex={0} aria-label={`Find ${m.rowName} in the manifest`} aria-pressed={highlighted}
              onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onMarkerClick(m.rowKey); } }}
              onClick={(e) => { e.stopPropagation(); onMarkerClick(m.rowKey); }}
              style={{ cursor: "pointer" }}
            >
              {highlighted && (
                <circle cx={cx} cy={cy} r={r + 10} fill="none" stroke={GOLD} strokeWidth={2} opacity={0.6}>
                </circle>
              )}
              <circle cx={cx} cy={cy} r={r} fill={colour} stroke={highlighted ? GOLD : "#000"} strokeWidth={highlighted ? 2 : 1} />
              {/* A short line the way the piece faces: up the page (-Z) unturned, and from there anticlockwise, as the room turns it */}
              <line
                x1={cx} y1={cy}
                x2={cx - Math.sin(m.rotationY) * r * 1.6}
                y2={cy - Math.cos(m.rotationY) * r * 1.6}
                stroke={dimmed ? DIM_INK : "#000"}
                strokeWidth={highlighted ? 2 : 1.2}
                strokeLinecap="round"
              />
            </g>
          );
        })}

        {/* Empty state — only fires when there are no markers at all */}
        {markers.length === 0 && (
          <text
            x={SVG_W / 2} y={svgH / 2} textAnchor="middle" fill="#555" fontSize={24} fontFamily="Inter, sans-serif"
          >
            No placements on this layout yet
          </text>
        )}
      </svg>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Grid — thin lines every 1m for scale. Kept at 8% opacity so markers
// are what the eye lands on, not the grid.
// ---------------------------------------------------------------------------

function GridLines({ room, svgW, svgH }: { room: RoomDims; svgW: number; svgH: number }): React.ReactElement {
  const lines: React.ReactElement[] = [];
  const stepX = svgW / Math.max(room.widthM, 1);
  const stepY = svgH / Math.max(room.lengthM, 1);
  for (let i = 1; i < Math.floor(room.widthM); i++) {
    const x = i * stepX;
    lines.push(<line key={`vx${String(i)}`} x1={x} y1={0} x2={x} y2={svgH} stroke={GRID} strokeWidth={0.8} opacity={0.5} />);
  }
  for (let j = 1; j < Math.floor(room.lengthM); j++) {
    const y = j * stepY;
    lines.push(<line key={`hy${String(j)}`} x1={0} y1={y} x2={svgW} y2={y} stroke={GRID} strokeWidth={0.8} opacity={0.5} />);
  }
  return <>{lines}</>;
}

function ScaleBar({ room, svgH }: { room: RoomDims; svgH: number }): React.ReactElement {
  const oneMetreInSvg = SVG_W / Math.max(room.widthM, 1);
  return (
    <g>
      <line x1={24} y1={svgH - 24} x2={24 + oneMetreInSvg} y2={svgH - 24}
        stroke="#aaa" strokeWidth={2} strokeLinecap="round" />
      <text x={28 + oneMetreInSvg} y={svgH - 20} fontSize={14} fill="#aaa" fontFamily="Inter, sans-serif">1m</text>
    </g>
  );
}
