// ---------------------------------------------------------------------------
// The Living Threshold's lift gate (T-866): when the arrival curtain may begin
// to reveal the planner, as one pure decision over every input it waits on,
// and the ceiling that lifts it regardless, counted in visible time only.
//
// PlannerScene gathers the inputs. A frame counts only if the GPU acknowledged
// it (NativeCanvas's onLiveFrame) and its work began after the last change to
// any input that decides what is drawn (the epoch): the room itself, whether
// the hall is drawn, its surfaces, its reflections, a surveyed room, the
// precompile set, or a new renderer. So the lift follows frames of the room as
// it will be seen, never frames of what stood there before.
// ---------------------------------------------------------------------------

/** Acknowledged frames of the settled room before the curtain may lift. */
export const ARRIVAL_FRAMES_REQUIRED = 2;

export interface ArrivalGateInputs {
  /** The curtain is still covering (not revealing, revealed or inactive). */
  readonly covering: boolean;
  /** Another owner holds the viewport: the timeline preview, the canvas's failure card or the capture welcome. */
  readonly heldElsewhere: boolean;
  /** The device's GPU probe has settled. */
  readonly gpuKnown: boolean;
  /** The room is known, or its read has failed (the scene then stays the plain shell, and the lift fails open). */
  readonly roomKnown: boolean;
  /** GPU-acknowledged frames whose work began after the current epoch. */
  readonly framesSinceEpoch: number;
  /** The renderer has precompile jobs waiting or running, which hold its frame loop. */
  readonly precompilePending: boolean;
  /** The modelled Grand Hall is drawn. */
  readonly hallDrawn: boolean;
  /** Every one of the hall's surveyed surfaces has loaded or failed. */
  readonly hallSurfacesSettled: boolean;
  /** No reflection capture is owed for what is drawn (or none is planned on this device, or its grace ran out). */
  readonly reflectionSettled: boolean;
  /** A surveyed room is asked for and still arriving. */
  readonly surveyPending: boolean;
}

/** Whether the curtain may begin to lift now. Every term must hold; the ceiling is separate. */
export function arrivalGateOpen(inputs: ArrivalGateInputs): boolean {
  if (!inputs.covering || inputs.heldElsewhere) return false;
  if (!inputs.gpuKnown || !inputs.roomKnown || inputs.precompilePending) return false;
  if (inputs.surveyPending) return false;
  if (inputs.hallDrawn && (!inputs.hallSurfacesSettled || !inputs.reflectionSettled)) return false;
  return inputs.framesSinceEpoch >= ARRIVAL_FRAMES_REQUIRED;
}

/** The work line's stage while covering: the GPU's first frames, then the room's surfaces and light. */
export function arrivalGateStage(inputs: Pick<ArrivalGateInputs, "gpuKnown" | "roomKnown" | "framesSinceEpoch">): "gpu" | "surfaces" {
  return inputs.gpuKnown && inputs.roomKnown && inputs.framesSinceEpoch > 0 ? "surfaces" : "gpu";
}

/** What the visible-time ceiling needs of the document: hidden or not, and word when that changes. */
export interface VisibilitySource {
  readonly hidden: boolean;
  addEventListener(type: "visibilitychange", listener: () => void): void;
  removeEventListener(type: "visibilitychange", listener: () => void): void;
}

/**
 * Calls `onElapsed` once `limitMs` of VISIBLE time has passed: a hidden tab runs no frames, so time spent hidden
 * would lift the curtain onto nothing drawn. Pauses while hidden and resumes where it left off. Returns the stop.
 */
export function startVisibleCeiling(limitMs: number, onElapsed: () => void, source: VisibilitySource, now: () => number = () => performance.now()): () => void {
  let remaining = limitMs;
  let startedAt = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let done = false;
  const onChange = (): void => {
    if (source.hidden) pause();
    else run();
  };
  function run(): void {
    if (done || timer !== null || source.hidden) return;
    startedAt = now();
    timer = setTimeout(() => {
      timer = null;
      done = true;
      source.removeEventListener("visibilitychange", onChange);
      onElapsed();
    }, Math.max(0, remaining));
  }
  function pause(): void {
    if (timer === null) return;
    clearTimeout(timer);
    timer = null;
    remaining -= now() - startedAt;
  }
  source.addEventListener("visibilitychange", onChange);
  run();
  return () => {
    done = true;
    if (timer !== null) clearTimeout(timer);
    timer = null;
    source.removeEventListener("visibilitychange", onChange);
  };
}
