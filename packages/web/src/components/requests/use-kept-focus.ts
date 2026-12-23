import { useLayoutEffect, useRef, type FocusEvent } from "react";

// ---------------------------------------------------------------------------
// useKeptFocus: a press that takes its own button away does not send the
// keyboard back to the top of the page.
//
// On the request slab most presses replace what was pressed: "Seen" gives way
// to "Sending…", "Finish" to how it finished, "Done" takes the whole card off.
// The browser then drops the focus on the page itself, and somebody working
// with a keyboard or a screen reader starts again from the top of the board.
// So when the focus was inside and has just been lost that way, it goes to a
// place that is still there and says where they are. Focus that is anywhere
// else is somebody's own, and is never taken.
//
// Before the paint, not after it: the next key may be pressed at once.
// ---------------------------------------------------------------------------

export interface KeptFocus {
  readonly onFocus: () => void;
  readonly onBlur: (event: FocusEvent<HTMLElement>) => void;
}

export function useKeptFocus(place: () => HTMLElement | null): KeptFocus {
  const inside = useRef(false);
  useLayoutEffect(() => {
    if (!inside.current) return;
    const active = document.activeElement;
    if (active === null || active === document.body) place()?.focus({ preventScroll: true });
  });
  return {
    onFocus: () => { inside.current = true; },
    onBlur: (event) => {
      const next = event.relatedTarget;
      inside.current = next instanceof Node && event.currentTarget.contains(next);
    },
  };
}
