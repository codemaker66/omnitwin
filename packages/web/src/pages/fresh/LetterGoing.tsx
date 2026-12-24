import { useLayoutEffect, useRef, type ReactElement } from "react";
import { SPRING_PRESETS, stepSpring, type SpringConfig, type SpringState } from "../../lib/springs.js";
import { prefersReducedMotion } from "../../lib/reduced-motion.js";
import { FRESH_ADDRESS, FRESH_LETTER_ADDRESSEE } from "./fresh-copy.js";
import { paragraphs, tied } from "./letter-ink.js";

// -----------------------------------------------------------------------------
// LetterGoing — the letter is folded and goes.
//
// Played once, and only when the API has answered that the enquiry was taken:
// a fold before that would say something nobody knows yet. A copy of the sheet
// lies exactly over it, folds its lower third up and its upper third down, as a
// letter is folded, shows the address on its outside and leaves. The sheet
// itself stays where it is, as the visitor's copy, with the confirmation on it.
//
// It is a drawing only: hidden from assistive technology, out of reach of the
// pointer, and not made at all for somebody who asked for less motion or in a
// browser that cannot play it. Nothing waits for it.
// -----------------------------------------------------------------------------

const FOLD_MS = 620;
const HOLD_MS = 140;
/** The upper third starts before the lower has quite landed. */
const SECOND_FOLD_AT_MS = HOLD_MS + 430;
/** When it is picked up. The confirmation on the sheet under it comes in then (fresh.css). */
export const LEAVES_AT_MS = SECOND_FOLD_AT_MS + FOLD_MS + 160;

/** How long it takes to leave: a wide screen is further across, and it goes at
 *  one pace on every one. */
export function leavingMs(distancePx: number): number {
  return Math.round(Math.min(1300, 620 + 0.29 * Math.max(0, distancePx)));
}

/** Whether this browser plays the fold, and the visitor has not asked for less motion. */
export function letterMayGo(): boolean {
  return typeof Element.prototype.animate === "function" && !prefersReducedMotion();
}

/** A house spring as an easing the browser plays by itself, off the main thread. */
export function springEasing(config: SpringConfig, durationMs: number, steps = 28): string {
  const spring: SpringState = { value: 0, velocity: 0 };
  const points = [0];
  for (let step = 1; step <= steps; step += 1) {
    stepSpring(spring, 1, durationMs / 1000 / steps, config);
    points.push(spring.value);
  }
  const last = points.at(-1) ?? 1;
  return `linear(${points.map((point) => (point / last).toFixed(4)).join(", ")})`;
}

/** Browsers without linear() take the page's own curve. */
function easingFor(config: SpringConfig, durationMs: number): string {
  const easing = springEasing(config, durationMs);
  return CSS.supports("transition-timing-function", easing) ? easing : "cubic-bezier(0.23, 1, 0.32, 1)";
}

/** Whom the letter is to, over it where the sheet has room (fresh.css). */
export function LetterHead(): ReactElement {
  return (
    <span className="fr-enq-head">
      <span>{FRESH_LETTER_ADDRESSEE}</span>
      <span>{FRESH_ADDRESS}</span>
    </span>
  );
}

interface LetterGoingProps {
  readonly subject: string;
  readonly letter: string;
  /** The name, the address and the telephone it was signed with, each where its
   *  field stands on the sheet, and empty where nothing was given. */
  readonly signed: readonly string[];
  /** How far down the sheet the first of them was typed, in pixels. */
  readonly signedFrom: number;
  readonly onGone: () => void;
}

