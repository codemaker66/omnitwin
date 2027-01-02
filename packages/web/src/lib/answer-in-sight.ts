import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { BY_HAND } from "./stay-in-sight.js";

// ---------------------------------------------------------------------------
// answer-in-sight: what came of a press is read by whoever pressed.
//
// An answer stands below the buttons, on a phone below the edge of the screen:
// it glides into sight as it is said. Behind some answers the page is read
// again, and what that brings stands above them and pushes them off the screen
// again. So it is held where it was, by every drawing, until somebody has the
// page: by the wheel, a finger or a key, or by a scroll that takes it out of
// sight, which is all that the browser's own scrollbar and a screen reader say
// of themselves.
// ---------------------------------------------------------------------------

function inSight(answer: Element | null): boolean {
  if (answer === null) return false;
  const { top, bottom } = answer.getBoundingClientRect();
  return bottom > 0 && top < window.innerHeight;
}

/** For the element that says what came of a press. `going`: the press is on its way. Only an answer moves the page, and nothing that the page finds out by itself. */
export function useAnswerInSight<Said extends HTMLElement>(going: boolean): RefObject<Said> {
  const answer = useRef<Said>(null);
  const wasGoing = useRef(going);
  /** It has been brought into sight, and nobody has had the page since. */
  const held = useRef(false);
  /** It stood in sight when last looked at: until it does, the glide is on its way there. */
  const stood = useRef(false);
  useEffect(() => {
    if (wasGoing.current && !going) {
      answer.current?.scrollIntoView({ block: "nearest" });
      held.current = true;
      stood.current = inSight(answer.current);
    }
    wasGoing.current = going;
  }, [going]);
  useLayoutEffect(() => {
    if (!held.current) return;
    answer.current?.scrollIntoView({ block: "nearest", behavior: "instant" });
    stood.current = inSight(answer.current);
  });
  useEffect(() => {
    const theirs = new AbortController();
    const listening = { capture: true, passive: true, signal: theirs.signal };
    for (const kind of BY_HAND) window.addEventListener(kind, () => { held.current = false; }, listening);
    window.addEventListener("scroll", () => {
      if (!held.current) return;
      const stands = inSight(answer.current);
      if (stood.current && !stands) held.current = false;
      stood.current = stands;
    }, listening);
    return () => { theirs.abort(); };
  }, []);
  return answer;
}
