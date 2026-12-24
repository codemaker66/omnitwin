// -----------------------------------------------------------------------------
// reduced-motion — the twin's single motion-preference read.
//
// Promoted out of useTwinWalk/useDive (which carried identical private copies)
// when WalkControls' flick inertia became the third consumer. The answer is
// read at event time, never cached: the visitor may toggle the OS setting
// mid-session and every subsequent gesture must honour it. What is held is the
// query, whose `matches` follows the setting by itself: the dollhouse's current
// dot reads it in every frame, and asking anew made one more object each time.
// -----------------------------------------------------------------------------

type AskMedia = (query: string) => MediaQueryList;

/** The query, and the matchMedia it was asked of: when the page has another
 *  one (a test's stand-in), it is asked anew. */
let held: { readonly askedOf: AskMedia; readonly query: MediaQueryList } | null = null;

/** True when the visitor asks for reduced motion (cockpit pattern). */
export function prefersReducedMotion(): boolean {
  if (typeof window === "undefined") return false;
  const page: { readonly matchMedia?: AskMedia } = window;
  const askedOf = page.matchMedia;
  if (typeof askedOf !== "function") return false;
  if (held === null || held.askedOf !== askedOf) {
    held = { askedOf, query: window.matchMedia("(prefers-reduced-motion: reduce)") };
  }
  return held.query.matches;
}
