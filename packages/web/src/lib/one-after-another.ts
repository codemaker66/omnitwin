import { useCallback, useLayoutEffect, useRef } from "react";

/** One thing that a page asks for or shows. The next waits until what it answers has settled. */
type Step = (() => Promise<void> | undefined) | (() => void);

/**
 * For a page that does one thing after another: each step begins once the one before it has settled, and none once the
 * page has been left, for then the next page has the line. The front door, left before its light code was here, went on to
 * ask for the planner's picture beside the photograph at the top of the next one (30 December 2026).
 */
export function useOneAfterAnother(): (...steps: readonly Step[]) => void {
  const here = useRef(false);
  // Set as the page is put in place, before any of its pictures can say that it has loaded.
  useLayoutEffect(() => {
    here.current = true;
    return () => { here.current = false; };
  }, []);
  return useCallback((...steps) => {
    void (async () => {
      for (const step of steps) {
        if (!here.current) return;
        await step();
      }
    })();
  }, []);
}
