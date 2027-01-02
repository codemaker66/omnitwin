import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type FormEvent, type ReactElement, type ReactNode } from "react";
import {
  PAYMENT_METHODS, PAYMENT_NOTE_MAX, PAYMENT_REFERENCE_MAX, PAYMENT_REVERSAL_REASONS,
  type DepositRequestView, type PaymentCheck, type PaymentDirection, type PaymentMethod, type PaymentWritten, type ProposalPayments, type RecordedPayment,
} from "@omnitwin/types";
import type { DeskProposal } from "../../../api/proposals.js";
import { formatMinorAsCurrency } from "../../../lib/money-input.js";
import { allRecords } from "../../../lib/payment-words.js";
import { useFigureFault } from "../../../hooks/use-figure-fault.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { ActivityIndicator, ActivityStatus } from "../../shared/Activity.js";
import { OutOfDate } from "./OutOfDate.js";
import { focusIsFree } from "./TemplatePicker.js";
import {
  REVERSAL_REASON_WORDS, alikeLead, alikeWords, amountRefusal, checkWords, heldWords, keptWords, moreAlikeWords, movedTo, namedWords, overLeft, overWords,
  paymentAmount, paymentBody, paymentLine, paymentPlace, placeKey, placeNamed, placesFor, sayWhichBody, startPayment, startWhich, takeBackBody, takenBackWords, writtenByWords,
  type AlikeCheck, type FormFault, type PaymentForm, type PaymentPlace, type PaymentWords, type TakeBackForm, type WhichForm,
} from "./payment-format.js";
import { isHeld, onPaymentPressEnd, openedWork, pressPayment, watchPayments, type PaymentSend, type PaymentWork } from "./payment-press.js";
import { recallPaymentWork, rememberPaymentWork, subscribeKept } from "./proposal-memory.js";
import { linkShows } from "./proposals-desk-format.js";
import { notReadWords, type ReadFailure } from "./use-after-limit.js";

// ---------------------------------------------------------------------------
// Payments the venue took itself, on an accepted proposal: a bank transfer, a
// card over the phone, cash, a cheque. A booker writes one down in the place
// it is read, with the deposit's amount, today and a bank transfer already
// filled in, so the usual one takes no typing. Nothing here moves money,
// tells the client or changes the Diary.
//
// A record is never edited or removed. One that is wrong is taken back,
// saying why, and stays in the list as taken back. Money given back names the
// payment it was of; of a record that does not, that can be said here.
//
// The form and where its press stands are kept for the person and the
// proposal (proposal-memory.ts, payment-press.ts): leaving the proposal loses
// neither, and an answer that was lost is asked for again under the same key.
// ---------------------------------------------------------------------------

export type PaymentsLoad =
  | { readonly kind: "loading" }
  | { readonly kind: "error"; readonly failure?: ReadFailure }
  | { readonly kind: "ready"; readonly view: ProposalPayments; readonly stale: boolean; readonly failure?: ReadFailure };

const METHOD_CHOICES: Readonly<Record<PaymentMethod, string>> = {
  bank_transfer: "Bank transfer", card: "Card, over the phone or at the desk", cash: "Cash", cheque: "Cheque",
};

const HEADING: Readonly<Record<PaymentDirection, string>> = { received: "Record a payment", given_back: "Record money given back" };

/** The place the keyboard goes next, named by the element's own `data-goes`. */
type Goes = "heading" | "form" | "question" | "stopped";

