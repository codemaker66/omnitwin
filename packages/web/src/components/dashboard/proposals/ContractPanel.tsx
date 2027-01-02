import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type ReactElement } from "react";
import {
  MAX_CONTRACT_TERMS_LENGTH, NEWER_CONTRACT_VERSION,
  type ProposalAgreement, type RecordedSignature, type SignatureWritten, type StaffContractVersion, type StaffContractView,
} from "@omnitwin/types";
import { getProposalAgreement } from "../../../api/agreements.js";
import { ApiError } from "../../../api/client.js";
import { getProposalContract, prepareProposalContract } from "../../../api/contracts.js";
import type { DeskProposal } from "../../../api/proposals.js";
import { useLatestRequest } from "../../../hooks/use-latest-request.js";
import { saveMayHaveLanded } from "../../../lib/may-have-landed.js";
import { setsContractTerms } from "../../../lib/role-capabilities.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { recallTerms, rememberTerms, type WrittenTerms } from "./proposal-memory.js";
import { ActivityIndicator, ActivityStatus } from "../../shared/Activity.js";
import { documentFacts, type StandingAcceptance } from "../../proposal/proposal-document-format.js";
import { contractLineWords, priceWords } from "../../proposal/quote-vat.js";
import { AgreedPayments } from "../../proposal/SchedulePayments.js";
import { venueMoment } from "../enquiries/enquiry-desk-format.js";
import { noAgreementWords, recordedOn, recordedWords, type SignaturePlace } from "./agreement-format.js";
import { OutOfDate } from "./OutOfDate.js";
import { issueOneTo, linksClosed } from "./proposals-desk-format.js";
import { RecordedSignatures } from "./RecordedSignatures.js";
import { limitLeftMs, notReadWords, useAfterLimit, type ReadFailure } from "./use-after-limit.js";

// ---------------------------------------------------------------------------
// The contract on an accepted proposal (Plan 19 L5): the venue sets its terms
// and the server prepares a version from the accepted proposal (the event,
// the quote as accepted, the client and their email), so nothing is retyped.
// A venue that keeps its own terms in Venue settings has the first one already
// prepared as the client accepts (T-1115); where there is none, the page says
// why, and the venue's terms are filled in for one press.
// The booker sees who signed which version and when, with the record a
// signature keeps. Changing the terms makes a new version for the client to
// sign; a signature already given stays with the version it signed. Every
// version can be read whole here, as it was sent and signed, long after a
// newer one has taken its place. Once the proposal is archived from
// acceptance, what is on record shows read only.
//
// What the venue wrote down itself, a signature on paper, by email or by phone
// (RecordedSignatures.tsx), comes in the answer that brings the contract with
// it, so one question is asked. The contract's own answer is asked for only
// where that one could not be read. Until what the venue recorded has been
// read, nothing here says that a contract is unsigned: only that the client
// has not signed it on their link.
//
// A save whose answer was lost is never called unsaved: the contract is read
// again, and the version it made, if it made one, takes the form's place, or is
// named when a newer one was prepared after it or other words stand in the
// form. It is looked for until it is found or a later save has its answer, so
// pressing Save again never forgets it.
// ---------------------------------------------------------------------------

/** What the venue recorded beside the contract, and its own terms. `stale`: the read after this one failed. */
type AgreementRead =
  | { readonly kind: "error"; readonly failure: ReadFailure }
  | { readonly kind: "ready"; readonly view: ProposalAgreement; readonly stale: ReadFailure | null };

type Load =
  | { readonly kind: "loading" }
  | { readonly kind: "error"; readonly failure: ReadFailure }
  | { readonly kind: "ready"; readonly view: StaffContractView; readonly read: number; readonly stale: ReadFailure | null; readonly agreement: AgreementRead };

interface BothRead {
  /** Null where it could not be read. */
  readonly contract: StaffContractView | null;
  readonly agreement: ProposalAgreement | null;
  /** Why one of them could not be; null once both are read. */
  readonly error: unknown;
}

