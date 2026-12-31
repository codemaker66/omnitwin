import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactElement } from "react";
import { Check, CircleAlert, FileCheck2, LockKeyhole, ShieldCheck } from "lucide-react";
import { ActivityIndicator, ActivityStatus } from "../shared/Activity.js";
import type {
  EventArchitectCandidate,
  EventArchitectOpsEvidenceKind,
  EventArchitectOpsReviewDecision,
  EventArchitectOpsReviewGate,
} from "@omnitwin/types";
import {
  createEventArchitectOpsReview,
  getEventArchitectOpsReview,
} from "../../api/event-architect.js";
import { ApiError } from "../../api/client.js";
import { venueTimeZone } from "../../lib/venue-zone.js";
import { msToWallInput, readWallInput, type WallReading } from "../../pages/diary/lib/board-time.js";

interface WitnessDraft {
  readonly sourceLabel: string;
  readonly sourceReference: string;
  readonly contentDigest: string;
  readonly observedAt: string;
}

interface ReviewDraft {
  readonly decision: EventArchitectOpsReviewDecision;
  readonly note: string;
  readonly validUntil: string;
  readonly witnesses: Readonly<Record<EventArchitectOpsEvidenceKind, WitnessDraft>>;
  /** When the draft was made: its times are written from this moment. */
  readonly madeAtMs: number;
}

const WITNESS_LABELS: Readonly<Record<EventArchitectOpsEvidenceKind, string>> = {
  surveyed_door_positions: "Surveyed door positions",
  reviewed_route_model: "Reviewed route model",
  venue_operations_signoff: "Venue operations sign-off",
};

const WITNESS_KINDS = [
  "surveyed_door_positions",
  "reviewed_route_model",
  "venue_operations_signoff",
] as const satisfies readonly EventArchitectOpsEvidenceKind[];

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
/** How long a review stands for, unless its reviewer says otherwise. */
const VALID_FOR_MS = 7 * DAY_MS;
/** The longest a browser's timer can be set for; one set for longer fires at once. */
const LONGEST_TIMER_MS = 2 ** 31 - 1;

/** What the panel reads of a candidate: which one it is, and the digests a
 *  review is held to. */
interface ReviewedCandidate extends Pick<EventArchitectCandidate, "candidateId" | "snapshotDigest"> {
  readonly validation: Pick<EventArchitectCandidate["validation"], "proofDigest">;
  readonly guestFlowEvidence: Pick<EventArchitectCandidate["guestFlowEvidence"], "artifactHash">;
}

/** The gate as it stands at `now`: an approval past its last moment has run
 *  out, whatever the server said when it was read. */
function gateAt(gate: EventArchitectOpsReviewGate | null, now: number): EventArchitectOpsReviewGate | null {
  if (gate?.status !== "approved" || gate.activeArtifact === null || Date.parse(gate.activeArtifact.validUntil) > now) return gate;
  return { ...gate, status: "expired", blockingForOpsCompilation: true };
}

/** What a date and time box says, as a moment: the hours of a review are the venue's, wherever its reviewer sits. A box
 *  that still shows the time the draft was made with is that moment itself: in the hour that comes twice as the clocks
 *  go back, the words alone could be either. */
function momentOf(typed: string, madeWithMs: number): WallReading {
  return typed === msToWallInput(madeWithMs) ? { kind: "instant", ms: Math.floor(madeWithMs / MINUTE_MS) * MINUTE_MS } : readWallInput(typed);
}

/** Why a box's time cannot be recorded, in the words that stand behind the box's name. */
const NOT_A_MOMENT: Readonly<Record<Exclude<WallReading["kind"], "instant">, string>> = {
  skipped: "the clocks go forward that night and skip this time. Choose an earlier or a later one.",
  unreadable: "write the date in full, with all four figures of the year.",
};

/** A moment on record, by the venue's clock. */
function saidAt(iso: string): string {
  return new Date(iso).toLocaleString("en-GB", { timeZone: venueTimeZone() });
}

