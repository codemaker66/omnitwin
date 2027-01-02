import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type ReactElement } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { ApiError } from "../api/client.js";
import {
  approveProposalShare,
  commentOnProposalShare,
  getPublicProposal,
  getProposalShare,
  respondToProposal,
  type ProposalResponseAction,
  type PublicProposal,
} from "../api/proposals.js";
import { saveMayHaveLanded } from "../lib/may-have-landed.js";
import { newOperationId } from "../lib/operation-id.js";
import { ProposalDocument } from "../components/proposal/ProposalDocument.js";
import type { DepositReturn } from "../components/proposal/ClientDeposit.js";
import { ClientMoney } from "../components/proposal/ClientPayments.js";
import { ClientContract } from "../components/proposal/ClientContract.js";
import { ClientBillTo } from "../components/proposal/ClientBillTo.js";
import {
  commentAuthor, conversation, documentTitle, standingAcceptance, venueLongDate,
} from "../components/proposal/proposal-document-format.js";
import { comesToWords } from "../components/proposal/quote-vat.js";
import { PAYMENT_DAY_PASSED, YES_NOT_SENT, paymentsBesideTotal, paymentsUnseenWords } from "../components/proposal/schedule-words.js";
import { ActivityIndicator, ActivityStatus } from "../components/shared/Activity.js";
import { useLatestRequest } from "../hooks/use-latest-request.js";
import { useVenueToday, type VenueToday } from "../hooks/use-venue-today.js";

// ---------------------------------------------------------------------------
// The client's proposal page (roadmap X1; T-427 phase 3): the proposal as an
// ivory document, and at its foot the client's decision. Accepting asks for
// the name it is given in; asking for changes asks what. Every answer names
// the version the client read, so a page older than the version now sent
// cannot accept it unseen. Whenever the API refuses an answer because the
// proposal has moved on, the page reads it again and says what it now finds,
// keeping what was typed. A newer version, or the same one sent again, that
// arrives by any read is said so before it can be answered. The two actions
// are exactly the ones the state machine grants a client on a sent proposal.
//
// An answer whose own answer was lost on the way is never called failed: the
// proposal is read again, and only that read says whether it is there. When
// it cannot be read either, the page says that nobody can tell from here, and
// that sending again is safe: a version is accepted once, and words sent again
// go under the same id, which the API keeps once.
//
// What a payment's day means can change while the page stands open, at the
// venue's midnight. The page draws those words again and says so, and never
// sends a yes to other words than the ones that stood there.
// ---------------------------------------------------------------------------

type LoadState =
  | { readonly kind: "loading" }
  /** The link opens nothing: withdrawn, retired, or not a link of ours. */
  | { readonly kind: "closed" }
  /** The proposal could not be read just now; nothing is known of the link. */
  | { readonly kind: "unreachable" }
  | { readonly kind: "ready"; readonly proposal: PublicProposal };

/** What this visit's own answer did, said where the buttons were. `stands`: an
 *  acceptance whose answer was lost, found accepted when it was read again. */
type Outcome = "accepted" | "already_accepted" | "stands" | "changes_requested";

const OUTCOME_WORDS: Readonly<Record<Outcome, string>> = {
  accepted: "You accepted this version. The venue team has been told.",
  already_accepted: "This version had already been accepted. There is no need to accept it again.",
  stands: "This version is accepted. There is no need to accept it again.",
  changes_requested: "Your changes went to the venue team. This version is on hold until they send the next one.",
};

/** Why an answer did not land: a newer version, a proposal that moved on, a
 *  refusal, too many tries in an hour, an answer nobody heard back about, or
 *  a yes to payments that this page had not shown.
 *  The words are chosen once the proposal has been read again, from what the
 *  page then shows, so they are never about a form that is gone. */
type Failure = "version" | "moved" | "failed" | "busy" | "unheard" | "schedule";

/** A refusal, whether the proposal could then be read again, and the send
 *  (version and when it was sent) the page showed once it was. */
interface Refusal {
  readonly why: Failure;
  /** What was sent: an answer, or a message in the conversation. */
  readonly action: ProposalResponseAction | "message";
  readonly reread: boolean;
  readonly version: number;
  readonly sentAt: string | null;
}

