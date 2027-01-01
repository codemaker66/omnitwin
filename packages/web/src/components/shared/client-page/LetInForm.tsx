import { useId, type KeyboardEvent, type ReactElement, type RefObject } from "react";
import { eventInvitationLetter, type EventClientsForOffice } from "@omnitwin/types";
import { ActivityIndicator } from "../Activity.js";
import { CANNOT_OPEN, CAN_OPEN, NO_LETTER_FROM_HERE, TELL_THEM_YOURSELF, called, fromSaid, letInPress, noLetterSaid } from "./client-page-words.js";
import { addressTyped, aimOf, nameTyped, waits, type LetInDraft } from "./let-in-draft.js";

// ---------------------------------------------------------------------------
// The one form that lets somebody in: whom, what they will be able to open and
// what not, and the letter exactly as it will go, or that none does. Opened
// from the venue's own records it is filled in, and one press does it.
// ---------------------------------------------------------------------------

/** The letter's words as they go. Its button is shown as one, and is nothing to press. */
function Letter({ clients, name, email }: { readonly clients: EventClientsForOffice; readonly name: string | null; readonly email: string | null }): ReactElement {
  const letter = eventInvitationLetter({ ...clients.letter, name, email: email ?? "their address" });
  const { answersTo, testVenue } = clients.sending;
  const paragraphs = (text: string): readonly ReactElement[] => text.split("\n\n").map((paragraph) => <p key={paragraph}>{paragraph}</p>);
  return (
    <section className="client-letter" aria-label="The letter they get">
      <dl className="client-letter__head">
        <div><dt>To</dt><dd>{testVenue ? "The venue’s own address: this is a test venue, so nothing goes to the client." : email ?? "Write their address first."}</dd></div>
        <div><dt>Subject</dt><dd>{letter.subject}</dd></div>
        <div><dt>Answers</dt><dd>Come to {answersTo}</dd></div>
      </dl>
      <div className="client-letter__words">
        {paragraphs(letter.opening)}
        <p><span className="client-letter__button">{letter.button}</span> <span className="client-letter__mark">(a button)</span></p>
        {paragraphs(letter.closing)}
      </div>
    </section>
  );
}

export function LetInForm({ clients, draft, judged, formRef, onType, onJudge, onSend, onPutAway }: {
  readonly clients: EventClientsForOffice;
  readonly draft: LetInDraft;
  /** The address is judged once they have left its box, or pressed. */
  readonly judged: boolean;
  readonly formRef: RefObject<HTMLFormElement>;
  readonly onType: (field: "name" | "email", text: string) => void;
  readonly onJudge: () => void;
  readonly onSend: () => void;
  readonly onPutAway: () => void;
}): ReactElement {
  const id = useId();
  const { sending, insteadOf, known } = draft;
  const [name, email] = [nameTyped(draft.name), addressTyped(draft.email)];
  const { refusal } = clients.sending;
  const aim = aimOf(draft, clients.participants);
  const { there, does, tells } = aim;
  const fault = judged && email === null ? (draft.email.trim() === "" ? "Write their email address." : "This is not a whole email address yet.") : null;
  const from = known !== null && email === known.email ? `${fromSaid(known)} ` : "";
  const filledFor = draft.filled.email === "" ? null : called({ name: nameTyped(draft.filled.name), email: draft.filled.email });
  const title = filledFor === null ? "Let somebody in to this event’s page" : insteadOf === null ? `Let ${filledFor} in to this event’s page` : `Put ${filledFor}’s address right`;
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== "Escape") return;
    // It puts away a form as it opened, and never what somebody has typed.
    event.stopPropagation();
    if (!waits(draft)) onPutAway();
  };
  return (
    <form ref={formRef} className="client-let-in" aria-labelledby={`${id}-title`} noValidate onKeyDown={onKeyDown}
      onSubmit={(event) => { event.preventDefault(); onSend(); }}>
      <div className="client-let-in__who">
        <h3 id={`${id}-title`} className="client-let-in__title" tabIndex={-1}>{title}</h3>
        <div className="client-let-in__box">
          <label htmlFor={`${id}-name`}>Their name</label>
          <input id={`${id}-name`} name="name" autoComplete="off" maxLength={200} value={draft.name} readOnly={sending} aria-describedby={`${id}-name-hint`}
            onChange={(event) => { onType("name", event.target.value); }} />
          <p id={`${id}-name-hint`} className="client-let-in__hint">{tells && refusal === null ? "The letter greets them by it. " : ""}It can be left out.</p>
        </div>
        <div className="client-let-in__box">
          <label htmlFor={`${id}-email`}>Their email address</label>
          <input id={`${id}-email`} name="email" type="email" inputMode="email" autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={255}
            value={draft.email} readOnly={sending} aria-invalid={fault !== null} aria-describedby={fault === null ? `${id}-email-hint` : `${id}-fault ${id}-email-hint`}
            onChange={(event) => { onType("email", event.target.value); }} onBlur={() => { if (draft.email.trim() !== "") onJudge(); }} />
          {fault !== null && <p id={`${id}-fault`} className="client-let-in__fault">{fault}</p>}
          <p id={`${id}-email-hint`} className="client-let-in__hint">{from}They sign in with this address.</p>
        </div>
        <dl className="client-let-in__opens">
          <div><dt>They can open</dt><dd>{CAN_OPEN}</dd></div>
          <div><dt>They cannot open</dt><dd>{CANNOT_OPEN}</dd></div>
        </dl>
        {insteadOf !== null && does === "puts right" && (
          <p className="client-let-in__note">{insteadOf.email} is taken off{there === null || there.id === insteadOf.id ? " as the new address is let in" : ""}.</p>
        )}
      </div>
      <div className="client-let-in__letter">
        {!tells ? <p className="client-let-in__none">{noLetterSaid(aim, insteadOf)}</p>
          : refusal === null ? <Letter clients={clients} name={there === null ? name : there.name} email={email} />
            : <p className="client-let-in__none">{NO_LETTER_FROM_HERE[refusal]} {TELL_THEM_YOURSELF}</p>}
      </div>
      <div className="client-let-in__press">
        <p className="client-let-in__said" role="alert">{draft.said}</p>
        <div className="client-page__actions">
          <button type="submit" className="client-page__cta" aria-disabled={sending} aria-busy={sending}>
            {sending && <ActivityIndicator size={18} />}
            {sending ? (does === "lets in" ? "Letting them in…" : "Putting it right…") : letInPress(refusal, aim)}
          </button>
          <button type="button" className="client-page__quiet" aria-disabled={sending} onClick={() => { if (!sending) onPutAway(); }}>Not now</button>
        </div>
      </div>
    </form>
  );
}
