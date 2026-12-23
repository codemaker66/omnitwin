// ---------------------------------------------------------------------------
// The planner behind the arrival's curtain (T-866): out of reach until the curtain has gone.
//
// While the curtain covers, `inert` keeps Tab, pointers and the accessibility tree off the planner. Its keys listen
// on the window, which no attribute reaches, so they are held as a dialog holds them until the curtain has gone,
// its dissolve included: Escape stops here (the Grand Assembly held unseen behind the curtain is not skipped), and no
// shortcut acts on a planner nobody can see yet (no undo of a restored draft).
//
// Only the planner's own page loads this module, and the keymap with it: the router shell that every page carries
// (PlannerArrivalShell, PlannerThreshold) stays free of both.
// ---------------------------------------------------------------------------

import { useLayoutEffect, useRef, type ReactElement, type ReactNode } from "react";
import { useEscapeLayer } from "../../lib/planner-keys.js";
import { isThresholdActive, isThresholdCovering, usePlannerArrivalStore } from "../../stores/planner-arrival-store.js";

export function PlannerBehindCurtain({ children }: { readonly children: ReactNode }): ReactElement {
  const host = useRef<HTMLDivElement>(null);
  const covering = usePlannerArrivalStore((s) => isThresholdCovering(s.phase));
  // React 18 has no `inert` prop, so it is set on the DOM (as CockpitSceneOverlays does); the wrapper draws no box.
  useLayoutEffect(() => {
    const node = host.current;
    if (node === null) return undefined;
    node.toggleAttribute("inert", covering);
    return () => { node.removeAttribute("inert"); };
  }, [covering]);
  useEscapeLayer("modal", {
    open: () => isThresholdActive(usePlannerArrivalStore.getState().phase),
    onEscape: () => undefined,
  });
  return <div ref={host} data-testid="planner-behind-threshold" style={{ display: "contents" }}>{children}</div>;
}
