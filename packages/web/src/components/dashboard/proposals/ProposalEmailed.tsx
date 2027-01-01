import { useRef, type ReactElement, type RefObject } from "react";
import { PROPOSAL_EMAILS_READ, type ProposalEmail, type ProposalEmails } from "@omnitwin/types";
import type { DeskProposal } from "../../../api/proposals.js";
import { ActivityIndicator } from "../../shared/Activity.js";
import { earlierLetterSaid, letterSaid, testVenueWentSaid, unansweredSaid } from "./proposal-email-said.js";
import { isItsLetter, isUnanswered, pressFor, type ProposalPress } from "./proposal-press.js";
import { useFocusKept } from "./use-focus-kept.js";
import type { ProposalEmailing } from "./use-proposal-emailing.js";
import "./ProposalLetter.css";

// ---------------------------------------------------------------------------
// What became of the proposal's letters, where a link stands once it is made:
// the latest one, and no more than is known of it, with the same letter to
// send again where it did not go; and the ones before it, a line each.
// ---------------------------------------------------------------------------

/** One that did not go is no news once the proposal has been sent since, by another letter or a link. */
function overtaken(letter: ProposalEmail, proposal: DeskProposal): boolean {
  const sentAt = proposal.lastSentAt ?? null;
  return letter.email.state === "not_sent" && sentAt !== null && Date.parse(sentAt) > Date.parse(letter.writtenAt);
}

/** The latest letter to speak of, and those before it, newest first. */
export function lettersSaid({ emails }: ProposalEmails, proposal: DeskProposal): { readonly latest: ProposalEmail | null; readonly earlier: readonly ProposalEmail[] } {
  const latest = emails[0] ?? null;
  return latest === null || overtaken(latest, proposal) ? { latest: null, earlier: emails } : { latest, earlier: emails.slice(1) };
}

/** Whether what the panel says of the link's openings would only say the latest letter's over again, to the minute it is told in. */
export function saysOpening(known: ProposalEmails | null, proposal: DeskProposal): boolean {
  const latest = known === null ? null : lettersSaid(known, proposal).latest;
  if (latest?.email.state !== "sent") return false;
  const minute = (at: string): number => Math.floor(Date.parse(at) / 60_000);
  return proposal.linkOpenedAt === null || (latest.openedAt !== null && minute(proposal.linkOpenedAt) === minute(latest.openedAt));
}

/** What "Send it again" sends: the same letter, to the same address. "ask" where what would go has changed since, and is to
 *  be read first; null where the API would not send it again, or where a second press could make it two. */
export function sentAgain(letter: ProposalEmail, { sending, ...read }: ProposalEmails, kept: ProposalPress | null, newKey: () => string): ProposalPress | "ask" | null {
  if (sending.refusal !== null || !letter.email.canSendAgain) return null;
  const mine = kept !== null && kept.earlier?.emailId === letter.id ? kept : null;
  // Nobody can tell whether it went: only the press that made it can send it again and be the same letter.
  if (letter.email.state === "unknown" && mine === null) return null;
  const same = letter.version === sending.version && (mine === null ? letter.to === sending.to : mine.to === sending.to);
  if (!same) return letter.email.state === "unknown" ? null : "ask";
  return pressFor({ sending, ...read }, mine, newKey);
}

/** What "Send it again" would send now: the letter whose answer was lost, or "ask" where another would go in its place; else
 *  the latest one where it may go again. */
function pressAgain({ known, kept }: ProposalEmailing, proposal: DeskProposal): ProposalPress | "ask" | null {
  if (known === null) return null;
  const newKey = (): string => crypto.randomUUID();
  if (kept !== null && isUnanswered(kept) && known.sending.refusal === null) {
    return isItsLetter(kept, known.sending) ? pressFor(known, kept, newKey) : "ask";
  }
  const { latest } = lettersSaid(known, proposal);
  return latest === null ? null : sentAgain(latest, known, kept, newKey);
}

