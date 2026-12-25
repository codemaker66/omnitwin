import { useEffect } from "react";
import { returnedToItsPlace } from "./new-page.js";

// ---------------------------------------------------------------------------
// use-hash-target — make `#enquire` actually reach the composer (T-616).
//
// The browser resolves a URL's hash once, while the document is parsing. Every
// public page here is a lazy React chunk, so at that moment the target element
// does not exist: the browser finds nothing, gives up, and never looks again.
// A visitor following "Ask about a date" from the room walk, the not-found
// page or a shared /fresh#enquire link landed at the top of a long page with
// no sign of the form they had asked for. That is the defect plan 18 records
// as "a link to /fresh#enquire ... with no hash-scroll handling".
//
// So the page takes the second look the browser will not. Not on the way back:
// whoever returns to the page returns to where they were on it (new-page.tsx).
//
// Motion: this scroll is one the visitor explicitly asked for by following a
// link, so under prefers-reduced-motion it jumps rather than glides — it does
// not refuse to move, which would leave them exactly where they started.
//
// A browser glides the whole length of the page, for up to three quarters of a
// second, and the form cannot be used until it is there. So a target further
// off than a window is come up to at once, and only the last half window glides:
// the visitor still sees which way they went, and is there twice as soon.
// ---------------------------------------------------------------------------

/** How far off a target is, if that is more than a window; otherwise 0. */
function farOff(target: Element): number {
  const away = target.getBoundingClientRect().top;
  return Math.abs(away) > window.innerHeight ? away : 0;
}

/**
 * Bring the element with this id to the top of the view, gliding, or at once
 * under prefers-reduced-motion. No such element: nothing moves.
 */
export function scrollToTarget(id: string): void {
  const target = document.getElementById(id);
  if (target === null) return;
  const away = farOff(target);
  if (away !== 0) window.scrollBy({ top: away - Math.sign(away) * window.innerHeight / 2, behavior: "instant" });
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  target.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });
}

/**
 * The same for every link to a place on its own page (`href="#…"`), which the
 * browser follows by itself. It is let to: it writes the address, moves the
 * keyboard's place and notes where Back returns to. A frame later, before
 * anything is painted, a glide that has far to go is given its short one.
 */
export function installShortGlides(page: Document = document): () => void {
  function onClick(event: MouseEvent): void {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (!(event.target instanceof Element)) return;
    const id = event.target.closest("a[href^='#']")?.getAttribute("href")?.slice(1);
    if (id === undefined || id === "") return;
    requestAnimationFrame(() => {
      const target = document.getElementById(id);
      if (target !== null && farOff(target) !== 0) scrollToTarget(id);
    });
  }
  page.addEventListener("click", onClick);
  return () => { page.removeEventListener("click", onClick); };
}

/**
 * Scroll to the element named by the current URL hash, once, after mount.
 *
 * `deps` carries whatever must have rendered before the target exists; the
 * default runs on mount alone.
 */
export function useHashTarget(deps: readonly unknown[] = []): void {
  useEffect(() => {
    const id = window.location.hash.slice(1);
    if (id === "" || returnedToItsPlace()) return;
    // One frame: the target may belong to the commit that scheduled this.
    const frame = requestAnimationFrame(() => {
      scrollToTarget(id);
    });
    return () => {
      cancelAnimationFrame(frame);
    };
    // The dependency array is the CALLER's: it names what must have rendered
    // before the target element exists. No eslint-disable here — this repo's
    // flat config does not register react-hooks/exhaustive-deps, so a disable
    // naming it is itself an error ("Definition for rule ... was not found").
  }, deps);
}
