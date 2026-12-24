import { useEffect, useState } from "react";
import {
  endReviewViewerSession,
  heartbeatReviewViewers,
  listReviewViewers,
  type ActiveReviewer,
} from "../api/configuration-reviews.js";

// ---------------------------------------------------------------------------
// useReviewViewers — presence hook for the review detail
//
// Powers the "Catherine is viewing this review" badge in ReviewsView.
// When a review is opened, starts two loops side by side, each at once
// and then on its own timer. Neither waits for the other, and neither
// stops when the other fails:
//
//   - heartbeat (every HEARTBEAT_MS): tells the server "I am here".
//   - poll      (every POLL_MS):      asks "who else is here?".
//
// On unmount, fires an explicit /self DELETE so other viewers drop
// this caller from their badge immediately rather than waiting for
// the 30s active-window to expire.
//
// Errors during heartbeat / poll are deliberately swallowed: the names
// of the last answer stay until the next one comes, and before a first
// answer nobody is named. Nothing about the approval flow depends on it.
// ---------------------------------------------------------------------------

const HEARTBEAT_MS = 10_000;
const POLL_MS = 5_000;

export interface UseReviewViewersResult {
  readonly viewers: readonly ActiveReviewer[];
  readonly loading: boolean;
}

export function useReviewViewers(
  configId: string | null,
): UseReviewViewersResult {
  const [viewers, setViewers] = useState<readonly ActiveReviewer[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (configId === null) {
      setViewers([]);
      setLoading(false);
      return;
    }

    // Typed explicitly so `!cancelled` narrowing inside the cleanup
    // works against a widened boolean (matches the SubmitForReviewPanel
    // pattern that the linter accepts).
    let cancelled: boolean = false;

    const heartbeat = (): void => {
      void heartbeatReviewViewers(configId).catch(() => {
        /* swallow — the next beat will retry */
      });
    };

    const poll = async (): Promise<void> => {
      try {
        const current = await listReviewViewers(configId);
        if (!cancelled) {
          setViewers(current);
          setLoading(false);
        }
      } catch {
        // Swallow — presence UX degrades gracefully on transient
        // network failures.
        if (!cancelled) setLoading(false);
      }
    };

    // Both fire immediately on mount, so that colleagues see this caller
    // and the badge appears without waiting a full interval.
    heartbeat();
    void poll();

    const heartbeatTimer = window.setInterval(heartbeat, HEARTBEAT_MS);
    const pollTimer = window.setInterval(() => {
      void poll();
    }, POLL_MS);

    return () => {
      cancelled = true;
      window.clearInterval(heartbeatTimer);
      window.clearInterval(pollTimer);
      // Fire the explicit leave. We don't await — the interval is
      // already torn down and the component is unmounting.
      void endReviewViewerSession(configId).catch(() => {
        /* swallow */
      });
    };
  }, [configId]);

  return { viewers, loading };
}
