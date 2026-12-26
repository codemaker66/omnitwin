import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactElement } from "react";
import { Check, CircleAlert, FileCheck2, LockKeyhole, ShieldCheck } from "lucide-react";
import { msToWallInput, readWallInput } from "../../pages/diary/lib/board-time.js";
import { useVenueTimezone } from "../../pages/hallkeeper/lib/use-venue-timezone.js";
import { deviceZone, zoneNote } from "../hallkeeper/sheet-facts.js";
import { ActivityIndicator, ActivityStatus } from "../shared/Activity.js";
import {
  EVENT_ARCHITECT_OPS_EVIDENCE_KINDS,
  type EventArchitectCandidate,
  type EventArchitectOpsEvidenceKind,
  type EventArchitectOpsEvidenceWitness,
  type EventArchitectOpsReviewDecision,
  type EventArchitectOpsReviewGate,
} from "@omnitwin/types";
import {
  createEventArchitectOpsReview,
  getEventArchitectOpsReview,
} from "../../api/event-architect.js";
import { ApiError } from "../../api/client.js";

/** A date nobody has typed in is null. It is no text but a moment, taken from
 *  the one the panel was opened at, and is shown on the clock in force. What
 *  somebody typed stays as they typed it, and is read by the venue's clock. */
type TypedDate = string | null;

interface WitnessDraft {
  readonly sourceLabel: string;
  readonly sourceReference: string;
  readonly contentDigest: string;
  readonly observedAt: TypedDate;
}

