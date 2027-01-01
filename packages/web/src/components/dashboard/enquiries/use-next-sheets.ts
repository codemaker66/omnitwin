import { useCallback } from "react";
import type { NextSetupSheets } from "@omnitwin/types";
import { getNextSetupSheets } from "../../../api/next-sheets.js";
import { useWaitingCount } from "./use-waiting-count.js";

/**
 * The venue's next approved setup sheets, for the first screen (NextSheets.tsx,
 * T-1159); null while they have not been read, for nobody's venue, and from an
 * API that does not know the question. Read with the desk's other numbers:
 * when it opens, and when it is looked at again after a while. A read that
 * fails says nothing: the Day Board has every one of them.
 */
export function useNextSheets(venueId: string | null): NextSetupSheets | null {
  const read = useCallback(
    (signal: AbortSignal): Promise<NextSetupSheets | null> => venueId === null ? Promise.resolve(null) : getNextSetupSheets(venueId, signal),
    [venueId],
  );
  return useWaitingCount(venueId, read);
}