function initialDraft(): ReviewDraft {
  const madeAtMs = Date.now();
  const observedAt = msToWallInput(madeAtMs);
  const validUntil = msToWallInput(madeAtMs + VALID_FOR_MS);
  const emptyWitness = (): WitnessDraft => ({
    sourceLabel: "",
    sourceReference: "",
    contentDigest: "",
    observedAt,
  });
  return {
    madeAtMs,
    decision: "approved",
    note: "",
    validUntil,
    witnesses: {
      surveyed_door_positions: emptyWitness(),
      reviewed_route_model: emptyWitness(),
      venue_operations_signoff: emptyWitness(),
    },
  };
}

function statusCopy(gate: EventArchitectOpsReviewGate | null): string {
  if (gate === null || gate.status === "open") return "Awaiting reviewed evidence";
  if (gate.status === "approved") return "Current approval recorded";
  if (gate.status === "rejected") return "Latest review rejected Ops admission";
  return "Latest review has expired";
}

export function EventArchitectOpsReviewPanel(props: {
  readonly candidate: ReviewedCandidate;
  readonly requestDigest: string;
  readonly canReview: boolean;
}): ReactElement {
  const [readGate, setReadGate] = useState<EventArchitectOpsReviewGate | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const gate = gateAt(readGate, now);
  const [draft, setDraft] = useState<ReviewDraft>(initialDraft);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const idempotencyRef = useRef<{ readonly fingerprint: string; readonly key: string } | null>(null);
  const validUntilRef = useRef<HTMLInputElement>(null);
  const observedRefs = useRef(new Map<EventArchitectOpsEvidenceKind, HTMLInputElement>());
  // A read begun before a review was recorded, or before a later read, is not shown over it.
  const answers = useRef(0);
  const { candidateId } = props.candidate;

  const showGate = useCallback((next: EventArchitectOpsReviewGate) => {
    answers.current += 1;
    setNow(Date.now());
    setReadGate(next);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    setReadGate(null);
    const asked = answers.current;
    void getEventArchitectOpsReview(candidateId, controller.signal)
      .then((read) => { if (!controller.signal.aborted && asked === answers.current) showGate(read); })
      .catch((caught: unknown) => {
        if (controller.signal.aborted || (caught instanceof DOMException && caught.name === "AbortError")) return;
        setError("Ops review could not be loaded.");
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => { controller.abort(); };
  }, [candidateId, showGate]);

  // The gate again for a screen left open: when the approval it shows runs
  // out, and when the person comes back to the page. What is on screen stays
  // if the read fails, and nothing they are writing is touched.
  const approvedUntil = readGate?.status === "approved" ? readGate.activeArtifact?.validUntil ?? null : null;
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const readAgain = (): void => {
      const asked = answers.current;
      setNow(Date.now());
      getEventArchitectOpsReview(candidateId, controller.signal).then(
        (read) => { if (!controller.signal.aborted && asked === answers.current) showGate(read); },
        () => undefined,
      );
    };
    const wait = (): void => {
      if (approvedUntil === null) return;
      const left = Date.parse(approvedUntil) - Date.now();
      if (left < 0) return;
      timer = setTimeout(left > LONGEST_TIMER_MS ? wait : readAgain, Math.min(left, LONGEST_TIMER_MS));
    };
    const onVisible = (): void => { if (document.visibilityState === "visible") readAgain(); };
    wait();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      controller.abort();
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [approvedUntil, candidateId, showGate]);

  const updateWitness = (
    kind: EventArchitectOpsEvidenceKind,
    patch: Partial<WitnessDraft>,
  ): void => {
    setDraft((current) => ({
      ...current,
      witnesses: {
        ...current.witnesses,
        [kind]: { ...current.witnesses[kind], ...patch },
      },
    }));
  };

  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const said = (name: string, read: WallReading, field: HTMLInputElement | null | undefined): string | null => {
      if (read.kind === "instant") return new Date(read.ms).toISOString();
      setError(`${name}: ${NOT_A_MOMENT[read.kind]} Nothing was recorded.`);
      field?.focus();
      return null;
    };
    const validUntil = said("Valid until", momentOf(draft.validUntil, draft.madeAtMs + VALID_FOR_MS), validUntilRef.current);
    if (validUntil === null) return;
    const seenAt = new Map<EventArchitectOpsEvidenceKind, string>();
    for (const kind of WITNESS_KINDS) {
      const at = said(`${WITNESS_LABELS[kind]}: Observed at`, momentOf(draft.witnesses[kind].observedAt, draft.madeAtMs), observedRefs.current.get(kind));
      if (at === null) return;
      seenAt.set(kind, at);
    }
    const witnesses = WITNESS_KINDS.map((kind) => ({
      kind,
      sourceLabel: draft.witnesses[kind].sourceLabel.trim(),
      sourceReference: draft.witnesses[kind].sourceReference.trim(),
      contentDigest: draft.witnesses[kind].contentDigest.trim().toLowerCase(),
      observedAt: seenAt.get(kind) ?? "",
    }));
    const envelope = {
      expectedRequestDigest: props.requestDigest,
      expectedSnapshotDigest: props.candidate.snapshotDigest,
      expectedProofDigest: props.candidate.validation.proofDigest,
      expectedGuestFlowArtifactHash: props.candidate.guestFlowEvidence.artifactHash,
      decision: draft.decision,
      note: draft.note.trim(),
      validUntil,
      witnesses,
    };
    const fingerprint = JSON.stringify(envelope);
    const existing = idempotencyRef.current;
    const key = existing?.fingerprint === fingerprint
      ? existing.key
      : `event-architect:ops-review:${crypto.randomUUID()}`;
    idempotencyRef.current = { fingerprint, key };
    setSubmitting(true);
    setError(null);
    void createEventArchitectOpsReview(candidateId, {
      idempotencyKey: key,
      ...envelope,
    }).then(showGate).catch((caught: unknown) => {
      // Only the server's own refusal says that nothing was recorded. A dropped
      // connection, an answer this page cannot read and a fault on the way are
      // none of them that: the review may well be on record.
      if (!(caught instanceof ApiError) || caught.status < 400 || caught.status >= 500) {
        setError("We could not confirm whether the review was recorded. Record it again: unchanged, it is recorded once.");
        return;
      }
      if (caught.code !== "INVALID_REVIEW_VALIDITY") {
        setError(`${caught.message.replace(/\.$/u, "")}. Nothing was recorded.`);
        return;
      }
      // The server gives one reason for two dates: evidence seen in the
      // future, and a review that runs for too short or too long a time.
      const early = witnesses.find((witness) => Date.parse(witness.observedAt) > Date.now());
      setError(early === undefined
        ? "Valid until must be between one hour and 90 days from now. Nothing was recorded."
        : `${WITNESS_LABELS[early.kind]}: Observed at cannot be later than now. Nothing was recorded.`);
      (early === undefined ? validUntilRef.current : observedRefs.current.get(early.kind))?.focus();
    }).finally(() => { setSubmitting(false); });
  };

  // The dates the server takes, as of this drawing: every keystroke draws again.
  const drawnAt = Date.now();
  const earliestUntil = msToWallInput(drawnAt + HOUR_MS + 5 * MINUTE_MS);
  const latestUntil = msToWallInput(drawnAt + 90 * DAY_MS - 5 * MINUTE_MS);
  const latestObserved = msToWallInput(drawnAt);

  const latest = gate?.history[0] ?? null;
  const digestLabel = latest?.artifactDigest.slice(0, 12) ?? "none";

  return (
    <section className="event-architect-ops-review" aria-labelledby="event-architect-ops-review-title">
      <header>
        <div>
          <h2 id="event-architect-ops-review-title">Ops review evidence</h2>
        </div>
        <span className={`event-architect-ops-status event-architect-ops-status--${gate?.status ?? "open"}`}>
          {gate?.status === "approved" ? <Check aria-hidden="true" /> : <LockKeyhole aria-hidden="true" />}
          {statusCopy(gate)}
        </span>
      </header>

      <div className="event-architect-ops-summary">
        <ShieldCheck aria-hidden="true" />
        <div>
          <strong>{gate?.blockingForOpsCompilation === false ? "Ops evidence gate resolved" : "Ops compilation remains blocked"}</strong>
          <p>Approval requires surveyed doors, a reviewed route model and venue sign-off for this exact candidate and its simulated flow.</p>
        </div>
        <code>artifact {digestLabel}</code>
      </div>

      {loading ? <ActivityStatus className="event-architect-ops-loading">Loading review history…</ActivityStatus> : null}
      {error === null ? null : <p className="event-architect-ops-error" role="alert"><CircleAlert aria-hidden="true" /> {error}</p>}

      {latest === null ? null : (
        <dl className="event-architect-ops-latest">
          <div><dt>Latest decision</dt><dd>{latest.decision}</dd></div>
          <div><dt>Reviewer authority</dt><dd>{latest.reviewerAuthority.replaceAll("_", " ")}</dd></div>
          <div><dt>Reviewed</dt><dd>{saidAt(latest.reviewedAt)}</dd></div>
          <div><dt>Valid until</dt><dd>{saidAt(latest.validUntil)}</dd></div>
        </dl>
      )}

      {props.canReview ? (
        <form className="event-architect-ops-form" onSubmit={submit}>
          <div className="event-architect-ops-decision-row">
            <label><span>Decision</span><select value={draft.decision} onChange={(event) => { setDraft((current) => ({ ...current, decision: event.target.value === "rejected" ? "rejected" : "approved" })); }}><option value="approved">Approve for Ops admission</option><option value="rejected">Reject for Ops admission</option></select></label>
            <label><span>Valid until</span><input ref={validUntilRef} type="datetime-local" min={earliestUntil} max={latestUntil} value={draft.validUntil} onChange={(event) => { setDraft((current) => ({ ...current, validUntil: event.target.value })); }} required /></label>
          </div>

          <p className="event-architect-ops-clock">Every time here is by the venue’s clock.</p>
          <div className="event-architect-ops-witnesses">
            {WITNESS_KINDS.map((kind) => (
              <fieldset key={kind}>
                <legend><FileCheck2 aria-hidden="true" /> {WITNESS_LABELS[kind]}</legend>
                <label><span>Source label</span><input value={draft.witnesses[kind].sourceLabel} onChange={(event) => { updateWitness(kind, { sourceLabel: event.target.value }); }} minLength={3} maxLength={200} required /></label>
                <label><span>Source reference</span><input value={draft.witnesses[kind].sourceReference} onChange={(event) => { updateWitness(kind, { sourceReference: event.target.value }); }} minLength={3} maxLength={500} placeholder="Document URL, registry ID, or controlled path" required /></label>
                <label><span>SHA-256 content digest</span><input value={draft.witnesses[kind].contentDigest} onChange={(event) => { updateWitness(kind, { contentDigest: event.target.value }); }} pattern="[a-fA-F0-9]{64}" maxLength={64} spellCheck={false} required /></label>
                <label><span>Observed at</span><input ref={(input) => { if (input === null) observedRefs.current.delete(kind); else observedRefs.current.set(kind, input); }} type="datetime-local" max={latestObserved} value={draft.witnesses[kind].observedAt} onChange={(event) => { updateWitness(kind, { observedAt: event.target.value }); }} required /></label>
              </fieldset>
            ))}
          </div>

          <label className="event-architect-ops-note"><span>Review note</span><textarea value={draft.note} onChange={(event) => { setDraft((current) => ({ ...current, note: event.target.value })); }} minLength={10} maxLength={2000} rows={3} required /></label>
          <button type="submit" disabled={submitting}>{submitting ? <ActivityIndicator size={20} /> : <ShieldCheck aria-hidden="true" />}{submitting ? "Recording review" : "Record review"}</button>
          <p className="event-architect-ops-immutability"><LockKeyhole aria-hidden="true" /> Reviews cannot be changed or deleted. New decisions replace earlier approvals; expired approvals block Ops.</p>
        </form>
      ) : (
        <p className="event-architect-ops-readonly"><LockKeyhole aria-hidden="true" /> Only venue managers, staff, hallkeepers or administrators can record a review.</p>
      )}
    </section>
  );
}