/** Whether the step to take is about the letter before: it can go again, it is on its way, or nobody can tell whether it
 *  went. Another letter is possible then, and not what the page leads to. */
export function letterComesFirst(emailing: ProposalEmailing, proposal: DeskProposal): boolean {
  const { known, kept } = emailing;
  if (isUnanswered(kept)) return true;
  const state = known === null ? null : lettersSaid(known, proposal).latest?.email.state ?? null;
  return state === "going" || state === "unknown" || (state === "not_sent" && pressAgain(emailing, proposal) !== null);
}

export function ProposalEmailed({ proposal, emailing, asking, busy, nowMs, headingRef, onAsk }: {
  readonly proposal: DeskProposal;
  readonly emailing: ProposalEmailing;
  /** The question that sends it is open: what is to be done is said there. */
  readonly asking: boolean;
  readonly busy: boolean;
  readonly nowMs: number;
  /** The proposal's name: where the keyboard goes when the button it was on has gone. */
  readonly headingRef: RefObject<HTMLHeadingElement>;
  /** Opens that question. */
  readonly onAsk: (open: boolean) => void;
}): ReactElement {
  const rootRef = useRef<HTMLDivElement>(null);
  useFocusKept(rootRef, () => { headingRef.current?.focus({ preventScroll: true }); });
  const { known, kept, phase, viewer, send } = emailing;
  const sending = phase === "sending";
  const { latest, earlier } = known === null ? { latest: null, earlier: [] } : lettersSaid(known, proposal);
  const unanswered = kept !== null && isUnanswered(kept) && !asking && !sending ? unansweredSaid(kept, known?.sending ?? null) : null;
  const again = latest === null || known === null ? null : sentAgain(latest, known, kept, () => crypto.randomUUID());
  const press = pressAgain(emailing, proposal);
  const state = latest?.email.state ?? null;
  // At a test venue a letter goes to the venue's own address: until its email is begun, the address it names is the client's.
  const testVenue = known !== null && known.sending.testVenue && latest !== null;
  const line = testVenue && state === "going" ? { ...latest, to: null } : latest;
  const toItself = testVenue && state === "sent" && latest.to !== known.sending.to;
  const capped = known !== null && known.emails.length >= PROPOSAL_EMAILS_READ;
  return (
    <div ref={rootRef} className="pr-emailed" data-testid="proposal-emailed">
      {/* Always here, so that what comes to stand in it is heard. */}
      <div role="status">
        {line !== null && known !== null && !(sending && kept?.earlier?.emailId === line.id) && (
          <p data-tone={state === "not_sent" || state === "unknown" ? "alarm" : undefined}>
            {state === "going" && <ActivityIndicator size={18} />}
            {letterSaid(line, known.status, again !== null, nowMs)}{toItself && ` ${testVenueWentSaid}`}
          </p>
        )}
        {unanswered !== null && <p data-tone="alarm">{unanswered}</p>}
      </div>
      {!asking && (sending || press !== null) && (
        <button type="button" className="enq-cta" data-testid="email-again" aria-disabled={busy} aria-busy={sending} onClick={() => {
          if (busy || press === null) return;
          if (press === "ask") onAsk(true);
          else send(press);
        }}>
          {sending && <ActivityIndicator size={18} />}
          {sending ? "Sending the email…" : unanswered !== null && press === "ask" ? "Read the letter" : "Send it again"}
        </button>
      )}
      {earlier.length > 0 && (
        <details className="pr-emailed__earlier">
          <summary>{capped ? `The last ${String(earlier.length)} earlier emails` : earlier.length === 1 ? "1 earlier email" : `${String(earlier.length)} earlier emails`}</summary>
          <ul>{earlier.map((letter) => <li key={letter.id}>{earlierLetterSaid(letter, viewer.id, nowMs)}</li>)}</ul>
        </details>
      )}
    </div>
  );
}
