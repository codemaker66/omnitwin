import type { ReactElement } from "react";
import type { Guest, KitTable } from "../../lib/guest-list/model.js";
import { roundChart } from "../../lib/guest-list/party-seating.js";

/** All the linework follows the seat. Only its number stays upright. */
function Chair(): ReactElement {
  return (
    <svg className="gp-chair" aria-hidden="true" viewBox="0 0 84 86" fill="none" stroke="currentColor" strokeLinejoin="round">
      <path d="M7 8Q42 -3 77 8L76 13Q42 3 8 13ZM7 11L10 31M77 11L74 31" />
      <path d="M16 12L18 26M25 10L26 24M34 9L34 23M42 9V22M50 9V23M59 10L58 24M68 12L66 26" />
      <circle cx="7" cy="9" r="4.4" />
      <circle cx="77" cy="9" r="4.4" />
      <path d="M4 42Q5 24 42 23T80 42L79 70Q77 82 66 81Q42 78 18 81Q6 82 5 70Z" />
      <path d="M8 42Q9 28 42 27T76 42L75 69Q74 78 66 77Q42 74 18 77Q10 78 9 69Z" strokeWidth=".5" />
    </svg>
  );
}

function Setting({ angle, size }: { readonly angle: number; readonly size: number }): ReactElement {
  return (
    <g transform={`rotate(${String(angle)}) translate(0 -116) scale(${String(size)})`}>
      <circle r="34" /><circle r="30" /><circle r="22" />
      <path d="M-43 29V-8M-47 -28V-13Q-43 -4 -39 -13V-28M-43 -28V-13M41 29V-29Q34 -19 38 0H41" />
      <circle cx="37" cy="-35" r="7.5" /><circle cx="37" cy="-35" r="5" />
    </g>
  );
}

interface PartyChartProps {
  readonly table: KitTable;
  readonly occupants: readonly Guest[];
  readonly selected: readonly Guest[];
  readonly seats: readonly number[];
  readonly starts: readonly number[];
  readonly setStart: (seat: number) => void;
}

export function PartyChart({ table, occupants, selected, seats, starts, setStart }: PartyChartProps): ReactElement {
  const round = roundChart(table);
  const places = Array.from({ length: table.seats }, (_, i) => i + 1);
  const angle = (seat: number): number => (seat - 1 - (table.seats % 2 === 0 ? 0.5 : 0)) * 360 / table.seats;
  const ring = round && table.seats <= 12;
  const scale = Math.min(1, 8 / table.seats);
  return (
    <div className="gp-chart" role="group" aria-label={`Table ${String(table.number)} seats`}>
      {ring && (
        <svg className="gp-linen" aria-hidden="true" viewBox="-250 -250 500 500" stroke="currentColor" fill="none">
          <circle r="166" fill="var(--house-sheet)" strokeWidth="1.5" />
          <circle r="159" strokeWidth=".55" />
          <g strokeWidth=".7">
            {places.map((seat) => <Setting key={seat} angle={angle(seat)} size={scale} />)}
          </g>
          <text y="24" textAnchor="middle" fill="currentColor" stroke="none">{String(table.number).padStart(2, "0")}</text>
        </svg>
      )}
      <div className="gp-places">
        {places.map((seat) => {
          const at = seats.indexOf(seat);
          const planned = selected[at];
          const occupant = occupants.find((g) => g.seat === seat);
          const isMoving = selected.some((g) => g.id === occupant?.id);
          const usable = starts.includes(seat);
          const degrees = angle(seat);
          const rad = degrees * Math.PI / 180;
          const current = occupant === undefined ? "Free" : isMoving ? `Moving ${occupant.name}` : occupant.name;
          const description = `Seat ${String(seat)}. ${planned === undefined ? current : `Proposed for ${planned.name}`}.${usable ? " Start here." : ""}`;
          return (
            <button type="button" key={seat} aria-pressed={at >= 0} aria-label={description} title={description}
              disabled={!usable} onClick={() => { setStart(seat); }}
              style={ring ? {
                left: `${String(50 + 41 * Math.sin(rad))}%`, top: `${String(50 - 41 * Math.cos(rad))}%`,
                width: `${String(17 * scale)}%`, transform: `translate(-50%, -50%) rotate(${String(degrees)}deg)`,
              } : undefined}>
              {ring && <Chair />}
              <span style={ring ? { transform: `rotate(${String(-degrees)}deg)` } : undefined}>
                {at >= 0 && <span aria-hidden="true">✓</span>}
                {String(seat)}
                {occupant !== undefined && !isMoving && <span className="gp-held" aria-hidden="true">●</span>}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
