import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactElement,
} from "react";
import {
  GUEST_ENQUIRY_LATEST_EVENT_DATE,
  GUEST_ENQUIRY_LIMITS,
  TRADES_HALL_ENQUIRY_VENUE_SLUG,
} from "@omnitwin/types/enquiry";
import { ActivityIndicator } from "../components/shared/Activity.js";
import { EnquiryTrapField, useEnquiryTrap } from "../components/shared/EnquiryTrap.js";
import { submitGuestEnquiry } from "../api/configurations.js";
import {
  EARLIER_MAY_HAVE_ARRIVED,
  enquiryFailureWords,
  enquiryLimitRefusal,
  enquiryLimitWords,
  enquiryWasRefused,
} from "../api/enquiry-limit-words.js";
import { useEscapeToClose, useFocusTrap } from "../lib/use-focus-trap.js";
import { isValidEmail } from "../lib/email-validation.js";
import { guestToday } from "../lib/guest-today.js";
import { messageLengthProblem } from "../lib/enquiry-message-length.js";
import {
  TWIN_ENQUIRE_CLOSE,
  TWIN_ENQUIRE_CTA,
  TWIN_ENQUIRE_DONE,
  TWIN_ENQUIRE_EMAIL_INVALID,
  TWIN_ENQUIRE_EYEBROW,
  TWIN_ENQUIRE_GENERIC_ERROR,
  TWIN_ENQUIRE_SENDING,
  TWIN_ENQUIRE_SUBHEAD,
  TWIN_ENQUIRE_SUCCESS_TITLE,
  TWIN_ENQUIRE_TRUST,
  TWIN_ENQUIRE_UNANSWERED,
  twinEnquireSuccessBody,
  twinEnquireTitle,
} from "./twin-copy.js";
import {
  EMPTY_TWIN_ENQUIRY_DRAFT,
  isEmptyTwinEnquiryDraft,
  unansweredTwinEnquiries,
  type TwinEnquiryDraft,
  type TwinRefusedBefore,
} from "./enquiry-draft.js";

// -----------------------------------------------------------------------------
// TwinEnquiryModal — the one-click, stay-in-the-twin enquiry (finding [2]).
//
// A lean venue-context form: no planner, no config, no layout summary — just
// contact details posted with the venueSlug, which the public /public/enquiries
// endpoint anchors to the venue and routes to its hallkeepers (a real, DB-
// persisted lead, not a mailto). Deliberately self-contained rather than forking
// the planner's GuestEnquiryModal, which is coupled to placement/room stores the
// twin does not have. It keeps that form's rules: focus-trapped, email
// required, Escape closes it wherever focus is, and nothing closes it while a
// send is on its way, for ANSWER_LIMIT_MS at most. What the guest typed is held
// above it (enquiry-draft.ts) until a send succeeds, for ten minutes at most
// once the form is put away. The dark margin closes it only for a press that
// began and ended there, because a drag that starts in the message and is let
// go outside the panel is still writing.
// -----------------------------------------------------------------------------

/**
 * How long a send holds the form for its answer: as long as the planner's form
 * waits, past the 30 seconds after which the API drops a request that says
 * nothing. Then the form is given back. The request goes on, and its answer is
 * shown whenever it comes.
 */
const ANSWER_LIMIT_MS = 35_000;

/**
 * The number of the page's latest send, whichever opening of the form made it
 * (the planner's form keeps its count beside it too). An earlier send's answer,
 * come late, never gives back a form that a later one holds, nor turns it into
 * the sent screen, which would hide what becomes of the later one; and its
 * refusal is not said, because the guest has sent again since.
 */
const latestSend = { current: 0 };

/** Said when an enquiry arrives after the form that sent it was closed, by the
 *  next one to open; or while a later send holds that form, by the form itself.
 *  One that the guest has sent again since is called so: said alone, over the
 *  words of the last one, it must not be read as the answer to that. */
const ARRIVED_BEFORE_WORDS = {
  last:
    "An enquiry you sent before has arrived, and the events team will reply to the address you gave. "
    + "Sending now sends another.",
  earlier:
    "An enquiry you sent before your last one has arrived, and the events team will reply to the address you gave. "
    + "Sending now sends another.",
} as const;

/** Said by the next form to open when the latest send was refused after the
 *  form that made it was closed. It names that send, because an arrival said
 *  above it is always of another. */