/** What stands on the proposal and what the venue recorded, from one answer.
 *  The contract alone is asked for only where that answer is without it, or
 *  failed; never where too much was asked already. */
async function readBoth(proposalId: string): Promise<BothRead> {
  let agreement: ProposalAgreement | null = null;
  let refused: unknown = null;
  try {
    agreement = await getProposalAgreement(proposalId);
    if (agreement.contract !== undefined) return { contract: agreement.contract, agreement, error: null };
  } catch (error) {
    if (limitLeftMs(error) !== null) return { contract: null, agreement: null, error };
    refused = error;
  }
  try {
    return { contract: await getProposalContract(proposalId), agreement, error: refused };
  } catch (error) {
    return { contract: null, agreement, error };
  }
}

/** Terms sent whose answer was lost, and the version shown at that press. */
interface Unheard {
  readonly terms: string;
  readonly shown: number;
}

/** The versions that saves nobody answered are found to have made: newer than the one shown at the press, with the very terms sent. */
function landedAmong(unheard: readonly Unheard[], versions: readonly StaffContractVersion[]): readonly { readonly terms: string; readonly version: number }[] {
  return unheard.flatMap((sent) => {
    const made = versions.find((version) => version.version > sent.shown && version.document.terms === sent.terms);
    return made === undefined ? [] : [{ terms: sent.terms, version: made.version }];
  });
}

/**
 * "Signed as Ada Client through the link sent to ada@example.com, Tue 27 Oct, 14:05.",
 * "Signed on paper on 26 December by Ada Client, recorded by the venue."
 * or "Not signed yet." The name is what the signer typed; the email is where the
 * link went, not a checked identity, so the words keep the two apart.
 * `readOnly`: the proposal was archived, so its link can no longer sign.
 * `agreement`: null while what the venue recorded has not been read, when
 * nobody can say more than that the link has no signature.
 * `noLink`: every link the client had is closed.
 */
export function contractSignatureWords(version: StaffContractVersion, readOnly: boolean, agreement: ProposalAgreement | null, noLink = false): string {
  const signature = version.signature;
  if (signature !== null) {
    return `Signed as ${signature.signerName} through the link sent to ${signature.signerEmail}, ${venueMoment(signature.signedAt) ?? signature.signedAt}.`;
  }
  if (agreement === null) return "The client has not signed it on their link.";
  const byHand = recordedOn(version.version, agreement);
  if (byHand !== null) return recordedWords(byHand, agreement.today);
  if (readOnly) return "Not signed.";
  return version.document.client.email === null
    ? "Not signed yet. The venue has no email for the client, so they cannot sign it on their link."
    : `Not signed yet. ${noLink ? issueOneTo("sign") : "The client signs it on their link."}`;
}

/**
 * `readKey`: a change reads the contract again, keeping what is on screen
 * meanwhile. `waits`: nothing is asked for yet. `onDue`: told after each read whether the latest version is still
 * to be signed, with the `readKey` that read was asked under and the number
 * of the latest version it shows. `recordSignature`: opened to write a
 * signature down, so its form opens as soon as the contract is read, and
 * `onRecordSignatureOpened` is told. `acceptance`: the one the proposal stands
 * on, where its history has been read. `onAgreementChanged`: a contract was
 * prepared, or a signature recorded or taken back, or may have been.
 */
