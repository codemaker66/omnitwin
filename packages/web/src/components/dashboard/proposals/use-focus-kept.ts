import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";

/**
 * Where the keyboard goes when what it was on leaves the page. `lost`: something else has come in its place, within the
 * same part. `gone`: the whole part went with it. Never from wherever the person has gone since.
 */
export function useFocusKept(part: RefObject<HTMLElement>, lost: () => void, gone: () => void = lost): void {
  const told = useRef({ lost, gone });
  useLayoutEffect(() => { told.current = { lost, gone }; });
  /** What in the part last had the keyboard. */
  const last = useRef<Element | null>(null);
  useEffect(() => {
    const held = last.current;
    if (held === null || held.isConnected) return;
    last.current = null;
    const active = document.activeElement;
    if (active === null || active === document.body) told.current.lost();
  });
  useLayoutEffect(() => {
    const element = part.current;
    const onFocus = ({ target }: FocusEvent): void => { last.current = target instanceof Element ? target : null; };
    element?.addEventListener("focusin", onFocus);
    return () => {
      element?.removeEventListener("focusin", onFocus);
      // As the part goes, what has the keyboard is still in it.
      if (element?.contains(document.activeElement) === true) told.current.gone();
    };
  }, [part]);
}
