import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type ReactElement } from "react";
import type { ClientAgreementRecord, ClientContractView, ContractDocument } from "@omnitwin/types";
import { getShareAgreementRecord } from "../../api/agreements.js";
import { ApiError } from "../../api/client.js";
import { getShareContract, signShareContract, type ContractSigned } from "../../api/contracts.js";
import { signedByHandWords } from "../../lib/agreement-words.js";
import { saveMayHaveLanded } from "../../lib/may-have-landed.js";
import { ActivityIndicator, ActivityStatus } from "../shared/Activity.js";
import { useLatestRequest } from "../../hooks/use-latest-request.js";
import { acceptedWords, documentFacts, venueLongDate, venueLongMoment, type StandingAcceptance } from "./proposal-document-format.js";
import { contractLineWords, priceWords } from "./quote-vat.js";
import type { EventDay } from "./schedule-words.js";
import { AgreedPayments } from "./SchedulePayments.js";

// ---------------------------------------------------------------------------
// The client's contract (Plan 19 L5): the version the venue prepared from the
// proposal they accepted, to read and sign with a simple electronic signature
// (Electronic Communications Act 2000 s.7). The client types their name and
// ticks the statement, word for word as it is kept; the page says what the
// record keeps before they sign. The signature binds this exact version and
// its fingerprint: if the venue changes the contract while the page is open,
// the signature is refused, the new version is shown, and the typed name
// stays.
//
// A signature is said to be there or not only as the venue's record says it:
// the answer to signing is itself that record, so it is shown even when the
// contract cannot be read again after it; and when that answer is lost, the
// contract is read again and says which. When it cannot be read either, or the
// link no longer shows it, the page says it cannot tell. A version keeps one
// signature, the first, so signing again after a lost answer never makes a second.
//
// A contract signed on paper, by email or by phone is one the venue wrote down
// (T-1115): the page says that it is on the venue's record, how, on which day
// and in whose name, and asks for no signature. That is asked for only where a
// contract cannot be signed here, after the contract itself has been read.
//
// On paper the contract prints on pages of its own, whole, with who signed it
// and when, or that it was not signed when the page last read it: never the
// form, and never in silence.
// ---------------------------------------------------------------------------

/** Why a signature was refused, for what changed since the page was read. */
const SIGN_REFUSAL_WORDS: Readonly<Record<string, string>> = {
  CONTRACT_VERSION_CHANGED: "The venue team changed the contract after you opened this page. The current version is shown above; please read it before signing. Your name is still here.",
  CONSENT_STATEMENT_CHANGED: "The statement you agree to changed after you opened this page. It is shown above now; please read it before ticking it again.",
  CONTRACT_NOT_SIGNABLE: "This contract can no longer be signed here. Please contact the venue team.",
};

const NOT_SIGNED = "Your signature did not reach the venue team. Nothing was signed. Please try again.";
const SIGN_LIMIT = "Nothing was signed: too many tries were made from your connection in the last hour. Please try again later, or contact the venue team.";
const CANNOT_TELL = "This page lost its connection, so it cannot tell whether your signature reached the venue team. Check again once you are back online. A version can only be signed once.";
/** The link closed, or shows no contract any more, before the page could learn what became of a signature. */
const GONE_UNHEARD = "This page can no longer show the contract, so it cannot tell whether your signature reached the venue team. Please contact them.";

/** Where an unsigned contract stands, on paper, where there is no form to show it: as this page last read it, since it may have been signed elsewhere after. */
function printedUnsigned(readAt: number): string {
  return `Not signed when this page last read it, on ${venueLongMoment(readAt)}.`;
}
const PRINTED_UNHEARD = "When this was printed, the page could not tell whether this contract had been signed.";

/** The signature the venue has on record for the version shown, given away from this page. */
type OnRecord = NonNullable<ClientAgreementRecord["recorded"]>;

interface ContractRead {
  readonly view: ClientContractView | null;
  readonly onRecord: OnRecord | null;
}

type Load =
  | { readonly kind: "loading" }
  | { readonly kind: "error" }
  | ContractRead & { readonly kind: "ready"; readonly readAt: number };

/** The contract, and, where it is neither signed nor to be signed here, whether the venue has it on record as signed. */
async function readContract(token: string): Promise<ContractRead> {
  const view = await getShareContract(token);
  const contract = view?.contract ?? null;
  if (contract === null || contract.signature !== null || contract.signable) return { view, onRecord: null };
  const recorded = await getShareAgreementRecord(token);
  return { view, onRecord: recorded?.contractVersion === contract.version ? recorded : null };
}

