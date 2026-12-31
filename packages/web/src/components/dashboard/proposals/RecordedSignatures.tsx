import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type FormEvent, type ReactElement, type ReactNode } from "react";
import {
  AGREEMENT_NOTE_MAX, MAX_SIGNER_NAME_LENGTH, SIGNATURE_WITHDRAWAL_REASONS, SIGNED_BY_HAND_WAYS,
  type ProposalAgreement, type RecordedSignature, type SignatureWritten, type SignedByHandWay,
} from "@omnitwin/types";
import type { DeskProposal } from "../../../api/proposals.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { ActivityIndicator } from "../../shared/Activity.js";
import {
  WITHDRAWAL_REASON_WORDS, recordPressWords, recordedLine, signatureBody, signatureKeptHere, signatureTakeBackBody, signatureTakenBack, signatureWrittenBy,
  startSignature,
  type SignatureFault, type SignatureForm, type SignaturePlace, type SignatureTakeBackForm, type SignatureWords,
} from "./agreement-format.js";
import { recallSignatureWork, rememberSignatureWork, subscribeKept } from "./proposal-memory.js";
import { issueOneTo, linkShows, linksClosed } from "./proposals-desk-format.js";
import { isSignatureHeld, onSignaturePressEnd, openedSignature, pressSignature, watchSignatures, type SignatureSend, type SignatureWork } from "./signature-press.js";
import { focusIsFree } from "./TemplatePicker.js";

// ---------------------------------------------------------------------------
// A contract signed away from the client's link: on paper, by email, or by a
// yes on the phone. A booker writes it down beside the version it is for, with
// the way, today and the client's name already filled in, so the usual one
// takes no typing. The button says what will be written, and what follows
// stands above it.
//
// As with a payment (RecordedPayments.tsx), a record is never edited or
// removed: a wrong one is taken back, saying why, and stays in the list. The
// form and where its press stands are kept for the person and the proposal
// (proposal-memory.ts, signature-press.ts), so leaving the proposal loses
// neither, and an answer that was lost is asked for again under the same key.
// A signature the client gave on their link is never offered here.
// ---------------------------------------------------------------------------

const WAY_CHOICES: Readonly<Record<SignedByHandWay, string>> = { paper: "On paper", email: "By email", phone: "By phone" };

/** The place the keyboard goes next, named by the element's own `data-goes`. */
type Goes = "heading" | "form" | "stopped";