function failureOf(error: unknown): Failure {
  if (saveMayHaveLanded(error)) return "unheard";
  if (!(error instanceof ApiError)) return "failed";
  if (error.code === "RATE_LIMITED") return "busy";
  if (error.code === "PROPOSAL_VERSION_CHANGED") return "version";
  if (error.code === "SCHEDULE_NOT_SHOWN") return "schedule";
  if (error.code === "PROPOSAL_STATUS_CHANGED" || error.code === "NOT_AWAITING_RESPONSE" || error.code === "INVALID_TRANSITION") return "moved";
  if (error.status === 404 || error.status === 410) return "moved";
  return "failed";
}

const NO_LONGER_WAITING = "This proposal is no longer waiting for an answer. It now shows where it stands.";
const NEWER_VERSION = "A newer version was sent after you opened this page. It is shown above now.";
const SENT_AGAIN = "The venue team sent this version to you again. You can answer it below.";

/** The words for a failed answer, beside a form that is still there. */
const OPEN_FAILURE_WORDS: Readonly<Record<Exclude<Failure, "unheard" | "schedule">, string>> = {
  version: "A newer version arrived after you opened this page. It is shown above now; what you typed is still here.",
  moved: "This proposal changed while your answer was on its way. It is shown above now; what you typed is still here.",
  failed: "Your answer did not reach the venue team. Please try again, or contact them directly.",
  busy: "Your answer was not taken: too much was sent from your connection in the last hour. What you typed is still here. Please try again later, or contact the venue team directly.",
};

/** A refusal whose proposal could not be read again: nothing newer is shown. */
const UNREAD_WORDS = "Your answer was not taken, because this proposal changed while it was on its way. Please reload the page to see it as it stands; what you typed is still here.";

/** An answer nobody heard back about: not there when the proposal was read
 *  again, or, when it could not be read, not for this page to say. */
const UNHEARD_WORDS: Readonly<Record<ProposalResponseAction, { readonly missing: string; readonly unknown: string }>> = {
  accept: {
    missing: "Your answer did not reach the venue team: this version is not accepted yet. Please press Accept again. It can only be accepted once.",
    unknown: "This page lost its connection, so it cannot tell whether your acceptance reached the venue team. Please press Accept again once you are back online. It can only be accepted once.",
  },
  request_changes: {
    missing: "Your request did not reach the venue team. It is still here; please send it again.",
    unknown: "This page lost its connection, so it cannot tell whether your request reached the venue team. It is still here. Please send it again once you are back online: they get it only once.",
  },
};

/** Beside the decision's form, why its answer is not there. */
function answerFailureWords(failure: Refusal, proposal: PublicProposal): string {
  if (failure.why === "schedule") return paymentsUnseenWords(proposal.schedule !== undefined);
  if (failure.why === "unheard") {
    const words = UNHEARD_WORDS[failure.action === "accept" ? "accept" : "request_changes"];
    return failure.reread ? words.missing : words.unknown;
  }
  return failure.reread ? OPEN_FAILURE_WORDS[failure.why] : UNREAD_WORDS;
}

/** How many times the client's side of the thread says exactly these words. */
function timesSaid(proposal: PublicProposal, kind: "comment" | "request_changes", words: string): number {
  return (proposal.comments ?? []).filter((comment) => comment.from === "client" && comment.kind === kind && comment.body === words).length;
}

/** One message of the client's: the id it goes under, and how often the thread said its words when it was first sent. */
interface OwnMessage {
  readonly words: string;
  readonly id: string;
  readonly saidBefore: number;
}

/**
 * The id the client's words go under: the same for the same words until they
 * are known to have arrived, so words sent again after a lost answer are kept
 * once. The same words written afresh later are a new message. What the thread
 * said before is counted at the first press: a message that landed then, and
 * was read with a later one's answer, is not taken for an older one.
 */
function useMessageId(): { readonly idFor: (words: string, saidNow: number) => OwnMessage; readonly spent: () => void } {
  const current = useRef<OwnMessage | null>(null);
  const idFor = useCallback((words: string, saidNow: number): OwnMessage => {
    if (current.current?.words !== words) current.current = { words, id: newOperationId(), saidBefore: saidNow };
    return current.current;
  }, []);
  const spent = useCallback((): void => { current.current = null; }, []);
  return useMemo(() => ({ idFor, spent }), [idFor, spent]);
}

/** The API would not keep words under the id they came with: the next try takes a new one. */
function idRefused(error: unknown): boolean {
  return error instanceof ApiError && error.code === "MESSAGE_ID_TAKEN";
}

