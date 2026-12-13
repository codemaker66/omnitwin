// ---------------------------------------------------------------------------
// PlannerThreshold — the ONE persistent full-bleed curtain over the planner
// across route chunk download, bootstrap, `/plan` -> `/plan/:code` handoff,
// config fetch, WebGPU init, shader precompile, and first GPU frames.
//
// Mounted once in PlannerArrivalShell (or standalone EditorPage in isolated
// tests) so the DOM, room plate, and hardware-decoded awakening film stay
// uninterrupted from millisecond 0 through the final dissolve into live 3D.
// ---------------------------------------------------------------------------

import { useEffect, useLayoutEffect, useRef, useState, type ReactElement, type ReactNode } from "react";
import { useLocation } from "react-router-dom";
import { ArrivalArtwork } from "../shared/RouteArrival.js";
import { resetThresholdAnimationClock, resolveArrivalMedia } from "../shared/arrival-media.js";
import { prefersReducedMotion } from "../../lib/reduced-motion.js";
import { useEscapeLayer } from "../../lib/planner-keys.js";
import {
  THRESHOLD_REDUCED_REVEAL_MS,
  THRESHOLD_REVEAL_MS,
  arrivalStageCopy,
  isThresholdCovering,
  usePlannerArrivalStore,
} from "../../stores/planner-arrival-store.js";

/**
 * Keeps the planner behind the curtain out of reach while the curtain covers it: no Tab stop in docks and
 * controls nobody can see yet, and nothing of them read out, while the curtain's own links stay reachable.
 * React 18 has no `inert` prop, so it is set on the DOM (as CockpitSceneOverlays does); the wrapper draws no
 * box of its own. The planner's keys, which listen on the window, are held by PlannerThreshold's modal layer.
 */
export function InertWhileThresholdCovers({ children }: { readonly children: ReactNode }): ReactElement {
  const host = useRef<HTMLDivElement>(null);
  const covering = usePlannerArrivalStore((s) => isThresholdCovering(s.phase));
  useLayoutEffect(() => {
    const node = host.current;
    if (node === null) return undefined;
    node.toggleAttribute("inert", covering);
    return () => { node.removeAttribute("inert"); };
  }, [covering]);
  return <div ref={host} data-testid="planner-behind-threshold" style={{ display: "contents" }}>{children}</div>;
}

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

  // The planner behind the curtain listens for its keys on the window, which no attribute reaches. While the
  // curtain covers, it holds the keyboard as a dialog does: Escape stops here (the Grand Assembly held unseen
  // behind it is not skipped), and no shortcut acts on a planner nobody can see yet (no undo of a restored draft).
  useEscapeLayer("modal", {
    open: () => isThresholdCovering(usePlannerArrivalStore.getState().phase),
    onEscape: () => undefined,
  });

  // The arrival's one announcer (AH9): the work while the curtain covers, then once, as it lifts, that the room is
  // ready. It outlasts the curtain, so that word is still read while the curtain dissolves and after it has gone;
  // the curtain's own work line is not live, so nothing is read twice.
  const [announced, setAnnounced] = useState("");

  useEffect(() => {
    if (phase !== "revealed" && phase !== "inactive") return;
    resetThresholdAnimationClock();
    // index.html's dark boot ground belongs to the arrival: once it is over, the page's own colours stand (AL8).
    if (typeof document !== "undefined") delete document.documentElement.dataset["routeBoot"];
  }, [phase]);

  useEffect(() => {
    if (phase !== "revealing") return;
    const name = usePlannerArrivalStore.getState().roomName;
    setAnnounced(name !== null ? `${name} is ready.` : "The planner is ready.");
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
