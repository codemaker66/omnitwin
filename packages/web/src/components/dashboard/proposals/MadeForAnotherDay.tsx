import { useEffect, useId, useRef, useState, type ReactElement } from "react";
import { eachDay, isOnOneOf, needsNewVersion, type BringAlongInput, type ProposalOutOfDate } from "@omnitwin/types";
import { bringDatesAlong, movedAgain } from "../../../api/diary.js";
import type { DeskProposal } from "../../../api/proposals.js";
import { leavesUnknown } from "../../../lib/may-have-landed.js";
import { bringsEnquiry } from "../../../lib/role-capabilities.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { ActivityIndicator } from "../../shared/Activity.js";
import { standingSentence } from "../../proposal/proposal-document-format.js";
import { BringAlongOffer } from "../BringAlongOffer.js";
import {
  BROUGHT_UNHEARD, broughtWords, dayWords, movedAgainWords, notBroughtWords, readsRecordWords, takesDayWords, writtenForWords, type Offer,
} from "../moved-date-words.js";
import { OutOfDateMark } from "../OutOfDateMark.js";
import { answerConsequence } from "./proposals-desk-format.js";
import type { ProposalFailure, ProposalWork } from "./ProposalPanel.js";

// ---------------------------------------------------------------------------
// A proposal whose sent version is for another day than its event now (T-948):
// what it was made for, where the booking stands or what its deal says, and the
// way on. The version its client has stays as it is. A new one takes its day
// from the deal (or the enquiry), so where that says a day on which no hall is
// held this says so first and offers to bring it along, as the Diary did when the
// booking was moved: to the one day there is, or to the one that the person says.
// Where that is all that is wrong, no new version is offered: it would be for that day.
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
  readonly working: BringAlongInput | null;
  /** A press nobody answered: the next one may find it done. */
  readonly unheard: boolean;
  readonly said: readonly string[];
  readonly failure: string | null;
}
const NOT_PRESSED: Pressed = { working: null, unheard: false, said: [], failure: null };

/** What one press would bring to a day the hall is held: the one record a new version takes its day from. */
function offerFor(mark: ProposalOutOfDate, mayEnquiry: boolean): { readonly bookingId: string; readonly offer: Offer } | null {
  const { takesFrom, bookingId, heldOn: eventDays } = mark;
  // One that says a day the hall is held is somebody's word on which of them it is.
  if (bookingId === null || takesFrom === null || isOnOneOf(eventDays, takesFrom.day)) return null;
  if (takesFrom.record === "enquiry" && !mayEnquiry) return null;
  const one = [takesFrom.id];
  return { bookingId, offer: { eventDays, from: takesFrom.day, days: eachDay(eventDays), enquiryIds: takesFrom.record === "enquiry" ? one : [], dealIds: takesFrom.record === "deal" ? one : [] } };
}

