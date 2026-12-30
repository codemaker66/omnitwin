import { useCallback, useEffect, useState, type ReactElement } from "react";
import type { EventClient } from "@omnitwin/types";
import { ActivityStatus } from "../shared/Activity.js";
import { useSlotRequests } from "./requests-context.js";

// ---------------------------------------------------------------------------
// Whose request it is, when somebody at the venue writes down what a client
// asked for by phone. It goes into that client's own conversation, so it can
// only be for somebody whose account is linked to the event: with one there is
// nothing to choose, with several nobody is guessed at, and with none it is
// said that no client would see it, and the same words can go to the team.
// ---------------------------------------------------------------------------

export type BookingClients =
  | { readonly status: "reading" }
  | { readonly status: "unread" }
  | { readonly status: "read"; readonly clients: readonly EventClient[] };

/** The clients of a booking's event, read when a request is written for one of
 *  them, and again on the second thing this returns. */
export function useBookingClients(wanted: boolean, bookingId: string): readonly [BookingClients, () => void] {
  const { clientsOf } = useSlotRequests();
  const [read, setRead] = useState<BookingClients>({ status: "reading" });
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    if (!wanted) return undefined;
    let here = true;
    setRead({ status: "reading" });
    clientsOf(bookingId).then(
      (clients) => { if (here) setRead({ status: "read", clients }); },
      () => { if (here) setRead({ status: "unread" }); },
    );
    return () => { here = false; };
  }, [wanted, bookingId, clientsOf, turn]);
  return [read, useCallback(() => { setTurn((times) => times + 1); }, [])];
}

/** Who it is for: whoever was chosen, or the event's only client. */
export function whoAsked(chosen: EventClient | null, read: BookingClients): EventClient | null {
  if (chosen !== null) return chosen;
  return read.status === "read" && read.clients.length === 1 ? read.clients[0] ?? null : null;
}

/** Why a press sent nothing, when nobody is named yet. */
export function whyNobodyIsNamed(read: BookingClients): string {
  if (read.status === "reading") return "Nothing was sent yet: this event’s client is still being read.";
  if (read.status === "unread") return "Nothing was sent: who this event’s client is could not be read.";
  return read.clients.length === 0
    ? "Nothing was sent: no client has an account on this event."
    : "Nothing was sent: choose who asked first.";
}

export function WhoAsked({ read, chosen, onChoose, onReadAgain, onForTheTeam }: {
  readonly read: BookingClients;
  readonly chosen: EventClient | null;
  readonly onChoose: (client: EventClient) => void;
  readonly onReadAgain: () => void;
  readonly onForTheTeam: () => void;
}): ReactElement {
  const clients = read.status === "read" ? read.clients : [];
  // Somebody chosen before stays named, also when their link has gone since:
  // a send whose answer was lost is then sent again as it was.
  const people = chosen === null || clients.some((client) => client.id === chosen.id) ? clients : [chosen, ...clients];
  const [only] = people;

  return (
    <div className="vv-request-asker">
      {people.length > 1 ? (
        <fieldset className="vv-request-choices">
          <legend>Who asked, by phone?</legend>
          {people.map((client) => (
            <button
              key={client.id}
              type="button"
              className="vv-request-choice"
              aria-pressed={chosen?.id === client.id}
              onClick={() => { onChoose(client); }}
            >
              {client.name}
            </button>
          ))}
        </fieldset>
      ) : only !== undefined ? (
        <p className="vv-request-asked-by">{only.name} asked by phone.</p>
      ) : null}

      {read.status === "reading" && chosen === null && <ActivityStatus>Reading who this event’s client is…</ActivityStatus>}
      {read.status === "unread" && (
        <p className="vv-request-unread">
          {chosen === null ? "Who this event’s client is could not be read." : "Who else is linked to this event could not be read."}{" "}
          <button type="button" className="vv-request-more" onClick={onReadAgain}>Try again</button>
        </p>
      )}
      {read.status === "read" && clients.length === 0 && (
        <p className="vv-request-unread">
          No client has an account on this event now, so none of them would see this.{" "}
          <button type="button" className="vv-request-more" onClick={onForTheTeam}>Write it down for the team instead</button>
        </p>
      )}
    </div>
  );
}
