import { useCallback, useEffect, useMemo, useState, type ReactElement } from "react";
import { useParams } from "react-router-dom";
import { AlertCircle, ClipboardCheck, FileText, Printer, RefreshCw, Truck } from "lucide-react";
import type { OpsHandoffPackBundle, OpsTask, TaskGroup } from "@omnitwin/types";
import { getOpsHandoffPack } from "../api/ops-handoff.js";
import { AIDraftPanel } from "../components/ai/AIDraftPanel.js";
import { splitBeoProvenance } from "../lib/beo-provenance.js";
import "../styles/hallkeeper-register.css";
import "./OpsHandoffPage.css";
import { DashboardLayout } from "../components/dashboard/DashboardLayout.js";
import { ChangedSincePack } from "../components/hallkeeper/ChangedSincePack.js";
import { ActivityIndicator } from "../components/shared/Activity.js";
import { deviceZone, zoneNote } from "../components/hallkeeper/sheet-facts.js";
import { canDraftWithAI } from "../lib/role-capabilities.js";
import { useAuthStore } from "../stores/auth-store.js";
import { useVenueTimezone } from "./hallkeeper/lib/use-venue-timezone.js";

type LoadState =
  | { readonly kind: "loading" }
  | { readonly kind: "error"; readonly message: string }
  | { readonly kind: "ready"; readonly bundle: OpsHandoffPackBundle };

/** On the venue's clock, which is named only for a device on another. */
function formatDateTime(iso: string, timeZone: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const when = date.toLocaleString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone,
  });
  const zone = zoneNote(timeZone, deviceZone());
  return zone === null ? when : `${when} ${zone}`;
}

function groupTasks(groups: readonly TaskGroup[], tasks: readonly OpsTask[]): readonly {
  readonly group: TaskGroup;
  readonly tasks: readonly OpsTask[];
}[] {
  return groups.map((group) => ({
    group,
    tasks: tasks.filter((task) => task.taskGroupId === group.id),
  }));
}

function Metric(props: { readonly label: string; readonly value: string | number }): ReactElement {
  return (
    <div className="ops-handoff-metric">
      <span>{props.label}</span>
      <strong>{props.value}</strong>
    </div>
  );
}

function EmptyState(props: { readonly children: string }): ReactElement {
  return <p className="ops-handoff-empty">{props.children}</p>;
}

/** The approved layout's own version, which the compiler writes into the
 *  pack's source label. The pack's `version` counts packs, not layouts. */
export function approvedLayoutVersion(sourceLabel: string): string {
  const version = /\bsnapshot v(\d+)\b/iu.exec(sourceLabel)?.[1];
  return version === undefined ? "Not recorded" : `v${version}`;
}

