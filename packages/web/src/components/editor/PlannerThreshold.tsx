// ---------------------------------------------------------------------------
// PlannerThreshold — the ONE persistent full-bleed curtain over the planner
// across route chunk download, bootstrap, `/plan` -> `/plan/:code` handoff,
// config fetch, WebGPU init, shader precompile, and first GPU frames.
//
// Mounted once in PlannerArrivalShell (or standalone EditorPage in isolated
// tests) so the DOM and the room plate stay uninterrupted from millisecond 0,
// and the hardware-decoded awakening film from the moment it may come
// (`filmMayCome` below), through the final dissolve into live 3D.
// ---------------------------------------------------------------------------

import { useEffect, useLayoutEffect, useRef, useState, type ReactElement } from "react";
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

/** Focus to the planner's main region (#main-content, the skip link's target), without scrolling it. */
export function handFocusToPlanner(): void {
  const main = document.getElementById("main-content");
  if (main === null) return;
  if (!main.hasAttribute("tabindex")) main.setAttribute("tabindex", "-1");
  main.focus({ preventScroll: true });
}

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
  const liftCause = usePlannerArrivalStore((s) => s.liftCause);
  const photographsHere = usePlannerArrivalStore((s) => s.photographsHere);

  // Focus at the lift. While the curtain covers, the planner is inert and Tab reaches only the curtain's own links.
  // If focus is on one of them as the curtain lifts, it would fall to <body> when the curtain unmounts, and the next
  // Tab would leave the page; it goes to the planner's main region instead (#main-content, the skip link's target).
  // Focus anywhere else is never moved. The dissolving curtain is made inert first, so focus cannot go back into it
  // on its way out. A dismissal is not a lift: the screen that took the arrival over keeps its own focus.
  // The inert lasts only as long as the dissolve: a new arrival can begin within it (a room picked on the slate, Back
  // to another layout), and the same curtain node then covers again, its work line and links needed again.
  useLayoutEffect(() => {
    if (phase !== "revealing" || typeof document === "undefined") return undefined;
    const curtain = document.querySelector<HTMLElement>(".vv-arrival--overlay");
    if (curtain === null) return undefined;
    const focusWasInCurtain = curtain.contains(document.activeElement);
    curtain.setAttribute("inert", "");
    if (focusWasInCurtain) handFocusToPlanner();
    return () => { curtain.removeAttribute("inert"); };
  }, [phase]);

  // What is read out (AH9). While the curtain covers, its work line is the page's one status, the activity
  // indicator inside it, as the activity convention asks; the heading is not read. As the curtain lifts, this
  // announcer says once that the room is open: "open", not "ready", as the 16 s ceiling lifts the curtain too, over
  // a room that may still be drawing. The announcer is one node for the curtain's whole life (its key keeps it while
  // the curtain mounts and unmounts beside it), so the word is still read while the curtain dissolves and after it
  // has gone. Each arrival empties it first, so its next "open" is read even in the same words, and an arrival that
  // ends without a lift (an error, the 2D view, a screen that asks something) leaves nothing behind to be read.
  const [announced, setAnnounced] = useState("");
  const wasActive = useRef(false);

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
  }, [phase]);

  useEffect(() => {
    if (phase === "covering") {
      setAnnounced("");
      return;
    }
    if (phase !== "revealing") return;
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

  // Polite and atomic, without the status role: the work line is the page's status while the curtain covers. It also
  // carries what lifted the last curtain, the gate or its ceiling (data-lift-cause), as it outlasts the curtain.
  const announcer = (
    <p key="arrival-announcer" className="vv-arrival__announce" aria-live="polite" aria-atomic="true" data-lift-cause={liftCause ?? undefined}>
      {announced}
    </p>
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
        // Asked for as the curtain came, its megabyte or two went down the line in front of the planner (T-1080). By
        // the time the 3D view is being prepared, that has its code and its plan. The curtain still waits for the
        // hall's photographs then, and the site's host hands out in turns whatever is wanted, so the film comes once
        // they are here. A curtain that already lifts asks for none.
        filmMayCome={photographsHere && phase === "covering" && (stage === "gpu" || stage === "surfaces")}
      />
      {announcer}
    </>
  );
}
