import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { statedGuestCount } from "../../../lib/stated-guest-count.js";

/**
 * The guests a page shows for its record: the copy as it was last read, or the
 * number just given over that copy, until the page has read again. So a page
 * whose next reading is slow, or fails, does not go on saying the number that
 * was changed on it a moment ago.
 */
export function useGuestsShown(stored: number | null | undefined, copy: object | undefined): readonly [number | null, (count: number | null) => void] {
  const [given, setGiven] = useState<{ readonly count: number | null; readonly over: object | undefined } | null>(null);
  // The copy on the page when the number arrives, which may be a newer one than when Save was pressed.
  const latest = useRef(copy);
  useLayoutEffect(() => { latest.current = copy; });
  const give = useCallback((count: number | null): void => { setGiven({ count, over: latest.current }); }, []);
  return [statedGuestCount(given !== null && given.over === copy ? given.count : stored), give];
}
