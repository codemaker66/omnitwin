import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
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
import { enquiryFailureWords, enquiryWasRefused } from "../api/enquiry-limit-words.js";
import { useFocusTrap } from "../lib/use-focus-trap.js";
import { isValidEmail } from "../lib/email-validation.js";
import { guestToday } from "../lib/guest-today.js";
import { messageLengthProblem } from "../lib/enquiry-message-length.js";
import {
  forgetTwinDraftIfSent,
  readTwinDraft,
  storeTwinDraft,
  twinSendGoesOut,
  twinSendRefused,
  twinSendsUnanswered,
  type TwinEnquiryDraft,
} from "./twin-enquiry-draft.js";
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

// -----------------------------------------------------------------------------
// TwinEnquiryModal — the one-click, stay-in-the-twin enquiry (finding [2]).
//
// A lean venue-context form: no planner, no config, no layout summary — just
// contact details posted with the venueSlug, which the public /public/enquiries
// endpoint anchors to the venue and routes to its hallkeepers (a real, DB-
// persisted lead, not a mailto). Deliberately self-contained rather than forking
// the planner's GuestEnquiryModal, which is coupled to placement/room stores the
// twin does not have. Focus-trapped, Escape/overlay to close, email required.
// What the guest types is kept for the tab until it is sent, so closing the
// form, to wait out a refusal or by a stray click, loses none of it.
// -----------------------------------------------------------------------------

export interface TwinEnquiryModalProps {
  readonly venueName: string;
  readonly onClose: () => void;
}

