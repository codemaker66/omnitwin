import { useMemo, type CSSProperties, type ReactElement } from "react";
import type { HostGuideTable } from "../../lib/guest-list/paper.js";
import { computeTableRingLayout, guestMonogram } from "../../lib/guest-list/table-ring-layout.js";

// ---------------------------------------------------------------------------
// TableRingPrint — static, print-ready radial / rectangular / top-table
// diagram for the private Host & VIP Table Guide sheet.
//
// Drawn with crisp circular portraits (from local blob URLs) or uppercase
// monograms and outward initials over a vector table outline. Never renders
// interactive controls and never places guest text into any DOM attribute.
// ---------------------------------------------------------------------------

export interface TableRingPrintProps {
  readonly table: HostGuideTable;
  readonly photoUrls: ReadonlyMap<string, string>;
}

function pct(value: number, total: number): string {
  return `${((value / Math.max(1, total)) * 100).toFixed(3)}%`;
}

export function TableRingPrint({ table, photoUrls }: TableRingPrintProps): ReactElement {
  const layout = useMemo(
    () => computeTableRingLayout(table.shape, table.seats, { avatarSize: 34, compact: true }),
    [table.shape, table.seats],
  );
  const bySeat = useMemo(
    () => new Map(table.guests.map((guest) => [guest.seat, guest])),
    [table.guests],
  );

  return (
    <div
      className="gp-ring"
      style={{
        aspectRatio: `${String(layout.width)} / ${String(layout.height)}`,
        maxWidth: `${String(Math.min(360, layout.width))}px`,
        // Seats and initials are sized against the ring (GuestPaperPage.css), so a long table prints smaller, never overlapping.
        "--ring-w": String(layout.width),
      } as CSSProperties}
      aria-hidden="true"
    >
      <svg
        className="gp-ring__svg"
        viewBox={`0 0 ${String(layout.width)} ${String(layout.height)}`}
      >
        {layout.table.shape === "round" ? (
          <circle
            className="gp-ring__table"
            cx={layout.table.cx}
            cy={layout.table.cy}
            r={layout.table.rx}
          />
        ) : (
          <rect
            className="gp-ring__table"
            x={layout.table.cx - layout.table.rx}
            y={layout.table.cy - layout.table.ry}
            width={layout.table.rx * 2}
            height={layout.table.ry * 2}
            rx={8}
          />
        )}
      </svg>

      {layout.seats.map((spot) => {
        const guest = bySeat.get(spot.seat);
        const photoUrl = guest?.photoId !== undefined && guest.photoId !== null
          ? photoUrls.get(guest.photoId)
          : undefined;
        return (
          <div key={spot.seat} className="gp-ring__slot">
            <span
              className="gp-ring__seat"
              style={{ left: pct(spot.x, layout.width), top: pct(spot.y, layout.height) }}
              data-empty={guest === undefined ? "true" : undefined}
            >
              {guest === undefined ? (
                <span className="gp-ring__num">{String(spot.seat)}</span>
              ) : photoUrl !== undefined ? (
                <img className="gp-ring__img" src={photoUrl} alt="" draggable={false} />
              ) : (
                <span className="gp-ring__monogram">{guestMonogram(guest.name)}</span>
              )}
            </span>
            {guest !== undefined && (
              <span
                className="gp-ring__label"
                style={{ left: pct(spot.labelX, layout.width), top: pct(spot.labelY, layout.height) }}
                data-align={spot.labelHorizontal === "start" ? "start" : spot.labelHorizontal === "end" ? "end" : "middle"}
                data-valign={spot.labelVertical === "above" ? "above" : spot.labelVertical === "below" ? "below" : "middle"}
              >
                {guest.initials}
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}
