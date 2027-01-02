import { useCallback, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { isEndedEventStatus, type ClientEventSchedule } from "@omnitwin/types";
import { useClientEventSchedule } from "../hooks/use-client-event-schedule.js";
import { useEventInvitations } from "../hooks/use-event-invitations.js";
import { UseAnotherAccount } from "../components/auth/ProtectedRoute.js";
import { ClientEventHeading, ClientEventPhases, ClientEventScheduleState } from "../components/events/ClientEventSchedule.js";
import { ClientRequests } from "../components/events/ClientRequests.js";
import { LongWaitStatus } from "../components/shared/LongWait.js";
import { useAuthStore } from "../stores/auth-store.js";
import { authRouteWithReturnTo } from "../lib/auth-return.js";
import { CLIENT_SIDE_ROLES, hasRole } from "../lib/role-capabilities.js";
import { CLIENT_HOME_ROUTE } from "../lib/role-routing.js";
import { NOT_THIS_ACCOUNT, WORK_ACCOUNT_AT_THIS_EVENT, type TakingUp } from "../lib/take-up-first.js";

const OPENING = "Opening your event schedule…";

/** A venue that lets an event go takes nobody off it, so its page still opens. It then says this, and shows no
 *  times: what stands below it is what was said, and what the person drew. */
const NOT_GOING_AHEAD = "The venue has this event down as not going ahead.";

/** Why somebody on the client's side does not read this event. Each says no more than the page knows. */
const NOT_READ: Readonly<Record<TakingUp, string>> = {
  "taken up": NOT_THIS_ACCOUNT,
  "works for a venue": WORK_ACCOUNT_AT_THIS_EVENT,
  "not known": "Whether the venue has invited you to this event could not be checked just now.",
};

export function ClientEventPage(): React.ReactElement {
  const { eventId } = useParams<{ eventId: string }>();
  // The client's side goes back to their own events; anyone else to the front
  // door. Only the client's side is ever invited, so only it takes up first.
  const clientSide = useAuthStore((state) => hasRole(CLIENT_SIDE_ROLES, state.user?.role));
  const invited = useAuthStore((state) => clientSide ? state.user?.id ?? null : null);
  const { taking, asking, again } = useEventInvitations(invited);
  return <main className="client-event-page"><section aria-label="Your event">
    {clientSide
      ? <Link to={CLIENT_HOME_ROUTE} className="client-event-back">All your events</Link>
      : <Link to="/" className="client-event-back">Venviewer home</Link>}
    {invited !== null && taking === null
      ? <><h1>Your event</h1><LongWaitStatus>{OPENING}</LongWaitStatus></>
      : <EventReading key={asking} eventId={eventId ?? null} taking={taking} onAskAgain={again} />}
  </section></main>;
}

/** To the account that was invited, and back to this event. */
function AnotherAccount({ eventId }: { readonly eventId: string }): React.ReactElement {
  return <UseAnotherAccount next={authRouteWithReturnTo("/login", `/events/${encodeURIComponent(eventId)}`)} className="client-event-button" />;
}

/**
 * A refusal on the client's side. They may have been let in since: trying again
 * takes up again, and reads then. Signed in as somebody else than the venue
 * wrote to, they change to the account it did, and come back to this event.
 */
function NotRead({ eventId, taking, onAskAgain }: { readonly eventId: string | null; readonly taking: TakingUp; readonly onAskAgain: () => void }): React.ReactElement {
  return <div className="client-event-state">
    <p role="alert">{NOT_READ[taking]}</p>
    <div className="client-event-ways">
      {taking !== "works for a venue" && <button type="button" className="client-event-button" onClick={onAskAgain}>Try again</button>}
      {taking !== "not known" && eventId !== null && <AnotherAccount eventId={eventId} />}
    </div>
  </div>;
}

/** The event as this account may read it. `taking` is null for the house's own people, who are not invited. */
function EventReading({ eventId, taking, onAskAgain }: {
  readonly eventId: string | null;
  readonly taking: TakingUp | null;
  readonly onAskAgain: () => void;
}): React.ReactElement {
  const result = useClientEventSchedule(eventId);
  const clientSide = taking !== null;
  const data = result.data;
  // The reading of the schedule that a refusal has since taken from this
  // person: its rooms, times and layouts go off the page with the messages,
  // and only a new reading brings the event back. The house's own people read
  // the schedule by their role, not by a link, so it stays with them.
  const [withdrawn, setWithdrawn] = useState<ClientEventSchedule | null>(null);
  const onWithdrawn = useCallback((): void => { setWithdrawn(data); }, [data]);
  const hidden = clientSide && data !== null && withdrawn === data;
  if (data === null) return <><h1>Your event</h1>
    {result.status === "loading" ? <LongWaitStatus>{OPENING}</LongWaitStatus>
      : result.status !== "unavailable" ? <ClientEventScheduleState result={result} />
      : clientSide ? <NotRead eventId={eventId} taking={taking} onAskAgain={onAskAgain} />
      // A colleague may have been invited to an event of their own, and opened it with the account they work with.
      : <ClientEventScheduleState result={result} also={WORK_ACCOUNT_AT_THIS_EVENT} otherWay={eventId === null ? undefined : <AnotherAccount eventId={eventId} />} />}
  </>;
  const ended = isEndedEventStatus(data.event.status);
  return <>
    {hidden ? <h1>Your event</h1> : <ClientEventHeading data={data} />}
    {!hidden && ended && <p className="client-event-ended">{NOT_GOING_AHEAD}{clientSide && " If that is not right, ask your contact there."}</p>}
    <button type="button" className="client-event-button" onClick={result.refresh} style={{ marginTop: 20 }}>Refresh schedule</button>
    {!hidden && !ended && <ClientEventPhases data={data} headingLevel={2} />}
    {/* Goal 19 S4: the client asks the house about a slot from here. */}
    <ClientRequests eventId={data.event.id} startsAt={data.event.startsAt} slots={data.slots} timeZone={data.venue.timezone} ended={ended} onWithdrawn={onWithdrawn} />
    {!hidden && <section className="client-event-layouts" aria-label="Your saved layouts"><h2>Your saved layouts</h2>
      {data.layouts.length === 0 ? <p className="client-event-empty">{clientSide
        ? "None of your saved layouts is linked to this event. You find them all under “All your events”."
        : "No saved layout is linked to this event."}</p>
        : <ul>{data.layouts.map((layout) => <li key={layout.id}><Link className="client-event-button" to={`/plan/${encodeURIComponent(layout.id)}?eventId=${encodeURIComponent(data.event.id)}`}>
          <strong>{layout.name}</strong><small>{layout.space.name} · Open layout</small>
        </Link></li>)}</ul>}
    </section>}
  </>;
}
