import type { ReactElement } from "react";
import { Link } from "react-router-dom";
import type { EventDayOpsBoard } from "@omnitwin/types";
import { OFFICE_MAKES_HANDOFF } from "./handoff-way.js";
import "./HallkeeperEventLinks.css";

/** `planner`: where whoever reads this makes the handoff (plannerForHandoff), or null. */
export function HallkeeperEventLinks({ board, planner }: { readonly board: EventDayOpsBoard; readonly planner: string | null }): ReactElement {
  const pack = board.handoffPack?.pack ?? null;
  const eventQuery = pack?.eventId === board.event.id ? `?eventId=${encodeURIComponent(board.event.id)}` : "";
  return (
    <section className="hallkeeper-event-links" aria-label="Hallkeeper working documents">
      <div>
        <h2>Working documents</h2>
        <p>{pack === null
          ? planner === null ? OFFICE_MAKES_HANDOFF : "The handoff is made in the planner, from the approved layout."
          : `Handoff v${String(pack.version)} · ${pack.sourceLabel}. Setup sheet is current; handoff is a saved version.`}</p>
      </div>
      <nav aria-label="Open hallkeeper documents">
        <Link to="/hallkeeper/today">Day Board</Link>
        {pack === null && planner !== null && <Link to={planner}>Open this event in the planner</Link>}
        {pack !== null && <>
          <Link to={`/hallkeeper/${pack.configId}${eventQuery}`}>Open current setup sheet</Link>
          <Link to={`/ops/handoff/${pack.id}`}>Open version {pack.version} handoff</Link>
        </>}
      </nav>
    </section>
  );
}
