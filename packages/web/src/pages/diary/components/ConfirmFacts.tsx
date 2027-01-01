import type { ReactElement } from "react";
import { Link } from "react-router-dom";
import { Check, Minus } from "lucide-react";
import { NO_PROPOSAL_JOINED, whatIsMissing, type Booking, type CalendarBookingEntry } from "@omnitwin/types";
import { ActivityStatus } from "../../../components/shared/Activity.js";
import { capital, closedWords, confirmationWords, factLines, wereTold, whoIsTold } from "../../../lib/confirm-words.js";
import { BOARD_COPY } from "../board-copy.js";
import type { ReadinessReading } from "../hooks/useBookingReadiness.js";
import { formatInlineDay } from "../lib/board-time.js";
import { JoinToEnquiry } from "./JoinToEnquiry.js";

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
  /** The booking as the Diary gave it back, once somebody has said whose it is. */
  readonly onStands: (now: Booking) => void;
  readonly onSaidAfterClosing: (message: string) => void;
}

export function ConfirmFacts({ booking, recorded, ruleSet, confirms, opensProposals, nowMs, standingId, onStands, onSaidAfterClosing }: ConfirmFactsProps): ReactElement | null {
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
  // It stays where it is while what is on record is read again: what a press did, and Undo, are said there.
  const join = confirms ? (
    <JoinToEnquiry key="join" booking={booking} offered={readiness?.unknown === "no_proposal"} enquiry={readiness?.enquiry}
      onStands={onStands} onSaidAfterClosing={onSaidAfterClosing} />
  ) : null;
  if (readiness === null) {
    return (
      <section key={booking.id} className="diary-confirm-facts" aria-label={copy.title}>
        {failed ? <>
          <p className="diary-confirm-line" role="status">{copy.unread}</p>
          <button type="button" className="diary-button" onClick={readAgain}>{copy.readAgain}</button>
        </> : <ActivityStatus>{copy.reading}</ActivityStatus>}
        {join}
      </section>
    );
  }
  const { rule } = readiness;
  // The rule was turned off since the board was read: nothing is asked for.
  if (rule === null) return null;
  const { closedFor } = readiness;
  const notReady = readiness.unknown === "other_day"
    ? rule.allowsException ? copy.notReadyDayReason : copy.notReadyDay
    : rule.allowsException ? copy.notReadyReason : copy.notReady;
  // The rule alone never confirms in a closed room, nor keeps anybody from it: the closure is said whichever way it stands.
  const standing = readiness.ready
    ? confirms ? `${closedFor === undefined ? copy.ready : copy.onRecord} ${whoIsTold(readiness.alsoHeldBy, closedFor)}`
      : closedFor === undefined ? copy.readyForStaff : `${closedWords(closedFor)} ${copy.onRecordForStaff}`
    : `${closedFor === undefined ? "" : `${closedWords(closedFor)} `}${notReady}`;
  const proposalHref = readiness.proposalId === null
    ? "/dashboard?view=proposals" : `/dashboard?view=proposals&proposal=${encodeURIComponent(readiness.proposalId)}`;
  return (
    <section key={booking.id} className="diary-confirm-facts" aria-label={copy.title}>
      <h3 className="diary-checks-title">{copy.title}</h3>
      {readiness.unknown === null ? (
        <ul className="diary-confirm-list">
          {factLines(rule, readiness.basis, sayDay, readiness.depositFor).map(({ fact, met, words }) => (
            <li key={fact} className={met ? "is-met" : "is-missing"} data-fact={fact}>
              {met ? <Check size={14} aria-hidden="true" /> : <Minus size={14} aria-hidden="true" />}
              <span>{words}</span>
            </li>
          ))}
        </ul>
      ) : <p className="diary-confirm-line">{capital(readiness.unknown === "no_proposal" ? NO_PROPOSAL_JOINED : whatIsMissing(rule, readiness))}.</p>}
      {join}
      <p className="diary-confirm-line is-standing" id={standingId}>{standing}</p>
      {readiness.ready || !opensProposals ? null : (
        <Link className="diary-changeover-link" to={proposalHref}>
          {readiness.proposalId === null ? copy.openProposals : copy.openProposal}
        </Link>
      )}
    </section>
  );
}
