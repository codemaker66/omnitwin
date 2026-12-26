import { Fragment, type ReactElement } from "react";
import { Link } from "react-router-dom";
import type { EventDayOpsBoard } from "@omnitwin/types";
import "./HallkeeperEventLinks.css";

export function HallkeeperEventLinks({ board }: { readonly board: EventDayOpsBoard }): ReactElement {
  const pack = board.handoffPack?.pack ?? null;
  const eventId = encodeURIComponent(board.event.id);
  const eventQuery = pack?.eventId === board.event.id ? `?eventId=${eventId}` : "";
  // Every room of the event, when the board names more than one; an API from before that names none.
  const rooms = board.roomPacks !== undefined && board.roomPacks.length > 1 ? board.roomPacks : null;
  return (
    <section className="hallkeeper-event-links" aria-label="Hallkeeper working documents">
      <div>
        <h2>Working documents</h2>
        <p>{rooms !== null
          ? `Handoffs for ${String(rooms.length)} rooms. Setup sheets are current; a handoff is a saved version.`
          : pack === null
            ? "Ask the event office to prepare a handoff."
            : `Handoff v${String(pack.version)} · ${pack.sourceLabel}. Setup sheet is current; handoff is a saved version.`}</p>
      </div>
      <nav aria-label="Open hallkeeper documents">
        <Link to="/hallkeeper/today">Day Board</Link>
        {rooms !== null ? rooms.map((room) => (
          <Fragment key={room.handoffPackId}>
            <Link to={`/hallkeeper/${room.configId}?eventId=${eventId}`}>{room.roomName}: setup sheet</Link>
            <Link to={`/ops/handoff/${room.handoffPackId}`}>{room.roomName}: version {room.version} handoff</Link>
          </Fragment>
        )) : pack !== null && <>
          <Link to={`/hallkeeper/${pack.configId}${eventQuery}`}>Open current setup sheet</Link>
          <Link to={`/ops/handoff/${pack.id}`}>Open version {pack.version} handoff</Link>
        </>}
      </nav>
    </section>
  );
}
