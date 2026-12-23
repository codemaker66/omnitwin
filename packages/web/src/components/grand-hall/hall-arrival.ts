// ---------------------------------------------------------------------------
// The walls' relief arriving, built in slices
//
// The scanned relief (hall-relief.ts) arrives once, a second or so after the
// room first draws, and everything the planner makes from it is built then:
// the relief as drawn (drawnRelief: cut along the doorways' lines), the
// walls' geometry with every vertex's light baked (hall-geometry.ts), the
// section's cap and the slicer's index (hall-relief-section.ts). At once that
// was one main-thread task of 150-250 ms on a desktop CPU (R2, 22 October),
// up to a second on a phone. Here each runs as a sliced build
// (hall-slices.ts), a frame's spare few milliseconds at a time, each cached
// as it finishes; GrandHallModel then takes the drawn relief and finds the
// rest already built, so nothing long runs inside its render or effects.
// ---------------------------------------------------------------------------

import type { WallRelief } from "./hall-relief.js";
import { drawnReliefSteps } from "./hall-walls.js";
import {
  hallFlatWallsSteps,
  hallGeometrySteps,
  hallThresholdGeometry,
  hallWallGeometrySteps,
  isHallBaseGeometryReady,
} from "./hall-geometry.js";
import { hallChandeliersSteps, isHallChandeliersReady } from "./hall-chandeliers.js";
import { hallDoorGeometrySteps, isHallDoorGeometryReady } from "./hall-doors.js";
import {
  floorWearTextureSteps,
  isFloorWearReady,
  isOakGrainReady,
  oakGrainTextureSteps,
} from "./hall-floor.js";
import { hallBeyondGeometrySteps, isHallBeyondGeometryReady } from "./hall-beyond.js";
import { reliefSlicerSteps, sectionCapGeometry } from "./hall-relief-section.js";
import { runSliced, type SliceOptions } from "./hall-slices.js";

/** Whether all initial static Grand Hall geometry and procedural floor caches are warm. */
export function isHallInitialGeometryReady(): boolean {
  return isHallBaseGeometryReady()
    && isHallChandeliersReady()
    && isHallDoorGeometryReady()
    && isOakGrainReady()
    && isFloorWearReady()
    && isHallBeyondGeometryReady();
}

/**
 * Milliseconds a slice may run while the arrival curtain covers the room. Slices follow one another, each handing
 * the thread back for one task (runSliced's yieldToMain): the browser draws the curtain's next frame between two of
 * them, and nothing waits when it has none to draw. One slice for each animation frame would hold the build to the
 * pace of the frames, which come slowest on the slowest phones.
 */
export const COVERED_SLICE_BUDGET_MS = 6;

let initialPrepPromise: Promise<void> | null = null;

/**
 * Builds every static Grand Hall geometry and procedural floor-texture cache
 * (floor, ceiling, dome, glazing, flat walls, thresholds, chandeliers, door
 * leaves, oak grain/wear maps, beyond-the-doors geometry) in short slices, so
 * the first mount never locks the main thread while the Living Threshold
 * animates above it. Safe to call concurrently; shares one build.
 */
export function prepareHallInitialGeometry(options: SliceOptions = {}): Promise<void> {
  if (isHallInitialGeometryReady()) return Promise.resolve();
  if (initialPrepPromise !== null) return initialPrepPromise;
  const slicedOptions: SliceOptions = {
    budgetMs: options.budgetMs ?? COVERED_SLICE_BUDGET_MS,
    ...(options.yieldNow === undefined ? {} : { yieldNow: options.yieldNow }),
    ...(options.onSlice === undefined ? {} : { onSlice: options.onSlice }),
  };
  const run = (async (): Promise<void> => {
    mark(ARRIVAL_MARKS.initialStart);
    await runSliced(hallGeometrySteps(), slicedOptions);
    await runSliced(hallFlatWallsSteps(), slicedOptions);
    await runSliced((function* thresholdStep() {
      yield;
      hallThresholdGeometry();
    })(), slicedOptions);
    await runSliced(hallChandeliersSteps(), slicedOptions);
    await runSliced(hallDoorGeometrySteps(), slicedOptions);
    await runSliced(oakGrainTextureSteps(), slicedOptions);
    await runSliced(floorWearTextureSteps(), slicedOptions);
    await runSliced(hallBeyondGeometrySteps(), slicedOptions);
    mark(ARRIVAL_MARKS.initialEnd);
  })();
  initialPrepPromise = run.finally(() => {
    if (!isHallInitialGeometryReady()) initialPrepPromise = null;
  });
  return initialPrepPromise;
}

/** Builds everything the walls take from a newly arrived relief in slices; resolves with the relief as drawn. */
export async function prepareWallRelief(relief: WallRelief, options: SliceOptions = {}): Promise<WallRelief> {
  mark(ARRIVAL_MARKS.start);
  const drawn = await runSliced(drawnReliefSteps(relief), options);
  await runSliced(hallWallGeometrySteps(drawn), options);
  // The cap is a few milliseconds: one step of its own.
  await runSliced((function* capStep() {
    yield;
    sectionCapGeometry(drawn);
  })(), options);
  await runSliced(reliefSlicerSteps(drawn), options);
  mark(ARRIVAL_MARKS.end);
  return drawn;
}

/** User-timing marks around the build, for a page's long-task trace (the room lane's arrival measure). */
export const ARRIVAL_MARKS = {
  initialStart: "grand-hall:initial-build-start",
  initialEnd: "grand-hall:initial-build-end",
  start: "grand-hall:relief-build-start",
  end: "grand-hall:relief-build-end",
} as const;

function mark(name: string): void {
  if (typeof performance !== "undefined" && typeof performance.mark === "function") performance.mark(name);
}
