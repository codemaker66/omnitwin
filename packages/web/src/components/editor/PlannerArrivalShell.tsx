// ---------------------------------------------------------------------------
// PlannerArrivalShell — lightweight root layout element mounted on the single
// router root in router.tsx.
//
// Activates ONE persistent `<PlannerThreshold />` DOM node (and ONE `<video>`
// element) when entering `/plan`, `/plan/:code`, or `/v/:venueSlug/plan`, and
// keeps it mounted uninterrupted across lazy chunk download, bootstrap,
// `/plan` -> `/plan/:code` replacement, config load, and WebGPU shader compile.
// Leaves all planner routes as direct children of the root error boundary and
// imports zero Three.js/R3F code so non-planner routes pay zero bundle cost.
// ---------------------------------------------------------------------------

import { createContext, useContext, useLayoutEffect, useRef, type ReactElement } from "react";
import { Outlet, useLocation } from "react-router-dom";
import { PlannerThreshold } from "./PlannerThreshold.js";
import {
  extractPlanConfigId,
  isPlannerArrivalPath,
  readRememberedArrivalRoom,
} from "../shared/arrival-media.js";
import { usePlannerArrivalStore } from "../../stores/planner-arrival-store.js";

const PlannerArrivalHostContext = createContext(false);

export function useHasOuterPlannerArrivalHost(): boolean {
  return useContext(PlannerArrivalHostContext);
}

/** Silent obsidian backdrop shown under Suspense while PlannerThreshold covers the screen. */
export function PlannerSuspenseUnderlay(): ReactElement {
  return <div className="vv-arrival-underlay" aria-hidden="true" />;
}

export function PlannerArrivalShell(): ReactElement {
  const location = useLocation();
  const inPlanner = isPlannerArrivalPath(location.pathname);
  const wasInPlanner = useRef(false);

  useLayoutEffect(() => {
    if (inPlanner && !wasInPlanner.current) {
      wasInPlanner.current = true;
      const configId = extractPlanConfigId(location.pathname);
      const params = new URLSearchParams(location.search);
      const querySpace = params.get("space");
      const remembered = configId !== null ? readRememberedArrivalRoom(configId) : null;
      usePlannerArrivalStore.getState().beginArrival({
        stage: configId !== null ? "layout" : "route",
        roomSlug: querySpace ?? remembered?.roomSlug ?? null,
        roomName: remembered?.roomName ?? null,
        venueName: remembered?.venueName ?? null,
        isTradesHall: remembered?.isTradesHall ?? null,
      });
    } else if (!inPlanner && wasInPlanner.current) {
      wasInPlanner.current = false;
      usePlannerArrivalStore.getState().reset();
      if (typeof document !== "undefined") {
        delete document.documentElement.dataset["routeBoot"];
      }
    }
  }, [inPlanner, location.pathname, location.search]);

  useLayoutEffect(() => () => {
    if (wasInPlanner.current) {
      wasInPlanner.current = false;
      usePlannerArrivalStore.getState().reset();
      if (typeof document !== "undefined") {
        delete document.documentElement.dataset["routeBoot"];
      }
    }
  }, []);

  return (
    <PlannerArrivalHostContext.Provider value={true}>
      <Outlet />
      {inPlanner ? <PlannerThreshold /> : null}
    </PlannerArrivalHostContext.Provider>
  );
}
