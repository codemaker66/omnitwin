import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactElement, type RefObject } from "react";
import { Link } from "react-router-dom";
import {
  AlertTriangle,
  ArrowRight,
  Check,
  Database,
  FileCheck2,
  Fingerprint,
  FolderLock,
  RefreshCw,
  ScanSearch,
  ShieldCheck,
} from "lucide-react";
import type { CaptureIntakeCaveat, CaptureIntakeOperatorStatus } from "@omnitwin/types";
import { getCaptureIntakeOperatorStatus } from "../api/capture-intake.js";
import "./CaptureIntakePage.css";
import { DashboardLayout } from "../components/dashboard/DashboardLayout.js";
import { ActivityIndicator } from "../components/shared/Activity.js";

type LoadState =
  | { readonly kind: "loading" }
  | { readonly kind: "error"; readonly message: string }
  | { readonly kind: "ready"; readonly status: CaptureIntakeOperatorStatus };

const CAVEAT_COPY: Readonly<Record<CaptureIntakeCaveat, string>> = {
  INSPECTION_NOT_CONFIGURED: "The API has no configured inspection ledger path.",
  INSPECTION_UNAVAILABLE: "The configured inspection ledger could not be read.",
  INSPECTION_INVALID: "The inspection ledger failed schema or plan-digest validation.",
  STAGE_MANIFEST_NOT_CONFIGURED: "The API has no configured stage manifest path.",
  STAGE_MANIFEST_UNAVAILABLE: "The configured stage manifest could not be read.",
  STAGE_MANIFEST_INVALID: "The stage manifest failed schema validation.",
  LEDGER_MISMATCH: "The inspection copy plan and stage manifest do not match.",
  SOURCE_BYTES_ARE_NOT_RUNTIME_READY: "Verified source bytes are not a loadable runtime twin.",
  NO_RECONSTRUCTION_QA: "No reconstruction or visual runtime QA has been recorded by this intake.",
  NO_SPATIAL_ACCURACY_CERTIFICATION: "File identity does not establish survey or spatial accuracy.",
  DERIVED_REFERENCES_EXCLUDED_FROM_TRUTH_INPUTS: "Later derived experiments remain outside the truth-source stage.",
  STAGED_FILES_MISSING_OR_CHANGED: "One or more planned staged targets are missing or have a different byte size.",
  STATUS_READ_DOES_NOT_REHASH_STAGED_BYTES: "This fast status read checks containment and byte sizes; the sealed factory run performed the full SHA-256 verification.",
};

function formatBytes(bytes: number): string {
  if (bytes === 0) return "0 B";
  const units = ["B", "KiB", "MiB", "GiB", "TiB"] as const;
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const unit = units[index] ?? "B";
  return `${(bytes / 1024 ** index).toFixed(index === 0 ? 0 : 2)} ${unit}`;
}

function stateLabel(status: CaptureIntakeOperatorStatus): string {
  if (status.status === "staged") return "Verified candidate source stage";
  if (status.status === "inspected") return "Inspection available · stage not verified";
  return "Capture intake unavailable";
}

export function CaptureIntakePage(): ReactElement {
  const [state, setState] = useState<LoadState>({ kind: "loading" });
  const [reloadToken, setReloadToken] = useState(0);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const resultRef = useRef<HTMLHeadingElement>(null);
  /** The answer awaited is the one to a press of "Retry" or "Re-read ledgers", not to opening the page. */
  const answersPress = useRef(false);

  const reload = useCallback(() => {
    // Both buttons leave the page while it reads: the keyboard goes to the
    // page's heading first, never to nothing. The window follows below.
    headingRef.current?.focus({ preventScroll: true });
    answersPress.current = true;
    setReloadToken((value) => value + 1);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setState({ kind: "loading" });
    void getCaptureIntakeOperatorStatus(controller.signal)
      .then((status) => { setState({ kind: "ready", status }); })
      .catch(() => {
        if (!controller.signal.aborted) {
          setState({ kind: "error", message: "The protected capture status route could not be loaded." });
        }
      });
    return () => { controller.abort(); };
  }, [reloadToken]);

  // With the drawing itself, not after it: a press that came in between would
  // have its mark taken by the answer before it.
  useLayoutEffect(() => {
    // Only now is the page as short as it stays while it reads. A glide begun
    // before that can end with the heading under the staff header.
    if (state.kind === "loading" && answersPress.current) headingRef.current?.scrollIntoView({ block: "center" });
    if (state.kind === "loading" || !answersPress.current) return;
    answersPress.current = false;
    // A failure is an alert and is read out by itself. Someone who has moved on
    // meanwhile stays where they are.
    if (state.kind === "ready" && document.activeElement === headingRef.current) resultRef.current?.focus();
  }, [state]);

  return (
    <DashboardLayout mainLabel="Capture-to-Truth Factory">

      <div className="capture-intake-page">
      <header className="capture-intake-hero">
        <div>
          <p className="capture-intake-kicker"><Fingerprint aria-hidden="true" /> Capture-to-Truth Factory</p>
          <h1 ref={headingRef} tabIndex={-1}>Capture intake</h1>
        </div>
        <div className="capture-intake-trust"><ShieldCheck aria-hidden="true" /><span>Platform-admin evidence surface</span></div>
      </header>

      {state.kind === "loading" && (
        <section className="capture-intake-state" role="status"><ActivityIndicator size={48} /><div><h2>Reading sealed ledgers</h2></div></section>
      )}
      {state.kind === "error" && (
        <section className="capture-intake-state capture-intake-state--error" role="alert"><AlertTriangle aria-hidden="true" /><div><h2>Operator status unavailable</h2><p>{state.message}</p></div><button type="button" onClick={reload}>Retry</button></section>
      )}
      {state.kind === "ready" && <CaptureStatus status={state.status} headingRef={resultRef} onReload={reload} />}
      </div>

    </DashboardLayout>
  );
}

