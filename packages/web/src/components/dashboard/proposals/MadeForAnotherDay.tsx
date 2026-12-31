import { useEffect, useId, useRef, useState, type ReactElement } from "react";
import type { BringAlongInput, ProposalOutOfDate } from "@omnitwin/types";
import { bringDatesAlong, movedAgain } from "../../../api/diary.js";
import type { DeskProposal } from "../../../api/proposals.js";
import { leavesUnknown } from "../../../lib/may-have-landed.js";
import { bringsEnquiry } from "../../../lib/role-capabilities.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { ActivityIndicator } from "../../shared/Activity.js";
import {
  BROUGHT_UNHEARD, bringWords, bringingWords, broughtWords, dayWords, movedAgainWords, notBroughtWords, readsRecordWords, takesDayWords, writtenForWords,
} from "../moved-date-words.js";
import { OutOfDateMark } from "../OutOfDateMark.js";
import { answerConsequence } from "./proposals-desk-format.js";
import type { ProposalFailure, ProposalWork } from "./ProposalPanel.js";

// ---------------------------------------------------------------------------
// A proposal whose sent version is for a day the hall is not held for any more
// (T-948): what it was made for, where the booking stands, and the way on. The
// version its client has stays as it is. A new one takes its day from the deal
// (or the enquiry), so where that still says another day this says so first
// and offers to bring it along, as the Diary did when the booking was moved.
// ---------------------------------------------------------------------------

export interface MadeForAnotherDayProps {
  readonly proposal: DeskProposal;
  readonly working: ProposalWork;
  readonly failure: ProposalFailure | null;
  /** Takes one that is with the client back in hand, with why as its note, so that its next version can be written. */
  readonly onNewVersion: (why: string) => Promise<boolean>;
  /** Goes to where the next version is written. */
  readonly onWrite: () => void;
  /** Dates were brought along, or may have been: what goes by them is read again. */
  readonly onDatesBrought: () => void;
}

interface Pressed {
  readonly working: boolean;
  /** A press nobody answered: the next one may find it done. */
  readonly unheard: boolean;
  readonly said: readonly string[];
  readonly failure: string | null;
}
const NOT_PRESSED: Pressed = { working: false, unheard: false, said: [], failure: null };

/** What one press would bring to the day the hall is held: the one record a new version takes its day from. */
function offerFor(mark: ProposalOutOfDate, mayEnquiry: boolean): { readonly bookingId: string; readonly asked: BringAlongInput } | null {
  const [to] = mark.heldOn;
  const { takesFrom, bookingId, madeFor } = mark;
  // Only a record that still says the day the proposal was made for: another day is somebody's own word.
  if (bookingId === null || to === undefined || takesFrom?.day !== madeFor) return null;
  if (takesFrom.record === "enquiry" && !mayEnquiry) return null;
  const one = [takesFrom.id];
  return { bookingId, asked: { from: madeFor, to, enquiryIds: takesFrom.record === "enquiry" ? one : [], dealIds: takesFrom.record === "deal" ? one : [] } };
}

