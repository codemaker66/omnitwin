import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent, type ReactElement, type ReactNode, type RefObject } from "react";
import { PROPOSAL_LETTER_BUTTON, type ProposalEmails, type ProposalLetterText } from "@omnitwin/types";
import { getProposalEmails, otherRelease } from "../../../api/proposal-emails.js";
import type { DeskProposal, StaffProposalVersion } from "../../../api/proposals.js";
import { ActivityIndicator, ActivityStatus } from "../../shared/Activity.js";
import { LongWords } from "../enquiries/LongWords.js";
import { emailConsequence, emailQuestion, goesToSaid, letterUnreadSaid, stoppedSaid, unansweredSaid } from "./proposal-email-said.js";
import { isItsLetter, isUnanswered, pressFor } from "./proposal-press.js";
import { useFocusKept } from "./use-focus-kept.js";
import type { ProposalWork } from "./ProposalPanel.js";
import type { ProposalEmailing } from "./use-proposal-emailing.js";
import "../enquiries/EnquiryReplyComposer.css";
import "./ProposalLetter.css";

// ---------------------------------------------------------------------------
// "Send version 2 to Fiona Baird?": the letter as it will go, read only, and
// one press that sends it from the venue's own address.
//
// The letter is read as the question opens and stands still while it is read
// by the person, so a press gives back exactly what they saw. What has changed
// by then is said by the API's refusal, here in the open question, and the
// letter is read again: nothing goes until they press once more. Where it
// cannot be sent from here, the reason stands in the question that makes a
// link. The letter's own link is in nothing this page is told.
// ---------------------------------------------------------------------------

/** A read this slow is no reason to keep somebody from making a link. */
const READ_SLOW_MS = 4_000;

type LetterRead =
  | { readonly status: "reading" }
  | { readonly status: "read"; readonly value: ProposalEmails }
  /** The API is of another release: the desk is what it was. */
  | { readonly status: "behind" }
  | { readonly status: "failed"; readonly says: string };

const READING: LetterRead = { status: "reading" };

interface LetterProps {
  readonly proposal: DeskProposal;
  readonly emailing: ProposalEmailing;
  /** A link can be made of it as it stands. */
  readonly canLink: boolean;
  readonly latest: StaffProposalVersion | null;
  /** Words being written below are in no version yet. */
  readonly unsaved: boolean;
  /** Something is on its way on this proposal, and nothing else is taken meanwhile. */
  readonly busy: boolean;
  readonly working: ProposalWork;
  readonly nowMs: number;
  /** The proposal's name: where the keyboard goes when the question goes with it. */
  readonly headingRef: RefObject<HTMLHeadingElement>;
  /** Opens the question, or puts it away. */
  readonly onAsk: (open: boolean) => void;
  readonly onMakeLink: () => void;
  readonly onOpenDeal: ((opportunityId: string) => void) | null;
  /** What the client will read at a glance, beside the question. */
  readonly glance: ReactNode;
  /** The question that makes a link. */
  readonly children: ReactNode;
}

/** The letter's words, its button marked among them. The last paragraph that says so is the button: a message can say it too. */
function LetterWords({ letter }: { readonly letter: ProposalLetterText }): ReactElement {
  const at = letter.paragraphs.lastIndexOf(PROPOSAL_LETTER_BUTTON);
  const words = [letter.subject, ...letter.paragraphs].join("\n\n");
  const [before, after] = [letter.paragraphs.slice(0, at), letter.paragraphs.slice(at + 1)];
  return (
    <LongWords words={words} className="enq-timeline__letter" whose="the letter" startsWhole>
      {at < 0 ? words : (
        <>
          {[letter.subject, ...before].map((paragraph) => `${paragraph}\n\n`).join("")}
          <span className="pr-letter__button">{PROPOSAL_LETTER_BUTTON}</span><span className="pr-letter__mark">(a button)</span>
          {after.map((paragraph) => `\n\n${paragraph}`).join("")}
        </>
      )}
    </LongWords>
  );
}

/** Reads the letter as the question opens; again when what stopped a press says that it has changed; and when it is asked for.
 *  What one reading found is never shown for the next. */