/** One step of the intake: a tick where it is done, an arrow where it is not, and the same in words for a screen reader. */
function IntakeStage({ number, name, done }: {
  readonly number: string;
  readonly name: string;
  readonly done: boolean;
}): ReactElement {
  return (
    <li data-complete={done}>
      <span>{number}</span>
      <div><strong>{name}</strong> <span className="vv-sr-only">{done ? "done" : "not done"}</span></div>
      {done ? <Check aria-hidden="true" /> : <ArrowRight aria-hidden="true" />}
    </li>
  );
}

function CaptureStatus(props: {
  readonly status: CaptureIntakeOperatorStatus;
  /** Takes the keyboard when this result answers a press. */
  readonly headingRef: RefObject<HTMLHeadingElement>;
  readonly onReload: () => void;
}): ReactElement {
  const inspection = props.status.inspection;
  const manifest = props.status.stageManifest;
  return (
    <>
      <section className="capture-intake-command">
        <div className="capture-intake-command-head">
          <div><h2 ref={props.headingRef} tabIndex={-1}>{stateLabel(props.status)}</h2></div>
          <span data-status={props.status.qaStatus}>{props.status.qaStatus.replace(/_/gu, " ")}</span>
        </div>
        <div className="capture-intake-metrics">
          <article><ScanSearch aria-hidden="true" /><strong>{inspection?.inventoryFileCount ?? "not available"}</strong><span>files inventoried</span></article>
          <article><FileCheck2 aria-hidden="true" /><strong>{inspection?.plannedFileCount ?? "not available"}</strong><span>files selected</span></article>
          <article><Database aria-hidden="true" /><strong>{inspection === null ? "not available" : formatBytes(inspection.plannedBytes)}</strong><span>candidate-source bytes</span></article>
          <article><FolderLock aria-hidden="true" /><strong>{manifest?.fileCount ?? "not available"}</strong><span>manifest entries</span></article>
        </div>
        <dl className="capture-intake-ledger">
          <div><dt>Consistency</dt><dd>{props.status.consistencyStatus.replace(/_/gu, " ")}</dd></div>
          <div><dt>Copy-plan digest</dt><dd><code>{inspection?.planSha256 ?? "not available"}</code></dd></div>
          <div><dt>Source boundary</dt><dd><code>{props.status.roots?.sourceRoot ?? "not exposed"}</code></dd></div>
          <div><dt>Immutable stage</dt><dd><code>{props.status.roots?.stagingRoot ?? "not exposed"}</code></dd></div>
        </dl>
        <button type="button" className="capture-intake-refresh" onClick={props.onReload}><RefreshCw aria-hidden="true" /> Re-read ledgers</button>
      </section>

      <section className="capture-intake-flow" aria-labelledby="capture-flow-title">
        <div className="capture-intake-section-head"><h2 id="capture-flow-title">Intake stages</h2></div>
        <ol>
          <IntakeStage number="01" name="Read-only inventory" done={inspection !== null} />
          <IntakeStage number="02" name="Evidence-led classification" done={inspection !== null} />
          <IntakeStage number="03" name="Digest-addressed staging" done={props.status.status === "staged"} />
          <IntakeStage number="04" name="Immutable manifest" done={props.status.status === "staged"} />
          <IntakeStage number="05" name="Runtime derivation + review" done={false} />
        </ol>
      </section>

      <section className="capture-intake-caveats" aria-labelledby="capture-caveats-title">
        <div className="capture-intake-section-head"><h2 id="capture-caveats-title">Open gates</h2></div>
        <ul>{props.status.caveats.map((caveat) => <li key={caveat}><AlertTriangle aria-hidden="true" /><div><strong>{caveat.replace(/_/gu, " ").toLowerCase()}</strong><p>{CAVEAT_COPY[caveat]}</p></div></li>)}</ul>
      </section>

      <footer className="capture-intake-footer">
        <Link to="/dev/assets/rooms">Open runtime asset registry <ArrowRight aria-hidden="true" /></Link>
      </footer>
    </>
  );
}