export function RecordedPayments({ proposal, load, agrees = false, requests, onRead, onOpened, onWritten, openForm = false, onFormOpened }: {
  readonly proposal: DeskProposal;
  readonly load: PaymentsLoad;
  /** The accepted version agrees payments, so a read that failed leaves unsaid what is due. */
  readonly agrees?: boolean;
  /** The deposits asked for on the proposal; null until they are read, when nobody can say what a payment is for. */
  readonly requests: readonly DepositRequestView[] | null;
  /** Reads the payments again; settles when that read has ended. */
  readonly onRead: () => Promise<void>;
  /** A form was opened: the payments and the deposit are read again beneath it, as either can have changed since. */
  readonly onOpened: () => void;
  /** A press has ended: its record, or null when none was made. */
  readonly onWritten: (written: PaymentWritten | null) => void;
  /** The proposal was opened to write a payment down: its form opens by itself, once. */
  readonly openForm?: boolean;
  readonly onFormOpened?: () => void;
}): ReactElement {
  const headingId = useId();
  const person = useAuthStore((state) => state.user?.id ?? "");
  const work = useSyncExternalStore(subscribeKept, () => recallPaymentWork(person, proposal.id));
  const [said, setSaid] = useState<string | null>(null);
  const sectionRef = useRef<HTMLElement>(null);
  const goes = useRef<Goes | null>(null);

  useEffect(() => watchPayments(person, proposal.id), [person, proposal.id]);
  useEffect(() => onPaymentPressEnd(person, proposal.id, (written, rest) => {
    if (written !== null) setSaid(keptWords(written, rest));
    // The keyboard follows only somebody who is still at the form.
    if (sectionRef.current?.contains(document.activeElement) === true) goes.current = written === null ? "stopped" : rest === null ? "heading" : "form";
    onWritten(written);
  }), [person, proposal.id, onWritten]);
  // The place is there only once the state that draws it has been drawn.
  useLayoutEffect(() => {
    if (goes.current === null) return;
    const place = sectionRef.current?.querySelector<HTMLElement>(`[data-goes="${goes.current}"]`) ?? null;
    if (place === null) return;
    goes.current = null;
    place.focus({ preventScroll: true });
    place.scrollIntoView({ block: "nearest" });
  });

  const keep = useCallback((next: PaymentWork | null): void => { rememberPaymentWork(person, proposal.id, next); }, [person, proposal.id]);
  const open = (form: PaymentWords): void => {
    setSaid(null);
    goes.current = "form";
    keep(openedWork(form));
    onOpened();
  };
  const close = (): void => {
    goes.current = "heading";
    const unheard = work?.state.kind === "unheard";
    keep(null);
    // Nobody could say whether it went through: the list is where to look, so it is read now.
    if (unheard) onWritten(null);
  };
  const send = (what: PaymentSend, saidYesTo?: readonly string[]): void => {
    setSaid(null);
    void pressPayment({ person, proposal, send: what, saidYesTo });
  };

  const view = load.kind === "ready" ? load.view : null;
  const records = view === null ? [] : allRecords(view);
  const held = view === null ? null
    : records.length === 0 ? "None written down yet. A bank transfer, a card taken over the phone, cash or a cheque goes here." : heldWords(view);
  const form = work?.form ?? null;
  const isOpen = form !== null && (form.kind === "record" || records.some(({ id }) => id === form.paymentId));
  /** The money was of a payment that is in no list, as nobody wrote it down: that comes first. */
  const missing = view === null || !view.open || requests === null ? null : (after: string): void => {
    open(startPayment("received", placesFor("received", requests, view), view.today));
    setSaid(`Write that payment down first, and then ${after}`);
  };

  // A form nobody has touched yet starts afresh from what has been read since:
  // a deposit part paid meanwhile, or a page left open over midnight.
  useEffect(() => {
    if (work === null || work.form.kind !== "record" || work.unsaved || work.state.kind !== "writing" || view === null || requests === null) return;
    const fresh = startPayment(work.form.direction, placesFor(work.form.direction, requests, view), view.today);
    if (JSON.stringify(fresh) !== JSON.stringify(work.form)) keep({ ...work, form: fresh });
  }, [work, view, requests, keep]);

  // Opened for this: the form is there as soon as it can be filled in. What
  // was typed here before stands as it is, and somebody who is at work
  // elsewhere in the proposal by then keeps the keyboard.
  useEffect(() => {
    if (!openForm) return;
    if (load.kind === "error") { onFormOpened?.(); return; }
    if (view === null || requests === null) return;
    if (view.open) {
      if (focusIsFree(null, sectionRef.current)) goes.current = work === null || work.state.kind === "writing" ? "form" : work.state.kind === "asked" ? "question" : "stopped";
      if (work === null) keep(openedWork(startPayment("received", placesFor("received", requests, view), view.today)));
    }
    onFormOpened?.();
  }, [openForm, load.kind, view, requests, work, keep, onFormOpened]);

  return (
    <section ref={sectionRef} className="enq-section pr-pay" aria-labelledby={headingId} data-testid="recorded-payments">
      <h3 id={headingId} tabIndex={-1} data-goes="heading">Payments the venue took itself</h3>
      {load.kind === "loading" && <ActivityStatus>Reading the payments…</ActivityStatus>}
      {load.kind === "error" && (
        <>
          <p className="enq-confirm__error" role="alert">{notReadWords(load.failure ?? "failed", agrees ? "What is due, and the payments the venue wrote down, could not be read." : "The payments the venue wrote down could not be read.")}</p>
          <div className="enq-actions"><button type="button" className="enq-quiet" onClick={() => { goes.current = "heading"; void onRead(); }}>Try again</button></div>
        </>
      )}
      {load.kind === "ready" && load.stale && <OutOfDate what="The list of payments" failure={load.failure} onRead={onRead} />}
      <p className="pr-pay__said" role="status" data-testid="payment-said">{said}</p>
      {view !== null && (
        <>
          {held !== null && <p className="pr-pay__held" data-testid="payments-held">{held}</p>}
          {work !== null && work.form.kind === "record" && requests !== null && (
            <RecordForm key={work.form.direction} proposal={proposal} work={work} form={work.form} places={placesFor(work.form.direction, requests, view)} today={view.today} currency={view.currency}
              onChange={keep} onClose={close} onSend={send} onQuestion={() => { goes.current = "form"; }} onMissing={missing} />
          )}
          {!isOpen && view.open && requests !== null && (
            <div className="enq-actions">
              <button type="button" className="enq-cta" data-testid="record-payment"
                onClick={() => { open(startPayment("received", placesFor("received", requests, view), view.today)); }}>Record a payment</button>
              {placesFor("given_back", requests, view).length > 0 && (
                <button type="button" className="enq-quiet" data-testid="record-given-back"
                  onClick={() => { open(startPayment("given_back", placesFor("given_back", requests, view), view.today)); }}>Record money given back</button>
              )}
            </div>
          )}
          {!isOpen && requests === null && <p className="enq-next__hint">One can be written down once the deposit above has been read.</p>}
          {records.length > 0 && (
            <ul className="pr-pay__list">
              {records.map((payment) => (
                <Payment key={payment.id} payment={payment} requests={requests}>
                  {work !== null && work.form.kind === "take back" && work.form.paymentId === payment.id
                    && <TakeBack proposal={proposal} work={work} form={work.form} payment={payment} onChange={keep} onClose={close} onSend={send} />}
                  {work !== null && work.form.kind === "which" && work.form.paymentId === payment.id
                    && <SayWhich proposal={proposal} work={work} form={work.form} payment={payment} onChange={keep} onClose={close} onSend={send} onMissing={missing} />}
                  {!isOpen && payment.takenBack === null && (
                    <>
                      {payment.couldBe !== undefined && payment.couldBe.length > 0 && (
                        <button type="button" className="enq-quiet pr-pay__which" aria-label={`Say which payment it was: ${paymentLine(payment)}`}
                          onClick={() => { open(startWhich(payment)); }}>Say which payment it was</button>
                      )}
                      <button type="button" className="enq-quiet pr-pay__take-back" aria-label={`Take this record back: ${paymentLine(payment)}`}
                        onClick={() => { open({ kind: "take back", paymentId: payment.id, reason: null, note: "" }); }}>Take this record back</button>
                    </>
                  )}
                </Payment>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}

/** One record: the money, what it was for, and who wrote it down. */
function Payment({ payment, requests, children }: {
  readonly payment: RecordedPayment;
  readonly requests: readonly DepositRequestView[] | null;
  readonly children: ReactNode;
}): ReactElement {
  const deposit = requests?.find((request) => request.id === payment.depositRequestId) ?? null;
  const { takenBack: taken, returnOf, couldBe } = payment;
  return (
    <li className="pr-pay__one" data-taken-back={taken !== null}>
      <p className="pr-pay__line">{taken !== null && <span className="vv-sr-only">Taken back: </span>}{paymentLine(payment)}</p>
      {deposit !== null && <p className="pr-pay__note">For the deposit of {formatMinorAsCurrency(deposit.amountMinor, deposit.currency)}.</p>}
      {returnOf !== undefined && <p className="pr-pay__note">Of the {namedWords(returnOf, payment.currency)}.</p>}
      {couldBe !== undefined && (
        <p className="pr-pay__note">{couldBe.length > 0 ? "It is not said which payment this was."
          : "It is not said which payment this was, and it is more than is left of any one. Take this record back, and write down what went back of each."}</p>
      )}
      {payment.reference !== null && <p className="pr-pay__note">Reference: {payment.reference}</p>}
      {payment.note !== null && <p className="pr-pay__note">{payment.note}</p>}
      {payment.wordsRemoved && <p className="pr-pay__note">Its reference and note were removed with a person&rsquo;s details.</p>}
      <p className="pr-pay__by">{writtenByWords(payment)}</p>
      {taken !== null && <p className="pr-pay__taken">{takenBackWords(taken)}{taken.note === null ? "" : ` ${taken.note}`}{taken.wordsRemoved ? " Its note was removed with a person’s details." : ""}</p>}
      {children}
    </li>
  );
}

// ---------------------------------------------------------------------------
// The forms
// ---------------------------------------------------------------------------

interface FormProps {
  readonly proposal: DeskProposal;
  readonly work: PaymentWork;
  readonly onChange: (next: PaymentWork) => void;
  readonly onClose: () => void;
  readonly onSend: (what: PaymentSend, saidYesTo?: readonly string[]) => void;
}

/** A form changed: whatever an answer had said of it before no longer stands. */
function changed(work: PaymentWork, form: PaymentWords): PaymentWork {
  return { ...work, form, unsaved: true, state: { kind: "writing" } };
}

/** Leads from a list of payments to writing down one that it lacks; null while nobody can write one down. */
type OnMissing = ((after: string) => void) | null;

/** The last line of a list of payments. Of a payment that nobody wrote down, no name above it is right. */
function NotHere({ held, after, onMissing }: { readonly held: boolean; readonly after: string; readonly onMissing: OnMissing }): ReactElement | null {
  return held || onMissing === null ? null
    : <div className="enq-actions"><button type="button" className="enq-quiet" onClick={() => { onMissing(after); }}>It is not here: write it down first</button></div>;
}

function RecordForm({ proposal, work, form, places, today, currency, onChange, onClose, onSend, onQuestion, onMissing }: FormProps & {
  readonly form: PaymentForm;
  readonly places: readonly PaymentPlace[];
  readonly today: string;
  readonly currency: string;
  /** The question is let go of: the keyboard goes back to the form. */
  readonly onQuestion: () => void;
  readonly onMissing: OnMissing;
}): ReactElement {
  const ids = { heading: useId(), amount: useId(), day: useId(), reference: useId(), note: useId(), place: useId(), method: useId(), fault: useId() };
  const [fault, setFault] = useState<FormFault | null>(null);
  const figure = useFigureFault(form.amount, paymentAmount, amountRefusal);
  const held = isHeld(work);
  const received = form.direction === "received";
  const amountMinor = paymentAmount(form.amount);
  const change = (next: PaymentForm): void => {
    if (held) return;
    setFault(null);
    onChange(changed(work, next));
  };
  const press = (saidYesTo?: readonly string[], what: PaymentForm = form): void => {
    if (held) return;
    const made = paymentBody(what, places);
    if ("fault" in made) {
      if (made.fault.field === "amount") figure.refuse();
      setFault(made.fault);
      document.getElementById(ids[made.fault.field === "reason" ? "note" : made.fault.field])?.focus();
      return;
    }
    onSend({ kind: "record", ...made }, saidYesTo);
  };
  const wrong = (field: FormFault["field"]): string | null => (fault?.field === field ? fault.words : null);
  const amountWrong = figure.fault ?? wrong("amount");
  // What is on its way, or may be on record, stands as it was sent, and is not offered another choice.
  const named = held ? places.find((place) => placeKey(place) === placeKey(form)) ?? null : placeNamed(form, places);
  const ofPayments = places.some(({ of }) => of !== undefined);
  const choosing = places.length > 1 || (!held && named === null) || ofPayments;
  const over = overLeft(form, places);
  if (places.length === 0 && !held) {
    return (
      <div className="pr-pay__form">
        <p className="enq-next__hint" tabIndex={-1} data-goes="stopped">No money is recorded as held on this proposal now, so none can be written down as given back.</p>
        <div className="enq-actions"><button type="button" className="enq-quiet" onClick={onClose}>Close</button></div>
      </div>
    );
  }
  const does = amountMinor === null ? received ? "Record the payment" : "Record the money given back"
    : `Record ${formatMinorAsCurrency(over?.leftMinor ?? amountMinor, currency)} ${received ? "received" : "given back"}`;
  return (
    <form className="pr-pay__form" noValidate aria-labelledby={ids.heading} data-held={held} data-testid="payment-form"
      onSubmit={(event: FormEvent) => { event.preventDefault(); if (work.state.kind !== "asked") press(); }}>
      <h4 id={ids.heading} tabIndex={-1} data-goes="form">{HEADING[form.direction]}</h4>
      <p className="enq-next__hint">{received
        ? "This writes down money the venue already has. Nothing is charged or sent, and the Diary stays as it is."
        : "This writes down money the venue has already sent back. It moves no money itself."}</p>
      {choosing && (
        <fieldset className="pr-deposit__basis pr-pay__choices" id={ids.place} tabIndex={-1} aria-describedby={wrong("place") === null ? undefined : ids.fault}>
          <legend>{received ? "What it is for" : ofPayments ? "Which payment it was" : "Where it is taken from"}</legend>
          {places.map((place) => (
            <label key={placeKey(place) ?? "none"}>
              <input type="radio" name={ids.place} checked={named === place} aria-disabled={held}
                onChange={() => { change(movedTo(form, places, place)); }} /> {place.words}
            </label>
          ))}
          {ofPayments && <NotHere held={held} after="the money given back. Of that, nothing is recorded yet." onMissing={onMissing} />}
        </fieldset>
      )}
      {wrong("place") !== null && <p className="enq-confirm__error" id={ids.fault} role="alert">{wrong("place")}</p>}
      <label className="pr-field" htmlFor={ids.amount}>
        Amount in pounds
        <input id={ids.amount} inputMode="decimal" autoComplete="off" value={form.amount} placeholder="625.00" readOnly={held} data-testid="payment-amount"
          onBlur={figure.leave} onChange={(event) => { change({ ...form, amount: event.target.value }); }}
          aria-invalid={amountWrong !== null} aria-describedby={amountWrong === null ? undefined : figure.faultId} />
      </label>
      {amountWrong !== null && <p className="enq-confirm__error" id={figure.faultId} role="alert">{amountWrong}</p>}
      {amountWrong === null && over !== null && over.others.length > 0 && <p className="enq-next__hint" role="status">{overWords(over, currency)}</p>}
      <fieldset className="pr-deposit__basis pr-pay__choices">
        <legend>{received ? "How it was paid" : "How it was given back"}</legend>
        {PAYMENT_METHODS.map((method) => (
          <label key={method}>
            <input type="radio" name={ids.method} checked={form.method === method} aria-disabled={held}
              onChange={() => { change({ ...form, method }); }} /> {METHOD_CHOICES[method]}
          </label>
        ))}
      </fieldset>
      <label className="pr-field pr-pay__day" htmlFor={ids.day}>
        The day the money moved
        <input id={ids.day} type="date" value={form.paidOn} max={today} readOnly={held} data-testid="payment-day"
          onChange={(event) => { change({ ...form, paidOn: event.target.value }); }}
          aria-invalid={wrong("day") !== null} aria-describedby={wrong("day") === null ? undefined : ids.fault} />
      </label>
      {wrong("day") !== null && <p className="enq-confirm__error" id={ids.fault} role="alert">{wrong("day")}</p>}
      <label className="pr-field" htmlFor={ids.reference}>
        Reference, if there is one
        <input id={ids.reference} autoComplete="off" value={form.reference} maxLength={PAYMENT_REFERENCE_MAX} readOnly={held} data-testid="payment-reference"
          onChange={(event) => { change({ ...form, reference: event.target.value }); }}
          aria-invalid={wrong("reference") !== null} aria-describedby={wrong("reference") === null ? undefined : ids.fault} />
      </label>
      {wrong("reference") !== null && <p className="enq-confirm__error" id={ids.fault} role="alert">{wrong("reference")}</p>}
      <p className="enq-next__hint">The bank&rsquo;s reference, a cheque number, or a card&rsquo;s last four digits. Never the whole card number.</p>
      <label className="pr-field" htmlFor={ids.note}>
        Note for the team, if one helps
        <textarea id={ids.note} rows={2} value={form.note} maxLength={PAYMENT_NOTE_MAX} readOnly={held} data-testid="payment-note"
          onChange={(event) => { change({ ...form, note: event.target.value }); }}
          aria-invalid={wrong("note") !== null} aria-describedby={wrong("note") === null ? undefined : ids.fault} />
      </label>
      {wrong("note") !== null && <p className="enq-confirm__error" id={ids.fault} role="alert">{wrong("note")}</p>}
      <p className="enq-next__hint">{linkShows(proposal, "shows the amount, the way and the day")}Who wrote it down, the reference and the note stay with the team.</p>
      <Ending work={work} does={does} busy="Recording…" close="Close without recording" whether="whether it is on record" onClose={onClose} onAgain={onSend}
        question={work.state.kind !== "asked" ? null : (
          <Question checks={work.state.checks} moreAlike={work.state.moreAlike} direction={form.direction} yes="Record it anyway"
            onYes={() => {
              if (work.state.kind !== "asked") return;
              const { checks } = work.state;
              // Yes to the deposit's own amount as something else says what the money is for.
              const said = checks.some((check) => check.kind === "deposit_still_due") ? { ...form, chosen: true } : form;
              if (said !== form) onChange({ ...work, form: said });
              press(checks.map((check) => check.key), said);
            }}
            onNo={() => { onQuestion(); onChange({ ...work, state: { kind: "writing" } }); }} />
        )} />
    </form>
  );
}

function TakeBack({ proposal, work, form, payment, onChange, onClose, onSend }: FormProps & {
  readonly form: TakeBackForm;
  readonly payment: RecordedPayment;
}): ReactElement {
  const ids = { heading: useId(), reason: useId(), note: useId(), fault: useId() };
  const [fault, setFault] = useState<FormFault | null>(null);
  const held = isHeld(work);
  if (payment.takenBack !== null && work.state.kind !== "going") {
    // It is taken back, by this press or by a colleague's: the record above says by whom.
    return (
      <div className="pr-pay__form">
        <p className="enq-next__hint" tabIndex={-1} data-goes="stopped" role="status">This record is taken back now, so there is nothing more to do here.</p>
        <div className="enq-actions"><button type="button" className="enq-quiet" onClick={onClose}>Close</button></div>
      </div>
    );
  }
  const change = (next: TakeBackForm): void => {
    if (held) return;
    setFault(null);
    onChange(changed(work, next));
  };
  const press = (): void => {
    if (held) return;
    const made = takeBackBody(form);
    if ("fault" in made) {
      setFault(made.fault);
      document.getElementById(made.fault.field === "reason" ? ids.reason : ids.note)?.focus();
      return;
    }
    onSend({ kind: "take back", paymentId: payment.id, body: made.body });
  };
  return (
    <form className="pr-pay__form" noValidate aria-labelledby={ids.heading} data-held={held} data-testid="take-back-form"
      onSubmit={(event: FormEvent) => { event.preventDefault(); press(); }}>
      <h4 id={ids.heading} tabIndex={-1} data-goes="form">Take this record back</h4>
      <p className="enq-next__hint">It stays in the list, marked as taken back, and counts for nothing. {linkShows(proposal, "shows it as corrected")}No money moves.</p>
      <fieldset className="pr-deposit__basis pr-pay__choices" id={ids.reason} tabIndex={-1} aria-describedby={fault?.field === "reason" ? ids.fault : undefined}>
        <legend>Why it is taken back</legend>
        {PAYMENT_REVERSAL_REASONS.map((reason) => (
          <label key={reason}>
            <input type="radio" name={ids.reason} checked={form.reason === reason} aria-disabled={held}
              onChange={() => { change({ ...form, reason }); }} /> {REVERSAL_REASON_WORDS[reason]}
          </label>
        ))}
      </fieldset>
      {fault?.field === "reason" && <p className="enq-confirm__error" id={ids.fault} role="alert">{fault.words}</p>}
      <label className="pr-field" htmlFor={ids.note}>
        {form.reason === "other" ? "Say why, for the team" : "Note for the team, if one helps"}
        <textarea id={ids.note} rows={2} value={form.note} maxLength={PAYMENT_NOTE_MAX} readOnly={held} data-testid="take-back-note"
          onChange={(event) => { change({ ...form, note: event.target.value }); }}
          aria-invalid={fault?.field === "note"} aria-describedby={fault?.field === "note" ? ids.fault : undefined} />
      </label>
      {fault?.field === "note" && <p className="enq-confirm__error" id={ids.fault} role="alert">{fault.words}</p>}
      <Ending work={work} does="Take the record back" busy="Taking it back…" close="Keep the record" whether="whether the record is taken back" onClose={onClose} onAgain={onSend} question={null} />
    </form>
  );
}

/** Said of money given back before anybody asked: which payment it was. */
function SayWhich({ work, form, payment, onChange, onClose, onSend, onMissing }: FormProps & {
  readonly form: WhichForm;
  readonly payment: RecordedPayment;
  readonly onMissing: OnMissing;
}): ReactElement {
  const ids = { heading: useId(), which: useId(), fault: useId() };
  const [fault, setFault] = useState<FormFault | null>(null);
  const held = isHeld(work);
  const { couldBe } = payment;
  if ((couldBe === undefined || couldBe.length === 0) && !held) {
    // A colleague said it, took the record back or wrote down another: the list has each.
    return (
      <div className="pr-pay__form">
        <p className="enq-next__hint" tabIndex={-1} data-goes="stopped" role="status">{payment.takenBack !== null ? "This record is taken back now, so there is nothing more to do here."
          : couldBe === undefined ? "It is on record now which payment this was, so there is nothing more to do here." : "It is more than is left of any one payment now, so it cannot be said here."}</p>
        <div className="enq-actions"><button type="button" className="enq-quiet" onClick={onClose}>Close</button></div>
      </div>
    );
  }
  const press = (): void => {
    if (held) return;
    const made = sayWhichBody(form, couldBe ?? []);
    if ("fault" in made) {
      setFault(made.fault);
      document.getElementById(ids.which)?.focus();
      return;
    }
    onSend({ kind: "which", paymentId: payment.id, body: made.body });
  };
  return (
    <form className="pr-pay__form" noValidate aria-labelledby={ids.heading} data-held={held} data-testid="which-form"
      onSubmit={(event: FormEvent) => { event.preventDefault(); press(); }}>
      <h4 id={ids.heading} tabIndex={-1} data-goes="form">Which payment it was</h4>
      <p className="enq-next__hint">The record is written again with its payment, and the one from before stays in the list as taken back. No money moves.</p>
      <fieldset className="pr-deposit__basis pr-pay__choices" id={ids.which} tabIndex={-1} aria-describedby={fault === null ? undefined : ids.fault}>
        <legend>{formatMinorAsCurrency(payment.amountMinor, payment.currency)} went back of</legend>
        {(couldBe ?? []).map((one) => paymentPlace(one, payment.currency)).map(({ of = null, words }) => (
          <label key={of?.id}>
            <input type="radio" name={ids.which} checked={of !== null && of.id === form.of?.id} aria-disabled={held}
              onChange={() => { if (!held) { setFault(null); onChange(changed(work, { ...form, of })); } }} /> {words}
          </label>
        ))}
        <NotHere held={held} onMissing={onMissing}
          after={`say that the money given back was of it. It is offered there only if it is written down as ${payment.depositRequestId === null ? "not for the deposit" : "for the same deposit"}.`} />
      </fieldset>
      {fault !== null && <p className="enq-confirm__error" id={ids.fault} role="alert">{fault.words}</p>}
      <Ending work={work} does="Record which payment it was" busy="Recording…" close="Close without recording" whether="whether it is on record" onClose={onClose} onAgain={onSend} question={null} />
    </form>
  );
}

/** What stands at a form's end: its press, what became of the last one, and the way out. */
function Ending({ work, does, busy, close, whether, onClose, onAgain, question }: {
  readonly work: PaymentWork;
  readonly does: string;
  readonly busy: string;
  readonly close: string;
  /** What nobody can tell while an answer is missing. */
  readonly whether: string;
  readonly onClose: () => void;
  /** Sends the last press once more, as it went. */
  readonly onAgain: (what: PaymentSend) => void;
  readonly question: ReactElement | null;
}): ReactElement {
  const { state } = work;
  if (question !== null) return question;
  if (state.kind === "unheard") {
    return (
      <>
        <p className="enq-confirm__error" role="alert" tabIndex={-1} data-goes="stopped" key={state.press} data-testid="payment-unheard">
          No answer came back, so this page cannot tell {whether}. Send it again: unchanged, it goes once.
          {state.words === null ? "" : ` Just now: ${state.words}`}
        </p>
        <div className="enq-actions">
          <button type="button" className="enq-cta" data-testid="payment-again" onClick={() => { onAgain(state.send); }}>Send it again</button>
          <button type="button" className="enq-quiet" onClick={onClose}>Close it, and look in the list</button>
        </div>
      </>
    );
  }
  const going = state.kind === "going";
  return (
    <>
      {state.kind === "refused" && (
        <p className="enq-confirm__error" role="alert" tabIndex={-1} data-goes="stopped" key={state.press} data-testid="payment-refused">{state.words}</p>
      )}
      <div className="enq-actions">
        <button type="submit" className="enq-cta" aria-disabled={going} aria-busy={going} data-testid="payment-confirm">
          {going && <ActivityIndicator size={18} />}
          {going ? busy : does}
        </button>
        {!going && <button type="button" className="enq-quiet" onClick={onClose}>{close}</button>}
      </div>
    </>
  );
}

/** Asked once before anything is recorded: every record this money may be already on a line of its own, then the rest.
 *  The way back stands first, so a second press of the same spot records nothing. */
function Question({ checks, moreAlike, direction, yes, onYes, onNo }: {
  readonly checks: readonly PaymentCheck[];
  /** The records alike that it does not name: they are asked about next. */
  readonly moreAlike: number;
  readonly direction: PaymentDirection;
  readonly yes: string;
  readonly onYes: () => void;
  readonly onNo: () => void;
}): ReactElement {
  const alike = checks.filter((check): check is AlikeCheck => check.kind === "same_again");
  return (
    <div className="pr-pay__question" role="group" aria-label="Look at this once more" tabIndex={-1} data-goes="stopped" data-testid="payment-question">
      {alike.length > 0 && (
        <>
          <p>{alikeLead(direction)}</p>
          <ul>{alike.map((check) => <li key={check.key}>{alikeWords(check)}</li>)}</ul>
          {moreAlike > 0 && <p>{moreAlikeWords(moreAlike)}</p>}
        </>
      )}
      {checks.map((check) => check.kind === "same_again" ? null : <p key={check.key}>{checkWords(check)}</p>)}
      <p>Nothing is recorded yet. Is it right?</p>
      <div className="enq-actions">
        <button type="button" className="enq-quiet" onClick={onNo}>Look at it again</button>
        <button type="button" className="enq-cta" onClick={onYes}>{yes}</button>
      </div>
    </div>
  );
}
