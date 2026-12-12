// ---------------------------------------------------------------------------
// PlannerArrivalShell — lightweight route layout wrapping `/plan`,
// `/plan/:code`, and `/v/:venueSlug/plan` in router.tsx.
//
// Keeps ONE single `<PlannerThreshold />` DOM node (and ONE `<video>` element)
// mounted uninterrupted from lazy chunk download through bootstrap, canonical
// `/plan` -> `/plan/:code` replacement, config load, WebGPU shader compile,
// and final compositor dissolve. Imports zero Three.js/R3F code so non-planner
// routes keep their small initial bundle.
// ---------------------------------------------------------------------------

import { createContext, useContext, useLayoutEffect, type ReactElement } from "react";
import { Outlet, useLocation } from "react-router-dom";
import { PlannerThreshold } from "./PlannerThreshold.js";
import { extractPlanConfigId, readRememberedArrivalRoom } from "../shared/arrival-media.js";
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

  useLayoutEffect(() => {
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
    return () => {
      usePlannerArrivalStore.getState().reset();
      if (typeof document !== "undefined") {
        delete document.documentElement.dataset["routeBoot"];
      }
    };
    // Run once when entering/leaving the planner route group; in-group redirects
    // such as `/plan` -> `/plan/:code` must never reset or remount the threshold.
  }, []);

  return (
    <PlannerArrivalHostContext.Provider value={true}>
      <Outlet />
      <PlannerThreshold />
    </PlannerArrivalHostContext.Provider>
  );
}