function refusedBeforeWords({ limit }: TwinRefusedBefore, at: number): string {
  const why = limit === null ? TWIN_ENQUIRE_GENERIC_ERROR : enquiryLimitWords(limit, "before", at);
  return `The last enquiry you sent did not reach the events team. ${why}`;
}

export interface TwinEnquiryModalProps {
  readonly venueName: string;
  /** The form is put away: after it was sent, or without sending. */
  readonly onClose: () => void;
  /** What the guest typed before, kept above the form: the form opens with it. */
  readonly draft?: TwinEnquiryDraft;
  /** Told each change to what the guest has typed, until a send succeeds. */
  readonly onDraftChange?: (draft: TwinEnquiryDraft) => void;
  /** The enquiry reached the venue: what was sent, and null when this form says
   *  so. It does not once it is closed, or once the guest has sent again: then
   *  whether it was the last one sent, or an earlier one. */
  readonly onSent?: (sent: TwinEnquiryDraft, unsaid: keyof typeof ARRIVED_BEFORE_WORDS | null) => void;
  /** The latest send was refused after this form was closed. */
  readonly onRefused?: (refused: TwinRefusedBefore) => void;
  /** An enquiry arrived that no form has said, so this one says it: the last
   *  one sent, or an earlier one. */
  readonly arrivedBefore?: keyof typeof ARRIVED_BEFORE_WORDS | null;
  /** The latest send was refused after its form was closed, so this one says it,
   *  until it has sent one of its own. */
  readonly refusedBefore?: TwinRefusedBefore | null;
}

