import type { ReactElement } from "react";
import { Link } from "react-router-dom";
import { Check, Minus } from "lucide-react";
import { whatIsMissing, type CalendarBookingEntry } from "@omnitwin/types";
import { ActivityStatus } from "../../../components/shared/Activity.js";
import { confirmationWords, factLines, wereTold, whoIsTold } from "../../../lib/confirm-words.js";
import { BOARD_COPY } from "../board-copy.js";
import type { ReadinessReading } from "../hooks/useBookingReadiness.js";
import { formatInlineDay } from "../lib/board-time.js";

// ---------------------------------------------------------------------------
// What a booking has on record of what its venue asks for before it is
// confirmed, and what a confirmed one was confirmed on (T-1116). It stands under
// the next step, so that the buttons never move when the answer arrives.
//
// Each fact says in words whether it is there; its mark and its colour only
// repeat it. A venue with no rule shows nothing of this, unless a booking was
// confirmed by one that has since been turned off.
// ---------------------------------------------------------------------------

export interface ConfirmFactsProps {
  readonly booking: CalendarBookingEntry;
  readonly recorded: ReadinessReading;
  /** The venue has a rule, as the board was told. */
  readonly ruleSet: boolean;
  /** Whether this person confirms bookings: staff and administrators. */
  readonly confirms: boolean;
  /** Whether this person can open a proposal: the commercial team. */
  readonly opensProposals: boolean;
  readonly nowMs: number;
  /** The id of the line that says how it stands, for the Confirm button. */
  readonly standingId: string;
}

function capital(words: string): string {
  return `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
}

export function ConfirmFacts({ booking, recorded, ruleSet, confirms, opensProposals, nowMs, standingId }: ConfirmFactsProps): ReactElement | null {
  const copy = BOARD_COPY.confirming;
  const { readiness, reading, failed, readAgain } = recorded;
  const sayDay = (instant: string): string => formatInlineDay(Date.parse(instant), nowMs);

  if (booking.kind === "ink") {
    if (readiness === null && ruleSet && reading) return <div className="diary-confirm-facts"><ActivityStatus>{copy.reading}</ActivityStatus></div>;
    if (readiness === null || readiness.confirmations.length === 0) return null;
    return (
      <section className="diary-confirm-facts" aria-label={copy.confirmedTitle}>
        <h3 className="diary-checks-title">{copy.confirmedTitle}</h3>
        {readiness.confirmations.map((confirmation) => (
          <p key={confirmation.id} className="diary-confirm-line">
            {confirmationWords(confirmation, sayDay)}{confirmation.told === 0 ? "" : ` ${wereTold(confirmation.told, [])}`}
          </p>
        ))}
      </section>
    );
  }

  if (!ruleSet || booking.status !== "active" || (booking.kind !== "hold" && booking.kind !== "prospect")) return null;
  if (readiness === null) {
    return (
      <div className="diary-confirm-facts">
        {failed ? <>
          <p className="diary-confirm-line" role="status">{copy.unread}</p>
          <button type="button" className="diary-button" onClick={readAgain}>{copy.readAgain}</button>
        </> : <ActivityStatus>{copy.reading}</ActivityStatus>}
      </div>
    );
  }
  const { rule } = readiness;
  // The rule was turned off since the board was read: nothing is asked for.
  if (rule === null) return null;
  const proposalHref = readiness.proposalId === null
    ? "/dashboard?view=proposals" : `/dashboard?view=proposals&proposal=${encodeURIComponent(readiness.proposalId)}`;
  return (
    <section className="diary-confirm-facts" aria-label={copy.title}>
      <h3 className="diary-checks-title">{copy.title}</h3>
      {readiness.unknown === null ? (
        <ul className="diary-confirm-list">
          {factLines(rule, readiness.basis, sayDay).map(({ fact, met, words }) => (
            <li key={fact} className={met ? "is-met" : "is-missing"} data-fact={fact}>
              {met ? <Check size={14} aria-hidden="true" /> : <Minus size={14} aria-hidden="true" />}
              <span>{words}</span>
            </li>
          ))}
        </ul>
      ) : <p className="diary-confirm-line">{capital(whatIsMissing(rule, readiness))}.</p>}
      <p className="diary-confirm-line is-standing" id={standingId}>
        {readiness.ready
          ? confirms ? `${copy.ready} ${whoIsTold(readiness.alsoHeldBy)}` : copy.readyForStaff
          : rule.allowsException ? copy.notReadyReason : copy.notReady}
      </p>
      {readiness.ready || !opensProposals ? null : (
        <Link className="diary-changeover-link" to={proposalHref}>
          {readiness.proposalId === null ? copy.openProposals : copy.openProposal}
        </Link>
      )}
    </section>
  );
}