interface ReviewDraft {
  readonly decision: EventArchitectOpsReviewDecision;
  readonly note: string;
  readonly validUntil: TypedDate;
  readonly witnesses: Readonly<Record<EventArchitectOpsEvidenceKind, WitnessDraft>>;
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

/** A moment on the venue's clock, like "10 Dec 2026, 17:00". */
function venueTime(iso: string, zone: string): string {
  return new Date(iso).toLocaleString("en-GB", {
    day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: zone,
  });
}

const EMPTY_WITNESS: WitnessDraft = { sourceLabel: "", sourceReference: "", contentDigest: "", observedAt: null };
const EMPTY_DRAFT: ReviewDraft = {
  decision: "approved",
  note: "",
  validUntil: null,
  witnesses: {
    surveyed_door_positions: EMPTY_WITNESS,
    reviewed_route_model: EMPTY_WITNESS,
    venue_operations_signoff: EMPTY_WITNESS,
  },
};

/** The evidence a refusal names, read from details that could be anything. */
function evidenceNamedIn(details: unknown): EventArchitectOpsEvidenceKind | undefined {
  const named = typeof details === "object" && details !== null && "kind" in details ? details.kind : undefined;
  return EVENT_ARCHITECT_OPS_EVIDENCE_KINDS.find((kind) => kind === named);
}

function statusCopy(gate: EventArchitectOpsReviewGate | null): string {
  if (gate === null || gate.status === "open") return "Awaiting reviewed evidence";
  if (gate.status === "approved") return "Current approval recorded";
  if (gate.status === "rejected") return "Latest review rejected Ops admission";
  return "Latest review has expired";
}

export function EventArchitectOpsReviewPanel(props: {
  readonly candidate: ReviewedCandidate;
  /** Whose clock the panel's dates and times are written and read by. */
  readonly venueId: string;
  readonly requestDigest: string;
  readonly canReview: boolean;
}): ReactElement {
  const [readGate, setReadGate] = useState<EventArchitectOpsReviewGate | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const gate = gateAt(readGate, now);
  const zone = useVenueTimezone(props.venueId);
  const otherClock = zoneNote(zone, deviceZone());
  const [draft, setDraft] = useState<ReviewDraft>(EMPTY_DRAFT);
  // To the minute, as the fields show it.
  const [openedAt] = useState(() => Math.floor(Date.now() / MINUTE_MS) * MINUTE_MS);
  const weekFromOpening = openedAt + 7 * DAY_MS;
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

  /** The moment a date of the form is. Null when it is none, once the panel
   *  has said why and the focus is there: a review cannot be put right later,
   *  so a time that does not happen is never sent as one near it. */
  const momentOf = (typed: TypedDate, untouched: number, label: string, field: HTMLInputElement | null | undefined, seen = false): string | null => {
    const read = typed === null ? { kind: "instant" as const, ms: untouched } : readWallInput(typed, zone);
    if (read.kind === "instant") {
      // On the night the clocks go back an hour comes twice, and is read as the second. What was seen is past, so then it was the first.
      const first = read.ms - HOUR_MS;
      const wasFirst = seen && read.ms > Date.now() && msToWallInput(first, zone) === typed;
      return new Date(wasFirst ? first : read.ms).toISOString();
    }
    setError(read.kind === "skipped"
      ? `${label}: the clocks go forward at the venue that night and skip this time. Choose an earlier or a later one. Nothing was recorded.`
      : `${label} is not a date and a time. Nothing was recorded.`);
    field?.focus();
    return null;
  };

  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const validUntil = momentOf(draft.validUntil, weekFromOpening, "Valid until", validUntilRef.current);
    if (validUntil === null) return;
    const witnesses: EventArchitectOpsEvidenceWitness[] = [];
    for (const kind of WITNESS_KINDS) {
      const witness = draft.witnesses[kind];
      const observedAt = momentOf(witness.observedAt, openedAt, `${WITNESS_LABELS[kind]}, Observed at`, observedRefs.current.get(kind), true);
      if (observedAt === null) return;
      witnesses.push({
        kind,
        sourceLabel: witness.sourceLabel.trim(),
        sourceReference: witness.sourceReference.trim(),
        contentDigest: witness.contentDigest.trim().toLowerCase(),
        observedAt,
      });
    }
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
      if (caught.code === "INVALID_REVIEW_VALIDITY") {
        setError("Valid until must be between one hour and 90 days from now. Nothing was recorded.");
        validUntilRef.current?.focus();
        return;
      }
      const seenLater = caught.code === "EVIDENCE_OBSERVED_LATER" ? evidenceNamedIn(caught.details) : undefined;
      if (seenLater !== undefined) {
        setError(`${WITNESS_LABELS[seenLater]}: Observed at is later than now. Check that time and this device's clock. Nothing was recorded.`);
        observedRefs.current.get(seenLater)?.focus();
        return;
      }
      setError(`${caught.message.replace(/\.$/u, "")}. Nothing was recorded.`);
    }).finally(() => { setSubmitting(false); });
  };

  // The dates the server takes, as of this drawing: every keystroke draws again.
  const drawnAt = Date.now();
  const earliestUntil = msToWallInput(drawnAt + HOUR_MS + 5 * MINUTE_MS, zone);
  const latestUntil = msToWallInput(drawnAt + 90 * DAY_MS - 5 * MINUTE_MS, zone);
  const latestObserved = msToWallInput(drawnAt, zone);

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

      {otherClock === null ? null : <p className="event-architect-ops-readonly">{`Times here are ${otherClock}, by the venue's clock.`}</p>}

      {latest === null ? null : (
        <dl className="event-architect-ops-latest">
          <div><dt>Latest decision</dt><dd>{latest.decision}</dd></div>
          <div><dt>Reviewer authority</dt><dd>{latest.reviewerAuthority.replaceAll("_", " ")}</dd></div>
          <div><dt>Reviewed</dt><dd>{venueTime(latest.reviewedAt, zone)}</dd></div>
          <div><dt>Valid until</dt><dd>{venueTime(latest.validUntil, zone)}</dd></div>
        </dl>
      )}

      {props.canReview ? (
        <form className="event-architect-ops-form" onSubmit={submit}>
          <div className="event-architect-ops-decision-row">
            <label><span>Decision</span><select value={draft.decision} onChange={(event) => { setDraft((current) => ({ ...current, decision: event.target.value === "rejected" ? "rejected" : "approved" })); }}><option value="approved">Approve for Ops admission</option><option value="rejected">Reject for Ops admission</option></select></label>
            <label><span>Valid until</span><input ref={validUntilRef} type="datetime-local" min={earliestUntil} max={latestUntil} value={draft.validUntil ?? msToWallInput(weekFromOpening, zone)} onChange={(event) => { setDraft((current) => ({ ...current, validUntil: event.target.value })); }} required /></label>
          </div>

          <div className="event-architect-ops-witnesses">
            {WITNESS_KINDS.map((kind) => (
              <fieldset key={kind}>
                <legend><FileCheck2 aria-hidden="true" /> {WITNESS_LABELS[kind]}</legend>
                <label><span>Source label</span><input value={draft.witnesses[kind].sourceLabel} onChange={(event) => { updateWitness(kind, { sourceLabel: event.target.value }); }} minLength={3} maxLength={200} required /></label>
                <label><span>Source reference</span><input value={draft.witnesses[kind].sourceReference} onChange={(event) => { updateWitness(kind, { sourceReference: event.target.value }); }} minLength={3} maxLength={500} placeholder="Document URL, registry ID, or controlled path" required /></label>
                <label><span>SHA-256 content digest</span><input value={draft.witnesses[kind].contentDigest} onChange={(event) => { updateWitness(kind, { contentDigest: event.target.value }); }} pattern="[a-fA-F0-9]{64}" maxLength={64} spellCheck={false} required /></label>
                <label><span>Observed at</span><input ref={(input) => { if (input === null) observedRefs.current.delete(kind); else observedRefs.current.set(kind, input); }} type="datetime-local" max={latestObserved} value={draft.witnesses[kind].observedAt ?? msToWallInput(openedAt, zone)} onChange={(event) => { updateWitness(kind, { observedAt: event.target.value }); }} required /></label>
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