function useLetter(id: string, { kept, phase, take }: ProposalEmailing): { readonly read: LetterRead; readonly slow: boolean; readonly again: () => void } {
  const stopped = kept?.stopped ?? null;
  const changed = stopped !== null && (stopped.kind !== "said" || stopped.readAgain) ? stopped : null;
  const [reading, setReading] = useState({ turn: 0, stop: changed });
  if (changed !== null && changed !== reading.stop) setReading({ turn: reading.turn + 1, stop: changed });
  const { turn } = reading;
  const [found, setFound] = useState<{ readonly turn: number; readonly read: LetterRead } | null>(null);
  const [slowTurn, setSlowTurn] = useState<number | null>(null);
  // Opened over a press on its way: the letter is read once that has ended.
  const [waits, setWaits] = useState(phase === "sending");
  useEffect(() => { if (phase !== "sending") setWaits(false); }, [phase]);
  useEffect(() => {
    if (waits) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => { setSlowTurn(turn); }, READ_SLOW_MS);
    const find = (read: LetterRead): void => {
      window.clearTimeout(timer);
      if (!controller.signal.aborted) setFound({ turn, read });
    };
    getProposalEmails(id, controller.signal).then(
      (value) => {
        find({ status: "read", value });
        if (!controller.signal.aborted) take(value);
      },
      (error: unknown) => { find(otherRelease(error) ? { status: "behind" } : { status: "failed", says: letterUnreadSaid(error) }); },
    );
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [id, turn, waits, take]);
  return {
    read: found?.turn === turn ? found.read : READING, slow: slowTurn === turn,
    again: useCallback((): void => { setReading((last) => ({ ...last, turn: last.turn + 1 })); }, []),
  };
}

/** The question that sends it by email while `asking`; otherwise the panel's own question, as it is. */
export function ProposalLetter({ asking, ...letter }: LetterProps & { readonly asking: boolean }): ReactElement {
  const { emailing: { phase, letGo }, onAsk } = letter;
  // A press that was answered closes its question. One that was stopped, or never answered, leaves it open.
  const lastPhase = useRef(phase);
  useEffect(() => {
    if (lastPhase.current === phase) return;
    lastPhase.current = phase;
    if (phase !== "sending") onAsk(phase === "asked");
  }, [phase, onAsk]);
  // Put away by the person, what stopped the press is put away with it.
  const wasAsking = useRef(asking);
  useEffect(() => {
    if (wasAsking.current && !asking && phase === "asked") letGo();
    wasAsking.current = asking;
  }, [asking, phase, letGo]);
  return asking ? <OpenLetter {...letter} /> : <>{letter.children}</>;
}