export function RecordedSignatures({ proposal, view, place, linkSigns, onRead, onWritten, openForm = false, onFormOpened }: {
  readonly proposal: DeskProposal;
  readonly view: ProposalAgreement;
  /** The version on screen, while a signature can be recorded on it; null otherwise. */
  readonly place: SignaturePlace | null;
  /** Whether a contract can be signed on the client's link at all: not once the proposal is archived. The link still
   *  shows what stands on the contract then, for as long as this panel does (recordsShown). */
  readonly linkSigns: boolean;
  /** Reads the contract again; settles when that read has ended. */
  readonly onRead: () => Promise<void>;
  /** A press has ended: its record, or null when none was made. */
  readonly onWritten: (written: SignatureWritten | null) => void;
  /** The proposal was opened to write a signature down: its form opens by itself, once. */
  readonly openForm?: boolean;
  readonly onFormOpened?: () => void;
}): ReactElement | null {
  const headingId = useId();
  const person = useAuthStore((state) => state.user?.id ?? "");
  const work = useSyncExternalStore(subscribeKept, () => recallSignatureWork(person, proposal.id));
  const [said, setSaid] = useState<string | null>(null);
  const sectionRef = useRef<HTMLDivElement>(null);
  const goes = useRef<Goes | null>(null);
  /** What has the keyboard here, to know when it was taken off the page from under somebody. */
  const focused = useRef<HTMLElement | null>(null);

  useEffect(() => watchSignatures(person, proposal.id), [person, proposal.id]);
  useEffect(() => onSignaturePressEnd(person, proposal.id, (written) => {
    if (written !== null) setSaid(signatureKeptHere(written));
    // The keyboard follows only somebody who is still at the form.
    if (sectionRef.current?.contains(document.activeElement) === true) goes.current = written === null ? "stopped" : "heading";
    onWritten(written);
  }), [person, proposal.id, onWritten]);
  // The place is there only once the state that draws it has been drawn. A form
  // that gave way to what stands on the contract now takes the keyboard with
  // it: what is said in its place has it then.
  useLayoutEffect(() => {
    const gone = focused.current !== null && !focused.current.isConnected && document.activeElement === document.body;
    const to = goes.current ?? (gone ? "stopped" : null);
    if (to === null) return;
    const found = sectionRef.current?.querySelector<HTMLElement>(`[data-goes="${to}"]`) ?? null;
    if (found === null) return;
    goes.current = null;
    found.focus({ preventScroll: true });
    found.scrollIntoView({ block: "nearest" });
  });

  const keep = useCallback((next: SignatureWork | null): void => { rememberSignatureWork(person, proposal.id, next); }, [person, proposal.id]);
  const open = (form: SignatureWords): void => {
    setSaid(null);
    goes.current = "form";
    keep(openedSignature(form));
    void onRead();
  };
  const close = (): void => {
    goes.current = "heading";
    // With nothing left to show here, this place goes with the form: the keyboard goes to the contract's own heading.
    if (place === null && view.recorded.length === 0) {
      goes.current = null;
      sectionRef.current?.closest("section")?.querySelector<HTMLElement>("h3")?.focus();
    }
    const unheard = work?.state.kind === "unheard";
    keep(null);
    // Nobody could say whether it went through: the list is where to look, so it is read now.
    if (unheard) onWritten(null);
  };
  const send = (what: SignatureSend): void => {
    setSaid(null);
    void pressSignature({ person, proposal, send: what });
  };

  const form = work?.form ?? null;
  const target = form?.kind === "take back" ? view.recorded.find((signature) => signature.id === form.signatureId) ?? null : null;
  const isOpen = form !== null && (form.kind === "record" || target !== null);

  // A form nobody has touched yet starts afresh from what has been read since:
  // a newer version, or a page left open over midnight.
  useEffect(() => {
    if (work === null || work.form.kind !== "record" || work.unsaved || work.state.kind !== "writing" || place === null) return;
    const fresh = startSignature(place, view.today);
    if (JSON.stringify(fresh) !== JSON.stringify(work.form)) keep({ ...work, form: fresh });
  }, [work, place, view.today, keep]);

  // Opened for this: the form is there at once. What was typed here before
  // stands as it is, and somebody who is at work elsewhere in the proposal by
  // then keeps the keyboard.
  useEffect(() => {
    if (!openForm) return;
    if (place !== null || work !== null) {
      if (focusIsFree(null, sectionRef.current)) goes.current = work === null || work.state.kind === "writing" ? "form" : "stopped";
      if (work === null && place !== null) keep(openedSignature(startSignature(place, view.today)));
    }
    onFormOpened?.();
  }, [openForm, place, view.today, work, keep, onFormOpened]);

  // Signed on the link, or nothing to sign yet: there is nothing here to say or do.
  if (place === null && work === null && said === null && view.recorded.length === 0) return null;
  return (
    <div ref={sectionRef} className="pr-pay pr-signed" role="group" aria-labelledby={headingId} data-testid="recorded-signatures"
      onFocus={(event) => { focused.current = event.target; }} onBlur={() => { focused.current = null; }}>
      <h4 id={headingId} tabIndex={-1} data-goes="heading">Signed away from the client&rsquo;s link</h4>
      <p className="pr-pay__said" role="status" data-testid="signature-said">{said}</p>
      {work !== null && work.form.kind === "record" && (
        <RecordForm proposal={proposal} work={work} form={work.form} place={place} today={view.today} linkSigns={linkSigns} onChange={keep} onClose={close} onSend={send} />
      )}
      {!isOpen && place !== null && (
        <>
          <p className="pr-pay__held">A signature given on paper, by email or by phone is written down here.</p>
          <div className="enq-actions">
            <button type="button" className="enq-cta" data-testid="record-signature"
              onClick={() => { open(startSignature(place, view.today)); }}>Record a signature</button>
          </div>
        </>
      )}
      {view.recorded.length > 0 && (
        <ul className="pr-pay__list">
          {view.recorded.map((signature) => (
            <Signature key={signature.id} signature={signature} today={view.today}>
              {work !== null && work.form.kind === "take back" && work.form.signatureId === signature.id
                ? (
                  <TakeBack proposal={proposal} work={work} form={work.form} signature={signature} linkSigns={linkSigns}
                    // Only the one that stands on the contract as it is now leaves it unsigned.
                    leavesUnsigned={view.agreement?.state === "recorded" && view.agreement.version === signature.contractVersion}
                    signsOnLink={linkSigns && view.agreement?.onLink === true} onChange={keep} onClose={close} onSend={send} />
                )
                : !isOpen && signature.takenBack === null && (
                  <button type="button" className="enq-quiet pr-pay__take-back" aria-label={`Take this signature back: ${recordedLine(signature, view.today)}`}
                    onClick={() => { open({ kind: "take back", signatureId: signature.id, reason: null, note: "" }); }}>Take this signature back</button>
                )}
            </Signature>
          ))}
        </ul>
      )}
    </div>
  );
}

