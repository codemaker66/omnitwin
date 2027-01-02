import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { PRESS_SETTLES_MS } from "../../pages/hallkeeper/night/use-presses.js";

// ---------------------------------------------------------------------------
// The second tap of one finger. A line's form opens beneath it and closes
// again, a message goes, and each time the rows and buttons around it move:
// the second tap of a double click then lands on whatever has just come under
// the finger, which can be the row's own check. So for half a second after
// such a move no press is taken in the part of the page that moved.
//
// The half second is the finger's and not the page's. It begins once the page
// as it is now has been drawn: nobody can have aimed at what was not there to
// be seen. And a tap counts from when it was made: a slow phone hands it over
// later than that.
//
// By time, and not by the browser's count of clicks: that count goes on only
// while the finger stays on one spot. A keyboard's press goes where the
// keyboard is and never lands on something by moving, and whoever has pressed a
// key since the move has let go of what they pressed: a key ends the wait, for
// itself and for the next press of a finger, however fast that is. Only Enter
// held down, which presses again by itself, is not a press.
//
// Where something grows by itself, only it and what stands below it have
// moved: a press on what stands above goes where it was aimed, and is taken.
// ---------------------------------------------------------------------------

export interface SecondTap {
  /** Something has just moved under the finger: all of the part, or no more than this element and what comes after it. */
  readonly moved: (first?: Element | null) => void;
  /** For the element around all that moves. */
  readonly around: {
    readonly onPointerDownCapture: () => void;
    readonly onKeyDownCapture: (event: KeyboardEvent) => void;
    readonly onKeyUpCapture: () => void;
    readonly onClickCapture: (event: MouseEvent) => void;
  };
}

/** Whether an element comes before another in the page, and is not around it. */
function standsBefore(one: Node, other: Node): boolean {
  return other.compareDocumentPosition(one) === Node.DOCUMENT_POSITION_PRECEDING;
}

export function useSecondTap(): SecondTap {
  const movedAt = useRef(Number.NEGATIVE_INFINITY);
  /** What has moved is not drawn yet. */
  const undrawn = useRef(false);
  const [moves, setMoves] = useState(0);
  useLayoutEffect(() => {
    if (!undrawn.current) return undefined;
    const frame = requestAnimationFrame(() => {
      if (!undrawn.current) return;
      undrawn.current = false;
      movedAt.current = performance.now();
    });
    return () => { cancelAnimationFrame(frame); };
  }, [moves]);
  /** The first of what has moved; null where all of it has. */
  const from = useRef<Element | null>(null);
  /** Enter is held down, and the next click is of its repeating. */
  const held = useRef(false);
  return useMemo(() => ({
    moved: (first = null) => {
      // While an earlier move still counts, what it moved is held off too.
      const counts = undrawn.current || performance.now() - movedAt.current < PRESS_SETTLES_MS;
      from.current = counts && from.current !== first ? null : first;
      undrawn.current = true;
      setMoves((count) => count + 1);
    },
    around: {
      onPointerDownCapture: () => { held.current = false; },
      onKeyDownCapture: (event) => {
        held.current = event.repeat && event.key === "Enter";
        if (held.current) return;
        undrawn.current = false;
        movedAt.current = Number.NEGATIVE_INFINITY;
      },
      onKeyUpCapture: () => { held.current = false; },
      onClickCapture: (event) => {
        if (!held.current && from.current !== null && event.target instanceof Node && standsBefore(event.target, from.current)) return;
        if (!held.current && !undrawn.current && event.timeStamp - movedAt.current >= PRESS_SETTLES_MS) return;
        event.preventDefault();
        event.stopPropagation();
      },
    },
  }), []);
}