export function ProposalPage(): ReactElement {
  const { shareCode, token } = useParams<{ shareCode?: string; token?: string }>();
  const hasToken = token !== undefined && token.length > 0;
  // Back from Stripe's payment page (Plan 19 L5): paid, or left before paying.
  const [search] = useSearchParams();
  const depositParam = search.get("deposit");
  const depositReturn: DepositReturn = depositParam === "returned" || depositParam === "left" ? depositParam : null;
  const [state, setState] = useState<LoadState>({ kind: "loading" });
  // Words an answer or a message carried when it was refused, kept only when
  // the read that refusal made finds the link closed, so the closed page
  // gives back exactly what did not reach the venue team.
  const [kept, setKept] = useState<string | null>(null);
  // The message being written, held by the page for its link rather than by
  // the conversation, so a link that closes as a message lands still gives
  // back what was typed after it.
  const link = hasToken ? token : "";
  const [draft, setDraft] = useState<{ readonly link: string; readonly words: string }>({ link, words: "" });
  const message = draft.link === link ? draft.words : "";
  const writeMessage = useCallback((words: string): void => { setDraft({ link, words }); }, [link]);
  // A change once a send has answered: to the link it was sent from only.
  const settleMessage = useCallback((from: string, change: (words: string) => string): void => {
    setDraft((current) => current.link === from ? { link: from, words: change(current.words) } : current);
  }, []);
  const reads = useLatestRequest();
  const venueDay = useVenueToday();
  const unavailableRef = useRef<HTMLHeadingElement | null>(null);
  // Whether the focus was on something the next sentence replaces.
  const takesFocus = useRef(false);

  const read = useCallback((words: string | null = null): Promise<PublicProposal | null> => {
    const owns = reads.begin();
    const loader = hasToken ? getProposalShare(token) : shareCode !== undefined && shareCode.length > 0 ? getPublicProposal(shareCode) : null;
    if (loader === null) {
      setState({ kind: "closed" });
      return Promise.resolve(null);
    }
    return loader.then(
      (proposal) => { if (owns()) setState({ kind: "ready", proposal }); return proposal; },
      (error: unknown) => {
        // A link withdrawn or retired, or copied short (400), opens nothing.
        // A read that only failed to arrive says nothing of the link, and
        // keeps a page already open as it was.
        const closed = error instanceof ApiError && (error.status === 404 || error.status === 410 || error.status === 400);
        if (owns()) {
          setState((current) => closed ? { kind: "closed" } : current.kind === "ready" ? current : { kind: "unreachable" });
          if (closed) setKept(words);
        }
        return null;
      },
    );
  }, [hasToken, reads, shareCode, token]);

  useEffect(() => { void read(); }, [read]);

  // With no proposal on the screen the tab names no venue. The title the file
  // is served with names Trades Hall, whichever venue sent the link.
  useEffect(() => {
    document.title = state.kind === "ready" ? documentTitle(state.proposal) : "Your proposal";
  }, [state]);

  // A link that closes while the page is open, or a try again that fails,
  // takes the focus to the sentence that says so, since what had it is gone:
  // as it is drawn, or a quick second try finds this still to be done, and
  // the sentence after that one is left without it.
  useLayoutEffect(() => {
    if (state.kind === "loading") return;
    if (state.kind !== "ready" && takesFocus.current) unavailableRef.current?.focus();
    takesFocus.current = state.kind === "ready";
  }, [state.kind]);
  const tryAgain = (): void => {
    takesFocus.current = true;
    setState({ kind: "loading" });
    void read();
  };

  if (state.kind === "loading") {
    return (
      <main aria-label="Client proposal" className="pd-page" data-register="ivory">
        <div className="pd-sheet pd-state"><ActivityStatus variant="panel">Opening the proposal…</ActivityStatus></div>
      </main>
    );
  }

  if (state.kind === "unreachable") {
    return (
      <main aria-label="Client proposal" className="pd-page" data-register="ivory">
        <div className="pd-sheet pd-state" data-testid="proposal-unreachable">
          <h1 ref={unavailableRef} tabIndex={-1}>The proposal could not be opened just now</h1>
          <p>Your link may be fine. Please check your connection and try again.</p>
          <div className="pd-actions pd-state__actions">
            <button type="button" className="pd-button" onClick={tryAgain}>Try again</button>
          </div>
        </div>
      </main>
    );
  }

  if (state.kind === "closed") {
    return (
      <main aria-label="Client proposal" className="pd-page" data-register="ivory">
        <div className="pd-sheet pd-state">
          <h1 ref={unavailableRef} tabIndex={-1}>This proposal link isn't available</h1>
          <p>The link may have expired or been withdrawn. Please ask the venue team who sent it for a current copy.</p>
          {/* The card page can still be open when a link closes. Whether it was paid, only the venue can say here. */}
          {depositReturn === "returned" && <p data-testid="paid-just-now">If you have just paid, your payment goes to the venue all the same.</p>}
          {kept !== null && (
            <div className="pd-state__kept">
              <p>What you wrote, to send the venue team another way:</p>
              <blockquote className="pd-decision__kept" data-testid="kept-words">{kept}</blockquote>
            </div>
          )}
          {message.trim() !== "" && message.trim() !== kept?.trim() && (
            <div className="pd-state__kept">
              <p>The message you were writing, to send the venue team another way:</p>
              <blockquote className="pd-decision__kept" data-testid="kept-draft">{message}</blockquote>
            </div>
          )}
        </div>
      </main>
    );
  }

  return (
    <main aria-label="Client proposal">
      <ProposalDocument
        proposal={state.proposal}
        today={venueDay.today}
        conversation={hasToken
          ? <Conversation proposal={state.proposal} token={token} text={message} onText={writeMessage} onSettled={settleMessage} onPosted={read} />
          : null}
        decision={<Decision proposal={state.proposal} token={hasToken ? token : null} shareCode={shareCode ?? null} venueDay={venueDay} onAnswered={read} />}
        // Once accepted, what the venue asks for next: the contract to sign, and the deposit;
        // then what the venue has on record as paid.
        settle={hasToken && state.proposal.status === "accepted" ? (
          <>
            <ClientContract token={token} acceptance={standingAcceptance(state.proposal)} eventDay={state.proposal.eventDay} />
            <ClientMoney token={token} returned={depositReturn} acceptance={standingAcceptance(state.proposal)} agreed={state.proposal.schedule !== undefined} />
            <ClientBillTo key={token} token={token} />
          </>
        ) : null}
      />
    </main>
  );
}

