import type { ReactElement } from "react";
import type { ProposalLayoutItemKind, ProposalLayoutSnapshot } from "@omnitwin/types";
import { layoutLeavesOut } from "./proposal-document-format.js";

// ---------------------------------------------------------------------------
// ProposalLayoutVisual — read-only top-down SVG of the proposed layout
// (T-427 phase 7). Pure: it renders only the client-safe snapshot geometry
// (room dimensions + furniture footprints in metres), never internal IDs or
// editable controls. z (depth) maps to the SVG y-axis for a true plan view.
//
// A layout keeps a piece's turn about the axis that points up. Seen from above
// with z running down the page, that turn goes the other way round from an
// SVG's, whose positive angles go clockwise: so the drawing turns by minus it.
// ---------------------------------------------------------------------------

const VIEW_TARGET_PX = 680;
const PAD_PX = 16;

// For the client's ivory document (house tokens: copper, sheet, slate, ink).
// Every outline holds at least 3:1 against the paper, so each piece reads,
// printed or on screen.
const KIND_FILL: Record<ProposalLayoutItemKind, string> = {
  table: "#f3dcc9",
  chair: "#e5dec9",
  stage: "#e3e3db",
  other: "#e3e3db",
};

const KIND_STROKE: Record<ProposalLayoutItemKind, string> = {
  table: "#94491f",
  chair: "#55655c",
  stage: "#545e59",
  other: "#747f6f",
};

export function ProposalLayoutVisual({
  snapshot,
}: {
  readonly snapshot: ProposalLayoutSnapshot;
}): ReactElement | null {
  if (snapshot.items.length === 0 || snapshot.roomWidthM <= 0 || snapshot.roomLengthM <= 0) {
    return null;
  }

  const scale = VIEW_TARGET_PX / snapshot.roomWidthM;
  const roomW = snapshot.roomWidthM * scale;
  const roomH = snapshot.roomLengthM * scale;
  const viewW = roomW + PAD_PX * 2;
  const viewH = roomH + PAD_PX * 2;

  const tables = snapshot.items.filter((item) => item.kind === "table").length;
  const chairs = snapshot.items.filter((item) => item.kind === "chair").length;
  // A version saved for a room whose size is withheld (the Trades Hall
  // Reception Room, from 5 December 2026) says nothing of its size; every
  // other version, and every version saved before, reads as it always has.
  const roomSize = snapshot.roomSizeWithheld === true
    ? ""
    : `, room about ${snapshot.roomWidthM.toFixed(1)} by ${snapshot.roomLengthM.toFixed(1)} metres`;
  // The counts are of what is drawn: where that is not every piece, it says so with them.
  const leftOut = layoutLeavesOut(snapshot);
  const summary = `Read-only top-down plan of the proposed layout: ${String(tables)} tables, ${String(chairs)} seats${roomSize}.${leftOut === null ? "" : ` ${leftOut}`}`;
  const roomLook = { fill: "#ffffff", stroke: "#55655c", strokeWidth: 1.5 } as const;

  return (
    <svg
      data-testid="proposal-layout-visual"
      role="img"
      aria-label={summary}
      viewBox={`0 0 ${String(viewW)} ${String(viewH)}`}
      width="100%"
      style={{ display: "block", maxHeight: 460 }}
    >
      {snapshot.outline === undefined
        ? <rect x={PAD_PX} y={PAD_PX} width={roomW} height={roomH} rx={8} {...roomLook} />
        : <polygon points={snapshot.outline.map((corner) => `${String(PAD_PX + corner.xM * scale)},${String(PAD_PX + corner.zM * scale)}`).join(" ")} strokeLinejoin="round" {...roomLook} />}
      {snapshot.items.map((item, index) => {
        const cx = PAD_PX + item.xM * scale;
        const cy = PAD_PX + item.zM * scale;
        const iw = Math.max(2, item.widthM * scale);
        const ih = Math.max(2, item.depthM * scale);
        const fill = KIND_FILL[item.kind];
        const stroke = KIND_STROKE[item.kind];

        if (item.shape === "round") {
          return (
            <ellipse key={index} cx={cx} cy={cy} rx={iw / 2} ry={ih / 2} fill={fill} stroke={stroke} strokeWidth={1} />
          );
        }
        return (
          <rect
            key={index}
            x={cx - iw / 2}
            y={cy - ih / 2}
            width={iw}
            height={ih}
            rx={1.5}
            fill={fill}
            stroke={stroke}
            strokeWidth={1}
            transform={`rotate(${String(-item.rotationDeg)} ${String(cx)} ${String(cy)})`}
          />
        );
      })}
    </svg>
  );
}
