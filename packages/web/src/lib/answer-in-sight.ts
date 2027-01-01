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
//
// Held is by as far as a drawing moved it, and no further: whoever has scrolled
// on, and has a part of it on the screen still, stays where they are.
// ---------------------------------------------------------------------------

/** Longer than a browser glides: up to three quarters of a second. */
const GLIDE_MS = 1_000;

/** How the answer stands on the screen. */
interface Look {
  readonly answer: Element | null;
  readonly top: number;
  /** Some of it is on the screen. */
  readonly seen: boolean;
  /** All of it is, or as much as there is room for, clear of what lies over the edges there (`scroll-margin`). */
  readonly whole: boolean;
  /** What it scrolls with: the panels around it, the nearest first, then the page; and how far each was scrolled. */
  readonly scrollers: readonly Element[];
  readonly scrolled: readonly number[];
}

const pixels = (size: string): number => { const n = Number.parseFloat(size); return Number.isNaN(n) ? 0 : n; };

function lookAt(answer: Element | null): Look {
  if (answer === null) return { answer, top: 0, seen: false, whole: false, scrollers: [], scrolled: [] };
  const panels: Element[] = [];
  for (let one = answer.parentElement; one !== null && one !== document.body; one = one.parentElement) {
    if (/auto|scroll/u.test(getComputedStyle(one).overflowY)) panels.push(one);
  }
  const { top, bottom } = answer.getBoundingClientRect(), frames = panels.map((panel) => panel.getBoundingClientRect());
  const from = Math.max(0, ...frames.map((frame) => frame.top)), to = Math.min(window.innerHeight, ...frames.map((frame) => frame.bottom));
  const { scrollMarginTop, scrollMarginBottom } = getComputedStyle(answer), above = pixels(scrollMarginTop), below = pixels(scrollMarginBottom);
  const seen = Math.min(bottom, to) > Math.max(top, from);
  const whole = seen && Math.min(bottom + below, to) - Math.max(top - above, from) >= Math.min(bottom + below - top + above, to - from) - 1;
  const scrollers = [...panels, document.scrollingElement ?? document.documentElement];
  return { answer, top, seen, whole, scrollers, scrolled: scrollers.map((one) => one.scrollTop) };
}

/** Brings it back by as far as it was moved: by the nearest that scrolls, and by the next what that one had no room for. */
function bringBack(by: number, scrollers: readonly Element[]): void {
  let left = by;
  for (const one of scrollers) {
    if (Math.abs(left) < 1) return;
    const before = one.scrollTop;
    one.scrollBy({ top: left, behavior: "instant" });
    left -= one.scrollTop - before;
  }
}

/** An answer that is held: how it stood when last looked at, and since when. */
interface Held extends Look {
  readonly since: number;
  /** It has come to rest in sight. Before that the glide is on its way there, and is not cut short of it. */
  readonly there: boolean;
}

/** For the element that says what came of a press. `going`: the press is on its way. Only an answer moves the page, and nothing that the page finds out by itself. */
export function useAnswerInSight<Said extends HTMLElement>(going: boolean): RefObject<Said> {
  const answer = useRef<Said>(null);
  const wasGoing = useRef(going);
  /** It has been brought into sight, and nobody has had the page since. */
  const held = useRef<Held | null>(null);
  useEffect(() => {
    if (wasGoing.current && !going) {
      answer.current?.scrollIntoView({ block: "nearest" });
      const now = lookAt(answer.current);
      held.current = { ...now, since: performance.now(), there: now.whole };
    }
    wasGoing.current = going;
  }, [going]);
  useLayoutEffect(() => {
    const was = held.current, said = answer.current;
    if (was === null || said === null) return;
    // What came of the press may be said in another place by now: that one is brought into sight as the first was.
    const now = lookAt(said), there = was.there && was.answer === said;
    // How far it has moved, and how far of that is this drawing's: what has been scrolled since moved it too.
    const moved = now.top - was.top, drawn = now.scrolled.reduce((sum, far, index) => sum + far - (was.scrolled[index] ?? far), moved);
    if (there && Math.abs(moved) > Math.abs(drawn)) {
      // Scrolled away since, and the browser has not told of it yet: it stands where that has put it. Where lines come or go above it a
      // browser scrolls too, by as much as they moved the first thing on the screen: that brings the answer nearer, and the rest is ours.
      held.current = now.seen ? { ...now, since: was.since, there } : null;
      return;
    }
    if (there) bringBack(moved, now.scrollers);
    if (!there || !lookAt(said).seen) said.scrollIntoView({ block: "nearest", behavior: "instant" });
    const then = lookAt(said);
    held.current = { ...then, since: was.since, there: there || then.seen };
  });
  useEffect(() => {
    const theirs = new AbortController();
    const listening = { capture: true, passive: true, signal: theirs.signal };
    for (const kind of BY_HAND) window.addEventListener(kind, () => { held.current = null; }, listening);
    window.addEventListener("scroll", () => {
      const was = held.current, said = answer.current;
      if (was === null || said === null) return;
      const now = lookAt(said);
      // Left where only a part of it is seen, it is there too, once a glide would be over.
      held.current = was.seen && !now.seen ? null : { ...now, since: was.since, there: was.there || now.whole || (now.seen && performance.now() - was.since > GLIDE_MS) };
    }, listening);
    return () => { theirs.abort(); };
  }, []);
  return answer;
}