/** One record: the version, how and when it was signed and by whom, and who wrote it down. */
function Signature({ signature, today, children }: {
  readonly signature: RecordedSignature;
  readonly today: string;
  readonly children: ReactNode;
}): ReactElement {
  const taken = signature.takenBack;
  return (
    <li className="pr-pay__one" data-taken-back={taken !== null}>
      <p className="pr-pay__line">{taken !== null && <span className="vv-sr-only">Taken back: </span>}{recordedLine(signature, today)}</p>
      {signature.note !== null && <p className="pr-pay__note">{signature.note}</p>}
      {signature.noteRemoved && <p className="pr-pay__note">Its note was removed with a person&rsquo;s details.</p>}
      <p className="pr-pay__by">{signatureWrittenBy(signature)}</p>
      {taken !== null && <p className="pr-pay__taken">{signatureTakenBack(taken)}{taken.note === null ? "" : ` ${taken.note}`}{taken.noteRemoved ? " Its note was removed with a person’s details." : ""}</p>}
      {children}
    </li>
  );
}

// ---------------------------------------------------------------------------
// The forms
// ---------------------------------------------------------------------------

interface FormProps {
  readonly proposal: DeskProposal;
  readonly work: SignatureWork;
  readonly linkSigns: boolean;
  readonly onChange: (next: SignatureWork) => void;
  readonly onClose: () => void;
  readonly onSend: (what: SignatureSend) => void;
}

/** A form changed: whatever an answer had said of it before no longer stands. */
function changed(work: SignatureWork, form: SignatureWords): SignatureWork {
  return { ...work, form, unsaved: true, state: { kind: "writing" } };
}

function NothingToDo({ words, onClose }: { readonly words: string; readonly onClose: () => void }): ReactElement {
  return (
    <div className="pr-pay__form">
      <p className="enq-next__hint" tabIndex={-1} data-goes="stopped" role="status">{words}</p>
      <div className="enq-actions"><button type="button" className="enq-quiet" onClick={onClose}>Close</button></div>
    </div>
  );
}

