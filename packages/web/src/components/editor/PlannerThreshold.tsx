// ---------------------------------------------------------------------------
// PlannerThreshold — the ONE persistent full-bleed curtain over the planner
// across route chunk download, bootstrap, `/plan` -> `/plan/:code` handoff,
// config fetch, WebGPU init, shader precompile, and first GPU frames.
//
// Mounted once in PlannerArrivalShell (or standalone EditorPage in isolated
// tests) so the DOM, room plate, and hardware-decoded awakening film stay
// uninterrupted from millisecond 0 through the final dissolve into live 3D.
// ---------------------------------------------------------------------------

import { useEffect, type ReactElement } from "react";
import { useLocation } from "react-router-dom";
import { ArrivalArtwork } from "../shared/RouteArrival.js";
import { resetThresholdAnimationClock, resolveArrivalMedia } from "../shared/arrival-media.js";
import { prefersReducedMotion } from "../../lib/reduced-motion.js";
import {
  THRESHOLD_REDUCED_REVEAL_MS,
  THRESHOLD_REVEAL_MS,
  arrivalStageCopy,
  usePlannerArrivalStore,
} from "../../stores/planner-arrival-store.js";

export function PlannerThreshold(): ReactElement | null {
  const { pathname, search } = useLocation();
  const phase = usePlannerArrivalStore((s) => s.phase);
  const stage = usePlannerArrivalStore((s) => s.stage);
  const sessionId = usePlannerArrivalStore((s) => s.sessionId);
  const roomSlug = usePlannerArrivalStore((s) => s.roomSlug);
  const roomName = usePlannerArrivalStore((s) => s.roomName);
  const venueName = usePlannerArrivalStore((s) => s.venueName);
  const isTradesHall = usePlannerArrivalStore((s) => s.isTradesHall);
  const headingOverride = usePlannerArrivalStore((s) => s.headingOverride);
  const workingOverride = usePlannerArrivalStore((s) => s.workingOverride);

  useEffect(() => {
    if (phase === "revealed" || phase === "inactive") resetThresholdAnimationClock();
  }, [phase]);

  useEffect(() => {
    if (phase !== "revealing") return undefined;
    const ms = prefersReducedMotion() ? THRESHOLD_REDUCED_REVEAL_MS : THRESHOLD_REVEAL_MS;
    const timer = window.setTimeout(() => {
      resetThresholdAnimationClock();
      usePlannerArrivalStore.getState().finishReveal(sessionId);
    }, ms);
    return () => { window.clearTimeout(timer); };
  }, [phase, sessionId]);

  if (phase !== "covering" && phase !== "revealing") return null;

  const media = resolveArrivalMedia({
    pathname,
    search,
    resolvedSpaceSlug: roomSlug,
    isTradesHall,
  });

  const eyebrow = isTradesHall === true
    ? "TRADES HALL · GLASGOW"
    : venueName !== null && venueName.trim().length > 0
      ? venueName.trim().toUpperCase()
      : undefined;

  const heading = headingOverride !== null
    ? headingOverride
    : roomName !== null
      ? roomName
      : stage === "layout"
        ? "Loading the saved layout"
        : "Opening the planner";

  const working = workingOverride !== null
    ? workingOverride
    : arrivalStageCopy(stage, roomName);

  return (
    <ArrivalArtwork
      overlay
      revealing={phase === "revealing"}
      isGrandHall={media !== null && media.identifiedRoom && media.id === "grand-hall"}
      media={media}
      heading={heading}
      eyebrow={eyebrow}
      working={working}
      showPhotoNote={false}
    />
  );
}
