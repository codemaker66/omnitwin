// ---------------------------------------------------------------------------
// ArrivalCurtainLift: a screen that asks something of the visitor is never
// left under the planner's arrival curtain.
//
// The curtain (PlannerThreshold, opaque, z-index 120) covers a planner path
// until the room's first frames are drawn, and only EditorPage and
// PlannerScene lift it. Some screens on a planner path are neither: the
// account access card (WorkspaceAccessGate), an event link's layout chooser,
// and the planner's "could not open" states. Mounted inside such a screen,
// this lifts the curtain at once, before paint, whenever one is covering. That
// includes a curtain begun after the screen's own effects ran: on a
// client-side entry with the planner's code already loaded, React runs the
// children's layout effects before PlannerArrivalShell's.
// ---------------------------------------------------------------------------

import { useLayoutEffect } from "react";
import { usePlannerArrivalStore } from "../../stores/planner-arrival-store.js";

export function ArrivalCurtainLift(): null {
  const covering = usePlannerArrivalStore((state) => state.phase === "covering");
  useLayoutEffect(() => {
    if (covering) usePlannerArrivalStore.getState().dismissImmediately();
  }, [covering]);
  return null;
}