export function LetterGoing({ subject, letter, signed, signedFrom, onGone }: LetterGoingProps): ReactElement {
  const goingRef = useRef<HTMLDivElement>(null);
  const gone = useRef(onGone);
  gone.current = onGone;

  useLayoutEffect(() => {
    const going = goingRef.current;
    if (going === null) return;
    const part = (name: string): HTMLElement | null => going.querySelector<HTMLElement>(`[data-part="${name}"]`);
    const fold = easingFor(SPRING_PRESETS.dialGlide, FOLD_MS);
    const played: Animation[] = [];
    const play = (name: string, frames: Keyframe[], options: KeyframeAnimationOptions): void => {
      const element = name === "whole" ? going : part(name);
      if (element === null) return;
      const animation = element.animate(frames, { fill: "both", ...options });
      // Taken off the page half way, it is stopped; nobody waits to hear that.
      animation.finished.catch(() => undefined);
      played.push(animation);
    };

    play("lower", [
      { transform: "rotateX(0deg) translateZ(0)" },
      { transform: "rotateX(180deg) translateZ(-1px)" },
    ], { delay: HOLD_MS, duration: FOLD_MS, easing: fold });
    play("upper", [
      { transform: "rotateX(0deg) translateZ(0)" },
      { transform: "rotateX(-180deg) translateZ(-2px)" },
    ], { delay: SECOND_FOLD_AT_MS, duration: FOLD_MS, easing: fold });
    // The light on the paper: a third darkens as it turns away from the room.
    play("lower-shade", [{ opacity: 0 }, { opacity: 0.3, offset: 0.5 }, { opacity: 0.1 }], { delay: HOLD_MS, duration: FOLD_MS, easing: fold });
    play("upper-shade", [{ opacity: 0 }, { opacity: 0.26, offset: 0.5 }, { opacity: 0 }], { delay: SECOND_FOLD_AT_MS, duration: FOLD_MS, easing: fold });
    play("middle-shade", [{ opacity: 0 }, { opacity: 0.22 }], { delay: HOLD_MS, duration: FOLD_MS, easing: fold });
    play("middle-lift", [{ opacity: 0 }, { opacity: 1 }], { delay: HOLD_MS, duration: FOLD_MS, easing: "linear" });

    const leaves = getComputedStyle(going);
    const across = leaves.getPropertyValue("--fr-letter-leaves-x").trim() || "130%";
    const up = leaves.getPropertyValue("--fr-letter-leaves-y").trim() || "-20%";
    // Picked up, and out across the room: it stays a solid sheet of paper until
    // it is past the edge of the page.
    play("whole", [
      { transform: "translate(0, 0) rotate(0deg) scale(1)", easing: "cubic-bezier(0.4, 0, 0.6, 1)" },
      { transform: "translate(0, -12px) rotate(0deg) scale(1.015)", offset: 0.26, easing: "cubic-bezier(0.45, 0, 0.75, 0.7)" },
      { transform: `translate(${across}, ${up}) rotate(4deg) scale(0.94)` },
    ], { delay: LEAVES_AT_MS, duration: leavingMs(window.innerWidth - going.getBoundingClientRect().left) });

    const last = played.at(-1);
    if (last === undefined) {
      gone.current();
      return;
    }
    last.onfinish = () => {
      gone.current();
    };
    return () => {
      for (const animation of played) animation.cancel();
    };
  }, []);

  const face = (third: 0 | 1 | 2): ReactElement => (
    <span className="fr-going-face">
      <span className="fr-going-sheet" style={{ top: `${String(third * -100)}%` }}>
        <LetterHead />
        <span className="fr-enq-subject">{tied(subject)}</span>
        <span className="fr-enq-body">{paragraphs(letter, tied)}</span>
        <span className="fr-going-signature" style={{ top: signedFrom }}>
          {signed.map((line, index) => <span key={index} className="fr-going-signed">{line}</span>)}
        </span>
      </span>
    </span>
  );
  return (
    <div ref={goingRef} className="fr-going" aria-hidden="true">
      <span className="fr-going-third" data-part="middle">
        <span className="fr-going-lift" data-part="middle-lift" />
        {face(1)}
        <span className="fr-going-shade" data-part="middle-shade" />
      </span>
      <span className="fr-going-third" data-part="lower">
        {face(2)}
        <span className="fr-going-back"><span className="fr-going-shade" data-part="lower-shade" /></span>
      </span>
      <span className="fr-going-third" data-part="upper">
        {face(0)}
        <span className="fr-going-back">
          <span className="fr-going-address">
            <span>{FRESH_LETTER_ADDRESSEE}</span>
            <span>{FRESH_ADDRESS}</span>
          </span>
          <span className="fr-going-shade" data-part="upper-shade" />
        </span>
      </span>
    </div>
  );
}
