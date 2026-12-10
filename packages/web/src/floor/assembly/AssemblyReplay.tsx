// ---------------------------------------------------------------------------
// AssemblyReplay — the Grand Assembly's Skip over the drawn hall.
//
// While the Assembly plays it is the Skip (Blake: "a visible skip which speeds
// it up"): a first press plays the show on at speed, a second goes straight to
// the end. On a device that asks for reduced motion it says "Skip to the end"
// from the start and its first press goes there: a show played on at speed is
// more motion, not less. At rest it is gone: Present replays the Assembly on
// request (components/editor/planner-present.ts). As the show ends it stays a
// moment, fading, so a press already on its way to it lands on it and not the
// room.
// ---------------------------------------------------------------------------

import { useEffect, useRef, useState, type ReactElement } from "react";
import { useReducedMotion } from "../../pages/landing/useReducedMotion.js";
import { usePlacementStore } from "../../stores/placement-store.js";
import { isThresholdCovering, usePlannerArrivalStore } from "../../stores/planner-arrival-store.js";
import { REPLAY_SETTLE_MS, hurryAssembly, pressEndsAssembly, useAssemblyRecallStore } from "./recall.js";
import "./assembly.css";

// The Skip stays REPLAY_SETTLE_MS once the Assembly gives the room back, fading as it goes (assembly.css). A
// hurried show can end under a press already on its way to the Skip; landing on the room it would select or
// deselect a piece, so it lands on the Skip, which lets it go.
export { REPLAY_SETTLE_MS };

/** What the Skip says: what its next press does. */
function skipWords(pressEnds: boolean): string {
  return pressEnds ? "Skip to the end" : "Skip";
}

export function AssemblyReplay(): ReactElement | null {
  const playing = useAssemblyRecallStore((state) => state.active);
  const thresholdCovering = usePlannerArrivalStore((state) => isThresholdCovering(state.phase));
  const fast = useAssemblyRecallStore((state) => state.fast);
  const reducedMotion = useReducedMotion();
  /** The next press ends the show: it has been hurried, or the device asks for reduced motion (recall.ts). */
  const pressEnds = pressEndsAssembly(fast, reducedMotion);
  const restedAt = useAssemblyRecallStore((state) => state.restedAt);
  const furnished = usePlacementStore((state) => state.placedItems.length > 0);
  /** What the Skip last said while the show played: it keeps its words as it fades. Null once it has gone. */
  const [lastWords, setLastWords] = useState<string | null>(null);
  const control = useRef<HTMLButtonElement | null>(null);
  /** Where focus was before it came to the Skip: it goes back there as the Skip goes. */
  const cameFrom = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (playing) setLastWords(skipWords(pressEnds));
  }, [playing, pressEnds]);

  useEffect(() => {
    if (playing || lastWords === null) return undefined;
    const timer = window.setTimeout(() => {
      const back = cameFrom.current;
      cameFrom.current = null;
      if (document.activeElement === control.current && back !== null && back.isConnected) back.focus({ preventScroll: true });
      setLastWords(null);
    }, Math.max(0, REPLAY_SETTLE_MS - (performance.now() - restedAt)));
    return () => { window.clearTimeout(timer); };
  }, [lastWords, playing, restedAt]);

  if (thresholdCovering || !furnished || (!playing && lastWords === null)) return null;
  const settling = !playing;
  return (
    <button
      ref={control}
      type="button"
      className="assembly-replay"
      data-playing={playing ? "true" : "false"}
      data-fast={fast ? "true" : "false"}
      data-settling={settling ? "true" : "false"}
      tabIndex={settling ? -1 : undefined}
      onFocus={(event) => {
        if (event.relatedTarget instanceof HTMLElement) cameFrom.current = event.relatedTarget;
      }}
      // At rest a press does nothing: hurryAssembly reads that the show is over.
      onClick={(event) => { hurryAssembly(event.timeStamp); }}
    >
      {settling ? lastWords : skipWords(pressEnds)}
    </button>
  );
}
