// ---------------------------------------------------------------------------
// PlannerThreshold — the ONE persistent full-bleed curtain over the planner
// across route chunk download, bootstrap, `/plan` -> `/plan/:code` handoff,
// config fetch, WebGPU init, shader precompile, and first GPU frames.
//
// Mounted once in PlannerArrivalShell (or standalone EditorPage in isolated
// tests) so the DOM, room plate, and hardware-decoded awakening film stay
// uninterrupted from millisecond 0 through the final dissolve into live 3D.
// ---------------------------------------------------------------------------

import { useEffect, useRef, useState, type ReactElement } from "react";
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

// The planner behind the curtain is kept out of reach, its keys included, by PlannerBehindCurtain, which only the
// planner's own page loads: this curtain is in every page's first download through the router shell.

export function PlannerThreshold(): ReactElement {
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

  // The arrival's one announcer (AH9): the work while the curtain covers, then once, as it lifts, that the room is
  // open. It outlasts the curtain, so that word is still read while the curtain dissolves and after it has gone;
  // the curtain's own work line is not live, so nothing is read twice. "Open", not "ready": the 16 s ceiling lifts
  // it too, over a room that may still be drawing. An arrival that ends without a lift (an error, the 2D view, a
  // screen that asks something) leaves no work line behind to be read later.
  const [announced, setAnnounced] = useState("");
  const wasActive = useRef(false);
  const saidOpen = useRef(false);

  useEffect(() => {
    if (phase === "covering" || phase === "revealing") {
      wasActive.current = true;
      return;
    }
    resetThresholdAnimationClock();
    // Only an arrival that ran ends here: the curtain mounts before the shell begins its arrival.
    if (!wasActive.current) return;
    wasActive.current = false;
    // index.html's dark boot ground belongs to the arrival: once it is over, the page's own colours stand (AL8).
    if (typeof document !== "undefined") delete document.documentElement.dataset["routeBoot"];
    if (!saidOpen.current) setAnnounced("");
  }, [phase]);

  useEffect(() => {
    if (phase === "covering") saidOpen.current = false;
    if (phase !== "revealing") return;
    saidOpen.current = true;
    const name = usePlannerArrivalStore.getState().roomName;
    setAnnounced(name !== null ? `${name} is open.` : "The planner is open.");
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

  const working = workingOverride !== null
    ? workingOverride
    : arrivalStageCopy(stage, roomName);
  const covering = phase === "covering";
  useEffect(() => {
    if (covering) setAnnounced(working);
  }, [covering, working]);

  const announcer = (
    <p className="vv-arrival__announce" role="status" aria-live="polite" aria-atomic="true">{announced}</p>
  );
  if (phase !== "covering" && phase !== "revealing") return announcer;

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

  return (
    <>
      <ArrivalArtwork
        overlay
        revealing={phase === "revealing"}
        isGrandHall={media !== null && media.identifiedRoom && media.id === "grand-hall"}
        media={media}
        heading={heading}
        eyebrow={eyebrow}
        working={working}
        announce={false}
      />
      {announcer}
    </>
  );
}
