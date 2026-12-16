import { useEffect, useId, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import "./SubmitForReviewPanel.css";
import { isPlannerEditable, type ConfigurationReviewStatus } from "@omnitwin/types";
import { ActivityIndicator } from "../shared/Activity.js";
import { captureEditorSession, isCurrentEditorSession } from "../../stores/editor-store.js";
import { useEditorStore } from "../../stores/editor-store.js";
import { useRoomDimensionsStore } from "../../stores/room-dimensions-store.js";
import { PLAN_THUMBNAIL, captureOrthographic } from "../../lib/ortho-capture.js";
import { ApiError } from "../../api/client.js";
import { updatePublicThumbnail } from "../../api/configurations.js";
import { isLayoutTimelineMutationLocked } from "../../lib/layout-timeline-preview-lock.js";
import { useEscapeLayer } from "../../lib/planner-keys.js";
import { flushAutoSave } from "./EditorBridge.js";
import { reportPlanImageFailure } from "./send-layout-flow.js";
import { GangwayRoomNotReadError, recordGangwayReview } from "../../lib/gangway-review-record.js";
import { useLayoutTimelinePreviewStore } from "../../stores/layout-timeline-preview-store.js";
import {
  getAvailableTransitions,
  submitForReview,
  withdrawReview,
} from "../../api/configuration-reviews.js";

// ---------------------------------------------------------------------------
// SubmitForReviewPanel — editor-side review-state affordance.
//
// Renders a status-aware pill + primary CTA in the top-right of the 3D
// editor. Unlike the legacy SaveSendPanel (a single "Send to Events Team"
// button that always opened the enquiry modal), this panel reacts to the
// configuration's current `review_status` and shows:
//
//   draft / changes_requested / rejected /
//   withdrawn                                 → "Submit for Approval" (the
//                                               layout is the planner's to
//                                               edit and send again)
//   submitted / under_review                  → locked banner + "Withdraw"
//   approved                                  → "Approved" read-only pill
//                                               (edits below still go through —
//                                               snapshot is frozen, editor
//                                               shows divergence banner)
//   archived                                  → minimal closed pill
//
// Pre-submit validation guards:
//   1. At least one placed object
//   2. FRONTEND_URL or fallback base URL resolved (server-side concern —
//      we don't pre-check; the server surfaces a 409 if snapshot build fails)
//
// The diagram-thumbnail capture (existing #24 behaviour) runs right before
// the submit so the snapshot carries the freshest top-down view.
// ---------------------------------------------------------------------------

const pill: React.CSSProperties = {
  padding: "6px 12px", fontSize: 11, fontWeight: 600,
  letterSpacing: 0.4, textTransform: "uppercase",
  borderRadius: 999, border: "1px solid transparent",
};

const primaryBtn: React.CSSProperties = {
  padding: "9px 20px", fontSize: 13, fontWeight: 500, letterSpacing: 0.3,
  border: "1px solid rgba(201, 138, 91,0.3)", borderRadius: 6,
  cursor: "pointer", transition: "opacity 0.2s ease",
  background: "linear-gradient(135deg, #c98a5b 0%, #c98a5b 100%)",
  color: "#1a1a1a", boxShadow: "0 2px 12px rgba(201, 138, 91,0.2)",
};

const secondaryBtn: React.CSSProperties = {
  padding: "8px 16px", fontSize: 12, fontWeight: 500,
  border: "1px solid #d0c8b0", borderRadius: 6,
  cursor: "pointer", background: "#fff", color: "#333",
};

// ---------------------------------------------------------------------------
// Status pill + label descriptors
// ---------------------------------------------------------------------------

interface StatusVisual {
  readonly label: string;
  readonly background: string;
  readonly color: string;
  readonly borderColor: string;
}

const STATUS_VISUALS: Readonly<Record<ConfigurationReviewStatus, StatusVisual>> = {
  draft:              { label: "Draft",              background: "#f7f5f0", color: "#666",    borderColor: "#e5e5e0" },
  // Awaiting = sage ink (--vv-sage-ink); changes requested =
  // oxblood (--vv-oxblood on --vv-oxblood-bg). Fix round 1 gave both the same
  // copper ink, so the two states a planner most needs to tell apart looked
  // alike. The awaiting GROUND stays ivory (--vv-ivory-3) rather than a sage
  // tint, so "Awaiting Review" cannot be mistaken for the green "Approved".
  // Distinctness is asserted in src/__tests__/house-tokens.test.ts.
  submitted:          { label: "Awaiting Review",    background: "#fbf8ee", color: "#4a6650", borderColor: "#c3d5bf" },
  under_review:       { label: "Under Review",       background: "#e6f1fd", color: "#1f4e9b", borderColor: "#bcd3ef" },
  approved:           { label: "Approved",           background: "#e8f7ec", color: "#0b6b2c", borderColor: "#a9dfb7" },
  rejected:           { label: "Rejected",           background: "#fdecec", color: "#a02020", borderColor: "#f0b7b7" },
  changes_requested:  { label: "Changes Requested",  background: "#fbf0ec", color: "#8e3a2c", borderColor: "#e3bdb2" },
  withdrawn:          { label: "Withdrawn",          background: "#f5f5f5", color: "#777",    borderColor: "#e0e0e0" },
  archived:           { label: "Archived",           background: "#eeeeee", color: "#666",    borderColor: "#d5d5d5" },
};

function pillStyle(visual: StatusVisual): React.CSSProperties {
  return {
    ...pill,
    background: visual.background,
    color: visual.color,
    borderColor: visual.borderColor,
  };
}

export const TIMELINE_PREVIEW_REVIEW_MESSAGE =
  "Exit the room timeline preview before changing this saved plan's review status.";

function assertReviewMutationAllowed(): void {
  if (isLayoutTimelineMutationLocked()) {
    throw new Error(TIMELINE_PREVIEW_REVIEW_MESSAGE);
  }
}

/**
 * The review mutation boundary. It deliberately owns the preview checks so a
 * caller cannot bypass the panel's disabled state by invoking the flow itself.
 */
export async function submitConfigurationForReview(
  configId: string,
  notifyTeam?: boolean,
): Promise<ConfigurationReviewStatus> {
  return (await submitReviewWithNotifications(configId, notifyTeam)).reviewStatus;
}

async function submitReviewWithNotifications(configId: string, notifyTeam?: boolean): ReturnType<typeof submitForReview> {
  const session = captureEditorSession();
  const assertCurrent = (): void => {
    assertReviewMutationAllowed();
    if (useEditorStore.getState().configId !== configId || !isCurrentEditorSession(session)) {
      throw new Error("The open layout changed. Submit from the current layout.");
    }
  };
  assertCurrent();
  const saved = await flushAutoSave();
  assertCurrent();
  if (!saved) {
    throw new Error("Save failed. Retry before submitting the layout.");
  }
  // The gangway review goes to the venue with the layout: the submit snapshots its metadata.
  try {
    await recordGangwayReview();
  } catch (error) {
    if (!(error instanceof GangwayRoomNotReadError)) throw new Error("Saving the gangway review failed. Retry before submitting the layout.");
    // A read still out may yet answer, so trying again can work. One that failed is made again only with the layout.
    throw new Error(error.readFailed
      ? "This layout is saved, but its room could not be loaded, so it was not sent. Reload the page, then send it again."
      : "This layout is saved, but its room has not loaded yet, so it was not sent. Try again in a moment.");
  }
  assertCurrent();

  // Best-effort floor-plan capture. A capture problem is non-blocking, but a
  // timeline lock appearing across either await must stop the review mutation.
  try {
    const { scene, space, isPublicPreview } = useEditorStore.getState();
    assertReviewMutationAllowed();
    if (scene !== null && space !== null && isPublicPreview) {
      const { width: w, length: l } = useRoomDimensionsStore.getState().dimensions;
      const dataUrl = await captureOrthographic(scene, w, l, PLAN_THUMBNAIL);
      // No plan to attach (a blank draw, or none within the API's cap).
      if (dataUrl === null) reportPlanImageFailure(null);
      assertCurrent();
      if (dataUrl !== null) {
        await updatePublicThumbnail(configId, dataUrl);
        assertCurrent();
      }
    }
  } catch (error) {
    // The API's answer stands whatever the editor did meanwhile, so it is reported first.
    if (error instanceof ApiError) reportPlanImageFailure(error);
    if (isLayoutTimelineMutationLocked()) throw error;
    // Capture/upload failure is non-blocking for the review submission.
  }

  assertCurrent();
  const result = notifyTeam === undefined ? await submitForReview(configId) : await submitForReview(configId, undefined, notifyTeam);
  assertCurrent();
  return result;
}

export async function withdrawConfigurationReview(
  configId: string,
): Promise<ConfigurationReviewStatus> {
  assertReviewMutationAllowed();
  const next = await withdrawReview(configId);
  assertReviewMutationAllowed();
  return next;
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export function SubmitForReviewPanel(): React.ReactElement | null {
  const disclosureId = useId();
  const disclosureButton = useRef<HTMLButtonElement>(null);
  const [expanded, setExpanded] = useState(false);
  const hasObjects = useEditorStore((s) => s.objects.length > 0);
  const configId = useEditorStore((s) => s.configId);
  // Public-preview configs belong to the guest-enquiry flow (SaveSendPanel).
  // The review workflow is authenticated-only: skip rendering + skip the
  // auth-gated available-transitions call so we don't generate 401 noise
  // for anonymous visitors.
  const isPublicPreview = useEditorStore((s) => s.isPublicPreview);
  const timelinePreviewActive = useLayoutTimelinePreviewStore((state) => state.mode !== "inactive");

  const [eligibilityConfigId, setEligibilityConfigId] = useState<string | null>(null);
  const [demoEligible, setDemoEligible] = useState(false);
  const [notifyTeam, setNotifyTeam] = useState(true);
  const [completion, setCompletion] = useState<string | null>(null);
  const submitOperation = useRef(0);
  const [reviewStatus, setReviewStatus] = useState<ConfigurationReviewStatus | null>(null);
  const [loading, setLoading] = useState(false);
  const [inFlight, setInFlight] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Fetch review status on mount + when configId changes. We read the
  // available-transitions endpoint because it returns both the current
  // status AND the transitions the role can perform — lets us render
  // the right CTA without a second request.
  useEffect(() => {
    submitOperation.current += 1;
    setExpanded(false);
    setEligibilityConfigId(null);
    setDemoEligible(false);
    setNotifyTeam(true);
    setInFlight(false);
    setCompletion(null);
    if (configId === null || isPublicPreview) {
      setReviewStatus(null);
      return;
    }
    // Typed explicitly as `boolean` (not the literal `false`) so the
    // post-mount mutation in the cleanup closure is visible to the
    // `!cancelled` narrowing below — otherwise @typescript-eslint's
    // no-unnecessary-condition flags every guard as dead.
    let cancelled: boolean = false;
    setLoading(true);
    setError(null);
    void (async () => {
      try {
        const { currentStatus, internalDemoReviewEligible } = await getAvailableTransitions(configId);
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- mutated by cleanup closure
        if (!cancelled) {
          setReviewStatus(currentStatus);
          // The editor's view-only reason follows the review state too.
          useEditorStore.getState().setReviewStatus(configId, currentStatus);
          setDemoEligible(internalDemoReviewEligible);
          setEligibilityConfigId(configId);
        }
      } catch {
        // Silent — the panel degrades to "not available" state instead
        // of blocking the editor on a transient network hiccup. User can
        // still save (auto-save is independent); refresh re-tries.
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- mutated by cleanup closure
        if (!cancelled) setReviewStatus(null);
      } finally {
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- mutated by cleanup closure
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [configId, isPublicPreview]);

  const shown = configId !== null && !isPublicPreview && hasObjects && !loading && reviewStatus !== null;

  // Escape folds the open panel and hands focus back to its disclosure.
  useEscapeLayer("panel", {
    open: shown && expanded,
    onEscape: () => { setExpanded(false); },
    returnFocusTo: disclosureButton,
  });

  if (!shown) {
    return null;
  }

  const eligibleHere = demoEligible && eligibilityConfigId === configId;
  const visual = STATUS_VISUALS[reviewStatus];
  // The review lock's own rule: wherever the planner may edit, they may send
  // the layout (again) for approval. A copy of the list here once left a
  // withdrawn layout with neither edits nor a way to send it back.
  const isEditable = isPlannerEditable(reviewStatus);
  const isLocked = reviewStatus === "submitted" || reviewStatus === "under_review";

  // -------------------------------------------------------------------------
  // Submit handler — flush auto-save, capture diagram, call submit API
  // -------------------------------------------------------------------------

  const handleSubmit = (): void => {
    const session = captureEditorSession();
    const operation = ++submitOperation.current;
    setInFlight(true);
    setError(null);
    setCompletion(null);
    void (async () => {
      try {
        const result = await submitReviewWithNotifications(configId, eligibleHere ? notifyTeam : undefined);
        if (!isCurrentEditorSession(session) || submitOperation.current !== operation) return;
        setReviewStatus(result.reviewStatus);
        useEditorStore.getState().setReviewStatus(configId, result.reviewStatus);
        if (result.notificationPolicy === "suppressed_demo") setCompletion("Submitted for internal demo review. Team notifications were suppressed.");
      } catch (err) {
        if (isCurrentEditorSession(session) && submitOperation.current === operation) {
          setError(err instanceof Error ? err.message : "Failed to submit for review");
        }
      } finally {
        if (submitOperation.current === operation) setInFlight(false);
      }
    })();
  };

  const handleWithdraw = (): void => {
    const session = captureEditorSession();
    const operation = ++submitOperation.current;
    setInFlight(true);
    setError(null);
    setCompletion(null);
    void (async () => {
      try {
        const next = await withdrawConfigurationReview(configId);
        if (!isCurrentEditorSession(session) || submitOperation.current !== operation) return;
        setReviewStatus(next);
        useEditorStore.getState().setReviewStatus(configId, next);
      } catch (err) {
        if (isCurrentEditorSession(session) && submitOperation.current === operation) {
          setError(err instanceof Error ? err.message : "Failed to withdraw");
        }
      } finally {
        if (submitOperation.current === operation) setInFlight(false);
      }
    })();
  };

  // -------------------------------------------------------------------------
  // Render
  // -------------------------------------------------------------------------

  return (
    <section className="submit-review" data-testid="submit-for-review-panel" data-status={reviewStatus}>
      <button type="button" ref={disclosureButton} className="submit-review__summary"
        id={`${disclosureId}-summary`} aria-controls={`${disclosureId}-body`} aria-expanded={expanded}
        aria-label={`Review saved plan: ${visual.label}${error === null ? "" : ", action failed"}`}
        aria-busy={inFlight} onClick={() => { setExpanded(value => !value); }}>
        {inFlight && <ActivityIndicator size={16} />}
        <span>Review</span>
        <span style={pillStyle(visual)}>{timelinePreviewActive ? `Saved plan: ${visual.label}` : visual.label}</span>
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      <div className="submit-review__body" id={`${disclosureId}-body`} hidden={!expanded}
        role="region" aria-labelledby={`${disclosureId}-summary`}>

      {isEditable && eligibleHere && (
        <label className="submit-review__notification-choice">
          <input type="checkbox" checked={notifyTeam} disabled={inFlight || timelinePreviewActive}
            onChange={event => { setNotifyTeam(event.target.checked); }} /> Notify team
          <span>Uncheck to record an internal review without emailing the team. Offered only on rehearsal plans.</span>
        </label>
      )}
      {completion !== null && <span className="submit-review__message" role="status">{completion}</span>}
      {isEditable && (
        <button
          type="button"
          style={{ ...primaryBtn, opacity: inFlight || timelinePreviewActive ? 0.6 : 1 }}
          onClick={handleSubmit}
          disabled={inFlight || timelinePreviewActive}
          data-testid="submit-for-review-button"
          title={timelinePreviewActive ? TIMELINE_PREVIEW_REVIEW_MESSAGE : undefined}
        >
          {inFlight && <ActivityIndicator size={16} />}
          {inFlight
            ? "Submitting…"
            : timelinePreviewActive ? "Exit preview to submit" : "Submit for Approval"}
        </button>
      )}

      {isLocked && (
        <button
          type="button"
          style={{ ...secondaryBtn, opacity: inFlight || timelinePreviewActive ? 0.6 : 1 }}
          onClick={handleWithdraw}
          disabled={inFlight || timelinePreviewActive}
          data-testid="withdraw-review-button"
          title={timelinePreviewActive
            ? TIMELINE_PREVIEW_REVIEW_MESSAGE
            : "Withdraw your submission to edit the layout"}
        >
          {inFlight && <ActivityIndicator size={16} />}
          {inFlight ? "Withdrawing…" : timelinePreviewActive ? "Exit preview to withdraw" : "Withdraw"}
        </button>
      )}

      {error !== null && (
        <div
          role="alert"
          className="submit-review__message"
          style={{
            padding: "6px 12px",
            fontSize: 12,
            borderRadius: 6,
            background: "#fdecec",
            color: "#a02020",
            border: "1px solid #f0b7b7",
          }}
        >
          {error}
        </div>
      )}
      </div>
    </section>
  );
}