export function TwinEnquiryModal({
  venueName,
  onClose,
}: TwinEnquiryModalProps): ReactElement {
  const [draft] = useState(readTwinDraft);
  const [email, setEmail] = useState(draft.email);
  const [phone, setPhone] = useState(draft.phone);
  const [name, setName] = useState(draft.name);
  const [eventDate, setEventDate] = useState(draft.eventDate);
  const [eventType, setEventType] = useState(draft.eventType);
  const [guestCount, setGuestCount] = useState(draft.guestCount);
  const [message, setMessage] = useState(draft.message);
  // A form opened again after a send with no answer says so first: with the
  // draft back in its fields it would read as never sent.
  const [error, setError] = useState<string | null>(() => (twinSendsUnanswered() > 0 ? TWIN_ENQUIRE_UNANSWERED : null));
  const [emailTouched, setEmailTouched] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  /** The address the enquiry went to, as sent: the field may have changed while it was on its way. */
  const [sentTo, setSentTo] = useState("");
  /** Counts Sends; the alert below is a new one each Send (review of #405, F1). */
  const [sends, setSends] = useState(0);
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
  const trapRef = useFocusTrap<HTMLDivElement>();
  // The hidden field no person reaches, and how long the form is open. A form
  // that opens with what this guest typed before in this tab (a kept draft,
  // perhaps after waiting out a refusal) may rightly be sent at once, so it
  // sends no time, as the planner's does; the hidden field is sent all the same.
  const { inputRef: hiddenFieldRef, read: readHiddenTrap } = useEnquiryTrap(
    Object.values(draft).every((value) => value === ""),
  );

  // Each change is kept for this tab until the enquiry is sent (twin-enquiry-draft.ts).
  useEffect(() => {
    if (submitted) return;
    storeTwinDraft({ email, phone, name, eventDate, eventType, guestCount, message });
  }, [submitted, email, phone, name, eventDate, eventType, guestCount, message]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      emailRef.current?.focus();
    }, 80);
    return () => {
      window.clearTimeout(timer);
    };
  }, []);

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
      const parsedGuests =
        guestCount.trim() === "" ? undefined : Number.parseInt(guestCount, 10);
      const guests =
        parsedGuests !== undefined && Number.isFinite(parsedGuests) && parsedGuests >= 0
          ? parsedGuests
          : undefined;
      setIsSubmitting(true);
      const sending: TwinEnquiryDraft = { email, phone, name, eventDate, eventType, guestCount, message };
      twinSendGoesOut();
      void submitGuestEnquiry({
        // The DATABASE slug, never the twin manifest's asset slug — the two
        // namespaces differ and the asset slug 404s. See TRADES_HALL_ASSET_SLUG.
        venueSlug: TRADES_HALL_ENQUIRY_VENUE_SLUG,
        email: email.trim(),
        phone: phone.trim() !== "" ? phone.trim() : undefined,
        name: name.trim() !== "" ? name.trim() : undefined,
        eventDate: eventDate !== "" ? eventDate : undefined,
        eventType: eventType !== "" ? eventType : undefined,
        guestCount: guests,
        message: message.trim() !== "" ? message.trim() : undefined,
        ...readHiddenTrap(),
      })
        .then(() => {
          // What was sent is let go; anything typed since, here or in the form
          // opened again meanwhile, is kept.
          forgetTwinDraftIfSent(sending);
          setSentTo(sending.email.trim());
          setSubmitted(true);
        })
        .catch((err: unknown) => {
          // A refusal for the route's limits says which and when to send again,
          // and a send with no answer that it may have arrived; every word is
          // the form's own, never the API's or the client's ("Validation
          // failed", "Network error").
          if (enquiryWasRefused(err)) twinSendRefused();
          setError(enquiryFailureWords(err, { refused: TWIN_ENQUIRE_GENERIC_ERROR, unanswered: TWIN_ENQUIRE_UNANSWERED }));
        })
        .finally(() => {
          setIsSubmitting(false);
        });
    },
    [email, phone, name, eventDate, eventType, guestCount, message, emailValid, readHiddenTrap],
  );

  const onKeyDown = useCallback(
    (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        onClose();
      }
    },
    [onClose],
  );

  if (submitted) {
    return (
      <div
        className="vv-twin-enq-overlay"
        role="dialog"
        aria-modal="true"
        aria-labelledby="vv-twin-enq-success-title"
        tabIndex={-1}
        onClick={onClose}
      >
        <div
          ref={trapRef}
          className="vv-twin-enq-panel vv-twin-enq-panel--success"
          onClick={(event) => {
            event.stopPropagation();
          }}
          onKeyDown={onKeyDown}
        >
          <div className="vv-twin-enq-check" aria-hidden>
            ✓
          </div>
          <h2 id="vv-twin-enq-success-title" className="vv-twin-enq-title">
            {TWIN_ENQUIRE_SUCCESS_TITLE}
          </h2>
          <p className="vv-twin-enq-sub">{twinEnquireSuccessBody(venueName)}</p>
          <p className="vv-twin-enq-email">{sentTo}</p>
          <button type="button" className="vv-twin-enq-submit" onClick={onClose}>
            {TWIN_ENQUIRE_DONE}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      className="vv-twin-enq-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="vv-twin-enq-title"
      aria-describedby={error !== null && sends === 0 ? "vv-twin-enq-problem" : undefined}
      tabIndex={-1}
      onClick={onClose}
    >
      <div
        ref={trapRef}
        className="vv-twin-enq-panel"
        onClick={(event) => {
          event.stopPropagation();
        }}
        onKeyDown={onKeyDown}
      >
        <button
          type="button"
          className="vv-twin-enq-close"
          aria-label={TWIN_ENQUIRE_CLOSE}
          onClick={onClose}
        >
          ×
        </button>
        <p className="vv-twin-enq-eyebrow">{TWIN_ENQUIRE_EYEBROW}</p>
        <h2 id="vv-twin-enq-title" className="vv-twin-enq-title">
          {twinEnquireTitle(venueName)}
        </h2>
        <p className="vv-twin-enq-sub">{TWIN_ENQUIRE_SUBHEAD}</p>

        {/* What Send found, spoken even when focus does not move (Enter in
            the email field). A new alert each Send, so the same problem
            found again is heard again (review of #405, F1). What the form
            opened with is read as the dialog's description instead. */}
        {error !== null && (
          <div key={sends} id="vv-twin-enq-problem" role={sends === 0 ? undefined : "alert"} className="vv-twin-enq-error">
            {error}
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
      </div>
    </div>
  );
}