export function OpsHandoffPage(): ReactElement {
  const { handoffPackId } = useParams<{ handoffPackId: string }>();
  const [state, setState] = useState<LoadState>({ kind: "loading" });
  // Retry asks again through the same effect, so an answer for a pack or an
  // attempt that has been left behind is never shown.
  const [attempt, setAttempt] = useState(0);
  const loadPack = useCallback(() => { setAttempt((count) => count + 1); }, []);

  useEffect(() => {
    let cancelled = false;
    if (handoffPackId === undefined || handoffPackId.length === 0) {
      setState({ kind: "error", message: "The handoff pack link is missing an ID." });
      return;
    }
    setState({ kind: "loading" });
    getOpsHandoffPack(handoffPackId)
      .then((bundle) => {
        if (!cancelled) setState({ kind: "ready", bundle });
      })
      .catch(() => {
        if (!cancelled) {
          setState({
            kind: "error",
            message: "This handoff pack could not be loaded. Check the link, or make it again in the planner from the approved layout.",
          });
        }
      });
    return () => { cancelled = true; };
  }, [handoffPackId, attempt]);

  const handlePrint = useCallback(() => {
    window.print();
  }, []);

  // A pack belongs to its venue; staff work at one, so their venue's clock
  // is the pack's.
  const venueId = useAuthStore((store) => store.user?.venueId ?? null);
  const timeZone = useVenueTimezone(venueId);
  // The AI draft is the venue team's tool, charged to their venue (T-656);
  // the owner of a configuration who is not on the team reads the pack
  // without it.
  const canDraft = useAuthStore((store) => canDraftWithAI(store.user));

  const readyBundle = state.kind === "ready" ? state.bundle : null;
  const taskGroups = useMemo(
    () => readyBundle === null ? [] : groupTasks(readyBundle.taskGroups, readyBundle.opsTasks),
    [readyBundle],
  );
  const setupTasks = taskGroups.find((entry) => entry.group.kind === "setup")?.tasks ?? [];
  const breakdownTasks = taskGroups.find((entry) => entry.group.kind === "breakdown")?.tasks ?? [];
  const roomFlipTasks = taskGroups.find((entry) => entry.group.kind === "room_flip")?.tasks ?? [];
  const supplierTasks = taskGroups.find((entry) => entry.group.kind === "supplier")?.tasks ?? [];

  if (state.kind === "loading") {
    return (
      <DashboardLayout mainLabel="Operations handoff loading">
        <div className="ops-handoff-page ops-handoff-centered" role="status">
        <ActivityIndicator size={64} />
        <h1>Loading handoff pack</h1>
        </div>
      </DashboardLayout>
    );
  }

  if (state.kind === "error") {
    return (
      <DashboardLayout mainLabel="Operations handoff unavailable">
        <div className="ops-handoff-page ops-handoff-centered">
        <AlertCircle aria-hidden="true" />
        <h1>Handoff pack unavailable</h1>
        <p>{state.message}</p>
        <button type="button" onClick={loadPack} className="ops-handoff-secondary">
          <RefreshCw aria-hidden="true" />
          Retry
        </button>
        </div>

      </DashboardLayout>
    );
  }

  const { bundle } = state;
  // Compute once: the split is pure, but three calls in one render is three
  // passes over the same text for no reason.
  const beo = splitBeoProvenance(bundle.beoDocument.body);

  return (
    <DashboardLayout mainLabel="Operations handoff pack">
      <div className="ops-handoff-page">
      <header className="ops-handoff-hero">
        <div>
          <p className="ops-handoff-kicker">{`Internal · pack v${String(bundle.pack.version)}`}</p>
          <h1>Ops handoff pack</h1>
          <p>{bundle.pack.summary}</p>
        </div>
        <button type="button" onClick={handlePrint} className="ops-handoff-primary">
          <Printer aria-hidden="true" />
          Print / export
        </button>
      </header>

      <section className="ops-handoff-metrics" aria-label="Handoff overview">
        <Metric label="Approved layout" value={approvedLayoutVersion(bundle.pack.sourceLabel)} />
        <Metric label="Pick lines" value={bundle.pickListItems.length} />
        <Metric label="Tasks" value={bundle.opsTasks.length} />
        <Metric label="Supplier notes" value={bundle.supplierInstructions.length} />
        <Metric label="Made" value={formatDateTime(bundle.pack.compiledAt, timeZone)} />
      </section>

      {bundle.pack.eventId !== null && <ChangedSincePack configId={bundle.pack.configId} eventId={bundle.pack.eventId} className="ops-handoff-since" linkClassName="ops-handoff-secondary" />}

      <section className="ops-handoff-section">
        <div className="ops-handoff-section-head">
          <ClipboardCheck aria-hidden="true" />
          <div>
            <h2>Pick list</h2>
            <p>{bundle.furniturePickList.totalItems} items · approved layout</p>
          </div>
        </div>
        {bundle.pickListItems.length === 0 ? (
          <EmptyState>No pick-list items.</EmptyState>
        ) : (
          <div className="ops-handoff-table" role="table" aria-label="Furniture pick list">
            <div className="ops-handoff-row ops-handoff-row-head" role="row">
              <span role="columnheader">Item</span>
              <span role="columnheader">Category</span>
              <span role="columnheader">Qty</span>
            </div>
            {bundle.pickListItems.map((item) => (
              <div className="ops-handoff-row" role="row" key={item.id}>
                <span role="cell">{item.name}</span>
                <span role="cell">{item.category}</span>
                <span role="cell">{item.quantity}</span>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="ops-handoff-section">
        <div className="ops-handoff-section-head">
          <ClipboardCheck aria-hidden="true" />
          <div>
            <h2>Setup tasks</h2>
            <p>From the approved layout.</p>
          </div>
        </div>
        {setupTasks.length === 0 ? (
          <EmptyState>No setup tasks.</EmptyState>
        ) : (
          <ol className="ops-handoff-task-list">
            {setupTasks.map((task) => (
              <li key={task.id}>
                <strong>{task.title}</strong>
                <span>{task.detail}</span>
              </li>
            ))}
          </ol>
        )}
      </section>

      <section className="ops-handoff-section">
        <div className="ops-handoff-section-head">
          <RefreshCw aria-hidden="true" />
          <div>
            <h2>Room flip tasks</h2>
            <p>Planning handoff · execution tracked separately.</p>
          </div>
        </div>
        {roomFlipTasks.length === 0 && bundle.roomFlipPlans.length === 0 ? (
          <EmptyState>No room flip linked.</EmptyState>
        ) : (
          <ol className="ops-handoff-task-list">
            {roomFlipTasks.map((task) => (
              <li key={task.id}>
                <strong>{task.title}</strong>
                <span>{task.detail}</span>
              </li>
            ))}
          </ol>
        )}
      </section>

      <section className="ops-handoff-section">
        <div className="ops-handoff-section-head">
          <Truck aria-hidden="true" />
          <div>
            <h2>Supplier notes</h2>
          </div>
        </div>
        <div className="ops-handoff-note-grid">
          {bundle.supplierInstructions.map((instruction) => (
            <article key={instruction.id} className="ops-handoff-note">
              <span>{instruction.category}</span>
              <h3>{instruction.title}</h3>
              <p>{instruction.detail}</p>
            </article>
          ))}
        </div>
        {supplierTasks.length > 0 && (
          <p className="ops-handoff-small">{supplierTasks.length} supplier tasks in the checklist.</p>
        )}
      </section>

      <section className="ops-handoff-section">
        <div className="ops-handoff-section-head">
          <FileText aria-hidden="true" />
          <div>
            <h2>What changed</h2>
            <p>{bundle.snapshotDiff.summary}</p>
          </div>
        </div>
        <div className="ops-handoff-diff">
          <div>
            <h3>Added</h3>
            {bundle.snapshotDiff.payload.added.length === 0 ? (
              <EmptyState>No added pick-list rows.</EmptyState>
            ) : (
              <ul>{bundle.snapshotDiff.payload.added.map((item) => <li key={item}>{item}</li>)}</ul>
            )}
          </div>
          <div>
            <h3>Removed</h3>
            {bundle.snapshotDiff.payload.removed.length === 0 ? (
              <EmptyState>No removed pick-list rows.</EmptyState>
            ) : (
              <ul>{bundle.snapshotDiff.payload.removed.map((item) => <li key={item}>{item}</li>)}</ul>
            )}
          </div>
          <div>
            <h3>Changed</h3>
            {bundle.snapshotDiff.payload.changed.length === 0 ? (
              <EmptyState>No changed pick-list rows.</EmptyState>
            ) : (
              <ul>{bundle.snapshotDiff.payload.changed.map((item) => <li key={item}>{item}</li>)}</ul>
            )}
          </div>
        </div>
      </section>

      <section className="ops-handoff-section">
        <div className="ops-handoff-section-head">
          <FileText aria-hidden="true" />
          <div>
            <h2>BEO internal handoff</h2>
            <p>Staff review required.</p>
          </div>
        </div>
        {canDraft && (
          <div className="ops-handoff-ai-draft">
            <AIDraftPanel
              title="AI BEO / supplier draft"
              useCase="beo_supplier_instruction_draft"
              actionLabel="Draft handoff wording"
              context={{
                handoffPackId: bundle.pack.id,
                summary: bundle.pack.summary,
                version: bundle.pack.version,
                pickListItems: bundle.pickListItems.length,
                setupTasks: setupTasks.length,
                roomFlipTasks: roomFlipTasks.length,
                supplierInstructions: bundle.supplierInstructions.map((instruction) => instruction.title),
                snapshotDiff: bundle.snapshotDiff.summary,
              }}
            />
          </div>
        )}
        {/* The compiler writes provenance lines — snapshot hashes, a compiler
            digest — into the BEO body. They are real and worth keeping, but a
            64-character hash on the page a hallkeeper prints is developer
            vocabulary. Split them out: the wording stays in the block, the
            digests fold into a provenance note that is closed by default. */}
        <pre className="ops-handoff-beo">{beo.body}</pre>
        {beo.provenance.length > 0 && (
          <details className="ops-handoff-provenance">
            <summary>Provenance (hashes and digests)</summary>
            <ul>{beo.provenance.map((line) => <li key={line}>{line}</li>)}</ul>
          </details>
        )}
      </section>

      <section className="ops-handoff-section ops-handoff-sequences">
        <div>
          <h2>Load-in sequence</h2>
          <ol>
            {bundle.loadInSequence.map((step) => (
              <li key={step.id}>
                <strong>{step.title}</strong>
                <span>{step.detail}</span>
              </li>
            ))}
          </ol>
        </div>
        <div>
          <h2>Breakdown sequence</h2>
          <ol>
            {bundle.breakdownSequence.map((step) => (
              <li key={step.id}>
                <strong>{step.title}</strong>
                <span>{step.detail}</span>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {breakdownTasks.length > 0 && (
        <section className="ops-handoff-section">
          <div className="ops-handoff-section-head">
            <ClipboardCheck aria-hidden="true" />
            <div>
              <h2>Breakdown tasks</h2>
            </div>
          </div>
          <ol className="ops-handoff-task-list">
            {breakdownTasks.map((task) => (
              <li key={task.id}>
                <strong>{task.title}</strong>
                <span>{task.detail}</span>
              </li>
            ))}
          </ol>
        </section>
      )}
      </div>

    </DashboardLayout>
  );
}