function RecordForm({ proposal, work, form, place, today, linkSigns, onChange, onClose, onSend }: FormProps & {
  readonly form: SignatureForm;
  readonly place: SignaturePlace | null;
  readonly today: string;
}): ReactElement {
  const ids = { heading: useId(), way: useId(), day: useId(), name: useId(), note: useId(), fault: useId() };
  const [fault, setFault] = useState<SignatureFault | null>(null);
  const held = isSignatureHeld(work);
  if (place === null && !held) {
    // The client signed on their link, a colleague recorded it first, or the contract changed under the form.
    return <NothingToDo onClose={onClose}
      words={`${work.state.kind === "refused" ? `${work.state.words} ` : ""}There is no signature to record here now: what stands on the contract is above.`} />;
  }
  const version = place?.contractVersion ?? form.onVersion;
  const change = (next: SignatureForm): void => {
    if (held) return;
    setFault(null);
    onChange(changed(work, next));
  };
  const press = (): void => {
    if (held || place === null) return;
    const made = signatureBody(form, place, today);
    if ("fault" in made) {
      setFault(made.fault);
      document.getElementById(made.fault.field === "reason" ? ids.note : ids[made.fault.field])?.focus();
      return;
    }
    onSend({ kind: "record", body: made.body });
  };
  const wrong = (field: SignatureFault["field"]): string | null => (fault?.field === field ? fault.words : null);
  const said = (field: SignatureFault["field"]): { readonly "aria-invalid": boolean; readonly "aria-describedby": string | undefined } =>
    ({ "aria-invalid": wrong(field) !== null, "aria-describedby": wrong(field) === null ? undefined : ids.fault });
  return (
    <form className="pr-pay__form" noValidate aria-labelledby={ids.heading} data-held={held} data-testid="signature-form"
      onSubmit={(event: FormEvent) => { event.preventDefault(); press(); }}>
      <h4 id={ids.heading} tabIndex={-1} data-goes="form">Record a signature on version {String(version)}</h4>
      {version !== form.onVersion && work.unsaved && (
        <p className="enq-next__hint" role="alert" data-testid="signature-version-moved">
          Version {String(version)} of the contract was prepared after this form was opened on version {String(form.onVersion)}. Read it above, and record the signature only if it is the one that was signed.
        </p>
      )}
      <fieldset className="pr-deposit__basis pr-pay__choices">
        <legend>How it was signed</legend>
        {SIGNED_BY_HAND_WAYS.map((how) => (
          <label key={how}>
            <input type="radio" name={ids.way} checked={form.how === how} aria-disabled={held}
              onChange={() => { change({ ...form, how }); }} /> {WAY_CHOICES[how]}
          </label>
        ))}
      </fieldset>
      <label className="pr-field pr-pay__day" htmlFor={ids.day}>
        The day it was signed
        <input id={ids.day} type="date" value={form.signedOn} max={today} readOnly={held} data-testid="signature-day"
          onChange={(event) => { change({ ...form, signedOn: event.target.value }); }} {...said("day")} />
      </label>
      {wrong("day") !== null && <p className="enq-confirm__error" id={ids.fault} role="alert">{wrong("day")}</p>}
      <label className="pr-field" htmlFor={ids.name}>
        Who signed it
        <input id={ids.name} autoComplete="off" value={form.signerName} maxLength={MAX_SIGNER_NAME_LENGTH} readOnly={held} data-testid="signature-name"
          onChange={(event) => { change({ ...form, signerName: event.target.value }); }} {...said("name")} />
      </label>
      {wrong("name") !== null && <p className="enq-confirm__error" id={ids.fault} role="alert">{wrong("name")}</p>}
      <label className="pr-field" htmlFor={ids.note}>
        Note for the team, if one helps
        <textarea id={ids.note} rows={2} value={form.note} maxLength={AGREEMENT_NOTE_MAX} readOnly={held} data-testid="signature-note"
          onChange={(event) => { change({ ...form, note: event.target.value }); }} {...said("note")} />
      </label>
      {wrong("note") !== null && <p className="enq-confirm__error" id={ids.fault} role="alert">{wrong("note")}</p>}
      <p className="enq-next__hint" data-testid="signature-consequence">
        Version {String(version)} of the contract then counts as signed. {linkShows(proposal, `shows it as signed, with the name, the way and the day${linkSigns ? ", and no longer asks them to sign" : ""}`)}Who wrote it down and the note stay with the team. Nothing is emailed.
      </p>
      <Ending work={work} does={recordPressWords(form, today)} busy="Recording…" close="Close without recording" whether="whether it is on record" onClose={onClose} onAgain={onSend} />
    </form>
  );
}

