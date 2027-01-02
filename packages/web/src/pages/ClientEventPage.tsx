import { useCallback, useState } from "react";
import { Link, useParams } from "react-router-dom";
import type { ClientEventSchedule } from "@omnitwin/types";
import { useClientEventSchedule } from "../hooks/use-client-event-schedule.js";
import { ClientEventHeading, ClientEventPhases, ClientEventScheduleState } from "../components/events/ClientEventSchedule.js";
import { ClientRequests } from "../components/events/ClientRequests.js";
import { LongWaitStatus } from "../components/shared/LongWait.js";
import { useAuthStore } from "../stores/auth-store.js";
import { CLIENT_SIDE_ROLES, hasRole } from "../lib/role-capabilities.js";
import { CLIENT_HOME_ROUTE } from "../lib/role-routing.js";

export function ClientEventPage(): React.ReactElement {
  const { eventId } = useParams<{ eventId: string }>();
  const result = useClientEventSchedule(eventId ?? null);
  // The client's side goes back to their own events; anyone else to the front door.
  const clientSide = useAuthStore((state) => hasRole(CLIENT_SIDE_ROLES, state.user?.role));
  const data = result.data;
  // The reading of the schedule that a refusal has since taken from this
  // person: its rooms, times and layouts go off the page with the messages,
  // and only a new reading brings the event back. The house's own people read
  // the schedule by their role, not by a link, so it stays with them.
  const [withdrawn, setWithdrawn] = useState<ClientEventSchedule | null>(null);
  const onWithdrawn = useCallback((): void => { setWithdrawn(data); }, [data]);
  const hidden = clientSide && data !== null && withdrawn === data;
  return <main className="client-event-page"><section aria-label="Your event">
    {clientSide
      ? <Link to={CLIENT_HOME_ROUTE} className="client-event-back">All your events</Link>
      : <Link to="/" className="client-event-back">Venviewer home</Link>}
    {data === null ? <><h1>Your event</h1>{result.status === "loading"
      ? <LongWaitStatus>Opening your event schedule…</LongWaitStatus> : <ClientEventScheduleState result={result} />}</> : <>
      {hidden ? <h1>Your event</h1> : <ClientEventHeading data={data} />}
      <button type="button" className="client-event-button" onClick={result.refresh} style={{ marginTop: 20 }}>Refresh schedule</button>
      {!hidden && <ClientEventPhases data={data} />}
      {/* Goal 19 S4: the client asks the house about a slot from here. */}
      <ClientRequests eventId={data.event.id} startsAt={data.event.startsAt} slots={data.slots} timeZone={data.venue.timezone} onWithdrawn={onWithdrawn} />
      {!hidden && <section className="client-event-layouts" aria-label="Your saved layouts"><h2>Your saved layouts</h2>
        {data.layouts.length === 0 ? <p className="client-event-empty">No saved layout has been shared with your account for this event yet. Your venue team can help connect it.</p>
          : <ul>{data.layouts.map((layout) => <li key={layout.id}><Link className="client-event-button" to={`/plan/${encodeURIComponent(layout.id)}?eventId=${encodeURIComponent(data.event.id)}`}>
            <strong>{layout.name}</strong><small>{layout.space.name} · Open layout</small>
          </Link></li>)}</ul>}
      </section>}
    </>}
  </section></main>;
}
