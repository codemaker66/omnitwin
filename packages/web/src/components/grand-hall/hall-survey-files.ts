// ---------------------------------------------------------------------------
// The Grand Hall survey's published files, named without three.js
//
// The planner starts the hall's first files as its route matches (T-685),
// before its 3D code has arrived, so the files' names and the choice of size
// live here, in a module that imports nothing. hall-photos.ts and
// hall-relief.ts load these very URLs, so a file started early is always the
// one the hall asks for.
// ---------------------------------------------------------------------------

/** Where the survey's images are published (dated by the capture). */
export const HALL_PHOTO_BASE = "/rooms/grand-hall/survey-2026-07-11";

/**
 * Raised whenever the survey's files are rebuilt in place. The folder is
 * served with an hour's cache and a week's stale-while-revalidate, so a new
 * build must never meet an old atlas or relief kept by a browser.
 * 5: the walls' atlas taken from each part's sharpest photograph, not a blend.
 * 6: the walls' 2 mm detail tiles and their index (detail/, hall-detail.ts).
 * 7: the portraits over the fireplace and on the end wall without their
 *    varnish veil (canvasveil.py), in the atlas and in their detail tiles.
 */
export const HALL_SURVEY_REVISION = 7;

/** A survey file's URL, at this revision. */
export function hallSurveyUrl(file: string): string {
  return `${HALL_PHOTO_BASE}/${file}?r=${String(HALL_SURVEY_REVISION)}`;
}

export type HallPhotoKind = "walls" | "floor" | "ceiling" | "dome";

/**
 * The photographs the hall loads. The floor is drawn (hall-floor.ts): its
 * survey image stays published for the survey's record but is not fetched.
 */
export const HALL_LOADED_PHOTOS: readonly Exclude<HallPhotoKind, "floor">[] = ["walls", "ceiling", "dome"];

/** Number of photographs the hall loads. */
export const HALL_PHOTO_COUNT = HALL_LOADED_PHOTOS.length;

/** Files for a device: full resolution on desktops, half on phones. */
export function hallPhotoFiles(quality: number): Readonly<Record<Exclude<HallPhotoKind, "floor">, string>> {
  const full = quality >= 0.75;
  return {
    walls: hallSurveyUrl(`walls-${full ? "4096" : "2048"}.webp`),
    ceiling: hallSurveyUrl(`ceiling-${full ? "3072" : "1536"}.webp`),
    dome: hallSurveyUrl(`dome-${full ? "4096" : "2048"}.webp`),
  };
}

/** The walls' relief (hall-relief.ts). */
export const WALL_RELIEF_URL = hallSurveyUrl("walls-relief.bin");

/**
 * The files the drawn hall settles before its caption hides (GrandHallModel
 * counts HALL_PHOTO_COUNT + 1): its photographs at this quality and the
 * walls' relief.
 */
export function hallSurveyStartFiles(photoQuality: number): readonly string[] {
  const photos = hallPhotoFiles(photoQuality);
  return [...HALL_LOADED_PHOTOS.map((kind) => photos[kind]), WALL_RELIEF_URL];
}
