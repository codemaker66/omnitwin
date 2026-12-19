// ---------------------------------------------------------------------------
// The Grand Hall's survey on a light arrival (T-875)
//
// On a slow link the planner's route start holds back its early downloads of
// the hall's survey (planner-route-start.ts), so those files do not compete
// with the planner's own code. They start instead as the hall's 3D view comes
// up under the curtain: GrandHallModel's outer component mounts once the
// canvas has a renderer and follows the link verdict (src/lib/arrival-link.ts)
// from there, so the files start as soon as the verdict is light, once per
// page. The relief goes first, then the photographs in the size the hall will
// take, all at High: the walls are built from the relief in slices
// (hall-arrival.ts) while the photographs follow. The hall takes each file by
// its URL (hall-survey-early.ts), so each is downloaded once.
// On a full link nothing starts here: the route start has the files.
// ---------------------------------------------------------------------------

import { readArrivalLink, subscribeArrivalLink } from "../../lib/arrival-link.js";
import { isThresholdCovering, usePlannerArrivalStore } from "../../stores/planner-arrival-store.js";
import { startHallSurveyFiles } from "./hall-survey-early.js";
import { HALL_LOADED_PHOTOS, hallPhotoFiles, WALL_RELIEF_URL } from "./hall-survey-files.js";

/** What the light arrival has started in this page: nothing yet, or the relief and the photographs. */
export type LightArrivalSurvey = "none" | "relief+photos";

export const SURVEY_LIGHT_START_MARK = "grand-hall:survey-light-start";

let started: LightArrivalSurvey = "none";

/**
 * The hall's files for a light arrival, in the order they start: the walls'
 * relief, then the photographs at `photoQuality` (the hall's own finish,
 * hall-finish.ts).
 */
export function lightArrivalSurveyFiles(photoQuality: number): readonly string[] {
  const photos = hallPhotoFiles(photoQuality);
  return [WALL_RELIEF_URL, ...HALL_LOADED_PHOTOS.map((kind) => photos[kind])];
}

/**
 * Starts the survey for a light arrival, at most once per page: only while the
 * curtain covers the planner and the verdict is light. Returns what this page
 * has started.
 */
export function startLightArrivalSurvey(photoQuality: number): LightArrivalSurvey {
  if (started !== "none") return started;
  if (readArrivalLink() !== "light") return "none";
  if (!isThresholdCovering(usePlannerArrivalStore.getState().phase)) return "none";
  // None started means the hall has asked for every file itself already.
  if (startHallSurveyFiles(lightArrivalSurveyFiles(photoQuality), { priority: "high" }) === 0) return "none";
  started = "relief+photos";
  if (typeof performance !== "undefined" && typeof performance.mark === "function") {
    performance.mark(SURVEY_LIGHT_START_MARK, { detail: { files: started, photoQuality } });
  }
  return started;
}

/** What startLightArrivalSurvey has started in this page. */
export function lightArrivalSurveyStarted(): LightArrivalSurvey {
  return started;
}

/**
 * Starts the light survey now, or when a pending verdict settles light.
 * Returns the function that stops following (GrandHallModel's effect cleanup).
 */
export function followLightArrivalSurvey(photoQuality: number): () => void {
  startLightArrivalSurvey(photoQuality);
  if (readArrivalLink() !== "pending") return () => undefined;
  const stop = subscribeArrivalLink(() => {
    if (readArrivalLink() === "pending") return;
    stop();
    startLightArrivalSurvey(photoQuality);
  });
  return stop;
}

/** Forgets what this page started; for tests. */
export function resetLightArrivalSurveyForTests(): void {
  started = "none";
}
