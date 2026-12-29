import { useId, type ReactElement } from "react";
import type { ScheduleStanding } from "@omnitwin/types";
import { useVenueToday } from "../../../hooks/use-venue-today.js";
import { partLine, standingNotes } from "./standing-format.js";

/**
 * The payments that an accepted proposal agrees, beside what the venue holds:
 * between its deposit and the payments written down. It comes with those
 * payments, in one read and in the answer to each press, so the two change
 * together; a read that failed is said beneath, where it can be tried again.
 */
export function AgreedStanding({ standing, stale }: {
  readonly standing: ScheduleStanding;
  /** The read after it failed: this is what was read before. */
  readonly stale: boolean;
}): ReactElement {
  const headingId = useId();
  const { today } = useVenueToday();
  return (
    <section className="enq-section pr-due" aria-labelledby={headingId} data-testid="agreed-standing">
      <h3 id={headingId}>Agreed payments</h3>
      <ul>
        {standing.parts.map((part, index) => {
          const { what, stands, rest } = partLine(part, { today, recordedByVenue: standing.recordedByVenue });
          return (
            <li key={index}>
              <span className="pr-due__what">{what}</span>{" "}
              <span className="pr-due__stands">{stands !== null && <strong>{stands}</strong>}{stands !== null && rest !== null && ", "}{rest}</span>
            </li>
          );
        })}
      </ul>
      {standingNotes(standing).map((note) => <p key={note}>{note}</p>)}
      {stale && <p>This may be out of date: the payments could not be read again just now.</p>}
    </section>
  );
}
