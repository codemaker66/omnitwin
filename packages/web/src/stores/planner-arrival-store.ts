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
  /** A screen that asks something (ArrivalCurtainLift) ended the last arrival; the room's next mount covers again. */
  readonly liftedForScreen: boolean;
  /**
   * What lifted this arrival's curtain: the gate (the room drawn, planner-arrival-gate.ts) or its 16 s ceiling.
   * Null until a lift, and again from the next arrival. Shown on the arrival's announcer as data-lift-cause.
   */
  readonly liftCause: PlannerLiftCause | null;
  /**
   * The drawn hall's photographs are here, or will not come: said by what started them ahead of its 3D scene
   * (planner-route-start.ts), or by the hall as it counts in the last of them (hall-view-store.ts). The curtain waits
   * for them, so nothing large is asked for before. True while the person stays in the planner: the browser keeps them
   * for the next arrival.
   */
  readonly photographsHere: boolean;
  readonly beginArrival: (initial?: PlannerArrivalPatch) => number;
  readonly updateArrival: (patch: PlannerArrivalPatch) => void;
  readonly markPhotographsHere: () => void;
  readonly registerSceneMount: () => () => void;
  /** Starts the curtain's dissolve, for the gate unless the ceiling is named. */
  readonly markRevealing: (sessionId?: number, cause?: PlannerLiftCause) => void;
  readonly finishReveal: (sessionId?: number) => void;
  readonly dismissImmediately: () => void;
  /** dismissImmediately for a screen that asks something, marking that a lift ended this arrival. */
  readonly liftForScreen: () => void;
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
  liftedForScreen: false,
  liftCause: null as PlannerLiftCause | null,
  photographsHere: false,
};

/** What lifts an arrival's curtain: the scene's gate on the room as drawn, or the 16 s ceiling (T-866). */
export type PlannerLiftCause = "gate" | "ceiling";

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
      liftedForScreen: false,
      liftCause: null,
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
  markPhotographsHere: () => {
    if (!get().photographsHere) set({ photographsHere: true });
  },
  registerSceneMount: () => {
    // A screen's lift ended the last arrival (an access card, an event link's chooser): the room mounting now would
    // draw unready in view, so a new arrival covers it before its first frame, and the scene's frames or its 16 s
    // cap lift it. Arrivals ended any other way (the 2D view, a canvas failure, the timeline preview, the splat
    // welcome) stay ended.
    const current = get();
    if (current.liftedForScreen && current.phase !== "covering") {
      current.beginArrival({
        stage: "gpu",
        roomSlug: current.roomSlug,
        roomName: current.roomName,
        venueName: current.venueName,
        isTradesHall: current.isTradesHall,
      });
    }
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
  markRevealing: (sessionId, cause = "gate") => {
    const current = get();
    if (current.phase !== "covering") return;
    if (sessionId !== undefined && sessionId !== current.sessionId) return;
    set({ phase: "revealing", liftCause: cause });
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
  liftForScreen: () => {
    const current = get();
    if (current.phase === "inactive" || current.phase === "revealed") return;
    set({ phase: "revealed", liftedForScreen: true });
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
