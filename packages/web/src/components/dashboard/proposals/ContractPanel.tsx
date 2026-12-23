import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type ReactElement } from "react";
import { MAX_CONTRACT_TERMS_LENGTH, NEWER_CONTRACT_VERSION, type StaffContractVersion, type StaffContractView } from "@omnitwin/types";
import { ApiError } from "../../../api/client.js";
import { getProposalContract, prepareProposalContract } from "../../../api/contracts.js";
import type { DeskProposal } from "../../../api/proposals.js";
import { useLatestRequest } from "../../../hooks/use-latest-request.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { recallTerms, rememberTerms, type WrittenTerms } from "./proposal-memory.js";
import { ActivityIndicator, ActivityStatus } from "../../shared/Activity.js";
import { venueMoment } from "../enquiries/enquiry-desk-format.js";

// ---------------------------------------------------------------------------
// The contract on an accepted proposal (Plan 19 L5): the venue sets its terms
// and the server prepares a version from the accepted proposal (the event,
// the quote as accepted, the client and their email), so nothing is retyped.
// The booker sees who signed which version and when, with the record a
// signature keeps. Changing the terms makes a new version for the client to
// sign; a signature already given stays with the version it signed. Once the
// proposal is archived from acceptance, what is on record shows read only.
// ---------------------------------------------------------------------------

type Load =
  | { readonly kind: "loading" }
  | { readonly kind: "error" }
  | { readonly kind: "ready"; readonly view: StaffContractView; readonly read: number };

/**
 * "Signed as Ada Client through the link sent to ada@example.com, Tue 27 Oct, 14:05."
 * or "Not signed yet." The name is what the signer typed; the email is where the
 * link went, not a checked identity, so the words keep the two apart.
 * `readOnly`: the proposal was archived, so its link can no longer sign.
 */
export function contractSignatureWords(version: StaffContractVersion, readOnly = false): string {
  const signature = version.signature;
  if (signature === null) return readOnly ? "Not signed." : "Not signed yet. The client signs it on their link.";
  return `Signed as ${signature.signerName} through the link sent to ${signature.signerEmail}, ${venueMoment(signature.signedAt) ?? signature.signedAt}.`;
}

/**
 * `readKey`: a change reads the contract again, keeping what is on screen
 * meanwhile. `onDue`: told after each read whether the latest version is still
 * to be signed, with the `readKey` that read was asked under and the number
 * of the latest version it shows.
 */
export function ContractPanel({ proposal, readOnly = false, readKey = 0, onDue }: {
  readonly proposal: DeskProposal;
  readonly readOnly?: boolean;
  readonly readKey?: number;
  readonly onDue?: (due: "unsigned" | null, read: number, latest: number | null) => void;
}): ReactElement {
  const headingId = useId();
  const [load, setLoad] = useState<Load>({ kind: "loading" });
  const reads = useLatestRequest();
  const keyRef = useRef(readKey);
  useEffect(() => { keyRef.current = readKey; }, [readKey]);
  const read = useCallback((): void => {
    const owns = reads.begin();
    const key = keyRef.current;
    getProposalContract(proposal.id).then(
      (view) => { if (owns()) setLoad({ kind: "ready", view, read: key }); },
      () => { if (owns()) setLoad((current) => current.kind === "ready" ? current : { kind: "error" }); },
    );
  }, [proposal.id, reads]);
  useEffect(() => { read(); }, [read, readKey]);
  // A version just prepared shows at once, from the answer that made it, so
  // no form stays open to type into while the contract is read again.
  const changed = useCallback((made: StaffContractVersion): void => {
    setLoad((current) => current.kind === "ready"
      ? { ...current, view: { ...current.view, versions: [made, ...current.view.versions.filter((version) => version.id !== made.id)] } }
      : current);
    read();
  }, [read]);
  useEffect(() => {
    if (load.kind !== "ready" || onDue === undefined) return;
    // Only the latest version can be signed; an earlier one left unsigned is never owed.
    const latest = load.view.versions[0] ?? null;
    onDue(latest !== null && latest.signature === null ? "unsigned" : null, load.read, latest?.version ?? null);
  }, [load, onDue]);

  return (
    <section className="enq-section pr-contract" aria-labelledby={headingId} data-testid="contract-panel">
      <h3 id={headingId}>Contract</h3>
      {load.kind === "loading" && <ActivityStatus>Reading the contract…</ActivityStatus>}
      {load.kind === "error" && (
        <>
          <p className="enq-confirm__error" role="alert">The contract could not be read.</p>
          <div className="enq-actions"><button type="button" className="enq-quiet" onClick={() => { setLoad({ kind: "loading" }); read(); }}>Try again</button></div>
        </>
      )}
      {load.kind === "ready" && <ContractBody proposal={proposal} view={load.view} readOnly={readOnly} onChanged={changed} onOutOfDate={read} />}
    </section>
  );
}