// ---------------------------------------------------------------------------
// The decision
// ---------------------------------------------------------------------------

interface DecisionProps {
  readonly proposal: PublicProposal;
  readonly token: string | null;
  readonly shareCode: string | null;
  /** The venue's day the page's words are drawn for, and a look at whether it has turned. */
  readonly venueDay: VenueToday;
  /** Reads the proposal again, as it now stands; words a refused answer
   *  carried are kept should that read find the link closed. */
  readonly onAnswered: (words?: string | null) => Promise<PublicProposal | null>;
}

/** A second press so soon is the first one again, a hand that presses twice or a key held down: nobody has read a
 *  sentence in it. */
const SAME_PRESS_MS = 1_000;

function Decision({ proposal, token, shareCode, venueDay: { today, look }, onAnswered }: DecisionProps): ReactElement | null {
  const headingId = useId();
  const nameId = useId();
  const nameHelpId = useId();
  const nameErrorId = useId();
  const noteId = useId();
  const [name, setName] = useState("");
  const [nameMissing, setNameMissing] = useState(false);
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState("");
  const [working, setWorking] = useState<ProposalResponseAction | null>(null);
  const [failure, setFailure] = useState<Refusal | null>(null);
  // What this visit's answer did, for the send it was given on: the version,
  // and when it was sent, since the same version can be sent again.
  const [outcome, setOutcome] = useState<{ readonly kind: Outcome; readonly version: number; readonly sentAt: string | null } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [seen, setSeen] = useState<{ readonly version: number; readonly sentAt: string | null }>({ version: proposal.version, sentAt: proposal.sentAt });
  const [returnFocus, setReturnFocus] = useState<ProposalResponseAction | null>(null);
  // The day the payments' words were last drawn for, and whether a yes was held back because it had turned.
  const [drawnFor, setDrawnFor] = useState(today);
  const [held, setHeld] = useState(false);
  const heldAt = useRef(Number.NEGATIVE_INFINITY);
  const messageId = useMessageId();
  const outcomeRef = useRef<HTMLParagraphElement | null>(null);
  const noteRef = useRef<HTMLTextAreaElement | null>(null);
  const nameRef = useRef<HTMLInputElement | null>(null);
  const askRef = useRef<HTMLButtonElement | null>(null);
  const acceptRef = useRef<HTMLButtonElement | null>(null);
  const sendRef = useRef<HTMLButtonElement | null>(null);
  const refusalRef = useRef<HTMLParagraphElement | null>(null);
  const backToAsk = useRef(false);

  // A new send reached by any read (a message's, a refused answer's) is said
  // so before it can be answered, and an earlier answer or refusal no longer
  // describes it. A refusal whose own read brought the send already says so,
  // as it will once an answer still on its way has been read again.
  if (proposal.version !== seen.version || proposal.sentAt !== seen.sentAt) {
    setSeen({ version: proposal.version, sentAt: proposal.sentAt });
    const refusalSaysIt = failure !== null && failure.version === proposal.version && failure.sentAt === proposal.sentAt;
    if (proposal.status === "sent" && working === null && !refusalSaysIt) {
      setFailure(null);
      setHeld(false);
      setNotice(proposal.version !== seen.version ? NEWER_VERSION : SENT_AGAIN);
    }
  }
  // Said at the head of the decision, unless a press found it: that is said beside the button.
  if (today !== drawnFor) {
    setDrawnFor(today);
    if (!held && paymentsBesideTotal(proposal, today) !== paymentsBesideTotal(proposal, drawnFor)) setNotice(PAYMENT_DAY_PASSED);
  }
  const answered = outcome !== null && outcome.version === proposal.version && outcome.sentAt === proposal.sentAt ? outcome.kind : null;

  // The buttons are gone once the answer lands, so the sentence that replaces
  // them takes focus.
  useLayoutEffect(() => { if (answered !== null) outcomeRef.current?.focus(); }, [answered]);
  useEffect(() => {
    if (asking) noteRef.current?.focus();
    else if (backToAsk.current) { backToAsk.current = false; askRef.current?.focus(); }
  }, [asking]);
  // After a failed answer, focus returns to the button pressed, or to the
  // sentence that replaced the form.
  useEffect(() => {
    if (returnFocus === null) return;
    setReturnFocus(null);
    if (proposal.status === "sent") (returnFocus === "accept" ? acceptRef : sendRef).current?.focus();
    else refusalRef.current?.focus();
  }, [returnFocus, proposal.status]);

  if (answered !== null) {
    return (
      <section className="pd-decision" data-register="forest" aria-labelledby={headingId}>
        <h2 id={headingId}>Your decision</h2>
        <p ref={outcomeRef} tabIndex={-1} className="pd-decision__outcome" role="status">{OUTCOME_WORDS[answered]}</p>
      </section>
    );
  }
  if (proposal.status !== "sent") {
    // Refused because the proposal moved on: say so where the buttons were,
    // and keep what was written so it can reach the venue team another way.
    if (failure === null) return null;
    return (
      <section className="pd-decision" data-register="forest" aria-labelledby={headingId}>
        <h2 id={headingId}>Your decision</h2>
        <p ref={refusalRef} tabIndex={-1} role="alert" className="pd-decision__error">{NO_LONGER_WAITING}</p>
        {note.trim() !== "" && (
          <>
            <p className="pd-decision__hint">What you wrote, to send the venue team another way:</p>
            <blockquote className="pd-decision__kept" data-testid="kept-note">{note}</blockquote>
          </>
        )}
      </section>
    );
  }

  // The older six-letter link has nowhere to keep a name.
  const asksName = token !== null;
  const total = proposal.quote === null ? null : comesToWords(proposal.quote);

  const answer = async (action: ProposalResponseAction): Promise<void> => {
    if (working !== null) return;
    setWorking(action);
    setFailure(null);
    setNotice(null);
    setHeld(false);
    const { version, sentAt } = proposal;
    const asked = note.trim();
    const own = action === "request_changes" && token !== null ? messageId.idFor(asked, timesSaid(proposal, "request_changes", asked)) : null;
    const askedBefore = own?.saidBefore ?? timesSaid(proposal, "request_changes", asked);
    // The answer stands on the send it landed on: the one the page showed,
    // or, when the proposal was sent again meanwhile with this version, the
    // one the read shows the answer settled. A read that shows it sent is a
    // send after the answer, which the answer no longer describes.
    const settle = (kind: Outcome, shown: PublicProposal | null): void => {
      const landed = shown !== null && shown.status !== "sent" && shown.version === version ? shown.sentAt : sentAt;
      setOutcome({ kind, version, sentAt: landed });
      // The request is in the thread now; should the outcome give way to a
      // new send, the form comes back empty rather than holding it unsent.
      if (action === "request_changes") {
        messageId.spent();
        setNote("");
        setAsking(false);
      }
    };
    try {
      let already = false;
      if (token !== null) {
        if (action === "accept") already = (await approveProposalShare(token, {
          authorName: name.trim(), version, ...(proposal.schedule === undefined ? {} : { scheduleShown: true }),
        })).already === true;
        else await commentOnProposalShare(token, { body: asked, kind: "request_changes", version, messageId: own?.id });
      } else if (shareCode !== null) {
        await respondToProposal(shareCode, action, action === "request_changes" ? note.trim() : undefined, version);
      } else {
        throw new Error("Missing proposal link");
      }
      const shown = await onAnswered();
      settle(action === "accept" ? already ? "already_accepted" : "accepted" : "changes_requested", shown);
    } catch (error: unknown) {
      const why = failureOf(error);
      if (idRefused(error)) messageId.spent();
      // Refused, or not heard back about, the proposal is read again first,
      // and the words then chosen from what that read shows.
      const words = action === "request_changes" && asked !== "" ? asked : null;
      const unread = why === "failed" || why === "busy";
      const shown = unread ? null : await onAnswered(words);
      // Its own answer was lost, but the proposal shows it arrived.
      const there = why === "unheard" && shown !== null && (action === "accept"
        ? shown.status === "accepted" && shown.version === version
        : timesSaid(shown, "request_changes", asked) > askedBefore);
      if (there) {
        settle(action === "accept" ? "stands" : "changes_requested", shown);
        return;
      }
      setFailure({
        why: (why === "unheard" || why === "schedule") && shown !== null && shown.version !== version ? "version" : why,
        action, reread: unread || shown !== null,
        version: shown?.version ?? version, sentAt: shown === null ? sentAt : shown.sentAt,
      });
      setReturnFocus(action);
    } finally {
      setWorking(null);
    }
  };

  const accept = (): void => {
    if (performance.now() - heldAt.current < SAME_PRESS_MS) return;
    // Held against what stood there, and drawn anew where that no longer holds.
    const turned = paymentsBesideTotal(proposal, look()) !== paymentsBesideTotal(proposal, today);
    if (turned) {
      heldAt.current = performance.now();
      setHeld(true);
    }
    if (asksName && name.trim() === "") {
      setNameMissing(true);
      nameRef.current?.focus();
      return;
    }
    setNameMissing(false);
    if (!turned) void answer("accept");
  };

  const requestChanges = (event: FormEvent): void => {
    event.preventDefault();
    if (note.trim() === "") return;
    void answer("request_changes");
  };

  return (
    <section className="pd-decision" data-register="forest" aria-labelledby={headingId} data-testid="proposal-decision">
      <h2 id={headingId}>Your decision</h2>
      {notice !== null && <p className="pd-decision__notice" role="status">{notice}</p>}
      <p className="pd-decision__what">
        {total === null ? `Version ${String(proposal.version)}.` : `Version ${String(proposal.version)} comes to ${total}.`}
        {paymentsBesideTotal(proposal, today)}
      </p>

      {/* Only the button accepts. Enter in the name, or a phone's own key for
          it, sends the form, and a name is no answer. */}
      <form className="pd-decision__step" onSubmit={(event) => { event.preventDefault(); }} noValidate>
        {asksName && (
          <label className="pd-field" htmlFor={nameId}>
            Your name
            <input
              ref={nameRef}
              id={nameId}
              name="name"
              autoComplete="name"
              value={name}
              maxLength={200}
              required
              readOnly={working !== null}
              aria-invalid={nameMissing}
              aria-describedby={nameMissing ? `${nameHelpId} ${nameErrorId}` : nameHelpId}
              onChange={(event) => { setName(event.target.value); if (event.target.value.trim() !== "") setNameMissing(false); }}
            />
          </label>
        )}
        {asksName && <p id={nameHelpId} className="pd-decision__hint">So the venue team knows who accepted it.</p>}
        {nameMissing && <p id={nameErrorId} role="alert" className="pd-decision__error">Please give your name to accept.</p>}
        {held && <p role="alert" className="pd-decision__error" data-testid="yes-held">{YES_NOT_SENT}</p>}
        <div className="pd-actions">
          <button ref={acceptRef} type="button" className="pd-button" disabled={working !== null} aria-busy={working === "accept"} onClick={accept} data-testid="accept-button">
            {working === "accept" && <ActivityIndicator size={18} />}
            {working === "accept" ? "Accepting…" : `Accept version ${String(proposal.version)}`}
          </button>
        </div>
        <p className="pd-decision__consequence">
          The venue team is told at once. Accepting does not hold the date or take a payment.
        </p>
      </form>

      <div className="pd-decision__step">
        {!asking ? (
          <div className="pd-actions">
            <button ref={askRef} type="button" className="pd-quiet" aria-expanded={false} disabled={working !== null} onClick={() => { setAsking(true); }}
              data-testid="ask-changes-button">
              Ask for changes…
            </button>
          </div>
        ) : (
          <form onSubmit={requestChanges} className="pd-decision__step" noValidate>
            <label className="pd-field" htmlFor={noteId}>
              What would you like changed?
              {/* Held while an answer is on its way: the form closes once the
                  request is in, so words added meanwhile would go with it. */}
              <textarea ref={noteRef} id={noteId} value={note} maxLength={1000} rows={4} readOnly={working !== null}
                onChange={(event) => { setNote(event.target.value); }} data-testid="changes-note" />
            </label>
            <p className="pd-decision__hint">This version is put on hold until the venue team sends the next one.</p>
            <div className="pd-actions">
              <button ref={sendRef} type="submit" className="pd-button" disabled={working !== null || note.trim() === ""}
                aria-busy={working === "request_changes"} data-testid="send-changes-button">
                {working === "request_changes" && <ActivityIndicator size={18} />}
                {working === "request_changes" ? "Sending…" : "Send to the venue team"}
              </button>
              <button type="button" className="pd-quiet" disabled={working !== null}
                onClick={() => { backToAsk.current = true; setAsking(false); }}>
                Not now
              </button>
            </div>
          </form>
        )}
      </div>

      {failure !== null && (
        <p role="alert" className="pd-decision__error">{answerFailureWords(failure, proposal)}</p>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// The conversation (links only; the older share code has no comment route)
// ---------------------------------------------------------------------------

/** What stays in the message box once a message has posted: the words typed
 *  after it, never the sent words again, and nothing typed meanwhile lost.
 *  Only a message followed by a space or a new line is taken off the front:
 *  "Yes" sent and "Yesterday…" typed over it is a new message, kept whole. */
function wordsAfterSending(current: string, sent: string): string {
  // The message went as its words, without the spaces around them.
  const words = sent.trim();
  if (current.trim() === words) return "";
  const start = current.length - current.trimStart().length;
  const after = current.slice(start + words.length);
  if (current.startsWith(words, start) && /^\s/u.test(after)) return after.trimStart();
  return current;
}

/** Whether the box still begins with the words on their way, as typed: once
 *  they are taken out or changed, what follows is a new message. */
function carriesSent(current: string, words: string): boolean {
  return current.trimStart().startsWith(words);
}

/** Beside the message box, why the message in it is not in the thread. */
function messageFailureWords(failure: Refusal | null): string {
  switch (failure?.why) {
    case "failed":
      return "Your message was not posted. It is still here; please try again.";
    case "busy":
      return "Your message was not posted: too much was sent from your connection in the last hour. It is still here. Please try again later, or contact the venue team directly.";
    case "unheard":
      return failure.reread
        ? "Your message was not posted. It is still here; please try again."
        : "This page lost its connection, so it cannot tell whether your message was posted. It is still here. Please send it again once you are back online: it is posted only once.";
    default:
      return failure?.reread === false
        ? "Your message was not posted, because this proposal changed while it was on its way. Please reload the page to see it as it stands; your message is still here."
        : "This proposal changed while your message was on its way. It is still here; you can send it again.";
  }
}

function Conversation({ proposal, token, text, onText, onSettled, onPosted }: {
  readonly proposal: PublicProposal;
  readonly token: string;
  /** The message box, held by the page for this link. */
  readonly text: string;
  readonly onText: (words: string) => void;
  /** Changes the box once a send has answered, for the link it was sent from. */
  readonly onSettled: (link: string, change: (words: string) => string) => void;
  /** Reads the proposal again; words a refused message carried are kept
   *  should that read find the link closed. */
  readonly onPosted: (words?: string | null) => Promise<PublicProposal | null>;
}): ReactElement | null {
  const headingId = useId();
  const fieldId = useId();
  const [posting, setPosting] = useState(false);
  // The message on its way, and whether the box has gone on carrying it
  // unchanged at its start since it was sent.
  const sending = useRef<{ readonly words: string; intact: boolean } | null>(null);
  const messageId = useMessageId();
  const [failure, setFailure] = useState<Refusal | null>(null);
  const [returnFocus, setReturnFocus] = useState(false);
  const fieldRef = useRef<HTMLTextAreaElement | null>(null);
  const refusalRef = useRef<HTMLParagraphElement | null>(null);
  const thread = conversation(proposal.comments);
  const open = proposal.status === "sent" || proposal.status === "changes_requested";
  // A message that did not post, or one written while the last was on its
  // way, stays on the page, whatever became of the proposal meanwhile.
  const kept = !open && text.trim() !== "";

  useEffect(() => {
    if (!returnFocus) return;
    setReturnFocus(false);
    if (open) fieldRef.current?.focus();
    else refusalRef.current?.focus();
  }, [returnFocus, open]);

  if (thread.length === 0 && !open && !kept) return null;

  const post = (event: FormEvent): void => {
    event.preventDefault();
    if (posting || text.trim() === "") return;
    setPosting(true);
    setFailure(null);
    // The box stays open while the message travels; what is typed meanwhile
    // is the next message, kept when this one lands.
    const sent = text;
    const tracking = { words: sent.trim(), intact: true };
    sending.current = tracking;
    const { id, saidBefore } = messageId.idFor(tracking.words, timesSaid(proposal, "comment", tracking.words));
    // Delivered: the sent words leave the box. Only words still carried as
    // sent are taken off.
    const delivered = (): void => {
      messageId.spent();
      onSettled(token, (current) => tracking.intact ? wordsAfterSending(current, sent) : current);
      if (sending.current === tracking) sending.current = null;
    };
    // With the version on the page, so the venue team is told which one it is about.
    commentOnProposalShare(token, { body: tracking.words, kind: "comment", version: proposal.version, messageId: id })
      .then(() => {
        // Before the proposal is read again, so a proposal that closed
        // meanwhile never offers them to send again.
        delivered();
        return onPosted();
      })
      .catch(async (error: unknown) => {
        // Refused, or not heard back about, the proposal is read again
        // first, and the words then chosen from what that read shows.
        const why = failureOf(error);
        if (idRefused(error)) messageId.spent();
        const unread = why === "failed" || why === "busy";
        const shown = unread ? null : await onPosted(tracking.words);
        // Its own answer was lost, but the thread shows it arrived.
        if (why === "unheard" && shown !== null && timesSaid(shown, "comment", tracking.words) > saidBefore) {
          delivered();
          return;
        }
        if (sending.current === tracking) sending.current = null;
        setFailure({ why, action: "message", reread: unread || shown !== null, version: shown?.version ?? proposal.version, sentAt: shown?.sentAt ?? proposal.sentAt });
        setReturnFocus(true);
      })
      .finally(() => { setPosting(false); });
  };

  // Chosen from what the page now shows: open, the message can go again.
  const words = open ? messageFailureWords(failure) : "This proposal is no longer taking messages here.";

  return (
    <section className="pd-conversation pd-section" aria-labelledby={headingId} data-testid="proposal-comments">
      <h2 id={headingId}>Conversation</h2>
      {thread.length > 0 && (
        <ol className="pd-thread">
          {thread.map((comment, index) => (
            <li key={index} data-from={comment.from}>
              <p className="pd-thread__who">
                <strong>{commentAuthor(comment)}</strong>{venueLongDate(comment.createdAt) === null ? "" : ` · ${venueLongDate(comment.createdAt) ?? ""}`}
              </p>
              <p className="pd-thread__body">{comment.body}</p>
            </li>
          ))}
        </ol>
      )}
      {kept && (
        <>
          <p ref={refusalRef} tabIndex={-1} role="alert" className="pd-decision__error">{words}</p>
          <p className="pd-decision__hint">What you wrote, to send the venue team another way:</p>
          <blockquote className="pd-decision__kept" data-testid="kept-message">{text}</blockquote>
        </>
      )}
      {open && (
        <form onSubmit={post} noValidate>
          <label className="pd-field" htmlFor={fieldId}>
            A message for the venue team
            <textarea ref={fieldRef} id={fieldId} data-testid="comment-input" value={text} maxLength={4000} rows={3}
              onChange={(event) => {
                const words = event.target.value;
                const on = sending.current;
                // Once the sent words are taken out or changed, the box holds a new message, kept whole.
                if (on !== null && !carriesSent(words, on.words)) on.intact = false;
                onText(words);
              }} />
          </label>
          <div className="pd-actions">
            <button type="submit" className="pd-quiet" data-testid="comment-submit" disabled={posting || text.trim() === ""} aria-busy={posting}>
              {posting && <ActivityIndicator size={18} />}
              {posting ? "Sending…" : "Send the message"}
            </button>
          </div>
          {failure !== null && <p role="alert" className="pd-decision__error">{words}</p>}
        </form>
      )}
    </section>
  );
}