function OpenLetter({
  proposal, emailing, canLink, latest, unsaved, busy, working, nowMs, headingRef, onAsk, onMakeLink, onOpenDeal, glance, children,
}: LetterProps): ReactElement {
  const ids = { question: useId(), goes: useId() };
  const rootRef = useRef<HTMLDivElement>(null);
  // Once a link is made of it, the keyboard goes to copying that (ProposalPanel).
  const lastWork = useRef(working);
  useEffect(() => { if (working !== null) lastWork.current = working; }, [working]);
  useFocusKept(rootRef, () => { rootRef.current?.focus({ preventScroll: true }); }, () => {
    if (lastWork.current !== "link") headingRef.current?.focus({ preventScroll: true });
  });
  const { read, slow, again } = useLetter(proposal.id, emailing);
  const { known, kept, phase, viewer, send } = emailing;
  const sending = phase === "sending";
  const deal = proposal.opportunityId;
  const letter = read.status === "read" ? read.value : null;
  const refusal = letter?.sending.refusal ?? null;
  const stopped = sending ? null : kept?.stopped ?? null;
  const version = letter?.sending.version ?? null;
  /** The press that no answer came to; and whether the letter shown is that one, to be sent again. */
  const lost = kept !== null && isUnanswered(kept) ? kept : null;
  const itsLetter = lost !== null && letter !== null && isItsLetter(lost, letter.sending);
  const says = stopped !== null ? stoppedSaid(stopped, version, viewer.name, nowMs)
    : !sending && lost !== null ? unansweredSaid(lost, letter?.sending ?? known?.sending ?? null) : null;
  const close = (): void => {
    lastWork.current = null;
    onAsk(false);
  };
  const press = (): void => {
    if (busy || letter === null) return;
    const next = pressFor(letter, kept, () => crypto.randomUUID());
    if (next !== null) send(next);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    // Escape puts the question away, not the proposal it stands in.
    if (event.key !== "Escape" || busy) return;
    event.preventDefault();
    close();
  };
  /** Said in the question that is asked: what stopped the last press, or that nobody knows whether it went. */
  const saidHere = says === null ? null : <p className="enq-confirm__error" role="alert" data-testid="email-said">{says}</p>;
  const tryAgain = <button type="button" className="enq-quiet" onClick={again}>Try again</button>;

  /** Why it cannot be sent from here, over the question that makes a link; or alone, where none can be made. */
  const asLink = (why: ReactNode): ReactElement => (
    <div ref={rootRef} className="pr-letter__asked" tabIndex={-1} onKeyDown={onKeyDown}>
      {why !== null && <div className="pr-letter__why">{why}{!canLink && <button type="button" className="enq-quiet" onClick={close}>Leave it</button>}</div>}
      {children}
    </div>
  );
  if (!sending && read.status === "behind") return asLink(saidHere);
  if (!sending && read.status === "failed") {
    return asLink(<>{saidHere}<p role="alert">{read.says}</p>{tryAgain}</>);
  }
  if (!sending && refusal !== null) {
    return asLink(
      <>
        {/* A press that was refused says the same in its own words. */}
        {says === null || !says.startsWith(refusal.error) ? <>{saidHere}<p data-testid="email-refusal">{refusal.error}</p></> : saidHere}
        {refusal.code === "NO_ADDRESS" && deal !== null && onOpenDeal !== null && (
          <button type="button" className="enq-quiet" onClick={() => { onOpenDeal(deal); }}>Open the deal to add it</button>
        )}
      </>,
    );
  }

  // Where one is written is below, while the next version can be.
  const noMessage = letter !== null && latest?.version === version && (proposal.status === "draft" || proposal.status === "changes_requested") && (latest.payload.clientMessage ?? "").trim() === "";
  const since = stopped?.kind === "since";
  const notYet = <button type="button" className="enq-quiet" disabled={busy} onClick={close}>Not yet</button>;
  const makingLink = working === "link";
  const linkInstead = canLink && (
    <button type="button" className="enq-quiet" data-testid="link-instead" disabled={busy} aria-busy={makingLink} onClick={onMakeLink}>
      {makingLink && <ActivityIndicator size={18} />}
      {makingLink ? "Making the link…" : "Make a link instead"}
    </button>
  );
  const linkDoes = `${proposal.status === "sent" ? "With a new link, nothing" : "Making the link marks the proposal Sent. Nothing"} is emailed; you send the link.`;
  const question = letter !== null ? emailQuestion(letter.sending) : `Send version ${String(proposal.currentVersion)} to ${proposal.clientName ?? "the client"}?`;
  return (
    <div ref={rootRef} className="enq-confirm pr-letter pr-letter__asked" tabIndex={-1} data-tone="review" role="group" aria-labelledby={ids.question} data-testid="email-question" onKeyDown={onKeyDown}>
      <p id={ids.question} className="enq-confirm__question">{question}</p>
      {glance}
      <p className="vv-sr-only" role="status">{letter !== null && !sending && `The letter is ready. ${goesToSaid(letter.sending)}`}</p>
      {saidHere}
      {letter === null ? (
        <>
          <ActivityStatus>{sending ? "Sending the email…" : "Reading the letter…"}</ActivityStatus>
          {!sending && <div className="enq-actions">{slow && linkInstead}{notYet}</div>}
          {!sending && slow && canLink && <p className="enq-next__hint">{linkDoes}</p>}
        </>
      ) : (
        <>
          <p id={ids.goes} className="pr-letter__goes">{goesToSaid(letter.sending)}</p>
          {letter.sending.letter !== null && <div className="pr-letter__sheet"><LetterWords letter={letter.sending.letter} /></div>}
          {noMessage && (
            <p className="enq-next__hint" data-testid="letter-no-message">
              This version has no message of your own. Write one in the message to the client, below: it goes with the next version.
            </p>
          )}
          {unsaved && (
            <p className="enq-next__hint pr-unsaved" data-testid="send-unsaved">
              What you are writing below is not saved, so it does not go with this letter. To send it, save it as version {String(proposal.currentVersion + 1)} first.
            </p>
          )}
          <p className="enq-next__hint" data-testid="email-consequence">{emailConsequence(proposal)}</p>
          {since ? (
            <div className="enq-actions">
              <button type="button" className="enq-cta" onClick={close}>Leave it</button>
              <button type="button" className="enq-quiet" aria-disabled={busy} onClick={press}>Send another</button>
            </div>
          ) : (
            <>
              <div className="enq-actions">
                <button type="button" className="enq-cta" data-testid="email-send" aria-disabled={busy} aria-busy={sending} aria-describedby={ids.goes} onClick={press}>
                  {sending && <ActivityIndicator size={18} />}
                  {sending ? "Sending the email…" : itsLetter ? "Send it again" : "Send it by email"}
                </button>
                {linkInstead}
                {notYet}
              </div>
              {canLink && <p className="enq-next__hint" data-testid="link-does">{linkDoes}</p>}
            </>
          )}
        </>
      )}
    </div>
  );
}