function ContractBody({ proposal, view, readOnly, onChanged, onOutOfDate }: {
  readonly proposal: DeskProposal;
  readonly view: StaffContractView;
  readonly readOnly: boolean;
  readonly onChanged: (made: StaffContractVersion) => void;
  /** A newer version than the one shown is on record: read the contract again. */
  readonly onOutOfDate: () => void;
}): ReactElement {
  // Terms being written are kept for the person and the proposal while the
  // page is open (proposal-memory.ts): coming back to the proposal opens them again.
  const person = useAuthStore((state) => state.user?.id ?? "");
  const [editing, setEditing] = useState(() => recallTerms(person, proposal.id) !== null);
  const latest = view.versions[0] ?? null;
  const earlier = view.versions.slice(1);
  // What is on record always shows; only preparing a version waits for an
  // accepted proposal and the client's email.
  const acceptedVersion = view.acceptedVersion;
  const blocked = acceptedVersion === null
    ? "A contract is prepared once the client has accepted the proposal."
    : view.clientEmail === null
      ? "Add the client's email to the deal or the enquiry first: the contract names it, and the signature records it."
      : null;
  return (
    <>
      {latest !== null && (
        <div className="pr-contract__latest" data-signed={latest.signature !== null}>
          <p className="pr-contract__version" data-testid="contract-version">
            Version {String(latest.version)}, prepared {venueMoment(latest.createdAt) ?? ""}{latest.createdByLabel === null ? "" : ` by ${latest.createdByLabel}`}, from proposal version {String(latest.proposalVersion)}.
          </p>
          <p className="pr-contract__signature" data-testid="contract-signature">{contractSignatureWords(latest, readOnly)}</p>
          {latest.signature !== null && <SignatureRecord version={latest} />}
        </div>
      )}
      {readOnly ? (
        // What is on record, and nothing to prepare or change.
        latest === null && <p className="enq-next__hint" data-testid="contract-none">No contract was prepared.</p>
      ) : blocked !== null || acceptedVersion === null ? (
        <p className="enq-next__hint" data-testid="contract-blocked">{blocked}</p>
      ) : latest === null || editing ? (
        <PrepareContract proposal={proposal} person={person} acceptedVersion={acceptedVersion} latest={latest}
          onDone={(made) => { setEditing(false); onChanged(made); }}
          // The form stays open over the version found, a colleague's first one included.
          onNewer={() => { setEditing(true); onOutOfDate(); }}
          onCancel={latest === null ? null : () => { rememberTerms(person, proposal.id, null); setEditing(false); }} />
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
                Version {String(version.version)}: {contractSignatureWords(version, readOnly)}
                {version.signature !== null && <SignatureRecord version={version} />}
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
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

function PrepareContract({ proposal, person, acceptedVersion, latest, onDone, onNewer, onCancel }: {
  readonly proposal: DeskProposal;
  readonly person: string;
  readonly acceptedVersion: number;
  readonly latest: StaffContractVersion | null;
  readonly onDone: (made: StaffContractVersion) => void;
  readonly onNewer: () => void;
  readonly onCancel: (() => void) | null;
}): ReactElement {
  const termsId = useId();
  const onRecord = latest?.document.terms ?? "";
  // The words in the box, and the contract version they were started from
  // (0: none yet). Kept terms carry theirs, as a composer's words do.
  const [written, setWritten] = useState<WrittenTerms>(() => recallTerms(person, proposal.id) ?? { start: latest?.version ?? 0, words: onRecord });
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
    setWorking(true);
    setFailure(null);
    setRefused(null);
    // Saved over the version shown here, which the form names when it is newer than
    // the words: one prepared since and not shown yet is refused, never put aside unseen.
    prepareProposalContract(proposal.id, { terms: terms.trim(), version: acceptedVersion, basedOn: shown }).then(
      (made) => { rememberTerms(person, proposal.id, null); setWorking(false); onDone(made); },
      (error: unknown) => {
        setWorking(false);
        if (error instanceof ApiError && error.code === NEWER_CONTRACT_VERSION) {
          setRefused({ words: error.message, shown });
          onNewer();
          return;
        }
        setFailure(error instanceof ApiError && error.status !== 500 && error.message !== "" ? error.message : "The contract did not save. Please try again.");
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
      {latest !== null && latest.signature !== null && (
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
      <p className="enq-next__hint">The client sees it on their link. Nothing is emailed.</p>
      {failure !== null && <p className="enq-confirm__error" role="alert">{failure}</p>}
      {refused !== null && refused.shown === shown && <p className="enq-confirm__error" role="alert">{refused.words}</p>}
    </form>
  );
}
