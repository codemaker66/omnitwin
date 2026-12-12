// ---------------------------------------------------------------------------
// Present: what the planner's Present plays now
//
// Blake, 26 October 2026: "There is a present button which plays it also if
// we want to see it again." Over the drawn Grand Hall with furniture on the
// floor, Present replays the Grand Assembly (floor/assembly). Elsewhere it
// plays the room's showcase tour where one exists (lib/planner-showcase.ts),
// so a device-day cut drawn in Capture, with the Assembly off its stage, takes
// the tour. Otherwise it says why it can't. On a device that asks for reduced
// motion a press still replays the Assembly, because a press on Present asks
// to see it (Blake, 8 December 2026); a tour stays off there, as a camera
// flown through the room is the motion such a device asks to keep still.
// While the Assembly plays there, the next press after the press that asked
// ends it: it is never played on at speed for such a device
// (floor/assembly/recall.ts, pressEndsAssembly).
//
// The desktop's command deck (PlannerCommandDeck) and a phone's View sheet
// (cockpit/HallPresent) both ask here.
// ---------------------------------------------------------------------------

import { useMemo, type KeyboardEvent } from "react";
import type { CameraTour } from "../../lib/camera-tour.js";
import { buildPlannerShowcaseTour } from "../../lib/planner-showcase.js";
import { prefersReducedMotion } from "../../lib/reduced-motion.js";
import { useReducedMotion } from "../../pages/landing/useReducedMotion.js";
import { hurryAssembly, pressEndsAssembly, requestAssemblyReplay, useAssemblyRecallStore } from "../../floor/assembly/recall.js";
import { useBookmarkStore } from "../../stores/bookmark-store.js";
import { useCockpitStore } from "../../stores/cockpit-store.js";
import { useEditorStore } from "../../stores/editor-store.js";
import { usePlacementStore } from "../../stores/placement-store.js";
import { isThresholdCovering, usePlannerArrivalStore } from "../../stores/planner-arrival-store.js";
import { useRoomDimensionsStore } from "../../stores/room-dimensions-store.js";

export type PlannerPresent =
  /** The Grand Assembly replays the furniture on the floor. */
  | { readonly kind: "assembly" }
  /** The Assembly is playing now; `fast`, the Skip has hurried it; `pressEnds`, the next press ends it. */
  | { readonly kind: "playing"; readonly fast: boolean; readonly pressEnds: boolean }
  /** The room's showcase tour. */
  | { readonly kind: "tour"; readonly tour: CameraTour }
  /** Nothing to play now, and why. */
  | { readonly kind: "unavailable"; readonly reason: string };

export interface PlannerPresentFacts {
  /** The device asks for reduced motion. */
  readonly reducedMotion: boolean;
  /** The Assembly is on its stage, mounted over the drawn hall (recall.ts). */
  readonly assemblyOnStage: boolean;
  /** The Assembly is holding the room or playing. */
  readonly assemblyActive: boolean;
  /** The Skip has hurried it. */
  readonly assemblyFast: boolean;
  /** There is furniture on the floor. */
  readonly furnished: boolean;
  /** The room's showcase tour, where this view has one. */
  readonly tour: CameraTour | null;
  /** The Living Threshold curtain is still covering the mounted 3D stage. */
  readonly thresholdCovering?: boolean;
}

/**
 * Why the room's tour does not play in a view that has one. The Assembly still plays over the drawn hall on such
 * a device, so this speaks of this view and never says that Present itself is off. (The planner's own words for
 * the tour are "play the room as your guests will see it"; "tour" names another feature on the site.)
 */
export const PRESENT_KEPT_STILL = "Present keeps this view still while this device asks for reduced motion";
export const PRESENT_NEEDS_A_LAYOUT = "Present plays your layout: lay out or add furniture first";
export const PRESENT_NOT_READY = "Present is not ready for this view of the room yet";

export function plannerPresent(facts: PlannerPresentFacts): PlannerPresent {
  if (facts.thresholdCovering === true) {
    return { kind: "unavailable", reason: PRESENT_NOT_READY };
  }
  if (facts.assemblyActive) {
    return { kind: "playing", fast: facts.assemblyFast, pressEnds: pressEndsAssembly(facts.assemblyFast, facts.reducedMotion) };
  }
  // Asked for by the press, so it plays whatever the device says about motion.
  if (facts.assemblyOnStage && facts.furnished) return { kind: "assembly" };
  if (facts.tour !== null && !facts.reducedMotion) return { kind: "tour", tour: facts.tour };
  // Over the drawn hall the Assembly plays once there is furniture, so an empty floor is what stands in the way.
  if (facts.assemblyOnStage) return { kind: "unavailable", reason: PRESENT_NEEDS_A_LAYOUT };
  return { kind: "unavailable", reason: facts.tour !== null ? PRESENT_KEPT_STILL : PRESENT_NOT_READY };
}

