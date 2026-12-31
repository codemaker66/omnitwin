import { useEffect, type ReactElement } from "react";
import { Link } from "react-router-dom";
import type { CalendarBookingEntry } from "@omnitwin/types";
import { ActivityStatus } from "../../../components/shared/Activity.js";
import type { ReadinessReading } from "../hooks/useBookingReadiness.js";
import { TELLS_UNREAD, TOLD_UNREAD, clientTold, confirmingTells, enquiryHref } from "../lib/client-told.js";

// ---------------------------------------------------------------------------
// Whom confirming this booking tells, under the button that does it, and once
// it is confirmed what became of the email. Only whoever may confirm it is
// told: the server leaves it out for anybody else. It stands under the
// buttons, so that they never move when the answer arrives.
// ---------------------------------------------------------------------------

/** An email on its way is looked at again after this long. */
const LOOK_AGAIN_MS = 4_000;

export interface BookedClientProps {
  readonly booking: CalendarBookingEntry;
  readonly recorded: ReadinessReading;
  /** What is on record is read for the venue's rule too, which says itself that it is read, or was not. */
  readonly ruleSays: boolean;
  /** The booking can be confirmed from here. */
  readonly offered: boolean;
  /** Whether this person confirms bookings: nobody else is told of its client. */
  readonly confirms: boolean;
  readonly nowMs: number;
  /** The id of the line, for the Confirm button. */
  readonly lineId: string;
}

export function BookedClient({ booking, recorded, ruleSays, offered, confirms, nowMs, lineId }: BookedClientProps): ReactElement | null {
  const { readiness, reading, failed, tellsUnread, readAgain } = recorded;
  const confirmed = booking.kind === "ink";
  const client = readiness?.client;
  const going = confirmed && !tellsUnread && client?.email?.state === "going";
  // After a look that failed as well: the next one may say what became of it.
  useEffect(() => {
    if (!going || reading) return;
    const timer = window.setTimeout(readAgain, LOOK_AGAIN_MS);
    return () => { window.clearTimeout(timer); };
  }, [going, reading, readAgain]);

  if (!confirmed && !offered) return null;
  if (tellsUnread) {
    if (confirmed) {
      return !failed || !confirms ? null : (
        <div className="diary-confirm-facts is-client">
          <p className="diary-confirm-line" role="status">{TOLD_UNREAD}</p>
          <button type="button" className="diary-button" onClick={readAgain}>Read again</button>
        </div>
      );
    }
    const saidThere = ruleSays && readiness === null;
    if (reading) return saidThere ? null : <div className="diary-confirm-facts is-client" id={lineId}><ActivityStatus>Reading whom this tells…</ActivityStatus></div>;
    return failed ? (
      <div className="diary-confirm-facts is-client">
        <p className="diary-confirm-line" id={lineId} role="status">{TELLS_UNREAD}</p>
        {saidThere ? null : <button type="button" className="diary-button" onClick={readAgain}>Read again</button>}
      </div>
    ) : null;
  }
  if (client === undefined) return null;
  if (!confirmed) {
    return (
      <div className="diary-confirm-facts is-client">
        <p className="diary-confirm-line" id={lineId}>{confirmingTells(client)}</p>
        {client.unsent !== null && client.enquiryId !== null ? <Link className="diary-changeover-link" to={enquiryHref(client.enquiryId)}>Open the enquiry</Link> : null}
      </div>
    );
  }
  const told = clientTold(client, nowMs);
  if (told === null) return null;
  return (
    <div className="diary-confirm-facts is-client">
      {told.says === null ? <ActivityStatus>{`The email telling ${client.name ?? "the client"} that they are booked is on its way…`}</ActivityStatus> : null}
      <div role="status">{told.says === null ? null : <p className="diary-confirm-line">{told.says}</p>}</div>
      {told.lacks && client.enquiryId !== null ? (
        <Link className="diary-changeover-link" to={enquiryHref(client.enquiryId)}>{client.email?.canSendAgain === true ? "Send it again from their enquiry" : "Open their enquiry"}</Link>
      ) : null}
    </div>
  );
}
