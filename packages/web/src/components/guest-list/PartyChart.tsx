import type { ReactElement } from "react";
import type { Guest, KitTable } from "../../lib/guest-list/model.js";
import { roundChart } from "../../lib/guest-list/party-seating.js";
import "./PartyChart.css";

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

/** Chair back, turned spindles and the two seams of the upholstered seat. */
function SpindleChair(): ReactElement {
  return (
    <svg className="gp-portrait__chair" viewBox="-86 0 172 172" aria-hidden="true"
      stroke="currentColor" strokeWidth="2.3" strokeLinejoin="round">
      <path d="M-71 15Q0 -9 71 15L69 24Q0 1 -69 24Z" />
      <path d="M-73 17L-63 66L-56 61L-66 15ZM73 17L63 66L56 61L66 15Z" />
      {[-48, -24, 0, 24, 48].map((x) => (
        <g key={x} transform={`translate(${String(x)} ${String(13 + x * x / 440)}) rotate(${String(x / 5)})`} strokeWidth="1.65">
          <path d="M-1.4 0H1.4L1 33H-1Z" />
          <circle cy="5" r="2.2" />
          <circle cy="16" r="1.85" />
          <circle cy="27" r="2.2" />
        </g>
      ))}
      <circle cx="-71" cy="17" r="9" />
      <circle cx="71" cy="17" r="9" />
      <path d="M-81 145Q-81 81 -66 63C-42 32 42 32 66 63Q81 81 81 145Q81 171 58 170Q0 163 -58 170Q-81 171 -81 145Z" />
      <path d="M-63 61Q-77 77 -73 146Q-72 163 -60 167M63 61Q77 77 73 146Q72 163 60 167"
        fill="none" strokeWidth="1.2" />
    </svg>
  );
}

/** The engraving stays upright so small place settings read from either side. */
function PlaceSetting({ degrees, scale }: { readonly degrees: number; readonly scale: number }): ReactElement {
  const rad = degrees * Math.PI / 180;
  const x = 230 * Math.sin(rad);
  const y = -230 * Math.cos(rad);
  return (
    <g transform={`translate(${String(x)} ${String(y)}) scale(${String(scale)})`}
      strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round">
      <circle r="61" />
      <g strokeWidth="1" strokeOpacity=".7">
        <circle r="54" />
        <circle r="45" />
        <circle r="40" />
      </g>
      <path d="M-74 -51L-75 -29Q-75 -25 -70 -24L-72 42Q-72 48 -68 48T-64 42L-66 -24Q-61 -25 -61 -29L-62 -51M-70 -51V-31M-66 -51V-31" />
      <path d="M71 -46Q59 -39 65 -3L68 -2L66 44Q66 49 70 49T74 44L72 -3Z" />
      <circle cx="52" cy="-57" r="14" />
      <path d="M42 -59A10 10 0 1 1 62 -59A10 10 0 1 1 42 -59M45 -50Q52 -41 59 -50"
        strokeWidth="1" strokeOpacity=".7" />
    </g>
  );
}

function initials(name: string): string {
  const words = name.trim().split(/\s+/u);
  const first = Array.from(words[0] ?? "")[0] ?? "";
  const last = words.length > 1 ? Array.from(words[words.length - 1] ?? "")[0] ?? "" : "";
  return (first + last).toLocaleUpperCase("en-GB");
}

interface PartyChartProps {
  readonly table: KitTable;
  readonly occupants: readonly Guest[];
  readonly selected: readonly Guest[];
  readonly seats: readonly number[];
  readonly starts: readonly number[];
  readonly setStart: (seat: number) => void;
  readonly detailed?: boolean;
}

export function PartyChart({ table, occupants, selected, seats, starts, setStart, detailed = false }: PartyChartProps): ReactElement {
  const round = roundChart(table);
  const places = Array.from({ length: table.seats }, (_, i) => i + 1);
  const offset = !detailed && table.seats % 2 === 0 ? 0.5 : 0;
  const angle = (seat: number): number => (seat - 1 - offset) * 360 / table.seats;
  const ring = round && table.seats <= 12;
  const scale = Math.min(1, 8 / table.seats);
  const number = String(table.number).padStart(2, "0");
  return (
    <div className={detailed ? "gp-portrait" : "gp-chart"} role="group" aria-label={`Table ${detailed ? number : String(table.number)} seats`}>
      {ring && !detailed && (
        <svg className="gp-linen" aria-hidden="true" viewBox="-250 -250 500 500" stroke="currentColor" fill="none">
          <circle r="166" fill="var(--house-sheet)" strokeWidth="1.5" />
          <circle r="159" strokeWidth=".55" />
          <g strokeWidth=".7">
            {places.map((seat) => <Setting key={seat} angle={angle(seat)} size={scale} />)}
          </g>
          <text y="24" textAnchor="middle" fill="currentColor" stroke="none">{number}</text>
        </svg>
      )}
      <div className={detailed ? (ring ? "gp-portrait__ring" : "gp-portrait__grid") : "gp-places"}>
        {detailed && ring && (
          <svg className="gp-portrait__linen" viewBox="-500 -500 1000 1000" aria-hidden="true" stroke="currentColor" fill="none">
            <circle r="340" fill="var(--house-overlay)" strokeWidth="3" />
            <circle r="323" strokeWidth="1.5" strokeOpacity=".8" />
            {places.map((seat) => <PlaceSetting key={seat} degrees={angle(seat)} scale={scale} />)}
            <text textAnchor="middle" y={number.length > 2 ? 49 : 65} fontSize={number.length > 2 ? 140 : 184}
              fill="currentColor" stroke="none">{number}</text>
          </svg>
        )}
        {detailed && !ring && <span className="gp-portrait__number" aria-hidden="true">{number}</span>}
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
          if (detailed) {
            const held = occupant !== undefined && !isMoving;
            const mark = at >= 0 ? (
              <svg aria-hidden="true" viewBox="0 0 40 40" fill="none" stroke="currentColor" strokeWidth="3.5">
                <path d="M3 21L14 32L38 7" />
              </svg>
            ) : held ? initials(occupant.name) : null;
            if (!ring) return (
              <button key={seat} type="button" aria-pressed={at >= 0} aria-label={description} title={description}
                  disabled={!usable} onClick={() => { setStart(seat); }} data-occupied={held ? "true" : "false"}>
                {String(seat)}{mark !== null && <span aria-hidden="true" translate="no">{mark}</span>}
              </button>
            );
            return (
              <div className="gp-portrait__place" key={seat} style={{
                left: `${String(50 + 41.2 * Math.sin(rad))}%`, top: `${String(50 - 41.2 * Math.cos(rad))}%`,
                transform: `translate(-50%, -50%) rotate(${String(degrees)}deg)`,
              }}>
                <button type="button" aria-pressed={at >= 0} aria-label={description} title={description}
                  disabled={!usable} onClick={() => { setStart(seat); }} data-occupied={held ? "true" : "false"}>
                  <SpindleChair />
                  <span aria-hidden="true" translate="no" style={{ transform: `rotate(${String(-degrees)}deg)` }}>{mark}</span>
                </button>
              </div>
            );
          }
          return (
            <button key={seat} type="button" aria-pressed={at >= 0} aria-label={description} title={description}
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
