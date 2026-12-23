// ---------------------------------------------------------------------------
// ArrivalCurtainLift: a screen that asks something of the visitor is never
// left under the planner's arrival curtain.
//
// The curtain (PlannerThreshold, opaque, z-index 120) covers a planner path
// until the room's first frames are drawn, and only EditorPage and
// PlannerScene lift it. Some screens on a planner path are neither: the
// account access card (WorkspaceAccessGate), an event link's layout chooser,
// and the planner's "could not open" states. Mounted inside such a screen,
// this lifts the curtain at once, before paint, for every arrival that covers
// while the screen shows. That includes an arrival begun after the screen's
// own effects ran: on a client-side entry with the planner's code already
// loaded, React runs the children's layout effects before
// PlannerArrivalShell's. It reacts to each covering session, not only to
// "covering", so an arrival begun again in the same commit is lifted too.
//
// The lift marks the arrival store (liftForScreen). When the planner's room
// then mounts, registerSceneMount begins a new arrival before its first frame,
// so the room never draws unready in view after a lifted screen.
// ---------------------------------------------------------------------------

import { useLayoutEffect } from "react";
import { usePlannerArrivalStore } from "../../stores/planner-arrival-store.js";

export function ArrivalCurtainLift(): null {
  // The covering arrival's session, or 0 when none covers (a covering session is never 0).
  const coveringSession = usePlannerArrivalStore((state) => (state.phase === "covering" ? state.sessionId : 0));
  useLayoutEffect(() => {
    if (coveringSession !== 0) usePlannerArrivalStore.getState().liftForScreen();
  }, [coveringSession]);
  return null;
}