/** "The venue team has this version on record as signed on paper on 26 December 2026 by Ada Client." */
export function contractOnRecordWords({ how, signedOn, signerName }: OnRecord): string {
  const way = signedByHandWords(how);
  const day = venueLongDate(signedOn);
  return `The venue team has this version on record as signed${way === null ? "" : ` ${way}`}${day === null ? "" : ` on ${day}`} by ${signerName}.`;
}

/** "Version 2 of the contract, prepared 27 October 2026, for the proposal you accepted (version 1)." One that the venue
 *  recorded as accepted says so. */
export function contractPreparedWords(version: number, document: ContractDocument, acceptance: StandingAcceptance | null): string {
  const prepared = venueLongDate(document.preparedAt);
  const of = String(document.proposal.version);
  const accepted = acceptedWords(acceptance, document.proposal.version);
  return `Version ${String(version)} of the contract${prepared === null ? "" : `, prepared ${prepared}`}, for ${
    accepted === null ? `version ${of} of the proposal` : `the proposal ${accepted} (version ${of})`}.`;
}

function ContractDocumentView({ document, hash, eventDay, acceptance }: {
  readonly document: ContractDocument;
  readonly hash: string;
  readonly eventDay: EventDay;
  readonly acceptance: StandingAcceptance | null;
}): ReactElement {
  const facts = documentFacts(document.event);
  const quote = document.quote;
  // Beside two numbers of guests, each line of the price says which it is counted for. A contract from before
  // a number could be guaranteed reads as it did when it was sent or signed.
  const lines = quote === null || document.event.guestsGuaranteed === undefined ? [] : quote.lineItems;
  return (
    <div className="pd-contract" data-testid="contract-document">
      <dl className="pd-contract__parties">
        <div><dt>Between</dt><dd>{document.venue.name}{document.venue.address.trim() === "" ? "" : `, ${document.venue.address}`}</dd></div>
        <div><dt>And</dt><dd>{document.client.name}{document.client.email === null ? "" : ` (${document.client.email})`}</dd></div>
        {facts.map((fact) => <div key={fact.label}><dt>{fact.label}</dt><dd>{fact.value}</dd></div>)}
        {quote !== null && (
          <div>
            <dt>Price</dt>
            <dd>
              {priceWords(quote)}, as quoted in version {String(document.proposal.version)}
              {lines.length > 0 && (
                <ul className="pd-contract__lines">{lines.map((line, index) => <li key={index}>{contractLineWords(quote, line)}</li>)}</ul>
              )}
            </dd>
          </div>
        )}
        <AgreedPayments document={document} eventDay={eventDay} acceptance={acceptance} listClass="pd-contract__lines" />
      </dl>
      <h3 className="pd-contract__terms-heading">Terms</h3>
      <div className="pd-contract__terms">{document.terms}</div>
      <p className="pd-contract__fingerprint">Document fingerprint (SHA-256): <code>{hash}</code></p>
    </div>
  );
}

