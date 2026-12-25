import { useEffect, useState } from "react";
import type { ConfigurationReviewStatus } from "@omnitwin/types";
import { getAvailableTransitions } from "../../api/configuration-reviews.js";

// ---------------------------------------------------------------------------
// Where the layout on this sheet stands in the venue's review.
//
// Whoever may open a sheet may read this, and every layout has an answer. A
// question that comes back without one has failed: no signal, or an API that
// did not answer. The sheet then says that it cannot tell. Silence would read
// as "nothing to mind", and the venue may have rejected this very layout. It
// asks again by itself until it has been told; what it was told stands.
// ---------------------------------------------------------------------------

/** What the sheet knows of it: null for the first moments of the first
 *  question, "unknown" once that has failed or is taking long. */
export type SheetReview = ConfigurationReviewStatus | "unknown" | null;

/** How long the first question may take before the sheet says it cannot tell yet. */
export const SHEET_REVIEW_WAIT_MS = 5_000;
/** How often a sheet in view asks again until it has been told. */
export const SHEET_REVIEW_RETRY_MS = 30_000;

export function useSheetReviewStatus(configId: string): SheetReview {
  const [known, setKnown] = useState<{ readonly configId: string; readonly review: Exclude<SheetReview, null> } | null>(null);

  useEffect(() => {
    let over = false;
    const wait = window.setTimeout(cannotTell, SHEET_REVIEW_WAIT_MS);
    const again = window.setInterval(askInView, SHEET_REVIEW_RETRY_MS);
    window.addEventListener("online", askInView);
    document.addEventListener("visibilitychange", askInView);

    function stop(): void {
      over = true;
      window.clearTimeout(wait);
      window.clearInterval(again);
      window.removeEventListener("online", askInView);
      document.removeEventListener("visibilitychange", askInView);
    }
    function cannotTell(): void {
      if (!over) setKnown({ configId, review: "unknown" });
    }
    function ask(): void {
      getAvailableTransitions(configId).then(({ currentStatus }) => {
        if (over) return;
        stop();
        setKnown({ configId, review: currentStatus });
      }, cannotTell);
    }
    function askInView(): void {
      if (document.visibilityState !== "hidden") ask();
    }

    ask();
    return stop;
  }, [configId]);

  return known?.configId === configId ? known.review : null;
}