export function MadeForAnotherDay({ proposal, working, failure, onNewVersion, onWrite, onDatesBrought }: MadeForAnotherDayProps): ReactElement | null {
  const mark = proposal.outOfDate ?? null;
  const questionId = useId();
  const mayEnquiry = useAuthStore((state) => bringsEnquiry(state.user, proposal.venueId));
  const [asking, setAsking] = useState(false);
  const [pressed, setPressed] = useState<Pressed>(NOT_PRESSED);
  const pressRef = useRef(false);
  const saidRef = useRef<HTMLParagraphElement>(null);
  const bringRef = useRef<HTMLButtonElement>(null);
  const openRef = useRef<HTMLButtonElement>(null);

  const withClient = proposal.status === "sent";
  const inHand = proposal.status === "changes_requested";
  const writes = withClient || inHand;
  const version = proposal.sentVersion ?? proposal.currentVersion;
  // Written since, and still to be sent: its own way on is Send to the client, below.
  const written = inHand && proposal.currentVersion > version;
  const offer = mark === null ? null : offerFor(mark, mayEnquiry);
  const takingBack = working === "new-version";

  // The button that brought the dates along goes with its work, so focus goes to what that did.
  const hadFocusRef = useRef(false);
  const offered = offer !== null;
  useEffect(() => {
    if (offered || !hadFocusRef.current) return;
    hadFocusRef.current = false;
    if (document.activeElement === null || document.activeElement === document.body) saidRef.current?.focus();
  }, [offered]);

  const bring = (): void => {
    if (offer === null || pressRef.current) return;
    const { bookingId, asked } = offer;
    pressRef.current = true;
    setPressed((before) => ({ ...before, working: true, said: [], failure: null }));
    const settle = (next: Pressed): void => {
      pressRef.current = false;
      hadFocusRef.current = document.activeElement === bringRef.current;
      setPressed(next);
    };
    bringDatesAlong(bookingId, asked).then((answer) => {
      settle({ ...NOT_PRESSED, said: broughtWords(answer, asked) });
      onDatesBrought();
    }, (caught: unknown) => {
      const now = movedAgain(caught);
      const unheard = now === null && leavesUnknown(caught, pressed.unheard);
      settle({ ...NOT_PRESSED, unheard, failure: now !== null ? movedAgainWords(now.day, asked) : unheard ? BROUGHT_UNHEARD : notBroughtWords(caught) });
      if (now !== null || unheard) onDatesBrought();
    });
  };

  const start = (): void => {
    if (mark === null) return;
    void onNewVersion(writtenForWords(mark)).then((done) => {
      if (!done) return;
      setAsking(false);
      onWrite();
    });
  };

  // Read off its deal, a version is for the new day once that has come along: the mark goes, and what was done stays said.
  if (mark === null && pressed.said.length === 0) return null;
  // Found done when it was read again: that nobody answered is of no use any more.
  const bringFailure = pressed.unheard && offer === null ? null : pressed.failure;
  const takes = mark === null ? null : takesDayWords(mark, writes);
  const reads = mark !== null && offer !== null && mark.readsIt && proposal.linkOpen ? readsRecordWords(proposal, offer.asked) : null;
  return (
    <section className="enq-section pr-day" aria-label="The day it was made for" data-testid="made-for-another-day">
      <OutOfDateMark mark={mark} />
      {takes !== null && <p className="enq-next__hint" data-testid="takes-day">{takes}</p>}
      {reads !== null && <p className="enq-next__hint" data-testid="reads-record">{reads}</p>}
      {offer !== null && (
        <div className="enq-actions">
          <button type="button" className="enq-quiet" data-testid="bring-record" ref={bringRef} aria-disabled={pressed.working} aria-busy={pressed.working} onClick={bring}>
            {pressed.working && <ActivityIndicator size={18} />}
            {pressed.working ? bringingWords(offer.asked) : bringWords(offer.asked)}
          </button>
        </div>
      )}
      <p className="enq-next__hint pr-day__said" role="status" tabIndex={-1} ref={saidRef} data-testid="dates-brought">{pressed.said.join(" ")}</p>
      {bringFailure !== null && <p className="enq-confirm__error" role="alert">{bringFailure}</p>}

      {mark !== null && written && (
        <p className="enq-next__hint" data-testid="written-not-sent">
          Version {String(proposal.currentVersion)} is written and not sent yet. This goes once a version for {dayWords(mark.heldOn[0] ?? mark.madeFor, [mark.madeFor])} has been sent.
        </p>
      )}
      {mark !== null && inHand && !written && (
        <div className="enq-actions">
          <button type="button" className="enq-quiet" data-testid="write-new-version" onClick={onWrite}>Write a new version</button>
        </div>
      )}
      {mark !== null && withClient && (
        <div className="enq-actions">
          <button type="button" className="enq-quiet" data-testid="write-new-version" ref={openRef} aria-expanded={asking} disabled={working !== null}
            onClick={() => { setAsking((open) => !open); }}>
            Write a new version…
          </button>
        </div>
      )}
      {mark !== null && withClient && asking && (
        <div className="enq-confirm" data-tone="review" role="group" aria-labelledby={questionId} data-testid="new-version-confirm">
          <p id={questionId} className="enq-confirm__question">Start version {String(proposal.currentVersion + 1)} of this proposal?</p>
          <p className="enq-next__hint">The proposal is marked as changes asked for. {answerConsequence("changes_requested", version, proposal.opportunityId !== null)}</p>
          <div className="enq-actions">
            <button type="button" className="enq-cta" data-testid="new-version-start" disabled={working !== null} aria-busy={takingBack} onClick={start}>
              {takingBack && <ActivityIndicator size={18} />}
              {takingBack ? `Starting version ${String(proposal.currentVersion + 1)}…` : `Start version ${String(proposal.currentVersion + 1)}`}
            </button>
            <button type="button" className="enq-quiet" disabled={working !== null} onClick={() => { setAsking(false); openRef.current?.focus(); }}>Not yet</button>
          </div>
        </div>
      )}
      {failure?.where === "day" && <p className="enq-confirm__error" role="alert">{failure.message}</p>}
    </section>
  );
}