function TakeBack({ proposal, work, form, signature, linkSigns, leavesUnsigned, signsOnLink, onChange, onClose, onSend }: FormProps & {
  readonly form: SignatureTakeBackForm;
  readonly signature: RecordedSignature;
  readonly leavesUnsigned: boolean;
  /** Whether the client could sign the contract on their link once this one is gone. */
  readonly signsOnLink: boolean;
}): ReactElement {
  const ids = { heading: useId(), reason: useId(), note: useId(), fault: useId() };
  const [fault, setFault] = useState<SignatureFault | null>(null);
  const held = isSignatureHeld(work);
  if (signature.takenBack !== null && work.state.kind !== "going") {
    // It is taken back, by this press or by a colleague's: the record above says by whom.
    return <NothingToDo words="This signature is taken back now, so there is nothing more to do here." onClose={onClose} />;
  }
  const change = (next: SignatureTakeBackForm): void => {
    if (held) return;
    setFault(null);
    onChange(changed(work, next));
  };
  const press = (): void => {
    if (held) return;
    const made = signatureTakeBackBody(form);
    if ("fault" in made) {
      setFault(made.fault);
      document.getElementById(made.fault.field === "reason" ? ids.reason : ids.note)?.focus();
      return;
    }
    onSend({ kind: "take back", signatureId: signature.id, body: made.body });
  };
  const after = !leavesUnsigned ? ""
    : linksClosed(proposal) ? ` The contract is then unsigned again, and another signature can be recorded here.${signsOnLink ? ` ${issueOneTo("sign")}` : ""}`
    : ` The contract is then unsigned again, and the client’s link ${linkSigns ? "shows it so" : "no longer shows it as signed"}: ${signsOnLink ? "they can sign it there, or another signature can be recorded here." : "another signature can be recorded here."}`;
  return (
    <form className="pr-pay__form" noValidate aria-labelledby={ids.heading} data-held={held} data-testid="signature-take-back-form"
      onSubmit={(event: FormEvent) => { event.preventDefault(); press(); }}>
      <h4 id={ids.heading} tabIndex={-1} data-goes="form">Take this signature back</h4>
      <fieldset className="pr-deposit__basis pr-pay__choices" id={ids.reason} tabIndex={-1} aria-describedby={fault?.field === "reason" ? ids.fault : undefined}>
        <legend>Why it is taken back</legend>
        {SIGNATURE_WITHDRAWAL_REASONS.map((reason) => (
          <label key={reason}>
            <input type="radio" name={ids.reason} checked={form.reason === reason} aria-disabled={held}
              onChange={() => { change({ ...form, reason }); }} /> {WITHDRAWAL_REASON_WORDS[reason]}
          </label>
        ))}
      </fieldset>
      {fault?.field === "reason" && <p className="enq-confirm__error" id={ids.fault} role="alert">{fault.words}</p>}
      <label className="pr-field" htmlFor={ids.note}>
        {form.reason === "other" ? "Say why, for the team" : "Note for the team, if one helps"}
        <textarea id={ids.note} rows={2} value={form.note} maxLength={AGREEMENT_NOTE_MAX} readOnly={held} data-testid="signature-take-back-note"
          onChange={(event) => { change({ ...form, note: event.target.value }); }}
          aria-invalid={fault?.field === "note"} aria-describedby={fault?.field === "note" ? ids.fault : undefined} />
      </label>
      {fault?.field === "note" && <p className="enq-confirm__error" id={ids.fault} role="alert">{fault.words}</p>}
      <p className="enq-next__hint" data-testid="signature-take-back-consequence">
        It stays in the list, marked as taken back, and counts for nothing.{after} Nothing is emailed.
      </p>
      <Ending work={work} does="Take the signature back" busy="Taking it back…" close="Keep the signature" whether="whether the signature is taken back" onClose={onClose} onAgain={onSend} />
    </form>
  );
}

/** What stands at a form's end: its press, what became of the last one, and the way out. */
function Ending({ work, does, busy, close, whether, onClose, onAgain }: {
  readonly work: SignatureWork;
  readonly does: string;
  readonly busy: string;
  readonly close: string;
  /** What nobody can tell while an answer is missing. */
  readonly whether: string;
  readonly onClose: () => void;
  /** Sends the last press once more, as it went. */
  readonly onAgain: (what: SignatureSend) => void;
}): ReactElement {
  const { state } = work;
  if (state.kind === "unheard") {
    return (
      <>
        <p className="enq-confirm__error" role="alert" tabIndex={-1} data-goes="stopped" key={state.press} data-testid="signature-unheard">
          No answer came back, so this page cannot tell {whether}. Send it again: unchanged, it goes once.
          {state.words === null ? "" : ` Just now: ${state.words}`}
        </p>
        <div className="enq-actions">
          <button type="button" className="enq-cta" data-testid="signature-again" onClick={() => { onAgain(state.send); }}>Send it again</button>
          <button type="button" className="enq-quiet" onClick={onClose}>Close it, and look at the contract</button>
        </div>
      </>
    );
  }
  const going = state.kind === "going";
  return (
    <>
      {state.kind === "refused" && (
        <p className="enq-confirm__error" role="alert" tabIndex={-1} data-goes="stopped" key={state.press} data-testid="signature-refused">{state.words}</p>
      )}
      <div className="enq-actions">
        <button type="submit" className="enq-cta" aria-disabled={going} aria-busy={going} data-testid="signature-confirm">
          {going && <ActivityIndicator size={18} />}
          {going ? busy : does}
        </button>
        {!going && <button type="button" className="enq-quiet" onClick={onClose}>{close}</button>}
      </div>
    </>
  );
}
