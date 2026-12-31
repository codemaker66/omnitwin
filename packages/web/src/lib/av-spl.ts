// ---------------------------------------------------------------------------
// av-spl — indicative speaker coverage + SPL planning (Epic 6 AV module).
//
// Models the numbers that decide whether a PA covers an audience: how
// wide the pattern is at the listener plane, how loud it arrives.
//
// Formulas (standard planning approximations):
//   coverage width @ d = 2·d·tan(angle/2)
//   SPL falloff = 20·log10(d2/d1)  → −6 dB per distance doubling (free field)
//
// SAFE: indicative only. Real directivity, room reflections, and
// gain-before-feedback vary; final voicing and intelligibility are set on-site.
// See AV_PLANNING_DISCLAIMER.
// ---------------------------------------------------------------------------

const DEG2RAD = Math.PI / 180;

/** Free-field SPL falloff between two distances, dB (positive = quieter). */
export function splFalloffDb(fromDistanceM: number, toDistanceM: number): number {
  const from = Math.max(0.1, fromDistanceM);
  const to = Math.max(0.1, toDistanceM);
  return 20 * Math.log10(to / from);
}

/** SPL at a distance given the rated max SPL @ 1 m. */
export function splAtDistanceDb(maxSplAt1mDb: number, distanceM: number): number {
  return maxSplAt1mDb - splFalloffDb(1, distanceM);
}

/** Coverage width on a plane at distance d for a horizontal pattern angle. */
export function coverageWidthM(distanceM: number, coverageAngleDeg: number): number {
  const d = Math.max(0, distanceM);
  const half = Math.max(0, Math.min(179, coverageAngleDeg)) / 2;
  return 2 * d * Math.tan(half * DEG2RAD);
}

export const AV_PLANNING_DISCLAIMER =
  "Indicative SPL and coverage from planning approximations (−6 dB per distance doubling, free field). Real "
  + "directivity, room acoustics, and gain-before-feedback vary; final voicing and intelligibility are confirmed "
  + "on-site by the audio team.";