export function ClientContract({ token, acceptance = null, eventDay }: {
  readonly token: string;
  /** The acceptance the page shows; without it the contract does not say who accepted, or when. */
  readonly acceptance?: StandingAcceptance | null;
  /** The event's day as it stands now, where the page was told it. */
  readonly eventDay?: EventDay;
}): ReactElement | null {
  const headingId = useId();
  const nameId = useId();
  const consentId = useId();
  const [load, setLoad] = useState<Load>({ kind: "loading" });
  const [name, setName] = useState("");
  const [consent, setConsent] = useState(false);
  const [working, setWorking] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  // A signature whose answer was lost, and the contract not read since.
  const [unheard, setUnheard] = useState(false);
  const [checking, setChecking] = useState(false);
  // The venue wrote a signature down while one was being given here.
  const [overtaken, setOvertaken] = useState(false);
  const [problem, setProblem] = useState<"name" | "consent" | null>(null);
  const reads = useLatestRequest();
  const outcomeRef = useRef<HTMLParagraphElement | null>(null);
  const goneRef = useRef<HTMLParagraphElement | null>(null);
  const nameRef = useRef<HTMLInputElement | null>(null);
  const consentRef = useRef<HTMLInputElement | null>(null);
  const justSigned = useRef(false);

  /** The contract as it now stands, or null when it could not be read. */
  const read = useCallback((): Promise<ContractRead | null> => {
    const owns = reads.begin();
    return readContract(token).then(
      (found) => { if (owns()) setLoad({ kind: "ready", ...found, readAt: Date.now() }); return found; },
      () => { if (owns()) setLoad((current) => current.kind === "ready" ? current : { kind: "error" }); return null; },
    );
  }, [reads, token]);
  useEffect(() => { void read(); }, [read]);

  const contract = load.kind === "ready" ? load.view?.contract ?? null : null;
  const signed = contract?.signature ?? null;
  const onRecord = load.kind === "ready" ? load.onRecord : null;
  // The form gives way to the signature: its sentence takes focus.
  useEffect(() => {
    if ((signed !== null || onRecord !== null) && justSigned.current) { justSigned.current = false; outcomeRef.current?.focus(); }
  }, [signed, onRecord]);
  // The whole section gives way once the link no longer shows a contract the client was signing.
  const gone = load.kind === "ready" && contract === null && failure !== null;
  useEffect(() => { if (gone) goneRef.current?.focus(); }, [gone]);

  if (load.kind === "loading") return <p className="pd-settle__loading"><ActivityStatus>Checking for a contract…</ActivityStatus></p>;
  if (load.kind === "error") {
    return (
      <section className="pd-decision pd-settle pd-settle--prints" data-register="forest" aria-labelledby={headingId}>
        <h2 id={headingId}>Your contract</h2>
        <p role="alert" className="pd-decision__error pd-prints">The contract could not be loaded.</p>
        <div className="pd-actions"><button type="button" className="pd-quiet" onClick={() => { setLoad({ kind: "loading" }); void read(); }}>Try again</button></div>
      </section>
    );
  }
  if (load.view === null || contract === null) {
    // None prepared, there is nothing to say; gone as they signed, there is.
    if (failure === null) return null;
    return (
      <section className="pd-decision pd-settle pd-settle--prints" data-register="forest" aria-labelledby={headingId} data-testid="client-contract">
        <h2 id={headingId}>Your contract</h2>
        <p ref={goneRef} tabIndex={-1} role="alert" className="pd-decision__error pd-prints">{failure}</p>
      </section>
    );
  }
  const statement = load.view.consentStatement;

  /** The venue wrote one down first: that one stands, and nothing was signed here. */
  const standsOnRecord = (): void => { justSigned.current = true; setOvertaken(true); setFailure(null); };

  /** What the contract, read again, says of a signature nobody answered. */
  const heardFrom = (found: ContractRead | null): void => {
    setUnheard(found === null);
    if (found === null) { setFailure(CANNOT_TELL); return; }
    const now = found.view?.contract ?? null;
    if (now === null) { setFailure(GONE_UNHEARD); return; }
    if (now.signature !== null) { justSigned.current = true; setFailure(null); return; }
    if (found.onRecord !== null) { standsOnRecord(); return; }
    // The tick stays only for the document and the statement it was given to.
    const changed = now.documentHash !== contract.documentHash ? "CONTRACT_VERSION_CHANGED"
      : found.view?.consentStatement !== statement ? "CONSENT_STATEMENT_CHANGED" : null;
    if (changed !== null) setConsent(false);
    setFailure(SIGN_REFUSAL_WORDS[changed ?? ""] ?? NOT_SIGNED);
  };

  const checkAgain = (): void => {
    if (checking || working) return;
    setChecking(true);
    void read().then(heardFrom).finally(() => { setChecking(false); });
  };

  /** The answer to signing is the record itself: it shows at once, whether or not the contract can be read again. */
  const showSigned = (kept: ContractSigned): void => {
    justSigned.current = true;
    setUnheard(false);
    setLoad((current) => current.kind !== "ready" || current.view?.contract?.version !== contract.version ? current : {
      ...current,
      view: { ...current.view, contract: { ...current.view.contract, signature: { signerName: kept.signerName, signedAt: kept.signedAt } } },
    });
  };

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    if (working) return;
    if (name.trim() === "") { setProblem("name"); nameRef.current?.focus(); return; }
    if (!consent) { setProblem("consent"); consentRef.current?.focus(); return; }
    setProblem(null);
    setWorking(true);
    setFailure(null);
    signShareContract(token, {
      contractVersion: contract.version, documentHash: contract.documentHash, signerName: name.trim(), consent: true, consentStatement: statement,
    })
      .then((kept) => { showSigned(kept); return read(); })
      .catch(async (error: unknown) => {
        if (saveMayHaveLanded(error)) { heardFrom(await read()); return; }
        setUnheard(false);
        // A link that has closed since answers that there is nothing here: trying again cannot help.
        const closed = error instanceof ApiError && error.status === 404;
        const code = closed ? "CONTRACT_NOT_SIGNABLE" : error instanceof ApiError ? error.code : null;
        setFailure(SIGN_REFUSAL_WORDS[code ?? ""] ?? (code === "RATE_LIMITED" ? SIGN_LIMIT : NOT_SIGNED));
        // Refused for something that changed: the page reads it again and shows it.
        if (code !== null && code in SIGN_REFUSAL_WORDS) {
          setConsent(false);
          const found = await read();
          if (found !== null && found.onRecord !== null) standsOnRecord();
        }
      })
      .finally(() => { setWorking(false); });
  };

  return (
    <section className="pd-decision pd-settle pd-settle--prints" data-register="forest" aria-labelledby={headingId} data-testid="client-contract">
      <h2 id={headingId}>Your contract</h2>
      <p className="pd-decision__what">{contractPreparedWords(contract.version, contract.document, acceptance)}</p>
      <ContractDocumentView document={contract.document} hash={contract.documentHash} eventDay={eventDay} acceptance={acceptance} />
      {signed !== null ? (
        <p ref={outcomeRef} tabIndex={-1} className="pd-decision__outcome" role="status" data-testid="contract-signed">
          Signed by {signed.signerName} on {venueLongDate(signed.signedAt) ?? "the day it was signed"}.
        </p>
      ) : onRecord !== null ? (
        <>
          <p ref={outcomeRef} tabIndex={-1} className="pd-decision__outcome" role="status" data-testid="contract-on-record">{contractOnRecordWords(onRecord)}</p>
          <p className="pd-decision__notice" data-testid="contract-on-record-note">
            {overtaken ? "It was written down after you opened this page, so nothing was signed here. " : ""}If that is not right, please tell the venue team.
          </p>
        </>
      ) : !contract.signable ? (
        <p className="pd-decision__notice" data-testid="contract-not-signable">
          {contract.document.client.email === null
            ? "This contract names no email address for you, so it cannot be signed here. Please contact the venue team."
            : "This contract can no longer be signed here. Please contact the venue team."}
        </p>
      ) : (
        <form onSubmit={submit} noValidate className="pd-decision__step" data-testid="contract-sign">
          <label className="pd-field" htmlFor={nameId}>
            Your full name
            <input ref={nameRef} id={nameId} autoComplete="name" value={name} maxLength={200} required
              aria-invalid={problem === "name"} onChange={(event) => { setName(event.target.value); if (event.target.value.trim() !== "") setProblem(null); }} />
          </label>
          <label className="pd-consent" htmlFor={consentId}>
            <input ref={consentRef} id={consentId} type="checkbox" checked={consent} aria-invalid={problem === "consent"}
              onChange={(event) => { setConsent(event.target.checked); if (event.target.checked) setProblem(null); }} />
            <span>{statement}</span>
          </label>
          {problem === "name" && <p role="alert" className="pd-decision__error">Please type your full name to sign.</p>}
          {problem === "consent" && <p role="alert" className="pd-decision__error">Please tick the statement to sign.</p>}
          <div className="pd-actions">
            <button type="submit" className="pd-button" disabled={working || checking} aria-busy={working} data-testid="sign-contract">
              {working && <ActivityIndicator size={18} />}
              {working ? "Signing…" : `Sign version ${String(contract.version)}`}
            </button>
          </div>
          <p className="pd-decision__consequence">
            The venue keeps a record of your signature: the name you type, your email{contract.document.client.email === null ? "" : ` (${contract.document.client.email})`}, the date and time,
            this document's fingerprint and your browser's description of itself. It cannot be changed afterwards; if the contract changes,
            you are asked to sign the new version.
          </p>
        </form>
      )}
      {signed === null && onRecord === null && <p className="pd-printed-standing">{unheard ? PRINTED_UNHEARD : printedUnsigned(load.readAt)}</p>}
      {failure !== null && <p role="alert" className="pd-decision__error">{failure}</p>}
      {failure !== null && unheard && (
        <div className="pd-actions">
          <button type="button" className="pd-quiet" onClick={checkAgain} aria-disabled={checking || working} aria-busy={checking} data-testid="contract-check-again">
            {checking && <ActivityIndicator size={18} />}
            {checking ? "Checking…" : "Check again"}
          </button>
        </div>
      )}
    </section>
  );
}
