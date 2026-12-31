import type { ReactElement } from "react";
import type { ContractDocument, Schedule } from "@omnitwin/types";
import type { StandingAcceptance } from "./proposal-document-format.js";
import { OF_CLIENT, acceptedAsOf, paymentLines, paymentNotes, type EventDay, type PaymentsAsOf, type Voice } from "./schedule-words.js";

/** When a quote is to be paid, straight under its total. */
export function SchedulePayments({ schedule, eventDay, currency, asOf, voice, heading: Heading, className }: {
  readonly schedule: Schedule;
  readonly eventDay: EventDay;
  readonly currency: string;
  readonly asOf: PaymentsAsOf;
  readonly voice: Voice;
  readonly heading: "h3" | "h4";
  readonly className: string;
}): ReactElement {
  return (
    <div className={className} data-testid="schedule-payments">
      <Heading>Payments</Heading>
      <ul>
        {paymentLines(schedule, eventDay, currency, voice).map(({ what, amount }, index) => <li key={index}><span>{what}</span> <span>{amount}</span></li>)}
      </ul>
      {paymentNotes(schedule, eventDay, asOf, voice).map((note) => <p key={note}>{note}</p>)}
    </div>
  );
}

/** The payments among an agreement's facts, after its price: the same to the
 *  client and to the venue. Nothing where it has none. An agreement keeps the
 *  day it was prepared on and not the day of the yes, which can be weeks before:
 *  that comes from whoever knows the acceptance. */
export function AgreedPayments({ document, eventDay, acceptance, listClass }: {
  readonly document: ContractDocument;
  readonly eventDay: EventDay;
  readonly acceptance: StandingAcceptance | null;
  readonly listClass: string;
}): ReactElement | null {
  const { schedule, quote } = document;
  if (schedule === undefined || quote === null) return null;
  return (
    <div data-testid="agreed-payments">
      <dt>Payments</dt>
      <dd>
        <ul className={listClass}>
          {paymentLines(schedule, eventDay, quote.currency, OF_CLIENT).map(({ what, amount }, index) => <li key={index}>{what}: {amount}</li>)}
        </ul>
        {paymentNotes(schedule, eventDay, acceptedAsOf(acceptance, document.proposal.version), OF_CLIENT).map((note) => <p key={note}>{note}</p>)}
      </dd>
    </div>
  );
}