export function ContractPanel({ proposal, readOnly = false, readKey = 0, waits = false, onDue, acceptance = null, recordSignature = false, onRecordSignatureOpened, onAgreementChanged }: {
  readonly proposal: DeskProposal;
  readonly readOnly?: boolean;
  readonly readKey?: number;
  readonly waits?: boolean;
  readonly onDue?: (due: "unsigned" | null, read: number, latest: number | null) => void;
  readonly acceptance?: StandingAcceptance | null;
  readonly recordSignature?: boolean;
  readonly onRecordSignatureOpened?: () => void;
  readonly onAgreementChanged?: () => void;
}): ReactElement {
  const headingId = useId();
  const [load, setLoad] = useState<Load>({ kind: "loading" });
  const reads = useLatestRequest();
  const keyRef = useRef(readKey);
  useEffect(() => { keyRef.current = readKey; }, [readKey]);
  const changedRef = useRef(onAgreementChanged);
  useEffect(() => { changedRef.current = onAgreementChanged; }, [onAgreementChanged]);
  const [again, setAgain] = useState(0);
  const limit = useAfterLimit(() => { setAgain((count) => count + 1); });
  const read = useCallback(async (): Promise<void> => {
    const owns = reads.begin();
    const key = keyRef.current;
    limit.setsOut();
    const { contract, agreement: recorded, error } = await readBoth(proposal.id);
    if (!owns()) return;
    const failure = error === null ? "failed" : limit.failed(error);
    setLoad((current) => {
      const before = current.kind === "ready" ? current : null;
      const held = before !== null && before.agreement.kind === "ready" ? before.agreement : null;
      const agreement: AgreementRead = recorded !== null ? { kind: "ready", view: recorded, stale: null }
        : held !== null ? { ...held, stale: failure } : { kind: "error", failure };
      if (contract !== null) return { kind: "ready", view: contract, read: key, stale: null, agreement };
      return before === null ? { kind: "error", failure } : { ...before, stale: failure, agreement };
    });
  }, [proposal.id, reads, limit]);
  useEffect(() => { if (!waits) void read(); }, [read, readKey, waits, again]);
  // A version just prepared shows at once, from the answer that made it, so
  // no form stays open to type into while the contract is read again.
  const changed = useCallback((made: StaffContractVersion): void => {
    setLoad((current) => current.kind === "ready"
      ? { ...current, view: { ...current.view, versions: [made, ...current.view.versions.filter((version) => version.id !== made.id)] } }
      : current);
    void read();
    changedRef.current?.();
  }, [read]);
  // A press on a signature has ended: what it made shows at once, from its own
  // answer, and both are read again for what stands now.
  const signed = useCallback((written: SignatureWritten | null): void => {
    if (written !== null) {
      setLoad((current) => current.kind === "ready" ? { ...current, agreement: { kind: "ready", view: written.view, stale: null } } : current);
    }
    void read();
    changedRef.current?.();
  }, [read]);
  useEffect(() => {
    if (load.kind !== "ready" || onDue === undefined) return;
    // Only the latest version can be signed; an earlier one left unsigned is never owed.
    const latest = load.view.versions[0] ?? null;
    if (latest === null || latest.signature !== null) {
      onDue(null, load.read, latest?.version ?? null);
      return;
    }
    // Not signed on the link: whether the venue has it on record as signed is for that answer to say.
    if (load.agreement.kind !== "ready" || load.agreement.stale !== null) return;
    onDue(recordedOn(latest.version, load.agreement.view) === null ? "unsigned" : null, load.read, latest.version);
  }, [load, onDue]);
  // The form is there to open only once the contract has been read.
  const unread = load.kind === "error" || (load.kind === "ready" && load.agreement.kind === "error");
  useEffect(() => { if (recordSignature && unread) onRecordSignatureOpened?.(); }, [recordSignature, unread, onRecordSignatureOpened]);

  return (
    <section className="enq-section pr-contract" aria-labelledby={headingId} data-testid="contract-panel">
      <h3 id={headingId} tabIndex={-1}>Contract</h3>
      {load.kind === "loading" && <ActivityStatus>Reading the contract…</ActivityStatus>}
      {load.kind === "error" && (
        <>
          <p className="enq-confirm__error" role="alert">{notReadWords(load.failure, "The contract could not be read.")}</p>
          <div className="enq-actions"><button type="button" className="enq-quiet" onClick={() => { setLoad({ kind: "loading" }); void read(); }}>Try again</button></div>
        </>
      )}
      {load.kind === "ready" && load.stale !== null && <OutOfDate what="The contract" failure={load.stale} onRead={read} />}
      {load.kind === "ready" && load.stale === null && load.agreement.kind === "ready" && load.agreement.stale !== null
        && <OutOfDate what="Whether it was signed on paper, by email or by phone" failure={load.agreement.stale} onRead={read} />}
      {load.kind === "ready" && (
        <ContractBody proposal={proposal} acceptance={acceptance} view={load.view} agreement={load.agreement.kind === "ready" ? load.agreement.view : null} failure={load.agreement.kind === "error" ? load.agreement.failure : "failed"}
          stale={load.stale !== null} readOnly={readOnly}
          onChanged={changed} onOutOfDate={read} onSigned={signed} openForm={recordSignature} onFormOpened={onRecordSignatureOpened} />
      )}
    </section>
  );
}

