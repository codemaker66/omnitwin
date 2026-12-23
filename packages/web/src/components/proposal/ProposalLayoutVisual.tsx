import type { ReactElement } from "react";
import type { ProposalLayoutItemKind, ProposalLayoutSnapshot } from "@omnitwin/types";

// ---------------------------------------------------------------------------
// ProposalLayoutVisual — read-only top-down SVG of the proposed layout
// (T-427 phase 7). Pure: it renders only the client-safe snapshot geometry
// (room dimensions + furniture footprints in metres), never internal IDs or
// editable controls. z (depth) maps to the SVG y-axis for a true plan view.
// ---------------------------------------------------------------------------

const VIEW_TARGET_PX = 680;
const PAD_PX = 16;
const FALLBACK_FILL = "rgba(140, 140, 140, 0.4)";
const FALLBACK_STROKE = "#888888";

const KIND_FILL: Record<ProposalLayoutItemKind, string> = {
  table: "rgba(201, 138, 91, 0.55)",
  chair: "rgba(178, 178, 166, 0.40)",
  stage: "rgba(120, 140, 180, 0.50)",
  other: FALLBACK_FILL,
};

const KIND_STROKE: Record<ProposalLayoutItemKind, string> = {
  table: "#c98a5b",
  chair: "#8b8b80",
  stage: "#7d8cb4",
  other: FALLBACK_STROKE,
};

// On the client's ivory document (house tokens: copper, sheet, slate, ink).
// Every outline holds at least 3:1 against the paper, so each piece reads,
// printed or on screen.
const IVORY_FILL: Record<ProposalLayoutItemKind, string> = {
  table: "#f3dcc9",
  chair: "#e5dec9",
  stage: "#e3e3db",
  other: "#e3e3db",
};

const IVORY_STROKE: Record<ProposalLayoutItemKind, string> = {
  table: "#94491f",
  chair: "#55655c",
  stage: "#545e59",
  other: "#747f6f",
};

export function ProposalLayoutVisual({
  snapshot,
  tone = "graphite",
}: {
  readonly snapshot: ProposalLayoutSnapshot;
  /** "ivory" on the client's document; "graphite" on the dark surfaces. */
  readonly tone?: "graphite" | "ivory";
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
  const summary = `Read-only top-down plan of the proposed layout: ${String(tables)} tables, ${String(chairs)} seats${roomSize}.`;

  return (
    <svg
      data-testid="proposal-layout-visual"
      role="img"
      aria-label={summary}
      viewBox={`0 0 ${String(viewW)} ${String(viewH)}`}
      width="100%"
      style={{ display: "block", maxHeight: 460 }}
    >
      <rect
        x={PAD_PX}
        y={PAD_PX}
        width={roomW}
        height={roomH}
        rx={8}
        fill={tone === "ivory" ? "#ffffff" : "rgba(255, 255, 255, 0.02)"}
        stroke={tone === "ivory" ? "#55655c" : "rgba(201, 138, 91, 0.45)"}
        strokeWidth={1.5}
      />
      {snapshot.items.map((item, index) => {
        const cx = PAD_PX + item.xM * scale;
        const cy = PAD_PX + item.zM * scale;
        const iw = Math.max(2, item.widthM * scale);
        const ih = Math.max(2, item.depthM * scale);
        const fill = (tone === "ivory" ? IVORY_FILL : KIND_FILL)[item.kind];
        const stroke = (tone === "ivory" ? IVORY_STROKE : KIND_STROKE)[item.kind];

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
            transform={`rotate(${String(item.rotationDeg)} ${String(cx)} ${String(cy)})`}
          />
        );
      })}
    </svg>
  );
}
