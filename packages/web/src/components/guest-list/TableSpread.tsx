import type { ReactElement, ReactNode } from "react";
import type { DeskTable } from "../../lib/blueprint/party-handoff.js";
import { counted } from "./words.js";
import "./TableSpread.css";

export interface RoomPortrait {
  roomName: string;
  snapshot: readonly DeskTable[];
  current: number;
  choose: (number: number) => void;
  renderMap: (current: number, choose: (number: number) => void) => ReactNode;
  onClose: () => void;
}

interface SpreadProps {
  room: RoomPortrait;
  chart: ReactNode;
  children: ReactNode;
  occupied?: number;
  undo?: () => void;
  notices?: ReactNode;
}

export function TableSpread({ room, chart, children, occupied, undo, notices }: SpreadProps): ReactElement {
  const { roomName, current, choose, renderMap, onClose, snapshot } = room;
  const seats = snapshot.find(t => t.number === current)?.seats ?? 0;
  const title = "Table " + String(current).padStart(2, "0");
  return (
    <div className="ts-desk">
      <header className="ts-head">
        <span>Venviewer</span>
        <button className="ts-return" type="button" onClick={onClose} aria-label="Back to 2D plan">
          <svg width="17" height="17" viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6">
            <path d="m9 3-7 7 7 7M2 10h16" />
          </svg>
          2D plan
        </button>
        <button type="button" disabled={!undo} onClick={undo}>Undo seating</button>
      </header>
      {notices}
      <div className="ts-body">
        <section className="ts-room" aria-label="Table location">
          <h1>{roomName}</h1>
          <div className="ts-location">{renderMap(current, choose)}</div>
          <div className="ts-count">
            <h2>{title}</h2>
            <span>{counted(seats, "seat", "seats")}{occupied !== undefined && occupied > 0 &&
              " · " + String(seats - occupied) + " free"}</span>
          </div>
          <label className="ts-switch">
            <span className="gl-sr-only">Switch table</span>
            <select value={current} onChange={e => { choose(Number(e.target.value)); }}>
              {snapshot.map(row => <option key={row.number} value={row.number}>
                Table {String(row.number).padStart(2, "0")} · {counted(row.seats, "seat", "seats")}
              </option>)}
            </select>
          </label>
        </section>
        <section className="ts-chart" aria-label="Choose seats">{chart}</section>
        <section className="ts-party" data-register="forest" aria-label="Seat together">
          {children}
        </section>
      </div>
    </div>
  );
}