/** What the venue recorded, or its own terms, could not be read: said where it is missed, with the way to read it. */
function NotRead({ children, failure, onRead }: { readonly children: string; readonly failure: ReadFailure; readonly onRead: () => Promise<void> }): ReactElement {
  const [reading, setReading] = useState(false);
  const again = (): void => {
    if (reading) return;
    setReading(true);
    void onRead().finally(() => { setReading(false); });
  };
  return (
    <div className="pr-contract__unread" data-testid="agreement-unread">
      <p className="enq-confirm__error" role="alert">{notReadWords(failure, children)}</p>
      <div className="enq-actions">
        <button type="button" className="enq-quiet" onClick={again} aria-disabled={reading} aria-busy={reading}>
          {reading && <ActivityIndicator size={18} />}
          {reading ? "Reading…" : "Try again"}
        </button>
      </div>
    </div>
  );
}

/** The version a signature can be written down on: the one shown, while it is the one the server would take it on. */
function placeOn(latest: StaffContractVersion | null, agreement: ProposalAgreement | null): SignaturePlace | null {
  const place = agreement?.toRecord ?? null;
  return place !== null && latest?.version === place.contractVersion && latest.documentHash === place.documentHash ? place : null;
}

function ContractBody({ proposal, acceptance, view, agreement, failure, stale, readOnly, onChanged, onOutOfDate, onSigned, openForm, onFormOpened }: {
  readonly proposal: DeskProposal;
  readonly acceptance: StandingAcceptance | null;
  readonly view: StaffContractView;
  /** What the venue recorded beside it, and its own terms; null while that could not be read. */
  readonly agreement: ProposalAgreement | null;
  /** How that failed, where it did. */
  readonly failure: ReadFailure;
  /** The read after this one failed: a newer version may be on record. */
  readonly stale: boolean;
  readonly readOnly: boolean;
  readonly onChanged: (made: StaffContractVersion) => void;
  /** A newer version than the one shown is, or may be, on record: reads the contract again, and settles when that read has ended. */
  readonly onOutOfDate: () => Promise<void>;
  readonly onSigned: (written: SignatureWritten | null) => void;
  readonly openForm: boolean;
  readonly onFormOpened: (() => void) | undefined;
}): ReactElement {
  // Terms being written are kept for the person and the proposal while the
  // page is open (proposal-memory.ts): coming back to the proposal opens them again.
  const person = useAuthStore((state) => state.user?.id ?? "");
  const setsTerms = useAuthStore((state) => setsContractTerms(state.user, proposal.venueId));
  const [editing, setEditing] = useState(() => recallTerms(person, proposal.id) !== null);
  const latest = view.versions[0] ?? null;
  const earlier = view.versions.slice(1);
  // Every save still without an answer, and the terms of the last press while that is one of them.
  const [unheard, setUnheard] = useState<readonly Unheard[]>([]);
  const [asked, setAsked] = useState<string | null>(null);
  const latestVersion = latest?.version ?? null;
  // The version such a save made, once it is found and does not simply stand
  // in the form's place: said until the next press, so the same terms are not
  // saved over a newer version unknowing.
  const [landed, setLanded] = useState<number | null>(null);
  useEffect(() => {
    const found = landedAmong(unheard, view.versions);
    if (found.length === 0) return;
    const wasSent = (terms: string): boolean => found.some((made) => made.terms === terms);
    // Words written on since the save are still the person's: only the ones sent go with the form.
    const kept = recallTerms(person, proposal.id);
    const standsForThem = kept !== null && wasSent(kept.words.trim());
    if (kept === null || standsForThem) {
      rememberTerms(person, proposal.id, null);
      setEditing(false);
    }
    const version = Math.max(...found.map((made) => made.version));
    setUnheard((current) => current.filter((sent) => !wasSent(sent.terms)));
    setLanded(standsForThem && version === latestVersion ? null : version);
  }, [unheard, view.versions, latestVersion, person, proposal.id]);
  // What is on record always shows; only preparing a version waits for an
  // accepted proposal and a client to name in it. A client without an email
  // can be named too, once this page can say how such a contract is signed.
  const acceptedVersion = view.acceptedVersion;
  const why = agreement?.agreement?.why ?? null;
  const blocked = acceptedVersion === null
    ? "A contract is prepared once the client has accepted the proposal."
    : why === "no_client" ? noAgreementWords(why, setsTerms, proposal.opportunityId !== null || proposal.enquiryId !== null)
      : view.clientEmail === null && agreement === null
        ? "Add the client's email to the deal or the enquiry first: the contract names it, and the signature records it."
        : null;
  // The client has since accepted another version than the one it was prepared for.
  const superseded = latest !== null && acceptedVersion !== null && latest.proposalVersion !== acceptedVersion;
  const byHand = latest === null ? null : recordedOn(latest.version, agreement);
  const isSigned = latest !== null && (latest.signature !== null || byHand !== null);
  return (
    <>
      {latest !== null && (
        <div className="pr-contract__latest" data-signed={isSigned}>
          <p className="pr-contract__version" data-testid="contract-version">
            Version {String(latest.version)}, prepared {venueMoment(latest.createdAt) ?? ""}{latest.createdByLabel === null ? "" : ` by ${latest.createdByLabel}`}, from proposal version {String(latest.proposalVersion)}.
          </p>
          <p className="pr-contract__signature" data-testid="contract-signature">{contractSignatureWords(latest, readOnly, agreement, linksClosed(proposal))}</p>
          {latest.signature !== null && <SignatureRecord version={latest} />}
          <VersionText version={latest} byHand={byHand} eventDay={proposal.eventDate} acceptance={acceptance} />
        </div>
      )}
      {agreement === null && latest !== null && latest.signature === null
        && <NotRead failure={failure} onRead={onOutOfDate}>Whether it was signed on paper, by email or by phone could not be read.</NotRead>}
      {landed !== null && latest !== null && (
        <p className="enq-next__hint" role="alert" data-testid="contract-landed">
          No answer came back, but the terms you sent are on record as version {String(landed)}.{landed === latest.version ? "" : ` Version ${String(latest.version)} was prepared after it.`}
        </p>
      )}
      {agreement !== null && (
        <RecordedSignatures proposal={proposal} view={agreement} place={placeOn(latest, agreement)} linkSigns={!readOnly}
          onRead={onOutOfDate} onWritten={onSigned} openForm={openForm} onFormOpened={onFormOpened} />
      )}
      {readOnly ? (
        // What is on record, and nothing to prepare or change.
        latest === null && <p className="enq-next__hint" data-testid="contract-none">No contract was prepared.</p>
      ) : blocked !== null || acceptedVersion === null ? (
        <p className="enq-next__hint" data-testid="contract-blocked">{blocked}</p>
      ) : latest === null || superseded || editing ? (
        <>
          {agreement === null && latest === null
            && <NotRead failure={failure} onRead={onOutOfDate}>The venue&rsquo;s own terms could not be read, so they are not filled in here.</NotRead>}
          {(latest === null || superseded) && noAgreementWords(superseded ? "older_version" : why, setsTerms) !== null && (
            <p className="enq-next__hint" data-testid="contract-why">{noAgreementWords(superseded ? "older_version" : why, setsTerms)}</p>
          )}
          <PrepareContract proposal={proposal} person={person} acceptedVersion={acceptedVersion} latest={latest} isSigned={isSigned} stale={stale}
            venueTerms={agreement?.venueTerms ?? ""} signsOnLink={view.clientEmail !== null}
            unheard={asked !== null && unheard.some((sent) => sent.terms === asked) && !landedAmong(unheard, view.versions).some((made) => made.terms === asked)}
            // The form stays open over what the read finds, until that is the version this save made.
            onUnheard={async (sent) => {
              setEditing(true);
              await onOutOfDate();
              setUnheard((current) => [...current.filter((earlier) => earlier.terms !== sent.terms), sent]);
              setAsked(sent.terms);
            }}
            onPressed={() => { setAsked(null); setLanded(null); }}
            onDone={(made) => { setUnheard([]); setEditing(false); onChanged(made); }}
            // The form stays open over the version found, a colleague's first one included.
            onNewer={() => { setEditing(true); void onOutOfDate(); }}
            onCancel={latest === null || superseded ? null : () => { rememberTerms(person, proposal.id, null); setAsked(null); setEditing(false); }} />
        </>
      ) : (
        <div className="enq-actions">
          <button type="button" className="enq-quiet" onClick={() => { setEditing(true); }} data-testid="contract-change">Change the terms…</button>
        </div>
      )}
      {earlier.length > 0 && (
        <details className="pr-contract__earlier">
          <summary>Earlier versions ({String(earlier.length)})</summary>
          <ul>
            {earlier.map((version) => (
              <li key={version.id}>
                Version {String(version.version)}: {contractSignatureWords(version, readOnly, agreement, linksClosed(proposal))}
                {version.signature !== null && <SignatureRecord version={version} />}
                <VersionText version={version} byHand={recordedOn(version.version, agreement)} eventDay={proposal.eventDate} acceptance={acceptance} />
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}

/** One version whole, as it was sent to the client: who it is between, the event, the price with its lines, and the terms. */
function VersionText({ version, byHand, eventDay, acceptance }: {
  readonly version: StaffContractVersion;
  readonly byHand: RecordedSignature | null;
  readonly eventDay: string | null;
  readonly acceptance: StandingAcceptance | null;
}): ReactElement {
  const { document } = version;
  const quote = document.quote;
  return (
    <details className="pr-contract__text" data-testid={`contract-text-${String(version.version)}`}>
      <summary>Read version {String(version.version)}{version.signature === null && byHand === null ? "" : ", as signed"}</summary>
      <dl className="pr-contract__record">
        <div><dt>Between</dt><dd>{document.venue.name}{document.venue.address.trim() === "" ? "" : `, ${document.venue.address}`}</dd></div>
        <div><dt>And</dt><dd>{document.client.name}{document.client.email === null ? "" : ` (${document.client.email})`}</dd></div>
        {documentFacts(document.event).map((fact) => <div key={fact.label}><dt>{fact.label}</dt><dd>{fact.value}</dd></div>)}
        {quote !== null && (
          <div>
            <dt>Price</dt>
            <dd>
              {priceWords(quote)}, as quoted in version {String(document.proposal.version)}
              {quote.lineItems.length > 0 && (
                <ul className="pr-contract__lines">
                  {quote.lineItems.map((line, index) => <li key={index}>{contractLineWords(quote, line)}</li>)}
                </ul>
              )}
            </dd>
          </div>
        )}
        <AgreedPayments document={document} eventDay={eventDay} acceptance={acceptance} listClass="pr-contract__lines" />
        <div><dt>Terms</dt><dd className="pr-contract__terms">{document.terms}</dd></div>
      </dl>
    </details>
  );
}

/** What the signature record keeps, for the venue's own file. */
function SignatureRecord({ version }: { readonly version: StaffContractVersion }): ReactElement | null {
  const signature = version.signature;
  if (signature === null) return null;
  return (
    <dl className="pr-contract__record" data-testid="signature-record">
      <div><dt>Document fingerprint</dt><dd><code>{signature.documentHash}</code></dd></div>
      <div><dt>Statement agreed to</dt><dd>{signature.consentStatement}</dd></div>
      <div><dt>Browser</dt><dd>{signature.userAgent ?? "Not given"}</dd></div>
      <div><dt>Through the link</dt><dd>{signature.shareTokenPrefix === null ? "Not recorded" : `${signature.shareTokenPrefix}…`}</dd></div>
    </dl>
  );
}

function PrepareContract({ proposal, person, acceptedVersion, latest, isSigned, stale, venueTerms, signsOnLink, unheard, onUnheard, onPressed, onDone, onNewer, onCancel }: {
  readonly proposal: DeskProposal;
  readonly person: string;
  readonly acceptedVersion: number;
  readonly latest: StaffContractVersion | null;
  /** Whether the latest version is signed: on the client's link, or on record as signed. */
  readonly isSigned: boolean;
  readonly stale: boolean;
  /** The venue's own terms, which a first version starts from; empty where it keeps none. */
  readonly venueTerms: string;
  /** Whether the client could sign it on their link: not without an email of theirs. */
  readonly signsOnLink: boolean;
  /** The last save had no answer, and no version has been read that carries its terms. */
  readonly unheard: boolean;
  /** Reads the contract again for a save nobody answered; settles when that read has ended. */
  readonly onUnheard: (sent: Unheard) => Promise<void>;
  readonly onPressed: () => void;
  readonly onDone: (made: StaffContractVersion) => void;
  readonly onNewer: () => void;
  readonly onCancel: (() => void) | null;
}): ReactElement {
  const termsId = useId();
  // What the form starts from: the terms on record, or for a first version the venue's own.
  const onRecord = latest === null ? venueTerms : latest.document.terms;
  // The words in the box, and the contract version they were started from
  // (0: none yet). Kept terms carry theirs, as a composer's words do.
  const [written, setWritten] = useState<WrittenTerms>(() => recallTerms(person, proposal.id) ?? { start: latest?.version ?? 0, words: onRecord });
  // A first version nobody has written on yet follows the venue's terms as they are read again.
  const first = latest === null;
  useEffect(() => {
    if (first && recallTerms(person, proposal.id) === null) setWritten({ start: 0, words: venueTerms });
  }, [first, venueTerms, person, proposal.id]);
  const terms = written.words;
  // What a save would carry is the latest version's terms already.
  const asOnRecord = terms.trim() === onRecord.trim();
  // Remembered while they differ from the terms on record, a refused save's included.
  const write = (words: string): void => {
    // Words written on from the terms on record are begun from that version.
    const kept: WrittenTerms = { start: asOnRecord ? (latest?.version ?? 0) : written.start, words };
    setWritten(kept);
    rememberTerms(person, proposal.id, words === onRecord ? null : kept);
  };
  const [working, setWorking] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  // A save refused for a newer version, and the version shown at that press:
  // said until the newer one is read, which the sentence below then names.
  const [refused, setRefused] = useState<{ readonly words: string; readonly shown: number } | null>(null);
  const shown = latest?.version ?? 0;
  const next = (latest?.version ?? 0) + 1;
  // A version prepared since the words were begun, found on coming back to
  // the proposal or read while the form is open: its terms are not in them,
  // and saving would put them aside unseen. Saving is still the person's to choose.
  const overtaken = latest !== null && latest.version !== written.start && !asOnRecord
    ? `Version ${String(latest.version)} is on record now, and these terms were not begun from it, so what it says may be missing from them. Save yours as version ${String(next)}, or keep version ${String(latest.version)}.`
    : null;

  const save = (event: FormEvent): void => {
    event.preventDefault();
    if (working || terms.trim() === "") return;
    const sent = terms.trim();
    setWorking(true);
    setFailure(null);
    setRefused(null);
    onPressed();
    // Saved over the version shown here, which the form names when it is newer than
    // the words: one prepared since and not shown yet is refused, never put aside unseen.
    prepareProposalContract(proposal.id, { terms: sent, version: acceptedVersion, basedOn: shown }).then(
      (made) => { rememberTerms(person, proposal.id, null); setWorking(false); onDone(made); },
      async (error: unknown) => {
        if (saveMayHaveLanded(error)) {
          await onUnheard({ terms: sent, shown });
          setWorking(false);
          return;
        }
        setWorking(false);
        if (error instanceof ApiError && error.code === NEWER_CONTRACT_VERSION) {
          setRefused({ words: error.message, shown });
          onNewer();
          return;
        }
        setFailure(error instanceof ApiError && error.message !== "" ? error.message : "The contract did not save. Please try again.");
      },
    );
  };

  return (
    <form onSubmit={save} noValidate data-testid="contract-prepare">
      <label className="pr-field" htmlFor={termsId}>
        {latest === null ? "The venue's terms" : `Terms for version ${String(next)}`}
        {/* Held while a version is prepared: the version carries the terms as
            pressed, and words added meanwhile would go with the form when it closes. */}
        <textarea id={termsId} value={terms} rows={8} maxLength={MAX_CONTRACT_TERMS_LENGTH} disabled={working}
          onChange={(event) => { write(event.target.value); }} data-testid="contract-terms" />
      </label>
      <p className="enq-next__hint">
        The contract takes the event, the quote the client accepted in version {String(acceptedVersion)}, and the client's name and email from the proposal; only the terms are written here.
      </p>
      {!signsOnLink && (
        <p className="enq-next__hint" data-testid="contract-no-email">
          The venue has no email for this client, so they cannot sign it on their link. Once they have signed on paper or said yes by phone, record it here; or add their email to the deal or the enquiry before you prepare it.
        </p>
      )}
      {latest !== null && isSigned && (
        <p className="enq-next__hint" role="note">
          Version {String(latest.version)} is signed. Saving makes version {String(next)}, which the client signs afresh; the signature on version {String(latest.version)} stays on record.
        </p>
      )}
      {overtaken !== null && <p className="enq-next__hint" role="alert">{overtaken}</p>}
      {overtaken !== null && latest !== null && (
        <details className="pr-contract__earlier" data-testid="contract-newer-terms">
          <summary>Terms of version {String(latest.version)}</summary>
          <p className="pr-contract__terms">{latest.document.terms}</p>
        </details>
      )}
      <div className="enq-actions">
        <button type="submit" className="enq-cta" disabled={working || terms.trim() === ""} aria-busy={working} data-testid="contract-save">
          {working && <ActivityIndicator size={18} />}
          {working ? "Preparing…" : latest === null ? "Prepare the contract" : `Save as version ${String(next)}`}
        </button>
        {onCancel !== null && <button type="button" className="enq-quiet" onClick={onCancel} disabled={working}>Keep version {String(latest?.version ?? 1)}</button>}
      </div>
      <p className="enq-next__hint">{linksClosed(proposal) ? issueOneTo(signsOnLink ? "read and sign it" : "read it") : "The client sees it on their link."} Nothing is emailed.</p>
      {failure !== null && <p className="enq-confirm__error" role="alert">{failure}</p>}
      {unheard && !working && (
        <p className="enq-confirm__error" role="alert">
          {stale
            ? "No answer came back, so this page cannot tell whether these terms were saved. They are still here, and saving them again never makes a second version of the same terms."
            : "No answer came back, and no new version has these terms. Please save them again."}
        </p>
      )}
      {refused !== null && refused.shown === shown && <p className="enq-confirm__error" role="alert">{refused.words}</p>}
    </form>
  );
}