/** Present's name, for a screen reader and the tooltip: what a press does now, or why it can't. */
export function presentName(present: PlannerPresent): string {
  switch (present.kind) {
    case "assembly": return "Present: watch the room set itself";
    case "playing":
      if (!present.pressEnds) return "Present is playing: press to hurry it";
      return present.fast ? "Present is hurrying: press to go to the end" : "Present is playing: press to go to the end";
    case "tour": return "Present: play the room as your guests will see it";
    case "unavailable": return present.reason;
  }
}

/** The line under Present where there is no tooltip to read (a touch screen). */
export function presentLine(present: PlannerPresent): string {
  switch (present.kind) {
    case "assembly": return "Watch the room set itself";
    case "playing": return "The room is setting itself";
    case "tour": return "Play the room as your guests will see it";
    case "unavailable": return present.reason;
  }
}

/** What Present plays this moment, read from the stores as they are now. */
export function currentPlannerPresent(): PlannerPresent {
  const recall = useAssemblyRecallStore.getState();
  const editor = useEditorStore.getState();
  const cockpit = useCockpitStore.getState();
  const arrival = usePlannerArrivalStore.getState();
  return plannerPresent({
    reducedMotion: prefersReducedMotion(),
    assemblyOnStage: recall.onStage,
    assemblyActive: recall.active,
    assemblyFast: recall.fast,
    furnished: usePlacementStore.getState().placedItems.length > 0,
    thresholdCovering: arrival.sceneMounted && isThresholdCovering(arrival.phase),
    tour: buildPlannerShowcaseTour({
      dimensions: useRoomDimensionsStore.getState().dimensions,
      configId: editor.configId,
      spaceId: editor.space?.id ?? null,
      roomSlug: editor.space?.slug ?? null,
      layerMode: cockpit.layerMode,
      sceneSource: cockpit.sceneSource,
    }),
  });
}

/**
 * Present, pressed. It plays what the room allows now, not what the last frame drew: a show can start or end in
 * between. While the Assembly plays, a press from the keys (Enter or Space) hurries it as the Skip does; a
 * pointer's press has hurried it already, since GrandAssembly takes every press during the show as the Skip.
 * `at` is the press's own time (its event's timeStamp): a doubled press is told from a new one by it (recall.ts).
 * Returns what it started, if anything.
 */
export function pressPlannerPresent(fromKeys: boolean, at: number = performance.now()): "assembly" | "tour" | null {
  const present = currentPlannerPresent();
  if (present.kind === "assembly") return requestAssemblyReplay({ at, fromKeys }) ? "assembly" : null;
  if (present.kind === "tour") {
    useBookmarkStore.getState().startTour(present.tour);
    return "tour";
  }
  if (present.kind === "playing" && fromKeys) hurryAssembly(at);
  return null;
}

/**
 * Present's keydown, on both of its buttons. A held Enter repeats, and a browser makes a click of every repeat:
 * each would be another press on Present, and on a device that asks for reduced motion the first of them would end
 * the show the key had just asked for. A repeat is not a press, so it is stopped before it becomes a click. (Space
 * acts as it is let go, and does not repeat into clicks.)
 */
export function ignoreHeldEnter(event: KeyboardEvent<HTMLElement>): void {
  if (event.repeat && event.key === "Enter") event.preventDefault();
}

/** What Present plays, kept current for its button. */
export function usePlannerPresent(): PlannerPresent {
  const reducedMotion = useReducedMotion();
  const assemblyOnStage = useAssemblyRecallStore((state) => state.onStage);
  const assemblyActive = useAssemblyRecallStore((state) => state.active);
  const assemblyFast = useAssemblyRecallStore((state) => state.fast);
  const thresholdCovering = usePlannerArrivalStore(
    (state) => state.sceneMounted && isThresholdCovering(state.phase),
  );
  const furnished = usePlacementStore((state) => state.placedItems.length > 0);
  const dimensions = useRoomDimensionsStore((state) => state.dimensions);
  const configId = useEditorStore((state) => state.configId);
  const spaceId = useEditorStore((state) => state.space?.id ?? null);
  const roomSlug = useEditorStore((state) => state.space?.slug ?? null);
  const layerMode = useCockpitStore((state) => state.layerMode);
  const sceneSource = useCockpitStore((state) => state.sceneSource);
  const tour = useMemo(
    () => buildPlannerShowcaseTour({ dimensions, configId, spaceId, roomSlug, layerMode, sceneSource }),
    [configId, dimensions, layerMode, roomSlug, sceneSource, spaceId],
  );
  return useMemo(
    () => plannerPresent({ reducedMotion, assemblyOnStage, assemblyActive, assemblyFast, furnished, tour, thresholdCovering }),
    [assemblyActive, assemblyFast, assemblyOnStage, furnished, reducedMotion, thresholdCovering, tour],
  );
}
