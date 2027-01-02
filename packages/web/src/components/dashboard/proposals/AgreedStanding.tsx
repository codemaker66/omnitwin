import { useId, type ReactElement } from "react";
import type { ScheduleStanding } from "@omnitwin/types";
import { partLine, partsReached, standingNotes } from "./standing-format.js";

/**
 * The payments that an accepted proposal agrees, beside what the venue holds:
 * between its deposit and the payments written down. It comes with those
 * payments, in one read and in the answer to each press, so the two change
 * together; a read that failed is said beneath, where it can be tried again.
 * What is due is said for the day it was read for, also on a page left open.
 */
export function AgreedStanding({ standing, onItsWay, stale }: {
  readonly standing: ScheduleStanding;
  /** The client's bank payments that Stripe has yet to confirm, each by its sum (onTheirWay in payment-format.ts). */
  readonly onItsWay: readonly number[];
  /** The read after it failed: this is what was read before. */
  readonly stale: boolean;
}): ReactElement {
  const headingId = useId();
  const reached = partsReached(standing.parts, onItsWay);
  return (
    <section className="enq-section pr-due" aria-labelledby={headingId} data-testid="agreed-standing">
      <h3 id={headingId}>Agreed payments</h3>
      <ul>
        {standing.parts.map((part, index) => {
          const { what, stands, rest } = partLine(part, standing, reached.has(part));
          return (
            <li key={index}>
              <span className="pr-due__what">{what}</span>{" "}
              <span className="pr-due__stands">{stands !== null && <strong>{stands}</strong>}{stands !== null && rest !== null && ", "}{rest}</span>
            </li>
          );
        })}
      </ul>
      {standingNotes(standing, onItsWay).map((note, index) => <p key={index}>{note}</p>)}
      {stale && <p>This may be out of date: the payments could not be read again just now.</p>}
    </section>
  );
}