export function MadeForAnotherDay({ proposal, working, failure, onNewVersion, onWrite, onDatesBrought }: MadeForAnotherDayProps): ReactElement | null {
  const mark = proposal.outOfDate ?? null;
  const questionId = useId();
  const mayEnquiry = useAuthStore((state) => bringsEnquiry(state.user, proposal.venueId));
  const [asking, setAsking] = useState(false);
  const [pressed, setPressed] = useState<Pressed>(NOT_PRESSED);
  const pressRef = useRef(false);
  const saidRef = useRef<HTMLParagraphElement>(null);
  const bringRef = useRef<HTMLDivElement>(null);
  const openRef = useRef<HTMLButtonElement>(null);

  const withClient = proposal.status === "sent";
  const inHand = proposal.status === "changes_requested";
  const writes = withClient || inHand;
  const version = proposal.sentVersion ?? proposal.currentVersion;
  // Written since, and still to be sent: its own way on is Send to the client, below.
  const written = inHand && proposal.currentVersion > version;
  const isForAnotherDay = mark !== null && needsNewVersion(mark);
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

  const bring = (asked: BringAlongInput): void => {
    if (offer === null || pressRef.current) return;
    const { bookingId } = offer;
    pressRef.current = true;
    setPressed((before) => ({ ...before, working: asked, said: [], failure: null }));
    const settle = (next: Pressed): void => {
      pressRef.current = false;
      hadFocusRef.current = bringRef.current?.contains(document.activeElement) === true;
      setPressed(next);
    };
    bringDatesAlong(bookingId, asked).then((answer) => {
      settle({ ...NOT_PRESSED, said: broughtWords(answer, asked) });
      onDatesBrought();
    }, (caught: unknown) => {
      const now = movedAgain(caught);
      const unheard = now === null && leavesUnknown(caught, pressed.unheard);
      settle({ ...NOT_PRESSED, unheard, failure: now !== null ? movedAgainWords(now, asked.eventDays[0] ?? null, asked) : unheard ? BROUGHT_UNHEARD : notBroughtWords(caught) });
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
  // The day that takes the mark away: the only one a hall is held on, or the one of them that the next version is for.
  const heldOn = mark === null ? [] : eachDay(mark.heldOn);
  const goesWith = heldOn.length === 1 ? heldOn[0] : heldOn.find((day) => day === mark?.takesFrom?.day);
  const reads = mark !== null && offer !== null && mark.readsIt && proposal.linkOpen ? readsRecordWords(proposal, offer.offer) : null;
  return (
    <section className="enq-section pr-day" aria-label="The day it was made for" data-testid="made-for-another-day">
      <OutOfDateMark mark={mark} />
      {takes !== null && <p className="enq-next__hint" data-testid="takes-day">{takes}</p>}
      {reads !== null && <p className="enq-next__hint" data-testid="reads-record">{reads}</p>}
      {offer !== null && (
        <div className="pr-day__bring" data-testid="bring-record" ref={bringRef}>
          <BringAlongOffer offer={offer.offer} working={pressed.working} busy={pressed.working !== null} onBring={bring} className="enq-quiet" />
        </div>
      )}
      <p className="enq-next__hint pr-day__said" role="status" tabIndex={-1} ref={saidRef} data-testid="dates-brought">{pressed.said.join(" ")}</p>
      {bringFailure !== null && <p className="enq-confirm__error" role="alert">{bringFailure}</p>}

      {mark !== null && written && (
        <p className="enq-next__hint" data-testid="written-not-sent">
          Version {String(proposal.currentVersion)} is written and not sent yet.
          {isForAnotherDay && ` This goes once a version for ${goesWith === undefined ? "a day the hall is held" : dayWords(goesWith, [mark.madeFor])} has been sent.`}
        </p>
      )}
      {isForAnotherDay && inHand && !written && (
        <div className="enq-actions">
          <button type="button" className="enq-quiet" data-testid="write-new-version" onClick={onWrite}>Write a new version</button>
        </div>
      )}
      {isForAnotherDay && withClient && (
        <div className="enq-actions">
          <button type="button" className="enq-quiet" data-testid="write-new-version" ref={openRef} aria-expanded={asking} disabled={working !== null}
            onClick={() => { setAsking((open) => !open); }}>
            Write a new version…
          </button>
        </div>
      )}
      {isForAnotherDay && withClient && asking && (
        <div className="enq-confirm" data-tone="review" role="group" aria-labelledby={questionId} data-testid="new-version-confirm">
          <p id={questionId} className="enq-confirm__question">Start version {String(proposal.currentVersion + 1)} of this proposal?</p>
          <p className="enq-next__hint">The proposal is marked as changes asked for. {answerConsequence("changes_requested", version, proposal.opportunityId !== null)}</p>
          {proposal.linkOpen && <p className="enq-next__hint" data-testid="client-reads-hold">Their page says until then: “{standingSentence({ status: "changes_requested", accepted: null })}”</p>}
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
