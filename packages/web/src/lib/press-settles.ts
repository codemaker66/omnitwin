import { useCallback, useLayoutEffect, useRef } from "react";

// ---------------------------------------------------------------------------
// A press can put another button in its own place: "They know" gives way to
// "Take it back". So can a reading that comes while a finger is on its way
// down. The second tap of the same finger is not a press on what has just
// come, and a phone may count it as a first one: only the time tells.
// ---------------------------------------------------------------------------

/** How long a button that has just come where another was takes no press. */
export const PRESS_SETTLES_MS = 500;

/**
 * Whether the button of a place has only just come there. `does` says what a
 * press on it would do, null while there is none; `asked` that whoever is at
 * the screen has just changed that themselves, elsewhere on the page. A tap
 * counts from when it was made, its event's `timeStamp`: a slow phone hands it
 * over later than that.
 */
export function useJustCame(does: string | null, asked = false): (madeAtMs?: number) => boolean {
  const last = useRef(does);
  const cameAtMs = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (last.current === does) return;
    if (last.current !== null && !asked) cameAtMs.current = performance.now();
    last.current = does;
  }, [does, asked]);
  return useCallback((madeAtMs = performance.now()) => cameAtMs.current !== null && madeAtMs - cameAtMs.current < PRESS_SETTLES_MS, []);
}
