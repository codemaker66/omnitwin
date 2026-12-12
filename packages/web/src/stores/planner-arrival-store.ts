// ---------------------------------------------------------------------------
// Planner arrival store — coordinates ONE continuous, zero-flash threshold
// across route chunk load, bootstrap API resolution, `/plan` -> `/plan/:code`
// handoff, WebGPU init, shader precompile, room textures/relief, and the
// first GPU-acknowledged frames.
//
// Default phase is "inactive" so standalone scene tests and dev labs mount
// without waiting on a curtain. PlannerArrivalShell (or standalone EditorPage
// in unit tests) begins one arrival session on entry; PlannerScene promotes
// it from "covering" to "revealing" only once real rendered pixels are
// verified on the GPU (or immediately on error/2D switch).
// ---------------------------------------------------------------------------

import { create } from "zustand";

export type PlannerArrivalPhase = "inactive" | "covering" | "revealing" | "revealed";

export type PlannerArrivalStage =
  | "route"
  | "bootstrap"
  | "layout"
  | "gpu"
  | "surfaces";

/** How long the quintic ease-out compositor dissolve takes before unmounting, ms. */
export const THRESHOLD_REVEAL_MS = 820;

/** Shorter dissolve under prefers-reduced-motion, ms. */
export const THRESHOLD_REDUCED_REVEAL_MS = 160;

/**
 * Hard ceiling while the 3D stage is mounted and settling, ms: covers cold
 * first-visit WebGPU pipeline compilation (up to ~12-13 s) while guaranteeing
 * a stalled GPU driver or hung texture fetch can never trap someone behind
 * the curtain. Warm visits lift as soon as 2 GPU frames settle (~1-2 s).
 */
export const THRESHOLD_SAFETY_CAP_MS = 16_000;

export interface PlannerArrivalPatch {
  readonly stage?: PlannerArrivalStage;
  readonly roomSlug?: string | null;
  readonly roomName?: string | null;
  readonly venueName?: string | null;
  readonly isTradesHall?: boolean | null;
  readonly headingOverride?: string | null;
  readonly workingOverride?: string | null;
}

export interface PlannerArrivalState {
  readonly phase: PlannerArrivalPhase;
  readonly stage: PlannerArrivalStage;
  readonly sessionId: number;
  readonly roomSlug: string | null;
  readonly roomName: string | null;
  readonly venueName: string | null;
  readonly isTradesHall: boolean | null;
  readonly headingOverride: string | null;
  readonly workingOverride: string | null;
  readonly mountedScenes: number;
  readonly sceneMounted: boolean;
  readonly beginArrival: (initial?: PlannerArrivalPatch) => number;
  readonly updateArrival: (patch: PlannerArrivalPatch) => void;
  readonly registerSceneMount: () => () => void;
  readonly markRevealing: (sessionId?: number) => void;
  readonly finishReveal: (sessionId?: number) => void;
  readonly dismissImmediately: () => void;
  readonly reset: () => void;
}

const INITIAL_STATE = {
  phase: "inactive" as PlannerArrivalPhase,
  stage: "route" as PlannerArrivalStage,
  sessionId: 0,
  roomSlug: null as string | null,
  roomName: null as string | null,
  venueName: null as string | null,
  isTradesHall: null as boolean | null,
  headingOverride: null as string | null,
  workingOverride: null as string | null,
  mountedScenes: 0,
  sceneMounted: false,
};

export const usePlannerArrivalStore = create<PlannerArrivalState>()((set, get) => ({
  ...INITIAL_STATE,
  beginArrival: (initial = {}) => {
    const nextSession = get().sessionId + 1;
    set({
      phase: "covering",
      stage: initial.stage ?? "bootstrap",
      sessionId: nextSession,
      roomSlug: initial.roomSlug ?? null,
      roomName: initial.roomName ?? null,
      venueName: initial.venueName ?? null,
      isTradesHall: initial.isTradesHall ?? null,
      headingOverride: initial.headingOverride ?? null,
      workingOverride: initial.workingOverride ?? null,
    });
    return nextSession;
  },
  updateArrival: (patch) => {
    const current = get();
    if (current.phase !== "covering") return;
    const nextStage = patch.stage !== undefined ? patch.stage : current.stage;
    const nextSlug = patch.roomSlug !== undefined ? patch.roomSlug : current.roomSlug;
    const nextName = patch.roomName !== undefined ? patch.roomName : current.roomName;
    const nextVenue = patch.venueName !== undefined ? patch.venueName : current.venueName;
    const nextTradesHall = patch.isTradesHall !== undefined ? patch.isTradesHall : current.isTradesHall;
    const nextHeading = patch.headingOverride !== undefined ? patch.headingOverride : current.headingOverride;
    const nextWorking = patch.workingOverride !== undefined ? patch.workingOverride : current.workingOverride;
    if (
      nextStage === current.stage
      && nextSlug === current.roomSlug
      && nextName === current.roomName
      && nextVenue === current.venueName
      && nextTradesHall === current.isTradesHall
      && nextHeading === current.headingOverride
      && nextWorking === current.workingOverride
    ) {
      return;
    }
    set({
      stage: nextStage,
      roomSlug: nextSlug,
      roomName: nextName,
      venueName: nextVenue,
      isTradesHall: nextTradesHall,
      headingOverride: nextHeading,
      workingOverride: nextWorking,
    });
  },
  registerSceneMount: () => {
    let released = false;
    set((state) => {
      const next = state.mountedScenes + 1;
      return { mountedScenes: next, sceneMounted: next > 0 };
    });
    return () => {
      if (released) return;
      released = true;
      set((state) => {
        const next = Math.max(0, state.mountedScenes - 1);
        return { mountedScenes: next, sceneMounted: next > 0 };
      });
    };
  },
  markRevealing: (sessionId) => {
    const current = get();
    if (current.phase !== "covering") return;
    if (sessionId !== undefined && sessionId !== current.sessionId) return;
    set({ phase: "revealing" });
  },
  finishReveal: (sessionId) => {
    const current = get();
    if (current.phase === "inactive" || current.phase === "revealed") return;
    if (sessionId !== undefined && sessionId !== current.sessionId) return;
    set({ phase: "revealed" });
  },
  dismissImmediately: () => {
    const current = get();
    if (current.phase === "inactive" || current.phase === "revealed") return;
    set({ phase: "revealed" });
  },
  reset: () => {
    set({ ...INITIAL_STATE, sessionId: get().sessionId + 1 });
  },
}));

/** True while the opaque threshold curtain is still holding the stage. */
export function isThresholdCovering(phase: PlannerArrivalPhase): boolean {
  return phase === "covering";
}

/**
 * True while the threshold is still visible on screen — both while opaque
 * ("covering") and during its aperture dissolve ("revealing"). Top-layer
 * dialogs (EventKindPicker) and show choreography (GrandAssembly) wait until
 * this clears so nothing ever slams over the dissolving threshold.
 */
export function isThresholdActive(phase: PlannerArrivalPhase): boolean {
  return phase === "covering" || phase === "revealing";
}

/** Honest, plain work copy for each real arrival phase. */
export function arrivalStageCopy(stage: PlannerArrivalStage, roomName: string | null): string {
  switch (stage) {
    case "route":
      return "Opening…";
    case "bootstrap":
      return roomName !== null ? `Opening the ${roomName}…` : "Opening the planner…";
    case "layout":
      return "Loading the saved layout…";
    case "gpu":
      return "Preparing the 3D view…";
    case "surfaces":
      return roomName !== null ? `Setting the light in ${roomName}…` : "Setting the light…";
  }
}