export function TwinEnquiryModal({
  venueName,
  onClose,
  draft = EMPTY_TWIN_ENQUIRY_DRAFT,
  onDraftChange,
  onSent,
  onRefused,
  arrivedBefore = null,
  refusedBefore = null,
}: TwinEnquiryModalProps): ReactElement {
  // Read once, as the form opens; from then on the fields are the form's own.
  const [opening] = useState(draft);
  const [email, setEmail] = useState(opening.email);
  const [phone, setPhone] = useState(opening.phone);
  const [name, setName] = useState(opening.name);
  const [eventDate, setEventDate] = useState(opening.eventDate);
  const [eventType, setEventType] = useState(opening.eventType);
  const [guestCount, setGuestCount] = useState(opening.guestCount);
  const [message, setMessage] = useState(opening.message);
  const [error, setError] = useState<string | null>(null);
  /** Whether what is said above the form is a refusal, with a send before it that
   *  nobody can tell the end of. "Not sent" is true of the last one alone. */
  const [earlierUnanswered, setEarlierUnanswered] = useState(false);
  const [emailTouched, setEmailTouched] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  /** The address the venue has, as it was sent: the field can still be edited
   *  while a send is on its way, and the receipt must not name that edit. */
  const [sentTo, setSentTo] = useState("");
  /** Counts Sends; the alert below is a new one each Send (review of #405, F1). */
  const [sends, setSends] = useState(0);
  /** Counts the sends that gave the form back without the sent screen. */
  const [givenBack, setGivenBack] = useState(0);
  /** Whether a Send has held the message for its length; from then on the
   *  sentence beside it follows the message as the guest edits it. */
  const [messageChecked, setMessageChecked] = useState(false);
  /** Counts the Sends that held the message since the guest last edited it:
   *  each says the sentence again and takes focus there. */
  const [messageHolds, setMessageHolds] = useState(0);
  const emailRef = useRef<HTMLInputElement>(null);
  const messageRef = useRef<HTMLTextAreaElement>(null);
  const messageProblemRef = useRef<HTMLParagraphElement>(null);
  const dateRef = useRef<HTMLInputElement>(null);
  const successHeadingRef = useRef<HTMLHeadingElement>(null);
  const errorRef = useRef<HTMLDivElement>(null);
  const sendRef = useRef<HTMLButtonElement>(null);
  const onScreen = useRef(true);
  const trapRef = useFocusTrap<HTMLDivElement>();
  /** Where the press now on the overlay stands: begun on the dark margin, or
   *  begun and ended there. Only the second closes the form. */
  const marginPress = useRef<"began" | "ended" | null>(null);
  /** The hidden field no person reaches, and how long the form is open. A
   *  form that opens with what this guest typed earlier may rightly be sent at
   *  once, so it sends no time (as the planner's form does). */
  const { inputRef: hiddenFieldRef, read: readHiddenTrap } = useEnquiryTrap(
    isEmptyTwinEnquiryDraft(opening),
  );
  const onDraftChangeRef = useRef(onDraftChange);
  onDraftChangeRef.current = onDraftChange;

  useEffect(() => {
    const timer = window.setTimeout(() => {
      emailRef.current?.focus();
    }, 80);
    return () => {
      window.clearTimeout(timer);
    };
  }, []);

  // Every change goes up to the draft held above the form, until the send
  // succeeds; after that there is nothing left to keep.
  useEffect(() => {
    if (submitted) return;
    onDraftChangeRef.current?.({ email, phone, name, eventDate, eventType, guestCount, message });
  }, [submitted, email, phone, name, eventDate, eventType, guestCount, message]);

  useEffect(() => {
    onScreen.current = true;
    return () => {
      onScreen.current = false;
    };
  }, []);

  // A send that did not end in the sent screen is said above the form, which a
  // phone has scrolled out of view from Send. And Send, switched off while it
  // worked, dropped the keyboard: it takes it back.
  useEffect(() => {
    if (givenBack === 0) return;
    errorRef.current?.scrollIntoView({ block: "nearest" });
    if (trapRef.current?.contains(document.activeElement) !== true) {
      sendRef.current?.focus({ preventScroll: true });
    }
  }, [givenBack, trapRef]);

  // Sent: the reader is taken to the answer, which the status region below
  // also says (the planner's form does the same).
  useEffect(() => {
    if (submitted) successHeadingRef.current?.focus();
  }, [submitted]);

  // A held message: focus goes to it once its sentence is drawn beside it,
  // and the sentence is brought into view with it (review of #405, Q1).
  useEffect(() => {
    if (messageHolds === 0) return;
    messageRef.current?.focus();
    messageProblemRef.current?.scrollIntoView({ block: "nearest" });
  }, [messageHolds]);

  const emailValid = isValidEmail(email);
  const showEmailHint = emailTouched && email.trim().length > 0 && !emailValid;
  // Recomputed as the guest edits, so the number is never one they have
  // already cut (review of #405, Q2).
  const messageProblem = messageChecked ? messageLengthProblem(message) : null;

  const onSubmit = useCallback(
    (event: FormEvent): void => {
      event.preventDefault();
      setError(null);
      setEarlierUnanswered(false);
      setSends((count) => count + 1);
      if (!emailValid) {
        setEmailTouched(true);
        setError(TWIN_ENQUIRE_EMAIL_INVALID);
        emailRef.current?.focus();
        return;
      }
      // A message longer than the API takes is kept, never cut, and held
      // here with the reason beside it (review of #405, F5, Q1).
      if (messageLengthProblem(message) !== null) {
        setMessageChecked(true);
        setMessageHolds((count) => count + 1);
        return;
      }
      // The whole number the field shows: a number field takes 1e2 for 100,
      // and reading it digit by digit would stop at the e.
      const parsedGuests =
        guestCount.trim() === "" ? undefined : Math.trunc(Number(guestCount));
      const guests =
        parsedGuests !== undefined && Number.isFinite(parsedGuests) && parsedGuests >= 0
          ? parsedGuests
          : undefined;
      const address = email.trim();
      const asSent: TwinEnquiryDraft = { email, phone, name, eventDate, eventType, guestCount, message };
      latestSend.current += 1;
      const thisSend = latestSend.current;
      const giveBack = (words: string): void => {
        if (latestSend.current !== thisSend) return;
        setError(words);
        setIsSubmitting(false);
        setGivenBack((count) => count + 1);
      };
      /** Its end is known. It may have been the last that was not. */
      const isAnswered = (): void => {
        unansweredTwinEnquiries.delete(thisSend);
        if (unansweredTwinEnquiries.size === 0) setEarlierUnanswered(false);
      };
      let waitedOut = false;
      const limit = window.setTimeout(() => {
        waitedOut = true;
        unansweredTwinEnquiries.add(thisSend);
        giveBack(TWIN_ENQUIRE_UNANSWERED);
      }, ANSWER_LIMIT_MS);
      setIsSubmitting(true);
      void submitGuestEnquiry({
        // The DATABASE slug, never the twin manifest's asset slug — the two
        // namespaces differ and the asset slug 404s. See TRADES_HALL_ASSET_SLUG.
        venueSlug: TRADES_HALL_ENQUIRY_VENUE_SLUG,
        email: address,
        phone: phone.trim() !== "" ? phone.trim() : undefined,
        name: name.trim() !== "" ? name.trim() : undefined,
        eventDate: eventDate !== "" ? eventDate : undefined,
        eventType: eventType !== "" ? eventType : undefined,
        guestCount: guests,
        message: message.trim() !== "" ? message.trim() : undefined,
        ...readHiddenTrap(),
      })
        .then(() => {
          isAnswered();
          if (latestSend.current !== thisSend) {
            onSent?.(asSent, "earlier");
            return;
          }
          // The last one is in: one before it is no reason to send again.
          unansweredTwinEnquiries.clear();
          setSentTo(address);
          setSubmitted(true);
          setIsSubmitting(false);
          onSent?.(asSent, onScreen.current ? null : "last");
        })
        .catch((err: unknown) => {
          // Every word is the form's own, never the API's or the client's.
          const words = enquiryFailureWords(err, { refused: TWIN_ENQUIRE_GENERIC_ERROR, unanswered: TWIN_ENQUIRE_UNANSWERED });
          if (!enquiryWasRefused(err)) {
            // Once the form has said that nobody can tell, only a refusal says
            // more. It was counted then, and may have been let go since, with a
            // later one that arrived or with the last guest's words.
            if (waitedOut) return;
            unansweredTwinEnquiries.add(thisSend);
            giveBack(words);
            return;
          }
          isAnswered();
          if (latestSend.current !== thisSend) return;
          const others = unansweredTwinEnquiries.size > 0;
          if (!onScreen.current) onRefused?.({ limit: enquiryLimitRefusal(err, Date.now()) });
          setEarlierUnanswered(others);
          giveBack(words);
        })
        .finally(() => {
          window.clearTimeout(limit);
        });
    },
    [email, phone, name, eventDate, eventType, guestCount, message, emailValid, readHiddenTrap, onSent, onRefused],
  );

  // Not while the enquiry is on its way: closing then would hide whether it
  // arrived (the planner's form keeps the same rule). Every way out goes
  // through here, and what was typed is kept either way.
  const close = useCallback((): void => {
    if (!isSubmitting) onClose();
  }, [isSubmitting, onClose]);
  // Escape closes it wherever focus is, through the one keyboard owner; while
  // a send is on its way the layer stands down and Escape does nothing.
  useEscapeToClose(close, !isSubmitting);

  // Every press but Escape stays in the dialog. The walk listens on the
  // window, so an arrow, W or S meant for a field or a button here would walk,
  // turn or zoom the tour behind it. Escape goes on to the window, where the
  // dialog's layer answers it.
  const keepKeysInDialog = useCallback((event: KeyboardEvent): void => {
    if (event.key !== "Escape") event.stopPropagation();
  }, []);

  const onOverlayPointerDown = useCallback((event: ReactPointerEvent<HTMLDivElement>): void => {
    marginPress.current = event.target === event.currentTarget ? "began" : null;
  }, []);
  const onOverlayPointerUp = useCallback((event: ReactPointerEvent<HTMLDivElement>): void => {
    marginPress.current =
      marginPress.current === "began" && event.target === event.currentTarget ? "ended" : null;
  }, []);
  const onOverlayClick = useCallback(
    (event: ReactMouseEvent<HTMLDivElement>): void => {
      const wholePressOnMargin =
        marginPress.current === "ended" && event.target === event.currentTarget;
      marginPress.current = null;
      if (wholePressOnMargin) close();
    },
    [close],
  );

  // The outcome, said once. The region is on the page from the first frame
  // and the words are put into it when the send succeeds, so a screen reader
  // hears them arrive. Focus goes to the heading, which names the outcome; the
  // region says, in the success screen's own words, who has the enquiry and
  // where they will reply. What became of an earlier enquiry is said there too,
  // over the open form.
  // Once this form has sent one of its own, one that arrives over it is an
  // earlier one, whatever it was when it arrived.
  const hasSent = isSubmitting || givenBack > 0;
  const arrivedShown =
    arrivedBefore !== null ? ARRIVED_BEFORE_WORDS[hasSent ? "earlier" : arrivedBefore] : "";
  // Made once, as things stand when it is first said: a wait counted down in a
  // live region would be read out each minute.
  const refused = useMemo(
    () => (refusedBefore === null ? null
      : { words: refusedBeforeWords(refusedBefore, Date.now()), earlierUnanswered: unansweredTwinEnquiries.size > 0 }),
    [refusedBefore],
  );
  const refusedShown =
    refused === null || hasSent
      ? ""
      : refused.earlierUnanswered && arrivedBefore === null
        ? `${refused.words} ${EARLIER_MAY_HAVE_ARRIVED}`
        : refused.words;
  const outcome = submitted
    ? `${twinEnquireSuccessBody(venueName)} ${sentTo}`
    : `${arrivedShown} ${refusedShown}`.trim();
  const beforeIds =
    `${arrivedShown !== "" ? "vv-twin-enq-arrived-before" : ""} ${refusedShown !== "" ? "vv-twin-enq-refused-before" : ""}`.trim();

  return (
    <div
      className="vv-twin-enq-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby={submitted ? "vv-twin-enq-success-title" : "vv-twin-enq-title"}
      aria-describedby={!submitted && beforeIds !== "" ? beforeIds : undefined}
      tabIndex={-1}
      onPointerDown={onOverlayPointerDown}
      onPointerUp={onOverlayPointerUp}
      onClick={onOverlayClick}
      onKeyDown={keepKeysInDialog}
    >
      <div
        ref={trapRef}
        className={submitted ? "vv-twin-enq-panel vv-twin-enq-panel--success" : "vv-twin-enq-panel"}
        onClick={(event) => {
          event.stopPropagation();
        }}
      >
        <p className="vv-sr-only" role="status" aria-live="polite" aria-atomic="true">
          {outcome}
        </p>
        {submitted ? (
          <Fragment key="sent">
            <div className="vv-twin-enq-check" aria-hidden>
              ✓
            </div>
            <h2
              ref={successHeadingRef}
              id="vv-twin-enq-success-title"
              className="vv-twin-enq-title"
              tabIndex={-1}
            >
              {TWIN_ENQUIRE_SUCCESS_TITLE}
            </h2>
            <p className="vv-twin-enq-sub">{twinEnquireSuccessBody(venueName)}</p>
            <p className="vv-twin-enq-email">{sentTo}</p>
            <button type="button" className="vv-twin-enq-submit" onClick={close}>
              {TWIN_ENQUIRE_DONE}
            </button>
          </Fragment>
        ) : (
          <Fragment key="form">
            <button
              type="button"
              className="vv-twin-enq-close"
              aria-label={TWIN_ENQUIRE_CLOSE}
              disabled={isSubmitting}
              style={isSubmitting ? { opacity: 0.6, cursor: "wait" } : undefined}
              onClick={close}
            >
              ×
            </button>
            <p className="vv-twin-enq-eyebrow">{TWIN_ENQUIRE_EYEBROW}</p>
            <h2 id="vv-twin-enq-title" className="vv-twin-enq-title">
              {twinEnquireTitle(venueName)}
            </h2>
            <p className="vv-twin-enq-sub">{TWIN_ENQUIRE_SUBHEAD}</p>
            {arrivedShown !== "" && (
              <p id="vv-twin-enq-arrived-before" className="vv-twin-enq-sub">
                {arrivedShown}
              </p>
            )}
            {refusedShown !== "" && (
              <div id="vv-twin-enq-refused-before" className="vv-twin-enq-error">
                {refusedShown}
              </div>
            )}

            {/* What Send found, spoken even when focus does not move (Enter in
                the email field). A new alert each Send, so the same problem
                found again is heard again (review of #405, F1). */}
            {error !== null && (
              <div key={sends} ref={errorRef} role="alert" className="vv-twin-enq-error">
                {earlierUnanswered ? `${error} ${EARLIER_MAY_HAVE_ARRIVED}` : error}
              </div>
            )}

            <form onSubmit={onSubmit} data-testid="twin-enquiry-form">
              <label className="vv-twin-enq-label" htmlFor="tw-enq-email">
                Email *
              </label>
              <input
                ref={emailRef}
                id="tw-enq-email"
                type="email"
                required
                autoComplete="email"
                className="vv-twin-enq-input"
                value={email}
                onChange={(event) => {
                  setEmail(event.target.value);
                }}
                onBlur={() => {
                  setEmailTouched(true);
                }}
                placeholder="you@example.com"
              />
              {showEmailHint && (
                <div className="vv-twin-enq-hint">Almost — just needs a valid email address</div>
              )}

              <div className="vv-twin-enq-row">
                <div>
                  <label className="vv-twin-enq-label" htmlFor="tw-enq-name">
                    Your name
                  </label>
                  <input
                    id="tw-enq-name"
                    type="text"
                    autoComplete="name"
                    maxLength={GUEST_ENQUIRY_LIMITS.nameLength}
                    className="vv-twin-enq-input"
                    value={name}
                    onChange={(event) => {
                      setName(event.target.value);
                    }}
                    placeholder="Name or organisation"
                  />
                </div>
                <div>
                  <label className="vv-twin-enq-label" htmlFor="tw-enq-phone">
                    Phone
                  </label>
                  <input
                    id="tw-enq-phone"
                    type="tel"
                    autoComplete="tel"
                    maxLength={GUEST_ENQUIRY_LIMITS.phoneLength}
                    className="vv-twin-enq-input"
                    value={phone}
                    onChange={(event) => {
                      setPhone(event.target.value);
                    }}
                    placeholder="+44 …"
                  />
                </div>
              </div>

              <div className="vv-twin-enq-row">
                <div>
                  <label className="vv-twin-enq-label" htmlFor="tw-enq-date">
                    Event date
                  </label>
                  {/* No date before the guest's own today (Blake, 13 November
                      2026): the browser refuses one in its own words. */}
                  <input
                    ref={dateRef}
                    id="tw-enq-date"
                    type="date"
                    min={guestToday()}
                    max={GUEST_ENQUIRY_LATEST_EVENT_DATE}
                    className="vv-twin-enq-input"
                    value={eventDate}
                    onChange={(event) => {
                      setEventDate(event.target.value);
                    }}
                  />
                </div>
                <div>
                  <label className="vv-twin-enq-label" htmlFor="tw-enq-guests">
                    Guests
                  </label>
                  <input
                    id="tw-enq-guests"
                    type="number"
                    min="0"
                    max={GUEST_ENQUIRY_LIMITS.guestCount}
                    className="vv-twin-enq-input"
                    value={guestCount}
                    onChange={(event) => {
                      setGuestCount(event.target.value);
                    }}
                    placeholder="Approx."
                  />
                </div>
              </div>

              <label className="vv-twin-enq-label" htmlFor="tw-enq-type">
                Event type
              </label>
              <select
                id="tw-enq-type"
                className="vv-twin-enq-input vv-twin-enq-select"
                value={eventType}
                onChange={(event) => {
                  setEventType(event.target.value);
                }}
              >
                <option value="">What are you planning?</option>
                <option value="wedding">Wedding</option>
                <option value="corporate">Corporate event</option>
                <option value="ceremony">Ceremony</option>
                <option value="concert">Concert or performance</option>
                <option value="private">Private celebration</option>
                <option value="other">Something else</option>
              </select>

              <label className="vv-twin-enq-label" htmlFor="tw-enq-message">
                Anything else?
              </label>
              {/* Beside the message, where focus lands, never only above the
                  form, which a phone has scrolled out of view (review of #405,
                  Q1). An alert at each Send that holds it; a plain line, its
                  number following the message, once the guest edits (Q2). */}
              {messageProblem !== null && (
                <p
                  key={messageHolds}
                  ref={messageProblemRef}
                  id="tw-enq-message-problem"
                  className="vv-twin-enq-error vv-twin-enq-error--field"
                  role={messageHolds > 0 ? "alert" : undefined}
                >
                  {messageProblem}
                </p>
              )}
              <textarea
                ref={messageRef}
                id="tw-enq-message"
                className="vv-twin-enq-input vv-twin-enq-textarea"
                value={message}
                aria-invalid={messageProblem !== null}
                aria-describedby={messageProblem !== null ? "tw-enq-message-problem" : undefined}
                onChange={(event) => {
                  setMessage(event.target.value);
                  setMessageHolds(0);
                }}
                placeholder="Tell us about your event"
              />

              <EnquiryTrapField inputRef={hiddenFieldRef} />

              <button
                ref={sendRef}
                type="submit"
                className="vv-twin-enq-submit"
                disabled={isSubmitting}
                aria-busy={isSubmitting}
                onClick={() => {
                  // Today is read as Send checks the form, never only when it was
                  // drawn: a form left open past midnight takes the new day. The
                  // click comes before the browser checks the fields (Enter in a
                  // field clicks this button too).
                  if (dateRef.current !== null) dateRef.current.min = guestToday();
                }}
              >
                {isSubmitting && <ActivityIndicator size={18} />}
                {isSubmitting ? TWIN_ENQUIRE_SENDING : TWIN_ENQUIRE_CTA}
              </button>
              <p className="vv-twin-enq-trust">{TWIN_ENQUIRE_TRUST}</p>
            </form>
          </Fragment>
        )}
      </div>
    </div>
  );
}
